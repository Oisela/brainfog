//! SSRF-hardened HTTPS transport and async [`ZusatzWerkzeug`] implementation for `web_suche`
//! (#3554): Wikipedia REST search API and DuckDuckGo Instant Answer with Wikipedia fallback.
//!
//! Hard guarantees:
//! - Strict `https://` only, DNS-pinned per hop with `redirect(Policy::none())` against SSRF.
//! - Hard 4-second timeout and hard response body cap (`MAX_ANTWORT_BYTES`).
//! - Hard exam lock re-checked on every tool invocation.
//! - Network/timeout/HTTP errors never abort a tutor turn; they return a calm Vault fallback.

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use lern_core::dialog::{Ergebnis, WerkzeugDef};
use lern_core::web_suche::{
    self, bereinige_anfrage, ddg_suche_url, fallback_ergebnis, formatiere_werkzeug_antwort,
    normalisiere_anzahl, normalisiere_sprache, parse_ddg_suche, parse_wikipedia_suche,
    pruefe_erlaubt, pruefe_und_loese_https_url, wikipedia_suche_url, InternetFallback,
    WebSucheErgebnis, WebTreffer, MAX_ANTWORT_BYTES, TIMEOUT_SEKUNDEN,
};
use lern_core::Vault;
use serde_json::Value;

use crate::frei::ZusatzWerkzeug;

const MAX_WEITERLEITUNGEN: usize = 3;
const USER_AGENT: &str = "BrainFog/1.0 (+https://github.com/Oisela/brainfog)";

/// Fetches up to [`MAX_ANTWORT_BYTES`] over HTTPS with strict per-hop SSRF validation,
/// DNS pinning, no automatic redirects, and a hard [`TIMEOUT_SEKUNDEN`] deadline.
pub async fn hole_https_bytes(url: &str) -> Result<Vec<u8>, String> {
    let deadline = Duration::from_secs(TIMEOUT_SEKUNDEN);
    tokio::time::timeout(deadline, hole_https_bytes_innen(url))
        .await
        .map_err(|_| format!("Timeout nach {TIMEOUT_SEKUNDEN} s"))?
}

async fn hole_https_bytes_innen(url: &str) -> Result<Vec<u8>, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let timeout = Duration::from_secs(TIMEOUT_SEKUNDEN);
    let mut aktuell = url.to_string();

    for hop in 0..=MAX_WEITERLEITUNGEN {
        let ziel = aktuell.clone();
        let aufgeloest = tokio::task::spawn_blocking(move || pruefe_und_loese_https_url(&ziel))
            .await
            .map_err(|_| "Abruf abgebrochen".to_string())?
            .map_err(|e| e.to_string())?;

        let parsed_url =
            reqwest::Url::parse(&aufgeloest.url).map_err(|_| "Ungültige Ziel-URL".to_string())?;
        let parsed_host = parsed_url
            .host_str()
            .map(|h| h.trim_start_matches('[').trim_end_matches(']'));
        if parsed_url.scheme() != "https"
            || !parsed_host.is_some_and(|h| h.eq_ignore_ascii_case(&aufgeloest.host))
            || parsed_url.port_or_known_default() != Some(aufgeloest.port)
        {
            return Err("Weiterleitung auf eine ungültige oder private Adresse blockiert".into());
        }

        let http = reqwest::Client::builder()
            .connect_timeout(timeout)
            .timeout(timeout)
            .referer(false)
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(&aufgeloest.host, &aufgeloest.adressen)
            .user_agent(USER_AGENT)
            .build()
            .map_err(|_| "HTTP-Client konnte nicht erstellt werden".to_string())?;

        let mut antwort = http
            .get(parsed_url.clone())
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| "Netzwerkfehler oder Zeitüberschreitung".to_string())?;

        if matches!(antwort.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            if hop >= MAX_WEITERLEITUNGEN {
                return Err("Zu viele Weiterleitungen".into());
            }
            let Some(loc) = antwort
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
            else {
                return Err(format!("HTTP-Status {}", antwort.status().as_u16()));
            };
            let naechste = parsed_url
                .join(loc)
                .map_err(|_| "Ungültige Weiterleitung".to_string())?;
            aktuell = naechste.to_string();
            continue;
        }

        if !antwort.status().is_success() {
            return Err(format!("HTTP-Status {}", antwort.status().as_u16()));
        }

        let mut bytes = Vec::new();
        while let Some(stueck) = antwort
            .chunk()
            .await
            .map_err(|_| "Antwort konnte nicht gelesen werden".to_string())?
        {
            let rest = MAX_ANTWORT_BYTES.saturating_sub(bytes.len());
            if rest == 0 {
                break;
            }
            bytes.extend_from_slice(&stueck[..stueck.len().min(rest)]);
            if bytes.len() >= MAX_ANTWORT_BYTES {
                break;
            }
        }
        return Ok(bytes);
    }

    Err("Zu viele Weiterleitungen".into())
}

/// Offline-testable search orchestration with an injected async fetcher.
/// Never fails hard: network/timeout/HTTP issues become a calm Vault fallback.
pub async fn suche_mit<F, Fut>(
    modus: InternetFallback,
    anfrage: &str,
    sprache: &str,
    anzahl: usize,
    mut holen: F,
) -> WebSucheErgebnis
where
    F: FnMut(String) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, String>>,
{
    if modus.ist_aus() {
        return fallback_ergebnis(anfrage, modus, "Modus aus");
    }
    let lang = normalisiere_sprache(Some(sprache));
    let limit = normalisiere_anzahl(Some(anzahl));

    match modus {
        InternetFallback::Aus => fallback_ergebnis(anfrage, modus, "Modus aus"),
        InternetFallback::Wikipedia => {
            let url = wikipedia_suche_url(anfrage, lang, limit);
            match holen(url).await {
                Ok(bytes) => {
                    let treffer = parse_wikipedia_suche(&bytes, lang, limit);
                    let hinweis = treffer.is_empty().then(|| {
                        "Keine passenden Wikipedia-Treffer gefunden. Nutze Vault/Skript und benenne offene Lücken offen.".to_string()
                    });
                    WebSucheErgebnis {
                        anfrage: anfrage.to_string(),
                        modus,
                        treffer,
                        hinweis,
                    }
                }
                Err(grund) => fallback_ergebnis(anfrage, modus, &grund),
            }
        }
        InternetFallback::Web => {
            let mut treffer = Vec::new();
            let mut letzter_fehler: Option<String> = None;

            let ddg_url = ddg_suche_url(anfrage);
            match holen(ddg_url).await {
                Ok(bytes) => {
                    treffer.extend(parse_ddg_suche(&bytes, limit));
                }
                Err(e) => {
                    letzter_fehler = Some(e);
                }
            }

            if treffer.len() < limit {
                let wiki_url = wikipedia_suche_url(anfrage, lang, limit - treffer.len());
                match holen(wiki_url).await {
                    Ok(bytes) => {
                        for t in parse_wikipedia_suche(&bytes, lang, limit) {
                            if treffer.len() >= limit {
                                break;
                            }
                            if !treffer.iter().any(|e| e.url == t.url) {
                                treffer.push(t);
                            }
                        }
                    }
                    Err(e) => {
                        if letzter_fehler.is_none() {
                            letzter_fehler = Some(e);
                        }
                    }
                }
            }

            if treffer.is_empty() {
                if let Some(grund) = letzter_fehler {
                    return fallback_ergebnis(anfrage, modus, &grund);
                }
                return WebSucheErgebnis {
                    anfrage: anfrage.to_string(),
                    modus,
                    treffer,
                    hinweis: Some(
                        "Keine passenden Web-Treffer gefunden. Nutze Vault/Skript und benenne offene Lücken offen.".to_string(),
                    ),
                };
            }

            WebSucheErgebnis {
                anfrage: anfrage.to_string(),
                modus,
                treffer,
                hinweis: None,
            }
        }
    }
}

/// Live search using the SSRF-hardened HTTPS fetcher.
pub async fn suche(
    modus: InternetFallback,
    anfrage: &str,
    sprache: &str,
    anzahl: usize,
) -> WebSucheErgebnis {
    suche_mit(modus, anfrage, sprache, anzahl, |u| async move {
        hole_https_bytes(&u).await
    })
    .await
}

type QuellenCallback<'a> = Box<dyn FnMut(&[WebTreffer]) + Send + 'a>;
type FetchFn<'a> = Box<
    dyn FnMut(String) -> Pin<Box<dyn Future<Output = Result<Vec<u8>, String>> + Send>> + Send + 'a,
>;

/// Async extra tool `web_suche` executed inside `frei_zug_mit_optionen`.
pub struct WebSucheWerkzeug<'a> {
    vault: &'a Vault,
    modus: InternetFallback,
    ansicht: String,
    quellen: Vec<WebTreffer>,
    on_quellen: Option<QuellenCallback<'a>>,
    fetcher: Option<FetchFn<'a>>,
}

impl<'a> WebSucheWerkzeug<'a> {
    pub fn neu(vault: &'a Vault, modus: InternetFallback, ansicht: impl Into<String>) -> Self {
        Self {
            vault,
            modus,
            ansicht: ansicht.into(),
            quellen: Vec::new(),
            on_quellen: None,
            fetcher: None,
        }
    }

    pub fn mit_quellen_callback(mut self, cb: impl FnMut(&[WebTreffer]) + Send + 'a) -> Self {
        self.on_quellen = Some(Box::new(cb));
        self
    }

    #[cfg(test)]
    fn mit_fetcher<F, Fut>(mut self, mut f: F) -> Self
    where
        F: FnMut(String) -> Fut + Send + 'a,
        Fut: Future<Output = Result<Vec<u8>, String>> + Send + 'static,
    {
        self.fetcher = Some(Box::new(move |u| Box::pin(f(u))));
        self
    }

    /// All external sources collected during this turn (for Glasbox / `FreiErgebnis`).
    pub fn quellen(&self) -> &[WebTreffer] {
        &self.quellen
    }

    pub fn in_quellen(self) -> Vec<WebTreffer> {
        self.quellen
    }
}

impl ZusatzWerkzeug for WebSucheWerkzeug<'_> {
    fn def(&self) -> WerkzeugDef {
        web_suche::werkzeug_def(self.modus)
    }

    fn ausfuehren<'a>(
        &'a mut self,
        eingabe: &'a Value,
    ) -> Pin<Box<dyn Future<Output = (Ergebnis, f64)> + Send + 'a>> {
        Box::pin(async move {
            // Hard runtime exam + mode gate before touching any network code.
            if let Err(e) = pruefe_erlaubt(self.vault, self.modus, &self.ansicht) {
                return (
                    Ergebnis {
                        text: e.to_string(),
                        fehler: true,
                    },
                    0.0,
                );
            }

            let roh_anfrage = eingabe.get("anfrage").and_then(Value::as_str).unwrap_or("");
            let anfrage = match bereinige_anfrage(roh_anfrage) {
                Ok(q) => q,
                Err(e) => {
                    return (
                        Ergebnis {
                            text: e.to_string(),
                            fehler: true,
                        },
                        0.0,
                    );
                }
            };
            let sprache = normalisiere_sprache(eingabe.get("sprache").and_then(Value::as_str));
            let anzahl = normalisiere_anzahl(
                eingabe
                    .get("anzahl")
                    .and_then(Value::as_u64)
                    .map(|n| n as usize),
            );

            let erg = if let Some(ref mut f) = self.fetcher {
                suche_mit(self.modus, &anfrage, sprache, anzahl, f).await
            } else {
                suche(self.modus, &anfrage, sprache, anzahl).await
            };

            if !erg.treffer.is_empty() {
                for t in &erg.treffer {
                    if !self.quellen.iter().any(|e| e.url == t.url) {
                        self.quellen.push(t.clone());
                    }
                }
                if let Some(ref mut cb) = self.on_quellen {
                    cb(&erg.treffer);
                }
            }

            (
                Ergebnis {
                    text: formatiere_werkzeug_antwort(&erg),
                    fehler: false,
                },
                0.0,
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    use tempfile::tempdir;

    #[tokio::test]
    async fn aus_mode_never_calls_fetcher() {
        let dir = tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_c = Arc::clone(&calls);

        let mut tool =
            WebSucheWerkzeug::neu(&vault, InternetFallback::Aus, "tutor").mit_fetcher(move |_| {
                calls_c.fetch_add(1, Ordering::SeqCst);
                async { Ok(Vec::new()) }
            });
        let (res, cost) = tool.ausfuehren(&json!({"anfrage": "Lorentzkraft"})).await;
        assert!(res.fehler);
        assert_eq!(cost, 0.0);
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn exam_lock_blocks_tool_execution_without_network() {
        let dir = tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_c = Arc::clone(&calls);

        let mut tool = WebSucheWerkzeug::neu(&vault, InternetFallback::Wikipedia, "pruefung")
            .mit_fetcher(move |_| {
                calls_c.fetch_add(1, Ordering::SeqCst);
                async { Ok(Vec::new()) }
            });
        let (res, _) = tool.ausfuehren(&json!({"anfrage": "Maxwell"})).await;
        assert!(res.fehler);
        assert!(res.text.contains("Probeprüfung"));
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn timeout_or_network_error_returns_calm_fallback() {
        let dir = tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();

        let mut tool = WebSucheWerkzeug::neu(&vault, InternetFallback::Wikipedia, "tutor")
            .mit_fetcher(|_| async { Err("Timeout nach 4 s".to_string()) });
        let (res, cost) = tool
            .ausfuehren(&json!({"anfrage": "Hamilton-Operator"}))
            .await;
        assert!(!res.fehler, "fallback must not abort the turn");
        assert_eq!(cost, 0.0);
        assert!(res.text.contains("Vault/Skript"));
        assert!(res.text.contains("Timeout nach 4 s"));
        assert!(tool.quellen().is_empty());
    }

    #[tokio::test]
    async fn wikipedia_and_web_collect_structured_sources() {
        let dir = tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();

        let wiki_body = r#"{"query":{"search":[{"title":"Noether-Theorem","snippet":"Verknüpft <b>Symmetrien</b> mit Erhaltungsgrößen."}]}}"#
            .as_bytes()
            .to_vec();
        let mut tool = WebSucheWerkzeug::neu(&vault, InternetFallback::Web, "tutor").mit_fetcher(
            move |url| {
                let body = wiki_body.clone();
                async move {
                    if url.contains("duckduckgo.com") {
                        Ok(br#"{"Heading":"","AbstractText":"","AbstractURL":"","RelatedTopics":[]}"#.to_vec())
                    } else {
                        Ok(body)
                    }
                }
            },
        );

        let (res, _) = tool
            .ausfuehren(&json!({"anfrage": "Noether-Theorem", "sprache": "de", "anzahl": 2}))
            .await;
        assert!(!res.fehler);
        assert!(res.text.contains("Noether-Theorem"));
        assert_eq!(tool.quellen().len(), 1);
        assert_eq!(tool.quellen()[0].titel, "Noether-Theorem");
        assert_eq!(
            tool.quellen()[0].url,
            "https://de.wikipedia.org/wiki/Noether-Theorem"
        );
    }

    #[tokio::test]
    async fn fetcher_rejects_http_and_private_targets_before_connecting() {
        assert!(hole_https_bytes("http://de.wikipedia.org/w/api.php")
            .await
            .is_err());
        assert!(hole_https_bytes("https://127.0.0.1/secret").await.is_err());
        assert!(hole_https_bytes("https://localhost/secret").await.is_err());
        assert!(hole_https_bytes("https://[::1]/secret").await.is_err());
    }
}
