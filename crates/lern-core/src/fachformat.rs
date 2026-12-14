//! Format of a subject from 0.8.20, G2 (`docs/format/fach.md`): the kind of a task (`zweck`),
//! the decision per file ("womit wir lernen"), calculator and form of the exam, the state of a
//! past exam, changed exam details and cards to improve. Read and written here; F1 to F3 build
//! the subject page on it.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use serde_yaml::Value;

use crate::altpruefung::{self, Pruefung, PruefungKurz};
use crate::angaben::Massstab;
use crate::error::{Error, Result};
use crate::frontmatter::{self, Document};
use crate::lektion::Befund;
use crate::log::{self, Event};
use crate::objekte::{self, Typ};
use crate::probepruefung::{self, Phase};
use crate::{bearbeiten, heute, plan, uebersicht, Id, Vault};

/// Longest text of a decision or a card's flaw, as for to-dos.
pub use crate::todo::MAX_TEXT_ZEICHEN;

// ---------------------------------------------------------------------------
// Kind of a task
// ---------------------------------------------------------------------------

/// Why a task is there: worked through once to understand, or to be done alone in the exam.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Zweck.ts"))]
pub enum Zweck {
    Verstehen,
    Koennen,
}

impl Zweck {
    pub fn name(self) -> &'static str {
        match self {
            Zweck::Verstehen => "verstehen",
            Zweck::Koennen => "koennen",
        }
    }

    fn aus(wert: &Value) -> Option<Zweck> {
        match wert.as_str()?.trim() {
            "verstehen" => Some(Zweck::Verstehen),
            "koennen" => Some(Zweck::Koennen),
            _ => None,
        }
    }
}

const ZWECK_FALSCH: &str = "`zweck` ist `verstehen` oder `koennen`";

/// Kind of a lesson: its `zweck`, else `koennen` for a task (`rolle`) and `verstehen` for the
/// learning path of a topic. A broken value counts as missing.
pub fn zweck_lektion(doc: &Document) -> Zweck {
    doc.meta.get("zweck").and_then(Zweck::aus).unwrap_or(
        if doc.meta.get("rolle").is_some_and(|r| !r.is_null()) {
            Zweck::Koennen
        } else {
            Zweck::Verstehen
        },
    )
}

/// `nr` of a part as the reader takes it: a text, or a whole number written without quotes.
fn nr(teil: &Value) -> Option<String> {
    match teil.get("nr")? {
        Value::String(s) => Some(s.trim().to_string()),
        Value::Number(n) if n.is_u64() => Some(n.to_string()),
        _ => None,
    }
}

/// Kind of every part of a sheet or exam by `nr`; without a valid `zweck`, `koennen`.
pub fn zweck_teilaufgaben(doc: &Document) -> BTreeMap<String, Zweck> {
    teile(doc)
        .filter_map(|t| {
            let z = t
                .get("zweck")
                .and_then(Zweck::aus)
                .unwrap_or(Zweck::Koennen);
            Some((nr(t)?, z))
        })
        .collect()
}

fn teile(doc: &Document) -> impl Iterator<Item = &Value> {
    doc.meta
        .get("teilaufgaben")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
}

/// Kind of the tasks of an exercise sheet as a whole (0.8.21, G2b): the sheet's own `zweck`,
/// else the switch of its subject (`uebung_zweck`), else `koennen`. A past exam is always
/// `koennen` unless its parts say otherwise: the switch is about exercise sheets only.
pub fn zweck_blatt(fach: Option<&Document>, blatt: &Document) -> Zweck {
    if blatt.get_str("art").map(str::trim) != Some("uebung") {
        return Zweck::Koennen;
    }
    blatt
        .meta
        .get("zweck")
        .and_then(Zweck::aus)
        .or_else(|| {
            fach.and_then(|f| f.meta.get("uebung_zweck"))
                .and_then(Zweck::aus)
        })
        .unwrap_or(Zweck::Koennen)
}

/// Kind of every part as it applies: the part's `zweck`, else [`zweck_blatt`].
pub fn zweck_teilaufgaben_im_fach(
    fach: Option<&Document>,
    doc: &Document,
) -> BTreeMap<String, Zweck> {
    let blatt = zweck_blatt(fach, doc);
    teile(doc)
        .filter_map(|t| Some((nr(t)?, t.get("zweck").and_then(Zweck::aus).unwrap_or(blatt))))
        .collect()
}

/// The kind of every part of every exercise sheet in the vault, by `(sheet, nr)`, with the
/// switches of its subject (0.8.21, K3). Past exams stay out: the switch is not theirs.
pub(crate) fn zwecke_der_blaetter(vault: &Vault) -> Result<BTreeMap<(Id, String), Zweck>> {
    let faecher: BTreeMap<Id, Document> = objekte::list(vault, Typ::Fach)?
        .0
        .into_iter()
        .filter_map(|o| Some((o.id()?, o.doc)))
        .collect();
    let mut out = BTreeMap::new();
    for o in objekte::list(vault, Typ::Pruefung)?.0 {
        let Some(blatt) = o.id() else { continue };
        if o.doc.get_str("art").map(str::trim) != Some("uebung") {
            continue;
        }
        let fach = o
            .doc
            .get_str("fach")
            .and_then(|f| f.trim().parse::<Id>().ok());
        let fach = fach.and_then(|f| faecher.get(&f));
        for (nr, z) in zweck_teilaufgaben_im_fach(fach, &o.doc) {
            out.insert((blatt, nr), z);
        }
    }
    Ok(out)
}

/// Whose notation solutions use (`notation` in `fach.md`, 0.8.21, G2b).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Schreibweise.ts"))]
pub enum Schreibweise {
    /// As the script writes it (default).
    Skriptum,
    /// the user's own notation.
    Eigen,
}

impl Schreibweise {
    pub fn name(self) -> &'static str {
        match self {
            Schreibweise::Skriptum => "skriptum",
            Schreibweise::Eigen => "eigen",
        }
    }

    fn aus(wert: &Value) -> Option<Schreibweise> {
        match wert.as_str()?.trim() {
            "skriptum" => Some(Schreibweise::Skriptum),
            "eigen" => Some(Schreibweise::Eigen),
            _ => None,
        }
    }
}

/// `notation` of a subject; missing or broken counts as `skriptum`.
pub fn schreibweise(fach: &Document) -> Schreibweise {
    fach.meta
        .get("notation")
        .and_then(Schreibweise::aus)
        .unwrap_or(Schreibweise::Skriptum)
}

/// Heading of the learner's own notation in the learning profile (`profil/lernprofil.md`).
pub const NOTATION_ABSCHNITT: &str = "Meine Notation";

/// What the tutor is told about how a subject's solutions are written (0.8.21, K3, test point
/// 23). Two different things meet here: the switch `notation` in `fach.md` ([`Schreibweise`],
/// whose notation) and the script's symbol list `notation` in the reading plan
/// ([`crate::leseplan::notation`], how the script writes a symbol). With `eigen` the section
/// [`NOTATION_ABSCHNITT`] of the learning profile is the notation; without it the script's
/// applies and the order says so. `None` without the subject or anything to say.
pub fn schreibweise_fuer_tutor(vault: &Vault, fach: Id) -> Result<Option<String>> {
    let Some(f) = objekte::find(vault, fach)? else {
        return Ok(None);
    };
    let eigen_gewollt = schreibweise(&f.doc) == Schreibweise::Eigen;
    if eigen_gewollt {
        // A broken profile is reported where it is read (`tutor_anleitung`), not here.
        let profil = crate::gefuehrt::profil(vault).ok().flatten();
        if let Some(t) = profil.and_then(|p| abschnitt(&p, NOTATION_ABSCHNITT)) {
            return Ok(Some(format!(
                "Schreibweise: die eigene Notation des Nutzers (Fach auf „meine Notation“), nicht die \
                 des Skriptums:\n{t}"
            )));
        }
    }
    let symbole: String = crate::leseplan::notation(vault, &fach.to_string())
        .iter()
        .map(|n| {
            let mut z = format!("- {}", n.symbol);
            if let Some(b) = &n.bedeutung {
                z.push_str(&format!(": {b}"));
            }
            if !n.nicht.is_empty() {
                z.push_str(&format!(" (nicht {})", n.nicht.join(", ")));
            }
            z + "\n"
        })
        .collect();
    let kopf = if eigen_gewollt {
        format!(
            "Schreibweise: wie das Skriptum. Das Fach steht auf „meine Notation“, aber im \
             Lernprofil fehlt der Abschnitt „{NOTATION_ABSCHNITT}“. Sag ihm das einmal und \
             frag, wie er ein Symbol schreibt.\n"
        )
    } else if symbole.is_empty() {
        return Ok(None);
    } else {
        "Schreibweise: wie das Skriptum.\n".to_string()
    };
    Ok(Some(kopf + &symbole))
}

/// The text under a Markdown heading named `titel` (any level, case ignored) up to the next
/// heading of the same or a higher level; `None` when missing or empty.
fn abschnitt(text: &str, titel: &str) -> Option<String> {
    let ebene = |z: &str| {
        let n = z.len() - z.trim_start_matches('#').len();
        (n > 0 && z[n..].starts_with(' ')).then_some(n)
    };
    let mut zeilen = text.lines();
    let start = zeilen.by_ref().find_map(|z| {
        let n = ebene(z)?;
        z[n..].trim().eq_ignore_ascii_case(titel).then_some(n)
    })?;
    let inhalt: Vec<&str> = zeilen
        .take_while(|z| ebene(z).is_none_or(|n| n > start))
        .collect();
    let inhalt = inhalt.join("\n").trim().to_string();
    (!inhalt.is_empty()).then_some(inhalt)
}

/// `uebung_zweck` of a subject; missing or broken counts as `koennen`, so existing sheets keep
/// their two boxes.
pub fn uebung_zweck(fach: &Document) -> Zweck {
    fach.meta
        .get("uebung_zweck")
        .and_then(Zweck::aus)
        .unwrap_or(Zweck::Koennen)
}

/// Sets the kind of a lesson or of a whole exercise sheet (`nr` is `None`) or of one part of a
/// sheet or exam; `None` removes it. Imported objects (`herkunft`) are refused: their source
/// would overwrite it. A change at a whole sheet is logged (`schalter_geaendert`).
pub fn setze_zweck(
    vault: &Vault,
    objekt: Id,
    nr_: Option<&str>,
    zweck: Option<Zweck>,
) -> Result<()> {
    let o = objekte::find(vault, objekt)?
        .ok_or_else(|| Error::Rejected("Diese Aufgabe gibt es nicht.".into()))?;
    match (o.doc.get_str("typ"), nr_) {
        (Some("lektion"), None) => {
            let wert = zweck.map(|z| (z.name().to_string(), Value::from(z.name())));
            bearbeiten::setze_zeilen(&o.path, &[("zweck", wert)], true, false).map(|_| ())
        }
        (Some("pruefung"), None) if o.doc.get_str("art").map(str::trim) == Some("uebung") => {
            // Checked before writing: a switch without its log line would be a change nobody
            // can trace.
            let fach = o.doc.get_str("fach").and_then(|f| f.trim().parse().ok());
            let Some(fach) = fach else {
                return Err(Error::Rejected(
                    "Dieses Blatt hat kein lesbares `fach`; ohne Fach lässt sich der Schalter nicht festhalten."
                        .into(),
                ));
            };
            let vorher = o.doc.meta.get("zweck").cloned();
            let wert = zweck.map(|z| (z.name().to_string(), Value::from(z.name())));
            if !bearbeiten::setze_zeilen(&o.path, &[("zweck", wert)], true, false)? {
                return Ok(());
            }
            let nachher = zweck.map(|z| Value::from(z.name()));
            schalter_protokollieren(
                vault,
                fach,
                Some(objekt),
                "zweck",
                vorher.as_ref(),
                nachher.as_ref(),
                None,
            )
        }
        (Some("pruefung"), Some(nr_)) => {
            if o.doc.meta.contains_key("herkunft") {
                return Err(Error::Rejected(
                    "Diese Prüfung ist importiert und hier schreibgeschützt.".into(),
                ));
            }
            let mut doc = o.doc;
            let teil = doc
                .meta
                .get_mut("teilaufgaben")
                .and_then(Value::as_sequence_mut)
                .into_iter()
                .flatten()
                .find(|t| nr(t).as_deref() == Some(nr_.trim()))
                .and_then(Value::as_mapping_mut)
                .ok_or_else(|| Error::Rejected(format!("Teilaufgabe {nr_} gibt es nicht.")))?;
            let alt = teil.get("zweck").cloned();
            match zweck {
                Some(z) => teil.insert("zweck".into(), z.name().into()),
                None => teil.remove("zweck"),
            };
            if teil.get("zweck") == alt.as_ref() {
                return Ok(());
            }
            // As `blatt::blatt_schreiben`: the whole frontmatter is written, the body stays.
            frontmatter::write(&o.path, &doc)
        }
        _ => Err(Error::Rejected(
            "Eine Art haben Lektionen, Übungsblätter und Teilaufgaben (mit `nr`) von Blättern und Prüfungen."
                .into(),
        )),
    }
}

// ---------------------------------------------------------------------------
// Calculator and form of the exam (`fach.md`)
// ---------------------------------------------------------------------------

/// Allowed values of `form.art`.
pub const FORM_ARTEN: [&str; 2] = ["schriftlich", "muendlich"];

/// How the exam is held (`form` in `fach.md`). Every part is optional.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Form.ts"))]
pub struct Form {
    /// One of [`FORM_ARTEN`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
    /// Minutes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dauer: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub punkte: Option<f64>,
    /// "fünf Rechenaufgaben".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// `taschenrechner` of a subject; `None` if not stated or not a bool.
pub fn taschenrechner(doc: &Document) -> Option<bool> {
    doc.meta.get("taschenrechner").and_then(Value::as_bool)
}

/// `form` of a subject, tolerant: unusable parts count as missing, `None` if nothing is left.
pub fn form(doc: &Document) -> Option<Form> {
    let m = doc.meta.get("form")?.as_mapping()?;
    let text = |k: &str| {
        m.get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
    };
    let f = Form {
        art: text("art").filter(|a| FORM_ARTEN.contains(&a.as_str())),
        dauer: m
            .get("dauer")
            .and_then(Value::as_u64)
            .and_then(|d| u32::try_from(d).ok())
            .filter(|d| *d > 0),
        punkte: m
            .get("punkte")
            .and_then(Value::as_f64)
            .filter(|p| p.is_finite() && *p > 0.0),
        text: text("text"),
    };
    (f != Form::default()).then_some(f)
}

/// What the strict rule says about `taschenrechner` and `form` (used by `felder::fach_pruefen`
/// and `lern pruefe`): the field and the sentence.
pub fn angaben_fehler(doc: &Document) -> Vec<(&'static str, String)> {
    let mut f = Vec::new();
    let gesetzt = |k: &str| doc.meta.get(k).filter(|v| !v.is_null());
    if gesetzt("taschenrechner").is_some_and(|v| !v.is_bool()) {
        f.push((
            "taschenrechner",
            "`taschenrechner` ist true oder false".into(),
        ));
    }
    if gesetzt("uebung_zweck").is_some_and(|v| Zweck::aus(v).is_none()) {
        f.push((
            "uebung_zweck",
            "`uebung_zweck` ist `verstehen` oder `koennen`".into(),
        ));
    }
    if gesetzt("notation").is_some_and(|v| Schreibweise::aus(v).is_none()) {
        f.push(("notation", "`notation` ist `skriptum` oder `eigen`".into()));
    }
    if let Some(v) = gesetzt("form") {
        let gut = v.as_mapping().is_some_and(|m| {
            m.iter().all(|(k, w)| match k.as_str() {
                Some("art") => w.as_str().is_some_and(|a| FORM_ARTEN.contains(&a.trim())),
                Some("dauer") => w
                    .as_u64()
                    .is_some_and(|d| d > 0 && d <= u64::from(u32::MAX)),
                Some("punkte") => w.as_f64().is_some_and(|p| p.is_finite() && p > 0.0),
                Some("text") => w.as_str().is_some_and(|t| {
                    !t.contains(['\n', '\r']) && t.chars().count() <= MAX_TEXT_ZEICHEN
                }),
                _ => false,
            })
        });
        if !gut {
            f.push((
                "form",
                "`form` ist `{art: schriftlich|muendlich, dauer: Minuten, punkte: Zahl > 0, text: eine Zeile}`, jedes Teil optional".into(),
            ));
        }
    }
    f
}

// ---------------------------------------------------------------------------
// Changed exam details (`journal/`)
// ---------------------------------------------------------------------------

/// `{art:"angabe_geaendert", fach, feld, vorher?, nachher?, quelle?}`.
pub const ART_ANGABE_GEAENDERT: &str = "angabe_geaendert";

/// The exam details whose changes are logged: what the tab "Prüfung" shows.
pub const ANGABEN: [&str; 6] = [
    "datum",
    "termine",
    "prof",
    "formelsammlung",
    "taschenrechner",
    "form",
];

/// Logs the change of one exam detail; `None` stands for a missing line.
pub fn angabe_protokollieren(
    vault: &Vault,
    fach: Id,
    feld: &str,
    vorher: Option<&Value>,
    nachher: Option<&Value>,
    quelle: Option<&str>,
) -> Result<()> {
    let mut e = zeile(ART_ANGABE_GEAENDERT);
    e.insert("fach".into(), fach.to_string().into());
    e.insert("feld".into(), feld.into());
    for (k, v) in [("vorher", vorher), ("nachher", nachher)] {
        if let Some(v) = v.filter(|v| !v.is_null()) {
            e.insert(k.into(), serde_json::to_value(v)?);
        }
    }
    quelle_setzen(&mut e, quelle);
    anhaengen(vault, "journal", e)
}

/// `{art:"schalter_geaendert", fach, blatt?, feld, vorher?, nachher?, quelle?}` (0.8.21, G2b).
pub const ART_SCHALTER_GEAENDERT: &str = "schalter_geaendert";

/// The switches of a subject whose changes are logged.
pub const SCHALTER: [&str; 2] = ["uebung_zweck", "notation"];

/// Logs the change of a switch: of a subject (`blatt` is `None`, `feld` one of [`SCHALTER`]) or
/// of one sheet (`feld` is `zweck`). `None` stands for a missing line.
pub fn schalter_protokollieren(
    vault: &Vault,
    fach: Id,
    blatt: Option<Id>,
    feld: &str,
    vorher: Option<&Value>,
    nachher: Option<&Value>,
    quelle: Option<&str>,
) -> Result<()> {
    let mut e = zeile(ART_SCHALTER_GEAENDERT);
    e.insert("fach".into(), fach.to_string().into());
    if let Some(b) = blatt {
        e.insert("blatt".into(), b.to_string().into());
    }
    e.insert("feld".into(), feld.into());
    for (k, v) in [("vorher", vorher), ("nachher", nachher)] {
        if let Some(v) = v.filter(|v| !v.is_null()) {
            e.insert(k.into(), serde_json::to_value(v)?);
        }
    }
    quelle_setzen(&mut e, quelle);
    anhaengen(vault, "journal", e)
}

// ---------------------------------------------------------------------------
// Decision per file: "womit wir lernen" (`journal/`)
// ---------------------------------------------------------------------------

/// `{art:"lernmittel", fach, datei, entscheidung, text?, quelle?}`.
pub const ART_LERNMITTEL: &str = "lernmittel";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Entscheidung {
    Durcharbeiten,
    Nachschlagen,
    Nicht,
}

/// What is decided about one file of a subject. `datei` is the fixed ID of a file in a file vault
/// or the ID of an object (`quelle`, a sheet or past exam).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lernmittel {
    pub fach: Id,
    pub datei: Id,
    pub entscheidung: Entscheidung,
    /// "Kapitel 1 bis 6", "Hauptquelle".
    pub text: Option<String>,
}

/// Records a decision. The same decision as now writes nothing; an unknown subject or a too long
/// text is refused. `quelle` is `tutor` or `bruecke`, `None` for the learner.
pub fn entscheiden(vault: &Vault, l: &Lernmittel, quelle: Option<&str>) -> Result<()> {
    fach_gibt_es(vault, l.fach)?;
    let text = einzeiler(l.text.as_deref())?;
    let jetzt = lernmittel(vault, l.fach)?;
    let neu = Lernmittel {
        text: text.clone(),
        ..l.clone()
    };
    if jetzt.contains(&neu) {
        return Ok(());
    }
    let mut e = zeile(ART_LERNMITTEL);
    e.insert("fach".into(), l.fach.to_string().into());
    e.insert("datei".into(), l.datei.to_string().into());
    e.insert("entscheidung".into(), serde_json::to_value(l.entscheidung)?);
    if let Some(t) = text {
        e.insert("text".into(), t.into());
    }
    quelle_setzen(&mut e, quelle);
    anhaengen(vault, "journal", e)
}

/// The decisions of a subject, the latest per file, in the order the files first came.
pub fn lernmittel(vault: &Vault, fach: Id) -> Result<Vec<Lernmittel>> {
    let events_log = log::read_shared(&vault.path("journal"))?;
    let events = &events_log.events;
    Ok(lernmittel_aus(events)
        .into_iter()
        .filter(|l| l.fach == fach)
        .collect())
}

/// [`lernmittel`] of every subject from `journal/` events in log order.
pub fn lernmittel_aus(events: &[Event]) -> Vec<Lernmittel> {
    let mut aus: Vec<Lernmittel> = Vec::new();
    for l in events.iter().filter_map(lernmittel_lesen) {
        match aus
            .iter_mut()
            .find(|a| a.fach == l.fach && a.datei == l.datei)
        {
            Some(a) => *a = l,
            None => aus.push(l),
        }
    }
    aus
}

fn lernmittel_lesen(e: &Event) -> Option<Lernmittel> {
    if art(e) != Some(ART_LERNMITTEL) {
        return None;
    }
    Some(Lernmittel {
        fach: id(e, "fach")?,
        datei: id(e, "datei")?,
        entscheidung: serde_json::from_value(e.get("entscheidung")?.clone()).ok()?,
        text: e.get("text").and_then(Json::as_str).map(str::to_string),
    })
}

/// One line of "Womit wir lernen" in the tab "Prüfung" (S5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LernmittelZeile {
    pub datei: Id,
    pub titel: String,
    /// `blatt`, `altpruefung` or `datei` (a file of a file vault or a `quelle`).
    pub art: &'static str,
    /// `None`: nothing decided yet.
    pub entscheidung: Option<Entscheidung>,
    pub text: Option<String>,
}

/// What the subject learns with: its sheets and past exams (no generated ones), the files its
/// posten name in the plan in force on `heute`, and whatever else was decided for it.
pub fn lernmittel_liste(vault: &Vault, fach: Id, heute: NaiveDate) -> Result<Vec<LernmittelZeile>> {
    let dir = uebersicht::fach_verzeichnis(vault, &fach.to_string())?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let (pruefungen, _) = altpruefung::lade_fach(&dir)?;
    let mut aus: Vec<LernmittelZeile> = Vec::new();
    let mut dazu = |datei: Id, titel: String, art: &'static str| {
        if !aus.iter().any(|z| z.datei == datei) {
            aus.push(LernmittelZeile {
                datei,
                titel,
                art,
                entscheidung: None,
                text: None,
            });
        }
    };
    for p in &pruefungen {
        match p.art {
            altpruefung::Art::KiProbe => {}
            altpruefung::Art::Uebung => dazu(p.id, p.titel.clone(), "blatt"),
            _ => dazu(p.id, p.titel.clone(), "altpruefung"),
        }
    }
    let plan = plan::gilt_am(vault, heute)?;
    let im_plan = plan
        .iter()
        .flat_map(|pl| &pl.wochen)
        .flat_map(|w| &w.faecher)
        .filter(|w| w.fach == fach)
        .flat_map(|w| &w.posten)
        .filter_map(|p| p.datei);
    let entschieden = lernmittel(vault, fach)?;
    let namen = dateinamen(vault)?;
    for datei in im_plan.chain(entschieden.iter().map(|l| l.datei)) {
        let titel = match namen.get(&datei) {
            Some(n) => n.clone(),
            None => objekte::find(vault, datei)?
                .map_or_else(|| "Datei".to_string(), |o| o.titel().to_string()),
        };
        dazu(datei, titel, "datei");
    }
    for l in entschieden {
        if let Some(z) = aus.iter_mut().find(|z| z.datei == l.datei) {
            z.entscheidung = Some(l.entscheidung);
            z.text = l.text;
        }
    }
    Ok(aus)
}

/// File name of every file the file vaults know, by its fixed ID.
fn dateinamen(vault: &Vault) -> Result<BTreeMap<Id, String>> {
    let mut aus = BTreeMap::new();
    for dv in crate::dateien::vaults(vault)? {
        // On a second device a file vault may not be linked locally; keep the others working.
        let Ok(liste) = crate::dateien::dateien(vault, dv.id) else {
            continue;
        };
        for d in liste {
            let name = d.pfad.rsplit('/').next().unwrap_or(&d.pfad).to_string();
            aus.insert(d.kennung, name);
        }
    }
    Ok(aus)
}

// ---------------------------------------------------------------------------
// State of a past exam
// ---------------------------------------------------------------------------

/// What happens with a past exam. Never stored: it follows from `unberuehrt` and the mock exams.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Zustand {
    /// Kept back for a mock exam under real conditions (`unberuehrt`).
    Aufgespart,
    ZumUeben,
    /// A mock exam of it was handed in.
    Geschrieben,
}

/// The state of `p` from the `sitzungen/` events. Written wins: a saved exam is used up once
/// written, even while `unberuehrt` still stands in the file.
pub fn zustand(p: &Pruefung, sitzungen: &[Event]) -> Zustand {
    let geschrieben = probepruefung::probe_ids(sitzungen)
        .into_iter()
        .filter(|(_, pruefung, _)| *pruefung == p.id)
        .any(|(probe, _, _)| {
            probepruefung::stand(sitzungen, probe, None)
                .is_some_and(|s| s.phase == Phase::Abgegeben)
        });
    if geschrieben {
        Zustand::Geschrieben
    } else if p.unberuehrt {
        Zustand::Aufgespart
    } else {
        Zustand::ZumUeben
    }
}

/// The past exams of one subject (`fach` is its `fach.md`) as the tab "Prüfung" lists them (F2):
/// assessment (real exams only), state, and the weeks of the plan in force on `heute` that hold
/// a posten on it. As the learner's own list it keeps `link` and `quelle` of an exam kept back,
/// so "Jetzt schreiben" can open its PDF.
pub fn altpruefungen(
    vault: &Vault,
    fach: &Document,
    pruefungen: &[Pruefung],
    heute: NaiveDate,
) -> Result<Vec<PruefungKurz>> {
    let massstab = Massstab::aus_fach(fach, heute);
    let sitzungen_log = log::read_shared(&vault.path("sitzungen"))?;
    let sitzungen = &sitzungen_log.events;
    let plan = plan::gilt_am(vault, heute)?;
    Ok(pruefungen
        .iter()
        .map(|p| {
            let im_plan = plan
                .iter()
                .flat_map(|pl| &pl.wochen)
                .filter(|w| {
                    w.faecher
                        .iter()
                        .flat_map(|f| &f.posten)
                        .any(|x| x.pruefung == Some(p.id))
                })
                .map(|w| w.ab)
                .collect();
            PruefungKurz {
                einschaetzung: p.art.ist_echt().then(|| massstab.einschaetzen(p)),
                zustand: Some(zustand(p, sitzungen)),
                im_plan,
                link: p.link.clone(),
                quelle: p.quelle.clone(),
                ..PruefungKurz::from(p)
            }
        })
        .collect())
}

// ---------------------------------------------------------------------------
// Keeping exams back as a proposal (`journal/`, F2)
// ---------------------------------------------------------------------------

/// `{art:"aufsparen_vorschlag", vorschlag, fach, pruefungen, grund?, quelle?}`.
pub const ART_AUFSPAREN_VORSCHLAG: &str = "aufsparen_vorschlag";
/// `{art:"aufsparen_vorschlag_uebernommen", vorschlag}`: the learner confirmed.
pub const ART_AUFSPAREN_UEBERNOMMEN: &str = "aufsparen_vorschlag_uebernommen";
/// `{art:"aufsparen_vorschlag_gelassen", vorschlag}`: the learner left it.
pub const ART_AUFSPAREN_GELASSEN: &str = "aufsparen_vorschlag_gelassen";

/// An open proposal to keep past exams back for a mock exam under real conditions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Aufsparen {
    pub vorschlag: Id,
    pub fach: Id,
    pub pruefungen: Vec<Id>,
    pub grund: Option<String>,
    /// `tutor` or `bruecke`.
    pub quelle: Option<String>,
    pub t: String,
}

/// Checks a proposal to keep `pruefungen` of `fach` back without writing anything: returns the
/// deduplicated exam IDs and the trimmed reason. Refused: none named, an unknown subject, an exam
/// not of this subject, or one already kept back or written.
pub fn aufsparen_pruefen(
    vault: &Vault,
    fach: Id,
    pruefungen: &[Id],
    grund: Option<&str>,
) -> Result<(Vec<Id>, Option<String>)> {
    let grund = einzeiler(grund)?;
    let mut ids: Vec<Id> = Vec::new();
    for id in pruefungen {
        if !ids.contains(id) {
            ids.push(*id);
        }
    }
    if ids.is_empty() {
        return Err(Error::Rejected(
            "Welche Prüfungen sollen aufgespart werden?".into(),
        ));
    }
    let dir = uebersicht::fach_verzeichnis(vault, &fach.to_string())?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let (vorhanden, _) = altpruefung::lade_fach(&dir)?;
    let sitzungen_log = log::read_shared(&vault.path("sitzungen"))?;
    let sitzungen = &sitzungen_log.events;
    for id in &ids {
        let p = vorhanden.iter().find(|p| p.id == *id).ok_or_else(|| {
            Error::Rejected(format!("Prüfung {id} gibt es in diesem Fach nicht."))
        })?;
        match zustand(p, sitzungen) {
            Zustand::ZumUeben => {}
            Zustand::Aufgespart => {
                return Err(Error::Rejected(format!(
                    "„{}“ ist schon aufgespart.",
                    p.titel
                )))
            }
            Zustand::Geschrieben => {
                return Err(Error::Rejected(format!(
                    "„{}“ ist schon geschrieben.",
                    p.titel
                )))
            }
        }
    }
    Ok((ids, grund))
}

/// Proposes to keep `pruefungen` of `fach` back. Writes no exam: only
/// [`aufsparen_uebernehmen`] (the learner's click) sets `unberuehrt`. Refused: none named, an
/// unknown subject, an exam not of this subject, or one already kept back or written.
pub fn aufsparen_vorschlagen(
    vault: &Vault,
    fach: Id,
    pruefungen: &[Id],
    grund: Option<&str>,
    quelle: Option<&str>,
) -> Result<Id> {
    let (ids, grund) = aufsparen_pruefen(vault, fach, pruefungen, grund)?;
    let vorschlag = Id::new();
    let mut e = zeile(ART_AUFSPAREN_VORSCHLAG);
    e.insert("vorschlag".into(), vorschlag.to_string().into());
    e.insert("fach".into(), fach.to_string().into());
    let liste: Vec<Json> = ids.iter().map(|i| i.to_string().into()).collect();
    e.insert("pruefungen".into(), liste.into());
    if let Some(g) = grund {
        e.insert("grund".into(), g.into());
    }
    quelle_setzen(&mut e, quelle);
    anhaengen(vault, "journal", e)?;
    Ok(vorschlag)
}

/// Proposals not yet confirmed or left, oldest first.
pub fn aufsparen_offen(vault: &Vault) -> Result<Vec<Aufsparen>> {
    let events_log = log::read_shared(&vault.path("journal"))?;
    let events = &events_log.events;
    Ok(aufsparen_offen_aus(events))
}

/// [`aufsparen_offen`] from `journal/` events in log order.
pub fn aufsparen_offen_aus(events: &[Event]) -> Vec<Aufsparen> {
    let entschieden: Vec<Id> = events
        .iter()
        .filter(|e| {
            matches!(
                art(e),
                Some(ART_AUFSPAREN_UEBERNOMMEN | ART_AUFSPAREN_GELASSEN)
            )
        })
        .filter_map(|e| id(e, "vorschlag"))
        .collect();
    events
        .iter()
        .filter_map(aufsparen_lesen)
        .filter(|a| !entschieden.contains(&a.vorschlag))
        .collect()
}

fn aufsparen_lesen(e: &Event) -> Option<Aufsparen> {
    if art(e) != Some(ART_AUFSPAREN_VORSCHLAG) {
        return None;
    }
    let text = |k: &str| e.get(k).and_then(Json::as_str).map(str::to_string);
    let pruefungen = e
        .get("pruefungen")?
        .as_array()?
        .iter()
        .map(|v| v.as_str()?.parse().ok())
        .collect::<Option<Vec<Id>>>()?;
    Some(Aufsparen {
        vorschlag: id(e, "vorschlag")?,
        fach: id(e, "fach")?,
        pruefungen,
        grund: text("grund"),
        quelle: text("quelle"),
        t: text("t").unwrap_or_default(),
    })
}

fn aufsparen_finden(vault: &Vault, vorschlag: Id) -> Result<Aufsparen> {
    aufsparen_offen(vault)?
        .into_iter()
        .find(|a| a.vorschlag == vorschlag)
        .ok_or_else(|| Error::Rejected("Diesen offenen Vorschlag gibt es nicht.".into()))
}

/// The learner confirms: every named exam still there is kept back (`unberuehrt: true`), then
/// the proposal is closed. A failed write leaves it open, so confirming again finishes it.
pub fn aufsparen_uebernehmen(vault: &Vault, vorschlag: Id) -> Result<()> {
    let a = aufsparen_finden(vault, vorschlag)?;
    for id in &a.pruefungen {
        if let Some(g) = uebersicht::finde_pruefung(vault, *id)? {
            altpruefung::markiere_unberuehrt(&g.datei, true)?;
        }
    }
    entscheid(vault, ART_AUFSPAREN_UEBERNOMMEN, vorschlag)
}

/// The learner leaves the proposal; no exam changes.
pub fn aufsparen_lassen(vault: &Vault, vorschlag: Id) -> Result<()> {
    aufsparen_finden(vault, vorschlag)?;
    entscheid(vault, ART_AUFSPAREN_GELASSEN, vorschlag)
}

fn entscheid(vault: &Vault, art: &str, vorschlag: Id) -> Result<()> {
    let mut e = zeile(art);
    e.insert("vorschlag".into(), vorschlag.to_string().into());
    anhaengen(vault, "journal", e)
}

// ---------------------------------------------------------------------------
// Cards to improve (`reviews/`)
// ---------------------------------------------------------------------------

/// `{art:"karte_verbessern", karte, grund, sitzung?}`: marked while learning, with his sentence.
pub const ART_KARTE_VERBESSERN: &str = "karte_verbessern";
/// `{art:"karte_verbessert", karte, uebernommen}`: the new version taken (`true`) or left.
pub const ART_KARTE_VERBESSERT: &str = "karte_verbessert";

/// A card waiting to be improved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verbessern {
    /// As `karte` in `review`.
    pub karte: String,
    pub grund: String,
    /// When it was marked (`t` of the line).
    pub t: String,
}

/// Marks a card to improve. Marking it again replaces the sentence.
pub fn karte_markieren(
    vault: &Vault,
    karte: &str,
    grund: &str,
    sitzung: Option<&str>,
) -> Result<()> {
    let karte = karte.trim();
    let grund = einzeiler(Some(grund))?.ok_or_else(|| {
        Error::Rejected("Sag in einem Satz, was an der Karte schlecht ist.".into())
    })?;
    if karte.is_empty() {
        return Err(Error::Rejected("Welche Karte?".into()));
    }
    let mut e = zeile(ART_KARTE_VERBESSERN);
    e.insert("karte".into(), karte.into());
    e.insert("grund".into(), grund.into());
    if let Some(s) = sitzung {
        e.insert("sitzung".into(), s.into());
    }
    anhaengen(vault, "reviews", e)
}

/// Ends the mark: the new version was taken (`uebernommen`) or left. A card not marked is refused.
pub fn karte_verbessert(vault: &Vault, karte: &str, uebernommen: bool) -> Result<()> {
    let events_log = log::read_shared(&vault.path("reviews"))?;
    let events = &events_log.events;
    if !zum_verbessern(events).iter().any(|v| v.karte == karte) {
        return Err(Error::Rejected(
            "Diese Karte steht nicht unter „zum Verbessern“.".into(),
        ));
    }
    let mut e = zeile(ART_KARTE_VERBESSERT);
    e.insert("karte".into(), karte.into());
    e.insert("uebernommen".into(), uebernommen.into());
    anhaengen(vault, "reviews", e)
}

/// Cards marked and not yet improved or left, from `reviews/` events in log order, oldest mark
/// first.
pub fn zum_verbessern(events: &[Event]) -> Vec<Verbessern> {
    let mut aus: Vec<Verbessern> = Vec::new();
    for e in events {
        match (art(e), verbessern_lesen(e)) {
            (Some(ART_KARTE_VERBESSERN), Some(v)) => {
                match aus.iter_mut().find(|a| a.karte == v.karte) {
                    Some(a) => a.grund = v.grund,
                    None => aus.push(v),
                }
            }
            (Some(ART_KARTE_VERBESSERT), Some(v)) => aus.retain(|a| a.karte != v.karte),
            _ => {}
        }
    }
    aus
}

/// The card (and the sentence of a mark) of a line of either kind; `None` if unreadable.
fn verbessern_lesen(e: &Event) -> Option<Verbessern> {
    let s = |k: &str| {
        e.get(k)
            .and_then(Json::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let karte = s("karte")?.to_string();
    let grund = match art(e)? {
        ART_KARTE_VERBESSERN => s("grund")?.to_string(),
        ART_KARTE_VERBESSERT => {
            e.get("uebernommen")?.as_bool()?;
            String::new()
        }
        _ => return None,
    };
    Some(Verbessern {
        karte,
        grund,
        t: s("t").unwrap_or_default().to_string(),
    })
}

// ---------------------------------------------------------------------------
// `lern pruefe`
// ---------------------------------------------------------------------------

/// Checks the format of this module in the vault: `zweck` of lessons and parts, `taschenrechner`
/// and `form` of subjects (errors), and its lines in `journal/` and `reviews/` that their reader
/// would skip (warnings).
pub fn pruefe(vault: &Vault) -> Result<Vec<(PathBuf, Befund)>> {
    let mut befunde = Vec::new();
    for o in objekte::list(vault, Typ::Fach)?.0 {
        for (_, satz) in angaben_fehler(&o.doc) {
            befunde.push((o.path.clone(), Befund::fehler(None, satz)));
        }
    }
    for o in objekte::list_mit_archiv(vault, Typ::Lektion)?.0 {
        if o.doc
            .meta
            .get("zweck")
            .is_some_and(|z| !z.is_null() && Zweck::aus(z).is_none())
        {
            befunde.push((o.path.clone(), Befund::fehler(None, ZWECK_FALSCH)));
        }
    }
    for o in objekte::list(vault, Typ::Pruefung)?.0 {
        if o.doc
            .meta
            .get("zweck")
            .is_some_and(|z| !z.is_null() && Zweck::aus(z).is_none())
        {
            befunde.push((o.path.clone(), Befund::fehler(None, ZWECK_FALSCH)));
        }
        for t in teile(&o.doc) {
            if t.get("zweck")
                .is_some_and(|z| !z.is_null() && Zweck::aus(z).is_none())
            {
                let nr = nr(t).unwrap_or_else(|| "?".into());
                let satz = format!("Teilaufgabe {nr}: {ZWECK_FALSCH}");
                befunde.push((o.path.clone(), Befund::fehler(None, satz)));
            }
        }
    }
    for ordner in ["journal", "reviews"] {
        let pfad = vault.path(ordner);
        for e in log::read_all(&pfad)?.events {
            let lesbar = match art(&e) {
                Some(ART_LERNMITTEL) => lernmittel_lesen(&e).is_some(),
                Some(ART_ANGABE_GEAENDERT | ART_SCHALTER_GEAENDERT) => {
                    id(&e, "fach").is_some() && e.get("feld").is_some_and(Json::is_string)
                }
                Some(ART_KARTE_VERBESSERN | ART_KARTE_VERBESSERT) => verbessern_lesen(&e).is_some(),
                Some(ART_AUFSPAREN_VORSCHLAG) => aufsparen_lesen(&e).is_some(),
                Some(ART_AUFSPAREN_UEBERNOMMEN | ART_AUFSPAREN_GELASSEN) => {
                    id(&e, "vorschlag").is_some()
                }
                _ => true,
            };
            if !lesbar {
                let wann = e.get("t").and_then(Json::as_str).unwrap_or("ohne Zeit");
                let satz = format!(
                    "`{}` vom {wann} wird übersprungen: unlesbar",
                    art(&e).unwrap_or_default()
                );
                befunde.push((pfad.clone(), Befund::warnung(None, satz)));
            }
        }
    }
    Ok(befunde)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn art(e: &Event) -> Option<&str> {
    e.get("art").and_then(Json::as_str)
}

fn id(e: &Event, k: &str) -> Option<Id> {
    e.get(k)?.as_str()?.parse().ok()
}

fn zeile(art: &str) -> Event {
    let mut e = Event::new();
    e.insert("art".into(), art.into());
    e
}

fn quelle_setzen(e: &mut Event, quelle: Option<&str>) {
    if let Some(q) = quelle {
        e.insert("quelle".into(), q.into());
    }
}

fn anhaengen(vault: &Vault, ordner: &str, e: Event) -> Result<()> {
    log::append(&vault.path(ordner), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

fn einzeiler(text: Option<&str>) -> Result<Option<String>> {
    let Some(t) = text.map(str::trim).filter(|t| !t.is_empty()) else {
        return Ok(None);
    };
    if t.contains(['\n', '\r']) || t.chars().count() > MAX_TEXT_ZEICHEN {
        return Err(Error::Rejected(format!(
            "Eine Zeile mit höchstens {MAX_TEXT_ZEICHEN} Zeichen."
        )));
    }
    Ok(Some(t.to_string()))
}

fn fach_gibt_es(vault: &Vault, fach: Id) -> Result<()> {
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    if faecher.iter().any(|o| o.id() == Some(fach)) {
        Ok(())
    } else {
        Err(Error::Rejected("Dieses Fach gibt es nicht.".into()))
    }
}

#[cfg(test)]
mod tests;
