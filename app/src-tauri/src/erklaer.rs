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

/// All `wb_befehl` events for `plan`, oldest first, so the frontend can deliver each new
/// live side-question command once onto its mounted `Erklaer` tile (Karte 3323).
pub fn offene_befehle(vault: &Vault, plan: &str) -> Result<Vec<Event>, String> {
    let log = protokoll::lesen(vault, None).map_err(|e| e.to_string())?;
    Ok(log
        .into_iter()
        .filter(|e| text(e, "art") == Some("wb_befehl") && text(e, "plan") == Some(plan))
        .collect())
}

#[tauri::command]
pub async fn erklaer_proben_offen(
    state: State<'_, AppState>,
    plan: Option<String>,
) -> Result<Vec<Event>, String> {
    let vault = aktueller_vault(&state)?;
    match plan.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(plan) => offene_befehle(&vault, plan),
        None => offene_proben(&vault, Local::now().fixed_offset()),
    }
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

    #[test]
    fn offene_befehle_returns_only_wb_befehl_events_for_the_requested_plan() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let jetzt = Local::now().fixed_offset();
        let neu = lern_core::tafeln::neu(
            &v,
            "Feld",
            lern_core::tafeln::Quelle::Geruest(
                "<div data-schritt=\"1\" data-teil=\"feld\">E</div>",
            ),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = lern_core::tafeln::schreiben(&v, &neu).unwrap().id;
        let plan_a = lern_core::Id::new().to_string();
        let plan_b = lern_core::Id::new().to_string();
        for p in [&plan_a, &plan_b] {
            schreibe(
                &v,
                json!({"art": "wb_probe", "plan": p, "tafel": tafel, "schritte": 1,
                    "teile": [{"name": "feld", "ab": 1}], "regler": [], "befunde": []}),
                jetzt,
            );
            schreibe(
                &v,
                json!({"art": "wb_abschnitt", "plan": p, "punkt": 0, "tafel": tafel,
                    "drehbuch": [{"satz": "Sieh das Feld.", "befehle": [{"schritt": 1}]}]}),
                jetzt,
            );
        }
        let ev_a = lern_core::erklaer::befehl::ereignis(
            &v,
            &plan_a,
            0,
            0,
            &json!([{"zeige": {"art": "kreis", "teil": "feld"}}]),
        )
        .unwrap();
        protokoll::schreibe(&v, ev_a, jetzt).unwrap();
        let ev_b = lern_core::erklaer::befehl::ereignis(&v, &plan_b, 0, 0, &json!([{"weg": true}]))
            .unwrap();
        protokoll::schreibe(&v, ev_b, jetzt).unwrap();

        let gefiltert = offene_befehle(&v, &plan_a).unwrap();
        assert_eq!(gefiltert.len(), 1);
        assert_eq!(text(&gefiltert[0], "plan"), Some(plan_a.as_str()));
        assert_eq!(text(&gefiltert[0], "tafel"), Some(tafel.as_str()));
    }
}
