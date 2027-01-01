//! Zero-copy HTTP wiretap and honesty boundary marker for the Live Glasbox Inspector (0.8.90, GB-01).
//!
//! Request bodies are serialized exactly once into `bytes::Bytes`, then cloned (O(1) refcount bump,
//! same backing buffer) for `reqwest` and the optional wiretap sink. When no wiretap is attached,
//! response chunks are not buffered.

use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::Value;

static NAECHSTE_LAUF_ID: AtomicU64 = AtomicU64::new(1);

tokio::task_local! {
    static AKTUELLE_LAUF_ID: u64;
}

/// Returns a process-unique, monotonically increasing run ID (>= 1) to correlate
/// wire captures with their owning turn's assembler report.
pub fn naechste_lauf_id() -> u64 {
    NAECHSTE_LAUF_ID.fetch_add(1, Ordering::Relaxed)
}

/// Runs `fut` inside a task-local scope tagged with `lauf_id` so every HTTP wiretap
/// fired on this task automatically records `lauf_id: Some(lauf_id)`.
pub async fn mit_lauf_id<F, T>(lauf_id: u64, fut: F) -> T
where
    F: Future<Output = T>,
{
    AKTUELLE_LAUF_ID.scope(lauf_id, fut).await
}

/// Returns the active task-local run ID, or `None` outside a `mit_lauf_id` scope.
pub fn aktuelle_lauf_id() -> Option<u64> {
    AKTUELLE_LAUF_ID.try_with(|id| *id).ok()
}

/// Safety cap for buffered response wire bytes per call so runaway streams cannot OOM RAM.
pub const MAX_WIRETAP_ANTWORT_BYTES: usize = 4 * 1024 * 1024;

/// Marks honestly where the captured bytes were observed on the boundary to the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WahrheitsGrenze {
    /// Exact serialized HTTP request/response bytes passed zero-copy to `reqwest` and the inspector.
    HttpWireBytes,
    /// Subprocess boundary (`stdin`, CLI flags, `stdout` JSONL, `usage`) of a local CLI engine;
    /// the inner HTTP transport inside the child process is not directly observed.
    CliSubprocessStdio,
}

/// One HTTP wire observation captured on the `HttpWireBytes` boundary.
/// API keys live exclusively in sensitive HTTP headers and are never included here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpWireAufnahme {
    pub wahrheits_grenze: WahrheitsGrenze,
    pub anbieter: &'static str,
    pub modell: String,
    pub endpunkt: String,
    pub request_body: Bytes,
    pub response_status: Option<u16>,
    pub response_body: Option<Bytes>,
    pub response_gekappt: bool,
    pub dauer_ms: u64,
    pub erstes_wort_ms: Option<u64>,
    pub fehler: Option<String>,
    pub lauf_id: Option<u64>,
}

/// Non-failing observer invoked with the zero-copy HTTP wire capture of a provider call.
pub type Wiretap = Arc<dyn Fn(HttpWireAufnahme) + Send + Sync>;

/// Serializes a JSON request body exactly once into a refcounted `Bytes` buffer so `reqwest`
/// and the inspector share the same backing allocation zero-copy.
pub fn serialisiere_einmal(body: &Value) -> Bytes {
    match serde_json::to_vec(body) {
        Ok(vec) => Bytes::from(vec),
        Err(_) => Bytes::from(body.to_string().into_bytes()),
    }
}

/// Keeps `scheme://host[:port]/path` and strips userinfo, query parameters, and fragments so
/// URL credentials or query tokens can never leak into endpoint metadata.
pub fn bereinige_endpunkt(url: &str) -> String {
    let Ok(mut parsed) = reqwest::Url::parse(url) else {
        return "<ungueltige_url>".to_string();
    };
    let _ = parsed.set_username("");
    let _ = parsed.set_password(None);
    parsed.set_query(None);
    parsed.set_fragment(None);
    parsed.into()
}

/// Bounded accumulator for streamed HTTP response chunks; allocated only when a wiretap is active.
pub(crate) struct AntwortSammler {
    buf: Vec<u8>,
    max_bytes: usize,
    gekappt: bool,
}

impl AntwortSammler {
    pub(crate) fn neu() -> Self {
        Self::mit_limit(MAX_WIRETAP_ANTWORT_BYTES)
    }

    pub(crate) fn mit_limit(max_bytes: usize) -> Self {
        Self {
            buf: Vec::new(),
            max_bytes,
            gekappt: false,
        }
    }

    pub(crate) fn push(&mut self, chunk: &[u8]) {
        if self.gekappt {
            return;
        }
        let rest = self.max_bytes.saturating_sub(self.buf.len());
        if chunk.len() <= rest {
            self.buf.extend_from_slice(chunk);
        } else {
            self.buf.extend_from_slice(&chunk[..rest]);
            self.gekappt = true;
        }
    }

    fn enthaelt(&self, text: &str) -> bool {
        self.buf.windows(text.len()).any(|w| w == text.as_bytes())
    }

    pub(crate) fn fertig(self) -> (Option<Bytes>, bool) {
        let body = (!self.buf.is_empty()).then(|| Bytes::from(self.buf));
        (body, self.gekappt)
    }
}

/// Emits one `HttpWireAufnahme` using strictly monotonic `Instant` duration.
#[allow(clippy::too_many_arguments)]
pub(crate) fn melde_http_wire(
    wiretap: Option<&Wiretap>,
    anbieter: &'static str,
    modell: &str,
    url: &str,
    request_body: Bytes,
    response_status: Option<u16>,
    antwort: Option<AntwortSammler>,
    start: Instant,
    erstes_wort_ms: Option<u64>,
    fehler: Option<String>,
) {
    let Some(tap) = wiretap else {
        return;
    };
    let (response_body, response_gekappt) =
        antwort.map(AntwortSammler::fertig).unwrap_or((None, false));
    let dauer_ms = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
    tap(HttpWireAufnahme {
        wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
        anbieter,
        modell: modell.to_string(),
        endpunkt: bereinige_endpunkt(url),
        request_body,
        response_status,
        response_body,
        response_gekappt,
        dauer_ms,
        erstes_wort_ms,
        fehler,
        lauf_id: aktuelle_lauf_id(),
    });
}

/// Tracks one HTTP call for an optional `Wiretap` so all providers share identical
/// status, error, and non-200 response-body reporting.
pub(crate) struct WiretapLauf<'a> {
    wiretap: Option<&'a Wiretap>,
    anbieter: &'static str,
    modell: &'a str,
    url: &'a str,
    request_body: Bytes,
    start: Instant,
    erstes_wort_ms: Option<u64>,
    /// Key of the call; an answer that quotes it is left out of the capture.
    geheim: &'a str,
}

impl<'a> WiretapLauf<'a> {
    pub(crate) fn start(
        wiretap: Option<&'a Wiretap>,
        anbieter: &'static str,
        modell: &'a str,
        url: &'a str,
        request_body: Bytes,
    ) -> Self {
        Self {
            wiretap,
            anbieter,
            modell,
            url,
            request_body,
            start: Instant::now(),
            erstes_wort_ms: None,
            geheim: "",
        }
    }

    /// For servers that may quote the key and whose keys have no known form to redact by.
    pub(crate) fn mit_geheimnis(mut self, key: &'a str) -> Self {
        self.geheim = key;
        self
    }

    pub(crate) fn elapsed(&self) -> std::time::Duration {
        self.start.elapsed()
    }

    /// Records Time-to-First-Token once on the first non-empty streamed text delta.
    pub(crate) fn merke_erstes_wort(&mut self) {
        if self.erstes_wort_ms.is_none() {
            let ms = u64::try_from(self.start.elapsed().as_millis()).unwrap_or(u64::MAX);
            self.erstes_wort_ms = Some(ms);
        }
    }

    pub(crate) fn antwort_sammler(&self) -> Option<AntwortSammler> {
        self.wiretap.map(|_| AntwortSammler::neu())
    }

    pub(crate) async fn pruefe_antwort(
        self,
        antwort: reqwest::Response,
    ) -> Result<(reqwest::Response, u16, Self), crate::HttpFehler> {
        let status = antwort.status().as_u16();
        match crate::nur_ok_mit_wire(antwort, self.wiretap.is_some()).await {
            Ok(a) => Ok((a, status, self)),
            Err(fehler) => {
                let (e, wire_body) = *fehler;
                self.abschliessen(Some(status), wire_body, Some(e.to_string()));
                Err(e)
            }
        }
    }

    pub(crate) fn abschliessen(
        self,
        response_status: Option<u16>,
        antwort: Option<AntwortSammler>,
        fehler: Option<String>,
    ) {
        let (antwort, fehler) = if self.geheim.is_empty() {
            (antwort, fehler)
        } else {
            (
                antwort.filter(|a| !a.enthaelt(self.geheim)),
                fehler.map(|f| f.replace(self.geheim, "[Schlüssel ausgeblendet]")),
            )
        };
        melde_http_wire(
            self.wiretap,
            self.anbieter,
            self.modell,
            self.url,
            self.request_body,
            response_status,
            antwort,
            self.start,
            self.erstes_wort_ms,
            fehler,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        anbieter::Anbieter, Anfrage, Client, Gemini, GeminiKonfig, Konfig, OpenAi, OpenAiKonfig,
        Transport,
    };
    use lern_core::dialog::{Bitte, Nachricht, Wahl};
    use serde_json::json;
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn lese_http_body(socket: &mut tokio::net::TcpStream) -> Vec<u8> {
        let mut buf = Vec::new();
        let mut tmp = [0u8; 4096];
        let mut header_ende = None;
        let mut content_len = 0usize;
        loop {
            let n = socket.read(&mut tmp).await.unwrap();
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&tmp[..n]);
            if header_ende.is_none() {
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_ende = Some(pos + 4);
                    let head = String::from_utf8_lossy(&buf[..pos]);
                    for line in head.lines() {
                        if let Some((k, v)) = line.split_once(':') {
                            if k.eq_ignore_ascii_case("content-length") {
                                content_len = v.trim().parse().unwrap_or(0);
                            }
                        }
                    }
                }
            }
            if let Some(start) = header_ende {
                if buf.len() >= start + content_len {
                    return buf[start..start + content_len].to_vec();
                }
            }
        }
        Vec::new()
    }

    #[test]
    fn serialisiere_einmal_teilt_backing_buffer_zero_copy() {
        let body = json!({"model": "claude-haiku-5-5", "messages": [{"role": "user", "content": "E = mc^2"}]});
        let a = serialisiere_einmal(&body);
        let b = a.clone();
        assert_eq!(a.as_ptr(), b.as_ptr());
        assert_eq!(a.len(), b.len());
        assert_eq!(a, b);
    }

    #[test]
    fn bereinige_endpunkt_entfernt_userinfo_und_query() {
        assert_eq!(
            bereinige_endpunkt(
                "https://user:secret@api.example.com:8443/v1/messages?key=AIza123#frag"
            ),
            "https://api.example.com:8443/v1/messages"
        );
        assert_eq!(bereinige_endpunkt("not a url"), "<ungueltige_url>");
    }

    #[test]
    fn antwort_sammler_kappt_exakt_am_limit() {
        let mut s = AntwortSammler::mit_limit(5);
        s.push(b"abc");
        s.push(b"defgh");
        s.push(b"xyz");
        let (bytes, gekappt) = s.fertig();
        assert!(gekappt);
        assert_eq!(bytes.as_deref(), Some(&b"abcde"[..]));
    }

    #[test]
    fn wahrheits_grenze_serialisiert_ehrlich() {
        assert_eq!(
            serde_json::to_string(&WahrheitsGrenze::HttpWireBytes).unwrap(),
            "\"http_wire_bytes\""
        );
        assert_eq!(
            serde_json::to_string(&WahrheitsGrenze::CliSubprocessStdio).unwrap(),
            "\"cli_subprocess_stdio\""
        );
    }

    #[tokio::test]
    async fn anthropic_client_wiretap_erhaelt_exakte_request_bytes_vom_draht() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let sse = concat!(
            "event: message_start\n",
            "data: {\"type\":\"message_start\",\"message\":{\"model\":\"claude-test\",\"usage\":{\"input_tokens\":3,\"output_tokens\":0}}}\n\n",
            "event: content_block_start\n",
            "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n",
            "event: content_block_delta\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hallo\"}}\n\n",
            "event: content_block_stop\n",
            "data: {\"type\":\"content_block_stop\",\"index\":0}\n\n",
            "event: message_delta\n",
            "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":2}}\n\n",
            "event: message_stop\n",
            "data: {\"type\":\"message_stop\"}\n\n"
        );
        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let raw_body = lese_http_body(&mut sock).await;
            let resp = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                sse.len(),
                sse
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
            raw_body
        });

        let gesehen: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&gesehen);
        let client = Client::neu(
            "sk-ant-test-key",
            Konfig {
                basis_url: format!("http://{addr}"),
                modell: "claude-test".into(),
                max_tokens: 64,
                aufwand: "low".into(),
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)));

        let anfrage = Anfrage {
            system: "System".into(),
            messages: vec![json!({"role": "user", "content": "Was ist F = m*a?"})],
            tools: None,
            tool_choice: None,
        };
        let mut out = String::new();
        let antwort = client
            .sende(&anfrage, &mut |t| out.push_str(t))
            .await
            .unwrap();
        assert_eq!(antwort.text, "Hallo");

        let server_bytes = server.await.unwrap();
        let aufnahmen = gesehen.lock().unwrap();
        assert_eq!(aufnahmen.len(), 1);
        let a = &aufnahmen[0];
        assert_eq!(a.wahrheits_grenze, WahrheitsGrenze::HttpWireBytes);
        assert_eq!(a.anbieter, "anthropic");
        assert_eq!(a.response_status, Some(200));
        assert_eq!(a.fehler, None);
        assert_eq!(a.request_body.as_ref(), server_bytes.as_slice());
        assert_eq!(a.response_body.as_deref(), Some(sse.as_bytes()));
        assert!(a.erstes_wort_ms.is_some());
        assert!(a.erstes_wort_ms.unwrap() <= a.dauer_ms);
    }

    #[tokio::test]
    async fn openai_und_gemini_wiretap_liefern_http_wire_bytes_auch_bei_fehler() {
        // OpenAI 500 error still reports exact wire request bytes and status without breaking error propagation.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let raw_body = lese_http_body(&mut sock).await;
            let resp = "HTTP/1.1 500 Internal Server Error\r\ncontent-length: 5\r\nconnection: close\r\n\r\nboom!";
            sock.write_all(resp.as_bytes()).await.unwrap();
            raw_body
        });

        let gesehen: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&gesehen);
        let openai = OpenAi::neu(
            "sk-openai-test",
            OpenAiKonfig {
                basis_url: format!("http://{addr}"),
                modell: "gpt-test".into(),
                max_tokens: 64,
                abo: false,
                chat: false,
                aufwand: None,
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)));

        let bitte = Bitte {
            system: "Sys".into(),
            nachrichten: vec![Nachricht::nutzer("Hallo")],
            werkzeuge: Vec::new(),
            wahl: Wahl::Auto,
        };
        let err = openai.sende_bitte(&bitte, &mut |_| {}).await.unwrap_err();
        assert_eq!(err, crate::HttpFehler::Server { status: 500 });

        let server_bytes = server.await.unwrap();
        {
            let aufnahmen = gesehen.lock().unwrap();
            assert_eq!(aufnahmen.len(), 1);
            assert_eq!(
                aufnahmen[0].wahrheits_grenze,
                WahrheitsGrenze::HttpWireBytes
            );
            assert_eq!(aufnahmen[0].anbieter, "openai");
            assert_eq!(aufnahmen[0].response_status, Some(500));
            assert!(aufnahmen[0].fehler.is_some());
            assert_eq!(aufnahmen[0].erstes_wort_ms, None);
            assert_eq!(aufnahmen[0].request_body.as_ref(), server_bytes.as_slice());
            assert_eq!(aufnahmen[0].response_body.as_deref(), Some(&b"boom!"[..]));
            assert!(!aufnahmen[0].response_gekappt);
        }

        // Gemini 200 SSE reports exact wire request bytes and cleaned endpoint (without ?alt=sse query).
        let g_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let g_addr = g_listener.local_addr().unwrap();
        let g_sse = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Ok\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":2,\"candidatesTokenCount\":1}}\n\n";
        let g_server = tokio::spawn(async move {
            let (mut sock, _) = g_listener.accept().await.unwrap();
            let raw_body = lese_http_body(&mut sock).await;
            let resp = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                g_sse.len(),
                g_sse
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
            raw_body
        });

        let g_seen: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let g_sink = Arc::clone(&g_seen);
        let gemini = Gemini::neu(
            "AIzaTestKey",
            GeminiKonfig {
                basis_url: format!("http://{g_addr}"),
                modell: "gemini-test".into(),
                max_tokens: 64,
                aufwand: None,
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| g_sink.lock().unwrap().push(a)));

        let zug = gemini.sende_bitte(&bitte, &mut |_| {}).await.unwrap();
        assert_eq!(zug.text, "Ok");
        let g_server_bytes = g_server.await.unwrap();
        let g_list = g_seen.lock().unwrap();
        assert_eq!(g_list.len(), 1);
        assert_eq!(g_list[0].wahrheits_grenze, WahrheitsGrenze::HttpWireBytes);
        assert_eq!(g_list[0].anbieter, "gemini");
        assert_eq!(g_list[0].response_status, Some(200));
        assert!(g_list[0].erstes_wort_ms.is_some());
        assert!(g_list[0].erstes_wort_ms.unwrap() <= g_list[0].dauer_ms);
        assert_eq!(g_list[0].request_body.as_ref(), g_server_bytes.as_slice());
        assert!(!g_list[0].endpunkt.contains('?'));
    }

    #[tokio::test]
    async fn nicht_200_wiretap_erhaelt_fehler_body_aber_filtert_auth_fehler() {
        async fn einmal_antwort(
            status_line: &'static str,
            body: &'static str,
        ) -> std::net::SocketAddr {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move {
                let (mut sock, _) = listener.accept().await.unwrap();
                let _ = lese_http_body(&mut sock).await;
                let resp = format!(
                    "HTTP/1.1 {status_line}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                sock.write_all(resp.as_bytes()).await.unwrap();
            });
            addr
        }

        // 1. Anthropic 400 preserves exact wire error JSON body.
        let body_400 = r#"{"error":{"type":"invalid_request_error","message":"bad schema"}}"#;
        let addr_400 = einmal_antwort("400 Bad Request", body_400).await;
        let gesehen_ant: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&gesehen_ant);
        let client = Client::neu(
            "sk-ant-test",
            Konfig {
                basis_url: format!("http://{addr_400}"),
                modell: "claude-test".into(),
                max_tokens: 64,
                aufwand: "low".into(),
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)));
        let anfrage = Anfrage {
            system: "Sys".into(),
            messages: vec![json!({"role": "user", "content": "Hi"})],
            tools: None,
            tool_choice: None,
        };
        let err = client.sende(&anfrage, &mut |_| {}).await.unwrap_err();
        assert!(matches!(
            err,
            crate::HttpFehler::Anfrage { status: 400, .. }
        ));
        {
            let list = gesehen_ant.lock().unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].response_status, Some(400));
            assert_eq!(list[0].response_body.as_deref(), Some(body_400.as_bytes()));
            assert!(!list[0].response_gekappt);
        }

        // 2. OpenAI 401 intentionally omits raw response body (may echo a key fragment).
        let body_401 = r#"{"error":{"message":"Incorrect API key provided: sk-proj-SECRET"}}"#;
        let addr_401 = einmal_antwort("401 Unauthorized", body_401).await;
        let gesehen_oai: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&gesehen_oai);
        let openai = OpenAi::neu(
            "sk-proj-SECRET",
            OpenAiKonfig {
                basis_url: format!("http://{addr_401}"),
                modell: "gpt-test".into(),
                max_tokens: 64,
                abo: false,
                chat: false,
                aufwand: None,
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)));
        let bitte = Bitte {
            system: "Sys".into(),
            nachrichten: vec![Nachricht::nutzer("Hi")],
            werkzeuge: Vec::new(),
            wahl: Wahl::Auto,
        };
        let err = openai.sende_bitte(&bitte, &mut |_| {}).await.unwrap_err();
        assert_eq!(err, crate::HttpFehler::Unberechtigt);
        {
            let list = gesehen_oai.lock().unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].response_status, Some(401));
            assert_eq!(list[0].response_body, None);
        }

        // 3. Gemini 400 with API_KEY_INVALID also maps to Unberechtigt and omits raw body.
        let body_key = r#"{"error":{"code":400,"message":"API key not valid","details":[{"reason":"API_KEY_INVALID"}]}}"#;
        let addr_key = einmal_antwort("400 Bad Request", body_key).await;
        let gesehen_gem_key: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&gesehen_gem_key);
        let gemini_key = Gemini::neu(
            "AIzaBadKey",
            GeminiKonfig {
                basis_url: format!("http://{addr_key}"),
                modell: "gemini-test".into(),
                max_tokens: 64,
                aufwand: None,
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)));
        let err = gemini_key
            .sende_bitte(&bitte, &mut |_| {})
            .await
            .unwrap_err();
        assert_eq!(err, crate::HttpFehler::Unberechtigt);
        {
            let list = gesehen_gem_key.lock().unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].response_status, Some(400));
            assert_eq!(list[0].response_body, None);
        }

        // 4. Gemini 400 non-auth error preserves exact wire response body.
        let body_gem_400 = r#"{"error":{"code":400,"message":"Invalid argument"}}"#;
        let addr_gem_400 = einmal_antwort("400 Bad Request", body_gem_400).await;
        let gesehen_gem_400: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&gesehen_gem_400);
        let gemini_400 = Gemini::neu(
            "AIzaTestKey",
            GeminiKonfig {
                basis_url: format!("http://{addr_gem_400}"),
                modell: "gemini-test".into(),
                max_tokens: 64,
                aufwand: None,
            },
        )
        .unwrap()
        .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)));
        let err = gemini_400
            .sende_bitte(&bitte, &mut |_| {})
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            crate::HttpFehler::Anfrage { status: 400, .. }
        ));
        {
            let list = gesehen_gem_400.lock().unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].response_status, Some(400));
            assert_eq!(
                list[0].response_body.as_deref(),
                Some(body_gem_400.as_bytes())
            );
            assert_eq!(list[0].lauf_id, None);
        }
    }

    #[tokio::test]
    async fn mit_lauf_id_trennt_parallele_http_aufnahmen() {
        assert_eq!(aktuelle_lauf_id(), None);
        let id_a = naechste_lauf_id();
        let id_b = naechste_lauf_id();
        assert!(id_a >= 1 && id_b > id_a);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let sse = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Ok\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":2,\"candidatesTokenCount\":1}}\n\n";
        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut sock, _) = listener.accept().await.unwrap();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                    sse.len(),
                    sse
                );
                tokio::spawn(async move {
                    let _ = lese_http_body(&mut sock).await;
                    sock.write_all(resp.as_bytes()).await.unwrap();
                });
            }
        });

        let gesehen: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::new(Mutex::new(Vec::new()));
        let baue_client = |sink: Arc<Mutex<Vec<HttpWireAufnahme>>>| {
            Gemini::neu(
                "AIzaTestKey",
                GeminiKonfig {
                    basis_url: format!("http://{addr}"),
                    modell: "gemini-test".into(),
                    max_tokens: 64,
                    aufwand: None,
                },
            )
            .unwrap()
            .mit_wiretap(Arc::new(move |a| sink.lock().unwrap().push(a)))
        };

        let client_a = baue_client(Arc::clone(&gesehen));
        let client_b = baue_client(Arc::clone(&gesehen));
        let bitte_a = Bitte {
            system: "Sys".into(),
            nachrichten: vec![Nachricht::nutzer("Lauf-A")],
            werkzeuge: Vec::new(),
            wahl: Wahl::Auto,
        };
        let bitte_b = Bitte {
            system: "Sys".into(),
            nachrichten: vec![Nachricht::nutzer("Lauf-B")],
            werkzeuge: Vec::new(),
            wahl: Wahl::Auto,
        };

        let (res_a, res_b) = tokio::join!(
            mit_lauf_id(id_a, async {
                assert_eq!(aktuelle_lauf_id(), Some(id_a));
                client_a.sende_bitte(&bitte_a, &mut |_| {}).await
            }),
            mit_lauf_id(id_b, async {
                assert_eq!(aktuelle_lauf_id(), Some(id_b));
                client_b.sende_bitte(&bitte_b, &mut |_| {}).await
            }),
        );
        res_a.unwrap();
        res_b.unwrap();
        server.await.unwrap();
        assert_eq!(aktuelle_lauf_id(), None);

        let aufnahmen = gesehen.lock().unwrap();
        assert_eq!(aufnahmen.len(), 2);
        let a = aufnahmen
            .iter()
            .find(|x| {
                std::str::from_utf8(&x.request_body)
                    .unwrap()
                    .contains("Lauf-A")
            })
            .unwrap();
        let b = aufnahmen
            .iter()
            .find(|x| {
                std::str::from_utf8(&x.request_body)
                    .unwrap()
                    .contains("Lauf-B")
            })
            .unwrap();
        assert_eq!(a.lauf_id, Some(id_a));
        assert_eq!(b.lauf_id, Some(id_b));
    }
}
