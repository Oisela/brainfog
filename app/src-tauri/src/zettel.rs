//! The slip at the right edge (0.8, I1) as Tauri commands: what it shows, and his tap on the sign
//! of an entry. The rules are in `lern_core::bretter::zettel`; the app hears of a change through
//! the watch of the log (`brett::VERLAUF_EREIGNIS`).

use chrono::Local;
use lern_core::bretter::zettel::{self, ZettelAntwort, ZettelStand};
use tauri::State;

use crate::{aktueller_vault, AppState};

fn stand_von(state: &AppState, brett: &str) -> Result<Option<ZettelStand>, String> {
    let vault = aktueller_vault(state)?;
    zettel::stand(&vault, brett).map_err(|e| e.to_string())
}

fn antworten_von(state: &AppState, brett: &str) -> Result<Vec<ZettelAntwort>, String> {
    let vault = aktueller_vault(state)?;
    zettel::antworten(&vault, brett).map_err(|e| e.to_string())
}

fn tippen_von(state: &AppState, brett: &str, eintrag: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    zettel::tippen(&vault, brett, eintrag, Local::now().fixed_offset()).map_err(|e| e.to_string())
}

fn vorwissen_ueberspringen_von(state: &AppState, brett: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    zettel::vorwissen_ueberspringen(&vault, brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

fn schliessen_von(state: &AppState, brett: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    zettel::zeigen(&vault, brett, false, None, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// The slip of board `brett`; `None` before its first line.
#[tauri::command]
pub async fn zettel_stand(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<ZettelStand>, String> {
    stand_von(&state, &brett)
}

/// The numbered answer tiles of all question slips of board `brett` (0.8, I2).
#[tauri::command]
pub async fn zettel_antworten(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Vec<ZettelAntwort>, String> {
    antworten_von(&state, &brett)
}

/// A tap on the circle turns it, on a question ticks it off as cleared.
#[tauri::command]
pub async fn zettel_tippen(
    state: State<'_, AppState>,
    brett: String,
    eintrag: String,
) -> Result<(), String> {
    tippen_von(&state, &brett, &eintrag)
}

/// Skips the prior-knowledge check at the start of a lesson: closes the slip and logs `wb_einstieg`.
#[tauri::command]
pub async fn zettel_vorwissen_ueberspringen(
    state: State<'_, AppState>,
    brett: String,
) -> Result<(), String> {
    vorwissen_ueberspringen_von(&state, &brett)
}

/// Closes the slip from the UI (e.g. „Doch klar“ on the question slip).
#[tauri::command]
pub async fn zettel_schliessen(state: State<'_, AppState>, brett: String) -> Result<(), String> {
    schliessen_von(&state, &brett)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{brett::anlegen_von, open_vault};
    use lern_core::Vault;

    #[test]
    fn zettel_commands_require_open_vault() {
        let state = AppState::default();
        assert_eq!(stand_von(&state, "b").unwrap_err(), crate::NO_VAULT);
        assert_eq!(antworten_von(&state, "b").unwrap_err(), crate::NO_VAULT);
        assert_eq!(tippen_von(&state, "b", "e").unwrap_err(), crate::NO_VAULT);
        assert_eq!(
            vorwissen_ueberspringen_von(&state, "b").unwrap_err(),
            crate::NO_VAULT
        );
        assert_eq!(schliessen_von(&state, "b").unwrap_err(), crate::NO_VAULT);
    }

    #[test]
    fn zettel_empty_board_and_invalid_entry_handling() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        let kopf = anlegen_von(&state, "Zettel-Brett", None, None, None).unwrap();
        assert!(stand_von(&state, &kopf.id).unwrap().is_none());
        assert!(antworten_von(&state, &kopf.id).unwrap().is_empty());

        // Tapping without an open slip is a safe no-op.
        tippen_von(&state, &kopf.id, "fehlt").unwrap();

        // Closing or skipping prior knowledge on an existing board succeeds.
        schliessen_von(&state, &kopf.id).unwrap();
        vorwissen_ueberspringen_von(&state, &kopf.id).unwrap();

        // Writing commands fail cleanly when the vault has no device configured.
        let state_ohne_geraet = AppState::default();
        let dir2 = tempfile::tempdir().unwrap();
        Vault::init(dir2.path()).unwrap();
        open_vault(&state_ohne_geraet, dir2.path()).unwrap();
        assert!(schliessen_von(&state_ohne_geraet, &kopf.id).is_err());
        assert!(vorwissen_ueberspringen_von(&state_ohne_geraet, &kopf.id).is_err());
    }
}
