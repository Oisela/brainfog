//! Async Tauri commands for 2-way feedback threads, crash-safe offline reply queue,
//! redacted auto-context, and anti-nag badge summary (#2745, FB-DEV-1).
//! All rules live in `lern_core::feedback_thread`; blocking vault IO runs in `spawn_blocking`.

use lern_core::feedback_thread::{
    self, AutoKontext, AutoKontextEingabe, FeedbackBadgeStand, FeedbackThread,
    NutzerAntwortEingabe, QueueEintrag, QueueFlushErgebnis, ThreadAntwortErgebnis,
};
use tauri::{AppHandle, State};

use crate::{aktueller_vault, AppState};

#[tauri::command]
pub async fn feedback_threads_laden(
    state: State<'_, AppState>,
) -> Result<Vec<FeedbackThread>, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::lade_alle_threads(&vault)
            .map_err(|e| format!("Feedback-Threads konnten nicht geladen werden: {e}"))
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_thread_laden(
    state: State<'_, AppState>,
    feedback_id: String,
) -> Result<FeedbackThread, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::lade_thread(&vault, &feedback_id)
            .map_err(|e| format!("Feedback-Thread konnte nicht geladen werden: {e}"))
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_thread_screenshot(
    state: State<'_, AppState>,
    feedback_id: String,
) -> Result<Option<String>, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(pfad) = feedback_thread::screenshot_pfad_fuer_thread(&vault, &feedback_id)
            .map_err(|e| format!("Feedback-Screenshot konnte nicht geladen werden: {e}"))?
        else {
            return Ok(None);
        };
        crate::bild_als_data_url(&pfad).map(Some)
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_badge_stand(
    state: State<'_, AppState>,
) -> Result<FeedbackBadgeStand, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::badge_stand(&vault)
            .map_err(|e| format!("Feedback-Badge konnte nicht berechnet werden: {e}"))
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_thread_antworten(
    app: AppHandle,
    state: State<'_, AppState>,
    eingabe: NutzerAntwortEingabe,
    nur_warteschlange: Option<bool>,
) -> Result<ThreadAntwortErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let app_version = app.package_info().version.to_string();
    let nur_queue = nur_warteschlange.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::antwort_absenden(&vault, eingabe, &app_version, nur_queue)
            .map_err(|e| format!("Feedback-Antwort konnte nicht gespeichert werden: {e}"))
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_queue_flushen(
    state: State<'_, AppState>,
) -> Result<QueueFlushErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::queue_flushen(&vault)
            .map_err(|e| format!("Offline-Warteschlange konnte nicht synchronisiert werden: {e}"))
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_queue_stand(state: State<'_, AppState>) -> Result<Vec<QueueEintrag>, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::queue_lesen(&vault)
            .map_err(|e| format!("Offline-Warteschlange konnte nicht gelesen werden: {e}"))
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))?
}

#[tauri::command]
pub async fn feedback_auto_kontext_bauen(
    app: AppHandle,
    state: State<'_, AppState>,
    eingabe: AutoKontextEingabe,
) -> Result<AutoKontext, String> {
    let vault_root = aktueller_vault(&state).ok().map(|v| v.root().to_path_buf());
    let app_version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        feedback_thread::baue_auto_kontext(&eingabe, &app_version, vault_root.as_deref())
    })
    .await
    .map_err(|e| format!("Hintergrundaufgabe abgebrochen: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::feedback::{self, Feedback, Kontext};
    use lern_core::feedback_thread::NutzerAktion;
    use lern_core::Vault;

    #[test]
    fn tauri_layer_roundtrip_queue_und_badge() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();

        let fb = Feedback {
            text: "Thread-Test".into(),
            kontext: Kontext {
                ansicht: "lernen".into(),
                app_version: "0.8.61".into(),
                ..Kontext::default()
            },
            ..Feedback::default()
        };
        feedback::speichere(&vault, &fb).unwrap();
        let id = feedback::feedback_liste(&vault).unwrap()[0].id.clone();

        let rf = feedback_thread::fuege_rueckfrage_hinzu(
            &vault,
            &id,
            "Passt der Abstand?",
            vec!["Ja".into(), "Größer".into()],
        )
        .unwrap();

        let v = aktueller_vault(&state).unwrap();
        let badge = feedback_thread::badge_stand(&v).unwrap();
        assert_eq!(badge.gesamt, 1);
        assert!(badge.hat_hinweis);

        let eingabe = NutzerAntwortEingabe {
            feedback_id: id.clone(),
            antwort_id: Some("tauri-antw-1".into()),
            antwort_auf: Some(rf.id),
            aktion: NutzerAktion::SoBauen,
            ausgewaehlte_option: Some("Ja".into()),
            freitext: None,
            auto_kontext: Some(AutoKontextEingabe {
                ansicht: "lernen".into(),
                fenster: Some("1280x720".into()),
                inspektor_traces: vec!["token=abc12345 /home/alice/vault".into()],
            }),
        };
        let erg = feedback_thread::antwort_absenden(&v, eingabe, "0.8.61", true).unwrap();
        assert!(erg.in_warteschlange);
        assert_eq!(feedback_thread::queue_lesen(&v).unwrap().len(), 1);

        let flush = feedback_thread::queue_flushen(&v).unwrap();
        assert_eq!(flush.synchronisiert, 1);
        assert_eq!(flush.verbleibend, 0);

        let badge_nachher = feedback_thread::badge_stand(&v).unwrap();
        assert_eq!(badge_nachher.gesamt, 0);
        assert!(!badge_nachher.hat_hinweis);

        let alle = feedback_thread::lade_alle_threads(&v).unwrap();
        assert_eq!(alle.len(), 1);
        let thread = feedback_thread::lade_thread(&v, &id).unwrap();
        let trace = &thread.eintraege[1]
            .auto_kontext
            .as_ref()
            .unwrap()
            .inspektor_traces[0];
        assert!(!trace.contains("abc12345"));
        assert!(!trace.contains("alice"));
    }

    #[test]
    fn auto_kontext_bauen_funktioniert_auch_ohne_vault() {
        let state = AppState::default();
        let vault_root = aktueller_vault(&state).ok().map(|v| v.root().to_path_buf());
        let ctx = feedback_thread::baue_auto_kontext(
            &AutoKontextEingabe {
                ansicht: "start".into(),
                fenster: Some("1024x768".into()),
                inspektor_traces: vec!["Bearer sk-1234567890abcdef".into()],
            },
            "0.8.61",
            vault_root.as_deref(),
        );
        assert!(ctx.redaktiert);
        assert!(!ctx.inspektor_traces[0].contains("sk-1234567890abcdef"));
    }
}
