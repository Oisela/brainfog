//! Learning order inside a plan week (0.9, SZLP): pure code, no AI. "Weiter", the daily suggestion
//! and the preview of a proposal all take their order from here, each block with its reasons.
//!
//! Blocks are picked one by one. A block waits for the open blocks of the week that teach what it
//! builds on, and a subject waits after [`MAX_AM_STUECK`] blocks in a row while another one could
//! go on. Among the rest, the first difference decides:
//! 1. on a travel day: light reading;
//! 2. right after new material: something to recall (shaky, or a task on that very topic);
//! 3. the nearer exam, if it is less than [`PRUEFUNG_NAH_TAGE`] days away;
//! 4. what is about to be forgotten (due cards, solved only with help);
//! 5. the subject with the largest rest, then the order of the plan.
//!
//! shortcut: only orders the posten the plan has, it never adds a review of its own; upgrade if
//! plans turn out to hold too little to recall.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashSet};

use chrono::NaiveDate;
use serde::Serialize;

use super::fortschritt::{Belege, PostenStand};
use super::{Plan, Posten, Woche, PRUEFUNG_NAH_TAGE};
use crate::error::Result;
use crate::{Id, Vault};

/// Blocks of one subject in a row before another one gets its turn.
const MAX_AM_STUECK: usize = 2;

/// Why a block stands where it does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Grund {
    /// Days until the exam, counted from today.
    Pruefung(i64),
    /// Due cards of the block's topics.
    Faellig(usize),
    Luecke,
    Grundlage,
    Wiederholung,
    Abwechslung,
}

impl Grund {
    pub(super) fn text(self) -> String {
        match self {
            Grund::Pruefung(0) => "Prüfung heute".into(),
            Grund::Pruefung(1) => "Prüfung morgen".into(),
            Grund::Pruefung(n) => format!("Prüfung in {n} T."),
            Grund::Faellig(1) => "FSRS fällig: 1 Karte".into(),
            Grund::Faellig(n) => format!("FSRS fällig: {n} Karten"),
            Grund::Luecke => "Noch nicht allein".into(),
            Grund::Grundlage => "Grundlage zuerst".into(),
            Grund::Wiederholung => "Wiederholung".into(),
            Grund::Abwechslung => "Abwechslung".into(),
        }
    }
}

/// One open posten with everything the order looks at.
#[derive(Debug, Clone)]
struct Block<'a> {
    fach: Id,
    posten: &'a Posten,
    /// Days until a near exam; `None` if there is none or it is far off.
    pruefung: Option<i64>,
    faellig: usize,
    /// Solved, but only with help.
    luecke: bool,
    /// Something to work out, not to take in for the first time.
    uebung: bool,
    /// Topics and nodes this block teaches.
    lehrt: HashSet<Id>,
    /// Topics and nodes it builds on.
    braucht: HashSet<Id>,
}

impl Block<'_> {
    fn wackelt(&self) -> bool {
        self.luecke || self.faellig > 0
    }

    fn neu(&self) -> bool {
        !self.uebung && !self.lehrt.is_empty() && !self.wackelt()
    }

    fn ruft_ab(&self, davor: &Block) -> bool {
        self.wackelt() || (self.uebung && !self.braucht.is_disjoint(&davor.lehrt))
    }
}

/// Open learning days of a subject and what one of its posten takes off them.
struct Rest {
    offen: f64,
    schritt: f64,
}

pub(super) struct Geordnet<'a> {
    pub fach: Id,
    pub posten: &'a Posten,
    pub gruende: Vec<Grund>,
}

fn ordnen<'a>(
    mut offen: Vec<Block<'a>>,
    mut reste: BTreeMap<Id, Rest>,
    reise: bool,
) -> Vec<Geordnet<'a>> {
    let mut fertig: Vec<Block> = Vec::with_capacity(offen.len());
    let mut out = Vec::with_capacity(offen.len());
    while !offen.is_empty() {
        let davor = fertig.last();
        let blockiert = |i: usize| {
            offen
                .iter()
                .enumerate()
                .any(|(j, o)| j != i && !o.lehrt.is_disjoint(&offen[i].braucht))
        };
        let mut frei: Vec<usize> = (0..offen.len()).filter(|&i| !blockiert(i)).collect();
        if frei.is_empty() {
            // Prerequisites in a circle: nothing would ever come up.
            frei = (0..offen.len()).collect();
        }
        let beste = |auswahl: &[usize]| {
            auswahl.iter().copied().min_by(|&i, &j| {
                let rang = |i: usize| {
                    let b = &offen[i];
                    (
                        Reverse(reise && b.posten.datei.is_some()),
                        Reverse(davor.is_some_and(|d| d.neu() && b.ruft_ab(d))),
                        b.pruefung.unwrap_or(i64::MAX),
                        Reverse(b.wackelt()),
                    )
                };
                let rest = |i: usize| reste.get(&offen[i].fach).map_or(0.0, |r| r.offen);
                let anzahl = |i: usize| offen.iter().filter(|o| o.fach == offen[i].fach).count();
                rang(i)
                    .cmp(&rang(j))
                    .then_with(|| rest(j).total_cmp(&rest(i)))
                    .then_with(|| anzahl(j).cmp(&anzahl(i)))
                    .then_with(|| i.cmp(&j))
            })
        };
        let zuletzt = &fertig[fertig.len().saturating_sub(MAX_AM_STUECK)..];
        let dran = |i: usize| {
            zuletzt.len() == MAX_AM_STUECK && zuletzt.iter().all(|b| b.fach == offen[i].fach)
        };
        let andere: Vec<usize> = frei.iter().copied().filter(|&i| !dran(i)).collect();
        let Some(ohne_wechsel) = beste(&frei) else {
            break;
        };
        let idx = beste(&andere).unwrap_or(ohne_wechsel);

        let b = &offen[idx];
        let mut gruende = Vec::new();
        gruende.extend(b.pruefung.map(Grund::Pruefung));
        if b.faellig > 0 {
            gruende.push(Grund::Faellig(b.faellig));
        }
        if b.luecke {
            gruende.push(Grund::Luecke);
        }
        if offen
            .iter()
            .enumerate()
            .any(|(j, o)| j != idx && !b.lehrt.is_disjoint(&o.braucht))
        {
            gruende.push(Grund::Grundlage);
        }
        if davor.is_some_and(|d| d.neu() && b.ruft_ab(d)) {
            gruende.push(Grund::Wiederholung);
        }
        if idx != ohne_wechsel {
            gruende.push(Grund::Abwechslung);
        }

        let b = offen.remove(idx);
        if let Some(r) = reste.get_mut(&b.fach) {
            r.offen = (r.offen - r.schritt).max(0.0);
        }
        out.push(Geordnet {
            fach: b.fach,
            posten: b.posten,
            gruende,
        });
        fertig.push(b);
    }
    out
}

/// The open posten of a week in learning order, without paused subjects and without what `dabei`
/// turns down.
pub(super) fn woche_ordnen<'a>(
    belege: &Belege,
    plan: Id,
    w: &'a Woche,
    tag: NaiveDate,
    reise: bool,
    dabei: impl Fn(&Posten) -> bool,
) -> Vec<Geordnet<'a>> {
    // A later week looks at its own exams: one that is over by then counts no more.
    let ab = tag.max(w.ab);
    let mut bloecke = Vec::new();
    let mut reste = BTreeMap::new();
    for ff in &belege.woche_fortschritt(plan, w, tag).faecher {
        let Some(fw) = w.faecher.iter().find(|f| f.fach == ff.fach) else {
            continue;
        };
        reste.insert(
            ff.fach,
            Rest {
                offen: ff.offen_lerntage,
                schritt: ff.soll_lerntage / ff.gesamt.max(1) as f64,
            },
        );
        let pruefung = belege
            .termin(ff.fach, ab)
            .filter(|t| (0..PRUEFUNG_NAH_TAGE).contains(&(*t - ab).num_days()))
            .map(|t| (t - tag).num_days());
        for p in fw.posten.iter().filter(|p| dabei(p)) {
            let stand = belege.posten_stand(p);
            if stand == PostenStand::Allein {
                continue;
            }
            let inhalt = belege.inhalt(p);
            bloecke.push(Block {
                fach: ff.fach,
                posten: p,
                pruefung,
                faellig: inhalt
                    .themen
                    .iter()
                    .filter_map(|t| belege.karten_faellig.get(t))
                    .sum(),
                luecke: stand == PostenStand::MitHilfe,
                uebung: inhalt.uebung,
                lehrt: inhalt.lehrt,
                braucht: inhalt.braucht,
            });
        }
    }
    ordnen(bloecke, reste, reise)
}

/// One open block of a plan with the short reasons for its place, ready to show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlanBlock {
    pub posten: Id,
    pub gruende: Vec<String>,
}

/// For each plan its open blocks in learning order, week by week. Computed, never stored.
pub fn begruenden(vault: &Vault, plaene: &[&Plan], tag: NaiveDate) -> Result<Vec<Vec<PlanBlock>>> {
    if plaene.is_empty() {
        return Ok(Vec::new());
    }
    let belege = Belege::laden(vault)?.mit_karten(vault, tag);
    Ok(plaene
        .iter()
        .map(|p| {
            p.wochen
                .iter()
                .flat_map(|w| woche_ordnen(&belege, p.id, w, tag, false, |_| true))
                .map(|g| PlanBlock {
                    posten: g.posten.id,
                    gruende: g.gruende.into_iter().map(Grund::text).collect(),
                })
                .collect()
        })
        .collect())
}

#[cfg(test)]
#[path = "didaktik_tests.rs"]
mod tests;
