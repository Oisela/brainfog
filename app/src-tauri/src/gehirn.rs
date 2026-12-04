//! The brain view as Tauri commands. What it shows is computed in `lern_core::gehirn`.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::ablauf::Phase;
use lern_core::gehirn::{self, ChronikEintrag, GehirnAnsicht, GehirnVerlauf};
use lern_core::lernen::{self, Aktion, Lernsitzung};
use lern_core::Id;
use std::path::PathBuf;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::{aktueller_vault, AppState};

/// So far back the list "Was ist passiert" goes; the logs themselves stay complete.
const CHRONIK_ANZAHL: usize = 80;

/// The whole graph, with the learner's state as of `jetzt`.
pub fn ansicht_am(state: &AppState, jetzt: DateTime<FixedOffset>) -> Result<GehirnAnsicht, String> {
    let vault = aktueller_vault(state)?;
    gehirn::ansicht(&vault, jetzt).map_err(|e| e.to_string())
}

/// The look back over the days gone by, for the slider of the cloud. Only reads.
pub fn verlauf_am(state: &AppState, jetzt: DateTime<FixedOffset>) -> Result<GehirnVerlauf, String> {
    let vault = aktueller_vault(state)?;
    gehirn::verlauf(&vault, jetzt).map_err(|e| e.to_string())
}

/// What happened lately, newest first. Only reads.
pub fn chronik_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<ChronikEintrag>, String> {
    let vault = aktueller_vault(state)?;
    gehirn::chronik(&vault, jetzt, CHRONIK_ANZAHL).map_err(|e| e.to_string())
}

/// Opens a lesson at a step. `false` while a lesson is running: nothing happens then, and the
/// app goes through "Lernen", whose choice says that a start ends the running lesson. A click
/// in the graph must not end one by itself.
pub fn schritt_oeffnen_von(
    state: &AppState,
    lektion: &str,
    schritt: &str,
    t_ms: f64,
) -> Result<bool, String> {
    let vault = aktueller_vault(state)?;
    let id: Id = lektion
        .parse()
        .map_err(|_| "Ungültige Lektions-ID.".to_string())?;
    let mut guard = state.lernen.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(laufend) = guard.as_mut() {
        let stand = laufend
            .aktion(Aktion::Uhr, lernen::zeit(t_ms))
            .map_err(|e| e.to_string())?;
        if stand.ansicht.phase != Phase::Beendet {
            return Ok(false);
        }
    }
    let (sitzung, _) = Lernsitzung::starte_sprung(&vault, id, schritt, lernen::zeit(t_ms))
        .map_err(|e| e.to_string())?;
    *guard = Some(sitzung);
    Ok(true)
}

/// The local PDF of a source, or the sentence why there is none.
pub fn quelle_pfad(state: &AppState, quelle: &str) -> Result<PathBuf, String> {
    let vault = aktueller_vault(state)?;
    let id: Id = quelle
        .parse()
        .map_err(|_| "Ungültige Quellen-ID.".to_string())?;
    gehirn::quelle_datei(&vault, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Die Datei dieser Quelle liegt nicht auf diesem Gerät.".to_string())
}

/// Reassigns the topic of a whiteboard entry (Testpunkt 15): appends `wb_thema` to `sitzungen/`.
pub fn thema_aendern_fuer(
    state: &AppState,
    plan: &str,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    let id = match thema.map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => Some(
            t.parse::<Id>()
                .map_err(|_| "Ungültige Themen-ID.".to_string())?,
        ),
        None => None,
    };
    gehirn::thema_aendern(&vault, plan, id, jetzt).map_err(|e| e.to_string())
}

// async: the graph reads every node and lesson and both logs.
#[tauri::command]
pub async fn gehirn_ansicht(state: State<'_, AppState>) -> Result<GehirnAnsicht, String> {
    ansicht_am(&state, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn gehirn_verlauf(state: State<'_, AppState>) -> Result<GehirnVerlauf, String> {
    verlauf_am(&state, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn gehirn_chronik(state: State<'_, AppState>) -> Result<Vec<ChronikEintrag>, String> {
    chronik_am(&state, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn gehirn_schritt_oeffnen(
    state: State<'_, AppState>,
    lektion: String,
    schritt: String,
    t: f64,
) -> Result<bool, String> {
    schritt_oeffnen_von(&state, &lektion, &schritt, t)
}

/// In the Rust side of the opener, so the webview gets no general right to open files.
#[tauri::command]
pub async fn gehirn_quelle_oeffnen(
    app: AppHandle,
    state: State<'_, AppState>,
    quelle: String,
) -> Result<(), String> {
    let pfad = quelle_pfad(&state, &quelle)?;
    app.opener()
        .open_path(pfad.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gehirn_thema_aendern(
    state: State<'_, AppState>,
    plan: String,
    thema: Option<String>,
) -> Result<(), String> {
    thema_aendern_fuer(&state, &plan, thema.as_deref(), Local::now().fixed_offset())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{lektion_starten, open_vault};
    use lern_core::Vault;
    use std::fs;

    const LEKTION: &str = "01M61H2D000000000000000A01";

    fn state() -> (tempfile::TempDir, AppState) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let ordner = vault.path("faecher/01M61H2D000000000000000F01-f");
        fs::create_dir_all(ordner.join("lektionen")).unwrap();
        fs::write(
            ordner.join("fach.md"),
            "---\nid: 01M61H2D000000000000000F01\ntyp: fach\nschema: 1\ntitel: F\n---\n",
        )
        .unwrap();
        fs::write(
            ordner.join(format!("lektionen/{LEKTION}-l.md")),
            format!(
                "---\nid: {LEKTION}\ntyp: lektion\nschema: 1\ntitel: L\nfach: 01M61H2D000000000000000F01\n---\n\
                 ## Eins {{#s-eins verdeckt_ab=A}}\nText\n\n## Zwei {{#s-zwei verdeckt_ab=A}}\nText\n"
            ),
        )
        .unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        (dir, state)
    }

    fn heute() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-10-30T12:00:00+01:00").unwrap()
    }

    #[test]
    fn view_needs_a_vault() {
        assert!(ansicht_am(&AppState::default(), heute()).is_err());
        let (_d, s) = state();
        assert!(ansicht_am(&s, heute()).unwrap().knoten.is_empty());
    }

    #[test]
    fn look_back_and_list_need_a_vault_and_only_read() {
        assert!(verlauf_am(&AppState::default(), heute()).is_err());
        assert!(chronik_am(&AppState::default(), heute()).is_err());
        let (_d, s) = state();
        assert_eq!(verlauf_am(&s, heute()).unwrap().stichtage.len(), 1);
        assert!(chronik_am(&s, heute()).unwrap().is_empty());
    }

    #[test]
    fn a_step_opens_only_while_no_lesson_runs() {
        let (_d, s) = state();
        assert!(schritt_oeffnen_von(&s, LEKTION, "s-zwei", 0.0).unwrap());
        // Now that one runs, also the same lesson stays exactly where it is.
        assert!(!schritt_oeffnen_von(&s, LEKTION, "s-eins", 1.0).unwrap());
        let stand = lern_jetzt(&s);
        assert_eq!(stand.ansicht.schritte.last().unwrap().id, "s-zwei");
    }

    #[test]
    fn a_lesson_started_elsewhere_is_not_ended_by_a_jump() {
        let (_d, s) = state();
        lektion_starten(&s, LEKTION, None, 0.0).unwrap();
        assert!(!schritt_oeffnen_von(&s, LEKTION, "s-zwei", 1.0).unwrap());
    }

    #[test]
    fn a_source_without_a_file_says_so() {
        let (_d, s) = state();
        assert_eq!(
            quelle_pfad(&s, LEKTION).unwrap_err(),
            "Die Datei dieser Quelle liegt nicht auf diesem Gerät."
        );
        assert!(quelle_pfad(&s, "x").is_err());
    }

    #[test]
    fn thema_aendern_validates_vault_and_ids() {
        assert!(thema_aendern_fuer(&AppState::default(), "P1", None, heute()).is_err());
        let (_d, s) = state();
        assert!(thema_aendern_fuer(&s, "P1", Some("not-an-id"), heute()).is_err());
        assert!(thema_aendern_fuer(&s, "P1", None, heute()).is_err());
    }

    fn lern_jetzt(s: &AppState) -> lernen::Stand {
        crate::lektion_jetzt(s, 2.0).unwrap().unwrap()
    }
}
