//! Fixed rules for "Weiter" and the daily suggestion (`docs/versionen/v0.8.20.md`, K2;
//! `docs/entwurf/v0.8.20/semesterplan/index.html`, "Regeln"): pure code, no AI.
//!
//! Priority order:
//! 1. Near deadlines (open sheets and open to-dos with `bis` within [`FRIST_NAH_TAGE`]).
//! 2. Tasks solved with help that are due again (>= 2 days after help, not yet alone).
//! 3. Next open posten of the current week, subject with the largest remaining rest first, in plan
//!    order.
//! 4. If the current week is finished, the first open posten of the next week (working ahead).
//!
//! Subjects paused on `tag` (`pause::pausiert`) are excluded from every rule and from `weiter`.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Serialize};

use super::fortschritt::{Belege, PostenStand};
use super::{Plan, Posten, Tagesart, Woche};
use crate::blatt::{self, Blatt};
use crate::error::Result;
use crate::fachformat::{self, Entscheidung, Zweck};
use crate::todo::{self, Todo};
use crate::{Id, Vault};

/// Deadlines within this many calendar days jump ahead in Rule 1 (covers Fri -> Tue = 4 days).
pub const FRIST_NAH_TAGE: i64 = 4;

const MAX_GANZ: usize = 3;
const MAX_HALB: usize = 2;
const MAX_REISE: usize = 1;

/// Which rule picked a suggestion.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VorschlagGrund {
    /// Already chosen for today in "Dein Tag".
    DeinTag,
    /// Rule 1: deadline coming up soon.
    FristNah,
    /// Rule 2: solved with help and due again (>= 2 days after help).
    MitHilfeOffen,
    /// Rule 3: next open posten of this week, subject with largest remaining rest first.
    WochePosten,
    /// Rule 4: this week is finished, first open posten of the next week.
    NaechsteWoche,
}

/// Target to open when the learner clicks a suggested point or "Weiter".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum VorschlagZiel {
    Posten {
        plan: Id,
        posten: Id,
        #[serde(skip_serializing_if = "Option::is_none")]
        thema: Option<Id>,
        #[serde(skip_serializing_if = "Option::is_none")]
        lektion: Option<Id>,
        #[serde(skip_serializing_if = "Option::is_none")]
        pruefung: Option<Id>,
        #[serde(skip_serializing_if = "Option::is_none")]
        nr: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        datei: Option<Id>,
        #[serde(skip_serializing_if = "Option::is_none")]
        seite: Option<u32>,
    },
    Todo {
        todo: Id,
        #[serde(skip_serializing_if = "Option::is_none")]
        bis: Option<NaiveDate>,
    },
    Blatt {
        pruefung: Id,
        #[serde(skip_serializing_if = "Option::is_none")]
        nr: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        bis: Option<NaiveDate>,
    },
}

/// One suggested item for "Weiter" or the daily suggestion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VorschlagPunkt {
    /// Day-point ID (plan posten ID, to-do ID, or sheet ID), matching `checkin`/`checkout`.
    pub punkt_id: Id,
    pub grund: VorschlagGrund,
    pub titel: String,
    pub erklaerung: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fach: Option<Id>,
    pub ziel: VorschlagZiel,
}

/// Daily suggestion for `tag` (used by evening check-out for tomorrow and by check-in).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TagesVorschlag {
    pub tag: NaiveDate,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tagesart: Option<Tagesart>,
    pub punkte: Vec<VorschlagPunkt>,
}

impl TagesVorschlag {
    /// Point IDs in priority order, ready for `CheckoutVorschau.morgen_vorschlag` (D2).
    pub fn ids(&self) -> Vec<Id> {
        self.punkte.iter().map(|p| p.punkt_id).collect()
    }
}

/// Daily suggestion for `tag` according to the four fixed rules, respecting `Tagesart` on `tag`
/// and excluding paused subjects.
pub fn tagesvorschlag(
    vault: &Vault,
    plan: Option<&Plan>,
    tag: NaiveDate,
) -> Result<TagesVorschlag> {
    let belege = Belege::laden(vault)?;
    let blaetter = blatt::alle_blaetter(vault, tag)?;
    let (todos, erledigte_todos) = todo::lesen(&belege.journal);

    let tagesart = plan.and_then(|p| {
        p.woche(tag)
            .map(|w| w.tage.get(&tag).copied().unwrap_or(Tagesart::Frei))
    });
    let (limit, nur_heute_fristen, reise) = match tagesart {
        Some(Tagesart::Frei) => (MAX_GANZ, true, false),
        Some(Tagesart::Reise) => (MAX_REISE, false, true),
        Some(Tagesart::Halb) => (MAX_HALB, false, false),
        Some(Tagesart::Ganz) | None => (MAX_GANZ, false, false),
    };

    let punkte = sammle_vorschlaege(
        &belege,
        plan,
        &blaetter,
        &todos,
        &erledigte_todos,
        tag,
        limit,
        nur_heute_fristen,
        reise,
    );

    Ok(TagesVorschlag {
        tag,
        tagesart,
        punkte,
    })
}

/// Single next step by the four fixed rules (ignoring `Tagesart::Frei`: if the learner asks for
/// the next step, they get one).
pub fn naechster_schritt(
    vault: &Vault,
    plan: Option<&Plan>,
    tag: NaiveDate,
) -> Result<Option<VorschlagPunkt>> {
    let belege = Belege::laden(vault)?;
    let blaetter = blatt::alle_blaetter(vault, tag)?;
    let (todos, erledigte_todos) = todo::lesen(&belege.journal);
    Ok(sammle_vorschlaege(
        &belege,
        plan,
        &blaetter,
        &todos,
        &erledigte_todos,
        tag,
        1,
        false,
        false,
    )
    .into_iter()
    .next())
}

/// What the "Weiter" button on Home opens: first open, non-paused point in `dein_tag`, falling
/// back to [`naechster_schritt`] without to-dos once "Dein Tag" is empty or finished.
pub fn weiter(
    vault: &Vault,
    plan: Option<&Plan>,
    tag: NaiveDate,
    dein_tag: &[Id],
) -> Result<Option<VorschlagPunkt>> {
    let belege = Belege::laden(vault)?;
    let blaetter = blatt::alle_blaetter(vault, tag)?;
    let (todos, erledigte_todos) = todo::lesen(&belege.journal);

    for &id in dein_tag {
        if let Some(p) =
            offener_tagespunkt(&belege, plan, &blaetter, &todos, &erledigte_todos, tag, id)
        {
            return Ok(Some(p));
        }
    }

    // A to-do opens nothing, so the fallback leaves to-dos out of rule 1.
    Ok(sammle_vorschlaege(
        &belege,
        plan,
        &blaetter,
        &[],
        &erledigte_todos,
        tag,
        1,
        false,
        false,
    )
    .into_iter()
    .next())
}

/// Target for an explicitly clicked point on Home (#1807): prefers open points via
/// [`offener_tagespunkt`], and still resolves completed or paused plan posten / sheets so
/// clicking „Zur Aufgabe“ in the weekly plan always opens its task instead of doing nothing.
pub fn punkt_ziel(
    vault: &Vault,
    plan: Option<&Plan>,
    tag: NaiveDate,
    id: Id,
) -> Result<Option<VorschlagPunkt>> {
    let belege = Belege::laden(vault)?;
    let blaetter = blatt::alle_blaetter(vault, tag)?;
    let (todos, erledigte_todos) = todo::lesen(&belege.journal);

    if let Some(p) = offener_tagespunkt(&belege, plan, &blaetter, &todos, &erledigte_todos, tag, id)
    {
        return Ok(Some(p));
    }

    if let Some(plan) = plan {
        for w in &plan.wochen {
            for fw in &w.faecher {
                if let Some(pos) = fw.posten.iter().find(|p| p.id == id) {
                    return Ok(Some(VorschlagPunkt {
                        punkt_id: pos.id,
                        grund: VorschlagGrund::WochePosten,
                        titel: posten_titel(&belege, pos),
                        erklaerung: "Steht in deinem Plan.".into(),
                        fach: Some(fw.fach),
                        ziel: posten_ziel(plan.id, pos),
                    }));
                }
            }
        }
    }

    let id_str = id.to_string();
    if let Some((_, b)) = blaetter.iter().find(|(_, b)| b.id == id_str) {
        let fach: Option<Id> = b.fach.parse().ok();
        let nr = erste_offene_nr(&belege, id, b, tag);
        let bis = b.frist.as_ref().map(|f| tag + Duration::days(f.tage));
        let titel = match &nr {
            Some(n) => format!("{} · {n}", b.titel),
            None => b.titel.clone(),
        };
        return Ok(Some(VorschlagPunkt {
            punkt_id: id,
            grund: VorschlagGrund::DeinTag,
            titel,
            erklaerung: "Steht in deinem Plan.".into(),
            fach,
            ziel: VorschlagZiel::Blatt {
                pruefung: id,
                nr,
                bis,
            },
        }));
    }

    Ok(None)
}

#[allow(clippy::too_many_arguments)]
fn sammle_vorschlaege(
    belege: &Belege,
    plan: Option<&Plan>,
    blaetter: &[(String, Blatt)],
    todos: &[Todo],
    erledigte_todos: &HashSet<Id>,
    tag: NaiveDate,
    limit: usize,
    nur_heute_fristen: bool,
    reise: bool,
) -> Vec<VorschlagPunkt> {
    let mut out = Vec::new();
    let mut gesehen: HashSet<Id> = HashSet::new();
    let mut gedeckte_blaetter: HashSet<Id> = HashSet::new();
    let mut gedeckte_teile: HashSet<(Id, String)> = HashSet::new();
    let nicht = abgewaehlt(belege);

    // Rule 1: near deadlines (earliest first).
    let frist_grenze = if nur_heute_fristen { 0 } else { FRIST_NAH_TAGE };
    for p in regel_fristen(belege, blaetter, todos, erledigte_todos, tag, frist_grenze) {
        if out.len() >= limit {
            return out;
        }
        if ist_abgewaehlt(&nicht, &p) {
            continue;
        }
        if gesehen.insert(p.punkt_id) {
            if let VorschlagZiel::Blatt { pruefung, .. } = &p.ziel {
                gedeckte_blaetter.insert(*pruefung);
            }
            out.push(p);
        }
    }
    if nur_heute_fristen || out.len() >= limit {
        return out;
    }

    // Rule 2: solved with help and due again (>= 2 days later).
    for p in regel_mit_hilfe(belege, plan, blaetter, tag) {
        if out.len() >= limit {
            return out;
        }
        if ist_abgewaehlt(&nicht, &p) {
            continue;
        }
        if let VorschlagZiel::Blatt { pruefung, nr, .. } = &p.ziel {
            if gedeckte_blaetter.contains(pruefung) {
                continue;
            }
            if let Some(nr) = nr {
                gedeckte_teile.insert((*pruefung, nr.clone()));
            }
        } else if let VorschlagZiel::Posten {
            pruefung: Some(pid),
            nr: Some(nr),
            ..
        } = &p.ziel
        {
            if gedeckte_blaetter.contains(pid) {
                continue;
            }
            gedeckte_teile.insert((*pid, nr.clone()));
        }
        if gesehen.insert(p.punkt_id) {
            out.push(p);
        }
    }
    if out.len() >= limit {
        return out;
    }

    let Some(plan) = plan else {
        return out;
    };

    // Rule 3: next open posten of the current week, subject with largest remaining rest first.
    if let Some(w) = plan.woche(tag) {
        for p in regel_woche(
            belege,
            plan,
            w,
            tag,
            VorschlagGrund::WochePosten,
            &gedeckte_blaetter,
            &gedeckte_teile,
            &gesehen,
            reise,
        ) {
            if out.len() >= limit {
                return out;
            }
            if ist_abgewaehlt(&nicht, &p) {
                continue;
            }
            if gesehen.insert(p.punkt_id) {
                out.push(p);
            }
        }
    }
    if out.len() >= limit {
        return out;
    }

    // Rule 4: only when the current week has no open active posten left, suggest the next week.
    // shortcut: a posten decided "nicht" still counts as open here, so its week never finishes;
    // upgrade if plans keep such posten instead of dropping them.
    let woche_fertig = plan.woche(tag).is_none_or(|w| {
        let wf = belege.woche_fortschritt(plan.id, w, tag);
        wf.posten_allein == wf.posten_gesamt
    });
    if !woche_fertig {
        return out;
    }
    let nach_ab = plan.woche(tag).map(|w| w.ab);
    for w in plan.wochen.iter().filter(|w| match nach_ab {
        Some(ab) => w.ab > ab,
        None => w.ab > tag,
    }) {
        for p in regel_woche(
            belege,
            plan,
            w,
            tag,
            VorschlagGrund::NaechsteWoche,
            &gedeckte_blaetter,
            &gedeckte_teile,
            &gesehen,
            reise,
        ) {
            if out.len() >= limit {
                return out;
            }
            if ist_abgewaehlt(&nicht, &p) {
                continue;
            }
            if gesehen.insert(p.punkt_id) {
                out.push(p);
            }
        }
        if !out.is_empty() {
            break;
        }
    }

    out
}

fn regel_fristen(
    belege: &Belege,
    blaetter: &[(String, Blatt)],
    todos: &[Todo],
    erledigte_todos: &HashSet<Id>,
    tag: NaiveDate,
    max_tage: i64,
) -> Vec<VorschlagPunkt> {
    let mut eintraege: Vec<(NaiveDate, u8, String, VorschlagPunkt)> = Vec::new();

    for (_, b) in blaetter {
        let Some(f) = &b.frist else { continue };
        if f.tage < 0 || f.tage > max_tage {
            continue;
        }
        let Ok(bid) = b.id.parse::<Id>() else {
            continue;
        };
        let fach: Option<Id> = b.fach.parse().ok();
        if fach.is_some_and(|fid| belege.ist_pausiert(fid, tag)) {
            continue;
        }
        if belege.pruefung_stand(bid) == PostenStand::Allein {
            continue;
        }
        let bis = tag + Duration::days(f.tage);
        let nr = erste_offene_nr(belege, bid, b, tag);
        let titel = match &nr {
            Some(n) => format!("{} · {n}", b.titel),
            None => b.titel.clone(),
        };
        eintraege.push((
            bis,
            0,
            titel.to_lowercase(),
            VorschlagPunkt {
                punkt_id: bid,
                grund: VorschlagGrund::FristNah,
                titel,
                erklaerung: frist_text(f.tage),
                fach,
                ziel: VorschlagZiel::Blatt {
                    pruefung: bid,
                    nr,
                    bis: Some(bis),
                },
            },
        ));
    }

    for t in todos {
        if erledigte_todos.contains(&t.id) {
            continue;
        }
        let Some(bis) = t.bis else { continue };
        let tage = (bis - tag).num_days();
        if tage > max_tage {
            continue;
        }
        if t.fach.is_some_and(|fid| belege.ist_pausiert(fid, tag)) {
            continue;
        }
        eintraege.push((
            bis,
            1,
            t.text.to_lowercase(),
            VorschlagPunkt {
                punkt_id: t.id,
                grund: VorschlagGrund::FristNah,
                titel: t.text.clone(),
                erklaerung: frist_text(tage),
                fach: t.fach,
                ziel: VorschlagZiel::Todo {
                    todo: t.id,
                    bis: Some(bis),
                },
            },
        ));
    }

    eintraege.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
    eintraege.into_iter().map(|(_, _, _, p)| p).collect()
}

fn regel_mit_hilfe(
    belege: &Belege,
    plan: Option<&Plan>,
    blaetter: &[(String, Blatt)],
    tag: NaiveDate,
) -> Vec<VorschlagPunkt> {
    let mut eintraege: Vec<(NaiveDate, VorschlagPunkt)> = Vec::new();
    let mut abgedeckt: HashSet<(Id, String)> = HashSet::new();

    for ((bid, nr), &(hilfe_am, ab)) in &belege.blatt_nach_hilfe {
        if ab > tag {
            continue;
        }
        let Some((_, b)) = blaetter.iter().find(|(_, b)| b.id == bid.to_string()) else {
            continue;
        };
        let fach: Option<Id> = b.fach.parse().ok();
        if fach.is_some_and(|fid| belege.ist_pausiert(fid, tag)) {
            continue;
        }
        let zweck = belege
            .pruefungen
            .get(bid)
            .and_then(|(_, z)| z.get(nr).copied())
            .unwrap_or(Zweck::Koennen);
        if zweck == Zweck::Verstehen {
            continue;
        }
        if belege.teilaufgabe_stand(*bid, nr) == PostenStand::Allein {
            continue;
        }
        abgedeckt.insert((*bid, nr.clone()));

        // Prefer matching open plan posten so check-out pre-selection aligns with the plan.
        if let Some((plan_id, fach_id, pos)) = plan.and_then(|p| finde_teil_posten(p, *bid, nr)) {
            if belege.posten_stand(pos) != PostenStand::Allein {
                eintraege.push((
                    ab,
                    VorschlagPunkt {
                        punkt_id: pos.id,
                        grund: VorschlagGrund::MitHilfeOffen,
                        titel: posten_titel(belege, pos),
                        erklaerung: format!("Mit Hilfe am {hilfe_am}, jetzt allein wieder dran."),
                        fach: Some(fach_id),
                        ziel: posten_ziel(plan_id, pos),
                    },
                ));
                continue;
            }
        }

        let bis = b.frist.as_ref().map(|f| tag + Duration::days(f.tage));
        eintraege.push((
            ab,
            VorschlagPunkt {
                punkt_id: *bid,
                grund: VorschlagGrund::MitHilfeOffen,
                titel: format!("{} · {nr}", b.titel),
                erklaerung: format!("Mit Hilfe am {hilfe_am}, jetzt allein wieder dran."),
                fach,
                ziel: VorschlagZiel::Blatt {
                    pruefung: *bid,
                    nr: Some(nr.clone()),
                    bis,
                },
            },
        ));
    }

    // Also include `MitHilfe` lesson posten from the active plan whose 2-day cooldown has passed.
    if let Some(plan) = plan {
        for w in plan.wochen.iter().filter(|w| w.ab <= tag) {
            for fw in &w.faecher {
                if belege.ist_pausiert(fw.fach, tag) {
                    continue;
                }
                for pos in &fw.posten {
                    if belege.posten_stand(pos) != PostenStand::MitHilfe {
                        continue;
                    }
                    if let (Some(pid), Some(nr)) = (pos.pruefung, &pos.nr) {
                        if abgedeckt.contains(&(pid, nr.clone()))
                            || belege
                                .blatt_nach_hilfe
                                .get(&(pid, nr.clone()))
                                .is_some_and(|(_, ab)| *ab > tag)
                        {
                            continue;
                        }
                    }
                    if let Some(lid) = pos.lektion {
                        if let Some(ab) = belege.lektion_wieder_ab(lid) {
                            if ab > tag {
                                continue;
                            }
                            eintraege.push((
                                ab,
                                VorschlagPunkt {
                                    punkt_id: pos.id,
                                    grund: VorschlagGrund::MitHilfeOffen,
                                    titel: posten_titel(belege, pos),
                                    erklaerung: "Mit Hilfe gelöst, jetzt allein wieder dran."
                                        .into(),
                                    fach: Some(fw.fach),
                                    ziel: posten_ziel(plan.id, pos),
                                },
                            ));
                        }
                    }
                }
            }
        }
    }

    eintraege.sort_by_key(|(ab, _)| *ab);
    eintraege.into_iter().map(|(_, p)| p).collect()
}

#[allow(clippy::too_many_arguments)]
fn regel_woche(
    belege: &Belege,
    plan: &Plan,
    w: &Woche,
    tag: NaiveDate,
    grund: VorschlagGrund,
    gedeckte_blaetter: &HashSet<Id>,
    gedeckte_teile: &HashSet<(Id, String)>,
    gesehen: &HashSet<Id>,
    reise: bool,
) -> Vec<VorschlagPunkt> {
    let wf = belege.woche_fortschritt(plan.id, w, tag);
    struct FachStapel<'a> {
        fach: Id,
        rest: f64,
        schritt: f64,
        posten: Vec<&'a Posten>,
    }

    let mut stapel: Vec<FachStapel<'_>> = Vec::new();
    for ff in &wf.faecher {
        let Some(fw) = w.faecher.iter().find(|f| f.fach == ff.fach) else {
            continue;
        };
        let posten: Vec<&Posten> = fw
            .posten
            .iter()
            .filter(|p| !gesehen.contains(&p.id))
            .filter(|p| belege.posten_stand(p) != PostenStand::Allein)
            .filter(|p| {
                !ist_abgedeckt_oder_wartet(belege, p, tag, gedeckte_blaetter, gedeckte_teile)
            })
            .collect();
        if posten.is_empty() {
            continue;
        }
        let schritt = if ff.gesamt > 0 {
            ff.soll_lerntage / ff.gesamt as f64
        } else {
            0.0
        };
        stapel.push(FachStapel {
            fach: ff.fach,
            rest: ff.offen_lerntage,
            schritt,
            posten,
        });
    }

    let mut out = Vec::new();
    loop {
        // Pick subject with largest remaining open learning days (tie: more open posten, then plan order).
        let best = stapel
            .iter()
            .enumerate()
            .filter(|(_, s)| !s.posten.is_empty())
            .max_by(|(ia, a), (ib, b)| {
                let a_leicht = reise && a.posten.iter().any(|p| ist_leicht(p));
                let b_leicht = reise && b.posten.iter().any(|p| ist_leicht(p));
                a_leicht
                    .cmp(&b_leicht)
                    .then_with(|| a.rest.total_cmp(&b.rest))
                    .then_with(|| a.posten.len().cmp(&b.posten.len()))
                    .then_with(|| ib.cmp(ia))
            })
            .map(|(i, _)| i);
        let Some(idx) = best else { break };
        let s = &mut stapel[idx];
        let pos_idx = if reise {
            s.posten.iter().position(|p| ist_leicht(p)).unwrap_or(0)
        } else {
            0
        };
        let pos = s.posten.remove(pos_idx);
        let erklaerung = match grund {
            VorschlagGrund::WochePosten => "Nächster Posten dieser Woche (größter Rest).".into(),
            VorschlagGrund::NaechsteWoche => {
                "Diese Woche ist fertig: Vorarbeiten für die nächste Woche.".into()
            }
            _ => String::new(),
        };
        out.push(VorschlagPunkt {
            punkt_id: pos.id,
            grund,
            titel: posten_titel(belege, pos),
            erklaerung,
            fach: Some(s.fach),
            ziel: posten_ziel(plan.id, pos),
        });
        s.rest = (s.rest - s.schritt).max(0.0);
    }

    out
}

/// Files, sheets and past exams decided "nicht" for their subject (F2, `docs/format/fach.md`).
fn abgewaehlt(belege: &Belege) -> HashSet<(Id, Id)> {
    fachformat::lernmittel_aus(&belege.journal)
        .into_iter()
        .filter(|l| l.entscheidung == Entscheidung::Nicht)
        .map(|l| (l.fach, l.datei))
        .collect()
}

/// Whether a suggestion points at something decided "nicht". "Dein Tag" is not filtered: what
/// the learner picked himself stays.
fn ist_abgewaehlt(nicht: &HashSet<(Id, Id)>, p: &VorschlagPunkt) -> bool {
    let Some(fach) = p.fach else { return false };
    let ziele = match &p.ziel {
        VorschlagZiel::Posten {
            pruefung, datei, ..
        } => [*pruefung, *datei],
        VorschlagZiel::Blatt { pruefung, .. } => [Some(*pruefung), None],
        VorschlagZiel::Todo { .. } => [None, None],
    };
    ziele
        .into_iter()
        .flatten()
        .any(|d| nicht.contains(&(fach, d)))
}

fn ist_leicht(p: &Posten) -> bool {
    p.datei.is_some()
}

fn ist_abgedeckt_oder_wartet(
    belege: &Belege,
    p: &Posten,
    tag: NaiveDate,
    gedeckte_blaetter: &HashSet<Id>,
    gedeckte_teile: &HashSet<(Id, String)>,
) -> bool {
    if let Some(pid) = p.pruefung {
        if gedeckte_blaetter.contains(&pid) {
            return true;
        }
        if let Some(nr) = &p.nr {
            let key = (pid, nr.clone());
            if gedeckte_teile.contains(&key) {
                return true;
            }
            // Wait out the 2-day cooldown before suggesting a part solved with help again.
            if belege
                .blatt_nach_hilfe
                .get(&key)
                .is_some_and(|(_, ab)| *ab > tag)
            {
                return true;
            }
        }
    }
    if let Some(lid) = p.lektion {
        if belege.lektion_wieder_ab(lid).is_some_and(|ab| ab > tag) {
            return true;
        }
    }
    false
}

fn offener_tagespunkt(
    belege: &Belege,
    plan: Option<&Plan>,
    blaetter: &[(String, Blatt)],
    todos: &[Todo],
    erledigte_todos: &HashSet<Id>,
    tag: NaiveDate,
    id: Id,
) -> Option<VorschlagPunkt> {
    if let Some(plan) = plan {
        for w in &plan.wochen {
            for fw in &w.faecher {
                if let Some(pos) = fw.posten.iter().find(|p| p.id == id) {
                    if belege.ist_pausiert(fw.fach, tag)
                        || belege.posten_stand(pos) == PostenStand::Allein
                    {
                        return None;
                    }
                    return Some(VorschlagPunkt {
                        punkt_id: pos.id,
                        grund: VorschlagGrund::DeinTag,
                        titel: posten_titel(belege, pos),
                        erklaerung: "Steht in deinem Tag.".into(),
                        fach: Some(fw.fach),
                        ziel: posten_ziel(plan.id, pos),
                    });
                }
            }
        }
    }
    if let Some(t) = todos.iter().find(|t| t.id == id) {
        if erledigte_todos.contains(&t.id)
            || t.fach.is_some_and(|fid| belege.ist_pausiert(fid, tag))
        {
            return None;
        }
        return Some(VorschlagPunkt {
            punkt_id: t.id,
            grund: VorschlagGrund::DeinTag,
            titel: t.text.clone(),
            erklaerung: "Steht in deinem Tag.".into(),
            fach: t.fach,
            ziel: VorschlagZiel::Todo {
                todo: t.id,
                bis: t.bis,
            },
        });
    }
    let id_str = id.to_string();
    if let Some((_, b)) = blaetter.iter().find(|(_, b)| b.id == id_str) {
        let fach: Option<Id> = b.fach.parse().ok();
        if fach.is_some_and(|fid| belege.ist_pausiert(fid, tag))
            || belege.pruefung_stand(id) == PostenStand::Allein
        {
            return None;
        }
        let nr = erste_offene_nr(belege, id, b, tag);
        let bis = b.frist.as_ref().map(|f| tag + Duration::days(f.tage));
        let titel = match &nr {
            Some(n) => format!("{} · {n}", b.titel),
            None => b.titel.clone(),
        };
        return Some(VorschlagPunkt {
            punkt_id: id,
            grund: VorschlagGrund::DeinTag,
            titel,
            erklaerung: "Steht in deinem Tag.".into(),
            fach,
            ziel: VorschlagZiel::Blatt {
                pruefung: id,
                nr,
                bis,
            },
        });
    }
    None
}

fn erste_offene_nr(belege: &Belege, bid: Id, b: &Blatt, tag: NaiveDate) -> Option<String> {
    let nicht_allein = |nr: &str| belege.teilaufgabe_stand(bid, nr) != PostenStand::Allein;
    // Prefer parts not waiting on the 2-day cooldown, then any open part.
    b.teile
        .iter()
        .find(|t| {
            nicht_allein(&t.nr)
                && !belege
                    .blatt_nach_hilfe
                    .get(&(bid, t.nr.clone()))
                    .is_some_and(|(_, ab)| *ab > tag)
        })
        .or_else(|| b.teile.iter().find(|t| nicht_allein(&t.nr)))
        .map(|t| t.nr.clone())
}

fn finde_teil_posten<'a>(plan: &'a Plan, pruefung: Id, nr: &str) -> Option<(Id, Id, &'a Posten)> {
    for w in &plan.wochen {
        for fw in &w.faecher {
            if let Some(pos) = fw
                .posten
                .iter()
                .find(|p| p.pruefung == Some(pruefung) && p.nr.as_deref() == Some(nr))
            {
                return Some((plan.id, fw.fach, pos));
            }
        }
    }
    None
}

fn posten_ziel(plan: Id, pos: &Posten) -> VorschlagZiel {
    VorschlagZiel::Posten {
        plan,
        posten: pos.id,
        thema: pos.thema,
        lektion: pos.lektion,
        pruefung: pos.pruefung,
        nr: pos.nr.clone(),
        datei: pos.datei,
        seite: pos.seite,
    }
}

fn posten_titel(belege: &Belege, pos: &Posten) -> String {
    titel_aus(&belege.objekt_titel, pos)
}

/// Display title of every posten in `plaene` (the plan and its proposals on the plan page), read
/// with one pass over the vault.
pub fn posten_titel_von(vault: &Vault, plaene: &[&Plan]) -> Result<BTreeMap<Id, String>> {
    let namen: HashMap<Id, String> = crate::objekte::alle(vault)?
        .iter()
        .filter_map(|o| Some((o.id()?, o.titel().to_string())))
        .collect();
    Ok(plaene
        .iter()
        .flat_map(|p| p.posten())
        .map(|pos| (pos.id, titel_aus(&namen, pos)))
        .collect())
}

fn titel_aus(namen: &HashMap<Id, String>, pos: &Posten) -> String {
    if let Some(t) = pos.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        return t.to_string();
    }
    let name = |id: Id| namen.get(&id).cloned().unwrap_or_else(|| id.to_string());
    if let Some(id) = pos.thema {
        return name(id);
    }
    if let Some(id) = pos.lektion {
        return name(id);
    }
    if let Some(id) = pos.pruefung {
        let titel = name(id);
        return match &pos.nr {
            Some(nr) => format!("{titel} · {nr}"),
            None => titel,
        };
    }
    if let Some(seite) = pos.seite {
        return format!("Seite {seite}");
    }
    pos.id.to_string()
}

fn frist_text(tage: i64) -> String {
    match tage {
        t if t < 0 => format!("Frist seit {} Tagen überfällig.", -t),
        0 => "Frist ist heute.".into(),
        1 => "Frist ist morgen.".into(),
        n => format!("Frist in {n} Tagen."),
    }
}

#[cfg(test)]
#[path = "regeln_tests.rs"]
mod tests;
