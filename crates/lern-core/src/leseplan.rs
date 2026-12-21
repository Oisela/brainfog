//! Reading plan of a subject: what to read or watch, in order (`docs/format/leseplan.md`).
//!
//! The file says what there is; what was read stands in `sitzungen/`, one event per tick, and is
//! read back from there. Reading is a pure mark: it touches no stage and no FSRS, and nothing here
//! knows a date. A subject without the optional file has no plan and nothing changes for it.
//!
//! A link comes from a file that syncs and may be written by a model. So the app never opens a
//! link it is handed: it names a section, and [`ziel`] decides what may leave the app, with an
//! allow list instead of a list of dangers.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat};
use serde::Serialize;
use serde_json::json;
use serde_yaml::{Mapping, Value};

use crate::bruecke::ist_reserviert;
use crate::error::{Error, Result};
use crate::frontmatter::{self, text_liste, Document};
use crate::log::{self, Event};
use crate::{pdf, uebersicht, Id, Vault};

/// A fixed name like `fach.md`: a subject has one plan, and its folder says which.
pub const DATEI: &str = "leseplan.md";
/// Value of `typ` in the frontmatter.
pub const TYP: &str = "leseplan";
/// The ticks belong to the time spent learning, like the answers of a sheet.
const LOG_DIR: &str = "sitzungen";
const ART_GELESEN: &str = "gelesen";
const TITEL_STANDARD: &str = "Leseplan";
/// `nr` ends up in every event of the section, so it stays short.
const MAX_NR: usize = 40;
/// What may open in a program of the device. Scripts, programs, shortcuts and HTML stay out: a
/// file name in a synced file must never be able to run anything.
const ENDUNGEN: &[&str] = &[
    "pdf", "epub", "mobi", "djvu", "mp4", "m4v", "mkv", "webm", "mov", "avi", "mp3", "m4a",
];

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Read or watch. Anything else in a file counts as reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LeseArt.ts"))]
pub enum LeseArt {
    #[default]
    Lesen,
    Video,
}

/// A topic a section names. Only topics of the same subject: the list links to them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LeseThema.ts"))]
pub struct LeseThema {
    pub id: String,
    pub titel: String,
}

/// One section with where it stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "LeseAbschnitt.ts"))]
pub struct LeseAbschnitt {
    pub nr: String,
    pub titel: String,
    pub art: LeseArt,
    pub quelle: Option<String>,
    pub seiten: Option<String>,
    pub link: Option<String>,
    pub minuten: Option<u32>,
    pub themen: Vec<LeseThema>,
    /// Nodes the file names, as far as they are IDs. The app reads them through [`stand`].
    #[serde(skip)]
    pub knoten: Vec<Id>,
    pub optional: bool,
    pub gelesen: bool,
    /// Day of the tick, `YYYY-MM-DD`.
    pub am: Option<String>,
}

/// The plan of a subject.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Leseplan.ts"))]
pub struct Leseplan {
    pub fach: String,
    pub titel: String,
    pub abschnitte: Vec<LeseAbschnitt>,
    /// `nr` of the section that is next.
    pub naechster: Option<String>,
    /// Sections still open that are not optional.
    pub offen: u32,
    pub offen_optional: u32,
    pub gelesen: u32,
    /// Minutes of the sections counted in `offen`, as far as they say.
    pub minuten_offen: u32,
    /// Entries of the file that could not be read, with the reason.
    pub kaputt: Vec<String>,
}

impl Leseplan {
    fn naechster_abschnitt(&self) -> Option<&LeseAbschnitt> {
        let nr = self.naechster.as_deref()?;
        self.abschnitte.iter().find(|a| a.nr == nr)
    }
}

/// What "Weiterlesen" on "Heute" points to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Weiterlesen.ts"))]
pub struct Weiterlesen {
    pub fach: String,
    pub fach_titel: String,
    pub abschnitt: LeseAbschnitt,
    /// Sections still open in this subject that are not optional.
    pub offen: u32,
}

/// An entry of `notation`: how the script writes a symbol and what it does not write
/// (docs/format/leseplan.md › Notation).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Notation {
    pub symbol: String,
    pub bedeutung: Option<String>,
    pub quelle: Option<String>,
    pub nicht: Vec<String>,
}

/// The entries that can be read; one without `symbol` stays out.
fn notation_lesen(doc: &Document) -> Vec<Notation> {
    let liste = doc.meta.get("notation").and_then(Value::as_sequence);
    liste
        .into_iter()
        .flatten()
        .filter_map(Value::as_mapping)
        .filter_map(|m| {
            Some(Notation {
                symbol: text_feld(m.get("symbol"))?,
                bedeutung: text_feld(m.get("bedeutung")),
                quelle: text_feld(m.get("quelle")),
                nicht: text_liste(m.get("nicht")),
            })
        })
        .collect()
}

/// The notation of a subject's script. Empty without a subject, a plan or a list: a check
/// built on it then stays quiet, and an unreadable plan is reported where the plan is read.
pub fn notation(vault: &Vault, fach: &str) -> Vec<Notation> {
    let Ok(Some(ordner)) = uebersicht::fach_verzeichnis(vault, fach.trim()) else {
        return Vec::new();
    };
    let mut liste = frontmatter::read(&ordner.join(DATEI))
        .map(|doc| notation_lesen(&doc))
        .unwrap_or_default();
    // QP1: where sources write one symbol differently, the one of the best-ranked source counts
    // (the professor's script before slides before the rest); the order of the file breaks ties.
    let namen =
        crate::quellenrang::namen(vault, chrono::Local::now().date_naive(), Some(fach.trim()))
            .unwrap_or_default();
    liste.sort_by_key(|n| crate::quellenrang::rang_text(&namen, n.quelle.as_deref()));
    let mut gesehen = std::collections::BTreeSet::new();
    liste.retain(|n| gesehen.insert(n.symbol.clone()));
    liste
}

/// A section as the file says it.
struct Roh {
    nr: String,
    titel: String,
    art: LeseArt,
    quelle: Option<String>,
    seiten: Option<String>,
    link: Option<String>,
    minuten: Option<u32>,
    themen: Vec<String>,
    knoten: Vec<String>,
    optional: bool,
}

/// Text as it is meant: `seiten: 81` and `nr: 3` are read as text, not as a number.
fn text_feld(wert: Option<&Value>) -> Option<String> {
    let text = match wert? {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    (!text.is_empty()).then_some(text)
}

fn minuten_feld(wert: Option<&Value>) -> Option<u32> {
    let zahl = match wert? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse().ok()?,
        _ => return None,
    };
    (zahl.is_finite() && zahl >= 0.0 && zahl <= f64::from(u32::MAX))
        .then(|| zahl.round() as u32)
        .filter(|m| *m > 0)
}

/// One entry of `abschnitte`, or why it cannot be one.
fn roh_lesen(eintrag: &Value) -> std::result::Result<Roh, String> {
    let m: &Mapping = eintrag
        .as_mapping()
        .ok_or("ist keine Zuordnung mit `nr` und `titel`")?;
    let nr = text_feld(m.get("nr")).ok_or("`nr` fehlt")?;
    let titel = text_feld(m.get("titel")).ok_or("`titel` fehlt")?;
    Ok(Roh {
        nr,
        titel,
        art: match m.get("art").and_then(Value::as_str).map(str::trim) {
            Some("video") => LeseArt::Video,
            _ => LeseArt::Lesen,
        },
        quelle: text_feld(m.get("quelle")),
        seiten: text_feld(m.get("seiten")),
        link: text_feld(m.get("link")),
        minuten: minuten_feld(m.get("minuten")),
        themen: text_liste(m.get("themen")),
        knoten: text_liste(m.get("knoten")),
        optional: m.get("optional").and_then(Value::as_bool) == Some(true),
    })
}

fn liste(doc: &Document) -> &[Value] {
    doc.meta
        .get("abschnitte")
        .and_then(Value::as_sequence)
        .map_or(&[], Vec::as_slice)
}

/// All sections that can be read. An entry that cannot stays out with its reason, so one typo does
/// not hide the plan. The `nr` is what the log counts by, so a second one with the same `nr` is out.
fn abschnitte_lesen(doc: &Document) -> (Vec<Roh>, Vec<String>) {
    let mut out: Vec<Roh> = Vec::new();
    let mut kaputt = Vec::new();
    for (i, eintrag) in liste(doc).iter().enumerate() {
        match roh_lesen(eintrag) {
            Ok(r) if out.iter().any(|a| a.nr == r.nr) => {
                kaputt.push(format!(
                    "Abschnitt {}: `nr` {} kommt zweimal vor",
                    i + 1,
                    r.nr
                ));
            }
            Ok(r) => out.push(r),
            Err(grund) => kaputt.push(format!("Abschnitt {}: {grund}", i + 1)),
        }
    }
    (out, kaputt)
}

/// The numbers of a plan, to see what a change drops.
pub fn nummern(doc: &Document) -> Vec<String> {
    abschnitte_lesen(doc).0.into_iter().map(|r| r.nr).collect()
}

/// The topics a plan names, as written.
pub fn themen(doc: &Document) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in abschnitte_lesen(doc).0.into_iter().flat_map(|r| r.themen) {
        if !out.contains(&t) {
            out.push(t);
        }
    }
    out
}

/// What the app would refuse to take from someone who writes a plan. The reader stays tolerant,
/// a file by hand must not vanish over a typo; what comes in through the bridge is held to this.
pub fn pruefe(doc: &Document) -> Vec<String> {
    let mut f = Vec::new();
    match doc.meta.get("abschnitte") {
        None => f.push("`abschnitte` fehlt".to_string()),
        Some(Value::Sequence(l)) if l.is_empty() => f.push("`abschnitte` ist leer".to_string()),
        Some(Value::Sequence(_)) => {}
        Some(_) => f.push("`abschnitte` ist eine Liste".to_string()),
    }
    f.extend(abschnitte_lesen(doc).1);
    for (i, eintrag) in liste(doc).iter().enumerate() {
        let Some(m) = eintrag.as_mapping() else {
            continue;
        };
        let wo = format!("Abschnitt {}", i + 1);
        pruefe_abschnitt(m, &wo, &mut f);
    }
    pruefe_notation(doc, &mut f);
    f
}

fn pruefe_notation(doc: &Document, f: &mut Vec<String>) {
    let liste = match doc.meta.get("notation") {
        None | Some(Value::Null) => return,
        Some(Value::Sequence(l)) => l,
        Some(_) => return f.push("`notation` ist eine Liste".to_string()),
    };
    for (i, eintrag) in liste.iter().enumerate() {
        let wo = format!("Notation {}", i + 1);
        let Some(m) = eintrag.as_mapping() else {
            f.push(format!(
                "{wo}: ein Eintrag mit `symbol`, `bedeutung`, `quelle` und `nicht`"
            ));
            continue;
        };
        if text_feld(m.get("symbol")).is_none() {
            f.push(format!("{wo}: `symbol` fehlt, z. B. `symbol: '\\vec F'`"));
        }
        let nicht_ok = match m.get("nicht") {
            None | Some(Value::Null | Value::String(_)) => true,
            Some(Value::Sequence(l)) => l.iter().all(Value::is_string),
            Some(_) => false,
        };
        if !nicht_ok {
            f.push(format!("{wo}: `nicht` ist eine Liste von Schreibweisen"));
        }
    }
}

fn pruefe_abschnitt(m: &Mapping, wo: &str, f: &mut Vec<String>) {
    match m.get("nr") {
        // YAML reads `1.10` as 1.1: the number would change without anyone seeing it.
        Some(Value::Number(n)) if !n.is_i64() && !n.is_u64() => f.push(format!(
            "{wo}: `nr` steht als Text in Anführungszeichen, z. B. `nr: '4.2'`"
        )),
        Some(wert) => {
            let nr = text_feld(Some(wert)).unwrap_or_default();
            if nr.chars().count() > MAX_NR || nr.contains(['\n', '\r']) {
                f.push(format!(
                    "{wo}: `nr` ist eine Zeile mit höchstens {MAX_NR} Zeichen"
                ));
            }
        }
        None => {}
    }
    if text_feld(m.get("titel")).is_some_and(|t| t.contains(['\n', '\r'])) {
        f.push(format!("{wo}: `titel` ist eine Zeile"));
    }
    if let Some(art) = m.get("art").filter(|v| !v.is_null()) {
        if !matches!(art.as_str().map(str::trim), Some("lesen" | "video")) {
            f.push(format!("{wo}: `art` ist `lesen` oder `video`"));
        }
    }
    if let Some(wert) = m.get("minuten").filter(|v| !v.is_null()) {
        if minuten_feld(Some(wert)).is_none() {
            f.push(format!("{wo}: `minuten` ist eine Zahl über 0"));
        }
    }
    if m.get("optional")
        .is_some_and(|v| !v.is_null() && !v.is_bool())
    {
        f.push(format!("{wo}: `optional` ist true oder false"));
    }
    if let Some(link) = text_feld(m.get("link")) {
        if link_lesen(&link).is_none() {
            f.push(format!(
                "{wo}: `link` ist eine https-Adresse oder eine Datei wie `skript.pdf#page=81`, relativ zu den Quellen, mit einer Endung aus {}",
                ENDUNGEN.join(", ")
            ));
        }
    }
    pruefe_ids(m, "themen", wo, f);
    pruefe_ids(m, "knoten", wo, f);
}

/// `themen` and `knoten` name IDs only.
fn pruefe_ids(m: &Mapping, feld: &str, wo: &str, f: &mut Vec<String>) {
    match m.get(feld) {
        None | Some(Value::Null) => {}
        Some(Value::Sequence(l)) => {
            let ohne_id = l.iter().any(|t| {
                !t.as_str()
                    .is_some_and(|s| s.parse::<Id>().is_ok_and(|i| i.to_string() == s))
            });
            if ohne_id {
                f.push(format!(
                    "{wo}: `{feld}` nennt nur IDs in der üblichen Form (26 Zeichen, Großbuchstaben)"
                ));
            }
        }
        Some(_) => f.push(format!("{wo}: `{feld}` ist eine Liste von IDs")),
    }
}

/// What a link in a plan is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Link {
    Web(String),
    /// Relative to the source folders, with `/`, without the anchor.
    Datei(String),
}

fn ist_https(link: &str) -> bool {
    let Some(rest) = link
        .get(..8)
        .filter(|p| p.eq_ignore_ascii_case("https://"))
        .map(|_| &link[8..])
    else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    // `https://bank@evil` shows one host and goes to another.
    !host.is_empty()
        && !host.contains('@')
        && !link.chars().any(|c| c.is_whitespace() || c.is_control())
}

fn datei_link(link: &str) -> Option<String> {
    let pfad = link.split_once('#').map_or(link, |(d, _)| d).trim();
    // Both separators count everywhere, so a path means the same on every device.
    let teile: Vec<&str> = pfad.split(['/', '\\']).collect();
    let schlicht = |t: &&str| {
        !t.is_empty()
            && !t.starts_with('.')
            && !t.contains(':')
            && !t.chars().any(char::is_control)
            && !ist_reserviert(t)
    };
    if !teile.iter().all(schlicht) {
        return None;
    }
    let endung = teile.last()?.rsplit_once('.')?.1.to_ascii_lowercase();
    ENDUNGEN.contains(&endung.as_str()).then(|| teile.join("/"))
}

/// Reads a link. `None` for everything that must not leave the app: other schemes, absolute paths,
/// a way out of the folder, file types that could run something.
pub fn link_lesen(link: &str) -> Option<Link> {
    let link = link.trim();
    if ist_https(link) {
        return Some(Link::Web(link.to_string()));
    }
    // A scheme is no file, even one that ends in `.pdf`.
    datei_link(link).map(Link::Datei)
}

/// Where a link leads on this device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ziel {
    Web(String),
    Datei(PathBuf),
}

/// The file in `quellen/dateien/` or the folder chosen on this device, like the PDF of an exam.
/// Checked on the resolved path, so a link in one of the folders cannot lead out of it or to a
/// held-back exam PDF via symlink.
fn datei_finden(
    vault: &Vault,
    rel: &str,
    verdeckt: &std::collections::BTreeSet<String>,
) -> Result<Option<PathBuf>> {
    for ort in pdf::orte(vault)? {
        let Ok(basis) = ort.canonicalize() else {
            continue;
        };
        let pfad = rel.split('/').fold(ort, |p, teil| p.join(teil));
        let Ok(echt) = pfad.canonicalize() else {
            continue;
        };
        // The way in decides what opens, so the resolved file needs the allowed ending as well.
        let endung = echt
            .extension()
            .map(|e| e.to_string_lossy().to_ascii_lowercase());
        let erlaubt = endung.is_some_and(|e| ENDUNGEN.contains(&e.as_str()));
        if echt.starts_with(&basis) && echt.is_file() && erlaubt {
            if echt
                .file_name()
                .is_some_and(|n| crate::steuerung::pdf_verdeckt(verdeckt, &n.to_string_lossy()))
            {
                return Err(abgelehnt(
                    "Dieses PDF gehört zu einer zurückgehaltenen Prüfung.",
                ));
            }
            // Not `echt`: Windows writes that with `\\?\`, which programs do not all take.
            return Ok(Some(pfad));
        }
    }
    Ok(None)
}

/// When each section counts as read, by subject and `nr`. The last line of a section decides, so
/// a tick can be taken back at any time and on any device.
fn stand(sitzungen: &[Event]) -> BTreeMap<(String, String), NaiveDate> {
    let mut out = BTreeMap::new();
    // Sorted by time; among lines of the same second the order of the log.
    for e in sitzungen {
        let text = |k: &str| e.get(k).and_then(serde_json::Value::as_str);
        if text("art") != Some(ART_GELESEN) {
            continue;
        }
        let (Some(fach), Some(nr), Some(t)) = (
            text("fach"),
            text("nr"),
            text("t").and_then(|t| DateTime::parse_from_rfc3339(t).ok()),
        ) else {
            continue;
        };
        let schluessel = (fach.to_string(), nr.to_string());
        if e.get("zurueck").and_then(serde_json::Value::as_bool) == Some(true) {
            out.remove(&schluessel);
        } else {
            out.insert(schluessel, t.date_naive());
        }
    }
    out
}

fn gelesen_stand(vault: &Vault) -> Result<BTreeMap<(String, String), NaiveDate>> {
    Ok(stand(&log::read_shared(&vault.path(LOG_DIR))?.events))
}

/// Topics stay within the subject; anything else in `themen` has nothing to link to.
fn themen_von(vault: &Vault, fach: &str) -> Result<BTreeMap<String, String>> {
    Ok(uebersicht::themen_des_fachs(vault, fach)?
        .unwrap_or_default()
        .into_iter()
        .map(|t| (t.id, t.titel))
        .collect())
}

fn plan_aus(
    vault: &Vault,
    fach: &str,
    ordner: &Path,
    gelesen: &BTreeMap<(String, String), NaiveDate>,
) -> Result<Option<Leseplan>> {
    let pfad = ordner.join(DATEI);
    if !pfad.is_file() {
        return Ok(None);
    }
    let doc = frontmatter::read(&pfad)?;
    if doc.get_str("typ") != Some(TYP) {
        return Err(abgelehnt(format!("{DATEI} ist kein Leseplan.")));
    }
    let (roh, kaputt) = abschnitte_lesen(&doc);
    let themen = themen_von(vault, fach)?;
    let abschnitte: Vec<LeseAbschnitt> = roh
        .into_iter()
        .map(|r| {
            let tag = gelesen.get(&(fach.to_string(), r.nr.clone()));
            LeseAbschnitt {
                gelesen: tag.is_some(),
                am: tag.map(|t| t.format("%Y-%m-%d").to_string()),
                themen: r
                    .themen
                    .iter()
                    .filter_map(|id| {
                        Some(LeseThema {
                            titel: themen.get(id)?.clone(),
                            id: id.clone(),
                        })
                    })
                    .collect(),
                knoten: r.knoten.iter().filter_map(|k| k.parse().ok()).collect(),
                nr: r.nr,
                titel: r.titel,
                art: r.art,
                quelle: r.quelle,
                seiten: r.seiten,
                link: r.link,
                minuten: r.minuten,
                optional: r.optional,
            }
        })
        .collect();
    let offen = || abschnitte.iter().filter(|a| !a.gelesen);
    let pflicht = || offen().filter(|a| !a.optional);
    // Optional sections stand in the list, but "next" passes them until nothing else is left.
    let naechster = pflicht().next().or_else(|| offen().next());
    Ok(Some(Leseplan {
        fach: fach.to_string(),
        titel: doc
            .get_str("titel")
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .unwrap_or(TITEL_STANDARD)
            .to_string(),
        naechster: naechster.map(|a| a.nr.clone()),
        offen: pflicht().count() as u32,
        offen_optional: offen().filter(|a| a.optional).count() as u32,
        gelesen: abschnitte.iter().filter(|a| a.gelesen).count() as u32,
        minuten_offen: pflicht().filter_map(|a| a.minuten).sum(),
        kaputt,
        abschnitte,
    }))
}

/// The plan of one subject; `None` without a file. A file that cannot be read is an error here:
/// someone looking at this subject should hear about it.
pub fn lies(vault: &Vault, fach: &str) -> Result<Option<Leseplan>> {
    let fach = fach.trim();
    let ordner = uebersicht::fach_verzeichnis(vault, fach)?
        .ok_or_else(|| abgelehnt("Dieses Fach gibt es nicht."))?;
    plan_aus(vault, fach, &ordner, &gelesen_stand(vault)?)
}

/// The section that is next, in the order of the subjects (next exam first). A subject with
/// sections still required goes before one where only optional ones are left. A plan that cannot
/// be read is passed over: "Heute" stays as it is.
pub fn weiterlesen(vault: &Vault, heute: NaiveDate) -> Result<Option<Weiterlesen>> {
    let gelesen = gelesen_stand(vault)?;
    let mut nur_optional = None;
    for f in uebersicht::faecher(vault, heute)?.faecher {
        let Some(ordner) = uebersicht::fach_verzeichnis(vault, &f.id)? else {
            continue;
        };
        let Ok(Some(plan)) = plan_aus(vault, &f.id, &ordner, &gelesen) else {
            continue;
        };
        let Some(abschnitt) = plan.naechster_abschnitt().cloned() else {
            continue;
        };
        let w = Weiterlesen {
            fach: f.id,
            fach_titel: f.titel,
            abschnitt,
            offen: plan.offen,
        };
        if plan.offen > 0 {
            return Ok(Some(w));
        }
        nur_optional.get_or_insert(w);
    }
    Ok(nur_optional)
}

fn abschnitt_von(vault: &Vault, fach: &str, nr: &str) -> Result<LeseAbschnitt> {
    lies(vault, fach)?
        .ok_or_else(|| abgelehnt("Dieses Fach hat keinen Leseplan."))?
        .abschnitte
        .into_iter()
        .find(|a| a.nr == nr)
        .ok_or_else(|| abgelehnt("Diesen Abschnitt gibt es nicht."))
}

/// Ticks a section off, or takes the tick back with `gelesen: false`.
pub fn abhaken(
    vault: &Vault,
    fach: &str,
    nr: &str,
    gelesen: bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let fach = fach.trim();
    abschnitt_von(vault, fach, nr)?;
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let mut event = json!({
        "art": ART_GELESEN,
        "fach": fach,
        "nr": nr,
        "t": jetzt.to_rfc3339_opts(SecondsFormat::Secs, false),
    });
    if !gelesen {
        event["zurueck"] = true.into();
    }
    let serde_json::Value::Object(event) = event else {
        unreachable!("event literals are objects");
    };
    log::append(&vault.path(LOG_DIR), &device, event)?;
    Ok(())
}

/// Where "Weiterlesen" leads for this section, or the sentence why it does not.
pub fn ziel(vault: &Vault, fach: &str, nr: &str) -> Result<Ziel> {
    let abschnitt = abschnitt_von(vault, fach.trim(), nr)?;
    let link = abschnitt
        .link
        .ok_or_else(|| abgelehnt("Dieser Abschnitt hat keinen Link."))?;
    match link_lesen(&link) {
        Some(Link::Web(adresse)) => Ok(Ziel::Web(adresse)),
        Some(Link::Datei(rel)) => {
            let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(vault)?;
            if crate::steuerung::pdf_verdeckt(&verdeckt, &rel) {
                return Err(abgelehnt(
                    "Dieses PDF gehört zu einer zurückgehaltenen Prüfung.",
                ));
            }
            datei_finden(vault, &rel, &verdeckt)?
                .map(Ziel::Datei)
                .ok_or_else(|| abgelehnt(format!("{rel} liegt nicht auf diesem Gerät.")))
        }
        None => Err(abgelehnt("Dieser Link lässt sich nicht öffnen.")),
    }
}

pub mod stand;

#[cfg(test)]
mod tests;
