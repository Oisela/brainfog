//! Internet search fallback core (`web_suche`, #3554): settings persistence in `ki.json`,
//! hard exam lock, strict HTTPS-only SSRF validation, offline Wikipedia/DuckDuckGo response
//! parsers with HTML stripping and size limits, and structured source metadata.
//!
//! Pure core logic without network I/O; the HTTP transport lives in `lern-ki-http::web_suche`.

use std::net::{SocketAddr, ToSocketAddrs};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::aussen::prozent;
use crate::dialog::{datenblock, WerkzeugDef};
use crate::ki::{self, KiFehler};
use crate::nachrichten::klartext;
use crate::probepruefung;
use crate::skills::WEB_SUCHE_REGEL;
use crate::web_kachel::{self, AufgeloesteUrl, WebKachelFehler};
use crate::Vault;

/// Tool name exposed to the model when internet fallback is enabled.
pub const WERKZEUG_NAME: &str = "web_suche";
/// Hard per-request timeout in seconds.
pub const TIMEOUT_SEKUNDEN: u64 = 4;
/// Hard response body cap (96 KiB).
pub const MAX_ANTWORT_BYTES: usize = 96 * 1024;
/// Maximum number of results returned by one search call.
pub const MAX_TREFFER: usize = 5;
/// Default number of results when not specified.
pub const STANDARD_TREFFER: usize = 3;
/// Maximum excerpt length per result after HTML stripping.
pub const MAX_AUSZUG_ZEICHEN: usize = 400;
/// Maximum title length per result.
pub const MAX_TITEL_ZEICHEN: usize = 160;
/// Maximum search query length sent to external APIs.
pub const MAX_ANFRAGE_ZEICHEN: usize = 200;

/// Internet search fallback mode persisted in `ki.json` (`default: aus`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "InternetFallback.ts"))]
pub enum InternetFallback {
    /// No external requests (default).
    #[default]
    Aus,
    /// Wikipedia search REST API only (free, no API key).
    Wikipedia,
    /// Broader web search (DuckDuckGo Instant Answer with Wikipedia fallback).
    Web,
}

impl InternetFallback {
    pub fn ist_aus(&self) -> bool {
        *self == InternetFallback::Aus
    }

    pub fn as_str(self) -> &'static str {
        match self {
            InternetFallback::Aus => "aus",
            InternetFallback::Wikipedia => "wikipedia",
            InternetFallback::Web => "web",
        }
    }

    pub fn anzeige(self) -> &'static str {
        match self {
            InternetFallback::Aus => "Aus",
            InternetFallback::Wikipedia => "Wikipedia",
            InternetFallback::Web => "Web",
        }
    }
}

/// Combined internet-fallback settings stored in `ki.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "InternetEinstellungen.ts"))]
pub struct InternetEinstellungen {
    #[serde(default)]
    pub internet_fallback: InternetFallback,
    #[serde(default)]
    pub internet_vorbereitung: bool,
}

/// Reads internet settings from `ki.json`; falls back to safe defaults (`aus`, `false`).
pub fn lies_einstellungen(vault: &Vault) -> InternetEinstellungen {
    ki::einstellungen(vault)
        .map(|e| InternetEinstellungen {
            internet_fallback: e.internet_fallback,
            internet_vorbereitung: e.internet_vorbereitung,
        })
        .unwrap_or_default()
}

/// Persists internet settings into `ki.json` under the cross-process write lock.
pub fn setze_einstellungen(vault: &Vault, einstellungen: InternetEinstellungen) -> ki::Result<()> {
    let _sperre = ki::sperre(vault)?;
    let mut e = ki::einstellungen(vault)?;
    e.internet_fallback = einstellungen.internet_fallback;
    e.internet_vorbereitung = einstellungen.internet_vorbereitung;
    ki::schreibe_einstellungen(vault, &e)
}

/// Why a `web_suche` request or URL was refused.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum WebSucheFehler {
    #[error("Internet-Suche ist deaktiviert (Modus: aus).")]
    Deaktiviert,
    #[error("In einer laufenden Probeprüfung ist die Internet-Suche gesperrt.")]
    PruefungGesperrt,
    #[error("Suchanfrage ist leer.")]
    LeereAnfrage,
    #[error("Ungültige URL: erlaubt sind nur öffentliche https://-Adressen.")]
    NurHttps,
    #[error("Die Adresse zeigt auf ein lokales oder privates Ziel und wurde blockiert.")]
    SsrfBlockiert,
    #[error("Die Adresse konnte nicht aufgelöst werden.")]
    AufloesungFehlgeschlagen,
}

impl From<WebKachelFehler> for WebSucheFehler {
    fn from(value: WebKachelFehler) -> Self {
        match value {
            WebKachelFehler::UngueltigeUrl => WebSucheFehler::NurHttps,
            WebKachelFehler::Blockiert => WebSucheFehler::SsrfBlockiert,
            WebKachelFehler::AufloesungFehlgeschlagen => WebSucheFehler::AufloesungFehlgeschlagen,
        }
    }
}

/// Returns true if an active mock exam (or the `pruefung` view) hard-locks internet search.
/// Fails closed if the vault exam state cannot be read.
pub fn ist_pruefung_gesperrt(vault: &Vault, ansicht: &str) -> bool {
    if ansicht.trim().eq_ignore_ascii_case("pruefung") {
        return true;
    }
    !matches!(probepruefung::aktive_schriftliche_pruefung(vault), Ok(None))
}

/// Computes the effective fallback mode for a tutor turn, enforcing exam lock and preparation opt-in.
pub fn effektiver_modus(
    vault: &Vault,
    sitzung_override: Option<InternetFallback>,
    vorbereitung: bool,
    ansicht: &str,
) -> InternetFallback {
    if ist_pruefung_gesperrt(vault, ansicht) {
        return InternetFallback::Aus;
    }
    let einstellungen = lies_einstellungen(vault);
    if vorbereitung && !einstellungen.internet_vorbereitung && sitzung_override.is_none() {
        return InternetFallback::Aus;
    }
    sitzung_override.unwrap_or(einstellungen.internet_fallback)
}

/// Hard runtime gate checked right before executing `web_suche`.
pub fn pruefe_erlaubt(
    vault: &Vault,
    modus: InternetFallback,
    ansicht: &str,
) -> Result<(), WebSucheFehler> {
    if ist_pruefung_gesperrt(vault, ansicht) {
        return Err(WebSucheFehler::PruefungGesperrt);
    }
    if modus.ist_aus() {
        return Err(WebSucheFehler::Deaktiviert);
    }
    Ok(())
}

/// Validates a URL strictly requiring `https://` and a public host (no localhost, loopback,
/// private IPv4/IPv6, link-local, or non-canonical numeric hosts).
pub fn pruefe_https_url(roh: &str) -> Result<String, WebSucheFehler> {
    let text = roh.trim();
    if !text
        .get(..8)
        .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
    {
        return Err(WebSucheFehler::NurHttps);
    }
    web_kachel::pruefe_url(text).map_err(WebSucheFehler::from)
}

/// Validates an `https://` URL and resolves its host through `aufloeser`, verifying that every
/// returned IP address is public (prevents DNS rebinding / redirect-to-private SSRF).
pub fn pruefe_und_loese_https_url_mit<F, I>(
    roh: &str,
    aufloeser: F,
) -> Result<AufgeloesteUrl, WebSucheFehler>
where
    F: FnOnce(&str, u16) -> std::io::Result<I>,
    I: IntoIterator<Item = SocketAddr>,
{
    let sauber = pruefe_https_url(roh)?;
    web_kachel::pruefe_und_loese_url_mit(&sauber, aufloeser).map_err(WebSucheFehler::from)
}

/// System-DNS variant of [`pruefe_und_loese_https_url_mit`].
pub fn pruefe_und_loese_https_url(roh: &str) -> Result<AufgeloesteUrl, WebSucheFehler> {
    pruefe_und_loese_https_url_mit(roh, |host, port| (host, port).to_socket_addrs())
}

/// Origin kind of an external search result.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WebQuelle.ts"))]
pub enum WebQuelle {
    Wikipedia,
    Web,
}

/// Structured external source entry returned to both the model and the UI (`QuellenLeiste` / Glasbox).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WebTreffer.ts"))]
pub struct WebTreffer {
    pub titel: String,
    pub url: String,
    pub quelle: WebQuelle,
    pub auszug: String,
}

/// Full structured result of one `web_suche` execution.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebSucheErgebnis {
    pub anfrage: String,
    pub modus: InternetFallback,
    pub treffer: Vec<WebTreffer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hinweis: Option<String>,
}

/// Strips HTML tags, entities, control/BiDi characters, and excess whitespace, bounded to `max_zeichen`.
pub fn strip_html(roh: &str, max_zeichen: usize) -> String {
    klartext(roh, max_zeichen)
}

/// Caps raw response bytes to [`MAX_ANTWORT_BYTES`].
pub fn kuerze_bytes(bytes: &[u8]) -> &[u8] {
    &bytes[..bytes.len().min(MAX_ANTWORT_BYTES)]
}

/// Normalizes and bounds a search query string.
pub fn bereinige_anfrage(roh: &str) -> Result<String, WebSucheFehler> {
    let sauber = strip_html(roh, MAX_ANFRAGE_ZEICHEN);
    let getrimmt = sauber.trim();
    if getrimmt.is_empty() {
        return Err(WebSucheFehler::LeereAnfrage);
    }
    Ok(getrimmt.to_string())
}

/// Normalizes requested Wikipedia language code (`de` or `en`, defaults to `de`).
pub fn normalisiere_sprache(sprache: Option<&str>) -> &'static str {
    match sprache.map(str::trim) {
        Some(s) if s.eq_ignore_ascii_case("en") => "en",
        _ => "de",
    }
}

/// Clamps requested result count to `1..=MAX_TREFFER`.
pub fn normalisiere_anzahl(anzahl: Option<usize>) -> usize {
    anzahl.unwrap_or(STANDARD_TREFFER).clamp(1, MAX_TREFFER)
}

/// Builds the HTTPS Wikipedia MediaWiki Search API URL.
pub fn wikipedia_suche_url(anfrage: &str, sprache: &str, anzahl: usize) -> String {
    let lang = normalisiere_sprache(Some(sprache));
    let limit = anzahl.clamp(1, MAX_TREFFER);
    let q = prozent(anfrage.trim());
    format!(
        "https://{lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch={q}&srlimit={limit}&utf8=1&format=json"
    )
}

/// Builds the HTTPS DuckDuckGo Instant Answer API URL (no API key required).
pub fn ddg_suche_url(anfrage: &str) -> String {
    let q = prozent(anfrage.trim());
    format!("https://api.duckduckgo.com/?q={q}&format=json&no_html=1&skip_disambig=1")
}

/// Parses a Wikipedia MediaWiki `action=query&list=search` JSON response offline.
pub fn parse_wikipedia_suche(bytes: &[u8], sprache: &str, max_treffer: usize) -> Vec<WebTreffer> {
    let lang = normalisiere_sprache(Some(sprache));
    let limit = max_treffer.clamp(1, MAX_TREFFER);
    let Ok(val) = serde_json::from_slice::<Value>(kuerze_bytes(bytes)) else {
        return Vec::new();
    };
    let Some(liste) = val
        .get("query")
        .and_then(|q| q.get("search"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in liste {
        if out.len() >= limit {
            break;
        }
        let Some(roh_titel) = item.get("title").and_then(Value::as_str) else {
            continue;
        };
        let titel = strip_html(roh_titel, MAX_TITEL_ZEICHEN);
        if titel.is_empty() {
            continue;
        }
        let slug = prozent(&roh_titel.trim().replace(' ', "_"));
        let url_kandidat = format!("https://{lang}.wikipedia.org/wiki/{slug}");
        let Ok(url) = pruefe_https_url(&url_kandidat) else {
            continue;
        };
        let auszug = item
            .get("snippet")
            .and_then(Value::as_str)
            .map(|s| strip_html(s, MAX_AUSZUG_ZEICHEN))
            .unwrap_or_default();
        out.push(WebTreffer {
            titel,
            url,
            quelle: WebQuelle::Wikipedia,
            auszug,
        });
    }
    out
}

/// Parses a DuckDuckGo Instant Answer JSON response offline.
pub fn parse_ddg_suche(bytes: &[u8], max_treffer: usize) -> Vec<WebTreffer> {
    let limit = max_treffer.clamp(1, MAX_TREFFER);
    let Ok(val) = serde_json::from_slice::<Value>(kuerze_bytes(bytes)) else {
        return Vec::new();
    };
    let mut out = Vec::new();

    if let (Some(abstract_text), Some(abstract_url)) = (
        val.get("AbstractText").and_then(Value::as_str),
        val.get("AbstractURL").and_then(Value::as_str),
    ) {
        let auszug = strip_html(abstract_text, MAX_AUSZUG_ZEICHEN);
        if !auszug.is_empty() {
            if let Ok(url) = pruefe_https_url(abstract_url) {
                let titel = val
                    .get("Heading")
                    .and_then(Value::as_str)
                    .map(|h| strip_html(h, MAX_TITEL_ZEICHEN))
                    .filter(|h| !h.is_empty())
                    .unwrap_or_else(|| "Web-Treffer".to_string());
                out.push(WebTreffer {
                    titel,
                    url,
                    quelle: WebQuelle::Web,
                    auszug,
                });
            }
        }
    }

    if let Some(related) = val.get("RelatedTopics").and_then(Value::as_array) {
        sammle_ddg_topics(related, limit, &mut out);
    }

    out
}

fn sammle_ddg_topics(items: &[Value], limit: usize, out: &mut Vec<WebTreffer>) {
    for item in items {
        if out.len() >= limit {
            break;
        }
        if let Some(nested) = item.get("Topics").and_then(Value::as_array) {
            sammle_ddg_topics(nested, limit, out);
            continue;
        }
        let (Some(text), Some(raw_url)) = (
            item.get("Text").and_then(Value::as_str),
            item.get("FirstURL").and_then(Value::as_str),
        ) else {
            continue;
        };
        let Ok(url) = pruefe_https_url(raw_url) else {
            continue;
        };
        if out.iter().any(|t| t.url == url) {
            continue;
        }
        let sauber = strip_html(text, MAX_AUSZUG_ZEICHEN);
        if sauber.is_empty() {
            continue;
        }
        let titel = sauber
            .split(" - ")
            .next()
            .map(|s| strip_html(s, MAX_TITEL_ZEICHEN))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Web-Treffer".to_string());
        out.push(WebTreffer {
            titel,
            url,
            quelle: WebQuelle::Web,
            auszug: sauber,
        });
    }
}

/// Calm non-fatal fallback result when network/timeout/HTTP errors occur.
pub fn fallback_ergebnis(anfrage: &str, modus: InternetFallback, grund: &str) -> WebSucheErgebnis {
    WebSucheErgebnis {
        anfrage: anfrage.to_string(),
        modus,
        treffer: Vec::new(),
        hinweis: Some(format!(
            "Internet-Suche nicht verfügbar ({grund}). Antworte auf Basis von Vault/Skript und benenne offene Lücken offen."
        )),
    }
}

/// Tool definition exposed to the model when `modus != Aus` and no exam is running.
pub fn werkzeug_def(modus: InternetFallback) -> WerkzeugDef {
    let beschreibung = match modus {
        InternetFallback::Wikipedia => {
            "Nur-lesende Wikipedia-Suche als Fallback, wenn Vault und Skriptum eine echte Lücke \
             haben. Niemals Vault-Texte oder persönliche Notizen senden — nur kurze Fachbegriffe."
        }
        InternetFallback::Web | InternetFallback::Aus => {
            "Nur-lesende Web-Suche als Fallback, wenn Vault und Skriptum eine echte Lücke haben. \
             Niemals Vault-Texte oder persönliche Notizen senden — nur kurze Fachbegriffe."
        }
    };
    WerkzeugDef {
        name: WERKZEUG_NAME.to_string(),
        beschreibung: beschreibung.to_string(),
        schema: json!({
            "type": "object",
            "properties": {
                "anfrage": {
                    "type": "string",
                    "description": "Kurzer, allgemeiner Fachbegriff ohne Vault-Texte oder persönliche Notizen"
                },
                "sprache": {
                    "type": "string",
                    "enum": ["de", "en"],
                    "description": "Bevorzugte Sprache für Wikipedia (Standard: de)"
                },
                "anzahl": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_TREFFER,
                    "description": "Maximale Trefferzahl (1–5, Standard: 3)"
                }
            },
            "required": ["anfrage"]
        }),
    }
}

/// System prompt section for `web_suche`. Empty when disabled or during an active exam.
pub fn prompt_abschnitt(modus: InternetFallback, in_pruefung: bool) -> String {
    if in_pruefung || modus.ist_aus() {
        return String::new();
    }
    format!(
        "\n\n{}",
        WEB_SUCHE_REGEL.replace("{modus}", modus.anzeige())
    )
}

/// Wraps structured search results in a `<daten art="web_suche">` data block so external content
/// can never inject prompt instructions.
pub fn formatiere_werkzeug_antwort(erg: &WebSucheErgebnis) -> String {
    let json = serde_json::to_string_pretty(erg).unwrap_or_else(|_| "{}".to_string());
    datenblock(WERKZEUG_NAME, &json)
}

/// Helper for unit tests and callers that need a quick `KiFehler` check without importing `ki`.
pub fn ist_ki_fehler(e: &KiFehler) -> bool {
    matches!(e, KiFehler::Einstellungen(_))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
    use tempfile::tempdir;

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    #[test]
    fn default_is_aus_and_backwards_compatible() {
        let (_dir, v) = test_vault();
        let e = lies_einstellungen(&v);
        assert_eq!(e.internet_fallback, InternetFallback::Aus);
        assert!(!e.internet_vorbereitung);
        assert_eq!(
            effektiver_modus(&v, None, false, "tutor"),
            InternetFallback::Aus
        );
        assert_eq!(
            pruefe_erlaubt(&v, InternetFallback::Aus, "tutor"),
            Err(WebSucheFehler::Deaktiviert)
        );

        // Legacy ki.json without internet_* keys deserializes cleanly to Aus / false.
        std::fs::write(
            v.root().join(ki::DATEI_EINSTELLUNGEN),
            r#"{"budget_usd": 12.0}"#,
        )
        .unwrap();
        let e2 = lies_einstellungen(&v);
        assert_eq!(e2.internet_fallback, InternetFallback::Aus);
        assert!(!e2.internet_vorbereitung);
    }

    #[test]
    fn persistence_roundtrip_and_vorbereitung_gate() {
        let (_dir, v) = test_vault();
        setze_einstellungen(
            &v,
            InternetEinstellungen {
                internet_fallback: InternetFallback::Wikipedia,
                internet_vorbereitung: false,
            },
        )
        .unwrap();
        let geladen = lies_einstellungen(&v);
        assert_eq!(geladen.internet_fallback, InternetFallback::Wikipedia);
        assert!(!geladen.internet_vorbereitung);

        // Regular chat gets Wikipedia, preparation stays Aus unless opted in.
        assert_eq!(
            effektiver_modus(&v, None, false, "tutor"),
            InternetFallback::Wikipedia
        );
        assert_eq!(
            effektiver_modus(&v, None, true, "tutor"),
            InternetFallback::Aus
        );
        // Explicit session override works outside exams.
        assert_eq!(
            effektiver_modus(&v, Some(InternetFallback::Web), false, "tutor"),
            InternetFallback::Web
        );

        setze_einstellungen(
            &v,
            InternetEinstellungen {
                internet_fallback: InternetFallback::Web,
                internet_vorbereitung: true,
            },
        )
        .unwrap();
        assert_eq!(
            effektiver_modus(&v, None, true, "tutor"),
            InternetFallback::Web
        );
    }

    #[test]
    fn ssrf_blocks_non_https_loopback_and_private_ranges() {
        let blockiert = [
            "http://de.wikipedia.org/w/api.php",
            "ftp://de.wikipedia.org/file",
            "file:///etc/passwd",
            "https://localhost/secret",
            "https://sub.localhost/secret",
            "https://127.0.0.1/admin",
            "https://127.42.0.1/admin",
            "https://[::1]/admin",
            "https://10.0.0.1/internal",
            "https://172.16.0.1/internal",
            "https://172.31.255.254/internal",
            "https://192.168.1.1/router",
            "https://169.254.169.254/latest/meta-data/",
            "https://[fc00::1]/ula",
            "https://[fd12:3456::1]/ula",
            "https://[fe80::1]/link-local",
            "https://[::ffff:127.0.0.1]/mapped",
            "https://0x7f000001/hex",
        ];
        for url in blockiert {
            assert!(
                pruefe_https_url(url).is_err(),
                "expected URL to be rejected: {url}"
            );
        }

        assert!(pruefe_https_url("https://de.wikipedia.org/w/api.php").is_ok());
        assert!(pruefe_https_url("https://api.duckduckgo.com/?q=test").is_ok());
    }

    #[test]
    fn ssrf_blocks_dns_resolving_to_private_ip() {
        let err = pruefe_und_loese_https_url_mit("https://example.org/test", |_, port| {
            Ok(vec![SocketAddr::new(
                IpAddr::V4(Ipv4Addr::new(192, 168, 0, 5)),
                port,
            )])
        });
        assert_eq!(err, Err(WebSucheFehler::SsrfBlockiert));

        let err_v6 = pruefe_und_loese_https_url_mit("https://example.org/test", |_, port| {
            Ok(vec![SocketAddr::new(
                IpAddr::V6(Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 1)),
                port,
            )])
        });
        assert_eq!(err_v6, Err(WebSucheFehler::SsrfBlockiert));

        let ok = pruefe_und_loese_https_url_mit("https://example.org/test", |_, port| {
            Ok(vec![SocketAddr::new(
                IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34)),
                port,
            )])
        });
        assert!(ok.is_ok());
    }

    #[test]
    fn exam_lock_blocks_web_suche_in_pruefung_view_and_active_probe() {
        let (_dir, v) = test_vault();
        setze_einstellungen(
            &v,
            InternetEinstellungen {
                internet_fallback: InternetFallback::Web,
                internet_vorbereitung: true,
            },
        )
        .unwrap();

        // View "pruefung" hard-blocks even with explicit session override.
        assert_eq!(
            effektiver_modus(&v, Some(InternetFallback::Web), false, "pruefung"),
            InternetFallback::Aus
        );
        assert_eq!(
            pruefe_erlaubt(&v, InternetFallback::Web, "pruefung"),
            Err(WebSucheFehler::PruefungGesperrt)
        );

        // Active written mock exam in vault log hard-blocks in ANY view.
        let probe_id = crate::Id::new();
        let pruefung_id = crate::Id::new();
        let start_event = json!({
            "art": "probe_start",
            "t": "2027-01-02T10:00:00+00:00",
            "probe": probe_id.to_string(),
            "pruefung": pruefung_id.to_string(),
            "limit_min": 60,
        });
        crate::log::append(
            &v.path("sitzungen"),
            "test-geraet",
            start_event.as_object().unwrap().clone(),
        )
        .unwrap();

        assert!(ist_pruefung_gesperrt(&v, "tutor"));
        assert_eq!(
            effektiver_modus(&v, Some(InternetFallback::Wikipedia), false, "tutor"),
            InternetFallback::Aus
        );
        assert_eq!(
            pruefe_erlaubt(&v, InternetFallback::Wikipedia, "tutor"),
            Err(WebSucheFehler::PruefungGesperrt)
        );
    }

    #[test]
    fn html_strip_size_limit_and_wikipedia_parser() {
        let html = r#"<span class="searchmatch">Maxwell</span>-Gleichungen &amp; <script>alert(1)</script> <b>Elektrodynamik</b>"#;
        let clean = strip_html(html, 200);
        assert_eq!(clean, "Maxwell-Gleichungen & Elektrodynamik");
        assert!(!clean.contains('<'));
        assert!(!clean.contains("alert"));

        let huge = vec![b'a'; MAX_ANTWORT_BYTES + 1024];
        assert_eq!(kuerze_bytes(&huge).len(), MAX_ANTWORT_BYTES);

        let wiki_json = br#"{
            "query": {
                "search": [
                    {
                        "title": "Maxwell-Gleichungen",
                        "snippet": "Die <span class=\"searchmatch\">Maxwell</span>-Gleichungen beschreiben <i>elektrische</i> &amp; magnetische Felder."
                    },
                    {
                        "title": "Lorentzkraft",
                        "snippet": "Kraft auf bewegte Ladungen im Magnetfeld."
                    }
                ]
            }
        }"#;
        let treffer = parse_wikipedia_suche(wiki_json, "de", 3);
        assert_eq!(treffer.len(), 2);
        assert_eq!(treffer[0].titel, "Maxwell-Gleichungen");
        assert_eq!(
            treffer[0].url,
            "https://de.wikipedia.org/wiki/Maxwell-Gleichungen"
        );
        assert_eq!(treffer[0].quelle, WebQuelle::Wikipedia);
        assert_eq!(
            treffer[0].auszug,
            "Die Maxwell-Gleichungen beschreiben elektrische & magnetische Felder."
        );
    }

    #[test]
    fn ddg_parser_strips_html_and_filters_private_urls() {
        let ddg_json = br#"{
            "Heading": "Gauge theory",
            "AbstractText": "A <b>gauge theory</b> in physics.",
            "AbstractURL": "https://en.wikipedia.org/wiki/Gauge_theory",
            "RelatedTopics": [
                {
                    "Text": "Private - should be dropped",
                    "FirstURL": "http://127.0.0.1/evil"
                },
                {
                    "Text": "Yang-Mills - non-abelian gauge theory",
                    "FirstURL": "https://duckduckgo.com/Yang-Mills"
                }
            ]
        }"#;
        let treffer = parse_ddg_suche(ddg_json, 5);
        assert_eq!(treffer.len(), 2);
        assert_eq!(treffer[0].titel, "Gauge theory");
        assert_eq!(treffer[0].quelle, WebQuelle::Web);
        assert_eq!(treffer[0].auszug, "A gauge theory in physics.");
        assert_eq!(treffer[1].url, "https://duckduckgo.com/Yang-Mills");
    }

    #[test]
    fn fallback_result_is_calm_and_non_fatal() {
        let erg = fallback_ergebnis("Quantenmechanik", InternetFallback::Wikipedia, "Timeout");
        assert!(erg.treffer.is_empty());
        let hinweis = erg.hinweis.as_deref().unwrap_or("");
        assert!(hinweis.contains("Vault/Skript"));
        assert!(hinweis.contains("Timeout"));

        let antwort = formatiere_werkzeug_antwort(&erg);
        assert!(antwort.contains("<daten art=\"web_suche\">"));
        assert!(antwort.contains("Quantenmechanik"));
    }

    #[test]
    fn prompt_rule_only_active_when_enabled_and_not_in_exam() {
        assert!(prompt_abschnitt(InternetFallback::Aus, false).is_empty());
        assert!(prompt_abschnitt(InternetFallback::Wikipedia, true).is_empty());
        assert!(prompt_abschnitt(InternetFallback::Web, true).is_empty());

        let wiki_prompt = prompt_abschnitt(InternetFallback::Wikipedia, false);
        assert!(wiki_prompt.contains("web_suche"));
        assert!(wiki_prompt.contains("Vault"));
        assert!(wiki_prompt.contains("Notations"));
        assert!(wiki_prompt.contains("Wikipedia"));

        let web_prompt = prompt_abschnitt(InternetFallback::Web, false);
        assert!(web_prompt.contains("Web"));
    }
}
