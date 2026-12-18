//! The ticks of "Was ist neu" as Tauri commands. The rule lives in `lern_core::neuigkeiten`.

use std::sync::Mutex;

use lern_core::{neuigkeiten, Vault};
use tauri::State;

use crate::{aktueller_vault, AppState};

/// Serializes concurrent ticks so two quick clicks cannot overwrite each other on disk.
static ABHAKEN_SPERRE: Mutex<()> = Mutex::new(());

pub fn abgehakt_von(state: &AppState) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(state)?;
    Ok(neuigkeiten::abgehakt(&vault).into_iter().collect())
}

fn abhaken_im_vault(vault: &Vault, id: &str) -> Result<Vec<String>, String> {
    let _sperre = ABHAKEN_SPERRE.lock().unwrap_or_else(|e| e.into_inner());
    neuigkeiten::hake_ab(vault, id)
        .map(|alle| alle.into_iter().collect())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
pub fn abhaken_von(state: &AppState, id: &str) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(state)?;
    abhaken_im_vault(&vault, id)
}

#[tauri::command]
pub async fn neu_abgehakt(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    abgehakt_von(&state)
}

#[tauri::command]
pub async fn neu_abhaken(state: State<'_, AppState>, id: String) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || abhaken_im_vault(&vault, &id))
        .await
        .map_err(|e| e.to_string())?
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

    #[test]
    fn parallele_abhaken_verlieren_keinen_haken() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = std::sync::Arc::new(AppState::default());
        open_vault(&state, dir.path()).unwrap();

        let ids: Vec<String> = (0..12).map(|i| format!("neu-{i:02}")).collect();
        let mut handles = Vec::new();
        for id in &ids {
            let s = std::sync::Arc::clone(&state);
            let id = id.clone();
            handles.push(std::thread::spawn(move || abhaken_von(&s, &id).unwrap()));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(abgehakt_von(&state).unwrap(), ids);
    }
}
