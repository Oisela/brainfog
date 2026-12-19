//! The buttons of closing a whiteboard (0.7, K5) as Tauri commands: „Aufräumen“ (with
//! handwriting typesetting, K5d) and saving the clean solution next to the sheet (Markdown or
//! PDF). What both do decides `lern_core::bretter::abschluss`.

use std::path::Path;
#[cfg(feature = "abo-motor")]
use std::sync::Arc;

use chrono::Local;
use lern_core::bretter::abschluss::merken::{self, Entscheidung, Vorschlag};
use lern_core::bretter::abschluss::{self, ErkannteNotiz, HandschriftNotiz, Mindmap};
use lern_core::bretter::uebung::{self, FeynmanOffen};
use lern_core::verbindungen::{
    Tutor, ART_ABO, ART_API, ART_GOOGLE_API, ART_OPENAI_ABO, ART_OPENAI_API, ART_OPENROUTER,
};
use lern_core::{Id, Vault};
use lern_ki_http::{
    handschrift_erkennen, Client, Gemini, GeminiKonfig, Konfig, OpenAi, OpenAiKonfig,
    HANDSCHRIFT_MAX_TOKENS, OHNE_KEY,
};
use tauri::State;

use crate::tutor::TutorState;
use crate::verbindungen;
use crate::{aktueller_vault, AppState};

#[tauri::command]
pub async fn abschluss_vorschlag(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<Vorschlag>, String> {
    merken::vorschlag(&aktueller_vault(&state)?, &brett).map_err(|e| e.to_string())
}

/// NO9b: the Feynman points he named in no explanation, per task; the core counts, the window shows.
#[tauri::command]
pub async fn abschluss_feynman_offen(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Vec<FeynmanOffen>, String> {
    uebung::feynman_offen(&aktueller_vault(&state)?, &brett).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn abschluss_entscheiden<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    brett: String,
    plan: String,
    entscheidung: Entscheidung,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = tauri::Manager::state::<AppState>(&app);
        // Keep two confirmations or a vault restore from interleaving the reads and writes.
        let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
        let vault = aktueller_vault(&state)?;
        let proposal = merken::vorschlag(&vault, &brett).map_err(|e| e.to_string())?;
        if !proposal.is_some_and(|p| p.plan == plan) {
            return Err("Der Abschluss gehört nicht mehr zur aktuellen Lektion.".into());
        }
        merken::entscheiden(&vault, &brett, &entscheidung, Local::now().fixed_offset())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Recognizes handwritten notes on the configured `Tutor::Frei` connection (fast model, low
/// effort). Used only when the board actually has unrecognized handwriting.
async fn erkenne_handschrift(
    app: &tauri::AppHandle,
    tutor: &TutorState,
    vault: &Vault,
    titel: &str,
    notizen: &[HandschriftNotiz],
) -> Result<(Vec<ErkannteNotiz>, Vec<String>), String> {
    let daten = crate::sicherung::daten_ordner(app)?;
    erkenne_handschrift_aus(&daten, tutor, vault, titel, notizen).await
}

async fn erkenne_handschrift_aus(
    daten: &Path,
    tutor: &TutorState,
    vault: &Vault,
    titel: &str,
    notizen: &[HandschriftNotiz],
) -> Result<(Vec<ErkannteNotiz>, Vec<String>), String> {
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let v = verbindungen::fuer_aus(daten, Tutor::Frei)?;
    let modell = if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    };
    match v.art.as_str() {
        #[cfg(feature = "abo-motor")]
        ART_ABO => {
            let transport =
                crate::abo_motor::AboTransport::neu(&modell, "low", daten, Arc::clone(&tutor.abo));
            handschrift_erkennen(&transport, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        #[cfg(not(feature = "abo-motor"))]
        ART_ABO => Err("Das Abo gibt es in dieser Fassung der App nicht.".into()),
        ART_OPENAI_ABO => {
            let token = verbindungen::chatgpt_token(false).await?;
            let konfig = OpenAiKonfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                abo: true,
                aufwand: Some("low".into()),
                ..OpenAiKonfig::default()
            };
            let client = OpenAi::neu(&token, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_OPENAI_API => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = OpenAiKonfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: Some("low".into()),
                ..OpenAiKonfig::default()
            };
            let client = OpenAi::neu(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_OPENROUTER => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = OpenAiKonfig {
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: Some("low".into()),
                ..OpenAiKonfig::openrouter(modell)
            };
            let client = OpenAi::openrouter(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_GOOGLE_API => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = GeminiKonfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: Some("low".into()),
                ..GeminiKonfig::default()
            };
            let client = Gemini::neu(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_API => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = Konfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: "low".into(),
                ..Konfig::default()
            };
            let client = Client::neu(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        _ => Err(format!(
            "„{}“ ist kein Sprachmodell und kann hier nicht genutzt werden.",
            v.name
        )),
    }
}

/// Typesets unrecognized handwriting (when a connection is available) and moves the branches on
/// the board (`brett_aendere`), taking nothing away; the map it gives is as written.
#[tauri::command]
pub async fn brett_aufraeumen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
) -> Result<Mindmap, String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = Local::now().fixed_offset();
    let (titel, notizen) =
        abschluss::handschrift_notizen(&vault, &brett).map_err(|e| e.to_string())?;
    // If offline, unconfigured or recognition fails, tidying up still works and keeps the strokes
    // as handwriting branches (nothing is lost, and a later press can recognize them).
    let (erkannt, ungelesen) = if notizen.is_empty() {
        (Vec::new(), Vec::new())
    } else {
        match erkenne_handschrift(&app, &tutor, &vault, &titel, &notizen).await {
            Ok(r) => r,
            Err(fehler) => {
                eprintln!("handschrift_erkennen: {fehler}");
                (Vec::new(), Vec::new())
            }
        }
    };
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    abschluss::aufraeumen_mit_handschrift(&vault, &brett, &erkannt, &ungelesen, jetzt)
        .map_err(|e| e.to_string())
}

/// The mind map as it would be, written nowhere: for refreshing the view, so only the click on
/// „Aufräumen“ writes.
#[tauri::command]
pub async fn brett_mindmap(state: State<'_, AppState>, brett: String) -> Result<Mindmap, String> {
    let vault = aktueller_vault(&state)?;
    abschluss::ansehen(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())
}

/// „Alte Anordnung“: moves back what the last „Aufräumen“ moved.
#[tauri::command]
pub async fn brett_alte_anordnung(state: State<'_, AppState>, brett: String) -> Result<(), String> {
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let vault = aktueller_vault(&state)?;
    abschluss::alte_anordnung(&vault, &brett, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

fn kennung(blatt: Option<String>) -> Result<Option<Id>, String> {
    blatt
        .map(|b| b.parse().map_err(|_| format!("{b} ist keine Kennung")))
        .transpose()
}

/// `blatt` is the fixed ID of the sheet beside the board, if the app knows one; an exercise
/// knows its own. Gives the new file's path in its Datei-Vault.
#[tauri::command]
pub async fn loesung_speichern(
    state: State<'_, AppState>,
    brett: String,
    kachel: String,
    blatt: Option<String>,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let blatt = kennung(blatt)?;
    abschluss::loesung_speichern(&vault, &brett, &kachel, blatt).map_err(|e| e.to_string())
}

/// „Als PDF speichern“: as [`loesung_speichern`], the same solution as `<Titel> Lösung.pdf`.
#[tauri::command]
pub async fn loesung_pdf_speichern(
    state: State<'_, AppState>,
    brett: String,
    kachel: String,
    blatt: Option<String>,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let blatt = kennung(blatt)?;
    abschluss::loesung_pdf_speichern(&vault, &brett, &kachel, blatt).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::bretter::{self, protokoll};
    use lern_core::objekte::{self, Typ};
    use serde_json::json;
    use tauri::Manager;

    #[test]
    fn closing_commands_only_create_cards_on_confirmation_of_the_current_plan() {
        tauri::async_runtime::block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let vault = Vault::init(dir.path()).unwrap();
            vault.set_device("pc").unwrap();
            let fach = lern_core::anlegen::fach_anlegen(&vault, "Elektrodynamik", true).unwrap();
            let thema =
                objekte::create(&vault, Typ::Thema, "Gauß", Some(fach.parse().unwrap())).unwrap();
            let brett = bretter::anlegen(&vault, "Gauß", Some(&fach), None, None)
                .unwrap()
                .id;
            let plan = Id::new().to_string();
            let state = AppState::default();
            *state.vault.lock().unwrap() = Some(vault.clone());
            let app = tauri::test::mock_app();
            app.manage(state);
            let state = || app.state::<AppState>();
            let write = |event: serde_json::Value| {
                protokoll::schreibe(
                    &vault,
                    event.as_object().unwrap().clone(),
                    Local::now().fixed_offset(),
                )
                .unwrap();
            };
            write(json!({"art": "wb_plan", "brett": brett, "plan": plan,
                "ablauf": "lektion", "schritte": [{"titel": "Gauß"}]}));
            assert!(abschluss_vorschlag(state(), brett.clone())
                .await
                .unwrap()
                .is_none());
            write(json!({"art": "wb_plan_ende", "brett": brett, "plan": plan}));
            write(
                json!({"art": "wb_abschluss_vorschlag", "brett": brett, "plan": plan,
                "merken": ["Symmetrie zuerst."], "formeln": [], "karten": [{
                    "art": "formel", "thema": thema.id().unwrap(), "frage": "Welche Formel?",
                    "loesung": "$E = 0$", "warum": "Folgt aus der Symmetrie."
                }]}),
            );
            let proposal = abschluss_vorschlag(state(), brett.clone())
                .await
                .unwrap()
                .unwrap();
            assert!(!proposal.entschieden);
            let mut decision = abschluss::merken::Entscheidung {
                merken: proposal.merken,
                karten: proposal.karten,
                formeln: vec![],
            };
            decision.karten[0].frage = "Was folgt aus der Symmetrie?".into();
            let cards = || objekte::list(&vault, Typ::Karte).unwrap().0;
            assert!(cards().is_empty());
            assert!(abschluss_entscheiden(
                app.handle().clone(),
                brett.clone(),
                Id::new().to_string(),
                decision.clone()
            )
            .await
            .is_err());
            assert!(cards().is_empty());
            assert_eq!(
                abschluss_entscheiden(
                    app.handle().clone(),
                    brett.clone(),
                    plan.clone(),
                    decision.clone()
                )
                .await
                .unwrap()
                .len(),
                1
            );
            assert!(
                abschluss_vorschlag(state(), brett.clone())
                    .await
                    .unwrap()
                    .unwrap()
                    .entschieden
            );
            assert!(
                abschluss_entscheiden(app.handle().clone(), brett, plan, decision)
                    .await
                    .is_err()
            );
            assert_eq!(cards().len(), 1);
        });
    }

    #[test]
    fn erkenne_handschrift_lehnt_ab_wenn_slot_belegt() {
        tauri::async_runtime::block_on(async {
            let daten = tempfile::tempdir().unwrap();
            let vault_dir = tempfile::tempdir().unwrap();
            let vault = Vault::init(vault_dir.path()).unwrap();
            let tutor = TutorState::default();
            let _sperre = tutor.panel.belege().unwrap();

            let err = erkenne_handschrift_aus(daten.path(), &tutor, &vault, "Brett", &[])
                .await
                .unwrap_err();
            assert_eq!(err, lern_ki_http::TutorFehler::Beschaeftigt.to_string());
        });
    }
}
