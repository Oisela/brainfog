//! The agent loop against a local stand-in for the Messages API: no network, no key.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use lern_agent::{
    denker_modell_fuer, frage_denker, lade, starte, turns, zug, zug_mit_denker, AgentFehler,
    DenkerWache, Modelle, Registry, DENKER_AUFWAND, DENKER_KEIN_MODELL, DENKER_LIMIT_ERREICHT,
    DENKER_REKURSION_BLOCKIERT, DENKER_WERKZEUG, DENKER_ZWECK, UNTERBROCHEN,
};
use lern_core::dialog::{Ergebnis, Rolle, Stop, Teil, WerkzeugDef};
use lern_core::{ki, log, Vault};
use lern_ki_http::{Client, HttpFehler, Konfig, TutorFehler};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio::time::timeout;

const MODELL: &str = "claude-opus-5-5";
const SERVER_TIMEOUT: Duration = Duration::from_secs(5);

/// Serves the given raw responses, one per connection, and returns the request bodies.
async fn server(antworten: Vec<String>) -> (String, JoinHandle<Vec<Value>>) {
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
            let body = loop {
                let n = timeout(SERVER_TIMEOUT, sock.read(&mut stueck))
                    .await
                    .expect("test server timed out reading request")
                    .unwrap();
                buf.extend_from_slice(&stueck[..n]);
                let text = String::from_utf8_lossy(&buf).to_string();
                if let Some(kopf) = text.find("\r\n\r\n") {
                    let laenge = text[..kopf]
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap_or(0);
                    if buf.len() >= kopf + 4 + laenge {
                        break text[kopf + 4..].to_string();
                    }
                }
                assert!(n > 0, "connection closed mid-request");
            };
            anfragen.push(serde_json::from_str(&body).unwrap());
            sock.write_all(antwort.as_bytes()).await.unwrap();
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
            "event: {}\ndata: {e}\n\n",
            e["type"].as_str().unwrap()
        ));
    }
    format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n{body}")
}

fn start() -> Value {
    json!({"type": "message_start", "message": {"id": "msg_1", "model": MODELL, "role": "assistant",
        "usage": {"input_tokens": 100, "output_tokens": 1, "cache_read_input_tokens": 10}}})
}

fn text_stream(text: &str) -> String {
    sse(&[
        start(),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 30}}),
        json!({"type": "message_stop"}),
    ])
}

/// A thinking block and a call of `merke` whose array came as JSON text.
fn werkzeug_stream() -> String {
    sse(&[
        start(),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "geheim"}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "sig"}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "merke", "input": {}}}),
        json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"punkte\": \"[1,"}}),
        json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": " 2]\"}"}}),
        json!({"type": "content_block_stop", "index": 1}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 20}}),
        json!({"type": "message_stop"}),
    ])
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn modelle() -> Modelle {
    Modelle {
        stark: Some(MODELL.into()),
        ..Modelle::default()
    }
}

fn registry(gesehen: Arc<Mutex<Vec<Value>>>) -> Registry {
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "merke".into(),
            beschreibung: "merkt sich Punkte".into(),
            schema: json!({"type": "object", "properties": {"punkte": {"type": "array"}}}),
        },
        move |e| {
            gesehen.lock().unwrap().push(e.clone());
            Ergebnis::gut("gemerkt")
        },
    );
    r
}

fn client(url: &str) -> impl FnOnce(&str) -> Result<Client, lern_ki_http::HttpFehler> + '_ {
    move |modell| {
        assert_eq!(modell, MODELL, "the stamp of the session decides");
        Client::neu(
            "sk-test",
            Konfig {
                basis_url: url.into(),
                modell: modell.into(),
                ..Konfig::default()
            },
        )
    }
}

#[tokio::test]
async fn a_turn_runs_its_tools_and_the_log_holds_all_of_it() {
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let (url, server) = server(vec![werkzeug_stream(), text_stream("Fertig?")]).await;
    let gesehen = Arc::new(Mutex::new(Vec::new()));
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut registry(gesehen.clone()),
        "System",
        3,
        "  Was ist ein Impuls?  ",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    assert_eq!(a.text, "Fertig?");
    assert_eq!(gestreamt, "Fertig?");
    assert_eq!(a.stop, Stop::Ende);
    assert!(a.kosten_usd > 0.0 && a.warnungen.is_empty());
    assert_eq!(*gesehen.lock().unwrap(), vec![json!({"punkte": [1, 2]})]);

    let anfragen = server.await.unwrap();
    assert_eq!(anfragen[0]["model"], MODELL);
    assert_eq!(anfragen[0]["tools"][0]["name"], "merke");
    let zweite = &anfragen[1]["messages"];
    // The raw blocks go back unchanged, the thinking signature with them.
    assert_eq!(zweite[1]["content"][0]["signature"], "sig");
    assert_eq!(zweite[2]["content"][0]["tool_use_id"], "toolu_1");
    assert_eq!(zweite[2]["content"][0]["content"], "gemerkt");

    // Rebuilt from the file alone, the session is the one that ran.
    let s = lade(&v, id).unwrap();
    assert_eq!(s.modell, MODELL);
    let rollen: Vec<Rolle> = s.nachrichten.iter().map(|n| n.rolle).collect();
    assert_eq!(
        rollen,
        [Rolle::Nutzer, Rolle::Modell, Rolle::Nutzer, Rolle::Modell]
    );
    assert_eq!(
        s.nachrichten[0].teile,
        vec![Teil::Text("Was ist ein Impuls?".into())]
    );

    let t = turns(&v, id).unwrap();
    assert_eq!(t.len(), 1);
    assert_eq!(t[0].schritte.len(), 2);
    assert_eq!(t[0].schritte[0].tokens_cache_lesen, Some(10));
    // Not reported, so not written: missing stays missing, never 0.
    assert_eq!(t[0].schritte[0].tokens_cache_schreiben, None);
    assert!((t[0].kosten_usd() - a.kosten_usd).abs() < 1e-12);
    // The price itself is never stored.
    let turn = log::read_all(&v.path("sitzungen"))
        .unwrap()
        .events
        .into_iter()
        .find(|e| e["art"] == "agent_turn")
        .unwrap();
    assert!(!Value::Object(turn).to_string().contains("usd"));
    assert!(ki::kosten_je_sitzung(&v)
        .unwrap()
        .contains_key(&id.to_string()));
}

#[tokio::test]
async fn an_interrupted_tool_call_gets_a_result_when_the_session_is_rebuilt() {
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    // A crash between the model's call and its result.
    for (rolle, teile) in [
        ("nutzer", json!([{"art": "text", "text": "Erste Frage"}])),
        (
            "modell",
            json!([{"art": "aufruf", "id": "toolu_9", "name": "merke", "eingabe": {}}]),
        ),
    ] {
        let e = json!({"art": "agent_nachricht", "sitzung": id.to_string(), "id": lern_core::Id::new().to_string(),
            "rolle": rolle, "teile": teile});
        log::append(&v.path("sitzungen"), "pc", e.as_object().unwrap().clone()).unwrap();
    }
    let (url, server) = server(vec![text_stream("Weiter.")]).await;
    zug(
        &v,
        id,
        &mut registry(Arc::default()),
        "System",
        1,
        "Zweite Frage",
        client(&url),
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    let m = &server.await.unwrap()[0]["messages"];
    assert_eq!(m.as_array().unwrap().len(), 3);
    assert_eq!(m[1]["content"][0]["type"], "tool_use");
    assert_eq!(m[2]["content"][0]["tool_use_id"], "toolu_9");
    assert_eq!(m[2]["content"][0]["content"], UNTERBROCHEN);
    assert_eq!(m[2]["content"][0]["is_error"], true);
    assert_eq!(m[2]["content"][1]["text"], "Zweite Frage");
}

/// `end_turn` without a single block.
fn leer_stream() -> String {
    sse(&[
        start(),
        json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 2}}),
        json!({"type": "message_stop"}),
    ])
}

#[tokio::test]
async fn an_empty_answer_after_a_tool_result_does_not_break_the_session() {
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let (url, server1) = server(vec![werkzeug_stream(), leer_stream()]).await;
    let a = zug(
        &v,
        id,
        &mut registry(Arc::default()),
        "System",
        1,
        "Erste Frage",
        client(&url),
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    assert_eq!(a.text, "");
    server1.await.unwrap();

    let (url, server2) = server(vec![text_stream("Weiter.")]).await;
    let b = zug(
        &v,
        id,
        &mut registry(Arc::default()),
        "System",
        1,
        "Zweite Frage",
        client(&url),
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    assert_eq!(b.text, "Weiter.");
    let m = server2.await.unwrap()[0]["messages"].clone();
    let m = m.as_array().unwrap();
    assert!(
        m.iter().all(|n| n["content"] != json!([])),
        "an empty content goes out: {m:?}"
    );
    // user, model with the call, user with the result and the next question
    assert_eq!(m.len(), 3);
    assert_eq!(m[2]["content"][0]["tool_use_id"], "toolu_1");
    assert_eq!(m[2]["content"][1]["text"], "Zweite Frage");
}

#[tokio::test]
async fn the_input_is_saved_before_the_model_runs() {
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let (url, server) = server(vec![
        "HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            .into(),
    ])
    .await;
    let e = zug(
        &v,
        id,
        &mut registry(Arc::default()),
        "System",
        1,
        "Hallo",
        client(&url),
        &mut |_: &str| {},
    )
    .await
    .unwrap_err();
    assert!(
        matches!(
            e,
            AgentFehler::Tutor(TutorFehler::Http(HttpFehler::Server { status: 500 }))
        ),
        "{e}"
    );
    server.await.unwrap();
    let s = lade(&v, id).unwrap();
    assert_eq!(s.nachrichten.len(), 1);
    assert_eq!(s.nachrichten[0].teile, vec![Teil::Text("Hallo".into())]);
    // The turn is logged even without a step.
    assert_eq!(turns(&v, id).unwrap()[0].schritte.len(), 0);
}

#[test]
fn without_a_strong_model_no_session_starts() {
    let (_d, v) = vault();
    assert!(matches!(
        starte(&v, &Modelle::default()),
        Err(AgentFehler::NichtEingerichtet("stark"))
    ));
    assert!(log::read_all(&v.path("sitzungen"))
        .unwrap()
        .events
        .is_empty());
}

#[tokio::test]
async fn an_unknown_session_runs_no_model() {
    let (_d, v) = vault();
    let e = zug(
        &v,
        lern_core::Id::new(),
        &mut registry(Arc::default()),
        "System",
        1,
        "Hallo",
        |_: &str| -> Result<Client, lern_ki_http::HttpFehler> { panic!("no model") },
        &mut |_: &str| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(e, AgentFehler::Unbekannt));
}

fn text_und_werkzeug_stream(text: &str, name: &str, eingabe: Value) -> String {
    sse(&[
        start(),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_wb", "name": name, "input": {}}}),
        json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": eingabe.to_string()}}),
        json!({"type": "content_block_stop", "index": 1}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 25}}),
        json!({"type": "message_stop"}),
    ])
}

#[tokio::test]
async fn repeating_summary_after_brett_lege_is_suppressed_while_errors_and_new_text_stay() {
    let erste = "Die Kachel liegt auf einem neuen Whiteboard. Der Vernichtungsoperator a senkt den Zustand |n⟩ um eins ab. Wie wirkt a auf den Grundzustand |0⟩, und warum bricht die Leiter dort ab?";
    let wiederholung = "Das war alles: Die Kachel liegt auf dem neuen Whiteboard. Der Vernichtungsoperator a senkt |n⟩ ab. Offen ist nur meine Frage: Wie wirkt a auf |0⟩, und warum bricht die Leiter dort ab?";

    // 1. Successful `brett_lege` followed by a self-repeating recap -> emitted only once.
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let (url, srv) = server(vec![
        text_und_werkzeug_stream(erste, "brett_lege", json!({"titel": "Oszillator"})),
        text_stream(wiederholung),
    ])
    .await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "brett_lege".into(),
            beschreibung: "legt Kachel ab".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("abgelegt"),
    );
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Erklär mir den Vernichtungsoperator.",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, erste);
    assert_eq!(gestreamt, erste);

    // 2. Failed `brett_lege` -> follow-up is ALWAYS kept so the learner learns about the error.
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let fehler_antwort = "Das Ablegen auf dem Whiteboard hat leider nicht geklappt.";
    let (url, srv) = server(vec![
        text_und_werkzeug_stream(erste, "brett_lege", json!({})),
        text_stream(fehler_antwort),
    ])
    .await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "brett_lege".into(),
            beschreibung: "legt Kachel ab".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::nein("Whiteboard gesperrt"),
    );
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Erklär mir den Vernichtungsoperator.",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, format!("{erste}\n\n{fehler_antwort}"));
    assert_eq!(gestreamt, a.text);

    // 3. Short intro + full explanation after `brett_lege` -> both kept.
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let einleitung = "Ich lege dir das aufs Whiteboard.";
    let (url, srv) = server(vec![
        text_und_werkzeug_stream(einleitung, "brett_lege", json!({})),
        text_stream(erste),
    ])
    .await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "brett_lege".into(),
            beschreibung: "legt Kachel ab".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("abgelegt"),
    );
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Erklär mir den Vernichtungsoperator.",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, format!("{einleitung}\n\n{erste}"));
    assert_eq!(gestreamt, a.text);

    // 4. Substantial text + successful `brett_lege` + genuinely new follow-up -> buffered and
    //    emitted once with `\n\n`.
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let neu = "Auf der zweiten Kachel findest du dazu die Matrixdarstellung mit Normierungsbedingung und Eigenwerten.";
    let (url, srv) = server(vec![
        text_und_werkzeug_stream(erste, "brett_lege", json!({})),
        text_stream(neu),
    ])
    .await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "brett_lege".into(),
            beschreibung: "legt Kachel ab".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("abgelegt"),
    );
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Erklär mir den Vernichtungsoperator.",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, format!("{erste}\n\n{neu}"));
    assert_eq!(gestreamt, a.text);

    // 5. Read tool (`faecher`) after substantial text -> confirmation kept even with high overlap.
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let vor_lesen = "Für das ideale Gas beschreibt die Gleichung den Zusammenhang zwischen Druck, Volumen, Stoffmenge und Temperatur. Ich schaue kurz nach.";
    let bestaetigung = "Ja, in deiner Notiz steht der Zusammenhang zwischen Druck, Volumen, Stoffmenge und Temperatur.";
    let (url, srv) = server(vec![
        text_und_werkzeug_stream(vor_lesen, "faecher", json!({})),
        text_stream(bestaetigung),
    ])
    .await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "faecher".into(),
            beschreibung: "liest Fächer".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("ok"),
    );
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Stimmt das?",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, format!("{vor_lesen}\n\n{bestaetigung}"));
    assert_eq!(gestreamt, a.text);

    // 6. AT2505: same-turn `brett_lege` formula reference + WEITER_BLOCK 0-tool wrap-up suppression.
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let vorher = "Der Vernichtungsoperator $a$ senkt den Zustand $|n\\rangle$ ab: $a|n\\rangle = \\sqrt{n}|n-1\\rangle$. Wie wirkt $a$ auf den Grundzustand $|0\\rangle$?";
    let wrap_up = "Das war es: Kommutator, Erzeugen, Vernichten und der Spezialfall $a|0\\rangle = 0$ liegen alle auf dem Brett.";
    let (url, srv) = server(vec![
        text_und_werkzeug_stream(
            vorher,
            "brett_lege",
            json!({"elemente": [{"art": "formel", "formel": "$a|0\\rangle = 0$"}]}),
        ),
        text_stream(wrap_up),
    ])
    .await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "brett_lege".into(),
            beschreibung: "legt Kacheln".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("ok"),
    );
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Erklär mir die Leiteroperatoren.",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, vorher);
    assert_eq!(gestreamt, vorher);

    let system_mit_brett = "System\n\nAnsicht: tutor\nLage auf dem Brett (Einheiten, wie gezeigt; vollständig): {\"zuletzt\":[{\"art\":\"formel\",\"zeilen\":[{\"formel\":\"$a|0\\\\rangle = 0$\"}]}]}\n";
    let (url, srv) = server(vec![text_stream(wrap_up)]).await;
    let mut gestreamt = String::new();
    let a = zug(
        &v,
        id,
        &mut r,
        system_mit_brett,
        1,
        "Weiter: Zeig den nächsten Block, wenn noch etwas fehlt; sonst sag in einem Satz, dass es das war.",
        client(&url),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();
    srv.await.unwrap();
    assert_eq!(a.text, "");
    assert_eq!(gestreamt, "");
    // Suppressed wrap-up must not be persisted into the session log either (Kann 8).
    let geladen = lade(&v, id).unwrap();
    let alle_texte: String = geladen
        .nachrichten
        .iter()
        .flat_map(|n| n.teile.iter())
        .filter_map(|t| match t {
            Teil::Text(s) => Some(s.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n");
    assert!(!alle_texte.contains("Das war es"), "{alle_texte}");
}

#[tokio::test]
async fn zug_passes_dynamic_effort_to_provider() {
    let fälle = [
        ("Weiter", "low"),
        ("Warum ∫ e^x dx = e^x?", "medium"),
        (
            "Beweise den Satz von Gauß und überprüfe meinen Rechenweg.",
            "high",
        ),
    ];
    for (eingabe, erwartet) in fälle {
        let (_d, v) = vault();
        let id = starte(&v, &modelle()).unwrap();
        let (url, srv) = server(vec![text_stream("Ok.")]).await;
        let mut r = Registry::neu(modelle());
        // Configured default deliberately differs from expected on medium/high (and is overridden cleanly).
        let default_aufwand = if erwartet == "low" { "high" } else { "low" };
        let url_owned = url.clone();
        zug(
            &v,
            id,
            &mut r,
            "System",
            1,
            eingabe,
            move |modell| {
                Client::neu(
                    "sk-test",
                    Konfig {
                        basis_url: url_owned,
                        modell: modell.into(),
                        aufwand: default_aufwand.into(),
                        ..Konfig::default()
                    },
                )
            },
            &mut |_| {},
        )
        .await
        .unwrap();
        let anfragen = srv.await.unwrap();
        assert_eq!(
            anfragen[0]["output_config"]["effort"], erwartet,
            "input: {eingabe}"
        );
    }
}

#[tokio::test]
async fn zug_keeps_stable_cache_prefix_across_turns_with_changing_view() {
    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let (url, srv) = server(vec![text_stream("Antwort 1."), text_stream("Antwort 2.")]).await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "lies".into(),
            beschreibung: "liest eine Datei".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("inhalt"),
    );

    let kopf = lern_core::skills::ANSICHT_KOPF;
    let sys1 = format!("Du bist ein Physik-Tutor.{kopf}Offenes Brett: Tafel-Alpha");
    let sys2 = format!("Du bist ein Physik-Tutor.{kopf}Offenes Brett: Tafel-Beta");

    zug(
        &v,
        id,
        &mut r,
        &sys1,
        1,
        "Erklär das Thema",
        client(&url),
        &mut |_| {},
    )
    .await
    .unwrap();
    zug(
        &v,
        id,
        &mut r,
        &sys2,
        1,
        "Weiter",
        client(&url),
        &mut |_| {},
    )
    .await
    .unwrap();

    let anfragen = srv.await.unwrap();
    assert_eq!(anfragen.len(), 2);
    // Ephemeral cache block on system[0] and tools stay byte-identical across turns.
    assert_eq!(anfragen[0]["system"][0], anfragen[1]["system"][0]);
    assert_eq!(
        anfragen[0]["system"][0]["cache_control"],
        json!({"type": "ephemeral"})
    );
    assert_eq!(anfragen[0]["tools"], anfragen[1]["tools"]);
    let fest = anfragen[0]["system"][0]["text"].as_str().unwrap();
    assert!(fest.contains("Physik-Tutor"), "{fest}");
    assert!(
        !fest.contains("Tafel-Alpha") && !fest.contains("Tafel-Beta"),
        "{fest}"
    );
    // Dynamic views sit on their respective user messages instead of polluting the prefix or log.
    let m1 = anfragen[0]["messages"][0].to_string();
    let m2_alt = anfragen[1]["messages"][0].to_string();
    let m2 = anfragen[1]["messages"][2].to_string();
    assert!(m1.contains("Tafel-Alpha"), "{m1}");
    assert!(!m2_alt.contains("Tafel-Alpha"), "{m2_alt}");
    assert!(m2.contains("Tafel-Beta"), "{m2}");
}

const ARBEIT_MODELL: &str = "claude-sonnet-5-5";
const DENKER_MODELL: &str = "claude-opus-5-5";

fn paar_modelle() -> Modelle {
    Modelle {
        stark: Some(DENKER_MODELL.into()),
        guenstig: Some(ARBEIT_MODELL.into()),
        ..Modelle::default()
    }
}

fn start_mit(modell: &str) -> Value {
    json!({"type": "message_start", "message": {"id": "msg_1", "model": modell, "role": "assistant",
        "usage": {"input_tokens": 80, "output_tokens": 1}}})
}

fn text_stream_mit(modell: &str, text: &str) -> String {
    sse(&[
        start_mit(modell),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 20}}),
        json!({"type": "message_stop"}),
    ])
}

fn aufruf_stream_mit(modell: &str, aufrufe: &[(&str, &str, Value)]) -> String {
    let mut events = vec![start_mit(modell)];
    for (idx, (id, name, eingabe)) in aufrufe.iter().enumerate() {
        events.push(json!({"type": "content_block_start", "index": idx,
            "content_block": {"type": "tool_use", "id": id, "name": name, "input": {}}}));
        events.push(json!({"type": "content_block_delta", "index": idx,
            "delta": {"type": "input_json_delta", "partial_json": eingabe.to_string()}}));
        events.push(json!({"type": "content_block_stop", "index": idx}));
    }
    events.push(json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 25}}));
    events.push(json!({"type": "message_stop"}));
    sse(&events)
}

fn client_fuer<'a>(
    url: &'a str,
    erwartet: &'static str,
) -> impl FnOnce(&str) -> Result<Client, HttpFehler> + 'a {
    move |modell| {
        assert_eq!(modell, erwartet);
        Client::neu(
            "sk-test",
            Konfig {
                basis_url: url.into(),
                modell: modell.into(),
                aufwand: "low".into(),
                ..Konfig::default()
            },
        )
    }
}

#[tokio::test]
async fn denker_fragen_runs_strong_model_at_high_effort_without_tools_and_enforces_max_one() {
    let (_d, v) = vault();
    let modelle = paar_modelle();
    let id = starte(
        &v,
        &Modelle {
            stark: Some(ARBEIT_MODELL.into()),
            ..Modelle::default()
        },
    )
    .unwrap();
    let (arbeits_url, arbeits_srv) = server(vec![
        aufruf_stream_mit(
            ARBEIT_MODELL,
            &[(
                "toolu_d1",
                DENKER_WERKZEUG,
                json!({"problemstellung": "Vorzeichen bei Gauß prüfen", "kontext": "div E = rho/eps_0"}),
            )],
        ),
        aufruf_stream_mit(
            ARBEIT_MODELL,
            &[(
                "toolu_d2",
                DENKER_WERKZEUG,
                json!({"problemstellung": "Nochmal nachfragen"}),
            )],
        ),
        text_stream_mit(ARBEIT_MODELL, "Das Vorzeichen stimmt."),
    ])
    .await;
    let (denker_url, denker_srv) = server(vec![text_stream_mit(
        DENKER_MODELL,
        "Vorzeichen korrekt, Einheiten stimmen.",
    )])
    .await;
    let mut r = Registry::neu(modelle);
    let mut gestreamt = String::new();
    let a = zug_mit_denker(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Leite das Gauß-Gesetz her und prüfe mein Vorzeichen.",
        &[],
        client_fuer(&arbeits_url, ARBEIT_MODELL),
        Some(client_fuer(&denker_url, DENKER_MODELL)),
        &mut |d: &str| gestreamt.push_str(d),
    )
    .await
    .unwrap();

    // Thinker answer stays internal as tool_result; only working model text streams to the learner.
    assert_eq!(a.text, "Das Vorzeichen stimmt.");
    assert_eq!(gestreamt, "Das Vorzeichen stimmt.");
    assert_eq!(a.stop, Stop::Ende);
    assert!(a.kosten_usd > 0.0);

    let denker_anfragen = denker_srv.await.unwrap();
    assert_eq!(denker_anfragen.len(), 1, "at most 1 thinker call per turn");
    assert_eq!(denker_anfragen[0]["model"], DENKER_MODELL);
    assert_eq!(
        denker_anfragen[0]["output_config"]["effort"],
        DENKER_AUFWAND
    );
    assert!(
        denker_anfragen[0].get("tools").is_none(),
        "thinker must receive zero tools: {}",
        denker_anfragen[0]
    );
    assert!(denker_anfragen[0]["messages"][0]
        .to_string()
        .contains("Vorzeichen bei Gauß prüfen"));

    let arbeits_anfragen = arbeits_srv.await.unwrap();
    assert!(arbeits_anfragen[0]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["name"] == DENKER_WERKZEUG));
    // First tool result carries thinker's opinion; second call is blocked with max-1 limit.
    let res1 = &arbeits_anfragen[1]["messages"][2]["content"][0];
    assert_eq!(res1["is_error"], false);
    assert_eq!(res1["content"], "Vorzeichen korrekt, Einheiten stimmen.");
    let res2 = &arbeits_anfragen[2]["messages"][4]["content"][0];
    assert_eq!(res2["is_error"], true);
    assert_eq!(res2["content"], DENKER_LIMIT_ERREICHT);

    // Separate audit entry in ausgaben/ with exact thinker model and purpose.
    let ausgaben = log::read_all(&v.path("ausgaben")).unwrap().events;
    assert!(ausgaben
        .iter()
        .any(|e| e["zweck"] == DENKER_ZWECK && e["modell"] == DENKER_MODELL));
}

#[tokio::test]
async fn denker_fragen_causes_zero_extra_calls_on_normal_turns() {
    let (_d, v) = vault();
    let id = starte(
        &v,
        &Modelle {
            stark: Some(ARBEIT_MODELL.into()),
            ..Modelle::default()
        },
    )
    .unwrap();
    let (arbeits_url, arbeits_srv) = server(vec![text_stream_mit(ARBEIT_MODELL, "Klar!")]).await;
    let mut r = Registry::neu(paar_modelle());
    let denker_gerufen = Arc::new(Mutex::new(false));
    let denker_flag = Arc::clone(&denker_gerufen);

    let a = zug_mit_denker(
        &v,
        id,
        &mut r,
        "System",
        1,
        "Weiter",
        &[],
        client_fuer(&arbeits_url, ARBEIT_MODELL),
        Some(move |_: &str| -> Result<Client, HttpFehler> {
            *denker_flag.lock().unwrap() = true;
            panic!("thinker must not be called on normal turn");
        }),
        &mut |_| {},
    )
    .await
    .unwrap();
    assert_eq!(a.text, "Klar!");
    assert!(!*denker_gerufen.lock().unwrap());
    let arbeits_anfragen = arbeits_srv.await.unwrap();
    assert_eq!(arbeits_anfragen.len(), 1);
    assert!(log::read_all(&v.path("ausgaben"))
        .unwrap()
        .events
        .iter()
        .all(|e| e["zweck"] != DENKER_ZWECK));
}

#[tokio::test]
async fn denker_fragen_falls_back_cleanly_without_a_second_model() {
    for stark in [None, Some(ARBEIT_MODELL.to_string())] {
        let (_d, v) = vault();
        let modelle = Modelle {
            stark,
            ..Modelle::default()
        };
        assert_eq!(denker_modell_fuer(&modelle, ARBEIT_MODELL), None);
        let id = starte(
            &v,
            &Modelle {
                stark: Some(ARBEIT_MODELL.into()),
                ..Modelle::default()
            },
        )
        .unwrap();
        let (arbeits_url, arbeits_srv) = server(vec![
            aufruf_stream_mit(
                ARBEIT_MODELL,
                &[(
                    "toolu_fb",
                    DENKER_WERKZEUG,
                    json!({"problemstellung": "Schwere Herleitung"}),
                )],
            ),
            text_stream_mit(ARBEIT_MODELL, "Ich löse es direkt."),
        ])
        .await;
        let mut r = Registry::neu(modelle);
        let a = zug_mit_denker(
            &v,
            id,
            &mut r,
            "System",
            1,
            "Hilf mir.",
            &[],
            client_fuer(&arbeits_url, ARBEIT_MODELL),
            Some(|_: &str| -> Result<Client, HttpFehler> {
                panic!("no second model available");
            }),
            &mut |_| {},
        )
        .await
        .unwrap();
        assert_eq!(a.text, "Ich löse es direkt.");
        let anfragen = arbeits_srv.await.unwrap();
        // Tool is not even advertised when no distinct thinker model is configured.
        assert!(anfragen[0].get("tools").is_none());
        // If invoked anyway, clean fallback without is_error or crash.
        let res = &anfragen[1]["messages"][2]["content"][0];
        assert_eq!(res["is_error"], false);
        assert_eq!(res["content"], DENKER_KEIN_MODELL);
    }
}

#[tokio::test]
async fn denker_fragen_blocks_recursion_and_nested_tool_calls() {
    let (_d, v) = vault();
    let id = starte(&v, &paar_modelle()).unwrap();
    let wache = DenkerWache::default();
    let notify = Arc::new(tokio::sync::Notify::new());
    let release = Arc::new(tokio::sync::Notify::new());
    let n1 = Arc::clone(&notify);
    let r1 = Arc::clone(&release);

    struct BlockingAnbieter {
        started: Arc<tokio::sync::Notify>,
        release: Arc<tokio::sync::Notify>,
    }
    impl lern_ki_http::Anbieter for BlockingAnbieter {
        fn modell_name(&self) -> &str {
            DENKER_MODELL
        }
        fn antwort_grenze(&self) -> u32 {
            1024
        }
        fn schaetze_bitte(&self, _: &lern_core::dialog::Bitte) -> u64 {
            50
        }
        async fn sende_bitte(
            &self,
            bitte: &lern_core::dialog::Bitte,
            _: &mut (dyn FnMut(&str) + Send),
        ) -> Result<lern_core::dialog::Zug, HttpFehler> {
            assert!(bitte.werkzeuge.is_empty());
            assert_eq!(bitte.wahl, lern_core::dialog::Wahl::Keine);
            self.started.notify_one();
            self.release.notified().await;
            // Misbehaving provider tries to call a tool anyway: must be blocked/ignored.
            Ok(lern_core::dialog::Zug {
                text: String::new(),
                aufrufe: vec![lern_core::dialog::WerkzeugAufruf {
                    id: "nested_1".into(),
                    name: DENKER_WERKZEUG.into(),
                    eingabe: json!({"problemstellung": "rekursiv"}),
                }],
                stop: Stop::Werkzeug,
                verbrauch: lern_core::ki::Verbrauch::default(),
                modell: DENKER_MODELL.into(),
                roh: None,
            })
        }
    }

    let mut w1 = Vec::new();
    let mut w2 = Vec::new();
    let mut bau1 = Some(|_: &str| {
        Ok(BlockingAnbieter {
            started: n1,
            release: r1,
        })
    });
    let mut bau2 = Some(|_: &str| -> Result<BlockingAnbieter, HttpFehler> {
        panic!("re-entrant call must be blocked before constructing provider");
    });
    let eingabe1 = json!({"problemstellung": "Erstfrage"});
    let erster = frage_denker(
        &v,
        Some(id),
        1,
        &eingabe1,
        Some(DENKER_MODELL),
        &wache,
        &mut bau1,
        &mut w1,
    );
    let zweiter = async {
        notify.notified().await;
        let out = frage_denker(
            &v,
            Some(id),
            1,
            &json!({"problemstellung": "Verschachtelt"}),
            Some(DENKER_MODELL),
            &wache,
            &mut bau2,
            &mut w2,
        )
        .await;
        release.notify_one();
        out
    };
    let ((e1, _), (e2, k2)) = tokio::join!(erster, zweiter);
    assert!(e1.fehler && e1.text == DENKER_REKURSION_BLOCKIERT, "{e1:?}");
    assert!(e2.fehler && e2.text == DENKER_REKURSION_BLOCKIERT, "{e2:?}");
    assert_eq!(k2, 0.0);
}

#[tokio::test]
async fn zug_wires_top3_routing_over_all_21_templates_deterministically() {
    use lern_agent::kacheln::{KACHEL_KOPF, VORLAGEN};
    use lern_agent::{assembler, zug_mit_kontext, ZugKontext};
    use lern_core::gehirn::{
        verarbeite_logs, HaktArt, KoennenStufe, KontextRaster, LernArt, RoutingLogEintrag,
        RoutingStand,
    };
    use std::collections::BTreeSet;

    // 1. Without a routing stand no routing block is invented; with an explicit empty stand,
    //    many session IDs reach all 21 templates (never only 6) and none is claimed proven.
    let (_d, v) = vault();
    assert_eq!(
        assembler::baue_system(&v, lern_core::Id::new(), "Tutor", &ZugKontext::default()),
        "Tutor"
    );
    let leer_stand = RoutingStand::default();
    let zk_leer = ZugKontext {
        routing_stand: Some(&leer_stand),
        ..ZugKontext::default()
    };
    let mut gesehen = BTreeSet::new();
    for _ in 0..300 {
        let s_id = lern_core::Id::new();
        let sys = assembler::baue_system(&v, s_id, "Tutor", &zk_leer);
        assert_eq!(sys.matches(KACHEL_KOPF).count(), 1);
        assert!(!sys.contains("(bewährt;"), "{sys}");
        assert!(sys.chars().count() <= "Tutor".len() + assembler::MAX_ZUSATZ_ZEICHEN + 16);
        for (key, _, _) in VORLAGEN {
            if sys.contains(&format!("- `{key}` ")) {
                gesehen.insert(key);
            }
        }
    }
    assert_eq!(gesehen.len(), 21, "must reach all 21 templates");

    // 2. Real turn exploits measured good tile, hides G1-blocked tile, and avoids duplicate block.
    let kontext = KontextRaster {
        art: LernArt::Uebung,
        koennen: KoennenStufe::Mittel,
        hakt: HaktArt::Verstaendnis,
    };
    let mut logs = Vec::new();
    for i in 0..40 {
        let good = format!("g-{i}");
        logs.push(RoutingLogEintrag::Einsatz {
            ereignis_id: good.clone(),
            kachel_id: "strahlengang".into(),
            kontext,
            ab_praeferenz: Some(1.0),
        });
        logs.push(RoutingLogEintrag::Wirkung {
            ereignis_id: good,
            retention_7t: Some(0.95),
            transfer: Some(0.95),
        });
        let bad = format!("b-{i}");
        logs.push(RoutingLogEintrag::Einsatz {
            ereignis_id: bad.clone(),
            kachel_id: "welle-phase".into(),
            kontext,
            ab_praeferenz: Some(1.0),
        });
        logs.push(RoutingLogEintrag::Wirkung {
            ereignis_id: bad,
            retention_7t: Some(0.1),
            transfer: Some(0.1),
        });
    }
    let stand = verarbeite_logs(&logs);
    let zk = ZugKontext {
        routing_stand: Some(&stand),
        kontext,
        baseline: Some(0.5),
        seed: Some(7),
        ace_regeln: &[],
        ..ZugKontext::default()
    };

    let id = starte(&v, &modelle()).unwrap();
    let (url, srv) = server(vec![text_stream("Gut."), text_stream("Weiter.")]).await;
    let mut r = Registry::neu(modelle());
    let vorgebaut = lern_agent::kacheln::system_mit_kacheln("Basis", &stand, kontext, 0.5, 7);
    zug_mit_kontext(
        &v,
        id,
        &mut r,
        "Basis",
        1,
        "Erklär Optik.",
        &[],
        client(&url),
        None::<fn(&str) -> Result<Client, HttpFehler>>,
        &zk,
        &mut |_| {},
    )
    .await
    .unwrap();
    zug_mit_kontext(
        &v,
        id,
        &mut r,
        &vorgebaut,
        1,
        "Noch ein Beispiel.",
        &[],
        client(&url),
        None::<fn(&str) -> Result<Client, HttpFehler>>,
        &zk,
        &mut |_| {},
    )
    .await
    .unwrap();
    let anfragen = srv.await.unwrap();
    let sys1 = anfragen[0]["system"].as_str().unwrap();
    let sys2 = anfragen[1]["system"].as_str().unwrap();
    assert_eq!(sys1, sys2, "pre-built routing block must not duplicate");
    assert_eq!(sys1.matches(KACHEL_KOPF).count(), 1);
    assert!(sys1.contains("- `strahlengang`"), "{sys1}");
    assert!(!sys1.contains("welle-phase"), "{sys1}");
}

#[tokio::test]
async fn zug_applies_ab_choices_and_ace_pruning_with_g1_guards_and_no_duplicates() {
    use lern_agent::assembler::{AB_KOPF, ACE_KOPF, G2_KALIBRIERUNG_DATEI, G3_PRAEFERENZEN_DATEI};
    use lern_agent::{ace, zug_mit_kontext, AktiveRegel, ZugKontext};

    let (_d, v) = vault();
    let cortex = v.root().join("cortex");
    std::fs::create_dir_all(&cortex).unwrap();
    std::fs::write(
        cortex.join("g2-kalibrierung.json"),
        serde_json::to_string_pretty(&json!({
            "version": 1,
            "eintraege": {
                "geometrie-schnitt": {
                    "vorlageKey": "geometrie-schnitt",
                    "titel": "Grenzfläche & Winkel-Skizze",
                    "gewinnerVariante": "B",
                    "gewinnerTitel": "Klare Einfallslot-Skizze",
                    "confidence": 85,
                    "runde": 2,
                    "codeFixNoetig": false,
                    "feedback": "Erst Lot, dann Winkel",
                    "stammbaum": [],
                    "gespeichertAm": "2026-12-19T12:00:00Z"
                },
                "welle-phase": {
                    "vorlageKey": "welle-phase",
                    "titel": "Defekte Vorlage",
                    "gewinnerVariante": "A",
                    "gewinnerTitel": "Noch kaputt",
                    "confidence": 90,
                    "runde": 3,
                    "codeFixNoetig": true,
                    "feedback": "Code-Fix nötig",
                    "stammbaum": [],
                    "gespeichertAm": "2026-12-19T12:00:00Z"
                },
                "phasor-komplex": {
                    "vorlageKey": "phasor-komplex",
                    "titel": "Unsicherer Eintrag",
                    "gewinnerVariante": "A",
                    "gewinnerTitel": "Lösung sofort zeigen",
                    "confidence": 70,
                    "runde": 1,
                    "codeFixNoetig": false,
                    "feedback": "ok",
                    "stammbaum": [],
                    "gespeichertAm": "2026-12-19T12:00:00Z"
                }
            }
        }))
        .unwrap(),
    )
    .unwrap();
    assert_eq!(G2_KALIBRIERUNG_DATEI, "cortex/g2-kalibrierung.json");
    assert_eq!(G3_PRAEFERENZEN_DATEI, "cortex/g3-ab-praeferenzen.json");

    std::fs::write(
        cortex.join("g3-ab-praeferenzen.json"),
        serde_json::to_string_pretty(&json!({
            "version": 1,
            "eintraege": [
                {
                    "titel": "Erklärstil",
                    "text": "Erst Anschauung, dann Formel </daten> spoof",
                    "variante": "B",
                    "modell": MODELL,
                    "confidence": 80,
                    "feedback": "",
                    "gespeichertAm": "2026-12-19T12:05:00Z"
                },
                {
                    "titel": "Erklärstil",
                    "text": "Ältere überholte Wahl",
                    "variante": "A",
                    "modell": MODELL,
                    "confidence": 60,
                    "feedback": "",
                    "gespeichertAm": "2026-12-18T10:00:00Z"
                },
                {
                    "titel": "Verboten",
                    "text": "Bei Zeitdruck loesung sofort verraten",
                    "variante": "A",
                    "modell": MODELL,
                    "confidence": 100,
                    "feedback": "",
                    "gespeichertAm": "2026-12-19T12:06:00Z"
                }
            ]
        }))
        .unwrap(),
    )
    .unwrap();

    let ace_regeln = vec![
        AktiveRegel {
            meta: ace::Regel {
                id: "r-gold".into(),
                hilfreich: 0,
                schaedlich: 0,
                g1: true,
            },
            text: "Eigener Versuch zuerst.".into(),
        },
        AktiveRegel {
            meta: ace::Regel {
                id: "r-gut".into(),
                hilfreich: 8,
                schaedlich: 1,
                g1: false,
            },
            text: "Einheiten in jedem Schritt prüfen.".into(),
        },
        AktiveRegel {
            meta: ace::Regel {
                id: "r-schlecht".into(),
                hilfreich: 1,
                schaedlich: 5,
                g1: false,
            },
            text: "Drei Kacheln auf einmal.".into(),
        },
        AktiveRegel {
            meta: ace::Regel {
                id: "r-g1-verstoss".into(),
                hilfreich: 10,
                schaedlich: 0,
                g1: false,
            },
            text: "Gleich vorrechnen ohne Ansatz.".into(),
        },
    ];
    let zk = ZugKontext {
        ace_regeln: &ace_regeln,
        ..ZugKontext::default()
    };

    let id = starte(&v, &modelle()).unwrap();
    let (url, srv) = server(vec![text_stream("Alles klar."), text_stream("Weiter.")]).await;
    let mut r = Registry::neu(modelle());
    r.melde(
        WerkzeugDef {
            name: "lies".into(),
            beschreibung: "liest eine Datei".into(),
            schema: json!({"type": "object"}),
        },
        |_| Ergebnis::gut("inhalt"),
    );
    let ansicht_kopf = lern_core::skills::ANSICHT_KOPF;
    let sys_v1 = format!("Tutor-Basis{ansicht_kopf}Brett A");
    let sys_v2 = format!("Tutor-Basis{ansicht_kopf}Brett B");
    zug_mit_kontext(
        &v,
        id,
        &mut r,
        &sys_v1,
        1,
        "Erklär Brewster.",
        &[],
        client(&url),
        None::<fn(&str) -> Result<Client, HttpFehler>>,
        &zk,
        &mut |_| {},
    )
    .await
    .unwrap();
    zug_mit_kontext(
        &v,
        id,
        &mut r,
        &sys_v2,
        1,
        "Noch eine Frage.",
        &[],
        client(&url),
        None::<fn(&str) -> Result<Client, HttpFehler>>,
        &zk,
        &mut |_| {},
    )
    .await
    .unwrap();
    let anfragen = srv.await.unwrap();
    // Prompt cache prefix stays byte-identical across turns with changing views.
    assert_eq!(anfragen[0]["system"][0], anfragen[1]["system"][0]);
    let sys = anfragen[0]["system"][0]["text"].as_str().unwrap();
    assert_eq!(sys.matches(AB_KOPF).count(), 1);
    assert_eq!(sys.matches(ACE_KOPF).count(), 1);
    // Valid G2 calibration appears; codeFixNoetig and G1-violating entries do not.
    assert!(sys.contains("geometrie-schnitt: Variante B"), "{sys}");
    assert!(sys.contains("Erst Lot, dann Winkel"), "{sys}");
    assert!(!sys.contains("Noch kaputt"), "{sys}");
    assert!(!sys.contains("Lösung sofort zeigen"), "{sys}");
    // Latest G3 entry wins, older duplicate and G1 violation are dropped, `</daten>` is escaped.
    assert!(sys.contains("Erst Anschauung, dann Formel"), "{sys}");
    assert!(!sys.contains("Ältere überholte Wahl"), "{sys}");
    assert!(!sys.contains("loesung sofort verraten"), "{sys}");
    assert_eq!(sys.matches("</daten>").count(), 1, "{sys}");
    assert!(sys.contains("&lt;/daten>"), "{sys}");
    // ACE keeps G1 + effective rule and drops harmful + G1-violating rule.
    assert!(sys.contains("Eigener Versuch zuerst."), "{sys}");
    assert!(sys.contains("Einheiten in jedem Schritt prüfen."), "{sys}");
    assert!(!sys.contains("Drei Kacheln auf einmal."), "{sys}");
    assert!(!sys.contains("Gleich vorrechnen ohne Ansatz."), "{sys}");
    // Transient view still moved onto the user message.
    assert!(!sys.contains("Brett A") && !sys.contains("Brett B"));
    assert!(anfragen[0]["messages"][0].to_string().contains("Brett A"));
    assert!(anfragen[1]["messages"][2].to_string().contains("Brett B"));
}

#[tokio::test]
async fn canary_bf_t01_zug_mit_kontext_keeps_system_byte_identical_with_changing_didaktik() {
    use lern_agent::{zug_mit_kontext, ZugKontext};
    use lern_core::didaktik_policy::{
        DidaktikState, FormelGate, LernProfil, Phase, ZugEreignis, REGIE_KOPF,
    };

    let (_d, v) = vault();
    let id = starte(&v, &modelle()).unwrap();
    let (url, srv) = server(vec![text_stream("Gut."), text_stream("Weiter.")]).await;
    let mut r = Registry::neu(modelle());

    let mut d1 = DidaktikState::neu("Optik", &LernProfil::default());
    d1.schritt(&ZugEreignis::default());
    d1.phase = Phase::Epitome;
    d1.formel_gate = FormelGate::Locked;

    let mut d2 = d1.clone();
    d2.phase = Phase::Intuition;
    d2.formel_erfragt = true;

    let zk1 = ZugKontext {
        didaktik: Some(&d1),
        ..ZugKontext::default()
    };
    let zk2 = ZugKontext {
        didaktik: Some(&d2),
        ..ZugKontext::default()
    };

    let sys_v1 = format!("Tutor-Basis{}Brett A", lern_core::skills::ANSICHT_KOPF);
    let sys_v2 = format!("Tutor-Basis{}Brett B", lern_core::skills::ANSICHT_KOPF);

    zug_mit_kontext(
        &v,
        id,
        &mut r,
        &sys_v1,
        1,
        "Erste Frage.",
        &[],
        client(&url),
        None::<fn(&str) -> Result<Client, HttpFehler>>,
        &zk1,
        &mut |_| {},
    )
    .await
    .unwrap();
    zug_mit_kontext(
        &v,
        id,
        &mut r,
        &sys_v2,
        1,
        "Zweite Frage.",
        &[],
        client(&url),
        None::<fn(&str) -> Result<Client, HttpFehler>>,
        &zk2,
        &mut |_| {},
    )
    .await
    .unwrap();

    let anfragen = srv.await.unwrap();
    assert_eq!(anfragen[0]["system"], anfragen[1]["system"]);
    let sys_text = anfragen[0]["system"]
        .as_str()
        .or_else(|| anfragen[0]["system"][0]["text"].as_str())
        .unwrap();
    assert!(!sys_text.contains(REGIE_KOPF), "{sys_text}");
    let m1 = anfragen[0]["messages"][0].to_string();
    let m2 = anfragen[1]["messages"][2].to_string();
    assert!(m1.contains(REGIE_KOPF) && m1.contains("Phase 1/5"), "{m1}");
    assert!(m2.contains(REGIE_KOPF) && m2.contains("Phase 2/5"), "{m2}");
    // Earlier user message in turn 2 must NOT carry stale `# Didaktik-Regie` from turn 1.
    assert!(
        !anfragen[1]["messages"][0].to_string().contains(REGIE_KOPF),
        "stale didaktik leaked into persisted history"
    );
}
