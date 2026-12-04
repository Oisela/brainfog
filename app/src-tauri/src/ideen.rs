//! Tauri commands for `ideen.md`: listing and setting platform ideas (`docs/FORMAT.md`, "Ideen").
//! Rules live in `lern_core::ideen`.

use lern_core::ideen::{self, Gesetzt, IdeeSetzen, Ideen};
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn ideen_liste_von(state: &AppState) -> Result<Ideen, String> {
    let vault = aktueller_vault(state)?;
    ideen::lies(&vault).map_err(|e| format!("Die Ideen konnten nicht gelesen werden: {e}"))
}

pub fn idee_setzen_von(state: &AppState, aenderung: IdeeSetzen) -> Result<Gesetzt, String> {
    let vault = aktueller_vault(state)?;
    ideen::idee_setzen(&vault, &aenderung)
        .map_err(|e| format!("Die Idee konnte nicht gespeichert werden: {e}"))
}

// async: reads `ideen.md` at the vault root.
#[tauri::command]
pub async fn ideen_liste(state: State<'_, AppState>) -> Result<Ideen, String> {
    ideen_liste_von(&state)
}

// async: writes or updates `ideen.md` atomically.
#[tauri::command]
pub async fn idee_setzen(
    state: State<'_, AppState>,
    aenderung: IdeeSetzen,
) -> Result<Gesetzt, String> {
    idee_setzen_von(&state, aenderung)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn without_a_vault_it_says_so() {
        let state = AppState::default();
        assert!(ideen_liste_von(&state).unwrap_err().contains("kein Vault"));
        assert!(idee_setzen_von(
            &state,
            IdeeSetzen {
                titel: Some("Test".into()),
                ..Default::default()
            }
        )
        .unwrap_err()
        .contains("kein Vault"));
    }

    #[test]
    fn lists_and_sets_ideas_of_the_open_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let _vault = Vault::init(tmp.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();

        let leer = ideen_liste_von(&state).unwrap();
        assert!(!leer.vorhanden);
        assert!(leer.ideen.is_empty());

        let neu = idee_setzen_von(
            &state,
            IdeeSetzen {
                titel: Some("Dark Mode".into()),
                status: Some("offen".into()),
                prio: Some("hoch".into()),
                text: Some("Schont die Augen.".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(neu.neu);
        assert_eq!(neu.idee.id, "dark-mode");
        assert_eq!(neu.idee.status, "offen");
        assert_eq!(neu.idee.prio.as_deref(), Some("hoch"));

        let liste = ideen_liste_von(&state).unwrap();
        assert!(liste.vorhanden);
        assert_eq!(liste.ideen.len(), 1);
        assert_eq!(liste.ideen[0].id, "dark-mode");

        let geaendert = idee_setzen_von(
            &state,
            IdeeSetzen {
                id: Some("dark-mode".into()),
                status: Some("geplant".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!geaendert.neu);
        assert_eq!(geaendert.idee.status, "geplant");
        assert_eq!(geaendert.idee.prio.as_deref(), Some("hoch"));

        let liste2 = ideen_liste_von(&state).unwrap();
        assert_eq!(liste2.ideen[0].status, "geplant");
    }
}
