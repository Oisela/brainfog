//! Tutor panel (T5) against a local stand-in for the Messages API: the cut
//! after three sentences, `zeige_applet` only from the catalog, the grey panel
//! and turns one after another.

use std::future::Future;
use std::path::Path;

use lern_core::ki::{self, OhneLektion};
use lern_core::lektion::Stufe;
use lern_core::lernen::{Aktion, GeteilteSitzung, Lernsitzung};
use lern_core::Vault;
use lern_ki_http::{
    tutor_zug, Anfrage, Antwort, Client, HttpFehler, Konfig, StopGrund, Transport, TutorFehler,
    TutorPanel, OHNE_BUDGET, OHNE_KEY, OHNE_VAULT,
};
use serde_json::{json, Value};

use crate::server::server;

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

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

fn start() -> Value {
    json!({"type": "message_start", "message": {"id": "msg_1", "model": "claude-haiku-5-5", "role": "assistant",
        "usage": {"input_tokens": 100, "output_tokens": 1}}})
}

fn text_stream(teile: &[&str]) -> String {
    let mut e = vec![
        start(),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
    ];
    for t in teile {
        e.push(json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": t}}));
    }
    e.push(json!({"type": "content_block_stop", "index": 0}));
    e.push(json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 30}}));
    e.push(json!({"type": "message_stop"}));
    sse(&e)
}

fn werkzeug_stream(name: &str, eingabe: &Value) -> String {
    sse(&[
        start(),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "toolu_1", "name": name, "input": {}}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": eingabe.to_string()}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 20}}),
        json!({"type": "message_stop"}),
    ])
}

fn client(url: &str) -> Client {
    Client::neu(
        "sk-test",
        Konfig {
            basis_url: url.into(),
            ..Konfig::default()
        },
    )
    .unwrap()
}

fn body(roh: &str) -> Value {
    serde_json::from_str(&roh[roh.find("\r\n\r\n").unwrap() + 4..]).unwrap()
}

fn kopiere(von: &Path, nach: &Path) {
    std::fs::create_dir_all(nach).unwrap();
    for e in std::fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        let ziel = nach.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &ziel);
        } else {
            std::fs::copy(e.path(), ziel).unwrap();
        }
    }
}

/// The example vault with `applet.js` next to the test applet's `meta.json`.
fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    kopiere(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault"),
        dir.path(),
    );
    let v = Vault::open(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    std::fs::write(v.path("applets/test-feder/applet.js"), "Kit.start({});\n").unwrap();
    (dir, v)
}

/// The example lesson at the key statement after the last question (no bet,
/// no open question), where the tutor may offer an applet at level C.
fn ohne_frage(v: &Vault, stufe: Stufe) -> Lernsitzung {
    let mut s = lektion(v, stufe);
    for _ in 0..6 {
        let stand = s
            .aktion(Aktion::Ueberspringen, std::time::Duration::ZERO)
            .unwrap();
        if stand.ansicht.phase == lern_core::ablauf::Phase::Kernaussage {
            return s;
        }
    }
    panic!("the example lesson did not reach Phase::Kernaussage");
}

/// The example lesson on its second step (Bewegungsgleichung: no bet, an
/// unsolved question).
fn lektion(v: &Vault, stufe: Stufe) -> Lernsitzung {
    let mut s = auf_der_wette(v, stufe);
    s.aktion(Aktion::Ueberspringen, std::time::Duration::ZERO)
        .unwrap();
    s
}

/// The example lesson on its first step, whose bet is still open.
fn auf_der_wette(v: &Vault, stufe: Stufe) -> Lernsitzung {
    let (mut s, _) = Lernsitzung::starte(
        v,
        LEKTION.parse().unwrap(),
        Some(stufe),
        std::time::Duration::ZERO,
    )
    .unwrap();
    s.aktion(Aktion::Ueberspringen, std::time::Duration::ZERO)
        .unwrap();
    s
}

#[tokio::test]
async fn long_answers_are_cut_after_three_sentences_while_streaming() {
    let (url, _server) = server(vec![text_stream(&[
        "Schau auf die Feder. Was zieht",
        " zurück? Denk an $F = -Dx$. Dann ist $\\omega = 2$",
        " und fertig.",
    ])])
    .await;
    let (_d, v) = vault();
    let mut gesehen = String::new();
    let a = tutor_zug(
        &client(&url),
        &v,
        &mut OhneLektion("K".into()),
        &ki::standard_prompt(),
        &[],
        "Hilfe",
        &mut |t: &str| gesehen.push_str(t),
    )
    .await
    .unwrap();
    assert_eq!(
        a.text,
        "Schau auf die Feder. Was zieht zurück? Denk an $F = -Dx$."
    );
    assert!(!gesehen.contains("omega"), "{gesehen}");
    assert_eq!(gesehen, a.text);
}

#[tokio::test]
async fn zeige_applet_offers_a_catalog_applet_as_a_button() {
    let (url, server) = server(vec![
        werkzeug_stream("zeige_applet", &json!({"key": "test-feder"})),
        text_stream(&["Was erwartest du bei doppelter Masse?"]),
    ])
    .await;
    let (_d, v) = vault();
    let lock = std::sync::Mutex::new(Some(ohne_frage(&v, Stufe::C)));
    let mut kern = GeteilteSitzung::neu(&lock).unwrap();
    let a = tutor_zug(
        &client(&url),
        &v,
        &mut kern,
        &ki::standard_prompt(),
        &[],
        "Kann ich das sehen?",
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    let applet = a.applet_angeboten.expect("offered");
    assert_eq!(applet.key, "test-feder");
    assert_eq!(a.hinweis_angeboten, None);
    assert_eq!(a.text, "Was erwartest du bei doppelter Masse?");

    let anfragen = server.await.unwrap();
    let werkzeuge = body(&anfragen[0])["tools"].clone();
    assert_eq!(werkzeuge[1]["name"], "zeige_applet");
    assert_eq!(
        werkzeuge[1]["input_schema"]["properties"]["key"]["enum"],
        json!(["test-feder"])
    );
    let ergebnis = &body(&anfragen[1])["messages"][2]["content"][0];
    assert_eq!(ergebnis["is_error"], false);
}

/// A text block, then a tool call, in one round.
fn text_und_werkzeug(text: &str, name: &str, eingabe: &Value) -> String {
    sse(&[
        start(),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
        json!({"type": "content_block_stop", "index": 0}),
        json!({"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_1", "name": name, "input": {}}}),
        json!({"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": eingabe.to_string()}}),
        json!({"type": "content_block_stop", "index": 1}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 20}}),
        json!({"type": "message_stop"}),
    ])
}

#[tokio::test]
async fn a_full_first_round_saves_the_second_and_keeps_the_offer() {
    let (url, server) = server(vec![text_und_werkzeug(
        "Eins. Zwei. Drei? Vier.",
        "zeige_applet",
        &json!({"key": "test-feder"}),
    )])
    .await;
    let (_d, v) = vault();
    let mut s = ohne_frage(&v, Stufe::C);
    let a = tutor_zug(
        &client(&url),
        &v,
        &mut s,
        &ki::standard_prompt(),
        &[],
        "Zeig mal",
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    assert_eq!(a.text, "Eins. Zwei. Drei?");
    assert_eq!(a.applet_angeboten.unwrap().key, "test-feder");
    assert_eq!(server.await.unwrap().len(), 1, "no second, paid round");
}

#[tokio::test]
async fn made_up_applets_and_level_a_get_nothing() {
    // Where the lesson keeps the picture or its values from the learner, the
    // tutor gets no applet either (`ki::applet_anbieten`).
    #[derive(Debug, Clone, Copy)]
    enum Wo {
        Abschluss,
        Wette,
        Frage,
    }
    for (stufe, key, wo) in [
        (Stufe::C, "../../geheim", Wo::Abschluss),
        (Stufe::A, "test-feder", Wo::Abschluss),
        // Sliders and values are hidden at level H.
        (Stufe::H, "test-feder", Wo::Abschluss),
        // An open bet: values must not be readable off any applet.
        (Stufe::C, "test-feder", Wo::Wette),
        // An unsolved question: the applet would give the answer away.
        (Stufe::C, "test-feder", Wo::Frage),
    ] {
        let (url, server) = server(vec![
            werkzeug_stream("zeige_applet", &json!({ "key": key })),
            text_stream(&["Was stellst du dir vor?"]),
        ])
        .await;
        let (_d, v) = vault();
        let lock = std::sync::Mutex::new(Some(match wo {
            Wo::Abschluss => ohne_frage(&v, stufe),
            Wo::Wette => auf_der_wette(&v, stufe),
            Wo::Frage => lektion(&v, stufe),
        }));
        // As in the app: asked live through the shared lesson.
        let mut s = GeteilteSitzung::neu(&lock).unwrap();
        let a = tutor_zug(
            &client(&url),
            &v,
            &mut s,
            &ki::standard_prompt(),
            &[],
            "Applet?",
            &mut |_: &str| {},
        )
        .await
        .unwrap();
        assert_eq!(a.applet_angeboten, None, "{stufe:?} {wo:?}");
        let ergebnis = &body(&server.await.unwrap()[1])["messages"][2]["content"][0];
        assert_eq!(ergebnis["is_error"], true, "{stufe:?} {wo:?}");
    }
}

#[tokio::test]
async fn without_applets_the_tool_is_not_offered() {
    let (url, server) = server(vec![text_stream(&["Und?"])]).await;
    let (_d, v) = vault();
    std::fs::remove_file(v.path("applets/test-feder/applet.js")).unwrap();
    tutor_zug(
        &client(&url),
        &v,
        &mut OhneLektion::default(),
        &ki::standard_prompt(),
        &[],
        "Frage",
        &mut |_: &str| {},
    )
    .await
    .unwrap();
    let werkzeuge = body(&server.await.unwrap()[0])["tools"].clone();
    assert_eq!(werkzeuge.as_array().unwrap().len(), 1);
}

#[test]
fn panel_is_grey_without_vault_key_or_budget() {
    let p = TutorPanel::neu();
    let (_d, v) = vault();
    let modell = lern_ki_http::STANDARD_MODELL;
    let max = lern_ki_http::STANDARD_MAX_TOKENS;

    let s = p.stand(None, true, None, modell, max);
    assert!(!s.bereit);
    assert_eq!(s.grund.as_deref(), Some(OHNE_VAULT));

    let s = p.stand(Some(&v), false, None, modell, max);
    assert!(!s.bereit);
    assert_eq!(s.grund.as_deref(), Some(OHNE_KEY));
    assert_eq!(s.budget.unwrap().budget_usd, ki::STANDARD_BUDGET_USD);

    let s = p.stand(Some(&v), true, None, modell, max);
    assert!(s.bereit, "{s:?}");
    assert_eq!(s.grund, None);

    // Less left than one call may cost at most.
    ki::setze_budget(&v, 0.0001).unwrap();
    let s = p.stand(Some(&v), true, None, modell, max);
    assert!(!s.bereit);
    assert_eq!(s.grund.as_deref(), Some(OHNE_BUDGET));

    // Flat-rate subscriptions ignore API budget exhaustion, but still require vault and credentials.
    ki::setze_budget(&v, 0.0).unwrap();
    let abo_bereit = p.stand_fuer(Some(&v), true, false, None, modell, max);
    assert!(abo_bereit.bereit, "{abo_bereit:?}");
    assert_eq!(abo_bereit.grund, None);
    assert_eq!(abo_bereit.budget, None);

    let abo_ohne_key = p.stand_fuer(Some(&v), false, false, None, modell, max);
    assert!(!abo_ohne_key.bereit);
    assert_eq!(abo_ohne_key.grund.as_deref(), Some(OHNE_KEY));
    assert_eq!(abo_ohne_key.budget, None);

    let abo_ohne_vault = p.stand_fuer(None, true, false, None, modell, max);
    assert!(!abo_ohne_vault.bereit);
    assert_eq!(abo_ohne_vault.grund.as_deref(), Some(OHNE_VAULT));
}

#[tokio::test]
async fn panel_keeps_the_history_of_its_lesson_only() {
    let (url, server) = server(vec![
        text_stream(&["Erste Antwort?"]),
        text_stream(&["Zweite Antwort?"]),
        text_stream(&["Neue Lektion?"]),
    ])
    .await;
    let (_d, v) = vault();
    let p = TutorPanel::neu();
    let c = client(&url);
    let prompt = ki::standard_prompt();
    let mut a = lektion(&v, Stufe::C);
    p.zug(&c, &v, &mut a, &prompt, "Eins", &mut |_: &str| {})
        .await
        .unwrap();
    p.zug(&c, &v, &mut a, &prompt, "Zwei", &mut |_: &str| {})
        .await
        .unwrap();
    let id = lern_core::ki::TutorKern::sitzung(&a);
    let s = p.stand(Some(&v), true, id, "claude-haiku-5-5", 1024);
    assert_eq!(s.verlauf.len(), 2);
    assert_eq!(s.verlauf[0].antwort, "Erste Antwort?");

    let mut b = lektion(&v, Stufe::C);
    p.zug(&c, &v, &mut b, &prompt, "Drei", &mut |_: &str| {})
        .await
        .unwrap();
    let anfragen = server.await.unwrap();
    assert_eq!(body(&anfragen[1])["messages"].as_array().unwrap().len(), 3);
    // The new lesson starts without the old exchanges.
    assert_eq!(body(&anfragen[2])["messages"].as_array().unwrap().len(), 1);
    // The old lesson's history is not shown for another session.
    assert!(p
        .stand(Some(&v), true, id, "claude-haiku-5-5", 1024)
        .verlauf
        .is_empty());
    let neu = lern_core::ki::TutorKern::sitzung(&b);
    assert_eq!(
        p.stand(Some(&v), true, neu, "claude-haiku-5-5", 1024)
            .verlauf
            .len(),
        1
    );
    // Another vault: nothing of the old exchanges stays.
    p.vergiss();
    assert!(p
        .stand(Some(&v), true, neu, "claude-haiku-5-5", 1024)
        .verlauf
        .is_empty());
}

/// The app shell awaits a turn inside an async command, which needs a `Send`
/// future; this is the same call it makes (shared lesson, sending closure).
#[test]
fn a_panel_turn_can_run_in_an_async_command() {
    fn send<F: Future + Send>(f: F) -> F {
        f
    }
    let (_d, v) = vault();
    let p = TutorPanel::neu();
    let lock = std::sync::Mutex::new(Some(lektion(&v, Stufe::C)));
    let mut kern = GeteilteSitzung::neu(&lock).unwrap();
    let c = client("http://127.0.0.1:9");
    let prompt = ki::standard_prompt();
    let kanal = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let mut senden = |t: &str| kanal.lock().unwrap().push_str(t);
    drop(send(p.zug(
        &c,
        &v,
        &mut kern,
        &prompt,
        "Frage",
        &mut senden,
    )));
}

/// Answers after giving way once, so a second turn can try to start meanwhile.
struct Langsam;

impl Transport for Langsam {
    fn modell(&self) -> &str {
        "claude-haiku-5-5"
    }

    fn max_tokens(&self) -> u32 {
        100
    }

    fn sende(
        &self,
        _anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        text("Und?");
        async {
            tokio::task::yield_now().await;
            Ok(Antwort {
                modell: "claude-haiku-5-5".into(),
                text: "Und?".into(),
                inhalt: vec![json!({"type": "text", "text": "Und?"})],
                werkzeug: None,
                stop: StopGrund::EndTurn,
                verbrauch: Default::default(),
            })
        }
    }
}

#[tokio::test]
async fn turns_run_one_after_another() {
    let (_d, v) = vault();
    let p = TutorPanel::neu();
    let prompt = ki::standard_prompt();
    let mut k1 = OhneLektion::default();
    let mut k2 = OhneLektion::default();
    let (mut t1, mut t2) = (|_: &str| {}, |_: &str| {});
    let (a, b) = tokio::join!(
        p.zug(&Langsam, &v, &mut k1, &prompt, "Eins", &mut t1),
        p.zug(&Langsam, &v, &mut k2, &prompt, "Zwei", &mut t2),
    );
    assert!(a.is_ok());
    assert!(matches!(b, Err(TutorFehler::Beschaeftigt)), "{b:?}");
    // Free again afterwards.
    assert!(p
        .zug(&Langsam, &v, &mut k1, &prompt, "Drei", &mut |_: &str| {})
        .await
        .is_ok());
}

struct HaengenderTransport;

impl Transport for HaengenderTransport {
    fn modell(&self) -> &str {
        "claude-opus-5-5"
    }
    fn max_tokens(&self) -> u32 {
        16_000
    }
    fn sende(
        &self,
        _anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl std::future::Future<Output = Result<Antwort, HttpFehler>> + Send {
        text(&"x".repeat(40));
        std::future::pending()
    }
}

#[tokio::test]
async fn a_dropped_transport_call_closes_its_reservation() {
    let (_d, v) = vault();
    let mut kern = OhneLektion::default();
    let prompt = ki::standard_prompt();
    let mut out = String::new();
    let mut zeigen = |s: &str| out.push_str(s);
    let lauf = tutor_zug(
        &HaengenderTransport,
        &v,
        &mut kern,
        &prompt,
        &[],
        "Hilfe",
        &mut zeigen,
    );
    tokio::select! {
        biased;
        _ = lauf => unreachable!("hängt"),
        () = tokio::task::yield_now() => {}
    }
    let ereignisse = lern_core::log::read_all(&v.path("ausgaben"))
        .unwrap()
        .events;
    assert_eq!(
        ereignisse.len(),
        2,
        "Reservierung wurde beim Drop geschlossen"
    );
    assert_eq!(ereignisse[1]["zustand"], "fertig");
    assert_eq!(ereignisse[1]["tokens_aus"], 10);
}

#[tokio::test]
async fn canary_bf_t01_tutor_zug_system_stays_byte_identical_across_changing_context() {
    let (_d, v) = vault();
    let (url, srv) = server(vec![text_stream(&["Gut."]), text_stream(&["Weiter."])]).await;
    let c = client(&url);
    let prompt = ki::standard_prompt();
    let mut s1 = lektion(&v, Stufe::A);
    let mut s2 = ohne_frage(&v, Stufe::A);
    assert_ne!(
        lern_core::ki::TutorKern::kontext(&s1),
        lern_core::ki::TutorKern::kontext(&s2)
    );

    tutor_zug(&c, &v, &mut s1, &prompt, &[], "Frage 1?", &mut |_| {})
        .await
        .unwrap();
    tutor_zug(&c, &v, &mut s2, &prompt, &[], "Frage 2?", &mut |_| {})
        .await
        .unwrap();

    let anfragen = srv.await.unwrap();
    assert_eq!(anfragen.len(), 2);
    let b1 = body(&anfragen[0]);
    let b2 = body(&anfragen[1]);
    assert_eq!(b1["system"], b2["system"], "system must be byte-identical");
    assert!(b1["messages"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()
        .to_string()
        .contains("Was der Lernende gerade sieht"));
    assert!(b2["messages"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()
        .to_string()
        .contains("Was der Lernende gerade sieht"));
}
