//! HTTP/SSE transport of the tutor for the Messages API, and one tutor turn on
//! top of `lern_core::ki`.
//!
//! Everything about money and lesson content is decided in the core; this
//! crate only moves bytes. [`Transport`] keeps the network replaceable, so a
//! turn can be tested without it.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use lern_core::ki::{
    self, AppletEintrag, Aufruf, KiFehler, Prompt, TutorKern, Verbrauch, Zuschnitt,
};
use lern_core::Vault;
use serde_json::{json, Value};

mod abruf;
mod anbieter;
mod bau;
mod benchmark;
mod blatt;
mod chatgpt_anmeldung;
pub mod decision_router;
mod eigener_server;
mod einordnen;
mod elevenlabs;
mod frei;
mod gefuehrt;
mod gemini;
mod gemini_live;
mod gliederung;
mod handschrift;
mod korrektur;
mod messen;
mod modellliste;
mod openai;
mod panel;
pub mod podcast_tts;
mod probe;
mod schreiben;
mod skript;
mod sse;
pub mod sync_transport;
mod vorlesung;
pub mod web_suche;
mod wiretap;

pub use abruf::{hole, hole_api, lade_datei, AbrufFehler};
pub use anbieter::{anfrage_aus, bezahlt, bezahlt_mit_aufwand, zug_aus, Anbieter};
pub use bau::{arbeite_ab, ist_stall_fehler, Ausgang};
pub use benchmark::{messe_benchmark_zug, BENCHMARK_MAX_TOKENS};
pub use blatt::{
    blatt_bitte, blatt_lesen, BlattGelesen, BlattQuelle, BLATT_MAX_TOKENS, MAX_BLATT_FOTOS,
    MAX_BLATT_ZEICHEN,
};
pub use chatgpt_anmeldung::{
    anmelde_url, anmeldung_vorbereiten, challenge_fuer, code_tauschen, gueltiges_token,
    token_erneuern, CallbackErgebnis, ChatGptToken, Empfaenger, Pkce, ANMELDUNG_SCOPES,
    ANMELDUNG_TIMEOUT, AUTH_BASIS_URL, ERST_CLIENT_ID, NEU_ANMELDEN, PFLICHT_SCOPE,
};
pub use decision_router::{
    fuehre_benchmark_aus, BenchmarkVergleich, DecisionEndpunkt, DecisionRouter,
    DecisionRouterKonfig, DecisionTransport, DecisionTransportFehler, GeminiDecisionTransport,
    OpenRouterDecisionTransport, TransportAntwort, AUSGABEN_ZWECK,
};
pub use eigener_server::{adresse_pruefen, chat_aus, server_modelle, ChatSammler, Serveradresse};
pub use einordnen::{einordnen_anfrage, einordnen_vorschlagen, Eingeordnet, EINORDNEN_MAX_TOKENS};
pub use elevenlabs::{
    gehoert_aus, scribe_datei_kosten_usd, scribe_keyterms, scribe_kosten_usd, stimme_fuer,
    stimme_gewaehlt, stimme_kosten_usd, ElevenLabs, ElevenLabsKonfig, Gehoert, Gesprochen,
    ScribeEmpfaenger, ScribeSender, Stimme, ELEVENLABS_URL, SCRIBE_DATEI_MODELL,
    SCRIBE_KEYTERMS_ANTEIL, SCRIBE_MODELL, SCRIBE_RATE, SCRIBE_USD_JE_STUNDE, STIMME_DEUTSCH,
    STIMME_ENGLISCH, STIMME_MODELL, STIMME_RATE, STIMME_USD_JE_1000_ZEICHEN,
};
pub use frei::{
    frei_zug, frei_zug_mit_optionen, gesagt, gespraech, vorbereiten_zug_mit_optionen, FreiAntwort,
    FreiOptionen, ZusatzWerkzeug, FREI_BLOCK_ZU_LANG, FREI_MAX_ABSCHNITT_RUNDEN,
    FREI_MAX_NACHBESSERN, FREI_MAX_RUNDEN, FREI_MAX_TOKENS, FREI_MAX_VERLAUF, FREI_OHNE_ANTWORT,
    FREI_ZU_LANG, VORBEREITEN_MAX_TOKENS,
};
pub use gefuehrt::{
    budget_stopp, gefuehrter_zug, wahl_gueltig, GefuehrtAntwort, Modellwahl, AUFWAENDE,
    LEHR_AUFWAND, LEHR_MAX_TOKENS, LEHR_MODELL, MODELLE,
};
pub use gemini::{Gemini, GeminiKonfig, GeminiSammler, GEMINI_MODELL, GEMINI_MODELLE, GEMINI_URL};
pub use gemini_live::{
    live_aus, live_kosten_usd, GeminiLive, GeminiLiveKonfig, Live, LiveEmpfaenger, LiveSender,
    GEMINI_LIVE_MODELL, GEMINI_STIMMEN, LIVE_AUS_RATE, LIVE_EIN_RATE, LIVE_PFAD, LIVE_USD_AUS_TEXT,
    LIVE_USD_AUS_TON, LIVE_USD_EIN_TEXT, LIVE_USD_EIN_TON,
};
pub use gliederung::{gliederung_erkennen, Erkannt, GLIEDERUNG_MAX_TOKENS};
pub use handschrift::{
    handschrift_bitte, handschrift_erkennen, HANDSCHRIFT_MAX_TOKENS, MAX_NOTIZEN_JE_AUFRUF,
};
pub use korrektur::{
    korrektur_anfrage, korrektur_hoechstkosten, korrektur_vorschlagen, KorrekturErgebnis,
    KORREKTUR_MAX_TOKENS,
};
pub use messen::{messen_feynman_pruefen, messen_fragen_erzeugen, MESSEN_MAX_TOKENS};
pub use modellliste::{modelle_abrufen, modelle_aus, LIVE_ARTEN};
pub use openai::{
    bitte_aus, OpenAi, OpenAiKonfig, OpenAiSammler, OPENAI_MODELL, OPENAI_MODELLE, OPENAI_URL,
    OPENROUTER_MODELL, OPENROUTER_MODELLE, OPENROUTER_REFERER, OPENROUTER_SCHNELL_MODELL,
    OPENROUTER_TITLE, OPENROUTER_URL,
};
pub use panel::{
    Belegt, PanelAntwort, PanelStand, TutorPanel, MAX_VERLAUF, OHNE_BUDGET, OHNE_KEY, OHNE_VAULT,
};
pub use probe::{
    probe_anfrage, probe_erzeugen, probe_hoechstkosten, ProbeErzeugt, PROBE_MAX_TOKENS,
};
pub use schreiben::{
    schreiben_punkte, schreiben_satz, schreiben_ueberdenken, schreiben_woerter, Geantwortet,
    SCHREIBEN_PUNKTE_MAX_TOKENS, SCHREIBEN_SATZ_MAX_TOKENS, SCHREIBEN_UEBERDENKEN_MAX_TOKENS,
    SCHREIBEN_WOERTER_MAX_TOKENS,
};
pub use skript::{
    aufgaben_vorverarbeiten, kapitel_graph_verfeinern, sitzung_steckbrief_erstellen,
    skript_vorverarbeiten, AufgabenVorverarbeitet, KapitelGraphErgebnis, SteckbriefErgebnis,
    Vorverarbeitet, SKRIPT_VORVERARBEITUNG_MAX_TOKENS, STECKBRIEF_MAX_TOKENS,
};
pub use sse::{Lebenszeichen, Sammler, Vorab};
pub use sync_transport::{
    sigv4_signieren, Geheimnis, S3Konfig, S3Speicher, SigV4Signatur, SyncTransportFehler,
    WebDavAuth, WebDavKonfig, WebDavSpeicher, STANDARD_S3_REGION,
};
pub use vorlesung::{abschnitte_anfrage, abschnitte_erstellen, Gegliedert, ABSCHNITTE_MAX_TOKENS};
pub use web_suche::WebSucheWerkzeug;
pub use wiretap::{
    aktuelle_lauf_id, bereinige_endpunkt, mit_lauf_id, naechste_lauf_id, serialisiere_einmal,
    HttpWireAufnahme, WahrheitsGrenze, Wiretap, MAX_WIRETAP_ANTWORT_BYTES,
};

pub const API_URL: &str = "https://api.anthropic.com";
pub const API_VERSION: &str = "2026-10-21";
pub const STANDARD_MODELL: &str = "claude-haiku-5-5";
pub const STANDARD_MAX_TOKENS: u32 = 1024;

/// Wording is German because the tutor panel shows these messages as they are.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum HttpFehler {
    #[error("Der API-Schlüssel wurde abgelehnt.")]
    Unberechtigt,
    #[error(
        "Das Guthaben oder Limit bei diesem Anbieter ist aufgebraucht. Bitte prüfe dein Konto."
    )]
    Guthaben,
    #[error("Die eingestellte Modell-ID wurde vom Anbieter nicht erkannt. Bitte prüfe die Modell-ID oder wähle eine Vorlage.")]
    ModellUnbekannt,
    #[error("Zu viele Anfragen. Versuch es später noch einmal.")]
    ZuViele { retry_after: Option<Duration> },
    #[error("Der KI-Dienst hat gerade ein Problem ({status}).")]
    Server { status: u16 },
    #[error("Die Anfrage wurde abgelehnt ({status}): {meldung}")]
    Anfrage { status: u16, meldung: String },
    /// DNS failure or refused connection: the request provably never left.
    #[error("Keine Verbindung zum KI-Dienst: {0}")]
    KeineVerbindung(String),
    /// Timeout or failure after connecting: the request may have arrived.
    #[error("Netzfehler beim KI-Dienst: {0}")]
    Netz(String),
    /// Broken line or connection lost mid-stream. `verbrauch` is the worst
    /// case once the call has started, so it can still be accounted.
    #[error("Die Antwort brach ab: {meldung}")]
    Stream {
        meldung: String,
        verbrauch: Option<Verbrauch>,
    },
    #[error("Der KI-Dienst meldet {typ}: {meldung}")]
    Api {
        typ: String,
        meldung: String,
        verbrauch: Option<Verbrauch>,
    },
    #[error("Der HTTP-Client ließ sich nicht einrichten: {0}")]
    Einrichtung(String),
    /// A way without HTTP (the local `claude`) says in its own words what went wrong.
    #[error("{0}")]
    Motor(String),
}

impl HttpFehler {
    /// Tokens that were (possibly) billed although the call failed.
    pub fn verbrauch(&self) -> Option<Verbrauch> {
        match self {
            HttpFehler::Stream { verbrauch, .. } | HttpFehler::Api { verbrauch, .. } => *verbrauch,
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StopGrund {
    EndTurn,
    MaxTokens,
    StopSequence,
    ToolUse,
    PauseTurn,
    /// The model declined; the panel shows this calmly.
    Refusal,
    Andere(String),
}

impl StopGrund {
    fn aus(s: &str) -> Self {
        match s {
            "end_turn" => StopGrund::EndTurn,
            "max_tokens" => StopGrund::MaxTokens,
            "stop_sequence" => StopGrund::StopSequence,
            "tool_use" => StopGrund::ToolUse,
            "pause_turn" => StopGrund::PauseTurn,
            "refusal" => StopGrund::Refusal,
            other => StopGrund::Andere(other.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Werkzeugaufruf {
    pub id: String,
    pub name: String,
    pub eingabe: Value,
}

/// A finished call.
#[derive(Debug, Clone, PartialEq)]
pub struct Antwort {
    /// Model that answered (from `message_start`), for the price.
    pub modell: String,
    pub text: String,
    /// Content blocks (text, tool_use) for the assistant turn of a follow-up.
    pub inhalt: Vec<Value>,
    pub werkzeug: Option<Werkzeugaufruf>,
    pub stop: StopGrund,
    pub verbrauch: Verbrauch,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Anfrage {
    pub system: String,
    pub messages: Vec<Value>,
    pub tools: Option<Value>,
    pub tool_choice: Option<Value>,
}

/// One streamed call of the Messages API.
pub trait Transport {
    fn modell(&self) -> &str;
    fn max_tokens(&self) -> u32;
    /// Whether a call costs money. One that does not (a subscription) skips budget and `ausgaben/`.
    fn kostet(&self) -> bool {
        true
    }
    /// `id` of the connection the call runs on; goes into `ausgaben/` and picks its own limit.
    fn verbindung(&self) -> Option<&str> {
        None
    }
    /// Whether `sende` invokes `text` incrementally as deltas arrive (false when delivered whole
    /// at the end, e.g. non-streaming CLI runs).
    fn streamt_text(&self) -> bool {
        true
    }
    /// Text deltas go to `text` as they arrive (e.g. into a Tauri channel).
    fn sende(
        &self,
        anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send;
    /// Like [`sende`], with an optional per-request effort override (`low`, `medium`, `high`).
    fn sende_mit_aufwand(
        &self,
        anfrage: &Anfrage,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        let _ = aufwand;
        self.sende(anfrage, text)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Konfig {
    /// Without trailing slash; the test server replaces it.
    pub basis_url: String,
    pub modell: String,
    pub max_tokens: u32,
    /// `output_config.effort`.
    pub aufwand: String,
}

impl Default for Konfig {
    fn default() -> Self {
        Konfig {
            basis_url: API_URL.into(),
            modell: STANDARD_MODELL.into(),
            max_tokens: STANDARD_MAX_TOKENS,
            aufwand: "low".into(),
        }
    }
}

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
    konfig: Konfig,
    api_key: String,
    verbindung: Option<String>,
    vorab: Option<sse::Vorab>,
    lebenszeichen: Option<sse::Lebenszeichen>,
    wiretap: Option<wiretap::Wiretap>,
}

/// Never prints the key.
impl std::fmt::Debug for Client {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Client")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .field("verbindung", &self.verbindung)
            .field("vorab", &self.vorab.is_some())
            .finish()
    }
}

impl Client {
    pub fn neu(api_key: &str, konfig: Konfig) -> Result<Self, HttpFehler> {
        let http = http_client(&konfig.basis_url)?;
        Ok(Client {
            http,
            konfig,
            api_key: api_key.to_string(),
            verbindung: None,
            vorab: None,
            lebenszeichen: None,
            wiretap: None,
        })
    }

    /// The connection this key belongs to (`verbindungen.json`).
    pub fn mit_verbindung(mut self, verbindung: Option<String>) -> Self {
        self.verbindung = verbindung;
        self
    }

    /// Mitspielen over the API (TW2): `brett_block` streams its input piece by piece
    /// (`eager_input_streaming`), and each piece goes to `vorab`.
    pub fn mit_vorab(mut self, vorab: sse::Vorab) -> Self {
        self.vorab = Some(vorab);
        self
    }

    /// Stream heartbeat callback invoked once the provider accepted the call and on incoming SSE
    /// events (LV1982).
    pub fn mit_lebenszeichen(mut self, lebenszeichen: sse::Lebenszeichen) -> Self {
        self.lebenszeichen = Some(lebenszeichen);
        self
    }

    /// Zero-copy HTTP wiretap receiving the exact serialized `Bytes` request body and response stream.
    pub fn mit_wiretap(mut self, wiretap: wiretap::Wiretap) -> Self {
        self.wiretap = Some(wiretap);
        self
    }

    /// Marked sensitive so it never shows up in debug output of the stack.
    fn key_header(&self) -> Result<reqwest::header::HeaderValue, HttpFehler> {
        geheime_kopfzeile(&self.api_key)
    }

    pub fn konfig(&self) -> &Konfig {
        &self.konfig
    }

    /// Request body. No `temperature`/`top_p`/`top_k` (rejected since
    /// 2026-10-21) and no prefill. A call without tools is one of a kind and is not cached:
    /// writing the cache costs a quarter more.
    pub fn body(&self, anfrage: &Anfrage) -> Value {
        self.body_mit_aufwand(anfrage, None)
    }

    /// Like [`body`], overriding `output_config.effort` for this request when `aufwand` is valid.
    pub fn body_mit_aufwand(&self, anfrage: &Anfrage, aufwand: Option<&str>) -> Value {
        let aufwand = aufwand
            .filter(|a| AUFWAENDE.contains(a))
            .unwrap_or(&self.konfig.aufwand);
        let mut b = json!({
            "model": self.konfig.modell,
            "max_tokens": self.konfig.max_tokens,
            "system": anfrage.system,
            "messages": anfrage.messages,
            "stream": true,
            "output_config": {"effort": aufwand},
        });
        if let Some(t) = &anfrage.tools {
            b["tools"] = t.clone();
            if self.vorab.is_some() {
                for w in b["tools"].as_array_mut().into_iter().flatten() {
                    if w["name"] == sse::VORAB_WERKZEUG {
                        w["eager_input_streaming"] = true.into();
                    }
                }
            }
            // A turn with tools sends the same tools and rules with every round and every
            // question, and each round the conversation before it again: a read from the cache
            // costs a tenth or less (15. 11.: 28 000 tokens of input per call). The
            // prefix is tools, then system, then messages; where the learner is changes with
            // every question, so it sits behind the mark on system.
            let ephemeral = json!({"type": "ephemeral"});
            if let Some(letztes) = b["tools"].as_array_mut().and_then(|a| a.last_mut()) {
                if let Some(obj) = letztes.as_object_mut() {
                    obj.insert("cache_control".into(), ephemeral.clone());
                }
            }
            let fest = [
                anfrage.system.find(lern_core::skills::ANSICHT_KOPF),
                anfrage.system.find(lern_core::didaktik_policy::REGIE_KOPF),
            ]
            .into_iter()
            .flatten()
            .min()
            .unwrap_or(anfrage.system.len());
            let (fest, ansicht) = anfrage.system.split_at(fest);
            // The API takes no empty text block.
            if !fest.is_empty() {
                let mut system =
                    vec![json!({"type": "text", "text": fest, "cache_control": ephemeral})];
                if !ansicht.trim().is_empty() {
                    system.push(json!({"type": "text", "text": ansicht}));
                }
                b["system"] = system.into();
            }
            b["cache_control"] = ephemeral;
        }
        if let Some(c) = &anfrage.tool_choice {
            b["tool_choice"] = c.clone();
        }
        b
    }

    async fn senden_mit_aufwand(
        &self,
        anfrage: &Anfrage,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Antwort, HttpFehler> {
        let url = format!(
            "{}/v1/messages",
            self.konfig.basis_url.trim_end_matches('/')
        );
        let body = self.body_mit_aufwand(anfrage, aufwand);
        let request_bytes = wiretap::serialisiere_einmal(&body);
        let lauf = wiretap::WiretapLauf::start(
            self.wiretap.as_ref(),
            "anthropic",
            &self.konfig.modell,
            &url,
            request_bytes.clone(),
        );
        let antwort = match self
            .http
            .post(&url)
            .header("x-api-key", self.key_header()?)
            .header("anthropic-version", API_VERSION)
            .header("content-type", "application/json")
            .body(request_bytes)
            .send()
            .await
            .map_err(netzfehler)
        {
            Ok(a) => a,
            Err(e) => {
                lauf.abschliessen(None, None, Some(e.to_string()));
                return Err(e);
            }
        };

        let (mut antwort, status, mut lauf) = lauf.pruefe_antwort(antwort).await?;
        if let Some(l) = &self.lebenszeichen {
            l();
        }
        let mut sammler = Sammler::neu(&self.konfig.modell, self.konfig.max_tokens)
            .mit_vorab(self.vorab.clone())
            .mit_lebenszeichen(self.lebenszeichen.clone());
        let mut wire_antwort = lauf.antwort_sammler();
        let ergebnis = loop {
            match antwort.chunk().await {
                Ok(Some(stueck)) => {
                    if let Some(buf) = wire_antwort.as_mut() {
                        buf.push(&stueck);
                    }
                    let mut mit_ttft = |s: &str| {
                        if !s.trim().is_empty() {
                            lauf.merke_erstes_wort();
                        }
                        text(s);
                    };
                    if let Err(e) = sammler.stueck(&stueck, &mut mit_ttft) {
                        break Err(e);
                    }
                }
                Ok(None) => break sammler.ende(),
                Err(e) => break Err(sammler.abbruch(&e.without_url().to_string())),
            }
        };
        lauf.abschliessen(
            Some(status),
            wire_antwort,
            ergebnis.as_ref().err().map(ToString::to_string),
        );
        ergebnis
    }
}

/// Loopback endpoints (local stand-ins, tests) must bypass `HTTP_PROXY`/`HTTPS_PROXY`.
pub(crate) fn ist_loopback(url: &str) -> bool {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .is_some_and(|h| matches!(h.as_str(), "127.0.0.1" | "localhost" | "[::1]" | "::1"))
}

/// Shared reqwest client builder using `ring` so `aws-lc` stays out of the tree.
pub(crate) fn http_client(basis_url: &str) -> Result<reqwest::Client, HttpFehler> {
    http_client_mit(basis_url, Duration::from_secs(60))
}

type ClientCache = Mutex<HashMap<(Duration, bool), reqwest::Client>>;

static HTTP_CLIENTS: OnceLock<ClientCache> = OnceLock::new();

const HTTP_POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(300);
const HTTP2_KEEP_ALIVE_INTERVAL: Duration = Duration::from_secs(20);
/// A pooled connection that died unnoticed (standby, network change) must not hold a question for
/// the 20 s default on top of the interval (HOT2710).
const HTTP2_KEEP_ALIVE_TIMEOUT: Duration = Duration::from_secs(5);

fn build_http_client(lesen: Duration, ohne_proxy: bool) -> Result<reqwest::Client, HttpFehler> {
    // reqwest is built without a crypto provider, so aws-lc stays out of
    // the tree; ring is installed once per process. A second install
    // fails harmlessly.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        // A stalled stream must end instead of hanging the panel.
        .read_timeout(lesen)
        // Keep pooled HTTP/2 connections warm across turns so follow-ups skip TCP/TLS setup.
        .pool_idle_timeout(HTTP_POOL_IDLE_TIMEOUT)
        .http2_keep_alive_interval(Some(HTTP2_KEEP_ALIVE_INTERVAL))
        .http2_keep_alive_timeout(HTTP2_KEEP_ALIVE_TIMEOUT)
        .http2_keep_alive_while_idle(true)
        .referer(false)
        // Never follow redirects automatically so API keys/auth headers cannot leak to another host.
        .redirect(reqwest::redirect::Policy::none());
    if ohne_proxy {
        builder = builder.no_proxy();
    }
    builder
        .build()
        .map_err(|e| HttpFehler::Einrichtung(e.to_string()))
}

fn cached_http_client<F>(
    cache: &ClientCache,
    key: (Duration, bool),
    build: F,
) -> Result<reqwest::Client, HttpFehler>
where
    F: FnOnce() -> Result<reqwest::Client, HttpFehler>,
{
    if let Some(client) = cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&key)
        .cloned()
    {
        return Ok(client);
    }
    // Build outside the lock and never cache build errors.
    let client = build()?;
    let mut map = cache.lock().unwrap_or_else(|e| e.into_inner());
    Ok(map.entry(key).or_insert(client).clone())
}

/// [`http_client`] with its own wait for the next byte, the answer's head included.
pub(crate) fn http_client_mit(
    basis_url: &str,
    lesen: Duration,
) -> Result<reqwest::Client, HttpFehler> {
    http_client_proxy(lesen, ist_loopback(basis_url))
}

pub(crate) fn http_client_proxy(
    lesen: Duration,
    ohne_proxy: bool,
) -> Result<reqwest::Client, HttpFehler> {
    let cache = HTTP_CLIENTS.get_or_init(|| Mutex::new(HashMap::new()));
    cached_http_client(cache, (lesen, ohne_proxy), || {
        build_http_client(lesen, ohne_proxy)
    })
}

/// Header value marked sensitive so keys never leak into debug output.
pub(crate) fn geheime_kopfzeile(wert: &str) -> Result<reqwest::header::HeaderValue, HttpFehler> {
    let mut v = reqwest::header::HeaderValue::from_str(wert).map_err(|_| {
        HttpFehler::Einrichtung("Der API-Schlüssel enthält ungültige Zeichen.".into())
    })?;
    v.set_sensitive(true);
    Ok(v)
}

/// A connection error as the panel shows it; the address stays out (it may hold a test port).
pub(crate) fn netzfehler(e: reqwest::Error) -> HttpFehler {
    if e.is_builder() {
        HttpFehler::Einrichtung(e.without_url().to_string())
    } else if e.is_connect() {
        HttpFehler::KeineVerbindung(e.without_url().to_string())
    } else {
        HttpFehler::Netz(e.without_url().to_string())
    }
}

/// The answer if its status is 200, else what the status means.
pub(crate) async fn nur_ok(antwort: reqwest::Response) -> Result<reqwest::Response, HttpFehler> {
    nur_ok_mit_wire(antwort, false).await.map_err(|e| e.0)
}

/// Like [`nur_ok`], additionally returning the bounded raw error response body for an active
/// wiretap (intentionally omitted for auth failures so echoed key fragments never reach raw blobs).
pub(crate) async fn nur_ok_mit_wire(
    antwort: reqwest::Response,
    mit_wiretap: bool,
) -> Result<reqwest::Response, Box<(HttpFehler, Option<wiretap::AntwortSammler>)>> {
    let status = antwort.status().as_u16();
    if status == 200 {
        return Ok(antwort);
    }
    let retry_after = antwort
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok())
        .map(Duration::from_secs);
    let raw_bytes = antwort.bytes().await.unwrap_or_default();
    let text = String::from_utf8_lossy(&raw_bytes);
    let v = serde_json::from_str::<Value>(&text).ok();
    let roh_meldung = v
        .as_ref()
        .and_then(|v| {
            v["error"]["message"]
                .as_str()
                .or_else(|| v["message"].as_str())
        })
        .map(str::trim)
        .filter(|m| !m.is_empty());
    let ungueltiger_schluessel = status == 400
        && v.as_ref().is_some_and(|v| {
            v["error"]["details"]
                .as_array()
                .is_some_and(|d| d.iter().any(|e| e["reason"] == "API_KEY_INVALID"))
                || v["error"]["status"] == "API_KEY_INVALID"
                || roh_meldung.is_some_and(|m| m.contains("API_KEY_INVALID"))
        });
    let ungueltiges_modell = matches!(status, 400 | 404)
        && roh_meldung.is_some_and(|m| {
            let l = m.to_ascii_lowercase();
            l.contains("not a valid model")
                || l.contains("model not found")
                || l.contains("no endpoints found")
                || l.contains("unknown model")
                || l.contains("invalid model")
                || l.contains("does not exist")
        });
    let sauber = |m: &str| {
        let t = m.trim();
        if t.is_empty() || t.starts_with('{') || t.starts_with('[') || t.starts_with('<') {
            "Die Anfrage konnte vom Anbieter nicht verarbeitet werden.".to_string()
        } else {
            t.to_string()
        }
    };
    let fehler = match status {
        401 | 403 => HttpFehler::Unberechtigt,
        402 => HttpFehler::Guthaben,
        _ if ungueltiger_schluessel => HttpFehler::Unberechtigt,
        _ if ungueltiges_modell => HttpFehler::ModellUnbekannt,
        429 => HttpFehler::ZuViele { retry_after },
        500..=599 => HttpFehler::Server { status },
        _ => HttpFehler::Anfrage {
            status,
            meldung: roh_meldung.map(sauber).unwrap_or_else(|| sauber(&text)),
        },
    };
    let wire_body = if mit_wiretap
        && !matches!(status, 401 | 403)
        && !matches!(fehler, HttpFehler::Unberechtigt)
    {
        let mut s = wiretap::AntwortSammler::neu();
        s.push(&raw_bytes);
        Some(s)
    } else {
        None
    };
    Err(Box::new((fehler, wire_body)))
}

impl Client {
    /// Whether the key works, for "Verbindung testen": the list of models costs no tokens.
    pub async fn pruefen(&self) -> Result<(), HttpFehler> {
        let url = format!(
            "{}/v1/models?limit=1",
            self.konfig.basis_url.trim_end_matches('/')
        );
        let antwort = self
            .http
            .get(url)
            .header("x-api-key", self.key_header()?)
            .header("anthropic-version", API_VERSION)
            .send()
            .await
            .map_err(netzfehler)?;
        nur_ok(antwort).await.map(drop)
    }
}

impl Transport for Client {
    fn modell(&self) -> &str {
        &self.konfig.modell
    }

    fn max_tokens(&self) -> u32 {
        self.konfig.max_tokens
    }

    fn verbindung(&self) -> Option<&str> {
        self.verbindung.as_deref()
    }

    fn sende(
        &self,
        anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        self.senden_mit_aufwand(anfrage, None, text)
    }

    fn sende_mit_aufwand(
        &self,
        anfrage: &Anfrage,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        self.senden_mit_aufwand(anfrage, aufwand, text)
    }
}

// ---------------------------------------------------------------------------
// One tutor turn

#[derive(Debug, thiserror::Error)]
pub enum TutorFehler {
    #[error("Die Frage ist leer.")]
    LeereFrage,
    /// Turns run one after another (the budget check is not atomic).
    #[error("Der Tutor antwortet noch. Einen Moment.")]
    Beschaeftigt,
    /// The hard limit of `ki.json` in a guided session.
    #[error(
        "Budget-Stopp: {ausgegeben:.2} $ von {budget:.2} $ sind ausgegeben, der nächste Aufruf \
         passt nicht mehr hinein. Die Sitzung bleibt gespeichert, du kannst sie fortsetzen, \
         sobald das Budget höher ist (Einstellungen › Lernen)."
    )]
    BudgetStopp { ausgegeben: f64, budget: f64 },
    /// A paid call that brought nothing usable. The cost is named: it is spent.
    #[error("{meldung} Der Aufruf hat {kosten_usd:.2} $ gekostet.")]
    ProbeUngueltig { meldung: String, kosten_usd: f64 },
    #[error(transparent)]
    Gefuehrt(#[from] lern_core::gefuehrt::GefuehrtFehler),
    #[error(transparent)]
    Ki(#[from] KiFehler),
    #[error(transparent)]
    Http(#[from] HttpFehler),
}

#[derive(Debug, Clone, PartialEq)]
pub struct TutorAntwort {
    pub text: String,
    /// The model declined; show a calm note instead of an error.
    pub abgelehnt: bool,
    /// Hint level offered through `hinweis_anfordern`. The app shows a button;
    /// only its click calls `Sitzung::hinweis`, which releases and logs it.
    pub hinweis_angeboten: Option<usize>,
    /// Applet from the vault's catalog offered through `zeige_applet`, shown
    /// as a button as well.
    pub applet_angeboten: Option<AppletEintrag>,
    pub stop: StopGrund,
    /// Cost of this turn (all calls), computed from the usage.
    pub kosten_usd: f64,
    /// Logging problems after a paid call; the answer is still valid.
    pub warnungen: Vec<String>,
    /// The model the connection reported for this turn (MA1); `None` when it reported none.
    pub modell: Option<String>,
}

/// A reported model, or `None` for an empty report.
pub(crate) fn gemeldet(modell: &str) -> Option<String> {
    let m = modell.trim();
    (!m.is_empty()).then(|| m.to_string())
}

/// One earlier exchange of the panel, oldest first.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Austausch {
    pub frage: String,
    pub antwort: String,
}

/// One turn: budget → context → request → stream → at most one round of
/// `hinweis_anfordern` or `zeige_applet` through the core → expenses and
/// `tutor` logged after every call.
///
/// The streamed text is cut after [`ki::MAX_SAETZE`] sentences (PLAN §5: the
/// strictness sits in the app). `text` only ever receives a prefix of the final
/// text.
///
/// The app runs turns one after another: the budget check and the reservation
/// are not atomic, so two turns at the same time could both pass the check.
///
/// If the second round fails (budget, network), the first round is not lost:
/// the turn still answers with its text and the offer, plus a warning.
pub async fn tutor_zug<A: Anbieter, K: TutorKern>(
    anbieter: &A,
    vault: &Vault,
    kern: &mut K,
    prompt: &Prompt,
    verlauf: &[Austausch],
    frage: &str,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<TutorAntwort, TutorFehler> {
    if frage.trim().is_empty() {
        return Err(TutorFehler::LeereFrage);
    }
    // Fails before any paid call if the cost could not be logged.
    ki::geraet(vault)?;
    kern.bereit()?;
    let mut warnungen = Vec::new();
    // A broken applets folder must not cost the learner the tutor.
    let katalog = ki::applet_katalog(vault).unwrap_or_else(|e| {
        warnungen.push(format!("Applets nicht lesbar: {e}"));
        Vec::new()
    });
    let mut nachrichten = Vec::new();
    // The API rejects empty text content; an exchange with an empty side
    // (e.g. a refusal with `text: ""`) is skipped as a whole, so the roles
    // keep alternating.
    for a in verlauf
        .iter()
        .filter(|a| !a.frage.trim().is_empty() && !a.antwort.trim().is_empty())
    {
        nachrichten.push(lern_core::dialog::Nachricht::nutzer(a.frage.as_str()));
        nachrichten.push(lern_core::dialog::Nachricht {
            rolle: lern_core::dialog::Rolle::Modell,
            teile: vec![lern_core::dialog::Teil::Text(a.antwort.clone())],
            roh: None,
        });
    }
    let mut letzte = lern_core::dialog::Nachricht::nutzer(frage);
    let kontext = kern.kontext();
    if !kontext.trim().is_empty() {
        letzte.teile.push(lern_core::dialog::Teil::Text(format!(
            "# Was der Lernende gerade sieht\n\n{}",
            kontext.trim_end()
        )));
    }
    let wurf = chrono::Utc::now().timestamp_millis().unsigned_abs();
    if let Some(witz) = frei::witz_hinweis(wurf) {
        letzte
            .teile
            .push(lern_core::dialog::Teil::Text(witz.to_string()));
    }
    nachrichten.push(letzte);
    let mut bitte = lern_core::dialog::Bitte {
        system: prompt.text.clone()
            + &lern_core::gedaechtnis::abschnitt(vault, chrono::Local::now().date_naive())
            + &lern_core::redemenge::lies(vault).abschnitt(false),
        nachrichten,
        werkzeuge: anbieter::werkzeuge_aus(Some(ki::werkzeuge_mit(&katalog))),
        wahl: lern_core::dialog::Wahl::Auto,
    };
    let mut ausgabe = Ausgabe {
        zuschnitt: Zuschnitt::neu(),
        text,
        trenner: false,
    };
    let stop_zu_grund = |s: &lern_core::dialog::Stop| match s {
        lern_core::dialog::Stop::Ende => StopGrund::EndTurn,
        lern_core::dialog::Stop::Laenge => StopGrund::MaxTokens,
        lern_core::dialog::Stop::Werkzeug => StopGrund::ToolUse,
        lern_core::dialog::Stop::Ablehnung => StopGrund::Refusal,
        lern_core::dialog::Stop::Anders(a) => StopGrund::Andere(a.clone()),
    };

    let (erste, mut kosten) = anbieter::bezahlt_mit_kern(
        anbieter,
        vault,
        kern,
        "tutor",
        prompt.version,
        kern.sitzung(),
        &bitte,
        0,
        None,
        &mut |d: &str| ausgabe.stueck(d),
        &mut warnungen,
    )
    .await?;
    let warmer_praefix = erste.verbrauch.tokens_cache_lesen.unwrap_or(0)
        + erste.verbrauch.tokens_cache_schreiben.unwrap_or(0);

    let Some(w) = erste
        .aufrufe
        .first()
        .filter(|_| erste.stop == lern_core::dialog::Stop::Werkzeug)
    else {
        let abgelehnt = erste.stop == lern_core::dialog::Stop::Ablehnung;
        return Ok(TutorAntwort {
            text: ausgabe.ende(),
            abgelehnt,
            hinweis_angeboten: None,
            applet_angeboten: None,
            stop: stop_zu_grund(&erste.stop),
            kosten_usd: kosten,
            warnungen,
            modell: gemeldet(&erste.modell),
        });
    };

    let ergebnis = match w.name.as_str() {
        ki::WERKZEUG_HINWEIS => kern.hinweis_anbieten(),
        ki::WERKZEUG_APPLET => {
            let gesperrt = ki::AppletSperre {
                wette_aktiv: kern.wette_aktiv(),
                frage_offen: kern.frage_offen(),
            };
            ki::applet_anbieten(&katalog, &w.eingabe, kern.stufe(), gesperrt)
        }
        _ => ki::Werkzeugergebnis {
            text: format!("Unbekanntes Werkzeug {}.", w.name),
            fehler: true,
            angeboten: None,
            applet: None,
        },
    };
    let hinweis_angeboten = ergebnis.angeboten;
    let applet_angeboten = ergebnis
        .applet
        .as_ref()
        .and_then(|k| katalog.iter().find(|a| &a.key == k).cloned());
    if ausgabe.zuschnitt.voll() {
        // The answer is already as long as it may get: a second, paid round
        // would only be cut away. The offer stands.
        return Ok(TutorAntwort {
            text: ausgabe.ende(),
            abgelehnt: false,
            hinweis_angeboten,
            applet_angeboten,
            stop: stop_zu_grund(&erste.stop),
            kosten_usd: kosten,
            warnungen,
            modell: gemeldet(&erste.modell),
        });
    }
    // Every tool call needs its result; only the first one is answered.
    let ergebnisse: Vec<lern_core::dialog::Teil> = erste
        .aufrufe
        .iter()
        .map(|a| {
            let (inhalt, fehler) = if a.id == w.id {
                (ergebnis.text.clone(), ergebnis.fehler)
            } else {
                ("Nur ein Werkzeug pro Zug.".to_string(), true)
            };
            lern_core::dialog::Teil::Ergebnis {
                id: a.id.clone(),
                text: inhalt,
                fehler,
            }
        })
        .collect();
    let mut modell_teile = Vec::new();
    if !erste.text.is_empty() {
        modell_teile.push(lern_core::dialog::Teil::Text(erste.text.clone()));
    }
    for a in &erste.aufrufe {
        modell_teile.push(lern_core::dialog::Teil::Aufruf(a.clone()));
    }
    bitte.nachrichten.push(lern_core::dialog::Nachricht {
        rolle: lern_core::dialog::Rolle::Modell,
        teile: modell_teile,
        roh: erste.roh.clone(),
    });
    bitte.nachrichten.push(lern_core::dialog::Nachricht {
        rolle: lern_core::dialog::Rolle::Nutzer,
        teile: ergebnisse,
        roh: None,
    });
    // At most one round: the second call may not use tools again.
    bitte.wahl = lern_core::dialog::Wahl::Keine;
    ausgabe.trenner = true;

    let (zweite, k) = match anbieter::bezahlt_mit_kern(
        anbieter,
        vault,
        kern,
        "tutor",
        prompt.version,
        kern.sitzung(),
        &bitte,
        warmer_praefix,
        None,
        &mut |d: &str| ausgabe.stueck(d),
        &mut warnungen,
    )
    .await
    {
        Ok(z) => z,
        Err(e) => {
            // The first round is paid and the offer stands; losing both over
            // a failed follow-up would only cost the learner.
            warnungen.push(format!("Die zweite Runde ging nicht: {e}"));
            return Ok(TutorAntwort {
                text: ausgabe.ende(),
                abgelehnt: false,
                hinweis_angeboten,
                applet_angeboten,
                stop: stop_zu_grund(&erste.stop),
                kosten_usd: kosten,
                warnungen,
                modell: gemeldet(&erste.modell),
            });
        }
    };
    kosten += k;
    let abgelehnt = zweite.stop == lern_core::dialog::Stop::Ablehnung;
    Ok(TutorAntwort {
        text: ausgabe.ende(),
        abgelehnt,
        hinweis_angeboten,
        applet_angeboten,
        stop: stop_zu_grund(&zweite.stop),
        kosten_usd: kosten,
        warnungen,
        modell: gemeldet(&zweite.modell),
    })
}

/// The text side of a turn: both rounds go through one cut, so the limit
/// holds for the whole answer.
pub(crate) struct Ausgabe<'a> {
    pub(crate) zuschnitt: Zuschnitt,
    pub(crate) text: &'a mut (dyn FnMut(&str) + Send),
    /// A second round starts on a new line once it has text.
    pub(crate) trenner: bool,
}

impl Ausgabe<'_> {
    /// Goes straight to the stream, outside the cut.
    pub(crate) fn vorspann(&mut self, text: &str) {
        (self.text)(text);
    }

    pub(crate) fn stueck(&mut self, delta: &str) {
        if delta.is_empty() {
            return;
        }
        if std::mem::take(&mut self.trenner) && !self.zuschnitt.leer() {
            let s = self.zuschnitt.stueck("\n");
            if !s.is_empty() {
                (self.text)(&s);
            }
        }
        let s = self.zuschnitt.stueck(delta);
        if !s.is_empty() {
            (self.text)(&s);
        }
    }

    /// Final text; whatever was not streamed yet (a held-back last word)
    /// goes out now, so a front end that only listens to the stream sees it too.
    pub(crate) fn ende(self) -> String {
        let (text, nachtrag) = self.zuschnitt.ende();
        if !nachtrag.is_empty() {
            (self.text)(&nachtrag);
        }
        text
    }
}

fn json_bytes(v: &Value) -> u64 {
    match v {
        Value::Null => 4,
        Value::Bool(true) => 4,
        Value::Bool(false) => 5,
        Value::Number(n) => {
            if let Some(u) = n.as_u64() {
                if u == 0 {
                    1
                } else {
                    u64::from(u.ilog10()) + 1
                }
            } else if let Some(i) = n.as_i64() {
                u64::from(i.unsigned_abs().ilog10()) + 2
            } else {
                8
            }
        }
        Value::String(s) => (s.len() as u64).saturating_add(2),
        Value::Array(items) => {
            let inhalt = items
                .iter()
                .fold(0u64, |acc, item| acc.saturating_add(json_bytes(item)));
            2u64.saturating_add(inhalt)
                .saturating_add(items.len().saturating_sub(1) as u64)
        }
        Value::Object(map) => {
            let inhalt = map.iter().fold(0u64, |acc, (k, val)| {
                acc.saturating_add(k.len() as u64)
                    .saturating_add(3)
                    .saturating_add(json_bytes(val))
            });
            2u64.saturating_add(inhalt)
                .saturating_add(map.len().saturating_sub(1) as u64)
        }
    }
}

fn nachricht_bytes(m: &Value, fotos: &mut u64) -> u64 {
    let Some(map) = m.as_object() else {
        return json_bytes(m);
    };
    let inhalt = map.iter().fold(0u64, |acc, (k, val)| {
        let wert_bytes = if k == "content" {
            if let Some(items) = val.as_array() {
                let mut behalten = 0u64;
                let mut sum = 0u64;
                for item in items {
                    if item.get("type").and_then(Value::as_str) == Some("image") {
                        *fotos = fotos.saturating_add(1);
                    } else {
                        behalten = behalten.saturating_add(1);
                        sum = sum.saturating_add(json_bytes(item));
                    }
                }
                2u64.saturating_add(sum)
                    .saturating_add(behalten.saturating_sub(1))
            } else {
                json_bytes(val)
            }
        } else {
            json_bytes(val)
        };
        acc.saturating_add(k.len() as u64)
            .saturating_add(3)
            .saturating_add(wert_bytes)
    });
    2u64.saturating_add(inhalt)
        .saturating_add(map.len().saturating_sub(1) as u64)
}

/// Input tokens of a request. A photo counts by what it costs, not by the length of its
/// base64: that would look like hundreds of thousands of tokens and stop a call that fits.
pub(crate) fn schaetze_anfrage(anfrage: &Anfrage) -> u64 {
    let mut fotos = 0u64;
    let nachrichten_bytes = if anfrage.messages.is_empty() {
        2u64
    } else {
        let inhalt = anfrage.messages.iter().fold(0u64, |acc, m| {
            acc.saturating_add(nachricht_bytes(m, &mut fotos))
        });
        2u64.saturating_add(inhalt)
            .saturating_add(anfrage.messages.len().saturating_sub(1) as u64)
    };
    let tools_bytes = anfrage.tools.as_ref().map_or(0, json_bytes);
    ki::schaetze_tokens(&anfrage.system)
        .saturating_add(nachrichten_bytes.div_ceil(2))
        .saturating_add(tools_bytes.div_ceil(2))
        .saturating_add(fotos.saturating_mul(lern_core::korrektur::FOTO_TOKENS))
}

/// Closes a reservation with what the call really used, for every kind of call and provider.
pub(crate) fn abrechnen<K: TutorKern>(
    vault: &Vault,
    kern: &mut K,
    modell: &str,
    reserviert: lern_core::Id,
    gemeldet: Result<(String, Verbrauch), &HttpFehler>,
    aufruf: &dyn Fn(String, Verbrauch) -> Aufruf,
    warnungen: &mut Vec<String>,
) -> f64 {
    let verbrauch = match gemeldet {
        Ok(v) => Some(v),
        // Provably not billed: never sent, or rejected by status.
        Err(
            HttpFehler::KeineVerbindung(_)
            | HttpFehler::Unberechtigt
            | HttpFehler::Guthaben
            | HttpFehler::ModellUnbekannt
            | HttpFehler::ZuViele { .. }
            | HttpFehler::Server { .. }
            | HttpFehler::Anfrage { .. }
            | HttpFehler::Einrichtung(_)
            | HttpFehler::Motor(_),
        ) => Some((modell.to_string(), Verbrauch::default())),
        // Broken after the call started: worst case known from message_start.
        Err(e @ (HttpFehler::Stream { .. } | HttpFehler::Api { .. })) => {
            e.verbrauch().map(|v| (modell.to_string(), v))
        }
        // Possibly billed without any count (timeout, cut before
        // message_start): the reservation stays open with the worst case.
        Err(HttpFehler::Netz(_)) => None,
    };
    let Some((modell, verbrauch)) = verbrauch else {
        return 0.0;
    };
    let a = aufruf(modell, verbrauch);
    // The call is paid for; a failing log must not throw the answer away.
    // An unclosed reservation still counts with its worst case.
    if let Err(e) = ki::schreibe_ausgabe(vault, reserviert, &a) {
        warnungen.push(format!("Ausgabe nicht abgeschlossen: {e}"));
    }
    if let Err(e) = kern.tutor_protokollieren(&a) {
        warnungen.push(format!("Tutor-Ereignis nicht geschrieben: {e}"));
    }
    a.kosten_usd()
}

#[cfg(test)]
pub(crate) const TEST_SERVER_TIMEOUT: Duration = Duration::from_secs(5);

/// Bounds an async wait in a local test mock server so a broken client never hangs the suite.
#[cfg(test)]
pub(crate) async fn test_timeout<T>(schritt: &str, fut: impl std::future::Future<Output = T>) -> T {
    tokio::time::timeout(TEST_SERVER_TIMEOUT, fut)
        .await
        .unwrap_or_else(|_| panic!("test server timed out: {schritt}"))
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use super::{
        build_http_client, cached_http_client, http_client_mit, ist_loopback, HttpFehler,
        HTTP2_KEEP_ALIVE_INTERVAL, HTTP_POOL_IDLE_TIMEOUT,
    };

    #[test]
    fn loopback_hosts_are_detected_without_matching_remote_urls() {
        assert!(ist_loopback("http://127.0.0.1:8080/v1/messages"));
        assert!(ist_loopback("http://localhost:3000"));
        assert!(ist_loopback("http://LOCALHOST/v1"));
        assert!(ist_loopback("http://[::1]:9000"));
        assert!(!ist_loopback("https://api.anthropic.com"));
        assert!(!ist_loopback("https://127.0.0.1.example.com"));
        assert!(!ist_loopback("not a url"));
    }

    #[test]
    fn client_cache_reuses_same_key_and_separates_timeout_and_proxy_mode() {
        let cache = Mutex::new(HashMap::new());
        let builds = AtomicUsize::new(0);
        let fetch = |lesen: Duration, ohne_proxy: bool| {
            cached_http_client(&cache, (lesen, ohne_proxy), || {
                builds.fetch_add(1, Ordering::SeqCst);
                build_http_client(lesen, ohne_proxy)
            })
        };

        fetch(Duration::from_secs(60), false).unwrap();
        fetch(Duration::from_secs(60), false).unwrap();
        assert_eq!(builds.load(Ordering::SeqCst), 1);

        // Different read timeout builds a separate client.
        fetch(Duration::from_secs(120), false).unwrap();
        fetch(Duration::from_secs(120), false).unwrap();
        assert_eq!(builds.load(Ordering::SeqCst), 2);

        // Same timeout with loopback no-proxy mode builds a separate client.
        fetch(Duration::from_secs(60), true).unwrap();
        fetch(Duration::from_secs(60), true).unwrap();
        assert_eq!(builds.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn client_cache_does_not_cache_build_errors_and_survives_poisoned_mutex() {
        let cache = Arc::new(Mutex::new(HashMap::new()));
        let key = (Duration::from_secs(30), false);
        let builds = AtomicUsize::new(0);

        let err = cached_http_client(&cache, key, || {
            builds.fetch_add(1, Ordering::SeqCst);
            Err(HttpFehler::Einrichtung("boom".into()))
        });
        assert!(matches!(err, Err(HttpFehler::Einrichtung(_))));
        assert_eq!(builds.load(Ordering::SeqCst), 1);

        // Next call retries building and caches the successful client.
        cached_http_client(&cache, key, || {
            builds.fetch_add(1, Ordering::SeqCst);
            build_http_client(key.0, key.1)
        })
        .unwrap();
        assert_eq!(builds.load(Ordering::SeqCst), 2);

        // Poison the mutex and ensure subsequent lookups still succeed from cache.
        let poisoned = Arc::clone(&cache);
        let _ = std::thread::spawn(move || {
            let _guard = poisoned.lock().unwrap();
            panic!("poison cache mutex");
        })
        .join();
        assert!(cache.is_poisoned());

        cached_http_client(&cache, key, || {
            builds.fetch_add(1, Ordering::SeqCst);
            build_http_client(key.0, key.1)
        })
        .unwrap();
        assert_eq!(builds.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn http_client_mit_builds_for_remote_and_loopback_urls() {
        http_client_mit("https://api.anthropic.com", Duration::from_secs(60)).unwrap();
        http_client_mit("http://127.0.0.1:8080", Duration::from_secs(60)).unwrap();
    }

    #[test]
    fn http_client_uses_keep_alive_and_pool_idle_settings() {
        assert_eq!(HTTP_POOL_IDLE_TIMEOUT, Duration::from_secs(300));
        assert_eq!(HTTP2_KEEP_ALIVE_INTERVAL, Duration::from_secs(20));
        build_http_client(Duration::from_secs(60), false).unwrap();
        build_http_client(Duration::from_secs(60), true).unwrap();
    }

    #[test]
    fn canary_bf_t01_body_marks_last_tool_and_splits_regie_kopf_out_of_cached_system() {
        use lern_core::didaktik_policy::REGIE_KOPF;
        use lern_core::skills::ANSICHT_KOPF;
        use serde_json::json;

        let client = super::Client::neu("sk-test", super::Konfig::default()).unwrap();
        let ephemeral = json!({"type": "ephemeral"});
        let tools = json!([
            {"name": "alpha", "description": "a", "input_schema": {"type": "object"}},
            {"name": "beta", "description": "b", "input_schema": {"type": "object"}}
        ]);

        let system = format!("Feste Regeln.\n\n{REGIE_KOPF}\nPhase 1/5{ANSICHT_KOPF}Brett 1");
        let body = client.body_mit_aufwand(
            &super::Anfrage {
                system: system.clone(),
                messages: vec![json!({"role": "user", "content": "Hi"})],
                tools: Some(tools.clone()),
                tool_choice: Some(json!({"type": "auto"})),
            },
            Some("medium"),
        );

        let body_tools = body["tools"].as_array().unwrap();
        assert!(body_tools[0].get("cache_control").is_none());
        assert_eq!(body_tools[1]["cache_control"], ephemeral);

        let blocks = body["system"].as_array().unwrap();
        assert_eq!(blocks.len(), 2);
        for b in blocks {
            if b.get("cache_control").is_some() {
                let t = b["text"].as_str().unwrap();
                assert!(
                    !t.contains(REGIE_KOPF),
                    "cached block contains REGIE_KOPF: {t}"
                );
                assert!(
                    !t.contains(ANSICHT_KOPF),
                    "cached block contains ANSICHT_KOPF: {t}"
                );
            }
        }
        assert_eq!(
            format!(
                "{}{}",
                blocks[0]["text"].as_str().unwrap(),
                blocks[1]["text"].as_str().unwrap()
            ),
            system
        );

        // Even when system starts directly with REGIE_KOPF, no cached system block carries it.
        let nur_regie = client.body_mit_aufwand(
            &super::Anfrage {
                system: format!("{REGIE_KOPF}\nPhase 1/5"),
                messages: vec![json!({"role": "user", "content": "Hi"})],
                tools: Some(tools),
                tool_choice: Some(json!({"type": "auto"})),
            },
            None,
        );
        if let Some(arr) = nur_regie["system"].as_array() {
            for b in arr {
                if b.get("cache_control").is_some() {
                    assert!(!b["text"].as_str().unwrap().contains(REGIE_KOPF));
                }
            }
        }
    }

    #[test]
    fn schaetze_anfrage_sums_bytes_directly_and_counts_images_as_foto_tokens() {
        use lern_core::korrektur::FOTO_TOKENS;
        use serde_json::json;

        let basis = super::Anfrage {
            system: "Feste Regeln für den Physik-Tutor.".into(),
            messages: vec![
                json!({"role": "user", "content": [{"type": "text", "text": "Erkläre Impuls."}]}),
                json!({"role": "assistant", "content": "Der Impuls ist p = m v."}),
            ],
            tools: Some(json!([
                {"name": "suche", "description": "Sucht im Vault", "input_schema": {"type": "object", "required": ["q"], "additionalProperties": false}}
            ])),
            tool_choice: Some(json!({"type": "auto"})),
        };
        let ohne_bild = super::schaetze_anfrage(&basis);
        let erwartet = lern_core::ki::schaetze_tokens(&basis.system)
            + lern_core::ki::schaetze_tokens(
                &serde_json::Value::from(basis.messages.clone()).to_string(),
            )
            + lern_core::ki::schaetze_tokens(&basis.tools.as_ref().unwrap().to_string());
        // Direct byte summation matches exact JSON length for unescaped strings.
        assert_eq!(ohne_bild, erwartet);

        let mut mit_bild = basis.clone();
        mit_bild.messages[0]["content"]
            .as_array_mut()
            .unwrap()
            .push(json!({
                "type": "image",
                "source": {"type": "base64", "media_type": "image/png", "data": "A".repeat(120_000)}
            }));
        assert_eq!(super::schaetze_anfrage(&mit_bild), ohne_bild + FOTO_TOKENS);
    }
}
