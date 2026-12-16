//! OAuth 2.0 + PKCE sign-in ("Sign in with ChatGPT") for the ChatGPT subscription.
//!
//! Pure protocol and one-shot loopback callback listener: no keyring, no Tauri, no UI.
//! Tokens never appear in `Debug` output or error messages.

use std::io::{ErrorKind, Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{http_client, netzfehler, nur_ok, HttpFehler};

/// OAuth/OIDC endpoints of "Sign in with ChatGPT"
/// (https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md,
/// OIDC discovery https://auth.openai.com/.well-known/openid-configuration).
pub const AUTH_BASIS_URL: &str = "https://auth.openai.com";
pub const AUTHORIZE_PFAD: &str = "/api/accounts/authorize";
pub const TOKEN_PFAD: &str = "/api/accounts/oauth/token";

pub const CALLBACK_PFAD: &str = "/auth/callback";
pub const ANMELDUNG_SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
pub const PFLICHT_SCOPE: &str = "chatgpt.tokens.use.direct";
pub const ERST_CLIENT_ID: &str = "dynamic_agent_client";
pub const RESSOURCE_API: &str = "https://api.openai.com/v1";
pub const ANMELDUNG_TIMEOUT: Duration = Duration::from_secs(5 * 60);
pub const ERNEUERN_VORLAUF_SECS: i64 = 60;
pub const NEU_ANMELDEN: &str = "Bitte unter Einstellungen › Verbindungen neu mit ChatGPT anmelden.";

const ANTWORT_SEITE: &str = "<!doctype html><html lang=\"de\"><meta charset=\"utf-8\">\
<title>ChatGPT-Anmeldung</title>\
<body style=\"font-family:system-ui,sans-serif;padding:2rem\">\
<p>Du kannst dieses Fenster schließen.</p>\
</body></html>";

#[derive(Clone, PartialEq, Eq, zeroize::Zeroize, zeroize::ZeroizeOnDrop)]
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
    pub state: String,
}

impl std::fmt::Debug for Pkce {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Pkce")
            .field("verifier", &"<verborgen>")
            .field("challenge", &self.challenge)
            .field("state", &"<verborgen>")
            .finish()
    }
}

impl Pkce {
    pub fn neu() -> Self {
        let verifier = zufall_base64url(32);
        let challenge = challenge_fuer(&verifier);
        let state = zufall_base64url(24);
        Pkce {
            verifier,
            challenge,
            state,
        }
    }
}

/// Computes the S256 PKCE code challenge (base64url without `=`) for a verifier.
pub fn challenge_fuer(verifier: &str) -> String {
    let hash = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(hash)
}

fn zufall_base64url(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn zufall_uuid_urn() -> String {
    let mut b = [0u8; 16];
    rand::rng().fill_bytes(&mut b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format!(
        "urn:uuid:{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

#[derive(
    Clone, PartialEq, Eq, Serialize, Deserialize, zeroize::Zeroize, zeroize::ZeroizeOnDrop,
)]
pub struct ChatGptToken {
    /// Never stored: the JWT alone can exceed the 1280 UTF-16 units the Windows keychain allows.
    #[serde(skip)]
    pub access_token: String,
    pub refresh_token: String,
    /// Unix timestamp in seconds when `access_token` expires; 0 when read back, so it is renewed.
    #[serde(skip)]
    pub expires_at: i64,
    pub client_id: String,
    /// For "angemeldet als …" only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

/// Never prints access or refresh tokens.
impl std::fmt::Debug for ChatGptToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ChatGptToken")
            .field("access_token", &"<verborgen>")
            .field("refresh_token", &"<verborgen>")
            .field("expires_at", &self.expires_at)
            .field("client_id", &self.client_id)
            .field("email", &self.email)
            .finish()
    }
}

impl ChatGptToken {
    pub fn laeuft_bald_ab(&self, jetzt_unix: i64) -> bool {
        self.expires_at.saturating_sub(jetzt_unix) < ERNEUERN_VORLAUF_SECS
    }
}

#[derive(Clone, PartialEq, Eq, zeroize::Zeroize, zeroize::ZeroizeOnDrop)]
pub struct CallbackErgebnis {
    pub code: String,
    pub client_id: Option<String>,
}

/// Never prints the OAuth authorization code.
impl std::fmt::Debug for CallbackErgebnis {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CallbackErgebnis")
            .field("code", &"<verborgen>")
            .field("client_id", &self.client_id)
            .finish()
    }
}

/// Builds the authorization URL for the system browser.
/// Uses `dynamic_agent_client` on first sign-in, and the issued `client_id` afterwards.
pub fn anmelde_url(
    basis_url: &str,
    redirect_uri: &str,
    pkce: &Pkce,
    client_id: Option<&str>,
) -> String {
    let cid = client_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(ERST_CLIENT_ID);
    let mut paare = vec![
        ("response_type", "code".to_string()),
        ("client_id", cid.to_string()),
        ("redirect_uri", redirect_uri.to_string()),
        ("scope", ANMELDUNG_SCOPES.to_string()),
        ("resource", RESSOURCE_API.to_string()),
        ("state", pkce.state.clone()),
        ("code_challenge", pkce.challenge.clone()),
        ("code_challenge_method", "S256".to_string()),
    ];
    if cid == ERST_CLIENT_ID {
        paare.push(("agent_name_hint", "Lernplattform".to_string()));
        paare.push(("ext_agent_host_id", zufall_uuid_urn()));
    }
    format!(
        "{}{AUTHORIZE_PFAD}?{}",
        basis_url.trim_end_matches('/'),
        form_kodieren(&paare)
    )
}

/// One-shot loopback HTTP receiver on `127.0.0.1` for `/auth/callback`.
pub struct Empfaenger {
    listener: TcpListener,
    port: u16,
}

impl Empfaenger {
    pub fn binden() -> Result<Self, HttpFehler> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| HttpFehler::Einrichtung(format!("Anmelde-Empfänger: {e}")))?;
        listener
            .set_nonblocking(true)
            .map_err(|e| HttpFehler::Einrichtung(format!("Anmelde-Empfänger: {e}")))?;
        let port = listener
            .local_addr()
            .map_err(|e| HttpFehler::Einrichtung(format!("Anmelde-Empfänger: {e}")))?
            .port();
        Ok(Empfaenger { listener, port })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}{CALLBACK_PFAD}", self.port)
    }

    /// Waits up to `timeout` for a single `/auth/callback` request with matching `state`.
    /// Non-callback browser probes (e.g. `/favicon.ico`) receive 404 without ending the wait.
    pub fn warte(
        self,
        erwarteter_state: &str,
        timeout: Duration,
    ) -> Result<CallbackErgebnis, HttpFehler> {
        let deadline = Instant::now() + timeout;
        loop {
            match self.listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    if let Some(ergebnis) = callback_behandeln(&mut stream, erwarteter_state) {
                        return ergebnis;
                    }
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => {
                    if Instant::now() >= deadline {
                        return Err(HttpFehler::Motor(
                            "Die Anmeldung im Browser wurde nicht rechtzeitig abgeschlossen."
                                .into(),
                        ));
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(e) => return Err(HttpFehler::Netz(e.to_string())),
            }
        }
    }
}

/// Binds the loopback receiver, builds PKCE/state and the browser URL.
pub fn anmeldung_vorbereiten(
    basis_url: &str,
    client_id: Option<&str>,
) -> Result<(Empfaenger, Pkce, String, String), HttpFehler> {
    let empfaenger = Empfaenger::binden()?;
    let pkce = Pkce::neu();
    let redirect_uri = empfaenger.redirect_uri();
    let url = anmelde_url(basis_url, &redirect_uri, &pkce, client_id);
    Ok((empfaenger, pkce, url, redirect_uri))
}

fn callback_behandeln<S: Read + Write>(
    stream: &mut S,
    erwarteter_state: &str,
) -> Option<Result<CallbackErgebnis, HttpFehler>> {
    let mut buf = [0u8; 8192];
    let mut gelesen = 0usize;
    loop {
        match stream.read(&mut buf[gelesen..]) {
            Ok(0) => break,
            Ok(n) => {
                gelesen += n;
                if buf[..gelesen].windows(4).any(|w| w == b"\r\n\r\n") || gelesen == buf.len() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let anfrage = String::from_utf8_lossy(&buf[..gelesen]);
    let erste_zeile = anfrage.lines().next().unwrap_or("");
    let mut teile = erste_zeile.split_whitespace();
    let methode = teile.next().unwrap_or("");
    let ziel = teile.next().unwrap_or("");
    let (pfad, query) = ziel.split_once('?').unwrap_or((ziel, ""));
    if methode != "GET" || pfad != CALLBACK_PFAD {
        http_antwort(stream, "404 Not Found", "Nicht gefunden.");
        return None;
    }

    let params = query_teilen(query);
    if let Some(err) = params.iter().find(|(k, _)| k == "error").map(|(_, v)| v) {
        http_antwort(
            stream,
            "400 Bad Request",
            "Die Anmeldung wurde abgebrochen.",
        );
        return Some(Err(HttpFehler::Motor(format!(
            "ChatGPT-Anmeldung abgebrochen ({err})."
        ))));
    }
    let state = params
        .iter()
        .find(|(k, _)| k == "state")
        .map(|(_, v)| v.as_str());
    if state != Some(erwarteter_state) {
        http_antwort(
            stream,
            "400 Bad Request",
            "Ungültige Rückmeldung der Anmeldung.",
        );
        return Some(Err(HttpFehler::Motor(
            "ChatGPT-Anmeldung abgelehnt: ungültiger Zustand.".into(),
        )));
    }
    let Some(code) = params
        .iter()
        .find(|(k, _)| k == "code")
        .map(|(_, v)| v.trim())
        .filter(|s| !s.is_empty())
    else {
        http_antwort(stream, "400 Bad Request", "Anmeldecode fehlt.");
        return Some(Err(HttpFehler::Motor(
            "ChatGPT-Anmeldung fehlgeschlagen: Code fehlt.".into(),
        )));
    };
    let client_id = params
        .iter()
        .find(|(k, _)| k == "client_id")
        .map(|(_, v)| v.trim().to_string())
        .filter(|s| !s.is_empty());

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{ANTWORT_SEITE}",
        ANTWORT_SEITE.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.flush();
    Some(Ok(CallbackErgebnis {
        code: code.to_string(),
        client_id,
    }))
}

fn http_antwort<S: Write>(stream: &mut S, status: &str, text: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

/// Exchanges the authorization code for access + refresh tokens and checks `chatgpt.tokens.use.direct`.
pub async fn code_tauschen(
    basis_url: &str,
    code: &str,
    redirect_uri: &str,
    verifier: &str,
    client_id: &str,
) -> Result<ChatGptToken, HttpFehler> {
    let params = [
        ("grant_type", "authorization_code".to_string()),
        ("client_id", client_id.to_string()),
        ("code", code.to_string()),
        ("redirect_uri", redirect_uri.to_string()),
        ("code_verifier", verifier.to_string()),
        ("resource", RESSOURCE_API.to_string()),
    ];
    token_anfrage(
        basis_url,
        &params,
        client_id,
        None,
        true,
        Utc::now().timestamp(),
    )
    .await
}

/// Refreshes an expiring token using `refresh_token`.
pub async fn token_erneuern(
    basis_url: &str,
    token: &ChatGptToken,
) -> Result<ChatGptToken, HttpFehler> {
    let params = [
        ("grant_type", "refresh_token".to_string()),
        ("client_id", token.client_id.clone()),
        ("refresh_token", token.refresh_token.clone()),
        ("resource", RESSOURCE_API.to_string()),
    ];
    token_anfrage(
        basis_url,
        &params,
        &token.client_id,
        Some(&token.refresh_token),
        false,
        Utc::now().timestamp(),
    )
    .await
    .map(|mut neu| {
        if neu.email.is_none() {
            neu.email = token.email.clone();
        }
        neu
    })
}

/// Returns a valid token, refreshing it if less than 60 seconds remain.
pub async fn gueltiges_token(
    basis_url: &str,
    token: &ChatGptToken,
    jetzt_unix: i64,
) -> Result<(ChatGptToken, bool), HttpFehler> {
    if !token.laeuft_bald_ab(jetzt_unix) {
        return Ok((token.clone(), false));
    }
    let neu = token_erneuern(basis_url, token).await?;
    Ok((neu, true))
}

async fn token_anfrage(
    basis_url: &str,
    params: &[(&str, String)],
    fallback_client_id: &str,
    fallback_refresh: Option<&str>,
    scope_pflicht: bool,
    jetzt_unix: i64,
) -> Result<ChatGptToken, HttpFehler> {
    let http = http_client(basis_url)?;
    let url = format!("{}{TOKEN_PFAD}", basis_url.trim_end_matches('/'));
    let antwort = http
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(form_kodieren(params))
        .send()
        .await
        .map_err(netzfehler)?;
    let antwort = nur_ok(antwort).await?;
    let text = antwort
        .text()
        .await
        .map_err(|e| HttpFehler::Netz(e.without_url().to_string()))?;
    let body: Value = serde_json::from_str(&text)
        .map_err(|_| HttpFehler::Motor("Ungültige Token-Antwort.".into()))?;

    let scope = body["scope"].as_str();
    let scope_ok = match scope {
        Some(s) => s.split_whitespace().any(|t| t == PFLICHT_SCOPE),
        None => !scope_pflicht,
    };
    if !scope_ok {
        return Err(HttpFehler::Motor(format!(
            "Die Anmeldung enthält nicht die benötigte Freigabe ({PFLICHT_SCOPE})."
        )));
    }

    let access_token = body["access_token"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| HttpFehler::Motor("Zugangs-Token fehlt in der Antwort.".into()))?
        .to_string();
    let refresh_token = body["refresh_token"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(fallback_refresh)
        .ok_or_else(|| HttpFehler::Motor("Refresh-Token fehlt in der Antwort.".into()))?
        .to_string();
    let expires_in = body["expires_in"].as_i64().unwrap_or(3600);
    let client_id = body["client_id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_client_id)
        .to_string();

    Ok(ChatGptToken {
        access_token,
        refresh_token,
        expires_at: jetzt_unix.saturating_add(expires_in),
        client_id,
        email: body["id_token"].as_str().and_then(email_aus_id_token),
    })
}

/// The `email` claim of an OpenID token. Unverified: it is only shown, never trusted.
fn email_aus_id_token(jwt: &str) -> Option<String> {
    let teil = URL_SAFE_NO_PAD.decode(jwt.split('.').nth(1)?).ok()?;
    let claims: Value = serde_json::from_slice(&teil).ok()?;
    claims["email"].as_str().map(str::to_string)
}

fn form_kodieren(paare: &[(&str, String)]) -> String {
    paare
        .iter()
        .map(|(k, v)| format!("{}={}", prozent_kodieren(k), prozent_kodieren(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn prozent_kodieren(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn prozent_dekodieren(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                    if let Ok(v) = u8::from_str_radix(hex, 16) {
                        out.push(v);
                        i += 3;
                        continue;
                    }
                }
                out.push(b'%');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_teilen(query: &str) -> Vec<(String, String)> {
    query
        .split('&')
        .filter(|s| !s.is_empty())
        .map(|paar| {
            let (k, v) = paar.split_once('=').unwrap_or((paar, ""));
            (prozent_dekodieren(k), prozent_dekodieren(v))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpStream;

    use super::*;

    #[test]
    fn pkce_challenge_matches_verifier_s256_without_padding() {
        let pkce = Pkce::neu();
        assert!(!pkce.verifier.contains('='));
        assert!(!pkce.challenge.contains('='));
        assert_eq!(pkce.challenge, challenge_fuer(&pkce.verifier));
        // RFC 7636 Appendix B test vector.
        assert_eq!(
            challenge_fuer("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let debug = format!("{pkce:?}");
        assert!(!debug.contains(&pkce.verifier));
        assert!(!debug.contains(&pkce.state));
    }

    #[test]
    fn authorize_url_carries_scopes_state_challenge_redirect_and_client_id() {
        let pkce = Pkce::neu();
        let redirect = "http://127.0.0.1:43210/auth/callback";

        let erste = anmelde_url(AUTH_BASIS_URL, redirect, &pkce, None);
        let (_, q) = erste.split_once('?').unwrap();
        let params = query_teilen(q);
        let wert = |k: &str| {
            params
                .iter()
                .find(|(pk, _)| pk == k)
                .map(|(_, v)| v.as_str())
        };
        assert!(erste.starts_with("https://auth.openai.com/api/accounts/authorize?"));
        assert_eq!(wert("client_id"), Some(ERST_CLIENT_ID));
        assert_eq!(wert("scope"), Some(ANMELDUNG_SCOPES));
        assert_eq!(wert("state"), Some(pkce.state.as_str()));
        assert_eq!(wert("code_challenge"), Some(pkce.challenge.as_str()));
        assert_eq!(wert("code_challenge_method"), Some("S256"));
        assert_eq!(wert("redirect_uri"), Some(redirect));
        assert!(wert("ext_agent_host_id").is_some());

        let zweite = anmelde_url(AUTH_BASIS_URL, redirect, &pkce, Some("app_issued_123"));
        let (_, q2) = zweite.split_once('?').unwrap();
        let params2 = query_teilen(q2);
        assert_eq!(
            params2
                .iter()
                .find(|(k, _)| k == "client_id")
                .map(|(_, v)| v.as_str()),
            Some("app_issued_123")
        );
        assert!(!params2.iter().any(|(k, _)| k == "ext_agent_host_id"));
    }

    #[test]
    fn loopback_receiver_accepts_matching_state_and_rejects_wrong_state() {
        // Matching state succeeds and returns the close-window page.
        let emp = Empfaenger::binden().unwrap();
        let port = emp.port();
        assert_eq!(
            emp.redirect_uri(),
            format!("http://127.0.0.1:{port}/auth/callback")
        );
        let handle = std::thread::spawn(move || emp.warte("gut-state", Duration::from_secs(5)));

        // Stray favicon request is answered with 404 without aborting the wait.
        let mut fav = TcpStream::connect(("127.0.0.1", port)).unwrap();
        fav.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut fav_resp = String::new();
        fav.read_to_string(&mut fav_resp).unwrap();
        assert!(fav_resp.starts_with("HTTP/1.1 404"));

        let mut sock = TcpStream::connect(("127.0.0.1", port)).unwrap();
        sock.write_all(
            b"GET /auth/callback?code=abc123&state=gut-state&client_id=cid_9 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        )
        .unwrap();
        let mut resp = String::new();
        sock.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains("Du kannst dieses Fenster schließen."));

        let ergebnis = handle.join().unwrap().unwrap();
        assert_eq!(ergebnis.code, "abc123");
        assert_eq!(ergebnis.client_id.as_deref(), Some("cid_9"));

        // Wrong state is rejected immediately.
        let emp2 = Empfaenger::binden().unwrap();
        let port2 = emp2.port();
        let handle2 = std::thread::spawn(move || emp2.warte("gut-state", Duration::from_secs(5)));
        let mut sock2 = TcpStream::connect(("127.0.0.1", port2)).unwrap();
        sock2
            .write_all(
                b"GET /auth/callback?code=abc123&state=falsch HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .unwrap();
        let mut resp2 = String::new();
        sock2.read_to_string(&mut resp2).unwrap();
        assert!(resp2.starts_with("HTTP/1.1 400"));
        assert!(handle2.join().unwrap().is_err());
    }

    #[test]
    fn token_debug_hides_secrets_and_json_has_no_whitespace() {
        let tok = ChatGptToken {
            access_token: "at_geheim_123".into(),
            refresh_token: "rt_geheim_456".into(),
            expires_at: 1_800_000_000,
            client_id: "cid_1".into(),
            email: None,
        };
        let debug = format!("{tok:?}");
        assert!(!debug.contains("at_geheim_123"));
        assert!(!debug.contains("rt_geheim_456"));
        assert!(debug.contains("<verborgen>"));
        assert!(tok.laeuft_bald_ab(1_800_000_000 - 59));
        assert!(!tok.laeuft_bald_ab(1_800_000_000 - 60));

        let json = serde_json::to_string(&tok).unwrap();
        assert!(!json.chars().any(char::is_whitespace));
    }

    #[test]
    fn stored_entry_fits_the_windows_keychain_and_renews_after_reading() {
        // Windows keychain (keyring 3.6): at most 2560 bytes of UTF-16.
        let tok = ChatGptToken {
            access_token: "a".repeat(4000),
            refresh_token: "r".repeat(600),
            expires_at: 1_800_000_000,
            client_id: "c".repeat(100),
            email: Some(format!("{}@example.org", "e".repeat(240))),
        };
        let json = serde_json::to_string(&tok).unwrap();
        assert!(json.encode_utf16().count() * 2 <= 2560, "{}", json.len());
        let zurueck: ChatGptToken = serde_json::from_str(&json).unwrap();
        assert!(zurueck.access_token.is_empty());
        assert!(zurueck.laeuft_bald_ab(0));
        assert_eq!(zurueck.refresh_token, tok.refresh_token);
        assert_eq!(zurueck.email, tok.email);
    }

    #[test]
    fn email_comes_from_the_id_token_payload() {
        let teil = URL_SAFE_NO_PAD.encode(br#"{"email":"nutzer@example.org","sub":"x"}"#);
        assert_eq!(
            email_aus_id_token(&format!("kopf.{teil}.sig")).as_deref(),
            Some("nutzer@example.org")
        );
        assert_eq!(email_aus_id_token("kein-jwt"), None);
    }

    #[test]
    fn callback_ergebnis_masks_code_in_debug() {
        let cb = CallbackErgebnis {
            code: "SUPER_GEHEIMER_OAUTH_CODE_123".into(),
            client_id: Some("cid-1".into()),
        };
        let dbg = format!("{cb:?}");
        assert!(!dbg.contains("SUPER_GEHEIMER_OAUTH_CODE_123"), "{dbg}");
        assert!(dbg.contains("<verborgen>"), "{dbg}");
    }
}
