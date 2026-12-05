//! Reset of the learning state (0.8.22) as Tauri commands. The rules live in
//! `lern_core::zuruecksetzen`; this only reads the clock and translates the form.

use chrono::{DateTime, FixedOffset, Local, NaiveDate};
use lern_core::zuruecksetzen::{self, Auswahl, Vorschau, Vorschlag, Zurueckgesetzt};
use tauri::State;

use crate::{aktueller_vault, parse_id, AppState};

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

/// `fach: null` is all subjects, `vor: null` everything up to now, else `YYYY-MM-DD`.
fn auswahl(fach: Option<String>, vor: Option<String>, verlauf: bool) -> Result<Auswahl, String> {
    Ok(Auswahl {
        fach: fach.as_deref().map(parse_id).transpose()?,
        vor: vor
            .as_deref()
            .map(|d| {
                NaiveDate::parse_from_str(d.trim(), "%Y-%m-%d")
                    .map_err(|_| format!("Ungültiges Datum: {d}"))
            })
            .transpose()?,
        verlauf,
    })
}

#[tauri::command]
pub async fn zuruecksetzen_vorschau(
    state: State<'_, AppState>,
    fach: Option<String>,
    vor: Option<String>,
    verlauf: bool,
) -> Result<Vorschau, String> {
    let vault = aktueller_vault(&state)?;
    zuruecksetzen::vorschau(&vault, &auswahl(fach, vor, verlauf)?, jetzt())
        .map_err(|e| e.to_string())
}

/// With `vorschlag`, the reset takes over that proposal of the tutor and closes it.
#[tauri::command]
pub async fn zuruecksetzen_ausfuehren(
    state: State<'_, AppState>,
    fach: Option<String>,
    vor: Option<String>,
    verlauf: bool,
    vorschlag: Option<String>,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let a = auswahl(fach, vor, verlauf)?;
    match vorschlag {
        Some(v) => zuruecksetzen::vorschlag_uebernehmen(&vault, parse_id(&v)?, &a, jetzt()),
        None => zuruecksetzen::zuruecksetzen(&vault, &a, jetzt()),
    }
    .map(|id| id.to_string())
    .map_err(|e| e.to_string())
}

/// Open proposals of the tutor, oldest first.
#[tauri::command]
pub async fn zuruecksetzen_vorschlaege(
    state: State<'_, AppState>,
) -> Result<Vec<Vorschlag>, String> {
    let vault = aktueller_vault(&state)?;
    zuruecksetzen::vorschlaege(&vault).map_err(|e| e.to_string())
}

/// „Lassen“: the proposal goes away, nothing else changes.
#[tauri::command]
pub async fn zuruecksetzen_vorschlag_lassen(
    state: State<'_, AppState>,
    vorschlag: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    zuruecksetzen::vorschlag_lassen(&vault, parse_id(&vorschlag)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn zuruecksetzen_aufheben(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    zuruecksetzen::aufheben(&vault, parse_id(&id)?, jetzt()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn zuruecksetzen_liste(
    state: State<'_, AppState>,
) -> Result<Vec<Zurueckgesetzt>, String> {
    let vault = aktueller_vault(&state)?;
    zuruecksetzen::liste(&vault).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_form_is_read_or_refused() {
        let a = auswahl(None, Some("2026-12-01".into()), true).unwrap();
        assert_eq!(a.vor, NaiveDate::from_ymd_opt(2026, 12, 1));
        assert!(a.fach.is_none() && a.verlauf);
        assert!(auswahl(None, Some("1. 12.".into()), false).is_err());
        assert!(auswahl(Some("kein".into()), None, false).is_err());
    }
}
