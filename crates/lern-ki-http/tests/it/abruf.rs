//! Plain fetches against a local stand-in: body, limits, and nothing of the address in errors.

use lern_ki_http::{hole, AbrufFehler};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio::time::timeout;

use crate::server::SERVER_TIMEOUT;

/// Serves one raw response per connection and returns how many requests came.
async fn server(antworten: Vec<String>) -> (String, JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move {
        let mut anfragen = Vec::new();
        for antwort in antworten {
            let (mut sock, _) = timeout(SERVER_TIMEOUT, listener.accept())
                .await
                .expect("test server timed out waiting for connection")
                .unwrap();
            let mut buf = vec![0u8; 8192];
            let n = timeout(SERVER_TIMEOUT, sock.read(&mut buf))
                .await
                .expect("test server timed out reading request")
                .unwrap();
            anfragen.push(String::from_utf8_lossy(&buf[..n]).to_string());
            timeout(SERVER_TIMEOUT, sock.write_all(antwort.as_bytes()))
                .await
                .expect("test server timed out writing response")
                .unwrap();
            sock.shutdown().await.unwrap();
        }
        anfragen
    });
    (url, handle)
}

fn ok(text: &str) -> String {
    format!(
        "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
        text.len()
    )
}

#[tokio::test]
async fn fetches_the_body() {
    let (url, server) = server(vec![ok("BEGIN:VCALENDAR")]).await;
    assert_eq!(
        hole(&format!("{url}/k.ics"), 1024).await.unwrap(),
        b"BEGIN:VCALENDAR"
    );
    let anfragen = server.await.unwrap();
    assert!(anfragen[0].starts_with("GET /k.ics "), "{}", anfragen[0]);
}

#[tokio::test]
async fn an_answer_above_the_limit_is_refused() {
    let (url, _server) = server(vec![ok("zu lang")]).await;
    assert_eq!(hole(&url, 3).await, Err(AbrufFehler::ZuGross));
}

#[tokio::test]
async fn a_status_is_an_error_without_the_address() {
    let (url, _server) = server(vec![
        "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".into(),
    ])
    .await;
    let fehler = hole(&format!("{url}/ical/geheim-token/basic.ics"), 1024)
        .await
        .unwrap_err();
    assert_eq!(fehler, AbrufFehler::Status(404));
    assert!(!format!("{fehler} {fehler:?}").contains("geheim"));
}

#[tokio::test]
async fn no_connection_names_no_address_either() {
    let (_sperre, url) = crate::geschlossener_port();
    let fehler = hole(&format!("{url}/geheim-token"), 1024)
        .await
        .unwrap_err();
    assert_eq!(fehler, AbrufFehler::Netz);
    assert!(!format!("{fehler} {fehler:?}").contains("geheim"));
}

#[tokio::test]
async fn a_redirect_away_from_https_is_not_followed() {
    let (url, server) = server(vec![
        "HTTP/1.1 302 Found\r\nlocation: /anderswo\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            .into(),
    ])
    .await;
    assert_eq!(hole(&url, 1024).await, Err(AbrufFehler::Status(302)));
    assert_eq!(server.await.unwrap().len(), 1, "only the first request");
}

#[tokio::test]
async fn verbindung_testen_asks_for_the_models_and_names_a_wrong_key() {
    use lern_ki_http::{Client, HttpFehler, Konfig};
    let (url, server) = server(vec![
        ok(r#"{"data":[]}"#),
        "HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".into(),
    ])
    .await;
    let client = |key: &str| {
        Client::neu(
            key,
            Konfig {
                basis_url: url.clone(),
                ..Konfig::default()
            },
        )
        .unwrap()
    };
    client("sk-gut").pruefen().await.unwrap();
    assert_eq!(
        client("sk-falsch").pruefen().await,
        Err(HttpFehler::Unberechtigt)
    );
    let anfragen = server.await.unwrap();
    assert!(
        anfragen[0].starts_with("GET /v1/models?limit=1 "),
        "{}",
        anfragen[0]
    );
    assert!(anfragen[0].contains("x-api-key: sk-gut"), "{}", anfragen[0]);
}
