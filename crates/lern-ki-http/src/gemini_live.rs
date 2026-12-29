//! Gemini Live, the cheap way to talk (0.6.5): one WebSocket hears the user, thinks with Gemini
//! and speaks. It gets the same system text and the same tools as every other way (the
//! [`Werkzeugkasten`] of the turn), so it writes on the whiteboard like the chain does.
//!
//! What it costs is booked as it is reported, apart from the brain's budget
//! (`ki::buche_stimme`). No audio is stored anywhere.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use lern_core::dialog::{Bitte, Teil, Wahl, WerkzeugAufruf, Werkzeugkasten};
use lern_core::ki;
use lern_core::skills::{self, Skill};
use lern_core::Vault;
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::Message;

use crate::elevenlabs::{pcm16, ws_netz, ws_verbinde, WsQuelle, WsSenke};
use crate::frei::{ergebnisse, gespraech};
use crate::gemini::{bitte_aus, GEMINI_URL};
use crate::{Austausch, HttpFehler, TutorFehler};

// Gemini 4 Live (3. 12.), released 2. 12. 2026 per the DeepMind model card
// (deepmind.google/models/model-cards/gemini-4-audio). The code `gemini-4-live` comes from
// developers using it (discuss.ai.google.dev, topic 208817) and BenchLM; Google's model pages
// were not reachable from the build, so the tester checks it with a real key. We send no
// `thinkingConfig`: then it keeps the turn and tool lifecycle of 3.8 Live, which our setup uses.
pub const GEMINI_LIVE_MODELL: &str = "gemini-4-live";
pub const LIVE_PFAD: &str =
    "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
/// What Gemini Live takes: mono 16 kHz (the same as `lern_sprache::audio::RATE`).
pub const LIVE_EIN_RATE: u32 = 16_000;
/// What it sends: signed 16-bit little-endian mono PCM at this rate, ready for `cpal`.
pub const LIVE_AUS_RATE: u32 = 24_000;
/// Dollars per million tokens of the native-audio model, researched on 16. 11. About 25 tokens
/// per second of sound, so a minute of talking both ways comes to the 0,02 $ of `v0.6.5.md`.
/// Provisional for Gemini 4 Live: no official price read yet (3. 12.); sound costs the same as
/// in Google's 3.1 Flash Live table (3 $ in, 12 $ out), only text there is a little dearer.
pub const LIVE_USD_EIN_TEXT: f64 = 0.5;
pub const LIVE_USD_EIN_TON: f64 = 3.0;
pub const LIVE_USD_AUS_TEXT: f64 = 2.0;
pub const LIVE_USD_AUS_TON: f64 = 12.0;

/// What `usageMetadata` costs. Thinking tokens count as text output. Only tokens reported as text get the text price; everything else
/// (sound, or no breakdown at all) the sound price, so the count never comes out too low.
pub fn live_kosten_usd(nutzung: &Value) -> f64 {
    let teil = |anzahl: &str, details: &str, text_preis: f64, ton_preis: f64| {
        let gesamt = nutzung[anzahl].as_u64().unwrap_or(0);
        let text: u64 = nutzung[details]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|d| d["modality"] == "TEXT")
            .filter_map(|d| d["tokenCount"].as_u64())
            .sum();
        let text = text.min(gesamt);
        (text as f64 * text_preis + (gesamt - text) as f64 * ton_preis) / 1_000_000.0
    };
    teil(
        "promptTokenCount",
        "promptTokensDetails",
        LIVE_USD_EIN_TEXT,
        LIVE_USD_EIN_TON,
    ) + teil(
        "responseTokenCount",
        "responseTokensDetails",
        LIVE_USD_AUS_TEXT,
        LIVE_USD_AUS_TON,
    ) + nutzung["thoughtsTokenCount"].as_u64().unwrap_or(0) as f64 * LIVE_USD_AUS_TEXT / 1_000_000.0
}

/// The prebuilt voices of Gemini Live (`voiceName`); the settings offer these and nothing else.
pub const GEMINI_STIMMEN: &[&str] = &[
    "Zephyr",
    "Puck",
    "Charon",
    "Kore",
    "Fenrir",
    "Leda",
    "Orus",
    "Aoede",
    "Callirrhoe",
    "Autonoe",
    "Enceladus",
    "Iapetus",
    "Umbriel",
    "Algieba",
    "Despina",
    "Erinome",
    "Algenib",
    "Rasalgethi",
    "Laomedeia",
    "Achernar",
    "Alnilam",
    "Schedar",
    "Gacrux",
    "Pulcherrima",
    "Achird",
    "Zubenelgenubi",
    "Vindemiatrix",
    "Sadachbia",
    "Sadaltager",
    "Sulafat",
];

#[derive(Debug, Clone, PartialEq)]
pub struct GeminiLiveKonfig {
    /// Without trailing slash; the test server replaces it.
    pub basis_url: String,
    pub modell: String,
    /// False: Google does not stop its answer when it hears speech ("Unterbrechen" off).
    pub unterbrechen: bool,
    /// One of [`GEMINI_STIMMEN`]; `None` (or a name not in the list) leaves Google's default voice.
    pub stimme: Option<String>,
}

impl Default for GeminiLiveKonfig {
    fn default() -> Self {
        GeminiLiveKonfig {
            basis_url: GEMINI_URL.into(),
            modell: GEMINI_LIVE_MODELL.into(),
            unterbrechen: true,
            stimme: None,
        }
    }
}

#[derive(Clone)]
pub struct GeminiLive {
    konfig: GeminiLiveKonfig,
    api_key: String,
}

/// Never prints the key.
impl std::fmt::Debug for GeminiLive {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiLive")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .finish()
    }
}

/// One thing Gemini Live sent.
#[derive(Debug, Clone, PartialEq)]
pub enum Live {
    /// Sound of its answer ([`LIVE_AUS_RATE`]).
    Ton(Vec<u8>),
    /// What it understood of the user, piece by piece.
    Gehoert(String),
    /// What it says, as text, piece by piece.
    Gesagt(String),
    /// Tools it wants; answer with [`LiveSender::antworte`].
    Werkzeuge(Vec<WerkzeugAufruf>),
    /// Tool calls cancelled by the server (e.g. user barge-in); never send `toolResponse` for them.
    WerkzeugeAbgebrochen(Vec<String>),
    /// the user spoke into its answer: stop playing what is left.
    Unterbrochen,
    /// Its turn is over.
    Fertig,
    /// What was just booked in `ausgaben/`.
    Kosten(f64),
    /// What the model read and wrote for this part of the turn (TE5): `promptTokenCount` and
    /// `responseTokenCount` of the usage the server sent.
    Verbrauch {
        kontext_tokens: u64,
        aus_tokens: u64,
        cache_treffer: Option<u64>,
        thinking_tokens: Option<u64>,
    },
}

/// Maximum wait for the server's `setupComplete` after sending the setup frame.
const LIVE_SETUP_TIMEOUT: Duration = Duration::from_secs(15);
/// Maximum wait for a single WebSocket send/close before treating the connection as stalled.
const LIVE_SENDE_TIMEOUT: Duration = Duration::from_secs(15);

async fn ws_sende(
    senke: &mut WsSenke,
    nachricht: Message,
    frist: Duration,
) -> Result<(), HttpFehler> {
    tokio::time::timeout(frist, senke.send(nachricht))
        .await
        .map_err(|_| HttpFehler::Netz("Zeitüberschreitung beim Senden über WebSocket.".into()))?
        .map_err(ws_netz)
}

async fn warte_setup_complete(quelle: &mut WsQuelle, frist: Duration) -> Result<(), TutorFehler> {
    tokio::time::timeout(frist, async {
        loop {
            match quelle.next().await {
                Some(Ok(m @ (Message::Text(_) | Message::Binary(_)))) => {
                    let body: Value =
                        serde_json::from_slice(&m.into_data()).map_err(|e| HttpFehler::Stream {
                            meldung: e.to_string(),
                            verbrauch: None,
                        })?;
                    if body.get("setupComplete").is_some() {
                        return Ok(());
                    }
                }
                Some(Ok(Message::Close(rahmen))) => return Err(geschlossen(rahmen.as_ref()).into()),
                Some(Ok(_)) => {}
                Some(Err(e)) => return Err(ws_netz(e).into()),
                None => return Err(geschlossen(None).into()),
            }
        }
    })
    .await
    .map_err(|_| HttpFehler::Netz("Zeitüberschreitung beim Warten auf setupComplete.".into()))?
}

impl GeminiLive {
    pub fn neu(api_key: &str, konfig: GeminiLiveKonfig) -> Self {
        GeminiLive {
            konfig,
            api_key: api_key.to_string(),
        }
    }

    /// Opens a conversation with the system text of `wahl` (as in `frei_zug`) and the tools of
    /// `kasten`, and hands it the chat so far, so a switch from the chain loses nothing. Refused
    /// when its monthly limit is used up.
    pub async fn verbinde<K: Werkzeugkasten>(
        &self,
        vault: &Vault,
        kasten: &K,
        wahl: &[Skill],
        kontext: &str,
        verlauf: &[Austausch],
    ) -> Result<(LiveSender, LiveEmpfaenger), TutorFehler> {
        self.verbinde_mit_didaktik(vault, kasten, wahl, kontext, verlauf, None)
            .await
    }

    /// Like [`Self::verbinde`], appending `didaktik`'s `# Didaktik-Regie` block at the end of
    /// `systemInstruction` (outside the `<daten art="ansicht">` view block).
    pub async fn verbinde_mit_didaktik<K: Werkzeugkasten>(
        &self,
        vault: &Vault,
        kasten: &K,
        wahl: &[Skill],
        kontext: &str,
        verlauf: &[Austausch],
        didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    ) -> Result<(LiveSender, LiveEmpfaenger), TutorFehler> {
        self.verbinde_mit_zusatz(vault, kasten, wahl, kontext, verlauf, "", didaktik)
            .await
    }

    /// Like [`Self::verbinde_mit_didaktik`], appending `system_zusatz` (e.g. G2/G3/ACE/routing
    /// blocks from `lern-agent::assembler`) outside `<daten art="ansicht">` and before
    /// `# Didaktik-Regie`.
    #[allow(clippy::too_many_arguments)]
    pub async fn verbinde_mit_zusatz<K: Werkzeugkasten>(
        &self,
        vault: &Vault,
        kasten: &K,
        wahl: &[Skill],
        kontext: &str,
        verlauf: &[Austausch],
        system_zusatz: &str,
        didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    ) -> Result<(LiveSender, LiveEmpfaenger), TutorFehler> {
        self.verbinde_mit_fristen(
            vault,
            kasten,
            wahl,
            kontext,
            verlauf,
            system_zusatz,
            didaktik,
            LIVE_SETUP_TIMEOUT,
            LIVE_SENDE_TIMEOUT,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn verbinde_mit_fristen<K: Werkzeugkasten>(
        &self,
        vault: &Vault,
        kasten: &K,
        wahl: &[Skill],
        kontext: &str,
        verlauf: &[Austausch],
        system_zusatz: &str,
        didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
        setup_frist: Duration,
        sende_frist: Duration,
    ) -> Result<(LiveSender, LiveEmpfaenger), TutorFehler> {
        ki::geraet(vault)?;
        ki::pruefe_stimme(vault, ki::ANBIETER_GEMINI_LIVE, 0.0)?;
        let mut nachrichten = gespraech(verlauf, "");
        nachrichten.pop();
        // The same translation as the Gemini brain: one list of tools, one schema.
        let nutzer = skills::gemerkt_fuer_kontext(vault, kontext);
        let mut system = skills::system_text_schichten(wahl, kontext, &nutzer)
            + &lern_core::redemenge::abschnitt_jetzt(vault);
        if !system_zusatz.is_empty() {
            system.push_str(system_zusatz);
        }
        lern_core::didaktik_policy::regie_anhaengen(&mut system, didaktik);
        let body = bitte_aus(
            &Bitte {
                system,
                nachrichten,
                werkzeuge: kasten.werkzeuge(),
                wahl: Wahl::Auto,
            },
            0,
        );
        let mut setup = json!({
            "model": format!("models/{}", self.konfig.modell),
            "generationConfig": {"responseModalities": ["AUDIO"]},
            "systemInstruction": body["systemInstruction"],
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
        });
        if let Some(werkzeuge) = body.get("tools") {
            setup["tools"] = werkzeuge.clone();
        }
        if let Some(stimme) = self
            .konfig
            .stimme
            .as_deref()
            .filter(|s| GEMINI_STIMMEN.contains(s))
        {
            setup["generationConfig"]["speechConfig"] =
                json!({"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": stimme}}});
        }
        if !self.konfig.unterbrechen {
            setup["realtimeInputConfig"] = json!({"activityHandling": "NO_INTERRUPTION"});
        }
        let url = format!("{}{LIVE_PFAD}", self.konfig.basis_url.trim_end_matches('/'));
        let (mut senke, mut quelle) = ws_verbinde(&url, "x-goog-api-key", &self.api_key).await?;
        ws_sende(
            &mut senke,
            Message::text(json!({ "setup": setup }).to_string()),
            sende_frist,
        )
        .await?;
        warte_setup_complete(&mut quelle, setup_frist).await?;
        let inhalte = &body["contents"];
        if inhalte.as_array().is_some_and(|a| !a.is_empty()) {
            let verlauf = json!({"clientContent": {"turns": inhalte, "turnComplete": false}});
            ws_sende(&mut senke, Message::text(verlauf.to_string()), sende_frist).await?;
        }
        let abgebrochen = Arc::new(Mutex::new(HashSet::new()));
        Ok((
            LiveSender {
                senke,
                answered: HashMap::new(),
                abgebrochen: Arc::clone(&abgebrochen),
                sende_frist,
            },
            LiveEmpfaenger {
                quelle,
                vault: vault.clone(),
                modell: self.konfig.modell.clone(),
                wartend: VecDeque::new(),
                abgebrochen,
            },
        ))
    }
}

/// The sending half of a Gemini Live conversation.
pub struct LiveSender {
    answered: HashMap<String, Value>,
    abgebrochen: Arc<Mutex<HashSet<String>>>,
    senke: WsSenke,
    sende_frist: Duration,
}

impl LiveSender {
    async fn sende(&mut self, nachricht: Value) -> Result<(), HttpFehler> {
        ws_sende(
            &mut self.senke,
            Message::text(nachricht.to_string()),
            self.sende_frist,
        )
        .await
    }

    /// Mono sound at [`LIVE_EIN_RATE`]; Gemini Live decides itself when the user is done.
    pub async fn sende_ton(&mut self, pcm: &[f32]) -> Result<(), HttpFehler> {
        let ton = B64.encode(pcm16(pcm));
        let mime = format!("audio/pcm;rate={LIVE_EIN_RATE}");
        self.sende(json!({"realtimeInput": {"audio": {"data": ton, "mimeType": mime}}}))
            .await
    }

    /// A typed question in the middle of talking.
    pub async fn sende_text(&mut self, text: &str) -> Result<(), HttpFehler> {
        self.sende(json!({"realtimeInput": {"text": text}})).await
    }

    /// One JPEG frame for Gemini Live (`realtimeInput.video`), e.g. from camera or live view.
    pub async fn sende_bild(&mut self, jpeg_bytes: &[u8]) -> Result<(), HttpFehler> {
        self.sende(bild_nachricht(jpeg_bytes)).await
    }

    /// Marks tool call IDs cancelled by `toolCallCancellation` so no `toolResponse` is sent for them.
    pub fn verwerfe(&mut self, ids: &[String]) {
        let mut g = self.abgebrochen.lock().unwrap_or_else(|e| e.into_inner());
        for id in ids {
            if !id.is_empty() {
                g.insert(id.clone());
                self.answered.remove(id);
            }
        }
    }

    fn ist_abgebrochen(&self, id: &str) -> bool {
        !id.is_empty()
            && self
                .abgebrochen
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .contains(id)
    }

    /// Runs the tools through `kasten`, the same tools and limits as on every other way, and
    /// hands the results back.
    pub async fn antworte<K: Werkzeugkasten>(
        &mut self,
        kasten: &mut K,
        aufrufe: &[WerkzeugAufruf],
    ) -> Result<(), HttpFehler> {
        let mut antworten = Vec::new();
        for a in aufrufe {
            if self.ist_abgebrochen(&a.id) {
                continue;
            }
            if let Some(response) = self.answered.get(&a.id) {
                antworten.push(response.clone());
                continue;
            }
            let teil = ergebnisse(kasten, std::slice::from_ref(a)).pop().unwrap();
            let Teil::Ergebnis { text, fehler, .. } = teil else {
                unreachable!("ergebnisse gives only results");
            };
            let schluessel = if fehler { "error" } else { "output" };
            let response = json!({"id": a.id, "name": a.name, "response": {schluessel: text}});
            if !a.id.is_empty() {
                self.answered.insert(a.id.clone(), response.clone());
            }
            antworten.push(response);
        }
        if antworten.is_empty() {
            return Ok(());
        }
        self.sende(json!({"toolResponse": {"functionResponses": antworten}}))
            .await
    }

    /// Like [`Self::antworte`], but runs uncached tool calls on Tokio's blocking pool so blocking
    /// Vault/SQLite/filesystem I/O never stalls the async runtime.
    pub async fn antworte_blockierend<K: Werkzeugkasten + Send + 'static>(
        &mut self,
        mut kasten: K,
        aufrufe: &[WerkzeugAufruf],
    ) -> Result<K, HttpFehler> {
        let aktiv: Vec<&WerkzeugAufruf> = aufrufe
            .iter()
            .filter(|a| !self.ist_abgebrochen(&a.id))
            .collect();
        if aktiv.is_empty() {
            return Ok(kasten);
        }
        let mut offen = Vec::new();
        let mut geplant = HashSet::new();
        for a in &aktiv {
            if self.answered.contains_key(&a.id) {
                continue;
            }
            if !a.id.is_empty() && !geplant.insert(a.id.clone()) {
                continue;
            }
            offen.push((*a).clone());
        }
        let mut neu = VecDeque::new();
        if !offen.is_empty() {
            let auftraege = offen.clone();
            let (zurueck, teile) = tokio::task::spawn_blocking(move || {
                let teile = ergebnisse(&mut kasten, &auftraege);
                (kasten, teile)
            })
            .await
            .map_err(|e| HttpFehler::Netz(e.to_string()))?;
            kasten = zurueck;
            neu.extend(teile);
        }
        let mut ohne_id = VecDeque::new();
        for (a, teil) in offen.into_iter().zip(neu) {
            let Teil::Ergebnis { text, fehler, .. } = teil else {
                unreachable!("ergebnisse gives only results");
            };
            let schluessel = if fehler { "error" } else { "output" };
            let response = json!({"id": a.id, "name": a.name, "response": {schluessel: text}});
            if a.id.is_empty() {
                ohne_id.push_back(response);
            } else if !self.ist_abgebrochen(&a.id) {
                self.answered.insert(a.id, response);
            }
        }
        let antworten: Vec<Value> = aktiv
            .iter()
            .filter(|a| !self.ist_abgebrochen(&a.id))
            .filter_map(|a| {
                if a.id.is_empty() {
                    ohne_id.pop_front()
                } else {
                    self.answered.get(&a.id).cloned()
                }
            })
            .collect();
        if antworten.is_empty() {
            return Ok(kasten);
        }
        self.sende(json!({"toolResponse": {"functionResponses": antworten}}))
            .await?;
        Ok(kasten)
    }

    pub async fn schliesse(mut self) -> Result<(), HttpFehler> {
        tokio::time::timeout(self.sende_frist, self.senke.close())
            .await
            .map_err(|_| {
                HttpFehler::Netz("Zeitüberschreitung beim Schließen des WebSockets.".into())
            })?
            .map_err(ws_netz)
    }
}

/// JSON payload for [`LiveSender::sende_bild`]: base64 JPEG in `realtimeInput.video`.
fn bild_nachricht(jpeg_bytes: &[u8]) -> Value {
    json!({
        "realtimeInput": {
            "video": {
                "data": B64.encode(jpeg_bytes),
                "mimeType": "image/jpeg",
            }
        }
    })
}

/// The receiving half; books the costs as they come.
pub struct LiveEmpfaenger {
    quelle: WsQuelle,
    vault: Vault,
    modell: String,
    wartend: VecDeque<Live>,
    abgebrochen: Arc<Mutex<HashSet<String>>>,
}

impl LiveEmpfaenger {
    /// The next thing Gemini Live sent; `None` once the conversation is closed.
    pub async fn naechstes(&mut self) -> Result<Option<Live>, TutorFehler> {
        loop {
            if let Some(l) = self.wartend.pop_front() {
                if let Live::Kosten(usd) = l {
                    ki::buche_stimme(
                        &self.vault,
                        ki::ANBIETER_GEMINI_LIVE,
                        "live",
                        &self.modell,
                        usd,
                    )?;
                    // The lock has to hold mid-conversation too (limit lowered while talking).
                    ki::pruefe_stimme(&self.vault, ki::ANBIETER_GEMINI_LIVE, 0.0)?;
                }
                return Ok(Some(l));
            }
            match self.quelle.next().await {
                Some(Ok(m @ (Message::Text(_) | Message::Binary(_)))) => {
                    let teile = live_aus(m.to_text().map_err(ws_netz)?)?;
                    for teil in &teile {
                        if let Live::WerkzeugeAbgebrochen(ids) = teil {
                            let mut g = self.abgebrochen.lock().unwrap_or_else(|e| e.into_inner());
                            g.extend(ids.iter().filter(|id| !id.is_empty()).cloned());
                        }
                    }
                    self.wartend.extend(teile);
                }
                Some(Ok(Message::Close(Some(r)))) if r.code != CloseCode::Normal => {
                    return Err(geschlossen(Some(&r)).into())
                }
                Some(Ok(Message::Close(_))) | None => return Ok(None),
                Some(Ok(_)) => {}
                Some(Err(e)) => return Err(ws_netz(e).into()),
            }
        }
    }
}

/// One message of Gemini Live, in the order it means things.
pub fn live_aus(roh: &str) -> Result<Vec<Live>, HttpFehler> {
    let v: Value = serde_json::from_str(roh).map_err(|e| HttpFehler::Stream {
        meldung: e.to_string(),
        verbrauch: None,
    })?;
    let mut aus = Vec::new();
    let inhalt = &v["serverContent"];
    if let Some(t) = inhalt["inputTranscription"]["text"].as_str() {
        aus.push(Live::Gehoert(t.to_string()));
    }
    for teil in inhalt["modelTurn"]["parts"]
        .as_array()
        .into_iter()
        .flatten()
    {
        if let Some(daten) = teil["inlineData"]["data"].as_str() {
            let ton = B64.decode(daten).map_err(|e| HttpFehler::Stream {
                meldung: e.to_string(),
                verbrauch: None,
            })?;
            aus.push(Live::Ton(ton));
        }
    }
    if let Some(t) = inhalt["outputTranscription"]["text"].as_str() {
        aus.push(Live::Gesagt(t.to_string()));
    }
    if inhalt["interrupted"] == true {
        aus.push(Live::Unterbrochen);
    }
    if let Some(ids) = v["toolCallCancellation"]["ids"].as_array() {
        let ids: Vec<String> = ids
            .iter()
            .filter_map(Value::as_str)
            .filter(|id| !id.is_empty())
            .map(str::to_string)
            .collect();
        if !ids.is_empty() {
            aus.push(Live::WerkzeugeAbgebrochen(ids));
        }
    }
    if let Some(aufrufe) = v["toolCall"]["functionCalls"]
        .as_array()
        .filter(|a| !a.is_empty())
    {
        aus.push(Live::Werkzeuge(
            aufrufe
                .iter()
                .map(|a| {
                    let mut eingabe = a.get("args").cloned().unwrap_or_else(|| json!({}));
                    entdoppeln_wert(&mut eingabe);
                    WerkzeugAufruf {
                        id: a["id"].as_str().unwrap_or_default().to_string(),
                        name: a["name"].as_str().unwrap_or_default().to_string(),
                        eingabe,
                    }
                })
                .collect(),
        ));
    }
    if v["usageMetadata"].is_object() {
        aus.push(Live::Kosten(live_kosten_usd(&v["usageMetadata"])));
        // After the costs: a limit lowered mid-conversation stops there, before anything else.
        aus.push(Live::Verbrauch {
            kontext_tokens: v["usageMetadata"]["promptTokenCount"].as_u64().unwrap_or(0),
            aus_tokens: v["usageMetadata"]["responseTokenCount"]
                .as_u64()
                .unwrap_or(0),
            cache_treffer: v["usageMetadata"]["cachedContentTokenCount"].as_u64(),
            thinking_tokens: v["usageMetadata"]["thoughtsTokenCount"].as_u64(),
        });
    }
    if inhalt["turnComplete"] == true {
        aus.push(Live::Fertig);
    }
    Ok(aus)
}

/// Gemini Live sometimes double-escapes backslashes in tool arguments (`h \\cdot f` instead of
/// `h \cdot f`), which KaTeX renders as a line break. Collapse an exact pair `\\` before a LaTeX
/// command letter or spacing/brace sign while keeping real line breaks (`\\ `, `\\[4pt]`,
/// `\\\frac`) intact.
fn entdoppeln_wert(v: &mut Value) {
    match v {
        Value::String(s) => {
            if s.contains("\\\\") {
                *s = entdoppeln_text(s);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(entdoppeln_wert),
        Value::Object(map) => map.values_mut().for_each(entdoppeln_wert),
        _ => {}
    }
}

fn entdoppeln_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            let start = i;
            while i < bytes.len() && bytes[i] == b'\\' {
                i += 1;
            }
            let count = i - start;
            let next = bytes.get(i).copied();
            if count == 2
                && next.is_some_and(|b| {
                    b.is_ascii_alphabetic() || matches!(b, b',' | b';' | b':' | b'!' | b'{' | b'}')
                })
            {
                out.push('\\');
            } else {
                out.push_str(&s[start..i]);
            }
        } else {
            let ch = s[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// Gemini Live reports errors by closing the connection with a code and a reason.
fn geschlossen(
    rahmen: Option<&tokio_tungstenite::tungstenite::protocol::CloseFrame>,
) -> HttpFehler {
    let grund = rahmen.map(|r| r.reason.to_string()).unwrap_or_default();
    match rahmen.map(|r| r.code) {
        Some(CloseCode::Policy) if grund.to_lowercase().contains("key") => HttpFehler::Unberechtigt,
        _ => HttpFehler::Api {
            typ: "gemini_live".into(),
            meldung: if grund.is_empty() {
                "Gemini Live hat die Verbindung beendet.".into()
            } else {
                grund
            },
            verbrauch: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{DateTime, FixedOffset};
    use lern_core::skills::FREI;
    use lern_mcp::tutor::TutorKasten;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-16T12:00:00+01:00").unwrap()
    }

    #[test]
    fn a_minute_of_talking_costs_about_two_cents() {
        // 25 tokens per second of sound, a minute in and a minute out.
        let minute = json!({
            "promptTokenCount": 1500,
            "promptTokensDetails": [{"modality": "AUDIO", "tokenCount": 1500}],
            "responseTokenCount": 1500,
            "responseTokensDetails": [{"modality": "AUDIO", "tokenCount": 1500}],
        });
        let usd = live_kosten_usd(&minute);
        assert!((usd - 0.0225).abs() < 1e-12, "{usd}");
        // Text is cheaper; without a breakdown everything counts as sound.
        let text = json!({"promptTokenCount": 1000, "promptTokensDetails": [
            {"modality": "TEXT", "tokenCount": 1000}]});
        assert!((live_kosten_usd(&text) - 0.0005).abs() < 1e-12);
        let ohne = json!({"promptTokenCount": 1000});
        assert!((live_kosten_usd(&ohne) - 0.003).abs() < 1e-12);
        // Gemini 4 Live thinks a little even without `thinkingConfig`; billed as text output.
        let gedacht = json!({"thoughtsTokenCount": 1000});
        assert!((live_kosten_usd(&gedacht) - 0.002).abs() < 1e-12);
    }

    #[test]
    fn live_messages_become_sound_text_tools_and_costs() {
        let roh = json!({
            "serverContent": {
                "modelTurn": {"parts": [{"inlineData": {"mimeType": "audio/pcm;rate=24000",
                                                         "data": B64.encode([1u8, 2])}}]},
                "outputTranscription": {"text": "Der Fluss"},
                "turnComplete": true,
            },
            "usageMetadata": {"promptTokenCount": 0, "responseTokenCount": 0},
        });
        assert_eq!(
            live_aus(&roh.to_string()).unwrap(),
            [
                Live::Ton(vec![1, 2]),
                Live::Gesagt("Der Fluss".into()),
                Live::Kosten(0.0),
                Live::Verbrauch {
                    kontext_tokens: 0,
                    aus_tokens: 0,
                    cache_treffer: None,
                    thinking_tokens: None,
                },
                Live::Fertig
            ]
        );
        let werkzeug = json!({"toolCall": {"functionCalls": [
            {"id": "f1", "name": "brett_lesen", "args": {"brett": "x"}}]}});
        assert_eq!(
            live_aus(&werkzeug.to_string()).unwrap(),
            [Live::Werkzeuge(vec![WerkzeugAufruf {
                id: "f1".into(),
                name: "brett_lesen".into(),
                eingabe: json!({"brett": "x"}),
            }])]
        );
        let rein = json!({"serverContent": {"interrupted": true,
                                            "inputTranscription": {"text": "Moment"}}});
        assert_eq!(
            live_aus(&rein.to_string()).unwrap(),
            [Live::Gehoert("Moment".into()), Live::Unterbrochen]
        );
        assert!(live_aus(r#"{"setupComplete":{}}"#).unwrap().is_empty());
    }

    #[test]
    fn tool_args_collapse_double_escaped_latex_without_breaking_line_breaks() {
        let doppelt = r#"{"toolCall":{"functionCalls":[{"id":"f1","name":"brett_lege","args":{"latex":"h \\\\cdot f","zeilen":[{"rechts":"$\\\\dfrac{Q}{4\\\\pi\\\\varepsilon_0}\\\\,\\\\mathrm{N}$","menge":"$\\\\{1,2\\\\}$","umbruch":"a \\\\ b \\\\[4pt] c \\\\\\frac{1}{2} \\\\","umlaut":"Äpfel \\\\cdot Öle"}]}}]}}"#;
        let Live::Werkzeuge(aufrufe) = &live_aus(doppelt).unwrap()[0] else {
            panic!("expected tool calls");
        };
        assert_eq!(aufrufe[0].eingabe["latex"], r"h \cdot f");
        let zeile = &aufrufe[0].eingabe["zeilen"][0];
        assert_eq!(
            zeile["rechts"],
            r"$\dfrac{Q}{4\pi\varepsilon_0}\,\mathrm{N}$"
        );
        assert_eq!(zeile["menge"], r"$\{1,2\}$");
        assert_eq!(zeile["umbruch"], r"a \\ b \\[4pt] c \\\frac{1}{2} \\");
        assert_eq!(zeile["umlaut"], r"Äpfel \cdot Öle");

        // Normal single-escaped JSON wire text stays single-escaped.
        let einfach = r#"{"toolCall":{"functionCalls":[{"id":"f2","name":"brett_lege","args":{"latex":"h \\cdot f"}}]}}"#;
        let Live::Werkzeuge(aufrufe) = &live_aus(einfach).unwrap()[0] else {
            panic!("expected tool calls");
        };
        assert_eq!(aufrufe[0].eingabe["latex"], r"h \cdot f");
    }

    #[tokio::test]
    async fn fake_stream_delivers_latex_tool_args_with_single_backslashes() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            json_von(&mut ws).await;
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            // Wire JSON with double-escaped backslashes (what Gemini Live sends) and normal JSON.
            let msg = r#"{"toolCall":{"functionCalls":[{"id":"f1","name":"formel","args":{"latex":"h \\\\cdot f"}},{"id":"f2","name":"formel","args":{"latex":"h \\cdot f"}}]}}"#;
            ws.send(Message::text(msg)).await.unwrap();
            let antwort = json_von(&mut ws).await;
            ws.close(None).await.unwrap();
            antwort
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let (mut sender, mut empfaenger) =
            live.verbinde(&v, &kasten, &wahl, "", &[]).await.unwrap();
        let Some(Live::Werkzeuge(aufrufe)) = empfaenger.naechstes().await.unwrap() else {
            panic!("expected tool calls");
        };
        struct Sammler(Vec<String>);
        impl Werkzeugkasten for Sammler {
            fn werkzeuge(&self) -> Vec<lern_core::dialog::WerkzeugDef> {
                Vec::new()
            }
            fn ausfuehren(&mut self, a: &WerkzeugAufruf) -> lern_core::dialog::Ergebnis {
                self.0
                    .push(a.eingabe["latex"].as_str().unwrap_or_default().to_string());
                lern_core::dialog::Ergebnis::gut("ok")
            }
        }
        let mut sammler = Sammler(Vec::new());
        sender.antworte(&mut sammler, &aufrufe).await.unwrap();
        assert_eq!(sammler.0, [r"h \cdot f", r"h \cdot f"]);
        let _ = dienst.await.unwrap();
    }

    #[tokio::test]
    async fn verbinde_mit_didaktik_appends_regie_outside_ansicht_datenblock() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(skills::FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
        let mut d = lern_core::didaktik_policy::DidaktikState::neu(
            "Optik",
            &lern_core::didaktik_policy::LernProfil::default(),
        );
        d.schritt(&lern_core::didaktik_policy::ZugEreignis::default());

        let horcher = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = horcher.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("ws accept", horcher.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let setup = json_von(&mut ws).await;
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            ws.close(None).await.unwrap();
            setup
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let (_sender, _empfaenger) = live
            .verbinde_mit_zusatz(
                &v,
                &kasten,
                &wahl,
                "Offenes Brett: Optik",
                &[],
                "\n\n# A/B-Wahlen\n<daten art=\"ab_wahlen\">\n- G2 optik: Variante A\n</daten>",
                Some(&d),
            )
            .await
            .unwrap();
        let setup = dienst.await.unwrap();
        let sys = setup["setup"]["systemInstruction"]["parts"][0]["text"]
            .as_str()
            .unwrap();
        let ab_pos = sys
            .find("# A/B-Wahlen")
            .expect("# A/B-Wahlen missing in Gemini Live systemInstruction");
        let regie_pos = sys
            .find(lern_core::didaktik_policy::REGIE_KOPF)
            .expect("REGIE_KOPF missing in Gemini Live systemInstruction");
        let ansicht_ende = sys
            .find("</daten>")
            .expect("</daten> missing for ansicht block");
        assert!(
            ab_pos > ansicht_ende && regie_pos > ab_pos,
            "system_zusatz must sit after ansicht and before REGIE_KOPF: {sys}"
        );
        assert_eq!(
            sys.matches(lern_core::didaktik_policy::REGIE_KOPF).count(),
            1
        );
    }

    async fn json_von(ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>) -> Value {
        loop {
            if let Message::Text(t) = crate::test_timeout("ws next", ws.next())
                .await
                .unwrap()
                .unwrap()
            {
                return serde_json::from_str(t.as_str()).unwrap();
            }
        }
    }

    #[tokio::test]
    async fn gemini_live_uses_the_tutors_tools_and_books_its_costs_apart() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let mut kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
        let namen: Vec<String> = kasten.werkzeuge().into_iter().map(|w| w.name).collect();
        let soll = kasten.werkzeuge();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut gesehen = (String::new(), String::new());
            #[allow(clippy::result_large_err)]
            let mut ws = crate::test_timeout(
                "ws handshake",
                tokio_tungstenite::accept_hdr_async(leitung, |a: &Request, r: Response| {
                    gesehen.0 = a.uri().to_string();
                    gesehen.1 = a.headers()["x-goog-api-key"].to_str().unwrap().into();
                    Ok(r)
                }),
            )
            .await
            .unwrap();
            let setup = json_von(&mut ws).await["setup"].clone();
            ws.send(Message::binary(br#"{"setupComplete":{}}"#.as_slice()))
                .await
                .unwrap();
            let verlauf = json_von(&mut ws).await;
            let ton = json_von(&mut ws).await;
            let werkzeug = json!({"toolCall": {"functionCalls": [
                {"id": "f1", "name": "wo_bin_ich", "args": {}}]}});
            ws.send(Message::text(werkzeug.to_string())).await.unwrap();
            let antwort = json_von(&mut ws).await;
            ws.send(Message::binary(werkzeug.to_string().into_bytes()))
                .await
                .unwrap();
            assert_eq!(json_von(&mut ws).await, antwort);
            let ende = json!({
                "serverContent": {"outputTranscription": {"text": "Hallo"}, "turnComplete": true},
                "usageMetadata": {"promptTokenCount": 1500, "responseTokenCount": 1500},
            });
            ws.send(Message::text(ende.to_string())).await.unwrap();
            ws.close(None).await.unwrap();
            (gesehen, setup, verlauf, ton, antwort)
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let verlauf = [Austausch {
            frage: "Was ist Fluss?".into(),
            antwort: "Wie viel durch eine Fläche geht.".into(),
        }];
        let (mut sender, mut empfaenger) = live
            .verbinde(&v, &kasten, &wahl, "", &verlauf)
            .await
            .unwrap();
        sender.sende_ton(&[0.5; 160]).await.unwrap();
        let Some(Live::Werkzeuge(aufrufe)) = empfaenger.naechstes().await.unwrap() else {
            panic!("kein Werkzeug");
        };
        sender.antworte(&mut kasten, &aufrufe).await.unwrap();
        let Some(Live::Werkzeuge(wiederholt)) = empfaenger.naechstes().await.unwrap() else {
            panic!("kein Werkzeug");
        };
        struct AlreadyCalled;
        impl Werkzeugkasten for AlreadyCalled {
            fn werkzeuge(&self) -> Vec<lern_core::dialog::WerkzeugDef> {
                unreachable!()
            }
            fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> lern_core::dialog::Ergebnis {
                panic!("duplicate tool execution")
            }
        }
        sender
            .antworte(&mut AlreadyCalled, &wiederholt)
            .await
            .unwrap();
        let mut bekam = Vec::new();
        while let Some(l) = empfaenger.naechstes().await.unwrap() {
            bekam.push(l);
        }
        assert_eq!(
            bekam,
            [
                Live::Gesagt("Hallo".into()),
                Live::Kosten(0.0225),
                Live::Verbrauch {
                    kontext_tokens: 1500,
                    aus_tokens: 1500,
                    cache_treffer: None,
                    thinking_tokens: None,
                },
                Live::Fertig
            ]
        );

        let ((uri, key), setup, verlauf, ton, antwort) = dienst.await.unwrap();
        assert_eq!(uri, LIVE_PFAD);
        assert_eq!(
            key, "g-test",
            "the key goes in the header, never in the URL"
        );
        assert_eq!(setup["model"], "models/live-test");
        assert!(
            setup.get("realtimeInputConfig").is_none(),
            "Google's default: interrupting on"
        );
        assert_eq!(
            setup["generationConfig"]["responseModalities"],
            json!(["AUDIO"])
        );
        let angeboten: Vec<String> = setup["tools"][0]["functionDeclarations"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(angeboten, namen, "the same tools as on every other way");
        assert!(namen.iter().any(|n| n == "brett_block"));
        // Same call, same board on every way (#1332): Gemini Live gets the system text and each
        // tool description and schema whole, as the chain does, nothing cut.
        let erklaerungen = setup["tools"][0]["functionDeclarations"]
            .as_array()
            .unwrap();
        for (d, w) in erklaerungen.iter().zip(&soll) {
            assert_eq!(d["description"], json!(w.beschreibung), "{}", w.name);
            assert_eq!(d["parametersJsonSchema"], w.schema, "{}", w.name);
        }
        // The tutor's text, then how much to talk (RM1; its joke line is cast per turn).
        let system = setup["systemInstruction"]["parts"][0]["text"]
            .as_str()
            .unwrap();
        let (vorn, redemenge) = system.split_once("\n\n# Redemenge\n\n").unwrap();
        assert_eq!(
            vorn,
            skills::system_text_mit(&wahl, "", &skills::gemerkt(&v))
        );
        assert!(redemenge.contains("Bei Aktionen"), "{redemenge}");
        assert!(setup["systemInstruction"]["parts"][0]["text"]
            .as_str()
            .unwrap()
            .contains("brett_block"));
        assert!(
            system.contains("Füllfloskeln") && system.contains("Ja, stimmt"),
            "live tutor systemInstruction must include anti-filler rule"
        );
        assert_eq!(verlauf["clientContent"]["turnComplete"], false);
        assert_eq!(
            verlauf["clientContent"]["turns"][0]["parts"][0]["text"],
            "Was ist Fluss?"
        );
        assert_eq!(
            ton["realtimeInput"]["audio"]["mimeType"],
            "audio/pcm;rate=16000"
        );
        let r = &antwort["toolResponse"]["functionResponses"][0];
        assert_eq!(
            (r["id"].as_str(), r["name"].as_str()),
            (Some("f1"), Some("wo_bin_ich"))
        );
        assert!(r["response"].is_object());

        let s = ki::stimme_stand(&v, ki::ANBIETER_GEMINI_LIVE).unwrap();
        assert!((s.ausgegeben_usd - 0.0225).abs() < 1e-12);
        assert_eq!(ki::budgetstand(&v).unwrap().ausgegeben_usd, 0.0);
    }

    #[tokio::test]
    async fn a_limit_lowered_mid_conversation_stops_it_at_the_next_costs() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let setup = json_von(&mut ws).await["setup"].clone();
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            let kosten = json!({"usageMetadata": {"promptTokenCount": 1500}});
            ws.send(Message::text(kosten.to_string())).await.unwrap();
            (ws, setup)
        });
        let live = GeminiLive::neu(
            "g",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "x".into(),
                unterbrechen: false,
                ..Default::default()
            },
        );
        let (_sender, mut empfaenger) = live.verbinde(&v, &kasten, &wahl, "", &[]).await.unwrap();
        ki::setze_grenze_stimme(&v, ki::ANBIETER_GEMINI_LIVE, 0.0).unwrap();
        let e = empfaenger.naechstes().await;
        assert!(
            matches!(e, Err(TutorFehler::Ki(ki::KiFehler::StimmeGrenze { .. }))),
            "{e:?}"
        );
        // What was spoken is booked all the same.
        let s = ki::stimme_stand(&v, ki::ANBIETER_GEMINI_LIVE).unwrap();
        assert!(s.ausgegeben_usd > 0.0);
        let (ws, setup) = dienst.await.unwrap();
        drop(ws);
        // "Unterbrechen" off: Google must not stop itself on what it hears (its own echo).
        assert_eq!(
            setup["realtimeInputConfig"]["activityHandling"],
            "NO_INTERRUPTION"
        );
    }

    /// The `setup` Gemini Live gets when the settings chose `stimme`.
    async fn setup_mit_stimme(stimme: Option<&str>) -> Value {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let setup = json_von(&mut ws).await["setup"].clone();
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            setup
        });
        let live = GeminiLive::neu(
            "g",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "x".into(),
                stimme: stimme.map(String::from),
                ..Default::default()
            },
        );
        live.verbinde(&v, &kasten, &wahl, "", &[]).await.unwrap();
        dienst.await.unwrap()
    }

    #[tokio::test]
    async fn the_chosen_voice_goes_to_gemini_and_a_stranger_does_not() {
        let setup = setup_mit_stimme(Some("Kore")).await;
        assert_eq!(
            setup["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]
                ["voiceName"],
            "Kore"
        );
        // The audio stays on: the voice is added to what was there.
        assert_eq!(
            setup["generationConfig"]["responseModalities"],
            json!(["AUDIO"])
        );
        // No choice, or a name Google does not know: its default voice.
        for stimme in [None, Some("Nobody")] {
            let setup = setup_mit_stimme(stimme).await;
            assert!(setup["generationConfig"].get("speechConfig").is_none());
        }
    }

    #[tokio::test]
    async fn a_used_up_limit_opens_no_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        ki::setze_grenze_stimme(&v, ki::ANBIETER_GEMINI_LIVE, 0.0).unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
        // Nothing listens there: the lock has to hold before any connection.
        let live = GeminiLive::neu(
            "g",
            GeminiLiveKonfig {
                basis_url: "http://127.0.0.1:9".into(),
                modell: "x".into(),
                ..Default::default()
            },
        );
        let Err(e) = live.verbinde(&v, &kasten, &wahl, "", &[]).await else {
            panic!("connected over the limit");
        };
        assert!(
            matches!(e, TutorFehler::Ki(ki::KiFehler::StimmeGrenze { .. })),
            "{e}"
        );
        assert!(!format!("{live:?}").contains("\"g\""));
    }

    #[test]
    fn sende_bild_payload_uses_realtime_input_video_jpeg_base64() {
        let jpeg = [0xFFu8, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        let payload = bild_nachricht(&jpeg);
        assert_eq!(
            payload,
            json!({
                "realtimeInput": {
                    "video": {
                        "data": B64.encode(jpeg),
                        "mimeType": "image/jpeg",
                    }
                }
            })
        );
    }

    #[tokio::test]
    async fn live_sender_sends_jpeg_frame_over_websocket() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            json_von(&mut ws).await;
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            let bild = json_von(&mut ws).await;
            ws.close(None).await.unwrap();
            bild
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let (mut sender, _empfaenger) = live.verbinde(&v, &kasten, &wahl, "", &[]).await.unwrap();
        let jpeg = [0xFFu8, 0xD8, 0xFF, 0xD9];
        sender.sende_bild(&jpeg).await.unwrap();
        let empfangen = dienst.await.unwrap();
        assert_eq!(
            empfangen["realtimeInput"]["video"]["mimeType"],
            "image/jpeg"
        );
        assert_eq!(
            empfangen["realtimeInput"]["video"]["data"],
            B64.encode(jpeg)
        );
    }

    #[tokio::test]
    async fn antworte_blockierend_runs_tools_off_async_thread_and_caches_ids() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let setup_kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let _setup = json_von(&mut ws).await;
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            let aufruf = json!({"toolCall": {"functionCalls": [
                {"id": "b1", "name": "wo_bin_ich", "args": {}},
                {"id": "b1", "name": "wo_bin_ich", "args": {}}
            ]}});
            ws.send(Message::text(aufruf.to_string())).await.unwrap();
            let erste = json_von(&mut ws).await;
            ws.send(Message::text(aufruf.to_string())).await.unwrap();
            let zweite = json_von(&mut ws).await;
            ws.close(None).await.unwrap();
            (erste, zweite)
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let (mut sender, mut empfaenger) = live
            .verbinde(&v, &setup_kasten, &wahl, "", &[])
            .await
            .unwrap();
        let Some(Live::Werkzeuge(aufrufe)) = empfaenger.naechstes().await.unwrap() else {
            panic!("expected tool calls");
        };

        struct ThreadProbe {
            aufrufe: usize,
            threads: Vec<std::thread::ThreadId>,
        }
        impl Werkzeugkasten for ThreadProbe {
            fn werkzeuge(&self) -> Vec<lern_core::dialog::WerkzeugDef> {
                Vec::new()
            }
            fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> lern_core::dialog::Ergebnis {
                self.aufrufe += 1;
                self.threads.push(std::thread::current().id());
                lern_core::dialog::Ergebnis::gut("ok")
            }
        }

        let async_thread = std::thread::current().id();
        let probe = ThreadProbe {
            aufrufe: 0,
            threads: Vec::new(),
        };
        let probe = sender.antworte_blockierend(probe, &aufrufe).await.unwrap();
        assert_eq!(probe.aufrufe, 1, "duplicate id in same batch must run once");
        assert_ne!(
            probe.threads[0], async_thread,
            "tool execution must run on blocking pool"
        );

        let Some(Live::Werkzeuge(wiederholt)) = empfaenger.naechstes().await.unwrap() else {
            panic!("expected repeated tool calls");
        };
        let probe = sender
            .antworte_blockierend(probe, &wiederholt)
            .await
            .unwrap();
        assert_eq!(probe.aufrufe, 1, "cached id must not re-run");

        let (erste, zweite) = dienst.await.unwrap();
        assert_eq!(erste, zweite);
        assert_eq!(
            erste["toolResponse"]["functionResponses"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }

    #[tokio::test]
    async fn gemini_live_includes_cortex_layer2_rules_in_setup_instruction() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("Optik")).unwrap();
        let vid = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::schalter_setzen(
            &v,
            vid,
            "Optik",
            lern_core::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();
        let brett = lern_core::bretter::whiteboards::anlegen(&v, "Optik", jetzt()).unwrap();
        let kontext = format!(
            "Ansicht: tutor\nOffenes Brett: Fresnel, Brewster ({}), gesehen bis Schritt 1, 2 Schritte liegen\n",
            brett.id
        );

        lern_core::lehrhinweise::regel_speichern(
            &v,
            "Optik",
            "Erst ein Strahlendiagramm skizzieren.",
            Some("chat"),
            jetzt(),
        )
        .unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let setup = json_von(&mut ws).await["setup"].clone();
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();
            ws.close(None).await.unwrap();
            setup
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let _ = live
            .verbinde(&v, &kasten, &wahl, &kontext, &[])
            .await
            .unwrap();
        let setup = dienst.await.unwrap();
        let sys = setup["systemInstruction"]["parts"][0]["text"]
            .as_str()
            .unwrap();
        assert!(
            sys.contains("## Regeln für Cortex „Optik“")
                && sys.contains("Erst ein Strahlendiagramm skizzieren."),
            "{sys}"
        );
    }

    #[tokio::test]
    async fn setup_complete_timeout_bricht_haenger_ab() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let (fertig_tx, fertig_rx) = tokio::sync::oneshot::channel::<()>();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let _setup = json_von(&mut ws).await;
            // Never send setupComplete; wait until the client times out.
            let _ = fertig_rx.await;
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let err = live
            .verbinde_mit_fristen(
                &v,
                &kasten,
                &wahl,
                "",
                &[],
                "",
                None,
                Duration::from_millis(60),
                Duration::from_secs(2),
            )
            .await
            .err()
            .expect("missing setupComplete must time out");
        let _ = fertig_tx.send(());
        let _ = dienst.await;
        assert!(
            matches!(err, TutorFehler::Http(HttpFehler::Netz(ref m)) if m.contains("setupComplete")),
            "{err:?}"
        );
    }

    struct HaengendeSenke;

    impl futures_util::Sink<Message> for HaengendeSenke {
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
            std::task::Poll::Pending
        }
    }

    #[tokio::test]
    async fn live_sender_sende_timeout_bricht_haenger_ab() {
        let mut sender = LiveSender {
            answered: HashMap::new(),
            abgebrochen: Arc::default(),
            senke: Box::pin(HaengendeSenke),
            sende_frist: Duration::from_millis(60),
        };
        let err = sender
            .sende_text("hallo")
            .await
            .expect_err("stalled WebSocket send must time out");
        assert!(
            matches!(err, HttpFehler::Netz(ref m) if m.contains("Zeitüberschreitung")),
            "{err:?}"
        );
    }

    #[test]
    fn live_aus_parses_tool_call_cancellation_ids() {
        let abbruch = json!({"toolCallCancellation": {"ids": ["c1", "c2"]}});
        assert_eq!(
            live_aus(&abbruch.to_string()).unwrap(),
            [Live::WerkzeugeAbgebrochen(vec!["c1".into(), "c2".into()])]
        );
        // Combined frame: cancellation must arrive before toolCall so the loop drops it before
        // running or recording the call.
        let kombiniert = json!({
            "toolCall": {"functionCalls": [{"id": "c1", "name": "wo_bin_ich", "args": {}}]},
            "toolCallCancellation": {"ids": ["c1"]},
        });
        let teile = live_aus(&kombiniert.to_string()).unwrap();
        assert!(
            matches!(
                teile.as_slice(),
                [Live::WerkzeugeAbgebrochen(ids), Live::Werkzeuge(_)] if ids == &["c1"]
            ),
            "{teile:?}"
        );
        let leer = json!({"toolCallCancellation": {"ids": ["", 42]}});
        assert!(live_aus(&leer.to_string()).unwrap().is_empty());
        assert!(live_aus(r#"{"toolCallCancellation":{}}"#)
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn live_sender_drops_cancelled_tool_calls_without_sending_tool_response() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wahl = skills::waehle(FREI);
        let setup_kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();

        let (gestartet_tx, gestartet_rx) = tokio::sync::oneshot::channel::<()>();
        let (weiter_tx, weiter_rx) = std::sync::mpsc::channel::<()>();

        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let dienst = tokio::spawn(async move {
            let (leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut ws =
                crate::test_timeout("ws handshake", tokio_tungstenite::accept_async(leitung))
                    .await
                    .unwrap();
            let _setup = json_von(&mut ws).await;
            ws.send(Message::text(r#"{"setupComplete":{}}"#))
                .await
                .unwrap();

            // 1) Pre-cancelled tool call: client must not send any toolResponse.
            let pre = json!({"toolCall": {"functionCalls": [
                {"id": "c-pre", "name": "wo_bin_ich", "args": {}}
            ]}});
            ws.send(Message::text(pre.to_string())).await.unwrap();

            // 2) In-flight partial cancellation: c-mid is cancelled while tool runs; only c-keep gets a response.
            let mid = json!({"toolCall": {"functionCalls": [
                {"id": "c-mid", "name": "wo_bin_ich", "args": {}},
                {"id": "c-keep", "name": "wo_bin_ich", "args": {}}
            ]}});
            ws.send(Message::text(mid.to_string())).await.unwrap();
            crate::test_timeout("tool started", gestartet_rx)
                .await
                .unwrap();
            ws.send(Message::text(
                json!({"toolCallCancellation": {"ids": ["c-mid"]}}).to_string(),
            ))
            .await
            .unwrap();

            // Server must receive ONLY c-keep in toolResponse (no c-pre, no c-mid).
            let antwort = json_von(&mut ws).await;
            let text_marker = json_von(&mut ws).await;
            ws.close(None).await.unwrap();
            (antwort, text_marker)
        });

        let live = GeminiLive::neu(
            "g-test",
            GeminiLiveKonfig {
                basis_url: format!("http://{adresse}"),
                modell: "live-test".into(),
                ..Default::default()
            },
        );
        let (mut sender, mut empfaenger) = live
            .verbinde(&v, &setup_kasten, &wahl, "", &[])
            .await
            .unwrap();

        // 1) Pre-cancelled call: must not execute or send toolResponse.
        let Some(Live::Werkzeuge(pre_calls)) = empfaenger.naechstes().await.unwrap() else {
            panic!("expected pre tool call");
        };
        sender.verwerfe(&["c-pre".into()]);
        struct NieAusfuehren;
        impl Werkzeugkasten for NieAusfuehren {
            fn werkzeuge(&self) -> Vec<lern_core::dialog::WerkzeugDef> {
                Vec::new()
            }
            fn ausfuehren(&mut self, _: &WerkzeugAufruf) -> lern_core::dialog::Ergebnis {
                panic!("cancelled tool must not execute");
            }
        }
        sender
            .antworte(&mut NieAusfuehren, &pre_calls)
            .await
            .unwrap();

        // 2) Mid-execution cancellation: c-mid cancelled while spawn_blocking runs.
        let Some(Live::Werkzeuge(mid_calls)) = empfaenger.naechstes().await.unwrap() else {
            panic!("expected mid tool calls");
        };
        struct LangsamKasten {
            gestartet: Option<tokio::sync::oneshot::Sender<()>>,
            weiter: std::sync::mpsc::Receiver<()>,
        }
        impl Werkzeugkasten for LangsamKasten {
            fn werkzeuge(&self) -> Vec<lern_core::dialog::WerkzeugDef> {
                Vec::new()
            }
            fn ausfuehren(&mut self, a: &WerkzeugAufruf) -> lern_core::dialog::Ergebnis {
                if let Some(tx) = self.gestartet.take() {
                    let _ = tx.send(());
                    let _ = self.weiter.recv_timeout(Duration::from_secs(5));
                }
                lern_core::dialog::Ergebnis::gut(format!("ok:{}", a.id))
            }
        }
        let kasten = LangsamKasten {
            gestartet: Some(gestartet_tx),
            weiter: weiter_rx,
        };
        let mut gesehen_abbruch = None;
        {
            let mut antwort_fut = Box::pin(sender.antworte_blockierend(kasten, &mid_calls));
            loop {
                tokio::select! {
                    res = &mut antwort_fut => {
                        res.unwrap();
                        break;
                    }
                    ev = empfaenger.naechstes(), if gesehen_abbruch.is_none() => {
                        gesehen_abbruch = ev.unwrap();
                        let _ = weiter_tx.send(());
                    }
                }
            }
        }
        assert_eq!(
            gesehen_abbruch,
            Some(Live::WerkzeugeAbgebrochen(vec!["c-mid".into()]))
        );
        // If a pre-cancelled or fully-cancelled call had leaked a toolResponse, text_marker would mismatch.
        sender.sende_text("danach").await.unwrap();

        let (antwort, text_marker) = dienst.await.unwrap();
        let responses = antwort["toolResponse"]["functionResponses"]
            .as_array()
            .unwrap();
        assert_eq!(
            responses.len(),
            1,
            "cancelled id must be omitted: {antwort}"
        );
        assert_eq!(responses[0]["id"], "c-keep");
        assert_eq!(text_marker["realtimeInput"]["text"], "danach");
    }
}
