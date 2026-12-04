use std::path::Path;

use chrono::{DateTime, FixedOffset};
use lern_core::bretter;
use lern_core::ki;
use lern_core::log;
use lern_core::skills::{self, FREI};
use lern_core::Vault;
use lern_ki_http::{
    code_tauschen, frei_zug, gueltiges_token, token_erneuern, ChatGptToken, OpenAi, OpenAiKonfig,
    FREI_MAX_TOKENS,
};
use lern_mcp::tutor::TutorKasten;
use serde_json::{json, Value};

use crate::server::{body, server};

const OAUTH_TOKEN: &str = "oauth-access-geheim-99";

fn json_ok(v: Value) -> String {
    let s = v.to_string();
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{s}",
        s.len()
    )
}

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
async fn oauth_exchange_checks_scope_and_refresh_updates_token() {
    let (url, srv) = server(vec![
        json_ok(json!({
            "access_token": "at_1",
            "id_token": "kopf.eyJlbWFpbCI6ImFAYi5vcmcifQ.sig",
            "refresh_token": "rt_1",
            "expires_in": 3600,
            "scope": "openid offline_access chatgpt.tokens.use.direct",
            "client_id": "cid_issued"
        })),
        json_ok(json!({
            "access_token": "at_ohne_scope",
            "refresh_token": "rt_ohne",
            "expires_in": 3600,
            "scope": "openid profile"
        })),
        json_ok(json!({
            "access_token": "at_2",
            "refresh_token": "rt_2",
            "expires_in": 7200
        })),
    ])
    .await;

    let tok = code_tauschen(
        &url,
        "code_xyz",
        "http://127.0.0.1:4321/auth/callback",
        "ver_abc",
        "cid_issued",
    )
    .await
    .unwrap();
    assert_eq!(tok.access_token, "at_1");
    assert_eq!(tok.refresh_token, "rt_1");
    assert_eq!(tok.client_id, "cid_issued");
    assert_eq!(tok.email.as_deref(), Some("a@b.org"));

    // Missing `chatgpt.tokens.use.direct` fails cleanly without leaking tokens.
    let err = code_tauschen(
        &url,
        "code_bad",
        "http://127.0.0.1:4321/auth/callback",
        "ver_abc",
        "cid_issued",
    )
    .await
    .unwrap_err();
    assert!(
        err.to_string().contains("chatgpt.tokens.use.direct"),
        "{err}"
    );
    assert!(!err.to_string().contains("at_ohne_scope"));

    // Not expiring soon: returned as-is without calling the server.
    let noch_gut = ChatGptToken {
        expires_at: 2_000_000_000,
        ..tok.clone()
    };
    let (gleiches, erneuert) = gueltiges_token(&url, &noch_gut, 2_000_000_000 - 120)
        .await
        .unwrap();
    assert!(!erneuert);
    assert_eq!(gleiches.access_token, "at_1");

    // Expiring within 60s: refreshes via token endpoint.
    let (neu, erneuert) = gueltiges_token(&url, &noch_gut, 2_000_000_000 - 30)
        .await
        .unwrap();
    assert!(erneuert);
    assert_eq!(neu.access_token, "at_2");
    assert_eq!(neu.refresh_token, "rt_2");
    assert_eq!(neu.client_id, "cid_issued");
    assert_eq!(
        neu.email.as_deref(),
        Some("a@b.org"),
        "kept across a refresh"
    );

    let anfragen = srv.await.unwrap();
    assert_eq!(anfragen.len(), 3);
    assert!(anfragen[0].starts_with("POST /api/accounts/oauth/token "));
    let b0 = &anfragen[0][anfragen[0].find("\r\n\r\n").unwrap() + 4..];
    assert!(b0.contains("grant_type=authorization_code"));
    assert!(b0.contains("code=code_xyz"));
    assert!(b0.contains("code_verifier=ver_abc"));
    assert!(b0.contains("client_id=cid_issued"));
    let b2 = &anfragen[2][anfragen[2].find("\r\n\r\n").unwrap() + 4..];
    assert!(b2.contains("grant_type=refresh_token"));
    assert!(b2.contains("refresh_token=rt_1"));
    assert!(b2.contains("client_id=cid_issued"));

    // Direct refresh keeps type ergonomics checked too.
    let _ = token_erneuern;
}

#[tokio::test]
async fn free_tutor_with_chatgpt_abo_sends_bearer_token_and_writes_no_expenses() {
    let (_d, v) = beispiel();
    // Even with zero API budget, a subscription turn runs and logs nothing in ausgaben/.
    ki::setze_budget(&v, 0.0).unwrap();
    let brett = bretter::anlegen(&v, "Abo-Whiteboard", None, None, None).unwrap();

    let antworten = vec![
        sse_antwort(vec![
            (
                "response.created",
                json!({"response": {"model": "gpt-6.1-sol"}}),
            ),
            (
                "response.output_item.done",
                json!({
                    "item": {
                        "type": "function_call",
                        "id": "fc_1",
                        "call_id": "call_1",
                        "name": "brett_block",
                        "arguments": json!({
                            "brett": brett.id,
                            "block": {
                                "art": "frei",
                                "thema": "Impuls",
                                "schritte": [{"kachel": 1, "satz": "Der Impuls bleibt erhalten."}]
                            },
                            "elemente": [{
                                "art": "rechnung",
                                "x": 0.0,
                                "y": 0.0,
                                "zeilen": [{"links": "$p$", "rechts": "$m \\cdot v$"}]
                            }]
                        }).to_string(),
                    }
                }),
            ),
            (
                "response.completed",
                json!({"response": {"model": "gpt-6.1-sol"}}),
            ),
        ]),
        sse_antwort(vec![
            (
                "response.created",
                json!({"response": {"model": "gpt-6.1-sol"}}),
            ),
            (
                "response.output_text.delta",
                json!({"delta": "Hier steht die Impulsformel."}),
            ),
            (
                "response.completed",
                json!({"response": {"model": "gpt-6.1-sol"}}),
            ),
        ]),
    ];

    let (url, srv) = server(antworten).await;
    let client = OpenAi::neu(
        OAUTH_TOKEN,
        OpenAiKonfig {
            basis_url: url,
            modell: "gpt-6.1-sol".into(),
            max_tokens: FREI_MAX_TOKENS,
            abo: true,
            aufwand: None,
        },
    )
    .unwrap();

    let wahl = skills::waehle(FREI);
    let mut kasten = TutorKasten::neu(v.clone(), &wahl, jetzt()).unwrap();
    let mut text = String::new();
    let antwort = frei_zug(
        &client,
        &v,
        &mut kasten,
        &wahl,
        "Kontext",
        &[],
        "Zeig mir den Impuls.",
        None,
        &mut |s| text.push_str(s),
    )
    .await
    .unwrap();

    assert_eq!(antwort.text, "Hier steht die Impulsformel.");
    assert_eq!(text, "Hier steht die Impulsformel.");
    assert_eq!(antwort.kosten_usd, 0.0);

    let anfragen = srv.await.unwrap();
    assert_eq!(anfragen.len(), 2);
    for roh in &anfragen {
        assert!(roh.starts_with("POST /v1/responses "));
        assert!(kopf(roh).lines().any(|z| {
            z.split_once(':').is_some_and(|(k, w)| {
                k.eq_ignore_ascii_case("authorization")
                    && w.trim() == format!("Bearer {OAUTH_TOKEN}")
            })
        }));
        let b = body(roh);
        assert!(b.get("max_output_tokens").is_none());
        assert_eq!(b["store"], false);
        assert_eq!(b["stream"], true);
    }

    assert!(log::read_all(&v.path("ausgaben"))
        .unwrap()
        .events
        .is_empty());
}
