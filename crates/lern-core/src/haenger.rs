//! "Haenger" (stuck) staircase of a lesson step, see `docs/PLAN.md` section 12.
//!
//! One small state machine per step. It owns no clock: the app passes monotonic
//! timestamps (`Duration` since an arbitrary origin, e.g. app start) into every call.
//! That keeps the logic testable and independent of the platform.
//!
//! Two levels of help, never shown together:
//! - `HLeuchten`: after [`H_NACH`] of active time without input the hint key `H` glows
//!   quietly (no text).
//! - `HaengerZeile`: after [`HAENGER_NACH`] of active time in the focused thinking
//!   field, or [`ESC_SCHWELLE`] times `Esc`, the line "Kleiner machen / Parken / Pause"
//!   appears.
//!
//! Nothing here is a mistake counter. Waiting, `Esc` and choosing an option never
//! count against the learner, and no state is persisted (only the optional choice log).

use std::time::Duration;

use serde::Deserialize;
use serde_json::json;

use crate::error::{Error, Result};
use crate::log;
use crate::Vault;

/// Active time without input after which `H` glows.
pub const H_NACH: Duration = Duration::from_secs(90);
/// Active time in the focused thinking field after which the Haenger line appears.
pub const HAENGER_NACH: Duration = Duration::from_secs(240);
/// Number of `Esc` presses in one step after which the Haenger line appears.
pub const ESC_SCHWELLE: u32 = 2;

/// What the UI should show right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anzeige {
    Nichts,
    /// `H` glows quietly, without text.
    HLeuchten,
    /// "Kleiner machen / Parken / Pause".
    HaengerZeile,
}

/// The three options of the Haenger line. Serialized like in the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Wahl {
    KleinerMachen,
    Parken,
    Pause,
}

impl Wahl {
    /// Name used in the log (`docs/FORMAT.md`).
    pub fn as_str(self) -> &'static str {
        match self {
            Wahl::KleinerMachen => "kleiner_machen",
            Wahl::Parken => "parken",
            Wahl::Pause => "pause",
        }
    }
}

/// Reasons why the clocks stand still.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Halt {
    /// "Rechne auf Papier".
    Papier,
    /// The break chosen in the Haenger line.
    Pause,
    /// The app window is hidden or the device is asleep.
    Hintergrund,
}

/// What made the Haenger line appear.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ausloeser {
    Zeit,
    Esc,
}

impl Ausloeser {
    pub fn as_str(self) -> &'static str {
        match self {
            Ausloeser::Zeit => "zeit",
            Ausloeser::Esc => "esc",
        }
    }
}

/// Result of [`Haenger::waehle`]: the app carries the choice out, the trigger goes to the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gewaehlt {
    pub wahl: Wahl,
    /// `None` if the line was not showing (e.g. a keyboard shortcut for a choice).
    pub ausloeser: Option<Ausloeser>,
}

#[derive(Debug, Clone)]
pub struct Haenger {
    /// Latest time seen. Timestamps going backwards are clamped to it, so a clock
    /// hiccup can neither panic nor make a clock run negative.
    zuletzt: Duration,
    /// Active time since the last input (for `H`).
    ohne_eingabe: Duration,
    /// Active time with the thinking field focused since step start / last choice (for the line).
    im_denkfeld: Duration,
    fokus: bool,
    /// Reasons the clocks stand still, indexed by [`Halt`]. Reasons may overlap.
    halt: [bool; 3],
    esc: u32,
    /// The second `Esc` came before the time threshold, so `Esc` is the trigger.
    esc_zuerst: bool,
}

impl Haenger {
    /// `start` is the timestamp at which the step begins. The thinking field starts unfocused.
    pub fn new(start: Duration) -> Self {
        Haenger {
            zuletzt: start,
            ohne_eingabe: Duration::ZERO,
            im_denkfeld: Duration::ZERO,
            fokus: false,
            halt: [false; 3],
            esc: 0,
            esc_zuerst: false,
        }
    }

    /// Clocks as they would be at `t`, without changing anything.
    fn vorgerueckt(&self, t: Duration) -> (Duration, Duration, Duration) {
        let jetzt = t.max(self.zuletzt);
        if self.angehalten() {
            // Paper, break and background stop both clocks, however long they take.
            return (self.ohne_eingabe, self.im_denkfeld, jetzt);
        }
        let dt = jetzt - self.zuletzt;
        let ohne_eingabe = self.ohne_eingabe.saturating_add(dt);
        let im_denkfeld = if self.fokus {
            self.im_denkfeld.saturating_add(dt)
        } else {
            self.im_denkfeld
        };
        (ohne_eingabe, im_denkfeld, jetzt)
    }

    fn vorruecken(&mut self, t: Duration) {
        let (ohne_eingabe, im_denkfeld, jetzt) = self.vorgerueckt(t);
        self.ohne_eingabe = ohne_eingabe;
        self.im_denkfeld = im_denkfeld;
        self.zuletzt = jetzt;
    }

    /// Key press or dictation in the thinking field: the 90 s clock starts over,
    /// a glowing `H` fades out. An already visible Haenger line stays until the
    /// learner chooses or dismisses it.
    pub fn eingabe(&mut self, t: Duration) {
        self.vorruecken(t);
        self.ohne_eingabe = Duration::ZERO;
    }

    /// Only focused time in the thinking field counts towards the 4 minutes.
    pub fn denkfeld_fokus(&mut self, t: Duration, fokus: bool) {
        self.vorruecken(t);
        self.fokus = fokus;
    }

    /// `Esc` in this step. The second one shows the Haenger line at once.
    /// `Esc` while the clocks are halted is ignored: it most likely closes the
    /// paper overlay or wakes the window and must not produce a false alarm.
    pub fn esc(&mut self, t: Duration) {
        self.vorruecken(t);
        if self.angehalten() {
            return;
        }
        self.esc = self.esc.saturating_add(1);
        if self.esc >= ESC_SCHWELLE && self.im_denkfeld < HAENGER_NACH {
            self.esc_zuerst = true;
        }
    }

    /// Switches one reason for halting on or off. The clocks stand still, nothing
    /// is shown and `Esc` is ignored as long as *any* reason is active; reasons
    /// can overlap (paper on, window hidden and shown again: still halted).
    pub fn halt(&mut self, t: Duration, grund: Halt, an: bool) {
        self.vorruecken(t);
        self.halt[grund as usize] = an;
    }

    /// `Esc` presses counted since the step began or the last choice.
    pub fn esc_anzahl(&self) -> u32 {
        self.esc
    }

    /// Short form for "Rechne auf Papier".
    pub fn papier(&mut self, t: Duration, an: bool) {
        self.halt(t, Halt::Papier, an);
    }

    fn angehalten(&self) -> bool {
        self.halt.iter().any(|&h| h)
    }

    /// The learner pressed `H`: the glow disappears and the 90 s clock starts over.
    pub fn hinweis_geoeffnet(&mut self, t: Duration) {
        self.vorruecken(t);
        self.ohne_eingabe = Duration::ZERO;
    }

    /// The learner chose an option. The line disappears, the 4 minute clock and the
    /// `Esc` counter start over. The app carries the choice out. Choosing
    /// `Wahl::Pause` does *not* halt the clocks here: the app calls
    /// `halt(t, Halt::Pause, true)` when the break starts and `false` when it ends.
    pub fn waehle(&mut self, t: Duration, wahl: Wahl) -> Gewaehlt {
        self.vorruecken(t);
        let ausloeser = self.ausloeser_jetzt();
        self.zuruecksetzen();
        Gewaehlt { wahl, ausloeser }
    }

    /// Dismisses the line without a choice. It returns at the earliest after
    /// another [`HAENGER_NACH`] of focused thinking time or [`ESC_SCHWELLE`] more `Esc`.
    pub fn schliessen(&mut self, t: Duration) {
        self.vorruecken(t);
        self.zuruecksetzen();
    }

    /// Choosing or dismissing is an interaction, so the 90 s clock restarts too;
    /// otherwise `H` would start glowing the moment the line disappears.
    fn zuruecksetzen(&mut self) {
        self.im_denkfeld = Duration::ZERO;
        self.ohne_eingabe = Duration::ZERO;
        self.esc = 0;
        self.esc_zuerst = false;
    }

    fn ausloeser_jetzt(&self) -> Option<Ausloeser> {
        if self.esc_zuerst {
            Some(Ausloeser::Esc)
        } else if self.im_denkfeld >= HAENGER_NACH {
            Some(Ausloeser::Zeit)
        } else if self.esc >= ESC_SCHWELLE {
            Some(Ausloeser::Esc)
        } else {
            None
        }
    }

    /// How long after `t` [`Haenger::anzeige`] can change by itself, if nothing
    /// else happens. `None` while halted or once nothing is left to cross. The
    /// app sets one timer for this instead of polling the clock every second.
    pub fn naechste_aenderung(&self, t: Duration) -> Option<Duration> {
        if self.angehalten() {
            return None;
        }
        let (ohne_eingabe, im_denkfeld, _) = self.vorgerueckt(t);
        let h = (ohne_eingabe < H_NACH).then(|| H_NACH - ohne_eingabe);
        let zeile = (self.fokus && self.esc < ESC_SCHWELLE && im_denkfeld < HAENGER_NACH)
            .then(|| HAENGER_NACH - im_denkfeld);
        match (h, zeile) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// What to show at `t`. Pure query.
    ///
    /// If both thresholds are reached, only the Haenger line shows: it contains the
    /// stronger help ("Kleiner machen" is more than a hint), and two prompts at once
    /// would be noise for someone who is already stuck.
    pub fn anzeige(&self, t: Duration) -> Anzeige {
        if self.angehalten() {
            return Anzeige::Nichts;
        }
        let (ohne_eingabe, im_denkfeld, _) = self.vorgerueckt(t);
        if im_denkfeld >= HAENGER_NACH || self.esc >= ESC_SCHWELLE {
            Anzeige::HaengerZeile
        } else if ohne_eingabe >= H_NACH {
            Anzeige::HLeuchten
        } else {
            Anzeige::Nichts
        }
    }
}

/// Writes the choice to `sitzungen/` (`docs/FORMAT.md`, "sitzungen/ (Hänger)").
/// The log only records what was chosen, never a verdict about the learner.
/// Without a visible line (`ausloeser == None`) the trigger is logged as "direkt".
pub fn melde_wahl(vault: &Vault, sitzung: &str, schritt: &str, gewaehlt: Gewaehlt) -> Result<()> {
    let device = vault
        .device()?
        .ok_or_else(|| Error::InvalidEvent("device name not set (`lern geraet <name>`)".into()))?;
    let event = json!({
        "art": "haenger",
        "sitzung": sitzung,
        "schritt": schritt,
        "wahl": gewaehlt.wahl.as_str(),
        "ausloeser": gewaehlt.ausloeser.map_or("direkt", Ausloeser::as_str),
    });
    let event = event.as_object().expect("json! object").clone();
    log::append(&vault.path("sitzungen"), &device, event)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(secs: u64) -> Duration {
        Duration::from_secs(secs)
    }

    /// A step with the thinking field focused from second 0.
    fn fokussiert() -> Haenger {
        let mut h = Haenger::new(s(0));
        h.denkfeld_fokus(s(0), true);
        h
    }

    #[test]
    fn next_change_is_the_nearest_threshold() {
        let mut h = Haenger::new(s(0));
        assert_eq!(h.naechste_aenderung(s(10)), Some(s(80)));
        h.denkfeld_fokus(s(0), true);
        h.eingabe(s(200));
        // H at 290 s, the line at 240 s of focused time: the line comes first.
        assert_eq!(h.naechste_aenderung(s(200)), Some(s(40)));
        h.papier(s(200), true);
        assert_eq!(h.naechste_aenderung(s(500)), None, "halted");
        h.papier(s(500), false);
        assert_eq!(h.naechste_aenderung(s(500)), Some(s(40)));
        // Both thresholds crossed: nothing more to wait for.
        assert_eq!(h.naechste_aenderung(s(800)), None);
        assert_eq!(h.anzeige(s(800)), Anzeige::HaengerZeile);
    }

    #[test]
    fn h_glows_after_90s_not_after_89s() {
        let h = Haenger::new(s(0));
        assert_eq!(h.anzeige(s(89)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(90)), Anzeige::HLeuchten);
        assert_eq!(h.anzeige(s(120)), Anzeige::HLeuchten);
    }

    #[test]
    fn step_start_is_relative_to_start() {
        let h = Haenger::new(s(1000));
        assert_eq!(h.anzeige(s(1089)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(1090)), Anzeige::HLeuchten);
    }

    #[test]
    fn input_resets_the_h_clock_and_hides_the_glow() {
        let mut h = Haenger::new(s(0));
        assert_eq!(h.anzeige(s(100)), Anzeige::HLeuchten);
        h.eingabe(s(100));
        assert_eq!(h.anzeige(s(100)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(189)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(190)), Anzeige::HLeuchten);
    }

    #[test]
    fn input_just_before_the_threshold_postpones_it() {
        let mut h = Haenger::new(s(0));
        h.eingabe(s(89));
        assert_eq!(h.anzeige(s(90)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(178)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(179)), Anzeige::HLeuchten);
    }

    #[test]
    fn opening_the_hint_restarts_the_h_clock() {
        let mut h = Haenger::new(s(0));
        h.hinweis_geoeffnet(s(95));
        assert_eq!(h.anzeige(s(95)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(184)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(185)), Anzeige::HLeuchten);
    }

    #[test]
    fn paper_stops_both_clocks_across_several_breaks() {
        let mut h = Haenger::new(s(0));
        // 60 s active, 1000 s paper, 20 s active, 3000 s paper, 9 s active = 89 s.
        h.papier(s(60), true);
        assert_eq!(h.anzeige(s(500)), Anzeige::Nichts);
        h.papier(s(1060), false);
        h.papier(s(1080), true);
        h.papier(s(4080), false);
        assert_eq!(h.anzeige(s(4089)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(4090)), Anzeige::HLeuchten);
    }

    #[test]
    fn paper_stops_the_four_minute_clock_across_several_breaks() {
        let mut h = fokussiert();
        // 100 s + 40 s active around two long paper breaks = 140 s.
        h.papier(s(100), true);
        h.papier(s(10_000), false);
        h.papier(s(10_040), true);
        h.papier(s(50_000), false);
        h.eingabe(s(50_000));
        // 100 s more are missing: 99 s are not enough, 100 s are.
        assert_ne!(h.anzeige(s(50_099)), Anzeige::HaengerZeile);
        assert_eq!(h.anzeige(s(50_100)), Anzeige::HaengerZeile);
    }

    #[test]
    fn nothing_shows_while_paper_is_on() {
        let mut h = fokussiert();
        h.esc(s(1));
        h.esc(s(2));
        assert_eq!(h.anzeige(s(3)), Anzeige::HaengerZeile);
        h.papier(s(3), true);
        assert_eq!(h.anzeige(s(3)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(100_000)), Anzeige::Nichts);
        // Back from paper, the line is still there.
        h.papier(s(100_000), false);
        assert_eq!(h.anzeige(s(100_000)), Anzeige::HaengerZeile);
    }

    #[test]
    fn four_minutes_only_with_focus() {
        // Never focused: the line never comes.
        let h = Haenger::new(s(0));
        assert_ne!(h.anzeige(s(10_000)), Anzeige::HaengerZeile);

        // 100 s focused, then a long time unfocused: still not enough.
        let mut h = Haenger::new(s(0));
        h.denkfeld_fokus(s(100), true);
        h.denkfeld_fokus(s(200), false);
        assert_ne!(h.anzeige(s(5000)), Anzeige::HaengerZeile);
        // 140 s more with focus complete the 240 s.
        h.denkfeld_fokus(s(5000), true);
        h.eingabe(s(5000));
        assert_ne!(h.anzeige(s(5139)), Anzeige::HaengerZeile);
        assert_eq!(h.anzeige(s(5140)), Anzeige::HaengerZeile);
    }

    #[test]
    fn line_after_240s_not_after_239s() {
        let mut h = fokussiert();
        for t in (30..240).step_by(30) {
            h.eingabe(s(t)); // keeps H quiet
        }
        h.eingabe(s(239));
        assert_eq!(h.anzeige(s(239)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(240)), Anzeige::HaengerZeile);
    }

    #[test]
    fn line_stays_when_focus_is_lost_afterwards() {
        let mut h = fokussiert();
        h.denkfeld_fokus(s(240), false);
        assert_eq!(h.anzeige(s(300)), Anzeige::HaengerZeile);
    }

    #[test]
    fn second_esc_shows_the_line_at_once() {
        let mut h = Haenger::new(s(0));
        h.esc(s(5));
        assert_eq!(h.anzeige(s(5)), Anzeige::Nichts);
        h.esc(s(6));
        assert_eq!(h.anzeige(s(6)), Anzeige::HaengerZeile);
    }

    #[test]
    fn esc_while_paper_is_ignored() {
        let mut h = Haenger::new(s(0));
        h.papier(s(1), true);
        h.esc(s(2));
        h.esc(s(3));
        h.papier(s(4), false);
        assert_eq!(h.anzeige(s(4)), Anzeige::Nichts);
    }

    #[test]
    fn never_h_and_line_together() {
        // Both thresholds reached at once: only the line.
        let h = fokussiert();
        assert_eq!(h.anzeige(s(240)), Anzeige::HaengerZeile);

        // Esc after a long idle time: H would glow, the line wins.
        let mut h = Haenger::new(s(0));
        assert_eq!(h.anzeige(s(100)), Anzeige::HLeuchten);
        h.esc(s(100));
        h.esc(s(101));
        assert_eq!(h.anzeige(s(101)), Anzeige::HaengerZeile);

        // While the line's condition holds, H never shows, whatever the idle time.
        for t in 101..2000 {
            assert_ne!(h.anzeige(s(t)), Anzeige::HLeuchten, "t={t}");
        }
    }

    #[test]
    fn choosing_resets_line_clock_and_esc_counter() {
        let mut h = fokussiert();
        h.esc(s(10));
        h.esc(s(11));
        let g = h.waehle(s(12), Wahl::Parken);
        assert_eq!(g.wahl, Wahl::Parken);
        assert_eq!(g.ausloeser, Some(Ausloeser::Esc));
        assert_eq!(h.anzeige(s(12)), Anzeige::Nichts);
        // One Esc is not enough again, two are.
        h.esc(s(13));
        assert_eq!(h.anzeige(s(13)), Anzeige::Nichts);
        h.esc(s(14));
        assert_eq!(h.anzeige(s(14)), Anzeige::HaengerZeile);
    }

    #[test]
    fn choosing_after_time_trigger_reports_time_and_restarts_the_clock() {
        let mut h = fokussiert();
        let g = h.waehle(s(250), Wahl::KleinerMachen);
        assert_eq!(g.ausloeser, Some(Ausloeser::Zeit));
        // Four more focused minutes are needed.
        h.eingabe(s(400));
        assert_ne!(h.anzeige(s(489)), Anzeige::HaengerZeile);
        assert_eq!(h.anzeige(s(490)), Anzeige::HaengerZeile);
    }

    #[test]
    fn esc_trigger_wins_if_it_came_first() {
        let mut h = fokussiert();
        h.esc(s(10));
        h.esc(s(20));
        // The time threshold passes later, the trigger stays Esc.
        let g = h.waehle(s(300), Wahl::Pause);
        assert_eq!(g.ausloeser, Some(Ausloeser::Esc));
    }

    #[test]
    fn choosing_without_a_visible_line_has_no_trigger() {
        let mut h = Haenger::new(s(0));
        assert_eq!(h.waehle(s(1), Wahl::Pause).ausloeser, None);
    }

    #[test]
    fn dismissing_resets_and_line_returns_no_earlier_than_4_more_minutes() {
        let mut h = fokussiert();
        h.esc(s(10));
        h.esc(s(11));
        h.schliessen(s(12));
        assert_eq!(h.anzeige(s(12)), Anzeige::Nichts);
        // Keep H quiet to isolate the line.
        for t in [60, 120, 180, 240] {
            h.eingabe(s(t));
        }
        assert_eq!(h.anzeige(s(251)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(252)), Anzeige::HaengerZeile);
    }

    #[test]
    fn dismissing_does_not_make_h_glow_at_once() {
        let mut h = Haenger::new(s(0));
        h.esc(s(100));
        h.esc(s(101));
        h.schliessen(s(102));
        assert_eq!(h.anzeige(s(102)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(191)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(192)), Anzeige::HLeuchten);
    }

    #[test]
    fn backwards_timestamps_do_not_panic_or_run_clocks_back() {
        let mut h = fokussiert();
        h.eingabe(s(100));
        h.eingabe(s(50)); // clamped to 100
        h.esc(s(10));
        h.denkfeld_fokus(s(0), true);
        h.papier(s(5), false);
        // Queries in the past behave like "now" (= latest seen time).
        assert_eq!(h.anzeige(s(0)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(189)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(190)), Anzeige::HLeuchten);
        let g = h.waehle(s(1), Wahl::Pause);
        assert_eq!(g.ausloeser, None);
    }

    #[test]
    fn huge_timestamps_do_not_overflow() {
        let mut h = Haenger::new(Duration::MAX - s(1));
        h.denkfeld_fokus(Duration::MAX, true);
        h.eingabe(Duration::MAX);
        assert_eq!(h.anzeige(Duration::MAX), Anzeige::Nichts);
        h.esc(Duration::ZERO);

        let mut h = fokussiert();
        h.eingabe(Duration::MAX);
        h.eingabe(Duration::MAX);
        assert_eq!(h.anzeige(Duration::MAX), Anzeige::HaengerZeile);
    }

    #[test]
    fn choice_and_trigger_names_match_the_format() {
        assert_eq!(Wahl::KleinerMachen.as_str(), "kleiner_machen");
        assert_eq!(Wahl::Parken.as_str(), "parken");
        assert_eq!(Wahl::Pause.as_str(), "pause");
        assert_eq!(Ausloeser::Zeit.as_str(), "zeit");
        assert_eq!(Ausloeser::Esc.as_str(), "esc");
    }

    #[test]
    fn melde_wahl_appends_to_sitzungen() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let g = Gewaehlt {
            wahl: Wahl::Parken,
            ausloeser: Some(Ausloeser::Esc),
        };
        melde_wahl(&vault, "s1", "schritt-3", g).unwrap();
        let read = log::read_all(&vault.path("sitzungen")).unwrap();
        assert_eq!(read.events.len(), 1);
        let e = &read.events[0];
        assert_eq!(e["art"], "haenger");
        assert_eq!(e["sitzung"], "s1");
        assert_eq!(e["schritt"], "schritt-3");
        assert_eq!(e["wahl"], "parken");
        assert_eq!(e["ausloeser"], "esc");
        assert_eq!(e["geraet"], "pc");
        assert!(e["t"].is_string());
    }

    #[test]
    fn melde_wahl_needs_a_device_name() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let g = Gewaehlt {
            wahl: Wahl::Pause,
            ausloeser: Some(Ausloeser::Zeit),
        };
        assert!(melde_wahl(&vault, "s1", "x", g).is_err());
    }

    #[test]
    fn melde_wahl_logs_direkt_without_a_visible_line() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let g = Gewaehlt {
            wahl: Wahl::Pause,
            ausloeser: None,
        };
        melde_wahl(&vault, "s1", "x", g).unwrap();
        let read = log::read_all(&vault.path("sitzungen")).unwrap();
        assert_eq!(read.events[0]["ausloeser"], "direkt");
    }

    #[test]
    fn break_stops_both_clocks_and_the_line_does_not_return_at_once() {
        let mut h = fokussiert();
        h.esc(s(10));
        h.esc(s(11));
        let g = h.waehle(s(12), Wahl::Pause);
        assert_eq!(g.wahl, Wahl::Pause);
        // Choosing alone halts nothing; the app starts the break.
        h.halt(s(12), Halt::Pause, true);
        assert_eq!(h.anzeige(s(10_000)), Anzeige::Nichts);
        h.esc(s(10_001));
        h.esc(s(10_002)); // ignored
        h.halt(s(10_100), Halt::Pause, false);
        assert_eq!(h.anzeige(s(10_100)), Anzeige::Nichts);
        // 89 s of H clock, 239 s of line clock after the break.
        assert_eq!(h.anzeige(s(10_189)), Anzeige::Nichts);
        h.eingabe(s(10_189));
        h.eingabe(s(10_278));
        h.eingabe(s(10_339));
        assert_eq!(h.anzeige(s(10_339)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(10_340)), Anzeige::HaengerZeile);
    }

    #[test]
    fn background_stops_both_clocks() {
        let mut h = fokussiert();
        h.halt(s(80), Halt::Hintergrund, true);
        h.halt(s(80_000), Halt::Hintergrund, false);
        assert_eq!(h.anzeige(s(80_009)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(80_010)), Anzeige::HLeuchten);
        // 80 s were active before the halt, so 160 s are missing for the line.
        h.eingabe(s(80_010));
        h.eingabe(s(80_100));
        assert_ne!(h.anzeige(s(80_159)), Anzeige::HaengerZeile);
        assert_eq!(h.anzeige(s(80_160)), Anzeige::HaengerZeile);
    }

    #[test]
    fn overlapping_halt_reasons_keep_the_clocks_stopped() {
        let mut h = fokussiert();
        h.papier(s(10), true);
        h.halt(s(20), Halt::Hintergrund, true);
        h.halt(s(30), Halt::Hintergrund, false); // paper still on
        assert_eq!(h.anzeige(s(50_000)), Anzeige::Nichts);
        h.esc(s(50_000));
        h.esc(s(50_001)); // ignored
        h.papier(s(60_000), false); // now everything runs again
        assert_eq!(h.anzeige(s(60_000)), Anzeige::Nichts);
        // Only the first 10 s were active so far.
        assert_eq!(h.anzeige(s(60_079)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(60_080)), Anzeige::HLeuchten);
    }

    #[test]
    fn trigger_is_esc_then_time_for_a_later_line() {
        let mut h = fokussiert();
        h.esc(s(10));
        h.esc(s(11));
        assert_eq!(
            h.waehle(s(12), Wahl::Parken).ausloeser,
            Some(Ausloeser::Esc)
        );
        let g = h.waehle(s(12 + 240), Wahl::Parken);
        assert_eq!(g.ausloeser, Some(Ausloeser::Zeit));
    }

    #[test]
    fn trigger_is_time_if_the_time_threshold_came_before_two_esc() {
        let mut h = fokussiert();
        h.esc(s(100));
        h.esc(s(250)); // time threshold already passed at the 2nd Esc
        let g = h.waehle(s(251), Wahl::KleinerMachen);
        assert_eq!(g.ausloeser, Some(Ausloeser::Zeit));
    }

    #[test]
    fn choosing_after_idle_hides_h_and_restarts_its_clock() {
        let mut h = Haenger::new(s(0));
        assert_eq!(h.anzeige(s(100)), Anzeige::HLeuchten);
        h.waehle(s(100), Wahl::Parken);
        assert_eq!(h.anzeige(s(100)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(189)), Anzeige::Nichts);
        assert_eq!(h.anzeige(s(190)), Anzeige::HLeuchten);
    }
}
