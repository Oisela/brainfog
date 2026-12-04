use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use chrono::{DateTime, FixedOffset};
use lern_core::bretter;
use lern_core::ki::{self, KiFehler};
use lern_core::log;
use lern_core::skills::{self, FREI};
use lern_core::Vault;
use lern_ki_http::{frei_zug, Gemini, GeminiKonfig, TutorFehler, FREI_MAX_TOKENS};
use lern_mcp::tutor::TutorKasten;
use serde_json::{json, Value};
use tokio::net::TcpListener;

use crate::server::{body, server};

const SCHLUESSEL: &str = "AIza-gemini-test-geheim";
const VERBINDUNG_ID: &str = "gemini-1";

fn sse_antwort(events: Vec<Value>) -> String {
    let mut s = String::new();
    for daten in events {
        s.push_str(&format!("data: {daten}\n\n"));
    }
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{s}",
        s.len()
    )
}

#[allow(clippy::too_many_arguments)]
fn werkzeug_runde(
    thought_text: &str,
    sig: &str,
    call_id: &str,
    name: &str,
    args: Value,
    prompt_tokens: u64,
    cached_tokens: u64,
    candidates_tokens: u64,
    thoughts_tokens: u64,
) -> String {
    sse_antwort(vec![json!({
        "candidates": [{
            "content": {
                "role": "model",
                "parts": [
                    {"text": thought_text, "thought": true},
                    {
                        "functionCall": {
                            "id": call_id,
                            "name": name,
                            "args": args,
                        },
                        "thoughtSignature": sig,
                    }
                ]
            },
            "finishReason": "STOP"
        }],
        "usageMetadata": {
            "promptTokenCount": prompt_tokens,
            "cachedContentTokenCount": cached_tokens,
            "candidatesTokenCount": candidates_tokens,
            "thoughtsTokenCount": thoughts_tokens,
        }
    })])
}

fn text_runde(
    chunks: &[&str],
    prompt_tokens: u64,
    cached_tokens: u64,
    candidates_tokens: u64,
    thoughts_tokens: u64,
) -> String {
    let mut ev = Vec::new();
    for (i, c) in chunks.iter().enumerate() {
        let mut obj = json!({
            "candidates": [{
                "content": {
                    "role": "model",
                    "parts": [{"text": c}]
                }
            }]
        });
        if i + 1 == chunks.len() {
            obj["candidates"][0]["finishReason"] = json!("STOP");
            obj["usageMetadata"] = json!({
                "promptTokenCount": prompt_tokens,
                "cachedContentTokenCount": cached_tokens,
                "candidatesTokenCount": candidates_tokens,
                "thoughtsTokenCount": thoughts_tokens,
            });
        }
        ev.push(obj);
    }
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
async fn gemini_generate_content_runs_free_tutor_whiteboard_and_logs_gemini_cost() {
    let (_d, v) = beispiel();
    let brett = bretter::anlegen(&v, "Elektrisches Feld", None, None, None).unwrap();

    let sig1 = "sig_block_1";
    let call1 = "gcall_block_1";

    let sig2 = "sig_graph_2";
    let call2 = "gcall_graph_2";

    let sig3 = "sig_frage_3";
    let call3 = "gcall_frage_3";

    let antworten = vec![
        werkzeug_runde(
            "Ich lege die Rechnung an.",
            sig1,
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
            80,
            20,
        ),
        werkzeug_runde(
            "Jetzt der Graph.",
            sig2,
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
            100,
            20,
        ),
        werkzeug_runde(
            "Nun eine Frage.",
            sig3,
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
            60,
            20,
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
            40,
            10,
        ),
    ];

    let (url, server) = server(antworten).await;
    let konfig = GeminiKonfig {
        basis_url: url,
        modell: "gemini-4-argon".into(),
        max_tokens: FREI_MAX_TOKENS,
        aufwand: None,
    };
    let client = Gemini::neu(SCHLUESSEL, konfig)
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
        let erste_zeile = roh.lines().next().unwrap_or("");
        assert!(
            erste_zeile
                .starts_with("POST /v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse "),
            "{erste_zeile}"
        );
        assert!(!erste_zeile.contains(SCHLUESSEL));
        assert!(kopf(roh).lines().any(|z| {
            z.split_once(':').is_some_and(|(k, w)| {
                k.eq_ignore_ascii_case("x-goog-api-key") && w.trim() == SCHLUESSEL
            })
        }));
        assert!(!body(roh).to_string().contains(SCHLUESSEL));
    }

    // Round 2 carries round 1 model parts verbatim (thought + thoughtSignature) and functionResponse.
    let b1 = body(&anfragen[1]);
    let c1 = b1["contents"].as_array().unwrap();
    assert_eq!(c1[1]["role"], "model");
    assert_eq!(
        c1[1]["parts"][0],
        json!({"text": "Ich lege die Rechnung an.", "thought": true})
    );
    assert_eq!(c1[1]["parts"][1]["thoughtSignature"], sig1);
    assert_eq!(c1[1]["parts"][1]["functionCall"]["id"], call1);
    assert_eq!(c1[2]["role"], "user");
    assert_eq!(c1[2]["parts"][0]["functionResponse"]["name"], "brett_block");
    assert_eq!(c1[2]["parts"][0]["functionResponse"]["id"], call1);

    // Round 4 carries all three previous model turns (with thoughtSignatures) and matching responses.
    let b3 = body(&anfragen[3]);
    let c3 = b3["contents"].as_array().unwrap();
    for (sig, call, name) in [
        (sig1, call1, "brett_block"),
        (sig2, call2, "brett_lege"),
        (sig3, call3, "frage_stellen"),
    ] {
        assert!(c3.iter().any(|m| {
            m["role"] == "model"
                && m["parts"]
                    .as_array()
                    .is_some_and(|ps| ps.iter().any(|p| p["thoughtSignature"] == sig))
        }));
        assert!(c3.iter().any(|m| {
            m["role"] == "user"
                && m["parts"].as_array().is_some_and(|ps| {
                    ps.iter().any(|p| {
                        p["functionResponse"]["name"] == name && p["functionResponse"]["id"] == call
                    })
                })
        }));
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
            && e.get("modell").and_then(Value::as_str) == Some("gemini-4-argon")
    }));

    // Cost verification: non-cached input at 4/M, cached read at 0.40/M (10%), output at 20/M.
    // r1: (800*4 + 200*0.4 + 100*20) = 5280 / 1e6
    // r2: (1000*4 + 500*0.4 + 120*20) = 6600 / 1e6
    // r3: (1000*4 + 1000*0.4 + 80*20) = 6000 / 1e6
    // r4: (1000*4 + 1500*0.4 + 50*20) = 5600 / 1e6 -> sum = 0.02348 USD
    let stand_budget = ki::budgetstand(&v).unwrap();
    let kosten_verbindung = stand_budget.ausgegeben_je_verbindung[VERBINDUNG_ID];
    assert!((kosten_verbindung - 0.02348).abs() < 1e-9);
    assert!((antwort.kosten_usd - 0.02348).abs() < 1e-9);
}

#[tokio::test]
async fn connection_budget_blocks_gemini_before_any_http_request() {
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

    let konfig = GeminiKonfig {
        basis_url: url,
        modell: "gemini-4-argon".into(),
        max_tokens: FREI_MAX_TOKENS,
        aufwand: None,
    };
    let client = Gemini::neu(SCHLUESSEL, konfig)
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
