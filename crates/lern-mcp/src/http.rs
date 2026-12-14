//! Streamable HTTP transport (MCP 2025-03-26 and later) for clients that cannot start a
//! process, such as Open WebUI or cloud agents. One endpoint, `/mcp`, and the upload page
//! `/handschrift` for the Boox (tailnet and loopback only); everything else is 404.
//!
//! Safety: by default the server binds to loopback. Every request must name an allowed
//! `Host` (loopback or `--host`), and a browser's `Origin`, if sent, too; otherwise 403.
//! This is checked here and again by rmcp (DNS rebinding, cross-site requests). Binding to
//! another address needs a token, sent as `Authorization: Bearer <token>`, because the
//! server can write once the learner released it.

use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use bytes::Bytes;
use http::{Method, Request, Response, StatusCode};
use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper_util::rt::{TokioIo, TokioTimer};
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use tower_service::Service;

use crate::server::LernServer;
use crate::werkzeuge::Werkzeuge;
use lern_core::{handschrift, Vault};

pub const PFAD: &str = "/mcp";
/// Upload page for screenshots of the Boox when Syncthing is not there (HANDSCHRIFT-1).
pub const HANDSCHRIFT: &str = "/handschrift";

pub struct Einstellungen {
    pub adresse: SocketAddr,
    pub token: Option<String>,
    /// Only for `/handschrift`, which is off without it. Its own, because it ends up in the
    /// address and history of a browser, and it can only upload.
    pub handschrift_token: Option<String>,
    /// Additional `Host` names to accept (e.g. `host.docker.internal`), on top of loopback.
    pub hosts: Vec<String>,
}

/// Refuses settings that would expose the vault without a token.
pub fn pruefe(e: &Einstellungen) -> Result<(), String> {
    let ohne_token = e.token.as_deref().is_none_or(str::is_empty);
    if !e.adresse.ip().is_loopback() && ohne_token {
        return Err(format!(
            "{} ist keine Loopback-Adresse; dafür ist ein Token Pflicht (--token oder LERN_MCP_TOKEN).",
            e.adresse.ip()
        ));
    }
    if !e.hosts.is_empty() && ohne_token {
        return Err(
            "Für zusätzliche Host-Namen (--host) ist ein Token Pflicht (--token oder LERN_MCP_TOKEN)."
                .into(),
        );
    }
    if let Some(h) = e.handschrift_token.as_deref().filter(|t| !t.is_empty()) {
        // Without a token of its own, `/mcp` would take any request, also one with this token.
        if ohne_token {
            return Err("Für /handschrift (LERN_MCP_HANDSCHRIFT_TOKEN) ist auch ein Token für /mcp Pflicht (--token oder LERN_MCP_TOKEN).".into());
        }
        if e.token.as_deref() == Some(h) {
            return Err("LERN_MCP_HANDSCHRIFT_TOKEN muss ein anderer sein als LERN_MCP_TOKEN: Er landet im Browser, der für /mcp nie.".into());
        }
    }
    Ok(())
}

type Antwort = Response<BoxBody<Bytes, Infallible>>;

fn einfach(status: StatusCode, text: &'static str) -> Antwort {
    let mut r = Response::new(Full::new(Bytes::from_static(text.as_bytes())).boxed());
    *r.status_mut() = status;
    r
}

/// Compares without an early exit, so the answer time does not reveal how much matched.
fn gleich(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn berechtigt(req: &Request<Incoming>, token: Option<&str>) -> bool {
    let Some(token) = token.filter(|t| !t.is_empty()) else {
        return true;
    };
    req.headers()
        .get(http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|v| gleich(v.trim().as_bytes(), token.as_bytes()))
}

/// `?token=` for the upload page: a browser without JavaScript sends no header of its own.
fn token_in_adresse(req: &Request<Incoming>, token: &str) -> bool {
    req.uri().query().is_some_and(|q| {
        q.split('&')
            .filter_map(|p| p.strip_prefix("token="))
            .any(|v| gleich(v.as_bytes(), token.as_bytes()))
    })
}

/// This machine or the tailnet (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`).
fn eigenes_netz(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback() || (a == 100 && b & 0xC0 == 64)
        }
        IpAddr::V6(v6) => v6.is_loopback() || v6.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

/// Never the internet: Tailscale marks every request that came over Funnel with
/// `Tailscale-Funnel-Request` and strips that header from all others. The `Host` cannot tell,
/// Funnel and tailnet use the same name. Besides, the peer and the address the nearest proxy
/// saw (last entry of `X-Forwarded-For`) must be this machine or the tailnet.
fn nur_tailnet(req: &Request<Incoming>, peer: IpAddr) -> bool {
    if req.headers().contains_key("tailscale-funnel-request") || !eigenes_netz(peer) {
        return false;
    }
    match req.headers().get_all("x-forwarded-for").iter().next_back() {
        None => true,
        Some(v) => v
            .to_str()
            .ok()
            .and_then(|s| s.rsplit(',').next())
            .and_then(|s| s.trim().parse().ok())
            .is_some_and(eigenes_netz),
    }
}

fn html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Black on white, large, no script: an E-Ink browser shows it at once. Without `action` the
/// form goes to this very address, `?token=` included.
fn seite(status: StatusCode, meldung: &str) -> Antwort {
    let text = format!(
        r#"<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Handschrift an Claude</title>
<style>body{{font:1.6rem sans-serif;color:#000;background:#fff;margin:2rem}}input,button{{font:inherit;display:block;width:100%;margin:1.5rem 0}}button{{padding:1.5rem;border:.3rem solid #000;background:#fff;color:#000;font-weight:bold}}</style>
</head><body>
<h1>Handschrift an Claude</h1>
<p>{}</p>
<form method="post" enctype="multipart/form-data">
<input type="file" name="bild" accept="image/*" required>
<button type="submit">Bild senden</button>
</form>
</body></html>
"#,
        html(meldung)
    );
    let mut r = Response::new(Full::new(Bytes::from(text)).boxed());
    *r.status_mut() = status;
    let kopf = r.headers_mut();
    kopf.insert(
        http::header::CONTENT_TYPE,
        http::HeaderValue::from_static("text/html; charset=utf-8"),
    );
    // The address carries the token; no cache keeps the page.
    kopf.insert(
        http::header::CACHE_CONTROL,
        http::HeaderValue::from_static("no-store"),
    );
    r
}

/// `boundary` of a `multipart/form-data` content type.
fn grenze(typ: &str) -> Option<&str> {
    let (art, rest) = typ.split_once(';')?;
    if !art.trim().eq_ignore_ascii_case("multipart/form-data") {
        return None;
    }
    rest.split(';')
        .filter_map(|p| p.split_once('='))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("boundary"))
        .map(|(_, v)| v.trim().trim_matches('"'))
        .filter(|g| !g.is_empty())
}

fn finde(heu: &[u8], nadel: &[u8]) -> Option<usize> {
    heu.windows(nadel.len()).position(|w| w == nadel)
}

/// The bytes of the first file in a `multipart/form-data` body (RFC 7578), as browsers send
/// it: no preamble, parts between `--<grenze>` lines.
fn datei_teil<'a>(body: &'a [u8], grenze: &str) -> Option<&'a [u8]> {
    let trenner = format!("\r\n--{grenze}");
    let mut rest = body.strip_prefix(&trenner.as_bytes()[2..])?;
    loop {
        // After a boundary comes a line break and the next part, or `--` at the end.
        rest = rest.strip_prefix(b"\r\n")?;
        let ende = finde(rest, trenner.as_bytes())?;
        let (teil, danach) = (&rest[..ende], &rest[ende + trenner.len()..]);
        let k = finde(teil, b"\r\n\r\n")?;
        if String::from_utf8_lossy(&teil[..k])
            .to_ascii_lowercase()
            .contains("filename=")
        {
            return Some(&teil[k + 4..]);
        }
        rest = danach;
    }
}

/// `/handschrift`: GET shows the page, POST puts the image into the folder of screenshots.
/// Without its own token, and outside the tailnet, the page does not exist (404, before any
/// token is looked at). The token of `/mcp` does not open it.
async fn handschrift_seite(
    req: Request<Incoming>,
    peer: IpAddr,
    token: Option<&str>,
    vault: Vault,
) -> Antwort {
    let Some(token) = token.filter(|t| !t.is_empty()) else {
        return einfach(StatusCode::NOT_FOUND, "Nicht gefunden");
    };
    if !nur_tailnet(&req, peer) {
        return einfach(StatusCode::NOT_FOUND, "Nicht gefunden");
    }
    if !berechtigt(&req, Some(token)) && !token_in_adresse(&req, token) {
        let mut r = einfach(StatusCode::UNAUTHORIZED, "Token fehlt oder ist falsch");
        r.headers_mut().insert(
            http::header::WWW_AUTHENTICATE,
            http::HeaderValue::from_static("Bearer"),
        );
        return r;
    }
    let meldung = "Bild wählen, dann senden. Danach Claude „schau“ sagen.";
    match *req.method() {
        Method::GET => return seite(StatusCode::OK, meldung),
        Method::POST => {}
        _ => return einfach(StatusCode::METHOD_NOT_ALLOWED, "Nur GET und POST"),
    }
    let typ = req
        .headers()
        .get(http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let Some(grenze) = grenze(&typ) else {
        return seite(StatusCode::BAD_REQUEST, "Das kam nicht als Formular an.");
    };
    // Room for the form around the image.
    let grenze_bytes = handschrift::MAX_BYTES + 64 * 1024;
    let body = match Limited::new(req.into_body(), grenze_bytes).collect().await {
        Ok(b) => b.to_bytes(),
        Err(_) => {
            return seite(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Nicht angekommen: Das Bild ist größer als 20 MB.",
            )
        }
    };
    let Some(bild) = datei_teil(&body, grenze).map(<[u8]>::to_vec) else {
        return seite(
            StatusCode::BAD_REQUEST,
            "Nicht angekommen: kein Bild gewählt.",
        );
    };
    match tokio::task::spawn_blocking(move || handschrift::hochladen(&vault, &bild)).await {
        Ok(Ok(_)) => seite(StatusCode::OK, "Angekommen. Sag Claude „schau“."),
        Ok(Err(e)) => seite(StatusCode::BAD_REQUEST, &format!("Nicht angekommen: {e}")),
        Err(_) => seite(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Nicht angekommen: Fehler im Server.",
        ),
    }
}

/// Host part of an authority (`name`, `name:port`, `[::1]:port`), lowercase.
fn host_name(autoritaet: &str) -> Option<String> {
    let a = autoritaet.trim();
    if a.is_empty() || a.contains(['/', '\\', '@', '?', '#']) || a.chars().any(char::is_whitespace)
    {
        return None;
    }
    let host = if let Some(rest) = a.strip_prefix('[') {
        let (ip, nach) = rest.split_once(']')?;
        if ip.contains('[') {
            return None;
        }
        let ok = nach.is_empty()
            || nach
                .strip_prefix(':')
                .is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
        if !ok {
            return None;
        }
        ip
    } else {
        if a.contains(['[', ']']) {
            return None;
        }
        if let Some((h, port)) = a.rsplit_once(':') {
            if h.contains(':') || port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            h
        } else {
            a
        }
    };
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

/// Names a browser or client may use to reach this server: loopback and what `--host` added.
fn erlaubt(name: &str, hosts: &[String]) -> bool {
    matches!(name, "localhost" | "127.0.0.1" | "::1")
        || hosts.iter().any(|h| host_name(h).as_deref() == Some(name))
}

/// DNS rebinding and cross-site requests from a browser: the `Host` must be one of our
/// names, and an `Origin`, if present, too (the MCP spec asks servers to check it). rmcp
/// checks `Host` as well; this check does not rely on it.
fn herkunft_ok(req: &Request<Incoming>, hosts: &[String]) -> bool {
    let kopf = |name| req.headers().get(name).and_then(|v| v.to_str().ok());
    let Some(host) = kopf(http::header::HOST).and_then(host_name) else {
        return false;
    };
    if !erlaubt(&host, hosts) {
        return false;
    }
    match kopf(http::header::ORIGIN) {
        None => true,
        Some(origin) => origin
            .split_once("://")
            .and_then(|(_, autoritaet)| host_name(autoritaet))
            .is_some_and(|h| erlaubt(&h, hosts)),
    }
}

/// Serves until Ctrl+C. The bound address goes to stderr (stdout stays unused), so a
/// caller that asked for port 0 learns the real port.
pub async fn serve(werkzeuge: Werkzeuge, e: Einstellungen) -> std::io::Result<()> {
    let vault = werkzeuge.vault().clone();
    let listener = tokio::net::TcpListener::bind(e.adresse).await?;
    let lokal = listener.local_addr()?;
    let mut config = StreamableHttpServerConfig::default();
    if !lokal.ip().is_loopback() && !lokal.ip().is_unspecified() {
        config.allowed_hosts.push(lokal.ip().to_string());
    }
    config.allowed_hosts.extend(e.hosts);
    let hosts: Arc<Vec<String>> = Arc::new(config.allowed_hosts.clone());
    let service = StreamableHttpService::new(
        move || Ok(LernServer::new(werkzeuge.clone())),
        Arc::new(LocalSessionManager::default()),
        config,
    );
    let ende = service.config.cancellation_token.clone();
    let token: Option<Arc<str>> = e.token.filter(|t| !t.is_empty()).map(Arc::from);
    let handschrift_token: Option<Arc<str>> =
        e.handschrift_token.filter(|t| !t.is_empty()).map(Arc::from);
    eprintln!("lern-mcp: Streamable HTTP auf http://{lokal}{PFAD}");
    if handschrift_token.is_none() {
        eprintln!("lern-mcp: {HANDSCHRIFT} ist aus (kein LERN_MCP_HANDSCHRIFT_TOKEN)");
    }

    // Bound concurrent TCP connections and /mcp request bodies against DoS (Funnel = internet).
    const MAX_VERBINDUNGEN: usize = 64;
    const MAX_MCP_BODY: usize = 4 * 1024 * 1024;
    let verbindungen = Arc::new(tokio::sync::Semaphore::new(MAX_VERBINDUNGEN));

    // A client that never sends its head would hold a file handle forever (Funnel = internet).
    // The env variable only exists so the test does not wait 10 s.
    let kopf_frist = std::env::var("LERN_MCP_KOPF_FRIST_MS")
        .ok()
        .and_then(|ms| ms.parse().ok())
        .map_or(
            std::time::Duration::from_secs(10),
            std::time::Duration::from_millis,
        );

    loop {
        let (stream, peer) = tokio::select! {
            angenommen = listener.accept() => match angenommen {
                Ok(x) => x,
                // A single failed accept (e.g. too many open files) must not end the server.
                Err(err) => {
                    eprintln!("lern-mcp: Verbindung nicht angenommen: {err}");
                    // Without a pause, out of file handles means a busy loop at full CPU.
                    tokio::select! {
                        _ = tokio::time::sleep(std::time::Duration::from_millis(100)) => continue,
                        _ = tokio::signal::ctrl_c() => break,
                    }
                }
            },
            _ = tokio::signal::ctrl_c() => break,
        };
        let Ok(platz) = verbindungen.clone().try_acquire_owned() else {
            drop(stream);
            continue;
        };
        let service = service.clone();
        let token = token.clone();
        let handschrift_token = handschrift_token.clone();
        let hosts = hosts.clone();
        let vault = vault.clone();
        tokio::spawn(async move {
            let _platz = platz;
            let svc = hyper::service::service_fn(move |req: Request<Incoming>| {
                let mut service = service.clone();
                let token = token.clone();
                let handschrift_token = handschrift_token.clone();
                let hosts = hosts.clone();
                let vault = vault.clone();
                async move {
                    if !herkunft_ok(&req, &hosts) {
                        return Ok::<_, Infallible>(einfach(
                            StatusCode::FORBIDDEN,
                            "Host oder Origin nicht erlaubt",
                        ));
                    }
                    if req.uri().path() == HANDSCHRIFT {
                        let t = handschrift_token.as_deref();
                        return Ok(handschrift_seite(req, peer.ip(), t, vault).await);
                    }
                    if req.uri().path() != PFAD {
                        return Ok::<_, Infallible>(einfach(
                            StatusCode::NOT_FOUND,
                            "Nicht gefunden",
                        ));
                    }
                    if !berechtigt(&req, token.as_deref()) {
                        let mut r =
                            einfach(StatusCode::UNAUTHORIZED, "Token fehlt oder ist falsch");
                        r.headers_mut().insert(
                            http::header::WWW_AUTHENTICATE,
                            http::HeaderValue::from_static("Bearer"),
                        );
                        return Ok(r);
                    }
                    if req
                        .headers()
                        .get(http::header::CONTENT_LENGTH)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse::<usize>().ok())
                        .is_some_and(|n| n > MAX_MCP_BODY)
                    {
                        return Ok(einfach(
                            StatusCode::PAYLOAD_TOO_LARGE,
                            "Anfrage ist größer als 4 MB",
                        ));
                    }
                    let (parts, body) = req.into_parts();
                    let bytes = match Limited::new(body, MAX_MCP_BODY).collect().await {
                        Ok(b) => b.to_bytes(),
                        Err(_) => {
                            return Ok(einfach(
                                StatusCode::PAYLOAD_TOO_LARGE,
                                "Anfrage ist größer als 4 MB",
                            ));
                        }
                    };
                    let req = Request::from_parts(parts, Full::new(bytes));
                    service.call(req).await
                }
            });
            // Errors of one connection (client went away) only end that connection.
            // Only the head has a deadline; long answers and SSE streams are not affected.
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(kopf_frist)
                .serve_connection(TokioIo::new(stream), svc)
                .await;
        });
    }
    ende.cancel();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_is_required_off_loopback() {
        let mut e = Einstellungen {
            adresse: "0.0.0.0:8765".parse().unwrap(),
            token: None,
            handschrift_token: None,
            hosts: Vec::new(),
        };
        assert!(pruefe(&e).is_err());
        e.token = Some(String::new());
        assert!(pruefe(&e).is_err());
        e.token = Some("geheim".into());
        assert!(pruefe(&e).is_ok());
        e.adresse = "127.0.0.1:0".parse().unwrap();
        e.token = None;
        assert!(pruefe(&e).is_ok());
        e.hosts = vec!["mein-rechner.ts.net".into()];
        assert!(pruefe(&e).is_err());
        e.token = Some(String::new());
        assert!(pruefe(&e).is_err());
        e.token = Some("geheim".into());
        assert!(pruefe(&e).is_ok());
    }

    #[test]
    fn the_upload_token_is_its_own_and_needs_one_for_mcp() {
        let mut e = Einstellungen {
            adresse: "127.0.0.1:0".parse().unwrap(),
            token: None,
            handschrift_token: Some("boox".into()),
            hosts: Vec::new(),
        };
        assert!(pruefe(&e).unwrap_err().contains("auch ein Token für /mcp"));
        e.token = Some("boox".into());
        assert!(pruefe(&e).unwrap_err().contains("anderer"));
        e.token = Some("geheim".into());
        assert!(pruefe(&e).is_ok());
        e.handschrift_token = Some(String::new());
        e.token = None;
        assert!(pruefe(&e).is_ok());
    }

    #[test]
    fn host_names_are_compared_without_port() {
        assert_eq!(host_name("127.0.0.1:8765").as_deref(), Some("127.0.0.1"));
        assert_eq!(host_name("[::1]:80").as_deref(), Some("::1"));
        assert_eq!(host_name("[::1]").as_deref(), Some("::1"));
        assert_eq!(host_name("LocalHost").as_deref(), Some("localhost"));
        let hosts = vec!["host.docker.internal".to_string()];
        assert!(erlaubt("host.docker.internal", &hosts));
        assert!(erlaubt("localhost", &[]));
        assert!(!erlaubt("evil.example", &hosts));
        assert!(!erlaubt("localhost.evil.example", &hosts));
    }

    #[test]
    fn host_name_lehnt_restzeichen_nach_ipv6_userinfo_pfade_und_leere_ports_ab() {
        for schlecht in [
            "",
            "   ",
            "[]",
            "[::1].evil.com",
            "[::1]@evil.com",
            "[::1]:",
            "[::1]:abc",
            "[::1]:80/pfad",
            "[[::1]]",
            "evil[::1]",
            "localhost]",
            "localhost:",
            "localhost:abc",
            "localhost:80:90",
            ":8080",
            "localhost/pfad",
            "localhost\\pfad",
            "localhost@evil.com",
            "localhost?q=1",
            "localhost#frag",
            "local host",
        ] {
            assert_eq!(host_name(schlecht), None, "{schlecht}");
        }
    }

    #[test]
    fn only_this_machine_and_the_tailnet_count_as_own_network() {
        for ip in [
            "127.0.0.1",
            "::1",
            "100.64.0.1",
            "100.127.255.254",
            "fd7a:115c:a1e0::5",
            "::ffff:100.101.102.103",
        ] {
            assert!(eigenes_netz(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "100.63.255.255",
            "100.128.0.1",
            "192.168.1.20",
            "8.8.8.8",
            "fd7a:115c:a1e1::1",
            "2001:db8::1",
        ] {
            assert!(!eigenes_netz(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn the_file_is_read_from_a_browser_form() {
        assert_eq!(
            grenze("multipart/form-data; boundary=----X1"),
            Some("----X1")
        );
        assert_eq!(
            grenze("Multipart/Form-Data; charset=utf-8; boundary=\"a b\""),
            Some("a b")
        );
        assert_eq!(grenze("application/json"), None);
        assert_eq!(grenze("multipart/form-data; boundary="), None);
        let body = b"------X1\r\nContent-Disposition: form-data; name=\"notiz\"\r\n\r\nhallo\r\n------X1\r\nContent-Disposition: form-data; name=\"bild\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n\x89PNG\r\n\x00bytes\r\n------X1--\r\n";
        assert_eq!(
            datei_teil(body, "----X1"),
            Some(&b"\x89PNG\r\n\x00bytes"[..])
        );
        assert_eq!(datei_teil(body, "----Y"), None);
        let ohne = b"------X1\r\nContent-Disposition: form-data; name=\"notiz\"\r\n\r\nhallo\r\n------X1--\r\n";
        assert_eq!(datei_teil(ohne, "----X1"), None);
        assert_eq!(html("<b>\"&\""), "&lt;b&gt;&quot;&amp;&quot;");
    }

    #[test]
    fn compare_is_exact() {
        assert!(gleich(b"abc", b"abc"));
        assert!(!gleich(b"abc", b"abd"));
        assert!(!gleich(b"abc", b"abcd"));
    }
}
