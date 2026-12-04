//! The page "Einblick" of the settings as a Tauri command. What it shows is computed in
//! `lern_core::einblick`; version, backups and sync have commands of their own.

use lern_core::einblick::{self, Einblick};
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn stand_von(state: &AppState) -> Result<Einblick, String> {
    let vault = aktueller_vault(state)?;
    einblick::einblick(&vault).map_err(|e| e.to_string())
}

// async: it reads every object and log of the vault.
#[tauri::command]
pub async fn einblick_stand(state: State<'_, AppState>) -> Result<Einblick, String> {
    stand_von(&state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn it_needs_a_vault_and_names_it() {
        assert!(stand_von(&AppState::default()).is_err());
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let e = stand_von(&state).unwrap();
        assert!(!e.vault.is_empty());
        assert!(e.fehler.is_empty());
    }
}
