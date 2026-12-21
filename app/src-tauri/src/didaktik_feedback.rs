//! Thin Tauri commands for diagnostic tutor feedback, 60s transfer checks, and 2s fit checks.
//! All persistence and steering-signal replay rules live in `lern_core::didaktik_feedback`.

use chrono::Local;
use lern_core::didaktik_feedback::{
    self, AbschlussEingabe, AbschlussSignal, DiagnoseEingabe, DiagnoseEintrag,
};
use lern_core::Id;
use tauri::State;

use crate::{with_vault, AppState};

fn diagnose_speichern_von(
    state: &AppState,
    eingabe: DiagnoseEingabe,
) -> Result<DiagnoseEintrag, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(state, |v| {
        didaktik_feedback::diagnose_speichern(v, eingabe, jetzt)
    })
}

fn diagnose_freitext_setzen_von(
    state: &AppState,
    id: Id,
    freitext: &str,
) -> Result<DiagnoseEintrag, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(state, |v| {
        didaktik_feedback::diagnose_freitext_setzen(v, id, freitext, jetzt)
    })
}

fn regel_uebernehmen_von(state: &AppState, id: Id) -> Result<DiagnoseEintrag, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(state, |v| {
        didaktik_feedback::regel_uebernehmen(v, id, jetzt)
    })
}

fn abschluss_speichern_von(
    state: &AppState,
    eingabe: AbschlussEingabe,
) -> Result<AbschlussSignal, String> {
    let jetzt = Local::now().fixed_offset();
    with_vault(state, |v| {
        didaktik_feedback::abschluss_speichern(v, eingabe, jetzt)
    })
}

#[tauri::command]
pub async fn didaktik_diagnose_speichern(
    state: State<'_, AppState>,
    eingabe: DiagnoseEingabe,
) -> Result<DiagnoseEintrag, String> {
    diagnose_speichern_von(&state, eingabe)
}

#[tauri::command]
pub async fn didaktik_diagnose_freitext_setzen(
    state: State<'_, AppState>,
    id: Id,
    freitext: String,
) -> Result<DiagnoseEintrag, String> {
    diagnose_freitext_setzen_von(&state, id, &freitext)
}

#[tauri::command]
pub async fn didaktik_regel_uebernehmen(
    state: State<'_, AppState>,
    id: Id,
) -> Result<DiagnoseEintrag, String> {
    regel_uebernehmen_von(&state, id)
}

#[tauri::command]
pub async fn didaktik_abschluss_speichern(
    state: State<'_, AppState>,
    eingabe: AbschlussEingabe,
) -> Result<AbschlussSignal, String> {
    abschluss_speichern_von(&state, eingabe)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::didaktik_feedback::{AbschlussModus, DiagnoseArt, TempoPassung};
    use lern_core::Vault;

    fn beispiel_diagnose() -> DiagnoseEingabe {
        DiagnoseEingabe {
            art: DiagnoseArt::SchrittZuGross,
            freitext: None,
            nachricht_id: "msg-1".into(),
            nachricht_text: "Wir lösen direkt das Integral.".into(),
            phase: Some("einstieg".into()),
            modus: Some("lektion".into()),
            brett_id: None,
            cortex: Some("Optik".into()),
        }
    }

    fn beispiel_abschluss() -> AbschlussEingabe {
        AbschlussEingabe {
            brett_id: None,
            titel: "Beugung".into(),
            cortex: Some("Optik".into()),
            modus: AbschlussModus::Lektion,
            transfer_frage: "Was passiert bei halber Spaltbreite?".into(),
            transfer_antwort: "Die Maxima rücken weiter auseinander.".into(),
            dauer_sek: 45,
            passung: Some(TempoPassung::GenauRichtig),
            erklaer_zutrauen: Some(4),
        }
    }

    #[test]
    fn didaktik_commands_require_open_vault() {
        let state = AppState::default();
        assert_eq!(
            diagnose_speichern_von(&state, beispiel_diagnose()).unwrap_err(),
            crate::NO_VAULT
        );
        assert_eq!(
            diagnose_freitext_setzen_von(&state, Id::new(), "kurz").unwrap_err(),
            crate::NO_VAULT
        );
        assert_eq!(
            regel_uebernehmen_von(&state, Id::new()).unwrap_err(),
            crate::NO_VAULT
        );
        assert_eq!(
            abschluss_speichern_von(&state, beispiel_abschluss()).unwrap_err(),
            crate::NO_VAULT
        );
    }

    #[test]
    fn didaktik_roundtrip_and_error_paths() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        // Unknown diagnosis ID fails for both freitext update and rule adoption.
        assert!(diagnose_freitext_setzen_von(&state, Id::new(), "Hinweis").is_err());
        assert!(regel_uebernehmen_von(&state, Id::new()).is_err());

        // Empty message ID is rejected.
        let mut leer = beispiel_diagnose();
        leer.nachricht_id = "   ".into();
        assert!(diagnose_speichern_von(&state, leer).is_err());

        // Save -> update freitext -> adopt rule.
        let gespeichert = diagnose_speichern_von(&state, beispiel_diagnose()).unwrap();
        let aktualisiert =
            diagnose_freitext_setzen_von(&state, gespeichert.id, "Bitte Zwischenschritt zeigen")
                .unwrap();
        assert_eq!(
            aktualisiert.freitext.as_deref(),
            Some("Bitte Zwischenschritt zeigen")
        );
        let uebernommen = regel_uebernehmen_von(&state, gespeichert.id).unwrap();
        assert!(uebernommen.als_regel_uebernommen);

        // Save closing check and verify duration clamping to 60s.
        let mut lang = beispiel_abschluss();
        lang.dauer_sek = 120;
        let abschluss = abschluss_speichern_von(&state, lang).unwrap();
        assert_eq!(abschluss.passung, Some(TempoPassung::GenauRichtig));
        assert_eq!(abschluss.dauer_sek, 60);
    }
}
