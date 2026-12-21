//! Exercise sheets: a `pruefung` with `art: uebung`, plus deadlines that can change at any time
//! (`docs/format/uebungsblatt.md`).
//!
//! The file holds what the sheet says; what the learner did with it stands in `sitzungen/`, one
//! event per click, and is read back from there. Deadlines are free: a sheet may have one, a
//! window, one per part or none at all, and nothing here knows about weeks.
//!
//! Nothing needs an exam or a date. A sheet in a field works like one in a subject and never turns
//! the field into a subject, see `uebersicht::ist_gebiet`.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::json;
use serde_yaml::{Mapping, Value};

use crate::altpruefung::{Art, Pruefung, Teilaufgabe};
use crate::error::{Error, Result};
use crate::fachformat::{self, Zweck};
use crate::frontmatter::{self, text_liste, Document};
use crate::log::{self, Event};
use crate::objekte::{self, Typ};
use crate::slug::file_name;
use crate::uebungsstand::{self, TeilVerlauf, UebungStand};
use crate::{uebersicht, Id, Vault};

pub mod aus_pdf;
pub mod vorschau;

/// Log folder of the clicks: they belong to the time spent learning, like a session.
const LOG_DIR: &str = "sitzungen";
const ART_STAND: &str = "blatt_stand";
const ART_ANSATZ: &str = "blatt_ansatz";
/// Marks a state the tutor entered: the learner's own clicks and the tutor's word share a line.
const QUELLE_TUTOR: &str = "tutor";
/// A deadline this close shows on "Heute" and in the button of a subject.
pub const ABGABE_NAH_TAGE: i64 = 3;
/// A sheet is not graded by points; every part weighs the same unless someone says otherwise.
const PUNKTE_STANDARD: f64 = 1.0;

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// How far a part is. `Hilfe` counts at most like "schwer", `Allein` like "gut".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TeilStand.ts"))]
pub enum TeilStand {
    Offen,
    Allein,
    Hilfe,
}

impl TeilStand {
    fn as_str(self) -> &'static str {
        match self {
            TeilStand::Offen => "offen",
            TeilStand::Allein => "allein",
            TeilStand::Hilfe => "hilfe",
        }
    }

    fn lies(text: &str) -> Option<TeilStand> {
        [TeilStand::Offen, TeilStand::Allein, TeilStand::Hilfe]
            .into_iter()
            .find(|s| s.as_str() == text)
    }
}

/// A note that names a task (`aufgaben` in its frontmatter).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattNotiz.ts"))]
pub struct BlattNotiz {
    pub id: String,
    pub titel: String,
}

/// A part of a sheet with where it stands.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattTeil.ts"))]
pub struct BlattTeil {
    pub nr: String,
    pub titel: Option<String>,
    pub punkte: f64,
    /// As the file says it; a part without one follows the sheet.
    pub abgabe: Option<String>,
    pub abgabe_ab: Option<String>,
    pub stand: TeilStand,
    /// Explained, worked out, shown or open, from the logs (0.8.21, K3).
    pub uebung: UebungStand,
    /// To understand or to master, as it applies (0.8.21, G2b).
    pub zweck: Zweck,
    /// Day of the last answer, `YYYY-MM-DD`.
    pub am: Option<String>,
    /// Solved with help, and it has waited long enough: it comes again. Never for a part to
    /// understand: it is done once explained (0.8.21, K3).
    pub wieder: bool,
    /// Empty until the first answer: the topic would give the method away.
    pub themen: Vec<String>,
    pub quelle: Option<String>,
    pub link: Option<String>,
    pub hinweise: Vec<String>,
    /// Lessons with the text of this part.
    pub lektionen: Vec<String>,
    pub notizen: Vec<BlattNotiz>,
    /// The learner's own approach, the first rung of the ladder.
    pub ansatz: Option<String>,
}

/// The next deadline that matters: of the open parts, or of the sheet when it has none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattFrist.ts"))]
pub struct BlattFrist {
    /// ISO date or time, as written.
    pub bis: String,
    /// Start of a window, if there is one.
    pub ab: Option<String>,
    /// Calendar days until then; negative when it is over.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub tage: i64,
}

/// A sheet as the subject shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Blatt.ts"))]
pub struct Blatt {
    pub id: String,
    pub titel: String,
    pub fach: String,
    pub abgabe: Option<String>,
    pub abgabe_ab: Option<String>,
    pub link: Option<String>,
    /// The switch of the sheet as it applies: its own, else its subject's (0.8.21, G2b).
    pub zweck: Zweck,
    pub frist: Option<BlattFrist>,
    pub teile: Vec<BlattTeil>,
    pub offen: u32,
    pub allein: u32,
    pub hilfe: u32,
    /// Something on the sheet is done: an answer or a step on the whiteboard (0.8.21, A3). The
    /// subject then offers "Weitermachen" instead of a start.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub begonnen: bool,
    /// The part "Weitermachen" starts at (0.8.21, A3): the first one untouched, else the first
    /// that comes again. Missing when nothing is left.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub weiter: Option<String>,
}

/// A deadline in the next days, for "Heute".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbgabeNah.ts"))]
pub struct AbgabeNah {
    pub blatt: String,
    pub titel: String,
    pub fach: String,
    pub fach_titel: String,
    pub frist: BlattFrist,
    pub offen: u32,
}

/// A part to write. `None` keeps what is there, an empty text removes it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TeilEingabe.ts"))]
pub struct TeilEingabe {
    pub nr: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub titel: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub punkte: Option<f64>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abgabe: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abgabe_ab: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub themen: Option<Vec<String>>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub quelle: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub link: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hinweise: Option<Vec<String>>,
}

/// A sheet to create (`id` missing) or to change. `None` keeps what is there, an empty text
/// removes it, and `teilaufgaben` replaces the list: a part keeps what it had under its `nr`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattEingabe.ts"))]
pub struct BlattEingabe {
    #[cfg_attr(feature = "ts", ts(optional))]
    pub id: Option<String>,
    pub fach: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub titel: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abgabe: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abgabe_ab: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub link: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub teilaufgaben: Option<Vec<TeilEingabe>>,
}

/// The day of a deadline: `2026-11-04`, or that with a time, with or without an offset.
fn frist_tag(text: &str) -> Option<NaiveDate> {
    let text = text.trim();
    let tag = NaiveDate::parse_from_str(text.get(..10)?, "%Y-%m-%d").ok()?;
    let gueltig = text.len() == 10
        || DateTime::parse_from_rfc3339(text).is_ok()
        || ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"]
            .iter()
            .any(|f| chrono::NaiveDateTime::parse_from_str(text, f).is_ok());
    gueltig.then_some(tag)
}

/// A deadline from the frontmatter. One that cannot be read counts as none: a typo must not hide
/// the sheet, and only what the app writes itself is checked strictly.
fn frist_feld(wert: Option<&Value>) -> Option<String> {
    let text = wert?.as_str()?.trim();
    frist_tag(text).map(|_| text.to_string())
}

fn text_feld(wert: Option<&Value>) -> Option<String> {
    let text = wert?.as_str()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

fn eine_zeile(text: &str, name: &str) -> Result<String> {
    if text.contains(['\n', '\r']) {
        return Err(abgelehnt(format!("{name} muss eine Zeile sein.")));
    }
    Ok(text.trim().to_string())
}

/// Checks a deadline before it is written. A window must not end before it starts.
fn pruefe_fristen(abgabe: Option<&str>, ab: Option<&str>) -> Result<()> {
    let tag = |t: Option<&str>| -> Result<Option<NaiveDate>> {
        match t.map(str::trim).filter(|t| !t.is_empty()) {
            None => Ok(None),
            Some(t) => frist_tag(t)
                .map(Some)
                .ok_or_else(|| abgelehnt(format!("„{t}“ ist kein Datum und keine Uhrzeit."))),
        }
    };
    if let (Some(a), Some(b)) = (tag(ab)?, tag(abgabe)?) {
        if a > b {
            return Err(abgelehnt("Das Zeitfenster endet vor seinem Beginn."));
        }
    }
    Ok(())
}

/// Sets a text field; `None` leaves it, empty removes it.
fn setze_text(m: &mut Mapping, key: &str, wert: Option<&str>) -> Result<()> {
    match wert.map(|t| eine_zeile(t, key)).transpose()? {
        None => {}
        Some(t) if t.is_empty() => {
            m.remove(key);
        }
        Some(t) => {
            m.insert(key.into(), t.into());
        }
    }
    Ok(())
}

fn setze_liste(m: &mut Mapping, key: &str, wert: Option<&[String]>) -> Result<()> {
    let Some(liste) = wert else {
        return Ok(());
    };
    let liste = liste
        .iter()
        .map(|t| eine_zeile(t, key))
        .collect::<Result<Vec<String>>>()?;
    if liste.iter().all(String::is_empty) {
        m.remove(key);
    } else {
        let werte = liste.into_iter().filter(|t| !t.is_empty());
        m.insert(
            key.into(),
            Value::Sequence(werte.map(Value::from).collect()),
        );
    }
    Ok(())
}

/// The part as it goes into the file, on top of what the file already says about this `nr`.
fn teil_map(e: &TeilEingabe, alt: Option<&Mapping>) -> Result<Mapping> {
    let nr = eine_zeile(&e.nr, "Die Nummer")?;
    if nr.is_empty() {
        return Err(abgelehnt("Eine Teilaufgabe hat keine Nummer."));
    }
    let mut m = alt.cloned().unwrap_or_default();
    // Always text: YAML would read `1.10` as a number and lose the zero.
    m.insert("nr".into(), nr.into());
    if let Some(p) = e.punkte {
        if !p.is_finite() || p < 0.0 {
            return Err(abgelehnt("Punkte sind eine Zahl ab 0."));
        }
        m.insert("punkte".into(), p.into());
    } else if !m.contains_key("punkte") {
        m.insert("punkte".into(), PUNKTE_STANDARD.into());
    }
    setze_text(&mut m, "titel", e.titel.as_deref())?;
    setze_text(&mut m, "abgabe", e.abgabe.as_deref())?;
    setze_text(&mut m, "abgabe_ab", e.abgabe_ab.as_deref())?;
    setze_text(&mut m, "quelle", e.quelle.as_deref())?;
    if let Some(link) = e.link.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let lower = link.to_ascii_lowercase();
        if (!lower.starts_with("https://") && !lower.starts_with("http://"))
            || link.chars().any(|c| c.is_control() || c.is_whitespace())
        {
            return Err(abgelehnt(
                "Ein Link muss mit http:// oder https:// beginnen und darf keine Leer- oder Steuerzeichen enthalten.",
            ));
        }
    }
    setze_text(&mut m, "link", e.link.as_deref())?;
    setze_liste(&mut m, "themen", e.themen.as_deref())?;
    setze_liste(&mut m, "hinweise", e.hinweise.as_deref())?;
    pruefe_fristen(
        m.get("abgabe").and_then(Value::as_str),
        m.get("abgabe_ab").and_then(Value::as_str),
    )?;
    Ok(m)
}

fn teile_setzen(doc: &mut Document, teile: &[TeilEingabe]) -> Result<()> {
    let alte: BTreeMap<String, Mapping> = doc
        .meta
        .get("teilaufgaben")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(Value::as_mapping)
        .filter_map(|m| {
            let nr = match m.get("nr")? {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                _ => return None,
            };
            Some((nr, m.clone()))
        })
        .collect();
    let mut gesehen = BTreeSet::new();
    let mut liste = Vec::new();
    for e in teile {
        let nr = e.nr.trim();
        if !gesehen.insert(nr.to_string()) {
            return Err(abgelehnt(format!("Die Nummer {nr} kommt zweimal vor.")));
        }
        liste.push(Value::Mapping(teil_map(e, alte.get(nr))?));
    }
    doc.set("teilaufgaben", Value::Sequence(liste));
    Ok(())
}

/// Creates a sheet or changes one, and returns its ID. The tutor writes through this as well, so
/// a sheet has one set of rules however it comes in. What this does not name stays, also fields
/// it does not know and everything below the frontmatter.
pub fn blatt_schreiben(vault: &Vault, e: &BlattEingabe) -> Result<String> {
    let _sperre = crate::bruecke::sperre_an(
        &vault
            .root()
            .join(crate::vault::LOCAL_DIR)
            .join("blaetter.lock"),
        crate::bruecke::SPERRE_WARTEN,
    )?;
    let id = e.id.as_deref().map(str::trim).filter(|i| !i.is_empty());
    let (mut doc, pfad, neu) = match id {
        Some(id) => {
            let id: Id = id
                .parse()
                .map_err(|_| abgelehnt("Dieses Blatt gibt es nicht."))?;
            let g = uebersicht::finde_pruefung(vault, id)?
                .filter(|g| g.pruefung.art == Art::Uebung)
                .ok_or_else(|| abgelehnt("Dieses Blatt gibt es nicht."))?;
            if g.pruefung.unberuehrt {
                return Err(abgelehnt(
                    "Dieses Blatt ist zurückgehalten und bleibt bis zur Probeprüfung zu.",
                ));
            }
            if g.fach != e.fach.trim() {
                return Err(abgelehnt("Dieses Blatt liegt in einem anderen Fach."));
            }
            (frontmatter::read(&g.datei)?, g.datei, false)
        }
        None => {
            let titel = e.titel.as_deref().map(str::trim).unwrap_or_default();
            if titel.is_empty() {
                return Err(abgelehnt("Ein Blatt braucht einen Titel."));
            }
            let titel = eine_zeile(titel, "Der Titel")?;
            let dir = uebersicht::fach_verzeichnis(vault, e.fach.trim())?
                .ok_or_else(|| abgelehnt("Dieses Fach gibt es nicht."))?;
            // Nothing is on disk until the sheet is complete, so a refused one leaves no file.
            let id = Id::new();
            let pfad = dir.join("pruefungen").join(file_name(&id, &titel));
            (
                Document::new(id, Typ::Pruefung.as_str(), &titel),
                pfad,
                true,
            )
        }
    };
    if doc.meta.get("herkunft").is_some() {
        return Err(abgelehnt(
            "Dieses Blatt stammt aus einem Import und bleibt, wie es ist.",
        ));
    }
    if neu {
        doc.set("fach", e.fach.trim());
        doc.set("art", "uebung");
    }
    if !neu {
        if let Some(t) = e.titel.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
            doc.set("titel", eine_zeile(t, "Der Titel")?);
        }
    }
    let mut kopf = Mapping::new();
    for key in ["abgabe", "abgabe_ab", "link"] {
        if let Some(v) = doc.meta.get(key) {
            kopf.insert(key.into(), v.clone());
        }
    }
    setze_text(&mut kopf, "abgabe", e.abgabe.as_deref())?;
    setze_text(&mut kopf, "abgabe_ab", e.abgabe_ab.as_deref())?;
    setze_text(&mut kopf, "link", e.link.as_deref())?;
    pruefe_fristen(
        kopf.get("abgabe").and_then(Value::as_str),
        kopf.get("abgabe_ab").and_then(Value::as_str),
    )?;
    for key in ["abgabe", "abgabe_ab", "link"] {
        match kopf.get(key) {
            Some(v) => doc.set(key, v.clone()),
            None => {
                doc.meta.remove(key);
            }
        }
    }
    if let Some(teile) = &e.teilaufgaben {
        teile_setzen(&mut doc, teile)?;
    }
    Pruefung::from_document(&doc)?;
    frontmatter::write(&pfad, &doc)?;
    doc.id()
        .map(|i| i.to_string())
        .ok_or_else(|| abgelehnt("Das Blatt hat keine ID."))
}

/// Part numbers from what someone types: `5` means 1 to 5, anything else is a list.
pub fn nummern(text: &str) -> Vec<String> {
    let text = text.trim();
    if let Ok(n) = text.parse::<u32>() {
        if (1..=60).contains(&n) {
            return (1..=n).map(|i| i.to_string()).collect();
        }
    }
    text.split([',', ';', ' '])
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .collect()
}

/// One answer to a part as it counts: the last one of its day, so a slip of the hand can be
/// taken back the same day and leaves nothing behind. Help from the tutor is no slip: the
/// tutor's own later lines of the day do not take it back, only the learner's own click after it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Antwort {
    pub blatt: Id,
    pub nr: String,
    pub tag: NaiveDate,
    pub stand: TeilStand,
}

/// All answers in the logs, oldest first per part.
pub(crate) fn antworten(sitzungen: &[Event]) -> Vec<Antwort> {
    let mut tage: BTreeMap<(Id, String, NaiveDate), (DateTime<FixedOffset>, TeilStand)> =
        BTreeMap::new();
    // Per day the last help of the tutor and the last own click of the learner: the tutor's later
    // lines do not take its help back, the learner's click does.
    let mut tutor_hilfe: BTreeMap<(Id, String, NaiveDate), DateTime<FixedOffset>> = BTreeMap::new();
    let mut eigen: BTreeMap<(Id, String, NaiveDate), DateTime<FixedOffset>> = BTreeMap::new();
    for e in sitzungen {
        if e.get("art").and_then(serde_json::Value::as_str) != Some(ART_STAND) {
            continue;
        }
        let text = |k: &str| e.get(k).and_then(serde_json::Value::as_str);
        let (Some(blatt), Some(nr), Some(stand), Some(t)) = (
            text("blatt").and_then(|b| b.parse::<Id>().ok()),
            text("nr"),
            text("stand").and_then(TeilStand::lies),
            text("t").and_then(|t| DateTime::parse_from_rfc3339(t).ok()),
        ) else {
            continue;
        };
        let tag = (blatt, nr.to_string(), t.date_naive());
        let zuletzt = match (text("quelle") == Some(QUELLE_TUTOR), stand) {
            (false, _) => Some(&mut eigen),
            (true, TeilStand::Hilfe) => Some(&mut tutor_hilfe),
            (true, _) => None,
        };
        if let Some(m) = zuletzt {
            let z = m.entry(tag.clone()).or_insert(t);
            *z = (*z).max(t);
        }
        let platz = tage.entry(tag).or_insert((t, stand));
        if t >= platz.0 {
            *platz = (t, stand);
        }
    }
    tage.into_iter()
        .map(|(tag, (_, stand))| Antwort {
            stand: if tutor_hilfe.get(&tag) > eigen.get(&tag) {
                TeilStand::Hilfe
            } else {
                stand
            },
            blatt: tag.0,
            nr: tag.1,
            tag: tag.2,
        })
        .collect()
}

/// The approach of each part, last one wins.
fn ansaetze(sitzungen: &[Event]) -> BTreeMap<(String, String), (String, String)> {
    let mut out: BTreeMap<(String, String), (String, String)> = BTreeMap::new();
    for e in sitzungen {
        if e.get("art").and_then(serde_json::Value::as_str) != Some(ART_ANSATZ) {
            continue;
        }
        let text = |k: &str| e.get(k).and_then(serde_json::Value::as_str);
        if let (Some(b), Some(nr), Some(ansatz), Some(t)) =
            (text("blatt"), text("nr"), text("text"), text("t"))
        {
            let platz = out.entry((b.to_string(), nr.to_string())).or_default();
            if t >= platz.0.as_str() {
                *platz = (t.to_string(), ansatz.to_string());
            }
        }
    }
    out
}

/// Notes by what they name in `aufgaben`. Another part of the app writes that field, so it is read
/// tolerantly: a list of IDs or one ID, and anything else is no link.
fn notizen(vault: &Vault) -> Result<BTreeMap<String, Vec<BlattNotiz>>> {
    let mut out: BTreeMap<String, Vec<BlattNotiz>> = BTreeMap::new();
    for o in objekte::list(vault, Typ::Notiz)?.0 {
        let Some(id) = o.id() else {
            continue;
        };
        for ziel in text_liste(o.doc.meta.get("aufgaben")) {
            out.entry(ziel).or_default().push(BlattNotiz {
                id: id.to_string(),
                titel: o.titel().to_string(),
            });
        }
    }
    Ok(out)
}

fn notizen_von(
    alle: &BTreeMap<String, Vec<BlattNotiz>>,
    blatt: &str,
    t: &Teilaufgabe,
) -> Vec<BlattNotiz> {
    let teil = format!("{blatt}#{}", t.nr);
    let mut out: Vec<BlattNotiz> = Vec::new();
    let ziele = [blatt, teil.as_str()]
        .into_iter()
        .chain(t.lektionen.iter().map(String::as_str));
    for n in ziele.filter_map(|z| alle.get(z)).flatten() {
        if !out.iter().any(|x| x.id == n.id) {
            out.push(n.clone());
        }
    }
    out
}

/// What the frontmatter of a part says beyond [`Teilaufgabe`].
#[derive(Clone, Default)]
struct TeilZusatz {
    abgabe: Option<String>,
    abgabe_ab: Option<String>,
    hinweise: Vec<String>,
}

/// What the frontmatter of a sheet says beyond [`Pruefung`], which stays as it is for all exams.
struct Zusatz {
    abgabe: Option<String>,
    abgabe_ab: Option<String>,
    link: Option<String>,
    teile: BTreeMap<String, TeilZusatz>,
}

fn zusatz(doc: &Document) -> Zusatz {
    let mut teile = BTreeMap::new();
    let liste = doc.meta.get("teilaufgaben").and_then(Value::as_sequence);
    for m in liste.into_iter().flatten().filter_map(Value::as_mapping) {
        let nr = match m.get("nr") {
            Some(Value::String(s)) => s.trim().to_string(),
            Some(Value::Number(n)) => n.to_string(),
            _ => continue,
        };
        teile.insert(
            nr,
            TeilZusatz {
                abgabe: frist_feld(m.get("abgabe")),
                abgabe_ab: frist_feld(m.get("abgabe_ab")),
                hinweise: text_liste(m.get("hinweise")),
            },
        );
    }
    Zusatz {
        abgabe: frist_feld(doc.meta.get("abgabe")),
        abgabe_ab: frist_feld(doc.meta.get("abgabe_ab")),
        link: text_feld(doc.meta.get("link")),
        teile,
    }
}

/// The `hinweise` of part `nr` of a sheet, empty for any other file.
pub(crate) fn hinweise(doc: &Document, nr: &str) -> Vec<String> {
    zusatz(doc)
        .teile
        .remove(nr)
        .map(|z| z.hinweise)
        .unwrap_or_default()
}

/// The deadline that counts: the nearest one still to come among the open parts, else the one
/// that passed last. A sheet without parts follows its own.
fn frist(z: &Zusatz, teile: &[BlattTeil], heute: NaiveDate) -> Option<BlattFrist> {
    let mut alle: Vec<(i64, BlattFrist)> = Vec::new();
    let mut nimm = |bis: &Option<String>, ab: &Option<String>| {
        let Some(tag) = bis.as_deref().and_then(frist_tag) else {
            return;
        };
        let tage = (tag - heute).num_days();
        let f = BlattFrist {
            bis: bis.clone().unwrap_or_default(),
            ab: ab.clone(),
            tage,
        };
        alle.push((tage, f));
    };
    if teile.is_empty() {
        nimm(&z.abgabe, &z.abgabe_ab);
    }
    for t in teile.iter().filter(|t| t.stand != TeilStand::Allein) {
        if t.abgabe.is_some() {
            nimm(&t.abgabe, &t.abgabe_ab);
        } else {
            nimm(&z.abgabe, &z.abgabe_ab);
        }
    }
    let kommend = alle.iter().filter(|(t, _)| *t >= 0).min_by_key(|(t, _)| *t);
    let vorbei = alle.iter().max_by_key(|(t, _)| *t);
    kommend.or(vorbei).map(|(_, f)| f.clone())
}

#[allow(clippy::too_many_arguments)]
fn blatt_aus(
    p: &Pruefung,
    doc: &Document,
    fach: &str,
    fach_doc: Option<&Document>,
    uebung: &BTreeMap<(Id, String), TeilVerlauf>,
    letzte: &BTreeMap<(Id, String), Antwort>,
    nach_hilfe: &NachHilfe,
    ansatz: &BTreeMap<(String, String), (String, String)>,
    notizen: &BTreeMap<String, Vec<BlattNotiz>>,
    heute: NaiveDate,
) -> Blatt {
    let z = zusatz(doc);
    let id = p.id.to_string();
    let zwecke = fachformat::zweck_teilaufgaben_im_fach(fach_doc, doc);
    let teile: Vec<BlattTeil> = p
        .teilaufgaben
        .iter()
        .map(|t| {
            let a = letzte.get(&(p.id, t.nr.clone()));
            let stand = a.map_or(TeilStand::Offen, |a| a.stand);
            let zusatz = z.teile.get(&t.nr).cloned().unwrap_or_default();
            let zweck = zwecke.get(&t.nr).copied().unwrap_or(Zweck::Koennen);
            BlattTeil {
                nr: t.nr.clone(),
                titel: t.titel.clone(),
                punkte: t.punkte,
                abgabe: zusatz.abgabe,
                abgabe_ab: zusatz.abgabe_ab,
                stand,
                uebung: uebung
                    .get(&(p.id, t.nr.clone()))
                    .map(|v| v.stand)
                    .unwrap_or_default(),
                zweck,
                am: a.map(|a| a.tag.format("%Y-%m-%d").to_string()),
                wieder: zweck == Zweck::Koennen
                    && nach_hilfe
                        .get(&(p.id, t.nr.clone()))
                        .is_some_and(|(_, ab)| *ab <= heute),
                // Offen after an answer still shows it: the method is out by then.
                themen: if a.is_some() {
                    t.themen.clone()
                } else {
                    Vec::new()
                },
                quelle: t.quelle.clone(),
                link: t.link.clone(),
                hinweise: zusatz.hinweise,
                lektionen: t.lektionen.clone(),
                notizen: notizen_von(notizen, &id, t),
                ansatz: ansatz
                    .get(&(id.clone(), t.nr.clone()))
                    .map(|(_, a)| a.clone())
                    .filter(|a| !a.is_empty()),
            }
        })
        .collect();
    let zahl = |s: TeilStand| teile.iter().filter(|t| t.stand == s).count() as u32;
    let unberuehrt = |t: &&BlattTeil| t.stand == TeilStand::Offen && t.uebung == UebungStand::Offen;
    let weiter = teile
        .iter()
        .find(unberuehrt)
        .or_else(|| teile.iter().find(|t| t.wieder))
        .map(|t| t.nr.clone());
    Blatt {
        begonnen: !teile.iter().all(|t| unberuehrt(&t)),
        weiter,
        frist: frist(&z, &teile, heute),
        offen: zahl(TeilStand::Offen),
        allein: zahl(TeilStand::Allein),
        hilfe: zahl(TeilStand::Hilfe),
        id,
        titel: p.titel.clone(),
        fach: fach.to_string(),
        abgabe: z.abgabe,
        abgabe_ab: z.abgabe_ab,
        link: z.link,
        zweck: fachformat::zweck_blatt(fach_doc, doc),
        teile,
    }
}

/// Per part solved with help that is not yet known again: the day of the last help and the day
/// from which alone counts (`ab`). The one rule for `wieder`, the steering and
/// [`nochmal_rechnen`].
pub(crate) type NachHilfe = BTreeMap<(Id, String), (NaiveDate, NaiveDate)>;

pub(crate) fn nach_hilfe(antworten: &[Antwort]) -> NachHilfe {
    let mut hilfe: BTreeMap<(Id, String), NaiveDate> = BTreeMap::new();
    let mut allein: BTreeMap<(Id, String), NaiveDate> = BTreeMap::new();
    // Oldest day first per part, so each map keeps the last day.
    for a in antworten {
        let tage = match a.stand {
            TeilStand::Hilfe => &mut hilfe,
            TeilStand::Allein => &mut allein,
            TeilStand::Offen => continue,
        };
        tage.insert((a.blatt, a.nr.clone()), a.tag);
    }
    hilfe
        .into_iter()
        .filter_map(|(teil, h)| {
            let ab = h + chrono::Duration::days(KANN_NACH_HILFE_TAGE);
            let gekonnt = allein.get(&teil).is_some_and(|a| *a >= ab);
            (!gekonnt).then_some((teil, (h, ab)))
        })
        .collect()
}

/// What still needs work: nothing but solved alone is done.
fn hat_offenes(b: &Blatt) -> bool {
    b.teile.is_empty() || b.teile.iter().any(|t| t.stand != TeilStand::Allein)
}

/// The sheets of one subject: those with something to do by their next deadline first, finished
/// ones last.
pub fn blaetter(vault: &Vault, fach: &str, heute: NaiveDate) -> Result<Vec<Blatt>> {
    let dir = uebersicht::fach_verzeichnis(vault, fach)?
        .ok_or_else(|| abgelehnt("Dieses Fach gibt es nicht."))?;
    let sitzungen_log = log::read_shared(&vault.path(LOG_DIR))?;
    let sitzungen = &sitzungen_log.events;
    let antworten = antworten(sitzungen);
    let nach_hilfe = nach_hilfe(&antworten);
    let letzte: BTreeMap<(Id, String), Antwort> = antworten
        .into_iter()
        .map(|a| ((a.blatt, a.nr.clone()), a))
        .collect();
    let ansatz = ansaetze(sitzungen);
    let notizen = notizen(vault)?;
    let fach_doc = frontmatter::read(&dir.join("fach.md")).ok();
    let pruefungen = crate::altpruefung::lade_fach_mit_pfaden(&dir)?.0;
    let uebung = uebungsstand::verlauf(
        sitzungen,
        &pruefungen.iter().map(|(p, _)| p).collect::<Vec<_>>(),
    );
    let mut out = Vec::new();
    for (p, datei) in &pruefungen {
        // A sheet kept back stays hidden like an exam kept back.
        if p.art != Art::Uebung || p.unberuehrt {
            continue;
        }
        let doc = frontmatter::read(datei)?;
        out.push(blatt_aus(
            p,
            &doc,
            fach,
            fach_doc.as_ref(),
            &uebung,
            &letzte,
            &nach_hilfe,
            &ansatz,
            &notizen,
            heute,
        ));
    }
    let reihe = |b: &Blatt| {
        let tage = b.frist.as_ref().map(|f| f.tage);
        // Coming deadlines by date, then no deadline, then deadlines that passed, then done.
        match (hat_offenes(b), tage) {
            (false, _) => (3, 0),
            (true, Some(t)) if t >= 0 => (0, t),
            (true, None) => (1, 0),
            (true, Some(t)) => (2, -t),
        }
    };
    out.sort_by(|a, b| {
        reihe(a)
            .cmp(&reihe(b))
            .then_with(|| titel_schluessel(&a.titel).cmp(&titel_schluessel(&b.titel)))
    });
    Ok(out)
}

/// "Blatt 2" before "Blatt 10": the text before the first number, then the number.
fn titel_schluessel(titel: &str) -> (String, u64, String) {
    let klein = titel.to_lowercase();
    let start = klein
        .find(|c: char| c.is_ascii_digit())
        .unwrap_or(klein.len());
    let (vorn, rest) = klein.split_at(start);
    let ziffern = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    let (zahl, hinten) = rest.split_at(ziffern);
    (
        vorn.to_string(),
        zahl.parse().unwrap_or(0),
        hinten.to_string(),
    )
}

/// Sheets with something open and a deadline in the next [`ABGABE_NAH_TAGE`] days, nearest first.
/// Fields count too: a date is a date, and this only shows it.
pub fn abgaben_nah(vault: &Vault, heute: NaiveDate) -> Result<Vec<AbgabeNah>> {
    let mut out: Vec<AbgabeNah> = alle_blaetter(vault, heute)?
        .into_iter()
        .filter_map(|(fach_titel, b)| {
            Some(AbgabeNah {
                fach_titel,
                ..nah(&b)?
            })
        })
        .collect();
    out.sort_by_key(|a| a.frist.tage);
    Ok(out)
}

/// The sheet "Heute" shows, with the title of its subject: the nearest deadline that has not
/// passed and still has something open. On a tie the order of the subjects decides.
pub fn naechstes(vault: &Vault, heute: NaiveDate) -> Result<Option<(String, Blatt)>> {
    Ok(alle_blaetter(vault, heute)?
        .into_iter()
        .filter(|(_, b)| hat_offenes(b) && b.frist.as_ref().is_some_and(|f| f.tage >= 0))
        .min_by_key(|(_, b)| b.frist.as_ref().map(|f| f.tage)))
}

/// The sheets of every subject and field with the title of their subject; those kept back stay
/// out, as in [`blaetter`].
pub fn alle_blaetter(vault: &Vault, heute: NaiveDate) -> Result<Vec<(String, Blatt)>> {
    let mut out = Vec::new();
    for f in uebersicht::faecher(vault, heute)?.faecher {
        for b in blaetter(vault, &f.id, heute)? {
            out.push((f.titel.clone(), b));
        }
    }
    Ok(out)
}

/// Known for the exam is alone, at least this many days after the last help: the next day the
/// way is still remembered rather than found.
pub const KANN_NACH_HILFE_TAGE: i64 = 2;

/// A part to work out again: solved with help, and not yet alone [`KANN_NACH_HILFE_TAGE`] days
/// after the last help.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NochmalRechnen {
    pub blatt: String,
    pub titel: String,
    pub fach_titel: String,
    pub nr: String,
    /// Day of the last help, `YYYY-MM-DD`.
    pub hilfe_am: String,
    /// From this day on, alone counts as known.
    pub ab: String,
    /// `ab` has come: it is due now.
    pub dran: bool,
}

/// The parts to work out again, the earliest `ab` first. Seen or followed never counts as known,
/// only an answer `allein` on or after `ab`.
pub fn nochmal_rechnen(vault: &Vault, heute: NaiveDate) -> Result<Vec<NochmalRechnen>> {
    let offen = nach_hilfe(&antworten(&log::read_shared(&vault.path(LOG_DIR))?.events));
    let mut out = Vec::new();
    for (fach_titel, b) in alle_blaetter(vault, heute)? {
        let Ok(id) = b.id.parse::<Id>() else {
            continue;
        };
        for t in &b.teile {
            let Some(&(h, ab)) = offen
                .get(&(id, t.nr.clone()))
                .filter(|_| t.zweck == Zweck::Koennen)
            else {
                continue;
            };
            out.push(NochmalRechnen {
                blatt: b.id.clone(),
                titel: b.titel.clone(),
                fach_titel: fach_titel.clone(),
                nr: t.nr.clone(),
                hilfe_am: h.format("%Y-%m-%d").to_string(),
                ab: ab.format("%Y-%m-%d").to_string(),
                dran: ab <= heute,
            });
        }
    }
    // ISO days sort as text; on the same day the order of the subjects stays.
    out.sort_by(|a, b| a.ab.cmp(&b.ab));
    Ok(out)
}

/// The sheet as a deadline in the next days, if it is one.
pub(crate) fn nah(b: &Blatt) -> Option<AbgabeNah> {
    let frist = b.frist.clone()?;
    ((0..=ABGABE_NAH_TAGE).contains(&frist.tage) && hat_offenes(b)).then(|| AbgabeNah {
        blatt: b.id.clone(),
        titel: b.titel.clone(),
        fach: b.fach.clone(),
        fach_titel: String::new(),
        frist,
        offen: b.offen + b.hilfe,
    })
}

fn pruefe_teil(vault: &Vault, blatt: &str, nr: &str) -> Result<Id> {
    let id: Id = blatt
        .trim()
        .parse()
        .map_err(|_| abgelehnt("Dieses Blatt gibt es nicht."))?;
    let g = uebersicht::finde_pruefung(vault, id)?
        .filter(|g| g.pruefung.art == Art::Uebung)
        .ok_or_else(|| abgelehnt("Dieses Blatt gibt es nicht."))?;
    if g.pruefung.unberuehrt {
        return Err(abgelehnt(
            "Dieses Blatt ist zurückgehalten und bleibt bis zur Probeprüfung zu.",
        ));
    }
    if !g.pruefung.teilaufgaben.iter().any(|t| t.nr == nr) {
        return Err(abgelehnt("Diese Teilaufgabe gibt es nicht."));
    }
    Ok(id)
}

fn melde(vault: &Vault, mut event: serde_json::Value, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let Some(event) = event.as_object_mut() else {
        unreachable!("event literals are objects");
    };
    event.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(LOG_DIR), &device, event.clone())?;
    Ok(())
}

/// Records how a part went. `Offen` takes back an answer of the same day, help of the tutor
/// too: the learner has the last word.
pub fn stand_setzen(
    vault: &Vault,
    blatt: &str,
    nr: &str,
    stand: TeilStand,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    stand_melden(vault, blatt, nr, stand, jetzt, None)
}

/// The same from the tutor outside the app, marked `quelle: tutor`: its help stays the help of
/// that day against its own later lines; the learner's click after it corrects it (see `Antwort`).
pub fn stand_vom_tutor(
    vault: &Vault,
    blatt: &str,
    nr: &str,
    stand: TeilStand,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    stand_melden(vault, blatt, nr, stand, jetzt, Some(QUELLE_TUTOR))
}

fn stand_melden(
    vault: &Vault,
    blatt: &str,
    nr: &str,
    stand: TeilStand,
    jetzt: DateTime<FixedOffset>,
    quelle: Option<&str>,
) -> Result<()> {
    let id = pruefe_teil(vault, blatt, nr)?;
    let mut event =
        json!({"art": ART_STAND, "blatt": id.to_string(), "nr": nr, "stand": stand.as_str()});
    if let Some(q) = quelle {
        event["quelle"] = q.into();
    }
    melde(vault, event, jetzt)
}

/// Keeps the learner's own approach to a part.
pub fn ansatz_setzen(
    vault: &Vault,
    blatt: &str,
    nr: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let id = pruefe_teil(vault, blatt, nr)?;
    melde(
        vault,
        json!({"art": ART_ANSATZ, "blatt": id.to_string(), "nr": nr, "text": text.trim()}),
        jetzt,
    )
}

#[cfg(test)]
mod tests;
