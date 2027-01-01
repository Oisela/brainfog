use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, FixedOffset};
use lern_core::bretter;
use lern_core::dialog::{Bitte, Nachricht, Rolle, Teil, Wahl, WerkzeugAufruf, WerkzeugDef};
use lern_core::ki::{self, KiFehler};
use lern_core::korrektur::FOTO_TOKENS;
use lern_core::log;
use lern_core::skills::{self, FREI};
use lern_core::Vault;
use lern_ki_http::{
    bitte_aus, frei_zug, Anbieter, OpenAi, OpenAiKonfig, OpenAiSammler, TutorFehler, Vorab,
    FREI_MAX_TOKENS,
};
use lern_mcp::tutor::TutorKasten;
use serde_json::{json, Value};
use tokio::net::TcpListener;

use crate::server::{body, server};

const SCHLUESSEL: &str = "sk-openai-test-geheim";
const VERBINDUNG_ID: &str = "chatgpt-1";

fn sse_antwort(events: Vec<(&str, Value)>) -> String {
    let mut s = String::new();
    for (typ, daten) in events {
        s.push_str(&format!("event: {typ}\ndata: {daten}\n\n"));
    }
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{s}",
        s.len()
    )
}

#[allow(clippy::too_many_arguments)]
fn werkzeug_runde(
    rs_id: &str,
    enc: &str,
    call_id: &str,
    name: &str,
    args: Value,
    input_tokens: u64,
    cached_tokens: u64,
    output_tokens: u64,
) -> String {
    sse_antwort(vec![
        (
            "response.created",
            json!({"response": {"model": "gpt-6.1-sol"}}),
        ),
        (
            "response.output_item.done",
            json!({"item": {"type": "reasoning", "id": rs_id, "encrypted_content": enc}}),
        ),
        (
            "response.output_item.done",
            json!({
                "item": {
                    "type": "function_call",
                    "id": format!("fc_{call_id}"),
                    "call_id": call_id,
                    "name": name,
                    "arguments": args.to_string(),
                }
            }),
        ),
        (
            "response.completed",
            json!({
                "response": {
                    "model": "gpt-6.1-sol",
                    "usage": {
                        "input_tokens": input_tokens,
                        "input_tokens_details": {"cached_tokens": cached_tokens},
                        "output_tokens": output_tokens,
                    }
                }
            }),
        ),
    ])
}

fn text_runde(
    chunks: &[&str],
    input_tokens: u64,
    cached_tokens: u64,
    output_tokens: u64,
) -> String {
    let mut ev: Vec<(&str, Value)> = vec![(
        "response.created",
        json!({"response": {"model": "gpt-6.1-sol"}}),
    )];
    let mut gesamt = String::new();
    for c in chunks {
        gesamt.push_str(c);
        ev.push(("response.output_text.delta", json!({"delta": c})));
    }
    ev.push((
        "response.output_item.done",
        json!({
            "item": {
                "type": "message",
                "role": "assistant",
                "content": [{"type": "output_text", "text": gesamt}]
            }
        }),
    ));
    ev.push((
        "response.completed",
        json!({
            "response": {
                "model": "gpt-6.1-sol",
                "usage": {
                    "input_tokens": input_tokens,
                    "input_tokens_details": {"cached_tokens": cached_tokens},
                    "output_tokens": output_tokens,
                }
            }
        }),
    ));
    sse_antwort(ev)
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

fn beispiel() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let quelle = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&quelle, dir.path());
    let v = Vault::open(dir.path()).unwrap();
    v.set_device("test").unwrap();
    (dir, v)
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap()
}

fn kopf(roh: &str) -> &str {
    &roh[..roh.find("\r\n\r\n").unwrap()]
}

#[tokio::test]
async fn openai_responses_runs_free_tutor_whiteboard_and_logs_gpt_cost() {
    let (_d, v) = beispiel();
    let brett = bretter::anlegen(&v, "Elektrisches Feld", None, None, None).unwrap();

    let rs1 = "rs_block_1";
    let enc1 = "enc_payload_block_1";
    let call1 = "call_block_1";

    let rs2 = "rs_graph_2";
    let enc2 = "enc_payload_graph_2";
    let call2 = "call_graph_2";

    let rs3 = "rs_frage_3";
    let enc3 = "enc_payload_frage_3";
    let call3 = "call_frage_3";

    let antworten = vec![
        werkzeug_runde(
            rs1,
            enc1,
            call1,
            "brett_block",
            json!({
                "brett": brett.id,
                "block": {
                    "art": "frei",
                    "thema": "Feldstärke",
                    "schritte": [{"kachel": 1, "satz": "Wir formen nach der Kraft um."}]
                },
                "elemente": [{
                    "art": "rechnung",
                    "x": 0.0,
                    "y": 0.0,
                    "zeilen": [
                        {"herkunft": "hergeleitet", "links": "$E$", "rechts": "$F / q$"},
                        {"herkunft": "hergeleitet", "links": "$F$", "rechts": "$q \\cdot E$"},
                        {"herkunft": "hergeleitet", "links": "$F$", "rechts": "$2\\,\\text{N}$", "warum": "einsetzen"}
                    ]
                }]
            }),
            1_000,
            200,
            100,
        ),
        werkzeug_runde(
            rs2,
            enc2,
            call2,
            "brett_lege",
            json!({
                "brett": brett.id,
                "elemente": [{
                    "art": "graph",
                    "x": 8.0,
                    "y": 0.0,
                    "b": 8.0,
                    "h": 6.0,
                    "titel": "Kraftverlauf",
                    "funktionen": [{"ausdruck": "2*x", "name": "F(q)"}],
                    "x_achse": {"von": 0.0, "bis": 5.0, "name": "Ladung q", "einheit": "C"},
                    "y_achse": {"von": 0.0, "bis": 10.0, "name": "Kraft F", "einheit": "N"}
                }]
            }),
            1_500,
            500,
            120,
        ),
        werkzeug_runde(
            rs3,
            enc3,
            call3,
            "frage_stellen",
            json!({
                "brett": brett.id,
                "text": "Welche Einheit hat die elektrische Feldstärke?",
                "optionen": [{"text": "N/C"}, {"text": "J/s"}, {"text": "kg*m"}],
                "richtig": 0
            }),
            2_000,
            1_000,
            80,
        ),
        text_runde(
            &[
                "Schau ",
                "dir ",
                "die ",
                "Rechnung ",
                "und ",
                "den ",
                "Graphen ",
                "an.",
            ],
            2_500,
            1_500,
            50,
        ),
    ];

    let (url, server) = server(antworten).await;
    let konfig = OpenAiKonfig {
        basis_url: url,
        modell: "gpt-6.1-sol".into(),
        max_tokens: FREI_MAX_TOKENS,
        abo: false,
        aufwand: None,
        chat: false,
    };
    let client = OpenAi::neu(SCHLUESSEL, konfig)
        .unwrap()
        .mit_verbindung(Some(VERBINDUNG_ID.into()));

    let wahl = skills::waehle(FREI);
    let mut kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
    let mut stuecke = Vec::new();
    let antwort = frei_zug(
        &client,
        &v,
        &mut kasten,
        &wahl,
        "Hilfe zur Feldstärke",
        &[],
        "Zeig mir Kraft und Feldstärke.",
        None,
        &mut |t| stuecke.push(t.to_string()),
    )
    .await
    .unwrap();

    assert_eq!(
        stuecke,
        [
            "Schau ",
            "dir ",
            "die ",
            "Rechnung ",
            "und ",
            "den ",
            "Graphen ",
            "an."
        ]
    );
    assert_eq!(antwort.text, "Schau dir die Rechnung und den Graphen an.");

    let stand = bretter::lesen(&v, &brett.id).unwrap();
    let rechnung = stand
        .elemente
        .iter()
        .find(|el| el.element.get("art").and_then(Value::as_str) == Some("rechnung"))
        .expect("Rechnung auf dem Brett");
    assert_eq!(rechnung.element["zeilen"].as_array().unwrap().len(), 3);

    let graph = stand
        .elemente
        .iter()
        .find(|el| el.element.get("art").and_then(Value::as_str) == Some("graph"))
        .expect("Graph auf dem Brett");
    assert_eq!(
        graph.element["x_achse"],
        json!({"von": 0.0, "bis": 5.0, "name": "Ladung q", "einheit": "C"})
    );
    assert_eq!(
        graph.element["y_achse"],
        json!({"von": 0.0, "bis": 10.0, "name": "Kraft F", "einheit": "N"})
    );

    let protokoll = bretter::protokoll::lesen(&v, Some(&brett.id)).unwrap();
    let frage = protokoll
        .iter()
        .find(|e| e.get("art").and_then(Value::as_str) == Some("wb_frage"))
        .expect("frage_stellen schreibt wb_frage ins Brett-Protokoll");
    assert_eq!(
        frage["text"],
        "Welche Einheit hat die elektrische Feldstärke?"
    );
    let mut texte: Vec<&str> = frage["optionen"]
        .as_array()
        .unwrap()
        .iter()
        .map(|o| o["text"].as_str().unwrap())
        .collect();
    let richtig = frage["richtig"][0].as_u64().unwrap() as usize;
    assert_eq!(frage["optionen"][richtig]["text"], "N/C");
    texte.sort_unstable();
    assert_eq!(texte, ["J/s", "N/C", "kg*m"]);

    let anfragen = server.await.unwrap();
    assert_eq!(anfragen.len(), 4);
    for roh in &anfragen {
        assert!(roh.starts_with("POST /v1/responses "));
        assert!(kopf(roh).lines().any(|z| {
            z.split_once(':').is_some_and(|(k, w)| {
                k.eq_ignore_ascii_case("authorization")
                    && w.trim() == format!("Bearer {SCHLUESSEL}")
            })
        }));
        assert!(!body(roh).to_string().contains(SCHLUESSEL));
    }

    // Round 2 carries round 1 reasoning + function_call + function_call_output.
    let b1 = body(&anfragen[1]);
    let in1 = b1["input"].as_array().unwrap();
    assert!(in1.contains(&json!({"type": "reasoning", "id": rs1, "encrypted_content": enc1})));
    assert!(in1.iter().any(|it| {
        it["type"] == "function_call" && it["call_id"] == call1 && it["name"] == "brett_block"
    }));
    assert!(in1
        .iter()
        .any(|it| it["type"] == "function_call_output" && it["call_id"] == call1));

    // Round 4 carries all three previous reasoning items and matching call_ids.
    let b3 = body(&anfragen[3]);
    let in3 = b3["input"].as_array().unwrap();
    for (rs, enc, call) in [(rs1, enc1, call1), (rs2, enc2, call2), (rs3, enc3, call3)] {
        assert!(in3.contains(&json!({"type": "reasoning", "id": rs, "encrypted_content": enc})));
        assert!(in3
            .iter()
            .any(|it| it["type"] == "function_call_output" && it["call_id"] == call));
    }

    // ausgaben/ records one open reservation and one settled entry per round.
    let ausgaben = log::read_all(&v.path("ausgaben")).unwrap();
    let fertige: Vec<ki::Aufruf> = ausgaben
        .events
        .iter()
        .filter(|e| e.get("zustand").and_then(Value::as_str) == Some("fertig"))
        .cloned()
        .map(|e| serde_json::from_value(Value::Object(e)).unwrap())
        .collect();
    assert_eq!(fertige.len(), 4);
    assert!(ausgaben.events.iter().all(|e| {
        e.get("verbindung").and_then(Value::as_str) == Some(VERBINDUNG_ID)
            && e.get("modell").and_then(Value::as_str) == Some("gpt-6.1-sol")
    }));

    // Cost verification: non-cached input at 2/M, cached read at 0.20/M (10%), output at 10/M.
    // r1: (800*2 + 200*0.2 + 100*10) = 2640 / 1e6
    // r2: (1000*2 + 500*0.2 + 120*10) = 3300 / 1e6
    // r3: (1000*2 + 1000*0.2 + 80*10) = 3000 / 1e6
    // r4: (1000*2 + 1500*0.2 + 50*10) = 2800 / 1e6 -> sum = 0.01174 USD
    let stand_budget = ki::budgetstand(&v).unwrap();
    let kosten_verbindung = stand_budget.ausgegeben_je_verbindung[VERBINDUNG_ID];
    assert!((kosten_verbindung - 0.01174).abs() < 1e-9);
    assert!((antwort.kosten_usd - 0.01174).abs() < 1e-9);
}

#[tokio::test]
async fn connection_budget_blocks_openai_before_any_http_request() {
    let (_d, v) = beispiel();
    ki::setze_budget_verbindung(&v, VERBINDUNG_ID, Some(0.0001)).unwrap();

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let anfragen = Arc::new(AtomicUsize::new(0));
    let anfragen_srv = Arc::clone(&anfragen);
    let srv = tokio::spawn(async move {
        while listener.accept().await.is_ok() {
            anfragen_srv.fetch_add(1, Ordering::SeqCst);
        }
    });

    let konfig = OpenAiKonfig {
        basis_url: url,
        modell: "gpt-6.1-sol".into(),
        max_tokens: FREI_MAX_TOKENS,
        abo: false,
        aufwand: None,
        chat: false,
    };
    let client = OpenAi::neu(SCHLUESSEL, konfig)
        .unwrap()
        .mit_verbindung(Some(VERBINDUNG_ID.into()));

    let wahl = skills::waehle(FREI);
    let mut kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
    let mut still = |_: &str| {};
    let err = frei_zug(
        &client,
        &v,
        &mut kasten,
        &wahl,
        "Kontext",
        &[],
        "Hallo",
        None,
        &mut still,
    )
    .await
    .unwrap_err();

    srv.abort();
    assert!(matches!(
        err,
        TutorFehler::Ki(KiFehler::BudgetVerbindung { .. })
    ));
    assert_eq!(anfragen.load(Ordering::SeqCst), 0);
}

#[test]
fn prompt_cache_key_is_stable_across_turns_and_omitted_for_single_turn_without_tools() {
    let einzelzug = Bitte {
        system: "Du bist ein Tutor für Mechanik.".into(),
        nachrichten: vec![Nachricht::nutzer("Was ist ein Impuls?")],
        werkzeuge: vec![],
        wahl: Wahl::Auto,
    };
    let body_einzel = bitte_aus(&einzelzug, "gpt-6.1-sol", 512);
    assert!(body_einzel.get("prompt_cache_key").is_none());

    let mit_werkzeug = Bitte {
        werkzeuge: vec![WerkzeugDef {
            name: "brett_block".into(),
            beschreibung: "Schreibt einen Block.".into(),
            schema: json!({"type": "object"}),
        }],
        ..einzelzug.clone()
    };
    let key_werkzeug = bitte_aus(&mit_werkzeug, "gpt-6.1-sol", 512)["prompt_cache_key"]
        .as_str()
        .expect("prompt_cache_key expected when tools are present")
        .to_string();
    assert!(key_werkzeug.starts_with("bf-"));
    assert_eq!(key_werkzeug.len(), 3 + 16);

    let mehrzug = Bitte {
        nachrichten: vec![
            Nachricht::nutzer("Was ist ein Impuls?"),
            Nachricht::modell("Impuls ist Masse mal Geschwindigkeit."),
            Nachricht::nutzer("Und die Einheit?"),
        ],
        ..einzelzug.clone()
    };
    let key_mehrzug = bitte_aus(&mehrzug, "gpt-6.1-sol", 512)["prompt_cache_key"]
        .as_str()
        .expect("prompt_cache_key expected for multi-turn conversation")
        .to_string();
    assert_eq!(key_mehrzug, key_werkzeug);

    let anderes_system = Bitte {
        system: "Du bist ein Tutor für Optik.".into(),
        ..mehrzug
    };
    let key_anders = bitte_aus(&anderes_system, "gpt-6.1-sol", 512)["prompt_cache_key"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(key_anders, key_mehrzug);
}

#[tokio::test]
async fn vorab_streams_brett_block_deltas_before_output_item_done_and_ignores_other_tools() {
    fn sse_zeile(typ: &str, data: Value) -> Vec<u8> {
        format!("event: {typ}\ndata: {data}\n\n").into_bytes()
    }

    let gesehen = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
    let g = Arc::clone(&gesehen);
    let hook: Vorab = Arc::new(move |id: &str, json: &str| {
        g.lock().unwrap().push((id.to_string(), json.to_string()));
    });

    let mut sammler = OpenAiSammler::neu("gpt-6.1-sol", 1024).mit_vorab(Some(Arc::clone(&hook)));
    let mut nichts = |_: &str| {};

    // Non-brett_block tool call: deltas must not reach `vorab`.
    sammler
        .stueck(
            &sse_zeile(
                "response.output_item.added",
                json!({"item": {"type": "function_call", "id": "fc_other", "call_id": "call_other", "name": "brett_lege", "arguments": ""}}),
            ),
            &mut nichts,
        )
        .unwrap();
    sammler
        .stueck(
            &sse_zeile(
                "response.function_call_arguments.delta",
                json!({"item_id": "fc_other", "delta": "{\"a\":1}"}),
            ),
            &mut nichts,
        )
        .unwrap();

    // Missing or unknown item_id must be ignored safely.
    sammler
        .stueck(
            &sse_zeile(
                "response.function_call_arguments.delta",
                json!({"delta": "{\"ignored\":true}"}),
            ),
            &mut nichts,
        )
        .unwrap();
    sammler
        .stueck(
            &sse_zeile(
                "response.function_call_arguments.delta",
                json!({"item_id": "fc_unbekannt", "delta": "{\"ignored\":true}"}),
            ),
            &mut nichts,
        )
        .unwrap();
    assert!(gesehen.lock().unwrap().is_empty());

    // `brett_block` tool call: empty delta is ignored, non-empty deltas feed `vorab` before `output_item.done`.
    sammler
        .stueck(
            &sse_zeile(
                "response.output_item.added",
                json!({"item": {"type": "function_call", "id": "fc_bb", "call_id": "call_bb", "name": "brett_block", "arguments": ""}}),
            ),
            &mut nichts,
        )
        .unwrap();
    sammler
        .stueck(
            &sse_zeile(
                "response.function_call_arguments.delta",
                json!({"item_id": "fc_bb", "delta": ""}),
            ),
            &mut nichts,
        )
        .unwrap();
    assert!(gesehen.lock().unwrap().is_empty());

    sammler
        .stueck(
            &sse_zeile(
                "response.function_call_arguments.delta",
                json!({"item_id": "fc_bb", "delta": "{\"block\":"}),
            ),
            &mut nichts,
        )
        .unwrap();
    sammler
        .stueck(
            &sse_zeile(
                "response.function_call_arguments.delta",
                json!({"item_id": "fc_bb", "delta": "{\"art\":\"frei\"}}"}),
            ),
            &mut nichts,
        )
        .unwrap();

    // Must already have fired before `response.output_item.done`.
    assert_eq!(
        *gesehen.lock().unwrap(),
        vec![
            ("call_bb".to_string(), "{\"block\":".to_string()),
            (
                "call_bb".to_string(),
                "{\"block\":{\"art\":\"frei\"}}".to_string()
            ),
        ]
    );

    sammler
        .stueck(
            &sse_zeile(
                "response.output_item.done",
                json!({"item": {"type": "function_call", "id": "fc_bb", "call_id": "call_bb", "name": "brett_block", "arguments": "{\"block\":{\"art\":\"frei\"}}"}}),
            ),
            &mut nichts,
        )
        .unwrap();
    sammler
        .stueck(
            &sse_zeile(
                "response.completed",
                json!({"response": {"model": "gpt-6.1-sol", "usage": {"input_tokens": 10, "output_tokens": 5}}}),
            ),
            &mut nichts,
        )
        .unwrap();
    let zug = sammler.ende().unwrap();
    assert_eq!(zug.aufrufe.len(), 1);
    assert_eq!(zug.aufrufe[0].name, "brett_block");
    assert_eq!(zug.aufrufe[0].eingabe, json!({"block": {"art": "frei"}}));

    // Also verify `OpenAi::mit_vorab` wires the hook end-to-end through `sende_bitte`.
    let sse = sse_antwort(vec![
        (
            "response.created",
            json!({"response": {"model": "gpt-6.1-sol"}}),
        ),
        (
            "response.output_item.added",
            json!({"item": {"type": "function_call", "id": "fc_live", "call_id": "call_live", "name": "brett_block", "arguments": ""}}),
        ),
        (
            "response.function_call_arguments.delta",
            json!({"item_id": "fc_live", "delta": "{\"a\":"}),
        ),
        (
            "response.function_call_arguments.delta",
            json!({"item_id": "fc_live", "delta": "1}"}),
        ),
        (
            "response.output_item.done",
            json!({"item": {"type": "function_call", "id": "fc_live", "call_id": "call_live", "name": "brett_block", "arguments": "{\"a\":1}"}}),
        ),
        (
            "response.completed",
            json!({"response": {"model": "gpt-6.1-sol", "usage": {"input_tokens": 10, "output_tokens": 5}}}),
        ),
    ]);
    let (url, srv) = server(vec![sse]).await;
    gesehen.lock().unwrap().clear();
    let client = OpenAi::neu(
        SCHLUESSEL,
        OpenAiKonfig {
            basis_url: url,
            ..OpenAiKonfig::default()
        },
    )
    .unwrap()
    .mit_vorab(hook);
    let bitte = Bitte {
        system: "Tutor".into(),
        nachrichten: vec![Nachricht::nutzer("Zeichne einen Block")],
        werkzeuge: vec![],
        wahl: Wahl::Auto,
    };
    let zug = client.sende_bitte(&bitte, &mut nichts).await.unwrap();
    let _ = srv.await.unwrap();
    assert_eq!(zug.aufrufe.len(), 1);
    assert_eq!(
        *gesehen.lock().unwrap(),
        vec![
            ("call_live".to_string(), "{\"a\":".to_string()),
            ("call_live".to_string(), "{\"a\":1}".to_string()),
        ]
    );
}

#[test]
fn schaetze_bitte_counts_text_tools_and_images_without_base64_inflation() {
    let client = OpenAi::neu(SCHLUESSEL, OpenAiKonfig::default()).unwrap();

    let basis = Bitte {
        system: "Du bist ein Tutor für Physik.".into(),
        nachrichten: vec![Nachricht::nutzer("Erkläre das zweite Newtonsche Gesetz.")],
        werkzeuge: vec![],
        wahl: Wahl::Auto,
    };
    let basis_tokens = client.schaetze_bitte(&basis);
    assert!(basis_tokens > 0);

    let mit_werkzeug = Bitte {
        werkzeuge: vec![WerkzeugDef {
            name: "brett_block".into(),
            beschreibung: "Schreibt einen neuen Rechenblock auf das Brett.".into(),
            schema: json!({
                "type": "object",
                "properties": {
                    "brett": {"type": "string"},
                    "block": {"type": "object"}
                }
            }),
        }],
        ..basis.clone()
    };
    assert!(client.schaetze_bitte(&mit_werkzeug) > basis_tokens);

    let mut mit_bild = basis.clone();
    mit_bild.nachrichten.push(Nachricht {
        rolle: Rolle::Nutzer,
        teile: vec![Teil::Bild {
            medientyp: "image/png".into(),
            daten: "A".repeat(120_000),
        }],
        roh: None,
    });
    assert_eq!(client.schaetze_bitte(&mit_bild), basis_tokens + FOTO_TOKENS);

    let mut mit_verlauf = basis.clone();
    mit_verlauf.nachrichten.push(Nachricht {
        rolle: Rolle::Modell,
        teile: vec![Teil::Aufruf(WerkzeugAufruf {
            id: "call_1".into(),
            name: "brett_block".into(),
            eingabe: json!({"thema": "Mechanik", "schritte": [1, 2, 3]}),
        })],
        roh: None,
    });
    mit_verlauf.nachrichten.push(Nachricht {
        rolle: Rolle::Nutzer,
        teile: vec![Teil::Ergebnis {
            id: "call_1".into(),
            text: "ok: Block wurde angelegt".into(),
            fehler: false,
        }],
        roh: None,
    });
    assert!(client.schaetze_bitte(&mit_verlauf) > basis_tokens);
}
