//! Tauri bridge for tutor text-file editing, direct opening, and 1-click undo (#2738).
//!
//! Watches `.lern/datei-edit/ereignisse/` for events written by `lern_core::datei_edit` (from both
//! the in-app tutor and the external MCP bridge) and emits them on `"datei-edit"`. All Tauri
//! commands with `AppState` are `async fn` + `spawn_blocking`.

use std::sync::Mutex;

use lern_core::datei_edit::{self, DateiEditEreignis, UndoErgebnis, UndoInfo, Wache};
use lern_core::Vault;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{aktueller_vault, AppState};

/// Event channel carrying [`DateiEditEreignis`] payloads to the frontend.
pub const EREIGNIS: &str = "datei-edit";

#[derive(Default)]
pub struct DateiEditState {
    pub(crate) wache: Mutex<Option<Wache>>,
}

fn naechste(vault: &Vault, zuletzt: &mut Option<String>) -> Vec<DateiEditEreignis> {
    let alle = datei_edit::ereignisse_nach(vault, zuletzt.as_deref()).unwrap_or_default();
    if let Some((id, _)) = alle.last() {
        *zuletzt = Some(id.clone());
    }
    alle.into_iter().map(|(_, ev)| ev).collect()
}

/// Starts watching `.lern/datei-edit/ereignisse/` for the opened vault, replacing any previous watch.
pub fn starten<R: tauri::Runtime>(app: &AppHandle<R>, vault: Vault) {
    let zuletzt = std::sync::Arc::new(Mutex::new(None));
    let handle = app.clone();
    let v = vault.clone();
    let in_wache = zuletzt.clone();

    let mut z = zuletzt.lock().unwrap_or_else(|e| e.into_inner());
    let wache = Wache::start(&vault, move || {
        let mut z = in_wache.lock().unwrap_or_else(|e| e.into_inner());
        for ev in naechste(&v, &mut z) {
            let _ = handle.emit(EREIGNIS, ev);
        }
    })
    .inspect_err(|e| eprintln!("Datei-Edit ohne Dateiwache: {e}"))
    .ok();

    // Skip events created before this vault was opened so old edits never re-trigger.
    let _ = naechste(&vault, &mut z);
    drop(z);
    if let Some(state) = app.try_state::<DateiEditState>() {
        *state.wache.lock().unwrap_or_else(|e| e.into_inner()) = wache;
    }
}

#[tauri::command]
pub async fn datei_edit_undo(
    state: State<'_, AppState>,
    token: String,
) -> Result<UndoErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        datei_edit::undo(&vault, &token).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn datei_edit_undo_verwerfen(
    state: State<'_, AppState>,
    token: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        datei_edit::undo_verwerfen(&vault, &token).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn datei_edit_offener_undo(
    state: State<'_, AppState>,
    datei_vault: Option<String>,
    kennung: Option<String>,
    pfad: Option<String>,
) -> Result<Option<UndoInfo>, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        Ok(datei_edit::offener_undo(
            &vault,
            datei_vault.as_deref(),
            kennung.as_deref(),
            pfad.as_deref(),
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::datei_edit::{EditAktion, Ziel};

    #[test]
    fn naechste_delivers_new_events_once_and_advances_cursor() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let mut cursor = None;
        assert!(naechste(&vault, &mut cursor).is_empty());

        let ziel = Ziel {
            pfad: Some("notizen/demo.md".into()),
            ..Default::default()
        };
        let erg = datei_edit::bearbeiten(
            &vault,
            &ziel,
            &EditAktion::Volltext {
                inhalt: "# Demo\n".into(),
            },
            Some("Demo erstellt"),
        )
        .unwrap();

        let erste = naechste(&vault, &mut cursor);
        assert_eq!(erste.len(), 1);
        assert!(matches!(
            &erste[0],
            DateiEditEreignis::Bearbeitet { token, pfad, .. }
                if token == &erg.token && pfad == "notizen/demo.md"
        ));
        assert!(naechste(&vault, &mut cursor).is_empty());

        let _ = datei_edit::oeffnen(&vault, &ziel).unwrap();
        let zweite = naechste(&vault, &mut cursor);
        assert_eq!(zweite.len(), 1);
        assert!(matches!(
            &zweite[0],
            DateiEditEreignis::Oeffnen { pfad, .. } if pfad == "notizen/demo.md"
        ));
    }

    #[test]
    fn undo_and_verwerfen_work_through_core_helpers() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        std::fs::write(vault.root().join("skript.tex"), "alt").unwrap();

        let erg = datei_edit::bearbeiten(
            &vault,
            &Ziel {
                pfad: Some("skript.tex".into()),
                ..Default::default()
            },
            &EditAktion::Volltext {
                inhalt: "neu".into(),
            },
            Some("Absatz aktualisiert"),
        )
        .unwrap();

        let offen = datei_edit::offener_undo(&vault, None, None, Some("skript.tex")).unwrap();
        assert_eq!(offen.token, erg.token);

        let zurueck = datei_edit::undo(&vault, &erg.token).unwrap();
        assert!(!zurueck.geloescht);
        assert_eq!(zurueck.inhalt.as_deref(), Some("alt"));
        assert!(datei_edit::offener_undo(&vault, None, None, Some("skript.tex")).is_none());

        // Second edit discarded via undo_verwerfen
        let erg2 = datei_edit::bearbeiten(
            &vault,
            &Ziel {
                pfad: Some("skript.tex".into()),
                ..Default::default()
            },
            &EditAktion::Volltext {
                inhalt: "behalten".into(),
            },
            None,
        )
        .unwrap();
        datei_edit::undo_verwerfen(&vault, &erg2.token).unwrap();
        assert!(datei_edit::offener_undo(&vault, None, None, Some("skript.tex")).is_none());
        assert_eq!(
            std::fs::read_to_string(vault.root().join("skript.tex")).unwrap(),
            "behalten"
        );
    }
}
