//! The three importances of a topic or task type (`docs/format/lernstand.md`, "Wichtigkeit").
//!
//! The app calls them "Stufe"; here and in the format they are `wichtigkeit`, because "Stufe"
//! already means the stage C/H/A and the hint level. Only a choice is logged (`fortschritt/`,
//! append only); the proposal, the target retention and the ring "bereit" are computed on every
//! read (FORMAT.md, rule 7), so a changed choice or setting acts at once.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::altpruefung;
use crate::atomic::write_json;
use crate::ausblick::{self, Einordnung};
use crate::error::{Error, Result};
use crate::gehirn::handlung::{relevanz, RELEVANZ_OHNE_AUSBLICK};
use crate::gehirn::Lernstand;
use crate::log::{self, Event};
use crate::{gehirn, lernzeit, uebersicht, Id, Vault};

const LOG_DIR: &str = "fortschritt";
const ART: &str = "wichtigkeit";
/// Prefix of a task type in `objekt`: `familie:<fach-id>:<familie>`.
const FAMILIE: &str = "familie:";
/// From this outlook relevance `R` on a topic is proposed as `muss`, from the second as
/// `behalten`, below as `nicht_vergessen`.
const R_MUSS: f64 = 0.7;
const R_BEHALTEN: f64 = 0.5;

/// Variants are ordered by rank, so `max` is the most important.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wichtigkeit.ts"))]
pub enum Wichtigkeit {
    /// "nicht ganz vergessen": comes rarely.
    NichtVergessen,
    /// "einfach behalten".
    Behalten,
    /// "muss ich wirklich können": comes most often, with the whole chain.
    Muss,
}

impl Wichtigkeit {
    fn aus(s: &str) -> Option<Wichtigkeit> {
        match s {
            "muss" => Some(Wichtigkeit::Muss),
            "behalten" => Some(Wichtigkeit::Behalten),
            "nicht_vergessen" => Some(Wichtigkeit::NichtVergessen),
            _ => None,
        }
    }

    fn als_str(self) -> &'static str {
        match self {
            Wichtigkeit::Muss => "muss",
            Wichtigkeit::Behalten => "behalten",
            Wichtigkeit::NichtVergessen => "nicht_vergessen",
        }
    }
}

/// Who set an importance: the user with a click or the tutor in a talk.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WichtigkeitWer.ts"))]
pub enum Wer {
    /// Written as `nutzer`. Older logs carry the former value; `aus_log` reads every value other
    /// than `tutor` as this one, so they keep their meaning.
    Nutzer,
    Tutor,
}

/// The target retention of each importance, in `lernzeit.json`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Behaltensraten.ts"))]
pub struct Behaltensraten {
    pub muss: f64,
    pub behalten: f64,
    pub nicht_vergessen: f64,
}

/// Decided 13. 12. (replaced 0.95 for `muss` from 24. 11.).
pub const STANDARD: Behaltensraten = Behaltensraten {
    muss: 0.90,
    behalten: 0.90,
    nicht_vergessen: 0.80,
};
/// Range of a rate that can be set.
pub const MIN_RATE: f64 = 0.70;
pub const MAX_RATE: f64 = 0.99;
const FELD_MUSS: &str = "behaltensrate_muss";
const FELD_BEHALTEN: &str = "behaltensrate_behalten";
const FELD_NICHT_VERGESSEN: &str = "behaltensrate_nicht_vergessen";

impl Default for Behaltensraten {
    fn default() -> Self {
        STANDARD
    }
}

impl Behaltensraten {
    pub fn von(&self, w: Wichtigkeit) -> f64 {
        match w {
            Wichtigkeit::Muss => self.muss,
            Wichtigkeit::Behalten => self.behalten,
            Wichtigkeit::NichtVergessen => self.nicht_vergessen,
        }
    }

    fn absteigend(&self) -> bool {
        self.muss >= self.behalten && self.behalten >= self.nicht_vergessen
    }
}

fn im_bereich(r: f64) -> bool {
    (MIN_RATE..=MAX_RATE).contains(&r)
}

/// The three rates; a missing or invalid value is its default, and three that are not
/// descending are all three defaults.
pub fn behaltensraten(vault: &Vault) -> Behaltensraten {
    let info = lernzeit::einstellungen(vault);
    let wert = |feld: &str, standard: f64| {
        info.get(feld)
            .and_then(Value::as_f64)
            .filter(|r| im_bereich(*r))
            .unwrap_or(standard)
    };
    let r = Behaltensraten {
        muss: wert(FELD_MUSS, STANDARD.muss),
        behalten: wert(FELD_BEHALTEN, STANDARD.behalten),
        nicht_vergessen: wert(FELD_NICHT_VERGESSEN, STANDARD.nicht_vergessen),
    };
    if r.absteigend() {
        r
    } else {
        STANDARD
    }
}

/// Sets the three rates in `lernzeit.json`; other keys of a readable file stay.
pub fn setze_behaltensraten(vault: &Vault, r: Behaltensraten) -> Result<()> {
    for x in [r.muss, r.behalten, r.nicht_vergessen] {
        if !im_bereich(x) {
            return Err(Error::Rejected(format!(
                "retention must be {MIN_RATE} to {MAX_RATE}, got {x}"
            )));
        }
    }
    if !r.absteigend() {
        return Err(Error::Rejected(
            "retention must not rise from muss over behalten to nicht_vergessen".into(),
        ));
    }
    let _sperre = lernzeit::sperre(vault)?;
    let mut info = lernzeit::einstellungen_zum_aendern(vault)?;
    info.insert(FELD_MUSS.into(), r.muss.into());
    info.insert(FELD_BEHALTEN.into(), r.behalten.into());
    info.insert(FELD_NICHT_VERGESSEN.into(), r.nicht_vergessen.into());
    write_json(&lernzeit::datei(vault), &info)
}

/// A logged choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wahl {
    pub wert: Wichtigkeit,
    pub wer: Wer,
}

/// The newest valid choice per `objekt`, from `fortschritt/` events in the order of
/// `log::read_all`. `wert: null` takes a choice back.
pub fn gewaehlt(events: &[Event]) -> BTreeMap<String, Wahl> {
    let mut neu: Vec<(DateTime<FixedOffset>, usize, &str, Option<Wahl>)> = Vec::new();
    for (i, e) in events.iter().enumerate() {
        if e.get("art").and_then(Value::as_str) != Some(ART) {
            continue;
        }
        let objekt = e.get("objekt").and_then(Value::as_str).map(str::trim);
        let t = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok());
        let (Some(objekt), Some(t)) = (objekt.filter(|o| !o.is_empty()), t) else {
            continue;
        };
        let wert = match e.get("wert") {
            Some(Value::Null) => None,
            Some(Value::String(s)) => match Wichtigkeit::aus(s) {
                Some(w) => Some(w),
                None => continue,
            },
            _ => continue,
        };
        let wer = match e.get("wer").and_then(Value::as_str) {
            Some("tutor") => Wer::Tutor,
            _ => Wer::Nutzer,
        };
        neu.push((t, i, objekt, wert.map(|wert| Wahl { wert, wer })));
    }
    // By time, equal times in log order: the newest line per object wins.
    neu.sort_by_key(|(t, i, _, _)| (*t, *i));
    let mut out = BTreeMap::new();
    for (_, _, objekt, wahl) in neu {
        match wahl {
            Some(w) => out.insert(objekt.to_string(), w),
            None => out.remove(objekt),
        };
    }
    out
}

/// The proposal for a topic by its outlook (`None`: no outlook or not in it).
pub fn vorschlag(einordnung: Option<Einordnung>) -> Wichtigkeit {
    let r = einordnung.map_or(RELEVANZ_OHNE_AUSBLICK, relevanz);
    if r >= R_MUSS {
        Wichtigkeit::Muss
    } else if r >= R_BEHALTEN {
        Wichtigkeit::Behalten
    } else {
        Wichtigkeit::NichtVergessen
    }
}

/// `objekt` of a task type.
pub fn familie(fach: &str, familie: &str) -> String {
    format!("{FAMILIE}{fach}:{}", familie.trim().to_lowercase())
}

/// Logs a choice. `objekt` is the ID of a topic or a task type `familie:<fach-id>:<familie>`,
/// `None` takes the choice back and the proposal holds again.
pub fn setzen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    objekt: &str,
    wert: Option<Wichtigkeit>,
    wer: Wer,
) -> Result<()> {
    let faecher = uebersicht::faecher(vault, jetzt.date_naive())?.faecher;
    let objekt = objekt.trim();
    let objekt = match objekt.strip_prefix(FAMILIE) {
        Some(rest) => {
            let (fach, name) = rest.split_once(':').unwrap_or((rest, ""));
            if name.trim().is_empty() || !faecher.iter().any(|f| f.id == fach) {
                return Err(Error::Rejected(format!(
                    "no task type {objekt:?}: expected familie:<fach-id>:<familie>"
                )));
            }
            familie(fach, name)
        }
        None if faecher
            .iter()
            .flat_map(|f| &f.themen)
            .any(|t| t.id == objekt) =>
        {
            objekt.to_string()
        }
        None => return Err(Error::Rejected(format!("no topic {objekt:?}"))),
    };
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let event = json!({
        "art": ART,
        "objekt": objekt,
        "wert": wert.map(Wichtigkeit::als_str),
        "wer": match wer { Wer::Nutzer => "nutzer", Wer::Tutor => "tutor" },
        "t": jetzt.to_rfc3339_opts(SecondsFormat::Secs, false),
    });
    let Value::Object(event) = event else {
        unreachable!("json! object")
    };
    log::append(&vault.path(LOG_DIR), &device, event)?;
    Ok(())
}

/// The importance of every topic and task type of a vault, and the rates. Unknown objects are
/// `behalten`.
#[derive(Debug, Clone, Default)]
pub struct Wichtigkeiten {
    pub raten: Behaltensraten,
    gewaehlt: BTreeMap<String, Wahl>,
    vorschlag: BTreeMap<String, Wichtigkeit>,
    /// Sittings each topic came up in, for the list.
    pruefungen: BTreeMap<String, u32>,
}

/// Reads choices, outlooks, exams and rates. A subject without exam (field) proposes
/// `behalten` everywhere, so it needs no outlook.
pub fn laden(vault: &Vault, heute: NaiveDate) -> Result<Wichtigkeiten> {
    let w = crate::stand::gemerkt(vault, "wichtigkeiten", heute, || berechnen(vault, heute))?;
    Ok((*w).clone())
}

fn berechnen(vault: &Vault, heute: NaiveDate) -> Result<Wichtigkeiten> {
    let mut w = Wichtigkeiten {
        raten: behaltensraten(vault),
        gewaehlt: gewaehlt(&log::read_shared(&vault.path(LOG_DIR))?.events),
        ..Wichtigkeiten::default()
    };
    let lektionen = crate::lernen::lektionen(vault).map_err(|e| Error::Rejected(e.to_string()))?;
    for f in uebersicht::faecher(vault, heute)?.faecher {
        if f.gebiet {
            continue;
        }
        let themen = ausblick::lage_mit(vault, &f.id, heute, None, &lektionen)?
            .ausblick
            .map(|a| a.themen)
            .unwrap_or_default();
        for t in &f.themen {
            let a = themen.iter().find(|a| a.thema == t.id);
            w.vorschlag
                .insert(t.id.clone(), vorschlag(a.map(|a| a.einordnung)));
            w.pruefungen
                .insert(t.id.clone(), a.map_or(0, |a| a.pruefungen));
        }
        let Some(dir) = uebersicht::fach_verzeichnis(vault, &f.id)? else {
            continue;
        };
        let (pruefungen, _) = altpruefung::lade_fach(&dir)?;
        let familien: BTreeSet<&str> = ausblick::belege(&pruefungen)
            .flat_map(|p| &p.teilaufgaben)
            .filter_map(|t| t.familie.as_deref())
            .filter(|n| !n.trim().is_empty())
            .collect();
        for n in familien {
            w.vorschlag.insert(familie(&f.id, n), Wichtigkeit::Muss);
        }
    }
    Ok(w)
}

impl Wichtigkeiten {
    /// The choice, else the proposal, else `behalten`.
    pub fn von(&self, objekt: &str) -> Wichtigkeit {
        self.gewaehlt.get(objekt).map_or_else(
            || {
                self.vorschlag
                    .get(objekt)
                    .copied()
                    .unwrap_or(Wichtigkeit::Behalten)
            },
            |w| w.wert,
        )
    }

    /// The rate of the most important of `objekte`; without any, that of `behalten`.
    pub fn rate<S: AsRef<str>>(&self, objekte: impl IntoIterator<Item = S>) -> f64 {
        let hoechste = objekte.into_iter().map(|o| self.von(o.as_ref())).max();
        self.raten.von(hoechste.unwrap_or(Wichtigkeit::Behalten))
    }
}

/// A topic in the list "Cortex: Themen".
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ThemaWichtigkeit.ts"))]
pub struct ThemaWichtigkeit {
    pub thema: String,
    pub titel: String,
    pub wichtigkeit: Wichtigkeit,
    /// Who chose it; `None`: it is the proposal.
    pub gewaehlt: Option<Wer>,
    /// Sittings of past exams it came up in.
    pub pruefungen: u32,
}

/// The topics of a subject in its order, each with its importance.
pub fn themen(vault: &Vault, heute: NaiveDate, fach: &str) -> Result<Vec<ThemaWichtigkeit>> {
    let w = laden(vault, heute)?;
    let f = uebersicht::faecher(vault, heute)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach)
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    Ok(f.themen
        .into_iter()
        .map(|t| ThemaWichtigkeit {
            wichtigkeit: w.von(&t.id),
            gewaehlt: w.gewaehlt.get(&t.id).map(|g| g.wer),
            pruefungen: w.pruefungen.get(&t.id).copied().unwrap_or(0),
            thema: t.id,
            titel: t.titel,
        })
        .collect())
}

/// The ring "bereit" of a subject: a count, not an estimate (24. 11.).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Bereit.ts"))]
pub struct Bereit {
    /// Topics on `muss`.
    pub muss: u32,
    /// Of those, the ones with the start and a worked-through task each done alone at least once.
    pub bereit: u32,
    /// Of those, the ones with any evidence on the whiteboard at all. Few means "noch zu wenig
    /// gesehen", not "not ready".
    pub gesehen: u32,
    /// Days until the exam, negative after it.
    // ts-rs would map i64 to a JS big integer; a day count always fits a plain number.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub tage_bis: Option<i64>,
}

/// [`Bereit`] of a subject as of `jetzt`.
pub fn bereit(vault: &Vault, jetzt: DateTime<FixedOffset>, fach: &str) -> Result<Bereit> {
    let heute = jetzt.date_naive();
    let tage_bis = uebersicht::faecher(vault, heute)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach)
        .and_then(|f| f.tage_bis);
    let muss: Vec<String> = themen(vault, heute, fach)?
        .into_iter()
        .filter(|t| t.wichtigkeit == Wichtigkeit::Muss)
        .map(|t| t.thema)
        .collect();
    Ok(Bereit {
        tage_bis,
        ..bereit_aus(&muss, &gehirn::lernstand(vault, jetzt)?)
    })
}

/// [`bereit`] of every subject with an exam date, for the Home screen. The importance of the
/// topics and the learning state are computed once for all, not once for each subject (PA8:
/// that was 140 ms for each of six subjects at 100 000 reviews).
pub fn bereit_alle(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
) -> Result<std::collections::BTreeMap<String, Bereit>> {
    let faecher = uebersicht::faecher(vault, jetzt.date_naive())?.faecher;
    let mut out = std::collections::BTreeMap::new();
    if faecher.iter().all(|f| f.datum.is_none()) {
        return Ok(out);
    }
    let w = laden(vault, jetzt.date_naive())?;
    let stand = gehirn::lernstand(vault, jetzt)?;
    for f in faecher.into_iter().filter(|f| f.datum.is_some()) {
        let muss: Vec<String> = f
            .themen
            .into_iter()
            .filter(|t| w.von(&t.id) == Wichtigkeit::Muss)
            .map(|t| t.id)
            .collect();
        out.insert(
            f.id,
            Bereit {
                tage_bis: f.tage_bis,
                ..bereit_aus(&muss, &stand)
            },
        );
    }
    Ok(out)
}

/// The count of [`bereit`] on a computed state, without the exam date.
pub fn bereit_aus(muss: &[String], stand: &Lernstand) -> Bereit {
    let mut b = Bereit {
        muss: 0,
        bereit: 0,
        gesehen: 0,
        tage_bis: None,
    };
    for t in muss {
        b.muss += 1;
        let Some(s) = t.parse::<Id>().ok().and_then(|id| stand.thema(id)) else {
            continue;
        };
        if s.anfang.gesamt + s.durchgerechnet.gesamt > 0 {
            b.gesehen += 1;
        }
        if s.anfang.allein > 0 && s.durchgerechnet.allein > 0 {
            b.bereit += 1;
        }
    }
    b
}

#[cfg(test)]
mod tests;
