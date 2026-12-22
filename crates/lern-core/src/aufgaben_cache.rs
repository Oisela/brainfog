//! Local per-sheet and per-past-exam task brief cache (PC2): task numbers, PDF page ranges,
//! topics, mental models, and math tools stored atomically in `.lern/aufgaben-cache/<hash>.json`
//! (never in vault git) and invalidated with `pdftext`'s `size-mtime` stamp. Plan-Wizard and exam
//! mode query matching tasks directly from this cache without scanning any PDF.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_json;
use crate::blatt::aus_pdf;
use crate::error::{Error, Result};
use crate::ki::{self, Prompt};
use crate::quelltext::SeitenText;
use crate::skript_cache::{cache_datei_sicher, gueltiger_stempel, lese_cache_text, CacheStatus};
use crate::{altpruefung, pdf, pdftext, quellenrang, uebersicht, Vault};

pub(crate) const ORDNER: &str = "aufgaben-cache";
pub const SCHEMA: u32 = 1;
pub const MAX_AUFGABEN: usize = 80;
pub const MAX_TAGS_JE_AUFGABE: usize = 5;
pub const MAX_TAG_ZEICHEN: usize = 80;
pub const MAX_TITEL_ZEICHEN: usize = 120;
pub const MAX_NR_ZEICHEN: usize = 24;

pub const PROMPT_NAME: &str = "aufgaben-vorverarbeitung";
pub const STANDARD_PROMPT: &str = include_str!("ki/aufgaben-vorverarbeitung.md");
pub const WERKZEUG: &str = "aufgaben_vorverarbeitung";

const MAX_SEITEN: u32 = 20;
const ZEICHEN_JE_SEITE: usize = 1_600;
const MAX_KONTEXT_ZEICHEN: usize = 24_000;

/// Kind of task source cached in `.lern/aufgaben-cache/`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AufgabenQuellenArt.ts"))]
pub enum QuellenArt {
    Uebungsblatt,
    Altpruefung,
}

/// Compact metadata extracted once per task of an exercise sheet or past exam.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AufgabeSteckbrief.ts"))]
pub struct AufgabeSteckbrief {
    pub nr: String,
    pub seite: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seite_bis: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub punkte: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub themen: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mentale_modelle: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mathe_werkzeuge: Vec<String>,
}

/// Local task brief cache entry for one PDF source in `.lern/aufgaben-cache/<hash>.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AufgabenCache.ts"))]
pub struct AufgabenCache {
    pub schema: u32,
    pub quelle: String,
    pub art: QuellenArt,
    pub stempel: String,
    pub seiten: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aufgaben: Vec<AufgabeSteckbrief>,
}

/// Freshness summary for one source's task brief cache.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AufgabenCacheStatus.ts"))]
pub struct AufgabenCacheStatus {
    pub quelle: String,
    pub status: CacheStatus,
    pub stempel_aktuell: Option<String>,
    pub stempel_cache: Option<String>,
    pub aufgaben_anzahl: usize,
}

/// One matching task returned without scanning any PDF.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AufgabenTreffer.ts"))]
pub struct AufgabenTreffer {
    pub quelle: String,
    pub art: QuellenArt,
    pub aufgabe: AufgabeSteckbrief,
}

/// Prepared prompt and deterministic baseline for one cheap task-brief model call.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub quelle: String,
    pub art: QuellenArt,
    pub stempel: String,
    pub seiten: u32,
    pub kandidaten: Vec<AufgabeSteckbrief>,
    pub prompt: Prompt,
    pub kontext: String,
}

#[cfg(test)]
fn cache_datei(vault: &Vault, quelle: &str) -> std::path::PathBuf {
    vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join(ORDNER)
        .join(format!("{}.json", pdftext::quelle_hash(quelle)))
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn pruefe_quelle<'a>(vault: &Vault, quelle: &'a str) -> Result<&'a str> {
    let quelle = quelle.trim();
    if !pdf::gueltige_quelle(quelle) {
        return Err(abgelehnt(format!("Ungültige PDF-Quelle: `{quelle}`")));
    }
    pdftext::nicht_verdeckt(vault, quelle)?;
    Ok(quelle)
}

fn lese_roh(vault: &Vault, quelle: &str) -> Result<Option<AufgabenCache>> {
    let Some(text) = lese_cache_text(vault, ORDNER, quelle)? else {
        return Ok(None);
    };
    let Ok(c) = serde_json::from_str::<AufgabenCache>(&text) else {
        return Ok(None);
    };
    Ok((c.schema == SCHEMA && c.quelle == quelle && gueltiger_stempel(&c.stempel)).then_some(c))
}

fn speichern(vault: &Vault, cache: &AufgabenCache) -> Result<()> {
    let pfad = cache_datei_sicher(vault, ORDNER, &cache.quelle)?;
    let wert = serde_json::to_value(cache)?;
    write_json(&pfad, &wert)
}

fn kuerze_chars(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

fn sauber_einzeilig(text: &str, max: usize) -> Option<String> {
    let t = text.trim();
    if t.is_empty() || t.chars().any(char::is_control) {
        return None;
    }
    Some(kuerze_chars(t, max))
}

fn norm_nr(nr: &str) -> String {
    nr.trim().to_lowercase()
}

/// Checks freshness of the local task brief cache against `pdftext::stempel`.
pub fn status(vault: &Vault, quelle: &str) -> Result<AufgabenCacheStatus> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let stempel_aktuell = pdf::finde(vault, quelle)?.and_then(|p| pdftext::stempel(&p));
    let cache = lese_roh(vault, quelle)?;
    let (status, stempel_cache, aufgaben_anzahl) = match cache {
        None => (CacheStatus::Fehlt, None, 0),
        Some(c) => {
            let st = if stempel_aktuell.as_deref() == Some(c.stempel.as_str()) {
                CacheStatus::Aktuell
            } else {
                CacheStatus::Veraltet
            };
            (st, Some(c.stempel), c.aufgaben.len())
        }
    };
    Ok(AufgabenCacheStatus {
        quelle: quelle.to_string(),
        status,
        stempel_aktuell,
        stempel_cache,
        aufgaben_anzahl,
    })
}

/// Returns the cached task brief only when its `size-mtime` stamp matches the current PDF.
pub fn lesen_aktuell(vault: &Vault, quelle: &str) -> Result<Option<AufgabenCache>> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let Some(c) = lese_roh(vault, quelle)? else {
        return Ok(None);
    };
    let jetzt = pdf::finde(vault, quelle)?.and_then(|p| pdftext::stempel(&p));
    Ok((jetzt.as_deref() == Some(c.stempel.as_str())).then_some(c))
}

fn punkte_aus_zeile(zeile: &str) -> Option<f64> {
    let bytes = zeile.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'(' || bytes[i] == b'[' {
            let ende = if bytes[i] == b'(' { b')' } else { b']' };
            if let Some(rel) = zeile[i + 1..].find(ende as char) {
                let innen = zeile[i + 1..i + 1 + rel].trim();
                let zahl_ende = innen
                    .bytes()
                    .take_while(|b| b.is_ascii_digit() || *b == b'.' || *b == b',')
                    .count();
                if zahl_ende > 0 {
                    let einheit = innen[zahl_ende..].trim().to_lowercase();
                    if matches!(
                        einheit.as_str(),
                        "p" | "p." | "pkt" | "pkt." | "punkt" | "punkte" | "pt" | "pts" | "points"
                    ) {
                        let num = innen[..zahl_ende].replace(',', ".");
                        if let Ok(p) = num.parse::<f64>() {
                            if (0.0..=1000.0).contains(&p) {
                                return Some(p);
                            }
                        }
                    }
                }
            }
        }
        i += 1;
    }
    None
}

const MATHE_STICHWORTE: &[(&[&str], &str)] = &[
    (&["fourier"], "Fourier-Transformation"),
    (&["laplace"], "Laplace-Transformation"),
    (&["taylor"], "Taylor-Reihe"),
    (&["dgl", "differentialgleichung"], "Differentialgleichung"),
    (&["eigenwert", "eigenvektor"], "Eigenwerte"),
    (&["matrix", "matrizen", "determinante"], "Lineare Algebra"),
    (
        &["gradient", "divergenz", "rotation", "nabla"],
        "Vektoranalysis",
    ),
    (&["stokes", "gauss", "gauß"], "Integralsätze"),
    (&["integral", "integrier"], "Integration"),
    (&["residu"], "Residuensatz"),
    (&["lagrange", "euler-lagrange"], "Variationsrechnung"),
    (&["hamilton"], "Hamilton-Formalismus"),
    (&["vektor"], "Vektorrechnung"),
];

fn mathe_werkzeuge_aus_text(text: &str) -> Vec<String> {
    let klein = text.to_lowercase();
    let mut out = Vec::new();
    for (muster, label) in MATHE_STICHWORTE {
        if muster.iter().any(|m| klein.contains(m)) {
            out.push((*label).to_string());
            if out.len() >= MAX_TAGS_JE_AUFGABE {
                break;
            }
        }
    }
    out
}

fn titel_aus_kopf(zeile: &str) -> Option<String> {
    let (_, rest) = zeile.split_once([':', '–', '—'])?;
    let ohne_punkte = rest.split(['(', '[']).next().unwrap_or(rest).trim();
    sauber_einzeilig(ohne_punkte, MAX_TITEL_ZEICHEN)
}

fn aufgabe_kopf_in_zeile(zeile: &str, kopf: fn(&str) -> aus_pdf::Kopf) -> Option<(u32, String)> {
    let t = zeile.trim();
    if t.is_empty() || t.contains("...") || t.contains(". . .") {
        return None;
    }
    let (nr, teil) = kopf(t)?;
    let label = match teil {
        Some(c) => format!("{nr}{c}"),
        None => nr.to_string(),
    };
    Some((nr, label))
}

fn sammle_aufgaben(
    seiten: &[SeitenText],
    kopf: fn(&str) -> aus_pdf::Kopf,
) -> Vec<(u32, AufgabeSteckbrief, String)> {
    let mut roh: Vec<(u32, AufgabeSteckbrief, String)> = Vec::new();
    for s in seiten {
        for zeile in s.text.lines() {
            let t = zeile.trim();
            if t.is_empty() {
                continue;
            }
            if let Some((num, nr)) = aufgabe_kopf_in_zeile(t, kopf) {
                let neu = match roh.last() {
                    None => true,
                    Some((last_num, last, _)) => {
                        last_num.checked_add(1) == Some(num)
                            || (num == *last_num && norm_nr(&last.nr) != norm_nr(&nr))
                    }
                };
                if neu {
                    if roh.len() < MAX_AUFGABEN {
                        let eintrag = AufgabeSteckbrief {
                            nr,
                            seite: s.seite.max(1),
                            seite_bis: None,
                            titel: titel_aus_kopf(t),
                            punkte: punkte_aus_zeile(t),
                            themen: Vec::new(),
                            mentale_modelle: Vec::new(),
                            mathe_werkzeuge: Vec::new(),
                        };
                        roh.push((num, eintrag, t.to_string()));
                    }
                    continue;
                }
                if roh.last().is_some_and(|(last_num, last, _)| {
                    num == *last_num && norm_nr(&last.nr) == norm_nr(&nr)
                }) {
                    continue;
                }
            }
            if let Some((_, last, text)) = roh.last_mut() {
                if last.punkte.is_none() {
                    last.punkte = punkte_aus_zeile(t);
                }
                text.push('\n');
                text.push_str(t);
            }
        }
    }
    roh
}

/// Deterministic extraction of task numbers, page spans, points, and math tool hints from text.
/// Picks the header recognizer once for the whole text (like `blatt::aus_pdf::nummern_im_text`):
/// word headers (`Aufgabe n`) first, else sequential numbered lines (`n.`) with at least 2 tasks.
pub fn aufgaben_aus_text(seiten: &[SeitenText], gesamt_seiten: u32) -> Vec<AufgabeSteckbrief> {
    let mut roh = sammle_aufgaben(seiten, aus_pdf::kopf_nummer);
    if roh.is_empty() {
        roh = sammle_aufgaben(seiten, aus_pdf::listen_nummer);
        if roh.len() < 2 {
            return Vec::new();
        }
    }
    let mut out = Vec::with_capacity(roh.len());
    for i in 0..roh.len() {
        let bis = if i + 1 < roh.len() {
            let naechste = roh[i + 1].1.seite;
            if naechste > roh[i].1.seite {
                naechste.saturating_sub(1)
            } else {
                roh[i].1.seite
            }
        } else {
            gesamt_seiten.max(roh[i].1.seite)
        };
        let (_, mut eintrag, text) = roh[i].clone();
        eintrag.seite_bis = Some(bis.max(eintrag.seite));
        eintrag.mathe_werkzeuge = mathe_werkzeuge_aus_text(&text);
        out.push(eintrag);
    }
    out
}

fn lese_seiten(vault: &Vault, quelle: &str, gesamt: u32) -> Result<Vec<SeitenText>> {
    Ok(match pdftext::aktuell_mit_kopf(vault, quelle)? {
        Some((_, s)) => s,
        None => pdftext::seiten_jetzt(vault, quelle, &[(1, gesamt.min(MAX_SEITEN))])?
            .unwrap_or_default(),
    })
}

/// Builds and stores the deterministic task brief cache without an AI call.
/// Returns `Ok(None)` when the PDF cannot be read or has no detectable tasks.
pub fn erstelle_lokal(
    vault: &Vault,
    quelle: &str,
    art: QuellenArt,
) -> Result<Option<AufgabenCache>> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let Some(pfad) = pdf::finde(vault, quelle)? else {
        return Ok(None);
    };
    let Some(stempel) = pdftext::stempel(&pfad) else {
        return Ok(None);
    };
    let Some((gesamt, _)) = pdftext::lesezeichen(vault, quelle)? else {
        return Ok(None);
    };
    let seiten = lese_seiten(vault, quelle, gesamt)?;
    let aufgaben = aufgaben_aus_text(&seiten, gesamt);
    if aufgaben.is_empty() {
        return Ok(None);
    }
    let cache = AufgabenCache {
        schema: SCHEMA,
        quelle: quelle.to_string(),
        art,
        stempel,
        seiten: gesamt,
        aufgaben,
    };
    speichern(vault, &cache)?;
    Ok(Some(cache))
}

/// Prepares the bounded input for one cheap task-brief enrichment call.
pub fn auftrag(
    vault: &Vault,
    quelle: &str,
    art: QuellenArt,
    themen_kandidaten: &[String],
) -> ki::Result<Auftrag> {
    let quelle = pruefe_quelle(vault, quelle)?;
    let pfad = pdf::finde(vault, quelle)?
        .ok_or_else(|| abgelehnt(format!("Kein lokales PDF namens {quelle}.")))?;
    let stempel = pdftext::stempel(&pfad)
        .ok_or_else(|| abgelehnt(format!("Zeitstempel für {quelle} nicht lesbar.")))?;
    let Some((gesamt, _)) = pdftext::lesezeichen(vault, quelle)? else {
        return Err(abgelehnt("Das PDF lässt sich nicht lesen.").into());
    };
    let seiten = lese_seiten(vault, quelle, gesamt)?;
    let kandidaten = aufgaben_aus_text(&seiten, gesamt);
    let art_name = match art {
        QuellenArt::Uebungsblatt => "Übungsblatt",
        QuellenArt::Altpruefung => "Altklausur",
    };
    let mut kontext = format!("{art_name} „{quelle}“ ({gesamt} Seiten).\n");
    let themen: Vec<&str> = themen_kandidaten
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .take(40)
        .collect();
    if !themen.is_empty() {
        kontext.push_str(&format!("Bekannte Themen: {}\n", themen.join(", ")));
    }
    if !kandidaten.is_empty() {
        kontext.push_str("Bereits per Code erkannte Aufgaben:\n");
        for k in &kandidaten {
            kontext.push_str(&format!(
                "- Aufgabe {} (S. {}{})\n",
                k.nr,
                k.seite,
                k.titel
                    .as_deref()
                    .map(|t| format!(", {t}"))
                    .unwrap_or_default()
            ));
        }
    }
    kontext.push('\n');
    for s in seiten.iter().filter(|s| s.seite <= MAX_SEITEN) {
        if kontext.len() >= MAX_KONTEXT_ZEICHEN {
            break;
        }
        let ausschnitt = kuerze_chars(&s.text, ZEICHEN_JE_SEITE);
        let block = format!("=== PDF-Seite {} ===\n{ausschnitt}\n\n", s.seite);
        if kontext.len() + block.len() <= MAX_KONTEXT_ZEICHEN {
            kontext.push_str(&block);
        }
    }
    Ok(Auftrag {
        quelle: quelle.to_string(),
        art,
        stempel,
        seiten: gesamt,
        kandidaten,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// Tool schema for the single cheap task-brief extraction call.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Speichert den Aufgaben-Steckbrief (Nummern, Seiten, Themen, mentale Modelle, Mathe-Werkzeuge). Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["aufgaben"],
            "properties": {
                "aufgaben": {
                    "type": "array",
                    "maxItems": MAX_AUFGABEN,
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["nr", "seite"],
                        "properties": {
                            "nr": {"type": "string"},
                            "seite": {"type": "integer", "minimum": 1},
                            "seite_bis": {"type": "integer", "minimum": 1},
                            "titel": {"type": "string"},
                            "punkte": {"type": "number", "minimum": 0},
                            "themen": {"type": "array", "maxItems": MAX_TAGS_JE_AUFGABE, "items": {"type": "string"}},
                            "mentale_modelle": {"type": "array", "maxItems": MAX_TAGS_JE_AUFGABE, "items": {"type": "string"}},
                            "mathe_werkzeuge": {"type": "array", "maxItems": MAX_TAGS_JE_AUFGABE, "items": {"type": "string"}},
                        },
                    },
                },
            },
        },
    }])
}

fn filtere_tags(wert: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let mut gesehen = BTreeSet::new();
    for e in wert.as_array().into_iter().flatten() {
        let Some(s) = e
            .as_str()
            .and_then(|s| sauber_einzeilig(s, MAX_TAG_ZEICHEN))
        else {
            continue;
        };
        if gesehen.insert(s.to_lowercase()) {
            out.push(s);
            if out.len() >= MAX_TAGS_JE_AUFGABE {
                break;
            }
        }
    }
    out
}

fn filtere_aufgaben(wert: &Value, seiten: u32) -> Vec<AufgabeSteckbrief> {
    let mut out = Vec::new();
    let mut gesehen = BTreeSet::new();
    for e in wert.as_array().into_iter().flatten() {
        let Some(nr) = e["nr"]
            .as_str()
            .and_then(|s| sauber_einzeilig(s, MAX_NR_ZEICHEN))
        else {
            continue;
        };
        let Some(seite) = e["seite"].as_u64().and_then(|s| u32::try_from(s).ok()) else {
            continue;
        };
        if !(1..=seiten).contains(&seite) || !gesehen.insert(norm_nr(&nr)) {
            continue;
        }
        let seite_bis = e["seite_bis"]
            .as_u64()
            .and_then(|s| u32::try_from(s).ok())
            .map(|b| b.clamp(seite, seiten));
        let titel = e["titel"]
            .as_str()
            .and_then(|s| sauber_einzeilig(s, MAX_TITEL_ZEICHEN));
        let punkte = e["punkte"]
            .as_f64()
            .filter(|p| p.is_finite() && *p >= 0.0 && *p <= 1000.0);
        out.push(AufgabeSteckbrief {
            nr,
            seite,
            seite_bis,
            titel,
            punkte,
            themen: filtere_tags(&e["themen"]),
            mentale_modelle: filtere_tags(&e["mentale_modelle"]),
            mathe_werkzeuge: filtere_tags(&e["mathe_werkzeuge"]),
        });
        if out.len() >= MAX_AUFGABEN {
            break;
        }
    }
    out
}

fn vereine_tags(basis: &[String], neu: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut gesehen = BTreeSet::new();
    for s in neu.into_iter().chain(basis.iter().cloned()) {
        if gesehen.insert(s.to_lowercase()) {
            out.push(s);
            if out.len() >= MAX_TAGS_JE_AUFGABE {
                break;
            }
        }
    }
    out
}

/// Validates tool output, merges enrichment onto code-extracted candidates by task number, and
/// stores the resulting task brief cache atomically.
pub fn annehmen(vault: &Vault, auftrag: &Auftrag, eingabe: &Value) -> Result<AufgabenCache> {
    let quelle = pruefe_quelle(vault, &auftrag.quelle)?;
    if !gueltiger_stempel(&auftrag.stempel) {
        return Err(abgelehnt(format!(
            "Ungültiger Zeitstempel: `{}`",
            auftrag.stempel
        )));
    }
    if !eingabe.is_object() {
        return Err(abgelehnt("Ungültige Antwort der Aufgaben-Vorverarbeitung."));
    }
    let mut aufgaben = auftrag.kandidaten.clone();
    for neu in filtere_aufgaben(&eingabe["aufgaben"], auftrag.seiten) {
        if let Some(alt) = aufgaben
            .iter_mut()
            .find(|k| norm_nr(&k.nr) == norm_nr(&neu.nr))
        {
            alt.seite = neu.seite;
            alt.seite_bis = neu.seite_bis.or(alt.seite_bis);
            if neu.titel.is_some() {
                alt.titel = neu.titel;
            }
            if neu.punkte.is_some() {
                alt.punkte = neu.punkte;
            }
            alt.themen = vereine_tags(&alt.themen, neu.themen);
            alt.mentale_modelle = vereine_tags(&alt.mentale_modelle, neu.mentale_modelle);
            alt.mathe_werkzeuge = vereine_tags(&alt.mathe_werkzeuge, neu.mathe_werkzeuge);
        } else if aufgaben.len() < MAX_AUFGABEN {
            aufgaben.push(neu);
        }
    }
    let cache = AufgabenCache {
        schema: SCHEMA,
        quelle: quelle.to_string(),
        art: auftrag.art,
        stempel: auftrag.stempel.clone(),
        seiten: auftrag.seiten,
        aufgaben,
    };
    speichern(vault, &cache)?;
    Ok(cache)
}

fn aufgabe_passt(a: &AufgabeSteckbrief, begriffe: &[String]) -> bool {
    if begriffe.is_empty() {
        return true;
    }
    let mut heuhaufen = String::new();
    heuhaufen.push_str(&a.nr.to_lowercase());
    heuhaufen.push(' ');
    if let Some(t) = &a.titel {
        heuhaufen.push_str(&t.to_lowercase());
        heuhaufen.push(' ');
    }
    for liste in [&a.themen, &a.mentale_modelle, &a.mathe_werkzeuge] {
        for tag in liste {
            heuhaufen.push_str(&tag.to_lowercase());
            heuhaufen.push(' ');
        }
    }
    begriffe.iter().all(|b| heuhaufen.contains(b))
}

/// Finds matching cached tasks across `quellen` without scanning or parsing any PDF file.
/// Missing, stale, corrupt, and held-back PDFs are skipped silently.
pub fn finde_passende(
    vault: &Vault,
    quellen: &[String],
    suchbegriff: &str,
    art: Option<QuellenArt>,
) -> Result<Vec<AufgabenTreffer>> {
    let begriffe: Vec<String> = suchbegriff
        .split_whitespace()
        .map(str::to_lowercase)
        .filter(|s| !s.is_empty())
        .collect();
    let mut out = Vec::new();
    let mut gesehen = BTreeSet::new();
    for q in quellen {
        let q = q.trim();
        if q.is_empty() || !gesehen.insert(q.to_string()) {
            continue;
        }
        let Ok(Some(cache)) = lesen_aktuell(vault, q) else {
            continue;
        };
        if art.is_some_and(|a| a != cache.art) {
            continue;
        }
        for aufgabe in cache.aufgaben {
            if aufgabe_passt(&aufgabe, &begriffe) {
                out.push(AufgabenTreffer {
                    quelle: cache.quelle.clone(),
                    art: cache.art,
                    aufgabe,
                });
            }
        }
    }
    Ok(out)
}

/// Finds matching cached tasks for one subject (Plan-Wizard and exam mode) without scanning PDFs.
/// Held-back (`unberuehrt`) exams are never queried.
pub fn finde_fuer_fach(
    vault: &Vault,
    fach: &str,
    suchbegriff: &str,
    art: Option<QuellenArt>,
) -> Result<Vec<AufgabenTreffer>> {
    let mut quellen = quellenrang::lesen(vault, fach)?.quellen;
    if let Some(dir) = uebersicht::fach_verzeichnis(vault, fach)? {
        if let Ok((pruefungen, _)) = altpruefung::lade_fach(&dir) {
            for p in pruefungen {
                if p.unberuehrt || p.art == altpruefung::Art::KiProbe {
                    continue;
                }
                if let Some(link) = p.link {
                    let pfad = link.split('#').next().unwrap_or(&link).trim();
                    if !pfad.is_empty() && !quellen.iter().any(|q| q == pfad) {
                        quellen.push(pfad.to_string());
                    }
                }
            }
        }
    }
    finde_passende(vault, &quellen, suchbegriff, art)
}

#[cfg(test)]
mod tests;
