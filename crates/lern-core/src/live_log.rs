//! Device-local session log for live-mode latency and audio diagnostics (0.8.14, LV1).
//!
//! Written only to the app data directory (`<app_data>/live-latenz.jsonl`), never into the vault.
//! Each line is one live round with relative timestamps (ms since speech end), tool durations,
//! audio buffer underruns, interruptions, and follow-up flags.

use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// File name inside the device's app data directory.
pub const DATEINAME: &str = "live-latenz.jsonl";

/// App identifier matching `app/src-tauri/tauri.conf.json`.
const APP_ID: &str = "at.oisela.lernplattform";

/// One tool call observed during a live round.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WerkzeugZeit {
    pub name: String,
    pub dauer_ms: u64,
}

/// One live round with timestamps relative to speech end (`sprachende_ms = Some(0)`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LiveRunde {
    /// RFC 3339 timestamp when the round was recorded.
    pub zeit: String,
    /// Active path, e.g. `"abo"`, `"api"`, `"gemini_live"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sprachende_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erkennung_fertig_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anfrage_modell_ms: Option<u64>,
    /// Context and prompt assembly completed, in ms since speech end (#2342).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kontext_fertig_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erstes_token_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erster_satz_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stimme_start_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ton_hoerbar_ms: Option<u64>,
    /// When a short acknowledgement played while waiting for tools/model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quittung_ms: Option<u64>,
    /// Prompt-cache read tokens reported by the provider across this round's model calls (#2342).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_treffer: Option<u64>,
    /// Thinking/reasoning tokens reported by the provider across this round's model calls (#2342).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub werkzeuge: Vec<WerkzeugZeit>,
    #[serde(default)]
    pub werkzeug_vor_satz: bool,
    /// Number of audio buffer underruns during playback in this round.
    #[serde(default)]
    pub unterlaeufe: u64,
    /// Total silence inserted by underruns, in milliseconds.
    #[serde(default)]
    pub unterlauf_ms: u64,
    /// Number of sentences sent to TTS in this round.
    #[serde(default)]
    pub satzgrenzen: u64,
    /// Why this round was cut off, e.g. `"unterbrechen"`, `"folgesatz"`, `"nutzer"`, `"fehler"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abgebrochen_durch: Option<String>,
    /// True if this round started while a previous round was still active.
    #[serde(default)]
    pub folgesatz: bool,
    /// True if starting this round aborted the previous in-flight model round.
    #[serde(default)]
    pub vorige_abgebrochen: bool,
    /// True if text was shown but filtered to empty before TTS.
    #[serde(default)]
    pub gefiltert_leer: bool,
}

/// Summary statistics for one latency segment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AbschnittStat {
    pub name: &'static str,
    pub anzahl: usize,
    pub median_ms: Option<u64>,
    pub max_ms: Option<u64>,
}

/// Aggregated report over the last N live rounds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveAuswertung {
    pub runden: usize,
    pub abschnitte: Vec<AbschnittStat>,
    pub werkzeug_runden: usize,
    pub werkzeug_vor_satz: usize,
    pub werkzeug_median_ms: Option<u64>,
    pub werkzeug_max_ms: Option<u64>,
    pub unterlaeufe_gesamt: u64,
    pub unterlaeufe_max: u64,
    pub unterlauf_ms_gesamt: u64,
    pub abbrueche: BTreeMap<String, usize>,
    pub folgesaetze: usize,
    pub vorige_abgebrochen: usize,
    pub gefiltert_leer: usize,
    pub cache_treffer_runden: usize,
    pub cache_treffer_median: Option<u64>,
    pub thinking_tokens_runden: usize,
    pub thinking_tokens_median: Option<u64>,
}

/// Default device-local log path matching Tauri's `app_data_dir()` and `LERN_APP_DATEN`.
pub fn standard_pfad() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("LERN_APP_DATEN").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(dir).join(DATEINAME));
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join(APP_ID).join(DATEINAME))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|h| {
            PathBuf::from(h)
                .join("Library")
                .join("Application Support")
                .join(APP_ID)
                .join(DATEINAME)
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let basis = std::env::var_os("XDG_DATA_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share"))
            })?;
        Some(basis.join(APP_ID).join(DATEINAME))
    }
}

/// Appends one round as a single sorted-key JSON line.
pub fn schreibe_runde(pfad: &Path, runde: &LiveRunde) -> io::Result<()> {
    if let Some(eltern) = pfad.parent() {
        fs::create_dir_all(eltern)?;
    }
    // `serde_json::to_value` uses a BTreeMap, guaranteeing sorted JSON keys per CLAUDE.md.
    let wert =
        serde_json::to_value(runde).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    let mut zeile =
        serde_json::to_string(&wert).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    zeile.push('\n');
    let mut datei = OpenOptions::new().create(true).append(true).open(pfad)?;
    datei.write_all(zeile.as_bytes())?;
    datei.sync_data()
}

/// Reads up to the last `letzte` valid rounds from the JSONL file. Missing file yields empty.
pub fn lese_runden(pfad: &Path, letzte: usize) -> io::Result<Vec<LiveRunde>> {
    if !pfad.exists() || letzte == 0 {
        return Ok(Vec::new());
    }
    let inhalt = fs::read_to_string(pfad)?;
    let mut alle: Vec<LiveRunde> = inhalt
        .lines()
        .filter(|z| !z.trim().is_empty())
        .filter_map(|z| serde_json::from_str::<LiveRunde>(z).ok())
        .collect();
    if alle.len() > letzte {
        alle.drain(..alle.len() - letzte);
    }
    Ok(alle)
}

fn median(mut werte: Vec<u64>) -> (Option<u64>, Option<u64>) {
    if werte.is_empty() {
        return (None, None);
    }
    werte.sort_unstable();
    let max = *werte.last().unwrap();
    let mid = werte.len() / 2;
    let med = if werte.len() % 2 == 1 {
        werte[mid]
    } else {
        (werte[mid - 1] + werte[mid]) / 2
    };
    (Some(med), Some(max))
}

fn diff(start: Option<u64>, ende: Option<u64>) -> Option<u64> {
    ende?.checked_sub(start?)
}

fn abschnitt(name: &'static str, werte: Vec<u64>) -> AbschnittStat {
    let anzahl = werte.len();
    let (median_ms, max_ms) = median(werte);
    AbschnittStat {
        name,
        anzahl,
        median_ms,
        max_ms,
    }
}

/// Computes median and worst-case durations per segment plus audio/tool/interruption summaries.
pub fn auswerten(runden: &[LiveRunde]) -> LiveAuswertung {
    let sammle = |f: fn(&LiveRunde) -> Option<u64>| runden.iter().filter_map(f).collect::<Vec<_>>();

    let abschnitte = vec![
        abschnitt(
            "Sprachende → Erkennung",
            sammle(|r| diff(r.sprachende_ms, r.erkennung_fertig_ms)),
        ),
        abschnitt(
            "Erkennung → Modell",
            sammle(|r| diff(r.erkennung_fertig_ms, r.anfrage_modell_ms)),
        ),
        abschnitt(
            "Modell → 1. Token",
            sammle(|r| diff(r.anfrage_modell_ms, r.erstes_token_ms)),
        ),
        abschnitt(
            "1. Token → 1. Satz",
            sammle(|r| diff(r.erstes_token_ms, r.erster_satz_ms)),
        ),
        abschnitt(
            "1. Satz → Stimme startet",
            sammle(|r| diff(r.erster_satz_ms, r.stimme_start_ms)),
        ),
        abschnitt(
            "Stimme startet → Ton hörbar",
            sammle(|r| diff(r.stimme_start_ms, r.ton_hoerbar_ms)),
        ),
        abschnitt(
            "Gesamt (Sprachende → Ton)",
            sammle(|r| diff(r.sprachende_ms, r.ton_hoerbar_ms)),
        ),
        abschnitt(
            "Anfrage → Kontext",
            sammle(|r| diff(r.anfrage_modell_ms, r.kontext_fertig_ms)),
        ),
        abschnitt(
            "Kontext → 1. Token",
            sammle(|r| diff(r.kontext_fertig_ms, r.erstes_token_ms)),
        ),
    ];

    let werkzeug_summen: Vec<u64> = runden
        .iter()
        .filter(|r| !r.werkzeuge.is_empty())
        .map(|r| r.werkzeuge.iter().map(|w| w.dauer_ms).sum())
        .collect();
    let werkzeug_runden = werkzeug_summen.len();
    let (werkzeug_median_ms, werkzeug_max_ms) = median(werkzeug_summen);
    let werkzeug_vor_satz = runden.iter().filter(|r| r.werkzeug_vor_satz).count();

    let unterlaeufe_gesamt = runden.iter().map(|r| r.unterlaeufe).sum();
    let unterlaeufe_max = runden.iter().map(|r| r.unterlaeufe).max().unwrap_or(0);
    let unterlauf_ms_gesamt = runden.iter().map(|r| r.unterlauf_ms).sum();

    let mut abbrueche = BTreeMap::new();
    for r in runden {
        if let Some(grund) = &r.abgebrochen_durch {
            *abbrueche.entry(grund.clone()).or_insert(0) += 1;
        }
    }

    let folgesaetze = runden.iter().filter(|r| r.folgesatz).count();
    let vorige_abgebrochen = runden.iter().filter(|r| r.vorige_abgebrochen).count();
    let gefiltert_leer = runden.iter().filter(|r| r.gefiltert_leer).count();

    let cache_werte = sammle(|r| r.cache_treffer);
    let cache_treffer_runden = cache_werte.len();
    let (cache_treffer_median, _) = median(cache_werte);

    let thinking_werte = sammle(|r| r.thinking_tokens);
    let thinking_tokens_runden = thinking_werte.len();
    let (thinking_tokens_median, _) = median(thinking_werte);

    LiveAuswertung {
        runden: runden.len(),
        abschnitte,
        werkzeug_runden,
        werkzeug_vor_satz,
        werkzeug_median_ms,
        werkzeug_max_ms,
        unterlaeufe_gesamt,
        unterlaeufe_max,
        unterlauf_ms_gesamt,
        abbrueche,
        folgesaetze,
        vorige_abgebrochen,
        gefiltert_leer,
        cache_treffer_runden,
        cache_treffer_median,
        thinking_tokens_runden,
        thinking_tokens_median,
    }
}

fn fmt_ms(v: Option<u64>) -> String {
    match v {
        Some(ms) => format!("{ms} ms"),
        None => "–".into(),
    }
}

/// Formats `LiveAuswertung` as a compact German CLI table.
pub fn tabelle(a: &LiveAuswertung) -> String {
    if a.runden == 0 {
        return "Noch keine Live-Runden aufgezeichnet.".into();
    }
    let mut out = format!("Live-Verzögerung (letzte {} Runden)\n\n", a.runden);
    out.push_str(&format!(
        "{:<30} {:>5} {:>10} {:>12}\n",
        "Abschnitt", "n", "Median", "Schlechteste"
    ));
    out.push_str(&"-".repeat(60));
    out.push('\n');
    for s in &a.abschnitte {
        out.push_str(&format!(
            "{:<30} {:>5} {:>10} {:>12}\n",
            s.name,
            s.anzahl,
            fmt_ms(s.median_ms),
            fmt_ms(s.max_ms),
        ));
    }
    out.push('\n');
    out.push_str(&format!(
        "Werkzeuge: {} Runden ({} vor 1. Satz), Median {}, Schlechteste {}\n",
        a.werkzeug_runden,
        a.werkzeug_vor_satz,
        fmt_ms(a.werkzeug_median_ms),
        fmt_ms(a.werkzeug_max_ms),
    ));
    if a.cache_treffer_runden > 0 {
        out.push_str(&format!(
            "Cache-Treffer: {} Runden, Median {} Tokens\n",
            a.cache_treffer_runden,
            a.cache_treffer_median.unwrap_or(0),
        ));
    }
    if a.thinking_tokens_runden > 0 {
        out.push_str(&format!(
            "Thinking-Tokens: {} Runden, Median {} Tokens\n",
            a.thinking_tokens_runden,
            a.thinking_tokens_median.unwrap_or(0),
        ));
    }
    out.push_str(&format!(
        "Audio-Unterläufe: {} gesamt (max {} je Runde, {} ms Lücken)\n",
        a.unterlaeufe_gesamt, a.unterlaeufe_max, a.unterlauf_ms_gesamt
    ));
    out.push_str(&format!(
        "Folgesätze: {} (vorige Runde abgebrochen: {})\n",
        a.folgesaetze, a.vorige_abgebrochen
    ));
    if a.gefiltert_leer > 0 {
        out.push_str(&format!(
            "Leer gefiltert (Formel/Markdown): {} Runden\n",
            a.gefiltert_leer
        ));
    }
    if !a.abbrueche.is_empty() {
        let teile: Vec<String> = a
            .abbrueche
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect();
        out.push_str(&format!("Abbrüche: {}\n", teile.join(", ")));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn beispiel(
        erkennung: u64,
        anfrage: u64,
        token: u64,
        satz: u64,
        stimme: u64,
        ton: u64,
    ) -> LiveRunde {
        LiveRunde {
            zeit: "2026-12-04T12:00:00+01:00".into(),
            weg: Some("api".into()),
            sprachende_ms: Some(0),
            erkennung_fertig_ms: Some(erkennung),
            anfrage_modell_ms: Some(anfrage),
            erstes_token_ms: Some(token),
            erster_satz_ms: Some(satz),
            stimme_start_ms: Some(stimme),
            ton_hoerbar_ms: Some(ton),
            ..LiveRunde::default()
        }
    }

    #[test]
    fn write_and_read_last_n_rounds_with_sorted_keys() {
        let dir = tempdir().unwrap();
        let pfad = dir.path().join("live-latenz.jsonl");
        for i in 1..=5 {
            let mut r = beispiel(100 * i, 150 * i, 400 * i, 600 * i, 650 * i, 900 * i);
            r.satzgrenzen = i;
            schreibe_runde(&pfad, &r).unwrap();
        }
        // Corrupt line must be skipped without failing.
        let mut f = OpenOptions::new().append(true).open(&pfad).unwrap();
        writeln!(f, "{{kaputt").unwrap();

        let roh = fs::read_to_string(&pfad).unwrap();
        let erste_zeile = roh.lines().next().unwrap();
        assert!(
            erste_zeile.find("\"anfrage_modell_ms\"") < erste_zeile.find("\"zeit\""),
            "JSON keys must be sorted: {erste_zeile}"
        );

        let letzte = lese_runden(&pfad, 3).unwrap();
        assert_eq!(letzte.len(), 3);
        assert_eq!(letzte[0].satzgrenzen, 3);
        assert_eq!(letzte[2].satzgrenzen, 5);
    }

    #[test]
    fn missing_file_returns_empty_and_clean_message() {
        let dir = tempdir().unwrap();
        let runden = lese_runden(&dir.path().join("fehlt.jsonl"), 20).unwrap();
        assert!(runden.is_empty());
        assert_eq!(
            tabelle(&auswerten(&runden)),
            "Noch keine Live-Runden aufgezeichnet."
        );
    }

    #[test]
    fn auswerten_computes_median_worst_tools_underruns_and_followups() {
        let mut r1 = beispiel(200, 250, 750, 1050, 1100, 1500);
        r1.werkzeuge.push(WerkzeugZeit {
            name: "brett_block".into(),
            dauer_ms: 800,
        });
        r1.werkzeug_vor_satz = true;
        r1.unterlaeufe = 2;
        r1.unterlauf_ms = 60;

        let mut r2 = beispiel(300, 360, 1160, 1360, 1400, 1900);
        r2.folgesatz = true;
        r2.vorige_abgebrochen = true;
        r2.abgebrochen_durch = Some("unterbrechen".into());
        r2.gefiltert_leer = true;

        let r3 = beispiel(500, 600, 2600, 3100, 3200, 4000);

        let a = auswerten(&[r1, r2, r3]);
        assert_eq!(a.runden, 3);
        // Sprachende → Erkennung: [200, 300, 500] -> median 300, max 500
        assert_eq!(a.abschnitte[0].median_ms, Some(300));
        assert_eq!(a.abschnitte[0].max_ms, Some(500));
        // Gesamt: [1500, 1900, 4000] -> median 1900, max 4000
        assert_eq!(a.abschnitte[6].median_ms, Some(1900));
        assert_eq!(a.abschnitte[6].max_ms, Some(4000));
        assert_eq!(a.werkzeug_runden, 1);
        assert_eq!(a.werkzeug_vor_satz, 1);
        assert_eq!(a.werkzeug_median_ms, Some(800));
        assert_eq!(a.unterlaeufe_gesamt, 2);
        assert_eq!(a.unterlauf_ms_gesamt, 60);
        assert_eq!(a.folgesaetze, 1);
        assert_eq!(a.vorige_abgebrochen, 1);
        assert_eq!(a.gefiltert_leer, 1);
        assert_eq!(a.abbrueche.get("unterbrechen"), Some(&1));

        let text = tabelle(&a);
        assert!(text.contains("Sprachende → Erkennung"), "{text}");
        assert!(text.contains("300 ms"), "{text}");
        assert!(text.contains("4000 ms"), "{text}");
        assert!(text.contains("Audio-Unterläufe: 2 gesamt"), "{text}");
        assert!(text.contains("unterbrechen=1"), "{text}");
    }

    #[test]
    fn phase_times_cache_and_thinking_roundtrip_and_backwards_compat() {
        let dir = tempdir().unwrap();
        let pfad = dir.path().join("live-latenz.jsonl");

        // Legacy log line written before #2342 (no kontext_fertig_ms, cache_treffer, thinking_tokens).
        let alt = r#"{"anfrage_modell_ms":250,"erkennung_fertig_ms":200,"erster_satz_ms":900,"erstes_token_ms":600,"sprachende_ms":0,"stimme_start_ms":920,"ton_hoerbar_ms":1300,"weg":"api","zeit":"2026-12-10T10:00:00+01:00"}"#;
        fs::write(&pfad, format!("{alt}\n")).unwrap();

        // Round with all new phase and usage fields.
        let mut neu = beispiel(180, 220, 700, 950, 960, 1350);
        neu.kontext_fertig_ms = Some(290);
        neu.cache_treffer = Some(12_400);
        neu.thinking_tokens = Some(320);
        schreibe_runde(&pfad, &neu).unwrap();

        // Round without optional new fields must omit them on serialization.
        let minimal = LiveRunde {
            zeit: "2026-12-16T12:00:00+01:00".into(),
            ..LiveRunde::default()
        };
        let min_json = serde_json::to_string(&minimal).unwrap();
        assert!(!min_json.contains("kontext_fertig_ms"), "{min_json}");
        assert!(!min_json.contains("cache_treffer"), "{min_json}");
        assert!(!min_json.contains("thinking_tokens"), "{min_json}");

        let runden = lese_runden(&pfad, 10).unwrap();
        assert_eq!(runden.len(), 2);
        assert_eq!(runden[0].kontext_fertig_ms, None);
        assert_eq!(runden[0].cache_treffer, None);
        assert_eq!(runden[0].thinking_tokens, None);
        assert_eq!(runden[1].kontext_fertig_ms, Some(290));
        assert_eq!(runden[1].cache_treffer, Some(12_400));
        assert_eq!(runden[1].thinking_tokens, Some(320));

        let a = auswerten(&runden);
        assert_eq!(a.abschnitte[7].name, "Anfrage → Kontext");
        assert_eq!(a.abschnitte[7].anzahl, 1);
        assert_eq!(a.abschnitte[7].median_ms, Some(70));
        assert_eq!(a.abschnitte[8].name, "Kontext → 1. Token");
        assert_eq!(a.abschnitte[8].anzahl, 1);
        assert_eq!(a.abschnitte[8].median_ms, Some(410));
        assert_eq!(a.cache_treffer_runden, 1);
        assert_eq!(a.cache_treffer_median, Some(12_400));
        assert_eq!(a.thinking_tokens_runden, 1);
        assert_eq!(a.thinking_tokens_median, Some(320));

        let text = tabelle(&a);
        assert!(text.contains("Anfrage → Kontext"), "{text}");
        assert!(
            text.contains("Cache-Treffer: 1 Runden, Median 12400 Tokens"),
            "{text}"
        );
        assert!(
            text.contains("Thinking-Tokens: 1 Runden, Median 320 Tokens"),
            "{text}"
        );
    }
}
