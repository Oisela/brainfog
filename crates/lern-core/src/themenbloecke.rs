//! The topics of a subject as blocks (0.8.20, F1, `docs/format/fach.md`): per topic its tasks
//! from lessons, sheets and past exams with their kind (`zweck`) and how far they are, the script
//! pages, whiteboards and cards, and one box state for the overview. Everything is computed from
//! files and logs, nothing is stored. The state of a task follows the rules of K2
//! ([`crate::plan::fortschritt`]: alone counts, with help is half).

use std::collections::BTreeSet;

use chrono::NaiveDate;
use serde::Serialize;

use crate::altpruefung::{self, Art, Pruefung, Teilaufgabe};
use crate::bretter::{self, BrettKopf};
use crate::error::{Error, Result};
use crate::fachformat::{self, Zustand, Zweck};
use crate::leseplan::{self, LeseAbschnitt};
use crate::log;
use crate::objekte;
use crate::plan::fortschritt::Belege;
use crate::plan::{self, PostenStand};
use crate::uebungsstand::UebungStand;
use crate::{frontmatter, pdf, uebersicht, Id, Vault};

/// What the box of a topic shows, in this order of precedence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kaestchen {
    /// Every task to master is done alone.
    Sitzt,
    MitHilfe,
    /// Nothing done yet, but the plan has it this week.
    DieseWoche,
    Offen,
}

/// Where a task comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Herkunft {
    Lektion,
    Blatt,
    Altpruefung,
}

/// One task in a block: a lesson, or a part (`nr`) of a sheet or past exam.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BlockAufgabe {
    pub herkunft: Herkunft,
    /// The lesson's title, or "<sheet>, <nr>".
    pub titel: String,
    pub lektion: Option<String>,
    pub pruefung: Option<String>,
    pub nr: Option<String>,
    pub zweck: Zweck,
    /// `verstehen` is done (`allein`) after one pass; `koennen` has both boxes.
    pub stand: PostenStand,
    /// A part of a sheet: explained, worked out, shown or open (0.8.21, K3); `None` otherwise.
    pub uebung: Option<UebungStand>,
    /// The local PDF with the task text, opened beside the exercise.
    pub angabe: Option<String>,
    pub seite: Option<u32>,
}

/// One topic of the subject with everything that belongs to it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ThemenBlock {
    pub id: String,
    pub titel: String,
    pub kapitel: Option<u32>,
    pub kapitel_titel: Option<String>,
    pub nr: Option<String>,
    pub stand: PostenStand,
    pub kaestchen: Kaestchen,
    pub aufgaben: Vec<BlockAufgabe>,
    /// Sections of the reading plan naming this topic (script pages).
    pub skript: Vec<LeseAbschnitt>,
    pub whiteboards: Vec<BrettKopf>,
    pub karten: u32,
}

/// Where a reference to a sheet or past exam leads: the subject, the exam and its part.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AufgabeZiel {
    pub fach: String,
    pub pruefung: String,
    pub nr: Option<String>,
    pub herkunft: Herkunft,
    pub angabe: Option<String>,
    pub seite: Option<u32>,
}

/// The blocks of `fach` in the order of its topics (chapter, number, title). `tag` decides the
/// week of the plan for "diese Woche".
pub fn themen_bloecke(vault: &Vault, fach: Id, tag: NaiveDate) -> Result<Vec<ThemenBlock>> {
    let fid = fach.to_string();
    let zeile = uebersicht::faecher(vault, tag)?
        .faecher
        .into_iter()
        .find(|f| f.id == fid)
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let dir = uebersicht::fach_verzeichnis(vault, &fid)?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let belege = Belege::laden(vault)?;
    let sitzungen_log =
        crate::zuruecksetzen::lesen(vault, "sitzungen", crate::zuruecksetzen::Sicht::Lernstand)?;
    let sitzungen = &sitzungen_log.events;
    let fach_doc = objekte::find(vault, fach)?.map(|o| o.doc);

    // Parts of sheets and past exams, with the kind of each part. Kept-back exams stay hidden,
    // and generated mock exams count nowhere (`docs/format/ki-probe.md`).
    let mut teile: Vec<(Pruefung, Teilaufgabe, Zweck)> = Vec::new();
    let mut texte_der_teile = BTreeSet::new();
    for (p, datei) in altpruefung::lade_fach_mit_pfaden(&dir)?.0 {
        texte_der_teile.extend(p.teilaufgaben.iter().flat_map(|t| t.lektionen.clone()));
        if p.art == Art::KiProbe || fachformat::zustand(&p, sitzungen) == Zustand::Aufgespart {
            continue;
        }
        let zwecke =
            fachformat::zweck_teilaufgaben_im_fach(fach_doc.as_ref(), &frontmatter::read(&datei)?);
        for t in &p.teilaufgaben {
            let z = zwecke.get(&t.nr).copied().unwrap_or(Zweck::Koennen);
            teile.push((p.clone(), t.clone(), z));
        }
    }
    teile.sort_by_key(|(p, _, _)| (p.art != Art::Uebung, p.id));

    let zurueck = crate::steuerung::zurueckgehaltene_lektionen(vault)?;
    let archiviert = crate::archiv::archivierte(vault).unwrap_or_default();
    let mut lektionen = Vec::new();
    let mut karten: Vec<String> = Vec::new();
    for o in objekte::alle(vault)? {
        if o.doc.get_str("fach") != Some(fid.as_str()) {
            continue;
        }
        let (Some(id), Some(thema)) = (o.id(), o.doc.get_str("thema")) else {
            continue;
        };
        match o.doc.get_str("typ") {
            // A lesson holding the text of a part is shown as that part.
            Some("lektion")
                if !zurueck.contains(&id)
                    && !archiviert.contains(&id)
                    && !texte_der_teile.contains(&id.to_string()) =>
            {
                lektionen.push((
                    thema.to_string(),
                    id,
                    o.titel().to_string(),
                    fachformat::zweck_lektion(&o.doc),
                ));
            }
            Some("karte") if !archiviert.contains(&id) => karten.push(thema.to_string()),
            _ => {}
        }
    }
    lektionen.sort_by(|a, b| a.2.cmp(&b.2));

    let skript = leseplan::lies(vault, &fid)?
        .map(|l| l.abschnitte)
        .unwrap_or_default();
    let bretter = bretter::liste(vault)?;
    let woche: Vec<plan::Posten> = plan::gilt_am(vault, tag)?
        .and_then(|p| p.woche(tag).cloned())
        .map(|w| {
            w.faecher
                .into_iter()
                .filter(|f| f.fach == fach)
                .flat_map(|f| f.posten)
                .collect()
        })
        .unwrap_or_default();

    let mut out = Vec::new();
    for t in zeile.themen {
        let Ok(tid) = t.id.parse::<Id>() else {
            continue;
        };
        let mut aufgaben: Vec<BlockAufgabe> = lektionen
            .iter()
            .filter(|l| l.0 == t.id)
            .map(|(_, id, titel, zweck)| BlockAufgabe {
                herkunft: Herkunft::Lektion,
                titel: titel.clone(),
                lektion: Some(id.to_string()),
                pruefung: None,
                nr: None,
                zweck: *zweck,
                stand: belege.lektion_stand(*id),
                uebung: None,
                angabe: None,
                seite: None,
            })
            .collect();
        for (p, teil, zweck) in &teile {
            if !teil
                .themen
                .iter()
                .any(|x| x.parse::<Id>().ok() == Some(tid))
            {
                continue;
            }
            let (angabe, seite) = angabe(p, Some(teil));
            aufgaben.push(BlockAufgabe {
                herkunft: herkunft(p),
                titel: format!("{}, {}", p.titel, teil.nr),
                lektion: None,
                pruefung: Some(p.id.to_string()),
                nr: Some(teil.nr.clone()),
                zweck: *zweck,
                stand: belege.teilaufgabe_stand(p.id, &teil.nr),
                uebung: (p.art == Art::Uebung).then(|| {
                    belege
                        .uebung
                        .get(&(p.id, teil.nr.clone()))
                        .map(|v| v.stand)
                        .unwrap_or_default()
                }),
                angabe,
                seite,
            });
        }

        let stand = block_stand(belege.thema_stand(tid), &aufgaben);
        let dran = woche.iter().any(|w| {
            w.thema == Some(tid)
                || aufgaben.iter().any(|a| {
                    (w.lektion.is_some() && a.lektion == w.lektion.map(|l| l.to_string()))
                        || (w.pruefung.is_some()
                            && a.pruefung == w.pruefung.map(|p| p.to_string())
                            && (w.nr.is_none() || a.nr == w.nr))
                })
        });
        let kaestchen = match stand {
            PostenStand::Allein => Kaestchen::Sitzt,
            PostenStand::MitHilfe => Kaestchen::MitHilfe,
            PostenStand::Offen if dran => Kaestchen::DieseWoche,
            PostenStand::Offen => Kaestchen::Offen,
        };
        out.push(ThemenBlock {
            skript: skript
                .iter()
                .filter(|a| a.themen.iter().any(|x| x.id == t.id))
                .cloned()
                .collect(),
            whiteboards: bretter
                .iter()
                .filter(|b| b.thema.as_deref() == Some(t.id.as_str()))
                .cloned()
                .collect(),
            karten: karten.iter().filter(|k| **k == t.id).count() as u32,
            id: t.id,
            titel: t.titel,
            kapitel: t.kapitel,
            kapitel_titel: t.kapitel_titel,
            nr: t.nr,
            stand,
            kaestchen,
            aufgaben,
        });
    }
    Ok(out)
}

/// A topic sits only when every task to master is done alone; anything done counts as with
/// help. Without such tasks the topic's own evidence (stages, whiteboard, lessons; K2) and the
/// tasks to understand decide.
fn block_stand(eigen: PostenStand, aufgaben: &[BlockAufgabe]) -> PostenStand {
    let koennen: Vec<PostenStand> = aufgaben
        .iter()
        .filter(|a| a.zweck == Zweck::Koennen)
        .map(|a| a.stand)
        .collect();
    let etwas = aufgaben.iter().any(|a| a.stand >= PostenStand::MitHilfe);
    if !koennen.is_empty() {
        return if koennen.iter().all(|s| *s == PostenStand::Allein) {
            PostenStand::Allein
        } else if etwas || eigen >= PostenStand::MitHilfe {
            PostenStand::MitHilfe
        } else {
            PostenStand::Offen
        };
    }
    let aus_aufgaben =
        if !aufgaben.is_empty() && aufgaben.iter().all(|a| a.stand == PostenStand::Allein) {
            PostenStand::Allein
        } else if etwas {
            PostenStand::MitHilfe
        } else {
            PostenStand::Offen
        };
    eigen.max(aus_aufgaben)
}

fn herkunft(p: &Pruefung) -> Herkunft {
    if p.art == Art::Uebung {
        Herkunft::Blatt
    } else {
        Herkunft::Altpruefung
    }
}

/// The PDF with the task text and its page. A sheet's PDF is the sheet itself: the `link` of
/// its parts is the script page (`docs/format/uebungsblatt.md`). A past exam's part names its
/// page in `link` or `quelle` (`alt.pdf#page=47`), else the whole exam is the text.
fn angabe(p: &Pruefung, teil: Option<&Teilaufgabe>) -> (Option<String>, Option<u32>) {
    let teil_links = teil
        .filter(|_| p.art != Art::Uebung)
        .map(|t| [t.link.as_deref(), t.quelle.as_deref()])
        .unwrap_or_default();
    teil_links
        .into_iter()
        .chain([p.link.as_deref()])
        .flatten()
        .find_map(pdf::verweis)
        .map_or((None, None), |v| (Some(v.datei), v.seite))
}

/// Where a reference to `pruefung` (and its part `nr`) leads, so a click opens the sheet at that
/// number with the task text beside it. `None` for an unknown exam or part, and for a kept-back
/// exam: a reference must not show it.
pub fn aufgabe_ziel(vault: &Vault, pruefung: Id, nr: Option<&str>) -> Result<Option<AufgabeZiel>> {
    let Some(g) = uebersicht::finde_pruefung(vault, pruefung)? else {
        return Ok(None);
    };
    let p = g.pruefung;
    let sitzungen_log = log::read_shared(&vault.path("sitzungen"))?;
    let sitzungen = &sitzungen_log.events;
    if fachformat::zustand(&p, sitzungen) == Zustand::Aufgespart {
        return Ok(None);
    }
    let teil = match nr {
        Some(nr) => match p.teilaufgaben.iter().find(|t| t.nr == nr) {
            Some(t) => Some(t),
            None => return Ok(None),
        },
        None => None,
    };
    let (angabe, seite) = angabe(&p, teil);
    Ok(Some(AufgabeZiel {
        fach: g.fach,
        pruefung: p.id.to_string(),
        nr: teil.map(|t| t.nr.clone()),
        herkunft: herkunft(&p),
        angabe,
        seite,
    }))
}

#[cfg(test)]
mod tests;
