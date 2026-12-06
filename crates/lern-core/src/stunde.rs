//! The start of a tutor's lesson in one call: where the learner left off, what is next and why,
//! the ways to go on, the next exam and short notes. Nothing is worked out anew here: every part
//! is the answer of the module that owns it, put together so a prompt can take it whole. Like
//! those, it is a pure function of the files and logs and never stored (`docs/format/heute.md`).

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Duration, FixedOffset};
use serde::Serialize;
use serde_json::Value;

use crate::blatt::{self, AbgabeNah};
use crate::error::Result;
use crate::gehirn::chronik::{self, ChronikArt, ChronikEintrag, ChronikZiel};
use crate::gehirn::{verlauf, Frische};
use crate::heute::{self, Einstieg};
use crate::lernzeit::PAUSE_AB_MIN;
use crate::log::{self, Event};
use crate::steuerung::{self, JetztSchritt, SteuerKnoten, SteuerZiel};
use crate::zeitplan::{self, NaechstesZiel};
use crate::{uebersicht, Vault};

/// So many nodes to practise: enough for a lesson, short enough for a prompt.
const UEBEN_KNOTEN: usize = 5;
/// So many lines of "Heute gemacht": a glance, not a diary.
const HEUTE_ZEILEN: usize = 8;
/// So many measured steps before their mean is worth a number.
const MIN_SCHRITTE: usize = 5;

/// One way to go on. `weiter` and `blatt` point at the fields of the same name. `dauer_min` is
/// an estimate from the learner's own logs, `None` where they hold nothing to estimate from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Weg.ts"))]
pub enum Weg {
    // Optional in TypeScript: the field came later, ways written without it stay valid.
    Weiter {
        #[cfg_attr(feature = "ts", ts(optional = nullable))]
        dauer_min: Option<u32>,
    },
    Blatt {
        #[cfg_attr(feature = "ts", ts(optional = nullable))]
        dauer_min: Option<u32>,
    },
    /// Practise these nodes, weakest first.
    Ueben {
        knoten: Vec<SteuerKnoten>,
        #[cfg_attr(feature = "ts", ts(optional = nullable))]
        dauer_min: Option<u32>,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Stunde.ts"))]
pub struct Stunde {
    /// The lesson and step "Heute" would open.
    pub weiter: Option<Einstieg>,
    /// The sheet with the nearest deadline that still has something open.
    pub blatt: Option<AbgabeNah>,
    /// What is next and why, as the button of the subject says it.
    pub dran: Option<JetztSchritt>,
    pub wege: Vec<Weg>,
    pub pruefung: Option<NaechstesZiel>,
    pub hinweise: Vec<String>,
    /// What was learned today, on every device, newest first (`chronik`, the day of `jetzt`).
    /// Optional in TypeScript, as `dauer_min` of [`Weg`]; the core always sends it.
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<ChronikEintrag>>", optional))]
    pub heute_gemacht: Vec<ChronikEintrag>,
}

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// Mean seconds from one revealed step to the next in the learner's lessons, on every device;
/// `None` below [`MIN_SCHRITTE`] gaps. A gap over [`PAUSE_AB_MIN`] is a break, not a step, and
/// sessions with a jump (`sprung`) or of building only ran through their steps.
fn schrittdauer(sitzungen: &[Event]) -> Option<f64> {
    let mut je: BTreeMap<&str, Vec<DateTime<FixedOffset>>> = BTreeMap::new();
    let mut ohne = BTreeSet::new();
    for e in sitzungen {
        let Some(s) = text(e, "sitzung") else {
            continue;
        };
        match text(e, "art") {
            Some("schritt") => {
                if let Some(t) = text(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok()) {
                    je.entry(s).or_default().push(t);
                }
            }
            Some("sprung") => {
                ohne.insert(s);
            }
            Some("start") if text(e, "modus") == Some("bau") => {
                ohne.insert(s);
            }
            _ => {}
        }
    }
    let luecken: Vec<i64> = je
        .into_iter()
        .filter(|(s, _)| !ohne.contains(s))
        .flat_map(|(_, mut t)| {
            t.sort();
            t.windows(2)
                .map(|w| (w[1] - w[0]).num_seconds())
                .collect::<Vec<_>>()
        })
        .filter(|&d| d > 0 && d <= PAUSE_AB_MIN * 60)
        .collect();
    (luecken.len() >= MIN_SCHRITTE)
        .then(|| luecken.iter().sum::<i64>() as f64 / luecken.len() as f64)
}

/// Minutes for the open steps of `e` at `sekunden` each, at least one.
fn minuten(e: &Einstieg, sekunden: f64) -> Option<u32> {
    let offen = (e.schritte + 1).checked_sub(e.nummer).filter(|&n| n > 0)?;
    Some(((offen as f64 * sekunden / 60.0).ceil() as u32).max(1))
}

/// Learning of the day of `jetzt` from the chronicle: lessons, tasks, tutor, cards and handed-in
/// mock exams. An event's day is taken in its own offset, as everywhere in the core. A lesson
/// kept back or a mock exam still running would name an exam, so neither is listed.
fn heute_gemacht(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<ChronikEintrag>> {
    let zurueck = steuerung::zurueckgehaltene_lektionen(vault)?;
    let heute = jetzt.date_naive();
    // shortcut: looks at the newest 200 things only; a day with more needs a chronicle by day.
    Ok(chronik::chronik(vault, jetzt, 200)?
        .into_iter()
        .filter(|c| {
            DateTime::parse_from_rfc3339(&c.t).is_ok_and(|t| t.date_naive() == heute && t <= jetzt)
        })
        .filter(|c| match c.art {
            ChronikArt::Lektion | ChronikArt::Aufgabe => !matches!(
                &c.ziel, ChronikZiel::Lektion { lektion, .. } if zurueck.contains(lektion)
            ),
            ChronikArt::Tutor | ChronikArt::Karten => true,
            ChronikArt::Probe => c.aktion.as_deref() == Some("abgegeben"),
            _ => false,
        })
        .take(HEUTE_ZEILEN)
        .collect())
}

/// The start package for `fach`, or for the subject of the next exam.
pub fn start(vault: &Vault, jetzt: DateTime<FixedOffset>, fach: Option<&str>) -> Result<Stunde> {
    let heute_tag = jetzt.date_naive();
    let h = heute::heute(vault, jetzt)?;
    let pruefung = zeitplan::naechstes_ziel(vault, heute_tag)?;
    let fach = fach.or(pruefung.as_ref().map(|p| p.fach.as_str()));
    // `naechstes` only gives a sheet with a deadline ahead and something open.
    let blatt = blatt::naechstes(vault, heute_tag)?.and_then(|(fach_titel, b)| {
        Some(AbgabeNah {
            frist: b.frist?,
            offen: b.offen + b.hilfe,
            blatt: b.id,
            titel: b.titel,
            fach: b.fach,
            fach_titel,
        })
    });
    let lage = steuerung::lage(vault, jetzt, fach)?;
    let dran = match fach {
        Some(f) => steuerung::jetzt(vault, jetzt, f)?.jetzt,
        None => lage.naechstes.first().map(|e| JetztSchritt {
            ziel: e.ziel.clone(),
            grund: e.warum.clone(),
        }),
    };
    let mut hinweise = Vec::new();
    // A mock exam of an exam kept back names it; the tutor must not, so only the app starts it.
    let dran = match dran {
        Some(JetztSchritt {
            ziel: SteuerZiel::Probe { pruefung, .. },
            ..
        }) if uebersicht::finde_pruefung(vault, pruefung)?
            .is_some_and(|g| g.pruefung.unberuehrt) =>
        {
            hinweise.push("Eine Probeprüfung steht an; sie startet in der App.".to_string());
            None
        }
        d => d,
    };

    // WISSEN-2: the nodes to check again (`gehirn::nachpruefen`) join this list in front.
    let knoten: Vec<SteuerKnoten> = lage
        .schwaechen
        .iter()
        .flat_map(|s| s.knoten.iter().cloned())
        .take(UEBEN_KNOTEN)
        .collect();
    let sitzungen_log = log::read_shared(&vault.path("sitzungen"))?;
    let sitzungen = &sitzungen_log.events;
    let mut wege = Vec::new();
    if let Some(e) = &h.weiter {
        wege.push(Weg::Weiter {
            dauer_min: schrittdauer(sitzungen).and_then(|s| minuten(e, s)),
        });
    }
    // No log times a sheet's task or a practised node: no number rather than an invented one.
    if blatt.is_some() {
        wege.push(Weg::Blatt { dauer_min: None });
    }
    if !knoten.is_empty() {
        wege.push(Weg::Ueben {
            knoten,
            dauer_min: None,
        });
    }

    if let Some(tage) = h.tage_seit_letzter_lernsitzung {
        let zuletzt = heute_tag - Duration::days(tage);
        if verlauf::frische(None, Some(zuletzt), heute_tag) == Frische::Verblasst {
            hinweise.push(format!(
                "Lange nicht da: die letzte Lernsitzung ist {tage} Tage her."
            ));
        } else if h.sicherer_einstieg {
            hinweise.push(format!(
                "Seit {tage} Tagen nicht gelernt: mit etwas Bekanntem anfangen."
            ));
        }
    }

    Ok(Stunde {
        weiter: h.weiter,
        blatt,
        dran,
        wege,
        pruefung,
        hinweise,
        heute_gemacht: heute_gemacht(vault, jetzt)?,
    })
}

#[cfg(test)]
mod tests;
