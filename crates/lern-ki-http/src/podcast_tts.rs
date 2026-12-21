//! Podcast TTS clients (`0.9 A1`):
//! - Gemini Multi-Speaker TTS (`generateContent` with `responseModalities: ["AUDIO"]` and
//!   `multiSpeakerVoiceConfig`), reusing the conventions of `gemini.rs`.
//! - ElevenLabs Dialogue (`eleven_v4_turbo` Text to Dialogue over the existing `ElevenLabs` client).

use std::collections::BTreeSet;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use lern_core::podcast::GEMINI_TTS_USD_JE_1000_ZEICHEN;
use lern_core::{ki, Vault};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message;

use crate::elevenlabs::{
    dienst_fehler, ws_netz, ElevenLabs, STIMME_MODELL, STIMME_RATE, STIMME_USD_JE_1000_ZEICHEN,
};
use crate::gemini::GEMINI_URL;
use crate::{geheime_kopfzeile, http_client_mit, netzfehler, nur_ok, HttpFehler, TutorFehler};

/// Default Gemini TTS model (multi-speaker podcast synthesis).
pub const GEMINI_TTS_MODELL: &str = "gemini-3.8-flash-tts";

/// PCM sample rate returned by Gemini TTS (`audio/L16;codec=pcm;rate=24000`).
pub const GEMINI_TTS_RATE: u32 = 24_000;

/// Default Gemini prebuilt voice pair for two-speaker episodes.
pub const GEMINI_TTS_STANDARD_STIMMEN: [&str; 2] = ["Kore", "Puck"];

/// Synthesis of a whole chapter can take up to a few minutes.
const TTS_LESE_TIMEOUT: Duration = Duration::from_secs(240);

/// Synthesized audio returned by either TTS provider.
#[derive(Debug, Clone, PartialEq)]
pub struct TtsAudio {
    pub bytes: Vec<u8>,
    pub mime_type: String,
    pub sample_rate: Option<u32>,
    pub zeichen: u64,
    pub kosten_usd: f64,
}

/// One spoken turn for Gemini TTS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DialogTurn {
    pub sprecher: String,
    pub text: String,
}

/// Maps a script speaker label to a Gemini prebuilt voice name (e.g. `"Kore"`, `"Puck"`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SprecherStimme {
    pub sprecher: String,
    pub stimme: String,
}

/// One spoken turn for ElevenLabs Text to Dialogue (`eleven_v4_turbo`).
#[derive(Debug, Clone, PartialEq)]
pub struct ElevenLabsDialogTurn {
    pub text: String,
    pub voice_id: String,
    /// Voice credit multiplier (`1.0` for standard voices).
    pub faktor: f64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeminiTtsKonfig {
    /// Without trailing slash; test servers replace it.
    pub basis_url: String,
    pub modell: String,
}

impl Default for GeminiTtsKonfig {
    fn default() -> Self {
        GeminiTtsKonfig {
            basis_url: GEMINI_URL.into(),
            modell: GEMINI_TTS_MODELL.into(),
        }
    }
}

#[derive(Clone)]
pub struct GeminiTtsClient {
    http: reqwest::Client,
    konfig: GeminiTtsKonfig,
    api_key: String,
}

/// Never prints the key.
impl std::fmt::Debug for GeminiTtsClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiTtsClient")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .finish()
    }
}

impl GeminiTtsClient {
    pub fn neu(api_key: &str, konfig: GeminiTtsKonfig) -> Result<Self, HttpFehler> {
        if api_key.trim().is_empty() {
            return Err(HttpFehler::Unberechtigt);
        }
        Ok(GeminiTtsClient {
            http: http_client_mit(&konfig.basis_url, TTS_LESE_TIMEOUT)?,
            konfig,
            api_key: api_key.to_string(),
        })
    }

    pub fn konfig(&self) -> &GeminiTtsKonfig {
        &self.konfig
    }

    /// Calls Gemini `generateContent` with `responseModalities: ["AUDIO"]` and returns
    /// the decoded audio payload.
    pub async fn synthetisiere(
        &self,
        turns: &[DialogTurn],
        stimmen: &[SprecherStimme],
    ) -> Result<TtsAudio, HttpFehler> {
        let body = gemini_tts_body(turns, stimmen)?;
        let url = format!(
            "{}/v1beta/models/{}:generateContent",
            self.konfig.basis_url.trim_end_matches('/'),
            self.konfig.modell
        );
        let antwort = self
            .http
            .post(url)
            .header("x-goog-api-key", geheime_kopfzeile(&self.api_key)?)
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(netzfehler)?;

        let text = nur_ok(antwort)
            .await?
            .text()
            .await
            .map_err(|e| HttpFehler::Netz(e.without_url().to_string()))?;
        let wert: Value = serde_json::from_str(&text).map_err(|e| HttpFehler::Anfrage {
            status: 200,
            meldung: format!("Gemini TTS gab keine lesbare JSON-Antwort: {e}"),
        })?;
        let (bytes, mime_type, sample_rate) = gemini_tts_antwort_parsen(&wert)?;
        let zeichen: u64 = turns
            .iter()
            .map(|t| t.text.trim().chars().count() as u64)
            .sum();
        let kosten_usd = zeichen as f64 / 1000.0 * GEMINI_TTS_USD_JE_1000_ZEICHEN;

        Ok(TtsAudio {
            bytes,
            mime_type,
            sample_rate,
            zeichen,
            kosten_usd,
        })
    }

    /// [`Self::synthetisiere`] behind the monthly voice budget, booked in `ausgaben/`.
    /// Refused with `KiFehler::StimmeGrenze` before anything is sent if the script does not fit.
    pub async fn synthetisiere_bezahlt(
        &self,
        vault: &Vault,
        turns: &[DialogTurn],
        stimmen: &[SprecherStimme],
    ) -> Result<TtsAudio, TutorFehler> {
        ki::geraet(vault)?;
        let zeichen: u64 = turns
            .iter()
            .map(|t| t.text.trim().chars().count() as u64)
            .sum();
        let noetig = zeichen as f64 / 1000.0 * GEMINI_TTS_USD_JE_1000_ZEICHEN;
        ki::pruefe_stimme(vault, ki::ANBIETER_GEMINI_LIVE, noetig)?;
        let audio = self.synthetisiere(turns, stimmen).await?;
        ki::buche_stimme(
            vault,
            ki::ANBIETER_GEMINI_LIVE,
            "podcast_tts",
            &self.konfig.modell,
            audio.kosten_usd,
        )?;
        Ok(audio)
    }
}

/// Builds the Gemini `generateContent` JSON request body for single- or multi-speaker TTS.
pub fn gemini_tts_body(
    turns: &[DialogTurn],
    stimmen: &[SprecherStimme],
) -> Result<Value, HttpFehler> {
    let nicht_leer: Vec<&DialogTurn> = turns.iter().filter(|t| !t.text.trim().is_empty()).collect();
    if nicht_leer.is_empty() {
        return Err(HttpFehler::Anfrage {
            status: 400,
            meldung: "Das Podcast-Skript enthält keinen gesprochenen Text.".into(),
        });
    }
    if stimmen.is_empty() {
        return Err(HttpFehler::Anfrage {
            status: 400,
            meldung: "Mindestens eine Stimme muss für Gemini TTS angegeben sein.".into(),
        });
    }
    for s in stimmen {
        if s.sprecher.trim().is_empty() || s.stimme.trim().is_empty() {
            return Err(HttpFehler::Anfrage {
                status: 400,
                meldung: "Sprechername und Stimmenname dürfen nicht leer sein.".into(),
            });
        }
    }

    let prompt = if stimmen.len() == 1 {
        nicht_leer
            .iter()
            .map(|t| t.text.trim())
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        nicht_leer
            .iter()
            .map(|t| format!("{}: {}", t.sprecher.trim(), t.text.trim()))
            .collect::<Vec<_>>()
            .join("\n")
    };

    let speech_config = if stimmen.len() == 1 {
        json!({
            "voiceConfig": {
                "prebuiltVoiceConfig": {
                    "voiceName": stimmen[0].stimme.trim(),
                }
            }
        })
    } else {
        let configs: Vec<Value> = stimmen
            .iter()
            .map(|s| {
                json!({
                    "speaker": s.sprecher.trim(),
                    "voiceConfig": {
                        "prebuiltVoiceConfig": {
                            "voiceName": s.stimme.trim(),
                        }
                    }
                })
            })
            .collect();
        json!({
            "multiSpeakerVoiceConfig": {
                "speakerVoiceConfigs": configs,
            }
        })
    };

    Ok(json!({
        "contents": [{
            "role": "user",
            "parts": [{ "text": prompt }],
        }],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": speech_config,
        }
    }))
}

/// Extracts and base64-decodes the audio `inlineData` part from a Gemini `generateContent` response.
pub fn gemini_tts_antwort_parsen(
    wert: &Value,
) -> Result<(Vec<u8>, String, Option<u32>), HttpFehler> {
    if let Some(err) = wert.get("error").filter(|e| !e.is_null()) {
        let meldung = err["message"]
            .as_str()
            .or_else(|| err.as_str())
            .unwrap_or("Unbekannter Fehler von Gemini TTS.");
        return Err(HttpFehler::Api {
            typ: err["status"].as_str().unwrap_or("gemini_tts").to_string(),
            meldung: meldung.to_string(),
            verbrauch: None,
        });
    }

    let parts = wert["candidates"][0]["content"]["parts"]
        .as_array()
        .ok_or_else(|| HttpFehler::Anfrage {
            status: 200,
            meldung: "Gemini TTS lieferte keine Audio-Teile zurück.".into(),
        })?;

    for part in parts {
        if let Some(inline) = part.get("inlineData").filter(|v| v.is_object()) {
            let data = inline["data"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| HttpFehler::Anfrage {
                    status: 200,
                    meldung: "Gemini TTS lieferte ein leeres Audio-Feld.".into(),
                })?;
            let mime = inline["mimeType"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or("audio/L16;codec=pcm;rate=24000")
                .to_string();
            let bytes = B64.decode(data).map_err(|e| HttpFehler::Anfrage {
                status: 200,
                meldung: format!("Gemini TTS Audio-Base64 ungültig: {e}"),
            })?;
            let sample_rate = parse_mime_sample_rate(&mime);
            return Ok((bytes, mime, sample_rate));
        }
    }

    Err(HttpFehler::Anfrage {
        status: 200,
        meldung: "Gemini TTS Antwort enthielt kein `inlineData`-Audio.".into(),
    })
}

fn parse_mime_sample_rate(mime: &str) -> Option<u32> {
    mime.split(';').find_map(|teil| {
        let (k, v) = teil.trim().split_once('=')?;
        k.trim()
            .eq_ignore_ascii_case("rate")
            .then(|| v.trim().parse::<u32>().ok())
            .flatten()
    })
}

/// Builds the WebSocket JSON messages for ElevenLabs Text to Dialogue (`eleven_v4_turbo`).
pub fn elevenlabs_dialogue_nachrichten(
    turns: &[ElevenLabsDialogTurn],
) -> Result<Vec<Value>, HttpFehler> {
    let mut stimmen = BTreeSet::new();
    let mut inputs = Vec::new();

    for turn in turns {
        let text = turn.text.trim();
        if text.is_empty() {
            continue;
        }
        let voice_id = turn.voice_id.trim();
        if voice_id.is_empty() {
            return Err(HttpFehler::Anfrage {
                status: 400,
                meldung: "Für jeden ElevenLabs-Sprecher-Turn muss eine `voice_id` gesetzt sein."
                    .into(),
            });
        }
        stimmen.insert(voice_id.to_string());
        inputs.push(json!({
            "text": text,
            "voice_id": voice_id,
        }));
    }

    if inputs.is_empty() {
        return Err(HttpFehler::Anfrage {
            status: 400,
            meldung: "Der ElevenLabs-Dialog enthält keinen gesprochenen Text.".into(),
        });
    }

    let voices: Vec<String> = stimmen.into_iter().collect();
    Ok(vec![
        json!({ "voices": voices }),
        json!({ "inputs": inputs }),
        json!({ "close_socket": true }),
    ])
}

/// Synthesizes a multi-turn podcast dialogue via ElevenLabs `eleven_v4_turbo` Text to Dialogue
/// over the existing [`ElevenLabs`] client, returning raw PCM-16-LE audio at [`STIMME_RATE`].
pub async fn elevenlabs_dialogue_synthetisieren(
    client: &ElevenLabs,
    turns: &[ElevenLabsDialogTurn],
    sprache: &str,
) -> Result<TtsAudio, HttpFehler> {
    if !client.hat_key() {
        return Err(HttpFehler::Unberechtigt);
    }
    let nachrichten = elevenlabs_dialogue_nachrichten(turns)?;
    let sprache = sprache.trim();
    let pfad = if sprache.is_empty() {
        format!(
            "/v1/text-to-dialogue/stream-input?model_id={STIMME_MODELL}&output_format=pcm_{STIMME_RATE}"
        )
    } else {
        format!(
            "/v1/text-to-dialogue/stream-input?model_id={STIMME_MODELL}&output_format=pcm_{STIMME_RATE}&language_code={sprache}"
        )
    };

    let (mut senke, mut quelle) = client.verbinde(&pfad).await?;
    for nachricht in nachrichten {
        senke
            .send(Message::text(nachricht.to_string()))
            .await
            .map_err(ws_netz)?;
    }

    let mut pcm = Vec::new();
    while let Some(nachricht) = quelle.next().await {
        let Message::Text(roh) = nachricht.map_err(ws_netz)? else {
            continue;
        };
        let v: Value = serde_json::from_str(roh.as_str()).map_err(|e| HttpFehler::Stream {
            meldung: e.to_string(),
            verbrauch: None,
        })?;
        if let Some(typ) = v["error"].as_str() {
            return Err(dienst_fehler(typ, v["message"].as_str().unwrap_or(typ)));
        }
        if let Some(audio) = v["audio"].as_str() {
            let bytes = B64.decode(audio).map_err(|e| HttpFehler::Stream {
                meldung: e.to_string(),
                verbrauch: None,
            })?;
            pcm.extend_from_slice(&bytes);
        }
        if v["is_final"] == true {
            let mut zeichen = 0u64;
            let mut kosten_usd = 0.0f64;
            for t in turns {
                let len = t.text.trim().chars().count() as u64;
                if len == 0 {
                    continue;
                }
                let faktor = if t.faktor.is_finite() && t.faktor > 0.0 {
                    t.faktor
                } else {
                    1.0
                };
                zeichen += len;
                kosten_usd += len as f64 / 1000.0 * STIMME_USD_JE_1000_ZEICHEN * faktor;
            }
            return Ok(TtsAudio {
                bytes: pcm,
                mime_type: format!("audio/L16;codec=pcm;rate={STIMME_RATE}"),
                sample_rate: Some(STIMME_RATE),
                zeichen,
                kosten_usd,
            });
        }
    }

    Err(HttpFehler::Stream {
        meldung: "ElevenLabs Dialogue brach ab, bevor der Abschnitt fertig war.".into(),
        verbrauch: None,
    })
}

/// [`elevenlabs_dialogue_synthetisieren`] behind the monthly limit of ElevenLabs, booked in
/// `ausgaben/`. Refused with `KiFehler::StimmeGrenze` before anything is sent if the turns do
/// not fit.
pub async fn elevenlabs_dialogue_synthetisieren_bezahlt(
    client: &ElevenLabs,
    vault: &Vault,
    turns: &[ElevenLabsDialogTurn],
    sprache: &str,
) -> Result<TtsAudio, TutorFehler> {
    ki::geraet(vault)?;
    let mut noetig = 0.0f64;
    for t in turns {
        let len = t.text.trim().chars().count() as u64;
        if len == 0 {
            continue;
        }
        let faktor = if t.faktor.is_finite() && t.faktor > 0.0 {
            t.faktor
        } else {
            1.0
        };
        noetig += len as f64 / 1000.0 * STIMME_USD_JE_1000_ZEICHEN * faktor;
    }
    ki::pruefe_stimme(vault, ki::ANBIETER_ELEVENLABS, noetig)?;
    let audio = elevenlabs_dialogue_synthetisieren(client, turns, sprache).await?;
    ki::buche_stimme(
        vault,
        ki::ANBIETER_ELEVENLABS,
        "podcast_tts",
        STIMME_MODELL,
        audio.kosten_usd,
    )?;
    Ok(audio)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gemini_multi_speaker_body_has_expected_structure() {
        let turns = vec![
            DialogTurn {
                sprecher: "Moderator".into(),
                text: "Warum beugt sich Licht am Spalt?".into(),
            },
            DialogTurn {
                sprecher: "Erklaerer".into(),
                text: "Nach Huygens geht von jedem Punkt eine Elementarwelle aus.".into(),
            },
        ];
        let stimmen = vec![
            SprecherStimme {
                sprecher: "Moderator".into(),
                stimme: "Kore".into(),
            },
            SprecherStimme {
                sprecher: "Erklaerer".into(),
                stimme: "Puck".into(),
            },
        ];

        let body = gemini_tts_body(&turns, &stimmen).unwrap();
        assert_eq!(
            body["generationConfig"]["responseModalities"],
            json!(["AUDIO"])
        );
        let configs = body["generationConfig"]["speechConfig"]["multiSpeakerVoiceConfig"]
            ["speakerVoiceConfigs"]
            .as_array()
            .unwrap();
        assert_eq!(configs.len(), 2);
        assert_eq!(configs[0]["speaker"], "Moderator");
        assert_eq!(
            configs[0]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"],
            "Kore"
        );
        assert_eq!(configs[1]["speaker"], "Erklaerer");
        assert_eq!(
            configs[1]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"],
            "Puck"
        );
        let prompt = body["contents"][0]["parts"][0]["text"].as_str().unwrap();
        assert!(prompt.contains("Moderator: Warum beugt sich Licht am Spalt?"));
        assert!(prompt.contains("Erklaerer: Nach Huygens"));
    }

    #[test]
    fn gemini_single_speaker_body_uses_voice_config() {
        let turns = vec![DialogTurn {
            sprecher: "Briefing".into(),
            text: "Kurze Zusammenfassung.".into(),
        }];
        let stimmen = vec![SprecherStimme {
            sprecher: "Briefing".into(),
            stimme: "Kore".into(),
        }];
        let body = gemini_tts_body(&turns, &stimmen).unwrap();
        assert_eq!(
            body["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]
                ["voiceName"],
            "Kore"
        );
        assert!(body["generationConfig"]["speechConfig"]
            .get("multiSpeakerVoiceConfig")
            .is_none());
    }

    #[test]
    fn gemini_response_parsing_decodes_inline_audio_and_errors() {
        let raw_pcm = vec![0x01u8, 0x02, 0x03, 0x04];
        let antwort = json!({
            "candidates": [{
                "content": {
                    "parts": [{
                        "inlineData": {
                            "mimeType": "audio/L16;codec=pcm;rate=24000",
                            "data": B64.encode(&raw_pcm),
                        }
                    }]
                }
            }]
        });
        let (bytes, mime, rate) = gemini_tts_antwort_parsen(&antwort).unwrap();
        assert_eq!(bytes, raw_pcm);
        assert_eq!(mime, "audio/L16;codec=pcm;rate=24000");
        assert_eq!(rate, Some(24_000));

        // API error object
        let err_json = json!({
            "error": { "status": "INVALID_ARGUMENT", "message": "Bad voice" }
        });
        assert!(matches!(
            gemini_tts_antwort_parsen(&err_json),
            Err(HttpFehler::Api { .. })
        ));

        // Missing inlineData
        let ohne_audio = json!({
            "candidates": [{ "content": { "parts": [{ "text": "nur text" }] } }]
        });
        assert!(matches!(
            gemini_tts_antwort_parsen(&ohne_audio),
            Err(HttpFehler::Anfrage { .. })
        ));

        // Corrupt base64
        let kaputt = json!({
            "candidates": [{
                "content": {
                    "parts": [{
                        "inlineData": { "mimeType": "audio/L16", "data": "%%%not-base64%%%" }
                    }]
                }
            }]
        });
        assert!(matches!(
            gemini_tts_antwort_parsen(&kaputt),
            Err(HttpFehler::Anfrage { .. })
        ));
    }

    #[test]
    fn gemini_client_rejects_empty_key_and_hides_key_in_debug() {
        assert!(matches!(
            GeminiTtsClient::neu("   ", GeminiTtsKonfig::default()),
            Err(HttpFehler::Unberechtigt)
        ));
        let client = GeminiTtsClient::neu("super-secret-key", GeminiTtsKonfig::default()).unwrap();
        let dbg = format!("{client:?}");
        assert!(!dbg.contains("super-secret-key"));
        assert!(dbg.contains("<verborgen>"));
    }

    #[test]
    fn elevenlabs_dialogue_builds_valid_messages_and_validates() {
        let turns = vec![
            ElevenLabsDialogTurn {
                text: "Hallo zusammen.".into(),
                voice_id: "voice-a".into(),
                faktor: 1.0,
            },
            ElevenLabsDialogTurn {
                text: "Heute geht es um Optik.".into(),
                voice_id: "voice-b".into(),
                faktor: 1.0,
            },
            ElevenLabsDialogTurn {
                text: "Genau, fangen wir an.".into(),
                voice_id: "voice-a".into(),
                faktor: 1.0,
            },
        ];
        let msgs = elevenlabs_dialogue_nachrichten(&turns).unwrap();
        assert_eq!(msgs.len(), 3);
        assert_eq!(msgs[0], json!({ "voices": ["voice-a", "voice-b"] }));
        assert_eq!(msgs[1]["inputs"].as_array().unwrap().len(), 3);
        assert_eq!(msgs[1]["inputs"][1]["voice_id"], "voice-b");
        assert_eq!(msgs[2], json!({ "close_socket": true }));

        // Empty voice_id rejected
        let ohne_voice = vec![ElevenLabsDialogTurn {
            text: "Hallo".into(),
            voice_id: "  ".into(),
            faktor: 1.0,
        }];
        assert!(matches!(
            elevenlabs_dialogue_nachrichten(&ohne_voice),
            Err(HttpFehler::Anfrage { .. })
        ));

        // Empty text rejected
        assert!(matches!(
            elevenlabs_dialogue_nachrichten(&[]),
            Err(HttpFehler::Anfrage { .. })
        ));
    }

    #[tokio::test]
    async fn elevenlabs_dialogue_rejects_missing_api_key_without_network() {
        let client = ElevenLabs::neu("", Default::default()).unwrap();
        let turns = vec![ElevenLabsDialogTurn {
            text: "Test".into(),
            voice_id: "v1".into(),
            faktor: 1.0,
        }];
        let res = elevenlabs_dialogue_synthetisieren(&client, &turns, "de").await;
        assert!(matches!(res, Err(HttpFehler::Unberechtigt)));
    }

    #[test]
    fn gemini_tts_validates_inputs_and_defaults_missing_mime_type() {
        let stimme = vec![SprecherStimme {
            sprecher: "Host".into(),
            stimme: "Kore".into(),
        }];
        assert!(matches!(
            gemini_tts_body(
                &[DialogTurn {
                    sprecher: "Host".into(),
                    text: "   ".into(),
                }],
                &stimme
            ),
            Err(HttpFehler::Anfrage { status: 400, .. })
        ));
        assert!(matches!(
            gemini_tts_body(
                &[DialogTurn {
                    sprecher: "Host".into(),
                    text: "Hallo".into(),
                }],
                &[]
            ),
            Err(HttpFehler::Anfrage { status: 400, .. })
        ));
        assert!(matches!(
            gemini_tts_body(
                &[DialogTurn {
                    sprecher: "Host".into(),
                    text: "Hallo".into(),
                }],
                &[SprecherStimme {
                    sprecher: " ".into(),
                    stimme: "Kore".into(),
                }]
            ),
            Err(HttpFehler::Anfrage { status: 400, .. })
        ));

        // Empty inlineData.data is rejected.
        let leer = json!({
            "candidates": [{ "content": { "parts": [{ "inlineData": { "data": "" } }] } }]
        });
        assert!(matches!(
            gemini_tts_antwort_parsen(&leer),
            Err(HttpFehler::Anfrage { .. })
        ));

        // Missing mimeType falls back to default PCM 24kHz.
        let ohne_mime = json!({
            "candidates": [{ "content": { "parts": [{ "inlineData": { "data": B64.encode(b"\x01\x02") } }] } }]
        });
        let (bytes, mime, rate) = gemini_tts_antwort_parsen(&ohne_mime).unwrap();
        assert_eq!(bytes, b"\x01\x02");
        assert_eq!(mime, "audio/L16;codec=pcm;rate=24000");
        assert_eq!(rate, Some(24_000));
    }

    #[tokio::test]
    async fn gemini_tts_synthesizes_via_http_and_respects_voice_budget() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let payload = json!({
            "candidates": [{
                "content": {
                    "parts": [{
                        "inlineData": {
                            "mimeType": "audio/L16;codec=pcm;rate=24000",
                            "data": B64.encode([0x10u8, 0x20, 0x30, 0x40]),
                        }
                    }]
                }
            }]
        })
        .to_string();
        let srv = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let n = sock.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).into_owned();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                payload.len(),
                payload
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
            let _ = sock.shutdown().await;
            req
        });

        let client = GeminiTtsClient::neu(
            "test-gemini-key",
            GeminiTtsKonfig {
                basis_url: format!("http://{addr}"),
                modell: GEMINI_TTS_MODELL.into(),
            },
        )
        .unwrap();
        let turns = vec![DialogTurn {
            sprecher: "Host".into(),
            text: "Hallo Physik!".into(),
        }];
        let stimmen = vec![SprecherStimme {
            sprecher: "Host".into(),
            stimme: "Kore".into(),
        }];

        let audio = client.synthetisiere(&turns, &stimmen).await.unwrap();
        assert_eq!(audio.bytes, vec![0x10, 0x20, 0x30, 0x40]);
        assert_eq!(audio.sample_rate, Some(24_000));
        assert_eq!(audio.zeichen, 13);
        let req = srv.await.unwrap();
        assert!(req.contains("x-goog-api-key: test-gemini-key"), "{req}");

        // Zero voice budget blocks before any network call.
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        ki::setze_grenze_stimme(&v, ki::ANBIETER_GEMINI_LIVE, 0.0).unwrap();
        let err = client
            .synthetisiere_bezahlt(&v, &turns, &stimmen)
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            TutorFehler::Ki(ki::KiFehler::StimmeGrenze { .. })
        ));
    }
}
