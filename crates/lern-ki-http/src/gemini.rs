use std::future::Future;

use lern_core::dialog::{Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugAufruf, Zug};
use lern_core::korrektur::FOTO_TOKENS;
use serde_json::{json, Value};

use crate::anbieter::Anbieter;
use crate::gefuehrt::Modellwahl;
use crate::sse::{SseLeser, Zaehler};
use crate::{
    geheime_kopfzeile, http_client_mit, netzfehler, nur_ok, HttpFehler, STANDARD_MAX_TOKENS,
};

pub const GEMINI_URL: &str = "https://generativelanguage.googleapis.com";
pub const GEMINI_MODELL: &str = "gemini-4-argon";

/// How long Gemini may stay silent (head and per-chunk stream idle timeout). It sends nothing
/// while it thinks, not even the head of the answer; Gemini 4 Carbon at „Mittel“ and „Hoch“
/// thought longer than 60 s (Z1b, test point 38), so 90 s avoids premature aborts while still
/// breaking hangs well before the 180 s UI warning (#3027).
const GEMINI_STILLE: std::time::Duration = std::time::Duration::from_secs(90);

/// Gemini models offered in the settings dialog, in display order.
pub const GEMINI_MODELLE: &[Modellwahl] = &[
    Modellwahl {
        id: "gemini-4-argon",
        name: "Gemini 4 Argon (normal)",
        hinweis: "Stark, Standard (Empfehlung)",
    },
    Modellwahl {
        id: "gemini-3.8-flash",
        name: "Gemini 3.8 Flash (schnell)",
        hinweis: "Schnell und günstig",
    },
    Modellwahl {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        hinweis: "Stark, günstiger als Argon",
    },
    Modellwahl {
        id: "gemini-4-carbon",
        name: "Gemini 4 Carbon",
        hinweis: "Stark und schnell",
    },
    Modellwahl {
        id: "gemini-helium",
        name: "Gemini Helium",
        hinweis: "Schnell und günstig, 1M Kontext",
    },
    Modellwahl {
        id: "gemini-3.5-flash-lite",
        name: "Gemini 3.5 Flash-Lite",
        hinweis: "Sehr günstig, einfache Fragen",
    },
];

#[derive(Debug, Clone, PartialEq)]
pub struct GeminiKonfig {
    /// Without trailing slash; the test server replaces it.
    pub basis_url: String,
    pub modell: String,
    pub max_tokens: u32,
    /// `thinkingConfig.thinkingLevel` (`minimal`, `low`, `medium`, `high`); `None` leaves it to
    /// the model (0.7, K8). `"minimal"` falls back to `"low"` on non-Flash/Helium models.
    pub aufwand: Option<String>,
}

impl Default for GeminiKonfig {
    fn default() -> Self {
        GeminiKonfig {
            basis_url: GEMINI_URL.into(),
            modell: GEMINI_MODELL.into(),
            max_tokens: STANDARD_MAX_TOKENS,
            aufwand: None,
        }
    }
}

#[derive(Clone)]
pub struct Gemini {
    http: reqwest::Client,
    konfig: GeminiKonfig,
    api_key: String,
    verbindung: Option<String>,
    lebenszeichen: Option<crate::sse::Lebenszeichen>,
    wiretap: Option<crate::wiretap::Wiretap>,
    stille: std::time::Duration,
}

/// Never prints the key.
impl std::fmt::Debug for Gemini {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Gemini")
            .field("konfig", &self.konfig)
            .field("api_key", &"<verborgen>")
            .field("verbindung", &self.verbindung)
            .finish()
    }
}

impl Gemini {
    pub fn neu(api_key: &str, konfig: GeminiKonfig) -> Result<Self, HttpFehler> {
        let http = http_client_mit(&konfig.basis_url, GEMINI_STILLE)?;
        Ok(Gemini {
            http,
            konfig,
            api_key: api_key.to_string(),
            verbindung: None,
            lebenszeichen: None,
            wiretap: None,
            stille: GEMINI_STILLE,
        })
    }

    #[cfg(test)]
    fn mit_stille(mut self, stille: std::time::Duration) -> Self {
        self.http = http_client_mit(&self.konfig.basis_url, stille).unwrap();
        self.stille = stille;
        self
    }

    /// The connection this key belongs to (`verbindungen.json`).
    pub fn mit_verbindung(mut self, verbindung: Option<String>) -> Self {
        self.verbindung = verbindung;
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

    pub fn konfig(&self) -> &GeminiKonfig {
        &self.konfig
    }

    pub fn body(&self, bitte: &Bitte) -> Value {
        self.body_mit_aufwand(bitte, None)
    }

    /// Like [`body`], overriding `thinkingConfig.thinkingLevel` when `aufwand` is valid.
    /// `"minimal"` is kept for Flash/Helium models and mapped down to `"low"` otherwise.
    pub fn body_mit_aufwand(&self, bitte: &Bitte, aufwand: Option<&str>) -> Value {
        let mut body = bitte_aus(bitte, self.konfig.max_tokens);
        let aufwand = aufwand
            .filter(|a| ist_gueltiger_gemini_aufwand(a))
            .or(self.konfig.aufwand.as_deref());
        if let Some(a) = aufwand {
            let level = gemini_thinking_level(&self.konfig.modell, a);
            body["generationConfig"]["thinkingConfig"] = json!({ "thinkingLevel": level });
        }
        body
    }

    /// Marked sensitive so the key never shows up in debug output. Key goes only in this header,
    /// never in the URL.
    fn key_header(&self) -> Result<reqwest::header::HeaderValue, HttpFehler> {
        geheime_kopfzeile(&self.api_key)
    }

    /// Whether the key works, for "Verbindung testen": the list of models costs no tokens.
    pub async fn pruefen(&self) -> Result<(), HttpFehler> {
        let url = format!(
            "{}/v1beta/models",
            self.konfig.basis_url.trim_end_matches('/')
        );
        let antwort = self
            .http
            .get(url)
            .header("x-goog-api-key", self.key_header()?)
            .send()
            .await
            .map_err(netzfehler)?;
        nur_ok(antwort).await.map(drop)
    }

    async fn senden_mit_aufwand(
        &self,
        bitte: &Bitte,
        aufwand: Option<&str>,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Zug, HttpFehler> {
        let url = format!(
            "{}/v1beta/models/{}:streamGenerateContent?alt=sse",
            self.konfig.basis_url.trim_end_matches('/'),
            self.konfig.modell
        );
        let body = self.body_mit_aufwand(bitte, aufwand);
        let request_bytes = crate::wiretap::serialisiere_einmal(&body);
        let warte_kopf = std::time::Instant::now();
        let antwort = match self
            .http
            .post(&url)
            .header("x-goog-api-key", self.key_header()?)
            .header("content-type", "application/json")
            .body(request_bytes.clone())
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() && !e.is_connect() {
                    HttpFehler::Netz(format!(
                        "Zeitüberschreitung: {} antwortet seit {:.1} s nicht (Stall-Timeout {} s, timed out)",
                        self.konfig.modell,
                        warte_kopf.elapsed().as_secs_f64(),
                        self.stille.as_secs()
                    ))
                } else {
                    netzfehler(e)
                }
            }) {
            Ok(a) => a,
            Err(e) => {
                crate::wiretap::melde_http_wire(
                    self.wiretap.as_ref(),
                    "gemini",
                    &self.konfig.modell,
                    &url,
                    request_bytes,
                    None,
                    None,
                    warte_kopf,
                    Some(e.to_string()),
                );
                return Err(e);
            }
        };

        let status = antwort.status().as_u16();
        let mut antwort = match nur_ok(antwort).await {
            Ok(a) => a,
            Err(e) => {
                crate::wiretap::melde_http_wire(
                    self.wiretap.as_ref(),
                    "gemini",
                    &self.konfig.modell,
                    &url,
                    request_bytes,
                    Some(status),
                    None,
                    warte_kopf,
                    Some(e.to_string()),
                );
                return Err(e);
            }
        };
        if let Some(l) = &self.lebenszeichen {
            l();
        }
        let mut sammler = GeminiSammler::neu(&self.konfig.modell, self.konfig.max_tokens)
            .mit_lebenszeichen(self.lebenszeichen.clone());
        let mut wire_antwort = self
            .wiretap
            .as_ref()
            .map(|_| crate::wiretap::AntwortSammler::neu());
        let ergebnis = loop {
            let warte_chunk = std::time::Instant::now();
            match antwort.chunk().await {
                Ok(Some(stueck)) => {
                    if let Some(buf) = wire_antwort.as_mut() {
                        buf.push(&stueck);
                    }
                    if let Err(e) = sammler.stueck(&stueck, text) {
                        break Err(e);
                    }
                }
                Ok(None) => break sammler.ende(),
                Err(e) if e.is_timeout() => {
                    break Err(sammler.abbruch(&format!(
                        "Zeitüberschreitung im Datenstrom: {} sendet seit {:.1} s keinen Chunk (Stall-Timeout {} s, timed out)",
                        self.konfig.modell,
                        warte_chunk.elapsed().as_secs_f64(),
                        self.stille.as_secs()
                    )));
                }
                Err(e) => break Err(sammler.abbruch(&e.without_url().to_string())),
            }
        };
        crate::wiretap::melde_http_wire(
            self.wiretap.as_ref(),
            "gemini",
            &self.konfig.modell,
            &url,
            request_bytes,
            Some(status),
            wire_antwort,
            warte_kopf,
            ergebnis.as_ref().err().map(ToString::to_string),
        );
        ergebnis
    }
}

impl Anbieter for Gemini {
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
                if let Some(Value::Array(parts)) = n.roh.as_ref().filter(|r| ist_gemini_roh(r)) {
                    for part in parts {
                        if part.get("inlineData").is_some() {
                            fotos = fotos.saturating_add(1);
                        } else {
                            zeichen = zeichen.saturating_add(json_bytes(part));
                        }
                    }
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

fn ist_gueltiger_gemini_aufwand(a: &str) -> bool {
    a == "minimal" || crate::AUFWAENDE.contains(&a)
}

fn gemini_thinking_level<'a>(modell: &str, aufwand: &'a str) -> &'a str {
    if aufwand == "minimal" {
        let m = modell.to_ascii_lowercase();
        if m.contains("flash") || m.contains("helium") {
            "minimal"
        } else {
            "low"
        }
    } else {
        aufwand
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

/// Translates a provider-agnostic `Bitte` into a Gemini `generateContent` JSON body.
pub fn bitte_aus(bitte: &Bitte, max_tokens: u32) -> Value {
    let mut contents = Vec::new();
    for (i, nachricht) in bitte.nachrichten.iter().enumerate() {
        let vorherige_modell = bitte.nachrichten[..i]
            .iter()
            .rev()
            .find(|n| n.rolle == Rolle::Modell);
        nachricht_einreihen(nachricht, vorherige_modell, &mut contents);
    }

    let mut body = json!({
        "systemInstruction": {"parts": [{"text": bitte.system}]},
        "contents": contents,
        "generationConfig": {"maxOutputTokens": max_tokens},
    });

    if !bitte.werkzeuge.is_empty() {
        let declarations: Vec<Value> = bitte
            .werkzeuge
            .iter()
            .map(|w| {
                json!({
                    "name": w.name,
                    "description": w.beschreibung,
                    "parametersJsonSchema": w.schema,
                })
            })
            .collect();
        body["tools"] = json!([{"functionDeclarations": declarations}]);
        body["toolConfig"] = json!({
            "functionCallingConfig": {
                "mode": match bitte.wahl {
                    Wahl::Auto | Wahl::Parallel => "AUTO",
                    Wahl::Keine => "NONE",
                }
            }
        });
    }

    body
}

fn ist_gemini_roh(roh: &Value) -> bool {
    roh.as_array().is_some_and(|parts| {
        !parts.is_empty()
            && parts.iter().all(|p| {
                p.as_object().is_some_and(|obj| {
                    !obj.contains_key("type")
                        && (obj.contains_key("text")
                            || obj.contains_key("functionCall")
                            || obj.contains_key("thought")
                            || obj.contains_key("inlineData"))
                })
            })
    })
}

/// Finds `(function_name, gemini_gave_id)` for a `Teil::Ergebnis` in the preceding model message.
fn finde_aufruf(modell: Option<&Nachricht>, id: &str) -> (String, bool) {
    let Some(m) = modell else {
        return (String::new(), false);
    };
    if let Some(Value::Array(parts)) = m.roh.as_ref().filter(|r| ist_gemini_roh(r)) {
        let mut fc_nr = 0usize;
        for part in parts {
            let Some(fc) = part.get("functionCall").filter(|v| v.is_object()) else {
                continue;
            };
            let fc_id = fc["id"].as_str().filter(|s| !s.is_empty());
            let pos = fc_nr;
            fc_nr += 1;
            if fc_id == Some(id) {
                return (fc["name"].as_str().unwrap_or("").to_string(), true);
            }
            if fc_id.is_none() && format!("gemini-{pos}") == id {
                return (fc["name"].as_str().unwrap_or("").to_string(), false);
            }
        }
    }
    for teil in &m.teile {
        if let Teil::Aufruf(a) = teil {
            if a.id == id {
                return (a.name.clone(), false);
            }
        }
    }
    (String::new(), false)
}

fn nachricht_einreihen(
    nachricht: &Nachricht,
    vorherige_modell: Option<&Nachricht>,
    contents: &mut Vec<Value>,
) {
    match nachricht.rolle {
        Rolle::Nutzer => {
            let mut parts = Vec::new();
            for teil in &nachricht.teile {
                match teil {
                    Teil::Text(t) => parts.push(json!({"text": t})),
                    Teil::Bild { medientyp, daten } => parts.push(json!({
                        "inlineData": {
                            "mimeType": medientyp,
                            "data": daten,
                        }
                    })),
                    Teil::Ergebnis { id, text, fehler } => {
                        let (name, hat_id) = finde_aufruf(vorherige_modell, id);
                        let response = if *fehler {
                            json!({"error": text})
                        } else {
                            json!({"output": text})
                        };
                        let mut fr = json!({
                            "name": name,
                            "response": response,
                        });
                        if hat_id {
                            fr["id"] = json!(id);
                        }
                        parts.push(json!({"functionResponse": fr}));
                    }
                    Teil::Aufruf(_) => {}
                }
            }
            if !parts.is_empty() {
                contents.push(json!({
                    "role": "user",
                    "parts": parts,
                }));
            }
        }
        Rolle::Modell => {
            if let Some(roh) = nachricht.roh.as_ref().filter(|r| ist_gemini_roh(r)) {
                contents.push(json!({
                    "role": "model",
                    "parts": roh,
                }));
                return;
            }
            let mut parts = Vec::new();
            let mut erster_aufruf = true;
            for teil in &nachricht.teile {
                match teil {
                    Teil::Text(t) if !t.is_empty() => parts.push(json!({"text": t})),
                    Teil::Aufruf(a) => {
                        let mut part = json!({
                            "functionCall": {
                                "name": a.name,
                                "args": a.eingabe,
                            }
                        });
                        // Gemini 3+ rejects model turns without a thoughtSignature on the first
                        // functionCall; this bypass string marks adopted history from logs/other APIs.
                        if std::mem::take(&mut erster_aufruf) {
                            part["thoughtSignature"] = json!("skip_thought_signature_validator");
                        }
                        parts.push(part);
                    }
                    Teil::Text(_) | Teil::Bild { .. } | Teil::Ergebnis { .. } => {}
                }
            }
            if !parts.is_empty() {
                contents.push(json!({
                    "role": "model",
                    "parts": parts,
                }));
            }
        }
    }
}

/// I/O-free SSE collector for the Gemini `streamGenerateContent?alt=sse` endpoint.
pub struct GeminiSammler {
    sse: SseLeser,
    modell: String,
    z: Zaehler,
    text: String,
    aufrufe: Vec<WerkzeugAufruf>,
    roh: Vec<Value>,
    finish_reason: Option<String>,
    blockiert: bool,
    fertig: bool,
    lebenszeichen: Option<crate::sse::Lebenszeichen>,
}

impl GeminiSammler {
    pub fn neu(_modell: &str, max_tokens: u32) -> Self {
        GeminiSammler {
            sse: SseLeser::default(),
            // Empty until the provider names its model: a fallback to the chosen ID would show a
            // choice as if it were a report (MA1). Prices fall back where they are needed.
            modell: String::new(),
            z: Zaehler::neu(max_tokens),
            text: String::new(),
            aufrufe: Vec::new(),
            roh: Vec::new(),
            finish_reason: None,
            blockiert: false,
            fertig: false,
            lebenszeichen: None,
        }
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
        while let Some((_event, data)) = self.sse.naechstes().map_err(|m| self.abbruch(m))? {
            self.ereignis(&data, text)?;
            if let Some(l) = &self.lebenszeichen {
                l();
            }
        }
        Ok(())
    }

    fn ereignis(
        &mut self,
        data: &str,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<(), HttpFehler> {
        let v: Value =
            serde_json::from_str(data).map_err(|_| self.abbruch("kaputte Zeile im Datenstrom"))?;
        if let Some(err) = v.get("error").filter(|e| !e.is_null()) {
            let meldung = err["message"]
                .as_str()
                .or_else(|| err.as_str())
                .unwrap_or("Fehler im Antwortstrom.");
            return Err(self.z.fehler(meldung));
        }
        self.z.gestartet = true;
        if let Some(m) = v["modelVersion"].as_str().filter(|m| !m.is_empty()) {
            self.modell = m.to_string();
        }

        if let Some(parts) = v["candidates"][0]["content"]["parts"].as_array() {
            for part in parts {
                self.roh.push(part.clone());
                if part["thought"].as_bool() != Some(true) {
                    if let Some(t) = part["text"].as_str().filter(|s| !s.is_empty()) {
                        self.text.push_str(t);
                        text(t);
                    }
                }
                if let Some(fc) = part.get("functionCall").filter(|f| f.is_object()) {
                    let id = fc["id"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                        .unwrap_or_else(|| format!("gemini-{}", self.aufrufe.len()));
                    let name = fc["name"].as_str().unwrap_or("").to_string();
                    let eingabe = fc
                        .get("args")
                        .filter(|a| !a.is_null())
                        .cloned()
                        .unwrap_or_else(|| json!({}));
                    self.aufrufe.push(WerkzeugAufruf { id, name, eingabe });
                }
            }
        }

        if v["promptFeedback"]["blockReason"]
            .as_str()
            .is_some_and(|s| !s.is_empty())
        {
            self.blockiert = true;
            self.fertig = true;
        }
        if let Some(reason) = v["candidates"][0]["finishReason"]
            .as_str()
            .filter(|s| !s.is_empty())
        {
            self.finish_reason = Some(reason.to_string());
            self.fertig = true;
        }

        if let Some(u) = v.get("usageMetadata").filter(|u| !u.is_null()) {
            let prompt = u["promptTokenCount"].as_u64().unwrap_or(0);
            let cached = u["cachedContentTokenCount"].as_u64();
            self.z.verbrauch.tokens_ein = prompt.saturating_sub(cached.unwrap_or(0));
            self.z.verbrauch.tokens_cache_lesen = cached;
            let candidates = u["candidatesTokenCount"].as_u64().unwrap_or(0);
            let thoughts = u["thoughtsTokenCount"].as_u64();
            self.z.verbrauch.tokens_denken = thoughts;
            self.z.verbrauch.tokens_aus = candidates.saturating_add(thoughts.unwrap_or(0));
            if self.fertig {
                self.z.ausgabe_gemeldet = true;
            }
        }
        Ok(())
    }

    pub fn abbruch(&self, meldung: &str) -> HttpFehler {
        self.z.abbruch(meldung)
    }

    /// End of the body: only a stream with `finishReason` or `promptFeedback.blockReason` is complete.
    pub fn ende(self) -> Result<Zug, HttpFehler> {
        if !self.sse.leer() || !self.fertig {
            return Err(self.abbruch("Verbindung vor dem Ende abgebrochen"));
        }
        let stop = if self.blockiert {
            Stop::Ablehnung
        } else {
            match self.finish_reason.as_deref() {
                Some("MAX_TOKENS") => Stop::Laenge,
                Some("SAFETY" | "RECITATION" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII") => {
                    Stop::Ablehnung
                }
                _ if !self.aufrufe.is_empty() => Stop::Werkzeug,
                _ => Stop::Ende,
            }
        };
        let roh = (!self.roh.is_empty()).then_some(Value::Array(self.roh));
        Ok(Zug {
            modell: self.modell,
            text: self.text,
            aufrufe: self.aufrufe,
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
                        text: "Fehler aufgetreten".into(),
                        fehler: true,
                    }],
                    roh: None,
                },
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Fertig.".into())],
                    roh: Some(json!([
                        {"text": "Ich denke nach", "thought": true},
                        {"functionCall": {"id": "g_2", "name": "brett_lege", "args": {"x": 1}}, "thoughtSignature": "sig_abc"},
                    ])),
                },
                Nachricht {
                    rolle: Rolle::Nutzer,
                    teile: vec![
                        Teil::Ergebnis {
                            id: "g_2".into(),
                            text: "ok".into(),
                            fehler: false,
                        },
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

    fn sse_data(data: Value) -> Vec<u8> {
        format!("data: {data}\n\n").into_bytes()
    }

    #[test]
    fn the_effort_goes_along_as_thinking_level() {
        let mit = |aufwand: Option<&str>| {
            Gemini::neu(
                "AIza-test",
                GeminiKonfig {
                    aufwand: aufwand.map(String::from),
                    ..GeminiKonfig::default()
                },
            )
            .unwrap()
            .body(&test_bitte())
        };
        assert_eq!(
            mit(Some("high"))["generationConfig"]["thinkingConfig"],
            json!({"thinkingLevel": "high"})
        );
        assert!(mit(None)["generationConfig"]
            .get("thinkingConfig")
            .is_none());
    }

    #[test]
    fn per_request_effort_overrides_configured_thinking_level() {
        let g = Gemini::neu(
            "AIza-test",
            GeminiKonfig {
                aufwand: Some("medium".into()),
                ..GeminiKonfig::default()
            },
        )
        .unwrap();
        let bitte = test_bitte();
        assert_eq!(
            g.body_mit_aufwand(&bitte, Some("low"))["generationConfig"]["thinkingConfig"],
            json!({"thinkingLevel": "low"})
        );
        assert_eq!(
            g.body_mit_aufwand(&bitte, Some("high"))["generationConfig"]["thinkingConfig"],
            json!({"thinkingLevel": "high"})
        );
        // Invalid or missing per-request effort falls back to configured default.
        assert_eq!(
            g.body_mit_aufwand(&bitte, Some("invalid"))["generationConfig"]["thinkingConfig"],
            json!({"thinkingLevel": "medium"})
        );
        assert_eq!(
            g.body_mit_aufwand(&bitte, None)["generationConfig"]["thinkingConfig"],
            json!({"thinkingLevel": "medium"})
        );
    }

    #[test]
    fn request_shape_covers_tools_images_raw_history_and_tool_results() {
        let mut bitte = test_bitte();
        let body = bitte_aus(&bitte, 2048);

        assert_eq!(
            body["systemInstruction"],
            json!({"parts": [{"text": "Du bist ein Tutor."}]})
        );
        assert_eq!(body["generationConfig"], json!({"maxOutputTokens": 2048}));
        assert!(body["generationConfig"].get("thinkingConfig").is_none());
        assert_eq!(
            body["tools"],
            json!([{
                "functionDeclarations": [{
                    "name": "brett_block",
                    "description": "Schreibt einen Block.",
                    "parametersJsonSchema": {"type": "object"},
                }]
            }])
        );
        assert_eq!(
            body["toolConfig"],
            json!({"functionCallingConfig": {"mode": "AUTO"}})
        );

        let contents = body["contents"].as_array().unwrap();
        assert_eq!(
            contents[0],
            json!({"role": "user", "parts": [{"text": "Was ist 1/2 + 1/3?"}]})
        );
        // Log history without raw items gets skip_thought_signature_validator on the first functionCall.
        assert_eq!(
            contents[1],
            json!({
                "role": "model",
                "parts": [
                    {"text": "Ich schaue nach."},
                    {
                        "functionCall": {"name": "brett_block", "args": {"a": 1}},
                        "thoughtSignature": "skip_thought_signature_validator",
                    },
                ],
            })
        );
        // Error result takes name from preceding model call; omits id since Gemini gave none.
        assert_eq!(
            contents[2],
            json!({
                "role": "user",
                "parts": [{
                    "functionResponse": {
                        "name": "brett_block",
                        "response": {"error": "Fehler aufgetreten"},
                    }
                }],
            })
        );
        // Message with raw parts stays verbatim (thought + thoughtSignature).
        assert_eq!(
            contents[3],
            json!({
                "role": "model",
                "parts": [
                    {"text": "Ich denke nach", "thought": true},
                    {"functionCall": {"id": "g_2", "name": "brett_lege", "args": {"x": 1}}, "thoughtSignature": "sig_abc"},
                ],
            })
        );
        // Result from Gemini call with id keeps id; image becomes inlineData.
        assert_eq!(
            contents[4],
            json!({
                "role": "user",
                "parts": [
                    {
                        "functionResponse": {
                            "name": "brett_lege",
                            "id": "g_2",
                            "response": {"output": "ok"},
                        }
                    },
                    {"inlineData": {"mimeType": "image/png", "data": "AAAA"}},
                    {"text": "Siehst du das?"},
                ],
            })
        );

        bitte.wahl = Wahl::Keine;
        let none_body = bitte_aus(&bitte, 512);
        assert_eq!(
            none_body["toolConfig"],
            json!({"functionCallingConfig": {"mode": "NONE"}})
        );

        bitte.werkzeuge.clear();
        let no_tools = bitte_aus(&bitte, 512);
        assert!(no_tools.get("tools").is_none());
        assert!(no_tools.get("toolConfig").is_none());
    }

    #[test]
    fn request_omits_id_when_gemini_function_call_had_none() {
        let bitte = Bitte {
            system: "S".into(),
            nachrichten: vec![
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![],
                    roh: Some(json!([
                        {"functionCall": {"name": "suche", "args": {"text": "Kraft"}}, "thoughtSignature": "sig_1"},
                    ])),
                },
                Nachricht {
                    rolle: Rolle::Nutzer,
                    teile: vec![Teil::Ergebnis {
                        id: "gemini-0".into(),
                        text: "gefunden".into(),
                        fehler: false,
                    }],
                    roh: None,
                },
            ],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        let body = bitte_aus(&bitte, 256);
        assert_eq!(
            body["contents"][1]["parts"][0],
            json!({
                "functionResponse": {
                    "name": "suche",
                    "response": {"output": "gefunden"},
                }
            })
        );
    }

    #[test]
    fn foreign_raw_falls_back_to_teile_for_gemini() {
        let bitte = Bitte {
            system: "S".into(),
            nachrichten: vec![
                // Anthropic raw (has `"type"` field, even on text blocks) must fall back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![
                        Teil::Text("Ich suche.".into()),
                        Teil::Aufruf(WerkzeugAufruf {
                            id: "toolu_1".into(),
                            name: "suche".into(),
                            eingabe: json!({"text": "Kraft"}),
                        }),
                    ],
                    roh: Some(json!([
                        {"type": "text", "text": "Ich suche."},
                        {"type": "tool_use", "id": "toolu_1", "name": "suche", "input": {"text": "Kraft"}},
                    ])),
                },
                Nachricht {
                    rolle: Rolle::Nutzer,
                    teile: vec![Teil::Ergebnis {
                        id: "toolu_1".into(),
                        text: "gefunden".into(),
                        fehler: false,
                    }],
                    roh: None,
                },
                // OpenAI raw must fall back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("OpenAI-Antwort".into())],
                    roh: Some(json!([
                        {"type": "reasoning", "id": "rs_1", "encrypted_content": "enc"},
                        {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "OpenAI-Antwort"}]},
                    ])),
                },
                // Empty raw array falls back to `teile`.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("Leer".into())],
                    roh: Some(json!([])),
                },
                // Valid Gemini parts (inlineData, thought, text) pass through verbatim.
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("ignoriert".into())],
                    roh: Some(json!([
                        {"thought": true, "text": "denkt"},
                        {"inlineData": {"mimeType": "image/png", "data": "AAAA"}},
                        {"text": "Original"},
                    ])),
                },
            ],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        let body = bitte_aus(&bitte, 256);
        let contents = body["contents"].as_array().unwrap();
        assert_eq!(
            contents[0],
            json!({
                "role": "model",
                "parts": [
                    {"text": "Ich suche."},
                    {
                        "functionCall": {"name": "suche", "args": {"text": "Kraft"}},
                        "thoughtSignature": "skip_thought_signature_validator",
                    },
                ],
            })
        );
        assert_eq!(
            contents[1],
            json!({
                "role": "user",
                "parts": [{
                    "functionResponse": {
                        "name": "suche",
                        "response": {"output": "gefunden"},
                    }
                }],
            })
        );
        assert_eq!(
            contents[2],
            json!({"role": "model", "parts": [{"text": "OpenAI-Antwort"}]})
        );
        assert_eq!(
            contents[3],
            json!({"role": "model", "parts": [{"text": "Leer"}]})
        );
        assert_eq!(
            contents[4]["parts"][1]["inlineData"]["mimeType"],
            "image/png"
        );
        assert_eq!(contents[4]["parts"][2]["text"], "Original");
    }

    #[test]
    fn stream_collector_handles_chunks_thoughts_calls_usage_and_failures() {
        let mut strom = Vec::new();
        strom.extend_from_slice(&sse_data(json!({
            "candidates": [{
                "content": {
                    "role": "model",
                    "parts": [
                        {"text": "Internes Denken", "thought": true, "thoughtSignature": "sig_t"},
                        {"text": "Hal"},
                    ]
                }
            }],
            "usageMetadata": {"promptTokenCount": 500}
        })));
        strom.extend_from_slice(&sse_data(json!({
            "candidates": [{
                "content": {
                    "role": "model",
                    "parts": [
                        {"text": "lo"},
                        {"functionCall": {"id": "g_call_1", "name": "brett_lege", "args": {"n": 1}}, "thoughtSignature": "sig_c"},
                        {"functionCall": {"name": "suche"}},
                    ]
                },
                "finishReason": "STOP"
            }],
            "usageMetadata": {
                "promptTokenCount": 1000,
                "cachedContentTokenCount": 300,
                "candidatesTokenCount": 42,
                "thoughtsTokenCount": 18
            }
        })));

        let mut s = GeminiSammler::neu("gemini-4-argon", 500);
        let mut gestreamt = String::new();
        for stueck in strom.chunks(7) {
            s.stueck(stueck, &mut |t| gestreamt.push_str(t)).unwrap();
        }
        let zug = s.ende().unwrap();
        assert_eq!(gestreamt, "Hallo");
        assert_eq!(zug.text, "Hallo");
        // The stream names none: the answer says so, not the chosen ID.
        assert_eq!(zug.modell, "");
        assert_eq!(zug.stop, Stop::Werkzeug);
        assert_eq!(zug.aufrufe.len(), 2);
        assert_eq!(zug.aufrufe[0].id, "g_call_1");
        assert_eq!(zug.aufrufe[0].name, "brett_lege");
        assert_eq!(zug.aufrufe[0].eingabe, json!({"n": 1}));
        assert_eq!(zug.aufrufe[1].id, "gemini-1");
        assert_eq!(zug.aufrufe[1].name, "suche");
        assert_eq!(zug.aufrufe[1].eingabe, json!({}));
        assert_eq!(zug.verbrauch.tokens_ein, 700);
        assert_eq!(zug.verbrauch.tokens_cache_lesen, Some(300));
        assert_eq!(zug.verbrauch.tokens_aus, 60);
        assert_eq!(zug.verbrauch.tokens_denken, Some(18));
        // Raw parts preserved verbatim without merging text chunks and keeping thought parts.
        let roh = zug.roh.as_ref().unwrap().as_array().unwrap();
        assert_eq!(roh.len(), 5);
        assert_eq!(roh[0]["thought"], true);
        assert_eq!(roh[1]["text"], "Hal");
        assert_eq!(roh[2]["text"], "lo");

        // MAX_TOKENS -> Stop::Laenge.
        let mut s = GeminiSammler::neu("gemini-4-argon", 100);
        s.stueck(
            &sse_data(json!({
                "candidates": [{"content": {"parts": [{"text": "zu lang"}]}, "finishReason": "MAX_TOKENS"}],
                "usageMetadata": {"promptTokenCount": 50, "candidatesTokenCount": 100}
            })),
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(s.ende().unwrap().stop, Stop::Laenge);

        // SAFETY/RECITATION/PROHIBITED_CONTENT/BLOCKLIST/SPII and promptFeedback.blockReason -> Stop::Ablehnung.
        for payload in [
            json!({"candidates": [{"finishReason": "SAFETY"}]}),
            json!({"candidates": [{"finishReason": "RECITATION"}]}),
            json!({"candidates": [{"finishReason": "PROHIBITED_CONTENT"}]}),
            json!({"candidates": [{"finishReason": "BLOCKLIST"}]}),
            json!({"candidates": [{"finishReason": "SPII"}]}),
            json!({"promptFeedback": {"blockReason": "SAFETY"}}),
        ] {
            let mut s = GeminiSammler::neu("gemini-4-argon", 100);
            s.stueck(&sse_data(payload), &mut |_| {}).unwrap();
            assert_eq!(s.ende().unwrap().stop, Stop::Ablehnung);
        }

        // Other finishReason behaves like STOP.
        let mut s = GeminiSammler::neu("gemini-4-argon", 100);
        s.stueck(
            &sse_data(json!({"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "OTHER"}]})),
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(s.ende().unwrap().stop, Stop::Ende);

        // Stream error event returns worst-case usage (`max_tokens`) once started.
        let mut s = GeminiSammler::neu("gemini-4-argon", 800);
        s.stueck(
            &sse_data(json!({"candidates": [{"content": {"parts": [{"text": "An"}]}}], "usageMetadata": {"promptTokenCount": 90}})),
            &mut |_| {},
        )
        .unwrap();
        let err = s
            .stueck(
                &sse_data(json!({"error": {"code": 503, "message": "Modell überlastet"}})),
                &mut |_| {},
            )
            .unwrap_err();
        match err {
            HttpFehler::Stream { meldung, verbrauch } => {
                assert_eq!(meldung, "Modell überlastet");
                let v = verbrauch.unwrap();
                assert_eq!(v.tokens_ein, 90);
                assert_eq!(v.tokens_aus, 800);
            }
            anderes => panic!("unerwarteter Fehler: {anderes:?}"),
        }

        // Stream ending without finishReason reports truncation with worst-case usage.
        let mut s = GeminiSammler::neu("gemini-4-argon", 256);
        s.stueck(
            &sse_data(json!({"candidates": [{"content": {"parts": [{"text": "Anfang"}]}}]})),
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

        let client = Gemini::neu("AIza-geheim-1234", GeminiKonfig::default()).unwrap();
        let debug = format!("{client:?}");
        assert!(!debug.contains("AIza-geheim-1234"));
        assert!(debug.contains("<verborgen>"));

        async fn ein_status(antwort_roh: &'static str) -> (HttpFehler, String) {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let adr = l.local_addr().unwrap();
            let srv = tokio::spawn(async move {
                let (mut s, _) = crate::test_timeout("accept", l.accept()).await.unwrap();
                let mut buf = [0u8; 4096];
                let n = crate::test_timeout("read", s.read(&mut buf)).await.unwrap();
                crate::test_timeout("write", s.write_all(antwort_roh.as_bytes()))
                    .await
                    .unwrap();
                String::from_utf8_lossy(&buf[..n]).to_string()
            });
            let c = Gemini::neu(
                "AIza-test",
                GeminiKonfig {
                    basis_url: format!("http://{adr}"),
                    ..Default::default()
                },
            )
            .unwrap();
            let err = c.pruefen().await.unwrap_err();
            let req = srv.await.unwrap();
            (err, req)
        }

        let (err, req) = ein_status("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n").await;
        assert!(matches!(err, HttpFehler::Unberechtigt));
        assert!(req.starts_with("GET /v1beta/models "));
        assert!(!req.contains("?key="));
        assert!(req
            .to_ascii_lowercase()
            .contains("x-goog-api-key: aiza-test"));

        let (err, _) = ein_status("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n").await;
        assert!(matches!(err, HttpFehler::Unberechtigt));

        let body_invalid = r#"{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#;
        let resp_invalid: &'static str = Box::leak(
            format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Length: {}\r\n\r\n{body_invalid}",
                body_invalid.len()
            )
            .into_boxed_str(),
        );
        assert!(matches!(
            ein_status(resp_invalid).await.0,
            HttpFehler::Unberechtigt
        ));

        assert!(matches!(
            ein_status("HTTP/1.1 429 Too Many Requests\r\nRetry-After: 7\r\nContent-Length: 0\r\n\r\n").await.0,
            HttpFehler::ZuViele { retry_after } if retry_after == Some(std::time::Duration::from_secs(7))
        ));
        assert!(matches!(
            ein_status("HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\n\r\n")
                .await
                .0,
            HttpFehler::Server { status: 500 }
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
            ein_status(resp_400).await.0,
            HttpFehler::Anfrage { status: 400, meldung } if meldung == "Ungültiges Schema"
        ));
    }

    #[test]
    fn free_tutor_tool_names_match_gemini_pattern() {
        let wahl = skills::waehle(skills::FREI);
        assert!(!wahl.is_empty());
        for skill in &wahl {
            for name in &skill.werkzeuge {
                let bytes = name.as_bytes();
                let erster_ok = bytes
                    .first()
                    .is_some_and(|b| b.is_ascii_alphabetic() || *b == b'_');
                let rest_ok = bytes
                    .iter()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'));
                assert!(
                    (1..=64).contains(&bytes.len()) && erster_ok && rest_ok,
                    "ungültiger Werkzeugname: {name}"
                );
            }
        }
    }

    #[test]
    fn a_reported_model_version_reaches_the_answer_and_none_stays_empty() {
        let mut s = GeminiSammler::neu("gemini-4-argon", 100);
        s.stueck(
            b"data: {\"modelVersion\":\"gemini-4-argon-002\",\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hi\"}]},\"finishReason\":\"STOP\"}]}\n\n",
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(s.ende().unwrap().modell, "gemini-4-argon-002");
    }

    #[test]
    fn estimate_removes_inline_images_and_counts_photo_tokens() {
        let client = Gemini::neu("AIza-test", GeminiKonfig::default()).unwrap();
        let mit_bild = Bitte {
            system: "S".into(),
            nachrichten: vec![Nachricht {
                rolle: Rolle::Nutzer,
                teile: vec![
                    Teil::Bild {
                        medientyp: "image/png".into(),
                        daten: "A".repeat(20_000),
                    },
                    Teil::Text("Was steht da?".into()),
                ],
                roh: None,
            }],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        let ohne_bild = Bitte {
            system: "S".into(),
            nachrichten: vec![Nachricht::nutzer("Was steht da?")],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        assert_eq!(
            client.schaetze_bitte(&mit_bild),
            client.schaetze_bitte(&ohne_bild) + FOTO_TOKENS
        );
    }

    #[test]
    fn thinking_level_minimal_is_kept_for_flash_and_helium_models() {
        let bitte = test_bitte();
        for modell in [
            "gemini-3.8-flash",
            "gemini-3.5-flash-lite",
            "gemini-helium",
            "Gemini-2.5-Flash",
        ] {
            let g_override = Gemini::neu(
                "AIza-test",
                GeminiKonfig {
                    modell: modell.into(),
                    aufwand: Some("high".into()),
                    ..GeminiKonfig::default()
                },
            )
            .unwrap();
            assert_eq!(
                g_override.body_mit_aufwand(&bitte, Some("minimal"))["generationConfig"]
                    ["thinkingConfig"],
                json!({"thinkingLevel": "minimal"}),
                "per-request minimal for {modell}"
            );

            let g_konfig = Gemini::neu(
                "AIza-test",
                GeminiKonfig {
                    modell: modell.into(),
                    aufwand: Some("minimal".into()),
                    ..GeminiKonfig::default()
                },
            )
            .unwrap();
            assert_eq!(
                g_konfig.body(&bitte)["generationConfig"]["thinkingConfig"],
                json!({"thinkingLevel": "minimal"}),
                "configured minimal for {modell}"
            );
        }
    }

    #[test]
    fn thinking_level_minimal_falls_back_to_low_for_pro_argon_and_neon_models() {
        let bitte = test_bitte();
        for modell in [
            "gemini-4-argon",
            "gemini-4-neon",
            "gemini-4-carbon",
            "gemini-2.5-pro",
        ] {
            let g_override = Gemini::neu(
                "AIza-test",
                GeminiKonfig {
                    modell: modell.into(),
                    aufwand: Some("high".into()),
                    ..GeminiKonfig::default()
                },
            )
            .unwrap();
            assert_eq!(
                g_override.body_mit_aufwand(&bitte, Some("minimal"))["generationConfig"]
                    ["thinkingConfig"],
                json!({"thinkingLevel": "low"}),
                "per-request minimal fallback for {modell}"
            );

            let g_konfig = Gemini::neu(
                "AIza-test",
                GeminiKonfig {
                    modell: modell.into(),
                    aufwand: Some("minimal".into()),
                    ..GeminiKonfig::default()
                },
            )
            .unwrap();
            assert_eq!(
                g_konfig.body(&bitte)["generationConfig"]["thinkingConfig"],
                json!({"thinkingLevel": "low"}),
                "configured minimal fallback for {modell}"
            );
        }
    }

    #[test]
    fn schaetze_bitte_sums_bytes_directly_without_body_serialization() {
        let client = Gemini::neu("AIza-test", GeminiKonfig::default()).unwrap();
        let basis = Bitte {
            system: "S".repeat(40),
            nachrichten: vec![Nachricht::nutzer("A".repeat(40))],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        // Direct summation: (40 + 40) / 4 = 20 tokens (no JSON wrapper overhead).
        assert_eq!(client.schaetze_bitte(&basis), 20);

        // Tools add name, description, and schema byte lengths.
        let mut mit_werkzeug = basis.clone();
        mit_werkzeug.werkzeuge.push(WerkzeugDef {
            name: "brett_block".into(),
            beschreibung: "Schreibt einen Block.".into(),
            schema: json!({"type": "object", "properties": {"x": {"type": "number"}}}),
        });
        assert!(client.schaetze_bitte(&mit_werkzeug) > client.schaetze_bitte(&basis));

        // Raw Gemini model turns count inlineData as FOTO_TOKENS instead of base64 bytes.
        let mit_roh_bild = Bitte {
            system: basis.system.clone(),
            nachrichten: vec![
                Nachricht::nutzer("A".repeat(40)),
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text("ignoriert".into())],
                    roh: Some(json!([
                        {"inlineData": {"mimeType": "image/png", "data": "B".repeat(50_000)}},
                    ])),
                },
            ],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        assert_eq!(
            client.schaetze_bitte(&mit_roh_bild),
            client.schaetze_bitte(&basis) + FOTO_TOKENS
        );

        // Foreign raw (Anthropic `type` field) falls back to `teile` byte lengths.
        let mit_fremd_roh = Bitte {
            system: String::new(),
            nachrichten: vec![Nachricht {
                rolle: Rolle::Modell,
                teile: vec![Teil::Text("X".repeat(20))],
                roh: Some(json!([{"type": "text", "text": "Z".repeat(2_000)}])),
            }],
            werkzeuge: vec![],
            wahl: Wahl::Auto,
        };
        assert_eq!(client.schaetze_bitte(&mit_fremd_roh), 5);
    }

    /// LV1982: thought-only SSE chunks fire the heartbeat hook without emitting visible text.
    #[test]
    fn thought_only_sse_chunks_fire_heartbeat() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let zaehler = Arc::new(AtomicUsize::new(0));
        let z = Arc::clone(&zaehler);
        let mut s = GeminiSammler::neu("gemini-4-argon", 500).mit_lebenszeichen(Some(Arc::new(
            move || {
                z.fetch_add(1, Ordering::SeqCst);
            },
        )));
        let mut gestreamt = String::new();
        s.stueck(
            b"data: {\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"Ich ueberlege...\"}]}}]}\n\n",
            &mut |t| gestreamt.push_str(t),
        )
        .unwrap();
        assert!(gestreamt.is_empty());
        assert_eq!(zaehler.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn gemini_model_list_includes_gemini_helium_without_changing_defaults() {
        assert_eq!(GEMINI_MODELLE[0].id, "gemini-4-argon");
        assert_eq!(GEMINI_MODELLE[1].id, "gemini-3.8-flash");
        let helium = GEMINI_MODELLE
            .iter()
            .find(|m| m.id == "gemini-helium")
            .expect("gemini-helium must be listed in GEMINI_MODELLE");
        assert_eq!(helium.name, "Gemini Helium");
        assert!(crate::gefuehrt::wahl_gueltig("gemini-helium", "medium"));
        assert!(!GEMINI_MODELLE.iter().any(|m| m.id == "gemini-4-helium"));
    }

    #[test]
    fn gemini_stille_is_between_60s_and_180s() {
        assert!(
            GEMINI_STILLE >= std::time::Duration::from_secs(60)
                && GEMINI_STILLE < std::time::Duration::from_secs(180),
            "GEMINI_STILLE={GEMINI_STILLE:?} must stay >= 60 s and < 180 s"
        );
    }

    #[tokio::test]
    async fn head_stall_times_out_cleanly_as_outage() {
        use tokio::io::AsyncReadExt;
        use tokio::net::TcpListener;

        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adr = l.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf).await;
            // Hold the connection open without sending HTTP headers.
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        });

        let client = Gemini::neu(
            "AIza-test",
            GeminiKonfig {
                basis_url: format!("http://{adr}"),
                modell: "gemini-4-neon".into(),
                ..GeminiKonfig::default()
            },
        )
        .unwrap()
        .mit_stille(std::time::Duration::from_millis(80));

        let err = client
            .sende_bitte(&test_bitte(), &mut |_| {})
            .await
            .unwrap_err();
        srv.abort();
        let meldung = err.to_string();
        assert!(matches!(err, HttpFehler::Netz(_)), "got {err:?}");
        assert!(meldung.contains("Zeitüberschreitung"), "{meldung}");
        assert!(meldung.contains("gemini-4-neon"), "{meldung}");
        assert!(lern_core::limit::ist_ausfall(&meldung), "{meldung}");
        assert!(crate::ist_stall_fehler(&meldung), "{meldung}");
    }

    #[tokio::test]
    async fn stream_chunk_stall_times_out_cleanly_and_keeps_billing_state() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adr = l.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf).await;
            let head =
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
            let chunk = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"denkt\"}]}}]}\n\n";
            let _ = s.write_all(head.as_bytes()).await;
            let _ = s.write_all(chunk.as_bytes()).await;
            let _ = s.flush().await;
            // Stall mid-stream without sending another chunk or closing.
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        });

        let client = Gemini::neu(
            "AIza-test",
            GeminiKonfig {
                basis_url: format!("http://{adr}"),
                modell: "gemini-4-neon".into(),
                ..GeminiKonfig::default()
            },
        )
        .unwrap()
        .mit_stille(std::time::Duration::from_millis(80));

        let err = client
            .sende_bitte(&test_bitte(), &mut |_| {})
            .await
            .unwrap_err();
        srv.abort();
        let meldung = err.to_string();
        assert!(
            matches!(
                err,
                HttpFehler::Stream {
                    verbrauch: Some(_),
                    ..
                }
            ),
            "got {err:?}"
        );
        assert!(meldung.contains("Zeitüberschreitung"), "{meldung}");
        assert!(meldung.contains("gemini-4-neon"), "{meldung}");
        assert!(lern_core::limit::ist_ausfall(&meldung), "{meldung}");
        assert!(crate::ist_stall_fehler(&meldung), "{meldung}");
    }

    #[tokio::test]
    async fn active_stream_longer_than_idle_timeout_completes() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adr = l.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf).await;
            let head =
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
            let _ = s.write_all(head.as_bytes()).await;
            let _ = s.flush().await;
            // Send 3 SSE chunks 50 ms apart (~150 ms total, well over the 80 ms idle timeout).
            for chunk in [
                "data: {\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"1\"}]}}]}\n\n",
                "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hal\"}]}}]}\n\n",
                "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"lo\"}]},\"finishReason\":\"STOP\"}]}\n\n",
            ] {
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                let _ = s.write_all(chunk.as_bytes()).await;
                let _ = s.flush().await;
            }
        });

        let client = Gemini::neu(
            "AIza-test",
            GeminiKonfig {
                basis_url: format!("http://{adr}"),
                modell: "gemini-4-neon".into(),
                ..GeminiKonfig::default()
            },
        )
        .unwrap()
        .mit_stille(std::time::Duration::from_millis(80));

        let mut text = String::new();
        let zug = client
            .sende_bitte(&test_bitte(), &mut |t| text.push_str(t))
            .await
            .unwrap();
        srv.await.unwrap();
        assert_eq!(zug.text, "Hallo");
        assert_eq!(text, "Hallo");
    }

    #[tokio::test]
    async fn connect_timeout_stays_keine_verbindung() {
        use tokio::io::AsyncReadExt;
        use tokio::net::TcpListener;

        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adr = l.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = s.read(&mut buf).await;
            // Hold the TCP socket open without answering the TLS ClientHello.
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        });

        let _ = rustls::crypto::ring::default_provider().install_default();
        let http = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_millis(80))
            .read_timeout(std::time::Duration::from_secs(5))
            .no_proxy()
            .build()
            .unwrap();
        let client = Gemini {
            http,
            konfig: GeminiKonfig {
                basis_url: format!("https://{adr}"),
                modell: "gemini-4-neon".into(),
                ..GeminiKonfig::default()
            },
            api_key: "AIza-test".into(),
            verbindung: None,
            lebenszeichen: None,
            wiretap: None,
            stille: GEMINI_STILLE,
        };

        let err = client
            .sende_bitte(&test_bitte(), &mut |_| {})
            .await
            .unwrap_err();
        srv.abort();
        assert!(
            matches!(err, HttpFehler::KeineVerbindung(_)),
            "expected KeineVerbindung on connect timeout, got {err:?}"
        );
    }
}
