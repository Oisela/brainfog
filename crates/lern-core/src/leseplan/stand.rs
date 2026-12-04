//! Where the learner stands in each section of a reading plan (`docs/format/leseplan.md` ›
//! „Abschnitte mit Stand“).
//!
//! Computed on every read from the vault and the logs, never stored. The status comes from the
//! learning state of the section's nodes, so it says what the learner has shown, not what was
//! ticked: a tick in the plan changes nothing here.

use std::collections::BTreeSet;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;

use super::{lies, link_lesen, Link};
use crate::abdeckung::{self, AbdeckungVerweis};
use crate::error::Result;
use crate::gehirn::{Gehirn, Gewissheit, KnotenStand, Koennen};
use crate::steuerung::{pdf_verdeckt, zurueckgehaltene_pdfs};
use crate::Vault;

/// Where a section stands, worst first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschnittStatus.ts"))]
pub enum AbschnittStatus {
    /// No node and no learning path belongs to it yet.
    NichtVorbereitet,
    /// Something is prepared, but none of its nodes has any evidence.
    Offen,
    /// Its nodes were touched (read, explained), none is above „kaum“.
    Erklaert,
    /// At least one node is „wackelig“ or better, not all of them sit.
    Geuebt,
    /// Every node sits, with confidence `belegt`.
    Sitzt,
}

/// A node of a section with how firmly it is held.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "StandKnoten.ts"))]
pub struct StandKnoten {
    pub id: String,
    pub titel: String,
    pub koennen: Koennen,
    pub staerke: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "StandAbschnitt.ts"))]
pub struct StandAbschnitt {
    pub nr: String,
    pub titel: String,
    pub quelle: Option<String>,
    pub seiten: Option<String>,
    pub knoten: Vec<StandKnoten>,
    pub lektionen: Vec<AbdeckungVerweis>,
    pub status: AbschnittStatus,
    /// The section is a file of an exam kept back: nothing of it is shown.
    pub verdeckt: bool,
}

/// Sections with the same `nr` before the first dot, in a row, and how many stand where.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "StandKapitel.ts"))]
pub struct StandKapitel {
    pub nr: String,
    pub abschnitte: Vec<StandAbschnitt>,
    /// `false`: nothing is prepared for any of its sections.
    pub vorbereitet: bool,
    pub nicht_vorbereitet: u32,
    pub offen: u32,
    pub erklaert: u32,
    pub geuebt: u32,
    pub sitzt: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LeseplanStand.ts"))]
pub struct LeseplanStand {
    pub fach: String,
    /// `None`: the subject has no reading plan, and `kapitel` is empty.
    pub titel: Option<String>,
    pub kapitel: Vec<StandKapitel>,
}

/// Whether a node counts as sitting: strong enough, and with enough evidence behind it.
fn sitzt(k: &KnotenStand) -> bool {
    k.koennen == Koennen::Sitzt && k.gewissheit == Gewissheit::Belegt
}

/// The rule of [`AbschnittStatus`]. `vorbereitet`: a node or a learning path belongs to it.
pub fn status(knoten: &[&KnotenStand], vorbereitet: bool) -> AbschnittStatus {
    if !vorbereitet {
        AbschnittStatus::NichtVorbereitet
    } else if !knoten.is_empty() && knoten.iter().all(|k| sitzt(k)) {
        AbschnittStatus::Sitzt
    } else if knoten.iter().any(|k| k.koennen >= Koennen::Wackelig) {
        AbschnittStatus::Geuebt
    } else if knoten.iter().any(|k| k.belege > 0) {
        AbschnittStatus::Erklaert
    } else {
        AbschnittStatus::Offen
    }
}

fn kapitel_nr(nr: &str) -> &str {
    nr.split('.').next().unwrap_or(nr)
}

/// Groups sections in order into chapters and counts them.
fn kapitel(abschnitte: Vec<StandAbschnitt>) -> Vec<StandKapitel> {
    let mut out: Vec<StandKapitel> = Vec::new();
    for a in abschnitte {
        let nr = kapitel_nr(&a.nr).to_string();
        let k = match out.last_mut().filter(|k| k.nr == nr) {
            Some(k) => k,
            None => {
                out.push(StandKapitel {
                    nr,
                    abschnitte: Vec::new(),
                    vorbereitet: false,
                    nicht_vorbereitet: 0,
                    offen: 0,
                    erklaert: 0,
                    geuebt: 0,
                    sitzt: 0,
                });
                out.last_mut().expect("just pushed")
            }
        };
        *match a.status {
            AbschnittStatus::NichtVorbereitet => &mut k.nicht_vorbereitet,
            AbschnittStatus::Offen => &mut k.offen,
            AbschnittStatus::Erklaert => &mut k.erklaert,
            AbschnittStatus::Geuebt => &mut k.geuebt,
            AbschnittStatus::Sitzt => &mut k.sitzt,
        } += 1;
        k.vorbereitet |= a.status != AbschnittStatus::NichtVorbereitet;
        k.abschnitte.push(a);
    }
    out
}

/// The reading plan of `fach_id` as chapters and sections, each with its nodes, its learning
/// paths and its status as of `jetzt`. Without a plan the list is empty.
pub fn abschnitte(
    vault: &Vault,
    fach_id: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<LeseplanStand> {
    let fach_id = fach_id.trim();
    let Some(plan) = lies(vault, fach_id)? else {
        return Ok(LeseplanStand {
            fach: fach_id.to_string(),
            titel: None,
            kapitel: Vec::new(),
        });
    };
    // A section on the PDF of an exam kept back would show what it asks.
    let verdeckt = zurueckgehaltene_pdfs(vault)?;
    let gehirn = Gehirn::laden(vault)?;
    let lernstand = gehirn.lernstand_laden(vault, jetzt)?;
    let dateien = abdeckung::quell_dateien(vault)?;
    let lernpfade = abdeckung::lernpfade(&gehirn, fach_id);
    let leer = KnotenStand::default();

    let liste = plan
        .abschnitte
        .iter()
        .map(|a| {
            let ist_verdeckt = matches!(
                a.link.as_deref().and_then(link_lesen),
                Some(Link::Datei(rel)) if pdf_verdeckt(&verdeckt, &rel)
            );
            let ids = if ist_verdeckt {
                BTreeSet::new()
            } else {
                abdeckung::knoten_von(&gehirn, &dateien, a)
            };
            let themen: Vec<String> = a.themen.iter().map(|t| t.id.clone()).collect();
            let mut lektionen: Vec<AbdeckungVerweis> = lernpfade
                .iter()
                .filter(|l| !ist_verdeckt && abdeckung::deckt(l, &themen, &ids))
                .map(|l| AbdeckungVerweis {
                    id: l.id.to_string(),
                    titel: l.titel.clone(),
                })
                .collect();
            lektionen.sort_by(|a, b| a.titel.cmp(&b.titel).then(a.id.cmp(&b.id)));
            let staende: Vec<&KnotenStand> = ids
                .iter()
                .map(|id| lernstand.knoten(*id).unwrap_or(&leer))
                .collect();
            let knoten = ids
                .iter()
                .zip(&staende)
                .map(|(id, s)| StandKnoten {
                    id: id.to_string(),
                    titel: gehirn.knoten[id].titel.clone(),
                    koennen: s.koennen,
                    staerke: s.staerke,
                })
                .collect();
            StandAbschnitt {
                nr: a.nr.clone(),
                titel: a.titel.clone(),
                quelle: a.quelle.clone(),
                seiten: a.seiten.clone(),
                status: status(&staende, !ids.is_empty() || !lektionen.is_empty()),
                knoten,
                lektionen,
                verdeckt: ist_verdeckt,
            }
        })
        .collect();
    Ok(LeseplanStand {
        fach: fach_id.to_string(),
        titel: Some(plan.titel),
        kapitel: kapitel(liste),
    })
}

#[cfg(test)]
mod tests;
