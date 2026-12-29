//! Tests against a local stand-in for the Messages API: no network, no key.

use std::time::Duration;

use lern_core::ki::{self, OhneLektion};
use lern_core::Vault;
use lern_ki_http::{
    tutor_zug, Anfrage, Austausch, Client, HttpFehler, Konfig, StopGrund, Transport, TutorFehler,
};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio::time::timeout;

use crate::geschlossener_port;

const KEY: &str = "sk-test-geheim";
const FEHLER_400: &str = r#"{"error":{"type":"x","message":"temperature weg"}}"#;
pub(crate) const SERVER_TIMEOUT: Duration = Duration::from_secs(5);

/// Serves the given raw responses, one per connection, and returns the raw
/// requests it received.
pub(crate) async fn server(antworten: Vec<String>) -> (String, JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move {
        let mut anfragen = Vec::new();
        for antwort in antworten {
            let (mut sock, _) = timeout(SERVER_TIMEOUT, listener.accept())
                .await
                .expect("test server timed out waiting for connection")
                .unwrap();
            let mut buf = Vec::new();
            let mut stueck = [0u8; 4096];
            loop {
                let n = timeout(SERVER_TIMEOUT, sock.read(&mut stueck))
                    .await
                    .expect("test server timed out reading request")
                    .unwrap();
                buf.extend_from_slice(&stueck[..n]);
                let text = String::from_utf8_lossy(&buf).to_string();
                if let Some(kopf_ende) = text.find("\r\n\r\n") {
                    let laenge = text[..kopf_ende]
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap_or(0);
                    if buf.len() >= kopf_ende + 4 + laenge {
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            anfragen.push(String::from_utf8_lossy(&buf).to_string());
            timeout(SERVER_TIMEOUT, sock.write_all(antwort.as_bytes()))
                .await
                .expect("test server timed out writing response")
                .unwrap();
            sock.shutdown().await.ok();
        }
        anfragen
    });
    (url, handle)
}

fn sse(ereignisse: &[Value]) -> String {
    let mut body = String::new();
    for e in ereignisse {
        body.push_str(&format!(
            "event: {}\ndata: {}\n\n",
            e["type"].as_str().unwrap(),
            e
        ));
    }
    format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n{body}")
}

fn start(ein: u64) -> Value {
    json!({"type": "message_start", "message": {"id": "msg_1", "model": "claude-haiku-5-5", "role": "assistant",
        "usage": {"input_tokens": ein, "output_tokens": 1, "cache_read_input_tokens": 10, "cache_creation_input_tokens": 0}}})
}

fn text_stream(teile: &[&str], stop: &str) -> String {
    let mut e = vec![
        start(100),
        json!({"type": "ping"}),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
    ];
    for t in teile {
        e.push(json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": t}}));
    }
    e.push(json!({"type": "content_block_stop", "index": 0}));
    e.push(json!({"type": "message_delta", "delta": {"stop_reason": stop}, "usage": {"output_tokens": 30}}));
    e.push(json!({"type": "message_stop"}));
    sse(&e)
}

fn werkzeug_stream() -> String {
    werkzeug_stream_mit(200)
}

fn werkzeug_stream_mit(ein: u64) -> String {
    werkzeug_stream_text(ein, None)
}

/// A tool call, optionally after a text block of the first round.
fn werkzeug_stream_text(ein: u64, vorher: Option<&str>) -> String {
    let mut e = vec![
        start(ein),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "geheim"}}),
        json!({"type": "content_block_stop", "index": 0}),
    ];
    let mut index = 1;
    if let Some(t) = vorher {
        e.push(json!({"type": "content_block_start", "index": index, "content_block": {"type": "text", "text": ""}}));
        e.push(json!({"type": "content_block_delta", "index": index, "delta": {"type": "text_delta", "text": t}}));
        e.push(json!({"type": "content_block_stop", "index": index}));
        index += 1;
    }
    e.extend([
        json!({"type": "content_block_start", "index": index, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "hinweis_anfordern", "input": {}}}),
        json!({"type": "content_block_delta", "index": index, "delta": {"type": "input_json_delta", "partial_json": "{\"gru"}}),
        json!({"type": "content_block_delta", "index": index, "delta": {"type": "input_json_delta", "partial_json": "nd\": \"hängt\"}"}}),
        json!({"type": "content_block_stop", "index": index}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 20}}),
        json!({"type": "message_stop"}),
    ]);
    sse(&e)
}

fn client(url: &str) -> Client {
    Client::neu(
        KEY,
        Konfig {
            basis_url: url.into(),
            ..Konfig::default()
        },
    )
    .unwrap()
}

fn anfrage() -> Anfrage {
    Anfrage {
        system: "System".into(),
        messages: vec![json!({"role": "user", "content": "Hallo"})],
        tools: None,
        tool_choice: None,
    }
}

pub(crate) fn body(roh: &str) -> Value {
    serde_json::from_str(&roh[roh.find("\r\n\r\n").unwrap() + 4..]).unwrap()
}

#[tokio::test]
async fn streams_text_with_usage_and_sends_a_clean_request() {
    let (url, server) = server(vec![text_stream(
        &["Was ", "passiert bei $t=0$?"],
        "end_turn",
    )])
    .await;
    let c = client(&url);
    let mut gesehen = Vec::new();
    let a = c
        .sende(&anfrage(), &mut |t: &str| gesehen.push(t.to_string()))
        .await
        .unwrap();
    assert_eq!(gesehen, ["Was ", "passiert bei $t=0$?"]);
    assert_eq!(a.text, "Was passiert bei $t=0$?");
    assert_eq!(a.stop, StopGrund::EndTurn);
    assert_eq!(a.verbrauch.tokens_ein, 100);
    assert_eq!(a.verbrauch.tokens_aus, 30);
    assert_eq!(a.verbrauch.tokens_cache_lesen, Some(10));
    assert!(a.werkzeug.is_none());

    let roh = server.await.unwrap().remove(0);
    let kopf = roh[..roh.find("\r\n\r\n").unwrap()].to_ascii_lowercase();
    assert!(kopf.starts_with("post /v1/messages "));
    assert!(kopf.contains(&format!("x-api-key: {KEY}")));
    assert!(kopf.contains("anthropic-version: 2026-10-21"));
    assert!(kopf.contains("content-type: application/json"));
    let b = body(&roh);
    assert_eq!(b["model"], "claude-haiku-5-5");
    assert_eq!(b["max_tokens"], 1024);
    assert_eq!(b["stream"], true);
    assert_eq!(b["output_config"], json!({"effort": "low"}));
    assert_eq!(b["system"], "System");
    for verboten in ["temperature", "top_p", "top_k", "tools"] {
        assert!(b.get(verboten).is_none(), "{verboten}");
    }
    // No prefill: the last message is the user's.
    assert_eq!(
        b["messages"].as_array().unwrap().last().unwrap()["role"],
        "user"
    );
    assert!(!format!("{c:?}").contains(KEY));
}

#[tokio::test]
async fn collects_a_tool_call_over_several_json_deltas() {
    let (url, _server) = server(vec![werkzeug_stream()]).await;
    let a = client(&url)
        .sende(&anfrage(), &mut |_: &str| {})
        .await
        .unwrap();
    assert_eq!(a.stop, StopGrund::ToolUse);
    let w = a.werkzeug.unwrap();
    assert_eq!(
        (w.id.as_str(), w.name.as_str()),
        ("toolu_1", "hinweis_anfordern")
    );
    assert_eq!(w.eingabe, json!({"grund": "hängt"}));
    // Thinking is not shown, and without a signature it cannot be sent back.
    assert_eq!(a.inhalt.len(), 1);
    assert_eq!(a.text, "");
}

#[tokio::test]
async fn refusal_is_a_result_not_a_failure() {
    let (url, _server) = server(vec![text_stream(&[], "refusal")]).await;
    let a = client(&url)
        .sende(&anfrage(), &mut |_: &str| {})
        .await
        .unwrap();
    assert_eq!(a.stop, StopGrund::Refusal);
}

#[tokio::test]
async fn http_errors_are_typed() {
    let antworten = vec![
        "HTTP/1.1 429 Too Many Requests\r\nretry-after: 7\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string(),
        "HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string(),
        "HTTP/1.1 529 Overloaded\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string(),
        format!("HTTP/1.1 400 Bad Request\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{FEHLER_400}", FEHLER_400.len()),
    ];
    let (url, _server) = server(antworten).await;
    let c = client(&url);
    let mut fehler = Vec::new();
    for _ in 0..4 {
        fehler.push(c.sende(&anfrage(), &mut |_: &str| {}).await.unwrap_err());
    }
    assert_eq!(
        fehler[0],
        HttpFehler::ZuViele {
            retry_after: Some(Duration::from_secs(7))
        }
    );
    assert_eq!(fehler[1], HttpFehler::Unberechtigt);
    assert_eq!(fehler[2], HttpFehler::Server { status: 529 });
    assert!(
        matches!(&fehler[3], HttpFehler::Anfrage { status: 400, meldung } if meldung == "temperature weg")
    );
    for f in &fehler {
        assert!(!f.to_string().contains(KEY));
    }
}

#[tokio::test]
async fn broken_line_and_cut_connection_are_stream_errors_with_worst_case_usage() {
    let kaputt = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\nevent: message_start\ndata: {}\n\nevent: content_block_delta\ndata: {{\"type\": \"content_blo\n\n",
        start(50)
    );
    let abbruch = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\nevent: message_start\ndata: {}\n\n",
        start(60)
    );
    let (url, _server) = server(vec![kaputt, abbruch]).await;
    let c = client(&url);
    for ein in [50, 60] {
        let f = c.sende(&anfrage(), &mut |_: &str| {}).await.unwrap_err();
        assert!(matches!(f, HttpFehler::Stream { .. }), "{f:?}");
        let v = f.verbrauch().unwrap();
        assert_eq!((v.tokens_ein, v.tokens_aus), (ein, 1024));
    }
}

#[tokio::test]
async fn network_error_has_no_usage() {
    let (_sperre, url) = geschlossener_port();
    let f = client(&url)
        .sende(&anfrage(), &mut |_: &str| {})
        .await
        .unwrap_err();
    assert!(matches!(f, HttpFehler::KeineVerbindung(_)), "{f:?}");
    assert_eq!(f.verbrauch(), None);
}

#[tokio::test]
async fn refused_connection_closes_the_reservation_with_zero() {
    let (_dir, v) = vault();
    let (_sperre, url) = geschlossener_port();
    let f = tutor_zug(
        &client(&url),
        &v,
        &mut OhneLektion::default(),
        &ki::standard_prompt(),
        &[],
        "?",
        &mut |_: &str| {},
    )
    .await
    .unwrap_err();
    assert!(
        matches!(
            f,
            lern_ki_http::TutorFehler::Http(HttpFehler::KeineVerbindung(_))
        ),
        "{f:?}"
    );
    let e = ausgaben(&v);
    assert_eq!(e.len(), 2);
    assert_eq!(e[1]["zustand"], "fertig");
    assert_eq!(
        (e[1]["tokens_ein"].as_u64(), e[1]["tokens_aus"].as_u64()),
        (Some(0), Some(0))
    );
    assert_eq!(ki::ausgegeben_usd(&v).unwrap(), 0.0);
}

#[tokio::test]
async fn cut_before_message_start_keeps_the_reservation_open() {
    let leer = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n"
        .to_string();
    let halb = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\nevent: ping\ndata: {\"type\": \"ping\"}\n\n".to_string();
    let (url, _server) = server(vec![leer, halb]).await;
    let (_dir, v) = vault();
    let c = client(&url);
    for _ in 0..2 {
        let f = tutor_zug(
            &c,
            &v,
            &mut OhneLektion::default(),
            &ki::standard_prompt(),
            &[],
            "?",
            &mut |_: &str| {},
        )
        .await
        .unwrap_err();
        assert!(
            matches!(
                f,
                lern_ki_http::TutorFehler::Http(HttpFehler::Stream {
                    verbrauch: None,
                    ..
                })
            ),
            "{f:?}"
        );
    }
    let e = ausgaben(&v);
    assert_eq!(e.len(), 2, "only reservations");
    assert!(e.iter().all(|e| e["zustand"] == "offen"));
    assert!(ki::ausgegeben_usd(&v).unwrap() > 0.0);
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

#[tokio::test]
async fn tutor_turn_answers_the_tool_once_and_logs_every_call() {
    let (url, server) = server(vec![
        werkzeug_stream(),
        text_stream(&["Was weißt du über $D$?"], "end_turn"),
    ])
    .await;
    let (_dir, v) = vault();
    let mut kern = OhneLektion("Kontext X".into());
    let mut text = String::new();
    let a = tutor_zug(
        &client(&url),
        &v,
        &mut kern,
        &ki::standard_prompt(),
        &[],
        "Ich hänge.",
        &mut |t: &str| text.push_str(t),
    )
    .await
    .unwrap();
    assert_eq!(a.text, "Was weißt du über $D$?");
    assert_eq!(text, a.text);
    assert_eq!(a.hinweis_angeboten, None);
    assert!(!a.abgelehnt);

    let anfragen = server.await.unwrap();
    let erste = body(&anfragen[0]);
    // System stays static (prompt + Redemenge); volatile context lives on the user message.
    let system = erste["system"][0]["text"].as_str().unwrap();
    assert!(system.contains("\n\n# Redemenge\n\n"), "{system}");
    assert!(!system.contains("Kontext X"), "{system}");
    assert!(
        erste["messages"][0].to_string().contains("Kontext X"),
        "{}",
        erste["messages"][0]
    );
    assert_eq!(erste["tools"][0]["name"], "hinweis_anfordern");
    let zweite = body(&anfragen[1]);
    assert_eq!(zweite["tool_choice"], json!({"type": "none"}));
    let msgs = zweite["messages"].as_array().unwrap();
    assert_eq!(msgs[1]["content"][0]["type"], "tool_use");
    let ergebnis = &msgs[2]["content"][0];
    assert_eq!(ergebnis["tool_use_id"], "toolu_1");
    assert_eq!(ergebnis["is_error"], true);

    let gelesen = lern_core::log::read_all(&v.path("ausgaben")).unwrap();
    assert_eq!(
        gelesen.events.len(),
        4,
        "Reservierung und Abschluss je Aufruf"
    );
    assert!((ki::ausgegeben_usd(&v).unwrap() - a.kosten_usd).abs() < 1e-12);
}

#[tokio::test]
async fn budget_lock_stops_the_turn_before_any_request() {
    let (_dir, v) = vault();
    ki::setze_budget(&v, 0.0).unwrap();
    // Nothing listens there: a request would fail with a network error.
    let c = client("http://127.0.0.1:9");
    let f = tutor_zug(
        &c,
        &v,
        &mut OhneLektion::default(),
        &ki::standard_prompt(),
        &[],
        "Hilfe",
        &mut |_: &str| {},
    )
    .await
    .unwrap_err();
    assert!(
        matches!(
            f,
            lern_ki_http::TutorFehler::Ki(ki::KiFehler::Budget { .. })
        ),
        "{f:?}"
    );
    assert!(lern_core::log::read_all(&v.path("ausgaben"))
        .unwrap()
        .events
        .is_empty());
}

fn ausgaben(v: &Vault) -> Vec<Value> {
    lern_core::log::read_all(&v.path("ausgaben"))
        .unwrap()
        .events
        .into_iter()
        .map(Value::Object)
        .collect()
}

#[tokio::test]
async fn failed_stream_still_reserves_and_closes_the_call() {
    let abbruch = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\nevent: message_start\ndata: {}\n\n",
        start(60)
    );
    let fehler = sse(&[
        start(70),
        json!({"type": "error", "error": {"type": "overloaded_error", "message": "voll"}}),
    ]);
    let (url, _server) = server(vec![abbruch, fehler]).await;
    let (_dir, v) = vault();
    let c = client(&url);
    for _ in 0..2 {
        let f = tutor_zug(
            &c,
            &v,
            &mut OhneLektion::default(),
            &ki::standard_prompt(),
            &[],
            "?",
            &mut |_: &str| {},
        )
        .await
        .unwrap_err();
        assert!(matches!(f, lern_ki_http::TutorFehler::Http(_)), "{f:?}");
    }
    let e = ausgaben(&v);
    assert_eq!(e.len(), 4);
    for paar in e.chunks(2) {
        assert_eq!(paar[0]["zustand"], "offen");
        assert_eq!(paar[1]["zustand"], "fertig");
        assert_eq!(paar[0]["aufruf"], paar[1]["aufruf"]);
        assert_eq!(paar[1]["tokens_aus"], 1024, "worst case output");
    }
    assert_eq!(e[1]["tokens_ein"], 60);
    assert_eq!(e[3]["tokens_ein"], 70);
}

#[tokio::test]
async fn second_round_is_blocked_when_the_first_used_up_the_budget() {
    // 10 M input tokens with Haiku cost 1 $.
    let (url, server) = server(vec![werkzeug_stream_text(10_000_000, Some("Moment."))]).await;
    let (_dir, v) = vault();
    ki::setze_budget(&v, 0.5).unwrap();
    let a = tutor_zug(
        &client(&url),
        &v,
        &mut OhneLektion::default(),
        &ki::standard_prompt(),
        &[],
        "?",
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    // The paid first round is kept.
    assert_eq!(a.text, "Moment.");
    assert_eq!(a.stop, StopGrund::ToolUse);
    assert!(a.kosten_usd >= 1.0);
    assert!(a.warnungen[0].contains("Budget"), "{:?}", a.warnungen);
    assert_eq!(server.await.unwrap().len(), 1, "no second request");
    assert_eq!(ausgaben(&v).len(), 2);
}

#[tokio::test]
async fn failed_second_round_keeps_the_first_round_and_the_offer() {
    // Budget: the first round costs 1 $. Network: the stand-in serves one
    // response and then stops listening, so the second call is refused.
    for budget in [Some(0.5), None] {
        let mut s = sitzung(lern_core::lektion::Stufe::H);
        s.start().unwrap();
        s.ueberspringen().unwrap();
        s.ueberspringen().unwrap(); // s-ansatz
        s.versuch("2 sqrt(D)", None).unwrap();
        let ein = if budget.is_some() { 10_000_000 } else { 200 };
        let (url, server) = server(vec![werkzeug_stream_text(
            ein,
            Some("Schau auf die Kräfte."),
        )])
        .await;
        let (_dir, v) = vault();
        if let Some(b) = budget {
            ki::setze_budget(&v, b).unwrap();
        }
        let mut gesehen = String::new();
        let a = tutor_zug(
            &client(&url),
            &v,
            &mut s,
            &ki::standard_prompt(),
            &[],
            "Hinweis bitte",
            &mut |t: &str| gesehen.push_str(t),
        )
        .await
        .unwrap();
        assert_eq!(a.text, "Schau auf die Kräfte.", "{budget:?}");
        assert_eq!(gesehen, a.text);
        assert_eq!(a.hinweis_angeboten, Some(1));
        assert!(!a.abgelehnt);
        assert_eq!(a.warnungen.len(), 1, "{:?}", a.warnungen);
        assert!(a.warnungen[0].starts_with("Die zweite Runde ging nicht"));
        assert_eq!(server.await.unwrap().len(), 1);
        // The first round is logged, the hint still waits for the click.
        assert!(s.ereignisse().iter().any(|e| e["art"] == "tutor"));
        assert!(!s.ereignisse().iter().any(|e| e["art"] == "hinweis"));
        assert_eq!(s.hinweis().unwrap(), 1);
    }
}

struct Fake;

impl lern_core::ablauf::Bewerter for Fake {
    fn bewerte(&self, _: &lern_core::lektion::Frage, _: &str) -> lern_core::ablauf::Bewertung {
        lern_core::ablauf::Bewertung::Falsch
    }
}

type TestSitzung = lern_core::ablauf::Sitzung<Fake, Vec<lern_core::log::Event>>;

fn sitzung(stufe: lern_core::lektion::Stufe) -> TestSitzung {
    let pfad = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
        "../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik\
         /lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md",
    );
    lern_core::ablauf::Sitzung::neu(
        &std::fs::read_to_string(pfad).unwrap(),
        stufe,
        0,
        lern_core::Id::new(),
        Fake,
        Vec::new(),
    )
    .unwrap()
}

#[tokio::test]
async fn tool_round_with_a_real_session_only_offers_a_hint_and_logs_tutor_events() {
    let mut s = sitzung(lern_core::lektion::Stufe::H);
    s.start().unwrap();
    s.ueberspringen().unwrap();
    s.ueberspringen().unwrap(); // s-ansatz
    s.versuch("2 sqrt(D)", None).unwrap();

    let (url, server) = server(vec![
        werkzeug_stream(),
        text_stream(&["Was ergibt die zweite Ableitung?"], "end_turn"),
    ])
    .await;
    let (_dir, v) = vault();
    let a = tutor_zug(
        &client(&url),
        &v,
        &mut s,
        &ki::standard_prompt(),
        &[],
        "Hinweis bitte",
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    assert_eq!(a.hinweis_angeboten, Some(1));
    assert!(a.warnungen.is_empty());

    // The model never sees the hint: not in the context, not in the tool result.
    let anfragen = server.await.unwrap();
    let erste = body(&anfragen[0]);
    assert!(!erste["system"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Leite $x(t)$ zweimal"));
    let ergebnis = &body(&anfragen[1])["messages"][2]["content"][0];
    assert_eq!(ergebnis["is_error"], false);
    let inhalt = ergebnis["content"].as_str().unwrap();
    assert!(inhalt.contains("Knopf"), "{inhalt}");
    assert!(!inhalt.contains("Leite $x(t)$ zweimal"));

    let tutor: Vec<_> = s
        .ereignisse()
        .iter()
        .filter(|e| e["art"] == "tutor")
        .collect();
    assert_eq!(tutor.len(), 2);
    assert!(tutor.iter().all(|e| e["schritt"] == "s-ansatz"));
    let hinweise = |s: &TestSitzung| {
        s.ereignisse()
            .iter()
            .filter(|e| e["art"] == "hinweis")
            .count()
    };
    assert_eq!(hinweise(&s), 0, "offered, not released");
    // The app's button: only now the hint is released and logged.
    assert_eq!(s.hinweis().unwrap(), 1);
    assert_eq!(hinweise(&s), 1);
    let id = s.id().to_string();
    assert!(ausgaben(&v).iter().all(|e| e["sitzung"] == id.as_str()));
}

#[tokio::test]
async fn session_not_started_fails_before_anything_is_paid() {
    let mut s = sitzung(lern_core::lektion::Stufe::C);
    let (_dir, v) = vault();
    let f = tutor_zug(
        &client("http://127.0.0.1:9"),
        &v,
        &mut s,
        &ki::standard_prompt(),
        &[],
        "?",
        &mut |_: &str| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(f, lern_ki_http::TutorFehler::Ki(_)), "{f:?}");
    assert!(ausgaben(&v).is_empty());
}

#[tokio::test]
async fn empty_question_is_refused_before_the_budget_check() {
    let (_dir, v) = vault();
    // With no budget, a question that got that far would fail with `Budget`.
    ki::setze_budget(&v, 0.0).unwrap();
    let (_sperre, url) = geschlossener_port();
    for frage in ["", "  \n"] {
        let f = tutor_zug(
            &client(&url),
            &v,
            &mut OhneLektion::default(),
            &ki::standard_prompt(),
            &[],
            frage,
            &mut |_: &str| {},
        )
        .await
        .unwrap_err();
        assert!(matches!(f, TutorFehler::LeereFrage), "{f:?}");
    }
    assert!(ausgaben(&v).is_empty());
}

#[tokio::test]
async fn empty_exchanges_in_the_history_are_not_sent() {
    let (url, server) = server(vec![text_stream(&["Und jetzt?"], "end_turn")]).await;
    let (_dir, v) = vault();
    let austausch = |frage: &str, antwort: &str| Austausch {
        frage: frage.into(),
        antwort: antwort.into(),
    };
    let verlauf = [
        austausch("Erste", "Antwort eins"),
        // A refusal leaves an empty answer; the API rejects empty content.
        austausch("Verbotenes", ""),
        austausch(" ", "Antwort ohne Frage"),
        austausch("Zweite", "Antwort zwei"),
    ];
    tutor_zug(
        &client(&url),
        &v,
        &mut OhneLektion::default(),
        &ki::standard_prompt(),
        &verlauf,
        "Dritte",
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    let b = body(&server.await.unwrap()[0]);
    let gesendet: Vec<(&str, &str)> = b["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| {
            let text = m["content"]
                .as_str()
                .or_else(|| m["content"][0]["text"].as_str())
                .unwrap();
            (m["role"].as_str().unwrap(), text)
        })
        .collect();
    assert_eq!(
        gesendet,
        [
            ("user", "Erste"),
            ("assistant", "Antwort eins"),
            ("user", "Zweite"),
            ("assistant", "Antwort zwei"),
            ("user", "Dritte"),
        ]
    );
}
