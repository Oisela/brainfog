//! ElevenLabs as ear and voice of the tutor (0.6.5): Scribe realtime turns speech into text,
//! Eleven v4 Turbo turns the tutor's sentences into speech. Never the brain: this kind of
//! connection is not offered where a tutor picks its model.
//!
//! Costs are counted per call here and returned; they are kept apart from the brain's budget
//! (16. 11.). No audio is stored anywhere.

use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::{Sink, SinkExt, Stream, StreamExt};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};

use lern_core::{ki, Vault};

use crate::{geheime_kopfzeile, http_client, netzfehler, nur_ok, HttpFehler, TutorFehler};

pub const ELEVENLABS_URL: &str = "https://api.elevenlabs.io";
pub const SCRIBE_MODELL: &str = "scribe_v2_realtime";
/// The only way to v4 Turbo is the Text to Dialogue WebSocket.
pub const STIMME_MODELL: &str = "eleven_v4_turbo";
/// What Scribe takes: mono, 16 kHz (the same as `lern_sprache::audio::RATE`).
pub const SCRIBE_RATE: u32 = 16_000;
/// What the voice sends: signed 16-bit little-endian mono PCM at this rate, ready for `cpal`.
pub const STIMME_RATE: u32 = 24_000;
/// Prices as researched on 14. 11. (`docs/versionen/v0.6.5.md`).
pub const SCRIBE_USD_JE_STUNDE: f64 = 0.22;
/// Surcharge while key terms are set: 20 % of the base price (ElevenLabs docs, read 5. 12.).
pub const SCRIBE_KEYTERMS_ANTEIL: f64 = 0.2;
pub const STIMME_USD_JE_1000_ZEICHEN: f64 = 0.04;
/// Scribe on a whole file (VL4): a lecture after the recording. Prices from the API price list,
/// read 6. 12.: 0.20 $ an hour, key terms 0.05 $ an hour on top.
pub const SCRIBE_DATEI_MODELL: &str = "scribe_v2";
pub const SCRIBE_DATEI_USD_JE_STUNDE: f64 = 0.20;
pub const SCRIBE_DATEI_KEYTERMS_USD_JE_STUNDE: f64 = 0.05;
/// More than 100 key terms bill each request for at least 20 s; and 1000 is the API's limit.
const SCRIBE_MAX_KEYTERMS: usize = 100;
/// A lecture of two hours is uploaded and written down in one request: the answer takes minutes.
const SCRIBE_DATEI_WARTEN: std::time::Duration = std::time::Duration::from_secs(20 * 60);
/// ElevenLabs drops idle TTS WebSockets after ~20 s; keep a warm socket strictly under 15 s.
const WARM_TTL: Duration = Duration::from_secs(14);
/// Upper bound for sending one Scribe audio chunk before treating the peer as hung.
const SCRIBE_SENDE_FRIST: Duration = Duration::from_secs(15);
/// Voice library names (14. 11.); their IDs come from [`ElevenLabs::stimme_suchen`].
pub const STIMME_DEUTSCH: &str = "Helmut Stieglbauer";
pub const STIMME_ENGLISCH: &str = "Michael C. Vincent";
const ELEVENLABS_TARIF: &str = "ElevenLabs lehnt diese Stimme im Gratis-Tarif ab. Für Stimmen aus der Bibliothek über die API ist ein bezahlter Tarif bei ElevenLabs nötig.";

pub(crate) type WsSenke = Pin<Box<dyn Sink<Message, Error = WsError> + Send>>;
pub(crate) type WsQuelle = Pin<Box<dyn Stream<Item = Result<Message, WsError>> + Send>>;

struct WarmSocket {
    sprache: String,
    senke: WsSenke,
    quelle: WsQuelle,
    seit: Instant,
}

/// The voice for the language the user spoke in, as Scribe detected it (ISO 639-1 or 639-3).
/// Anything not English is German, his language.
pub fn stimme_fuer(sprache: Option<&str>) -> &'static str {
    match sprache {
        Some(s) if s.to_ascii_lowercase().starts_with("en") => STIMME_ENGLISCH,
        _ => STIMME_DEUTSCH,
    }
}

/// The voice for the language: his choice from Einstellungen › Sprache (#1331), spoken by its
/// stored ID and rate, or else the name of the default voice; with the language code ElevenLabs gets.
pub fn stimme_gewaehlt<'a>(
    sprache: Option<&str>,
    de: Option<&'a Stimme>,
    en: Option<&'a Stimme>,
) -> (Result<&'a Stimme, &'static str>, &'static str) {
    let standard = stimme_fuer(sprache);
    let (wahl, code) = if standard == STIMME_ENGLISCH {
        (en, "en")
    } else {
        (de, "de")
    };
    let wahl = wahl.filter(|s| !s.id.trim().is_empty());
    (wahl.ok_or(standard), code)
}

/// The voices of an answer of `/v1/shared-voices`, in its order.
fn stimmen_aus(wert: &Value) -> Vec<Stimme> {
    wert["voices"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| {
            Some(Stimme {
                id: v["voice_id"].as_str()?.to_string(),
                name: v["name"].as_str()?.to_string(),
                faktor: v["rate"].as_f64().unwrap_or(1.0),
            })
        })
        .collect()
}

/// What `sekunden` of audio cost at Scribe.
pub fn scribe_kosten_usd(sekunden: f64) -> f64 {
    sekunden / 3600.0 * SCRIBE_USD_JE_STUNDE
}

/// What Scribe costs for a file of `sekunden`, with or without key terms: shown before the
/// request and booked after it.
pub fn scribe_datei_kosten_usd(sekunden: f64, keyterms: bool) -> f64 {
    let je_stunde = SCRIBE_DATEI_USD_JE_STUNDE
        + if keyterms {
            SCRIBE_DATEI_KEYTERMS_USD_JE_STUNDE
        } else {
            0.0
        };
    sekunden / 3600.0 * je_stunde
}

/// The key terms Scribe takes: within its rules for length and characters, at most
/// [`SCRIBE_MAX_KEYTERMS`]. A subject word that breaks them is left out, not sent broken.
pub fn scribe_keyterms(woerter: &[String]) -> Vec<String> {
    woerter
        .iter()
        .map(|w| w.trim())
        .filter(|w| {
            !w.is_empty()
                && w.chars().count() <= 50
                && w.split_whitespace().count() <= 5
                && !w.contains(['<', '>', '{', '}', '[', ']', '\\'])
        })
        .take(SCRIBE_MAX_KEYTERMS)
        .map(str::to_string)
        .collect()
}

/// The timed words of an answer of `/v1/speech-to-text`; sounds like laughter are left out.
fn woerter_aus(wert: &Value) -> Vec<lern_core::vorlesung::Wort> {
    wert["words"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|w| w["type"].as_str() != Some("audio_event"))
        .filter_map(|w| {
            Some(lern_core::vorlesung::Wort {
                start: w["start"].as_f64()?,
                text: w["text"].as_str()?.to_string(),
            })
        })
        .collect()
}

/// What speaking `text` costs; `faktor` is the credit multiplier of a library voice. Also the
/// worst case to reserve before the call, since every character sent may be billed.
pub fn stimme_kosten_usd(text: &str, faktor: f64) -> f64 {
    text.chars().count() as f64 / 1000.0 * STIMME_USD_JE_1000_ZEICHEN * faktor
}

/// A text as the voice says it: formulas in German words, a sentence whose formula cannot be
/// said left out whole (29. 11.: „Gilt Formel. Das ist kein Deutsch.“). One rule for every way
/// to the voice, so it lives in [`lern_core::bretter::block::sprechtext`].
pub fn sprechtext(s: &str) -> String {
    lern_core::bretter::block::sprechtext(s)
}

#[derive(Debug, Clone, PartialEq)]
pub struct ElevenLabsKonfig {
    /// Without trailing slash; the test server replaces it. WebSockets use the same host.
    pub basis_url: String,
}

impl Default for ElevenLabsKonfig {
    fn default() -> Self {
        ElevenLabsKonfig {
            basis_url: ELEVENLABS_URL.into(),
        }
    }
}

#[derive(Clone)]
pub struct ElevenLabs {
    http: reqwest::Client,
    konfig: ElevenLabsKonfig,
    api_key: String,
    warm: Arc<Mutex<Option<WarmSocket>>>,
    warm_ttl: Duration,
}

/// Never prints the key.
impl std::fmt::Debug for ElevenLabs {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ElevenLabs")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .finish()
    }
}

/// A voice of the library, ready to speak.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Stimme {
    pub id: String,
    pub name: String,
    /// Credit multiplier the owner set; 1 for a voice without a custom rate.
    pub faktor: f64,
}

/// One answer of Scribe.
#[derive(Debug, Clone, PartialEq)]
pub enum Gehoert {
    /// What is understood so far of the current segment; may still change.
    Teil(String),
    /// The segment is final.
    Fertig {
        text: String,
        sprache: Option<String>,
    },
}

/// A spoken text and what it cost.
#[derive(Debug, Clone, PartialEq)]
pub struct Gesprochen {
    pub zeichen: u64,
    pub kosten_usd: f64,
}

impl ElevenLabs {
    pub fn neu(api_key: &str, konfig: ElevenLabsKonfig) -> Result<Self, HttpFehler> {
        Ok(ElevenLabs {
            http: http_client(&konfig.basis_url)?,
            konfig,
            api_key: api_key.to_string(),
            warm: Arc::new(Mutex::new(None)),
            warm_ttl: WARM_TTL,
        })
    }

    fn url(&self, pfad: &str) -> String {
        format!("{}{pfad}", self.konfig.basis_url.trim_end_matches('/'))
    }

    /// Whether the key works, for "Verbindung testen": the list of models costs nothing.
    pub async fn pruefen(&self) -> Result<(), HttpFehler> {
        let antwort = self
            .http
            .get(self.url("/v1/models"))
            .header("xi-api-key", geheime_kopfzeile(&self.api_key)?)
            .send()
            .await
            .map_err(netzfehler)?;
        nur_ok(antwort).await.map(drop)
    }

    /// Finds a voice of the library by its name, with the multiplier it costs. The caller keeps
    /// the result; the ID does not change.
    pub async fn stimme_suchen(&self, name: &str) -> Result<Stimme, HttpFehler> {
        let wert = self
            .bibliothek(&[("search", name), ("page_size", "10")])
            .await?;
        let gesucht = name.to_lowercase();
        let stimmen = stimmen_aus(&wert);
        // Names repeat in the shared library: an exact match before one that only contains it.
        let genau = stimmen
            .iter()
            .position(|v| v.name.to_lowercase() == gesucht);
        let teil = || {
            stimmen
                .iter()
                .position(|v| v.name.to_lowercase().contains(&gesucht))
        };
        genau
            .or_else(teil)
            .map(|i| stimmen[i].clone())
            .ok_or_else(|| HttpFehler::Anfrage {
                status: 404,
                meldung: format!(
                    "Die Stimme „{name}“ gibt es in der Bibliothek von ElevenLabs nicht."
                ),
            })
    }

    /// Voices of the library for a language (ISO 639-1), to choose from (#1331).
    pub async fn stimmen_liste(&self, sprache: &str) -> Result<Vec<Stimme>, HttpFehler> {
        let wert = self
            .bibliothek(&[("language", sprache), ("page_size", "30")])
            .await?;
        Ok(stimmen_aus(&wert))
    }

    async fn bibliothek(&self, abfrage: &[(&str, &str)]) -> Result<Value, HttpFehler> {
        let url = reqwest::Url::parse_with_params(&self.url("/v1/shared-voices"), abfrage)
            .map_err(|e| HttpFehler::Einrichtung(e.to_string()))?;
        let antwort = self
            .http
            .get(url)
            .header("xi-api-key", geheime_kopfzeile(&self.api_key)?)
            .send()
            .await
            .map_err(netzfehler)?;
        let text = nur_ok(antwort)
            .await
            .map_err(tarif_fehler)?
            .text()
            .await
            .map_err(|e| HttpFehler::Netz(e.without_url().to_string()))?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }

    /// Writes down a whole recording with Scribe (VL4): the file is sent once, the words come back
    /// with their start. The language is left to Scribe, a lecture may be English. The caller
    /// checks the monthly limit before and books [`scribe_datei_kosten_usd`] after.
    pub async fn scribe_datei(
        &self,
        ton: Vec<u8>,
        dateiname: &str,
        keyterms: &[String],
    ) -> Result<Vec<lern_core::vorlesung::Wort>, HttpFehler> {
        let grenze = format!("lern-{}", lern_core::Id::new());
        let feld = |body: &mut Vec<u8>, name: &str, wert: &str| {
            body.extend_from_slice(
                format!(
                    "--{grenze}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{wert}\r\n"
                )
                .as_bytes(),
            );
        };
        let mut body = Vec::with_capacity(ton.len() + 4096);
        feld(&mut body, "model_id", SCRIBE_DATEI_MODELL);
        feld(&mut body, "timestamps_granularity", "word");
        feld(&mut body, "tag_audio_events", "false");
        for k in keyterms {
            feld(&mut body, "keyterms", k);
        }
        let name: String = dateiname
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            .collect();
        body.extend_from_slice(
            format!(
                "--{grenze}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(&ton);
        body.extend_from_slice(format!("\r\n--{grenze}--\r\n").as_bytes());
        let antwort = crate::http_client_mit(&self.konfig.basis_url, SCRIBE_DATEI_WARTEN)?
            .post(self.url("/v1/speech-to-text"))
            .header("xi-api-key", geheime_kopfzeile(&self.api_key)?)
            .header(
                reqwest::header::CONTENT_TYPE,
                format!("multipart/form-data; boundary={grenze}"),
            )
            .body(body)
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
            meldung: format!("Scribe gab keine lesbare Antwort: {e}"),
        })?;
        Ok(woerter_aus(&wert))
    }

    pub(crate) fn hat_key(&self) -> bool {
        !self.api_key.trim().is_empty()
    }

    pub(crate) async fn verbinde(&self, pfad: &str) -> Result<(WsSenke, WsQuelle), HttpFehler> {
        ws_verbinde(&self.url(pfad), "xi-api-key", &self.api_key).await
    }

    /// Opens a Scribe session in German, the user's language; the detected language still comes
    /// back with each segment ([`stimme_fuer`]). Segments end only when the caller says so
    /// (`fertig` in [`ScribeSender::sende`]): when he is done is decided by the rules of the live
    /// mode, not by the server.
    pub async fn scribe(&self) -> Result<(ScribeSender, ScribeEmpfaenger), HttpFehler> {
        self.scribe_mit(&[]).await
    }

    /// [`Self::scribe`] with subject words as a hint (0.8.14, ST1; `lern_core::fachwoerter`).
    /// They cost extra for every second heard, so the sender counts that in.
    pub async fn scribe_mit(
        &self,
        keyterms: &[String],
    ) -> Result<(ScribeSender, ScribeEmpfaenger), HttpFehler> {
        let mut pfad = format!(
            "/v1/speech-to-text/realtime?model_id={SCRIBE_MODELL}&audio_format=pcm_{SCRIBE_RATE}\
             &include_timestamps=true&include_language_detection=true&language_code=de"
        );
        for k in keyterms {
            pfad.push_str("&keyterms=");
            for b in k.bytes() {
                match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                        pfad.push(b as char)
                    }
                    _ => pfad.push_str(&format!("%{b:02X}")),
                }
            }
        }
        let (senke, quelle) = self.verbinde(&pfad).await?;
        let zuschlag = if keyterms.is_empty() {
            0.0
        } else {
            SCRIBE_KEYTERMS_ANTEIL
        };
        Ok((
            ScribeSender {
                senke,
                samples: 0,
                gebucht: 0,
                usd_je_stunde: SCRIBE_USD_JE_STUNDE * (1.0 + zuschlag),
            },
            ScribeEmpfaenger { quelle },
        ))
    }

    /// Pre-opens one TTS WebSocket for `sprache` so the next [`Self::sprich`] call skips TCP, TLS
    /// and WebSocket handshake (~200 ms TTFA). No-op if a fresh socket for `sprache` is already
    /// cached; a warm socket for a different language is replaced.
    pub async fn vorwaermen(&self, sprache: &str) -> Result<(), HttpFehler> {
        let (sprache, pfad) = stimme_pfad(sprache)?;
        {
            let guard = self.warm.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(w) = guard.as_ref() {
                if w.sprache == sprache && w.seit.elapsed() < self.warm_ttl {
                    return Ok(());
                }
            }
        }
        let (senke, quelle) = self.verbinde(&pfad).await?;
        let alt = {
            let mut guard = self.warm.lock().unwrap_or_else(|e| e.into_inner());
            guard.replace(WarmSocket {
                sprache: sprache.to_string(),
                senke,
                quelle,
                seit: Instant::now(),
            })
        };
        drop(alt);
        Ok(())
    }

    fn nimm_warm(&self, sprache: &str) -> Option<(WsSenke, WsQuelle)> {
        let eintrag = self.warm.lock().unwrap_or_else(|e| e.into_inner()).take()?;
        if eintrag.sprache == sprache && eintrag.seit.elapsed() < self.warm_ttl {
            Some((eintrag.senke, eintrag.quelle))
        } else {
            drop(eintrag);
            None
        }
    }

    /// Speaks `text` with `stimme`; the audio goes to `ton` as it comes ([`STIMME_RATE`]).
    /// `sprache` (ISO 639-1) steers how numbers and abbreviations are read.
    pub async fn sprich(
        &self,
        text: &str,
        stimme: &Stimme,
        sprache: &str,
        ton: &mut (dyn FnMut(&[u8]) + Send),
    ) -> Result<Gesprochen, HttpFehler> {
        let text = sprechtext(text);
        if text.is_empty() {
            return Ok(Gesprochen {
                zeichen: 0,
                kosten_usd: 0.0,
            });
        }
        let (sprache, pfad) = stimme_pfad(sprache)?;
        if let Some((mut senke, mut quelle)) = self.nimm_warm(sprache) {
            let mut ton_gesendet = false;
            match sprich_ueber(
                &mut senke,
                &mut quelle,
                &text,
                stimme,
                ton,
                &mut ton_gesendet,
            )
            .await
            {
                Ok(g) => return Ok(g),
                Err(
                    HttpFehler::Netz(_)
                    | HttpFehler::KeineVerbindung(_)
                    | HttpFehler::Stream { .. },
                ) if !ton_gesendet => {}
                Err(e) => return Err(e),
            }
        }
        let (mut senke, mut quelle) = self.verbinde(&pfad).await?;
        let mut ton_gesendet = false;
        sprich_ueber(
            &mut senke,
            &mut quelle,
            &text,
            stimme,
            ton,
            &mut ton_gesendet,
        )
        .await
    }

    /// [`sprich`](Self::sprich) behind the monthly limit of ElevenLabs, booked in `ausgaben/`.
    /// Refused with `KiFehler::StimmeGrenze` before anything is sent if the sentence does not fit.
    // shortcut: a sentence cut off midway is not booked (a cent at most); book it too if the
    // bill of ElevenLabs ever runs ahead of `ausgaben/`.
    pub async fn sprich_bezahlt(
        &self,
        vault: &Vault,
        text: &str,
        stimme: &Stimme,
        sprache: &str,
        ton: &mut (dyn FnMut(&[u8]) + Send),
    ) -> Result<Gesprochen, TutorFehler> {
        ki::geraet(vault)?;
        let satz = sprechtext(text);
        if satz.is_empty() {
            return Ok(Gesprochen {
                zeichen: 0,
                kosten_usd: 0.0,
            });
        }
        let noetig = stimme_kosten_usd(&satz, stimme.faktor);
        ki::pruefe_stimme(vault, ki::ANBIETER_ELEVENLABS, noetig)?;
        let gesprochen = self.sprich(&satz, stimme, sprache, ton).await?;
        ki::buche_stimme(
            vault,
            ki::ANBIETER_ELEVENLABS,
            "stimme",
            STIMME_MODELL,
            gesprochen.kosten_usd,
        )?;
        Ok(gesprochen)
    }
}

fn stimme_pfad(sprache: &str) -> Result<(&str, String), HttpFehler> {
    let sprache = sprache.trim();
    if sprache.is_empty()
        || sprache.len() > 16
        || !sprache
            .bytes()
            .all(|b| b.is_ascii_alphabetic() || b == b'-')
    {
        return Err(HttpFehler::Einrichtung(format!(
            "Ungültiger Sprachcode: {sprache:?}"
        )));
    }
    Ok((
        sprache,
        format!(
            "/v1/text-to-dialogue/stream-input?model_id={STIMME_MODELL}\
             &output_format=pcm_{STIMME_RATE}&language_code={sprache}"
        ),
    ))
}

async fn sprich_ueber(
    senke: &mut WsSenke,
    quelle: &mut WsQuelle,
    text: &str,
    stimme: &Stimme,
    ton: &mut (dyn FnMut(&[u8]) + Send),
    ton_gesendet: &mut bool,
) -> Result<Gesprochen, HttpFehler> {
    for nachricht in [
        json!({ "voices": [stimme.id] }),
        json!({ "inputs": [{ "text": text, "voice_id": stimme.id }] }),
        json!({ "close_socket": true }),
    ] {
        tokio::time::timeout(
            Duration::from_secs(15),
            senke.send(Message::text(nachricht.to_string())),
        )
        .await
        .map_err(|_| HttpFehler::Netz("Zeitüberschreitung beim Senden an die Stimme.".into()))?
        .map_err(ws_netz)?;
    }
    while let Some(nachricht) = tokio::time::timeout(Duration::from_secs(30), quelle.next())
        .await
        .map_err(|_| HttpFehler::Netz("Zeitüberschreitung beim Warten auf die Stimme.".into()))?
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
            *ton_gesendet = true;
            ton(&bytes);
        }
        if v["is_final"] == true {
            return Ok(Gesprochen {
                zeichen: text.chars().count() as u64,
                kosten_usd: stimme_kosten_usd(text, stimme.faktor),
            });
        }
    }
    Err(HttpFehler::Stream {
        meldung: "Die Stimme brach ab, bevor der Satz zu Ende war.".into(),
        verbrauch: None,
    })
}

/// The sending half of a Scribe session; it counts the audio, which is what is billed.
pub struct ScribeSender {
    senke: WsSenke,
    samples: u64,
    /// Samples already in `ausgaben/`.
    gebucht: u64,
    /// With the surcharge of key terms, if any were sent.
    usd_je_stunde: f64,
}

impl ScribeSender {
    /// Sends mono audio at [`SCRIBE_RATE`]; `fertig` ends the current segment.
    pub async fn sende(&mut self, pcm: &[f32], fertig: bool) -> Result<(), HttpFehler> {
        self.sende_mit_frist(pcm, fertig, SCRIBE_SENDE_FRIST).await
    }

    async fn sende_mit_frist(
        &mut self,
        pcm: &[f32],
        fertig: bool,
        frist: Duration,
    ) -> Result<(), HttpFehler> {
        // Counted before sending: once it may have arrived, it may be billed.
        self.samples += pcm.len() as u64;
        let nachricht = json!({
            "message_type": "input_audio_chunk",
            "audio_base_64": B64.encode(pcm16(pcm)),
            "commit": fertig,
            "sample_rate": SCRIBE_RATE,
        });
        tokio::time::timeout(frist, self.senke.send(Message::text(nachricht.to_string())))
            .await
            .map_err(|_| HttpFehler::Netz("Zeitüberschreitung beim Senden an Scribe.".into()))?
            .map_err(ws_netz)
    }

    pub fn sekunden(&self) -> f64 {
        self.samples as f64 / SCRIBE_RATE as f64
    }

    pub fn kosten_usd(&self) -> f64 {
        self.sekunden() / 3600.0 * self.usd_je_stunde
    }

    /// Books what was sent since the last call (once per segment), then checks the monthly limit:
    /// `KiFehler::StimmeGrenze` means the next segment has to go another way (`ki::ausweichen`).
    pub fn buche(&mut self, vault: &Vault) -> Result<(), TutorFehler> {
        let neu = self.samples - self.gebucht;
        if neu > 0 {
            let usd = neu as f64 / SCRIBE_RATE as f64 / 3600.0 * self.usd_je_stunde;
            ki::buche_stimme(vault, ki::ANBIETER_ELEVENLABS, "hoeren", SCRIBE_MODELL, usd)?;
            self.gebucht = self.samples;
        }
        ki::pruefe_stimme(vault, ki::ANBIETER_ELEVENLABS, 0.0)?;
        Ok(())
    }

    pub async fn schliesse(mut self) -> Result<(), HttpFehler> {
        self.senke.close().await.map_err(ws_netz)
    }
}

/// The receiving half of a Scribe session.
pub struct ScribeEmpfaenger {
    quelle: WsQuelle,
}

impl ScribeEmpfaenger {
    /// The next thing Scribe understood; `None` once the session is closed.
    pub async fn naechstes(&mut self) -> Result<Option<Gehoert>, HttpFehler> {
        while let Some(nachricht) = self.quelle.next().await {
            if let Message::Text(roh) = nachricht.map_err(ws_netz)? {
                if let Some(g) = gehoert_aus(roh.as_str())? {
                    return Ok(Some(g));
                }
            }
        }
        Ok(None)
    }
}

/// One message of Scribe; `None` for those that carry nothing for the tutor.
pub fn gehoert_aus(roh: &str) -> Result<Option<Gehoert>, HttpFehler> {
    let v: Value = serde_json::from_str(roh).map_err(|e| HttpFehler::Stream {
        meldung: e.to_string(),
        verbrauch: None,
    })?;
    let text = || v["text"].as_str().unwrap_or_default().to_string();
    Ok(match v["message_type"].as_str().unwrap_or_default() {
        "partial_transcript" => Some(Gehoert::Teil(text())),
        // With `include_timestamps` every segment comes twice; only this copy has the language.
        "committed_transcript_with_timestamps" => Some(Gehoert::Fertig {
            text: text(),
            sprache: v["language_code"].as_str().map(String::from),
        }),
        typ => match v["error"].as_str() {
            Some(meldung) => return Err(dienst_fehler(typ, meldung)),
            None => None,
        },
    })
}

/// Opens a WebSocket at `url` (`https` becomes `wss`; plaintext `http`/`ws` is only allowed on
/// loopback for local tests) with the key in the header `kopf`, never in the URL. Shared with
/// Gemini Live.
pub(crate) async fn ws_verbinde(
    url: &str,
    kopf: &'static str,
    key: &str,
) -> Result<(WsSenke, WsQuelle), HttpFehler> {
    // Same TLS as reqwest: ring, installed once per process (see `http_client`).
    let _ = rustls::crypto::ring::default_provider().install_default();
    let url = url
        .replacen("https://", "wss://", 1)
        .replacen("http://", "ws://", 1);
    let parsed = reqwest::Url::parse(&url)
        .map_err(|e| HttpFehler::Einrichtung(format!("Ungültige WebSocket-Adresse: {e}")))?;
    match parsed.scheme() {
        "wss" => {}
        "ws" if matches!(parsed.host_str(), Some("127.0.0.1" | "::1" | "localhost")) => {}
        _ => {
            return Err(HttpFehler::Einrichtung(
                "WebSocket-Verbindungen benötigen wss:// (Klartext nur auf localhost erlaubt)."
                    .into(),
            ));
        }
    }
    let mut anfrage = url
        .into_client_request()
        .map_err(|e| HttpFehler::Einrichtung(e.to_string()))?;
    anfrage.headers_mut().insert(kopf, geheime_kopfzeile(key)?);
    let (ws, _) = tokio::time::timeout(
        Duration::from_secs(15),
        tokio_tungstenite::connect_async(anfrage),
    )
    .await
    .map_err(|_| HttpFehler::Netz("Zeitüberschreitung beim WebSocket-Verbindungsaufbau.".into()))?
    .map_err(handschlag_fehler)?;
    let (senke, quelle) = ws.split();
    Ok((Box::pin(senke), Box::pin(quelle)))
}

/// Mono samples as signed 16-bit little-endian PCM, what Scribe and Gemini Live take.
pub(crate) fn pcm16(pcm: &[f32]) -> Vec<u8> {
    pcm.iter()
        .flat_map(|s| ((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).to_le_bytes())
        .collect()
}

/// Turns an ElevenLabs free-tier `payment_required` / HTTP 402 into a German sentence.
fn tarif_fehler(e: HttpFehler) -> HttpFehler {
    match &e {
        HttpFehler::Guthaben => HttpFehler::Motor(ELEVENLABS_TARIF.into()),
        HttpFehler::Anfrage { status, meldung }
            if *status == 402 || meldung.contains("payment_required") =>
        {
            HttpFehler::Motor(ELEVENLABS_TARIF.into())
        }
        _ => e,
    }
}

/// An error the service sent inside the connection, in the words the panel shows.
pub(crate) fn dienst_fehler(typ: &str, meldung: &str) -> HttpFehler {
    match typ {
        "auth_error" | "authentication_required" | "invalid_api_key" => HttpFehler::Unberechtigt,
        "quota_exceeded" | "rate_limited" | "commit_throttled" => {
            HttpFehler::ZuViele { retry_after: None }
        }
        "payment_required" => HttpFehler::Motor(ELEVENLABS_TARIF.into()),
        _ if meldung.contains("payment_required") => HttpFehler::Motor(ELEVENLABS_TARIF.into()),
        _ => HttpFehler::Api {
            typ: typ.to_string(),
            meldung: meldung.to_string(),
            verbrauch: None,
        },
    }
}

/// A failed WebSocket handshake, mapped like a failed HTTP call.
fn handschlag_fehler(e: WsError) -> HttpFehler {
    match e {
        WsError::Http(antwort) => {
            let status = antwort.status().as_u16();
            let body = antwort
                .body()
                .as_deref()
                .map(|b| String::from_utf8_lossy(b).into_owned())
                .unwrap_or_default();
            if status == 402 || body.contains("payment_required") {
                return HttpFehler::Motor(ELEVENLABS_TARIF.into());
            }
            match status {
                401 | 403 => HttpFehler::Unberechtigt,
                429 => HttpFehler::ZuViele { retry_after: None },
                500..=599 => HttpFehler::Server { status },
                _ => HttpFehler::Anfrage {
                    status,
                    meldung: body,
                },
            }
        }
        WsError::Io(e) => HttpFehler::KeineVerbindung(e.to_string()),
        e => HttpFehler::Netz(e.to_string()),
    }
}

pub(crate) fn ws_netz(e: WsError) -> HttpFehler {
    HttpFehler::Netz(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stimme(id: &str, name: &str) -> Stimme {
        Stimme {
            id: id.into(),
            name: name.into(),
            faktor: 2.0,
        }
    }

    #[test]
    fn his_choice_is_spoken_by_its_stored_id_and_an_empty_one_is_the_default() {
        let anna = stimme("id-anna", "Anna");
        let tom = stimme("id-tom", "Tom");
        let leer = stimme(" ", "Tom");
        assert_eq!(
            stimme_gewaehlt(None, Some(&anna), Some(&tom)),
            (Ok(&anna), "de")
        );
        assert_eq!(
            stimme_gewaehlt(Some("eng"), Some(&anna), Some(&tom)),
            (Ok(&tom), "en")
        );
        assert_eq!(
            stimme_gewaehlt(Some("en"), None, Some(&leer)),
            (Err(STIMME_ENGLISCH), "en")
        );
        assert_eq!(
            stimme_gewaehlt(Some("de"), None, Some(&tom)),
            (Err(STIMME_DEUTSCH), "de")
        );
    }

    #[tokio::test]
    async fn a_name_finds_its_exact_voice_before_one_that_only_contains_it() {
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let (mut l, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut puffer = [0u8; 4096];
            let _ = crate::test_timeout("read", l.read(&mut puffer))
                .await
                .unwrap();
            let body = r#"{"voices":[{"voice_id":"x","name":"Annabelle","rate":3.0},{"voice_id":"a","name":"Anna","rate":1.5}]}"#;
            let antwort = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            crate::test_timeout("write", l.write_all(antwort.as_bytes()))
                .await
                .unwrap();
        });
        let konfig = ElevenLabsKonfig {
            basis_url: format!("http://{adresse}"),
        };
        let client = ElevenLabs::neu("k", konfig).unwrap();
        let s = client.stimme_suchen("Anna").await.unwrap();
        assert_eq!((s.id.as_str(), s.faktor), ("a", 1.5));
    }

    #[test]
    fn the_list_keeps_the_order_and_skips_voices_without_id_or_name() {
        let wert = serde_json::json!({"voices": [
            {"voice_id": "a", "name": "Anna", "rate": 2.0},
            {"name": "ohne Kennung"},
            {"voice_id": "b", "name": "Bert"},
        ]});
        let namen: Vec<_> = stimmen_aus(&wert)
            .into_iter()
            .map(|s| (s.name, s.faktor))
            .collect();
        assert_eq!(
            namen,
            [("Anna".to_string(), 2.0), ("Bert".to_string(), 1.0)]
        );
        assert!(stimmen_aus(&serde_json::json!({})).is_empty());
    }
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    /// A stand-in for ElevenLabs: accepts one WebSocket, hands the request line and key to `pruefe`,
    /// then runs `dialog` on the connection.
    async fn attrappe<F, Fut>(dialog: F) -> (ElevenLabs, tokio::task::JoinHandle<(String, String)>)
    where
        F: FnOnce(tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>) -> Fut
            + Send
            + 'static,
        Fut: std::future::Future<Output = ()> + Send,
    {
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut gesehen = (String::new(), String::new());
            // The callback's error type is fixed by tungstenite.
            #[allow(clippy::result_large_err)]
            let ws = crate::test_timeout(
                "ws handshake",
                tokio_tungstenite::accept_hdr_async(leitung, |a: &Request, r: Response| {
                    gesehen.0 = a.uri().to_string();
                    gesehen.1 = a.headers()["xi-api-key"].to_str().unwrap().to_string();
                    Ok(r)
                }),
            )
            .await
            .unwrap();
            crate::test_timeout("ws dialog", dialog(ws)).await;
            gesehen
        });
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        (el, dienst)
    }

    async fn json_von(ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>) -> Value {
        let Message::Text(t) = ws.next().await.unwrap().unwrap() else {
            panic!("kein Text");
        };
        serde_json::from_str(t.as_str()).unwrap()
    }

    #[test]
    fn the_voice_follows_the_language_the_user_spoke() {
        assert_eq!(stimme_fuer(Some("de")), STIMME_DEUTSCH);
        assert_eq!(stimme_fuer(Some("deu")), STIMME_DEUTSCH);
        assert_eq!(stimme_fuer(None), STIMME_DEUTSCH);
        assert_eq!(stimme_fuer(Some("en")), STIMME_ENGLISCH);
        assert_eq!(stimme_fuer(Some("eng")), STIMME_ENGLISCH);
    }

    #[test]
    fn costs_follow_the_researched_prices() {
        assert!((scribe_kosten_usd(3600.0) - 0.22).abs() < 1e-12);
        let tausend = "a".repeat(1000);
        assert!((stimme_kosten_usd(&tausend, 1.0) - 0.04).abs() < 1e-12);
        // A library voice with a multiplier costs that much more; umlauts are one character.
        assert!((stimme_kosten_usd(&"ä".repeat(1000), 2.0) - 0.08).abs() < 1e-12);
    }

    #[test]
    fn scribe_messages_become_text_or_errors() {
        assert_eq!(
            gehoert_aus(r#"{"message_type":"partial_transcript","text":"Das Gauß"}"#).unwrap(),
            Some(Gehoert::Teil("Das Gauß".into()))
        );
        assert_eq!(
            gehoert_aus(r#"{"message_type":"committed_transcript","text":"x"}"#).unwrap(),
            None
        );
        assert_eq!(
            gehoert_aus(r#"{"message_type":"session_started","session_id":"s","config":{}}"#)
                .unwrap(),
            None
        );
        assert!(matches!(
            gehoert_aus(r#"{"message_type":"auth_error","error":"bad key"}"#),
            Err(HttpFehler::Unberechtigt)
        ));
        assert!(matches!(
            gehoert_aus(r#"{"message_type":"quota_exceeded","error":"leer"}"#),
            Err(HttpFehler::ZuViele { .. })
        ));
        assert!(matches!(
            gehoert_aus(r#"{"message_type":"input_error","error":"kaputt"}"#),
            Err(HttpFehler::Api { typ, .. }) if typ == "input_error"
        ));
    }

    #[tokio::test]
    async fn scribe_hears_german_and_counts_the_seconds() {
        let (el, dienst) = attrappe(|mut ws| async move {
            let stueck = json_von(&mut ws).await;
            assert_eq!(stueck["message_type"], "input_audio_chunk");
            assert_eq!(stueck["sample_rate"], 16_000);
            assert_eq!(stueck["commit"], true);
            // 8000 samples as 16-bit PCM.
            let bytes = B64
                .decode(stueck["audio_base_64"].as_str().unwrap())
                .unwrap();
            assert_eq!(bytes.len(), 16_000);
            for antwort in [
                json!({"message_type": "session_started", "session_id": "s", "config": {}}),
                json!({"message_type": "partial_transcript", "text": "Was ist"}),
                json!({"message_type": "committed_transcript", "text": "Was ist Fluss?"}),
                json!({"message_type": "committed_transcript_with_timestamps",
                       "text": "Was ist Fluss?", "language_code": "deu", "words": []}),
            ] {
                ws.send(Message::text(antwort.to_string())).await.unwrap();
            }
            ws.close(None).await.unwrap();
            // Until the client has hung up: a socket dropped with unread data is reset, and on
            // Windows the reset throws away what the client had not read yet.
            while let Some(Ok(_)) = ws.next().await {}
        })
        .await;
        let (mut ohr, mut gehoert) = el.scribe().await.unwrap();
        ohr.sende(&[0.25; 8000], true).await.unwrap();
        assert_eq!(
            gehoert.naechstes().await.unwrap(),
            Some(Gehoert::Teil("Was ist".into()))
        );
        let Some(Gehoert::Fertig { text, sprache }) = gehoert.naechstes().await.unwrap() else {
            panic!("kein fertiger Satz");
        };
        assert_eq!(text, "Was ist Fluss?");
        assert_eq!(stimme_fuer(sprache.as_deref()), STIMME_DEUTSCH);
        assert_eq!(gehoert.naechstes().await.unwrap(), None);
        assert!((ohr.sekunden() - 0.5).abs() < 1e-12);
        assert!((ohr.kosten_usd() - scribe_kosten_usd(0.5)).abs() < 1e-15);

        let (uri, key) = dienst.await.unwrap();
        assert!(uri.starts_with("/v1/speech-to-text/realtime?model_id=scribe_v2_realtime"));
        assert!(uri.contains("include_language_detection=true"));
        // Without it Scribe heard Ukrainian and Russian in the user's German (test 29. 11.).
        assert!(uri.contains("&language_code=de"), "{uri}");
        assert!(!uri.contains("xi-test"), "the key stays out of the URL");
        assert_eq!(key, "xi-test");
    }

    #[tokio::test]
    async fn scribe_gets_the_subject_words_and_counts_their_surcharge() {
        let (el, dienst) = attrappe(|mut ws| async move {
            json_von(&mut ws).await;
            ws.close(None).await.unwrap();
            while let Some(Ok(_)) = ws.next().await {}
        })
        .await;
        let woerter = ["Gaußsches Gesetz".to_string(), "E=mc²".to_string()];
        let (mut ohr, gehoert) = el.scribe_mit(&woerter).await.unwrap();
        ohr.sende(&[0.0; 16_000], true).await.unwrap();
        let mit = scribe_kosten_usd(1.0) * 1.2;
        assert!((ohr.kosten_usd() - mit).abs() < 1e-15);
        // Hung up, so the service ends.
        drop((ohr, gehoert));
        let (uri, _) = dienst.await.unwrap();
        assert!(
            uri.ends_with(
                "&language_code=de&keyterms=Gau%C3%9Fsches%20Gesetz&keyterms=E%3Dmc%C2%B2"
            ),
            "{uri}"
        );
    }

    #[tokio::test]
    async fn the_voice_speaks_english_with_michael_and_counts_the_characters() {
        let (el, dienst) = attrappe(|mut ws| async move {
            assert_eq!(json_von(&mut ws).await, json!({"voices": ["michael-id"]}));
            let eingabe = json_von(&mut ws).await;
            assert_eq!(eingabe["inputs"][0]["voice_id"], "michael-id");
            assert_eq!(eingabe["inputs"][0]["text"], "The flux is zero.");
            assert_eq!(json_von(&mut ws).await, json!({"close_socket": true}));
            for antwort in [
                json!({"audio": B64.encode([1u8, 2, 3, 4])}),
                json!({"audio": B64.encode([5u8, 6])}),
                json!({"is_final_audio_for_turn": true}),
                json!({"is_final": true}),
            ] {
                ws.send(Message::text(antwort.to_string())).await.unwrap();
            }
        })
        .await;
        let michael = Stimme {
            id: "michael-id".into(),
            name: STIMME_ENGLISCH.into(),
            faktor: 1.0,
        };
        let mut ton = Vec::new();
        let gesprochen = el
            .sprich("The flux is zero.", &michael, "en", &mut |b| {
                ton.extend_from_slice(b)
            })
            .await
            .unwrap();
        assert_eq!(ton, [1, 2, 3, 4, 5, 6]);
        assert_eq!(gesprochen.zeichen, 17);
        assert!(
            (gesprochen.kosten_usd - stimme_kosten_usd("The flux is zero.", 1.0)).abs() < 1e-15
        );
        let (uri, _) = dienst.await.unwrap();
        assert!(uri.contains("model_id=eleven_v4_turbo"));
        assert!(uri.contains("output_format=pcm_24000"));
        assert!(uri.contains("language_code=en"));
    }

    #[tokio::test]
    async fn a_voice_error_or_a_cut_is_no_silent_success() {
        let (el, _) = attrappe(|mut ws| async move {
            for _ in 0..3 {
                json_von(&mut ws).await;
            }
            let fehler = json!({"error": "authentication_required", "message": "no", "code": 1008});
            ws.send(Message::text(fehler.to_string())).await.unwrap();
        })
        .await;
        let helmut = Stimme {
            id: "h".into(),
            name: STIMME_DEUTSCH.into(),
            faktor: 1.0,
        };
        let e = el.sprich("Hallo", &helmut, "de", &mut |_| {}).await;
        assert!(matches!(e, Err(HttpFehler::Unberechtigt)));

        let (el, _) = attrappe(|mut ws| async move {
            for _ in 0..3 {
                json_von(&mut ws).await;
            }
            ws.close(None).await.unwrap();
            // Until the client has hung up: a socket dropped with unread data is reset, and on
            // Windows the reset throws away what the client had not read yet.
            while let Some(Ok(_)) = ws.next().await {}
        })
        .await;
        let e = el.sprich("Hallo", &helmut, "de", &mut |_| {}).await;
        assert!(matches!(e, Err(HttpFehler::Stream { .. })));
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    #[tokio::test]
    async fn the_voice_pays_from_its_own_monthly_limit() {
        let (_dir, v) = vault();
        let (el, _) = attrappe(|mut ws| async move {
            for _ in 0..3 {
                json_von(&mut ws).await;
            }
            let fertig = json!({"is_final": true}).to_string();
            ws.send(Message::text(fertig)).await.unwrap();
        })
        .await;
        let helmut = Stimme {
            id: "h".into(),
            name: STIMME_DEUTSCH.into(),
            faktor: 1.0,
        };
        let satz = "a".repeat(500);
        el.sprich_bezahlt(&v, &satz, &helmut, "de", &mut |_| {})
            .await
            .unwrap();
        let s = ki::stimme_stand(&v, ki::ANBIETER_ELEVENLABS).unwrap();
        assert!((s.ausgegeben_usd - 0.02).abs() < 1e-12);
        assert_eq!(ki::budgetstand(&v).unwrap().ausgegeben_usd, 0.0);
        // Test 11 of 0.6.5: at a limit of 0.01 $ the next sentence is refused before it is sent.
        ki::setze_grenze_stimme(&v, ki::ANBIETER_ELEVENLABS, 0.01).unwrap();
        let e = el
            .sprich_bezahlt(&v, "Hallo", &helmut, "de", &mut |_| {})
            .await;
        assert!(
            matches!(e, Err(TutorFehler::Ki(ki::KiFehler::StimmeGrenze { .. }))),
            "{e:?}"
        );
    }

    #[tokio::test]
    async fn scribe_books_each_second_once_and_says_when_the_limit_is_reached() {
        let (_dir, v) = vault();
        ki::setze_grenze_stimme(&v, ki::ANBIETER_ELEVENLABS, 0.00005).unwrap();
        let (el, _) = attrappe(|mut ws| async move {
            json_von(&mut ws).await;
        })
        .await;
        let (mut ohr, _gehoert) = el.scribe().await.unwrap();
        ohr.buche(&v).unwrap();
        ohr.sende(&[0.0; 16_000], true).await.unwrap();
        let e = ohr.buche(&v);
        assert!(
            matches!(e, Err(TutorFehler::Ki(ki::KiFehler::StimmeGrenze { .. }))),
            "{e:?}"
        );
        assert!(ohr.buche(&v).is_err());
        let s = ki::stimme_stand(&v, ki::ANBIETER_ELEVENLABS).unwrap();
        assert!((s.ausgegeben_usd - scribe_kosten_usd(1.0)).abs() < 1e-15);
        let zeilen = lern_core::log::read_all(&v.path("ausgaben"))
            .unwrap()
            .events;
        assert_eq!(zeilen.len(), 1, "a second is booked once");
    }

    #[tokio::test]
    async fn a_refused_key_at_the_handshake_is_unauthorized() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut buf = [0u8; 2048];
            let _ = crate::test_timeout("read", s.read(&mut buf)).await;
            let _ = crate::test_timeout(
                "write",
                s.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n"),
            )
            .await;
        });
        let el = ElevenLabs::neu(
            "xi-falsch",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        assert!(matches!(el.scribe().await, Err(HttpFehler::Unberechtigt)));
        assert!(!format!("{el:?}").contains("xi-falsch"));
    }

    #[test]
    fn a_file_costs_by_the_hour_and_key_terms_follow_the_rules() {
        assert!((scribe_datei_kosten_usd(5400.0, false) - 0.30).abs() < 1e-9);
        assert!((scribe_datei_kosten_usd(5400.0, true) - 0.375).abs() < 1e-9);
        let woerter: Vec<String> = ["Brennweite", " ", "a<b", "eins zwei drei vier fünf sechs"]
            .iter()
            .map(|s| s.to_string())
            .chain((0..200).map(|i| format!("w{i}")))
            .collect();
        let k = scribe_keyterms(&woerter);
        assert_eq!(k[0], "Brennweite");
        assert_eq!(k[1], "w0");
        assert_eq!(k.len(), SCRIBE_MAX_KEYTERMS);
    }

    #[tokio::test]
    async fn a_file_is_sent_whole_and_comes_back_as_timed_words() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (mut s, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut anfrage = Vec::new();
            let mut buf = [0u8; 4096];
            // Read until the closing boundary has arrived.
            while !String::from_utf8_lossy(&anfrage).trim_end().ends_with("--") {
                let n = crate::test_timeout("read", s.read(&mut buf)).await.unwrap();
                if n == 0 {
                    break;
                }
                anfrage.extend_from_slice(&buf[..n]);
            }
            let body = r#"{"text":"Hallo Welt","words":[{"text":"Hallo","start":0.5,"end":0.9,"type":"word"},{"text":" ","start":0.9,"end":1.0,"type":"spacing"},{"text":"(lacht)","start":1.0,"end":1.5,"type":"audio_event"},{"text":"Welt","start":1.6,"end":2.0,"type":"word"}]}"#;
            let antwort = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            );
            crate::test_timeout("write", s.write_all(antwort.as_bytes()))
                .await
                .unwrap();
            String::from_utf8_lossy(&anfrage).to_string()
        });
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        let woerter = el
            .scribe_datei(b"fLaC-ton".to_vec(), "01M6.flac", &["Brennweite".into()])
            .await
            .unwrap();
        assert_eq!(
            woerter.iter().map(|w| w.text.as_str()).collect::<Vec<_>>(),
            ["Hallo", " ", "Welt"]
        );
        assert_eq!(woerter[2].start, 1.6);
        let anfrage = dienst.await.unwrap();
        assert!(anfrage.starts_with("POST /v1/speech-to-text "));
        for teil in [
            "name=\"model_id\"\r\n\r\nscribe_v2\r\n",
            "name=\"keyterms\"\r\n\r\nBrennweite\r\n",
            "name=\"timestamps_granularity\"\r\n\r\nword\r\n",
            "filename=\"01M6.flac\"",
            "fLaC-ton",
        ] {
            assert!(anfrage.contains(teil), "{teil} fehlt in {anfrage}");
        }
    }

    #[tokio::test]
    async fn a_library_voice_is_found_with_its_multiplier() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (mut s, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut buf = [0u8; 4096];
            let n = crate::test_timeout("read", s.read(&mut buf)).await.unwrap();
            let body = r#"{"voices":[{"voice_id":"x","name":"Someone else","rate":1},{"voice_id":"hs-id","name":"Helmut Stieglbauer","rate":1.5}]}"#;
            let antwort = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            );
            crate::test_timeout("write", s.write_all(antwort.as_bytes()))
                .await
                .unwrap();
            String::from_utf8_lossy(&buf[..n]).to_string()
        });
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        let stimme = el.stimme_suchen(STIMME_DEUTSCH).await.unwrap();
        assert_eq!(
            stimme,
            Stimme {
                id: "hs-id".into(),
                name: STIMME_DEUTSCH.into(),
                faktor: 1.5
            }
        );
        let anfrage = dienst.await.unwrap();
        assert!(anfrage.starts_with("GET /v1/shared-voices?search=Helmut+Stieglbauer"));
        assert!(anfrage.to_ascii_lowercase().contains("xi-api-key: xi-test"));
    }

    #[tokio::test]
    async fn the_voice_strips_latex_before_sending_to_elevenlabs() {
        let (el, _dienst) = attrappe(|mut ws| async move {
            json_von(&mut ws).await;
            let eingabe = json_von(&mut ws).await;
            assert_eq!(
                eingabe["inputs"][0]["text"],
                "Hier zeigt Vektor E nach außen, und E gleich Q durch r hoch 2 gilt."
            );
            json_von(&mut ws).await;
            ws.send(Message::text(json!({"is_final": true}).to_string()))
                .await
                .unwrap();
        })
        .await;
        let helmut = Stimme {
            id: "h".into(),
            name: STIMME_DEUTSCH.into(),
            faktor: 1.0,
        };
        el.sprich(
            "Hier zeigt $\\vec E$ nach außen, und $E = \\frac{Q}{r^2}$ gilt.",
            &helmut,
            "de",
            &mut |_| {},
        )
        .await
        .unwrap();
    }

    #[test]
    fn simple_formulas_are_spoken_and_the_rest_leaves_without_the_word_formel() {
        for (roh, gesagt) in [
            ("Hier gilt $E = m c^2$.", "Hier gilt E gleich m c hoch 2."),
            (
                "Also $\\vec F = q \\cdot \\vec E$, mit $\\varepsilon_0$.",
                "Also Vektor F gleich q mal Vektor E, mit Epsilon 0.",
            ),
            (
                "Es gilt $$\\frac{Q}{4\\pi r^{2}} - a + b / 2$$ hier.",
                "Es gilt Q durch 4 Pi r hoch 2 minus a plus b durch 2 hier.",
            ),
            (
                "Wellenlänge \\[\\lambda\\] und $r$.",
                "Wellenlänge Lambda und r.",
            ),
            // What the code cannot say takes its sentence with it, not a lone „Formel“.
            (
                "Das Feld zeigt nach außen. Und $\\wp \\vec E \\, dA$ gilt. Fertig!",
                "Das Feld zeigt nach außen. Fertig!",
            ),
            ("Nur $\\wp$ hier.", ""),
            // An abbreviation is no sentence end, so no dangling „Das gilt z. B.“ is left.
            ("Das gilt z. B. für $\\wp$ hier. Gut.", "Gut."),
            ("Vgl. Abb. 3 mit $\\wp$ und bzw. so. Ja.", "Ja."),
            ("Leer $$ $$ bleibt.", "Leer bleibt."),
            // A formula at a sentence end does not glue the next sentence to it.
            (
                "Es gilt $\\wp$. Das Feld zeigt nach außen. Fertig!",
                "Das Feld zeigt nach außen. Fertig!",
            ),
            (
                "Hier gilt $E = m c^2$. Und $\\wp$ ist irrational. Ende.",
                "Hier gilt E gleich m c hoch 2. Ende.",
            ),
            (
                "Das ist Vektor $E$. Und $\\wp$ gilt. Ende.",
                "Das ist Vektor E. Ende.",
            ),
            // A number ends a sentence unless a short form stands before it.
            ("Es sind 3. Und $\\wp$ gilt. Ende.", "Es sind 3. Ende."),
        ] {
            assert_eq!(sprechtext(roh), gesagt, "{roh}");
        }
    }

    #[tokio::test]
    async fn nothing_left_to_say_is_not_sent() {
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: "http://127.0.0.1:1".into(),
            },
        )
        .unwrap();
        let stimme = Stimme {
            id: "h".into(),
            name: STIMME_DEUTSCH.into(),
            faktor: 1.0,
        };
        let gesprochen = el
            .sprich("Nur $\\wp$ hier.", &stimme, "de", &mut |_| {})
            .await
            .unwrap();
        assert_eq!(gesprochen.zeichen, 0);
        // Nothing said, nothing booked: no 0 $ line in `ausgaben/`.
        let (_dir, v) = vault();
        el.sprich_bezahlt(&v, "Nur $\\wp$ hier.", &stimme, "de", &mut |_| {})
            .await
            .unwrap();
        assert!(lern_core::log::read_all(&v.path("ausgaben"))
            .unwrap()
            .events
            .is_empty());
    }

    #[test]
    fn free_tier_payment_required_becomes_a_german_sentence() {
        let e = dienst_fehler(
            "payment_required",
            "Free users cannot use library voices via the API.",
        );
        let msg = e.to_string();
        assert!(
            msg.contains("Gratis-Tarif") && msg.contains("bezahlter Tarif"),
            "{msg}"
        );
        assert!(!msg.contains("payment_required"), "{msg}");
        let http = tarif_fehler(HttpFehler::Anfrage {
            status: 402,
            meldung: "payment_required".into(),
        });
        assert_eq!(http.to_string(), msg);
    }

    #[test]
    fn pcm16_clamps_out_of_range_and_nan_samples_cleanly() {
        let bytes = pcm16(&[-2.0, -1.0, 0.0, 1.0, 2.0, f32::NAN]);
        let werte: Vec<i16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| i16::from_le_bytes(c))
            .collect();
        assert_eq!(werte, vec![-i16::MAX, -i16::MAX, 0, i16::MAX, i16::MAX, 0]);
    }

    #[test]
    fn gehoert_aus_ignores_unknown_events_and_rejects_corrupt_json() {
        assert_eq!(
            gehoert_aus(r#"{"message_type":"session_started"}"#).unwrap(),
            None
        );
        assert!(matches!(
            gehoert_aus("{nicht-json"),
            Err(HttpFehler::Stream { .. })
        ));
    }

    async fn beantworte_stimme(
        ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>,
        audio: &[u8],
    ) {
        for _ in 0..3 {
            json_von(ws).await;
        }
        for antwort in [
            json!({"audio": B64.encode(audio)}),
            json!({"is_final": true}),
        ] {
            ws.send(Message::text(antwort.to_string())).await.unwrap();
        }
    }

    #[tokio::test]
    async fn prewarmed_sprich_reuses_socket_without_second_handshake() {
        fn assert_send_sync<T: Send + Sync + Clone>() {}
        assert_send_sync::<ElevenLabs>();

        use std::sync::atomic::{AtomicUsize, Ordering};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let verbindungen = Arc::new(AtomicUsize::new(0));
        let zaehler = Arc::clone(&verbindungen);
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            zaehler.fetch_add(1, Ordering::SeqCst);
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            crate::test_timeout("ws dialog", beantworte_stimme(&mut ws, &[7, 8, 9])).await;
        });
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        el.vorwaermen("de").await.unwrap();
        // Second warm call for the same language within TTL must not open a second connection.
        el.vorwaermen("de").await.unwrap();
        assert_eq!(verbindungen.load(Ordering::SeqCst), 1);

        let helmut = stimme("h", STIMME_DEUTSCH);
        let mut ton = Vec::new();
        el.sprich("Hallo", &helmut, "de", &mut |b| ton.extend_from_slice(b))
            .await
            .unwrap();
        dienst.await.unwrap();
        assert_eq!(ton, [7, 8, 9]);
        assert_eq!(verbindungen.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn expired_warm_socket_falls_back_to_fresh_connect() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let verbindungen = Arc::new(AtomicUsize::new(0));
        let zaehler = Arc::clone(&verbindungen);
        let dienst = tokio::spawn(async move {
            // 1st connection: warmed, then expires and is dropped by client.
            let (l1, _) = crate::test_timeout("accept 1", hoerer.accept())
                .await
                .unwrap();
            zaehler.fetch_add(1, Ordering::SeqCst);
            let _ws1 = crate::test_timeout("ws handshake 1", tokio_tungstenite::accept_async(l1))
                .await
                .unwrap();
            // 2nd connection: fresh fallback from sprich.
            let (l2, _) = crate::test_timeout("accept 2", hoerer.accept())
                .await
                .unwrap();
            zaehler.fetch_add(1, Ordering::SeqCst);
            let mut ws2 =
                crate::test_timeout("ws handshake 2", tokio_tungstenite::accept_async(l2))
                    .await
                    .unwrap();
            crate::test_timeout("ws dialog 2", beantworte_stimme(&mut ws2, &[1, 2])).await;
        });
        let mut el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        el.warm_ttl = Duration::from_millis(20);
        el.vorwaermen("de").await.unwrap();
        tokio::time::sleep(Duration::from_millis(35)).await;

        let helmut = stimme("h", STIMME_DEUTSCH);
        let mut ton = Vec::new();
        el.sprich("Hallo", &helmut, "de", &mut |b| ton.extend_from_slice(b))
            .await
            .unwrap();
        dienst.await.unwrap();
        assert_eq!(ton, [1, 2]);
        assert_eq!(verbindungen.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn closed_warm_socket_falls_back_to_fresh_connect() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let verbindungen = Arc::new(AtomicUsize::new(0));
        let zaehler = Arc::clone(&verbindungen);
        let (zu_tx, zu_rx) = tokio::sync::oneshot::channel();
        let dienst = tokio::spawn(async move {
            // 1st connection: server closes the idle warm socket right after handshake.
            let (l1, _) = crate::test_timeout("accept 1", hoerer.accept())
                .await
                .unwrap();
            zaehler.fetch_add(1, Ordering::SeqCst);
            let mut ws1 =
                crate::test_timeout("ws handshake 1", tokio_tungstenite::accept_async(l1))
                    .await
                    .unwrap();
            let _ = ws1.close(None).await;
            drop(ws1);
            let _ = zu_tx.send(());

            // 2nd connection: transparent fallback from sprich.
            let (l2, _) = crate::test_timeout("accept 2", hoerer.accept())
                .await
                .unwrap();
            zaehler.fetch_add(1, Ordering::SeqCst);
            let mut ws2 =
                crate::test_timeout("ws handshake 2", tokio_tungstenite::accept_async(l2))
                    .await
                    .unwrap();
            crate::test_timeout("ws dialog 2", beantworte_stimme(&mut ws2, &[3, 4])).await;
        });
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        el.vorwaermen("de").await.unwrap();
        zu_rx.await.unwrap();

        let helmut = stimme("h", STIMME_DEUTSCH);
        let mut ton = Vec::new();
        el.sprich("Hallo", &helmut, "de", &mut |b| ton.extend_from_slice(b))
            .await
            .unwrap();
        dienst.await.unwrap();
        assert_eq!(ton, [3, 4]);
        assert_eq!(verbindungen.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn language_switch_drops_warm_socket_and_opens_matching_language() {
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let mut uris = Vec::new();
            for i in 0..2 {
                let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                    .await
                    .unwrap();
                let mut uri = String::new();
                #[allow(clippy::result_large_err)]
                let mut ws = crate::test_timeout(
                    "ws handshake",
                    tokio_tungstenite::accept_hdr_async(leitung, |a: &Request, r: Response| {
                        uri = a.uri().to_string();
                        Ok(r)
                    }),
                )
                .await
                .unwrap();
                uris.push(uri);
                if i == 1 {
                    crate::test_timeout("ws dialog", beantworte_stimme(&mut ws, &[5, 6])).await;
                }
            }
            uris
        });
        let el = ElevenLabs::neu(
            "xi-test",
            ElevenLabsKonfig {
                basis_url: format!("http://{adresse}"),
            },
        )
        .unwrap();
        el.vorwaermen("de").await.unwrap();
        let michael = stimme("m", STIMME_ENGLISCH);
        let mut ton = Vec::new();
        el.sprich("Hello", &michael, "en", &mut |b| ton.extend_from_slice(b))
            .await
            .unwrap();
        let uris = dienst.await.unwrap();
        assert_eq!(ton, [5, 6]);
        assert!(uris[0].contains("language_code=de"), "{}", uris[0]);
        assert!(uris[1].contains("language_code=en"), "{}", uris[1]);
    }

    #[tokio::test]
    async fn scribe_sender_times_out_with_netz_error_on_hanging_peer() {
        use std::task::{Context, Poll};

        struct HaengendeSenke;
        impl Sink<Message> for HaengendeSenke {
            type Error = WsError;
            fn poll_ready(
                self: Pin<&mut Self>,
                _cx: &mut Context<'_>,
            ) -> Poll<Result<(), Self::Error>> {
                Poll::Pending
            }
            fn start_send(self: Pin<&mut Self>, _item: Message) -> Result<(), Self::Error> {
                Ok(())
            }
            fn poll_flush(
                self: Pin<&mut Self>,
                _cx: &mut Context<'_>,
            ) -> Poll<Result<(), Self::Error>> {
                Poll::Pending
            }
            fn poll_close(
                self: Pin<&mut Self>,
                _cx: &mut Context<'_>,
            ) -> Poll<Result<(), Self::Error>> {
                Poll::Ready(Ok(()))
            }
        }

        let mut sender = ScribeSender {
            senke: Box::pin(HaengendeSenke),
            samples: 0,
            gebucht: 0,
            usd_je_stunde: SCRIBE_USD_JE_STUNDE,
        };
        let err = sender
            .sende_mit_frist(&[0.0; 160], false, Duration::from_millis(30))
            .await
            .unwrap_err();
        assert!(
            matches!(err, HttpFehler::Netz(ref m) if m.contains("Zeitüberschreitung")),
            "{err:?}"
        );
    }
}
