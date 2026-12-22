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
use std::future::Future;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http::{Method, Request, Response, StatusCode};
use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Full, LengthLimitError, Limited};
use hyper::body::Incoming;
use hyper_util::rt::{TokioIo, TokioTimer};
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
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
    body_frist: Duration,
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
    if content_length_ueber(&req, grenze_bytes) {
        return mit_connection_close(seite(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Nicht angekommen: Das Bild ist größer als 20 MB.",
        ));
    }
    let body = match lies_body(req.into_body(), grenze_bytes, body_frist).await {
        Ok(b) => b,
        Err(BodyFehler::ZuGross) => {
            return mit_connection_close(seite(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Nicht angekommen: Das Bild ist größer als 20 MB.",
            ))
        }
        Err(BodyFehler::Zeit) => {
            return mit_connection_close(seite(
                StatusCode::REQUEST_TIMEOUT,
                "Nicht angekommen: Zeitüberschreitung beim Senden.",
            ))
        }
        Err(BodyFehler::Abbruch) => {
            return mit_connection_close(seite(
                StatusCode::BAD_REQUEST,
                "Nicht angekommen: Übertragung abgebrochen.",
            ))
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

fn mit_connection_close(mut r: Antwort) -> Antwort {
    r.headers_mut().insert(
        http::header::CONNECTION,
        http::HeaderValue::from_static("close"),
    );
    r
}

fn jsonrpc_fehler(status: StatusCode, id: serde_json::Value, code: i32, meldung: &str) -> Antwort {
    let body = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": meldung }
    })
    .to_string();
    let mut r = Response::new(Full::new(Bytes::from(body)).boxed());
    *r.status_mut() = status;
    r.headers_mut().insert(
        http::header::CONTENT_TYPE,
        http::HeaderValue::from_static("application/json"),
    );
    r
}

fn content_length_ueber(req: &Request<Incoming>, max: usize) -> bool {
    req.headers()
        .get(http::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .is_some_and(|n| n > max as u64)
}

enum BodyFehler {
    ZuGross,
    Zeit,
    Abbruch,
}

async fn lies_body(body: Incoming, max_bytes: usize, frist: Duration) -> Result<Bytes, BodyFehler> {
    match tokio::time::timeout(frist, Limited::new(body, max_bytes).collect()).await {
        Ok(Ok(gesammelt)) => Ok(gesammelt.to_bytes()),
        Ok(Err(err)) if err.is::<LengthLimitError>() => Err(BodyFehler::ZuGross),
        Ok(Err(_)) => Err(BodyFehler::Abbruch),
        Err(_) => Err(BodyFehler::Zeit),
    }
}

fn ist_json_content_type(headers: &http::HeaderMap) -> bool {
    headers
        .get(http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.trim_start()
                .to_ascii_lowercase()
                .starts_with("application/json")
        })
}

/// Validates a JSON-RPC 2.0 POST body before forwarding to rmcp, which otherwise maps parse and
/// envelope errors to HTTP 415 plain text instead of JSON-RPC `-32700` / `-32600` / `-32602`.
fn pruefe_jsonrpc(bytes: &[u8]) -> Option<Antwort> {
    let wert: serde_json::Value = match serde_json::from_slice(bytes) {
        Ok(v) => v,
        Err(_) => {
            return Some(jsonrpc_fehler(
                StatusCode::BAD_REQUEST,
                serde_json::Value::Null,
                -32700,
                "Parse error",
            ));
        }
    };
    let Some(obj) = wert.as_object() else {
        return Some(jsonrpc_fehler(
            StatusCode::BAD_REQUEST,
            serde_json::Value::Null,
            -32600,
            "Invalid Request",
        ));
    };
    let id = match obj.get("id") {
        None => None,
        Some(v @ serde_json::Value::String(_)) => Some(v.clone()),
        Some(serde_json::Value::Number(n)) if n.is_i64() || n.is_u64() => {
            Some(serde_json::Value::Number(n.clone()))
        }
        Some(_) => {
            return Some(jsonrpc_fehler(
                StatusCode::BAD_REQUEST,
                serde_json::Value::Null,
                -32600,
                "Invalid Request",
            ));
        }
    };
    let id_oder_null = || id.clone().unwrap_or(serde_json::Value::Null);
    if obj.get("jsonrpc").and_then(serde_json::Value::as_str) != Some("2.0") {
        return Some(jsonrpc_fehler(
            StatusCode::BAD_REQUEST,
            id_oder_null(),
            -32600,
            "Invalid Request",
        ));
    }
    if let Some(methode) = obj.get("method") {
        if !methode.as_str().is_some_and(|m| !m.is_empty()) {
            return Some(jsonrpc_fehler(
                StatusCode::BAD_REQUEST,
                id_oder_null(),
                -32600,
                "Invalid Request",
            ));
        }
        if let Some(params) = obj.get("params") {
            if !matches!(
                params,
                serde_json::Value::Object(_)
                    | serde_json::Value::Array(_)
                    | serde_json::Value::Null
            ) {
                return Some(jsonrpc_fehler(
                    StatusCode::BAD_REQUEST,
                    id_oder_null(),
                    -32602,
                    "Invalid params",
                ));
            }
        }
        return None;
    }
    if (obj.contains_key("result") || obj.contains_key("error")) && id.is_some() {
        return None;
    }
    Some(jsonrpc_fehler(
        StatusCode::BAD_REQUEST,
        id_oder_null(),
        -32600,
        "Invalid Request",
    ))
}

fn frist_aus_env(name: &str, standard: Duration) -> Duration {
    std::env::var(name)
        .ok()
        .and_then(|ms| ms.parse::<u64>().ok())
        .map_or(standard, Duration::from_millis)
}

/// Wraps a stream with a per-write stall deadline so a client that stops reading cannot pin a
/// connection slot forever. Idle periods between SSE events never arm the timer.
struct SchreibFristStream<T> {
    inner: T,
    frist: Duration,
    timer: Option<Pin<Box<tokio::time::Sleep>>>,
}

impl<T> SchreibFristStream<T> {
    fn new(inner: T, frist: Duration) -> Self {
        Self {
            inner,
            frist,
            timer: None,
        }
    }

    fn pruefe_frist(&mut self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let timer = self
            .timer
            .get_or_insert_with(|| Box::pin(tokio::time::sleep(self.frist)));
        match timer.as_mut().poll(cx) {
            Poll::Ready(()) => {
                self.timer = None;
                Poll::Ready(Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "write timeout",
                )))
            }
            Poll::Pending => Poll::Pending,
        }
    }
}

impl<T: AsyncRead + Unpin> AsyncRead for SchreibFristStream<T> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}

impl<T: AsyncWrite + Unpin> AsyncWrite for SchreibFristStream<T> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        match Pin::new(&mut self.inner).poll_write(cx, buf) {
            Poll::Ready(res) => {
                self.timer = None;
                Poll::Ready(res)
            }
            Poll::Pending => match self.pruefe_frist(cx) {
                Poll::Ready(Err(e)) => Poll::Ready(Err(e)),
                _ => Poll::Pending,
            },
        }
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match Pin::new(&mut self.inner).poll_flush(cx) {
            Poll::Ready(res) => {
                self.timer = None;
                Poll::Ready(res)
            }
            Poll::Pending => match self.pruefe_frist(cx) {
                Poll::Ready(Err(e)) => Poll::Ready(Err(e)),
                _ => Poll::Pending,
            },
        }
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match Pin::new(&mut self.inner).poll_shutdown(cx) {
            Poll::Ready(res) => {
                self.timer = None;
                Poll::Ready(res)
            }
            Poll::Pending => match self.pruefe_frist(cx) {
                Poll::Ready(Err(e)) => Poll::Ready(Err(e)),
                _ => Poll::Pending,
            },
        }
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

    // Deadlines for header, body and stalled writes (env overrides exist so tests stay fast).
    let kopf_frist = frist_aus_env("LERN_MCP_KOPF_FRIST_MS", Duration::from_secs(10));
    let body_frist = frist_aus_env("LERN_MCP_BODY_FRIST_MS", Duration::from_secs(30));
    let schreib_frist = frist_aus_env("LERN_MCP_SCHREIB_FRIST_MS", Duration::from_secs(30));

    loop {
        let (stream, peer) = tokio::select! {
            angenommen = listener.accept() => match angenommen {
                Ok(x) => x,
                // A single failed accept (e.g. too many open files) must not end the server.
                Err(err) => {
                    eprintln!("lern-mcp: Verbindung nicht angenommen: {err}");
                    // Without a pause, out of file handles means a busy loop at full CPU.
                    tokio::select! {
                        _ = tokio::time::sleep(Duration::from_millis(100)) => continue,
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
                        return Ok(handschrift_seite(req, peer.ip(), t, vault, body_frist).await);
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
                    if content_length_ueber(&req, MAX_MCP_BODY) {
                        return Ok(mit_connection_close(jsonrpc_fehler(
                            StatusCode::PAYLOAD_TOO_LARGE,
                            serde_json::Value::Null,
                            -32600,
                            "Anfrage ist größer als 4 MB",
                        )));
                    }
                    let (parts, body) = req.into_parts();
                    let bytes = match lies_body(body, MAX_MCP_BODY, body_frist).await {
                        Ok(b) => b,
                        Err(BodyFehler::ZuGross) => {
                            return Ok(mit_connection_close(jsonrpc_fehler(
                                StatusCode::PAYLOAD_TOO_LARGE,
                                serde_json::Value::Null,
                                -32600,
                                "Anfrage ist größer als 4 MB",
                            )));
                        }
                        Err(BodyFehler::Zeit) => {
                            return Ok(mit_connection_close(jsonrpc_fehler(
                                StatusCode::REQUEST_TIMEOUT,
                                serde_json::Value::Null,
                                -32600,
                                "Zeitüberschreitung beim Lesen der Anfrage",
                            )));
                        }
                        Err(BodyFehler::Abbruch) => {
                            return Ok(mit_connection_close(jsonrpc_fehler(
                                StatusCode::BAD_REQUEST,
                                serde_json::Value::Null,
                                -32600,
                                "Anfrage unvollständig oder abgebrochen",
                            )));
                        }
                    };
                    if parts.method == Method::POST && ist_json_content_type(&parts.headers) {
                        if let Some(fehler) = pruefe_jsonrpc(&bytes) {
                            return Ok(fehler);
                        }
                    }
                    let req = Request::from_parts(parts, Full::new(bytes));
                    service.call(req).await
                }
            });
            // Errors of one connection (client went away or timed out) only end that connection.
            // Header/body/write deadlines protect slots without cutting idle SSE streams.
            let stream = SchreibFristStream::new(stream, schreib_frist);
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

    #[tokio::test]
    async fn jsonrpc_validation_maps_parse_envelope_and_param_errors() {
        async fn fehler_code(body: &[u8]) -> Option<(StatusCode, i64, serde_json::Value)> {
            let antwort = pruefe_jsonrpc(body)?;
            let status = antwort.status();
            let bytes = antwort.into_body().collect().await.unwrap().to_bytes();
            let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            Some((
                status,
                v["error"]["code"].as_i64().unwrap(),
                v["id"].clone(),
            ))
        }

        // Broken JSON -> -32700 Parse error
        assert_eq!(
            fehler_code(b"{kaputt").await,
            Some((StatusCode::BAD_REQUEST, -32700, serde_json::Value::Null))
        );
        // Non-object, wrong version, missing method, invalid id -> -32600 Invalid Request
        for (input, erwartete_id) in [
            (&b"[]"[..], serde_json::Value::Null),
            (b"{\"foo\":1}", serde_json::Value::Null),
            (
                b"{\"jsonrpc\":\"1.0\",\"id\":7,\"method\":\"ping\"}",
                serde_json::json!(7),
            ),
            (b"{\"jsonrpc\":\"2.0\",\"id\":9}", serde_json::json!(9)),
            (
                b"{\"jsonrpc\":\"2.0\",\"id\":null,\"method\":\"ping\"}",
                serde_json::Value::Null,
            ),
            (
                b"{\"jsonrpc\":\"2.0\",\"id\":1.5,\"method\":\"ping\"}",
                serde_json::Value::Null,
            ),
        ] {
            assert_eq!(
                fehler_code(input).await,
                Some((StatusCode::BAD_REQUEST, -32600, erwartete_id)),
                "input={}",
                String::from_utf8_lossy(input)
            );
        }
        // Primitive params -> -32602 Invalid params
        assert_eq!(
            fehler_code(b"{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":42}")
                .await,
            Some((StatusCode::BAD_REQUEST, -32602, serde_json::json!(3)))
        );
        // Valid request and notification pass through
        assert!(pruefe_jsonrpc(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}").is_none());
        assert!(
            pruefe_jsonrpc(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}")
                .is_none()
        );
    }

    #[tokio::test]
    async fn write_timeout_stream_fails_when_peer_stalls() {
        use tokio::io::AsyncWriteExt;

        struct BlockWriter;
        impl AsyncWrite for BlockWriter {
            fn poll_write(
                self: Pin<&mut Self>,
                _cx: &mut Context<'_>,
                _buf: &[u8],
            ) -> Poll<io::Result<usize>> {
                Poll::Pending
            }
            fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
                Poll::Pending
            }
            fn poll_shutdown(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
                Poll::Pending
            }
        }

        let mut s = SchreibFristStream::new(BlockWriter, Duration::from_millis(50));
        let start = std::time::Instant::now();
        let err = s.write_all(b"hallo").await.unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::TimedOut);
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
