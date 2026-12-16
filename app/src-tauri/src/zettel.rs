//! The slip at the right edge (0.8, I1) as Tauri commands: what it shows, and his tap on the sign
//! of an entry. The rules are in `lern_core::bretter::zettel`; the app hears of a change through
//! the watch of the log (`brett::VERLAUF_EREIGNIS`).

use chrono::Local;
use lern_core::bretter::zettel::{self, ZettelAntwort, ZettelStand};
use tauri::State;

use crate::{aktueller_vault, AppState};

/// The slip of board `brett`; `None` before its first line.
#[tauri::command]
pub async fn zettel_stand(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<ZettelStand>, String> {
    let vault = aktueller_vault(&state)?;
    zettel::stand(&vault, &brett).map_err(|e| e.to_string())
}

/// The numbered answer tiles of all question slips of board `brett` (0.8, I2).
#[tauri::command]
pub async fn zettel_antworten(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Vec<ZettelAntwort>, String> {
    let vault = aktueller_vault(&state)?;
    zettel::antworten(&vault, &brett).map_err(|e| e.to_string())
}

/// A tap on the circle turns it, on a question ticks it off as cleared.
#[tauri::command]
pub async fn zettel_tippen(
    state: State<'_, AppState>,
    brett: String,
    eintrag: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    zettel::tippen(&vault, &brett, &eintrag, Local::now().fixed_offset()).map_err(|e| e.to_string())
}

/// Skips the prior-knowledge check at the start of a lesson: closes the slip and logs `wb_einstieg`.
#[tauri::command]
pub async fn zettel_vorwissen_ueberspringen(
    state: State<'_, AppState>,
    brett: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    zettel::vorwissen_ueberspringen(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// Closes the slip from the UI (e.g. „Doch klar“ on the question slip).
#[tauri::command]
pub async fn zettel_schliessen(state: State<'_, AppState>, brett: String) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    zettel::zeigen(&vault, &brett, false, None, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}
