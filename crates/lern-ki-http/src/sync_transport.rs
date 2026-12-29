//! HTTP storage backends (`S3Speicher`, `WebDavSpeicher`) implementing `lern_core::sync_v2::speicher::SyncSpeicher`.
//!
//! Uses the existing `reqwest` + `rustls` stack of `lern-ki-http` without pulling in a heavy cloud SDK.
//! Credentials are wrapped in [`Geheimnis`] (`ZeroizeOnDrop`, masked `Debug`) and never appear in errors.

use std::collections::HashSet;
use std::fmt;
use std::future::Future;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use lern_core::sync_v2::krypto::FORMAT_MAGIC;
#[cfg(test)]
use lern_core::sync_v2::manifest::SyncManifest;
use lern_core::sync_v2::speicher::{papierkorb_schluessel, ManifestRohStand, SyncSpeicher};
use reqwest::header::{
    HeaderName, AUTHORIZATION, CONTENT_TYPE, ETAG, HOST, IF_MATCH, IF_NONE_MATCH,
};
use reqwest::{Method, StatusCode};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop};

type HmacSha256 = Hmac<Sha256>;

fn cas_header(
    erwartete_revision: Option<&str>,
) -> Result<(HeaderName, String), SyncTransportFehler> {
    match erwartete_revision {
        None => Ok((IF_NONE_MATCH, "*".to_string())),
        Some(rev) if !rev.trim().is_empty() => Ok((IF_MATCH, rev.trim().to_string())),
        Some(_) => Err(SyncTransportFehler::Format(
            "Leere Manifest-Revision (ETag): bedingtes Speichern ohne If-Match nicht erlaubt."
                .into(),
        )),
    }
}

fn etag_erforderlich(etag: Option<String>) -> Result<String, SyncTransportFehler> {
    match etag {
        Some(wert) if !wert.trim().is_empty() => Ok(wert.trim().to_string()),
        _ => Err(SyncTransportFehler::Format(
            "Sync-Server lieferte keinen gültigen ETag-Header für das Manifest.".into(),
        )),
    }
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const MANIFEST_KEY: &str = "manifest.json";
const S3_SERVICE: &str = "s3";
pub const STANDARD_S3_REGION: &str = "auto";

/// Secret string zeroized on drop and always masked in `Debug`.
#[derive(Clone, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct Geheimnis(String);

impl Geheimnis {
    pub fn neu(wert: impl Into<String>) -> Self {
        Self(wert.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for Geheimnis {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("<verborgen>")
    }
}

/// Classified transport error for Sync v2 backends. Never contains credentials or raw URLs.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SyncTransportFehler {
    #[error("Server nicht erreichbar ({0}).")]
    Offline(String),
    #[error("Anmeldung abgelehnt — bitte Zugangsdaten prüfen.")]
    Unberechtigt,
    #[error("Ressource nicht gefunden ({0}).")]
    NichtGefunden(String),
    #[error("Der Sync-Server meldet Status {status}.")]
    Server { status: u16 },
    #[error("Ungültige Sync-Konfiguration: {0}")]
    Konfiguration(String),
    #[error("Ungültiges Sync-Manifest vom Server: {0}")]
    Format(String),
}

impl SyncTransportFehler {
    fn als_core_fehler(self) -> lern_core::Error {
        lern_core::Error::Rejected(self.to_string())
    }
}

/// Builds an HTTP client configured for sync: no redirects (prevents auth header leaks),
/// bounded keep-alive pool on the shared sync runtime, and ring TLS provider installed.
fn http_client_bauen(basis_url: &str) -> Result<reqwest::Client, SyncTransportFehler> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .pool_max_idle_per_host(4)
        .pool_idle_timeout(Duration::from_secs(30))
        .referer(false)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("brainfog-sync/2");
    if crate::ist_loopback(basis_url) {
        builder = builder.no_proxy();
    }
    builder
        .build()
        .map_err(|_| SyncTransportFehler::Offline("HTTP-Client nicht verfügbar".into()))
}

/// Classifies a `reqwest::Error` without formatting its URL or headers.
fn klassifiziere_netz_fehler(e: &reqwest::Error) -> SyncTransportFehler {
    let grund = if e.is_timeout() {
        "Zeitüberschreitung"
    } else if e.is_connect() {
        "Verbindung abgelehnt"
    } else if e.is_body() || e.is_decode() {
        "Übertragung abgebrochen"
    } else {
        "Netzwerkfehler"
    };
    SyncTransportFehler::Offline(grund.into())
}

/// Process-wide single-thread tokio runtime for sync I/O so keep-alive/HTTP2 drivers stay alive
/// and callers (including `tokio::task::spawn_blocking`) never spawn per-request OS threads.
fn sync_runtime() -> Result<&'static tokio::runtime::Handle, SyncTransportFehler> {
    static HANDLE: OnceLock<Result<tokio::runtime::Handle, String>> = OnceLock::new();
    HANDLE
        .get_or_init(|| {
            let (tx, rx) = std::sync::mpsc::sync_channel(1);
            std::thread::Builder::new()
                .name("brainfog-sync-rt".into())
                .spawn(move || {
                    match tokio::runtime::Builder::new_current_thread()
                        .enable_all()
                        .build()
                    {
                        Ok(rt) => {
                            let handle = rt.handle().clone();
                            if tx.send(Ok(handle)).is_ok() {
                                rt.block_on(std::future::pending::<()>());
                            }
                        }
                        Err(e) => {
                            let _ = tx.send(Err(e.to_string()));
                        }
                    }
                })
                .map_err(|e| e.to_string())?;
            rx.recv().map_err(|e| e.to_string())?
        })
        .as_ref()
        .map_err(|_| SyncTransportFehler::Offline("Async-Laufzeit nicht verfügbar".into()))
}

/// Runs an owned async future synchronously on the shared sync runtime thread without panicking
/// or spawning OS threads when called inside an existing tokio runtime.
fn block_on<T, F>(future: F) -> Result<T, SyncTransportFehler>
where
    F: Future<Output = Result<T, SyncTransportFehler>> + Send + 'static,
    T: Send + 'static,
{
    let handle = sync_runtime()?;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    handle.spawn(async move {
        let _ = tx.send(future.await);
    });
    rx.recv()
        .map_err(|_| SyncTransportFehler::Offline("Sync-Ausführung abgebrochen".into()))?
}

fn sha256_hex(daten: &[u8]) -> String {
    let digest = Sha256::digest(daten);
    hex_klein(&digest)
}

fn hex_klein(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn hmac_sha256(key: &[u8], daten: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key size");
    mac.update(daten);
    mac.finalize().into_bytes().into()
}

/// RFC-3986 percent-encoding for a single URI path segment (or full path when `behalte_slash` is true).
fn uri_kodieren(eingabe: &str, behalte_slash: bool) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(eingabe.len());
    for b in eingabe.bytes() {
        let unreserved = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if unreserved || (behalte_slash && b == b'/') {
            out.push(b as char);
        } else {
            let _ = write!(&mut out, "%{b:02X}");
        }
    }
    out
}

fn endpoint_parsen(raw: &str) -> Result<(String, String, String), SyncTransportFehler> {
    let getrimmt = raw.trim().trim_end_matches('/');
    if getrimmt.is_empty() {
        return Err(SyncTransportFehler::Konfiguration(
            "Endpoint darf nicht leer sein.".into(),
        ));
    }
    let url = reqwest::Url::parse(getrimmt)
        .map_err(|_| SyncTransportFehler::Konfiguration("Ungültige Endpoint-URL.".into()))?;
    let schema = url.scheme();
    if schema != "https" && schema != "http" {
        return Err(SyncTransportFehler::Konfiguration(
            "Nur http:// oder https:// Endpoints werden unterstützt.".into(),
        ));
    }
    let host_name = url
        .host_str()
        .ok_or_else(|| SyncTransportFehler::Konfiguration("Endpoint hat keinen Host.".into()))?;
    let ist_loopback = host_name.eq_ignore_ascii_case("localhost")
        || host_name
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if schema == "http" && !ist_loopback {
        return Err(SyncTransportFehler::Konfiguration(
            "Für entfernte Sync-Server ist https:// Pflicht (http:// ist nur lokal für 127.0.0.1/localhost erlaubt).".into(),
        ));
    }
    let host_header = match url.port() {
        Some(port) => format!("{host_name}:{port}"),
        None => host_name.to_string(),
    };
    let basis_pfad = url.path().trim_end_matches('/').to_string();
    let basis_url = format!("{schema}://{host_header}{basis_pfad}");
    Ok((basis_url, host_header, basis_pfad))
}

/// Upper bound for a single sync HTTP response (64 MiB) to prevent OOM from rogue servers.
const MAX_ANTWORT_BYTES: usize = 64 * 1024 * 1024;

/// Validates a remote object key against path traversal (`..`, `.`), backslashes, NUL bytes,
/// and empty segments.
fn schluessel_pruefen(schluessel: &str) -> Result<&str, SyncTransportFehler> {
    let sauber = schluessel.trim_start_matches('/');
    if sauber.is_empty()
        || sauber.contains('\0')
        || sauber.contains('\\')
        || sauber
            .split('/')
            .any(|seg| seg.is_empty() || seg == "." || seg == "..")
    {
        return Err(SyncTransportFehler::Konfiguration(
            "Ungültiger Sync-Objektschlüssel.".into(),
        ));
    }
    Ok(sauber)
}

fn geheimer_auth_header(wert: &str) -> Result<reqwest::header::HeaderValue, SyncTransportFehler> {
    let mut v = reqwest::header::HeaderValue::from_str(wert).map_err(|_| {
        SyncTransportFehler::Konfiguration("Ungültige Zeichen im Authorization-Header.".into())
    })?;
    v.set_sensitive(true);
    Ok(v)
}

async fn lese_antwort_begrenzt(
    mut resp: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, SyncTransportFehler> {
    if resp.content_length().is_some_and(|n| n > max_bytes as u64) {
        return Err(SyncTransportFehler::Format(
            "Antwort des Sync-Servers überschreitet das Größenlimit.".into(),
        ));
    }
    let mut out = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| klassifiziere_netz_fehler(&e))?
    {
        if out.len().saturating_add(chunk.len()) > max_bytes {
            return Err(SyncTransportFehler::Format(
                "Antwort des Sync-Servers überschreitet das Größenlimit.".into(),
            ));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

fn prefix_normalisieren(prefix: &str) -> Result<String, SyncTransportFehler> {
    let bereinigt = prefix.trim().trim_matches('/');
    if bereinigt.is_empty() {
        Ok(String::new())
    } else {
        schluessel_pruefen(bereinigt)?;
        Ok(format!("{bereinigt}/"))
    }
}

/// Result of AWS SigV4 signing for a single HTTP request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SigV4Signatur {
    pub amz_date: String,
    pub payload_hash: String,
    pub canonical_request: String,
    pub string_to_sign: String,
    pub authorization: String,
}

/// Computes an AWS Signature Version 4 header set (used by S3, Cloudflare R2, Backblaze B2, MinIO).
///
/// `kanonischer_pfad` must already be RFC-3986 percent-encoded (matching the HTTP request path).
#[allow(clippy::too_many_arguments)]
pub fn sigv4_signieren(
    methode: &str,
    host: &str,
    kanonischer_pfad: &str,
    query: &str,
    payload_hash: &str,
    zeitpunkt: DateTime<Utc>,
    region: &str,
    service: &str,
    access_key_id: &str,
    secret_access_key: &str,
) -> SigV4Signatur {
    let amz_date = zeitpunkt.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = zeitpunkt.format("%Y%m%d").to_string();
    let canonical_uri = if kanonischer_pfad.starts_with('/') {
        kanonischer_pfad.to_string()
    } else {
        format!("/{kanonischer_pfad}")
    };
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";
    let canonical_headers =
        format!("host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n");
    let canonical_request = format!(
        "{methode}\n{canonical_uri}\n{query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let credential_scope = format!("{date_stamp}/{region}/{service}/aws4_request");
    let canonical_hash = sha256_hex(canonical_request.as_bytes());
    let string_to_sign =
        format!("AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{canonical_hash}");

    let mut k_secret = Vec::with_capacity(4 + secret_access_key.len());
    k_secret.extend_from_slice(b"AWS4");
    k_secret.extend_from_slice(secret_access_key.as_bytes());
    let k_date = hmac_sha256(&k_secret, date_stamp.as_bytes());
    k_secret.zeroize();
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex_klein(&hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key_id}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );

    SigV4Signatur {
        amz_date,
        payload_hash: payload_hash.to_string(),
        canonical_request,
        string_to_sign,
        authorization,
    }
}

/// Configuration for [`S3Speicher`] (Cloudflare R2, AWS S3, Backblaze B2, Hetzner, MinIO).
#[derive(Clone)]
pub struct S3Konfig {
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    pub prefix: String,
    pub access_key_id: String,
    pub secret_access_key: Geheimnis,
}

impl fmt::Debug for S3Konfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("S3Konfig")
            .field("endpoint", &self.endpoint)
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("prefix", &self.prefix)
            .field("access_key_id", &self.access_key_id)
            .field("secret_access_key", &self.secret_access_key)
            .finish()
    }
}

/// Path-style S3/R2 storage backend signed with AWS SigV4.
pub struct S3Speicher {
    http: reqwest::Client,
    basis_url: String,
    host_header: String,
    basis_pfad: String,
    bucket: String,
    region: String,
    prefix: String,
    access_key_id: String,
    secret_access_key: Geheimnis,
}

impl fmt::Debug for S3Speicher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("S3Speicher")
            .field("basis_url", &self.basis_url)
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("prefix", &self.prefix)
            .field("access_key_id", &self.access_key_id)
            .field("secret_access_key", &self.secret_access_key)
            .finish()
    }
}

impl S3Speicher {
    pub fn neu(konfig: S3Konfig) -> Result<Self, SyncTransportFehler> {
        let (basis_url, host_header, basis_pfad) = endpoint_parsen(&konfig.endpoint)?;
        let bucket = konfig.bucket.trim().trim_matches('/').to_string();
        if bucket.is_empty() || bucket.contains('/') {
            return Err(SyncTransportFehler::Konfiguration(
                "S3-Bucket darf nicht leer sein und keine Schrägstriche enthalten.".into(),
            ));
        }
        let access_key_id = konfig.access_key_id.trim().to_string();
        if access_key_id.is_empty() || konfig.secret_access_key.is_empty() {
            return Err(SyncTransportFehler::Konfiguration(
                "Access-Key-ID und Secret-Access-Key müssen gesetzt sein.".into(),
            ));
        }
        let region = if konfig.region.trim().is_empty() {
            STANDARD_S3_REGION.to_string()
        } else {
            konfig.region.trim().to_string()
        };
        let http = http_client_bauen(&basis_url)?;
        Ok(Self {
            http,
            basis_url,
            host_header,
            basis_pfad,
            bucket,
            region,
            prefix: prefix_normalisieren(&konfig.prefix)?,
            access_key_id,
            secret_access_key: konfig.secret_access_key,
        })
    }

    fn objekt_pfad(&self, schluessel: &str) -> Result<String, SyncTransportFehler> {
        let sauber = schluessel_pruefen(schluessel)?;
        let bucket_kod = uri_kodieren(&self.bucket, false);
        let rest_kod = uri_kodieren(&format!("{}{sauber}", self.prefix), true);
        if self.basis_pfad.is_empty() {
            Ok(format!("/{bucket_kod}/{rest_kod}"))
        } else {
            Ok(format!("{}/{bucket_kod}/{rest_kod}", self.basis_pfad))
        }
    }

    fn bucket_pfad(&self) -> String {
        let bucket_kod = uri_kodieren(&self.bucket, false);
        if self.basis_pfad.is_empty() {
            format!("/{bucket_kod}")
        } else {
            format!("{}/{bucket_kod}", self.basis_pfad)
        }
    }

    fn url_fuer_pfad(&self, kanonischer_pfad: &str) -> String {
        let ohne_basis = kanonischer_pfad
            .strip_prefix(&self.basis_pfad)
            .unwrap_or(kanonischer_pfad);
        format!("{}{ohne_basis}", self.basis_url)
    }

    fn senden(
        &self,
        methode: Method,
        pfad: &str,
        body: Option<&[u8]>,
        content_type: Option<&str>,
    ) -> Result<(StatusCode, Vec<u8>), SyncTransportFehler> {
        let (status, _, bytes) =
            self.senden_mit_bedingung(methode, pfad, body, content_type, None)?;
        Ok((status, bytes))
    }

    fn senden_mit_bedingung(
        &self,
        methode: Method,
        pfad: &str,
        body: Option<&[u8]>,
        content_type: Option<&str>,
        bedingung: Option<(HeaderName, String)>,
    ) -> Result<(StatusCode, Option<String>, Vec<u8>), SyncTransportFehler> {
        let payload = body.unwrap_or(&[]);
        let payload_hash = sha256_hex(payload);
        let signatur = sigv4_signieren(
            methode.as_str(),
            &self.host_header,
            pfad,
            "",
            &payload_hash,
            Utc::now(),
            &self.region,
            S3_SERVICE,
            &self.access_key_id,
            self.secret_access_key.as_str(),
        );
        let auth_header = geheimer_auth_header(&signatur.authorization)?;
        let url = self.url_fuer_pfad(pfad);
        let http = self.http.clone();
        let host = self.host_header.clone();
        let body_vec = body.map(|b| b.to_vec());
        let ct = content_type.map(str::to_string);

        block_on(async move {
            let mut req = http
                .request(methode, &url)
                .header(HOST, host)
                .header("x-amz-date", signatur.amz_date)
                .header("x-amz-content-sha256", signatur.payload_hash)
                .header(AUTHORIZATION, auth_header);
            if let Some(ct) = ct {
                req = req.header(CONTENT_TYPE, ct);
            }
            if let Some((name, wert)) = bedingung {
                req = req.header(name, wert);
            }
            if let Some(bytes) = body_vec {
                req = req.body(bytes);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| klassifiziere_netz_fehler(&e))?;
            let status = resp.status();
            let etag = resp
                .headers()
                .get(ETAG)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let bytes = lese_antwort_begrenzt(resp, MAX_ANTWORT_BYTES).await?;
            Ok((status, etag, bytes))
        })
    }

    /// Checks bucket reachability and credentials via a signed `HEAD /{bucket}` request.
    pub fn verbindung_testen(&self) -> Result<(), SyncTransportFehler> {
        let pfad = self.bucket_pfad();
        let (status, _) = self.senden(Method::HEAD, &pfad, None, None)?;
        match status {
            s if s.is_success() => Ok(()),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt)
            }
            StatusCode::NOT_FOUND => Err(SyncTransportFehler::NichtGefunden(format!(
                "Bucket '{}'",
                self.bucket
            ))),
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }),
        }
    }
}

impl SyncSpeicher for S3Speicher {
    fn manifest_roh_laden(&self) -> lern_core::Result<Option<ManifestRohStand>> {
        let pfad = self
            .objekt_pfad(MANIFEST_KEY)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, etag, bytes) = self
            .senden_mit_bedingung(Method::GET, &pfad, None, None, None)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => {
                let revision =
                    etag_erforderlich(etag).map_err(SyncTransportFehler::als_core_fehler)?;
                Ok(Some(ManifestRohStand {
                    daten: bytes,
                    revision,
                }))
            }
            StatusCode::NOT_FOUND => Ok(None),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn manifest_roh_speichern(
        &self,
        daten: &[u8],
        erwartete_revision: Option<&str>,
    ) -> lern_core::Result<String> {
        let pfad = self
            .objekt_pfad(MANIFEST_KEY)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let bedingung =
            cas_header(erwartete_revision).map_err(SyncTransportFehler::als_core_fehler)?;
        let content_type = if daten.starts_with(&FORMAT_MAGIC) {
            "application/octet-stream"
        } else {
            "application/json"
        };
        let (status, etag, _) = self
            .senden_mit_bedingung(
                Method::PUT,
                &pfad,
                Some(daten),
                Some(content_type),
                Some(bedingung),
            )
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => {
                etag_erforderlich(etag).map_err(SyncTransportFehler::als_core_fehler)
            }
            StatusCode::PRECONDITION_FAILED | StatusCode::CONFLICT => {
                Err(lern_core::Error::Rejected(
                    "remote manifest changed concurrently; retry sync".into(),
                ))
            }
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn blob_vorhanden(&self, schluessel: &str) -> lern_core::Result<bool> {
        let pfad = self
            .objekt_pfad(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, _) = self
            .senden(Method::HEAD, &pfad, None, None)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => Ok(true),
            StatusCode::NOT_FOUND => Ok(false),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn blob_laden(&self, schluessel: &str) -> lern_core::Result<Vec<u8>> {
        let pfad = self
            .objekt_pfad(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, bytes) = self
            .senden(Method::GET, &pfad, None, None)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => Ok(bytes),
            StatusCode::NOT_FOUND => {
                Err(SyncTransportFehler::NichtGefunden(schluessel.to_string()).als_core_fehler())
            }
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> lern_core::Result<()> {
        let pfad = self
            .objekt_pfad(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, _) = self
            .senden(
                Method::PUT,
                &pfad,
                Some(daten),
                Some("application/octet-stream"),
            )
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => Ok(()),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn papierkorb_sichern(
        &self,
        pfad: &str,
        zeitstempel: DateTime<Utc>,
        daten: &[u8],
    ) -> lern_core::Result<String> {
        let schluessel = papierkorb_schluessel(pfad, zeitstempel)?;
        self.blob_speichern(&schluessel, daten)?;
        Ok(schluessel)
    }
}

/// Authentication method for [`WebDavSpeicher`].
#[derive(Clone)]
pub enum WebDavAuth {
    Basic {
        benutzer: String,
        passwort: Geheimnis,
    },
    Bearer(Geheimnis),
}

impl fmt::Debug for WebDavAuth {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WebDavAuth::Basic { benutzer, passwort } => f
                .debug_struct("Basic")
                .field("benutzer", benutzer)
                .field("passwort", passwort)
                .finish(),
            WebDavAuth::Bearer(token) => f.debug_tuple("Bearer").field(token).finish(),
        }
    }
}

impl WebDavAuth {
    fn header_wert(&self) -> Geheimnis {
        match self {
            WebDavAuth::Basic { benutzer, passwort } => {
                let mut roh = format!("{benutzer}:{}", passwort.as_str());
                let kodiert = BASE64.encode(roh.as_bytes());
                roh.zeroize();
                Geheimnis::neu(format!("Basic {kodiert}"))
            }
            WebDavAuth::Bearer(token) => Geheimnis::neu(format!("Bearer {}", token.as_str())),
        }
    }
}

/// Configuration for [`WebDavSpeicher`] (Nextcloud, Hetzner Storage Box, standard WebDAV).
#[derive(Clone, Debug)]
pub struct WebDavKonfig {
    pub basis_url: String,
    pub auth: WebDavAuth,
}

/// Standard HTTP WebDAV storage backend (`GET`/`PUT`/`HEAD`/`MKCOL`).
pub struct WebDavSpeicher {
    http: reqwest::Client,
    basis_url: String,
    auth: WebDavAuth,
    /// Tracks parent directories already ensured via `MKCOL` during this instance's lifetime.
    bekannte_ordner: Mutex<HashSet<String>>,
}

impl fmt::Debug for WebDavSpeicher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WebDavSpeicher")
            .field("basis_url", &self.basis_url)
            .field("auth", &self.auth)
            .finish()
    }
}

impl WebDavSpeicher {
    pub fn neu(konfig: WebDavKonfig) -> Result<Self, SyncTransportFehler> {
        let (basis_url, _, _) = endpoint_parsen(&konfig.basis_url)?;
        match &konfig.auth {
            WebDavAuth::Basic { benutzer, passwort } => {
                if benutzer.trim().is_empty() || passwort.is_empty() {
                    return Err(SyncTransportFehler::Konfiguration(
                        "WebDAV-Benutzername und Passwort müssen gesetzt sein.".into(),
                    ));
                }
            }
            WebDavAuth::Bearer(token) => {
                if token.is_empty() {
                    return Err(SyncTransportFehler::Konfiguration(
                        "WebDAV-Token darf nicht leer sein.".into(),
                    ));
                }
            }
        }
        let http = http_client_bauen(&basis_url)?;
        Ok(Self {
            http,
            basis_url,
            auth: konfig.auth,
            bekannte_ordner: Mutex::new(HashSet::new()),
        })
    }

    fn url_fuer_schluessel(&self, schluessel: &str) -> Result<String, SyncTransportFehler> {
        let sauber = schluessel_pruefen(schluessel)?;
        Ok(format!("{}/{}", self.basis_url, uri_kodieren(sauber, true)))
    }

    fn senden(
        &self,
        methode: Method,
        url: String,
        body: Option<&[u8]>,
        content_type: Option<&str>,
    ) -> Result<(StatusCode, Vec<u8>), SyncTransportFehler> {
        let (status, _, bytes) =
            self.senden_mit_bedingung(methode, url, body, content_type, None)?;
        Ok((status, bytes))
    }

    fn senden_mit_bedingung(
        &self,
        methode: Method,
        url: String,
        body: Option<&[u8]>,
        content_type: Option<&str>,
        bedingung: Option<(HeaderName, String)>,
    ) -> Result<(StatusCode, Option<String>, Vec<u8>), SyncTransportFehler> {
        let http = self.http.clone();
        let auth_raw = self.auth.header_wert();
        let auth_header = geheimer_auth_header(auth_raw.as_str())?;
        drop(auth_raw);
        let body_vec = body.map(|b| b.to_vec());
        let ct = content_type.map(str::to_string);

        block_on(async move {
            let mut req = http
                .request(methode, &url)
                .header(AUTHORIZATION, auth_header);
            if let Some(ct) = ct {
                req = req.header(CONTENT_TYPE, ct);
            }
            if let Some((name, wert)) = bedingung {
                req = req.header(name, wert);
            }
            if let Some(bytes) = body_vec {
                req = req.body(bytes);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| klassifiziere_netz_fehler(&e))?;
            let status = resp.status();
            let etag = resp
                .headers()
                .get(ETAG)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let bytes = lese_antwort_begrenzt(resp, MAX_ANTWORT_BYTES).await?;
            Ok((status, etag, bytes))
        })
    }

    /// Creates missing parent directories along `schluessel` using `MKCOL`.
    fn eltern_ordner_anlegen(&self, schluessel: &str) -> Result<(), SyncTransportFehler> {
        let sauber = schluessel_pruefen(schluessel)?;
        let Some((eltern, _)) = sauber.rsplit_once('/') else {
            return Ok(());
        };
        let mkcol = Method::from_bytes(b"MKCOL").expect("valid HTTP method");
        let mut laufend = String::new();
        for segment in eltern.split('/').filter(|s| !s.is_empty()) {
            if !laufend.is_empty() {
                laufend.push('/');
            }
            laufend.push_str(segment);
            if self
                .bekannte_ordner
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .contains(&laufend)
            {
                continue;
            }
            let url = format!("{}/", self.url_fuer_schluessel(&laufend)?);
            let (status, _) = self.senden(mkcol.clone(), url, None, None)?;
            match status {
                // 201 Created, 200/204 OK, 405 Method Not Allowed (already exists), 301 Moved
                s if s.is_success()
                    || s == StatusCode::METHOD_NOT_ALLOWED
                    || s == StatusCode::MOVED_PERMANENTLY =>
                {
                    self.bekannte_ordner
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(laufend.clone());
                }
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                    return Err(SyncTransportFehler::Unberechtigt);
                }
                other => {
                    return Err(SyncTransportFehler::Server {
                        status: other.as_u16(),
                    });
                }
            }
        }
        Ok(())
    }

    /// Checks WebDAV base collection reachability and credentials via `HEAD {basis_url}/`.
    pub fn verbindung_testen(&self) -> Result<(), SyncTransportFehler> {
        let url = format!("{}/", self.basis_url);
        let (status, _) = self.senden(Method::HEAD, url, None, None)?;
        match status {
            s if s.is_success() => Ok(()),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt)
            }
            StatusCode::NOT_FOUND => {
                Err(SyncTransportFehler::NichtGefunden("WebDAV-Ordner".into()))
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }),
        }
    }
}

impl SyncSpeicher for WebDavSpeicher {
    fn manifest_roh_laden(&self) -> lern_core::Result<Option<ManifestRohStand>> {
        let url = self
            .url_fuer_schluessel(MANIFEST_KEY)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, etag, bytes) = self
            .senden_mit_bedingung(Method::GET, url, None, None, None)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => {
                let revision =
                    etag_erforderlich(etag).map_err(SyncTransportFehler::als_core_fehler)?;
                Ok(Some(ManifestRohStand {
                    daten: bytes,
                    revision,
                }))
            }
            StatusCode::NOT_FOUND => Ok(None),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn manifest_roh_speichern(
        &self,
        daten: &[u8],
        erwartete_revision: Option<&str>,
    ) -> lern_core::Result<String> {
        let url = self
            .url_fuer_schluessel(MANIFEST_KEY)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let bedingung =
            cas_header(erwartete_revision).map_err(SyncTransportFehler::als_core_fehler)?;
        let content_type = if daten.starts_with(&FORMAT_MAGIC) {
            "application/octet-stream"
        } else {
            "application/json"
        };
        let (status, etag, _) = self
            .senden_mit_bedingung(
                Method::PUT,
                url,
                Some(daten),
                Some(content_type),
                Some(bedingung),
            )
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => {
                etag_erforderlich(etag).map_err(SyncTransportFehler::als_core_fehler)
            }
            StatusCode::PRECONDITION_FAILED | StatusCode::CONFLICT => {
                Err(lern_core::Error::Rejected(
                    "remote manifest changed concurrently; retry sync".into(),
                ))
            }
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn blob_vorhanden(&self, schluessel: &str) -> lern_core::Result<bool> {
        let url = self
            .url_fuer_schluessel(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, _) = self
            .senden(Method::HEAD, url, None, None)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => Ok(true),
            StatusCode::NOT_FOUND => Ok(false),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn blob_laden(&self, schluessel: &str) -> lern_core::Result<Vec<u8>> {
        let url = self
            .url_fuer_schluessel(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, bytes) = self
            .senden(Method::GET, url, None, None)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => Ok(bytes),
            StatusCode::NOT_FOUND => {
                Err(SyncTransportFehler::NichtGefunden(schluessel.to_string()).als_core_fehler())
            }
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> lern_core::Result<()> {
        self.eltern_ordner_anlegen(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let url = self
            .url_fuer_schluessel(schluessel)
            .map_err(SyncTransportFehler::als_core_fehler)?;
        let (status, _) = self
            .senden(
                Method::PUT,
                url,
                Some(daten),
                Some("application/octet-stream"),
            )
            .map_err(SyncTransportFehler::als_core_fehler)?;
        match status {
            s if s.is_success() => Ok(()),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                Err(SyncTransportFehler::Unberechtigt.als_core_fehler())
            }
            other => Err(SyncTransportFehler::Server {
                status: other.as_u16(),
            }
            .als_core_fehler()),
        }
    }

    fn papierkorb_sichern(
        &self,
        pfad: &str,
        zeitstempel: DateTime<Utc>,
        daten: &[u8],
    ) -> lern_core::Result<String> {
        let schluessel = papierkorb_schluessel(pfad, zeitstempel)?;
        self.blob_speichern(&schluessel, daten)?;
        Ok(schluessel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex as StdMutex};
    use std::thread;

    use chrono::TimeZone;

    #[derive(Debug, Clone)]
    struct MockAnfrage {
        methode: String,
        pfad: String,
        header: BTreeMap<String, String>,
        body: Vec<u8>,
    }

    struct MockAntwort {
        status: u16,
        grund: &'static str,
        etag: Option<String>,
        body: Vec<u8>,
    }

    impl MockAntwort {
        fn ok(body: Vec<u8>) -> Self {
            Self {
                status: 200,
                grund: "OK",
                etag: None,
                body,
            }
        }
        fn status(status: u16, grund: &'static str) -> Self {
            Self {
                status,
                grund,
                etag: None,
                body: Vec::new(),
            }
        }
        fn mit_etag(mut self, etag: impl Into<String>) -> Self {
            self.etag = Some(etag.into());
            self
        }
    }

    fn accept_mit_timeout(
        listener: &TcpListener,
        grenze: Duration,
    ) -> Result<std::net::TcpStream, &'static str> {
        let frist = std::time::Instant::now() + grenze;
        loop {
            match listener.accept() {
                Ok((stream, _)) => {
                    stream.set_nonblocking(false).expect("blocking stream");
                    stream
                        .set_read_timeout(Some(grenze))
                        .expect("set read timeout");
                    stream
                        .set_write_timeout(Some(grenze))
                        .expect("set write timeout");
                    return Ok(stream);
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if std::time::Instant::now() >= frist {
                        return Err("mock server timed out waiting for connection");
                    }
                    thread::sleep(Duration::from_millis(5));
                }
                Err(e) => panic!("accept: {e}"),
            }
        }
    }

    /// Minimal HTTP/1.1 mock server on `127.0.0.1:0` handling `anzahl` sequential requests.
    fn starte_mock_server<F>(
        anzahl: usize,
        handler: F,
    ) -> (
        String,
        Arc<StdMutex<Vec<MockAnfrage>>>,
        thread::JoinHandle<()>,
    )
    where
        F: Fn(&MockAnfrage) -> MockAntwort + Send + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        listener
            .set_nonblocking(true)
            .expect("nonblocking mock listener");
        let addr = listener.local_addr().expect("local addr");
        let protokolliert = Arc::new(StdMutex::new(Vec::new()));
        let proto_clone = Arc::clone(&protokolliert);

        let handle = thread::spawn(move || {
            for _ in 0..anzahl {
                let mut stream =
                    accept_mit_timeout(&listener, crate::TEST_SERVER_TIMEOUT).expect("accept");
                let req = lese_http_anfrage(&mut stream);
                let resp = handler(&req);
                proto_clone.lock().unwrap().push(req);
                let etag_zeile = match &resp.etag {
                    Some(wert) => format!("ETag: {wert}\r\n"),
                    None => String::new(),
                };
                let head = format!(
                    "HTTP/1.1 {} {}\r\n{}Content-Length: {}\r\nConnection: close\r\n\r\n",
                    resp.status,
                    resp.grund,
                    etag_zeile,
                    resp.body.len()
                );
                stream.write_all(head.as_bytes()).expect("write head");
                stream.write_all(&resp.body).expect("write body");
                stream.flush().expect("flush");
            }
        });

        (format!("http://{addr}"), protokolliert, handle)
    }

    #[test]
    fn mock_server_accept_times_out_instead_of_hanging() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        listener.set_nonblocking(true).expect("nonblocking");
        assert!(accept_mit_timeout(&listener, Duration::from_millis(20)).is_err());
    }

    fn lese_http_anfrage(stream: &mut std::net::TcpStream) -> MockAnfrage {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        let header_ende = loop {
            let n = stream.read(&mut chunk).expect("read header");
            assert!(n > 0, "unexpected EOF reading HTTP request");
            buf.extend_from_slice(&chunk[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break pos + 4;
            }
        };
        let header_text = String::from_utf8_lossy(&buf[..header_ende]).to_string();
        let mut zeilen = header_text.lines();
        let erste = zeilen.next().expect("request line");
        let mut teile = erste.split_whitespace();
        let methode = teile.next().expect("method").to_string();
        let pfad = teile.next().expect("path").to_string();
        let mut header = BTreeMap::new();
        for zeile in zeilen {
            if let Some((k, v)) = zeile.split_once(':') {
                header.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
        let content_len: usize = header
            .get("content-length")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        let mut body = buf[header_ende..].to_vec();
        while body.len() < content_len {
            let n = stream.read(&mut chunk).expect("read body");
            if n == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..n]);
        }
        body.truncate(content_len);
        MockAnfrage {
            methode,
            pfad,
            header,
            body,
        }
    }

    #[test]
    fn sigv4_testvektor_deterministisch() {
        // Official AWS S3 SigV4 GET Object reference inputs (without optional Range header).
        let zeit = Utc.with_ymd_and_hms(2013, 5, 24, 0, 0, 0).unwrap();
        let empty_hash = sha256_hex(b"");
        assert_eq!(
            empty_hash,
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );

        let sig = sigv4_signieren(
            "GET",
            "examplebucket.s3.amazonaws.com",
            "/test.txt",
            "",
            &empty_hash,
            zeit,
            "us-east-1",
            "s3",
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        );

        let expected_canonical = concat!(
            "GET\n",
            "/test.txt\n",
            "\n",
            "host:examplebucket.s3.amazonaws.com\n",
            "x-amz-content-sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n",
            "x-amz-date:20130524T000000Z\n",
            "\n",
            "host;x-amz-content-sha256;x-amz-date\n",
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(sig.canonical_request, expected_canonical);

        let expected_sts = format!(
            "AWS4-HMAC-SHA256\n20130524T000000Z\n20130524/us-east-1/s3/aws4_request\n{}",
            sha256_hex(expected_canonical.as_bytes())
        );
        assert_eq!(sig.string_to_sign, expected_sts);

        // Independently verified AWS SigV4 HMAC-SHA256 reference signature (never self-computed).
        const EXPECTED_SIG: &str =
            "df548e2ce037944d03f3e68682813b093763996d597cf890ca3d9037fd231eb4";
        assert_eq!(
            sig.authorization,
            format!(
                "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature={EXPECTED_SIG}"
            )
        );
        // Secret key must never appear in Authorization header.
        assert!(!sig.authorization.contains("wJalrXUtnFEMI"));
    }

    #[test]
    fn s3_basis_pfad_mit_percent_encoding_kein_doppel_encoding() {
        let s3 = S3Speicher::neu(S3Konfig {
            endpoint: "https://storage.example.com/my%20s3".into(),
            bucket: "mein-bucket".into(),
            region: "auto".into(),
            prefix: "mein ordner".into(),
            access_key_id: "AKIA_TEST".into(),
            secret_access_key: Geheimnis::neu("GEHEIM"),
        })
        .unwrap();

        let pfad = s3.objekt_pfad("notizen/a b.md").unwrap();
        assert_eq!(pfad, "/my%20s3/mein-bucket/mein%20ordner/notizen/a%20b.md");
        assert!(!pfad.contains("%2520"));

        let url = s3.url_fuer_pfad(&pfad);
        assert_eq!(
            url,
            "https://storage.example.com/my%20s3/mein-bucket/mein%20ordner/notizen/a%20b.md"
        );

        let zeit = Utc.with_ymd_and_hms(2026, 12, 12, 0, 0, 0).unwrap();
        let sig = sigv4_signieren(
            "GET",
            "storage.example.com",
            &pfad,
            "",
            &sha256_hex(b""),
            zeit,
            "auto",
            "s3",
            "AKIA_TEST",
            "GEHEIM",
        );
        assert!(sig
            .canonical_request
            .contains("\n/my%20s3/mein-bucket/mein%20ordner/notizen/a%20b.md\n"));
        assert!(!sig.canonical_request.contains("%2520"));
    }

    #[test]
    fn s3_speicher_roundtrip_und_fehlerklassen() {
        let store: Arc<StdMutex<BTreeMap<String, Vec<u8>>>> =
            Arc::new(StdMutex::new(BTreeMap::new()));
        let store_srv = Arc::clone(&store);
        // 8 requests: verbindung_testen, manifest_laden(404), manifest_speichern, manifest_laden(200),
        // blob_vorhanden(404), blob_speichern, blob_vorhanden(200), blob_laden, papierkorb_sichern = 9 requests
        let (endpoint, anfragen, handle) = starte_mock_server(9, move |req| {
            // Every S3 request must carry SigV4 headers.
            assert!(
                req.header
                    .get("authorization")
                    .is_some_and(|a| a.starts_with("AWS4-HMAC-SHA256 Credential=AKIA_TEST/")),
                "missing SigV4 header on {} {}",
                req.methode,
                req.pfad
            );
            assert!(req.header.contains_key("x-amz-date"));
            assert!(req.header.contains_key("x-amz-content-sha256"));

            let mut db = store_srv.lock().unwrap();
            match (req.methode.as_str(), req.pfad.as_str()) {
                ("HEAD", "/mein-bucket") => MockAntwort::status(200, "OK"),
                ("PUT", pfad) => {
                    db.insert(pfad.to_string(), req.body.clone());
                    MockAntwort::status(200, "OK").mit_etag("\"s3-etag-1\"")
                }
                ("HEAD", pfad) => {
                    if db.contains_key(pfad) {
                        MockAntwort::status(200, "OK")
                    } else {
                        MockAntwort::status(404, "Not Found")
                    }
                }
                ("GET", pfad) => match db.get(pfad) {
                    Some(bytes) => MockAntwort::ok(bytes.clone()).mit_etag("\"s3-etag-1\""),
                    None => MockAntwort::status(404, "Not Found"),
                },
                _ => MockAntwort::status(405, "Method Not Allowed"),
            }
        });

        let secret = "SEHR_GEHEIMER_S3_SCHLUESSEL_999";
        let konfig = S3Konfig {
            endpoint,
            bucket: "mein-bucket".into(),
            region: "auto".into(),
            prefix: "vault".into(),
            access_key_id: "AKIA_TEST".into(),
            secret_access_key: Geheimnis::neu(secret),
        };
        assert!(!format!("{konfig:?}").contains(secret));

        let s3 = S3Speicher::neu(konfig).expect("create S3Speicher");
        assert!(!format!("{s3:?}").contains(secret));

        s3.verbindung_testen().expect("verbindung_testen");
        assert!(s3.manifest_laden().expect("empty manifest").is_none());

        let manifest = SyncManifest::neu();
        let rev = s3
            .manifest_speichern(&manifest, None)
            .expect("save manifest");
        assert_eq!(rev, "\"s3-etag-1\"");
        let geladen = s3.manifest_laden().expect("load manifest").unwrap();
        assert_eq!(geladen.manifest, manifest);
        assert_eq!(geladen.revision, "\"s3-etag-1\"");

        let blob_key = "blobs/abcdef0123456789";
        assert!(!s3.blob_vorhanden(blob_key).expect("blob missing"));
        s3.blob_speichern(blob_key, b"hallo welt")
            .expect("save blob");
        assert!(s3.blob_vorhanden(blob_key).expect("blob exists"));
        assert_eq!(s3.blob_laden(blob_key).expect("load blob"), b"hallo welt");

        let ts = Utc.with_ymd_and_hms(2026, 12, 12, 1, 2, 3).unwrap();
        let snap = s3
            .papierkorb_sichern("notizen/test.md", ts, b"alt")
            .expect("trash snapshot");
        assert!(snap.starts_with("papierkorb/"));

        handle.join().expect("server thread");
        let geloggt = anfragen.lock().unwrap();
        assert_eq!(geloggt.len(), 9);
        assert_eq!(geloggt[0].pfad, "/mein-bucket");
        assert_eq!(geloggt[1].pfad, "/mein-bucket/vault/manifest.json");
        assert_eq!(
            geloggt[2].header.get("if-none-match").map(String::as_str),
            Some("*")
        );
        assert!(geloggt[8]
            .pfad
            .starts_with("/mein-bucket/vault/papierkorb/"));
    }

    #[test]
    fn s3_auth_und_offline_fehler_ohne_secret_leak() {
        let secret = "GEHEIM_S3_AUTH_403";
        let (endpoint, _, handle) =
            starte_mock_server(1, |_| MockAntwort::status(403, "Forbidden"));
        let s3 = S3Speicher::neu(S3Konfig {
            endpoint,
            bucket: "b".into(),
            region: "auto".into(),
            prefix: String::new(),
            access_key_id: "AKIA".into(),
            secret_access_key: Geheimnis::neu(secret),
        })
        .unwrap();

        let err = s3.verbindung_testen().unwrap_err();
        assert_eq!(err, SyncTransportFehler::Unberechtigt);
        assert!(!err.to_string().contains(secret));
        handle.join().unwrap();

        // Bind & immediately drop a port so connecting fails cleanly as Offline.
        let free = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = free.local_addr().unwrap().port();
        drop(free);
        let offline_s3 = S3Speicher::neu(S3Konfig {
            endpoint: format!("http://127.0.0.1:{closed_port}"),
            bucket: "b".into(),
            region: "auto".into(),
            prefix: String::new(),
            access_key_id: "AKIA".into(),
            secret_access_key: Geheimnis::neu(secret),
        })
        .unwrap();
        let off_err = offline_s3.verbindung_testen().unwrap_err();
        assert!(matches!(off_err, SyncTransportFehler::Offline(_)));
        assert!(!off_err.to_string().contains(secret));
    }

    #[test]
    fn webdav_speicher_mkcol_basic_auth_und_roundtrip() {
        let store: Arc<StdMutex<BTreeMap<String, Vec<u8>>>> =
            Arc::new(StdMutex::new(BTreeMap::new()));
        let store_srv = Arc::clone(&store);
        let expected_auth = format!("Basic {}", BASE64.encode(b"nutzer:geheim_pw_42"));
        let expected_auth_srv = expected_auth.clone();

        // Requests:
        // 1: HEAD /dav/ (verbindung_testen)
        // 2: GET /dav/manifest.json (404)
        // 3: PUT /dav/manifest.json (201)
        // 4: GET /dav/manifest.json (200)
        // 5: MKCOL /dav/blobs/ (405 Method Not Allowed - already exists)
        // 6: MKCOL /dav/blobs/ab/ (201 Created)
        // 7: PUT /dav/blobs/ab/cd (201 Created)
        // 8: HEAD /dav/blobs/ab/cd (200)
        // 9: GET /dav/blobs/ab/cd (200)
        let (base, anfragen, handle) = starte_mock_server(9, move |req| {
            assert_eq!(
                req.header.get("authorization").map(String::as_str),
                Some(expected_auth_srv.as_str())
            );
            let mut db = store_srv.lock().unwrap();
            match (req.methode.as_str(), req.pfad.as_str()) {
                ("HEAD", "/dav/") => MockAntwort::status(200, "OK"),
                ("MKCOL", "/dav/blobs/") => MockAntwort::status(405, "Method Not Allowed"),
                ("MKCOL", _) => MockAntwort::status(201, "Created"),
                ("PUT", pfad) => {
                    db.insert(pfad.to_string(), req.body.clone());
                    MockAntwort::status(201, "Created").mit_etag("\"dav-etag-1\"")
                }
                ("HEAD", pfad) => {
                    if db.contains_key(pfad) {
                        MockAntwort::status(200, "OK")
                    } else {
                        MockAntwort::status(404, "Not Found")
                    }
                }
                ("GET", pfad) => match db.get(pfad) {
                    Some(bytes) => MockAntwort::ok(bytes.clone()).mit_etag("\"dav-etag-1\""),
                    None => MockAntwort::status(404, "Not Found"),
                },
                _ => MockAntwort::status(500, "Unexpected"),
            }
        });

        let konfig = WebDavKonfig {
            basis_url: format!("{base}/dav"),
            auth: WebDavAuth::Basic {
                benutzer: "nutzer".into(),
                passwort: Geheimnis::neu("geheim_pw_42"),
            },
        };
        assert!(!format!("{konfig:?}").contains("geheim_pw_42"));

        let dav = WebDavSpeicher::neu(konfig).expect("create WebDavSpeicher");
        assert!(!format!("{dav:?}").contains("geheim_pw_42"));

        dav.verbindung_testen().expect("verbindung_testen");
        assert!(dav.manifest_laden().expect("empty manifest").is_none());

        let manifest = SyncManifest::neu();
        let rev = dav
            .manifest_speichern(&manifest, None)
            .expect("save manifest");
        assert_eq!(rev, "\"dav-etag-1\"");
        let geladen = dav.manifest_laden().expect("load manifest").unwrap();
        assert_eq!(geladen.manifest, manifest);
        assert_eq!(geladen.revision, "\"dav-etag-1\"");

        dav.blob_speichern("blobs/ab/cd", b"blob-daten")
            .expect("put blob with mkcol");
        assert!(dav.blob_vorhanden("blobs/ab/cd").expect("blob head"));
        assert_eq!(
            dav.blob_laden("blobs/ab/cd").expect("blob get"),
            b"blob-daten"
        );

        handle.join().expect("server thread");
        let geloggt = anfragen.lock().unwrap();
        assert_eq!(
            geloggt[2].header.get("if-none-match").map(String::as_str),
            Some("*")
        );
        assert_eq!(geloggt[4].methode, "MKCOL");
        assert_eq!(geloggt[4].pfad, "/dav/blobs/");
        assert_eq!(geloggt[5].methode, "MKCOL");
        assert_eq!(geloggt[5].pfad, "/dav/blobs/ab/");
    }

    #[test]
    fn webdav_bearer_und_401_fehler() {
        let token = "GEHEIMES_BEARER_TOKEN_XYZ";
        let expected = format!("Bearer {token}");
        let (base, _, handle) = starte_mock_server(1, move |req| {
            assert_eq!(
                req.header.get("authorization").map(String::as_str),
                Some(expected.as_str())
            );
            MockAntwort::status(401, "Unauthorized")
        });

        let dav = WebDavSpeicher::neu(WebDavKonfig {
            basis_url: format!("{base}/dav"),
            auth: WebDavAuth::Bearer(Geheimnis::neu(token)),
        })
        .unwrap();
        let err = dav.verbindung_testen().unwrap_err();
        assert_eq!(err, SyncTransportFehler::Unberechtigt);
        assert!(!err.to_string().contains(token));
        handle.join().unwrap();
    }

    #[test]
    fn schluessel_traversal_und_sensitiver_header() {
        for bad in ["../secret", "a/../b", "a/./b", "a\\b", "", "a//b"] {
            assert!(
                schluessel_pruefen(bad).is_err(),
                "key {bad:?} must be rejected"
            );
        }
        assert!(prefix_normalisieren("../escape").is_err());
        let h = geheimer_auth_header("Bearer geheim").unwrap();
        assert!(h.is_sensitive());
    }

    #[test]
    fn block_on_reuses_runtime_outside_and_inside_tokio() {
        let rt1 = sync_runtime().unwrap() as *const tokio::runtime::Handle;
        let rt2 = sync_runtime().unwrap() as *const tokio::runtime::Handle;
        assert_eq!(rt1, rt2);

        let wert = block_on(async { Ok::<_, SyncTransportFehler>(42usize) }).unwrap();
        assert_eq!(wert, 42);

        let aussen = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let verschachtelt =
            aussen.block_on(async { block_on(async { Ok::<_, SyncTransportFehler>("ok") }) });
        assert_eq!(verschachtelt.unwrap(), "ok");
    }

    #[test]
    fn endpoint_erzwingt_https_ausserhalb_von_loopback() {
        assert!(endpoint_parsen("https://dav.example.com/files").is_ok());
        assert!(endpoint_parsen("http://127.0.0.1:8080/dav").is_ok());
        assert!(endpoint_parsen("http://localhost:9000").is_ok());
        assert!(endpoint_parsen("http://[::1]:8080/dav").is_ok());
        for schlecht in [
            "http://remote.example",
            "http://dav.example.com/files",
            "http://localhost.evil.example/dav",
            "http://192.168.1.10:8080/dav",
            "http://0.0.0.0:8080/dav",
            "ftp://dav.example.com/files",
        ] {
            assert!(
                matches!(
                    endpoint_parsen(schlecht),
                    Err(SyncTransportFehler::Konfiguration(_))
                ),
                "endpoint {schlecht:?} must be rejected"
            );
        }
    }

    #[test]
    fn cas_header_and_secret_debug_masking_behave_safely() {
        assert_eq!(cas_header(None), Ok((IF_NONE_MATCH, "*".to_string())));
        assert_eq!(
            cas_header(Some("\"etag-1\"")),
            Ok((IF_MATCH, "\"etag-1\"".to_string()))
        );
        assert_eq!(
            cas_header(Some(" \"etag-1\" ")),
            Ok((IF_MATCH, "\"etag-1\"".to_string()))
        );
        assert!(matches!(
            cas_header(Some("")),
            Err(SyncTransportFehler::Format(_))
        ));
        assert!(matches!(
            cas_header(Some("   \t ")),
            Err(SyncTransportFehler::Format(_))
        ));

        assert_eq!(
            etag_erforderlich(Some(" \"etag-1\" ".into())),
            Ok("\"etag-1\"".to_string())
        );
        assert!(matches!(
            etag_erforderlich(None),
            Err(SyncTransportFehler::Format(_))
        ));
        assert!(matches!(
            etag_erforderlich(Some(String::new())),
            Err(SyncTransportFehler::Format(_))
        ));
        assert!(matches!(
            etag_erforderlich(Some("  \t ".into())),
            Err(SyncTransportFehler::Format(_))
        ));

        let s3 = S3Konfig {
            endpoint: "https://s3.example.com".into(),
            bucket: "vault".into(),
            region: "auto".into(),
            prefix: String::new(),
            access_key_id: "AKIA-TEST".into(),
            secret_access_key: Geheimnis::neu("super-secret-s3-value"),
        };
        let s3_dbg = format!("{s3:?}");
        assert!(!s3_dbg.contains("super-secret-s3-value"));
        assert!(s3_dbg.contains("<verborgen>"));

        let dav_basic = WebDavAuth::Basic {
            benutzer: "user".into(),
            passwort: Geheimnis::neu("super-secret-dav-pw"),
        };
        let dav_bearer = WebDavAuth::Bearer(Geheimnis::neu("super-secret-bearer"));
        assert!(!format!("{dav_basic:?}").contains("super-secret-dav-pw"));
        assert!(!format!("{dav_bearer:?}").contains("super-secret-bearer"));
    }

    #[test]
    fn s3_manifest_ohne_oder_mit_leerem_etag_wird_abgelehnt() {
        let antworten = Arc::new(StdMutex::new(std::collections::VecDeque::from([
            MockAntwort::ok(b"{}".to_vec()),
            MockAntwort::ok(b"{}".to_vec()).mit_etag(""),
            MockAntwort::ok(b"{}".to_vec()).mit_etag("   "),
            MockAntwort::status(200, "OK"),
            MockAntwort::status(200, "OK").mit_etag("  "),
        ])));
        let antworten_srv = Arc::clone(&antworten);
        let (endpoint, anfragen, handle) = starte_mock_server(5, move |_| {
            antworten_srv
                .lock()
                .unwrap()
                .pop_front()
                .expect("prepared response")
        });

        let s3 = S3Speicher::neu(S3Konfig {
            endpoint,
            bucket: "mein-bucket".into(),
            region: "auto".into(),
            prefix: String::new(),
            access_key_id: "AKIA_TEST".into(),
            secret_access_key: Geheimnis::neu("GEHEIM"),
        })
        .unwrap();

        // Missing, empty, and whitespace-only ETags on GET must fail.
        assert!(s3.manifest_roh_laden().is_err());
        assert!(s3.manifest_roh_laden().is_err());
        assert!(s3.manifest_roh_laden().is_err());

        // Empty or whitespace expected revision must fail locally without sending a PUT.
        assert!(s3.manifest_roh_speichern(b"{}", Some("")).is_err());
        assert!(s3.manifest_roh_speichern(b"{}", Some(" \t ")).is_err());

        // Missing or whitespace-only ETag on PUT 200 must also fail.
        assert!(s3.manifest_roh_speichern(b"{}", None).is_err());
        assert!(s3
            .manifest_roh_speichern(b"{}", Some("\"etag-1\""))
            .is_err());

        handle.join().expect("server thread");
        let geloggt = anfragen.lock().unwrap();
        assert_eq!(geloggt.len(), 5);
        assert_eq!(
            geloggt[3].header.get("if-none-match").map(String::as_str),
            Some("*")
        );
        assert_eq!(
            geloggt[4].header.get("if-match").map(String::as_str),
            Some("\"etag-1\"")
        );
    }

    #[test]
    fn webdav_manifest_ohne_oder_mit_leerem_etag_wird_abgelehnt() {
        let antworten = Arc::new(StdMutex::new(std::collections::VecDeque::from([
            MockAntwort::ok(b"{}".to_vec()),
            MockAntwort::ok(b"{}".to_vec()).mit_etag(""),
            MockAntwort::ok(b"{}".to_vec()).mit_etag("   "),
            MockAntwort::status(201, "Created"),
            MockAntwort::status(204, "No Content").mit_etag("  "),
        ])));
        let antworten_srv = Arc::clone(&antworten);
        let (base, anfragen, handle) = starte_mock_server(5, move |_| {
            antworten_srv
                .lock()
                .unwrap()
                .pop_front()
                .expect("prepared response")
        });

        let dav = WebDavSpeicher::neu(WebDavKonfig {
            basis_url: format!("{base}/dav"),
            auth: WebDavAuth::Bearer(Geheimnis::neu("TOKEN")),
        })
        .unwrap();

        // Missing, empty, and whitespace-only ETags on GET must fail.
        assert!(dav.manifest_roh_laden().is_err());
        assert!(dav.manifest_roh_laden().is_err());
        assert!(dav.manifest_roh_laden().is_err());

        // Empty or whitespace expected revision must fail locally without sending a PUT.
        assert!(dav.manifest_roh_speichern(b"{}", Some("")).is_err());
        assert!(dav.manifest_roh_speichern(b"{}", Some(" \t ")).is_err());

        // Missing or whitespace-only ETag on PUT 2xx must also fail.
        assert!(dav.manifest_roh_speichern(b"{}", None).is_err());
        assert!(dav
            .manifest_roh_speichern(b"{}", Some("\"dav-etag-1\""))
            .is_err());

        handle.join().expect("server thread");
        let geloggt = anfragen.lock().unwrap();
        assert_eq!(geloggt.len(), 5);
        assert_eq!(
            geloggt[3].header.get("if-none-match").map(String::as_str),
            Some("*")
        );
        assert_eq!(
            geloggt[4].header.get("if-match").map(String::as_str),
            Some("\"dav-etag-1\"")
        );
    }

    #[test]
    fn lese_antwort_begrenzt_enforces_size_limit_for_known_and_chunked_bodies() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let srv = tokio::spawn(async move {
                for resp in [
                    "HTTP/1.1 200 OK\r\nContent-Length: 20\r\nConnection: close\r\n\r\n12345678901234567890",
                    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n6\r\nabcdef\r\n6\r\nghijkm\r\n0\r\n\r\n",
                    "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nokay",
                ] {
                    let (mut sock, _) = listener.accept().await.unwrap();
                    let mut buf = [0u8; 512];
                    let _ = sock.read(&mut buf).await;
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.shutdown().await;
                }
            });

            let client = http_client_bauen(&format!("http://{addr}")).unwrap();
            // 1. Declared Content-Length > limit (8) -> Format error.
            let r1 = client.get(format!("http://{addr}/1")).send().await.unwrap();
            assert!(matches!(
                lese_antwort_begrenzt(r1, 8).await,
                Err(SyncTransportFehler::Format(_))
            ));
            // 2. Chunked stream exceeding limit (8) -> Format error.
            let r2 = client.get(format!("http://{addr}/2")).send().await.unwrap();
            assert!(matches!(
                lese_antwort_begrenzt(r2, 8).await,
                Err(SyncTransportFehler::Format(_))
            ));
            // 3. Body within limit succeeds.
            let r3 = client.get(format!("http://{addr}/3")).send().await.unwrap();
            assert_eq!(lese_antwort_begrenzt(r3, 8).await.unwrap(), b"okay");

            srv.await.unwrap();
            Ok(())
        })
        .unwrap();
    }

    fn lese_http_anfrage_optional(stream: &mut std::net::TcpStream) -> Option<MockAnfrage> {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        let header_ende = loop {
            match stream.read(&mut chunk) {
                Ok(0) => {
                    assert!(
                        buf.is_empty(),
                        "unexpected EOF mid-header reading HTTP request"
                    );
                    return None;
                }
                Ok(n) => {
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        break pos + 4;
                    }
                }
                Err(e)
                    if buf.is_empty()
                        && matches!(
                            e.kind(),
                            std::io::ErrorKind::ConnectionReset
                                | std::io::ErrorKind::BrokenPipe
                                | std::io::ErrorKind::UnexpectedEof
                        ) =>
                {
                    return None;
                }
                Err(e) => panic!("read header: {e}"),
            }
        };
        let header_text = String::from_utf8_lossy(&buf[..header_ende]).to_string();
        let mut zeilen = header_text.lines();
        let erste = zeilen.next().expect("request line");
        let mut teile = erste.split_whitespace();
        let methode = teile.next().expect("method").to_string();
        let pfad = teile.next().expect("path").to_string();
        let mut header = BTreeMap::new();
        for zeile in zeilen {
            if let Some((k, v)) = zeile.split_once(':') {
                header.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
        let content_len: usize = header
            .get("content-length")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        let mut body = buf[header_ende..].to_vec();
        while body.len() < content_len {
            let n = stream.read(&mut chunk).expect("read body");
            if n == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..n]);
        }
        body.truncate(content_len);
        Some(MockAnfrage {
            methode,
            pfad,
            header,
            body,
        })
    }

    #[test]
    fn s3_keepalive_reuses_tcp_connection_and_worker_thread_in_spawn_blocking() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind keepalive server");
        listener
            .set_nonblocking(true)
            .expect("nonblocking listener");
        let addr = listener.local_addr().expect("local addr");
        let accepts = Arc::new(AtomicUsize::new(0));
        let accepts_srv = Arc::clone(&accepts);

        let srv = thread::spawn(move || {
            let mut db: BTreeMap<String, Vec<u8>> = BTreeMap::new();
            let mut erledigt = 0usize;
            while erledigt < 20 {
                let mut stream =
                    accept_mit_timeout(&listener, crate::TEST_SERVER_TIMEOUT).expect("accept");
                accepts_srv.fetch_add(1, Ordering::SeqCst);
                while erledigt < 20 {
                    let Some(req) = lese_http_anfrage_optional(&mut stream) else {
                        break;
                    };
                    let (status, grund) = match req.methode.as_str() {
                        "HEAD" => {
                            if db.contains_key(&req.pfad) {
                                (200, "OK")
                            } else {
                                (404, "Not Found")
                            }
                        }
                        "PUT" => {
                            db.insert(req.pfad, req.body);
                            (200, "OK")
                        }
                        _ => (405, "Method Not Allowed"),
                    };
                    let head = format!(
                        "HTTP/1.1 {status} {grund}\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n"
                    );
                    stream.write_all(head.as_bytes()).expect("write head");
                    stream.flush().expect("flush");
                    erledigt += 1;
                }
            }
        });

        let s3 = Arc::new(
            S3Speicher::neu(S3Konfig {
                endpoint: format!("http://{addr}"),
                bucket: "mein-bucket".into(),
                region: "auto".into(),
                prefix: "vault".into(),
                access_key_id: "AKIA_TEST".into(),
                secret_access_key: Geheimnis::neu("GEHEIM"),
            })
            .expect("create S3Speicher"),
        );

        // 5 sequential HEAD + PUT pairs outside tokio (10 requests).
        for i in 0..5 {
            let key = format!("blobs/chunk-{i:02}");
            assert!(!s3.blob_vorhanden(&key).expect("head before put"));
            s3.blob_speichern(&key, format!("daten-{i}").as_bytes())
                .expect("put blob");
        }

        // 5 sequential HEAD + PUT pairs inside tokio::task::spawn_blocking (10 requests),
        // also verifying that block_on reuses a single persistent worker thread (0 per-request spawns).
        let aussen = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("outer runtime");
        let s3_bg = Arc::clone(&s3);
        let worker_ids = aussen.block_on(async move {
            tokio::task::spawn_blocking(move || {
                let mut ids = Vec::new();
                for i in 5..10 {
                    let (tid, name) = block_on(async {
                        Ok::<_, SyncTransportFehler>((
                            thread::current().id(),
                            thread::current().name().map(str::to_string),
                        ))
                    })
                    .expect("worker thread probe");
                    assert_eq!(name.as_deref(), Some("brainfog-sync-rt"));
                    ids.push(tid);

                    let key = format!("blobs/chunk-{i:02}");
                    assert!(!s3_bg.blob_vorhanden(&key).expect("head before put"));
                    s3_bg
                        .blob_speichern(&key, format!("daten-{i}").as_bytes())
                        .expect("put blob");
                }
                ids
            })
            .await
            .expect("spawn_blocking join")
        });

        srv.join().expect("keepalive server thread");

        let tcp_accepts = accepts.load(Ordering::SeqCst);
        assert!(
            tcp_accepts <= 2,
            "expected <= 2 TCP accepts for 20 sequential HTTP requests with keep-alive, got {tcp_accepts}"
        );
        assert!(
            worker_ids.windows(2).all(|w| w[0] == w[1]),
            "expected block_on inside spawn_blocking to reuse one persistent worker thread, got {worker_ids:?}"
        );
    }
}
