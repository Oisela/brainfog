//! LK5: a step the tutor puts between two steps of the lesson when the tiles leave something out
//! (a calculation or a thought missing). It is one line in the log (`wb_zwischenschritt`), nothing
//! else: the plan, its numbers and „Von hier weiter“ stay as they are. The way computes the number
//! („3+1“ is the first one after step 3), the place in the column and the tile from the log; the
//! tiles below move down once, when the step is put in, as ordinary `brett_aendere` lines.

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Map, Value};

use super::super::abschluss::verschoben;
use super::super::platz;
use super::super::protokoll;
use super::weg::{ABSTAND, KACHEL, NEBEN_SPUR};
use super::{abgelehnt, WegPunkt};
use crate::{Result, Vault};

/// Steps one lesson takes at most; more means the plan was bad, not that one step is missing.
pub const MAX: usize = 5;
/// How far what lies below moves down: the room of a tile and its gap, plus the air the surface
/// keeps between two tiles (`ABSTAND_MIN`) beyond the pitch of the way, so the new tile does not
/// get pushed below the one that moved (it comes last in the log and gives way).
const SCHUB: f64 = KACHEL[1] + ABSTAND + 6.0;
/// Longest title.
pub const MAX_TITEL: usize = 80;

/// A step put in after step `nach` of the plan.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Zwischenschritt.ts"))]
pub struct Zwischenschritt {
    /// After this step of the plan, from 1.
    pub nach: usize,
    pub titel: String,
    /// Number („3+1“), main tile, state and place like a step of the plan; `nebenkacheln` stays empty.
    pub weg: WegPunkt,
}

/// What the log says of one inserted step.
pub(super) struct Roh {
    pub nach: usize,
    pub titel: String,
    /// The first tile of the first block written after the line that was laid after it: the
    /// tutor draws the step right after he put it in. None until then.
    pub kachel: Option<String>,
}

/// The inserted steps of `plan` in the order they were put in. `gelegt`: when each tile was laid.
pub(super) fn lesen(
    log: &[Map<String, Value>],
    plan: &str,
    gelegt: &BTreeMap<String, DateTime<FixedOffset>>,
) -> Vec<Roh> {
    let zeit = |e: &Map<String, Value>| {
        e.get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
    };
    let mut aus: Vec<(Roh, Option<DateTime<FixedOffset>>)> = Vec::new();
    let mut offen: Option<usize> = None;
    for e in log {
        match e.get("art").and_then(Value::as_str).unwrap_or_default() {
            "wb_zwischenschritt" if e.get("plan").and_then(Value::as_str) == Some(plan) => {
                let (Some(nach), Some(titel)) = (
                    e.get("nach").and_then(Value::as_u64),
                    e.get("titel").and_then(Value::as_str),
                ) else {
                    continue;
                };
                aus.push((
                    Roh {
                        nach: nach as usize,
                        titel: titel.to_string(),
                        kachel: None,
                    },
                    zeit(e),
                ));
                offen = Some(aus.len() - 1);
            }
            "wb_block" => {
                let Some(i) = offen else { continue };
                let seit = aus[i].1;
                let neu = e
                    .get("kacheln")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .find(|k| match (gelegt.get(*k), seit) {
                        (Some(t), Some(s)) => *t >= s,
                        _ => false,
                    });
                if let Some(k) = neu {
                    aus[i].0.kachel = Some(k.to_string());
                    offen = None;
                }
            }
            // Another plan on the board ends the wait.
            "wb_plan" => offen = None,
            _ => {}
        }
    }
    aus.into_iter().map(|(r, _)| r).collect()
}

/// „3+1“: the `k`-th (from 1) step after step `nach`.
pub(super) fn nummer(nach: usize, k: usize) -> String {
    format!("{nach}+{k}")
}

/// Puts a step after step `nach` (from 1) of the lesson on `brett`: moves what lies below the
/// tile of the step before it down by the room of one tile, then writes the line. The tutor draws
/// the tile afterwards, with the tools he has; it takes the place that is kept.
pub fn einfuegen(
    vault: &Vault,
    brett: &str,
    nach: usize,
    titel: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Zwischenschritt> {
    let Some(st) = super::stand(vault, brett)? else {
        return Err(abgelehnt("Auf diesem Whiteboard läuft keine Lektion."));
    };
    if st.ablauf != "lektion" || st.fertig {
        return Err(abgelehnt(
            "Einen Schritt fügst du nur in eine laufende Lektion ein.",
        ));
    }
    if st
        .schritte
        .iter()
        .any(|s| s.teile.iter().any(|t| t.weg.is_some()))
    {
        return Err(abgelehnt(
            "In einer Lektion mit Kapiteln gibt es noch keine eingefügten Schritte; erklär es in der nächsten Kachel.",
        ));
    }
    if nach == 0 || nach > st.schritte.len() {
        return Err(abgelehnt(format!(
            "`nach`: der Punkt, nach dem der Schritt kommt, von 1 bis {}.",
            st.schritte.len()
        )));
    }
    let titel = titel.trim();
    let n = titel.chars().count();
    if n == 0 || n > MAX_TITEL || titel.contains('\n') {
        return Err(abgelehnt(format!(
            "`titel`: eine Zeile, 1 bis {MAX_TITEL} Zeichen."
        )));
    }
    if st.zwischen.len() >= MAX {
        return Err(abgelehnt(format!(
            "Es sind schon {MAX} Schritte eingefügt; mehr trägt die Lektion nicht."
        )));
    }
    if st.zwischen.iter().any(|z| z.weg.hauptkachel.is_none()) {
        return Err(abgelehnt(
            "Zeichne zuerst die Kachel des Schritts, den du zuletzt eingefügt hast.",
        ));
    }
    // The entry above the new one in the column: the last inserted after the same step, else the step.
    let davor = st
        .zwischen
        .iter()
        .rfind(|z| z.nach == nach)
        .map(|z| &z.weg)
        .or(st.schritte[nach - 1].weg.as_ref());
    let k = st.zwischen.iter().filter(|z| z.nach == nach).count() + 1;
    let brett_stand = super::super::lesen(vault, brett)?;
    let mut ereignisse: Vec<Map<String, Value>> = Vec::new();
    if let Some(oben) = davor.filter(|w| w.hauptkachel.is_some()) {
        let [x, y, _, h] = oben.platz;
        let (links, rechts) = (x - ABSTAND, x + KACHEL[0] + ABSTAND + NEBEN_SPUR);
        let unten = y + h - 0.5;
        for l in platz::liegt(&brett_stand, &BTreeMap::new()) {
            let [lx, ly, lb, _] = l.kiste;
            if ly >= unten && lx < rechts && lx + lb > links {
                let Some(el) = brett_stand
                    .elemente
                    .iter()
                    .find(|e| e.element.get("id").and_then(Value::as_str) == Some(&l.id))
                else {
                    continue;
                };
                let felder = verschoben(&el.element, [0.0, SCHUB]);
                if let Some(e) =
                    json!({"art": "brett_aendere", "id": l.id, "felder": felder, "wer": "tutor"})
                        .as_object()
                        .cloned()
                {
                    ereignisse.push(e);
                }
            }
        }
    }
    if !ereignisse.is_empty() {
        super::super::anhaengen_alle(vault, brett, ereignisse, jetzt)?;
    }
    let e = json!({
        "art": "wb_zwischenschritt", "brett": brett, "plan": st.plan,
        "nach": nach, "titel": titel,
    });
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    let neu = super::stand(vault, brett)?
        .and_then(|s| s.zwischen.into_iter().filter(|z| z.nach == nach).nth(k - 1))
        .ok_or_else(|| abgelehnt("Der Schritt steht nicht im Weg."))?;
    Ok(neu)
}
