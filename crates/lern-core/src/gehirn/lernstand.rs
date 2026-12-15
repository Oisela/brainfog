//! Layer 2 of the brain: how firmly the learner holds each statement and connection.
//!
//! Like the FSRS state this is a pure function of the logs and never stored, so a sync of two
//! devices or a changed constant acts on the next read. No model is called. `docs/format/
//! lernstand.md` states the formula for readers outside the code.
//!
//! Every event that says something about a node becomes a piece of evidence with a value `w`
//! (0 to 1, how well it went) and a weight `g` (how directly it concerns this node). Evidence of
//! one calendar day is merged, then
//!
//! ```text
//! w̄ = Σ a·g·w / Σ a·g        a = fsrs::abrufbarkeit(age in days, S_fsrs)
//! V = (M₀ / (1 + M₀)) · R    M₀ = Σ g,  R = fsrs::Stand::abrufbarkeit(today)
//! S = V · w̄
//! ```
//!
//! - A weighted mean `w̄`, so the result does not depend on the order of the logs.
//! - The 1 in the denominator of `V` is caution: one good answer gives 0.5, three days give 0.75.
//!   So "it sits" takes several days, and cramming ten answers into one evening counts as one.
//! - `S_fsrs` and `R` come from replaying the node's days through FSRS-6 (`crate::fsrs::Stand`),
//!   the same power-law forgetting curve used by topics, tasks and cards. Spaced practice builds
//!   higher stability and fades later; a single failed attempt fades within weeks.
//!
//! A connection is at most as strong as its weaker end. Half of that it has for free, the other
//! half comes from evidence that both ends were used together (`K = min(Sa, Sb)·(½ + ½·B)`,
//! with `B` by the same formula): knowing two facts is not yet connecting them.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use chrono::{DateTime, Days, Duration, FixedOffset, NaiveDate};
use serde::Serialize;
use serde_json::Value;

use super::verlauf::{self, Frische};
use super::wirkt::{self, WasWirkt};
use super::wissen::KantenArt;
use super::{Gehirn, Lektion, Quelle};
use crate::ablauf::{self, Note};
use crate::altpruefung::{self, Pruefung, Teilaufgabe};
use crate::blatt::{self, TeilStand};
use crate::eingang;
use crate::error::Result;
use crate::fortschritt::Stufe;
use crate::fsrs::{self, AGAIN, GOOD, HARD};
use crate::log::{self, Event};
use crate::nachuebung;
use crate::objekte::{self, Typ};
use crate::probepruefung::{self, Fehlertyp};
use crate::zuruecksetzen::{self, Sicht};
use crate::{Id, Vault};

/// Historical 45-day half-life reference used by `pruefpunkt_aus` to compare FSRS-6 against
/// the pre-0.8.39 exponential forgetting curve (`0.5^(age / 45)`).
pub const HALBWERTSZEIT_TAGE: f64 = 45.0;
/// Weight of "not proven yet" in the denominator.
pub const VORSICHT: f64 = 1.0;
/// Below this a node counts as hardly seen: reading through a step stays below it.
pub const WACKELIG_AB: f64 = 0.2;
/// From here on a node sits: three clean days with stage A, or more with stage H. Stage C alone
/// cannot get here, because the explanation is on screen (`wert` is 0.7 at most).
pub const SITZT_AB: f64 = 0.7;
/// Confidence from here on: there is some evidence, one read step (`g` = 0.25) reaches it.
pub const UNSICHER_AB: f64 = 0.2;
/// Confidence from here on: about two fresh days of direct evidence (`M` = 1.5).
pub const BELEGT_AB: f64 = 0.6;

/// How much of the evidence reaches a node, by how the node is tied to the event. Only a step
/// that teaches it (or a card, a `hauptknoten`) is about exactly this node. A task of a topic
/// could have used any of its nodes, so it says less about each.
const GEWICHT_DIREKT: f64 = 1.0;
const GEWICHT_LEKTION: f64 = 0.5;
const GEWICHT_THEMA: f64 = 0.3;
const GEWICHT_FAMILIE: f64 = 0.15;

/// Stage A shows nothing. Stage H still shows the drawing, stage C the applet and all text, so
/// a clean answer proves less. Tasks (`rolle`) show nothing before the attempt at any stage.
const WERT_MASKE_A: f64 = 1.0;
const WERT_MASKE_H: f64 = 0.85;
const WERT_MASKE_C: f64 = 0.7;

/// The grade of a step already contains hints, the solution and guessing (FORMAT.md, "Note").
const WERT_GUT: f64 = 1.0;
const WERT_SCHWER: f64 = 0.6;
const WERT_NOCHMAL: f64 = 0.2;
/// Whiteboard approach or exercise part solved only after help stage 2 or higher.
const WERT_WB_HILFE_HOCH: f64 = 0.4;
/// Partial credit for solution-sheet lines (`wb_blatt_geaendert`) by hint-ladder origin.
const WERT_WB_ZEILE_SKRIPT: f64 = 0.7;
const WERT_WB_ZEILE_LEITFRAGE: f64 = 0.4;
const WERT_WB_ZEILE_VORGEGEBEN: f64 = 0.0;

/// FSRS grades 1 to 4. "Again" says nothing was there; "hard" is a recall that took effort.
const WERT_KARTE: [f64; 4] = [0.0, 0.6, 0.9, 1.0];

/// A step that was only read, or left unsolved (which never counts against the learner):
/// touched, not proven.
const WERT_GELESEN: f64 = 0.3;
const GEWICHT_GELESEN: f64 = 0.25;

/// The tutor changes no stage (`docs/TUTOR.md`), and its verdict comes from a model that nobody
/// checks, so all it says counts half.
const GEWICHT_TUTOR: f64 = 0.5;
const WERT_TUTOR_RICHTIG: f64 = 0.9;
const WERT_TUTOR_TEILWEISE: f64 = 0.5;
const WERT_TUTOR_FALSCH: f64 = 0.1;
/// A hint, a step done for him or the opened solution before the verdict.
const FAKTOR_TUTOR_HILFE: f64 = 0.6;
/// `tutor_beleg`, one question or step (docs/plan/wissensmodell.md, section 4): the verdict as
/// above, times the hint rung 0 to 3. A step done for him is worth what was seen, whatever came.
const FAKTOR_BELEG_HINWEIS: [f64; 4] = [1.0, 0.8, 0.6, 0.4];
const WERT_BELEG_VORGERECHNET: f64 = 0.2;
/// Two or three nodes: unclear which one it hung on.
const GEWICHT_BELEG_GETEILT: f64 = 0.5;
/// A session entered at its end covers at most these hours of reported evidence before it.
const BELEG_FENSTER_STUNDEN: i64 = 12;

const WERT_PROBE_BESTANDEN: f64 = 1.0;
const WERT_PROBE_DURCHGEFALLEN: f64 = 0.2;
const WERT_STUFE_C: f64 = 0.4;
const WERT_STUFE_H: f64 = 0.7;
const WERT_STUFE_A: f64 = 0.9;
/// Placement test (`docs/format/einstufung.md`): like a judged answer of the tutor, but checked
/// against a card or task, so it counts in full.
const WERT_EINSTUFUNG_GEKONNT: f64 = 0.9;
const WERT_EINSTUFUNG_UNSICHER: f64 = 0.5;
const WERT_EINSTUFUNG_FEHLT: f64 = 0.1;

/// A wrong model or concept is a real gap, the value is halved. A slip (factor, unit, reading,
/// time) leaves the idea intact, so a bad result counts at least this much.
const FAKTOR_VERSTAENDNIS: f64 = 0.5;
const UNTERGRENZE_FLUECHTIG: f64 = 0.4;

/// So many pieces of evidence travel with a node: enough for "where does this come from".
const MAX_BELEGE: usize = 8;

/// The learner's level, in words. `Ord` means "better".
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Koennen.ts"))]
pub enum Koennen {
    #[default]
    Kaum,
    Wackelig,
    Sitzt,
}

impl Koennen {
    pub fn aus_staerke(s: f64) -> Koennen {
        if s >= SITZT_AB {
            Koennen::Sitzt
        } else if s >= WACKELIG_AB {
            Koennen::Wackelig
        } else {
            Koennen::Kaum
        }
    }
}

/// How much stands behind a strength, in words. `Ord` means "more".
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Gewissheit.ts"))]
pub enum Gewissheit {
    #[default]
    Unbekannt,
    Unsicher,
    Belegt,
}

impl Gewissheit {
    pub fn aus_vertrauen(v: f64) -> Gewissheit {
        if v >= BELEGT_AB {
            Gewissheit::Belegt
        } else if v >= UNSICHER_AB {
            Gewissheit::Unsicher
        } else {
            Gewissheit::Unbekannt
        }
    }
}

/// Where a piece of evidence comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BelegArt.ts"))]
pub enum BelegArt {
    Karte,
    Lektion,
    Aufgabe,
    Probe,
    Belastungsprobe,
    Stufe,
    Tutor,
    Einstufung,
}

/// One thing that happened, as far as it concerns one node.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Beleg.ts"))]
pub struct Beleg {
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub tag: NaiveDate,
    pub art: BelegArt,
    /// What it was: a lesson and step, a card, an exam part.
    pub titel: String,
    /// How well it went, 0 to 1.
    pub wert: f64,
    /// How directly it concerns this node.
    pub gewicht: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KnotenStand.ts"))]
pub struct KnotenStand {
    /// 0 to 1.
    pub staerke: f64,
    pub koennen: Koennen,
    /// How much evidence stands behind `staerke`, 0 to 1, fading like it. Not stored either.
    pub vertrauen: f64,
    pub gewissheit: Gewissheit,
    /// `w̄ = Z / M`, how well it went when it was checked, 0 to 1 (0 without evidence). Time does
    /// not lower it, only new evidence changes it.
    pub stand: f64,
    /// It has a day of real evidence (`g` ≥ 0.5), not only reading. For [`super::handlung`].
    #[serde(skip)]
    #[cfg_attr(feature = "ts", ts(skip))]
    pub(crate) echt: bool,
    /// Before its latest day it was `belegt` and high, now it is low: one bad day so far.
    #[serde(skip)]
    #[cfg_attr(feature = "ts", ts(skip))]
    pub(crate) gekippt: bool,
    /// The same number as of a week ago: the brain grows, and this shows it.
    pub vor_einer_woche: f64,
    /// Pieces of evidence in all, and on how many days.
    pub belege: u32,
    pub tage: u32,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zuletzt: Option<NaiveDate>,
    /// The newest evidence, newest first, at most 8.
    pub herkunft: Vec<Beleg>,
    /// The day it came into the brain, see [`verlauf::seit_knoten`].
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub seit: Option<NaiveDate>,
    pub frische: Frische,
}

/// How firmly a connection is held.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KantenStand.ts"))]
pub struct KantenStand {
    pub von: Id,
    pub nach: Id,
    pub art: KantenArt,
    /// 0 to 1.
    pub staerke: f64,
    /// Evidence that both ends were used together, on so many days.
    pub gemeinsam: u32,
    /// The day the second end came into the brain: no file says when a line was drawn.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub seit: Option<NaiveDate>,
    /// The last day it was seen, see [`verlauf::zuletzt_kante`].
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zuletzt: Option<NaiveDate>,
    pub frische: Frische,
}

/// A chain holds as far as its weakest premise: they only hold together.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KettenStand.ts"))]
pub struct KettenStand {
    pub id: String,
    pub praemissen: Vec<Id>,
    pub schluss: Id,
    pub staerke: f64,
}

/// Evidence counts for one skill dimension of a topic ("Anfang allein" or "durchgerechnet
/// allein"). Counts of evidence instead of guessed percentages; `staerke` is the FSRS recall of
/// these reviews (0.8.5).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ThemaWert.ts"))]
pub struct ThemaWert {
    /// How many times done alone (without help).
    pub allein: u32,
    /// How many times done with help, guided, or skipped.
    pub mit_hilfe: u32,
    /// Total pieces of evidence (`allein + mit_hilfe`).
    pub gesamt: u32,
    /// FSRS recall on `heute` (0 without a review), 0 to 1.
    pub staerke: f64,
    /// Most recent calendar day of evidence (not after `heute`), if any.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zuletzt: Option<NaiveDate>,
}

/// The two whiteboard values ("Anfang allein" and "durchgerechnet allein") for evidence without
/// a fixed topic ID (old 0.7 logs, free text, or `"neu"`).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ThemaWerte.ts"))]
pub struct ThemaWerte {
    pub anfang: ThemaWert,
    pub durchgerechnet: ThemaWert,
}

/// A topic, for Wiederholen, the tutor and task generation: what to look at first.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ThemaStand.ts"))]
pub struct ThemaStand {
    pub thema: Id,
    /// Mean over its statements, 0 to 1.
    pub staerke: f64,
    /// Mean confidence over its statements, 0 to 1.
    pub vertrauen: f64,
    pub knoten: u32,
    pub kaum: u32,
    pub wackelig: u32,
    pub sitzt: u32,
    /// Its statements, weakest first.
    pub schwaechste: Vec<Id>,
    /// Starting approach alone (`wb_ansatz`): counts and fading strength.
    pub anfang: ThemaWert,
    /// Worked through alone (`wb_teilaufgabe`): counts and fading strength.
    pub durchgerechnet: ThemaWert,
    /// Which explanation kinds worked for this topic (follow-up questions + thumbs). A hint, not proof.
    pub wirkt: WasWirkt,
    /// FSRS state of the topic over all its retrieval (lernstand.md, "FSRS für Themen und
    /// Aufgaben"); `None` without a review. Not serialized: no percentage goes on screen.
    #[serde(skip)]
    pub wiederholung: Option<fsrs::Stand>,
}

/// The learner's state over the whole brain. Read through [`lernstand`].
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Lernstand {
    pub knoten: BTreeMap<Id, KnotenStand>,
    pub kanten: Vec<KantenStand>,
    pub ketten: Vec<KettenStand>,
    pub themen: BTreeMap<Id, ThemaStand>,
    /// Whiteboard evidence without a fixed topic ID (old 0.7 logs, free text, or `"neu"`).
    pub ohne_thema: ThemaWerte,
    /// Which explanation kinds worked across all topics (fallback when a topic has no data yet).
    pub wirkt_gesamt: WasWirkt,
}

impl Lernstand {
    /// The state of a node. `None` if the node does not exist; a node without evidence has a
    /// state with strength 0.
    pub fn knoten(&self, id: Id) -> Option<&KnotenStand> {
        self.knoten.get(&id)
    }

    /// `None` if the topic has neither statements nor whiteboard evidence. A topic with only
    /// whiteboard evidence has `knoten: 0`; its `staerke` and `vertrauen` then say nothing.
    pub fn thema(&self, id: Id) -> Option<&ThemaStand> {
        self.themen.get(&id)
    }

    /// The connections of a node.
    pub fn kanten_von(&self, id: Id) -> impl Iterator<Item = &KantenStand> {
        self.kanten
            .iter()
            .filter(move |k| k.von == id || k.nach == id)
    }

    /// The `anzahl` weakest of `ids`, weakest first, ties by ID.
    pub fn schwaechste(&self, ids: impl IntoIterator<Item = Id>, anzahl: usize) -> Vec<Id> {
        let mut liste: Vec<(f64, Id)> = ids
            .into_iter()
            .filter_map(|id| Some((self.knoten.get(&id)?.staerke, id)))
            .collect();
        liste.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        liste.into_iter().take(anzahl).map(|(_, id)| id).collect()
    }
}

/// What a card file says about its place: file cards name a topic, no node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KarteKurz {
    pub titel: String,
    pub thema: Option<Id>,
}

/// Everything the calculation reads, so that it touches no file itself.
#[derive(Debug, Clone, Copy)]
pub struct Eingaben<'a> {
    pub reviews: &'a [Event],
    pub sitzungen: &'a [Event],
    pub fortschritt: &'a [Event],
    pub pruefungen: &'a [Pruefung],
    pub karten: &'a BTreeMap<Id, KarteKurz>,
    /// The day a proposal became a node: from then on it is in the brain, whatever its ID says.
    pub bestaetigt: &'a BTreeMap<Id, NaiveDate>,
}

/// [`Eingaben`] with their data, as the vault holds them.
pub(crate) struct Gelesen {
    pub reviews: Arc<log::LogRead>,
    pub sitzungen: Arc<log::LogRead>,
    pub fortschritt: Arc<log::LogRead>,
    pub pruefungen: Vec<Pruefung>,
    pub karten: BTreeMap<Id, KarteKurz>,
    pub bestaetigt: BTreeMap<Id, NaiveDate>,
}

impl Gelesen {
    /// The logs without what a reset of the learning state forgets.
    pub fn laden(vault: &Vault) -> Result<Gelesen> {
        Self::laden_mit(vault, Sicht::Lernstand)
    }

    pub fn laden_mit(vault: &Vault, sicht: Sicht) -> Result<Gelesen> {
        let leser = zuruecksetzen::Leser::neu(vault, sicht)?;
        let reviews = leser.lesen(vault, "reviews")?;
        let sitzungen = leser.lesen(vault, "sitzungen")?;
        let fortschritt = leser.lesen(vault, "fortschritt")?;
        let mut pruefungen = Vec::new();
        for f in objekte::list(vault, Typ::Fach)?.0 {
            // Exams are an extra signal: not every subject has one, and an unreadable folder
            // must not cost the state of everything else.
            if let Some((p, _)) = f.path.parent().and_then(|o| altpruefung::lade_fach(o).ok()) {
                pruefungen.extend(p);
            }
        }
        let karten = objekte::list(vault, Typ::Karte)?
            .0
            .iter()
            .filter_map(|o| {
                let thema = o.doc.get_str("thema").and_then(|t| t.trim().parse().ok());
                let k = KarteKurz {
                    titel: o.titel().to_string(),
                    thema,
                };
                Some((o.id()?, k))
            })
            .collect();
        let bestaetigt = eingang::knoten::bestaetigte(vault)?
            .into_iter()
            .map(|b| (b.id, b.t.date_naive()))
            .collect();
        Ok(Gelesen {
            reviews,
            sitzungen,
            fortschritt,
            pruefungen,
            karten,
            bestaetigt,
        })
    }

    pub fn eingaben(&self) -> Eingaben<'_> {
        Eingaben {
            reviews: &self.reviews.events,
            sitzungen: &self.sitzungen.events,
            fortschritt: &self.fortschritt.events,
            pruefungen: &self.pruefungen,
            karten: &self.karten,
            bestaetigt: &self.bestaetigt,
        }
    }
}

/// Reads the logs and computes the state of all nodes, connections and topics as of `jetzt`.
/// The one way in for Wiederholen, the tutor, task generation and the MCP server.
pub fn lernstand(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Lernstand> {
    Gehirn::laden(vault)?.lernstand_laden(vault, jetzt)
}

/// How a node is tied to an event, closest last. A node keeps the closest tie it has.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Bezug {
    Familie,
    Thema,
    Lektion,
    Direkt,
}

impl Bezug {
    pub(crate) fn gewicht(self) -> f64 {
        match self {
            Bezug::Familie => GEWICHT_FAMILIE,
            Bezug::Thema => GEWICHT_THEMA,
            Bezug::Lektion => GEWICHT_LEKTION,
            Bezug::Direkt => GEWICHT_DIREKT,
        }
    }
}

pub(crate) type Ziele = BTreeMap<Id, Bezug>;

fn hebe(ziele: &mut Ziele, id: Id, bezug: Bezug) {
    let b = ziele.entry(id).or_insert(bezug);
    *b = (*b).max(bezug);
}

/// One thing that happened, with all nodes it concerns.
pub(crate) struct Vorfall {
    /// Nodes used within one group count as used together: a session, an exam part.
    gruppe: String,
    pub tag: NaiveDate,
    pub art: BelegArt,
    pub titel: String,
    pub wert: f64,
    pub gewicht: f64,
    pub ziele: Ziele,
}

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

/// The calendar day in the event's own offset, like the days of FSRS and of the learning time.
fn tag(e: &Event) -> Option<NaiveDate> {
    let t = DateTime::parse_from_rfc3339(text(e, "t")?).ok()?;
    Some(t.date_naive())
}

pub(crate) fn wert_note(note: Note) -> f64 {
    match note {
        Note::Gut => WERT_GUT,
        Note::Schwer => WERT_SCHWER,
        Note::Nochmal => WERT_NOCHMAL,
    }
}

/// The grade of a task attempt as an FSRS grade.
pub(crate) fn fsrs_note(note: Note) -> u8 {
    match note {
        Note::Gut => GOOD,
        Note::Schwer => HARD,
        Note::Nochmal => AGAIN,
    }
}

fn wert_maske(maske: Option<&str>) -> f64 {
    match maske {
        Some("A") => WERT_MASKE_A,
        Some("H") => WERT_MASKE_H,
        // Sessions before `stufe` was logged: the safe reading, as for the mastery.
        _ => WERT_MASKE_C,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Fehlerklasse {
    Verstaendnis,
    Fluechtig,
}

/// Both spellings: `faktor` in lessons, `faktor_vorzeichen` in exams (FORMAT.md).
fn fehlerklasse(typ: &str) -> Option<Fehlerklasse> {
    match typ {
        "modell" | "gueltigkeit" | "konzept" => Some(Fehlerklasse::Verstaendnis),
        "faktor" | "faktor_vorzeichen" | "einheit" | "mathe" | "lesen" | "zeit" => {
            Some(Fehlerklasse::Fluechtig)
        }
        _ => None,
    }
}

fn klasse_probe(f: Fehlertyp) -> Fehlerklasse {
    match f {
        Fehlertyp::Modell | Fehlertyp::Gueltigkeit | Fehlertyp::Konzept => {
            Fehlerklasse::Verstaendnis
        }
        Fehlertyp::FaktorVorzeichen
        | Fehlertyp::Einheit
        | Fehlertyp::Mathe
        | Fehlertyp::Lesen
        | Fehlertyp::Zeit => Fehlerklasse::Fluechtig,
    }
}

/// The worst class of the errors decides.
fn mit_fehlern(wert: f64, klassen: impl IntoIterator<Item = Fehlerklasse>) -> f64 {
    let klassen: Vec<Fehlerklasse> = klassen.into_iter().collect();
    if klassen.contains(&Fehlerklasse::Verstaendnis) {
        wert * FAKTOR_VERSTAENDNIS
    } else if klassen.is_empty() {
        wert
    } else {
        wert.max(UNTERGRENZE_FLUECHTIG)
    }
}

/// Which nodes an event concerns. All the links of the vault in one place.
struct Zuordnung<'a> {
    gehirn: &'a Gehirn,
    /// Topic → its nodes (`themen` of the node).
    themen: BTreeMap<Id, Vec<Id>>,
    /// `lektion:<id>#s-<schritt>` in `quellen`: a node that names a step, also without `lehrt`.
    schritte: BTreeMap<(Id, String), Vec<Id>>,
    /// Lessons whose steps name nodes, one way or the other.
    mit_schritten: BTreeSet<Id>,
    /// `sitzung:<id>` in `quellen`: a tutor session that a node came from.
    sitzungen: BTreeMap<String, Vec<Id>>,
    /// Family (lower case, per subject) → the nodes of its parts.
    familien: BTreeMap<(Option<Id>, String), Ziele>,
}

impl<'a> Zuordnung<'a> {
    fn neu(gehirn: &'a Gehirn, pruefungen: &[Pruefung]) -> Zuordnung<'a> {
        let mut z = Zuordnung {
            gehirn,
            themen: BTreeMap::new(),
            schritte: BTreeMap::new(),
            mit_schritten: BTreeSet::new(),
            sitzungen: BTreeMap::new(),
            familien: BTreeMap::new(),
        };
        for k in gehirn.knoten.values() {
            for t in &k.themen {
                z.themen.entry(*t).or_default().push(k.id);
            }
            for q in &k.quellen {
                match q {
                    Quelle::Schritt { lektion, schritt } => {
                        z.mit_schritten.insert(*lektion);
                        z.schritte
                            .entry((*lektion, schritt.clone()))
                            .or_default()
                            .push(k.id);
                    }
                    Quelle::Sitzung(s) => z.sitzungen.entry(s.to_string()).or_default().push(k.id),
                    _ => {}
                }
            }
        }
        for l in gehirn.lektionen.values() {
            if l.lehrt.iter().any(|(_, k)| !k.is_empty()) {
                z.mit_schritten.insert(l.id);
            }
        }
        // An exam kept back stays out of this: a family would show what it asks.
        for p in pruefungen.iter().filter(|p| !p.unberuehrt) {
            for t in &p.teilaufgaben {
                let Some(f) = t.familie.as_deref() else {
                    continue;
                };
                let nach_teil = z.teil(t);
                let ziele = z.familien.entry((p.fach, f.to_lowercase())).or_default();
                for id in nach_teil.into_keys() {
                    hebe(ziele, id, Bezug::Familie);
                }
            }
        }
        z
    }

    fn thema(&self, thema: Id, ziele: &mut Ziele) {
        for k in self.themen.get(&thema).into_iter().flatten() {
            hebe(ziele, *k, Bezug::Thema);
        }
    }

    /// All nodes a lesson names; a task without any stands for its topic.
    fn lektion(&self, l: &Lektion, ziele: &mut Ziele) {
        let knoten = l.alle_knoten();
        if knoten.is_empty() {
            if let Some(t) = l.thema {
                self.thema(t, ziele);
            }
        }
        for k in knoten {
            hebe(ziele, k, Bezug::Lektion);
        }
    }

    /// A step that teaches a node is about that node. In a lesson with such links a step
    /// without one teaches nothing; a lesson without any stands as a whole.
    fn schritt(&self, l: &Lektion, schritt: &str) -> Ziele {
        let mut ziele = Ziele::new();
        for (s, ks) in &l.lehrt {
            if s == schritt {
                ks.iter().for_each(|k| hebe(&mut ziele, *k, Bezug::Direkt));
            }
        }
        let quellen = self.schritte.get(&(l.id, schritt.to_string()));
        for k in quellen.into_iter().flatten() {
            hebe(&mut ziele, *k, Bezug::Direkt);
        }
        if !self.mit_schritten.contains(&l.id) {
            self.lektion(l, &mut ziele);
        }
        ziele
    }

    /// The links of an exam part: `hauptknoten`, the lessons with its task text and its topics.
    /// Imported exams have only the last two, and their task lessons only a `thema`.
    fn teil(&self, t: &Teilaufgabe) -> Ziele {
        let mut ziele = Ziele::new();
        for l in t.lektionen.iter().filter_map(|l| l.parse::<Id>().ok()) {
            if let Some(l) = self.gehirn.lektionen.get(&l) {
                self.lektion(l, &mut ziele);
            }
        }
        for thema in t.themen.iter().filter_map(|t| t.trim().parse().ok()) {
            self.thema(thema, &mut ziele);
        }
        let haupt = t.hauptknoten.as_deref().map(str::trim);
        if let Some(id) = haupt.and_then(|h| h.parse::<Id>().ok()) {
            if self.gehirn.knoten.contains_key(&id) {
                hebe(&mut ziele, id, Bezug::Direkt);
            }
        }
        ziele
    }

    fn sitzungs_vorfaelle(&self, events: &[Event], out: &mut Vec<Vorfall>) {
        const ARTEN: [&str; 9] = [
            "start",
            "schritt",
            "versuch",
            "selbstvergleich",
            "hinweis",
            "loesung",
            "verlassen",
            "fehlertyp",
            "sprung",
        ];
        let mut sitzungen: BTreeMap<&str, Vec<Event>> = BTreeMap::new();
        for e in events {
            if let (Some(s), Some(a)) = (text(e, "sitzung"), text(e, "art")) {
                if ARTEN.contains(&a) {
                    sitzungen.entry(s).or_default().push(e.clone());
                }
            }
        }
        for (sitzung, mut ereignisse) in sitzungen {
            let start = ereignisse.iter().find(|e| text(e, "art") == Some("start"));
            if start.is_some_and(|e| text(e, "modus") == Some("bau")) {
                continue;
            }
            let maske = start.and_then(|e| text(e, "stufe")).map(str::to_string);
            // The steps before a jump were only passed on the way.
            let sprung = ereignisse
                .iter()
                .rposition(|e| text(e, "art") == Some("sprung"));
            if let Some(i) = sprung {
                let ziel = text(&ereignisse[i], "schritt").map(str::to_string);
                let mut n = 0;
                ereignisse.retain(|e| {
                    n += 1;
                    n > i || text(e, "schritt") == ziel.as_deref()
                });
            }
            let mut gesehen = BTreeSet::new();
            for e in &ereignisse {
                let (Some(lektion), Some(schritt)) = (text(e, "lektion"), text(e, "schritt"))
                else {
                    continue;
                };
                if !gesehen.insert(schritt) {
                    continue;
                }
                let l = lektion
                    .parse()
                    .ok()
                    .and_then(|i| self.gehirn.lektionen.get(&i));
                let (Some(l), Some(tag)) = (l, tag(e)) else {
                    continue;
                };
                let ziele = self.schritt(l, schritt);
                if ziele.is_empty() {
                    continue;
                }
                let (wert, gewicht) = match ablauf::note(&ereignisse, schritt) {
                    Some(note) => {
                        let maske = if l.rolle.is_some() {
                            WERT_MASKE_A
                        } else {
                            wert_maske(maske.as_deref())
                        };
                        let fehler = ereignisse
                            .iter()
                            .filter(|e| text(e, "schritt") == Some(schritt))
                            .filter(|e| text(e, "art") == Some("fehlertyp"))
                            .filter_map(|e| fehlerklasse(text(e, "typ")?));
                        (mit_fehlern(wert_note(note) * maske, fehler), 1.0)
                    }
                    None => (WERT_GELESEN, GEWICHT_GELESEN),
                };
                let titel = match l.schritte.get(schritt).filter(|_| l.rolle.is_none()) {
                    Some(s) if !s.is_empty() => format!("{}: {s}", l.titel),
                    _ => l.titel.clone(),
                };
                out.push(Vorfall {
                    gruppe: sitzung.to_string(),
                    tag,
                    art: if l.rolle.is_some() {
                        BelegArt::Aufgabe
                    } else {
                        BelegArt::Lektion
                    },
                    titel,
                    wert,
                    gewicht,
                    ziele,
                });
            }
        }
    }

    fn karten_vorfaelle(
        &self,
        events: &[Event],
        karten: &BTreeMap<Id, KarteKurz>,
        out: &mut Vec<Vorfall>,
    ) {
        for (i, e) in events.iter().enumerate() {
            if text(e, "art") != Some("review") {
                continue;
            }
            let (Some(karte), Some(tag)) = (text(e, "karte"), tag(e)) else {
                continue;
            };
            let Some(note) = e
                .get("note")
                .and_then(Value::as_u64)
                .filter(|n| (1..=4).contains(n))
            else {
                continue;
            };
            let name = |id: Id| self.gehirn.knoten.get(&id).map(|k| k.titel.as_str());
            let mut ziele = Ziele::new();
            let titel = if let Some(paar) = karte.strip_prefix("v-") {
                // A pair card asks for the difference: it is about both nodes and their line.
                let Some((a, b)) = paar.split_once('-') else {
                    continue;
                };
                let (Ok(a), Ok(b)) = (a.parse::<Id>(), b.parse::<Id>()) else {
                    continue;
                };
                let (Some(na), Some(nb)) = (name(a), name(b)) else {
                    continue;
                };
                hebe(&mut ziele, a, Bezug::Direkt);
                hebe(&mut ziele, b, Bezug::Direkt);
                format!("{na} oder {nb}")
            } else {
                let Ok(id) = karte.parse::<Id>() else {
                    continue;
                };
                if let Some(n) = name(id) {
                    hebe(&mut ziele, id, Bezug::Direkt);
                    n.to_string()
                } else if let Some(k) = karten.get(&id) {
                    if let Some(t) = k.thema {
                        self.thema(t, &mut ziele);
                    }
                    k.titel.clone()
                } else {
                    continue;
                }
            };
            if ziele.is_empty() {
                continue;
            }
            out.push(Vorfall {
                gruppe: format!("karte:{i}"),
                tag,
                art: BelegArt::Karte,
                titel,
                wert: WERT_KARTE[note as usize - 1],
                gewicht: 1.0,
                ziele,
            });
        }
    }

    fn proben_vorfaelle(&self, events: &[Event], pruefungen: &[Pruefung], out: &mut Vec<Vorfall>) {
        for (probe, pruefung, t) in probepruefung::probe_ids(events) {
            let Some(p) = pruefungen.iter().find(|p| p.id == pruefung) else {
                continue;
            };
            // Not handed in yet: nothing is known. A correction always comes after the hand-in.
            let Ok(a) = probepruefung::auswerten(events, probe, p) else {
                continue;
            };
            let ziele_von = |teil: &Teilaufgabe| {
                let mut ziele = self.teil(teil);
                let familie = teil.familie.as_deref().map(str::to_lowercase);
                let verwandt = familie.and_then(|f| self.familien.get(&(p.fach, f)));
                for (id, b) in verwandt.into_iter().flatten() {
                    hebe(&mut ziele, *id, *b);
                }
                ziele
            };
            for e in &a.teilaufgaben {
                let Some(erreicht) = e.erreicht.filter(|_| e.max > 0.0) else {
                    continue;
                };
                let Some(teil) = p.teilaufgaben.iter().find(|t| t.nr == e.nr) else {
                    continue;
                };
                let ziele = ziele_von(teil);
                if ziele.is_empty() {
                    continue;
                }
                out.push(Vorfall {
                    gruppe: format!("probe:{probe}:{}", e.nr),
                    tag: t.date_naive(),
                    art: BelegArt::Probe,
                    titel: format!("{}, Teilaufgabe {}", p.titel, e.nr),
                    wert: mit_fehlern(erreicht / e.max, e.fehler.map(klasse_probe)),
                    gewicht: 1.0,
                    ziele,
                });
            }
            // A follow-up (PP4) on a part is a new attempt at its family, on its own day.
            for n in events.iter().filter(|n| {
                text(n, "art") == Some(nachuebung::ART)
                    && text(n, "probe").is_some_and(|x| x == probe.to_string())
            }) {
                let (Some(nr), Some(w)) =
                    (text(n, "nr"), text(n, "urteil").and_then(nachuebung::wert))
                else {
                    continue;
                };
                let tag = text(n, "t")
                    .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
                    .map(|t| t.date_naive());
                let teil = p.teilaufgaben.iter().find(|t| t.nr == nr);
                let (Some(teil), Some(tag)) = (teil, tag) else {
                    continue;
                };
                let ziele = ziele_von(teil);
                if ziele.is_empty() {
                    continue;
                }
                out.push(Vorfall {
                    gruppe: format!("probe:{probe}:{nr}:nach:{}", text(n, "t").unwrap_or("")),
                    tag,
                    art: BelegArt::Probe,
                    titel: format!("{}, Nachübung zu Teilaufgabe {nr}", p.titel),
                    wert: w,
                    gewicht: 1.0,
                    ziele,
                });
            }
        }
    }

    fn tutor_vorfaelle(&self, events: &[Event], out: &mut Vec<Vorfall>) {
        #[derive(Default)]
        struct Aufgabe {
            ziele: Ziele,
            hilfe: bool,
            ergebnis: Option<(f64, NaiveDate)>,
        }
        let mut sitzungen: BTreeMap<&str, Vec<&Event>> = BTreeMap::new();
        for e in events {
            if let (Some(s), Some(a)) = (text(e, "sitzung"), text(e, "art")) {
                if a.starts_with("tutor_") {
                    sitzungen.entry(s).or_default().push(e);
                }
            }
        }
        let id_von = |v: &Value| v.as_str().and_then(|k| k.parse::<Id>().ok());
        // One question or step (`tutor_beleg`) counts on its own day, with or without a session
        // around it. A summary point of `tutor_extern` for a node reported within the hours
        // before the entry then adds nothing: the evidence was already there, finer.
        let mut gemeldet: Vec<(Id, DateTime<FixedOffset>)> = Vec::new();
        // A withdrawn piece of evidence counts nowhere, wherever its withdrawal sits in the log.
        let zurueck = tutor_beleg_zurueck(events);
        for e in events.iter().filter(|e| {
            text(e, "art") == Some("tutor_beleg")
                && !text(e, "id").is_some_and(|id| zurueck.contains(id))
        }) {
            let Some((_, wert)) = tutor_beleg_wert(e) else {
                continue;
            };
            let genannt = e.get("knoten").and_then(Value::as_array);
            let zeit = text(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok());
            let (Some(zeit), Some(genannt)) = (zeit, genannt) else {
                continue;
            };
            let tag = zeit.date_naive();
            let mut ziele = Ziele::new();
            for k in genannt.iter().filter_map(id_von) {
                hebe(&mut ziele, k, Bezug::Direkt);
                gemeldet.push((k, zeit));
            }
            if ziele.is_empty() {
                continue;
            }
            let titel = match text(e, "form") {
                Some("frage") => "Tutor: Frage",
                Some("schritt") => "Tutor: Lösungsschritt",
                Some("erklaeren") => "Tutor: selbst erklärt",
                _ => "Tutor",
            };
            out.push(Vorfall {
                gruppe: text(e, "sitzung").unwrap_or_default().to_string(),
                tag,
                art: BelegArt::Tutor,
                titel: titel.to_string(),
                wert,
                gewicht: GEWICHT_TUTOR
                    * if genannt.len() > 1 {
                        GEWICHT_BELEG_GETEILT
                    } else {
                        1.0
                    },
                ziele,
            });
        }
        for (sitzung, ereignisse) in sitzungen {
            let Some(start) = ereignisse
                .iter()
                .find(|e| text(e, "art") == Some("tutor_start"))
            else {
                continue;
            };
            let Some(start_tag) = tag(start) else {
                continue;
            };
            let titel = text(start, "thema").unwrap_or_default().to_string();
            // A session only says something about nodes it names: its topic is free text.
            let mut benannt = Ziele::new();
            for k in self.sitzungen.get(sitzung).into_iter().flatten() {
                hebe(&mut benannt, *k, Bezug::Direkt);
            }
            for l in start
                .get("lektionen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let l = l.as_str().and_then(|l| l.parse::<Id>().ok());
                if let Some(l) = l.and_then(|l| self.gehirn.lektionen.get(&l)) {
                    self.lektion(l, &mut benannt);
                }
            }
            // A session held outside the app names its nodes itself (`modus: "extern"`).
            for k in start
                .get("knoten")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(id_von)
            {
                hebe(&mut benannt, k, Bezug::Direkt);
            }
            for e in ereignisse
                .iter()
                .filter(|e| text(e, "art") == Some("tutor_extern"))
            {
                let eintrag = text(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok());
                let schon_gemeldet = |k: Id| {
                    eintrag.is_some_and(|t| {
                        gemeldet.iter().any(|(g, z)| {
                            *g == k && *z <= t && t - *z <= Duration::hours(BELEG_FENSTER_STUNDEN)
                        })
                    })
                };
                for (liste, wert) in [("sass", WERT_TUTOR_RICHTIG), ("nicht", WERT_TUTOR_FALSCH)] {
                    let punkte = e.get(liste).and_then(Value::as_array).into_iter().flatten();
                    for p in punkte {
                        let Some(k) = p.get("knoten").and_then(id_von) else {
                            continue;
                        };
                        // Like a rating after a hint in the guided tutor.
                        let hilfe = p.get("hilfe").and_then(Value::as_bool) == Some(true);
                        let wert = if hilfe {
                            wert * FAKTOR_TUTOR_HILFE
                        } else {
                            wert
                        };
                        hebe(&mut benannt, k, Bezug::Direkt);
                        if schon_gemeldet(k) {
                            continue;
                        }
                        let mut ziele = Ziele::new();
                        hebe(&mut ziele, k, Bezug::Direkt);
                        out.push(Vorfall {
                            gruppe: sitzung.to_string(),
                            tag: start_tag,
                            art: BelegArt::Tutor,
                            titel: titel.clone(),
                            wert,
                            gewicht: GEWICHT_TUTOR,
                            ziele,
                        });
                    }
                }
            }
            let mut aufgaben: BTreeMap<&str, Aufgabe> = BTreeMap::new();
            for e in &ereignisse {
                let Some(aufgabe) = text(e, "aufgabe") else {
                    continue;
                };
                let a = aufgaben.entry(aufgabe).or_default();
                match text(e, "art") {
                    Some("tutor_aufgabe") => {
                        let l = text(e, "lektion").and_then(|l| l.parse::<Id>().ok());
                        let Some(l) = l.and_then(|l| self.gehirn.lektionen.get(&l)) else {
                            continue;
                        };
                        match text(e, "schritt") {
                            Some(s) => a.ziele = self.schritt(l, s),
                            None => self.lektion(l, &mut a.ziele),
                        }
                    }
                    Some("tutor_hinweis" | "tutor_vorgerechnet" | "tutor_loesung")
                        if a.ergebnis.is_none() =>
                    {
                        a.hilfe = true;
                    }
                    Some("tutor_bewertung") => {
                        let wert = match text(e, "ergebnis") {
                            Some("richtig") => WERT_TUTOR_RICHTIG,
                            Some("teilweise") => WERT_TUTOR_TEILWEISE,
                            Some("falsch") => WERT_TUTOR_FALSCH,
                            _ => continue,
                        };
                        a.ergebnis = tag(e).map(|t| (wert, t));
                    }
                    _ => {}
                }
            }
            for a in aufgaben.into_values() {
                let Some((wert, tag)) = a.ergebnis else {
                    continue;
                };
                let ziele = if a.ziele.is_empty() {
                    benannt.clone()
                } else {
                    a.ziele
                };
                if ziele.is_empty() {
                    continue;
                }
                out.push(Vorfall {
                    gruppe: sitzung.to_string(),
                    tag,
                    art: BelegArt::Tutor,
                    titel: titel.clone(),
                    wert: if a.hilfe {
                        wert * FAKTOR_TUTOR_HILFE
                    } else {
                        wert
                    },
                    gewicht: GEWICHT_TUTOR,
                    ziele,
                });
            }
            if !benannt.is_empty() {
                out.push(Vorfall {
                    gruppe: sitzung.to_string(),
                    tag: start_tag,
                    art: BelegArt::Tutor,
                    titel,
                    wert: WERT_GELESEN,
                    gewicht: GEWICHT_GELESEN * GEWICHT_TUTOR,
                    ziele: benannt,
                });
            }
        }
    }

    /// A part of an exercise sheet counts like a task: alone it is good evidence, with help at
    /// most what "schwer" says, because the help did part of the work.
    fn blatt_vorfaelle(&self, events: &[Event], pruefungen: &[Pruefung], out: &mut Vec<Vorfall>) {
        for a in blatt::antworten(events) {
            let wert = match a.stand {
                TeilStand::Allein => wert_note(Note::Gut),
                TeilStand::Hilfe => wert_note(Note::Schwer),
                TeilStand::Offen => continue,
            };
            let Some(p) = pruefungen.iter().find(|p| p.id == a.blatt) else {
                continue;
            };
            let Some(teil) = p.teilaufgaben.iter().find(|t| t.nr == a.nr) else {
                continue;
            };
            let ziele = self.teil(teil);
            if ziele.is_empty() {
                continue;
            }
            out.push(Vorfall {
                gruppe: format!("blatt:{}:{}", a.blatt, a.nr),
                tag: a.tag,
                art: BelegArt::Aufgabe,
                titel: format!("{}, Teilaufgabe {}", p.titel, a.nr),
                wert,
                gewicht: 1.0,
                ziele,
            });
        }
    }

    /// Everything that happened, from all the logs.
    fn vorfaelle(&self, e: &Eingaben) -> Vec<Vorfall> {
        let mut vorfaelle = Vec::new();
        self.sitzungs_vorfaelle(e.sitzungen, &mut vorfaelle);
        self.karten_vorfaelle(e.reviews, e.karten, &mut vorfaelle);
        self.proben_vorfaelle(e.sitzungen, e.pruefungen, &mut vorfaelle);
        self.blatt_vorfaelle(e.sitzungen, e.pruefungen, &mut vorfaelle);
        self.tutor_vorfaelle(e.sitzungen, &mut vorfaelle);
        self.wb_vorfaelle(e.sitzungen, &mut vorfaelle);
        self.fortschritt_vorfaelle(e.fortschritt, &mut vorfaelle);
        vorfaelle
    }

    /// Retrieval evidence from whiteboard logs (`wb_*`): `wb_ansatz`, `wb_teilaufgabe`,
    /// `wb_frage_beantwortet`, `wb_frage_uebergangen` (with `weiss_nicht`), `wb_frage_bewertet`.
    /// Explanations (`wb_block`) are deliberately ignored: being explained to is not evidence.
    fn wb_vorfaelle(&self, events: &[Event], out: &mut Vec<Vorfall>) {
        let ctx = WbKontext::aus(events);
        let ziele_fuer = |thema: Option<Id>| -> Ziele {
            let mut z = Ziele::new();
            if let Some(id) = thema {
                self.thema(id, &mut z);
            }
            z
        };
        let mut frage_plan: BTreeMap<&str, &str> = BTreeMap::new();
        let mut mc_antworten: BTreeMap<&str, Vec<(DateTime<FixedOffset>, bool)>> = BTreeMap::new();
        for e in events {
            match text(e, "art") {
                Some("wb_frage" | "wb_frage_offen") => {
                    if let (Some(f), Some(p)) = (text(e, "frage"), text(e, "plan")) {
                        frage_plan.insert(f, p);
                    }
                }
                Some("wb_frage_beantwortet") => {
                    if let (Some(f), Some(ts), Some(r)) = (
                        text(e, "frage"),
                        zeit_von(e),
                        e.get("richtig").and_then(Value::as_bool),
                    ) {
                        mc_antworten.entry(f).or_default().push((ts, r));
                    }
                }
                _ => {}
            }
        }
        // `eigen`: the topic the line names itself (the evening round, KW14, `wb_frage_bewertet`
        // with `thema`), which wins over the topic of the plan the question belongs to.
        let frage_vorfall =
            |frage: &str, tag: NaiveDate, wert: f64, gewicht: f64, eigen: Option<Id>| {
                let thema = eigen.or_else(|| {
                    frage_plan
                        .get(frage)
                        .and_then(|p| ctx.plaene.get(p))
                        .and_then(|p| p.thema)
                });
                let ziele = ziele_fuer(thema);
                (!ziele.is_empty()).then(|| Vorfall {
                    gruppe: format!("wb:frage:{frage}"),
                    tag,
                    art: BelegArt::Tutor,
                    titel: "Whiteboard: Frage".to_string(),
                    wert,
                    gewicht,
                    ziele,
                })
            };
        struct BlattGruppe {
            summe: f64,
            anzahl: usize,
            titel: String,
            ziele: Ziele,
        }
        let mut blatt_gruppen: BTreeMap<(NaiveDate, String, String), BlattGruppe> = BTreeMap::new();
        for (i, e) in events.iter().enumerate() {
            match text(e, "art") {
                Some("wb_ansatz") => {
                    let (Some(tag), Some(urteil)) = (tag(e), text(e, "urteil")) else {
                        continue;
                    };
                    let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                    let Some((_, wert)) = wb_ansatz_wert(urteil, hilfe) else {
                        continue;
                    };
                    let ziele = ziele_fuer(ctx.thema(e));
                    if ziele.is_empty() {
                        continue;
                    }
                    out.push(Vorfall {
                        gruppe: wb_gruppe(e, "ansatz", i),
                        tag,
                        art: BelegArt::Aufgabe,
                        titel: format!("{}: Ansatz", ctx.titel(e)),
                        wert,
                        gewicht: 1.0,
                        ziele,
                    });
                }
                Some("wb_teilaufgabe") => {
                    let Some(ts) = zeit_von(e) else {
                        continue;
                    };
                    let Some((_, wert)) = ctx.teilaufgabe_wert(e, ts) else {
                        continue;
                    };
                    let ziele = ziele_fuer(ctx.thema(e));
                    if ziele.is_empty() {
                        continue;
                    }
                    out.push(Vorfall {
                        gruppe: wb_gruppe(e, "teil", i),
                        tag: ts.date_naive(),
                        art: BelegArt::Aufgabe,
                        titel: ctx.titel(e).to_string(),
                        wert,
                        gewicht: 1.0,
                        ziele,
                    });
                }
                Some("wb_blatt_geaendert") if text(e, "tat") == Some("angehaengt") => {
                    let (Some(tag), Some(herkunft)) = (tag(e), text(e, "herkunft")) else {
                        continue;
                    };
                    let Some(wert) = wb_zeilen_herkunft_wert(herkunft) else {
                        continue;
                    };
                    let ziele = ziele_fuer(ctx.thema(e));
                    if ziele.is_empty() {
                        continue;
                    }
                    let quelle = text(e, "plan")
                        .or_else(|| text(e, "loesungsblatt"))
                        .or_else(|| text(e, "brett"))
                        .unwrap_or("")
                        .to_string();
                    let abschnitt = e
                        .get("abschnitt")
                        .and_then(|v| {
                            v.as_str()
                                .map(str::to_string)
                                .or_else(|| v.as_u64().map(|n| n.to_string()))
                        })
                        .unwrap_or_default();
                    let eintrag = blatt_gruppen
                        .entry((tag, quelle, abschnitt))
                        .or_insert_with(|| BlattGruppe {
                            summe: 0.0,
                            anzahl: 0,
                            titel: ctx.titel(e).to_string(),
                            ziele,
                        });
                    eintrag.summe += wert;
                    eintrag.anzahl += 1;
                }
                Some("wb_frage_bewertet") => {
                    let (Some(tag), Some(frage)) = (tag(e), text(e, "frage")) else {
                        continue;
                    };
                    let wert = match text(e, "urteil") {
                        Some("allein") => WERT_TUTOR_RICHTIG,
                        Some("nachfrage") => WERT_TUTOR_TEILWEISE,
                        Some("korrigiert") => WERT_BELEG_VORGERECHNET,
                        _ => continue,
                    };
                    let eigen = text(e, "thema").and_then(|t| t.parse::<Id>().ok());
                    out.extend(frage_vorfall(frage, tag, wert, GEWICHT_TUTOR, eigen));
                }
                Some("wb_frage_uebergangen")
                    if e.get("weiss_nicht").and_then(Value::as_bool) == Some(true) =>
                {
                    let (Some(tag), Some(frage)) = (tag(e), text(e, "frage")) else {
                        continue;
                    };
                    if mc_antworten.contains_key(frage) {
                        continue;
                    }
                    out.extend(frage_vorfall(frage, tag, WERT_TUTOR_FALSCH, 1.0, None));
                }
                // CX2: Messen / Vorwissen-Check (`vb_messung`) feeds back into node mastery.
                Some("vb_messung") => {
                    let Some(tag) = tag(e) else {
                        continue;
                    };
                    let Some((wert, was, _)) = vb_messung_wert(e) else {
                        continue;
                    };
                    let mut ziele = Ziele::new();
                    if let Some(ids) = e.get("knoten").and_then(Value::as_array) {
                        for id in ids
                            .iter()
                            .filter_map(Value::as_str)
                            .filter_map(|s| s.parse::<Id>().ok())
                        {
                            if self.gehirn.knoten.contains_key(&id) {
                                hebe(&mut ziele, id, Bezug::Direkt);
                            }
                        }
                    }
                    if ziele.is_empty() {
                        ziele = ziele_fuer(text(e, "thema").and_then(|t| t.parse::<Id>().ok()));
                    }
                    if ziele.is_empty() {
                        continue;
                    }
                    let gruppe = match (text(e, "vorbereitung"), text(e, "frage")) {
                        (Some(v), Some(f)) => format!("vb:messung:{v}:{f}"),
                        _ => format!("vb:messung:{i}"),
                    };
                    out.push(Vorfall {
                        gruppe,
                        tag,
                        art: BelegArt::Einstufung,
                        titel: format!("Vorwissen-Check: {was}"),
                        wert,
                        gewicht: 1.0,
                        ziele,
                    });
                }
                _ => {}
            }
        }
        for ((tag, quelle, abschnitt), g) in blatt_gruppen {
            out.push(Vorfall {
                gruppe: format!("wb:{quelle}:blatt:{abschnitt}"),
                tag,
                art: BelegArt::Aufgabe,
                titel: format!("{}: Lösungszeilen", g.titel),
                wert: g.summe / g.anzahl as f64,
                gewicht: 1.0,
                ziele: g.ziele,
            });
        }
        for (frage, mut antworten) in mc_antworten {
            antworten.sort_by_key(|(ts, _)| *ts);
            let Some(&(erste_ts, erste_richtig)) = antworten.first() else {
                continue;
            };
            let (wert, tag) = if erste_richtig {
                (WERT_GUT, erste_ts.date_naive())
            } else if let Some((ts, _)) = antworten.iter().find(|(_, r)| *r) {
                (WERT_SCHWER, ts.date_naive())
            } else {
                (WERT_NOCHMAL, antworten.last().unwrap().0.date_naive())
            };
            out.extend(frage_vorfall(frage, tag, wert, 1.0, None));
        }
    }

    /// Stages and stress tests name a lesson or a node, a placement only a node.
    fn fortschritt_vorfaelle(&self, events: &[Event], out: &mut Vec<Vorfall>) {
        // Only the latest placement of a node counts (events come sorted by time): repeating
        // the self-assessment must not add up to "sitzt". A line without a valid time counts
        // nowhere, so it must not push out the valid one either.
        let juengste: BTreeMap<&str, usize> = events
            .iter()
            .enumerate()
            .filter(|(_, e)| text(e, "art") == Some("einstufung") && tag(e).is_some())
            .filter_map(|(i, e)| Some((text(e, "objekt")?, i)))
            .collect();
        for (i, e) in events.iter().enumerate() {
            let (Some(objekt), Some(tag)) = (text(e, "objekt"), tag(e)) else {
                continue;
            };
            let Ok(id) = objekt.parse::<Id>() else {
                continue;
            };
            let (art, wert, was) = match text(e, "art") {
                Some("stufe") => {
                    let Some(s) = text(e, "stufe").and_then(|s| s.parse::<Stufe>().ok()) else {
                        continue;
                    };
                    let wert = match s {
                        Stufe::C => WERT_STUFE_C,
                        Stufe::H => WERT_STUFE_H,
                        Stufe::AVorlaeufig | Stufe::A => WERT_STUFE_A,
                    };
                    (BelegArt::Stufe, wert, format!("Stufe {}", s.as_str()))
                }
                Some("belastungsprobe") => match e.get("bestanden").and_then(Value::as_bool) {
                    Some(true) => (
                        BelegArt::Belastungsprobe,
                        WERT_PROBE_BESTANDEN,
                        "Belastungsprobe bestanden".to_string(),
                    ),
                    Some(false) => (
                        BelegArt::Belastungsprobe,
                        WERT_PROBE_DURCHGEFALLEN,
                        "Belastungsprobe nicht bestanden".to_string(),
                    ),
                    None => continue,
                },
                Some("einstufung")
                    if self.gehirn.knoten.contains_key(&id) && juengste.get(objekt) == Some(&i) =>
                {
                    let (wert, was) = match text(e, "ergebnis") {
                        Some("gekonnt") => (WERT_EINSTUFUNG_GEKONNT, "gekonnt"),
                        Some("unsicher") => (WERT_EINSTUFUNG_UNSICHER, "unsicher"),
                        Some("fehlt") => (WERT_EINSTUFUNG_FEHLT, "fehlt"),
                        _ => continue,
                    };
                    (BelegArt::Einstufung, wert, format!("Einstufung {was}"))
                }
                _ => continue,
            };
            let mut ziele = Ziele::new();
            let titel = if let Some(l) = self.gehirn.lektionen.get(&id) {
                self.lektion(l, &mut ziele);
                format!("{}: {was}", l.titel)
            } else if let Some(k) = self.gehirn.knoten.get(&id) {
                hebe(&mut ziele, id, Bezug::Direkt);
                format!("{}: {was}", k.titel)
            } else {
                continue;
            };
            if ziele.is_empty() {
                continue;
            }
            out.push(Vorfall {
                gruppe: format!("fortschritt:{i}"),
                tag,
                art,
                titel,
                wert,
                gewicht: 1.0,
                ziele,
            });
        }
    }
}

/// Evidence of one day: all of it counts in the value, the weight is that of the closest piece.
/// Ten answers in one evening are one day of practice.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Tag {
    summe_gw: f64,
    summe_g: f64,
    pub gewicht: f64,
}

impl Tag {
    pub(crate) fn dazu(&mut self, g: f64, w: f64) {
        self.summe_gw += g * w;
        self.summe_g += g;
        self.gewicht = self.gewicht.max(g);
    }

    pub(crate) fn wert(&self) -> f64 {
        if self.summe_g > 0.0 {
            self.summe_gw / self.summe_g
        } else {
            0.0
        }
    }
}

/// Maps a day's mean value `w` to an FSRS grade, using the same thresholds as `handlung` and
/// `steuerung`: `< 0.55` is weak (`AGAIN`), `0.55..0.70` is medium (`HARD`), `>= 0.70` is high
/// (`GOOD`).
fn tag_note(wert: f64) -> u8 {
    if wert >= super::handlung::STAND_HOCH_AB {
        fsrs::GOOD
    } else if wert >= super::handlung::STAND_TIEF_UNTER {
        fsrs::HARD
    } else {
        fsrs::AGAIN
    }
}

/// Replays an FSRS-6 state over the node's days up to `heute` using `note_fuer` for each day's
/// grade. Real evidence (`gewicht >= ECHTER_BELEG_AB`) drives the replay when present, so merely
/// reading a step cannot reset a proven node's stability; indirect-only nodes replay all days.
fn fsrs_stand_mit(
    tage: &BTreeMap<NaiveDate, Tag>,
    heute: NaiveDate,
    note_fuer: impl Fn(&Tag) -> u8,
) -> Option<fsrs::Stand> {
    let hat_echt = tage
        .range(..=heute)
        .any(|(_, d)| d.gewicht >= super::handlung::ECHTER_BELEG_AB);
    let mut stand: Option<fsrs::Stand> = None;
    for (&t, d) in tage.range(..=heute) {
        if hat_echt && d.gewicht < super::handlung::ECHTER_BELEG_AB {
            continue;
        }
        let note = note_fuer(d);
        stand = Some(match stand {
            Some(s) => s.weiter(t, note),
            None => fsrs::Stand::neu(t, note),
        });
    }
    stand
}

/// Replays the FSRS-6 memory state of a node (or topic evidence) up to `heute`.
pub(crate) fn fsrs_stand(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> Option<fsrs::Stand> {
    fsrs_stand_mit(tage, heute, |d| tag_note(d.wert()))
}

fn vorsicht_anteil(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> f64 {
    let menge_roh: f64 = tage.range(..=heute).map(|(_, d)| d.gewicht).sum();
    menge_roh / (VORSICHT + menge_roh)
}

/// `(Σ a·g·w, Σ a·g)` as of the day `heute`, later days not yet counted.
/// Each day's weight fades with `fsrs::abrufbarkeit(age, S)` using the replayed FSRS-6 stability
/// `S`; strength and the steering (`crate::steuerung`) read from this FSRS state.
pub(crate) fn evidenz(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> (f64, f64) {
    let Some(stand) = fsrs_stand(tage, heute) else {
        return (0.0, 0.0);
    };
    let s = stand.gedaechtnis.stabilitaet;
    let (mut zaehler, mut menge) = (0.0, 0.0);
    for (t, d) in tage.range(..=heute) {
        let alter = (heute - *t).num_days();
        let a = fsrs::abrufbarkeit(alter, s) * d.gewicht;
        zaehler += a * d.wert();
        menge += a;
    }
    (zaehler, menge)
}

/// Strength `S = (M₀ / (1 + M₀)) · R · w̄` as of the day `heute`, with `R` from the node's real
/// FSRS-6 memory state. Later days do not count yet.
pub(crate) fn staerke(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> f64 {
    let Some(stand) = fsrs_stand(tage, heute) else {
        return 0.0;
    };
    let (w, _) = mittel(tage, heute);
    vorsicht_anteil(tage, heute) * stand.abrufbarkeit(heute) * w
}

/// `(w̄, M)`: the mean value `Z / M` (0 without evidence) and how much stands behind it. The
/// "Stand" of a node and the "Wert" of the steering (`crate::steuerung`) are this one number.
pub(crate) fn mittel(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> (f64, f64) {
    let (wert, menge) = evidenz(tage, heute);
    if menge > 0.0 {
        (wert / menge, menge)
    } else {
        (0.0, 0.0)
    }
}

/// One bad day so far: before the latest day the node was `belegt` and high, now it is low.
fn gekippt(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> bool {
    let Some(letzter) = tage.range(..=heute).next_back().map(|(t, _)| *t) else {
        return false;
    };
    let mut vorher = tage.clone();
    vorher.remove(&letzter);
    vertrauen(&vorher, heute) >= BELEGT_AB
        && mittel(&vorher, heute).0 >= super::handlung::STAND_HOCH_AB
        && mittel(tage, heute).0 < super::handlung::STAND_TIEF_UNTER
}

/// `V = (M₀ / (1 + M₀)) · R_geprueft` with `M₀ = Σ g` (caution against few days) and `R_geprueft`
/// replayed with `GOOD` per checked day. Wrong answers must not collapse confidence in the
/// judgement "bad": a low `S` with a high `V` stays "bad" (`belegt`), not "unknown".
pub(crate) fn vertrauen(tage: &BTreeMap<NaiveDate, Tag>, heute: NaiveDate) -> f64 {
    let Some(stand) = fsrs_stand_mit(tage, heute, |_| fsrs::GOOD) else {
        return 0.0;
    };
    vorsicht_anteil(tage, heute) * stand.abrufbarkeit(heute)
}

/// Numbers end up in JSON and in tests: three places are plenty and keep the output stable.
pub(crate) fn rund(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

impl Gehirn {
    /// Reads the logs of the vault and computes [`Gehirn::lernstand_aus`].
    pub fn lernstand_laden(
        &self,
        vault: &Vault,
        jetzt: DateTime<FixedOffset>,
    ) -> Result<Lernstand> {
        Ok(self.lernstand_aus(&Gelesen::laden(vault)?.eingaben(), jetzt))
    }

    /// Everything that happened, for the steering of practice (`crate::steuerung`). It reads
    /// the same events as the state, so the two can never tell different stories.
    pub(crate) fn vorfaelle(&self, e: &Eingaben) -> Vec<Vorfall> {
        Zuordnung::neu(self, e.pruefungen).vorfaelle(e)
    }

    /// The state of everything as of `jetzt`. Pure: the same input gives the same result,
    /// whatever the order of the devices in the logs.
    pub fn lernstand_aus(&self, e: &Eingaben, jetzt: DateTime<FixedOffset>) -> Lernstand {
        let z = Zuordnung::neu(self, e.pruefungen);
        let vorfaelle = z.vorfaelle(e);

        let heute = jetzt.date_naive();
        let vorwoche = heute.checked_sub_days(Days::new(7)).unwrap_or(heute);
        let knoten_tage = knoten_tage(&vorfaelle);
        let mut belege: BTreeMap<Id, Vec<Beleg>> = BTreeMap::new();
        for v in &vorfaelle {
            for (id, bezug) in &v.ziele {
                let g = v.gewicht * bezug.gewicht();
                belege.entry(*id).or_default().push(Beleg {
                    tag: v.tag,
                    art: v.art,
                    titel: v.titel.clone(),
                    wert: rund(v.wert),
                    gewicht: rund(g),
                });
            }
        }

        let mut knoten: BTreeMap<Id, KnotenStand> = BTreeMap::new();
        for id in self.knoten.keys() {
            let leer = BTreeMap::new();
            let tage = knoten_tage.get(id).unwrap_or(&leer);
            let s = staerke(tage, heute);
            let v = vertrauen(tage, heute);
            let echt = tage
                .range(..=heute)
                .any(|(_, d)| d.gewicht >= super::handlung::ECHTER_BELEG_AB);
            let mut herkunft = belege.remove(id).unwrap_or_default();
            let anzahl = herkunft.len();
            herkunft.sort_by(|a, b| {
                (b.tag, a.titel.as_str())
                    .cmp(&(a.tag, b.titel.as_str()))
                    .then(b.gewicht.total_cmp(&a.gewicht))
            });
            herkunft.truncate(MAX_BELEGE);
            let seit = verlauf::seit_knoten(*id, tage, e.bestaetigt, jetzt);
            let zuletzt = tage.range(..=heute).next_back().map(|(t, _)| *t);
            knoten.insert(
                *id,
                KnotenStand {
                    staerke: rund(s),
                    koennen: Koennen::aus_staerke(s),
                    vertrauen: rund(v),
                    gewissheit: Gewissheit::aus_vertrauen(v),
                    stand: rund(mittel(tage, heute).0),
                    echt,
                    gekippt: gekippt(tage, heute),
                    vor_einer_woche: rund(staerke(tage, vorwoche)),
                    belege: u32::try_from(anzahl).unwrap_or(u32::MAX),
                    tage: u32::try_from(tage.len()).unwrap_or(u32::MAX),
                    zuletzt,
                    herkunft,
                    seit,
                    frische: verlauf::frische(seit, zuletzt, heute),
                },
            );
        }

        let wissen = self.wissen();
        let kanten = kanten_stand(&wissen.kanten, &vorfaelle, &knoten, heute);
        let stark: BTreeMap<(Id, Id), f64> = kanten
            .iter()
            .filter(|k| k.art == KantenArt::Folgt)
            .map(|k| ((k.von, k.nach), k.staerke))
            .collect();
        let ketten = wissen
            .ketten
            .iter()
            .map(|k| KettenStand {
                id: k.id.clone(),
                praemissen: k.praemissen.clone(),
                schluss: k.schluss,
                staerke: k
                    .praemissen
                    .iter()
                    .filter_map(|p| stark.get(&(*p, k.schluss)))
                    .copied()
                    .fold(1.0, f64::min),
            })
            .collect();

        let wiederholungen = self.wiederholungen(e.sitzungen);
        let mut thema_noten: BTreeMap<Id, BTreeMap<NaiveDate, u8>> = BTreeMap::new();
        for w in &wiederholungen {
            if let Some(t) = w.thema {
                fsrs::tag_dazu(thema_noten.entry(t).or_default(), w.tag, w.note);
            }
        }
        let mut wb_werte = wb_thema_werte(e.sitzungen, &wiederholungen, heute);
        let ohne_thema = wb_werte.remove(&None).unwrap_or_default();
        let (mut wirkt_themen, wirkt_gesamt) = wirkt::berechne(e.sitzungen);

        let mut stand = Lernstand {
            knoten,
            kanten,
            ketten,
            themen: BTreeMap::new(),
            ohne_thema,
            wirkt_gesamt,
        };
        let mut alle_themen: BTreeSet<Id> = z.themen.keys().copied().collect();
        alle_themen.extend(wb_werte.keys().flatten().copied());
        alle_themen.extend(wirkt_themen.keys().copied());
        alle_themen.extend(thema_noten.keys().copied());
        for thema in alle_themen {
            let ids: Vec<Id> = z
                .themen
                .get(&thema)
                .into_iter()
                .flatten()
                .filter(|k| self.knoten[k].ist_wissen())
                .copied()
                .collect();
            let werte = wb_werte.remove(&Some(thema));
            let wirkt = wirkt_themen.remove(&thema);
            let wiederholung = thema_noten
                .get(&thema)
                .and_then(|t| fsrs::stand_aus_tagen(t, heute));
            if ids.is_empty() && werte.is_none() && wirkt.is_none() && wiederholung.is_none() {
                continue;
            }
            let werte = werte.unwrap_or_default();
            let wirkt = wirkt.unwrap_or_default();
            let mittel = |f: fn(&KnotenStand) -> f64| {
                if ids.is_empty() {
                    0.0
                } else {
                    rund(ids.iter().map(|k| f(&stand.knoten[k])).sum::<f64>() / ids.len() as f64)
                }
            };
            let zahl = |w: Koennen| {
                let n = ids.iter().filter(|k| stand.knoten[k].koennen == w).count();
                u32::try_from(n).unwrap_or(u32::MAX)
            };
            let t = ThemaStand {
                thema,
                staerke: mittel(|k| k.staerke),
                vertrauen: mittel(|k| k.vertrauen),
                knoten: u32::try_from(ids.len()).unwrap_or(u32::MAX),
                kaum: zahl(Koennen::Kaum),
                wackelig: zahl(Koennen::Wackelig),
                sitzt: zahl(Koennen::Sitzt),
                schwaechste: stand.schwaechste(ids.iter().copied(), ids.len()),
                anfang: werte.anfang,
                durchgerechnet: werte.durchgerechnet,
                wirkt,
                wiederholung,
            };
            stand.themen.insert(thema, t);
        }
        stand
    }
}

fn zeit_von(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(text(e, "t")?).ok()
}

fn wb_gruppe(e: &Event, kind: &str, i: usize) -> String {
    match text(e, "plan") {
        Some(p) => format!("wb:{p}:{kind}:{i}"),
        None => format!("wb:{kind}:{i}"),
    }
}

pub(super) struct WbPlan<'a> {
    pub(super) thema: Option<Id>,
    pub(super) titel: &'a str,
    selbst: bool,
}

/// Plan metadata and approach-help state gathered in one pass so `wb_*` evaluation is
/// independent of log order.
pub(crate) struct WbKontext<'a> {
    pub(super) plaene: BTreeMap<&'a str, WbPlan<'a>>,
    selbst_verlauf: BTreeMap<&'a str, Vec<(DateTime<FixedOffset>, bool)>>,
    ansatz_mit_hilfe: BTreeSet<(&'a str, u64, Option<u64>)>,
    /// Latest `wb_thema` override per plan ID (timestamp, target topic ID or `None`).
    thema_override: BTreeMap<&'a str, (DateTime<FixedOffset>, Option<Id>)>,
}

impl<'a> WbKontext<'a> {
    pub(crate) fn aus(events: &'a [Event]) -> WbKontext<'a> {
        let mut ctx = WbKontext {
            plaene: BTreeMap::new(),
            selbst_verlauf: BTreeMap::new(),
            ansatz_mit_hilfe: BTreeSet::new(),
            thema_override: BTreeMap::new(),
        };
        for e in events {
            match text(e, "art") {
                Some("wb_plan") => {
                    let Some(plan) = text(e, "plan") else {
                        continue;
                    };
                    let thema = text(e, "thema").and_then(|t| t.trim().parse::<Id>().ok());
                    let titel = text(e, "blatt")
                        .or_else(|| text(e, "ablauf"))
                        .unwrap_or("Whiteboard");
                    let selbst = e.get("selbst").and_then(Value::as_bool).unwrap_or(true);
                    ctx.plaene.insert(
                        plan,
                        WbPlan {
                            thema,
                            titel,
                            selbst,
                        },
                    );
                }
                Some("wb_thema") => {
                    let (Some(plan), Some(ts)) = (text(e, "plan"), zeit_von(e)) else {
                        continue;
                    };
                    let thema = text(e, "thema").and_then(|t| t.trim().parse::<Id>().ok());
                    let neuer = ctx
                        .thema_override
                        .get(plan)
                        .is_none_or(|(alt, _)| ts >= *alt);
                    if neuer {
                        ctx.thema_override.insert(plan, (ts, thema));
                    }
                }
                Some("wb_selbst") => {
                    if let (Some(plan), Some(ts), Some(selbst)) = (
                        text(e, "plan"),
                        zeit_von(e),
                        e.get("selbst").and_then(Value::as_bool),
                    ) {
                        ctx.selbst_verlauf
                            .entry(plan)
                            .or_default()
                            .push((ts, selbst));
                    }
                }
                Some("wb_ansatz") => {
                    let (Some(plan), Some(schritt), Some(urteil)) = (
                        text(e, "plan"),
                        e.get("schritt").and_then(Value::as_u64),
                        text(e, "urteil"),
                    ) else {
                        continue;
                    };
                    let teil = e.get("teil").and_then(Value::as_u64);
                    let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                    if urteil != "allein" || hilfe > 0 {
                        ctx.ansatz_mit_hilfe.insert((plan, schritt, teil));
                    }
                }
                _ => {}
            }
        }
        for (plan, (_, thema)) in &ctx.thema_override {
            if let Some(p) = ctx.plaene.get_mut(plan) {
                p.thema = *thema;
            }
        }
        for v in ctx.selbst_verlauf.values_mut() {
            v.sort_by_key(|(ts, _)| *ts);
        }
        ctx
    }

    /// Fixed topic ID for a plan after any `wb_thema` override.
    pub(super) fn plan_thema(&self, plan: &str) -> Option<Id> {
        if let Some((_, t)) = self.thema_override.get(plan) {
            return *t;
        }
        self.plaene.get(plan).and_then(|p| p.thema)
    }

    /// Fixed topic ID for an event (or `wb_block` on an active plan); a `wb_thema` override on
    /// the plan always wins. Free text and `"neu"` yield `None` ("ohne Thema").
    pub(super) fn thema_fuer_plan(
        &self,
        plan: Option<&str>,
        event_thema: Option<Id>,
    ) -> Option<Id> {
        if let Some(p) = plan {
            if let Some((_, t)) = self.thema_override.get(p) {
                return *t;
            }
        }
        event_thema.or_else(|| plan.and_then(|p| self.plaene.get(p)).and_then(|p| p.thema))
    }

    /// Fixed topic ID from the event itself or its plan; a `wb_thema` override on the plan
    /// always wins. Free text and `"neu"` yield `None` ("ohne Thema").
    pub(crate) fn thema(&self, e: &Event) -> Option<Id> {
        let event_thema = text(e, "thema").and_then(|t| t.trim().parse::<Id>().ok());
        self.thema_fuer_plan(text(e, "plan"), event_thema)
    }

    fn titel(&self, e: &Event) -> &'a str {
        text(e, "plan")
            .and_then(|p| self.plaene.get(p))
            .map_or("Whiteboard", |p| p.titel)
    }

    pub(crate) fn selbst_am(&self, plan: &str, t: DateTime<FixedOffset>) -> bool {
        if let Some(v) = self.selbst_verlauf.get(plan) {
            if let Some((_, s)) = v.iter().rfind(|(ts, _)| *ts <= t) {
                return *s;
            }
        }
        self.plaene.get(plan).is_none_or(|p| p.selbst)
    }

    pub(crate) fn teilaufgabe_wert(
        &self,
        e: &Event,
        t: DateTime<FixedOffset>,
    ) -> Option<(bool, f64)> {
        let hilfe = e.get("hilfe").and_then(Value::as_u64)?;
        let theorie = e.get("theorie").and_then(Value::as_bool).unwrap_or(false);
        let plan = text(e, "plan");
        let schritt = e.get("schritt").and_then(Value::as_u64);
        let teil = e.get("teil").and_then(Value::as_u64);
        let selbst = plan.is_none_or(|p| self.selbst_am(p, t));
        let ansatz_hilfe = plan
            .zip(schritt)
            .is_some_and(|(p, s)| self.ansatz_mit_hilfe.contains(&(p, s, teil)));
        let allein = hilfe == 0 && !theorie && selbst && !ansatz_hilfe;
        let wert = if allein {
            WERT_GUT
        } else if !selbst {
            WERT_NOCHMAL
        } else if hilfe >= 2 {
            WERT_WB_HILFE_HOCH
        } else {
            WERT_SCHWER
        };
        Some((allein, wert))
    }
}

fn tutor_beleg_zurueck(events: &[Event]) -> BTreeSet<&str> {
    events
        .iter()
        .filter(|e| text(e, "art") == Some("tutor_beleg_zurueck"))
        .filter_map(|e| text(e, "beleg"))
        .collect()
}

/// Consistent evaluation of a `vb_messung` event (`ergebnis` takes precedence over `richtig`).
pub(crate) fn vb_messung_wert(e: &Event) -> Option<(f64, &'static str, bool)> {
    match text(e, "ergebnis") {
        Some("gekonnt") => Some((WERT_EINSTUFUNG_GEKONNT, "gekonnt", true)),
        Some("unsicher") => Some((WERT_EINSTUFUNG_UNSICHER, "unsicher", false)),
        Some("fehlt") => Some((WERT_EINSTUFUNG_FEHLT, "fehlt", false)),
        _ => match e.get("richtig").and_then(Value::as_bool) {
            Some(true) => Some((WERT_EINSTUFUNG_GEKONNT, "gekonnt", true)),
            Some(false) => Some((WERT_EINSTUFUNG_FEHLT, "fehlt", false)),
            None => None,
        },
    }
}

fn tutor_beleg_wert(e: &Event) -> Option<(bool, f64)> {
    let ergebnis = text(e, "ergebnis")?;
    let basis = match ergebnis {
        "richtig" => WERT_TUTOR_RICHTIG,
        "teilweise" => WERT_TUTOR_TEILWEISE,
        "falsch" => WERT_TUTOR_FALSCH,
        _ => return None,
    };
    let klasse = match text(e, "fehler") {
        Some("verstaendnis") => Some(Fehlerklasse::Verstaendnis),
        Some("fluechtig") => Some(Fehlerklasse::Fluechtig),
        _ => None,
    };
    match e.get("hilfe") {
        Some(Value::String(h)) if h == "vorgerechnet" => Some((false, WERT_BELEG_VORGERECHNET)),
        h => {
            let stufe = h.map_or(Some(0), Value::as_u64)?;
            let f = FAKTOR_BELEG_HINWEIS.get(stufe as usize)?;
            Some((
                ergebnis == "richtig" && stufe == 0,
                mit_fehlern(basis, klasse) * f,
            ))
        }
    }
}

/// Timestamps of all pieces of evidence solved alone (without help), using the same rules as
/// the learning state so Home's week strip and the brain never disagree.
pub(crate) fn allein_zeiten(
    sitzungen: &[Event],
    reviews: &[Event],
    fortschritt: &[Event],
) -> Vec<DateTime<FixedOffset>> {
    let ctx = WbKontext::aus(sitzungen);
    let zurueck = tutor_beleg_zurueck(sitzungen);
    let mut mc_erste: BTreeMap<&str, (DateTime<FixedOffset>, bool)> = BTreeMap::new();
    let mut lern_sitzungen: BTreeMap<&str, Vec<Event>> = BTreeMap::new();
    let mut out = Vec::new();

    for e in sitzungen {
        match text(e, "art") {
            Some("wb_ansatz") => {
                if let (Some(ts), Some(urteil)) = (zeit_von(e), text(e, "urteil")) {
                    let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                    if wb_ansatz_wert(urteil, hilfe).is_some_and(|(allein, _)| allein) {
                        out.push(ts);
                    }
                }
            }
            Some("wb_teilaufgabe") => {
                if let Some(ts) = zeit_von(e) {
                    if ctx
                        .teilaufgabe_wert(e, ts)
                        .is_some_and(|(allein, _)| allein)
                    {
                        out.push(ts);
                    }
                }
            }
            Some("wb_frage_bewertet") => {
                if text(e, "urteil") == Some("allein") {
                    if let Some(ts) = zeit_von(e) {
                        out.push(ts);
                    }
                }
            }
            Some("wb_frage_beantwortet") => {
                if let (Some(f), Some(ts), Some(r)) = (
                    text(e, "frage"),
                    zeit_von(e),
                    e.get("richtig").and_then(Value::as_bool),
                ) {
                    mc_erste
                        .entry(f)
                        .and_modify(|alt| {
                            if ts < alt.0 {
                                *alt = (ts, r);
                            }
                        })
                        .or_insert((ts, r));
                }
            }
            Some("blatt_stand") => {
                if text(e, "stand") == Some("allein") {
                    if let Some(ts) = zeit_von(e) {
                        out.push(ts);
                    }
                }
            }
            Some("tutor_beleg") => {
                if !text(e, "id").is_some_and(|id| zurueck.contains(id))
                    && tutor_beleg_wert(e).is_some_and(|(allein, _)| allein)
                {
                    if let Some(ts) = zeit_von(e) {
                        out.push(ts);
                    }
                }
            }
            Some("vb_messung") => {
                if vb_messung_wert(e).is_some_and(|(_, _, allein)| allein) {
                    if let Some(ts) = zeit_von(e) {
                        out.push(ts);
                    }
                }
            }
            Some(
                "start" | "schritt" | "versuch" | "selbstvergleich" | "hinweis" | "loesung"
                | "verlassen" | "sprung",
            ) => {
                if let Some(s) = text(e, "sitzung") {
                    lern_sitzungen.entry(s).or_default().push(e.clone());
                }
            }
            _ => {}
        }
    }

    for (ts, richtig) in mc_erste.into_values() {
        if richtig {
            out.push(ts);
        }
    }

    for ereignisse in lern_sitzungen.values() {
        if ereignisse
            .iter()
            .any(|e| text(e, "art") == Some("start") && text(e, "modus") == Some("bau"))
        {
            continue;
        }
        let mut gesehen = BTreeSet::new();
        for e in ereignisse {
            let Some(schritt) = text(e, "schritt") else {
                continue;
            };
            if !gesehen.insert(schritt) {
                continue;
            }
            if ablauf::note(ereignisse, schritt) == Some(Note::Gut) {
                if let Some(ts) = ereignisse
                    .iter()
                    .filter(|x| text(x, "schritt") == Some(schritt))
                    .filter_map(zeit_von)
                    .max()
                {
                    out.push(ts);
                }
            }
        }
    }

    for e in reviews {
        if text(e, "art") == Some("review")
            && e.get("note")
                .and_then(Value::as_u64)
                .is_some_and(|n| n >= 3)
        {
            if let Some(ts) = zeit_von(e) {
                out.push(ts);
            }
        }
    }

    for e in fortschritt {
        let allein = match text(e, "art") {
            Some("belastungsprobe") => e.get("bestanden").and_then(Value::as_bool) == Some(true),
            Some("stufe") => matches!(
                text(e, "stufe").and_then(|s| s.parse::<Stufe>().ok()),
                Some(Stufe::AVorlaeufig | Stufe::A)
            ),
            _ => false,
        };
        if allein {
            if let Some(ts) = zeit_von(e) {
                out.push(ts);
            }
        }
    }

    out
}

pub(crate) fn wb_ansatz_wert(urteil: &str, hilfe: u64) -> Option<(bool, f64)> {
    match urteil {
        "allein" if hilfe == 0 => Some((true, WERT_GUT)),
        "allein" | "nach_hilfe" => Some((
            false,
            if hilfe >= 2 {
                WERT_WB_HILFE_HOCH
            } else {
                WERT_SCHWER
            },
        )),
        "gezeigt" | "uebersprungen" => Some((false, WERT_NOCHMAL)),
        _ => None,
    }
}

/// Partial credit for a solution-sheet line (`wb_blatt_geaendert`) by its hint-ladder origin.
pub(crate) fn wb_zeilen_herkunft_wert(herkunft: &str) -> Option<f64> {
    match herkunft {
        "angesagt" => Some(WERT_GUT),
        "hilfe:1" | "hilfe:2" => Some(WERT_WB_ZEILE_SKRIPT),
        "hilfe:3" => Some(WERT_WB_ZEILE_LEITFRAGE),
        "hilfe:4" | "zeitdruck" => Some(WERT_WB_ZEILE_VORGEGEBEN),
        _ => None,
    }
}

#[derive(Default)]
struct WertSammler {
    allein: u32,
    mit_hilfe: u32,
    zuletzt: Option<NaiveDate>,
    /// FSRS grade per day, for `staerke`.
    noten: BTreeMap<NaiveDate, u8>,
}

impl WertSammler {
    fn dazu(&mut self, tag: NaiveDate, allein: bool) {
        if allein {
            self.allein = self.allein.saturating_add(1);
        } else {
            self.mit_hilfe = self.mit_hilfe.saturating_add(1);
        }
        self.zuletzt = self.zuletzt.max(Some(tag));
    }

    fn fertig(self, heute: NaiveDate) -> ThemaWert {
        ThemaWert {
            allein: self.allein,
            mit_hilfe: self.mit_hilfe,
            gesamt: self.allein.saturating_add(self.mit_hilfe),
            staerke: fsrs::stand_aus_tagen(&self.noten, heute)
                .map_or(0.0, |s| rund(s.abrufbarkeit(heute))),
            zuletzt: self.zuletzt,
        }
    }
}

/// Computes the two whiteboard values (`anfang` from `wb_ansatz`, `durchgerechnet` from
/// `wb_teilaufgabe`) per fixed topic ID, and under `None` for events without one. Counts come
/// from the events, `staerke` from their FSRS reviews.
fn wb_thema_werte(
    events: &[Event],
    wiederholungen: &[Wiederholung],
    heute: NaiveDate,
) -> BTreeMap<Option<Id>, ThemaWerte> {
    let ctx = WbKontext::aus(events);
    let mut sammler: BTreeMap<Option<Id>, (WertSammler, WertSammler)> = BTreeMap::new();
    for e in events {
        match text(e, "art") {
            Some("wb_ansatz") => {
                let (Some(tag), Some(urteil)) = (tag(e), text(e, "urteil")) else {
                    continue;
                };
                if tag > heute {
                    continue;
                }
                let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                let Some((allein, _)) = wb_ansatz_wert(urteil, hilfe) else {
                    continue;
                };
                sammler.entry(ctx.thema(e)).or_default().0.dazu(tag, allein);
            }
            Some("wb_teilaufgabe") => {
                let Some(ts) = zeit_von(e) else {
                    continue;
                };
                let tag = ts.date_naive();
                if tag > heute {
                    continue;
                }
                let Some((allein, _)) = ctx.teilaufgabe_wert(e, ts) else {
                    continue;
                };
                sammler.entry(ctx.thema(e)).or_default().1.dazu(tag, allein);
            }
            _ => {}
        }
    }
    for w in wiederholungen {
        let (anfang, durch) = sammler.entry(w.thema).or_default();
        let ziel = match w.abruf {
            Abruf::Ansatz => anfang,
            Abruf::Teilaufgabe => durch,
            Abruf::Frage | Abruf::Aufgabe => continue,
        };
        fsrs::tag_dazu(&mut ziel.noten, w.tag, w.note);
    }
    sammler
        .into_iter()
        .map(|(k, (a, d))| {
            (
                k,
                ThemaWerte {
                    anfang: a.fertig(heute),
                    durchgerechnet: d.fertig(heute),
                },
            )
        })
        .collect()
}

/// Whiteboard accomplishments of one learning day (`heute::lerntag`): approaches done alone,
/// exercise parts worked through alone, and topics with their first whiteboard evidence that day.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct WbTag {
    pub anfaenge_allein: u32,
    pub durchgerechnet_allein: u32,
    pub themen_neu: u32,
}

pub(crate) fn wb_tag(events: &[Event], jetzt: DateTime<FixedOffset>) -> WbTag {
    let tag = crate::heute::lerntag(jetzt);
    let ctx = WbKontext::aus(events);
    let mut out = WbTag::default();
    let mut frueher = BTreeSet::new();
    let mut heute = BTreeSet::new();
    for e in events {
        let Some(ts) = zeit_von(e) else { continue };
        let ev_tag = crate::heute::lerntag(ts);
        if ev_tag > tag || ts > jetzt {
            continue;
        }
        let beleg = match text(e, "art") {
            Some("wb_ansatz") => {
                let Some(urteil) = text(e, "urteil") else {
                    continue;
                };
                let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                let Some((allein, _)) = wb_ansatz_wert(urteil, hilfe) else {
                    continue;
                };
                if ev_tag == tag && allein {
                    out.anfaenge_allein = out.anfaenge_allein.saturating_add(1);
                }
                true
            }
            Some("wb_teilaufgabe") => {
                let Some((allein, _)) = ctx.teilaufgabe_wert(e, ts) else {
                    continue;
                };
                if ev_tag == tag && allein {
                    out.durchgerechnet_allein = out.durchgerechnet_allein.saturating_add(1);
                }
                true
            }
            _ => false,
        };
        if beleg {
            if let Some(t) = ctx.thema(e) {
                if ev_tag < tag {
                    frueher.insert(t);
                } else {
                    heute.insert(t);
                }
            }
        }
    }
    out.themen_neu = heute.difference(&frueher).count() as u32;
    out
}

/// A finished attempt at a lesson: its worst graded step.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Versuch {
    pub tag: NaiveDate,
    pub note: Note,
}

/// Finished attempts per lesson. A session that graded nothing (opened and left) is no attempt.
pub(crate) fn versuche(sitzungen: &[Event]) -> BTreeMap<Id, Vec<Versuch>> {
    let mut nach: BTreeMap<&str, Vec<Event>> = BTreeMap::new();
    for e in sitzungen {
        if let Some(s) = text(e, "sitzung") {
            nach.entry(s).or_default().push(e.clone());
        }
    }
    let mut out: BTreeMap<Id, Vec<Versuch>> = BTreeMap::new();
    for ereignisse in nach.values() {
        let Some(start) = ereignisse
            .iter()
            .find(|e| text(e, "art") == Some("start") && text(e, "modus") != Some("bau"))
        else {
            continue;
        };
        let Some(lektion) = text(start, "lektion").and_then(|l| l.parse::<Id>().ok()) else {
            continue;
        };
        let schritte: BTreeSet<&str> = ereignisse
            .iter()
            .filter(|e| text(e, "art") == Some("versuch"))
            .filter_map(|e| text(e, "schritt"))
            .collect();
        let noten: Vec<Note> = schritte
            .iter()
            .filter_map(|s| ablauf::note(ereignisse, s))
            .collect();
        let schlechteste = [Note::Nochmal, Note::Schwer, Note::Gut]
            .into_iter()
            .find(|n| noten.contains(n));
        let tag = ereignisse
            .iter()
            .rev()
            .filter_map(|e| DateTime::parse_from_rfc3339(text(e, "t")?).ok())
            .next();
        if let (Some(note), Some(t)) = (schlechteste, tag) {
            out.entry(lektion).or_default().push(Versuch {
                tag: t.date_naive(),
                note,
            });
        }
    }
    for v in out.values_mut() {
        v.sort_by_key(|x| x.tag);
    }
    out
}

/// Where a review of a topic comes from (lernstand.md, "Was als Wiederholung zählt").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Abruf {
    Ansatz,
    Teilaufgabe,
    Frage,
    Aufgabe,
}

/// One retrieval as an FSRS review of its topic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Wiederholung {
    pub thema: Option<Id>,
    pub abruf: Abruf,
    pub tag: NaiveDate,
    pub note: u8,
}

/// Retrieval on the whiteboard with the mapping of the council (24. 11.): alone is
/// good, after a follow-up or hint 1 hard, corrected or from hint 2 on again. Being shown
/// is no recall, and neither is anything while the plan is set to "only show".
fn wb_wiederholungen(events: &[Event]) -> Vec<Wiederholung> {
    let ctx = WbKontext::aus(events);
    let frage_plan: BTreeMap<&str, &str> = events
        .iter()
        .filter(|e| matches!(text(e, "art"), Some("wb_frage" | "wb_frage_offen")))
        .filter_map(|e| Some((text(e, "frage")?, text(e, "plan")?)))
        .collect();
    let mut out = Vec::new();
    for e in events {
        let Some(ts) = zeit_von(e) else {
            continue;
        };
        let nur_zeigen = text(e, "plan").is_some_and(|p| !ctx.selbst_am(p, ts));
        let hilfe = e.get("hilfe").and_then(Value::as_u64);
        let (abruf, note, thema) = match text(e, "art") {
            Some("wb_ansatz") => {
                let hilfe = hilfe.unwrap_or(0);
                let note = match text(e, "urteil") {
                    Some("allein") if hilfe == 0 => GOOD,
                    Some("allein" | "nach_hilfe") if hilfe <= 1 => HARD,
                    Some("allein" | "nach_hilfe") => AGAIN,
                    Some("gezeigt") if nur_zeigen => continue,
                    Some("gezeigt" | "uebersprungen") => AGAIN,
                    _ => continue,
                };
                (Abruf::Ansatz, note, ctx.thema(e))
            }
            Some("wb_teilaufgabe") => {
                let Some(hilfe) = hilfe.filter(|_| !nur_zeigen) else {
                    continue;
                };
                let theorie = e.get("theorie").and_then(Value::as_bool) == Some(true);
                let ansatz_hilfe = text(e, "plan")
                    .zip(e.get("schritt").and_then(Value::as_u64))
                    .is_some_and(|(p, s)| {
                        ctx.ansatz_mit_hilfe.contains(&(
                            p,
                            s,
                            e.get("teil").and_then(Value::as_u64),
                        ))
                    });
                let note = match hilfe {
                    0 if !theorie && !ansatz_hilfe => GOOD,
                    0 | 1 => HARD,
                    _ => AGAIN,
                };
                (Abruf::Teilaufgabe, note, ctx.thema(e))
            }
            Some("wb_frage_bewertet") => {
                let note = match text(e, "urteil") {
                    Some("allein") => GOOD,
                    Some("nachfrage") => HARD,
                    Some("korrigiert") => AGAIN,
                    _ => continue,
                };
                let plan = text(e, "frage")
                    .and_then(|f| frage_plan.get(f).copied())
                    .or_else(|| text(e, "plan"));
                let eigenes = text(e, "thema").and_then(|t| t.trim().parse::<Id>().ok());
                (Abruf::Frage, note, ctx.thema_fuer_plan(plan, eigenes))
            }
            _ => continue,
        };
        out.push(Wiederholung {
            thema,
            abruf,
            tag: ts.date_naive(),
            note,
        });
    }
    out
}

impl Gehirn {
    /// All reviews of topics: the whiteboard and the attempts at tasks (lessons with `rolle`).
    fn wiederholungen(&self, sitzungen: &[Event]) -> Vec<Wiederholung> {
        let mut out = wb_wiederholungen(sitzungen);
        for (lektion, vs) in versuche(sitzungen) {
            let Some(l) = self.lektionen.get(&lektion).filter(|l| l.rolle.is_some()) else {
                continue;
            };
            out.extend(vs.iter().map(|v| Wiederholung {
                thema: l.thema,
                abruf: Abruf::Aufgabe,
                tag: v.tag,
                note: fsrs_note(v.note),
            }));
        }
        out
    }
}

/// The checkpoint of 0.8.5 (lernstand.md, "Prüfpunkt"): how well FSRS and the old 45 days
/// predicted whether the start of a task came back. Counts and Brier scores, no verdict.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Pruefpunkt {
    /// `wb_ansatz` reviews with a topic, one per topic and day.
    pub reviews: u32,
    /// Reviews from the second of a topic on: they have a prediction.
    pub verglichen: u32,
    /// Of those good or hard, i.e. recalled.
    pub treffer: u32,
    /// Mean squared error of the prediction, `None` without a comparison. Lower is better.
    pub brier_fsrs: Option<f64>,
    pub brier_45_tage: Option<f64>,
    /// How often one prediction was closer to what happened than the other.
    pub naeher_fsrs: u32,
    pub naeher_45_tage: u32,
}

/// [`Pruefpunkt`] from the session logs. Reads the whole history, writes nothing.
/// Compares FSRS-6 against the historical 45-day half-life curve (`0.5^(age / 45)`) from before
/// 0.8.39 (nodes now use FSRS-6 as well).
pub fn pruefpunkt_aus(sitzungen: &[Event]) -> Pruefpunkt {
    let mut je_thema: BTreeMap<Id, BTreeMap<NaiveDate, u8>> = BTreeMap::new();
    for w in wb_wiederholungen(sitzungen) {
        if let (Abruf::Ansatz, Some(t)) = (w.abruf, w.thema) {
            fsrs::tag_dazu(je_thema.entry(t).or_default(), w.tag, w.note);
        }
    }
    let mut p = Pruefpunkt::default();
    let (mut fehler_fsrs, mut fehler_alt) = (0.0, 0.0);
    for tage in je_thema.values() {
        let mut stand: Option<fsrs::Stand> = None;
        for (&tag, &note) in tage {
            p.reviews += 1;
            if let Some(s) = stand {
                let treffer = if note == AGAIN { 0.0 } else { 1.0 };
                let alter = (tag - s.letzter).num_days() as f64;
                let f = (s.abrufbarkeit(tag) - treffer).powi(2);
                let a = (0.5_f64.powf(alter / HALBWERTSZEIT_TAGE) - treffer).powi(2);
                fehler_fsrs += f;
                fehler_alt += a;
                p.verglichen += 1;
                p.treffer += u32::from(note != AGAIN);
                p.naeher_fsrs += u32::from(f < a);
                p.naeher_45_tage += u32::from(a < f);
            }
            stand = Some(match stand {
                Some(s) => s.weiter(tag, note),
                None => fsrs::Stand::neu(tag, note),
            });
        }
    }
    if p.verglichen > 0 {
        let n = f64::from(p.verglichen);
        p.brier_fsrs = Some(rund(fehler_fsrs / n));
        p.brier_45_tage = Some(rund(fehler_alt / n));
    }
    p
}

/// [`pruefpunkt_aus`] for a vault: reads only `sitzungen/`.
pub fn pruefpunkt(vault: &Vault) -> Result<Pruefpunkt> {
    Ok(pruefpunkt_aus(
        &zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?.events,
    ))
}

/// Per node the days it has evidence on.
pub(crate) fn knoten_tage(vorfaelle: &[Vorfall]) -> BTreeMap<Id, BTreeMap<NaiveDate, Tag>> {
    let mut out: BTreeMap<Id, BTreeMap<NaiveDate, Tag>> = BTreeMap::new();
    for v in vorfaelle {
        for (id, bezug) in &v.ziele {
            out.entry(*id)
                .or_default()
                .entry(v.tag)
                .or_default()
                .dazu(v.gewicht * bezug.gewicht(), v.wert);
        }
    }
    out
}

/// Per edge the days both ends were used together.
pub(crate) fn kanten_tage(
    kanten: &[(Id, Id, KantenArt)],
    vorfaelle: &[Vorfall],
) -> Vec<BTreeMap<NaiveDate, Tag>> {
    // One group is one session or one exam part: per node what it did there.
    let mut gruppen: BTreeMap<&str, (NaiveDate, BTreeMap<Id, Tag>)> = BTreeMap::new();
    for v in vorfaelle {
        let (tag, ks) = gruppen
            .entry(&v.gruppe)
            .or_insert_with(|| (v.tag, BTreeMap::new()));
        *tag = (*tag).max(v.tag);
        for (id, bezug) in &v.ziele {
            ks.entry(*id)
                .or_default()
                .dazu(v.gewicht * bezug.gewicht(), v.wert);
        }
    }
    let mut von_knoten: BTreeMap<Id, Vec<usize>> = BTreeMap::new();
    for (i, (von, _, _)) in kanten.iter().enumerate() {
        von_knoten.entry(*von).or_default().push(i);
    }
    let mut tage: Vec<BTreeMap<NaiveDate, Tag>> = vec![BTreeMap::new(); kanten.len()];
    for (tag, ks) in gruppen.values() {
        for (id, a) in ks {
            for i in von_knoten.get(id).into_iter().flatten() {
                if let Some(b) = ks.get(&kanten[*i].1) {
                    // Used together: as far as the weaker end carried.
                    let g = a.gewicht.min(b.gewicht);
                    tage[*i]
                        .entry(*tag)
                        .or_default()
                        .dazu(g, a.wert().min(b.wert()));
                }
            }
        }
    }
    tage
}

/// `K = min(Sa, Sb) * (1/2 + B/2)`, see the top of this file.
pub(crate) fn kanten_staerke(
    sa: f64,
    sb: f64,
    tage: &BTreeMap<NaiveDate, Tag>,
    heute: NaiveDate,
) -> f64 {
    rund(sa.min(sb) * (0.5 + 0.5 * staerke(tage, heute)))
}

/// The strength and the age of every edge.
fn kanten_stand(
    kanten: &[(Id, Id, KantenArt)],
    vorfaelle: &[Vorfall],
    knoten: &BTreeMap<Id, KnotenStand>,
    heute: NaiveDate,
) -> Vec<KantenStand> {
    let s = |id: &Id| knoten.get(id).map_or(0.0, |k| k.staerke);
    let seit = |id: &Id| knoten.get(id).and_then(|k| k.seit);
    let zuletzt = |id: &Id| knoten.get(id).and_then(|k| k.zuletzt);
    kanten
        .iter()
        .zip(kanten_tage(kanten, vorfaelle))
        .map(|((von, nach, art), tage)| {
            let beginn = verlauf::seit_kante(seit(von), seit(nach));
            let gemeinsam = tage.range(..=heute).next_back().map(|(t, _)| *t);
            let gesehen = verlauf::zuletzt_kante(gemeinsam, zuletzt(von), zuletzt(nach));
            KantenStand {
                von: *von,
                nach: *nach,
                art: *art,
                staerke: kanten_staerke(s(von), s(nach), &tage, heute),
                gemeinsam: u32::try_from(tage.len()).unwrap_or(u32::MAX),
                seit: beginn,
                zuletzt: gesehen,
                frische: verlauf::frische(beginn, gesehen, heute),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests;
