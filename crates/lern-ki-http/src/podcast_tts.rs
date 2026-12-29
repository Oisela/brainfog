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
    dienst_fehler, ws_netz, ElevenLabs, WsQuelle, WsSenke, STIMME_MODELL, STIMME_RATE,
    STIMME_USD_JE_1000_ZEICHEN,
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
/// Per-message send timeout on the ElevenLabs Dialogue WebSocket.
const ELEVENLABS_SENDE_TIMEOUT: Duration = Duration::from_secs(15);
/// Per-chunk receive timeout on the ElevenLabs Dialogue WebSocket.
const ELEVENLABS_CHUNK_TIMEOUT: Duration = Duration::from_secs(60);
/// Hard upper bound for accumulated PCM bytes from one ElevenLabs Dialogue call (256 MiB).
const ELEVENLABS_MAX_PCM_BYTES: usize = 256 * 1024 * 1024;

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
        if sprache.len() > 16
            || !sprache
                .bytes()
                .all(|b| b.is_ascii_alphabetic() || b == b'-')
        {
            return Err(HttpFehler::Einrichtung(format!(
                "Ungültiger Sprachcode: {sprache:?}"
            )));
        }
        format!(
            "/v1/text-to-dialogue/stream-input?model_id={STIMME_MODELL}&output_format=pcm_{STIMME_RATE}&language_code={sprache}"
        )
    };

    let (senke, quelle) = client.verbinde(&pfad).await?;
    let pcm = elevenlabs_dialogue_austausch(
        senke,
        quelle,
        nachrichten,
        ELEVENLABS_SENDE_TIMEOUT,
        ELEVENLABS_CHUNK_TIMEOUT,
        TTS_LESE_TIMEOUT,
        ELEVENLABS_MAX_PCM_BYTES,
    )
    .await?;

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
    Ok(TtsAudio {
        bytes: pcm,
        mime_type: format!("audio/L16;codec=pcm;rate={STIMME_RATE}"),
        sample_rate: Some(STIMME_RATE),
        zeichen,
        kosten_usd,
    })
}

async fn elevenlabs_dialogue_austausch(
    mut senke: WsSenke,
    mut quelle: WsQuelle,
    nachrichten: Vec<Value>,
    sende_timeout: Duration,
    chunk_timeout: Duration,
    gesamt_timeout: Duration,
    max_pcm_bytes: usize,
) -> Result<Vec<u8>, HttpFehler> {
    for nachricht in nachrichten {
        tokio::time::timeout(
            sende_timeout,
            senke.send(Message::text(nachricht.to_string())),
        )
        .await
        .map_err(|_| {
            HttpFehler::Netz("Zeitüberschreitung beim Senden an ElevenLabs Dialogue.".into())
        })?
        .map_err(ws_netz)?;
    }

    let mut pcm = Vec::new();
    tokio::time::timeout(gesamt_timeout, async {
        while let Some(nachricht) = tokio::time::timeout(chunk_timeout, quelle.next())
            .await
            .map_err(|_| {
                HttpFehler::Netz("Zeitüberschreitung beim Warten auf ElevenLabs Dialogue.".into())
            })?
        {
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
                if pcm.len().saturating_add(bytes.len()) > max_pcm_bytes {
                    let grenze = if max_pcm_bytes >= 1024 * 1024 {
                        format!("{} MiB", max_pcm_bytes / (1024 * 1024))
                    } else {
                        format!("{max_pcm_bytes} Bytes")
                    };
                    return Err(HttpFehler::Stream {
                        meldung: format!(
                            "ElevenLabs Dialogue überschreitet das PCM-Größenlimit von {grenze}."
                        ),
                        verbrauch: None,
                    });
                }
                pcm.extend_from_slice(&bytes);
            }
            if v["is_final"] == true {
                return Ok(pcm);
            }
        }

        Err(HttpFehler::Stream {
            meldung: "ElevenLabs Dialogue brach ab, bevor der Abschnitt fertig war.".into(),
            verbrauch: None,
        })
    })
    .await
    .map_err(|_| {
        HttpFehler::Netz(
            "Zeitüberschreitung: ElevenLabs Dialogue dauerte insgesamt zu lange.".into(),
        )
    })?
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

    struct PendingSink;

    impl futures_util::Sink<Message> for PendingSink {
        type Error = tokio_tungstenite::tungstenite::Error;

        fn poll_ready(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Self::Error>> {
            std::task::Poll::Pending
        }

        fn start_send(self: std::pin::Pin<&mut Self>, _item: Message) -> Result<(), Self::Error> {
            Ok(())
        }

        fn poll_flush(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Self::Error>> {
            std::task::Poll::Pending
        }

        fn poll_close(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Self::Error>> {
            std::task::Poll::Ready(Ok(()))
        }
    }

    struct ReadySink;

    impl futures_util::Sink<Message> for ReadySink {
        type Error = tokio_tungstenite::tungstenite::Error;

        fn poll_ready(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Self::Error>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn start_send(self: std::pin::Pin<&mut Self>, _item: Message) -> Result<(), Self::Error> {
            Ok(())
        }

        fn poll_flush(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Self::Error>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn poll_close(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Self::Error>> {
            std::task::Poll::Ready(Ok(()))
        }
    }

    struct PendingStream;

    impl futures_util::Stream for PendingStream {
        type Item = Result<Message, tokio_tungstenite::tungstenite::Error>;

        fn poll_next(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Option<Self::Item>> {
            std::task::Poll::Pending
        }
    }

    struct SlowChunkStream {
        intervall: tokio::time::Interval,
    }

    impl futures_util::Stream for SlowChunkStream {
        type Item = Result<Message, tokio_tungstenite::tungstenite::Error>;

        fn poll_next(
            mut self: std::pin::Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Option<Self::Item>> {
            match self.intervall.poll_tick(cx) {
                std::task::Poll::Ready(_) => std::task::Poll::Ready(Some(Ok(Message::text(
                    json!({ "audio": B64.encode([0x01u8, 0x02]) }).to_string(),
                )))),
                std::task::Poll::Pending => std::task::Poll::Pending,
            }
        }
    }

    struct VecStream(std::collections::VecDeque<Message>);

    impl futures_util::Stream for VecStream {
        type Item = Result<Message, tokio_tungstenite::tungstenite::Error>;

        fn poll_next(
            mut self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Option<Self::Item>> {
            std::task::Poll::Ready(self.0.pop_front().map(Ok))
        }
    }

    #[tokio::test]
    async fn elevenlabs_dialogue_rejects_invalid_language_codes_without_network() {
        let client = ElevenLabs::neu(
            "xi-test",
            crate::ElevenLabsKonfig {
                basis_url: "http://127.0.0.1:1".into(),
            },
        )
        .unwrap();
        let turns = vec![ElevenLabsDialogTurn {
            text: "Hallo".into(),
            voice_id: "v1".into(),
            faktor: 1.0,
        }];
        let zu_lang = "a".repeat(17);
        for ungueltig in [
            "de&model_id=evil",
            "de?foo=bar",
            "de/path",
            "de\r\nX: 1",
            "de en",
            "de_DE",
            "123",
            zu_lang.as_str(),
        ] {
            let err = elevenlabs_dialogue_synthetisieren(&client, &turns, ungueltig)
                .await
                .unwrap_err();
            assert!(
                matches!(err, HttpFehler::Einrichtung(_)),
                "Sprachcode {ungueltig:?} hätte Einrichtung-Fehler liefern müssen, bekam {err:?}"
            );
        }
    }

    #[tokio::test]
    async fn elevenlabs_dialogue_synthesizes_with_valid_or_empty_language() {
        use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

        for (sprache, erwarte_param) in [("  de-DE  ", Some("language_code=de-DE")), ("", None)] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let srv = tokio::spawn(async move {
                let (sock, _) = crate::test_timeout("accept", listener.accept())
                    .await
                    .unwrap();
                let mut uri = String::new();
                #[allow(clippy::result_large_err)]
                let mut ws = crate::test_timeout(
                    "ws handshake",
                    tokio_tungstenite::accept_hdr_async(sock, |req: &Request, resp: Response| {
                        uri = req.uri().to_string();
                        Ok(resp)
                    }),
                )
                .await
                .unwrap();
                for _ in 0..3 {
                    let _ = crate::test_timeout("ws read", ws.next()).await;
                }
                for msg in [
                    json!({ "audio": B64.encode([1u8, 2, 3]) }),
                    json!({ "audio": B64.encode([4u8, 5]) }),
                    json!({ "is_final": true }),
                ] {
                    crate::test_timeout("ws send", ws.send(Message::text(msg.to_string())))
                        .await
                        .unwrap();
                }
                // Wait until the client closes so Windows does not reset unread frames.
                let _ = crate::test_timeout("ws drain", async {
                    while let Some(Ok(_)) = ws.next().await {}
                })
                .await;
                uri
            });

            let client = ElevenLabs::neu(
                "xi-test",
                crate::ElevenLabsKonfig {
                    basis_url: format!("http://{addr}"),
                },
            )
            .unwrap();
            let turns = vec![ElevenLabsDialogTurn {
                text: "Hallo".into(),
                voice_id: "v1".into(),
                faktor: 1.0,
            }];
            let audio = elevenlabs_dialogue_synthetisieren(&client, &turns, sprache)
                .await
                .unwrap();
            assert_eq!(audio.bytes, vec![1, 2, 3, 4, 5]);
            assert_eq!(audio.sample_rate, Some(STIMME_RATE));
            let uri = srv.await.unwrap();
            match erwarte_param {
                Some(param) => assert!(uri.contains(param), "{uri}"),
                None => assert!(!uri.contains("language_code="), "{uri}"),
            }
        }
    }

    #[tokio::test]
    async fn elevenlabs_dialogue_times_out_on_stalled_send() {
        let err = elevenlabs_dialogue_austausch(
            Box::pin(PendingSink),
            Box::pin(PendingStream),
            vec![json!({ "voices": ["v1"] })],
            Duration::from_millis(25),
            Duration::from_secs(5),
            Duration::from_secs(5),
            ELEVENLABS_MAX_PCM_BYTES,
        )
        .await
        .unwrap_err();
        assert!(
            matches!(err, HttpFehler::Netz(ref m) if m.contains("Zeitüberschreitung")),
            "{err:?}"
        );
    }

    #[tokio::test]
    async fn elevenlabs_dialogue_times_out_on_chunk_and_total_deadline() {
        let err_chunk = elevenlabs_dialogue_austausch(
            Box::pin(ReadySink),
            Box::pin(PendingStream),
            vec![json!({ "close_socket": true })],
            Duration::from_secs(5),
            Duration::from_millis(25),
            Duration::from_secs(5),
            ELEVENLABS_MAX_PCM_BYTES,
        )
        .await
        .unwrap_err();
        assert!(
            matches!(err_chunk, HttpFehler::Netz(ref m) if m.contains("Zeitüberschreitung")),
            "{err_chunk:?}"
        );

        let err_gesamt = elevenlabs_dialogue_austausch(
            Box::pin(ReadySink),
            Box::pin(SlowChunkStream {
                intervall: tokio::time::interval(Duration::from_millis(15)),
            }),
            vec![json!({ "close_socket": true })],
            Duration::from_secs(5),
            Duration::from_secs(5),
            Duration::from_millis(60),
            ELEVENLABS_MAX_PCM_BYTES,
        )
        .await
        .unwrap_err();
        assert!(
            matches!(err_gesamt, HttpFehler::Netz(ref m) if m.contains("Zeitüberschreitung") && m.contains("insgesamt")),
            "{err_gesamt:?}"
        );
    }

    #[tokio::test]
    async fn elevenlabs_dialogue_enforces_pcm_size_limit() {
        // Exact boundary passes.
        let genau = VecStream(std::collections::VecDeque::from([
            Message::text(json!({ "audio": B64.encode([1u8, 2, 3, 4]) }).to_string()),
            Message::text(json!({ "audio": B64.encode([5u8, 6, 7, 8]) }).to_string()),
            Message::text(json!({ "is_final": true }).to_string()),
        ]));
        let pcm = elevenlabs_dialogue_austausch(
            Box::pin(ReadySink),
            Box::pin(genau),
            vec![],
            Duration::from_secs(5),
            Duration::from_secs(5),
            Duration::from_secs(5),
            8,
        )
        .await
        .unwrap();
        assert_eq!(pcm, vec![1, 2, 3, 4, 5, 6, 7, 8]);

        // One byte over the limit is rejected with a clear error.
        let zu_gross = VecStream(std::collections::VecDeque::from([
            Message::text(json!({ "audio": B64.encode([1u8, 2, 3, 4, 5]) }).to_string()),
            Message::text(json!({ "audio": B64.encode([6u8, 7, 8, 9]) }).to_string()),
            Message::text(json!({ "is_final": true }).to_string()),
        ]));
        let err = elevenlabs_dialogue_austausch(
            Box::pin(ReadySink),
            Box::pin(zu_gross),
            vec![],
            Duration::from_secs(5),
            Duration::from_secs(5),
            Duration::from_secs(5),
            8,
        )
        .await
        .unwrap_err();
        assert!(
            matches!(err, HttpFehler::Stream { ref meldung, .. } if meldung.contains("PCM-Größenlimit")),
            "{err:?}"
        );
    }
}
