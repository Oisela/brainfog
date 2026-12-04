//! Setting up a new exam or field as Tauri commands. All rules live in `lern_core::anlegen`; this
//! only reads the clock and translates.

use std::path::Path;

use chrono::{Local, NaiveDate};
use lern_core::abdeckung::{self, Abdeckung};
use lern_core::anlegen::{self, DateiAufgenommen, DateiRolle, FachBestand};
use lern_core::bearbeiten;
use tauri::State;

use crate::{aktueller_vault, bearbeiten_err, AppState};

pub fn fach_anlegen_von(state: &AppState, titel: &str, pruefung: bool) -> Result<String, String> {
    let vault = aktueller_vault(state)?;
    anlegen::fach_anlegen(&vault, titel, pruefung).map_err(bearbeiten_err)
}

pub fn fach_zuruecknehmen_von(state: &AppState, fach_id: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    anlegen::fach_zuruecknehmen(&vault, fach_id).map_err(|e| e.to_string())
}

/// `datum` is `YYYY-MM-DD`; empty removes the line.
pub fn lernbeginn_setzen_von(state: &AppState, fach_id: &str, datum: &str) -> Result<(), String> {
    let datum = match datum.trim() {
        "" => None,
        d => {
            Some(NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| format!("Kein Datum: {d}"))?)
        }
    };
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_lernbeginn(&vault, fach_id, datum).map_err(bearbeiten_err)
}

pub fn datei_aufnehmen_von(
    state: &AppState,
    fach_id: &str,
    rolle: DateiRolle,
    pfad: &str,
) -> Result<DateiAufgenommen, String> {
    let vault = aktueller_vault(state)?;
    anlegen::datei_aufnehmen(&vault, fach_id, rolle, Path::new(pfad)).map_err(|e| e.to_string())
}

pub fn datei_zuruecknehmen_von(state: &AppState, quelle: &str, kopie: bool) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    anlegen::datei_zuruecknehmen(&vault, quelle, kopie).map_err(|e| e.to_string())
}

pub fn bestand_am(
    state: &AppState,
    fach_id: &str,
    pruefung: bool,
    heute: NaiveDate,
) -> Result<FachBestand, String> {
    let vault = aktueller_vault(state)?;
    anlegen::bestand(&vault, fach_id, pruefung, heute).map_err(|e| e.to_string())
}

// async: a PDF can be large, and the stock reads the whole vault.
#[tauri::command]
pub async fn fach_anlegen(
    state: State<'_, AppState>,
    titel: String,
    pruefung: bool,
) -> Result<String, String> {
    fach_anlegen_von(&state, &titel, pruefung)
}

#[tauri::command]
pub async fn fach_zuruecknehmen(state: State<'_, AppState>, fach_id: String) -> Result<(), String> {
    fach_zuruecknehmen_von(&state, &fach_id)
}

#[tauri::command]
pub async fn lernbeginn_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    datum: String,
) -> Result<(), String> {
    lernbeginn_setzen_von(&state, &fach_id, &datum)
}

#[tauri::command]
pub async fn datei_aufnehmen(
    state: State<'_, AppState>,
    fach_id: String,
    rolle: DateiRolle,
    pfad: String,
) -> Result<DateiAufgenommen, String> {
    datei_aufnehmen_von(&state, &fach_id, rolle, &pfad)
}

#[tauri::command]
pub async fn datei_zuruecknehmen(
    state: State<'_, AppState>,
    quelle: String,
    kopie: bool,
) -> Result<(), String> {
    datei_zuruecknehmen_von(&state, &quelle, kopie)
}

#[tauri::command]
pub async fn fach_bestand(
    state: State<'_, AppState>,
    fach_id: String,
    pruefung: bool,
) -> Result<FachBestand, String> {
    bestand_am(&state, &fach_id, pruefung, Local::now().date_naive())
}

// async: it reads every lesson, node and log of the vault.
#[tauri::command]
pub async fn fach_abdeckung(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Abdeckung, String> {
    let vault = aktueller_vault(&state)?;
    abdeckung::abdeckung(&vault, &fach_id, Local::now().date_naive()).map_err(bearbeiten_err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn a_new_exam_through_the_commands() {
        let state = AppState::default();
        assert!(fach_anlegen_von(&state, "Analysis", true).is_err());

        let dir = tempfile::tempdir().unwrap();
        let wurzel = dir.path().join("v");
        Vault::init(&wurzel).unwrap();
        open_vault(&state, &wurzel).unwrap();
        let heute = NaiveDate::from_ymd_opt(2026, 10, 31).unwrap();

        assert!(fach_anlegen_von(&state, "  ", true).is_err());
        let fach = fach_anlegen_von(&state, "Analysis 3", true).unwrap();
        lernbeginn_setzen_von(&state, &fach, "2026-11-02").unwrap();
        assert!(lernbeginn_setzen_von(&state, &fach, "2. 11.").is_err());

        let pdf = dir.path().join("alt.pdf");
        std::fs::write(&pdf, "pdf").unwrap();
        let datei = datei_aufnehmen_von(
            &state,
            &fach,
            DateiRolle::Altpruefung,
            &pdf.display().to_string(),
        )
        .unwrap();
        assert!(datei.neu && datei.kopiert);

        let b = bestand_am(&state, &fach, true, heute).unwrap();
        assert!(b.da.iter().any(|z| z == "Lernbeginn: 2. 11. 2026"), "{b:?}");
        assert!(b.da.iter().any(|z| z.contains("alt.pdf")), "{b:?}");

        assert!(fach_zuruecknehmen_von(&state, &fach).is_err());
        datei_zuruecknehmen_von(&state, &datei.quelle, datei.kopiert).unwrap();
        fach_zuruecknehmen_von(&state, &fach).unwrap();
        assert!(bestand_am(&state, &fach, true, heute).is_err());
    }
}
