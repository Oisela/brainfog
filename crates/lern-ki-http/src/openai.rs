use std::collections::HashMap;
use std::future::Future;

use lern_core::dialog::{Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, Zug};
use lern_core::korrektur::FOTO_TOKENS;
use serde_json::{json, Value};

use crate::anbieter::Anbieter;
use crate::eigener_server::{chat_aus, http_client_eigen, serverfehler, ChatSammler};
use crate::gefuehrt::Modellwahl;
use crate::sse::{SseLeser, Vorab, Zaehler, VORAB_WERKZEUG};
use crate::{geheime_kopfzeile, http_client, netzfehler, nur_ok, HttpFehler, STANDARD_MAX_TOKENS};

pub const OPENAI_URL: &str = "https://api.openai.com";
pub const OPENAI_MODELL: &str = "gpt-6.1-sol";
pub const OPENROUTER_URL: &str = "https://openrouter.ai/api/v1";
pub const OPENROUTER_MODELL: &str = "anthropic/claude-sonnet-4";
pub const OPENROUTER_SCHNELL_MODELL: &str = "google/gemini-2.5-flash";
pub const OPENROUTER_REFERER: &str = "https://github.com/Oisela/brainfog";
pub const OPENROUTER_TITLE: &str = "Brainfog";

/// OpenRouter starter presets offered alongside free model ID entry.
/// `[0]` is the curated default for `normal`, `[1]` for `schnell` (1-Key all-in-one setup).
pub const OPENROUTER_MODELLE: &[Modellwahl] = &[
    Modellwahl {
        id: OPENROUTER_MODELL,
        name: "Claude Sonnet 4",
        hinweis: "Stark, Empfehlung",
    },
    Modellwahl {
        id: OPENROUTER_SCHNELL_MODELL,
        name: "Gemini 2.5 Flash",
        hinweis: "Schnell und günstig",
    },
    Modellwahl {
        id: "google/gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        hinweis: "Stark bei Herleitungen",
    },
    Modellwahl {
        id: "openai/gpt-4o",
        name: "GPT-4o",
        hinweis: "Vielseitig, schnell",
    },
];

/// OpenAI models offered in the settings dialog, in display order.
pub const OPENAI_MODELLE: &[Modellwahl] = &[
    Modellwahl {
        id: "gpt-6.1-sol",
        name: "GPT-6.1 Sol (normal)",
        hinweis: "Erklärt und nutzt Werkzeuge (Empfehlung)",
    },
    Modellwahl {
        id: "gpt-6-luna",
        name: "GPT-6 Luna (schnell)",
        hinweis: "Leichte Rückfragen, günstig",
    },
    Modellwahl {
        id: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        hinweis: "Erklärt und nutzt Werkzeuge",
    },
    Modellwahl {
        id: "gpt-6.2-astra",
        name: "GPT-6.2 Astra",
        hinweis: "Schwere Herleitungen, teurer",
    },
    Modellwahl {
        id: "gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        hinweis: "Kompakt und zügig",
    },
    Modellwahl {
        id: "gpt-6-astra",
        name: "GPT-6 Astra",
        hinweis: "Schwere Herleitungen, teurer",
    },
];

#[derive(Debug, Clone, PartialEq)]
pub struct OpenAiKonfig {
    /// Without trailing slash; the test server replaces it.
    pub basis_url: String,
    pub modell: String,
    pub max_tokens: u32,
    /// ChatGPT subscription OAuth route: omits `max_output_tokens` and skips budget/expense logging.
    pub abo: bool,
    /// `reasoning.effort` (`low`, `medium`, `high`); `None` leaves it to the model (0.7, K8).
    pub aufwand: Option<String>,
    /// The learner's own server: `/v1/chat/completions` instead of `/v1/responses`, no cost.
    pub chat: bool,
}

impl Default for OpenAiKonfig {
    fn default() -> Self {
        OpenAiKonfig {
            basis_url: OPENAI_URL.into(),
            modell: OPENAI_MODELL.into(),
            max_tokens: STANDARD_MAX_TOKENS,
            abo: false,
            aufwand: None,
            chat: false,
        }
    }
}

impl OpenAiKonfig {
    /// Preset configuration targeting OpenRouter with a free model ID (e.g. `anthropic/claude-sonnet-4`).
    pub fn openrouter(modell: impl Into<String>) -> Self {
        OpenAiKonfig {
            basis_url: OPENROUTER_URL.into(),
            modell: modell.into(),
            ..OpenAiKonfig::default()
        }
    }
}

#[derive(Clone)]
pub struct OpenAi {
    http: reqwest::Client,
    konfig: OpenAiKonfig,
    api_key: String,
    openrouter: bool,
    verbindung: Option<String>,
    vorab: Option<Vorab>,
    lebenszeichen: Option<crate::sse::Lebenszeichen>,
    wiretap: Option<crate::wiretap::Wiretap>,
}

/// Never prints the key.
impl std::fmt::Debug for OpenAi {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenAi")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .field("openrouter", &self.openrouter)
            .field("verbindung", &self.verbindung)
            .finish()
    }
}

impl OpenAi {
    pub fn neu(api_key: &str, konfig: OpenAiKonfig) -> Result<Self, HttpFehler> {
        let http = http_client(&konfig.basis_url)?;
        Ok(OpenAi {
            http,
            konfig,
            api_key: api_key.to_string(),
            openrouter: false,
            verbindung: None,
            vorab: None,
            lebenszeichen: None,
            wiretap: None,
        })
    }

    /// Creates an OpenRouter client over the shared OpenAI-compatible path, attaching the
    /// optional `HTTP-Referer` and `X-Title` headers.
    pub fn openrouter(api_key: &str, konfig: OpenAiKonfig) -> Result<Self, HttpFehler> {
        let mut client = Self::neu(api_key, konfig)?;
        client.openrouter = true;
        Ok(client)
    }

    /// The learner's own server at a checked address; `api_key` may be empty.
    pub fn eigener_server(
        adresse: &str,
        api_key: &str,
        modell: impl Into<String>,
        max_tokens: u32,
    ) -> Result<Self, HttpFehler> {
        let eigen = |e| serverfehler(e, "", false, api_key);
        let adresse = crate::adresse_pruefen(adresse, !api_key.is_empty())
            .map_err(|m| eigen(HttpFehler::Einrichtung(m)))?;
        let konfig = OpenAiKonfig {
            basis_url: adresse.url,
            modell: modell.into(),
            max_tokens,
            chat: true,
            ..OpenAiKonfig::default()
        };
        let http = http_client_eigen(&konfig.basis_url).map_err(eigen)?;
        let mut client = Self::neu(api_key, konfig).map_err(eigen)?;
        client.http = http;
        Ok(client)
    }

    /// Builds an endpoint URL without duplicating `/v1` when `basis_url` already ends with `/v1`
    /// (as in `https://openrouter.ai/api/v1`).
    fn endpunkt(&self, pfad: &str) -> String {
        let basis = self.konfig.basis_url.trim_end_matches('/');
        if basis.ends_with("/v1") {
            format!("{basis}/{pfad}")
        } else {
            format!("{basis}/v1/{pfad}")
        }
    }

    fn mit_anbieter_headern(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        if self.openrouter {
            req.header("http-referer", OPENROUTER_REFERER)
                .header("x-title", OPENROUTER_TITLE)
        } else {
            req
        }
    }

    /// The connection this key belongs to (`verbindungen.json`).
    pub fn mit_verbindung(mut self, verbindung: Option<String>) -> Self {
        self.verbindung = verbindung;
        self
    }

    /// Hands each streamed piece of a `brett_block` tool call to `vorab` for live preview.
    pub fn mit_vorab(mut self, vorab: Vorab) -> Self {
        self.vorab = Some(vorab);
        self
    }

    /// Stream heartbeat callback invoked on incoming SSE events (LV1982).
    pub fn mit_lebenszeichen(mut self, lebenszeichen: crate::sse::Lebenszeichen) -> Self {
        self.lebenszeichen = Some(lebenszeichen);
        self
    }

    /// Zero-copy HTTP wiretap receiving the exact serialized `Bytes` request body and response stream.
    pub fn mit_wiretap(mut self, wiretap: crate::wiretap::Wiretap) -> Self {
        self.wiretap = Some(wiretap);
        self
    }

    pub fn konfig(&self) -> &OpenAiKonfig {
        &self.konfig
    }

    pub fn body(&self, bitte: &Bitte) -> Value {
        self.body_mit_aufwand(bitte, None)
    }

    /// Like [`body`], overriding `reasoning.effort` when `aufwand` is valid.
    pub fn body_mit_aufwand(&self, bitte: &Bitte, aufwand: Option<&str>) -> Value {
        if self.konfig.chat {
            return chat_aus(bitte, &self.konfig.modell, self.konfig.max_tokens);
        }
        let mut body = bitte_aus(bitte, &self.konfig.modell, self.konfig.max_tokens);
        if self.konfig.abo {
            if let Some(obj) = body.as_object_mut() {
                obj.remove("max_output_tokens");
            }
        }
        let aufwand = aufwand
            .filter(|a| crate::AUFWAENDE.contains(a))
            .or(self.konfig.aufwand.as_deref());
        if let Some(a) = aufwand {
            body["reasoning"] = json!({ "effort": a });
        }
        body
    }

    /// Marked sensitive so the bearer token never shows up in debug output.
    fn auth_header(&self) -> Result<reqwest::header::HeaderValue, HttpFehler> {
        geheime_kopfzeile(&format!("Bearer {}", self.api_key))
    }

    /// Whether the key works, for "Verbindung testen": costs no tokens.
    /// OpenRouter's `/models` catalog is public, so OpenRouter checks `/key` instead.
    pub async fn pruefen(&self) -> Result<(), HttpFehler> {
        if self.openrouter
            && !lern_core::verbindungen::openrouter_modell_gueltig(&self.konfig.modell)
        {
            return Err(HttpFehler::ModellUnbekannt);
        }
        let url = if self.openrouter {
            self.endpunkt("key")
        } else {
            self.endpunkt("models")
        };
        let req = self
            .http
            .get(url)
            .header("authorization", self.auth_header()?);
        let antwort = self
            .mit_anbieter_headern(req)
            .send()
            .await
            .map_err(netzfehler)?;
        let antwort = nur_ok(antwort).await?;
        if self.openrouter {
            let text = antwort.text().await.unwrap_or_default();
            if let Ok(v) = serde_json::from_str::<Value>(&text) {
                let limit_gesetzt = !v["data"]["limit"].is_null();
                if limit_gesetzt
                    && v["data"]["limit_remaining"]
                        .as_f64()
                        .is_some_and(|rest| rest <= 0.0)
                {
                    return Err(HttpFehler::Guthaben);
                }
            }
        }
        Ok(())
    }

    async fn senden_mit_aufwand(
        &self,
        bitte: &Bitte,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Zug, HttpFehler> {
        let (pfad, anbieter) = match (self.konfig.chat, self.openrouter) {
            (true, _) => ("chat/completions", "eigener-server"),
            (false, true) => ("responses", "openrouter"),
            (false, false) => ("responses", "openai"),
        };
        let url = self.endpunkt(pfad);
        let body = self.body_mit_aufwand(bitte, aufwand);
        let request_bytes = crate::wiretap::serialisiere_einmal(&body);
        let lauf = crate::wiretap::WiretapLauf::start(
            self.wiretap.as_ref(),
            anbieter,
            &self.konfig.modell,
            &url,
            request_bytes.clone(),
        )
        .mit_geheimnis(if self.konfig.chat { &self.api_key } else { "" });
        let eigen = |e| {
            if self.konfig.chat {
                let mit_werkzeugen = body.get("tools").is_some();
                serverfehler(e, &self.konfig.modell, mit_werkzeugen, &self.api_key)
            } else {
                e
            }
        };
        let mut req = self
            .http
            .post(&url)
            .header("content-type", "application/json")
            .body(request_bytes);
        if !self.api_key.is_empty() {
            req = req.header("authorization", self.auth_header().map_err(eigen)?);
        }
        // While an own server loads its model nothing streams yet; the beat keeps the watchers of
        // a stalled turn calm until `SERVER_STILLE` ends the wait.
        let puls = self.lebenszeichen.as_ref().filter(|_| self.konfig.chat);
        let antwort = match mit_puls(self.mit_anbieter_headern(req).send(), puls)
            .await
            .map_err(netzfehler)
        {
            Ok(a) => a,
            Err(e) => {
                let e = eigen(e);
                lauf.abschliessen(None, None, Some(e.to_string()));
                return Err(e);
            }
        };

        let (mut antwort, status, mut lauf) = lauf.pruefe_antwort(antwort).await.map_err(eigen)?;
        if let Some(l) = &self.lebenszeichen {
            l();
        }
        let mut sammler = if self.konfig.chat {
            StromSammler::Chat(
                ChatSammler::neu(self.konfig.max_tokens)
                    .mit_vorab(self.vorab.clone())
                    .mit_lebenszeichen(self.lebenszeichen.clone()),
            )
        } else {
            StromSammler::Responses(
                OpenAiSammler::neu(&self.konfig.modell, self.konfig.max_tokens)
                    .mit_vorab(self.vorab.clone())
                    .mit_lebenszeichen(self.lebenszeichen.clone()),
            )
        };
        let mut wire_antwort = lauf.antwort_sammler();
        let ergebnis = loop {
            match mit_puls(antwort.chunk(), puls).await {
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
        }
        .map_err(eigen);
        lauf.abschliessen(
            Some(status),
            wire_antwort,
            ergebnis.as_ref().err().map(ToString::to_string),
        );
        ergebnis
    }
}

/// Waits for `f` and gives a sign of life every few seconds meanwhile.
async fn mit_puls<T>(f: impl Future<Output = T>, puls: Option<&crate::sse::Lebenszeichen>) -> T {
    const TAKT: std::time::Duration = std::time::Duration::from_secs(10);
    let Some(puls) = puls else { return f.await };
    let mut f = std::pin::pin!(f);
    loop {
        match tokio::time::timeout(TAKT, &mut f).await {
            Ok(r) => return r,
            Err(_) => puls(),
        }
    }
}

/// The stream of whichever API the connection speaks.
enum StromSammler {
    Responses(OpenAiSammler),
    Chat(ChatSammler),
}

impl StromSammler {
    fn stueck(
        &mut self,
        bytes: &[u8],
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        match self {
            StromSammler::Responses(s) => s.stueck(bytes, text),
            StromSammler::Chat(s) => s.stueck(bytes, text),
        }
    }

    fn abbruch(&self, meldung: &str) -> HttpFehler {
        match self {
            StromSammler::Responses(s) => s.abbruch(meldung),
            StromSammler::Chat(s) => s.abbruch(meldung),
        }
    }

    fn ende(self) -> Result<Zug, HttpFehler> {
        match self {
            StromSammler::Responses(s) => s.ende(),
            StromSammler::Chat(s) => s.ende(),
        }
    }
}

impl Anbieter for OpenAi {
    fn modell_name(&self) -> &str {
        &self.konfig.modell
    }

    fn antwort_grenze(&self) -> u32 {
        self.konfig.max_tokens
    }

    fn schaetze_bitte(&self, bitte: &Bitte) -> u64 {
        let mut zeichen = bitte.system.len() as u64;
        for w in &bitte.werkzeuge {
            zeichen = zeichen
                .saturating_add(w.name.len() as u64)
                .saturating_add(w.beschreibung.len() as u64)
                .saturating_add(json_bytes(&w.schema));
        }
        let mut fotos = 0u64;
        for n in &bitte.nachrichten {
            if n.rolle == Rolle::Modell {
                if let Some(roh) = n
                    .roh
                    .as_ref()
                    .filter(|r| !matches!(r, Value::Array(a) if a.is_empty()))
                {
                    zeichen = zeichen.saturating_add(json_bytes(roh));
                    continue;
                }
            }
            for teil in &n.teile {
                match teil {
                    Teil::Text(t) => zeichen = zeichen.saturating_add(t.len() as u64),
                    Teil::Bild { .. } => fotos = fotos.saturating_add(1),
                    Teil::Aufruf(a) => {
                        zeichen = zeichen
                            .saturating_add(a.id.len() as u64)
                            .saturating_add(a.name.len() as u64)
                            .saturating_add(json_bytes(&a.eingabe));
                    }
                    Teil::Ergebnis { id, text, .. } => {
                        zeichen = zeichen
                            .saturating_add(id.len() as u64)
                            .saturating_add(text.len() as u64);
                    }
                }
            }
        }
        (zeichen / 4).saturating_add(fotos.saturating_mul(FOTO_TOKENS))
    }

    fn verbindung(&self) -> Option<&str> {
        self.verbindung.as_deref()
    }

    fn kostet(&self) -> bool {
        !self.konfig.abo && !self.konfig.chat
    }

    fn sende_bitte(
        &self,
        bitte: &Bitte,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        self.senden_mit_aufwand(bitte, None, text)
    }

    fn sende_bitte_mit_aufwand(
        &self,
        bitte: &Bitte,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        self.senden_mit_aufwand(bitte, aufwand, text)
    }
}

/// Estimates serialized JSON byte length of a `Value` without allocating a `String`.
fn json_bytes(v: &Value) -> u64 {
    match v {
        Value::Null => 4,
        Value::Bool(true) => 4,
        Value::Bool(false) => 5,
        Value::Number(_) => 8,
        Value::String(s) => (s.len() as u64).saturating_add(2),
        Value::Array(items) => items.iter().fold(2u64, |acc, item| {
            acc.saturating_add(json_bytes(item)).saturating_add(1)
        }),
        Value::Object(map) => map.iter().fold(2u64, |acc, (k, val)| {
            acc.saturating_add(k.len() as u64)
                .saturating_add(4)
                .saturating_add(json_bytes(val))
        }),
    }
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

/// Translates a provider-agnostic `Bitte` into an OpenAI Responses API JSON body.
/// `store: false` with `include: ["reasoning.encrypted_content"]` keeps learner data stateless.
pub fn bitte_aus(bitte: &Bitte, modell: &str, max_tokens: u32) -> Value {
    let mut input = Vec::new();
    for nachricht in &bitte.nachrichten {
        nachricht_einreihen(nachricht, &mut input);
    }

    let mut body = json!({
        "model": modell,
        "instructions": bitte.system,
        "input": input,
        "max_output_tokens": max_tokens,
        "stream": true,
        "store": false,
        "include": ["reasoning.encrypted_content"],
    });

    if !bitte.werkzeuge.is_empty() || bitte.nachrichten.len() > 1 {
        // Stable routing key so stateless (`store: false`) multi-turn/tool calls hit warm prompt caches.
        body["prompt_cache_key"] =
            Value::String(format!("bf-{:016x}", fnv1a64(bitte.system.as_bytes())));
    }

    if !bitte.werkzeuge.is_empty() {
        let tools: Vec<Value> = bitte
            .werkzeuge
            .iter()
            .map(|w| {
                json!({
                    "type": "function",
                    "name": w.name,
                    "description": w.beschreibung,
                    "parameters": w.schema,
                    // Our schemas do not set additionalProperties: false or require every property.
                    "strict": false,
                })
            })
            .collect();
        body["tools"] = Value::Array(tools);
        body["parallel_tool_calls"] = Value::Bool(bitte.wahl == Wahl::Parallel);
        body["tool_choice"] = Value::String(
            match bitte.wahl {
                Wahl::Auto | Wahl::Parallel => "auto",
                Wahl::Keine => "none",
            }
            .into(),
        );
    }

    body
}

fn ist_openai_item(v: &Value) -> bool {
    match v.get("type").and_then(Value::as_str) {
        Some("message" | "reasoning") => true,
        Some("function_call") => v
            .get("arguments")
            .and_then(Value::as_str)
            .is_some_and(|s| serde_json::from_str::<Value>(s).is_ok()),
        _ => false,
    }
}

fn ist_openai_roh(roh: &Value) -> bool {
    match roh {
        Value::Array(items) => !items.is_empty() && items.iter().all(ist_openai_item),
        anderes => ist_openai_item(anderes),
    }
}

fn nachricht_einreihen(nachricht: &Nachricht, input: &mut Vec<Value>) {
    match nachricht.rolle {
        Rolle::Nutzer => {
            let mut nutzer_inhalt = Vec::new();
            for teil in &nachricht.teile {
                match teil {
                    Teil::Text(t) => nutzer_inhalt.push(json!({"type": "input_text", "text": t})),
                    Teil::Bild { medientyp, daten } => nutzer_inhalt.push(json!({
                        "type": "input_image",
                        "image_url": format!("data:{medientyp};base64,{daten}"),
                    })),
                    Teil::Ergebnis { id, text, .. } => {
                        if !nutzer_inhalt.is_empty() {
                            input.push(json!({
                                "role": "user",
                                "content": std::mem::take(&mut nutzer_inhalt),
                            }));
                        }
                        input.push(json!({
                            "type": "function_call_output",
                            "call_id": id,
                            "output": text,
                        }));
                    }
                    Teil::Aufruf(_) => {}
                }
            }
            if !nutzer_inhalt.is_empty() {
                input.push(json!({
                    "role": "user",
                    "content": nutzer_inhalt,
                }));
            }
        }
        Rolle::Modell => {
            if let Some(roh) = nachricht.roh.as_ref().filter(|r| ist_openai_roh(r)) {
                match roh {
                    Value::Array(items) => input.extend(items.iter().cloned()),
                    anderes => input.push(anderes.clone()),
                }
                return;
            }
            for teil in &nachricht.teile {
                match teil {
                    Teil::Text(t) if !t.is_empty() => {
                        input.push(json!({"role": "assistant", "content": t}));
                    }
                    Teil::Aufruf(a) => {
                        input.push(json!({
                            "type": "function_call",
                            "call_id": a.id,
                            "name": a.name,
                            "arguments": a.eingabe.to_string(),
                        }));
                    }
                    Teil::Text(_) | Teil::Bild { .. } | Teil::Ergebnis { .. } => {}
                }
            }
        }
    }
}

/// I/O-free SSE collector for the OpenAI Responses API.
pub struct OpenAiSammler {
    sse: SseLeser,
    modell: String,
    z: Zaehler,
    text: String,
    aufrufe: Vec<(usize, String, String, Value)>,
    /// Active function calls (`item_id -> (call_id, name, partial_json)`) for incremental `vorab`.
    laufende_aufrufe: HashMap<String, (String, String, String)>,
    roh: Vec<Value>,
    stop: Option<Stop>,
    fertig: bool,
    vorab: Option<Vorab>,
    lebenszeichen: Option<crate::sse::Lebenszeichen>,
}

impl OpenAiSammler {
    pub fn neu(_modell: &str, max_tokens: u32) -> Self {
        OpenAiSammler {
            sse: SseLeser::default(),
            // Empty until the provider names its model: a fallback to the chosen ID would show a
            // choice as if it were a report (MA1). Prices fall back where they are needed.
            modell: String::new(),
            z: Zaehler::neu(max_tokens),
            text: String::new(),
            aufrufe: Vec::new(),
            laufende_aufrufe: HashMap::new(),
            roh: Vec::new(),
            stop: None,
            fertig: false,
            vorab: None,
            lebenszeichen: None,
        }
    }

    /// Hands each streamed piece of a `brett_block` argument payload to `vorab`.
    pub fn mit_vorab(mut self, vorab: Option<Vorab>) -> Self {
        self.vorab = vorab;
        self
    }

    /// Notifies `lebenszeichen` on each processed SSE event (LV1982).
    pub fn mit_lebenszeichen(mut self, lebenszeichen: Option<crate::sse::Lebenszeichen>) -> Self {
        self.lebenszeichen = lebenszeichen;
        self
    }

    /// Feeds one chunk of the body; complete SSE events are processed.
    pub fn stueck(
        &mut self,
        bytes: &[u8],
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        self.sse.fuettern(bytes).map_err(|m| self.abbruch(m))?;
        while let Some((event, data)) = self.sse.naechstes().map_err(|m| self.abbruch(m))? {
            self.ereignis(event.as_deref(), &data, text)?;
            if let Some(l) = &self.lebenszeichen {
                l();
            }
        }
        Ok(())
    }

    fn ereignis(
        &mut self,
        event: Option<&str>,
        data: &str,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        let data = data.trim();
        // OpenRouter and OpenAI-compatible gateways terminate SSE streams with `data: [DONE]`.
        if data.is_empty() || data == "[DONE]" {
            return Ok(());
        }
        let v: Value =
            serde_json::from_str(data).map_err(|_| self.abbruch("kaputte Zeile im Datenstrom"))?;
        if let Some(err) = v.get("error").filter(|e| !e.is_null()) {
            let meldung = err["message"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| err.as_str().filter(|s| !s.is_empty()))
                .unwrap_or("Fehler im Antwortstrom.");
            return Err(self.z.fehler(meldung));
        }
        let typ = v["type"]
            .as_str()
            .filter(|t| !t.is_empty())
            .or_else(|| event.filter(|e| !e.is_empty()))
            .unwrap_or("");
        match typ {
            "response.created" => {
                self.z.gestartet = true;
                self.uebernimm_modell(&v["response"]);
            }
            "response.output_text.delta" => {
                self.z.gestartet = true;
                if let Some(d) = v["delta"].as_str() {
                    if !d.is_empty() {
                        self.text.push_str(d);
                        text(d);
                    }
                }
            }
            "response.output_item.added" => {
                self.z.gestartet = true;
                let item = &v["item"];
                if item["type"].as_str() == Some("function_call") {
                    let item_id = item["id"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .or_else(|| item["call_id"].as_str().filter(|s| !s.is_empty()));
                    if let Some(item_id) = item_id {
                        let call_id = item["call_id"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .unwrap_or(item_id)
                            .to_string();
                        let name = item["name"].as_str().unwrap_or("").to_string();
                        let args = item["arguments"].as_str().unwrap_or("").to_string();
                        self.laufende_aufrufe
                            .insert(item_id.to_string(), (call_id, name, args));
                    }
                }
            }
            "response.function_call_arguments.delta" => {
                self.z.gestartet = true;
                if let Some(delta) = v["delta"].as_str().filter(|d| !d.is_empty()) {
                    if let Some(item_id) = v["item_id"].as_str().filter(|s| !s.is_empty()) {
                        if let Some((call_id, name, json)) = self.laufende_aufrufe.get_mut(item_id)
                        {
                            if let Some(vorab) =
                                self.vorab.as_ref().filter(|_| name == VORAB_WERKZEUG)
                            {
                                json.push_str(delta);
                                vorab(call_id, json);
                            }
                        }
                    }
                }
            }
            "response.output_item.done" => {
                self.z.gestartet = true;
                let item = &v["item"];
                if !item.is_null() {
                    let roh_idx = self.roh.len();
                    self.roh.push(item.clone());
                    if item["type"].as_str() == Some("function_call") {
                        if let Some(item_id) = item["id"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .or_else(|| item["call_id"].as_str().filter(|s| !s.is_empty()))
                        {
                            self.laufende_aufrufe.remove(item_id);
                        }
                        self.merke_aufruf(roh_idx, item);
                    }
                }
            }
            "response.completed" => {
                self.z.gestartet = true;
                self.fertig = true;
                self.uebernimm_antwort(&v["response"]);
            }
            "response.incomplete" => {
                self.z.gestartet = true;
                self.fertig = true;
                let resp = &v["response"];
                self.uebernimm_antwort(resp);
                let grund = resp["incomplete_details"]["reason"].as_str().unwrap_or("");
                self.stop = Some(match grund {
                    "max_output_tokens" => Stop::Laenge,
                    "content_filter" => Stop::Ablehnung,
                    anderes => Stop::Anders(anderes.to_string()),
                });
            }
            "response.failed" => {
                self.uebernimm_antwort(&v["response"]);
                let meldung = v["response"]["error"]["message"]
                    .as_str()
                    .unwrap_or("Antwort fehlgeschlagen.");
                return Err(self.z.fehler(meldung));
            }
            "error" => {
                let meldung = v["error"]["message"]
                    .as_str()
                    .or_else(|| v["message"].as_str())
                    .unwrap_or("Fehler im Antwortstrom.");
                return Err(self.z.fehler(meldung));
            }
            _ => {}
        }
        Ok(())
    }

    fn uebernimm_modell(&mut self, resp: &Value) {
        if let Some(modell) = resp["model"].as_str() {
            if !modell.is_empty() {
                self.modell = modell.to_string();
            }
        }
    }

    fn uebernimm_antwort(&mut self, resp: &Value) {
        self.uebernimm_modell(resp);
        let u = &resp["usage"];
        if u.is_null() {
            return;
        }
        if let Some(ein) = u["input_tokens"].as_u64() {
            let cached = u["input_tokens_details"]["cached_tokens"].as_u64();
            self.z.verbrauch.tokens_ein = ein.saturating_sub(cached.unwrap_or(0));
            if let Some(c) = cached {
                self.z.verbrauch.tokens_cache_lesen = Some(c);
            }
        }
        if let Some(aus) = u["output_tokens"].as_u64() {
            self.z.ausgabe_gemeldet = true;
            self.z.verbrauch.tokens_aus = aus;
        }
        if let Some(r) = u["output_tokens_details"]["reasoning_tokens"].as_u64() {
            self.z.verbrauch.tokens_denken = Some(r);
        }
    }

    fn merke_aufruf(&mut self, roh_idx: usize, item: &Value) {
        let id = item["call_id"]
            .as_str()
            .or_else(|| item["id"].as_str())
            .unwrap_or("")
            .to_string();
        let name = item["name"].as_str().unwrap_or("").to_string();
        self.aufrufe
            .push((roh_idx, id, name, item["arguments"].clone()));
    }

    pub fn abbruch(&self, meldung: &str) -> HttpFehler {
        self.z.abbruch(meldung)
    }

    /// End of the body: only a stream with `response.completed` or `response.incomplete` is complete.
    pub fn ende(mut self) -> Result<Zug, HttpFehler> {
        if !self.sse.leer() || !self.fertig {
            return Err(self.abbruch("Verbindung vor dem Ende abgebrochen"));
        }
        let stop = self.stop.take().unwrap_or(if self.aufrufe.is_empty() {
            Stop::Ende
        } else {
            Stop::Werkzeug
        });
        let mut aufrufe = Vec::with_capacity(self.aufrufe.len());
        for (roh_idx, id, name, roh_args) in std::mem::take(&mut self.aufrufe) {
            let (eingabe, roh_gueltig) = match roh_args {
                Value::Null => (json!({}), false),
                Value::Object(map) => (Value::Object(map), false),
                Value::String(s) => match serde_json::from_str::<Value>(&s) {
                    Ok(v) => (v, true),
                    _ if s.trim().is_empty() => (json!({}), false),
                    // Cut off at the limit the call is half written: the answer still counts,
                    // the caller sees Stop::Laenge and never runs it.
                    _ if stop == Stop::Laenge => (json!({}), false),
                    Err(e) => {
                        return Err(
                            self.abbruch(&format!("Ungültiges Werkzeug-JSON für `{name}`: {e}"))
                        );
                    }
                },
                _ if stop == Stop::Laenge => (json!({}), false),
                _ => {
                    return Err(self.abbruch(&format!("Ungültiges Werkzeug-JSON für `{name}`")));
                }
            };
            if !roh_gueltig {
                if let Some(obj) = self.roh.get_mut(roh_idx).and_then(Value::as_object_mut) {
                    obj.insert("arguments".into(), Value::String(eingabe.to_string()));
                }
            }
            aufrufe.push(WerkzeugAufruf { id, name, eingabe });
        }
        let roh = (!self.roh.is_empty()).then_some(Value::Array(self.roh));
        Ok(Zug {
            modell: self.modell,
            text: self.text,
            aufrufe,
            stop,
            verbrauch: self.z.verbrauch,
            roh,
        })
    }
}

#[cfg(test)]
mod tests {
    use lern_core::dialog::WerkzeugDef;
    use lern_core::skills;

    use super::*;

    fn test_bitte() -> Bitte {
        Bitte {
            system: "Du bist ein Tutor.".into(),
            nachrichten: vec![
                Nachricht::nutzer("Was ist 1/2 + 1/3?"),
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![
                        Teil::Text("Ich schaue nach.".into()),
                        Teil::Aufruf(WerkzeugAufruf {
                            id: "call_1".into(),
                            name: "brett_block".into(),
                            eingabe: json!({"a": 1}),
                        }),
                    ],
                    roh: None,
                },
                Nachricht {
                    rolle: Rolle::Nutzer,
                    teile: vec![Teil::Ergebnis {
                        id: "call_1".into(),
                        text: "ok".into(),
                        fehler: false,
                    }],
                    roh: None,
                },
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Fertig.".into())],
                    roh: Some(json!([
                        {"type": "reasoning", "id": "rs_1", "encrypted_content": "enc_123"},
                        {"type": "function_call", "call_id": "call_2", "name": "brett_lege", "arguments": "{\"x\":1}"},
                    ])),
                },
                Nachricht {
                    rolle: Rolle::Nutzer,
                    teile: vec![
                        Teil::Bild {
                            medientyp: "image/png".into(),
                            daten: "AAAA".into(),
                        },
                        Teil::Text("Siehst du das?".into()),
                    ],
                    roh: None,
                },
            ],
            werkzeuge: vec![WerkzeugDef {
                name: "brett_block".into(),
                beschreibung: "Schreibt einen Block.".into(),
                schema: json!({"type": "object"}),
            }],
            wahl: Wahl::Auto,
        }
    }

    fn sse_event(typ: &str, data: Value) -> Vec<u8> {
        format!("event: {typ}\ndata: {data}\n\n").into_bytes()
    }

    #[test]
    fn request_shape_covers_stateless_tools_images_raw_and_history() {
        let mut bitte = test_bitte();
        let body = bitte_aus(&bitte, "gpt-6.1-sol", 2048);

        assert_eq!(body["model"], "gpt-6.1-sol");
        assert_eq!(body["instructions"], "Du bist ein Tutor.");
        assert_eq!(body["max_output_tokens"], 2048);
        assert_eq!(body["stream"], true);
        assert_eq!(body["store"], false);
        assert_eq!(body["include"], json!(["reasoning.encrypted_content"]));
        assert!(body.get("reasoning").is_none());
        assert_eq!(body["parallel_tool_calls"], false);
        assert_eq!(body["tool_choice"], "auto");
        assert_eq!(
            body["tools"],
            json!([{
                "type": "function",
                "name": "brett_block",
                "description": "Schreibt einen Block.",
                "parameters": {"type": "object"},
                "strict": false,
            }])
        );

        let input = body["input"].as_array().unwrap();
        assert_eq!(
            input[0],
            json!({"role": "user", "content": [{"type": "input_text", "text": "Was ist 1/2 + 1/3?"}]})
        );
        // Log history without raw items expands into assistant text + function_call.
        assert_eq!(
            input[1],
            json!({"role": "assistant", "content": "Ich schaue nach."})
        );
        assert_eq!(
            input[2],
            json!({"type": "function_call", "call_id": "call_1", "name": "brett_block", "arguments": "{\"a\":1}"})
        );
        assert_eq!(
            input[3],
            json!({"type": "function_call_output", "call_id": "call_1", "output": "ok"})
        );
        // Message with raw items keeps reasoning + function_call verbatim.
        assert_eq!(
            input[4],
            json!({"type": "reasoning", "id": "rs_1", "encrypted_content": "enc_123"})
        );
        assert_eq!(
            input[5],
            json!({"type": "function_call", "call_id": "call_2", "name": "brett_lege", "arguments": "{\"x\":1}"})
        );
        // Image becomes a data URL inside input_image.
        assert_eq!(
            input[6],
            json!({
                "role": "user",
                "content": [
                    {"type": "input_image", "image_url": "data:image/png;base64,AAAA"},
                    {"type": "input_text", "text": "Siehst du das?"},
                ],
            })
        );

        bitte.wahl = Wahl::Parallel;
        let parallel_body = bitte_aus(&bitte, "gpt-6.1-sol", 512);
        assert_eq!(parallel_body["parallel_tool_calls"], true);
        assert_eq!(parallel_body["tool_choice"], "auto");

        bitte.wahl = Wahl::Keine;
        let none_body = bitte_aus(&bitte, "gpt-6.1-sol", 512);
        assert_eq!(none_body["tool_choice"], "none");
    }

    #[test]
    fn stream_collector_handles_chunks_tools_cache_and_failures() {
        // Complete answer with text deltas, tool calls (including empty arguments), and cached usage.
        let mut strom = Vec::new();
        strom.extend_from_slice(&sse_event(
            "response.created",
            json!({"response": {"model": "gpt-6.1-sol-2026-11-01"}}),
        ));
        strom.extend_from_slice(&sse_event(
            "response.output_item.done",
            json!({"item": {"type": "reasoning", "id": "rs_1", "encrypted_content": "enc"}}),
        ));
        strom.extend_from_slice(&sse_event(
            "response.output_text.delta",
            json!({"delta": "Hal"}),
        ));
        strom.extend_from_slice(&sse_event(
            "response.output_text.delta",
            json!({"delta": "lo"}),
        ));
        strom.extend_from_slice(&sse_event(
            "response.output_item.done",
            json!({"item": {"type": "function_call", "call_id": "call_ok", "name": "brett_lege", "arguments": "{\"n\":1}"}}),
        ));
        strom.extend_from_slice(&sse_event(
            "response.output_item.done",
            json!({"item": {"type": "function_call", "call_id": "call_empty", "name": "frage_stellen", "arguments": ""}}),
        ));
        strom.extend_from_slice(&sse_event(
            "response.completed",
            json!({
                "response": {
                    "model": "gpt-6.1-sol-2026-11-01",
                    "usage": {
                        "input_tokens": 1000,
                        "input_tokens_details": {"cached_tokens": 300},
                        "output_tokens": 42,
                        "output_tokens_details": {"reasoning_tokens": 12}
                    }
                }
            }),
        ));

        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 500);
        let mut gestreamt = String::new();
        for stueck in strom.chunks(7) {
            s.stueck(stueck, &mut |t| gestreamt.push_str(t)).unwrap();
        }
        let zug = s.ende().unwrap();
        assert_eq!(gestreamt, "Hallo");
        assert_eq!(zug.text, "Hallo");
        assert_eq!(zug.modell, "gpt-6.1-sol-2026-11-01");
        assert_eq!(zug.stop, Stop::Werkzeug);
        assert_eq!(zug.aufrufe.len(), 2);
        assert_eq!(zug.aufrufe[0].eingabe, json!({"n": 1}));
        assert_eq!(zug.aufrufe[1].eingabe, json!({}));
        assert_eq!(zug.verbrauch.tokens_ein, 700);
        assert_eq!(zug.verbrauch.tokens_cache_lesen, Some(300));
        assert_eq!(zug.verbrauch.tokens_aus, 42);
        assert_eq!(zug.verbrauch.tokens_denken, Some(12));
        let roh_items = zug.roh.as_ref().unwrap().as_array().unwrap();
        assert_eq!(roh_items.len(), 3);
        assert_eq!(roh_items[2]["arguments"], json!("{}"));

        // Incomplete due to token limit.
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 100);
        s.stueck(
            &sse_event(
                "response.incomplete",
                json!({"response": {"incomplete_details": {"reason": "max_output_tokens"}, "usage": {"input_tokens": 50, "output_tokens": 100}}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(s.ende().unwrap().stop, Stop::Laenge);

        // Failed response returns worst-case usage (`max_tokens` when output is missing).
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 800);
        s.stueck(
            &sse_event(
                "response.created",
                json!({"response": {"model": "gpt-6.1-sol"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        let err = s
            .stueck(
                &sse_event(
                    "response.failed",
                    json!({"response": {"error": {"message": "Modell überlastet"}}}),
                ),
                &mut |_| {},
            )
            .unwrap_err();
        match err {
            HttpFehler::Stream { meldung, verbrauch } => {
                assert_eq!(meldung, "Modell überlastet");
                assert_eq!(verbrauch.unwrap().tokens_aus, 800);
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }

        // Stream ending before `response.completed` reports truncation with worst-case usage.
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 256);
        s.stueck(
            &sse_event("response.output_text.delta", json!({"delta": "Anfang"})),
            &mut |_| {},
        )
        .unwrap();
        match s.ende().unwrap_err() {
            HttpFehler::Stream { verbrauch, .. } => {
                assert_eq!(verbrauch.unwrap().tokens_aus, 256);
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }
    }

    #[tokio::test]
    async fn status_errors_map_and_debug_hides_key() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let client = OpenAi::neu("sk-geheim-1234", OpenAiKonfig::default()).unwrap();
        let debug = format!("{client:?}");
        assert!(!debug.contains("sk-geheim-1234"));
        assert!(debug.contains("<verborgen>"));

        async fn ein_status(antwort_roh: &'static str) -> HttpFehler {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let adr = l.local_addr().unwrap();
            tokio::spawn(async move {
                let (mut s, _) = crate::test_timeout("accept", l.accept()).await.unwrap();
                let mut buf = [0u8; 4096];
                let _ = crate::test_timeout("read", s.read(&mut buf)).await;
                crate::test_timeout("write", s.write_all(antwort_roh.as_bytes()))
                    .await
                    .unwrap();
            });
            let c = OpenAi::neu(
                "sk-test",
                OpenAiKonfig {
                    basis_url: format!("http://{adr}"),
                    ..Default::default()
                },
            )
            .unwrap();
            c.pruefen().await.unwrap_err()
        }

        assert!(matches!(
            ein_status("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n").await,
            HttpFehler::Unberechtigt
        ));
        assert!(matches!(
            ein_status("HTTP/1.1 429 Too Many Requests\r\nRetry-After: 7\r\nContent-Length: 0\r\n\r\n").await,
            HttpFehler::ZuViele { retry_after } if retry_after == Some(std::time::Duration::from_secs(7))
        ));
        assert!(matches!(
            ein_status("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n").await,
            HttpFehler::Server { status: 503 }
        ));
        let body_400 = r#"{"error":{"message":"Ungültiges Schema"}}"#;
        let resp_400: &'static str = Box::leak(
            format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Length: {}\r\n\r\n{body_400}",
                body_400.len()
            )
            .into_boxed_str(),
        );
        assert!(matches!(
            ein_status(resp_400).await,
            HttpFehler::Anfrage { status: 400, meldung } if meldung == "Ungültiges Schema"
        ));
    }

    #[test]
    fn free_tutor_tool_names_match_openai_pattern() {
        let wahl = skills::waehle(skills::FREI);
        assert!(!wahl.is_empty());
        for skill in &wahl {
            for name in &skill.werkzeuge {
                assert!(
                    (1..=64).contains(&name.len())
                        && name
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
                    "ungültiger Werkzeugname: {name}"
                );
            }
        }
    }

    #[test]
    fn the_effort_goes_along_as_reasoning_effort() {
        let mit = |aufwand: Option<&str>| {
            OpenAi::neu(
                "k",
                OpenAiKonfig {
                    aufwand: aufwand.map(String::from),
                    ..OpenAiKonfig::default()
                },
            )
            .unwrap()
            .body(&test_bitte())
        };
        assert_eq!(mit(Some("low"))["reasoning"], json!({"effort": "low"}));
        assert!(mit(None).get("reasoning").is_none());
    }

    #[test]
    fn per_request_effort_overrides_configured_reasoning_effort() {
        let o = OpenAi::neu(
            "k",
            OpenAiKonfig {
                aufwand: Some("medium".into()),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        let bitte = test_bitte();
        assert_eq!(
            o.body_mit_aufwand(&bitte, Some("low"))["reasoning"],
            json!({"effort": "low"})
        );
        assert_eq!(
            o.body_mit_aufwand(&bitte, Some("high"))["reasoning"],
            json!({"effort": "high"})
        );
        assert_eq!(
            o.body_mit_aufwand(&bitte, Some("invalid"))["reasoning"],
            json!({"effort": "medium"})
        );
        assert_eq!(
            o.body_mit_aufwand(&bitte, None)["reasoning"],
            json!({"effort": "medium"})
        );
    }

    #[test]
    fn subscription_request_omits_max_output_tokens_and_skips_cost() {
        let client = OpenAi::neu(
            "oauth-token",
            OpenAiKonfig {
                abo: true,
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        assert!(!client.kostet());

        let body = client.body(&test_bitte());
        assert!(body.get("max_output_tokens").is_none());
        assert_eq!(body["store"], false);
        assert_eq!(body["stream"], true);
        assert_eq!(body["instructions"], "Du bist ein Tutor.");
    }

    /// LV1982: non-text SSE events (reasoning / tool arguments) fire the heartbeat hook.
    #[test]
    fn non_text_sse_events_fire_heartbeat() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let zaehler = Arc::new(AtomicUsize::new(0));
        let z = Arc::clone(&zaehler);
        let mut s =
            OpenAiSammler::neu("gpt-6.1-sol", 500).mit_lebenszeichen(Some(Arc::new(move || {
                z.fetch_add(1, Ordering::SeqCst);
            })));
        let mut gestreamt = String::new();
        for chunk in [
            b"event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"model\":\"gpt-6.1-sol\"}}\n\n".as_slice(),
            b"event: response.function_call_arguments.delta\ndata: {\"type\":\"response.function_call_arguments.delta\",\"delta\":\"{\\\"a\\\":1}\"}\n\n".as_slice(),
        ] {
            s.stueck(chunk, &mut |t| gestreamt.push_str(t)).unwrap();
        }
        assert!(gestreamt.is_empty());
        assert_eq!(zaehler.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn foreign_raw_falls_back_to_teile_for_openai() {
        let bitte = Bitte {
            system: "S".into(),
            nachrichten: vec![
                // Anthropic raw blocks must fall back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![
                        Teil::Text("Hallo".into()),
                        Teil::Aufruf(WerkzeugAufruf {
                            id: "t1".into(),
                            name: "brett_lege".into(),
                            eingabe: json!({"a": 1}),
                        }),
                    ],
                    roh: Some(json!([
                        {"type": "thinking", "thinking": "x", "signature": "sig"},
                        {"type": "tool_use", "id": "t1", "name": "brett_lege", "input": {"a": 1}},
                    ])),
                },
                // Gemini raw parts must fall back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Gemini-Text".into())],
                    roh: Some(json!([
                        {"text": "Gemini-Text", "thought": false},
                        {"functionCall": {"name": "suche", "args": {}}},
                    ])),
                },
                // Empty raw array falls back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Leer".into())],
                    roh: Some(json!([])),
                },
                // Persisted broken OpenAI function_call items (truncated JSON, object or empty
                // arguments) must also fall back to `teile` instead of causing HTTP 400 on replay.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Aufruf(WerkzeugAufruf {
                        id: "c_trunc".into(),
                        name: "brett_block".into(),
                        eingabe: json!({}),
                    })],
                    roh: Some(json!([
                        {"type": "reasoning", "id": "rs_old", "encrypted_content": "enc"},
                        {"type": "function_call", "call_id": "c_trunc", "name": "brett_block", "arguments": "{\"block\": {\"art\":"},
                    ])),
                },
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Aufruf(WerkzeugAufruf {
                        id: "c_obj".into(),
                        name: "brett_lege".into(),
                        eingabe: json!({"n": 2}),
                    })],
                    roh: Some(json!([
                        {"type": "function_call", "call_id": "c_obj", "name": "brett_lege", "arguments": {"n": 2}},
                    ])),
                },
                // Valid single OpenAI item passes through verbatim.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("ignoriert".into())],
                    roh: Some(json!({
                        "type": "message",
                        "role": "assistant",
                        "content": [{"type": "output_text", "text": "Roh-Nachricht"}],
                    })),
                },
            ],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        let body = bitte_aus(&bitte, "gpt-6.1-sol", 512);
        let input = body["input"].as_array().unwrap();
        assert_eq!(input[0], json!({"role": "assistant", "content": "Hallo"}));
        assert_eq!(
            input[1],
            json!({"type": "function_call", "call_id": "t1", "name": "brett_lege", "arguments": "{\"a\":1}"})
        );
        assert_eq!(
            input[2],
            json!({"role": "assistant", "content": "Gemini-Text"})
        );
        assert_eq!(input[3], json!({"role": "assistant", "content": "Leer"}));
        assert_eq!(
            input[4],
            json!({"type": "function_call", "call_id": "c_trunc", "name": "brett_block", "arguments": "{}"})
        );
        assert_eq!(
            input[5],
            json!({"type": "function_call", "call_id": "c_obj", "name": "brett_lege", "arguments": "{\"n\":2}"})
        );
        assert_eq!(input[6]["type"], "message");
    }

    #[test]
    fn invalid_tool_call_json_fails_at_ende_with_billed_usage() {
        // With reported usage in `response.completed`: fails with real reported tokens (not 0).
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 500);
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "function_call", "call_id": "c1", "name": "loesche", "arguments": "{kaputt"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event(
                "response.completed",
                json!({"response": {"usage": {"input_tokens": 80, "output_tokens": 35}}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        match s.ende().unwrap_err() {
            HttpFehler::Stream { meldung, verbrauch } => {
                assert!(meldung.contains("loesche"), "{meldung}");
                let v = verbrauch.expect("usage must be reported");
                assert_eq!(v.tokens_ein, 80);
                assert_eq!(v.tokens_aus, 35);
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }

        // Without usage in `response.completed`: falls back to worst-case `max_tokens` (not 0).
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 500);
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "function_call", "call_id": "c1", "name": "loesche", "arguments": "{kaputt"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event("response.completed", json!({"response": {}})),
            &mut |_| {},
        )
        .unwrap();
        match s.ende().unwrap_err() {
            HttpFehler::Stream { verbrauch, .. } => {
                assert_eq!(verbrauch.unwrap().tokens_aus, 500);
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }

        // `response.incomplete` with non-length reason still fails on broken JSON.
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 500);
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "function_call", "call_id": "c1", "name": "loesche", "arguments": "{kaputt"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event(
                "response.incomplete",
                json!({"response": {"incomplete_details": {"reason": "content_filter"}, "usage": {"input_tokens": 40, "output_tokens": 20}}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        assert!(matches!(s.ende().unwrap_err(), HttpFehler::Stream { .. }));
    }

    #[test]
    fn truncated_tool_call_at_max_output_tokens_returns_stop_laenge_and_empty_args() {
        let mut s = OpenAiSammler::neu("gpt-6.1-sol", 500);
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "reasoning", "id": "rs_1", "encrypted_content": "enc_1"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "function_call", "call_id": "c1", "name": "brett_block", "arguments": "{\"block\": {\"art\":"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event(
                "response.incomplete",
                json!({
                    "response": {
                        "incomplete_details": {"reason": "max_output_tokens"},
                        "usage": {"input_tokens": 120, "output_tokens": 500}
                    }
                }),
            ),
            &mut |_| {},
        )
        .unwrap();
        let zug = s.ende().unwrap();
        assert_eq!(zug.stop, Stop::Laenge);
        assert_eq!(zug.aufrufe.len(), 1);
        assert_eq!(zug.aufrufe[0].id, "c1");
        assert_eq!(zug.aufrufe[0].name, "brett_block");
        assert_eq!(zug.aufrufe[0].eingabe, json!({}));
        assert_eq!(zug.verbrauch.tokens_ein, 120);
        assert_eq!(zug.verbrauch.tokens_aus, 500);

        // `roh` keeps sibling reasoning items and replaces truncated arguments with valid JSON.
        let roh = zug.roh.as_ref().unwrap();
        let items = roh.as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["type"], "reasoning");
        assert_eq!(items[1]["arguments"], json!("{}"));

        // Replaying the persisted turn emits both reasoning and valid JSON-string arguments.
        let replay = bitte_aus(
            &Bitte {
                system: "S".into(),
                nachrichten: vec![Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Aufruf(zug.aufrufe[0].clone())],
                    roh: zug.roh.clone(),
                }],
                werkzeuge: vec![],
                wahl: Wahl::Auto,
            },
            "gpt-6.1-sol",
            500,
        );
        let input = replay["input"].as_array().unwrap();
        assert_eq!(input.len(), 2);
        assert_eq!(input[0]["type"], "reasoning");
        assert_eq!(input[1]["arguments"], json!("{}"));
    }

    #[test]
    fn tool_call_arguments_as_json_object_are_taken_directly() {
        let mut s = OpenAiSammler::neu("anthropic/claude-sonnet-4", 500);
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "reasoning", "id": "rs_2", "encrypted_content": "enc_2"}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event(
                "response.output_item.done",
                json!({"item": {"type": "function_call", "call_id": "c1", "name": "brett_lege", "arguments": {"n": 2, "ok": true}}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        s.stueck(
            &sse_event(
                "response.completed",
                json!({"response": {"usage": {"input_tokens": 10, "output_tokens": 5}}}),
            ),
            &mut |_| {},
        )
        .unwrap();
        let zug = s.ende().unwrap();
        assert_eq!(zug.stop, Stop::Werkzeug);
        assert_eq!(zug.aufrufe.len(), 1);
        assert_eq!(zug.aufrufe[0].eingabe, json!({"n": 2, "ok": true}));

        // `roh` normalizes object arguments to a valid JSON string so replay passes schema checks.
        let roh = zug.roh.as_ref().unwrap();
        let items = roh.as_array().unwrap();
        assert_eq!(items.len(), 2);
        let args_str = items[1]["arguments"]
            .as_str()
            .expect("raw function_call arguments must be a JSON string");
        assert_eq!(
            serde_json::from_str::<Value>(args_str).unwrap(),
            json!({"n": 2, "ok": true})
        );

        let replay = bitte_aus(
            &Bitte {
                system: "S".into(),
                nachrichten: vec![Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Aufruf(zug.aufrufe[0].clone())],
                    roh: zug.roh.clone(),
                }],
                werkzeuge: vec![],
                wahl: Wahl::Auto,
            },
            "gpt-6.1-sol",
            500,
        );
        let input = replay["input"].as_array().unwrap();
        assert_eq!(input.len(), 2);
        assert_eq!(input[0]["type"], "reasoning");
        let replay_args = input[1]["arguments"]
            .as_str()
            .expect("replayed function_call arguments must be a JSON string");
        assert_eq!(
            serde_json::from_str::<Value>(replay_args).unwrap(),
            json!({"n": 2, "ok": true})
        );
    }

    #[test]
    fn openrouter_preset() {
        let konfig = OpenAiKonfig::openrouter("anthropic/claude-sonnet-4");
        assert_eq!(konfig.basis_url, OPENROUTER_URL);
        assert_eq!(konfig.modell, "anthropic/claude-sonnet-4");
        assert!(!konfig.abo);
        assert_eq!(OPENROUTER_MODELLE[0].id, OPENROUTER_MODELL);
        assert_eq!(OPENROUTER_MODELLE[1].id, OPENROUTER_SCHNELL_MODELL);
        assert!(OPENROUTER_MODELLE
            .iter()
            .any(|m| m.id == "anthropic/claude-sonnet-4"));
        assert!(OPENROUTER_MODELLE
            .iter()
            .any(|m| m.id == "google/gemini-2.5-flash"));
        assert!(OPENROUTER_MODELLE
            .iter()
            .any(|m| m.id == "google/gemini-2.5-pro"));
        assert!(OPENROUTER_MODELLE.iter().any(|m| m.id == "openai/gpt-4o"));
        assert!(OpenAi::openrouter("sk-test", konfig).is_ok());
    }

    #[tokio::test]
    async fn openrouter_pruefen_maps_errors_to_clear_german_messages() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        async fn starte(antwort: String) -> String {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let adr = l.local_addr().unwrap();
            tokio::spawn(async move {
                let (mut s, _) = crate::test_timeout("accept", l.accept()).await.unwrap();
                let mut buf = [0u8; 4096];
                let _ = crate::test_timeout("read", s.read(&mut buf)).await;
                let _ = crate::test_timeout("write", s.write_all(antwort.as_bytes())).await;
            });
            format!("http://{adr}/api/v1")
        }

        // 1. Locally malformed model ID is caught before any network call.
        let bad_local = OpenAi::openrouter(
            "sk-or-v1-test",
            OpenAiKonfig {
                basis_url: "http://127.0.0.1:1/api/v1".into(),
                modell: "kein-slash".into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        let err = bad_local.pruefen().await.unwrap_err();
        assert_eq!(err, HttpFehler::ModellUnbekannt);
        assert!(err.to_string().contains("Modell-ID"));

        // 2. HTTP 401 & 403 -> Unberechtigt (no raw JSON dump).
        for status in ["401 Unauthorized", "403 Forbidden"] {
            let body = r#"{"error":{"message":"Invalid credentials","code":401}}"#;
            let url = starte(format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            ))
            .await;
            let client = OpenAi::openrouter(
                "sk-or-v1-falsch",
                OpenAiKonfig {
                    basis_url: url,
                    modell: OPENROUTER_MODELL.into(),
                    ..OpenAiKonfig::default()
                },
            )
            .unwrap();
            let err = client.pruefen().await.unwrap_err();
            assert_eq!(err, HttpFehler::Unberechtigt);
            let text = err.to_string();
            assert!(text.contains("API-Schlüssel"), "{text}");
            assert!(!text.contains('{'), "{text}");
        }

        // 3. HTTP 402 -> Guthaben (no raw JSON dump).
        let body_402 = r#"{"error":{"message":"Insufficient credits","code":402}}"#;
        let url_402 = starte(format!(
            "HTTP/1.1 402 Payment Required\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_402}",
            body_402.len()
        ))
        .await;
        let client_402 = OpenAi::openrouter(
            "sk-or-v1-leer",
            OpenAiKonfig {
                basis_url: url_402,
                modell: OPENROUTER_MODELL.into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        let err_402 = client_402.pruefen().await.unwrap_err();
        assert_eq!(err_402, HttpFehler::Guthaben);
        assert!(err_402.to_string().contains("Guthaben"), "{err_402}");
        assert!(!err_402.to_string().contains('{'), "{err_402}");

        // 4. HTTP 200 on /key with exhausted limit_remaining -> Guthaben.
        let body_limit = r#"{"data":{"limit":5.0,"limit_remaining":0.0}}"#;
        let url_limit = starte(format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_limit}",
            body_limit.len()
        ))
        .await;
        let client_limit = OpenAi::openrouter(
            "sk-or-v1-limit",
            OpenAiKonfig {
                basis_url: url_limit,
                modell: OPENROUTER_MODELL.into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        assert_eq!(
            client_limit.pruefen().await.unwrap_err(),
            HttpFehler::Guthaben
        );

        // 5. HTTP 404 & HTTP 400 invalid model -> ModellUnbekannt.
        for (status, body) in [
            (
                "404 Not Found",
                r#"{"error":{"message":"No endpoints found for foo/bar","code":404}}"#,
            ),
            (
                "400 Bad Request",
                r#"{"error":{"message":"foo/bar is not a valid model ID","code":400}}"#,
            ),
        ] {
            let url = starte(format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            ))
            .await;
            let client = OpenAi::openrouter(
                "sk-or-v1-test",
                OpenAiKonfig {
                    basis_url: url,
                    modell: "foo/bar".into(),
                    ..OpenAiKonfig::default()
                },
            )
            .unwrap();
            let err = client.pruefen().await.unwrap_err();
            assert_eq!(err, HttpFehler::ModellUnbekannt);
            assert!(err.to_string().contains("Modell-ID"), "{err}");
            assert!(!err.to_string().contains('{'), "{err}");
        }

        // 6. Non-model HTTP 404 stays HttpFehler::Anfrage { status: 404 } (no false ModellUnbekannt).
        let body_404_other = r#"{"error":{"message":"Voice resource not available","code":404}}"#;
        let url_404_other = starte(format!(
            "HTTP/1.1 404 Not Found\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_404_other}",
            body_404_other.len()
        ))
        .await;
        let client_404_other = OpenAi::openrouter(
            "sk-or-v1-test",
            OpenAiKonfig {
                basis_url: url_404_other,
                modell: OPENROUTER_MODELL.into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        assert_eq!(
            client_404_other.pruefen().await.unwrap_err(),
            HttpFehler::Anfrage {
                status: 404,
                meldung: "Voice resource not available".into(),
            }
        );

        // 7. HTTP 429 -> ZuViele.
        let body_429 = r#"{"error":{"message":"Rate limit exceeded","code":429}}"#;
        let url_429 = starte(format!(
            "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 5\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_429}",
            body_429.len()
        ))
        .await;
        let client_429 = OpenAi::openrouter(
            "sk-or-v1-test",
            OpenAiKonfig {
                basis_url: url_429,
                modell: OPENROUTER_MODELL.into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        let err_429 = client_429.pruefen().await.unwrap_err();
        assert!(matches!(err_429, HttpFehler::ZuViele { .. }), "{err_429:?}");
        assert!(
            err_429.to_string().contains("Zu viele Anfragen"),
            "{err_429}"
        );
    }

    #[tokio::test]
    async fn openrouter_uses_v1_path_free_model_id_and_optional_headers_while_openai_stays_unchanged(
    ) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        async fn fange_request(antwort: &'static str) -> (String, tokio::task::JoinHandle<String>) {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let adr = l.local_addr().unwrap();
            let handle = tokio::spawn(async move {
                let (mut s, _) = crate::test_timeout("accept", l.accept()).await.unwrap();
                let mut buf = [0u8; 8192];
                let n = crate::test_timeout("read", s.read(&mut buf)).await.unwrap();
                crate::test_timeout("write", s.write_all(antwort.as_bytes()))
                    .await
                    .unwrap();
                String::from_utf8_lossy(&buf[..n]).into_owned()
            });
            (format!("http://{adr}"), handle)
        }

        // 1. OpenRouter streaming request with free model ID sends /api/v1/responses + headers.
        let sse = concat!(
            "event: response.created\ndata: {\"response\":{\"model\":\"google/gemini-2.5-pro\"}}\n\n",
            "event: response.output_text.delta\ndata: {\"delta\":\"Antwort\"}\n\n",
            "event: response.completed\ndata: {\"response\":{\"model\":\"google/gemini-2.5-pro\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}}\n\n",
        );
        let sse_resp: &'static str = Box::leak(
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                sse.len()
            )
            .into_boxed_str(),
        );
        let (base, srv) = fange_request(sse_resp).await;
        let client = OpenAi::openrouter(
            "sk-or-v1-test",
            OpenAiKonfig {
                basis_url: format!("{base}/api/v1"),
                modell: "google/gemini-2.5-pro".into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        let mut gestreamt = String::new();
        let zug = client
            .sende_bitte(&test_bitte(), &mut |t| gestreamt.push_str(t))
            .await
            .unwrap();
        let req = srv.await.unwrap();
        assert_eq!(gestreamt, "Antwort");
        assert_eq!(zug.modell, "google/gemini-2.5-pro");
        assert!(req.starts_with("POST /api/v1/responses "), "{req}");
        let req_lower = req.to_ascii_lowercase();
        assert!(req_lower.contains("authorization: bearer sk-or-v1-test"));
        assert!(req_lower.contains(&format!(
            "http-referer: {}",
            OPENROUTER_REFERER.to_ascii_lowercase()
        )));
        assert!(req_lower.contains(&format!(
            "x-title: {}",
            OPENROUTER_TITLE.to_ascii_lowercase()
        )));
        assert!(req.contains("\"model\":\"google/gemini-2.5-pro\""));

        // 2. OpenRouter pruefen() hits /api/v1/key with OpenRouter headers.
        let (base, srv) = fange_request("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").await;
        let client = OpenAi::openrouter(
            "sk-or-v1-test",
            OpenAiKonfig {
                basis_url: format!("{base}/api/v1"),
                modell: "deepseek/deepseek-r1:free".into(),
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        client.pruefen().await.unwrap();
        let req = srv.await.unwrap();
        assert!(req.starts_with("GET /api/v1/key "), "{req}");
        assert!(req.to_ascii_lowercase().contains("x-title: brainfog"));

        // 3. Standard OpenAI client stays 100% unchanged (hits /v1/models, no OpenRouter headers).
        let (base, srv) = fange_request("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").await;
        let openai = OpenAi::neu(
            "sk-openai-test",
            OpenAiKonfig {
                basis_url: base,
                ..OpenAiKonfig::default()
            },
        )
        .unwrap();
        openai.pruefen().await.unwrap();
        let req = srv.await.unwrap();
        assert!(req.starts_with("GET /v1/models "), "{req}");
        assert!(!req.to_ascii_lowercase().contains("http-referer:"));
        assert!(!req.to_ascii_lowercase().contains("x-title:"));
    }

    #[test]
    fn openrouter_sse_handles_keepalives_done_marker_split_utf8_and_message_event() {
        let strom = concat!(
            ": OPENROUTER PROCESSING\n\n",
            "data:   \n\n",
            "data: {\"type\":\"response.created\",\"response\":{\"model\":\"anthropic/claude-sonnet-4\"}}\n\n",
            ": OPENROUTER PROCESSING\n\n",
            "event: message\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Übung → 🚀\"}\n\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"model\":\"anthropic/claude-sonnet-4\",\"usage\":{\"input_tokens\":12,\"output_tokens\":4}}}\n\n",
            "data: [DONE]\n\n",
        );

        let mut s = OpenAiSammler::neu("anthropic/claude-sonnet-4", 512);
        let mut gestreamt = String::new();
        // 1-byte chunks split every multi-byte UTF-8 character across chunk boundaries.
        for b in strom.as_bytes().chunks(1) {
            s.stueck(b, &mut |t| gestreamt.push_str(t)).unwrap();
        }
        let zug = s.ende().unwrap();
        assert_eq!(gestreamt, "Übung → 🚀");
        assert_eq!(zug.text, "Übung → 🚀");
        assert_eq!(zug.modell, "anthropic/claude-sonnet-4");
        assert_eq!(zug.verbrauch.tokens_ein, 12);
        assert_eq!(zug.verbrauch.tokens_aus, 4);
    }

    #[test]
    fn openrouter_error_frame_returns_provider_message_instead_of_broken_line() {
        // OpenRouter mid-stream error without `event: error` or top-level `"type": "error"`.
        let mut s = OpenAiSammler::neu("anthropic/claude-sonnet-4", 512);
        let err = s
            .stueck(
                b": OPENROUTER PROCESSING\n\ndata: {\"error\":{\"code\":502,\"message\":\"Provider returned error\"}}\n\n",
                &mut |_| {},
            )
            .unwrap_err();
        match err {
            HttpFehler::Stream { meldung, verbrauch } => {
                assert_eq!(meldung, "Provider returned error");
                assert_eq!(verbrauch, Some(lern_core::ki::Verbrauch::default()));
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }

        // String-valued error field still reports its concrete message.
        let mut s = OpenAiSammler::neu("anthropic/claude-sonnet-4", 512);
        let err = s
            .stueck(b"data: {\"error\":\"Upstream timeout\"}\n\n", &mut |_| {})
            .unwrap_err();
        match err {
            HttpFehler::Stream { meldung, .. } => assert_eq!(meldung, "Upstream timeout"),
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }

        // Truly malformed non-JSON data still fails as broken stream line.
        let mut s = OpenAiSammler::neu("anthropic/claude-sonnet-4", 512);
        let err = s.stueck(b"data: {kaputt\n\n", &mut |_| {}).unwrap_err();
        match err {
            HttpFehler::Stream { meldung, .. } => {
                assert_eq!(meldung, "kaputte Zeile im Datenstrom")
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }
    }
}
