//! "Meine Feedbacks" in the settings: the learner's feedback files with status and answer
//! of the lead (`docs/format/feedback.md`). Read only; the rules live in `lern_core`.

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

pub fn feedback_bilder_sync_an_von(state: &AppState) -> Result<bool, String> {
    let vault = aktueller_vault(state)?;
    Ok(feedback::bilder_sync_an(&vault))
}

pub fn feedback_bilder_sync_setzen_von(state: &AppState, an: bool) -> Result<bool, String> {
    let vault = aktueller_vault(state)?;
    feedback::bilder_sync_setzen(&vault, an)
        .map_err(|e| format!("Die Einstellung konnte nicht gespeichert werden: {e}"))?;
    Ok(feedback::bilder_sync_an(&vault))
}

/// Opt-in switch (default off): sync compressed feedback screenshots in the private vault repo.
#[tauri::command]
pub async fn feedback_bilder_sync_an(state: State<'_, AppState>) -> Result<bool, String> {
    feedback_bilder_sync_an_von(&state)
}

#[tauri::command]
pub async fn feedback_bilder_sync_setzen(
    state: State<'_, AppState>,
    an: bool,
) -> Result<bool, String> {
    feedback_bilder_sync_setzen_von(&state, an)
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

    #[test]
    fn feedback_bilder_sync_defaults_to_off_and_updates_gitignore() {
        let tmp = tempfile::tempdir().unwrap();
        let _vault = Vault::init(tmp.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();

        assert!(!feedback_bilder_sync_an_von(&state).unwrap());
        assert!(feedback_bilder_sync_setzen_von(&state, true).unwrap());
        assert!(feedback_bilder_sync_an_von(&state).unwrap());
        let gi = std::fs::read_to_string(tmp.path().join(".gitignore")).unwrap();
        assert!(gi.contains(feedback::BILDER_ROH_IGNORE));
        assert!(!gi.lines().any(|l| l.trim() == feedback::BILDER_IGNORE));

        assert!(!feedback_bilder_sync_setzen_von(&state, false).unwrap());
        assert!(!feedback_bilder_sync_an_von(&state).unwrap());
        let gi_aus = std::fs::read_to_string(tmp.path().join(".gitignore")).unwrap();
        assert!(gi_aus.lines().any(|l| l.trim() == feedback::BILDER_IGNORE));
    }
}
