//! KW1: the way of a lesson of big tiles. Each step has one main tile (its Erklärkachel, else the
//! first tile of its first block), a number and a state, and the main tiles stand in one column in
//! plan order with room kept for the steps to come. All of it is computed from the logs on every
//! read; nothing is stored (`docs/format/whiteboard.md`, „Der Weg der Lektion“).

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{Map, Value};

use super::super::block::Quelle;
use super::super::matrix;
use super::super::platz::{self, Kiste};
use super::super::protokoll;
use super::super::spalten;
use super::zwischen::{self, Zwischenschritt};
use super::{PlanPunkt, TutorPlanStand};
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
    /// From 1, as he says it („von der Zwei weiter“); in a chapter its sections are „2.1“, „2.2“
    /// (KW5, `bretter::spalten`).
    pub nummer: String,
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
    /// NO8: how the walk through this tile went (thinking question, uncovered, goes, tafeln);
    /// only for the steps of a lesson, not for steps put in between.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gang: Option<super::gang::KachelGang>,
    /// Planned 2D Matrix-Raster cell (`raster`, `col`, `row`, `spanB`, `spanH`, `buchstabe`) for
    /// this step so live turns and prepared playback share one non-overlapping grid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub matrix: Option<matrix::Matrix>,
}

/// The size a section's tile is laid at, in board units: the size its probe ran at (960 × 540
/// px, `app/src/brett/lektion.ts`, `KACHEL`). A step to come keeps this much room.
pub(super) const KACHEL: [f64; 2] = [96.0, 54.0];
/// Between two main tiles of the column, in board units (as between two chapters in the app).
pub(super) const ABSTAND: f64 = 4.0;
/// The lane between two chapter columns for the side tiles of the first one (his questions, control
/// cards, fetched tiles lie right of their main tile, 36 wide, KW4): without it the next column
/// stands where they land (UB1).
pub(super) const NEBEN_SPUR: f64 = 40.0;

/// Sets `weg` on each step of the lesson `plan` on `brett`; `bei` is the step it is at. With
/// `kapitel` (the plan's steps are chapters, KW5) the sections of a chapter, its parts, get their
/// own `weg`, and the chapters stand as columns side by side.
pub(super) fn setze(
    vault: &Vault,
    brett: &str,
    plan: &str,
    bei: Option<usize>,
    fertig: bool,
    kapitel: bool,
    schritte: &mut [PlanPunkt],
) -> Result<Vec<Zwischenschritt>> {
    let log = protokoll::lesen(vault, Some(brett))?;
    let gang = super::gang::aus_log(&log, plan, schritte.len());
    let rollen_roh: Vec<String> = log
        .iter()
        .rev()
        .find(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_skizze")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
        })
        .and_then(|e| e.get("rollen")?.as_array())
        .map(|a| {
            a.iter()
                .map(|v| v.as_str().unwrap_or_default().to_string())
                .collect()
        })
        .unwrap_or_default();
    let rollen_opt: Vec<Option<&str>> = (0..schritte.len())
        .map(|i| {
            rollen_roh
                .get(i)
                .map(String::as_str)
                .filter(|s| !s.is_empty())
        })
        .collect();
    let matrix_plaene = matrix_layout(&rollen_opt);
    let st = super::super::lesen(vault, brett)?;
    let liegt: BTreeMap<String, platz::Liegt> = platz::liegt(&st, &BTreeMap::new())
        .into_iter()
        .map(|l| (l.id.clone(), l))
        .collect();
    let zeiten: BTreeMap<String, DateTime<FixedOffset>> = super::gelegt(vault, brett)?
        .into_iter()
        .map(|(t, id)| (id, t))
        .collect();
    // LK5: the tiles of inserted steps are not tiles of the steps that ran when they were laid.
    let zw = zwischen::lesen(vault, brett, plan, &log, &zeiten)?;
    let zw_kacheln: BTreeSet<String> = zw.iter().filter_map(|z| z.kachel.clone()).collect();
    let (weitest, erste, mut quellen) = aus_log(&log, plan, &zw_kacheln);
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
    // The explainer tiles of a step that count as its main tiles, in the order they were laid:
    // not a fetched one (a side tile of the step, B10), and none an earlier „Rest neu bauen“ made
    // old (B4). A tile of the lesson only.
    let neu = neubauten(&log, plan);
    let beigelegt = neben_kacheln(&log, plan);
    let lebende = |i: usize, s: &PlanPunkt| -> Vec<String> {
        let ids = s
            .kacheln
            .iter()
            .filter(|k| !beigelegt.contains(*k) && !zw_kacheln.contains(*k) && erklaer(k))
            .cloned()
            .collect();
        lebendig(ids, i, &zeiten, &neu)
    };
    if kapitel {
        let relevant = pruefungsrelevant(vault, st.cortex.as_deref(), &log, plan);
        setze_kapitel(
            &liegt,
            &lebende,
            &rollen_opt,
            (weitest, fertig, &begonnen(&log, plan)),
            relevant,
            &mut quellen,
            (&log, plan, &zw),
            schritte,
        );
        return Ok(setze_kapitel_einschuebe(schritte, &zw, &liegt, fertig));
    }
    let haupt: Vec<Option<String>> = schritte
        .iter()
        .enumerate()
        .map(|(i, s)| {
            // NO8b: a tafel that became the tile is the main tile from then on.
            gang.get(i)
                .and_then(|g| g.fassung.clone())
                .filter(|k| liegt.contains_key(k))
                .or_else(|| lebende(i, s).into_iter().next())
                .or_else(|| {
                    // The first tile of its first block, unless it is old.
                    let k = erste.get(&i)?;
                    (!lebendig(vec![k.clone()], i, &zeiten, &neu).is_empty()).then(|| k.clone())
                })
                .filter(|k| liegt.contains_key(k))
        })
        .collect();
    // LK5: the inserted steps stand in the column after the step they follow.
    let mut folge: Vec<Folge> = Vec::new();
    for i in 0..schritte.len() {
        folge.push(Folge::Schritt(i));
        for (k, _) in zw.iter().enumerate().filter(|(_, z)| z.nach == i + 1) {
            folge.push(Folge::Zwischen(k));
        }
    }
    let haupt_folge: Vec<Option<String>> = folge
        .iter()
        .map(|f| match f {
            Folge::Schritt(i) => haupt[*i].clone(),
            Folge::Zwischen(k) => zw[*k].kachel.clone().filter(|k| liegt.contains_key(k)),
        })
        .collect();
    let folge_matrix: Vec<Option<matrix::Matrix>> = if nutze_matrix(&haupt, &liegt) {
        let mut belegt_zellen: Vec<matrix::Zelle> =
            liegt.values().filter_map(|l| l.zelle.clone()).collect();
        let mut schritt_matrix: Vec<matrix::Matrix> = Vec::with_capacity(schritte.len());
        for i in 0..schritte.len() {
            let m = if haupt[i].is_some() {
                matrix_plaene[i].clone()
            } else if let Some(frei) = freie_matrix_zelle(&rollen_opt, i, &belegt_zellen) {
                if let Some(z) = frei.zelle() {
                    belegt_zellen.push(z);
                }
                frei
            } else {
                matrix_plaene[i].clone()
            };
            schritt_matrix.push(m);
        }
        folge
            .iter()
            .map(|f| match f {
                Folge::Schritt(i) => Some(schritt_matrix[*i].clone()),
                Folge::Zwischen(_) => None,
            })
            .collect()
    } else {
        vec![None; folge.len()]
    };
    let plaetze = matrix_oder_spalte_folge(&haupt_folge, &folge_matrix, &liegt);
    let relevant = pruefungsrelevant(vault, st.cortex.as_deref(), &log, plan);
    let mut aus = Vec::new();
    for (j, f) in folge.iter().enumerate() {
        match *f {
            Folge::Schritt(i) => {
                schritte[i].weg = Some(WegPunkt {
                    nummer: (i + 1).to_string(),
                    hauptkachel: haupt[i].clone(),
                    zustand: zustand(i, bei, weitest, fertig),
                    nebenkacheln: neben(&log, plan, i),
                    platz: plaetze[j],
                    quelle: quellen.remove(&i),
                    // One mark at the start of the lesson, not on every tile (K2).
                    pruefungsrelevant: relevant && i == 0,
                    // NO8: the walk counts steps; a chapter's sections are not tiles of their own yet.
                    gang: gang.get(i).cloned(),
                    matrix: folge_matrix[j].clone(),
                });
            }
            Folge::Zwischen(k) => {
                let z = &zw[k];
                let liegt_schon = haupt_folge[j].is_some();
                aus.push(Zwischenschritt {
                    nach: z.nach,
                    abschnitt: z.abschnitt,
                    id: z.id.clone(),
                    titel: z.titel.clone(),
                    weg: WegPunkt {
                        nummer: zwischen::nummer(
                            z.nach,
                            zw[..=k].iter().filter(|x| x.nach == z.nach).count(),
                        ),
                        hauptkachel: haupt_folge[j].clone(),
                        zustand: if fertig || liegt_schon {
                            WegZustand::Fertig
                        } else {
                            WegZustand::Kommt
                        },
                        nebenkacheln: Vec::new(),
                        platz: plaetze[j],
                        quelle: None,
                        pruefungsrelevant: false,
                        gang: None,
                        matrix: None,
                    },
                });
            }
        }
    }
    Ok(aus)
}

fn setze_kapitel_einschuebe(
    schritte: &mut [PlanPunkt],
    zw: &[zwischen::Roh],
    liegt: &BTreeMap<String, platz::Liegt>,
    fertig: bool,
) -> Vec<Zwischenschritt> {
    let hat_matrix = schritte.iter().any(|s| {
        s.weg.as_ref().is_some_and(|w| w.matrix.is_some())
            || s.teile
                .iter()
                .any(|t| t.weg.as_ref().is_some_and(|w| w.matrix.is_some()))
    });
    let mut matrix_unten = schritte
        .iter()
        .flat_map(|s| {
            let teile: Vec<&WegPunkt> = s.teile.iter().filter_map(|t| t.weg.as_ref()).collect();
            if teile.is_empty() {
                s.weg.as_ref().into_iter().collect()
            } else {
                teile
            }
        })
        .map(|w| w.platz[1] + w.platz[3])
        .fold(0.0_f64, f64::max);
    let mut aus = Vec::new();
    let mut haenge_an = |w: &WegPunkt, nach: usize, abschnitt: Option<usize>| -> f64 {
        let mut unten = w.platz[1] + w.platz[3] + ABSTAND;
        let mut schub = 0.0;
        for (k, z) in zw
            .iter()
            .filter(|z| z.nach == nach && z.abschnitt == abschnitt)
            .enumerate()
        {
            let kachel = z.kachel.as_ref().and_then(|id| liegt.get(id));
            let platz = kachel.map_or_else(
                || {
                    if hat_matrix {
                        let k = [w.platz[0], matrix_unten + ABSTAND, KACHEL[0], KACHEL[1]];
                        matrix_unten = k[1] + k[3];
                        k
                    } else {
                        [w.platz[0], unten, KACHEL[0], KACHEL[1]]
                    }
                },
                |l| l.kiste,
            );
            aus.push(Zwischenschritt {
                nach: z.nach,
                abschnitt: z.abschnitt,
                id: z.id.clone(),
                titel: z.titel.clone(),
                weg: WegPunkt {
                    nummer: format!("{}+{}", w.nummer, k + 1),
                    hauptkachel: kachel.map(|l| l.id.clone()),
                    zustand: if fertig || kachel.is_some() {
                        WegZustand::Fertig
                    } else {
                        WegZustand::Kommt
                    },
                    nebenkacheln: Vec::new(),
                    platz,
                    quelle: None,
                    pruefungsrelevant: false,
                    gang: None,
                    matrix: None,
                },
            });
            unten = platz[1] + platz[3] + ABSTAND;
            if !hat_matrix {
                schub += zwischen::SCHUB;
            }
        }
        schub
    };
    for (kapitel, schritt) in schritte.iter_mut().enumerate() {
        if schritt.teile.is_empty() {
            if let Some(w) = &schritt.weg {
                haenge_an(w, kapitel + 1, None);
            }
            continue;
        }
        let mut schub = 0.0;
        for (teil, abschnitt) in schritt.teile.iter_mut().enumerate() {
            let Some(w) = &mut abschnitt.weg else {
                continue;
            };
            if w.hauptkachel.is_none() {
                w.platz[1] += schub;
            }
            schub += haenge_an(w, kapitel + 1, Some(teil + 1));
        }
    }
    aus
}

enum Folge {
    Schritt(usize),
    Zwischen(usize),
}

/// KW5: the way of a lesson on chapters. The tiles laid while a chapter ran that are explainer
/// tiles are its sections' main tiles, in order: the first is section 1, and so on; a section
/// without one yet keeps its room. A chapter is a column, its sections lie below each other.
#[allow(clippy::too_many_arguments)]
fn setze_kapitel(
    liegt: &BTreeMap<String, platz::Liegt>,
    lebende: &dyn Fn(usize, &PlanPunkt) -> Vec<String>,
    rollen: &[Option<&str>],
    (weitest, fertig, begonnen): (Option<usize>, bool, &[Begonnen]),
    relevant: bool,
    quellen: &mut BTreeMap<usize, Quelle>,
    (log, plan, zw): (&[Map<String, Value>], &str, &[zwischen::Roh]),
    schritte: &mut [PlanPunkt],
) {
    let zahlen: Vec<usize> = schritte.iter().map(|s| s.teile.len()).collect();
    let (raster, rollen_je_kachel, base) = kapitel_matrix_plan(&zahlen, rollen);
    // The main tile of every cell of the grid, then its box.
    let haupt: Vec<Option<String>> = raster
        .iter()
        .map(|k| {
            let nr = k.teil.unwrap_or(0);
            lebende(k.schritt, &schritte[k.schritt])
                .into_iter()
                .nth(nr)
                .filter(|id| liegt.contains_key(id))
        })
        .collect();
    let folge_matrix: Vec<Option<matrix::Matrix>> = if nutze_matrix(&haupt, liegt) {
        let mut belegt_zellen: Vec<matrix::Zelle> =
            liegt.values().filter_map(|l| l.zelle.clone()).collect();
        (0..raster.len())
            .map(|i| {
                let m = if haupt[i].is_some() {
                    base[i].clone()
                } else if let Some(frei) = freie_matrix_zelle(&rollen_je_kachel, i, &belegt_zellen)
                {
                    if let Some(z) = frei.zelle() {
                        belegt_zellen.push(z);
                    }
                    frei
                } else {
                    base[i].clone()
                };
                Some(m)
            })
            .collect()
    } else {
        vec![None; raster.len()]
    };
    let matrix_plaetze = if folge_matrix.iter().any(Option::is_some) {
        Some(matrix_oder_spalte_folge(&haupt, &folge_matrix, liegt))
    } else {
        None
    };
    let kiste = |i: usize| {
        haupt[i]
            .as_ref()
            .and_then(|k| liegt.get(k))
            .map(|l| l.kiste)
    };
    let (b, h) = (KACHEL[0] + ABSTAND + NEBEN_SPUR, KACHEL[1] + ABSTAND);
    let einschuebe_davor = |k: &spalten::WegKachel| -> usize {
        let Some(t) = k.teil else {
            return 0;
        };
        zw.iter()
            .filter(|z| z.nach == k.schritt + 1 && z.abschnitt.is_some_and(|a| a <= t))
            .count()
    };
    // The grid hangs on the first tile that lies; none, right of all that lies.
    let (x0, y0) = match (0..raster.len()).find_map(|i| kiste(i).map(|k| (i, k))) {
        Some((i, k)) => (
            k[0] - raster[i].spalte as f64 * b,
            k[1] - raster[i].zeile as f64 * h
                - einschuebe_davor(&raster[i]) as f64 * zwischen::SCHUB,
        ),
        None => (
            liegt
                .values()
                .map(|l| l.kiste[0] + l.kiste[2] + ABSTAND)
                .fold(0.0, f64::max),
            0.0,
        ),
    };
    let platz = |i: usize| {
        matrix_plaetze
            .as_ref()
            .map(|ps| ps[i])
            .or_else(|| kiste(i))
            .unwrap_or([
                x0 + raster[i].spalte as f64 * b,
                y0 + raster[i].zeile as f64 * h,
                KACHEL[0],
                KACHEL[1],
            ])
    };
    // A part was there before when the lesson began it, or a later part or chapter; the chapter
    // itself when the farthest step is its own or later. A part still to come in the chapter that
    // runs is `kommt`, not `war_dran` (B10).
    let war_da = |i: usize, teil: Option<usize>| match teil {
        None => weitest.is_some_and(|w| i <= w),
        Some(j) => begonnen
            .iter()
            .any(|&(s, t)| s > i || (s == i && t.is_some_and(|t| t >= j))),
    };
    let zustand_von = |stand: TutorPlanStand, i: usize, teil: Option<usize>| match stand {
        _ if fertig => WegZustand::Fertig,
        TutorPlanStand::Besucht => WegZustand::Fertig,
        TutorPlanStand::Aktuell => WegZustand::Aktuell,
        TutorPlanStand::Kommend if war_da(i, teil) => WegZustand::WarDran,
        TutorPlanStand::Kommend => WegZustand::Kommt,
    };
    for (i, k) in raster.iter().enumerate() {
        let punkt = WegPunkt {
            nummer: k.nummer.clone(),
            hauptkachel: haupt[i].clone(),
            zustand: zustand_von(
                match k.teil {
                    Some(t) => schritte[k.schritt].teile[t].stand,
                    None => schritte[k.schritt].stand,
                },
                k.schritt,
                k.teil,
            ),
            // KW5c: the side tiles of a section carry its number (2.1a, 2.1b).
            nebenkacheln: match k.teil {
                Some(_) => neben_in_abschnitt(log, plan, &k.nummer),
                None => Vec::new(),
            },
            platz: platz(i),
            quelle: if k.teil.is_none() {
                quellen.remove(&k.schritt)
            } else {
                None
            },
            pruefungsrelevant: relevant && i == 0,
            // NO8: the walk counts steps; a chapter's sections are not tiles of their own yet.
            gang: None,
            matrix: folge_matrix[i].clone(),
        };
        match k.teil {
            Some(t) => schritte[k.schritt].teile[t].weg = Some(punkt),
            None => schritte[k.schritt].weg = Some(punkt),
        }
    }
    // A chapter with sections: the step itself is the chapter, numbered „2“, at its first section.
    for (s, schritt) in schritte.iter_mut().enumerate() {
        if let Some(erste) = raster
            .iter()
            .position(|k| k.schritt == s && k.teil == Some(0))
        {
            let mut p = schritt.teile[0].weg.clone().expect("set above");
            p.nummer = (s + 1).to_string();
            p.zustand = zustand_von(schritt.stand, s, None);
            p.platz = platz(erste);
            p.quelle = quellen.remove(&s);
            schritt.weg = Some(p);
        }
    }
}

/// B4, KW3: a „Rest neu bauen“. From step `bis` on (in a chapter from its part `teil`) the tiles
/// laid before `t` are old: the model explains these steps anew.
struct Neubau {
    t: DateTime<FixedOffset>,
    bis: usize,
    teil: usize,
}

/// The restarts of `plan` in the log, oldest first (`wb_abspiel` with `bis`).
fn neubauten(log: &[Map<String, Value>], plan: &str) -> Vec<Neubau> {
    let mut aus: Vec<Neubau> = log
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_abspiel")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
        })
        .filter_map(|e| {
            Some(Neubau {
                t: DateTime::parse_from_rfc3339(e.get("t")?.as_str()?).ok()?,
                bis: e.get("bis")?.as_u64()? as usize,
                teil: e.get("teil").and_then(Value::as_u64).unwrap_or(0) as usize,
            })
        })
        .collect();
    aus.sort_by_key(|n| n.t);
    aus
}

/// The tiles of `schritt` (in the order laid) that no restart made old. A restart takes the tiles
/// laid before it from its step on; in its own step those from its part on, counted among the
/// tiles still there (a part after an earlier restart stands where the new tiles begin).
fn lebendig(
    mut ids: Vec<String>,
    schritt: usize,
    zeiten: &BTreeMap<String, DateTime<FixedOffset>>,
    neu: &[Neubau],
) -> Vec<String> {
    for n in neu.iter().filter(|n| schritt >= n.bis) {
        let mut pos = 0;
        ids.retain(|id| {
            let alt = zeiten.get(id).is_some_and(|t| *t < n.t);
            let tot = alt && (schritt > n.bis || pos >= n.teil);
            pos += 1;
            !tot
        });
    }
    ids
}

/// The tiles laid beside the lesson (his questions, fetched tiles, control cards) of `plan`.
fn neben_kacheln(log: &[Map<String, Value>], plan: &str) -> BTreeSet<String> {
    log.iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_nebenkachel")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
        })
        .filter_map(|e| e.get("kachel")?.as_str().map(str::to_string))
        .collect()
}

type Begonnen = (usize, Option<usize>);

/// Every step begun in `plan` (step and part), as the log has them.
fn begonnen(log: &[Map<String, Value>], plan: &str) -> Vec<Begonnen> {
    log.iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_schritt")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
        })
        .filter_map(|e| {
            Some((
                e.get("schritt")?.as_u64()? as usize,
                e.get("teil").and_then(Value::as_u64).map(|t| t as usize),
            ))
        })
        .collect()
}

/// The side tiles of the section `nummer` (`2.1`) of a lesson on chapters: those whose own number
/// is that of the section and letters, as `2.1a` (KW5c).
fn neben_in_abschnitt(log: &[Map<String, Value>], plan: &str, nummer: &str) -> Vec<String> {
    log.iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_nebenkachel")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
                && e.get("nummer")
                    .and_then(Value::as_str)
                    .and_then(|n| n.strip_prefix(nummer))
                    .is_some_and(|r| !r.is_empty() && r.bytes().all(|c| c.is_ascii_lowercase()))
        })
        .filter_map(|e| e.get("kachel")?.as_str().map(str::to_string))
        .collect()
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
fn aus_log(log: &[Map<String, Value>], plan: &str, zw: &BTreeSet<String>) -> AusLog {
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
                if let (Some(s), Some(k)) = (bei, k.filter(|k| !zw.contains(*k))) {
                    erste.entry(s).or_insert_with(|| k.to_string());
                }
            }
            _ => {}
        }
    }
    (weitest, erste, quellen)
}

/// Picks one of the five valid Matrix-Raster sizes (`1×1`, `2×1`, `1×2`, `2×2`, `2×3`) for a
/// lesson step from its role (or a varied 2D rhythm when no role is given).
fn matrix_span(i: usize, anzahl: usize, rolle: Option<&str>) -> (u32, u32) {
    match rolle {
        Some("einstieg") => (2, 1),
        Some("bild" | "kern" | "beispiel" | "probe" | spalten::KAPITEL) => (2, 2),
        Some("selbst") => (1, 2),
        _ if i == 0 => (2, 1),
        _ if i + 1 == anzahl && anzahl >= 3 => (2, 2),
        _ => match i % 4 {
            1 => (2, 2),
            2 => (1, 2),
            3 => (1, 1),
            _ => (2, 1),
        },
    }
}

/// Returns the pixel size (`breite`, `hoehe`) of a Matrix-Raster cell (1 board unit = 10 px,
/// matching `app/src/brett/geometrie.ts`, `EINHEIT`).
pub fn matrix_pixel(m: &matrix::Matrix) -> Option<(u32, u32)> {
    let z = m.zelle()?;
    let k = matrix::kiste([0.0, 0.0], &z);
    Some(((k[2] * 10.0).round() as u32, (k[3] * 10.0).round() as u32))
}

/// Shared chapter grid and matrix cell plan used by both [`setze_kapitel`] and
/// [`plan_kachel_pixel`] so reported build sizes match placed `weg.platz` boxes exactly.
pub(super) fn kapitel_matrix_plan<'a>(
    teile: &[usize],
    rollen: &[Option<&'a str>],
) -> (
    Vec<spalten::WegKachel>,
    Vec<Option<&'a str>>,
    Vec<matrix::Matrix>,
) {
    let raster = spalten::weg_aus_zahlen(teile, true);
    let rollen_je_kachel: Vec<Option<&'a str>> = raster
        .iter()
        .map(|k| {
            rollen
                .get(k.schritt)
                .copied()
                .flatten()
                .or(Some(spalten::KAPITEL))
        })
        .collect();
    let layout = matrix_layout(&rollen_je_kachel);
    (raster, rollen_je_kachel, layout)
}

/// Returns the pixel size `(breite, hoehe)` of each step of a planned lesson from its planned
/// 2D Matrix-Raster cell size. For chapter lessons (`kapitel`), `teile` (the section count of each
/// chapter) must match [`setze_kapitel`] so each step reports the cell size of its first tile.
pub fn plan_kachel_pixel(
    skizze: Option<&super::Lehrskizze>,
    teile: &[usize],
) -> Vec<Option<(u32, u32)>> {
    let rollen = super::rollen_aus_skizze(skizze, teile.len());
    if rollen.contains(&Some(spalten::KAPITEL)) {
        let (raster, _, layout) = kapitel_matrix_plan(teile, &rollen);
        return (0..teile.len())
            .map(|s| {
                let pos = raster
                    .iter()
                    .position(|k| k.schritt == s && matches!(k.teil, Some(0) | None))?;
                layout.get(pos).and_then(matrix_pixel)
            })
            .collect();
    }
    matrix_layout(&rollen).iter().map(matrix_pixel).collect()
}

fn freie_zelle(belegt: &BTreeSet<(u32, u32)>, sb: u32, sh: u32) -> Option<(u32, u32)> {
    matrix::freie_zelle(sb, |col, row| {
        (col..col + sb).all(|c| (row..row + sh).all(|r| !belegt.contains(&(c, r))))
    })
}

/// Assigns each step of a non-chapter lesson a non-overlapping 2D Matrix-Raster cell (`col`, `row`,
/// `spanB`, `spanH` from [`matrix::GROESSEN`], `buchstabe` A–Z) packed into
/// [`matrix::STANDARD_SPALTEN`] columns.
pub fn matrix_layout(rollen: &[Option<&str>]) -> Vec<matrix::Matrix> {
    let anzahl = rollen.len();
    let mut belegt: BTreeSet<(u32, u32)> = BTreeSet::new();
    let mut out = Vec::with_capacity(anzahl);
    for (i, &rolle) in rollen.iter().enumerate() {
        let (sb, sh) = matrix_span(i, anzahl, rolle);
        let ort = freie_zelle(&belegt, sb, sh).unwrap_or((0, 0));
        for c in ort.0..ort.0 + sb {
            for r in ort.1..ort.1 + sh {
                belegt.insert((c, r));
            }
        }
        out.push(matrix::Matrix {
            raster: Some(matrix::STANDARD_RASTER.into()),
            col: Some(ort.0),
            row: Some(ort.1),
            span_b: Some(sb),
            span_h: Some(sh),
            buchstabe: (i < 26).then(|| ((b'A' + i as u8) as char).to_string()),
            aufdecken: None,
            rechenrahmen: None,
        });
    }
    out
}

/// Returns step `s`'s planned cell when it does not overlap any occupied cell in `belegt_zellen`,
/// else the first free cell of the same size (preferring slots outside other planned steps).
pub(super) fn freie_matrix_zelle(
    rollen: &[Option<&str>],
    s: usize,
    belegt_zellen: &[matrix::Zelle],
) -> Option<matrix::Matrix> {
    let layout = matrix_layout(rollen);
    let mut m = layout.get(s)?.clone();
    let z = m.zelle()?;
    if !belegt_zellen.iter().any(|bz| matrix::ueberlappen(bz, &z)) {
        return Some(m);
    }
    let mut belegt: BTreeSet<(u32, u32)> = BTreeSet::new();
    for bz in belegt_zellen.iter().filter(|bz| bz.raster == z.raster) {
        for c in bz.col..bz.col + bz.b {
            for r in bz.row..bz.row + bz.h {
                belegt.insert((c, r));
            }
        }
    }
    let mut mit_plan = belegt.clone();
    for (i, other) in layout.iter().enumerate() {
        if i == s {
            continue;
        }
        if let Some(oz) = other.zelle() {
            for c in oz.col..oz.col + oz.b {
                for r in oz.row..oz.row + oz.h {
                    mit_plan.insert((c, r));
                }
            }
        }
    }
    let ort = freie_zelle(&mit_plan, z.b, z.h).or_else(|| freie_zelle(&belegt, z.b, z.h))?;
    m.col = Some(ort.0);
    m.row = Some(ort.1);
    Some(m)
}

/// Whether a non-chapter lesson uses the 2D Matrix-Raster: true when the raster (or a laid main
/// tile with a cell) is already on the board, or when no main tile has been laid yet. Existing
/// column-layout boards without matrix cells keep their legacy layout untouched.
fn nutze_matrix(haupt: &[Option<String>], liegt: &BTreeMap<String, platz::Liegt>) -> bool {
    let hat_raster = haupt
        .iter()
        .flatten()
        .any(|id| liegt.get(id).is_some_and(|l| l.zelle.is_some()))
        || liegt.values().any(|l| {
            l.zelle
                .as_ref()
                .is_some_and(|z| z.raster == matrix::STANDARD_RASTER)
        });
    hat_raster || !haupt.iter().any(Option::is_some)
}

/// Uses the 2D Matrix-Raster origin once a matrix layout applies (anchored to the laid grid or
/// placed at a free origin right of existing elements); otherwise keeps the legacy column layout
/// [`spalte`] so existing boards stay unchanged. Unlaid inserted steps (`layout[i] == None`) are
/// placed below the lowest laid or planned cell so they never overlap upcoming steps.
fn matrix_oder_spalte_folge(
    haupt: &[Option<String>],
    layout: &[Option<matrix::Matrix>],
    liegt: &BTreeMap<String, platz::Liegt>,
) -> Vec<Kiste> {
    let origin = liegt
        .values()
        .find_map(|l| {
            let z = l
                .zelle
                .as_ref()
                .filter(|z| z.raster == matrix::STANDARD_RASTER)?;
            Some(matrix::ursprung(z, l.kiste))
        })
        .or_else(|| {
            haupt.iter().flatten().find_map(|id| {
                let l = liegt.get(id)?;
                Some(matrix::ursprung(l.zelle.as_ref()?, l.kiste))
            })
        })
        .or_else(|| {
            layout.iter().any(Option::is_some).then(|| {
                let rechts = liegt
                    .values()
                    .map(|l| l.kiste[0] + l.kiste[2] + ABSTAND)
                    .fold(0.0, f64::max);
                [rechts, 0.0]
            })
        });
    let Some(origin) = origin else {
        return spalte(haupt, liegt);
    };
    let mut out: Vec<Option<Kiste>> = (0..haupt.len())
        .map(|i| {
            haupt[i]
                .as_ref()
                .and_then(|id| liegt.get(id))
                .map(|l| l.kiste)
                .or_else(|| {
                    let z = layout.get(i).and_then(|m| m.as_ref())?.zelle()?;
                    Some(matrix::kiste(origin, &z))
                })
        })
        .collect();
    let mut unten = out
        .iter()
        .flatten()
        .map(|k| k[1] + k[3])
        .fold(origin[1], f64::max);
    for slot in &mut out {
        if slot.is_none() {
            let k = [
                origin[0] + matrix::RAND,
                unten + ABSTAND,
                KACHEL[0],
                KACHEL[1],
            ];
            unten = k[1] + k[3];
            *slot = Some(k);
        }
    }
    out.into_iter().map(Option::unwrap).collect()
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
/// the core places (`platz::lege`), so nothing else lands where a step to come will stand. In an
/// exercise also the theory tile to come beside the sheet (T6d: a „Merksatz“ lay in a1's room).
pub fn freigehalten(vault: &Vault, brett: &str) -> Result<Vec<platz::Liegt>> {
    Ok(freigehalten_mit_buchstaben(vault, brett)?.0)
}

/// `(raster, buchstabe)` pairs already planned for unlaid Matrix-Raster steps.
pub type BelegteBuchstaben = BTreeSet<(String, String)>;

/// Like [`freigehalten`], plus the `(raster, buchstabe)` pairs already planned for unlaid steps.
pub fn freigehalten_mit_buchstaben(
    vault: &Vault,
    brett: &str,
) -> Result<(Vec<platz::Liegt>, BelegteBuchstaben)> {
    let Some(st) = super::stand(vault, brett)? else {
        return Ok((Vec::new(), BTreeSet::new()));
    };
    if st.fertig {
        return Ok((Vec::new(), BTreeSet::new()));
    }
    let punkte = st.schritte.iter().flat_map(|s| {
        let teile: Vec<&WegPunkt> = s.teile.iter().filter_map(|t| t.weg.as_ref()).collect();
        if teile.is_empty() {
            s.weg.as_ref().into_iter().collect()
        } else {
            teile
        }
    });
    let mut liegt = Vec::new();
    let mut buchstaben = BTreeSet::new();
    for w in punkte
        .chain(st.zwischen.iter().map(|z| &z.weg))
        .chain(st.theorie.iter().filter_map(|p| p.weg.as_ref()))
        .filter(|w| w.hauptkachel.is_none())
    {
        if let Some(mx) = w.matrix.as_ref() {
            if let Some(b) = mx.buchstabe.as_ref() {
                let r = mx
                    .raster
                    .clone()
                    .unwrap_or_else(|| matrix::STANDARD_RASTER.to_string());
                buchstaben.insert((r, b.clone()));
            }
        }
        liegt.push(platz::Liegt {
            zelle: w.matrix.as_ref().and_then(matrix::Matrix::zelle),
            id: String::new(),
            kiste: w.platz,
            art: "weg".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        });
    }
    Ok((liegt, buchstaben))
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

    #[test]
    fn setze_kapitel_subtracts_prior_einschuebe_when_anchoring_on_later_section() {
        let mut liegt = BTreeMap::new();
        liegt.insert(
            "t13".to_string(),
            platz::Liegt {
                zelle: None,
                id: "t13".into(),
                kiste: [30.0, 200.0, 96.0, 54.0],
                art: "tafel".into(),
                zeilen: 0,
                rechnung: String::new(),
                linie: None,
                ich: false,
                hat_titel: false,
            },
        );
        let lebende = |_s: usize, _p: &PlanPunkt| -> Vec<String> {
            vec!["fehlt1".into(), "fehlt2".into(), "t13".into()]
        };
        let zw = vec![zwischen::Roh {
            nach: 1,
            abschnitt: Some(1),
            id: Some("zw1".into()),
            titel: "Einschub".into(),
            kachel: None,
        }];
        let teil = |titel: &str| PlanPunkt {
            titel: titel.into(),
            stand: TutorPlanStand::Kommend,
            teile: Vec::new(),
            kacheln: Vec::new(),
            weg: None,
        };
        let mut schritte = vec![PlanPunkt {
            titel: "Kapitel 1".into(),
            stand: TutorPlanStand::Aktuell,
            teile: vec![teil("1.1"), teil("1.2"), teil("1.3")],
            kacheln: Vec::new(),
            weg: None,
        }];
        let mut quellen = BTreeMap::new();
        setze_kapitel(
            &liegt,
            &lebende,
            &[Some("kapitel")],
            (Some(0), false, &[]),
            false,
            &mut quellen,
            (&[], "p", &zw),
            &mut schritte,
        );
        let einschuebe = setze_kapitel_einschuebe(&mut schritte, &zw, &liegt, false);
        assert_eq!(schritte[0].teile[0].weg.as_ref().unwrap().platz[1], 20.0);
        assert_eq!(einschuebe[0].weg.platz, [30.0, 78.0, 96.0, 54.0]);
        assert_eq!(schritte[0].teile[1].weg.as_ref().unwrap().platz[1], 142.0);
        assert_eq!(schritte[0].teile[2].weg.as_ref().unwrap().platz[1], 200.0);
    }

    #[test]
    fn matrix_layout_assigns_varied_valid_sizes_in_2d_without_overlap() {
        let mit_rollen = [
            Some("einstieg"),
            Some("bild"),
            Some("kern"),
            Some("beispiel"),
            Some("probe"),
        ];
        for (fall, rollen) in [
            ("mit Rollen", mit_rollen.as_slice()),
            ("ohne Rollen", &[None, None, None, None, None]),
        ] {
            let layout = matrix_layout(rollen);
            assert_eq!(layout.len(), 5, "{fall}");
            let zellen: Vec<matrix::Zelle> = layout
                .iter()
                .map(|m| m.zelle().expect("jede Stufe hat eine Matrix-Zelle"))
                .collect();
            let cols: BTreeSet<u32> = zellen.iter().map(|z| z.col).collect();
            assert!(cols.len() >= 2, "{fall}: kein 1-Spalten-Stapel: {zellen:?}");
            let groessen: BTreeSet<(u32, u32)> = zellen.iter().map(|z| (z.b, z.h)).collect();
            assert!(
                groessen.len() >= 2,
                "{fall}: verschiedene Größen: {groessen:?}"
            );
            for z in &zellen {
                assert!(matrix::GROESSEN.contains(&(z.b, z.h)), "{fall}: {z:?}");
                assert_eq!(z.raster, matrix::STANDARD_RASTER, "{fall}");
            }
            for i in 0..zellen.len() {
                for j in (i + 1)..zellen.len() {
                    assert!(
                        !matrix::ueberlappen(&zellen[i], &zellen[j]),
                        "{fall}: {i} überlappt {j}: {:?} vs {:?}",
                        zellen[i],
                        zellen[j]
                    );
                }
            }
            let buchstaben: Vec<_> = layout
                .iter()
                .filter_map(|m| m.buchstabe.as_deref())
                .collect();
            assert_eq!(buchstaben, ["A", "B", "C", "D", "E"], "{fall}");
        }
    }

    #[test]
    fn setze_uses_matrix_grid_for_unlaid_steps_once_a_matrix_tile_lies() {
        let layout = matrix_layout(&[None, None, None]);
        let z0 = layout[0].zelle().unwrap();
        let k0 = matrix::kiste([10.0, 20.0], &z0);
        let mut liegt = BTreeMap::new();
        liegt.insert(
            "t0".to_string(),
            platz::Liegt {
                zelle: Some(z0.clone()),
                id: "t0".into(),
                kiste: k0,
                art: "tafel".into(),
                zeilen: 0,
                rechnung: String::new(),
                linie: None,
                ich: false,
                hat_titel: false,
            },
        );
        let haupt = vec![Some("t0".to_string()), None, None];
        let folge: Vec<Option<matrix::Matrix>> = layout.iter().cloned().map(Some).collect();
        let plaetze = matrix_oder_spalte_folge(&haupt, &folge, &liegt);
        assert_eq!(plaetze[0], k0);
        let expected1 = matrix::kiste([10.0, 20.0], &layout[1].zelle().unwrap());
        let expected2 = matrix::kiste([10.0, 20.0], &layout[2].zelle().unwrap());
        assert_eq!(plaetze[1], expected1);
        assert_eq!(plaetze[2], expected2);
        // Placed in 2D: step 1 lies to the right of step 0, not stacked beneath it.
        assert!(plaetze[1][0] > plaetze[0][0]);
    }

    #[test]
    fn old_column_board_keeps_spalte_layout_and_free_origin_avoids_overlap() {
        let kiste = |id: &str, k: Kiste| platz::Liegt {
            zelle: None,
            id: id.into(),
            kiste: k,
            art: "tafel".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        // Legacy board: two non-matrix main tiles already lie in a column.
        let mut alt = BTreeMap::new();
        alt.insert("t0".into(), kiste("t0", [0.0, 0.0, 96.0, 54.0]));
        alt.insert("t1".into(), kiste("t1", [0.0, 58.0, 96.0, 54.0]));
        let haupt_alt = vec![Some("t0".into()), Some("t1".into()), None];
        assert!(!nutze_matrix(&haupt_alt, &alt));
        let plaetze_alt = matrix_oder_spalte_folge(&haupt_alt, &[None, None, None], &alt);
        assert_eq!(plaetze_alt[2], [0.0, 116.0, 96.0, 54.0]);

        // Unrelated element top-left, no main tile yet: new matrix lesson starts to its right.
        let mut fremd = BTreeMap::new();
        fremd.insert("n0".into(), kiste("n0", [0.0, 0.0, 40.0, 30.0]));
        let haupt_neu = vec![None, None];
        assert!(nutze_matrix(&haupt_neu, &fremd));
        let layout: Vec<Option<matrix::Matrix>> = matrix_layout(&[Some("einstieg"), Some("bild")])
            .into_iter()
            .map(Some)
            .collect();
        let plaetze_neu = matrix_oder_spalte_folge(&haupt_neu, &layout, &fremd);
        assert!(plaetze_neu[0][0] >= 44.0, "p0={:?}", plaetze_neu[0]);
        assert_eq!(
            plaetze_neu[0],
            matrix::kiste([44.0, 0.0], &layout[0].as_ref().unwrap().zelle().unwrap())
        );
    }

    #[test]
    fn unlaid_einschub_lies_below_all_planned_matrix_cells() {
        let rollen = [
            Some("einstieg"),
            Some("bild"),
            Some("kern"),
            Some("beispiel"),
            Some("probe"),
        ];
        let layout = matrix_layout(&rollen);
        let ueberlappt = |a: Kiste, b: Kiste| {
            a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
        };
        let haupt = vec![None; 6];
        for nach in 1..=4 {
            let mut folge: Vec<Option<matrix::Matrix>> = Vec::with_capacity(6);
            for (i, m) in layout.iter().enumerate() {
                folge.push(Some(m.clone()));
                if i + 1 == nach {
                    folge.push(None);
                }
            }
            let plaetze = matrix_oder_spalte_folge(&haupt, &folge, &BTreeMap::new());
            let einschub = plaetze[nach];
            for (j, &k) in plaetze.iter().enumerate() {
                if j == nach {
                    continue;
                }
                assert!(
                    !ueberlappt(einschub, k),
                    "nach={nach}: Einschub {einschub:?} überlappt Schritt {j} {k:?}"
                );
            }
        }
    }

    #[test]
    fn freie_matrix_zelle_skips_occupied_cell() {
        let rollen = [
            Some("einstieg"),
            Some("bild"),
            Some("kern"),
            Some("beispiel"),
        ];
        let z1 = matrix_layout(&rollen)[1].zelle().unwrap();
        assert_eq!((z1.col, z1.row), (2, 0));
        let frei = freie_matrix_zelle(&rollen, 1, std::slice::from_ref(&z1))
            .unwrap()
            .zelle()
            .unwrap();
        assert!(!matrix::ueberlappen(&z1, &frei));
        assert_eq!((frei.b, frei.h), (z1.b, z1.h));
    }

    #[test]
    fn fresh_chapter_lesson_uses_2d_matrix_raster_and_legacy_stays_columns() {
        let mk = |titel: &str, teile: Vec<PlanPunkt>| PlanPunkt {
            titel: titel.into(),
            stand: TutorPlanStand::Kommend,
            teile,
            kacheln: Vec::new(),
            weg: None,
        };
        let lebende = |_s: usize, _p: &PlanPunkt| -> Vec<String> { Vec::new() };
        let rollen = [Some("kapitel"), Some("kapitel")];

        // Fresh chapter lesson without sections: 2 chapters in 2D Matrix-Raster, not 96×54 stack.
        let mut ohne_teile = vec![mk("Kapitel 1", vec![]), mk("Kapitel 2", vec![])];
        setze_kapitel(
            &BTreeMap::new(),
            &lebende,
            &rollen,
            (None, false, &[]),
            false,
            &mut BTreeMap::new(),
            (&[], "p", &[]),
            &mut ohne_teile,
        );
        let m0 = ohne_teile[0].weg.as_ref().unwrap().matrix.as_ref().unwrap();
        let m1 = ohne_teile[1].weg.as_ref().unwrap().matrix.as_ref().unwrap();
        assert_eq!(m0.raster.as_deref(), Some(matrix::STANDARD_RASTER));
        assert_eq!(m0.buchstabe.as_deref(), Some("A"));
        assert_eq!(m1.buchstabe.as_deref(), Some("B"));
        assert!(
            ohne_teile[1].weg.as_ref().unwrap().platz[0]
                > ohne_teile[0].weg.as_ref().unwrap().platz[0]
        );
        assert_ne!(
            &ohne_teile[0].weg.as_ref().unwrap().platz[2..],
            &[96.0, 54.0]
        );

        // Fresh chapter lesson with sections: every section gets a non-overlapping matrix cell.
        let mut mit_teilen = vec![
            mk("Kapitel 1", vec![mk("1.1", vec![]), mk("1.2", vec![])]),
            mk("Kapitel 2", vec![mk("2.1", vec![]), mk("2.2", vec![])]),
        ];
        let zw = vec![zwischen::Roh {
            nach: 1,
            abschnitt: Some(1),
            id: Some("zw1".into()),
            titel: "Einschub".into(),
            kachel: None,
        }];
        setze_kapitel(
            &BTreeMap::new(),
            &lebende,
            &rollen,
            (None, false, &[]),
            false,
            &mut BTreeMap::new(),
            (&[], "p", &zw),
            &mut mit_teilen,
        );
        let einschuebe = setze_kapitel_einschuebe(&mut mit_teilen, &zw, &BTreeMap::new(), false);
        let teile_weg: Vec<&WegPunkt> = mit_teilen
            .iter()
            .flat_map(|s| s.teile.iter().map(|t| t.weg.as_ref().unwrap()))
            .collect();
        let zellen: Vec<matrix::Zelle> = teile_weg
            .iter()
            .map(|w| w.matrix.as_ref().unwrap().zelle().unwrap())
            .collect();
        assert_eq!(zellen.len(), 4);
        assert_eq!(
            teile_weg
                .iter()
                .map(|w| w.matrix.as_ref().unwrap().buchstabe.as_deref().unwrap())
                .collect::<Vec<_>>(),
            ["A", "B", "C", "D"]
        );
        for i in 0..zellen.len() {
            for j in (i + 1)..zellen.len() {
                assert!(!matrix::ueberlappen(&zellen[i], &zellen[j]));
            }
        }
        // Unlaid Einschub lies below every planned matrix section cell (no overlap).
        let max_unten = teile_weg
            .iter()
            .map(|w| w.platz[1] + w.platz[3])
            .fold(0.0_f64, f64::max);
        assert!(einschuebe[0].weg.platz[1] >= max_unten);

        // plan_kachel_pixel matches the placed chapter weg.platz × 10 (with 2 and 3 sections each).
        let skizze = super::super::Lehrskizze {
            rollen: vec!["kapitel".into(), "kapitel".into()],
            ..super::super::Lehrskizze::default()
        };
        let px = plan_kachel_pixel(Some(&skizze), &[2, 2]);
        let aus_platz: Vec<Option<(u32, u32)>> = mit_teilen
            .iter()
            .map(|s| {
                let p = s.weg.as_ref().unwrap().platz;
                Some(((p[2] * 10.0).round() as u32, (p[3] * 10.0).round() as u32))
            })
            .collect();
        assert_eq!(px, aus_platz);
        assert_eq!(px, vec![Some((1160, 920)), Some((1160, 920))]);

        let mut drei_teile = vec![
            mk(
                "Kapitel 1",
                vec![mk("1.1", vec![]), mk("1.2", vec![]), mk("1.3", vec![])],
            ),
            mk(
                "Kapitel 2",
                vec![mk("2.1", vec![]), mk("2.2", vec![]), mk("2.3", vec![])],
            ),
        ];
        setze_kapitel(
            &BTreeMap::new(),
            &lebende,
            &rollen,
            (None, false, &[]),
            false,
            &mut BTreeMap::new(),
            (&[], "p", &[]),
            &mut drei_teile,
        );
        let px3 = plan_kachel_pixel(Some(&skizze), &[3, 3]);
        let aus_platz3: Vec<Option<(u32, u32)>> = drei_teile
            .iter()
            .map(|s| {
                let p = s.weg.as_ref().unwrap().platz;
                Some(((p[2] * 10.0).round() as u32, (p[3] * 10.0).round() as u32))
            })
            .collect();
        assert_eq!(px3, vec![Some((1160, 920)), Some((1160, 920))]);
        assert_eq!(px3, aus_platz3);
    }
}
