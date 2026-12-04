//! Filing a whiteboard without a Cortex into one on this device (0.7, I6).

use lern_core::bretter::whiteboards;
use lern_core::bretter::BrettKopf;
use tauri::State;

use crate::{aktueller_vault, AppState};

/// Files a whiteboard without a Cortex into `cortex` and creates its `.whiteboard` file.
#[tauri::command]
pub async fn whiteboard_einsortieren(
    state: State<'_, AppState>,
    id: String,
    cortex: String,
) -> Result<BrettKopf, String> {
    whiteboards::einsortieren(&aktueller_vault(&state)?, &id, &cortex).map_err(|e| e.to_string())
}
