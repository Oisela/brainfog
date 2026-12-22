//! Cards for spaced repetition (`docs/format/karten.md`).
//!
//! FSRS is only for atomic things: a formula with its condition, a term, a pair that gets
//! confused, an order of magnitude, plus the multiple choice questions of the Lernzentrale.
//! Methods and tasks stay with the stages C → H → A. The first four are derived from the
//! confirmed nodes and have no file; imported cards live in `faecher/<fach>/karten/`.
//!
//! Cards come at every stage of their topic (24. 11.); only a card without a known topic
//! stays locked. The lock is a filter on reading, so the log and the replayed state never notice
//! it. So is "Karte ist schlecht": a card marked bad never comes again.
//!
//! The FSRS state is never stored. It is replayed from `reviews/` on every read, so a merge of
//! two devices, a new target retention or a corrected formula simply act on the next read. The
//! same goes for the form of a card (`tiefe`): a card the learner has to produce comes as
//! multiple choice first, then as cloze if it is a formula, and which form is due now is
//! replayed from the same log.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use chrono::{DateTime, Days, FixedOffset, NaiveDate, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use serde_yaml::Value as Yaml;

use crate::error::{Error, Result};
use crate::frontmatter::{self, text, Document};
use crate::fsrs::{self, Gedaechtnis, AGAIN, GOOD, HARD};
use crate::gehirn::Gehirn;
use crate::lektion::Befund;
use crate::log::{self, Event};
use crate::objekte::{self, Objekt, Typ};
use crate::zuruecksetzen::{self, Sicht};
use crate::{
    frage, lernzeit, pause, slug, stand as gemeinsam, steuerung, stufen, uebersicht, Id, Vault,
};

pub mod bearbeiten;
pub mod bild_verdeckung;
pub mod kalibrierung;
pub mod liste;
pub mod stimme;
pub mod verbessern;
mod vorderseite;

pub use kalibrierung::{
    kalibrierung_im_vault, kalibrierung_spiegel, notenvorschlag_aus_pruefpunkten,
    pruefpunkte_aus_text, KalibrierungEinordnung, KalibrierungsSpiegel, Rueckseitenpunkt,
};

const LOG_DIR: &str = "reviews";
/// Frontmatter key of [`bearbeitet`].
pub(crate) const FELD_BEARBEITET: &str = "bearbeitet";
/// Value of `art` in the frontmatter of a card file.
pub(crate) const ART_MC: &str = "mc";
pub(crate) const ART_FORMEL: &str = "formel";
pub(crate) const ART_FALLEN: &str = "fallen";

/// `art` of a card file with a changed version of a task (`docs/format/karten.md`, "Varianten").
pub const ART_VARIANTE: &str = "variante";
/// `art` of a line in `reviews/`: the learner marked the card as bad, it never comes again.
pub const KARTE_SCHLECHT: &str = "karte_schlecht";
/// `form` of a `review` line when a formula card came as cloze (one side of the equation hidden).
pub const FORM_LUECKE: &str = "luecke";
pub const FORM_EINTIPPEN: &str = "eintippen";

/// What a variant changes in its task: `aenderung` in the frontmatter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Aenderung {
    /// Given and wanted swapped.
    Getauscht,
    /// A limiting case.
    Grenzfall,
    /// Something added (friction, a second lens).
    Dazu,
}

/// New cards per day unless `lernzeit.json` says otherwise. Enough for all cards of a subject
/// in about two weeks.
pub const NEUE_PRO_TAG: usize = 15;
/// Reviewing time per day unless `lernzeit.json` says otherwise.
pub(crate) const BUDGET_OHNE_GRENZE_MIN: u32 = 20;
/// A backlog is spread over this many days (PLAN §4: 5 to 7).
const VERTEILT_AUF_TAGE: usize = 6;
/// Rough cost of a card, only for "ca. 8 Min.".
const SEKUNDEN_SCHNELL: u32 = 20;
pub(crate) const SEKUNDEN_STICHWORTE: u32 = 60;
/// Topic traps shown on the back of a card. More would turn a quick card into reading.
const MAX_FALLEN: usize = 3;

/// Target retention, also the expected recall on the due day.
pub const ZIEL_STANDARD: f64 = 0.90;
/// About three weeks before an exam the target rises (PLAN §3).
pub const ZIEL_PRUEFUNG: f64 = 0.92;
pub const PRUEFUNGSNAEHE_TAGE: i64 = 21;
/// A topic with an open weakness comes back sooner. Nothing is stored or rescheduled: a higher
/// target shortens the interval on the next read, and it drops again with the weakness.
pub const ZIEL_SCHWAECHE: f64 = 0.95;

/// Right multiple choice answers before a card comes without options, unless `lernzeit.json`
/// says otherwise.
pub const MC_RICHTIG_STANDARD: u32 = 2;

/// Target retention of a card, topic or task: the highest of `wichtigkeit` (the rate of its
/// importance, `stufen::Wichtigkeiten::rate`), [`ZIEL_PRUEFUNG`] when its exam is `tage_bis` days
/// away or less, and [`ZIEL_SCHWAECHE`] for a topic with an open weakness (24. 11.).
pub fn ziel_behaltensrate(wichtigkeit: f64, tage_bis: Option<i64>, schwach: bool) -> f64 {
    let mut ziel = if wichtigkeit.is_finite() {
        wichtigkeit.clamp(fsrs::ZIEL_MIN, fsrs::ZIEL_MAX)
    } else {
        ZIEL_STANDARD
    };
    if tage_bis.is_some_and(|t| (0..=PRUEFUNGSNAEHE_TAGE).contains(&t)) {
        ziel = ziel.max(ZIEL_PRUEFUNG);
    }
    if schwach {
        ziel = ziel.max(ZIEL_SCHWAECHE);
    }
    ziel
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenArt.ts"))]
pub enum KartenArt {
    Formel,
    Begriff,
    Groessenordnung,
    Verwechslung,
    Mc,
}

/// One answer option of a multiple choice card.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenOption.ts"))]
pub struct KartenOption {
    /// Position in the file; this is what the log stores, the order on screen changes daily.
    pub index: usize,
    pub text: String,
}

/// A card as the app shows it. Texts are Markdown with `$…$`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Karte.ts"))]
pub struct Karte {
    /// `karte` in the log: the node ID, the file ID or `v-<id>-<id>` for a pair.
    pub id: String,
    pub art: KartenArt,
    /// A question, never the answer: see `vorderseite`.
    pub frage: String,
    /// What else to do with the question, one short line. May be empty.
    pub auftrag: String,
    pub antwort: String,
    pub gueltig_wenn: Option<String>,
    pub grenzfaelle: Vec<String>,
    pub fallen: Vec<String>,
    /// In the order shown today; empty unless multiple choice.
    pub optionen: Vec<KartenOption>,
    /// Indices into the file order (`KartenOption::index`).
    pub richtig: Vec<usize>,
    /// Own keywords come first, then the options (PLAN §4).
    pub stichworte_zuerst: bool,
    /// The card also exists as multiple choice and has left it behind: now from memory.
    pub ohne_optionen: bool,
    pub thema_titel: Option<String>,
    pub quelle: Option<String>,
    /// The equation with one side hidden, as `$$…$$`: today the card comes as cloze. It stands
    /// under the question; the back stays the same.
    pub luecke: Option<String>,
    /// The topic the card stands under, for „Verstehe ich nicht“ (its learning path).
    pub thema: Option<String>,
    /// Today the card asks for the answer typed in; the core compares it (`eintippen_bewerten`).
    pub eintippen: bool,
    /// Fields hidden on a picture (`bild_verdeckung`); only a valid one, else left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bild_verdeckung: Option<bild_verdeckung::BildVerdeckung>,
    /// Checkpoints (idea-units) parsed from the back text when at least two exist.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub pruefpunkte: Option<Vec<Rueckseitenpunkt>>,
}

/// Is recognizing enough, or does the learner have to produce it? `tiefe` in the frontmatter of
/// a card file or node (`docs/format/karten.md`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Tiefe {
    Erkennen,
    Koennen,
}

const TIEFE_ERKENNEN: &str = "erkennen";
const TIEFE_KOENNEN: &str = "koennen";
const BLOCK_MC: &str = "mc";
const BLOCK_ANTWORT: &str = "antwort";

/// The multiple choice form of a card. `frage` may be empty in a `:::mc` block: the question of
/// the card stays then.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct McFassung {
    frage: String,
    optionen: Vec<String>,
    richtig: Vec<usize>,
    erklaerung: String,
}

/// Checks the options of a question; the error says what is wrong.
fn pruefe_optionen(optionen: Vec<(bool, String)>) -> std::result::Result<McFassung, String> {
    if optionen.len() < 2 {
        return Err("weniger als 2 Optionen".into());
    }
    if optionen.iter().any(|(_, t)| t.is_empty()) {
        return Err("leere Option".into());
    }
    let richtig: Vec<usize> = optionen
        .iter()
        .enumerate()
        .filter_map(|(i, (r, _))| r.then_some(i))
        .collect();
    if richtig.is_empty() {
        return Err("keine richtige Option angekreuzt".into());
    }
    Ok(McFassung {
        frage: String::new(),
        optionen: optionen.into_iter().map(|(_, t)| t).collect(),
        richtig,
        erklaerung: String::new(),
    })
}

/// The `:::mc` block of a card that is no `art: mc`; `None` without one.
fn mc_block(body: &str) -> std::result::Result<Option<McFassung>, String> {
    let Some(text) = block(body, BLOCK_MC) else {
        return Ok(None);
    };
    let (frage, optionen) = frage_und_optionen(&text);
    Ok(Some(McFassung {
        frage,
        ..pruefe_optionen(optionen)?
    }))
}

/// The multiple choice form of a card file or node, whichever way it holds one. A broken block
/// counts as none: `lern pruefe` reports it, and the card stays a plain one.
fn mc_fassung(doc: &Document) -> Option<McFassung> {
    match datei_lesen_art(doc) {
        Some(Ok(DateiInhalt::Mc {
            frage,
            optionen,
            richtig,
            erklaerung,
        })) => Some(McFassung {
            frage,
            optionen,
            richtig,
            erklaerung,
        }),
        _ => mc_block(&doc.body).ok().flatten(),
    }
}

/// `datei_lesen` for documents that are card files; nodes have an `art` of their own.
fn datei_lesen_art(doc: &Document) -> Option<std::result::Result<DateiInhalt, String>> {
    (doc.get_str("typ") == Some(Typ::Karte.as_str())).then(|| datei_lesen(doc))
}

/// `tiefe` as written; an unknown value is an error for `lern pruefe`.
fn tiefe_gelesen(doc: &Document) -> std::result::Result<Option<Tiefe>, String> {
    match doc.get_str("tiefe").map(str::trim) {
        None => Ok(None),
        Some(TIEFE_ERKENNEN) => Ok(Some(Tiefe::Erkennen)),
        Some(TIEFE_KOENNEN) => Ok(Some(Tiefe::Koennen)),
        Some(t) => Err(format!("unbekannte tiefe {t:?}")),
    }
}

/// Multiple choice files without `tiefe` keep what they always were; everything else has to be
/// produced. So every existing file means what it meant before.
fn tiefe(doc: &Document) -> Tiefe {
    let standard = if doc.get_str("art") == Some(ART_MC) {
        Tiefe::Erkennen
    } else {
        Tiefe::Koennen
    };
    tiefe_gelesen(doc).ok().flatten().unwrap_or(standard)
}

/// Where a card that has both forms stands, replayed from `reviews/`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct TiefenStand {
    /// Past multiple choice: it comes as a plain question.
    frei: bool,
    /// Right multiple choice answers in a row.
    serie: u32,
    /// Past the cloze: a cloze with Good or a plain question with Hard or better.
    luecke: bool,
    /// Past the plain question: it came with Good, so a marked card is typed in now.
    tippen: bool,
}

/// The form a card comes in today.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Form {
    Mc,
    Luecke,
    Normal,
    Eintippen,
}

/// What a card file or node offers besides the plain question.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct Formen {
    mc: bool,
    luecke: bool,
    eintippen: bool,
}

fn formen_von(doc: &Document) -> Formen {
    Formen {
        mc: mc_fassung(doc).is_some(),
        luecke: luecke_von(doc).is_some(),
        eintippen: !eintippen_von(doc).is_empty(),
    }
}

/// Multiple choice first (for `erkennen` always), then the cloze if the formula has one, then
/// the plain question, last typing it in for a marked card (`docs/format/karten.md`,
/// "Lückentext" and "Eintippen").
fn faellige_form(f: Formen, tiefe: Tiefe, s: TiefenStand) -> Form {
    if f.mc && (tiefe == Tiefe::Erkennen || !s.frei) {
        Form::Mc
    } else if f.luecke && tiefe == Tiefe::Koennen && !s.luecke {
        Form::Luecke
    } else if f.eintippen && s.tippen {
        Form::Eintippen
    } else {
        Form::Normal
    }
}

/// One valid `review` line as (card, grade, day). Lines that make no sense are left out: one bad
/// line of a device must not take the state of a card down.
fn review_von(e: &Event) -> Option<(&str, u8, NaiveDate)> {
    if e.get("art").and_then(Value::as_str) != Some("review") {
        return None;
    }
    let karte = e
        .get("karte")
        .and_then(Value::as_str)
        .filter(|k| !k.is_empty())?;
    let note = e
        .get("note")
        .and_then(Value::as_u64)
        .and_then(|n| u8::try_from(n).ok())
        .filter(|n| (1..=4).contains(n))?;
    let tag = e
        .get("t")
        .and_then(Value::as_str)
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())?
        .date_naive();
    Some((karte, note, tag))
}

/// The form of every reviewed card after these reviews. A multiple choice answer is the line
/// with `gewaehlt` or `richtig`, everything else was a plain question.
/// - Multiple choice: Good counts up. Anything less starts over, and a lucky pick after "Weiß
///   ich nicht" is less. At `noetig` in a row the card is free.
/// - Cloze (`form: luecke`): Good is past it, anything less stays there.
/// - Plain question: "Wusste ich nicht" goes back to the start. Anything else shows the
///   answer was there, also for a card that only got its multiple choice form later on. Good
///   opens typing it in.
/// - Typed in (`form: eintippen`): wrong goes back one stage, to the plain question.
pub(crate) fn tiefen_stand(events: &[Event], noetig: u32) -> BTreeMap<String, TiefenStand> {
    let mut stand: BTreeMap<String, TiefenStand> = BTreeMap::new();
    for e in events {
        let Some((karte, note, _)) = review_von(e) else {
            continue;
        };
        let mc = e.contains_key("gewaehlt") || e.contains_key("richtig");
        let form = e.get("form").and_then(Value::as_str);
        let luecke = form == Some(FORM_LUECKE);
        let s = stand.entry(karte.to_string()).or_default();
        if form == Some(FORM_EINTIPPEN) && !mc {
            s.tippen = note >= GOOD;
            continue;
        }
        match (mc, luecke, note >= GOOD, note == AGAIN) {
            (true, _, true, _) => {
                s.serie = s.serie.saturating_add(1);
                s.frei |= s.serie >= noetig;
            }
            (false, true, gut, _) => {
                s.frei = true;
                s.serie = 0;
                s.luecke |= gut;
            }
            (false, false, gut, false) => {
                s.frei = true;
                s.serie = 0;
                s.luecke = true;
                s.tippen = gut;
            }
            _ => *s = TiefenStand::default(),
        }
    }
    stand
}

/// The equation of a formula with one side hidden (`docs/format/karten.md`, "Lückentext"): the
/// longer side (without blanks) becomes the gap, the right one on a tie. `None` unless there is
/// exactly one `=` outside brackets with text on both sides, and none for an environment
/// (`\begin{…}`), whose `\begin` or `\end` the gap would swallow.
fn luecke(formel: &str) -> Option<String> {
    const GAP: &str = r"\boxed{\;?\;}";
    let f = formel.trim().trim_matches('$').trim();
    if f.contains(r"\begin{") {
        return None;
    }
    let mut tiefe = 0i32;
    let mut gleich = Vec::new();
    for (i, c) in f.char_indices() {
        match c {
            '{' | '(' | '[' => tiefe += 1,
            '}' | ')' | ']' => tiefe -= 1,
            '=' if tiefe == 0 => gleich.push(i),
            _ => {}
        }
    }
    let [i] = gleich[..] else { return None };
    let (links, rechts) = (f[..i].trim(), f[i + 1..].trim());
    let laenge = |s: &str| s.chars().filter(|c| !c.is_whitespace()).count();
    match (laenge(links), laenge(rechts)) {
        (0, _) | (_, 0) => None,
        (l, r) if l > r => Some(format!("$${GAP} = {rechts}$$")),
        _ => Some(format!("$${links} = {GAP}$$")),
    }
}

/// The first `$$…$$` of a text, the formula of a node.
fn erste_formel(text: &str) -> Option<&str> {
    let (_, rest) = text.split_once("$$")?;
    Some(rest.split_once("$$")?.0)
}

/// The cloze of a formula card or node, if its formula has one.
fn luecke_von(doc: &Document) -> Option<String> {
    match datei_lesen_art(doc) {
        Some(Ok(DateiInhalt::Formel { formel, .. })) => luecke(&formel),
        Some(_) => None,
        None if knoten_art(doc.get_str("art")) == Some(KartenArt::Formel) => {
            luecke(erste_formel(&ohne_block(&doc.body, BLOCK_MC))?)
        }
        None => None,
    }
}

/// A card file, read and checked. `fallen` files hold notes about a topic and are no card.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum DateiInhalt {
    Mc {
        frage: String,
        optionen: Vec<String>,
        richtig: Vec<usize>,
        erklaerung: String,
    },
    Formel {
        name: String,
        formel: String,
    },
    Fallen(Vec<String>),
    /// No quick card: the chain on the whiteboard asks it (0.8.5, K4).
    Variante(Variante),
}

/// A changed version of a task (`docs/format/karten.md`, "Varianten"). The core checks the form,
/// not the physics: that is what "Karte ist schlecht" is for.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Variante {
    pub id: String,
    pub thema: Option<String>,
    /// The task it came from: a lesson ID or `<exam id>#<nr>`.
    pub bezug: String,
    pub aenderung: Aenderung,
    /// 1 easier than the task, 2 like it, 3 harder.
    pub niveau: u8,
    pub frage: String,
    /// The start "Wie fängst du an?" asks for.
    pub ansatz: String,
    pub loesung: Option<String>,
}

/// `niveau` of a variant without a valid one: like its task.
const NIVEAU_STANDARD: u8 = 2;

fn variante_lesen(doc: &Document) -> std::result::Result<Variante, String> {
    let bezug = text(doc, "bezug").ok_or("bezug fehlt")?;
    let aenderung = text(doc, "aenderung").ok_or("aenderung fehlt")?;
    let aenderung = serde_json::from_value(json!(aenderung))
        .map_err(|_| format!("unbekannte aenderung {aenderung:?}"))?;
    let voll = |name: &str| block(&doc.body, name).filter(|t| !t.is_empty());
    Ok(Variante {
        id: doc.get_str("id").unwrap_or_default().to_string(),
        thema: text(doc, "thema"),
        bezug,
        aenderung,
        niveau: doc
            .meta
            .get("niveau")
            .and_then(Yaml::as_u64)
            .filter(|n| (1..=3).contains(n))
            .map_or(NIVEAU_STANDARD, |n| n as u8),
        frage: voll("frage").ok_or("Variante ohne Frage")?,
        ansatz: voll("ansatz").ok_or("Variante ohne Ansatz")?,
        loesung: voll("loesung"),
    })
}

/// Lines between `:::<name>` and the closing `:::`.
fn block(body: &str, name: &str) -> Option<String> {
    let mut zeilen = body
        .lines()
        .skip_while(|z| z.trim_end() != format!(":::{name}"));
    zeilen.next()?;
    let mut out = Vec::new();
    for z in zeilen {
        if z.trim_end() == ":::" {
            return Some(out.join("\n").trim().to_string());
        }
        out.push(z);
    }
    None
}

/// Splits `:::frage` into the question and its task list, as in a lesson.
fn frage_und_optionen(text: &str) -> (String, Vec<(bool, String)>) {
    let mut frage = Vec::new();
    let mut optionen: Vec<(bool, String)> = Vec::new();
    for z in text.lines() {
        let z = z.trim_end();
        let option = [("- [ ] ", false), ("- [x] ", true), ("- [X] ", true)]
            .into_iter()
            .find_map(|(p, r)| z.strip_prefix(p).map(|t| (r, t.trim().to_string())));
        match (option, optionen.last_mut()) {
            (Some(o), _) => optionen.push(o),
            (None, Some(letzte)) if !z.trim().is_empty() => {
                letzte.1.push(' ');
                letzte.1.push_str(z.trim());
            }
            (None, Some(_)) => {}
            (None, None) => frage.push(z),
        }
    }
    (frage.join("\n").trim().to_string(), optionen)
}

/// Reads a card file; the error says what is wrong with it.
pub(crate) fn datei_lesen(doc: &Document) -> std::result::Result<DateiInhalt, String> {
    match doc.get_str("art") {
        Some(ART_MC) => {
            let f = block(&doc.body, "frage").ok_or("kein Block :::frage")?;
            let (frage, optionen) = frage_und_optionen(&f);
            if frage.is_empty() {
                return Err("Frage ohne Text".into());
            }
            let geprueft = pruefe_optionen(optionen)?;
            Ok(DateiInhalt::Mc {
                frage,
                optionen: geprueft.optionen,
                richtig: geprueft.richtig,
                erklaerung: block(&doc.body, "loesung").unwrap_or_default(),
            })
        }
        Some(ART_FORMEL) => {
            let name = block(&doc.body, "frage").ok_or("kein Block :::frage")?;
            let formel = block(&doc.body, "loesung").ok_or("kein Block :::loesung")?;
            if name.is_empty() || formel.is_empty() {
                return Err("Formelkarte ohne Text".into());
            }
            Ok(DateiInhalt::Formel { name, formel })
        }
        Some(ART_FALLEN) => {
            let fallen: Vec<String> = doc
                .body
                .lines()
                .filter_map(|z| z.strip_prefix("- "))
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect();
            if fallen.is_empty() {
                return Err("keine Falle in der Liste".into());
            }
            Ok(DateiInhalt::Fallen(fallen))
        }
        Some(ART_VARIANTE) => variante_lesen(doc).map(DateiInhalt::Variante),
        Some(a) => Err(format!("unbekannte art {a:?}")),
        None => Err("art fehlt".into()),
    }
}

fn liste(doc: &Document, key: &str) -> Vec<String> {
    match doc.meta.get(key) {
        Some(Yaml::Sequence(s)) => s
            .iter()
            .filter_map(Yaml::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

fn knoten_art(art: Option<&str>) -> Option<KartenArt> {
    match art {
        Some("formel") => Some(KartenArt::Formel),
        Some("begriff") => Some(KartenArt::Begriff),
        Some("groessenordnung") => Some(KartenArt::Groessenordnung),
        _ => None,
    }
}

/// What the card system needs to know about a topic and a subject.
#[derive(Debug, Clone, Default)]
struct ThemaLage {
    titel: Option<String>,
    /// A known topic: its cards may come, at every stage (24. 11.).
    frei: bool,
    rang: usize,
    /// Of a field outside university: its cards get what university leaves over.
    gebiet: bool,
}

#[derive(Default)]
struct Umfeld {
    themen: BTreeMap<String, ThemaLage>,
    /// Days until the exam of a subject.
    tage_bis: BTreeMap<String, Option<i64>>,
    /// Traps of a topic from `fallen` card files.
    fallen: BTreeMap<String, Vec<String>>,
    /// Topics with an open weakness (`steuerung`): their cards move up and come sooner.
    schwach: BTreeSet<String>,
    /// Which form the cards with two forms are in.
    tiefe: BTreeMap<String, TiefenStand>,
    /// Importance of the topics, for the target retention.
    wichtigkeiten: stufen::Wichtigkeiten,
    /// Paused subjects (0.8.20, D2): their cards rest and come spread after resuming.
    pausen: BTreeMap<Id, Vec<pause::Pause>>,
    /// The round on the way: only multiple choice, without own keywords first.
    nur_mc: bool,
}

impl Umfeld {
    fn laden(vault: &Vault, heute: NaiveDate) -> Result<Umfeld> {
        let mut u = Umfeld::default();
        let mut rang = 0;
        // The overview is the one place that knows the topics in their order.
        let faecher = uebersicht::faecher(vault, heute)?.faecher;
        // A field stands back only next to university; on its own it is all there is.
        let uni = faecher.iter().any(|f| !f.gebiet);
        for fach in faecher {
            u.tage_bis.insert(fach.id, fach.tage_bis);
            for t in fach.themen {
                u.themen.insert(
                    t.id,
                    ThemaLage {
                        titel: Some(t.titel),
                        frei: true,
                        rang,
                        gebiet: uni && fach.gebiet,
                    },
                );
                rang += 1;
            }
        }
        Ok(u)
    }

    fn thema(&self, id: Option<&str>) -> ThemaLage {
        id.and_then(|t| self.themen.get(t))
            .cloned()
            .unwrap_or(ThemaLage {
                rang: usize::MAX,
                ..ThemaLage::default()
            })
    }

    /// The topic a node is shown under: a free one if there is any, so a node shared by two
    /// topics counts as known once either of them is done.
    fn knoten_thema<'a>(&self, themen: &'a [String]) -> Option<&'a str> {
        let frei = themen.iter().find(|t| self.thema(Some(t)).frei);
        frei.or_else(|| themen.iter().find(|t| self.themen.contains_key(*t)))
            .map(String::as_str)
    }

    fn fallen_oder(&self, eigene: Vec<String>, thema: Option<&str>) -> Vec<String> {
        let mut f = eigene;
        if f.is_empty() {
            f = thema
                .and_then(|t| self.fallen.get(t))
                .cloned()
                .unwrap_or_default();
        }
        f.truncate(MAX_FALLEN);
        f
    }

    fn ziel(&self, fach: Option<&str>, schwach: bool, wichtigkeit: f64) -> f64 {
        let tage_bis = fach.and_then(|f| self.tage_bis.get(f)).copied().flatten();
        ziel_behaltensrate(wichtigkeit, tage_bis, schwach)
    }

    fn ist_schwach(&self, themen: &[String]) -> bool {
        themen.iter().any(|t| self.schwach.contains(t))
    }

    /// Puts the card of `doc` into the form that is due.
    fn in_form(&self, mut karte: Karte, doc: &Document, heute: NaiveDate) -> Karte {
        karte.bild_verdeckung = bild_verdeckung::von(doc);
        karte.pruefpunkte = pruefpunkte_fuer_karte(&karte.antwort);
        let mc = mc_fassung(doc);
        let luecke = luecke_von(doc);
        let stand = self.tiefe.get(&karte.id).copied().unwrap_or_default();
        // On the way (`nur_mc`) every card with a multiple choice form comes as one.
        let form = if self.nur_mc && mc.is_some() {
            Form::Mc
        } else {
            faellige_form(formen_von(doc), tiefe(doc), stand)
        };
        let mc = match (form, mc) {
            (Form::Mc, Some(mc)) => mc,
            (Form::Luecke, _) => {
                karte.luecke = luecke;
                return karte;
            }
            (Form::Eintippen, _) => {
                karte.eintippen = true;
                return karte;
            }
            (_, mc) => {
                karte.ohne_optionen = mc.is_some();
                return karte;
            }
        };
        // A new order each day, so the place of the right answer cannot be remembered.
        karte.optionen = frage::reihenfolge(&format!("{}:{heute}", karte.id), mc.optionen.len())
            .into_iter()
            .map(|index| KartenOption {
                index,
                text: mc.optionen[index].clone(),
            })
            .collect();
        karte.richtig = mc.richtig;
        if !self.nur_mc {
            karte.stichworte_zuerst = true;
            karte.auftrag = AUFTRAG_MC.to_string();
        }
        if !mc.frage.is_empty() {
            karte.frage = mc.frage;
        }
        // After the options a multiple choice file shows its explanation and nothing else.
        if karte.art == KartenArt::Mc || !mc.erklaerung.is_empty() {
            karte.antwort = mc.erklaerung;
            karte.pruefpunkte = pruefpunkte_fuer_karte(&karte.antwort);
        }
        karte
    }
}

fn pruefpunkte_fuer_karte(antwort: &str) -> Option<Vec<Rueckseitenpunkt>> {
    let punkte = pruefpunkte_aus_text(antwort);
    (punkte.len() >= 2).then_some(punkte)
}

/// What a multiple choice card asks for before the options.
const AUFTRAG_MC: &str = "Erst eigene Stichworte, dann die Optionen";

/// A card with what scheduling needs. `klasse` orders new cards: the confirmed nodes first.
#[derive(Debug, Clone)]
struct Eintrag {
    karte: Karte,
    fach: Option<String>,
    klasse: u8,
    thema_rang: usize,
    /// A card without a known topic is never asked.
    gesperrt: bool,
    /// Its topic has an open weakness.
    schwach: bool,
    /// Rate of the most important of its topics.
    wichtigkeit: f64,
    /// The topic it stands under; a card without one can never be free.
    thema: Option<String>,
    /// Of a field outside university.
    gebiet: bool,
    /// Changed in the app, the import leaves it alone.
    bearbeitet: bool,
}

/// A multiple choice card with what a test needs to know about it.
#[derive(Debug, Clone)]
pub(crate) struct McKarte {
    pub karte: Karte,
    pub thema: Option<String>,
    pub gesperrt: bool,
    pub schwach: bool,
}

fn knoten_eintraege(knoten: &[Objekt], u: &Umfeld, heute: NaiveDate) -> Vec<Eintrag> {
    let mut out = Vec::new();
    for o in knoten {
        let Some(id) = o.id() else { continue };
        let doc = &o.doc;
        let Some(art) = knoten_art(doc.get_str("art")) else {
            continue;
        };
        let themen = liste(doc, "themen");
        let thema = u.knoten_thema(&themen);
        let lage = u.thema(thema);
        let aussage = text(doc, "aussage").unwrap_or_default();
        // A `:::mc` block is the other form of the card, it does not belong on its back.
        let koerper = ohne_block(&doc.body, BLOCK_MC);
        let koerper = koerper.trim();
        let gueltig_wenn = text(doc, "gueltig_wenn");
        let (frage, auftrag, antwort) = match art {
            KartenArt::Begriff => (
                vorderseite::begriff(o.titel()),
                "",
                format!("{aussage}\n\n{koerper}"),
            ),
            KartenArt::Groessenordnung => (
                vorderseite::groessenordnung(o.titel()),
                "",
                format!("{aussage}\n\n{koerper}"),
            ),
            _ => (
                vorderseite::formel(o.titel(), lage.titel.as_deref()),
                // Only ask for what the back can answer.
                if gueltig_wenn.is_some() {
                    "Und wann gilt sie?"
                } else {
                    ""
                },
                if koerper.is_empty() {
                    aussage.clone()
                } else {
                    koerper.to_string()
                },
            ),
        };
        let karte = Karte {
            id: id.to_string(),
            art,
            frage,
            auftrag: auftrag.to_string(),
            antwort: antwort.trim().to_string(),
            gueltig_wenn,
            grenzfaelle: liste(doc, "grenzfaelle"),
            fallen: u.fallen_oder(liste(doc, "fallen"), thema),
            optionen: Vec::new(),
            richtig: Vec::new(),
            stichworte_zuerst: false,
            ohne_optionen: false,
            thema_titel: lage.titel,
            quelle: None,
            luecke: None,
            thema: thema.map(str::to_string),
            eintippen: false,
            bild_verdeckung: None,
            pruefpunkte: None,
        };
        out.push(Eintrag {
            karte: u.in_form(karte, doc, heute),
            fach: text(doc, "fach"),
            klasse: 0,
            thema_rang: lage.rang,
            gesperrt: !lage.frei,
            schwach: u.ist_schwach(&themen),
            wichtigkeit: u.wichtigkeiten.rate(&themen),
            thema: thema.map(str::to_string),
            gebiet: lage.gebiet,
            bearbeitet: false,
        });
    }
    out
}

/// One card per pair, whichever of the two nodes names the edge.
fn verwechslung_eintraege(knoten: &[Objekt], u: &Umfeld) -> Vec<Eintrag> {
    let gehirn = Gehirn::aus_objekten(knoten, &[]);
    let nach_id: BTreeMap<Id, &Objekt> = knoten.iter().filter_map(|o| Some((o.id()?, o))).collect();
    let mut paare = BTreeSet::new();
    for id in nach_id.keys() {
        for andere in gehirn.verwechselbar(*id) {
            paare.insert((*id.min(&andere), *id.max(&andere)));
        }
    }
    let mut out = Vec::new();
    for (a, b) in paare {
        let (Some(oa), Some(ob)) = (nach_id.get(&a), nach_id.get(&b)) else {
            continue;
        };
        let satz = |o: &Objekt| text(&o.doc, "aussage").unwrap_or_else(|| o.doc.body.trim().into());
        let themen = liste(&oa.doc, "themen");
        let thema = u.knoten_thema(&themen);
        let lage = u.thema(thema);
        // Telling two things apart needs both: one known side is not enough.
        let frei = |o: &Objekt| u.thema(u.knoten_thema(&liste(&o.doc, "themen"))).frei;
        let schwach = |o: &Objekt| u.ist_schwach(&liste(&o.doc, "themen"));
        let antwort = format!(
            "**{}:** {}\n\n**{}:** {}",
            oa.titel(),
            satz(oa),
            ob.titel(),
            satz(ob)
        );
        let pruefpunkte = pruefpunkte_fuer_karte(&antwort);
        out.push(Eintrag {
            karte: Karte {
                id: format!("v-{a}-{b}"),
                art: KartenArt::Verwechslung,
                frage: vorderseite::paar(oa.titel(), ob.titel()),
                auftrag: String::new(),
                antwort,
                gueltig_wenn: None,
                grenzfaelle: Vec::new(),
                fallen: u.fallen_oder(Vec::new(), thema),
                optionen: Vec::new(),
                richtig: Vec::new(),
                stichworte_zuerst: false,
                ohne_optionen: false,
                thema_titel: lage.titel,
                quelle: None,
                luecke: None,
                thema: thema.map(str::to_string),
                eintippen: false,
                bild_verdeckung: None,
                pruefpunkte,
            },
            fach: text(&oa.doc, "fach"),
            klasse: 1,
            thema_rang: lage.rang,
            gesperrt: !(frei(oa) && frei(ob)),
            schwach: schwach(oa) || schwach(ob),
            wichtigkeit: u
                .wichtigkeiten
                .rate([oa, ob].iter().flat_map(|o| liste(&o.doc, "themen"))),
            thema: thema.map(str::to_string),
            gebiet: lage.gebiet,
            bearbeitet: false,
        });
    }
    out
}

fn datei_eintrag(o: &Objekt, inhalt: DateiInhalt, u: &Umfeld, heute: NaiveDate) -> Option<Eintrag> {
    let id = o.id()?.to_string();
    let thema = text(&o.doc, "thema");
    let lage = u.thema(thema.as_deref());
    let (art, frage, antwort, klasse) = match inhalt {
        DateiInhalt::Mc {
            frage,
            optionen,
            richtig,
            erklaerung,
        } => (
            KartenArt::Mc,
            frage,
            mc_rueckseite(&o.doc.body, &optionen, &richtig, erklaerung),
            2,
        ),
        DateiInhalt::Formel { name, formel } => (
            KartenArt::Formel,
            vorderseite::formel_datei(&name, lage.titel.as_deref()),
            formel,
            3,
        ),
        DateiInhalt::Fallen(_) | DateiInhalt::Variante(_) => return None,
    };
    let karte = Karte {
        id,
        art,
        frage,
        auftrag: String::new(),
        antwort,
        gueltig_wenn: None,
        grenzfaelle: Vec::new(),
        fallen: u.fallen_oder(Vec::new(), thema.as_deref()),
        stichworte_zuerst: false,
        ohne_optionen: false,
        optionen: Vec::new(),
        richtig: Vec::new(),
        thema_titel: lage.titel,
        quelle: text(&o.doc, "quelle"),
        luecke: None,
        thema: thema.clone(),
        eintippen: false,
        bild_verdeckung: None,
        pruefpunkte: None,
    };
    let schwach = thema.as_ref().is_some_and(|t| u.schwach.contains(t));
    Some(Eintrag {
        karte: u.in_form(karte, &o.doc, heute),
        fach: text(&o.doc, "fach"),
        klasse,
        thema_rang: lage.rang,
        gesperrt: !lage.frei,
        schwach,
        wichtigkeit: u.wichtigkeiten.rate(thema.as_deref()),
        thema,
        gebiet: lage.gebiet,
        bearbeitet: bearbeitet(&o.doc),
    })
}

/// The back of a multiple choice card asked without options: the `:::antwort` block, otherwise
/// the right options and the explanation.
fn mc_rueckseite(body: &str, optionen: &[String], richtig: &[usize], erklaerung: String) -> String {
    if let Some(a) = block(body, BLOCK_ANTWORT).filter(|a| !a.is_empty()) {
        return a;
    }
    let richtige: Vec<String> = richtig
        .iter()
        .filter_map(|i| optionen.get(*i))
        .map(|o| format!("- {o}"))
        .collect();
    let mut teile = vec![richtige.join("\n")];
    if !erklaerung.is_empty() {
        teile.push(erklaerung);
    }
    teile.join("\n\n")
}

/// `body` without the block `:::<name>`.
fn ohne_block(body: &str, name: &str) -> String {
    let mut out = Vec::new();
    let mut drin = false;
    for z in body.lines() {
        if !drin && z.trim_end() == format!(":::{name}") {
            drin = true;
        } else if drin {
            drin = z.trim_end() != ":::";
        } else {
            out.push(z);
        }
    }
    out.join("\n")
}

/// The blocks of a card file that only the learner writes (the other form of the card). The
/// import rewrites the file from its export, these have to survive that.
pub(crate) fn eigene_bloecke(doc: &Document) -> Vec<String> {
    let art = doc.get_str("art");
    [BLOCK_MC, BLOCK_ANTWORT]
        .into_iter()
        .filter(|n| !(art == Some(ART_MC) && *n == BLOCK_MC))
        .filter_map(|n| Some(format!(":::{n}\n{}\n:::", block(&doc.body, n)?)))
        .collect()
}

/// An imported card the export no longer has: kept with its history, never asked.
pub(crate) fn verwaist(doc: &Document) -> bool {
    doc.meta
        .get("verwaist")
        .and_then(serde_yaml::Value::as_bool)
        == Some(true)
}

/// An imported card changed in the app: from now on it is the learner's, the import leaves it
/// where it is (`docs/format/karten.md`).
pub(crate) fn bearbeitet(doc: &Document) -> bool {
    doc.meta
        .get(FELD_BEARBEITET)
        .and_then(serde_yaml::Value::as_bool)
        == Some(true)
}

/// All cards of the vault with the state of their topics.
fn alle_eintraege(vault: &Vault, heute: NaiveDate) -> Result<(Vec<Eintrag>, Umfeld)> {
    eintraege_in(vault, heute, false)
}

fn eintraege_in(vault: &Vault, heute: NaiveDate, nur_mc: bool) -> Result<(Vec<Eintrag>, Umfeld)> {
    // An extra signal: if it cannot be computed, the cards simply keep their plain order.
    let schwach = steuerung::schwache_themen(vault, heute).unwrap_or_default();
    eintraege_mit(vault, heute, schwach, nur_mc)
}

/// [`alle_eintraege`] for a caller that knows the weak topics already.
fn eintraege_mit(
    vault: &Vault,
    heute: NaiveDate,
    schwach: BTreeSet<String>,
    nur_mc: bool,
) -> Result<(Vec<Eintrag>, Umfeld)> {
    let mut u = Umfeld::laden(vault, heute)?;
    u.nur_mc = nur_mc;
    let protokoll = reviews(vault)?;
    // Replayed on every read, so a changed setting acts at once.
    u.tiefe = tiefen_stand(
        &protokoll.events,
        lernzeit::karten_grenzen(vault).mc_richtig,
    );
    let schlecht = schlechte(&protokoll.events);
    u.schwach = schwach;
    u.wichtigkeiten = stufen::laden(vault, heute)?;
    u.pausen = pause::pausen(vault)?;
    let (dateien, _) = objekte::list(vault, Typ::Karte)?;
    let mut gelesen = Vec::new();
    for o in dateien.iter().filter(|o| !verwaist(&o.doc)) {
        // A broken file is reported by `lern pruefe`; it must not hide the other cards.
        match datei_lesen(&o.doc) {
            Ok(DateiInhalt::Fallen(f)) => {
                if let Some(t) = text(&o.doc, "thema") {
                    u.fallen.entry(t).or_default().extend(f);
                }
            }
            Ok(inhalt) => gelesen.push((o, inhalt)),
            Err(_) => {}
        }
    }
    let (knoten, _) = objekte::list(vault, Typ::Knoten)?;
    let mut out = knoten_eintraege(&knoten, &u, heute);
    out.extend(verwechslung_eintraege(&knoten, &u));
    out.extend(
        gelesen
            .into_iter()
            .filter_map(|(o, inhalt)| datei_eintrag(o, inhalt, &u, heute)),
    );
    out.retain(|e| !schlecht.contains(&e.karte.id));
    Ok((out, u))
}

/// The cards marked bad (`karte_schlecht`): they never come again, wherever cards are asked.
fn schlechte(events: &[Event]) -> BTreeSet<String> {
    events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(KARTE_SCHLECHT))
        .filter_map(|e| e.get("karte").and_then(Value::as_str))
        .map(str::to_string)
        .collect()
}

/// Every readable variant that is not marked bad, for the chain (0.8.5, K4).
pub fn varianten(vault: &Vault) -> Result<Vec<Variante>> {
    let schlecht = schlechte(&reviews(vault)?.events);
    let (dateien, _) = objekte::list(vault, Typ::Karte)?;
    Ok(dateien
        .iter()
        .filter_map(|o| match datei_lesen(&o.doc) {
            Ok(DateiInhalt::Variante(v)) if !schlecht.contains(&v.id) => Some(v),
            _ => None,
        })
        .collect())
}

/// "Karte ist schlecht": the card never comes again (`docs/format/karten.md`). Thumbs down at the
/// first sight also deletes its file, but only a card file without `herkunft`: nodes, pairs and
/// imported cards stay, the import would only write them again.
pub fn karte_schlecht(
    vault: &Vault,
    karte: &str,
    sitzung: Option<&str>,
    grund: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    if karte.trim().is_empty() {
        return Err(Error::Rejected("karte_schlecht without a card".into()));
    }
    let gesehen = reviews(vault)?
        .events
        .iter()
        .any(|e| review_von(e).is_some_and(|(k, _, _)| k == karte));
    let mut event = json!({"art": KARTE_SCHLECHT, "karte": karte});
    if let Some(s) = sitzung {
        event["sitzung"] = s.into();
    }
    if let Some(g) = grund.map(str::trim).filter(|g| !g.is_empty()) {
        event["grund"] = g.into();
    }
    // The line first: should deleting fail, the card is gone from every round all the same.
    anhaengen(vault, jetzt, event)?;
    if gesehen {
        return Ok(());
    }
    let datei = karte
        .parse()
        .ok()
        .and_then(|id| objekte::find(vault, id).ok()?);
    if let Some(o) = datei.filter(|o| {
        o.doc.get_str("typ") == Some(Typ::Karte.as_str()) && !o.doc.meta.contains_key("herkunft")
    }) {
        std::fs::remove_file(&o.path).map_err(crate::error::io(&o.path))?;
    }
    Ok(())
}

/// Every card that comes as multiple choice today, with its lock. Cards past that form stay out:
/// asking them with options again would undo what the log says about them.
pub(crate) fn mc_karten(vault: &Vault, heute: NaiveDate) -> Result<Vec<McKarte>> {
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    Ok(eintraege
        .into_iter()
        .filter(|e| !e.karte.optionen.is_empty())
        .map(|e| McKarte {
            karte: e.karte,
            thema: e.thema,
            gesperrt: e.gesperrt,
            schwach: e.schwach,
        })
        .collect())
}

/// The IDs of every card that is not free yet, nodes among them. What keeps a card from the round
/// keeps it from the tutor as well.
pub fn gesperrte(vault: &Vault, heute: NaiveDate) -> Result<BTreeSet<String>> {
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    Ok(eintraege
        .into_iter()
        .filter(|e| e.gesperrt)
        .map(|e| e.karte.id)
        .collect())
}

/// Every card, locked or not: a placement test asks before the topic is learned.
pub(crate) fn alle_karten(vault: &Vault, heute: NaiveDate) -> Result<Vec<Karte>> {
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    Ok(eintraege.into_iter().map(|e| e.karte).collect())
}

/// The front of every card, locked or not.
#[cfg(test)]
pub(crate) fn alle_fragen(vault: &Vault, heute: NaiveDate) -> Result<Vec<String>> {
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    Ok(eintraege.into_iter().map(|e| e.karte.frage).collect())
}

/// FSRS state of one card, computed from the log.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct KartenStand {
    pub gedaechtnis: Gedaechtnis,
    /// Calendar day of the first and of the last review, each in the offset of its event.
    pub erste: NaiveDate,
    pub letzte: NaiveDate,
    pub letzte_note: u8,
    pub wiederholungen: u32,
}

impl KartenStand {
    /// The day the card is due at this target. A card just failed stays due today: it has
    /// to come back until it is recalled.
    pub fn faellig_am(&self, ziel: f64) -> NaiveDate {
        let tage = if self.letzte_note == AGAIN {
            0
        } else {
            fsrs::intervall_tage(self.gedaechtnis.stabilitaet, ziel)
        };
        self.letzte
            .checked_add_days(Days::new(tage.unsigned_abs()))
            .unwrap_or(NaiveDate::MAX)
    }
}

/// Indices of typed `AGAIN` reviews that were immediately followed by a `korrektur: true` review
/// for the same card in the same round (`eintippen_korrigieren`). Skipping them prevents a false
/// lapse from crashing FSRS stability.
fn korrigierte_indizes(events: &[Event]) -> BTreeSet<usize> {
    let mut letzte_falsch: BTreeMap<(&str, &str), usize> = BTreeMap::new();
    let mut ueberspringen = BTreeSet::new();
    for (i, e) in events.iter().enumerate() {
        let Some((karte, note, _)) = review_von(e) else {
            continue;
        };
        let Some(sitzung) = e.get("sitzung").and_then(Value::as_str) else {
            continue;
        };
        let key = (karte, sitzung);
        let eintippen = e.get("form").and_then(Value::as_str) == Some(FORM_EINTIPPEN);
        let korrektur = e.get("korrektur").and_then(Value::as_bool) == Some(true);
        if eintippen && korrektur && note >= GOOD {
            if let Some(alt) = letzte_falsch.remove(&key) {
                ueberspringen.insert(alt);
            }
        } else if eintippen && !korrektur && note == AGAIN {
            letzte_falsch.insert(key, i);
        } else {
            letzte_falsch.remove(&key);
        }
    }
    ueberspringen
}

/// Replays reviews, expected in time order as [`log::read_all`] gives them. Lines that make no
/// sense (no card, a grade outside 1 to 4, no valid time) are left out.
pub fn stand_berechnen(events: &[Event]) -> BTreeMap<String, KartenStand> {
    let ueberspringen = korrigierte_indizes(events);
    let mut stand: BTreeMap<String, KartenStand> = BTreeMap::new();
    for (i, e) in events.iter().enumerate() {
        if ueberspringen.contains(&i) {
            continue;
        }
        let Some((karte, note, tag)) = review_von(e) else {
            continue;
        };
        stand
            .entry(karte.to_string())
            .and_modify(|s| {
                // Clocks of two devices may disagree by a day; time never runs backwards here.
                let tage = (tag - s.letzte).num_days().max(0);
                s.gedaechtnis = fsrs::weiter(s.gedaechtnis, tage, note);
                s.letzte = s.letzte.max(tag);
                s.letzte_note = note;
                s.wiederholungen = s.wiederholungen.saturating_add(1);
            })
            .or_insert(KartenStand {
                gedaechtnis: fsrs::erste(note),
                erste: tag,
                letzte: tag,
                letzte_note: note,
                wiederholungen: 1,
            });
    }
    stand
}

pub(crate) fn reviews(vault: &Vault) -> Result<std::sync::Arc<log::LogRead>> {
    zuruecksetzen::lesen(vault, LOG_DIR, Sicht::Lernstand)
}

/// Per topic (its ID) the last day any card of it was reviewed: the cards the app shows under the
/// topic, with the day of their last review (FX1, B5: a topic drilled with cards is not forgotten).
pub(crate) fn letzte_wiederholung_je_thema(
    vault: &Vault,
    heute: NaiveDate,
) -> Result<BTreeMap<String, NaiveDate>> {
    let stand = stand(vault)?;
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    let mut je_thema: BTreeMap<String, NaiveDate> = BTreeMap::new();
    for e in eintraege {
        let (Some(thema), Some(s)) = (e.karte.thema, stand.get(&e.karte.id)) else {
            continue;
        };
        let d = je_thema.entry(thema).or_insert(s.letzte);
        *d = (*d).max(s.letzte);
    }
    Ok(je_thema)
}

/// The state of every reviewed card, computed from `reviews/`.
pub fn stand(vault: &Vault) -> Result<BTreeMap<String, KartenStand>> {
    Ok(stand_berechnen(&reviews(vault)?.events))
}

/// A card that wants to be seen today.
#[derive(Debug, Clone)]
pub struct Faellig {
    pub karte: Karte,
    /// Never reviewed.
    pub neu: bool,
    /// Its topic has an open weakness: it comes first, and sooner.
    pub schwach: bool,
    /// Of a field outside university: it comes after everything else in the round.
    pub gebiet: bool,
    fach: Option<String>,
}

/// What is due on `heute`: due cards first (the most forgotten at the top), then new ones in
/// the order of the subject. No limits here, those belong to [`wiederholen_heute`]. Locked
/// cards are simply not there; a reviewed one keeps its history and comes back with its topic.
pub fn faellige_karten(vault: &Vault, heute: NaiveDate) -> Result<Vec<Faellig>> {
    let (eintraege, umfeld) = alle_eintraege(vault, heute)?;
    Ok(faellige(eintraege, &umfeld, &stand(vault)?, heute))
}

fn faellige(
    eintraege: Vec<Eintrag>,
    umfeld: &Umfeld,
    stand: &BTreeMap<String, KartenStand>,
    heute: NaiveDate,
) -> Vec<Faellig> {
    let mut alt: Vec<(f64, Faellig)> = Vec::new();
    let mut neu: Vec<(u8, usize, Faellig)> = Vec::new();
    for e in eintraege.into_iter().filter(|e| !e.gesperrt) {
        let fach_id = e.fach.as_deref().and_then(|f| f.parse().ok());
        if fach_id.is_some_and(|f| pause::pausiert(&umfeld.pausen, f, heute)) {
            continue;
        }
        let mut f = Faellig {
            neu: false,
            schwach: e.schwach,
            gebiet: e.gebiet,
            fach: e.fach,
            karte: e.karte,
        };
        match stand.get(&f.karte.id) {
            None => {
                f.neu = true;
                neu.push((e.klasse, e.thema_rang, f));
            }
            Some(s)
                if heute
                    >= nach_pause(
                        &umfeld.pausen,
                        fach_id,
                        &f.karte.id,
                        s.faellig_am(umfeld.ziel(f.fach.as_deref(), f.schwach, e.wichtigkeit)),
                    ) =>
            {
                let tage = (heute - s.letzte).num_days();
                alt.push((fsrs::abrufbarkeit(tage, s.gedaechtnis.stabilitaet), f));
            }
            Some(_) => {}
        }
    }
    // Weak topics first: the budget of a round cuts from the end.
    alt.sort_by(|a, b| {
        (b.1.schwach.cmp(&a.1.schwach))
            .then(a.0.total_cmp(&b.0))
            .then_with(|| a.1.karte.id.cmp(&b.1.karte.id))
    });
    neu.sort_by(|a, b| {
        (b.2.schwach.cmp(&a.2.schwach))
            .then((a.0, a.1).cmp(&(b.0, b.1)))
            .then_with(|| a.2.karte.id.cmp(&b.2.karte.id))
    });
    alt.into_iter()
        .map(|(_, f)| f)
        .chain(neu.into_iter().map(|(_, _, f)| f))
        .collect()
}

/// The day a card due on `faellig` comes: a card that came due before its subject was resumed
/// waits a few days, so what piled up in the pause spreads over [`VERTEILT_AUF_TAGE`] days.
/// shortcut: the day comes from the card ID (stable, roughly even), not from a fair split of the
/// pile; upgrade if the user sees lumpy days.
fn nach_pause(
    pausen: &BTreeMap<Id, Vec<pause::Pause>>,
    fach: Option<Id>,
    karte: &str,
    faellig: NaiveDate,
) -> NaiveDate {
    let Some(ende) = fach.and_then(|f| pausen.get(&f)).and_then(|ps| {
        ps.iter()
            .filter_map(|p| p.bis)
            .filter(|b| faellig < *b)
            .max()
    }) else {
        return faellig;
    };
    let slot = karte.bytes().map(usize::from).sum::<usize>() % VERTEILT_AUF_TAGE;
    ende.checked_add_days(Days::new(slot as u64))
        .unwrap_or(ende)
}

/// Whether cards of a weak topic are waiting today, in one subject or anywhere. The caller has
/// the picture of the weak topics at hand; working it out again would double every read of it.
pub(crate) fn schwache_faellig(
    vault: &Vault,
    heute: NaiveDate,
    fach: Option<&str>,
    schwach: BTreeSet<String>,
) -> Result<bool> {
    let (eintraege, umfeld) = eintraege_mit(vault, heute, schwach, false)?;
    Ok(faellige(eintraege, &umfeld, &stand(vault)?, heute)
        .iter()
        .any(|f| {
            f.schwach
                && match fach {
                    Some(i) => f.fach.as_deref() == Some(i),
                    None => !f.gebiet,
                }
        }))
}

/// Today's round: what "Heute" offers and the view plays.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wiederholen.ts"))]
pub struct Wiederholen {
    pub karten: Vec<Karte>,
    /// Rough time of `karten`, at least 1 if there are any.
    pub minuten: u32,
    /// Overload: no new cards today.
    pub neue_pausiert: bool,
    /// Due cards wait for the next days. A flag on purpose: the app never shows a number.
    pub rueckstand: bool,
    /// Cards wait for a known topic, so an empty round can say why. A flag as well.
    pub wartet_auf_stufe: bool,
}

fn sekunden(k: &Karte) -> u32 {
    if k.stichworte_zuerst {
        SEKUNDEN_STICHWORTE
    } else {
        SEKUNDEN_SCHNELL
    }
}

/// Picks today's cards. `budget_s` is the reviewing time left today, `grenze_erreicht` says the
/// daily limit is used up.
fn runde(
    faellig: Vec<Faellig>,
    budget_s: u32,
    grenze_erreicht: bool,
    neue_frei: usize,
) -> Wiederholen {
    // University first: fields neither fill the budget nor count as a backlog.
    let (gebiete, faellig): (Vec<Faellig>, Vec<Faellig>) =
        faellig.into_iter().partition(|f| f.gebiet);
    let (mut alt, neu): (Vec<Faellig>, Vec<Faellig>) = faellig.into_iter().partition(|f| !f.neu);
    let alt_s: u32 = alt
        .iter()
        .fold(0u32, |acc, f| acc.saturating_add(sekunden(&f.karte)));
    let ueberlast = grenze_erreicht || alt_s > budget_s;
    let alt_gesamt = alt.len();
    if ueberlast {
        // Never all at once, never nothing: a share of the backlog is always on offer.
        let mut summe = 0u32;
        let passt = alt
            .iter()
            .take_while(|f| {
                summe = summe.saturating_add(sekunden(&f.karte));
                summe <= budget_s
            })
            .count();
        alt.truncate(passt.max(alt_gesamt.div_ceil(VERTEILT_AUF_TAGE)));
    }
    let rueckstand = alt.len() < alt_gesamt;
    let mut karten: Vec<Karte> = alt.into_iter().map(|f| f.karte).collect();
    let mut summe: u32 = karten
        .iter()
        .fold(0u32, |acc, k| acc.saturating_add(sekunden(k)));
    let neue_pausiert = ueberlast && !neu.is_empty();
    if !ueberlast {
        let mut neue_frei = neue_frei;
        for f in neu.into_iter().chain(gebiete) {
            if f.neu && neue_frei == 0 {
                continue;
            }
            if summe.saturating_add(sekunden(&f.karte)) > budget_s {
                break;
            }
            neue_frei -= usize::from(f.neu);
            summe = summe.saturating_add(sekunden(&f.karte));
            karten.push(f.karte);
        }
    }
    Wiederholen {
        minuten: summe.div_ceil(60),
        karten,
        neue_pausiert,
        rueckstand,
        wartet_auf_stufe: false,
    }
}

/// Today's round under the daily limit: learning time already spent counts, and reviewing
/// counts as learning time. At the limit or with more due than fits, no new cards come and the
/// backlog spreads over the next days.
pub fn wiederholen_heute(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Wiederholen> {
    runde_mit(vault, jetzt, false)
}

/// The round on the way („nur MC“): only the due cards with a multiple choice form, each as one,
/// without own keywords first (`docs/format/karten.md`, "Nur MC").
pub fn wiederholen_unterwegs(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Wiederholen> {
    runde_mit(vault, jetzt, true)
}

fn runde_mit(vault: &Vault, jetzt: DateTime<FixedOffset>, nur_mc: bool) -> Result<Wiederholen> {
    let heute = jetzt.date_naive();
    // What is due depends on the logs, the objects and the day, not on the time of day: kept
    // for as long as none of them changes (PA12). The learning time below grows with the clock.
    let name = if nur_mc { "faellig-mc" } else { "faellig" };
    let fh = gemeinsam::gemerkt(vault, name, heute, || faellig_heute(vault, heute, nur_mc))?;
    let zeit = lernzeit::lernzeit_heute(vault, jetzt)?;
    let rest_min = zeit.grenze_min.map(|g| g.saturating_sub(zeit.minuten));
    let grenzen = lernzeit::karten_grenzen(vault);
    let budget_min = rest_min.map_or(grenzen.minuten, |r| r.min(grenzen.minuten));
    Ok(Wiederholen {
        wartet_auf_stufe: fh.wartet_auf_stufe,
        ..runde(
            fh.faellig.clone(),
            budget_min.saturating_mul(60),
            zeit.erreicht,
            (grenzen.neue as usize).saturating_sub(fh.neu_heute),
        )
    })
}

/// What [`runde_mit`] keeps between calls.
struct FaelligHeute {
    faellig: Vec<Faellig>,
    wartet_auf_stufe: bool,
    neu_heute: usize,
}

fn faellig_heute(vault: &Vault, heute: NaiveDate, nur_mc: bool) -> Result<FaelligHeute> {
    let (mut eintraege, umfeld) = eintraege_in(vault, heute, nur_mc)?;
    if nur_mc {
        eintraege.retain(|e| !e.karte.optionen.is_empty());
    }
    let wartet_auf_stufe = eintraege.iter().any(|e| e.gesperrt);
    let stand = stand(vault)?;
    let neu_heute = stand.values().filter(|s| s.erste == heute).count();
    Ok(FaelligHeute {
        faellig: faellige(eintraege, &umfeld, &stand, heute),
        wartet_auf_stufe,
        neu_heute,
    })
}

pub(crate) fn anhaengen(vault: &Vault, jetzt: DateTime<FixedOffset>, event: Value) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let Value::Object(mut event) = event else {
        unreachable!("event literals are objects");
    };
    event.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(LOG_DIR), &device, event)?;
    Ok(())
}

/// Opens a round and returns its ID. Start and end make the time of the first and the last card
/// count as learning time, which is measured between events.
pub fn sitzung_starten(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<String> {
    let sitzung = Id::new().to_string();
    anhaengen(
        vault,
        jetzt,
        json!({"art": "wiederholen_start", "sitzung": sitzung}),
    )?;
    Ok(sitzung)
}

/// Appends the review of a quick card. `note` is 1 to 4 (the app offers 1 to 3). A card that
/// came as cloze gets `form: luecke`, worked out here, not by the app. A card that went back to
/// multiple choice or cloze with this review comes back in that form, for the rest of the
/// round; the rule stays here, the app only swaps the card.
pub fn bewerten(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    note: u8,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<Karte>> {
    if !(1..=4).contains(&note) {
        return Err(Error::Rejected(format!("note must be 1 to 4, got {note}")));
    }
    if karte.trim().is_empty() {
        return Err(Error::Rejected("review without a card".into()));
    }
    let objekt = karte
        .parse()
        .ok()
        .and_then(|id| objekte::find(vault, id).ok()?);
    let formen = objekt.as_ref().map(|o| formen_von(&o.doc));
    let mut event = json!({
        "art": "review",
        "karte": karte,
        "note": note,
        "quelle": "karte",
        "hinweise": 0,
        "sitzung": sitzung,
    });
    if let (Some(o), Some(f @ Formen { luecke: true, .. })) = (&objekt, formen) {
        let stand = tiefen_stand(
            &reviews(vault)?.events,
            lernzeit::karten_grenzen(vault).mc_richtig,
        );
        let s = stand.get(karte).copied().unwrap_or_default();
        if faellige_form(f, tiefe(&o.doc), s) == Form::Luecke {
            event["form"] = FORM_LUECKE.into();
        }
    }
    anhaengen(vault, jetzt, event)?;
    // Reading every card is not for every failed one: most have no second form.
    if note != AGAIN || formen.is_none_or(|f| !f.mc && !f.luecke) {
        return Ok(None);
    }
    let (eintraege, _) = alle_eintraege(vault, jetzt.date_naive())?;
    Ok(eintraege
        .into_iter()
        .map(|e| e.karte)
        .find(|k| k.id == karte && (k.stichworte_zuerst || k.luecke.is_some())))
}

/// The answers a marked card takes typed in: `eintippen` in the frontmatter, one text or a list.
fn eintippen_von(doc: &Document) -> Vec<String> {
    match text(doc, "eintippen") {
        Some(t) => vec![t],
        None => liste(doc, "eintippen"),
    }
}

/// What does not count when comparing a typed answer (`docs/format/karten.md`, "Eintippen"):
/// case, every space, `$`, a full stop at the end; a comma is a decimal point. And how a formula
/// is written (K3): `\frac{1}{2}` and `\frac12` are `1/2`, `\cdot` and `·` are `*`, braces,
/// `\left`, `\right`, thin spaces and the backslash of a command (`\pi`) do not count.
fn getippt_normal(t: &str) -> String {
    let t = latex_schlicht(t);
    let t: String = t
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '$')
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            ',' => '.',
            '·' | '⋅' => '*',
            c => c,
        })
        .collect();
    t.strip_suffix('.').unwrap_or(&t).to_string()
}

/// The text with LaTeX writing made plain: `\frac{a}{b}` and `\frac12` as `a/b`, `\cdot` as `*`,
/// no braces, no `\left`, `\right`, no thin space, no backslash before a command.
fn latex_schlicht(t: &str) -> String {
    let mut t = t.replace("\\left", "").replace("\\right", "");
    for duenn in ["\\,", "\\;", "\\!", "\\:"] {
        t = t.replace(duenn, "");
    }
    t = t.replace("\\cdot", "*");
    // `\frac{a}{b}` (one level of braces, as it stands in a short answer) and `\frac12`.
    while let Some(i) = t.find("\\frac") {
        let rest = &t[i + 5..];
        let (zaehler, nenner, laenge) = if let Some(r) = rest.strip_prefix('{') {
            let Some(e1) = r.find('}') else { break };
            let Some(r2) = r[e1 + 1..].strip_prefix('{') else {
                break;
            };
            let Some(e2) = r2.find('}') else { break };
            (
                r[..e1].to_string(),
                r2[..e2].to_string(),
                1 + e1 + 1 + 1 + e2 + 1,
            )
        } else {
            let mut z = rest.chars();
            match (z.next(), z.next()) {
                (Some(a), Some(b)) if a.is_ascii_alphanumeric() && b.is_ascii_alphanumeric() => {
                    (a.to_string(), b.to_string(), 2)
                }
                _ => break,
            }
        };
        t = format!("{}{zaehler}/{nenner}{}", &t[..i], &t[i + 5 + laenge..]);
    }
    t.chars()
        .filter(|c| !matches!(c, '{' | '}' | '\\'))
        .collect()
}

/// Is the typed answer one of the answers of the card?
pub(crate) fn getippt_richtig(erwartet: &[String], eingabe: &str) -> bool {
    let e = getippt_normal(eingabe);
    !e.is_empty() && erwartet.iter().any(|a| getippt_normal(a) == e)
}

/// The result of a typed answer: right or wrong from the code, and what was expected.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Getippt.ts"))]
pub struct Getippt {
    pub richtig: bool,
    pub note: u8,
    /// The first answer of the card, to show beside his.
    pub erwartet: String,
}

/// Compares a typed answer with `eintippen` of the card and appends the review: right is Good,
/// wrong is Again and goes back one stage (`tiefen_stand`).
pub fn eintippen_bewerten(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    eingabe: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Getippt> {
    let objekt = karte
        .parse()
        .ok()
        .and_then(|id| objekte::find(vault, id).ok()?)
        .ok_or_else(|| Error::Rejected(format!("no card with id {karte}")))?;
    let erwartet = eintippen_von(&objekt.doc);
    let Some(erste) = erwartet.first() else {
        return Err(Error::Rejected(format!(
            "card {karte} is not to be typed in"
        )));
    };
    // A typed answer counts as a review, so it only may when the stage asks for typing today.
    let stand = tiefen_stand(
        &reviews(vault)?.events,
        lernzeit::karten_grenzen(vault).mc_richtig,
    );
    let s = stand.get(karte).copied().unwrap_or_default();
    if faellige_form(formen_von(&objekt.doc), tiefe(&objekt.doc), s) != Form::Eintippen {
        return Err(Error::Rejected(format!(
            "card {karte} is not to be typed in today"
        )));
    }
    let richtig = getippt_richtig(&erwartet, eingabe);
    let note = if richtig { GOOD } else { AGAIN };
    anhaengen(
        vault,
        jetzt,
        json!({
            "art": "review",
            "karte": karte,
            "note": note,
            "quelle": "karte",
            "hinweise": 0,
            "sitzung": sitzung,
            "form": FORM_EINTIPPEN,
            "getippt": eingabe.trim(),
        }),
    )?;
    Ok(Getippt {
        richtig,
        note,
        erwartet: erste.clone(),
    })
}

/// „War doch richtig“ (K3): the learner says a typed answer that counted as wrong was right (another
/// way of writing it, a slip of the key). The core only appends: a second review `Good` with
/// `korrektur: true` after the wrong one, which stays in the log. Allowed only while the last
/// review of this card in this round is a typed wrong one that no correction followed.
pub fn eintippen_korrigieren(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Getippt> {
    let protokoll = reviews(vault)?;
    let letzte = protokoll
        .events
        .iter()
        .rev()
        .find(|e| {
            e.get("art").and_then(Value::as_str) == Some("review")
                && e.get("karte").and_then(Value::as_str) == Some(karte)
                && e.get("sitzung").and_then(Value::as_str) == Some(sitzung)
        })
        .filter(|e| {
            e.get("form").and_then(Value::as_str) == Some(FORM_EINTIPPEN)
                && e.get("note").and_then(Value::as_u64) == Some(u64::from(AGAIN))
                && !e.contains_key("korrektur")
        })
        .ok_or_else(|| {
            Error::Rejected(format!("card {karte} has no typed wrong answer to correct"))
        })?;
    let getippt = letzte.get("getippt").cloned().unwrap_or_default();
    let erwartet = karte
        .parse()
        .ok()
        .and_then(|id| objekte::find(vault, id).ok()?)
        .map(|o| eintippen_von(&o.doc))
        .and_then(|e| e.first().cloned())
        .unwrap_or_default();
    anhaengen(
        vault,
        jetzt,
        json!({
            "art": "review",
            "karte": karte,
            "note": GOOD,
            "quelle": "karte",
            "hinweise": 0,
            "sitzung": sitzung,
            "form": FORM_EINTIPPEN,
            "getippt": getippt,
            "korrektur": true,
        }),
    )?;
    Ok(Getippt {
        richtig: true,
        note: GOOD,
        erwartet,
    })
}

/// The learner's answer to a multiple choice card.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct McAntwort {
    #[serde(default)]
    pub stichworte: String,
    #[serde(default)]
    pub weiss_nicht: bool,
    /// Indices into the file order.
    pub gewaehlt: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "McErgebnis.ts"))]
pub struct McErgebnis {
    pub richtig: bool,
    pub note: u8,
}

/// Grade of a multiple choice card: it comes from right or wrong, not from the learner. A right
/// pick after "Weiß ich nicht" is a lucky guess and must not count as Good (FORMAT.md, "Note").
fn mc_note(richtig: bool, weiss_nicht: bool) -> u8 {
    match (richtig, weiss_nicht) {
        (false, _) => AGAIN,
        (true, true) => HARD,
        (true, false) => GOOD,
    }
}

/// Checks a multiple choice answer against the card file and appends the review.
pub fn mc_bewerten(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    antwort: &McAntwort,
    jetzt: DateTime<FixedOffset>,
) -> Result<McErgebnis> {
    mc_eintragen(vault, sitzung, karte, antwort, jetzt, false)
}

/// `minitest` marks the line, so a test can be told from a round. FSRS, stage and learning
/// state read it like any other review.
pub(crate) fn mc_eintragen(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    antwort: &McAntwort,
    jetzt: DateTime<FixedOffset>,
    minitest: bool,
) -> Result<McErgebnis> {
    let id: Id = karte
        .parse()
        .map_err(|_| Error::Rejected(format!("no card with id {karte}")))?;
    let objekt = objekte::find(vault, id)?
        .ok_or_else(|| Error::Rejected(format!("no card with id {karte}")))?;
    if let Some(Err(e)) = datei_lesen_art(&objekt.doc) {
        return Err(Error::Rejected(format!("card {karte} is broken: {e}")));
    }
    let Some(mc) = mc_fassung(&objekt.doc) else {
        return Err(Error::Rejected(format!(
            "card {karte} is no multiple choice"
        )));
    };
    let gewaehlt: BTreeSet<usize> = antwort.gewaehlt.iter().copied().collect();
    let ist_richtig = gewaehlt == mc.richtig.iter().copied().collect();
    let note = mc_note(ist_richtig, antwort.weiss_nicht);
    let mut event = json!({
        "art": "review",
        "karte": karte,
        "note": note,
        "quelle": "karte",
        "hinweise": 0,
        "sitzung": sitzung,
        "gewaehlt": gewaehlt,
        "richtig": ist_richtig,
    });
    let stichworte = antwort.stichworte.trim();
    if !stichworte.is_empty() {
        event["stichworte"] = stichworte.into();
    }
    if antwort.weiss_nicht {
        event["weiss_nicht"] = true.into();
    }
    if minitest {
        event["minitest"] = true.into();
    }
    anhaengen(vault, jetzt, event)?;
    Ok(McErgebnis {
        richtig: ist_richtig,
        note,
    })
}

/// What a round did, as an effect: "hält jetzt 3 Wochen", never "gelernt".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SitzungsWirkung.ts"))]
pub struct SitzungsWirkung {
    pub karten: u32,
    /// Median of the days the cards hold now, at their target retention.
    pub haelt_tage: u32,
    /// UI6: how the round went, by the last grade of each card in it: 3 or 4, 2, 1.
    pub gewusst: u32,
    pub muehe: u32,
    pub nicht_gewusst: u32,
    /// The topics of the cards that were not known, each once, at most [`MAX_HAKTE`].
    pub hakte: Vec<String>,
}

/// Topics named at the end of a round as „what caught“.
const MAX_HAKTE: usize = 3;

/// Closes a round. `None` if no card was reviewed.
pub fn sitzung_beenden(
    vault: &Vault,
    sitzung: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<SitzungsWirkung>> {
    anhaengen(
        vault,
        jetzt,
        json!({"art": "wiederholen_ende", "sitzung": sitzung}),
    )?;
    let events = reviews(vault)?;
    let karten: BTreeSet<&str> = events
        .events
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("review")
                && e.get("sitzung").and_then(Value::as_str) == Some(sitzung)
        })
        .filter_map(|e| e.get("karte").and_then(Value::as_str))
        .collect();
    if karten.is_empty() {
        return Ok(None);
    }
    // The last grade of each card in this round (a „war doch richtig“ after a typed answer counts).
    let mut letzte: BTreeMap<&str, u64> = BTreeMap::new();
    for e in &events.events {
        if e.get("art").and_then(Value::as_str) == Some("review")
            && e.get("sitzung").and_then(Value::as_str) == Some(sitzung)
        {
            if let (Some(k), Some(n)) = (
                e.get("karte").and_then(Value::as_str),
                e.get("note").and_then(Value::as_u64),
            ) {
                letzte.insert(k, n);
            }
        }
    }
    let stand = stand_berechnen(&events.events);
    let (eintraege, umfeld) = alle_eintraege(vault, jetzt.date_naive())?;
    let nach_id: BTreeMap<&str, &Eintrag> =
        eintraege.iter().map(|e| (e.karte.id.as_str(), e)).collect();
    let mut tage: Vec<u32> = karten
        .iter()
        .filter_map(|k| {
            let s = stand.get(*k)?;
            let e = nach_id.get(k);
            let ziel = umfeld.ziel(
                e.and_then(|e| e.fach.as_deref()),
                e.is_some_and(|e| e.schwach),
                e.map_or(umfeld.wichtigkeiten.raten.behalten, |e| e.wichtigkeit),
            );
            let t = (s.faellig_am(ziel) - s.letzte).num_days();
            Some(u32::try_from(t).unwrap_or(0))
        })
        .collect();
    tage.sort_unstable();
    let zaehle = |ok: fn(u64) -> bool| {
        u32::try_from(letzte.values().filter(|n| ok(**n)).count()).unwrap_or(u32::MAX)
    };
    let mut hakte: Vec<String> = Vec::new();
    for (k, _) in letzte.iter().filter(|(_, n)| **n == 1) {
        let titel = nach_id.get(k).and_then(|e| e.karte.thema_titel.clone());
        if let Some(t) = titel.filter(|t| !hakte.contains(t)) {
            hakte.push(t);
        }
    }
    hakte.truncate(MAX_HAKTE);
    Ok(Some(SitzungsWirkung {
        karten: u32::try_from(karten.len()).unwrap_or(u32::MAX),
        haelt_tage: tage.get(tage.len() / 2).copied().unwrap_or(0),
        gewusst: zaehle(|n| n >= 3),
        muehe: zaehle(|n| n == 2),
        nicht_gewusst: zaehle(|n| n == 1),
        hakte,
    }))
}

/// A card the tutor writes: `art` `formel`, `mc` or `variante`, the texts are the blocks of the
/// file (`docs/format/karten.md`). For `mc`, `frage` holds the options as `- [ ]` and `- [x]`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct NeueKarte {
    pub art: String,
    /// The ID of its topic; the subject follows from it.
    pub thema: String,
    pub frage: String,
    #[serde(default)]
    pub loesung: Option<String>,
    #[serde(default)]
    pub ansatz: Option<String>,
    #[serde(default)]
    pub bezug: Option<String>,
    #[serde(default)]
    pub aenderung: Option<Aenderung>,
    #[serde(default)]
    pub niveau: Option<u8>,
}

/// The title of a written card: the first line of its question, not too long for a file list.
const MAX_TITEL: usize = 80;

/// Writes a card of the tutor, active at once, with `plan` if it came in one. Checked like any
/// card file before anything is written; a variant must name a task that exists. The core checks
/// the form, never the physics.
pub fn anlegen(vault: &Vault, neu: &NeueKarte, plan: Option<&str>) -> Result<Id> {
    let (id, pfad, doc) = bauen(vault, neu, plan)?;
    frontmatter::write(&pfad, &doc)?;
    Ok(id)
}

/// The words of a text that count for telling two questions apart: lower case, three letters or
/// more.
fn kernwoerter(t: &str) -> std::collections::BTreeSet<String> {
    t.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3)
        .map(str::to_lowercase)
        .collect()
}

/// VL11: the title of a card under `thema` whose question says nearly the same as `frage` (at
/// least four fifths of the shorter one's words are in the other), if there is one. The code
/// looks before a card is proposed, so the tutor never has to compare.
pub fn aehnliche_karte(vault: &Vault, thema: &str, frage: &str) -> Result<Option<String>> {
    let neu = kernwoerter(frage);
    if neu.len() < 2 {
        return Ok(None);
    }
    let (karten, _) = objekte::list(vault, Typ::Karte)?;
    for o in karten {
        if o.doc.get_str("thema") != Some(thema.trim()) {
            continue;
        }
        let Some(alt) = block(&o.doc.body, "frage") else {
            continue;
        };
        let alt = kernwoerter(&alt);
        let kleiner = alt.len().min(neu.len());
        if kleiner >= 2 && alt.intersection(&neu).count() * 5 >= kleiner * 4 {
            return Ok(Some(o.doc.get_str("titel").unwrap_or_default().to_string()));
        }
    }
    Ok(None)
}

/// Everything `anlegen` checks, without writing: whoever writes several cards checks all first.
pub(crate) fn bauen(
    vault: &Vault,
    neu: &NeueKarte,
    plan: Option<&str>,
) -> Result<(Id, PathBuf, Document)> {
    let abgelehnt = |t: &str| Error::Rejected(t.to_string());
    if ![ART_FORMEL, ART_MC, ART_VARIANTE].contains(&neu.art.as_str()) {
        return Err(abgelehnt("art ist formel, mc oder variante."));
    }
    let thema = neu
        .thema
        .trim()
        .parse()
        .ok()
        .and_then(|id| objekte::find(vault, id).ok()?)
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Thema.as_str()))
        .ok_or_else(|| abgelehnt("Dieses Thema gibt es nicht."))?;
    let (Some(fach), Some(ordner)) = (
        thema.doc.get_str("fach"),
        thema.path.parent().and_then(std::path::Path::parent),
    ) else {
        return Err(abgelehnt("Das Thema gehört zu keinem Fach."));
    };
    let titel: String = neu
        .frage
        .lines()
        .map(str::trim)
        .find(|z| !z.is_empty())
        .unwrap_or_default()
        .chars()
        .take(MAX_TITEL)
        .collect();
    let id = Id::new();
    let mut doc = Document::new(id, Typ::Karte.as_str(), &titel);
    doc.set("art", neu.art.as_str());
    doc.set("fach", fach);
    doc.set("thema", neu.thema.trim());
    doc.set("quelle", "Tutor");
    if let Some(p) = plan {
        doc.set("plan", p);
    }
    if neu.art == ART_VARIANTE {
        let bezug = neu.bezug.as_deref().unwrap_or_default().trim();
        if !bezug_gibt_es(vault, bezug)? {
            return Err(abgelehnt("bezug nennt keine Aufgabe, die es gibt."));
        }
        doc.set("bezug", bezug);
        if let Some(a) = neu.aenderung {
            doc.set(
                "aenderung",
                serde_json::to_value(a)?.as_str().unwrap_or_default(),
            );
        }
        if let Some(n) = neu.niveau {
            doc.set("niveau", u64::from(n));
        }
    }
    let mut bloecke = Vec::new();
    for (name, inhalt) in [
        ("frage", Some(&neu.frage)),
        ("ansatz", neu.ansatz.as_ref()),
        ("loesung", neu.loesung.as_ref()),
    ] {
        let Some(inhalt) = inhalt.map(|t| t.trim()).filter(|t| !t.is_empty()) else {
            continue;
        };
        // Such a line would end the block, and the card would read differently.
        if inhalt.lines().any(|z| z.trim_start().starts_with(":::")) {
            return Err(abgelehnt("Eine Zeile mit ::: gehört nicht in eine Karte."));
        }
        bloecke.push(format!(":::{name}\n{inhalt}\n:::\n"));
    }
    doc.body = bloecke.join("\n");
    datei_lesen(&doc).map_err(|e| Error::Rejected(format!("So ist es keine Karte: {e}.")))?;
    let pfad = ordner.join("karten").join(slug::file_name(&id, &titel));
    Ok((id, pfad, doc))
}

/// Whether `bezug` of a variant names a task: a lesson with `rolle`, or `<exam id>#<nr>` with
/// `nr` in the `teilaufgaben` of that exam.
fn bezug_gibt_es(vault: &Vault, bezug: &str) -> Result<bool> {
    let (id, nr) = match bezug.split_once('#') {
        Some((id, nr)) => (id, Some(nr)),
        None => (bezug, None),
    };
    let Some(o) = id
        .parse()
        .ok()
        .map(|id| objekte::find(vault, id))
        .transpose()?
        .flatten()
    else {
        return Ok(false);
    };
    Ok(match (o.doc.get_str("typ"), nr) {
        (Some("lektion"), None) => o.doc.meta.contains_key("rolle"),
        (Some("pruefung"), Some(nr)) => match o.doc.meta.get("teilaufgaben") {
            // `nr: 2` is a number in YAML, `nr: 1a` a text.
            Some(Yaml::Sequence(t)) => t.iter().any(|t| match t.get("nr") {
                Some(Yaml::String(s)) => s.trim() == nr,
                Some(Yaml::Number(n)) => n.to_string() == nr,
                _ => false,
            }),
            _ => false,
        },
        _ => false,
    })
}

/// Counts for `lern karten`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Zaehlung {
    pub je_art: BTreeMap<KartenArt, usize>,
    /// Cards without a known topic.
    pub gesperrt: usize,
    pub faellig: usize,
    pub neu: usize,
}

pub fn zaehlen(vault: &Vault, heute: NaiveDate) -> Result<Zaehlung> {
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    let mut z = Zaehlung::default();
    for e in &eintraege {
        *z.je_art.entry(e.karte.art).or_default() += 1;
        z.gesperrt += usize::from(e.gesperrt);
    }
    for f in faellige_karten(vault, heute)? {
        if f.neu {
            z.neu += 1;
        } else {
            z.faellig += 1;
        }
    }
    Ok(z)
}

/// Findings of `lern pruefe`, each with its file.
pub type Befunde = Vec<(PathBuf, Befund)>;

/// A card without a known topic stays locked: it would come without a topic to stand under, and
/// one is quickly added. `lern pruefe` says so.
const NIE_FAELLIG: &str = "wird nie fällig";

/// What can be wrong with the two forms of a card. Warnings only: the card itself still works,
/// as a plain question.
fn tiefe_befunde(doc: &Document, melde: &mut impl FnMut(Befund)) {
    if let Err(e) = tiefe_gelesen(doc) {
        melde(Befund::warnung(None, e));
    }
    if let Some(Err(fehler)) = bild_verdeckung::gelesen(doc) {
        for f in fehler {
            melde(Befund::warnung(
                None,
                format!("bild_verdeckung: {f}, die Karte kommt ohne Bild"),
            ));
        }
    }
    let eigene_datei = doc.get_str("art") == Some(ART_MC);
    match mc_block(&doc.body) {
        Err(e) if !eigene_datei => melde(Befund::warnung(None, format!("Block :::mc: {e}"))),
        Ok(None) if !eigene_datei && matches!(tiefe_gelesen(doc), Ok(Some(Tiefe::Erkennen))) => {
            melde(Befund::warnung(
                None,
                "tiefe: erkennen ohne Block :::mc, die Karte bleibt eine normale Abfrage",
            ));
        }
        _ => {}
    }
}

/// Checks the card files for `lern pruefe`: all files, and the findings per file. Nodes that
/// never come as a card are reported too, a silent gap would be found much too late.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, Befunde)> {
    let (dateien, _) = objekte::list(vault, Typ::Karte)?;
    // Only the topics matter here, so any date will do.
    let umfeld = Umfeld::laden(vault, NaiveDate::default())?;
    let pfade = dateien.iter().map(|o| o.path.clone()).collect();
    let mut befunde = Vec::new();
    for o in &dateien {
        let mut melde = |b: Befund| befunde.push((o.path.clone(), b));
        let inhalt = match datei_lesen(&o.doc) {
            Ok(i) => i,
            Err(e) => {
                melde(Befund::fehler(None, e));
                continue;
            }
        };
        tiefe_befunde(&o.doc, &mut melde);
        let thema = text(&o.doc, "thema");
        let fallen = matches!(inhalt, DateiInhalt::Fallen(_));
        if let DateiInhalt::Variante(v) = &inhalt {
            if !bezug_gibt_es(vault, &v.bezug)? {
                let text = format!(
                    "bezug {} nennt keine Aufgabe, die Variante läuft weiter",
                    v.bezug
                );
                melde(Befund::warnung(None, text));
            }
        }
        match &thema {
            Some(t) if !umfeld.themen.contains_key(t) => {
                melde(Befund::warnung(None, format!("unbekanntes Thema {t}")));
            }
            None if !fallen => {
                melde(Befund::warnung(
                    None,
                    format!("Karte ohne Thema {NIE_FAELLIG}"),
                ));
            }
            _ => {}
        }
    }
    for o in &objekte::list(vault, Typ::Knoten)?.0 {
        let themen = liste(&o.doc, "themen");
        if knoten_art(o.doc.get_str("art")).is_some() {
            tiefe_befunde(&o.doc, &mut |b| befunde.push((o.path.clone(), b)));
            if umfeld.knoten_thema(&themen).is_none() {
                let text = format!("Knoten ohne bekanntes Thema {NIE_FAELLIG}");
                befunde.push((o.path.clone(), Befund::warnung(None, text)));
            }
        }
    }
    Ok((pfade, befunde))
}

#[cfg(test)]
mod tests;
