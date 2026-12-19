//! A recorded lecture with its text (`docs/format/vorlesung.md`).
//!
//! The file holds what was said, in pieces with their start second. Markers set while listening
//! live in `sitzungen/` and are only appended: ticking one off appends the line again, and the
//! youngest line per marker counts. The sound never enters the vault, because it is large and
//! would sync to every device; it lies in the app's data folder and [`ton_aufraeumen`] deletes it
//! after [`TON_TAGE`].

use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub use abschnitte::{Abschnitt, Kandidat, KandidatArt};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::Serialize;
use serde_json::json;
use serde_yaml::Value;

use crate::error::{io, Error, Result};
use crate::frontmatter::{self, text, Document};
use crate::lektion::Befund;
use crate::log::{self, Event};
use crate::{uebersicht, Id, Vault};

pub mod datei;
pub mod ton;

/// Value of `typ` in the frontmatter.
pub const TYP: &str = "vorlesung";
/// Folder below the subject's folder.
pub const ORDNER: &str = "vorlesungen";
/// Markers belong to the time spent learning, like the ticks of a reading plan.
const LOG_DIR: &str = "sitzungen";
const ART_MARKER: &str = "vo_marker";
const MAX_REFERENZ: usize = 500;
/// Days the sound is kept, counted from the start of the recording (decision of 6. 12.).
pub const TON_TAGE: i64 = 7;

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// Where the sound came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Quelle {
    Mikro,
    Pc,
    Datei,
}

impl Quelle {
    pub fn wort(self) -> &'static str {
        match self {
            Quelle::Mikro => "mikro",
            Quelle::Pc => "pc",
            Quelle::Datei => "datei",
        }
    }

    fn aus(s: &str) -> Option<Self> {
        [Quelle::Mikro, Quelle::Pc, Quelle::Datei]
            .into_iter()
            .find(|q| q.wort() == s)
    }
}

/// A piece of the text with the second it starts at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Stueck {
    pub sekunde: u32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Vorlesung {
    pub id: Id,
    pub fach: String,
    pub titel: String,
    pub nummer: u32,
    pub datum: NaiveDate,
    /// Length of the recording in seconds.
    pub dauer: u32,
    pub quelle: Quelle,
    /// The model that wrote the text; none while there is no text yet.
    pub modell: Option<String>,
    pub stuecke: Vec<Stueck>,
    /// VL9: the lecture cut into sections, empty until [`abschnitte`] has run.
    pub abschnitte: Vec<Abschnitt>,
    /// VL9: candidates for exam notes and to-dos the model found; the learner confirms them.
    pub kandidaten: Vec<Kandidat>,
    /// VL4: while the text is being written, the second it reaches; `None` once it is whole (or
    /// there is none yet). Lets an interrupted run go on where it stopped.
    pub text_bis: Option<u32>,
}

fn zahl(doc: &Document, key: &str) -> std::result::Result<u32, String> {
    doc.meta
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| format!("`{key}` fehlt oder ist keine ganze Zahl ≥ 0."))
}

impl Vorlesung {
    pub fn aus_dokument(doc: &Document) -> std::result::Result<Self, String> {
        if doc.get_str("typ") != Some(TYP) {
            return Err(format!("`typ` ist nicht `{TYP}`."));
        }
        let pflicht = |k: &str| text(doc, k).ok_or_else(|| format!("`{k}` fehlt."));
        let quelle = pflicht("quelle")?;
        let datum = pflicht("datum")?;
        Ok(Vorlesung {
            id: doc.id().ok_or("`id` fehlt oder ist keine ID.")?,
            fach: pflicht("fach")?,
            titel: pflicht("titel")?,
            nummer: zahl(doc, "nummer")?,
            datum: datum
                .parse()
                .map_err(|_| format!("`datum` ist kein Tag (JJJJ-MM-TT): {datum}"))?,
            dauer: zahl(doc, "dauer")?,
            quelle: Quelle::aus(&quelle).ok_or_else(|| {
                format!("`quelle` ist `{quelle}`, erlaubt sind mikro, pc und datei.")
            })?,
            modell: text(doc, "modell"),
            stuecke: text_lesen(&doc.body)?,
            abschnitte: liste_lesen(doc, "abschnitte")?,
            kandidaten: liste_lesen(doc, "kandidaten")?,
            text_bis: match doc.meta.get("text_bis") {
                None => None,
                Some(_) => Some(zahl(doc, "text_bis")?),
            },
        })
    }

    pub fn dokument(&self) -> Document {
        let mut doc = Document::new(self.id, TYP, &self.titel);
        doc.set("fach", self.fach.as_str());
        doc.set("nummer", u64::from(self.nummer));
        doc.set("datum", self.datum.to_string());
        doc.set("dauer", u64::from(self.dauer));
        doc.set("quelle", self.quelle.wort());
        if let Some(m) = &self.modell {
            doc.set("modell", m.as_str());
        }
        if let Some(bis) = self.text_bis {
            doc.set("text_bis", u64::from(bis));
        }
        for (k, v) in [
            ("abschnitte", serde_yaml::to_value(&self.abschnitte)),
            ("kandidaten", serde_yaml::to_value(&self.kandidaten)),
        ] {
            if let Ok(v @ Value::Sequence(_)) = v {
                if v.as_sequence().is_some_and(|l| !l.is_empty()) {
                    doc.set(k, v);
                }
            }
        }
        doc.body = text_schreiben(&self.stuecke);
        doc
    }
}

fn liste_lesen<T: serde::de::DeserializeOwned>(
    doc: &Document,
    key: &str,
) -> std::result::Result<Vec<T>, String> {
    match doc.meta.get(key) {
        None => Ok(Vec::new()),
        Some(v) => serde_yaml::from_value(v.clone()).map_err(|e| format!("`{key}`: {e}")),
    }
}

/// `h:mm:ss` as seconds.
fn zeit_lesen(s: &str) -> Option<u32> {
    let mut teile = s.split(':');
    let (h, m, sek) = (teile.next()?, teile.next()?, teile.next()?);
    if teile.next().is_some() || m.len() != 2 || sek.len() != 2 {
        return None;
    }
    let (h, m, sek): (u32, u32, u32) = (h.parse().ok()?, m.parse().ok()?, sek.parse().ok()?);
    (m < 60 && sek < 60).then(|| h * 3600 + m * 60 + sek)
}

pub fn zeit(s: u32) -> String {
    format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}

/// The pieces of a body. Lines before the first time stamp are an error: their second is unknown.
pub fn text_lesen(body: &str) -> std::result::Result<Vec<Stueck>, String> {
    let mut stuecke: Vec<Stueck> = Vec::new();
    for (nr, zeile) in body.lines().enumerate() {
        let start = zeile
            .strip_prefix('[')
            .and_then(|r| r.split_once(']'))
            .and_then(|(z, rest)| Some((zeit_lesen(z)?, rest.trim())));
        match (start, stuecke.last_mut()) {
            (Some((sekunde, rest)), _) => stuecke.push(Stueck {
                sekunde,
                text: rest.to_string(),
            }),
            (None, _) if zeile.trim().is_empty() => {}
            (None, Some(s)) => {
                s.text.push('\n');
                s.text.push_str(zeile.trim());
            }
            (None, None) => {
                return Err(format!(
                    "Zeile {} des Textes steht vor der ersten Zeit `[h:mm:ss]`.",
                    nr + 1
                ))
            }
        }
    }
    Ok(stuecke)
}

pub fn text_schreiben(stuecke: &[Stueck]) -> String {
    stuecke
        .iter()
        .map(|s| format!("[{}] {}\n", zeit(s.sekunde), s.text))
        .collect()
}

/// Content rules that need no other file.
pub fn pruefe_vorlesung(v: &Vorlesung) -> Vec<String> {
    let mut f = Vec::new();
    if v.nummer == 0 {
        f.push("`nummer` beginnt bei 1.".into());
    }
    if let Some(bis) = v.text_bis {
        if bis > v.dauer {
            f.push(format!(
                "`text_bis` ({}) liegt nach dem Ende ({}).",
                zeit(bis),
                zeit(v.dauer)
            ));
        }
        if v.modell.is_none() {
            f.push("`text_bis` ohne `modell`: Welches Modell schreibt den Text?".into());
        }
    }
    if !v.stuecke.is_empty() && v.modell.is_none() {
        f.push("Text ohne `modell`: Welches Modell hat ihn geschrieben?".into());
    }
    for w in v.stuecke.windows(2) {
        if w[1].sekunde <= w[0].sekunde {
            f.push(format!(
                "Stück [{}] steht nach [{}]: Startsekunden steigen.",
                zeit(w[1].sekunde),
                zeit(w[0].sekunde)
            ));
        }
    }
    if let Some(s) = v.stuecke.iter().find(|s| s.sekunde > v.dauer) {
        f.push(format!(
            "Stück [{}] liegt nach dem Ende ({}).",
            zeit(s.sekunde),
            zeit(v.dauer)
        ));
    }
    f.extend(abschnitte::pruefe(v));
    f
}

/// The title code suggests: `VO 03 · 14.10.`.
pub fn titel(nummer: u32, datum: NaiveDate) -> String {
    format!("VO {nummer:02} · {:02}.{:02}.", datum.day(), datum.month())
}

fn fach_ordner(vault: &Vault, fach: &str) -> Result<PathBuf> {
    uebersicht::fach_verzeichnis(vault, fach)?
        .ok_or_else(|| abgelehnt(format!("Das Fach {fach} gibt es nicht.")))
}

/// The lecture files of a subject folder, sorted by name.
fn dateien(fach_dir: &Path) -> Result<Vec<PathBuf>> {
    let dir = fach_dir.join(ORDNER);
    let eintraege = match std::fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&dir)(e)),
    };
    let mut out: Vec<PathBuf> = eintraege
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "md"))
        .collect();
    out.sort();
    Ok(out)
}

/// The readable lectures of a subject, by number. Unreadable files are left to [`pruefe`].
pub fn liste(vault: &Vault, fach: &str) -> Result<Vec<Vorlesung>> {
    let mut out: Vec<Vorlesung> = dateien(&fach_ordner(vault, fach)?)?
        .iter()
        .filter_map(|d| frontmatter::read(d).ok())
        .filter_map(|d| Vorlesung::aus_dokument(&d).ok())
        .collect();
    out.sort_by_key(|v| (v.nummer, v.id));
    Ok(out)
}

/// The `datum` of a lecture file from its frontmatter alone, without reading the transcript
/// below it. `None` when the file or its head cannot be read.
fn kopf_datum(pfad: &Path) -> Option<NaiveDate> {
    use std::io::BufRead;
    let mut zeilen = std::io::BufReader::new(std::fs::File::open(pfad).ok()?).lines();
    let erste = zeilen.next()?.ok()?;
    if erste.trim_start_matches('\u{feff}').trim_end() != "---" {
        return None;
    }
    let mut kopf = format!("{erste}\n");
    for z in zeilen {
        let z = z.ok()?;
        kopf.push_str(&z);
        kopf.push('\n');
        if z.trim_end() == "---" {
            return text(&frontmatter::parse(&kopf).ok()?, "datum")?
                .parse()
                .ok();
        }
    }
    None
}

/// All readable lectures held on `datum`, over every subject (VL12: what was on today).
pub fn vom_tag(vault: &Vault, datum: NaiveDate) -> Result<Vec<Vorlesung>> {
    let mut out = Vec::new();
    let Ok(faecher) = std::fs::read_dir(vault.path("faecher")) else {
        return Ok(out);
    };
    let mut ordner: Vec<PathBuf> = faecher
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_dir())
        .collect();
    ordner.sort();
    for dir in ordner {
        out.extend(
            dateien(&dir)?
                .iter()
                // PA13: Home asks this on every visit, and late in the term there are many long
                // transcripts. Only the head says the day; the whole file only for that day.
                .filter(|d| kopf_datum(d) == Some(datum))
                .filter_map(|d| frontmatter::read(d).ok())
                .filter_map(|d| Vorlesung::aus_dokument(&d).ok())
                .filter(|v| v.datum == datum),
        );
    }
    out.sort_by_key(|v| (v.nummer, v.id));
    Ok(out)
}

/// Next number and title for a lecture on `datum`: one past the highest of the subject.
pub fn vorschlag(vault: &Vault, fach: &str, datum: NaiveDate) -> Result<(u32, String)> {
    let nummer = liste(vault, fach)?
        .iter()
        .map(|v| v.nummer)
        .max()
        .unwrap_or(0)
        + 1;
    Ok((nummer, titel(nummer, datum)))
}

/// Writes a lecture to `faecher/<fach>/vorlesungen/<id>.md`, new or replacing its own file.
pub fn schreiben(vault: &Vault, v: &Vorlesung) -> Result<PathBuf> {
    if let Some(f) = pruefe_vorlesung(v).into_iter().next() {
        return Err(abgelehnt(f));
    }
    if v.titel.trim().is_empty() {
        return Err(abgelehnt("Die Vorlesung braucht einen Titel."));
    }
    if let Some(andere) = liste(vault, &v.fach)?
        .iter()
        .find(|o| o.nummer == v.nummer && o.id != v.id)
    {
        return Err(abgelehnt(format!(
            "Die Nummer {} hat schon „{}“.",
            v.nummer, andere.titel
        )));
    }
    let pfad = fach_ordner(vault, &v.fach)?
        .join(ORDNER)
        .join(format!("{}.md", v.id));
    frontmatter::write(&pfad, &v.dokument())?;
    Ok(pfad)
}

/// Finds a lecture by ID in any subject.
pub fn finden(vault: &Vault, id: Id) -> Result<Option<(PathBuf, Vorlesung)>> {
    let faecher = vault.path("faecher");
    let eintraege = match std::fs::read_dir(&faecher) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(&faecher)(e)),
    };
    for fach_dir in eintraege.filter_map(|e| e.ok().map(|e| e.path())) {
        let datei = fach_dir.join(ORDNER).join(format!("{id}.md"));
        if let Ok(v) = frontmatter::read(&datei)
            .map_err(|e| e.to_string())
            .and_then(|d| Vorlesung::aus_dokument(&d))
        {
            return Ok(Some((datei, v)));
        }
    }
    Ok(None)
}

/// The lecture of a recording that starts now: its ID is made here, so the seven days of the
/// sound count from the start, and markers set during the recording already have their lecture.
/// Number and title are the suggestion; the length follows with [`aufnahme_beenden`].
pub fn aufnahme_beginnen(
    vault: &Vault,
    fach: &str,
    quelle: Quelle,
    datum: NaiveDate,
) -> Result<Vorlesung> {
    let (nummer, titel) = vorschlag(vault, fach, datum)?;
    let v = Vorlesung {
        id: Id::new(),
        fach: fach.to_string(),
        titel,
        nummer,
        datum,
        dauer: 0,
        quelle,
        modell: None,
        stuecke: Vec::new(),
        abschnitte: Vec::new(),
        kandidaten: Vec::new(),
        text_bis: None,
    };
    schreiben(vault, &v)?;
    Ok(v)
}

/// Puts the length of the finished (or rescued) recording into its lecture.
pub fn aufnahme_beenden(vault: &Vault, id: Id, dauer: u32) -> Result<Vorlesung> {
    let (_, mut v) =
        finden(vault, id)?.ok_or_else(|| abgelehnt("Diese Vorlesung gibt es nicht mehr."))?;
    v.dauer = v.dauer.max(dauer);
    schreiben(vault, &v)?;
    Ok(v)
}

/// A lecture made from a sound or video file (VL8): its length is read first, so a file that is
/// no sound makes no lecture. The file stays where it is; only its place is remembered on this
/// device, for as long as the sound of a lecture is kept.
pub fn aus_datei(
    vault: &Vault,
    ton: &Path,
    fach: &str,
    datei: &Path,
    datum: NaiveDate,
) -> Result<Vorlesung> {
    let dauer = datei::dauer(datei)?;
    let v = aufnahme_beginnen(vault, fach, Quelle::Datei, datum)?;
    if let Err(e) = datei::quelle_merken(ton, v.id, datei) {
        // Without the place the text could never be written: no half lecture stays behind.
        if let Some((pfad, _)) = finden(vault, v.id)? {
            let _ = std::fs::remove_file(pfad);
        }
        return Err(e);
    }
    aufnahme_beenden(vault, v.id, dauer)
}

/// Folder of the lecture sound inside the app's data folder (never inside the vault).
pub fn ton_ordner(app_daten: &Path) -> PathBuf {
    app_daten.join(ORDNER)
}

/// After a recording stopped: its length goes into the lecture, and sound older than
/// [`TON_TAGE`] goes, so the folder is tidied after every recording, not only at the start.
pub fn aufnahme_abschliessen(
    vault: &Vault,
    ton: &Path,
    id: Id,
    sekunden: u32,
    jetzt: DateTime<Utc>,
) -> Result<Vorlesung> {
    let v = aufnahme_beenden(vault, id, sekunden)?;
    ton_aufraeumen(ton, jetzt)?;
    Ok(v)
}

/// Finishes the sound a crash left behind and closes its lecture like [`aufnahme_abschliessen`].
/// A lecture deleted meanwhile leaves just the sound, which goes with the seven days.
pub fn aufnahme_retten(
    vault: &Vault,
    ton: &Path,
    id: Id,
    jetzt: DateTime<Utc>,
) -> Result<Option<Vorlesung>> {
    let (_, sekunden) = ton::retten(ton, id)?;
    if finden(vault, id)?.is_none() {
        ton_aufraeumen(ton, jetzt)?;
        return Ok(None);
    }
    aufnahme_abschliessen(vault, ton, id, sekunden, jetzt).map(Some)
}

/// Starts (or restarts) the text of a lecture with `modell`: the old text goes, the new one
/// grows with [`text_weiter`]. Sections cut from the old text (VL9) no longer fit and go too.
pub fn text_beginnen(vault: &Vault, id: Id, modell: &str) -> Result<Vorlesung> {
    let (_, mut v) =
        finden(vault, id)?.ok_or_else(|| abgelehnt("Diese Vorlesung gibt es nicht mehr."))?;
    v.modell = Some(modell.to_string());
    v.stuecke.clear();
    v.abschnitte.clear();
    v.kandidaten.clear();
    v.text_bis = Some(0);
    schreiben(vault, &v)?;
    Ok(v)
}

/// Appends what was written up to second `bis`. Pieces before the point reached are dropped, so
/// a run that repeats its last window writes nothing twice. At the end of the recording the text
/// is whole and `text_bis` goes.
pub fn text_weiter(vault: &Vault, id: Id, neue: Vec<Stueck>, bis: u32) -> Result<Vorlesung> {
    let (_, mut v) =
        finden(vault, id)?.ok_or_else(|| abgelehnt("Diese Vorlesung gibt es nicht mehr."))?;
    let ab = v
        .text_bis
        .ok_or_else(|| abgelehnt("Für diese Vorlesung wird gerade kein Text geschrieben."))?;
    let letzte = v.stuecke.last().map(|s| s.sekunde);
    v.stuecke.extend(
        neue.into_iter()
            .filter(|s| s.sekunde >= ab && letzte.is_none_or(|l| s.sekunde > l))
            .filter(|s| !s.text.trim().is_empty()),
    );
    v.text_bis = (bis < v.dauer).then_some(bis.max(ab));
    schreiben(vault, &v)?;
    Ok(v)
}

/// Lectures of the vault whose text stopped half way, oldest first: they can go on.
pub fn text_offen(vault: &Vault) -> Result<Vec<Vorlesung>> {
    let mut out = Vec::new();
    let faecher = vault.path("faecher");
    let eintraege = match std::fs::read_dir(&faecher) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(io(&faecher)(e)),
    };
    for fach_dir in eintraege
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_dir())
    {
        for datei in dateien(&fach_dir)? {
            if let Some(v) = frontmatter::read(&datei)
                .ok()
                .and_then(|d| Vorlesung::aus_dokument(&d).ok())
                .filter(|v| v.text_bis.is_some())
            {
                out.push(v);
            }
        }
    }
    out.sort_by_key(|v| v.id);
    Ok(out)
}

/// A word with its start in seconds, as Scribe gives it (spaces are words of their own there).
#[derive(Debug, Clone, PartialEq)]
pub struct Wort {
    pub start: f64,
    pub text: String,
}

/// Pieces of about half a minute from timed words: a new piece begins at the first sentence end
/// after 30 s, and after 60 s in any case, so a speaker without full stops still gets pieces.
pub fn stuecke_aus_woertern(woerter: &[Wort]) -> Vec<Stueck> {
    let mut out: Vec<Stueck> = Vec::new();
    let mut satzende = true;
    for w in woerter {
        let sekunde = w.start.max(0.0).floor() as u32;
        let neu = match out.last() {
            None => true,
            Some(s) => {
                let lang = sekunde.saturating_sub(s.sekunde);
                !w.text.trim().is_empty()
                    && sekunde > s.sekunde
                    && ((lang >= 30 && satzende) || lang >= 60)
            }
        };
        if neu && w.text.trim().is_empty() {
            continue;
        }
        if neu {
            if let Some(s) = out.last_mut() {
                s.text = s.text.trim().to_string();
            }
            out.push(Stueck {
                sekunde,
                text: String::new(),
            });
        }
        let s = out.last_mut().expect("a piece was just pushed");
        s.text.push_str(&w.text);
        if !w.text.trim().is_empty() {
            satzende = w.text.trim_end().ends_with(['.', '?', '!']);
        }
    }
    if let Some(s) = out.last_mut() {
        s.text = s.text.trim().to_string();
    }
    out.retain(|s| !s.text.is_empty());
    out
}

/// What a marker says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Was {
    NichtVerstanden,
    Nachdenken,
    SpaeterPruefen,
    Merken,
    Notiz,
    Todo,
    Idee,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Marker {
    pub id: Id,
    pub vorlesung: Id,
    pub was: Was,
    pub sekunde: u32,
    pub text: String,
    pub erledigt: bool,
    /// Exact position on the sound track in milliseconds (FL10A), optional for older entries.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ton_ms: Option<u64>,
    /// Optional handwriting, file, or page reference linked to this timestamp (FL10A).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub referenz: Option<String>,
}

fn saubere_referenz(referenz: Option<&str>) -> Result<Option<String>> {
    let Some(t) = referenz.map(str::trim).filter(|t| !t.is_empty()) else {
        return Ok(None);
    };
    if t.contains(char::is_control) {
        return Err(abgelehnt(
            "Die Referenz darf keine Steuerzeichen enthalten.",
        ));
    }
    if t.chars().count() > MAX_REFERENZ {
        return Err(abgelehnt(format!(
            "Die Referenz ist länger als {MAX_REFERENZ} Zeichen."
        )));
    }
    Ok(Some(t.to_string()))
}

impl Marker {
    /// Millisecond position on the sound track, falling back to whole seconds for older entries.
    pub fn zeit_ms(&self) -> u64 {
        self.ton_ms.unwrap_or(u64::from(self.sekunde) * 1000)
    }

    fn event(&self) -> Event {
        let mut e = Event::new();
        e.insert("art".into(), ART_MARKER.into());
        e.insert("vorlesung".into(), self.vorlesung.to_string().into());
        e.insert("marker".into(), self.id.to_string().into());
        e.insert("was".into(), json!(self.was));
        e.insert("sekunde".into(), self.sekunde.into());
        e.insert("text".into(), self.text.as_str().into());
        e.insert("erledigt".into(), self.erledigt.into());
        if let Some(ms) = self.ton_ms {
            e.insert("ton_ms".into(), ms.into());
        }
        if let Some(r) = &self.referenz {
            e.insert("referenz".into(), r.as_str().into());
        }
        e
    }

    fn aus_event(e: &Event) -> Option<Self> {
        if e.get("art")?.as_str()? != ART_MARKER {
            return None;
        }
        let id = |k: &str| e.get(k)?.as_str()?.parse().ok();
        let sekunde = u32::try_from(e.get("sekunde")?.as_u64()?).ok()?;
        let ton_ms = match e.get("ton_ms") {
            None | Some(serde_json::Value::Null) => None,
            Some(v) => {
                let ms = v.as_u64()?;
                // Reject inconsistent or overflowing millisecond values.
                if u32::try_from(ms / 1000).ok()? != sekunde {
                    return None;
                }
                Some(ms)
            }
        };
        let referenz = match e.get("referenz") {
            None | Some(serde_json::Value::Null) => None,
            Some(v) => saubere_referenz(Some(v.as_str()?)).ok()?,
        };
        Some(Marker {
            id: id("marker")?,
            vorlesung: id("vorlesung")?,
            was: serde_json::from_value(e.get("was")?.clone()).ok()?,
            sekunde,
            text: e.get("text")?.as_str()?.to_string(),
            erledigt: e.get("erledigt")?.as_bool()?,
            ton_ms,
            referenz,
        })
    }
}

fn anhaengen(vault: &Vault, m: &Marker) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    log::append(&vault.path(LOG_DIR), &device, m.event())?;
    Ok(())
}

/// Sets a marker. It needs no lecture file yet: markers come while the recording still runs.
pub fn marker_setzen(
    vault: &Vault,
    vorlesung: Id,
    was: Was,
    sekunde: u32,
    text: &str,
) -> Result<Marker> {
    let m = Marker {
        id: Id::new(),
        vorlesung,
        was,
        sekunde,
        text: text.trim().to_string(),
        erledigt: false,
        ton_ms: None,
        referenz: None,
    };
    anhaengen(vault, &m)?;
    Ok(m)
}

/// Sets a marker linked to an exact millisecond position on the sound track and an optional
/// handwriting, file, or page reference (FL10A). Works during a live recording too.
pub fn zeitmarke_setzen(
    vault: &Vault,
    vorlesung: Id,
    was: Was,
    ton_ms: u64,
    text: &str,
    referenz: Option<&str>,
) -> Result<Marker> {
    let sekunde = u32::try_from(ton_ms / 1000)
        .map_err(|_| abgelehnt("Die Zeitmarke liegt außerhalb des gültigen Bereichs."))?;
    let m = Marker {
        id: Id::new(),
        vorlesung,
        was,
        sekunde,
        text: text.trim().to_string(),
        erledigt: false,
        ton_ms: Some(ton_ms),
        referenz: saubere_referenz(referenz)?,
    };
    anhaengen(vault, &m)?;
    Ok(m)
}

/// Sets a marker at a place of a lecture that is already there (VL8: a text made from a file has
/// no live recording to set markers in). Only a line is appended to the log; the lecture file is
/// not touched. The place must lie inside the lecture.
pub fn marker_an_stelle(
    vault: &Vault,
    vorlesung: Id,
    was: Was,
    sekunde: u32,
    text: &str,
) -> Result<Marker> {
    let (_, v) =
        finden(vault, vorlesung)?.ok_or_else(|| abgelehnt("Diese Vorlesung gibt es nicht."))?;
    if sekunde > v.dauer {
        return Err(abgelehnt("Diese Stelle liegt nach dem Ende der Vorlesung."));
    }
    marker_setzen(vault, vorlesung, was, sekunde, text)
}

/// Sets a time-linked marker inside a finished lecture (FL10A): `ton_ms` must lie within
/// `v.dauer`. Only a line is appended to the log; the lecture file is not touched.
pub fn zeitmarke_an_stelle(
    vault: &Vault,
    vorlesung: Id,
    was: Was,
    ton_ms: u64,
    text: &str,
    referenz: Option<&str>,
) -> Result<Marker> {
    let (_, v) =
        finden(vault, vorlesung)?.ok_or_else(|| abgelehnt("Diese Vorlesung gibt es nicht."))?;
    if ton_ms > u64::from(v.dauer) * 1000 {
        return Err(abgelehnt(
            "Diese Zeitmarke liegt nach dem Ende der Vorlesung.",
        ));
    }
    zeitmarke_setzen(vault, vorlesung, was, ton_ms, text, referenz)
}

/// Ticks a marker off (or back on) by appending its line again.
pub fn marker_erledigen(
    vault: &Vault,
    vorlesung: Id,
    marker_id: Id,
    erledigt: bool,
) -> Result<Marker> {
    let mut m = marker(vault, vorlesung)?
        .into_iter()
        .find(|m| m.id == marker_id)
        .ok_or_else(|| abgelehnt("Diesen Marker gibt es nicht."))?;
    m.erledigt = erledigt;
    anhaengen(vault, &m)?;
    Ok(m)
}

/// The markers of a lecture as they stand: the youngest line per marker, by second.
pub fn marker(vault: &Vault, vorlesung: Id) -> Result<Vec<Marker>> {
    Ok(marker_aus(
        &log::read_shared(&vault.path(LOG_DIR))?.events,
        vorlesung,
    ))
}

fn marker_aus(events: &[Event], vorlesung: Id) -> Vec<Marker> {
    let mut stand: HashMap<Id, Marker> = HashMap::new();
    for m in events.iter().filter_map(Marker::aus_event) {
        if m.vorlesung == vorlesung {
            stand.insert(m.id, m);
        }
    }
    let mut out: Vec<Marker> = stand.into_values().collect();
    out.sort_by_key(|m| (m.zeit_ms(), m.id));
    out
}

/// The pieces that are spoken within `halb` seconds around `mitte`.
pub fn fenster(v: &Vorlesung, mitte: u32, halb: u32) -> Vec<Stueck> {
    bereich(v, mitte.saturating_sub(halb), mitte.saturating_add(halb))
}

/// The pieces spoken between the seconds `von` and `bis` (both included). A piece lasts from its
/// start to the start of the next one (the last to the end), so a long piece that began earlier
/// still counts when the range lies inside it.
pub fn bereich(v: &Vorlesung, von: u32, bis: u32) -> Vec<Stueck> {
    v.stuecke
        .iter()
        .enumerate()
        .filter(|(i, s)| {
            let ende = v
                .stuecke
                .get(i + 1)
                .map_or(v.dauer.max(s.sekunde), |n| n.sekunde);
            s.sekunde <= bis && ende > von
        })
        .map(|(_, s)| s.clone())
        .collect()
}

/// Start and end second of section `index`: it runs to the next one's start, the last to the end.
pub fn abschnitt_grenzen(v: &Vorlesung, index: usize) -> Option<(u32, u32)> {
    let a = v.abschnitte.get(index)?;
    let ende = v.abschnitte.get(index + 1).map_or(v.dauer, |n| n.sekunde);
    Some((a.sekunde, ende))
}

/// Path of the sound of a lecture in the app's data folder.
pub fn ton_pfad(ordner: &Path, vorlesung: Id, endung: &str) -> PathBuf {
    ordner.join(format!("{vorlesung}.{endung}"))
}

/// Deletes sound files older than [`TON_TAGE`] from `ordner` and gives what it deleted. The age
/// comes from the lecture ID in the name, so a copy or a late write does not extend it; files
/// without an ID as name are not ours and stay.
pub fn ton_aufraeumen(ordner: &Path, jetzt: DateTime<Utc>) -> Result<Vec<PathBuf>> {
    let eintraege = match std::fs::read_dir(ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(ordner)(e)),
    };
    let grenze = jetzt.timestamp_millis() - TON_TAGE * 24 * 3600 * 1000;
    let mut weg = Vec::new();
    for pfad in eintraege.filter_map(|e| e.ok().map(|e| e.path())) {
        let id: Option<Id> = pfad
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.split('.').next())
            .and_then(|s| s.parse().ok());
        let alt = id.is_some_and(|id| i64::try_from(id.ms()).is_ok_and(|ms| ms <= grenze));
        if alt && std::fs::symlink_metadata(&pfad).is_ok_and(|m| m.is_file()) {
            match std::fs::remove_file(&pfad) {
                Ok(()) => weg.push(pfad),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(io(&pfad)(e)),
            }
        }
    }
    weg.sort();
    Ok(weg)
}

/// Checks every lecture of the vault for `lern pruefe`: gives the files read and what is wrong.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, crate::karten::Befunde)> {
    let mut gelesen = Vec::new();
    let mut befunde: crate::karten::Befunde = Vec::new();
    let mut ids: HashMap<Id, PathBuf> = HashMap::new();
    let faecher = vault.path("faecher");
    let mut fach_dirs: Vec<PathBuf> = match std::fs::read_dir(&faecher) {
        Ok(e) => e
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.is_dir())
            .collect(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(io(&faecher)(e)),
    };
    fach_dirs.sort();
    for fach_dir in fach_dirs {
        let fach_id = frontmatter::read(&fach_dir.join("fach.md"))
            .ok()
            .and_then(|d| text(&d, "id"));
        let mut nummern: HashMap<u32, PathBuf> = HashMap::new();
        for datei in dateien(&fach_dir)? {
            gelesen.push(datei.clone());
            let mut fehler = |t: String| befunde.push((datei.clone(), Befund::fehler(None, t)));
            let v = match frontmatter::read(&datei)
                .map_err(|e| e.to_string())
                .and_then(|d| Vorlesung::aus_dokument(&d))
            {
                Ok(v) => v,
                Err(e) => {
                    fehler(format!("Vorlesung nicht lesbar: {e}"));
                    continue;
                }
            };
            for f in pruefe_vorlesung(&v) {
                fehler(f);
            }
            if fach_id.as_deref() != Some(v.fach.as_str()) {
                fehler(format!(
                    "`fach` ist {}, der Ordner gehört zu einem anderen Fach.",
                    v.fach
                ));
            }
            if let Some(erste) = nummern.insert(v.nummer, datei.clone()) {
                fehler(format!(
                    "Nummer {} gibt es schon in {}.",
                    v.nummer,
                    erste.display()
                ));
            }
            if let Some(erste) = ids.insert(v.id, datei.clone()) {
                fehler(format!(
                    "Vorlesungs-ID {} gibt es schon in {}.",
                    v.id,
                    erste.display()
                ));
            }
        }
    }
    Ok((gelesen, befunde))
}

pub mod abschnitte;
pub mod ansicht;
pub mod aufarbeiten;

#[cfg(test)]
mod tests;
