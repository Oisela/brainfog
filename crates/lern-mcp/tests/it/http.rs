//! Starts the real binary with `--http` and speaks Streamable HTTP with it, the way
//! Open WebUI or a cloud agent does: POST JSON-RPC to `/mcp`, answers as JSON or SSE.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use serde_json::{json, Value};

const TIMEOUT: Duration = Duration::from_secs(30);

struct Server {
    child: Child,
    adresse: String,
}

impl Server {
    fn start(vault: &std::path::Path, extra: &[&str]) -> Server {
        Server::start_mit(vault, extra, &[])
    }

    fn start_mit(vault: &std::path::Path, extra: &[&str], env: &[(&str, &str)]) -> Server {
        let mut child = Command::new(env!("CARGO_BIN_EXE_lern-mcp"))
            .arg("--vault")
            .arg(vault)
            .args(["--http", "127.0.0.1:0"])
            .args(extra)
            .env_remove("LERN_MCP_TOKEN")
            .env_remove("LERN_MCP_HANDSCHRIFT_TOKEN")
            .envs(env.iter().copied())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("start lern-mcp");
        // The first stderr line names the bound address (port 0 = any free port).
        let mut stderr = BufReader::new(child.stderr.take().unwrap());
        let mut zeile = String::new();
        stderr.read_line(&mut zeile).unwrap();
        // Keep draining, so a later message never meets a closed pipe.
        std::thread::spawn(move || for _ in stderr.lines() {});
        let adresse = zeile
            .trim()
            .strip_prefix("lern-mcp: Streamable HTTP auf http://")
            .and_then(|r| r.strip_suffix("/mcp"))
            .unwrap_or_else(|| panic!("unerwartete Startzeile: {zeile}"))
            .to_string();
        Server { child, adresse }
    }

    /// One HTTP/1.1 request with `Connection: close`; returns status, headers and body.
    fn post(
        &self,
        pfad: &str,
        kopf: &[(&str, &str)],
        body: &Value,
    ) -> (u16, Vec<(String, String)>, String) {
        let mut mit = vec![
            ("Content-Type", "application/json"),
            ("Accept", "application/json, text/event-stream"),
        ];
        mit.extend_from_slice(kopf);
        self.anfrage("POST", pfad, &mit, body.to_string().as_bytes())
    }

    fn anfrage(
        &self,
        methode: &str,
        pfad: &str,
        kopf: &[(&str, &str)],
        body: &[u8],
    ) -> (u16, Vec<(String, String)>, String) {
        let mut s = TcpStream::connect(&self.adresse).unwrap();
        s.set_read_timeout(Some(TIMEOUT)).unwrap();
        // A test may send its own Host header (DNS rebinding); otherwise the real address.
        let host = kopf
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("host"))
            .map_or(self.adresse.as_str(), |(_, v)| *v);
        let mut anfrage = format!(
            "{methode} {pfad} HTTP/1.1\r\nHost: {host}\r\nContent-Length: {}\r\nConnection: close\r\n",
            body.len()
        );
        for (k, v) in kopf.iter().filter(|(k, _)| !k.eq_ignore_ascii_case("host")) {
            anfrage.push_str(&format!("{k}: {v}\r\n"));
        }
        anfrage.push_str("\r\n");
        let mut anfrage = anfrage.into_bytes();
        anfrage.extend_from_slice(body);
        s.write_all(&anfrage).unwrap();
        let mut roh = Vec::new();
        s.read_to_end(&mut roh).unwrap();
        let text = String::from_utf8(roh).unwrap();
        let (kopfteil, rumpf) = text.split_once("\r\n\r\n").unwrap();
        let mut zeilen = kopfteil.lines();
        let status: u16 = zeilen
            .next()
            .unwrap()
            .split(' ')
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        let header: Vec<(String, String)> = zeilen
            .filter_map(|z| z.split_once(':'))
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
            .collect();
        let chunked = header
            .iter()
            .any(|(k, v)| k == "transfer-encoding" && v.contains("chunked"));
        let rumpf = if chunked {
            entpacke(rumpf)
        } else {
            rumpf.to_string()
        };
        (status, header, rumpf)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn entpacke(mut rest: &str) -> String {
    let mut out = String::new();
    loop {
        let (groesse, danach) = rest.split_once("\r\n").unwrap();
        let n = usize::from_str_radix(groesse.trim(), 16).unwrap();
        if n == 0 {
            return out;
        }
        out.push_str(&danach[..n]);
        rest = &danach[n + 2..];
    }
}

/// The JSON-RPC message in a body that is either plain JSON or an SSE stream.
fn nachricht(body: &str, id: u64) -> Value {
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        return v;
    }
    body.lines()
        .filter_map(|z| z.strip_prefix("data:"))
        .filter_map(|d| serde_json::from_str::<Value>(d.trim()).ok())
        .find(|v| v["id"] == json!(id))
        .unwrap_or_else(|| panic!("keine Antwort mit id {id} in: {body}"))
}

fn kopf<'a>(header: &'a [(String, String)], name: &str) -> Option<&'a str> {
    header
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

fn vault() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    lern_core::Vault::init(dir.path()).unwrap();
    std::fs::write(
        dir.path().join("notizen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-bloch.md"),
        "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: notiz\nschema: 1\ntitel: Bloch-Theorem\n---\nPeriodische Potentiale.\n",
    )
    .unwrap();
    dir
}

fn initialize() -> Value {
    json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "0"}
        }
    })
}

#[test]
fn session_over_http() {
    let dir = vault();
    let server = Server::start(dir.path(), &[]);

    let (status, header, body) = server.post("/mcp", &[], &initialize());
    assert_eq!(status, 200, "{body}");
    let init = nachricht(&body, 1);
    assert_eq!(init["result"]["serverInfo"]["name"], "lern-mcp");
    let sitzung = kopf(&header, "mcp-session-id")
        .expect("Sitzungs-ID im Header")
        .to_string();
    let mit = [
        ("Mcp-Session-Id", sitzung.as_str()),
        ("MCP-Protocol-Version", "2025-06-18"),
    ];

    let (status, _, _) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
    );
    assert_eq!(status, 202);

    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
    );
    let liste = nachricht(&body, 2);
    let namen: Vec<&str> = liste["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    for name in [
        "suche",
        "lies",
        "faecher",
        "lektionen",
        "pruefungen",
        "eingang_liste",
    ] {
        assert!(namen.contains(&name), "{name} fehlt in {namen:?}");
    }

    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": "suche", "arguments": {"text": "Bloch"}}}),
    );
    let antwort = nachricht(&body, 3);
    let text = antwort["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("01JC8Z5Q6V3T9X0M2K4N7R8S1A"), "{text}");

    // Only `/mcp` is served.
    let (status, _, _) = server.post("/anders", &[], &initialize());
    assert_eq!(status, 404);
}

#[test]
fn a_connection_without_a_head_is_closed() {
    let dir = vault();
    let server = Server::start_mit(dir.path(), &[], &[("LERN_MCP_KOPF_FRIST_MS", "200")]);
    let mut s = TcpStream::connect(&server.adresse).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let start = std::time::Instant::now();
    // EOF (or a reset) instead of the read timeout: the server closed the silent connection.
    let mut roh = Vec::new();
    let geschlossen = match s.read_to_end(&mut roh) {
        Ok(_) => true,
        Err(e) => e.kind() == std::io::ErrorKind::ConnectionReset,
    };
    assert!(geschlossen, "Verbindung blieb offen");
    assert!(start.elapsed() < Duration::from_secs(5));
    // The limit is only for the head: a normal session still works.
    let (status, _, _) = server.post("/mcp", &[], &initialize());
    assert_eq!(status, 200);
}

#[test]
fn token_is_checked() {
    let dir = vault();
    let server = Server::start(dir.path(), &["--token", "geheim"]);
    let (status, header, _) = server.post("/mcp", &[], &initialize());
    assert_eq!(status, 401);
    assert_eq!(kopf(&header, "www-authenticate"), Some("Bearer"));
    let (status, _, _) = server.post("/mcp", &[("Authorization", "Bearer falsch")], &initialize());
    assert_eq!(status, 401);
    let (status, _, body) =
        server.post("/mcp", &[("Authorization", "Bearer geheim")], &initialize());
    assert_eq!(status, 200, "{body}");
    assert_eq!(
        nachricht(&body, 1)["result"]["serverInfo"]["name"],
        "lern-mcp"
    );
}

#[test]
fn refuses_open_address_without_token() {
    let dir = vault();
    let out = Command::new(env!("CARGO_BIN_EXE_lern-mcp"))
        .arg("--vault")
        .arg(dir.path())
        .args(["--http", "0.0.0.0:0"])
        .env_remove("LERN_MCP_TOKEN")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("Token"));
}

#[test]
fn foreign_host_and_origin_are_refused() {
    let dir = vault();
    let server = Server::start(
        dir.path(),
        &["--host", "host.docker.internal", "--token", "geheim"],
    );
    let auth = ("Authorization", "Bearer geheim");
    // DNS rebinding: a page on evil.example resolves to 127.0.0.1 and keeps its Host.
    let (status, _, _) = server.post("/mcp", &[("Host", "evil.example"), auth], &initialize());
    assert_eq!(status, 403);
    let (status, _, body) = server.post(
        "/mcp",
        &[("Host", "host.docker.internal:8765"), auth],
        &initialize(),
    );
    assert_eq!(status, 200, "{body}");
    // A web page in the browser sends its Origin along.
    let (status, _, _) = server.post(
        "/mcp",
        &[("Origin", "http://evil.example"), auth],
        &initialize(),
    );
    assert_eq!(status, 403);
    let (status, _, _) = server.post("/mcp", &[("Origin", "null"), auth], &initialize());
    assert_eq!(status, 403);
    let (status, _, body) = server.post(
        "/mcp",
        &[("Origin", "http://localhost:3000"), auth],
        &initialize(),
    );
    assert_eq!(status, 200, "{body}");
}

fn seite_mit_strich() -> Vec<u8> {
    let mut seite = image::GrayImage::from_pixel(300, 400, image::Luma([255]));
    for x in 40..200 {
        seite.put_pixel(x, 300, image::Luma([0]));
    }
    let mut out = std::io::Cursor::new(Vec::new());
    seite.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn formular(bild: &[u8]) -> Vec<u8> {
    let mut body = b"--grenze\r\nContent-Disposition: form-data; name=\"bild\"; filename=\"seite.png\"\r\nContent-Type: image/png\r\n\r\n".to_vec();
    body.extend_from_slice(bild);
    body.extend_from_slice(b"\r\n--grenze--\r\n");
    body
}

/// The upload page has a token of its own (`boox`), apart from the one of `/mcp` (`geheim`).
const MIT_SEITE: &[&str] = &["--token", "geheim", "--handschrift-token", "boox"];

#[test]
fn the_upload_page_has_its_own_token_and_is_off_without_it() {
    let dir = vault();
    let ohne = Server::start(dir.path(), &["--token", "geheim"]);
    let mcp = ("Authorization", "Bearer geheim");
    assert_eq!(ohne.anfrage("GET", "/handschrift", &[mcp], b"").0, 404);
    assert_eq!(
        ohne.anfrage("GET", "/handschrift?token=geheim", &[], b"").0,
        404
    );

    let server = Server::start(dir.path(), MIT_SEITE);
    let hole = |pfad: &str, kopf: &[(&str, &str)]| server.anfrage("GET", pfad, kopf, b"");
    // The token of `/mcp` opens no page, the one of the page no `/mcp`.
    assert_eq!(hole("/handschrift", &[mcp]).0, 401);
    assert_eq!(hole("/handschrift?token=geheim", &[]).0, 401);
    let (status, _, _) = server.post("/mcp", &[("Authorization", "Bearer boox")], &initialize());
    assert_eq!(status, 401);
    assert_eq!(server.post("/mcp", &[mcp], &initialize()).0, 200);

    // Two equal tokens: the server does not start.
    let out = Command::new(env!("CARGO_BIN_EXE_lern-mcp"))
        .arg("--vault")
        .arg(dir.path())
        .args([
            "--http",
            "127.0.0.1:0",
            "--token",
            "gleich",
            "--handschrift-token",
            "gleich",
        ])
        .env_remove("LERN_MCP_TOKEN")
        .env_remove("LERN_MCP_HANDSCHRIFT_TOKEN")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("LERN_MCP_HANDSCHRIFT_TOKEN"));
}

#[test]
fn the_upload_page_is_never_reachable_over_funnel() {
    let dir = vault();
    let server = Server::start(dir.path(), MIT_SEITE);
    let auth = ("Authorization", "Bearer boox");
    let hole = |pfad: &str, kopf: &[(&str, &str)]| server.anfrage("GET", pfad, kopf, b"");

    let (status, _, body) = hole("/handschrift", &[auth]);
    assert_eq!(status, 200, "{body}");
    assert!(
        body.contains("Bild senden") && body.contains("multipart/form-data"),
        "{body}"
    );
    assert!(!body.contains("<script"), "{body}");
    // A browser without JavaScript brings the token in the address.
    assert_eq!(hole("/handschrift?token=boox", &[]).0, 200);
    let (status, header, _) = hole("/handschrift", &[]);
    assert_eq!(status, 401);
    assert_eq!(kopf(&header, "www-authenticate"), Some("Bearer"));
    assert_eq!(hole("/handschrift?token=falsch", &[]).0, 401);

    // Over Funnel the page does not exist, with or without a token.
    for funnel in [
        vec![("Tailscale-Funnel-Request", "?1"), auth],
        vec![("Tailscale-Funnel-Request", "?1")],
        vec![("X-Forwarded-For", "203.0.113.7"), auth],
        vec![("X-Forwarded-For", "100.64.0.1, 203.0.113.7"), auth],
        vec![("X-Forwarded-For", "kaputt"), auth],
    ] {
        let (status, _, body) = hole("/handschrift?token=boox", &funnel);
        assert_eq!(status, 404, "{funnel:?}: {body}");
    }
    // Through `tailscale serve` from a device in the tailnet.
    let (status, _, _) = hole(
        "/handschrift",
        &[("X-Forwarded-For", "203.0.113.7, 100.101.102.103"), auth],
    );
    assert_eq!(status, 200);
    let (status, _, _) = hole(
        "/handschrift",
        &[("X-Forwarded-For", "fd7a:115c:a1e0::9"), auth],
    );
    assert_eq!(status, 200);
    // `/mcp` stays reachable over Funnel, as claude.ai needs it.
    let (status, _, _) = server.post(
        "/mcp",
        &[
            ("Tailscale-Funnel-Request", "?1"),
            ("Authorization", "Bearer geheim"),
        ],
        &initialize(),
    );
    assert_eq!(status, 200);
}

/// Reads an HTTP response even if the peer closes with RST after sending an early error (Windows).
fn lies_antwort_roh(s: &mut TcpStream) -> String {
    let mut roh = Vec::new();
    match s.read_to_end(&mut roh) {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset && !roh.is_empty() => {}
        Err(e) => panic!("Antwort lesen fehlgeschlagen: {e}"),
    }
    String::from_utf8(roh).unwrap()
}

#[test]
fn a_body_over_the_limit_is_refused_with_413() {
    let dir = vault();
    let server = Server::start(dir.path(), MIT_SEITE);
    // One byte over 20 MB plus the room for the form: refused immediately via Content-Length
    // without allocating or waiting for the body.
    let zu_gross_len = 20 * 1024 * 1024 + 64 * 1024 + 1;
    let mut s = TcpStream::connect(&server.adresse).unwrap();
    s.set_read_timeout(Some(TIMEOUT)).unwrap();
    let kopf = format!(
        "POST /handschrift?token=boox HTTP/1.1\r\nHost: {}\r\nContent-Type: multipart/form-data; boundary=grenze\r\nContent-Length: {zu_gross_len}\r\nConnection: close\r\n\r\n",
        server.adresse
    );
    s.write_all(kopf.as_bytes()).unwrap();
    let antwort = lies_antwort_roh(&mut s);
    assert!(antwort.starts_with("HTTP/1.1 413 "), "{antwort}");
    assert!(antwort.contains("größer als 20 MB"), "{antwort}");
    let eingang = dir.path().join(".lern/handschrift-eingang");
    assert!(!eingang.exists() || std::fs::read_dir(&eingang).unwrap().count() == 0);
}

#[test]
fn an_uploaded_page_comes_back_as_an_image_from_the_tool() {
    let dir = vault();
    let server = Server::start(dir.path(), MIT_SEITE);
    let typ = ("Content-Type", "multipart/form-data; boundary=grenze");
    let (status, _, body) = server.anfrage(
        "POST",
        "/handschrift?token=boox",
        &[typ],
        &formular(&seite_mit_strich()),
    );
    assert_eq!(status, 200, "{body}");
    assert!(body.contains("Angekommen"), "{body}");
    let (status, _, body) = server.anfrage(
        "POST",
        "/handschrift?token=boox",
        &[typ],
        &formular(b"GIF89a kein Bild"),
    );
    assert_eq!(status, 400);
    assert!(body.contains("Nicht angekommen"), "{body}");
    let eingang = dir.path().join(".lern/handschrift-eingang");
    assert_eq!(std::fs::read_dir(&eingang).unwrap().count(), 1);

    let auth = ("Authorization", "Bearer geheim");
    let (_, header, _) = server.post("/mcp", &[auth], &initialize());
    let sitzung = kopf(&header, "mcp-session-id").unwrap().to_string();
    let mit = [
        auth,
        ("Mcp-Session-Id", sitzung.as_str()),
        ("MCP-Protocol-Version", "2025-06-18"),
    ];
    server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
    );
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": {"name": "handschrift", "arguments": {}}}),
    );
    let inhalt = &nachricht(&body, 2)["result"]["content"];
    let zeile = inhalt[0]["text"].as_str().unwrap();
    assert!(
        zeile.starts_with("ganze Seite, Bildschirmfoto von "),
        "{zeile}"
    );
    assert_eq!(inhalt[1]["type"], "image");
    assert_eq!(inhalt[1]["mimeType"], "image/png");
    use base64::Engine as _;
    let png = base64::engine::general_purpose::STANDARD
        .decode(inhalt[1]["data"].as_str().unwrap())
        .unwrap();
    let bild = image::load_from_memory(&png).unwrap();
    // The stroke and its margin, not the empty page.
    assert_eq!((bild.width(), bild.height()), (240, 81));
}

#[test]
fn mcp_body_over_4mb_is_refused_with_413_and_handschrift_rejects_bad_multipart() {
    let dir = vault();
    let server = Server::start(dir.path(), MIT_SEITE);

    // 1a. /mcp refuses oversized Content-Length immediately without waiting for or allocating 4 MiB.
    let mut s = TcpStream::connect(&server.adresse).unwrap();
    s.set_read_timeout(Some(TIMEOUT)).unwrap();
    let kopf = format!(
        "POST /mcp HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer geheim\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        server.adresse,
        4 * 1024 * 1024 + 1
    );
    s.write_all(kopf.as_bytes()).unwrap();
    let antwort = lies_antwort_roh(&mut s);
    assert!(antwort.starts_with("HTTP/1.1 413 "), "{antwort}");
    let (_, rumpf) = antwort.split_once("\r\n\r\n").unwrap();
    let fehler: Value = serde_json::from_str(rumpf).unwrap();
    assert_eq!(fehler["error"]["code"], -32600, "{fehler}");

    // 1b. /mcp enforces the 4 MiB streaming cap on chunked bodies (no Content-Length header).
    let mut s = TcpStream::connect(&server.adresse).unwrap();
    s.set_read_timeout(Some(TIMEOUT)).unwrap();
    let kopf = format!(
        "POST /mcp HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer geheim\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
        server.adresse
    );
    s.write_all(kopf.as_bytes()).unwrap();
    let stueck_kopf = format!("{:x}\r\n", 64 * 1024);
    let stueck_daten = vec![b' '; 64 * 1024];
    for _ in 0..66 {
        if s.write_all(stueck_kopf.as_bytes()).is_err()
            || s.write_all(&stueck_daten).is_err()
            || s.write_all(b"\r\n").is_err()
        {
            break;
        }
    }
    let _ = s.write_all(b"0\r\n\r\n");
    let antwort = lies_antwort_roh(&mut s);
    assert!(antwort.starts_with("HTTP/1.1 413 "), "{antwort}");

    // 2. /handschrift rejects wrong Content-Type (not multipart/form-data).
    let (status, _, antwort) = server.anfrage(
        "POST",
        "/handschrift?token=boox",
        &[("Content-Type", "application/json")],
        br#"{"bild":"x"}"#,
    );
    assert_eq!(status, 400, "{antwort}");

    // 3. /handschrift rejects multipart body without a file part.
    let ohne_bild =
        b"--grenze\r\nContent-Disposition: form-data; name=\"notiz\"\r\n\r\nhallo\r\n--grenze--\r\n";
    let (status, _, antwort) = server.anfrage(
        "POST",
        "/handschrift?token=boox",
        &[("Content-Type", "multipart/form-data; boundary=grenze")],
        ohne_bild,
    );
    assert_eq!(status, 400, "{antwort}");
}

#[test]
fn jsonrpc_error_codes_over_http() {
    let dir = vault();
    let server = Server::start(dir.path(), &[]);
    let json_kopf = [
        ("Content-Type", "application/json"),
        ("Accept", "application/json, text/event-stream"),
    ];

    // -32700 Parse error for broken JSON
    let (status, _, body) = server.anfrage("POST", "/mcp", &json_kopf, b"{kaputt");
    assert_eq!(status, 400, "{body}");
    let v: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["error"]["code"], -32700, "{v}");
    assert_eq!(v["id"], Value::Null, "{v}");

    // -32600 Invalid Request for invalid JSON-RPC envelope
    let (status, _, body) = server.anfrage("POST", "/mcp", &json_kopf, br#"{"foo":"bar"}"#);
    assert_eq!(status, 400, "{body}");
    let v: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["error"]["code"], -32600, "{v}");

    let (status, _, body) = server.anfrage(
        "POST",
        "/mcp",
        &json_kopf,
        br#"{"jsonrpc":"1.0","id":7,"method":"ping"}"#,
    );
    assert_eq!(status, 400, "{body}");
    let v: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["error"]["code"], -32600, "{v}");
    assert_eq!(v["id"], 7, "{v}");

    // Establish a valid session for method/param checks
    let (status, header, _) = server.post("/mcp", &[], &initialize());
    assert_eq!(status, 200);
    let sitzung = kopf(&header, "mcp-session-id").unwrap().to_string();
    let mit = [
        ("Mcp-Session-Id", sitzung.as_str()),
        ("MCP-Protocol-Version", "2025-06-18"),
    ];
    assert_eq!(
        server
            .post(
                "/mcp",
                &mit,
                &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            )
            .0,
        202
    );

    // -32601 Method not found
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 10, "method": "unbekannt/methode", "params": {}}),
    );
    let antwort = nachricht(&body, 10);
    assert_eq!(antwort["error"]["code"], -32601, "{antwort}");

    // -32602 Invalid params: tools/call missing required `name`
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 11, "method": "tools/call", "params": {}}),
    );
    let antwort = nachricht(&body, 11);
    assert_eq!(antwort["error"]["code"], -32602, "{antwort}");

    // -32602 Invalid params: prompts/get missing required `name`
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 12, "method": "prompts/get", "params": {}}),
    );
    let antwort = nachricht(&body, 12);
    assert_eq!(antwort["error"]["code"], -32602, "{antwort}");

    // -32602 Invalid params: unknown tool name
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 13, "method": "tools/call",
                "params": {"name": "gibts_nicht", "arguments": {}}}),
    );
    let antwort = nachricht(&body, 13);
    assert_eq!(antwort["error"]["code"], -32602, "{antwort}");

    // Missing required tool argument returns an MCP tool error (`isError: true`), not a crash.
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 15, "method": "tools/call",
                "params": {"name": "suche", "arguments": {}}}),
    );
    let antwort = nachricht(&body, 15);
    assert_eq!(antwort["result"]["isError"], true, "{antwort}");

    // Server still responds normally afterwards
    let (_, _, body) = server.post(
        "/mcp",
        &mit,
        &json!({"jsonrpc": "2.0", "id": 14, "method": "ping", "params": {}}),
    );
    let antwort = nachricht(&body, 14);
    assert!(antwort.get("error").is_none(), "{antwort}");
}

#[test]
fn slow_body_times_out_and_client_abort_is_clean() {
    let dir = vault();
    let server = Server::start_mit(dir.path(), &[], &[("LERN_MCP_BODY_FRIST_MS", "200")]);

    // 1. Client sends valid headers with Content-Length but stalls before sending the body.
    let mut s = TcpStream::connect(&server.adresse).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let kopf = format!(
        "POST /mcp HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: 100\r\nConnection: close\r\n\r\n",
        server.adresse
    );
    let start = std::time::Instant::now();
    s.write_all(kopf.as_bytes()).unwrap();
    let antwort = lies_antwort_roh(&mut s);
    assert!(antwort.starts_with("HTTP/1.1 408 "), "{antwort}");
    assert!(start.elapsed() < Duration::from_secs(5));

    // 2. Client disconnects abruptly mid-body without sending the remaining bytes.
    for _ in 0..4 {
        let mut s = TcpStream::connect(&server.adresse).unwrap();
        let teil = format!(
            "POST /mcp HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: 500\r\nConnection: close\r\n\r\n{{\"jsonrpc\":",
            server.adresse
        );
        let _ = s.write_all(teil.as_bytes());
        drop(s);
    }

    // 3. Server stays healthy and serves normal requests without leaked slots or panics.
    let (status, _, body) = server.post("/mcp", &[], &initialize());
    assert_eq!(status, 200, "{body}");
    assert_eq!(
        nachricht(&body, 1)["result"]["serverInfo"]["name"],
        "lern-mcp"
    );
}
