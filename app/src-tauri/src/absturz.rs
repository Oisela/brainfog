//! Thin Tauri bridge for automatic crash detection on restart (0.8.58, CR2632).
//!
//! All run-marker persistence, panic-digest tracking, strict redaction, and Markdown formatting
//! live in `lern_core::absturz`. This module only coordinates the Tauri lifecycle, optional
//! bounded-timeout Windows Event Log (Event ID 1000) lookup, and IPC commands.

use std::path::PathBuf;
use std::sync::Mutex;

use lern_core::absturz::{self, AbsturzBefund, LaufMarker, NeuePanic, WindowsAbsturzEreignis};
use lern_core::Vault;
use tauri::{Manager, State};

use crate::{aktueller_vault, panic_log, AppState};

#[derive(Debug, Clone)]
struct OffenerAbsturz {
    vault_root: PathBuf,
    app_version: String,
    alter_marker: Option<LaufMarker>,
    panic_auszug: Option<String>,
    panic_sha256: Option<String>,
    windows_geprueft: bool,
    windows_ereignis: Option<WindowsAbsturzEreignis>,
}

/// Holds a detected crash from the previous run until the learner reports or dismisses it.
#[derive(Default)]
pub struct AbsturzState {
    offen: Mutex<Option<OffenerAbsturz>>,
}

fn panic_pfad_finden() -> Option<PathBuf> {
    let pfad = panic_log::standard_pfad()?;
    if pfad.is_file() {
        return Some(pfad);
    }
    let alt = pfad.with_file_name("panic.log");
    if alt.is_file() {
        return Some(alt);
    }
    None
}

/// Called once when a vault is opened: checks for a leftover run marker or a new, unacknowledged
/// `panics.log`, writes the fresh marker for the current run, and stores any finding in memory.
/// Never runs blocking OS queries so startup latency stays near zero.
pub fn beim_vault_start(absturz: &AbsturzState, vault: &Vault, version: &str) {
    beim_vault_start_mit(absturz, vault, version, panic_pfad_finden());
}

fn beim_vault_start_mit(
    absturz: &AbsturzState,
    vault: &Vault,
    version: &str,
    panic_pfad: Option<PathBuf>,
) {
    let alter_marker = absturz::starte_lauf(vault, version).ok().flatten();
    let neue_panic: Option<NeuePanic> =
        panic_pfad.and_then(|p| absturz::pruefe_panic_log(vault, &p));

    let neu = if alter_marker.is_some() || neue_panic.is_some() {
        Some(OffenerAbsturz {
            vault_root: vault.root().to_path_buf(),
            app_version: version.to_string(),
            alter_marker,
            panic_auszug: neue_panic.as_ref().map(|p| p.auszug.clone()),
            panic_sha256: neue_panic.map(|p| p.sha256),
            windows_geprueft: !cfg!(target_os = "windows"),
            windows_ereignis: None,
        })
    } else {
        None
    };

    *absturz.offen.lock().unwrap_or_else(|e| e.into_inner()) = neu;
}

/// Removes the run marker of a specific vault (used on vault switch).
pub fn beim_beenden_vault(vault: &Vault) {
    absturz::beende_lauf(vault);
}

/// Removes the run marker of the currently open vault on clean app exit / window close.
pub fn beim_beenden<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(vault) = aktueller_vault(&state) {
            absturz::beende_lauf(&vault);
        }
    }
}

/// Builds the sanitized crash finding for the currently open vault, if any crash is pending.
pub fn befund_fuer(
    state: &AppState,
    absturz: &AbsturzState,
    windows_ereignis: Option<WindowsAbsturzEreignis>,
) -> Option<AbsturzBefund> {
    let vault = aktueller_vault(state).ok()?;
    let mut guard = absturz.offen.lock().unwrap_or_else(|e| e.into_inner());
    let eintrag = guard.as_mut()?;
    if eintrag.vault_root != vault.root() {
        return None;
    }
    if let Some(win) = windows_ereignis {
        eintrag.windows_ereignis = Some(win);
        eintrag.windows_geprueft = true;
    }
    absturz::baue_befund(
        &vault,
        &eintrag.app_version,
        eintrag.alter_marker.as_ref(),
        eintrag.panic_auszug.as_deref(),
        eintrag.windows_ereignis.clone(),
    )
}

/// Dismisses the pending crash finding and records any panic digest as acknowledged.
/// Leaves the *current* run's `.lern/lauf-marker.json` intact so a future crash is still caught.
pub fn quittieren_fuer(state: &AppState, absturz: &AbsturzState) -> Result<(), String> {
    let eintrag = absturz
        .offen
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    if let Some(offen) = eintrag {
        if let Some(sha) = offen.panic_sha256 {
            if let Ok(vault) = aktueller_vault(state) {
                absturz::panic_quittieren(&vault, &sha).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Best-effort query of Windows Application Error Event ID 1000 for `lern-app.exe` with a short
/// timeout. Never blocks startup, never flashes a console window, and never includes file paths.
#[cfg(target_os = "windows")]
fn letztes_windows_ereignis() -> Option<WindowsAbsturzEreignis> {
    use std::io::Read;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::sync::mpsc;
    use std::time::Duration;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const TIMEOUT: Duration = Duration::from_millis(1500);
    const MAX_XML_BYTES: u64 = 64 * 1024;

    let mut child = Command::new("wevtutil")
        .args([
            "qe",
            "Application",
            "/q:*[System[(EventID=1000)]]",
            "/c:10",
            "/rd:true",
            "/f:xml",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()?;

    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.take(MAX_XML_BYTES).read_to_end(&mut buf);
        let _ = tx.send(buf);
    });

    match rx.recv_timeout(TIMEOUT) {
        Ok(bytes) => {
            let _ = child.wait();
            let xml = String::from_utf8_lossy(&bytes);
            absturz::parse_windows_event_1000_xml(&xml, "lern-app.exe")
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            None
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn letztes_windows_ereignis() -> Option<WindowsAbsturzEreignis> {
    None
}

/// Returns the sanitized crash finding from the previous run, if any.
#[tauri::command]
pub async fn absturz_befund(
    state: State<'_, AppState>,
    absturz: State<'_, AbsturzState>,
) -> Result<Option<AbsturzBefund>, String> {
    let brauche_windows = {
        let guard = absturz.offen.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().is_some_and(|e| !e.windows_geprueft)
    };
    let win = if brauche_windows {
        let gefunden = tokio::task::spawn_blocking(letztes_windows_ereignis)
            .await
            .ok()
            .flatten();
        let mut guard = absturz.offen.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = guard.as_mut() {
            e.windows_geprueft = true;
            e.windows_ereignis = gefunden.clone();
        }
        gefunden
    } else {
        None
    };
    Ok(befund_fuer(&state, &absturz, win))
}

/// Acknowledges/dismisses the pending crash finding so the banner disappears.
#[tauri::command]
pub async fn absturz_quittieren(
    state: State<'_, AppState>,
    absturz: State<'_, AbsturzState>,
) -> Result<(), String> {
    quittieren_fuer(&state, &absturz)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;

    #[test]
    fn erkennt_absturz_und_quittiert_ohne_aktuellen_marker_zu_loeschen() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let absturz = AbsturzState::default();

        // Clean first start -> no crash finding, marker written.
        beim_vault_start_mit(&absturz, &vault, "0.8.58", None);
        assert!(befund_fuer(&state, &absturz, None).is_none());
        assert!(absturz::lese_marker(&vault).is_some());

        // Simulate crash during a breadcrumb (no `beim_beenden_vault`).
        absturz::setze_breadcrumb(&vault, "lektion_vorbereiten");

        // Next start detects the crash.
        beim_vault_start_mit(&absturz, &vault, "0.8.58", None);
        let befund = befund_fuer(&state, &absturz, None).expect("crash finding expected");
        assert_eq!(befund.breadcrumb.as_deref(), Some("lektion_vorbereiten"));
        assert_eq!(befund.grund, "unerwartet_beendet");

        // Dismiss clears banner state, but current run's marker stays on disk.
        quittieren_fuer(&state, &absturz).unwrap();
        assert!(befund_fuer(&state, &absturz, None).is_none());
        assert!(absturz::lese_marker(&vault).is_some());

        // Clean shutdown removes marker -> following start is clean.
        beim_beenden_vault(&vault);
        assert!(absturz::lese_marker(&vault).is_none());
        beim_vault_start_mit(&absturz, &vault, "0.8.58", None);
        assert!(befund_fuer(&state, &absturz, None).is_none());
    }

    #[test]
    fn quittieren_merkt_panic_digest_fuer_naechsten_start() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let absturz = AbsturzState::default();

        let panic_datei = dir.path().join("panics.log");
        std::fs::write(
            &panic_datei,
            "=== PANIC 2026-12-21T12:00:00Z ===\nmessage: kaputt in /home/alice/x\n",
        )
        .unwrap();

        beim_vault_start_mit(&absturz, &vault, "0.8.58", Some(panic_datei.clone()));
        let befund = befund_fuer(&state, &absturz, None).expect("panic finding expected");
        assert_eq!(befund.grund, "panic");
        assert!(befund
            .panic_auszug
            .as_deref()
            .unwrap()
            .contains("/home/<USER>/x"));

        quittieren_fuer(&state, &absturz).unwrap();
        beim_beenden_vault(&vault);

        // Restarting with the same panics.log must not alert again.
        beim_vault_start_mit(&absturz, &vault, "0.8.58", Some(panic_datei));
        assert!(befund_fuer(&state, &absturz, None).is_none());
    }
}
