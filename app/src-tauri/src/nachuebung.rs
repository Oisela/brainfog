//! Follow-up practice after a mock exam (0.9, PP4) as Tauri commands: thin wrappers over
//! `lern_core::nachuebung`. The core picks the parts and writes the order; the tutor only
//! formulates a short variant and judges it with his tool `nachuebung_bewerten`.

use lern_core::nachuebung::{self, NachuebungTeil};
use tauri::ipc::Channel;
use tauri::State;

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{frage_runde, FreiErgebnis, FreiKontext, Zweck};
use crate::{aktueller_vault, parse_id, AppState};

/// The parts of a mock exam that lost points. An exam kept back answers with an error text.
pub fn liste_von(state: &AppState, probe: &str) -> Result<Vec<NachuebungTeil>, String> {
    let vault = aktueller_vault(state)?;
    nachuebung::liste(&vault, parse_id(probe)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn nachuebung_liste(
    state: State<'_, AppState>,
    probe: String,
) -> Result<Vec<NachuebungTeil>, String> {
    liste_von(&state, &probe)
}

fn auftrag_von(state: &AppState, probe: &str, nr: &str) -> Result<String, String> {
    let vault = aktueller_vault(state)?;
    nachuebung::auftrag(
        &vault,
        chrono::Local::now().fixed_offset(),
        parse_id(probe)?,
        nr,
    )
    .map_err(|e| e.to_string())
}

/// The tutor poses the follow-up to part `nr`; his verdict comes by `nachuebung_bewerten`.
#[tauri::command]
pub async fn tutor_nachuebung(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    probe: String,
    nr: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let auftrag = auftrag_von(&state, &probe, &nr)?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::{Id, Vault};

    #[test]
    fn without_a_vault_list_and_auftrag_return_no_vault() {
        let state = AppState::default();
        assert_eq!(liste_von(&state, "x").unwrap_err(), crate::NO_VAULT);
        assert_eq!(auftrag_von(&state, "x", "1a").unwrap_err(), crate::NO_VAULT);
    }

    #[test]
    fn invalid_and_unknown_probe_ids_are_refused() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        let bad_list = liste_von(&state, "keine-ulid").unwrap_err();
        assert_ne!(bad_list, crate::NO_VAULT);
        assert!(liste_von(&state, "").is_err());

        let bad_auftrag = auftrag_von(&state, "keine-ulid", "1a").unwrap_err();
        assert_ne!(bad_auftrag, crate::NO_VAULT);

        let unbekannt = Id::new().to_string();
        let missing_list = liste_von(&state, &unbekannt).unwrap_err();
        assert_ne!(missing_list, crate::NO_VAULT);
        let missing_auftrag = auftrag_von(&state, &unbekannt, "1a").unwrap_err();
        assert_ne!(missing_auftrag, crate::NO_VAULT);
    }
}
