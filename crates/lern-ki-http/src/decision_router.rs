//! Fast Gemini Decision-Model Router before the deterministic Live-Assembler (#2636).
//!
//! Primary path (when enabled and a Gemini API key is configured): Google's Decisions API
//! (`gemini-decision-1`), cleanly falling back to a lightweight structured JSON classifier on
//! Gemini Flash-Lite within a strict 800 ms total timeout and >= 0.70 confidence threshold.
//!
//! Fail-safe fallback (always): without an API key, when disabled, or on timeout / network /
//! HTTP / parse errors, the router falls back silently to `lern_core::decision_router::heuristik_waehlen`
//! (0 ms overhead when inactive), never blocking or slowing down the live tutor.

use std::future::Future;
use std::pin::Pin;
use std::time::{Duration, Instant};

use lern_core::decision_router::{
    bewerte_benchmark, classifier_prompt, heuristik_waehlen, logge_entscheidung,
    normalisiere_decision, parse_roh_antwort, BenchmarkAuswertung, BenchmarkFall, Entscheidung,
    EntscheidungsQuelle, RohEntscheidung, KATALOG, KONFIDENZ_SCHWELLE, STANDARD_DECISION_MODELL,
    STANDARD_FLASH_LITE_MODELL, STANDARD_TIMEOUT_MS,
};
use lern_core::Vault;
use serde_json::{json, Value};

use crate::gemini::GEMINI_URL;
use crate::{geheime_kopfzeile, http_client_mit, HttpFehler};

/// Endpoint tried by [`DecisionTransport`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecisionEndpunkt {
    /// Primary Google Decisions API (`gemini-decision-1`).
    DecisionsApi,
    /// Fallback fast structured classifier on Gemini Flash-Lite.
    FlashLite,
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

/// Configuration for [`DecisionRouter`] and [`GeminiDecisionTransport`].
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionRouterKonfig {
    /// Base URL without trailing slash (replaced by local mock servers in tests).
    pub basis_url: String,
    /// Primary Decisions API model ID.
    pub decision_modell: String,
    /// Fast fallback classifier model ID.
    pub flash_lite_modell: String,
    /// Strict end-to-end deadline covering primary + Flash-Lite fallback.
    pub timeout: Duration,
    /// Confidence threshold in `[0.0, 1.0]`; decisions below this map to `neutral`.
    pub schwelle: f64,
    /// Settings switch; when `false`, skips network immediately (0 ms).
    pub aktiviert: bool,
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
        }
    }
}

/// Replaceable transport for remote decision calls (enables deterministic CI mocks).
pub trait DecisionTransport: Send + Sync {
    fn entscheide<'a>(
        &'a self,
        endpunkt: DecisionEndpunkt,
        anfrage: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<RohEntscheidung, DecisionTransportFehler>> + Send + 'a>>;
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

    fn decisions_body(&self, anfrage: &str) -> Value {
        let optionen: Vec<Value> = KATALOG
            .iter()
            .map(|e| {
                json!({
                    "id": e.id,
                    "description": format!("{}: {}", e.titel, e.wann),
                })
            })
            .collect();
        json!({
            "input": anfrage,
            "options": optionen,
            "confidenceThreshold": self.konfig.schwelle,
        })
    }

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
                "maxOutputTokens": 48,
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
                    "thinkingBudget": 0
                }
            }
        })
    }

    async fn sende_json(
        &self,
        url: String,
        body: Value,
    ) -> Result<RohEntscheidung, DecisionTransportFehler> {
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
        extrahiere_roh_entscheidung(&text)
            .ok_or_else(|| DecisionTransportFehler::UngueltigeAntwort("nicht lesbar".into()))
    }
}

impl DecisionTransport for GeminiDecisionTransport {
    fn entscheide<'a>(
        &'a self,
        endpunkt: DecisionEndpunkt,
        anfrage: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<RohEntscheidung, DecisionTransportFehler>> + Send + 'a>>
    {
        let basis = self.konfig.basis_url.trim_end_matches('/');
        let (url, body) = match endpunkt {
            DecisionEndpunkt::DecisionsApi => (
                format!(
                    "{basis}/v1beta/models/{}:generateDecision",
                    self.konfig.decision_modell
                ),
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

/// Parses either a direct Decisions API JSON body or a Gemini `generateContent` candidate payload.
fn extrahiere_roh_entscheidung(body: &str) -> Option<RohEntscheidung> {
    if let Some(direkt) = parse_roh_antwort(body) {
        return Some(direkt);
    }
    let wert: Value = serde_json::from_str(body).ok()?;
    let text = wert
        .get("candidates")?
        .get(0)?
        .get("content")?
        .get("parts")?
        .as_array()?
        .iter()
        .filter_map(|p| p.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("");
    parse_roh_antwort(&text)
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

    /// Selects a catalog ID + confidence before the Live-Assembler.
    /// Never fails or blocks past `konfig.timeout`: falls back silently to the deterministic heuristic.
    pub async fn waehle(&self, anfrage: &str) -> Entscheidung {
        let Some(transport) = self.transport.as_ref().filter(|_| self.konfig.aktiviert) else {
            return heuristik_waehlen(anfrage);
        };
        if anfrage.trim().is_empty() {
            return heuristik_waehlen(anfrage);
        }

        let start = Instant::now();
        let schwelle = self.konfig.schwelle;
        let ergebnis = tokio::time::timeout(self.konfig.timeout, async {
            for endpunkt in [DecisionEndpunkt::DecisionsApi, DecisionEndpunkt::FlashLite] {
                if let Ok(roh) = transport.entscheide(endpunkt, anfrage).await {
                    let ms = elapsed_ms(start);
                    if let Some(ent) = normalisiere_decision(roh, schwelle, ms) {
                        return Some(ent);
                    }
                }
            }
            None
        })
        .await;

        if let Ok(Some(entscheidung)) = ergebnis {
            return entscheidung;
        }
        let mut fallback = heuristik_waehlen(anfrage);
        fallback.ms = elapsed_ms(start);
        fallback.quelle = EntscheidungsQuelle::Heuristik;
        fallback
    }

    /// Runs [`waehle`](Self::waehle) and appends a telemetry line to `.lern/app.log`.
    pub async fn waehle_und_logge(&self, vault: &Vault, anfrage: &str) -> Entscheidung {
        let entscheidung = self.waehle(anfrage).await;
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
        decisions_antworten: BTreeMap<String, Result<RohEntscheidung, DecisionTransportFehler>>,
        flash_antworten: BTreeMap<String, Result<RohEntscheidung, DecisionTransportFehler>>,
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
                decisions_antworten: decisions,
                flash_antworten: flash,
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
            Box<dyn Future<Output = Result<RohEntscheidung, DecisionTransportFehler>> + Send + 'a>,
        > {
            let delay = self.delay;
            let ergebnis = match endpunkt {
                DecisionEndpunkt::DecisionsApi => self.decisions_antworten.get(anfrage).cloned(),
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

    #[tokio::test]
    async fn missing_api_key_falls_back_immediately_with_zero_ms_overhead() {
        let router = DecisionRouter::mit_gemini_key(None, DecisionRouterKonfig::default());
        assert!(!router.ist_aktiv());

        let start = Instant::now();
        let ent = router.waehle("Sammellinse Brennpunkt Strahlengang").await;
        assert!(start.elapsed() < Duration::from_millis(500));
        assert_eq!(ent.vorlage, "strahlengang");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Heuristik);
        assert_eq!(ent.ms, 0);

        let leer_key = DecisionRouter::mit_gemini_key(Some("   "), DecisionRouterKonfig::default());
        assert!(!leer_key.ist_aktiv());
    }

    #[tokio::test]
    async fn disabled_switch_skips_transport_completely() {
        let mock = MockTransport::mit_antworten(BTreeMap::new(), BTreeMap::new(), Duration::ZERO);
        let zaehler = Arc::clone(&mock.aufrufe);
        let konfig = DecisionRouterKonfig {
            aktiviert: false,
            ..DecisionRouterKonfig::default()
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
        let konfig = DecisionRouterKonfig::default();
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
        let router = DecisionRouter::neu(Some(mock), DecisionRouterKonfig::default());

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
        let router = DecisionRouter::neu(Some(mock), DecisionRouterKonfig::default());

        let ent = router.waehle(anfrage).await;
        assert_eq!(zaehler.load(Ordering::SeqCst), 2);
        assert_eq!(ent.vorlage, "herleitung-fluss");
        assert_eq!(ent.quelle, EntscheidungsQuelle::Decision);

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
        let kaputt_router = DecisionRouter::neu(Some(kaputt_mock), DecisionRouterKonfig::default());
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
        let router = DecisionRouter::neu(Some(mock), DecisionRouterKonfig::default());

        let vergleich = fuehre_benchmark_aus(&router, BENCHMARK_FAELLE).await;
        assert_eq!(vergleich.alt.gesamt, 19);
        assert_eq!(vergleich.neu.gesamt, 19);
        assert!(
            vergleich.neu.treffer > vergleich.alt.treffer,
            "expected decision router ({}/{}) to outperform keyword heuristic ({}/{})",
            vergleich.neu.treffer,
            vergleich.neu.gesamt,
            vergleich.alt.treffer,
            vergleich.alt.gesamt,
        );
        assert_eq!(vergleich.neu.treffer, 19);
        assert_eq!(vergleich.neu.verboten_treffer, 0);
        assert_eq!(vergleich.neu.neutral_treffer, vergleich.neu.neutral_gesamt);
        assert!(
            vergleich.alt.verboten_treffer > 0,
            "baseline heuristic must fail on at least one polysemy/ambiguous case"
        );
        assert!(vergleich.neu.p95_ms < STANDARD_TIMEOUT_MS);
    }

    #[tokio::test]
    async fn http_transport_sends_key_header_and_falls_back_from_decisions_api_to_flash_lite() {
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

                let (status, body) = if erste_zeile.contains(":generateDecision") {
                    ("404 Not Found", r#"{"error":{"code":404}}"#.to_string())
                } else {
                    (
                        "200 OK",
                        json!({
                            "candidates": [{
                                "content": {
                                    "parts": [{
                                        "text": r#"{"vorlage":"matrix-abbildung","konfidenz":0.94}"#
                                    }]
                                }
                            }]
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
            ..DecisionRouterKonfig::default()
        };
        let router = DecisionRouter::mit_gemini_key(Some("test-gemini-secret"), konfig);
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();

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
        assert!(anfragen[0]
            .0
            .contains("/v1beta/models/gemini-decision-1:generateDecision"));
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
        assert!(anfragen[1].1.contains("\"thinkingBudget\":0"));
        assert!(anfragen[1].1.contains("\"neutral\""));

        // Debug representation must redact the API key.
        let transport =
            GeminiDecisionTransport::neu("super-secret-key", DecisionRouterKonfig::default())
                .unwrap();
        assert!(!format!("{transport:?}").contains("super-secret-key"));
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
