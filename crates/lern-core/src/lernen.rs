//! Learning a lesson from a vault: one entry point for the app, the CLI and MCP.
//!
//! [`crate::ablauf::Sitzung`] knows the rules of a lesson, [`crate::haenger::Haenger`]
//! the help staircase of a step. This module ties both to a vault (lesson file,
//! level from `fortschritt/`, events into `sitzungen/`) and speaks in plain,
//! serializable actions ([`Aktion`]) and states ([`Stand`]). A front end only
//! forwards input and draws the state, so every rule stays here.
//!
//! The caller passes a monotonic time with every call (milliseconds since an
//! arbitrary origin, e.g. `performance.now()` in the app). The core owns no clock.
//! If that time jumps back (the front end started over, its clock with it), the
//! session carries on from where it was.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;

use chrono::{DateTime, FixedOffset};

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use crate::ablauf::WettWahl;
use crate::ablauf::{
    self, AblaufFehler, Ansicht, Nachricht, Phase, Pruefer, Result, SchrittAnsicht, Sitzung, Tor,
    VaultSenke,
};
use crate::fehlertypen;
use crate::fortschritt;
use crate::gehirn::{self, Koennen};
use crate::haenger::{self, Anzeige, Haenger, Halt, Wahl};
use crate::lektion::{self, Fehlertyp, Stufe};
use crate::log;
use crate::objekte::{self, Typ};
use crate::tiefe::Tiefe;
use crate::zuruecksetzen::{self, Sicht};
use crate::{Id, Vault};

/// What the learner did. Serialized with `art`, e.g. `{"art": "versuch", "text": "…"}`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum Aktion {
    /// `→` or space: reveal the next step (or go on to the key statement).
    Weiter,
    /// `Esc`: leave the step without penalty.
    Ueberspringen,
    Versuch {
        text: String,
        #[serde(default)]
        sicherheit: Option<u8>,
    },
    WeissNicht,
    Auswahl {
        wahl: Vec<usize>,
        #[serde(default)]
        sicherheit: Option<u8>,
    },
    Selbstvergleich {
        richtig: bool,
    },
    Hinweis,
    Loesung,
    Erklaerung,
    Wetten {
        wahl: WettWahl,
    },
    /// A `wert` message of the applet.
    Messwert {
        name: String,
        wert: f64,
        #[serde(default)]
        nr: Option<u64>,
    },
    /// The 5 s timer for the bet with this `nr` ran out.
    WetteZeitlimit {
        nr: u64,
    },
    /// The applet did not report `bereit` within 5 s.
    AppletFehlt,
    /// The applet frame was loaded anew (view left and opened again): the
    /// answer carries the messages that restore scene, mask and lock.
    AppletNeu,
    Ende {
        kernaussage: String,
    },
    Abbruch,
    /// Typing in the thinking field: the 90 s clock starts over.
    Eingabe,
    Denkfeld {
        fokus: bool,
    },
    /// „Rechne auf Papier“: the clocks stand still while it is on.
    Papier {
        an: bool,
    },
    /// Window hidden or device asleep: the clocks stand still.
    Hintergrund {
        an: bool,
    },
    /// A choice in the Haenger line (task K6), e.g.
    /// `{"art": "haenger_wahl", "wahl": "parken"}`. Writes one `haenger` event,
    /// also without a visible line (then `ausloeser: "direkt"`).
    HaengerWahl {
        wahl: Wahl,
    },
    /// Dismisses the Haenger line. Nothing is logged (`docs/FORMAT.md`).
    HaengerWeg,
    /// Ends the break chosen in the Haenger line.
    PauseEnde,
    /// Nothing happened; only asks for the state at this time (the timer of
    /// [`Stand::naechste_uhr_ms`] ran out).
    Uhr,
    /// One click on „Woran lag's?“, e.g. `{"art": "fehlertyp", "typ": "faktor"}`.
    Fehlertyp {
        typ: Fehlertyp,
    },
    /// `Esc` on „Woran lag's?“: the question goes away, nothing is logged.
    FehlertypWeg,
}

/// What the help staircase shows right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Hilfe {
    Nichts,
    /// `H` glows quietly, without text.
    HLeuchten,
    /// "Kleiner machen · Parken · Pause" (task K6; never together with the glow).
    HaengerZeile,
}

/// Everything a front end needs after an action.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stand {
    pub sitzung: String,
    pub lektion: String,
    pub titel: String,
    /// Key of the applet under `applets/`, if the lesson has one.
    pub applet: Option<String>,
    pub ansicht: Ansicht,
    /// Applet messages produced by this action, in order. Post them as they are.
    pub nachrichten: Vec<Nachricht>,
    pub hilfe: Hilfe,
    pub papier: bool,
    /// The break chosen in the Haenger line is running: the clocks stand still
    /// until [`Aktion::PauseEnde`].
    pub pause: bool,
    /// „Kleiner machen“ in the Haenger line would be accepted right now. The
    /// line also shows where it would not (no hints, or all open), because
    /// „Parken“ and „Pause“ still help there; front ends grey the button out.
    pub kleiner_moeglich: bool,
    /// After this many milliseconds `hilfe` may change by itself: call again
    /// with [`Aktion::Uhr`] then. `None`: nothing to wait for.
    pub naechste_uhr_ms: Option<u64>,
    /// Set as long as a bet is being measured (not only right after it was
    /// placed, so a front end that comes back can still finish it): keep one
    /// 5 s timer per `nr` and report [`Aktion::WetteZeitlimit`] when it runs out.
    pub wette_nr: Option<u64>,
}

/// Monotonic milliseconds from the caller as a duration; nonsense becomes 0.
pub fn zeit(ms: f64) -> Duration {
    if ms.is_finite() && ms > 0.0 {
        Duration::from_secs_f64(ms / 1000.0)
    } else {
        Duration::ZERO
    }
}

/// A running lesson in a vault.
pub struct Lernsitzung {
    sitzung: Sitzung<Pruefer, VaultSenke>,
    /// For the `haenger` events, which the lesson rules know nothing about.
    vault: Vault,
    id: Id,
    titel: String,
    haenger: Haenger,
    /// Step the help staircase belongs to; a new step starts it over.
    schritt: Option<String>,
    papier: bool,
    pause: bool,
    hintergrund: bool,
    fokus: bool,
    /// The last action was `Esc`. Then the next step inherits the Esc count:
    /// `Esc` always leaves the step, so "2× Esc" (K6) spans consecutive steps.
    nach_esc: bool,
    /// Last time the caller passed, and what is added to it (see [`Lernsitzung::uhr`]).
    roh_zuletzt: Duration,
    versatz: Duration,
}

impl Lernsitzung {
    /// Loads the lesson `lektion` and starts a session. Without `stufe` the
    /// level comes from `fortschritt/` (`A?` plays as A, no event yet: C).
    pub fn starte(
        vault: &Vault,
        lektion: Id,
        stufe: Option<Stufe>,
        t: Duration,
    ) -> Result<(Self, Stand)> {
        Self::starte_ab(vault, lektion, stufe, None, t)
    }

    /// Like [`Lernsitzung::starte`], but opens the lesson at step `ab` (its ID,
    /// e.g. from "Heute"). The steps before it are passed with `Esc`, exactly
    /// as if the learner had pressed it: free of penalty, every step gets its
    /// `schritt` event and the applet receives every scene in order, so it ends
    /// up where a normal run would have left it. An unknown ID (the lesson was
    /// edited since) starts at the beginning.
    pub fn starte_ab(
        vault: &Vault,
        lektion: Id,
        stufe: Option<Stufe>,
        ab: Option<&str>,
        t: Duration,
    ) -> Result<(Self, Stand)> {
        Self::starte_mit(vault, lektion, stufe, Tiefe::default(), ab, t)
    }

    /// Like [`Lernsitzung::starte_ab`], with the depth the learner chose for this hour (logged in
    /// the `start` event, read by `wo_bin_ich`).
    pub fn starte_mit(
        vault: &Vault,
        lektion: Id,
        stufe: Option<Stufe>,
        tiefe: Tiefe,
        ab: Option<&str>,
        t: Duration,
    ) -> Result<(Self, Stand)> {
        let objekt = objekte::find(vault, lektion)?
            .filter(|o| o.doc.get_str("typ") == Some(Typ::Lektion.as_str()))
            .ok_or_else(|| AblaufFehler::Unpassend("Diese Lektion gibt es nicht.".into()))?;
        if crate::steuerung::ist_zurueckgehalten(vault, lektion)? {
            return Err(AblaufFehler::Unpassend(
                "Diese Aufgabe gehört zu einer zurückgehaltenen Prüfung und wird erst in der Probeprüfung geöffnet."
                    .into(),
            ));
        }
        let text = std::fs::read_to_string(&objekt.path).map_err(|e| crate::Error::Io {
            path: objekt.path.clone(),
            source: e,
        })?;
        let stufe = match stufe {
            Some(s) => s,
            None => stufe_aus_fortschritt(vault, lektion)?,
        };
        let starts = ablauf::fruehere_starts(vault, lektion)?;
        let senke = VaultSenke::neu(vault)?;
        let id = Id::new();
        let mut sitzung = Sitzung::neu(&text, stufe, starts, id, Pruefer, senke)?;
        let applet = sitzung.lektion().frontmatter.get_str("applet");
        if let Some(meta) = applet
            .filter(|k| gueltiger_applet_key(k))
            .and_then(|k| lektion::lade_applet(&vault.path("applets").join(k)).ok())
        {
            sitzung.messgroessen(meta.messgroessen);
        }
        sitzung.tiefe(tiefe);
        sitzung.fehler_vorher(fehlertypen::fenster_im_vault(
            vault,
            chrono::Local::now().fixed_offset(),
        )?);
        sitzung.start()?;
        let mut neu = Lernsitzung {
            titel: objekt.titel().to_string(),
            sitzung,
            vault: vault.clone(),
            id,
            haenger: Haenger::new(t),
            schritt: None,
            papier: false,
            pause: false,
            hintergrund: false,
            fokus: false,
            nach_esc: false,
            roh_zuletzt: t,
            versatz: Duration::ZERO,
        };
        let ziel = ab.and_then(|ab| {
            neu.sitzung
                .lektion()
                .schritte
                .iter()
                .position(|s| s.id == ab)
        });
        if let Some(ab_id) = ab.filter(|_| ziel.is_some()) {
            while matches!(
                neu.sitzung.ansicht().phase,
                Phase::Einleitung | Phase::Schritt
            ) {
                if neu
                    .sitzung
                    .ansicht()
                    .schritte
                    .last()
                    .is_some_and(|s| s.id == ab_id)
                {
                    break;
                }
                neu.sitzung.ueberspringen()?;
            }
        }
        let stand = neu.stand(t);
        Ok((neu, stand))
    }

    /// Opens the lesson at step `schritt` for someone who comes from outside its order (the
    /// brain view). Unlike [`Lernsitzung::starte_ab`] for "Heute", the steps before it were
    /// usually never seen, so the jump is logged and their nodes stay as they are.
    pub fn starte_sprung(
        vault: &Vault,
        lektion: Id,
        schritt: &str,
        t: Duration,
    ) -> Result<(Self, Stand)> {
        let (mut neu, _) = Self::starte_ab(vault, lektion, None, Some(schritt), t)?;
        neu.sitzung.sprung_vermerken()?;
        let stand = neu.stand(t);
        Ok((neu, stand))
    }

    pub fn sitzung(&self) -> &Sitzung<Pruefer, VaultSenke> {
        &self.sitzung
    }

    /// Carries out one action at time `t`. On an error nothing in the lesson has
    /// changed (only the time scale has moved on) and the error text (German)
    /// can be shown as it is.
    pub fn aktion(&mut self, aktion: Aktion, t: Duration) -> Result<Stand> {
        let t = self.uhr(t);
        let mut vorab = Vec::new();
        self.nach_esc = matches!(aktion, Aktion::Ueberspringen);
        let s = &mut self.sitzung;
        match aktion {
            Aktion::Weiter => s.weiter()?,
            Aktion::Ueberspringen => {
                s.ueberspringen()?;
                self.haenger.esc(t);
            }
            Aktion::Versuch { text, sicherheit } => {
                s.versuch(&text, sicherheit)?;
                self.haenger.eingabe(t);
            }
            Aktion::WeissNicht => {
                s.weiss_nicht()?;
                self.haenger.eingabe(t);
            }
            Aktion::Auswahl { wahl, sicherheit } => {
                s.auswahl(&wahl, sicherheit)?;
                self.haenger.eingabe(t);
            }
            Aktion::Selbstvergleich { richtig } => {
                s.selbstvergleich(richtig)?;
                self.haenger.eingabe(t);
            }
            Aktion::Hinweis => {
                s.hinweis()?;
                self.haenger.hinweis_geoeffnet(t);
            }
            Aktion::Loesung => {
                s.loesung()?;
                self.haenger.eingabe(t);
            }
            Aktion::Erklaerung => {
                s.erklaerung()?;
                self.haenger.eingabe(t);
            }
            Aktion::Wetten { wahl } => {
                s.wetten(wahl)?;
                self.haenger.eingabe(t);
            }
            Aktion::Messwert { name, wert, nr } => {
                s.messwert(&name, wert, nr)?;
            }
            Aktion::WetteZeitlimit { nr } => {
                s.wette_zeitlimit(nr)?;
            }
            Aktion::AppletFehlt => s.applet_fehlt()?,
            Aktion::AppletNeu => vorab = s.applet_neu_aufbauen(),
            Aktion::Ende { kernaussage } => s.ende(&kernaussage)?,
            Aktion::Abbruch => s.abbruch()?,
            Aktion::Eingabe => self.haenger.eingabe(t),
            Aktion::Denkfeld { fokus } => {
                self.fokus = fokus;
                self.haenger.denkfeld_fokus(t, fokus);
            }
            Aktion::Papier { an } => {
                self.papier = an;
                self.haenger.papier(t, an);
            }
            Aktion::Hintergrund { an } => {
                self.hintergrund = an;
                self.haenger.halt(t, Halt::Hintergrund, an);
            }
            Aktion::HaengerWahl { wahl } => self.haenger_wahl(wahl, t)?,
            Aktion::HaengerWeg => {
                // Only a visible line can be dismissed; otherwise this would quietly
                // reset the Esc count and the clocks.
                if self.hilfe_jetzt(t) == Hilfe::HaengerZeile {
                    self.haenger.schliessen(t);
                }
            }
            Aktion::PauseEnde => {
                self.pause = false;
                self.haenger.halt(t, Halt::Pause, false);
            }
            Aktion::Uhr => {}
            Aktion::Fehlertyp { typ } => s.fehlertyp(typ)?,
            Aktion::FehlertypWeg => s.fehlertyp_weg()?,
        }
        let mut stand = self.stand(t);
        if !vorab.is_empty() {
            vorab.append(&mut stand.nachrichten);
            stand.nachrichten = vorab;
        }
        Ok(stand)
    }

    /// Carries out a choice of the Haenger line. It is checked first, so a
    /// refused choice writes nothing. Then the choice is logged and carried
    /// out; the line only goes away once everything succeeded. If a later
    /// write fails (e.g. the `versuch` of „Kleiner machen“), the `haenger`
    /// event may stand alone in the log: it records what was chosen, not what
    /// came of it. The line then stays, so the learner can choose again.
    ///
    /// - „Kleiner machen“ hands out the next hint level as a bridge. Before the
    ///   gate it first counts as „Weiß ich nicht“: four stuck minutes are an
    ///   honest „I don't know“, and the hint must not slip past the gate.
    /// - „Parken“ leaves the step like `Esc` (without penalty, it stays open),
    ///   but is no `Esc` for the count of the next step.
    /// - „Pause“ stops the clocks like „Rechne auf Papier“ until [`Aktion::PauseEnde`].
    fn haenger_wahl(&mut self, wahl: Wahl, t: Duration) -> Result<()> {
        let ansicht = self.sitzung.ansicht();
        let schritt = match (ansicht.phase, ansicht.schritte.last()) {
            (Phase::Schritt, Some(s)) => s,
            _ => return Err(AblaufFehler::KeinSchritt),
        };
        let vor_dem_tor = vor_dem_tor(schritt);
        if wahl == Wahl::KleinerMachen && !kleiner_moeglich(schritt) {
            return Err(AblaufFehler::Unpassend(
                "Kleiner geht dieser Schritt nicht. Parken oder Pause?".into(),
            ));
        }
        let mut haenger = self.haenger.clone();
        let gewaehlt = haenger.waehle(t, wahl);
        haenger::melde_wahl(&self.vault, &self.id.to_string(), &schritt.id, gewaehlt)?;
        match wahl {
            Wahl::KleinerMachen => {
                if vor_dem_tor {
                    self.sitzung.weiss_nicht()?;
                }
                self.sitzung.hinweis()?;
                haenger.hinweis_geoeffnet(t);
            }
            Wahl::Parken => self.sitzung.ueberspringen()?,
            Wahl::Pause => {
                self.pause = true;
                haenger.halt(t, Halt::Pause, true);
            }
        }
        self.haenger = haenger;
        Ok(())
    }

    /// What the help staircase shows at `t` and when that may change by itself.
    fn hilfe_mit_uhr(&self, t: Duration) -> (Hilfe, Option<Duration>) {
        let ansicht = self.sitzung.ansicht();
        let Some(s) = offener_schritt(&ansicht) else {
            return (Hilfe::Nichts, None);
        };
        // A glowing `H` with nothing behind it would be noise. The line, though,
        // offers „Parken“ and „Pause“ too, so it belongs wherever the learner
        // can be stuck on an answer, also without hints (K6).
        let leuchten = s.hinweis_verfuegbar || (s.tor == Tor::Zu && s.hinweis_stufen > 0);
        if !leuchten && !s.versuch_moeglich {
            return (Hilfe::Nichts, None);
        }
        let hilfe = match self.haenger.anzeige(t) {
            Anzeige::Nichts => Hilfe::Nichts,
            Anzeige::HLeuchten if leuchten => Hilfe::HLeuchten,
            Anzeige::HLeuchten => Hilfe::Nichts,
            Anzeige::HaengerZeile => Hilfe::HaengerZeile,
        };
        (hilfe, self.haenger.naechste_aenderung(t))
    }

    fn hilfe_jetzt(&self, t: Duration) -> Hilfe {
        self.hilfe_mit_uhr(t).0
    }

    /// The caller's time on this session's own monotonic scale. The session
    /// lives in the core and outlasts the front end: F5 reloads the webview and
    /// `performance.now()` starts at 0 again. Taken as it is, every clock would
    /// stand still until the new time caught up with the old one, after an hour
    /// of learning for up to an hour. So a step back shifts the scale, and the
    /// gap itself counts as no time.
    fn uhr(&mut self, t: Duration) -> Duration {
        if t < self.roh_zuletzt {
            self.versatz = self.versatz.saturating_add(self.roh_zuletzt - t);
        }
        self.roh_zuletzt = t;
        t.saturating_add(self.versatz)
    }

    /// The state at `t` with the applet messages produced since the last call.
    fn stand(&mut self, t: Duration) -> Stand {
        let ansicht = self.sitzung.ansicht();
        let schritt = match ansicht.phase {
            Phase::Schritt => ansicht.schritte.last().map(|s| s.id.clone()),
            _ => None,
        };
        if schritt != self.schritt {
            // Each step starts its own staircase; halts and focus carry over,
            // because the paper overlay or a hidden window outlast a step.
            self.schritt = schritt;
            let esc = if self.nach_esc {
                self.haenger.esc_anzahl()
            } else {
                0
            };
            self.haenger = Haenger::new(t);
            self.haenger.denkfeld_fokus(t, self.fokus);
            // Before the halts: `Esc` while halted is ignored by design.
            for _ in 0..esc {
                self.haenger.esc(t);
            }
            self.haenger.papier(t, self.papier);
            self.haenger.halt(t, Halt::Pause, self.pause);
            self.haenger.halt(t, Halt::Hintergrund, self.hintergrund);
        }
        let (hilfe, naechste) = self.hilfe_mit_uhr(t);
        let kleiner_moeglich = offener_schritt(&ansicht).is_some_and(kleiner_moeglich);
        Stand {
            sitzung: self.id.to_string(),
            lektion: self
                .sitzung
                .lektion()
                .id()
                .map(|i| i.to_string())
                .unwrap_or_default(),
            titel: self.titel.clone(),
            applet: self
                .sitzung
                .lektion()
                .frontmatter
                .get_str("applet")
                .map(str::to_string),
            nachrichten: self.sitzung.applet_nachrichten(),
            ansicht,
            hilfe,
            papier: self.papier,
            pause: self.pause,
            kleiner_moeglich,
            // Rounded up, so the timer never fires just before the threshold.
            naechste_uhr_ms: naechste.map(|d| d.as_micros().div_ceil(1000) as u64),
            wette_nr: self.sitzung.messende_wette(),
        }
    }
}

/// The current step if it is still unsolved: only there does the staircase run.
fn offener_schritt(ansicht: &Ansicht) -> Option<&SchrittAnsicht> {
    match (ansicht.phase, ansicht.schritte.last()) {
        (Phase::Schritt, Some(s)) if !s.geloest => Some(s),
        _ => None,
    }
}

/// The hints are still locked behind the gate: „Kleiner machen“ then first
/// counts as „Weiß ich nicht“.
fn vor_dem_tor(s: &SchrittAnsicht) -> bool {
    !s.hinweis_verfuegbar && s.tor == Tor::Zu && s.versuch_moeglich && s.hinweis_stufen > 0
}

/// There is a next hint to hand out, now or right after the gate.
fn kleiner_moeglich(s: &SchrittAnsicht) -> bool {
    s.hinweis_verfuegbar || vor_dem_tor(s)
}

/// Level to play from `fortschritt/`: `A?` plays as A, no event yet as C.
pub fn stufe_aus_fortschritt(vault: &Vault, lektion: Id) -> Result<Stufe> {
    let gelesen = zuruecksetzen::lesen(vault, "fortschritt", Sicht::Lernstand)?;
    let stand = fortschritt::stand(&gelesen.events, fortschritt::standard_abstand);
    Ok(match stand.get(&lektion.to_string()).map(|s| s.stufe) {
        None | Some(fortschritt::Stufe::C) => Stufe::C,
        Some(fortschritt::Stufe::H) => Stufe::H,
        Some(fortschritt::Stufe::AVorlaeufig | fortschritt::Stufe::A) => Stufe::A,
    })
}

/// The title of a lesson kept back, the same in every list.
pub const VERDECKT_TITEL: &str = "Zurückgehaltene Aufgabe";

/// One lesson in the picker.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LektionKurz.ts"))]
pub struct LektionKurz {
    pub id: String,
    pub titel: String,
    pub fach: Option<String>,
    /// ID of the topic (`thema` in the front matter), so "Fächer" can open a topic's lessons.
    pub thema: Option<String>,
    /// Applet key (`applet` in the front matter), so a topic can open its applet on its own.
    pub applet: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub dauer_min: Option<u64>,
    pub stufe: Stufe,
    /// `uebung` or `altaufgabe` for a single task instead of a learning path.
    pub rolle: Option<String>,
    /// Where an imported lesson comes from, e.g. `lernzentrale:e4/ueb/<id>`.
    pub herkunft: Option<String>,
    /// Touched at least once: a learning start (`start` with `modus: "lern"`) in
    /// `sitzungen/` or a stage or stress test in `fortschritt/`. Says nothing about finished.
    pub begonnen: bool,
    /// A learning session reached the end of the lesson (`ende{grund: fertig}`, see
    /// `heute::abgeschlossene`).
    pub abgeschlossen: bool,
    /// Latest `t` of those events, as written in the log; `None` if never worked on.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zuletzt: Option<String>,
    /// A task of an exam kept back (`steuerung::zurueckgehaltene_lektionen`): `titel` is
    /// [`VERDECKT_TITEL`], the real one would name what the exam asks. Nothing may open it until
    /// the mock exam.
    pub verdeckt: bool,
}

/// Latest time per lesson, keeping the text as it stands in the log. Times are
/// compared as instants, because devices may write different offsets. An event
/// without a readable `t` is skipped like any broken line.
#[derive(Default)]
struct Zuletzt(BTreeMap<String, (DateTime<FixedOffset>, String)>);

impl Zuletzt {
    fn merke(&mut self, lektion: &str, t: &str) {
        let Ok(zeit) = DateTime::parse_from_rfc3339(t) else {
            return;
        };
        match self.0.get_mut(lektion) {
            Some((alt, _)) if *alt >= zeit => {}
            Some(eintrag) => *eintrag = (zeit, t.to_string()),
            None => {
                self.0.insert(lektion.to_string(), (zeit, t.to_string()));
            }
        }
    }

    fn von(&self, lektion: &str) -> Option<String> {
        self.0.get(lektion).map(|(_, t)| t.clone())
    }
}

/// Learning starts in `sitzungen/` plus the events `fortschritt::stand` attributes to an
/// object. A stress test only counts once the object has a stage, as it does there.
fn zuletzt_bearbeitet(
    sitzungen: &[log::Event],
    fortschritt_log: &[log::Event],
    stand: &BTreeMap<String, fortschritt::Stand>,
) -> Zuletzt {
    let mut z = Zuletzt::default();
    for e in sitzungen {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        if text("art") != Some("start") || text("modus") != Some("lern") {
            continue;
        }
        if let (Some(lektion), Some(t)) = (text("lektion"), text("t")) {
            z.merke(lektion, t);
        }
    }
    for e in fortschritt_log {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        let gueltig = match text("art") {
            Some("stufe") => text("stufe").is_some_and(|s| s.parse::<fortschritt::Stufe>().is_ok()),
            Some("belastungsprobe") => e.get("bestanden").is_some_and(Value::is_boolean),
            _ => false,
        };
        if !gueltig {
            continue;
        }
        if let (Some(objekt), Some(t)) = (text("objekt"), text("t")) {
            if stand.contains_key(objekt) {
                z.merke(objekt, t);
            }
        }
    }
    z
}

/// All lessons of the vault, sorted by title. Unreadable files are skipped;
/// `lern pruefe` reports them.
pub fn lektionen(vault: &Vault) -> Result<Vec<LektionKurz>> {
    let (liste, _warnungen) = objekte::list(vault, Typ::Lektion)?;
    let gelesen = zuruecksetzen::lesen(vault, "fortschritt", Sicht::Lernstand)?;
    let stand = fortschritt::stand(&gelesen.events, fortschritt::standard_abstand);
    let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
    let zuletzt = zuletzt_bearbeitet(&sitzungen.events, &gelesen.events, &stand);
    let fertig = crate::heute::abgeschlossene(&sitzungen.events);
    let zurueck = crate::steuerung::zurueckgehaltene_lektionen(vault)?;
    let mut out: Vec<LektionKurz> = liste
        .iter()
        .filter_map(|o| {
            let id = o.id()?.to_string();
            let stufe = match stand.get(&id).map(|s| s.stufe) {
                None | Some(fortschritt::Stufe::C) => Stufe::C,
                Some(fortschritt::Stufe::H) => Stufe::H,
                Some(_) => Stufe::A,
            };
            let zuletzt_t = zuletzt.von(&id);
            let verdeckt = o.id().is_some_and(|i| zurueck.contains(&i));
            Some(LektionKurz {
                titel: if verdeckt {
                    VERDECKT_TITEL.to_string()
                } else {
                    o.titel().to_string()
                },
                verdeckt,
                fach: o.doc.get_str("fach").map(str::to_string),
                thema: o.doc.get_str("thema").map(str::to_string),
                applet: o
                    .doc
                    .get_str("applet")
                    .map(str::trim)
                    .filter(|a| !a.is_empty())
                    .map(str::to_string),
                rolle: o
                    .doc
                    .get_str("rolle")
                    .map(str::trim)
                    .filter(|r| !r.is_empty())
                    .map(str::to_string),
                dauer_min: o
                    .doc
                    .meta
                    .get("dauer_min")
                    .and_then(serde_yaml::Value::as_u64),
                stufe,
                herkunft: o.doc.get_str("herkunft").map(str::to_string),
                begonnen: zuletzt_t.is_some(),
                abgeschlossen: fertig.contains(&id),
                zuletzt: zuletzt_t,
                id,
            })
        })
        .collect();
    out.sort_by(|a, b| a.titel.cmp(&b.titel).then_with(|| a.id.cmp(&b.id)));
    Ok(out)
}

/// A prerequisite of a lesson that does not sit yet (docs/format/voraussetzungen.md).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Voraussetzung.ts"))]
pub struct Voraussetzung {
    pub knoten: String,
    pub titel: String,
    /// The node's `aussage`: the short refresher shown before the start.
    pub aussage: Option<String>,
    pub koennen: Koennen,
}

/// The prerequisites of `lektion` that are not `sitzt` in the learner's state as of `jetzt`, in
/// the order of the file. Computed, never stored; App and MCP both ask this before a start.
pub fn unsichere_voraussetzungen(
    vault: &Vault,
    lektion: Id,
    jetzt: DateTime<FixedOffset>,
) -> crate::Result<Vec<Voraussetzung>> {
    let Some(o) = objekte::find(vault, lektion)? else {
        return Ok(Vec::new());
    };
    if crate::steuerung::ist_zurueckgehalten(vault, lektion)? {
        return Ok(Vec::new());
    }
    let ids = lektion::voraussetzungen(&o.doc);
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let stand = gehirn::lernstand(vault, jetzt)?;
    let mut out = Vec::new();
    for id in ids {
        let koennen = stand.knoten(id).map_or(Koennen::Kaum, |k| k.koennen);
        if koennen == Koennen::Sitzt {
            continue;
        }
        // A missing node is an error of `lern pruefe`; the start goes on without it.
        let Some(k) = objekte::find(vault, id)? else {
            continue;
        };
        out.push(Voraussetzung {
            knoten: id.to_string(),
            titel: k.titel().to_string(),
            aussage: k.doc.get_str("aussage").map(str::to_string),
            koennen,
        });
    }
    Ok(out)
}

/// An applet of the vault, ready to be loaded by a front end.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AppletQuelle {
    /// `meta.json` as it is (the front end checks it again with its own schema).
    pub meta: Value,
    /// Absolute path of `applet.js`.
    pub code: PathBuf,
}

/// `applets/<key>/` if `meta.json` is valid and `applet.js` exists, otherwise
/// `None`: the lesson then runs without the applet. The key is checked first,
/// so no path outside `applets/` can be named.
pub fn applet_quelle(vault: &Vault, key: &str) -> Result<Option<AppletQuelle>> {
    if !gueltiger_applet_key(key) {
        return Ok(None);
    }
    let ordner = vault.path("applets").join(key);
    let code = ordner.join("applet.js");
    let Ok(code_text) = std::fs::read_to_string(&code) else {
        return Ok(None);
    };
    if lektion::lade_applet(&ordner).is_err()
        || crate::applets::pruefe_applet_code(&code_text)
            .iter()
            .any(|b| b.schwere == lektion::Schwere::Fehler)
    {
        return Ok(None);
    }
    let pfad = ordner.join("meta.json");
    let text = std::fs::read_to_string(&pfad).map_err(|e| crate::Error::Io {
        path: pfad.clone(),
        source: e,
    })?;
    // Same BOM rule as `lektion::lade_applet`, which just accepted this file.
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let meta: Value = serde_json::from_str(text).map_err(crate::Error::from)?;
    Ok(Some(AppletQuelle { meta, code }))
}

/// Key rule from FORMAT.md, "Applets": `a-z`, `0-9` and `-`. Checked before a key becomes
/// a path, so no folder outside `applets/` can be named.
pub(crate) fn gueltiger_applet_key(key: &str) -> bool {
    !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

mod tutor;
pub use tutor::GeteilteSitzung;

#[cfg(test)]
mod tests;
