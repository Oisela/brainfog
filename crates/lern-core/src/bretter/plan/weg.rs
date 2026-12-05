//! KW1: the way of a lesson of big tiles. Each step has one main tile (its Erklärkachel, else the
//! first tile of its first block), a number and a state, and the main tiles stand in one column in
//! plan order with room kept for the steps to come. All of it is computed from the logs on every
//! read; nothing is stored (`docs/format/whiteboard.md`, „Der Weg der Lektion“).

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::{Map, Value};

use super::super::block::Quelle;
use super::super::platz::{self, Kiste};
use super::super::protokoll;
use super::PlanPunkt;
use crate::{Result, Vault};

/// Where a step is on the way. Unlike the dots of the bar, a step the plan already passed but now
/// lies after the place he went on from („Von hier weiter“) is `war_dran`, not `kommt`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WegZustand.ts"))]
pub enum WegZustand {
    Fertig,
    Aktuell,
    Kommt,
    WarDran,
}

/// A step of a lesson as a big tile on the way.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WegPunkt.ts"))]
pub struct WegPunkt {
    /// From 1, as he says it („von der Zwei weiter“).
    pub nummer: usize,
    /// The ID of the main tile on the board; none before the step laid one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hauptkachel: Option<String>,
    pub zustand: WegZustand,
    /// Tiles beside the main tile that are not the lesson (his questions, KW4); empty until then.
    pub nebenkacheln: Vec<String>,
    /// `[x, y, b, h]` in board units: where the main tile lies, else the room kept for it below
    /// the one before.
    pub platz: [f64; 4],
    /// KW2: the place in the script of the step, as its first `wb_schritt` with one has it, for
    /// the small line „Skriptum S. 41“ on the tile.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub quelle: Option<Quelle>,
    /// KW10: the topic of the lesson came up often in past exams, as the core counts it
    /// (`altpruefung::Relevanz::pruefungsrelevant`); the tile then wears a small mark.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub pruefungsrelevant: bool,
}

/// The size a section's tile is laid at, in board units: the size its probe ran at (960 × 540
/// px, `app/src/brett/lektion.ts`, `KACHEL`). A step to come keeps this much room.
const KACHEL: [f64; 2] = [96.0, 54.0];
/// Between two main tiles of the column, in board units (as between two chapters in the app).
const ABSTAND: f64 = 4.0;

/// Sets `weg` on each step of the lesson `plan` on `brett`; `bei` is the step it is at.
pub(super) fn setze(
    vault: &Vault,
    brett: &str,
    plan: &str,
    bei: Option<usize>,
    fertig: bool,
    schritte: &mut [PlanPunkt],
) -> Result<()> {
    let log = protokoll::lesen(vault, Some(brett))?;
    let st = super::super::lesen(vault, brett)?;
    let liegt: BTreeMap<String, platz::Liegt> = platz::liegt(&st, &BTreeMap::new())
        .into_iter()
        .map(|l| (l.id.clone(), l))
        .collect();
    let (weitest, erste, mut quellen) = aus_log(&log, plan);
    let ziel = |id: &str| {
        st.elemente
            .iter()
            .find(|l| l.element.get("id").and_then(Value::as_str) == Some(id))
            .filter(|l| l.element.get("art").and_then(Value::as_str) == Some("tafel"))
            .and_then(|l| l.element.get("ziel")?.as_str().map(str::to_string))
    };
    let erklaer = |id: &str| {
        ziel(id).is_some_and(|t| {
            crate::tafeln::lesen(vault, &t).is_ok_and(|i| i.tafel.geruest.is_some())
        })
    };
    let haupt: Vec<Option<String>> = schritte
        .iter()
        .enumerate()
        .map(|(i, s)| {
            s.kacheln
                .iter()
                .find(|k| erklaer(k))
                .cloned()
                .or_else(|| erste.get(&i).cloned())
                .filter(|k| liegt.contains_key(k))
        })
        .collect();
    let plaetze = spalte(&haupt, &liegt);
    let relevant = pruefungsrelevant(vault, st.cortex.as_deref(), &log, plan);
    for (i, s) in schritte.iter_mut().enumerate() {
        s.weg = Some(WegPunkt {
            nummer: i + 1,
            hauptkachel: haupt[i].clone(),
            zustand: zustand(i, bei, weitest, fertig),
            nebenkacheln: neben(&log, plan, i),
            platz: plaetze[i],
            quelle: quellen.remove(&i),
            pruefungsrelevant: relevant,
        });
    }
    Ok(())
}

/// The side tiles of step `i` of `plan` (KW4), in log order.
fn neben(log: &[Map<String, Value>], plan: &str, i: usize) -> Vec<String> {
    log.iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_nebenkachel")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
                && e.get("schritt").and_then(Value::as_u64) == Some(i as u64)
        })
        .filter_map(|e| e.get("kachel")?.as_str().map(str::to_string))
        .collect()
}

/// Whether the topic of the lesson (`thema` of its `wb_plan`, in the subject of the board's
/// Cortex) is often asked in past exams. Without topic, subject or sittings it is not.
fn pruefungsrelevant(
    vault: &Vault,
    cortex: Option<&str>,
    log: &[Map<String, Value>],
    plan: &str,
) -> bool {
    let thema = log.iter().rev().find_map(|e| {
        (e.get("art").and_then(Value::as_str) == Some("wb_plan")
            && e.get("plan").and_then(Value::as_str) == Some(plan))
        .then(|| e.get("thema").and_then(Value::as_str))
        .flatten()
    });
    let (Some(cortex), Some(thema)) = (cortex, thema) else {
        return false;
    };
    let Ok(Some(fach)) = protokoll::fach_des_cortex(vault, cortex) else {
        return false;
    };
    let themen = protokoll::themen_des_cortex(vault, cortex).unwrap_or_default();
    let Some(t) = themen.iter().find(|t| t.id == thema) else {
        return false;
    };
    crate::lehrhinweise::relevanz(vault, fach, &t.id, &t.titel)
        .is_some_and(|r| r.pruefungsrelevant())
}

/// Before the step it is at done, it current; after it, `war_dran` up to the farthest step ever
/// begun, then to come. All done once the plan ended.
fn zustand(i: usize, bei: Option<usize>, weitest: Option<usize>, fertig: bool) -> WegZustand {
    match bei {
        _ if fertig => WegZustand::Fertig,
        Some(b) if i < b => WegZustand::Fertig,
        Some(b) if i == b => WegZustand::Aktuell,
        _ if weitest.is_some_and(|w| i <= w) => WegZustand::WarDran,
        _ => WegZustand::Kommt,
    }
}

type AusLog = (
    Option<usize>,
    BTreeMap<usize, String>,
    BTreeMap<usize, Quelle>,
);

/// From the log of the board: the farthest step of `plan` ever begun, per step the first tile of
/// its first block that named one, and per step its first place in the script.
fn aus_log(log: &[Map<String, Value>], plan: &str) -> AusLog {
    let mut weitest: Option<usize> = None;
    let mut bei: Option<usize> = None;
    let mut erste = BTreeMap::new();
    let mut quellen = BTreeMap::new();
    for e in log {
        match e.get("art").and_then(Value::as_str).unwrap_or_default() {
            "wb_schritt" if e.get("plan").and_then(Value::as_str) == Some(plan) => {
                let s = e.get("schritt").and_then(Value::as_u64).map(|s| s as usize);
                weitest = weitest.max(s);
                bei = s;
                let q = e.get("quelle").cloned();
                if let (Some(s), Some(q)) = (s, q.and_then(|q| serde_json::from_value(q).ok())) {
                    quellen.entry(s).or_insert(q);
                }
            }
            // A new plan on the board, or this one's end, ends its steps.
            "wb_plan" | "wb_plan_ende" => bei = None,
            "wb_block" => {
                let k = e
                    .get("kacheln")
                    .and_then(|k| k.get(0))
                    .and_then(Value::as_str);
                if let (Some(s), Some(k)) = (bei, k) {
                    erste.entry(s).or_insert_with(|| k.to_string());
                }
            }
            _ => {}
        }
    }
    (weitest, erste, quellen)
}

/// The column of main tiles: one that lies keeps its box; a step without one gets the room below
/// the step before, at the column's left edge. The column starts at the first main tile that
/// lies (counting back the room of the steps before it), else right of all that lies.
fn spalte(haupt: &[Option<String>], liegt: &BTreeMap<String, platz::Liegt>) -> Vec<Kiste> {
    let kiste = |i: usize| {
        haupt[i]
            .as_ref()
            .and_then(|k| liegt.get(k))
            .map(|l| l.kiste)
    };
    let hoehe = |i: usize| kiste(i).map_or(KACHEL[1], |k| k[3]);
    let (x, mut y) = match (0..haupt.len()).find_map(|i| kiste(i).map(|k| (i, k))) {
        Some((i, k)) => (k[0], k[1] - (0..i).map(|j| hoehe(j) + ABSTAND).sum::<f64>()),
        None => {
            let rechts = liegt
                .values()
                .map(|l| l.kiste[0] + l.kiste[2] + ABSTAND)
                .fold(0.0, f64::max);
            (rechts, 0.0)
        }
    };
    (0..haupt.len())
        .map(|i| {
            let k = kiste(i).unwrap_or([x, y, KACHEL[0], KACHEL[1]]);
            y = k[1] + k[3] + ABSTAND;
            k
        })
        .collect()
}

/// The room the way keeps for main tiles not laid yet, as boxes in the way of every new tile
/// the core places (`platz::lege`), so nothing else lands where a step to come will stand.
pub fn freigehalten(vault: &Vault, brett: &str) -> Result<Vec<platz::Liegt>> {
    let Some(st) = super::stand(vault, brett)? else {
        return Ok(Vec::new());
    };
    if st.fertig {
        return Ok(Vec::new());
    }
    Ok(st
        .schritte
        .iter()
        .filter_map(|s| s.weg.as_ref())
        .filter(|w| w.hauptkachel.is_none())
        .map(|w| platz::Liegt {
            id: String::new(),
            kiste: w.platz,
            art: "weg".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_state_of_each_step_follows_where_it_is_and_how_far_it_went() {
        use WegZustand::*;
        let z = |bei, weitest, fertig| {
            (0..4)
                .map(|i| zustand(i, bei, weitest, fertig))
                .collect::<Vec<_>>()
        };
        assert_eq!(z(None, None, false), [Kommt, Kommt, Kommt, Kommt]);
        assert_eq!(z(Some(1), Some(1), false), [Fertig, Aktuell, Kommt, Kommt]);
        // Back at 1 after 3 was begun: 2 and 3 were there already.
        assert_eq!(
            z(Some(1), Some(3), false),
            [Fertig, Aktuell, WarDran, WarDran]
        );
        assert_eq!(z(Some(1), Some(3), true), [Fertig; 4]);
    }
}
