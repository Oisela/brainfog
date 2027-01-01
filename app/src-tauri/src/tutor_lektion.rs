//! The lesson as Tauri commands (0.7, K4): start, prepare, Go, Weiter, and the dots of the bar;
//! also the plan of a big topic in free mode.
//! The rules are in `lern_core::bretter::plan`; a turn of the tutor is the free tutor's own
//! (`frage_runde`), with the order the core wrote. Nothing here keeps state: the window
//! holds the wish and the plan until Go, the log holds everything after it.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::bretter::plan::{
    self, gliederung_modell, Begonnen, LektionAngebot, LektionGliederung, LektionImChat,
    LektionPlan, LektionWunsch, PlanStand,
};
use lern_core::bretter::vorbereitung::{self, Was};
use lern_core::gefuehrt::FreiChat;
use lern_core::gefuehrt::TutorPlanStand;
use lern_core::verbindungen::Tutor;
use lern_core::Vault;
use lern_ki_http::{
    gliederung_erkennen, messen_feynman_pruefen, messen_fragen_erzeugen, FREI_OHNE_ANTWORT,
    GLIEDERUNG_MAX_TOKENS, MESSEN_MAX_TOKENS,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{Emitter, State};

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{
    frage_runde, frage_runde_mit_bildern, verlasse, whiteboard_oeffnen, FreiErgebnis, FreiKontext,
    Zweck,
};
use crate::verbindungen;
use crate::{aktueller_vault, AppState};

/// The window on a file of a Cortex or on a Cortex (test point 1): what it offers, that file
/// already ticked.
#[tauri::command]
pub async fn tutor_lektion_start(
    state: State<'_, AppState>,
    datei: Option<String>,
    cortex: Option<String>,
) -> Result<LektionAngebot, String> {
    let vault = aktueller_vault(&state)?;
    vorbereiten_worker("lektion-start", move || {
        plan::angebot(&vault, datei.as_deref(), cortex.as_deref()).map_err(|e| e.to_string())
    })
    .await
}

/// The bookmarks and page count of a chosen PDF (#1337), for ticking chapters on „Quellen“.
/// When `nur_quelle` is true, only verifies visibility and returns the source path without
/// parsing bookmarks or extracting page text with lopdf (fast sheet preview path).
#[tauri::command]
pub async fn tutor_lektion_gliederung(
    state: State<'_, AppState>,
    datei: String,
    nur_quelle: Option<bool>,
) -> Result<Option<LektionGliederung>, String> {
    let vault = aktueller_vault(&state)?;
    if nur_quelle.unwrap_or(false) {
        return vorbereiten_worker("pdf-quelle", move || {
            plan::pdf_quelle(&vault, &datei)
                .map(|opt| {
                    opt.map(|quelle| LektionGliederung {
                        quelle,
                        seiten: 0,
                        kapitel: Vec::new(),
                        herkunft: plan::GliederungHerkunft::Keine,
                    })
                })
                .map_err(|e| e.to_string())
        })
        .await;
    }
    vorbereiten_worker("pdf-gliederung", move || {
        plan::pdf_gliederung(&vault, &datei).map_err(|e| e.to_string())
    })
    .await
}

async fn gliederung_erkennen_mit<A, F, Fut>(
    state: &AppState,
    tutor: &TutorState,
    datei: &str,
    motor_laden: F,
) -> Result<LektionGliederung, String>
where
    A: lern_ki_http::Anbieter,
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<A, String>>,
{
    let vault = aktueller_vault(state)?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let auftrag = gliederung_modell::auftrag(&vault, datei).map_err(|e| e.to_string())?;
    let motor = motor_laden().await?;
    // Re-check after async motor/token load in case a written exam started while waiting.
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    gliederung_erkennen(&motor, &vault, &auftrag)
        .await
        .map(|e| e.gliederung)
        .map_err(|e| e.to_string())
}

/// „Gliederung erkennen lassen“ (QE2): the last way for a PDF with neither bookmarks nor a
/// contents the code can read. One call on a click, on the connection of the guided tutor with
/// its fast model; it shares the tutor's slot, so two never run at once. The core keeps the
/// outline, the window gets it back.
#[tauri::command]
pub async fn tutor_lektion_gliederung_erkennen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    datei: String,
) -> Result<LektionGliederung, String> {
    gliederung_erkennen_mit(&state, &tutor, &datei, || async {
        let v = verbindungen::fuer_schnell(&app)?;
        let modell = if v.modelle.schnell.trim().is_empty() {
            v.modelle.normal.clone()
        } else {
            v.modelle.schnell.clone()
        };
        verbindungen::motor_fuer(
            &app,
            &tutor,
            &v,
            modell,
            "low",
            GLIEDERUNG_MAX_TOKENS,
            false,
        )
        .await
    })
    .await
}

/// What preparing gave: the plan for Go, one line per source read, the tutor's turn, and the
/// chat it ran in, which Go gets back.
#[derive(Debug, Clone, Serialize)]
pub struct LektionVorbereitet {
    pub plan: LektionPlan,
    pub gelesen: Vec<String>,
    pub antwort: FreiErgebnis,
    pub chat: Option<String>,
    /// The ID the sections were built under (`wb_abschnitt`, 0.8.9 H5): the bar and the playing read them with it.
    pub abschnitte: Option<String>,
}

/// The tutor's question back of the last round and his answer, empty for „Mach einfach“ (LZ1).
#[derive(Debug, Clone, Deserialize)]
pub struct Rueckfrage {
    pub frage: String,
    pub antwort: String,
}

/// „Los“: the core reads the sources, the tutor plans in the window (his answer streams to
/// `kanal`, that is the progress), the core reads the plan out of it. Then „Bereit“. It runs in a
/// new, empty chat (Main, Nachbesserung 1), which Go carries over to the lesson.
/// VH1: with `vorbereitung` (the window's new ID) the run is logged, so its list comes from the
/// core and it outlives the window and a reload (`lern_core::bretter::vorbereitung`).
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn tutor_lektion_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    wunsch: LektionWunsch,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    rueckfrage: Option<Rueckfrage>,
    vorbereitung: Option<String>,
    modell: Option<crate::verbindungen::LektionModell>,
) -> Result<LektionVorbereitet, String> {
    // MW1: his pick for this lesson goes with the order down to the run (`tutor_frei::lauf_aus`).
    kontext.modell = modell;
    let _laeuft = Vorbereitung::beginnt();
    let vault = aktueller_vault(&state)?;
    lern_core::absturz::setze_breadcrumb(&vault, "lektion_vorbereiten");
    let tutor = lauf_tutor(vorbereitung.as_deref());
    let mut lauf_guard = LaufEintragGuard::neu(vorbereitung.as_deref());
    // Subscribe before PDF work so cancels arriving before the model turn are not lost.
    let mut tutor_abbruch = tutor.frei_abbruch.subscribe();
    let lauf = Lauf::beginnt(&vault, vorbereitung, Was::Lektion, &wunsch)?;
    let r = Box::pin(lektion_vorbereiten(
        app,
        state,
        tutor,
        &vault,
        wunsch,
        kontext,
        kanal,
        rueckfrage,
        &lauf,
        &mut tutor_abbruch,
    ))
    .await;
    if r.is_ok() {
        lauf_guard.behalten();
    }
    lauf.ende(&vault, &r);
    r
}

/// VR1821: like `tutor_uebung::vorbereitungsrunde`, retries once if a preparation turn still came
/// back empty (e.g. on the subscription CLI), keeps LE1 section-fallback intact, and reports the
/// concrete stop reason on a remaining failure.
async fn lektion_vorbereitungsrunde<
    F: std::future::Future<Output = Result<FreiErgebnis, String>>,
>(
    vault: &Vault,
    wunsch: &LektionWunsch,
    abschnitte: Option<&str>,
    auftrag: String,
    frage: impl Fn(String) -> F,
) -> Result<(FreiErgebnis, LektionPlan, Option<String>), String> {
    let leer = |r: &FreiErgebnis| matches!(r.text.trim(), "" | FREI_OHNE_ANTWORT);
    let mut antwort = frage(auftrag).await?;
    let mut grund = antwort.stop_grund.clone();
    if leer(&antwort) {
        antwort = frage(
            "Gib jetzt den Lektionsplan zu den gelesenen Quellen im angeforderten Format als reinen Text aus."
                .into(),
        )
        .await?;
        grund = antwort.stop_grund.clone().or(grund);
    }
    // L13 (#1136): a run whose `result` line came empty gets the stand-in sentence; for the plan
    // that is an empty answer, not one in another shape.
    let text = if antwort.text == FREI_OHNE_ANTWORT {
        ""
    } else {
        antwort.text.as_str()
    };
    let (plan, hinweis) =
        plan::plan_der_vorbereitung(vault, text, wunsch, abschnitte).map_err(|e| {
            if let Some(g) = grund.as_deref() {
                lern_core::applog::schreibe(vault, "Lektion vorbereiten", g);
                format!("{e} ({g})")
            } else {
                e.to_string()
            }
        })?;
    Ok((antwort, plan, hinweis))
}

fn fehlende_lektion_punkte(vault: &Vault, plan_id: &str, schritte: usize) -> Vec<usize> {
    let gebaut: std::collections::BTreeSet<usize> = lern_core::erklaer::abschnitte(vault, plan_id)
        .unwrap_or_default()
        .into_iter()
        .map(|a| a.punkt)
        .collect();
    (0..schritte).filter(|p| !gebaut.contains(p)).collect()
}

fn kurzer_grund(text: &str) -> String {
    let erste = text.lines().next().unwrap_or("").trim();
    if erste.is_empty() {
        return "Kapitel nicht fertiggestellt".into();
    }
    let mut gekuerzt: String = erste.chars().take(120).collect();
    if erste.chars().count() > 120 {
        gekuerzt.push('…');
    }
    gekuerzt
}

/// Mandatory follow-up rounds in the same preparation chat (LV2014 / FB2367, analog `theorie_nachbauen`):
/// when fewer sections (`erklaer::abschnitte`) were built than planned, ask specifically for the
/// missing `punkt` indices (`erklaer_bauen` + `drehbuch_schreiben`), retrying remaining missing
/// points at most once. Fails cleanly if 0 chapters are built in the end; if some chapters are
/// ready and remaining ones fail, preserves the ready chapters and records a short reason.
async fn lektion_abschnitte_nachbauen<
    F: std::future::Future<Output = Result<FreiErgebnis, String>>,
>(
    vault: &Vault,
    plan_id: &str,
    plan: &LektionPlan,
    antwort: &mut FreiErgebnis,
    mut on_schreiben: impl FnMut(),
    frage: impl Fn(String) -> F,
) -> Result<(), String> {
    let anzahl = plan.schritte.len();
    if anzahl == 0 {
        return Ok(());
    }
    let mut fehlend = fehlende_lektion_punkte(vault, plan_id, anzahl);
    if fehlend.is_empty() {
        return Ok(());
    }
    on_schreiben();
    let mut letzter_grund = antwort.stop_grund.clone();
    let teile: Vec<usize> = plan.schritte.iter().map(|s| s.teile.len()).collect();
    for versuch in 0..2 {
        let groessen = plan::plan_kachel_pixel(plan.skizze.as_ref(), &teile);
        let punkte: String = fehlend
            .iter()
            .map(|&p| {
                let groesse = groessen
                    .get(p)
                    .copied()
                    .flatten()
                    .map(|(b, h)| format!(" (`breite`: {b}, `hoehe`: {h})"))
                    .unwrap_or_default();
                format!("- `punkt`: {p} ({}){groesse}", plan.schritte[p].titel)
            })
            .collect::<Vec<_>>()
            .join("\n");
        let auftrag = format!(
            "Die Gliederung ist schon gespeichert – wiederhole sie nicht.\n\
             Baue jetzt noch die fehlenden Kapitel für `plan` `{plan_id}`:\n\
             {punkte}\n\
             Rufe für jedes fehlende Kapitel `erklaer_bauen` und danach `drehbuch_schreiben` \
             mit `plan` = `{plan_id}` und dem jeweiligen `punkt` auf (je Zug höchstens eine Kachel, \
             klein und schlank)."
        );
        match frage(auftrag).await {
            Ok(nachbau) => {
                antwort.kosten_usd += nachbau.kosten_usd;
                antwort.warnungen.extend(nachbau.warnungen);
                if nachbau.stop_grund.is_some() {
                    letzter_grund = nachbau.stop_grund;
                }
            }
            Err(e) => {
                if e == crate::tutor_frei::ABGEBROCHEN {
                    return Err(e);
                }
                fehlend = fehlende_lektion_punkte(vault, plan_id, anzahl);
                if fehlend.is_empty() {
                    return Ok(());
                }
                if versuch == 0 && lern_ki_http::ist_stall_fehler(&e) {
                    lern_core::applog::schreibe(
                        vault,
                        "Lektion vorbereiten",
                        &format!(
                            "Stall-Abbruch ({e}), starte einmaligen Retry für {} fehlende Kapitel",
                            fehlend.len()
                        ),
                    );
                    letzter_grund = Some(e);
                    continue;
                }
                if fehlend.len() >= anzahl {
                    return Err(e);
                }
                letzter_grund = Some(e);
                break;
            }
        }
        fehlend = fehlende_lektion_punkte(vault, plan_id, anzahl);
        if fehlend.is_empty() {
            return Ok(());
        }
    }
    let gebaut = anzahl.saturating_sub(fehlend.len());
    if gebaut == 0 {
        let fehler = "Es wurden keine Kapitel gebaut.";
        lern_core::applog::schreibe(vault, "Lektion vorbereiten", fehler);
        return Err(fehler.into());
    }
    let offen = fehlend.len();
    let grund = letzter_grund
        .as_deref()
        .map(kurzer_grund)
        .unwrap_or_else(|| "Kapitel nicht fertiggestellt".into());
    let meldung = format!("{gebaut} von {anzahl} bereit · {offen} fehlgeschlagen: {grund}");
    lern_core::applog::schreibe(vault, "Lektion vorbereiten", &meldung);
    antwort.warnungen.push(meldung);
    Ok(())
}

fn quelle_gelesen(zeile: &str) -> bool {
    let status = zeile.split_once(": ").map_or(zeile, |(_, s)| s);
    status.contains("gelesen") && !status.contains("nicht gelesen")
}

/// Deterministic live summary lines of what the Assembler loads/checks before planning (#3087).
pub(crate) fn assembler_live_aktionen(
    vault: &Vault,
    cortex: Option<&str>,
    gelesen: &[String],
    bilder: usize,
) -> Vec<String> {
    let kern = lern_core::skills::FREI.len();
    let vorlagen = lern_core::bretter::vorlagen::alle().len();
    let cortex_name = cortex.map(str::trim).filter(|c| !c.is_empty());
    // Both prep windows send no board/subject, so only global experiences reach the system prompt;
    // Cortex learning rules arrive via `cortex::fuer_tutor_nach_name` unless the switch is off.
    let global_regeln = lern_core::skills::gemerkt_schichten(vault, None)
        .global
        .len();
    let cortex_regeln = match cortex_name {
        Some(c) => match lern_core::cortex::alle(vault) {
            Ok(alle) => {
                let aus = alle.into_iter().find(|e| e.ordner == c).is_some_and(|e| {
                    !lern_core::dateien::schalter(vault, e.datei_vault, &e.ordner)
                        .is_ok_and(|s| s.cortex)
                });
                if aus {
                    0
                } else {
                    lern_core::lehrhinweise::regeln_laden(vault, c)
                        .map(|r| r.len())
                        .unwrap_or(0)
                }
            }
            Err(_) => 0,
        },
        None => 0,
    };
    let regeln_info = match (global_regeln, cortex_regeln) {
        (0, 0) => "0 Regeln".into(),
        (g, 0) => format!("{g} global"),
        (0, c) => format!("{c} im Cortex"),
        (g, c) => format!("{g} global, {c} im Cortex"),
    };
    let cortex_info = cortex_name
        .map(|c| format!("Cortex „{c}“"))
        .unwrap_or_else(|| "Ohne Cortex".into());
    let quellen = gelesen.iter().filter(|z| quelle_gelesen(z)).count();
    let quellen_text = if quellen == 1 {
        "1 Quelle".into()
    } else {
        format!("{quellen} Quellen")
    };
    let bilder_text = match bilder {
        0 => String::new(),
        1 => ", 1 Bild".into(),
        n => format!(", {n} Bilder"),
    };
    vec![
        format!("Assembler · Kern & Vorlagen: {kern} Bausteine, {vorlagen} Vorlagen"),
        format!("Assembler · Stil & Regeln: {regeln_info}"),
        format!("Assembler · {cortex_info}: {quellen_text}{bilder_text}"),
    ]
}

/// Tracks live section-build progress written to the protocol log (e.g. by subscription CLIs via
/// MCP) so `Live-Aktivität`, `schreibt`, and `lauf.schreiben` advance during
/// `lektion_vorbereitungsrunde` (#3093). Tiles use an unnumbered label so they never collide with
/// the per-round counter in `MeldenderKasten` (API path).
#[derive(Default)]
struct AbschnittLiveMelder {
    schreiben_gestartet: bool,
    kacheln: std::collections::BTreeSet<String>,
    abschnitte: std::collections::BTreeSet<usize>,
}

impl AbschnittLiveMelder {
    fn neue_aktionen(&mut self, vault: &Vault, plan_id: &str) -> (bool, Vec<String>) {
        let Ok(log) = lern_core::bretter::protokoll::lesen(vault, None) else {
            return (false, Vec::new());
        };
        let mut gestartet = false;
        let mut aktionen = Vec::new();
        for e in log {
            if e.get("plan").and_then(serde_json::Value::as_str) != Some(plan_id) {
                continue;
            }
            match e.get("art").and_then(serde_json::Value::as_str) {
                Some("wb_probe_bitte") => {
                    if let Some(tafel) = e.get("tafel").and_then(serde_json::Value::as_str) {
                        if self.kacheln.insert(tafel.to_string()) {
                            if !self.schreiben_gestartet {
                                self.schreiben_gestartet = true;
                                gestartet = true;
                            }
                            aktionen.push("Kachel bauen".to_string());
                        }
                    }
                }
                Some("wb_abschnitt") => {
                    if let Some(punkt) = e.get("punkt").and_then(serde_json::Value::as_u64) {
                        let punkt = punkt as usize;
                        if self.abschnitte.insert(punkt) {
                            if !self.schreiben_gestartet {
                                self.schreiben_gestartet = true;
                                gestartet = true;
                            }
                            aktionen.push(format!("Schritt {} schreiben", punkt + 1));
                        }
                    }
                }
                _ => {}
            }
        }
        (gestartet, aktionen)
    }
}

fn melde_neue_abschnitte(
    vault: &Vault,
    plan_id: &str,
    melder: &Mutex<AbschnittLiveMelder>,
    lauf: &Lauf,
    kanal: &Channel<TutorStueck>,
) -> bool {
    let (gestartet, aktionen) = melder
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .neue_aktionen(vault, plan_id);
    let neu = !aktionen.is_empty();
    if gestartet {
        lauf.schreiben(vault);
    }
    for aktion in aktionen {
        let _ = kanal.send(TutorStueck {
            aktion: Some(aktion),
            ..TutorStueck::default()
        });
    }
    neu
}

/// Inactivity limit per lesson preparation turn when no stream event, tool call, or section
/// progress arrives.
const LEKTION_STILLE_FRIST: Duration = Duration::from_secs(120);

/// Returns `true` only on the first call so PDF vision images are uploaded in round 1 and not
/// re-sent on retries or section follow-up rounds.
fn nimm_bilder_einmal(noch_senden: &AtomicBool) -> bool {
    noch_senden.swap(false, Ordering::SeqCst)
}

/// Runs `fut` until it completes or an external cancel arrives on `tutor_abbruch` (ignoring
/// internal timeout cancels marked via `intern_abbruch`).
pub(crate) async fn bis_lauf_abbruch<T>(
    tutor_abbruch: &mut tokio::sync::watch::Receiver<()>,
    intern_abbruch: &AtomicBool,
    fut: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let mut fut = std::pin::pin!(fut);
    loop {
        tokio::select! {
            r = &mut fut => return r,
            res = tutor_abbruch.changed() => {
                if res.is_err() {
                    return fut.await;
                }
                if !intern_abbruch.swap(false, Ordering::SeqCst) {
                    return Err(crate::tutor_frei::ABGEBROCHEN.into());
                }
            }
        }
    }
}

/// Runs `runde` until it completes or `aktivitaet` stays unchanged for `stille`.
/// Calls `abbrechen` on stall so an active stream is never aborted while true hangs fail cleanly.
async fn bis_stille<T>(
    stille: Duration,
    aktivitaet: &AtomicU64,
    runde: impl std::future::Future<Output = Result<T, String>>,
    abbrechen: impl FnOnce(),
) -> Result<T, String> {
    let mut runde = std::pin::pin!(runde);
    let takt = Duration::from_secs(1).min(stille);
    let mut stand = aktivitaet.load(Ordering::Relaxed);
    let mut zuletzt = Instant::now();
    loop {
        let schlaf = takt.min(stille.saturating_sub(zuletzt.elapsed()));
        tokio::select! {
            r = &mut runde => return r,
            () = tokio::time::sleep(schlaf) => {}
        }
        let neu = aktivitaet.load(Ordering::Relaxed);
        if neu != stand {
            stand = neu;
            zuletzt = Instant::now();
        }
        if zuletzt.elapsed() >= stille {
            abbrechen();
            return Err(format!(
                "Zeitüberschreitung: seit {} Sekunden kam nichts Neues (timed out).",
                stille.as_secs()
            ));
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn lektion_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: Arc<TutorState>,
    vault: &Vault,
    wunsch: LektionWunsch,
    mut kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    rueckfrage: Option<Rueckfrage>,
    lauf: &Lauf,
    tutor_abbruch: &mut tokio::sync::watch::Receiver<()>,
) -> Result<LektionVorbereitet, String> {
    let intern_abbruch = AtomicBool::new(false);
    let vault = vault.clone();
    let _ = kanal.send(TutorStueck {
        aktion: Some("Quelle lesen".into()),
        ..TutorStueck::default()
    });
    let vault_w = vault.clone();
    let wunsch_w = wunsch.clone();
    let lauf_w = lauf.clone();
    let kanal_w = kanal.clone();
    let v = Box::pin(bis_lauf_abbruch(
        tutor_abbruch,
        &intern_abbruch,
        vorbereiten_worker("lektion-vorbereiten", move || {
            plan::vorbereiten(&vault_w, &wunsch_w, Local::now().fixed_offset(), |z| {
                lauf_w.gelesen(&vault_w, z);
                // A closed window only loses the live line; the answer still carries all of them.
                let _ = kanal_w.send(TutorStueck {
                    gelesen: Some(z.to_string()),
                    ..TutorStueck::default()
                });
            })
            .map_err(|e| e.to_string())
        }),
    ))
    .await?;
    // LZ1, 9: his answer to the question the last round ended with goes into this round's order.
    let auftrag = match &rueckfrage {
        Some(r) => plan::auftrag_mit_antwort(&v.auftrag, &r.frage, &r.antwort),
        None => v.auftrag,
    };
    for aktion in assembler_live_aktionen(&vault, v.cortex.as_deref(), &v.gelesen, v.bilder.len()) {
        let _ = kanal.send(TutorStueck {
            aktion: Some(aktion),
            ..TutorStueck::default()
        });
    }
    let worte = match &rueckfrage {
        Some(r) => format!("{} {}", wunsch.was, r.antwort),
        None => wunsch.was.clone(),
    };
    kontext.grenze = Some(Box::new(Fachgrenze::fuer_vorbereitung(
        &vault,
        v.cortex.as_deref(),
        kontext.fach.as_deref(),
        &wunsch.quellen,
        &worte,
    )));
    lauf.planen(&vault, v.plan.as_deref());
    let _ = kanal.send(TutorStueck {
        aktion: Some("Gliederung planen".into()),
        ..TutorStueck::default()
    });
    // Planning draws nothing: no board in sight for this turn.
    kontext.brett = None;
    // H5: the app probes each tile the tutor builds (`wb_probe_bitte`) and fills the bar. With no
    // board open nothing else tells it the log grew, so it is watched while the round runs.
    let melder = Arc::new(Mutex::new(AbschnittLiveMelder::default()));
    let ordner = vault.path(lern_core::bretter::protokoll::ORDNER);
    let handle = app.clone();
    let plan_wache = v.plan.clone();
    let vault_wache = vault.clone();
    let lauf_wache = lauf.clone();
    let kanal_wache = kanal.clone();
    let melder_wache = Arc::clone(&melder);
    let tutor_wache = Arc::clone(&tutor);
    let _wache = std::fs::create_dir_all(&ordner).ok().and_then(|()| {
        lern_core::sync::AenderungsWache::start(&ordner, move || {
            if let Some(plan_id) = plan_wache.as_deref() {
                if melde_neue_abschnitte(
                    &vault_wache,
                    plan_id,
                    &melder_wache,
                    &lauf_wache,
                    &kanal_wache,
                ) {
                    tutor_wache.melde_aktivitaet();
                }
            }
            let _ = handle.emit(crate::brett::VERLAUF_EREIGNIS, ());
        })
        .ok()
    });
    let abbrechen_intern = || {
        intern_abbruch.store(true, Ordering::SeqCst);
        tutor_abbrechen_nicht_blockierend(&tutor);
    };
    let bilder = v.bilder;
    let bilder_senden = AtomicBool::new(true);
    let frage = |auftrag: String| {
        let mit_bildern = if nimm_bilder_einmal(&bilder_senden) {
            bilder.clone()
        } else {
            Vec::new()
        };
        let fut = frage_runde_mit_bildern(
            app.clone(),
            state.clone(),
            &tutor,
            auftrag,
            kontext.clone(),
            kanal.clone(),
            false,
            Zweck::Vorbereiten,
            mit_bildern,
        );
        Box::pin(bis_stille(
            LEKTION_STILLE_FRIST,
            &tutor.aktivitaet,
            fut,
            abbrechen_intern,
        ))
    };
    let runde = async {
        let (mut antwort, plan, hinweis) = Box::pin(lektion_vorbereitungsrunde(
            &vault,
            &wunsch,
            v.plan.as_deref(),
            auftrag,
            &frage,
        ))
        .await?;
        if let Some(plan_id) = v.plan.as_deref() {
            melde_neue_abschnitte(&vault, plan_id, &melder, lauf, &kanal);
            Box::pin(lektion_abschnitte_nachbauen(
                &vault,
                plan_id,
                &plan,
                &mut antwort,
                || {
                    let senden = {
                        let mut m = melder.lock().unwrap_or_else(|e| e.into_inner());
                        if m.schreiben_gestartet {
                            false
                        } else {
                            m.schreiben_gestartet = true;
                            true
                        }
                    };
                    if senden {
                        lauf.schreiben(&vault);
                        let _ = kanal.send(TutorStueck {
                            aktion: Some("Schritte schreiben".into()),
                            ..TutorStueck::default()
                        });
                    }
                },
                &frage,
            ))
            .await?;
            melde_neue_abschnitte(&vault, plan_id, &melder, lauf, &kanal);
        }
        Ok((antwort, plan, hinweis))
    };
    let ergebnis = Box::pin(bis_lauf_abbruch(
        tutor_abbruch,
        &intern_abbruch,
        bis_frist(VORBEREITEN_FRIST, Box::pin(runde), abbrechen_intern),
    ))
    .await;
    if matches!(&ergebnis, Err(e) if e == crate::tutor_frei::ABGEBROCHEN) {
        tutor_abbrechen_nicht_blockierend(&tutor);
    }
    let (antwort, plan, hinweis) = ergebnis?;
    if let Some(h) = hinweis {
        // In the app log: a release build has no console to show it.
        lern_core::applog::schreibe(&vault, "Lektion vorbereiten", &h);
    }
    if let Some(plan_id) = v.plan.as_deref() {
        protokolliere_probe_befunde(&vault, plan_id, plan.schritte.len());
    }
    Ok(LektionVorbereitet {
        plan,
        gelesen: v.gelesen,
        antwort,
        chat: vorbereitungs_chat(&tutor),
        abschnitte: v.plan,
    })
}

/// AT1895: internal probe findings and script mismatches belong in the developer log, not raw
/// in the user progress UI.
fn protokolliere_probe_befunde(vault: &Vault, plan: &str, geplant: usize) {
    let Ok(st) = lern_core::erklaer::stand(vault, plan, geplant) else {
        return;
    };
    for a in st.abschnitte {
        for b in a.befunde {
            lern_core::applog::schreibe(
                vault,
                "Lektion Probe-Befund",
                &format!("Abschnitt {} ({}): {}", a.punkt + 1, a.tafel, b.text),
            );
        }
        for d in a.drehbuch {
            lern_core::applog::schreibe(
                vault,
                "Lektion Drehbuch-Befund",
                &format!("Abschnitt {} ({}): {d}", a.punkt + 1, a.tafel),
            );
        }
    }
}

/// VH2: every preparation runs in a tutor state of its own: its chat, its turn slot, its
/// subscription process and its stop. So a lesson and an exercise (or two lessons) prepare side by
/// side, and neither touches the chat he has open. Go takes the chat over (`uebernimm_chat`).
static LAEUFE: LazyLock<Mutex<HashMap<String, Arc<TutorState>>>> = LazyLock::new(Default::default);

/// The state of run `id`, made on the first call. A run without an ID has one nobody can find.
pub(crate) fn lauf_tutor(id: Option<&str>) -> Arc<TutorState> {
    let Some(id) = id else {
        return Arc::default();
    };
    let mut alle = LAEUFE.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(alle.entry(id.to_string()).or_default())
}

/// Signals cancellation immediately and offloads `abo.abbrechen()` (blocking `taskkill` on
/// Windows) onto the blocking pool when called from a Tokio runtime.
fn tutor_abbrechen_nicht_blockierend(tutor: &TutorState) {
    tutor.frei_abbruch.send_replace(());
    #[cfg(feature = "abo-motor")]
    {
        let abo = Arc::clone(&tutor.abo);
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn_blocking(move || abo.abbrechen());
        } else {
            abo.abbrechen();
        }
    }
}

/// Signals cancellation on running lesson/exercise preparation `id` (or all of them when
/// `id` is `None`), leaving them in `LAEUFE` until their own command finishes (#2990).
pub(crate) fn lauf_abbrechen(id: Option<&str>) {
    let ziele: Vec<Arc<TutorState>> = {
        let alle = LAEUFE.lock().unwrap_or_else(|e| e.into_inner());
        match id {
            Some(id) => alle.get(id).cloned().into_iter().collect(),
            None => alle.values().cloned().collect(),
        }
    };
    for t in ziele {
        tutor_abbrechen_nicht_blockierend(&t);
    }
}

/// The run is put away: what still runs in it ends, and its state is gone.
pub(crate) fn lauf_beenden(id: &str) {
    if let Some(lauf) = FREIE_LAEUFE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(id)
    {
        lauf.abbruch.send_replace(true);
        tutor_abbrechen_nicht_blockierend(&lauf.tutor);
    }
    let eigener = LAEUFE.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    if let Some(t) = eigener {
        tutor_abbrechen_nicht_blockierend(&t);
    }
}

/// Removes a preparation's `LAEUFE` entry on error, cancel, or drop; disarmed on `Ok` so Go
/// (`uebernimm_chat`) can still take over the finished chat.
pub(crate) struct LaufEintragGuard(Option<String>);

impl LaufEintragGuard {
    pub(crate) fn neu(id: Option<&str>) -> Self {
        Self(id.map(str::to_string))
    }

    pub(crate) fn behalten(&mut self) {
        self.0 = None;
    }
}

impl Drop for LaufEintragGuard {
    fn drop(&mut self) {
        if let Some(id) = self.0.take() {
            let eigener = LAEUFE.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            if let Some(t) = eigener {
                tutor_abbrechen_nicht_blockierend(&t);
            }
        }
    }
}

/// Go takes the preparation's chat over as the chat he has open (the one he had is saved first),
/// so the pages read there reach the lesson. Falls back to `FreiChat::oeffne` from the vault log
/// after a reload/restart when `LAEUFE` is empty. Nothing to take: nothing changes.
pub(crate) fn uebernimm_chat(
    tutor: &TutorState,
    vault: &Vault,
    vorbereitung: Option<&str>,
    chat: Option<&str>,
) -> Result<(), String> {
    let eigener =
        vorbereitung.and_then(|id| LAEUFE.lock().unwrap_or_else(|e| e.into_inner()).remove(id));
    let Some(chat_str) = chat else {
        return Ok(());
    };
    let uebernommen = if let Some(eigener) = eigener {
        let mut eigen = eigener.frei.lock().unwrap_or_else(|e| e.into_inner());
        if eigen.id().map(|i| i.to_string()).as_deref() == Some(chat_str) {
            Some(std::mem::take(&mut *eigen))
        } else {
            return Ok(());
        }
    } else {
        chat_str
            .parse::<lern_core::Id>()
            .ok()
            .and_then(|id| FreiChat::oeffne(vault, id).ok())
    };
    let Some(neu) = uebernommen else {
        return Ok(());
    };
    verlasse(tutor, vault)?;
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = neu;
    Ok(())
}

/// This app run, so a run begun before a restart counts as interrupted, not as running (VH1).
pub(crate) fn prozess() -> &'static str {
    static P: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    P.get_or_init(|| lern_core::Id::new().to_string())
}

/// Stack size for synchronous preparation/PDF work: Windows worker threads default to 1–2 MB,
/// which complex PDFs can overflow (#2591).
const VORBEREITEN_STACK_BYTES: usize = 16 * 1024 * 1024;

fn panic_text(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "unbekannter Fehler".to_string()
    }
}

/// Runs synchronous preparation/PDF work on a dedicated 16 MB-stack thread with `catch_unwind`
/// and awaits it via `tokio::sync::oneshot` so neither Tokio workers nor the UI thread block and
/// panics become a clean `Err` instead of crashing the app (#2591).
pub(crate) async fn vorbereiten_worker<T, F>(name: &'static str, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::Builder::new()
        .name(name.into())
        .stack_size(VORBEREITEN_STACK_BYTES)
        .spawn(move || {
            let ergebnis = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
                Ok(r) => r,
                Err(payload) => Err(format!(
                    "Vorbereitung fehlgeschlagen (interner Fehler: {})",
                    panic_text(&*payload)
                )),
            };
            let _ = tx.send(ergebnis);
        })
        .map_err(|e| format!("Vorbereitungs-Worker konnte nicht gestartet werden: {e}"))?;
    rx.await
        .map_err(|_| "Vorbereitungs-Worker unerwartet beendet.".to_string())?
}

/// The log of one preparation (VH1). Without an ID (an older window) nothing is logged. A line
/// that cannot be written only costs the list and the way back; the preparation goes on.
#[derive(Clone)]
pub(crate) struct Lauf(Option<String>);

impl Lauf {
    pub(crate) fn beginnt(
        vault: &Vault,
        id: Option<String>,
        was: Was,
        wunsch: &impl Serialize,
    ) -> Result<Self, String> {
        let Some(id) = id else {
            return Ok(Lauf(None));
        };
        let wunsch = serde_json::to_value(wunsch).map_err(|e| e.to_string())?;
        vorbereitung::beginne(
            vault,
            &id,
            was,
            wunsch,
            prozess(),
            Local::now().fixed_offset(),
        )
        .map_err(|e| e.to_string())?;
        Ok(Lauf(Some(id)))
    }

    pub(crate) fn gelesen(&self, vault: &Vault, quelle: &str) {
        if let Some(id) = &self.0 {
            let _ = vorbereitung::gelesen(vault, id, quelle, Local::now().fixed_offset());
        }
    }

    pub(crate) fn planen(&self, vault: &Vault, abschnitte: Option<&str>) {
        if let Some(id) = &self.0 {
            let _ = vorbereitung::planen(vault, id, abschnitte, Local::now().fixed_offset());
        }
    }

    pub(crate) fn schreiben(&self, vault: &Vault) {
        if let Some(id) = &self.0 {
            let _ = vorbereitung::schreiben(vault, id, Local::now().fixed_offset());
        }
    }

    pub(crate) fn ende<T: Serialize>(&self, vault: &Vault, r: &Result<T, String>) {
        let Some(id) = &self.0 else { return };
        let ergebnis = match r {
            Ok(v) => serde_json::to_value(v).map_err(|e| e.to_string()),
            Err(e) => Err(e.clone()),
        };
        let _ = vorbereitung::ende(vault, id, ergebnis, Local::now().fixed_offset());
    }
}

/// Go took the run or he put it away: the header does not bring it back.
pub(crate) fn lauf_weg(vault: &Vault, id: Option<&str>) {
    if let Some(id) = id {
        let _ = vorbereitung::weg(vault, id, Local::now().fixed_offset());
    }
}

/// Where run `id` stands: the window's list while it runs, its result once ready (VH1).
#[tauri::command]
pub async fn tutor_vorbereitung_stand(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<vorbereitung::Vorbereitung>, String> {
    let vault = aktueller_vault(&state)?;
    vorbereitung::stand(&vault, &id, prozess()).map_err(|e| e.to_string())
}

/// Bounded in-memory + vault-backed cache of AI-generated domain MC questions so
/// `tutor_messen_abgeben` and `tutor_messen_feynman_abgeben` grade them authoritatively even
/// after a restart.
static FACH_FRAGEN: LazyLock<Mutex<Vec<lern_core::einstufung::EinstufungsFrage>>> =
    LazyLock::new(|| Mutex::new(Vec::new()));
const MAX_FACH_SPEICHER: usize = 64;
const MESSEN_CACHE_PFAD: &str = ".lern/messen-cache.json";
const MAX_MESSEN_CACHE_BYTES: u64 = 512 * 1024;

#[derive(Serialize, Deserialize)]
struct GespeicherteOption {
    index: usize,
    text: String,
}

#[derive(Serialize, Deserialize)]
struct GespeicherteFachFrage {
    id: String,
    knoten: Vec<lern_core::Id>,
    frage: String,
    optionen: Vec<GespeicherteOption>,
    richtig: Vec<usize>,
    eingabe: bool,
    antwort: String,
}

fn leere_fach_frage() -> lern_core::einstufung::EinstufungsFrage {
    static VORLAGE: LazyLock<lern_core::einstufung::EinstufungsFrage> = LazyLock::new(|| {
        let kontext = vorbereitung::messen::MessKontext {
            was: Was::Lektion,
            thema: lern_core::abdeckung::AbdeckungVerweis {
                id: String::new(),
                titel: "Vorlage".into(),
            },
            titel: "Vorlage".into(),
            cortex: None,
            aufgaben_hinweis: None,
            quellen_text: "Vorlage".into(),
            knoten: Vec::new(),
        };
        let eingabe = serde_json::json!({
            "fragen": [{
                "frage": "Was gilt für die Energieerhaltung im abgeschlossenen System?",
                "optionen": ["Sie bleibt konstant", "Sie wächst quadratisch"],
                "richtig": 0,
                "begruendung": "Energie ist erhalten."
            }]
        });
        vorbereitung::messen::fragen_annehmen(&kontext, &eingabe)
            .expect("valid template question")
            .fragen
            .into_iter()
            .next()
            .expect("template question")
    });
    VORLAGE.clone()
}

fn fach_frage_zu_speicher(f: &lern_core::einstufung::EinstufungsFrage) -> GespeicherteFachFrage {
    GespeicherteFachFrage {
        id: f.id.clone(),
        knoten: f.knoten.clone(),
        frage: f.frage.clone(),
        optionen: f
            .optionen
            .iter()
            .map(|o| GespeicherteOption {
                index: o.index,
                text: o.text.clone(),
            })
            .collect(),
        richtig: f.richtig.clone(),
        eingabe: f.eingabe,
        antwort: f.antwort.clone(),
    }
}

fn fach_frage_aus_speicher(g: GespeicherteFachFrage) -> lern_core::einstufung::EinstufungsFrage {
    let mut f = leere_fach_frage();
    f.id = g.id;
    f.knoten = g.knoten;
    f.frage = g.frage;
    f.optionen = g
        .optionen
        .into_iter()
        .map(|o| lern_core::karten::KartenOption {
            index: o.index,
            text: o.text,
        })
        .collect();
    f.richtig = g.richtig;
    f.eingabe = g.eingabe;
    f.antwort = g.antwort;
    f
}

fn lade_messen_cache(vault: &Vault) -> Vec<lern_core::einstufung::EinstufungsFrage> {
    let pfad = vault.path(MESSEN_CACHE_PFAD);
    let Ok(meta) = std::fs::metadata(&pfad) else {
        return Vec::new();
    };
    if meta.len() > MAX_MESSEN_CACHE_BYTES {
        return Vec::new();
    }
    let Ok(roh) = std::fs::read(&pfad) else {
        return Vec::new();
    };
    let Ok(mut eintraege) = serde_json::from_slice::<Vec<GespeicherteFachFrage>>(&roh) else {
        return Vec::new();
    };
    if eintraege.len() > MAX_FACH_SPEICHER {
        let weg = eintraege.len() - MAX_FACH_SPEICHER;
        eintraege.drain(0..weg);
    }
    eintraege.into_iter().map(fach_frage_aus_speicher).collect()
}

fn speichere_messen_cache(vault: &Vault, fragen: &[lern_core::einstufung::EinstufungsFrage]) {
    let daten: Vec<GespeicherteFachFrage> = fragen.iter().map(fach_frage_zu_speicher).collect();
    let Ok(bytes) = serde_json::to_vec(&daten) else {
        return;
    };
    if bytes.len() as u64 > MAX_MESSEN_CACHE_BYTES {
        return;
    }
    let _ = lern_core::atomic::write_atomic(&vault.path(MESSEN_CACHE_PFAD), &bytes);
}

fn merke_fach_fragen(vault: &Vault, fragen: &[lern_core::einstufung::EinstufungsFrage]) {
    let snapshot = {
        let mut s = FACH_FRAGEN.lock().unwrap_or_else(|e| e.into_inner());
        if s.is_empty() {
            *s = lade_messen_cache(vault);
        }
        for f in fragen {
            s.retain(|alt| alt.id != f.id);
            s.push(f.clone());
        }
        if s.len() > MAX_FACH_SPEICHER {
            let weg = s.len() - MAX_FACH_SPEICHER;
            s.drain(0..weg);
        }
        s.clone()
    };
    speichere_messen_cache(vault, &snapshot);
}

fn hole_fach_fragen(vault: &Vault, ids: &[&str]) -> Vec<lern_core::einstufung::EinstufungsFrage> {
    let mut s = FACH_FRAGEN.lock().unwrap_or_else(|e| e.into_inner());
    let fehlt = ids.iter().any(|id| !s.iter().any(|f| f.id.as_str() == *id));
    if fehlt {
        for f in lade_messen_cache(vault) {
            if !s.iter().any(|alt| alt.id == f.id) {
                s.push(f);
            }
        }
        if s.len() > MAX_FACH_SPEICHER {
            let weg = s.len() - MAX_FACH_SPEICHER;
            s.drain(0..weg);
        }
    }
    s.iter()
        .filter(|f| ids.contains(&f.id.as_str()))
        .cloned()
        .collect()
}

/// Dedicated concurrency slot for quick background model calls (domain check / Feynman) so they
/// are never blocked by an active main chat turn on `tutor.panel`.
static SCHNELL_SLOT: LazyLock<tokio::sync::Semaphore> =
    LazyLock::new(|| tokio::sync::Semaphore::new(1));

macro_rules! mit_schnell_anbieter {
    ($daten:expr, $tutor:expr, $max_tokens:expr, |$a:ident| $body:expr) => {{
        let daten: &std::path::Path = $daten;
        let _belegt = SCHNELL_SLOT
            .try_acquire()
            .map_err(|_| lern_ki_http::TutorFehler::Beschaeftigt.to_string())?;
        let v = verbindungen::fuer_aus(daten, Tutor::Frei)
            .or_else(|_| verbindungen::fuer_aus(daten, Tutor::Gefuehrt))?;
        let modell = if v.modelle.schnell.trim().is_empty() {
            v.modelle.normal.clone()
        } else {
            v.modelle.schnell.clone()
        };
        let $a =
            verbindungen::motor_fuer_daten(daten, $tutor, &v, modell, "low", $max_tokens, false)
                .await?;
        ($body).await.map_err(|e| e.to_string())
    }};
}

async fn messen_fragen_mit_ki(
    app: &tauri::AppHandle,
    tutor: &TutorState,
    vault: &Vault,
    kontext: &vorbereitung::messen::MessKontext,
) -> Result<vorbereitung::messen::Messung, String> {
    let daten = crate::sicherung::daten_ordner(app)?;
    mit_schnell_anbieter!(&daten, tutor, MESSEN_MAX_TOKENS, |a| async {
        crate::pruefung::pruefe_tutor_nicht_stumm(vault)?;
        messen_fragen_erzeugen(&a, vault, kontext)
            .await
            .map_err(|e| e.to_string())
    })
}

async fn messen_feynman_mit_ki(
    app: &tauri::AppHandle,
    tutor: &TutorState,
    vault: &Vault,
    thema: &str,
    punkte: &[vorbereitung::messen::FeynmanPunkt],
    erklaerung: &str,
) -> Result<vorbereitung::messen::FeynmanPruefung, String> {
    let daten = crate::sicherung::daten_ordner(app)?;
    mit_schnell_anbieter!(&daten, tutor, MESSEN_MAX_TOKENS, |a| async {
        crate::pruefung::pruefe_tutor_nicht_stumm(vault)?;
        messen_feynman_pruefen(&a, vault, thema, punkte, erklaerung)
            .await
            .map_err(|e| e.to_string())
    })
}

async fn messen_fragen_von<F, Fut>(
    state: &AppState,
    was: vorbereitung::Was,
    wunsch: &serde_json::Value,
    ki_fragen: F,
) -> Result<Option<vorbereitung::messen::Messung>, String>
where
    F: FnOnce(Vault, vorbereitung::messen::MessKontext) -> Fut,
    Fut: std::future::Future<Output = Result<vorbereitung::messen::Messung, String>>,
{
    let vault = aktueller_vault(state)?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    let jetzt = Local::now().fixed_offset();
    if let Some(m) =
        vorbereitung::messen::fuer(&vault, was, wunsch, jetzt).map_err(|e| e.to_string())?
    {
        return Ok(Some(m));
    }
    let Some(kontext) =
        vorbereitung::messen::kontext_fuer(&vault, was, wunsch).map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };
    let vault_pruef = vault.clone();
    let ergebnis = ki_fragen(vault, kontext).await;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault_pruef)?;
    match ergebnis {
        Ok(m) => {
            merke_fach_fragen(&vault_pruef, &m.fragen);
            Ok(Some(m))
        }
        Err(_) => Ok(None),
    }
}

/// NO7 / MS1803: the domain check questions of a run of `was` with his wish.
/// Uses existing checkable vault cards first; when none exist yet, asks the fast model to derive
/// concrete prerequisite MC questions from the lesson/exercise content (never meta-questions).
#[tauri::command]
pub async fn tutor_messen_fragen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    was: vorbereitung::Was,
    wunsch: serde_json::Value,
) -> Result<Option<vorbereitung::messen::Messung>, String> {
    messen_fragen_von(&state, was, &wunsch, |vault, kontext| async move {
        messen_fragen_mit_ki(&app, &tutor, &vault, &kontext).await
    })
    .await
}

/// NO7, „Abgeben“: the core checks the MC/input answers and appends them to run `id`.
#[tauri::command]
pub async fn tutor_messen_abgeben(
    state: State<'_, AppState>,
    id: String,
    thema: String,
    antworten: Vec<lern_core::einstufung::EinstufungsAntwort>,
) -> Result<vorbereitung::messen::MessErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = Local::now().fixed_offset();
    if !antworten.is_empty()
        && antworten
            .iter()
            .all(|a| a.frage.starts_with(vorbereitung::messen::FACH_PRAEFIX))
    {
        let ids: Vec<&str> = antworten.iter().map(|a| a.frage.as_str()).collect();
        let vorlagen = hole_fach_fragen(&vault, &ids);
        return vorbereitung::messen::abgeben_fragen(
            &vault, &id, &thema, &vorlagen, &antworten, jetzt,
        )
        .map_err(|e| e.to_string());
    }
    vorbereitung::messen::abgeben(&vault, &id, &thema, &antworten, jetzt).map_err(|e| e.to_string())
}

#[allow(clippy::too_many_arguments)]
async fn messen_feynman_pruefen_von<F, Fut>(
    state: &AppState,
    thema: &str,
    thema_titel: &str,
    punkte: Vec<vorbereitung::messen::FeynmanPunkt>,
    erklaerung: &str,
    skizze: Option<&str>,
    ki_pruefen: F,
) -> Result<vorbereitung::messen::FeynmanPruefung, String>
where
    F: FnOnce(Vault, String, Vec<vorbereitung::messen::FeynmanPunkt>, String) -> Fut,
    Fut: std::future::Future<Output = Result<vorbereitung::messen::FeynmanPruefung, String>>,
{
    let vault = aktueller_vault(state)?;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    let jetzt = Local::now().fixed_offset();
    let kombiniert =
        vorbereitung::explain_draw::kombiniere_erklaerung_und_skizze(erklaerung, skizze);
    let ids: Vec<&str> = punkte.iter().map(|p| p.id.as_str()).collect();
    let autoritativ = if !ids.is_empty()
        && ids
            .iter()
            .all(|i| i.starts_with(vorbereitung::messen::FACH_PRAEFIX))
    {
        hole_fach_fragen(&vault, &ids)
    } else {
        lern_core::einstufung::fragen(&vault, thema, jetzt)
            .map(|e| {
                e.fragen
                    .into_iter()
                    .filter(|f| ids.contains(&f.id.as_str()))
                    .collect()
            })
            .unwrap_or_default()
    };
    let gepruefte_punkte = if !autoritativ.is_empty() {
        vorbereitung::messen::feynman_punkte(&autoritativ)
    } else {
        punkte
    };
    let vault_pruef = vault.clone();
    let ergebnis = ki_pruefen(
        vault,
        thema_titel.to_string(),
        gepruefte_punkte.clone(),
        kombiniert.clone(),
    )
    .await;
    crate::pruefung::pruefe_tutor_nicht_stumm(&vault_pruef)?;
    match ergebnis {
        Ok(r) => Ok(r),
        Err(_) => Ok(vorbereitung::messen::feynman_pruefen_lokal(
            &gepruefte_punkte,
            &kombiniert,
        )),
    }
}

/// MS1803: evaluates a Feynman explanation on factual content against the concrete checkpoints
/// via the fast model, falling back to local domain-concept checking when offline/unconfigured.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tutor_messen_feynman_pruefen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    thema: String,
    thema_titel: String,
    punkte: Vec<vorbereitung::messen::FeynmanPunkt>,
    erklaerung: String,
    skizze: Option<String>,
) -> Result<vorbereitung::messen::FeynmanPruefung, String> {
    messen_feynman_pruefen_von(
        &state,
        &thema,
        &thema_titel,
        punkte,
        &erklaerung,
        skizze.as_deref(),
        |vault, titel, geprueft, kombiniert| async move {
            messen_feynman_mit_ki(&app, &tutor, &vault, &titel, &geprueft, &kombiniert).await
        },
    )
    .await
}

/// MS1803: logs a content-evaluated Feynman check as `vb_messung` lines for run `id`.
#[tauri::command]
pub async fn tutor_messen_feynman_abgeben(
    state: State<'_, AppState>,
    id: String,
    thema: String,
    erklaerung: String,
    pruefung: vorbereitung::messen::FeynmanPruefung,
    skizze: Option<String>,
) -> Result<vorbereitung::messen::MessErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = Local::now().fixed_offset();
    let kombiniert = vorbereitung::explain_draw::kombiniere_erklaerung_und_skizze(
        &erklaerung,
        skizze.as_deref(),
    );
    let ids: Vec<&str> = pruefung.punkte.iter().map(|p| p.frage.as_str()).collect();
    let vorlagen = if !ids.is_empty()
        && ids
            .iter()
            .all(|i| i.starts_with(vorbereitung::messen::FACH_PRAEFIX))
    {
        hole_fach_fragen(&vault, &ids)
    } else {
        lern_core::einstufung::fragen(&vault, &thema, jetzt)
            .map_err(|e| e.to_string())?
            .fragen
    };
    vorbereitung::messen::abgeben_feynman(
        &vault,
        &id,
        &thema,
        &vorlagen,
        &kombiniert,
        &pruefung,
        jetzt,
    )
    .map_err(|e| e.to_string())
}

/// The runs the header brings back after a start or a reload, newest first (VH1).
/// Free background questions (`Was::Frage`) answer directly into the free chat and carry no lesson plan.
fn offene_vorbereitungen(
    vault: &Vault,
    prozess: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<vorbereitung::Vorbereitung>, String> {
    Ok(vorbereitung::offene(vault, prozess, jetzt)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|v| v.was != Was::Frage)
        .collect())
}

#[tauri::command]
pub async fn tutor_vorbereitungen(
    state: State<'_, AppState>,
) -> Result<Vec<vorbereitung::Vorbereitung>, String> {
    let vault = aktueller_vault(&state)?;
    offene_vorbereitungen(&vault, prozess(), Local::now().fixed_offset())
}

/// He put run `id` away („Abbrechen“, or the window closed without Go).
#[tauri::command]
pub async fn tutor_vorbereitung_weg(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    lauf_weg(&vault, Some(&id));
    lauf_beenden(&id);
    Ok(())
}

/// BG1: round `id` on `brett`, begun `seit` (RFC 3339), became a bigger preparation.
#[tauri::command]
pub async fn tutor_halt_beginne(
    state: State<'_, AppState>,
    id: String,
    brett: String,
    seit: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = Local::now().fixed_offset();
    let seit = DateTime::parse_from_rfc3339(&seit).unwrap_or(jetzt);
    vorbereitung::halt::beginne(&vault, &id, &brett, prozess(), seit, jetzt)
        .map_err(|e| e.to_string())
}

/// BG1: the round ended, with its error if it failed.
#[tauri::command]
pub async fn tutor_halt_ende(
    state: State<'_, AppState>,
    id: String,
    fehler: Option<String>,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    vorbereitung::halt::ende(&vault, &id, fehler.as_deref(), Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// BG1: „Start“, „Nochmal“ or a new question took the frame.
#[tauri::command]
pub async fn tutor_halt_weg(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    vorbereitung::halt::weg(&vault, &id, Local::now().fixed_offset()).map_err(|e| e.to_string())
}

/// BG1: the frame that still waits, after a start or a reload.
#[tauri::command]
pub async fn tutor_halt_offen(
    state: State<'_, AppState>,
) -> Result<Option<vorbereitung::halt::Halt>, String> {
    let vault = aktueller_vault(&state)?;
    vorbereitung::halt::offen(&vault, prozess(), Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// Preparations in flight. The live mode reads it: a preparation takes minutes in which nobody
/// speaks, and that silence must not switch it off (LW2).
static VORBEREITUNGEN: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Held while a lesson or exercise is prepared; dropping it, also on an error or a cancel, ends it.
pub(crate) struct Vorbereitung(());

impl Vorbereitung {
    pub(crate) fn beginnt() -> Self {
        VORBEREITUNGEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Vorbereitung(())
    }
}

impl Drop for Vorbereitung {
    fn drop(&mut self) {
        VORBEREITUNGEN.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

pub(crate) fn vorbereitung_laeuft() -> bool {
    VORBEREITUNGEN.load(std::sync::atomic::Ordering::SeqCst) > 0
}

/// L6 (#1101): no connection limits a whole preparation; the subscription only ends after ten
/// minutes without a line, the API key after its rounds. The spinner must not turn for ever.
pub(crate) const VORBEREITEN_FRIST: std::time::Duration = std::time::Duration::from_secs(20 * 60);

/// `runde`, or after `frist` the round is ended (`abbrechen` stops a `claude` still running) and
/// he reads why, the window adds „Drück noch einmal Los.“
pub(crate) async fn bis_frist<T>(
    frist: std::time::Duration,
    runde: impl std::future::Future<Output = Result<T, String>>,
    abbrechen: impl FnOnce(),
) -> Result<T, String> {
    match tokio::time::timeout(frist, runde).await {
        Ok(a) => a,
        Err(_) => {
            abbrechen();
            Err(format!(
                "Der Tutor ist nach {} Minuten nicht fertig geworden; ich habe abgebrochen.",
                frist.as_secs() / 60
            ))
        }
    }
}

/// BG2: what the tutor says when a free question goes to the background, or nothing when the
/// question stays in the conversation. The core decides by the words; the app only reads it.
#[tauri::command]
pub fn tutor_hintergrund_ansage(frage: String) -> Option<String> {
    vorbereitung::hintergrund_ansage(&frage).map(str::to_string)
}

struct FreiVorbereitungLauf {
    tutor: Arc<TutorState>,
    abbruch: tokio::sync::watch::Sender<bool>,
}

/// BG2 (#1747): running free background preparations (`Was::Frage`) tracked apart from lessons/
/// exercises so `tutor_frei_abbrechen` stops only free runs without disturbing `Was::Lektion`.
static FREIE_LAEUFE: LazyLock<Mutex<HashMap<String, Arc<FreiVorbereitungLauf>>>> =
    LazyLock::new(Default::default);

fn frei_lauf_registrieren(id: &str, tutor: &Arc<TutorState>) -> Arc<FreiVorbereitungLauf> {
    let (abbruch, _) = tokio::sync::watch::channel(false);
    let eintrag = Arc::new(FreiVorbereitungLauf {
        tutor: Arc::clone(tutor),
        abbruch,
    });
    FREIE_LAEUFE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.to_string(), Arc::clone(&eintrag));
    eintrag
}

fn frei_lauf_entfernen(id: &str) {
    FREIE_LAEUFE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(id);
}

/// Signals one free background preparation (or all running ones when `id` is `None`) to stop.
pub(crate) fn frei_vorbereitungen_abbrechen(id: Option<&str>) -> bool {
    let ziele: Vec<Arc<FreiVorbereitungLauf>> = {
        let alle = FREIE_LAEUFE.lock().unwrap_or_else(|e| e.into_inner());
        match id {
            Some(id) => alle.get(id).cloned().into_iter().collect(),
            None => alle.values().cloned().collect(),
        }
    };
    if ziele.is_empty() {
        return false;
    }
    for lauf in ziele {
        lauf.abbruch.send_replace(true);
        tutor_abbrechen_nicht_blockierend(&lauf.tutor);
    }
    true
}

/// Stops all running background preparations (free and lesson/exercise) and clears cached placement
/// questions on vault switch, restore, or app exit.
pub(crate) fn alle_beenden() {
    let freie: Vec<_> = FREIE_LAEUFE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .drain()
        .map(|(_, v)| v)
        .collect();
    for lauf in freie {
        lauf.abbruch.send_replace(true);
        tutor_abbrechen_nicht_blockierend(&lauf.tutor);
    }
    let laeufe: Vec<_> = LAEUFE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .drain()
        .map(|(_, t)| t)
        .collect();
    for t in laeufe {
        tutor_abbrechen_nicht_blockierend(&t);
    }
    FACH_FRAGEN
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
}

struct FreiLaufGuard {
    lauf_id: String,
    vault_lauf: Option<(Vault, String)>,
}

impl FreiLaufGuard {
    fn neu(vault: &Vault, lauf_id: &str, id: Option<&str>) -> Self {
        Self {
            lauf_id: lauf_id.to_string(),
            vault_lauf: id.map(|id| (vault.clone(), id.to_string())),
        }
    }

    fn nimm(&mut self) {
        self.vault_lauf = None;
        frei_lauf_entfernen(&self.lauf_id);
    }
}

impl Drop for FreiLaufGuard {
    fn drop(&mut self) {
        frei_lauf_entfernen(&self.lauf_id);
        if let Some((vault, id)) = self.vault_lauf.take() {
            lauf_weg(&vault, Some(&id));
            lauf_beenden(&id);
        }
    }
}

async fn frei_vorbereitung_ausfuehren(
    frist: std::time::Duration,
    tutor: &TutorState,
    abbruch: &mut tokio::sync::watch::Receiver<bool>,
    runde: impl std::future::Future<Output = Result<FreiErgebnis, String>>,
) -> Result<FreiErgebnis, String> {
    if *abbruch.borrow() {
        tutor_abbrechen_nicht_blockierend(tutor);
        return Err(crate::tutor_frei::ABGEBROCHEN.into());
    }
    let abbrechbar = async {
        tokio::select! {
            r = runde => r,
            Ok(_) = abbruch.wait_for(|&v| v) => {
                tutor_abbrechen_nicht_blockierend(tutor);
                Err(crate::tutor_frei::ABGEBROCHEN.into())
            }
        }
    };
    bis_frist(frist, abbrechbar, || {
        tutor_abbrechen_nicht_blockierend(tutor)
    })
    .await
}

#[allow(clippy::too_many_arguments)]
fn frei_vorbereitung_abschliessen(
    vault: &Vault,
    offen: &TutorState,
    stand: u64,
    seit: DateTime<FixedOffset>,
    frage: &str,
    lauf: &Lauf,
    id: Option<&str>,
    r: &Result<FreiErgebnis, String>,
) -> Result<(), String> {
    lauf.ende(vault, r);
    let gemerkt = if let Ok(a) = r {
        crate::tutor_frei::merke(
            offen,
            vault,
            stand,
            seit,
            &format!("Fertig: {frage}"),
            &a.text,
            &a.meldung.gewaehlt,
            &a.meldung.aufwand,
            None,
        )
    } else {
        Ok(())
    };
    // The answer is in his talk now (or failed); nothing reads the run's own state any more.
    lauf_weg(vault, id);
    if let Some(id) = id {
        lauf_beenden(id);
    }
    gemerkt
}

/// #2005: snapshots the open chat history into a free background run's tutor state so the
/// background model continues seamlessly without writing back into the open chat's log.
fn frei_verlauf_uebernehmen(offen: &TutorState, tutor: &TutorState) {
    let snapshot = offen.frei.lock().unwrap_or_else(|e| e.into_inner()).clone();
    *tutor.frei.lock().unwrap_or_else(|e| e.into_inner()) = snapshot;
    tutor.frei_stand.store(
        crate::tutor_frei::KEIN_CHAT,
        std::sync::atomic::Ordering::SeqCst,
    );
}

/// BG2: a bigger free question, answered in a run of its own (own chat, own slot, as a lesson's
/// preparation), so the free tutor stays free to talk. The run is logged like any preparation
/// (`vb_*`), so the header's list shows „bereitet vor“ and it outlives a reload. What he builds
/// lands as tiles through the tutor's tools, the answer comes back here.
#[tauri::command]
pub async fn tutor_frei_vorbereiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    frage: String,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
    vorbereitung: Option<String>,
    offen: State<'_, TutorState>,
) -> Result<FreiErgebnis, String> {
    let _laeuft = Vorbereitung::beginnt();
    let vault = aktueller_vault(&state)?;
    let id = vorbereitung.clone();
    let lauf_id = id
        .clone()
        .unwrap_or_else(|| lern_core::Id::new().to_string());
    let tutor = lauf_tutor(vorbereitung.as_deref());
    let eintrag = frei_lauf_registrieren(&lauf_id, &tutor);
    let mut abbruch = eintrag.abbruch.subscribe();
    let mut schutz = FreiLaufGuard::neu(&vault, &lauf_id, id.as_deref());
    // #2005: snapshot before the announcement is appended so the background run sees the prior
    // conversation without duplicating the new question.
    frei_verlauf_uebernehmen(&offen, &tutor);
    // The talk he has open gets the announcement now and the answer later, so both stay in it and
    // the tutor knows them on his next turn (a reload of the chat shows the same).
    let stand = offen.frei_stand.load(std::sync::atomic::Ordering::SeqCst);
    let seit = Local::now().fixed_offset();
    crate::tutor_frei::merke(
        &offen,
        &vault,
        stand,
        seit,
        &frage,
        vorbereitung::HINTERGRUND_ANSAGE,
        "kern",
        "-",
        None,
    )?;
    let lauf = Lauf::beginnt(
        &vault,
        vorbereitung,
        Was::Frage,
        &serde_json::json!({ "frage": frage }),
    )?;
    let runde = frage_runde(
        app,
        state,
        &tutor,
        frage.clone(),
        kontext,
        kanal,
        true,
        Zweck::Vorbereiten,
    );
    let r = frei_vorbereitung_ausfuehren(VORBEREITEN_FRIST, &tutor, &mut abbruch, runde).await;
    schutz.nimm();
    frei_vorbereitung_abschliessen(
        &vault,
        &offen,
        stand,
        seit,
        &frage,
        &lauf,
        id.as_deref(),
        &r,
    )?;
    r
}

pub(crate) fn vorbereitungs_chat(tutor: &TutorState) -> Option<String> {
    let chat = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
    chat.id().map(|i| i.to_string())
}

/// „Go“: always a new whiteboard with the plan, opened, its chat the one of the preparation, so
/// the pages read there reach the lesson. `chat` is the one `tutor_lektion_vorbereiten` gave.
/// The first `tutor_lektion_weiter` starts step one.
#[tauri::command]
pub async fn tutor_lektion_go(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    wunsch: LektionWunsch,
    plan: LektionPlan,
    chat: Option<String>,
    vorbereitung: Option<String>,
) -> Result<Begonnen, String> {
    let vault = aktueller_vault(&state)?;
    let belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let seit = Local::now().fixed_offset();
    let b = plan::beginne(&vault, &wunsch, &plan, seit).map_err(|e| e.to_string())?;
    state.prefetch.invalidiere(&b.kopf.id);
    uebernimm_chat(&tutor, &vault, vorbereitung.as_deref(), chat.as_deref())?;
    if !nimm_vorbereitung_mit(&tutor, &vault, &b.kopf.id, chat.as_deref(), seit)? {
        drop(belegt);
        whiteboard_oeffnen(state, tutor, b.kopf.id.clone()).await?;
    }
    lauf_weg(&vault, vorbereitung.as_deref());
    Ok(b)
}

/// The running chat becomes the new board's chat, only if it is still the preparation's (`von`;
/// Runde 2, S1: an old chat opened in between stays its own). Whether it did; if not, Go opens
/// the board with a chat of its own.
pub(crate) fn nimm_vorbereitung_mit(
    tutor: &TutorState,
    vault: &Vault,
    brett: &str,
    von: Option<&str>,
    seit: DateTime<FixedOffset>,
) -> Result<bool, String> {
    let mut chat = tutor.frei.lock().unwrap_or_else(|e| e.into_inner());
    let id = chat.id().map(|i| i.to_string());
    if id.is_none() || id.as_deref() != von {
        return Ok(false);
    }
    chat.zum_neuen_whiteboard(vault, seit)
        .map_err(|e| e.to_string())?;
    let gebunden = FreiChat::zum_brett(vault, brett).map_err(|e| e.to_string())?;
    Ok(gebunden.id() == chat.id())
}

/// „Weiter“ in a lesson: the core moves to the next dot (or ends the plan), the tutor explains it.
/// With `nochmal` after a round that failed: the same dot again, nothing written (M2).
#[tauri::command]
pub async fn tutor_lektion_weiter(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    nochmal: bool,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    if !nochmal {
        if let Ok(Some((key, _))) = crate::tutor_prefetch::schluessel_fuer(&vault, &tutor, &brett) {
            if let Some(hit) = state.prefetch.hole_oder_join(&key).await {
                let index_extern_aktuell = state
                    .such_index
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_some();
                let erg = crate::tutor_prefetch::committen(
                    Some(&app),
                    &vault,
                    &tutor,
                    &brett,
                    &kontext,
                    Some(&kanal),
                    hit,
                    index_extern_aktuell,
                    Local::now().fixed_offset(),
                )?;
                crate::tutor_prefetch::anstossen(app, brett, kontext);
                return Ok(erg);
            }
        }
    }
    state.prefetch.invalidiere(&brett);
    let auftrag = match nochmal {
        true => plan::nochmal(&vault, &brett),
        false => plan::weiter(&vault, &brett, Local::now().fixed_offset()),
    }
    .map_err(|e| e.to_string())?;
    let app_nach = app.clone();
    let kontext_nach = kontext.clone();
    let erg = frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await?;
    crate::tutor_prefetch::anstossen(app_nach, brett, kontext_nach);
    Ok(erg)
}

/// Enter on „daraus mache ich drei Schritte“ in free mode (test point 12): the tutor's answer
/// becomes the plan of the open board, the plan's ID comes back. Then `tutor_lektion_weiter`.
#[tauri::command]
pub async fn tutor_plan_frei(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    text: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    state.prefetch.invalidiere(&brett);
    let id = plan::plan_frei(&vault, &brett, &text, Local::now().fixed_offset())
        .map_err(|e| e.to_string())?;
    *tutor
        .vorschlag_brett
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = None;
    Ok(id)
}

/// „Weiter“ into the next section of a prepared lesson (0.8.9, H5) without the model: the dots
/// run past the parts of the step that was played to the next step, which is begun. Its index,
/// or `None` when no step is left: then the model's „Weiter“ ends the lesson as before.
pub(crate) fn abschnitt_weiter(
    vault: &Vault,
    brett: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<usize>, String> {
    loop {
        let Some(st) = plan::stand(vault, brett).map_err(|e| e.to_string())? else {
            return Err("Auf diesem Whiteboard läuft keine Lektion.".into());
        };
        let jetzt_bei = st
            .schritte
            .iter()
            .position(|s| s.stand == TutorPlanStand::Aktuell);
        let teil_offen = jetzt_bei.is_some_and(|i| {
            st.schritte[i]
                .teile
                .iter()
                .any(|t| t.stand == TutorPlanStand::Kommend)
        });
        let neu = st
            .schritte
            .iter()
            .position(|s| s.stand == TutorPlanStand::Kommend);
        if st.fertig || (!teil_offen && neu.is_none()) {
            return Ok(None);
        }
        // The order for the dot is the model's; played from the section, nobody reads it.
        plan::weiter(vault, brett, jetzt).map_err(|e| e.to_string())?;
        if !teil_offen {
            return Ok(neu);
        }
    }
}

#[tauri::command]
pub async fn tutor_lektion_abschnitt(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<usize>, String> {
    state.prefetch.invalidiere(&brett);
    abschnitt_weiter(
        &aktueller_vault(&state)?,
        &brett,
        Local::now().fixed_offset(),
    )
}

/// The dots of the bar on a board (test point 3); `None` without a plan, or while a fresh plan
/// proposal waits for Enter/rejection on `brett` (Z4-K, item 5).
fn plan_stand(vault: &Vault, tutor: &TutorState, brett: &str) -> Result<Option<PlanStand>, String> {
    if tutor
        .vorschlag_brett
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_deref()
        == Some(brett)
    {
        return Ok(None);
    }
    plan::stand(vault, brett).map_err(|e| e.to_string())
}

/// The dots of the bar on a board (test point 3); `None` without a plan.
#[tauri::command]
pub async fn tutor_lektion_stand(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
) -> Result<Option<PlanStand>, String> {
    let vault = aktueller_vault(&state)?;
    plan_stand(&vault, &tutor, &brett)
}

/// The lesson the tutor started in the chat (Z2b-K, Z-E1), for the window: the last
/// `wb_lektion_start` with no lesson begun after it. The app hears of it through the event of
/// the log (`brett::VERLAUF_EREIGNIS`).
#[tauri::command]
pub async fn tutor_lektion_im_chat(
    state: State<'_, AppState>,
) -> Result<Option<LektionImChat>, String> {
    let vault = aktueller_vault(&state)?;
    plan::lektion_im_chat(&vault).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_preparation_runs_until_its_guard_is_dropped() {
        let a = Vorbereitung::beginnt();
        let b = Vorbereitung::beginnt();
        assert!(vorbereitung_laeuft());
        drop(a);
        assert!(vorbereitung_laeuft(), "the other one still runs");
        drop(b);
    }
    use crate::tutor_frei::merke;
    use lern_core::dateien;
    use std::sync::atomic::Ordering;

    static LAEUFE_TEST_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

    /// L6 (#1101): a preparation that does not end is stopped after its time, with a sentence
    /// for him; one in time is left alone.
    #[test]
    fn a_preparation_past_its_time_is_stopped_with_a_plain_sentence() {
        let kurz = std::time::Duration::from_millis(20);
        let gestoppt = std::cell::Cell::new(false);
        let e = tauri::async_runtime::block_on(bis_frist(
            kurz,
            std::future::pending::<Result<(), String>>(),
            || gestoppt.set(true),
        ))
        .unwrap_err();
        assert!(gestoppt.get());
        assert_eq!(
            e,
            "Der Tutor ist nach 0 Minuten nicht fertig geworden; ich habe abgebrochen."
        );
        let gestoppt = std::cell::Cell::new(false);
        let ok =
            tauri::async_runtime::block_on(bis_frist(kurz, async { Ok(7) }, || gestoppt.set(true)));
        assert_eq!(ok, Ok(7));
        assert!(!gestoppt.get());
    }

    /// M1: what the preparation read (its exchange in the chat) is the lesson's chat after Go.
    #[test]
    fn go_carries_the_chat_of_the_preparation_over_to_the_new_board() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", dateien::Schalter::Cortex, true).unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(serde_json::json!({
            "cortex": "T3", "was": "Gauß",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}}))
        .unwrap();
        let plan = plan::plan_aus("Titel: Gauß\n1. Fluss").unwrap();
        let jetzt = || Local::now().fixed_offset();

        // Nothing in the running chat: nothing to carry, Go opens the board as before.
        let t = TutorState::default();
        let b = plan::beginne(&v, &wunsch, &plan, jetzt()).unwrap();
        assert!(!nimm_vorbereitung_mit(&t, &v, &b.kopf.id, None, jetzt()).unwrap());

        let stand = t.frei_stand.load(Ordering::SeqCst);
        merke(
            &t,
            &v,
            stand,
            jetzt(),
            "Bereite vor … [Seite 12] Gauß",
            "Titel: Gauß",
            "m",
            "a",
            None,
        )
        .unwrap();
        let vorbereitet = vorbereitungs_chat(&t);
        assert!(vorbereitet.is_some());

        // Runde 2, S1: another chat running at Go (an old one opened from the list) stays out.
        let seit = jetzt();
        let b = plan::beginne(&v, &wunsch, &plan, seit).unwrap();
        let fremd = Some(lern_core::Id::new().to_string());
        assert!(!nimm_vorbereitung_mit(&t, &v, &b.kopf.id, fremd.as_deref(), seit).unwrap());
        assert!(FreiChat::zum_brett(&v, &b.kopf.id)
            .unwrap()
            .verlauf()
            .is_empty());

        let seit = jetzt();
        let b = plan::beginne(&v, &wunsch, &plan, seit).unwrap();
        assert!(nimm_vorbereitung_mit(&t, &v, &b.kopf.id, vorbereitet.as_deref(), seit).unwrap());
        let chat = FreiChat::zum_brett(&v, &b.kopf.id).unwrap();
        assert!(chat.verlauf()[0].frage.contains("[Seite 12]"));
    }

    /// VH2: two preparations hold a chat each, none is the chat he has open; Go of one takes only
    /// its own chat over, the other stays apart.
    #[test]
    fn preparations_have_chats_of_their_own_and_go_takes_only_its_own() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = || Local::now().fixed_offset();
        let (a, b) = (lauf_tutor(Some("vh2-a")), lauf_tutor(Some("vh2-b")));
        assert!(Arc::ptr_eq(&a, &lauf_tutor(Some("vh2-a"))));
        assert!(!Arc::ptr_eq(&a, &b));
        for (t, frage) in [(&a, "Seite 1"), (&b, "Seite 2")] {
            let stand = t.frei_stand.load(Ordering::SeqCst);
            merke(t, &v, stand, jetzt(), frage, "Titel", "m", "a", None).unwrap();
        }
        let (chat_a, chat_b) = (vorbereitungs_chat(&a), vorbereitungs_chat(&b));
        assert!(chat_a.is_some() && chat_a != chat_b);

        let offen = TutorState::default();
        uebernimm_chat(&offen, &v, Some("vh2-a"), chat_a.as_deref()).unwrap();
        assert_eq!(vorbereitungs_chat(&offen), chat_a);
        // The other run is untouched, and a stop reaches only it.
        assert_eq!(vorbereitungs_chat(&b), chat_b);
        lauf_beenden("vh2-b");
        assert!(!Arc::ptr_eq(&b, &lauf_tutor(Some("vh2-b"))));
        lauf_beenden("vh2-b");
        // A chat that is not the run's: nothing is taken.
        let anders = TutorState::default();
        let fremd = Some(lern_core::Id::new().to_string());
        let c = lauf_tutor(Some("vh2-c"));
        uebernimm_chat(&anders, &v, Some("vh2-c"), fremd.as_deref()).unwrap();
        assert!(vorbereitungs_chat(&anders).is_none());
        drop(c);
        lauf_beenden("vh2-c");
    }

    /// H5: „Weiter“ of a played section runs past the parts of its step and begins the next step;
    /// after the last one it gives `None` and writes nothing, the model's „Weiter“ ends the lesson.
    #[test]
    fn a_section_weiter_begins_the_next_step_past_the_parts() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(serde_json::json!({
            "was": "Gauß",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}}))
        .unwrap();
        let plan =
            plan::plan_aus("Titel: Gauß\n1. Fluss\n   - Hülle\n   - Deckel\n2. Feld").unwrap();
        let jetzt = Local::now().fixed_offset();
        let b = plan::beginne(&v, &wunsch, &plan, jetzt).unwrap();
        let aktuell = || {
            let st = plan::stand(&v, &b.kopf.id).unwrap().unwrap();
            let s = st
                .schritte
                .iter()
                .position(|s| s.stand == TutorPlanStand::Aktuell);
            let t = s.and_then(|s| {
                st.schritte[s]
                    .teile
                    .iter()
                    .position(|t| t.stand == TutorPlanStand::Aktuell)
            });
            (s, t)
        };
        assert_eq!(abschnitt_weiter(&v, &b.kopf.id, jetzt), Ok(Some(0)));
        assert_eq!(aktuell(), (Some(0), Some(0)));
        assert_eq!(abschnitt_weiter(&v, &b.kopf.id, jetzt), Ok(Some(1)));
        assert_eq!(aktuell(), (Some(1), None));
        assert_eq!(abschnitt_weiter(&v, &b.kopf.id, jetzt), Ok(None));
        assert!(!plan::stand(&v, &b.kopf.id).unwrap().unwrap().fertig);
    }

    /// Review #566, finding 1: the kind comes only from what he types, never from the core's
    /// order for a step, even when its words would name one.
    #[test]
    fn a_step_of_the_lesson_forces_no_kind() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(serde_json::json!({
            "was": "Gauß",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}}))
        .unwrap();
        let plan = plan::plan_aus("Titel: Gauß\n1. Rechne den Fluss").unwrap();
        let jetzt = Local::now().fixed_offset();
        let b = plan::beginne(&v, &wunsch, &plan, jetzt).unwrap();
        let auftrag = plan::weiter(&v, &b.kopf.id, jetzt).unwrap();
        assert!(
            lern_core::bretter::arten::aus_auftrag(&auftrag).is_some(),
            "{auftrag}"
        );
        assert_eq!(crate::tutor_frei::getippt(&auftrag, false), "");
        assert_eq!(crate::tutor_frei::getippt("Rechne!", true), "Rechne!");
    }

    /// Z4-K, item 5: a proposal over a running lesson hides the old plan from `plan_stand` so the
    /// proposal card appears, without ending the lesson in the log. Rejecting it brings the old
    /// lesson back; accepting it via `plan_frei` ends the old lesson and starts the new free plan.
    #[test]
    fn proposal_hides_running_lesson_without_ending_it_until_accepted() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(serde_json::json!({
            "was": "Gauß",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}}))
        .unwrap();
        let lektion = plan::plan_aus("Titel: Gauß\n1. Fluss\n2. Anwendung").unwrap();
        let jetzt = Local::now().fixed_offset();
        let b = plan::beginne(&v, &wunsch, &lektion, jetzt).unwrap();
        plan::weiter(&v, &b.kopf.id, jetzt).unwrap();

        let t = TutorState::default();
        assert_eq!(
            plan_stand(&v, &t, &b.kopf.id).unwrap().unwrap().plan,
            b.plan
        );

        // Proposal arrives: `plan_stand` returns `None` (so frontend `planDran` becomes
        // `"vorschlag"`), while the log still has the old lesson running (`fertig == false`).
        *t.vorschlag_brett.lock().unwrap() = Some(b.kopf.id.clone());
        assert!(plan_stand(&v, &t, &b.kopf.id).unwrap().is_none());
        assert!(!plan::stand(&v, &b.kopf.id).unwrap().unwrap().fertig);

        // Proposal rejected (next round clears `vorschlag_brett`): old lesson is still running
        // and continues at step 2.
        *t.vorschlag_brett.lock().unwrap() = None;
        let zurueck = plan_stand(&v, &t, &b.kopf.id).unwrap().unwrap();
        assert_eq!(zurueck.plan, b.plan);
        assert!(!zurueck.fertig);
        let schritt2 = plan::weiter(&v, &b.kopf.id, jetzt).unwrap();
        assert!(
            schritt2.contains("Schritt 2 von 2: „Anwendung“"),
            "{schritt2}"
        );

        // Proposal arrives again and is accepted: `plan_frei` ends the old lesson and clears flag.
        *t.vorschlag_brett.lock().unwrap() = Some(b.kopf.id.clone());
        let neu = plan::plan_frei(
            &v,
            &b.kopf.id,
            "Daraus mache ich 2 Schritte:\n1. Idee\n2. Rechnung\nPasst das?",
            jetzt,
        )
        .unwrap();
        *t.vorschlag_brett.lock().unwrap() = None;
        let nach = plan_stand(&v, &t, &b.kopf.id).unwrap().unwrap();
        assert_eq!(nach.plan, neu);
        assert_eq!(nach.ablauf, "frei");
        assert!(!nach.fertig);
    }

    /// #1745: free background questions (`Was::Frage`) log a `FreiErgebnis` without `.plan` and
    /// must be cleaned up on finish and never returned as open lesson/exercise preparations.
    #[test]
    fn free_background_questions_are_cleaned_up_and_never_returned_as_open_preparations() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();

        let frage_id = lern_core::Id::new().to_string();
        let lektion_id = lern_core::Id::new().to_string();
        let _tutor_slot = lauf_tutor(Some(&frage_id));
        let lauf_frage = Lauf::beginnt(
            &v,
            Some(frage_id.clone()),
            Was::Frage,
            &serde_json::json!({ "frage": "Erklär die Theorie" }),
        )
        .unwrap();
        let _lauf_lektion = Lauf::beginnt(
            &v,
            Some(lektion_id.clone()),
            Was::Lektion,
            &serde_json::json!({ "was": "Gauß" }),
        )
        .unwrap();

        // While running (or even if left behind with a FreiErgebnis), Was::Frage is excluded.
        let ergebnis = FreiErgebnis {
            text: "Antwort".into(),
            karten: vec![],
            vorhaben: vec![],
            warnungen: vec![],
            abgelehnt: false,
            kosten_usd: 0.0,
            meldung: lern_core::modellmeldung::melde("test", "normal", None),
            stop_grund: None,
        };
        lauf_frage.ende(&v, &Ok(ergebnis.clone()));
        let offene = offene_vorbereitungen(&v, prozess(), jetzt).unwrap();
        assert_eq!(offene.len(), 1);
        assert_eq!(offene[0].id, lektion_id);
        assert_eq!(offene[0].was, Was::Lektion);

        // Completing the free background preparation removes its `vb_*` run and releases its tutor slot.
        let t = TutorState::default();
        let stand = t.frei_stand.load(Ordering::SeqCst);
        frei_vorbereitung_abschliessen(
            &v,
            &t,
            stand,
            jetzt,
            "Erklär die Theorie",
            &lauf_frage,
            Some(&frage_id),
            &Ok(ergebnis),
        )
        .unwrap();
        assert!(vorbereitung::offene(&v, prozess(), jetzt)
            .unwrap()
            .iter()
            .all(|o| o.id != frage_id));
        assert!(!Arc::ptr_eq(&_tutor_slot, &lauf_tutor(Some(&frage_id))));
        lauf_beenden(&frage_id);

        // Even on failure, `frei_vorbereitung_abschliessen` puts the `Was::Frage` run away.
        let err_id = lern_core::Id::new().to_string();
        let lauf_err = Lauf::beginnt(
            &v,
            Some(err_id.clone()),
            Was::Frage,
            &serde_json::json!({ "frage": "Noch eins" }),
        )
        .unwrap();
        frei_vorbereitung_abschliessen(
            &v,
            &t,
            stand,
            jetzt,
            "Noch eins",
            &lauf_err,
            Some(&err_id),
            &Err("Abgebrochen".into()),
        )
        .unwrap();
        assert!(vorbereitung::offene(&v, prozess(), jetzt)
            .unwrap()
            .iter()
            .all(|o| o.id != err_id));
    }

    /// #1747: cancelling a free background preparation (`Was::Frage`) stops its pending future,
    /// clears `FREIE_LAEUFE`/`LAEUFE`/`vb_*`, and leaves unrelated lesson runs in `LAEUFE` intact.
    #[test]
    fn free_background_preparation_can_be_cancelled_while_leaving_lessons_untouched() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();

        let bg_id = lern_core::Id::new().to_string();
        let lektion_id = lern_core::Id::new().to_string();
        let bg_tutor = lauf_tutor(Some(&bg_id));
        let lektion_tutor = lauf_tutor(Some(&lektion_id));
        let mut bg_rx = bg_tutor.frei_abbruch.subscribe();
        let mut lektion_rx = lektion_tutor.frei_abbruch.subscribe();

        let lauf = Lauf::beginnt(
            &v,
            Some(bg_id.clone()),
            Was::Frage,
            &serde_json::json!({ "frage": "Erkläre Feldlinien" }),
        )
        .unwrap();
        let eintrag = frei_lauf_registrieren(&bg_id, &bg_tutor);
        let mut abbruch = eintrag.abbruch.subscribe();
        let mut schutz = FreiLaufGuard::neu(&v, &bg_id, Some(&bg_id));

        let erg = tauri::async_runtime::block_on(async {
            let fut = frei_vorbereitung_ausfuehren(
                VORBEREITEN_FRIST,
                &bg_tutor,
                &mut abbruch,
                std::future::pending::<Result<FreiErgebnis, String>>(),
            );
            tokio::pin!(fut);
            assert!(frei_vorbereitungen_abbrechen(Some(&bg_id)));
            (&mut fut).await
        });
        assert_eq!(erg.as_ref().unwrap_err(), crate::tutor_frei::ABGEBROCHEN);
        assert!(bg_rx.has_changed().unwrap());
        assert!(!lektion_rx.has_changed().unwrap());
        let _ = (bg_rx.borrow_and_update(), lektion_rx.borrow_and_update());

        schutz.nimm();
        let offen = TutorState::default();
        let stand = offen.frei_stand.load(Ordering::SeqCst);
        frei_vorbereitung_abschliessen(
            &v,
            &offen,
            stand,
            jetzt,
            "Erkläre Feldlinien",
            &lauf,
            Some(&bg_id),
            &erg,
        )
        .unwrap();
        assert!(!frei_vorbereitungen_abbrechen(Some(&bg_id)));
        assert!(vorbereitung::offene(&v, prozess(), jetzt)
            .unwrap()
            .iter()
            .all(|o| o.id != bg_id));
        assert!(!Arc::ptr_eq(&bg_tutor, &lauf_tutor(Some(&bg_id))));
        assert!(Arc::ptr_eq(&lektion_tutor, &lauf_tutor(Some(&lektion_id))));

        // Dropping the guard mid-flight (before completion) also cleans up Vault + registries.
        let drop_id = lern_core::Id::new().to_string();
        let drop_tutor = lauf_tutor(Some(&drop_id));
        let _drop_lauf = Lauf::beginnt(
            &v,
            Some(drop_id.clone()),
            Was::Frage,
            &serde_json::json!({ "frage": "Mit `None` abbrechen" }),
        )
        .unwrap();
        let drop_eintrag = frei_lauf_registrieren(&drop_id, &drop_tutor);
        let mut drop_abbruch = drop_eintrag.abbruch.subscribe();
        assert!(frei_vorbereitungen_abbrechen(None));
        let vor_start = tauri::async_runtime::block_on(frei_vorbereitung_ausfuehren(
            VORBEREITEN_FRIST,
            &drop_tutor,
            &mut drop_abbruch,
            std::future::pending::<Result<FreiErgebnis, String>>(),
        ));
        assert_eq!(vor_start.unwrap_err(), crate::tutor_frei::ABGEBROCHEN);
        drop(FreiLaufGuard::neu(&v, &drop_id, Some(&drop_id)));
        assert!(!frei_vorbereitungen_abbrechen(Some(&drop_id)));
        assert!(vorbereitung::offene(&v, prozess(), jetzt)
            .unwrap()
            .iter()
            .all(|o| o.id != drop_id));
        lauf_beenden(&bg_id);
        lauf_beenden(&lektion_id);
    }

    #[tokio::test]
    async fn lektion_vorbereitungsrunde_retries_empty_and_reports_stop_reason() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let wunsch: LektionWunsch = serde_json::from_value(serde_json::json!({
            "cortex": null,
            "quellen": [],
            "was": "Elektrostatik",
            "stil": { "sprache": "normal", "naehe": "genau", "genauigkeit": "normal" }
        }))
        .unwrap();

        // Empty first answer retries once and parses the returned lesson plan.
        let texte = std::cell::RefCell::new(
            ["", "Titel: Elektrostatik\n1. Gaußsches Gesetz\n   - Fluss"].into_iter(),
        );
        let (_, plan, _) = lektion_vorbereitungsrunde(&vault, &wunsch, None, "Plan".into(), |_| {
            std::future::ready(Ok(FreiErgebnis {
                text: texte.borrow_mut().next().unwrap().into(),
                abgelehnt: false,
                kosten_usd: 0.0,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: None,
            }))
        })
        .await
        .unwrap();
        assert_eq!(plan.titel, "Elektrostatik");
        assert_eq!(plan.schritte.len(), 1);

        // Both attempts empty: error carries the concrete stop reason instead of a blind empty message.
        let err = lektion_vorbereitungsrunde(&vault, &wunsch, None, "Plan".into(), |_| {
            std::future::ready(Ok(FreiErgebnis {
                text: String::new(),
                abgelehnt: false,
                kosten_usd: 0.0,
                warnungen: vec![],
                karten: vec![],
                vorhaben: vec![],
                meldung: lern_core::modellmeldung::melde("", "", None),
                stop_grund: Some("stop_reason: end_turn; 3 Runden".into()),
            }))
        })
        .await
        .unwrap_err();
        assert!(err.contains("end_turn"), "{err}");
    }

    /// AT1895: internal probe findings (e.g. overlap diagnostics) are written to the developer app
    /// log on preparation completion, while the built section remains playable so the lesson ends
    /// cleanly on Ready instead of hanging.
    #[test]
    fn probe_findings_are_logged_to_app_log_while_section_stays_playable() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();
        let plan_id = lern_core::Id::new().to_string();
        let neu = lern_core::tafeln::neu(
            &v,
            "Störungstheorie",
            lern_core::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="h0">H0</div>"#),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = lern_core::tafeln::schreiben(&v, &neu).unwrap().id;
        let schreibe = |e: serde_json::Value| {
            lern_core::bretter::protokoll::schreibe(&v, e.as_object().unwrap().clone(), jetzt)
                .unwrap();
        };
        let befund = "Schritt 3: „: Eigenzustände, Energien von“ überdeckt „H_0 + λV“.";
        schreibe(serde_json::json!({
            "art": "wb_probe",
            "plan": plan_id,
            "tafel": tafel,
            "schritte": 3,
            "teile": [{"name": "h0", "ab": 1}],
            "regler": [],
            "befunde": [{"schritt": 3, "text": befund}]
        }));
        schreibe(serde_json::json!({
            "art": "wb_abschnitt",
            "plan": plan_id,
            "punkt": 0,
            "tafel": tafel,
            "drehbuch": [{"satz": "Start.", "befehle": [{"schritt": 1}]}],
            "fragen": [{"text": "Was ist H0?", "optionen": [{"text": "Ungestört"}, {"text": "Störung"}], "richtig": [0]}],
            "formeln": []
        }));

        let st = lern_core::erklaer::stand(&v, &plan_id, 1).unwrap();
        assert_eq!(st.abschnitte.len(), 1);
        assert!(st.abschnitte[0].spielbar);

        protokolliere_probe_befunde(&v, &plan_id, 1);
        let log = lern_core::applog::letzte(&v, 5);
        assert!(
            log.iter()
                .any(|z| z.contains("Lektion Probe-Befund") && z.contains(befund)),
            "{log:?}"
        );
    }

    /// #2005: a free background question snapshots the open chat history into its run-specific
    /// tutor state before appending the background announcement, and does not write back into the
    /// open chat's vault log.
    #[test]
    fn free_background_run_snapshots_open_chat_history_without_double_writing() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();

        let offen = TutorState::default();
        let stand = offen.frei_stand.load(Ordering::SeqCst);
        crate::tutor_frei::merke(
            &offen,
            &v,
            stand,
            jetzt,
            "Was ist ein Gauß-Integral?",
            "Fluss durch eine geschlossene Fläche.",
            "test",
            "low",
            None,
        )
        .unwrap();
        crate::tutor_frei::merke(
            &offen,
            &v,
            stand,
            jetzt,
            "Und bei einer Kugel?",
            "E mal 4 pi r^2.",
            "test",
            "low",
            None,
        )
        .unwrap();

        let lauf_id = lern_core::Id::new().to_string();
        let tutor = lauf_tutor(Some(&lauf_id));
        frei_verlauf_uebernehmen(&offen, &tutor);

        // Background announcement lands only in `offen`, never in the background snapshot.
        crate::tutor_frei::merke(
            &offen,
            &v,
            stand,
            jetzt,
            "Bau mir dazu eine Erklär-Kachel",
            vorbereitung::HINTERGRUND_ANSAGE,
            "kern",
            "-",
            None,
        )
        .unwrap();

        let verlauf = tutor.frei.lock().unwrap().verlauf().to_vec();
        assert_eq!(verlauf.len(), 2);
        assert_eq!(verlauf[0].frage, "Was ist ein Gauß-Integral?");
        assert_eq!(verlauf[0].antwort, "Fluss durch eine geschlossene Fläche.");
        assert_eq!(verlauf[1].frage, "Und bei einer Kugel?");
        assert_eq!(verlauf[1].antwort, "E mal 4 pi r^2.");

        // Saving inside `frage_runde` on the background tutor must not duplicate into `offen`'s chat log.
        let chat_id = offen.frei.lock().unwrap().id().unwrap();
        let vor = FreiChat::oeffne(&v, chat_id).unwrap().verlauf().len();
        let tutor_stand = tutor.frei_stand.load(Ordering::SeqCst);
        let messung = lern_core::gefuehrt::Messung::default();
        crate::tutor_frei::merke_mit_aufruf(
            &tutor,
            &v,
            tutor_stand,
            jetzt,
            "Bau mir dazu eine Erklär-Kachel",
            "Hier ist deine Kachel.",
            "test",
            "low",
            &messung,
        )
        .unwrap();
        let nach = FreiChat::oeffne(&v, chat_id).unwrap().verlauf().len();
        assert_eq!(vor, nach);

        lauf_beenden(&lauf_id);
    }

    #[test]
    fn mit_schnell_anbieter_nutzt_eigenen_neben_slot() {
        async fn versuch(daten: &std::path::Path, tutor: &TutorState) -> Result<(), String> {
            mit_schnell_anbieter!(daten, tutor, MESSEN_MAX_TOKENS, |_a| async {
                Ok::<(), String>(())
            })
        }
        tauri::async_runtime::block_on(async {
            let daten = tempfile::tempdir().unwrap();
            let tutor = TutorState::default();
            // Busy main chat (`tutor.panel`) must NOT block the quick side slot.
            let _panel_sperre = tutor.panel.belege().unwrap();
            let err_trotz_panel = versuch(daten.path(), &tutor).await.unwrap_err();
            assert_ne!(
                err_trotz_panel,
                lern_ki_http::TutorFehler::Beschaeftigt.to_string(),
                "main panel must not block SCHNELL_SLOT"
            );
            drop(_panel_sperre);

            // Busy `SCHNELL_SLOT` itself rejects a concurrent quick call with `Beschaeftigt`.
            let _schnell_sperre = SCHNELL_SLOT.try_acquire().unwrap();
            let err = versuch(daten.path(), &tutor).await.unwrap_err();
            assert_eq!(err, lern_ki_http::TutorFehler::Beschaeftigt.to_string());
        });
    }

    #[test]
    fn alle_beenden_stoppt_alle_laufenden_vorbereitungen() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let lektion_id = lern_core::Id::new().to_string();
        let frei_id = lern_core::Id::new().to_string();

        let lektion_tutor = lauf_tutor(Some(&lektion_id));
        let lektion_rx = lektion_tutor.frei_abbruch.subscribe();

        let frei_tutor = lauf_tutor(Some(&frei_id));
        let frei_rx = frei_tutor.frei_abbruch.subscribe();
        let frei_eintrag = frei_lauf_registrieren(&frei_id, &frei_tutor);
        let frei_abbruch_rx = frei_eintrag.abbruch.subscribe();

        alle_beenden();

        assert!(lektion_rx.has_changed().unwrap());
        assert!(frei_rx.has_changed().unwrap());
        assert!(*frei_abbruch_rx.borrow());
        assert!(!Arc::ptr_eq(&lektion_tutor, &lauf_tutor(Some(&lektion_id))));
        assert!(!Arc::ptr_eq(&frei_tutor, &lauf_tutor(Some(&frei_id))));
        assert!(!frei_vorbereitungen_abbrechen(Some(&frei_id)));
        lauf_beenden(&lektion_id);
        lauf_beenden(&frei_id);
    }

    fn lektion_plan_test() -> LektionPlan {
        serde_json::from_value(serde_json::json!({
            "titel": "Elektrodynamik",
            "schritte": [
                { "titel": "Maxwell-Gleichungen", "teile": [] },
                { "titel": "Wellengleichung", "teile": [] }
            ]
        }))
        .unwrap()
    }

    fn lege_lektion_abschnitt(vault: &Vault, plan_id: &str, punkt: usize) {
        let jetzt = Local::now().fixed_offset();
        let neu = lern_core::tafeln::neu(
            vault,
            &format!("Kapitel {punkt}"),
            lern_core::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="k">K</div>"#),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = lern_core::tafeln::schreiben(vault, &neu).unwrap().id;
        let zeile = serde_json::json!({
            "art": "wb_abschnitt",
            "plan": plan_id,
            "punkt": punkt,
            "tafel": tafel,
            "drehbuch": [{"satz": "Erklärung.", "befehle": [{"schritt": 1}]}],
            "fragen": [],
            "formeln": []
        });
        lern_core::bretter::protokoll::schreibe(vault, zeile.as_object().unwrap().clone(), jetzt)
            .unwrap();
    }

    fn leeres_frei_ergebnis(kosten: f64) -> FreiErgebnis {
        FreiErgebnis {
            text: String::new(),
            abgelehnt: false,
            kosten_usd: kosten,
            warnungen: vec![],
            karten: vec![],
            vorhaben: vec![],
            meldung: lern_core::modellmeldung::melde("", "", None),
            stop_grund: None,
        }
    }

    /// LV2014: when 0 chapters were built after the plan turn, run a targeted follow-up round
    /// and succeed once at least one chapter is built.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_runs_followup_when_zero_built() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = lektion_plan_test();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_frei_ergebnis(0.05);
        let mut schreiben_aufrufe = 0usize;
        let auftraege = std::cell::RefCell::new(Vec::<String>::new());

        lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || schreiben_aufrufe += 1,
            |auftrag| {
                auftraege.borrow_mut().push(auftrag);
                lege_lektion_abschnitt(&vault, &plan_id, 0);
                std::future::ready(Ok(leeres_frei_ergebnis(0.02)))
            },
        )
        .await
        .unwrap();

        assert_eq!(schreiben_aufrufe, 1);
        // Built chapter 0 in round 1, then retried chapter 1 in round 2 (plan has 2 chapters).
        assert_eq!(auftraege.borrow().len(), 2);
        let prompt = &auftraege.borrow()[0];
        assert!(prompt.contains(&plan_id), "{prompt}");
        assert!(prompt.contains("`punkt`: 0"), "{prompt}");
        assert!(prompt.contains("`punkt`: 1"), "{prompt}");
        assert!(auftraege.borrow()[1].contains("`punkt`: 1"));
        assert!((antwort.kosten_usd - 0.09).abs() < 1e-9);
    }

    /// LV2014: when 0 chapters are still built after the follow-up rounds, fail cleanly instead of
    /// returning a false green ready state.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_fails_when_still_zero_built() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = lektion_plan_test();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_frei_ergebnis(0.05);
        let aufrufe = std::cell::Cell::new(0usize);

        let err = lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || {},
            |_| {
                aufrufe.set(aufrufe.get() + 1);
                std::future::ready(Ok(leeres_frei_ergebnis(0.01)))
            },
        )
        .await
        .unwrap_err();

        assert_eq!(aufrufe.get(), 2);
        assert!(err.contains("keine Kapitel gebaut"), "{err}");
        let log = lern_core::applog::letzte(&vault, 5);
        assert!(
            log.iter()
                .any(|z| z.contains("Lektion vorbereiten") && z.contains("keine Kapitel gebaut")),
            "{log:?}"
        );
    }

    /// FB2367: skip the follow-up round only when all planned chapters are already built.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_skips_when_all_chapters_built() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = lektion_plan_test();
        let plan_id = lern_core::Id::new().to_string();
        lege_lektion_abschnitt(&vault, &plan_id, 0);
        lege_lektion_abschnitt(&vault, &plan_id, 1);
        let mut antwort = leeres_frei_ergebnis(0.05);
        let mut schreiben_aufrufe = 0usize;
        let aufrufe = std::cell::Cell::new(0usize);

        lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || schreiben_aufrufe += 1,
            |_| {
                aufrufe.set(aufrufe.get() + 1);
                std::future::ready(Ok(leeres_frei_ergebnis(0.01)))
            },
        )
        .await
        .unwrap();

        assert_eq!(schreiben_aufrufe, 0);
        assert_eq!(aufrufe.get(), 0);
    }

    /// FB2367: when only 3 of 5 chapters were built initially, follow-up rounds build the missing
    /// chapters 3 and 4 so the lesson finishes with 5 of 5 ready.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_completes_partial_chapters() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let mut plan = lektion_plan_test();
        for nr in 3..=5 {
            let mut schritt = plan.schritte[0].clone();
            schritt.titel = format!("Kapitel {nr}");
            plan.schritte.push(schritt);
        }
        let plan_id = lern_core::Id::new().to_string();
        for punkt in 0..3 {
            lege_lektion_abschnitt(&vault, &plan_id, punkt);
        }
        let mut antwort = leeres_frei_ergebnis(0.05);
        let auftraege = std::cell::RefCell::new(Vec::<String>::new());

        lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || {},
            |auftrag| {
                auftraege.borrow_mut().push(auftrag);
                lege_lektion_abschnitt(&vault, &plan_id, 3);
                lege_lektion_abschnitt(&vault, &plan_id, 4);
                std::future::ready(Ok(leeres_frei_ergebnis(0.03)))
            },
        )
        .await
        .unwrap();

        assert_eq!(auftraege.borrow().len(), 1);
        let prompt = &auftraege.borrow()[0];
        assert!(!prompt.contains("`punkt`: 0"), "{prompt}");
        assert!(prompt.contains("`punkt`: 3"), "{prompt}");
        assert!(prompt.contains("`punkt`: 4"), "{prompt}");
        assert!(fehlende_lektion_punkte(&vault, &plan_id, 5).is_empty());
        assert!(antwort.warnungen.is_empty());
    }

    /// FB2367: when 3 of 5 chapters exist and follow-up fails with an API/network error, preserve
    /// the 3 ready chapters and record a clear reason for the 2 failed chapters.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_keeps_partial_chapters_and_reports_reason_on_error() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let mut plan = lektion_plan_test();
        for nr in 3..=5 {
            let mut schritt = plan.schritte[0].clone();
            schritt.titel = format!("Kapitel {nr}");
            plan.schritte.push(schritt);
        }
        let plan_id = lern_core::Id::new().to_string();
        for punkt in 0..3 {
            lege_lektion_abschnitt(&vault, &plan_id, punkt);
        }
        let mut antwort = leeres_frei_ergebnis(0.05);

        lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || {},
            |_| std::future::ready(Err("Verbindung unterbrochen".into())),
        )
        .await
        .unwrap();

        assert_eq!(fehlende_lektion_punkte(&vault, &plan_id, 5), vec![3, 4]);
        assert!(
            antwort
                .warnungen
                .iter()
                .any(|w| w == "3 von 5 bereit · 2 fehlgeschlagen: Verbindung unterbrochen"),
            "{:?}",
            antwort.warnungen
        );
    }

    /// FB2367: when 0 chapters exist initially and a failing follow-up still writes 2 of 5
    /// chapters before returning Err, keep those 2 chapters and report the updated count.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_preserves_chapters_written_before_error() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let mut plan = lektion_plan_test();
        for nr in 3..=5 {
            let mut schritt = plan.schritte[0].clone();
            schritt.titel = format!("Kapitel {nr}");
            plan.schritte.push(schritt);
        }
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_frei_ergebnis(0.05);

        lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || {},
            |_| {
                lege_lektion_abschnitt(&vault, &plan_id, 0);
                lege_lektion_abschnitt(&vault, &plan_id, 1);
                std::future::ready(Err("Verbindung unterbrochen".into()))
            },
        )
        .await
        .unwrap();

        assert_eq!(fehlende_lektion_punkte(&vault, &plan_id, 5), vec![2, 3, 4]);
        assert!(
            antwort
                .warnungen
                .iter()
                .any(|w| w == "2 von 5 bereit · 3 fehlgeschlagen: Verbindung unterbrochen"),
            "{:?}",
            antwort.warnungen
        );
    }

    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_retries_once_on_stall_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = lektion_plan_test();
        let plan_id = lern_core::Id::new().to_string();
        let mut antwort = leeres_frei_ergebnis(0.05);
        let versuche = std::cell::Cell::new(0usize);

        lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || {},
            |_| {
                let n = versuche.get();
                versuche.set(n + 1);
                if n == 0 {
                    std::future::ready(Err(
                        "Zeitüberschreitung: gemini-4-neon antwortet seit 90.0 s nicht (timed out)"
                            .into(),
                    ))
                } else {
                    for punkt in 0..plan.schritte.len() {
                        lege_lektion_abschnitt(&vault, &plan_id, punkt);
                    }
                    std::future::ready(Ok(leeres_frei_ergebnis(0.02)))
                }
            },
        )
        .await
        .unwrap();

        assert_eq!(versuche.get(), 2);
        assert!(fehlende_lektion_punkte(&vault, &plan_id, plan.schritte.len()).is_empty());
        assert!(antwort.warnungen.is_empty(), "{:?}", antwort.warnungen);
    }

    #[tokio::test]
    async fn vorbereiten_worker_catches_panic_as_err() {
        let err = vorbereiten_worker::<(), _>("test-panic", || {
            panic!("unerwarteter vorbereitungs-panic")
        })
        .await
        .unwrap_err();
        assert!(err.contains("Vorbereitung fehlgeschlagen"), "{err}");
        assert!(err.contains("unerwarteter vorbereitungs-panic"), "{err}");
    }

    #[tokio::test]
    async fn vorbereiten_worker_runs_with_large_stack_without_blocking() {
        fn tief(rest: usize) -> usize {
            let mut puffer = [0u8; 64 * 1024];
            puffer[0] = (rest & 0xff) as u8;
            let wert = std::hint::black_box(puffer[0]) as usize;
            if rest == 0 {
                wert
            } else {
                wert.wrapping_add(tief(rest - 1))
            }
        }
        let ergebnis = vorbereiten_worker("test-stack", || Ok(tief(64)))
            .await
            .unwrap();
        assert!(ergebnis > 0);
    }

    #[test]
    fn assembler_live_aktionen_reports_deterministic_vault_context() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let erwartet_bausteine = format!("{} Bausteine", lern_core::skills::FREI.len());
        let ungelesen = vec![
            "skript.pdf: Text noch nicht gelesen".into(),
            "blatt.pdf: Text noch nicht gelesen, er liest selbst".into(),
            "geheim.pdf: für den Tutor gesperrt".into(),
            "abc123: nicht auf diesem Gerät".into(),
            "scan.pdf: keine Seite mit Text, er sucht selbst".into(),
        ];
        let leer = assembler_live_aktionen(&vault, None, &ungelesen, 0);
        assert_eq!(leer.len(), 3, "{leer:?}");
        assert!(
            leer[0].starts_with("Assembler · Kern & Vorlagen:"),
            "{leer:?}"
        );
        assert!(
            leer[0].contains(&erwartet_bausteine) && leer[0].contains("Vorlagen"),
            "{leer:?}"
        );
        assert!(
            leer[1].starts_with("Assembler · Stil & Regeln:"),
            "{leer:?}"
        );
        assert!(
            leer[2].contains("Ohne Cortex") && leer[2].contains("0 Quellen"),
            "{leer:?}"
        );

        std::fs::create_dir_all(dir.path().join("cortex")).unwrap();
        std::fs::write(dir.path().join("cortex/g2-kalibrierung.json"), "{}").unwrap();
        std::fs::write(dir.path().join("cortex/g3-ab-praeferenzen.json"), "{}").unwrap();
        let gelesen = vec![
            "a.pdf: Seite 2 gelesen".into(),
            "b.md gelesen".into(),
            "c.pdf gelesen (gekürzt)".into(),
            "d.pdf: Text noch nicht gelesen".into(),
        ];
        let mit = assembler_live_aktionen(&vault, Some("T3"), &gelesen, 3);
        assert!(!mit[0].contains("A/B aktiv"), "{mit:?}");
        assert!(!mit[1].contains("A/B aktiv"), "{mit:?}");
        assert!(
            mit[2].contains("Cortex „T3“")
                && mit[2].contains("3 Quellen")
                && mit[2].contains("3 Bilder"),
            "{mit:?}"
        );
    }

    #[test]
    fn assembler_live_aktionen_counts_only_loaded_rules() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-27T12:00:00+01:00").unwrap();

        // Cortex-scoped experiences are not loaded during prep; only learning rules are.
        lern_core::gefuehrt::erfahrungen::anlegen_fuer_cortex(
            &vault,
            lern_core::Id::new(),
            "Im Cortex T3 erst qualitativ skizzieren",
            "Test",
            None,
            Some("T3"),
            jetzt,
        )
        .unwrap();
        let nur_erfahrung = assembler_live_aktionen(&vault, Some("T3"), &[], 0);
        assert_eq!(
            nur_erfahrung[1], "Assembler · Stil & Regeln: 0 Regeln",
            "{nur_erfahrung:?}"
        );

        lern_core::lehrhinweise::regel_speichern(
            &vault,
            "T3",
            "Zeichne Einheiten bei jeder Rechnung explizit hin.",
            None,
            jetzt,
        )
        .unwrap();
        let nur_lernregel = assembler_live_aktionen(&vault, Some("T3"), &[], 0);
        assert_eq!(
            nur_lernregel[1], "Assembler · Stil & Regeln: 1 im Cortex",
            "{nur_lernregel:?}"
        );

        lern_core::gefuehrt::erfahrungen::anlegen(
            &vault,
            lern_core::Id::new(),
            "Immer kurze Zwischenschritte schreiben",
            "Test",
            None,
            jetzt,
        )
        .unwrap();
        let beide = assembler_live_aktionen(&vault, Some("T3"), &[], 0);
        assert_eq!(
            beide[1], "Assembler · Stil & Regeln: 1 global, 1 im Cortex",
            "{beide:?}"
        );

        // When the Cortex switch is disabled, `fuer_tutor_nach_name` returns None (no rules).
        let datei_dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(datei_dir.path().join("T3")).unwrap();
        let dv = lern_core::dateien::einrichten(&vault, datei_dir.path())
            .unwrap()
            .id;
        lern_core::dateien::schalter_setzen(
            &vault,
            dv,
            "T3",
            lern_core::dateien::Schalter::Cortex,
            true,
        )
        .unwrap();
        lern_core::cortex::einrichten(&vault, dv, "T3", lern_core::cortex::Angaben::default())
            .unwrap();
        assert_eq!(
            assembler_live_aktionen(&vault, Some("T3"), &[], 0)[1],
            "Assembler · Stil & Regeln: 1 global, 1 im Cortex"
        );
        lern_core::dateien::schalter_setzen(
            &vault,
            dv,
            "T3",
            lern_core::dateien::Schalter::Cortex,
            false,
        )
        .unwrap();
        assert_eq!(
            assembler_live_aktionen(&vault, Some("T3"), &[], 0)[1],
            "Assembler · Stil & Regeln: 1 global"
        );
    }

    #[test]
    fn abschnitt_live_melder_emits_only_new_events_for_matching_plan() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-27T12:00:00+01:00").unwrap();
        let plan_id = lern_core::Id::new().to_string();
        let anderer_plan = lern_core::Id::new().to_string();
        let mut melder = AbschnittLiveMelder::default();

        // Initially empty.
        assert_eq!(melder.neue_aktionen(&vault, &plan_id), (false, vec![]));

        let lege_tafel = |titel: &str| {
            let neu = lern_core::tafeln::neu(
                &vault,
                titel,
                lern_core::tafeln::Quelle::Geruest(
                    r#"<div data-schritt="1" data-teil="k">K</div>"#,
                ),
                None,
                &[],
                jetzt,
            )
            .unwrap();
            lern_core::tafeln::schreiben(&vault, &neu).unwrap().id
        };

        // Event for another plan must be ignored.
        let t_anders = lege_tafel("Andere Kachel");
        lern_core::bretter::protokoll::schreibe(
            &vault,
            serde_json::json!({
                "art": "wb_probe_bitte",
                "plan": anderer_plan,
                "tafel": t_anders,
                "breite": 800,
                "hoehe": 450
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();
        assert_eq!(melder.neue_aktionen(&vault, &plan_id), (false, vec![]));

        // First tile request marks writing started and emits unnumbered „Kachel bauen“.
        let t1 = lege_tafel("Kachel 1");
        lern_core::bretter::protokoll::schreibe(
            &vault,
            serde_json::json!({
                "art": "wb_probe_bitte",
                "plan": plan_id,
                "tafel": t1,
                "breite": 800,
                "hoehe": 450
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();
        assert_eq!(
            melder.neue_aktionen(&vault, &plan_id),
            (true, vec!["Kachel bauen".to_string()])
        );
        // Polling again without new events produces nothing.
        assert_eq!(melder.neue_aktionen(&vault, &plan_id), (false, vec![]));

        // Built section emits „Schritt 1 schreiben“ and never flips `gestartet` again.
        lege_lektion_abschnitt(&vault, &plan_id, 0);
        assert_eq!(
            melder.neue_aktionen(&vault, &plan_id),
            (false, vec!["Schritt 1 schreiben".to_string()])
        );
        assert_eq!(melder.neue_aktionen(&vault, &plan_id), (false, vec![]));

        // Second tile (e.g. revision round) also uses „Kachel bauen“ without a competing counter.
        let t2 = lege_tafel("Kachel 2");
        lern_core::bretter::protokoll::schreibe(
            &vault,
            serde_json::json!({
                "art": "wb_probe_bitte",
                "plan": plan_id,
                "tafel": t2,
                "breite": 800,
                "hoehe": 450
            })
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();
        assert_eq!(
            melder.neue_aktionen(&vault, &plan_id),
            (false, vec!["Kachel bauen".to_string()])
        );
    }

    /// TB-P1-1: after a reload/restart `LAEUFE` is empty; `uebernimm_chat` must restore the
    /// preparation chat from the vault log (`FreiChat::oeffne`) so Go attaches it to the board.
    #[test]
    fn uebernimm_chat_restores_preparation_chat_from_vault_log_after_reload() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();

        // Simulate a preparation that ran before a restart and persisted its chat to the vault log.
        let alt = TutorState::default();
        let stand = alt.frei_stand.load(Ordering::SeqCst);
        merke(
            &alt,
            &v,
            stand,
            jetzt,
            "Bereite vor … [Seite 7] Thermodynamik",
            "Titel: Thermodynamik\n1. Erster Hauptsatz",
            "m",
            "a",
            None,
        )
        .unwrap();
        let chat_id = vorbereitungs_chat(&alt).expect("chat persisted with id");

        // After restart: `LAEUFE` does NOT contain `reload-run`, only `chat_id` is passed to Go.
        let offen = TutorState::default();
        uebernimm_chat(&offen, &v, Some("reload-run"), Some(&chat_id)).unwrap();
        assert_eq!(
            vorbereitungs_chat(&offen).as_deref(),
            Some(chat_id.as_str())
        );

        let wunsch: LektionWunsch = serde_json::from_value(serde_json::json!({
            "was": "Thermodynamik",
            "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}
        }))
        .unwrap();
        let plan = plan::plan_aus("Titel: Thermodynamik\n1. Erster Hauptsatz").unwrap();
        let b = plan::beginne(&v, &wunsch, &plan, jetzt).unwrap();
        assert!(nimm_vorbereitung_mit(&offen, &v, &b.kopf.id, Some(&chat_id), jetzt).unwrap());
        let gebunden = FreiChat::zum_brett(&v, &b.kopf.id).unwrap();
        assert_eq!(gebunden.verlauf().len(), 1);
        assert!(gebunden.verlauf()[0].frage.contains("[Seite 7]"));
    }

    /// TB-P1-2 / SI-16: `LaufEintragGuard` removes the `LAEUFE` entry and signals cancel when
    /// dropped on error/abort, and keeps it intact when disarmed via `behalten()`.
    #[test]
    fn lauf_eintrag_guard_cleans_up_on_drop_and_keeps_when_disarmed() {
        let _laeufe_guard = LAEUFE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());

        let err_id = format!("guard-err-{}", lern_core::Id::new());
        let err_tutor = lauf_tutor(Some(&err_id));
        let err_rx = err_tutor.frei_abbruch.subscribe();
        {
            let _guard = LaufEintragGuard::neu(Some(&err_id));
        }
        assert!(err_rx.has_changed().unwrap());
        assert!(!Arc::ptr_eq(&err_tutor, &lauf_tutor(Some(&err_id))));
        lauf_beenden(&err_id);

        let ok_id = format!("guard-ok-{}", lern_core::Id::new());
        let ok_tutor = lauf_tutor(Some(&ok_id));
        let ok_rx = ok_tutor.frei_abbruch.subscribe();
        {
            let mut guard = LaufEintragGuard::neu(Some(&ok_id));
            guard.behalten();
        }
        assert!(!ok_rx.has_changed().unwrap());
        assert!(Arc::ptr_eq(&ok_tutor, &lauf_tutor(Some(&ok_id))));
        lauf_beenden(&ok_id);
    }

    /// TB-P1-2: cancelling during follow-up rounds must return `Err(ABGEBROCHEN)` even when >= 1
    /// chapter was already built, never `Ok(())`.
    #[tokio::test]
    async fn lektion_abschnitte_nachbauen_propagates_abgebrochen_even_with_partial_chapters() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();
        let plan = lektion_plan_test();
        let plan_id = lern_core::Id::new().to_string();
        lege_lektion_abschnitt(&vault, &plan_id, 0);
        let mut antwort = leeres_frei_ergebnis(0.05);

        let err = lektion_abschnitte_nachbauen(
            &vault,
            &plan_id,
            &plan,
            &mut antwort,
            || {},
            |_| std::future::ready(Err(crate::tutor_frei::ABGEBROCHEN.into())),
        )
        .await
        .unwrap_err();

        assert_eq!(err, crate::tutor_frei::ABGEBROCHEN);
    }

    static FACH_TEST_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

    /// SI-22: generated domain check questions survive a restart via `.lern/messen-cache.json`
    /// and corrupt cache files are ignored gracefully.
    #[test]
    fn messen_cache_persists_to_vault_and_reloads_after_ram_clear() {
        let _fach_guard = FACH_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test").unwrap();

        let mut frage = leere_fach_frage();
        frage.id = format!("{}test-persist-1", vorbereitung::messen::FACH_PRAEFIX);
        frage.frage = "Wie lautet die Kontinuitätsgleichung?".into();
        frage.antwort = "d_t rho + div j = 0".into();

        FACH_FRAGEN.lock().unwrap().clear();
        merke_fach_fragen(&vault, std::slice::from_ref(&frage));
        assert!(vault.path(MESSEN_CACHE_PFAD).is_file());

        // Simulate app restart by clearing the in-memory cache.
        FACH_FRAGEN.lock().unwrap().clear();
        let geladen = hole_fach_fragen(&vault, &[frage.id.as_str()]);
        assert_eq!(geladen.len(), 1);
        assert_eq!(geladen[0].id, frage.id);
        assert_eq!(geladen[0].frage, frage.frage);
        assert_eq!(geladen[0].antwort, frage.antwort);
        assert_eq!(geladen[0].richtig, frage.richtig);
        assert_eq!(geladen[0].optionen.len(), frage.optionen.len());

        // Corrupt JSON on disk must not panic or error.
        FACH_FRAGEN.lock().unwrap().clear();
        std::fs::write(vault.path(MESSEN_CACHE_PFAD), b"{kaputt").unwrap();
        assert!(hole_fach_fragen(&vault, &[frage.id.as_str()]).is_empty());
    }

    /// TB-P1-2: PDF vision images are only attached on the first model turn.
    #[test]
    fn nimm_bilder_einmal_returns_true_only_once() {
        let flag = AtomicBool::new(true);
        assert!(nimm_bilder_einmal(&flag));
        assert!(!nimm_bilder_einmal(&flag));
        assert!(!nimm_bilder_einmal(&flag));
    }

    /// TB-P1-2: `bis_lauf_abbruch` cancels a pending preparation worker on user abort.
    #[tokio::test]
    async fn bis_lauf_abbruch_cancels_pending_worker() {
        let tutor = TutorState::default();
        let mut rx = tutor.frei_abbruch.subscribe();
        let intern = AtomicBool::new(false);
        let fut = bis_lauf_abbruch(
            &mut rx,
            &intern,
            std::future::pending::<Result<(), String>>(),
        );
        tokio::pin!(fut);
        tutor.frei_abbrechen();
        let err = (&mut fut).await.unwrap_err();
        assert_eq!(err, crate::tutor_frei::ABGEBROCHEN);
    }

    /// TB-P1-2: `bis_stille` aborts a silent hang with a stall-compatible error and keeps an
    /// active stream alive while `aktivitaet` advances.
    #[tokio::test]
    async fn bis_stille_aborts_silent_hang_and_keeps_active_stream_alive() {
        let aktivitaet = Arc::new(AtomicU64::new(0));
        let gestoppt = AtomicBool::new(false);
        let err = bis_stille(
            Duration::from_millis(30),
            &aktivitaet,
            std::future::pending::<Result<(), String>>(),
            || gestoppt.store(true, Ordering::SeqCst),
        )
        .await
        .unwrap_err();
        assert!(gestoppt.load(Ordering::SeqCst));
        assert!(lern_ki_http::ist_stall_fehler(&err), "{err}");

        // Active heartbeat keeps the round alive past a single silence interval.
        let akt_task = Arc::clone(&aktivitaet);
        let gestoppt_aktiv = AtomicBool::new(false);
        let ok = bis_stille(
            Duration::from_millis(60),
            &aktivitaet,
            async move {
                for _ in 0..4 {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                    akt_task.fetch_add(1, Ordering::Relaxed);
                }
                Ok::<u32, String>(42)
            },
            || gestoppt_aktiv.store(true, Ordering::SeqCst),
        )
        .await
        .unwrap();
        assert_eq!(ok, 42);
        assert!(!gestoppt_aktiv.load(Ordering::SeqCst));
    }

    #[test]
    fn aktive_schriftliche_pruefung_sperrt_gliederung_und_messen_ohne_llm() {
        let (_dir, state, _vault, _probe_id) = crate::pruefung::test_aktive_schriftliche_pruefung();
        let tutor = TutorState::default();

        let err_g = tauri::async_runtime::block_on(gliederung_erkennen_mit(
            &state,
            &tutor,
            "skript.pdf",
            || async {
                panic!("LLM must not be called while written exam is active");
                #[allow(unreachable_code)]
                Err::<lern_ki_http::Client, String>(String::new())
            },
        ))
        .unwrap_err();
        assert!(err_g.contains("stummgeschaltet"), "{err_g}");

        let err_m = tauri::async_runtime::block_on(messen_fragen_von(
            &state,
            vorbereitung::Was::Lektion,
            &serde_json::json!({}),
            |_, _| async {
                panic!("LLM must not be called while written exam is active");
                #[allow(unreachable_code)]
                Err(String::new())
            },
        ))
        .unwrap_err();
        assert!(err_m.contains("stummgeschaltet"), "{err_m}");

        let err_f = tauri::async_runtime::block_on(messen_feynman_pruefen_von(
            &state,
            "thema-1",
            "Mechanik",
            Vec::new(),
            "Impuls bleibt erhalten.",
            None,
            |_, _, _, _| async {
                panic!("LLM must not be called while written exam is active");
                #[allow(unreachable_code)]
                Err(String::new())
            },
        ))
        .unwrap_err();
        assert!(err_f.contains("stummgeschaltet"), "{err_f}");
    }

    #[test]
    fn pruefungsstart_waehrend_messen_ki_propagiert_stummfehler() {
        let vorbereiten = || {
            let dir = tempfile::tempdir().unwrap();
            let vault = Vault::init(dir.path()).unwrap();
            vault.set_device("pc").unwrap();
            let fach =
                lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Physik", None)
                    .unwrap();
            let state = AppState::default();
            crate::open_vault(&state, dir.path()).unwrap();
            let erg = crate::pruefung::import_speichern_von(
                &state,
                &lern_core::altpruefung_import::ImportEntwurf {
                    fach: fach.id().unwrap().to_string(),
                    titel: "Klausur TOCTOU Messen".into(),
                    datum: None,
                    pruefer: None,
                    dauer_min: Some(90),
                    hilfsmittel: Vec::new(),
                    pdf_pfad: None,
                    aufgespart: true,
                    aufgaben: vec![lern_core::altpruefung_import::ImportAufgabe {
                        nr: "1".into(),
                        titel: "Aufgabe 1".into(),
                        punkte: 10.0,
                        thema: None,
                        pdf_seite: None,
                        text: None,
                    }],
                },
            )
            .unwrap();
            (dir, state, erg.id.to_string())
        };
        let start_optionen = || lern_core::probepruefung::ProbeStartOptionen {
            limit_min: None,
            zeit_aktiv: false,
            schreib_modus: Some("app".into()),
            zwischen_korrektur: false,
            brett_id: None,
        };
        let wunsch = serde_json::json!({
            "was": "Gauß",
            "stil": { "sprache": "normal", "naehe": "genau", "genauigkeit": "normal" }
        });

        let (_dir_m, state_m, pruefung_m) = vorbereiten();
        // Offline failure without an active exam keeps returning Ok(None).
        let offline_m = tauri::async_runtime::block_on(messen_fragen_von(
            &state_m,
            vorbereitung::Was::Lektion,
            &wunsch,
            |_, _| async { Err("offline".into()) },
        ))
        .unwrap();
        assert!(offline_m.is_none());

        // Exam starting during `ki_fragen` must propagate the mute error instead of Ok(None).
        let ki_fragen_lief = std::cell::Cell::new(false);
        let err_m = tauri::async_runtime::block_on(messen_fragen_von(
            &state_m,
            vorbereitung::Was::Lektion,
            &wunsch,
            |_, _| async {
                ki_fragen_lief.set(true);
                crate::pruefung::probe_starten_optionen_von(
                    &state_m,
                    &pruefung_m,
                    &start_optionen(),
                )
                .unwrap();
                Err("abgebrochen".into())
            },
        ))
        .unwrap_err();
        assert!(ki_fragen_lief.get());
        assert!(err_m.contains("stummgeschaltet"), "{err_m}");

        let (_dir_f, state_f, pruefung_f) = vorbereiten();
        let punkte = vec![vorbereitung::messen::FeynmanPunkt {
            id: "p1".into(),
            frage: "Was ist Impuls?".into(),
            erwartet: "Masse mal Geschwindigkeit".into(),
        }];
        // Offline failure without an active exam keeps falling back to local evaluation.
        let offline_f = tauri::async_runtime::block_on(messen_feynman_pruefen_von(
            &state_f,
            "thema-1",
            "Mechanik",
            punkte.clone(),
            "Impuls ist Masse mal Geschwindigkeit.",
            None,
            |_, _, _, _| async { Err("offline".into()) },
        ))
        .unwrap();
        assert!(!offline_f.mit_ki);

        // Exam starting during `ki_pruefen` must propagate the mute error instead of local fallback.
        let ki_feynman_lief = std::cell::Cell::new(false);
        let err_f = tauri::async_runtime::block_on(messen_feynman_pruefen_von(
            &state_f,
            "thema-1",
            "Mechanik",
            punkte,
            "Impuls ist Masse mal Geschwindigkeit.",
            None,
            |_, _, _, _| async {
                ki_feynman_lief.set(true);
                crate::pruefung::probe_starten_optionen_von(
                    &state_f,
                    &pruefung_f,
                    &start_optionen(),
                )
                .unwrap();
                Err("abgebrochen".into())
            },
        ))
        .unwrap_err();
        assert!(ki_feynman_lief.get());
        assert!(err_f.contains("stummgeschaltet"), "{err_f}");
    }
}
