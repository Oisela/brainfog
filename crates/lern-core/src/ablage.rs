//! The Ablage of one subject (UI-G-7, `docs/entwurf/2026-11-11/gesamt`): for a topic, or for the
//! whole subject, the things of the four fixed compartments (Lernpfade, Tafeln, Applets,
//! Unterlagen), each with its status in one language. The app only lays them out.
//!
//! Computed on every read from the files and logs, never stored. Every status comes from what the
//! module owning the thing already knows: lessons from `lernen::lektionen` and the learning state
//! of their nodes, sections from `leseplan::stand`, tasks of a sheet from `blatt`. Where the core
//! knows nothing yet (tafeln, applets, past exams), the status is `None`, not a guess.

use std::collections::BTreeSet;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;

use crate::altpruefung::{self, Art as PruefungArt};
use crate::anschauen::{self, Art as AnschauenArt};
use crate::blatt::{self, TeilStand};
use crate::error::{Error, Result};
use crate::gehirn::{Gehirn, KnotenStand};
use crate::leseplan::stand::{self as lesestand, AbschnittStatus};
use crate::{lernen, leseplan, uebersicht, Vault};

/// The status of a thing, worst first. The first five are those of a section
/// ([`AbschnittStatus`]), `laeuft` is begun and not through, the last two are a solved task.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DingStand.ts"))]
pub enum DingStand {
    NichtVorbereitet,
    Offen,
    Laeuft,
    Erklaert,
    Geuebt,
    Sitzt,
    MitHilfe,
    Gerechnet,
}

impl From<AbschnittStatus> for DingStand {
    fn from(s: AbschnittStatus) -> Self {
        match s {
            AbschnittStatus::NichtVorbereitet => DingStand::NichtVorbereitet,
            AbschnittStatus::Offen => DingStand::Offen,
            AbschnittStatus::Erklaert => DingStand::Erklaert,
            AbschnittStatus::Geuebt => DingStand::Geuebt,
            AbschnittStatus::Sitzt => DingStand::Sitzt,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DingArt.ts"))]
pub enum DingArt {
    Lektion,
    Tafel,
    Applet,
    Leseplan,
    Blatt,
    Pruefung,
}

/// A section of a plan or a task of a sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DingTeil.ts"))]
pub struct DingTeil {
    pub nr: String,
    pub titel: Option<String>,
    pub stand: DingStand,
    /// Of a task without its own: the sheet's.
    pub link: Option<String>,
    pub seiten: Option<String>,
    /// On the PDF of an exam kept back: not to be opened.
    pub verdeckt: bool,
}

/// One thing in a compartment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Ding.ts"))]
pub struct Ding {
    pub art: DingArt,
    /// ID of the lesson, tafel, sheet or exam, key of the applet, subject of the plan.
    pub ziel: String,
    /// Empty for a lesson kept back.
    pub titel: String,
    /// `None`: the core knows nothing about it yet.
    pub stand: Option<DingStand>,
    /// Of an exam kept back, or a lesson of one: nothing to open, nothing more to show.
    pub verdeckt: bool,
    /// Why it cannot be opened (German).
    pub kaputt: Option<String>,
    /// Where an Unterlage opens: the plan at the topic's first section, else its next one.
    pub link: Option<String>,
    /// Of a lesson: `rolle` and `dauer_min` as its file says.
    pub rolle: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub dauer_min: Option<u64>,
    /// Of a tafel: the day it was made.
    pub datum: Option<String>,
    pub teile: Vec<DingTeil>,
}

impl Ding {
    fn neu(art: DingArt, ziel: String, titel: String, stand: Option<DingStand>) -> Ding {
        Ding {
            art,
            ziel,
            titel,
            stand,
            verdeckt: false,
            kaputt: None,
            link: None,
            rolle: None,
            dauer_min: None,
            datum: None,
            teile: Vec::new(),
        }
    }
}

/// The four compartments, each always there, also when empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Regal.ts"))]
pub struct Regal {
    pub fach: String,
    pub thema: Option<String>,
    pub lernpfade: Vec<Ding>,
    pub tafeln: Vec<Ding>,
    pub applets: Vec<Ding>,
    pub unterlagen: Vec<Ding>,
}

/// Of a set of parts: all alike is that, otherwise begun.
fn gemeinsam(teile: &[DingStand]) -> DingStand {
    match teile {
        [erster, rest @ ..] if rest.iter().all(|s| s == erster) => *erster,
        [] => DingStand::Offen,
        _ => DingStand::Laeuft,
    }
}

/// Untouched is open, finished is how its nodes stand now (at least explained), else begun.
fn lektion_stand(l: &lernen::LektionKurz, knoten: &[&KnotenStand]) -> DingStand {
    if l.abgeschlossen {
        DingStand::from(lesestand::status(knoten, true)).max(DingStand::Erklaert)
    } else if l.begonnen {
        DingStand::Laeuft
    } else {
        DingStand::Offen
    }
}

/// The compartments of `thema` in `fach`, or with `thema` `None` of the whole subject: there the
/// lessons, tafeln and applets without a topic, the plan as one thing, every sheet and the past
/// exams. Within a topic a sheet shows only the tasks of that topic, and a task names its topic
/// only after the first answer (`blatt`), so an untouched task stands under the whole subject.
pub fn regal(
    vault: &Vault,
    fach: &str,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Regal> {
    let fach = fach.trim();
    let thema = thema.map(str::trim);
    let themen: BTreeSet<String> = uebersicht::themen_des_fachs(vault, fach)?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?
        .into_iter()
        .map(|t| t.id)
        .collect();

    let gehirn = Gehirn::laden(vault)?;
    let lernstand = gehirn.lernstand_laden(vault, jetzt)?;
    let leer = KnotenStand::default();
    let lernpfade = lernen::lektionen(vault)
        .map_err(|e| Error::Rejected(e.to_string()))?
        .into_iter()
        .filter(|l| {
            l.fach.as_deref() == Some(fach) || l.thema.as_ref().is_some_and(|t| themen.contains(t))
        })
        .filter(|l| l.thema.as_deref() == thema)
        .map(|l| {
            if l.verdeckt {
                let mut d = Ding::neu(DingArt::Lektion, l.id.clone(), String::new(), None);
                d.verdeckt = true;
                return d;
            }
            let knoten: Vec<&KnotenStand> =
                l.id.parse()
                    .ok()
                    .and_then(|id| gehirn.lektionen.get(&id))
                    .map(|g| g.alle_knoten())
                    .unwrap_or_default()
                    .into_iter()
                    .map(|k| lernstand.knoten(k).unwrap_or(&leer))
                    .collect();
            let mut d = Ding::neu(
                DingArt::Lektion,
                l.id.clone(),
                l.titel.clone(),
                Some(lektion_stand(&l, &knoten)),
            );
            d.rolle = l.rolle;
            d.dauer_min = l.dauer_min;
            d
        })
        .collect();

    let (mut tafeln, mut applets) = (Vec::new(), Vec::new());
    for gruppe in anschauen::liste(vault, fach)?.unwrap_or_default() {
        if gruppe.thema.as_deref() != thema {
            continue;
        }
        for e in gruppe.eintraege {
            let (art, liste) = match e.art {
                AnschauenArt::Tafel => (DingArt::Tafel, &mut tafeln),
                AnschauenArt::Applet => (DingArt::Applet, &mut applets),
            };
            let mut d = Ding::neu(art, e.ziel, e.titel, None);
            d.kaputt = e.kaputt;
            d.datum = e.datum;
            liste.push(d);
        }
    }

    let mut unterlagen = Vec::new();
    if let Some(plan) = leseplan::lies(vault, fach)? {
        let stand = lesestand::abschnitte(vault, fach, jetzt)?;
        // Both list the sections in file order; `stand` only groups them into chapters.
        let staende = stand.kapitel.into_iter().flat_map(|k| k.abschnitte);
        let teile: Vec<(&leseplan::LeseAbschnitt, DingTeil)> = plan
            .abschnitte
            .iter()
            .zip(staende)
            .filter(|(a, _)| thema.is_none_or(|t| a.themen.iter().any(|x| x.id == t)))
            .map(|(a, s)| {
                let teil = DingTeil {
                    nr: a.nr.clone(),
                    titel: Some(a.titel.clone()).filter(|t| !t.is_empty()),
                    stand: s.status.into(),
                    link: a.link.clone().filter(|_| !s.verdeckt),
                    seiten: a.seiten.clone(),
                    verdeckt: s.verdeckt,
                };
                (a, teil)
            })
            .collect();
        if thema.is_none() || !teile.is_empty() {
            let mut d = Ding::neu(
                DingArt::Leseplan,
                plan.fach.clone(),
                plan.titel.clone(),
                Some(gemeinsam(
                    &teile.iter().map(|(_, t)| t.stand).collect::<Vec<_>>(),
                )),
            );
            let naechster = teile
                .iter()
                .find(|(a, _)| thema.is_none() && plan.naechster.as_deref() == Some(a.nr.as_str()));
            d.link = naechster
                .into_iter()
                .chain(&teile)
                .find_map(|(_, t)| t.link.clone());
            // The whole subject shows the plan as one thing; its sections come with each topic.
            if thema.is_some() {
                d.teile = teile.into_iter().map(|(_, t)| t).collect();
            }
            unterlagen.push(d);
        }
    }

    for b in blatt::blaetter(vault, fach, jetzt.date_naive())? {
        let teile: Vec<DingTeil> = b
            .teile
            .iter()
            .filter(|t| thema.is_none_or(|th| t.themen.iter().any(|x| x == th)))
            .map(|t| DingTeil {
                nr: t.nr.clone(),
                titel: t.titel.clone(),
                stand: match t.stand {
                    TeilStand::Offen => DingStand::Offen,
                    TeilStand::Hilfe => DingStand::MitHilfe,
                    TeilStand::Allein => DingStand::Gerechnet,
                },
                link: t.link.clone().or_else(|| b.link.clone()),
                seiten: None,
                verdeckt: false,
            })
            .collect();
        if teile.is_empty() && thema.is_some() {
            continue;
        }
        let alle: Vec<DingStand> = b
            .teile
            .iter()
            .map(|t| match t.stand {
                TeilStand::Offen => DingStand::Offen,
                _ => DingStand::Gerechnet,
            })
            .collect();
        // Through means every task is done; with help on any of them it was not alone.
        let stand = match gemeinsam(&alle) {
            DingStand::Gerechnet if b.hilfe > 0 => DingStand::MitHilfe,
            s => s,
        };
        let mut d = Ding::neu(DingArt::Blatt, b.id, b.titel, Some(stand));
        d.link = b.link;
        d.teile = teile;
        unterlagen.push(d);
    }

    // Exams have no topic; sheets come above and mock exams of an AI are no past exams.
    if thema.is_none() {
        if let Some(dir) = uebersicht::fach_verzeichnis(vault, fach)? {
            let (pruefungen, _kaputt) = altpruefung::lade_fach(&dir)?;
            let zurueck = crate::steuerung::zurueckgehaltene_pruefungen(vault)?;
            for p in pruefungen
                .into_iter()
                .filter(|p| !matches!(p.art, PruefungArt::Uebung | PruefungArt::KiProbe))
            {
                // Kept back until its mock exam: its name only, as `altpruefung::PruefungKurz`.
                let verdeckt = zurueck.contains(&p.id);
                let mut d = Ding::neu(DingArt::Pruefung, p.id.to_string(), p.titel, None);
                d.verdeckt = verdeckt;
                d.link = p.link.filter(|_| !verdeckt);
                unterlagen.push(d);
            }
        }
    }

    Ok(Regal {
        fach: fach.to_string(),
        thema: thema.map(str::to_string),
        lernpfade,
        tafeln,
        applets,
        unterlagen,
    })
}

#[cfg(test)]
mod tests;
