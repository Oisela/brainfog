//! Fast Gemini Decision-Model Router before the deterministic Live-Assembler (#2636).
//!
//! Primary path (when enabled, within KI-Budget, and a direct Gemini API key is configured):
//! Google's Decisions API (`POST /v1beta/decisions`, `gemini-decision-2`), cleanly falling back
//! to a lightweight structured JSON classifier on Gemini Flash-Lite (`thinkingLevel: "minimal"`).
//! Secondary path (when no direct Gemini API key is configured, but an OpenRouter key is):
//! OpenRouter (`POST /api/v1/chat/completions`, `google/gemini-decision-2`). Both paths enforce
//! the same strict 800 ms total timeout and >= 0.70 confidence threshold.
//!
//! Fail-safe fallback (always): without an API key, when disabled, when KI-Budget blocks the
//! call, or on timeout / network / HTTP / parse errors, the router falls back silently to
//! `lern_core::decision_router::heuristik_waehlen` (0 ms overhead when inactive or budget-blocked),
//! never blocking or slowing down the live tutor.

use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use lern_core::decision_router::{
    bewerte_benchmark, classifier_prompt, heuristik_waehlen, logge_entscheidung,
    normalisiere_decision, parse_roh_antwort, BenchmarkAuswertung, BenchmarkFall, Entscheidung,
    EntscheidungsQuelle, RohEntscheidung, KATALOG, KONFIDENZ_SCHWELLE, STANDARD_DECISION_MODELL,
    STANDARD_FLASH_LITE_MODELL, STANDARD_OPENROUTER_DECISION_MODELL, STANDARD_TIMEOUT_MS,
};
use lern_core::ki::{self, Aufruf, Verbrauch};
use lern_core::{Id, Vault};
use serde_json::{json, Value};

use crate::gemini::GEMINI_URL;
use crate::openai::{OPENROUTER_REFERER, OPENROUTER_TITLE, OPENROUTER_URL};
use crate::{geheime_kopfzeile, http_client_mit, HttpFehler};

/// Output token budget for the tiny structured JSON decision response (`thinkingLevel: "minimal"`
/// may count minimal thinking tokens against `maxOutputTokens`).
const DECISION_MAX_OUTPUT_TOKENS: u32 = 256;
/// Purpose label logged in `ausgaben/` for paid decision-router calls.
pub const AUSGABEN_ZWECK: &str = "decision_router";
/// Duration to skip an endpoint in-process after it was not there (HTTP 404/405/501) or used up the
/// whole deadline: a slow network must not cost every tutor turn the full 800 ms (HOT2710).
const AUSFALL_TTL: Duration = Duration::from_secs(600);
const DECISIONS_ANWEISUNG: &str = "Wähle genau eine passende Live-Assembler-Vorlage für diese \
    Physik-Anfrage. Wähle 'neutral', wenn die Anfrage mehrdeutig, rein organisatorisch oder ohne \
    klare Vorlage ist. Achte auf den Fachkontext (z. B. Matrix-/lineare Abbildung != Optik-Strahlengang; \
    thermodynamisches Potential/Phasenübergang != Quanten-Potentialtopf/Welle).";

/// Endpoint tried by [`DecisionTransport`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecisionEndpunkt {
    /// Primary Google Decisions API (`POST /v1beta/decisions`, `gemini-decision-2`).
    DecisionsApi,
    /// Fallback fast structured classifier on Gemini Flash-Lite (`:generateContent`).
    FlashLite,
    /// OpenRouter structured classifier (`POST /api/v1/chat/completions`, `google/gemini-decision-2`).
    OpenRouter,
}

/// One remote decision response including optional provider token usage for `ausgaben/`.
#[derive(Debug, Clone, PartialEq)]
pub struct TransportAntwort {
    pub roh: RohEntscheidung,
    pub verbrauch: Option<Verbrauch>,
    pub modell: Option<String>,
}

impl From<RohEntscheidung> for TransportAntwort {
    fn from(roh: RohEntscheidung) -> Self {
        Self {
            roh,
            verbrauch: None,
            modell: None,
        }
    }
}

/// Transport error for one remote decision attempt; always handled by falling back cleanly.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DecisionTransportFehler {
    #[error("HTTP {status}")]
    Http { status: u16 },
    #[error("Netzfehler: {0}")]
    Netz(String),
    #[error("Ungültige Antwort: {0}")]
    UngueltigeAntwort(String),
}

/// Configuration for [`DecisionRouter`], [`GeminiDecisionTransport`], and [`OpenRouterDecisionTransport`].
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionRouterKonfig {
    /// Base URL without trailing slash (replaced by local mock servers in tests).
    pub basis_url: String,
    /// Primary Decisions API (or OpenRouter) model ID.
    pub decision_modell: String,
    /// Fast fallback classifier model ID (direct Gemini path only).
    pub flash_lite_modell: String,
    /// Strict end-to-end deadline covering all remote attempts.
    pub timeout: Duration,
    /// Confidence threshold in `[0.0, 1.0]`; decisions below this map to `neutral`.
    pub schwelle: f64,
    /// Settings switch; when `false`, skips network immediately (0 ms).
    pub aktiviert: bool,
    /// Connection `id` from `verbindungen.json` for per-connection KI-Budget & `ausgaben/` booking.
    pub verbindung: Option<String>,
}

impl Default for DecisionRouterKonfig {
    fn default() -> Self {
        Self {
            basis_url: GEMINI_URL.into(),
            decision_modell: STANDARD_DECISION_MODELL.into(),
            flash_lite_modell: STANDARD_FLASH_LITE_MODELL.into(),
            timeout: Duration::from_millis(STANDARD_TIMEOUT_MS),
            schwelle: KONFIDENZ_SCHWELLE,
            aktiviert: true,
            verbindung: None,
        }
    }
}

impl DecisionRouterKonfig {
    /// Default configuration targeting OpenRouter with `google/gemini-decision-2`.
    pub fn openrouter() -> Self {
        Self {
            basis_url: OPENROUTER_URL.into(),
            decision_modell: STANDARD_OPENROUTER_DECISION_MODELL.into(),
            ..Self::default()
        }
    }
}

/// Replaceable transport for remote decision calls (enables deterministic CI mocks).
pub trait DecisionTransport: Send + Sync {
    /// Ordered endpoints attempted by this transport within the router deadline.
    fn endpunkte(&self) -> &'static [DecisionEndpunkt] {
        &[DecisionEndpunkt::DecisionsApi, DecisionEndpunkt::FlashLite]
    }

    fn entscheide<'a>(
        &'a self,
        endpunkt: DecisionEndpunkt,
        anfrage: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<TransportAntwort, DecisionTransportFehler>> + Send + 'a>>;
}

fn ausfall_speicher() -> &'static Mutex<HashMap<(String, String), Instant>> {
    static SPEICHER: OnceLock<Mutex<HashMap<(String, String), Instant>>> = OnceLock::new();
    SPEICHER.get_or_init(|| Mutex::new(HashMap::new()))
}

fn pausiert(basis_url: &str, modell: &str) -> bool {
    let schluessel = (
        basis_url.trim_end_matches('/').to_string(),
        modell.to_string(),
    );
    let mut map = ausfall_speicher().lock().unwrap_or_else(|e| e.into_inner());
    match map.get(&schluessel).copied() {
        Some(seit) if seit.elapsed() < AUSFALL_TTL => true,
        Some(_) => {
            map.remove(&schluessel);
            false
        }
        None => false,
    }
}

fn merke_ausfall(basis_url: &str, modell: &str) {
    let schluessel = (
        basis_url.trim_end_matches('/').to_string(),
        modell.to_string(),
    );
    ausfall_speicher()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(schluessel, Instant::now());
}

fn ist_dauerhafter_endpunkt_fehler(err: &DecisionTransportFehler) -> bool {
    matches!(
        err,
        DecisionTransportFehler::Http {
            status: 404 | 405 | 501
        }
    )
}

/// HTTP transport talking to Google's Decisions API with Gemini Flash-Lite structured fallback.
#[derive(Clone)]
pub struct GeminiDecisionTransport {
    http: reqwest::Client,
    konfig: DecisionRouterKonfig,
    api_key: String,
}

/// Never prints the API key.
impl std::fmt::Debug for GeminiDecisionTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiDecisionTransport")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .finish()
    }
}

impl GeminiDecisionTransport {
    pub fn neu(api_key: &str, konfig: DecisionRouterKonfig) -> Result<Self, HttpFehler> {
        // Validate key header upfront so malformed keys never trigger network calls.
        geheime_kopfzeile(api_key)?;
        let http = http_client_mit(&konfig.basis_url, konfig.timeout)?;
        Ok(Self {
            http,
            konfig,
            api_key: api_key.to_string(),
        })
    }

    fn key_header(&self) -> Result<reqwest::header::HeaderValue, DecisionTransportFehler> {
        geheime_kopfzeile(&self.api_key).map_err(|e| DecisionTransportFehler::Netz(e.to_string()))
    }

    /// Google Decisions API (`POST /v1beta/decisions`) request body with sorted criteria keys.
    fn decisions_body(&self, anfrage: &str) -> Value {
        let kriterien: BTreeMap<&str, String> = KATALOG
            .iter()
            .map(|e| (e.id, format!("{}: {}", e.titel, e.wann)))
            .collect();
        json!({
            "model": self.konfig.decision_modell,
            "input": anfrage,
            "questions": {
                "vorlage": {
                    "type": "choice",
                    "instructions": DECISIONS_ANWEISUNG,
                    "criteria": kriterien,
                }
            }
        })
    }

    /// Gemini 3.5 Flash-Lite structured JSON classifier (`thinkingLevel: "minimal"`, no `thinkingBudget`).
    fn flash_lite_body(anfrage: &str) -> Value {
        let erlaubte_ids: Vec<&str> = KATALOG.iter().map(|e| e.id).collect();
        json!({
            "contents": [
                {
                    "role": "user",
                    "parts": [{ "text": classifier_prompt(anfrage) }]
                }
            ],
            "generationConfig": {
                "temperature": 0.0,
                "maxOutputTokens": DECISION_MAX_OUTPUT_TOKENS,
                "responseMimeType": "application/json",
                "responseSchema": {
                    "type": "OBJECT",
                    "properties": {
                        "vorlage": {
                            "type": "STRING",
                            "enum": erlaubte_ids,
                        },
                        "konfidenz": {
                            "type": "NUMBER",
                        }
                    },
                    "required": ["vorlage", "konfidenz"]
                },
                "thinkingConfig": {
                    "thinkingLevel": "minimal"
                }
            }
        })
    }

    async fn sende_json(
        &self,
        url: String,
        body: Value,
    ) -> Result<TransportAntwort, DecisionTransportFehler> {
        let antwort = self
            .http
            .post(url)
            .header("x-goog-api-key", self.key_header()?)
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(|e| DecisionTransportFehler::Netz(e.without_url().to_string()))?;
        let status = antwort.status().as_u16();
        if !antwort.status().is_success() {
            return Err(DecisionTransportFehler::Http { status });
        }
        let text = antwort
            .text()
            .await
            .map_err(|e| DecisionTransportFehler::Netz(e.without_url().to_string()))?;
        extrahiere_transport_antwort(&text)
            .ok_or_else(|| DecisionTransportFehler::UngueltigeAntwort("nicht lesbar".into()))
    }
}

impl DecisionTransport for GeminiDecisionTransport {
    fn entscheide<'a>(
        &'a self,
        endpunkt: DecisionEndpunkt,
        anfrage: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<TransportAntwort, DecisionTransportFehler>> + Send + 'a>>
    {
        let basis = self.konfig.basis_url.trim_end_matches('/');
        let (url, body) = match endpunkt {
            DecisionEndpunkt::DecisionsApi | DecisionEndpunkt::OpenRouter => (
                format!("{basis}/v1beta/decisions"),
                self.decisions_body(anfrage),
            ),
            DecisionEndpunkt::FlashLite => (
                format!(
                    "{basis}/v1beta/models/{}:generateContent",
                    self.konfig.flash_lite_modell
                ),
                Self::flash_lite_body(anfrage),
            ),
        };
        Box::pin(self.sende_json(url, body))
    }
}

/// HTTP transport talking to OpenRouter (`POST /api/v1/chat/completions`) with
/// `google/gemini-decision-2` within the same 800 ms deadline and confidence threshold.
#[derive(Clone)]
pub struct OpenRouterDecisionTransport {
    http: reqwest::Client,
    konfig: DecisionRouterKonfig,
    api_key: String,
}

/// Never prints the API key.
impl std::fmt::Debug for OpenRouterDecisionTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenRouterDecisionTransport")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .finish()
    }
}

impl OpenRouterDecisionTransport {
    pub fn neu(api_key: &str, konfig: DecisionRouterKonfig) -> Result<Self, HttpFehler> {
        // Validate authorization header upfront so malformed keys never trigger network calls.
        geheime_kopfzeile(&format!("Bearer {api_key}"))?;
        let http = http_client_mit(&konfig.basis_url, konfig.timeout)?;
        Ok(Self {
            http,
            konfig,
            api_key: api_key.to_string(),
        })
    }

    fn auth_header(&self) -> Result<reqwest::header::HeaderValue, DecisionTransportFehler> {
        geheime_kopfzeile(&format!("Bearer {}", self.api_key))
            .map_err(|e| DecisionTransportFehler::Netz(e.to_string()))
    }

    fn chat_completions_url(&self) -> String {
        let basis = self.konfig.basis_url.trim_end_matches('/');
        if basis.ends_with("/v1") {
            format!("{basis}/chat/completions")
        } else {
            format!("{basis}/v1/chat/completions")
        }
    }

    fn chat_body(&self, anfrage: &str) -> Value {
        let erlaubte_ids: Vec<&str> = KATALOG.iter().map(|e| e.id).collect();
        json!({
            "model": self.konfig.decision_modell,
            "temperature": 0.0,
            "max_tokens": DECISION_MAX_OUTPUT_TOKENS,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "decision_router",
                    "strict": true,
                    "schema": {
                        "type": "object",
                        "properties": {
                            "vorlage": {
                                "type": "string",
                                "enum": erlaubte_ids,
                            },
                            "konfidenz": {
                                "type": "number",
                            }
                        },
                        "required": ["vorlage", "konfidenz"],
                        "additionalProperties": false
                    }
                }
            },
            "messages": [
                {
                    "role": "user",
                    "content": classifier_prompt(anfrage)
                }
            ]
        })
    }

    async fn sende_json(
        &self,
        url: String,
        body: Value,
    ) -> Result<TransportAntwort, DecisionTransportFehler> {
        let antwort = self
            .http
            .post(url)
            .header("authorization", self.auth_header()?)
            .header("http-referer", OPENROUTER_REFERER)
            .header("x-title", OPENROUTER_TITLE)
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(|e| DecisionTransportFehler::Netz(e.without_url().to_string()))?;
        let status = antwort.status().as_u16();
        if !antwort.status().is_success() {
            return Err(DecisionTransportFehler::Http { status });
        }
        let text = antwort
            .text()
            .await
            .map_err(|e| DecisionTransportFehler::Netz(e.without_url().to_string()))?;
        extrahiere_transport_antwort(&text)
            .ok_or_else(|| DecisionTransportFehler::UngueltigeAntwort("nicht lesbar".into()))
    }
}

impl DecisionTransport for OpenRouterDecisionTransport {
    fn endpunkte(&self) -> &'static [DecisionEndpunkt] {
        &[DecisionEndpunkt::OpenRouter]
    }

    fn entscheide<'a>(
        &'a self,
        _endpunkt: DecisionEndpunkt,
        anfrage: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<TransportAntwort, DecisionTransportFehler>> + Send + 'a>>
    {
        let url = self.chat_completions_url();
        let body = self.chat_body(anfrage);
        Box::pin(self.sende_json(url, body))
    }
}

fn verbrauch_aus_json(wert: &Value) -> Option<Verbrauch> {
    if let Some(u) = wert.get("usageMetadata").filter(|u| u.is_object()) {
        let prompt = u["promptTokenCount"].as_u64().unwrap_or(0);
        let cached = u["cachedContentTokenCount"].as_u64();
        let candidates = u["candidatesTokenCount"].as_u64().unwrap_or(0);
        let thoughts = u["thoughtsTokenCount"].as_u64();
        return Some(Verbrauch {
            tokens_ein: prompt.saturating_sub(cached.unwrap_or(0)),
            tokens_aus: candidates.saturating_add(thoughts.unwrap_or(0)),
            tokens_cache_lesen: cached,
            tokens_cache_schreiben: None,
            tokens_denken: thoughts,
        });
    }
    let u = wert.get("usage").filter(|u| u.is_object())?;
    let ein = u
        .get("totalInputTokens")
        .or_else(|| u.get("total_input_tokens"))
        .or_else(|| u.get("prompt_tokens"))
        .or_else(|| u.get("input_tokens"))
        .and_then(Value::as_u64);
    let aus = u
        .get("totalOutputTokens")
        .or_else(|| u.get("total_output_tokens"))
        .or_else(|| u.get("completion_tokens"))
        .or_else(|| u.get("output_tokens"))
        .and_then(Value::as_u64);
    if ein.is_none() && aus.is_none() {
        return None;
    }
    Some(Verbrauch {
        tokens_ein: ein.unwrap_or(0),
        tokens_aus: aus.unwrap_or(0),
        ..Verbrauch::default()
    })
}

fn max_output_tokens(endpunkt: DecisionEndpunkt) -> u64 {
    match endpunkt {
        // Google's Decisions API produces 0 output tokens.
        DecisionEndpunkt::DecisionsApi => 0,
        DecisionEndpunkt::FlashLite | DecisionEndpunkt::OpenRouter => {
            u64::from(DECISION_MAX_OUTPUT_TOKENS)
        }
    }
}

fn fallback_output_tokens(endpunkt: DecisionEndpunkt) -> u64 {
    match endpunkt {
        DecisionEndpunkt::DecisionsApi => 0,
        DecisionEndpunkt::FlashLite | DecisionEndpunkt::OpenRouter => 64,
    }
}

/// Parses a direct Decisions API JSON body (`answers.vorlage.{choice,confidence}`), a Gemini
/// `generateContent` candidate payload (skipping `thought: true` parts), or an OpenAI/OpenRouter
/// `chat/completions` message payload, extracting optional usage metadata.
fn extrahiere_transport_antwort(body: &str) -> Option<TransportAntwort> {
    let wert: Value = serde_json::from_str(body).ok()?;
    let verbrauch = verbrauch_aus_json(&wert);
    let modell = wert
        .get("modelVersion")
        .or_else(|| wert.get("model"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(direkt) = parse_roh_antwort(body) {
        return Some(TransportAntwort {
            roh: direkt,
            verbrauch,
            modell,
        });
    }
    let text = wert
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(Value::as_array)
        .map(|parts| {
            parts
                .iter()
                .filter(|p| p["thought"].as_bool() != Some(true))
                .filter_map(|p| p.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        })
        .or_else(|| {
            let content = wert
                .get("choices")?
                .get(0)?
                .get("message")?
                .get("content")?;
            if let Some(s) = content.as_str() {
                return Some(s.to_string());
            }
            content.as_array().map(|parts| {
                parts
                    .iter()
                    .filter_map(|p| p.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join("")
            })
        })?;
    let roh = parse_roh_antwort(&text)?;
    Some(TransportAntwort {
        roh,
        verbrauch,
        modell,
    })
}

fn schaetze_input_tokens(anfrage: &str) -> u64 {
    (classifier_prompt(anfrage).len() as u64).div_ceil(4)
}

/// Closes a `ki::reserviere` booking on timeout or future cancellation so an aborted decision
/// call does not leave a worst-case `zustand: "offen"` entry behind (analogous to `anbieter::Offen`).
struct OffeneReservierung<'a> {
    vault: &'a Vault,
    id: Option<Id>,
    aufruf: Aufruf,
}

impl OffeneReservierung<'_> {
    fn schliesse(mut self, modell: Option<String>, verbrauch: Option<Verbrauch>) {
        if let Some(m) = modell {
            self.aufruf.modell = m;
        }
        if let Some(v) = verbrauch {
            self.aufruf.verbrauch = v;
        }
        if let Some(id) = self.id.take() {
            let _ = ki::schreibe_ausgabe(self.vault, id, &self.aufruf);
        }
    }
}

impl Drop for OffeneReservierung<'_> {
    fn drop(&mut self) {
        if let Some(id) = self.id.take() {
            let _ = ki::schreibe_ausgabe(self.vault, id, &self.aufruf);
        }
    }
}

/// Fail-safe Decision-Model Router placed in front of the deterministic Live-Assembler.
pub struct DecisionRouter<T: DecisionTransport = GeminiDecisionTransport> {
    transport: Option<T>,
    konfig: DecisionRouterKonfig,
}

impl<T: DecisionTransport> DecisionRouter<T> {
    pub fn neu(transport: Option<T>, konfig: DecisionRouterKonfig) -> Self {
        Self { transport, konfig }
    }

    /// Whether remote decision routing is active (switch on and transport available).
    pub fn ist_aktiv(&self) -> bool {
        self.konfig.aktiviert && self.transport.is_some()
    }

    fn endpunkte(&self, transport: &T) -> Vec<DecisionEndpunkt> {
        transport
            .endpunkte()
            .iter()
            .copied()
            .filter(|e| !pausiert(&self.konfig.basis_url, self.modell_fuer(*e)))
            .collect()
    }

    fn modell_fuer(&self, endpunkt: DecisionEndpunkt) -> &str {
        match endpunkt {
            DecisionEndpunkt::DecisionsApi | DecisionEndpunkt::OpenRouter => {
                &self.konfig.decision_modell
            }
            DecisionEndpunkt::FlashLite => &self.konfig.flash_lite_modell,
        }
    }

    /// Selects a catalog ID + confidence before the Live-Assembler (without vault budget booking;
    /// use [`waehle_mit_budget`](Self::waehle_mit_budget) or [`waehle_und_logge`](Self::waehle_und_logge)
    /// for production calls).
    pub async fn waehle(&self, anfrage: &str) -> Entscheidung {
        self.waehle_intern(None, anfrage).await
    }

    /// Like [`waehle`](Self::waehle), enforcing KI-Budget via `ki::reserviere` before each paid
    /// remote attempt and settling actual usage in `ausgaben/` via `ki::schreibe_ausgabe`.
    /// When the budget blocks a call, falls back immediately with 0 ms overhead and no network call.
    pub async fn waehle_mit_budget(&self, vault: &Vault, anfrage: &str) -> Entscheidung {
        self.waehle_intern(Some(vault), anfrage).await
    }

    async fn waehle_intern(&self, vault: Option<&Vault>, anfrage: &str) -> Entscheidung {
        let Some(transport) = self.transport.as_ref().filter(|_| self.konfig.aktiviert) else {
            return heuristik_waehlen(anfrage);
        };
        if anfrage.trim().is_empty() {
            return heuristik_waehlen(anfrage);
        }

        let start = Instant::now();
        let schwelle = self.konfig.schwelle;
        let geschaetzt_ein = vault.map_or(0, |_| schaetze_input_tokens(anfrage));
        let endpunkte = self.endpunkte(transport);
        let mut zuletzt = None;

        let ergebnis = tokio::time::timeout(self.konfig.timeout, async {
            for endpunkt in endpunkte {
                let modell = self.modell_fuer(endpunkt);
                let reservierung = match vault {
                    Some(v) => {
                        let Ok(id) = ki::reserviere(
                            v,
                            AUSGABEN_ZWECK,
                            modell,
                            1,
                            geschaetzt_ein,
                            max_output_tokens(endpunkt),
                            None,
                            self.konfig.verbindung.as_deref(),
                        ) else {
                            // Budget (total or connection) or missing device: stop remote attempts at once.
                            break;
                        };
                        Some(OffeneReservierung {
                            vault: v,
                            id: Some(id),
                            aufruf: Aufruf {
                                zweck: AUSGABEN_ZWECK.into(),
                                modell: modell.to_string(),
                                prompt_version: 1,
                                verbrauch: Verbrauch {
                                    tokens_ein: geschaetzt_ein,
                                    tokens_aus: fallback_output_tokens(endpunkt),
                                    ..Verbrauch::default()
                                },
                                sitzung: None,
                                verbindung: self.konfig.verbindung.clone(),
                            },
                        })
                    }
                    None => None,
                };
                zuletzt = Some(endpunkt);
                match transport.entscheide(endpunkt, anfrage).await {
                    Ok(antwort) => {
                        if let Some(guard) = reservierung {
                            guard.schliesse(antwort.modell, antwort.verbrauch);
                        }
                        let ms = elapsed_ms(start);
                        if let Some(ent) = normalisiere_decision(antwort.roh, schwelle, ms) {
                            return Some(ent);
                        }
                    }
                    Err(err) => {
                        if matches!(
                            endpunkt,
                            DecisionEndpunkt::DecisionsApi | DecisionEndpunkt::OpenRouter
                        ) && ist_dauerhafter_endpunkt_fehler(&err)
                        {
                            merke_ausfall(&self.konfig.basis_url, &self.konfig.decision_modell);
                        }
                        if let Some(guard) = reservierung {
                            // Unparseable 200 OK still spent tokens; HTTP/network rejection did not.
                            let verbrauch = match err {
                                DecisionTransportFehler::UngueltigeAntwort(_) => None,
                                DecisionTransportFehler::Http { .. }
                                | DecisionTransportFehler::Netz(_) => Some(Verbrauch::default()),
                            };
                            guard.schliesse(None, verbrauch);
                        }
                    }
                }
            }
            None
        })
        .await;

        match ergebnis {
            Ok(Some(entscheidung)) => return entscheidung,
            Ok(None) => {}
            // The endpoint that was running ate the deadline; skip it next time.
            Err(_) => {
                if let Some(e) = zuletzt {
                    merke_ausfall(&self.konfig.basis_url, self.modell_fuer(e));
                }
            }
        }
        let mut fallback = heuristik_waehlen(anfrage);
        fallback.ms = if zuletzt.is_some() {
            elapsed_ms(start)
        } else {
            0
        };
        fallback.quelle = EntscheidungsQuelle::Heuristik;
        fallback
    }

    /// Runs [`waehle_mit_budget`](Self::waehle_mit_budget) and appends a telemetry line to `.lern/app.log`.
    pub async fn waehle_und_logge(&self, vault: &Vault, anfrage: &str) -> Entscheidung {
        let entscheidung = self.waehle_mit_budget(vault, anfrage).await;
        logge_entscheidung(vault, &entscheidung);
        entscheidung
    }
}

impl DecisionRouter<GeminiDecisionTransport> {
    /// Builds a router from an optional Gemini API key.
    /// Without a key, when disabled, or on client setup error, returns an inactive 0-ms fallback router.
    pub fn mit_gemini_key(api_key: Option<&str>, konfig: DecisionRouterKonfig) -> Self {
        if !konfig.aktiviert {
            return Self::neu(None, konfig);
        }
        let key = api_key.map(str::trim).filter(|k| !k.is_empty());
        let transport = key.and_then(|k| GeminiDecisionTransport::neu(k, konfig.clone()).ok());
        Self::neu(transport, konfig)
    }
}

impl DecisionRouter<OpenRouterDecisionTransport> {
    /// Builds a router from an optional OpenRouter API key (`google/gemini-decision-2`).
    /// Without a key, when disabled, or on client setup error, returns an inactive 0-ms fallback router.
    pub fn mit_openrouter_key(api_key: Option<&str>, konfig: DecisionRouterKonfig) -> Self {
        if !konfig.aktiviert {
            return Self::neu(None, konfig);
        }
        let key = api_key.map(str::trim).filter(|k| !k.is_empty());
        let transport = key.and_then(|k| OpenRouterDecisionTransport::neu(k, konfig.clone()).ok());
        Self::neu(transport, konfig)
    }
}

fn elapsed_ms(start: Instant) -> u64 {
    start.elapsed().as_millis().min(u128::from(u64::MAX)) as u64
}

/// Side-by-side Old (keyword heuristic) vs. New (Decision-Router) benchmark comparison.
#[derive(Debug, Clone, PartialEq)]
pub struct BenchmarkVergleich {
    pub alt: BenchmarkAuswertung,
    pub neu: BenchmarkAuswertung,
}

/// Runs both the deterministic keyword heuristic (Alt) and `router` (Neu) across all `faelle`.
pub async fn fuehre_benchmark_aus<T: DecisionTransport>(
    router: &DecisionRouter<T>,
    faelle: &[BenchmarkFall],
) -> BenchmarkVergleich {
    let alt_entscheidungen: Vec<Entscheidung> = faelle
        .iter()
        .map(|f| heuristik_waehlen(f.anfrage))
        .collect();
    let mut neu_entscheidungen = Vec::with_capacity(faelle.len());
    for fall in faelle {
        neu_entscheidungen.push(router.waehle(fall.anfrage).await);
    }
    BenchmarkVergleich {
        alt: bewerte_benchmark(faelle, &alt_entscheidungen),
        neu: bewerte_benchmark(faelle, &neu_entscheidungen),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use lern_core::decision_router::{BENCHMARK_FAELLE, NEUTRAL_ID};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    struct MockTransport {
        delay: Duration,
        decisions_antworten: BTreeMap<String, Result<TransportAntwort, DecisionTransportFehler>>,
        flash_antworten: BTreeMap<String, Result<TransportAntwort, DecisionTransportFehler>>,
        aufrufe: Arc<AtomicUsize>,
    }

    impl MockTransport {
        fn mit_antworten(
            decisions: BTreeMap<String, Result<RohEntscheidung, DecisionTransportFehler>>,
            flash: BTreeMap<String, Result<RohEntscheidung, DecisionTransportFehler>>,
            delay: Duration,
        ) -> Self {
            Self {
                delay,
                decisions_antworten: decisions
                    .into_iter()
                    .map(|(k, v)| (k, v.map(TransportAntwort::from)))
                    .collect(),
                flash_antworten: flash
                    .into_iter()
                    .map(|(k, v)| (k, v.map(TransportAntwort::from)))
                    .collect(),
                aufrufe: Arc::new(AtomicUsize::new(0)),
            }
        }
    }

    impl DecisionTransport for MockTransport {
        fn entscheide<'a>(
            &'a self,
            endpunkt: DecisionEndpunkt,
            anfrage: &'a str,
        ) -> Pin<
            Box<dyn Future<Output = Result<TransportAntwort, DecisionTransportFehler>> + Send + 'a>,
        > {
            let delay = self.delay;
            let ergebnis = match endpunkt {
                DecisionEndpunkt::DecisionsApi | DecisionEndpunkt::OpenRouter => {
                    self.decisions_antworten.get(anfrage).cloned()
                }
                DecisionEndpunkt::FlashLite => self.flash_antworten.get(anfrage).cloned(),
            }
            .unwrap_or(Err(DecisionTransportFehler::Http { status: 404 }));
            let aufrufe = Arc::clone(&self.aufrufe);
            Box::pin(async move {
                aufrufe.fetch_add(1, Ordering::SeqCst);
                if !delay.is_zero() {
                    tokio::time::sleep(delay).await;
                }
                ergebnis
            })
        }
    }

    fn isolierte_konfig(tag: &str) -> DecisionRouterKonfig {
        DecisionRouterKonfig {
            basis_url: format!("http://mock-{tag}.invalid"),
            ..DecisionRouterKonfig::default()
        }
    }

    #[tokio::test]
    async fn missing_api_key_falls_back_immediately_with_zero_ms_overhead() {
        let router = DecisionRouter::mit_gemini_key(None, isolierte_konfig("missing-key"));
        assert!(!router.ist_aktiv());

        let start = Instant::now();
        let ent = router.waehle("Sammellinse Brennpunkt Strahlengang").await;
        assert!(start.elapsed() < Duration::from_millis(500));
        assert_eq!(ent.vorlage, "strahlengang");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ent.ms, 0);

        let leer_key = DecisionRouter::mit_gemini_key(Some("   "), isolierte_konfig("empty-key"));
        assert!(!leer_key.ist_aktiv());

        let or_fehlt = DecisionRouter::mit_openrouter_key(None, DecisionRouterKonfig::openrouter());
        assert!(!or_fehlt.ist_aktiv());
        let or_leer =
            DecisionRouter::mit_openrouter_key(Some("  "), DecisionRouterKonfig::openrouter());
        assert!(!or_leer.ist_aktiv());
    }

    #[tokio::test]
    async fn disabled_switch_skips_transport_completely() {
        let mock = MockTransport::mit_antworten(BTreeMap::new(), BTreeMap::new(), Duration::ZERO);
        let zaehler = Arc::clone(&mock.aufrufe);
        let konfig = DecisionRouterKonfig {
            aktiviert: false,
            ..isolierte_konfig("disabled")
        };
        let router = DecisionRouter::neu(Some(mock), konfig);
        assert!(!router.ist_aktiv());

        let ent = router.waehle("Sammellinse Brennpunkt").await;
        assert_eq!(zaehler.load(Ordering::SeqCst), 0);
        assert_eq!(ent.vorlage, "strahlengang");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ent.ms, 0);
    }

    #[tokio::test]
    async fn strict_800ms_timeout_aborts_slow_transport_and_falls_back_to_heuristic() {
        let mut antworten = BTreeMap::new();
        antworten.insert(
            "Sammellinse Brennpunkt".to_string(),
            Ok(RohEntscheidung {
                vorlage: "matrix-abbildung".into(),
                konfidenz: 0.99,
            }),
        );
        let mock =
            MockTransport::mit_antworten(antworten, BTreeMap::new(), Duration::from_millis(2_500));
        let konfig = isolierte_konfig("timeout-800");
        assert_eq!(konfig.timeout, Duration::from_millis(800));
        let router = DecisionRouter::neu(Some(mock), konfig);

        let start = Instant::now();
        let ent = router.waehle("Sammellinse Brennpunkt").await;
        let dauer = start.elapsed();

        assert!(
            dauer >= Duration::from_millis(750) && dauer < Duration::from_millis(2_000),
            "expected ~800 ms timeout abort before 2500 ms mock sleep, took {dauer:?}"
        );
        assert_eq!(ent.vorlage, "strahlengang");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Heuristik);
        assert!(
            ent.ms >= 750,
            "expected logged fallback duration, got {}",
            ent.ms
        );
    }

    #[tokio::test]
    async fn a_hanging_endpoint_costs_the_deadline_once_and_not_every_turn() {
        let mock = MockTransport::mit_antworten(
            BTreeMap::new(),
            BTreeMap::new(),
            Duration::from_millis(2_500),
        );
        let zaehler = Arc::clone(&mock.aufrufe);
        let konfig = DecisionRouterKonfig {
            timeout: Duration::from_millis(100),
            ..isolierte_konfig("hanging-pause")
        };
        let router = DecisionRouter::neu(Some(mock), konfig);

        // Decisions API, then Flash-Lite: each eats one deadline and is skipped from then on.
        for _ in 0..2 {
            assert!(router.waehle("Sammellinse Brennpunkt").await.ms >= 90);
        }
        for _ in 0..5 {
            let ent = router.waehle("Sammellinse Brennpunkt").await;
            assert_eq!((ent.ms, ent.vorlage.as_str()), (0, "strahlengang"));
        }
        assert_eq!(zaehler.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn hanging_fallback_pauses_fallback_instead_of_primary_after_transient_error() {
        struct Primary500ThenSlowFallback;
        impl DecisionTransport for Primary500ThenSlowFallback {
            fn entscheide<'a>(
                &'a self,
                endpunkt: DecisionEndpunkt,
                _anfrage: &'a str,
            ) -> Pin<
                Box<
                    dyn Future<Output = Result<TransportAntwort, DecisionTransportFehler>>
                        + Send
                        + 'a,
                >,
            > {
                Box::pin(async move {
                    match endpunkt {
                        DecisionEndpunkt::DecisionsApi | DecisionEndpunkt::OpenRouter => {
                            Err(DecisionTransportFehler::Http { status: 500 })
                        }
                        DecisionEndpunkt::FlashLite => {
                            tokio::time::sleep(Duration::from_millis(2_500)).await;
                            Err(DecisionTransportFehler::Netz("timeout".into()))
                        }
                    }
                })
            }
        }
        let konfig = DecisionRouterKonfig {
            timeout: Duration::from_millis(100),
            ..isolierte_konfig("hanging-fallback")
        };
        let router = DecisionRouter::neu(Some(Primary500ThenSlowFallback), konfig.clone());
        assert!(router.waehle("Sammellinse Brennpunkt").await.ms >= 90);
        assert!(!pausiert(&konfig.basis_url, &konfig.decision_modell));
        assert!(pausiert(&konfig.basis_url, &konfig.flash_lite_modell));
    }

    #[tokio::test]
    async fn confidence_below_0_70_returns_neutral_and_never_falls_back_to_heuristic() {
        let anfrage = "Sammellinse Brennpunkt";
        let mut antworten = BTreeMap::new();
        antworten.insert(
            anfrage.to_string(),
            Ok(RohEntscheidung {
                vorlage: "strahlengang".into(),
                konfidenz: 0.69,
            }),
        );
        let mock = MockTransport::mit_antworten(antworten, BTreeMap::new(), Duration::ZERO);
        let router = DecisionRouter::neu(Some(mock), isolierte_konfig("conf-below-070"));

        let ent = router.waehle(anfrage).await;
        assert_eq!(ent.vorlage, NEUTRAL_ID);
        assert!((ent.konfidenz - 0.69).abs() < 1e-9);
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);
    }

    #[tokio::test]
    async fn primary_failure_falls_back_to_flash_lite_then_heuristic_on_double_failure() {
        let anfrage = "Thermodynamische Potentiale: freie Energie";
        let mut decisions = BTreeMap::new();
        decisions.insert(
            anfrage.to_string(),
            Err(DecisionTransportFehler::Http { status: 404 }),
        );
        let mut flash = BTreeMap::new();
        flash.insert(
            anfrage.to_string(),
            Ok(RohEntscheidung {
                vorlage: "herleitung-fluss".into(),
                konfidenz: 0.88,
            }),
        );
        let mock = MockTransport::mit_antworten(decisions, flash, Duration::ZERO);
        let zaehler = Arc::clone(&mock.aufrufe);
        let router = DecisionRouter::neu(Some(mock), isolierte_konfig("primary-404-cache"));

        let ent = router.waehle(anfrage).await;
        assert_eq!(zaehler.load(Ordering::SeqCst), 2);
        assert_eq!(ent.vorlage, "herleitung-fluss");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);

        // Second call skips the cached-unavailable primary endpoint and goes straight to Flash-Lite.
        let ent2 = router.waehle(anfrage).await;
        assert_eq!(zaehler.load(Ordering::SeqCst), 3);
        assert_eq!(ent2.vorlage, "herleitung-fluss");

        // When both endpoints return invalid catalog IDs or HTTP errors, heuristic fallback runs.
        let mut bad = BTreeMap::new();
        bad.insert(
            "Sammellinse Brennpunkt".to_string(),
            Ok(RohEntscheidung {
                vorlage: "fantasie-vorlage".into(),
                konfidenz: 0.99,
            }),
        );
        let kaputt_mock = MockTransport::mit_antworten(bad, BTreeMap::new(), Duration::ZERO);
        let kaputt_router =
            DecisionRouter::neu(Some(kaputt_mock), isolierte_konfig("double-failure"));
        let fallback = kaputt_router.waehle("Sammellinse Brennpunkt").await;
        assert_eq!(fallback.vorlage, "strahlengang");
        assert_eq!(fallback.quelle, EntscheidungsQuelle::Heuristik);
    }

    #[tokio::test]
    async fn benchmark_suite_compares_old_heuristic_vs_new_decision_router() {
        let mut decisions = BTreeMap::new();
        for fall in BENCHMARK_FAELLE {
            decisions.insert(
                fall.anfrage.to_string(),
                Ok(RohEntscheidung {
                    vorlage: fall.erwartet[0].to_string(),
                    konfidenz: if fall.erwartet[0] == NEUTRAL_ID {
                        0.84
                    } else {
                        0.92
                    },
                }),
            );
        }
        let mock = MockTransport::mit_antworten(decisions, BTreeMap::new(), Duration::ZERO);
        let router = DecisionRouter::neu(Some(mock), isolierte_konfig("benchmark"));

        let vergleich = fuehre_benchmark_aus(&router, BENCHMARK_FAELLE).await;
        assert_eq!(vergleich.alt.gesamt, BENCHMARK_FAELLE.len());
        assert_eq!(vergleich.neu.gesamt, BENCHMARK_FAELLE.len());
        assert!(
            vergleich.neu.treffer > vergleich.alt.treffer,
            "expected decision router ({}/{}) to outperform keyword heuristic ({}/{})",
            vergleich.neu.treffer,
            vergleich.neu.gesamt,
            vergleich.alt.treffer,
            vergleich.alt.gesamt,
        );
        assert_eq!(vergleich.neu.treffer, BENCHMARK_FAELLE.len());
        assert_eq!(vergleich.neu.verboten_treffer, 0);
        assert_eq!(vergleich.neu.neutral_treffer, vergleich.neu.neutral_gesamt);
        assert!(
            vergleich.alt.verboten_treffer > 0,
            "baseline heuristic must fail on at least one polysemy/ambiguous case"
        );
        assert!(vergleich.neu.p95_ms < STANDARD_TIMEOUT_MS);
    }

    #[tokio::test]
    async fn http_transport_uses_google_decisions_api_schema_directly() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let gesehen: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
        let gesehen_srv = Arc::clone(&gesehen);

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 32 * 1024];
            let n = sock.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let erste_zeile = req.lines().next().unwrap_or_default().to_string();
            gesehen_srv.lock().unwrap().push((erste_zeile, req));

            let body = json!({
                "answers": {
                    "vorlage": {
                        "choice": "matrix-abbildung",
                        "confidence": 0.96,
                        "probabilities": {
                            "matrix-abbildung": 0.96,
                            "neutral": 0.04
                        }
                    }
                },
                "usage": {
                    "totalInputTokens": 420,
                    "totalOutputTokens": 0
                }
            })
            .to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
        });

        let konfig = DecisionRouterKonfig {
            basis_url: format!("http://{addr}"),
            verbindung: Some("g1".into()),
            ..DecisionRouterKonfig::default()
        };
        let router = DecisionRouter::mit_gemini_key(Some("test-gemini-secret"), konfig);
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();

        let ent = router
            .waehle_und_logge(
                &v,
                "Spiegelabbildung als orthogonale Matrix in der Mechanik",
            )
            .await;
        server.await.unwrap();

        assert_eq!(ent.vorlage, "matrix-abbildung");
        assert!((ent.konfidenz - 0.96).abs() < 1e-9);
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);

        let anfragen = gesehen.lock().unwrap();
        assert_eq!(anfragen.len(), 1);
        assert!(
            anfragen[0].0.starts_with("POST /v1beta/decisions HTTP/"),
            "{}",
            anfragen[0].0
        );
        let (_, body_text) = anfragen[0].1.split_once("\r\n\r\n").unwrap();
        let req_json: Value = serde_json::from_str(body_text).unwrap();
        assert_eq!(req_json["model"], "gemini-decision-2");
        assert_eq!(req_json["model"], STANDARD_DECISION_MODELL);
        assert_eq!(
            req_json["input"],
            "Spiegelabbildung als orthogonale Matrix in der Mechanik"
        );
        assert_eq!(req_json["questions"]["vorlage"]["type"], "choice");
        assert!(req_json["questions"]["vorlage"]["instructions"]
            .as_str()
            .is_some_and(|s| !s.is_empty()));
        let kriterien = req_json["questions"]["vorlage"]["criteria"]
            .as_object()
            .unwrap();
        assert_eq!(kriterien.len(), KATALOG.len());
        assert!(kriterien.contains_key("neutral"));
        assert!(kriterien.contains_key("matrix-abbildung"));

        // Exact Decisions API cost booked into `ausgaben/` under connection `g1` (0 output tokens).
        let erwartet = Verbrauch {
            tokens_ein: 420,
            tokens_aus: 0,
            ..Verbrauch::default()
        }
        .kosten_usd(STANDARD_DECISION_MODELL);
        assert!((ki::ausgegeben_usd(&v).unwrap() - erwartet).abs() < 1e-12);
        let ausgaben = lern_core::log::read_all(&v.path(ki::ORDNER_AUSGABEN)).unwrap();
        assert!(ausgaben.events.iter().any(|e| {
            e["zustand"] == "offen"
                && e["zweck"] == AUSGABEN_ZWECK
                && e["modell"] == STANDARD_DECISION_MODELL
                && e["tokens_aus"] == 0
        }));
        assert!(ausgaben.events.iter().any(|e| {
            e["zustand"] == "fertig"
                && e["zweck"] == AUSGABEN_ZWECK
                && e["verbindung"] == "g1"
                && e["tokens_ein"] == 420
                && e["tokens_aus"] == 0
        }));
    }

    #[test]
    fn verbrauch_aus_json_parses_decisions_usage_camel_and_snake_case() {
        let camel = verbrauch_aus_json(&json!({
            "usage": { "totalInputTokens": 510, "totalOutputTokens": 0 }
        }))
        .unwrap();
        assert_eq!(camel.tokens_ein, 510);
        assert_eq!(camel.tokens_aus, 0);

        let snake = verbrauch_aus_json(&json!({
            "usage": { "total_input_tokens": 333, "total_output_tokens": 0 }
        }))
        .unwrap();
        assert_eq!(snake.tokens_ein, 333);
        assert_eq!(snake.tokens_aus, 0);

        let openrouter = verbrauch_aus_json(&json!({
            "usage": { "prompt_tokens": 480, "completion_tokens": 18 }
        }))
        .unwrap();
        assert_eq!(openrouter.tokens_ein, 480);
        assert_eq!(openrouter.tokens_aus, 18);

        assert!(verbrauch_aus_json(&json!({ "usage": {} })).is_none());
    }

    #[tokio::test]
    async fn openrouter_http_transport_uses_google_gemini_decision_2_books_usage_and_redacts_key() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let gesehen: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
        let gesehen_srv = Arc::clone(&gesehen);

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 32 * 1024];
            let n = sock.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let erste_zeile = req.lines().next().unwrap_or_default().to_string();
            gesehen_srv.lock().unwrap().push((erste_zeile, req));

            let body = json!({
                "model": "google/gemini-decision-2",
                "choices": [{
                    "message": {
                        "role": "assistant",
                        "content": r#"{"vorlage":"matrix-abbildung","konfidenz":0.93}"#
                    }
                }],
                "usage": {
                    "prompt_tokens": 460,
                    "completion_tokens": 16
                }
            })
            .to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
        });

        let konfig = DecisionRouterKonfig {
            basis_url: format!("http://{addr}/api/v1"),
            verbindung: Some("or1".into()),
            ..DecisionRouterKonfig::openrouter()
        };
        assert_eq!(konfig.decision_modell, "google/gemini-decision-2");
        assert_eq!(konfig.timeout, Duration::from_millis(STANDARD_TIMEOUT_MS));
        let router = DecisionRouter::mit_openrouter_key(Some("sk-or-secret"), konfig);
        assert!(router.ist_aktiv());

        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();

        let ent = router
            .waehle_und_logge(
                &v,
                "Spiegelabbildung als orthogonale Matrix in der Mechanik",
            )
            .await;
        server.await.unwrap();

        assert_eq!(ent.vorlage, "matrix-abbildung");
        assert!((ent.konfidenz - 0.93).abs() < 1e-9);
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);

        let anfragen = gesehen.lock().unwrap();
        assert_eq!(anfragen.len(), 1);
        assert!(
            anfragen[0]
                .0
                .starts_with("POST /api/v1/chat/completions HTTP/"),
            "{}",
            anfragen[0].0
        );
        let lower = anfragen[0].1.to_ascii_lowercase();
        assert!(lower.contains("authorization: bearer sk-or-secret"));
        assert!(lower.contains(&format!(
            "http-referer: {}",
            OPENROUTER_REFERER.to_ascii_lowercase()
        )));
        assert!(lower.contains(&format!(
            "x-title: {}",
            OPENROUTER_TITLE.to_ascii_lowercase()
        )));

        let (_, body_text) = anfragen[0].1.split_once("\r\n\r\n").unwrap();
        let req_json: Value = serde_json::from_str(body_text).unwrap();
        assert_eq!(req_json["model"], STANDARD_OPENROUTER_DECISION_MODELL);
        assert_eq!(req_json["response_format"]["type"], "json_schema");
        assert_eq!(req_json["messages"][0]["role"], "user");

        // Exact OpenRouter cost booked into `ausgaben/` under `decision_router` and `or1`.
        let erwartet = Verbrauch {
            tokens_ein: 460,
            tokens_aus: 16,
            ..Verbrauch::default()
        }
        .kosten_usd(STANDARD_OPENROUTER_DECISION_MODELL);
        assert!((ki::ausgegeben_usd(&v).unwrap() - erwartet).abs() < 1e-12);
        let ausgaben = lern_core::log::read_all(&v.path(ki::ORDNER_AUSGABEN)).unwrap();
        assert!(ausgaben.events.iter().any(|e| {
            e["zustand"] == "fertig"
                && e["zweck"] == AUSGABEN_ZWECK
                && e["verbindung"] == "or1"
                && e["modell"] == STANDARD_OPENROUTER_DECISION_MODELL
                && e["tokens_ein"] == 460
                && e["tokens_aus"] == 16
        }));

        // Debug output must redact the OpenRouter API key.
        let transport = OpenRouterDecisionTransport::neu(
            "sk-or-super-secret",
            DecisionRouterKonfig::openrouter(),
        )
        .unwrap();
        assert!(!format!("{transport:?}").contains("sk-or-super-secret"));
    }

    #[tokio::test]
    async fn openrouter_404_pauses_endpoint_and_falls_back_silently_to_heuristic() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            hits_srv.fetch_add(1, Ordering::SeqCst);
            let mut buf = vec![0u8; 8 * 1024];
            let _ = sock.read(&mut buf).await;
            let body = r#"{"error":{"message":"model not found"}}"#;
            let resp = format!(
                "HTTP/1.1 404 Not Found\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        });

        let konfig = DecisionRouterKonfig {
            basis_url: format!("http://{addr}/api/v1"),
            verbindung: Some("or-404".into()),
            ..DecisionRouterKonfig::openrouter()
        };
        let router = DecisionRouter::mit_openrouter_key(Some("sk-or-test"), konfig);
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();

        let ent1 = router
            .waehle_mit_budget(&v, "Sammellinse Brennpunkt Strahlengang")
            .await;
        server.await.unwrap();
        assert_eq!(ent1.vorlage, "strahlengang");
        assert_eq!(ent1.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ki::ausgegeben_usd(&v).unwrap(), 0.0);

        // Second call skips the paused OpenRouter endpoint immediately (0 ms, no second request).
        let ent2 = router
            .waehle_mit_budget(&v, "Sammellinse Brennpunkt Strahlengang")
            .await;
        assert_eq!(ent2.vorlage, "strahlengang");
        assert_eq!(ent2.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ent2.ms, 0);
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn primary_http_403_is_not_cached_across_calls() {
        let anfrage = "Thermodynamische Potentiale: freie Energie";
        let mut decisions = BTreeMap::new();
        decisions.insert(
            anfrage.to_string(),
            Err(DecisionTransportFehler::Http { status: 403 }),
        );
        let mut flash = BTreeMap::new();
        flash.insert(
            anfrage.to_string(),
            Ok(RohEntscheidung {
                vorlage: "herleitung-fluss".into(),
                konfidenz: 0.88,
            }),
        );
        let mock = MockTransport::mit_antworten(decisions, flash, Duration::ZERO);
        let zaehler = Arc::clone(&mock.aufrufe);
        let router = DecisionRouter::neu(Some(mock), isolierte_konfig("primary-403-no-cache"));

        let ent1 = router.waehle(anfrage).await;
        let ent2 = router.waehle(anfrage).await;
        assert_eq!(ent1.vorlage, "herleitung-fluss");
        assert_eq!(ent2.vorlage, "herleitung-fluss");
        // Both calls try DecisionsApi + FlashLite (403 is key-dependent, never cached globally).
        assert_eq!(zaehler.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn http_transport_falls_back_to_flash_lite_with_thinking_level_skips_thoughts_and_books_usage(
    ) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let gesehen: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
        let gesehen_srv = Arc::clone(&gesehen);

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 32 * 1024];
                let n = sock.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let erste_zeile = req.lines().next().unwrap_or_default().to_string();
                gesehen_srv
                    .lock()
                    .unwrap()
                    .push((erste_zeile.clone(), req.clone()));

                let (status, body) = if erste_zeile.contains("/v1beta/decisions") {
                    ("404 Not Found", r#"{"error":{"code":404}}"#.to_string())
                } else {
                    (
                        "200 OK",
                        json!({
                            "modelVersion": "gemini-3.5-flash-lite",
                            "candidates": [{
                                "content": {
                                    "parts": [
                                        {
                                            "thought": true,
                                            "text": "Nachdenken: nicht strahlengang, sondern matrix-abbildung {\"vorlage\":\"strahlengang\",\"konfidenz\":0.1}"
                                        },
                                        {
                                            "text": r#"{"vorlage":"matrix-abbildung","konfidenz":0.94}"#
                                        }
                                    ]
                                }
                            }],
                            "usageMetadata": {
                                "promptTokenCount": 520,
                                "candidatesTokenCount": 18,
                                "thoughtsTokenCount": 12
                            }
                        })
                        .to_string(),
                    )
                };
                let resp = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                sock.write_all(resp.as_bytes()).await.unwrap();
            }
        });

        let konfig = DecisionRouterKonfig {
            basis_url: format!("http://{addr}"),
            verbindung: Some("g-flash".into()),
            ..DecisionRouterKonfig::default()
        };
        let router = DecisionRouter::mit_gemini_key(Some("test-gemini-secret"), konfig);
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();

        let ent = router
            .waehle_und_logge(
                &v,
                "Spiegelabbildung als orthogonale Matrix in der Mechanik",
            )
            .await;
        server.await.unwrap();

        assert_eq!(ent.vorlage, "matrix-abbildung");
        assert!((ent.konfidenz - 0.94).abs() < 1e-9);
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);

        let log = lern_core::applog::letzte(&v, 2);
        assert_eq!(log.len(), 1);
        assert!(
            log[0].contains("Decision-Router: vorlage=matrix-abbildung konfidenz=0.94")
                && log[0].contains("quelle=decision"),
            "{log:?}"
        );

        let anfragen = gesehen.lock().unwrap();
        assert_eq!(anfragen.len(), 2);
        assert!(anfragen[0].0.starts_with("POST /v1beta/decisions HTTP/"));
        assert!(anfragen[1]
            .0
            .contains("/v1beta/models/gemini-3.5-flash-lite:generateContent"));
        for (zeile, roh) in anfragen.iter() {
            assert!(!zeile.contains("test-gemini-secret"), "key leaked in URL");
            assert!(
                roh.to_ascii_lowercase()
                    .contains("x-goog-api-key: test-gemini-secret"),
                "missing x-goog-api-key header"
            );
        }
        assert!(
            anfragen[1].1.contains("\"thinkingLevel\":\"minimal\""),
            "Flash-Lite must use thinkingLevel, not thinkingBudget"
        );
        assert!(!anfragen[1].1.contains("thinkingBudget"));
        assert!(anfragen[1].1.contains("\"neutral\""));

        // Exact Flash-Lite token usage booked into `ausgaben/` (404 primary closed at 0 cost).
        let erwartet = Verbrauch {
            tokens_ein: 520,
            tokens_aus: 30,
            tokens_denken: Some(12),
            ..Verbrauch::default()
        }
        .kosten_usd("gemini-3.5-flash-lite");
        assert!((ki::ausgegeben_usd(&v).unwrap() - erwartet).abs() < 1e-12);

        // Debug representation must redact the API key.
        let transport =
            GeminiDecisionTransport::neu("super-secret-key", DecisionRouterKonfig::default())
                .unwrap();
        assert!(!format!("{transport:?}").contains("super-secret-key"));
    }

    #[tokio::test]
    async fn exhausted_ki_budget_or_connection_limit_blocks_remote_call_with_zero_ms_heuristic() {
        let mut antworten = BTreeMap::new();
        antworten.insert(
            "Sammellinse Brennpunkt".to_string(),
            Ok(RohEntscheidung {
                vorlage: "matrix-abbildung".into(),
                konfidenz: 0.99,
            }),
        );
        let mock = MockTransport::mit_antworten(antworten, BTreeMap::new(), Duration::ZERO);
        let zaehler = Arc::clone(&mock.aufrufe);
        let konfig = DecisionRouterKonfig {
            verbindung: Some("g1".into()),
            ..isolierte_konfig("budget-block")
        };
        let router = DecisionRouter::neu(Some(mock), konfig);

        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        ki::setze_budget_verbindung(&v, "g1", Some(0.0)).unwrap();

        let ent = router.waehle_und_logge(&v, "Sammellinse Brennpunkt").await;
        assert_eq!(zaehler.load(Ordering::SeqCst), 0, "must not hit transport");
        assert_eq!(ent.vorlage, "strahlengang");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ent.ms, 0);
        assert_eq!(ki::ausgegeben_usd(&v).unwrap(), 0.0);
    }

    #[tokio::test]
    async fn timeout_and_external_drop_close_budget_reservation_without_open_leak() {
        let anfrage = "Sammellinse Brennpunkt";
        let geschaetzt = schaetze_input_tokens(anfrage);

        // 1) Internal router timeout drops the inner future while transport is pending.
        let mock = MockTransport::mit_antworten(
            BTreeMap::new(),
            BTreeMap::new(),
            Duration::from_millis(500),
        );
        let konfig = DecisionRouterKonfig {
            timeout: Duration::from_millis(40),
            verbindung: Some("g-timeout".into()),
            ..isolierte_konfig("timeout-budget-drop")
        };
        let router = DecisionRouter::neu(Some(mock), konfig);
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();

        let ent = router.waehle_mit_budget(&v, anfrage).await;
        assert_eq!(ent.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ent.vorlage, "strahlengang");

        let ausgaben = lern_core::log::read_all(&v.path(ki::ORDNER_AUSGABEN)).unwrap();
        let offen: Vec<_> = ausgaben
            .events
            .iter()
            .filter(|e| e["zustand"] == "offen")
            .collect();
        let fertig: Vec<_> = ausgaben
            .events
            .iter()
            .filter(|e| e["zustand"] == "fertig")
            .collect();
        assert_eq!(offen.len(), 1, "expected 1 reservation: {ausgaben:?}");
        assert_eq!(
            fertig.len(),
            1,
            "timeout must close reservation instead of leaking open entry: {ausgaben:?}"
        );
        assert_eq!(offen[0]["aufruf"], fertig[0]["aufruf"]);
        assert_eq!(fertig[0]["tokens_ein"], geschaetzt);
        assert_eq!(fertig[0]["tokens_aus"], 0);
        assert_eq!(fertig[0]["verbindung"], "g-timeout");

        // 2) Caller drops the waehle_mit_budget future externally before the router timeout.
        let mock2 = MockTransport::mit_antworten(
            BTreeMap::new(),
            BTreeMap::new(),
            Duration::from_millis(500),
        );
        let konfig2 = DecisionRouterKonfig {
            timeout: Duration::from_millis(5_000),
            verbindung: Some("g-cancel".into()),
            ..isolierte_konfig("external-drop-budget")
        };
        let router2 = DecisionRouter::neu(Some(mock2), konfig2);
        let d2 = tempfile::tempdir().unwrap();
        let v2 = Vault::init(d2.path()).unwrap();
        v2.set_device("pc").unwrap();

        let abgebrochen = tokio::time::timeout(
            Duration::from_millis(30),
            router2.waehle_mit_budget(&v2, anfrage),
        )
        .await;
        assert!(abgebrochen.is_err(), "outer timeout must cancel future");

        let ausgaben2 = lern_core::log::read_all(&v2.path(ki::ORDNER_AUSGABEN)).unwrap();
        let offen2: Vec<_> = ausgaben2
            .events
            .iter()
            .filter(|e| e["zustand"] == "offen")
            .collect();
        let fertig2: Vec<_> = ausgaben2
            .events
            .iter()
            .filter(|e| e["zustand"] == "fertig")
            .collect();
        assert_eq!(offen2.len(), 1, "expected 1 reservation: {ausgaben2:?}");
        assert_eq!(
            fertig2.len(),
            1,
            "external drop must close reservation: {ausgaben2:?}"
        );
        assert_eq!(offen2[0]["aufruf"], fertig2[0]["aufruf"]);
        assert_eq!(fertig2[0]["tokens_ein"], geschaetzt);
        assert_eq!(fertig2[0]["tokens_aus"], 0);
    }

    #[tokio::test]
    async fn regular_completion_writes_single_fertig_entry_without_duplicate() {
        let anfrage = "Spiegelabbildung als orthogonale Matrix";
        let mut decisions = BTreeMap::new();
        decisions.insert(
            anfrage.to_string(),
            Err(DecisionTransportFehler::Http { status: 404 }),
        );
        let mut flash = BTreeMap::new();
        flash.insert(
            anfrage.to_string(),
            Ok(RohEntscheidung {
                vorlage: "matrix-abbildung".into(),
                konfidenz: 0.95,
            }),
        );
        let mock = MockTransport::mit_antworten(decisions, flash, Duration::ZERO);
        let konfig = DecisionRouterKonfig {
            verbindung: Some("g-ok".into()),
            ..isolierte_konfig("single-fertig-no-dup")
        };
        let router = DecisionRouter::neu(Some(mock), konfig);

        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();

        let ent = router.waehle_mit_budget(&v, anfrage).await;
        assert_eq!(ent.vorlage, "matrix-abbildung");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);

        let ausgaben = lern_core::log::read_all(&v.path(ki::ORDNER_AUSGABEN)).unwrap();
        let offen: Vec<_> = ausgaben
            .events
            .iter()
            .filter(|e| e["zustand"] == "offen")
            .collect();
        let fertig: Vec<_> = ausgaben
            .events
            .iter()
            .filter(|e| e["zustand"] == "fertig")
            .collect();
        assert_eq!(offen.len(), 2, "primary + fallback reservations");
        assert_eq!(
            fertig.len(),
            2,
            "each reservation must have exactly one fertig entry (no duplicate from Drop)"
        );
        for o in &offen {
            let treffer = fertig.iter().filter(|f| f["aufruf"] == o["aufruf"]).count();
            assert_eq!(
                treffer, 1,
                "expected exactly one fertig entry for aufruf {}",
                o["aufruf"]
            );
        }
    }

    /// Optional live benchmark runner for real latency & hit-rate measurement with `GEMINI_API_KEY`.
    /// Run manually via:
    /// `GEMINI_API_KEY=... cargo test -p lern-ki-http live_benchmark_mit_gemini_api_key -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "requires network and GEMINI_API_KEY"]
    async fn live_benchmark_mit_gemini_api_key() {
        let key = std::env::var("GEMINI_API_KEY").expect("GEMINI_API_KEY must be set");
        let router = DecisionRouter::mit_gemini_key(Some(&key), DecisionRouterKonfig::default());
        let v = fuehre_benchmark_aus(&router, BENCHMARK_FAELLE).await;
        println!(
            "Alt (Heuristik): {}/{} ({:.0}%), verboten={}, neutral={}/{}, mittel={:.1}ms, p95={}ms",
            v.alt.treffer,
            v.alt.gesamt,
            v.alt.trefferquote() * 100.0,
            v.alt.verboten_treffer,
            v.alt.neutral_treffer,
            v.alt.neutral_gesamt,
            v.alt.mittel_ms,
            v.alt.p95_ms
        );
        println!(
            "Neu (Decision):  {}/{} ({:.0}%), verboten={}, neutral={}/{}, mittel={:.1}ms, p95={}ms",
            v.neu.treffer,
            v.neu.gesamt,
            v.neu.trefferquote() * 100.0,
            v.neu.verboten_treffer,
            v.neu.neutral_treffer,
            v.neu.neutral_gesamt,
            v.neu.mittel_ms,
            v.neu.p95_ms
        );
    }
}
