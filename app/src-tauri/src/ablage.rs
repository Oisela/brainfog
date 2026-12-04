//! The Ablage as a Tauri command. The things and their status come from `lern_core::ablage`;
//! this only reads the clock and translates errors.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::ablage::{self, Regal};
use tauri::State;

use crate::{aktueller_vault, bearbeiten_err, AppState};

pub fn regal_von(
    state: &AppState,
    fach_id: &str,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Regal, String> {
    let vault = aktueller_vault(state)?;
    ablage::regal(&vault, fach_id, thema, jetzt).map_err(bearbeiten_err)
}

// async: it reads every log of the vault.
#[tauri::command]
pub async fn ablage_regal(
    state: State<'_, AppState>,
    fach_id: String,
    thema: Option<String>,
) -> Result<Regal, String> {
    regal_von(
        &state,
        &fach_id,
        thema.as_deref(),
        Local::now().fixed_offset(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anlegen::fach_anlegen_von;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn the_shelf_through_the_command() {
        let state = AppState::default();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-11T12:00:00+01:00").unwrap();
        assert!(regal_von(&state, "x", None, jetzt).is_err());

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        aktueller_vault(&state).unwrap().set_device("pc").unwrap();
        let fach = fach_anlegen_von(&state, "Optik", true).unwrap();
        let r = regal_von(&state, &fach, None, jetzt).unwrap();
        assert!(r.lernpfade.is_empty() && r.unterlagen.is_empty());
        assert!(regal_von(&state, "01M61H2CE45YKR6N0PCTWSMM3Z", None, jetzt).is_err());
    }
}
