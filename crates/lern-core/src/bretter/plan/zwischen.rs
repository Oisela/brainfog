//! Inserted lesson tiles, with explicit identities and one board event for all affected tiles.

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Map, Value};

use super::super::platz;
use super::weg::{ABSTAND, KACHEL, NEBEN_SPUR};
use super::{abgelehnt, WegPunkt};
use crate::{Id, Result, Vault};

/// Steps one lesson takes at most; more means the plan was bad, not that one step is missing.
pub const MAX: usize = 5;
/// How far what lies below moves down: the room of a tile and its gap, plus the air the surface
/// keeps between two tiles (`ABSTAND_MIN`) beyond the pitch of the way, so the new tile does not
/// get pushed below the one that moved (it comes last in the log and gives way).
pub(crate) const SCHUB: f64 = KACHEL[1] + ABSTAND + 6.0;
/// Longest title.
pub const MAX_TITEL: usize = 80;

/// A step put in after step `nach` of the plan.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Zwischenschritt.ts"))]
pub struct Zwischenschritt {
    /// After this step of the plan, from 1.
    pub nach: usize,
    /// Section within the chapter, from 1.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abschnitt: Option<usize>,
    /// Stable identity returned to the caller for the next drawing.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub id: Option<String>,
    pub titel: String,
    /// Number („3+1“), main tile, state and place like a step of the plan; `nebenkacheln` stays empty.
    pub weg: WegPunkt,
}

/// What the log says of one inserted step.
pub(super) struct Roh {
    pub nach: usize,
    /// Section within the chapter, from 1.
    pub abschnitt: Option<usize>,
    /// Stable identity returned to the caller for the next drawing.
    pub id: Option<String>,
    pub titel: String,
    pub kachel: Option<String>,
}

pub(super) fn lesen(
    vault: &Vault,
    brett: &str,
    plan: &str,
    log: &[Map<String, Value>],
    gelegt: &BTreeMap<String, DateTime<FixedOffset>>,
) -> Result<Vec<Roh>> {
    let (ordner, _) = super::super::finde(vault, brett)?;
    let brett_log = crate::log::read_shared(&ordner)?;
    // Legacy session-log entries keep the original association on existing boards.
    let mut aus = alt(log, plan, gelegt);
    aus.extend(
        brett_log
            .events
            .iter()
            .filter(|e| {
                e.get("art").and_then(Value::as_str) == Some("brett_einschub")
                    && e.get("plan").and_then(Value::as_str) == Some(plan)
            })
            .filter_map(|e| {
                Some(Roh {
                    nach: usize::try_from(e.get("nach")?.as_u64()?).ok()?,
                    abschnitt: e
                        .get("abschnitt")
                        .and_then(Value::as_u64)
                        .and_then(|n| usize::try_from(n).ok()),
                    id: e.get("id")?.as_str().map(str::to_string),
                    titel: e.get("titel")?.as_str()?.to_string(),
                    kachel: None,
                })
            }),
    );
    for e in brett_log
        .events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("brett_lege"))
    {
        if let (Some(id), Some(kachel)) = (
            e.get("einschub").and_then(Value::as_str),
            e.get("element").and_then(|el| el["id"].as_str()),
        ) {
            if let Some(z) = aus.iter_mut().find(|z| z.id.as_deref() == Some(id)) {
                if z.kachel.is_none() {
                    z.kachel = Some(kachel.to_string());
                }
            }
        }
    }
    Ok(aus)
}

fn alt(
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
                        abschnitt: None,
                        id: None,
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

/// Inserts a step and moves the affected tiles with a single board log entry.
pub fn einfuegen(
    vault: &Vault,
    brett: &str,
    nach: usize,
    abschnitt: Option<usize>,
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
    let punkt = nach
        .checked_sub(1)
        .and_then(|i| st.schritte.get(i))
        .ok_or_else(|| abgelehnt(format!("`nach`: von 1 bis {}.", st.schritte.len())))?;
    let abschnitte: Vec<_> = punkt.teile.iter().filter_map(|t| t.weg.as_ref()).collect();
    let anker = match abschnitt {
        Some(n) => Some(
            n.checked_sub(1)
                .and_then(|i| abschnitte.get(i))
                .copied()
                .ok_or_else(|| {
                    abgelehnt("`abschnitt` ist die Nummer eines Abschnitts dieses Kapitels ab 1.")
                })?,
        ),
        None if abschnitte.is_empty() => punkt.weg.as_ref(),
        None => {
            return Err(abgelehnt(
                "Nenne den `abschnitt` im Kapitel, nach dem du einfügst.",
            ))
        }
    };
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
    if let Some(id) = st
        .zwischen
        .iter()
        .find_map(|z| z.id.as_deref().filter(|_| z.weg.hauptkachel.is_none()))
    {
        return Err(abgelehnt(format!(
            "Zeichne zuerst den offenen Einschub mit `brett_block` und `einschub: {id}`."
        )));
    }
    let davor = st
        .zwischen
        .iter()
        .rfind(|z| z.nach == nach && z.abschnitt == abschnitt)
        .map(|z| &z.weg)
        .or(anker);
    let id = Id::new().to_string();
    let brett_stand = super::super::lesen(vault, brett)?;
    let mut kacheln = Vec::new();
    if let Some(oben) = davor.filter(|w| w.hauptkachel.is_some()) {
        let [x, y, _, h] = oben.platz;
        let (links, rechts) = (x - ABSTAND, x + KACHEL[0] + ABSTAND + NEBEN_SPUR);
        for l in platz::liegt(&brett_stand, &BTreeMap::new()) {
            let [lx, ly, lb, _] = l.kiste;
            if !l.ich && ly >= y + h - 0.5 && lx < rechts && lx + lb > links {
                kacheln.push(l.id);
            }
        }
    }
    let e = json!({
        "art": "brett_einschub", "wer": "tutor", "plan": st.plan, "id": id,
        "nach": nach, "abschnitt": abschnitt, "titel": titel, "kacheln": kacheln,
    });
    super::super::anhaengen(
        vault,
        brett,
        e.as_object().cloned().unwrap_or_default(),
        jetzt,
    )?;
    super::stand(vault, brett)?
        .and_then(|s| {
            s.zwischen
                .into_iter()
                .find(|z| z.id.as_deref() == Some(&id))
        })
        .ok_or_else(|| abgelehnt("Der Schritt steht nicht im Weg."))
}

/// Resolve the tool's explicit drawing target on the current lesson.
pub fn platz_zum_zeichnen(vault: &Vault, brett: &str, id: &str) -> Result<[f64; 4]> {
    super::stand(vault, brett)?
        .filter(|s| s.ablauf == "lektion" && !s.fertig)
        .and_then(|s| s.zwischen.into_iter().find(|z| z.id.as_deref() == Some(id)))
        .filter(|z| z.weg.hauptkachel.is_none())
        .map(|z| z.weg.platz)
        .ok_or_else(|| {
            abgelehnt("Der Einschub fehlt auf diesem Brett oder seine Kachel liegt schon.")
        })
}
