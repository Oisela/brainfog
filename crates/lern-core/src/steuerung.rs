//! From results to practice: where it stumbles, and what comes next because of that.
//!
//! The brain says how firmly something is held, cards have FSRS and a lesson has its stages. This
//! module ties them together, so a result is more than a test: what went wrong decides which
//! tasks come first, how soon they come back and which cards move up.
//!
//! Like the learner's state this is a pure function of the logs and never stored. Nothing here
//! needs an exam or a date: mock exams are one more signal where they exist, a subject without
//! any works from its lessons, tasks and cards alone. `docs/format/steuerung.md` states the rules
//! for readers outside the code.
//!
//! Two things make a topic weak:
//! - **Evidence:** the mean value of what happened on the topic is low. Unlike the strength of
//!   the brain this ignores how much was seen: "not proven yet" is no weakness. Reading through
//!   a step and stage marks say nothing about how it went, so they do not count here.
//! - **A mock exam:** a part that went badly. Its topic stays open until it went well on two
//!   later days, because one mock exam can contradict weeks of clean practice, and then it is
//!   the mock exam that counts.
//!
//! Without evidence nothing is said. No topic counts as weak for lack of data, every reason is a
//! fact from the logs, and a subject with nothing to report simply shows nothing.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::Bound;

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;
use serde_json::Value;

use crate::ablauf::Note;
use crate::altpruefung::{self, Art, Pruefung, Teilaufgabe};
use crate::blatt::{self, TeilStand};
use crate::error::{Error, Result};
use crate::fachformat::{self, Zweck};
use crate::fehlertypen;
use crate::fsrs;
use crate::gehirn::lernstand::{
    fsrs_note, mittel, versuche, wert_note, BelegArt, Bezug, Gelesen, Tag, Versuch, Vorfall,
};
use crate::gehirn::Gehirn;
use crate::karten;
use crate::lektion::Fehlertyp;
use crate::lernen::{self, LektionKurz};
use crate::log::Event;
use crate::probepruefung::{self, Fehlertyp as ProbeFehlertyp};
use crate::uebersicht;
use crate::uebungsstand;
use crate::zuruecksetzen::Sicht;
use crate::{stufen, Id, Vault};

mod jetzt;
mod karte;
mod kette;

pub use jetzt::{jetzt, FachJetzt, JetztSchritt};
pub use karte::{karte, KlickKarte};
pub use kette::{
    aufgaben_wiederholen, kette, kette_auftrag, kette_auftrag_gemischt, kette_beurteilt,
    kette_bewerten, kette_gemischt, kette_pruefungsmix, kette_urteil, AlteAufgabe, KartenKette,
    KartenKettenStand, KettenBeurteilt, KettenGlied, KettenSchritt, KettenVariante,
};

/// Below this mean value something counts as weak. "Gut" with the explanation on screen is 0.7,
/// "schwer" there 0.42: a hard step with all the help is a weakness, a clean one is not.
const WERT_SCHWACH: f64 = 0.55;
/// So much (weight times fading) has to be there before a topic is judged: one real attempt is
/// enough, a single line from long ago is not.
const BELEG_MINDESTENS: f64 = 0.5;
/// A single node can make its topic weak, but only on more than one day. One wrong card is a
/// matter for FSRS, which brings it back the same day anyway.
const KNOTEN_TAGE_MINDESTENS: usize = 2;
/// Evidence weighing less than this was only touched: a step read through, a tutor session as
/// such. It is no statement about how it went.
const GEWICHT_MINDESTENS: f64 = 0.5;
/// From the view of a topic a task of it is direct evidence. Only a family reaches it from afar.
const GEWICHT_THEMA_FAMILIE: f64 = 0.3;

/// Share of the points below which a part of a mock exam counts as weak.
pub(crate) const PROBE_SCHWACH: f64 = 0.6;
/// With an error of understanding the part counts up to here: the points hide a real gap.
pub(crate) const PROBE_SCHWACH_VERSTAENDNIS: f64 = 0.8;
/// From this value on a later day counts as "it went well".
const WERT_SICHER: f64 = 0.7;
/// So many good days after a mock exam close what it found.
const TAGE_SICHER: usize = 2;

/// Errors older than 45 days are history and no longer count as a current pattern.
const FEHLER_FENSTER_TAGE: i64 = 45;
/// One error is no pattern.
const MUSTER_AB: usize = 2;

/// More would be a list again, and this is meant to be the next step.
const MAX_NAECHSTES: usize = 5;
const MAX_GRUENDE: usize = 3;
const MAX_KNOTEN: usize = 3;

/// What kind of trouble it is, which decides what helps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Hakt.ts"))]
pub enum Hakt {
    /// Model, validity, concept: the idea is missing. The explanation comes before more tasks.
    Verstaendnis,
    /// Factor, unit, reading, time: the idea was there. Tasks and a check help.
    Fluechtigkeit,
    /// Nobody said what it was.
    Offen,
}

/// Where a button leads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SteuerZiel.ts"))]
pub enum SteuerZiel {
    /// A lesson or task; `schritt` for a step that teaches what is missing.
    Lektion {
        lektion: Id,
        titel: String,
        thema: Option<Id>,
        schritt: Option<String>,
        aufgabe: bool,
    },
    /// The learning path of a topic, when it has no lesson or task to name.
    Thema { thema: Id, titel: String },
    /// The round of cards, which has the weak topics in front.
    Karten,
    /// An exercise sheet, or one part of it.
    Blatt {
        blatt: Id,
        titel: String,
        fach: String,
        nr: Option<String>,
    },
    /// A mock exam of this exam.
    Probe {
        pruefung: Id,
        titel: String,
        fach: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SteuerKnoten.ts"))]
pub struct SteuerKnoten {
    pub id: Id,
    pub titel: String,
}

/// A topic that stumbles, with everything the logs say about why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Schwaeche.ts"))]
pub struct Schwaeche {
    pub thema: Id,
    pub titel: String,
    pub fach: String,
    pub hakt: Hakt,
    /// A mock exam found it.
    pub aus_probe: bool,
    /// What happened, in sentences. Only facts from the logs.
    pub gruende: Vec<String>,
    /// The learner's own notes from the self-correction.
    pub notizen: Vec<String>,
    /// The nodes that stumble most, weakest first.
    pub knoten: Vec<SteuerKnoten>,
    pub ziel: SteuerZiel,
}

/// One next step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Empfehlung.ts"))]
pub struct Empfehlung {
    pub ziel: SteuerZiel,
    pub warum: String,
}

/// An error that keeps coming back, across topics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FehlerMuster.ts"))]
pub struct FehlerMuster {
    pub typ: String,
    pub hakt: Hakt,
    pub text: String,
}

/// A task with where it stands. The order of a list of these is the order of practice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Uebung.ts"))]
pub struct Uebung {
    pub lektion: Id,
    pub titel: String,
    pub thema: Option<Id>,
    /// `uebung` or `altaufgabe`.
    pub rolle: String,
    /// It may come again today; `false` while it waits.
    pub dran: bool,
    /// It comes before everything new, because of a result.
    pub vorn: bool,
    /// Why, in a few words. `None` for a task with nothing special about it.
    pub warum: Option<String>,
}

/// What the logs say about one subject, one mock exam or everything.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SteuerLage.ts"))]
pub struct SteuerLage {
    /// Mock exam findings first, then by how badly it went.
    pub schwaechen: Vec<Schwaeche>,
    /// What comes next, best first.
    pub naechstes: Vec<Empfehlung>,
    pub muster: Vec<FehlerMuster>,
    /// All tasks in the order of practice, without those of an exam kept back.
    pub uebungen: Vec<Uebung>,
    /// Weak parts of a mock exam that name no topic: nothing can follow from them.
    pub ohne_thema: Vec<String>,
    /// Anything to go on at all. Otherwise the app says nothing rather than "all is well".
    pub hat_belege: bool,
}

/// What a result is asked for.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Umfang<'a> {
    Alles,
    Fach(&'a str),
    Probe(Id),
}

struct ThemaInfo {
    /// As the overview has it, which is what cards compare with.
    roh: String,
    titel: String,
    fach: String,
    rang: usize,
    /// A field outside university: it has its own page, but no say in what comes next overall.
    gebiet: bool,
    /// Days until the exam of its subject, for the target retention of its tasks.
    tage_bis: Option<i64>,
}

/// A part of a mock exam, latest correction of the latest attempt.
#[derive(Debug, Clone)]
struct Fund {
    probe: Id,
    pruefung: String,
    fach: Option<String>,
    nr: String,
    tag: NaiveDate,
    anteil: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<String>,
    themen: BTreeSet<Id>,
    lektionen: BTreeSet<Id>,
}

impl Fund {
    fn schwach(&self) -> bool {
        let verstaendnis = self.fehler.is_some_and(|f| klasse(f) == Hakt::Verstaendnis);
        self.anteil < PROBE_SCHWACH || (verstaendnis && self.anteil < PROBE_SCHWACH_VERSTAENDNIS)
    }
}

/// An error named somewhere, with the topic it belongs to.
struct FehlerFund {
    /// One error, even when it counts for the several topics of a part.
    nr: usize,
    thema: Option<Id>,
    typ: Fehlertyp,
    tag: NaiveDate,
}

/// What stands against a topic.
#[derive(Default)]
struct ThemaBild {
    tage: BTreeMap<NaiveDate, Tag>,
    /// What went badly, for the reasons.
    schlecht: Vec<(NaiveDate, BelegArt, String, f64)>,
}

/// An open weakness of a topic, before it knows where to lead.
struct Befund {
    thema: Id,
    funde: Vec<Fund>,
    wert: f64,
    schwache_knoten: Vec<Id>,
}

impl Befund {
    fn aus_probe(&self) -> bool {
        !self.funde.is_empty()
    }
}

struct Bild {
    heute: NaiveDate,
    gehirn: Gehirn,
    lektionen: Vec<LektionKurz>,
    themen: BTreeMap<Id, ThemaInfo>,
    bilder: BTreeMap<Id, ThemaBild>,
    knoten: BTreeMap<Id, BTreeMap<NaiveDate, Tag>>,
    funde: Vec<Fund>,
    fehler: Vec<FehlerFund>,
    versuche: BTreeMap<Id, Vec<Versuch>>,
    /// Tasks of an exam kept back: nothing may lead there.
    zurueckgehalten: BTreeSet<Id>,
    /// Parts of sheets solved with help that have waited long enough, without a lesson of their
    /// own. Those with one come back as that lesson.
    blatt_teile: Vec<BlattWieder>,
    /// Answered parts of sheets without a lesson, with their attempts: old tasks of their topics.
    teile: BTreeMap<(Id, String), TeilAlt>,
    /// Fields next to university: they stay out of the overall picture.
    gebiete: BTreeSet<String>,
    /// Subjects paused on `heute`: excluded from overall `lage`, visible when asked directly.
    pausierte: BTreeSet<String>,
    /// Importance of the topics, for the target retention of their tasks.
    wichtigkeiten: stufen::Wichtigkeiten,
    /// Starts said in the chain, by old task (`wb_ansatz` with `aufgabe`, 0.8.5 K4).
    ansaetze: BTreeMap<String, Vec<Versuch>>,
    /// The topic of each card file, read once with the logs.
    karten_thema: BTreeMap<Id, Option<Id>>,
}

/// A part of a sheet without a lesson, answered before.
struct TeilAlt {
    titel: String,
    /// The sheet's subject: where a button for the part leads.
    fach: Option<String>,
    themen: BTreeSet<Id>,
    versuche: Vec<Versuch>,
}

/// A part of a sheet that comes again.
struct BlattWieder {
    blatt: Id,
    titel: String,
    fach: String,
    nr: String,
}

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

fn klasse(t: Fehlertyp) -> Hakt {
    match t {
        Fehlertyp::Modell | Fehlertyp::Gueltigkeit | Fehlertyp::Konzept => Hakt::Verstaendnis,
        Fehlertyp::Faktor
        | Fehlertyp::Einheit
        | Fehlertyp::Mathe
        | Fehlertyp::Lesen
        | Fehlertyp::Zeit => Hakt::Fluechtigkeit,
    }
}

/// Lessons and exams name the same errors, one of them in a longer word.
fn fehlertyp_probe(f: ProbeFehlertyp) -> Fehlertyp {
    match f {
        ProbeFehlertyp::Modell => Fehlertyp::Modell,
        ProbeFehlertyp::Gueltigkeit => Fehlertyp::Gueltigkeit,
        ProbeFehlertyp::Konzept => Fehlertyp::Konzept,
        ProbeFehlertyp::FaktorVorzeichen => Fehlertyp::Faktor,
        ProbeFehlertyp::Einheit => Fehlertyp::Einheit,
        ProbeFehlertyp::Mathe => Fehlertyp::Mathe,
        ProbeFehlertyp::Lesen => Fehlertyp::Lesen,
        ProbeFehlertyp::Zeit => Fehlertyp::Zeit,
    }
}

/// Whether what a mock exam found on day `seit` has been made up for: two good days after it, a
/// bad day starting over.
fn erholt(tage: &BTreeMap<NaiveDate, Tag>, seit: NaiveDate) -> bool {
    let mut gut = 0;
    for (_, d) in tage.range((Bound::Excluded(seit), Bound::Unbounded)) {
        if d.wert() >= WERT_SICHER {
            gut += 1;
        } else if d.wert() < WERT_SCHWACH {
            gut = 0;
        }
    }
    gut >= TAGE_SICHER
}

/// The sentence for something that went badly.
fn schlecht_satz(art: BelegArt, titel: &str) -> String {
    match art {
        BelegArt::Karte => format!("Die Karte „{titel}“ saß nicht."),
        BelegArt::Aufgabe => format!("„{titel}“ lief nicht rund."),
        BelegArt::Lektion => format!("Bei „{titel}“ gab es Mühe."),
        BelegArt::Tutor => format!("Beim Tutor hakte es: „{titel}“."),
        BelegArt::Belastungsprobe | BelegArt::Einstufung => format!("{titel}."),
        BelegArt::Probe | BelegArt::Stufe => format!("„{titel}“ lief nicht rund."),
    }
}

fn fehler_rat(typ: Fehlertyp) -> String {
    let name = fehlertypen::name(typ);
    match (klasse(typ), fehlertypen::check_fuer(typ), typ) {
        (Hakt::Verstaendnis, _, _) => format!(
            "{name} kam mehrmals vor. Das ist eher eine Lücke im Verständnis als Flüchtigkeit: \
             erst die Erklärung, dann wieder Aufgaben."
        ),
        (_, Some(c), _) => format!(
            "{name} kam mehrmals vor. Die Idee war da: Prüfe am Ende {}.",
            c.buchstabe()
        ),
        (_, None, Fehlertyp::Lesen) => {
            format!("{name} kam mehrmals vor. Die Idee war da: Lies die Aufgabe ein zweites Mal.")
        }
        _ => format!("{name} kam mehrmals vor. Die Idee war da, es wurde nur eng."),
    }
}

impl Bild {
    fn aufbauen(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Bild> {
        Self::aufbauen_mit(vault, jetzt, Gehirn::laden(vault)?, &Gelesen::laden(vault)?)
    }

    /// [`Bild::aufbauen`] with the brain and the logs a caller already holds: both are read from
    /// disk, and reading them twice per call cost 38 of 120 ms on a vault of 150 lessons (PA2).
    fn aufbauen_mit(
        vault: &Vault,
        jetzt: DateTime<FixedOffset>,
        gehirn: Gehirn,
        gelesen: &Gelesen,
    ) -> Result<Bild> {
        let heute = jetzt.date_naive();
        let mut themen = BTreeMap::new();
        let mut rang = 0;
        let faecher = uebersicht::faecher(vault, heute)?.faecher;
        let pausen = crate::pause::pausen(vault)?;
        let lerntag = crate::heute::lerntag(jetzt);
        let pausierte: BTreeSet<String> = faecher
            .iter()
            .filter(|f| {
                f.id.parse::<Id>()
                    .is_ok_and(|id| crate::pause::pausiert(&pausen, id, lerntag))
            })
            .map(|f| f.id.clone())
            .collect();
        // A field stands back only next to university; on its own it is all there is.
        let uni = faecher.iter().any(|f| !f.gebiet);
        let gebiete = faecher
            .iter()
            .filter(|f| uni && f.gebiet)
            .map(|f| f.id.clone())
            .collect();
        for f in faecher {
            for t in f.themen {
                if let Ok(id) = t.id.parse::<Id>() {
                    themen.insert(
                        id,
                        ThemaInfo {
                            roh: t.id,
                            titel: t.titel,
                            fach: f.id.clone(),
                            rang,
                            gebiet: uni && f.gebiet,
                            tage_bis: f.tage_bis,
                        },
                    );
                    rang += 1;
                }
            }
        }
        let mut bild = Bild {
            heute,
            lektionen: lernen::lektionen(vault).map_err(|e| Error::Rejected(e.to_string()))?,
            gehirn,
            themen,
            bilder: BTreeMap::new(),
            knoten: BTreeMap::new(),
            funde: Vec::new(),
            fehler: Vec::new(),
            versuche: versuche(&gelesen.sitzungen.events),
            zurueckgehalten: BTreeSet::new(),
            blatt_teile: Vec::new(),
            teile: BTreeMap::new(),
            gebiete,
            pausierte,
            wichtigkeiten: stufen::laden(vault, heute)?,
            ansaetze: kette::ansaetze(&gelesen.sitzungen.events),
            karten_thema: gelesen
                .karten
                .iter()
                .map(|(id, k)| (*id, k.thema))
                .collect(),
        };
        let vorfaelle = bild.gehirn.vorfaelle(&gelesen.eingaben());
        bild.vorfaelle_lesen(&vorfaelle);
        bild.blatt_lesen(gelesen, &fachformat::zwecke_der_blaetter(vault)?);
        bild.versuche_lesen();
        bild.proben_lesen(gelesen);
        bild.fehler_lesen(&gelesen.sitzungen.events, jetzt);
        Ok(bild)
    }

    fn thema_der_lektion(&self, l: &LektionKurz) -> Option<Id> {
        l.thema.as_deref().and_then(|t| t.trim().parse().ok())
    }

    /// Who said what about a topic. Stage marks and things only touched say nothing about how
    /// it went.
    fn vorfaelle_lesen(&mut self, vorfaelle: &[Vorfall]) {
        let gehirn = &self.gehirn;
        let knoten_von = |t: Id| {
            gehirn
                .knoten
                .values()
                .filter(move |k| k.themen.contains(&t))
                .map(|k| k.id)
        };
        for v in vorfaelle {
            if v.art == BelegArt::Stufe || v.gewicht < GEWICHT_MINDESTENS {
                continue;
            }
            let mut thema: BTreeMap<Id, f64> = BTreeMap::new();
            for (id, bezug) in &v.ziele {
                let eng = bezug.gewicht();
                self.knoten
                    .entry(*id)
                    .or_default()
                    .entry(v.tag)
                    .or_default()
                    .dazu(v.gewicht * eng, v.wert);
                let Some(k) = gehirn.knoten.get(id) else {
                    continue;
                };
                for t in &k.themen {
                    // A task of a topic reaches all its nodes. If one of them also belongs to
                    // another topic, that says nothing about the other topic.
                    if *bezug <= Bezug::Thema && !knoten_von(*t).all(|n| v.ziele.contains_key(&n)) {
                        continue;
                    }
                    let g = if *bezug == Bezug::Familie {
                        GEWICHT_THEMA_FAMILIE
                    } else {
                        1.0
                    };
                    let e = thema.entry(*t).or_insert(g);
                    *e = e.max(g);
                }
            }
            for (t, g) in thema {
                let b = self.bilder.entry(t).or_default();
                b.tage.entry(v.tag).or_default().dazu(v.gewicht * g, v.wert);
                if v.wert < WERT_SCHWACH && v.art != BelegArt::Probe {
                    b.schlecht.push((v.tag, v.art, v.titel.clone(), v.wert));
                }
            }
        }
    }

    fn mit_knoten(&self) -> BTreeSet<Id> {
        self.gehirn
            .knoten
            .values()
            .flat_map(|k| k.themen.iter().copied())
            .collect()
    }

    /// What was said about the parts of sheets. A part with a lesson is an attempt at that lesson,
    /// so all rules for tasks apply to it; one without comes back on its own. A part to understand
    /// never comes back (0.8.21, K3): it is done once explained.
    fn blatt_lesen(&mut self, gelesen: &Gelesen, zwecke: &BTreeMap<(Id, String), Zweck>) {
        let verstehen =
            |blatt: Id, nr: &str| zwecke.get(&(blatt, nr.to_string())) == Some(&Zweck::Verstehen);
        let mit_knoten = self.mit_knoten();
        let antworten = blatt::antworten(&gelesen.sitzungen.events);
        for a in &antworten {
            let note = match a.stand {
                TeilStand::Allein => Note::Gut,
                TeilStand::Hilfe => Note::Schwer,
                TeilStand::Offen => continue,
            };
            let Some(p) = gelesen
                .pruefungen
                .iter()
                .find(|p| p.id == a.blatt && p.art == Art::Uebung)
            else {
                continue;
            };
            let Some(teil) = p.teilaufgaben.iter().find(|t| t.nr == a.nr) else {
                continue;
            };
            let lektionen: Vec<Id> = teil
                .lektionen
                .iter()
                .filter_map(|l| l.parse().ok())
                .collect();
            for l in &lektionen {
                self.versuche
                    .entry(*l)
                    .or_default()
                    .push(Versuch { tag: a.tag, note });
            }
            if lektionen.is_empty() {
                let fach = p.fach.map(|f| f.to_string());
                let titel = format!("{}, Teilaufgabe {}", p.titel, a.nr);
                let themen = self.teil_themen(teil, fach.as_deref());
                if !p.unberuehrt && !verstehen(a.blatt, &a.nr) {
                    self.teile
                        .entry((a.blatt, a.nr.clone()))
                        .or_insert_with(|| TeilAlt {
                            titel: titel.clone(),
                            fach: fach.clone(),
                            themen: themen.clone(),
                            versuche: Vec::new(),
                        })
                        .versuche
                        .push(Versuch { tag: a.tag, note });
                }
                for t in themen {
                    if mit_knoten.contains(&t) {
                        continue;
                    }
                    let wert = wert_note(note);
                    let b = self.bilder.entry(t).or_default();
                    b.tage.entry(a.tag).or_default().dazu(1.0, wert);
                    if wert < WERT_SCHWACH {
                        b.schlecht
                            .push((a.tag, BelegArt::Aufgabe, titel.clone(), wert));
                    }
                }
            }
        }
        // Parts worked on the whiteboard come again like answered ones (0.8.21, K3). Their topic
        // already counts through the whiteboard's own lines, so only the old task is added.
        let pruefungen: Vec<&Pruefung> = gelesen.pruefungen.iter().collect();
        for ((blatt, nr), v) in uebungsstand::verlauf(&gelesen.sitzungen.events, &pruefungen) {
            let Some(p) = pruefungen.iter().find(|p| p.id == blatt && !p.unberuehrt) else {
                continue;
            };
            let Some(teil) = p.teilaufgaben.iter().find(|t| t.nr == nr) else {
                continue;
            };
            if v.versuche.is_empty() || !teil.lektionen.is_empty() || verstehen(blatt, &nr) {
                continue;
            }
            let fach = p.fach.map(|f| f.to_string());
            let titel = format!("{}, Teilaufgabe {}", p.titel, nr);
            let themen = self.teil_themen(teil, fach.as_deref());
            let t = self.teile.entry((blatt, nr)).or_insert_with(|| TeilAlt {
                titel,
                fach: fach.clone(),
                themen,
                versuche: Vec::new(),
            });
            t.versuche.extend(v.versuche);
        }
        for v in self.versuche.values_mut() {
            v.sort_by_key(|x| x.tag);
        }
        // The one rule of `blatt::nochmal_rechnen`; a sheet kept back stays out as there.
        for ((blatt, nr), (_, ab)) in blatt::nach_hilfe(&antworten) {
            let p = gelesen
                .pruefungen
                .iter()
                .find(|p| p.id == blatt && p.art == Art::Uebung && !p.unberuehrt);
            let ohne_lektion = |p: &&Pruefung| {
                p.teilaufgaben
                    .iter()
                    .any(|t| t.nr == nr && t.lektionen.is_empty())
            };
            // Without its subject there is no place a button could lead to.
            if let Some((p, fach)) = p
                .filter(|_| ab <= self.heute && !verstehen(blatt, &nr))
                .filter(ohne_lektion)
                .and_then(|p| Some((p, p.fach?)))
            {
                self.blatt_teile.push(BlattWieder {
                    blatt,
                    titel: p.titel.clone(),
                    fach: fach.to_string(),
                    nr,
                });
            }
        }
    }

    /// Topics without nodes never appear in the brain, their lessons do speak for them.
    fn versuche_lesen(&mut self) {
        let mit_knoten = self.mit_knoten();
        for l in &self.lektionen {
            let thema = l.thema.as_deref().and_then(|t| t.trim().parse::<Id>().ok());
            let (Some(t), Ok(id)) = (thema, l.id.parse::<Id>()) else {
                continue;
            };
            if mit_knoten.contains(&t) {
                continue;
            }
            for v in self.versuche.get(&id).into_iter().flatten() {
                let wert = wert_note(v.note);
                let b = self.bilder.entry(t).or_default();
                b.tage.entry(v.tag).or_default().dazu(1.0, wert);
                if wert < WERT_SCHWACH {
                    let art = if l.rolle.is_some() {
                        BelegArt::Aufgabe
                    } else {
                        BelegArt::Lektion
                    };
                    b.schlecht.push((v.tag, art, l.titel.clone(), wert));
                }
            }
        }
    }

    /// A part names its topics by ID or by title (FORMAT.md); its lessons and main node count too.
    fn teil_themen(&self, t: &Teilaufgabe, fach: Option<&str>) -> BTreeSet<Id> {
        let mut out = BTreeSet::new();
        for name in &t.themen {
            let name = name.trim();
            match name.parse::<Id>() {
                Ok(id) if self.themen.contains_key(&id) => {
                    out.insert(id);
                }
                _ => out.extend(
                    self.themen
                        .iter()
                        .filter(|(_, i)| fach.is_none_or(|f| i.fach == f))
                        .filter(|(_, i)| i.titel.to_lowercase() == name.to_lowercase())
                        .map(|(id, _)| *id),
                ),
            }
        }
        for l in t.lektionen.iter().filter_map(|l| l.parse::<Id>().ok()) {
            if let Some(thema) = self.gehirn.lektionen.get(&l).and_then(|l| l.thema) {
                out.insert(thema);
            }
        }
        let haupt = t.hauptknoten.as_deref().map(str::trim);
        let knoten = haupt.and_then(|h| h.parse::<Id>().ok());
        if let Some(k) = knoten.and_then(|k| self.gehirn.knoten.get(&k)) {
            out.extend(k.themen.iter().copied());
        }
        out.retain(|t| self.themen.contains_key(t));
        out
    }

    fn proben_lesen(&mut self, gelesen: &Gelesen) {
        let mut abgegeben: BTreeSet<Id> = BTreeSet::new();
        let mut letzte: BTreeMap<(Id, String), Fund> = BTreeMap::new();
        for (probe, pruefung, start) in probepruefung::probe_ids(&gelesen.sitzungen.events) {
            let Some(p) = gelesen.pruefungen.iter().find(|p| p.id == pruefung) else {
                continue;
            };
            // Not handed in yet: nothing is known, and the exam is still kept back.
            let Ok(a) = probepruefung::auswerten(&gelesen.sitzungen.events, probe, p) else {
                continue;
            };
            abgegeben.insert(pruefung);
            for e in &a.teilaufgaben {
                let Some(erreicht) = e.erreicht.filter(|_| e.max > 0.0) else {
                    continue;
                };
                let Some(teil) = p.teilaufgaben.iter().find(|t| t.nr == e.nr) else {
                    continue;
                };
                let fach = p.fach.map(|f| f.to_string());
                let themen = self.teil_themen(teil, fach.as_deref());
                let fehler = e.fehler.map(fehlertyp_probe);
                if let Some(typ) = fehler {
                    let tag = start.date_naive();
                    let nr = self.fehler.len();
                    let orte: Vec<Option<Id>> = if themen.is_empty() {
                        vec![None]
                    } else {
                        themen.iter().copied().map(Some).collect()
                    };
                    for thema in orte {
                        self.fehler.push(FehlerFund {
                            nr,
                            thema,
                            typ,
                            tag,
                        });
                    }
                }
                letzte.insert(
                    (pruefung, e.nr.clone()),
                    Fund {
                        probe,
                        pruefung: p.titel.clone(),
                        fach,
                        nr: e.nr.clone(),
                        tag: start.date_naive(),
                        anteil: erreicht / e.max,
                        fehler,
                        notiz: e.notiz.clone(),
                        themen,
                        lektionen: teil
                            .lektionen
                            .iter()
                            .filter_map(|l| l.parse().ok())
                            .collect(),
                    },
                );
            }
        }
        self.funde = letzte.into_values().collect();
        self.zurueckgehalten = zurueckgehalten(&gelesen.pruefungen, &abgegeben);
    }

    fn fehler_lesen(&mut self, sitzungen: &[Event], jetzt: DateTime<FixedOffset>) {
        for e in fehlertypen::im_fenster(sitzungen, jetzt, FEHLER_FENSTER_TAGE) {
            let (Some(typ), Some(t)) = (
                fehlertypen::typ_von(&e),
                text(&e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok()),
            ) else {
                continue;
            };
            let lektion = text(&e, "lektion").and_then(|l| l.parse::<Id>().ok());
            let thema = lektion
                .and_then(|l| self.gehirn.lektionen.get(&l))
                .and_then(|l| l.thema);
            self.fehler.push(FehlerFund {
                nr: self.fehler.len(),
                thema,
                typ,
                tag: t.date_naive(),
            });
        }
        let heute = self.heute;
        self.fehler
            .retain(|f| (heute - f.tag).num_days() <= FEHLER_FENSTER_TAGE);
    }

    /// The nodes of a topic that stumble, weakest first.
    fn schwache_knoten(&self, thema: Id) -> Vec<(f64, usize, Id)> {
        let mut out: Vec<(f64, usize, Id)> = self
            .gehirn
            .knoten
            .values()
            .filter(|k| k.themen.contains(&thema))
            .filter_map(|k| {
                let tage = self.knoten.get(&k.id)?;
                let (wert, menge) = mittel(tage, self.heute);
                (menge > 0.0 && wert < WERT_SCHWACH).then_some((wert, tage.len(), k.id))
            })
            .collect();
        out.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.2.cmp(&b.2)));
        out
    }

    /// All open weaknesses, in no particular order yet.
    fn befunde(&self) -> Vec<Befund> {
        let mut out = Vec::new();
        for thema in self.themen.keys() {
            let leer = BTreeMap::new();
            let tage = self.bilder.get(thema).map_or(&leer, |b| &b.tage);
            let funde: Vec<Fund> = self
                .funde
                .iter()
                .filter(|f| f.schwach() && f.themen.contains(thema) && !erholt(tage, f.tag))
                .cloned()
                .collect();
            let (wert, menge) = mittel(tage, self.heute);
            let knoten = self.schwache_knoten(*thema);
            let thema_schwach = menge >= BELEG_MINDESTENS && wert < WERT_SCHWACH;
            let knoten_schwach = knoten.iter().any(|k| k.1 >= KNOTEN_TAGE_MINDESTENS);
            if funde.is_empty() && !thema_schwach && !knoten_schwach {
                continue;
            }
            out.push(Befund {
                thema: *thema,
                funde,
                wert,
                schwache_knoten: knoten.into_iter().map(|k| k.2).collect(),
            });
        }
        out
    }

    /// The errors of a topic, most frequent first.
    fn fehler_von(&self, thema: Id) -> Vec<(Fehlertyp, usize)> {
        let mut zahl: BTreeMap<Fehlertyp, usize> = BTreeMap::new();
        for f in self.fehler.iter().filter(|f| f.thema == Some(thema)) {
            *zahl.entry(f.typ).or_default() += 1;
        }
        let mut liste: Vec<(Fehlertyp, usize)> = zahl.into_iter().collect();
        liste.sort_by_key(|(t, n)| (std::cmp::Reverse(*n), *t));
        liste
    }

    fn hakt(&self, thema: Id) -> Hakt {
        let fehler = self.fehler_von(thema);
        let zahl = |k: Hakt| -> usize {
            fehler
                .iter()
                .filter(|(t, _)| klasse(*t) == k)
                .map(|(_, n)| n)
                .sum()
        };
        let (v, f) = (zahl(Hakt::Verstaendnis), zahl(Hakt::Fluechtigkeit));
        // Understanding comes first: more tasks do not help without the idea.
        if v > 0 && v >= f {
            Hakt::Verstaendnis
        } else if f > 0 {
            Hakt::Fluechtigkeit
        } else {
            Hakt::Offen
        }
    }

    fn gruende(&self, b: &Befund) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for f in &b.funde {
            let wie = f
                .fehler
                .map(|t| format!(" Eingeordnet als {}.", fehlertypen::name(t)))
                .unwrap_or_default();
            out.push(format!(
                "In der Probeprüfung „{}“ hat Teilaufgabe {} gehakt.{wie}",
                f.pruefung, f.nr
            ));
        }
        let mut schlecht: Vec<&(NaiveDate, BelegArt, String, f64)> = self
            .bilder
            .get(&b.thema)
            .into_iter()
            .flat_map(|t| &t.schlecht)
            .collect();
        schlecht.sort_by(|x, y| y.0.cmp(&x.0).then(x.3.total_cmp(&y.3)));
        let mut gesehen = BTreeSet::new();
        for (_, art, titel, _) in schlecht {
            if gesehen.insert(titel.as_str()) {
                out.push(schlecht_satz(*art, titel));
            }
        }
        out.truncate(MAX_GRUENDE);
        let fehler = self.fehler_von(b.thema);
        if !fehler.is_empty() && b.funde.iter().all(|f| f.fehler.is_none()) {
            let namen: Vec<&str> = fehler
                .iter()
                .take(2)
                .map(|(t, _)| fehlertypen::name(*t))
                .collect();
            out.push(format!("Notierte Fehler: {}.", namen.join(", ")));
        }
        out
    }

    fn lektion_ziel(&self, l: &LektionKurz, schritt: Option<String>) -> Option<SteuerZiel> {
        Some(SteuerZiel::Lektion {
            lektion: l.id.parse().ok()?,
            titel: l.titel.clone(),
            thema: self.thema_der_lektion(l),
            schritt,
            aufgabe: l.rolle.is_some(),
        })
    }

    fn lektion_frei(&self, l: &LektionKurz) -> bool {
        l.id.parse::<Id>()
            .is_ok_and(|id| !self.zurueckgehalten.contains(&id))
    }

    /// The step that teaches what stumbles most, or the learning path of the topic.
    fn erklaerung(&self, b: &Befund) -> Option<SteuerZiel> {
        for k in &b.schwache_knoten {
            for (lektion, schritt) in self.gehirn.gelehrt_in(*k) {
                let l = self
                    .lektionen
                    .iter()
                    .find(|l| l.id == lektion.to_string() && l.rolle.is_none());
                if let Some(z) = l.and_then(|l| self.lektion_ziel(l, Some(schritt))) {
                    return Some(z);
                }
            }
        }
        self.lektionen
            .iter()
            .find(|l| {
                l.rolle.is_none()
                    && self.thema_der_lektion(l) == Some(b.thema)
                    && self.lektion_frei(l)
            })
            .and_then(|l| self.lektion_ziel(l, None))
    }

    /// The task of a topic that comes first; `uebungen` are in the order of practice.
    fn aufgabe(&self, thema: Id, uebungen: &[Uebung]) -> Option<SteuerZiel> {
        let u = uebungen.iter().find(|u| u.thema == Some(thema) && u.dran)?;
        Some(SteuerZiel::Lektion {
            lektion: u.lektion,
            titel: u.titel.clone(),
            thema: u.thema,
            schritt: None,
            aufgabe: true,
        })
    }

    fn ziel(&self, b: &Befund, hakt: Hakt, uebungen: &[Uebung]) -> SteuerZiel {
        let erst = if hakt == Hakt::Verstaendnis {
            self.erklaerung(b)
                .or_else(|| self.aufgabe(b.thema, uebungen))
        } else {
            self.aufgabe(b.thema, uebungen)
                .or_else(|| self.erklaerung(b))
        };
        erst.unwrap_or_else(|| SteuerZiel::Thema {
            thema: b.thema,
            titel: self.themen[&b.thema].titel.clone(),
        })
    }

    fn schwaeche(&self, b: &Befund, uebungen: &[Uebung]) -> Schwaeche {
        let hakt = self.hakt(b.thema);
        let info = &self.themen[&b.thema];
        let notizen = b.funde.iter().filter_map(|f| f.notiz.clone()).collect();
        let knoten = b
            .schwache_knoten
            .iter()
            .take(MAX_KNOTEN)
            .filter_map(|k| {
                self.gehirn.knoten.get(k).map(|n| SteuerKnoten {
                    id: *k,
                    titel: n.titel.clone(),
                })
            })
            .collect();
        Schwaeche {
            thema: b.thema,
            titel: info.titel.clone(),
            fach: info.fach.clone(),
            hakt,
            aus_probe: b.aus_probe(),
            gruende: self.gruende(b),
            notizen,
            knoten,
            ziel: self.ziel(b, hakt, uebungen),
        }
    }

    /// Whether a task may come again: FSRS over one review per day, the worst grade
    /// (`docs/format/lernstand.md`, "Aufgabe"), with the target of its topic.
    fn aufgabe_dran(&self, versuche: &[Versuch], thema: Option<Id>, schwach: bool) -> bool {
        let mut tage = BTreeMap::new();
        for v in versuche {
            fsrs::tag_dazu(&mut tage, v.tag, fsrs_note(v.note));
        }
        let Some(stand) = fsrs::stand_aus_tagen(&tage, self.heute) else {
            return true;
        };
        let info = thema.and_then(|t| self.themen.get(&t));
        let wichtigkeit = self.wichtigkeiten.rate(info.map(|i| i.roh.as_str()));
        let ziel = karten::ziel_behaltensrate(wichtigkeit, info.and_then(|i| i.tage_bis), schwach);
        stand.faellig_am(ziel) <= self.heute
    }

    /// All tasks in the order of practice. This is the one place that decides what comes first.
    fn uebungen(&self, befunde: &[Befund]) -> Vec<Uebung> {
        let probe_lektionen: BTreeSet<Id> = befunde
            .iter()
            .flat_map(|b| b.funde.iter().flat_map(|f| f.lektionen.iter().copied()))
            .collect();
        let probe_themen: BTreeSet<Id> = befunde
            .iter()
            .filter(|b| b.aus_probe())
            .map(|b| b.thema)
            .collect();
        let schwach: BTreeSet<Id> = befunde.iter().map(|b| b.thema).collect();
        let mut liste: Vec<(u8, usize, Uebung)> = Vec::new();
        for l in &self.lektionen {
            let (Some(rolle), Ok(id)) = (l.rolle.as_ref(), l.id.parse::<Id>()) else {
                continue;
            };
            if self.zurueckgehalten.contains(&id) {
                continue;
            }
            let thema = self.thema_der_lektion(l);
            let schwaches_thema = thema.is_some_and(|t| schwach.contains(&t));
            let versuche = self.versuche.get(&id).map_or(&[][..], Vec::as_slice);
            let letzte = versuche.last();
            let dran = self.aufgabe_dran(versuche, thema, schwaches_thema);
            let aus_probe = thema.is_some_and(|t| probe_themen.contains(&t));
            let lief_schlecht = letzte.is_some_and(|v| v.note != Note::Gut);
            let (stufe, warum): (u8, Option<&str>) = if !dran {
                (6, None)
            } else if probe_lektionen.contains(&id) {
                (
                    0,
                    Some("Gehört zu einer Teilaufgabe, die in der Probeprüfung gehakt hat."),
                )
            } else if aus_probe {
                (1, Some("Das Thema hat in der Probeprüfung gehakt."))
            } else if lief_schlecht {
                (2, Some("Lief zuletzt nicht rund."))
            } else if schwaches_thema {
                (3, Some("Das Thema hakt noch."))
            } else if letzte.is_none() {
                (4, None)
            } else {
                (5, Some("Wieder dran, damit es hält."))
            };
            let rang = thema
                .and_then(|t| self.themen.get(&t))
                .map_or(usize::MAX, |i| i.rang);
            liste.push((
                stufe,
                rang,
                Uebung {
                    lektion: id,
                    titel: l.titel.clone(),
                    thema,
                    rolle: rolle.clone(),
                    dran,
                    vorn: stufe <= 3,
                    warum: warum.map(str::to_string),
                },
            ));
        }
        liste.sort_by(|a, b| {
            (a.0, a.1)
                .cmp(&(b.0, b.1))
                .then_with(|| a.2.titel.cmp(&b.2.titel))
        });
        liste.into_iter().map(|(_, _, u)| u).collect()
    }

    fn im_umfang(&self, thema: Id, umfang: Umfang) -> bool {
        match umfang {
            Umfang::Alles => !self
                .themen
                .get(&thema)
                .is_some_and(|i| i.gebiet || self.pausierte.contains(&i.fach)),
            Umfang::Probe(_) => true,
            Umfang::Fach(f) => self.themen.get(&thema).is_some_and(|i| i.fach == f),
        }
    }

    /// Parts of sheets that come again, as next steps.
    fn blatt_wieder(&self, umfang: Umfang) -> Vec<Empfehlung> {
        self.blatt_teile
            .iter()
            .filter(|b| match umfang {
                Umfang::Alles => {
                    !self.gebiete.contains(&b.fach) && !self.pausierte.contains(&b.fach)
                }
                Umfang::Fach(f) => b.fach == f,
                Umfang::Probe(_) => false,
            })
            .map(|b| Empfehlung {
                ziel: SteuerZiel::Blatt {
                    blatt: b.blatt,
                    titel: b.titel.clone(),
                    fach: b.fach.clone(),
                    nr: Some(b.nr.clone()),
                },
                warum: format!("Teilaufgabe {} ging mit Hilfe, jetzt allein.", b.nr),
            })
            .collect()
    }

    fn muster(&self, umfang: Umfang) -> Vec<FehlerMuster> {
        let mut zahl: BTreeMap<Fehlertyp, BTreeSet<usize>> = BTreeMap::new();
        let themen: Option<BTreeSet<Id>> = match umfang {
            Umfang::Probe(p) => Some(
                self.funde
                    .iter()
                    .filter(|f| f.probe == p)
                    .flat_map(|f| f.themen.iter().copied())
                    .collect(),
            ),
            _ => None,
        };
        for f in &self.fehler {
            let passt = match (&themen, f.thema, umfang) {
                (Some(m), Some(t), _) => m.contains(&t),
                (Some(_), None, _) => false,
                (None, Some(t), u) => self.im_umfang(t, u),
                (None, None, u) => u == Umfang::Alles,
            };
            if passt {
                zahl.entry(f.typ).or_default().insert(f.nr);
            }
        }
        let mut liste: Vec<(Fehlertyp, usize)> = zahl
            .into_iter()
            .map(|(t, n)| (t, n.len()))
            .filter(|(_, n)| *n >= MUSTER_AB)
            .collect();
        liste.sort_by_key(|(t, n)| (std::cmp::Reverse(*n), *t));
        liste
            .into_iter()
            .map(|(t, _)| FehlerMuster {
                typ: fehlertypen::name(t).to_string(),
                hakt: klasse(t),
                text: fehler_rat(t),
            })
            .collect()
    }

    fn lage(&self, vault: &Vault, umfang: Umfang) -> Result<SteuerLage> {
        let befunde = self.befunde();
        let alle_uebungen = self.uebungen(&befunde);
        let mut gewaehlt: Vec<&Befund> = befunde
            .iter()
            .filter(|b| self.im_umfang(b.thema, umfang))
            .filter(|b| match umfang {
                Umfang::Probe(p) => b.funde.iter().any(|f| f.probe == p),
                _ => true,
            })
            .collect();
        let schlimmste = |b: &Befund| {
            b.funde
                .iter()
                .map(|f| f.anteil)
                .fold(f64::INFINITY, f64::min)
        };
        gewaehlt.sort_by(|a, b| {
            b.aus_probe()
                .cmp(&a.aus_probe())
                .then(schlimmste(a).total_cmp(&schlimmste(b)))
                .then(a.wert.total_cmp(&b.wert))
                .then(a.thema.cmp(&b.thema))
        });
        let schwaechen: Vec<Schwaeche> = gewaehlt
            .iter()
            .map(|b| self.schwaeche(b, &alle_uebungen))
            .collect();

        let themen: BTreeSet<Id> = schwaechen.iter().map(|s| s.thema).collect();
        let uebungen: Vec<Uebung> = alle_uebungen
            .into_iter()
            .filter(|u| match (umfang, u.thema) {
                (Umfang::Alles, None) => !self.lektionen.iter().any(|l| {
                    l.id == u.lektion.to_string()
                        && l.fach
                            .as_deref()
                            .is_some_and(|f| self.pausierte.contains(f))
                }),
                (Umfang::Alles | Umfang::Fach(_), Some(t)) => self.im_umfang(t, umfang),
                (Umfang::Fach(f), None) => self
                    .lektionen
                    .iter()
                    .any(|l| l.id == u.lektion.to_string() && l.fach.as_deref() == Some(f)),
                (Umfang::Probe(_), t) => t.is_some_and(|t| themen.contains(&t)),
            })
            .collect();

        let mut naechstes: Vec<Empfehlung> = Vec::new();
        for s in &schwaechen {
            let warum = match (&s.ziel, s.hakt) {
                (SteuerZiel::Thema { .. }, _) => "Noch keine Aufgabe dazu, der Lernpfad führt hin.",
                (_, Hakt::Verstaendnis) => "Erst die Erklärung, dann wieder Aufgaben.",
                (_, Hakt::Fluechtigkeit) => "Die Idee war da, jetzt sauber zu Ende rechnen.",
                (_, Hakt::Offen) => "Hier hakt es gerade am meisten.",
            };
            if !naechstes.iter().any(|e| e.ziel == s.ziel) {
                naechstes.push(Empfehlung {
                    ziel: s.ziel.clone(),
                    warum: warum.to_string(),
                });
            }
        }
        if !matches!(umfang, Umfang::Probe(_)) {
            for u in uebungen.iter().filter(|u| u.vorn) {
                let ziel = SteuerZiel::Lektion {
                    lektion: u.lektion,
                    titel: u.titel.clone(),
                    thema: u.thema,
                    schritt: None,
                    aufgabe: true,
                };
                if !naechstes.iter().any(|e| e.ziel == ziel) {
                    naechstes.push(Empfehlung {
                        ziel,
                        warum: u.warum.clone().unwrap_or_default(),
                    });
                }
            }
        }
        naechstes.extend(self.blatt_wieder(umfang));
        naechstes.truncate(MAX_NAECHSTES);
        if !schwaechen.is_empty() && self.karten_warten(vault, umfang)? {
            naechstes.push(Empfehlung {
                ziel: SteuerZiel::Karten,
                warum: "Karten aus diesen Themen stehen in der Runde vorn.".to_string(),
            });
        }

        let ohne_thema = self
            .funde
            .iter()
            .filter(|f| f.schwach() && f.themen.is_empty())
            .filter(|f| match umfang {
                Umfang::Alles => !f
                    .fach
                    .as_deref()
                    .is_some_and(|id| self.pausierte.contains(id)),
                Umfang::Fach(i) => f.fach.as_deref() == Some(i),
                Umfang::Probe(p) => f.probe == p,
            })
            .map(|f| format!("Teilaufgabe {}", f.nr))
            .collect();
        Ok(SteuerLage {
            hat_belege: self.hat_belege(umfang),
            schwaechen,
            muster: self.muster(umfang),
            naechstes,
            uebungen,
            ohne_thema,
        })
    }

    fn karten_warten(&self, vault: &Vault, umfang: Umfang) -> Result<bool> {
        let fach = match umfang {
            Umfang::Alles => None,
            Umfang::Fach(f) => Some(f),
            Umfang::Probe(p) => self
                .funde
                .iter()
                .find(|f| f.probe == p)
                .and_then(|f| f.fach.as_deref()),
        };
        karten::schwache_faellig(vault, self.heute, fach, self.schwache())
    }

    /// Topics with an open weakness, written as the overview writes them.
    fn schwache(&self) -> BTreeSet<String> {
        self.befunde()
            .iter()
            .map(|b| self.themen[&b.thema].roh.clone())
            .collect()
    }

    fn hat_belege(&self, umfang: Umfang) -> bool {
        if let Umfang::Probe(p) = umfang {
            return self.funde.iter().any(|f| f.probe == p);
        }
        self.bilder
            .iter()
            .any(|(t, b)| !b.tage.is_empty() && self.im_umfang(*t, umfang))
            || self.funde.iter().any(|f| match umfang {
                Umfang::Alles => !f
                    .fach
                    .as_deref()
                    .is_some_and(|id| self.pausierte.contains(id)),
                Umfang::Fach(i) => f.fach.as_deref() == Some(i),
                Umfang::Probe(_) => true,
            })
    }
}

/// The tasks of an exam kept back, unless a mock exam of it was handed in: until then nothing
/// may lead there, it would show what the exam asks.
pub(crate) fn zurueckgehalten(pruefungen: &[Pruefung], abgegeben: &BTreeSet<Id>) -> BTreeSet<Id> {
    pruefungen
        .iter()
        .filter(|p| p.unberuehrt && !abgegeben.contains(&p.id))
        .flat_map(|p| &p.teilaufgaben)
        .flat_map(|t| &t.lektionen)
        .filter_map(|l| l.parse().ok())
        .collect()
}

/// The lessons of exams kept back, as long as no mock exam of them was handed in. The tutor must
/// not find them either, or a search would show what such an exam asks.
pub fn zurueckgehaltene_lektionen(vault: &Vault) -> Result<BTreeSet<Id>> {
    // Every lesson list asks this: the logs are read only if an untouched exam names a lesson.
    if zurueckgehalten(&pruefungsdateien(vault)?, &BTreeSet::new()).is_empty() {
        return Ok(BTreeSet::new());
    }
    let gelesen = Gelesen::laden_mit(vault, Sicht::Alles)?;
    Ok(zurueckgehalten(&gelesen.pruefungen, &abgegeben(&gelesen)))
}

/// The exams kept back themselves, by the same rule: until a mock exam of them was handed in.
pub fn zurueckgehaltene_pruefungen(vault: &Vault) -> Result<BTreeSet<Id>> {
    if !pruefungsdateien(vault)?.iter().any(|p| p.unberuehrt) {
        return Ok(BTreeSet::new());
    }
    let gelesen = Gelesen::laden_mit(vault, Sicht::Alles)?;
    let abgegeben = abgegeben(&gelesen);
    Ok(gelesen
        .pruefungen
        .iter()
        .filter(|p| p.unberuehrt && !abgegeben.contains(&p.id))
        .map(|p| p.id)
        .collect())
}

/// Exams of which a mock exam was handed in: they are no longer kept back.
fn abgegeben(gelesen: &Gelesen) -> BTreeSet<Id> {
    probepruefung::probe_ids(&gelesen.sitzungen.events)
        .into_iter()
        .filter(|(probe, _, _)| {
            probepruefung::stand(&gelesen.sitzungen.events, *probe, None)
                .is_some_and(|s| s.phase == probepruefung::Phase::Abgegeben)
        })
        .map(|(_, pruefung, _)| pruefung)
        .collect()
}

/// Local PDFs of held-back exam files (`faecher/*/pruefungen/*.md` with `unberuehrt`/`aufgespart`),
/// without Cortex-level `aufgespart` entries. Used by [`crate::cortex::durchsehen`] so the user
/// can still toggle the `aufgespart` switch in the Cortex setup UI.
pub(crate) fn zurueckgehaltene_pruefungs_pdfs(vault: &Vault) -> Result<BTreeSet<String>> {
    let pdfs = |p: &Pruefung| -> Vec<String> {
        p.link
            .iter()
            .chain(p.teilaufgaben.iter().filter_map(|t| t.link.as_ref()))
            .filter_map(|l| crate::pdf::verweis(l))
            .map(|v| v.datei.to_lowercase())
            .collect()
    };
    if !pruefungsdateien(vault)?
        .iter()
        .any(|p| p.unberuehrt && !pdfs(p).is_empty())
    {
        return Ok(BTreeSet::new());
    }
    let gelesen = Gelesen::laden_mit(vault, Sicht::Alles)?;
    let abgegeben = abgegeben(&gelesen);
    Ok(gelesen
        .pruefungen
        .iter()
        .filter(|p| p.unberuehrt && !abgegeben.contains(&p.id))
        .flat_map(pdfs)
        .collect())
}

/// The local PDFs (`link` of the exam and of its parts) of exams kept back, plus all files marked
/// `aufgespart` in any Cortex (`cortexe/*.md`), lower case: the PDF shows the tasks as much as the
/// lessons do. Like [`ist_zurueckgehalten`] it reads the logs only if an untouched exam names a
/// PDF at all.
pub fn zurueckgehaltene_pdfs(vault: &Vault) -> Result<BTreeSet<String>> {
    let mut gesperrt = zurueckgehaltene_pruefungs_pdfs(vault)?;
    gesperrt.extend(crate::cortex::aufgesparte_pdfs(vault)?);
    Ok(gesperrt)
}

/// Is `quelle` (a name or a path below a PDF folder) one of [`zurueckgehaltene_pdfs`]? By its
/// file name: a copy of the exam in a Drive folder is the same exam.
pub fn pdf_verdeckt(verdeckt: &BTreeSet<String>, quelle: &str) -> bool {
    verdeckt.contains(&crate::pdf::name_von(quelle).to_lowercase())
}

/// Only the exam files of all subjects, without the logs.
fn pruefungsdateien(vault: &Vault) -> Result<Vec<Pruefung>> {
    let mut pruefungen = Vec::new();
    let faecher = match std::fs::read_dir(vault.path("faecher")) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(pruefungen),
        Err(e) => return Err(crate::error::io(vault.path("faecher"))(e)),
    };
    for f in faecher.filter_map(|e| e.ok()) {
        // Same as the full read: an unreadable exam folder must not cost the answer.
        if let Ok((p, _)) = altpruefung::lade_fach(&f.path()) {
            pruefungen.extend(p);
        }
    }
    Ok(pruefungen)
}

/// [`zurueckgehaltene_lektionen`] for one lesson, cheap enough for every turn: it reads only the
/// exam files, and the logs only if an untouched exam names the lesson.
pub fn ist_zurueckgehalten(vault: &Vault, lektion: Id) -> Result<bool> {
    let pruefungen = pruefungsdateien(vault)?;
    if !zurueckgehalten(&pruefungen, &BTreeSet::new()).contains(&lektion) {
        return Ok(false);
    }
    Ok(zurueckgehaltene_lektionen(vault)?.contains(&lektion))
}

/// Weaknesses, next steps and the order of practice of one subject, or of everything.
pub fn lage(vault: &Vault, jetzt: DateTime<FixedOffset>, fach: Option<&str>) -> Result<SteuerLage> {
    let umfang = fach.map_or(Umfang::Alles, Umfang::Fach);
    Bild::aufbauen(vault, jetzt)?.lage(vault, umfang)
}

/// The topics of [`lage`] for everything whose open weakness is a gap in understanding. The
/// pre-lesson table asks for exactly this set on every call, so it skips what `lage` adds for
/// the learner (tasks, next steps, reasons), and takes the brain and the logs the table has read.
pub(crate) fn verstaendnis_themen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    gehirn: &Gehirn,
    gelesen: &Gelesen,
) -> Result<BTreeSet<Id>> {
    let bild = Bild::aufbauen_mit(vault, jetzt, gehirn.clone(), gelesen)?;
    Ok(bild
        .befunde()
        .iter()
        .filter(|b| bild.im_umfang(b.thema, Umfang::Alles))
        .filter(|b| bild.hakt(b.thema) == Hakt::Verstaendnis)
        .map(|b| b.thema)
        .collect())
}

/// What one mock exam found: only the topics of its parts that stumbled.
pub fn nach_probe(vault: &Vault, jetzt: DateTime<FixedOffset>, probe: Id) -> Result<SteuerLage> {
    Bild::aufbauen(vault, jetzt)?.lage(vault, Umfang::Probe(probe))
}

/// Topics with an open weakness, written as the overview writes them. The cards ask for this on
/// every read, so it takes a day: the calculation looks at nothing finer anyway.
pub fn schwache_themen(vault: &Vault, heute: NaiveDate) -> Result<BTreeSet<String>> {
    let schwach = crate::stand::gemerkt(vault, "schwache-themen", heute, || {
        let mittag = heute.and_hms_opt(12, 0, 0).unwrap_or_default();
        Ok(Bild::aufbauen(vault, mittag.and_utc().fixed_offset())?.schwache())
    })?;
    Ok((*schwach).clone())
}

#[cfg(test)]
mod tests;
