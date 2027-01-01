use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use lern_core::dialog::{Bitte, Nachricht, Rolle, Stop, Teil, Wahl, WerkzeugDef};
use lern_core::ki;
use lern_core::limit::ausweich_grund;
use lern_ki_http::{
    bezahlt, gesagt, server_modelle, Anbieter, ChatSammler, HttpFehler, HttpWireAufnahme, OpenAi,
};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::server::{body, server};

const KEY: &str = "heimserver-passwort-7";

fn antwort(status: &str, typ: &str, inhalt: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: {typ}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{inhalt}",
        inhalt.len()
    )
}

fn strom(stuecke: &[Value], fertig: bool) -> String {
    let mut s: String = stuecke.iter().map(|v| format!("data: {v}\n\n")).collect();
    if fertig {
        s.push_str("data: [DONE]\n\n");
    }
    antwort("200 OK", "text/event-stream", &s)
}

fn delta(d: Value, ende: Option<&str>) -> Value {
    json!({"object": "chat.completion.chunk", "model": "qwen3:8b",
        "choices": [{"index": 0, "delta": d, "finish_reason": ende}]})
}

fn bitte() -> Bitte {
    Bitte {
        system: "Du bist ein Tutor.".into(),
        nachrichten: vec![Nachricht::nutzer("Was ist Licht?")],
        werkzeuge: vec![WerkzeugDef {
            name: "suche".into(),
            beschreibung: "Sucht.".into(),
            schema: json!({"type": "object", "properties": {"wort": {"type": "string"}}}),
        }],
        wahl: Wahl::Auto,
    }
}

fn client(url: &str, key: &str) -> OpenAi {
    OpenAi::eigener_server(url, key, "qwen3:8b", 512).unwrap()
}

async fn frage(url: &str) -> Result<lern_core::dialog::Zug, HttpFehler> {
    client(url, "").sende_bitte(&bitte(), &mut |_| {}).await
}

#[tokio::test]
async fn a_text_stream_arrives_piece_by_piece_and_reports_its_tokens() {
    let (url, gesehen) = server(vec![strom(
        &[
            delta(json!({"role": "assistant", "content": ""}), None),
            delta(json!({"reasoning": "Hm."}), None),
            delta(json!({"content": "Licht ist "}), None),
            delta(json!({"content": "eine Welle."}), Some("stop")),
            json!({"choices": [], "model": "qwen3:8b", "usage": {"prompt_tokens": 30, "completion_tokens": 7}}),
        ],
        true,
    )])
    .await;
    let mut stuecke = Vec::new();
    let zug = client(&url, KEY)
        .sende_bitte(&bitte(), &mut |t| stuecke.push(t.to_string()))
        .await
        .unwrap();
    assert_eq!(stuecke, ["Licht ist ", "eine Welle."]);
    assert_eq!(
        (zug.text.as_str(), &zug.stop),
        ("Licht ist eine Welle.", &Stop::Ende)
    );
    assert_eq!(
        (zug.verbrauch.tokens_ein, zug.verbrauch.tokens_aus),
        (30, 7)
    );
    assert_eq!(zug.modell, "qwen3:8b");

    let roh = gesehen.await.unwrap().remove(0);
    assert!(roh.starts_with("POST /v1/chat/completions "), "{roh}");
    assert!(roh.contains(&format!("authorization: Bearer {KEY}")));
    let b = body(&roh);
    assert_eq!(b["messages"][0]["role"], "system");
    assert_eq!(
        b["messages"][1],
        json!({"role": "user", "content": "Was ist Licht?"})
    );
    assert_eq!(b["tools"][0]["function"]["name"], "suche");
    assert_eq!(b["stream_options"]["include_usage"], true);
    assert!(b.get("reasoning").is_none() && b.get("reasoning_effort").is_none());
}

#[tokio::test]
async fn without_a_key_no_header_goes_out_and_without_usage_the_turn_still_counts() {
    // No `[DONE]`, no usage: several small servers end like that.
    let (url, gesehen) = server(vec![strom(
        &[delta(json!({"content": "Ja."}), Some("stop"))],
        false,
    )])
    .await;
    let zug = frage(&url).await.unwrap();
    assert_eq!(zug.text, "Ja.");
    assert_eq!(zug.verbrauch, ki::Verbrauch::default());
    assert!(!gesehen.await.unwrap()[0]
        .to_ascii_lowercase()
        .contains("authorization"));
}

#[tokio::test]
async fn a_tool_round_collects_split_arguments_and_goes_back_in_order() {
    let (url, gesehen) = server(vec![
        strom(
            &[
                delta(json!({"tool_calls": [{"index": 0, "id": "a", "function": {"name": "suche", "arguments": "{\"wort\":"}}]}), None),
                delta(json!({"tool_calls": [{"index": 0, "function": {"arguments": "\"Linse\"}"}}]}), None),
                // Ollama numbers several calls all with 0; the ID tells them apart.
                delta(json!({"tool_calls": [{"index": 0, "id": "b", "function": {"name": "suche", "arguments": "{}"}}]}), None),
                delta(json!({}), Some("stop")),
            ],
            true,
        ),
        strom(&[delta(json!({"content": "Gefunden."}), Some("stop"))], true),
    ])
    .await;
    let c = client(&url, "");
    let mut b = bitte();
    let zug = c.sende_bitte(&b, &mut |_| {}).await.unwrap();
    assert_eq!(zug.stop, Stop::Werkzeug);
    let gerufen: Vec<_> = zug
        .aufrufe
        .iter()
        .map(|a| (a.id.as_str(), a.eingabe.clone()))
        .collect();
    assert_eq!(gerufen, [("a", json!({"wort": "Linse"})), ("b", json!({}))]);

    let ergebnis = |id: &str| Teil::Ergebnis {
        id: id.into(),
        text: format!("Treffer {id}"),
        fehler: false,
    };
    b.nachrichten.push(gesagt(zug));
    b.nachrichten.push(Nachricht {
        rolle: Rolle::Nutzer,
        teile: vec![Teil::Text("Weiter.".into()), ergebnis("a"), ergebnis("b")],
        roh: None,
    });
    b.wahl = Wahl::Keine;
    assert_eq!(
        c.sende_bitte(&b, &mut |_| {}).await.unwrap().text,
        "Gefunden."
    );
    let b = body(&gesehen.await.unwrap()[1]);
    let rollen: Vec<_> = b["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["role"].as_str().unwrap())
        .collect();
    assert_eq!(
        rollen,
        ["system", "user", "assistant", "tool", "tool", "user"]
    );
    assert_eq!(
        b["messages"][2]["tool_calls"][0]["function"]["arguments"],
        "{\"wort\":\"Linse\"}"
    );
    assert_eq!(b["messages"][3]["tool_call_id"], "a");
    assert!(b.get("tools").is_none());
}

#[tokio::test]
async fn broken_arguments_reach_the_tool_box_as_text_and_go_back_as_valid_json() {
    let (url, _) = server(vec![strom(
        &[delta(
            json!({"tool_calls": [{"function": {"name": "suche", "arguments": "{\"wort\": Linse"}}]}),
            Some("tool_calls"),
        )],
        true,
    )])
    .await;
    let zug = frage(&url).await.unwrap();
    assert_eq!(zug.aufrufe[0].eingabe, json!("{\"wort\": Linse"));
    assert!(zug.aufrufe[0].id.starts_with("call_"));
    let b = lern_ki_http::chat_aus(
        &Bitte {
            nachrichten: vec![gesagt(zug)],
            ..bitte()
        },
        "m",
        1,
    );
    assert_eq!(
        b["messages"][1]["tool_calls"][0]["function"]["arguments"],
        "{}"
    );
}

#[tokio::test]
async fn a_cut_stream_is_an_error_and_an_error_in_the_stream_is_said() {
    let (url, _) = server(vec![
        strom(&[delta(json!({"content": "Halb"}), None)], false),
        strom(&[json!({"error": {"message": "out of memory"}})], false),
    ])
    .await;
    let f = frage(&url).await.unwrap_err();
    assert!(matches!(f, HttpFehler::Stream { .. }), "{f:?}");
    let f = frage(&url).await.unwrap_err().to_string();
    assert!(f.contains("out of memory"), "{f}");
}

#[tokio::test]
async fn refusals_of_the_server_are_said_in_plain_words() {
    let fall = |status: &str, meldung: &str| {
        antwort(
            status,
            "application/json",
            &json!({"error": {"message": meldung}}).to_string(),
        )
    };
    let (url, _) = server(vec![
        fall("400 Bad Request", "gemma:2b does not support tools"),
        fall(
            "404 Not Found",
            "model \"qwen3:8b\" not found, try pulling it first",
        ),
        fall("401 Unauthorized", "no"),
        fall("500 Internal Server Error", "boom"),
        fall("400 Bad Request", "context too long"),
    ])
    .await;
    for erwartet in [
        "keine Werkzeuge aufrufen",
        "gibt es auf deinem Server nicht",
        "Prüfe den Schlüssel",
        "meldet einen Fehler (500)",
        "abgelehnt: context too long",
    ] {
        let f = frage(&url).await.unwrap_err().to_string();
        assert!(f.contains(erwartet), "{f}");
    }
}

/// As a fallback of a provider, a server that cannot answer must not end the chain: what it refuses
/// (its context, its model, its key) another connection may well take. Once words are on the
/// screen nobody else answers, whatever the server quotes.
#[tokio::test]
async fn every_failure_hands_on_until_the_first_word() {
    let fall = |status: &str, meldung: &str| {
        antwort(
            status,
            "application/json",
            &json!({"error": {"message": meldung}}).to_string(),
        )
    };
    let fehler = |m: &str| json!({"error": {"message": m}});
    let halb = || delta(json!({"content": "Halb"}), None);
    let abgeschnitten = |s: String| s.replace("Content-Length: ", "Content-Length: 9");
    let sse = |s: &str| antwort("200 OK", "text/event-stream", s);
    let faelle = [
        // (what the server sends, what is said, whether the chain goes on)
        (
            fall("400 Bad Request", "exceeds the available context size"),
            "abgelehnt: exceeds",
            true,
        ),
        (
            fall("400 Bad Request", "this model does not support images"),
            "abgelehnt: this model",
            true,
        ),
        (
            fall("400 Bad Request", "gemma:2b does not support tools"),
            "keine Werkzeuge",
            true,
        ),
        (
            fall("400 Bad Request", "unknown model"),
            "gibt es auf deinem Server nicht",
            true,
        ),
        (fall("401 Unauthorized", "no"), "Prüfe den Schlüssel", true),
        (
            fall("402 Payment Required", "no"),
            "abgelehnt: Guthaben",
            true,
        ),
        (fall("403 Forbidden", "no"), "Prüfe den Schlüssel", true),
        (
            fall("404 Not Found", "404"),
            "gibt es auf deinem Server nicht",
            true,
        ),
        (fall("413 Payload Too Large", ""), "abgelehnt: ", true),
        (
            fall("422 Unprocessable Entity", "bad field"),
            "abgelehnt: bad field",
            true,
        ),
        (
            fall("429 Too Many Requests", "busy"),
            "Zu viele Anfragen",
            true,
        ),
        (
            fall("500 Internal Server Error", "boom"),
            "meldet einen Fehler (500)",
            true,
        ),
        (
            fall("507 Insufficient Storage", "boom"),
            "meldet einen Fehler (507)",
            true,
        ),
        (
            fall("307 Temporary Redirect", ""),
            "leitet auf eine andere Adresse um",
            true,
        ),
        (String::new(), "nicht rechtzeitig geantwortet", true),
        // In the stream, before the first word.
        (
            strom(&[fehler("out of memory")], false),
            "noch nichts geschrieben (out of memory)",
            true,
        ),
        (
            strom(
                &[
                    delta(json!({"content": "", "reasoning": "Hm."}), None),
                    fehler("context full"),
                ],
                false,
            ),
            "noch nichts geschrieben (context full)",
            true,
        ),
        (
            strom(&[], false),
            "noch nichts geschrieben (Verbindung vor dem Ende",
            true,
        ),
        (
            sse("data: {kaputt\n\n"),
            "noch nichts geschrieben (kaputte Zeile",
            true,
        ),
        (
            antwort("200 OK", "application/json", "{\"error\": \"no stream\"}"),
            "noch nichts geschrieben",
            true,
        ),
        (
            abgeschnitten(strom(&[], false)),
            "noch nichts geschrieben",
            true,
        ),
        // After it.
        (
            strom(&[halb()], false),
            "mitten in der Antwort (Verbindung vor dem Ende",
            false,
        ),
        (
            strom(
                &[halb(), fehler("500 timed out, rate limit, overloaded")],
                false,
            ),
            "mitten in der Antwort (500",
            false,
        ),
        (
            sse(&format!("data: {}\n\ndata: {{kaputt\n\n", halb())),
            "mitten in der Antwort (kaputte Zeile",
            false,
        ),
        (
            abgeschnitten(strom(&[halb()], false)),
            "mitten in der Antwort",
            false,
        ),
    ];
    for (sendet, erwartet, weiter) in faelle {
        let (url, _) = server(vec![sendet]).await;
        let f = frage(&url).await.unwrap_err().to_string();
        assert!(f.contains(erwartet), "{erwartet}: {f}");
        assert_eq!(ausweich_grund(&f).is_some(), weiter, "{f}");
    }

    let (_sperre, zu) = crate::geschlossener_port();
    // Set up wrong, e.g. by hand in the file: said before anything leaves.
    let adresse = OpenAi::eigener_server("http://modelle.example.com", KEY, "m", 1).unwrap_err();
    let schluessel = client(&zu, "a\nb").sende_bitte(&bitte(), &mut |_| {}).await;
    for (f, erwartet) in [
        (frage(&zu).await.unwrap_err(), "nicht erreichbar"),
        (adresse, "nicht richtig eingerichtet: Diese Adresse"),
        (
            schluessel.unwrap_err(),
            "nicht richtig eingerichtet: Der API-Schlüssel",
        ),
    ] {
        let f = f.to_string();
        assert!(f.contains(erwartet), "{f}");
        assert!(ausweich_grund(&f).is_some(), "{f}");
    }
}

#[tokio::test]
async fn a_redirect_never_carries_the_key_to_another_host() {
    let fremd = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ziel = format!("http://{}/v1/models", fremd.local_addr().unwrap());
    let um = format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: {ziel}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    let (url, _) = server(vec![um.clone(), um]).await;
    let liste = server_modelle(&url, KEY).await.unwrap_err().to_string();
    let chat = client(&url, KEY)
        .sende_bitte(&bitte(), &mut |_| {})
        .await
        .unwrap_err()
        .to_string();
    for f in [liste, chat] {
        assert!(f.contains("leitet auf eine andere Adresse um"), "{f}");
        assert!(ausweich_grund(&f).is_some());
    }
    let niemand = tokio::time::timeout(std::time::Duration::from_millis(200), fremd.accept()).await;
    assert!(niemand.is_err(), "the other host was asked");
}

#[tokio::test]
async fn the_model_list_drops_embeddings_and_says_what_is_missing() {
    let json = |v: Value| antwort("200 OK", "application/json", &v.to_string());
    let (url, gesehen) = server(vec![
        json(
            json!({"object": "list", "data": [{"id": "qwen3:8b"}, {"id": "nomic-embed-text:latest"}, {"id": "hf.co/x/y:Q4_K_M"}, {"id": "qwen3:8b"}, {"id": ""}]}),
        ),
        json(json!({"object": "list", "data": null})),
        json(json!({"hallo": 1})),
        antwort("200 OK", "text/html", "<html>"),
        antwort("404 Not Found", "text/plain", "404"),
    ])
    .await;
    assert_eq!(
        server_modelle(&url, KEY).await.unwrap(),
        ["qwen3:8b", "hf.co/x/y:Q4_K_M"]
    );
    for erwartet in ["ollama pull", "/v1/models", "/v1/models", "/v1/models"] {
        let f = server_modelle(&url, "").await.unwrap_err().to_string();
        assert!(f.contains(erwartet), "{f}");
    }
    assert!(gesehen.await.unwrap()[0].starts_with("GET /v1/models "));
    // Checked before anything leaves: no key in plain text across the internet.
    let f = server_modelle("http://modelle.example.com", KEY)
        .await
        .unwrap_err();
    assert!(f.to_string().contains("unverschlüsselt"), "{f}");
    assert!(OpenAi::eigener_server("http://modelle.example.com", KEY, "m", 1).is_err());
}

#[tokio::test]
async fn a_call_costs_nothing_and_needs_no_budget() {
    let (url, _) = server(vec![strom(
        &[delta(json!({"content": "Ja."}), Some("stop"))],
        true,
    )])
    .await;
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    let c = client(&url, "");
    assert!(!c.kostet());
    let (zug, kosten) = bezahlt(
        &c,
        &vault,
        "tutor",
        1,
        None,
        &bitte(),
        &mut |_| {},
        &mut Vec::new(),
    )
    .await
    .unwrap();
    assert_eq!((zug.text.as_str(), kosten), ("Ja.", 0.0));
}

#[tokio::test]
async fn the_capture_never_holds_a_key_the_server_quotes() {
    let (url, _) = server(vec![antwort(
        "400 Bad Request",
        "application/json",
        &json!({"error": {"message": format!("bad token {KEY}")}}).to_string(),
    )])
    .await;
    let sammel: Arc<Mutex<Vec<HttpWireAufnahme>>> = Arc::default();
    let s = Arc::clone(&sammel);
    let f = client(&url, KEY)
        .mit_wiretap(Arc::new(move |a| s.lock().unwrap().push(a)))
        .sende_bitte(&bitte(), &mut |_| {})
        .await
        .unwrap_err();
    assert!(!f.to_string().contains(KEY), "{f}");
    let aufnahmen = sammel.lock().unwrap();
    assert_eq!(aufnahmen[0].anbieter, "eigener-server");
    assert!(aufnahmen[0].response_body.is_none());
    assert!(!format!("{aufnahmen:?}").contains(KEY));
}

/// The model loads first: nothing comes for a while, and the watchers of the turn must hear beats.
#[tokio::test]
async fn a_slow_first_token_is_waited_for_with_signs_of_life() {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move {
        let (mut s, _) = l.accept().await.unwrap();
        let mut puffer = [0u8; 8192];
        let _ = s.read(&mut puffer).await;
        tokio::time::sleep(std::time::Duration::from_secs(11)).await;
        let a = strom(&[delta(json!({"content": "Da."}), Some("stop"))], true);
        let _ = s.write_all(a.as_bytes()).await;
    });
    let schlaege = Arc::new(AtomicUsize::new(0));
    let z = Arc::clone(&schlaege);
    let vor_text = Arc::new(AtomicUsize::new(0));
    let v = Arc::clone(&vor_text);
    let zug = client(&url, "")
        .mit_lebenszeichen(Arc::new(move || {
            z.fetch_add(1, Ordering::Relaxed);
        }))
        .sende_bitte(&bitte(), &mut |_| {
            v.store(schlaege.load(Ordering::Relaxed), Ordering::Relaxed);
        })
        .await
        .unwrap();
    assert_eq!(zug.text, "Da.");
    // One while waiting, one when the answer began.
    assert!(vor_text.load(Ordering::Relaxed) >= 2);
}

#[test]
fn a_last_line_without_line_break_still_ends_the_answer() {
    let mut s = ChatSammler::neu(10);
    let d = format!("data: {}", delta(json!({"content": "Ja."}), Some("stop")));
    s.stueck(d.as_bytes(), &mut |_| {}).unwrap();
    assert_eq!(s.ende().unwrap().text, "Ja.");
    assert!(ChatSammler::neu(10).ende().is_err());
}
