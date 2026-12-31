//! KW6: the tiles the tutor ordered (`kachel_auftrag`) are built here, one after another per
//! whiteboard, by a second call of the role „bauen“. The tutor is not held: he answers in words
//! at once, a new question of the learner does not touch a build, and a build that fails or is cut
//! off leaves a line in the app log and one sentence for the tutor to say. The rules (queue, one
//! at a time, what counts as built) are in `lern_core::bretter::bau` and `lern_ki_http::arbeite_ab`.

use std::collections::HashMap;
use std::future::Future;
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

struct BauLauf {
    stopp: watch::Sender<()>,
    #[cfg(feature = "abo-motor")]
    abo: std::sync::Arc<crate::abo_motor::AboState>,
}

/// The boards a loop of builds runs on, each with its own way to cut it off.
#[derive(Default)]
pub struct BauState {
    laeuft: Mutex<HashMap<String, BauLauf>>,
}

impl BauState {
    /// Stops all running tile builds (e.g. on vault switch, restore, or exit).
    pub fn alle_abbrechen(&self) {
        #[cfg(feature = "abo-motor")]
        let abos: Vec<_> = {
            let l = self.laeuft.lock().unwrap_or_else(|e| e.into_inner());
            l.values()
                .map(|eintrag| {
                    eintrag.stopp.send_replace(());
                    std::sync::Arc::clone(&eintrag.abo)
                })
                .collect()
        };
        #[cfg(feature = "abo-motor")]
        if !abos.is_empty() {
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                handle.spawn_blocking(move || {
                    for abo in abos {
                        abo.abbrechen();
                    }
                });
            } else {
                for abo in abos {
                    abo.abbrechen();
                }
            }
        }
        #[cfg(not(feature = "abo-motor"))]
        {
            let l = self.laeuft.lock().unwrap_or_else(|e| e.into_inner());
            for eintrag in l.values() {
                eintrag.stopp.send_replace(());
            }
        }
    }
}

/// Starts the builds of `brett` if orders wait and no loop runs on it. Safe to call after every
/// turn of the tutor: with nothing open or a loop running it does nothing.
pub fn anstossen(app: &AppHandle, vault: &Vault, brett: &str) {
    let now = Local::now().fixed_offset();
    let Some(erster) = bau::naechster(vault, brett, now).ok().flatten() else {
        return;
    };
    let state = app.state::<BauState>();
    let (tx, rx) = watch::channel(());
    #[cfg(feature = "abo-motor")]
    let abo = std::sync::Arc::new(crate::abo_motor::AboState::default());
    {
        let mut l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
        if l.contains_key(brett) {
            return;
        }
        l.insert(
            brett.to_string(),
            BauLauf {
                stopp: tx,
                #[cfg(feature = "abo-motor")]
                abo: std::sync::Arc::clone(&abo),
            },
        );
    }
    let (app, vault, brett) = (app.clone(), vault.clone(), brett.to_string());
    let erster_id = erster.id;
    tauri::async_runtime::spawn(async move {
        let state = app.state::<BauState>();
        schleife(
            &state,
            &brett,
            Some(erster_id),
            || {
                let (app, vault, brett, mut rx) =
                    (app.clone(), vault.clone(), brett.clone(), rx.clone());
                #[cfg(feature = "abo-motor")]
                let abo = std::sync::Arc::clone(&abo);
                async move {
                    lauf(
                        &app,
                        &vault,
                        &brett,
                        &mut rx,
                        #[cfg(feature = "abo-motor")]
                        abo,
                    )
                    .await
                }
            },
            || {
                bau::naechster(&vault, &brett, Local::now().fixed_offset())
                    .ok()
                    .flatten()
                    .map(|b| b.id)
            },
        )
        .await;
    });
}

async fn schleife<F, Fut, N>(
    state: &BauState,
    brett: &str,
    mut vor_id: Option<String>,
    mut runde: F,
    mut naechster: N,
) where
    F: FnMut() -> Fut,
    Fut: Future<Output = Option<String>>,
    N: FnMut() -> Option<String>,
{
    loop {
        let letzte_id = runde().await;
        let mut l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
        let neu = naechster();
        // An order that came in while the loop ended starts another round; an order that stayed
        // open (e.g. write failure on `bau::gescheitert` or lock held elsewhere) ends the loop.
        let weiter = neu
            .as_deref()
            .is_some_and(|id| vor_id.as_deref() != Some(id) && letzte_id.as_deref() != Some(id));
        if !weiter {
            l.remove(brett);
            break;
        }
        vor_id = neu;
    }
}

async fn lauf(
    app: &AppHandle,
    vault: &Vault,
    brett: &str,
    rx: &mut watch::Receiver<()>,
    #[cfg(feature = "abo-motor")] abo: std::sync::Arc<crate::abo_motor::AboState>,
) -> Option<String> {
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
            #[cfg(feature = "abo-motor")]
            let abo = std::sync::Arc::clone(&abo);
            // The cut-off of the loop drops this future (`select!`): its own receiver stays quiet.
            async move {
                let (_tx, mut still) = watch::channel(());
                crate::tutor_frei::runde_bauen(
                    &app,
                    vault,
                    &brett,
                    text,
                    &mut still,
                    #[cfg(feature = "abo-motor")]
                    abo,
                )
                .await
            }
        },
        &mut hoere,
        &mut geaendert,
    )
    .await;
    let letzte_id = ergebnis.last().map(|(b, _)| b.id.clone());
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
    letzte_id
}

/// „Abbrechen“ at a placeholder: the build that runs and the ones that wait end, their
/// placeholders go. Where a build runs on the subscription its `claude` ends too.
#[tauri::command]
pub async fn bau_abbrechen(state: State<'_, BauState>, brett: String) -> Result<(), String> {
    #[cfg(feature = "abo-motor")]
    let abo = {
        let l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
        l.get(&brett).map(|eintrag| {
            eintrag.stopp.send_replace(());
            std::sync::Arc::clone(&eintrag.abo)
        })
    };
    #[cfg(feature = "abo-motor")]
    if let Some(abo) = abo {
        tauri::async_runtime::spawn_blocking(move || abo.abbrechen())
            .await
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(feature = "abo-motor"))]
    {
        let l = state.laeuft.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(eintrag) = l.get(&brett) {
            eintrag.stopp.send_replace(());
        }
    }
    Ok(())
}

/// The orders of a board that are not finished: the placeholders.
#[tauri::command]
pub async fn bau_offen(state: State<'_, AppState>, brett: String) -> Result<Vec<Bau>, String> {
    bau::offene(
        &aktueller_vault(&state)?,
        &brett,
        Local::now().fixed_offset(),
    )
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abbruch_eines_bretts_laesst_andere_bretter_unberuehrt() {
        let state = BauState::default();
        let (tx_a, rx_a) = watch::channel(());
        let (tx_b, rx_b) = watch::channel(());
        {
            let mut l = state.laeuft.lock().unwrap();
            l.insert(
                "brett-a".into(),
                BauLauf {
                    stopp: tx_a,
                    #[cfg(feature = "abo-motor")]
                    abo: Default::default(),
                },
            );
            l.insert(
                "brett-b".into(),
                BauLauf {
                    stopp: tx_b,
                    #[cfg(feature = "abo-motor")]
                    abo: Default::default(),
                },
            );
        }
        {
            let l = state.laeuft.lock().unwrap();
            l.get("brett-a").unwrap().stopp.send_replace(());
        }
        assert!(rx_a.has_changed().unwrap());
        assert!(!rx_b.has_changed().unwrap());
        state.alle_abbrechen();
        assert!(rx_b.has_changed().unwrap());
    }

    fn eintrag_einfuegen(state: &BauState, brett: &str) {
        let (tx, _rx) = watch::channel(());
        state.laeuft.lock().unwrap().insert(
            brett.into(),
            BauLauf {
                stopp: tx,
                #[cfg(feature = "abo-motor")]
                abo: Default::default(),
            },
        );
    }

    #[tokio::test]
    async fn schleife_bricht_bei_unveraendert_offenem_auftrag_ab() {
        let state = BauState::default();
        eintrag_einfuegen(&state, "brett-a");
        eintrag_einfuegen(&state, "brett-b");
        let mut runden = 0usize;

        schleife(
            &state,
            "brett-a",
            Some("auftrag-1".into()),
            || {
                runden += 1;
                async { Some("auftrag-1".to_string()) }
            },
            || Some("auftrag-1".to_string()),
        )
        .await;

        assert_eq!(runden, 1);
        let l = state.laeuft.lock().unwrap();
        assert!(!l.contains_key("brett-a"));
        assert!(l.contains_key("brett-b"));
    }

    #[tokio::test]
    async fn schleife_bricht_ab_wenn_zweiter_auftrag_offen_bleibt() {
        let state = BauState::default();
        eintrag_einfuegen(&state, "brett-a");
        let mut runden = 0usize;

        schleife(
            &state,
            "brett-a",
            Some("auftrag-1".into()),
            || {
                runden += 1;
                async { Some("auftrag-2".to_string()) }
            },
            || Some("auftrag-2".to_string()),
        )
        .await;

        assert_eq!(runden, 1);
        assert!(!state.laeuft.lock().unwrap().contains_key("brett-a"));
    }

    #[tokio::test]
    async fn schleife_bricht_ohne_fortschritt_bei_leerem_lauf_ab() {
        let state = BauState::default();
        eintrag_einfuegen(&state, "brett-a");
        let mut runden = 0usize;

        schleife(
            &state,
            "brett-a",
            Some("auftrag-1".into()),
            || {
                runden += 1;
                async { None }
            },
            || Some("auftrag-1".to_string()),
        )
        .await;

        assert_eq!(runden, 1);
        assert!(!state.laeuft.lock().unwrap().contains_key("brett-a"));
    }

    #[tokio::test]
    async fn schleife_arbeitet_folgeauftraege_ab() {
        let state = BauState::default();
        eintrag_einfuegen(&state, "brett-a");
        let mut runden = 0usize;
        let mut warteschlange =
            std::collections::VecDeque::from([Some("auftrag-2".to_string()), None]);

        schleife(
            &state,
            "brett-a",
            Some("auftrag-1".into()),
            || {
                runden += 1;
                let id = format!("auftrag-{runden}");
                async move { Some(id) }
            },
            || warteschlange.pop_front().flatten(),
        )
        .await;

        assert_eq!(runden, 2);
        assert!(!state.laeuft.lock().unwrap().contains_key("brett-a"));
    }

    #[tokio::test]
    async fn alle_abbrechen_signals_from_async_runtime() {
        let state = BauState::default();
        let (tx, rx) = watch::channel(());
        state.laeuft.lock().unwrap().insert(
            "brett-async".into(),
            BauLauf {
                stopp: tx,
                #[cfg(feature = "abo-motor")]
                abo: Default::default(),
            },
        );
        state.alle_abbrechen();
        assert!(rx.has_changed().unwrap());
    }
}
