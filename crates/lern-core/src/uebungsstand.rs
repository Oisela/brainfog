//! Where each part of an exercise sheet stands (0.8.21, K3, `docs/format/fach.md`): explained,
//! worked out, shown or open, always computed from the logs and never stored. The exercise on the
//! whiteboard names its sheet by ID (`wb_plan.pruefung`, since K3) or, on older whiteboards, only
//! by file name (`wb_plan.blatt`, matched to the sheet's `link`); its parts are places in the plan
//! (`schritt`, `teil`), which become the `nr` of the sheet's part here.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::Value;

use crate::ablauf::Note;
use crate::altpruefung::{Art, Pruefung};
use crate::blatt::{self, TeilStand};
use crate::bretter::uebung::{teil_buchstabe, zahlen};
use crate::gehirn::lernstand::{Versuch, WbKontext};
use crate::log::Event;
use crate::{pdf, Id};

/// The state of a part as the subject shows it, taken from the latest completed event.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "UebungStand.ts"))]
pub enum UebungStand {
    #[default]
    Offen,
    /// Worked out (alone or with help), not explained yet.
    Gerechnet,
    /// Worked out, explaining skipped (test point 15).
    Uebersprungen,
    /// The tutor wrote the whole solution: "Zeitdruck" or "nur zeigen" (test point 16).
    Gezeigt,
    /// He explained it, with or without a correction at the end (test point 14).
    Erklaert,
}

/// A part of a sheet: its state and its attempts on the whiteboard (for coming again).
#[derive(Debug, Clone, Default)]
pub(crate) struct TeilVerlauf {
    pub stand: UebungStand,
    pub versuche: Vec<Versuch>,
}

#[derive(Default)]
struct Spur {
    fertig: bool,
    letzter_stand: Option<(Option<DateTime<FixedOffset>>, UebungStand)>,
    versuche: Vec<Versuch>,
}

impl Spur {
    fn setze_stand(&mut self, t: Option<DateTime<FixedOffset>>, stand: UebungStand) {
        let neuer = match (self.letzter_stand, t) {
            (Some((Some(alt), _)), Some(neu)) => neu >= alt,
            _ => true,
        };
        if neuer {
            self.letzter_stand = Some((t, stand));
        }
    }

    fn stand(&self) -> UebungStand {
        if let Some((_, stand)) = self.letzter_stand {
            stand
        } else if self.fertig {
            UebungStand::Gerechnet
        } else {
            UebungStand::Offen
        }
    }
}

/// The step shown at the top of the ladder (`hilfe: 4`) is help: he works on after it. Only the
/// whole solution from the tutor is shown.
fn ist_gezeigt(e: &Event) -> bool {
    let text = |k: &str| e.get(k).and_then(Value::as_str);
    if text("art") != Some("wb_ansatz") || text("urteil") != Some("gezeigt") {
        return false;
    }
    let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
    text("grund") == Some("zeitdruck") || hilfe < 4
}

/// Every part of the given sheets with anything in the logs, by `(sheet, nr)`. Answers of
/// `blatt_stand` count as worked out; the whiteboard adds shown and explained.
pub(crate) fn verlauf(
    sitzungen: &[Event],
    pruefungen: &[&Pruefung],
) -> BTreeMap<(Id, String), TeilVerlauf> {
    let blaetter: Vec<&Pruefung> = pruefungen
        .iter()
        .copied()
        .filter(|p| p.art == Art::Uebung)
        .collect();
    let mut spuren: BTreeMap<(Id, String), Spur> = BTreeMap::new();

    for a in blatt::antworten(sitzungen) {
        if a.stand != TeilStand::Offen {
            spuren.entry((a.blatt, a.nr)).or_default().fertig = true;
        }
    }

    let orte = orte(sitzungen, &blaetter);
    let ctx = WbKontext::aus(sitzungen);
    // Track shown solutions per plan-part so a later independent session is not downgraded.
    let mut gezeigt_teile: BTreeSet<(&str, u64, Option<u64>)> = BTreeSet::new();
    for e in sitzungen {
        if ist_gezeigt(e) {
            if let (Some(plan), Some(schritt)) = (
                e.get("plan").and_then(Value::as_str),
                e.get("schritt").and_then(Value::as_u64),
            ) {
                gezeigt_teile.insert((plan, schritt, e.get("teil").and_then(Value::as_u64)));
            }
        }
    }

    for e in sitzungen {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        let (Some(plan), Some(schritt)) = (text("plan"), e.get("schritt").and_then(Value::as_u64))
        else {
            continue;
        };
        let teil = e.get("teil").and_then(Value::as_u64);
        let Some(ort) = orte.get(&(plan.to_string(), schritt, teil)) else {
            continue;
        };
        let s = spuren.entry(ort.clone()).or_default();
        let zeit = || text("t").and_then(|t| DateTime::parse_from_rfc3339(t).ok());
        match text("art") {
            Some("wb_teilaufgabe") => {
                let Some(t) = zeit() else {
                    continue;
                };
                let Some((allein, _)) = ctx.teilaufgabe_wert(e, t) else {
                    continue;
                };
                // A shown plan-part was not his work: it comes again like one he could not do.
                let (stand, note) = if gezeigt_teile.contains(&(plan, schritt, teil)) {
                    (UebungStand::Gezeigt, Note::Nochmal)
                } else {
                    (
                        UebungStand::Gerechnet,
                        if allein { Note::Gut } else { Note::Schwer },
                    )
                };
                s.setze_stand(Some(t), stand);
                s.versuche.push(Versuch {
                    tag: t.date_naive(),
                    note,
                });
            }
            Some("wb_ansatz") if ist_gezeigt(e) => {
                s.setze_stand(zeit(), UebungStand::Gezeigt);
            }
            Some("wb_erklaeren") => match text("urteil") {
                Some("ohne_korrektur" | "mit_korrektur") => {
                    s.setze_stand(zeit(), UebungStand::Erklaert);
                }
                Some("uebersprungen") => s.setze_stand(zeit(), UebungStand::Uebersprungen),
                _ => {}
            },
            _ => {}
        }
    }

    spuren
        .into_iter()
        .map(|(k, mut s)| {
            let stand = s.stand();
            s.versuche.sort_by_key(|v| v.tag);
            (
                k,
                TeilVerlauf {
                    stand,
                    versuche: s.versuche,
                },
            )
        })
        .collect()
}

/// `(plan, schritt, teil)` of every exercise plan whose sheet file is the `link` of a sheet, to
/// `(sheet, nr)`. A task is the first number in its title ("Aufgabe 3: …"), else its place; a
/// part its letter ("b) …"), else its place. A place without a matching `nr` stays out.
fn orte(
    sitzungen: &[Event],
    blaetter: &[&Pruefung],
) -> BTreeMap<(String, u64, Option<u64>), (Id, String)> {
    let mut out = BTreeMap::new();
    for e in sitzungen {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        if text("art") != Some("wb_plan") || text("ablauf") != Some("uebung") {
            continue;
        }
        let Some(plan) = text("plan") else {
            continue;
        };
        // The sheet's ID since K3; older whiteboards only name the file.
        let id = text("pruefung").and_then(|p| p.parse::<Id>().ok());
        let datei = text("blatt").map(|d| d.trim().to_lowercase());
        let Some(p) = blaetter.iter().find(|p| match (id, &datei) {
            (Some(id), _) => p.id == id,
            (None, Some(datei)) => p
                .link
                .as_deref()
                .and_then(pdf::verweis)
                .is_some_and(|v| v.datei.to_lowercase() == *datei),
            (None, None) => false,
        }) else {
            continue;
        };
        let schritte = e.get("schritte").and_then(Value::as_array);
        for (i, s) in schritte.into_iter().flatten().enumerate() {
            let titel = s.get("titel").and_then(Value::as_str).unwrap_or_default();
            let aufgabe = zahlen(titel).first().copied().unwrap_or(i as u32 + 1);
            let teile = s.get("teile").and_then(Value::as_array);
            let teile: Vec<&str> = teile
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let mut setze = |teil: Option<u64>, nr: String| {
                if let Some(t) = p.teilaufgaben.iter().find(|t| gleich(&t.nr, &nr)) {
                    out.insert((plan.to_string(), i as u64, teil), (p.id, t.nr.clone()));
                }
            };
            if teile.is_empty() {
                setze(None, aufgabe.to_string());
            }
            for (j, t) in teile.iter().enumerate() {
                let b = teil_buchstabe(t)
                    .map(|(b, _)| b)
                    .or_else(|| (j < 26).then_some((b'a' + j as u8) as char));
                if let Some(b) = b {
                    setze(Some(j as u64), format!("{aufgabe}{b}"));
                }
            }
        }
    }
    out
}

/// `1a`, `1 a)` and `1.A` name the same part.
fn gleich(nr: &str, kandidat: &str) -> bool {
    let rein = |s: &str| -> String {
        s.chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_lowercase())
            .collect()
    };
    rein(nr) == rein(kandidat)
}

#[cfg(test)]
mod tests;
