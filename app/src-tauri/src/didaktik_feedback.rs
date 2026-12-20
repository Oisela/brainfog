//! Thin Tauri commands for diagnostic tutor feedback, 60s transfer checks, and 2s fit checks.
//! All persistence and steering-signal replay rules live in `lern_core::didaktik_feedback`.

use chrono::Local;
use lern_core::didaktik_feedback::{
    self, AbschlussEingabe, AbschlussSignal, DiagnoseEingabe, DiagnoseEintrag,
};
use lern_core::Id;
use tauri::State;

use crate::{with_vault, AppState};

#[tauri::command]
pub async fn didaktik_diagnose_speichern(
    state: State<'_, AppState>,
    eingabe: DiagnoseEingabe,
) -> Result<DiagnoseEintrag, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(&state, |v| {
        didaktik_feedback::diagnose_speichern(v, eingabe, jetzt)
    })
}

#[tauri::command]
pub async fn didaktik_diagnose_freitext_setzen(
    state: State<'_, AppState>,
    id: Id,
    freitext: String,
) -> Result<DiagnoseEintrag, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(&state, |v| {
        didaktik_feedback::diagnose_freitext_setzen(v, id, &freitext, jetzt)
    })
}

#[tauri::command]
pub async fn didaktik_regel_uebernehmen(
    state: State<'_, AppState>,
    id: Id,
) -> Result<DiagnoseEintrag, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(&state, |v| {
        didaktik_feedback::regel_uebernehmen(v, id, jetzt)
    })
}

#[tauri::command]
pub async fn didaktik_abschluss_speichern(
    state: State<'_, AppState>,
    eingabe: AbschlussEingabe,
) -> Result<AbschlussSignal, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(&state, |v| {
        didaktik_feedback::abschluss_speichern(v, eingabe, jetzt)
    })
}
