//! Crash detection run marker (`.lern/lauf-marker.json`), strict log redaction,
//! and diagnostic report formatting (0.8.58, CR2632).
//!
//! Everything here is pure Rust and device-local (`.lern/` is never synced to Vault Git).
//! Redaction guarantees that user paths, email addresses, vault paths, and secrets never
//! leave the device in crash or technical feedback reports.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::applog;
use crate::atomic::write_json;
use crate::error::Result;
use crate::vault::LOCAL_DIR;
use crate::Vault;

/// Run marker written on startup and removed on clean exit.
pub const MARKER_DATEI: &str = "lauf-marker.json";
/// Per-vault OS lock file preventing a second instance from raising false crash alerts.
const LOCK_DATEI: &str = "lauf-marker.lock";
/// Tracks the last acknowledged `panics.log` digest so the same panic is never reported twice.
const QUITTIERT_DATEI: &str = "absturz-quittiert.json";
/// Maximum number of recent `.lern/app.log` lines attached to diagnostic reports.
pub const APP_LOG_ZEILEN: usize = 50;
/// Cap for the extracted panic snippet so huge backtraces stay readable in Markdown feedback.
const PANIC_MAX_ZEILEN: usize = 80;
const PANIC_MAX_BYTES: usize = 8 * 1024;

static MARKER_SPERRE: Mutex<()> = Mutex::new(());
static LAUF_SPERREN: OnceLock<Mutex<HashMap<PathBuf, File>>> = OnceLock::new();

fn lauf_sperren() -> &'static Mutex<HashMap<PathBuf, File>> {
    LAUF_SPERREN.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Device-local marker stored at `<vault>/.lern/lauf-marker.json` while Brainfog is running.
/// Field order is alphabetical so JSON output has sorted keys (`docs/FORMAT.md`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaufMarker {
    pub arch: String,
    pub breadcrumb: String,
    pub breadcrumb_am: String,
    pub gestartet_am: String,
    pub os: String,
    pub pid: u32,
    pub version: String,
}

/// Sanitized summary of a Windows Application Error (Event ID 1000) for `lern-app.exe`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WindowsAbsturzEreignis.ts"))]
pub struct WindowsAbsturzEreignis {
    pub ausnahmecode: String,
    pub modul: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub modul_version: Option<String>,
    pub offset: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub zeitpunkt: Option<String>,
}

/// Crash finding handed to the UI banner and pre-filled into the feedback dialog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbsturzBefund.ts"))]
pub struct AbsturzBefund {
    pub app_log_zeilen: Vec<String>,
    pub arch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub breadcrumb: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub breadcrumb_am: Option<String>,
    pub diagnose_markdown: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gestartet_am: Option<String>,
    pub grund: String,
    pub os: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub panic_auszug: Option<String>,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub windows_ereignis: Option<WindowsAbsturzEreignis>,
}

/// Newly detected, unacknowledged panic log entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeuePanic {
    pub auszug: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct QuittiertStand {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    panics_sha256: Option<String>,
}

pub fn marker_pfad(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(MARKER_DATEI)
}

fn lock_pfad(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(LOCK_DATEI)
}

fn quittiert_pfad(vault: &Vault) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(QUITTIERT_DATEI)
}

fn jetzt_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S%:z").to_string()
}

/// Reads the current run marker if present and valid JSON.
pub fn lese_marker(vault: &Vault) -> Option<LaufMarker> {
    let bytes = fs::read(marker_pfad(vault)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Records the start of a new app run in `<vault>/.lern/lauf-marker.json`.
/// Returns any leftover marker from a previous run that did not exit cleanly.
/// If another running instance already holds `<vault>/.lern/lauf-marker.lock`,
/// leaves its marker untouched and returns `Ok(None)` to avoid false alarms.
pub fn starte_lauf(vault: &Vault, version: &str) -> Result<Option<LaufMarker>> {
    let _guard = MARKER_SPERRE.lock().unwrap_or_else(|e| e.into_inner());
    let root = vault.root().to_path_buf();
    let local_dir = root.join(LOCAL_DIR);
    fs::create_dir_all(&local_dir).map_err(crate::error::io(&local_dir))?;

    // Drop any previous handle held by this same process before acquiring a fresh lock.
    lauf_sperren()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&root);

    let lock_path = lock_pfad(vault);
    let lock_file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&lock_path)
        .map_err(crate::error::io(&lock_path))?;
    if lock_file.try_lock().is_err() {
        return Ok(None);
    }

    let pfad = marker_pfad(vault);
    let alt = fs::read(&pfad)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<LaufMarker>(&bytes).ok());
    let jetzt = jetzt_iso();
    let neu = LaufMarker {
        arch: std::env::consts::ARCH.to_string(),
        breadcrumb: "start".to_string(),
        breadcrumb_am: jetzt.clone(),
        gestartet_am: jetzt,
        os: std::env::consts::OS.to_string(),
        pid: std::process::id(),
        version: version.to_string(),
    };
    write_json(&pfad, &neu)?;
    lauf_sperren()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(root, lock_file);
    Ok(alt)
}

/// Atomically updates and flushes the breadcrumb in `.lern/lauf-marker.json`.
/// Best-effort: never fails or blocks the caller if the marker is missing or owned by another instance.
pub fn setze_breadcrumb(vault: &Vault, schritt: &str) {
    let _guard = MARKER_SPERRE.lock().unwrap_or_else(|e| e.into_inner());
    if !lauf_sperren()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .contains_key(vault.root())
    {
        return;
    }
    let pfad = marker_pfad(vault);
    let Ok(bytes) = fs::read(&pfad) else {
        return;
    };
    let Ok(mut marker) = serde_json::from_slice::<LaufMarker>(&bytes) else {
        return;
    };
    marker.breadcrumb = schritt.to_string();
    marker.breadcrumb_am = jetzt_iso();
    let _ = write_json(&pfad, &marker);
}

/// Removes `.lern/lauf-marker.json` on clean shutdown or vault switch if this instance owns the lock.
pub fn beende_lauf(vault: &Vault) {
    let _guard = MARKER_SPERRE.lock().unwrap_or_else(|e| e.into_inner());
    let gehalten = lauf_sperren()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(vault.root());
    if gehalten.is_some() {
        let _ = crate::atomic::remove_file(&marker_pfad(vault));
    }
}

/// Checks whether `panic_pfad` contains a panic entry not yet acknowledged for this vault.
pub fn pruefe_panic_log(vault: &Vault, panic_pfad: &Path) -> Option<NeuePanic> {
    let bytes = fs::read(panic_pfad).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() {
        return None;
    }
    let sha256 = hex_sha256(&bytes);
    let quittiert = fs::read(quittiert_pfad(vault))
        .ok()
        .and_then(|b| serde_json::from_slice::<QuittiertStand>(&b).ok())
        .and_then(|s| s.panics_sha256);
    if quittiert.as_deref() == Some(sha256.as_str()) {
        return None;
    }
    let auszug = letzter_panic_eintrag(&text);
    Some(NeuePanic { auszug, sha256 })
}

/// Marks a panic log digest as acknowledged so the same panic is not flagged on future starts.
pub fn panic_quittieren(vault: &Vault, sha256: &str) -> Result<()> {
    let stand = QuittiertStand {
        panics_sha256: Some(sha256.to_string()),
    };
    write_json(&quittiert_pfad(vault), &stand)
}

fn hex_sha256(bytes: &[u8]) -> String {
    let hash = Sha256::digest(bytes);
    let mut out = String::with_capacity(hash.len() * 2);
    for b in hash {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn letzter_panic_eintrag(text: &str) -> String {
    let start = text.rfind("=== PANIC ").unwrap_or(0);
    let abschnitt = text[start..].trim();
    let mut zeilen = Vec::new();
    let mut bytes = 0usize;
    for zeile in abschnitt.lines().take(PANIC_MAX_ZEILEN) {
        if bytes + zeile.len() + 1 > PANIC_MAX_BYTES && !zeilen.is_empty() {
            zeilen.push("[... gekuerzt ...]");
            break;
        }
        bytes += zeile.len() + 1;
        zeilen.push(zeile);
    }
    zeilen.join("\n")
}

/// Builds a sanitized crash finding from a leftover run marker and/or an unacknowledged panic.
/// Returns `None` when neither signal is present.
pub fn baue_befund(
    vault: &Vault,
    app_version: &str,
    alter_marker: Option<&LaufMarker>,
    panic_auszug: Option<&str>,
    windows_ereignis: Option<WindowsAbsturzEreignis>,
) -> Option<AbsturzBefund> {
    if alter_marker.is_none() && panic_auszug.is_none() {
        return None;
    }

    let grund = match (alter_marker.is_some(), panic_auszug.is_some()) {
        (true, true) => "beides",
        (true, false) => "unerwartet_beendet",
        (false, true) => "panic",
        (false, false) => return None,
    };

    let vault_root = Some(vault.root());
    let version = alter_marker
        .map(|m| m.version.clone())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| app_version.to_string());
    let os = alter_marker
        .map(|m| m.os.clone())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| std::env::consts::OS.to_string());
    let arch = alter_marker
        .map(|m| m.arch.clone())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| std::env::consts::ARCH.to_string());
    let gestartet_am = alter_marker.map(|m| m.gestartet_am.clone());
    let breadcrumb = alter_marker.map(|m| redaktiere_mit_vault(&m.breadcrumb, vault_root));
    let breadcrumb_am = alter_marker.map(|m| m.breadcrumb_am.clone());

    let panic_bereinigt = panic_auszug
        .map(|p| redaktiere_mit_vault(p, vault_root))
        .filter(|p| !p.trim().is_empty());

    let app_log_zeilen: Vec<String> = applog::letzte(vault, APP_LOG_ZEILEN)
        .into_iter()
        .map(|z| redaktiere_mit_vault(&z, vault_root))
        .collect();

    let windows_ereignis = windows_ereignis.map(|e| bereinige_windows_ereignis(e, vault_root));

    let diagnose_markdown = format_absturz_markdown(
        grund,
        &version,
        &os,
        &arch,
        gestartet_am.as_deref(),
        breadcrumb.as_deref(),
        breadcrumb_am.as_deref(),
        windows_ereignis.as_ref(),
        panic_bereinigt.as_deref(),
        &app_log_zeilen,
    );

    Some(AbsturzBefund {
        app_log_zeilen,
        arch,
        breadcrumb,
        breadcrumb_am,
        diagnose_markdown,
        gestartet_am,
        grund: grund.to_string(),
        os,
        panic_auszug: panic_bereinigt,
        version,
        windows_ereignis,
    })
}

/// Formats the strictly redacted technical log section attached when the learner ticks
/// "Technische Log-Zeilen anhängen (ohne Lerndaten)" in the normal feedback dialog.
pub fn technischer_log_abschnitt(vault: &Vault, app_version: &str) -> String {
    let zeilen: Vec<String> = applog::letzte(vault, APP_LOG_ZEILEN)
        .into_iter()
        .map(|z| redaktiere_mit_vault(&z, Some(vault.root())))
        .collect();
    let mut out = String::from("## Technische Diagnose (ohne Lerndaten)\n\n");
    out.push_str(&format!("- App-Version: {app_version}\n"));
    out.push_str(&format!(
        "- System: {} {}\n",
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
    if zeilen.is_empty() {
        out.push_str("- App-Log: keine Einträge vorhanden\n");
    } else {
        out.push_str(&format!(
            "\n### App-Log (letzte {} Zeilen, bereinigt)\n\n{}",
            zeilen.len(),
            markdown_codeblock(&zeilen.join("\n"))
        ));
    }
    out
}

/// Wraps `inhalt` in a CommonMark code fence longer than any backtick run inside `inhalt`.
fn markdown_codeblock(inhalt: &str) -> String {
    let mut max_ticks = 0usize;
    let mut lauf = 0usize;
    for b in inhalt.bytes() {
        if b == b'`' {
            lauf += 1;
            if lauf > max_ticks {
                max_ticks = lauf;
            }
        } else {
            lauf = 0;
        }
    }
    let zaun = "`".repeat(max_ticks.max(2) + 1);
    format!("{zaun}text\n{inhalt}\n{zaun}\n")
}

#[allow(clippy::too_many_arguments)]
fn format_absturz_markdown(
    grund: &str,
    version: &str,
    os: &str,
    arch: &str,
    gestartet_am: Option<&str>,
    breadcrumb: Option<&str>,
    breadcrumb_am: Option<&str>,
    windows_ereignis: Option<&WindowsAbsturzEreignis>,
    panic_auszug: Option<&str>,
    app_log_zeilen: &[String],
) -> String {
    let grund_text = match grund {
        "beides" => "Unerwartetes Beenden + Panic-Log",
        "panic" => "Neuer Panic-Log-Eintrag",
        _ => "Unerwartetes Beenden (Lauf-Marker noch vorhanden)",
    };
    let mut out = String::from("## Absturz-Diagnose (automatisch bereinigt)\n\n");
    out.push_str(&format!("- Grund: {grund_text}\n"));
    out.push_str(&format!("- App-Version: {version}\n"));
    out.push_str(&format!("- System: {os} {arch}\n"));
    if let Some(start) = gestartet_am {
        out.push_str(&format!("- Gestartet am: {start}\n"));
    }
    if let Some(bc) = breadcrumb {
        if let Some(zeit) = breadcrumb_am {
            out.push_str(&format!("- Letzter Schritt: {bc} ({zeit})\n"));
        } else {
            out.push_str(&format!("- Letzter Schritt: {bc}\n"));
        }
    }
    if let Some(win) = windows_ereignis {
        out.push_str("\n### Windows-Ereignis (Event ID 1000)\n\n");
        out.push_str(&format!("- Ausnahmecode: {}\n", win.ausnahmecode));
        if let Some(ver) = &win.modul_version {
            out.push_str(&format!("- Modul: {} ({ver})\n", win.modul));
        } else {
            out.push_str(&format!("- Modul: {}\n", win.modul));
        }
        out.push_str(&format!("- Offset: {}\n", win.offset));
        if let Some(zeit) = &win.zeitpunkt {
            out.push_str(&format!("- Zeitpunkt: {zeit}\n"));
        }
    }
    if let Some(panic) = panic_auszug {
        out.push_str("\n### Panic-Log (bereinigt)\n\n");
        out.push_str(&markdown_codeblock(panic));
    }
    if !app_log_zeilen.is_empty() {
        out.push_str(&format!(
            "\n### App-Log (letzte {} Zeilen, bereinigt)\n\n{}",
            app_log_zeilen.len(),
            markdown_codeblock(&app_log_zeilen.join("\n"))
        ));
    }
    out
}

fn bereinige_windows_ereignis(
    mut e: WindowsAbsturzEreignis,
    vault_root: Option<&Path>,
) -> WindowsAbsturzEreignis {
    e.modul = dateiname_allein(&redaktiere_mit_vault(&e.modul, vault_root));
    e.ausnahmecode = redaktiere_mit_vault(&e.ausnahmecode, vault_root);
    e.offset = redaktiere_mit_vault(&e.offset, vault_root);
    e.modul_version = e
        .modul_version
        .map(|v| redaktiere_mit_vault(&v, vault_root))
        .filter(|v| !v.is_empty());
    e.zeitpunkt = e
        .zeitpunkt
        .map(|v| redaktiere_mit_vault(&v, vault_root))
        .filter(|v| !v.is_empty());
    e
}

fn dateiname_allein(pfad: &str) -> String {
    pfad.rsplit(['\\', '/'])
        .next()
        .unwrap_or(pfad)
        .trim()
        .to_string()
}

/// Parses the XML output of `wevtutil qe Application "/q:*[System[(EventID=1000)]]" /rd:true /f:xml`
/// and returns the newest matching entry for `exe_name` without any file paths.
/// When `fruehestens` (RFC 3339 timestamp, e.g. `alter_marker.gestartet_am`) is provided,
/// events older than that timestamp or without a valid `SystemTime` are discarded.
pub fn parse_windows_event_1000_xml(
    xml: &str,
    exe_name: &str,
    fruehestens: Option<&str>,
) -> Option<WindowsAbsturzEreignis> {
    // Discard any half-written trailing `<Event>` if stdout hit the byte cap.
    let xml_vollstaendig = match xml.rfind("</Event>") {
        Some(idx) => &xml[..idx + "</Event>".len()],
        None => xml,
    };
    let wrapped = format!("<Events>{xml_vollstaendig}</Events>");
    let doc = roxmltree::Document::parse(&wrapped).ok()?;
    let ziel_exe = dateiname_allein(exe_name).to_ascii_lowercase();
    let min_zeit = fruehestens.and_then(|s| DateTime::parse_from_rfc3339(s).ok());

    for event in doc
        .root_element()
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "Event")
    {
        let zeitpunkt = event
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "System")
            .and_then(|sys| {
                sys.children()
                    .find(|n| n.is_element() && n.tag_name().name() == "TimeCreated")
            })
            .and_then(|tc| tc.attribute("SystemTime"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);

        if let Some(min_ts) = min_zeit {
            let Some(event_ts) = zeitpunkt
                .as_deref()
                .and_then(|z| DateTime::parse_from_rfc3339(z).ok())
            else {
                continue;
            };
            if event_ts < min_ts {
                continue;
            }
        }

        let Some(event_data) = event
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "EventData")
        else {
            continue;
        };

        let daten: Vec<(Option<&str>, &str)> = event_data
            .children()
            .filter(|n| n.is_element() && n.tag_name().name() == "Data")
            .map(|d| (d.attribute("Name"), d.text().unwrap_or("").trim()))
            .collect();

        let feld = |name: &str, idx: usize| -> Option<&str> {
            daten
                .iter()
                .find(|(n, _)| n.is_some_and(|k| k.eq_ignore_ascii_case(name)))
                .map(|(_, v)| *v)
                .or_else(|| daten.get(idx).map(|(_, v)| *v))
                .filter(|v| !v.is_empty())
        };

        let Some(app_name) = feld("AppName", 0) else {
            continue;
        };
        if dateiname_allein(app_name).to_ascii_lowercase() != ziel_exe {
            continue;
        }

        let modul = feld("ModuleName", 3)
            .map(dateiname_allein)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "unbekannt".to_string());
        let modul_version = feld("ModuleVersion", 4).map(String::from);
        let ausnahmecode = feld("ExceptionCode", 6)
            .map(format_hex_code)
            .unwrap_or_else(|| "unbekannt".to_string());
        let offset = feld("FaultingOffset", 7)
            .map(format_hex_code)
            .unwrap_or_else(|| "unbekannt".to_string());

        return Some(WindowsAbsturzEreignis {
            ausnahmecode,
            modul,
            modul_version,
            offset,
            zeitpunkt,
        });
    }
    None
}

fn format_hex_code(roh: &str) -> String {
    let s = roh.trim();
    if s.starts_with("0x") || s.starts_with("0X") {
        format!("0x{}", s[2..].to_ascii_lowercase())
    } else if !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit()) {
        format!("0x{}", s.to_ascii_lowercase())
    } else {
        s.to_string()
    }
}

/// Strictly redacts user home paths (`C:\Users\<name>`, `/home/<name>`, `/Users/<name>`),
/// email addresses, and API keys/tokens from diagnostic text.
pub fn redaktiere(text: &str) -> String {
    redaktiere_mit_vault(text, None)
}

/// Same as [`redaktiere`], and also replaces the active vault root path with `<VAULT>`.
pub fn redaktiere_mit_vault(text: &str, vault_root: Option<&Path>) -> String {
    let mut s = text.to_string();
    if let Some(root) = vault_root {
        let roh = root.to_string_lossy();
        if roh.len() >= 4 {
            let normalisiert = roh.replace('\\', "/");
            let windows = roh.replace('/', "\\");
            let escaped = windows.replace('\\', "\\\\");
            for muster in [escaped.as_str(), windows.as_str(), normalisiert.as_str()] {
                if muster.len() >= 4 {
                    s = s.replace(muster, "<VAULT>");
                }
            }
        }
    }
    s = redaktiere_urls(&s);
    s = redaktiere_benutzerpfade(&s);
    s = redaktiere_emails(&s);
    s = redaktiere_auth_header(&s);
    s = redaktiere_schluessel_werte(&s);
    s = redaktiere_bekannte_tokens(&s);
    s
}

/// Redacts URLs (`scheme://...`, including credentials, private calendar links, and query secrets).
fn redaktiere_urls(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        let vor_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if vor_ok && bytes[i].is_ascii_alphabetic() {
            let mut p = i + 1;
            while p < len
                && (bytes[p].is_ascii_alphanumeric() || matches!(bytes[p], b'+' | b'.' | b'-'))
            {
                p += 1;
            }
            if bytes.get(p..p + 3) == Some(b"://") {
                let mut ende = p + 3;
                while ende < len
                    && !matches!(
                        bytes[ende],
                        b' ' | b'\t' | b'\r' | b'\n' | b'"' | b'\'' | b'<' | b'>' | b'\\'
                    )
                {
                    ende += 1;
                }
                while ende > p + 3
                    && matches!(
                        bytes[ende - 1],
                        b'.' | b',' | b';' | b')' | b']' | b'}' | b'!' | b'?'
                    )
                {
                    ende -= 1;
                }
                if ende > p + 3 {
                    out.push_str("<REDACTED>");
                    i = ende;
                    continue;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn ist_pfad_ende(b: u8) -> bool {
    matches!(
        b,
        b'/' | b'\\'
            | b' '
            | b'\t'
            | b'\r'
            | b'\n'
            | b'"'
            | b'\''
            | b')'
            | b']'
            | b'}'
            | b'>'
            | b'<'
            | b','
            | b';'
            | b':'
            | b'|'
            | b'?'
            | b'*'
    )
}

fn redaktiere_benutzerpfade(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        // 1. Windows paths: `C:\Users\<name>`, `C:\\Users\\<name>`, `C:/Users/<name>`,
        //    or relative `\Users\<name>` / `\\Users\\<name>`.
        if let Some((prefix_ende, sep)) = treffe_windows_users(bytes, i) {
            out.push_str(&input[i..prefix_ende]);
            let ende = windows_nutzer_ende(bytes, prefix_ende, sep);
            if ende > prefix_ende {
                out.push_str("<USER>");
                i = ende;
            } else {
                i = prefix_ende;
            }
            continue;
        }

        // 2. Unix / macOS paths: `/home/<name>` and `/Users/<name>` at a non-identifier boundary.
        let vor_ok = i == 0
            || !matches!(
                bytes[i - 1],
                b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-'
            );
        if vor_ok {
            let treffer = if input[i..].starts_with("/home/") {
                Some("/home/".len())
            } else if input[i..].starts_with("/Users/") {
                Some("/Users/".len())
            } else {
                None
            };
            if let Some(plen) = treffer {
                let start = i + plen;
                let mut ende = start;
                while ende < len && !ist_pfad_ende(bytes[ende]) {
                    ende += 1;
                }
                if ende > start {
                    out.push_str(&input[i..start]);
                    out.push_str("<USER>");
                    i = ende;
                    continue;
                }
            }
        }

        // Advance one UTF-8 character.
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Finds the end of the `<name>` segment after `Users<sep>`, supporting Windows user folders
/// containing a space (e.g. `C:\Users\Jane Doe\AppData`) when terminated by the same separator.
fn windows_nutzer_ende(bytes: &[u8], start: usize, sep: &[u8]) -> usize {
    let mut ende = start;
    while ende < bytes.len() && !ist_pfad_ende(bytes[ende]) {
        ende += 1;
    }
    if bytes.get(ende) == Some(&b' ') {
        let mut scan = ende;
        let max = (start + 64).min(bytes.len());
        while scan < max {
            if bytes.get(scan..scan + sep.len()) == Some(sep) {
                return scan;
            }
            if matches!(
                bytes[scan],
                b'/' | b'\\'
                    | b':'
                    | b'\r'
                    | b'\n'
                    | b'"'
                    | b'\''
                    | b')'
                    | b']'
                    | b'}'
                    | b'>'
                    | b'<'
                    | b','
                    | b';'
                    | b'|'
                    | b'='
            ) {
                break;
            }
            scan += 1;
        }
    }
    ende
}

/// Matches `[A-Za-z]:\\Users\\`, `[A-Za-z]:\Users\`, `[A-Za-z]:/Users/`, `\\Users\\`, `\Users\`.
/// Returns `(index_after_separator, separator_bytes)`.
fn treffe_windows_users(bytes: &[u8], i: usize) -> Option<(usize, &'static [u8])> {
    let mut pos = i;
    if pos + 2 < bytes.len() && bytes[pos].is_ascii_alphabetic() && bytes[pos + 1] == b':' {
        // Must not be part of a longer identifier before the drive letter.
        if i > 0 && bytes[i - 1].is_ascii_alphanumeric() {
            return None;
        }
        pos += 2;
    } else if i > 0 && bytes[i - 1].is_ascii_alphanumeric() {
        return None;
    }

    let (sep, sep_len): (&'static [u8], usize) = if bytes.get(pos..pos + 2) == Some(b"\\\\") {
        (b"\\\\", 2)
    } else if bytes.get(pos) == Some(&b'\\') {
        (b"\\", 1)
    } else if pos > i && bytes.get(pos) == Some(&b'/') {
        // Only allow forward slash when a Windows drive letter (`C:/Users/`) preceded it.
        (b"/", 1)
    } else {
        return None;
    };
    pos += sep_len;

    if !bytes
        .get(pos..pos + 5)
        .is_some_and(|w| w.eq_ignore_ascii_case(b"users"))
    {
        return None;
    }
    pos += 5;

    if bytes.get(pos..pos + sep_len) != Some(sep) {
        return None;
    }
    Some((pos + sep_len, sep))
}

fn ist_email_lokal(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'%' | b'+' | b'-')
}

fn ist_email_domain(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')
}

fn redaktiere_emails(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut kopiert = 0usize;
    let mut i = 0usize;

    while i < len {
        if bytes[i] == b'@' {
            let mut l = i;
            while l > kopiert && ist_email_lokal(bytes[l - 1]) {
                l -= 1;
            }
            let mut r = i + 1;
            while r < len && ist_email_domain(bytes[r]) {
                r += 1;
            }
            // Trim trailing dots/hyphens so sentence punctuation is preserved.
            while r > i + 1 && matches!(bytes[r - 1], b'.' | b'-') {
                r -= 1;
            }
            let lokal = &input[l..i];
            let domain = &input[i + 1..r];
            let tld_ok = domain.rsplit_once('.').is_some_and(|(host, tld)| {
                !host.is_empty()
                    && !host.starts_with('.')
                    && !host.starts_with('-')
                    && tld.len() >= 2
                    && tld.bytes().all(|b| b.is_ascii_alphabetic())
            });
            if !lokal.is_empty() && !lokal.starts_with('.') && tld_ok {
                out.push_str(&input[kopiert..l]);
                out.push_str("<REDACTED>");
                kopiert = r;
                i = r;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&input[kopiert..]);
    out
}

fn ist_token_zeichen(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'+' | b'/' | b'=' | b'~')
}

fn redaktiere_auth_header(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        let vor_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if vor_ok {
            let schema = if bytes
                .get(i..i + 7)
                .is_some_and(|w| w.eq_ignore_ascii_case(b"bearer "))
            {
                Some(7)
            } else if bytes
                .get(i..i + 6)
                .is_some_and(|w| w.eq_ignore_ascii_case(b"basic "))
            {
                Some(6)
            } else {
                None
            };
            if let Some(slen) = schema {
                let start = i + slen;
                let mut ende = start;
                while ende < len && ist_token_zeichen(bytes[ende]) {
                    ende += 1;
                }
                if ende.saturating_sub(start) >= 4 {
                    out.push_str(&input[i..start]);
                    out.push_str("<REDACTED>");
                    i = ende;
                    continue;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

const GEHEIM_SCHLUESSEL: &[&str] = &[
    "authorization",
    "refresh_token",
    "access_token",
    "client_secret",
    "private_key",
    "secret_key",
    "access_key",
    "auth_token",
    "xi-api-key",
    "x-api-key",
    "id_token",
    "password",
    "api_key",
    "api-key",
    "apikey",
    "passwd",
    "secret",
    "token",
];

enum WertQuote {
    Keine,
    Einfach(u8),
    EscapedDoppelt,
}

fn redaktiere_schluessel_werte(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        // Allow `_` and `-` before secret suffixes (e.g. `openai_api_key`, `xi-api-key`, `user_password`).
        let vor_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if vor_ok {
            let treffer = GEHEIM_SCHLUESSEL
                .iter()
                .find_map(|&k| {
                    bytes
                        .get(i..i + k.len())
                        .filter(|w| w.eq_ignore_ascii_case(k.as_bytes()))
                        .map(|_| k)
                })
                .or_else(|| {
                    (i > 0
                        && matches!(bytes[i - 1], b'?' | b'&')
                        && bytes
                            .get(i..i + 3)
                            .is_some_and(|w| w.eq_ignore_ascii_case(b"key")))
                    .then_some("key")
                });
            if let Some(key) = treffer {
                let mut pos = i + key.len();
                // Optional closing quote for JSON or escaped JSON keys (`"api_key":` / `\"api_key\":`).
                if bytes.get(pos..pos + 2) == Some(b"\\\"") {
                    pos += 2;
                } else if bytes.get(pos).is_some_and(|&b| b == b'"' || b == b'\'') {
                    pos += 1;
                }
                while pos < len && bytes[pos] == b' ' {
                    pos += 1;
                }
                if bytes.get(pos).is_some_and(|&b| b == b'=' || b == b':') {
                    pos += 1;
                    while pos < len && bytes[pos] == b' ' {
                        pos += 1;
                    }
                    let quote = if bytes.get(pos..pos + 2) == Some(b"\\\"") {
                        pos += 2;
                        WertQuote::EscapedDoppelt
                    } else if let Some(&q) = bytes.get(pos).filter(|&&b| b == b'"' || b == b'\'') {
                        pos += 1;
                        WertQuote::Einfach(q)
                    } else {
                        WertQuote::Keine
                    };
                    let val_start = pos;
                    let mut val_end = val_start;
                    let ist_auth = key.eq_ignore_ascii_case("authorization");
                    match quote {
                        WertQuote::EscapedDoppelt => {
                            while val_end < len
                                && bytes.get(val_end..val_end + 2) != Some(b"\\\"")
                                && !matches!(bytes[val_end], b'"' | b'\r' | b'\n')
                            {
                                val_end += 1;
                            }
                        }
                        WertQuote::Einfach(q) => {
                            while val_end < len
                                && bytes[val_end] != q
                                && !matches!(bytes[val_end], b'\r' | b'\n')
                            {
                                if bytes[val_end] == b'\\' && val_end + 1 < len {
                                    val_end += 2;
                                } else {
                                    val_end += 1;
                                }
                            }
                        }
                        WertQuote::Keine if ist_auth => {
                            // Redact the full Authorization header value (e.g. `Token <secret>`) up to the delimiter.
                            while val_end < len
                                && !matches!(
                                    bytes[val_end],
                                    b'\r'
                                        | b'\n'
                                        | b'"'
                                        | b'\''
                                        | b','
                                        | b';'
                                        | b'}'
                                        | b']'
                                        | b')'
                                        | b'\\'
                                )
                            {
                                val_end += 1;
                            }
                            while val_end > val_start && bytes[val_end - 1] == b' ' {
                                val_end -= 1;
                            }
                        }
                        WertQuote::Keine => {
                            while val_end < len
                                && !matches!(
                                    bytes[val_end],
                                    b' ' | b'\t'
                                        | b'\r'
                                        | b'\n'
                                        | b'"'
                                        | b'\''
                                        | b','
                                        | b';'
                                        | b'}'
                                        | b']'
                                        | b')'
                                        | b'&'
                                        | b'\\'
                                )
                            {
                                val_end += 1;
                            }
                        }
                    }
                    let wert = &input[val_start..val_end];
                    let bereits_auth_redaktiert = ist_auth
                        && (wert.eq_ignore_ascii_case("bearer <REDACTED>")
                            || wert.eq_ignore_ascii_case("basic <REDACTED>"));
                    let ignorieren = wert.is_empty()
                        || bereits_auth_redaktiert
                        || wert.eq_ignore_ascii_case("<REDACTED>")
                        || (!ist_auth
                            && (wert.eq_ignore_ascii_case("bearer")
                                || wert.eq_ignore_ascii_case("basic")))
                        || wert.eq_ignore_ascii_case("null")
                        || wert.eq_ignore_ascii_case("none")
                        || wert.eq_ignore_ascii_case("true")
                        || wert.eq_ignore_ascii_case("false");
                    if !ignorieren {
                        out.push_str(&input[i..val_start]);
                        out.push_str("<REDACTED>");
                        i = val_end;
                        continue;
                    }
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redaktiere_bekannte_tokens(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        let vor_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if vor_ok {
            if let Some(ende) = treffe_token(input, bytes, i) {
                out.push_str("<REDACTED>");
                i = ende;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn treffe_token(input: &str, bytes: &[u8], i: usize) -> Option<usize> {
    let rest = &input[i..];

    // JWT: `eyJ... . eyJ... . ...`
    if rest.starts_with("eyJ") {
        let mut pos = i;
        while pos < bytes.len()
            && (bytes[pos].is_ascii_alphanumeric() || matches!(bytes[pos], b'_' | b'-' | b'.'))
        {
            pos += 1;
        }
        let teile: Vec<&str> = input[i..pos].split('.').collect();
        if teile.len() == 3
            && teile[0].len() >= 10
            && teile[1].starts_with("eyJ")
            && teile[1].len() >= 10
            && teile[2].len() >= 8
        {
            return Some(pos);
        }
    }

    // Known provider prefixes with minimum suffix length.
    const MUSTER: &[(&str, usize)] = &[
        ("github_pat_", 12),
        ("sk-ant-", 8),
        ("sk-proj-", 8),
        ("sk-", 8),
        ("xi-", 8),
        ("AIza", 20),
        ("ghp_", 12),
        ("gho_", 12),
        ("ghu_", 12),
        ("ghs_", 12),
        ("ghr_", 12),
        ("AKIA", 16),
        ("xoxb-", 10),
        ("xoxp-", 10),
        ("xoxa-", 10),
        ("xoxr-", 10),
        ("xoxs-", 10),
    ];

    for (prefix, min_rest) in MUSTER {
        if rest.starts_with(prefix) {
            let start = i + prefix.len();
            let mut pos = start;
            while pos < bytes.len()
                && (bytes[pos].is_ascii_alphanumeric() || matches!(bytes[pos], b'_' | b'-'))
            {
                pos += 1;
            }
            if pos - start >= *min_rest {
                return Some(pos);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lauf_marker_anlegen_breadcrumb_und_sauberes_entfernen() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        // First start: no old marker present.
        let vorher = starte_lauf(&vault, "0.8.58").unwrap();
        assert!(vorher.is_none());

        let m = lese_marker(&vault).expect("marker must exist after start");
        assert_eq!(m.version, "0.8.58");
        assert_eq!(m.os, std::env::consts::OS);
        assert_eq!(m.arch, std::env::consts::ARCH);
        assert_eq!(m.pid, std::process::id());
        assert_eq!(m.breadcrumb, "start");
        assert!(!m.gestartet_am.is_empty());

        // Breadcrumb updates atomically and persists immediately.
        setze_breadcrumb(&vault, "uebung_vorbereiten");
        let m2 = lese_marker(&vault).unwrap();
        assert_eq!(m2.breadcrumb, "uebung_vorbereiten");
        assert_eq!(m2.gestartet_am, m.gestartet_am);

        setze_breadcrumb(&vault, "pdf_oeffnen");
        assert_eq!(lese_marker(&vault).unwrap().breadcrumb, "pdf_oeffnen");

        // Clean exit removes the marker file and drops it from `datei_cache`.
        let marker = marker_pfad(&vault);
        crate::datei_cache::lies_bytes_pfad(&marker).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&marker));
        beende_lauf(&vault);
        assert!(!marker.exists());
        assert!(!crate::datei_cache::global_enthaelt(&marker));
        assert!(lese_marker(&vault).is_none());

        // Next start after clean exit finds no crash.
        assert!(starte_lauf(&vault, "0.8.58").unwrap().is_none());
    }

    /// A marker file held open without sharing (scanner, indexer) blocks deletion on Windows
    /// until it is closed; `beende_lauf` waits that out via `atomic::remove_file`.
    #[cfg(windows)]
    #[test]
    fn beende_lauf_waits_for_a_briefly_locked_marker() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        assert!(starte_lauf(&vault, "0.8.58").unwrap().is_none());

        let marker = marker_pfad(&vault);
        let gesperrt = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&marker)
            .unwrap();
        let err = fs::remove_file(&marker).unwrap_err();
        assert_eq!(
            crate::atomic::wiederhol_art(&err),
            std::io::ErrorKind::PermissionDenied,
            "{err}"
        );
        let frei = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(80));
            drop(gesperrt);
        });
        beende_lauf(&vault);
        frei.join().unwrap();
        assert!(!marker.exists());
    }

    #[test]
    fn erkennt_absturz_nach_unsauberem_ende_und_baut_bereinigten_befund() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        // Simulate run 1 crashing during `uebung_vorbereiten` without calling `beende_lauf`.
        assert!(starte_lauf(&vault, "0.8.57").unwrap().is_none());
        setze_breadcrumb(&vault, "uebung_vorbereiten");
        applog::schreibe(
            &vault,
            "Übung vorbereiten",
            "datei C:\\Users\\maxmustermann\\vault\\blatt.pdf key=sk-proj-1234567890abcdef",
        );

        // Run 2 starts: detects leftover marker and immediately writes a fresh one.
        let alt = starte_lauf(&vault, "0.8.58")
            .unwrap()
            .expect("must detect leftover marker after crash");
        assert_eq!(alt.version, "0.8.57");
        assert_eq!(alt.breadcrumb, "uebung_vorbereiten");
        assert_eq!(lese_marker(&vault).unwrap().version, "0.8.58");
        assert_eq!(lese_marker(&vault).unwrap().breadcrumb, "start");

        let befund = baue_befund(&vault, "0.8.58", Some(&alt), None, None).unwrap();
        assert_eq!(befund.grund, "unerwartet_beendet");
        assert_eq!(befund.version, "0.8.57");
        assert_eq!(befund.breadcrumb.as_deref(), Some("uebung_vorbereiten"));
        assert_eq!(befund.app_log_zeilen.len(), 1);
        assert!(befund.app_log_zeilen[0].contains("C:\\Users\\<USER>\\"));
        assert!(!befund.app_log_zeilen[0].contains("maxmustermann"));
        assert!(!befund.app_log_zeilen[0].contains("sk-proj-1234567890abcdef"));
        assert!(befund.diagnose_markdown.contains("uebung_vorbereiten"));
        assert!(!befund.diagnose_markdown.contains("maxmustermann"));
    }

    #[test]
    fn erkennt_neuen_panic_log_und_meldet_ihn_nach_quittieren_nicht_nochmal() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let panic_datei = tmp.path().join("panics.log");

        assert!(pruefe_panic_log(&vault, &panic_datei).is_none());

        fs::write(
            &panic_datei,
            "=== PANIC 2026-12-21T10:00:00Z ===\nlocation: /home/tester/src/lib.rs:12:1\nmessage: boom\n",
        )
        .unwrap();

        let neu = pruefe_panic_log(&vault, &panic_datei).expect("new panic must be detected");
        assert!(neu.auszug.contains("message: boom"));

        let befund = baue_befund(&vault, "0.8.58", None, Some(&neu.auszug), None).unwrap();
        assert_eq!(befund.grund, "panic");
        let panic_text = befund.panic_auszug.as_deref().unwrap();
        assert!(panic_text.contains("/home/<USER>/src/lib.rs:12:1"));
        assert!(!panic_text.contains("tester"));

        // Acknowledge: same file must not trigger again.
        panic_quittieren(&vault, &neu.sha256).unwrap();
        assert!(pruefe_panic_log(&vault, &panic_datei).is_none());

        // Appending a second panic changes digest -> detected again, only newest entry extracted.
        fs::write(
            &panic_datei,
            "=== PANIC 2026-12-21T10:00:00Z ===\nmessage: alt\n=== PANIC 2026-12-21T11:00:00Z ===\nmessage: neu\n",
        )
        .unwrap();
        let neu2 = pruefe_panic_log(&vault, &panic_datei).expect("appended panic must trigger");
        assert!(neu2.auszug.contains("message: neu"));
        assert!(!neu2.auszug.contains("message: alt"));
    }

    #[test]
    fn strikte_redaktion_ersetzt_pfade_emails_und_tokens() {
        // Windows paths (single backslash, escaped JSON backslash, forward slash)
        assert_eq!(
            redaktiere(r"Fehler in C:\Users\jane.doe\AppData\Local\lern-app.exe"),
            r"Fehler in C:\Users\<USER>\AppData\Local\lern-app.exe"
        );
        assert_eq!(
            redaktiere(r"Fehler in C:\Users\Jane Doe\AppData\Local\lern-app.exe"),
            r"Fehler in C:\Users\<USER>\AppData\Local\lern-app.exe"
        );
        assert_eq!(
            redaktiere(r#"{"path":"D:\\Users\\student\\Documents\\file.pdf"}"#),
            r#"{"path":"D:\\Users\\<USER>\\Documents\\file.pdf"}"#
        );
        assert_eq!(
            redaktiere("pfad=C:/Users/bob/vault"),
            "pfad=C:/Users/<USER>/vault"
        );

        // Linux & macOS paths
        assert_eq!(
            redaktiere("open /home/alice/brainfog/vault failed"),
            "open /home/<USER>/brainfog/vault failed"
        );
        assert_eq!(
            redaktiere("open /Users/charlie/Library/Application Support/app"),
            "open /Users/<USER>/Library/Application Support/app"
        );

        // E-mails (keeping trailing punctuation)
        assert_eq!(
            redaktiere("Kontakt: user.name+tag@example.org."),
            "Kontakt: <REDACTED>."
        );

        // API keys, GitHub tokens, Google keys, Bearer headers, JWTs, key=value pairs
        assert_eq!(
            redaktiere("key sk-ant-api03-secretvalue123456 failed"),
            "key <REDACTED> failed"
        );
        assert_eq!(
            redaktiere("gemini AIzaSyD-1234567890abcdefghijklmno"),
            "gemini <REDACTED>"
        );
        assert_eq!(
            redaktiere("gh ghp_abcdefghijklmnopqrstuvwxyz123456"),
            "gh <REDACTED>"
        );
        assert_eq!(
            redaktiere("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature1234"),
            "Authorization: Bearer <REDACTED>"
        );
        assert_eq!(
            redaktiere("api_key=my_super_secret_123&tokens=42"),
            "api_key=<REDACTED>&tokens=42"
        );
        assert_eq!(
            redaktiere(r#"{"token": "topsecretvalue", "ok": true}"#),
            r#"{"token": "<REDACTED>", "ok": true}"#
        );

        // Regression tests (CR2632 review): xi-api-key, xi- tokens, prefixed secret keys,
        // URLs & URL credentials without TLD, escaped JSON, and Authorization: Token.
        assert_eq!(
            redaktiere("xi-api-key: xi-1234567890abcdef"),
            "xi-api-key: <REDACTED>"
        );
        assert_eq!(
            redaktiere("elevenlabs key xi-abcdef123456 failed"),
            "elevenlabs key <REDACTED> failed"
        );
        assert_eq!(
            redaktiere(
                "openai_api_key=sk-1234567890 anthropic_api_key=my_secret user_password=hunter2"
            ),
            "openai_api_key=<REDACTED> anthropic_api_key=<REDACTED> user_password=<REDACTED>"
        );
        assert_eq!(
            redaktiere("cal webcal://calendar.example/private/abc.ics."),
            "cal <REDACTED>."
        );
        assert_eq!(
            redaktiere("req https://server.example/api?key=secret failed"),
            "req <REDACTED> failed"
        );
        assert_eq!(
            redaktiere("proxy http://user:secret@localhost:8080/api error"),
            "proxy <REDACTED> error"
        );
        assert_eq!(
            redaktiere("GET /api?key=secretvalue&page=2"),
            "GET /api?key=<REDACTED>&page=2"
        );
        assert_eq!(
            redaktiere(r#"payload {\"api_key\":\"topsecretvalue\",\"ok\":true}"#),
            r#"payload {\"api_key\":\"<REDACTED>\",\"ok\":true}"#
        );
        assert_eq!(
            redaktiere("Authorization: Token supersecret12345"),
            "Authorization: <REDACTED>"
        );
        assert_eq!(
            redaktiere("Authorization: Token supersecret12345, Accept: */*"),
            "Authorization: <REDACTED>, Accept: */*"
        );
    }

    #[test]
    fn redaktiere_mit_vault_entfernt_auch_custom_vault_pfad() {
        let vault_path = Path::new("/mnt/daten/privater-vault");
        let bereinigt = redaktiere_mit_vault(
            "Fehler beim Lesen von /mnt/daten/privater-vault/faecher/E1.md",
            Some(vault_path),
        );
        assert_eq!(bereinigt, "Fehler beim Lesen von <VAULT>/faecher/E1.md");
    }

    #[test]
    fn parst_windows_event_1000_xml_ohne_user_pfade() {
        let xml = r#"
<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'>
  <System>
    <EventID>1000</EventID>
    <TimeCreated SystemTime='2026-12-21T17:01:00.000Z'/>
  </System>
  <EventData>
    <Data>other-app.exe</Data>
    <Data>1.0.0.0</Data>
    <Data>00000000</Data>
    <Data>other.dll</Data>
    <Data>1.0.0.0</Data>
    <Data>00000000</Data>
    <Data>c0000005</Data>
    <Data>00001234</Data>
  </EventData>
</Event>
<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'>
  <System>
    <EventID>1000</EventID>
    <TimeCreated SystemTime='2026-12-21T17:05:13.123Z'/>
  </System>
  <EventData>
    <Data Name='AppName'>lern-app.exe</Data>
    <Data Name='AppVersion'>0.8.58.0</Data>
    <Data Name='AppTimeStamp'>67000000</Data>
    <Data Name='ModuleName'>C:\Users\secret\AppData\Local\ntdll.dll</Data>
    <Data Name='ModuleVersion'>10.0.22621.3880</Data>
    <Data Name='ModuleTimeStamp'>66000000</Data>
    <Data Name='ExceptionCode'>c00000fd</Data>
    <Data Name='FaultingOffset'>00000000000456ab</Data>
    <Data Name='ProcessId'>0x1234</Data>
    <Data Name='ProcessCreationTime'>0x1db</Data>
    <Data Name='AppPath'>C:\Users\secret\AppData\Local\Programs\Brainfog\lern-app.exe</Data>
    <Data Name='ModulePath'>C:\Windows\SYSTEM32\ntdll.dll</Data>
  </EventData>
</Event>
"#;

        let e = parse_windows_event_1000_xml(xml, "lern-app.exe", None)
            .expect("must match lern-app.exe");
        assert_eq!(e.ausnahmecode, "0xc00000fd");
        assert_eq!(e.modul, "ntdll.dll");
        assert_eq!(e.modul_version.as_deref(), Some("10.0.22621.3880"));
        assert_eq!(e.offset, "0x00000000000456ab");
        assert_eq!(e.zeitpunkt.as_deref(), Some("2026-12-21T17:05:13.123Z"));

        // Events after `gestartet_am` match (even across timezone offsets); older events are rejected.
        let nach =
            parse_windows_event_1000_xml(xml, "lern-app.exe", Some("2026-12-21T18:00:00+01:00"));
        assert!(
            nach.is_some(),
            "17:05:13Z must match start at 18:00:00+01:00 (17:00:00Z)"
        );
        let vor = parse_windows_event_1000_xml(xml, "lern-app.exe", Some("2026-12-21T17:06:00Z"));
        assert!(
            vor.is_none(),
            "stale event older than gestartet_am must be discarded"
        );

        // Truncated trailing `<Event>` (e.g. stdout byte cap hit) still yields earlier complete events.
        let abgeschnitten = format!("{xml}<Event><System><EventID>1000");
        let e2 = parse_windows_event_1000_xml(&abgeschnitten, "lern-app.exe", None)
            .expect("complete event before truncation must still parse");
        assert_eq!(e2.ausnahmecode, "0xc00000fd");
    }

    #[test]
    fn zweite_instanz_meldet_keinen_fehlalarm_und_loescht_fremden_marker_nicht() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        // Simulate an already running first instance holding `lauf-marker.lock` and a marker.
        assert!(starte_lauf(&vault, "0.8.58").unwrap().is_none());
        setze_breadcrumb(&vault, "whiteboard");
        // Drop our process-local map entry and hold an independent OS lock file instead.
        lauf_sperren()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(vault.root());
        let fremd_lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(lock_pfad(&vault))
            .unwrap();
        fremd_lock.try_lock().unwrap();

        // Second instance starts while first holds the lock: no crash reported, marker intact.
        assert!(starte_lauf(&vault, "0.8.58").unwrap().is_none());
        assert_eq!(lese_marker(&vault).unwrap().breadcrumb, "whiteboard");

        // Second instance updates breadcrumb or exits: must not alter or remove first instance's marker.
        setze_breadcrumb(&vault, "pdf_oeffnen");
        assert_eq!(lese_marker(&vault).unwrap().breadcrumb, "whiteboard");
        beende_lauf(&vault);
        assert!(lese_marker(&vault).is_some());

        // Once the first instance releases the lock (e.g. crashes), a new start detects the marker.
        drop(fremd_lock);
        let alt = starte_lauf(&vault, "0.8.58")
            .unwrap()
            .expect("leftover marker must be detected once lock is released");
        assert_eq!(alt.breadcrumb, "whiteboard");
        beende_lauf(&vault);
    }

    #[test]
    fn markdown_zaun_waechst_bei_backticks_im_log() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        applog::schreibe(&vault, "Probe", "zeile mit ``` dreifach backticks");
        let abschnitt = technischer_log_abschnitt(&vault, "0.8.58");
        assert!(abschnitt.contains("````text\n"));
        assert!(abschnitt.contains("\n````\n"));
    }

    #[test]
    fn technischer_log_abschnitt_begrenzt_auf_50_zeilen_und_redaktiert() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        for i in 0..65 {
            applog::schreibe(&vault, "Probe", &format!("zeile {i} /home/nutzer/test"));
        }
        let abschnitt = technischer_log_abschnitt(&vault, "0.8.58");
        assert!(abschnitt.contains("letzte 50 Zeilen"));
        assert!(abschnitt.contains("zeile 64 /home/<USER>/test"));
        assert!(!abschnitt.contains("zeile 10 "));
        assert!(!abschnitt.contains("nutzer"));
    }
}
