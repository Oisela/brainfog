//! KW6: the tiles the tutor ordered (`kachel_auftrag`) are built here, one after another per
//! whiteboard, by a second call of the role „bauen“. The tutor is not held: he answers in words
//! at once, a new question of the learner does not touch a build, and a build that fails or is cut
//! off leaves a line in the app log and one sentence for the tutor to say. The rules (queue, one
//! at a time, what counts as built) are in `lern_core::bretter::bau` and `lern_ki_http::arbeite_ab`.

use std::collections::HashMap;
use std::sync::Mutex;

use chrono::Local;
use lern_core::bretter::bau::{self, Bau};
use lern_core::Vault;
use lern_ki_http::{arbeite_ab, Ausgang};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::watch;

use crate::brett::VERLAUF_EREIGNIS;
use crate::{aktueller_vault, AppState};

/// Tells the window a build failed; it lets the tutor say it (`bau.platz.tsx`).
pub const BAU_FEHLER: &str = "bau-fehler";

#[derive(Debug, Clone, Serialize)]
pub struct BauFehler {
    pub brett: String,
    /// What the tutor is to say, one sentence (`bau::fehlersatz`) with the reason.
    pub satz: String,
}

/// The boards a loop of builds runs on, each with the way to cut it off.
#[derive(Default)]
pub struct BauState {
    laeuft: Mutex<HashMap<String, watch::Sender<()>>>,
}

/// Starts the builds of `brett` if orders wait and no loop runs on it. Safe to call after every
/// turn of the tutor: with nothing open or a loop running it does nothing.
pub fn anstossen(app: &AppHandle, vault: &Vault, brett: &str) {
    let now = Local::now().fixed_offset();
    if !bau::naechster(vault, brett, now).is_ok_and(|b| b.is_some()) {
        return;
    }
    let state = app.state::<BauState>();
    let (tx, rx) = watch::channel(());
    {
        let mut l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
        if l.contains_key(brett) {
            return;
        }
        l.insert(brett.to_string(), tx);
    }
    let (app, vault, brett) = (app.clone(), vault.clone(), brett.to_string());
    tauri::async_runtime::spawn(async move {
        let mut rx = rx;
        loop {
            lauf(&app, &vault, &brett, &mut rx).await;
            let state = app.state::<BauState>();
            let mut l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
            // An order that came in while the loop ended starts another round, not a lost one.
            let neu = bau::naechster(&vault, &brett, Local::now().fixed_offset())
                .is_ok_and(|b| b.is_some());
            if !neu {
                l.remove(&brett);
                break;
            }
        }
    });
}

async fn lauf(app: &AppHandle, vault: &Vault, brett: &str, rx: &mut watch::Receiver<()>) {
    let mut zeilen = Vec::new();
    let mut hoere = |z: &str| zeilen.push(z.to_string());
    let mut geaendert = || {
        let _ = app.emit(VERLAUF_EREIGNIS, ());
    };
    let ergebnis = arbeite_ab(
        vault,
        brett,
        rx,
        |_b: Bau, text: String| {
            let (app, vault) = (app.clone(), vault.clone());
            let brett = brett.to_string();
            // The cut-off of the loop drops this future (`select!`): its own receiver stays quiet.
            async move {
                let (_tx, mut still) = watch::channel(());
                crate::tutor_frei::runde_bauen(&app, vault, &brett, text, &mut still).await
            }
        },
        &mut hoere,
        &mut geaendert,
    )
    .await;
    for z in &zeilen {
        lern_core::applog::schreibe(vault, "Kachel bauen", z);
    }
    for (b, ausgang) in ergebnis {
        if let Ausgang::Fehler(grund) = ausgang {
            let satz = format!("{} (Grund: {grund})", bau::fehlersatz(&b));
            let _ = app.emit(
                BAU_FEHLER,
                BauFehler {
                    brett: brett.to_string(),
                    satz,
                },
            );
        }
    }
    let _ = app.emit(VERLAUF_EREIGNIS, ());
}

/// „Abbrechen“ at a placeholder: the build that runs and the ones that wait end, their
/// placeholders go. Where a build runs on the subscription its `claude` ends too.
#[tauri::command]
pub fn bau_abbrechen(
    app: AppHandle,
    state: State<'_, BauState>,
    brett: String,
) -> Result<(), String> {
    let l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(tx) = l.get(&brett) {
        tx.send_replace(());
    }
    #[cfg(feature = "abo-motor")]
    app.state::<crate::tutor::TutorState>().bau_abo.abbrechen();
    #[cfg(not(feature = "abo-motor"))]
    let _ = app;
    Ok(())
}

/// The orders of a board that are not finished: the placeholders.
#[tauri::command]
pub fn bau_offen(state: State<'_, AppState>, brett: String) -> Result<Vec<Bau>, String> {
    bau::offene(
        &aktueller_vault(&state)?,
        &brett,
        Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}
