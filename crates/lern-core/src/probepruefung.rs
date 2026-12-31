//! Mock-exam mode (core part): time limit, partial points and the comparison of
//! expected against achieved points. The user interface comes later.
//!
//! Flow (`docs/PLAN.md` §4): start with a time limit, calculate on paper, hand in,
//! *then* estimate the score (a forecast must come before the correction),
//! then correct every sub-task with partial points and an optional error type.
//! The app suggests the exam flagged `unberuehrt` (see `altpruefung`) for this,
//! but nothing here enforces it: the user decides.
//!
//! Everything is stored as `probe_*` events in `sitzungen/`. The clock and the
//! evaluation are pure functions of those events, nothing derived is stored.
//! The functions expect the events in log order, as `log::read_all` returns them.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use chrono::{DateTime, Duration, FixedOffset, Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::altpruefung::{Pruefung, Teilaufgabe};
use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::{Id, Vault};

const ART_START: &str = "probe_start";
const ART_PAUSE: &str = "probe_pause";
const ART_WEITER: &str = "probe_weiter";
const ART_ABGABE: &str = "probe_abgabe";
const ART_ERWARTUNG: &str = "probe_erwartung";
const ART_KORREKTUR: &str = "probe_korrektur";

/// Error types from `docs/PLAN.md` §4; each becomes a trap on a formula card later.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Fehlertyp {
    Modell,
    Gueltigkeit,
    Konzept,
    FaktorVorzeichen,
    Einheit,
    Mathe,
    Lesen,
    Zeit,
}

// ---------------------------------------------------------------------------
// Reading events
// ---------------------------------------------------------------------------

fn str_field<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

fn zeit(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(str_field(e, "t")?).ok()
}

fn probe_of(e: &Event) -> Option<Id> {
    str_field(e, "probe")?.parse().ok()
}

/// `Ok(None)` for an absent `nr`; `Err` if it is present but not text or number.
fn nr_of(e: &Event) -> std::result::Result<Option<String>, ()> {
    match e.get("nr") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.trim().to_string())),
        Some(Value::Number(n)) => Ok(Some(n.to_string())),
        Some(_) => Err(()),
    }
}

/// Where a mock exam stands. Public and serialized so every front end (app, MCP) reports
/// the same phase instead of deriving its own from the clock flags.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Laeuft,
    Pausiert,
    Abgegeben,
}

/// The clock state of one mock exam, folded from its events.
struct Verlauf {
    pruefung: Id,
    t_start: DateTime<FixedOffset>,
    /// `None` when started with "Zeit: AUS" (`ohne_limit: true`).
    limit: Option<Duration>,
    phase: Phase,
    /// Calculating time up to `seit` (without pauses).
    gerechnet: Duration,
    /// Pause time up to `seit`.
    pausiert: Duration,
    /// When the phase last changed.
    seit: DateTime<FixedOffset>,
    /// Latest time of any event of this probe. New events are never dated before
    /// it, because `log::read_all` sorts by time and the replayed order must match
    /// the order in which the writers checked the phase.
    zuletzt: DateTime<FixedOffset>,
    /// Any `probe_korrektur` seen, valid or not: from then on an estimate is no forecast.
    korrigiert: bool,
}

impl Verlauf {
    /// Negative spans (clock skew between devices) count as zero.
    fn bis(&self, t: DateTime<FixedOffset>) -> Duration {
        (t - self.seit).max(Duration::zero())
    }
}

/// Folds all events of one probe in log order.
fn verlauf(events: &[Event], probe: Id) -> Option<Verlauf> {
    let mut v: Option<Verlauf> = None;
    for e in events.iter().filter(|e| probe_of(e) == Some(probe)) {
        schritt(&mut v, e);
    }
    v
}

/// Applies one event of the probe; `auswerten` uses it too, so that it judges
/// every estimate by the state the log was in at that point.
fn schritt(v: &mut Option<Verlauf>, e: &Event) {
    let Some(art) = str_field(e, "art") else {
        return;
    };
    let t = zeit(e);
    if let (Some(v), Some(t)) = (v.as_mut(), t) {
        v.zuletzt = v.zuletzt.max(t);
    }
    if art == ART_KORREKTUR {
        if let Some(v) = v.as_mut() {
            v.korrigiert = true;
        }
        return;
    }
    let Some(t) = t else { return };
    match (art, v.as_mut()) {
        // Only the first valid start counts; a second one cannot reset the clock.
        (ART_START, None) => {
            let pruefung = str_field(e, "pruefung").and_then(|s| s.parse().ok());
            let ohne_limit = e
                .get("ohne_limit")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let limit = if ohne_limit {
                Some(None)
            } else {
                e.get("limit_min")
                    .and_then(Value::as_u64)
                    .filter(|m| *m > 0)
                    .and_then(|m| i64::try_from(m).ok())
                    .map(|m| Some(Duration::minutes(m)))
            };
            if let (Some(pruefung), Some(limit)) = (pruefung, limit) {
                *v = Some(Verlauf {
                    pruefung,
                    t_start: t,
                    limit,
                    phase: Phase::Laeuft,
                    gerechnet: Duration::zero(),
                    pausiert: Duration::zero(),
                    seit: t,
                    zuletzt: t,
                    korrigiert: false,
                });
            }
        }
        (ART_PAUSE, Some(v)) if v.phase == Phase::Laeuft => {
            v.gerechnet += v.bis(t);
            v.seit = t;
            v.phase = Phase::Pausiert;
        }
        (ART_WEITER, Some(v)) if v.phase == Phase::Pausiert => {
            v.pausiert += v.bis(t);
            v.seit = t;
            v.phase = Phase::Laeuft;
        }
        (ART_ABGABE, Some(v)) if v.phase != Phase::Abgegeben => {
            // Handing in while paused: the pause ends here, nothing more is calculated.
            if v.phase == Phase::Laeuft {
                v.gerechnet += v.bis(t);
            } else {
                v.pausiert += v.bis(t);
            }
            v.seit = t;
            v.phase = Phase::Abgegeben;
        }
        _ => {}
    }
}

/// All mock exams in the events as (probe, pruefung, start time), oldest first.
pub fn probe_ids(events: &[Event]) -> Vec<(Id, Id, DateTime<FixedOffset>)> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for e in events {
        if str_field(e, "art") != Some(ART_START) {
            continue;
        }
        let Some(probe) = probe_of(e).filter(|p| !seen.contains(p)) else {
            continue;
        };
        if let Some(v) = verlauf(events, probe) {
            seen.insert(probe);
            out.push((probe, v.pruefung, v.t_start));
        }
    }
    out.sort_by_key(|(probe, _, t)| (*t, *probe));
    out
}

/// Returns the ID of an active (started and not yet handed in) written mock exam, if any.
/// Used by the Tutor runtime to enforce hard muting during written exams.
pub fn aktive_schriftliche_pruefung_in(events: &[Event]) -> Option<Id> {
    // Check newest first so a currently running exam is found immediately.
    for (probe, _, _) in probe_ids(events).into_iter().rev() {
        if let Some(v) = verlauf(events, probe) {
            if v.phase != Phase::Abgegeben {
                return Some(probe);
            }
        }
    }
    None
}

/// Vault helper for [`aktive_schriftliche_pruefung_in`].
pub fn aktive_schriftliche_pruefung(vault: &Vault) -> Result<Option<Id>> {
    Ok(aktive_schriftliche_pruefung_in(&lade(vault)?.events))
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Uhr {
    /// Calculating time without pauses.
    pub gerechnet: Duration,
    /// Time spent paused (the real exam has no pauses, so it is reported separately).
    pub pausiert: Duration,
    /// `Duration::zero()` when `ohne_limit` is true.
    pub limit: Duration,
    /// True when the mock exam was started with "Zeit: AUS" (no time limit).
    pub ohne_limit: bool,
    /// Zero once the limit is passed (or when `ohne_limit` is true), never negative.
    pub rest: Duration,
    /// Going over is allowed (the user decides) but shown. Always zero when `ohne_limit` is true.
    pub ueberzogen: Duration,
    pub laeuft: bool,
    pub abgegeben: bool,
}

/// `None` if the mock exam has no valid start. After the hand-in the clock stands still.
pub fn uhr(events: &[Event], probe: Id, jetzt: DateTime<FixedOffset>) -> Option<Uhr> {
    let v = verlauf(events, probe)?;
    let (mut gerechnet, mut pausiert) = (v.gerechnet, v.pausiert);
    match v.phase {
        Phase::Laeuft => gerechnet += v.bis(jetzt),
        Phase::Pausiert => pausiert += v.bis(jetzt),
        Phase::Abgegeben => {}
    }
    let (limit, ohne_limit, rest, ueberzogen) = match v.limit {
        Some(lim) => (
            lim,
            false,
            (lim - gerechnet).max(Duration::zero()),
            (gerechnet - lim).max(Duration::zero()),
        ),
        None => (Duration::zero(), true, Duration::zero(), Duration::zero()),
    };
    Some(Uhr {
        gerechnet,
        pausiert,
        limit,
        ohne_limit,
        rest,
        ueberzogen,
        laeuft: v.phase == Phase::Laeuft,
        abgegeben: v.phase == Phase::Abgegeben,
    })
}

/// One mock exam as a list shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Stand {
    pub phase: Phase,
    /// Handed in and every part corrected; only then is the evaluation final.
    pub vollstaendig: bool,
}

/// `None` if the mock exam has no valid start. `pruefung` is `None` when its file is gone
/// or broken; the evaluation then cannot be final. The rule lives here, not in a front end,
/// so the app and the MCP server can never disagree about when a result counts.
pub fn stand(events: &[Event], probe: Id, pruefung: Option<&Pruefung>) -> Option<Stand> {
    let v = verlauf(events, probe)?;
    let vollstaendig = v.phase == Phase::Abgegeben
        && pruefung.is_some_and(|p| auswerten(events, probe, p).is_ok_and(|a| a.vollstaendig));
    Some(Stand {
        phase: v.phase,
        vollstaendig,
    })
}

/// The parts of the exam a mock exam is about, task texts included, for the mock exam
/// view. A list hides the parts of an exam kept back (`unberuehrt`, see
/// `altpruefung::PruefungKurz`); this is the one way to see them, and only through a
/// started mock exam of exactly that exam. The solutions are left out until it is handed
/// in, so they cannot show while the clock runs. `None` if `probe` has no valid start or
/// belongs to another exam.
pub fn aufgaben(events: &[Event], probe: Id, pruefung: &Pruefung) -> Option<Vec<Teilaufgabe>> {
    let v = verlauf(events, probe)?;
    if v.pruefung != pruefung.id {
        return None;
    }
    let mut teile = pruefung.teilaufgaben.clone();
    if v.phase != Phase::Abgegeben {
        for a in teile.iter_mut().flat_map(|t| t.altaufgaben.iter_mut()) {
            a.loesung = None;
        }
    }
    Some(teile)
}

fn minutes(d: Duration) -> f64 {
    d.num_milliseconds() as f64 / 60_000.0
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TeilErgebnis {
    pub nr: String,
    pub max: f64,
    /// `None` while not corrected.
    pub erreicht: Option<f64>,
    /// Estimate for this part, if one was given.
    pub erwartet: Option<f64>,
    pub familie: Option<String>,
    pub fehler: Option<Fehlertyp>,
    pub notiz: Option<String>,
    /// The counting correction took a proposal of the tutor.
    pub vom_tutor: bool,
    /// What the tutor proposed; the learner may have given something else.
    pub tutor_punkte: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FamilieErgebnis {
    pub familie: String,
    pub max: f64,
    /// Points of the corrected parts; uncorrected ones count as 0 until `offen` is empty.
    pub erreicht: f64,
}

/// An event (or a field of it) that was not used, with the reason. Reported
/// instead of silently clamped, so a typo in the correction stays visible.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ignoriert {
    pub art: String,
    pub nr: Option<String>,
    pub grund: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Auswertung {
    pub probe: Id,
    pub pruefung: Id,
    pub max: f64,
    /// The overall estimate if given, else the sum of the part estimates, but only
    /// if they cover every part (a partial sum would look like a bad forecast).
    pub erwartet: Option<f64>,
    pub erreicht: f64,
    /// Achieved minus expected. `None` without estimate or while `offen` is not empty,
    /// because a half-finished correction would look like a failure.
    pub differenz: Option<f64>,
    /// Calculating time up to the hand-in, without pauses.
    pub minuten: f64,
    pub pause_min: f64,
    pub ueberzogen_min: f64,
    /// `None` at 0 points and while `offen` is not empty.
    pub minuten_pro_punkt: Option<f64>,
    /// Pace of the real exam (`dauer_min / max`), as comparison.
    pub soll_minuten_pro_punkt: Option<f64>,
    pub teilaufgaben: Vec<TeilErgebnis>,
    /// Numbers of the parts that are not corrected yet.
    pub offen: Vec<String>,
    pub vollstaendig: bool,
    pub pro_familie: Vec<FamilieErgebnis>,
    pub fehler: BTreeMap<Fehlertyp, usize>,
    pub ignoriert: Vec<Ignoriert>,
    /// Grade by the subject's `notenschluessel`, once every part is corrected.
    pub note: Option<crate::altpruefung::Note>,
}

/// Why `punkte` cannot be a score out of `max`.
fn punkte_fehler(punkte: f64, max: f64) -> Option<String> {
    if !punkte.is_finite() || punkte < 0.0 {
        Some(format!("points {punkte} must not be negative"))
    } else if punkte > max {
        Some(format!("points {punkte} exceed the maximum of {max}"))
    } else {
        None
    }
}

fn fehlertyp_of(e: &Event) -> std::result::Result<Option<Fehlertyp>, String> {
    match e.get("fehler") {
        None | Some(Value::Null) => Ok(None),
        Some(v) => serde_json::from_value(v.clone())
            .map(Some)
            .map_err(|_| format!("unknown error type {v}")),
    }
}

fn check_probe(v: &Verlauf, pruefung: &Pruefung) -> Result<()> {
    if v.pruefung != pruefung.id {
        return Err(Error::InvalidEvent(format!(
            "probe belongs to pruefung {}, not {}",
            v.pruefung, pruefung.id
        )));
    }
    Ok(())
}

/// Evaluates a handed-in mock exam. The last valid correction per part wins
/// (logs are append-only, correcting means appending again). Invalid events
/// are skipped and listed in `ignoriert`; the earlier valid ones stay.
pub fn auswerten(events: &[Event], probe: Id, pruefung: &Pruefung) -> Result<Auswertung> {
    let v = verlauf(events, probe)
        .ok_or_else(|| Error::InvalidEvent(format!("unknown probe {probe}")))?;
    check_probe(&v, pruefung)?;
    if v.phase != Phase::Abgegeben {
        return Err(Error::InvalidEvent(format!(
            "probe {probe} is not handed in yet"
        )));
    }

    let max = pruefung.max_punkte();
    let teil = |nr: &str| pruefung.teilaufgaben.iter().find(|t| t.nr == nr);

    struct Korrektur {
        punkte: f64,
        fehler: Option<Fehlertyp>,
        notiz: Option<String>,
        vom_tutor: bool,
        tutor_punkte: Option<f64>,
    }
    let mut korrekturen: BTreeMap<String, Korrektur> = BTreeMap::new();
    let mut gesamt: Option<f64> = None;
    let mut teil_erwartet: BTreeMap<String, f64> = BTreeMap::new();
    let mut ignoriert = Vec::new();

    let mut stand: Option<Verlauf> = None;
    for e in events.iter().filter(|e| probe_of(e) == Some(probe)) {
        schritt(&mut stand, e);
        let art = match str_field(e, "art") {
            Some(a @ (ART_ERWARTUNG | ART_KORREKTUR)) => a,
            _ => continue,
        };
        let skip = |nr: Option<String>, grund: String| Ignoriert {
            art: art.to_string(),
            nr,
            grund,
        };
        // An estimate only counts as a forecast between hand-in and first correction.
        if art == ART_ERWARTUNG {
            let grund = match stand.as_ref() {
                Some(s) if s.korrigiert => Some("estimate after the first correction"),
                Some(s) if s.phase == Phase::Abgegeben => None,
                // Also before any valid start.
                _ => Some("estimate before the hand-in"),
            };
            if let Some(grund) = grund {
                ignoriert.push(skip(nr_of(e).ok().flatten(), grund.into()));
                continue;
            }
        }
        let nr = match nr_of(e) {
            Ok(nr) => nr,
            Err(()) => {
                ignoriert.push(skip(None, "`nr` must be text".into()));
                continue;
            }
        };
        let Some(punkte) = e.get("punkte").and_then(Value::as_f64) else {
            ignoriert.push(skip(nr, "`punkte` is missing or not a number".into()));
            continue;
        };
        // The part a score refers to; an estimate without `nr` is about the whole exam.
        let limit = match nr.as_deref() {
            None => max,
            Some(n) => match teil(n) {
                Some(t) => t.punkte,
                None => {
                    ignoriert.push(skip(nr, "unknown teilaufgabe".into()));
                    continue;
                }
            },
        };
        if let Some(grund) = punkte_fehler(punkte, limit) {
            ignoriert.push(skip(nr, grund));
            continue;
        }

        if art == ART_ERWARTUNG {
            match nr {
                None => gesamt = Some(punkte),
                Some(nr) => {
                    teil_erwartet.insert(nr, punkte);
                }
            }
            continue;
        }
        let Some(nr) = nr else {
            ignoriert.push(skip(None, "a correction needs a `nr`".into()));
            continue;
        };
        // An unknown error type must not cost the points: keep them, report the rest.
        let fehler = fehlertyp_of(e).unwrap_or_else(|grund| {
            ignoriert.push(skip(Some(nr.clone()), grund));
            None
        });
        let notiz = str_field(e, "notiz")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        korrekturen.insert(
            nr,
            Korrektur {
                punkte,
                fehler,
                notiz,
                vom_tutor: str_field(e, "tutor").is_some(),
                tutor_punkte: e.get("tutor_punkte").and_then(Value::as_f64),
            },
        );
    }

    let mut teilaufgaben = Vec::new();
    let mut offen = Vec::new();
    let mut fehler: BTreeMap<Fehlertyp, usize> = BTreeMap::new();
    let mut familien: BTreeMap<&str, (f64, f64)> = BTreeMap::new();
    let mut erreicht = 0.0;
    for t in &pruefung.teilaufgaben {
        let k = korrekturen.get(&t.nr);
        match k {
            Some(k) => {
                erreicht += k.punkte;
                if let Some(f) = k.fehler {
                    *fehler.entry(f).or_default() += 1;
                }
            }
            None => offen.push(t.nr.clone()),
        }
        if let Some(name) = t.familie.as_deref() {
            let acc = familien.entry(name).or_default();
            acc.0 += t.punkte;
            acc.1 += k.map_or(0.0, |k| k.punkte);
        }
        teilaufgaben.push(TeilErgebnis {
            nr: t.nr.clone(),
            max: t.punkte,
            erreicht: k.map(|k| k.punkte),
            erwartet: teil_erwartet.get(&t.nr).copied(),
            familie: t.familie.clone(),
            fehler: k.and_then(|k| k.fehler),
            notiz: k.and_then(|k| k.notiz.clone()),
            vom_tutor: k.is_some_and(|k| k.vom_tutor),
            tutor_punkte: k.and_then(|k| k.tutor_punkte),
        });
    }

    let erwartet = gesamt.or_else(|| {
        let covers_all = !pruefung.teilaufgaben.is_empty()
            && pruefung
                .teilaufgaben
                .iter()
                .all(|t| teil_erwartet.contains_key(&t.nr));
        covers_all.then(|| teil_erwartet.values().sum())
    });
    let vollstaendig = offen.is_empty();
    let minuten = minutes(v.gerechnet);

    Ok(Auswertung {
        probe,
        pruefung: pruefung.id,
        max,
        erwartet,
        erreicht,
        differenz: erwartet.filter(|_| vollstaendig).map(|e| erreicht - e),
        minuten,
        pause_min: minutes(v.pausiert),
        ueberzogen_min: v.limit.map_or(0.0, |lim| {
            minutes((v.gerechnet - lim).max(Duration::zero()))
        }),
        minuten_pro_punkt: (vollstaendig && erreicht > 0.0).then_some(minuten / erreicht),
        note: pruefung
            .notenschluessel
            .as_deref()
            .filter(|_| vollstaendig)
            .and_then(|k| crate::altpruefung::note(erreicht, max, k)),
        soll_minuten_pro_punkt: pruefung
            .dauer_min
            .filter(|_| max > 0.0)
            .map(|d| f64::from(d) / max),
        teilaufgaben,
        offen,
        vollstaendig,
        pro_familie: familien
            .into_iter()
            .map(|(familie, (max, erreicht))| FamilieErgebnis {
                familie: familie.to_string(),
                max,
                erreicht,
            })
            .collect(),
        fehler,
        ignoriert,
    })
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

fn lade(vault: &Vault) -> Result<Arc<log::LogRead>> {
    log::read_shared(&vault.path("sitzungen"))
}

pub(crate) fn anhaengen(
    vault: &Vault,
    t: DateTime<FixedOffset>,
    art: &str,
    felder: Value,
) -> Result<()> {
    let device = vault.device()?.ok_or_else(|| {
        Error::InvalidEvent("no device name set (needed for the log file name)".into())
    })?;
    let Value::Object(mut event) = felder else {
        return Err(Error::InvalidEvent("event fields must be an object".into()));
    };
    event.insert("art".into(), art.into());
    event.insert(
        "t".into(),
        t.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path("sitzungen"), &device, event)?;
    Ok(())
}

fn bekannte_probe(events: &[Event], probe: Id) -> Result<Verlauf> {
    verlauf(events, probe).ok_or_else(|| Error::InvalidEvent(format!("unknown probe {probe}")))
}

fn wrong_phase(probe: Id, noetig: &str) -> Error {
    Error::InvalidEvent(format!("probe {probe} must be {noetig} for this"))
}

// The writers date a new event at least at the latest event of the probe
// (`Verlauf::zuletzt`): the log is sorted by time, so an earlier time would
// move the event before ones the phase check already relied on.

fn default_true() -> bool {
    true
}

/// Extended options for starting a written mock exam (v0.9, WF3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbeStartOptionen {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit_min: Option<u32>,
    /// `false` = "Zeit: AUS" (no time limit). Defaults to `true`.
    #[serde(default = "default_true")]
    pub zeit_aktiv: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schreib_modus: Option<String>,
    #[serde(default)]
    pub zwischen_korrektur: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brett_id: Option<String>,
}

impl Default for ProbeStartOptionen {
    fn default() -> Self {
        Self {
            limit_min: None,
            zeit_aktiv: true,
            schreib_modus: None,
            zwischen_korrektur: false,
            brett_id: None,
        }
    }
}

/// Starts a mock exam. `limit_min` defaults to the exam's `dauer_min`; without
/// either there is no limit to work against, so that is refused.
pub fn starte(vault: &Vault, pruefung: &Pruefung, limit_min: Option<u32>) -> Result<Id> {
    starte_at(vault, pruefung, limit_min, jetzt())
}

/// Starts a mock exam with extended WF3 options (including `zeit_aktiv: false` for "Zeit: AUS").
pub fn starte_mit_optionen(
    vault: &Vault,
    pruefung: &Pruefung,
    optionen: &ProbeStartOptionen,
) -> Result<Id> {
    starte_mit_optionen_at(vault, pruefung, optionen, jetzt())
}

fn starte_at(
    vault: &Vault,
    pruefung: &Pruefung,
    limit_min: Option<u32>,
    t: DateTime<FixedOffset>,
) -> Result<Id> {
    starte_mit_optionen_at(
        vault,
        pruefung,
        &ProbeStartOptionen {
            limit_min,
            zeit_aktiv: true,
            ..Default::default()
        },
        t,
    )
}

fn starte_mit_optionen_at(
    vault: &Vault,
    pruefung: &Pruefung,
    optionen: &ProbeStartOptionen,
    t: DateTime<FixedOffset>,
) -> Result<Id> {
    if pruefung.teilaufgaben.is_empty() {
        return Err(Error::InvalidEvent(
            "pruefung has no teilaufgaben to correct afterwards".into(),
        ));
    }
    let mut felder = json!({
        "probe": "",
        "pruefung": pruefung.id.to_string(),
    });
    if optionen.zeit_aktiv {
        if optionen.limit_min == Some(0) {
            return Err(Error::InvalidEvent(
                "limit_min must be at least 1 minute".into(),
            ));
        }
        let limit = optionen
            .limit_min
            .or(pruefung.dauer_min)
            .filter(|m| *m > 0)
            .ok_or_else(|| {
                Error::InvalidEvent("no time limit: pruefung has no `dauer`, pass limit_min".into())
            })?;
        felder["limit_min"] = json!(limit);
    } else {
        felder["ohne_limit"] = json!(true);
    }
    if let Some(ref modus) = optionen.schreib_modus {
        let m = modus.trim();
        if !m.is_empty() {
            felder["schreib_modus"] = json!(m);
        }
    }
    if optionen.zwischen_korrektur {
        felder["zwischen_korrektur"] = json!(true);
    }
    if let Some(ref brett) = optionen.brett_id {
        let b = brett.trim();
        if !b.is_empty() {
            felder["brett_id"] = json!(b);
        }
    }
    let probe = Id::new();
    felder["probe"] = json!(probe.to_string());
    anhaengen(vault, t, ART_START, felder)?;
    Ok(probe)
}

/// Stops the clock, e.g. for an interruption from outside.
pub fn pausiere(vault: &Vault, probe: Id) -> Result<()> {
    pausiere_at(vault, probe, jetzt())
}

/// Dates a new event strictly after the latest one of this probe. Equal times
/// are not enough: `log::read_all` breaks ties by file name, so an event of a
/// device sorting before the other one would be replayed too early.
fn nach(v: &Verlauf, t: DateTime<FixedOffset>) -> DateTime<FixedOffset> {
    t.max(v.zuletzt + Duration::seconds(1))
}

fn pausiere_at(vault: &Vault, probe: Id, t: DateTime<FixedOffset>) -> Result<()> {
    let v = bekannte_probe(&lade(vault)?.events, probe)?;
    if v.phase != Phase::Laeuft {
        return Err(wrong_phase(probe, "running"));
    }
    anhaengen(
        vault,
        nach(&v, t),
        ART_PAUSE,
        json!({"probe": probe.to_string()}),
    )
}

pub fn weiter(vault: &Vault, probe: Id) -> Result<()> {
    weiter_at(vault, probe, jetzt())
}

fn weiter_at(vault: &Vault, probe: Id, t: DateTime<FixedOffset>) -> Result<()> {
    let v = bekannte_probe(&lade(vault)?.events, probe)?;
    if v.phase != Phase::Pausiert {
        return Err(wrong_phase(probe, "paused"));
    }
    anhaengen(
        vault,
        nach(&v, t),
        ART_WEITER,
        json!({"probe": probe.to_string()}),
    )
}

/// Ends the calculating. Allowed while paused.
pub fn gib_ab(vault: &Vault, probe: Id) -> Result<()> {
    gib_ab_at(vault, probe, jetzt())
}

fn gib_ab_at(vault: &Vault, probe: Id, t: DateTime<FixedOffset>) -> Result<()> {
    let v = bekannte_probe(&lade(vault)?.events, probe)?;
    if v.phase == Phase::Abgegeben {
        return Err(wrong_phase(probe, "not handed in yet"));
    }
    anhaengen(
        vault,
        nach(&v, t),
        ART_ABGABE,
        json!({"probe": probe.to_string()}),
    )
}

/// Records the forecast, after the hand-in and before the first correction.
/// Without `nr` it is about the whole exam, with `nr` about one part.
pub fn erwarte(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    punkte: f64,
    nr: Option<&str>,
) -> Result<()> {
    erwarte_at(vault, probe, pruefung, punkte, nr, jetzt())
}

fn erwarte_at(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    punkte: f64,
    nr: Option<&str>,
    t: DateTime<FixedOffset>,
) -> Result<()> {
    let v = bekannte_probe(&lade(vault)?.events, probe)?;
    check_probe(&v, pruefung)?;
    if v.phase != Phase::Abgegeben {
        return Err(wrong_phase(probe, "handed in"));
    }
    if v.korrigiert {
        return Err(Error::InvalidEvent(
            "an estimate after the first correction is no forecast".into(),
        ));
    }
    if let Some(grund) = punkte_fehler(punkte, punkte_limit(pruefung, nr)?) {
        return Err(Error::InvalidEvent(grund));
    }
    let mut felder = json!({"probe": probe.to_string(), "punkte": punkte});
    if let Some(nr) = nr {
        felder["nr"] = nr.into();
    }
    anhaengen(vault, nach(&v, t), ART_ERWARTUNG, felder)
}

/// Maximum for the whole exam (`nr` is `None`) or for one part.
fn punkte_limit(pruefung: &Pruefung, nr: Option<&str>) -> Result<f64> {
    match nr {
        None => Ok(pruefung.max_punkte()),
        Some(nr) => pruefung
            .teilaufgaben
            .iter()
            .find(|t| t.nr == nr)
            .map(|t| t.punkte)
            .ok_or_else(|| Error::InvalidEvent(format!("unknown teilaufgabe {nr:?}"))),
    }
}

/// Records the self-correction of one part. Correcting again appends a new
/// event; the last one counts.
pub fn korrigiere(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    nr: &str,
    punkte: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<&str>,
) -> Result<()> {
    korrigiere_at(vault, probe, pruefung, nr, punkte, fehler, notiz, jetzt())
}

/// A correction the learner confirmed on a proposal of the tutor (`crate::korrektur`). The log
/// keeps which proposal it was and what it said, also if the learner gave other points.
#[allow(clippy::too_many_arguments)]
pub fn korrigiere_nach_vorschlag(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    nr: &str,
    punkte: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<&str>,
    vorschlag: &str,
    vorgeschlagen: Option<f64>,
) -> Result<()> {
    korrigiere_mit(
        vault,
        probe,
        pruefung,
        nr,
        punkte,
        fehler,
        notiz,
        Some((vorschlag, vorgeschlagen)),
        jetzt(),
    )
}

#[allow(clippy::too_many_arguments)]
fn korrigiere_at(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    nr: &str,
    punkte: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<&str>,
    t: DateTime<FixedOffset>,
) -> Result<()> {
    korrigiere_mit(vault, probe, pruefung, nr, punkte, fehler, notiz, None, t)
}

#[allow(clippy::too_many_arguments)]
fn korrigiere_mit(
    vault: &Vault,
    probe: Id,
    pruefung: &Pruefung,
    nr: &str,
    punkte: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<&str>,
    vorschlag: Option<(&str, Option<f64>)>,
    t: DateTime<FixedOffset>,
) -> Result<()> {
    let v = bekannte_probe(&lade(vault)?.events, probe)?;
    check_probe(&v, pruefung)?;
    if v.phase != Phase::Abgegeben {
        return Err(Error::InvalidEvent(
            "no correction before the hand-in".into(),
        ));
    }
    if let Some(grund) = punkte_fehler(punkte, punkte_limit(pruefung, Some(nr))?) {
        return Err(Error::InvalidEvent(grund));
    }
    let mut felder = json!({"probe": probe.to_string(), "nr": nr, "punkte": punkte});
    if let Some(f) = fehler {
        felder["fehler"] = serde_json::to_value(f)?;
    }
    if let Some(n) = notiz.map(str::trim).filter(|n| !n.is_empty()) {
        felder["notiz"] = n.into();
    }
    if let Some((id, vorgeschlagen)) = vorschlag {
        felder["tutor"] = id.into();
        if let Some(p) = vorgeschlagen {
            felder["tutor_punkte"] = p.into();
        }
    }
    anhaengen(vault, nach(&v, t), ART_KORREKTUR, felder)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::altpruefung::{Altaufgabe, Art, AufgabeBild};

    fn teil(nr: &str, punkte: f64, familie: Option<&str>) -> Teilaufgabe {
        Teilaufgabe {
            nr: nr.into(),
            punkte,
            typ: None,
            familie: familie.map(str::to_string),
            hauptknoten: None,
            themen: vec![],
            titel: None,
            quelle: None,
            link: None,
            ausschnitt: None,
            kapitel: vec![],
            lektionen: vec![],
            altaufgaben: vec![],
        }
    }

    /// 20 points in 100 minutes, so the real pace is 5 min per point.
    fn exam() -> Pruefung {
        Pruefung {
            id: Id::new(),
            titel: "Klausur".into(),
            fach: None,
            datum: None,
            art: Art::Pruefung,
            dauer_min: Some(100),
            max: None,
            unberuehrt: true,
            teilaufgaben: vec![
                teil("1", 10.0, Some("Bloch")),
                teil("2a", 6.0, Some("Fermi")),
                teil("2b", 4.0, Some("Fermi")),
            ],
            prof: None,
            quelle: None,
            link: None,
            notenschluessel: None,
            hilfsmittel: None,
            ki: None,
            ki_bestaetigt: None,
        }
    }

    fn at(hms: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&format!("2026-11-14T{hms}+01:00")).unwrap()
    }

    fn ev(probe: Id, art: &str, hms: &str, extra: Value) -> Event {
        let mut e =
            json!({"art": art, "t": format!("2026-11-14T{hms}+01:00"), "probe": probe.to_string()});
        if let Value::Object(more) = extra {
            e.as_object_mut().unwrap().extend(more);
        }
        e.as_object().unwrap().clone()
    }

    fn start(probe: Id, p: &Pruefung, hms: &str, limit: u32) -> Event {
        ev(
            probe,
            ART_START,
            hms,
            json!({"pruefung": p.id.to_string(), "limit_min": limit}),
        )
    }

    fn korr(probe: Id, hms: &str, nr: &str, punkte: f64) -> Event {
        ev(
            probe,
            ART_KORREKTUR,
            hms,
            json!({"nr": nr, "punkte": punkte}),
        )
    }

    /// Started 10:00, handed in 11:30 (90 minutes of 100).
    fn handed_in(p: &Pruefung) -> (Id, Vec<Event>) {
        let probe = Id::new();
        let events = vec![
            start(probe, p, "10:00:00", 100),
            ev(probe, ART_ABGABE, "11:30:00", json!({})),
        ];
        (probe, events)
    }

    fn minutes_of(d: Duration) -> i64 {
        d.num_minutes()
    }

    // --- task texts ---

    #[test]
    fn parts_of_an_untouched_exam_come_through_its_probe_solutions_after_hand_in() {
        let mut p = exam();
        assert!(p.unberuehrt);
        p.teilaufgaben[0].altaufgaben = vec![Altaufgabe {
            lektion: "L1".into(),
            titel: "Bloch".into(),
            aufgabe: "Zeige das Theorem.".into(),
            loesung: Some("Geheim".into()),
            bilder: vec![AufgabeBild {
                pfad: "anhang/gitter.svg".into(),
                text: "Das Gitter.".into(),
            }],
        }];
        let probe = Id::new();
        let mut events = vec![start(probe, &p, "10:00:00", 100)];

        let laufend = aufgaben(&events, probe, &p).unwrap();
        assert_eq!(laufend.len(), 3);
        assert_eq!(laufend[0].altaufgaben[0].aufgabe, "Zeige das Theorem.");
        assert_eq!(laufend[0].altaufgaben[0].loesung, None);
        // The images belong to the task, so they stay while the clock runs.
        assert_eq!(laufend[0].altaufgaben[0].bilder.len(), 1);

        events.push(ev(probe, ART_PAUSE, "10:10:00", json!({})));
        let pausiert = aufgaben(&events, probe, &p).unwrap();
        assert_eq!(pausiert[0].altaufgaben[0].loesung, None);

        events.push(ev(probe, ART_ABGABE, "10:20:00", json!({})));
        let nach = aufgaben(&events, probe, &p).unwrap();
        assert_eq!(nach[0].altaufgaben[0].loesung.as_deref(), Some("Geheim"));
    }

    #[test]
    fn parts_need_a_started_probe_of_that_exam() {
        let p = exam();
        let andere = exam();
        let probe = Id::new();
        assert!(aufgaben(&[], probe, &p).is_none());
        let events = vec![start(probe, &p, "10:00:00", 100)];
        assert!(aufgaben(&events, probe, &andere).is_none());
        assert!(aufgaben(&events, Id::new(), &p).is_none());
    }

    // --- clock ---

    #[test]
    fn clock_runs_from_start() {
        let p = exam();
        let probe = Id::new();
        let events = vec![start(probe, &p, "10:00:00", 100)];
        let u = uhr(&events, probe, at("10:30:00")).unwrap();
        assert_eq!(minutes_of(u.gerechnet), 30);
        assert_eq!(minutes_of(u.rest), 70);
        assert_eq!(minutes_of(u.limit), 100);
        assert!(u.laeuft && !u.abgegeben);
        assert_eq!(u.ueberzogen, Duration::zero());
    }

    #[test]
    fn pauses_do_not_count_and_are_reported() {
        let p = exam();
        let probe = Id::new();
        let events = vec![
            start(probe, &p, "10:00:00", 100),
            ev(probe, ART_PAUSE, "10:20:00", json!({})),
            ev(probe, ART_WEITER, "10:50:00", json!({})),
        ];
        let u = uhr(&events, probe, at("11:10:00")).unwrap();
        assert_eq!(minutes_of(u.gerechnet), 40);
        assert_eq!(minutes_of(u.pausiert), 30);
        assert_eq!(minutes_of(u.rest), 60);

        // While paused the clock stands still, however long we look.
        let u = uhr(&events[..2], probe, at("12:00:00")).unwrap();
        assert_eq!(minutes_of(u.gerechnet), 20);
        assert_eq!(minutes_of(u.pausiert), 100);
        assert!(!u.laeuft && !u.abgegeben);
    }

    #[test]
    fn going_over_is_allowed_and_rest_never_negative() {
        let p = exam();
        let probe = Id::new();
        let mut events = vec![start(probe, &p, "10:00:00", 60)];
        let u = uhr(&events, probe, at("11:15:00")).unwrap();
        assert_eq!(u.rest, Duration::zero());
        assert_eq!(minutes_of(u.ueberzogen), 15);
        assert!(u.laeuft);

        // After the hand-in the clock is frozen at the hand-in time.
        events.push(ev(probe, ART_ABGABE, "11:15:00", json!({})));
        let u = uhr(&events, probe, at("13:00:00")).unwrap();
        assert_eq!(minutes_of(u.gerechnet), 75);
        assert_eq!(minutes_of(u.ueberzogen), 15);
        assert!(u.abgegeben && !u.laeuft);
    }

    #[test]
    fn clock_ignores_nonsense_sequences_and_other_probes() {
        let p = exam();
        let (probe, other) = (Id::new(), Id::new());
        let events = vec![
            // Before the start: nothing to pause.
            ev(probe, ART_PAUSE, "09:00:00", json!({})),
            start(probe, &p, "10:00:00", 100),
            // A second start cannot reset the clock.
            start(probe, &p, "10:10:00", 5),
            ev(probe, ART_WEITER, "10:15:00", json!({})),
            ev(probe, ART_PAUSE, "10:20:00", json!({})),
            ev(probe, ART_PAUSE, "10:25:00", json!({})),
            ev(probe, ART_WEITER, "10:30:00", json!({})),
            start(other, &p, "10:00:00", 10),
            ev(other, ART_ABGABE, "10:01:00", json!({})),
            ev(probe, ART_ABGABE, "10:40:00", json!({})),
            ev(probe, ART_PAUSE, "10:45:00", json!({})),
            ev(probe, ART_ABGABE, "11:45:00", json!({})),
        ];
        let u = uhr(&events, probe, at("12:00:00")).unwrap();
        assert_eq!(minutes_of(u.limit), 100);
        assert_eq!(minutes_of(u.gerechnet), 30);
        assert_eq!(minutes_of(u.pausiert), 10);
        assert!(u.abgegeben);
        assert!(uhr(&events, Id::new(), at("12:00:00")).is_none());
    }

    #[test]
    fn start_without_valid_limit_or_pruefung_is_skipped() {
        let p = exam();
        let probe = Id::new();
        let pid = p.id.to_string();
        let events = vec![
            ev(probe, ART_START, "10:00:00", json!({"pruefung": pid})),
            ev(
                probe,
                ART_START,
                "10:00:00",
                json!({"pruefung": pid, "limit_min": 0}),
            ),
            ev(
                probe,
                ART_START,
                "10:00:00",
                json!({"pruefung": "x", "limit_min": 5}),
            ),
        ];
        assert!(uhr(&events, probe, at("10:10:00")).is_none());
        assert!(probe_ids(&events).is_empty());
    }

    #[test]
    fn clock_skew_does_not_run_backwards() {
        let p = exam();
        let probe = Id::new();
        let events = vec![start(probe, &p, "10:00:00", 100)];
        let u = uhr(&events, probe, at("09:00:00")).unwrap();
        assert_eq!(u.gerechnet, Duration::zero());
        assert_eq!(minutes_of(u.rest), 100);
    }

    // --- evaluation ---

    #[test]
    fn half_points_sum_and_follow_exam_order() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(korr(probe, "11:40:00", "2b", 3.5));
        events.push(korr(probe, "11:41:00", "1", 8.5));
        events.push(korr(probe, "11:42:00", "2a", 5.0));
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.max, 20.0);
        assert_eq!(a.erreicht, 17.0);
        let order: Vec<_> = a.teilaufgaben.iter().map(|t| t.nr.as_str()).collect();
        assert_eq!(order, ["1", "2a", "2b"]);
        assert_eq!(a.teilaufgaben[0].erreicht, Some(8.5));
        assert!(a.vollstaendig && a.offen.is_empty());
        let familie = |name: &str, max, erreicht| FamilieErgebnis {
            familie: name.into(),
            max,
            erreicht,
        };
        assert_eq!(
            a.pro_familie,
            vec![familie("Bloch", 10.0, 8.5), familie("Fermi", 10.0, 8.5)]
        );
        assert_eq!(a.note, None, "no grade key");
    }

    #[test]
    fn the_grade_follows_the_subjects_key_once_everything_is_corrected() {
        let mut p = exam();
        p.notenschluessel = Some(vec![87.0, 75.0, 63.0, 50.0]);
        let (probe, mut events) = handed_in(&p);
        events.push(korr(probe, "11:40:00", "1", 8.0));
        events.push(korr(probe, "11:41:00", "2a", 3.0));
        assert_eq!(auswerten(&events, probe, &p).unwrap().note, None);
        events.push(korr(probe, "11:42:00", "2b", 1.0));
        // 12 of 20 = 60 %: grade 4, 0.6 points short of 63 % (12.6), so 1 point in halves.
        let n = auswerten(&events, probe, &p).unwrap().note.unwrap();
        assert_eq!((n.note, n.bis_besser), (4, Some(1.0)));
    }

    #[test]
    fn last_correction_wins_including_its_error_type() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(ev(
            probe,
            ART_KORREKTUR,
            "11:40:00",
            json!({"nr": "1", "punkte": 4, "fehler": "mathe", "notiz": "Vorzeichen"}),
        ));
        events.push(korr(probe, "11:50:00", "1", 6.5));
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erreicht, 6.5);
        assert_eq!(a.teilaufgaben[0].fehler, None);
        assert_eq!(a.teilaufgaben[0].notiz, None);
        assert!(a.fehler.is_empty());
        assert!(a.ignoriert.is_empty());
        assert_eq!(a.offen, ["2a", "2b"]);
    }

    #[test]
    fn invalid_corrections_are_reported_and_earlier_ones_stay() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(korr(probe, "11:40:00", "1", 7.0));
        events.push(korr(probe, "11:41:00", "9", 1.0)); // unknown part
        events.push(korr(probe, "11:42:00", "1", -1.0)); // negative
        events.push(korr(probe, "11:43:00", "1", 10.5)); // more than the part is worth
        events.push(ev(
            probe,
            ART_KORREKTUR,
            "11:44:00",
            json!({"nr": "1", "punkte": "viel"}),
        ));
        events.push(ev(probe, ART_KORREKTUR, "11:45:00", json!({"punkte": 3})));
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erreicht, 7.0);
        assert_eq!(a.ignoriert.len(), 5);
        assert_eq!(a.ignoriert[0].nr.as_deref(), Some("9"));
        assert!(a.ignoriert[1].grund.contains("negative"));
        assert!(a.ignoriert[2].grund.contains("exceed"));
        assert!(a.ignoriert.iter().all(|i| i.art == ART_KORREKTUR));
    }

    #[test]
    fn unknown_error_type_keeps_the_points() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(ev(
            probe,
            ART_KORREKTUR,
            "11:40:00",
            json!({"nr": "1", "punkte": 5, "fehler": "schlampig"}),
        ));
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erreicht, 5.0);
        assert!(a.fehler.is_empty());
        assert_eq!(a.ignoriert.len(), 1);
        assert!(a.ignoriert[0].grund.contains("schlampig"));
    }

    #[test]
    fn error_types_are_counted() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        for (nr, f) in [("1", "faktor_vorzeichen"), ("2a", "mathe"), ("2b", "mathe")] {
            events.push(ev(
                probe,
                ART_KORREKTUR,
                "11:40:00",
                json!({"nr": nr, "punkte": 1, "fehler": f}),
            ));
        }
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.fehler[&Fehlertyp::Mathe], 2);
        assert_eq!(a.fehler[&Fehlertyp::FaktorVorzeichen], 1);
        assert_eq!(a.teilaufgaben[0].fehler, Some(Fehlertyp::FaktorVorzeichen));
        assert_eq!(
            serde_json::to_string(&Fehlertyp::FaktorVorzeichen).unwrap(),
            "\"faktor_vorzeichen\""
        );
    }

    #[test]
    fn overall_estimate_against_achieved() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(ev(probe, ART_ERWARTUNG, "11:35:00", json!({"punkte": 15})));
        events.push(ev(
            probe,
            ART_ERWARTUNG,
            "11:36:00",
            json!({"punkte": 14.5}),
        ));
        for (nr, pt) in [("1", 7.0), ("2a", 5.0), ("2b", 3.5)] {
            events.push(korr(probe, "11:40:00", nr, pt));
        }
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erwartet, Some(14.5));
        assert_eq!(a.erreicht, 15.5);
        assert_eq!(a.differenz, Some(1.0));
    }

    #[test]
    fn part_estimates_add_up_only_when_complete() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        for (nr, pt) in [("1", 7.0), ("2a", 4.0)] {
            events.push(ev(
                probe,
                ART_ERWARTUNG,
                "11:35:00",
                json!({"nr": nr, "punkte": pt}),
            ));
        }
        for (nr, pt) in [("1", 8.0), ("2a", 4.0), ("2b", 1.0)] {
            events.push(korr(probe, "11:40:00", nr, pt));
        }
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erwartet, None);
        assert_eq!(a.differenz, None);
        assert_eq!(a.teilaufgaben[0].erwartet, Some(7.0));
        assert_eq!(a.teilaufgaben[2].erwartet, None);

        events.insert(
            2,
            ev(
                probe,
                ART_ERWARTUNG,
                "11:35:30",
                json!({"nr": "2b", "punkte": 3}),
            ),
        );
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erwartet, Some(14.0));
        assert_eq!(a.differenz, Some(-1.0));
    }

    #[test]
    fn invalid_estimates_are_reported() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(ev(probe, ART_ERWARTUNG, "11:35:00", json!({"punkte": 21})));
        events.push(ev(
            probe,
            ART_ERWARTUNG,
            "11:35:00",
            json!({"nr": "7", "punkte": 1}),
        ));
        events.push(ev(
            probe,
            ART_ERWARTUNG,
            "11:35:00",
            json!({"nr": "2b", "punkte": 5}),
        ));
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erwartet, None);
        assert_eq!(a.ignoriert.len(), 3);
        assert!(a.ignoriert.iter().all(|i| i.art == ART_ERWARTUNG));
    }

    #[test]
    fn minutes_per_point_and_pace_of_the_real_exam() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        for (nr, pt) in [("1", 5.0), ("2a", 3.0), ("2b", 1.0)] {
            events.push(korr(probe, "11:40:00", nr, pt));
        }
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.minuten, 90.0);
        assert_eq!(a.minuten_pro_punkt, Some(10.0));
        assert_eq!(a.soll_minuten_pro_punkt, Some(5.0));
        assert_eq!(a.ueberzogen_min, 0.0);
    }

    #[test]
    fn no_minutes_per_point_at_zero_points() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        for nr in ["1", "2a", "2b"] {
            events.push(korr(probe, "11:40:00", nr, 0.0));
        }
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erreicht, 0.0);
        assert_eq!(a.minuten_pro_punkt, None);
    }

    #[test]
    fn pace_of_the_real_exam_needs_duration_and_points() {
        let mut p = exam();
        p.dauer_min = None;
        let (probe, events) = handed_in(&p);
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.soll_minuten_pro_punkt, None);
        p.dauer_min = Some(100);
        p.max = Some(0.0);
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.soll_minuten_pro_punkt, None);
    }

    #[test]
    fn explicit_max_is_used() {
        let mut p = exam();
        p.max = Some(25.0);
        let (probe, events) = handed_in(&p);
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.max, 25.0);
        assert_eq!(a.soll_minuten_pro_punkt, Some(4.0));
    }

    #[test]
    fn unfinished_correction_shows_no_difference_or_pace() {
        let p = exam();
        let (probe, mut events) = handed_in(&p);
        events.push(ev(probe, ART_ERWARTUNG, "11:35:00", json!({"punkte": 15})));
        events.push(korr(probe, "11:40:00", "1", 8.0));
        let a = auswerten(&events, probe, &p).unwrap();
        assert!(!a.vollstaendig);
        assert_eq!(a.offen, ["2a", "2b"]);
        assert_eq!(a.erwartet, Some(15.0));
        assert_eq!(a.differenz, None);
        assert_eq!(a.minuten_pro_punkt, None);
        assert_eq!(a.erreicht, 8.0);
    }

    #[test]
    fn evaluation_reports_pauses_and_overtime() {
        let p = exam();
        let probe = Id::new();
        let events = vec![
            start(probe, &p, "10:00:00", 60),
            ev(probe, ART_PAUSE, "10:30:00", json!({})),
            ev(probe, ART_WEITER, "10:40:00", json!({})),
            ev(probe, ART_ABGABE, "11:20:00", json!({})),
        ];
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.minuten, 70.0);
        assert_eq!(a.pause_min, 10.0);
        assert_eq!(a.ueberzogen_min, 10.0);
    }

    #[test]
    fn evaluation_refuses_unknown_foreign_or_open_probes() {
        let p = exam();
        let probe = Id::new();
        let running = vec![start(probe, &p, "10:00:00", 100)];
        assert!(auswerten(&running, probe, &p).is_err());
        assert!(auswerten(&running, Id::new(), &p).is_err());
        let (probe, events) = handed_in(&p);
        assert!(auswerten(&events, probe, &exam()).is_err());
    }

    #[test]
    fn two_probes_in_one_log_stay_separate() {
        let p = exam();
        let (a, mut events) = handed_in(&p);
        let b = Id::new();
        events.push(start(b, &p, "12:00:00", 100));
        events.push(ev(b, ART_ABGABE, "12:30:00", json!({})));
        events.push(korr(a, "13:00:00", "1", 9.0));
        events.push(korr(b, "13:00:00", "1", 2.0));
        events.push(korr(b, "13:01:00", "2a", 1.0));
        let ea = auswerten(&events, a, &p).unwrap();
        let eb = auswerten(&events, b, &p).unwrap();
        assert_eq!((ea.erreicht, ea.minuten), (9.0, 90.0));
        assert_eq!((eb.erreicht, eb.minuten), (3.0, 30.0));
        assert_eq!(ea.offen.len(), 2);
        assert_eq!(eb.offen, ["2b"]);
    }

    #[test]
    fn lists_probes_oldest_first() {
        let p = exam();
        let (a, b) = (Id::new(), Id::new());
        let events = vec![
            start(b, &p, "14:00:00", 100),
            start(a, &p, "09:00:00", 100),
            start(a, &p, "09:30:00", 100),
            ev(a, ART_ABGABE, "10:00:00", json!({})),
        ];
        assert_eq!(
            probe_ids(&events),
            vec![(a, p.id, at("09:00:00")), (b, p.id, at("14:00:00"))]
        );
    }

    #[test]
    fn stand_reports_phase_and_final_only_when_fully_corrected() {
        let p = exam();
        let probe = Id::new();
        let mut events = vec![start(probe, &p, "10:00:00", 100)];
        let s = stand(&events, probe, Some(&p)).unwrap();
        assert_eq!(s.phase, Phase::Laeuft);
        assert!(!s.vollstaendig);

        events.push(ev(probe, ART_PAUSE, "10:10:00", json!({})));
        assert_eq!(
            stand(&events, probe, Some(&p)).unwrap().phase,
            Phase::Pausiert
        );
        events.push(ev(probe, ART_WEITER, "10:20:00", json!({})));
        events.push(ev(probe, ART_ABGABE, "11:00:00", json!({})));
        let s = stand(&events, probe, Some(&p)).unwrap();
        assert_eq!(s.phase, Phase::Abgegeben);
        assert!(!s.vollstaendig, "handed in but not corrected yet");

        for (i, t) in p.teilaufgaben.iter().enumerate() {
            events.push(korr(probe, &format!("11:0{}:00", i + 1), &t.nr, 1.0));
        }
        assert!(stand(&events, probe, Some(&p)).unwrap().vollstaendig);
        // Without the exam file nothing can be final.
        assert!(!stand(&events, probe, None).unwrap().vollstaendig);
        assert!(stand(&events, Id::new(), Some(&p)).is_none());
        assert_eq!(
            serde_json::to_value(Phase::Abgegeben).unwrap(),
            json!("abgegeben")
        );
    }

    // --- writing ---

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        (dir, vault)
    }

    fn events_of(vault: &Vault) -> Vec<Event> {
        lade(vault).unwrap().events.clone()
    }

    #[test]
    fn round_trip_through_the_vault() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        pausiere_at(&vault, probe, at("10:30:00")).unwrap();
        weiter_at(&vault, probe, at("10:45:00")).unwrap();
        gib_ab_at(&vault, probe, at("11:30:00")).unwrap();
        erwarte_at(&vault, probe, &p, 14.0, None, at("11:31:00")).unwrap();
        let einheit = Some(Fehlertyp::Einheit);
        let zeit_fehler = Some(Fehlertyp::Zeit);
        let note = Some(" kg statt g ");
        korrigiere_at(&vault, probe, &p, "1", 8.5, einheit, note, at("11:40:00")).unwrap();
        korrigiere_at(&vault, probe, &p, "2a", 6.0, None, None, at("11:41:00")).unwrap();
        korrigiere_at(
            &vault,
            probe,
            &p,
            "2b",
            0.0,
            zeit_fehler,
            None,
            at("11:42:00"),
        )
        .unwrap();

        let events = events_of(&vault);
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erreicht, 14.5);
        assert_eq!(a.differenz, Some(0.5));
        assert_eq!(a.minuten, 75.0);
        assert_eq!(a.pause_min, 15.0);
        assert_eq!(a.teilaufgaben[0].notiz.as_deref(), Some("kg statt g"));
        assert_eq!(a.fehler[&Fehlertyp::Zeit], 1);
        assert_eq!(probe_ids(&events), vec![(probe, p.id, at("10:00:00"))]);

        // Events are plain lines in sitzungen/ with the device name in the file name.
        let file = vault.path("sitzungen").join("pc-2026-11.jsonl");
        let text = std::fs::read_to_string(file).unwrap();
        assert!(text
            .lines()
            .next()
            .unwrap()
            .contains("\"art\":\"probe_start\""));
        assert!(text.contains("\"limit_min\":100"));
        assert!(text.contains("\"fehler\":\"einheit\""));
        assert!(text.contains("\"notiz\":\"kg statt g\""));
    }

    #[test]
    fn helpers_with_the_real_clock() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte(&vault, &p, Some(30)).unwrap();
        assert!(uhr(&events_of(&vault), probe, jetzt()).unwrap().laeuft);
        pausiere(&vault, probe).unwrap();
        weiter(&vault, probe).unwrap();
        gib_ab(&vault, probe).unwrap();
        erwarte(&vault, probe, &p, 10.0, None).unwrap();
        korrigiere(&vault, probe, &p, "1", 10.0, None, None).unwrap();
        let events = events_of(&vault);
        assert_eq!(auswerten(&events, probe, &p).unwrap().erreicht, 10.0);
        assert_eq!(minutes_of(uhr(&events, probe, jetzt()).unwrap().limit), 30);
    }

    #[test]
    fn limit_defaults_to_the_exam_duration() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        let u = uhr(&events_of(&vault), probe, at("10:00:00")).unwrap();
        assert_eq!(minutes_of(u.limit), 100);
        let probe = starte_at(&vault, &p, Some(45), at("10:00:00")).unwrap();
        let u = uhr(&events_of(&vault), probe, at("10:00:00")).unwrap();
        assert_eq!(minutes_of(u.limit), 45);
    }

    #[test]
    fn start_is_refused_without_parts_or_limit() {
        let (_dir, vault) = vault();
        let mut p = exam();
        p.dauer_min = None;
        assert!(starte_at(&vault, &p, None, at("10:00:00")).is_err());
        assert!(starte_at(&vault, &p, Some(0), at("10:00:00")).is_err());
        let mut p = exam();
        p.teilaufgaben.clear();
        assert!(starte_at(&vault, &p, Some(30), at("10:00:00")).is_err());
        assert!(events_of(&vault).is_empty());
    }

    #[test]
    fn writers_never_date_events_before_the_latest_one() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        pausiere_at(&vault, probe, at("10:20:00")).unwrap();
        weiter_at(&vault, probe, at("10:30:00")).unwrap();
        // Clock set back: the pause lands at 10:30, not before the "weiter".
        pausiere_at(&vault, probe, at("10:25:00")).unwrap();
        let u = uhr(&events_of(&vault), probe, at("10:50:00")).unwrap();
        assert!(!u.laeuft);
        assert_eq!(minutes_of(u.gerechnet), 20);
        weiter_at(&vault, probe, at("10:26:00")).unwrap();
        gib_ab_at(&vault, probe, at("10:27:00")).unwrap();
        let u = uhr(&events_of(&vault), probe, at("11:00:00")).unwrap();
        assert!(u.abgegeben);
        assert_eq!(minutes_of(u.gerechnet), 20);

        // Estimates and corrections never precede the hand-in or the last correction.
        erwarte_at(&vault, probe, &p, 10.0, None, at("10:00:00")).unwrap();
        korrigiere_at(&vault, probe, &p, "1", 5.0, None, None, at("10:40:00")).unwrap();
        korrigiere_at(&vault, probe, &p, "1", 6.0, None, None, at("10:35:00")).unwrap();
        let events = events_of(&vault);
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erwartet, Some(10.0));
        assert_eq!(a.teilaufgaben[0].erreicht, Some(6.0));
        assert!(a.ignoriert.is_empty());
        let times: Vec<_> = events.iter().filter_map(zeit).collect();
        assert!(times.windows(2).all(|w| w[0] <= w[1]));
    }

    #[test]
    fn a_second_device_with_a_lagging_clock_still_writes_in_order() {
        // "handy" sorts before "pc", so an event at the same second would be
        // replayed before the one it follows.
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        pausiere_at(&vault, probe, at("10:20:00")).unwrap();
        weiter_at(&vault, probe, at("10:30:00")).unwrap();
        vault.set_device("handy").unwrap();
        pausiere_at(&vault, probe, at("10:25:00")).unwrap();
        assert!(
            !uhr(&events_of(&vault), probe, at("10:50:00"))
                .unwrap()
                .laeuft
        );
        weiter_at(&vault, probe, at("10:26:00")).unwrap();

        vault.set_device("pc").unwrap();
        gib_ab_at(&vault, probe, at("11:00:00")).unwrap();
        vault.set_device("handy").unwrap();
        erwarte_at(&vault, probe, &p, 10.0, None, at("10:59:00")).unwrap();
        vault.set_device("pc").unwrap();
        korrigiere_at(&vault, probe, &p, "1", 5.0, None, None, at("11:10:00")).unwrap();
        vault.set_device("handy").unwrap();
        korrigiere_at(&vault, probe, &p, "1", 6.0, None, None, at("11:05:00")).unwrap();

        let a = auswerten(&events_of(&vault), probe, &p).unwrap();
        assert_eq!(a.erwartet, Some(10.0));
        assert_eq!(a.teilaufgaben[0].erreicht, Some(6.0));
        assert!(a.ignoriert.is_empty());
    }

    #[test]
    fn zero_limit_gets_its_own_message() {
        let (_dir, vault) = vault();
        let err = starte_at(&vault, &exam(), Some(0), at("10:00:00")).unwrap_err();
        assert!(err.to_string().contains("at least 1 minute"));
        let mut p = exam();
        p.dauer_min = None;
        let err = starte_at(&vault, &p, None, at("10:00:00")).unwrap_err();
        assert!(err.to_string().contains("no time limit"));
    }

    #[test]
    fn estimates_outside_the_forecast_window_are_ignored() {
        let p = exam();
        let probe = Id::new();
        let events = vec![
            ev(probe, ART_ERWARTUNG, "09:00:00", json!({"punkte": 9})),
            start(probe, &p, "10:00:00", 100),
            ev(probe, ART_ERWARTUNG, "10:30:00", json!({"punkte": 3})),
            ev(probe, ART_ABGABE, "11:30:00", json!({})),
            ev(probe, ART_ERWARTUNG, "11:31:00", json!({"punkte": 12})),
            korr(probe, "11:40:00", "1", 8.0),
            ev(probe, ART_ERWARTUNG, "11:41:00", json!({"punkte": 19})),
            ev(
                probe,
                ART_ERWARTUNG,
                "11:42:00",
                json!({"nr": "2a", "punkte": 6}),
            ),
        ];
        let a = auswerten(&events, probe, &p).unwrap();
        assert_eq!(a.erwartet, Some(12.0));
        assert_eq!(a.teilaufgaben[1].erwartet, None);
        assert_eq!(a.ignoriert.len(), 4);
        assert!(a.ignoriert[0].grund.contains("before the hand-in"));
        assert!(a.ignoriert[1].grund.contains("before the hand-in"));
        assert!(a.ignoriert[2].grund.contains("after the first correction"));
        assert_eq!(a.ignoriert[3].nr.as_deref(), Some("2a"));
        assert!(a.ignoriert.iter().all(|i| i.art == ART_ERWARTUNG));
    }

    #[test]
    fn nothing_is_written_without_a_device_name() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        assert!(starte_at(&vault, &exam(), None, at("10:00:00")).is_err());
        assert!(events_of(&vault).is_empty());
    }

    #[test]
    fn order_rules_for_the_clock() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        assert!(weiter_at(&vault, probe, at("10:01:00")).is_err());
        pausiere_at(&vault, probe, at("10:02:00")).unwrap();
        assert!(pausiere_at(&vault, probe, at("10:03:00")).is_err());
        // Handing in while paused is fine.
        gib_ab_at(&vault, probe, at("10:04:00")).unwrap();
        assert!(gib_ab_at(&vault, probe, at("10:05:00")).is_err());
        assert!(pausiere_at(&vault, probe, at("10:05:00")).is_err());
        assert!(weiter_at(&vault, probe, at("10:05:00")).is_err());
        assert!(pausiere_at(&vault, Id::new(), at("10:05:00")).is_err());
        assert_eq!(events_of(&vault).len(), 3);
    }

    #[test]
    fn no_correction_before_the_hand_in() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        let early = korrigiere_at(&vault, probe, &p, "1", 5.0, None, None, at("10:30:00"));
        assert!(early.is_err());
        gib_ab_at(&vault, probe, at("11:00:00")).unwrap();
        korrigiere_at(&vault, probe, &p, "1", 5.0, None, None, at("11:10:00")).unwrap();
    }

    #[test]
    fn no_estimate_before_the_hand_in_or_after_the_first_correction() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        assert!(erwarte_at(&vault, probe, &p, 10.0, None, at("10:30:00")).is_err());
        gib_ab_at(&vault, probe, at("11:00:00")).unwrap();
        erwarte_at(&vault, probe, &p, 10.0, None, at("11:01:00")).unwrap();
        // Revising the forecast before correcting is fine.
        erwarte_at(&vault, probe, &p, 12.0, None, at("11:02:00")).unwrap();
        korrigiere_at(&vault, probe, &p, "1", 5.0, None, None, at("11:10:00")).unwrap();
        assert!(erwarte_at(&vault, probe, &p, 5.0, None, at("11:11:00")).is_err());
        assert!(erwarte_at(&vault, probe, &p, 5.0, Some("2a"), at("11:11:00")).is_err());
    }

    #[test]
    fn writers_validate_points_and_parts() {
        let (_dir, vault) = vault();
        let p = exam();
        let probe = starte_at(&vault, &p, None, at("10:00:00")).unwrap();
        gib_ab_at(&vault, probe, at("11:00:00")).unwrap();
        let n = events_of(&vault).len();
        let t = at("11:01:00");
        assert!(erwarte_at(&vault, probe, &p, 20.5, None, t).is_err());
        assert!(erwarte_at(&vault, probe, &p, 1.0, Some("zz"), t).is_err());
        assert!(erwarte_at(&vault, probe, &p, f64::NAN, None, t).is_err());
        assert!(korrigiere_at(&vault, probe, &p, "zz", 1.0, None, None, t).is_err());
        assert!(korrigiere_at(&vault, probe, &p, "1", -0.5, None, None, t).is_err());
        assert!(korrigiere_at(&vault, probe, &p, "2b", 4.5, None, None, t).is_err());
        let foreign = exam();
        assert!(korrigiere_at(&vault, probe, &foreign, "1", 1.0, None, None, t).is_err());
        assert_eq!(events_of(&vault).len(), n);
        // Half points up to the maximum are fine.
        korrigiere_at(&vault, probe, &p, "2b", 4.0, None, None, t).unwrap();
        korrigiere_at(&vault, probe, &p, "2b", 0.5, None, None, t).unwrap();
    }

    /// FX3b: setting a frame is a plain edit of the exam file. It must never create a mock exam
    /// (an attempt in the log), or the evaluation would count a try that was never written.
    #[test]
    fn setting_a_frame_leaves_no_attempt_in_the_log() {
        let (_dir, vault) = vault();
        let datei = vault.path("faecher").join("f").join("p.md");
        std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
        std::fs::write(
            &datei,
            format!(
                "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: P\nart: pruefung\nlink: alt.pdf#page=2\nteilaufgaben:\n  - nr: '1'\n    punkte: 5\nmax: 5\n---\nText\n",
                Id::new()
            ),
        )
        .unwrap();
        let rahmen = crate::buehne::Bereich {
            x: 0.1,
            y: 0.2,
            b: 0.5,
            h: 0.3,
        };
        crate::altpruefung::setze_ausschnitt(&datei, "1", 3, rahmen).unwrap();
        assert!(events_of(&vault).is_empty());
        assert!(probe_ids(&events_of(&vault)).is_empty());
        // The same read does see an attempt once one is started.
        starte_at(&vault, &exam(), None, at("10:00:00")).unwrap();
        assert_eq!(probe_ids(&events_of(&vault)).len(), 1);
    }

    #[test]
    fn starte_mit_optionen_supports_zeit_aus_and_tracks_active_written_exam() {
        let (_dir, vault) = vault();
        let mut p = exam();
        p.dauer_min = None;

        // With zeit_aktiv: false ("Zeit: AUS"), starting without any limit succeeds.
        let probe = starte_mit_optionen_at(
            &vault,
            &p,
            &ProbeStartOptionen {
                limit_min: None,
                zeit_aktiv: false,
                schreib_modus: Some("app".into()),
                zwischen_korrektur: true,
                brett_id: Some("brett-1".into()),
            },
            at("10:00:00"),
        )
        .unwrap();

        let evs = events_of(&vault);
        let u = uhr(&evs, probe, at("10:45:00")).unwrap();
        assert!(u.ohne_limit);
        assert_eq!(u.limit, Duration::zero());
        assert_eq!(u.rest, Duration::zero());
        assert_eq!(u.ueberzogen, Duration::zero());
        assert_eq!(u.gerechnet, Duration::minutes(45));
        assert!(u.laeuft);
        assert!(!u.abgegeben);

        // Hard tutor muting: active while running AND while paused; lifted only after hand-in.
        assert_eq!(aktive_schriftliche_pruefung(&vault).unwrap(), Some(probe));
        pausiere_at(&vault, probe, at("10:45:00")).unwrap();
        assert_eq!(aktive_schriftliche_pruefung(&vault).unwrap(), Some(probe));
        weiter_at(&vault, probe, at("10:50:00")).unwrap();
        assert_eq!(aktive_schriftliche_pruefung(&vault).unwrap(), Some(probe));
        gib_ab_at(&vault, probe, at("11:00:00")).unwrap();
        assert_eq!(aktive_schriftliche_pruefung(&vault).unwrap(), None);

        let a = auswerten(&events_of(&vault), probe, &p).unwrap();
        assert_eq!(a.ueberzogen_min, 0.0);
        assert!((a.minuten - 55.0).abs() < 1e-6);
    }
}
