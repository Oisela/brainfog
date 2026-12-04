//! ElevenLabs as ear and voice of the tutor (0.6.5): Scribe realtime turns speech into text,
//! Eleven v4 Turbo turns the tutor's sentences into speech. Never the brain: this kind of
//! connection is not offered where a tutor picks its model.
//!
//! Costs are counted per call here and returned; they are kept apart from the brain's budget
//! (16. 11.). No audio is stored anywhere.

use std::pin::Pin;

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
pub const STIMME_USD_JE_1000_ZEICHEN: f64 = 0.04;
/// Voice library names (14. 11.); their IDs come from [`ElevenLabs::stimme_suchen`].
pub const STIMME_DEUTSCH: &str = "Helmut Stieglbauer";
pub const STIMME_ENGLISCH: &str = "Michael C. Vincent";
const ELEVENLABS_TARIF: &str = "ElevenLabs lehnt diese Stimme im Gratis-Tarif ab. Für Stimmen aus der Bibliothek über die API ist ein bezahlter Tarif bei ElevenLabs nötig.";

pub(crate) type WsSenke = Pin<Box<dyn Sink<Message, Error = WsError> + Send>>;
pub(crate) type WsQuelle = Pin<Box<dyn Stream<Item = Result<Message, WsError>> + Send>>;

/// The voice for the language the user spoke in, as Scribe detected it (ISO 639-1 or 639-3).
/// Anything not English is German, his language.
pub fn stimme_fuer(sprache: Option<&str>) -> &'static str {
    match sprache {
        Some(s) if s.to_ascii_lowercase().starts_with("en") => STIMME_ENGLISCH,
        _ => STIMME_DEUTSCH,
    }
}

/// What `sekunden` of audio cost at Scribe.
pub fn scribe_kosten_usd(sekunden: f64) -> f64 {
    sekunden / 3600.0 * SCRIBE_USD_JE_STUNDE
}

/// What speaking `text` costs; `faktor` is the credit multiplier of a library voice. Also the
/// worst case to reserve before the call, since every character sent may be billed.
pub fn stimme_kosten_usd(text: &str, faktor: f64) -> f64 {
    text.chars().count() as f64 / 1000.0 * STIMME_USD_JE_1000_ZEICHEN * faktor
}

/// A text as the voice says it. Simple formulas are read in German words; a sentence with a
/// formula the code cannot say is left out whole, so no lone „Formel“ and no dangling „und gilt“
/// remains (29. 11.: „Gilt Formel. Das ist kein Deutsch.“). Stray commands, signs and
/// spaces are cleaned by [`lern_core::bretter::block::sprechtext`].
pub fn sprechtext(s: &str) -> String {
    let norm = s.replace("\\[", "$").replace("\\]", "$").replace("$$", "$");
    // Split while the formulas still stand as `$…$`: said in words, a formula at a sentence
    // end would look like an abbreviation and glue the next sentence to its fate.
    let mut saetze = String::new();
    let (mut satz, mut in_formel) = (String::new(), false);
    let mut z = norm.chars().peekable();
    while let Some(c) = z.next() {
        satz.push(c);
        in_formel ^= c == '$';
        let ende = z.peek().is_none()
            || (!in_formel
                && ".!?".contains(c)
                && z.peek().is_some_and(|n| n.is_whitespace())
                && !(c == '.' && abkuerzung(&satz)));
        if ende {
            if let Some(gesagt) = satz_in_worten(&satz) {
                saetze.push_str(&gesagt);
            }
            satz.clear();
        }
    }
    lern_core::bretter::block::sprechtext(&saetze)
}

/// One sentence with its formulas in words, or `None` if one of them cannot be said.
fn satz_in_worten(satz: &str) -> Option<String> {
    let mut text = String::new();
    for (i, teil) in satz.split('$').enumerate() {
        // Odd parts stand between two `$`.
        if i % 2 == 0 {
            text.push_str(teil);
        } else {
            text.push_str(&formel_in_worten(teil)?);
        }
    }
    Some(text)
}

/// Whether `satz`, ending in `.`, ends in an abbreviation („z. B.“, „bzw.“, „Abb. 3.“) rather
/// than a sentence: one letter, one of the usual short forms, or a number right after one.
fn abkuerzung(satz: &str) -> bool {
    const KURZ: [&str; 16] = [
        "abb", "bspw", "bzw", "ca", "dr", "evtl", "ggf", "gl", "inkl", "kap", "nr", "s", "sog",
        "usw", "vgl", "etc",
    ];
    let kurz = |w: &str| KURZ.contains(&w.trim_end_matches('.').to_lowercase().as_str());
    let mut woerter = satz[..satz.len() - 1].rsplit(char::is_whitespace);
    let wort = woerter.next().unwrap_or_default();
    (wort.chars().count() == 1 && wort.chars().all(char::is_alphabetic))
        || kurz(wort)
        || (!wort.is_empty()
            && wort.chars().all(|c| c.is_ascii_digit())
            && woerter.find(|w| !w.is_empty()).is_some_and(kurz))
}

/// A formula in German words, or `None` if it holds more than letters, numbers, Greek letters,
/// `= + - * /`, `\cdot`, `\times`, `\frac`, `^`, `_` and `\vec`.
fn formel_in_worten(f: &str) -> Option<String> {
    let z: Vec<char> = f.chars().collect();
    let (mut i, mut worte) = (0, Vec::new());
    while i < z.len() {
        zeichen_in_worten(&z, &mut i, &mut worte)?;
    }
    Some(worte.join(" "))
}

/// Says the one sign or `{…}` group at `z[*i]` and moves past it.
fn zeichen_in_worten(z: &[char], i: &mut usize, worte: &mut Vec<String>) -> Option<()> {
    let c = *z.get(*i)?;
    *i += 1;
    let wort = match c {
        ' ' => return Some(()),
        '{' => {
            while z.get(*i) != Some(&'}') {
                zeichen_in_worten(z, i, worte)?;
            }
            *i += 1;
            return Some(());
        }
        '_' => return zeichen_in_worten(z, i, worte),
        '^' => {
            worte.push("hoch".into());
            return zeichen_in_worten(z, i, worte);
        }
        '=' => "gleich".into(),
        '+' => "plus".into(),
        '-' => "minus".into(),
        '*' => "mal".into(),
        '/' => "durch".into(),
        '\\' => {
            let start = *i;
            while z.get(*i).is_some_and(char::is_ascii_alphabetic) {
                *i += 1;
            }
            let name: String = z[start..*i].iter().collect();
            match name.as_str() {
                // `\,` `\;` `\:` `\!` `\ ` only set space.
                "" if z.get(*i).is_some_and(|c| ",;:! ".contains(*c)) => {
                    *i += 1;
                    return Some(());
                }
                "vec" => {
                    worte.push("Vektor".into());
                    return zeichen_in_worten(z, i, worte);
                }
                "frac" => {
                    zeichen_in_worten(z, i, worte)?;
                    worte.push("durch".into());
                    return zeichen_in_worten(z, i, worte);
                }
                "cdot" | "times" => "mal".into(),
                // The Greek names live there; any other command comes back empty.
                _ => Some(lern_core::bretter::block::sprechtext(&format!("\\{name}")))
                    .filter(|g| !g.is_empty())?,
            }
        }
        c if c.is_ascii_alphabetic() => c.to_string(),
        c if c.is_ascii_digit() => {
            let mut zahl = c.to_string();
            while let Some(&d) = z.get(*i).filter(|d| d.is_ascii_digit() || **d == '.') {
                zahl.push(if d == '.' { ',' } else { d });
                *i += 1;
            }
            zahl
        }
        _ => return None,
    };
    worte.push(wort);
    Some(())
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
#[derive(Debug, Clone, PartialEq)]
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
            http: http_client()?,
            konfig,
            api_key: api_key.to_string(),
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
        let url = reqwest::Url::parse_with_params(
            &self.url("/v1/shared-voices"),
            &[("search", name), ("page_size", "10")],
        )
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
        let wert: Value = serde_json::from_str(&text).unwrap_or_default();
        let gesucht = name.to_lowercase();
        wert["voices"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|v| {
                v["name"]
                    .as_str()
                    .is_some_and(|n| n.to_lowercase().contains(&gesucht))
            })
            .and_then(|v| {
                Some(Stimme {
                    id: v["voice_id"].as_str()?.to_string(),
                    name: v["name"].as_str()?.to_string(),
                    faktor: v["rate"].as_f64().unwrap_or(1.0),
                })
            })
            .ok_or_else(|| HttpFehler::Anfrage {
                status: 404,
                meldung: format!(
                    "Die Stimme „{name}“ gibt es in der Bibliothek von ElevenLabs nicht."
                ),
            })
    }

    async fn verbinde(&self, pfad: &str) -> Result<(WsSenke, WsQuelle), HttpFehler> {
        ws_verbinde(&self.url(pfad), "xi-api-key", &self.api_key).await
    }

    /// Opens a Scribe session in German, the user's language; the detected language still comes
    /// back with each segment ([`stimme_fuer`]). Segments end only when the caller says so
    /// (`fertig` in [`ScribeSender::sende`]): when he is done is decided by the rules of the live
    /// mode, not by the server.
    pub async fn scribe(&self) -> Result<(ScribeSender, ScribeEmpfaenger), HttpFehler> {
        let pfad = format!(
            "/v1/speech-to-text/realtime?model_id={SCRIBE_MODELL}&audio_format=pcm_{SCRIBE_RATE}\
             &include_timestamps=true&include_language_detection=true&language_code=de"
        );
        let (senke, quelle) = self.verbinde(&pfad).await?;
        Ok((
            ScribeSender {
                senke,
                samples: 0,
                gebucht: 0,
            },
            ScribeEmpfaenger { quelle },
        ))
    }

    /// Speaks `text` with `stimme`; the audio goes to `ton` as it comes ([`STIMME_RATE`]).
    /// `sprache` (ISO 639-1) steers how numbers and abbreviations are read.
    // shortcut: one connection per call (one handshake per sentence); keep it open across
    // sentences if the latency is noticeable in the live mode.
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
        let pfad = format!(
            "/v1/text-to-dialogue/stream-input?model_id={STIMME_MODELL}\
             &output_format=pcm_{STIMME_RATE}&language_code={sprache}"
        );
        let (mut senke, mut quelle) = self.verbinde(&pfad).await?;
        for nachricht in [
            json!({ "voices": [stimme.id] }),
            json!({ "inputs": [{ "text": &text, "voice_id": stimme.id }] }),
            json!({ "close_socket": true }),
        ] {
            senke
                .send(Message::text(nachricht.to_string()))
                .await
                .map_err(ws_netz)?;
        }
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
                ton(&bytes);
            }
            if v["is_final"] == true {
                return Ok(Gesprochen {
                    zeichen: text.chars().count() as u64,
                    kosten_usd: stimme_kosten_usd(&text, stimme.faktor),
                });
            }
        }
        Err(HttpFehler::Stream {
            meldung: "Die Stimme brach ab, bevor der Satz zu Ende war.".into(),
            verbrauch: None,
        })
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

/// The sending half of a Scribe session; it counts the audio, which is what is billed.
pub struct ScribeSender {
    senke: WsSenke,
    samples: u64,
    /// Samples already in `ausgaben/`.
    gebucht: u64,
}

impl ScribeSender {
    /// Sends mono audio at [`SCRIBE_RATE`]; `fertig` ends the current segment.
    pub async fn sende(&mut self, pcm: &[f32], fertig: bool) -> Result<(), HttpFehler> {
        // Counted before sending: once it may have arrived, it may be billed.
        self.samples += pcm.len() as u64;
        let nachricht = json!({
            "message_type": "input_audio_chunk",
            "audio_base_64": B64.encode(pcm16(pcm)),
            "commit": fertig,
            "sample_rate": SCRIBE_RATE,
        });
        self.senke
            .send(Message::text(nachricht.to_string()))
            .await
            .map_err(ws_netz)
    }

    pub fn sekunden(&self) -> f64 {
        self.samples as f64 / SCRIBE_RATE as f64
    }

    pub fn kosten_usd(&self) -> f64 {
        scribe_kosten_usd(self.sekunden())
    }

    /// Books what was sent since the last call (once per segment), then checks the monthly limit:
    /// `KiFehler::StimmeGrenze` means the next segment has to go another way (`ki::ausweichen`).
    pub fn buche(&mut self, vault: &Vault) -> Result<(), TutorFehler> {
        let neu = self.samples - self.gebucht;
        if neu > 0 {
            let usd = scribe_kosten_usd(neu as f64 / SCRIBE_RATE as f64);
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

/// Opens a WebSocket at `url` (`http` becomes `ws`) with the key in the header `kopf`, never in
/// the URL. Shared with Gemini Live.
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
    let mut anfrage = url
        .into_client_request()
        .map_err(|e| HttpFehler::Einrichtung(e.to_string()))?;
    anfrage.headers_mut().insert(kopf, geheime_kopfzeile(key)?);
    let (ws, _) = tokio_tungstenite::connect_async(anfrage)
        .await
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
        HttpFehler::Anfrage { status, meldung }
            if *status == 402 || meldung.contains("payment_required") =>
        {
            HttpFehler::Motor(ELEVENLABS_TARIF.into())
        }
        _ => e,
    }
}

/// An error the service sent inside the connection, in the words the panel shows.
fn dienst_fehler(typ: &str, meldung: &str) -> HttpFehler {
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
            let (leitung, _) = hoerer.accept().await.unwrap();
            let mut gesehen = (String::new(), String::new());
            // The callback's error type is fixed by tungstenite.
            #[allow(clippy::result_large_err)]
            let ws = tokio_tungstenite::accept_hdr_async(leitung, |a: &Request, r: Response| {
                gesehen.0 = a.uri().to_string();
                gesehen.1 = a.headers()["xi-api-key"].to_str().unwrap().to_string();
                Ok(r)
            })
            .await
            .unwrap();
            dialog(ws).await;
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
            let (mut s, _) = hoerer.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let _ = s.read(&mut buf).await;
            let _ = s
                .write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n")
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

    #[tokio::test]
    async fn a_library_voice_is_found_with_its_multiplier() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (mut s, _) = hoerer.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).await.unwrap();
            let body = r#"{"voices":[{"voice_id":"x","name":"Someone else","rate":1},{"voice_id":"hs-id","name":"Helmut Stieglbauer","rate":1.5}]}"#;
            let antwort = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            );
            s.write_all(antwort.as_bytes()).await.unwrap();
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
                "Das Feld zeigt nach außen. Und $\\oint \\vec E \\, dA$ gilt. Fertig!",
                "Das Feld zeigt nach außen. Fertig!",
            ),
            ("Nur $\\sqrt{2}$ hier.", ""),
            // An abbreviation is no sentence end, so no dangling „Das gilt z. B.“ is left.
            ("Das gilt z. B. für $\\sqrt{2}$ hier. Gut.", "Gut."),
            ("Vgl. Abb. 3 mit $\\sqrt{2}$ und bzw. so. Ja.", "Ja."),
            ("Leer $$ $$ bleibt.", "Leer bleibt."),
            // A formula at a sentence end does not glue the next sentence to it.
            (
                "Es gilt $\\sqrt{2}$. Das Feld zeigt nach außen. Fertig!",
                "Das Feld zeigt nach außen. Fertig!",
            ),
            (
                "Hier gilt $E = m c^2$. Und $\\sqrt{2}$ ist irrational. Ende.",
                "Hier gilt E gleich m c hoch 2. Ende.",
            ),
            (
                "Das ist Vektor $E$. Und $\\sqrt{2}$ gilt. Ende.",
                "Das ist Vektor E. Ende.",
            ),
            // A number ends a sentence unless a short form stands before it.
            ("Es sind 3. Und $\\sqrt{2}$ gilt. Ende.", "Es sind 3. Ende."),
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
            .sprich("Nur $\\sqrt{2}$ hier.", &stimme, "de", &mut |_| {})
            .await
            .unwrap();
        assert_eq!(gesprochen.zeichen, 0);
        // Nothing said, nothing booked: no 0 $ line in `ausgaben/`.
        let (_dir, v) = vault();
        el.sprich_bezahlt(&v, "Nur $\\sqrt{2}$ hier.", &stimme, "de", &mut |_| {})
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
}
