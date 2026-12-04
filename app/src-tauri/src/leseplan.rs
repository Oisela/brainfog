//! The reading plan as Tauri commands. The rules live in `lern_core::leseplan`; this only reads
//! the clock, translates errors and hands what the core allows to the opener.

use chrono::{DateTime, FixedOffset, Local, NaiveDate};
use lern_core::leseplan::{self, Leseplan, Weiterlesen, Ziel};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::{aktueller_vault, bearbeiten_err, AppState};

pub fn plan_von(state: &AppState, fach_id: &str) -> Result<Option<Leseplan>, String> {
    let vault = aktueller_vault(state)?;
    leseplan::lies(&vault, fach_id).map_err(bearbeiten_err)
}

pub fn weiterlesen_am(state: &AppState, heute: NaiveDate) -> Result<Option<Weiterlesen>, String> {
    let vault = aktueller_vault(state)?;
    leseplan::weiterlesen(&vault, heute).map_err(|e| e.to_string())
}

pub fn abhaken_von(
    state: &AppState,
    fach_id: &str,
    nr: &str,
    gelesen: bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    leseplan::abhaken(&vault, fach_id, nr, gelesen, jetzt).map_err(bearbeiten_err)
}

pub fn ziel_von(state: &AppState, fach_id: &str, nr: &str) -> Result<Ziel, String> {
    let vault = aktueller_vault(state)?;
    leseplan::ziel(&vault, fach_id, nr).map_err(bearbeiten_err)
}

// async: these read every log of the vault.
#[tauri::command]
pub async fn leseplan(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Option<Leseplan>, String> {
    plan_von(&state, &fach_id)
}

#[tauri::command]
pub async fn weiterlesen(state: State<'_, AppState>) -> Result<Option<Weiterlesen>, String> {
    weiterlesen_am(&state, Local::now().date_naive())
}

#[tauri::command]
pub async fn abschnitt_abhaken(
    state: State<'_, AppState>,
    fach_id: String,
    nr: String,
    gelesen: bool,
) -> Result<(), String> {
    abhaken_von(&state, &fach_id, &nr, gelesen, Local::now().fixed_offset())
}

/// On the Rust side of the opener, and only for a section of a plan: the web view names the
/// section, it never hands over a link, and the capability stays scoped to the releases.
#[tauri::command]
pub async fn abschnitt_oeffnen(
    app: AppHandle,
    state: State<'_, AppState>,
    fach_id: String,
    nr: String,
) -> Result<(), String> {
    match ziel_von(&state, &fach_id, &nr)? {
        Ziel::Web(adresse) => app.opener().open_url(adresse, None::<&str>),
        Ziel::Datei(pfad) => app.opener().open_path(pfad.to_string_lossy(), None::<&str>),
    }
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anlegen::fach_anlegen_von;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn a_plan_through_the_commands() {
        let state = AppState::default();
        let heute = NaiveDate::from_ymd_opt(2026, 11, 2).unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-02T12:00:00+01:00").unwrap();
        assert!(weiterlesen_am(&state, heute).is_err());

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        aktueller_vault(&state).unwrap().set_device("pc").unwrap();
        let fach = fach_anlegen_von(&state, "Optik", true).unwrap();
        assert_eq!(plan_von(&state, &fach).unwrap(), None);
        assert_eq!(weiterlesen_am(&state, heute).unwrap(), None);
        assert!(abhaken_von(&state, &fach, "1", true, jetzt).is_err());

        let ordner =
            lern_core::uebersicht::fach_verzeichnis(&aktueller_vault(&state).unwrap(), &fach)
                .unwrap()
                .unwrap();
        std::fs::write(
            ordner.join(leseplan::DATEI),
            "---\ntyp: leseplan\nschema: 1\ntitel: Skript\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: https://example.org/a\n- nr: '2'\n  titel: Zwei\n---\n",
        )
        .unwrap();

        let w = weiterlesen_am(&state, heute).unwrap().unwrap();
        assert_eq!((w.abschnitt.nr.as_str(), w.offen), ("1", 2));
        assert_eq!(
            ziel_von(&state, &fach, "1").unwrap(),
            Ziel::Web("https://example.org/a".into())
        );
        assert_eq!(
            ziel_von(&state, &fach, "2").unwrap_err(),
            "Dieser Abschnitt hat keinen Link."
        );

        abhaken_von(&state, &fach, "1", true, jetzt).unwrap();
        let w = weiterlesen_am(&state, heute).unwrap().unwrap();
        assert_eq!(w.abschnitt.nr, "2");
        abhaken_von(&state, &fach, "1", false, jetzt).unwrap();
        let p = plan_von(&state, &fach).unwrap().unwrap();
        assert_eq!(p.naechster.as_deref(), Some("1"));
        assert_eq!(
            abhaken_von(&state, &fach, "9", true, jetzt).unwrap_err(),
            "Diesen Abschnitt gibt es nicht."
        );
    }
}
