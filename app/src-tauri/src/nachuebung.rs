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
    let vault = aktueller_vault(&state)?;
    let auftrag = nachuebung::auftrag(
        &vault,
        chrono::Local::now().fixed_offset(),
        parse_id(&probe)?,
        &nr,
    )
    .map_err(|e| e.to_string())?;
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

    #[test]
    fn without_a_vault_or_with_a_bad_id_the_list_is_refused() {
        let state = AppState::default();
        assert!(liste_von(&state, "x").is_err());
    }
}
