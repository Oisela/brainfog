//! Podcast core (`0.9 A1`): data model, cost/duration preview, atomic file-vault
//! persistence (`<Cortex>/Podcasts/<slug>.podcast.json`) and pure-Rust audio stitching
//! with deterministic drill silence.

pub mod audio;
pub mod speicher;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::slug::slug;
use crate::Id;

pub use audio::{
    pcm16_dauer_s, pcm16_zu_wav, stiche_pcm_zu_wav, stille_pcm16, verkette_mp3, WavFormat,
    STANDARD_KANAELE, STANDARD_SAMPLE_RATE,
};
pub use speicher::{
    lade_folge, liste_folgen, loesche_folge, pruefe_slug, speichere_folge, DATEI_ENDUNG, ORDNER,
};

/// Current JSON schema version of `<slug>.podcast.json`.
pub const SCHEMA_VERSION: u32 = 1;

/// Default thinking pause (in seconds) for `PodcastFormat::PruefungsDrill`.
pub const DRILL_STILLE_STANDARD_S: f64 = 7.0;

/// ElevenLabs Text to Dialogue price per 1,000 characters (`v0.9-vorbereitung.md`).
pub const ELEVENLABS_USD_JE_1000_ZEICHEN: f64 = 0.04;

/// Conservative estimate for Gemini Flash TTS per 1,000 characters (~0.03 $ per 5 min).
pub const GEMINI_TTS_USD_JE_1000_ZEICHEN: f64 = 0.006;

/// Average spoken rate used for deterministic duration estimates (~150 words/min).
pub const ZEICHEN_PRO_SEKUNDE: f64 = 15.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PodcastFormat {
    Gespraech,
    Briefing,
    PruefungsDrill,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PodcastLaenge {
    Kurz,
    Mittel,
    Lang,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PodcastTiefe {
    Ueberblick,
    Pruefungsniveau,
    FokusLuecken,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PodcastAnbieter {
    GeminiTts,
    ElevenLabs,
}

/// One spoken turn inside a chapter.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SprecherTurn {
    pub sprecher: String,
    pub text: String,
    #[serde(default)]
    pub start_s: f64,
    #[serde(default)]
    pub ende_s: f64,
    /// Deterministic silence appended after this turn (e.g. 6–10 s in `PruefungsDrill`).
    /// Never sent to TTS, so it costs 0 TTS tokens.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pause_nach_s: Option<f64>,
}

/// One chapter of a podcast episode with exact timestamps.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PodcastKapitel {
    pub titel: String,
    #[serde(default)]
    pub start_s: f64,
    #[serde(default)]
    pub ende_s: f64,
    #[serde(default)]
    pub turns: Vec<SprecherTurn>,
}

/// A bookmark created while listening ("Stelle merken / Nachfragen").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PodcastLesezeichen {
    pub id: Id,
    pub zeit_s: f64,
    pub zitat: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frage: Option<String>,
    pub erstellt_am: DateTime<Utc>,
}

fn standard_schema() -> u32 {
    SCHEMA_VERSION
}

/// Persistent metadata and timed transcript of one podcast episode (`<slug>.podcast.json`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PodcastFolge {
    #[serde(default = "standard_schema")]
    pub schema: u32,
    pub id: Id,
    pub slug: String,
    pub titel: String,
    pub format: PodcastFormat,
    pub laenge: PodcastLaenge,
    pub tiefe: PodcastTiefe,
    pub sprache: String,
    pub anbieter: PodcastAnbieter,
    #[serde(default)]
    pub quellen: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_datei: Option<String>,
    #[serde(default)]
    pub dauer_s: f64,
    #[serde(default)]
    pub gehoert_s: f64,
    pub erstellt_am: DateTime<Utc>,
    #[serde(default)]
    pub kapitel: Vec<PodcastKapitel>,
    #[serde(default)]
    pub lesezeichen: Vec<PodcastLesezeichen>,
}

/// Deterministic pre-synthesis cost and duration preview.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct KostenVorschau {
    /// Spoken characters billed by TTS (drill silence is excluded).
    pub zeichen: usize,
    /// Total deterministic silence in seconds across all turns.
    pub stille_s: f64,
    /// Estimated total duration in seconds (speech + silence).
    pub dauer_s: f64,
    /// Estimated synthesis cost in USD.
    pub kosten_usd: f64,
}

/// Builds a stable, collision-resistant slug from a title and episode ID.
pub fn eindeutiger_slug(id: &Id, titel: &str) -> String {
    let basis = slug(titel);
    let kurz = id.to_string();
    let suffix = &kurz[kurz.len().saturating_sub(6)..].to_ascii_lowercase();
    format!("{basis}-{suffix}")
}

/// Estimates billed character count, silence, total duration and USD cost before TTS runs.
/// `stimm_faktor` is the voice credit multiplier for ElevenLabs (usually `1.0`); ignored for Gemini.
pub fn schaetze_vorschau(
    kapitel: &[PodcastKapitel],
    anbieter: PodcastAnbieter,
    stimm_faktor: f64,
) -> KostenVorschau {
    let mut zeichen = 0usize;
    let mut stille_s = 0.0f64;

    for kap in kapitel {
        for turn in &kap.turns {
            zeichen += turn.text.trim().chars().count();
            if let Some(p) = turn.pause_nach_s {
                if p.is_finite() && p > 0.0 {
                    stille_s += p;
                }
            }
        }
    }

    let sprech_s = zeichen as f64 / ZEICHEN_PRO_SEKUNDE;
    let faktor = if stimm_faktor.is_finite() && stimm_faktor > 0.0 {
        stimm_faktor
    } else {
        1.0
    };
    let kosten_usd = match anbieter {
        PodcastAnbieter::GeminiTts => zeichen as f64 / 1000.0 * GEMINI_TTS_USD_JE_1000_ZEICHEN,
        PodcastAnbieter::ElevenLabs => {
            zeichen as f64 / 1000.0 * ELEVENLABS_USD_JE_1000_ZEICHEN * faktor
        }
    };

    KostenVorschau {
        zeichen,
        stille_s,
        dauer_s: sprech_s + stille_s,
        kosten_usd,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn beispiel_folge() -> PodcastFolge {
        let id = Id::new();
        PodcastFolge {
            schema: SCHEMA_VERSION,
            id,
            slug: eindeutiger_slug(&id, "Kapitel 3: Beugung & Interferenz"),
            titel: "Kapitel 3: Beugung & Interferenz".into(),
            format: PodcastFormat::PruefungsDrill,
            laenge: PodcastLaenge::Kurz,
            tiefe: PodcastTiefe::Pruefungsniveau,
            sprache: "de".into(),
            anbieter: PodcastAnbieter::GeminiTts,
            quellen: vec!["skript-optik.pdf".into()],
            audio_datei: Some("beugung.wav".into()),
            dauer_s: 14.5,
            gehoert_s: 6.0,
            erstellt_am: DateTime::parse_from_rfc3339("2026-12-11T12:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
            kapitel: vec![PodcastKapitel {
                titel: "Einzelspalt".into(),
                start_s: 0.0,
                ende_s: 14.5,
                turns: vec![
                    SprecherTurn {
                        sprecher: "Pruefer".into(),
                        text: "Wann liegt ein Minimum am Einzelspalt vor?".into(),
                        start_s: 0.0,
                        ende_s: 3.5,
                        pause_nach_s: Some(7.0),
                    },
                    SprecherTurn {
                        sprecher: "Erklaerer".into(),
                        text: "Bei b mal sin alpha gleich n mal lambda.".into(),
                        start_s: 10.5,
                        ende_s: 14.5,
                        pause_nach_s: None,
                    },
                ],
            }],
            lesezeichen: vec![PodcastLesezeichen {
                id: Id::new(),
                zeit_s: 11.2,
                zitat: "b mal sin alpha gleich n mal lambda".into(),
                frage: Some("Warum gilt das nicht fuer n = 0?".into()),
                erstellt_am: DateTime::parse_from_rfc3339("2026-12-11T12:05:00Z")
                    .unwrap()
                    .with_timezone(&Utc),
            }],
        }
    }

    #[test]
    fn json_roundtrip_preserves_all_fields() {
        let folge = beispiel_folge();
        let json = serde_json::to_string_pretty(&folge).unwrap();
        assert!(json.contains("\"pruefungs_drill\""));
        assert!(json.contains("\"gemini_tts\""));
        assert!(json.contains("\"pause_nach_s\": 7.0"));
        let zurueck: PodcastFolge = serde_json::from_str(&json).unwrap();
        assert_eq!(zurueck, folge);
    }

    #[test]
    fn vorschau_excludes_drill_silence_from_tts_cost() {
        let folge = beispiel_folge();
        let zeichen_erwartet = "Wann liegt ein Minimum am Einzelspalt vor?".chars().count()
            + "Bei b mal sin alpha gleich n mal lambda.".chars().count();

        let gemini = schaetze_vorschau(&folge.kapitel, PodcastAnbieter::GeminiTts, 2.0);
        assert_eq!(gemini.zeichen, zeichen_erwartet);
        assert!((gemini.stille_s - 7.0).abs() < 1e-9);
        assert!(
            (gemini.dauer_s - (zeichen_erwartet as f64 / ZEICHEN_PRO_SEKUNDE + 7.0)).abs() < 1e-9
        );
        assert!(
            (gemini.kosten_usd - zeichen_erwartet as f64 / 1000.0 * GEMINI_TTS_USD_JE_1000_ZEICHEN)
                .abs()
                < 1e-9
        );

        let el = schaetze_vorschau(&folge.kapitel, PodcastAnbieter::ElevenLabs, 1.5);
        assert_eq!(el.zeichen, zeichen_erwartet);
        assert!((el.stille_s - 7.0).abs() < 1e-9);
        assert!(
            (el.kosten_usd
                - zeichen_erwartet as f64 / 1000.0 * ELEVENLABS_USD_JE_1000_ZEICHEN * 1.5)
                .abs()
                < 1e-9
        );
    }

    #[test]
    fn eindeutiger_slug_is_portable_and_unique() {
        let a = Id::from_parts(1_700_000_000_000, 1);
        let b = Id::from_parts(1_700_000_000_000, 2);
        let sa = eindeutiger_slug(&a, "Wärmekapazität: Teil 1");
        let sb = eindeutiger_slug(&b, "Wärmekapazität: Teil 1");
        assert_ne!(sa, sb);
        assert!(pruefe_slug(&sa).is_ok());
        assert!(pruefe_slug(&sb).is_ok());
    }
}
