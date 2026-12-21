//! Single-writer post-session plain-text brief cache (PC2): summarizes current strengths, open
//! gaps, and the last 5 typical errors in ~15 lines of clean plain text (never raw JSON logs).
//! Stored atomically in `.lern/sitzung-steckbrief/<hash>.json` (never in vault git) so the next
//! tutor start loads it with zero log scans and zero startup latency.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_json;
use crate::bretter::protokoll;
use crate::error::{Error, Result};
use crate::ki::{self, Prompt};
use crate::skript_cache::CacheStatus;
use crate::vault::LOCAL_DIR;
use crate::{pdftext, Vault};

pub(crate) const ORDNER: &str = "sitzung-steckbrief";
pub const SCHEMA: u32 = 1;
pub const MAX_STAERKEN: usize = 4;
pub const MAX_LUECKEN: usize = 4;
/// Exact cap for the last typical errors carried over across sessions.
pub const MAX_TYPISCHE_FEHLER: usize = 5;
/// Hard line cap keeping the rendered plain-text brief near ~15 lines.
pub const MAX_ZEILEN: usize = 18;
pub const MAX_KLARTEXT_BYTES: usize = 2048;
pub const MAX_PUNKT_ZEICHEN: usize = 100;

pub const PROMPT_NAME: &str = "sitzung-steckbrief";
pub const STANDARD_PROMPT: &str = include_str!("ki/sitzung-steckbrief.md");
pub const WERKZEUG: &str = "sitzung_steckbrief";

/// Process-local single-writer lock serializing read-check-write updates.
static SCHREIB_SPERRE: Mutex<()> = Mutex::new(());

/// Cached post-session plain-text summary (single local file per Cortex scope).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SitzungSteckbrief.ts"))]
pub struct SitzungSteckbrief {
    pub schema: u32,
    pub cortex: String,
    pub sitzung_id: String,
    pub stempel: String,
    pub aktualisiert: String,
    pub folge: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub staerken: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub luecken: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fehler: Vec<String>,
    pub klartext: String,
}

/// Freshness summary for one Cortex scope's post-session brief.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SitzungSteckbriefStatus.ts"))]
pub struct SteckbriefStatus {
    pub cortex: String,
    pub status: CacheStatus,
    pub stempel_cache: Option<String>,
    pub aktualisiert: Option<String>,
    pub zeilen: usize,
}

/// Prepared prompt input for one cheap post-session summarization call.
#[derive(Debug, Clone)]
pub struct Auftrag {
    pub cortex: String,
    pub sitzung_id: String,
    pub stempel: String,
    pub aktualisiert: String,
    pub datum: String,
    pub staerken_kandidaten: Vec<String>,
    pub luecken_kandidaten: Vec<String>,
    pub fehler_kandidaten: Vec<String>,
    pub prompt: Prompt,
    pub kontext: String,
}

fn scope_key(cortex: Option<&str>) -> Option<String> {
    cortex
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn cache_datei(vault: &Vault, key: &str) -> PathBuf {
    vault
        .root()
        .join(LOCAL_DIR)
        .join(ORDNER)
        .join(format!("{}.json", pdftext::quelle_hash(key)))
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn bereinige_punkt(text: &str) -> String {
    let mut out = String::with_capacity(text.len().min(MAX_PUNKT_ZEICHEN));
    let mut leer = false;
    for ch in text.chars() {
        if matches!(ch, '{' | '}' | '"' | '\r' | '\n') || ch.is_control() {
            if !leer && !out.is_empty() {
                out.push(' ');
                leer = true;
            }
            continue;
        }
        if ch.is_whitespace() {
            if !leer && !out.is_empty() {
                out.push(' ');
                leer = true;
            }
        } else {
            out.push(ch);
            leer = false;
        }
        if out.chars().count() >= MAX_PUNKT_ZEICHEN {
            break;
        }
    }
    out.trim().to_string()
}

fn bereinige_liste(roh: &[String], max: usize) -> Vec<String> {
    let mut out = Vec::new();
    for s in roh {
        let sauber = bereinige_punkt(s);
        if sauber.is_empty() || out.iter().any(|x: &String| x.eq_ignore_ascii_case(&sauber)) {
            continue;
        }
        out.push(sauber);
        if out.len() >= max {
            break;
        }
    }
    out
}

/// Formats strengths, open gaps, and up to 5 recent typical errors into ~15 lines of clean plain
/// text without any raw JSON braces, quotes, or log syntax.
pub fn formatiere_klartext(
    datum: &str,
    staerken: &[String],
    luecken: &[String],
    fehler: &[String],
) -> String {
    let mut zeilen = vec![format!(
        "Stand nach letzter Lernsitzung ({}):",
        bereinige_punkt(datum)
    )];
    let abschnitte = [
        ("Stärken:", staerken, MAX_STAERKEN),
        ("Offene Lücken:", luecken, MAX_LUECKEN),
        ("Letzte typische Fehler:", fehler, MAX_TYPISCHE_FEHLER),
    ];
    for (kopf, punkte, cap) in abschnitte {
        if punkte.is_empty() {
            continue;
        }
        if zeilen.len() >= MAX_ZEILEN {
            break;
        }
        zeilen.push(kopf.to_string());
        for p in punkte.iter().take(cap) {
            if zeilen.len() >= MAX_ZEILEN {
                break;
            }
            zeilen.push(format!("- {}", bereinige_punkt(p)));
        }
    }
    let mut text = zeilen.join("\n");
    if text.len() > MAX_KLARTEXT_BYTES {
        let mut ende = MAX_KLARTEXT_BYTES;
        while ende > 0 && !text.is_char_boundary(ende) {
            ende -= 1;
        }
        text.truncate(ende);
        if let Some(pos) = text.rfind('\n') {
            text.truncate(pos);
        }
    }
    text
}

/// Reads the single cached post-session brief directly from `.lern/sitzung-steckbrief/` (O(1),
/// zero log scans). Returns `None` without a Cortex scope, or when missing or corrupt.
pub fn lesen(vault: &Vault, cortex: Option<&str>) -> Option<SitzungSteckbrief> {
    let key = scope_key(cortex)?;
    let text = std::fs::read_to_string(cache_datei(vault, &key)).ok()?;
    let s: SitzungSteckbrief = serde_json::from_str(&text).ok()?;
    (s.schema == SCHEMA && s.cortex == key).then_some(s)
}

/// Returns only the cached ~15-line plain-text brief for immediate tutor startup (zero JSON,
/// zero log scans, zero startup latency).
pub fn klartext_fuer_tutor(vault: &Vault, cortex: Option<&str>) -> Option<String> {
    lesen(vault, cortex)
        .map(|s| s.klartext)
        .filter(|t| !t.trim().is_empty())
}

/// Reports freshness of the cached brief compared to an optional expected session stamp.
pub fn status(
    vault: &Vault,
    cortex: Option<&str>,
    erwarteter_stempel: Option<&str>,
) -> SteckbriefStatus {
    let Some(key) = scope_key(cortex) else {
        return SteckbriefStatus {
            cortex: String::new(),
            status: CacheStatus::Fehlt,
            stempel_cache: None,
            aktualisiert: None,
            zeilen: 0,
        };
    };
    match lesen(vault, Some(&key)) {
        None => SteckbriefStatus {
            cortex: key,
            status: CacheStatus::Fehlt,
            stempel_cache: None,
            aktualisiert: None,
            zeilen: 0,
        },
        Some(s) => {
            let st = match erwarteter_stempel {
                Some(erw) if erw != s.stempel => CacheStatus::Veraltet,
                _ => CacheStatus::Aktuell,
            };
            SteckbriefStatus {
                cortex: key,
                status: st,
                stempel_cache: Some(s.stempel),
                aktualisiert: Some(s.aktualisiert),
                zeilen: s.klartext.lines().count(),
            }
        }
    }
}

struct NeuerSteckbrief<'a> {
    cortex: &'a str,
    sitzung_id: &'a str,
    stempel: &'a str,
    aktualisiert: &'a str,
    datum: &'a str,
    staerken: Vec<String>,
    luecken: Vec<String>,
    fehler: Vec<String>,
}

fn schreibe_single_writer(vault: &Vault, neu: NeuerSteckbrief<'_>) -> Result<SitzungSteckbrief> {
    let _guard = SCHREIB_SPERRE.lock().unwrap_or_else(|e| e.into_inner());
    let neu_dt = DateTime::parse_from_rfc3339(neu.aktualisiert)
        .map_err(|_| abgelehnt("Ungültiger Zeitstempel für Sitzungs-Steckbrief."))?;
    let folge = match lesen(vault, Some(neu.cortex)) {
        Some(alt) => {
            if let Ok(alt_dt) = DateTime::parse_from_rfc3339(&alt.aktualisiert) {
                if neu_dt < alt_dt {
                    return Err(abgelehnt(
                        "Älterer Sitzungs-Steckbrief darf einen neueren Stand nicht überschreiben.",
                    ));
                }
            }
            alt.folge.saturating_add(1)
        }
        None => 1,
    };
    let staerken = bereinige_liste(&neu.staerken, MAX_STAERKEN);
    let luecken = bereinige_liste(&neu.luecken, MAX_LUECKEN);
    let fehler = bereinige_liste(&neu.fehler, MAX_TYPISCHE_FEHLER);
    let klartext = formatiere_klartext(neu.datum, &staerken, &luecken, &fehler);
    let brief = SitzungSteckbrief {
        schema: SCHEMA,
        cortex: neu.cortex.to_string(),
        sitzung_id: neu.sitzung_id.to_string(),
        stempel: neu.stempel.to_string(),
        aktualisiert: neu.aktualisiert.to_string(),
        folge,
        staerken,
        luecken,
        fehler,
        klartext,
    };
    let wert = serde_json::to_value(&brief)?;
    write_json(&cache_datei(vault, neu.cortex), &wert)?;
    Ok(brief)
}

fn sammle_sitzungsfakten(
    vault: &Vault,
    cortex: &str,
    brett_id: &str,
) -> (usize, Vec<String>, Vec<String>, Vec<String>) {
    let events = protokoll::lesen(vault, Some(brett_id)).unwrap_or_default();
    let mut fragen: HashMap<String, String> = HashMap::new();
    let mut staerken = Vec::new();
    let mut luecken = Vec::new();
    let mut fehler = Vec::new();

    for e in &events {
        let str_f = |k: &str| e.get(k).and_then(Value::as_str).map(str::trim);
        match str_f("art") {
            Some("wb_frage") | Some("wb_frage_offen") => {
                if let Some(id) = str_f("frage") {
                    let text = str_f("text")
                        .or_else(|| str_f("frage_text"))
                        .unwrap_or("Aufgabe");
                    fragen.insert(id.to_string(), bereinige_punkt(text));
                }
            }
            Some("wb_abschluss") => {
                for item in e["allein"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    staerken.push(item.to_string());
                }
                for key in ["mit_hilfe", "offen"] {
                    for item in e[key]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                    {
                        luecken.push(item.to_string());
                    }
                }
            }
            Some("wb_frage_beantwortet")
                if e.get("richtig").and_then(Value::as_bool) == Some(false) =>
            {
                let label = str_f("frage")
                    .and_then(|id| fragen.get(id))
                    .cloned()
                    .unwrap_or_else(|| "Falsche Antwort".into());
                fehler.push(label);
            }
            Some("wb_frage_bewertet") if str_f("urteil") == Some("korrigiert") => {
                let label = str_f("frage")
                    .and_then(|id| fragen.get(id))
                    .cloned()
                    .unwrap_or_else(|| "Korrigierter Ansatz".into());
                fehler.push(label);
            }
            _ => {}
        }
    }
    // Keep newest errors first, then carry over previous brief entries if space remains.
    fehler.reverse();
    if let Some(alt) = lesen(vault, Some(cortex)) {
        fehler.extend(alt.fehler);
    }
    (
        events.len(),
        bereinige_liste(&staerken, MAX_STAERKEN),
        bereinige_liste(&luecken, MAX_LUECKEN),
        bereinige_liste(&fehler, MAX_TYPISCHE_FEHLER),
    )
}

/// Builds and saves the deterministic plain-text brief atomically (offline / fallback / instant
/// post-session update without waiting for a paid call). Without a Cortex, nothing is written.
pub fn erstelle_lokal(
    vault: &Vault,
    cortex: Option<&str>,
    brett_id: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<SitzungSteckbrief>> {
    let Some(key) = scope_key(cortex) else {
        return Ok(None);
    };
    let aktualisiert = jetzt.to_rfc3339_opts(SecondsFormat::Secs, false);
    let datum = jetzt.date_naive().format("%Y-%m-%d").to_string();
    let (anzahl, staerken, luecken, fehler) = sammle_sitzungsfakten(vault, &key, brett_id);
    let stempel = format!("{brett_id}:{anzahl}:{aktualisiert}");
    schreibe_single_writer(
        vault,
        NeuerSteckbrief {
            cortex: &key,
            sitzung_id: brett_id,
            stempel: &stempel,
            aktualisiert: &aktualisiert,
            datum: &datum,
            staerken,
            luecken,
            fehler,
        },
    )
    .map(Some)
}

/// Prepares compact plain-text input for one cheap post-session summarization model call.
pub fn auftrag(
    vault: &Vault,
    cortex: Option<&str>,
    brett_id: &str,
    jetzt: DateTime<FixedOffset>,
) -> ki::Result<Auftrag> {
    let key = scope_key(cortex)
        .ok_or_else(|| abgelehnt("Ohne Cortex wird kein Sitzungs-Steckbrief erstellt."))?;
    let aktualisiert = jetzt.to_rfc3339_opts(SecondsFormat::Secs, false);
    let datum = jetzt.date_naive().format("%Y-%m-%d").to_string();
    let (anzahl, staerken, luecken, fehler) = sammle_sitzungsfakten(vault, &key, brett_id);
    let stempel = format!("{brett_id}:{anzahl}:{aktualisiert}");

    let mut kontext = format!("Sitzung vom {datum} (Scope: {key}).\n");
    if let Some(alt) = lesen(vault, Some(&key)) {
        kontext.push_str("\nBisheriger Steckbrief:\n");
        kontext.push_str(&alt.klartext);
        kontext.push('\n');
    }
    kontext.push_str("\nBeobachtete Fakten dieser Sitzung:\n");
    for (kopf, liste) in [
        ("Stärken", &staerken),
        ("Lücken", &luecken),
        ("Fehler", &fehler),
    ] {
        if !liste.is_empty() {
            kontext.push_str(&format!("{kopf}: {}\n", liste.join("; ")));
        }
    }
    Ok(Auftrag {
        cortex: key,
        sitzung_id: brett_id.to_string(),
        stempel,
        aktualisiert,
        datum,
        staerken_kandidaten: staerken,
        luecken_kandidaten: luecken,
        fehler_kandidaten: fehler,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// Tool schema for the single cheap post-session summarization call.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Speichert den kompakten Klartext-Steckbrief (Stärken, offene Lücken, letzte 5 Fehler). Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["staerken", "luecken", "fehler"],
            "properties": {
                "staerken": {"type": "array", "maxItems": MAX_STAERKEN, "items": {"type": "string"}},
                "luecken": {"type": "array", "maxItems": MAX_LUECKEN, "items": {"type": "string"}},
                "fehler": {"type": "array", "maxItems": MAX_TYPISCHE_FEHLER, "items": {"type": "string"}},
            },
        },
    }])
}

fn strings_aus_json(wert: &Value) -> Vec<String> {
    wert.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

/// Validates tool output, strips raw JSON syntax, caps typical errors to 5, enforces single-writer
/// monotonicity, and stores the plain-text brief atomically.
pub fn annehmen(vault: &Vault, auftrag: &Auftrag, eingabe: &Value) -> Result<SitzungSteckbrief> {
    if !eingabe.is_object() {
        return Err(abgelehnt("Ungültige Antwort des Sitzungs-Steckbriefs."));
    }
    let staerken = strings_aus_json(&eingabe["staerken"]);
    let luecken = strings_aus_json(&eingabe["luecken"]);
    let fehler = strings_aus_json(&eingabe["fehler"]);
    schreibe_single_writer(
        vault,
        NeuerSteckbrief {
            cortex: &auftrag.cortex,
            sitzung_id: &auftrag.sitzung_id,
            stempel: &auftrag.stempel,
            aktualisiert: &auftrag.aktualisiert,
            datum: &auftrag.datum,
            staerken: if staerken.is_empty() {
                auftrag.staerken_kandidaten.clone()
            } else {
                staerken
            },
            luecken: if luecken.is_empty() {
                auftrag.luecken_kandidaten.clone()
            } else {
                luecken
            },
            fehler: if fehler.is_empty() {
                auftrag.fehler_kandidaten.clone()
            } else {
                fehler
            },
        },
    )
}

#[cfg(test)]
mod tests;
