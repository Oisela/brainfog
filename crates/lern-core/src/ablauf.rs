//! Playing a lesson: the state machine behind one learning session.
//!
//! The rules come from `docs/FORMAT.md` ("Stufen-Masken", "Sitzungs-Ereignisse",
//! "Applet-Protokoll v1"). A [`Sitzung`] takes the actions of the learner, writes
//! every event through a [`Senke`] and tells the app two things: what to show
//! ([`Sitzung::ansicht`]) and which messages to pass on to the applet
//! ([`Sitzung::applet_nachrichten`]). The app itself holds no rules.
//!
//! The session owns no clock. Time limits (the 5 s of a bet) are reported by the
//! caller, and log timestamps are added by [`log::append`], so the state machine
//! stays deterministic and testable.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::fehlertypen;
use crate::lektion::{
    self, Antwort, Befund, Check, Fehlertyp, Frage, Lektion, Messgroesse, Schritt, Stufe, WettRegel,
};
use crate::log::{self, Event};
use crate::pruefen;
use crate::tiefe::Tiefe;
use crate::{Id, Vault};

mod note;
#[cfg(test)]
mod tests;

pub use note::{note, Note};

/// Wording of the errors is German because the app shows them as they are.
#[derive(Debug, thiserror::Error)]
pub enum AblaufFehler {
    #[error("Die Sitzung läuft noch nicht.")]
    NichtGestartet,
    #[error("Die Sitzung läuft schon.")]
    SchonGestartet,
    #[error("Die Sitzung ist beendet.")]
    Beendet,
    #[error("Gerade ist kein Schritt offen.")]
    KeinSchritt,
    #[error("Erst ein eigener Versuch oder „Weiß ich nicht“.")]
    TorZu,
    #[error("Erst die Wette abschließen.")]
    WetteOffen,
    #[error("Erst die eigene Antwort mit der Lösung vergleichen.")]
    VergleichOffen,
    #[error("{0}")]
    Unpassend(String),
    #[error("Kein Gerätename gesetzt. Setze ihn mit `lern geraet <name>`.")]
    KeinGeraet,
    #[error("Die Lektion hat keine gültige ID.")]
    KeineId,
    #[error("Die Lektion hat Fehler: {}", erste_fehler(.0))]
    Lektion(Vec<Befund>),
    #[error(transparent)]
    Kern(#[from] crate::Error),
}

pub type Result<T> = std::result::Result<T, AblaufFehler>;

impl AblaufFehler {
    pub fn code(&self) -> &'static str {
        match self {
            AblaufFehler::NichtGestartet => "ABLAUF_NICHT_GESTARTET",
            AblaufFehler::SchonGestartet => "ABLAUF_SCHON_GESTARTET",
            AblaufFehler::Beendet => "ABLAUF_BEENDET",
            AblaufFehler::KeinSchritt => "ABLAUF_KEIN_SCHRITT",
            AblaufFehler::TorZu => "ABLAUF_TOR_ZU",
            AblaufFehler::WetteOffen => "ABLAUF_WETTE_OFFEN",
            AblaufFehler::VergleichOffen => "ABLAUF_VERGLEICH_OFFEN",
            AblaufFehler::Unpassend(_) => "ABLAUF_UNPASSEND",
            AblaufFehler::KeinGeraet => "ABLAUF_KEIN_GERAET",
            AblaufFehler::KeineId => "ABLAUF_KEINE_ID",
            AblaufFehler::Lektion(_) => "ABLAUF_LEKTION",
            AblaufFehler::Kern(e) => e.code(),
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if let AblaufFehler::Kern(e) = self {
            return e.meldung(sprache);
        }
        if !crate::error::ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            AblaufFehler::NichtGestartet => "The session has not started yet.".into(),
            AblaufFehler::SchonGestartet => "The session is already running.".into(),
            AblaufFehler::Beendet => "The session has already ended.".into(),
            AblaufFehler::KeinSchritt => "There is no active step right now.".into(),
            AblaufFehler::TorZu => {
                "Enter your own attempt or choose \"I don't know\" first.".into()
            }
            AblaufFehler::WetteOffen => "Finish the bet first.".into(),
            AblaufFehler::VergleichOffen => {
                "Compare your own answer with the solution first.".into()
            }
            AblaufFehler::Unpassend(text) => text.clone(),
            AblaufFehler::KeinGeraet => {
                "No device name set. Set it with `lern geraet <name>`.".into()
            }
            AblaufFehler::KeineId => "The lesson has no valid ID.".into(),
            AblaufFehler::Lektion(befunde) => {
                format!("The lesson has errors: {}", erste_fehler_mit(befunde, true))
            }
            AblaufFehler::Kern(_) => unreachable!(),
        }
    }
}

fn erste_fehler(befunde: &[Befund]) -> String {
    erste_fehler_mit(befunde, false)
}

fn erste_fehler_mit(befunde: &[Befund], englisch: bool) -> String {
    let fehler: Vec<String> = befunde
        .iter()
        .filter(|b| b.schwere == lektion::Schwere::Fehler)
        .map(ToString::to_string)
        .collect();
    let mut text = fehler
        .iter()
        .take(3)
        .cloned()
        .collect::<Vec<_>>()
        .join("; ");
    if fehler.len() > 3 {
        let rest = fehler.len() - 3;
        if englisch {
            text.push_str(&format!(" (and {rest} more)"));
        } else {
            text.push_str(&format!(" (und {rest} weitere)"));
        }
    }
    text
}

fn unpassend<T>(text: &str) -> Result<T> {
    Err(AblaufFehler::Unpassend(text.to_string()))
}

/// Result of checking an answer. `offen` (self comparison pending) is not a
/// result of the checker; the session handles it itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Bewertung {
    Richtig,
    Falsch,
    FaktorVorzeichen,
    Einheit,
    Unlesbar,
}

impl Bewertung {
    pub fn as_str(self) -> &'static str {
        match self {
            Bewertung::Richtig => "richtig",
            Bewertung::Falsch => "falsch",
            Bewertung::FaktorVorzeichen => "faktor_vorzeichen",
            Bewertung::Einheit => "einheit",
            Bewertung::Unlesbar => "unlesbar",
        }
    }
}

impl From<pruefen::Ergebnis> for Bewertung {
    fn from(e: pruefen::Ergebnis) -> Self {
        match e {
            pruefen::Ergebnis::Richtig => Bewertung::Richtig,
            pruefen::Ergebnis::Falsch => Bewertung::Falsch,
            pruefen::Ergebnis::FaktorVorzeichen => Bewertung::FaktorVorzeichen,
            pruefen::Ergebnis::Einheit => Bewertung::Einheit,
            pruefen::Ergebnis::Unlesbar => Bewertung::Unlesbar,
        }
    }
}

/// A verdict together with what the learner is shown about it.
#[derive(Debug, Clone, PartialEq)]
pub struct Pruefung {
    pub bewertung: Bewertung,
    /// Index of the matching Fehlbild of the question (from 0), logged as `fehlbild`.
    pub fehlbild: Option<usize>,
    /// German text of the checker, e.g. "Bis auf das Vorzeichen richtig.".
    pub meldung: Option<String>,
}

/// Checks number and expression answers. The session only needs this for
/// `Antwort::Zahl` and `Antwort::Ausdruck`; [`Pruefer`] is the real checker.
pub trait Bewerter {
    fn bewerte(&self, frage: &Frage, eingabe: &str) -> Bewertung;

    /// The verdict with Fehlbild and message. Checkers without those details
    /// (test doubles) only implement [`Bewerter::bewerte`].
    fn pruefe(&self, frage: &Frage, eingabe: &str) -> Pruefung {
        Pruefung {
            bewertung: self.bewerte(frage, eingabe),
            fehlbild: None,
            meldung: None,
        }
    }
}

/// The answer checker of `lern_core::pruefen` with the Fehlbilder of the
/// question ([`Frage::pruefe`]), so app, CLI and MCP judge an input alike.
#[derive(Debug, Clone, Copy, Default)]
pub struct Pruefer;

impl Bewerter for Pruefer {
    fn bewerte(&self, frage: &Frage, eingabe: &str) -> Bewertung {
        Bewerter::pruefe(self, frage, eingabe).bewertung
    }

    fn pruefe(&self, frage: &Frage, eingabe: &str) -> Pruefung {
        match frage.pruefe(eingabe) {
            Some(b) => Pruefung {
                bewertung: b.ergebnis.into(),
                fehlbild: b.fehlbild,
                meldung: b.meldung,
            },
            // Only reached for a self comparison, which the session never sends here.
            None => Pruefung {
                bewertung: Bewertung::Unlesbar,
                fehlbild: None,
                meldung: Some("Diese Antwort vergleichst du selbst mit der Lösung.".into()),
            },
        }
    }
}

/// Where the session events go. Kept as a trait so tests can look at the events
/// directly and the app can write them into the vault.
pub trait Senke {
    fn schreibe(&mut self, ereignis: &Event) -> crate::Result<()>;
}

impl Senke for Vec<Event> {
    fn schreibe(&mut self, ereignis: &Event) -> crate::Result<()> {
        self.push(ereignis.clone());
        Ok(())
    }
}

/// Appends to `<vault>/sitzungen/<geraet>-<JJJJ-MM>.jsonl`.
#[derive(Debug, Clone)]
pub struct VaultSenke {
    ordner: PathBuf,
    geraet: String,
}

impl VaultSenke {
    pub fn neu(vault: &Vault) -> Result<Self> {
        let geraet = vault.device()?.ok_or(AblaufFehler::KeinGeraet)?;
        Ok(VaultSenke {
            ordner: vault.path("sitzungen"),
            geraet,
        })
    }
}

impl Senke for VaultSenke {
    fn schreibe(&mut self, ereignis: &Event) -> crate::Result<()> {
        log::append(&self.ordner, &self.geraet, ereignis.clone()).map(|_| ())
    }
}

/// Number of earlier `start` events of this lesson on all devices. It selects
/// the alternating check, so it has to be read before the new session starts.
pub fn fruehere_starts(vault: &Vault, lektion: Id) -> Result<usize> {
    let gelesen = log::read_shared(&vault.path("sitzungen"))?;
    let id = lektion.to_string();
    Ok(gelesen
        .events
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("start")
                && e.get("lektion").and_then(Value::as_str) == Some(id.as_str())
        })
        .count())
}

// ---------------------------------------------------------------------------
// Applet protocol v1, app -> applet

/// One message of the applet protocol, ready to be posted as JSON.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Nachricht {
    pub protokoll: u32,
    #[serde(flatten)]
    pub befehl: Befehl,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "typ", rename_all = "lowercase")]
pub enum Befehl {
    Szene {
        #[serde(skip_serializing_if = "Option::is_none")]
        preset: Option<String>,
        #[serde(skip_serializing_if = "BTreeMap::is_empty")]
        parameter: BTreeMap<String, f64>,
        /// Always sent: a scene replaces `fest` completely, so "missing" and
        /// "empty" mean the same, and the explicit list is unambiguous.
        fest: Vec<String>,
        nr: u64,
    },
    Preset {
        name: String,
        nr: u64,
    },
    Sperre {
        aktiv: bool,
    },
    Ausblenden {
        teile: Vec<Teil>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Teil {
    Regler,
    Werte,
}

// ---------------------------------------------------------------------------
// View

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// Before `start`.
    Bereit,
    /// Introduction shown, no step revealed yet.
    Einleitung,
    Schritt,
    /// After the last step: the learner writes the own key statement.
    Kernaussage,
    Beendet,
}

/// Applet column of the mask table.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AppletModus {
    Ganz,
    /// Drawing only, sliders and live values hidden.
    NurZeichnung,
    /// No applet; the learner sketches from memory.
    AusDemKopf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Tor {
    /// The step has no attempt gate at this level.
    Keins,
    Zu,
    Offen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FrageArt {
    Zahl,
    Ausdruck,
    Auswahl,
    Selbstvergleich,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FrageAnsicht {
    pub text: String,
    pub art: FrageArt,
    /// Option texts for `auswahl`, numbered from 0 in file order. Which ones are
    /// right is deliberately not part of the view.
    pub optionen: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CheckAnsicht {
    pub buchstabe: char,
    pub text: String,
    /// Mandatory now, because its error type piled up (see
    /// [`crate::fehlertypen`]). The app highlights it.
    pub pflicht: bool,
}

/// What the learner bets on: an option number (`regel: bereich`, from 0) or the
/// typed estimate (`regel: zahl`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(untagged)]
pub enum WettWahl {
    Option(usize),
    Zahl(String),
}

impl From<usize> for WettWahl {
    fn from(n: usize) -> Self {
        WettWahl::Option(n)
    }
}

impl From<&str> for WettWahl {
    fn from(s: &str) -> Self {
        WettWahl::Zahl(s.to_string())
    }
}

impl From<String> for WettWahl {
    fn from(s: String) -> Self {
        WettWahl::Zahl(s)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "stand", rename_all = "snake_case")]
pub enum WettStand {
    Offen,
    Misst {
        wahl: f64,
    },
    Fertig {
        wahl: f64,
        gemessen: Option<f64>,
        richtig: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WettAnsicht {
    pub frage: String,
    /// Empty for `regel: zahl`, where the learner estimates a number.
    pub optionen: Vec<String>,
    pub stand: WettStand,
}

/// A `:::bild` of a step. Both fields are `None` while the image is covered at
/// this level: the app then only says that a picture follows the attempt, so
/// neither the file name nor the caption gives the answer away.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BildAnsicht {
    /// Vault-relative path under `anhang/`.
    pub pfad: Option<String>,
    /// Caption, Markdown.
    pub text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SchrittAnsicht {
    pub id: String,
    pub titel: String,
    /// `None` while a hidden step's explanation is still covered.
    pub erklaerung: Option<String>,
    /// The covered explanation can be opened on request.
    pub erklaerung_verfuegbar: bool,
    /// `None` with a gate means: recall the next step, then compare yourself.
    pub frage: Option<FrageAnsicht>,
    pub tor: Tor,
    /// An attempt (input or „Weiß ich nicht“) is accepted right now. Only the
    /// current step can have one; the app shows the thinking field by this flag
    /// instead of rebuilding the rules.
    pub versuch_moeglich: bool,
    pub ergebnis: Option<Bewertung>,
    /// Checker message for the last attempt (e.g. a factor or unit hint).
    pub meldung: Option<String>,
    /// Prepared question back of the matching Fehlbild, Markdown. Shown instead
    /// of a bare „falsch“; it is no hint and costs nothing.
    pub rueckfrage: Option<String>,
    /// An own answer waits for the learner's verdict (`selbstvergleich`).
    pub vergleich_offen: bool,
    pub geloest: bool,
    /// Released hint levels, in order.
    pub hinweise: Vec<String>,
    /// Number of hint levels the step has, so the app knows the ladder exists
    /// before the gate opens (the texts stay hidden).
    pub hinweis_stufen: usize,
    pub hinweis_verfuegbar: bool,
    pub loesung: Option<String>,
    pub loesung_verfuegbar: bool,
    pub checks: Vec<CheckAnsicht>,
    pub wette: Option<WettAnsicht>,
    /// The step's images in file order, shown below the explanation.
    pub bilder: Vec<BildAnsicht>,
    /// „Woran lag's?“: a wrong answer without a known error type, and the
    /// solution is in view. One click names the type ([`Sitzung::fehlertyp`]),
    /// `Esc` drops the question ([`Sitzung::fehlertyp_weg`]); both cost nothing.
    pub woran_frage: bool,
    /// Short sentence about the last named error type of this step, e.g.
    /// „Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V.“
    pub fehler_satz: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ansicht {
    pub phase: Phase,
    pub stufe: Stufe,
    pub einleitung: String,
    /// Images of the introduction, always open (there is no gate before the first step).
    pub einleitung_bilder: Vec<BildAnsicht>,
    /// `None` if the lesson has no applet.
    pub applet: Option<AppletModus>,
    /// Revealed steps in order; the last one is the current step while
    /// `phase` is `schritt`.
    pub schritte: Vec<SchrittAnsicht>,
    pub weiter_moeglich: bool,
    /// A bet of the current step is not finished; the applet is locked or measuring.
    pub wette_aktiv: bool,
    pub eigene_kernaussage: Option<String>,
    /// The lesson's key statement, only after the learner wrote their own.
    pub kernaussage: Option<String>,
}

// ---------------------------------------------------------------------------
// Session

#[derive(Debug, Clone, Copy, PartialEq)]
enum Ort {
    Bereit,
    Einleitung,
    Schritt(usize),
    Abschluss,
    Beendet,
}

#[derive(Debug, Clone, PartialEq)]
enum Wettlauf {
    Offen,
    Misst { wahl: f64, nr: u64 },
    Fertig(WettStand),
}

/// State of one revealed step. Everything here also follows from the events;
/// it is kept only so the view does not have to replay them.
#[derive(Debug, Clone, Default)]
struct Zustand {
    versucht: bool,
    richtig: bool,
    vergleich_offen: bool,
    ergebnis: Option<Bewertung>,
    /// From the last attempt; cleared by the next one.
    fehlbild: Option<usize>,
    meldung: Option<String>,
    hinweise: usize,
    loesung_offen: bool,
    erklaerung_offen: bool,
    /// The last attempt was „Weiß ich nicht“; a repeated click writes nothing.
    weiss_nicht: bool,
    /// `verlassen` is written at most once per step.
    verlassen: bool,
    wette: Option<Wettlauf>,
    /// Skipped without being shown (see [`Sitzung::ausgelassen`]); keeps the
    /// index in line with `lektion.schritte`.
    ausgelassen: bool,
    /// A wrong answer (also „Passt nicht“ in a self comparison) is still without a type.
    /// Per attempt, not per step: an earlier typed error says nothing about this one.
    ohne_typ: bool,
    /// Error types logged in this step (`fehlertyp`), each at most once.
    fehlertypen: Vec<Fehlertyp>,
    /// „Woran lag's?“ was dismissed.
    woran_weg: bool,
    /// The `check` events of this step are written.
    checks_gemeldet: bool,
}

pub struct Sitzung<B, S> {
    lektion: Lektion,
    lektion_id: Id,
    stufe: Stufe,
    /// How deep the learner wanted the hour (0.8.21); only logged, the tutor reads it.
    tiefe: Tiefe,
    fruehere_starts: usize,
    sitzung: Id,
    bewerter: B,
    senke: S,
    ort: Ort,
    /// One entry per revealed step, same index as in `lektion.schritte`.
    zustaende: Vec<Zustand>,
    ereignisse: Vec<Event>,
    ausgang: Vec<Befehl>,
    /// Scenes and presets handed out so far, to rebuild a reloaded applet.
    verlauf: Vec<Befehl>,
    nr: u64,
    ausblenden: Option<Vec<Teil>>,
    gesperrt: bool,
    /// The applet did not report `bereit` in time: no applet, no bets.
    applet_fehlt: bool,
    eigene_kernaussage: Option<String>,
    /// `fehlertyp` and `check` events before this session (see
    /// [`Sitzung::fehler_vorher`]); with the own events they give the
    /// mandatory checks.
    fehler_vorher: Vec<Event>,
    /// `messgroessen` of the applet's `meta.json` (see [`Sitzung::messgroessen`]),
    /// so a number bet typed with a unit is converted into the measured unit.
    messgroessen: BTreeMap<String, Messgroesse>,
}

fn hat_tor(s: &Schritt, stufe: Stufe) -> bool {
    s.frage.is_some() || s.ist_verdeckt(stufe)
}

fn schritt_inhaltsleer(s: &Schritt) -> bool {
    s.erklaerung.trim().is_empty()
        && s.bilder.is_empty()
        && s.szene.is_none()
        && s.wette.is_none()
        && s.frage.is_none()
        && s.hinweise.is_none()
        && s.loesung.is_none()
        && s.kontrolle.is_none()
}

/// With a gate: the answer is compared by the learner, not by a checker.
fn ist_selbstvergleich(s: &Schritt) -> bool {
    matches!(
        s.frage.as_ref().map(|f| &f.antwort),
        None | Some(Antwort::Selbstvergleich)
    )
}

impl<B: Bewerter, S: Senke> Sitzung<B, S> {
    /// Takes the lesson text and accepts it only without errors (see
    /// [`lektion::lade`]), so every step has a valid, unique ID for the logs.
    /// `fruehere_starts` comes from [`fruehere_starts`]; `stufe` is the mask to
    /// play (`A?` is played as `A`).
    pub fn neu(
        text: &str,
        stufe: Stufe,
        fruehere_starts: usize,
        sitzung: Id,
        bewerter: B,
        senke: S,
    ) -> Result<Self> {
        let lektion = lektion::lade(text).map_err(AblaufFehler::Lektion)?;
        let lektion_id = lektion.id().ok_or(AblaufFehler::KeineId)?;
        Ok(Sitzung {
            lektion,
            lektion_id,
            stufe,
            tiefe: Tiefe::default(),
            fruehere_starts,
            sitzung,
            bewerter,
            senke,
            ort: Ort::Bereit,
            zustaende: Vec::new(),
            ereignisse: Vec::new(),
            ausgang: Vec::new(),
            verlauf: Vec::new(),
            nr: 0,
            ausblenden: None,
            gesperrt: false,
            applet_fehlt: false,
            eigene_kernaussage: None,
            fehler_vorher: Vec::new(),
            messgroessen: BTreeMap::new(),
        })
    }

    /// The depth of this hour; set before [`Sitzung::start`], which logs it.
    pub fn tiefe(&mut self, tiefe: Tiefe) {
        self.tiefe = tiefe;
    }

    /// The measured quantities of the lesson's applet. Without them a number
    /// bet with a unit is refused, because it cannot be converted.
    pub fn messgroessen(&mut self, messgroessen: BTreeMap<String, Messgroesse>) {
        self.messgroessen = messgroessen;
    }

    /// The `fehlertyp` and `check` events of earlier sessions in the time
    /// window, oldest first (from [`fehlertypen::fenster_im_vault`]). Without
    /// them only this session counts.
    pub fn fehler_vorher(&mut self, ereignisse: Vec<Event>) {
        self.fehler_vorher = ereignisse;
    }

    /// Error counts and mandatory checks: earlier sessions plus this one.
    pub fn fehlerlage(&self) -> fehlertypen::Lage {
        fehlertypen::lage(self.fehler_vorher.iter().chain(&self.ereignisse))
    }

    pub fn lektion(&self) -> &Lektion {
        &self.lektion
    }

    pub fn senke(&self) -> &S {
        &self.senke
    }

    /// Events written in this session, in order (without `t` and `geraet`,
    /// which the log adds). Input for [`note`].
    pub fn ereignisse(&self) -> &[Event] {
        &self.ereignisse
    }

    /// Takes the applet messages produced since the last call.
    pub fn applet_nachrichten(&mut self) -> Vec<Nachricht> {
        self.merke_verlauf();
        self.ausgang
            .drain(..)
            .map(|befehl| Nachricht {
                protokoll: 1,
                befehl,
            })
            .collect()
    }

    /// The applet was loaded anew (e.g. the view was left and opened again)
    /// and knows nothing: the messages that bring it to the current state.
    /// Mask first, then every scene and preset in order (later ones only partly
    /// override earlier ones), with their original `nr`, then the lock. Pending
    /// messages are part of this and are not handed out again.
    pub fn applet_neu_aufbauen(&mut self) -> Vec<Nachricht> {
        self.merke_verlauf();
        self.ausgang.clear();
        if !self.applet_an() {
            return Vec::new();
        }
        let mut befehle = Vec::new();
        if let Some(teile) = &self.ausblenden {
            befehle.push(Befehl::Ausblenden {
                teile: teile.clone(),
            });
        }
        befehle.extend(self.verlauf.iter().cloned());
        if self.gesperrt {
            befehle.push(Befehl::Sperre { aktiv: true });
        }
        befehle
            .into_iter()
            .map(|befehl| Nachricht {
                protokoll: 1,
                befehl,
            })
            .collect()
    }

    fn merke_verlauf(&mut self) {
        let neu = self
            .ausgang
            .iter()
            .filter(|b| matches!(b, Befehl::Szene { .. } | Befehl::Preset { .. }))
            .cloned();
        self.verlauf.extend(neu);
    }

    /// `nr` of the bet of the current step while it is being measured, so a
    /// caller that lost its timer (view reloaded) can start it again.
    pub fn messende_wette(&self) -> Option<u64> {
        match self.ort {
            Ort::Schritt(i) => match self.zustaende[i].wette {
                Some(Wettlauf::Misst { nr, .. }) => Some(nr),
                _ => None,
            },
            _ => None,
        }
    }

    /// Grade of a step so far, from the events of this session.
    pub fn note(&self, schritt: &str) -> Option<Note> {
        note(&self.ereignisse, schritt)
    }

    // --- actions -----------------------------------------------------------

    pub fn start(&mut self) -> Result<()> {
        match self.ort {
            Ort::Bereit => {}
            Ort::Beendet => return Err(AblaufFehler::Beendet),
            _ => return Err(AblaufFehler::SchonGestartet),
        }
        let mut e = self.ereignis("start", None);
        e.insert("modus".into(), "lern".into());
        e.insert("stufe".into(), self.stufe.as_str().into());
        e.insert("tiefe".into(), self.tiefe.as_str().into());
        self.schreibe(e)?;
        self.ort = Ort::Einleitung;
        // The mask applies from the first moment the applet is visible.
        self.ausblenden_aktualisieren();
        Ok(())
    }

    /// Reveals the next step, once the current one allows it (gate open or
    /// none, bet finished, self comparison done). After the last step the
    /// session asks for the key statement.
    pub fn weiter(&mut self) -> Result<()> {
        match self.ort {
            Ort::Einleitung => {}
            Ort::Schritt(i) => self.kann_weiter(i)?,
            _ => return Err(self.ort_fehler()),
        }
        self.naechster()
    }

    /// `Esc`: always allowed in a step and never penalized. After an attempt
    /// on an unsolved step it writes `verlassen`, which leaves the step without
    /// grade; without an attempt nothing is logged.
    pub fn ueberspringen(&mut self) -> Result<()> {
        match self.ort {
            Ort::Einleitung | Ort::Schritt(_) => {}
            _ => return Err(self.ort_fehler()),
        }
        self.wette_ohne_messung()?;
        self.verlassen()?;
        self.naechster()
    }

    /// Notes in the log that the session was opened at the current step on purpose, so the
    /// steps passed on the way do not count as looked at. Does nothing outside a step.
    pub fn sprung_vermerken(&mut self) -> Result<()> {
        if let Ort::Schritt(i) = self.ort {
            let e = self.ereignis("sprung", Some(i));
            self.schreibe(e)?;
        }
        Ok(())
    }

    /// No `bereit` from the applet within 5 s: the lesson goes on without it.
    /// A bet already placed is recorded without measurement (`wette` with
    /// `gemessen: null`, FORMAT.md), like a time-out. Open and future bets are
    /// dropped without an event, and no more applet messages are produced.
    pub fn applet_fehlt(&mut self) -> Result<()> {
        // Write first: if the log fails, the session is unchanged.
        for i in 0..self.zustaende.len() {
            if let Some(Wettlauf::Misst { wahl, .. }) = self.zustaende[i].wette {
                self.wette_abschliessen(i, wahl, None, None)?;
            }
        }
        self.applet_fehlt = true;
        self.ausgang.clear();
        self.gesperrt = false;
        for z in &mut self.zustaende {
            if matches!(z.wette, Some(Wettlauf::Offen)) {
                z.wette = None;
            }
        }
        Ok(())
    }

    /// Own answer to a number or expression question, or the own text of a self
    /// comparison (also the recall of a hidden step without question).
    pub fn versuch(&mut self, text: &str, sicherheit: Option<u8>) -> Result<()> {
        let i = self.versuch_erlaubt()?;
        pruefe_sicherheit(sicherheit)?;
        if text.trim().is_empty() {
            return unpassend("Die Eingabe ist leer. Nimm sonst „Weiß ich nicht“.");
        }
        let schritt = &self.lektion.schritte[i];
        let selbst = ist_selbstvergleich(schritt);
        let pruefung = match schritt.frage.as_ref() {
            Some(
                f @ Frage {
                    antwort: Antwort::Zahl { .. } | Antwort::Ausdruck { .. },
                    ..
                },
            ) => Some(self.bewerter.pruefe(f, text)),
            Some(Frage {
                antwort: Antwort::Auswahl(_),
                ..
            }) => return unpassend("Bei dieser Frage wählst du Optionen aus."),
            _ => None,
        };
        let bewertung = pruefung.as_ref().map(|p| p.bewertung);
        // A Fehlbild of a right answer would be a contradiction; the checker
        // never reports one, and this keeps the log consistent with any checker.
        let fehlbild = pruefung
            .as_ref()
            .filter(|p| p.bewertung != Bewertung::Richtig)
            .and_then(|p| p.fehlbild);

        let mut e = self.ereignis("versuch", Some(i));
        e.insert("text".into(), text.into());
        if let Some(s) = sicherheit {
            e.insert("sicherheit".into(), s.into());
        }
        let ergebnis = bewertung.map_or("offen", Bewertung::as_str);
        e.insert("ergebnis".into(), ergebnis.into());
        if let Some(n) = fehlbild {
            e.insert("fehlbild".into(), n.into());
        }
        self.schreibe(e)?;

        let z = &mut self.zustaende[i];
        z.versucht = true;
        z.weiss_nicht = false;
        z.ergebnis = bewertung;
        z.fehlbild = fehlbild;
        z.meldung = pruefung.and_then(|p| p.meldung);
        if selbst {
            // Showing the solution is part of the comparison, so no `loesung`.
            z.vergleich_offen = true;
            z.loesung_offen = true;
            z.erklaerung_offen = true;
        } else if bewertung == Some(Bewertung::Richtig) {
            self.geloest(i);
        }
        self.ausblenden_aktualisieren();
        self.typ_nach_versuch(i, bewertung, fehlbild)
    }

    /// After a wrong answer: the type of the matching Fehlbild, else the one the
    /// checker found (a constant factor, a wrong unit), as a `fehlertyp` event.
    /// Called after the attempt is recorded; if this write fails, the attempt
    /// stands and „Woran lag's?“ asks later instead.
    fn typ_nach_versuch(
        &mut self,
        i: usize,
        bewertung: Option<Bewertung>,
        fehlbild: Option<usize>,
    ) -> Result<()> {
        let aus_fehlbild = fehlbild.and_then(|n| {
            self.lektion.schritte[i]
                .frage
                .as_ref()
                .and_then(|f| f.fehlbilder.get(n))
                .map(|f| f.typ)
        });
        let (typ, quelle) = match (aus_fehlbild, bewertung) {
            (Some(t), _) => (t, "fehlbild"),
            (None, Some(Bewertung::FaktorVorzeichen)) => (Fehlertyp::Faktor, "pruefer"),
            (None, Some(Bewertung::Einheit)) => (Fehlertyp::Einheit, "pruefer"),
            _ => {
                self.zustaende[i].ohne_typ |= bewertung.is_some_and(ist_falsch);
                return Ok(());
            }
        };
        let gemerkt = self.merke_fehlertyp(i, typ, quelle);
        self.zustaende[i].ohne_typ |= gemerkt.is_err();
        gemerkt
    }

    /// Writes one `fehlertyp` event per type and step.
    fn merke_fehlertyp(&mut self, i: usize, typ: Fehlertyp, quelle: &str) -> Result<()> {
        if self.zustaende[i].fehlertypen.contains(&typ) {
            return Ok(());
        }
        let mut e = self.ereignis("fehlertyp", Some(i));
        e.insert("typ".into(), typ.as_str().into());
        e.insert("quelle".into(), quelle.into());
        self.schreibe(e)?;
        self.zustaende[i].fehlertypen.push(typ);
        Ok(())
    }

    /// The learner's one click on „Woran lag's?“. Only while the question is
    /// shown; logged as `fehlertyp` with `quelle: "frage"`.
    pub fn fehlertyp(&mut self, typ: Fehlertyp) -> Result<()> {
        let i = self.aktueller_schritt()?;
        if !self.woran_frage(i) {
            return unpassend("Gerade gibt es keinen Fehler zu benennen.");
        }
        self.merke_fehlertyp(i, typ, "frage")?;
        self.zustaende[i].ohne_typ = false;
        Ok(())
    }

    /// `Esc` on „Woran lag's?“: the question goes away, nothing is logged.
    pub fn fehlertyp_weg(&mut self) -> Result<()> {
        let i = self.aktueller_schritt()?;
        self.zustaende[i].woran_weg = true;
        Ok(())
    }

    /// „Woran lag's?“ shows for the current step once the solution is in view
    /// after a wrong answer whose type nobody knows yet.
    fn woran_frage(&self, i: usize) -> bool {
        let z = &self.zustaende[i];
        self.ort == Ort::Schritt(i) && z.ohne_typ && !z.woran_weg && ist_geloest(z)
    }

    /// „Weiß ich nicht“: opens the gate, has no `ergebnis` and an empty `text`.
    /// Clicking it again without another attempt in between writes nothing.
    pub fn weiss_nicht(&mut self) -> Result<()> {
        let i = self.versuch_erlaubt()?;
        if self.zustaende[i].weiss_nicht {
            return Ok(());
        }
        let mut e = self.ereignis("versuch", Some(i));
        e.insert("text".into(), "".into());
        e.insert("weiss_nicht".into(), true.into());
        self.schreibe(e)?;
        let z = &mut self.zustaende[i];
        z.versucht = true;
        z.weiss_nicht = true;
        z.ergebnis = None;
        z.fehlbild = None;
        z.meldung = None;
        Ok(())
    }

    /// Multiple choice: right only if exactly the ticked options are chosen.
    pub fn auswahl(&mut self, wahl: &[usize], sicherheit: Option<u8>) -> Result<()> {
        let i = self.versuch_erlaubt()?;
        pruefe_sicherheit(sicherheit)?;
        let Some(Antwort::Auswahl(optionen)) =
            self.lektion.schritte[i].frage.as_ref().map(|f| &f.antwort)
        else {
            return unpassend("Diese Frage hat keine Optionen.");
        };
        let wahl: BTreeSet<usize> = wahl.iter().copied().collect();
        if wahl.is_empty() {
            return unpassend("Wähle mindestens eine Option.");
        }
        if wahl.iter().any(|&n| n >= optionen.len()) {
            return unpassend("Diese Option gibt es nicht.");
        }
        let soll: BTreeSet<usize> = (0..optionen.len())
            .filter(|&n| optionen[n].richtig)
            .collect();
        let bewertung = if wahl == soll {
            Bewertung::Richtig
        } else {
            Bewertung::Falsch
        };
        // Fehlbilder of a choice are option numbers like "0, 2"; the checker
        // compares them as sets, exactly like the chosen options.
        let fehlbild = match (&self.lektion.schritte[i].frage, bewertung) {
            (Some(f), Bewertung::Falsch) => {
                let text: Vec<String> = wahl.iter().map(ToString::to_string).collect();
                f.pruefe(&text.join(", ")).and_then(|b| b.fehlbild)
            }
            _ => None,
        };

        let mut e = self.ereignis("versuch", Some(i));
        e.insert("text".into(), "".into());
        e.insert("wahl".into(), json!(wahl));
        if let Some(s) = sicherheit {
            e.insert("sicherheit".into(), s.into());
        }
        e.insert("ergebnis".into(), bewertung.as_str().into());
        if let Some(n) = fehlbild {
            e.insert("fehlbild".into(), n.into());
        }
        self.schreibe(e)?;

        let z = &mut self.zustaende[i];
        z.versucht = true;
        z.weiss_nicht = false;
        z.ergebnis = Some(bewertung);
        z.fehlbild = fehlbild;
        z.meldung = None;
        if bewertung == Bewertung::Richtig {
            self.geloest(i);
        }
        self.ausblenden_aktualisieren();
        self.typ_nach_versuch(i, Some(bewertung), fehlbild)
    }

    /// Verdict of the learner after comparing the own answer with the solution.
    pub fn selbstvergleich(&mut self, richtig: bool) -> Result<()> {
        let i = self.aktueller_schritt()?;
        if !self.zustaende[i].vergleich_offen {
            return unpassend("Es gibt gerade nichts zu vergleichen.");
        }
        let mut e = self.ereignis("selbstvergleich", Some(i));
        e.insert("richtig".into(), richtig.into());
        self.schreibe(e)?;
        let z = &mut self.zustaende[i];
        z.vergleich_offen = false;
        if richtig {
            z.richtig = true;
            z.ergebnis = Some(Bewertung::Richtig);
        } else {
            z.ohne_typ = true;
        }
        self.ausblenden_aktualisieren();
        Ok(())
    }

    /// Releases the next hint level and returns it (1-based).
    pub fn hinweis(&mut self) -> Result<usize> {
        let stufe = self.naechster_hinweis()?;
        let i = self.aktueller_schritt()?;
        let mut e = self.ereignis("hinweis", Some(i));
        e.insert("stufe".into(), stufe.into());
        self.schreibe(e)?;
        self.zustaende[i].hinweise = stufe;
        Ok(stufe)
    }

    /// The hint level [`Sitzung::hinweis`] would release now, without
    /// releasing it or logging anything. The tutor uses it to offer a hint;
    /// only the learner's click releases it (PLAN §5: the strictness sits in
    /// the app, not in the prompt).
    pub fn naechster_hinweis(&self) -> Result<usize> {
        let i = self.aktueller_schritt()?;
        self.tor_offen(i)?;
        // The solution is already in view; a hint now would be free after a
        // later „richtig“ and could hide that the answer was not known.
        if self.zustaende[i].vergleich_offen {
            return Err(AblaufFehler::VergleichOffen);
        }
        let anzahl = self.lektion.schritte[i]
            .hinweise
            .as_ref()
            .map_or(0, Vec::len);
        let stufe = self.zustaende[i].hinweise + 1;
        if anzahl == 0 {
            return unpassend("Dieser Schritt hat keine Hinweise.");
        }
        if stufe > anzahl {
            return unpassend("Es gibt keine weiteren Hinweise.");
        }
        Ok(stufe)
    }

    /// Opens the solution on request (logged, it costs the grade before a
    /// correct answer). Also uncovers a hidden explanation.
    pub fn loesung(&mut self) -> Result<()> {
        let i = self.aktueller_schritt()?;
        self.tor_offen(i)?;
        if self.lektion.schritte[i].loesung.is_none() {
            return unpassend("Dieser Schritt hat keine Lösung.");
        }
        if self.zustaende[i].loesung_offen {
            return unpassend("Die Lösung ist schon offen.");
        }
        let e = self.ereignis("loesung", Some(i));
        self.schreibe(e)?;
        let z = &mut self.zustaende[i];
        z.loesung_offen = true;
        z.erklaerung_offen = true;
        self.ausblenden_aktualisieren();
        Ok(())
    }

    /// Uncovers the explanation of a hidden step after the gate. There is no
    /// event for this in the format, so nothing is logged; instead no further
    /// attempt is accepted, because the explanation gives the answer away.
    pub fn erklaerung(&mut self) -> Result<()> {
        let i = self.aktueller_schritt()?;
        if !self.lektion.schritte[i].ist_verdeckt(self.stufe) {
            return unpassend("Die Erklärung ist schon sichtbar.");
        }
        self.tor_offen(i)?;
        self.zustaende[i].erklaerung_offen = true;
        Ok(())
    }

    /// Places the bet: the option number (`regel: bereich`) or the typed
    /// estimate (`regel: zahl`), read with the number grammar of [`pruefen`].
    /// Then the bet preset goes out with a new `nr`, which is returned: the
    /// caller starts its 5 s timer for exactly this `nr`.
    pub fn wetten(&mut self, wahl: impl Into<WettWahl>) -> Result<u64> {
        let i = self.aktueller_schritt()?;
        if self.zustaende[i].wette != Some(Wettlauf::Offen) {
            return unpassend("Hier gibt es gerade keine Wette.");
        }
        let wette = self.lektion.schritte[i].wette.as_ref().expect("open bet");
        let wahl = match (&wette.regel, wahl.into()) {
            (WettRegel::Bereich(optionen), WettWahl::Option(n)) if n < optionen.len() => n as f64,
            (WettRegel::Zahl { .. }, WettWahl::Zahl(text)) => {
                let einheit = self
                    .messgroessen
                    .get(&wette.messgroesse)
                    .map(|m| m.einheit.as_str());
                match pruefen::lies_zahl(&text, einheit) {
                    Ok(wert) => wert,
                    Err(meldung) => return unpassend(&meldung),
                }
            }
            _ => return unpassend("Diese Wahl passt nicht zur Wette."),
        };
        let preset = wette.preset.clone();
        // Nothing is logged yet: the `wette` event needs the measurement.
        self.nr += 1;
        let nr = self.nr;
        self.zustaende[i].wette = Some(Wettlauf::Misst { wahl, nr });
        self.ausgang.push(Befehl::Preset { name: preset, nr });
        self.sperre(false);
        Ok(nr)
    }

    /// A `wert` message of the applet. Only the first value of the bet's
    /// measured quantity carrying the bet preset's `nr` decides; everything
    /// else (older `nr`, other quantities, no bet running) is ignored.
    /// Returns whether this value decided the bet.
    pub fn messwert(&mut self, name: &str, wert: f64, nr: Option<u64>) -> Result<bool> {
        let Ort::Schritt(i) = self.ort else {
            return Ok(false);
        };
        let Some(Wettlauf::Misst { wahl, nr: soll }) = self.zustaende[i].wette else {
            return Ok(false);
        };
        let wette = self.lektion.schritte[i]
            .wette
            .as_ref()
            .expect("bet running");
        if name != wette.messgroesse || nr != Some(soll) || !wert.is_finite() {
            return Ok(false);
        }
        let richtig = match &wette.regel {
            WettRegel::Bereich(optionen) => optionen[wahl as usize].enthaelt(wert),
            WettRegel::Zahl { toleranz } => {
                (wahl - wert).abs() <= toleranz_absolut(toleranz.as_deref(), wert)
            }
        };
        self.wette_abschliessen(i, wahl, Some(wert), Some(richtig))?;
        Ok(true)
    }

    /// The caller's 5 s timer for the bet with this `nr` ran out. If that
    /// measurement is no longer running (decided, or a timer of an older step)
    /// this is a harmless race and does nothing.
    pub fn wette_zeitlimit(&mut self, nr: u64) -> Result<bool> {
        let Ort::Schritt(i) = self.ort else {
            return Ok(false);
        };
        let Some(Wettlauf::Misst { wahl, nr: soll }) = self.zustaende[i].wette else {
            return Ok(false);
        };
        if soll != nr {
            return Ok(false);
        }
        self.wette_abschliessen(i, wahl, None, None)?;
        Ok(true)
    }

    /// Ends the lesson with the learner's own key statement; only then the
    /// lesson's `kernaussage` becomes visible for comparison.
    pub fn ende(&mut self, kernaussage: &str) -> Result<()> {
        if self.ort != Ort::Abschluss {
            return match self.ort {
                Ort::Einleitung | Ort::Schritt(_) => {
                    unpassend("Die Kernaussage kommt nach dem letzten Schritt.")
                }
                _ => Err(self.ort_fehler()),
            };
        }
        let satz = kernaussage.trim();
        if satz.is_empty() {
            return unpassend("Schreib die Kernaussage in einem Satz.");
        }
        let mut e = self.ereignis("ende", None);
        e.insert("grund".into(), "fertig".into());
        e.insert("kernaussage".into(), satz.into());
        self.schreibe(e)?;
        self.eigene_kernaussage = Some(satz.to_string());
        self.ort = Ort::Beendet;
        Ok(())
    }

    pub fn abbruch(&mut self) -> Result<()> {
        match self.ort {
            Ort::Einleitung | Ort::Schritt(_) | Ort::Abschluss => {}
            _ => return Err(self.ort_fehler()),
        }
        self.wette_ohne_messung()?;
        if let Ort::Schritt(i) = self.ort {
            self.checks_melden(i)?;
        }
        // Aborting is Esc for the whole lesson, so the open step stays open.
        self.verlassen()?;
        let mut e = self.ereignis("ende", None);
        e.insert("grund".into(), "abbruch".into());
        self.schreibe(e)?;
        self.ort = Ort::Beendet;
        Ok(())
    }

    /// ID shared by all events of this session.
    pub fn id(&self) -> Id {
        self.sitzung
    }

    /// Records one call of the tutor (`tutor` event), in the current step if
    /// one is open. Money is accounted in `ausgaben/` (see `crate::ki`); this
    /// event only places the call in the session.
    pub fn tutor(
        &mut self,
        modell: &str,
        prompt_version: u32,
        tokens_ein: u64,
        tokens_aus: u64,
    ) -> Result<()> {
        if self.ort == Ort::Bereit {
            return Err(AblaufFehler::NichtGestartet);
        }
        let schritt = match self.ort {
            Ort::Schritt(i) => Some(i),
            _ => None,
        };
        let mut e = self.ereignis("tutor", schritt);
        e.insert("modell".into(), modell.into());
        e.insert("prompt_version".into(), prompt_version.into());
        e.insert("tokens_ein".into(), tokens_ein.into());
        e.insert("tokens_aus".into(), tokens_aus.into());
        self.schreibe(e)
    }

    // --- view --------------------------------------------------------------

    pub fn ansicht(&self) -> Ansicht {
        let phase = match self.ort {
            Ort::Bereit => Phase::Bereit,
            Ort::Einleitung => Phase::Einleitung,
            Ort::Schritt(_) => Phase::Schritt,
            Ort::Abschluss => Phase::Kernaussage,
            Ort::Beendet => Phase::Beendet,
        };
        let weiter_moeglich = match self.ort {
            Ort::Einleitung => true,
            Ort::Schritt(i) => self.kann_weiter(i).is_ok(),
            _ => false,
        };
        let wette_aktiv = match self.ort {
            Ort::Schritt(i) => matches!(
                self.zustaende[i].wette,
                Some(Wettlauf::Offen | Wettlauf::Misst { .. })
            ),
            _ => false,
        };
        let kernaussage = self.eigene_kernaussage.as_ref().and_then(|_| {
            self.lektion
                .schritte
                .iter()
                .find_map(|s| s.kernaussage.clone())
        });
        Ansicht {
            phase,
            stufe: self.stufe,
            einleitung: self.lektion.einleitung.clone(),
            einleitung_bilder: self
                .lektion
                .einleitung_bilder
                .iter()
                .map(|b| BildAnsicht {
                    pfad: Some(b.pfad.clone()),
                    text: Some(b.text.clone()),
                })
                .collect(),
            applet: self.applet_modus(),
            schritte: (0..self.zustaende.len())
                .filter(|&i| !self.zustaende[i].ausgelassen)
                .map(|i| self.schritt_ansicht(i))
                .collect(),
            weiter_moeglich,
            wette_aktiv,
            eigene_kernaussage: self.eigene_kernaussage.clone(),
            kernaussage,
        }
    }

    fn applet_modus(&self) -> Option<AppletModus> {
        self.lektion.frontmatter.get_str("applet")?;
        Some(match self.stufe {
            // A never loads the applet, so a missing one changes nothing:
            // the "sketch from memory" prompt must stay.
            Stufe::A => AppletModus::AusDemKopf,
            _ if self.applet_fehlt => return None,
            Stufe::C => AppletModus::Ganz,
            Stufe::H => AppletModus::NurZeichnung,
        })
    }

    /// The applet runs (and gets messages) only in C and H.
    fn applet_an(&self) -> bool {
        matches!(
            self.applet_modus(),
            Some(AppletModus::Ganz | AppletModus::NurZeichnung)
        )
    }

    fn schritt_ansicht(&self, i: usize) -> SchrittAnsicht {
        let s = &self.lektion.schritte[i];
        let z = &self.zustaende[i];
        let tor = if !hat_tor(s, self.stufe) {
            Tor::Keins
        } else if z.versucht {
            Tor::Offen
        } else {
            Tor::Zu
        };
        let nach_tor = tor != Tor::Zu;
        let verdeckt = s.ist_verdeckt(self.stufe);
        let erklaerung_sichtbar = !verdeckt || z.erklaerung_offen;
        let hinweise = s.hinweise.as_deref().unwrap_or_default();

        let lage = self.fehlerlage();
        let checks: Vec<CheckAnsicht> = if nach_tor {
            self.gezeigte_checks(s, &lage)
        } else {
            Vec::new()
        }
        .into_iter()
        .map(|c| CheckAnsicht {
            buchstabe: c.art.buchstabe(),
            text: c.text.clone(),
            pflicht: lage.pflicht.contains(&c.art),
        })
        .collect();
        let fehler_satz = z
            .fehlertypen
            .last()
            .and_then(|&typ| fehlertypen::satz(typ, lage.anzahl(typ)));

        let frage = s.frage.as_ref().map(|f| {
            let (art, optionen) = match &f.antwort {
                Antwort::Zahl { .. } => (FrageArt::Zahl, Vec::new()),
                Antwort::Ausdruck { .. } => (FrageArt::Ausdruck, Vec::new()),
                Antwort::Auswahl(o) => (
                    FrageArt::Auswahl,
                    o.iter().map(|o| o.text.clone()).collect(),
                ),
                Antwort::Selbstvergleich => (FrageArt::Selbstvergleich, Vec::new()),
            };
            FrageAnsicht {
                text: f.text.clone(),
                art,
                optionen,
            }
        });

        let wette = match (&z.wette, &s.wette) {
            (Some(lauf), Some(w)) => Some(WettAnsicht {
                frage: w.frage.clone(),
                optionen: match &w.regel {
                    WettRegel::Bereich(o) => o.iter().map(|o| o.text.clone()).collect(),
                    WettRegel::Zahl { .. } => Vec::new(),
                },
                stand: match lauf {
                    Wettlauf::Offen => WettStand::Offen,
                    Wettlauf::Misst { wahl, .. } => WettStand::Misst { wahl: *wahl },
                    Wettlauf::Fertig(stand) => stand.clone(),
                },
            }),
            _ => None,
        };

        // An image belongs to the explanation: it is covered while that is. Its own
        // `verdeckt_ab` covers it further until the gate opens (sketch first).
        let bilder = s
            .bilder
            .iter()
            .map(|b| {
                let offen = erklaerung_sichtbar && (!b.ist_verdeckt(self.stufe) || nach_tor);
                BildAnsicht {
                    pfad: offen.then(|| b.pfad.clone()),
                    text: offen.then(|| b.text.clone()),
                }
            })
            .collect();

        let aktuell = self.ort == Ort::Schritt(i);
        let rueckfrage = z.fehlbild.and_then(|n| {
            s.frage
                .as_ref()
                .and_then(|f| f.fehlbilder.get(n))
                .map(|f| f.rueckfrage.clone())
        });

        SchrittAnsicht {
            id: s.id.clone(),
            titel: s.titel.clone(),
            erklaerung: erklaerung_sichtbar.then(|| s.erklaerung.clone()),
            erklaerung_verfuegbar: !erklaerung_sichtbar && nach_tor,
            frage,
            tor,
            versuch_moeglich: aktuell && self.versuch_erlaubt().is_ok(),
            ergebnis: z.ergebnis,
            meldung: z.meldung.clone(),
            rueckfrage,
            vergleich_offen: z.vergleich_offen,
            geloest: ist_geloest(z),
            hinweise: hinweise[..z.hinweise].to_vec(),
            hinweis_stufen: hinweise.len(),
            hinweis_verfuegbar: nach_tor && !z.vergleich_offen && z.hinweise < hinweise.len(),
            loesung: s.loesung.clone().filter(|_| z.loesung_offen),
            loesung_verfuegbar: nach_tor && s.loesung.is_some() && !z.loesung_offen,
            checks,
            wette,
            bilder,
            woran_frage: self.woran_frage(i),
            fehler_satz,
        }
    }

    /// The checks of a step's `kontrolle` at this level, in file order: all in
    /// A, otherwise the alternating one plus every mandatory one.
    fn gezeigte_checks<'a>(&self, s: &'a Schritt, lage: &fehlertypen::Lage) -> Vec<&'a Check> {
        let checks = s.kontrolle.as_deref().unwrap_or_default();
        if checks.is_empty() {
            return Vec::new();
        }
        if self.stufe == Stufe::A {
            return checks.iter().collect();
        }
        let wechselnd = self.fruehere_starts % checks.len();
        checks
            .iter()
            .enumerate()
            .filter(|(n, c)| *n == wechselnd || lage.pflicht.contains(&c.art))
            .map(|(_, c)| c)
            .collect()
    }

    /// Leaving a step: one `check` event per mandatory check it showed, once.
    /// `sauber: false` if an error of the check's type was named in the step;
    /// `sauber: true` if the learner solved it with an own answer and every
    /// wrong answer before has a type. Otherwise (solution only, a question
    /// left unanswered, step unsolved) nothing is written.
    fn checks_melden(&mut self, i: usize) -> Result<()> {
        let z = &self.zustaende[i];
        if z.checks_gemeldet || z.ausgelassen || !z.versucht || !ist_geloest(z) {
            return Ok(());
        }
        let lage = self.fehlerlage();
        let s = &self.lektion.schritte[i];
        let pflicht: Vec<_> = self
            .gezeigte_checks(s, &lage)
            .into_iter()
            .map(|c| c.art)
            .filter(|a| lage.pflicht.contains(a))
            .collect();
        let mut neu = Vec::new();
        for art in pflicht {
            let sauber = if z.fehlertypen.contains(&fehlertypen::typ_fuer(art)) {
                false
            } else if z.richtig && !z.ohne_typ {
                true
            } else {
                continue;
            };
            let mut e = self.ereignis("check", Some(i));
            e.insert("check".into(), art.buchstabe().to_string().into());
            e.insert("sauber".into(), sauber.into());
            neu.push(e);
        }
        for e in neu {
            self.schreibe(e)?;
        }
        self.zustaende[i].checks_gemeldet = true;
        Ok(())
    }

    // --- internals ---------------------------------------------------------

    fn ereignis(&self, art: &str, schritt: Option<usize>) -> Event {
        let mut e = Event::new();
        e.insert("art".into(), art.into());
        e.insert("sitzung".into(), self.sitzung.to_string().into());
        e.insert("lektion".into(), self.lektion_id.to_string().into());
        if let Some(i) = schritt {
            e.insert("schritt".into(), self.lektion.schritte[i].id.clone().into());
        }
        e
    }

    /// Writes first and records afterwards, so a failed write leaves both the
    /// log and the session state unchanged.
    fn schreibe(&mut self, e: Event) -> Result<()> {
        self.senke.schreibe(&e)?;
        self.ereignisse.push(e);
        Ok(())
    }

    fn ort_fehler(&self) -> AblaufFehler {
        match self.ort {
            Ort::Bereit => AblaufFehler::NichtGestartet,
            Ort::Beendet => AblaufFehler::Beendet,
            _ => AblaufFehler::KeinSchritt,
        }
    }

    fn aktueller_schritt(&self) -> Result<usize> {
        match self.ort {
            Ort::Schritt(i) => Ok(i),
            _ => Err(self.ort_fehler()),
        }
    }

    /// Hints and solution need an attempt first, unless the step has no gate.
    fn tor_offen(&self, i: usize) -> Result<()> {
        if hat_tor(&self.lektion.schritte[i], self.stufe) && !self.zustaende[i].versucht {
            return Err(AblaufFehler::TorZu);
        }
        Ok(())
    }

    fn versuch_erlaubt(&self) -> Result<usize> {
        let i = self.aktueller_schritt()?;
        if !hat_tor(&self.lektion.schritte[i], self.stufe) {
            return unpassend("In diesem Schritt gibt es nichts zu beantworten.");
        }
        let z = &self.zustaende[i];
        if z.vergleich_offen {
            return Err(AblaufFehler::VergleichOffen);
        }
        if z.richtig {
            return unpassend("Der Schritt ist schon gelöst.");
        }
        // Answering with the solution or the covered explanation in view would
        // only copy it, and neither shows up in the grade otherwise. A correct
        // answer opens both by itself, but then the step is solved anyway.
        if z.loesung_offen || z.erklaerung_offen {
            return unpassend("Die Lösung bzw. Erklärung ist schon offen.");
        }
        Ok(i)
    }

    fn kann_weiter(&self, i: usize) -> Result<()> {
        self.tor_offen(i)?;
        let z = &self.zustaende[i];
        if matches!(z.wette, Some(Wettlauf::Offen | Wettlauf::Misst { .. })) {
            return Err(AblaufFehler::WetteOffen);
        }
        if z.vergleich_offen {
            return Err(AblaufFehler::VergleichOffen);
        }
        Ok(())
    }

    /// A correct answer opens the solution and a covered explanation by
    /// itself; that is not a `loesung` event.
    fn geloest(&mut self, i: usize) {
        let z = &mut self.zustaende[i];
        z.richtig = true;
        z.loesung_offen = true;
        z.erklaerung_offen = true;
    }

    /// Leaves the current step (if any) and reveals the next one, or moves on
    /// to the key statement after the last step.
    fn naechster(&mut self) -> Result<()> {
        if let Ort::Schritt(i) = self.ort {
            self.checks_melden(i)?;
        }
        let von = match self.ort {
            Ort::Schritt(i) => i + 1,
            _ => 0,
        };
        let n = self.lektion.schritte.len();
        let j = (von..n).find(|&j| !self.ausgelassen(j)).unwrap_or(n);
        if j < n {
            let e = self.ereignis("schritt", Some(j));
            self.schreibe(e)?;
        }
        // Only after the write, so a failed log leaves the session unchanged.
        for _ in von..j {
            self.zustaende.push(Zustand {
                ausgelassen: true,
                ..Zustand::default()
            });
        }
        if j >= n {
            self.sperre(false);
            self.ort = Ort::Abschluss;
            return Ok(());
        }

        let wette_an = self.applet_an() && self.lektion.schritte[j].wette.is_some();
        self.zustaende.push(Zustand {
            wette: wette_an.then_some(Wettlauf::Offen),
            ..Zustand::default()
        });
        self.ort = Ort::Schritt(j);

        if self.applet_an() {
            // Hide first, so the new scene never flashes its live values.
            self.ausblenden_aktualisieren();
            if let Some(szene) = &self.lektion.schritte[j].szene {
                self.nr += 1;
                self.ausgang.push(Befehl::Szene {
                    preset: szene.preset.clone(),
                    parameter: szene.parameter.clone(),
                    fest: szene.fest.clone(),
                    nr: self.nr,
                });
            }
        }
        // Mask and scene first, then the lock; with a bet in the next step an
        // existing lock simply stays, so the new values are never visible.
        self.sperre(wette_an);
        Ok(())
    }

    /// A step with a bet but nothing to answer only says „look at the
    /// applet“. Without a running applet (A, or no `bereit`) the bet is
    /// dropped and the text would point at nothing, so the step is not shown
    /// and gets no `schritt` event. Likewise, a closing step that holds only
    /// `:::kernaussage` and no body content leads straight to the key
    /// statement instead of showing an empty step.
    fn ausgelassen(&self, j: usize) -> bool {
        let s = &self.lektion.schritte[j];
        (s.wette.is_some() && !hat_tor(s, self.stufe) && !self.applet_an())
            || (s.kernaussage.is_some() && schritt_inhaltsleer(s))
    }

    /// Sends `sperre` only when it changes.
    fn sperre(&mut self, aktiv: bool) {
        if self.gesperrt != aktiv && self.applet_an() {
            self.ausgang.push(Befehl::Sperre { aktiv });
            self.gesperrt = aktiv;
        }
    }

    /// `Esc` on an attempted, unsolved step: the step stays open, without grade.
    /// Once the solution or a covered explanation was uncovered, leaving is just
    /// moving on and must not erase the `nochmal` grade.
    fn verlassen(&mut self) -> Result<()> {
        let Ort::Schritt(i) = self.ort else {
            return Ok(());
        };
        let z = &self.zustaende[i];
        if !z.versucht || z.richtig || z.loesung_offen || z.erklaerung_offen || z.verlassen {
            return Ok(());
        }
        let e = self.ereignis("verlassen", Some(i));
        self.schreibe(e)?;
        self.zustaende[i].verlassen = true;
        Ok(())
    }

    /// Live values stay hidden in a step with a question until it is solved;
    /// in H sliders and values are always hidden. `ausblenden` replaces the
    /// previous one, so it is only sent when it changes.
    fn ausblenden_aktualisieren(&mut self) {
        if !self.applet_an() {
            return;
        }
        let ungeloeste_frage = match self.ort {
            Ort::Schritt(i) => {
                let z = &self.zustaende[i];
                self.lektion.schritte[i].frage.is_some() && !ist_geloest(z)
            }
            _ => false,
        };
        let teile = match self.stufe {
            Stufe::H => vec![Teil::Regler, Teil::Werte],
            _ if ungeloeste_frage => vec![Teil::Werte],
            _ => Vec::new(),
        };
        if self.ausblenden.as_ref() != Some(&teile) {
            self.ausblenden = Some(teile.clone());
            self.ausgang.push(Befehl::Ausblenden { teile });
        }
    }

    fn wette_abschliessen(
        &mut self,
        i: usize,
        wahl: f64,
        gemessen: Option<f64>,
        richtig: Option<bool>,
    ) -> Result<()> {
        let mut e = self.ereignis("wette", Some(i));
        e.insert("wahl".into(), self.wahl_json(i, wahl));
        e.insert("gemessen".into(), json!(gemessen));
        e.insert("richtig".into(), json!(richtig));
        self.schreibe(e)?;
        self.zustaende[i].wette = Some(Wettlauf::Fertig(WettStand::Fertig {
            wahl,
            gemessen,
            richtig,
        }));
        Ok(())
    }

    /// Leaving while the bet is measured still records the prediction, like a
    /// time-out: the bet was placed, only the measurement is missing.
    fn wette_ohne_messung(&mut self) -> Result<()> {
        if let Ort::Schritt(i) = self.ort {
            if let Some(Wettlauf::Misst { wahl, .. }) = self.zustaende[i].wette {
                self.wette_abschliessen(i, wahl, None, None)?;
            }
        }
        Ok(())
    }

    /// Option numbers are logged as integers, estimates as numbers.
    fn wahl_json(&self, i: usize, wahl: f64) -> Value {
        match self.lektion.schritte[i].wette.as_ref().map(|w| &w.regel) {
            Some(WettRegel::Bereich(_)) => json!(wahl as u64),
            _ => json!(wahl),
        }
    }
}

/// Solved means a correct answer or an opened solution; with a self
/// comparison only once the learner has given the verdict.
fn ist_geloest(z: &Zustand) -> bool {
    z.richtig || (z.loesung_offen && !z.vergleich_offen)
}

/// A wrong answer; `unlesbar` is none, the input could not be read.
fn ist_falsch(b: Bewertung) -> bool {
    matches!(
        b,
        Bewertung::Falsch | Bewertung::FaktorVorzeichen | Bewertung::Einheit
    )
}

fn pruefe_sicherheit(sicherheit: Option<u8>) -> Result<()> {
    if sicherheit.is_some_and(|s| s > 100) {
        return unpassend("Die Sicherheit liegt zwischen 0 und 100.");
    }
    Ok(())
}

/// Absolute tolerance of a number bet around the measured value, with the
/// grammar of the answer checker (`"2%"` relative, a plain number absolute,
/// missing 1 %), so a bet and a `frage` read `toleranz` alike. An unreadable
/// value (reported by `lern pruefe`) falls back to the default instead of
/// failing the lesson.
fn toleranz_absolut(toleranz: Option<&str>, gemessen: f64) -> f64 {
    pruefen::toleranz_absolut(toleranz, gemessen).unwrap_or(0.01 * gemessen.abs())
}

#[cfg(test)]
mod fehler_tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn codes_and_localized_messages_cover_all_variants() {
        let faelle = vec![
            AblaufFehler::NichtGestartet,
            AblaufFehler::SchonGestartet,
            AblaufFehler::Beendet,
            AblaufFehler::KeinSchritt,
            AblaufFehler::TorZu,
            AblaufFehler::WetteOffen,
            AblaufFehler::VergleichOffen,
            AblaufFehler::Unpassend("invalid input".into()),
            AblaufFehler::KeinGeraet,
            AblaufFehler::KeineId,
            AblaufFehler::Lektion(vec![]),
            AblaufFehler::Kern(crate::Error::NoDevice),
        ];
        let mut codes = BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(AblaufFehler::TorZu.code(), "ABLAUF_TOR_ZU");
        assert!(AblaufFehler::TorZu.meldung("de").contains("Weiß ich nicht"));
        assert!(AblaufFehler::TorZu.meldung("en").contains("I don't know"));
    }
}
