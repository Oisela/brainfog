//! Overview of subjects and topics: days until the exam, stage progress per topic and the
//! "topic moves up" effects shown in the app.
//!
//! Nothing here is stored. Subjects, topics and objects are read from the vault files, stages
//! are computed from the `fortschritt/` logs by [`fortschritt`], and the topic stage is derived
//! from those. Time is passed in; broken files are reported and skipped, never fatal.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Datelike, FixedOffset, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_yaml::Value;

use crate::altpruefung::{self, Pruefung};
use crate::angaben::{self, FachAngaben};
use crate::error::{io, Result};
use crate::fachformat::{self, Schreibweise, Zweck};
use crate::fortschritt::{self, Stand, Stufe, Verteilung};
use crate::frontmatter::{text, Document};
use crate::log;
use crate::objekte;
use crate::plan::fortschritt::PostenStand;
use crate::vault::Vault;
use crate::zuruecksetzen::{self, Sicht};
use crate::Id;

/// Calendar days between "A?" and the stress test for objects marked `herleitung: true`.
pub const HERLEITUNG_ABSTAND: u32 = 3;

/// Kinds of node that make up a topic. Formulas and terms are cards, not something one
/// "can do", so they do not count towards a stage.
const STUFEN_ARTEN: [&str; 2] = ["methode", "aufgabe"];
/// `art` of an exam written by a model.
const KI_PROBE: &str = "ki_probe";
/// `art` of an exercise sheet.
const UEBUNG: &str = "uebung";

/// Up to here an exam to come counts as "hoch" without anyone saying so, up to the second as
/// "mittel". Both follow the date, so without a hand-set priority the order stays the order of
/// the dates.
const PRIO_HOCH_TAGE: i64 = 14;
const PRIO_MITTEL_TAGE: i64 = 42;

/// How urgent an exam is (`prio` in `fach.md`). The default follows the date; set by hand it
/// reorders exams to come and exams without a date, and nothing else: no lock, no FSRS, no
/// evidence, and no field ever passes university.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Prio.ts"))]
pub enum Prio {
    Hoch,
    Mittel,
    Niedrig,
}

impl Prio {
    pub fn as_str(self) -> &'static str {
        match self {
            Prio::Hoch => "hoch",
            Prio::Mittel => "mittel",
            Prio::Niedrig => "niedrig",
        }
    }

    /// A typo is no priority: the date decides then.
    fn lies(text: &str) -> Option<Prio> {
        [Prio::Hoch, Prio::Mittel, Prio::Niedrig]
            .into_iter()
            .find(|p| p.as_str() == text.trim())
    }

    fn aus_tagen(tage: i64) -> Prio {
        if tage <= PRIO_HOCH_TAGE {
            Prio::Hoch
        } else if tage <= PRIO_MITTEL_TAGE {
            Prio::Mittel
        } else {
            Prio::Niedrig
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ThemaZeile.ts"))]
pub struct ThemaZeile {
    pub id: String,
    pub titel: String,
    /// Chapter number (`kapitel`); topics without one form no chapter.
    pub kapitel: Option<u32>,
    /// Chapter title (`kapitel_titel`); the app shows "Kapitel n" without one.
    pub kapitel_titel: Option<String>,
    pub nr: Option<String>,
    pub verteilung: Verteilung,
    /// Lowest stage of all objects of the topic; it "stands on A" only when everything is A.
    /// `None` if any object is still open or the topic has no objects.
    pub stufe: Option<Stufe>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FachZeile.ts"))]
pub struct FachZeile {
    pub id: String,
    pub titel: String,
    pub kurz: Option<String>,
    /// ISO date as `datum` in `fach.md`, the value to edit; serde writes chrono dates as strings.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub datum: Option<NaiveDate>,
    /// ISO date of the exam that counts: the next of `datum` and `termine` still ahead, else the
    /// last one (`angaben::naechster_termin`). Countdown, order and plans use this, never write it
    /// back as `datum`. Missing without any date.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(type = "string", optional))]
    pub termin: Option<NaiveDate>,
    /// Days to `termin`. Negative after the exam; the app shows nothing then.
    // ts-rs would map i64 to a JS big integer; a day count always fits a plain number.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub tage_bis: Option<i64>,
    pub themen: Vec<ThemaZeile>,
    /// Examiner, aids, further dates; missing for a subject that states none, which is every
    /// subject without an exam.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub angaben: Option<FachAngaben>,
    /// A field outside university: no exam at all (`docs/format/gebiete.md`). Derived on every
    /// read, so a date entered later turns it into a subject at once.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub gebiet: bool,
    /// Set by hand (`prio` in `fach.md`). Missing means the date decides.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub prio: Option<Prio>,
    /// The colour chosen for the subject (`farbe`, `#rrggbb`, 0.8.20). Missing or invalid: the
    /// app picks its own by position.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<String>,
    /// Paused on the day of the overview (`pause`, 0.8.20): the app greys it out and leaves it
    /// out of Home.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub pausiert: bool,
    /// Switch of the subject's exercise sheets as it applies (`uebung_zweck`, 0.8.21).
    #[cfg_attr(feature = "ts", ts(as = "Option<Zweck>", optional))]
    pub uebung_zweck: Zweck,
    /// Whose notation solutions use (`notation`, 0.8.21).
    #[cfg_attr(feature = "ts", ts(as = "Option<Schreibweise>", optional))]
    pub notation: Schreibweise,
}

/// A file that could not be read. The rest of the overview is still complete.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Kaputt.ts"))]
pub struct Kaputt {
    /// Relative to the vault root, with `/` on every platform.
    pub pfad: String,
    pub grund: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Uebersicht.ts"))]
pub struct Uebersicht {
    pub faecher: Vec<FachZeile>,
    pub kaputt: Vec<Kaputt>,
}

/// A topic moved up to a higher stage.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wirkung.ts"))]
pub struct Wirkung {
    /// ISO timestamp with offset.
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub t: DateTime<FixedOffset>,
    /// Subject ID.
    pub fach: String,
    /// Topic ID.
    pub thema: String,
    /// Topic title.
    pub titel: String,
    pub nach: Stufe,
}

struct FachInfo {
    id: String,
    titel: String,
    kurz: Option<String>,
    datum: Option<NaiveDate>,
    angaben: Option<FachAngaben>,
    start: Option<NaiveDate>,
    gebiet: bool,
    prio: Option<Prio>,
    farbe: Option<String>,
    uebung_zweck: Zweck,
    notation: Schreibweise,
}

impl FachInfo {
    /// The exam date the countdown counts to (`angaben::naechster_termin`).
    fn termin(&self, heute: NaiveDate) -> Option<NaiveDate> {
        let termine = self.angaben.as_ref().map_or(&[][..], |a| &a.termine[..]);
        angaben::naechster_termin(self.datum, termine, heute)
    }
}

struct ThemaInfo {
    id: String,
    titel: String,
    /// Subject ID, for the reported effects.
    fach: String,
    /// Position in `Katalog::faecher`. IDs may collide in hand-edited vaults; the index cannot.
    fach_index: usize,
    kapitel: Option<u32>,
    kapitel_titel: Option<String>,
    nr: Option<String>,
    /// kapitel, knr, nr; missing values sort last.
    reihenfolge: [f64; 3],
    objekte: Vec<String>,
    /// Applet key (`applet`), for the applet list of a subject.
    applet: Option<String>,
}

#[derive(Default)]
struct Katalog {
    faecher: Vec<FachInfo>,
    themen: Vec<ThemaInfo>,
    herleitungen: BTreeSet<String>,
    kaputt: Vec<Kaputt>,
}

/// Numbers in the frontmatter may be written as `2`, `2.1` or `"2"`.
pub(crate) fn zahl(value: &Value) -> Option<f64> {
    match value {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// A chapter number: a whole number from 0 up, written as `2` or `"2"`. Anything else is no
/// chapter (the topic still sorts by the raw value).
pub(crate) fn ganzzahl(value: &Value) -> Option<u32> {
    let n = zahl(value)?;
    (n.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(&n)).then_some(n as u32)
}

fn anzeige(value: &Value) -> Option<String> {
    match value {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        _ => None,
    }
}

/// Accepts `2026-02-10` and also a date with a time attached.
pub(crate) fn datum(doc: &Document, feld: &str) -> std::result::Result<Option<NaiveDate>, String> {
    let Some(raw) = text(doc, feld) else {
        return Ok(None);
    };
    let day = raw.get(..10).unwrap_or(&raw);
    NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .map(Some)
        .map_err(|_| format!("invalid {feld} {raw:?}"))
}

/// A real past exam in the folder of a subject. Generated exams and exercise sheets do not count:
/// they exist for fields too, and they say nothing about an exam coming up. An unreadable file
/// does, because university goes first when in doubt.
fn hat_altpruefung(fach_dir: &Path) -> Result<bool> {
    Ok(markdown_files(&fach_dir.join("pruefungen"))?
        .iter()
        .any(|p| {
            objekte::lies_gepuffert(p).map_or(true, |d| {
                !matches!(d.get_str("art"), Some(KI_PROBE | UEBUNG))
            })
        }))
}

/// Whether a subject is a field. The one place that decides it: a date, exam details or a past
/// exam make it a subject with an exam, and `uni: true` does so on request. The field only ever
/// lifts: there is no way to turn an exam into a field.
fn ist_gebiet(doc: &Document, angaben: &Option<FachAngaben>, fach_dir: &Path) -> Result<bool> {
    // A mistyped date still is an exam.
    let hat_datum = text(doc, "datum").is_some();
    let uni = doc.meta.get("uni").and_then(Value::as_bool) == Some(true);
    Ok(!hat_datum && !uni && angaben.is_none() && !hat_altpruefung(fach_dir)?)
}

fn sorted_dir(dir: &Path) -> Result<Vec<PathBuf>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(dir)(e)),
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
    paths.sort();
    Ok(paths)
}

fn markdown_files(dir: &Path) -> Result<Vec<PathBuf>> {
    Ok(sorted_dir(dir)?
        .into_iter()
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "md"))
        .collect())
}

impl Katalog {
    fn melde(&mut self, vault: &Vault, path: &Path, grund: impl ToString) {
        let pfad = path
            .strip_prefix(vault.root())
            .unwrap_or(path)
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        self.kaputt.push(Kaputt {
            pfad,
            grund: grund.to_string(),
        });
    }

    fn lies(&mut self, vault: &Vault, path: &Path) -> Option<Arc<Document>> {
        match objekte::lies_gepuffert(path) {
            Ok(doc) => Some(doc),
            Err(e) => {
                self.melde(vault, path, e);
                None
            }
        }
    }
}

fn laden(vault: &Vault) -> Result<Katalog> {
    let mut k = Katalog::default();
    // The first file with an ID wins; a copy would otherwise silently merge two objects.
    let mut fach_ids: BTreeSet<String> = BTreeSet::new();
    let mut thema_ids: BTreeSet<String> = BTreeSet::new();

    for dir in sorted_dir(&vault.path("faecher"))? {
        if !dir.is_dir() {
            continue;
        }
        let fach_datei = dir.join("fach.md");
        if !fach_datei.is_file() {
            k.melde(vault, &fach_datei, "fach.md is missing");
            continue;
        }
        let Some(doc) = k.lies(vault, &fach_datei) else {
            continue;
        };
        let (Some(id), Some(titel)) = (text(&doc, "id"), text(&doc, "titel")) else {
            k.melde(vault, &fach_datei, "missing id or titel");
            continue;
        };
        if !fach_ids.insert(id.clone()) {
            k.melde(vault, &fach_datei, format!("duplicate id {id}"));
            continue;
        }
        // A bad date hides the countdown but must not hide the subject itself.
        let start = datum(&doc, "start").ok().flatten();
        let datum = datum(&doc, "datum").unwrap_or_else(|grund| {
            k.melde(vault, &fach_datei, grund);
            None
        });
        let angaben = angaben::lies(&doc);
        let gebiet = ist_gebiet(&doc, &angaben, &dir)?;
        k.faecher.push(FachInfo {
            id: id.clone(),
            titel,
            kurz: text(&doc, "kurz"),
            datum,
            angaben,
            start,
            gebiet,
            prio: text(&doc, "prio").as_deref().and_then(Prio::lies),
            farbe: text(&doc, "farbe").filter(|_| crate::felder::farbe_fehler(&doc).is_none()),
            uebung_zweck: fachformat::uebung_zweck(&doc),
            notation: fachformat::schreibweise(&doc),
        });

        // The folder decides which subject a topic belongs to, not a field that could disagree.
        let fach_index = k.faecher.len() - 1;
        for path in markdown_files(&dir.join("themen"))? {
            let Some(doc) = k.lies(vault, &path) else {
                continue;
            };
            let (Some(tid), Some(titel)) = (text(&doc, "id"), text(&doc, "titel")) else {
                k.melde(vault, &path, "missing id or titel");
                continue;
            };
            if !thema_ids.insert(tid.clone()) {
                k.melde(vault, &path, format!("duplicate id {tid}"));
                continue;
            }
            let feld = |key: &str| doc.meta.get(key);
            let reihenfolge = ["kapitel", "knr", "nr"]
                .map(|key| feld(key).and_then(zahl).unwrap_or(f64::INFINITY));
            k.themen.push(ThemaInfo {
                id: tid,
                titel,
                fach: id.clone(),
                fach_index,
                kapitel: feld("kapitel").and_then(ganzzahl),
                kapitel_titel: text(&doc, "kapitel_titel"),
                nr: feld("nr").and_then(anzeige),
                reihenfolge,
                objekte: Vec::new(),
                applet: text(&doc, "applet"),
            });
        }
    }

    let mut nach_id: BTreeMap<String, usize> = BTreeMap::new();
    for (i, t) in k.themen.iter().enumerate() {
        nach_id.entry(t.id.clone()).or_insert(i);
    }
    for path in markdown_files(&vault.path("knoten"))? {
        let Some(doc) = k.lies(vault, &path) else {
            continue;
        };
        let Some(id) = text(&doc, "id") else {
            k.melde(vault, &path, "missing id");
            continue;
        };
        if doc.meta.get("herleitung").and_then(Value::as_bool) == Some(true) {
            k.herleitungen.insert(id.clone());
        }
        if !text(&doc, "art").is_some_and(|a| STUFEN_ARTEN.contains(&a.as_str())) {
            continue;
        }
        let Some(Value::Sequence(themen)) = doc.meta.get("themen") else {
            continue;
        };
        for thema in themen.iter().filter_map(Value::as_str) {
            if let Some(&i) = nach_id.get(thema.trim()) {
                if !k.themen[i].objekte.contains(&id) {
                    k.themen[i].objekte.push(id.clone());
                }
            }
        }
    }
    Ok(k)
}

fn mindestabstand(herleitungen: &BTreeSet<String>) -> impl Fn(&str) -> u32 + '_ {
    move |objekt| {
        if herleitungen.contains(objekt) {
            HERLEITUNG_ABSTAND
        } else {
            fortschritt::standard_abstand(objekt)
        }
    }
}

fn events(vault: &Vault) -> Result<Arc<log::LogRead>> {
    zuruecksetzen::lesen(vault, "fortschritt", Sicht::Lernstand)
}

/// Stage of every object in the vault, with the minimum distance of derivations applied.
/// Use this instead of calling [`fortschritt::stand`] directly, or derivations get the wrong
/// distance.
pub fn stand(vault: &Vault) -> Result<BTreeMap<String, Stand>> {
    let katalog = laden(vault)?;
    let log = events(vault)?;
    Ok(fortschritt::stand(
        &log.events,
        mindestabstand(&katalog.herleitungen),
    ))
}

/// The lowest of the given stages; `None` as soon as one is open, or if there are none.
fn niedrigste(stufen: impl IntoIterator<Item = Option<Stufe>>) -> Option<Stufe> {
    let mut low: Option<Stufe> = None;
    for s in stufen {
        let s = s?;
        low = Some(low.map_or(s, |l| l.min(s)));
    }
    low
}

/// Order of subjects: upcoming exams by date, then subjects with an exam but no date, then those
/// whose exam is over (most recent first), and fields last. Past exams must not crowd the top of
/// the list, and everything that takes the first subject with something open (Heute, the cards)
/// reaches a field only after university.
///
/// A priority set by hand moves a subject within the first two groups and nowhere else. The
/// default comes from the date, and an exam without one counts as "niedrig" behind the dated
/// ones, so that without `prio` the order stays exactly the one above.
fn fach_rang(f: &FachInfo, heute: NaiveDate) -> (u8, Prio, u8, i64) {
    match f.termin(heute) {
        Some(d) if d >= heute => (
            0,
            f.prio.unwrap_or(Prio::aus_tagen((d - heute).num_days())),
            0,
            i64::from(d.num_days_from_ce()),
        ),
        _ if f.gebiet => (3, Prio::Niedrig, 0, 0),
        None => (0, f.prio.unwrap_or(Prio::Niedrig), 1, 0),
        Some(d) => (2, Prio::Niedrig, 0, -i64::from(d.num_days_from_ce())),
    }
}

fn titel_reihenfolge(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase())
}

/// Topic order: `kapitel`, `knr`, `nr`, then title (FORMAT.md, "thema").
fn thema_reihenfolge(a: &ThemaInfo, b: &ThemaInfo) -> std::cmp::Ordering {
    a.reihenfolge
        .iter()
        .zip(&b.reihenfolge)
        .map(|(x, y)| x.total_cmp(y))
        .find(|o| o.is_ne())
        .unwrap_or(std::cmp::Ordering::Equal)
        .then_with(|| titel_reihenfolge(&a.titel, &b.titel))
}

/// A topic of one subject as other lists need it (e.g. the applets of a subject).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ThemaEintrag {
    pub id: String,
    pub titel: String,
    pub kapitel: Option<u32>,
    pub kapitel_titel: Option<String>,
    pub nr: Option<String>,
    pub applet: Option<String>,
}

/// The topics of one subject in display order, read with the same rules as the overview
/// (the folder decides the subject, the first file with an ID wins). `None` if there is no
/// subject with this ID.
pub(crate) fn themen_des_fachs(vault: &Vault, fach_id: &str) -> Result<Option<Vec<ThemaEintrag>>> {
    let katalog = laden(vault)?;
    let Some(index) = katalog.faecher.iter().position(|f| f.id == fach_id) else {
        return Ok(None);
    };
    let mut themen: Vec<&ThemaInfo> = katalog
        .themen
        .iter()
        .filter(|t| t.fach_index == index)
        .collect();
    themen.sort_by(|a, b| thema_reihenfolge(a, b));
    Ok(Some(
        themen
            .into_iter()
            .map(|t| ThemaEintrag {
                id: t.id.clone(),
                titel: t.titel.clone(),
                kapitel: t.kapitel,
                kapitel_titel: t.kapitel_titel.clone(),
                nr: t.nr.clone(),
                applet: t.applet.clone(),
            })
            .collect(),
    ))
}

/// [`faecher`] for the app: a topic whose stage events say nothing yet, but which was learned at
/// the whiteboard (lessons, questions, exercises), shows that as a stage and not as untouched
/// (feedback 5. 12., PF1: chapters 1 to 3 were done at the board and did not show). Computed from
/// the logs on every call, never stored. Never above "A?": the confirmed A stays with the
/// stage events, which need days between the proofs.
pub fn faecher_mit_tafel(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Uebersicht> {
    let mut u = faecher(vault, crate::heute::lerntag(jetzt))?;
    let ohne_ereignis =
        |t: &ThemaZeile| t.stufe.is_none() && t.verteilung.gesamt() == t.verteilung.offen;
    let braucht_tafel = u
        .faecher
        .iter()
        .flat_map(|f| f.themen.iter())
        .any(ohne_ereignis);
    if !braucht_tafel {
        return Ok(u);
    }
    let stand = crate::gehirn::lernstand::lernstand(vault, jetzt)?;
    // The plan's own reckoning: sheets, mock exams, lessons and the board, "alone" fully and
    // "with help" half. The same source as the plan progress, so both agree.
    let belege = crate::plan::fortschritt::Belege::laden(vault)?;
    for t in u.faecher.iter_mut().flat_map(|f| f.themen.iter_mut()) {
        if !ohne_ereignis(t) {
            continue;
        }
        let Some(id) = t.id.parse::<Id>().ok() else {
            continue;
        };
        let aus_tafel = stand.thema(id).and_then(|s| tafel_stufe(&stand, s));
        // Exercises count too: with help is "H" (practised), alone at most "A?".
        let aus_plan = match belege.thema_stand(id) {
            PostenStand::Offen => None,
            PostenStand::MitHilfe => Some(Stufe::H),
            PostenStand::Allein => Some(Stufe::AVorlaeufig),
        };
        if let Some(stufe) = aus_tafel.into_iter().chain(aus_plan).max() {
            // The distribution counts objects with stage events; it stays as it is so the
            // bars and the subject sum keep adding up.
            t.stufe = Some(stufe);
        }
    }
    Ok(u)
}

/// What the whiteboard evidence of a topic says: nothing without any, "A?" when it stands alone
/// (start and worked-through task alone, or every statement sits), else "H" (seen, with help).
fn tafel_stufe(
    stand: &crate::gehirn::lernstand::Lernstand,
    t: &crate::gehirn::lernstand::ThemaStand,
) -> Option<Stufe> {
    let belegt = t
        .schwaechste
        .iter()
        .any(|k| stand.knoten(*k).is_some_and(|k| k.belege > 0));
    if !belegt && t.anfang.gesamt + t.durchgerechnet.gesamt == 0 {
        return None;
    }
    let allein = t.anfang.allein > 0 && t.durchgerechnet.allein > 0;
    let sitzt = t.knoten > 0 && t.sitzt == t.knoten;
    Some(if allein || sitzt {
        Stufe::AVorlaeufig
    } else {
        Stufe::H
    })
}

pub fn faecher(vault: &Vault, heute: NaiveDate) -> Result<Uebersicht> {
    let katalog = laden(vault)?;
    let log = events(vault)?;
    let stand = fortschritt::stand(&log.events, mindestabstand(&katalog.herleitungen));
    let pausen = crate::pause::pausen(vault)?;

    let mut zeilen: Vec<(&FachInfo, Vec<&ThemaInfo>)> =
        katalog.faecher.iter().map(|f| (f, Vec::new())).collect();
    for thema in &katalog.themen {
        zeilen[thema.fach_index].1.push(thema);
    }
    zeilen.sort_by(|(a, _), (b, _)| {
        fach_rang(a, heute)
            .cmp(&fach_rang(b, heute))
            .then_with(|| titel_reihenfolge(&a.titel, &b.titel))
    });

    let faecher = zeilen
        .into_iter()
        .map(|(fach, mut themen)| {
            themen.sort_by(|a, b| thema_reihenfolge(a, b));
            let termin = fach.termin(heute);
            FachZeile {
                id: fach.id.clone(),
                titel: fach.titel.clone(),
                kurz: fach.kurz.clone(),
                datum: fach.datum,
                termin,
                tage_bis: termin.map(|d| (d - heute).num_days()),
                themen: themen
                    .into_iter()
                    .map(|t| ThemaZeile {
                        id: t.id.clone(),
                        titel: t.titel.clone(),
                        kapitel: t.kapitel,
                        kapitel_titel: t.kapitel_titel.clone(),
                        nr: t.nr.clone(),
                        verteilung: fortschritt::verteilung(
                            &stand,
                            t.objekte.iter().map(String::as_str),
                        ),
                        stufe: niedrigste(t.objekte.iter().map(|o| stand.get(o).map(|s| s.stufe))),
                    })
                    .collect(),
                angaben: fach.angaben.clone(),
                gebiet: fach.gebiet,
                prio: fach.prio,
                farbe: fach.farbe.clone(),
                pausiert: fach
                    .id
                    .parse()
                    .is_ok_and(|id| crate::pause::pausiert(&pausen, id, heute)),
                uebung_zweck: fach.uebung_zweck,
                notation: fach.notation,
            }
        })
        .collect();

    Ok(Uebersicht {
        faecher,
        kaputt: katalog.kaputt,
    })
}

/// The learning start of a subject (`start`). Unreadable counts as missing: it only decides
/// whether the plan can say anything, so it is no reason to report the subject as broken.
pub fn lernbeginn(vault: &Vault, fach_id: &str) -> Result<Option<NaiveDate>> {
    Ok(laden(vault)?
        .faecher
        .iter()
        .find(|f| f.id == fach_id)
        .and_then(|f| f.start))
}

/// Topic promotions since `seit`, newest first. Replays all promotions in time order and
/// reports a topic whenever its stage (the lowest of its objects) rises. The first stage a
/// topic ever gets is not a rise: nothing moved up, it merely started.
pub fn wirkungen(vault: &Vault, seit: DateTime<FixedOffset>) -> Result<Vec<Wirkung>> {
    let katalog = laden(vault)?;
    let log = events(vault)?;
    let uebergaenge = fortschritt::uebergaenge(&log.events, mindestabstand(&katalog.herleitungen));

    let mut themen_von: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, t) in katalog.themen.iter().enumerate() {
        for o in &t.objekte {
            themen_von.entry(o).or_default().push(i);
        }
    }

    let mut aktuell: BTreeMap<&str, Stufe> = BTreeMap::new();
    let mut bisher: Vec<Option<Stufe>> = vec![None; katalog.themen.len()];
    let mut out = Vec::new();
    for u in &uebergaenge {
        let Some((&objekt, indizes)) = themen_von.get_key_value(u.objekt.as_str()) else {
            continue;
        };
        aktuell.insert(objekt, u.nach);
        for &i in indizes {
            let thema = &katalog.themen[i];
            let neu = niedrigste(
                thema
                    .objekte
                    .iter()
                    .map(|o| aktuell.get(o.as_str()).copied()),
            );
            let alt = std::mem::replace(&mut bisher[i], neu);
            if let (Some(alt), Some(neu)) = (alt, neu) {
                if neu > alt && u.t >= seit {
                    out.push(Wirkung {
                        t: u.t,
                        fach: thema.fach.clone(),
                        thema: thema.id.clone(),
                        titel: thema.titel.clone(),
                        nach: neu,
                    });
                }
            }
        }
    }
    out.reverse();
    Ok(out)
}

/// Folder of the subject with this id. The folder name is free (Obsidian users rename it),
/// so the id in `fach.md` decides. Broken subjects are skipped; [`faecher`] reports them.
pub fn fach_verzeichnis(vault: &Vault, fach_id: &str) -> Result<Option<PathBuf>> {
    for dir in sorted_dir(&vault.path("faecher"))? {
        let Ok(doc) = objekte::lies_gepuffert(&dir.join("fach.md")) else {
            continue;
        };
        if text(&doc, "id").as_deref() == Some(fach_id) {
            return Ok(Some(dir));
        }
    }
    Ok(None)
}

/// An exam together with where it lives.
#[derive(Debug, Clone, PartialEq)]
pub struct GefundenePruefung {
    pub pruefung: Pruefung,
    pub datei: PathBuf,
    /// ID of the subject whose folder contains the exam.
    pub fach: String,
}

/// Finds an exam by id across all subjects. The folder, not the exam's own `fach` field,
/// decides which subject it belongs to (same rule as for topics).
pub fn finde_pruefung(vault: &Vault, id: Id) -> Result<Option<GefundenePruefung>> {
    for dir in sorted_dir(&vault.path("faecher"))? {
        let Ok(doc) = objekte::lies_gepuffert(&dir.join("fach.md")) else {
            continue;
        };
        let Some(fach) = text(&doc, "id") else {
            continue;
        };
        let (geladen, _) = altpruefung::lade_fach_mit_pfaden(&dir)?;
        if let Some((pruefung, datei)) = geladen.into_iter().find(|(p, _)| p.id == id) {
            return Ok(Some(GefundenePruefung {
                pruefung,
                datei,
                fach,
            }));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn day(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn t(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    struct Fixture {
        _dir: tempfile::TempDir,
        vault: Vault,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        Fixture { _dir: dir, vault }
    }

    fn write(path: PathBuf, content: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    }

    impl Fixture {
        fn fach(&self, id: &str, titel: &str, extra: &str) {
            write(
                self.vault.path(&format!("faecher/{id}-x/fach.md")),
                &format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: {titel}\n{extra}---\n"),
            );
        }

        fn thema(&self, fach: &str, id: &str, titel: &str, extra: &str) {
            write(
                self.vault
                    .path(&format!("faecher/{fach}-x/themen/{id}-x.md")),
                &format!("---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {titel}\n{extra}---\n"),
            );
        }

        fn knoten(&self, id: &str, art: &str, themen: &[&str], extra: &str) {
            let liste = themen.join(", ");
            write(
                self.vault.path(&format!("knoten/{id}-x.md")),
                &format!(
                    "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: K {id}\nart: {art}\nthemen: [{liste}]\n{extra}---\n"
                ),
            );
        }

        fn stufe(&self, at: &str, objekt: &str, stufe: &str) {
            self.event(json!({"art": "stufe", "t": at, "objekt": objekt, "stufe": stufe}));
        }

        fn probe(&self, at: &str, objekt: &str, bestanden: bool) {
            self.event(
                json!({"art": "belastungsprobe", "t": at, "objekt": objekt, "bestanden": bestanden}),
            );
        }

        fn event(&self, v: serde_json::Value) {
            log::append(
                &self.vault.path("fortschritt"),
                "pc",
                v.as_object().unwrap().clone(),
            )
            .unwrap();
        }

        fn uebersicht(&self, heute: &str) -> Uebersicht {
            faecher(&self.vault, day(heute)).unwrap()
        }
    }

    #[test]
    fn a_topic_learned_at_the_whiteboard_shows_a_stage_in_the_app_overview() {
        let f = fixture();
        let (fach, linsen, spiegel) = (
            "01M61H2D000000000000000F11",
            "01M61H2D000000000000000T11",
            "01M61H2D000000000000000T12",
        );
        f.fach(fach, "Optik", "");
        f.thema(fach, linsen, "Linsen", "");
        f.thema(fach, spiegel, "Spiegel", "");
        let log = |e: serde_json::Value| {
            log::append(
                &f.vault.path("sitzungen"),
                "pc",
                e.as_object().unwrap().clone(),
            )
            .unwrap();
        };
        log(
            json!({"art": "wb_plan", "brett": "B", "plan": "P1", "ablauf": "lektion",
                   "thema": linsen, "schritte": [{"titel": "A"}], "t": "2026-11-20T10:00:00+01:00"}),
        );
        // With help only: seen, not alone.
        log(
            json!({"art": "wb_teilaufgabe", "brett": "B", "plan": "P1", "schritt": 0, "teil": 0,
                   "hilfe": 2, "thema": linsen, "t": "2026-11-20T10:10:00+01:00"}),
        );
        let jetzt = t("2026-11-26T12:00:00+01:00");
        // The plain overview knows only the stage events and shows nothing yet.
        assert!(f.uebersicht("2026-11-26").faecher[0]
            .themen
            .iter()
            .all(|z| z.stufe.is_none()));

        let u = faecher_mit_tafel(&f.vault, jetzt).unwrap();
        let zeile = |u: &Uebersicht, id: &str| {
            u.faecher[0]
                .themen
                .iter()
                .find(|z| z.id == id)
                .unwrap()
                .clone()
        };
        assert_eq!(zeile(&u, linsen).stufe, Some(Stufe::H));
        let verteilung = zeile(&u, linsen).verteilung;
        let ohne = f.uebersicht("2026-11-26");
        let roh = ohne.faecher[0]
            .themen
            .iter()
            .find(|z| z.id == linsen)
            .unwrap();
        assert_eq!(verteilung.offen, roh.verteilung.offen);
        assert_eq!(verteilung.gesamt(), roh.verteilung.gesamt());
        assert_eq!(verteilung.h, 0);
        // Untouched stays untouched, and nothing was stored: the plain call still shows none.
        assert_eq!(zeile(&u, spiegel).stufe, None);
        assert!(f.uebersicht("2026-11-26").faecher[0]
            .themen
            .iter()
            .all(|z| z.stufe.is_none()));

        // Start and worked-through task alone: "A?", never "A".
        log(
            json!({"art": "wb_ansatz", "brett": "B", "plan": "P1", "schritt": 0, "teil": 0,
                   "urteil": "allein", "hilfe": 0, "thema": linsen, "t": "2026-11-21T10:05:00+01:00"}),
        );
        log(
            json!({"art": "wb_teilaufgabe", "brett": "B", "plan": "P1", "schritt": 0, "teil": 0,
                   "hilfe": 0, "thema": linsen, "t": "2026-11-21T10:10:00+01:00"}),
        );
        let u = faecher_mit_tafel(&f.vault, jetzt).unwrap();
        assert_eq!(zeile(&u, linsen).stufe, Some(Stufe::AVorlaeufig));

        // A stage event wins: the legacy record is not overwritten by the derivation.
        let knoten = "01M61H2D000000000000000K11";
        f.knoten(knoten, "aufgabe", &[linsen], "");
        f.stufe("2026-11-22T10:00:00+01:00", knoten, "C");
        let u = faecher_mit_tafel(&f.vault, jetzt).unwrap();
        assert_eq!(zeile(&u, linsen).stufe, Some(Stufe::C));
    }

    #[test]
    fn a_task_worked_through_alone_counts_as_a_provisional_a_in_the_app_overview() {
        let f = fixture();
        let (fach, linsen) = ("01M61H2D000000000000000F11", "01M61H2D000000000000000T11");
        f.fach(fach, "Optik", "");
        f.thema(fach, linsen, "Linsen", "");
        let log = |e: serde_json::Value| {
            log::append(
                &f.vault.path("sitzungen"),
                "pc",
                e.as_object().unwrap().clone(),
            )
            .unwrap();
        };
        log(
            json!({"art": "wb_plan", "brett": "B", "plan": "P1", "ablauf": "lektion",
                   "thema": linsen, "schritte": [{"titel": "A"}], "t": "2026-11-20T10:00:00+01:00"}),
        );
        // Alone, but no start (`wb_ansatz`): the ring "bereit" wants both, the stage already
        // counts the exercise as practised alone, as the plan progress does.
        log(
            json!({"art": "wb_teilaufgabe", "brett": "B", "plan": "P1", "schritt": 0, "teil": 0,
                   "hilfe": 0, "thema": linsen, "t": "2026-11-21T10:10:00+01:00"}),
        );
        let u = faecher_mit_tafel(&f.vault, t("2026-11-26T12:00:00+01:00")).unwrap();
        assert_eq!(u.faecher[0].themen[0].stufe, Some(Stufe::AVorlaeufig));
    }

    fn ids(u: &Uebersicht) -> Vec<&str> {
        u.faecher.iter().map(|f| f.id.as_str()).collect()
    }

    #[test]
    fn empty_vault_has_no_subjects() {
        let f = fixture();
        let u = f.uebersicht("2026-11-01");
        assert!(u.faecher.is_empty() && u.kaputt.is_empty());
        assert!(wirkungen(&f.vault, t("2026-01-01T00:00:00+01:00"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn subjects_sorted_by_next_exam_without_date_after_past_and_fields_last() {
        let f = fixture();
        f.fach("F1", "Ohne Prüfung", "");
        f.fach("F2", "Spaet", "datum: 2027-02-10\n");
        f.fach("F3", "Frueh", "datum: 2026-12-01\n");
        f.fach("F4", "Vorbei", "datum: 2026-10-01\n");
        f.fach("F5", "Heute", "datum: 2026-11-01\n");
        f.fach("F6", "Auch ohne", "");
        f.fach("F7", "Ohne Termin", "prof: Beispiel\n");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(ids(&u), ["F5", "F3", "F2", "F7", "F4", "F6", "F1"]);
    }

    #[test]
    fn a_subject_without_any_exam_is_a_field() {
        let f = fixture();
        f.fach("F1", "Schwarze Löcher", "");
        f.fach("F2", "Termin", "datum: 2026-12-01\n");
        f.fach("F3", "Prüfer", "prof: Beispiel\n");
        f.fach("F4", "Vertippt", "datum: 13.11.\n");
        f.fach("F5", "Vorbei", "datum: 2026-10-01\n");
        f.fach("F6", "Altprüfung", "");
        f.fach("F7", "Mit KI-Probe", "");
        let pruefung = |dir: &str, art: &str| {
            let ordner = f.vault.path(&format!("faecher/{dir}-x/pruefungen"));
            std::fs::create_dir_all(&ordner).unwrap();
            let text =
                format!("---\nid: P{dir}\ntyp: pruefung\nschema: 1\ntitel: P\nart: {art}\n---\n");
            std::fs::write(ordner.join("p.md"), text).unwrap();
        };
        pruefung("F6", "pruefung");
        pruefung("F7", "ki_probe");

        let u = f.uebersicht("2026-11-01");
        let gebiete: Vec<&str> = u
            .faecher
            .iter()
            .filter(|f| f.gebiet)
            .map(|f| f.id.as_str())
            .collect();
        assert_eq!(gebiete, ["F7", "F1"]);
    }

    #[test]
    fn the_field_uni_only_lifts_and_a_date_always_makes_a_subject() {
        let f = fixture();
        f.fach("F1", "Optik", "uni: true\n");
        f.fach("F2", "Nein", "uni: false\n");
        f.fach("F3", "Text", "uni: ja\n");
        f.fach("F4", "Termin", "uni: false\ndatum: 2026-12-01\n");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(ids(&u), ["F4", "F1", "F2", "F3"]);
        let gebiet: Vec<bool> = u.faecher.iter().map(|f| f.gebiet).collect();
        assert_eq!(gebiet, [false, false, true, true]);
    }

    #[test]
    fn exercise_sheets_do_not_turn_a_field_into_a_subject() {
        let f = fixture();
        f.fach("F1", "Blatt", "");
        write(
            f.vault.path("faecher/F1-x/pruefungen/b.md"),
            "---\nid: B1\ntyp: pruefung\nschema: 1\ntitel: Blatt 1\nart: uebung\n---\n",
        );
        assert!(f.uebersicht("2026-11-01").faecher[0].gebiet);
    }

    #[test]
    fn colour_and_pause_come_with_the_subject() {
        let f = fixture();
        let e4 = Id::new().to_string();
        f.fach("F1", "Mit Farbe", "farbe: '#3a6ea5'\n");
        f.fach("F2", "Falsche Farbe", "farbe: blau\n");
        f.fach(&e4, "E4", "");
        let tag = |s: &str| s.parse::<NaiveDate>().unwrap();
        crate::pause::pausieren(&f.vault, e4.parse().unwrap(), tag("2026-11-01"), None).unwrap();
        let u = f.uebersicht("2026-11-02");
        let zeile = |id: &str| u.faecher.iter().find(|f| f.id == id).unwrap().clone();
        assert_eq!(zeile("F1").farbe.as_deref(), Some("#3a6ea5"));
        assert_eq!(zeile("F2").farbe, None, "an invalid colour is none");
        assert!(zeile(&e4).pausiert);
        assert!(!zeile("F1").pausiert);
        assert_eq!(
            zeile("F1").uebung_zweck,
            Zweck::Koennen,
            "missing: to master"
        );
        assert_eq!(zeile("F1").notation, Schreibweise::Skriptum);
        // Before the pause the subject was not paused.
        assert!(!f
            .uebersicht("2026-10-31")
            .faecher
            .iter()
            .any(|f| f.pausiert));
    }

    #[test]
    fn priority_moves_exams_to_come_and_nothing_else() {
        let f = fixture();
        f.fach("F1", "Bald", "datum: 2026-11-10\n");
        f.fach("F2", "Spaet", "datum: 2027-03-01\nprio: hoch\n");
        f.fach("F3", "Mitte", "datum: 2026-12-01\nprio: niedrig\n");
        f.fach("F4", "Ohne Termin", "uni: true\nprio: hoch\n");
        f.fach("F5", "Vorbei", "datum: 2026-10-01\nprio: hoch\n");
        f.fach("F6", "Bereich", "prio: hoch\n");
        f.fach("F7", "Vertippt", "uni: true\nprio: dringend\n");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(ids(&u), ["F1", "F2", "F4", "F3", "F7", "F5", "F6"]);
        let prio = |id: &str| u.faecher.iter().find(|f| f.id == id).unwrap().prio;
        assert_eq!(prio("F2"), Some(Prio::Hoch));
        assert_eq!(prio("F1"), None);
        assert_eq!(prio("F7"), None, "a typo is no priority");
    }

    #[test]
    fn a_hand_set_priority_ends_with_the_exam() {
        let f = fixture();
        f.fach("F1", "A", "datum: 2026-10-05\nprio: niedrig\n");
        f.fach("F2", "B", "datum: 2026-10-20\nprio: hoch\n");
        // Before the exams the priority decides, afterwards the most recent one stands first.
        assert_eq!(ids(&f.uebersicht("2026-10-01")), ["F2", "F1"]);
        assert_eq!(ids(&f.uebersicht("2026-11-01")), ["F2", "F1"]);
        let f = fixture();
        f.fach("F1", "A", "datum: 2026-10-20\nprio: niedrig\n");
        f.fach("F2", "B", "datum: 2026-10-05\nprio: hoch\n");
        assert_eq!(ids(&f.uebersicht("2026-10-01")), ["F2", "F1"]);
        assert_eq!(ids(&f.uebersicht("2026-11-01")), ["F1", "F2"]);
    }

    #[test]
    fn a_field_stays_out_of_the_json_of_a_subject() {
        let f = fixture();
        f.fach("F1", "Uni", "datum: 2026-12-01\n");
        f.fach("F2", "Gebiet", "");
        let u = serde_json::to_value(f.uebersicht("2026-11-01")).unwrap();
        assert!(u["faecher"][0].get("gebiet").is_none());
        assert_eq!(u["faecher"][1]["gebiet"], true);
    }

    #[test]
    fn days_until_exam_are_calendar_days_and_negative_afterwards() {
        let f = fixture();
        f.fach("F1", "A", "datum: 2026-11-11\nkurz: AN1\n");
        f.fach("F2", "B", "datum: 2026-10-30\n");
        f.fach("F3", "C", "datum: 2026-11-01\n");
        f.fach("F4", "D", "");
        let u = f.uebersicht("2026-11-01");
        let tage: Vec<_> = u
            .faecher
            .iter()
            .map(|f| (f.id.as_str(), f.tage_bis))
            .collect();
        // F4 has no exam at all: a field stands behind even the exam that is over.
        assert_eq!(
            tage,
            [
                ("F3", Some(0)),
                ("F1", Some(10)),
                ("F2", Some(-2)),
                ("F4", None)
            ]
        );
        assert_eq!(u.faecher[1].kurz.as_deref(), Some("AN1"));
        assert_eq!(u.faecher[1].datum, Some(day("2026-11-11")));
    }

    #[test]
    fn of_several_exam_dates_the_next_one_ahead_counts() {
        let f = fixture();
        // Optik: Test 1 is over, Test 2 and the exam are still ahead.
        f.fach(
            "F1",
            "Optik",
            "datum: 2026-11-20\ntermine:\n- {datum: 2027-01-30, text: Klausur}\n- {datum: 2026-12-11, text: Test 2}\n",
        );
        f.fach("F2", "Spaet", "datum: 2027-01-10\n");
        let u = f.uebersicht("2026-11-30");
        assert_eq!(ids(&u), ["F1", "F2"]);
        assert_eq!(u.faecher[0].termin, Some(day("2026-12-11")));
        assert_eq!(u.faecher[0].tage_bis, Some(11));
        // `datum` stays the value of the file, so editing it never overwrites Test 1 with Test 2.
        assert_eq!(u.faecher[0].datum, Some(day("2026-11-20")));
        // All of them over: the last one, so the subject sorts as recently over.
        let u = f.uebersicht("2027-02-01");
        assert_eq!(ids(&u), ["F1", "F2"]);
        assert_eq!(u.faecher[0].termin, Some(day("2027-01-30")));
        assert_eq!(u.faecher[0].tage_bis, Some(-2));
    }

    #[test]
    fn invalid_date_is_reported_but_subject_stays() {
        let f = fixture();
        f.fach("F1", "A", "datum: irgendwann\n");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(ids(&u), ["F1"]);
        assert_eq!(u.faecher[0].tage_bis, None);
        assert_eq!(u.kaputt.len(), 1);
        assert_eq!(u.kaputt[0].pfad, "faecher/F1-x/fach.md");
    }

    #[test]
    fn topics_sorted_by_chapter_then_numbers_then_title() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Zeta", "");
        f.thema("F1", "T2", "alpha", "");
        f.thema("F1", "T3", "Spaet", "kapitel: 2\nknr: 1\n");
        f.thema("F1", "T4", "Mitte", "kapitel: 1\nknr: 2\nnr: 3\n");
        f.thema("F1", "T5", "Erst", "kapitel: 1\nknr: 2\nnr: 1\n");
        f.thema("F1", "T6", "Zahl als Text", "kapitel: '1'\nknr: 10\n");
        let u = f.uebersicht("2026-11-01");
        let titel: Vec<_> = u.faecher[0].themen.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(titel, ["T5", "T4", "T6", "T3", "T2", "T1"]);
        assert_eq!(u.faecher[0].themen[0].nr.as_deref(), Some("1"));
        assert_eq!(u.faecher[0].themen[5].nr, None);
    }

    #[test]
    fn topic_carries_chapter_number_and_title() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema(
            "F1",
            "T1",
            "Gitter",
            "kapitel: 1
kapitel_titel: Kristallstruktur
nr: 2
",
        );
        f.thema(
            "F1",
            "T2",
            "Als Text",
            "kapitel: '3'
",
        );
        f.thema(
            "F1",
            "T3",
            "Bruch",
            "kapitel: 1.5
kapitel_titel: '  '
",
        );
        f.thema("F1", "T4", "Ohne", "");
        let u = f.uebersicht("2026-11-01");
        let t = |id: &str| u.faecher[0].themen.iter().find(|t| t.id == id).unwrap();
        assert_eq!(t("T1").kapitel, Some(1));
        assert_eq!(t("T1").kapitel_titel.as_deref(), Some("Kristallstruktur"));
        assert_eq!(t("T1").nr.as_deref(), Some("2"));
        assert_eq!(t("T2").kapitel, Some(3));
        // Not a whole number: no chapter, and a blank title counts as none.
        assert_eq!(t("T3").kapitel, None);
        assert_eq!(t("T3").kapitel_titel, None);
        assert_eq!(t("T4").kapitel, None);
    }

    #[test]
    fn duplicate_subject_id_is_reported_and_the_copy_ignored() {
        let f = fixture();
        f.fach("F1", "Original", "datum: 2026-12-01\n");
        write(
            f.vault.path("faecher/F1-z-kopie/fach.md"),
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: Kopie\n---\n",
        );
        write(
            f.vault.path("faecher/F1-z-kopie/themen/T9-x.md"),
            "---\nid: T9\ntyp: thema\nschema: 1\ntitel: Aus Kopie\n---\n",
        );
        f.thema("F1", "T1", "Eigenes", "");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(u.faecher.len(), 1);
        assert_eq!(u.faecher[0].titel, "Original");
        let titel: Vec<_> = u.faecher[0].themen.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(titel, ["T1"]);
        assert_eq!(u.kaputt.len(), 1);
        assert_eq!(u.kaputt[0].pfad, "faecher/F1-z-kopie/fach.md");
        assert!(u.kaputt[0].grund.contains("duplicate id F1"));
    }

    #[test]
    fn duplicate_topic_id_is_reported_and_stays_with_its_own_subject() {
        let f = fixture();
        f.fach("F1", "A", "datum: 2026-12-01\n");
        f.fach("F2", "B", "datum: 2026-12-02\n");
        f.thema("F1", "T1", "Erstes", "");
        f.thema("F2", "T1", "Doppelt", "");
        f.thema("F2", "T2", "Anderes", "");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(u.faecher[0].themen.len(), 1);
        assert_eq!(u.faecher[0].themen[0].titel, "Erstes");
        assert_eq!(u.faecher[1].themen.len(), 1);
        assert_eq!(u.faecher[1].themen[0].id, "T2");
        assert_eq!(u.kaputt.len(), 1);
        assert!(u.kaputt[0].grund.contains("duplicate id T1"));
    }

    #[test]
    fn topic_belongs_to_the_subject_folder_it_lies_in() {
        let f = fixture();
        f.fach("F1", "A", "datum: 2026-12-01\n");
        f.fach("F2", "B", "datum: 2026-12-02\n");
        f.thema("F2", "T1", "In B", "fach: F1\n");
        let u = f.uebersicht("2026-11-01");
        assert!(u.faecher[0].themen.is_empty());
        assert_eq!(u.faecher[1].themen[0].id, "T1");
    }

    #[test]
    fn topic_stage_is_the_lowest_of_its_objects() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Thema", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.knoten("K2", "aufgabe", &["T1"], "");
        f.knoten("K3", "aufgabe", &["T1"], "");
        f.stufe("2026-10-20T10:00:00+02:00", "K1", "A");
        f.stufe("2026-10-20T10:00:00+02:00", "K2", "H");
        f.stufe("2026-10-20T10:00:00+02:00", "K3", "C");
        let z = &f.uebersicht("2026-11-01").faecher[0].themen[0];
        assert_eq!(z.stufe, Some(Stufe::C));
        assert_eq!(
            z.verteilung,
            Verteilung {
                c: 1,
                h: 1,
                a_vorlaeufig: 0,
                a: 1,
                offen: 0
            }
        );

        f.stufe("2026-10-21T10:00:00+02:00", "K3", "A");
        f.stufe("2026-10-21T10:00:00+02:00", "K2", "A?");
        let z = &f.uebersicht("2026-11-01").faecher[0].themen[0];
        assert_eq!(z.stufe, Some(Stufe::AVorlaeufig));

        f.stufe("2026-10-22T10:00:00+02:00", "K2", "A");
        let z = &f.uebersicht("2026-11-01").faecher[0].themen[0];
        assert_eq!(z.stufe, Some(Stufe::A));
    }

    #[test]
    fn open_object_or_no_object_means_no_stage() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Mit offenem", "");
        f.thema("F1", "T2", "Zuletzt leer", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.knoten("K2", "methode", &["T1"], "");
        f.stufe("2026-10-20T10:00:00+02:00", "K1", "A");
        let u = f.uebersicht("2026-11-01");
        let t1 = &u.faecher[0].themen[0];
        assert_eq!((t1.id.as_str(), t1.stufe), ("T1", None));
        assert_eq!((t1.verteilung.a, t1.verteilung.offen), (1, 1));
        let t2 = &u.faecher[0].themen[1];
        assert_eq!((t2.id.as_str(), t2.stufe), ("T2", None));
        assert_eq!(t2.verteilung.gesamt(), 0);
    }

    #[test]
    fn only_methods_and_tasks_of_the_topic_count() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Eins", "");
        f.thema("F1", "T2", "Zwei", "");
        f.knoten("K1", "formel", &["T1"], "");
        f.knoten("K2", "begriff", &["T1"], "");
        f.knoten("K3", "methode", &["T1", "T2"], "");
        f.knoten("K4", "aufgabe", &["T2", "unbekannt"], "");
        f.knoten("K5", "methode", &[], "");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(u.faecher[0].themen[0].verteilung.gesamt(), 1);
        assert_eq!(u.faecher[0].themen[1].verteilung.gesamt(), 2);
        assert!(u.kaputt.is_empty());
    }

    #[test]
    fn broken_files_are_reported_and_the_rest_survives() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Gut", "");
        write(
            f.vault.path("faecher/F1-x/themen/kaputt.md"),
            "---\nid: T9\ntitel: [\n---\n",
        );
        write(
            f.vault.path("faecher/F1-x/themen/ohne-id.md"),
            "Nur Text ohne Frontmatter\n",
        );
        write(f.vault.path("knoten/k.md"), "---\nid: K1\nunclosed\n");
        write(f.vault.path("faecher/F9-leer/.gitkeep"), "");
        f.knoten("K2", "methode", &["T1"], "");
        let u = f.uebersicht("2026-11-01");
        assert_eq!(u.faecher.len(), 1);
        assert_eq!(u.faecher[0].themen.len(), 1);
        assert_eq!(u.faecher[0].themen[0].verteilung.offen, 1);
        let mut pfade: Vec<_> = u.kaputt.iter().map(|k| k.pfad.as_str()).collect();
        pfade.sort();
        assert_eq!(
            pfade,
            [
                "faecher/F1-x/themen/kaputt.md",
                "faecher/F1-x/themen/ohne-id.md",
                "faecher/F9-leer/fach.md",
                "knoten/k.md"
            ]
        );
    }

    #[test]
    fn broken_log_lines_do_not_break_the_overview() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Thema", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.stufe("2026-10-20T10:00:00+02:00", "K1", "H");
        let path = f.vault.path("fortschritt").join("pc-2026-10.jsonl");
        let mut s = std::fs::read_to_string(&path).unwrap();
        s.push_str("{\"art\":\"stufe\",\"obj");
        std::fs::write(&path, s).unwrap();
        let u = f.uebersicht("2026-11-01");
        assert_eq!(u.faecher[0].themen[0].stufe, Some(Stufe::H));
    }

    #[test]
    fn derivations_need_three_days_before_a() {
        let f = fixture();
        f.fach("F1", "A", "");
        f.thema("F1", "T1", "Thema", "");
        f.knoten("K1", "methode", &["T1"], "herleitung: true\n");
        f.knoten("K2", "methode", &["T1"], "herleitung: false\n");
        for k in ["K1", "K2"] {
            f.stufe("2026-11-01T10:00:00+01:00", k, "A?");
        }
        // The next day is enough for a normal object, not for a derivation.
        f.probe("2026-11-02T10:00:00+01:00", "K1", true);
        f.probe("2026-11-02T10:00:00+01:00", "K2", true);
        let s = stand(&f.vault).unwrap();
        assert_eq!(s["K1"].stufe, Stufe::AVorlaeufig);
        assert_eq!(s["K2"].stufe, Stufe::A);
        assert_eq!(
            s["K1"].probe_faellig_ab,
            Some(t("2026-11-04T00:00:00+01:00"))
        );

        f.probe("2026-11-03T23:00:00+01:00", "K1", true);
        assert_eq!(stand(&f.vault).unwrap()["K1"].stufe, Stufe::AVorlaeufig);
        f.probe("2026-11-04T08:00:00+01:00", "K1", true);
        assert_eq!(stand(&f.vault).unwrap()["K1"].stufe, Stufe::A);
        let z = &f.uebersicht("2026-11-05").faecher[0].themen[0];
        assert_eq!(z.stufe, Some(Stufe::A));
    }

    fn seit() -> DateTime<FixedOffset> {
        t("2026-10-25T00:00:00+01:00")
    }

    #[test]
    fn effect_only_when_the_whole_topic_moves_up() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.thema("F1", "T1", "Grenzwerte", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.knoten("K2", "aufgabe", &["T1"], "");
        // First stages: the topic starts, nothing moves up.
        f.stufe("2026-10-26T10:00:00+01:00", "K1", "C");
        f.stufe("2026-10-26T10:05:00+01:00", "K2", "C");
        assert!(wirkungen(&f.vault, seit()).unwrap().is_empty());
        // One object alone does not lift the topic.
        f.stufe("2026-10-27T10:00:00+01:00", "K1", "H");
        assert!(wirkungen(&f.vault, seit()).unwrap().is_empty());
        // The second one does.
        f.stufe("2026-10-28T10:00:00+01:00", "K2", "H");
        let w = wirkungen(&f.vault, seit()).unwrap();
        assert_eq!(
            w,
            [Wirkung {
                t: t("2026-10-28T10:00:00+01:00"),
                fach: "F1".into(),
                thema: "T1".into(),
                titel: "Grenzwerte".into(),
                nach: Stufe::H,
            }]
        );
    }

    #[test]
    fn effect_for_a_requires_a_confirmed_probe_and_lists_newest_first() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.thema("F1", "T1", "Eins", "");
        f.thema("F1", "T2", "Zwei", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.knoten("K2", "methode", &["T2"], "");
        f.stufe("2026-10-26T10:00:00+01:00", "K1", "H");
        f.stufe("2026-10-26T10:00:00+01:00", "K2", "H");
        f.stufe("2026-10-27T10:00:00+01:00", "K1", "A?");
        f.stufe("2026-10-27T11:00:00+01:00", "K2", "A?");
        // A test the same day counts as information only.
        f.probe("2026-10-27T12:00:00+01:00", "K1", true);
        f.probe("2026-10-28T09:00:00+01:00", "K2", true);
        f.probe("2026-10-28T10:00:00+01:00", "K1", true);
        let w = wirkungen(&f.vault, seit()).unwrap();
        let kurz: Vec<_> = w.iter().map(|w| (w.thema.as_str(), w.nach)).collect();
        assert_eq!(
            kurz,
            [
                ("T1", Stufe::A),
                ("T2", Stufe::A),
                ("T2", Stufe::AVorlaeufig),
                ("T1", Stufe::AVorlaeufig)
            ]
        );
    }

    #[test]
    fn effects_before_the_cutoff_and_failed_tests_do_not_count() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.thema("F1", "T1", "Eins", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.stufe("2026-10-01T10:00:00+01:00", "K1", "C");
        f.stufe("2026-10-02T10:00:00+01:00", "K1", "H");
        f.stufe("2026-10-26T10:00:00+01:00", "K1", "A?");
        f.probe("2026-10-28T10:00:00+01:00", "K1", false);
        f.probe("2026-10-29T10:00:00+01:00", "K1", false);
        let w = wirkungen(&f.vault, seit()).unwrap();
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].nach, Stufe::AVorlaeufig);
        // Everything is old for a later cutoff.
        assert!(wirkungen(&f.vault, t("2026-11-01T00:00:00+01:00"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn shared_object_lifts_every_topic_it_belongs_to() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.thema("F1", "T1", "Eins", "");
        f.thema("F1", "T2", "Zwei", "");
        f.knoten("K1", "methode", &["T1", "T2"], "");
        f.stufe("2026-10-26T10:00:00+01:00", "K1", "C");
        f.stufe("2026-10-27T10:00:00+01:00", "K1", "H");
        let w = wirkungen(&f.vault, seit()).unwrap();
        assert_eq!(w.len(), 2);
        assert!(w.iter().all(|w| w.nach == Stufe::H));
    }

    #[test]
    fn derivation_effect_waits_for_three_days() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.thema("F1", "T1", "Eins", "");
        f.knoten("K1", "methode", &["T1"], "herleitung: true\n");
        f.stufe("2026-10-26T10:00:00+01:00", "K1", "A?");
        f.probe("2026-10-27T10:00:00+01:00", "K1", true);
        // A first stage alone is no rise.
        assert!(wirkungen(&f.vault, seit()).unwrap().is_empty());
        f.stufe("2026-10-25T10:00:00+01:00", "K1", "H");
        assert_eq!(wirkungen(&f.vault, seit()).unwrap().len(), 1);
        f.probe("2026-10-29T10:00:00+01:00", "K1", true);
        let w = wirkungen(&f.vault, seit()).unwrap();
        assert_eq!(w[0].nach, Stufe::A);
        assert_eq!(w[0].t, t("2026-10-29T10:00:00+01:00"));
    }

    #[test]
    fn serializes_for_the_app() {
        let f = fixture();
        f.fach("F1", "A", "datum: 2026-11-11\n");
        f.thema("F1", "T1", "Thema", "");
        f.knoten("K1", "methode", &["T1"], "");
        f.stufe("2026-10-26T10:00:00+01:00", "K1", "A?");
        let v = serde_json::to_value(f.uebersicht("2026-11-01")).unwrap();
        let fach = &v["faecher"][0];
        assert_eq!(fach["datum"], "2026-11-11");
        assert_eq!(fach["tage_bis"], 10);
        assert_eq!(fach["themen"][0]["stufe"], "A?");
        assert_eq!(fach["themen"][0]["verteilung"]["a_vorlaeufig"], 1);
        assert!(v["kaputt"].as_array().unwrap().is_empty());
    }

    #[test]
    fn exam_details_come_along_and_a_subject_without_them_has_none() {
        let f = fixture();
        f.fach("F1", "Analysis", "prof: Beispiel\n");
        f.fach("F2", "Yoga", "");
        let u = faecher(&f.vault, day("2026-01-01")).unwrap();
        let von = |t: &str| u.faecher.iter().find(|x| x.titel == t).unwrap();
        let a = von("Analysis").angaben.as_ref().unwrap();
        assert_eq!(a.prof.as_deref(), Some("Beispiel"));
        assert_eq!(von("Yoga").angaben, None);
        let json = serde_json::to_value(von("Yoga")).unwrap();
        assert!(json.get("angaben").is_none());
    }

    #[test]
    fn fach_verzeichnis_finds_the_folder_by_id_not_by_name() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.fach("F2", "Lineare Algebra", "");
        let dir = fach_verzeichnis(&f.vault, "F2").unwrap().unwrap();
        assert!(dir.ends_with("F2-x"));
        assert_eq!(fach_verzeichnis(&f.vault, "F9").unwrap(), None);
    }

    #[test]
    fn fach_verzeichnis_skips_broken_subjects() {
        let f = fixture();
        write(
            f.vault.path("faecher/kaputt/fach.md"),
            "---\ntitel: [x\n---\n",
        );
        f.fach("F1", "Analysis", "");
        assert!(fach_verzeichnis(&f.vault, "F1").unwrap().is_some());
    }

    #[test]
    fn finde_pruefung_returns_exam_file_and_subject() {
        let f = fixture();
        f.fach("F1", "Analysis", "");
        f.fach("F2", "Algebra", "");
        let id = Id::new();
        write(
            f.vault.path("faecher/F2-x/pruefungen/p.md"),
            &format!(
                "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\n---\n"
            ),
        );
        let g = finde_pruefung(&f.vault, id).unwrap().unwrap();
        assert_eq!(g.pruefung.titel, "Klausur");
        assert_eq!(g.fach, "F2");
        assert!(g.datei.ends_with("p.md"));
        assert!(finde_pruefung(&f.vault, Id::new()).unwrap().is_none());
    }

    #[test]
    fn laden_und_hat_altpruefung_invalidieren_lesepuffer_bei_aenderung() {
        use std::fs::{File, FileTimes};
        use std::time::{Duration, SystemTime};

        let f = fixture();
        let alt = SystemTime::now() - Duration::from_secs(3600);
        let set_time = |path: &Path, zeit: SystemTime| {
            let file = File::options().write(true).open(path).unwrap();
            file.set_times(FileTimes::new().set_modified(zeit)).unwrap();
        };

        f.fach("F1", "Alt", "");
        f.thema("F1", "T1", "Thema Alt", "");
        f.knoten("K1", "methode", &["T1"], "");
        let fach_pfad = f.vault.path("faecher/F1-x/fach.md");
        let thema_pfad = f.vault.path("faecher/F1-x/themen/T1-x.md");
        let knoten_pfad = f.vault.path("knoten/K1-x.md");
        let pruefung_pfad = f.vault.path("faecher/F1-x/pruefungen/p.md");
        write(
            pruefung_pfad.clone(),
            "---\nid: P1\ntyp: pruefung\nschema: 1\ntitel: Probe\nart: ki_probe\n---\n",
        );
        for p in [&fach_pfad, &thema_pfad, &knoten_pfad, &pruefung_pfad] {
            set_time(p, alt);
        }

        let u1 = f.uebersicht("2026-11-01");
        assert_eq!(u1.faecher[0].titel, "Alt");
        assert!(u1.faecher[0].gebiet);
        assert_eq!(u1.faecher[0].themen[0].titel, "Thema Alt");

        // `laden` and `hat_altpruefung` populated `lesepuffer`; subsequent reads reuse the cached
        // `Arc<Document>`.
        let fach_arc = objekte::lies_gepuffert(&fach_pfad).unwrap();
        let pruefung_arc = objekte::lies_gepuffert(&pruefung_pfad).unwrap();
        let u2 = f.uebersicht("2026-11-01");
        assert_eq!(u2, u1);
        assert!(Arc::ptr_eq(
            &fach_arc,
            &objekte::lies_gepuffert(&fach_pfad).unwrap()
        ));
        assert!(Arc::ptr_eq(
            &pruefung_arc,
            &objekte::lies_gepuffert(&pruefung_pfad).unwrap()
        ));

        // Modify files with a newer timestamp -> cache must invalidate immediately.
        let spaeter = alt + Duration::from_secs(10);
        f.fach("F1", "Neu", "");
        f.thema("F1", "T1", "Thema Neu", "");
        write(
            pruefung_pfad.clone(),
            "---\nid: P1\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\n---\n",
        );
        for p in [&fach_pfad, &thema_pfad, &pruefung_pfad] {
            set_time(p, spaeter);
        }

        let u3 = f.uebersicht("2026-11-01");
        assert_eq!(u3.faecher[0].titel, "Neu");
        assert!(!u3.faecher[0].gebiet);
        assert_eq!(u3.faecher[0].themen[0].titel, "Thema Neu");
        assert!(!Arc::ptr_eq(
            &fach_arc,
            &objekte::lies_gepuffert(&fach_pfad).unwrap()
        ));
        assert!(!Arc::ptr_eq(
            &pruefung_arc,
            &objekte::lies_gepuffert(&pruefung_pfad).unwrap()
        ));
    }

    #[test]
    fn faecher_mit_tafel_ueberspringt_lernstand_und_belege_wenn_alle_themen_events_haben() {
        let f = fixture();
        let (fach, t1, t2, k1) = (
            "01M61H2D000000000000000F21",
            "01M61H2D000000000000000T21",
            "01M61H2D000000000000000T22",
            "01M61H2D000000000000000K21",
        );
        f.fach(fach, "Mechanik", "");
        f.thema(fach, t1, "Kinematik", "");
        f.knoten(k1, "methode", &[t1], "");
        f.stufe("2026-11-20T10:00:00+01:00", k1, "H");
        let jetzt = t("2026-11-26T12:00:00+01:00");

        // Replace `sitzungen` dir with a regular file so `lernstand` and `Belege::laden` fail
        // if called.
        let sitzungen = f.vault.path("sitzungen");
        if sitzungen.is_dir() {
            std::fs::remove_dir_all(&sitzungen).unwrap();
        }
        std::fs::write(&sitzungen, "kein-ordner").unwrap();
        assert!(crate::gehirn::lernstand::lernstand(&f.vault, jetzt).is_err());
        assert!(crate::plan::fortschritt::Belege::laden(&f.vault).is_err());

        // All topics already have stage events (`braucht_tafel == false`) -> must succeed and
        // match `faecher`.
        let mit = faecher_mit_tafel(&f.vault, jetzt).unwrap();
        let ohne = faecher(&f.vault, crate::heute::lerntag(jetzt)).unwrap();
        assert_eq!(mit, ohne);
        assert_eq!(mit.faecher[0].themen[0].stufe, Some(Stufe::H));

        // Add a second topic without stage events (`braucht_tafel == true`) and restore
        // `sitzungen` with a whiteboard entry.
        std::fs::remove_file(&sitzungen).unwrap();
        std::fs::create_dir_all(&sitzungen).unwrap();
        f.thema(fach, t2, "Dynamik", "");
        log::append(
            &sitzungen,
            "pc",
            json!({
                "art": "wb_plan", "brett": "B", "plan": "P1", "ablauf": "lektion",
                "thema": t2, "schritte": [{"titel": "A"}], "t": "2026-11-21T10:00:00+01:00"
            })
            .as_object()
            .unwrap()
            .clone(),
        )
        .unwrap();
        log::append(
            &sitzungen,
            "pc",
            json!({
                "art": "wb_teilaufgabe", "brett": "B", "plan": "P1", "schritt": 0, "teil": 0,
                "hilfe": 1, "thema": t2, "t": "2026-11-21T10:10:00+01:00"
            })
            .as_object()
            .unwrap()
            .clone(),
        )
        .unwrap();

        let mit2 = faecher_mit_tafel(&f.vault, jetzt).unwrap();
        let stufe_von = |id: &str| {
            mit2.faecher[0]
                .themen
                .iter()
                .find(|z| z.id == id)
                .unwrap()
                .stufe
        };
        assert_eq!(stufe_von(t1), Some(Stufe::H));
        assert_eq!(stufe_von(t2), Some(Stufe::H));
    }

    #[test]
    fn warmes_laden_und_faecher_mit_tafel_auf_mehr_faecher_vault() {
        use std::fs::{File, FileTimes};
        use std::time::{Duration, Instant, SystemTime};

        let f = fixture();
        let alt = SystemTime::now() - Duration::from_secs(3600);
        let set_time = |path: PathBuf| {
            let file = File::options().write(true).open(&path).unwrap();
            file.set_times(FileTimes::new().set_modified(alt)).unwrap();
        };

        for fi in 0..6 {
            let fid = format!("01M61H2D00000000000000F0{fi:02}");
            f.fach(&fid, &format!("Fach {fi}"), "datum: 2027-02-01\n");
            set_time(f.vault.path(&format!("faecher/{fid}-x/fach.md")));
            for ti in 0..10 {
                let tid = format!("01M61H2D000000000000T0{fi:02}{ti:02}");
                f.thema(&fid, &tid, &format!("Thema {fi}-{ti}"), "");
                set_time(f.vault.path(&format!("faecher/{fid}-x/themen/{tid}-x.md")));
                for ki in 0..4 {
                    let kid = format!("01M61H2D0000000000K0{fi:02}{ti:02}{ki:02}");
                    f.knoten(&kid, "methode", &[&tid], "");
                    set_time(f.vault.path(&format!("knoten/{kid}-x.md")));
                    f.stufe("2026-11-20T10:00:00+01:00", &kid, "H");
                }
            }
        }

        let jetzt = t("2026-11-26T12:00:00+01:00");
        // Warm up caches.
        let _ = laden(&f.vault).unwrap();
        let warm = faecher_mit_tafel(&f.vault, jetzt).unwrap();
        assert_eq!(warm.faecher.len(), 6);
        assert!(warm
            .faecher
            .iter()
            .flat_map(|x| x.themen.iter())
            .all(|z| z.stufe == Some(Stufe::H)));

        let start = Instant::now();
        for _ in 0..10 {
            let k = laden(&f.vault).unwrap();
            assert_eq!(k.faecher.len(), 6);
            let u = faecher_mit_tafel(&f.vault, jetzt).unwrap();
            assert_eq!(u.faecher.len(), 6);
        }
        let dauer = start.elapsed();
        assert!(
            dauer < Duration::from_secs(5),
            "warmes laden + faecher_mit_tafel zu langsam: {dauer:?}"
        );
    }
}
