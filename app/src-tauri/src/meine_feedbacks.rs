//! "Meine Feedbacks" in the settings: the learner's feedback files with status and answer
//! of the lead (`docs/format/feedback.md`), and Bau › Features, whose comments are feedback too
//! (`docs/format/features.md`). Read only; the rules live in `lern_core`.

use lern_core::features::{self, Features};
use lern_core::feedback::{self, FeedbackEintrag};
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn feedback_liste_von(state: &AppState) -> Result<Vec<FeedbackEintrag>, String> {
    let vault = aktueller_vault(state)?;
    feedback::feedback_liste(&vault)
        .map_err(|e| format!("Die Feedbacks konnten nicht gelesen werden: {e}"))
}

// async: reads every file in `eingang/feedback/`.
#[tauri::command]
pub async fn feedback_liste(state: State<'_, AppState>) -> Result<Vec<FeedbackEintrag>, String> {
    feedback_liste_von(&state)
}

pub fn features_liste_von(state: &AppState) -> Result<Features, String> {
    let vault = aktueller_vault(state)?;
    features::lies(&vault).map_err(|e| format!("Die Features konnten nicht gelesen werden: {e}"))
}

// async: reads `features.json` at the vault root.
#[tauri::command]
pub async fn features_liste(state: State<'_, AppState>) -> Result<Features, String> {
    features_liste_von(&state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::feedback::{Feedback, FeedbackStatus, Kontext};
    use lern_core::Vault;

    #[test]
    fn without_a_vault_it_says_so() {
        let state = AppState::default();
        assert!(feedback_liste_von(&state)
            .unwrap_err()
            .contains("kein Vault"));
    }

    #[test]
    fn features_of_the_open_vault_and_without_a_vault() {
        assert!(features_liste_von(&AppState::default())
            .unwrap_err()
            .contains("kein Vault"));
        let tmp = tempfile::tempdir().unwrap();
        Vault::init(tmp.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();
        assert!(!features_liste_von(&state).unwrap().vorhanden);
    }

    #[test]
    fn lists_the_feedback_of_the_open_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();
        assert!(feedback_liste_von(&state).unwrap().is_empty());
        let fb = Feedback {
            text: "Schrift zu klein".into(),
            kontext: Kontext {
                ansicht: "heute".into(),
                app_version: "0.1.0".into(),
                ..Kontext::default()
            },
            ..Feedback::default()
        };
        feedback::speichere(&vault, &fb).unwrap();
        let liste = feedback_liste_von(&state).unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(liste[0].titel, "Schrift zu klein");
        assert_eq!(liste[0].status, FeedbackStatus::Neu);
    }
}
