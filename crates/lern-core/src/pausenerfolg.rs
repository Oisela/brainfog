//! Independent whiteboard evidence for the Pomodoro break, derived from the session log.

use std::path::Path;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::Value;

use crate::error::Result;
use crate::gehirn::lernstand::{wb_ansatz_wert, WbKontext};
use crate::heute::lerntag;
use crate::log::{self, Event};
use crate::Vault;

#[derive(Debug, Serialize)]
pub struct PausenErfolg {
    pub allein: usize,
    pub gesamt: usize,
    pub satz: Option<String>,
}

pub fn read(
    vault: &Vault,
    now: DateTime<FixedOffset>,
    work_started: DateTime<FixedOffset>,
) -> Result<PausenErfolg> {
    let log = log::read_shared(&vault.path("sitzungen"))?;
    Ok(summarize(&log.events, now, work_started))
}

fn summarize(
    events: &[Event],
    now: DateTime<FixedOffset>,
    work_started: DateTime<FixedOffset>,
) -> PausenErfolg {
    let context = WbKontext::aus(events);
    let today = lerntag(now);
    let mut summary = PausenErfolg {
        allein: 0,
        gesamt: 0,
        satz: None,
    };
    let mut latest: Option<(DateTime<FixedOffset>, &Event, bool)> = None;
    for event in events {
        let Some(kind @ ("wb_ansatz" | "wb_teilaufgabe")) =
            event.get("art").and_then(Value::as_str)
        else {
            continue;
        };
        let Some(time) = event
            .get("t")
            .and_then(Value::as_str)
            .and_then(|stamp| DateTime::parse_from_rfc3339(stamp).ok())
        else {
            continue;
        };
        let is_today = lerntag(time.with_timezone(now.offset())) == today;
        if time > now || (!is_today && time < work_started) {
            continue;
        }
        let is_approach = kind == "wb_ansatz";
        let value = if is_approach {
            event
                .get("urteil")
                .and_then(Value::as_str)
                .zip(event.get("hilfe").and_then(Value::as_u64))
                .and_then(|(verdict, help)| wb_ansatz_wert(verdict, help))
        } else {
            context.teilaufgabe_wert(event, time)
        };
        let Some((independent, _)) = value else {
            continue;
        };
        summary.gesamt += usize::from(is_today);
        if independent {
            summary.allein += usize::from(is_today);
            if time >= work_started && latest.is_none_or(|(prev, ..)| time >= prev) {
                latest = Some((time, event, is_approach));
            }
        }
    }
    if let Some((_, event, is_approach)) = latest {
        let plan = event.get("plan").and_then(Value::as_str).and_then(|id| {
            events.iter().rev().find(|candidate| {
                candidate.get("art").and_then(Value::as_str) == Some("wb_plan")
                    && candidate.get("plan").and_then(Value::as_str) == Some(id)
            })
        });
        summary.satz = Some(sentence(event, plan, is_approach));
    }
    summary
}

fn sentence(event: &Event, plan: Option<&Event>, is_approach: bool) -> String {
    let sheet = plan
        .and_then(|plan| plan.get("blatt")?.as_str())
        .and_then(|name| Path::new(name).file_stem())
        .and_then(|stem| stem.to_str());
    let task = plan
        .and_then(|plan| plan.get("schritte")?.as_array())
        .and_then(|steps| steps.get(usize::try_from(event.get("schritt")?.as_u64()?).ok()?))
        .and_then(|step| step["titel"].as_str());
    let label = match (sheet, task) {
        (Some(sheet), Some(task)) => format!("{sheet}, {task}"),
        (Some(label), None) | (None, Some(label)) => label.to_owned(),
        (None, None) if is_approach => return "Du hast einen Anfang allein gefunden.".into(),
        (None, None) => return "Du hast eine Teilaufgabe allein durchgerechnet.".into(),
    };
    if is_approach {
        format!("Den Anfang hast du allein gefunden ({label}).")
    } else {
        format!("Du hast eine Teilaufgabe allein durchgerechnet ({label}).")
    }
}

#[cfg(test)]
mod tests;
