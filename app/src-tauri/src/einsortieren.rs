//! Filing a whiteboard without a Cortex into one on this device (0.7, I6).

use lern_core::bretter::whiteboards;
use lern_core::bretter::BrettKopf;
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn einsortieren_von(state: &AppState, id: &str, cortex: &str) -> Result<BrettKopf, String> {
    whiteboards::einsortieren(&aktueller_vault(state)?, id, cortex).map_err(|e| e.to_string())
}

/// Files a whiteboard without a Cortex into `cortex` and creates its `.whiteboard` file.
#[tauri::command]
pub async fn whiteboard_einsortieren(
    state: State<'_, AppState>,
    id: String,
    cortex: String,
) -> Result<BrettKopf, String> {
    einsortieren_von(&state, &id, &cortex)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{brett::anlegen_von, open_vault};
    use lern_core::Vault;

    #[test]
    fn einsortieren_requires_open_vault_and_valid_board_and_cortex() {
        let state = AppState::default();
        assert_eq!(
            einsortieren_von(&state, "irgendwas", "Physik").unwrap_err(),
            crate::NO_VAULT
        );

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        // Unknown board ID is rejected.
        assert!(einsortieren_von(&state, "nicht-da", "Physik").is_err());

        // Unknown or missing Cortex is rejected.
        let kopf = anlegen_von(&state, "Freies Brett", None, None, None).unwrap();
        assert!(einsortieren_von(&state, &kopf.id, "   ").is_err());
        assert!(einsortieren_von(&state, &kopf.id, "../ausbruch").is_err());
        assert!(einsortieren_von(&state, &kopf.id, "Optik")
            .unwrap_err()
            .contains("gibt es auf diesem Gerät nicht"));

        // Register a file vault containing the Cortex folder "Optik".
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("Optik")).unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        let vid = lern_core::dateien::einrichten(&vault, drive.path())
            .unwrap()
            .id;
        lern_core::dateien::schalter_setzen(
            &vault,
            vid,
            "Optik",
            lern_core::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();

        // Filing into an existing Cortex succeeds; filing a second time is rejected.
        let sortiert = einsortieren_von(&state, &kopf.id, "Optik").unwrap();
        assert_eq!(sortiert.id, kopf.id);
        assert_eq!(sortiert.cortex.as_deref(), Some("Optik"));
        assert!(einsortieren_von(&state, &kopf.id, "Optik")
            .unwrap_err()
            .contains("liegt schon im Cortex"));
    }
}
