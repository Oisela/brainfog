//! What results mean for practice, as Tauri commands. The rules live in `lern_core::steuerung`;
//! this only reads the clock and translates errors.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::steuerung::{self, AlteAufgabe, SteuerLage};
use lern_core::stunde::{self, Stunde};
use lern_core::Id;
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn lage_von(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: Option<&str>,
) -> Result<SteuerLage, String> {
    let vault = aktueller_vault(state)?;
    steuerung::lage(&vault, jetzt, fach).map_err(|e| e.to_string())
}

pub fn probe_von(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    probe: &str,
) -> Result<SteuerLage, String> {
    let vault = aktueller_vault(state)?;
    let id: Id = probe
        .parse()
        .map_err(|_| "Ungültige Proben-ID.".to_string())?;
    steuerung::nach_probe(&vault, jetzt, id).map_err(|e| e.to_string())
}

pub fn stunde_von(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: Option<&str>,
) -> Result<Stunde, String> {
    let vault = aktueller_vault(state)?;
    stunde::start(&vault, jetzt, fach).map_err(|e| e.to_string())
}

// async: all of them read every log and every lesson of the vault.
#[tauri::command]
pub async fn steuerung_lage(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<SteuerLage, String> {
    lage_von(&state, Local::now().fixed_offset(), fach.as_deref())
}

#[tauri::command]
pub async fn steuerung_probe(
    state: State<'_, AppState>,
    probe: String,
) -> Result<SteuerLage, String> {
    probe_von(&state, Local::now().fixed_offset(), &probe)
}

/// Old tasks that come again for due topics (0.8.5): the core's list, one per topic.
#[tauri::command]
pub async fn uebungen_wiederholen(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<Vec<AlteAufgabe>, String> {
    let vault = aktueller_vault(&state)?;
    steuerung::aufgaben_wiederholen(&vault, Local::now().fixed_offset(), fach.as_deref())
        .map_err(|e| e.to_string())
}

/// The start card of the tutor (UI-G-3): the start package of the core, unchanged.
#[tauri::command]
pub async fn stunde_start(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<Stunde, String> {
    stunde_von(&state, Local::now().fixed_offset(), fach.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn the_commands_need_a_vault_and_say_nothing_without_data() {
        let state = AppState::default();
        let jetzt = Local::now().fixed_offset();
        assert!(lage_von(&state, jetzt, None).is_err());
        assert!(stunde_von(&state, jetzt, None).is_err());

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        let lage = lage_von(&state, jetzt, None).unwrap();
        assert!(lage.schwaechen.is_empty() && lage.naechstes.is_empty() && !lage.hat_belege);
        assert!(probe_von(&state, jetzt, "x").is_err());
        let s = stunde_von(&state, jetzt, None).unwrap();
        assert!(s.weiter.is_none() && s.wege.is_empty() && s.dran.is_none());
    }
}
