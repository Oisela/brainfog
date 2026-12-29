//! Local per-script preprocessing cache (PC1): compact notation delta, page-accurate TOC
//! (bookmarks first, contents parser second, cheap model fallback third), and formula/definition/
//! theorem register. Stored in `.lern/skript-cache/<hash>.json`, never in vault git, and
//! invalidated using `pdftext`'s existing `size-mtime` file stamp.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_json;
use crate::bretter::plan::{gliederung, GliederungHerkunft, LektionKapitel};
use crate::error::{io, Error, Result};
use crate::ki::{self, Prompt};
use crate::quelltext::SeitenText;
use crate::vault::LOCAL_DIR;
use crate::{pdf, pdftext, Vault};

pub(crate) const ORDNER: &str = "skript-cache";
pub const SCHEMA: u32 = 1;
const MAX_CACHE_BYTES: u64 = 4 * 1024 * 1024;
/// Hard line cap for the compact notation delta (`5–12` lines, strictly `< 200` tokens).
pub const MAX_DELTA_ZEILEN: usize = 12;
/// Total formatted character budget (`"- " + line + "\n"`), keeping the delta strictly `< 200` tokens.
pub const MAX_DELTA_ZEICHEN: usize = 760;
/// Compact chapter-to-page TOC budget for immediate tutor context (1–2 KB).
pub const TOC_MAX_BYTES: usize = 2048;
pub const MAX_TOC_EINTRAEGE: usize = 300;
pub const MAX_FORMELN: usize = 200;
pub const MAX_TITEL_ZEICHEN: usize = 120;
pub const MAX_NUMMER_ZEICHEN: usize = 32;
pub const MAX_KURZ_ZEICHEN: usize = 120;
pub const TUTOR_FORMELN_MAX_BYTES: usize = 1200;

pub const PROMPT_NAME: &str = "skript-vorverarbeitung";
pub const STANDARD_PROMPT: &str = include_str!("ki/skript-vorverarbeitung.md");
pub const WERKZEUG: &str = "skript_vorverarbeitung";

const VORLAUF_SEITEN: u32 = 15;
const ZEICHEN_JE_SEITE: usize = 1_600;
const MAX_KONTEXT_ZEICHEN: usize = 24_000;
const MAX_KANDIDATEN: usize = 120;

/// Freshness state of a script's local preprocessing cache (for Plan-Wizard status display).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SkriptCacheStatus.ts"))]
pub enum CacheStatus {
    Aktuell,
    Veraltet,
    Fehlt,
}

/// Summary of the preprocessing cache state for one PDF source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SkriptVorverarbeitungStatus.ts")
)]
pub struct SkriptVorverarbeitungStatus {
    pub quelle: String,
    pub status: CacheStatus,
    pub stempel_aktuell: Option<String>,
    pub stempel_cache: Option<String>,
    pub hat_notations_delta: bool,
    pub hat_toc: bool,
    pub toc_eintraege: usize,
    pub formeln_anzahl: usize,
}

/// Kind of entry in the compact formula/definition/theorem register.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FormelArt.ts"))]
pub enum FormelArt {
    Formel,
    Definition,
    Satz,
}

/// One indexed main formula, definition, or theorem of a script.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FormelEintrag.ts"))]
pub struct FormelEintrag {
    pub art: FormelArt,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nummer: Option<String>,
    pub titel: String,
    pub seite: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kurz: Option<String>,
}

/// Local preprocessing artifact cached per PDF source in `.lern/skript-cache/<hash>.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SkriptCache.ts"))]
pub struct SkriptCache {
    pub schema: u32,
    pub quelle: String,
    pub stempel: String,
    pub seiten: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notations_delta: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub toc: Vec<LektionKapitel>,
    pub toc_herkunft: GliederungHerkunft,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub formeln: Vec<FormelEintrag>,
}

/// Prepared prompt and code-extracted baseline for one cheap preprocessing model call.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub quelle: String,
    pub stempel: String,
    pub seiten: u32,
    pub toc_vorhanden: bool,
    pub toc: Vec<LektionKapitel>,
    pub toc_herkunft: GliederungHerkunft,
    pub formeln_kandidaten: Vec<FormelEintrag>,
    pub prompt: Prompt,
    pub kontext: String,
}

#[cfg(test)]
fn cache_datei(vault: &Vault, quelle: &str) -> PathBuf {
    vault
        .root()
        .join(LOCAL_DIR)
        .join(ORDNER)
        .join(format!("{}.json", pdftext::quelle_hash(quelle)))
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Validates `pdftext::stempel`'s `<size>-<mtime_secs>` format so corrupt timestamps count as a miss.
pub(crate) fn gueltiger_stempel(stempel: &str) -> bool {
    let Some((groesse, zeit)) = stempel.split_once('-') else {
        return false;
    };
    !groesse.is_empty()
        && !zeit.is_empty()
        && groesse.bytes().all(|b| b.is_ascii_digit())
        && zeit.bytes().all(|b| b.is_ascii_digit())
        && groesse.parse::<u64>().is_ok()
        && zeit.parse::<u64>().is_ok()
}

fn pruefe_kein_symlink(pfad: &Path) -> Result<()> {
    match std::fs::symlink_metadata(pfad) {
        Ok(meta) if meta.file_type().is_symlink() => Err(abgelehnt(format!(
            "Symlinks sind im Cache-Pfad nicht erlaubt: {}",
            pfad.display()
        ))),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Resolves `.lern/<ordner>/<hash>.json` after rejecting symlinks and verifying the cache folder
/// stays inside the vault root.
pub(crate) fn cache_datei_sicher(
    vault: &Vault,
    ordner_name: &str,
    quelle: &str,
) -> Result<PathBuf> {
    let local = vault.root().join(LOCAL_DIR);
    pruefe_kein_symlink(&local)?;
    let ordner = local.join(ordner_name);
    pruefe_kein_symlink(&ordner)?;
    if std::fs::symlink_metadata(&ordner).is_ok() {
        let basis = std::fs::canonicalize(vault.root()).map_err(io(vault.root()))?;
        let ziel = std::fs::canonicalize(&ordner).map_err(io(&ordner))?;
        if !ziel.starts_with(&basis) {
            return Err(abgelehnt(format!(
                "Cache-Ordner verlässt den Vault: {}",
                ordner.display()
            )));
        }
    }
    let datei = ordner.join(format!("{}.json", pdftext::quelle_hash(quelle)));
    pruefe_kein_symlink(&datei)?;
    Ok(datei)
}

pub(crate) fn lese_cache_text(
    vault: &Vault,
    ordner_name: &str,
    quelle: &str,
) -> Result<Option<String>> {
    let pfad = cache_datei_sicher(vault, ordner_name, quelle)?;
    let meta = match std::fs::symlink_metadata(&pfad) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Ok(None),
    };
    if meta.file_type().is_symlink() {
        return Err(abgelehnt(format!(
            "Symlinks sind im Cache-Pfad nicht erlaubt: {}",
            pfad.display()
        )));
    }
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_CACHE_BYTES {
        return Ok(None);
    }
    Ok(std::fs::read_to_string(&pfad).ok())
}

fn lese_roh(vault: &Vault, quelle: &str) -> Result<Option<SkriptCache>> {
    let Some(text) = lese_cache_text(vault, ORDNER, quelle)? else {
        return Ok(None);
    };
    let Ok(c) = serde_json::from_str::<SkriptCache>(&text) else {
        return Ok(None);
    };
    Ok((c.schema == SCHEMA && c.quelle == quelle && gueltiger_stempel(&c.stempel)).then_some(c))
}

fn speichern(vault: &Vault, cache: &SkriptCache) -> Result<()> {
    let pfad = cache_datei_sicher(vault, ORDNER, &cache.quelle)?;
    let wert = serde_json::to_value(cache)?;
    write_json(&pfad, &wert)
}

fn delta_gewicht(zeile: &str) -> usize {
    // Account for "- " and trailing "\n" when rendered into the tutor context.
    zeile.chars().count() + 3
}

/// Strictly validates user- or Cortex-provided notation delta lines (`<= 12` lines, `< 200` tokens).
pub fn bereinige_notations_delta(zeilen: &[String]) -> Result<Vec<String>> {
    let mut out = Vec::new();
    let mut gesamt = 0usize;
    for roh in zeilen {
        let z = roh.trim();
        if z.is_empty() {
            continue;
        }
        if z.chars().any(char::is_control) {
            return Err(abgelehnt(
                "Notations-Delta: jede Abweichung muss einzeilig ohne Steuerzeichen sein.",
            ));
        }
        if out.len() >= MAX_DELTA_ZEILEN {
            return Err(abgelehnt(format!(
                "Notations-Delta: höchstens {MAX_DELTA_ZEILEN} Zeilen."
            )));
        }
        gesamt += delta_gewicht(z);
        if gesamt > MAX_DELTA_ZEICHEN {
            return Err(abgelehnt(format!(
                "Notations-Delta: höchstens {MAX_DELTA_ZEICHEN} Zeichen (unter 200 Tokens)."
            )));
        }
        out.push(z.to_string());
    }
    Ok(out)
}

fn filtere_notations_delta(wert: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let mut gesamt = 0usize;
    for e in wert.as_array().into_iter().flatten() {
        let Some(z) = e.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if z.chars().any(char::is_control) {
            continue;
        }
        let g = delta_gewicht(z);
        if out.len() >= MAX_DELTA_ZEILEN || gesamt + g > MAX_DELTA_ZEICHEN {
            break;
        }
        gesamt += g;
        out.push(z.to_string());
    }
    out
}

/// Validates `quelle`, refuses held-back exams, and resolves a short PDF name (`Skript.pdf`)
/// to its canonical vault source (`Optik/Skript.pdf`) via [`pdf::fund`], falling back to the
/// trimmed input when the PDF is absent.
pub(crate) fn kanonische_quelle(vault: &Vault, quelle: &str) -> Result<(String, Option<PathBuf>)> {
    let quelle = quelle.trim();
    if !pdf::gueltige_quelle(quelle) {
        return Err(abgelehnt(format!("Ungültige PDF-Quelle: `{quelle}`")));
    }
    pdftext::nicht_verdeckt(vault, quelle)?;
    match pdf::fund(vault, quelle)? {
        Some(fund) => {
            if fund.quelle != quelle {
                pdftext::nicht_verdeckt(vault, &fund.quelle)?;
            }
            Ok((fund.quelle, Some(fund.pfad)))
        }
        None => Ok((quelle.to_string(), None)),
    }
}

/// Checks freshness of the local preprocessing cache using `pdftext`'s `size-mtime` stamp.
pub fn status(vault: &Vault, quelle: &str) -> Result<SkriptVorverarbeitungStatus> {
    let (quelle, pfad) = kanonische_quelle(vault, quelle)?;
    let stempel_aktuell = pfad.as_deref().and_then(pdftext::stempel);
    let cache = lese_roh(vault, &quelle)?;
    let (status, stempel_cache, hat_notations_delta, hat_toc, toc_eintraege, formeln_anzahl) =
        match cache {
            None => (CacheStatus::Fehlt, None, false, false, 0, 0),
            Some(c) => {
                let st = if stempel_aktuell.as_deref() == Some(c.stempel.as_str()) {
                    CacheStatus::Aktuell
                } else {
                    CacheStatus::Veraltet
                };
                (
                    st,
                    Some(c.stempel),
                    !c.notations_delta.is_empty(),
                    !c.toc.is_empty(),
                    c.toc.len(),
                    c.formeln.len(),
                )
            }
        };
    Ok(SkriptVorverarbeitungStatus {
        quelle,
        status,
        stempel_aktuell,
        stempel_cache,
        hat_notations_delta,
        hat_toc,
        toc_eintraege,
        formeln_anzahl,
    })
}

/// Returns the cached preprocessing artifact only when it matches the PDF's current `size-mtime` stamp.
pub fn lesen_aktuell(vault: &Vault, quelle: &str) -> Result<Option<SkriptCache>> {
    let (quelle, pfad) = kanonische_quelle(vault, quelle)?;
    let Some(c) = lese_roh(vault, &quelle)? else {
        return Ok(None);
    };
    let jetzt = pfad.as_deref().and_then(pdftext::stempel);
    Ok((jetzt.as_deref() == Some(c.stempel.as_str())).then_some(c))
}

/// Updates the notation delta in the local script cache while preserving existing TOC and formula
/// register entries when the cache is still current.
pub fn notations_delta_setzen(
    vault: &Vault,
    quelle: &str,
    zeilen: &[String],
) -> Result<Vec<String>> {
    let (quelle, pfad) = kanonische_quelle(vault, quelle)?;
    let sauber = bereinige_notations_delta(zeilen)?;
    let pfad = pfad.ok_or_else(|| abgelehnt(format!("Kein lokales PDF namens {quelle}.")))?;
    let stempel = pdftext::stempel(&pfad)
        .ok_or_else(|| abgelehnt(format!("Zeitstempel für {quelle} nicht lesbar.")))?;
    let cache = match lese_roh(vault, &quelle)?.filter(|c| c.stempel == stempel) {
        Some(mut c) => {
            c.notations_delta = sauber.clone();
            c
        }
        None => SkriptCache {
            schema: SCHEMA,
            quelle,
            stempel,
            seiten: 0,
            notations_delta: sauber.clone(),
            toc: Vec::new(),
            toc_herkunft: GliederungHerkunft::Keine,
            formeln: Vec::new(),
        },
    };
    speichern(vault, &cache)?;
    Ok(sauber)
}

/// Looks up entries from the fresh formula/definition/theorem register without scanning the PDF.
pub fn formel_nachschlagen(
    vault: &Vault,
    quelle: &str,
    begriff: &str,
) -> Result<Vec<FormelEintrag>> {
    let gesucht = begriff.trim().to_lowercase();
    if gesucht.is_empty() {
        return Ok(Vec::new());
    }
    let Some(cache) = lesen_aktuell(vault, quelle)? else {
        return Ok(Vec::new());
    };
    Ok(cache
        .formeln
        .into_iter()
        .filter(|e| {
            e.titel.to_lowercase().contains(&gesucht)
                || e.nummer
                    .as_deref()
                    .is_some_and(|n| n.to_lowercase().contains(&gesucht))
                || e.kurz
                    .as_deref()
                    .is_some_and(|k| k.to_lowercase().contains(&gesucht))
        })
        .collect())
}

fn kuerze_chars(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

fn kuerze_bytes(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut ende = max_bytes;
    while ende > 0 && !text.is_char_boundary(ende) {
        ende -= 1;
    }
    &text[..ende]
}

/// Renders the chapter-to-page TOC compactly for tutor prompts, strictly capped at [`TOC_MAX_BYTES`].
pub fn toc_kompakt(toc: &[LektionKapitel]) -> String {
    let suffix = "... (gekürzt)\n";
    let grenze = TOC_MAX_BYTES.saturating_sub(suffix.len());
    let mut out = String::new();
    for (i, k) in toc.iter().enumerate() {
        let einzug = "  ".repeat((k.ebene.saturating_sub(1)).min(3) as usize);
        let seiten = if k.von == k.bis {
            format!("S. {}", k.von)
        } else {
            format!("S. {}-{}", k.von, k.bis)
        };
        let zeile = format!("{einzug}{} ({seiten})\n", k.titel);
        let ist_letzte = i + 1 == toc.len();
        let cap = if ist_letzte { TOC_MAX_BYTES } else { grenze };
        if out.len() + zeile.len() > cap {
            if out.len() + suffix.len() <= TOC_MAX_BYTES {
                out.push_str(suffix);
            }
            break;
        }
        out.push_str(&zeile);
    }
    kuerze_bytes(&out, TOC_MAX_BYTES).to_string()
}

/// Renders a bounded preview of the formula/definition/theorem register for tutor prompts.
pub fn formeln_kurz(formeln: &[FormelEintrag], max_bytes: usize) -> String {
    if formeln.is_empty() || max_bytes == 0 {
        return String::new();
    }
    let mut out = String::new();
    for (i, f) in formeln.iter().enumerate() {
        let art = match f.art {
            FormelArt::Formel => "Formel",
            FormelArt::Definition => "Def.",
            FormelArt::Satz => "Satz",
        };
        let nr = f
            .nummer
            .as_deref()
            .map(|n| format!(" {n}"))
            .unwrap_or_default();
        let zeile = format!("- {art}{nr}: {} (S. {})\n", f.titel, f.seite);
        let rest = formeln.len() - i;
        let hinweis = format!("... (+{rest} weitere)\n");
        let ist_letzte = i + 1 == formeln.len();
        let cap = if ist_letzte {
            max_bytes
        } else {
            max_bytes.saturating_sub(hinweis.len())
        };
        if out.len() + zeile.len() > cap {
            if out.len() + hinweis.len() <= max_bytes {
                out.push_str(&hinweis);
            }
            break;
        }
        out.push_str(&zeile);
    }
    kuerze_bytes(&out, max_bytes).to_string()
}

fn parse_nummer_und_rest(rest: &str) -> (Option<String>, String) {
    let rest = rest.trim();
    if let Some((erstes, danach)) = rest.split_once(char::is_whitespace) {
        let nr = erstes.trim_end_matches([':', '.', ')']);
        if !nr.is_empty()
            && nr.len() <= MAX_NUMMER_ZEICHEN
            && nr.starts_with(|c: char| c.is_ascii_digit())
            && nr
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        {
            let sauber = danach
                .trim()
                .trim_start_matches([':', '–', '-', '—'])
                .trim();
            return (
                Some(nr.to_string()),
                kuerze_chars(sauber, MAX_TITEL_ZEICHEN),
            );
        }
    }
    (None, kuerze_chars(rest, MAX_TITEL_ZEICHEN))
}

fn erkenne_gleichung_nummer(zeile: &str) -> Option<(String, String)> {
    let ohne_ende = zeile.strip_suffix(')')?;
    let (vorne, nr) = ohne_ende.rsplit_once('(')?;
    let nr = nr.trim();
    let vorne = vorne.trim();
    let valid_nr = !nr.is_empty()
        && nr.len() <= 12
        && nr.starts_with(|c: char| c.is_ascii_digit())
        && nr
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    // Require `=` before `(<nr>)` so years like `(2026)` or citations are skipped.
    (valid_nr && vorne.contains('=') && !vorne.is_empty())
        .then(|| (nr.to_string(), kuerze_chars(vorne, MAX_KURZ_ZEICHEN)))
}

fn formel_schluessel(e: &FormelEintrag) -> (FormelArt, Option<String>, Option<String>, u32) {
    match e.nummer.as_deref() {
        Some(nr) => (e.art, Some(nr.to_lowercase()), None, e.seite),
        None => (e.art, None, Some(e.titel.trim().to_lowercase()), e.seite),
    }
}

/// Deterministic extraction of definitions, theorems, and numbered equations from page text.
pub fn formeln_aus_text(seiten: &[SeitenText]) -> Vec<FormelEintrag> {
    let mut out = Vec::new();
    let mut gesehen = BTreeSet::new();
    for s in seiten {
        for raw in s.text.lines() {
            let z = raw.trim();
            if z.is_empty() || z.chars().any(char::is_control) {
                continue;
            }
            let kopf = [
                ("Definition ", FormelArt::Definition),
                ("Satz ", FormelArt::Satz),
                ("Theorem ", FormelArt::Satz),
                ("Lemma ", FormelArt::Satz),
                ("Korollar ", FormelArt::Satz),
            ]
            .into_iter()
            .find_map(|(p, art)| z.strip_prefix(p).map(|r| (art, r)));

            let eintrag = if let Some((art, rest)) = kopf {
                let (nummer, titel) = parse_nummer_und_rest(rest);
                if titel.is_empty() {
                    continue;
                }
                FormelEintrag {
                    art,
                    nummer,
                    titel,
                    seite: s.seite,
                    kurz: None,
                }
            } else if let Some((nr, eq)) = erkenne_gleichung_nummer(z) {
                FormelEintrag {
                    art: FormelArt::Formel,
                    nummer: Some(nr.clone()),
                    titel: format!("Gleichung ({nr})"),
                    seite: s.seite,
                    kurz: Some(eq),
                }
            } else {
                continue;
            };
            if gesehen.insert(formel_schluessel(&eintrag)) {
                out.push(eintrag);
                if out.len() >= MAX_FORMELN {
                    return out;
                }
            }
        }
    }
    out
}

/// Builds the bounded input for one cheap script-preprocessing model call.
/// Bookmarks and readable tables of contents are resolved deterministically first.
pub fn auftrag(vault: &Vault, quelle: &str) -> ki::Result<Auftrag> {
    let (quelle, pfad) = kanonische_quelle(vault, quelle)?;
    let pfad = pfad.ok_or_else(|| abgelehnt(format!("Kein lokales PDF namens {quelle}.")))?;
    let stempel = pdftext::stempel(&pfad)
        .ok_or_else(|| abgelehnt(format!("Zeitstempel für {quelle} nicht lesbar.")))?;
    let Some((gesamt, marken)) = pdftext::lesezeichen(vault, &quelle)? else {
        return Err(abgelehnt("Das PDF lässt sich nicht lesen.").into());
    };
    let (alle_seiten, labels) = match pdftext::aktuell_mit_kopf(vault, &quelle)? {
        Some((kopf, s)) => (s, kopf.labels),
        None => (
            pdftext::seiten_jetzt(vault, &quelle, &[(1, gesamt.min(VORLAUF_SEITEN))])?
                .unwrap_or_default(),
            Vec::new(),
        ),
    };
    let (toc_herkunft, toc) = if !marken.is_empty() {
        (
            GliederungHerkunft::Lesezeichen,
            gliederung::kapitel_aus(&marken, gesamt),
        )
    } else {
        let aus_inhalt = gliederung::aus_inhaltsverzeichnis(&alle_seiten, &labels, gesamt);
        if !aus_inhalt.is_empty() {
            (
                GliederungHerkunft::Inhaltsverzeichnis,
                gliederung::kapitel_aus(&aus_inhalt, gesamt),
            )
        } else {
            (GliederungHerkunft::Keine, Vec::new())
        }
    };
    let toc_vorhanden = !toc.is_empty();
    let formeln_kandidaten = formeln_aus_text(&alle_seiten);

    let mut kontext = format!(
        "PDF „{quelle}“ mit {gesamt} Seiten. TOC bereits per Code erkannt: {}.\n\n",
        if toc_vorhanden { "ja" } else { "nein" }
    );
    let bis = gesamt.min(VORLAUF_SEITEN);
    for s in alle_seiten.iter().filter(|s| s.seite <= bis) {
        if kontext.len() >= MAX_KONTEXT_ZEICHEN {
            break;
        }
        let ausschnitt = kuerze_chars(&s.text, ZEICHEN_JE_SEITE);
        let block = format!("=== PDF-Seite {} ===\n{ausschnitt}\n\n", s.seite);
        if kontext.len() + block.len() <= MAX_KONTEXT_ZEICHEN {
            kontext.push_str(&block);
        }
    }
    if !formeln_kandidaten.is_empty() && kontext.len() < MAX_KONTEXT_ZEICHEN {
        kontext.push_str("=== Kandidaten Formeln/Definitionen/Sätze ===\n");
        for k in formeln_kandidaten.iter().take(MAX_KANDIDATEN) {
            let nr = k.nummer.as_deref().unwrap_or("");
            let kurz = k.kurz.as_deref().unwrap_or("");
            let zeile = format!("- S. {} {:?} {} {} {}\n", k.seite, k.art, nr, k.titel, kurz);
            if kontext.len() + zeile.len() > MAX_KONTEXT_ZEICHEN {
                break;
            }
            kontext.push_str(&zeile);
        }
    }

    Ok(Auftrag {
        quelle,
        stempel,
        seiten: gesamt,
        toc_vorhanden,
        toc,
        toc_herkunft,
        formeln_kandidaten,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// Tool schema for the single cheap preprocessing call.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Speichert Notations-Delta, optionales Fallback-TOC und Formel-/Satz-Register. Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["notations_delta"],
            "properties": {
                "notations_delta": {
                    "type": "array",
                    "maxItems": MAX_DELTA_ZEILEN,
                    "items": {"type": "string"},
                },
                "toc": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["titel", "ebene", "seite"],
                        "properties": {
                            "titel": {"type": "string"},
                            "ebene": {"type": "integer", "minimum": 1, "maximum": 4},
                            "seite": {"type": "integer"},
                        },
                    },
                },
                "formeln": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["art", "titel", "seite"],
                        "properties": {
                            "art": {"type": "string", "enum": ["formel", "definition", "satz"]},
                            "nummer": {"type": "string"},
                            "titel": {"type": "string"},
                            "seite": {"type": "integer"},
                            "kurz": {"type": "string"},
                        },
                    },
                },
            },
        },
    }])
}

fn filtere_toc(wert: &Value, seiten: u32) -> Vec<LektionKapitel> {
    let mut marken: Vec<(String, u32, u32)> = Vec::new();
    for e in wert.as_array().into_iter().flatten() {
        let titel = e["titel"].as_str().map(str::trim).unwrap_or("");
        let Some(seite) = e["seite"].as_u64().and_then(|s| u32::try_from(s).ok()) else {
            continue;
        };
        if titel.is_empty()
            || titel.chars().count() > MAX_TITEL_ZEICHEN
            || titel.chars().any(char::is_control)
            || !(1..=seiten).contains(&seite)
            || marken.last().is_some_and(|(_, _, p)| seite < *p)
        {
            continue;
        }
        let ebene = e["ebene"].as_u64().unwrap_or(1).clamp(1, 4) as u32;
        marken.push((titel.to_string(), ebene, seite));
        if marken.len() >= MAX_TOC_EINTRAEGE {
            break;
        }
    }
    gliederung::kapitel_aus(&marken, seiten)
}

fn filtere_formeln(wert: &Value, seiten: u32) -> Vec<FormelEintrag> {
    let mut out = Vec::new();
    let mut gesehen = BTreeSet::new();
    for e in wert.as_array().into_iter().flatten() {
        let art = match e["art"].as_str() {
            Some("formel") => FormelArt::Formel,
            Some("definition") => FormelArt::Definition,
            Some("satz") => FormelArt::Satz,
            _ => continue,
        };
        let titel = e["titel"].as_str().map(str::trim).unwrap_or("");
        let Some(seite) = e["seite"].as_u64().and_then(|s| u32::try_from(s).ok()) else {
            continue;
        };
        if titel.is_empty()
            || titel.chars().count() > MAX_TITEL_ZEICHEN
            || titel.chars().any(char::is_control)
            || !(1..=seiten).contains(&seite)
        {
            continue;
        }
        let nummer = e["nummer"]
            .as_str()
            .map(str::trim)
            .filter(|s| {
                !s.is_empty()
                    && s.chars().count() <= MAX_NUMMER_ZEICHEN
                    && !s.chars().any(char::is_control)
            })
            .map(str::to_string);
        let kurz = e["kurz"]
            .as_str()
            .map(str::trim)
            .filter(|s| {
                !s.is_empty()
                    && s.chars().count() <= MAX_KURZ_ZEICHEN
                    && !s.chars().any(char::is_control)
            })
            .map(str::to_string);
        let eintrag = FormelEintrag {
            art,
            nummer,
            titel: titel.to_string(),
            seite,
            kurz,
        };
        if gesehen.insert(formel_schluessel(&eintrag)) {
            out.push(eintrag);
            if out.len() >= MAX_FORMELN {
                break;
            }
        }
    }
    out
}

/// Validates the model's tool output, keeps code-extracted TOC priority, retains the
/// deterministic formula candidates while appending new valid model entries, and writes the
/// local cache atomically.
pub fn annehmen(vault: &Vault, auftrag: &Auftrag, eingabe: &Value) -> Result<SkriptCache> {
    let (quelle, _) = kanonische_quelle(vault, &auftrag.quelle)?;
    if !gueltiger_stempel(&auftrag.stempel) {
        return Err(abgelehnt(format!(
            "Ungültiger Zeitstempel: `{}`",
            auftrag.stempel
        )));
    }
    if !eingabe.is_object() {
        return Err(abgelehnt("Ungültige Antwort der Skript-Vorverarbeitung."));
    }
    let notations_delta = filtere_notations_delta(&eingabe["notations_delta"]);
    let (toc, toc_herkunft) = if auftrag.toc_vorhanden {
        (auftrag.toc.clone(), auftrag.toc_herkunft)
    } else {
        let modell_toc = filtere_toc(&eingabe["toc"], auftrag.seiten);
        if modell_toc.is_empty() {
            (Vec::new(), GliederungHerkunft::Keine)
        } else {
            (modell_toc, GliederungHerkunft::Modell)
        }
    };
    let mut formeln = auftrag.formeln_kandidaten.clone();
    let mut gesehen: BTreeSet<_> = formeln.iter().map(formel_schluessel).collect();
    for eintrag in filtere_formeln(&eingabe["formeln"], auftrag.seiten) {
        if formeln.len() >= MAX_FORMELN {
            break;
        }
        if gesehen.insert(formel_schluessel(&eintrag)) {
            formeln.push(eintrag);
        }
    }
    let cache = SkriptCache {
        schema: SCHEMA,
        quelle,
        stempel: auftrag.stempel.clone(),
        seiten: auftrag.seiten,
        notations_delta,
        toc,
        toc_herkunft,
        formeln,
    };
    speichern(vault, &cache)?;
    Ok(cache)
}

#[cfg(test)]
mod tests;
