//! Reader mode, metadata extraction, SSRF validation, and PDF/arXiv detection for whiteboard web
//! tiles (0.9, RW1).
//!
//! Pure core logic without network I/O: the shell validates the URL here, fetches the bytes, and
//! hands them back to [`extrahiere_webseite`]. Host/IP protection reuses the SSRF rules of
//! [`crate::nachrichten::feed::oeffentlicher_host`].

use std::net::{IpAddr, SocketAddr, ToSocketAddrs};

use serde::{Deserialize, Serialize};

/// Upper bound for fetched web pages (2 MiB).
pub const MAX_WEB_BYTES: usize = 2 * 1024 * 1024;
const MAX_URL_ZEICHEN: usize = 2000;
const MAX_TITEL_ZEICHEN: usize = 200;
const MAX_META_ZEICHEN: usize = 300;
const MAX_ABSAETZE: usize = 120;
const MAX_TEXT_ZEICHEN: usize = 40_000;

/// Why a web tile URL was rejected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum WebKachelFehler {
    #[error("Die URL ist ungültig. Erlaubt sind nur öffentliche http- und https-Adressen.")]
    UngueltigeUrl,
    #[error("Die URL zeigt auf eine private oder lokale Adresse und wird blockiert.")]
    Blockiert,
    #[error("Die Adresse konnte nicht aufgelöst werden.")]
    AufloesungFehlgeschlagen,
}

impl WebKachelFehler {
    pub fn code(&self) -> &'static str {
        match self {
            WebKachelFehler::UngueltigeUrl => "WEB_KACHEL_UNGUELTIGE_URL",
            WebKachelFehler::Blockiert => "WEB_KACHEL_BLOCKIERT",
            WebKachelFehler::AufloesungFehlgeschlagen => "WEB_KACHEL_AUFLOESUNG_FEHLGESCHLAGEN",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if !crate::error::ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            WebKachelFehler::UngueltigeUrl => {
                "The URL is invalid. Only public http and https addresses are allowed.".into()
            }
            WebKachelFehler::Blockiert => {
                "The URL points to a private or local address and is blocked.".into()
            }
            WebKachelFehler::AufloesungFehlgeschlagen => {
                "The address could not be resolved.".into()
            }
        }
    }
}

/// Kind of a reader-mode text block.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WebAbschnittArt.ts"))]
pub enum WebAbschnittArt {
    Ueberschrift,
    Absatz,
    /// A picture (0.9, RW2): `text` is its alt text, `bild` its public URL.
    Bild,
}

/// One structured block of reader text (heading or paragraph), always plain text without markup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WebAbschnitt.ts"))]
pub struct WebAbschnitt {
    pub art: WebAbschnittArt,
    /// Plain text; a formula of the page stands in it as `\(TeX\)` (0.9, RW2).
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bild: Option<String>,
}

/// Detected direct PDF or arXiv paper hint with its canonical PDF URL.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PdfHinweis.ts"))]
pub struct PdfHinweis {
    pub pdf_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub arxiv_id: Option<String>,
}

/// Extracted reader-mode content and metadata of a web page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WebInhalt.ts"))]
pub struct WebInhalt {
    pub url: String,
    pub domain: String,
    pub titel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub autor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub datum: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub beschreibung: Option<String>,
    pub absaetze: Vec<WebAbschnitt>,
    pub lesetext: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub pdf_hinweis: Option<PdfHinweis>,
}

/// Validates and normalizes an `http://` or `https://` URL and rejects private, loopback,
/// link-local, or otherwise non-public hosts using [`crate::nachrichten::feed::oeffentlicher_host`].
pub fn pruefe_url(roh: &str) -> Result<String, WebKachelFehler> {
    let text = roh.trim();
    if text.is_empty() || text.chars().count() > MAX_URL_ZEICHEN {
        return Err(WebKachelFehler::UngueltigeUrl);
    }
    let (schema, rest) = if text
        .get(..8)
        .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
    {
        ("https://", &text[8..])
    } else if text
        .get(..7)
        .is_some_and(|s| s.eq_ignore_ascii_case("http://"))
    {
        ("http://", &text[7..])
    } else {
        return Err(WebKachelFehler::UngueltigeUrl);
    };
    let host_port = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    let sauber = |c: char| {
        !c.is_whitespace()
            && !c.is_control()
            && !matches!(c, '"' | '<' | '>' | '\\' | '`' | '^' | '{' | '}' | '|')
    };
    if host_port.is_empty() || host_port.contains('@') || !rest.chars().all(sauber) {
        return Err(WebKachelFehler::UngueltigeUrl);
    }
    if !crate::nachrichten::feed::oeffentlicher_host(host_port) {
        return Err(WebKachelFehler::Blockiert);
    }
    Ok(format!("{schema}{rest}"))
}

/// Whether the live view of a web tile may navigate to this address (#3123). Only scheme, user info
/// and host count: a parsed link may carry characters and lengths that typed input may not.
pub fn navigation_erlaubt(url: &str) -> bool {
    // The browser's own empty frames; both inherit the page that opened them.
    if matches!(url, "about:blank" | "about:srcdoc") {
        return true;
    }
    let Some((schema, rest)) = url.split_once("://") else {
        return false;
    };
    let host = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    pruefe_url(&format!("{schema}://{host}/")).is_ok()
}

/// Longest text taken from the live view as a cut-out.
pub const MAX_AUSWAHL_ZEICHEN: usize = 4000;

/// Text a foreign page handed over (title, selection): one line, no control characters, bounded.
pub fn fremder_text(roh: &str, max: usize) -> String {
    let sauber: String = roh
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let zeile = sauber.split_whitespace().collect::<Vec<_>>().join(" ");
    zeile.chars().take(max).collect()
}

/// Validated public URL together with its DNS-pinned target socket addresses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AufgeloesteUrl {
    pub url: String,
    /// Lowercase host without IPv6 brackets, suitable for DNS lookup and
    /// `reqwest::ClientBuilder::resolve_to_addrs`.
    pub host: String,
    pub port: u16,
    pub adressen: Vec<SocketAddr>,
}

/// Checks every resolved socket address against [`crate::nachrichten::feed::oeffentliche_ip`].
/// Fails closed on empty lists or mixed lists containing any non-public IP.
pub fn pruefe_aufgeloeste_adressen(
    adressen: impl IntoIterator<Item = SocketAddr>,
) -> Result<Vec<SocketAddr>, WebKachelFehler> {
    let mut geprueft = Vec::new();
    for addr in adressen {
        if !crate::nachrichten::feed::oeffentliche_ip(addr.ip()) {
            return Err(WebKachelFehler::Blockiert);
        }
        geprueft.push(addr);
    }
    if geprueft.is_empty() {
        return Err(WebKachelFehler::Blockiert);
    }
    Ok(geprueft)
}

fn parse_port(text: &str) -> Result<u16, WebKachelFehler> {
    text.parse::<u16>()
        .ok()
        .filter(|&p| p > 0)
        .ok_or(WebKachelFehler::UngueltigeUrl)
}

/// Extracts `(host_without_brackets, port)` from a URL normalized by [`pruefe_url`].
fn host_und_port_aus_url(url: &str) -> Result<(String, u16), WebKachelFehler> {
    let (default_port, rest) = if let Some(r) = url.strip_prefix("https://") {
        (443, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (80, r)
    } else {
        return Err(WebKachelFehler::UngueltigeUrl);
    };
    let host_port = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    let (roh_host, port) = if let Some(ohne_auf) = host_port.strip_prefix('[') {
        let (ip, nach) = ohne_auf
            .split_once(']')
            .ok_or(WebKachelFehler::UngueltigeUrl)?;
        let port = if nach.is_empty() {
            default_port
        } else if let Some(p) = nach.strip_prefix(':') {
            parse_port(p)?
        } else {
            return Err(WebKachelFehler::UngueltigeUrl);
        };
        (ip, port)
    } else if let Some((h, p)) = host_port.split_once(':') {
        (h, parse_port(p)?)
    } else {
        (host_port, default_port)
    };
    let host = roh_host.to_ascii_lowercase();
    if host.is_empty() {
        return Err(WebKachelFehler::UngueltigeUrl);
    }
    Ok((host, port))
}

/// Validates a URL, resolves its host via `aufloeser`, and verifies that every resolved IP is
/// public. Deterministic and offline-testable.
pub fn pruefe_und_loese_url_mit<F, I>(
    roh: &str,
    aufloeser: F,
) -> Result<AufgeloesteUrl, WebKachelFehler>
where
    F: FnOnce(&str, u16) -> std::io::Result<I>,
    I: IntoIterator<Item = SocketAddr>,
{
    let url = pruefe_url(roh)?;
    let (mut host, port) = host_und_port_aus_url(&url)?;
    let roh_adressen: Vec<SocketAddr> = if let Ok(ip) = host.parse::<IpAddr>() {
        host = ip.to_string();
        vec![SocketAddr::new(ip, port)]
    } else {
        aufloeser(&host, port)
            .map_err(|_| WebKachelFehler::AufloesungFehlgeschlagen)?
            .into_iter()
            .collect()
    };
    let adressen = pruefe_aufgeloeste_adressen(roh_adressen)?;
    Ok(AufgeloesteUrl {
        url,
        host,
        port,
        adressen,
    })
}

/// Validates a URL and resolves its host through the system resolver, failing closed on lookup
/// errors, empty results, or any non-public IP address.
pub fn pruefe_und_loese_url(roh: &str) -> Result<AufgeloesteUrl, WebKachelFehler> {
    pruefe_und_loese_url_mit(roh, |host, port| (host, port).to_socket_addrs())
}

/// Lowercase host without port from a validated `http(s)` URL.
pub fn domain_aus_url(url: &str) -> Option<String> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let host_port = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    let host = if let Some(inner) = host_port.strip_prefix('[') {
        inner.split_once(']')?.0
    } else {
        host_port.split(':').next()?
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    (!host.is_empty()).then_some(host)
}

fn pfad_aus_url(url: &str) -> &str {
    let Some(rest) = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
    else {
        return "";
    };
    let Some(pos) = rest.find('/') else {
        return "";
    };
    let ab_pfad = &rest[pos..];
    &ab_pfad[..ab_pfad.find(['?', '#']).unwrap_or(ab_pfad.len())]
}

/// Extracts an arXiv identifier from `arxiv.org/abs/<id>` or `arxiv.org/pdf/<id>(.pdf)`.
fn arxiv_id_aus_url(url: &str) -> Option<(String, bool)> {
    let domain = domain_aus_url(url)?;
    if !matches!(
        domain.as_str(),
        "arxiv.org" | "www.arxiv.org" | "export.arxiv.org"
    ) {
        return None;
    }
    let pfad = pfad_aus_url(url);
    let (roh_id, ist_pdf_pfad) = if let Some(rest) = pfad.strip_prefix("/abs/") {
        (rest, false)
    } else {
        (pfad.strip_prefix("/pdf/")?, true)
    };
    let id = roh_id.trim_end_matches('/');
    let id = id
        .strip_suffix(".pdf")
        .or_else(|| id.strip_suffix(".PDF"))
        .unwrap_or(id);
    if id.is_empty()
        || id.contains("..")
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'/'))
    {
        return None;
    }
    Some((id.to_string(), ist_pdf_pfad))
}

fn ist_pdf_content_type(content_type: Option<&str>) -> bool {
    let Some(ct) = content_type else {
        return false;
    };
    let basis = ct.split(';').next().unwrap_or("").trim();
    basis.eq_ignore_ascii_case("application/pdf")
}

/// Detects direct PDF links (`Content-Type: application/pdf`, `%PDF-` magic bytes, or `.pdf` path)
/// as well as `arxiv.org/abs/<id>` and `arxiv.org/pdf/<id>` URLs.
pub fn erkenne_pdf_oder_arxiv(
    url: &str,
    content_type: Option<&str>,
    inhalt: &[u8],
) -> Option<PdfHinweis> {
    if let Some((id, _)) = arxiv_id_aus_url(url) {
        return Some(PdfHinweis {
            pdf_url: format!("https://arxiv.org/pdf/{id}.pdf"),
            arxiv_id: Some(id),
        });
    }
    let pfad = pfad_aus_url(url);
    let pdf_endung = pfad
        .len()
        .checked_sub(4)
        .and_then(|i| pfad.get(i..))
        .is_some_and(|s| s.eq_ignore_ascii_case(".pdf"));
    if ist_pdf_content_type(content_type) || inhalt.starts_with(b"%PDF-") || pdf_endung {
        return Some(PdfHinweis {
            pdf_url: url.to_string(),
            arxiv_id: None,
        });
    }
    None
}

/// Whether the URL/response is a direct PDF binary (rather than an HTML page with a PDF hint, such
/// as `arxiv.org/abs/<id>`).
pub fn ist_direktes_pdf(url: &str, content_type: Option<&str>, inhalt: &[u8]) -> bool {
    if ist_pdf_content_type(content_type) || inhalt.starts_with(b"%PDF-") {
        return true;
    }
    if let Some((_, ist_pdf_pfad)) = arxiv_id_aus_url(url) {
        return ist_pdf_pfad;
    }
    let pfad = pfad_aus_url(url);
    pfad.len()
        .checked_sub(4)
        .and_then(|i| pfad.get(i..))
        .is_some_and(|s| s.eq_ignore_ascii_case(".pdf"))
}

/// Deterministic HTML-to-reader-text and metadata extractor. Pure function, testable offline.
pub fn extrahiere_webseite(
    url: &str,
    content_type: Option<&str>,
    inhalt: &[u8],
) -> Result<WebInhalt, WebKachelFehler> {
    let sauber_url = pruefe_url(url)?;
    let domain = domain_aus_url(&sauber_url).unwrap_or_default();
    let pdf_hinweis = erkenne_pdf_oder_arxiv(&sauber_url, content_type, inhalt);

    if ist_direktes_pdf(&sauber_url, content_type, inhalt) {
        let titel = pdf_hinweis
            .as_ref()
            .and_then(|h| h.arxiv_id.as_ref().map(|id| format!("arXiv:{id}")))
            .or_else(|| {
                pfad_aus_url(&sauber_url)
                    .rsplit('/')
                    .next()
                    .filter(|s| !s.is_empty())
                    .map(|s| kuerze(s, MAX_TITEL_ZEICHEN))
            })
            .unwrap_or_else(|| domain.clone());
        return Ok(WebInhalt {
            url: sauber_url,
            domain,
            titel,
            autor: None,
            datum: None,
            beschreibung: None,
            absaetze: Vec::new(),
            lesetext: String::new(),
            pdf_hinweis,
        });
    }

    let html = String::from_utf8_lossy(inhalt);
    let ohne_kommentare = entferne_kommentare(&html);

    let og_titel = meta_wert(&ohne_kommentare, "property", "og:title");
    let html_titel = erstes_element_text(&ohne_kommentare, "title");
    let autor = meta_wert(&ohne_kommentare, "name", "author")
        .or_else(|| meta_wert(&ohne_kommentare, "property", "article:author"))
        .or_else(|| meta_wert(&ohne_kommentare, "name", "citation_author"))
        .map(|s| kuerze(&s, MAX_META_ZEICHEN));
    let datum = meta_wert(&ohne_kommentare, "property", "article:published_time")
        .or_else(|| meta_wert(&ohne_kommentare, "name", "citation_date"))
        .or_else(|| meta_wert(&ohne_kommentare, "name", "date"))
        .or_else(|| meta_wert(&ohne_kommentare, "name", "pubdate"))
        .or_else(|| time_datetime(&ohne_kommentare))
        .map(|s| kuerze(&s, MAX_META_ZEICHEN));
    let beschreibung = meta_wert(&ohne_kommentare, "property", "og:description")
        .or_else(|| meta_wert(&ohne_kommentare, "name", "description"))
        .map(|s| kuerze(&s, MAX_META_ZEICHEN));

    let bereinigt = formeln_als_tex(&entferne_rauschen(&ohne_kommentare));
    let haupt = hauptbereich(&bereinigt);
    let absaetze = extrahiere_absaetze(haupt, &sauber_url);
    let erste_h1 = absaetze
        .iter()
        .find(|a| a.art == WebAbschnittArt::Ueberschrift)
        .map(|a| a.text.clone());

    let titel = og_titel
        .or(html_titel)
        .or(erste_h1)
        .map(|s| kuerze(&s, MAX_TITEL_ZEICHEN))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| domain.clone());

    let lesetext = baue_lesetext(&absaetze);

    Ok(WebInhalt {
        url: sauber_url,
        domain,
        titel,
        autor,
        datum,
        beschreibung,
        absaetze,
        lesetext,
        pdf_hinweis,
    })
}

fn baue_lesetext(absaetze: &[WebAbschnitt]) -> String {
    let mut teile = Vec::with_capacity(absaetze.len());
    for a in absaetze {
        match a.art {
            WebAbschnittArt::Ueberschrift => teile.push(format!("## {}", a.text)),
            WebAbschnittArt::Absatz => teile.push(a.text.clone()),
            WebAbschnittArt::Bild => {}
        }
    }
    teile.join("\n\n")
}

fn entferne_kommentare(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find("<!--") {
        out.push_str(&rest[..start]);
        let nach = &rest[start + 4..];
        if let Some(ende) = nach.find("-->") {
            rest = &nach[ende + 3..];
        } else {
            return out;
        }
    }
    out.push_str(rest);
    out
}

/// Removes `<script>`, `<style>`, `<noscript>`, `<svg>`, `<nav>`, `<footer>`, `<header>`,
/// `<aside>`, `<iframe>`, and `<form>` blocks (case-insensitive, with nesting depth).
/// `<script>` and `<style>` are scanned as HTML5 raw-text elements so `<` inside JS/CSS
/// cannot swallow the closing tag.
fn entferne_rauschen(html: &str) -> String {
    const RAUSCH_TAGS: &[&str] = &[
        "script", "style", "noscript", "svg", "nav", "footer", "header", "aside", "iframe", "form",
    ];
    let mut out = String::with_capacity(html.len());
    let bytes = html.as_bytes();
    let mut i = 0;
    let mut tiefe: usize = 0;
    let mut gesperrter_tag: Option<&'static str> = None;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some((tag_ende, schliessend, selbst_zu, name)) = lese_tag(html, i) {
                if let Some(aktiv) = gesperrter_tag {
                    if name.eq_ignore_ascii_case(aktiv) {
                        if schliessend {
                            tiefe = tiefe.saturating_sub(1);
                            if tiefe == 0 {
                                gesperrter_tag = None;
                            }
                        } else if !selbst_zu {
                            tiefe += 1;
                        }
                    }
                    i = tag_ende;
                    continue;
                } else if !schliessend {
                    if let Some(&treffer) =
                        RAUSCH_TAGS.iter().find(|&&t| name.eq_ignore_ascii_case(t))
                    {
                        if !selbst_zu {
                            if matches!(treffer, "script" | "style") {
                                i = finde_raw_ende(html, tag_ende, treffer);
                                continue;
                            }
                            gesperrter_tag = Some(treffer);
                            tiefe = 1;
                        }
                        i = tag_ende;
                        continue;
                    }
                }
                if gesperrter_tag.is_none() {
                    out.push_str(&html[i..tag_ende]);
                }
                i = tag_ende;
                continue;
            }
        }
        let ch = html[i..].chars().next().unwrap();
        if gesperrter_tag.is_none() {
            out.push(ch);
        }
        i += ch.len_utf8();
    }
    out
}

fn finde_raw_ende(html: &str, ab: usize, tag: &str) -> usize {
    let bytes = html.as_bytes();
    let nadel = tag.as_bytes();
    let mut i = ab;
    while i + 2 + nadel.len() <= bytes.len() {
        if bytes[i] == b'<'
            && bytes[i + 1] == b'/'
            && bytes[i + 2..i + 2 + nadel.len()].eq_ignore_ascii_case(nadel)
        {
            let nach = i + 2 + nadel.len();
            if bytes
                .get(nach)
                .is_some_and(|b| *b == b'>' || *b == b'/' || b.is_ascii_whitespace())
            {
                if let Some(rel_gt) = bytes[nach..].iter().position(|&b| b == b'>') {
                    return nach + rel_gt + 1;
                }
                return bytes.len();
            }
        }
        i += 1;
    }
    bytes.len()
}

/// Prefers `<main>` or `<article>` when present and non-empty, else `<body>`, else the full HTML.
fn hauptbereich(html: &str) -> &str {
    for tag in ["main", "article", "body"] {
        if let Some(innen) = tag_inhalt(html, tag) {
            if !reiner_text(innen).is_empty() {
                return innen;
            }
        }
    }
    html
}

fn tag_inhalt<'a>(html: &'a str, ziel: &str) -> Option<&'a str> {
    let bytes = html.as_bytes();
    let mut i = 0;
    let mut start_innen: Option<usize> = None;
    let mut tiefe: usize = 0;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some((tag_ende, schliessend, selbst_zu, name)) = lese_tag(html, i) {
                if name.eq_ignore_ascii_case(ziel) {
                    if !schliessend && !selbst_zu {
                        if start_innen.is_none() {
                            start_innen = Some(tag_ende);
                            tiefe = 1;
                        } else {
                            tiefe += 1;
                        }
                    } else if schliessend && start_innen.is_some() {
                        tiefe = tiefe.saturating_sub(1);
                        if tiefe == 0 {
                            return start_innen.map(|s| &html[s..i]);
                        }
                    }
                }
                i = tag_ende;
                continue;
            }
        }
        i += 1;
    }
    start_innen.map(|s| &html[s..])
}

fn extrahiere_absaetze(html: &str, seite: &str) -> Vec<WebAbschnitt> {
    let mut ergebnis: Vec<WebAbschnitt> = Vec::new();
    let mut zeichen: usize = 0;
    let bytes = html.as_bytes();
    let mut i = 0;

    while i < bytes.len() && ergebnis.len() < MAX_ABSAETZE && zeichen < MAX_TEXT_ZEICHEN {
        if bytes[i] == b'<' {
            if let Some((tag_ende, schliessend, selbst_zu, name)) = lese_tag(html, i) {
                // shortcut: only pictures outside a paragraph (e.g. in `<figure>`); one inside `<p>` is dropped.
                if !schliessend && name.eq_ignore_ascii_case("img") {
                    let tag = &html[i..tag_ende];
                    let src = attribut(tag, "src")
                        .filter(|s| !s.trim_start().starts_with("data:"))
                        .or_else(|| attribut(tag, "data-src"));
                    if let Some(url) = src.and_then(|s| bild_url(seite, &s)) {
                        let alt = attribut(tag, "alt")
                            .map(|a| reiner_text(&a))
                            .unwrap_or_default();
                        ergebnis.push(WebAbschnitt {
                            art: WebAbschnittArt::Bild,
                            text: kuerze(&alt, MAX_META_ZEICHEN),
                            bild: Some(url),
                        });
                    }
                    i = tag_ende;
                    continue;
                }
                if !schliessend && !selbst_zu {
                    let art = if ist_ueberschrift_tag(name) {
                        Some(WebAbschnittArt::Ueberschrift)
                    } else if ist_absatz_tag(name) {
                        Some(WebAbschnittArt::Absatz)
                    } else {
                        None
                    };
                    if let Some(art) = art {
                        if let Some((innen_ende, nach_zu)) = finde_block_ende(html, tag_ende, name)
                        {
                            let text = reiner_text(&html[tag_ende..innen_ende]);
                            if !text.is_empty() && ergebnis.last().is_none_or(|v| v.text != text) {
                                let rest_budget = MAX_TEXT_ZEICHEN.saturating_sub(zeichen);
                                let begrenzt = kuerze(&text, rest_budget);
                                zeichen += begrenzt.chars().count();
                                ergebnis.push(WebAbschnitt {
                                    art,
                                    text: begrenzt,
                                    bild: None,
                                });
                            }
                            i = nach_zu;
                            continue;
                        }
                    }
                }
                i = tag_ende;
                continue;
            }
        }
        i += 1;
    }

    if ergebnis.is_empty() {
        let fallback = reiner_text(html);
        if !fallback.is_empty() {
            ergebnis.push(WebAbschnitt {
                art: WebAbschnittArt::Absatz,
                text: kuerze(&fallback, MAX_TEXT_ZEICHEN),
                bild: None,
            });
        }
    }
    ergebnis
}

/// The public URL of a picture's `src` (or any link) on page `seite` (absolute, `//host`, `/path` or relative);
/// `None` for `data:` and anything [`pruefe_url`] refuses.
pub(crate) fn bild_url(seite: &str, src: &str) -> Option<String> {
    let src = src.trim();
    let (schema, rest) = seite.split_once("://")?;
    let ursprung = format!(
        "{schema}://{}",
        &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())]
    );
    let klein = src.to_ascii_lowercase();
    let roh = if klein.starts_with("http://") || klein.starts_with("https://") {
        src.to_string()
    } else if let Some(r) = src.strip_prefix("//") {
        format!("{schema}://{r}")
    } else if src.starts_with('/') {
        format!("{ursprung}{src}")
    } else if src.is_empty() || src.contains(':') {
        return None;
    } else {
        let pfad = pfad_aus_url(seite);
        let ordner = &pfad[..pfad.rfind('/').map_or(0, |i| i + 1)];
        format!(
            "{ursprung}{}{src}",
            if ordner.is_empty() { "/" } else { ordner }
        )
    };
    pruefe_url(&roh).ok()
}

/// Replaces every `<math>` (MathML, also inside KaTeX) by its TeX as `\(…\)` from the
/// `application/x-tex` annotation or `alttext`, and drops `aria-hidden="true"` elements (KaTeX's
/// drawn copy, Wikipedia's fallback picture), so a formula reads once and as TeX (0.9, RW2).
fn formeln_als_tex(html: &str) -> String {
    const LEER: &[&str] = &["img", "br", "hr", "input", "meta", "link", "source", "wbr"];
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    let mut kopiert = 0;
    while let Some(rel) = html[i..].find('<') {
        let start = i + rel;
        let Some((tag_ende, schliessend, selbst_zu, name)) = lese_tag(html, start) else {
            i = start + 1;
            continue;
        };
        let tag = &html[start..tag_ende];
        let mut weiter = None;
        if !schliessend && name.eq_ignore_ascii_case("math") {
            let ende = finde_block_ende(html, tag_ende, "math");
            let innen = &html[tag_ende..ende.map_or(html.len(), |e| e.0)];
            if let Some(tex) = tex_annotation(innen).or_else(|| attribut(tag, "alttext")) {
                out.push_str(&html[kopiert..start]);
                out.push_str(&format!(" \\({}\\) ", tex.trim().replace('<', "&lt;")));
                weiter = Some(ende.map_or(html.len(), |e| e.1));
            }
        } else if !schliessend
            && attribut(tag, "aria-hidden").is_some_and(|v| v.eq_ignore_ascii_case("true"))
        {
            out.push_str(&html[kopiert..start]);
            weiter = Some(
                if selbst_zu || LEER.iter().any(|l| name.eq_ignore_ascii_case(l)) {
                    tag_ende
                } else {
                    finde_block_ende(html, tag_ende, name).map_or(html.len(), |e| e.1)
                },
            );
        }
        match weiter {
            Some(w) => {
                i = w;
                kopiert = w;
            }
            None => i = tag_ende,
        }
    }
    out.push_str(&html[kopiert..]);
    out
}

fn tex_annotation(math: &str) -> Option<String> {
    let mut i = 0;
    while let Some(rel) = math[i..].find('<') {
        let start = i + rel;
        let Some((tag_ende, schliessend, _, name)) = lese_tag(math, start) else {
            i = start + 1;
            continue;
        };
        if !schliessend
            && name.eq_ignore_ascii_case("annotation")
            && attribut(&math[start..tag_ende], "encoding")
                .is_some_and(|e| e.eq_ignore_ascii_case("application/x-tex"))
        {
            let ende = math[tag_ende..]
                .find("</")
                .map_or(math.len(), |e| tag_ende + e);
            return Some(math[tag_ende..ende].to_string());
        }
        i = tag_ende;
    }
    None
}

fn ist_ueberschrift_tag(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
    )
}

fn ist_absatz_tag(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "p" | "li" | "blockquote" | "pre"
    )
}

fn ist_p_begrenzer(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "p" | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "div"
            | "section"
            | "article"
            | "main"
            | "ul"
            | "ol"
            | "li"
            | "blockquote"
            | "pre"
            | "table"
            | "hr"
            | "figure"
            | "dl"
            | "address"
    )
}

fn ist_inline_tag(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "a" | "abbr"
            | "b"
            | "bdi"
            | "bdo"
            | "br"
            | "cite"
            | "code"
            | "data"
            | "dfn"
            | "em"
            | "i"
            | "kbd"
            | "mark"
            | "q"
            | "s"
            | "samp"
            | "small"
            | "span"
            | "strong"
            | "sub"
            | "sup"
            | "time"
            | "u"
            | "var"
            | "wbr"
    )
}

/// Finds the end of a block element. For HTML5 elements with optional closing tags (`<p>`, `<li>`),
/// stops implicitly at the next sibling block tag, closing parent tag, or end of input.
fn finde_block_ende(html: &str, ab: usize, ziel: &str) -> Option<(usize, usize)> {
    let bytes = html.as_bytes();
    let ist_p = ziel.eq_ignore_ascii_case("p");
    let ist_li = ziel.eq_ignore_ascii_case("li");
    let mut i = ab;
    let mut tiefe: usize = 1;
    let mut listen_tiefe: usize = 0;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some((tag_ende, schliessend, selbst_zu, name)) = lese_tag(html, i) {
                if ist_p {
                    if schliessend && name.eq_ignore_ascii_case("p") {
                        return Some((i, tag_ende));
                    }
                    if (!schliessend && ist_p_begrenzer(name))
                        || (schliessend && !ist_inline_tag(name))
                    {
                        return Some((i, i));
                    }
                    i = tag_ende;
                    continue;
                }
                if ist_li {
                    if name.eq_ignore_ascii_case("ul") || name.eq_ignore_ascii_case("ol") {
                        if schliessend {
                            if listen_tiefe == 0 {
                                return Some((i, i));
                            }
                            listen_tiefe -= 1;
                        } else if !selbst_zu {
                            listen_tiefe += 1;
                        }
                        i = tag_ende;
                        continue;
                    }
                    if listen_tiefe == 0 && name.eq_ignore_ascii_case("li") {
                        return if schliessend {
                            Some((i, tag_ende))
                        } else {
                            Some((i, i))
                        };
                    }
                    i = tag_ende;
                    continue;
                }
                if name.eq_ignore_ascii_case(ziel) {
                    if schliessend {
                        tiefe -= 1;
                        if tiefe == 0 {
                            return Some((i, tag_ende));
                        }
                    } else if !selbst_zu {
                        tiefe += 1;
                    }
                }
                i = tag_ende;
                continue;
            }
        }
        i += 1;
    }
    if ist_p || ist_li {
        Some((bytes.len(), bytes.len()))
    } else {
        None
    }
}

fn erstes_element_text(html: &str, ziel: &str) -> Option<String> {
    let innen = tag_inhalt(html, ziel)?;
    let text = reiner_text(innen);
    (!text.is_empty()).then_some(text)
}

fn meta_wert(html: &str, schluessel_attr: &str, schluessel_wert: &str) -> Option<String> {
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some((tag_ende, schliessend, _, name)) = lese_tag(html, i) {
                if !schliessend && name.eq_ignore_ascii_case("meta") {
                    let tag = &html[i..tag_ende];
                    let hat_schluessel = attribut(tag, schluessel_attr)
                        .is_some_and(|v| v.eq_ignore_ascii_case(schluessel_wert));
                    if hat_schluessel {
                        if let Some(content) = attribut(tag, "content") {
                            let sauber = reiner_text(&content);
                            if !sauber.is_empty() {
                                return Some(sauber);
                            }
                        }
                    }
                }
                i = tag_ende;
                continue;
            }
        }
        i += 1;
    }
    None
}

fn time_datetime(html: &str) -> Option<String> {
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some((tag_ende, schliessend, _, name)) = lese_tag(html, i) {
                if !schliessend && name.eq_ignore_ascii_case("time") {
                    if let Some(dt) = attribut(&html[i..tag_ende], "datetime") {
                        let sauber = reiner_text(&dt);
                        if !sauber.is_empty() {
                            return Some(sauber);
                        }
                    }
                }
                i = tag_ende;
                continue;
            }
        }
        i += 1;
    }
    None
}

/// Parses an HTML tag starting at `start` (`<`), returning `(end_exclusive, is_closing, is_self_closing, tag_name)`.
fn lese_tag(html: &str, start: usize) -> Option<(usize, bool, bool, &str)> {
    let bytes = html.as_bytes();
    if bytes.get(start) != Some(&b'<') {
        return None;
    }
    let mut i = start + 1;
    let schliessend = bytes.get(i) == Some(&b'/');
    if schliessend {
        i += 1;
    }
    let name_start = i;
    while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-') {
        i += 1;
    }
    if i == name_start {
        return None;
    }
    let name = &html[name_start..i];
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
        } else if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b'>' {
            let selbst_zu = i > start + 1 && bytes[i - 1] == b'/';
            return Some((i + 1, schliessend, selbst_zu, name));
        }
        i += 1;
    }
    None
}

/// Reads an HTML attribute value (case-insensitive name) from a single tag slice `<...>`.
fn attribut(tag: &str, gesucht: &str) -> Option<String> {
    let bytes = tag.as_bytes();
    let mut i = 1;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
        i += 1;
    }
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b'>' || bytes[i] == b'/' {
            break;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'>'
        {
            i += 1;
        }
        let name = &tag[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut wert = "";
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let w_start = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                wert = &tag[w_start..i];
                if i < bytes.len() {
                    i += 1;
                }
            } else {
                let w_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                wert = &tag[w_start..i];
            }
        }
        if name.eq_ignore_ascii_case(gesucht) {
            return Some(crate::nachrichten::feed::entitaeten(wert));
        }
    }
    None
}

fn reiner_text(roh: &str) -> String {
    let text = crate::nachrichten::feed::entitaeten(&ohne_tags(roh));
    let mut sauber = String::with_capacity(text.len());
    for wort in text.split_whitespace() {
        if !sauber.is_empty() {
            sauber.push(' ');
        }
        sauber.extend(
            wort.chars()
                .filter(|c| !crate::nachrichten::feed::unsichtbar(*c)),
        );
    }
    sauber
}

fn ohne_tags(roh: &str) -> String {
    let mut out = String::with_capacity(roh.len());
    let mut in_tag = false;
    for ch in roh.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn kuerze(text: &str, max_zeichen: usize) -> String {
    match text.char_indices().nth(max_zeichen) {
        Some((byte, _)) => text[..byte].trim_end().to_string(),
        None => text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_view_navigates_only_to_public_web_addresses() {
        let lang = format!("https://example.org/?q=a|b^{{c}}&l={}", "x".repeat(5000));
        for gut in [
            "https://example.org/a?b#c",
            "http://example.org:8080/",
            "https://[2606:4700::1111]/",
            "about:blank",
            "about:srcdoc",
            &lang,
        ] {
            assert!(navigation_erlaubt(gut), "{gut}");
        }
        for schlecht in [
            "file:///etc/passwd",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "asset://localhost/x",
            "http://asset.localhost/x",
            "ipc://localhost/vault_open",
            "data:text/html,x",
            "javascript:alert(1)",
            "blob:https://example.org/1",
            "http://localhost:1420/",
            "http://127.0.0.1/",
            "http://2130706433/",
            "http://192.168.0.1/",
            "http://10.0.0.1/",
            "http://169.254.169.254/latest",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://drucker.local/",
            "https://example.org@127.0.0.1/",
            "https://nutzer@example.org/",
            "about:config",
            "",
        ] {
            assert!(!navigation_erlaubt(schlecht), "{schlecht}");
        }
    }

    #[test]
    fn foreign_text_is_one_bounded_line() {
        assert_eq!(fremder_text("  a\n\tb\u{0}c  ", 10), "a b c");
        assert_eq!(
            fremder_text(&"ä".repeat(9000), MAX_AUSWAHL_ZEICHEN)
                .chars()
                .count(),
            4000
        );
    }

    #[test]
    fn ssrf_blocks_private_loopback_link_local_and_non_http_urls() {
        let blockiert = [
            "http://127.0.0.1/secret",
            "https://localhost/admin",
            "https://sub.localhost/x",
            "http://[::1]/test",
            "https://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/internal",
            "http://172.16.5.1/internal",
            "https://192.168.1.1/router",
            "https://100.64.0.1/cgnat",
            "https://[fc00::1]/ula",
            "https://[fe80::1]/link-local",
            "https://[::ffff:127.0.0.1]/mapped",
            "http://2130706433/",
            "http://0x7f.0.0.1/",
            "https://printer.local/status",
            "https://service.internal/api",
        ];
        for url in blockiert {
            assert_eq!(
                pruefe_url(url),
                Err(WebKachelFehler::Blockiert),
                "expected SSRF block for {url}"
            );
        }

        let ungueltig = [
            "",
            "   ",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "ftp://example.org/file",
            "data:text/html,<script>alert(1)</script>",
            "https://user:pass@example.org/",
            "https://example.org/a b",
            "https://example.org/<script>",
        ];
        for url in ungueltig {
            assert_eq!(
                pruefe_url(url),
                Err(WebKachelFehler::UngueltigeUrl),
                "expected invalid URL for {url}"
            );
        }
    }

    #[test]
    fn valid_public_http_and_https_urls_are_accepted_and_normalized() {
        assert_eq!(
            pruefe_url("  HTTPS://example.org/artikel?a=1 "),
            Ok("https://example.org/artikel?a=1".into())
        );
        assert_eq!(
            pruefe_url("HTTP://arxiv.org/abs/2301.07041"),
            Ok("http://arxiv.org/abs/2301.07041".into())
        );
    }

    #[test]
    fn extracts_metadata_and_clean_reader_text_without_scripts_styles_nav_or_footer() {
        let html = br#"<!doctype html>
        <html lang="de">
        <head>
          <title>Fallback Titel</title>
          <meta property="og:title" content="Quantenmechanik &amp; Wellenfunktionen" />
          <meta name="author" content="Ada Lovelace" />
          <meta property="article:published_time" content="2026-03-14" />
          <meta property="og:description" content="Kurze Einf&uuml;hrung in die Schr&ouml;dingergleichung." />
          <style>body { color: red; }</style>
          <script>alert("xss")</script>
        </head>
        <body>
          <header><nav><a href="/">Start</a><a href="/about">Info</a></nav></header>
          <main>
            <article>
              <h1>Grundlagen der Wellenfunktion</h1>
              <p>Die <strong>Wellenfunktion</strong> beschreibt den Zustand eines Systems.</p>
              <script>console.log("weg")</script>
              <h2>Normierung</h2>
              <p>Das Integral &uuml;ber alle Orte ergibt 1.</p>
            </article>
          </main>
          <aside><p>Werbung</p></aside>
          <footer><p>Impressum 2026</p></footer>
        </body>
        </html>"#;

        let inhalt = extrahiere_webseite(
            "https://physik.example.org/wellenfunktion",
            Some("text/html; charset=utf-8"),
            html,
        )
        .unwrap();

        assert_eq!(inhalt.domain, "physik.example.org");
        assert_eq!(inhalt.titel, "Quantenmechanik & Wellenfunktionen");
        assert_eq!(inhalt.autor.as_deref(), Some("Ada Lovelace"));
        assert_eq!(inhalt.datum.as_deref(), Some("2026-03-14"));
        assert!(inhalt.pdf_hinweis.is_none());
        assert_eq!(
            inhalt.absaetze,
            vec![
                WebAbschnitt {
                    art: WebAbschnittArt::Ueberschrift,
                    text: "Grundlagen der Wellenfunktion".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: "Die Wellenfunktion beschreibt den Zustand eines Systems.".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Ueberschrift,
                    text: "Normierung".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: "Das Integral über alle Orte ergibt 1.".into(),
                    bild: None,
                },
            ]
        );
        assert!(!inhalt.lesetext.contains("alert"));
        assert!(!inhalt.lesetext.contains("Impressum"));
        assert!(!inhalt.lesetext.contains("Werbung"));
        assert!(!inhalt.lesetext.contains("Start"));
        assert!(inhalt.lesetext.contains("## Grundlagen der Wellenfunktion"));
    }

    #[test]
    fn detects_arxiv_abs_and_pdf_with_canonical_pdf_url_and_id() {
        let arxiv_html = br#"<html><head>
          <meta name="citation_title" content="Attention Is All You Need" />
          <meta name="citation_author" content="Ashish Vaswani" />
          <meta name="citation_date" content="2017/06/12" />
          <title>[1706.03762] Attention Is All You Need</title>
        </head><body>
          <main>
            <h1>Attention Is All You Need</h1>
            <p>The dominant sequence transduction models are based on complex recurrent or convolutional neural networks.</p>
          </main>
        </body></html>"#;

        let inhalt = extrahiere_webseite(
            "https://arxiv.org/abs/1706.03762v7",
            Some("text/html"),
            arxiv_html,
        )
        .unwrap();

        assert_eq!(inhalt.domain, "arxiv.org");
        assert_eq!(inhalt.autor.as_deref(), Some("Ashish Vaswani"));
        assert_eq!(inhalt.datum.as_deref(), Some("2017/06/12"));
        assert_eq!(
            inhalt.pdf_hinweis,
            Some(PdfHinweis {
                pdf_url: "https://arxiv.org/pdf/1706.03762v7.pdf".into(),
                arxiv_id: Some("1706.03762v7".into()),
            })
        );
        assert!(!inhalt.absaetze.is_empty());

        let pdf_link =
            extrahiere_webseite("https://arxiv.org/pdf/hep-th/9901001.pdf", None, &[]).unwrap();
        assert_eq!(
            pdf_link.pdf_hinweis,
            Some(PdfHinweis {
                pdf_url: "https://arxiv.org/pdf/hep-th/9901001.pdf".into(),
                arxiv_id: Some("hep-th/9901001".into()),
            })
        );
        assert_eq!(pdf_link.titel, "arXiv:hep-th/9901001");
        assert!(pdf_link.absaetze.is_empty());
    }

    #[test]
    fn detects_direct_pdf_by_content_type_extension_or_magic_bytes() {
        let by_ct = extrahiere_webseite(
            "https://uni.example.org/download?id=42",
            Some("application/pdf; charset=binary"),
            b"binary",
        )
        .unwrap();
        assert_eq!(
            by_ct.pdf_hinweis,
            Some(PdfHinweis {
                pdf_url: "https://uni.example.org/download?id=42".into(),
                arxiv_id: None,
            })
        );

        let by_magic =
            extrahiere_webseite("https://uni.example.org/skript", None, b"%PDF-1.7\n...").unwrap();
        assert_eq!(
            by_magic.pdf_hinweis,
            Some(PdfHinweis {
                pdf_url: "https://uni.example.org/skript".into(),
                arxiv_id: None,
            })
        );

        let by_ext =
            extrahiere_webseite("https://uni.example.org/vorlesung/skript.PDF", None, &[]).unwrap();
        assert_eq!(
            by_ext.pdf_hinweis,
            Some(PdfHinweis {
                pdf_url: "https://uni.example.org/vorlesung/skript.PDF".into(),
                arxiv_id: None,
            })
        );
        assert_eq!(by_ext.titel, "skript.PDF");
    }

    #[test]
    fn raw_text_script_and_style_with_less_than_do_not_swallow_page_content() {
        let html = br#"<html><head><title>JS-Seite</title></head><body>
          <script>if(a<b){const s="<div>";}</script>
          <style>a > b { content: "<x"; }</style>
          <main><p>Inhalt</p></main>
        </body></html>"#;

        let inhalt =
            extrahiere_webseite("https://example.org/js", Some("text/html"), html).unwrap();
        assert_eq!(inhalt.lesetext, "Inhalt");
        assert_eq!(
            inhalt.absaetze,
            vec![WebAbschnitt {
                art: WebAbschnittArt::Absatz,
                text: "Inhalt".into(),
                bild: None,
            }]
        );
    }

    #[test]
    fn extracts_unclosed_html5_paragraphs_and_list_items() {
        let html = br#"<html><body><main>
          <h1>Titel</h1>
          <p>Erster Absatz mit <strong>Betonung</strong>
          <p>Zweiter Absatz
          <ul><li>Punkt eins<li>Punkt zwei</ul>
        </main></body></html>"#;

        let inhalt =
            extrahiere_webseite("https://example.org/html5", Some("text/html"), html).unwrap();
        assert_eq!(
            inhalt.absaetze,
            vec![
                WebAbschnitt {
                    art: WebAbschnittArt::Ueberschrift,
                    text: "Titel".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: "Erster Absatz mit Betonung".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: "Zweiter Absatz".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: "Punkt eins".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: "Punkt zwei".into(),
                    bild: None,
                },
            ]
        );
    }

    #[test]
    fn keeps_formulas_as_tex_and_images_as_blocks() {
        let html = br#"<html><body><main>
          <p>Energie ist <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span>E=mc2</span></span></span> genau.</p>
          <p>Wiki <math alttext="{\displaystyle a&lt;b}"><mi>a</mi></math> Ende.</p>
          <figure><img src="bilder/welle.png" alt="Welle &amp; Teilchen"></figure>
          <img src="data:image/png;base64,AAAA" alt="weg">
          <img src="http://127.0.0.1/x.png" alt="privat">
          <img src="//cdn.example.org/b.jpg">
          <img class="mwe-math-fallback-image-inline" aria-hidden="true" src="/m.svg" alt="E">
        </main></body></html>"#;

        let inhalt = extrahiere_webseite(
            "https://physik.example.org/a/seite.html",
            Some("text/html"),
            html,
        )
        .unwrap();
        assert_eq!(
            inhalt.absaetze,
            vec![
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: r"Energie ist \(E=mc^2\) genau.".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Absatz,
                    text: r"Wiki \({\displaystyle a<b}\) Ende.".into(),
                    bild: None,
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Bild,
                    text: "Welle & Teilchen".into(),
                    bild: Some("https://physik.example.org/a/bilder/welle.png".into()),
                },
                WebAbschnitt {
                    art: WebAbschnittArt::Bild,
                    text: String::new(),
                    bild: Some("https://cdn.example.org/b.jpg".into()),
                },
            ]
        );
        assert!(!inhalt.lesetext.contains("Welle"));
    }

    #[test]
    fn formula_tags_inside_scripts_do_not_cut_off_the_page() {
        let html = br#"<html><head><script>const s = "<div aria-hidden=\"true\"><math alttext=\"a\">";</script></head>
          <body><main><p>Der Text bleibt da.</p></main></body></html>"#;
        let inhalt = extrahiere_webseite("https://example.org/", Some("text/html"), html).unwrap();
        assert_eq!(inhalt.absaetze.len(), 1);
        assert_eq!(inhalt.absaetze[0].text, "Der Text bleibt da.");
    }

    #[test]
    fn resolves_image_urls_against_the_page() {
        let seite = "https://h.example.org/a/b.html?x=1";
        assert_eq!(
            bild_url(seite, "/c.png").as_deref(),
            Some("https://h.example.org/c.png")
        );
        assert_eq!(
            bild_url(seite, "c.png").as_deref(),
            Some("https://h.example.org/a/c.png")
        );
        assert_eq!(
            bild_url(seite, "//o.example.org/c.png").as_deref(),
            Some("https://o.example.org/c.png")
        );
        assert_eq!(
            bild_url(seite, "http://o.example.org/c.png").as_deref(),
            Some("http://o.example.org/c.png")
        );
        assert_eq!(bild_url(seite, "data:image/png;base64,AA"), None);
        assert_eq!(bild_url(seite, "http://10.0.0.1/c.png"), None);
    }

    #[test]
    fn pruefe_aufgeloeste_adressen_blocks_non_public_mixed_and_empty_lists() {
        let sa = |s: &str| s.parse::<SocketAddr>().unwrap();

        for verboten in [
            "127.0.0.1:443",
            "169.254.169.254:80",
            "10.0.0.1:443",
            "[::1]:443",
            "[::ffff:127.0.0.1]:443",
        ] {
            assert_eq!(
                pruefe_aufgeloeste_adressen([sa(verboten)]),
                Err(WebKachelFehler::Blockiert),
                "expected block for resolved address {verboten}"
            );
        }

        // Mixed list (public + loopback) must be rejected completely.
        assert_eq!(
            pruefe_aufgeloeste_adressen([sa("93.184.216.34:443"), sa("127.0.0.1:443")]),
            Err(WebKachelFehler::Blockiert)
        );

        // Empty list must fail closed.
        assert_eq!(
            pruefe_aufgeloeste_adressen(std::iter::empty()),
            Err(WebKachelFehler::Blockiert)
        );

        // Purely public list is accepted and preserves the checked addresses.
        let oeffentlich = vec![
            sa("93.184.216.34:443"),
            sa("[2606:2800:220:1:248:1893:25c8:1946]:443"),
        ];
        assert_eq!(
            pruefe_aufgeloeste_adressen(oeffentlich.clone()),
            Ok(oeffentlich)
        );
    }

    #[test]
    fn dns_rebinding_and_nip_io_domains_are_blocked_while_public_resolutions_pin_host_and_port() {
        let sa = |s: &str| s.parse::<SocketAddr>().unwrap();

        // Domain string looks public, but DNS resolves to loopback/metadata/private/mapped IPv6.
        for ip in [
            "127.0.0.1",
            "169.254.169.254",
            "10.0.0.1",
            "::1",
            "::ffff:127.0.0.1",
        ] {
            let parsed_ip: IpAddr = ip.parse().unwrap();
            let res = pruefe_und_loese_url_mit("https://127.0.0.1.nip.io/secret", |host, port| {
                assert_eq!(host, "127.0.0.1.nip.io");
                assert_eq!(port, 443);
                Ok(vec![SocketAddr::new(parsed_ip, port)])
            });
            assert_eq!(
                res,
                Err(WebKachelFehler::Blockiert),
                "expected block for DNS answer {ip}"
            );
        }

        // Mixed DNS answer is rejected.
        let mixed = pruefe_und_loese_url_mit("https://rebind.example/x", |_, port| {
            Ok(vec![
                SocketAddr::new("93.184.216.34".parse().unwrap(), port),
                SocketAddr::new("127.0.0.1".parse().unwrap(), port),
            ])
        });
        assert_eq!(mixed, Err(WebKachelFehler::Blockiert));

        // Empty DNS answer is rejected.
        let empty = pruefe_und_loese_url_mit("https://empty.example/x", |_, _| {
            Ok(Vec::<SocketAddr>::new())
        });
        assert_eq!(empty, Err(WebKachelFehler::Blockiert));

        // DNS lookup error fails closed.
        let dns_err = pruefe_und_loese_url_mit("https://nxdomain.example/x", |_, _| {
            Err::<Vec<SocketAddr>, _>(std::io::Error::other("nxdomain"))
        });
        assert_eq!(dns_err, Err(WebKachelFehler::AufloesungFehlgeschlagen));

        // Pure public DNS answer succeeds with pinned host, default/explicit port, and addrs.
        let ok_https = pruefe_und_loese_url_mit("HTTPS://Example.ORG/path", |host, port| {
            assert_eq!(host, "example.org");
            assert_eq!(port, 443);
            Ok(vec![sa("93.184.216.34:443")])
        })
        .unwrap();
        assert_eq!(ok_https.url, "https://Example.ORG/path");
        assert_eq!(ok_https.host, "example.org");
        assert_eq!(ok_https.port, 443);
        assert_eq!(ok_https.adressen, vec![sa("93.184.216.34:443")]);

        let ok_http_port = pruefe_und_loese_url_mit("http://example.org:8080/doc", |host, port| {
            assert_eq!(host, "example.org");
            assert_eq!(port, 8080);
            Ok(vec![sa("93.184.216.34:8080")])
        })
        .unwrap();
        assert_eq!(ok_http_port.port, 8080);

        // Public IPv6 literal in brackets strips brackets in `host` and does not invoke DNS.
        let ok_v6 = pruefe_und_loese_url_mit(
            "https://[2606:4700:4700::1111]:8443/feed",
            |_, _| -> std::io::Result<Vec<SocketAddr>> {
                panic!("IP literal should not invoke DNS resolver")
            },
        )
        .unwrap();
        assert_eq!(ok_v6.host, "2606:4700:4700::1111");
        assert_eq!(ok_v6.port, 8443);
        assert_eq!(ok_v6.adressen, vec![sa("[2606:4700:4700::1111]:8443")]);

        // Invalid ports are rejected.
        for bad_port in [
            "https://example.org:0/",
            "https://example.org:abc/",
            "https://example.org:/",
            "https://[2606:4700:4700::1111]extra/",
            "https://[2606:4700:4700::1111]:0/",
        ] {
            let err = pruefe_und_loese_url_mit(bad_port, |_, _| Ok(vec![sa("93.184.216.34:443")]));
            assert_eq!(
                err,
                Err(WebKachelFehler::UngueltigeUrl),
                "expected invalid port error for {bad_port}"
            );
        }

        // Real system resolver path fails closed for localhost and 127.0.0.1.
        assert_eq!(
            pruefe_und_loese_url("http://localhost/admin"),
            Err(WebKachelFehler::Blockiert)
        );
        assert_eq!(
            pruefe_und_loese_url("http://127.0.0.1/admin"),
            Err(WebKachelFehler::Blockiert)
        );
    }

    #[test]
    fn web_kachel_error_codes_and_localized_messages() {
        let faelle = [
            WebKachelFehler::UngueltigeUrl,
            WebKachelFehler::Blockiert,
            WebKachelFehler::AufloesungFehlgeschlagen,
        ];
        let mut codes = std::collections::BTreeSet::new();
        for f in faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(WebKachelFehler::Blockiert.code(), "WEB_KACHEL_BLOCKIERT");
    }
}
