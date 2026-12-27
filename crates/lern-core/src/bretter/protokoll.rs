//! What happened at a whiteboard (0.6, F1): the events `wb_…` in `sitzungen/`, appended only.
//! The board's own log stays what lies on it; this is the record the brain reads later (0.8):
//! blocks shown, questions, pointing, the PDF beside it, templates, feedback. Each event may
//! carry the cortex and the fixed ID of the file it is about. See `docs/format/whiteboard.md`.

use std::path::PathBuf;

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde_json::{json, Map, Value};

use serde::{Deserialize, Serialize};

use super::block::{self, Block, Quelle, Stelle, MAX_SCHRITTE};
use super::{abgelehnt, laenge, name_zeichen, Wer, MAX_SATZ, MAX_TEXT, MAX_TITEL, MAX_ZEILE};
use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::{dateien, Id, Vault};

pub const ORDNER: &str = "sitzungen";
pub const PRAEFIX: &str = "wb_";
/// Characters of the ID of a PDF note; the PDF names it, not this log.
pub const MAX_NOTIZ: usize = 200;

#[derive(Clone, Copy)]
enum F {
    Id,
    /// One line of at most this many characters.
    Text(usize),
    /// A page, from 1.
    Seite,
    Wer,
    /// An answer, from 0.
    Index,
    /// `stift` or `textmarker`.
    Werkzeug,
    /// A key of a template (`a-z`, `0-9`, `-`), see [`super::vorlagen`].
    Key,
    Bool,
    /// One of these words.
    Wahl(&'static [&'static str]),
    /// A list of at most [`MAX_SCHRITTE`] lines of 1 to [`MAX_SATZ`] characters; may be empty.
    Texte,
    /// A list of 1 to [`MAX_SCHRITTE`] IDs.
    Ids,
    /// Checked by the art's own rule in [`pruefe`].
    Eigen,
}

/// The art of an observation of the tutor about a topic (KW11).
pub const ART_BEOBACHTUNG: &str = "wb_beobachtung";

/// The art of his answer to „Was war heute in der Vorlesung dran?“ (KW12).
pub const ART_VORLESUNG: &str = "wb_vorlesung";

type Felder = &'static [(&'static str, F)];

const BRETT: (&str, F) = ("brett", F::Id);
const SEITE: (&str, F) = ("seite", F::Seite);
const WER: (&str, F) = ("wer", F::Wer);
const KACHEL: (&str, F) = ("kachel", F::Id);
const NOTIZ: (&str, F) = ("notiz", F::Text(MAX_NOTIZ));
const TEXT: (&str, F) = ("text", F::Text(MAX_TEXT));
/// The run of a plan (free, lesson or exercise) the event belongs to.
const PLAN: (&str, F) = ("plan", F::Id);
/// An Erklärkachel, see [`crate::erklaer`].
const TAFEL: (&str, F) = ("tafel", F::Id);

pub const ABLAEUFE: &[&str] = &["frei", "lektion", "uebung"];
/// The open questions (0.7); multiple choice is `wb_frage`.
pub const FRAGE_FORMEN: &[&str] = &["eigene_worte", "feynman", "was_waere_wenn"];
/// What he knew: alone, after the tutor asked again, or only after a correction.
pub const URTEILE: &[&str] = &["allein", "nachfrage", "korrigiert"];
/// Stages of help at one part of an exercise: none, a hint, what to put in.
pub const MAX_HILFE: u64 = 2;
/// What he does at a part of an exercise (`wb_uebung`): has the line, asks for help, needs the
/// theory after all, taps a line he does not follow; 0.8.21 K2: says a line for the solution
/// sheet, or „Zeitdruck“ for the whole task; UE6: has read a new task (its first „Weiter“).
/// UE5: a step of the short lesson „Theorie zuerst“ and its end, after which the part goes on.
/// NO9: a wrong start before help, the script put off, a miscalculation (`zeile` its index in
/// the part) and a prepared line replaced at a hang-up.
pub const TATEN: &[&str] = &[
    "weiter",
    "hilfe",
    "theorie",
    "theorie_lektion",
    "theorie_vorbereitet",
    "theorie_ende",
    "angetippt",
    "angesagt",
    "zeitdruck",
    "gelesen",
    "daneben",
    "skriptum_spaeter",
    "rechenfehler",
    "ersetzt",
];
/// Verdict on the learner's own starting approach (`wb_ansatz`, 0.8 G1).
pub const ANSATZ_URTEILE: &[&str] = &["allein", "nach_hilfe", "gezeigt", "uebersprungen"];
/// Why a part was `gezeigt` (0.8.21 K2): only the emergency exit has a reason of its own.
pub const ANSATZ_GRUENDE: &[&str] = &["zeitdruck"];
/// How a line came onto the solution sheet (`wb_blatt_geaendert`, 0.8.21 G2a).
pub const BLATT_TATEN: &[&str] = &["angehaengt", "ersetzt"];
/// How covered lines of a prepared solution sheet were uncovered (`wb_blatt_aufgedeckt`, LZ1).
pub const AUFDECK_WEGE: &[&str] = &["klick", "treffer", "weiter", "ansatz", "zeitdruck"];
/// His explanation of a part (`wb_erklaeren`, 0.8.21 G2a): corrected at the end or not, or skipped.
pub const ERKLAER_URTEILE: &[&str] = &["ohne_korrektur", "mit_korrektur", "uebersprungen"];
/// Highest help stage in the 0.8 help ladder (0 = none, 1..=4).
pub const MAX_ANSATZ_HILFE: u64 = 4;
/// Kinds of entry on the side slip (`wb_zettel_*`, 0.8 G1).
pub const ZETTEL_ARTEN: &[&str] = &["vorwissen", "frage"];
/// Prior-knowledge circle states on the side slip (0.8 G1).
pub const VORWISSEN_STAENDE: &[&str] = &["sitzt", "unsicher", "neu"];
/// What lies beside a lesson's main tile (KW4): his question, more depth, an old tile recalled,
/// a check question.
pub const NEBEN_SORTEN: &[&str] = &["frage", "vertiefung", "erinnerung", "kontrollfrage"];
/// Characters of his question kept word for word with `wb_unterbrochen` and `wb_nebenkachel`.
pub const MAX_FRAGE: usize = 500;
/// Fixed topic marker when a topic is not yet in the Cortex topic list (0.8 G1).
pub const THEMA_NEU: &str = "neu";
const MAX_QUELLEN: usize = 20;
const MAX_STIL: usize = 10;

/// One topic from a Cortex's topic list (0.8, G1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "CortexThema.ts"))]
pub struct CortexThema {
    pub id: String,
    pub titel: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WbAnsatzUrteil.ts"))]
pub enum WbAnsatzUrteil {
    Allein,
    NachHilfe,
    Gezeigt,
    Uebersprungen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ZettelArt.ts"))]
pub enum ZettelArt {
    Vorwissen,
    Frage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorwissenStand.ts"))]
pub enum VorwissenStand {
    Sitzt,
    Unsicher,
    Neu,
}

#[cfg(feature = "ts")]
#[allow(dead_code)]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "WbAnsatz.ts")]
struct WbAnsatz {
    #[ts(type = "\"wb_ansatz\"")]
    art: String,
    brett: String,
    #[ts(optional)]
    plan: Option<String>,
    #[ts(optional)]
    schritt: Option<u32>,
    #[ts(optional)]
    aufgabe: Option<String>,
    #[ts(optional)]
    teil: Option<u32>,
    urteil: WbAnsatzUrteil,
    hilfe: u8,
    #[ts(optional)]
    satz: Option<String>,
    #[ts(optional)]
    grund: Option<String>,
    #[ts(optional)]
    thema: Option<String>,
    #[ts(optional)]
    cortex: Option<String>,
    #[ts(optional)]
    datei: Option<String>,
    #[ts(optional)]
    quelle: Option<Quelle>,
    geraet: String,
    t: String,
}

#[cfg(feature = "ts")]
#[allow(dead_code)]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "WbZettelAngelegt.ts")]
struct WbZettelAngelegt {
    #[ts(type = "\"wb_zettel_angelegt\"")]
    art: String,
    brett: String,
    eintrag: String,
    zettelart: ZettelArt,
    text: String,
    #[ts(optional)]
    plan: Option<String>,
    #[ts(optional)]
    thema: Option<String>,
    #[ts(optional)]
    stand: Option<VorwissenStand>,
    #[ts(optional)]
    kachel: Option<String>,
    #[ts(optional)]
    nummer: Option<u32>,
    #[ts(optional)]
    gute_frage: Option<bool>,
    #[ts(optional)]
    geklaert: Option<bool>,
    #[ts(optional)]
    hinweis: Option<String>,
    #[ts(optional)]
    cortex: Option<String>,
    #[ts(optional)]
    datei: Option<String>,
    #[ts(optional)]
    quelle: Option<Quelle>,
    geraet: String,
    t: String,
}

#[cfg(feature = "ts")]
#[allow(dead_code)]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "WbZettelGeaendert.ts")]
struct WbZettelGeaendert {
    #[ts(type = "\"wb_zettel_geaendert\"")]
    art: String,
    brett: String,
    eintrag: String,
    #[ts(optional)]
    text: Option<String>,
    #[ts(optional)]
    thema: Option<String>,
    #[ts(optional)]
    stand: Option<VorwissenStand>,
    #[ts(optional)]
    kachel: Option<String>,
    #[ts(optional)]
    geklaert: Option<bool>,
    #[ts(optional)]
    cortex: Option<String>,
    #[ts(optional)]
    datei: Option<String>,
    #[ts(optional)]
    quelle: Option<Quelle>,
    geraet: String,
    t: String,
}

#[cfg(feature = "ts")]
#[allow(dead_code)]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "WbZettelAbgehakt.ts")]
struct WbZettelAbgehakt {
    #[ts(type = "\"wb_zettel_abgehakt\"")]
    art: String,
    brett: String,
    eintrag: String,
    #[ts(optional)]
    geklaert: Option<bool>,
    #[ts(optional)]
    kachel: Option<String>,
    #[ts(optional)]
    uebersprungen: Option<bool>,
    #[ts(optional)]
    text: Option<String>,
    #[ts(optional)]
    thema: Option<String>,
    #[ts(optional)]
    cortex: Option<String>,
    #[ts(optional)]
    datei: Option<String>,
    #[ts(optional)]
    quelle: Option<Quelle>,
    geraet: String,
    t: String,
}

/// One step of a plan: big dot, with its parts as small dots.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WbPlanSchritt.ts"))]
pub struct WbPlanSchritt {
    pub titel: String,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub teile: Vec<String>,
    /// Of an exercise task (LK6): how one recognises the approach, named by the leading question.
    /// In the log it stands in `wb_plan.lehre`, not here (see [`WbLehre`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub merkmal: Option<String>,
    /// Of an exercise task (LK6): the typical mistake, named at the first step.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub falle: Option<String>,
    /// Of an exercise task (NO9b): what he has to say when he explains it (Feynman points),
    /// ticked off at „Erklär es mir“. In the log in `wb_plan.lehre`, as `merkmal`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub feynman: Vec<String>,
}

/// `merkmal` and `falle` of step `schritt` as `wb_plan.lehre` logs them (LK6). Not on the steps
/// in the log, whose `deny_unknown_fields` would make older readers drop the whole plan.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WbLehre {
    pub schritt: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merkmal: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub falle: Option<String>,
    /// NO9b: the Feynman points of the task, at most [`MAX_FEYNMAN`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feynman: Vec<String>,
}

/// Feynman points of one exercise task (NO9b): what he must say, a few, not a script.
pub const MAX_FEYNMAN: usize = 5;

/// A branch „Aufräumen“ moved (0.7, K5b): `ids` by `verschiebung`, so „Alte Anordnung“ can
/// move it back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WbZug {
    pub ids: Vec<Id>,
    pub verschiebung: [f64; 2],
}

/// One handwriting note typeset during „Aufräumen“ (0.7, K5d): `striche` stay on the board,
/// `kachel` is the clean text or formula laid for them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WbGesetzt {
    pub striche: Vec<Id>,
    pub kachel: Id,
}

/// Most elements one „Aufräumen“ moves: their ids must fit in one log line.
const MAX_AUFGERAEUMT: usize = 2_000;

/// Every event: its required fields, then its optional ones. All of them may also carry
/// [`IMMER`]; the `wb_pdf_…` ones need `datei` or `quelle`.
const ARTEN: &[(&str, Felder, Felder)] = &[
    ("wb_angelegt", &[BRETT, ("titel", F::Text(MAX_TITEL))], &[]),
    (
        "wb_umbenannt",
        &[BRETT, ("titel", F::Text(MAX_TITEL)), WER],
        &[],
    ),
    ("wb_geoeffnet", &[BRETT], &[]),
    (
        "wb_block",
        &[
            BRETT,
            ("block", F::Id),
            ("kacheln", F::Eigen),
            ("schritte", F::Eigen),
        ],
        &[
            ("thema", F::Eigen),
            ("erklaerart", F::Eigen),
            ("genauigkeit", F::Eigen),
            ("dauer_ms", F::Index),
            ("modell", F::Text(MAX_TITEL)),
            ("aufwand", F::Text(40)),
            ("erstes_wort_ms", F::Index),
            ("werkzeug_runden", F::Index),
            ("ersetzt", F::Bool),
        ],
    ),
    ("wb_weiter", &[BRETT, ("block", F::Id)], &[]),
    (
        "wb_frage",
        &[
            BRETT,
            ("frage", F::Id),
            ("text", F::Eigen),
            ("optionen", F::Eigen),
            ("richtig", F::Eigen),
        ],
        &[
            KACHEL,
            (
                "form",
                F::Wahl(&["kontrollfrage", "einstieg", "probe", "denkfrage"]),
            ),
            PLAN,
            ("nachsehen", F::Eigen),
        ],
    ),
    (
        "wb_frage_beantwortet",
        &[BRETT, ("frage", F::Id), ("gewaehlt", F::Index)],
        &[("geraten", F::Bool)],
    ),
    (
        "wb_frage_uebergangen",
        &[BRETT, ("frage", F::Id)],
        // NO8: `vorher_unklar` at a thinking question: the tile before is not clear yet.
        &[("weiss_nicht", F::Bool), ("vorher_unklar", F::Bool)],
    ),
    (
        "wb_unterbrochen",
        &[BRETT],
        &[KACHEL, ("block", F::Id), ("text", F::Text(MAX_FRAGE))],
    ),
    (
        "wb_nebenkachel",
        &[
            BRETT,
            PLAN,
            ("schritt", F::Index),
            KACHEL,
            ("sorte", F::Wahl(NEBEN_SORTEN)),
            ("nummer", F::Text(12)),
        ],
        // KW9b: a fetched tile (`erinnerung`) names its origin and the day the old tile was laid.
        &[
            ("text", F::Text(MAX_FRAGE)),
            ("an", F::Id),
            ("von_brett", F::Id),
            ("von_kachel", F::Id),
            ("am", F::Text(10)),
        ],
    ),
    ("wb_gezeigt", &[BRETT, WER, ("stelle", F::Eigen)], &[]),
    ("wb_pdf_geoeffnet", &[], &[]),
    ("wb_pdf_seite", &[SEITE, WER], &[]),
    ("wb_pdf_ausschnitt", &[BRETT, SEITE, KACHEL], &[]),
    (
        "wb_pdf_gezeichnet",
        &[SEITE, ("werkzeug", F::Werkzeug)],
        &[],
    ),
    ("wb_pdf_notiz", &[SEITE, WER, NOTIZ], &[]),
    ("wb_pdf_frage", &[SEITE, NOTIZ], &[]),
    ("wb_pdf_antwort", &[SEITE, NOTIZ], &[]),
    ("wb_vorlage", &[BRETT, ("vorlage", F::Key)], &[KACHEL]),
    (
        "wb_gebaut",
        &[BRETT, ("applet", F::Text(MAX_TITEL))],
        &[KACHEL],
    ),
    (
        "wb_feedback",
        &[BRETT],
        &[
            // Without a sentence the button's judgement stands alone (0.7, I1).
            TEXT,
            KACHEL,
            ("block", F::Id),
            ("gut", F::Bool),
            ("betrifft", F::Wahl(&["darstellung", "erklaerung"])),
        ],
    ),
    ("wb_feedback_gemerkt", &[BRETT, TEXT], &[]),
    // KW11: what the tutor saw about a topic; only an observation, never a level or a card.
    (ART_BEOBACHTUNG, &[("thema", F::Id), TEXT], &[KACHEL]),
    // KW12: what was on in today's lecture, as he said it (until a recording says it).
    (ART_VORLESUNG, &[("themen", F::Ids)], &[TEXT]),
    ("wb_feedback_zurueck", &[BRETT], &[TEXT]),
    // 0.7, for the brain of 0.8 (`docs/versionen/v0.7.md`, „Übergänge zu 0.8“).
    (
        "wb_plan",
        &[
            BRETT,
            PLAN,
            ("ablauf", F::Wahl(ABLAEUFE)),
            ("schritte", F::Eigen),
        ],
        &[
            ("quellen", F::Eigen),
            ("stil", F::Eigen),
            ("blatt", F::Text(MAX_TITEL)),
            // 0.8.21, K3: the exercise sheet the plan works through.
            ("pruefung", F::Id),
            ("theorie_zuerst", F::Bool),
            ("selbst", F::Bool),
            // LV1974: tasks generated from a script have no sheet PDF to cut out from.
            ("erzeugen", F::Bool),
            // K7b: the steps he had right at the start. Not on the steps, whose
            // `deny_unknown_fields` would make older readers drop the whole plan.
            ("sitzen", F::Eigen),
            ("thema", F::Text(MAX_TITEL)),
            // LK6: per task how one recognises the approach and the typical mistake.
            ("lehre", F::Eigen),
            // FL2 (#2123): backward-fading stage applied to the prepared solution sheet at Go.
            ("ausblend_stufe", F::Eigen),
            // WBA2: only written for paper; without it he writes in the app.
            ("schreibort", F::Wahl(&["app", "papier"])),
        ],
    ),
    // LK1: the lesson sketch of a plan; `rollen` has one entry per step of the plan.
    (
        "wb_skizze",
        &[BRETT, PLAN, ("ziel", F::Text(160))],
        &[
            ("start", F::Text(160)),
            ("huerde", F::Text(160)),
            ("bild", F::Text(160)),
            ("beispiel", F::Text(160)),
            ("probe", F::Text(160)),
            ("erklaer_auftrag", F::Text(160)),
            ("rollen", F::Eigen),
        ],
    ),
    (
        "wb_schritt",
        &[BRETT, PLAN, ("schritt", F::Index)],
        &[("teil", F::Index)],
    ),
    ("wb_plan_ende", &[BRETT, PLAN], &[]),
    // Preparing a lesson, before Go: no board yet (K4b).
    ("wb_quelle_gelesen", &[TEXT], &[]),
    // `fragen`, `uebersprungen: true`, or 0.8 prior-knowledge fields (`satz`/`abgefragt`/`uebersprungene`).
    (
        "wb_einstieg",
        &[BRETT],
        &[
            ("fragen", F::Ids),
            ("uebersprungen", F::Bool),
            PLAN,
            ("satz", F::Text(MAX_TEXT)),
            ("abgefragt", F::Texte),
            ("uebersprungene", F::Texte),
        ],
    ),
    (
        "wb_frage_offen",
        &[
            BRETT,
            ("frage", F::Id),
            ("form", F::Wahl(FRAGE_FORMEN)),
            TEXT,
        ],
        // LK3: `probe` marks the sketch's test; its form stays one of the three open ones.
        &[("punkte", F::Texte), KACHEL, PLAN, ("probe", F::Bool)],
    ),
    (
        "wb_frage_bewertet",
        &[BRETT, ("frage", F::Id), ("urteil", F::Wahl(URTEILE))],
        // KW14: the evening round names the topic its old tile is about; it counts as a review.
        &[
            ("punkt", F::Index),
            ("versuch", F::Seite),
            TEXT,
            ("thema", F::Id),
        ],
    ),
    (
        "wb_teilaufgabe",
        &[BRETT, PLAN, ("schritt", F::Index), ("hilfe", F::Index)],
        &[
            ("teil", F::Index),
            ("theorie", F::Bool),
            ("angetippt", F::Bool),
            ("thema", F::Text(MAX_TITEL)),
        ],
    ),
    (
        "wb_uebung",
        &[BRETT, PLAN, ("tat", F::Wahl(TATEN))],
        &[
            KACHEL,
            ("zeile", F::Index),
            ("schritt", F::Index),
            ("teil", F::Index),
            ("stufe", F::Seite),
            ("satz", F::Text(MAX_TEXT)),
        ],
    ),
    (
        "wb_abschluss",
        &[
            BRETT,
            ("allein", F::Texte),
            ("mit_hilfe", F::Texte),
            ("offen", F::Texte),
        ],
        // LK3: how he did the probe of the sketch, computed by the core (`plan::ziel_stand`).
        // KW9b: `kachel` is the tile the probe was about, so „Wirkt“ counts a probe done alone.
        &[
            ("gedankenbild", F::Text(MAX_TEXT)),
            PLAN,
            ("ziel", F::Wahl(&["allein", "mit_hilfe", "offen"])),
            KACHEL,
        ],
    ),
    (
        "wb_aufgeraeumt",
        &[BRETT, ("aeste", F::Eigen)],
        &[("gesetzt", F::Eigen)],
    ),
    ("wb_aufgeraeumt_zurueck", &[BRETT], &[]),
    (
        "wb_handschrift_ungelesen",
        &[BRETT, ("striche", F::Eigen)],
        &[],
    ),
    // 0.8.21, T1b: on „schau“ the tutor got this picture of the board (`anhang/wb/…`).
    ("wb_schau", &[BRETT, ("bild", F::Text(MAX_TEXT))], &[]),
    // KU1: he asked to redraw this tile; it is in work until the tutor's next block.
    ("wb_ueberarbeite", &[BRETT, KACHEL], &[]),
    // KU1: the tutor's turn ended without a block (answer in words, cut off, failed): not in work.
    ("wb_ueberarbeite_ende", &[BRETT, KACHEL], &[]),
    // KW3: the lesson `plan` plays the sections built under `abschnitte`; from step `bis` on not.
    (
        "wb_abspiel",
        &[BRETT, PLAN, ("abschnitte", F::Id)],
        // B4: with `bis` a „Rest neu bauen“; in a chapter `teil` is the part it began at.
        &[("bis", F::Index), ("teil", F::Index)],
    ),
    // LK5: the tutor put a step of his own after step `nach` (from 1) of the lesson `plan`.
    (
        "wb_zwischenschritt",
        &[BRETT, PLAN, ("nach", F::Index), ("titel", F::Text(80))],
        &[],
    ),
    // 0.7, K6b: „selbst / nur zeigen“ changed during the exercise.
    ("wb_selbst", &[BRETT, PLAN, ("selbst", F::Bool)], &[]),
    // Started in the chat, before Go: no board yet; the app opens the window on `datei`.
    (
        "wb_uebung_start",
        &[("datei", F::Id), ("blatt", F::Text(MAX_TITEL))],
        // UE5: he asked for the theory first in the chat; 0.9 WBA2/WBD: optional schreibort.
        &[
            ("theorie_zuerst", F::Bool),
            ("schreibort", F::Wahl(&["app", "papier"])),
        ],
    ),
    // Z2b-K, Z-E1: a lesson started in the chat, before Go; `dateien` may be empty.
    (
        "wb_lektion_start",
        &[
            ("dateien", F::Eigen),
            ("was", F::Text(MAX_TITEL)),
            ("seite", F::Wahl(LEKTION_SEITEN)),
        ],
        &[],
    ),
    // 0.8, G1: starting approach per exercise part (`docs/versionen/v0.8.md`).
    (
        "wb_ansatz",
        &[
            BRETT,
            ("urteil", F::Wahl(ANSATZ_URTEILE)),
            ("hilfe", F::Index),
        ],
        &[
            PLAN,
            ("schritt", F::Index),
            ("teil", F::Index),
            ("satz", F::Text(MAX_TEXT)),
            ("grund", F::Wahl(ANSATZ_GRUENDE)),
            ("thema", F::Text(MAX_TITEL)),
            // 0.8.5, K4: the old task asked in the chain, which has no plan.
            ("aufgabe", F::Text(MAX_TITEL)),
        ],
    ),
    // 0.8, G1: side slip entries (prior knowledge and own questions, I1–I3).
    (
        "wb_zettel_angelegt",
        &[
            BRETT,
            ("eintrag", F::Id),
            ("zettelart", F::Wahl(ZETTEL_ARTEN)),
            TEXT,
        ],
        &[
            PLAN,
            ("thema", F::Text(MAX_TITEL)),
            ("stand", F::Wahl(VORWISSEN_STAENDE)),
            KACHEL,
            ("nummer", F::Seite),
            ("gute_frage", F::Bool),
            ("geklaert", F::Bool),
            ("hinweis", F::Text(MAX_TEXT)),
        ],
    ),
    (
        "wb_zettel_geaendert",
        &[BRETT, ("eintrag", F::Id)],
        &[
            TEXT,
            ("thema", F::Text(MAX_TITEL)),
            ("stand", F::Wahl(VORWISSEN_STAENDE)),
            KACHEL,
            ("geklaert", F::Bool),
        ],
    ),
    (
        "wb_zettel_abgehakt",
        &[BRETT, ("eintrag", F::Id)],
        &[
            ("geklaert", F::Bool),
            KACHEL,
            ("uebersprungen", F::Bool),
            TEXT,
            ("thema", F::Text(MAX_TITEL)),
        ],
    ),
    // 0.8, I1: the slip goes out or in; out with `zettelart` starts an empty one of that kind.
    (
        "wb_zettel_offen",
        &[BRETT, ("offen", F::Bool)],
        &[("zettelart", F::Wahl(ZETTEL_ARTEN))],
    ),
    // 0.8, E3: reassign a plan's topic (`thema` is a topic ULID or `null` for "ohne Thema").
    ("wb_thema", &[PLAN], &[("thema", F::Eigen)]),
    // 0.8.9, G1: a note, PDF or board laid as a tile; `datei` names the note or PDF.
    (
        "wb_kachel_gelegt",
        &[
            BRETT,
            KACHEL,
            ("kachelart", F::Wahl(super::kacheln::MIT_ZIEL)),
        ],
        &[],
    ),
    // 0.8.9, G1: the learner wrote in a note tile; `datei` names the note.
    ("wb_notiz_geaendert", &[BRETT, KACHEL], &[]),
    // 0.8.21, G2a: a line of the solution sheet appended or replaced in its place
    // (`docs/format/loesungsblatt.md`); `womit` is the whole new line.
    (
        "wb_blatt_geaendert",
        &[
            BRETT,
            ("loesungsblatt", F::Id),
            ("tat", F::Wahl(BLATT_TATEN)),
            ("abschnitt", F::Id),
            ("zeile", F::Id),
            ("womit", F::Eigen),
            ("herkunft", F::Eigen),
        ],
        &[PLAN],
    ),
    // LZ1: covered lines of the prepared solution uncovered; `zeilen` their IDs.
    (
        "wb_blatt_aufgedeckt",
        &[
            BRETT,
            ("loesungsblatt", F::Id),
            ("zeilen", F::Eigen),
            ("wie", F::Wahl(AUFDECK_WEGE)),
        ],
        &[PLAN],
    ),
    // 0.8.21, G2a: he explained a part of an exercise (Feynman), or skipped it.
    (
        "wb_erklaeren",
        &[
            BRETT,
            PLAN,
            ("schritt", F::Index),
            ("urteil", F::Wahl(ERKLAER_URTEILE)),
        ],
        &[
            ("teil", F::Index),
            ("thema", F::Text(MAX_TITEL)),
            ("punkte", F::Eigen),
        ],
    ),
    // 0.8.9, H1: preparing a lesson of Erklärkacheln, before Go without a board
    // (`docs/format/erklaerkachel.md`).
    (
        "wb_abschnitt",
        &[PLAN, ("punkt", F::Index), TAFEL, ("drehbuch", F::Eigen)],
        &[("fragen", F::Eigen), ("formeln", F::Eigen)],
    ),
    (
        "wb_probe_bitte",
        &[PLAN, TAFEL],
        &[("breite", F::Seite), ("hoehe", F::Seite)],
    ),
    (
        "wb_probe",
        &[
            PLAN,
            TAFEL,
            ("schritte", F::Index),
            ("teile", F::Eigen),
            ("regler", F::Eigen),
            ("befunde", F::Eigen),
        ],
        &[],
    ),
    // 0.8.9, H6: the tutor's commands to the tile on show, during a question in between.
    (
        "wb_befehl",
        &[
            PLAN,
            ("punkt", F::Index),
            ("zeile", F::Index),
            TAFEL,
            ("befehle", F::Eigen),
        ],
        &[],
    ),
    // 0.8.9, H7: the close of a prepared lesson, suggested by the tutor and decided by the learner.
    (
        "wb_abschluss_vorschlag",
        &[
            BRETT,
            PLAN,
            ("merken", F::Texte),
            ("karten", F::Eigen),
            ("formeln", F::Eigen),
        ],
        &[],
    ),
    (
        "wb_abschluss_entschieden",
        &[
            BRETT,
            PLAN,
            ("merken", F::Texte),
            ("karten", F::Eigen),
            ("formeln", F::Eigen),
        ],
        &[],
    ),
    // KW6: the tutor ordered a tile; a second call builds it. `kachel` is the tile to redraw, `an` the
    // main tile a new one lies beside, `text` his question.
    (
        "wb_bau_auftrag",
        &[BRETT, ("bau", F::Id), ("was", F::Text(800))],
        &[
            KACHEL,
            ("an", F::Id),
            ("schritt", F::Index),
            ("text", F::Text(MAX_FRAGE)),
        ],
    ),
    ("wb_bau_start", &[BRETT, ("bau", F::Id)], &[]),
    // `kachel`: the first tile the build laid.
    ("wb_bau_ende", &[BRETT, ("bau", F::Id)], &[KACHEL]),
    (
        "wb_bau_fehler",
        &[BRETT, ("bau", F::Id), ("grund", F::Text(300))],
        &[],
    ),
    // WB1b: a move he can take back (all its events in `zurueck`), and its taking back.
    (
        "wb_zug",
        &[BRETT, ("zug", F::Id), ("zurueck", F::Eigen)],
        &[("ersetzt", F::Eigen)],
    ),
    ("wb_zug_zurueck", &[BRETT, ("zug", F::Id)], &[]),
    // NO8: the tutor uncovers tile `schritt` (from 0), lays a tafel `kachel` beside it as its next
    // version, or makes a tafel the tile (`plan::gang`).
    (
        "wb_kachel",
        &[
            BRETT,
            PLAN,
            ("schritt", F::Index),
            ("tat", F::Wahl(super::plan::gang::TATEN)),
        ],
        // NO8b: `vorher` is the tile a tafel took the place of (`wird_kachel`).
        &[KACHEL, ("vorher", F::Id)],
    ),
];

/// Where the lesson window opens after a start in the chat: at Go („mit diesen Quellen“) or at
/// its sources („anpassen“).
pub const LEKTION_SEITEN: &[&str] = &["start", "quellen"];

/// On every event: the whiteboard, the cortex (name of its top folder) and the fixed ID of the
/// file it is about (`dateien`). `quelle` names the PDF of a `wb_pdf_…` event as an `ausschnitt`
/// does; on every other event it is a [`Quelle`], where the content comes from (file and place).
/// `cortex` and that `quelle` are the mark of the topic the brain joins events by (0.8).
const IMMER: Felder = &[
    BRETT,
    ("cortex", F::Text(MAX_TITEL)),
    ("datei", F::Id),
    ("quelle", F::Eigen),
];

/// The arts of this log, for the docs test and for readers.
pub fn arten() -> impl Iterator<Item = &'static str> {
    ARTEN.iter().map(|(a, ..)| *a)
}

/// Finds the single `Fach` matching a Cortex name (ignoring a leading sorting number like `09-`).
pub fn fach_des_cortex(vault: &Vault, cortex: &str) -> Result<Option<Id>> {
    let ohne_nummer = cortex
        .trim_start_matches(|z: char| z.is_ascii_digit())
        .trim_start_matches(['-', '_', ' '])
        .to_string();
    let namen = [cortex.to_string(), ohne_nummer];
    let (faecher, _) = crate::objekte::list(vault, crate::objekte::Typ::Fach)?;
    let passend: Vec<_> = faecher
        .iter()
        .filter(|f| !crate::umzug::cortexe_des_fachs(f, &namen).is_empty())
        .collect();
    let [fach] = passend.as_slice() else {
        return Ok(None);
    };
    Ok(fach.id())
}

/// The topics of a Cortex (0.8, G1): finds the matching `Fach` (ignoring a leading sorting number
/// like `09-`, as in [`super::whiteboards::cortex_des_themas`]) and returns its topics sorted by
/// title and ID. Empty when no single `Fach` matches.
pub fn themen_des_cortex(vault: &Vault, cortex: &str) -> Result<Vec<CortexThema>> {
    let Some(fach_id) = fach_des_cortex(vault, cortex)? else {
        return Ok(Vec::new());
    };
    let fach_str = fach_id.to_string();
    let (themen, _) = crate::objekte::list(vault, crate::objekte::Typ::Thema)?;
    let mut liste: Vec<CortexThema> = themen
        .into_iter()
        .filter(|t| t.doc.get_str("fach") == Some(fach_str.as_str()))
        .filter_map(|t| {
            Some(CortexThema {
                id: t.id()?.to_string(),
                titel: t.titel().to_string(),
            })
        })
        .collect();
    liste.sort_by(|a, b| a.titel.cmp(&b.titel).then_with(|| a.id.cmp(&b.id)));
    Ok(liste)
}

/// Result of resolving a topic title or query against a candidate list (`MCP gleich App`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ThemaTreffer {
    Eindeutig(CortexThema),
    NichtGefunden,
    Mehrdeutig(Vec<CortexThema>),
}

/// Resolves `eingabe` against `themen` using one shared rule for App (`plan::beginne`) and MCP
/// (`lernstand`): exact case-insensitive title match first, then case-insensitive substring match;
/// more than one match is `Mehrdeutig`.
pub fn thema_aufloesen(themen: &[CortexThema], eingabe: &str) -> ThemaTreffer {
    let gesucht = eingabe.trim().to_lowercase();
    if gesucht.is_empty() {
        return ThemaTreffer::NichtGefunden;
    }
    let exakt: Vec<CortexThema> = themen
        .iter()
        .filter(|t| t.titel.trim().to_lowercase() == gesucht)
        .cloned()
        .collect();
    let treffer = if !exakt.is_empty() {
        exakt
    } else {
        themen
            .iter()
            .filter(|t| t.titel.to_lowercase().contains(&gesucht))
            .cloned()
            .collect()
    };
    match treffer.as_slice() {
        [t] => ThemaTreffer::Eindeutig(t.clone()),
        [] => ThemaTreffer::NichtGefunden,
        _ => ThemaTreffer::Mehrdeutig(treffer),
    }
}

fn pruefe_thema_in_liste(liste: &[CortexThema], thema: &str) -> Result<()> {
    if thema == THEMA_NEU || liste.iter().any(|t| t.id == thema) {
        return Ok(());
    }
    Err(abgelehnt(format!(
        "`thema` „{thema}“ steht nicht in der Themenliste des Cortex; erlaubt ist eine Themen-ID aus der Liste oder `{THEMA_NEU}`."
    )))
}

/// Checks a fixed topic ID against the Cortex's topic list (0.8, G1): accepts `"neu"` or an ID
/// from [`themen_des_cortex`]. Without a Cortex, only `"neu"` passes.
pub fn pruefe_thema(vault: &Vault, cortex: Option<&str>, thema: &str) -> Result<()> {
    if thema == THEMA_NEU {
        return Ok(());
    }
    let liste = match cortex {
        Some(c) => themen_des_cortex(vault, c)?,
        None => Vec::new(),
    };
    pruefe_thema_in_liste(&liste, thema)
}

fn feld(k: &str, f: F, v: &Value) -> std::result::Result<(), String> {
    let text = || v.as_str().ok_or_else(|| format!("`{k}` ist ein Text."));
    match f {
        F::Id => text()?
            .parse::<Id>()
            .map(|_| ())
            .map_err(|_| format!("`{k}` ist eine ID (ULID).")),
        F::Text(max) => {
            let s = text()?;
            laenge(k, s, 1, max)?;
            if s.contains(['\n', '\r']) && max <= MAX_TITEL {
                return Err(format!("`{k}` ist eine Zeile."));
            }
            Ok(())
        }
        F::Seite => v
            .as_u64()
            .filter(|n| *n >= 1)
            .map(|_| ())
            .ok_or_else(|| format!("`{k}` ist eine ganze Zahl ab 1.")),
        F::Index => v
            .as_u64()
            .map(|_| ())
            .ok_or_else(|| format!("`{k}` ist eine ganze Zahl ab 0.")),
        F::Wer => serde_json::from_value::<Wer>(v.clone())
            .map(|_| ())
            .map_err(|_| format!("`{k}` ist `tutor` oder `ich`.")),
        F::Werkzeug => matches!(v.as_str(), Some("stift" | "textmarker"))
            .then_some(())
            .ok_or_else(|| format!("`{k}` ist `stift` oder `textmarker`.")),
        F::Key => text()
            .ok()
            .filter(|s| crate::lernen::gueltiger_applet_key(s))
            .map(|_| ())
            .ok_or_else(|| format!("`{k}` ist ein Key aus `a-z`, `0-9` und `-`.")),
        F::Bool => v
            .is_boolean()
            .then_some(())
            .ok_or_else(|| format!("`{k}` ist `true` oder `false`.")),
        F::Wahl(w) => v
            .as_str()
            .filter(|s| w.contains(s))
            .map(|_| ())
            .ok_or_else(|| format!("`{k}` ist eines von: {}.", w.join(", "))),
        F::Texte => {
            let liste = v
                .as_array()
                .filter(|l| l.len() <= MAX_SCHRITTE)
                .ok_or_else(|| {
                    format!("`{k}` ist eine Liste von höchstens {MAX_SCHRITTE} Zeilen.")
                })?;
            liste.iter().try_for_each(|z| feld(k, F::Text(MAX_SATZ), z))
        }
        F::Ids => {
            let liste = v
                .as_array()
                .filter(|l| (1..=MAX_SCHRITTE).contains(&l.len()))
                .ok_or_else(|| format!("`{k}` ist eine Liste von 1 bis {MAX_SCHRITTE} IDs."))?;
            liste.iter().try_for_each(|z| feld(k, F::Id, z))
        }
        F::Eigen => Ok(()),
    }
}

/// The fields of the new events of 0.7 that have a form of their own.
fn eigen(art: &str, e: &Event) -> std::result::Result<(), String> {
    let zeile = |k: &str, s: &str, max: usize| {
        laenge(k, s, 1, max)?;
        match s.contains(['\n', '\r']) {
            true => Err(format!("`{k}` ist eine Zeile.")),
            false => Ok(()),
        }
    };
    let wert = |k: &str| e.get(k).cloned().unwrap_or(Value::Null);
    if art == "wb_blatt_geaendert" {
        use crate::loesungsblatt::{Herkunft, Zeile};
        let zeile: Zeile = serde_json::from_value(wert("womit"))
            .map_err(|f| format!("`womit` ist eine Zeile des Lösungsblatts: {f}"))?;
        if !zeile.vorher.is_empty() {
            return Err("`womit` ist die neue Zeile ohne `vorher`.".into());
        }
        if e.get("zeile").and_then(Value::as_str) != Some(zeile.id.to_string().as_str()) {
            return Err("`zeile` ist die `id` der Zeile in `womit`.".into());
        }
        zeile.pruefe().map_err(|f| format!("`womit`: {f}"))?;
        let herkunft: Herkunft =
            serde_json::from_value(wert("herkunft")).map_err(|f| format!("`herkunft`: {f}"))?;
        if herkunft != zeile.fassung.herkunft {
            return Err("`herkunft` ist dieselbe wie in `womit`.".into());
        }
    }
    if art == "wb_blatt_aufgedeckt" {
        let ids: Vec<crate::Id> = serde_json::from_value(wert("zeilen"))
            .map_err(|f| format!("`zeilen` ist eine Liste von Zeilen-IDs: {f}"))?;
        if ids.is_empty() {
            return Err("`zeilen` nennt mindestens eine Zeile.".into());
        }
    }
    if art == "wb_plan" {
        let schritte: Vec<WbPlanSchritt> = serde_json::from_value(wert("schritte"))
            .map_err(|f| format!("`schritte` ist eine Liste von `{{titel, teile?}}`: {f}"))?;
        if !(1..=MAX_SCHRITTE).contains(&schritte.len()) {
            return Err(format!("`schritte` hat 1 bis {MAX_SCHRITTE} Schritte."));
        }
        for (i, s) in schritte.iter().enumerate() {
            zeile(&format!("schritte[{i}].titel"), &s.titel, MAX_TITEL)?;
            if s.teile.len() > MAX_SCHRITTE {
                return Err(format!(
                    "`schritte[{i}].teile` hat höchstens {MAX_SCHRITTE} Teile."
                ));
            }
            for t in &s.teile {
                zeile(&format!("schritte[{i}].teile"), t, MAX_TITEL)?;
            }
        }
        if let Some(s) = e.get("sitzen") {
            serde_json::from_value::<Vec<usize>>(s.clone())
                .ok()
                .filter(|s| s.iter().all(|&i| i < schritte.len()))
                .ok_or("`sitzen` ist eine Liste von Nummern der Schritte, ab 0.")?;
        }
        if let Some(l) = e.get("lehre") {
            let lehre: Vec<WbLehre> = serde_json::from_value(l.clone()).map_err(|f| {
                format!("`lehre` ist eine Liste von `{{schritt, merkmal?, falle?, feynman?}}`: {f}")
            })?;
            for (i, l) in lehre.iter().enumerate() {
                if l.schritt >= schritte.len() {
                    return Err(format!("`lehre[{i}].schritt` gibt es im Plan nicht."));
                }
                for (feld, t) in [("merkmal", &l.merkmal), ("falle", &l.falle)] {
                    if let Some(t) = t {
                        zeile(&format!("lehre[{i}].{feld}"), t, MAX_TITEL)?;
                    }
                }
                if l.feynman.len() > MAX_FEYNMAN {
                    return Err(format!(
                        "`lehre[{i}].feynman` hat höchstens {MAX_FEYNMAN} Punkte."
                    ));
                }
                for (j, p) in l.feynman.iter().enumerate() {
                    zeile(&format!("lehre[{i}].feynman[{j}]"), p, MAX_TITEL)?;
                }
            }
        }
        if let Some(q) = e.get("quellen") {
            let quellen: Vec<Quelle> = serde_json::from_value(q.clone())
                .map_err(|f| format!("`quellen` ist eine Liste von Quellen: {f}"))?;
            if quellen.len() > MAX_QUELLEN {
                return Err(format!("`quellen` hat höchstens {MAX_QUELLEN} Quellen."));
            }
            for (i, q) in quellen.iter().enumerate() {
                block::pruefe_quelle(&format!("quellen[{i}]"), q)?;
            }
        }
        if let Some(s) = e.get("ausblend_stufe") {
            serde_json::from_value::<crate::gehirn::AusblendStufe>(s.clone()).map_err(|_| {
                "`ausblend_stufe` ist `voll_beispiel`, `letzter_schritt_fehlt`, \
                 `letzte_zwei_fehlen` oder `freie_aufgabe`."
            })?;
        }
        if let Some(stil) = e.get("stil") {
            let stil = stil
                .as_object()
                .filter(|s| s.len() <= MAX_STIL)
                .ok_or_else(|| {
                    format!("`stil` ist ein Objekt mit höchstens {MAX_STIL} Einstellungen.")
                })?;
            for (k, v) in stil {
                let wert = v.as_str().unwrap_or_default();
                if !name_zeichen(&k.replace('_', "-")) || zeile("stil", wert, 40).is_err() {
                    return Err(format!(
                        "`stil.{k}`: Name aus `a-z`, `0-9`, `_`, Wert ein Wort bis 40 Zeichen."
                    ));
                }
            }
        }
    }
    if art == "wb_abschnitt" {
        let fragen = e.get("fragen").and_then(Value::as_array);
        for (i, f) in fragen.into_iter().flatten().enumerate() {
            // The rules of `wb_frage`, which has the question's own ID.
            let mut m = f.as_object().cloned().unwrap_or_default();
            m.insert("frage".into(), Id::new().to_string().into());
            let el = als_frage(&m);
            super::pruefe_element(&el).map_err(|g| format!("`fragen[{i}]`: {g}"))?;
        }
    }
    crate::erklaer::pruefe_form(art, e)?;
    super::zuege::pruefe_form(art, e)?;
    super::abschluss::merken::pruefe_form(art, e)?;
    if art == "wb_lektion_start" {
        serde_json::from_value::<Vec<Id>>(wert("dateien"))
            .ok()
            .filter(|d| d.len() <= MAX_QUELLEN)
            .ok_or_else(|| format!("`dateien` ist eine Liste von höchstens {MAX_QUELLEN} IDs."))?;
    }
    if art == "wb_aufgeraeumt" {
        let aeste: Vec<WbZug> = serde_json::from_value(wert("aeste"))
            .map_err(|f| format!("`aeste` ist eine Liste von `{{ids, verschiebung}}`: {f}"))?;
        let mut n: usize = aeste.iter().map(|a| a.ids.len()).sum();
        if let Some(g) = e.get("gesetzt") {
            let gesetzt: Vec<WbGesetzt> = serde_json::from_value(g.clone())
                .map_err(|f| format!("`gesetzt` ist eine Liste von `{{striche, kachel}}`: {f}"))?;
            if gesetzt.iter().any(|x| x.striche.is_empty()) {
                return Err("`gesetzt`: jeder Eintrag braucht mindestens einen Strich.".into());
            }
            n += gesetzt.iter().map(|x| x.striche.len() + 1).sum::<usize>();
        }
        // shortcut: every moved or typeset id (~29 bytes) is in the line, so 64 KB hold about
        // 2 000; store per branch only its size if tidying more handwriting at once is ever needed.
        if n > MAX_AUFGERAEUMT {
            return Err(format!(
                "Zu viel Handschrift zum Aufräumen: {n} Striche und Kacheln müssten sich bewegen, \
                 auf einmal gehen höchstens {MAX_AUFGERAEUMT}. Fass die Notizen zusammen oder \
                 lösche, was nicht mehr gebraucht wird."
            ));
        }
    }
    if art == "wb_handschrift_ungelesen" {
        let striche: Vec<Id> = serde_json::from_value(wert("striche"))
            .map_err(|f| format!("`striche` ist eine Liste von Strich-IDs: {f}"))?;
        if striche.is_empty() || striche.len() > MAX_AUFGERAEUMT {
            return Err(format!("`striche` hat 1 bis {MAX_AUFGERAEUMT} Strich-IDs."));
        }
    }
    let punkte = e
        .get("punkte")
        .and_then(Value::as_array)
        .is_some_and(|p| !p.is_empty());
    if art == "wb_frage_offen" && (e.get("form") == Some(&json!("eigene_worte"))) != punkte {
        return Err(
            "`punkte` hat genau „In eigenen Worten“ (`eigene_worte`), dort mindestens einen."
                .into(),
        );
    }
    if art == "wb_teilaufgabe"
        && e.get("hilfe")
            .and_then(Value::as_u64)
            .is_some_and(|h| h > MAX_HILFE)
    {
        return Err(format!("`hilfe` ist 0 bis {MAX_HILFE}."));
    }
    // NO9b: the Feynman points he said of himself, numbered from 1 as the order lists them.
    if art == "wb_erklaeren" {
        if let Some(p) = e.get("punkte") {
            let gut = serde_json::from_value::<Vec<usize>>(p.clone()).is_ok_and(|p| {
                p.iter().all(|n| (1..=MAX_FEYNMAN).contains(n)) && p.windows(2).all(|w| w[0] < w[1])
            });
            if !gut {
                return Err(format!(
                    "`punkte` sind die Nummern der Feynman-Punkte, 1 bis {MAX_FEYNMAN}, aufsteigend."
                ));
            }
        }
    }
    if art == "wb_uebung" {
        if let Some(stufe) = e.get("stufe").and_then(Value::as_u64) {
            if e.get("tat") != Some(&json!("hilfe")) {
                return Err("`stufe` gibt es bei `wb_uebung` nur bei `tat: hilfe`.".into());
            }
            // 0.8.21 K2: the ladder before his start logs its stage too, up to the first step.
            if stufe > MAX_ANSATZ_HILFE {
                return Err(format!("`stufe` ist 1 bis {MAX_ANSATZ_HILFE}."));
            }
        }
        if e.contains_key("satz") && e.get("tat") != Some(&json!("angesagt")) {
            return Err("`satz` gibt es bei `wb_uebung` nur bei `tat: angesagt`.".into());
        }
    }
    if art == "wb_ansatz" {
        if !(e.contains_key("plan") && e.contains_key("schritt")
            || !e.contains_key("plan") && !e.contains_key("schritt") && e.contains_key("aufgabe"))
        {
            return Err(
                "`wb_ansatz` nennt `plan` und `schritt` oder, in der Karten-Kette, `aufgabe`."
                    .into(),
            );
        }
        let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
        if hilfe > MAX_ANSATZ_HILFE {
            return Err(format!("`hilfe` ist 0 bis {MAX_ANSATZ_HILFE}."));
        }
        match e.get("urteil").and_then(Value::as_str) {
            Some("allein") if hilfe > 0 => {
                return Err("`urteil: allein` gilt nur bei `hilfe: 0`.".into());
            }
            Some("nach_hilfe") if hilfe == 0 => {
                return Err("`urteil: nach_hilfe` braucht `hilfe` ab 1.".into());
            }
            _ => {}
        }
        if e.contains_key("grund") && e.get("urteil").and_then(Value::as_str) != Some("gezeigt") {
            return Err("`grund` gibt es nur bei `urteil: gezeigt`.".into());
        }
    }
    if art == "wb_zettel_geaendert"
        && !["text", "thema", "stand", "kachel", "geklaert"]
            .iter()
            .any(|k| e.contains_key(*k))
    {
        return Err(
            "`wb_zettel_geaendert` nennt mindestens ein Feld (`text`, `thema`, `stand`, `kachel`, `geklaert`)."
                .into(),
        );
    }
    if art == "wb_thema" {
        match e.get("thema") {
            None => return Err("Pflichtfeld `thema` fehlt.".into()),
            Some(Value::Null) => {}
            Some(Value::String(s)) if s.parse::<Id>().is_ok() => {}
            _ => return Err("`thema` ist eine Themen-ID (ULID) oder `null`.".into()),
        }
    }
    Ok(())
}

/// The form of an event: its art, its fields and nothing else. What needs the board or the log
/// (the block, the place pointed at, the answer) checks [`schreibe`].
pub(crate) fn pruefe(e: &Event) -> std::result::Result<(), String> {
    let art = e.get("art").and_then(Value::as_str).unwrap_or_default();
    let Some((_, pflicht, optional)) = ARTEN.iter().find(|(a, ..)| *a == art) else {
        return Err(format!(
            "`art` ist eines von: {}.",
            arten().collect::<Vec<_>>().join(", ")
        ));
    };
    for (k, _) in pflicht.iter() {
        if e.get(*k).is_none_or(Value::is_null) {
            return Err(format!("Pflichtfeld `{k}` fehlt."));
        }
    }
    let pdf = art.starts_with("wb_pdf_");
    for (k, v) in e.iter().filter(|(k, _)| *k != "art") {
        let bekannt = pflicht
            .iter()
            .chain(optional.iter())
            .chain(IMMER)
            .find(|(n, _)| n == k);
        match bekannt {
            Some((_, f)) => feld(k, *f, v)?,
            None => return Err(format!("`{k}` gibt es bei `{art}` nicht.")),
        }
    }
    if pdf {
        let quelle = e.get("quelle").map(|q| q.as_str().unwrap_or_default());
        if quelle.is_some_and(|q| q.parse::<Id>().is_err() && !crate::pdf::gueltige_quelle(q)) {
            return Err(
                "`quelle` ist die ID einer Quelle oder ein PDF-Pfad wie `Optik/Skript.pdf`.".into(),
            );
        }
        if quelle.is_none() && !e.contains_key("datei") {
            return Err(
                "Ein PDF-Ereignis nennt das PDF mit `datei` (feste Kennung) oder `quelle`.".into(),
            );
        }
    } else if let Some(q) = e.get("quelle") {
        let q: Quelle = serde_json::from_value(q.clone()).map_err(|f| {
            format!("`quelle` ist hier ein Objekt `{{datei?, pdf?, seite?, abschnitt?}}`: {f}")
        })?;
        block::pruefe_quelle("quelle", &q)?;
    }
    eigen(art, e)
}

/// The line `wb_block` of a block, for [`schreibe`]: the block under `block` instead of `id`, its
/// kind under `erklaerart`, because `art` of a line is the event.
pub fn block_ereignis(block: &Block, brett: &str) -> Event {
    let Ok(Value::Object(mut e)) = serde_json::to_value(block) else {
        unreachable!("a block is an object");
    };
    e.remove("id");
    if let Some(art) = e.remove("art") {
        e.insert("erklaerart".into(), art);
    }
    e.insert("block".into(), block.id.as_str().into());
    e.insert("brett".into(), brett.into());
    e.insert("art".into(), "wb_block".into());
    e.into_iter().collect()
}

/// The block on this whiteboard that says the same as `block`, step by step on the same tiles, if
/// there is one (Z1d, E10: the subscription laid the same block three times, „diesmal liegt er
/// wirklich da“). A tile counts by what it shows, not its ID or place, as he laid it again each
/// time; `stand` is the board with the tiles of this call. The same sentence on another tile is a
/// new block.
pub fn gleicher_block(
    vault: &Vault,
    stand: &super::BrettStand,
    block: &Block,
) -> Result<Option<String>> {
    let kachel = |id: &str| -> Value {
        let el = stand.elemente.iter().find(|l| l.element["id"] == id);
        el.map_or_else(
            || id.into(),
            |l| {
                let mut m = l.element.clone();
                let in_zelle = m.contains_key("col");
                for k in ["id", "x", "y"]
                    .into_iter()
                    .chain(super::matrix::FELDER.iter().copied())
                {
                    m.remove(k);
                }
                if in_zelle {
                    m.remove("b");
                    m.remove("h");
                }
                m.into()
            },
        )
    };
    let neu: Vec<(Value, Option<&str>)> = block
        .schritte
        .iter()
        .map(|s| (kachel(&s.kachel), s.satz.as_deref()))
        .collect();
    if neu.iter().all(|(_, satz)| satz.is_none()) {
        return Ok(None);
    }
    let log = lesen_ref(vault, Some(&stand.id))?;
    let gefunden = log
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))
        .find(|e| {
            let alt = e.get("schritte").and_then(Value::as_array);
            let alt: Vec<(Value, Option<&str>)> = alt
                .into_iter()
                .flatten()
                .map(|s| {
                    let k = kachel(s["kachel"].as_str().unwrap_or_default());
                    (k, s["satz"].as_str())
                })
                .collect();
            alt == neu
        })
        .and_then(|e| e.get("block").and_then(Value::as_str).map(str::to_string));
    Ok(gefunden)
}

/// The event of this `art` written last on this whiteboard with the same value under `key`.
fn frueher(vault: &Vault, art: &str, key: &str, e: &Event) -> Result<Option<Event>> {
    let alle = log::read_shared(&vault.path(ORDNER))?;
    Ok(alle
        .events
        .iter()
        .rev()
        .find(|f| {
            f.get("art").and_then(Value::as_str) == Some(art)
                && f.get(key) == e.get(key)
                && f.get("brett") == e.get("brett")
        })
        .cloned())
}

/// `feld` of `e` counts from 0 into a list of `n`.
fn im_bereich(e: &Event, feld: &str, n: usize, was: &str) -> std::result::Result<(), String> {
    match e.get(feld).and_then(Value::as_u64) {
        Some(i) if i >= n as u64 => Err(format!("`{feld}` ist {i}, {was} {n} (gezählt ab 0).")),
        _ => Ok(()),
    }
}

/// Shuffles multiple-choice options and remaps `richtig` indices using `schluessel` (the question
/// ULID) so the right answer does not stay at A when the tutor writes it first (Z5-K, code before
/// AI). Invalid shapes pass through unchanged for [`pruefe`] to refuse.
pub fn mische_optionen(optionen: &Value, richtig: &Value, schluessel: &str) -> (Value, Value) {
    let (Some(opt), Some(ri)) = (optionen.as_array(), richtig.as_array()) else {
        return (optionen.clone(), richtig.clone());
    };
    let n = opt.len();
    if n < 2 {
        return (optionen.clone(), richtig.clone());
    }
    let Some(indizes): Option<Vec<usize>> = ri
        .iter()
        .map(|v| v.as_u64().and_then(|u| usize::try_from(u).ok()))
        .collect()
    else {
        return (optionen.clone(), richtig.clone());
    };
    if indizes.iter().any(|&i| i >= n) {
        return (optionen.clone(), richtig.clone());
    }
    // FNV-1a over the question ULID, then splitmix64 steps for Fisher-Yates.
    let mut z: u64 = 0xcbf2_9ce4_8422_2325;
    for b in schluessel.as_bytes() {
        z ^= u64::from(*b);
        z = z.wrapping_mul(0x0100_0000_01b3);
    }
    let mut ordnung: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() {
        z = z.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut x = z;
        x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        x ^= x >> 31;
        ordnung.swap(i, (x as usize) % (i + 1));
    }
    let neu_opt: Vec<Value> = ordnung.iter().map(|&alt| opt[alt].clone()).collect();
    let mut neu_ri: Vec<usize> = indizes
        .iter()
        .filter_map(|&alt| ordnung.iter().position(|&o| o == alt))
        .collect();
    neu_ri.sort_unstable();
    (Value::Array(neu_opt), json!(neu_ri))
}

/// The question as a `frage` element, so its text, options and right answer follow the very
/// rules of the card (BRETT-K1).
pub(super) fn als_frage(e: &Event) -> Map<String, Value> {
    let mut el = Map::new();
    for k in ["text", "optionen", "richtig"] {
        el.insert(k.into(), e.get(k).cloned().unwrap_or_default());
    }
    el.insert("id".into(), e.get("frage").cloned().unwrap_or_default());
    el.insert("art".into(), "frage".into());
    for k in ["x", "y", "b", "h"] {
        el.insert(k.into(), 1.into());
    }
    el
}

/// The fixed ID of a PDF named by its `quelle`, and the Cortex it lies in: only for a file in a
/// Datei-Vault of this device, the one place files have such an ID. A path survives no move.
// shortcut: walks the PDF folders once per PDF event (`pdf::finde`), as `zeige_pdf` does; cache
// the answer per quelle if turning pages ever gets slow on a big Drive folder.
pub(super) fn pdf_datei(vault: &Vault, quelle: &str) -> Option<(Id, Option<String>)> {
    let pfad = crate::pdf::finde(vault, quelle).ok()??;
    dateien::vaults(vault).ok()?.into_iter().find_map(|dv| {
        let rel = pfad.strip_prefix(dv.pfad.as_deref()?).ok()?;
        let rel = rel.to_string_lossy().replace('\\', "/");
        let datei = dateien::dateien(vault, dv.id)
            .ok()?
            .into_iter()
            .find(|d| d.pfad == rel)?;
        let cortex = dateien::cortexe(vault, dv.id)
            .ok()?
            .into_iter()
            .find(|c| rel.starts_with(&format!("{c}/")));
        Some((datei.kennung, cortex))
    })
}

const SPERRE_DATEI: &str = "sitzungen.lock";

/// Cross-process write lock for `sitzungen/` (app and `lern-mcp`).
pub(crate) fn sperre(vault: &Vault) -> Result<crate::bruecke::SchreibSperre> {
    let pfad = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join(SPERRE_DATEI);
    crate::bruecke::sperre_an(&pfad, crate::bruecke::SPERRE_WARTEN)
}

/// Like [`schreibe`], for callers already holding [`sperre`].
pub(crate) fn schreibe_gesperrt(
    vault: &Vault,
    e: Event,
    jetzt: DateTime<FixedOffset>,
) -> Result<PathBuf> {
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    let e = fertig(vault, e, jetzt)?;
    log::append(&vault.path(ORDNER), &geraet, e)
}

/// Checks one event and appends it to this device's log in `sitzungen/`; `t` and `geraet` are
/// set here, and so are `cortex` (the whiteboard's, or the one a PDF lies in) and the `datei` of
/// a PDF named by `quelle`, where there are such. Refused, with nothing appended: an unknown
/// art or field, a whiteboard that does
/// not exist, a block that fails [`block::pruefe`] (so no sentence with LaTeX is ever logged),
/// a place on a tile that does not lie, an answer to a question never asked. Whether an answer
/// is right decides the core from the question in the log, not the caller.
pub fn schreibe(vault: &Vault, e: Event, jetzt: DateTime<FixedOffset>) -> Result<PathBuf> {
    let _sperre = sperre(vault)?;
    schreibe_gesperrt(vault, e, jetzt)
}

/// [`schreibe`] without writing: every check, gives the line as it would be appended.
pub fn fertig(vault: &Vault, mut e: Event, jetzt: DateTime<FixedOffset>) -> Result<Event> {
    let art = e
        .get("art")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let nein = |g: String| abgelehnt(format!("`{art}` abgelehnt: {g}"));
    e.remove("t");
    e.remove("geraet");
    if art == "wb_frage_beantwortet" {
        e.remove("richtig");
    }
    pruefe(&e).map_err(nein)?;
    let brett = e.get("brett").and_then(Value::as_str).map(str::to_string);
    match (art.as_str(), &brett) {
        ("wb_block", Some(b)) => {
            let mut roh = e.clone();
            for k in [
                "art",
                "brett",
                "cortex",
                "datei",
                "dauer_ms",
                "modell",
                "aufwand",
                "erstes_wort_ms",
                "werkzeug_runden",
            ] {
                roh.remove(k);
            }
            let id = roh.remove("block").unwrap_or_default();
            roh.insert("id".into(), id);
            if let Some(art) = roh.remove("erklaerart") {
                roh.insert("art".into(), art);
            }
            let block: Block =
                serde_json::from_value(Value::Object(roh)).map_err(|f| nein(format!("{f}")))?;
            block::pruefe(&super::lesen(vault, b)?, &block).map_err(nein)?;
        }
        ("wb_gezeigt", Some(b)) => {
            let stelle: Stelle =
                serde_json::from_value(e.get("stelle").cloned().unwrap_or(Value::Null))
                    .map_err(|f| nein(format!("`stelle`: {f}")))?;
            block::pruefe_stelle(&super::lesen(vault, b)?, "stelle", &stelle).map_err(nein)?;
        }
        ("wb_frage", Some(b)) => {
            let el = als_frage(&e);
            super::pruefe_element(&el).map_err(nein)?;
            if let Some(k) = super::fremdes_unterfeld(&el) {
                return Err(nein(format!("`{k}` gibt es bei `optionen` nicht.")));
            }
            if let Some(n) = e.get("nachsehen") {
                let stelle: Stelle = serde_json::from_value(n.clone())
                    .map_err(|f| nein(format!("`nachsehen`: {f}")))?;
                block::pruefe_stelle(&super::lesen(vault, b)?, "nachsehen", &stelle)
                    .map_err(nein)?;
            }
            if e.get("form") == Some(&json!("kontrollfrage")) {
                kontrollfrage(vault, b, &e).map_err(nein)?;
            }
            // 0.8.9, R6: once a lesson's start is held (`wb_einstieg` since its plan), its
            // questions were answered or skipped; the tutor asked them a second time. Without a
            // lesson „wie gut kann ich das noch?“ may come again.
            if e.get("form") == Some(&json!("einstieg")) {
                let verlauf = lesen(vault, Some(b))?;
                let art = |v: &Event, a: &str| v.get("art") == Some(&json!(a));
                let ab = verlauf.iter().rposition(|v| art(v, "wb_plan"));
                if ab.is_some_and(|ab| verlauf[ab..].iter().any(|v| art(v, "wb_einstieg"))) {
                    return Err(nein(
                        "Die Fragen am Anfang sind schon beantwortet oder übersprungen; stell \
                         keine weitere, beginn mit dem Schritt."
                            .into(),
                    ));
                }
            }
        }
        ("wb_frage_beantwortet", _) => {
            let frage = frueher(vault, "wb_frage", "frage", &e)?
                .ok_or_else(|| nein("Diese Frage wurde auf dem Whiteboard nie gestellt.".into()))?;
            let gewaehlt = e
                .get("gewaehlt")
                .and_then(Value::as_u64)
                .unwrap_or(u64::MAX);
            let n = frage
                .get("optionen")
                .and_then(Value::as_array)
                .map_or(0, Vec::len) as u64;
            if gewaehlt >= n {
                return Err(nein(format!(
                    "`gewaehlt` ist {gewaehlt}, die Frage hat {n} Antworten (gezählt ab 0)."
                )));
            }
            let richtig = frage.get("richtig") == Some(&json!([gewaehlt]));
            e.insert("richtig".into(), richtig.into());
        }
        ("wb_frage_bewertet", _) => {
            // Not „never asked“: the tutor read that as his question being lost (Z2, Z-E6).
            let frage = frueher(vault, "wb_frage_offen", "frage", &e)?.ok_or_else(|| {
                nein(
                    "Diese `frage`-ID gibt es auf dem Whiteboard nicht; ohne `frage` gilt die \
                     offene Frage."
                        .into(),
                )
            })?;
            let n = frage
                .get("punkte")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            im_bereich(&e, "punkt", n, "die Frage hat an Punkten").map_err(nein)?;
            if n > 0 && !e.contains_key("punkt") {
                return Err(nein(format!(
                    "Die Frage hat {n} Punkte; `punkt` nennt, welchen er traf (ab 0)."
                )));
            }
            // Counted here, like `richtig`: which attempt this was at this point of the question.
            let frueher = lesen(vault, brett.as_deref())?
                .iter()
                .filter(|f| {
                    f.get("art") == Some(&json!("wb_frage_bewertet"))
                        && f.get("frage") == e.get("frage")
                        && f.get("punkt") == e.get("punkt")
                })
                .count();
            e.insert("versuch".into(), (frueher as u64 + 1).into());
        }
        ("wb_einstieg", Some(b)) => {
            let hat_vorwissen = e.contains_key("satz")
                || e.contains_key("abgefragt")
                || e.contains_key("uebersprungene");
            match (e.contains_key("fragen"), e.get("uebersprungen")) {
                (false, None) if !hat_vorwissen => {
                    return Err(nein("Pflichtfeld `fragen` fehlt.".into()))
                }
                (true, Some(_)) | (false, Some(Value::Bool(false))) => {
                    return Err(nein(
                        "`uebersprungen` ist `true` und steht nur ohne `fragen`.".into(),
                    ))
                }
                _ => {}
            }
            let verlauf = lesen(vault, Some(b))?;
            // Only multiple choice asked as a start question (16. 11.), not open or check ones.
            let gestellt = |f: &Value| {
                verlauf.iter().any(|v| {
                    v.get("art") == Some(&json!("wb_frage"))
                        && v.get("form") == Some(&json!("einstieg"))
                        && v.get("frage") == Some(f)
                })
            };
            if let Some(f) = e
                .get("fragen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .find(|f| !gestellt(f))
            {
                return Err(nein(format!(
                    "Die Frage {f} ist keine Frage am Anfang dieses Whiteboards \
                     (`frage_stellen` mit `form` „einstieg“; offene und Kontrollfragen zählen nicht)."
                )));
            }
        }
        ("wb_abschnitt" | "wb_probe_bitte" | "wb_probe", _) => {
            crate::erklaer::pruefe_im_vault(vault, &e)?.map_err(nein)?;
        }
        ("wb_befehl", _) => crate::erklaer::befehl::pruefe(vault, &e)?.map_err(nein)?,
        ("wb_skizze", _) => {
            let plan = frueher(vault, "wb_plan", "plan", &e)?
                .ok_or_else(|| nein("Diesen Plan gibt es auf dem Whiteboard nicht.".into()))?;
            let n = plan
                .get("schritte")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if let Some(r) = e.get("rollen") {
                let ok = r.as_array().is_some_and(|l| {
                    l.len() == n
                        && l.iter().all(|x| {
                            x.as_str()
                                .is_some_and(|x| x.is_empty() || super::plan::ROLLEN.contains(&x))
                        })
                });
                if !ok {
                    return Err(nein(format!(
                        "`rollen` hat je Schritt des Plans einen Eintrag ({n}): leer oder eine von {}.",
                        super::plan::ROLLEN.join(", ")
                    )));
                }
            }
        }
        // A start in the chain has no plan to check (0.8.5, K4).
        ("wb_ansatz", _) if !e.contains_key("plan") => {}
        (
            "wb_schritt" | "wb_plan_ende" | "wb_teilaufgabe" | "wb_uebung" | "wb_selbst"
            | "wb_ansatz" | "wb_erklaeren",
            _,
        ) => {
            let plan = frueher(vault, "wb_plan", "plan", &e)?
                .ok_or_else(|| nein("Diesen Plan gibt es auf dem Whiteboard nicht.".into()))?;
            let schritte = plan
                .get("schritte")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            im_bereich(&e, "schritt", schritte.len(), "der Plan hat an Schritten").map_err(nein)?;
            // A `Value` without the key gives null, not a panic like the event itself.
            let teile = e
                .get("schritt")
                .and_then(Value::as_u64)
                .and_then(|i| schritte.get(i as usize)?["teile"].as_array())
                .map_or(0, Vec::len);
            im_bereich(&e, "teil", teile, "der Schritt hat an Teilen").map_err(nein)?;
        }
        ("wb_zettel_geaendert" | "wb_zettel_abgehakt", _)
            if frueher(vault, "wb_zettel_angelegt", "eintrag", &e)?.is_none() =>
        {
            return Err(nein(
                "Dieser Zettel-Eintrag wurde auf dem Whiteboard nie angelegt.".into(),
            ));
        }
        ("wb_thema", _) => {
            let alle = log::read_shared(&vault.path(ORDNER))?;
            let plan = alle
                .events
                .iter()
                .rev()
                .find(|f| {
                    f.get("art").and_then(Value::as_str) == Some("wb_plan")
                        && f.get("plan") == e.get("plan")
                })
                .ok_or_else(|| nein("Diesen Plan gibt es im Log nicht.".into()))?;
            if !e.contains_key("cortex") {
                if let Some(c) = plan.get("cortex").and_then(Value::as_str) {
                    e.insert("cortex".into(), c.into());
                }
            }
            if let Some(t) = e.get("thema").and_then(Value::as_str) {
                // A Cortex that matches no single subject has no list; then any topic of the vault
                // is allowed, as for the events this one corrects (old 0.7 plans, test point 15).
                let liste = match e.get("cortex").and_then(Value::as_str) {
                    Some(c) => themen_des_cortex(vault, c)?,
                    None => Vec::new(),
                };
                if !liste.is_empty() {
                    pruefe_thema_in_liste(&liste, t)?;
                } else {
                    let id: Id = t.parse().map_err(|_| {
                        nein("`thema` ist eine Themen-ID (ULID) oder `null`.".into())
                    })?;
                    let ok = crate::objekte::find(vault, id)?.is_some_and(|o| {
                        o.doc.get_str("typ") == Some(crate::objekte::Typ::Thema.as_str())
                    });
                    if !ok {
                        return Err(nein("Dieses Thema gibt es im Vault nicht.".into()));
                    }
                }
            }
        }
        _ => {}
    }
    // After the tile checks, which already fail on a missing board with their own message.
    // Cortex and file ID are filled in here, so no writer can forget them (test point 34).
    if let Some(b) = &brett {
        let (_, kopf) = super::finde(vault, b)?;
        if let Some(c) = kopf.cortex.filter(|_| !e.contains_key("cortex")) {
            e.insert("cortex".into(), c.into());
        }
    }
    // 0.8, G1: fixed topic ID on topic-bearing events when the Cortex has a topic list.
    // `wb_block` is intentionally excluded until 0.8 tutor tools stop sending free-text titles.
    if matches!(
        art.as_str(),
        "wb_plan"
            | "wb_teilaufgabe"
            | "wb_ansatz"
            | "wb_zettel_angelegt"
            | "wb_zettel_geaendert"
            | "wb_zettel_abgehakt"
    ) {
        if let (Some(c), Some(t)) = (
            e.get("cortex").and_then(Value::as_str),
            e.get("thema").and_then(Value::as_str),
        ) {
            if t != THEMA_NEU {
                let liste = themen_des_cortex(vault, c)?;
                if !liste.is_empty() {
                    pruefe_thema_in_liste(&liste, t)?;
                }
            }
        }
    }
    // The mark of the topic survives a move of the file only with its fixed ID.
    if let Some(Value::Object(q)) = e.get_mut("quelle") {
        let pdf = q.get("pdf").and_then(Value::as_str).map(str::to_string);
        if let Some((datei, _)) = pdf
            .filter(|_| !q.contains_key("datei"))
            .and_then(|p| pdf_datei(vault, &p))
        {
            q.remove("pdf");
            q.insert("datei".into(), datei.to_string().into());
        }
    }
    if art.starts_with("wb_pdf_") && !e.contains_key("datei") {
        let quelle = e.get("quelle").and_then(Value::as_str).unwrap_or_default();
        if let Some((datei, cortex)) = pdf_datei(vault, quelle) {
            e.remove("quelle");
            e.insert("datei".into(), datei.to_string().into());
            if let Some(c) = cortex.filter(|_| !e.contains_key("cortex")) {
                e.insert("cortex".into(), c.into());
            }
        }
    }
    e.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    // `log::append` adds `"geraet":"<device>"` after `fertig`; count that overhead here.
    // `wb_zug` carries up to `zuege::MAX_BYTES` in `zurueck` plus envelope fields.
    let geraet_overhead = vault.device()?.map_or(0, |d| {
        serde_json::to_string(&d).map_or(d.len() + 2, |s| s.len()) + 10
    });
    let max_zeile = if art == "wb_zug" {
        super::zuege::MAX_BYTES + MAX_ZEILE
    } else {
        MAX_ZEILE
    };
    if serde_json::to_string(&e)?.len() + geraet_overhead >= max_zeile {
        return Err(nein(format!(
            "Die Zeile wäre länger als {} KB.",
            max_zeile / 1024
        )));
    }
    Ok(e)
}

/// A check question (0.7, K3) needs where he looks on a wrong answer and comes after a block, at
/// most one per block: „nach einer Erklärung genau eine Frage“.
fn kontrollfrage(vault: &Vault, brett: &str, e: &Event) -> std::result::Result<(), String> {
    if !e.contains_key("nachsehen") {
        return Err(
            "Eine Kontrollfrage nennt mit `nachsehen` die Stelle, an der er bei einer \
                    falschen Antwort nachsieht."
                .into(),
        );
    }
    if super::plan::nur_zeigen(vault, brett).map_err(|f| f.to_string())? {
        return Err(
            "Zur Zwischenfrage mitten in der Lektion gibt es keine Kontrollfrage (Testpunkt 8)."
                .into(),
        );
    }
    let verlauf = lesen(vault, Some(brett)).map_err(|f| f.to_string())?;
    let art = |f: &Event, a: &str| f.get("art").and_then(Value::as_str) == Some(a);
    let Some(letzter) = verlauf.iter().rposition(|f| art(f, "wb_block")) else {
        return Err("Eine Kontrollfrage kommt nach einem Block, zu dem, was er erklärt.".into());
    };
    let schon = verlauf[letzter..]
        .iter()
        .any(|f| art(f, "wb_frage") && f.get("form") == Some(&json!("kontrollfrage")));
    match schon {
        true => Err("Es gibt nur eine Kontrollfrage je Block; zeig zuerst den nächsten.".into()),
        false => Ok(()),
    }
}

/// The points of an open question (`wb_frage_offen`) he has not hit yet, with their text, in
/// order: a point is filled once it has a `wb_frage_bewertet`. The tutor asks only for these.
pub fn leere_punkte(vault: &Vault, brett: &str, frage: &str) -> Result<Vec<(usize, String)>> {
    let verlauf = lesen(vault, Some(brett))?;
    let ist = |f: &Event, a: &str| {
        f.get("art") == Some(&json!(a)) && f.get("frage").and_then(Value::as_str) == Some(frage)
    };
    let gestellt = verlauf
        .iter()
        .rev()
        .find(|f| ist(f, "wb_frage_offen"))
        .ok_or_else(|| abgelehnt("Diese Frage wurde auf dem Whiteboard nie gestellt."))?;
    let getroffen: Vec<u64> = verlauf
        .iter()
        .filter(|f| ist(f, "wb_frage_bewertet"))
        .filter_map(|f| f.get("punkt")?.as_u64())
        .collect();
    Ok(gestellt
        .get("punkte")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter(|(i, _)| !getroffen.contains(&(*i as u64)))
        .map(|(i, p)| (i, p.as_str().unwrap_or_default().to_string()))
        .collect())
}

/// The empty points of a question: index and text.
pub type Leer = Vec<(usize, String)>;

/// The open question of this whiteboard still waiting for his answer, with its empty points: the
/// last `wb_frage_offen` with no `wb_block` or `wb_frage` after it (where the app's window ends
/// it, `offenesGespraech`), as long as „In eigenen Worten“ has an empty point or another form has
/// no `wb_frage_bewertet` yet. The chat that goes along with a turn has no tool calls in it, so
/// the tutor learns the ID from here (Z2, findings 7 and Z-E6).
pub fn offene_frage(vault: &Vault, brett: &str) -> Result<Option<(Event, Leer)>> {
    let verlauf = lesen(vault, Some(brett))?;
    let ist = |f: &Event, a: &str| f.get("art") == Some(&json!(a));
    let Some(f) = verlauf
        .iter()
        .rev()
        .take_while(|f| !ist(f, "wb_block") && !ist(f, "wb_frage"))
        .find(|f| ist(f, "wb_frage_offen"))
    else {
        return Ok(None);
    };
    let id = f.get("frage").and_then(Value::as_str).unwrap_or_default();
    let leer = leere_punkte(vault, brett, id)?;
    let offen = match f.get("form") == Some(&json!("eigene_worte")) {
        true => !leer.is_empty(),
        false => !verlauf
            .iter()
            .any(|e| ist(e, "wb_frage_bewertet") && e.get("frage") == f.get("frage")),
    };
    Ok(offen.then(|| (f.clone(), leer)))
}

/// FB2268: asks he back about the open question instead of answering, the tutor explains only
/// that and does not give away its own answer.
pub const OFFEN_NICHT_VERRATEN: &str = " Fragt er stattdessen nach (Begriff, Rechenschritt), \
    erklär nur genau das, verrat nie die Antwort auf diese offene Frage und gib sie ihm danach \
    wieder.";

/// [`offene_frage`] as the line of the tutor's context, `None` without one.
pub fn offene_frage_zeile(vault: &Vault, brett: &str) -> Result<Option<String>> {
    let Some((f, leer)) = offene_frage(vault, brett)? else {
        return Ok(None);
    };
    let text = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or_default();
    let mut z = format!(
        "Offene Frage ({}, `frage` {}): „{}“. Antwortet seine Nachricht darauf, halte sie mit \
         `frage_bewerten` fest",
        text("form"),
        text("frage"),
        text("text")
    );
    match text("form") {
        "eigene_worte" => {
            let punkte: Vec<String> = leer.iter().map(|(i, p)| format!("{i} „{p}“")).collect();
            z.push_str(&format!(
                ", je getroffenem Punkt eines; noch leer: {}. Frag nur nach dem Leeren.",
                punkte.join(", ")
            ));
        }
        "feynman" => z.push_str("; die nächste Frage stellst du wieder mit `frage_offen`."),
        _ => z.push_str("; dann zeig die Folge mit `brett_block`."),
    }
    z.push_str(OFFEN_NICHT_VERRATEN);
    z.push('\n');
    Ok(Some(z))
}

/// Summary of blocks already shown on `brett` for the tutor's context (Z4-K, Z-E6): earlier chat
/// turns omit their tool calls, so this tells the API which blocks actually ran on the board.
pub fn bloecke_zeile(vault: &Vault, brett: &str) -> Result<Option<String>> {
    let bloecke: Vec<Event> = lesen(vault, Some(brett))?
        .into_iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))
        .collect();
    if bloecke.is_empty() {
        return Ok(None);
    }
    let gesamt = bloecke.len();
    let ab = gesamt.saturating_sub(8);
    let teile: Vec<String> = bloecke[ab..]
        .iter()
        .map(|b| {
            let thema = b.get("thema").and_then(Value::as_str);
            let art = b
                .get("erklaerart")
                .and_then(Value::as_str)
                .unwrap_or("frei");
            let n = b
                .get("kacheln")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            match thema {
                Some(t) if !t.trim().is_empty() => format!("„{}“ ({art}, {n} Kacheln)", t.trim()),
                _ => format!("{art} ({n} Kacheln)"),
            }
        })
        .collect();
    Ok(Some(format!(
        "Bereits gezeigte Blöcke auf diesem Brett ({gesamt}, deren Werkzeugaufrufe im Chatverlauf \
         nicht mehr stehen): {}\n",
        teile.join(", ")
    )))
}

/// The `wb_…` events in log order, of one whiteboard or of all, still in the buffer of the log.
/// A call that only looks (the last event of a kind, a yes or no) reads them here instead of
/// through [`lesen`], which copies every event: 8 ms per call at 5000 events, and a block of the
/// tutor makes eight such calls (PA11).
pub struct Ereignisse {
    alle: std::sync::Arc<log::LogRead>,
    brett: Option<String>,
}

impl Ereignisse {
    pub fn iter(&self) -> impl DoubleEndedIterator<Item = &Event> + '_ {
        self.alle.events.iter().filter(move |e| {
            e.get("art")
                .and_then(Value::as_str)
                .is_some_and(|a| a.starts_with(PRAEFIX))
                && self
                    .brett
                    .as_deref()
                    .is_none_or(|b| e.get("brett").and_then(Value::as_str) == Some(b))
        })
    }
}

/// [`lesen`] without the copy.
pub fn lesen_ref(vault: &Vault, brett: Option<&str>) -> Result<Ereignisse> {
    Ok(Ereignisse {
        alle: log::read_shared(&vault.path(ORDNER))?,
        brett: brett.map(str::to_string),
    })
}

#[cfg(test)]
thread_local! {
    static LESEN_KOPIEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
pub(super) fn lesen_kopien() -> usize {
    LESEN_KOPIEN.with(std::cell::Cell::get)
}

/// The `wb_…` events in log order, of one whiteboard or of all.
pub fn lesen(vault: &Vault, brett: Option<&str>) -> Result<Vec<Event>> {
    #[cfg(test)]
    LESEN_KOPIEN.with(|n| n.set(n.get() + 1));
    Ok(lesen_ref(vault, brett)?.iter().cloned().collect())
}

/// A question into a running round (0.6, K3): appends `wb_unterbrochen` with the block shown last
/// and the tile of its last step, which is where the tutor was, and gives that tile back. KW4: with
/// his question word for word (cut to [`MAX_FRAGE`]), for the side tile it may become.
pub fn unterbrochen(
    vault: &Vault,
    kopf: &super::BrettKopf,
    frage: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<String>> {
    let verlauf = lesen(vault, Some(&kopf.id))?;
    let block = verlauf
        .iter()
        .rev()
        .find(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"));
    let kachel = block
        .and_then(|b| {
            b.get("schritte")?
                .as_array()?
                .last()?
                .get("kachel")?
                .as_str()
        })
        .map(str::to_string);
    let mut e = Event::new();
    e.insert("art".into(), "wb_unterbrochen".into());
    e.insert("brett".into(), kopf.id.as_str().into());
    if let Some(c) = &kopf.cortex {
        e.insert("cortex".into(), c.as_str().into());
    }
    if let Some(b) = block.and_then(|b| b.get("block")) {
        e.insert("block".into(), b.clone());
    }
    if let Some(k) = &kachel {
        e.insert("kachel".into(), k.as_str().into());
    }
    if let Some(f) = frage.map(str::trim).filter(|f| !f.is_empty()) {
        e.insert(
            "text".into(),
            f.chars().take(MAX_FRAGE).collect::<String>().into(),
        );
    }
    schreibe(vault, e, jetzt)?;
    Ok(kachel)
}

/// Characters of the cut-off request the tutor is told about.
const MAX_BITTE: usize = 300;

/// What the tutor reads with a question that cut his round off: `bitte` is what he was working
/// on, `kachel` where he was. Fixed words, so going on afterwards is not left to his mood.
pub fn zwischenfrage(bitte: &str, kachel: Option<&str>) -> String {
    let bitte: String = bitte
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_BITTE)
        .collect();
    let wo = kachel.map_or(String::new(), |k| format!(" (zuletzt bei Kachel {k})"));
    format!(
        "Zwischenfrage: Der Nutzer hat dich unterbrochen, während du an seiner Bitte „{bitte}“ \
         gearbeitet hast{wo}. Beantworte zuerst kurz seine Frage. Mach danach in derselben \
         Antwort von selbst dort weiter, wo du warst, ohne nachzufragen. Lenkt er um und will \
         statt dessen etwas anderes („nein, zeig mir …“), mach nicht weiter: zeig das Neue mit \
         `block.ersetzt: true`, dann spielt die App die alte Erklärung nicht weiter.\n"
    )
}

#[cfg(test)]
mod tests {
    use super::super::{anhaengen, anlegen};
    use super::*;

    const DATEI: &str = "01M75B3C08P1XPA7Z3DJ8FSSZ5";

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-14T10:00:00+01:00").unwrap()
    }

    fn ev(v: Value) -> Event {
        v.as_object().unwrap().clone()
    }

    /// A vault with one whiteboard and a `rechnung` of two lines on it.
    fn tafel() -> (tempfile::TempDir, Vault, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let brett = anlegen(&v, "Gauß", None, None, None).unwrap().id;
        let kachel = Id::new().to_string();
        let zeile = json!({"herkunft": "hergeleitet", "links": "$E \\cdot 4\\pi r^2$", "rechts": "$\\frac{Q}{\\varepsilon_0}$"});
        anhaengen(
            &v,
            &brett,
            ev(json!({"art": "brett_lege", "wer": "tutor", "element":
                {"art": "rechnung", "id": kachel, "x": 0, "y": 0, "zeilen": [zeile, zeile]}})),
            jetzt(),
        )
        .unwrap();
        (dir, v, brett, kachel)
    }

    fn grund(v: &Vault, e: Value) -> String {
        schreibe(v, ev(e), jetzt()).unwrap_err().to_string()
    }

    /// NO9b: the points he said are numbers of the Feynman points, from 1, ascending.
    #[test]
    fn the_points_of_an_explanation_are_numbers_from_one() {
        let (_d, v, brett, _) = tafel();
        let e = |p: Value| {
            json!({"art": "wb_erklaeren", "brett": brett, "plan": Id::new().to_string(),
                "schritt": 0, "urteil": "ohne_korrektur", "punkte": p})
        };
        for p in [
            json!([0]),
            json!([2, 1]),
            json!([1, 1]),
            json!([6]),
            json!(["a"]),
        ] {
            assert!(grund(&v, e(p.clone())).contains("Feynman-Punkte"), "{p}");
        }
        // A good list passes this check and meets the next one: the plan must be on the board.
        assert!(grund(&v, e(json!([1, 5]))).contains("Plan"));
    }

    #[test]
    fn an_interjection_is_logged_with_the_block_and_tile_the_tutor_was_at() {
        let (_d, v, brett, kachel) = tafel();
        let mut kopf = super::super::finde(&v, &brett).unwrap().1;
        // Before any block only the board is known.
        assert_eq!(unterbrochen(&v, &kopf, None, jetzt()).unwrap(), None);
        let block = Id::new().to_string();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_block", "brett": brett, "block": block, "kacheln": [kachel],
                "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Los."}]}),
            ),
            jetzt(),
        )
        .unwrap();
        kopf.cortex = Some("Optik".into());
        assert_eq!(
            unterbrochen(&v, &kopf, None, jetzt()).unwrap().as_deref(),
            Some(kachel.as_str())
        );
        let alle = lesen(&v, Some(&brett)).unwrap();
        let da: Vec<_> = alle
            .iter()
            .filter(|e| e["art"] == "wb_unterbrochen")
            .collect();
        assert_eq!(da.len(), 2);
        assert!(da[0].get("kachel").is_none() && da[0].get("block").is_none());
        assert_eq!(da[1]["kachel"], kachel.as_str());
        assert_eq!(da[1]["block"], block.as_str());
        assert_eq!(da[1]["cortex"], "Optik");
    }

    #[test]
    fn the_same_block_again_is_found_on_its_whiteboard() {
        let (_d, v, brett, kachel) = tafel();
        let block = |saetze: &[&str]| -> Block {
            let schritte: Vec<Value> = saetze
                .iter()
                .map(|s| json!({"kachel": kachel, "satz": s}))
                .collect();
            serde_json::from_value(json!({"id": Id::new().to_string(), "kacheln": [kachel],
                "schritte": schritte}))
            .unwrap()
        };
        let mut st = crate::bretter::lesen(&v, &brett).unwrap();
        let erster = block(&["Das ist die Kurve.", "Hier ist sie null."]);
        assert_eq!(gleicher_block(&v, &st, &erster).unwrap(), None);
        schreibe(&v, block_ereignis(&erster, &brett), jetzt()).unwrap();
        let wieder = block(&["Das ist die Kurve.", "Hier ist sie null."]);
        assert_eq!(
            gleicher_block(&v, &st, &wieder).unwrap(),
            Some(erster.id.clone())
        );
        let weiter = block(&["Das ist die Kurve.", "Am Rand wächst sie."]);
        assert_eq!(gleicher_block(&v, &st, &weiter).unwrap(), None);
        // The same sentences on another tile are a new block (review of Z1d-K, finding 5) ...
        let mut woanders = block(&["Das ist die Kurve.", "Hier ist sie null."]);
        woanders.schritte[1].kachel = Id::new().to_string();
        assert_eq!(gleicher_block(&v, &st, &woanders).unwrap(), None);
        // ... unless it shows the same, laid again elsewhere.
        let mut kopie = st.elemente[0].clone();
        kopie
            .element
            .insert("id".into(), woanders.schritte[1].kachel.clone().into());
        kopie.element.insert("x".into(), 60.into());
        st.elemente.push(kopie);
        assert_eq!(gleicher_block(&v, &st, &woanders).unwrap(), Some(erster.id));
    }

    #[test]
    fn the_line_of_an_interjection_names_the_request_on_one_line_and_the_tile() {
        let z = zwischenfrage("Zeig mir\nGauß", Some("K1"));
        assert!(z.contains("„Zeig mir Gauß“") && z.contains("(zuletzt bei Kachel K1)"));
        assert!(z.contains("von selbst dort weiter") && z.contains("`block.ersetzt: true`"));
        let lang = zwischenfrage(&"a".repeat(1000), None);
        assert!(
            lang.contains(&"a".repeat(MAX_BITTE)) && !lang.contains(&"a".repeat(MAX_BITTE + 1))
        );
        assert!(!lang.contains("Kachel"));
    }

    #[test]
    fn every_event_of_the_list_is_written_with_cortex_and_file_id() {
        let (_d, v, brett, kachel) = tafel();
        let (frage, block) = (Id::new().to_string(), Id::new().to_string());
        let (plan, offen) = (Id::new().to_string(), Id::new().to_string());
        let zettel_eintrag = Id::new().to_string();
        let html = r#"<p data-schritt="1" data-teil="linie">Linie</p>"#;
        let neu = crate::tafeln::neu(
            &v,
            "Linie",
            crate::tafeln::Quelle::Geruest(html),
            None,
            &[],
            jetzt(),
        );
        let erklaer = crate::tafeln::schreiben(&v, &neu.unwrap()).unwrap().id;
        let pdf = json!({"cortex": "09-Theoretische Physik III", "datei": DATEI, "seite": 42});
        let mit = |art: &str, mehr: Value| {
            let mut e = ev(pdf.clone());
            e.insert("art".into(), art.into());
            e.extend(ev(mehr));
            Value::Object(e)
        };
        let alle = vec![
            json!({"art": "wb_angelegt", "brett": brett, "titel": "Gauß", "cortex": "09-Theoretische Physik III"}),
            json!({"art": "wb_umbenannt", "brett": brett, "titel": "Gauß 2", "wer": "tutor"}),
            json!({"art": "wb_geoeffnet", "brett": brett}),
            json!({"art": "wb_block", "brett": brett, "block": block, "thema": "Punktladung",
                "erklaerart": "rechnen", "genauigkeit": "normal", "dauer_ms": 28000,
                "modell": "claude-sonnet-4-5", "aufwand": "medium", "erstes_wort_ms": 1200,
                "werkzeug_runden": 2,
                "quelle": {"datei": DATEI, "seite": 12, "abschnitt": "2.3 Gauß"},
                "kacheln": [kachel], "schritte": [
                    {"kachel": kachel, "zeile": 0, "teil": "start", "satz": "Wir starten beim Gesetz von Gauß."},
                    {"kachel": kachel, "zeile": 1, "teil": "ergebnis", "satz": "Die Fläche ist die der Kugel."}]}),
            json!({"art": "wb_weiter", "brett": brett, "block": block}),
            json!({"art": "wb_frage", "brett": brett, "frage": frage, "text": "Wie fällt $E$ ab?",
                "optionen": [{"text": "mit $1/r$"}, {"text": "mit $1/r^2$", "erklaerung": "Kugelfläche"}],
                "richtig": [1], "form": "kontrollfrage", "nachsehen": {"kachel": kachel, "zeile": 1}}),
            json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": frage, "gewaehlt": 1}),
            json!({"art": "wb_frage_uebergangen", "brett": brett, "frage": frage, "weiss_nicht": true}),
            json!({"art": "wb_unterbrochen", "brett": brett, "kachel": kachel, "block": block,
                "text": "Warum?"}),
            json!({"art": "wb_nebenkachel", "brett": brett, "plan": plan, "schritt": 1,
                "kachel": kachel, "sorte": "frage", "nummer": "2a", "text": "Warum?", "an": kachel}),
            json!({"art": "wb_gezeigt", "brett": brett, "wer": "ich", "stelle": {"kachel": kachel, "zeile": 1}}),
            json!({"art": "wb_pdf_geoeffnet", "cortex": "09-Theoretische Physik III", "datei": DATEI}),
            mit("wb_pdf_seite", json!({"wer": "tutor"})),
            mit(
                "wb_pdf_ausschnitt",
                json!({"brett": brett, "kachel": kachel}),
            ),
            mit("wb_pdf_gezeichnet", json!({"werkzeug": "textmarker"})),
            mit("wb_pdf_notiz", json!({"wer": "ich", "notiz": "n-1"})),
            mit("wb_pdf_frage", json!({"notiz": "n-1"})),
            mit("wb_pdf_antwort", json!({"notiz": "n-1"})),
            json!({"art": "wb_vorlage", "brett": brett, "vorlage": "funktion", "kachel": kachel}),
            json!({"art": "wb_gebaut", "brett": brett, "applet": "Fadenpendel", "datei": DATEI}),
            json!({"art": "wb_feedback", "brett": brett, "kachel": kachel, "text": "Achsen größer",
                "block": block, "betrifft": "darstellung", "gut": false}),
            json!({"art": "wb_feedback_gemerkt", "brett": brett, "text": "Achsenbeschriftung größer"}),
            json!({"art": "wb_beobachtung", "thema": Id::new().to_string(), "text": "Verwechselt Feder- und Fadenpendel."}),
            json!({"art": "wb_vorlesung", "themen": [Id::new().to_string()], "text": "Optik, Linsen."}),
            json!({"art": "wb_feedback_zurueck", "brett": brett}),
            json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
                "schritte": [{"titel": "Fluss", "teile": ["Skizze", "Formel"]}, {"titel": "Gauß"}],
                "quellen": [{"datei": DATEI, "abschnitt": "Kapitel 2, Gaußsches Gesetz"}],
                "stil": {"sprache": "einfach", "genauigkeit": "normal"}}),
            json!({"art": "wb_skizze", "brett": brett, "plan": plan, "ziel": "Er berechnet das Feld einer Linienladung",
                "huerde": "Der Deckel trägt zum Fluss bei", "rollen": ["bild", ""]}),
            json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": 0, "teil": 1}),
            json!({"art": "wb_plan_ende", "brett": brett, "plan": plan}),
            json!({"art": "wb_quelle_gelesen", "datei": DATEI, "cortex": "09-Theoretische Physik III",
                "text": "Skriptum.pdf: Seiten 12, 13 gelesen"}),
            json!({"art": "wb_einstieg", "brett": brett, "uebersprungen": true, "plan": plan}),
            json!({"art": "wb_frage_offen", "brett": brett, "frage": offen, "form": "eigene_worte",
                "text": "Erklär das Gesetz von Gauß.", "punkte": ["Fluss", "eingeschlossene Ladung"]}),
            json!({"art": "wb_frage_bewertet", "brett": brett, "frage": offen, "urteil": "nachfrage",
                "punkt": 1, "versuch": 2}),
            json!({"art": "wb_teilaufgabe", "brett": brett, "plan": plan, "schritt": 0, "teil": 0,
                "hilfe": 2, "theorie": true, "angetippt": false}),
            json!({"art": "wb_uebung", "brett": brett, "plan": plan, "tat": "angetippt",
                "kachel": kachel, "zeile": 1}),
            json!({"art": "wb_abschluss", "brett": brett, "allein": ["Fluss"], "mit_hilfe": [],
                "offen": ["Vorzeichen"], "gedankenbild": "Feldlinien zählen",
                "quelle": {"datei": DATEI, "seite": 12}}),
            json!({"art": "wb_aufgeraeumt", "brett": brett,
                "aeste": [{"ids": [frage], "verschiebung": [12, -3.5]}],
                "gesetzt": [{"striche": [frage], "kachel": kachel}]}),
            json!({"art": "wb_aufgeraeumt_zurueck", "brett": brett}),
            json!({"art": "wb_handschrift_ungelesen", "brett": brett, "striche": [frage]}),
            json!({"art": "wb_schau", "brett": brett, "bild": "anhang/wb/x.png"}),
            json!({"art": "wb_ueberarbeite", "brett": brett, "kachel": kachel}),
            json!({"art": "wb_ueberarbeite_ende", "brett": brett, "kachel": kachel}),
            json!({"art": "wb_abspiel", "brett": brett, "plan": plan, "abschnitte": plan, "bis": 2}),
            json!({"art": "wb_zwischenschritt", "brett": brett, "plan": plan, "nach": 1,
                "titel": "Zwischenrechnung"}),
            json!({"art": "wb_selbst", "brett": brett, "plan": plan, "selbst": false}),
            json!({"art": "wb_uebung_start", "datei": DATEI, "blatt": "Blatt 5.pdf",
                "cortex": "09-Theoretische Physik III"}),
            json!({"art": "wb_lektion_start", "dateien": [DATEI], "was": "Gaußsches Gesetz",
                "seite": "quellen", "cortex": "09-Theoretische Physik III"}),
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "teil": 0,
                "urteil": "allein", "hilfe": 0, "satz": "Ich nutze die Kugelsymmetrie.", "thema": "neu"}),
            json!({"art": "wb_zettel_angelegt", "brett": brett, "eintrag": zettel_eintrag,
                "zettelart": "frage", "text": "Warum fällt das Feld quadratisch ab?",
                "thema": "neu", "gute_frage": true, "geklaert": false, "nummer": 1, "kachel": kachel}),
            json!({"art": "wb_zettel_geaendert", "brett": brett, "eintrag": zettel_eintrag,
                "geklaert": true}),
            json!({"art": "wb_zettel_abgehakt", "brett": brett, "eintrag": zettel_eintrag,
                "geklaert": true, "kachel": kachel}),
            json!({"art": "wb_zettel_offen", "brett": brett, "offen": true, "zettelart": "frage"}),
            json!({"art": "wb_thema", "plan": plan, "thema": null}),
            json!({"art": "wb_kachel_gelegt", "brett": brett, "kachel": kachel, "kachelart": "notiz",
                "datei": DATEI}),
            json!({"art": "wb_notiz_geaendert", "brett": brett, "kachel": kachel, "datei": DATEI}),
            json!({"art": "wb_blatt_geaendert", "brett": brett, "loesungsblatt": frage,
                "tat": "ersetzt", "abschnitt": offen, "zeile": kachel, "herkunft": "angesagt",
                "womit": {"id": kachel, "art": "formel", "formel": "$E = 0$", "herkunft": "angesagt"}}),
            json!({"art": "wb_blatt_aufgedeckt", "brett": brett, "loesungsblatt": frage,
                "zeilen": [kachel], "wie": "klick"}),
            json!({"art": "wb_erklaeren", "brett": brett, "plan": plan, "schritt": 0, "teil": 0,
                "urteil": "mit_korrektur"}),
            json!({"art": "wb_abschnitt", "brett": brett, "plan": plan, "punkt": 0, "tafel": erklaer,
                "drehbuch": [{"satz": "Die Linie.", "befehle": [{"schritt": 1}]}],
                "fragen": [{"text": "Wie fällt $E$ ab?", "optionen": [{"text": "$1/r$"}, {"text": "$1/r^2$"}], "richtig": [0]}],
                "formeln": ["$E = \\frac{\\lambda}{2\\pi\\varepsilon_0 r}$"]}),
            json!({"art": "wb_probe_bitte", "brett": brett, "plan": plan, "tafel": erklaer, "breite": 960, "hoehe": 540}),
            json!({"art": "wb_probe", "brett": brett, "plan": plan, "tafel": erklaer, "schritte": 1,
                "teile": [{"name": "linie", "ab": 1}], "regler": [], "befunde": []}),
            json!({"art": "wb_befehl", "brett": brett, "plan": plan, "punkt": 0, "zeile": 0,
                "tafel": erklaer, "befehle": [{"zeige": {"art": "kreis", "teil": "linie"}}]}),
            json!({"art": "wb_abschluss_vorschlag", "brett": brett, "plan": plan,
                "merken": ["Symmetrie zuerst."], "karten": [],
                "formeln": [{"formel": "$E = 0$", "herkunft": "hergeleitet", "marke": "hergeleitet",
                    "warum": "Folgt aus der Symmetrie."}]}),
            json!({"art": "wb_abschluss_entschieden", "brett": brett, "plan": plan,
                "merken": [], "karten": [], "formeln": [{"formel": "$E = 0$", "marke": "auswendig"}]}),
            json!({"art": "wb_bau_auftrag", "brett": brett, "bau": kachel, "was": "Ein Bild dazu",
                "an": kachel, "schritt": 1, "text": "Warum?"}),
            json!({"art": "wb_bau_start", "brett": brett, "bau": kachel}),
            json!({"art": "wb_bau_ende", "brett": brett, "bau": kachel, "kachel": kachel}),
            json!({"art": "wb_bau_fehler", "brett": brett, "bau": kachel, "grund": "abgebrochen"}),
            json!({"art": "wb_zug", "brett": brett, "zug": plan,
                "zurueck": [{"art": "brett_weg", "wer": "ich", "id": "K1"}]}),
            json!({"art": "wb_zug_zurueck", "brett": brett, "zug": plan}),
            json!({"art": "wb_kachel", "brett": brett, "plan": plan, "schritt": 0, "tat": "tafel",
                "kachel": kachel}),
        ];
        // The mark of the topic (0.7, K7): every event but the PDF ones takes a `quelle`.
        let stelle = json!({"datei": DATEI, "seite": 12, "abschnitt": "2.3 Gauß"});
        for e in &alle {
            let mut e = ev(e.clone());
            if !e["art"].as_str().unwrap().starts_with("wb_pdf_") {
                e.entry("quelle").or_insert(stelle.clone());
            }
            schreibe(&v, e.clone(), jetzt()).unwrap_or_else(|f| panic!("{e:?}: {f}"));
        }
        let log = lesen(&v, None).unwrap();
        assert!(log
            .iter()
            .filter(|e| !e["art"].as_str().unwrap().starts_with("wb_pdf_"))
            .all(|e| e["quelle"]["datei"] == DATEI));
        let geschrieben: Vec<&str> = log.iter().map(|e| e["art"].as_str().unwrap()).collect();
        // Every art of the table has its case here.
        assert_eq!(geschrieben, arten().collect::<Vec<_>>());
        assert!(log
            .iter()
            .all(|e| e["geraet"] == "pc" && e["t"] == "2026-11-14T10:00:00+01:00"));
        assert_eq!(log[11]["cortex"], "09-Theoretische Physik III");
        assert_eq!(log[11]["datei"], DATEI);
        // Test point 43: each sentence hangs on its step.
        assert_eq!(
            log[3]["schritte"][1]["satz"],
            "Die Fläche ist die der Kugel."
        );
        // Events without a whiteboard (PDF, a source read before Go, wb_thema) are not this board's.
        assert_eq!(lesen(&v, Some(&brett)).unwrap().len(), alle.len() - 12);
        // One line per event, keys sorted (rule 8).
        let text = std::fs::read_to_string(v.path(ORDNER).join("pc-2026-11.jsonl")).unwrap();
        assert!(text
            .lines()
            .nth(2)
            .unwrap()
            .starts_with(r#"{"art":"wb_geoeffnet","brett":"#));
    }

    #[test]
    fn a_step_and_a_point_count_into_what_was_planned_and_asked() {
        let (_d, v, brett, _) = tafel();
        let (plan, frage) = (Id::new().to_string(), Id::new().to_string());
        for e in [
            json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "uebung",
                "blatt": "Blatt 5", "theorie_zuerst": false, "selbst": true,
                "schritte": [{"titel": "Aufgabe 1", "teile": ["a", "b"]}, {"titel": "Aufgabe 2"}]}),
            json!({"art": "wb_frage_offen", "brett": brett, "frage": frage, "form": "feynman",
                "text": "Aber wieso?"}),
        ] {
            schreibe(&v, ev(e), jetzt()).unwrap();
        }
        let schritt = |schritt: u64, teil: Option<u64>| {
            let mut e =
                json!({"art": "wb_schritt", "brett": brett, "plan": plan, "schritt": schritt});
            if let Some(t) = teil {
                e["teil"] = json!(t);
            }
            e
        };
        schreibe(&v, ev(schritt(0, Some(1))), jetzt()).unwrap();
        schreibe(&v, ev(schritt(1, None)), jetzt()).unwrap();
        assert!(grund(&v, schritt(2, None)).contains("der Plan hat an Schritten 2"));
        assert!(grund(&v, schritt(0, Some(2))).contains("der Schritt hat an Teilen 2"));
        assert!(grund(&v, schritt(1, Some(0))).contains("der Schritt hat an Teilen 0"));
        let urteil = |punkt: Value| json!({"art": "wb_frage_bewertet", "brett": brett, "frage": frage, "urteil": "korrigiert", "punkt": punkt});
        assert!(grund(&v, urteil(json!(0))).contains("die Frage hat an Punkten 0"));
    }

    fn block(v: &Vault, brett: &str, kachel: &str) {
        let e = json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
            "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Los."}]});
        schreibe(v, ev(e), jetzt()).unwrap();
    }

    /// 0.7, K3 (test point 6): after an explanation one check question, with the place he looks
    /// at when he answers wrong, so the tutor gives nothing away.
    #[test]
    fn a_check_question_follows_a_block_names_where_to_look_and_comes_once_per_block() {
        let (_d, v, brett, kachel) = tafel();
        let frage = |form: Option<&str>, nachsehen: Option<Value>| {
            let mut e = json!({"art": "wb_frage", "brett": brett, "frage": Id::new().to_string(),
                "text": "?", "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [1]});
            if let Some(f) = form {
                e["form"] = f.into();
            }
            if let Some(n) = nachsehen {
                e["nachsehen"] = n;
            }
            e
        };
        let da = || Some(json!({"kachel": kachel, "zeile": 1}));
        let kontrolle = || frage(Some("kontrollfrage"), da());
        assert!(grund(&v, kontrolle()).contains("nach einem Block"));
        block(&v, &brett, &kachel);
        assert!(grund(&v, frage(Some("kontrollfrage"), None)).contains("`nachsehen`"));
        let weg = Some(json!({"kachel": kachel, "zeile": 2}));
        assert!(grund(&v, frage(Some("kontrollfrage"), weg)).contains("2 Zeilen"));
        schreibe(&v, ev(kontrolle()), jetzt()).unwrap();
        assert!(grund(&v, kontrolle()).contains("eine Kontrollfrage je Block"));
        // A question he asked for, or one in between, is not the check question.
        schreibe(&v, ev(frage(None, None)), jetzt()).unwrap();
        block(&v, &brett, &kachel);
        schreibe(&v, ev(kontrolle()), jetzt()).unwrap();
        let log = lesen(&v, Some(&brett)).unwrap();
        let gestellt: Vec<_> = log.iter().filter(|e| e["art"] == "wb_frage").collect();
        assert_eq!(gestellt.len(), 3);
        assert_eq!(
            gestellt[2]["nachsehen"],
            json!({"kachel": kachel, "zeile": 1})
        );
    }

    /// 0.7, K3 (test points 7, 27, 28): the core counts the attempt and knows which points of
    /// „In eigenen Worten“ are still empty, so the tutor asks only for those.
    #[test]
    fn an_open_question_counts_attempts_and_knows_the_empty_points() {
        let (_d, v, brett, _) = tafel();
        let (worte, wieso) = (Id::new().to_string(), Id::new().to_string());
        let offen = |frage: &str, form: &str, punkte: Option<Value>| {
            let mut e = json!({"art": "wb_frage_offen", "brett": brett, "frage": frage,
                "form": form, "text": "Sag es in deinen Worten."});
            if let Some(p) = punkte {
                e["punkte"] = p;
            }
            e
        };
        let drei = || {
            Some(json!([
                "Phase: ein Berg",
                "Gruppe: das Paket",
                "verschieden"
            ]))
        };
        assert!(grund(&v, offen(&worte, "eigene_worte", None)).contains("`punkte`"));
        assert!(grund(&v, offen(&worte, "eigene_worte", Some(json!([])))).contains("`punkte`"));
        assert!(grund(&v, offen(&wieso, "feynman", drei())).contains("`punkte`"));
        schreibe(&v, ev(offen(&worte, "eigene_worte", drei())), jetzt()).unwrap();
        schreibe(&v, ev(offen(&wieso, "feynman", None)), jetzt()).unwrap();
        let leer = |frage: &str| -> Vec<usize> {
            leere_punkte(&v, &brett, frage)
                .unwrap()
                .into_iter()
                .map(|(i, _)| i)
                .collect()
        };
        assert_eq!(leer(&worte), [0, 1, 2]);
        let urteil = |frage: &str, urteil: &str, punkt: Option<u64>| {
            let mut e = json!({"art": "wb_frage_bewertet", "brett": brett, "frage": frage,
                "urteil": urteil, "versuch": 7, "text": "der Berg"});
            if let Some(p) = punkt {
                e["punkt"] = p.into();
            }
            e
        };
        assert!(grund(&v, urteil(&worte, "allein", None)).contains("`punkt`"));
        for (frage, u, punkt) in [
            (&worte, "allein", Some(0)),
            (&worte, "korrigiert", Some(1)),
            (&worte, "nachfrage", Some(1)),
            (&wieso, "korrigiert", None),
            (&wieso, "allein", None),
        ] {
            schreibe(&v, ev(urteil(frage, u, punkt)), jetzt()).unwrap();
        }
        assert_eq!(leer(&worte), [2]);
        assert_eq!(
            leere_punkte(&v, &brett, &worte).unwrap()[0].1,
            "verschieden"
        );
        assert!(leer(&wieso).is_empty());
        // What the caller sent as `versuch` does not count: the core counts per question and point.
        let versuche: Vec<_> = lesen(&v, Some(&brett))
            .unwrap()
            .iter()
            .filter(|e| e["art"] == "wb_frage_bewertet")
            .map(|e| e["versuch"].as_u64().unwrap())
            .collect();
        assert_eq!(versuche, [1, 1, 2, 1, 2]);
        let fremd = Id::new().to_string();
        assert!(leere_punkte(&v, &brett, &fremd)
            .unwrap_err()
            .to_string()
            .contains("nie gestellt"));
    }

    /// Z2, findings 7, 27, Z-E6: the next turn has no tool calls in its chat, so the context
    /// names the open question with its ID and empty points, until it is answered.
    #[test]
    fn the_open_question_stays_in_the_context_until_it_is_answered() {
        let (_d, v, brett, _) = tafel();
        assert_eq!(offene_frage_zeile(&v, &brett).unwrap(), None);
        let (worte, wieso) = (Id::new().to_string(), Id::new().to_string());
        let bewerte = |frage: &str, punkt: Option<u64>| {
            let mut e = json!({"art": "wb_frage_bewertet", "brett": brett, "frage": frage,
                "urteil": "allein"});
            if let Some(p) = punkt {
                e["punkt"] = p.into();
            }
            schreibe(&v, ev(e), jetzt()).unwrap();
        };
        schreibe(
            &v,
            ev(
                json!({"art": "wb_frage_offen", "brett": brett, "frage": worte,
                "form": "eigene_worte", "text": "Erklär Gauß.", "punkte": ["Fluss", "Ladung"]}),
            ),
            jetzt(),
        )
        .unwrap();
        let z = offene_frage_zeile(&v, &brett).unwrap().unwrap();
        assert!(z.contains(OFFEN_NICHT_VERRATEN), "{z}");
        assert!(
            z.contains(&worte) && z.contains("0 „Fluss“, 1 „Ladung“"),
            "{z}"
        );
        bewerte(&worte, Some(1));
        let z = offene_frage_zeile(&v, &brett).unwrap().unwrap();
        assert!(
            z.contains("noch leer: 0 „Fluss“.") && !z.contains("Ladung"),
            "{z}"
        );
        bewerte(&worte, Some(0));
        assert_eq!(offene_frage_zeile(&v, &brett).unwrap(), None);
        schreibe(
            &v,
            ev(
                json!({"art": "wb_frage_offen", "brett": brett, "frage": wieso,
                "form": "feynman", "text": "Aber wieso?"}),
            ),
            jetzt(),
        )
        .unwrap();
        let z = offene_frage_zeile(&v, &brett).unwrap().unwrap();
        assert!(
            z.contains(&wieso) && z.contains("wieder mit `frage_offen`"),
            "{z}"
        );
        bewerte(&wieso, None);
        assert_eq!(offene_frage(&v, &brett).unwrap(), None);
    }

    /// PR #651, Prüfer 1: as in the app (`offenesGespraech`), the next block ends a question
    /// answered only in part or not judged; else it stayed in the context for the whole board.
    #[test]
    fn the_next_block_ends_the_open_question_as_in_the_app() {
        let (_d, v, brett, kachel) = tafel();
        let frage = Id::new().to_string();
        let e = json!({"art": "wb_frage_offen", "brett": brett, "frage": frage,
            "form": "eigene_worte", "text": "Erklär Gauß.", "punkte": ["Fluss", "Ladung"]});
        schreibe(&v, ev(e), jetzt()).unwrap();
        assert!(offene_frage(&v, &brett).unwrap().is_some());
        block(&v, &brett, &kachel);
        assert_eq!(offene_frage(&v, &brett).unwrap(), None);
    }

    /// 0.7, K7 (test point 29): the questions at the start are lines of their own; `wb_einstieg`
    /// names only multiple choice questions `form: einstieg` asked on this whiteboard.
    #[test]
    fn the_start_names_only_start_questions_asked_on_this_whiteboard() {
        let (_d, v, brett, kachel) = tafel();
        let (mc, offen) = (Id::new().to_string(), Id::new().to_string());
        let einstieg =
            |fragen: Value| json!({"art": "wb_einstieg", "brett": brett, "fragen": fragen});
        assert!(grund(&v, einstieg(json!([mc]))).contains("keine Frage am Anfang"));
        for e in [
            json!({"art": "wb_frage", "brett": brett, "frage": mc, "text": "Wie fällt $E$ ab?",
                "optionen": [{"text": "mit $1/r$"}, {"text": "mit $1/r^2$"}], "richtig": [1],
                "form": "einstieg"}),
            json!({"art": "wb_frage_offen", "brett": brett, "frage": offen, "form": "eigene_worte",
                "text": "Diese Formel musst du können: Gauß.", "punkte": ["Fluss", "Ladung"]}),
        ] {
            schreibe(&v, ev(e), jetzt()).unwrap();
        }
        assert!(grund(&v, einstieg(json!([mc, Id::new().to_string()])))
            .contains("keine Frage am Anfang"));
        // Multiple choice only (16. 11.): an open question or a check question is refused.
        assert!(grund(&v, einstieg(json!([mc, offen]))).contains("keine Frage am Anfang"));
        let kontrolle = Id::new().to_string();
        block(&v, &brett, &kachel);
        schreibe(
            &v,
            ev(
                json!({"art": "wb_frage", "brett": brett, "frage": kontrolle, "text": "?",
            "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [1], "form": "kontrollfrage",
            "nachsehen": {"kachel": kachel, "zeile": 0}}),
            ),
            jetzt(),
        )
        .unwrap();
        assert!(grund(&v, einstieg(json!([mc, kontrolle]))).contains("Kontrollfragen zählen nicht"));
        // A question of another whiteboard does not count.
        let anderes = anlegen(&v, "Coulomb", None, None, None).unwrap().id;
        let fremd = json!({"art": "wb_einstieg", "brett": anderes, "fragen": [mc]});
        assert!(grund(&v, fremd).contains("keine Frage am Anfang"));
        schreibe(&v, ev(einstieg(json!([mc]))), jetzt()).unwrap();
        let log = lesen(&v, Some(&brett)).unwrap();
        assert_eq!(log.last().unwrap()["fragen"], json!([mc]));
        // „Überspringen“ (16. 11.): a line of its own, without questions.
        let weg = |e: Value| json!({"art": "wb_einstieg", "brett": brett, "uebersprungen": e});
        assert!(grund(&v, weg(json!(false))).contains("uebersprungen"));
        assert!(grund(&v, json!({"art": "wb_einstieg", "brett": brett})).contains("fragen"));
        let beides =
            json!({"art": "wb_einstieg", "brett": brett, "fragen": [mc], "uebersprungen": true});
        assert!(grund(&v, beides).contains("uebersprungen"));
        schreibe(&v, ev(weg(json!(true))), jetzt()).unwrap();
        let log = lesen(&v, Some(&brett)).unwrap();
        assert_eq!(log.last().unwrap()["uebersprungen"], true);
        // 0.8, I3: prior knowledge at the start of a lesson logs his sentence, what was checked,
        // and what was skipped (without 0.7's MC `fragen`).
        let vorwissen = json!({
            "art": "wb_einstieg",
            "brett": brett,
            "satz": "Brennweite ist wo parallele Strahlen sich treffen.",
            "abgefragt": ["Brennweite"],
            "uebersprungene": ["Brechungsgesetz"],
        });
        schreibe(&v, ev(vorwissen), jetzt()).unwrap();
        let log = lesen(&v, Some(&brett)).unwrap();
        let z = log.last().unwrap();
        assert_eq!(
            z["satz"],
            "Brennweite ist wo parallele Strahlen sich treffen."
        );
        assert_eq!(z["abgefragt"], json!(["Brennweite"]));
        assert_eq!(z["uebersprungene"], json!(["Brechungsgesetz"]));
        // 0.8.9, R6: without a lesson (`wb_plan`) „wie gut kann ich das noch?“ may come again.
        let wieder = json!({"art": "wb_frage", "brett": brett, "frage": Id::new().to_string(),
            "text": "Wie fällt $E$ ab?", "optionen": [{"text": "mit $1/r$"}, {"text": "mit $1/r^2$"}],
            "richtig": [1], "form": "einstieg"});
        schreibe(&v, ev(wieder), jetzt()).unwrap();
    }

    #[test]
    fn the_core_decides_whether_an_answer_is_right() {
        let (_d, v, brett, _) = tafel();
        let frage = Id::new().to_string();
        let antwort = |gewaehlt: u64| json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": frage, "gewaehlt": gewaehlt, "richtig": true});
        assert!(grund(&v, antwort(0)).contains("nie gestellt"));
        schreibe(
            &v,
            ev(
                json!({"art": "wb_frage", "brett": brett, "frage": frage, "text": "?",
                "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [1]}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(&v, ev(antwort(0)), jetzt()).unwrap();
        schreibe(&v, ev(antwort(1)), jetzt()).unwrap();
        assert!(grund(&v, antwort(2)).contains("2 Antworten"));
        let log = lesen(&v, Some(&brett)).unwrap();
        // What the caller sent as `richtig` does not count.
        assert_eq!(
            (&log[1]["richtig"], &log[2]["richtig"]),
            (&json!(false), &json!(true))
        );
        assert_eq!(log.len(), 3);
    }

    #[test]
    fn broken_events_are_refused_and_nothing_is_appended() {
        let (_d, v, brett, kachel) = tafel();
        let fremd = Id::new().to_string();
        let faelle = [
            (
                json!({"art": "wb_tanz", "brett": brett}),
                "`art` ist eines von",
            ),
            (
                json!({"art": "brett_lege", "brett": brett}),
                "`art` ist eines von",
            ),
            (json!({"art": "wb_geoeffnet"}), "Pflichtfeld `brett`"),
            (json!({"art": "wb_geoeffnet", "brett": fremd}), "Kein Brett"),
            (
                json!({"art": "wb_geoeffnet", "brett": brett, "datei": "Skript.pdf"}),
                "`datei` ist eine ID",
            ),
            (
                json!({"art": "wb_geoeffnet", "brett": brett, "laune": "gut"}),
                "`laune` gibt es",
            ),
            (
                json!({"art": "wb_geoeffnet", "brett": brett, "quelle": "a.pdf"}),
                "`quelle` ist hier ein Objekt",
            ),
            (
                json!({"art": "wb_geoeffnet", "brett": brett, "quelle": {"seite": 2}}),
                "`quelle` nennt die Datei",
            ),
            (
                json!({"art": "wb_schritt", "brett": brett, "plan": fremd, "schritt": 0}),
                "Diesen Plan gibt es",
            ),
            (
                json!({"art": "wb_frage_bewertet", "brett": brett, "frage": fremd, "urteil": "allein"}),
                "ohne `frage` gilt die offene Frage",
            ),
            (
                json!({"art": "wb_plan_ende", "brett": brett, "plan": fremd}),
                "Diesen Plan gibt es",
            ),
            (
                json!({"art": "wb_teilaufgabe", "brett": brett, "plan": fremd, "schritt": 0, "hilfe": 3}),
                "`hilfe` ist 0 bis 2",
            ),
            (
                json!({"art": "wb_plan", "brett": brett, "plan": fremd, "ablauf": "pause", "schritte": [{"titel": "a"}]}),
                "`ablauf` ist eines von: frei, lektion, uebung",
            ),
            (
                json!({"art": "wb_plan", "brett": brett, "plan": fremd, "ablauf": "frei", "schritte": []}),
                "1 bis 50 Schritte",
            ),
            (
                json!({"art": "wb_plan", "brett": brett, "plan": fremd, "ablauf": "frei",
                    "schritte": [{"titel": "a", "farbe": "rot"}]}),
                "`schritte` ist eine Liste",
            ),
            (
                json!({"art": "wb_plan", "brett": brett, "plan": fremd, "ablauf": "lektion",
                    "schritte": [{"titel": "a"}], "stil": {"sprache": "a\nb"}}),
                "`stil.sprache`",
            ),
            (
                json!({"art": "wb_skizze", "brett": brett, "plan": fremd, "ziel": "x"}),
                "Plan gibt es",
            ),
            (
                json!({"art": "wb_abschluss", "brett": brett, "allein": [""], "mit_hilfe": [], "offen": []}),
                "`allein`",
            ),
            (
                json!({"art": "wb_block", "brett": brett, "block": fremd, "kacheln": [kachel],
                    "erklaerart": "rechnen", "schritte": [{"kachel": kachel}]}),
                "schritte[0].teil` fehlt",
            ),
            (
                json!({"art": "wb_umbenannt", "brett": brett, "titel": "a\nb", "wer": "ich"}),
                "eine Zeile",
            ),
            (
                json!({"art": "wb_umbenannt", "brett": brett, "titel": "a", "wer": "hans"}),
                "`tutor` oder `ich`",
            ),
            (
                json!({"art": "wb_pdf_seite", "seite": 0, "wer": "ich", "datei": DATEI}),
                "ab 1",
            ),
            (
                json!({"art": "wb_pdf_seite", "seite": 1, "wer": "ich"}),
                "`datei` (feste Kennung) oder `quelle`",
            ),
            (
                json!({"art": "wb_pdf_seite", "seite": 1, "wer": "ich", "quelle": "../x"}),
                "PDF-Pfad",
            ),
            (
                json!({"art": "wb_pdf_gezeichnet", "seite": 1, "werkzeug": "pinsel", "datei": DATEI}),
                "`stift` oder `textmarker`",
            ),
            (
                json!({"art": "wb_vorlage", "brett": brett, "vorlage": "../x"}),
                "Key",
            ),
            (
                json!({"art": "wb_gezeigt", "brett": brett, "wer": "ich", "stelle": {"kachel": fremd}}),
                "liegt nicht",
            ),
            (
                json!({"art": "wb_gezeigt", "brett": brett, "wer": "ich", "stelle": {"kachel": kachel, "zeile": 2}}),
                "2 Zeilen",
            ),
            (
                json!({"art": "wb_frage", "brett": brett, "frage": fremd, "text": "?",
                "optionen": [{"text": "a"}], "richtig": [0]}),
                "2 bis 5",
            ),
            (
                json!({"art": "wb_frage", "brett": brett, "frage": fremd, "text": "?",
                "optionen": [{"text": "a", "tipp": "x"}, {"text": "b"}], "richtig": [0]}),
                "`tipp`",
            ),
            // Test point 43: a sentence with LaTeX never reaches the log.
            (
                json!({"art": "wb_block", "brett": brett, "block": fremd, "kacheln": [kachel],
                "schritte": [{"kachel": kachel, "satz": "Also $E = Q/r^2$."}]}),
                "ohne LaTeX",
            ),
            (
                json!({"art": "wb_block", "brett": brett, "block": fremd, "kacheln": [kachel],
                "schritte": [{"kachel": kachel, "tempo": 2}]}),
                "tempo",
            ),
        ];
        for (e, wort) in faelle {
            let g = grund(&v, e.clone());
            assert!(g.contains(wort), "{e}: {g}");
        }
        assert_eq!(lesen(&v, None).unwrap(), vec![]);
        // A PDF named by its path is fine where the file has no fixed ID.
        schreibe(
            &v,
            ev(json!({"art": "wb_pdf_geoeffnet", "quelle": "Optik/Skript.pdf", "t": "1999-01-01T00:00:00Z", "geraet": "x"})),
            jetzt(),
        )
        .unwrap();
        let log = lesen(&v, None).unwrap();
        assert_eq!(
            (&log[0]["geraet"], &log[0]["t"]),
            (&json!("pc"), &json!("2026-11-14T10:00:00+01:00"))
        );
    }

    #[test]
    fn multiple_choice_options_are_shuffled_and_evaluation_follows() {
        let (_d, v, brett, _) = tafel();
        let optionen = json!([
            {"text": "richtige Antwort"},
            {"text": "Falle eins"},
            {"text": "Falle zwei"},
            {"text": "Falle drei"},
        ]);
        let richtig = json!([0]);
        let mut positionen = std::collections::BTreeSet::new();
        for _ in 0..24 {
            let id = Id::new().to_string();
            let (gemischt, neu_richtig) = mische_optionen(&optionen, &richtig, &id);
            let idx = neu_richtig[0].as_u64().unwrap() as usize;
            assert_eq!(gemischt[idx]["text"], "richtige Antwort");
            assert_eq!(gemischt.as_array().unwrap().len(), 4);
            positionen.insert(idx);
        }
        assert!(
            positionen.len() > 1,
            "richtige Antwort darf nicht immer an A stehen: {positionen:?}"
        );

        // Logged shuffled question evaluates the remapped index as right and another as wrong.
        let id = Id::new().to_string();
        let (gemischt, neu_richtig) = mische_optionen(&optionen, &richtig, &id);
        let ziel = neu_richtig[0].as_u64().unwrap();
        let falsch = (ziel + 1) % 4;
        schreibe(
            &v,
            ev(
                json!({"art": "wb_frage", "brett": brett, "frage": id, "text": "Was stimmt?",
                "optionen": gemischt, "richtig": neu_richtig}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": id, "gewaehlt": ziel})),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": id, "gewaehlt": falsch})),
            jetzt(),
        )
        .unwrap();
        let antworten: Vec<bool> = lesen(&v, Some(&brett))
            .unwrap()
            .into_iter()
            .filter(|e| e["art"] == "wb_frage_beantwortet")
            .map(|e| e["richtig"].as_bool().unwrap())
            .collect();
        assert_eq!(antworten, [true, false]);

        // Invalid input passes through unchanged for `pruefe` to refuse.
        let kaputt = json!([{"text": "nur eine"}]);
        assert_eq!(mische_optionen(&kaputt, &richtig, &id), (kaputt, richtig));
    }

    /// LK1: the sketch needs its plan, and one role per step, each of the known ones or empty.
    #[test]
    fn wb_skizze_needs_its_plan_and_one_known_role_per_step() {
        let (_d, v, brett, _) = tafel();
        let plan = Id::new().to_string();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "lektion",
                "schritte": [{"titel": "Bild"}, {"titel": "Rechnung"}]}),
            ),
            jetzt(),
        )
        .unwrap();
        let skizze = |rollen: Value| {
            ev(
                json!({"art": "wb_skizze", "brett": brett, "plan": plan, "ziel": "x", "rollen": rollen}),
            )
        };
        schreibe(&v, skizze(json!(["bild", ""])), jetzt()).unwrap();
        schreibe(
            &v,
            ev(json!({"art": "wb_skizze", "brett": brett, "plan": plan, "ziel": "y"})),
            jetzt(),
        )
        .unwrap();
        for schlecht in [json!(["bild"]), json!(["bild", "tanz"]), json!("bild")] {
            let f = schreibe(&v, skizze(schlecht), jetzt())
                .unwrap_err()
                .to_string();
            assert!(f.contains("`rollen`"), "{f}");
        }
    }

    #[test]
    fn wb_ansatz_is_checked_against_plan_stage_and_verdict() {
        let (_d, v, brett, _) = tafel();
        let plan = Id::new().to_string();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "uebung",
                "schritte": [{"titel": "Aufgabe 1", "teile": ["a", "b"]}, {"titel": "Aufgabe 2"}]}),
            ),
            jetzt(),
        )
        .unwrap();

        for e in [
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "teil": 0,
                "urteil": "allein", "hilfe": 0, "satz": "Energieerhaltung ansetzen.", "thema": "neu"}),
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "teil": 1,
                "urteil": "nach_hilfe", "hilfe": 2, "satz": "Mit dem Skriptum."}),
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 1,
                "urteil": "gezeigt", "hilfe": 4}),
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 1,
                "urteil": "gezeigt", "hilfe": 0}),
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 1,
                "urteil": "uebersprungen", "hilfe": 1}),
            // 0.8.21 K2: the emergency exit, a said line, the ladder's stage up to the first step.
            json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 1,
                "urteil": "gezeigt", "hilfe": 0, "grund": "zeitdruck"}),
            json!({"art": "wb_uebung", "brett": brett, "plan": plan, "tat": "angesagt",
                "schritt": 0, "teil": 0, "satz": "pV = nRT"}),
            json!({"art": "wb_uebung", "brett": brett, "plan": plan, "tat": "hilfe", "stufe": 4}),
            json!({"art": "wb_uebung", "brett": brett, "plan": plan, "tat": "zeitdruck"}),
        ] {
            schreibe(&v, ev(e), jetzt()).unwrap();
        }
        for (e, wort) in [
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 1, "urteil": "uebersprungen", "hilfe": 0, "grund": "zeitdruck"}),
                "`grund` gibt es nur bei `urteil: gezeigt`",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 1, "urteil": "gezeigt", "hilfe": 0, "grund": "keine_lust"}),
                "`grund` ist eines von",
            ),
            (
                json!({"art": "wb_uebung", "brett": brett, "plan": plan, "tat": "weiter", "satz": "x"}),
                "nur bei `tat: angesagt`",
            ),
            (
                json!({"art": "wb_uebung", "brett": brett, "plan": plan, "tat": "hilfe", "stufe": 5}),
                "`stufe` ist 1 bis 4",
            ),
        ] {
            let f = schreibe(&v, ev(e), jetzt()).unwrap_err().to_string();
            assert!(f.contains(wort), "{f}");
        }

        let fremd = Id::new().to_string();
        for (e, wort) in [
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "urteil": "allein", "hilfe": 5}),
                "`hilfe` ist 0 bis 4",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "urteil": "geraten", "hilfe": 0}),
                "`urteil` ist eines von",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "urteil": "allein", "hilfe": 1}),
                "`urteil: allein`",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "urteil": "nach_hilfe", "hilfe": 0}),
                "`urteil: nach_hilfe`",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": fremd, "schritt": 0, "urteil": "allein", "hilfe": 0}),
                "Diesen Plan gibt es",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 2, "urteil": "allein", "hilfe": 0}),
                "der Plan hat an Schritten 2",
            ),
            (
                json!({"art": "wb_ansatz", "brett": brett, "plan": plan, "schritt": 0, "teil": 2, "urteil": "allein", "hilfe": 0}),
                "der Schritt hat an Teilen 2",
            ),
        ] {
            let g = grund(&v, e.clone());
            assert!(g.contains(wort), "{e}: {g}");
        }
    }

    #[test]
    fn cortex_topics_are_listed_and_checked_while_old_free_text_stays_valid() {
        let (_d, v, brett, kachel) = tafel();
        let fach = crate::objekte::create(&v, crate::objekte::Typ::Fach, "Optik", None).unwrap();
        let fid = fach.id().unwrap();
        let t1 =
            crate::objekte::create(&v, crate::objekte::Typ::Thema, "Brewster-Winkel", Some(fid))
                .unwrap()
                .id()
                .unwrap()
                .to_string();
        let t2 = crate::objekte::create(&v, crate::objekte::Typ::Thema, "Beugung", Some(fid))
            .unwrap()
            .id()
            .unwrap()
            .to_string();

        let liste = themen_des_cortex(&v, "Optik").unwrap();
        assert_eq!(liste.len(), 2);
        assert!(liste
            .iter()
            .any(|t| t.id == t1 && t.titel == "Brewster-Winkel"));
        assert!(liste.iter().any(|t| t.id == t2 && t.titel == "Beugung"));
        assert_eq!(themen_des_cortex(&v, "09-Optik").unwrap(), liste);
        assert!(themen_des_cortex(&v, "Unbekannt").unwrap().is_empty());

        pruefe_thema(&v, Some("Optik"), &t1).unwrap();
        pruefe_thema(&v, Some("Optik"), THEMA_NEU).unwrap();
        let err = pruefe_thema(&v, Some("Optik"), "Freitext")
            .unwrap_err()
            .to_string();
        assert!(err.contains("Themenliste"), "{err}");

        // Board in Cortex "Optik" validates `thema` on wb_plan, wb_teilaufgabe, wb_ansatz.
        let plan = Id::new().to_string();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_plan", "brett": brett, "cortex": "Optik", "plan": plan,
                "ablauf": "uebung", "thema": t1, "schritte": [{"titel": "Aufgabe 1"}]}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_ansatz", "brett": brett, "cortex": "Optik", "plan": plan,
                "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": THEMA_NEU}),
            ),
            jetzt(),
        )
        .unwrap();
        // Without `thema` = „ohne Thema“, still valid.
        schreibe(
            &v,
            ev(
                json!({"art": "wb_teilaufgabe", "brett": brett, "cortex": "Optik", "plan": plan,
                "schritt": 0, "hilfe": 0}),
            ),
            jetzt(),
        )
        .unwrap();
        // Free text on wb_plan / wb_teilaufgabe / wb_ansatz is refused when Cortex has topics.
        assert!(grund(
            &v,
            json!({"art": "wb_ansatz", "brett": brett, "cortex": "Optik", "plan": plan,
                "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": "Freitext"}),
        )
        .contains("Themenliste"));
        // `wb_block` accepts a fixed topic ID and still accepts free text until 0.8 tutor tools switch.
        schreibe(
            &v,
            ev(json!({"art": "wb_block", "brett": brett, "cortex": "Optik",
                "block": Id::new().to_string(), "thema": t1,
                "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Los."}]})),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(json!({"art": "wb_block", "brett": brett, "cortex": "Optik",
                "block": Id::new().to_string(), "thema": "Freitext aus 0.7",
                "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Los."}]})),
            jetzt(),
        )
        .unwrap();
        // Old/0.7 free-text `thema` already in the log remains valid and readable.
        let alt = Id::new().to_string();
        let alt_zeile = json!({"art": "wb_block", "brett": brett, "cortex": "Optik",
            "block": alt, "thema": "Freitext aus 0.7",
            "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Alt."}],
            "t": "2026-11-14T09:00:00+01:00", "geraet": "pc"});
        log::append(&v.path(ORDNER), "pc", ev(alt_zeile)).unwrap();
        let zeilen = lesen(&v, Some(&brett)).unwrap();
        assert!(zeilen
            .iter()
            .any(|z| z["block"] == alt && z["thema"] == "Freitext aus 0.7"));
    }

    #[test]
    fn zettel_events_track_prior_knowledge_and_own_questions() {
        let (_d, v, brett, kachel) = tafel();
        let fach = crate::objekte::create(&v, crate::objekte::Typ::Fach, "Optik", None).unwrap();
        let fid = fach.id().unwrap();
        let t1 =
            crate::objekte::create(&v, crate::objekte::Typ::Thema, "Brewster-Winkel", Some(fid))
                .unwrap()
                .id()
                .unwrap()
                .to_string();
        let vw = Id::new().to_string();
        let fr = Id::new().to_string();
        let fremd = Id::new().to_string();

        schreibe(
            &v,
            ev(
                json!({"art": "wb_zettel_angelegt", "brett": brett, "cortex": "Optik", "eintrag": vw,
                "zettelart": "vorwissen", "text": "Gaußsches Gesetz", "stand": "unsicher",
                "thema": t1}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_zettel_angelegt", "brett": brett, "cortex": "Optik", "eintrag": fr,
                "zettelart": "frage", "text": "Warum gilt das nur für Kugelsymmetrie?",
                "thema": "neu", "gute_frage": true, "geklaert": false, "nummer": 1}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_zettel_geaendert", "brett": brett, "cortex": "Optik", "eintrag": vw,
                "stand": "sitzt", "text": "Gaußsches Gesetz sitzt", "thema": t1}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_zettel_abgehakt", "brett": brett, "cortex": "Optik", "eintrag": fr,
                "geklaert": true, "kachel": kachel, "thema": t1}),
            ),
            jetzt(),
        )
        .unwrap();
        schreibe(
            &v,
            ev(
                json!({"art": "wb_zettel_abgehakt", "brett": brett, "cortex": "Optik", "eintrag": vw,
                "uebersprungen": true, "text": "Kann ich schon."}),
            ),
            jetzt(),
        )
        .unwrap();

        for (e, wort) in [
            (
                json!({"art": "wb_zettel_angelegt", "brett": brett, "eintrag": fremd,
                    "zettelart": "notiz", "text": "x"}),
                "`zettelart` ist eines von",
            ),
            (
                json!({"art": "wb_zettel_angelegt", "brett": brett, "eintrag": fremd,
                    "zettelart": "vorwissen", "text": "x", "stand": "halb"}),
                "`stand` ist eines von",
            ),
            (
                json!({"art": "wb_zettel_angelegt", "brett": brett, "cortex": "Optik", "eintrag": fremd,
                    "zettelart": "frage", "text": "Warum?", "thema": "Gauß"}),
                "Themenliste",
            ),
            (
                json!({"art": "wb_zettel_geaendert", "brett": brett, "cortex": "Optik", "eintrag": vw,
                    "thema": "Gauß"}),
                "Themenliste",
            ),
            (
                json!({"art": "wb_zettel_abgehakt", "brett": brett, "cortex": "Optik", "eintrag": vw,
                    "thema": "Gauß"}),
                "Themenliste",
            ),
            (
                json!({"art": "wb_zettel_geaendert", "brett": brett, "eintrag": fremd, "text": "x"}),
                "nie angelegt",
            ),
            (
                json!({"art": "wb_zettel_geaendert", "brett": brett, "eintrag": vw}),
                "mindestens ein Feld",
            ),
            (
                json!({"art": "wb_zettel_abgehakt", "brett": brett, "eintrag": fremd}),
                "nie angelegt",
            ),
        ] {
            let g = grund(&v, e.clone());
            assert!(g.contains(wort), "{e}: {g}");
        }
    }

    #[test]
    fn old_wb_block_without_metrics_remains_valid_and_metrics_are_checked() {
        let (_d, v, brett, kachel) = tafel();
        // Old block without metric fields.
        schreibe(
            &v,
            ev(
                json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
                "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Alt."}]}),
            ),
            jetzt(),
        )
        .unwrap();
        // New block with all five metric fields.
        schreibe(
            &v,
            ev(
                json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
                "modell": "claude-haiku-4-5", "aufwand": "low", "dauer_ms": 2100,
                "erstes_wort_ms": 450, "werkzeug_runden": 1,
                "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "Neu."}]}),
            ),
            jetzt(),
        )
        .unwrap();
        // Invalid metric types are refused.
        assert!(grund(
            &v,
            json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
                "erstes_wort_ms": -5,
                "kacheln": [kachel], "schritte": [{"kachel": kachel, "zeile": 0, "satz": "x"}]}),
        )
        .contains("`erstes_wort_ms`"));
    }

    #[test]
    fn incomplete_log_entries_do_not_panic_in_unterbrochen_or_fertig() {
        let (_d, v, brett, _kachel) = tafel();
        let kopf = super::super::fuer_tutor(&v, &brett).unwrap();
        let mut b = ev(json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string()}));
        b.insert("t".into(), "2026-11-14T10:00:00+01:00".into());
        crate::log::append(&v.path(ORDNER), "pc", b).unwrap();
        assert_eq!(unterbrochen(&v, &kopf, None, jetzt()).unwrap(), None);

        let fid = Id::new().to_string();
        let mut f = ev(json!({"art": "wb_frage", "brett": brett, "frage": fid}));
        f.insert("t".into(), "2026-11-14T10:01:00+01:00".into());
        crate::log::append(&v.path(ORDNER), "pc", f).unwrap();
        let err = schreibe(
            &v,
            ev(json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": fid, "gewaehlt": 0})),
            jetzt(),
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("0 Antworten"), "{err}");
    }

    #[test]
    fn wb_plan_accepts_valid_ausblend_stufe_and_rejects_invalid_values() {
        let (_d, v, brett, _kachel) = tafel();
        let plan = Id::new().to_string();
        for wert in [
            "voll_beispiel",
            "letzter_schritt_fehlt",
            "letzte_zwei_fehlen",
            "freie_aufgabe",
        ] {
            schreibe(
                &v,
                ev(json!({
                    "art": "wb_plan",
                    "brett": brett,
                    "plan": plan,
                    "ablauf": "uebung",
                    "schritte": [{"titel": "Aufgabe 1"}],
                    "ausblend_stufe": wert,
                })),
                jetzt(),
            )
            .unwrap();
        }
        assert!(grund(
            &v,
            json!({
                "art": "wb_plan",
                "brett": brett,
                "plan": plan,
                "ablauf": "uebung",
                "schritte": [{"titel": "Aufgabe 1"}],
                "ausblend_stufe": "unbekannt",
            }),
        )
        .contains("`ausblend_stufe`"));
    }
}
