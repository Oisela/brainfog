//! Weather and calendar on "Heute": what comes from outside the vault.
//!
//! Both are off until the learner sets them, and both stay on this device: settings, the last
//! answers and the copy of the calendar live in `.lern/`, which Git, the backups and the MCP
//! bridge never see. The calendar address can carry a private token, so it leaves this module
//! only as a [`KalenderQuelle`] for the one who fetches it; nothing shown or logged contains it.
//!
//! The core does no network: it says what is due ([`faellig`]), the shell fetches and hands the
//! answer back ([`wetter_merken`], [`kalender_merken`]). [`stand`] reads only local files, so
//! "Heute" never waits for the network, and a failed call leaves the last good answer in place.

use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Duration, FixedOffset, NaiveDateTime, Timelike};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::atomic::{write_atomic, write_json};
use crate::error::{io, Result};
use crate::kalender::{self, KalenderTermin};
use crate::vault::LOCAL_DIR;
use crate::Vault;

const DATEI_EINSTELLUNG: &str = "heute.json";
const DATEI_ZWISCHENSTAND: &str = "heute-stand.json";
const DATEI_KALENDER: &str = "heute-kalender.ics";
const DATEI_SPERRE: &str = "heute.lock";

/// Largest answer that is taken in; a calendar of many years stays far below it.
pub const MAX_ANTWORT_BYTES: usize = 5 * 1024 * 1024;
const WETTER_GILT_MIN: i64 = 30;
const KALENDER_GILT_MIN: i64 = 60;
/// After a failed call the next try waits this long, however often "Heute" opens.
const NEUER_VERSUCH_MIN: i64 = 10;
/// Older weather says nothing about today. A calendar stays useful, its dates do not change.
const WETTER_HOECHSTENS_TAGE: u32 = 1;
/// "Heute" names three coming hours, this many apart.
const STUNDEN_ANZAHL: usize = 3;
const STUNDEN_ABSTAND: usize = 3;

/// A place with its coordinates; the name comes from the geocoding service.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ort {
    pub name: String,
    pub breite: f64,
    pub laenge: f64,
}

/// Where the calendar comes from. Holds the secret: it is written to `.lern/` only, its `Debug`
/// prints nothing of it, and the web view only ever gets [`AussenEinstellung`].
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KalenderQuelle {
    Adresse(String),
    Datei(PathBuf),
}

impl fmt::Debug for KalenderQuelle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            KalenderQuelle::Adresse(_) => "KalenderQuelle::Adresse(..)",
            KalenderQuelle::Datei(_) => "KalenderQuelle::Datei(..)",
        })
    }
}

/// What the settings show: the address itself never goes back to the web view.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KalenderArt.ts"))]
pub enum KalenderArt {
    Adresse,
    Datei,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AussenEinstellung.ts"))]
pub struct AussenEinstellung {
    pub wetter_ort: Option<String>,
    pub kalender: Option<KalenderArt>,
}

/// What the sky on "Heute" shows: every weather code falls into one of these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WetterArt.ts"))]
pub enum WetterArt {
    Klar,
    Wolken,
    Regen,
    Schnee,
    Nebel,
}

/// The temperature at a coming hour; `uhr` is the hour on the learner's clock.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WetterStunde.ts"))]
pub struct WetterStunde {
    pub uhr: u32,
    pub grad: i32,
}

/// One line about the weather. `stand_tage` is the age of the answer in calendar days. `stunden`
/// is empty for an answer from before they were asked for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wetter.ts"))]
pub struct Wetter {
    pub grad: i32,
    pub text: String,
    pub art: WetterArt,
    pub tief: Option<i32>,
    pub hoch: Option<i32>,
    pub stunden: Vec<WetterStunde>,
    pub stand_tage: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KalenderTag.ts"))]
pub struct KalenderTag {
    pub termine: Vec<KalenderTermin>,
    pub stand_tage: u32,
}

/// Weather and the appointments of today; `None` where nothing is set or known yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AussenStand.ts"))]
pub struct AussenStand {
    pub wetter: Option<Wetter>,
    pub kalender: Option<KalenderTag>,
}

/// What the shell should fetch now. Empty without settings, so no request leaves the device.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Faellig {
    pub wetter: Option<(Ort, String)>,
    pub kalender: Option<KalenderQuelle>,
}

#[derive(Default, Serialize, Deserialize)]
struct Einstellungen {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    wetter: Option<Ort>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kalender: Option<KalenderQuelle>,
    #[serde(flatten)]
    weitere: BTreeMap<String, Value>,
}

#[derive(Clone, Serialize, Deserialize)]
struct WetterStand {
    abgerufen: String,
    grad: i32,
    code: u32,
    tief: Option<i32>,
    hoch: Option<i32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    stunden: Vec<StundenStand>,
}

#[derive(Clone, Serialize, Deserialize)]
struct StundenStand {
    zeit: String,
    grad: i32,
}

#[derive(Default, Serialize, Deserialize)]
struct Zwischenstand {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    wetter: Option<WetterStand>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    wetter_versuch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kalender_abgerufen: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kalender_versuch: Option<String>,
}

pub(crate) fn pfad(vault: &Vault, datei: &str) -> PathBuf {
    vault.root().join(LOCAL_DIR).join(datei)
}

/// A missing or broken file is empty: it may switch these fields off, never stop the app.
pub(crate) fn lies_json<T: Default + for<'a> Deserialize<'a>>(pfad: &Path) -> T {
    lies_json_zum_aendern(pfad).unwrap_or_default()
}

/// [`lies_json`] for a setter: a file that is there but cannot be read (no rights, a scanner
/// holding it) is an error, or writing back would drop the other fields.
fn lies_json_zum_aendern<T: Default + for<'a> Deserialize<'a>>(pfad: &Path) -> Result<T> {
    match std::fs::read(pfad) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(io(pfad)(e)),
    }
}

pub(crate) fn entferne(pfad: &Path) -> Result<()> {
    match crate::atomic::remove_file(pfad) {
        Err(crate::Error::Io { source, .. }) if source.kind() == std::io::ErrorKind::NotFound => {
            Ok(())
        }
        other => other,
    }
}

fn einstellungen(vault: &Vault) -> Einstellungen {
    lies_json(&pfad(vault, DATEI_EINSTELLUNG))
}

fn zwischenstand(vault: &Vault) -> Zwischenstand {
    lies_json(&pfad(vault, DATEI_ZWISCHENSTAND))
}

/// What the settings page may know.
pub fn einstellung(vault: &Vault) -> AussenEinstellung {
    let e = einstellungen(vault);
    AussenEinstellung {
        wetter_ort: e.wetter.map(|o| o.name),
        kalender: e.kalender.map(|k| match k {
            KalenderQuelle::Adresse(_) => KalenderArt::Adresse,
            KalenderQuelle::Datei(_) => KalenderArt::Datei,
        }),
    }
}

fn sperre(vault: &Vault) -> Result<crate::bruecke::SchreibSperre> {
    crate::bruecke::sperre_an(&pfad(vault, DATEI_SPERRE), crate::bruecke::SPERRE_WARTEN)
}

/// Sets the place or, with `None`, switches the weather off; the old answer goes with it.
pub fn ort_setzen(vault: &Vault, ort: Option<Ort>) -> Result<()> {
    let _sperre = sperre(vault)?;
    let mut e: Einstellungen = lies_json_zum_aendern(&pfad(vault, DATEI_EINSTELLUNG))?;
    e.wetter = ort;
    write_json(&pfad(vault, DATEI_EINSTELLUNG), &e)?;
    let mut z = zwischenstand(vault);
    z.wetter = None;
    z.wetter_versuch = None;
    write_json(&pfad(vault, DATEI_ZWISCHENSTAND), &z)
}

/// Sets the source or, with `None`, switches the calendar off. The copy of the old calendar is
/// deleted: it holds private appointments, and a new source must not show them.
pub fn kalender_setzen(vault: &Vault, quelle: Option<KalenderQuelle>) -> Result<()> {
    let _sperre = sperre(vault)?;
    let mut e: Einstellungen = lies_json_zum_aendern(&pfad(vault, DATEI_EINSTELLUNG))?;
    e.kalender = quelle;
    write_json(&pfad(vault, DATEI_EINSTELLUNG), &e)?;
    entferne(&pfad(vault, DATEI_KALENDER))?;
    let mut z = zwischenstand(vault);
    z.kalender_abgerufen = None;
    z.kalender_versuch = None;
    write_json(&pfad(vault, DATEI_ZWISCHENSTAND), &z)
}

fn dateipfad_aus_eingabe<'a>(text: &'a str, klein: &str) -> &'a str {
    let pfad = if klein.starts_with("file:///") {
        &text["file://".len()..]
    } else if klein.starts_with("file://localhost/") {
        &text["file://localhost".len()..]
    } else {
        return text;
    };
    // Windows `file:///C:/...` carries a leading `/` before the drive letter; Unix needs it.
    let ohne = &pfad[1..];
    let laufwerk = ohne.len() >= 3
        && ohne.as_bytes()[0].is_ascii_alphabetic()
        && ohne.as_bytes()[1] == b':'
        && matches!(ohne.as_bytes()[2], b'/' | b'\\');
    if laufwerk {
        ohne
    } else {
        pfad
    }
}

/// Reads what the learner typed. An address only over https: it is a secret, and on plain http
/// everyone on the line reads it. `webcal` is https in the links calendars hand out. The message
/// is meant for the learner and never repeats the input.
pub fn kalender_quelle(eingabe: &str) -> std::result::Result<KalenderQuelle, &'static str> {
    let text = eingabe.trim().trim_matches('"').trim();
    let klein = text.to_ascii_lowercase();
    if let Some(rest) = ["webcal://", "webcals://"]
        .iter()
        .find_map(|s| klein.starts_with(s).then(|| &text[s.len()..]))
    {
        return Ok(KalenderQuelle::Adresse(format!("https://{rest}")));
    }
    if klein.starts_with("https://") && text.len() > "https://".len() {
        return Ok(KalenderQuelle::Adresse(text.to_string()));
    }
    if klein.starts_with("http://") {
        return Err("Das geht nur mit einer https-Adresse: Die Adresse ist geheim.");
    }
    let datei = dateipfad_aus_eingabe(text, &klein);
    if !datei.contains("://") && Path::new(datei).is_absolute() && Path::new(datei).is_file() {
        return Ok(KalenderQuelle::Datei(PathBuf::from(datei)));
    }
    Err("Das ist weder eine https-Adresse noch eine vorhandene Datei.")
}

/// Percent-encoding for a query value. Only unreserved bytes stay.
pub(crate) fn prozent(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Search for a place at Open-Meteo, which needs no key. Called only when the learner sets one.
pub fn ort_url(name: &str) -> String {
    format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=de&format=json",
        prozent(name.trim())
    )
}

pub fn ort_aus_antwort(antwort: &str) -> Option<Ort> {
    let wert: Value = serde_json::from_str(antwort).ok()?;
    let treffer = wert.get("results")?.get(0)?;
    let text = |k: &str| {
        treffer
            .get(k)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    };
    let name = match text("country") {
        Some(land) => format!("{}, {land}", text("name")?),
        None => text("name")?.to_string(),
    };
    Some(Ort {
        name,
        breite: treffer.get("latitude")?.as_f64()?,
        laenge: treffer.get("longitude")?.as_f64()?,
    })
}

/// Current weather, today's range and the hours ahead; two days, so the evening still has three.
/// Two decimals are about a kilometer: enough for the weather, and no sharper a position than it
/// needs.
pub fn wetter_url(ort: &Ort) -> String {
    format!(
        "https://api.open-meteo.com/v1/forecast?latitude={:.2}&longitude={:.2}\
         &current=temperature_2m,weather_code&hourly=temperature_2m\
         &daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=2",
        ort.breite, ort.laenge
    )
}

fn runde(wert: &Value) -> Option<i32> {
    wert.as_f64().map(|x| x.round() as i32)
}

/// The hours as times with their offset: the answer counts in the clock of the place, which need
/// not be the learner's. An answer without them is still good for the rest.
fn stunden_aus_antwort(wert: &Value) -> Vec<StundenStand> {
    let offset = wert
        .get("utc_offset_seconds")
        .and_then(Value::as_i64)
        .and_then(|s| i32::try_from(s).ok())
        .and_then(FixedOffset::east_opt);
    let reihe = |k: &str| wert.get("hourly")?.get(k)?.as_array();
    let (Some(offset), Some(zeiten), Some(grade)) =
        (offset, reihe("time"), reihe("temperature_2m"))
    else {
        return Vec::new();
    };
    zeiten
        .iter()
        .zip(grade)
        .filter_map(|(z, g)| {
            let zeit = NaiveDateTime::parse_from_str(z.as_str()?, "%Y-%m-%dT%H:%M").ok()?;
            Some(StundenStand {
                zeit: zeit.and_local_timezone(offset).single()?.to_rfc3339(),
                grad: runde(g)?,
            })
        })
        .collect()
}

fn wetter_aus_antwort(antwort: &str, abgerufen: String) -> Option<WetterStand> {
    let wert: Value = serde_json::from_str(antwort).ok()?;
    let jetzt = wert.get("current")?;
    let tag = |k: &str| wert.get("daily")?.get(k)?.get(0).and_then(runde);
    Some(WetterStand {
        abgerufen,
        grad: runde(jetzt.get("temperature_2m")?)?,
        code: u32::try_from(jetzt.get("weather_code")?.as_u64()?).ok()?,
        tief: tag("temperature_2m_min"),
        hoch: tag("temperature_2m_max"),
        stunden: stunden_aus_antwort(&wert),
    })
}

/// The sky for a WMO code. Thunder and freezing rain rain; a code unknown to this list is a
/// cloudy day, which claims the least.
fn wetter_art(code: u32) -> WetterArt {
    match code {
        0 | 1 => WetterArt::Klar,
        45 | 48 => WetterArt::Nebel,
        51..=67 | 80..=82 | 95..=99 => WetterArt::Regen,
        71..=77 | 85 | 86 => WetterArt::Schnee,
        _ => WetterArt::Wolken,
    }
}

/// WMO weather codes, as Open-Meteo reports them.
fn wetter_text(code: u32) -> &'static str {
    match code {
        0 => "klar",
        1 => "fast klar",
        2 => "teils bewölkt",
        3 => "bewölkt",
        45 | 48 => "Nebel",
        51 | 53 | 55 => "Nieseln",
        56 | 57 => "gefrierendes Nieseln",
        61 | 63 | 80 | 81 => "Regen",
        65 | 82 => "starker Regen",
        66 | 67 => "gefrierender Regen",
        71 | 73 | 77 | 85 => "Schnee",
        75 | 86 => "starker Schnee",
        95 => "Gewitter",
        96 | 99 => "Gewitter mit Hagel",
        _ => "wechselhaft",
    }
}

fn zeit(text: &str) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(text).ok()
}

/// The next full hour and two more, from whatever the last answer knows.
fn kommende_stunden(stunden: &[StundenStand], jetzt: DateTime<FixedOffset>) -> Vec<WetterStunde> {
    stunden
        .iter()
        .filter_map(|s| Some((zeit(&s.zeit)?, s.grad)))
        .filter(|(t, _)| *t > jetzt)
        .step_by(STUNDEN_ABSTAND)
        .take(STUNDEN_ANZAHL)
        .map(|(t, grad)| WetterStunde {
            uhr: t.with_timezone(&jetzt.timezone()).hour(),
            grad,
        })
        .collect()
}

/// The last time lies at most `minuten` back. A time in the future (another clock) is not fresh.
pub(crate) fn frisch(zeitpunkt: Option<&str>, jetzt: DateTime<FixedOffset>, minuten: i64) -> bool {
    zeitpunkt.and_then(zeit).is_some_and(|t| {
        let alter = jetzt - t;
        alter >= Duration::zero() && alter < Duration::minutes(minuten)
    })
}

fn alter_tage(zeitpunkt: &str, jetzt: DateTime<FixedOffset>) -> Option<u32> {
    let tage = (jetzt.date_naive() - zeit(zeitpunkt)?.date_naive()).num_days();
    Some(u32::try_from(tage).unwrap_or(0))
}

/// What is to fetch at `jetzt`. A file is local and cheap, it is read every time.
pub fn faellig(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Faellig {
    let e = einstellungen(vault);
    let z = zwischenstand(vault);
    let wetter_frisch = frisch(
        z.wetter.as_ref().map(|w| w.abgerufen.as_str()),
        jetzt,
        WETTER_GILT_MIN,
    ) || frisch(z.wetter_versuch.as_deref(), jetzt, NEUER_VERSUCH_MIN);
    let kalender_frisch = frisch(z.kalender_abgerufen.as_deref(), jetzt, KALENDER_GILT_MIN)
        || frisch(z.kalender_versuch.as_deref(), jetzt, NEUER_VERSUCH_MIN);
    Faellig {
        wetter: e
            .wetter
            .filter(|_| !wetter_frisch)
            .map(|o| (o.clone(), wetter_url(&o))),
        kalender: e
            .kalender
            .filter(|k| matches!(k, KalenderQuelle::Datei(_)) || !kalender_frisch),
    }
}

/// Takes the answer of a weather call; `None` is a failed one and leaves the last good answer.
/// An answer for a place that was changed in the meantime is dropped.
pub fn wetter_merken(
    vault: &Vault,
    ort: &Ort,
    jetzt: DateTime<FixedOffset>,
    antwort: Option<&str>,
) -> Result<()> {
    let _sperre = sperre(vault)?;
    if einstellungen(vault).wetter.as_ref() != Some(ort) {
        return Ok(());
    }
    let mut z = zwischenstand(vault);
    z.wetter_versuch = Some(jetzt.to_rfc3339());
    if let Some(neu) = antwort.and_then(|a| wetter_aus_antwort(a, jetzt.to_rfc3339())) {
        z.wetter = Some(neu);
    }
    write_json(&pfad(vault, DATEI_ZWISCHENSTAND), &z)
}

/// Takes the calendar. Only something that is one replaces the copy: a login page with status
/// 200 must not empty the day. An answer for a source that was changed or removed in the
/// meantime is dropped, so nothing of it stays behind.
pub fn kalender_merken(
    vault: &Vault,
    quelle: &KalenderQuelle,
    jetzt: DateTime<FixedOffset>,
    antwort: Option<&[u8]>,
) -> Result<()> {
    let _sperre = sperre(vault)?;
    if einstellungen(vault).kalender.as_ref() != Some(quelle) {
        return Ok(());
    }
    let mut z = zwischenstand(vault);
    z.kalender_versuch = Some(jetzt.to_rfc3339());
    if let Some(bytes) = antwort.filter(|b| ist_kalender(b)) {
        write_atomic(&pfad(vault, DATEI_KALENDER), bytes)?;
        z.kalender_abgerufen = Some(jetzt.to_rfc3339());
    }
    write_json(&pfad(vault, DATEI_ZWISCHENSTAND), &z)
}

fn ist_kalender(bytes: &[u8]) -> bool {
    const ANFANG: &[u8] = b"BEGIN:VCALENDAR";
    bytes.len() <= MAX_ANTWORT_BYTES
        && bytes
            .windows(ANFANG.len())
            .take(4096)
            .any(|w| w.eq_ignore_ascii_case(ANFANG))
}

/// The last known state, from local files only.
pub fn stand(vault: &Vault, jetzt: DateTime<FixedOffset>) -> AussenStand {
    let e = einstellungen(vault);
    let z = zwischenstand(vault);
    let wetter = e.wetter.as_ref().and(z.wetter.as_ref()).and_then(|w| {
        let stand_tage = alter_tage(&w.abgerufen, jetzt)?;
        (stand_tage <= WETTER_HOECHSTENS_TAGE).then(|| Wetter {
            grad: w.grad,
            text: wetter_text(w.code).to_string(),
            art: wetter_art(w.code),
            tief: w.tief,
            hoch: w.hoch,
            stunden: kommende_stunden(&w.stunden, jetzt),
            stand_tage,
        })
    });
    let kalender = e.kalender.as_ref().and_then(|_| {
        let stand_tage = alter_tage(z.kalender_abgerufen.as_deref()?, jetzt)?;
        let bytes = std::fs::read(pfad(vault, DATEI_KALENDER)).ok()?;
        Some(KalenderTag {
            termine: kalender::termine_am(&String::from_utf8_lossy(&bytes), jetzt),
            stand_tage,
        })
    });
    AussenStand { wetter, kalender }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GEHEIM: &str = "https://kalender.example/ical/geheim-token-123/basic.ics";
    const WETTER: &str = r#"{"current":{"temperature_2m":11.6,"weather_code":3},
        "daily":{"temperature_2m_max":[14.2],"temperature_2m_min":[7.9]}}"#;
    const ICS: &str = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Vorlesung\r\n\
        DTSTART:20261102T101500\r\nDTEND:20261102T114500\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    fn um(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn jetzt() -> DateTime<FixedOffset> {
        um("2026-11-02T09:00:00+01:00")
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn berlin() -> Ort {
        Ort {
            name: "Berlin, Deutschland".into(),
            breite: 52.52437,
            laenge: 13.41053,
        }
    }

    fn geheim() -> KalenderQuelle {
        KalenderQuelle::Adresse(GEHEIM.into())
    }

    /// Every file of the vault outside `.lern/` and `.git/` with its content.
    fn ausserhalb(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        fn gehe(ordner: &Path, out: &mut Vec<(PathBuf, Vec<u8>)>) {
            for e in std::fs::read_dir(ordner).unwrap() {
                let p = e.unwrap().path();
                if p.ends_with(LOCAL_DIR) || p.ends_with(".git") {
                    continue;
                }
                if p.is_dir() {
                    gehe(&p, out);
                } else {
                    out.push((p.clone(), std::fs::read(&p).unwrap()));
                }
            }
        }
        let mut out = Vec::new();
        gehe(dir, &mut out);
        out.sort();
        out
    }

    #[test]
    fn off_by_default_nothing_is_due_and_nothing_shows() {
        let (dir, v) = vault();
        assert_eq!(faellig(&v, jetzt()), Faellig::default());
        assert_eq!(
            stand(&v, jetzt()),
            AussenStand {
                wetter: None,
                kalender: None
            }
        );
        assert_eq!(
            einstellung(&v),
            AussenEinstellung {
                wetter_ort: None,
                kalender: None
            }
        );
        assert!(!dir.path().join(".lern").join(DATEI_EINSTELLUNG).exists());
    }

    #[test]
    fn a_broken_settings_file_only_switches_the_fields_off() {
        let (dir, v) = vault();
        std::fs::create_dir_all(dir.path().join(".lern")).unwrap();
        std::fs::write(dir.path().join(".lern").join(DATEI_EINSTELLUNG), "{kaputt").unwrap();
        assert_eq!(faellig(&v, jetzt()), Faellig::default());
        assert!(Vault::open(dir.path()).is_ok());
        ort_setzen(&v, Some(berlin())).unwrap();
        assert_eq!(
            einstellung(&v).wetter_ort.as_deref(),
            Some("Berlin, Deutschland")
        );
    }

    /// A file that is there but cannot be read (no rights, a scanner holding it) is not empty:
    /// writing would lose the other setting.
    #[cfg(unix)]
    #[test]
    fn a_settings_file_that_cannot_be_read_is_not_overwritten() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, v) = vault();
        kalender_setzen(&v, Some(geheim())).unwrap();
        let datei = dir.path().join(".lern").join(DATEI_EINSTELLUNG);
        let vorher = std::fs::read(&datei).unwrap();
        std::fs::set_permissions(&datei, std::fs::Permissions::from_mode(0o200)).unwrap();
        if std::fs::read(&datei).is_ok() {
            return; // root reads anything; nothing to check here
        }
        assert!(ort_setzen(&v, Some(berlin())).is_err());
        assert!(kalender_setzen(&v, None).is_err());
        std::fs::set_permissions(&datei, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(std::fs::read(&datei).unwrap(), vorher);
    }

    #[test]
    fn the_calendar_address_stays_in_the_local_folder_and_never_goes_to_the_view() {
        let (dir, v) = vault();
        let vorher = ausserhalb(dir.path());
        kalender_setzen(&v, Some(geheim())).unwrap();
        kalender_merken(&v, &geheim(), jetzt(), Some(ICS.as_bytes())).unwrap();
        assert_eq!(ausserhalb(dir.path()), vorher, "nothing outside .lern/");
        assert!(std::fs::read_to_string(dir.path().join(".gitignore"))
            .unwrap()
            .contains(".lern/"));
        // What goes to the web view or into a log names no address.
        let sichtbar = serde_json::to_string(&(einstellung(&v), stand(&v, jetzt()))).unwrap();
        assert!(!sichtbar.contains("geheim"), "{sichtbar}");
        assert!(sichtbar.contains("\"adresse\""));
        let f = faellig(&v, um("2026-11-02T12:00:00+01:00"));
        assert!(!format!("{f:?}").contains("geheim"));
        assert!(!format!("{:?}", geheim()).contains("kalender.example"));
    }

    #[test]
    fn an_address_needs_https_and_a_path_must_exist() {
        assert_eq!(kalender_quelle(GEHEIM), Ok(geheim()));
        assert_eq!(
            kalender_quelle(" webcal://kalender.example/ical/x.ics "),
            Ok(KalenderQuelle::Adresse(
                "https://kalender.example/ical/x.ics".into()
            ))
        );
        for falsch in [
            "http://kalender.example/x.ics",
            "ftp://kalender.example/x.ics",
            "",
            "https://",
            "kalender.ics",
            "C:/gibt/es/nicht.ics",
        ] {
            let meldung = kalender_quelle(falsch).unwrap_err();
            assert!(!meldung.contains("kalender.example"), "{meldung}");
        }
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("k.ics");
        std::fs::write(&datei, ICS).unwrap();
        assert_eq!(
            kalender_quelle(&format!("\"{}\"", datei.display())),
            Ok(KalenderQuelle::Datei(datei.clone()))
        );
    }

    #[test]
    fn weather_is_due_when_set_and_stays_fresh_for_half_an_hour() {
        let (_d, v) = vault();
        ort_setzen(&v, Some(berlin())).unwrap();
        let (ort, url) = faellig(&v, jetzt()).wetter.unwrap();
        assert!(url.starts_with("https://api.open-meteo.com/v1/forecast?"));
        assert!(url.contains("latitude=52.52&longitude=13.41"), "{url}");
        wetter_merken(&v, &ort, jetzt(), Some(WETTER)).unwrap();
        assert_eq!(
            stand(&v, jetzt()).wetter,
            Some(Wetter {
                grad: 12,
                text: "bewölkt".into(),
                art: WetterArt::Wolken,
                tief: Some(8),
                hoch: Some(14),
                stunden: Vec::new(),
                stand_tage: 0,
            })
        );
        assert_eq!(faellig(&v, um("2026-11-02T09:29:00+01:00")).wetter, None);
        assert!(faellig(&v, um("2026-11-02T09:31:00+01:00"))
            .wetter
            .is_some());
    }

    #[test]
    fn a_failed_call_keeps_the_last_answer_and_waits_before_the_next_try() {
        let (_d, v) = vault();
        ort_setzen(&v, Some(berlin())).unwrap();
        wetter_merken(&v, &berlin(), jetzt(), Some(WETTER)).unwrap();
        let morgen = um("2026-11-03T08:00:00+01:00");
        for kaputt in [None, Some("<html>"), Some("{}")] {
            wetter_merken(&v, &berlin(), morgen, kaputt).unwrap();
            let w = stand(&v, morgen).wetter.unwrap();
            assert_eq!((w.grad, w.stand_tage), (12, 1), "yesterday's state");
        }
        assert_eq!(faellig(&v, um("2026-11-03T08:05:00+01:00")).wetter, None);
        assert!(faellig(&v, um("2026-11-03T08:11:00+01:00"))
            .wetter
            .is_some());
        // Older weather says nothing any more.
        assert_eq!(stand(&v, um("2026-11-04T08:00:00+01:00")).wetter, None);
    }

    #[test]
    fn calendar_comes_from_the_copy_also_on_the_next_day() {
        let (_d, v) = vault();
        kalender_setzen(&v, Some(geheim())).unwrap();
        assert_eq!(faellig(&v, jetzt()).kalender, Some(geheim()));
        assert_eq!(stand(&v, jetzt()).kalender, None, "not fetched yet");
        kalender_merken(
            &v,
            &geheim(),
            um("2026-11-01T20:00:00+01:00"),
            Some(ICS.as_bytes()),
        )
        .unwrap();
        let tag = stand(&v, jetzt()).kalender.unwrap();
        assert_eq!(tag.stand_tage, 1);
        assert_eq!(tag.termine[0].titel, "Vorlesung");
        assert_eq!(tag.termine[0].von.as_deref(), Some("10:15"));
    }

    #[test]
    fn something_that_is_no_calendar_does_not_replace_the_copy() {
        let (_d, v) = vault();
        kalender_setzen(&v, Some(geheim())).unwrap();
        kalender_merken(&v, &geheim(), jetzt(), Some(ICS.as_bytes())).unwrap();
        let spaeter = um("2026-11-02T10:30:00+01:00");
        kalender_merken(&v, &geheim(), spaeter, Some(b"<html>Bitte anmelden</html>")).unwrap();
        kalender_merken(&v, &geheim(), spaeter, None).unwrap();
        assert_eq!(stand(&v, spaeter).kalender.unwrap().termine.len(), 1);
        assert_eq!(faellig(&v, um("2026-11-02T10:35:00+01:00")).kalender, None);
    }

    #[test]
    fn a_file_is_read_every_time() {
        let (_d, v) = vault();
        let q = KalenderQuelle::Datei("C:/kalender.ics".into());
        kalender_setzen(&v, Some(q.clone())).unwrap();
        kalender_merken(&v, &q, jetzt(), Some(ICS.as_bytes())).unwrap();
        assert_eq!(faellig(&v, jetzt()).kalender, Some(q));
    }

    #[test]
    fn switching_off_removes_the_copy_and_a_late_answer_changes_nothing() {
        let (dir, v) = vault();
        kalender_setzen(&v, Some(geheim())).unwrap();
        kalender_merken(&v, &geheim(), jetzt(), Some(ICS.as_bytes())).unwrap();
        let kopie = dir.path().join(".lern").join(DATEI_KALENDER);
        assert!(kopie.exists());
        kalender_setzen(&v, None).unwrap();
        assert!(!kopie.exists());
        assert_eq!(stand(&v, jetzt()).kalender, None);
        let text = std::fs::read_to_string(dir.path().join(".lern").join(DATEI_EINSTELLUNG));
        assert!(!text.unwrap().contains("geheim"));

        kalender_merken(&v, &geheim(), jetzt(), Some(ICS.as_bytes())).unwrap();
        assert!(!kopie.exists(), "the answer came after switching off");

        ort_setzen(&v, Some(berlin())).unwrap();
        wetter_merken(&v, &berlin(), jetzt(), Some(WETTER)).unwrap();
        ort_setzen(&v, None).unwrap();
        assert_eq!(stand(&v, jetzt()).wetter, None);
        wetter_merken(&v, &berlin(), jetzt(), Some(WETTER)).unwrap();
        assert_eq!(stand(&v, jetzt()).wetter, None);
        assert_eq!(faellig(&v, jetzt()), Faellig::default());
    }

    #[test]
    fn unknown_keys_of_the_local_file_stay() {
        let (dir, v) = vault();
        std::fs::create_dir_all(dir.path().join(".lern")).unwrap();
        let datei = dir.path().join(".lern").join(DATEI_EINSTELLUNG);
        std::fs::write(&datei, r#"{"zukunft": 1}"#).unwrap();
        ort_setzen(&v, Some(berlin())).unwrap();
        let neu: Value = serde_json::from_str(&std::fs::read_to_string(&datei).unwrap()).unwrap();
        assert_eq!(neu["zukunft"], 1);
    }

    #[test]
    fn places_come_from_the_search_answer() {
        assert_eq!(
            ort_url(" Sankt Pölten "),
            "https://geocoding-api.open-meteo.com/v1/search?name=Sankt%20P%C3%B6lten&count=1&language=de&format=json"
        );
        let antwort = r#"{"results":[{"name":"Berlin","latitude":52.52437,"longitude":13.41053,"country":"Deutschland"}]}"#;
        assert_eq!(ort_aus_antwort(antwort), Some(berlin()));
        let ohne_land = r#"{"results":[{"name":"X","latitude":1.0,"longitude":2}]}"#;
        assert_eq!(ort_aus_antwort(ohne_land).unwrap().name, "X");
        for leer in [
            "{}",
            r#"{"results":[]}"#,
            "<html>",
            r#"{"results":[{"name":"X"}]}"#,
        ] {
            assert_eq!(ort_aus_antwort(leer), None, "{leer}");
        }
    }

    #[test]
    fn unknown_weather_codes_still_have_a_word() {
        assert_eq!(wetter_text(0), "klar");
        assert_eq!(wetter_text(95), "Gewitter");
        assert_eq!(wetter_text(12345), "wechselhaft");
    }

    #[test]
    fn every_weather_code_falls_into_one_sky() {
        use WetterArt::*;
        let gruppen: [(&[u32], WetterArt); 5] = [
            (&[0, 1], Klar),
            (&[2, 3], Wolken),
            (&[45, 48], Nebel),
            (
                &[
                    51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99,
                ],
                Regen,
            ),
            (&[71, 73, 75, 77, 85, 86], Schnee),
        ];
        for (codes, art) in gruppen {
            for code in codes {
                assert_eq!(wetter_art(*code), art, "code {code}");
            }
        }
        assert_eq!(wetter_art(12345), Wolken);
    }

    /// An answer with hours from 09:00 on, one degree warmer each hour.
    fn mit_stunden(offset: i64) -> String {
        let zeiten: Vec<String> = (9..33)
            .map(|h| format!("2026-11-{:02}T{:02}:00", 2 + h / 24, h % 24))
            .collect();
        let grade: Vec<f64> = (0..24).map(|i| f64::from(i) + 0.2).collect();
        serde_json::json!({
            "utc_offset_seconds": offset,
            "current": {"temperature_2m": 11.6, "weather_code": 61},
            "daily": {"temperature_2m_max": [14.2, 9.0], "temperature_2m_min": [7.9, 3.0]},
            "hourly": {"time": zeiten, "temperature_2m": grade},
        })
        .to_string()
    }

    #[test]
    fn three_coming_hours_follow_the_clock_not_the_time_of_the_call() {
        let (_d, v) = vault();
        ort_setzen(&v, Some(berlin())).unwrap();
        wetter_merken(&v, &berlin(), jetzt(), Some(&mit_stunden(3600))).unwrap();
        let stunden = |s: &str| {
            let w = stand(&v, um(s)).wetter.unwrap();
            assert_eq!(w.art, WetterArt::Regen);
            w.stunden
                .iter()
                .map(|s| (s.uhr, s.grad))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            stunden("2026-11-02T09:00:00+01:00"),
            vec![(10, 1), (13, 4), (16, 7)]
        );
        // Without a new answer the same stored hours move on, past midnight too.
        assert_eq!(
            stunden("2026-11-02T20:30:00+01:00"),
            vec![(21, 12), (0, 15), (3, 18)]
        );
        // The end of the answer: fewer than three, never made up ones.
        assert_eq!(stunden("2026-11-03T06:30:00+01:00"), vec![(7, 22)]);
    }

    #[test]
    fn hours_of_a_place_elsewhere_are_shown_on_the_learners_clock() {
        let (_d, v) = vault();
        ort_setzen(&v, Some(berlin())).unwrap();
        wetter_merken(&v, &berlin(), jetzt(), Some(&mit_stunden(-18000))).unwrap();
        let w = stand(&v, jetzt()).wetter.unwrap();
        // 09:00 at UTC-5 is 15:00 at UTC+1.
        assert_eq!(w.stunden[0], WetterStunde { uhr: 15, grad: 0 });
    }

    #[test]
    fn an_old_state_file_without_hours_still_reads() {
        let (dir, v) = vault();
        ort_setzen(&v, Some(berlin())).unwrap();
        let alt = r#"{"wetter": {"abgerufen": "2026-11-02T08:00:00+01:00", "grad": 4,
            "code": 45, "tief": 2, "hoch": 5}}"#;
        std::fs::write(dir.path().join(".lern").join(DATEI_ZWISCHENSTAND), alt).unwrap();
        let w = stand(&v, jetzt()).wetter.unwrap();
        assert_eq!((w.art, w.grad), (WetterArt::Nebel, 4));
        assert!(w.stunden.is_empty());
    }

    #[test]
    fn broken_hours_cost_only_the_hours() {
        let (_d, v) = vault();
        ort_setzen(&v, Some(berlin())).unwrap();
        let antwort = r#"{"current":{"temperature_2m":1,"weather_code":71},
            "hourly":{"time":["kaputt"],"temperature_2m":[1]},"utc_offset_seconds":3600}"#;
        wetter_merken(&v, &berlin(), jetzt(), Some(antwort)).unwrap();
        let w = stand(&v, jetzt()).wetter.unwrap();
        assert_eq!(w.art, WetterArt::Schnee);
        assert!(w.stunden.is_empty());
    }

    #[test]
    fn without_a_place_there_is_no_weather_even_with_an_old_answer() {
        let (dir, v) = vault();
        let lern = dir.path().join(".lern");
        std::fs::create_dir_all(&lern).unwrap();
        let alt = r#"{"wetter": {"abgerufen": "2026-11-02T08:00:00+01:00", "grad": 4,
            "code": 3, "tief": null, "hoch": null}}"#;
        std::fs::write(lern.join(DATEI_ZWISCHENSTAND), alt).unwrap();
        assert_eq!(stand(&v, jetzt()).wetter, None);
        assert_eq!(faellig(&v, jetzt()).wetter, None);
    }

    #[test]
    fn file_url_keeps_leading_slash_on_unix_and_strips_it_for_windows_drives() {
        for (eingabe, erwartet) in [
            ("file:///home/user/cal.ics", "/home/user/cal.ics"),
            ("FILE:///Home/User/Cal.ics", "/Home/User/Cal.ics"),
            ("file://localhost/home/user/cal.ics", "/home/user/cal.ics"),
            ("file:///C:/Users/a/cal.ics", "C:/Users/a/cal.ics"),
            ("file://localhost/d:/cal.ics", "d:/cal.ics"),
            (r"file:///C:\Users\a\cal.ics", r"C:\Users\a\cal.ics"),
            (
                "file://otherhost/share/cal.ics",
                "file://otherhost/share/cal.ics",
            ),
        ] {
            let klein = eingabe.to_ascii_lowercase();
            assert_eq!(
                dateipfad_aus_eingabe(eingabe, &klein),
                erwartet,
                "{eingabe}"
            );
        }
        assert!(kalender_quelle("file://otherhost/share/cal.ics").is_err());

        let dir = tempfile::tempdir().unwrap();
        let cal = dir.path().join("k.ics");
        std::fs::write(&cal, ICS).unwrap();
        let praefix = if cfg!(windows) { "file:///" } else { "file://" };
        assert_eq!(
            kalender_quelle(&format!("{praefix}{}", cal.display())),
            Ok(KalenderQuelle::Datei(cal.clone()))
        );
        #[cfg(unix)]
        {
            assert_eq!(
                kalender_quelle(&format!("FILE://{}", cal.display())),
                Ok(KalenderQuelle::Datei(cal.clone()))
            );
            assert_eq!(
                kalender_quelle(&format!("file://localhost{}", cal.display())),
                Ok(KalenderQuelle::Datei(cal))
            );
        }
    }

    #[test]
    fn concurrent_writes_to_heute_stand_do_not_lose_updates() {
        use std::sync::{Arc, Barrier};

        let (_d, v) = vault();
        let start = Arc::new(Barrier::new(2));
        let (v1, v2, b1, b2) = (v.clone(), v.clone(), Arc::clone(&start), Arc::clone(&start));
        let s1 = std::thread::spawn(move || {
            b1.wait();
            ort_setzen(&v1, Some(berlin())).unwrap();
        });
        let s2 = std::thread::spawn(move || {
            b2.wait();
            kalender_setzen(&v2, Some(geheim())).unwrap();
        });
        s1.join().unwrap();
        s2.join().unwrap();
        assert_eq!(
            einstellung(&v),
            AussenEinstellung {
                wetter_ort: Some(berlin().name),
                kalender: Some(KalenderArt::Adresse),
            }
        );

        let (v1, v2, b1, b2) = (v.clone(), v.clone(), Arc::clone(&start), Arc::clone(&start));
        let t1 = std::thread::spawn(move || {
            b1.wait();
            for _ in 0..30 {
                wetter_merken(&v1, &berlin(), jetzt(), Some(WETTER)).unwrap();
            }
        });
        let t2 = std::thread::spawn(move || {
            b2.wait();
            for _ in 0..30 {
                kalender_merken(&v2, &geheim(), jetzt(), Some(ICS.as_bytes())).unwrap();
            }
        });
        t1.join().unwrap();
        t2.join().unwrap();

        let s = stand(&v, jetzt());
        assert!(s.wetter.is_some());
        assert!(s.kalender.is_some());
        let z = zwischenstand(&v);
        assert!(z.wetter.is_some());
        assert!(z.wetter_versuch.is_some());
        assert!(z.kalender_abgerufen.is_some());
        assert!(z.kalender_versuch.is_some());
    }

    #[test]
    fn entferne_deletes_file_invalidates_cache_and_ignores_missing() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join(DATEI_KALENDER);
        std::fs::write(&p, ICS).unwrap();
        assert_eq!(
            crate::datei_cache::lies_bytes_pfad(&p).unwrap(),
            ICS.as_bytes()
        );
        assert!(crate::datei_cache::global_enthaelt(&p));

        entferne(&p).unwrap();
        assert!(!p.exists());
        assert!(!crate::datei_cache::global_enthaelt(&p));
        entferne(&p).unwrap();
        assert!(entferne(dir.path()).is_err());
    }
}
