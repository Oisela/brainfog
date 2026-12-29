//! Live model lists of the providers (FB3010): one GET on each provider's official list endpoint,
//! parsed and filtered down to chat models so the pickers stay short. Costs no tokens.

use std::time::Duration;

use lern_core::verbindungen::modellcache::LiveModell;
use lern_core::verbindungen::{ART_API, ART_GOOGLE_API, ART_OPENAI_API, ART_OPENROUTER};
use serde_json::Value;

use crate::gemini::GEMINI_URL;
use crate::openai::{OPENAI_URL, OPENROUTER_URL};
use crate::{geheime_kopfzeile, http_client_mit, nur_ok, HttpFehler, API_URL, API_VERSION};

/// Kinds whose list can be fetched. OpenRouter's catalog is public, the others need the key.
pub const LIVE_ARTEN: &[&str] = &[ART_API, ART_OPENAI_API, ART_GOOGLE_API, ART_OPENROUTER];

/// A list must not hold a start or a refresh for long.
const ABRUF_TIMEOUT: Duration = Duration::from_secs(15);

/// Not chat models: embeddings, speech, images, moderation, search and similar.
const AUSSCHLUSS: &[&str] = &[
    "embed",
    "whisper",
    "tts",
    "dall-e",
    "moderation",
    "audio",
    "realtime",
    "transcribe",
    "image",
    "imagen",
    "search",
    "instruct",
    "aqa",
    "veo",
    "live",
    "computer-use",
];

/// Fetches and filters the models of `art`. `basis_url` overrides the provider's URL (tests).
pub async fn modelle_abrufen(
    art: &str,
    key: Option<&str>,
    basis_url: Option<&str>,
) -> Result<Vec<LiveModell>, HttpFehler> {
    let basis = |standard: &str| {
        basis_url
            .unwrap_or(standard)
            .trim_end_matches('/')
            .to_string()
    };
    let key = key.map(str::trim).filter(|k| !k.is_empty());
    let ohne_key =
        || HttpFehler::Einrichtung("Für diese Verbindung liegt kein Schlüssel vor.".into());
    let (url, kopf): (String, Vec<(&str, String)>) = match art {
        ART_API => (
            format!("{}/v1/models?limit=1000", basis(API_URL)),
            vec![
                ("x-api-key", key.ok_or_else(ohne_key)?.to_string()),
                ("anthropic-version", API_VERSION.to_string()),
            ],
        ),
        ART_OPENAI_API => (
            format!("{}/v1/models", basis(OPENAI_URL)),
            vec![(
                "authorization",
                format!("Bearer {}", key.ok_or_else(ohne_key)?),
            )],
        ),
        ART_GOOGLE_API => (
            format!("{}/v1beta/models?pageSize=1000", basis(GEMINI_URL)),
            vec![("x-goog-api-key", key.ok_or_else(ohne_key)?.to_string())],
        ),
        ART_OPENROUTER => (format!("{}/models", basis(OPENROUTER_URL)), Vec::new()),
        _ => {
            return Err(HttpFehler::Einrichtung(
                "Für diese Art gibt es keine Modellliste.".into(),
            ))
        }
    };
    let mut req = http_client_mit(&url, ABRUF_TIMEOUT)?
        .get(&url)
        .timeout(ABRUF_TIMEOUT);
    for (name, wert) in kopf {
        req = req.header(name, geheime_kopfzeile(&wert)?);
    }
    let antwort = nur_ok(req.send().await.map_err(abruffehler)?).await?;
    let text = antwort.text().await.map_err(abruffehler)?;
    let json: Value = serde_json::from_str(&text)
        .map_err(|_| HttpFehler::Netz("Die Modellliste war kein gültiges JSON.".into()))?;
    Ok(modelle_aus(art, &json))
}

/// Calm German messages for model-list fetches without raw English `reqwest` text.
fn abruffehler(e: reqwest::Error) -> HttpFehler {
    if e.is_builder() {
        HttpFehler::Einrichtung("Die Anfrage konnte nicht vorbereitet werden.".into())
    } else if e.is_connect() {
        HttpFehler::KeineVerbindung("Anbieter nicht erreichbar.".into())
    } else if e.is_timeout() {
        HttpFehler::Netz("Zeitüberschreitung beim Abruf.".into())
    } else {
        HttpFehler::Netz("Die Modellliste konnte nicht abgerufen werden.".into())
    }
}

/// IDs come from the network and end up in files, pickers and `--model`: only plain characters,
/// starting with a letter or digit (never read as a CLI option).
fn id_gueltig(id: &str) -> bool {
    id.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric())
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b':'))
}

fn ist_chat(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    !AUSSCHLUSS.iter().any(|a| id.contains(a))
}

/// The chat models in a provider's answer, in the provider's order (OpenAI: newest first).
pub fn modelle_aus(art: &str, json: &Value) -> Vec<LiveModell> {
    let liste = |feld: &str| json[feld].as_array().cloned().unwrap_or_default();
    let text = |v: &Value, feld: &str| v[feld].as_str().unwrap_or("").trim().to_string();
    let mut roh: Vec<(String, String)> = match art {
        ART_API => liste("data")
            .iter()
            .map(|m| (text(m, "id"), text(m, "display_name")))
            .filter(|(id, _)| ist_chat(id))
            .collect(),
        ART_OPENAI_API => {
            let mut d = liste("data");
            d.sort_by_key(|m| std::cmp::Reverse(m["created"].as_i64().unwrap_or(0)));
            d.iter()
                .map(|m| (text(m, "id"), String::new()))
                .filter(|(id, _)| {
                    let chat_familie = id.starts_with("gpt-")
                        || id.starts_with("chatgpt-")
                        || (id.starts_with('o')
                            && id[1..].starts_with(|c: char| c.is_ascii_digit()));
                    chat_familie && ist_chat(id)
                })
                .collect()
        }
        ART_GOOGLE_API => liste("models")
            .iter()
            .filter(|m| {
                m["supportedGenerationMethods"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|x| x == "generateContent"))
            })
            .map(|m| {
                let name = text(m, "name");
                let id = name.strip_prefix("models/").unwrap_or(&name).to_string();
                (id, text(m, "displayName"))
            })
            .filter(|(id, _)| ist_chat(id))
            .collect(),
        // OpenRouter keeps its own allow-list (#1133); the catalog only needs text output.
        ART_OPENROUTER => liste("data")
            .iter()
            .filter(|m| {
                let arch = &m["architecture"];
                match arch["output_modalities"].as_array() {
                    Some(a) => a.iter().any(|x| x == "text"),
                    None => arch["modality"]
                        .as_str()
                        .is_none_or(|s| s.ends_with("->text")),
                }
            })
            .map(|m| (text(m, "id"), text(m, "name")))
            .filter(|(id, _)| lern_core::verbindungen::openrouter_modell_gueltig(id))
            .collect(),
        _ => Vec::new(),
    };
    let mut gesehen = std::collections::BTreeSet::new();
    roh.retain(|(id, _)| id_gueltig(id) && gesehen.insert(id.clone()));
    roh.into_iter()
        .map(|(id, name)| {
            let name: String = name.chars().filter(|c| !c.is_control()).take(100).collect();
            LiveModell {
                name: if name.is_empty() { id.clone() } else { name },
                id,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ids(m: &[LiveModell]) -> Vec<&str> {
        m.iter().map(|m| m.id.as_str()).collect()
    }

    #[test]
    fn anthropic_keeps_its_models_with_display_names() {
        let j = json!({"data": [
            {"id": "claude-opus-5-5", "display_name": "Claude Opus 5.5", "type": "model"},
            {"id": "claude-sonnet-5-5", "display_name": "", "type": "model"},
            {"id": "claude-opus-5-5", "display_name": "doppelt"},
            {"id": "bad id with spaces"},
            {"id": "--dangerously-skip-permissions"},
        ], "has_more": false});
        let m = modelle_aus(ART_API, &j);
        assert_eq!(ids(&m), ["claude-opus-5-5", "claude-sonnet-5-5"]);
        assert_eq!(m[0].name, "Claude Opus 5.5");
        assert_eq!(m[1].name, "claude-sonnet-5-5");
    }

    #[test]
    fn openai_keeps_chat_models_newest_first_and_drops_the_rest() {
        let j = json!({"object": "list", "data": [
            {"id": "gpt-6-luna", "created": 10},
            {"id": "text-embedding-3-large", "created": 50},
            {"id": "whisper-1", "created": 50},
            {"id": "tts-1-hd", "created": 50},
            {"id": "dall-e-3", "created": 50},
            {"id": "omni-moderation-latest", "created": 50},
            {"id": "gpt-4o-realtime-preview", "created": 50},
            {"id": "gpt-4o-mini-transcribe", "created": 50},
            {"id": "gpt-image-1", "created": 50},
            {"id": "gpt-3.5-turbo-instruct", "created": 50},
            {"id": "davinci-002", "created": 50},
            {"id": "o4-mini", "created": 30},
            {"id": "omni-x", "created": 99},
            {"id": "gpt-6.1-sol", "created": 20},
        ]});
        assert_eq!(
            ids(&modelle_aus(ART_OPENAI_API, &j)),
            ["o4-mini", "gpt-6.1-sol", "gpt-6-luna"]
        );
    }

    #[test]
    fn gemini_keeps_generate_content_models_without_prefix() {
        let j = json!({"models": [
            {"name": "models/gemini-4-argon", "displayName": "Gemini 4 Argon",
             "supportedGenerationMethods": ["generateContent", "countTokens"]},
            {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"]},
            {"name": "models/gemini-embedding-001", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/imagen-4", "supportedGenerationMethods": ["predict"]},
            {"name": "models/gemini-2.5-flash-preview-tts", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
        ]});
        let m = modelle_aus(ART_GOOGLE_API, &j);
        assert_eq!(ids(&m), ["gemini-4-argon", "gemini-3.8-flash"]);
        assert_eq!(m[0].name, "Gemini 4 Argon");
    }

    #[test]
    fn openrouter_keeps_text_models_with_valid_ids() {
        let j = json!({"data": [
            {"id": "anthropic/claude-sonnet-4", "name": "Anthropic: Claude Sonnet 4",
             "architecture": {"output_modalities": ["text"], "modality": "text+image->text"}},
            {"id": "openai/gpt-image-x", "name": "Bild",
             "architecture": {"output_modalities": ["image"]}},
            {"id": "old/model", "name": "Alt", "architecture": {"modality": "text->text"}},
            {"id": "old/bild", "architecture": {"modality": "text->image"}},
            {"id": "keinslash", "architecture": {"output_modalities": ["text"]}},
        ]});
        let m = modelle_aus(ART_OPENROUTER, &j);
        assert_eq!(ids(&m), ["anthropic/claude-sonnet-4", "old/model"]);
        assert_eq!(m[0].name, "Anthropic: Claude Sonnet 4");
    }

    #[test]
    fn garbage_is_an_empty_list() {
        for art in LIVE_ARTEN {
            assert!(modelle_aus(art, &json!({"error": "x"})).is_empty());
            assert!(modelle_aus(art, &json!([1, 2])).is_empty());
        }
        assert!(modelle_aus("claude-abo", &json!({"data": [{"id": "x"}]})).is_empty());
    }

    /// One HTTP answer from a local stand-in; returns what the client sent.
    async fn einmal(antwort: String) -> (String, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adr = format!("http://{}", l.local_addr().unwrap());
        let srv = tokio::spawn(async move {
            let (mut s, _) = crate::test_timeout("accept", l.accept()).await.unwrap();
            let mut buf = [0u8; 4096];
            let n = crate::test_timeout("read", s.read(&mut buf)).await.unwrap();
            crate::test_timeout("write", s.write_all(antwort.as_bytes()))
                .await
                .unwrap();
            String::from_utf8_lossy(&buf[..n]).to_string()
        });
        (adr, srv)
    }

    fn ok(body: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    #[tokio::test]
    async fn fetch_uses_each_providers_endpoint_and_auth() {
        let (adr, srv) = einmal(ok(r#"{"data":[{"id":"gpt-6-luna","created":1}]}"#)).await;
        let m = modelle_abrufen(ART_OPENAI_API, Some("sk-geheim"), Some(&adr))
            .await
            .unwrap();
        assert_eq!(ids(&m), ["gpt-6-luna"]);
        let req = srv.await.unwrap().to_ascii_lowercase();
        assert!(req.starts_with("get /v1/models "), "{req}");
        assert!(req.contains("authorization: bearer sk-geheim"));

        let (adr, srv) = einmal(ok(r#"{"data":[{"id":"claude-x","display_name":"X"}]}"#)).await;
        modelle_abrufen(ART_API, Some("sk-ant"), Some(&adr))
            .await
            .unwrap();
        let req = srv.await.unwrap().to_ascii_lowercase();
        assert!(req.starts_with("get /v1/models?limit=1000 "), "{req}");
        assert!(req.contains("x-api-key: sk-ant") && req.contains("anthropic-version:"));

        let (adr, srv) = einmal(ok(r#"{"models":[]}"#)).await;
        modelle_abrufen(ART_GOOGLE_API, Some("AIza"), Some(&adr))
            .await
            .unwrap();
        let req = srv.await.unwrap().to_ascii_lowercase();
        assert!(
            req.starts_with("get /v1beta/models?pagesize=1000 "),
            "{req}"
        );
        assert!(req.contains("x-goog-api-key: aiza") && !req.contains("key="));

        let (adr, srv) = einmal(ok(r#"{"data":[]}"#)).await;
        modelle_abrufen(ART_OPENROUTER, None, Some(&adr))
            .await
            .unwrap();
        let req = srv.await.unwrap().to_ascii_lowercase();
        assert!(req.starts_with("get /models "), "{req}");
        assert!(!req.contains("authorization"));
    }

    #[tokio::test]
    async fn errors_are_calm_and_a_missing_key_never_goes_out() {
        let (adr, _srv) =
            einmal("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n".into()).await;
        let e = modelle_abrufen(ART_OPENAI_API, Some("sk-x"), Some(&adr))
            .await
            .unwrap_err();
        assert!(matches!(e, HttpFehler::Unberechtigt));

        let e = modelle_abrufen(ART_API, None, Some("http://127.0.0.1:9"))
            .await
            .unwrap_err();
        assert!(matches!(e, HttpFehler::Einrichtung(_)));
        assert!(e.to_string().contains("kein Schlüssel"));
    }

    #[tokio::test]
    async fn offline_and_truncated_errors_are_calm_german_without_raw_reqwest_text() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let closed_adr = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);

        let e = modelle_abrufen(ART_OPENAI_API, Some("sk-x"), Some(&closed_adr))
            .await
            .unwrap_err();
        assert!(
            matches!(e, HttpFehler::KeineVerbindung(_) | HttpFehler::Netz(_)),
            "{e:?}"
        );
        let msg = e.to_string();
        assert!(
            !msg.to_ascii_lowercase().contains("error sending request")
                && !msg.to_ascii_lowercase().contains("reqwest"),
            "raw english error leaked: {msg}"
        );
        assert!(msg.ends_with('.'), "missing trailing period: {msg}");

        let (adr, _srv) = einmal("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{".into()).await;
        let e = modelle_abrufen(ART_OPENROUTER, None, Some(&adr))
            .await
            .unwrap_err();
        assert!(matches!(e, HttpFehler::Netz(_)), "{e:?}");
        let msg = e.to_string();
        assert!(
            !msg.to_ascii_lowercase().contains("error")
                && !msg.to_ascii_lowercase().contains("body"),
            "raw english error leaked: {msg}"
        );
        assert!(msg.ends_with('.'), "missing trailing period: {msg}");
    }
}
