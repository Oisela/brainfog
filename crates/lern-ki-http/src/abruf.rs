//! Plain fetches for "Heute" (weather, calendar). Here because this crate already holds the one
//! HTTP stack of the app; nothing of the tutor is involved.
//!
//! A calendar address can carry a private token, so neither the errors nor the headers name the
//! URL: [`AbrufFehler`] has no text of `reqwest` in it (whose errors print the URL), a redirect
//! to another host gets no `Referer`, and a redirect away from https is not followed.

use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const VERBINDEN: Duration = Duration::from_secs(5);
/// A slow service only leaves its field empty, and it must not hold up the next look at "Heute".
const GANZ: Duration = Duration::from_secs(15);
const MAX_WEITERLEITUNGEN: usize = 5;

/// A download may take minutes, so only silence counts as a failure.
const STILLE: Duration = Duration::from_secs(30);

/// Why a fetch failed, without any detail of the address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AbrufFehler {
    #[error("Keine Antwort.")]
    Netz,
    #[error("Der Dienst antwortet mit Status {0}.")]
    Status(u16),
    #[error("Die Antwort ist zu groß.")]
    ZuGross,
    #[error("Die Datei ließ sich nicht schreiben.")]
    Datei,
    #[error("Abgebrochen.")]
    Abgebrochen,
}

impl AbrufFehler {
    pub fn code(&self) -> &'static str {
        match self {
            AbrufFehler::Netz => "ABRUF_NETZ",
            AbrufFehler::Status(_) => "ABRUF_STATUS",
            AbrufFehler::ZuGross => "ABRUF_ZU_GROSS",
            AbrufFehler::Datei => "ABRUF_DATEI",
            AbrufFehler::Abgebrochen => "ABRUF_ABGEBROCHEN",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if !sprache.trim().to_ascii_lowercase().starts_with("en") {
            return self.to_string();
        }
        match self {
            AbrufFehler::Netz => "No response.".into(),
            AbrufFehler::Status(code) => format!("The service responded with status {code}."),
            AbrufFehler::ZuGross => "The response is too large.".into(),
            AbrufFehler::Datei => "Could not write the file.".into(),
            AbrufFehler::Abgebrochen => "Cancelled.".into(),
        }
    }
}

/// Redirects are followed to public https hosts only, a few at most.
fn auf_https(versuch: reqwest::redirect::Attempt) -> reqwest::redirect::Action {
    let sicher = versuch.url().scheme() == "https"
        && versuch
            .url()
            .host_str()
            .is_some_and(lern_core::nachrichten::oeffentlicher_host);
    if sicher && versuch.previous().len() < MAX_WEITERLEITUNGEN {
        versuch.follow()
    } else {
        versuch.stop()
    }
}

/// Upper bound for file downloads (`lade_datei`) to prevent unbounded disk exhaustion.
const MAX_DATEI_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Allows `https://` to public hosts only (rejecting loopback, private, link-local, NAT64, and
/// other non-public addresses) and plaintext `http://` only to loopback for local mock servers.
fn pruefe_url(url: &str) -> Result<(), AbrufFehler> {
    let parsed = reqwest::Url::parse(url).map_err(|_| AbrufFehler::Netz)?;
    if parsed.scheme() == "https" {
        return match parsed.host_str() {
            Some(host) if lern_core::nachrichten::oeffentlicher_host(host) => Ok(()),
            _ => Err(AbrufFehler::Netz),
        };
    }
    if parsed.scheme() == "http" && matches!(parsed.host_str(), Some("127.0.0.1" | "::1")) {
        return Ok(());
    }
    Err(AbrufFehler::Netz)
}

/// The body of a GET, at most `max_bytes` long.
pub async fn hole(url: &str, max_bytes: usize) -> Result<Vec<u8>, AbrufFehler> {
    pruefe_url(url)?;
    // See `Client::neu`: reqwest is built without a crypto provider.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = reqwest::Client::builder()
        .connect_timeout(VERBINDEN)
        .timeout(GANZ)
        .referer(false)
        .redirect(reqwest::redirect::Policy::custom(auf_https))
        .user_agent("lernplattform");
    if crate::ist_loopback(url) {
        builder = builder.no_proxy();
    }
    let http = builder.build().map_err(|_| AbrufFehler::Netz)?;
    let mut antwort = http.get(url).send().await.map_err(|_| AbrufFehler::Netz)?;
    if !antwort.status().is_success() {
        return Err(AbrufFehler::Status(antwort.status().as_u16()));
    }
    if antwort
        .content_length()
        .is_some_and(|n| n > max_bytes as u64)
    {
        return Err(AbrufFehler::ZuGross);
    }
    let mut bytes = Vec::new();
    while let Some(stueck) = antwort.chunk().await.map_err(|_| AbrufFehler::Netz)? {
        if bytes.len().saturating_add(stueck.len()) > max_bytes {
            return Err(AbrufFehler::ZuGross);
        }
        bytes.extend_from_slice(&stueck);
    }
    Ok(bytes)
}

/// GET fetch through the shared cached HTTP client (`HTTP_CLIENTS`), with explicit timeout,
/// `User-Agent`, response size bound, and redirects disabled (SSRF-safe for fixed API hosts).
pub async fn hole_api(
    url: &str,
    max_bytes: usize,
    timeout: Duration,
    user_agent: &str,
) -> Result<Vec<u8>, AbrufFehler> {
    pruefe_url(url)?;
    let http = crate::http_client_mit(url, timeout).map_err(|_| AbrufFehler::Netz)?;
    let mut antwort = http
        .get(url)
        .header(reqwest::header::USER_AGENT, user_agent)
        .timeout(timeout)
        .send()
        .await
        .map_err(|_| AbrufFehler::Netz)?;
    if !antwort.status().is_success() {
        return Err(AbrufFehler::Status(antwort.status().as_u16()));
    }
    if antwort
        .content_length()
        .is_some_and(|n| n > max_bytes as u64)
    {
        return Err(AbrufFehler::ZuGross);
    }
    let mut bytes = Vec::new();
    while let Some(stueck) = antwort.chunk().await.map_err(|_| AbrufFehler::Netz)? {
        if bytes.len().saturating_add(stueck.len()) > max_bytes {
            return Err(AbrufFehler::ZuGross);
        }
        bytes.extend_from_slice(&stueck);
    }
    Ok(bytes)
}

/// Fetches `url` into the file `ziel`, which is replaced. `fortschritt` hears the new bytes of
/// each piece. Setting `abbruch` ends the download between two pieces; what arrived until then
/// stays in `ziel` for the caller to deal with.
pub async fn lade_datei(
    url: &str,
    ziel: &Path,
    abbruch: &AtomicBool,
    mut fortschritt: impl FnMut(u64),
) -> Result<(), AbrufFehler> {
    pruefe_url(url)?;
    // See `Client::neu`: reqwest is built without a crypto provider.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = reqwest::Client::builder()
        .connect_timeout(VERBINDEN)
        .read_timeout(STILLE)
        .referer(false)
        .redirect(reqwest::redirect::Policy::custom(auf_https))
        .user_agent("lernplattform");
    if crate::ist_loopback(url) {
        builder = builder.no_proxy();
    }
    let http = builder.build().map_err(|_| AbrufFehler::Netz)?;
    let mut antwort = http.get(url).send().await.map_err(|_| AbrufFehler::Netz)?;
    if !antwort.status().is_success() {
        return Err(AbrufFehler::Status(antwort.status().as_u16()));
    }
    if antwort
        .content_length()
        .is_some_and(|n| n > MAX_DATEI_BYTES)
    {
        return Err(AbrufFehler::ZuGross);
    }
    let mut datei = File::create(ziel).map_err(|_| AbrufFehler::Datei)?;
    let mut geschrieben: u64 = 0;
    while let Some(stueck) = antwort.chunk().await.map_err(|_| AbrufFehler::Netz)? {
        if abbruch.load(Ordering::Relaxed) {
            return Err(AbrufFehler::Abgebrochen);
        }
        geschrieben = geschrieben.saturating_add(stueck.len() as u64);
        if geschrieben > MAX_DATEI_BYTES {
            return Err(AbrufFehler::ZuGross);
        }
        datei.write_all(&stueck).map_err(|_| AbrufFehler::Datei)?;
        fortschritt(stueck.len() as u64);
    }
    datei.flush().map_err(|_| AbrufFehler::Datei)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Answers one request with `antwort`, then closes.
    async fn dienst(antwort: Vec<u8>) -> String {
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut anfrage = [0u8; 1024];
            let _ = crate::test_timeout("read", leitung.read(&mut anfrage)).await;
            let _ = crate::test_timeout("write", leitung.write_all(&antwort)).await;
            let _ = leitung.shutdown().await;
        });
        format!("http://{adresse}/modell.bin")
    }

    fn ok(inhalt: &[u8]) -> Vec<u8> {
        let kopf = format!(
            "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n",
            inhalt.len()
        );
        [kopf.as_bytes(), inhalt].concat()
    }

    #[tokio::test]
    async fn a_download_lands_in_the_file_and_reports_every_byte() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("x.teil");
        let url = dienst(ok(b"gewichte")).await;
        let mut bytes = 0;
        lade_datei(&url, &ziel, &AtomicBool::new(false), |n| bytes += n)
            .await
            .unwrap();
        assert_eq!(std::fs::read(&ziel).unwrap(), b"gewichte");
        assert_eq!(bytes, 8);
    }

    #[tokio::test]
    async fn a_refused_download_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("x.teil");
        let url = dienst(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n".to_vec()).await;
        let fehler = lade_datei(&url, &ziel, &AtomicBool::new(false), |_| {}).await;
        assert_eq!(fehler, Err(AbrufFehler::Status(404)));
        assert!(!ziel.exists());
    }

    #[tokio::test]
    async fn a_cancelled_download_stops() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("x.teil");
        let url = dienst(ok(b"gewichte")).await;
        let fehler = lade_datei(&url, &ziel, &AtomicBool::new(true), |_| {}).await;
        assert_eq!(fehler, Err(AbrufFehler::Abgebrochen));
    }

    #[tokio::test]
    async fn a_broken_connection_is_no_success() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("x.teil");
        let url = dienst(b"HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nkurz".to_vec()).await;
        let fehler = lade_datei(&url, &ziel, &AtomicBool::new(false), |_| {}).await;
        assert_eq!(fehler, Err(AbrufFehler::Netz));
    }

    #[tokio::test]
    async fn hole_api_sends_user_agent_enforces_limit_and_refuses_redirects() {
        // Verify User-Agent header arrives and body is returned.
        let hoerer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = hoerer.local_addr().unwrap();
        let anfrage_task = tokio::spawn(async move {
            let (mut leitung, _) = crate::test_timeout("accept", hoerer.accept())
                .await
                .unwrap();
            let mut buf = [0u8; 2048];
            let n = crate::test_timeout("read", leitung.read(&mut buf))
                .await
                .unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let _ = crate::test_timeout("write", leitung.write_all(&ok(b"payload"))).await;
            let _ = leitung.shutdown().await;
            req
        });
        let url = format!("http://{adresse}/works");
        let body = hole_api(&url, 64, Duration::from_secs(5), "BrainfogTest/1.0")
            .await
            .unwrap();
        assert_eq!(body, b"payload");
        let req = anfrage_task.await.unwrap();
        assert!(
            req.to_ascii_lowercase()
                .contains("user-agent: brainfogtest/1.0"),
            "{req}"
        );

        // Oversized response is rejected.
        let gross_url = dienst(ok(b"1234567890")).await;
        assert_eq!(
            hole_api(&gross_url, 5, Duration::from_secs(5), "BrainfogTest/1.0").await,
            Err(AbrufFehler::ZuGross)
        );

        // Redirects are NOT followed (SSRF protection).
        let redir_url = dienst(
            b"HTTP/1.1 302 Found\r\nlocation: https://example.org/\r\ncontent-length: 0\r\n\r\n"
                .to_vec(),
        )
        .await;
        assert_eq!(
            hole_api(&redir_url, 64, Duration::from_secs(5), "BrainfogTest/1.0").await,
            Err(AbrufFehler::Status(302))
        );

        // Plaintext remote HTTP is rejected before connecting.
        assert_eq!(
            hole_api(
                "http://export.arxiv.org/api/query",
                64,
                Duration::from_secs(5),
                "BrainfogTest/1.0"
            )
            .await,
            Err(AbrufFehler::Netz)
        );
    }

    #[test]
    fn pruefe_url_rejects_non_public_https_hosts() {
        for erlaubt in [
            "https://example.org/feed.xml",
            "https://1.1.1.1/api",
            "https://[2606:4700:4700::1111]/api",
            "http://127.0.0.1:8080/mock",
        ] {
            assert_eq!(pruefe_url(erlaubt), Ok(()), "{erlaubt}");
        }
        for verboten in [
            "https://127.0.0.1/secret",
            "https://[::1]/secret",
            "https://localhost/secret",
            "https://169.254.169.254/latest/meta-data/",
            "https://10.0.0.1/internal",
            "https://192.168.1.1/router",
            "https://172.16.0.1/internal",
            "https://0.0.0.1/zero",
            "https://[fe80::1]/link-local",
            "https://[fc00::1]/ula",
            "https://[fec0::1]/site-local",
            "https://[::127.0.0.1]/v4compat",
            "https://[::ffff:127.0.0.1]/v4mapped",
            "https://[64:ff9b::127.0.0.1]/nat64",
            "https://[64:ff9b:1::1]/nat64-local",
            "http://10.0.0.1/plain",
            "http://example.org/plain",
        ] {
            assert_eq!(pruefe_url(verboten), Err(AbrufFehler::Netz), "{verboten}");
        }
    }

    #[test]
    fn abruf_error_codes_and_localized_messages() {
        let faelle = [
            AbrufFehler::Netz,
            AbrufFehler::Status(503),
            AbrufFehler::ZuGross,
            AbrufFehler::Datei,
            AbrufFehler::Abgebrochen,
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
        assert_eq!(AbrufFehler::Status(404).code(), "ABRUF_STATUS");
        assert!(AbrufFehler::Status(404).meldung("en").contains("404"));
    }
}
