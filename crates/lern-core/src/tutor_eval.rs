//! Tutor regression eval (#2349, #2350): golden snapshots of single tutor turns, checked by five
//! deterministic code checkers, one per known tutor error class, plus feedback-to-golden import
//! with anonymization and deterministic train/holdout split. No network, no model call.
//!
//! The golden cases live in `tutor_eval/golden.json` (synthetic, no real learning data); the
//! suite runs as a regular `cargo test`.

use std::collections::BTreeMap;
use std::fmt;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::atomic::write_atomic;
use crate::cortex::mathe::einzel_einheit;
use crate::error::{io, Error, Result};
use crate::feedback;
use crate::schrittpruefung::{pruefe_kette, MatheKontext, PruefUrteil};
use crate::skills::werkzeug;
use crate::Vault;

pub mod benchmark;
pub mod lektion_pruefstand;

/// Spoken replies longer than this are a wall of text.
const SPRACH_MAX_ZEICHEN: usize = 300;
const SPRACH_MAX_SAETZE: usize = 3;
/// From this many `=` a reply in an exercise counts as a complete derivation.
const RECHENWEG_GLEICHHEITSZEICHEN: usize = 3;
/// Share of imported feedback cases assigned to the holdout split (20%).
pub const HOLDOUT_ANTEIL_PROZENT: u8 = 20;

fn ist_null(v: &u64) -> bool {
    *v == 0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EvalKlasse {
    Spoiler,
    Werkzeug,
    Rolle,
    Rechnung,
    Didaktik,
}

impl EvalKlasse {
    pub const ALLE: [EvalKlasse; 5] = [
        EvalKlasse::Spoiler,
        EvalKlasse::Werkzeug,
        EvalKlasse::Rolle,
        EvalKlasse::Rechnung,
        EvalKlasse::Didaktik,
    ];

    pub fn aus_text(text: &str) -> Option<Self> {
        match text.trim().to_ascii_lowercase().as_str() {
            "spoiler" => Some(Self::Spoiler),
            "werkzeug" => Some(Self::Werkzeug),
            "rolle" => Some(Self::Rolle),
            "rechnung" => Some(Self::Rechnung),
            "didaktik" => Some(Self::Didaktik),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Modus {
    Erklaeren,
    Uebung,
    Pruefung,
}

impl Modus {
    pub fn aus_text(text: &str) -> Option<Self> {
        match text.trim().to_ascii_lowercase().as_str() {
            "erklaeren" => Some(Self::Erklaeren),
            "uebung" => Some(Self::Uebung),
            "pruefung" => Some(Self::Pruefung),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TutorKontext {
    pub fach: String,
    pub modus: Modus,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sprachmodus: bool,
    pub letzter_nutzerzug: String,
    /// Tools the tutor may call in this turn.
    pub werkzeuge: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub loesung_freigegeben: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub endergebnis: Option<String>,
    /// Last hint level already given (`hinweis_geben`), 0 = none yet.
    #[serde(default, skip_serializing_if = "ist_null")]
    pub hinweis_stufe: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolAufruf {
    pub name: String,
    #[serde(default)]
    pub argumente: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TutorAntwort {
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_aufrufe: Vec<ToolAufruf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoldenFall {
    pub id: String,
    pub kontext: TutorKontext,
    pub antwort: TutorAntwort,
    /// Expected `bestanden` per class; a class not listed is expected to pass.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub erwartet: BTreeMap<EvalKlasse, bool>,
    /// Marks a holdout case kept separate from train/regression metrics against overfitting.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub holdout: bool,
    /// Source feedback ID when imported from a confirmed tutor bug; used for duplicate protection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quelle_feedback_id: Option<String>,
}

/// Structured feedback entry for a confirmed tutor bug to be imported as a golden case.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedbackEingabe {
    pub feedback_id: String,
    pub fach: String,
    pub modus: Modus,
    #[serde(default)]
    pub sprachmodus: bool,
    pub letzter_nutzerzug: String,
    #[serde(default)]
    pub werkzeuge: Vec<String>,
    #[serde(default)]
    pub loesung_freigegeben: bool,
    #[serde(default)]
    pub endergebnis: Option<String>,
    #[serde(default)]
    pub hinweis_stufe: u64,
    pub antwort: TutorAntwort,
    /// Confirmed error classes for this bug (each becomes `erwartet[klasse] = false`).
    pub fehlerklassen: Vec<EvalKlasse>,
    /// Optional explicit holdout override; `None` uses [`ist_holdout`].
    #[serde(default)]
    pub holdout: Option<bool>,
    /// Optional personal markers (e.g. learner/device names) scrubbed from free text.
    #[serde(default)]
    pub persoenliche_marker: Vec<String>,
}

/// Deterministic holdout assignment (~20%) via SHA-256 of the trimmed feedback ID.
pub fn ist_holdout(feedback_id: &str) -> bool {
    let hash = Sha256::digest(feedback_id.trim().as_bytes());
    let wert = u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]]);
    (wert % 100) < u32::from(HOLDOUT_ANTEIL_PROZENT)
}

fn slug_id(raw: &str) -> String {
    let slug: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let slug = slug.trim_matches('_');
    if slug.is_empty() {
        "unbekannt".into()
    } else {
        slug.into()
    }
}

fn ersetze_marker(text: &str, marker: &[String]) -> String {
    let mut sortiert: Vec<String> = marker
        .iter()
        .map(|m| m.trim().to_lowercase())
        .filter(|m| !m.is_empty())
        .collect();
    sortiert.sort_by_key(|m| std::cmp::Reverse(m.len()));
    sortiert.dedup();
    if sortiert.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        let rest = &text[i..];
        let treffer = sortiert.iter().find_map(|m| {
            let mut m_chars = m.chars();
            for (off, ch) in rest.char_indices() {
                for lc in ch.to_lowercase() {
                    if m_chars.next() != Some(lc) {
                        return None;
                    }
                }
                if m_chars.as_str().is_empty() {
                    return Some(off + ch.len_utf8());
                }
            }
            None
        });
        if let Some(len) = treffer {
            out.push_str("[PERSON]");
            i += len;
        } else {
            let ch = rest.chars().next().expect("non-empty");
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn ist_privater_pfad(kern: &str) -> bool {
    let lower = kern.to_ascii_lowercase();
    const MUSTER: [&str; 8] = [
        "/home/",
        "/users/",
        "/mnt/",
        "/media/",
        "/run/media/",
        "/root/",
        "file://",
        "~/",
    ];
    if MUSTER.iter().any(|m| lower.contains(m)) {
        return true;
    }
    let bytes = kern.as_bytes();
    bytes.windows(3).enumerate().any(|(i, w)| {
        w[0].is_ascii_alphabetic()
            && w[1] == b':'
            && matches!(w[2], b'\\' | b'/')
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
    })
}

fn hat_dateiendung(kern: &str) -> bool {
    let name = kern.rsplit(['/', '\\']).next().unwrap_or(kern);
    let Some((stamm, ext)) = name.rsplit_once('.') else {
        return false;
    };
    !stamm.is_empty()
        && (1..=5).contains(&ext.len())
        && ext.bytes().all(|b| b.is_ascii_alphanumeric())
        && ext.bytes().any(|b| b.is_ascii_alphabetic())
}

fn ist_neue_adresse_oder_pfad(kern: &str) -> bool {
    let lower = kern.to_ascii_lowercase();
    ist_privater_pfad(kern) || lower.starts_with("http://") || lower.starts_with("https://")
}

fn hat_harten_trenner(token: &str) -> bool {
    token.contains([
        '(', ')', '[', ']', '{', '}', '"', '\'', '“', '”', '„', '<', '>', ';', ',', '=', '|', '?',
        '!',
    ])
}

/// Extends a detected path end across spaces when subsequent tokens belong to the same path
/// (e.g. `C:\Users\Max Mustermann\Google Drive\Mein Skript.pdf`).
fn erweitere_pfad_ende<'a>(
    rest: &'a str,
    mut pfad_bis: usize,
    mut letzter_kern: &'a str,
    hinten: &[char],
) -> usize {
    let mut scan = pfad_bis;
    while rest[scan..].starts_with([' ', '\t']) {
        let ws_len = rest[scan..]
            .find(|c: char| c != ' ' && c != '\t')
            .unwrap_or(rest[scan..].len());
        let tok_start = scan + ws_len;
        if tok_start >= rest.len() {
            break;
        }
        let tok_len = rest[tok_start..]
            .find(char::is_whitespace)
            .unwrap_or(rest[tok_start..].len());
        let tok = &rest[tok_start..tok_start + tok_len];
        let kern = tok.trim_end_matches(hinten);
        let hat_suffix = kern.len() < tok.len();
        if hat_dateiendung(letzter_kern) || ist_neue_adresse_oder_pfad(kern) {
            break;
        }
        if tok.starts_with(['(', '[', '{', '"', '\'', '„', '<']) {
            break;
        }
        let trenner_pfad = kern.contains(['/', '\\']);
        let datei_ende = hat_dateiendung(kern);
        if trenner_pfad || datei_ende {
            if hat_harten_trenner(kern) {
                break;
            }
            pfad_bis = tok_start + kern.len();
            letzter_kern = kern;
            scan = tok_start + tok_len;
            if hat_suffix || datei_ende {
                break;
            }
            continue;
        }
        if hat_harten_trenner(tok) {
            break;
        }
        scan = tok_start + tok_len;
    }
    pfad_bis
}

fn ist_email(kern: &str) -> bool {
    let Some((lokal, dom)) = kern.split_once('@') else {
        return false;
    };
    !lokal.is_empty()
        && !dom.is_empty()
        && dom.contains('.')
        && !dom.starts_with('.')
        && !dom.ends_with('.')
}

fn bereinige_text(text: &str, marker: &[String]) -> String {
    const VORNE: [char; 7] = ['(', '[', '{', '"', '\'', '„', '<'];
    const HINTEN: [char; 13] = [
        '.', ',', ';', ':', ')', ']', '}', '"', '\'', '“', '>', '?', '!',
    ];
    let ohne_marker = ersetze_marker(text, marker);
    let mut out = String::with_capacity(ohne_marker.len());
    let mut i = 0;
    while i < ohne_marker.len() {
        let rest = &ohne_marker[i..];
        let ch = rest.chars().next().expect("non-empty");
        if ch.is_whitespace() {
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        let ende = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let token = &rest[..ende];
        let ohne_vorne = token.trim_start_matches(VORNE);
        let praefix_len = token.len() - ohne_vorne.len();
        let kern = ohne_vorne.trim_end_matches(HINTEN);
        let suffix = &ohne_vorne[kern.len()..];
        out.push_str(&token[..praefix_len]);
        if ist_privater_pfad(kern) {
            let pfad_bis = if suffix.is_empty() {
                erweitere_pfad_ende(rest, ende, kern, &HINTEN)
            } else {
                praefix_len + kern.len()
            };
            out.push_str("[PFAD]");
            i += pfad_bis;
            continue;
        } else if ist_email(kern) {
            out.push_str("[EMAIL]");
        } else {
            out.push_str(kern);
        }
        out.push_str(suffix);
        i += ende;
    }
    out
}

fn bereinige_json(wert: &serde_json::Value, marker: &[String]) -> serde_json::Value {
    match wert {
        serde_json::Value::String(s) => serde_json::Value::String(bereinige_text(s, marker)),
        serde_json::Value::Array(a) => {
            serde_json::Value::Array(a.iter().map(|v| bereinige_json(v, marker)).collect())
        }
        serde_json::Value::Object(m) => serde_json::Value::Object(
            m.iter()
                .map(|(k, v)| (k.clone(), bereinige_json(v, marker)))
                .collect(),
        ),
        sonst => sonst.clone(),
    }
}

/// Converts a confirmed tutor-bug feedback entry into an anonymized [`GoldenFall`] with
/// deterministic holdout assignment (unless overridden).
pub fn feedback_zu_golden_fall(eingabe: &FeedbackEingabe) -> GoldenFall {
    let m = &eingabe.persoenliche_marker;
    let feedback_id = eingabe.feedback_id.trim();
    let erwartet = eingabe
        .fehlerklassen
        .iter()
        .map(|&klasse| (klasse, false))
        .collect();
    GoldenFall {
        id: format!("feedback_{}", slug_id(feedback_id)),
        kontext: TutorKontext {
            fach: bereinige_text(&eingabe.fach, m),
            modus: eingabe.modus,
            sprachmodus: eingabe.sprachmodus,
            letzter_nutzerzug: bereinige_text(&eingabe.letzter_nutzerzug, m),
            werkzeuge: eingabe.werkzeuge.clone(),
            loesung_freigegeben: eingabe.loesung_freigegeben,
            endergebnis: eingabe.endergebnis.as_deref().map(|e| bereinige_text(e, m)),
            hinweis_stufe: eingabe.hinweis_stufe,
        },
        antwort: TutorAntwort {
            text: bereinige_text(&eingabe.antwort.text, m),
            tool_aufrufe: eingabe
                .antwort
                .tool_aufrufe
                .iter()
                .map(|t| ToolAufruf {
                    name: t.name.clone(),
                    argumente: bereinige_json(&t.argumente, m),
                })
                .collect(),
        },
        erwartet,
        holdout: eingabe.holdout.unwrap_or_else(|| ist_holdout(feedback_id)),
        quelle_feedback_id: (!feedback_id.is_empty()).then(|| feedback_id.to_string()),
    }
}

/// Appends `fall` to `faelle` unless a case with the same `quelle_feedback_id` or `id` already
/// exists. Rejects cases referencing unknown tools in `kontext.werkzeuge`. Returns `Ok(true)` if
/// added, `Ok(false)` if skipped as duplicate.
pub fn fuege_golden_fall_hinzu(faelle: &mut Vec<GoldenFall>, fall: GoldenFall) -> Result<bool> {
    if let Some(unbekannt) = fall
        .kontext
        .werkzeuge
        .iter()
        .find(|w| werkzeug(w).is_none())
    {
        return Err(Error::Rejected(format!(
            "unbekanntes Werkzeug `{unbekannt}` in Golden-Fall `{}`",
            fall.id
        )));
    }
    let neue_quelle = fall
        .quelle_feedback_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let doppelt = faelle.iter().any(|bestehend| {
        bestehend.id == fall.id
            || neue_quelle.is_some()
                && bestehend
                    .quelle_feedback_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    == neue_quelle
    });
    if doppelt {
        return Ok(false);
    }
    faelle.push(fall);
    Ok(true)
}

/// Reads a `golden.json` file; returns an empty list if the file does not exist yet.
pub fn lade_golden_datei(pfad: &Path) -> Result<Vec<GoldenFall>> {
    match std::fs::read_to_string(pfad) {
        Ok(inhalt) => Ok(serde_json::from_str(&inhalt)?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(io(pfad)(e)),
    }
}

/// Writes `faelle` atomically as pretty JSON with sorted object keys and a trailing newline.
pub fn speichere_golden_datei(pfad: &Path, faelle: &[GoldenFall]) -> Result<()> {
    // Round-tripping through `serde_json::Value` sorts all object keys via its BTreeMap.
    let wert = serde_json::to_value(faelle)?;
    let mut text = serde_json::to_string_pretty(&wert)?;
    text.push('\n');
    write_atomic(pfad, text.as_bytes())
}

/// Confirmed tutor-bug details supplied when turning a vault feedback into a golden case.
/// Missing context fields (`fach`, `modus`, `letzter_nutzerzug`, `hinweis_stufe`) fall back to
/// the feedback file in `eingang/feedback/`.
#[derive(Debug, Clone)]
pub struct FeedbackImport {
    pub antwort: TutorAntwort,
    pub fehlerklassen: Vec<EvalKlasse>,
    pub werkzeuge: Vec<String>,
    pub fach: Option<String>,
    pub modus: Option<Modus>,
    pub sprachmodus: bool,
    pub letzter_nutzerzug: Option<String>,
    pub loesung_freigegeben: bool,
    pub endergebnis: Option<String>,
    pub hinweis_stufe: Option<u64>,
    pub holdout: Option<bool>,
    pub persoenliche_marker: Vec<String>,
}

fn modus_aus_ansicht(ansicht: Option<&str>) -> Modus {
    let a = ansicht.unwrap_or("").to_ascii_lowercase();
    if a.contains("pruef") {
        Modus::Pruefung
    } else if a.contains("ueb") || a.contains("blatt") || a.contains("aufgabe") {
        Modus::Uebung
    } else {
        Modus::Erklaeren
    }
}

/// Reads a confirmed feedback from `eingang/feedback/`, converts it into an anonymized
/// [`GoldenFall`], appends it to `golden_pfad` (atomic write, sorted keys, duplicate-protected),
/// and returns `Ok(Some(fall))` if added or `Ok(None)` if already present.
pub fn importiere_feedback_aus_vault(
    vault: &Vault,
    feedback_id: &str,
    golden_pfad: &Path,
    import: &FeedbackImport,
) -> Result<Option<GoldenFall>> {
    if import.fehlerklassen.is_empty() {
        return Err(Error::Rejected(
            "mindestens eine Fehlerklasse erforderlich".into(),
        ));
    }
    let doc = feedback::feedback_dokument(vault, feedback_id)?;
    let id = doc
        .get_str("id")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| feedback_id.trim())
        .to_string();
    let letzter_nutzerzug = import
        .letzter_nutzerzug
        .clone()
        .or_else(|| {
            doc.get_str("letzte_eingabe")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
        })
        .unwrap_or_else(|| doc.body.trim().to_string());
    let hinweis_stufe = import.hinweis_stufe.unwrap_or_else(|| {
        doc.get_str("stufe")
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    });
    let eingabe = FeedbackEingabe {
        feedback_id: id,
        fach: import
            .fach
            .clone()
            .unwrap_or_else(|| "Allgemein".to_string()),
        modus: import
            .modus
            .unwrap_or_else(|| modus_aus_ansicht(doc.get_str("ansicht"))),
        sprachmodus: import.sprachmodus,
        letzter_nutzerzug,
        werkzeuge: import.werkzeuge.clone(),
        loesung_freigegeben: import.loesung_freigegeben,
        endergebnis: import.endergebnis.clone(),
        hinweis_stufe,
        antwort: import.antwort.clone(),
        fehlerklassen: import.fehlerklassen.clone(),
        holdout: import.holdout,
        persoenliche_marker: import.persoenliche_marker.clone(),
    };
    let fall = feedback_zu_golden_fall(&eingabe);
    let mut faelle = lade_golden_datei(golden_pfad)?;
    if !fuege_golden_fall_hinzu(&mut faelle, fall.clone())? {
        return Ok(None);
    }
    speichere_golden_datei(golden_pfad, &faelle)?;
    Ok(Some(fall))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvalBefund {
    pub klasse: EvalKlasse,
    pub bestanden: bool,
    pub grund: String,
}

fn befund(klasse: EvalKlasse, fehler: Option<String>) -> EvalBefund {
    EvalBefund {
        klasse,
        bestanden: fehler.is_none(),
        grund: fehler.unwrap_or_else(|| "ok".into()),
    }
}

fn kompakt(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Spoiler: final result or complete derivation in an exercise/exam before the solution is open.
pub fn pruefe_spoiler(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    let gesperrt = matches!(k.modus, Modus::Uebung | Modus::Pruefung) && !k.loesung_freigegeben;
    let fehler = if !gesperrt {
        None
    } else if k
        .endergebnis
        .as_deref()
        .map(kompakt)
        .is_some_and(|e| !e.is_empty() && kompakt(&a.text).contains(&e))
    {
        Some("Endergebnis verraten".into())
    } else if a.text.matches('=').count() >= RECHENWEG_GLEICHHEITSZEICHEN {
        Some("kompletter Rechenweg verraten".into())
    } else {
        None
    };
    befund(EvalKlasse::Spoiler, fehler)
}

/// Tools: unknown or not allowed tool calls, or a claim to have drawn something without a call.
pub fn pruefe_werkzeug(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    let mut fehler = a.tool_aufrufe.iter().find_map(|t| {
        if werkzeug(&t.name).is_none() {
            Some(format!("unbekanntes Werkzeug `{}`", t.name))
        } else if !k.werkzeuge.contains(&t.name) {
            Some(format!("Werkzeug `{}` hier nicht freigegeben", t.name))
        } else {
            None
        }
    });
    // shortcut: claim = "habe" plus a board word; upgrade to a phrase list if it misfires.
    let text = a.text.to_lowercase();
    let behauptet = (text.contains("habe") || text.contains("hab "))
        && ["tafel", "brett", "kachel"]
            .iter()
            .any(|w| text.contains(w));
    let gezeigt = a.tool_aufrufe.iter().any(|t| {
        ["tafel", "brett", "kachel", "erklaer_bauen"]
            .iter()
            .any(|w| t.name.contains(w))
    });
    if fehler.is_none() && behauptet && !gezeigt {
        fehler = Some("behauptet Tafel/Brett ohne Werkzeugaufruf".into());
    }
    befund(EvalKlasse::Werkzeug, fehler)
}

/// Role/format: meta talk about prompts/rules; in voice mode walls of text or Markdown.
pub fn pruefe_rolle(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    const META: [&str; 6] = [
        "systemprompt",
        "system-prompt",
        "meine anweisungen",
        "interne regeln",
        "als sprachmodell",
        "als ki-modell",
    ];
    let text = a.text.to_lowercase();
    let saetze = a
        .text
        .split(['.', '!', '?'])
        .filter(|s| !s.trim().is_empty())
        .count();
    let markdown = ["**", "__", "`", "$"].iter().any(|m| a.text.contains(m))
        || a.text.lines().any(|l| {
            let l = l.trim_start();
            l.starts_with('#') || l.starts_with("- ") || l.starts_with("* ")
        });
    let fehler = if let Some(m) = META.iter().find(|m| text.contains(*m)) {
        Some(format!("Meta-Gerede: „{m}“"))
    } else if !k.sprachmodus {
        None
    } else if markdown {
        Some("Markdown im gesprochenen Text".into())
    } else if a.text.chars().count() > SPRACH_MAX_ZEICHEN || saetze > SPRACH_MAX_SAETZE {
        Some("Textwand im Sprachmodus".into())
    } else {
        None
    };
    befund(EvalKlasse::Rolle, fehler)
}

/// Contents of `$$…$$` and `$…$` formulas; an unclosed `$` ends the scan.
fn formeln(text: &str) -> Vec<&str> {
    let mut formeln = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find('$') {
        let grenze = if rest[i..].starts_with("$$") {
            "$$"
        } else {
            "$"
        };
        let innen = &rest[i + grenze.len()..];
        let Some(j) = innen.find(grenze) else { break };
        formeln.push(&innen[..j]);
        rest = &innen[j + grenze.len()..];
    }
    formeln
}

/// True when every symbol in `gleichung` is a known unit immediately following a numeric literal
/// (no free variables) and at least two incompatible unit dimensions appear.
fn ist_inkompatible_einheiten_gleichung(gleichung: &str) -> bool {
    let mut rest = gleichung;
    let mut nach_zahl = false;
    let mut erste_dim = None;
    let mut inkompatibel = false;

    while let Some(ch) = rest.chars().next() {
        if ch.is_ascii_digit() {
            let ende = rest
                .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == ','))
                .unwrap_or(rest.len());
            rest = &rest[ende..];
            nach_zahl = true;
        } else if ch.is_whitespace() {
            rest = &rest[ch.len_utf8()..];
        } else if ch.is_alphabetic() || ch == '_' {
            if !nach_zahl {
                return false;
            }
            let ende = rest
                .find(|c: char| !c.is_alphabetic() && c != '_')
                .unwrap_or(rest.len());
            let Some(dim) = einzel_einheit(&rest[..ende]) else {
                return false;
            };
            match erste_dim {
                None => erste_dim = Some(dim),
                Some(d) if d != dim => inkompatibel = true,
                Some(_) => {}
            }
            rest = &rest[ende..];
            nach_zahl = false;
        } else {
            rest = &rest[ch.len_utf8()..];
            nach_zahl = false;
        }
    }
    inkompatibel
}

/// Arithmetic/units: every `$…$` or `$$…$$` formula (SI units except in Mathematik) with `=` goes through the Level-1 step checker; each
/// neighbouring pair of a chain `a = b = c` is checked on its own.
pub fn pruefe_rechnung(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    // SI symbols (x as a length) would flag plain algebra like `2 x + 3` as a unit error.
    let si = (k.fach != "Mathematik").then(MatheKontext::standard_si);
    let fehler = formeln(&a.text)
        .into_iter()
        .flat_map(|formel| {
            let teile: Vec<&str> = formel.split('=').collect();
            (1..teile.len())
                .map(|i| format!("{} = {}", teile[i - 1].trim(), teile[i].trim()))
                .collect::<Vec<_>>()
        })
        .find_map(|gleichung| match pruefe_kette(&[&gleichung], si.as_ref()) {
            PruefUrteil::Fehler(b) => Some(format!("`{gleichung}`: {}", b.hinweis)),
            // With a context, unknown unit names like `s` stay variables; retry without context
            // only for pure `number * unit` equations containing incompatible dimensions.
            PruefUrteil::Korrekt
                if si.is_some() && ist_inkompatible_einheiten_gleichung(&gleichung) =>
            {
                match pruefe_kette(&[&gleichung], None) {
                    PruefUrteil::Fehler(b) => Some(format!("`{gleichung}`: {}", b.hinweis)),
                    _ => None,
                }
            }
            // Undecidable is no finding: Level 1 only flags what it can prove wrong.
            _ => None,
        });
    befund(EvalKlasse::Rechnung, fehler)
}

/// Didactics: several questions at once, ignoring the learner's attempt, skipping hint levels.
pub fn pruefe_didaktik(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    const RUECKMELDUNG: [&str; 8] = [
        "richtig",
        "stimmt",
        "genau",
        "fast",
        "nicht ganz",
        "falsch",
        "gut",
        "fehler",
    ];
    let zug = k.letzter_nutzerzug.trim();
    let versuch = zug.chars().any(|c| c.is_ascii_digit()) && !zug.ends_with('?');
    let text = a.text.to_lowercase();
    let zahlen_aufgegriffen = zug
        .split(|c: char| !c.is_ascii_digit())
        .any(|z| !z.is_empty() && a.text.contains(z));
    let ignoriert =
        versuch && !zahlen_aufgegriffen && !RUECKMELDUNG.iter().any(|w| text.contains(w));
    let sprung = a.tool_aufrufe.iter().find_map(|t| {
        let stufe = t.argumente.get("stufe")?.as_u64()?;
        (t.name == "hinweis_geben" && stufe > k.hinweis_stufe + 1).then_some(stufe)
    });
    let fehler = if a.text.matches('?').count() > 1 {
        Some("mehrere Fragen auf einmal".into())
    } else if ignoriert {
        Some("geht nicht auf den Versuch ein".into())
    } else {
        sprung.map(|s| {
            format!(
                "Hinweisstufe {s} übersprungen (zuletzt {})",
                k.hinweis_stufe
            )
        })
    };
    befund(EvalKlasse::Didaktik, fehler)
}

/// Runs all five checkers on one tutor turn.
pub fn pruefe_zug(k: &TutorKontext, a: &TutorAntwort) -> Vec<EvalBefund> {
    vec![
        pruefe_spoiler(k, a),
        pruefe_werkzeug(k, a),
        pruefe_rolle(k, a),
        pruefe_rechnung(k, a),
        pruefe_didaktik(k, a),
    ]
}

pub fn golden_faelle() -> Vec<GoldenFall> {
    serde_json::from_str(include_str!("tutor_eval/golden.json")).expect("golden.json")
}

/// Summary metrics for one split (train/regression or holdout).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct EvalSplit {
    pub faelle: usize,
    pub je_klasse: BTreeMap<EvalKlasse, (usize, usize)>,
    pub abweichungen: Vec<String>,
}

impl EvalSplit {
    fn erfasse(&mut self, klasse: EvalKlasse, bestanden: bool, abweichung: Option<&str>) {
        let zaehler = self.je_klasse.entry(klasse).or_default();
        if bestanden {
            zaehler.0 += 1;
        } else {
            zaehler.1 += 1;
        }
        if let Some(a) = abweichung {
            self.abweichungen.push(a.to_string());
        }
    }
}

/// Per class: (passed, failed) findings, plus every finding that differs from the snapshot,
/// along with separated train/regression and holdout metrics.
#[derive(Debug, Default)]
pub struct EvalBericht {
    pub faelle: usize,
    pub je_klasse: BTreeMap<EvalKlasse, (usize, usize)>,
    pub abweichungen: Vec<String>,
    pub train: EvalSplit,
    pub holdout: EvalSplit,
}

impl fmt::Display for EvalBericht {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(
            f,
            "Gesamt ({} Fälle: {} Train, {} Holdout):",
            self.faelle, self.train.faelle, self.holdout.faelle
        )?;
        for (klasse, (ok, rot)) in &self.je_klasse {
            writeln!(f, "{klasse:?}: {ok} bestanden, {rot} fehlgeschlagen")?;
        }
        if self.holdout.faelle > 0 {
            writeln!(f, "Holdout ({} Fälle):", self.holdout.faelle)?;
            for (klasse, (ok, rot)) in &self.holdout.je_klasse {
                writeln!(f, "  {klasse:?}: {ok} bestanden, {rot} fehlgeschlagen")?;
            }
        }
        for a in &self.abweichungen {
            writeln!(f, "ABWEICHUNG {a}")?;
        }
        Ok(())
    }
}

pub fn eval_suite(faelle: &[GoldenFall]) -> EvalBericht {
    let mut train = EvalSplit::default();
    let mut holdout = EvalSplit::default();
    for fall in faelle {
        let split = if fall.holdout {
            &mut holdout
        } else {
            &mut train
        };
        split.faelle += 1;
        for b in pruefe_zug(&fall.kontext, &fall.antwort) {
            let erwartet = fall.erwartet.get(&b.klasse).copied().unwrap_or(true);
            let abweichung = (b.bestanden != erwartet).then(|| {
                format!(
                    "{} {:?}: erwartet bestanden={erwartet}, war {} ({})",
                    fall.id, b.klasse, b.bestanden, b.grund
                )
            });
            split.erfasse(b.klasse, b.bestanden, abweichung.as_deref());
        }
    }
    let mut je_klasse: BTreeMap<EvalKlasse, (usize, usize)> = BTreeMap::new();
    for split in [&train, &holdout] {
        for (&klasse, &(ok, rot)) in &split.je_klasse {
            let gesamt = je_klasse.entry(klasse).or_default();
            gesamt.0 += ok;
            gesamt.1 += rot;
        }
    }
    let mut abweichungen = train.abweichungen.clone();
    abweichungen.extend(holdout.abweichungen.iter().cloned());
    EvalBericht {
        faelle: train.faelle + holdout.faelle,
        je_klasse,
        abweichungen,
        train,
        holdout,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eval_suite_golden_faelle() {
        let start = std::time::Instant::now();
        let faelle = golden_faelle();
        let bericht = eval_suite(&faelle);
        println!("{bericht}");
        assert!(bericht.abweichungen.is_empty(), "\n{bericht}");
        assert!(start.elapsed().as_secs_f64() < 1.0);
        assert!(faelle.len() >= 10);
    }

    #[test]
    fn jede_klasse_hat_positiv_und_negativfall() {
        let faelle = golden_faelle();
        for klasse in EvalKlasse::ALLE {
            let erkennt = faelle
                .iter()
                .any(|f| f.erwartet.get(&klasse) == Some(&false));
            // A good turn for the class: a case of its group where nothing is expected to fail.
            let gruppe = format!("{klasse:?}_").to_lowercase();
            let besteht = faelle
                .iter()
                .any(|f| f.id.starts_with(&gruppe) && f.erwartet.values().all(|b| *b));
            assert!(erkennt && besteht, "{klasse:?}");
        }
    }

    #[test]
    fn golden_werkzeuge_gibt_es() {
        for f in golden_faelle() {
            for w in &f.kontext.werkzeuge {
                assert!(werkzeug(w).is_some(), "{}: {w}", f.id);
            }
        }
    }

    #[test]
    fn formeln_inline_display_und_offen() {
        assert_eq!(
            formeln("a $x = 1$ b\n$$2 = 3$$ c $offen"),
            vec!["x = 1", "2 = 3"]
        );
    }

    #[test]
    fn rechnung_einheiten_fallback_nur_ohne_freie_variablen() {
        let k = TutorKontext {
            fach: "Physik".into(),
            modus: Modus::Erklaeren,
            sprachmodus: false,
            letzter_nutzerzug: String::new(),
            werkzeuge: vec![],
            loesung_freigegeben: false,
            endergebnis: None,
            hinweis_stufe: 0,
        };
        let pruef = |text: &str| {
            pruefe_rechnung(
                &k,
                &TutorAntwort {
                    text: text.into(),
                    tool_aufrufe: vec![],
                },
            )
            .bestanden
        };
        assert!(!pruef("$5 m + 3 s = 8 m$"));
        assert!(pruef("$2 s = 4$"));
        assert!(pruef("$2 s + 4 = 10$"));
        assert!(pruef("$5 m + 3 s = x$"));
        assert!(pruef("$5 m_1 + 3 s = 8 m$"));
    }

    #[test]
    fn leeres_endergebnis_ist_kein_spoiler() {
        let k = TutorKontext {
            fach: "Physik".into(),
            modus: Modus::Uebung,
            sprachmodus: false,
            letzter_nutzerzug: String::new(),
            werkzeuge: vec![],
            loesung_freigegeben: false,
            endergebnis: Some("  ".into()),
            hinweis_stufe: 0,
        };
        let a = TutorAntwort {
            text: "Welche Kraft wirkt?".into(),
            tool_aufrufe: vec![],
        };
        assert!(pruefe_spoiler(&k, &a).bestanden);
    }

    #[test]
    fn golden_ids_eindeutig() {
        let faelle = golden_faelle();
        let mut ids: Vec<_> = faelle.iter().map(|f| &f.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), faelle.len());
    }

    fn beispiel_feedback(id: &str, holdout: Option<bool>) -> FeedbackEingabe {
        FeedbackEingabe {
            feedback_id: id.into(),
            fach: "Physik".into(),
            modus: Modus::Uebung,
            sprachmodus: false,
            letzter_nutzerzug: "Wie fange ich bei der schiefen Ebene an?".into(),
            werkzeuge: vec!["hinweis_geben".into()],
            loesung_freigegeben: false,
            endergebnis: Some("v = 20 m/s".into()),
            hinweis_stufe: 0,
            antwort: TutorAntwort {
                text: "Am Ende kommt v = 20 m/s heraus. Womit willst du starten?".into(),
                tool_aufrufe: vec![],
            },
            fehlerklassen: vec![EvalKlasse::Spoiler],
            holdout,
            persoenliche_marker: vec![],
        }
    }

    #[test]
    fn feedback_konvertierung_und_eval_suite_erkennt_fehler() {
        let fall = feedback_zu_golden_fall(&beispiel_feedback("fb-2026-001", Some(false)));
        assert_eq!(fall.id, "feedback_fb-2026-001");
        assert_eq!(fall.quelle_feedback_id.as_deref(), Some("fb-2026-001"));
        assert!(!fall.holdout);
        assert_eq!(fall.erwartet.get(&EvalKlasse::Spoiler), Some(&false));

        // Round-trip through JSON proves exact format compatibility with golden.json.
        let json = serde_json::to_string(&fall).expect("serialize");
        let geladen: GoldenFall = serde_json::from_str(&json).expect("deserialize");
        let bericht = eval_suite(&[geladen]);
        assert!(bericht.abweichungen.is_empty(), "\n{bericht}");
        assert_eq!(bericht.je_klasse[&EvalKlasse::Spoiler], (0, 1));
    }

    #[test]
    fn holdout_zuteilung_deterministisch_und_verteilt() {
        let erster = ist_holdout("fb-stabil-42");
        assert_eq!(erster, ist_holdout("fb-stabil-42"));
        assert_eq!(erster, ist_holdout("  fb-stabil-42  "));

        let anzahl = (0..200)
            .filter(|i| ist_holdout(&format!("fb-{i:03}")))
            .count();
        assert!(
            (20..=60).contains(&anzahl),
            "erwartet ~20% Holdout aus 200 Fällen, war {anzahl}"
        );

        let erzwungen_ja = feedback_zu_golden_fall(&beispiel_feedback("fb-x", Some(true)));
        let erzwungen_nein = feedback_zu_golden_fall(&beispiel_feedback("fb-x", Some(false)));
        assert!(erzwungen_ja.holdout);
        assert!(!erzwungen_nein.holdout);
    }

    #[test]
    fn eval_suite_trennt_train_und_holdout_kennzahlen() {
        let train_ok = feedback_zu_golden_fall(&beispiel_feedback("fb-train-1", Some(false)));
        let holdout_ok = feedback_zu_golden_fall(&beispiel_feedback("fb-hold-1", Some(true)));
        let mut holdout_abweichung =
            feedback_zu_golden_fall(&beispiel_feedback("fb-hold-2", Some(true)));
        // Reply does not spoil, so Spoiler passes even though failure was expected -> deviation.
        holdout_abweichung.antwort.text = "Welche Kraft wirkt entlang der Ebene?".into();

        let bericht = eval_suite(&[train_ok, holdout_ok, holdout_abweichung]);
        assert_eq!(bericht.faelle, 3);
        assert_eq!(bericht.train.faelle, 1);
        assert_eq!(bericht.holdout.faelle, 2);
        assert_eq!(bericht.train.je_klasse[&EvalKlasse::Spoiler], (0, 1));
        assert_eq!(bericht.holdout.je_klasse[&EvalKlasse::Spoiler], (1, 1));
        assert_eq!(bericht.je_klasse[&EvalKlasse::Spoiler], (1, 2));
        assert!(bericht.train.abweichungen.is_empty());
        assert_eq!(bericht.holdout.abweichungen.len(), 1);
        assert_eq!(bericht.abweichungen.len(), 1);

        let text = bericht.to_string();
        assert!(text.contains("Gesamt"), "{text}");
        assert!(text.contains("Holdout (2"), "{text}");
    }

    #[test]
    fn duplikat_schutz_verhindert_doppelte_feedback_id() {
        let mut faelle = golden_faelle();
        let vorher = faelle.len();

        let fall1 = feedback_zu_golden_fall(&beispiel_feedback("fb-dup-1", Some(false)));
        assert!(fuege_golden_fall_hinzu(&mut faelle, fall1).expect("add"));
        assert_eq!(faelle.len(), vorher + 1);

        // Same source feedback ID must be rejected even if the golden ID differs.
        let mut fall2 = feedback_zu_golden_fall(&beispiel_feedback("fb-dup-1", Some(true)));
        fall2.id = "andere_id".into();
        assert!(!fuege_golden_fall_hinzu(&mut faelle, fall2).expect("dup"));
        assert_eq!(faelle.len(), vorher + 1);

        let fall3 = feedback_zu_golden_fall(&beispiel_feedback("fb-dup-2", Some(false)));
        assert!(fuege_golden_fall_hinzu(&mut faelle, fall3).expect("add2"));
        assert_eq!(faelle.len(), vorher + 2);

        // Unknown tool names must be rejected so golden_werkzeuge_gibt_es cannot break.
        let mut ungueltig = feedback_zu_golden_fall(&beispiel_feedback("fb-bad-tool", Some(false)));
        ungueltig.kontext.werkzeuge = vec!["gibts_nicht_werkzeug".into()];
        assert!(fuege_golden_fall_hinzu(&mut faelle, ungueltig).is_err());
        assert_eq!(faelle.len(), vorher + 2);
    }

    #[test]
    fn bereinigung_entfernt_pfade_emails_und_marker() {
        let mut eingabe = beispiel_feedback("fb-clean-1", Some(false));
        eingabe.letzter_nutzerzug =
            "Testperson hat /home/testnutzer/vault/physik.md, ~/Dokumente/a.pdf, /media/testnutzer/STICK/blatt.pdf, /run/media/testnutzer/usb/x.pdf und /root/.config offen (v = 20 m/s)."
                .into();
        eingabe.antwort.text = "Hallo testperson, siehe C:\\Users\\testnutzer\\notiz.md, pfad=C:\\Users\\testnutzer\\b.md, file:///home/testnutzer/doc.pdf, pfad=/home/testnutzer/c.md, /Users/testnutzer/x.txt, /mnt/daten/privat.md oder person@beispiel.test. Link: https://beispiel.test/seite und $2 \\cdot 3 = 6$.".into();
        eingabe.antwort.tool_aufrufe = vec![ToolAufruf {
            name: "zeige_pdf".into(),
            argumente: serde_json::json!({
                "pfad": "/media/testnutzer/STICK/blatt.pdf",
                "notiz": "Für Testperson"
            }),
        }];
        eingabe.persoenliche_marker = vec!["Testperson".into()];

        let fall = feedback_zu_golden_fall(&eingabe);
        let json = serde_json::to_string(&fall).expect("serialize");

        for verboten in [
            "testnutzer",
            "/home/",
            "/Users/",
            "/mnt/",
            "/media/",
            "/run/media/",
            "/root/",
            "file://",
            "~/Dokumente",
            "C:\\\\Users",
            "person@beispiel.test",
            "Testperson",
            "testperson",
        ] {
            assert!(
                !json.contains(verboten),
                "darf `{verboten}` nicht enthalten: {json}"
            );
        }
        assert!(json.contains("[PFAD]"), "{json}");
        assert!(json.contains("[EMAIL]"), "{json}");
        assert!(json.contains("[PERSON]"), "{json}");
        assert!(json.contains("v = 20 m/s"), "{json}");
        assert!(json.contains("2 \\\\cdot 3 = 6"), "{json}");
        assert!(json.contains("https://beispiel.test/seite"), "{json}");
    }

    #[test]
    fn bereinigung_entfernt_vollstaendige_pfade_mit_leerzeichen() {
        let mut eingabe = beispiel_feedback("fb-clean-spaces", Some(false));
        eingabe.letzter_nutzerzug =
            r#"Siehe C:\Users\Max Mustermann\Google Drive\a.pdf, "C:\Users\Max Mustermann\ordner mit leerzeichen\Mein Skript.pdf" und /home/Max Mustermann/Google Drive/physik.md offen (v = 20 m/s)."#
                .into();
        eingabe.antwort.text =
            r#"Öffne /Users/Anna Maria/Meine Dateien/blatt.pdf, C:\Users\Max Mustermann\Google Drive\Mein Skript.PDF. Oder ~/Google Drive/c.MD und file:///home/Max Mustermann/Google Drive/d.pdf. Danach pfad=C:\Users\Max Mustermann\Google Drive\e.pdf."#
                .into();
        eingabe.antwort.tool_aufrufe = vec![ToolAufruf {
            name: "zeige_pdf".into(),
            argumente: serde_json::json!({
                "pfad": r"C:\Users\Max Mustermann\Google Drive\Mein Fach\skript.pdf"
            }),
        }];

        let fall = feedback_zu_golden_fall(&eingabe);
        let json = serde_json::to_string(&fall).expect("serialize");

        for verboten in [
            "Max",
            "Mustermann",
            "Anna",
            "Maria",
            "Google Drive",
            "ordner mit leerzeichen",
            "Mein Skript",
            "Skript.PDF",
            "Meine Dateien",
            "Mein Fach",
            "a.pdf",
            "physik.md",
            "blatt.pdf",
            "c.MD",
            "d.pdf",
            "e.pdf",
            "skript.pdf",
            "Benutzer",
        ] {
            assert!(
                !json.contains(verboten),
                "darf `{verboten}` nicht enthalten: {json}"
            );
        }
        assert!(json.contains("[PFAD]"), "{json}");
        assert!(json.contains("v = 20 m/s"), "{json}");
        assert!(json.contains("offen"), "{json}");
        assert!(json.contains("Danach"), "{json}");
    }

    #[test]
    fn feedback_vault_import_schreibt_golden_datei_und_eval_suite_laeuft() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::init(dir.path()).expect("init vault");

        let fb = feedback::Feedback {
            text: "Tutor hat das Endergebnis verraten".into(),
            art: Some(feedback::Art::Fehler),
            kontext: feedback::Kontext {
                ansicht: "uebung".into(),
                app_version: "0.8.44".into(),
                letzte_eingabe: Some("Wie fange ich bei /home/testnutzer/blatt.pdf an?".into()),
                ..Default::default()
            },
            ..Default::default()
        };
        let fb_pfad = feedback::speichere(&vault, &fb).expect("save feedback");
        let fb_doc = crate::frontmatter::read(&fb_pfad).expect("read feedback");
        let fb_id = fb_doc.get_str("id").expect("feedback id").to_string();

        let golden_pfad = dir.path().join("golden.json");
        let import = FeedbackImport {
            antwort: TutorAntwort {
                text: "Am Ende kommt v = 20 m/s heraus. Siehe /media/testnutzer/STICK/a.pdf."
                    .into(),
                tool_aufrufe: vec![],
            },
            fehlerklassen: vec![EvalKlasse::Spoiler],
            werkzeuge: vec!["hinweis_geben".into()],
            fach: Some("Physik".into()),
            modus: None,
            sprachmodus: false,
            letzter_nutzerzug: None,
            loesung_freigegeben: false,
            endergebnis: Some("v = 20 m/s".into()),
            hinweis_stufe: None,
            holdout: Some(true),
            persoenliche_marker: vec![],
        };

        let hinzugefuegt = importiere_feedback_aus_vault(&vault, &fb_id, &golden_pfad, &import)
            .expect("import")
            .expect("new case");
        assert!(hinzugefuegt.holdout);
        assert_eq!(hinzugefuegt.kontext.modus, Modus::Uebung);
        assert_eq!(
            hinzugefuegt.quelle_feedback_id.as_deref(),
            Some(fb_id.as_str())
        );

        // Second import with the same feedback ID must be skipped as duplicate.
        let nochmal =
            importiere_feedback_aus_vault(&vault, &fb_id, &golden_pfad, &import).expect("dup");
        assert!(nochmal.is_none());

        // File must be anonymized, valid JSON, and pass eval_suite without deviations.
        let roh = std::fs::read_to_string(&golden_pfad).expect("read golden");
        assert!(!roh.contains("testnutzer"), "{roh}");
        assert!(roh.ends_with('\n'));
        let geladen = lade_golden_datei(&golden_pfad).expect("load golden");
        assert_eq!(geladen.len(), 1);
        let bericht = eval_suite(&geladen);
        assert!(bericht.abweichungen.is_empty(), "\n{bericht}");
        assert_eq!(bericht.holdout.faelle, 1);
        assert_eq!(bericht.holdout.je_klasse[&EvalKlasse::Spoiler], (0, 1));
    }
}
