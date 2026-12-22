//! Board checks of 0.9 (WBA2) as Tauri commands: the deterministic Assembler-Abgleich (G1–G6)
//! the preparation window shows. What it checks decides `lern_core::assembler_abgleich`.

use lern_core::assembler_abgleich::{self, Abgleich};
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn abgleich_von(state: &AppState, brett: &str) -> Result<Abgleich, String> {
    let vault = aktueller_vault(state)?;
    assembler_abgleich::abgleich(&vault, brett).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn brett_assembler_abgleich(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Abgleich, String> {
    abgleich_von(&state, &brett)
}

#[cfg(test)]
mod tests {
    use lern_core::Vault;

    use super::*;
    use crate::open_vault;

    #[test]
    fn the_snapshot_needs_a_vault_and_names_g1_to_g6() {
        let state = AppState::default();
        assert!(abgleich_von(&state, "x").is_err());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();
        let b = lern_core::bretter::anlegen(&v, "Raster", None, None, None).unwrap();
        let a = abgleich_von(&state, &b.id).unwrap();
        assert_eq!(a.gedaechtnisse.len(), 6);
        assert!(a.ok, "{a:?}");
    }
}
