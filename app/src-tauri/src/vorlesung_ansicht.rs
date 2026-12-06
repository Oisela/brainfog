//! Tauri commands of the page "Vorlesungen" (VL6). Rules live in `lern_core::vorlesung::ansicht`;
//! cutting a lecture into sections is one call of the model (VL9), only on a click.

use std::path::PathBuf;

use lern_core::verbindungen::{Tutor, ART_ABO};
use lern_core::vorlesung::abschnitte;
use lern_core::vorlesung::ansicht::{self, VorlesungAnsicht, VorlesungTreffer, VorlesungZeile};
use lern_core::vorlesung::{self, datei, ton};
use lern_core::Id;
use lern_ki_http::{
    abschnitte_erstellen, Client, Gegliedert, Konfig, ABSCHNITTE_MAX_TOKENS, OHNE_KEY,
};
use serde::Serialize;
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::tutor::TutorState;
use crate::verbindungen;
use crate::{aktueller_vault, with_vault, AppState};

fn ton_ordner(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(vorlesung::ton_ordner(&daten_ordner(app)?))
}

fn id_von(s: &str) -> Result<Id, String> {
    s.parse().map_err(|_| "Keine gültige ID.".to_string())
}

#[tauri::command]
pub fn vorlesungen_liste(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<VorlesungZeile>, String> {
    let ordner = ton_ordner(&app)?;
    with_vault(&state, |v| ansicht::zeilen(v, &fach, &ordner))
}

#[tauri::command]
pub fn vorlesung_ansicht(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<VorlesungAnsicht, String> {
    let (id, ordner) = (id_von(&id)?, ton_ordner(&app)?);
    with_vault(&state, |v| ansicht::ansicht(v, id, &ordner))
}

#[tauri::command]
pub fn vorlesung_suche(
    state: State<'_, AppState>,
    id: String,
    text: String,
) -> Result<Vec<VorlesungTreffer>, String> {
    let id = id_von(&id)?;
    with_vault(&state, |v| ansicht::suche(v, id, &text))
}

#[tauri::command]
pub fn vorlesung_loeschen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let (id, ordner) = (id_von(&id)?, ton_ordner(&app)?);
    with_vault(&state, |v| ansicht::loeschen(v, &ordner, id))
}

#[tauri::command]
pub fn vorlesung_ton_loeschen(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    ansicht::ton_loeschen(&ton_ordner(&app)?, id_von(&id)?).map_err(|e| e.to_string())
}

/// The sound file and the seconds to play for a place of the text; none when the sound is gone.
#[derive(Debug, Clone, Serialize)]
pub struct Stelle {
    pub pfad: String,
    pub von: u32,
    pub bis: u32,
}

#[tauri::command]
pub fn vorlesung_stelle(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    sekunde: u32,
) -> Result<Option<Stelle>, String> {
    let (id, ordner) = (id_von(&id)?, ton_ordner(&app)?);
    let vault = aktueller_vault(&state)?;
    if !ansicht::ton_da(&ordner, id) {
        return Ok(None);
    }
    let v = abschnitte::lesen(&vault, id).map_err(|e| e.to_string())?;
    let (von, bis) = ansicht::stelle(&v, sekunde);
    // The recording, or the file the lecture was made from (VL8): both play where they lie.
    let Some(pfad) = datei::abspielpfad(&ordner, id) else {
        return Ok(None);
    };
    // The recordings are inside the asset scope of the config; a file he chose lies anywhere, so
    // that one file is let in now, only for the place he asked to hear.
    if pfad != ton::fertig_pfad(&ordner, id) {
        use tauri::Manager;
        app.asset_protocol_scope()
            .allow_file(&pfad)
            .map_err(|e| e.to_string())?;
    }
    Ok(Some(Stelle {
        pfad: pfad.to_string_lossy().into_owned(),
        von,
        bis,
    }))
}

/// Sets a marker at a place of a lecture that is finished (VL8). Only a line is appended to the log.
#[tauri::command]
pub fn vorlesung_marker_an_stelle(
    state: State<'_, AppState>,
    id: String,
    was: vorlesung::Was,
    sekunde: u32,
    text: String,
) -> Result<(), String> {
    let id = id_von(&id)?;
    let vault = aktueller_vault(&state)?;
    vorlesung::marker_an_stelle(&vault, id, was, sekunde, &text)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Cuts a lecture into sections: one call of the fast model of the guided tutor, on its slot so
/// that two never run at once. Without a model or budget the lecture gets sections every ten
/// minutes (`Gegliedert::ausweichen` says why).
#[tauri::command]
pub async fn vorlesung_gliedern(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    id: String,
) -> Result<Gegliedert, String> {
    let id = id_von(&id)?;
    let vault = aktueller_vault(&state)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let heute = chrono::Local::now().date_naive();
    let auftrag = abschnitte::auftrag(&vault, id, heute).map_err(|e| e.to_string())?;
    let v = verbindungen::fuer(&app, Tutor::Gefuehrt)?;
    let modell = v.modelle.schnell.clone();
    #[cfg(feature = "abo-motor")]
    if v.art == ART_ABO {
        let daten = daten_ordner(&app)?;
        let motor = crate::abo_motor::AboTransport::neu(
            &modell,
            "low",
            &daten,
            std::sync::Arc::clone(&tutor.abo),
        );
        return abschnitte_erstellen(&motor, &vault, &auftrag)
            .await
            .map_err(|e| e.to_string());
    }
    if v.art == ART_ABO {
        return Err("Das Abo gibt es in dieser Fassung der App nicht.".into());
    }
    let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
    let konfig = Konfig {
        modell,
        max_tokens: ABSCHNITTE_MAX_TOKENS,
        aufwand: "low".into(),
        ..Konfig::default()
    };
    let client = Client::neu(&key, konfig)
        .map_err(|e| e.to_string())?
        .mit_verbindung(Some(v.id.clone()));
    drop(key);
    abschnitte_erstellen(&client, &vault, &auftrag)
        .await
        .map_err(|e| e.to_string())
}
