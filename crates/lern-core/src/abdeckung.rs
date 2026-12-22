//! Which parts of the script and of past exams the learning paths of a subject cover, and which
//! paths stand on their own (`docs/format/abdeckung.md`).
//!
//! Computed on every read, never stored and without a model: the app and the MCP tool get the same
//! answer, and a model building a path reads it instead of guessing what is missing.

use std::collections::{BTreeMap, BTreeSet};

use chrono::NaiveDate;
use serde::Serialize;

use crate::ausblick::{belege, themen_des_teils};
use crate::error::{Error, Result};
use crate::gehirn::{Gehirn, Lektion, Quelle};
use crate::leseplan::{self, LeseAbschnitt, Link};
use crate::objekte::{self, Typ};
use crate::uebersicht::{self, ThemaZeile};
use crate::{altpruefung, Id, Vault};

/// A topic or a learning path, by ID and title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbdeckungVerweis.ts"))]
pub struct AbdeckungVerweis {
    pub id: String,
    pub titel: String,
}

/// A section of the reading plan with the paths that cover it; none means it is missing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbdeckungAbschnitt.ts"))]
pub struct AbdeckungAbschnitt {
    pub nr: String,
    pub titel: String,
    pub quelle: Option<String>,
    pub seiten: Option<String>,
    pub themen: Vec<AbdeckungVerweis>,
    pub lernpfade: Vec<AbdeckungVerweis>,
}

/// A part of a past exam with the paths that cover it; none means it is missing.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbdeckungTeil.ts"))]
pub struct AbdeckungTeil {
    pub pruefung: String,
    pub pruefung_titel: String,
    pub nr: String,
    pub titel: Option<String>,
    pub punkte: f64,
    pub uebung: bool,
    pub themen: Vec<AbdeckungVerweis>,
    pub lernpfade: Vec<AbdeckungVerweis>,
}

/// The coverage of one subject.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Abdeckung.ts"))]
pub struct Abdeckung {
    pub fach: String,
    /// Whether the subject has a reading plan at all.
    pub leseplan: bool,
    /// Exams whose parts are listed (without exercise sheets).
    pub pruefungen: u32,
    pub abschnitte: Vec<AbdeckungAbschnitt>,
    pub teilaufgaben: Vec<AbdeckungTeil>,
    /// Paths that cover no section and no part. Empty when there is nothing to compare with.
    pub nur_lernpfad: Vec<AbdeckungVerweis>,
}

// shortcut: split_once takes the first hyphen; with several ranges on one line only the first counts.
fn spanne(s: &str) -> Option<(u32, u32)> {
    let (v, b) = s.split_once('-').or_else(|| s.split_once('–'))?;
    let von = v
        .rsplit(|c: char| !c.is_ascii_digit())
        .find(|t| !t.is_empty())?
        .parse()
        .ok()?;
    let bis = b
        .split(|c: char| !c.is_ascii_digit())
        .find(|t| !t.is_empty())?
        .parse()
        .ok()?;
    if bis >= von {
        Some((von, bis))
    } else {
        None
    }
}

/// File name and PDF pages `von..=bis` of a section: from `#page=` of its link (else the first
/// number of `seiten`), as long as `seiten` says. `None` without a link to a file.
pub(crate) fn seiten_von(a: &LeseAbschnitt) -> Option<(String, u32, u32)> {
    let link = a.link.as_deref()?;
    let Some(Link::Datei(rel)) = leseplan::link_lesen(link) else {
        return None;
    };
    let datei = rel
        .rsplit('/')
        .next()?
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
        .to_string();
    if datei.is_empty() {
        return None;
    }
    let seite = link
        .split_once('#')
        .and_then(|(_, a)| crate::pdf::anker_seite(a));
    let text = a.seiten.as_deref().unwrap_or_default();
    let (von, bis) = match spanne(text) {
        Some((a, b)) => {
            let start = seite.unwrap_or(a);
            (start, start.saturating_add(b - a))
        }
        None => {
            let start = seite.or_else(|| {
                text.split(|c: char| !c.is_ascii_digit())
                    .find_map(|z| z.parse().ok())
            })?;
            (start, start)
        }
    };
    Some((datei, von, bis))
}

/// File name of every source, in lower case, by its ID: a page `quelle:<id>#S<n>` lies in it.
pub(crate) fn quell_dateien(vault: &Vault) -> Result<BTreeMap<Id, String>> {
    let (quellen, _) = objekte::list(vault, Typ::Quelle)?;
    Ok(quellen
        .iter()
        .filter_map(|q| {
            let datei = q
                .doc
                .get_str("datei")?
                .trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
                .to_lowercase();
            (!datei.is_empty()).then(|| Some((q.id()?, datei)))?
        })
        .collect())
}

/// Nodes of a section: those its `knoten` names, and those whose `quellen` name one of its pages.
pub(crate) fn knoten_von(
    gehirn: &Gehirn,
    dateien: &BTreeMap<Id, String>,
    a: &LeseAbschnitt,
) -> BTreeSet<Id> {
    let mut out: BTreeSet<Id> = a
        .knoten
        .iter()
        .filter(|k| gehirn.knoten.contains_key(k))
        .copied()
        .collect();
    if let Some((datei, von, bis)) = seiten_von(a) {
        let datei = datei.to_lowercase();
        out.extend(
            gehirn
                .knoten
                .values()
                .filter(|k| {
                    k.quellen.iter().any(|q| match q {
                        Quelle::Seite { quelle, seite } => {
                            (von..=bis).contains(seite) && dateien.get(quelle) == Some(&datei)
                        }
                        _ => false,
                    })
                })
                .map(|k| k.id),
        );
    }
    out
}

/// The learning paths of a subject: its lessons without `rolle`.
pub(crate) fn lernpfade<'a>(gehirn: &'a Gehirn, fach_id: &str) -> Vec<&'a Lektion> {
    let fach: Option<Id> = fach_id
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
        .parse()
        .ok();
    gehirn
        .lektionen
        .values()
        .filter(|l| l.rolle.is_none() && l.fach.is_some() && l.fach == fach)
        .collect()
}

/// Whether a path covers these topics or nodes: its `thema` is one of them, or it names a node.
pub(crate) fn deckt(l: &Lektion, themen: &[String], knoten: &BTreeSet<Id>) -> bool {
    l.thema.is_some_and(|t| themen.contains(&t.to_string())) || !l.alle_knoten().is_disjoint(knoten)
}

/// Coverage of the learning paths of `fach_id`. `heute` only feeds the topic list.
pub fn abdeckung(vault: &Vault, fach_id: &str, heute: NaiveDate) -> Result<Abdeckung> {
    let fach_id = fach_id.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}');
    let dir = uebersicht::fach_verzeichnis(vault, fach_id)?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let plan = leseplan::lies(vault, fach_id)?;
    let (mut pruefungen, _) = altpruefung::lade_fach(&dir)?;
    if pruefungen.iter().any(|p| p.unberuehrt) {
        let zurueck = crate::steuerung::zurueckgehaltene_pruefungen(vault)?;
        for p in &mut pruefungen {
            p.unberuehrt = zurueck.contains(&p.id);
        }
    }
    let themen: Vec<ThemaZeile> = uebersicht::faecher(vault, heute)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach_id)
        .map(|f| f.themen)
        .unwrap_or_default();
    let gehirn = Gehirn::laden(vault)?;
    let dateien = quell_dateien(vault)?;
    let lernpfade = lernpfade(&gehirn, fach_id);
    let mut gedeckt: BTreeSet<Id> = BTreeSet::new();
    // Paths of these topics and nodes, sorted by title; every hit counts towards `gedeckt`.
    let mut pfade = |themen: &[String], knoten: &BTreeSet<Id>| {
        let mut out: Vec<AbdeckungVerweis> = lernpfade
            .iter()
            .filter(|l| deckt(l, themen, knoten))
            .map(|l| {
                gedeckt.insert(l.id);
                AbdeckungVerweis {
                    id: l.id.to_string(),
                    titel: l.titel.clone(),
                }
            })
            .collect();
        out.sort_by(|a, b| a.titel.cmp(&b.titel).then(a.id.cmp(&b.id)));
        out
    };
    let verweis = |t: &ThemaZeile| AbdeckungVerweis {
        id: t.id.clone(),
        titel: t.titel.clone(),
    };

    let mut abschnitte = Vec::new();
    for a in plan.iter().flat_map(|p| &p.abschnitte) {
        let ids: Vec<String> = a.themen.iter().map(|t| t.id.clone()).collect();
        let knoten = knoten_von(&gehirn, &dateien, a);
        abschnitte.push(AbdeckungAbschnitt {
            nr: a.nr.clone(),
            titel: a.titel.clone(),
            quelle: a.quelle.clone(),
            seiten: a.seiten.clone(),
            themen: a
                .themen
                .iter()
                .map(|t| AbdeckungVerweis {
                    id: t.id.clone(),
                    titel: t.titel.clone(),
                })
                .collect(),
            lernpfade: pfade(&ids, &knoten),
        });
    }

    let lektion_thema: BTreeMap<String, String> = gehirn
        .lektionen
        .values()
        .filter_map(|l| Some((l.id.to_string(), l.thema?.to_string())))
        .collect();
    let knoten_themen: BTreeMap<String, Vec<String>> = gehirn
        .knoten
        .values()
        .map(|k| {
            (
                k.id.to_string(),
                k.themen.iter().map(Id::to_string).collect(),
            )
        })
        .collect();
    let mut teilaufgaben = Vec::new();
    let mut gezaehlt = 0;
    for p in belege(&pruefungen) {
        if p.art != altpruefung::Art::Uebung {
            gezaehlt += u32::from(!p.teilaufgaben.is_empty());
        }
        for t in &p.teilaufgaben {
            let zu: Vec<&ThemaZeile> = themen_des_teils(t, &themen, &lektion_thema, &knoten_themen)
                .into_iter()
                .filter_map(|i| themen.get(i))
                .collect();
            let ids: Vec<String> = zu.iter().map(|t| t.id.clone()).collect();
            let knoten: BTreeSet<Id> = t
                .hauptknoten
                .as_deref()
                .and_then(|h| {
                    h.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
                        .parse()
                        .ok()
                })
                .into_iter()
                .collect();
            teilaufgaben.push(AbdeckungTeil {
                pruefung: p.id.to_string(),
                pruefung_titel: p.titel.clone(),
                nr: t.nr.clone(),
                titel: t.titel.clone(),
                punkte: t.punkte,
                uebung: p.art == altpruefung::Art::Uebung,
                themen: zu.into_iter().map(verweis).collect(),
                lernpfade: pfade(&ids, &knoten),
            });
        }
    }

    let vergleichbar = !abschnitte.is_empty() || !teilaufgaben.is_empty();
    let mut nur_lernpfad: Vec<AbdeckungVerweis> = lernpfade
        .iter()
        .filter(|l| vergleichbar && !gedeckt.contains(&l.id))
        .map(|l| AbdeckungVerweis {
            id: l.id.to_string(),
            titel: l.titel.clone(),
        })
        .collect();
    nur_lernpfad.sort_by(|a, b| a.titel.cmp(&b.titel).then(a.id.cmp(&b.id)));
    Ok(Abdeckung {
        fach: fach_id.to_string(),
        leseplan: plan.is_some(),
        pruefungen: gezaehlt,
        abschnitte,
        teilaufgaben,
        nur_lernpfad,
    })
}

#[cfg(test)]
mod tests;
