//! The list "Cortex: Themen" and its settings as Tauri commands. Importance, the ring "bereit"
//! and the rates are computed in `lern_core::stufen`; this reads the clock, puts the pieces of
//! one subject together and says errors in German.

use chrono::{DateTime, FixedOffset, Local, Weekday};
use lern_core::gehirn;
use lern_core::lernzeit::{self, MAX_GRENZE_MIN};
use lern_core::stufen::{
    self, Behaltensraten, Bereit, ThemaWichtigkeit, Wer, Wichtigkeit, MAX_RATE, MIN_RATE,
};
use lern_core::Error;
use lern_core::Id;
use lern_core::{
    aufgaben_cache, bearbeiten, cortex, heute, kapitel_graph, lehrhinweise, objekte, pause,
    quellenrang, sitzung_steckbrief, skript_cache, themenbloecke, uebersicht, Vault,
};
use lern_ki_http::{
    aufgaben_vorverarbeiten as ki_aufgaben_vorverarbeiten,
    kapitel_graph_verfeinern as ki_kapitel_graph_verfeinern,
    sitzung_steckbrief_erstellen as ki_sitzung_steckbrief_erstellen,
    skript_vorverarbeiten as ki_skript_vorverarbeiten, SKRIPT_VORVERARBEITUNG_MAX_TOKENS,
    STECKBRIEF_MAX_TOKENS,
};
use serde::Serialize;
use tauri::State;

use crate::tutor::TutorState;
use crate::{aktueller_vault, verbindungen, AppState};

/// A topic of the list with the start of its chain (formula and variant come with 0.8.5 K4).
#[derive(Debug, Serialize)]
pub struct CortexThema {
    #[serde(flatten)]
    pub thema: ThemaWichtigkeit,
    /// The start of a task of this topic was found alone at least once.
    pub anfang: bool,
    /// KW8b: where it caught before on this topic (his questions on side tiles, redrawn tiles),
    /// from the logs of the whiteboards, at most three, newest first; computed in the core.
    pub hakte: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CortexThemen {
    pub themen: Vec<CortexThema>,
    pub bereit: Bereit,
    pub raten: Behaltensraten,
}

pub fn themen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: &str,
) -> Result<CortexThemen, String> {
    let vault = aktueller_vault(state)?;
    let heute = jetzt.date_naive();
    let fehler = |e: lern_core::Error| e.to_string();
    let themen = stufen::themen(&vault, heute, fach).map_err(fehler)?;
    // One state for the ring and the chain: computing it is the expensive part.
    let stand = gehirn::lernstand(&vault, jetzt).map_err(fehler)?;
    let muss: Vec<String> = themen
        .iter()
        .filter(|t| t.wichtigkeit == Wichtigkeit::Muss)
        .map(|t| t.thema.clone())
        .collect();
    let tage_bis = uebersicht::faecher(&vault, heute)
        .map_err(fehler)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach)
        .and_then(|f| f.tage_bis);
    let bereit = Bereit {
        tage_bis,
        ..stufen::bereit_aus(&muss, &stand)
    };
    // One pass over the logs of the whiteboards for all topics.
    let mut hakte = lehrhinweise::hakte_alle(&vault);
    let themen = themen
        .into_iter()
        .map(|t| {
            let s = t.thema.parse::<Id>().ok().and_then(|id| stand.thema(id));
            CortexThema {
                anfang: s.is_some_and(|s| s.anfang.allein > 0),
                hakte: hakte.remove(&t.thema),
                thema: t,
            }
        })
        .collect();
    Ok(CortexThemen {
        themen,
        bereit,
        raten: stufen::behaltensraten(&vault),
    })
}

pub fn wichtigkeit_setzen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    thema: &str,
    wert: Option<Wichtigkeit>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    stufen::setzen(&vault, jetzt, thema, wert, Wer::Nutzer).map_err(|e| e.to_string())
}

/// The core checks the rates; a refusal is only said in German, with the core's bounds.
pub fn raten_setzen_von(state: &AppState, r: Behaltensraten) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    stufen::setze_behaltensraten(&vault, r).map_err(|e| match e {
        Error::Rejected(_) => format!(
            "Jede Zahl liegt zwischen {} und {}, und Wichtigeres braucht mindestens dieselbe Zahl: „muss ich wirklich können“ ≥ „einfach behalten“ ≥ „nicht ganz vergessen“.",
            komma(MIN_RATE),
            komma(MAX_RATE)
        ),
        e => e.to_string(),
    })
}

fn komma(x: f64) -> String {
    format!("{x:.2}").replace('.', ",")
}

const TAGE: [Weekday; 7] = [
    Weekday::Mon,
    Weekday::Tue,
    Weekday::Wed,
    Weekday::Thu,
    Weekday::Fri,
    Weekday::Sat,
    Weekday::Sun,
];

/// `tag` 0 is Monday; `minuten: None` removes the day's own limit, 0 is a free day.
pub fn grenze_tag_setzen_von(
    state: &AppState,
    tag: usize,
    minuten: Option<u32>,
) -> Result<(), String> {
    let tag = *TAGE.get(tag).ok_or("Unbekannter Wochentag.")?;
    let vault = aktueller_vault(state)?;
    lernzeit::setze_grenze_je_tag(&vault, tag, minuten).map_err(|e| match e {
        Error::Rejected(_) => {
            format!("Zwischen 0 und {MAX_GRENZE_MIN} Minuten, 0 ist ein freier Tag.")
        }
        e => e.to_string(),
    })
}

// async: reads every log for the state of the topics.
#[tauri::command]
pub async fn cortex_themen(
    state: State<'_, AppState>,
    fach: String,
) -> Result<CortexThemen, String> {
    themen_am(&state, Local::now().fixed_offset(), &fach)
}

/// `wert: null` takes the choice back, the proposal holds again.
#[tauri::command]
pub async fn wichtigkeit_setzen(
    state: State<'_, AppState>,
    thema: String,
    wert: Option<Wichtigkeit>,
) -> Result<(), String> {
    wichtigkeit_setzen_am(&state, Local::now().fixed_offset(), &thema, wert)
}

#[tauri::command]
pub async fn behaltensraten_lesen(state: State<'_, AppState>) -> Result<Behaltensraten, String> {
    Ok(stufen::behaltensraten(&aktueller_vault(&state)?))
}

#[tauri::command]
pub async fn behaltensraten_setzen(
    state: State<'_, AppState>,
    raten: Behaltensraten,
) -> Result<(), String> {
    raten_setzen_von(&state, raten)
}

/// The own limit of each weekday, Monday first.
#[tauri::command]
pub async fn grenze_je_tag_lesen(state: State<'_, AppState>) -> Result<[Option<u32>; 7], String> {
    Ok(lernzeit::grenze_je_tag(&aktueller_vault(&state)?))
}

#[tauri::command]
pub async fn grenze_tag_setzen(
    state: State<'_, AppState>,
    tag: usize,
    minuten: Option<u32>,
) -> Result<(), String> {
    grenze_tag_setzen_von(&state, tag, minuten)
}

fn fach_id(fach: &str) -> Result<Id, String> {
    fach.trim()
        .parse()
        .map_err(|_| format!("Ungültige Fach-ID: {fach}"))
}

/// The topics of a subject as blocks with their box (0.8.20, F1), for the page "Fach: Themen" and
/// the small boxes in the Cortex overview.
pub fn themen_bloecke_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: &str,
) -> Result<Vec<themenbloecke::ThemenBlock>, String> {
    let id = fach_id(fach)?;
    let vault = aktueller_vault(state)?;
    themenbloecke::themen_bloecke(&vault, id, heute::lerntag(jetzt)).map_err(|e| e.to_string())
}

/// The colour of a subject (`#rrggbb`); `None` gives it back its colour by position.
pub fn fach_farbe_setzen_von(
    state: &AppState,
    fach: &str,
    farbe: Option<&str>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_farbe(&vault, fach, farbe).map_err(|e| e.to_string())
}

/// Pauses a subject (`an`) or ends its pause, from the learning day of `jetzt` on.
pub fn fach_pause_setzen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach: &str,
    an: bool,
) -> Result<(), String> {
    let id = fach_id(fach)?;
    let vault = aktueller_vault(state)?;
    let tag = heute::lerntag(jetzt);
    if an {
        pause::pausieren(&vault, id, tag, None)
    } else {
        pause::fortsetzen(&vault, id, tag, None)
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn themen_bloecke(
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<themenbloecke::ThemenBlock>, String> {
    themen_bloecke_am(&state, Local::now().fixed_offset(), &fach)
}

#[tauri::command]
pub async fn fach_farbe_setzen(
    state: State<'_, AppState>,
    fach: String,
    farbe: Option<String>,
) -> Result<(), String> {
    fach_farbe_setzen_von(&state, &fach, farbe.as_deref())
}

#[tauri::command]
pub async fn fach_pause_setzen(
    state: State<'_, AppState>,
    fach: String,
    an: bool,
) -> Result<(), String> {
    fach_pause_setzen_am(&state, Local::now().fixed_offset(), &fach, an)
}

pub fn quellen_rang_von(state: &AppState, fach: &str) -> Result<quellenrang::QuellenRang, String> {
    let vault = aktueller_vault(state)?;
    quellenrang::lesen(&vault, fach).map_err(|e| e.to_string())
}

pub fn quellen_rang_setzen_von(
    state: &AppState,
    fach: &str,
    quellen: &[String],
    hauptskriptum: Option<&str>,
) -> Result<quellenrang::QuellenRang, String> {
    let vault = aktueller_vault(state)?;
    quellenrang::setze_rangfolge(&vault, fach, quellen, hauptskriptum).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn quellen_rang(
    state: State<'_, AppState>,
    fach: String,
) -> Result<quellenrang::QuellenRang, String> {
    quellen_rang_von(&state, &fach)
}

#[tauri::command]
pub async fn quellen_rang_setzen(
    state: State<'_, AppState>,
    fach: String,
    quellen: Vec<String>,
    hauptskriptum: Option<String>,
) -> Result<quellenrang::QuellenRang, String> {
    quellen_rang_setzen_von(&state, &fach, &quellen, hauptskriptum.as_deref())
}

pub fn skript_cache_status_von(
    state: &AppState,
    quelle: &str,
) -> Result<skript_cache::SkriptVorverarbeitungStatus, String> {
    let vault = aktueller_vault(state)?;
    skript_cache::status(&vault, quelle).map_err(|e| e.to_string())
}

pub fn skript_cache_lesen_von(
    state: &AppState,
    quelle: &str,
) -> Result<Option<skript_cache::SkriptCache>, String> {
    let vault = aktueller_vault(state)?;
    skript_cache::lesen_aktuell(&vault, quelle).map_err(|e| e.to_string())
}

fn skript_cache_nach_speichern(state: &AppState, vault: Vault, quelle: &str, mit_cortex: bool) {
    let mut pfade = vec![crate::skript_cache_index_pfad(quelle)];
    if mit_cortex {
        pfade.push(std::path::PathBuf::from(cortex::ORDNER));
    }
    crate::index_pfade_aktualisieren(state, vault, pfade);
}

/// Resolves `(datei_vault, cortex_ordner)` for a script path from the known file inventory when
/// callers omit explicit Cortex identifiers.
fn cortex_ziel_fuer_quelle(vault: &Vault, kanonisch: &str) -> Option<(Id, String)> {
    let ziel = kanonisch.trim();
    if ziel.is_empty() {
        return None;
    }
    for c in cortex::alle(vault).ok()? {
        if !lern_core::dateien::schalter(vault, c.datei_vault, &c.ordner).is_ok_and(|s| s.cortex) {
            continue;
        }
        let praefix = format!("{}/", c.ordner);
        let im_ordner = |pfad: &str| pfad == c.ordner || pfad.starts_with(&praefix);
        if lern_core::dateien::dateien(vault, c.datei_vault)
            .unwrap_or_default()
            .iter()
            .any(|d| d.pfad == ziel && im_ordner(&d.pfad))
        {
            return Some((c.datei_vault, c.ordner));
        }
    }
    None
}

/// Syncs `zeilen` into the active Cortex's `mathe_kontext.notations_delta`, resolving
/// `(datei_vault, cortex_ordner)` from `quelle` in the file inventory when omitted.
fn sync_notations_delta_in_cortex(
    vault: &Vault,
    quelle: &str,
    zeilen: &[String],
    datei_vault: Option<&str>,
    cortex_ordner: Option<&str>,
) -> Result<bool, String> {
    if let (Some(dv), Some(ordner)) = (
        datei_vault.map(str::trim).filter(|s| !s.is_empty()),
        cortex_ordner.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        let dv_id: Id = dv
            .parse()
            .map_err(|_| format!("Ungültige Datei-Vault-ID: {dv}"))?;
        cortex::notations_delta_setzen(vault, dv_id, ordner, zeilen).map_err(|e| e.to_string())?;
        return Ok(true);
    }
    let kanonisch = lern_core::pdf::fund(vault, quelle)
        .ok()
        .flatten()
        .map(|f| f.quelle)
        .unwrap_or_else(|| quelle.trim().to_string());
    if let Some((dv_id, ordner)) = cortex_ziel_fuer_quelle(vault, &kanonisch) {
        cortex::notations_delta_setzen(vault, dv_id, &ordner, zeilen).map_err(|e| e.to_string())?;
        return Ok(true);
    }
    let aktualisiert = cortex::sync_notations_delta_fuer_hauptskriptum(vault, &kanonisch, zeilen)
        .map_err(|e| e.to_string())?;
    Ok(aktualisiert > 0)
}

pub fn skript_notations_delta_setzen_von(
    state: &AppState,
    quelle: &str,
    zeilen: &[String],
    datei_vault: Option<&str>,
    cortex_ordner: Option<&str>,
) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(state)?;
    let sauber =
        skript_cache::notations_delta_setzen(&vault, quelle, zeilen).map_err(|e| e.to_string())?;
    sync_notations_delta_in_cortex(&vault, quelle, &sauber, datei_vault, cortex_ordner)?;
    let kanonisch = lern_core::pdf::fund(&vault, quelle)
        .ok()
        .flatten()
        .map(|f| f.quelle)
        .unwrap_or_else(|| quelle.trim().to_string());
    skript_cache_nach_speichern(state, vault, &kanonisch, true);
    Ok(sauber)
}

pub fn kapitel_graph_lesen_von(
    state: &AppState,
    quelle: &str,
) -> Result<Option<kapitel_graph::KapitelGraph>, String> {
    let vault = aktueller_vault(state)?;
    if let Some(g) = kapitel_graph::lesen_aktuell(&vault, quelle).map_err(|e| e.to_string())? {
        return Ok(Some(g));
    }
    kapitel_graph::aus_skript_cache(&vault, quelle).map_err(|e| e.to_string())
}

pub fn sitzung_steckbrief_lesen_von(
    state: &AppState,
    cortex_ordner: Option<&str>,
) -> Result<Option<sitzung_steckbrief::SitzungSteckbrief>, String> {
    let vault = aktueller_vault(state)?;
    Ok(sitzung_steckbrief::lesen(&vault, cortex_ordner))
}

#[tauri::command]
pub async fn kapitel_graph_lesen(
    state: State<'_, AppState>,
    quelle: String,
) -> Result<Option<kapitel_graph::KapitelGraph>, String> {
    kapitel_graph_lesen_von(&state, &quelle)
}

#[tauri::command]
pub async fn sitzung_steckbrief_lesen(
    state: State<'_, AppState>,
    cortex_ordner: Option<String>,
) -> Result<Option<sitzung_steckbrief::SitzungSteckbrief>, String> {
    sitzung_steckbrief_lesen_von(&state, cortex_ordner.as_deref())
}

#[tauri::command]
pub async fn skript_cache_status(
    state: State<'_, AppState>,
    quelle: String,
) -> Result<skript_cache::SkriptVorverarbeitungStatus, String> {
    skript_cache_status_von(&state, &quelle)
}

#[tauri::command]
pub async fn skript_cache_lesen(
    state: State<'_, AppState>,
    quelle: String,
) -> Result<Option<skript_cache::SkriptCache>, String> {
    skript_cache_lesen_von(&state, &quelle)
}

#[tauri::command]
pub async fn skript_notations_delta_setzen(
    state: State<'_, AppState>,
    quelle: String,
    zeilen: Vec<String>,
    datei_vault: Option<String>,
    cortex_ordner: Option<String>,
) -> Result<Vec<String>, String> {
    skript_notations_delta_setzen_von(
        &state,
        &quelle,
        &zeilen,
        datei_vault.as_deref(),
        cortex_ordner.as_deref(),
    )
}

/// Builds a fast, low-effort provider engine (`Gefuehrt`, falling back to `Frei`) for cheap preprocessing.
pub(crate) async fn schneller_motor_aus(
    daten: &std::path::Path,
    tutor: &TutorState,
    max_tokens: u32,
) -> Result<verbindungen::Motor, String> {
    let v = verbindungen::fuer_schnell_aus(daten)?;
    let modell = if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    };
    verbindungen::motor_fuer_daten(daten, tutor, &v, modell, "low", max_tokens, false).await
}

fn themen_fuer_fach(vault: &Vault, fach: &str) -> Vec<String> {
    let fach = fach.trim();
    objekte::list(vault, objekte::Typ::Thema)
        .map(|(liste, _)| {
            liste
                .into_iter()
                .filter(|o| o.doc.get_str("fach") == Some(fach))
                .map(|o| o.titel().to_string())
                .collect()
        })
        .unwrap_or_default()
}

/// Runs the cheap task-brief enrichment in the background after adding a sheet or open past exam.
/// Uses the dedicated background slot (never blocking `tutor.panel`) and cancels on vault switch
/// or shutdown. Silently skips when no tutor engine is available or the background slot is busy.
pub(crate) fn starte_aufgaben_vorverarbeitung<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    vault: Vault,
    quelle: String,
    art: aufgaben_cache::QuellenArt,
    fach: String,
) {
    if tauri::Manager::try_state::<TutorState>(app).is_none() {
        return;
    }
    let Ok(daten) = crate::sicherung::daten_ordner(app) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let tutor = tauri::Manager::state::<TutorState>(&app);
        let Some(_belegt) = tutor.hintergrund_belege() else {
            return;
        };
        let mut abbruch = tutor.hintergrund_abbruch.subscribe();
        tokio::select! {
            _ = abbruch.changed() => {}
            _ = async {
                let themen = themen_fuer_fach(&vault, &fach);
                let auftrag = match aufgaben_cache::auftrag(&vault, &quelle, art, &themen) {
                    Ok(a) => a,
                    Err(e) => {
                        eprintln!("aufgaben_vorverarbeitung: {e}");
                        return;
                    }
                };
                let motor = match schneller_motor_aus(
                    &daten,
                    &tutor,
                    SKRIPT_VORVERARBEITUNG_MAX_TOKENS,
                )
                .await
                {
                    Ok(m) => m,
                    Err(e) => {
                        eprintln!("aufgaben_vorverarbeitung: {e}");
                        return;
                    }
                };
                if let Err(e) = ki_aufgaben_vorverarbeiten(&motor, &vault, &auftrag).await {
                    eprintln!("aufgaben_vorverarbeitung: {e}");
                }
            } => {}
        }
    });
}

/// Runs the cheap post-session brief call in the background for one Cortex folder.
/// Uses the dedicated background slot (never blocking `tutor.panel`) and cancels on vault switch
/// or shutdown. The deterministic local brief is written first; single-writer ordering rejects stale writes.
pub(crate) fn starte_sitzung_steckbrief<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    vault: Vault,
    cortex: String,
    brett_id: String,
    jetzt: DateTime<FixedOffset>,
) {
    if tauri::Manager::try_state::<TutorState>(app).is_none() {
        return;
    }
    let Ok(daten) = crate::sicherung::daten_ordner(app) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let tutor = tauri::Manager::state::<TutorState>(&app);
        let Some(_belegt) = tutor.hintergrund_belege() else {
            return;
        };
        let mut abbruch = tutor.hintergrund_abbruch.subscribe();
        tokio::select! {
            _ = abbruch.changed() => {}
            _ = async {
                let auftrag =
                    match sitzung_steckbrief::auftrag(&vault, Some(&cortex), &brett_id, jetzt) {
                        Ok(a) => a,
                        Err(e) => {
                            eprintln!("sitzung_steckbrief: {e}");
                            return;
                        }
                    };
                let motor = match schneller_motor_aus(&daten, &tutor, STECKBRIEF_MAX_TOKENS).await {
                    Ok(m) => m,
                    Err(e) => {
                        eprintln!("sitzung_steckbrief: {e}");
                        return;
                    }
                };
                if let Err(e) = ki_sitzung_steckbrief_erstellen(&motor, &vault, &auftrag).await {
                    eprintln!("sitzung_steckbrief: {e}");
                }
            } => {}
        }
    });
}

/// Runs the one-shot cheap preprocessing call (notation delta, fallback TOC, formula register)
/// and syncs the resulting delta into the Cortex's `mathe_kontext`.
#[tauri::command]
pub async fn skript_vorverarbeiten(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    quelle: String,
    datei_vault: Option<String>,
    cortex_ordner: Option<String>,
) -> Result<skript_cache::SkriptCache, String> {
    let vault = aktueller_vault(&state)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let auftrag = skript_cache::auftrag(&vault, &quelle).map_err(|e| e.to_string())?;
    let daten = crate::sicherung::daten_ordner(&app)?;
    let motor = schneller_motor_aus(&daten, &tutor, SKRIPT_VORVERARBEITUNG_MAX_TOKENS).await?;
    let res = ki_skript_vorverarbeiten(&motor, &vault, &auftrag)
        .await
        .map_err(|e| e.to_string())?;
    skript_cache_nach_speichern(&state, vault.clone(), &res.cache.quelle, false);
    let _ = kapitel_graph::aus_skript_cache(&vault, &quelle);
    if let Ok(g_auf) = kapitel_graph::auftrag(&vault, &quelle) {
        if let Err(e) = ki_kapitel_graph_verfeinern(&motor, &vault, &g_auf).await {
            eprintln!("kapitel_voraussetzungen: {e}");
        }
    }
    if !res.cache.notations_delta.is_empty()
        && sync_notations_delta_in_cortex(
            &vault,
            &res.cache.quelle,
            &res.cache.notations_delta,
            datei_vault.as_deref(),
            cortex_ordner.as_deref(),
        )?
    {
        crate::index_pfad_aktualisieren(&state, vault, std::path::PathBuf::from(cortex::ORDNER));
    }
    Ok(res.cache)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::objekte::{self, Typ};
    use lern_core::Vault;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-26T12:00:00+01:00").unwrap()
    }

    #[test]
    fn a_click_sets_the_importance_and_the_list_keeps_it() {
        let state = AppState::default();
        assert!(themen_am(&state, jetzt(), "x").is_err());
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap();
        let linsen = objekte::create(&v, Typ::Thema, "Linsen", Some(fach_id))
            .unwrap()
            .id()
            .unwrap()
            .to_string();
        open_vault(&state, dir.path()).unwrap();
        let fach_id = fach_id.to_string();

        let liste = themen_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!(liste.themen.len(), 1);
        let t = &liste.themen[0];
        assert_eq!(
            (t.thema.wichtigkeit, t.thema.gewaehlt, t.anfang),
            (Wichtigkeit::Behalten, None, false)
        );
        assert_eq!((liste.bereit.muss, liste.bereit.tage_bis), (0, None));

        wichtigkeit_setzen_am(&state, jetzt(), &linsen, Some(Wichtigkeit::Muss)).unwrap();
        let liste = themen_am(&state, jetzt(), &fach_id).unwrap();
        let t = &liste.themen[0].thema;
        assert_eq!(
            (t.wichtigkeit, t.gewaehlt),
            (Wichtigkeit::Muss, Some(Wer::Nutzer))
        );
        assert_eq!((liste.bereit.muss, liste.bereit.bereit), (1, 0));
        // The shape the list reads: the topic's fields flat beside the chain.
        let json = serde_json::to_value(&liste).unwrap();
        assert_eq!(json["themen"][0]["wichtigkeit"], "muss");
        assert_eq!(json["themen"][0]["anfang"], false);
        assert_eq!(json["raten"]["behalten"], 0.9);

        assert!(wichtigkeit_setzen_am(&state, jetzt(), "kein-thema", None).is_err());
    }

    #[test]
    fn colour_pause_and_blocks_through_the_commands() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "E4", None).unwrap();
        let fach_id = fach.id().unwrap();
        objekte::create(&v, Typ::Thema, "Gitter", Some(fach_id)).unwrap();
        open_vault(&state, dir.path()).unwrap();
        let fach_id = fach_id.to_string();
        let zeile = || {
            uebersicht::faecher(&v, jetzt().date_naive())
                .unwrap()
                .faecher
                .remove(0)
        };

        let bloecke = themen_bloecke_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!(bloecke.len(), 1);
        assert_eq!(bloecke[0].titel, "Gitter");
        assert!(themen_bloecke_am(&state, jetzt(), "kaputt").is_err());

        fach_farbe_setzen_von(&state, &fach_id, Some("#3A6EA5")).unwrap();
        assert_eq!(zeile().farbe.as_deref(), Some("#3a6ea5"));
        assert!(fach_farbe_setzen_von(&state, &fach_id, Some("blau")).is_err());
        fach_farbe_setzen_von(&state, &fach_id, None).unwrap();
        assert_eq!(zeile().farbe, None);

        fach_pause_setzen_am(&state, jetzt(), &fach_id, true).unwrap();
        assert!(zeile().pausiert);
        fach_pause_setzen_am(&state, jetzt(), &fach_id, false).unwrap();
        assert!(!zeile().pausiert);
    }

    #[test]
    fn rates_and_weekday_limits_are_checked_in_german() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        let r = |muss, behalten, nicht_vergessen| Behaltensraten {
            muss,
            behalten,
            nicht_vergessen,
        };
        raten_setzen_von(&state, r(0.95, 0.85, 0.8)).unwrap();
        assert_eq!(stufen::behaltensraten(&v).behalten, 0.85);
        assert!(raten_setzen_von(&state, r(0.95, 0.6, 0.6))
            .unwrap_err()
            .contains("zwischen 0,70 und 0,99"));
        assert!(raten_setzen_von(&state, r(0.8, 0.9, 0.7))
            .unwrap_err()
            .contains("mindestens dieselbe Zahl"));
        assert_eq!(
            stufen::behaltensraten(&v).behalten,
            0.85,
            "refused changes nothing"
        );

        grenze_tag_setzen_von(&state, 0, Some(30)).unwrap();
        grenze_tag_setzen_von(&state, 6, Some(0)).unwrap();
        let tage = lernzeit::grenze_je_tag(&v);
        assert_eq!((tage[0], tage[1], tage[6]), (Some(30), None, Some(0)));
        grenze_tag_setzen_von(&state, 0, None).unwrap();
        assert_eq!(lernzeit::grenze_je_tag(&v)[0], None);
        assert!(grenze_tag_setzen_von(&state, 7, Some(10)).is_err());
        assert!(grenze_tag_setzen_von(&state, 1, Some(MAX_GRENZE_MIN + 1))
            .unwrap_err()
            .contains("freier Tag"));
    }

    #[test]
    fn quellen_rang_reads_and_updates_subject_priority() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        std::fs::write(
            fach.path.parent().unwrap().join(lern_core::leseplan::DATEI),
            format!(
                "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {fach_id}\nabschnitte:\n- nr: '1'\n  titel: Eins\n  link: haupt.pdf#page=1\n- nr: '2'\n  titel: Zwei\n  link: folien.pdf#page=2\n---\n"
            ),
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        let start = quellen_rang_von(&state, &fach_id).unwrap();
        assert_eq!(start.quellen, ["haupt.pdf", "folien.pdf"]);
        assert_eq!(start.hauptskriptum, None);

        let neu = quellen_rang_setzen_von(
            &state,
            &fach_id,
            &["folien.pdf".into(), "haupt.pdf".into()],
            Some("folien.pdf"),
        )
        .unwrap();
        assert_eq!(neu.hauptskriptum.as_deref(), Some("folien.pdf"));
        assert_eq!(neu.quellen, ["folien.pdf", "haupt.pdf"]);
        assert_eq!(quellen_rang_von(&state, &fach_id).unwrap(), neu);
        assert!(quellen_rang_setzen_von(&state, &fach_id, &["../evil.pdf".into()], None).is_err());
    }

    #[test]
    fn skript_cache_status_and_notations_delta_commands_roundtrip() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("Optik")).unwrap();
        std::fs::write(
            drive.path().join("Optik/Skript.pdf"),
            lern_core::testvault::pdf("Skript", 4),
        )
        .unwrap();
        let dv = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::einlesen(&v, dv).unwrap();
        lern_core::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();
        lern_core::cortex::einrichten(&v, dv, "Optik", lern_core::cortex::Angaben::default())
            .unwrap();
        open_vault(&state, dir.path()).unwrap();

        let s0 = skript_cache_status_von(&state, "Optik/Skript.pdf").unwrap();
        assert_eq!(s0.status, lern_core::skript_cache::CacheStatus::Fehlt);
        assert!(skript_cache_lesen_von(&state, "Optik/Skript.pdf")
            .unwrap()
            .is_none());

        let gesetzt = skript_notations_delta_setzen_von(
            &state,
            "Optik/Skript.pdf",
            &["Gauß-Einheiten".into(), "U statt V".into()],
            Some(&dv.to_string()),
            Some("Optik"),
        )
        .unwrap();
        assert_eq!(gesetzt, vec!["Gauß-Einheiten", "U statt V"]);

        let c = lern_core::cortex::lesen(&v, dv, "Optik").unwrap().unwrap();
        assert_eq!(
            c.angaben.mathe_kontext.as_ref().unwrap().notations_delta,
            vec!["Gauß-Einheiten", "U statt V"]
        );
        let s1 = skript_cache_status_von(&state, "Optik/Skript.pdf").unwrap();
        assert_eq!(s1.status, lern_core::skript_cache::CacheStatus::Aktuell);
        assert!(s1.hat_notations_delta);

        // Correction without explicit cortex args still replaces the pre-existing Cortex delta
        // when the PDF is that Cortex's Prio-1 main script.
        let optik_id = lern_core::dateien::dateien(&v, dv)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Optik/Skript.pdf")
            .unwrap()
            .kennung;
        lern_core::cortex::einrichten(
            &v,
            dv,
            "Optik",
            lern_core::cortex::Angaben {
                hauptskriptum: Some(optik_id),
                mathe_kontext: c.angaben.mathe_kontext,
                ..lern_core::cortex::Angaben::default()
            },
        )
        .unwrap();
        skript_notations_delta_setzen_von(
            &state,
            "Optik/Skript.pdf",
            &["Korrigiert statt Alt".into()],
            None,
            None,
        )
        .unwrap();
        let c2 = lern_core::cortex::lesen(&v, dv, "Optik").unwrap().unwrap();
        assert_eq!(
            c2.angaben.mathe_kontext.unwrap().notations_delta,
            vec!["Korrigiert statt Alt"]
        );
    }

    #[test]
    fn kapitel_graph_and_sitzung_steckbrief_commands_roundtrip() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("Optik")).unwrap();
        std::fs::write(
            drive.path().join("Optik/Skript.pdf"),
            lern_core::testvault::pdf("Skript", 8),
        )
        .unwrap();
        lern_core::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();
        lern_core::pdftext::ablegen(
            &v,
            "Optik/Skript.pdf",
            &[lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Optik".into(),
            }],
        )
        .unwrap();
        let auf = lern_core::skript_cache::auftrag(&v, "Optik/Skript.pdf").unwrap();
        lern_core::skript_cache::annehmen(
            &v,
            &auf,
            &serde_json::json!({
                "notations_delta": [],
                "toc": [
                    {"titel": "1 Strahlenoptik", "ebene": 1, "seite": 1},
                    {"titel": "2 Wellenoptik", "ebene": 1, "seite": 5},
                ],
            }),
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        let g = kapitel_graph_lesen_von(&state, "Optik/Skript.pdf")
            .unwrap()
            .unwrap();
        assert_eq!(g.knoten.len(), 2);
        assert_eq!(g.kanten.len(), 1);
        assert!(sitzung_steckbrief_lesen_von(&state, Some("Optik"))
            .unwrap()
            .is_none());
    }

    #[test]
    fn skript_cache_und_notations_delta_aktualisieren_such_index_sofort() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("Optik")).unwrap();
        std::fs::write(
            drive.path().join("Optik/Skript.pdf"),
            lern_core::testvault::pdf("Skript", 8),
        )
        .unwrap();
        let dv = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::einlesen(&v, dv).unwrap();
        lern_core::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();
        lern_core::cortex::einrichten(&v, dv, "Optik", lern_core::cortex::Angaben::default())
            .unwrap();
        lern_core::pdftext::ablegen(
            &v,
            "Optik/Skript.pdf",
            &[lern_core::quelltext::SeitenText {
                seite: 1,
                text: "Optik Grundlagen".into(),
            }],
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();
        *state.such_index.lock().unwrap() = Some(lern_core::index::Index::open(&v).unwrap());
        assert!(state
            .such_index
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .cortex_cache_fuer_ordner("Optik")
            .unwrap()
            .is_none());

        // Simulate TOC + formula save as performed by `skript_vorverarbeiten`.
        let auf = lern_core::skript_cache::auftrag(&v, "Optik/Skript.pdf").unwrap();
        lern_core::skript_cache::annehmen(
            &v,
            &auf,
            &serde_json::json!({
                "notations_delta": [],
                "toc": [
                    {"titel": "4 InterferometrieAlpha", "ebene": 1, "seite": 7}
                ],
                "formeln": [
                    {"art": "formel", "nummer": "4.2", "titel": "BraggBedingungBeta", "seite": 8, "kurz": "2 d sin(theta) = n lambda"}
                ],
            }),
        )
        .unwrap();

        let start = std::time::Instant::now();
        skript_notations_delta_setzen_von(
            &state,
            "Skript.pdf",
            &["k = 2 pi / lambda".into()],
            Some(&dv.to_string()),
            Some("Optik"),
        )
        .unwrap();

        let budget = std::time::Duration::from_millis(250);
        let (toc_treffer, cortex_eintrag) = loop {
            let guard = state.such_index.lock().unwrap();
            let idx = guard.as_ref().unwrap();
            let hits = idx.search_fast("InterferometrieAlpha", 10).unwrap();
            let cortex_row = idx.cortex_cache_fuer_ordner("Optik").unwrap();
            drop(guard);
            if !hits.is_empty() {
                if let Some(row) = cortex_row {
                    break (hits, row);
                }
            }
            assert!(
                start.elapsed() < budget,
                "TOC- oder Cortex-Eintrag nach skript_notations_delta_setzen nicht innerhalb {budget:?} im such_index"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        assert_eq!(toc_treffer[0].typ.as_deref(), Some("toc"));
        assert_eq!(toc_treffer[0].seite, Some(7));
        assert_eq!(cortex_eintrag.ordner, "Optik");
        assert_eq!(cortex_eintrag.datei_vault, dv.to_string());

        let formel_treffer = state
            .such_index
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .search_fast("BraggBedingungBeta", 10)
            .unwrap();
        assert_eq!(formel_treffer.len(), 1);
        assert_eq!(formel_treffer[0].typ.as_deref(), Some("formel"));
        assert_eq!(formel_treffer[0].seite, Some(8));
    }

    #[test]
    fn hintergrund_slot_blockiert_tutor_panel_nicht_und_ist_abbrechbar() {
        let tutor = TutorState::default();

        // Background preprocessing claims its own slot without blocking the user tutor panel.
        let hg = tutor.hintergrund_belege().expect("background slot free");
        assert!(tutor.hintergrund_belege().is_none());
        let panel = tutor
            .panel
            .belege()
            .expect("user tutor panel must stay free during background preprocessing");
        drop(panel);
        drop(hg);

        // Once released, the background slot is available again.
        let _hg2 = tutor.hintergrund_belege().expect("background slot freed");

        // Vault switch / shutdown cancels waiting background tasks immediately.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut abbruch = tutor.hintergrund_abbruch.subscribe();
            tutor.hintergrund_abbrechen();
            tokio::time::timeout(std::time::Duration::from_millis(100), abbruch.changed())
                .await
                .expect("cancellation must wake subscriber")
                .unwrap();
        });
    }

    #[test]
    fn notations_delta_sync_loest_cortex_ohne_explizite_argumente_auf() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("Optik")).unwrap();
        std::fs::write(
            drive.path().join("Optik/Skript.pdf"),
            lern_core::testvault::pdf("Skript", 4),
        )
        .unwrap();
        let dv = lern_core::dateien::einrichten(&v, drive.path()).unwrap().id;
        lern_core::dateien::einlesen(&v, dv).unwrap();
        lern_core::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();
        // Active Cortex with an older notations_delta and NO hauptskriptum set.
        lern_core::cortex::einrichten(
            &v,
            dv,
            "Optik",
            lern_core::cortex::Angaben {
                mathe_kontext: Some(lern_core::cortex::MatheKontext {
                    notations_delta: vec!["Alt statt Neu".into()],
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        // Short filename without explicit (datei_vault, cortex_ordner) resolves via file inventory
        // and replaces the older mathe_kontext.notations_delta.
        skript_notations_delta_setzen_von(
            &state,
            "Skript.pdf",
            &["Neu statt Alt".into()],
            None,
            None,
        )
        .unwrap();
        let c = lern_core::cortex::lesen(&v, dv, "Optik").unwrap().unwrap();
        assert_eq!(
            c.angaben.mathe_kontext.unwrap().notations_delta,
            vec!["Neu statt Alt"]
        );

        // Same helper used by skript_vorverarbeiten also syncs without explicit args.
        let aktualisiert = sync_notations_delta_in_cortex(
            &v,
            "Optik/Skript.pdf",
            &["Vorverarbeitet".into()],
            None,
            None,
        )
        .unwrap();
        assert!(aktualisiert);
        let c2 = lern_core::cortex::lesen(&v, dv, "Optik").unwrap().unwrap();
        assert_eq!(
            c2.angaben.mathe_kontext.unwrap().notations_delta,
            vec!["Vorverarbeitet"]
        );

        // Disabled Cortex is skipped and never re-enabled.
        lern_core::cortex::entfernen(&v, dv, "Optik").unwrap();
        let aktualisiert = sync_notations_delta_in_cortex(
            &v,
            "Optik/Skript.pdf",
            &["Darf nicht schreiben".into()],
            None,
            None,
        )
        .unwrap();
        assert!(!aktualisiert);
        assert!(
            !lern_core::dateien::schalter(&v, dv, "Optik")
                .unwrap()
                .cortex
        );
    }
}
