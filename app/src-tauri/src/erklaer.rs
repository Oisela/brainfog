//! The explanation tiles of a prepared lesson (0.8.9, H5) as Tauri commands: the probes the
//! tutor asked for, how far the preparation is, the sections to play. The rules are in
//! `lern_core::erklaer`; the app writes `wb_probe` through `wb_protokoll`, checked by the core.

use chrono::{DateTime, Duration, FixedOffset, Local};
use lern_core::bretter::protokoll;
use lern_core::erklaer::{self, Abschnitt, Vorbereitung};
use lern_core::log::Event;
use lern_core::Vault;
use serde_json::Value;
use tauri::State;

use crate::{aktueller_vault, AppState};

/// The preparation waits 20 s for a probe (`lern-mcp`, `erklaer_bauen`); an older request finds
/// nobody waiting, and a tile deleted since would be asked for again on every change of the log.
const PROBE_ALTER_S: i64 = 120;

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// Each `wb_probe_bitte` of the last two minutes that no later `wb_probe` of its tile answered,
/// the newest per tile.
pub fn offene_proben(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<Event>, String> {
    let log = protokoll::lesen(vault, None).map_err(|e| e.to_string())?;
    let frisch = |e: &Event| {
        text(e, "t")
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .is_some_and(|t| jetzt - t < Duration::seconds(PROBE_ALTER_S))
    };
    let mut offen: Vec<Event> = Vec::new();
    for (i, e) in log.iter().enumerate() {
        if text(e, "art") != Some("wb_probe_bitte") || !frisch(e) {
            continue;
        }
        let tafel = text(e, "tafel");
        let beantwortet = log[i + 1..]
            .iter()
            .any(|p| text(p, "art") == Some("wb_probe") && text(p, "tafel") == tafel);
        offen.retain(|o| text(o, "tafel") != tafel);
        if !beantwortet {
            offen.push(e.clone());
        }
    }
    Ok(offen)
}

#[tauri::command]
pub async fn erklaer_proben_offen(state: State<'_, AppState>) -> Result<Vec<Event>, String> {
    offene_proben(&aktueller_vault(&state)?, Local::now().fixed_offset())
}

/// The bar of the lesson window: `bereit` of `geplant`, from the log.
#[tauri::command]
pub async fn erklaer_stand(
    state: State<'_, AppState>,
    plan: String,
    geplant: usize,
) -> Result<Vorbereitung, String> {
    erklaer::stand(&aktueller_vault(&state)?, &plan, geplant).map_err(|e| e.to_string())
}

/// The newest section of each point, to play.
#[tauri::command]
pub async fn erklaer_abschnitte(
    state: State<'_, AppState>,
    plan: String,
) -> Result<Vec<Abschnitt>, String> {
    erklaer::abschnitte(&aktueller_vault(&state)?, &plan).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn schreibe(v: &Vault, e: Value, jetzt: DateTime<FixedOffset>) {
        protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt).unwrap();
    }

    #[test]
    fn open_probes_are_the_fresh_requests_without_an_answer_one_per_tile() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let tafel = |titel: &str| {
            let neu = lern_core::tafeln::neu(
                &v,
                titel,
                lern_core::tafeln::Quelle::Geruest("<p data-schritt=\"1\" data-teil=\"a\">A</p>"),
                None,
                &[],
                Local::now().fixed_offset(),
            )
            .unwrap();
            lern_core::tafeln::schreiben(&v, &neu).unwrap().id
        };
        let (a, b, c) = (tafel("A"), tafel("B"), tafel("C"));
        let plan = lern_core::Id::new().to_string();
        let jetzt = Local::now().fixed_offset();
        let bitte = |t: &str| json!({"art": "wb_probe_bitte", "plan": plan, "tafel": t});
        // An old request finds nobody waiting.
        schreibe(&v, bitte(&c), jetzt - Duration::minutes(5));
        schreibe(&v, bitte(&a), jetzt);
        schreibe(&v, bitte(&b), jetzt);
        schreibe(&v, bitte(&b), jetzt);
        let probe = json!({"art": "wb_probe", "plan": plan, "tafel": a, "schritte": 1,
            "teile": [{"name": "a", "ab": 1}], "regler": [], "befunde": []});
        schreibe(&v, probe, jetzt);
        let offen = offene_proben(&v, jetzt).unwrap();
        let tafeln: Vec<_> = offen.iter().map(|e| text(e, "tafel").unwrap()).collect();
        assert_eq!(tafeln, [b.as_str()]);
        // Asked for again after its answer: open again.
        schreibe(&v, bitte(&a), jetzt);
        assert_eq!(offene_proben(&v, jetzt).unwrap().len(), 2);
    }
}
