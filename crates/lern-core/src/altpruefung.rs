//! Past exams (`typ: pruefung`): data model, topic-family heatmap and the
//! "untouched" suggestion for mock exams.
//!
//! Exam files are only read through `Pruefung`, never written back from it, so
//! unknown frontmatter keys cannot get lost. The one thing the app writes is
//! the `unberuehrt` flag, via `markiere_unberuehrt`, which edits only that line
//! of the file text.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_yaml::Value;

use crate::angaben::Einschaetzung;
use crate::atomic::write_atomic;
use crate::buehne::Bereich;
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, line_ending, Document};
use crate::Id;

/// From this many sittings on, the newest one is kept back for a mock exam
/// (`docs/PLAN.md` §4). With less material everything is practised (W4).
pub const MIN_ANTRITTE: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Art {
    Pruefung,
    Gedaechtnisprotokoll,
    Altfragen,
    Uebung,
    /// Written by an AI to rehearse with, never a real exam: it runs like a mock exam, but counts
    /// in no heatmap, no assessment and no suggestion (see `docs/format/ki-probe.md`).
    #[serde(rename = "ki_probe")]
    KiProbe,
}

impl Art {
    /// Only real sittings (also remembered ones) count towards the mock-exam
    /// suggestion; exercise sheets and question collections do not.
    pub fn ist_antritt(self) -> bool {
        matches!(self, Art::Pruefung | Art::Gedaechtnisprotokoll)
    }

    /// Whether this says something about real exams at all. Everything derived from past exams
    /// asks this first, so generated exams cannot sneak into their own evidence.
    pub fn ist_echt(self) -> bool {
        self != Art::KiProbe
    }
}

/// Whether anyone has checked a generated exam (`ki` in the frontmatter).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KiStand {
    Ungeprueft,
    Geprueft,
}

/// What confirmed a generated exam (`ki_bestaetigt` in the frontmatter).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KiBeleg {
    /// The learner looked through it.
    Nutzer,
    /// The learner worked it through as a mock exam and corrected every part.
    Rechnung,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Teilaufgabe {
    /// A string because exams number like "2b". Whole YAML numbers are accepted on
    /// reading; decimals are rejected because `1.10` would silently become `1.1`.
    pub nr: String,
    /// Half points are allowed.
    pub punkte: f64,
    pub typ: Option<String>,
    pub familie: Option<String>,
    pub hauptknoten: Option<String>,
    pub themen: Vec<String>,
    /// Short description of the part, e.g. from the Lernzentrale import.
    pub titel: Option<String>,
    /// Where the part comes from and where its solution is (`alt.pdf#page=47`).
    pub quelle: Option<String>,
    pub link: Option<String>,
    /// The task on the page of `link`, in shares of the page (0.9, PP1): the mock exam shows only
    /// this cut-out. Display only: anything that is no frame on the page counts as not set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ausschnitt: Option<Bereich>,
    /// Derived, never in the file: the chapters of `themen` ("Kapitel 2: Kristallstruktur",
    /// the topic's title if it has no chapter), filled by [`lade_fach`] from the subject's
    /// topics. The heatmap falls back to them when a part has no `familie`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kapitel: Vec<String>,
    /// IDs of lessons holding this part's task text (`rolle: altaufgabe`), in the order of the
    /// sub-parts. Display only: anything but a list of texts counts as empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lektionen: Vec<String>,
    /// Derived, never in the file: task text and solution of each lesson in `lektionen`
    /// that exists, filled by [`lade_fach`] so a mock exam can show the task and, in the
    /// self-correction, the solution.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub altaufgaben: Vec<Altaufgabe>,
}

impl Teilaufgabe {
    /// No linked lesson gives this part a task text: none linked, none found or readable, or all
    /// empty. The exam's own text may still hold it ([`text_leer`]). Only meaningful after
    /// [`lade_fach`] filled `altaufgaben`.
    pub fn ohne_wortlaut(&self) -> bool {
        self.altaufgaben.iter().all(|a| a.aufgabe.is_empty())
    }
}

/// Task text and solution of one lesson linked from a part (see `Teilaufgabe::lektionen`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Altaufgabe {
    pub lektion: String,
    pub titel: String,
    /// The task as Markdown (the step's `:::frage`, otherwise its explanation).
    pub aufgabe: String,
    pub loesung: Option<String>,
    /// The `:::bild` blocks of the lesson's introduction, which the task needs and which
    /// are open at every level. Images inside the step stay out: they wait for an attempt
    /// and may show the solution (`docs/format/bilder.md`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bilder: Vec<AufgabeBild>,
}

/// An image of a task (see [`Altaufgabe::bilder`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AufgabeBild {
    /// Vault-relative path under `anhang/`.
    pub pfad: String,
    /// Caption, Markdown; may be empty.
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pruefung {
    pub id: Id,
    pub titel: String,
    pub fach: Option<Id>,
    pub datum: Option<NaiveDate>,
    pub art: Art,
    pub dauer_min: Option<u32>,
    pub max: Option<f64>,
    #[serde(alias = "aufgespart")]
    pub unberuehrt: bool,
    pub teilaufgaben: Vec<Teilaufgabe>,
    pub prof: Option<String>,
    pub quelle: Option<String>,
    pub link: Option<String>,
    /// Derived, never in the exam file: the subject's grade key (see [`notenschluessel`]),
    /// filled by [`lade_fach`] so the evaluation of a mock exam can name the grade.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notenschluessel: Option<Vec<f64>>,
    /// What this exam allowed: the line "Erlaubt: …" of its text, if it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hilfsmittel: Option<String>,
    /// Only for `art: ki_probe`: anything but a clear `geprueft` stays `ungeprueft`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ki: Option<KiStand>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ki_bestaetigt: Option<KiBeleg>,
}

/// An exam as a list shows it. The parts of an exam kept back (`unberuehrt`) are left
/// out here, in the core, so that no front end (app, MCP) can leak them by accident.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PruefungKurz {
    pub id: Id,
    pub titel: String,
    pub datum: Option<NaiveDate>,
    pub art: Art,
    pub dauer_min: Option<u32>,
    pub max: f64,
    pub unberuehrt: bool,
    /// `None` for an untouched exam.
    pub teilaufgaben: Option<Vec<Teilaufgabe>>,
    pub prof: Option<String>,
    /// `None` for an untouched exam, like `link`.
    pub quelle: Option<String>,
    /// `None` for an untouched exam.
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hilfsmittel: Option<String>,
    /// Filled by whoever knows the subject and the day (see [`crate::angaben::Massstab`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub einschaetzung: Option<Einschaetzung>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ki: Option<KiStand>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ki_bestaetigt: Option<KiBeleg>,
    /// Filled by whoever reads the sessions (`fachformat::altpruefungen`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zustand: Option<crate::fachformat::Zustand>,
    /// Mondays of the weeks of the plan in force with a posten on this exam.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub im_plan: Vec<NaiveDate>,
}

impl From<&Pruefung> for PruefungKurz {
    fn from(p: &Pruefung) -> Self {
        PruefungKurz {
            id: p.id,
            titel: p.titel.clone(),
            datum: p.datum,
            art: p.art,
            dauer_min: p.dauer_min,
            max: p.max_punkte(),
            unberuehrt: p.unberuehrt,
            teilaufgaben: (!p.unberuehrt).then(|| p.teilaufgaben.clone()),
            prof: p.prof.clone(),
            // Where an exam kept back comes from, and its PDF, would name it to a tutor.
            quelle: p.quelle.clone().filter(|_| !p.unberuehrt),
            link: p.link.clone().filter(|_| !p.unberuehrt),
            hilfsmittel: p.hilfsmittel.clone(),
            einschaetzung: None,
            ki: p.ki,
            ki_bestaetigt: p.ki_bestaetigt,
            zustand: None,
            im_plan: Vec::new(),
        }
    }
}

fn invalid(message: impl Into<String>) -> Error {
    Error::InvalidPruefung(message.into())
}

/// Blank text counts as "not set", so `familie: ""` does not create a family.
fn optional_text(value: Option<&Value>, field: &str) -> Result<Option<String>> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let s = s.trim();
            Ok((!s.is_empty()).then(|| s.to_string()))
        }
        Some(_) => Err(invalid(format!("`{field}` must be text"))),
    }
}

/// Display-only text (`prof`, `quelle`, `link`, `titel`): never a reason to call an exam
/// broken, since that would hide it from the list, the heatmap and the mock exams. Numbers
/// become text, a list of texts is joined (two examiners), anything else counts as unset.
fn anzeige_text(value: Option<&Value>) -> Option<String> {
    let text = match value? {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        Value::Sequence(items) => items
            .iter()
            .filter_map(|v| anzeige_text(Some(v)))
            .collect::<Vec<_>>()
            .join(", "),
        _ => return None,
    };
    (!text.is_empty()).then_some(text)
}

/// Whether an exam's text holds no task wording: blank apart from the line "Erlaubt: …", as the
/// Lernzentrale import writes it (its task texts go to lessons instead).
pub fn text_leer(body: &str) -> bool {
    body.lines().all(|l| {
        let l = l.trim();
        l.is_empty() || l.starts_with("Erlaubt:")
    })
}

/// The line "Erlaubt: …" of an exam's text, as the import and the MCP write it.
fn erlaubt(body: &str) -> Option<String> {
    body.lines()
        .find_map(|l| l.trim().strip_prefix("Erlaubt:"))
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
}

fn points(value: Option<&Value>, field: &str) -> Result<Option<f64>> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => match n.as_f64() {
            Some(p) if p.is_finite() && p >= 0.0 => Ok(Some(p)),
            _ => Err(invalid(format!("`{field}` must be a finite number >= 0"))),
        },
        Some(_) => Err(invalid(format!("`{field}` must be a number"))),
    }
}

fn teilaufgabe(value: &Value) -> Result<Teilaufgabe> {
    let map = value
        .as_mapping()
        .ok_or_else(|| invalid("a teilaufgabe must be a key-value mapping"))?;
    let nr = match map.get("nr") {
        Some(Value::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
        Some(Value::Number(n)) if n.is_i64() || n.is_u64() => n.to_string(),
        // YAML turns `1.10` into the float 1.1, so the original text is already gone.
        Some(Value::Number(n)) => {
            return Err(invalid(format!(
                "`nr` {n} is a decimal number (YAML drops trailing zeros), write it as text, e.g. `nr: '{n}'`"
            )))
        }
        _ => return Err(invalid("teilaufgabe without `nr`")),
    };
    let punkte = points(map.get("punkte"), "punkte")?
        .ok_or_else(|| invalid(format!("teilaufgabe {nr} without `punkte`")))?;
    let themen = match map.get("themen") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Sequence(items)) => items
            .iter()
            .map(|v| {
                v.as_str().map(str::to_string).ok_or_else(|| {
                    invalid(format!("teilaufgabe {nr}: `themen` entries must be text"))
                })
            })
            .collect::<Result<Vec<_>>>()?,
        Some(_) => return Err(invalid("`themen` must be a list")),
    };
    Ok(Teilaufgabe {
        nr,
        punkte,
        typ: optional_text(map.get("typ"), "typ")?,
        familie: optional_text(map.get("familie"), "familie")?,
        hauptknoten: optional_text(map.get("hauptknoten"), "hauptknoten")?,
        themen,
        titel: anzeige_text(map.get("titel")),
        quelle: anzeige_text(map.get("quelle")),
        link: anzeige_text(map.get("link")),
        ausschnitt: map
            .get("ausschnitt")
            .and_then(|v| serde_yaml::from_value::<Bereich>(v.clone()).ok())
            .filter(Bereich::auf_seite),
        kapitel: Vec::new(),
        lektionen: match map.get("lektionen") {
            Some(Value::Sequence(items)) => items
                .iter()
                .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()))
                .map(str::to_string)
                .collect(),
            _ => Vec::new(),
        },
        altaufgaben: Vec::new(),
    })
}

/// Whether an exam is kept back for the mock exam (`unberuehrt` or `aufgespart`). Every value
/// but `false` hides it, also a broken one like `ja`: in doubt the exam stays closed (the app
/// shows it as kept back; setting `false` repairs it).
pub fn verdeckt(doc: &Document) -> bool {
    let flag_verdeckt = |k: &str| {
        !matches!(
            doc.meta.get(k),
            None | Some(Value::Null) | Some(Value::Bool(false))
        )
    };
    flag_verdeckt("unberuehrt") || flag_verdeckt("aufgespart")
}

impl Pruefung {
    pub fn from_document(doc: &Document) -> Result<Pruefung> {
        if doc.get_str("typ") != Some("pruefung") {
            return Err(invalid("`typ` is not `pruefung`"));
        }
        let id = doc.id().ok_or_else(|| invalid("missing or invalid `id`"))?;
        let titel = doc.get_str("titel").unwrap_or_default().to_string();

        let fach = match optional_text(doc.meta.get("fach"), "fach")? {
            None => None,
            Some(s) => Some(
                s.parse::<Id>()
                    .map_err(|_| invalid("`fach` is not a valid id"))?,
            ),
        };
        let datum = match optional_text(doc.meta.get("datum"), "datum")? {
            None => None,
            Some(s) => Some(
                NaiveDate::parse_from_str(&s, "%Y-%m-%d")
                    .map_err(|_| invalid(format!("`datum` {s:?} is not an ISO date")))?,
            ),
        };
        let art = match doc.meta.get("art") {
            Some(v) => serde_yaml::from_value::<Art>(v.clone()).map_err(|_| {
                invalid(
                    "`art` must be pruefung, gedaechtnisprotokoll, altfragen, uebung or ki_probe",
                )
            })?,
            None => return Err(invalid("missing `art`")),
        };
        let dauer_min = match doc.meta.get("dauer") {
            None | Some(Value::Null) => None,
            Some(v) => Some(
                v.as_u64()
                    .and_then(|m| u32::try_from(m).ok())
                    .ok_or_else(|| invalid("`dauer` must be whole minutes"))?,
            ),
        };
        let max = points(doc.meta.get("max"), "max")?;
        // Not an error: a broken value must keep the exam closed, not make it unreadable.
        let unberuehrt = verdeckt(doc);

        let mut teilaufgaben = Vec::new();
        match doc.meta.get("teilaufgaben") {
            None | Some(Value::Null) => {}
            Some(Value::Sequence(items)) => {
                let mut seen = BTreeSet::new();
                for item in items {
                    let t = teilaufgabe(item)?;
                    if !seen.insert(t.nr.clone()) {
                        return Err(invalid(format!("duplicate teilaufgabe nr {:?}", t.nr)));
                    }
                    teilaufgaben.push(t);
                }
            }
            Some(_) => return Err(invalid("`teilaufgaben` must be a list")),
        }

        // A generated exam carries its own texts, because nothing of it should appear as a task
        // of a topic. They take the place of the linked lessons of a real exam, so the mock exam
        // treats both alike.
        let (ki, ki_bestaetigt) = if art == Art::KiProbe {
            let texte = crate::kiprobe::teile(&doc.body);
            for t in &mut teilaufgaben {
                if let Some(text) = texte.get(&t.nr) {
                    t.altaufgaben = vec![Altaufgabe {
                        lektion: format!("{id}#{}", t.nr),
                        titel: t.titel.clone().unwrap_or_else(|| t.nr.clone()),
                        aufgabe: text.aufgabe.clone(),
                        loesung: Some(text.loesung.clone()).filter(|l| !l.is_empty()),
                        bilder: Vec::new(),
                    }];
                }
            }
            let stand = match doc.get_str("ki").map(str::trim) {
                Some("geprueft") => KiStand::Geprueft,
                _ => KiStand::Ungeprueft,
            };
            let beleg = match doc.get_str("ki_bestaetigt").map(str::trim) {
                Some("nutzer") => Some(KiBeleg::Nutzer),
                Some("rechnung") => Some(KiBeleg::Rechnung),
                _ => None,
            };
            (Some(stand), beleg.filter(|_| stand == KiStand::Geprueft))
        } else {
            (None, None)
        };

        Ok(Pruefung {
            id,
            titel,
            fach,
            datum,
            art,
            dauer_min,
            max,
            unberuehrt,
            teilaufgaben,
            prof: anzeige_text(doc.meta.get("prof")),
            quelle: anzeige_text(doc.meta.get("quelle")),
            link: anzeige_text(doc.meta.get("link")),
            notenschluessel: None,
            hilfsmittel: erlaubt(&doc.body),
            ki,
            ki_bestaetigt,
        })
    }

    /// The stated maximum, otherwise the sum of the parts.
    pub fn max_punkte(&self) -> f64 {
        self.max
            .unwrap_or_else(|| self.teilaufgaben.iter().map(|t| t.punkte).sum())
    }

    /// Whether this exam is saved (`aufgespart` / `unberuehrt`) for a mock exam and must stay locked.
    pub fn ist_aufgespart(&self) -> bool {
        self.unberuehrt
    }
}

/// Valid exams and, separately, broken files with the reason.
pub type Geladen = (Vec<Pruefung>, Vec<(PathBuf, String)>);

/// Same as [`Geladen`], with the file of every valid exam.
pub type GeladenMitPfad = (Vec<(Pruefung, PathBuf)>, Vec<(PathBuf, String)>);

/// Reads all `*.md` files in `<fach_dir>/pruefungen/`. Valid exams come back
/// sorted by date (undated last, then by id); broken files are reported with
/// their reason instead of aborting, because one bad hand edit must not hide
/// the other exams. A missing folder is an empty result. If two files carry
/// the same id, the first one (by file name) wins and the others are reported
/// as broken, because later code addresses exams by id.
pub fn lade_fach(fach_dir: &Path) -> Result<Geladen> {
    let (ok, broken) = lade_fach_mit_pfaden(fach_dir)?;
    Ok((ok.into_iter().map(|(p, _)| p).collect(), broken))
}

/// Grade thresholds of a subject (`notenschluessel` in `fach.md`): the percent of
/// the maximum needed for grade 1, 2, 3 and 4, strictly descending. Missing or
/// malformed counts as "not set": it is only a hint next to the exam list.
pub fn notenschluessel(fach_dir: &Path) -> Option<Vec<f64>> {
    notenschluessel_aus(&frontmatter::read(&fach_dir.join("fach.md")).ok()?)
}

/// The grading key of a subject document, `None` if missing or unusable.
pub(crate) fn notenschluessel_aus(doc: &Document) -> Option<Vec<f64>> {
    let werte = doc
        .meta
        .get("notenschluessel")?
        .as_sequence()?
        .iter()
        .map(Value::as_f64)
        .collect::<Option<Vec<f64>>>()?;
    let gueltig = werte.len() == 4
        && werte.iter().all(|w| (0.0..=100.0).contains(w))
        && werte.windows(2).all(|p| p[0] > p[1]);
    gueltig.then_some(werte)
}

/// Like [`lade_fach`], but each exam comes with its file, for callers that
/// have to edit that file (`markiere_unberuehrt`).
pub fn lade_fach_mit_pfaden(fach_dir: &Path) -> Result<GeladenMitPfad> {
    let dir = fach_dir.join("pruefungen");
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((Vec::new(), Vec::new())),
        Err(e) => return Err(io(&dir)(e)),
    };

    let mut paths = Vec::new();
    for entry in entries {
        let path = entry.map_err(io(&dir))?.path();
        if path.is_file() && path.extension().is_some_and(|e| e == "md") {
            paths.push(path);
        }
    }
    // Directory order differs per platform; sorting keeps the broken list stable.
    paths.sort();

    let mut ok: Vec<(Pruefung, PathBuf)> = Vec::new();
    let mut first_seen: HashMap<Id, PathBuf> = HashMap::new();
    let mut broken = Vec::new();
    for path in paths {
        let parsed = frontmatter::read(&path).and_then(|doc| Pruefung::from_document(&doc));
        match parsed {
            Ok(p) => match first_seen.get(&p.id) {
                Some(other) => broken.push((
                    path,
                    format!("id {} duplicated, also in {}", p.id, other.display()),
                )),
                None => {
                    first_seen.insert(p.id, path.clone());
                    ok.push((p, path));
                }
            },
            Err(e) => broken.push((path, e.to_string())),
        }
    }
    ok.sort_by_key(|(p, _)| (p.datum.is_none(), p.datum, p.id));
    let kapitel = kapitel_der_themen(fach_dir)?;
    let schluessel = notenschluessel(fach_dir);
    let braucht_lektionen = ok
        .iter()
        .any(|(p, _)| p.teilaufgaben.iter().any(|t| !t.lektionen.is_empty()));
    let lektionen = if braucht_lektionen {
        lektionen_nach_id(fach_dir)?
    } else {
        BTreeMap::new()
    };
    for (p, _) in &mut ok {
        p.notenschluessel = schluessel.clone();
        for t in &mut p.teilaufgaben {
            if !t.lektionen.is_empty() {
                t.altaufgaben = t
                    .lektionen
                    .iter()
                    .filter_map(|id| lektionen.get(id).and_then(|pfad| altaufgabe(id, pfad)))
                    .collect();
            }
            for thema in &t.themen {
                if let Some(k) = kapitel.get(thema.trim()) {
                    if !t.kapitel.contains(k) {
                        t.kapitel.push(k.clone());
                    }
                }
            }
        }
    }
    Ok((ok, broken))
}

/// Lesson files in `<fach_dir>/lektionen/` by the ID at the start of the file name.
fn lektionen_nach_id(fach_dir: &Path) -> Result<BTreeMap<String, PathBuf>> {
    let dir = fach_dir.join("lektionen");
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(io(&dir)(e)),
    };
    let mut out = BTreeMap::new();
    for entry in entries {
        let path = entry.map_err(io(&dir))?.path();
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if let Some(id) = name.get(..26).filter(|s| s.parse::<Id>().is_ok()) {
            out.insert(id.to_string(), path.clone());
        }
    }
    Ok(out)
}

/// Task and solution of a linked lesson: the first step with a question. A lesson that
/// does not parse cleanly shows nothing rather than half a task.
pub(crate) fn altaufgabe(id: &str, pfad: &Path) -> Option<Altaufgabe> {
    let text = std::fs::read_to_string(pfad).ok()?;
    let l = crate::lektion::lade(&text).ok()?;
    if l.id().map(|i| i.to_string()).as_deref() != Some(id) {
        return None;
    }
    let (s, aufgabe) = aufgabe_der_lektion(&l)?;
    Some(Altaufgabe {
        lektion: id.to_string(),
        titel: l
            .frontmatter
            .get_str("titel")
            .unwrap_or_default()
            .to_string(),
        aufgabe,
        loesung: s.loesung.as_deref().map(str::trim).map(str::to_string),
        bilder: einleitung_bilder(&l),
    })
}

/// The step that holds the task of a lesson (the first with a question, else the first) and its
/// text: the question, else the explanation. The text is empty when neither has any.
pub fn aufgabe_der_lektion(
    l: &crate::lektion::Lektion,
) -> Option<(&crate::lektion::Schritt, String)> {
    let s = l
        .schritte
        .iter()
        .find(|s| s.frage.is_some())
        .or(l.schritte.first())?;
    let aufgabe = match &s.frage {
        Some(f) if !f.text.trim().is_empty() => f.text.trim().to_string(),
        _ => s.erklaerung.trim().to_string(),
    };
    Some((s, aufgabe))
}

/// The open images of a task: its `:::bild` blocks and the `![…](anhang/…)` of the introduction
/// text, which the MCP bridge writes. Both stand before the first step, so no solution is in them.
fn einleitung_bilder(l: &crate::lektion::Lektion) -> Vec<AufgabeBild> {
    let bloecke = l.einleitung_bilder.iter().map(|b| AufgabeBild {
        pfad: b.pfad.clone(),
        text: b.text.clone(),
    });
    let im_text = l
        .einleitung
        .lines()
        .flat_map(crate::lektion::anhang::markdown_bilder)
        .filter(|ziel| ziel.starts_with("anhang/"))
        .map(|ziel| AufgabeBild {
            pfad: ziel.to_string(),
            text: String::new(),
        });
    let mut alle: Vec<AufgabeBild> = bloecke.collect();
    for bild in im_text {
        if !alle.iter().any(|b| b.pfad == bild.pfad) {
            alle.push(bild);
        }
    }
    alle
}

/// Grade of a result by the subject's grade key, and how many points were missing for the
/// next better grade (rounded up to half points, as exams award them).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Note {
    pub note: u8,
    pub bis_besser: Option<f64>,
}

/// Grade 1 to 5 for `erreicht` of `max` points. `schluessel` holds the percent needed for
/// grades 1 to 4; reaching a threshold exactly earns that grade.
pub fn note(erreicht: f64, max: f64, schluessel: &[f64]) -> Option<Note> {
    if max <= 0.0 || schluessel.len() != 4 {
        return None;
    }
    let prozent = erreicht / max * 100.0;
    let i = schluessel
        .iter()
        .position(|g| prozent >= *g - 1e-9)
        .unwrap_or(4);
    let bis_besser = (i > 0).then(|| {
        let fehlt = schluessel[i - 1] / 100.0 * max - erreicht;
        ((fehlt * 2.0 - 1e-9).ceil() / 2.0).max(0.5)
    });
    Some(Note {
        note: i as u8 + 1,
        bis_besser,
    })
}

/// Topic ID → chapter label from `<fach_dir>/themen/`. Unreadable topics are skipped: they
/// only cost the heatmap a fallback, the topic list reports them.
fn kapitel_der_themen(fach_dir: &Path) -> Result<BTreeMap<String, String>> {
    let dir = fach_dir.join("themen");
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(io(&dir)(e)),
    };
    let mut out = BTreeMap::new();
    for entry in entries {
        let path = entry.map_err(io(&dir))?.path();
        if !path.is_file() || path.extension().is_none_or(|e| e != "md") {
            continue;
        }
        let Ok(doc) = frontmatter::read(&path) else {
            continue;
        };
        let text = |k: &str| {
            doc.get_str(k)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        let (Some(id), Some(titel)) = (text("id"), text("titel")) else {
            continue;
        };
        let nr = doc
            .meta
            .get("kapitel")
            .and_then(crate::uebersicht::ganzzahl);
        let label = match (nr, text("kapitel_titel")) {
            (Some(n), Some(name)) => format!("Kapitel {n}: {name}"),
            (Some(n), None) => format!("Kapitel {n}"),
            (None, _) => titel,
        };
        out.insert(id, label);
    }
    Ok(out)
}

/// How often a topic came up in the sittings of a subject (KW10), counted by the core, no model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Relevanz {
    /// Sittings (real exams and remembered ones) that have a part on the topic.
    pub vorkommen: usize,
    /// Sittings counted at all.
    pub von: usize,
    /// Sittings kept back (`unberuehrt`) for the mock exam: only this number, never what is in
    /// them, and they are in neither of the two counts above.
    pub zurueckgehalten: usize,
    /// The kind of part it came as most often (`typ`, else `familie`); ties by name.
    pub art: Option<String>,
}

impl Relevanz {
    /// Often enough to say so: at least two sittings and at least half of them.
    pub fn pruefungsrelevant(&self) -> bool {
        self.vorkommen >= 2 && self.vorkommen * 2 >= self.von
    }
}

/// [`Relevanz`] of one topic (`thema`: its ID or its title in the `themen` of a part). Generated
/// exams and exercise sheets say nothing about real exams and are not counted; of a sitting kept
/// back only its existence is.
pub fn relevanz(pruefungen: &[Pruefung], thema_id: &str, thema_titel: &str) -> Relevanz {
    let nennt = |t: &Teilaufgabe| {
        t.themen.iter().any(|x| {
            let x = x.trim();
            x == thema_id || x.eq_ignore_ascii_case(thema_titel.trim())
        })
    };
    let mut r = Relevanz {
        vorkommen: 0,
        von: 0,
        zurueckgehalten: 0,
        art: None,
    };
    let mut arten: BTreeMap<String, usize> = BTreeMap::new();
    for p in pruefungen.iter().filter(|p| p.art.ist_antritt()) {
        if p.unberuehrt {
            r.zurueckgehalten += 1;
            continue;
        }
        r.von += 1;
        let teile: Vec<&Teilaufgabe> = p.teilaufgaben.iter().filter(|t| nennt(t)).collect();
        if teile.is_empty() {
            continue;
        }
        r.vorkommen += 1;
        for t in teile {
            let art = [&t.typ, &t.familie]
                .into_iter()
                .flatten()
                .map(|a| a.trim())
                .find(|a| !a.is_empty());
            if let Some(a) = art {
                *arten.entry(a.to_lowercase()).or_default() += 1;
            }
        }
    }
    // The first most frequent in name order, so the answer does not depend on the file order.
    r.art = arten
        .into_iter()
        .rev()
        .max_by_key(|(_, n)| *n)
        .map(|(a, _)| a);
    r
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Familie {
    pub familie: String,
    pub punkte: f64,
    /// Share of all points that belong to some family (0..1).
    pub anteil: f64,
    pub teilaufgaben: usize,
    /// Number of exams the family appears in (each exam counts once).
    pub antritte: usize,
    pub zuletzt: Option<NaiveDate>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Heatmap {
    /// Descending by points, ties by name.
    pub familien: Vec<Familie>,
    /// Parts without a family, weighted by the chapters of their topics (`familie` holds the
    /// chapter label). A part with topics in several chapters splits its points evenly.
    /// Shares refer to the points in this list only. Same order as `familien`.
    pub kapitel: Vec<Familie>,
    /// Parts with neither a family nor a known topic are not mixed into the shares; they are
    /// reported separately so that "unclassified" stays visible as work to do.
    pub ohne_familie_punkte: f64,
    pub ohne_familie_teilaufgaben: usize,
}

/// Weights families by points, not by number of tasks. Exams flagged
/// `unberuehrt` are left out completely: the heatmap would otherwise reveal
/// the families and the date of the exam kept back for the mock exam. Generated
/// exams are left out as well: they show what an AI guessed, not where points lay.
///
/// Family names are merged ignoring case and surrounding blanks; the spelling
/// of the first exam in date order (undated last) is shown.
pub fn heatmap(pruefungen: &[Pruefung]) -> Heatmap {
    struct Acc {
        name: String,
        punkte: f64,
        teilaufgaben: usize,
        pruefungen: BTreeSet<Id>,
        zuletzt: Option<NaiveDate>,
    }
    fn add(map: &mut BTreeMap<String, Acc>, name: &str, punkte: f64, p: &Pruefung) {
        let acc = map.entry(name.to_lowercase()).or_insert_with(|| Acc {
            name: name.to_string(),
            punkte: 0.0,
            teilaufgaben: 0,
            pruefungen: BTreeSet::new(),
            zuletzt: None,
        });
        acc.punkte += punkte;
        acc.teilaufgaben += 1;
        acc.pruefungen.insert(p.id);
        acc.zuletzt = acc.zuletzt.max(p.datum);
    }
    fn zeilen(map: BTreeMap<String, Acc>) -> Vec<Familie> {
        let total: f64 = map.values().map(|a| a.punkte).sum();
        let mut out: Vec<Familie> = map
            .into_values()
            .map(|a| Familie {
                familie: a.name,
                punkte: a.punkte,
                anteil: if total > 0.0 { a.punkte / total } else { 0.0 },
                teilaufgaben: a.teilaufgaben,
                antritte: a.pruefungen.len(),
                zuletzt: a.zuletzt,
            })
            .collect();
        // BTreeMap order is by lowercase name and the sort is stable, so ties stay by name.
        out.sort_by(|a, b| b.punkte.total_cmp(&a.punkte));
        out
    }
    // The input order is arbitrary, but "first seen" must not depend on it.
    let mut sichtbar: Vec<&Pruefung> = pruefungen
        .iter()
        .filter(|p| !p.unberuehrt && p.art.ist_echt())
        .collect();
    sichtbar.sort_by_key(|p| (p.datum.is_none(), p.datum, p.id));

    let mut by_key: BTreeMap<String, Acc> = BTreeMap::new();
    let mut by_kapitel: BTreeMap<String, Acc> = BTreeMap::new();
    let mut ohne_punkte = 0.0;
    let mut ohne_n = 0;

    for p in sichtbar {
        for t in &p.teilaufgaben {
            let name = t
                .familie
                .as_deref()
                .map(str::trim)
                .filter(|n| !n.is_empty());
            match name {
                Some(name) => add(&mut by_key, name, t.punkte, p),
                // Imported exams carry topics but no family; their chapters still tell
                // where the points lie.
                None if !t.kapitel.is_empty() => {
                    let anteil = t.punkte / t.kapitel.len() as f64;
                    for k in &t.kapitel {
                        add(&mut by_kapitel, k, anteil, p);
                    }
                }
                None => {
                    ohne_punkte += t.punkte;
                    ohne_n += 1;
                }
            }
        }
    }

    Heatmap {
        familien: zeilen(by_key),
        kapitel: zeilen(by_kapitel),
        ohne_familie_punkte: ohne_punkte,
        ohne_familie_teilaufgaben: ohne_n,
    }
}

/// PP3: what one examiner's exams asked, from the real exams that name them.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProfZeile {
    /// As the first exam in date order spells it.
    pub prof: String,
    /// The subject names them as its examiner now (`prof` in `fach.md`).
    pub aktuell: bool,
    /// Real exams naming them, those kept back included.
    pub pruefungen: usize,
    /// Kept back for the mock exam: counted here with their points only, never their parts.
    pub zurueckgehalten: usize,
    /// All points of their exams; one kept back adds its total (`max`, else the sum of its parts).
    pub punkte: f64,
    /// Where the points lay in the exams that are not kept back ([`heatmap`] of those).
    pub heatmap: Heatmap,
    pub zuletzt: Option<NaiveDate>,
}

/// PP3: the past exams of one subject by examiner.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JeProf {
    /// The examiner of this subject now first, then by exams, then by name.
    pub profs: Vec<ProfZeile>,
    /// Who sets the next exam, when the subject says so.
    pub naechster: Option<String>,
    /// Real exams that name no examiner.
    pub ohne_prof: usize,
}

/// The names of an examiner field („Beispiel, Muster“, „Beispiel und Muster“), as written.
fn prof_namen(feld: &str) -> Vec<String> {
    feld.split([',', ';', '/', '&'])
        .flat_map(|t| t.split(" und "))
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect()
}

/// PP3: the real exams of ONE subject by examiner: per name how many exams and points, and
/// where the points lay ([`heatmap`] of their exams). An exam with two names counts for each.
/// `aktuell` is the subject's examiner now (`prof` in `fach.md`). Exams kept back count with
/// their points only, so nothing of their content leaves the core.
pub fn je_prof(pruefungen: &[Pruefung], aktuell: Option<&str>) -> JeProf {
    let aktuelle: Vec<String> = aktuell
        .map(prof_namen)
        .unwrap_or_default()
        .iter()
        .map(|n| n.to_lowercase())
        .collect();
    let mut echt: Vec<&Pruefung> = pruefungen.iter().filter(|p| p.art.ist_echt()).collect();
    echt.sort_by_key(|p| (p.datum.is_none(), p.datum, p.id));
    let mut je: BTreeMap<String, (String, Vec<Pruefung>)> = BTreeMap::new();
    let mut ohne_prof = 0;
    for p in echt {
        let namen = p.prof.as_deref().map(prof_namen).unwrap_or_default();
        if namen.is_empty() {
            ohne_prof += 1;
        }
        for n in namen {
            je.entry(n.to_lowercase())
                .or_insert_with(|| (n.clone(), Vec::new()))
                .1
                .push(p.clone());
        }
    }
    let mut profs: Vec<ProfZeile> = je
        .into_iter()
        .map(|(key, (prof, ps))| ProfZeile {
            prof,
            aktuell: aktuelle.contains(&key),
            pruefungen: ps.len(),
            zurueckgehalten: ps.iter().filter(|p| p.unberuehrt).count(),
            punkte: ps
                .iter()
                .map(|p| match (p.unberuehrt, p.max) {
                    (true, Some(m)) => m,
                    _ => p.teilaufgaben.iter().map(|t| t.punkte).sum(),
                })
                .sum(),
            heatmap: heatmap(&ps),
            zuletzt: ps.iter().filter_map(|p| p.datum).max(),
        })
        .collect();
    profs.sort_by(|a, b| {
        b.aktuell
            .cmp(&a.aktuell)
            .then(b.pruefungen.cmp(&a.pruefungen))
            .then_with(|| a.prof.to_lowercase().cmp(&b.prof.to_lowercase()))
    });
    JeProf {
        profs,
        naechster: aktuell
            .map(str::trim)
            .filter(|a| !a.is_empty())
            .map(str::to_string),
        ohne_prof,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Vorschlag {
    pub pruefung: Id,
    pub antritte: usize,
}

/// Suggests which exam of ONE subject to keep untouched for the mock exam.
/// the user confirms; the result is never stored here.
pub fn unberuehrt_vorschlag(pruefungen: &[Pruefung]) -> Option<Vorschlag> {
    if pruefungen.iter().any(|p| p.unberuehrt) {
        return None;
    }
    let antritte: Vec<&Pruefung> = pruefungen.iter().filter(|p| p.art.ist_antritt()).collect();
    if antritte.len() < MIN_ANTRITTE {
        return None;
    }
    // An undated exam cannot be "the newest"; the id breaks date ties deterministically.
    let juengste = antritte
        .iter()
        .filter(|p| p.datum.is_some())
        .max_by_key(|p| (p.datum, p.id))?;
    Some(Vorschlag {
        pruefung: juengste.id,
        antritte: antritte.len(),
    })
}

/// Sets the cut-out of part `nr` (FX3): the frame he drew on page `seite` of the exam's PDF, and
/// the part's `link` to that page, so the mock exam shows only this (PP1). The part's own file
/// stays, else the exam's. Only `teilaufgaben` is rewritten (as a block list), every other byte
/// of the file stays. Gives back the part's new `link`. An exam kept back is refused: nothing of
/// it may show before its mock exam.
pub fn setze_ausschnitt(path: &Path, nr: &str, seite: u32, bereich: Bereich) -> Result<String> {
    let abgelehnt = |m: &str| Error::Rejected(m.to_string());
    let text = std::fs::read_to_string(path).map_err(io(path))?;
    let doc = frontmatter::parse(&text).map_err(|message| Error::Frontmatter {
        path: path.to_path_buf(),
        message,
    })?;
    let pruefung = Pruefung::from_document(&doc)?;
    if pruefung.unberuehrt {
        return Err(abgelehnt(
            "Diese Prüfung ist zurückgehalten; ihre Aufgaben bleiben bis zur Probeprüfung zu.",
        ));
    }
    if seite == 0 || !bereich.auf_seite() {
        return Err(abgelehnt("Der Rahmen liegt nicht auf der Seite."));
    }
    let Some(teil) = pruefung.teilaufgaben.iter().find(|t| t.nr == nr) else {
        return Err(abgelehnt("Diese Teilaufgabe gibt es nicht."));
    };
    let datei = [teil.link.as_deref(), pruefung.link.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|l| l.split('#').next())
        .map(str::trim)
        .find(|d| !d.is_empty());
    let Some(datei) = datei else {
        return Err(abgelehnt(
            "Die Prüfung hat keinen `link` auf ein PDF, auf dessen Seite der Rahmen läge.",
        ));
    };
    let Some(Value::Sequence(mut teile)) = doc.meta.get("teilaufgaben").cloned() else {
        return Err(abgelehnt("Diese Teilaufgabe gibt es nicht."));
    };
    let ist = |v: &Value| match v.get("nr") {
        Some(Value::String(s)) => s.trim() == nr,
        Some(Value::Number(n)) => n.to_string() == nr,
        _ => false,
    };
    let Some(Value::Mapping(m)) = teile.iter_mut().find(|v| ist(v)) else {
        return Err(abgelehnt("Diese Teilaufgabe gibt es nicht."));
    };
    // Three decimals are a tenth of a millimetre on a page; more is noise in the file.
    let r = |v: f64| Value::from((v * 1000.0).round() / 1000.0);
    let mut a = serde_yaml::Mapping::new();
    for (k, v) in [
        ("x", bereich.x),
        ("y", bereich.y),
        ("b", bereich.b),
        ("h", bereich.h),
    ] {
        a.insert(k.into(), r(v));
    }
    let link = format!("{datei}#page={seite}");
    m.insert("link".into(), link.as_str().into());
    m.insert("ausschnitt".into(), Value::Mapping(a));
    let wert = Value::Sequence(teile);
    let yaml = serde_yaml::to_string(&wert).map_err(|e| invalid(e.to_string()))?;
    let yaml = format!("\n{}", yaml.trim_end());
    crate::bearbeiten::setze_zeilen(path, &[("teilaufgaben", Some((yaml, wert)))], false, true)?;
    Ok(link)
}

/// Sets the `unberuehrt` flag in the file. Only the top-level `unberuehrt:`
/// line is replaced (or appended before the closing `---`); everything else,
/// including comments, quoting and CRLF line endings, stays byte for byte.
/// Re-serializing the YAML would reformat the whole file and cause needless
/// merge conflicts with Obsidian and git. This is the user's decision, so it
/// lives in the file and is not derived.
pub fn markiere_unberuehrt(path: &Path, wert: bool) -> Result<()> {
    let text = std::fs::read_to_string(path).map_err(io(path))?;
    let doc = frontmatter::parse(&text).map_err(|message| Error::Frontmatter {
        path: path.to_path_buf(),
        message,
    })?;
    if doc.get_str("typ") != Some("pruefung") {
        return Err(invalid(format!("{} is not a pruefung", path.display())));
    }

    let mut out = zeile_setzen(&text, "unberuehrt", &wert.to_string())?;
    if doc.meta.contains_key("aufgespart") {
        out = zeile_setzen(&out, "aufgespart", &wert.to_string())?;
    }
    if out == text {
        return Ok(());
    }
    // Valid YAML has forms the line edit cannot handle (`unberuehrt : x`, a quoted
    // key, the value on the next line, a `...` line). Never write a file that does
    // not read back with the requested value; the original stays untouched.
    let check = frontmatter::parse(&out)
        .map_err(|e| e.to_string())
        .and_then(|d| {
            let p = Pruefung::from_document(&d).map_err(|e| e.to_string())?;
            // The exact bool: the reader would also take a broken value as kept back.
            if d.meta.get("unberuehrt") == Some(&Value::Bool(wert)) && p.unberuehrt == wert {
                Ok(())
            } else {
                Err("flag has a different value after the edit".to_string())
            }
        });
    if let Err(cause) = check {
        return Err(invalid(format!(
            "line `unberuehrt` not found unambiguously in {} ({cause}), please set it by hand",
            path.display()
        )));
    }
    write_atomic(path, out.as_bytes())
}

/// Marks a past exam as saved (`aufgespart`) for a mock exam. Uses the same minimal line edit as
/// [`markiere_unberuehrt`] so comments and formatting stay intact.
pub fn markiere_aufgespart(path: &Path, wert: bool) -> Result<()> {
    markiere_unberuehrt(path, wert)
}

/// Marks a generated exam as checked: only the lines `ki` and `ki_bestaetigt` change, as with
/// `unberuehrt`. Real exams have no such state, so this refuses them.
pub fn markiere_ki_geprueft(path: &Path, beleg: KiBeleg) -> Result<()> {
    let text = std::fs::read_to_string(path).map_err(io(path))?;
    let doc = frontmatter::parse(&text).map_err(|message| Error::Frontmatter {
        path: path.to_path_buf(),
        message,
    })?;
    if Pruefung::from_document(&doc)?.art != Art::KiProbe {
        return Err(invalid(format!("{} is no generated exam", path.display())));
    }
    let wert = match beleg {
        KiBeleg::Nutzer => "nutzer",
        KiBeleg::Rechnung => "rechnung",
    };
    let out = zeile_setzen(&text, "ki", "geprueft")?;
    let out = zeile_setzen(&out, "ki_bestaetigt", wert)?;
    let gelesen = frontmatter::parse(&out)
        .map_err(|e| e.to_string())
        .and_then(|d| Pruefung::from_document(&d).map_err(|e| e.to_string()));
    match gelesen {
        Ok(p) if p.ki == Some(KiStand::Geprueft) && p.ki_bestaetigt == Some(beleg) => {
            write_atomic(path, out.as_bytes())
        }
        _ => Err(invalid(format!(
            "line `ki` not found unambiguously in {}, please set it by hand",
            path.display()
        ))),
    }
}

/// Replaces the top-level line `key:` or appends it before the closing `---`; everything else,
/// including comments, quoting and CRLF line endings, stays byte for byte.
fn zeile_setzen(text: &str, key: &str, wert: &str) -> Result<String> {
    let praefix = format!("{key}:");
    let new_line = format!("{key}: {wert}");
    let (bom, rest) = match text.strip_prefix('\u{feff}') {
        Some(rest) => ("\u{feff}", rest),
        None => ("", text),
    };
    let mut lines: Vec<&str> = rest.split_inclusive('\n').collect();
    // `parse` accepted a non-empty mapping, so line 0 is `---` and a closing one exists.
    let close = lines
        .iter()
        .skip(1)
        .position(|l| l.trim_end() == "---")
        .map(|i| i + 1)
        .ok_or_else(|| invalid("frontmatter is not closed"))?;

    let replaced;
    let inserted;
    match lines[1..close].iter().position(|l| l.starts_with(&praefix)) {
        Some(i) => {
            let old = lines[i + 1];
            let value = old[..old.len() - line_ending(old).len()]
                .strip_prefix(praefix.as_str())
                .unwrap_or_default();
            // Keep a trailing ` # comment`; only a `#` after blank space starts one in YAML.
            let comment = value
                .char_indices()
                .find(|&(k, c)| c == '#' && value[..k].ends_with(char::is_whitespace))
                .map(|(k, _)| &value[value[..k].trim_end().len()..])
                .unwrap_or_default();
            replaced = format!("{new_line}{comment}{}", line_ending(old));
            lines[i + 1] = &replaced;
        }
        None => {
            // Every line before the closing one ends in a newline; copy the file's style.
            let eol = if line_ending(lines[close]) == "\r\n" {
                "\r\n"
            } else {
                "\n"
            };
            inserted = format!("{new_line}{eol}");
            lines.insert(close, &inserted);
        }
    }

    Ok(format!("{bom}{}", lines.concat()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: &str = "---
id: 01JC8Z5Q6V3T9X0M2K4N7R8S1A
typ: pruefung
schema: 1
titel: Klausur HS 2023
fach: 01JC8Z5Q6V3T9X0M2K4N7R8S1B
datum: 2023-01-27
prof: Muster
art: pruefung
dauer: 120
max: 60
unberuehrt: false
extra_feld: bleibt
teilaufgaben:
  - nr: 1
    punkte: 10
    typ: rechnen
    familie: Bloch-Wellen
    hauptknoten: Bloch-Theorem
    themen: [Gitter, Bloch]
  - nr: 2b
    punkte: 7.5
    familie: Fermi-Gas
---
Text
";

    const HEAD: &str = "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nschema: 1\ntitel: X\n";

    fn doc(text: &str) -> Document {
        frontmatter::parse(text).unwrap()
    }

    /// Frontmatter with the mandatory fields plus the given lines.
    fn with(lines: &str) -> Document {
        doc(&format!("{HEAD}{lines}\n---\n"))
    }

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

    fn pr(art: Art, datum: Option<&str>, teile: Vec<Teilaufgabe>) -> Pruefung {
        Pruefung {
            id: Id::new(),
            titel: "t".into(),
            fach: None,
            datum: datum.map(|d| d.parse().unwrap()),
            art,
            dauer_min: None,
            max: None,
            unberuehrt: false,
            teilaufgaben: teile,
            prof: None,
            quelle: None,
            link: None,
            notenschluessel: None,
            hilfsmittel: None,
            ki: None,
            ki_bestaetigt: None,
        }
    }

    fn sittings(dates: &[&str]) -> Vec<Pruefung> {
        dates
            .iter()
            .map(|d| pr(Art::Pruefung, Some(d), vec![]))
            .collect()
    }

    #[test]
    fn parses_full_frontmatter() {
        let p = Pruefung::from_document(&doc(FULL)).unwrap();
        assert_eq!(p.titel, "Klausur HS 2023");
        assert_eq!(p.fach, Some("01JC8Z5Q6V3T9X0M2K4N7R8S1B".parse().unwrap()));
        assert_eq!(p.datum, NaiveDate::from_ymd_opt(2023, 1, 27));
        assert_eq!(p.art, Art::Pruefung);
        assert_eq!(p.dauer_min, Some(120));
        assert_eq!(p.max, Some(60.0));
        assert!(!p.unberuehrt);
        assert_eq!(p.teilaufgaben.len(), 2);
        let t = &p.teilaufgaben[0];
        // The first part is numbered with a plain YAML number.
        assert_eq!(t.nr, "1");
        assert_eq!(t.punkte, 10.0);
        assert_eq!(t.typ.as_deref(), Some("rechnen"));
        assert_eq!(t.hauptknoten.as_deref(), Some("Bloch-Theorem"));
        assert_eq!(t.themen, vec!["Gitter", "Bloch"]);
        assert_eq!(p.teilaufgaben[1].nr, "2b");
        assert_eq!(p.teilaufgaben[1].punkte, 7.5);
    }

    #[test]
    fn minimal_frontmatter_is_enough() {
        let p = Pruefung::from_document(&with("art: uebung")).unwrap();
        assert_eq!(p.art, Art::Uebung);
        assert!(p.teilaufgaben.is_empty() && p.datum.is_none() && p.max.is_none());
    }

    #[test]
    fn max_punkte_prefers_stated_max_else_sum() {
        let mut p = Pruefung::from_document(&doc(FULL)).unwrap();
        assert_eq!(p.max_punkte(), 60.0);
        p.max = None;
        assert_eq!(p.max_punkte(), 17.5);
    }

    #[test]
    fn rejects_wrong_type_and_missing_id() {
        let other =
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: thema\ntitel: X\nart: pruefung\n---\n";
        assert!(Pruefung::from_document(&doc(other)).is_err());
        let no_id = "---\ntyp: pruefung\ntitel: X\nart: pruefung\n---\n";
        assert!(Pruefung::from_document(&doc(no_id)).is_err());
        let bad_id = "---\nid: nope\ntyp: pruefung\ntitel: X\nart: pruefung\n---\n";
        assert!(Pruefung::from_document(&doc(bad_id)).is_err());
    }

    #[test]
    fn in_doubt_an_exam_stays_hidden() {
        for (wert, zu) in [("ja", true), ("true", true), ("false", false), ("~", false)] {
            let d = with(&format!("art: pruefung\nunberuehrt: {wert}"));
            assert_eq!(verdeckt(&d), zu, "{wert}");
            assert_eq!(
                Pruefung::from_document(&d).unwrap().unberuehrt,
                zu,
                "{wert}"
            );
        }
        assert!(!verdeckt(&with("art: pruefung")));
    }

    #[test]
    fn rejects_bad_fields() {
        let tasks = |t: &str| format!("art: pruefung\nteilaufgaben:\n{t}");
        for (lines, expected) in [
            ("titel2: ohne art".to_string(), "missing `art`"),
            ("art: quiz".into(), "`art` must be"),
            ("art: pruefung\ndatum: morgen".into(), "ISO date"),
            ("art: pruefung\nfach: nicht-id".into(), "`fach`"),
            ("art: pruefung\nmax: -5".into(), "finite number >= 0"),
            ("art: pruefung\ndauer: lang".into(), "`dauer`"),
            (
                "art: pruefung\nteilaufgaben: kaputt".into(),
                "must be a list",
            ),
            (tasks("  - {nr: 1, punkte: -2}"), "finite number >= 0"),
            (tasks("  - {nr: 1, punkte: .nan}"), "finite number >= 0"),
            (tasks("  - {nr: 1, punkte: .inf}"), "finite number >= 0"),
            (tasks("  - {nr: 1}"), "without `punkte`"),
            (tasks("  - {punkte: 2}"), "without `nr`"),
            (
                tasks("  - {nr: 1, punkte: 2}\n  - {nr: '1', punkte: 3}"),
                "duplicate teilaufgabe",
            ),
            (tasks("  - {nr: 1.1, punkte: 2}"), "e.g. `nr: '1.1'`"),
            // The file text `1.10` is already 1.1 once YAML has read it.
            (tasks("  - {nr: 1.10, punkte: 2}"), "e.g. `nr: '1.1'`"),
            (tasks("  - {nr: 2.5, punkte: 2}"), "e.g. `nr: '2.5'`"),
            (
                tasks("  - {nr: 1, punkte: 2, themen: [a, 3]}"),
                "`themen` entries",
            ),
        ] {
            let err = Pruefung::from_document(&with(&lines)).unwrap_err();
            assert!(err.to_string().contains(expected), "{lines}: {err}");
        }
    }

    #[test]
    fn text_nr_keeps_trailing_zero() {
        let p = Pruefung::from_document(&with(
            "art: pruefung\nteilaufgaben:\n  - {nr: '1.10', punkte: 2}\n  - {nr: '1.1', punkte: 2}",
        ))
        .unwrap();
        assert_eq!(p.teilaufgaben[0].nr, "1.10");
        assert_eq!(p.teilaufgaben[1].nr, "1.1");
    }

    #[test]
    fn blank_family_is_no_family() {
        let p = Pruefung::from_document(&with(
            "art: pruefung\nteilaufgaben:\n  - {nr: 1, punkte: 2, familie: '  '}",
        ))
        .unwrap();
        assert_eq!(p.teilaufgaben[0].familie, None);
    }

    fn write_exam(dir: &Path, name: &str, datum: &str) {
        let text = format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: {name}\nart: pruefung\ndatum: {datum}\n---\n",
            Id::new()
        );
        std::fs::write(dir.join(format!("{name}.md")), text).unwrap();
    }

    #[test]
    fn lade_fach_sorts_and_reports_broken_files() {
        let fach = tempfile::tempdir().unwrap();
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        write_exam(&dir, "neu", "2024-02-01");
        write_exam(&dir, "alt", "2022-02-01");
        std::fs::write(dir.join("kaputt.md"), "---\ntitel: [unclosed\n---\n").unwrap();
        std::fs::write(dir.join("falsch.md"), "---\ntyp: thema\n---\n").unwrap();
        std::fs::write(dir.join("notiz.txt"), "ignored").unwrap();

        let (ok, broken) = lade_fach(fach.path()).unwrap();
        let titles: Vec<_> = ok.iter().map(|p| p.titel.as_str()).collect();
        assert_eq!(titles, ["alt", "neu"]);
        assert_eq!(broken.len(), 2);
        assert!(broken[0].0.ends_with("falsch.md"));
        assert!(broken[1].0.ends_with("kaputt.md"));
        assert!(!broken[0].1.is_empty());
    }

    #[test]
    fn lade_fach_mit_pfaden_pairs_each_exam_with_its_file() {
        let fach = tempfile::tempdir().unwrap();
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        write_exam(&dir, "neu", "2024-02-01");
        write_exam(&dir, "alt", "2022-02-01");

        let (ok, broken) = lade_fach_mit_pfaden(fach.path()).unwrap();
        assert!(broken.is_empty());
        let paare: Vec<_> = ok
            .iter()
            .map(|(p, pfad)| {
                (
                    p.titel.as_str(),
                    pfad.file_name().unwrap().to_str().unwrap(),
                )
            })
            .collect();
        assert_eq!(paare, [("alt", "alt.md"), ("neu", "neu.md")]);
    }

    #[test]
    fn lade_fach_puts_undated_exams_last() {
        let fach = tempfile::tempdir().unwrap();
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        let undated = format!(
            "---\nid: {}\ntyp: pruefung\ntitel: ohne\nart: pruefung\n---\n",
            Id::new()
        );
        std::fs::write(dir.join("a-ohne.md"), undated).unwrap();
        write_exam(&dir, "z-spaet", "2024-02-01");
        write_exam(&dir, "m-frueh", "2020-02-01");
        let (ok, broken) = lade_fach(fach.path()).unwrap();
        let titles: Vec<_> = ok.iter().map(|p| p.titel.as_str()).collect();
        assert_eq!(titles, ["m-frueh", "z-spaet", "ohne"]);
        assert!(broken.is_empty());
    }

    #[test]
    fn a_topic_is_exam_relevant_from_two_sittings_and_half_of_them() {
        let r = |vorkommen, von| Relevanz {
            vorkommen,
            von,
            zurueckgehalten: 0,
            art: None,
        };
        assert!(r(2, 4).pruefungsrelevant());
        assert!(r(3, 5).pruefungsrelevant());
        assert!(!r(1, 1).pruefungsrelevant(), "one sitting says little");
        assert!(!r(2, 5).pruefungsrelevant());
        assert!(!r(0, 0).pruefungsrelevant());
    }

    #[test]
    fn lade_fach_reports_duplicate_ids_from_the_second_file() {
        let fach = tempfile::tempdir().unwrap();
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        let text = |titel: &str| {
            format!(
                "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\ntitel: {titel}\nart: pruefung\n---\n"
            )
        };
        std::fs::write(dir.join("a.md"), text("erste")).unwrap();
        std::fs::write(dir.join("b.md"), text("zweite")).unwrap();
        let (ok, broken) = lade_fach(fach.path()).unwrap();
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0].titel, "erste");
        assert_eq!(broken.len(), 1);
        assert!(broken[0].0.ends_with("b.md"));
        assert!(broken[0]
            .1
            .contains("01JC8Z5Q6V3T9X0M2K4N7R8S1A duplicated"));
        assert!(broken[0].1.contains("a.md"));
    }

    #[test]
    fn lade_fach_resolves_the_chapters_of_the_topics() {
        let fach = tempfile::tempdir().unwrap();
        let themen = fach.path().join("themen");
        std::fs::create_dir(&themen).unwrap();
        let thema = |name: &str, id: &str, extra: &str| {
            let text = format!("---\nid: {id}\ntyp: thema\ntitel: {name}\n{extra}---\n");
            std::fs::write(themen.join(format!("{name}.md")), text).unwrap();
        };
        thema(
            "Gitter",
            "T1",
            "kapitel: 1\nkapitel_titel: Kristallstruktur\n",
        );
        thema(
            "Dichte",
            "T2",
            "kapitel: '1'\nkapitel_titel: Kristallstruktur\n",
        );
        thema("Phononen", "T3", "kapitel: 4\n");
        thema("Lose", "T4", "");
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        let text = format!(
            "---\nid: {}\ntyp: pruefung\ntitel: P\nart: pruefung\nteilaufgaben:\n  - {{nr: 1, punkte: 4, themen: [T1, T2, T3]}}\n  - {{nr: 2, punkte: 2, themen: [T4, unbekannt]}}\n  - {{nr: 3, punkte: 1, themen: [unbekannt]}}\n---\n",
            Id::new()
        );
        std::fs::write(dir.join("p.md"), text).unwrap();
        let (ok, broken) = lade_fach(fach.path()).unwrap();
        assert!(broken.is_empty(), "{broken:?}");
        let k: Vec<_> = ok[0]
            .teilaufgaben
            .iter()
            .map(|t| t.kapitel.clone())
            .collect();
        assert_eq!(
            k,
            [
                vec![
                    "Kapitel 1: Kristallstruktur".to_string(),
                    "Kapitel 4".into()
                ],
                vec!["Lose".into()],
                vec![],
            ]
        );
    }

    #[test]
    fn lade_fach_attaches_linked_tasks_and_the_grade_key() {
        let fach = tempfile::tempdir().unwrap();
        std::fs::write(
            fach.path().join("fach.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: fach\ntitel: F\nnotenschluessel: [87, 75, 63, 50]\n---\n",
        )
        .unwrap();
        let lektionen = fach.path().join("lektionen");
        std::fs::create_dir(&lektionen).unwrap();
        let (a, b) = (Id::new(), Id::new());
        std::fs::write(
            lektionen.join(format!("{a}-aufgabe-1a.md")),
            format!(
                "---\nid: {a}\ntyp: lektion\nschema: 1\ntitel: Teil a\nfach: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\nrolle: altaufgabe\n---\n## Aufgabe {{#s-aufgabe verdeckt_ab=C}}\n\n:::frage\nBerechne $n$.\n:::\n\n:::loesung\n$n=4/a^3$\n:::\n"
            ),
        )
        .unwrap();
        // A broken lesson is left out instead of showing half a task.
        std::fs::write(lektionen.join(format!("{b}-kaputt.md")), "kein Frontmatter").unwrap();
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        let text = format!(
            "---\nid: {}\ntyp: pruefung\ntitel: P\nart: pruefung\nteilaufgaben:\n  - {{nr: 1, punkte: 4, lektionen: [{a}, {b}, {}]}}\n  - {{nr: 2, punkte: 2, lektionen: keine}}\n---\n",
            Id::new(),
            Id::new()
        );
        std::fs::write(dir.join("p.md"), text).unwrap();
        let (ok, broken) = lade_fach(fach.path()).unwrap();
        assert!(broken.is_empty(), "{broken:?}");
        let p = &ok[0];
        assert_eq!(p.notenschluessel, Some(vec![87.0, 75.0, 63.0, 50.0]));
        assert_eq!(p.teilaufgaben[0].lektionen.len(), 3);
        assert_eq!(
            p.teilaufgaben[0].altaufgaben,
            [Altaufgabe {
                lektion: a.to_string(),
                titel: "Teil a".into(),
                aufgabe: "Berechne $n$.".into(),
                loesung: Some("$n=4/a^3$".into()),
                bilder: vec![],
            }]
        );
        assert!(p.teilaufgaben[1].lektionen.is_empty());
        assert!(!p.teilaufgaben[0].ohne_wortlaut() && p.teilaufgaben[1].ohne_wortlaut());
        // The list of an untouched exam carries no parts, so no task text leaks either.
        let mut verdeckt = p.clone();
        verdeckt.unberuehrt = true;
        assert!(PruefungKurz::from(&verdeckt).teilaufgaben.is_none());
    }

    #[test]
    fn a_linked_task_brings_the_open_images_of_the_introduction_only() {
        let fach = tempfile::tempdir().unwrap();
        let lektionen = fach.path().join("lektionen");
        std::fs::create_dir(&lektionen).unwrap();
        let a = Id::new();
        std::fs::write(
            lektionen.join(format!("{a}-aufgabe.md")),
            format!(
                "---\nid: {a}\ntyp: lektion\nschema: 1\ntitel: Teil a\nfach: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\nrolle: altaufgabe\n---\n*Altprüfung, Aufgabe 1*\n\nDas Bild ![Gitter](anhang/e4/gitter.svg) und ![aus dem Netz](https://example.org/a.png).\n\n:::bild anhang/e4/detektor.png\nBeugungsbild auf dem **Detektor**\n:::\n\n:::bild anhang/e4/ohne-text.svg\n:::\n\n## Aufgabe {{#s-aufgabe verdeckt_ab=C}}\n\n:::bild anhang/e4/eingezeichnet.png verdeckt_ab=C\nMit eingezeichneter Lösung\n:::\n\n:::frage\nWelches Verfahren?\n:::\n\n:::hinweise\n1. Geheimer Hinweis\n:::\n\n:::loesung\nDebye-Scherrer\n:::\n\n:::bild anhang/e4/loesung.png verdeckt_ab=C\nLösungsskizze\n:::\n"
            ),
        )
        .unwrap();
        let dir = fach.path().join("pruefungen");
        std::fs::create_dir(&dir).unwrap();
        let text = format!(
            "---\nid: {}\ntyp: pruefung\ntitel: P\nart: pruefung\nteilaufgaben:\n  - {{nr: 1, punkte: 4, lektionen: [{a}]}}\n---\n",
            Id::new()
        );
        std::fs::write(dir.join("p.md"), text).unwrap();

        let (ok, broken) = lade_fach(fach.path()).unwrap();
        assert!(broken.is_empty(), "{broken:?}");
        let aufgabe = &ok[0].teilaufgaben[0].altaufgaben[0];
        assert_eq!(aufgabe.aufgabe, "Welches Verfahren?");
        assert_eq!(
            aufgabe.bilder,
            [
                AufgabeBild {
                    pfad: "anhang/e4/detektor.png".into(),
                    text: "Beugungsbild auf dem **Detektor**".into(),
                },
                AufgabeBild {
                    pfad: "anhang/e4/ohne-text.svg".into(),
                    text: String::new(),
                },
                AufgabeBild {
                    pfad: "anhang/e4/gitter.svg".into(),
                    text: String::new(),
                },
            ]
        );
        // Of the step's covered part only the solution field travels with the task, and
        // `probepruefung::aufgaben` empties that one until the hand-in.
        let json = serde_json::to_string(&Altaufgabe {
            loesung: None,
            ..aufgabe.clone()
        })
        .unwrap();
        for geheim in [
            "Geheimer Hinweis",
            "Debye-Scherrer",
            "eingezeichnet",
            "loesung.png",
        ] {
            assert!(!json.contains(geheim), "{geheim} in {json}");
        }
    }

    #[test]
    fn grade_by_the_key() {
        let k = [87.0, 75.0, 63.0, 50.0];
        let n = |e: f64| note(e, 100.0, &k).map(|n| (n.note, n.bis_besser));
        assert_eq!(n(87.0), Some((1, None)));
        assert_eq!(n(86.5), Some((2, Some(0.5))));
        assert_eq!(n(63.0), Some((3, Some(12.0))));
        assert_eq!(n(49.5), Some((5, Some(0.5))));
        assert_eq!(n(0.0), Some((5, Some(50.0))));
        assert_eq!(note(1.0, 0.0, &k), None);
        assert_eq!(note(1.0, 10.0, &k[..3]), None);
    }

    #[test]
    fn heatmap_falls_back_to_chapters_without_a_family() {
        let mut ohne = teil("1", 4.0, None);
        ohne.kapitel = vec!["Kapitel 1".into(), "Kapitel 2".into()];
        let mut nur_eins = teil("2", 6.0, None);
        nur_eins.kapitel = vec!["Kapitel 2".into()];
        // A family still wins over the chapters.
        let mut mit = teil("3", 5.0, Some("Bloch"));
        mit.kapitel = vec!["Kapitel 1".into()];
        let leer = teil("4", 3.0, None);
        let h = heatmap(&[pr(
            Art::Pruefung,
            Some("2025-03-07"),
            vec![ohne, nur_eins, mit, leer],
        )]);
        assert_eq!(h.familien.len(), 1);
        assert_eq!(h.familien[0].punkte, 5.0);
        let k: Vec<_> = h
            .kapitel
            .iter()
            .map(|f| (f.familie.as_str(), f.punkte, f.teilaufgaben))
            .collect();
        assert_eq!(k, [("Kapitel 2", 8.0, 2), ("Kapitel 1", 2.0, 1)]);
        assert!((h.kapitel[0].anteil - 0.8).abs() < 1e-12);
        assert_eq!(h.kapitel[0].antritte, 1);
        assert_eq!(
            (h.ohne_familie_punkte, h.ohne_familie_teilaufgaben),
            (3.0, 1)
        );
    }

    #[test]
    fn lade_fach_without_folder_is_empty() {
        let fach = tempfile::tempdir().unwrap();
        let (ok, broken) = lade_fach(fach.path()).unwrap();
        assert!(ok.is_empty() && broken.is_empty());
    }

    /// PP3: per examiner how many exams and points and where they lay; the subject's examiner
    /// first; an exam kept back counts with its points only; a generated one not at all.
    #[test]
    fn exams_by_examiner_count_points_and_keep_back_the_content() {
        let mit = |prof: &str, datum: &str, teile| {
            let mut p = pr(Art::Pruefung, Some(datum), teile);
            p.prof = Some(prof.into());
            p
        };
        let a = mit(
            "Beispiel",
            "2023-01-10",
            vec![teil("1", 20.0, Some("Grenzwerte"))],
        );
        let b = mit(
            "Beispiel, Muster",
            "2024-01-10",
            vec![teil("1", 10.0, Some("Reihen"))],
        );
        let mut c = mit(
            "muster",
            "2025-01-10",
            vec![teil("1", 40.0, Some("Geheim"))],
        );
        (c.unberuehrt, c.max) = (true, Some(50.0));
        let mut ki = mit("Beispiel", "2025-02-01", vec![teil("1", 99.0, Some("KI"))]);
        ki.art = Art::KiProbe;
        let ohne = pr(
            Art::Pruefung,
            Some("2022-01-10"),
            vec![teil("1", 5.0, None)],
        );
        let j = je_prof(&[a, b, c, ki, ohne], Some("Muster"));
        assert_eq!(j.naechster.as_deref(), Some("Muster"));
        assert_eq!(j.ohne_prof, 1);
        let namen: Vec<_> = j.profs.iter().map(|p| p.prof.as_str()).collect();
        assert_eq!(
            namen,
            ["Muster", "Beispiel"],
            "the examiner now first, as first spelt"
        );
        let (s, p) = (&j.profs[0], &j.profs[1]);
        assert!(s.aktuell && !p.aktuell);
        assert_eq!((s.pruefungen, s.zurueckgehalten, s.punkte), (2, 1, 60.0));
        let familien: Vec<_> = s
            .heatmap
            .familien
            .iter()
            .map(|f| f.familie.as_str())
            .collect();
        assert_eq!(familien, ["Reihen"], "nothing of the exam kept back");
        assert_eq!((p.pruefungen, p.punkte), (2, 30.0));
        assert_eq!(p.heatmap.familien[0].familie, "Grenzwerte");
        assert_eq!(s.zuletzt, "2025-01-10".parse().ok());
    }

    #[test]
    fn heatmap_weights_by_points_not_by_count() {
        let a = pr(
            Art::Pruefung,
            Some("2023-01-10"),
            vec![
                teil("1", 5.0, Some("Viele kleine")),
                teil("2", 5.0, Some("Viele kleine")),
                teil("3", 30.0, Some("Eine grosse")),
                teil("4", 10.0, None),
            ],
        );
        let h = heatmap(&[a]);
        assert_eq!(h.familien[0].familie, "Eine grosse");
        assert_eq!(h.familien[0].punkte, 30.0);
        assert_eq!(h.familien[0].teilaufgaben, 1);
        assert_eq!(h.familien[1].teilaufgaben, 2);
        assert_eq!(h.ohne_familie_punkte, 10.0);
        assert_eq!(h.ohne_familie_teilaufgaben, 1);
        // The unclassified 10 points stay out of the shares.
        assert!((h.familien[0].anteil - 0.75).abs() < 1e-12);
        let sum: f64 = h.familien.iter().map(|f| f.anteil).sum();
        assert!((sum - 1.0).abs() < 1e-12);
    }

    #[test]
    fn heatmap_counts_exams_once_and_tracks_latest() {
        let a = pr(
            Art::Pruefung,
            Some("2022-01-10"),
            vec![teil("1", 4.0, Some("F")), teil("2", 4.0, Some("F"))],
        );
        let b = pr(
            Art::Pruefung,
            Some("2023-01-10"),
            vec![teil("1", 2.0, Some("F"))],
        );
        let c = pr(Art::Pruefung, None, vec![teil("1", 2.0, Some("F"))]);
        let h = heatmap(&[a, b, c]);
        let f = &h.familien[0];
        assert_eq!((f.teilaufgaben, f.antritte, f.punkte), (4, 3, 12.0));
        assert_eq!(f.zuletzt, NaiveDate::from_ymd_opt(2023, 1, 10));
    }

    #[test]
    fn heatmap_ties_by_name() {
        let a = pr(
            Art::Pruefung,
            Some("2023-01-10"),
            vec![teil("1", 5.0, Some("Zeta")), teil("2", 5.0, Some("Alpha"))],
        );
        let h = heatmap(&[a]);
        let names: Vec<_> = h.familien.iter().map(|f| f.familie.as_str()).collect();
        assert_eq!(names, ["Alpha", "Zeta"]);
    }

    #[test]
    fn heatmap_leaves_untouched_exams_out_completely() {
        let open = pr(
            Art::Pruefung,
            Some("2022-01-10"),
            vec![teil("1", 5.0, Some("Offen")), teil("2", 3.0, None)],
        );
        let mut held_back = pr(
            Art::Pruefung,
            Some("2024-01-10"),
            vec![
                teil("1", 20.0, Some("Offen")),
                teil("2", 9.0, Some("Geheim")),
                teil("3", 4.0, None),
            ],
        );
        held_back.unberuehrt = true;
        let h = heatmap(&[open, held_back]);
        assert_eq!(h.familien.len(), 1);
        let f = &h.familien[0];
        assert_eq!((f.punkte, f.antritte), (5.0, 1));
        // Neither the held-back date nor its unclassified points leak.
        assert_eq!(f.zuletzt, NaiveDate::from_ymd_opt(2022, 1, 10));
        assert_eq!(
            (h.ohne_familie_punkte, h.ohne_familie_teilaufgaben),
            (3.0, 1)
        );
    }

    #[test]
    fn pruefung_kurz_hides_the_parts_of_a_held_back_exam() {
        let mut p = pr(
            Art::Pruefung,
            Some("2024-01-10"),
            vec![teil("1", 20.0, Some("Geheim")), teil("2", 5.0, None)],
        );
        p.link = Some("geheim-sose.pdf#page=2".into());
        p.quelle = Some("Moodle geheim-sose.pdf".into());
        let open = PruefungKurz::from(&p);
        assert_eq!(open.teilaufgaben.as_ref().map(Vec::len), Some(2));
        assert_eq!(open.link.as_deref(), Some("geheim-sose.pdf#page=2"));
        assert_eq!(open.max, 25.0);

        p.unberuehrt = true;
        let kurz = PruefungKurz::from(&p);
        assert!(kurz.unberuehrt);
        assert!(kurz.teilaufgaben.is_none());
        assert!(kurz.link.is_none());
        assert!(kurz.quelle.is_none());
        // Nothing about the families may survive in the serialized form either.
        assert!(!serde_json::to_string(&kurz).unwrap().contains("Geheim"));
    }

    #[test]
    fn heatmap_merges_families_ignoring_case_and_shows_first_spelling() {
        let newer = pr(
            Art::Pruefung,
            Some("2023-01-10"),
            vec![teil("1", 4.0, Some("bloch-wellen"))],
        );
        let older = pr(
            Art::Pruefung,
            Some("2021-01-10"),
            vec![teil("1", 6.0, Some(" Bloch-Wellen "))],
        );
        // Passed newest first on purpose: "first" means date order, not slice order.
        let h = heatmap(&[newer, older]);
        assert_eq!(h.familien.len(), 1);
        let f = &h.familien[0];
        assert_eq!(f.familie, "Bloch-Wellen");
        assert_eq!((f.punkte, f.antritte, f.teilaufgaben), (10.0, 2, 2));
    }

    #[test]
    fn heatmap_of_nothing_is_empty_and_zero_points_do_not_divide() {
        assert!(heatmap(&[]).familien.is_empty());
        let h = heatmap(&[pr(Art::Pruefung, None, vec![teil("1", 0.0, Some("F"))])]);
        assert_eq!(h.familien[0].anteil, 0.0);
    }

    #[test]
    fn suggestion_needs_four_sittings() {
        let three = sittings(&["2021-01-01", "2022-01-01", "2023-01-01"]);
        assert_eq!(unberuehrt_vorschlag(&three), None);
        let four = sittings(&["2021-01-01", "2023-01-01", "2022-01-01", "2020-01-01"]);
        let v = unberuehrt_vorschlag(&four).unwrap();
        assert_eq!(v.antritte, 4);
        assert_eq!(v.pruefung, four[1].id);
    }

    #[test]
    fn suggestion_ignores_exercises_but_counts_protocols() {
        let mut list = sittings(&["2021-01-01", "2022-01-01", "2023-01-01"]);
        list.push(pr(Art::Uebung, Some("2024-01-01"), vec![]));
        list.push(pr(Art::Altfragen, Some("2025-01-01"), vec![]));
        assert_eq!(unberuehrt_vorschlag(&list), None);
        let id = list[2].id;
        list.push(pr(Art::Gedaechtnisprotokoll, Some("2022-06-01"), vec![]));
        let v = unberuehrt_vorschlag(&list).unwrap();
        assert_eq!((v.pruefung, v.antritte), (id, 4));
    }

    #[test]
    fn no_suggestion_when_already_marked() {
        let mut list = sittings(&["2021-01-01", "2022-01-01", "2023-01-01", "2024-01-01"]);
        list[0].unberuehrt = true;
        assert_eq!(unberuehrt_vorschlag(&list), None);
    }

    #[test]
    fn undated_exam_counts_but_is_never_newest() {
        let mut list = sittings(&["2021-01-01", "2022-01-01", "2023-01-01"]);
        list.push(pr(Art::Pruefung, None, vec![]));
        let v = unberuehrt_vorschlag(&list).unwrap();
        assert_eq!(v.pruefung, list[2].id);
        let undated: Vec<_> = (0..4).map(|_| pr(Art::Pruefung, None, vec![])).collect();
        assert_eq!(unberuehrt_vorschlag(&undated), None);
    }

    #[test]
    fn markiere_unberuehrt_changes_only_that_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.md");
        let before = "---
id: 01JC8Z5Q6V3T9X0M2K4N7R8S1A
typ: pruefung
# comment stays
titel: \"Klausur\"
art: pruefung
unberuehrt: false
extra_feld:   bleibt
teilaufgaben:
  - nr: '1.10'
    punkte: 3
    unberuehrt: nested stays
---
Text mit --- im Körper
---
";
        std::fs::write(&path, before).unwrap();

        markiere_unberuehrt(&path, true).unwrap();
        let expected = before.replacen("unberuehrt: false", "unberuehrt: true", 1);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), expected);
        let p = Pruefung::from_document(&frontmatter::read(&path).unwrap()).unwrap();
        assert!(p.unberuehrt);
        assert_eq!(p.teilaufgaben[0].nr, "1.10");

        markiere_unberuehrt(&path, false).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
    }

    #[test]
    fn markiere_unberuehrt_appends_missing_key_before_closing_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.md");
        let before =
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nart: pruefung\n---\nText\n";
        std::fs::write(&path, before).unwrap();
        markiere_unberuehrt(&path, true).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nart: pruefung\nunberuehrt: true\n---\nText\n"
        );
    }

    #[test]
    fn markiere_unberuehrt_keeps_trailing_comment() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.md");
        let before = "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nart: pruefung\nunberuehrt: false   # der Nutzer entscheidet\n---\n";
        std::fs::write(&path, before).unwrap();
        markiere_unberuehrt(&path, true).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            before.replace("false", "true")
        );
    }

    #[test]
    fn markiere_unberuehrt_refuses_forms_it_cannot_edit_and_leaves_file_alone() {
        let head = "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nart: pruefung\n";
        let cases = [
            "unberuehrt : false\n---\nText\n",
            "\"unberuehrt\": false\n---\nText\n",
            "unberuehrt:\n  false\n---\nText\n",
            // The appended line would land after the YAML document end marker.
            "foo: bar\n...\n---\nText\n",
        ];
        let dir = tempfile::tempdir().unwrap();
        for (i, tail) in cases.iter().enumerate() {
            let path = dir.path().join(format!("p{i}.md"));
            let before = format!("{head}{tail}");
            std::fs::write(&path, &before).unwrap();
            let err = markiere_unberuehrt(&path, true).unwrap_err();
            assert!(
                err.to_string().contains("please set it by hand"),
                "{tail}: {err}"
            );
            assert_eq!(std::fs::read_to_string(&path).unwrap(), before, "{tail}");
        }
    }

    #[test]
    fn markiere_unberuehrt_keeps_crlf_and_bom() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p.md");
        let base =
            "\u{feff}---\r\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\r\ntyp: pruefung\r\nart: pruefung\r\n";
        std::fs::write(&path, format!("{base}---\r\nText\r\n")).unwrap();
        markiere_unberuehrt(&path, true).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            format!("{base}unberuehrt: true\r\n---\r\nText\r\n")
        );
        markiere_unberuehrt(&path, false).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            format!("{base}unberuehrt: false\r\n---\r\nText\r\n")
        );
    }

    #[test]
    fn markiere_unberuehrt_refuses_other_types() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.md");
        std::fs::write(&path, "---\ntyp: thema\ntitel: T\n---\n").unwrap();
        assert!(markiere_unberuehrt(&path, true).is_err());
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("unberuehrt"));
    }

    #[test]
    fn reads_titel_quelle_link_and_prof() {
        let p = Pruefung::from_document(&with(
            "art: pruefung\nprof: Beispiel\nquelle: Echte Prüfung\nlink: alt.pdf#page=47\n\
             teilaufgaben:\n  - nr: I\n    punkte: 10\n    titel: Fermigas\n    link: alt.pdf#page=48",
        ))
        .unwrap();
        assert_eq!(p.prof.as_deref(), Some("Beispiel"));
        assert_eq!(p.quelle.as_deref(), Some("Echte Prüfung"));
        assert_eq!(p.link.as_deref(), Some("alt.pdf#page=47"));
        let t = &p.teilaufgaben[0];
        assert_eq!(t.titel.as_deref(), Some("Fermigas"));
        assert_eq!(t.link.as_deref(), Some("alt.pdf#page=48"));
        assert_eq!(t.quelle, None);
        assert_eq!(PruefungKurz::from(&p).prof.as_deref(), Some("Beispiel"));
        assert_eq!(p.hilfsmittel, None);
    }

    /// FX3: the app sets the cut-out of a part; the rest of the file stays, and an exam kept
    /// back, a frame off the page or a part that is not there change nothing.
    #[test]
    fn the_cut_out_of_a_part_is_set_in_the_file_and_never_for_an_exam_kept_back() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.md");
        let datei = |extra: &str| {
            format!(
                "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: P # Kurz\nart: pruefung\n{extra}link: alt.pdf#page=2\nteilaufgaben:\n  - nr: '1'\n    punkte: 5\n    themen: [Linsen]\n  - nr: 2\n    punkte: 3\n    link: teil.pdf#page=9\nmax: 8\n---\nText\n",
                Id::new()
            )
        };
        std::fs::write(&p, datei("")).unwrap();
        let rahmen = Bereich {
            x: 0.1004,
            y: 0.2,
            b: 0.8,
            h: 0.3,
        };
        assert_eq!(
            setze_ausschnitt(&p, "1", 4, rahmen).unwrap(),
            "alt.pdf#page=4"
        );
        setze_ausschnitt(&p, "2", 7, rahmen).unwrap();
        let text = std::fs::read_to_string(&p).unwrap();
        assert!(
            text.contains("titel: P # Kurz\n") && text.ends_with("max: 8\n---\nText\n"),
            "{text}"
        );
        let gelesen = Pruefung::from_document(&frontmatter::parse(&text).unwrap()).unwrap();
        let (a, b) = (&gelesen.teilaufgaben[0], &gelesen.teilaufgaben[1]);
        assert_eq!(a.link.as_deref(), Some("alt.pdf#page=4"));
        assert_eq!(a.ausschnitt, Some(Bereich { x: 0.1, ..rahmen }));
        assert_eq!(
            (a.punkte, a.themen.as_slice()),
            (5.0, &["Linsen".to_string()][..])
        );
        // A part with its own file keeps that file.
        assert_eq!(b.link.as_deref(), Some("teil.pdf#page=7"));
        assert_eq!(b.nr, "2");
        // Refused, and the file stays byte for byte.
        let schief = Bereich { b: 1.5, ..rahmen };
        assert!(setze_ausschnitt(&p, "1", 4, schief).is_err());
        assert!(setze_ausschnitt(&p, "1", 0, rahmen).is_err());
        assert!(setze_ausschnitt(&p, "9", 4, rahmen).is_err());
        assert_eq!(std::fs::read_to_string(&p).unwrap(), text);
        let zu = datei("unberuehrt: true\n");
        std::fs::write(&p, &zu).unwrap();
        let f = setze_ausschnitt(&p, "1", 4, rahmen).unwrap_err();
        assert!(f.to_string().contains("zurückgehalten"), "{f}");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), zu);
    }

    #[test]
    fn a_part_keeps_its_cut_out_only_if_it_is_a_frame_on_the_page() {
        let teil = |a: &str| {
            Pruefung::from_document(&with(&format!(
                "art: pruefung\nteilaufgaben:\n  - nr: '1'\n    punkte: 5\n    link: alt.pdf#page=3\n    ausschnitt: {a}"
            )))
            .unwrap()
            .teilaufgaben
            .remove(0)
            .ausschnitt
        };
        assert_eq!(
            teil("{x: 0.1, y: 0.2, b: 0.8, h: 0.3}"),
            Some(Bereich {
                x: 0.1,
                y: 0.2,
                b: 0.8,
                h: 0.3
            })
        );
        // Off the page, empty, half or no frame at all: not set, and the exam is not broken.
        for kaputt in [
            "{x: 0.5, y: 0, b: 0.8, h: 0.3}",
            "{x: 0, y: 0, b: 0, h: 0.3}",
            "{x: 0.1}",
            "ja",
            "[0.1, 0.2, 0.8, 0.3]",
        ] {
            assert_eq!(teil(kaputt), None, "{kaputt}");
        }
    }

    #[test]
    fn display_fields_never_break_a_hand_written_exam() {
        let p = Pruefung::from_document(&with(
            "art: pruefung\nprof: [Beispiel, Muster]\nlink: {a: 1}\nquelle: 2019",
        ))
        .unwrap();
        assert_eq!(p.prof.as_deref(), Some("Beispiel, Muster"));
        assert_eq!(p.link, None);
        assert_eq!(p.quelle.as_deref(), Some("2019"));
    }

    #[test]
    fn the_allowed_aids_come_from_the_line_in_the_text() {
        let lies = |body: &str| {
            let text = format!(
                "---\nid: 01M63GBT56G637ZN7Z7N0XAC5X\ntyp: pruefung\nschema: 1\ntitel: P\nart: pruefung\n---\n{body}"
            );
            let p = Pruefung::from_document(&frontmatter::parse(&text).unwrap()).unwrap();
            PruefungKurz::from(&p).hilfsmittel
        };
        assert_eq!(
            lies("Etwas davor\n\nErlaubt: A4-Zettel und Taschenrechner\n").as_deref(),
            Some("A4-Zettel und Taschenrechner")
        );
        assert_eq!(lies("Erlaubt:\n"), None);
        assert!(text_leer("\nErlaubt: A4-Zettel\n\n") && text_leer(""));
        assert!(!text_leer("Erlaubt: nichts\n\nAufgabe 1a: Federpendel.\n"));
        assert_eq!(lies("Nicht Erlaubt: nichts\n"), None);
    }

    #[test]
    fn notenschluessel_needs_four_descending_percentages() {
        let dir = tempfile::tempdir().unwrap();
        let fach = |zeile: &str| {
            let kopf = "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: fach\nschema: 1\ntitel: E4\n";
            std::fs::write(dir.path().join("fach.md"), format!("{kopf}{zeile}\n---\n")).unwrap();
            notenschluessel(dir.path())
        };
        assert_eq!(notenschluessel(dir.path()), None);
        assert_eq!(
            fach("notenschluessel: [87, 75, 63, 50]"),
            Some(vec![87.0, 75.0, 63.0, 50.0])
        );
        let halbe = fach("notenschluessel: [87.5, 75, 62.5, 50]");
        assert_eq!(halbe, Some(vec![87.5, 75.0, 62.5, 50.0]));
        assert_eq!(fach("kurz: E4"), None);
        assert_eq!(fach("notenschluessel: [50, 63, 75, 87]"), None);
        assert_eq!(fach("notenschluessel: [120, 75, 63, 50]"), None);
        assert_eq!(fach("notenschluessel: [87]"), None);
        assert_eq!(fach("notenschluessel: [90, 87, 75, 63, 50]"), None);
        assert_eq!(fach("notenschluessel: gut"), None);
    }

    #[test]
    fn markiere_ki_geprueft_updates_only_generated_exams_and_refuses_real_ones() {
        let dir = tempfile::tempdir().unwrap();
        let ki_pfad = dir.path().join("ki.md");
        std::fs::write(
            &ki_pfad,
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: pruefung\nschema: 1\ntitel: KI-Probe\nart: ki_probe\nki: ungeprueft\n---\nText bleibt.\n",
        )
        .unwrap();

        markiere_ki_geprueft(&ki_pfad, KiBeleg::Rechnung).unwrap();
        let doc = frontmatter::read(&ki_pfad).unwrap();
        let p = Pruefung::from_document(&doc).unwrap();
        assert_eq!(p.ki, Some(KiStand::Geprueft));
        assert_eq!(p.ki_bestaetigt, Some(KiBeleg::Rechnung));
        assert_eq!(doc.body.trim(), "Text bleibt.");

        // Updating to Nutzer replaces ki_bestaetigt cleanly.
        markiere_ki_geprueft(&ki_pfad, KiBeleg::Nutzer).unwrap();
        let p2 = Pruefung::from_document(&frontmatter::read(&ki_pfad).unwrap()).unwrap();
        assert_eq!(p2.ki_bestaetigt, Some(KiBeleg::Nutzer));

        // Real exam is refused and left untouched.
        let echt_pfad = dir.path().join("echt.md");
        let echt_roh = "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: pruefung\nschema: 1\ntitel: Echt\nart: pruefung\n---\n";
        std::fs::write(&echt_pfad, echt_roh).unwrap();
        assert!(markiere_ki_geprueft(&echt_pfad, KiBeleg::Nutzer).is_err());
        assert_eq!(std::fs::read_to_string(&echt_pfad).unwrap(), echt_roh);
    }

    #[test]
    fn aufgespart_flag_locks_exam_and_markiere_aufgespart_keeps_flags_in_sync() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("exam.md");
        std::fs::write(
            &pfad,
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1C\ntyp: pruefung\nschema: 1\ntitel: Klausur 2026\nart: pruefung\naufgespart: true\nlink: klausur-2026.pdf\nteilaufgaben:\n  - nr: '1'\n    punkte: 10\n---\n",
        )
        .unwrap();

        let doc = frontmatter::read(&pfad).unwrap();
        assert!(verdeckt(&doc));
        let p = Pruefung::from_document(&doc).unwrap();
        assert!(p.ist_aufgespart());
        assert!(p.unberuehrt);
        let kurz = PruefungKurz::from(&p);
        assert!(kurz.teilaufgaben.is_none());
        assert!(kurz.link.is_none());

        // Clearing via markiere_aufgespart updates both `unberuehrt` and `aufgespart` so the exam
        // actually opens cleanly.
        markiere_aufgespart(&pfad, false).unwrap();
        let doc2 = frontmatter::read(&pfad).unwrap();
        assert!(!verdeckt(&doc2));
        let p2 = Pruefung::from_document(&doc2).unwrap();
        assert!(!p2.ist_aufgespart());

        // Re-locking via markiere_aufgespart locks it again.
        markiere_aufgespart(&pfad, true).unwrap();
        let doc3 = frontmatter::read(&pfad).unwrap();
        assert!(verdeckt(&doc3));
        assert!(Pruefung::from_document(&doc3).unwrap().ist_aufgespart());
    }
}
