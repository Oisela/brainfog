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
    crate::inspektor::messe(
        crate::inspektor::TraceKategorie::Db,
        "einblick_stand",
        || stand_von(&state),
    )
}

/// What the page may write into the app log by itself: times of the start, of a change of view,
/// of the board probe and of opening a PDF (TE4). Nothing else, so the page cannot fill the log
/// with other lines.
const MESSUNG_WAS: [&str; 4] = ["Start", "Ansicht", "Brett-Probe", "PDF"];

pub fn messung_von(state: &AppState, was: &str, text: &str) -> Result<(), String> {
    if !MESSUNG_WAS.contains(&was) {
        return Err(format!("Unbekannte Messung: {was}"));
    }
    let vault = aktueller_vault(state)?;
    if was == "PDF" {
        lern_core::absturz::setze_breadcrumb(&vault, "pdf_oeffnen");
    }
    lern_core::applog::schreibe(&vault, was, text);
    Ok(())
}

/// One measured time from the page into `.lern/app.log` (TE4), local to the device.
#[tauri::command]
pub async fn messung_schreiben(
    state: State<'_, AppState>,
    was: String,
    text: String,
) -> Result<(), String> {
    messung_von(&state, &was, &text)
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

    #[test]
    fn a_measurement_goes_to_the_app_log_and_only_a_known_kind() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        // Without a vault the page keeps the line and tries again.
        assert!(messung_von(&state, "Start", "erste Ansicht 900 ms").is_err());
        open_vault(&state, dir.path()).unwrap();
        messung_von(&state, "Start", "erste Ansicht 900 ms").unwrap();
        messung_von(
            &state,
            "PDF",
            "pdf_oeffnen_ms=12 pdf_seite1_ms=34 pdf_cache_hit=false",
        )
        .unwrap();
        assert!(messung_von(&state, "Etwas anderes", "x").is_err());
        let l = lern_core::applog::letzte(&v, 5);
        assert_eq!(l.len(), 2, "{l:?}");
        assert!(l[0].ends_with(" Start: erste Ansicht 900 ms"), "{l:?}");
        assert!(
            l[1].ends_with(" PDF: pdf_oeffnen_ms=12 pdf_seite1_ms=34 pdf_cache_hit=false"),
            "{l:?}"
        );
    }
}
