//! Guided tutor sessions (`docs/TUTOR.md`, PLAN §5): teaching (probe → plan →
//! steps of predict, explain, check), practice, going along with a task the learner
//! brings and questions on a source, on their own next to the lessons.
//!
//! A session is nothing but events in `sitzungen/`: every action appends one and
//! the state is rebuilt from them, so it can be continued on any device and nothing
//! is stored twice. The strictness lives here, not in the prompt: the model can
//! only ask. Whether a turn is due, whether a hint or the solution may open and what
//! goes into the model's context are decided by this state machine.
//!
//! The network stays out (see `lern-ki-http`), so all of this runs offline, and
//! nothing here touches a lesson, a card, or the levels C/H/A: the events carry the
//! prefix `tutor_`, which no reader of progress knows.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::ki::{self, Aufruf, KiFehler, TutorKern, Werkzeugergebnis};
use crate::log::{self, Event};
use crate::{Id, Vault};

mod anleitung;
mod beleg;
mod eintrag;
pub mod erfahrungen;
mod frei;
mod gehirnbild;
pub(crate) mod inhalte;
mod knoten;
mod live_zug;
mod seite;
mod uebung;
pub mod zeiten;
mod zug;

pub use anleitung::{
    anleitung, anleitung_fuer_cortex, profil, tutor_brain_uebersicht, Anleitung, AnleitungTeil,
    HauptBrainUebersicht, NutzerGedaechtnisUebersicht, TutorBrainSchichten, TutorBrainUebersicht,
    HAUPT_BRAIN_MODULE, MODI as ANLEITUNG_MODI, PROFIL,
};
pub use beleg::{
    melden as beleg_melden, pruefe as beleg_pruefen, zurueck as beleg_zurueck,
    zurueck_pruefe as beleg_zurueck_pruefen, Beleg,
};
pub use eintrag::{eintragen, eintragen_als, pruefe as eintrag_pruefen, EinPunkt, Eintrag};
pub use frei::{
    chat_loeschen, erste_kachel, summe_opt, Aufrufzeit, ChatAustausch, FreiChat, Messung,
    Rundenzeit, Werkzeugdauer,
};
pub use gehirnbild::{
    gehirnbild, TutorGehirnbild, TutorHaken, TutorKnotenZeile, TutorMaterial, TutorThemaZeile,
    TutorUebungZeile,
};
pub use inhalte::{finde, TutorTreffer, MAX_KONTEXT_ZEICHEN, MAX_TREFFER};
pub use knoten::{last_min, MAX_VORSCHLAEGE};
pub use live_zug::LiveZug;
pub use uebung::{helfen, stellen, Geholfen, Gestellt, Helfen, HilfeArt, Stellen};
pub use zug::{Ablage, Runde2, Werkzeugwirkung, Zugart, Zugplan};

/// Log folder; shared with the lessons, kept apart by the `art` prefix.
const ORDNER: &str = "sitzungen";

/// Questions of the probe before the plan is due.
pub const MAX_PROBE: usize = 3;
pub const MIN_PLAN_SCHRITTE: usize = 2;
pub const MAX_PLAN_SCHRITTE: usize = 6;
/// The hint ladder has three rungs, also for tasks from the vault with more.
pub const MAX_HINWEISE: usize = 3;
const MAX_THEMA_ZEICHEN: usize = 300;
/// What fits a sheet of paper; a whole script belongs into a source.
const MAX_AUFGABE_ZEICHEN: usize = 8000;

/// Wording is German because the app shows these messages as they are.
#[derive(Debug, thiserror::Error)]
pub enum GefuehrtFehler {
    #[error("Sag kurz, was du lernen willst.")]
    LeeresThema,
    #[error("Das Feld ist leer.")]
    LeereEingabe,
    #[error("Diese Sitzung gibt es nicht.")]
    Unbekannt,
    /// A rule of the session refused the action.
    #[error("{0}")]
    Gesperrt(String),
    #[error(transparent)]
    Ki(#[from] KiFehler),
    #[error(transparent)]
    Kern(#[from] crate::Error),
}

pub type Result<T> = std::result::Result<T, GefuehrtFehler>;

fn gesperrt<T>(text: &str) -> Result<T> {
    Err(GefuehrtFehler::Gesperrt(text.to_string()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorModus.ts"))]
pub enum TutorModus {
    Lehren,
    Ueben,
    /// The learner brings a task and works on it, the tutor goes along.
    Begleiten,
    /// Questions on one source, answered from its pages with page numbers.
    Quelle,
    /// A free chat kept for later. Written by `frei`, never started or continued as a session.
    Frei,
    /// A session held outside the app (Claude.ai over the MCP bridge) and entered afterwards
    /// by [`eintragen`]. Already over when it is written; nothing continues it.
    Extern,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorPhase.ts"))]
pub enum TutorPhase {
    Probe,
    Plan,
    Schritt,
    /// All steps are through; only the closing is left.
    Rueckblick,
    /// Working on tasks, in `ueben` and in `begleiten`.
    Ueben,
    /// Questions on a source.
    Frage,
    Ende,
}

/// The cycle of one step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorTeil.ts"))]
pub enum TutorTeil {
    Vorhersagen,
    Erklaeren,
    Pruefen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorRolle.ts"))]
pub enum TutorRolle {
    Lernender,
    Tutor,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorNachricht.ts"))]
pub struct TutorNachricht {
    pub rolle: TutorRolle,
    pub text: String,
    pub sicherheit: Option<u8>,
    pub weiss_nicht: bool,
    /// Pages of the source the answer rests on, checked against what the code showed the
    /// model. Empty everywhere but in questions on a source.
    pub seiten: Vec<u32>,
    /// Model that produced this answer (0.8, G1/S1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub modell: Option<String>,
    /// Thinking effort of this answer (0.8, G1/S1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub aufwand: Option<String>,
    /// The model the connection reported for this answer (MA2); empty when it reported none, so a
    /// line without the field is one from before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gemeldet: Option<String>,
    /// Total duration of the answer in milliseconds (0.8, G1/S1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub dauer_ms: Option<u32>,
    /// Milliseconds until the first token of the answer (0.8, G1/S1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub erstes_wort_ms: Option<u32>,
    /// Number of tool rounds in this answer (0.8, G1/S1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub werkzeug_runden: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorPlanStand.ts"))]
pub enum TutorPlanStand {
    Besucht,
    Aktuell,
    Kommend,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorPlanSchritt.ts"))]
pub struct TutorPlanSchritt {
    pub titel: String,
    pub ziel: String,
    /// Derived from the events, never stored.
    pub stand: TutorPlanStand,
}

/// A task as the learner may see it: the solution and unopened hints are not in here,
/// so no front end can show them early.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorAufgabe.ts"))]
pub struct TutorAufgabe {
    pub id: String,
    pub text: String,
    /// `vault` or `tutor`.
    pub quelle: String,
    /// `false` for tasks the tutor made up: nobody checked them.
    pub geprueft: bool,
    pub versuche: u32,
    pub hinweise: Vec<String>,
    /// Rungs of the ladder in total.
    pub hinweise_gesamt: u32,
    pub hinweis_moeglich: bool,
    /// The next rung exists nowhere yet: asking for it is a paid call of the tutor.
    pub hinweis_live: bool,
    /// `None` until the solution was opened.
    pub loesung: Option<String>,
    pub loesung_moeglich: bool,
    /// There is no fixed solution: asking for it is a paid call, and nobody checked the result.
    pub loesung_live: bool,
    pub loesung_vom_tutor: bool,
    /// `richtig`, `teilweise` or `falsch`, as the tutor judged the attempt.
    pub bewertung: Option<String>,
    pub abgeschlossen: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorVorschlag.ts"))]
pub struct TutorVorschlag {
    pub titel: String,
    /// Path in the vault, below `eingang/knoten/`.
    pub pfad: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorQuelle.ts"))]
pub struct TutorQuelle {
    pub id: String,
    pub titel: String,
}

/// Something from the vault the tutor offered as a button; nothing opens before the click.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorAngebot.ts"))]
pub struct TutorAngebot {
    /// `applet` or `bild`.
    pub art: String,
    /// Key of the applet or path of the image below `anhang/`.
    pub ziel: String,
    pub titel: String,
    /// Messages before the offer: where it stands in the conversation.
    pub nach: u32,
}

/// The page a session left in the notes.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorSeite.ts"))]
pub struct TutorSeite {
    pub id: String,
    pub titel: String,
}

/// The source of a session, as far as the view needs it to open a page.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorPdf.ts"))]
pub struct TutorPdf {
    pub id: String,
    pub titel: String,
    /// File name; empty if the object names none.
    pub datei: String,
}

/// Everything the session view draws. Holds no answer key.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorAnsicht.ts"))]
pub struct TutorAnsicht {
    pub id: String,
    pub thema: String,
    pub modus: TutorModus,
    /// Optional connection ID chosen when the session was started.
    pub verbindung: Option<String>,
    pub modell: String,
    pub aufwand: String,
    pub phase: TutorPhase,
    /// Only in the phase `schritt`.
    pub teil: Option<TutorTeil>,
    pub plan: Vec<TutorPlanSchritt>,
    pub nachrichten: Vec<TutorNachricht>,
    /// The task being worked on, or the last one until the next is asked for.
    pub aufgabe: Option<TutorAufgabe>,
    /// Tasks from the vault not used in this session yet.
    pub vault_aufgaben: u32,
    /// Now the tutor would answer, but only on an explicit action of the learner.
    pub zug_offen: bool,
    pub eingabe_moeglich: bool,
    pub kernaussage: Option<String>,
    pub vorschlaege: Vec<TutorVorschlag>,
    pub vorschlaege_moeglich: bool,
    /// Lessons of the vault used as context; they stay unchanged.
    pub quellen: Vec<TutorQuelle>,
    pub kosten_usd: f64,
    pub angebote: Vec<TutorAngebot>,
    /// The page of this session in the notes, once there is one.
    pub seite: Option<TutorSeite>,
    pub seite_moeglich: bool,
    /// Minutes of repetition in the first month that all possible proposals would add.
    pub last_moeglich_min: u32,
    /// The same for the proposals that are in the inbox.
    pub last_vorschlaege_min: u32,
    pub pdf: Option<TutorPdf>,
}

/// What the learner can do without the model. Every variant writes one event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorAktion.ts"))]
pub enum TutorAktion {
    Eingabe {
        text: String,
        sicherheit: Option<u8>,
        weiss_nicht: bool,
    },
    PlanOk,
    VaultAufgabe,
    /// A task the learner brings. A solution they have stays hidden until their attempt.
    EigeneAufgabe {
        text: String,
        loesung: Option<String>,
    },
    Versuch {
        text: String,
        sicherheit: Option<u8>,
        weiss_nicht: bool,
    },
    Hinweis,
    Loesung,
    Beenden {
        kernaussage: String,
    },
}

/// One line of the list of earlier sessions.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorSitzungZeile.ts"))]
pub struct TutorSitzungZeile {
    pub id: String,
    pub thema: String,
    pub modus: TutorModus,
    /// `t` of the latest event, as written in the log.
    pub zuletzt: String,
    pub beendet: bool,
    pub kernaussage: Option<String>,
    pub kosten_usd: f64,
}

/// What the tutor sessions add up to. A count of its own: it changes no level
/// C/H/A and no card.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorFortschritt.ts"))]
pub struct TutorFortschritt {
    pub sitzungen: u32,
    pub beendet: u32,
    pub schritte_verstanden: u32,
    pub aufgaben: u32,
    pub aufgaben_richtig: u32,
}

/// What a new session needs.
#[derive(Debug, Clone, PartialEq)]
pub struct Start {
    pub thema: String,
    pub modus: TutorModus,
    /// Optional connection ID chosen for this session; `None` follows `tutoren.gefuehrt`.
    pub verbindung: Option<String>,
    pub modell: String,
    pub aufwand: String,
    /// Lessons of the vault to use as context and as source of tasks.
    pub lektionen: Vec<Id>,
    /// The source of a session on one (`TutorModus::Quelle`).
    pub quelle: Option<Id>,
}

#[derive(Debug, Clone, PartialEq)]
struct Aufgabe {
    id: String,
    text: String,
    loesung: String,
    hinweise: Vec<String>,
    quelle: String,
    geprueft: bool,
    /// Where a task from the vault came from: lesson and step.
    herkunft: Option<(String, String)>,
    versuche: u32,
    offene_hinweise: usize,
    loesung_offen: bool,
    bewertung: Option<String>,
    /// Rungs and solution the task lacks may come from the tutor (`begleiten`).
    live: bool,
    loesung_vom_tutor: bool,
    /// Steps the tutor did for him (`tutor_vorgerechnet`).
    vorgerechnet: u32,
}

impl Aufgabe {
    fn abgeschlossen(&self) -> bool {
        self.loesung_offen || self.bewertung.as_deref() == Some("richtig")
    }

    fn hinweis_moeglich(&self) -> bool {
        self.versuche > 0 && !self.loesung_offen && self.offene_hinweise < self.hinweise.len()
    }

    /// Prepared rungs go first; only what is left of the ladder comes from the tutor.
    fn hinweis_live(&self) -> bool {
        self.live
            && self.versuche > 0
            && !self.abgeschlossen()
            && self.offene_hinweise >= self.hinweise.len()
            && self.hinweise.len() < MAX_HINWEISE
    }

    fn loesung_live(&self) -> bool {
        self.versuche > 0 && !self.loesung_offen && self.loesung.trim().is_empty()
    }

    fn ansicht(&self) -> TutorAufgabe {
        TutorAufgabe {
            id: self.id.clone(),
            text: self.text.clone(),
            quelle: self.quelle.clone(),
            geprueft: self.geprueft,
            versuche: self.versuche,
            hinweise: self.hinweise[..self.offene_hinweise].to_vec(),
            hinweise_gesamt: if self.live {
                MAX_HINWEISE.max(self.hinweise.len()) as u32
            } else {
                self.hinweise.len() as u32
            },
            hinweis_moeglich: self.hinweis_moeglich(),
            hinweis_live: self.hinweis_live(),
            loesung: self.loesung_offen.then(|| self.loesung.clone()),
            loesung_moeglich: self.versuche > 0 && !self.loesung_offen,
            loesung_live: self.loesung_live(),
            loesung_vom_tutor: self.loesung_vom_tutor,
            bewertung: self.bewertung.clone(),
            abgeschlossen: self.abgeschlossen(),
        }
    }
}

/// One session, rebuilt from its events. Holds no lock and no connection: it is
/// loaded for each action and dropped again.
#[derive(Debug, Clone)]
pub struct TutorSitzung {
    vault: Vault,
    id: Id,
    thema: String,
    modus: TutorModus,
    /// Connection ID fixed for this session (`None` on older sessions follows `tutoren.gefuehrt`).
    verbindung: Option<String>,
    modell: String,
    aufwand: String,
    lektionen: Vec<Id>,
    quelle: Option<Id>,
    nachrichten: Vec<TutorNachricht>,
    probe_antworten: usize,
    /// (title, goal); a new plan replaces it as a whole.
    plan: Vec<(String, String)>,
    plan_stand: Option<String>,
    phase: TutorPhase,
    schritt: usize,
    teil: TutorTeil,
    /// The tutor speaks next although the learner said nothing (start of a session
    /// or of a step). It still takes the learner's click.
    faellig: bool,
    aufgaben: Vec<Aufgabe>,
    kernaussage: Option<String>,
    vorschlaege: Vec<TutorVorschlag>,
    angebote: Vec<TutorAngebot>,
    seite: Option<TutorSeite>,
    schritte_verstanden: u32,
    zuletzt: String,
    /// Whiteboard a free chat belongs to (`tutor_start.brett` / `tutor_brett`).
    brett: Option<String>,
    /// A free chat taken out of the list; its lines stay in the log.
    geloescht: bool,
    /// Checks and applies every action, appends nothing (`trocken: true` of the tools).
    trocken: bool,
    /// Started by `aufgabe_stellen` (`von: "werkzeug"`): its tutor answers in the conversation.
    werkzeug: bool,
}

fn text_von(e: &Event, k: &str) -> String {
    e.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}

fn sicherheit_von(e: &Event) -> Option<u8> {
    e.get("sicherheit")
        .and_then(Value::as_u64)
        .and_then(|s| u8::try_from(s).ok())
}

fn pruefe_sicherheit(s: Option<u8>) -> Result<()> {
    if s.is_some_and(|s| s > 100) {
        return gesperrt("Die Sicherheit liegt zwischen 0 und 100.");
    }
    Ok(())
}

fn pruefe_nicht_verdeckt(vault: &Vault, lektionen: &[Id], quelle: Option<Id>) -> Result<()> {
    if !lektionen.is_empty() {
        let verborgen = crate::steuerung::zurueckgehaltene_lektionen(vault)?;
        if lektionen.iter().any(|l| verborgen.contains(l)) {
            return gesperrt("Diese Lektion gehört zu einer zurückgehaltenen Prüfung.");
        }
    }
    if let Some(q) = quelle {
        let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(vault)?;
        if crate::objekte::find(vault, q)?
            .filter(|o| o.doc.get_str("typ") == Some(crate::objekte::Typ::Quelle.as_str()))
            .and_then(|o| o.doc.get_str("datei").map(str::to_string))
            .is_some_and(|d| crate::steuerung::pdf_verdeckt(&verdeckt, &d))
        {
            return gesperrt("Diese Quelle gehört zu einer zurückgehaltenen Prüfung.");
        }
    }
    Ok(())
}

impl TutorSitzung {
    /// Writes the start event; no model call happens here.
    pub fn starte(vault: &Vault, start: Start) -> Result<Self> {
        Self::starte_mit(vault, start, false, false)
    }

    fn starte_mit(vault: &Vault, start: Start, trocken: bool, werkzeug: bool) -> Result<Self> {
        let thema = start.thema.trim().to_string();
        if thema.is_empty() {
            return Err(GefuehrtFehler::LeeresThema);
        }
        if thema.chars().count() > MAX_THEMA_ZEICHEN {
            return gesperrt("Das Thema ist zu lang. Ein Satz reicht.");
        }
        if start.modus == TutorModus::Frei {
            return gesperrt("Ein freier Chat beginnt mit der ersten Frage.");
        }
        if start.modus == TutorModus::Extern {
            return gesperrt("Eine Sitzung außerhalb der App wird nur nachträglich eingetragen.");
        }
        ki::geraet(vault)?;
        pruefe_nicht_verdeckt(vault, &start.lektionen, start.quelle)?;
        let mut s = Self::leer(vault, Id::new());
        s.trocken = trocken;
        if start.modus == TutorModus::Quelle {
            let Some(q) = start.quelle else {
                return gesperrt("Wähl zuerst die Quelle aus.");
            };
            if crate::quelltext::seiten(vault, q)?.is_empty() {
                return gesperrt("Von dieser Quelle gibt es noch keinen Text.");
            }
        }
        let lektionen: Vec<String> = start.lektionen.iter().map(Id::to_string).collect();
        let mut felder = json!({
            "thema": thema,
            "modus": start.modus,
            "modell": start.modell,
            "aufwand": start.aufwand,
            "lektionen": lektionen,
        });
        if let Some(v) = start.verbindung.as_deref().filter(|s| !s.is_empty()) {
            felder["verbindung"] = v.into();
        }
        if let Some(q) = start.quelle {
            felder["quelle"] = q.to_string().into();
        }
        if werkzeug {
            felder["von"] = "werkzeug".into();
        }
        s.schreibe("tutor_start", felder)?;
        Ok(s)
    }

    /// Rebuilds a guided session from the logs of all devices. A free chat counts as unknown here:
    /// everything a guided session can do, paid turns included, ends at this door.
    pub fn lade(vault: &Vault, id: Id) -> Result<Self> {
        let s = Self::lies(vault, id)?;
        if s.modus == TutorModus::Frei {
            return Err(GefuehrtFehler::Unbekannt);
        }
        pruefe_nicht_verdeckt(vault, &s.lektionen, s.quelle)?;
        Ok(s)
    }

    fn lies(vault: &Vault, id: Id) -> Result<Self> {
        let kennung = id.to_string();
        let gelesen = log::read_shared(&vault.path(ORDNER))?;
        let mut s = Self::leer(vault, id);
        let mut gefunden = false;
        for e in gelesen
            .events
            .iter()
            .filter(|e| e.get("sitzung").and_then(Value::as_str) == Some(kennung.as_str()))
        {
            gefunden |= e.get("art").and_then(Value::as_str) == Some("tutor_start");
            s.anwenden(e);
        }
        if !gefunden {
            return Err(GefuehrtFehler::Unbekannt);
        }
        Ok(s)
    }

    fn leer(vault: &Vault, id: Id) -> Self {
        TutorSitzung {
            vault: vault.clone(),
            id,
            thema: String::new(),
            modus: TutorModus::Lehren,
            verbindung: None,
            modell: String::new(),
            aufwand: String::new(),
            lektionen: Vec::new(),
            quelle: None,
            nachrichten: Vec::new(),
            probe_antworten: 0,
            plan: Vec::new(),
            plan_stand: None,
            phase: TutorPhase::Probe,
            schritt: 0,
            teil: TutorTeil::Vorhersagen,
            faellig: false,
            aufgaben: Vec::new(),
            kernaussage: None,
            vorschlaege: Vec::new(),
            angebote: Vec::new(),
            seite: None,
            schritte_verstanden: 0,
            zuletzt: String::new(),
            brett: None,
            geloescht: false,
            trocken: false,
            werkzeug: false,
        }
    }

    pub fn id(&self) -> Id {
        self.id
    }

    pub fn vault(&self) -> &Vault {
        &self.vault
    }

    pub fn verbindung(&self) -> Option<&str> {
        self.verbindung.as_deref()
    }

    pub fn modell(&self) -> &str {
        &self.modell
    }

    pub fn aufwand(&self) -> &str {
        &self.aufwand
    }

    /// What the brain says about this session, as the model gets it.
    pub fn gehirnbild(&self) -> Result<TutorGehirnbild> {
        let jetzt = chrono::Local::now().fixed_offset();
        Ok(gehirnbild(
            &self.vault,
            &self.thema,
            &self.lektionen,
            jetzt,
        )?)
    }

    /// Appends one event and applies it, so log and state cannot drift apart.
    fn schreibe(&mut self, art: &str, felder: Value) -> Result<()> {
        let Value::Object(mut e) = felder else {
            unreachable!("events are built as objects");
        };
        e.insert("art".into(), art.into());
        e.insert("sitzung".into(), self.id.to_string().into());
        let geraet = ki::geraet(&self.vault)?;
        if !self.trocken {
            log::append(&self.vault.path(ORDNER), &geraet, e.clone())?;
        }
        self.anwenden(&e);
        Ok(())
    }

    /// The one place that decides what an event means; the same for live actions
    /// and for rebuilding, so a continued session is the session that was left.
    fn anwenden(&mut self, e: &Event) {
        if let Some(t) = e.get("t").and_then(Value::as_str) {
            self.zuletzt = t.to_string();
        }
        match e.get("art").and_then(Value::as_str).unwrap_or("") {
            "tutor_start" => {
                self.thema = text_von(e, "thema");
                self.modus = match e.get("modus").and_then(Value::as_str) {
                    Some("ueben") => TutorModus::Ueben,
                    Some("begleiten") => TutorModus::Begleiten,
                    Some("quelle") => TutorModus::Quelle,
                    Some("frei") => TutorModus::Frei,
                    Some("extern") => TutorModus::Extern,
                    _ => TutorModus::Lehren,
                };
                self.verbindung = e
                    .get("verbindung")
                    .and_then(Value::as_str)
                    .filter(|v| !v.is_empty())
                    .map(str::to_string);
                self.modell = text_von(e, "modell");
                self.aufwand = text_von(e, "aufwand");
                self.lektionen = e
                    .get("lektionen")
                    .and_then(Value::as_array)
                    .map(|l| l.iter().filter_map(|v| v.as_str()?.parse().ok()).collect())
                    .unwrap_or_default();
                self.quelle = e
                    .get("quelle")
                    .and_then(Value::as_str)
                    .and_then(|q| q.parse().ok());
                self.brett = e.get("brett").and_then(Value::as_str).map(str::to_string);
                self.phase = match self.modus {
                    TutorModus::Lehren => TutorPhase::Probe,
                    TutorModus::Ueben | TutorModus::Begleiten => TutorPhase::Ueben,
                    TutorModus::Quelle | TutorModus::Frei => TutorPhase::Frage,
                    TutorModus::Extern => TutorPhase::Ende,
                };
                self.faellig = self.modus == TutorModus::Lehren;
                self.werkzeug = text_von(e, "von") == "werkzeug";
            }
            "tutor_nachricht" => {
                // The last word counts: another device went on with a chat deleted here.
                self.geloescht = false;
                let rolle = if text_von(e, "rolle") == "tutor" {
                    TutorRolle::Tutor
                } else {
                    TutorRolle::Lernender
                };
                let zahl = |k: &str| {
                    e.get(k)
                        .and_then(Value::as_u64)
                        .and_then(|n| u32::try_from(n).ok())
                };
                self.nachrichten.push(TutorNachricht {
                    rolle,
                    text: text_von(e, "text"),
                    sicherheit: sicherheit_von(e),
                    weiss_nicht: e.get("weiss_nicht").and_then(Value::as_bool) == Some(true),
                    seiten: e
                        .get("seiten")
                        .and_then(Value::as_array)
                        .map(|l| {
                            l.iter()
                                .filter_map(Value::as_u64)
                                .filter_map(|s| u32::try_from(s).ok())
                                .collect()
                        })
                        .unwrap_or_default(),
                    modell: e.get("modell").and_then(Value::as_str).map(str::to_string),
                    aufwand: e.get("aufwand").and_then(Value::as_str).map(str::to_string),
                    gemeldet: e
                        .get("gemeldet")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    dauer_ms: zahl("dauer_ms"),
                    erstes_wort_ms: zahl("erstes_wort_ms"),
                    werkzeug_runden: zahl("werkzeug_runden"),
                });
                match (self.phase, rolle, self.teil) {
                    (TutorPhase::Probe, TutorRolle::Lernender, _) => self.probe_antworten += 1,
                    (TutorPhase::Schritt, TutorRolle::Lernender, TutorTeil::Vorhersagen) => {
                        self.teil = TutorTeil::Erklaeren;
                    }
                    (TutorPhase::Schritt, TutorRolle::Tutor, TutorTeil::Erklaeren) => {
                        self.teil = TutorTeil::Pruefen;
                    }
                    _ => {}
                }
                if rolle == TutorRolle::Tutor {
                    self.faellig = false;
                }
            }
            "tutor_plan" => {
                self.plan = e
                    .get("schritte")
                    .and_then(Value::as_array)
                    .map(|l| {
                        l.iter()
                            .map(|s| {
                                let feld = |k: &str| s[k].as_str().unwrap_or("").to_string();
                                (feld("titel"), feld("ziel"))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if let Some(stand) = e.get("stand").and_then(Value::as_str) {
                    self.plan_stand = Some(stand.to_string());
                }
                if self.phase == TutorPhase::Probe {
                    self.phase = TutorPhase::Plan;
                }
            }
            "tutor_plan_ok" if self.phase == TutorPhase::Plan => {
                self.phase = TutorPhase::Schritt;
                self.schritt = 0;
                self.teil = TutorTeil::Vorhersagen;
                self.faellig = true;
            }
            "tutor_schritt_fertig" if self.phase == TutorPhase::Schritt => {
                self.schritte_verstanden += 1;
                self.schritt += 1;
                self.teil = TutorTeil::Vorhersagen;
                if self.schritt >= self.plan.len() {
                    self.phase = TutorPhase::Rueckblick;
                } else {
                    self.faellig = true;
                }
            }
            "tutor_aufgabe" => {
                let herkunft = match (e.get("lektion"), e.get("schritt")) {
                    (Some(Value::String(l)), Some(Value::String(s))) => {
                        Some((l.clone(), s.clone()))
                    }
                    _ => None,
                };
                self.aufgaben.push(Aufgabe {
                    id: text_von(e, "aufgabe"),
                    text: text_von(e, "text"),
                    loesung: text_von(e, "loesung"),
                    hinweise: e
                        .get("hinweise")
                        .and_then(Value::as_array)
                        .map(|l| {
                            l.iter()
                                .filter_map(Value::as_str)
                                .map(str::to_string)
                                .take(MAX_HINWEISE)
                                .collect()
                        })
                        .unwrap_or_default(),
                    quelle: text_von(e, "quelle"),
                    geprueft: e.get("geprueft").and_then(Value::as_bool) == Some(true),
                    herkunft,
                    versuche: 0,
                    offene_hinweise: 0,
                    loesung_offen: false,
                    bewertung: None,
                    live: self.modus == TutorModus::Begleiten,
                    loesung_vom_tutor: false,
                    vorgerechnet: 0,
                });
            }
            "tutor_versuch" => {
                let weiss_nicht = e.get("weiss_nicht").and_then(Value::as_bool) == Some(true);
                if let Some(a) = self.aufgabe_von(e) {
                    a.versuche += 1;
                }
                // "Weiß ich nicht" counts as an attempt and costs no call.
                if !weiss_nicht {
                    self.nachrichten.push(TutorNachricht {
                        rolle: TutorRolle::Lernender,
                        text: text_von(e, "text"),
                        sicherheit: sicherheit_von(e),
                        weiss_nicht: false,
                        seiten: Vec::new(),
                        modell: None,
                        aufwand: None,
                        gemeldet: None,
                        dauer_ms: None,
                        erstes_wort_ms: None,
                        werkzeug_runden: None,
                    });
                }
            }
            "tutor_hinweis" => {
                // A rung from the tutor brings its text along; a prepared one is only opened.
                let text = e.get("text").and_then(Value::as_str).map(str::to_string);
                if let Some(a) = self.aufgabe_von(e) {
                    if let Some(t) = text.filter(|_| a.hinweise.len() < MAX_HINWEISE) {
                        a.hinweise.push(t);
                    }
                    a.offene_hinweise = (a.offene_hinweise + 1).min(a.hinweise.len());
                }
            }
            "tutor_loesung" => {
                let text = e.get("text").and_then(Value::as_str).map(str::to_string);
                if let Some(a) = self.aufgabe_von(e) {
                    a.loesung_offen = true;
                    if let Some(t) = text {
                        a.loesung = t;
                        a.loesung_vom_tutor = true;
                    }
                }
            }
            "tutor_vorgerechnet" => {
                if let Some(a) = self.aufgabe_von(e) {
                    a.vorgerechnet += 1;
                }
            }
            "tutor_bewertung" => {
                let ergebnis = text_von(e, "ergebnis");
                if let Some(a) = self.aufgabe_von(e) {
                    a.bewertung = Some(ergebnis);
                }
            }
            "tutor_ende" => {
                self.kernaussage = Some(text_von(e, "kernaussage"));
                self.phase = TutorPhase::Ende;
                self.faellig = false;
            }
            "tutor_vorschlaege" => {
                self.vorschlaege = e
                    .get("knoten")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
            }
            "tutor_angebot" => {
                let ziel = text_von(e, "ziel");
                if !self.angebote.iter().any(|a| a.ziel == ziel) {
                    self.angebote.push(TutorAngebot {
                        art: text_von(e, "angebot"),
                        ziel,
                        titel: text_von(e, "titel"),
                        nach: self.nachrichten.len() as u32,
                    });
                }
            }
            "tutor_seite" => {
                self.seite = Some(TutorSeite {
                    id: text_von(e, "notiz"),
                    titel: text_von(e, "titel"),
                });
            }
            "tutor_brett" => {
                if let Some(b) = e.get("brett").and_then(Value::as_str) {
                    self.brett = Some(b.to_string());
                }
            }
            "tutor_geloescht" => self.geloescht = true,
            // `tutor` (a paid call) and anything a newer version writes.
            _ => {}
        }
    }

    fn aufgabe_von(&mut self, e: &Event) -> Option<&mut Aufgabe> {
        let id = text_von(e, "aufgabe");
        self.aufgaben.iter_mut().find(|a| a.id == id)
    }

    fn aktuelle_aufgabe(&self) -> Option<&Aufgabe> {
        self.aufgaben.last()
    }

    fn offene_aufgabe(&self) -> Option<&Aufgabe> {
        self.aktuelle_aufgabe().filter(|a| !a.abgeschlossen())
    }

    /// The tutor would answer now. Nothing calls it by itself: this only tells the
    /// front end what the learner's next click does.
    pub fn zug_offen(&self) -> bool {
        // A tool's session: the tutor already answered in the conversation (decision 14).
        if self.werkzeug || matches!(self.phase, TutorPhase::Ende | TutorPhase::Rueckblick) {
            return false;
        }
        self.faellig
            || self
                .nachrichten
                .last()
                .is_some_and(|n| n.rolle == TutorRolle::Lernender)
    }

    fn eingabe_moeglich(&self) -> bool {
        matches!(
            self.phase,
            TutorPhase::Probe | TutorPhase::Plan | TutorPhase::Schritt | TutorPhase::Frage
        ) && !self.zug_offen()
    }

    /// Applies one action of the learner. Never calls the model; what follows is
    /// the learner's own click (`Zugart`).
    pub fn aktion(&mut self, aktion: TutorAktion) -> Result<()> {
        match aktion {
            TutorAktion::Eingabe {
                text,
                sicherheit,
                weiss_nicht,
            } => self.eingabe(&text, sicherheit, weiss_nicht),
            TutorAktion::PlanOk => {
                if self.phase != TutorPhase::Plan || self.zug_offen() {
                    return gesperrt("Gerade gibt es keinen Plan zu bestätigen.");
                }
                self.schreibe("tutor_plan_ok", json!({}))
            }
            TutorAktion::VaultAufgabe => self.aufgabe_aus_vault(),
            TutorAktion::EigeneAufgabe { text, loesung } => {
                self.eigene_aufgabe(&text, loesung.as_deref(), "eigen")
            }
            TutorAktion::Versuch {
                text,
                sicherheit,
                weiss_nicht,
            } => self.versuch(&text, sicherheit, weiss_nicht, true),
            TutorAktion::Hinweis => self.hinweis(),
            TutorAktion::Loesung => self.loesung(),
            TutorAktion::Beenden { kernaussage } => self.beenden(&kernaussage),
        }
    }

    fn eingabe(&mut self, text: &str, sicherheit: Option<u8>, weiss_nicht: bool) -> Result<()> {
        if !self.eingabe_moeglich() {
            return gesperrt(if self.zug_offen() {
                "Erst ist der Tutor an der Reihe."
            } else {
                "In dieser Phase gibt es kein Eingabefeld."
            });
        }
        pruefe_sicherheit(sicherheit)?;
        let text = if weiss_nicht {
            "Weiß ich nicht."
        } else {
            text.trim()
        };
        if text.is_empty() {
            return Err(GefuehrtFehler::LeereEingabe);
        }
        // Before anything is written: a question the source has nothing on stays in the field,
        // and the turn that could only say so is not paid for.
        if self.phase == TutorPhase::Frage && self.quell_seiten(Some(text))?.is_empty() {
            return gesperrt(
                "Dazu finde ich in der Quelle nichts. Versuch es mit Wörtern aus dem Text.",
            );
        }
        let mut felder = json!({"rolle": "lernender", "text": text});
        // A "don't know" says nothing about confidence.
        if let Some(s) = sicherheit.filter(|_| !weiss_nicht) {
            felder["sicherheit"] = s.into();
        }
        if weiss_nicht {
            felder["weiss_nicht"] = true.into();
        }
        self.schreibe("tutor_nachricht", felder)
    }

    fn aufgabe_aus_vault(&mut self) -> Result<()> {
        if self.phase != TutorPhase::Ueben {
            return gesperrt("Aufgaben gibt es nur beim Üben.");
        }
        if self.offene_aufgabe().is_some() {
            return gesperrt("Es ist noch eine Aufgabe offen.");
        }
        let Some(k) = self.freie_aufgaben().into_iter().next() else {
            return gesperrt("Im Vault gibt es dazu keine weitere Aufgabe.");
        };
        self.vault_aufgabe(k)
    }

    /// Copies a step of a lesson in as the task; the checks are the caller's.
    fn vault_aufgabe(&mut self, k: inhalte::Kandidat) -> Result<()> {
        self.schreibe(
            "tutor_aufgabe",
            json!({
                "aufgabe": Id::new().to_string(),
                "text": k.text,
                "loesung": k.loesung,
                "hinweise": k.hinweise,
                "quelle": "vault",
                "geprueft": true,
                "lektion": k.lektion,
                "schritt": k.schritt,
            }),
        )
    }

    /// A task the learner brought (`quelle: "eigen"`) or, from the tools of practice, one the
    /// tutor made up (`"tutor"`). Nobody checked it, and a solution given with it is only used
    /// from the attempt on, like any other.
    fn eigene_aufgabe(&mut self, text: &str, loesung: Option<&str>, quelle: &str) -> Result<()> {
        if self.modus != TutorModus::Begleiten || self.phase != TutorPhase::Ueben {
            return gesperrt("Eigene Aufgaben gibt es beim Begleiten.");
        }
        if self.offene_aufgabe().is_some() {
            return gesperrt("Es ist noch eine Aufgabe offen.");
        }
        let text = text.trim();
        if text.is_empty() {
            return Err(GefuehrtFehler::LeereEingabe);
        }
        if text.chars().count() > MAX_AUFGABE_ZEICHEN {
            return gesperrt("Die Aufgabe ist zu lang. Nimm den Teil, an dem du gerade sitzt.");
        }
        self.schreibe(
            "tutor_aufgabe",
            json!({
                "aufgabe": Id::new().to_string(),
                "text": text,
                "loesung": loesung.unwrap_or("").trim(),
                "hinweise": [],
                "quelle": quelle,
                "geprueft": false,
            }),
        )
    }

    /// Tasks from the vault this session has not used yet.
    fn freie_aufgaben(&self) -> Vec<inhalte::Kandidat> {
        inhalte::kandidaten(&self.vault, &self.lektionen)
            .into_iter()
            .filter(|k| {
                !self.aufgaben.iter().any(|a| {
                    a.herkunft.as_ref() == Some(&(k.lektion.to_string(), k.schritt.clone()))
                })
            })
            .collect()
    }

    /// `zug_pruefen`: in the app the tutor answers between two attempts; in a conversation the
    /// tutor itself carries the attempt in (`gefuehrt::uebung`), so there is no turn to wait for.
    fn versuch(
        &mut self,
        text: &str,
        sicherheit: Option<u8>,
        weiss_nicht: bool,
        zug_pruefen: bool,
    ) -> Result<()> {
        pruefe_sicherheit(sicherheit)?;
        let Some(aufgabe) = self.offene_aufgabe().map(|a| a.id.clone()) else {
            return gesperrt("Gerade ist keine Aufgabe offen.");
        };
        if zug_pruefen && self.zug_offen() {
            return gesperrt("Erst ist der Tutor an der Reihe.");
        }
        let text = text.trim();
        if text.is_empty() && !weiss_nicht {
            return Err(GefuehrtFehler::LeereEingabe);
        }
        let mut felder = json!({"aufgabe": aufgabe, "text": if weiss_nicht { "" } else { text }});
        if let Some(s) = sicherheit.filter(|_| !weiss_nicht) {
            felder["sicherheit"] = s.into();
        }
        if weiss_nicht {
            felder["weiss_nicht"] = true.into();
        }
        self.schreibe("tutor_versuch", felder)
    }

    fn hinweis(&mut self) -> Result<()> {
        let Some(a) = self.aktuelle_aufgabe() else {
            return gesperrt("Gerade ist keine Aufgabe offen.");
        };
        if a.versuche == 0 {
            return gesperrt("Hinweise gibt es erst nach einem eigenen Versuch.");
        }
        if !a.hinweis_moeglich() {
            return gesperrt("Es gibt keinen weiteren Hinweis.");
        }
        let felder = json!({"aufgabe": a.id, "stufe": a.offene_hinweise + 1});
        self.schreibe("tutor_hinweis", felder)
    }

    fn loesung(&mut self) -> Result<()> {
        let Some(a) = self.aktuelle_aufgabe() else {
            return gesperrt("Gerade ist keine Aufgabe offen.");
        };
        if a.versuche == 0 {
            return gesperrt("Die Lösung gibt es erst nach einem eigenen Versuch.");
        }
        if a.loesung_offen {
            return Ok(());
        }
        let felder = json!({"aufgabe": a.id});
        self.schreibe("tutor_loesung", felder)
    }

    fn beenden(&mut self, kernaussage: &str) -> Result<()> {
        if self.phase == TutorPhase::Ende {
            return gesperrt("Diese Sitzung ist schon beendet.");
        }
        let kernaussage = kernaussage.trim();
        if kernaussage.is_empty() {
            return gesperrt("Schreib die Kernaussage in eigenen Worten auf.");
        }
        self.schreibe("tutor_ende", json!({"kernaussage": kernaussage}))
    }

    fn plan_ansicht(&self) -> Vec<TutorPlanSchritt> {
        self.plan
            .iter()
            .enumerate()
            .map(|(i, (titel, ziel))| TutorPlanSchritt {
                titel: titel.clone(),
                ziel: ziel.clone(),
                stand: match self.phase {
                    TutorPhase::Probe | TutorPhase::Plan => TutorPlanStand::Kommend,
                    TutorPhase::Schritt if i == self.schritt => TutorPlanStand::Aktuell,
                    TutorPhase::Schritt if i > self.schritt => TutorPlanStand::Kommend,
                    _ if i < self.schritt => TutorPlanStand::Besucht,
                    _ => TutorPlanStand::Kommend,
                },
            })
            .collect()
    }

    pub fn ansicht(&self) -> Result<TutorAnsicht> {
        Ok(TutorAnsicht {
            id: self.id.to_string(),
            thema: self.thema.clone(),
            modus: self.modus,
            verbindung: self.verbindung.clone(),
            modell: self.modell.clone(),
            aufwand: self.aufwand.clone(),
            phase: self.phase,
            teil: (self.phase == TutorPhase::Schritt).then_some(self.teil),
            plan: self.plan_ansicht(),
            nachrichten: self.nachrichten.clone(),
            aufgabe: self.aktuelle_aufgabe().map(Aufgabe::ansicht),
            vault_aufgaben: if matches!(self.modus, TutorModus::Ueben | TutorModus::Begleiten) {
                self.freie_aufgaben().len() as u32
            } else {
                0
            },
            zug_offen: self.zug_offen(),
            eingabe_moeglich: self.eingabe_moeglich(),
            kernaussage: self.kernaussage.clone(),
            vorschlaege: self.vorschlaege.clone(),
            vorschlaege_moeglich: self.phase == TutorPhase::Ende && self.vorschlaege.is_empty(),
            quellen: inhalte::titel(&self.vault, &self.lektionen),
            kosten_usd: ki::kosten_je_sitzung(&self.vault)?
                .get(&self.id.to_string())
                .copied()
                .unwrap_or(0.0),
            angebote: self.angebote.clone(),
            seite: self.seite.clone(),
            // An outside session has Claude's summary, not the learner's words, and no chat to write from.
            seite_moeglich: self.phase == TutorPhase::Ende
                && self.seite.is_none()
                && self.modus != TutorModus::Extern,
            last_moeglich_min: last_min(MAX_VORSCHLAEGE),
            last_vorschlaege_min: last_min(self.vorschlaege.len()),
            pdf: self.pdf_ansicht(),
        })
    }

    fn pdf_ansicht(&self) -> Option<TutorPdf> {
        let id = self.quelle?;
        let (titel, datei) = crate::quelltext::kurz(&self.vault, id).ok()??;
        Some(TutorPdf {
            id: id.to_string(),
            titel,
            datei,
        })
    }

    /// The pages of the source for a question (`None`: the last one asked), best first.
    fn quell_seiten(&self, frage: Option<&str>) -> Result<Vec<crate::quelltext::SeitenText>> {
        let Some(q) = self.quelle else {
            return Ok(Vec::new());
        };
        let letzte = self
            .nachrichten
            .iter()
            .rev()
            .find(|n| n.rolle == TutorRolle::Lernender)
            .map(|n| n.text.as_str());
        // A follow-up like "und warum?" names nothing; the topic of the session still does.
        let suche = format!("{} {}", self.thema, frage.or(letzte).unwrap_or(""));
        let seiten = crate::quelltext::seiten(&self.vault, q)?;
        Ok(crate::quelltext::auswahl(&seiten, &suche))
    }
}

/// The brain as a section of the context, for the panel next to a lesson. Empty if it has nothing
/// to say or cannot be read: the panel then answers as it always did.
pub fn gehirn_kontext(vault: &Vault, thema: &str, lektionen: &[Id]) -> String {
    let jetzt = chrono::Local::now().fixed_offset();
    gehirnbild(vault, thema, lektionen, jetzt)
        .map(|b| gehirnbild::als_text(&b))
        .unwrap_or_default()
}

/// A paid call shows up in the session log like in a lesson (`art: "tutor"`); the
/// budget itself only reads `ausgaben/`.
impl TutorKern for TutorSitzung {
    fn bereit(&self) -> ki::Result<()> {
        Ok(())
    }

    fn kontext(&self) -> String {
        self.stand_text()
    }

    fn hinweis_anbieten(&self) -> Werkzeugergebnis {
        Werkzeugergebnis {
            text: "Hinweise öffnet hier nur der Lernende.".into(),
            fehler: true,
            angeboten: None,
            applet: None,
        }
    }

    fn sitzung(&self) -> Option<Id> {
        Some(self.id)
    }

    fn tutor_protokollieren(&mut self, aufruf: &Aufruf) -> ki::Result<()> {
        let felder = json!({
            "modell": aufruf.modell,
            "prompt_version": aufruf.prompt_version,
            "tokens_ein": aufruf.verbrauch.tokens_ein,
            "tokens_aus": aufruf.verbrauch.tokens_aus,
        });
        self.schreibe("tutor", felder).map_err(|e| match e {
            GefuehrtFehler::Ki(k) => k,
            GefuehrtFehler::Kern(k) => k.into(),
            andere => KiFehler::Einstellungen(andere.to_string()),
        })
    }
}

fn sitzungen(vault: &Vault) -> Result<Vec<TutorSitzung>> {
    let gelesen = log::read_shared(&vault.path(ORDNER))?;
    let mut je: BTreeMap<String, TutorSitzung> = BTreeMap::new();
    for e in &gelesen.events {
        let Some(s) = e.get("sitzung").and_then(Value::as_str) else {
            continue;
        };
        if e.get("art").and_then(Value::as_str) == Some("tutor_start") {
            if let Ok(id) = s.parse() {
                je.insert(s.to_string(), TutorSitzung::leer(vault, id));
            }
        }
        if let Some(sitzung) = je.get_mut(s) {
            sitzung.anwenden(e);
        }
    }
    Ok(je.into_values().collect())
}

/// Earlier sessions and free chats, the latest first. A chat without a line (a crash right after
/// its start) or deleted is not in it.
pub fn liste(vault: &Vault) -> Result<Vec<TutorSitzungZeile>> {
    let kosten = ki::kosten_je_sitzung(vault)?;
    let mut zeilen: Vec<TutorSitzungZeile> = sitzungen(vault)?
        .into_iter()
        .filter(|s| s.modus != TutorModus::Frei || !(s.geloescht || s.nachrichten.is_empty()))
        .map(|s| {
            let id = s.id.to_string();
            TutorSitzungZeile {
                kosten_usd: kosten.get(&id).copied().unwrap_or(0.0),
                id,
                beendet: s.phase == TutorPhase::Ende,
                thema: s.thema,
                modus: s.modus,
                zuletzt: s.zuletzt,
                kernaussage: s.kernaussage,
            }
        })
        .collect();
    zeilen
        .sort_by_key(|z| std::cmp::Reverse(chrono::DateTime::parse_from_rfc3339(&z.zuletzt).ok()));
    Ok(zeilen)
}

/// The tutor's own count. Read from the events like everything else, and separate
/// from `fortschritt/`: the levels C/H/A never see it.
pub fn fortschritt(vault: &Vault) -> Result<TutorFortschritt> {
    let mut f = TutorFortschritt::default();
    // A chat is no session worked through: nothing of it counts here.
    let gefuehrte = sitzungen(vault)?
        .into_iter()
        .filter(|s| s.modus != TutorModus::Frei);
    for s in gefuehrte {
        f.sitzungen += 1;
        f.beendet += u32::from(s.phase == TutorPhase::Ende);
        f.schritte_verstanden += s.schritte_verstanden;
        f.aufgaben += s.aufgaben.len() as u32;
        f.aufgaben_richtig += s
            .aufgaben
            .iter()
            .filter(|a| a.bewertung.as_deref() == Some("richtig"))
            .count() as u32;
    }
    Ok(f)
}

#[cfg(test)]
mod tests;
