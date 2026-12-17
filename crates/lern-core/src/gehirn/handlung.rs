//! What to do next with each node, and which nodes to check briefly (`docs/format/lernstand.md`,
//! "Handlung und Nachprüfen").
//!
//! Pure functions of the state, the exam relevance and the exam date; nothing is stored. The
//! state gives `stand` (`w̄`) and `vertrauen` (`V`) per node, the table in [`handlung`] turns them
//! into an action, and [`nachpruefen_aus`] sorts the nodes to check by
//! `Vorrang = R · z · w̄ · (1 − V)`, premises (`folgt_aus`) before what follows from them.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use super::lernstand::{rund, Gewissheit, KnotenStand, Koennen, ThemaStand};
use super::Gehirn;
use crate::ausblick::{self, Einordnung};
use crate::error::Result;
use crate::steuerung::{self, Hakt};
use crate::{heute, lektion, objekte, uebersicht, Id, Vault};

/// Below this the state is low (the steering calls a topic weak below 0.55).
pub const STAND_TIEF_UNTER: f64 = 0.55;
/// From here on the state is high (a good day in the steering starts at 0.7).
pub const STAND_HOCH_AB: f64 = 0.7;
/// From here on a node is relevant for the exam on its own: `manchmal`, `kam` and `oft`.
pub const RELEVANT_AB: f64 = 0.7;
/// A day with at least this weight is real evidence, not only reading (the steering's
/// `BELEG_MINDESTENS`). Only that can be checked again; the rest is learned.
pub const ECHTER_BELEG_AB: f64 = 0.5;
/// At most this many questions to check, one block a day: it stays under four minutes.
pub const MAX_NACHPRUEFEN: usize = 5;
/// In the last days before the exam nothing new is opened, only refreshed.
pub const SCHONFRIST_TAGE: i64 = 3;
/// From here on the exam phase runs (the mock exam is offered four weeks ahead).
pub const PRUEFUNGSPHASE_TAGE: i64 = 28;
/// `z` in the exam phase, and without a date or further away.
const Z_PRUEFUNGSPHASE: f64 = 1.0;
const Z_SONST: f64 = 0.5;
/// `R` of a node whose subject has no outlook, or whose topic is not in it.
pub const RELEVANZ_OHNE_AUSBLICK: f64 = 0.5;

/// `R` of a topic by its outlook. Only the order is reasoned; `kam` is high because little
/// material is no reason to think a topic unimportant.
pub fn relevanz(e: Einordnung) -> f64 {
    match e {
        Einordnung::Oft => 1.0,
        Einordnung::Manchmal | Einordnung::Kam => 0.7,
        Einordnung::NurUebung => 0.5,
        Einordnung::Selten => 0.4,
        Einordnung::Nie => 0.3,
    }
}

/// What the tutor does next with a node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Handlung {
    Erklaeren,
    Ueben,
    /// Ask one short question before relying on it.
    Nachpruefen,
    InRuhe,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Hoehe {
    Tief,
    Mittel,
    Hoch,
}

fn hoehe(stand: f64) -> Hoehe {
    if stand < STAND_TIEF_UNTER {
        Hoehe::Tief
    } else if stand < STAND_HOCH_AB {
        Hoehe::Mittel
    } else {
        Hoehe::Hoch
    }
}

/// The decision table. `verstaendnis`: the steering says a topic of the node lacks the idea
/// (`Hakt::Verstaendnis`). `schonfrist`: the exam is at most [`SCHONFRIST_TAGE`] days away.
pub fn handlung(k: &KnotenStand, relevant: bool, verstaendnis: bool, schonfrist: bool) -> Handlung {
    use Gewissheit::*;
    use Handlung::*;
    let h = hoehe(k.stand);
    if !relevant {
        // "Üben, wenn Zeit bleibt": bad and proven is worth practice even off the exam.
        return if k.echt && k.gewissheit == Belegt && h == Hoehe::Tief {
            Ueben
        } else {
            InRuhe
        };
    }
    let a = if !k.echt {
        // Never proven (or only read): learned, not checked.
        Erklaeren
    } else {
        match (k.gewissheit, h) {
            (Unbekannt, _) | (Unsicher, Hoehe::Hoch) => Nachpruefen,
            (Unsicher, Hoehe::Tief) => Erklaeren,
            (Unsicher | Belegt, Hoehe::Mittel) => Ueben,
            // One bad day does not tip a proven, high node to "explain": the second does.
            (Belegt, Hoehe::Tief) if verstaendnis && !k.gekippt => Erklaeren,
            (Belegt, Hoehe::Tief) => Ueben,
            (Belegt, Hoehe::Hoch) => InRuhe,
        }
    };
    match a {
        Erklaeren if schonfrist => InRuhe,
        Nachpruefen if schonfrist && k.gewissheit == Unbekannt => InRuhe,
        _ => a,
    }
}

/// What the week plan does next with a topic, from its whiteboard evidence (the count of the
/// ring "bereit"): never seen is explained, seen is practised until the start and a
/// worked-through task were each done alone once, then it rests until the final review.
pub fn thema_handlung(s: Option<&ThemaStand>) -> Handlung {
    match s {
        Some(s) if s.anfang.allein > 0 && s.durchgerechnet.allein > 0 => Handlung::InRuhe,
        Some(s) if s.anfang.gesamt + s.durchgerechnet.gesamt > 0 => Handlung::Ueben,
        _ => Handlung::Erklaeren,
    }
}

/// Backward-fading stage for a new, hard calculation procedure (#2123): start with a full worked
/// example, then fade out the last step, then the last two steps, then leave the whole task open.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AusblendStufe {
    VollBeispiel,
    LetzterSchrittFehlt,
    LetzteZweiFehlen,
    #[default]
    FreieAufgabe,
}

impl AusblendStufe {
    /// How many trailing steps stay open for the learner (`Some(0)` = full worked example,
    /// `None` = free task with all steps open).
    pub fn offene_schritte(self) -> Option<usize> {
        match self {
            AusblendStufe::VollBeispiel => Some(0),
            AusblendStufe::LetzterSchrittFehlt => Some(1),
            AusblendStufe::LetzteZweiFehlen => Some(2),
            AusblendStufe::FreieAufgabe => None,
        }
    }

    fn aus_versuchen(versuche: u32) -> Self {
        match versuche {
            0 => AusblendStufe::VollBeispiel,
            1 => AusblendStufe::LetzterSchrittFehlt,
            2 => AusblendStufe::LetzteZweiFehlen,
            _ => AusblendStufe::FreieAufgabe,
        }
    }
}

/// Deterministic backward-fading stage for a calculation procedure (#2123):
/// - `konzept_aha == true` keeps `FreieAufgabe` (Productive Failure for conceptual aha moments).
/// - Unknown (`None`) or `Koennen::Kaum` fades across consecutive successes (0 → 1 → 2 → ≥3).
/// - Higher mastery (`Wackelig` / `Sitzt`) goes straight to `FreieAufgabe` (no expertise reversal).
pub fn ausblend_stufe(
    lernstand: Option<Koennen>,
    erfolge_in_folge: u32,
    konzept_aha: bool,
) -> AusblendStufe {
    if konzept_aha {
        return AusblendStufe::FreieAufgabe;
    }
    match lernstand {
        None | Some(Koennen::Kaum) => AusblendStufe::aus_versuchen(erfolge_in_folge),
        Some(Koennen::Wackelig | Koennen::Sitzt) => AusblendStufe::FreieAufgabe,
    }
}

/// Returns the 0-based indices of trailing steps to cover for `stufe` out of `gesamt_schritte`.
pub fn verdeckte_schritt_indizes(gesamt_schritte: usize, stufe: AusblendStufe) -> Vec<usize> {
    let ab = match stufe.offene_schritte() {
        None => 0,
        Some(n) => gesamt_schritte.saturating_sub(n),
    };
    (ab..gesamt_schritte).collect()
}

/// Backward-fading stage for a topic from its whiteboard evidence: once a task was worked through
/// alone, it goes straight to a free task; otherwise it fades over the prior worked attempts.
pub fn thema_ausblend_stufe(s: Option<&ThemaStand>) -> AusblendStufe {
    match s {
        Some(s) if s.durchgerechnet.allein > 0 => AusblendStufe::FreieAufgabe,
        // shortcut: ThemaWert.mit_hilfe also counts skipped attempts; split in lernstand if needed.
        Some(s) => AusblendStufe::aus_versuchen(s.durchgerechnet.gesamt),
        None => AusblendStufe::VollBeispiel,
    }
}

/// Why a node is on the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Grund {
    /// A prerequisite of what is due today (the lesson "Heute" opens).
    Voraussetzung,
    /// Its topic counts for the exam (`R` ≥ [`RELEVANT_AB`]).
    Relevant,
    /// A premise (`folgt_aus`) of a relevant node that wobbles: errors are traced upwards.
    Praemisse,
}

/// One node to check briefly.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NachpruefEintrag {
    pub knoten: Id,
    pub titel: String,
    pub stand: f64,
    pub vertrauen: f64,
    pub relevanz: f64,
    pub vorrang: f64,
    pub grund: Grund,
}

/// Everything one node brings to the decision.
#[derive(Debug, Clone)]
pub struct KnotenLage<'a> {
    pub id: Id,
    pub titel: String,
    pub stand: &'a KnotenStand,
    /// `R`, 0 to 1.
    pub relevanz: f64,
    /// Days to the exam of its subject; `None` without a date.
    pub tage_bis: Option<i64>,
    pub verstaendnis: bool,
    /// All premises of all its `folgt_aus` sets.
    pub praemissen: Vec<Id>,
}

impl KnotenLage<'_> {
    fn handlung(&self, relevant: bool) -> Handlung {
        let schonfrist = self.tage_bis.is_some_and(|t| t <= SCHONFRIST_TAGE);
        handlung(self.stand, relevant, self.verstaendnis, schonfrist)
    }

    fn vorrang(&self) -> f64 {
        let z = match self.tage_bis {
            Some(t) if t <= PRUEFUNGSPHASE_TAGE => Z_PRUEFUNGSPHASE,
            _ => Z_SONST,
        };
        self.relevanz * z * self.stand.stand * (1.0 - self.stand.vertrauen)
    }
}

/// The action of every node and the list to check, from the nodes and the prerequisites of
/// what is due today. Pure.
pub fn nachpruefen_aus(
    knoten: &[KnotenLage],
    heute_dran: &BTreeSet<Id>,
) -> (BTreeMap<Id, Handlung>, Vec<NachpruefEintrag>) {
    let index: BTreeMap<Id, &KnotenLage> = knoten.iter().map(|k| (k.id, k)).collect();
    let mut grund: BTreeMap<Id, Grund> = BTreeMap::new();
    for k in knoten {
        if heute_dran.contains(&k.id) {
            grund.insert(k.id, Grund::Voraussetzung);
        } else if k.relevanz >= RELEVANT_AB {
            grund.insert(k.id, Grund::Relevant);
        }
    }
    let mut handlung: BTreeMap<Id, Handlung> = knoten
        .iter()
        .map(|k| (k.id, k.handlung(grund.contains_key(&k.id))))
        .collect();
    // Wobbles a relevant node, its premises become relevant too, and theirs in turn.
    let mut offen: Vec<Id> = grund.keys().copied().collect();
    while let Some(id) = offen.pop() {
        if handlung[&id] == Handlung::InRuhe {
            continue;
        }
        for p in &index[&id].praemissen {
            if let Some(pk) = index.get(p) {
                if !grund.contains_key(p) {
                    grund.insert(*p, Grund::Praemisse);
                    handlung.insert(*p, pk.handlung(true));
                    offen.push(*p);
                }
            }
        }
    }

    let vorrang: BTreeMap<Id, f64> = knoten.iter().map(|k| (k.id, k.vorrang())).collect();
    let nach_vorrang = |a: &Id, b: &Id| vorrang[b].total_cmp(&vorrang[a]).then(a.cmp(b));
    let mut wurzeln: Vec<Id> = knoten
        .iter()
        .map(|k| k.id)
        .filter(|id| handlung[id] == Handlung::Nachpruefen)
        .collect();
    // Prerequisites of today only become relevant: the plan's example puts A (0.46) before such
    // a B (0.22), so they keep the order of `Vorrang` like everything else.
    wurzeln.sort_by(nach_vorrang);

    struct Lauf<'a, 'b> {
        index: &'a BTreeMap<Id, &'a KnotenLage<'b>>,
        handlung: &'a BTreeMap<Id, Handlung>,
        nach_vorrang: &'a dyn Fn(&Id, &Id) -> std::cmp::Ordering,
        gesehen: BTreeSet<Id>,
        reihe: Vec<Id>,
    }
    impl Lauf<'_, '_> {
        fn besuche(&mut self, id: Id) {
            if !self.gesehen.insert(id) {
                return;
            }
            let mut vor: Vec<Id> = self.index[&id]
                .praemissen
                .iter()
                .copied()
                .filter(|p| self.handlung.get(p) == Some(&Handlung::Nachpruefen))
                .collect();
            vor.sort_by(self.nach_vorrang);
            for p in vor {
                self.besuche(p);
            }
            self.reihe.push(id);
        }
    }
    let mut lauf = Lauf {
        index: &index,
        handlung: &handlung,
        nach_vorrang: &nach_vorrang,
        gesehen: BTreeSet::new(),
        reihe: Vec::new(),
    };
    for w in wurzeln {
        lauf.besuche(w);
    }
    let liste = lauf
        .reihe
        .into_iter()
        .take(MAX_NACHPRUEFEN)
        .map(|id| {
            let k = index[&id];
            NachpruefEintrag {
                knoten: id,
                titel: k.titel.clone(),
                stand: k.stand.stand,
                vertrauen: k.stand.vertrauen,
                relevanz: k.relevanz,
                vorrang: rund(vorrang[&id]),
                grund: grund[&id],
            }
        })
        .collect();
    (handlung, liste)
}

/// Action per node and the list to check, for one subject or all.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Handlungen {
    pub handlung: BTreeMap<Id, Handlung>,
    pub nachpruefen: Vec<NachpruefEintrag>,
    /// Subjects without an exam date, said rather than guessed: there it runs without the exam
    /// phase and without the last calm days.
    pub hinweis: Option<String>,
    /// Backward-fading stage per topic (#2123).
    #[serde(default)]
    pub ausblend_stufe: BTreeMap<Id, AusblendStufe>,
}

/// [`nachpruefen_aus`] for the vault as of `jetzt`. `R` comes from the outlook
/// (`ausblick::lage`), the date from `datum` of the subject, "due today" from the lesson the
/// main button of "Heute" opens.
pub fn nachpruefen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    fach: Option<&str>,
) -> Result<Handlungen> {
    let heute = jetzt.date_naive();
    let g = Gehirn::laden(vault)?;
    let mut stand = g.lernstand_laden(vault, jetzt)?;
    let faecher: Vec<_> = uebersicht::faecher(vault, heute)?
        .faecher
        .into_iter()
        .filter(|f| fach.is_none_or(|x| f.id == x))
        .collect();
    let fach_von: BTreeMap<&str, &str> = faecher
        .iter()
        .flat_map(|f| f.themen.iter().map(|t| (t.id.as_str(), f.id.as_str())))
        .collect();

    let mut r_thema: BTreeMap<String, f64> = BTreeMap::new();
    let mut tage_bis: BTreeMap<&str, i64> = BTreeMap::new();
    let mut ohne_datum = Vec::new();
    for f in &faecher {
        if let Some(a) = ausblick::lage(vault, &f.id, heute, None)?.ausblick {
            r_thema.extend(
                a.themen
                    .into_iter()
                    .map(|t| (t.thema, relevanz(t.einordnung))),
            );
        }
        match f.tage_bis.filter(|t| *t >= 0) {
            Some(t) => {
                tage_bis.insert(&f.id, t);
            }
            None if !f.gebiet => ohne_datum.push(f.titel.as_str()),
            None => {}
        }
    }
    let verstaendnis: BTreeSet<Id> = steuerung::lage(vault, jetzt, fach)?
        .schwaechen
        .into_iter()
        .filter(|s| s.hakt == Hakt::Verstaendnis)
        .map(|s| s.thema)
        .collect();
    let heute_dran = heute_dran(vault, &g, jetzt)?;

    let mut staende = BTreeMap::new();
    let mut orte = BTreeMap::new();
    for k in g.knoten.values().filter(|k| k.ist_wissen()) {
        let (kf, _) = super::ansicht::ort(k, &faecher, &fach_von);
        if fach.is_some() && kf.is_none() {
            continue;
        }
        if let Some(s) = stand.knoten.remove(&k.id) {
            staende.insert(k.id, s);
            orte.insert(k.id, kf);
        }
    }
    let knoten: Vec<KnotenLage> = staende
        .iter()
        .map(|(id, s)| {
            let k = &g.knoten[id];
            let kf = orte[id].as_deref();
            let r = k
                .themen
                .iter()
                .filter_map(|t| r_thema.get(&t.to_string()))
                .copied()
                .fold(None, |m: Option<f64>, r| Some(m.map_or(r, |m| m.max(r))));
            KnotenLage {
                id: *id,
                titel: k.titel.clone(),
                stand: s,
                relevanz: r.unwrap_or(RELEVANZ_OHNE_AUSBLICK),
                tage_bis: kf.and_then(|f| tage_bis.get(f)).copied(),
                verstaendnis: k.themen.iter().any(|t| verstaendnis.contains(t)),
                praemissen: k.folgt_aus.iter().flatten().copied().collect(),
            }
        })
        .collect();
    let (handlung, nachpruefen) = nachpruefen_aus(&knoten, &heute_dran);
    let mut ausblend_stufe: BTreeMap<Id, AusblendStufe> = BTreeMap::new();
    for f in &faecher {
        for t in &f.themen {
            if let Ok(tid) = t.id.parse::<Id>() {
                ausblend_stufe.insert(tid, thema_ausblend_stufe(stand.themen.get(&tid)));
            }
        }
    }
    Ok(Handlungen {
        handlung,
        nachpruefen,
        hinweis: (!ohne_datum.is_empty()).then(|| {
            format!(
                "Ohne Prüfungsdatum: {}. Dort ohne Prüfungsphase und ohne Schonfrist gerechnet.",
                ohne_datum.join(", ")
            )
        }),
        ausblend_stufe,
    })
}

/// The prerequisites of the lesson "Heute" opens: its `voraussetzungen` and the premises of the
/// nodes it teaches.
fn heute_dran(vault: &Vault, g: &Gehirn, jetzt: DateTime<FixedOffset>) -> Result<BTreeSet<Id>> {
    let Some(id) = heute::heute(vault, jetzt)?
        .weiter
        .and_then(|w| w.lektion.parse::<Id>().ok())
    else {
        return Ok(BTreeSet::new());
    };
    let mut out: BTreeSet<Id> = objekte::find(vault, id)?
        .map(|o| lektion::voraussetzungen(&o.doc))
        .unwrap_or_default()
        .into_iter()
        .collect();
    for k in g
        .lektionen
        .get(&id)
        .map(|l| l.alle_knoten())
        .unwrap_or_default()
    {
        if let Some(n) = g.knoten.get(&k) {
            out.extend(n.folgt_aus.iter().flatten());
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests;
