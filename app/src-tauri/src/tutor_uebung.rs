//! The exercise as Tauri commands (0.7, K6): prepare from the sheet, Go, and at a part „Weiter“
//! (the next line), „Hilfe“, „ich brauche doch die Theorie“ and a tapped line. The window offers
//! the sheet through `tutor_lektion_start`, the dots come from `tutor_lektion_stand`.
//! The rules are in `lern_core::bretter::uebung`; a turn of the tutor is the free tutor's own
//! (`frage_runde`, not typed: an order's words force no kind), with the order the core wrote.
//! Nothing here keeps state.

use chrono::Local;
use lern_core::bretter::plan::{Begonnen, LektionPlan};
use lern_core::bretter::uebung::{self, UebungWunsch};
use lern_core::bretter::vorbereitung::Was;
use lern_core::gefuehrt::FreiChat;
use lern_core::Vault;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::{Emitter, State};

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{
    frage_runde, verlasse, whiteboard_oeffnen, FreiErgebnis, FreiKontext, Zweck,
};
use crate::tutor_lektion::{
    bis_frist, lauf_tutor, nimm_vorbereitung_mit, uebernimm_chat, vorbereitungs_chat, Lauf,
    LektionVorbereitet, VORBEREITEN_FRIST,
};
use crate::{aktueller_vault, AppState};

/// „Los“: the core reads the sheet, the tutor prepares tasks and parts in a new, empty chat (his
/// answer streams to `kanal`), the core reads the plan out of it. Then „Bereit“.
#[tauri::command]
pub async fn tutor_uebung_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    wunsch: UebungWunsch,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    vorbereitung: Option<String>,
    modell: Option<crate::verbindungen::LektionModell>,
) -> Result<LektionVorbereitet, String> {
    // T6n: his pick for this exercise goes down to the run, as the lesson's (MW1).
    kontext.modell = modell;
    let _laeuft = crate::tutor_lektion::Vorbereitung::beginnt();
    let vault = aktueller_vault(&state)?;
    // VH2: a chat of its own, so it runs beside other preparations.
    let tutor = lauf_tutor(vorbereitung.as_deref());
    // VH1: logged like a lesson's, so the list and the way back come from the core.
    let lauf = Lauf::beginnt(&vault, vorbereitung, Was::Uebung, &wunsch)?;
    let r = uebung_vorbereiten(app, state, tutor, &vault, wunsch, kontext, kanal, &lauf).await;
    lauf.ende(&vault, &r);
    r
}

/// L13 (#1136) / #1807: turn the empty-response placeholder into `""` so `uebung::plan_fuer`
/// reports a missing plan instead of trying to parse the placeholder text.
fn plan_text(antwort: &str) -> &str {
    if antwort == lern_ki_http::FREI_OHNE_ANTWORT {
        ""
    } else {
        antwort
    }
}

#[allow(clippy::too_many_arguments)]
async fn uebung_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: Arc<TutorState>,
    vault: &Vault,
    wunsch: UebungWunsch,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    lauf: &Lauf,
) -> Result<LektionVorbereitet, String> {
    let _ = kanal.send(TutorStueck {
        aktion: Some("Blatt lesen".into()),
        ..TutorStueck::default()
    });
    let v = uebung::vorbereiten(vault, &wunsch).map_err(|e| e.to_string())?;
    for g in &v.gelesen {
        lauf.gelesen(vault, g);
        let _ = kanal.send(TutorStueck {
            gelesen: Some(g.clone()),
            ..TutorStueck::default()
        });
    }
    lauf.planen(vault, v.plan.as_deref());
    // Preparing draws nothing: no board in sight for this turn.
    kontext.brett = None;
    // UE3: when „Erst Theorie“ is chosen, the tutor builds theory explanation tiles (`erklaer_bauen`)
    // that the app must probe live during preparation, just like a lesson (H5).
    let _wache = if v.plan.is_some() {
        let ordner = vault.path(lern_core::bretter::protokoll::ORDNER);
        let handle = app.clone();
        std::fs::create_dir_all(&ordner).ok().and_then(|()| {
            lern_core::sync::AenderungsWache::start(&ordner, move || {
                let _ = handle.emit(crate::brett::VERLAUF_EREIGNIS, ());
            })
            .ok()
        })
    } else {
        None
    };
    let runde = frage_runde(
        app,
        state,
        &tutor,
        v.auftrag,
        kontext,
        kanal,
        false,
        Zweck::Vorbereiten,
    );
    let antwort = bis_frist(VORBEREITEN_FRIST, runde, || tutor.frei_abbrechen()).await?;
    let plan =
        uebung::plan_fuer(vault, &wunsch, plan_text(&antwort.text)).map_err(|e| e.to_string())?;
    Ok(LektionVorbereitet {
        plan,
        gelesen: v.gelesen,
        antwort,
        chat: vorbereitungs_chat(&tutor),
        abschnitte: v.plan,
    })
}

/// „Go“: always a new whiteboard with the plan, opened, its chat the one of the preparation, so
/// the sheet read there (data, hints) reaches the exercise. The first `tutor_uebung_weiter`
/// starts the first part.
#[tauri::command]
pub async fn tutor_uebung_go(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    wunsch: UebungWunsch,
    plan: LektionPlan,
    chat: Option<String>,
    vorbereitung: Option<String>,
) -> Result<Begonnen, String> {
    let vault = aktueller_vault(&state)?;
    let seit = Local::now().fixed_offset();
    let b = uebung::beginne(&vault, &wunsch, &plan, seit).map_err(|e| e.to_string())?;
    uebernimm_chat(&tutor, &vault, vorbereitung.as_deref(), chat.as_deref())?;
    if !nimm_vorbereitung_mit(&tutor, &vault, &b.kopf.id, chat.as_deref(), seit)? {
        whiteboard_oeffnen(state, tutor, b.kopf.id.clone()).await?;
    }
    crate::tutor_lektion::lauf_weg(&vault, vorbereitung.as_deref());
    Ok(b)
}

/// UE3: starts the prepared theory section (`wb_abschnitt`) of the current task when „Erst
/// Theorie“ was chosen, laying the prepared `tafel` left of the task's solution sheet.
#[tauri::command]
pub fn tutor_uebung_theorie_abschnitt(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<usize>, String> {
    let vault = aktueller_vault(&state)?;
    uebung::vorbereitete_theorie(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// „Weiter“ = „das habe ich gerechnet“: the next line, or the next part once one is solved.
#[tauri::command]
pub async fn tutor_uebung_weiter(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag =
        uebung::weiter(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Hilfe“: a hint the first time, what to put in the second. Before his start (0.8 K2) it is
/// „Weiß nicht“ / „Noch nicht“: the next stage of the help ladder.
#[tauri::command]
pub async fn tutor_uebung_hilfe(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag =
        uebung::hilfe(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// A stage of help he picks from the menu at „Hilfe“ (0.8.21, A2a, test point 12): 1 the
/// script, 2 the theory of the whole task, 3 a leading question, 4 the first step. The core
/// refuses it once his start stands.
#[tauri::command]
pub async fn tutor_uebung_hilfe_waehlen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    stufe: u64,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag = uebung::hilfe_waehlen(&vault, &brett, stufe, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Zeitdruck“ (0.8.21, A2a, test point 16): the whole solution of the task at once, without a
/// question; the core counts it `gezeigt` and goes on at the next task.
#[tauri::command]
pub async fn tutor_uebung_zeitdruck(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag = uebung::zeitdruck(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Ich erkläre den Schritt selbst“ (0.8.21, A2b, test point 14): the tutor listens to him explain the part just
/// done, asks after and corrects at the end; he logs the verdict with `uebung_erklaeren`.
#[tauri::command]
pub async fn tutor_uebung_erklaeren(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag = uebung::erklaeren_auftrag(&vault, &brett).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Überspringen“ at „Ich erkläre den Schritt selbst“ (test point 15): counted, no turn of the tutor, no word.
#[tauri::command]
pub fn tutor_uebung_erklaeren_ueberspringen(
    state: State<'_, AppState>,
    brett: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    uebung::erklaeren(
        &vault,
        &brett,
        "uebersprungen",
        &[],
        Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

/// „Ich brauche doch die Theorie“: theory, then back to the same part.
#[tauri::command]
pub async fn tutor_uebung_theorie(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag =
        uebung::theorie(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// 0.8 K2: „Ansatz sagen“, his start in one sentence (dictated or typed). The tutor judges it
/// and calls `ansatz_bewerten`; „Weiß nicht“ and „Noch nicht“ are `tutor_uebung_hilfe`.
#[tauri::command]
pub async fn tutor_uebung_ansatz(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    satz: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag = uebung::ansatz_sagen(&vault, &brett, &satz).map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// 0.8 K2: „Überspringen“ at „Wie fängst du an?“: counted, and the first line comes as in 0.7.
#[tauri::command]
pub async fn tutor_uebung_ueberspringen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag = uebung::ansatz_ueberspringen(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// A line of the solution tapped (`zeile` from 0 in the `rechnung` `kachel`): smaller steps.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tutor_uebung_zeile(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    kachel: String,
    zeile: usize,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let auftrag = uebung::angetippt(&vault, &brett, &kachel, zeile, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „ich rechne selbst“ / „nur zeigen“ at the solution tile, during the exercise (K6b): the next
/// order follows it. No turn of the tutor: the switch only changes what the next one asks.
#[tauri::command]
pub fn tutor_uebung_selbst(
    state: State<'_, AppState>,
    brett: String,
    selbst: bool,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    uebung::selbst_setzen(&vault, &brett, selbst, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// „Von vorn“ (UE7): the exercise starts again at its first part. The core writes the plan once
/// more under a new ID (the old run stays in the log); the tutor's talk of this board is left
/// as it is in the log and a new, empty one takes its place. The app clears the board (WB1).
/// No turn of the tutor: the first „Weiter“ begins the first part again.
#[tauri::command]
pub async fn tutor_uebung_von_vorn(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let plan =
        uebung::von_vorn(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())?;
    verlasse(&tutor, &vault)?;
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = FreiChat::leer_zum_brett(&brett);
    Ok(plan)
}

/// The exercise the tutor started in the chat (0.7, A8), for the window: the last
/// `wb_uebung_start` with no exercise begun after it. The app hears of it through the event of
/// the log (`brett::VERLAUF_EREIGNIS`), as of the lesson's (`tutor_lektion_im_chat`).
#[tauri::command]
pub fn tutor_uebung_im_chat(
    state: State<'_, AppState>,
) -> Result<Option<uebung::UebungImChat>, String> {
    let vault = aktueller_vault(&state)?;
    uebung::uebung_im_chat(&vault).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::{dateien, Vault};

    /// Review #593, second round, finding 1: an order of the exercise forces no kind, even when
    /// its words (the part's title) would name one. Same seam as the lesson's (#566).
    #[test]
    fn an_order_of_the_exercise_forces_no_kind() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("Blatt 5.pdf"), "%PDF").unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, vid).unwrap();
        let blatt = dateien::dateien(&v, vid).unwrap()[0].kennung.to_string();
        let wunsch: UebungWunsch = serde_json::from_value(serde_json::json!({
            "blatt": blatt, "theorie_zuerst": false, "selbst": true}))
        .unwrap();
        let plan = uebung::plan_aus("Titel: Blatt 5\n1. Aufgabe 1: Berechne ΔS").unwrap();
        let jetzt = Local::now().fixed_offset();
        let b = uebung::beginne(&v, &wunsch, &plan, jetzt).unwrap();
        uebung::weiter(&v, &b.kopf.id, jetzt).unwrap();
        // Past „Wie fängst du an?“ (0.8 K2), theory is the short lesson (UE5): a kind, unforced.
        uebung::ansatz_ueberspringen(&v, &b.kopf.id, jetzt).unwrap();
        let auftrag = uebung::theorie(&v, &b.kopf.id, jetzt).unwrap();
        assert!(
            lern_core::bretter::arten::aus_auftrag(&auftrag).is_some(),
            "{auftrag}"
        );
        assert_eq!(crate::tutor_frei::getippt(&auftrag, false), "");
    }

    #[test]
    fn empty_tutor_placeholder_turns_into_empty_plan_text() {
        assert_eq!(plan_text(lern_ki_http::FREI_OHNE_ANTWORT), "");
        assert_eq!(
            plan_text("Titel: Blatt 5\n1. Aufgabe 1"),
            "Titel: Blatt 5\n1. Aufgabe 1"
        );
    }
}
