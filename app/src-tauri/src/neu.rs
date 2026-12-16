//! The ticks of "Was ist neu" as Tauri commands. The rule lives in `lern_core::neuigkeiten`.

use lern_core::neuigkeiten;
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn abgehakt_von(state: &AppState) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(state)?;
    Ok(neuigkeiten::abgehakt(&vault).into_iter().collect())
}

pub fn abhaken_von(state: &AppState, id: &str) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(state)?;
    neuigkeiten::hake_ab(&vault, id)
        .map(|alle| alle.into_iter().collect())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn neu_abgehakt(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    abgehakt_von(&state)
}

// Not async on purpose: such commands run one after the other on the main thread, so two quick
// ticks cannot read the same file and overwrite each other.
#[tauri::command]
pub fn neu_abhaken(state: State<'_, AppState>, id: String) -> Result<Vec<String>, String> {
    abhaken_von(&state, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn ticks_through_the_commands() {
        let state = AppState::default();
        assert!(abgehakt_von(&state).is_err());
        assert!(abhaken_von(&state, "tutor").is_err());

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        assert!(abgehakt_von(&state).unwrap().is_empty());
        assert_eq!(abhaken_von(&state, "tutor").unwrap(), ["tutor"]);
        assert_eq!(abhaken_von(&state, "gehirn").unwrap(), ["gehirn", "tutor"]);
        assert_eq!(abgehakt_von(&state).unwrap(), ["gehirn", "tutor"]);
        assert!(abhaken_von(&state, "").is_err());
    }
}
