//! „Auftrag“ and „Üben“ of the writing coach (0.8.30, A5) as Tauri commands. The assignment, its
//! state and the list of words to practise are computed in `lern_core::schreiben`; the page only
//! shows them. Only the proposal of the points needs the AI.

use lern_core::schreiben::aufrufe::PunkteVorschlag;
use lern_core::schreiben::{
    self, auftrag, Auftrag, AuftragInhalt, AuftragStand, Ereignis, UebWort,
};
use lern_core::verbindungen::Tutor;
use lern_core::{Id, Vault};
use lern_ki_http::{schreiben_punkte, Anbieter, SCHREIBEN_PUNKTE_MAX_TOKENS};
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::tutor::TutorState;
use crate::{aktueller_vault, verbindungen, AppState};

fn id_von(text: &str) -> Result<Id, String> {
    text.trim()
        .parse()
        .map_err(|_| format!("Ungültige ID: {text}"))
}

fn fehler(e: lern_core::Error) -> String {
    e.to_string()
}

/// `text` as a Markdown file of the Datei-Vault `datei_vault` (NO10), or `None` for a note.
fn datei_text(datei_vault: Option<&str>, text: &str) -> Result<Option<auftrag::DateiText>, String> {
    datei_vault
        .map(|dv| {
            Ok(auftrag::DateiText {
                vault: id_von(dv)?,
                datei: id_von(text)?,
            })
        })
        .transpose()
}

/// The assignment of a text with the word count and where every point stands; `None` without one.
#[tauri::command]
pub async fn schreiben_auftrag(
    app_state: State<'_, AppState>,
    text: String,
    datei_vault: Option<String>,
) -> Result<Option<AuftragStand>, String> {
    let vault = aktueller_vault(&app_state)?;
    match datei_text(datei_vault.as_deref(), &text)? {
        Some(d) => auftrag::stand_datei(&vault, d),
        None => auftrag::stand(&vault, id_von(&text)?),
    }
    .map_err(fehler)
}

/// Saves the assignment of a text. `stand` is the one the page read (`None` for a new one): if the
/// file changed since, nothing is written.
#[tauri::command]
pub async fn schreiben_auftrag_speichern(
    app_state: State<'_, AppState>,
    text: String,
    inhalt: AuftragInhalt,
    stand: Option<String>,
    datei_vault: Option<String>,
) -> Result<Auftrag, String> {
    let vault = aktueller_vault(&app_state)?;
    match datei_text(datei_vault.as_deref(), &text)? {
        Some(d) => auftrag::schreiben_datei(&vault, d, &inhalt, stand.as_deref()),
        None => auftrag::schreiben(&vault, id_von(&text)?, &inhalt, stand.as_deref()),
    }
    .map_err(fehler)
}

/// „Aus einem anderen Text übernehmen“: the points and limits of `von` become the assignment of `zu`.
#[tauri::command]
pub async fn schreiben_auftrag_uebernehmen(
    app_state: State<'_, AppState>,
    von: String,
    zu: String,
    datei_vault: Option<String>,
) -> Result<Auftrag, String> {
    let vault = aktueller_vault(&app_state)?;
    match datei_text(datei_vault.as_deref(), &zu)? {
        Some(d) => auftrag::uebernehmen_datei(&vault, id_von(&von)?, d),
        None => auftrag::uebernehmen(&vault, id_von(&von)?, id_von(&zu)?),
    }
    .map_err(fehler)
}

/// The texts that have an assignment, to take the points from.
#[tauri::command]
pub async fn schreiben_auftrag_texte(
    app_state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(&app_state)?;
    Ok(auftrag::texte(&vault)
        .map_err(fehler)?
        .iter()
        .map(Id::to_string)
        .collect())
}

/// The words to practise, computed from the log: most frequent first.
#[tauri::command]
pub async fn schreiben_ueben(app_state: State<'_, AppState>) -> Result<Vec<UebWort>, String> {
    let vault = aktueller_vault(&app_state)?;
    schreiben::ueben(&vault).map_err(fehler)
}

/// A misspelling that was repaired (`schreibfehler` in the log): it feeds „Üben“.
#[tauri::command]
pub async fn schreiben_fehler(
    app_state: State<'_, AppState>,
    notiz: String,
    falsch: String,
    richtig: String,
    versuche: u32,
    loesung_gezeigt: bool,
    schnell: Option<bool>,
) -> Result<(), String> {
    let vault = aktueller_vault(&app_state)?;
    let e = Ereignis::Schreibfehler {
        notiz: id_von(&notiz)?,
        falsch,
        richtig,
        versuche: versuche.max(1),
        loesung_gezeigt,
        schnell: schnell.unwrap_or(false),
    };
    schreiben::eintragen(&vault, &e).map_err(fehler)
}

/// One word asked in „Üben“ (`wort_geuebt` in the log, UI5b): right from memory or not.
#[tauri::command]
pub async fn schreiben_geuebt(
    app_state: State<'_, AppState>,
    richtig: String,
    gewusst: bool,
) -> Result<(), String> {
    let vault = aktueller_vault(&app_state)?;
    schreiben::eintragen(&vault, &Ereignis::WortGeuebt { richtig, gewusst }).map_err(fehler)
}

/// He switched the stage „Schnell“ on for this text (`schnell_an` in the log, SW2).
#[tauri::command]
pub async fn schreiben_schnell_an(
    app_state: State<'_, AppState>,
    notiz: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&app_state)?;
    let e = Ereignis::SchnellAn {
        notiz: id_von(&notiz)?,
    };
    schreiben::eintragen(&vault, &e).map_err(fehler)
}

/// His Ja or Nein to a word the coach would move (`wort_vorschlag` in the log, SW1).
#[tauri::command]
pub async fn schreiben_wort_vorschlag(
    app_state: State<'_, AppState>,
    notiz: String,
    wort: String,
    angenommen: bool,
) -> Result<(), String> {
    let vault = aktueller_vault(&app_state)?;
    let e = Ereignis::WortVorschlag {
        notiz: id_von(&notiz)?,
        wort,
        angenommen,
    };
    schreiben::eintragen(&vault, &e).map_err(fehler)
}

/// The proposal of the points: never an `Err` for a missing connection, the page shows `fehler`.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct PunkteAntwort {
    pub punkte: Vec<String>,
    pub kosten_usd: f64,
    pub fehler: Option<String>,
}

async fn vorschlag<A: Anbieter>(t: &A, vault: &Vault, aufgabe: &str) -> PunkteAntwort {
    let auftrag = match PunkteVorschlag::neu(vault, aufgabe) {
        Ok(a) => a,
        Err(e) => {
            return PunkteAntwort {
                fehler: Some(e.to_string()),
                ..PunkteAntwort::default()
            }
        }
    };
    match schreiben_punkte(t, vault, &auftrag).await {
        Ok(r) => PunkteAntwort {
            punkte: r.ergebnis,
            kosten_usd: r.kosten_usd,
            fehler: None,
        },
        Err(e) => PunkteAntwort {
            fehler: Some(e.to_string()),
            ..PunkteAntwort::default()
        },
    }
}

async fn punkte_vorschlagen_mit<A, F, Fut>(
    app_state: &AppState,
    tutor: &TutorState,
    aufgabe: &str,
    motor_laden: F,
) -> PunkteAntwort
where
    A: Anbieter,
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<A, String>>,
{
    let nein = |m: String| PunkteAntwort {
        fehler: Some(m),
        ..PunkteAntwort::default()
    };
    let Ok(vault) = aktueller_vault(app_state) else {
        return nein("Es ist kein Vault offen.".into());
    };
    if let Err(m) = crate::pruefung::pruefe_tutor_nicht_stumm(&vault) {
        return nein(m);
    }
    let Ok(_belegt) = tutor.panel.belege() else {
        return nein("Der Tutor ist gerade beschäftigt.".into());
    };
    let motor = match motor_laden().await {
        Ok(m) => m,
        Err(e) => return nein(e),
    };
    // Re-check after async motor/token load in case a written exam started while waiting.
    if let Err(m) = crate::pruefung::pruefe_tutor_nicht_stumm(&vault) {
        return nein(m);
    }
    vorschlag(&motor, &vault, aufgabe).await
}

/// „Punkte vorschlagen“ from the text of the task, on the connection of the guided tutor with its
/// fast model (subscription or API), like the other AI work of the coach. Nothing is saved: he
/// changes the points before they count.
#[tauri::command]
pub async fn schreiben_punkte_vorschlagen(
    app: AppHandle,
    app_state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    aufgabe: String,
) -> Result<PunkteAntwort, String> {
    Ok(
        punkte_vorschlagen_mit(&app_state, &tutor, &aufgabe, || async {
            let v = verbindungen::fuer(&app, Tutor::Gefuehrt)?;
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
                SCHREIBEN_PUNKTE_MAX_TOKENS,
                false,
            )
            .await
        })
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bad_id_is_refused_in_words() {
        assert!(id_von("kein-id").unwrap_err().contains("Ungültige ID"));
        let id = Id::new();
        assert_eq!(id_von(&format!(" {id} ")).unwrap(), id);
    }

    #[test]
    fn aktive_schriftliche_pruefung_sperrt_schreiben_punkte_vorschlagen_ohne_llm() {
        let (_dir, state, _vault, _probe_id) = crate::pruefung::test_aktive_schriftliche_pruefung();
        let tutor = TutorState::default();
        let antwort = tauri::async_runtime::block_on(punkte_vorschlagen_mit(
            &state,
            &tutor,
            "Schreiben Sie 500 Wörter über Mechanik.",
            || async {
                panic!("LLM must not be called while written exam is active");
                #[allow(unreachable_code)]
                Err::<lern_ki_http::Client, String>(String::new())
            },
        ));
        assert!(antwort.punkte.is_empty());
        assert!(
            antwort
                .fehler
                .as_deref()
                .is_some_and(|m| m.contains("stummgeschaltet")),
            "{antwort:?}"
        );
    }
}
