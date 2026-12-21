//! Daily limit in minutes and the learning time of today.
//!
//! The limit is a setting of the vault in its own file `lernzeit.json`, so it is the same on
//! every device. It is not in `vault.json` on purpose: a sync conflict there would leave
//! conflict markers in the file every `Vault::open` needs, and the vault would no longer open.
//! A broken `lernzeit.json` only means "no limit". The learning time is never stored: it is
//! computed from the session logs in `sitzungen/` each time (FORMAT.md, rule 7).

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate, SecondsFormat, Weekday};
use serde::Serialize;
use serde_json::{json, Value};

use crate::atomic::{read_json_object, read_json_object_to_change, write_json};
use crate::error::{Error, Result};
use crate::log;
use crate::zuruecksetzen::{self, Sicht};
use crate::Vault;

/// Key in `lernzeit.json`.
const FELD: &str = "tagesgrenze_min";
const DATEI: &str = "lernzeit.json";
/// Highest limit that can be set: a whole day.
pub const MAX_GRENZE_MIN: u32 = 24 * 60;
/// A gap between two events of a session counts at most this long. Longer gaps are a
/// break (or a window left open overnight), not learning.
pub const PAUSE_AB_MIN: i64 = 10;
/// Events that close a session: lessons end with `ende`, mock exams with `probe_abgabe`,
/// guided tutor sessions with `tutor_ende`, rounds of cards with `wiederholen_ende`.
const ENDE: &[&str] = &["ende", "probe_abgabe", "tutor_ende", "wiederholen_ende"];

/// What the app shows next to the daily limit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LernzeitHeute.ts"))]
pub struct LernzeitHeute {
    /// Learning time of today in whole minutes (rounded down).
    pub minuten: u32,
    /// The limit of today's weekday, else the daily limit; `None` if none is set. `Some(0)` is a
    /// free day: reached at once, blocking nothing.
    pub grenze_min: Option<u32>,
    /// A limit is set and today's learning time has reached it.
    pub erreicht: bool,
}

/// The settings file of the vault, also for the rates of `stufen`.
pub(crate) fn datei(vault: &Vault) -> PathBuf {
    vault.root().join(DATEI)
}

/// The object in `lernzeit.json`; missing or unreadable (e.g. conflict markers) is empty.
pub(crate) fn einstellungen(vault: &Vault) -> BTreeMap<String, Value> {
    read_json_object(&datei(vault))
}

/// Cross-process write lock for `lernzeit.json` read-modify-write setters.
pub(crate) fn sperre(vault: &Vault) -> Result<crate::bruecke::SchreibSperre> {
    let pfad = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join("lernzeit.lock");
    crate::bruecke::sperre_an(&pfad, crate::bruecke::SPERRE_WARTEN)
}

/// [`einstellungen`] for a setter: a file that is there but cannot be read is an error.
pub(crate) fn einstellungen_zum_aendern(vault: &Vault) -> Result<BTreeMap<String, Value>> {
    read_json_object_to_change(&datei(vault))
}

/// The daily limit of the vault in minutes; `None` if none is set. A missing or unreadable
/// file, or a value that is not a whole number from 1 to [`MAX_GRENZE_MIN`], counts as not
/// set: a broken setting must never keep anyone from learning.
pub fn tagesgrenze(vault: &Vault) -> Option<u32> {
    einstellungen(vault)
        .get(FELD)
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| (1..=MAX_GRENZE_MIN).contains(n))
}

/// Sets (`Some`) or removes (`None`) the daily limit in `lernzeit.json`. Other keys of a
/// readable file stay; an unreadable file is replaced, which also resolves a sync conflict.
pub fn setze_tagesgrenze(vault: &Vault, minuten: Option<u32>) -> Result<()> {
    if let Some(n) = minuten {
        if !(1..=MAX_GRENZE_MIN).contains(&n) {
            return Err(Error::Rejected(format!(
                "daily limit must be 1 to {MAX_GRENZE_MIN} minutes, got {n}"
            )));
        }
    }
    let _sperre = sperre(vault)?;
    // BTreeMap: sorted keys (FORMAT.md, rule 8), whatever features serde_json has elsewhere.
    let mut info = einstellungen_zum_aendern(vault)?;
    match minuten {
        Some(n) => info.insert(FELD.to_string(), n.into()),
        None => info.remove(FELD),
    };
    write_json(&vault.root().join(DATEI), &info)
}

/// Key in `lernzeit.json`: the limit per weekday (`docs/format/heute.md`).
const FELD_JE_TAG: &str = "tagesgrenze_je_tag";
/// Keys of [`FELD_JE_TAG`], Monday first like `Weekday::num_days_from_monday`.
pub const WOCHENTAGE: [&str; 7] = ["mo", "di", "mi", "do", "fr", "sa", "so"];

/// The limit per weekday in minutes, Monday first; `Some(0)` is a free day. A missing or invalid
/// entry is `None` and falls back to [`tagesgrenze`]. Only reads: which value counts today is
/// decided by the caller.
pub fn grenze_je_tag(vault: &Vault) -> [Option<u32>; 7] {
    let info = einstellungen(vault);
    let tage = info.get(FELD_JE_TAG).and_then(Value::as_object);
    WOCHENTAGE.map(|tag| {
        tage.and_then(|t| t.get(tag))
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| *n <= MAX_GRENZE_MIN)
    })
}

/// The limit that holds on `heute`: the value of its weekday, else [`tagesgrenze`].
pub fn tagesgrenze_am(vault: &Vault, heute: NaiveDate) -> Option<u32> {
    let tag = heute.weekday().num_days_from_monday() as usize;
    grenze_je_tag(vault)[tag].or_else(|| tagesgrenze(vault))
}

/// Sets (`Some`, 0 is a free day) or removes (`None`) the limit of one weekday. An empty
/// object is dropped; other keys of a readable file stay, an unreadable one is replaced.
pub fn setze_grenze_je_tag(vault: &Vault, tag: Weekday, minuten: Option<u32>) -> Result<()> {
    if let Some(n) = minuten.filter(|n| *n > MAX_GRENZE_MIN) {
        return Err(Error::Rejected(format!(
            "daily limit must be 0 to {MAX_GRENZE_MIN} minutes, got {n}"
        )));
    }
    let _sperre = sperre(vault)?;
    let mut info = einstellungen_zum_aendern(vault)?;
    let mut tage = match info.remove(FELD_JE_TAG) {
        Some(Value::Object(t)) => t,
        _ => serde_json::Map::new(),
    };
    let key = WOCHENTAGE[tag.num_days_from_monday() as usize].to_string();
    match minuten {
        Some(n) => tage.insert(key, n.into()),
        None => tage.remove(&key),
    };
    if !tage.is_empty() {
        info.insert(FELD_JE_TAG.to_string(), Value::Object(tage));
    }
    write_json(&datei(vault), &info)
}

/// Limits of the daily round of cards, in `lernzeit.json` like the daily limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenGrenzen.ts"))]
pub struct KartenGrenzen {
    /// Reviewing time per day in minutes.
    pub minuten: u32,
    /// New cards per day; `0` pauses new cards.
    pub neue: u32,
    /// Right multiple choice answers before a card that has to be produced comes without options.
    pub mc_richtig: u32,
}

const FELD_KARTEN_MIN: &str = "karten_min";
const FELD_KARTEN_NEUE: &str = "karten_neue";
const FELD_KARTEN_MC_RICHTIG: &str = "karten_mc_richtig";
/// Highest values that can be set.
pub const MAX_KARTEN_MIN: u32 = 8 * 60;
pub const MAX_KARTEN_NEUE: u32 = 500;
pub const MAX_KARTEN_MC_RICHTIG: u32 = 10;

/// The limits for the round of cards; a missing or invalid value is the default.
pub fn karten_grenzen(vault: &Vault) -> KartenGrenzen {
    let info = einstellungen(vault);
    let wert = |feld: &str| {
        info.get(feld)
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
    };
    KartenGrenzen {
        minuten: wert(FELD_KARTEN_MIN)
            .filter(|n| (1..=MAX_KARTEN_MIN).contains(n))
            .unwrap_or(crate::karten::BUDGET_OHNE_GRENZE_MIN),
        neue: wert(FELD_KARTEN_NEUE)
            .filter(|n| *n <= MAX_KARTEN_NEUE)
            .unwrap_or(crate::karten::NEUE_PRO_TAG as u32),
        mc_richtig: wert(FELD_KARTEN_MC_RICHTIG)
            .filter(|n| (1..=MAX_KARTEN_MC_RICHTIG).contains(n))
            .unwrap_or(crate::karten::MC_RICHTIG_STANDARD),
    }
}

/// Sets the limits in `lernzeit.json`; other keys of a readable file stay.
pub fn setze_karten_grenzen(vault: &Vault, grenzen: KartenGrenzen) -> Result<()> {
    if !(1..=MAX_KARTEN_MIN).contains(&grenzen.minuten) {
        return Err(Error::Rejected(format!(
            "card time must be 1 to {MAX_KARTEN_MIN} minutes, got {}",
            grenzen.minuten
        )));
    }
    if grenzen.neue > MAX_KARTEN_NEUE {
        return Err(Error::Rejected(format!(
            "new cards must be 0 to {MAX_KARTEN_NEUE}, got {}",
            grenzen.neue
        )));
    }
    if !(1..=MAX_KARTEN_MC_RICHTIG).contains(&grenzen.mc_richtig) {
        return Err(Error::Rejected(format!(
            "right answers must be 1 to {MAX_KARTEN_MC_RICHTIG}, got {}",
            grenzen.mc_richtig
        )));
    }
    let _sperre = sperre(vault)?;
    let mut info = einstellungen_zum_aendern(vault)?;
    info.insert(FELD_KARTEN_MIN.to_string(), grenzen.minuten.into());
    info.insert(FELD_KARTEN_NEUE.to_string(), grenzen.neue.into());
    info.insert(
        FELD_KARTEN_MC_RICHTIG.to_string(),
        grenzen.mc_richtig.into(),
    );
    write_json(&vault.root().join(DATEI), &info)
}

/// Lengths of a work phase and of the break after it, in `lernzeit.json` like the daily limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PomodoroLaengen.ts"))]
pub struct PomodoroLaengen {
    /// Whether breaks are switched on. Defaults to true.
    pub an: bool,
    /// Minutes of real learning before a break (1 to 240).
    pub arbeit_min: u32,
    pub pause_min: u32,
}

const FELD_AN: &str = "pomodoro_an";
const FELD_ARBEIT_MIN: &str = "pomodoro_arbeit_min";
const FELD_PAUSE_MIN: &str = "pomodoro_pause_min";
const STANDARD_AN: bool = true;
pub const STANDARD_ARBEIT_MIN: u32 = 25;
pub const STANDARD_PAUSE_MIN: u32 = 5;
pub const MAX_ARBEIT_MIN: u32 = 4 * 60;
pub const MAX_PAUSE_MIN: u32 = 60;
/// Event of a break in `sitzungen/`. It has no `sitzung`, because it covers all of them.
const ART_LERNPAUSE: &str = "lernpause";

/// The lengths for the breaks; a missing or invalid value is the default.
pub fn pomodoro(vault: &Vault) -> PomodoroLaengen {
    let info = einstellungen(vault);
    let wert = |feld: &str| {
        info.get(feld)
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
    };
    let raw_arbeit = wert(FELD_ARBEIT_MIN);
    let (an, arbeit_min) = if raw_arbeit == Some(0) {
        (false, STANDARD_ARBEIT_MIN)
    } else {
        let an = info
            .get(FELD_AN)
            .and_then(Value::as_bool)
            .unwrap_or(STANDARD_AN);
        let arbeit_min = raw_arbeit
            .filter(|n| (1..=MAX_ARBEIT_MIN).contains(n))
            .unwrap_or(STANDARD_ARBEIT_MIN);
        (an, arbeit_min)
    };
    PomodoroLaengen {
        an,
        arbeit_min,
        pause_min: wert(FELD_PAUSE_MIN)
            .filter(|n| (1..=MAX_PAUSE_MIN).contains(n))
            .unwrap_or(STANDARD_PAUSE_MIN),
    }
}

/// Sets the lengths in `lernzeit.json`; other keys of a readable file stay.
pub fn setze_pomodoro(vault: &Vault, laengen: PomodoroLaengen) -> Result<()> {
    if !(1..=MAX_ARBEIT_MIN).contains(&laengen.arbeit_min) {
        return Err(Error::Rejected(format!(
            "work phase must be 1 to {MAX_ARBEIT_MIN} minutes, got {}",
            laengen.arbeit_min
        )));
    }
    if !(1..=MAX_PAUSE_MIN).contains(&laengen.pause_min) {
        return Err(Error::Rejected(format!(
            "break must be 1 to {MAX_PAUSE_MIN} minutes, got {}",
            laengen.pause_min
        )));
    }
    let _sperre = sperre(vault)?;
    let mut info = einstellungen_zum_aendern(vault)?;
    info.insert(FELD_AN.to_string(), laengen.an.into());
    info.insert(FELD_ARBEIT_MIN.to_string(), laengen.arbeit_min.into());
    info.insert(FELD_PAUSE_MIN.to_string(), laengen.pause_min.into());
    write_json(&vault.root().join(DATEI), &info)
}

/// Logs a break that just ended. A session stays open during a break, and without this line the
/// break would count as learning.
pub fn lernpause_merken(
    vault: &Vault,
    von: DateTime<FixedOffset>,
    bis: DateTime<FixedOffset>,
) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let zeit = |t: DateTime<FixedOffset>| t.to_rfc3339_opts(SecondsFormat::Secs, false);
    let event = json!({ "art": ART_LERNPAUSE, "von": zeit(von), "bis": zeit(bis) });
    let event = event.as_object().expect("json! object").clone();
    log::append(&vault.path("sitzungen"), &device, event)?;
    Ok(())
}

/// Learning time of the calendar day of `jetzt` and the limit of its weekday.
pub fn lernzeit_heute(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<LernzeitHeute> {
    // Rounds of cards log to `reviews/` with their own `sitzung`, and they are learning time.
    let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Verlauf)?;
    let reviews = zuruecksetzen::lesen(vault, "reviews", Sicht::Verlauf)?;
    let events = sitzungen.events.iter().chain(&reviews.events);
    let minuten = u32::try_from(lernzeit_am(events, jetzt).num_minutes()).unwrap_or(u32::MAX);
    let grenze_min = tagesgrenze_am(vault, jetzt.date_naive());
    Ok(LernzeitHeute {
        minuten,
        grenze_min,
        erreicht: grenze_min.is_some_and(|g| minuten >= g),
    })
}

/// The rule, on events already read:
/// - Events belong together by `sitzung` (lessons, questions, tutor) or `probe` (mock exams).
///   Sessions whose `start` has `modus: "bau"` are building, not learning, and do not count.
///   A free chat (`tutor_start` with `modus: "frei"`) does not count either: it never did, and
///   keeping it in the log must not move the learning time or the daily limit.
/// - Only events of the day of `jetzt` count. The day of an event is taken in its own offset
///   (the time zone of the device that wrote it), so a change of daylight saving time does
///   not move events after midnight to the day before.
/// - Within a session the gaps between consecutive events are added up, each at most
///   [`PAUSE_AB_MIN`] minutes. A session that is not closed (`ende`, `probe_abgabe`) and
///   whose last event is at most [`PAUSE_AB_MIN`] minutes old also counts up to `jetzt`, so
///   the time grows while a lesson is open. Older open sessions (question rounds, which have
///   no end event, or a lesson closed by a crash) add nothing after their last event.
/// - Each counted gap is a span starting at its earlier event; where spans of different
///   sessions overlap, the time counts once.
/// - Breaks (`lernpause`) come off a gap before it is capped: nobody learned during them.
pub fn lernzeit_am<'a>(
    events: impl IntoIterator<Item = &'a log::Event>,
    jetzt: DateTime<FixedOffset>,
) -> Duration {
    let heute = jetzt.date_naive();
    let pause = Duration::minutes(PAUSE_AB_MIN);
    let mut sitzungen: HashMap<String, Vec<(DateTime<FixedOffset>, &log::Event)>> = HashMap::new();
    let mut bau = Vec::new();
    let mut lernpausen = Vec::new();
    let zeitpunkt = |e: &log::Event, k: &str| {
        e.get(k)
            .and_then(Value::as_str)
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
    };
    for e in events {
        if e.get("art").and_then(Value::as_str) == Some(ART_LERNPAUSE) {
            lernpausen.extend(zeitpunkt(e, "von").zip(zeitpunkt(e, "bis")));
            continue;
        }
        let Some(key) = ["sitzung", "probe"]
            .iter()
            .find_map(|k| e.get(*k).and_then(Value::as_str))
        else {
            continue;
        };
        let art = e.get("art").and_then(Value::as_str);
        let modus = e.get("modus").and_then(Value::as_str);
        if matches!(
            (art, modus),
            (Some("start"), Some("bau")) | (Some("tutor_start"), Some("frei"))
        ) {
            bau.push(key.to_string());
        }
        let Some(t) = zeitpunkt(e, "t") else {
            continue;
        };
        if t.date_naive() == heute && t <= jetzt {
            sitzungen.entry(key.to_string()).or_default().push((t, e));
        }
    }
    let netto = |von: DateTime<FixedOffset>, bis: DateTime<FixedOffset>| {
        let weg = lernpausen
            .iter()
            .map(|&(a, b)| (b.min(bis) - a.max(von)).max(Duration::zero()))
            .fold(Duration::zero(), |summe, d| summe + d);
        (bis - von - weg).max(Duration::zero()).min(pause)
    };
    // Each counted gap is a span from its first event on; spans of sessions that run at the
    // same time (a lesson and the tutor beside it) must count once, not twice.
    let mut spannen = Vec::new();
    for (key, mut liste) in sitzungen {
        if bau.contains(&key) {
            continue;
        }
        liste.sort_by_key(|(t, _)| *t);
        for paar in liste.windows(2) {
            spannen.push((paar[0].0, netto(paar[0].0, paar[1].0)));
        }
        if let Some((letzte, e)) = liste.last() {
            let offen = !e
                .get("art")
                .and_then(Value::as_str)
                .is_some_and(|a| ENDE.contains(&a));
            let seit = jetzt - *letzte;
            if offen && seit <= pause {
                spannen.push((*letzte, netto(*letzte, jetzt)));
            }
        }
    }
    spannen.sort();
    let mut summe = Duration::zero();
    let mut bis: Option<DateTime<FixedOffset>> = None;
    for (von, laenge) in spannen {
        let ende = von + laenge;
        let ab = bis.map_or(von, |b| b.max(von));
        summe += (ende - ab).max(Duration::zero());
        bis = Some(bis.map_or(ende, |b| b.max(ende)));
    }
    summe
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn t(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn ev(v: Value) -> log::Event {
        v.as_object().unwrap().clone()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    /// Only a missing or broken file counts as empty; one that cannot be read stays untouched.
    #[cfg(unix)]
    #[test]
    fn setters_do_not_overwrite_a_file_they_cannot_read() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, v) = vault();
        setze_tagesgrenze(&v, Some(60)).unwrap();
        let datei = dir.path().join(DATEI);
        let vorher = std::fs::read(&datei).unwrap();
        std::fs::set_permissions(&datei, std::fs::Permissions::from_mode(0o200)).unwrap();
        if std::fs::read(&datei).is_ok() {
            return; // root reads anything; nothing to check here
        }
        assert!(setze_pomodoro(&v, pomodoro(&v)).is_err());
        assert!(setze_karten_grenzen(&v, karten_grenzen(&v)).is_err());
        assert!(setze_tagesgrenze(&v, Some(30)).is_err());
        std::fs::set_permissions(&datei, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(std::fs::read(&datei).unwrap(), vorher);
        // invalid UTF-8 is broken like any other non-JSON and gets replaced
        std::fs::write(&datei, b"\xff\xfe").unwrap();
        setze_tagesgrenze(&v, Some(30)).unwrap();
        assert_eq!(tagesgrenze(&v), Some(30));
    }

    #[test]
    fn card_limits_default_roundtrip_and_keep_the_daily_limit() {
        let (_d, v) = vault();
        assert_eq!(
            karten_grenzen(&v),
            KartenGrenzen {
                minuten: 20,
                neue: 15,
                mc_richtig: 2,
            }
        );
        setze_tagesgrenze(&v, Some(90)).unwrap();
        let neu = KartenGrenzen {
            minuten: 35,
            neue: 0,
            mc_richtig: 3,
        };
        setze_karten_grenzen(&v, neu).unwrap();
        assert_eq!(karten_grenzen(&v), neu);
        assert_eq!(tagesgrenze(&v), Some(90));
        // Out of range is refused and changes nothing.
        let falsch = KartenGrenzen {
            minuten: 0,
            neue: 5,
            mc_richtig: 2,
        };
        assert!(setze_karten_grenzen(&v, falsch).is_err());
        assert_eq!(karten_grenzen(&v), neu);
    }

    #[test]
    fn limit_is_absent_by_default_and_roundtrips_in_its_own_file() {
        let (dir, v) = vault();
        let info_vorher = std::fs::read(dir.path().join("vault.json")).unwrap();
        assert_eq!(tagesgrenze(&v), None);
        setze_tagesgrenze(&v, Some(90)).unwrap();
        assert_eq!(tagesgrenze(&v), Some(90));
        let text = std::fs::read_to_string(dir.path().join(DATEI)).unwrap();
        assert_eq!(text, "{\n  \"tagesgrenze_min\": 90\n}\n");
        // vault.json is never touched
        assert_eq!(
            std::fs::read(dir.path().join("vault.json")).unwrap(),
            info_vorher
        );

        setze_tagesgrenze(&v, None).unwrap();
        assert_eq!(tagesgrenze(&v), None);
        assert_eq!(
            std::fs::read_to_string(dir.path().join(DATEI)).unwrap(),
            "{}\n"
        );
    }

    #[test]
    fn unknown_keys_stay_and_keys_are_sorted() {
        let (dir, v) = vault();
        let pfad = dir.path().join(DATEI);
        std::fs::write(&pfad, r#"{"zukunft": {"x": 1}, "anfang": true}"#).unwrap();
        setze_tagesgrenze(&v, Some(45)).unwrap();
        let text = std::fs::read_to_string(&pfad).unwrap();
        let neu: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(neu["zukunft"], json!({"x": 1}));
        assert_eq!(neu["anfang"], json!(true));
        let pos: Vec<_> = ["\"anfang\"", "\"tagesgrenze_min\"", "\"zukunft\""]
            .iter()
            .map(|k| text.find(k).unwrap())
            .collect();
        assert!(pos.windows(2).all(|w| w[0] < w[1]), "{text}");
    }

    #[test]
    fn a_broken_file_means_no_limit_and_never_blocks_the_vault() {
        let (dir, v) = vault();
        let pfad = dir.path().join(DATEI);
        // a sync conflict left its markers in the file
        std::fs::write(
            &pfad,
            "<<<<<<< HEAD\n{\"tagesgrenze_min\": 60}\n=======\n{\"tagesgrenze_min\": 90}\n>>>>>>> origin/main\n",
        )
        .unwrap();
        assert_eq!(tagesgrenze(&v), None);
        assert!(Vault::open(dir.path()).is_ok());
        let h = lernzeit_heute(&v, t("2026-10-29T19:00:00+01:00")).unwrap();
        assert_eq!(h.grenze_min, None);
        // setting it again replaces the broken file
        setze_tagesgrenze(&v, Some(60)).unwrap();
        assert_eq!(tagesgrenze(&v), Some(60));
        for kaputt in ["[1]", "", "{\"tagesgrenze_min\": \"90\"}"] {
            std::fs::write(&pfad, kaputt).unwrap();
            assert_eq!(tagesgrenze(&v), None, "{kaputt}");
        }
    }

    #[test]
    fn limits_per_weekday_are_read_tolerantly_and_change_nothing_else() {
        let (dir, v) = vault();
        assert_eq!(grenze_je_tag(&v), [None; 7]);
        std::fs::write(
            dir.path().join(DATEI),
            r#"{"tagesgrenze_min": 60, "tagesgrenze_je_tag": {"mo": 30, "di": 0, "mi": 1440, "do": 1441, "fr": "90", "sa": -5, "zz": 10}}"#,
        )
        .unwrap();
        // Monday first; 0 is a free day; out of range, text and unknown keys count as not set.
        assert_eq!(
            grenze_je_tag(&v),
            [Some(30), Some(0), Some(1440), None, None, None, None]
        );
        assert_eq!(tagesgrenze(&v), Some(60), "the one limit stays as it was");
        for kaputt in [r#"{"tagesgrenze_je_tag": [30, 40]}"#, "<<<<<<< HEAD", ""] {
            std::fs::write(dir.path().join(DATEI), kaputt).unwrap();
            assert_eq!(grenze_je_tag(&v), [None; 7], "{kaputt}");
        }
    }

    #[test]
    fn the_limit_of_today_is_that_of_its_weekday_else_the_one_limit() {
        let (dir, v) = vault();
        // 30. 11. 2026 is a Monday.
        let mo = t("2026-11-30T09:00:00+01:00");
        let di = t("2026-12-01T09:00:00+01:00");
        let mi = t("2026-12-02T09:00:00+01:00");
        assert_eq!(tagesgrenze_am(&v, mo.date_naive()), None);
        setze_tagesgrenze(&v, Some(60)).unwrap();
        setze_grenze_je_tag(&v, Weekday::Mon, Some(30)).unwrap();
        setze_grenze_je_tag(&v, Weekday::Tue, Some(0)).unwrap();
        let grenze = |jetzt: DateTime<FixedOffset>| lernzeit_heute(&v, jetzt).unwrap();
        assert_eq!(
            (grenze(mo).grenze_min, grenze(mo).erreicht),
            (Some(30), false)
        );
        // A free day: reached at once, without any learning.
        let h = grenze(di);
        assert_eq!((h.grenze_min, h.minuten, h.erreicht), (Some(0), 0, true));
        assert_eq!(grenze(mi).grenze_min, Some(60));
        assert_eq!(tagesgrenze(&v), Some(60), "the setting itself stays");
        // The weekday is that of the device's clock: late Monday in Hawaii is Tuesday in UTC.
        assert_eq!(grenze(t("2026-11-30T23:30:00-10:00")).grenze_min, Some(30));
        // Without the one limit a day without its own value has none.
        setze_tagesgrenze(&v, None).unwrap();
        assert_eq!(grenze(mi).grenze_min, None);
        assert_eq!(grenze(mo).grenze_min, Some(30));
        // Learning counts against the limit of the day.
        let s = dir.path().join("sitzungen");
        std::fs::create_dir_all(&s).unwrap();
        std::fs::write(
            s.join("pc-2026-11.jsonl"),
            "{\"art\":\"start\",\"sitzung\":\"A\",\"t\":\"2026-11-30T08:00:00+01:00\"}\n\
             {\"art\":\"schritt\",\"sitzung\":\"A\",\"t\":\"2026-11-30T08:10:00+01:00\"}\n\
             {\"art\":\"schritt\",\"sitzung\":\"A\",\"t\":\"2026-11-30T08:20:00+01:00\"}\n\
             {\"art\":\"schritt\",\"sitzung\":\"A\",\"t\":\"2026-11-30T08:30:00+01:00\"}\n\
             {\"art\":\"ende\",\"sitzung\":\"A\",\"t\":\"2026-11-30T08:40:00+01:00\"}\n",
        )
        .unwrap();
        let h = grenze(mo);
        assert_eq!((h.minuten, h.grenze_min, h.erreicht), (40, Some(30), true));
    }

    #[test]
    fn a_weekday_is_set_alone_and_an_empty_object_is_dropped() {
        let (dir, v) = vault();
        let pfad = dir.path().join(DATEI);
        let lesen =
            || -> Value { serde_json::from_str(&std::fs::read_to_string(&pfad).unwrap()).unwrap() };
        std::fs::write(
            &pfad,
            r#"{"zukunft": 1, "tagesgrenze_min": 45, "tagesgrenze_je_tag": {"fr": "90", "zz": 5}}"#,
        )
        .unwrap();
        setze_grenze_je_tag(&v, Weekday::Sun, Some(120)).unwrap();
        // Other keys and entries stay as they were; only Sunday is new.
        assert_eq!(
            lesen(),
            json!({"tagesgrenze_je_tag": {"fr": "90", "so": 120, "zz": 5},
                   "tagesgrenze_min": 45, "zukunft": 1})
        );
        assert_eq!(grenze_je_tag(&v)[6], Some(120));
        setze_grenze_je_tag(&v, Weekday::Sun, Some(MAX_GRENZE_MIN)).unwrap();
        assert!(setze_grenze_je_tag(&v, Weekday::Sun, Some(MAX_GRENZE_MIN + 1)).is_err());
        assert_eq!(
            grenze_je_tag(&v)[6],
            Some(MAX_GRENZE_MIN),
            "refused changes nothing"
        );

        // Removing a day without a value changes nothing, removing the last drops the object.
        std::fs::write(&pfad, r#"{"tagesgrenze_je_tag": {"mo": 30}, "x": true}"#).unwrap();
        setze_grenze_je_tag(&v, Weekday::Tue, None).unwrap();
        assert_eq!(
            lesen(),
            json!({"tagesgrenze_je_tag": {"mo": 30}, "x": true})
        );
        setze_grenze_je_tag(&v, Weekday::Mon, None).unwrap();
        assert_eq!(lesen(), json!({"x": true}));

        // Not an object, or a broken file, is replaced; the text is sorted and pretty.
        for kaputt in [r#"{"tagesgrenze_je_tag": [30]}"#, "<<<<<<< HEAD"] {
            std::fs::write(&pfad, kaputt).unwrap();
            setze_grenze_je_tag(&v, Weekday::Wed, Some(0)).unwrap();
            assert_eq!(
                std::fs::read_to_string(&pfad).unwrap(),
                "{\n  \"tagesgrenze_je_tag\": {\n    \"mi\": 0\n  }\n}\n"
            );
        }
    }

    #[test]
    fn invalid_limits_are_rejected_or_ignored() {
        let (dir, v) = vault();
        assert!(setze_tagesgrenze(&v, Some(0)).is_err());
        assert!(setze_tagesgrenze(&v, Some(MAX_GRENZE_MIN + 1)).is_err());
        assert_eq!(tagesgrenze(&v), None);
        assert!(
            !dir.path().join(DATEI).exists(),
            "a rejected value writes nothing"
        );
        for kaputt in [json!(-5), json!(1.5), json!(0), json!(MAX_GRENZE_MIN + 1)] {
            let text = serde_json::to_string(&json!({ FELD: kaputt })).unwrap();
            std::fs::write(dir.path().join(DATEI), text).unwrap();
            assert_eq!(tagesgrenze(&v), None, "{kaputt}");
        }
    }

    #[test]
    fn gaps_add_up_with_breaks_capped() {
        let jetzt = t("2026-10-29T20:00:00+01:00");
        let events = vec![
            ev(json!({"art":"start","modus":"lern","sitzung":"A","t":"2026-10-29T18:00:00+01:00"})),
            ev(json!({"art":"versuch","sitzung":"A","t":"2026-10-29T18:05:00+01:00"})),
            // a 40-minute break counts as 10
            ev(json!({"art":"versuch","sitzung":"A","t":"2026-10-29T18:45:00+01:00"})),
            ev(json!({"art":"ende","sitzung":"A","t":"2026-10-29T18:47:30+01:00"})),
        ];
        assert_eq!(lernzeit_am(&events, jetzt), Duration::seconds(17 * 60 + 30));
    }

    /// `tutor_beleg` carries `sitzung` like every session event, so a conversation outside the
    /// app counts by the gaps between its pieces of evidence, without `tutor_start`.
    #[test]
    fn evidence_of_the_tutor_counts_like_a_session() {
        let jetzt = t("2026-10-29T20:00:00+01:00");
        let beleg = |t: &str| ev(json!({"art":"tutor_beleg","sitzung":"T","t":t}));
        let events = vec![
            beleg("2026-10-29T18:00:00+01:00"),
            beleg("2026-10-29T18:04:00+01:00"),
            beleg("2026-10-29T18:07:00+01:00"),
        ];
        assert_eq!(lernzeit_am(&events, jetzt), Duration::minutes(7));
    }

    #[test]
    fn only_today_counts_and_build_sessions_do_not() {
        let jetzt = t("2026-10-29T09:00:00+01:00");
        let events = vec![
            // yesterday
            ev(json!({"art":"start","modus":"lern","sitzung":"G","t":"2026-10-28T20:00:00+01:00"})),
            ev(json!({"art":"ende","sitzung":"G","t":"2026-10-28T20:30:00+01:00"})),
            // a build session today
            ev(json!({"art":"start","modus":"bau","sitzung":"B","t":"2026-10-29T08:00:00+01:00"})),
            ev(json!({"art":"ende","sitzung":"B","t":"2026-10-29T08:08:00+01:00"})),
            // a mock exam today, grouped by `probe`
            ev(json!({"art":"probe_start","probe":"P","t":"2026-10-29T08:10:00+01:00"})),
            ev(json!({"art":"probe_abgabe","probe":"P","t":"2026-10-29T08:16:00+01:00"})),
            // no session at all: ignored
            ev(json!({"art":"checkout","t":"2026-10-29T08:20:00+01:00"})),
            // in the future (another device's clock): ignored
            ev(json!({"art":"start","sitzung":"Z","t":"2026-10-29T10:00:00+01:00"})),
        ];
        // the handed-in mock exam counts its 6 minutes and nothing after `probe_abgabe`
        assert_eq!(lernzeit_am(&events, jetzt), Duration::minutes(6));
        // also right after the hand-in: nothing grows
        assert_eq!(
            lernzeit_am(&events, t("2026-10-29T08:19:00+01:00")),
            Duration::minutes(6)
        );
    }

    #[test]
    fn sessions_at_the_same_time_count_once() {
        // a lesson from 18:00 to 18:30 and, beside it, a tutor session from 18:10 to 18:20
        let mut events: Vec<_> = (0..=6)
            .map(|i| ev(json!({"art":"schritt","sitzung":"L","t":format!("2026-10-29T18:{:02}:00+01:00", i * 5)})))
            .collect();
        events.push(ev(
            json!({"art":"ende","sitzung":"L","t":"2026-10-29T18:30:00+01:00"}),
        ));
        events.push(ev(
            json!({"art":"tutor_start","sitzung":"T","t":"2026-10-29T18:10:00+01:00"}),
        ));
        events.push(ev(
            json!({"art":"tutor_ende","sitzung":"T","t":"2026-10-29T18:20:00+01:00"}),
        ));
        // a session reaching past the lesson adds only the part after 18:30
        events.push(ev(
            json!({"art":"tutor_start","sitzung":"U","t":"2026-10-29T18:25:00+01:00"}),
        ));
        events.push(ev(
            json!({"art":"tutor_ende","sitzung":"U","t":"2026-10-29T18:34:00+01:00"}),
        ));
        assert_eq!(
            lernzeit_am(&events, t("2026-10-29T20:00:00+01:00")),
            Duration::minutes(34)
        );
    }

    #[test]
    fn an_open_session_grows_only_while_it_is_fresh() {
        let events = vec![
            ev(json!({"art":"start","modus":"lern","sitzung":"A","t":"2026-10-29T18:00:00+01:00"})),
            ev(json!({"art":"schritt","sitzung":"A","t":"2026-10-29T18:03:00+01:00"})),
        ];
        let um = |s| lernzeit_am(&events, t(s));
        assert_eq!(um("2026-10-29T18:05:00+01:00"), Duration::minutes(5));
        assert_eq!(um("2026-10-29T18:13:00+01:00"), Duration::minutes(13));
        // more than 10 minutes without an event: the lesson was left (crash, window open)
        // and only the time up to its last event counts
        assert_eq!(um("2026-10-29T18:14:00+01:00"), Duration::minutes(3));
        assert_eq!(um("2026-10-29T23:00:00+01:00"), Duration::minutes(3));
    }

    #[test]
    fn question_rounds_without_an_end_add_no_phantom_minutes() {
        // question sessions have no end event; three rounds in the evening
        let mut events = Vec::new();
        for (s, von, bis) in [
            ("Q1", "17:00", "17:04"),
            ("Q2", "18:00", "18:05"),
            ("Q3", "19:00", "19:02"),
        ] {
            events.push(ev(json!({"art":"frage_gestellt","sitzung":s,"t":format!("2026-10-29T{von}:00+01:00")})));
            events.push(ev(json!({"art":"frage_beantwortet","sitzung":s,"t":format!("2026-10-29T{bis}:00+01:00")})));
        }
        assert_eq!(
            lernzeit_am(&events, t("2026-10-29T22:00:00+01:00")),
            Duration::minutes(11)
        );
    }

    #[test]
    fn a_left_lesson_counts_up_to_its_last_event() {
        // lesson aborted by closing the app: no `ende`, last event `verlassen`
        let events = vec![
            ev(json!({"art":"start","modus":"lern","sitzung":"L","t":"2026-10-29T10:00:00+01:00"})),
            ev(json!({"art":"versuch","sitzung":"L","t":"2026-10-29T10:07:00+01:00"})),
            ev(json!({"art":"verlassen","sitzung":"L","t":"2026-10-29T10:08:00+01:00"})),
        ];
        assert_eq!(
            lernzeit_am(&events, t("2026-10-29T23:59:00+01:00")),
            Duration::minutes(8)
        );
    }

    #[test]
    fn the_day_of_an_event_is_taken_in_its_own_offset() {
        // 25. 10. 2026, end of daylight saving time: 00:30 summer time belongs to the 25th,
        // although it is 23:30 on the 24th in winter time
        let events = vec![
            ev(json!({"art":"start","sitzung":"S","t":"2026-10-25T00:30:00+02:00"})),
            ev(json!({"art":"ende","sitzung":"S","t":"2026-10-25T00:36:00+02:00"})),
        ];
        assert_eq!(
            lernzeit_am(&events, t("2026-10-25T09:00:00+01:00")),
            Duration::minutes(6)
        );
        assert_eq!(
            lernzeit_am(&events, t("2026-10-24T23:50:00+01:00")),
            Duration::zero(),
            "and not to the 24th"
        );
    }

    #[test]
    fn breaks_do_not_count_as_learning() {
        let events = vec![
            ev(json!({"art":"start","sitzung":"A","t":"2026-10-29T18:00:00+01:00"})),
            ev(json!({"art":"versuch","sitzung":"A","t":"2026-10-29T18:25:00+01:00"})),
            // a 5-minute break inside the next gap of 8 minutes
            ev(
                json!({"art":"lernpause","von":"2026-10-29T18:26:00+01:00","bis":"2026-10-29T18:31:00+01:00","t":"2026-10-29T18:31:00+01:00"}),
            ),
            ev(json!({"art":"versuch","sitzung":"A","t":"2026-10-29T18:33:00+01:00"})),
            ev(json!({"art":"ende","sitzung":"A","t":"2026-10-29T18:34:00+01:00"})),
        ];
        // 10 of the first 25 minutes (capped), 3 of the 8, and the last minute
        assert_eq!(
            lernzeit_am(&events, t("2026-10-29T20:00:00+01:00")),
            Duration::minutes(14)
        );
    }

    #[test]
    fn a_break_comes_off_a_gap_before_the_cap_and_off_an_open_session() {
        let events = vec![
            ev(json!({"art":"start","sitzung":"A","t":"2026-10-29T18:00:00+01:00"})),
            ev(
                json!({"art":"lernpause","von":"2026-10-29T18:01:00+01:00","bis":"2026-10-29T18:06:00+01:00"}),
            ),
            ev(json!({"art":"versuch","sitzung":"A","t":"2026-10-29T18:12:00+01:00"})),
            ev(
                json!({"art":"lernpause","von":"2026-10-29T18:13:00+01:00","bis":"2026-10-29T18:15:00+01:00"}),
            ),
        ];
        // 12 minutes with a break of 5 are 7 of learning, not 10 minus 5; then 4 with a break of 2
        assert_eq!(
            lernzeit_am(&events, t("2026-10-29T18:16:00+01:00")),
            Duration::minutes(9)
        );
        // A broken break is ignored like any broken line.
        let mut kaputt = events[..1].to_vec();
        kaputt.push(ev(json!({"art":"lernpause","von":"gestern"})));
        kaputt.push(ev(
            json!({"art":"ende","sitzung":"A","t":"2026-10-29T18:02:00+01:00"}),
        ));
        assert_eq!(
            lernzeit_am(&kaputt, t("2026-10-29T20:00:00+01:00")),
            Duration::minutes(2)
        );
    }

    #[test]
    fn a_logged_break_reaches_the_time_of_today() {
        let (_dir, v) = vault();
        v.set_device("pc").unwrap();
        let dir = v.path("sitzungen");
        for (art, zeit) in [("start", "18:00:00"), ("ende", "18:09:00")] {
            log::append(
                &dir,
                "pc",
                ev(json!({"art": art, "modus": "lern", "sitzung": "S",
                          "t": format!("2026-10-29T{zeit}+01:00")})),
            )
            .unwrap();
        }
        lernpause_merken(
            &v,
            t("2026-10-29T18:02:00+01:00"),
            t("2026-10-29T18:07:00+01:00"),
        )
        .unwrap();
        let h = lernzeit_heute(&v, t("2026-10-29T19:00:00+01:00")).unwrap();
        assert_eq!(h.minuten, 4);
    }

    #[test]
    fn a_break_without_a_device_name_is_refused() {
        let (_dir, v) = vault();
        let jetzt = t("2026-10-29T19:00:00+01:00");
        assert!(lernpause_merken(&v, jetzt, jetzt).is_err());
    }

    #[test]
    fn pomodoro_defaults_roundtrip_and_keep_the_daily_limit() {
        let (dir, v) = vault();
        assert_eq!(
            pomodoro(&v),
            PomodoroLaengen {
                an: true,
                arbeit_min: 25,
                pause_min: 5,
            }
        );
        setze_tagesgrenze(&v, Some(90)).unwrap();
        let neu = PomodoroLaengen {
            an: true,
            arbeit_min: 50,
            pause_min: 10,
        };
        setze_pomodoro(&v, neu).unwrap();
        assert_eq!(pomodoro(&v), neu);
        assert_eq!(tagesgrenze(&v), Some(90));
        // Switch breaks off with `an: false` while keeping the work phase.
        let aus = PomodoroLaengen {
            an: false,
            arbeit_min: 50,
            pause_min: 10,
        };
        setze_pomodoro(&v, aus).unwrap();
        assert_eq!(pomodoro(&v), aus);
        // Out of range is refused and changes nothing (0 is not allowed when setting).
        for (arbeit_min, pause_min) in [(0, 5), (241, 5), (25, 0), (25, 61)] {
            let l = PomodoroLaengen {
                an: true,
                arbeit_min,
                pause_min,
            };
            assert!(setze_pomodoro(&v, l).is_err(), "{l:?}");
        }
        assert_eq!(pomodoro(&v), aus);
        // Legacy files without pomodoro_an: 0 means breaks were turned off.
        std::fs::write(dir.path().join(DATEI), r#"{"pomodoro_arbeit_min": 0}"#).unwrap();
        assert_eq!(
            pomodoro(&v),
            PomodoroLaengen {
                an: false,
                arbeit_min: 25,
                pause_min: 5,
            }
        );
        // Legacy file with custom work time and no pomodoro_an defaults to an: true.
        std::fs::write(dir.path().join(DATEI), r#"{"pomodoro_arbeit_min": 40}"#).unwrap();
        assert_eq!(
            pomodoro(&v),
            PomodoroLaengen {
                an: true,
                arbeit_min: 40,
                pause_min: 5,
            }
        );
        std::fs::write(
            dir.path().join(DATEI),
            r#"{"pomodoro_an": "ja", "pomodoro_arbeit_min": 999, "pomodoro_pause_min": "fünf"}"#,
        )
        .unwrap();
        assert_eq!(
            pomodoro(&v),
            PomodoroLaengen {
                an: true,
                arbeit_min: 25,
                pause_min: 5,
            }
        );
    }

    #[test]
    fn lernzeit_heute_reads_the_logs_and_the_limit() {
        let (_dir, v) = vault();
        let jetzt = t("2026-10-29T19:00:00+01:00");
        let leer = lernzeit_heute(&v, jetzt).unwrap();
        assert_eq!(
            leer,
            LernzeitHeute {
                minuten: 0,
                grenze_min: None,
                erreicht: false
            }
        );
        let dir = v.path("sitzungen");
        for (art, zeit) in [("start", "18:00:00"), ("ende", "18:09:59")] {
            log::append(
                &dir,
                "pc",
                ev(json!({"art": art, "modus": "lern", "sitzung": "S",
                          "t": format!("2026-10-29T{zeit}+01:00")})),
            )
            .unwrap();
        }
        setze_tagesgrenze(&v, Some(10)).unwrap();
        let h = lernzeit_heute(&v, jetzt).unwrap();
        assert_eq!((h.minuten, h.grenze_min, h.erreicht), (9, Some(10), false));
        setze_tagesgrenze(&v, Some(9)).unwrap();
        assert!(lernzeit_heute(&v, jetzt).unwrap().erreicht);
    }

    #[test]
    fn concurrent_settings_updates_keep_all_keys() {
        let (_dir, v) = vault();
        let barriere = std::sync::Arc::new(std::sync::Barrier::new(5));
        let root = v.root().to_path_buf();
        let spawn = |f: fn(&Vault) -> Result<()>| {
            let r = root.clone();
            let b = std::sync::Arc::clone(&barriere);
            std::thread::spawn(move || {
                let v = Vault::open(&r).unwrap();
                b.wait();
                for _ in 0..10 {
                    f(&v).unwrap();
                }
            })
        };
        let handles = [
            spawn(|v| setze_tagesgrenze(v, Some(75))),
            spawn(|v| setze_grenze_je_tag(v, Weekday::Mon, Some(40))),
            spawn(|v| {
                setze_karten_grenzen(
                    v,
                    KartenGrenzen {
                        minuten: 30,
                        neue: 12,
                        mc_richtig: 3,
                    },
                )
            }),
            spawn(|v| {
                setze_pomodoro(
                    v,
                    PomodoroLaengen {
                        an: false,
                        arbeit_min: 45,
                        pause_min: 10,
                    },
                )
            }),
            spawn(|v| {
                crate::stufen::setze_behaltensraten(
                    v,
                    crate::stufen::Behaltensraten {
                        muss: 0.95,
                        behalten: 0.85,
                        nicht_vergessen: 0.75,
                    },
                )
            }),
        ];
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(tagesgrenze(&v), Some(75));
        assert_eq!(grenze_je_tag(&v)[0], Some(40));
        assert_eq!(
            karten_grenzen(&v),
            KartenGrenzen {
                minuten: 30,
                neue: 12,
                mc_richtig: 3,
            }
        );
        assert_eq!(
            pomodoro(&v),
            PomodoroLaengen {
                an: false,
                arbeit_min: 45,
                pause_min: 10,
            }
        );
        assert_eq!(
            crate::stufen::behaltensraten(&v),
            crate::stufen::Behaltensraten {
                muss: 0.95,
                behalten: 0.85,
                nicht_vergessen: 0.75,
            }
        );
    }
}
