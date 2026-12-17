//! Optional cloud transcription adapters for `gemini-transcribe-1` (batch) and
//! `gemini-transcribe-live-1` (live WebSocket `BidiGenerateContent`), next to local Whisper.
//!
//! Local/offline Whisper stays the default (`TranskriptionsAnbieter::LokalWhisper`). No HTTP or
//! WebSocket client lives here: this module owns configuration, custom vocabulary normalization,
//! request/frame building, response/chunk parsing and deterministic fallback to local [`Erkenner`].

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::audio::RATE;
use crate::{aufschreiben, Erkenner, Fehler};

/// Base URL of the Gemini API (without trailing slash).
pub const GEMINI_API_BASIS_URL: &str = "https://generativelanguage.googleapis.com";
/// Batch transcription model for recorded audio (e.g. lectures).
pub const MODELL_BATCH: &str = "gemini-transcribe-1";
/// Live streaming transcription model over `BidiGenerateContent`.
pub const MODELL_LIVE: &str = "gemini-transcribe-live-1";
/// WebSocket path for Gemini Live `BidiGenerateContent`.
pub const LIVE_WS_PFAD: &str =
    "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
/// Live input PCM format (16 kHz mono signed 16-bit little-endian, matching [`RATE`]).
pub const LIVE_AUDIO_MIME: &str = "audio/pcm;rate=16000";
/// Hard upper bound for custom vocabulary entries accepted by Gemini Transcribe.
pub const MAX_FACHBEGRIFFE: usize = 1_000;

/// Which transcription backend to use. Local Whisper is always the default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TranskriptionsAnbieter {
    #[default]
    LokalWhisper,
    GeminiTranscribeBatch,
    GeminiTranscribeLive,
}

/// Configuration for transcription provider selection and Gemini Transcribe options.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct TranskriptionsKonfig {
    pub anbieter: TranskriptionsAnbieter,
    #[serde(skip)]
    pub api_key: Option<String>,
    pub fachbegriffe: Vec<String>,
    pub basis_url: String,
    pub sprache: Option<String>,
    pub wort_zeitstempel: bool,
}

impl Default for TranskriptionsKonfig {
    fn default() -> Self {
        Self {
            anbieter: TranskriptionsAnbieter::LokalWhisper,
            api_key: None,
            fachbegriffe: Vec::new(),
            basis_url: GEMINI_API_BASIS_URL.to_string(),
            sprache: None,
            wort_zeitstempel: true,
        }
    }
}

/// Never prints the API key in debug output.
impl std::fmt::Debug for TranskriptionsKonfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TranskriptionsKonfig")
            .field("anbieter", &self.anbieter)
            .field("api_key", &self.api_key.as_ref().map(|_| "<verborgen>"))
            .field("fachbegriffe_anzahl", &self.fachbegriffe.len())
            .field("basis_url", &self.basis_url)
            .field("sprache", &self.sprache)
            .field("wort_zeitstempel", &self.wort_zeitstempel)
            .finish()
    }
}

impl TranskriptionsKonfig {
    /// Whether a non-empty API key is configured.
    pub fn hat_api_key(&self) -> bool {
        self.api_key
            .as_deref()
            .is_some_and(|k| !k.trim().is_empty())
    }

    /// Custom vocabulary cleaned, deduplicated and capped at [`MAX_FACHBEGRIFFE`].
    pub fn normalisierte_fachbegriffe(&self) -> Vec<String> {
        normalisiere_fachbegriffe(&self.fachbegriffe)
    }
}

/// One transcribed word with start and end timestamps in milliseconds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WortZeitmarke {
    pub wort: String,
    pub start_ms: u64,
    pub ende_ms: u64,
}

/// Audio input for a batch `gemini-transcribe-1` request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BatchAudioQuelle {
    /// Base64-encoded inline audio bytes with MIME type (e.g. `audio/wav`, `audio/flac`).
    InlineBase64 {
        mime_typ: String,
        daten_base64: String,
    },
    /// Uploaded Gemini Files API URI with MIME type.
    DateiUri { mime_typ: String, uri: String },
}

/// Parsed output of a batch `gemini-transcribe-1` response.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BatchTranskript {
    pub text: String,
    pub woerter: Vec<WortZeitmarke>,
}

/// One parsed incoming transcript chunk from `gemini-transcribe-live-1`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveTranskriptChunk {
    pub text: String,
    pub ist_final: bool,
    pub woerter: Vec<WortZeitmarke>,
}

/// Why cloud transcription fell back to local Whisper.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FallbackGrund {
    KeinApiKey,
    CloudFehler(String),
}

/// Which backend actually produced a [`TranskriptionsErgebnis`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TranskriptionsQuelle {
    LokalWhisper,
    GeminiTranscribeBatch,
    GeminiTranscribeLive,
    FallbackLokalWhisper { grund: FallbackGrund },
}

/// Result of transcription including provenance (cloud vs. local vs. fallback).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TranskriptionsErgebnis {
    pub text: String,
    pub woerter: Vec<WortZeitmarke>,
    pub quelle: TranskriptionsQuelle,
    pub hinweis: Option<String>,
}

impl TranskriptionsErgebnis {
    pub fn ist_fallback(&self) -> bool {
        matches!(
            self.quelle,
            TranskriptionsQuelle::FallbackLokalWhisper { .. }
        )
    }
}

/// Trims whitespace, drops empty entries, deduplicates case-insensitively (preserving first
/// occurrence order and spelling) and enforces the hard limit of [`MAX_FACHBEGRIFFE`].
pub fn normalisiere_fachbegriffe(begriffe: &[String]) -> Vec<String> {
    let mut gesehen = HashSet::new();
    let mut out = Vec::with_capacity(begriffe.len().min(MAX_FACHBEGRIFFE));
    for roh in begriffe {
        let sauber = roh.trim();
        if sauber.is_empty() {
            continue;
        }
        if gesehen.insert(sauber.to_lowercase()) {
            out.push(sauber.to_string());
            if out.len() == MAX_FACHBEGRIFFE {
                break;
            }
        }
    }
    out
}

/// REST endpoint URL for `gemini-transcribe-1` batch transcription.
pub fn batch_endpunkt_url(basis_url: &str) -> String {
    format!(
        "{}/v1beta/models/{MODELL_BATCH}:generateContent",
        basis_url.trim_end_matches('/')
    )
}

/// WebSocket URL for `gemini-transcribe-live-1` (`BidiGenerateContent`).
pub fn live_ws_url(basis_url: &str) -> String {
    let basis = basis_url.trim_end_matches('/');
    let ws_basis = if let Some(rest) = basis.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = basis.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        basis.to_string()
    };
    format!("{ws_basis}{LIVE_WS_PFAD}")
}

/// Builds the JSON request body for `gemini-transcribe-1` batch transcription.
pub fn baue_batch_request(konfig: &TranskriptionsKonfig, audio: &BatchAudioQuelle) -> Value {
    let audio_teil = match audio {
        BatchAudioQuelle::InlineBase64 {
            mime_typ,
            daten_base64,
        } => json!({
            "inlineData": {
                "mimeType": mime_typ,
                "data": daten_base64,
            }
        }),
        BatchAudioQuelle::DateiUri { mime_typ, uri } => json!({
            "fileData": {
                "mimeType": mime_typ,
                "fileUri": uri,
            }
        }),
    };

    let mut transkription = json!({
        "wordTimestamps": konfig.wort_zeitstempel,
    });
    let begriffe = konfig.normalisierte_fachbegriffe();
    if !begriffe.is_empty() {
        transkription["customVocabulary"] = json!(begriffe);
    }
    if let Some(sprache) = konfig
        .sprache
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        transkription["languageCode"] = json!(sprache);
    }

    json!({
        "model": format!("models/{MODELL_BATCH}"),
        "contents": [{
            "role": "user",
            "parts": [audio_teil],
        }],
        "transcriptionConfig": transkription,
    })
}

/// Parses a `gemini-transcribe-1` JSON response into transcript text and word timestamps in ms.
pub fn parse_batch_response(body: &Value) -> Result<BatchTranskript, Fehler> {
    if let Some(err) = body.get("error") {
        let meldung = err["message"]
            .as_str()
            .unwrap_or("Unbekannter Gemini-API-Fehler");
        return Err(Fehler::Erkennung(meldung.to_string()));
    }

    let text = body["candidates"][0]["content"]["parts"]
        .as_array()
        .map(|teile| {
            teile
                .iter()
                .filter_map(|t| t["text"].as_str())
                .collect::<Vec<_>>()
                .join("")
        })
        .filter(|t| !t.trim().is_empty())
        .or_else(|| {
            body["transcript"]
                .as_str()
                .or_else(|| body["text"].as_str())
                .map(str::to_string)
        })
        .unwrap_or_default();

    let woerter = parse_wort_zeitmarken(
        body["candidates"][0]["transcriptionMetadata"]["wordTimestamps"]
            .as_array()
            .or_else(|| body["wordTimestamps"].as_array())
            .or_else(|| body["words"].as_array()),
    );

    let text = text.trim().to_string();
    if text.is_empty() && woerter.is_empty() {
        return Err(Fehler::Erkennung(
            "Gemini-Antwort enthielt kein Transkript.".to_string(),
        ));
    }

    Ok(BatchTranskript { text, woerter })
}

/// Builds the initial `BidiGenerateContent` setup frame for `gemini-transcribe-live-1`
/// with 16 kHz PCM input and up to [`MAX_FACHBEGRIFFE`] custom vocabulary entries.
pub fn baue_live_setup_frame(konfig: &TranskriptionsKonfig) -> Value {
    let mut eingabe = json!({
        "audioEncoding": "LINEAR16",
        "sampleRateHertz": RATE,
        "mimeType": LIVE_AUDIO_MIME,
        "wordTimestamps": konfig.wort_zeitstempel,
    });
    let begriffe = konfig.normalisierte_fachbegriffe();
    if !begriffe.is_empty() {
        eingabe["customVocabulary"] = json!(begriffe);
    }
    if let Some(sprache) = konfig
        .sprache
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        eingabe["languageCode"] = json!(sprache);
    }

    json!({
        "setup": {
            "model": format!("models/{MODELL_LIVE}"),
            "generationConfig": {
                "responseModalities": ["TEXT"],
            },
            "inputAudioTranscription": eingabe,
        }
    })
}

/// Builds a `realtimeInput` audio chunk frame for 16 kHz mono PCM16 base64 data.
pub fn baue_live_audio_frame(daten_base64: &str) -> Value {
    json!({
        "realtimeInput": {
            "audio": {
                "data": daten_base64,
                "mimeType": LIVE_AUDIO_MIME,
            }
        }
    })
}

/// Parses an incoming `BidiGenerateContent` server frame into an optional transcript chunk
/// (interim or final, with word timestamps in ms). Returns `Ok(None)` for control frames such as
/// `setupComplete` or `usageMetadata`.
pub fn parse_live_chunk(frame: &Value) -> Result<Option<LiveTranskriptChunk>, Fehler> {
    if let Some(err) = frame.get("error") {
        let meldung = err["message"]
            .as_str()
            .unwrap_or("Unbekannter Gemini-Live-Fehler");
        return Err(Fehler::Erkennung(meldung.to_string()));
    }

    let inhalt = &frame["serverContent"];
    if inhalt.is_null() {
        return Ok(None);
    }

    let turn_complete = inhalt["turnComplete"].as_bool().unwrap_or(false);

    if let Some(trans) = inhalt.get("inputTranscription").filter(|v| !v.is_null()) {
        let text = trans["text"].as_str().unwrap_or("").trim().to_string();
        let woerter = parse_wort_zeitmarken(
            trans["wordTimestamps"]
                .as_array()
                .or_else(|| trans["words"].as_array()),
        );
        let ist_final = trans["finished"]
            .as_bool()
            .or_else(|| trans["isFinal"].as_bool())
            .unwrap_or(turn_complete);
        if text.is_empty() && woerter.is_empty() && !ist_final {
            return Ok(None);
        }
        return Ok(Some(LiveTranskriptChunk {
            text,
            ist_final,
            woerter,
        }));
    }

    if let Some(teile) = inhalt["modelTurn"]["parts"].as_array() {
        let text = teile
            .iter()
            .filter_map(|t| t["text"].as_str())
            .collect::<Vec<_>>()
            .join("")
            .trim()
            .to_string();
        let woerter = parse_wort_zeitmarken(
            inhalt["transcriptionMetadata"]["wordTimestamps"]
                .as_array()
                .or_else(|| inhalt["wordTimestamps"].as_array()),
        );
        if !text.is_empty() || !woerter.is_empty() {
            return Ok(Some(LiveTranskriptChunk {
                text,
                ist_final: turn_complete,
                woerter,
            }));
        }
    }

    if turn_complete {
        return Ok(Some(LiveTranskriptChunk {
            text: String::new(),
            ist_final: true,
            woerter: Vec::new(),
        }));
    }

    Ok(None)
}

/// Runs transcription according to `konfig` with deterministic fallback to local Whisper (`lokal`)
/// whenever no API key is configured or the cloud call fails.
pub fn transkribiere_mit_rueckfall<F>(
    konfig: &TranskriptionsKonfig,
    pcm: &[f32],
    lokal: &mut dyn Erkenner,
    mut cloud_aufruf: F,
) -> Result<TranskriptionsErgebnis, Fehler>
where
    F: FnMut(&TranskriptionsKonfig, &[f32]) -> Result<BatchTranskript, Fehler>,
{
    match konfig.anbieter {
        TranskriptionsAnbieter::LokalWhisper => {
            let text = aufschreiben(lokal, pcm, &mut |_, _| {})?;
            Ok(TranskriptionsErgebnis {
                text,
                woerter: Vec::new(),
                quelle: TranskriptionsQuelle::LokalWhisper,
                hinweis: None,
            })
        }
        TranskriptionsAnbieter::GeminiTranscribeBatch
        | TranskriptionsAnbieter::GeminiTranscribeLive => {
            if !konfig.hat_api_key() {
                let text = aufschreiben(lokal, pcm, &mut |_, _| {})?;
                return Ok(TranskriptionsErgebnis {
                    text,
                    woerter: Vec::new(),
                    quelle: TranskriptionsQuelle::FallbackLokalWhisper {
                        grund: FallbackGrund::KeinApiKey,
                    },
                    hinweis: Some(
                        "Kein Gemini-API-Schlüssel gesetzt – lokales Whisper als Rückfall genutzt."
                            .to_string(),
                    ),
                });
            }

            let cloud_quelle = match konfig.anbieter {
                TranskriptionsAnbieter::GeminiTranscribeBatch => {
                    TranskriptionsQuelle::GeminiTranscribeBatch
                }
                TranskriptionsAnbieter::GeminiTranscribeLive => {
                    TranskriptionsQuelle::GeminiTranscribeLive
                }
                TranskriptionsAnbieter::LokalWhisper => unreachable!(),
            };

            if crate::audio::still(pcm) {
                return Ok(TranskriptionsErgebnis {
                    text: String::new(),
                    woerter: Vec::new(),
                    quelle: cloud_quelle,
                    hinweis: None,
                });
            }

            match cloud_aufruf(konfig, pcm) {
                Ok(transkript) => Ok(TranskriptionsErgebnis {
                    text: transkript.text,
                    woerter: transkript.woerter,
                    quelle: cloud_quelle,
                    hinweis: None,
                }),
                Err(fehler) => {
                    let grund_text = fehler.to_string();
                    let text = aufschreiben(lokal, pcm, &mut |_, _| {})?;
                    Ok(TranskriptionsErgebnis {
                        text,
                        woerter: Vec::new(),
                        quelle: TranskriptionsQuelle::FallbackLokalWhisper {
                            grund: FallbackGrund::CloudFehler(grund_text.clone()),
                        },
                        hinweis: Some(format!(
                            "Cloud-Transkription fehlgeschlagen ({grund_text}) – lokales Whisper als Rückfall genutzt."
                        )),
                    })
                }
            }
        }
    }
}

fn parse_wort_zeitmarken(liste: Option<&Vec<Value>>) -> Vec<WortZeitmarke> {
    let Some(eintraege) = liste else {
        return Vec::new();
    };
    eintraege
        .iter()
        .filter_map(|e| {
            let wort = e["word"]
                .as_str()
                .or_else(|| e["wort"].as_str())
                .map(str::trim)
                .filter(|w| !w.is_empty())?
                .to_string();
            let start_ms = parse_zeit_ms(
                e.get("startMs")
                    .or_else(|| e.get("startTimeMs"))
                    .or_else(|| e.get("startTime"))
                    .or_else(|| e.get("startOffset")),
            )?;
            let ende_ms = parse_zeit_ms(
                e.get("endMs")
                    .or_else(|| e.get("endTimeMs"))
                    .or_else(|| e.get("endTime"))
                    .or_else(|| e.get("endOffset")),
            )
            .unwrap_or(start_ms)
            .max(start_ms);
            Some(WortZeitmarke {
                wort,
                start_ms,
                ende_ms,
            })
        })
        .collect()
}

fn parse_zeit_ms(wert: Option<&Value>) -> Option<u64> {
    let wert = wert?;
    if let Some(ms) = wert.as_u64() {
        return Some(ms);
    }
    if let Some(s) = wert.as_str() {
        let sauber = s.trim();
        if let Some(sek) = sauber.strip_suffix('s') {
            let f: f64 = sek.parse().ok()?;
            if f.is_finite() && f >= 0.0 {
                return Some((f * 1000.0).round() as u64);
            }
        }
        return sauber.parse::<u64>().ok();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    struct LokalAttrappe {
        antwort: String,
        aufrufe: usize,
    }

    impl LokalAttrappe {
        fn neu(antwort: &str) -> Self {
            Self {
                antwort: antwort.to_string(),
                aufrufe: 0,
            }
        }
    }

    impl Erkenner for LokalAttrappe {
        fn erkenne(&mut self, _pcm: &[f32]) -> Result<String, Fehler> {
            self.aufrufe += 1;
            Ok(self.antwort.clone())
        }
    }

    fn sprech_pcm() -> Vec<f32> {
        (0..RATE as usize)
            .map(|i| 0.25 * (i as f32 * 0.2).sin())
            .collect()
    }

    #[test]
    fn default_provider_is_local_whisper_and_debug_redacts_key() {
        let konfig = TranskriptionsKonfig::default();
        assert_eq!(konfig.anbieter, TranskriptionsAnbieter::LokalWhisper);
        assert!(!konfig.hat_api_key());
        assert!(konfig.wort_zeitstempel);

        let mit_key = TranskriptionsKonfig {
            api_key: Some("AIza-secret-123".into()),
            ..Default::default()
        };
        assert!(mit_key.hat_api_key());
        let dbg = format!("{mit_key:?}");
        assert!(!dbg.contains("AIza-secret-123"));
        assert!(dbg.contains("<verborgen>"));
        let json_str = serde_json::to_string(&mit_key).unwrap();
        assert!(!json_str.contains("AIza-secret-123"));
        assert!(!json_str.contains("api_key"));
    }

    #[test]
    fn custom_vocabulary_normalizes_deduplicates_and_caps_at_1000() {
        let mut eingabe = vec![
            "  Hamiltonian  ".into(),
            "".into(),
            "   ".into(),
            "hamiltonian".into(),
            "Lagrange-Funktion".into(),
            "LAGRANGE-FUNKTION".into(),
        ];
        for i in 0..1_200 {
            eingabe.push(format!("Fachbegriff-{i}"));
        }

        let norm = normalisiere_fachbegriffe(&eingabe);
        assert_eq!(norm.len(), MAX_FACHBEGRIFFE);
        assert_eq!(norm[0], "Hamiltonian");
        assert_eq!(norm[1], "Lagrange-Funktion");
        assert_eq!(norm[2], "Fachbegriff-0");
        assert_eq!(norm[999], "Fachbegriff-997");
    }

    #[test]
    fn batch_request_includes_model_audio_vocabulary_and_word_timestamps() {
        let konfig = TranskriptionsKonfig {
            anbieter: TranskriptionsAnbieter::GeminiTranscribeBatch,
            api_key: Some("AIza-test".into()),
            fachbegriffe: vec![
                " Eigenwert ".into(),
                "eigenwert".into(),
                "Hilbertraum".into(),
            ],
            sprache: Some("de".into()),
            wort_zeitstempel: true,
            ..Default::default()
        };

        assert_eq!(
            batch_endpunkt_url("https://generativelanguage.googleapis.com/"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-transcribe-1:generateContent"
        );

        let req_uri = baue_batch_request(
            &konfig,
            &BatchAudioQuelle::DateiUri {
                mime_typ: "audio/flac".into(),
                uri: "https://generativelanguage.googleapis.com/v1beta/files/abc".into(),
            },
        );
        assert_eq!(req_uri["model"], "models/gemini-transcribe-1");
        assert_eq!(
            req_uri["contents"][0]["parts"][0]["fileData"]["mimeType"],
            "audio/flac"
        );
        assert_eq!(
            req_uri["contents"][0]["parts"][0]["fileData"]["fileUri"],
            "https://generativelanguage.googleapis.com/v1beta/files/abc"
        );
        assert_eq!(req_uri["transcriptionConfig"]["wordTimestamps"], true);
        assert_eq!(req_uri["transcriptionConfig"]["languageCode"], "de");
        assert_eq!(
            req_uri["transcriptionConfig"]["customVocabulary"],
            json!(["Eigenwert", "Hilbertraum"])
        );

        let req_inline = baue_batch_request(
            &konfig,
            &BatchAudioQuelle::InlineBase64 {
                mime_typ: "audio/wav".into(),
                daten_base64: "UklGRg==".into(),
            },
        );
        assert_eq!(
            req_inline["contents"][0]["parts"][0]["inlineData"]["data"],
            "UklGRg=="
        );
    }

    #[test]
    fn batch_response_parses_text_and_word_timestamps_in_ms() {
        let body = json!({
            "candidates": [{
                "content": {
                    "parts": [
                        { "text": "Der Eigenwert " },
                        { "text": "ist reell." }
                    ]
                },
                "transcriptionMetadata": {
                    "wordTimestamps": [
                        { "word": "Der", "startMs": 0, "endMs": 180 },
                        { "word": "Eigenwert", "startTime": "0.200s", "endTime": "0.85s" },
                        { "word": "ist", "startTimeMs": 900, "endTimeMs": 1050 },
                        { "word": "reell.", "startOffset": "1.1s", "endOffset": "1.52s" }
                    ]
                }
            }]
        });

        let parsed = parse_batch_response(&body).unwrap();
        assert_eq!(parsed.text, "Der Eigenwert ist reell.");
        assert_eq!(
            parsed.woerter,
            vec![
                WortZeitmarke {
                    wort: "Der".into(),
                    start_ms: 0,
                    ende_ms: 180,
                },
                WortZeitmarke {
                    wort: "Eigenwert".into(),
                    start_ms: 200,
                    ende_ms: 850,
                },
                WortZeitmarke {
                    wort: "ist".into(),
                    start_ms: 900,
                    ende_ms: 1050,
                },
                WortZeitmarke {
                    wort: "reell.".into(),
                    start_ms: 1100,
                    ende_ms: 1520,
                },
            ]
        );
    }

    #[test]
    fn batch_response_reports_api_error() {
        let body = json!({
            "error": { "code": 401, "message": "API key not valid" }
        });
        let err = parse_batch_response(&body).unwrap_err();
        assert!(err.to_string().contains("API key not valid"));
    }

    #[test]
    fn live_setup_frame_and_chunk_parsing_cover_interim_final_and_timestamps() {
        let konfig = TranskriptionsKonfig {
            anbieter: TranskriptionsAnbieter::GeminiTranscribeLive,
            api_key: Some("AIza-live".into()),
            fachbegriffe: (0..1_050).map(|i| format!("Term{i}")).collect(),
            wort_zeitstempel: true,
            ..Default::default()
        };

        assert_eq!(
            live_ws_url("https://generativelanguage.googleapis.com/"),
            format!("wss://generativelanguage.googleapis.com{LIVE_WS_PFAD}")
        );

        let setup = baue_live_setup_frame(&konfig);
        assert_eq!(setup["setup"]["model"], "models/gemini-transcribe-live-1");
        assert_eq!(
            setup["setup"]["inputAudioTranscription"]["sampleRateHertz"],
            16_000
        );
        assert_eq!(
            setup["setup"]["inputAudioTranscription"]["mimeType"],
            "audio/pcm;rate=16000"
        );
        assert_eq!(
            setup["setup"]["inputAudioTranscription"]["customVocabulary"]
                .as_array()
                .unwrap()
                .len(),
            MAX_FACHBEGRIFFE
        );

        let audio = baue_live_audio_frame("AAAA");
        assert_eq!(audio["realtimeInput"]["audio"]["mimeType"], LIVE_AUDIO_MIME);
        assert_eq!(audio["realtimeInput"]["audio"]["data"], "AAAA");

        assert_eq!(
            parse_live_chunk(&json!({"setupComplete": {}})).unwrap(),
            None
        );

        let interim = parse_live_chunk(&json!({
            "serverContent": {
                "inputTranscription": {
                    "text": "Schrödinger",
                    "finished": false,
                    "wordTimestamps": [
                        { "word": "Schrödinger", "startTime": "0.10s", "endTime": "0.65s" }
                    ]
                }
            }
        }))
        .unwrap()
        .unwrap();
        assert_eq!(interim.text, "Schrödinger");
        assert!(!interim.ist_final);
        assert_eq!(interim.woerter.len(), 1);
        assert_eq!(interim.woerter[0].start_ms, 100);
        assert_eq!(interim.woerter[0].ende_ms, 650);

        let final_chunk = parse_live_chunk(&json!({
            "serverContent": {
                "inputTranscription": {
                    "text": "Schrödingergleichung",
                    "finished": true,
                    "wordTimestamps": [
                        { "word": "Schrödingergleichung", "startMs": 100, "endMs": 1200 }
                    ]
                },
                "turnComplete": true
            }
        }))
        .unwrap()
        .unwrap();
        assert_eq!(final_chunk.text, "Schrödingergleichung");
        assert!(final_chunk.ist_final);
        assert_eq!(final_chunk.woerter[0].ende_ms, 1200);

        // Pure completion frames must surface ist_final == true even without text.
        assert_eq!(
            parse_live_chunk(&json!({
                "serverContent": {
                    "inputTranscription": { "text": "", "finished": false }
                }
            }))
            .unwrap(),
            None
        );

        let empty_finished = parse_live_chunk(&json!({
            "serverContent": {
                "inputTranscription": { "text": "", "finished": true }
            }
        }))
        .unwrap()
        .unwrap();
        assert!(empty_finished.text.is_empty());
        assert!(empty_finished.woerter.is_empty());
        assert!(empty_finished.ist_final);

        let turn_only = parse_live_chunk(&json!({
            "serverContent": { "turnComplete": true }
        }))
        .unwrap()
        .unwrap();
        assert!(turn_only.text.is_empty());
        assert!(turn_only.woerter.is_empty());
        assert!(turn_only.ist_final);
    }

    #[test]
    fn fallback_uses_local_whisper_when_key_missing_or_cloud_fails() {
        let pcm = sprech_pcm();

        // 1. Default (LokalWhisper): never calls cloud, no fallback flag.
        let mut lokal = LokalAttrappe::neu("Lokal direkt");
        let mut cloud_aufrufe = 0usize;
        let res = transkribiere_mit_rueckfall(
            &TranskriptionsKonfig::default(),
            &pcm,
            &mut lokal,
            |_, _| {
                cloud_aufrufe += 1;
                Ok(BatchTranskript::default())
            },
        )
        .unwrap();
        assert_eq!(res.text, "Lokal direkt");
        assert_eq!(res.quelle, TranskriptionsQuelle::LokalWhisper);
        assert!(!res.ist_fallback());
        assert!(res.hinweis.is_none());
        assert_eq!(cloud_aufrufe, 0);
        assert_eq!(lokal.aufrufe, 1);

        // 2. Cloud configured without API key -> deterministic fallback to local Whisper.
        let konfig_ohne_key = TranskriptionsKonfig {
            anbieter: TranskriptionsAnbieter::GeminiTranscribeBatch,
            api_key: Some("   ".into()),
            ..Default::default()
        };
        let mut lokal = LokalAttrappe::neu("Rückfall ohne Key");
        let res = transkribiere_mit_rueckfall(&konfig_ohne_key, &pcm, &mut lokal, |_, _| {
            cloud_aufrufe += 1;
            Ok(BatchTranskript::default())
        })
        .unwrap();
        assert_eq!(res.text, "Rückfall ohne Key");
        assert_eq!(
            res.quelle,
            TranskriptionsQuelle::FallbackLokalWhisper {
                grund: FallbackGrund::KeinApiKey,
            }
        );
        assert!(res.ist_fallback());
        assert!(res.hinweis.as_deref().unwrap().contains("Rückfall"));
        assert_eq!(cloud_aufrufe, 0);

        // 3. Cloud configured with API key, cloud call fails -> deterministic fallback.
        let konfig_mit_key = TranskriptionsKonfig {
            anbieter: TranskriptionsAnbieter::GeminiTranscribeBatch,
            api_key: Some("AIza-valid".into()),
            ..Default::default()
        };
        let mut lokal = LokalAttrappe::neu("Rückfall nach Fehler");
        let res = transkribiere_mit_rueckfall(&konfig_mit_key, &pcm, &mut lokal, |_, _| {
            Err(Fehler::Erkennung("Netzwerk nicht erreichbar".into()))
        })
        .unwrap();
        assert_eq!(res.text, "Rückfall nach Fehler");
        assert!(res.ist_fallback());
        assert!(matches!(
            res.quelle,
            TranskriptionsQuelle::FallbackLokalWhisper {
                grund: FallbackGrund::CloudFehler(ref m)
            } if m.contains("Netzwerk nicht erreichbar")
        ));
        assert!(res.hinweis.as_deref().unwrap().contains("Rückfall"));

        // 4. Cloud configured with API key and succeeds -> cloud result, local not called.
        let mut lokal = LokalAttrappe::neu("Nicht genutzt");
        let res = transkribiere_mit_rueckfall(&konfig_mit_key, &pcm, &mut lokal, |_, _| {
            Ok(BatchTranskript {
                text: "Cloud-Transkript".into(),
                woerter: vec![WortZeitmarke {
                    wort: "Cloud-Transkript".into(),
                    start_ms: 0,
                    ende_ms: 700,
                }],
            })
        })
        .unwrap();
        assert_eq!(res.text, "Cloud-Transkript");
        assert_eq!(res.quelle, TranskriptionsQuelle::GeminiTranscribeBatch);
        assert!(!res.ist_fallback());
        assert!(res.hinweis.is_none());
        assert_eq!(res.woerter.len(), 1);
        assert_eq!(lokal.aufrufe, 0);

        // 5. Silence / empty PCM in cloud mode skips both cloud and local calls.
        let mut lokal = LokalAttrappe::neu("Nicht genutzt");
        let mut cloud_aufrufe_stille = 0usize;
        for still_pcm in [Vec::new(), vec![0.0; RATE as usize]] {
            let res =
                transkribiere_mit_rueckfall(&konfig_mit_key, &still_pcm, &mut lokal, |_, _| {
                    cloud_aufrufe_stille += 1;
                    Ok(BatchTranskript::default())
                })
                .unwrap();
            assert!(res.text.is_empty());
            assert!(res.woerter.is_empty());
            assert_eq!(res.quelle, TranskriptionsQuelle::GeminiTranscribeBatch);
            assert!(!res.ist_fallback());
            assert!(res.hinweis.is_none());
        }
        assert_eq!(cloud_aufrufe_stille, 0);
        assert_eq!(lokal.aufrufe, 0);
    }
}
