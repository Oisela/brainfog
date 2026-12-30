//! Bretter (B1): a surface the tutor and the learner put elements on, stored as a log of who
//! laid, changed, removed or connected what. The state is always computed from the log, never
//! saved (rule 7), so two processes and two devices only ever append. `bretter/<id>-<slug>/`
//! holds `brett.md` (the head, frontmatter only) and `<geraet>-<JJJJ-MM>.jsonl`.
//! See `docs/format/bretter.md`.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::atomic::{remove_dir_all, rename, write_atomic};
use crate::error::{io, Error, Result};
use crate::frontmatter::{self, Document};
use crate::karten::Befunde;
use crate::lektion::Befund;
use crate::log::{self, Event};
use crate::slug::slug;
use crate::{objekte, steuerung, tafeln, Id, Vault, SCHEMA_VERSION};

pub const ORDNER: &str = "bretter";
const DATEI: &str = "brett.md";
const TYP: &str = "brett";
/// The locks of the boards, below `.lern/` (see [`sperre`]).
pub(super) const SPERREN: &str = "brett-sperren";

/// Lying elements per board, strokes not counted; the 501st is refused when written.
pub const MAX_ELEMENTE: usize = 500;
/// Lying strokes per board, counted apart: a page of handwriting is hundreds (audit 0.6, 3).
pub const MAX_STRICHE: usize = 5_000;
/// `lern pruefe` warns above this many lying elements, before writing fails.
pub const WARN_ELEMENTE: usize = 400;
/// `lern pruefe` warns above this many events (all files of a board).
pub const WARN_EREIGNISSE: usize = 5_000;
/// Bytes per log line; a longer one is refused when written and skipped when read.
pub const MAX_ZEILE: usize = 64 * 1024;
/// Coordinates in board units lie in `-KOORD..=KOORD`.
pub const KOORD: f64 = 10_000.0;
/// `b` and `h` lie in `1..=MAX_MASS`.
pub const MAX_MASS: f64 = 2_000.0;
pub const MAX_TITEL: usize = 200;
pub const MAX_TEXT: usize = 2_000;
pub const MAX_FORMEL: usize = 500;
pub const MAX_WARUM: usize = 80;
pub const MAX_RECHNUNG: usize = 40;
pub const MAX_KASTEN_TITEL: usize = 60;
pub const MAX_PFEIL_TEXT: usize = 80;
pub const MAX_PFAD: usize = 5_000;
pub const MAX_SATZ: usize = 300;
/// Longest text cut out of a web tile (0.9, RW2): a paragraph or two.
pub const MAX_WEB_AUSZUG: usize = 2000;
pub const MAX_VERBINDUNG_TEXT: usize = 200;
pub const MAX_FRAGE: usize = 500;
pub const MAX_ANTWORT: usize = 200;
/// Answers of a `frage`, as many as a multiple-choice card holds.
pub const ANTWORTEN: std::ops::RangeInclusive<usize> = 2..=5;

/// Never in `felder` of `brett_aendere`.
const NIE_AENDERBAR: &[&str] = &["id", "art", "wer", "schritt", "satz"];

/// The fields of a known `art` besides `id`, `art` and `farbe`; `None` for an unknown one.
fn felder_der_art(art: &str) -> Option<&'static [&'static str]> {
    Some(match art {
        "text" => &["x", "y", "text", "groesse", "b"],
        "formel" => &["x", "y", "formel", "zeilen", "herkunft", "marke"],
        "zeile" => &["x", "y", "rechnung", "formel", "warum", "herkunft", "marke"],
        "kasten" => &["x", "y", "b", "h", "titel"],
        "pfeil" => &["von", "nach", "spitze", "gestrichelt", "text"],
        "pfad" => &["x", "y", "b", "h", "d", "gestrichelt", "fuellen"],
        "tafel" | "applet" | "lektion" | "notiz" | "brett" => &["x", "y", "b", "h", "ziel"],
        "loesungsblatt" => &[
            "x",
            "y",
            "b",
            "h",
            "ziel",
            "aufgabe",
            "titel",
            "angabe",
            "ausschnitte",
        ],
        "pdf" => &["x", "y", "b", "h", "ziel", "seite", "markiere"],
        "web" => &[
            "x",
            "y",
            "b",
            "h",
            "url",
            "titel",
            "auszug",
            "bild",
            "stelle",
            "von",
            "abgerufen",
        ],
        "gruppe" => &["x", "y", "b", "h", "titel"],
        "ausschnitt" => &["x", "y", "b", "h", "quelle", "seite", "bereich", "text"],
        "bild" => &["x", "y", "b", "h", "pfad", "text"],
        "frage" => &["x", "y", "b", "h", "text", "optionen", "richtig", "frage"],
        "rechnung" => &["x", "y", "b", "titel", "zeilen"],
        "graph" => &[
            "x",
            "y",
            "b",
            "h",
            "titel",
            "funktionen",
            "variable",
            "x_achse",
            "y_achse",
            "regler",
            "groesse",
        ],
        "tabelle" => &["x", "y", "b", "h", "titel", "spalten", "zeilen", "graph"],
        "dreid" => &[
            "x", "y", "b", "h", "titel", "koerper", "pfeile", "feld", "bereich", "regler",
        ],
        "strich" => &["punkte", "breite", "tonspur_id", "audio_ms"],
        "abfrage" => &["x", "y", "b", "h", "abfrage", "titel", "daten"],
        "anwendung" => &["x", "y", "b", "h", "titel", "text"],
        "kopie" => &["x", "y", "b", "h", "popup", "titel"],
        _ => return None,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Farbe.ts"))]
pub enum Farbe {
    Accent,
    Gruen,
    Orange,
    Pink,
    Rot,
    Ink,
    Muted,
    // Soft tones (0.8.20, Etappe 2): additive, old words stay readable.
    Gelb,
    Blau,
    Himmelblau,
    Tuerkis,
    Hellgruen,
    Mint,
    Sand,
    Pfirsich,
    Rosa,
    Lila,
    Lavendel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wer.ts"))]
pub enum Wer {
    Tutor,
    Ich,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Groesse {
    Klein,
    Normal,
    Gross,
}

/// Position and size in board units.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Rahmen {
    pub x: f64,
    pub y: f64,
    pub b: f64,
    pub h: f64,
}

/// An answer of a `frage`, like an option of `auswahl` in `sitzungen/`, with an explanation.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettOption.ts"))]
pub struct BrettOption {
    pub text: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub erklaerung: Option<String>,
}

/// A PDF cut-out of a task statement embedded at the top of its solution sheet tile (NO9c).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AufgabeAusschnitt.ts"))]
pub struct AufgabeAusschnitt {
    pub quelle: String,
    pub seite: u32,
    pub bereich: crate::buehne::Bereich,
}

/// Kinds of an `abfrage` tile (0.9, WBA2).
pub const ABFRAGEN: &[&str] = &[
    "luecke",
    "erinnern",
    "zuordnen",
    "beschriften",
    "reihenfolge",
    "einsortieren",
    "fehler",
    "vorhersage",
    "mc",
    "feynman",
    "kurzcheck",
];

/// Which pop-up a `kopie` tile opens again (0.9, WBA2): the short check at the start or the
/// closing „Was willst du lernen?“ with the brain update.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettPopup.ts", rename = "BrettPopup")
)]
pub enum Popup {
    Einstieg,
    Abschluss,
}

/// An element of a known `art`, the form the rules check. Only read: the state keeps the
/// element's fields as written in the log, so numbers stay as written (`4`, not `4.0`).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettElement.ts"))]
pub struct BrettElement {
    pub id: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<Farbe>,
    #[serde(flatten)]
    pub form: Form,
    /// Its cell in a Matrix-Raster (0.9, WBA2), all optional.
    #[serde(flatten)]
    pub matrix: matrix::Matrix,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Form {
    Text {
        x: f64,
        y: f64,
        text: String,
        #[cfg_attr(feature = "ts", ts(optional, inline))]
        groesse: Option<Groesse>,
        #[cfg_attr(feature = "ts", ts(optional))]
        b: Option<f64>,
    },
    /// One formula, or with `zeilen` several explained together in one tile (FG1); exactly one
    /// of the two.
    Formel {
        x: f64,
        y: f64,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        formel: Option<String>,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        zeilen: Option<Vec<kacheln::BrettFormelzeile>>,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        herkunft: Option<block::FormelHerkunft>,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        marke: Option<block::FormelMarke>,
    },
    Zeile {
        x: f64,
        y: f64,
        rechnung: String,
        formel: String,
        #[cfg_attr(feature = "ts", ts(optional))]
        warum: Option<String>,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        herkunft: Option<block::FormelHerkunft>,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        marke: Option<block::FormelMarke>,
    },
    Kasten {
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    Pfeil {
        von: [f64; 2],
        nach: [f64; 2],
        #[cfg_attr(feature = "ts", ts(optional))]
        spitze: Option<bool>,
        #[cfg_attr(feature = "ts", ts(optional))]
        gestrichelt: Option<bool>,
        #[cfg_attr(feature = "ts", ts(optional))]
        text: Option<String>,
    },
    Pfad {
        d: String,
        #[cfg_attr(feature = "ts", ts(optional))]
        gestrichelt: Option<bool>,
        #[cfg_attr(feature = "ts", ts(optional))]
        fuellen: Option<bool>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    Tafel {
        ziel: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    Applet {
        ziel: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    Lektion {
        ziel: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A whole PDF of a Datei-Vault in a viewer (0.8.9): `ziel` is its fixed ID.
    Pdf {
        ziel: String,
        /// The page it opens at (NO9: the script's place beside the exercise); without, page 1.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        seite: Option<u32>,
        /// A sentence on that page the app frames (NA1: the paragraph the tutor means).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        markiere: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// Another board, shown small (0.8.9): `ziel` is its ID. Never the board itself, not even
    /// over other boards.
    Brett {
        ziel: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A solution sheet (0.8.21, A1): `ziel` is its ULID; the content is in its file under
    /// `loesungsblaetter/`, the tile only holds the place. NO9c: one tile per task carries its
    /// task number (`aufgabe`), heading (`titel`), statement (`angabe`) and PDF cut-outs
    /// (`ausschnitte`) directly on top of the sheet.
    Loesungsblatt {
        ziel: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        aufgabe: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        angabe: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        ausschnitte: Vec<AufgabeAusschnitt>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A frame with a title (0.8.9). Which tiles belong to it the app sees from where they lie.
    Gruppe {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A place in a PDF, as `buehne::PdfStelle` with a mark: `quelle` is the ID of a source under
    /// `quellen/` or a path below a PDF folder. The picture is never stored.
    Ausschnitt {
        quelle: String,
        seite: u32,
        bereich: crate::buehne::Bereich,
        /// Shown when the PDF is not on this device.
        text: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A picture from `anhang/` of the vault (0.7, pasted with Strg+V): `pfad` as in a lesson
    /// (`docs/format/bilder.md`), `text` says what it shows.
    Bild {
        pfad: String,
        #[cfg_attr(feature = "ts", ts(optional))]
        text: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// Multiple choice: `richtig` holds the index of the right answer, in the order of
    /// `optionen`, as in `auswahl`. KW4: a check question of the tutor (`wb_frage`) lies as such a
    /// card beside its tile; `frage` is its ID, and it is answered and judged as `wb_frage`.
    Frage {
        text: String,
        optionen: Vec<BrettOption>,
        richtig: Vec<usize>,
        #[cfg_attr(feature = "ts", ts(optional))]
        frage: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A calculation (0.6): one tile whose lines grow downwards, aligned at their sign.
    Rechnung {
        x: f64,
        y: f64,
        zeilen: Vec<kacheln::BrettRechenzeile>,
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[cfg_attr(feature = "ts", ts(optional))]
        b: Option<f64>,
    },
    /// Functions over a fixed range; the app draws them.
    Graph {
        funktionen: Vec<kacheln::BrettFunktion>,
        x_achse: kacheln::BrettAchse,
        y_achse: kacheln::BrettAchse,
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        /// The name of the variable in the expressions, `x` without it.
        #[cfg_attr(feature = "ts", ts(optional))]
        variable: Option<String>,
        #[cfg_attr(feature = "ts", ts(optional))]
        regler: Option<Vec<kacheln::BrettRegler>>,
        #[cfg_attr(feature = "ts", ts(optional, inline))]
        groesse: Option<Groesse>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    Tabelle {
        spalten: Vec<kacheln::BrettSpalte>,
        zeilen: Vec<Vec<kacheln::BrettZelle>>,
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        /// The graph tile this table belongs to: tapping a row moves its point.
        #[cfg_attr(feature = "ts", ts(optional))]
        graph: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A 3D scene from data: bodies, vector arrows and a field, in model coordinates.
    Dreid {
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[cfg_attr(feature = "ts", ts(optional))]
        koerper: Option<Vec<kacheln::BrettKoerper>>,
        #[cfg_attr(feature = "ts", ts(optional))]
        pfeile: Option<Vec<kacheln::BrettVektor>>,
        #[cfg_attr(feature = "ts", ts(optional))]
        feld: Option<kacheln::BrettFeld>,
        /// Half the edge of the cube that is shown, 5 without it.
        #[cfg_attr(feature = "ts", ts(optional))]
        bereich: Option<f64>,
        #[cfg_attr(feature = "ts", ts(optional))]
        regler: Option<Vec<kacheln::BrettRegler>>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// One freehand stroke, its points in board units. With `tonspur_id` and `audio_ms`
    /// (FL10K/FL10A) it points into a lecture recording.
    Strich {
        punkte: Vec<[f64; 2]>,
        #[cfg_attr(feature = "ts", ts(optional))]
        breite: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        tonspur_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
        audio_ms: Option<u64>,
    },
    /// A Markdown file of a Datei-Vault, shown and edited on the board (0.8.9): `ziel` is its
    /// fixed ID, so renaming or filing the file keeps the tile.
    Notiz {
        ziel: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A web page in reader mode on the board (0.9, RW1): `url` is a public http(s) address;
    /// optional `titel` is shown immediately before or without a fetch. With `auszug` or `bild`
    /// it is a cut-out pulled from a web tile (0.9, RW2): `stelle` is the block index in the
    /// reader text, `von` the source tile, `abgerufen` the day it was taken (`YYYY-MM-DD`).
    Web {
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        auszug: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        bild: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        stelle: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        von: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        abgerufen: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// A check tile (0.9, WBA2): `abfrage` is one of [`ABFRAGEN`], `daten` what the app shows
    /// for that kind (the fields of `AbfrageDaten` in the app).
    Abfrage {
        abfrage: String,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional, type = "Record<string, unknown>"))]
        daten: Option<Map<String, Value>>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// Where the topic shows up in practice (0.9, WBA2).
    Anwendung {
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        text: String,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// The small copy a closed pop-up leaves on the board (0.9, WBA2); a tap opens it again.
    Kopie {
        popup: Popup,
        #[serde(default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// Written mock-exam answer sheet on the whiteboard (0.9, WF3).
    Pruefblatt {
        probe_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        pruefung_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        schreib_modus: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        zwischen_korrektur: Option<bool>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
    /// Written mock-exam evaluation & balance tile on the whiteboard (0.9, WF3).
    Pruefbilanz {
        probe_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        pruefung_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        titel: Option<String>,
        #[serde(flatten)]
        rahmen: Rahmen,
    },
}

/// The head of a board, from `brett.md`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettKopf.ts"))]
pub struct BrettKopf {
    pub id: String,
    pub titel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fach: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub thema: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub lektion: Option<String>,
    /// The Cortex of a whiteboard (0.6, K1): the name of its top folder in a Datei-Vault.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub cortex: Option<String>,
    /// The file this board accompanies (0.9, WBB3): its fixed ID, or the path of a PDF without one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub begleit: Option<String>,
    /// The folder, relative to the vault with `/`.
    pub ordner: String,
}

/// An element in the state: as laid and changed, with who laid it and its step. In the state
/// it holds only the fields of its `art` (a field or colour of a newer version is left out), with
/// the numbers as written in the log.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Liegend {
    #[serde(flatten)]
    pub element: Map<String, Value>,
    pub wer: Wer,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schritt: Option<u32>,
}

/// The TypeScript form of [`Liegend`]: ts-rs cannot flatten a map typed `as` another type.
#[cfg(feature = "ts")]
#[allow(dead_code)]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "BrettLiegend.ts", rename = "BrettLiegend")]
struct LiegendTs {
    #[ts(flatten)]
    element: BrettElement,
    wer: Wer,
    #[ts(optional)]
    schritt: Option<u32>,
}

/// A lying element of an `art` this version does not know: the app does not draw it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettFremd.ts", rename = "BrettFremd")
)]
pub struct Fremd {
    pub id: String,
    pub art: String,
    pub wer: Wer,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub schritt: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettVerbindung.ts", rename = "BrettVerbindung")
)]
pub struct Verbindung {
    pub id: String,
    pub von: String,
    pub nach: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub richtung: Option<Richtung>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<Farbe>,
    /// The side of the target tile the arrow docks at (0.8.20, Etappe 2); missing: the arrow
    /// takes the shortest way, as before.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub seite: Option<Seite>,
    /// VA2: the side of the start tile (`von`) the arrow leaves from; missing: as before.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub von_seite: Option<Seite>,
    pub wer: Wer,
}

/// A side of a tile: one of the four points an arrow docks at.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, export_to = "Seite.ts"))]
pub enum Seite {
    Oben,
    Rechts,
    Unten,
    Links,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(
    feature = "ts",
    derive(ts_rs::TS),
    ts(export, export_to = "Richtung.ts")
)]
pub enum Richtung {
    Ohne,
    Ziel,
    Beide,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettSchritt.ts", rename = "BrettSchritt")
)]
pub struct Schritt {
    pub nr: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub satz: Option<String>,
}

/// A skipped log line: why, and its `id` if it has one. This reader knows file and line of every
/// line, so they are set, except for an `ausschnitt` [`lesen`] leaves out (an exam kept back).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettGemeldet.ts", rename = "BrettGemeldet")
)]
pub struct Gemeldet {
    pub grund: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub datei: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub zeile: Option<usize>,
}

/// Computed from the log, never saved.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettStand.ts"))]
pub struct BrettStand {
    pub id: String,
    pub titel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fach: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub thema: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub lektion: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub cortex: Option<String>,
    /// In log order, which is also the stacking order.
    #[cfg_attr(feature = "ts", ts(as = "Vec<LiegendTs>"))]
    pub elemente: Vec<Liegend>,
    /// Lying elements of an `art` this version does not know, in log order.
    pub fremde: Vec<Fremd>,
    pub verbindungen: Vec<Verbindung>,
    /// Ascending.
    pub schritte: Vec<Schritt>,
    pub gemeldet: Vec<Gemeldet>,
    /// The learner's answers to `frage` elements that lie, in log order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<Antwort>>", optional))]
    pub antworten: Vec<Antwort>,
    /// A block with `art` was shown on this board (from the protocol, set by [`lesen`]): the app
    /// then colours its pointers itself, so [`kurz`] names `orange` and `accent` as taken (rule 6).
    #[serde(skip)]
    #[cfg_attr(feature = "ts", ts(skip))]
    pub mit_art: bool,
    /// Field helper analysis for „Feld A/B/C“ (0.8.56, D2b), computed by the core.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub feld_analyse: Option<felder::FeldAnalyse>,
}

/// An answer of the learner (`brett_antwort`), graded by the core against the `frage` as it lay
/// then: what the line says about `richtig` does not count.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "BrettAntwort.ts", rename = "BrettAntwort")
)]
pub struct Antwort {
    /// The `frage`.
    pub id: String,
    /// Index in `optionen`.
    pub gewaehlt: usize,
    /// The text of the chosen answer then.
    pub text: String,
    pub ist_richtig: bool,
    pub t: String,
}

/// One line of a board's log as read from its file (1-based `zeile`).
#[derive(Debug, Clone, PartialEq)]
pub struct LogZeile {
    pub datei: String,
    pub zeile: usize,
    pub text: String,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

/// What the log adds up to. Removed elements and connections stay as `None`, so the order of
/// the rest is the log order without moving anything.
#[derive(Clone, Default)]
struct Zustand {
    elemente: Vec<Option<Liegend>>,
    element_pos: HashMap<String, usize>,
    verbindungen: Vec<Option<Verbindung>>,
    verbindung_pos: HashMap<String, usize>,
    /// Every ID ever laid or connected: IDs are never reused, not even after `brett_weg`.
    vergeben: HashSet<String>,
    saetze: BTreeMap<u32, String>,
    antworten: Vec<Antwort>,
    ereignisse: usize,
    /// Lines of the log that are not blank, readable or not.
    zeilen: usize,
    /// The latest `t` in the log, for the next event to come after it.
    letztes: Option<DateTime<FixedOffset>>,
}

impl Zustand {
    /// Lying elements without strokes, and strokes.
    fn liegend(&self) -> (usize, usize) {
        let striche = self
            .elemente
            .iter()
            .flatten()
            .filter(|l| ist_strich(&l.element))
            .count();
        (self.element_pos.len() - striche, striche)
    }

    fn element(&self, id: &str) -> Option<&Liegend> {
        self.elemente[*self.element_pos.get(id)?].as_ref()
    }

    /// Applies one event of the board, or says why the state skips it. Other `art` values
    /// (from a newer version) are passed over without a word.
    fn anwenden(&mut self, e: &Event) -> std::result::Result<(), String> {
        let art = e.get("art").and_then(Value::as_str).unwrap_or_default();
        if art == "brett_einschub" {
            return self.einschub(e);
        }
        if !matches!(
            art,
            "brett_lege" | "brett_aendere" | "brett_weg" | "brett_verbinde" | "brett_antwort"
        ) {
            return Ok(());
        }
        let wer: Wer = match e.get("wer") {
            None => return Err("Pflichtfeld `wer` fehlt.".into()),
            Some(w) => serde_json::from_value(w.clone())
                .map_err(|_| "`wer` ist `tutor` oder `ich`.".to_string())?,
        };
        match art {
            "brett_lege" => self.lege(e, wer),
            "brett_aendere" => self.aendere(e),
            "brett_weg" => self.weg(e),
            "brett_antwort" => self.antwort(e, wer),
            _ => self.verbinde(e, wer),
        }
    }

    fn einschub(&mut self, e: &Event) -> std::result::Result<(), String> {
        if e.get("wer").and_then(Value::as_str) != Some("tutor") {
            return Err("Einen Einschub legt nur der Tutor.".into());
        }
        for name in ["id", "plan"] {
            text_feld(e, name)?
                .parse::<Id>()
                .map_err(|_| format!("`{name}` braucht eine ID."))?;
        }
        text_feld(e, "titel")?;
        if !e.get("nach").and_then(Value::as_u64).is_some_and(|n| n > 0) {
            return Err("Ein Einschub braucht einen Punkt ab 1.".into());
        }
        let ids = e
            .get("kacheln")
            .and_then(Value::as_array)
            .ok_or("Die verschobenen Kacheln fehlen.")?;
        let mut neu = self.clone();
        let mut gesehen = HashSet::new();
        for id in ids {
            let id = id
                .as_str()
                .ok_or("Eine verschobene Kachel braucht eine ID.")?;
            if !gesehen.insert(id) {
                return Err("Dieselbe Kachel kann nur einmal verschoben werden.".into());
            }
            let kachel = neu.element(id).filter(|k| k.wer == Wer::Tutor).ok_or(
                "Die verschobene Kachel liegt nicht auf dem Brett oder gehört dem Lernenden.",
            )?;
            let felder = abschluss::verschoben(&kachel.element, [0.0, plan::zwischen::SCHUB]);
            neu.aendere(
                serde_json::json!({"id": id, "felder": felder})
                    .as_object()
                    .expect("object"),
            )?;
        }
        *self = neu;
        Ok(())
    }

    fn antwort(&mut self, e: &Event, wer: Wer) -> std::result::Result<(), String> {
        if wer != Wer::Ich {
            return Err("`brett_antwort` gibt nur der Lernende (`wer: ich`).".into());
        }
        let id = text_feld(e, "id")?;
        let el = &self
            .element(id)
            .ok_or_else(|| {
                format!("{id} liegt nicht auf dem Brett (nie gelegt oder weggenommen).")
            })?
            .element;
        if el.get("art").and_then(Value::as_str) != Some("frage") {
            return Err(format!("{id} ist keine `frage`."));
        }
        let optionen = el["optionen"].as_array().map_or(&[][..], Vec::as_slice);
        let g = e
            .get("gewaehlt")
            .and_then(Value::as_u64)
            .ok_or("`gewaehlt` fehlt oder ist keine ganze Zahl ab 0.")?;
        let text = optionen
            .get(g as usize)
            .and_then(|o| o["text"].as_str())
            .ok_or_else(|| {
                format!(
                    "`gewaehlt` ist {g}, die Frage hat die Antworten 0 bis {}.",
                    optionen.len().saturating_sub(1)
                )
            })?;
        let richtig = el["richtig"]
            .as_array()
            .is_some_and(|r| r.iter().any(|i| i.as_u64() == Some(g)));
        self.antworten.push(Antwort {
            id: id.to_string(),
            gewaehlt: g as usize,
            text: text.to_string(),
            ist_richtig: richtig,
            t: e.get("t")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .into(),
        });
        Ok(())
    }

    fn lege(&mut self, e: &Event, wer: Wer) -> std::result::Result<(), String> {
        let element = match e.get("element") {
            Some(Value::Object(m)) => m.clone(),
            Some(_) => return Err("`element` ist kein Objekt.".into()),
            None => return Err("Pflichtfeld `element` fehlt.".into()),
        };
        pruefe_element(&element)?;
        let id = text_feld(&element, "id")?.to_string();
        if self.vergeben.contains(&id) {
            return Err(format!("Die ID {id} gibt es auf diesem Brett schon."));
        }
        let schritt = match e.get("schritt") {
            None | Some(Value::Null) => None,
            Some(s) => Some(
                s.as_u64()
                    .filter(|n| *n >= 1 && *n <= u64::from(u32::MAX))
                    .ok_or("`schritt` ist eine ganze Zahl ab 1.")? as u32,
            ),
        };
        let satz = match e.get("satz") {
            None | Some(Value::Null) => None,
            Some(s) => {
                let s = s.as_str().ok_or("`satz` ist ein Text.")?;
                laenge("satz", s, 1, MAX_SATZ)?;
                formel_befehle("satz", s, false)?;
                Some(s.to_string())
            }
        };
        match (schritt, satz) {
            (Some(n), Some(s)) => {
                self.saetze.insert(n, s);
            }
            (None, Some(_)) => return Err("`satz` gehört zu einem `schritt`: gib die Nummer mit, die nächste nach `schritte` aus `brett_lesen`.".into()),
            _ => {}
        }
        self.vergeben.insert(id.clone());
        self.element_pos.insert(id, self.elemente.len());
        self.elemente.push(Some(Liegend {
            element,
            wer,
            schritt,
        }));
        Ok(())
    }

    fn aendere(&mut self, e: &Event) -> std::result::Result<(), String> {
        let id = text_feld(e, "id")?;
        let felder = match e.get("felder") {
            Some(Value::Object(m)) => m,
            Some(_) => return Err("`felder` ist kein Objekt.".into()),
            None => return Err("Pflichtfeld `felder` fehlt.".into()),
        };
        if let Some(&pos) = self.element_pos.get(id) {
            if let Some(k) = NIE_AENDERBAR.iter().find(|k| felder.contains_key(**k)) {
                return Err(format!("`{k}` ist nie änderbar."));
            }
            let liegend = self.elemente[pos].as_mut().expect("lying element");
            let art = liegend.element["art"].as_str().unwrap_or_default();
            if felder_der_art(art).is_some() {
                if let Some(k) = felder.keys().find(|k| *k != "farbe" && !art_feld(art, k)) {
                    return Err(format!("`{k}` gibt es bei `{art}` nicht."));
                }
            }
            let mut neu = liegend.element.clone();
            for (k, v) in felder {
                match v {
                    Value::Null => neu.remove(k),
                    v => neu.insert(k.clone(), v.clone()),
                };
            }
            pruefe_element(&neu)?;
            liegend.element = neu;
            return Ok(());
        }
        if let Some(&pos) = self.verbindung_pos.get(id) {
            if let Some(k) = felder.keys().find(|k| {
                !["text", "richtung", "farbe", "seite", "von_seite"].contains(&k.as_str())
            }) {
                return Err(format!(
                    "Bei einer Verbindung sind nur `text`, `richtung`, `farbe`, `seite` und `von_seite` änderbar, nicht `{k}`."
                ));
            }
            let v = self.verbindungen[pos].as_mut().expect("lying connection");
            let text = match felder.get("text") {
                None => v.text.clone(),
                Some(Value::Null) => None,
                Some(t) => Some(verbindung_text(t)?),
            };
            let richtung = match felder.get("richtung") {
                None => v.richtung,
                wert => wahl(wert, RICHTUNG_FEHLER)?,
            };
            let farbe = match felder.get("farbe") {
                None => v.farbe,
                wert => lesbare_farbe(wert),
            };
            let seite = match felder.get("seite") {
                None => v.seite,
                wert => wahl(wert, SEITE_FEHLER)?,
            };
            let von_seite = match felder.get("von_seite") {
                None => v.von_seite,
                wert => wahl(wert, SEITE_FEHLER)?,
            };
            v.text = text;
            v.richtung = richtung;
            v.farbe = farbe;
            v.seite = seite;
            v.von_seite = von_seite;
            return Ok(());
        }
        Err(format!(
            "{id} liegt nicht auf dem Brett (nie gelegt oder weggenommen)."
        ))
    }

    fn weg(&mut self, e: &Event) -> std::result::Result<(), String> {
        let id = text_feld(e, "id")?;
        if let Some(pos) = self.element_pos.remove(id) {
            self.elemente[pos] = None;
            // Its connections leave the state with it, without a line of their own.
            for slot in &mut self.verbindungen {
                if slot.as_ref().is_some_and(|v| v.von == id || v.nach == id) {
                    let v = slot.take().expect("checked");
                    self.verbindung_pos.remove(&v.id);
                }
            }
            return Ok(());
        }
        if let Some(pos) = self.verbindung_pos.remove(id) {
            self.verbindungen[pos] = None;
            return Ok(());
        }
        Err(format!(
            "{id} liegt nicht auf dem Brett (nie gelegt oder weggenommen)."
        ))
    }

    fn verbinde(&mut self, e: &Event, wer: Wer) -> std::result::Result<(), String> {
        let id = text_feld(e, "id")?;
        if id.parse::<Id>().is_err() {
            return Err(format!("`id` „{id}“ ist keine ULID."));
        }
        if self.vergeben.contains(id) {
            return Err(format!("Die ID {id} gibt es auf diesem Brett schon."));
        }
        let von = text_feld(e, "von")?;
        let nach = text_feld(e, "nach")?;
        for (feld, ziel) in [("von", von), ("nach", nach)] {
            if !self.element_pos.contains_key(ziel) {
                return Err(format!("`{feld}`: {ziel} liegt nicht auf dem Brett."));
            }
        }
        if von == nach {
            return Err("`von` und `nach` sind dasselbe Element.".into());
        }
        if self
            .verbindungen
            .iter()
            .flatten()
            .any(|v| v.von == von && v.nach == nach)
        {
            return Err(format!("{von} ist mit {nach} schon verbunden."));
        }
        let text = match e.get("text") {
            None | Some(Value::Null) => None,
            Some(t) => Some(verbindung_text(t)?),
        };
        let richtung = wahl(e.get("richtung"), RICHTUNG_FEHLER)?;
        let farbe = lesbare_farbe(e.get("farbe"));
        let seite = wahl(e.get("seite"), SEITE_FEHLER)?;
        let von_seite = wahl(e.get("von_seite"), SEITE_FEHLER)?;
        self.vergeben.insert(id.to_string());
        self.verbindung_pos
            .insert(id.to_string(), self.verbindungen.len());
        self.verbindungen.push(Some(Verbindung {
            id: id.to_string(),
            von: von.to_string(),
            nach: nach.to_string(),
            text,
            richtung,
            farbe,
            seite,
            von_seite,
            wer,
        }));
        Ok(())
    }
}

fn text_feld<'a>(m: &'a Map<String, Value>, k: &str) -> std::result::Result<&'a str, String> {
    match m.get(k) {
        None => Err(format!("Pflichtfeld `{k}` fehlt.")),
        Some(v) => v.as_str().ok_or_else(|| format!("`{k}` ist kein Text.")),
    }
}

fn verbindung_text(t: &Value) -> std::result::Result<String, String> {
    let t = t.as_str().ok_or("`text` ist ein Text.")?;
    laenge("text", t, 1, MAX_VERBINDUNG_TEXT)?;
    if t.contains(['\n', '\r']) {
        return Err("`text` einer Verbindung ist eine Zeile.".into());
    }
    formel_befehle("text", t, false)?;
    Ok(t.to_string())
}

const RICHTUNG_FEHLER: &str = "`richtung` ist `ohne`, `ziel` oder `beide`.";
const SEITE_FEHLER: &str = "`seite` ist `oben`, `rechts`, `unten` oder `links`.";
const FARBE_FEHLER: &str = "`farbe` ist accent, gruen, orange, pink, rot, ink, muted, gelb, blau, himmelblau, tuerkis, hellgruen, mint, sand, pfirsich, rosa, lila oder lavendel.";

/// An optional word of a connection: missing or `null` is none, an unknown word refuses the line.
fn wahl<T: serde::de::DeserializeOwned>(
    wert: Option<&Value>,
    fehler: &str,
) -> std::result::Result<Option<T>, String> {
    match wert {
        None | Some(Value::Null) => Ok(None),
        Some(wert) => serde_json::from_value(wert.clone())
            .map(Some)
            .map_err(|_| fehler.into()),
    }
}

/// The colour of a connection as read: a word this version does not know (from a newer one) draws
/// like no colour, as at an element; writing refuses it before (`anhaengen`).
fn lesbare_farbe(wert: Option<&Value>) -> Option<Farbe> {
    wert.and_then(|w| serde_json::from_value(w.clone()).ok())
}

fn ist_bekannt(element: &Map<String, Value>) -> bool {
    element
        .get("art")
        .and_then(Value::as_str)
        .and_then(felder_der_art)
        .is_some()
}

fn bekanntes_feld(art: &str, k: &str) -> bool {
    matches!(k, "id" | "art" | "farbe") || art_feld(art, k)
}

/// A field of `art` itself or, on a tile, of its Matrix-Raster cell.
fn art_feld(art: &str, k: &str) -> bool {
    felder_der_art(art).is_some_and(|f| f.contains(&k))
        || (matrix::traegt(art) && matrix::FELDER.contains(&k))
}

/// A known element as the state shows it: only the fields of its `art`, a colour only if known.
fn bereinigt(element: &Map<String, Value>) -> Map<String, Value> {
    let art = element["art"].as_str().unwrap_or_default();
    let farbe = farbe_bekannt(element);
    element
        .iter()
        .filter(|(k, v)| bekanntes_feld(art, k) && !v.is_null() && (farbe || *k != "farbe"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// Whether a hint value after `Hinweis (vom Blatt):` only says there is no hint on the sheet.
fn ist_leerer_hinweis_wert(wert: &str) -> bool {
    let sauber = wert
        .trim()
        .trim_end_matches(['.', ';', ',', ')', ' '])
        .trim()
        .to_lowercase();
    matches!(
        sauber.as_str(),
        "" | "keiner"
            | "keine"
            | "keines"
            | "kein"
            | "kein hinweis"
            | "nicht vorhanden"
            | "entfällt"
            | "entfaellt"
            | "none"
            | "n/a"
            | "-"
            | "–"
            | "—"
            | "/"
    )
}

/// Byte length of a leading `Hinweis vom Blatt:` or `Hinweis:` label (ASCII, case-insensitive).
fn hinweis_kopf_len(s: &str) -> Option<usize> {
    if s.get(..18)
        .is_some_and(|p| p.eq_ignore_ascii_case("hinweis vom blatt:"))
    {
        Some(18)
    } else if s
        .get(..8)
        .is_some_and(|p| p.eq_ignore_ascii_case("hinweis:"))
    {
        Some(8)
    } else {
        None
    }
}

/// Strips empty sheet-hint clauses from a single line without touching real hints.
fn ohne_leeren_hinweis_zeile(zeile: &str) -> String {
    let mut cur = zeile.to_string();
    loop {
        let mut entfernt = false;
        let mut suche_ab = 0;
        while suche_ab < cur.len() {
            let mut treffer = None;
            let mut prev_alpha = false;
            for (rel, ch) in cur[suche_ab..].char_indices() {
                let pos = suche_ab + rel;
                if !prev_alpha {
                    if let Some(len) = hinweis_kopf_len(&cur[pos..]) {
                        treffer = Some((pos, len));
                        break;
                    }
                }
                prev_alpha = ch.is_alphabetic();
            }
            let Some((pos, len)) = treffer else { break };
            let after = &cur[pos + len..];
            let klammer = cur[..pos].trim_end().ends_with('(');
            let mut end = after.len();
            for (i, ch) in after.char_indices() {
                match ch {
                    ';' | '|' | '·' => {
                        end = i;
                        break;
                    }
                    '—' | '–' if !after[..i].trim().is_empty() => {
                        end = i;
                        break;
                    }
                    ')' if klammer => {
                        end = i;
                        break;
                    }
                    '.' if after[i + 1..].starts_with(char::is_whitespace) => {
                        end = i + 1;
                        break;
                    }
                    _ => {}
                }
            }
            if !ist_leerer_hinweis_wert(&after[..end]) {
                suche_ab = pos + len;
                continue;
            }
            let before = &cur[..pos];
            let tail = &after[end..];
            let (left, right) = if klammer && tail.starts_with(')') {
                (
                    before
                        .trim_end()
                        .strip_suffix('(')
                        .unwrap_or(before)
                        .trim_end(),
                    tail.strip_prefix(')').unwrap_or(tail).trim_start(),
                )
            } else {
                let mut l = before
                    .trim_end()
                    .trim_end_matches([';', '|', '·', '—', '–', ','])
                    .trim_end();
                if let Some(ohne_strich) = l.strip_suffix(" -") {
                    l = ohne_strich.trim_end();
                }
                (l, tail.trim_start())
            };
            cur = if left.is_empty() {
                right
                    .trim_start_matches([';', '|', '·', '—', '–', ',', '.'])
                    .trim_start()
                    .to_string()
            } else if right.is_empty() {
                left.to_string()
            } else if right.starts_with(['.', ',', ';', ':', '!', '?']) {
                format!("{left}{right}")
            } else {
                format!("{left} {right}")
            };
            entfernt = true;
            break;
        }
        if !entfernt {
            break;
        }
    }
    cur.trim().to_string()
}

/// Strips empty sheet-hint clauses such as „Hinweis vom Blatt: keiner.“ from a tutor text tile
/// (T6e). Real hints („Hinweis vom Blatt: Maxwell-Relation“ or „Hinweis: keiner der Terme …“)
/// stay intact. Fast path borrows unchanged text without allocating.
pub fn ohne_leeren_hinweis(text: &str) -> Cow<'_, str> {
    if !text
        .as_bytes()
        .windows(7)
        .any(|w| w.eq_ignore_ascii_case(b"hinweis"))
    {
        return Cow::Borrowed(text);
    }
    let mut zeilen = Vec::new();
    for zeile in text.lines() {
        let sauber = ohne_leeren_hinweis_zeile(zeile);
        if !sauber.is_empty() {
            zeilen.push(sauber);
        }
    }
    let neu = zeilen.join("\n");
    if neu == text {
        Cow::Borrowed(text)
    } else {
        Cow::Owned(neu)
    }
}

/// Checks an element against the rules of its `art`. One of an unknown `art` only needs an ID
/// and no reserved field: its rules belong to a newer version.
fn pruefe_element(m: &Map<String, Value>) -> std::result::Result<(), String> {
    let id = text_feld(m, "id")?;
    if id.parse::<Id>().is_err() {
        return Err(format!("`id` „{id}“ ist keine ULID."));
    }
    let art = text_feld(m, "art")?;
    if felder_der_art(art).is_none() {
        return Ok(());
    }
    let mut geprueft = m.clone();
    // A colour of a newer version draws like none, it does not cost the element.
    if !farbe_bekannt(m) {
        geprueft.remove("farbe");
    }
    if matrix::traegt(art) {
        matrix::aus(m).map_err(|e| format!("Element `{art}` {id}: {e}"))?;
    } else {
        geprueft.retain(|k, _| !matrix::FELDER.contains(&k.as_str()));
    }
    let el: BrettElement = kacheln::mit_feld(&geprueft, felder_der_art(art).unwrap_or_default())
        .map_err(|e| format!("Element `{art}` {id}: {e}"))?;
    for (k, v) in m.iter().filter(|(k, _)| bekanntes_feld(art, k)) {
        if let Some(s) = v.as_str() {
            formel_befehle(k, s, art == "zeile" && k == "formel")?;
        }
    }
    let rahmen = |r: &Rahmen| -> std::result::Result<(), String> {
        koord("x", r.x)?;
        koord("y", r.y)?;
        mass("b", r.b)?;
        mass("h", r.h)
    };
    match &el.form {
        Form::Text { x, y, text, b, .. } => {
            koord("x", *x)?;
            koord("y", *y)?;
            laenge("text", text, 1, MAX_TEXT)?;
            if let Some(b) = b {
                mass("b", *b)?;
            }
        }
        Form::Formel {
            x,
            y,
            formel,
            zeilen,
            herkunft,
            marke,
        } => {
            koord("x", *x)?;
            koord("y", *y)?;
            match (formel, zeilen) {
                (Some(formel), None) => {
                    laenge("formel", formel, 1, MAX_FORMEL)?;
                    eine_formel(formel)?;
                }
                (None, Some(zeilen)) => {
                    if herkunft.is_some() || marke.is_some() {
                        return Err("Mit `zeilen` stehen `herkunft` und `marke` an jeder Zeile, nicht an der Kachel.".into());
                    }
                    kacheln::pruefe_formelzeilen(zeilen)?;
                }
                _ => {
                    return Err("`formel` hat genau eines: `formel` (eine Formel) oder `zeilen` (mehrere, die zusammen erklärt werden).".into())
                }
            }
            if let Some(h) = herkunft {
                block::pruefe_herkunft("herkunft", h)?;
            }
        }
        Form::Zeile {
            x,
            y,
            rechnung,
            formel,
            warum,
            herkunft,
            ..
        } => {
            koord("x", *x)?;
            koord("y", *y)?;
            laenge("rechnung", rechnung, 1, MAX_RECHNUNG)?;
            if !name_zeichen(rechnung) {
                return Err("`rechnung` hat nur `a-z`, `0-9` und `-`.".into());
            }
            laenge("formel", formel, 1, MAX_FORMEL)?;
            eine_formel(formel)?;
            if let Some(w) = warum {
                laenge("warum", w, 0, MAX_WARUM)?;
            }
            if let Some(h) = herkunft {
                block::pruefe_herkunft("herkunft", h)?;
            }
        }
        Form::Kasten { titel, rahmen: r } => {
            rahmen(r)?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_KASTEN_TITEL)?;
            }
        }
        Form::Pfeil {
            von, nach, text, ..
        } => {
            for (feld, [px, py]) in [("von", von), ("nach", nach)] {
                koord(feld, *px)?;
                koord(feld, *py)?;
            }
            if let Some(t) = text {
                laenge("text", t, 0, MAX_PFEIL_TEXT)?;
            }
        }
        Form::Pfad { d, rahmen: r, .. } => {
            rahmen(r)?;
            laenge("d", d, 1, MAX_PFAD)?;
            pruefe_pfad(d)?;
        }
        Form::Tafel { ziel, rahmen: r } => {
            rahmen(r)?;
            if ziel.parse::<Id>().is_err() {
                return Err(format!("`ziel` „{ziel}“ ist keine Tafel-ID (ULID)."));
            }
        }
        Form::Applet { ziel, rahmen: r } => {
            rahmen(r)?;
            if !crate::lernen::gueltiger_applet_key(ziel) {
                return Err(format!(
                    "`ziel` „{ziel}“ ist kein Applet-Key (`a-z`, `0-9`, `-`)."
                ));
            }
        }
        Form::Lektion { ziel, rahmen: r } => {
            rahmen(r)?;
            if ziel.parse::<Id>().is_err() {
                return Err(format!("`ziel` „{ziel}“ ist keine Lektions-ID (ULID)."));
            }
        }
        Form::Pdf { seite: Some(0), .. } => return Err("`seite` zählt ab 1.".into()),
        Form::Pdf {
            markiere: Some(t), ..
        } if laenge("markiere", t, 1, MAX_TEXT).is_err() => laenge("markiere", t, 1, MAX_TEXT)?,
        Form::Loesungsblatt {
            ziel,
            aufgabe,
            titel,
            angabe,
            ausschnitte,
            rahmen: r,
        } => {
            rahmen(r)?;
            if ziel.parse::<Id>().is_err() {
                return Err(format!("`ziel` „{ziel}“ ist keine ID (ULID)."));
            }
            if let Some(t) = aufgabe {
                laenge("aufgabe", t, 0, MAX_KASTEN_TITEL)?;
            }
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_TITEL)?;
            }
            if let Some(t) = angabe {
                laenge("angabe", t, 0, MAX_TEXT)?;
            }
            for a in ausschnitte {
                if a.quelle.parse::<Id>().is_err() && !crate::pdf::gueltige_quelle(&a.quelle) {
                    return Err(format!(
                        "`ausschnitte[].quelle` „{}“ ist weder die ID einer Quelle noch ein PDF-Pfad wie `Optik/Skript.pdf`.",
                        a.quelle
                    ));
                }
                if a.seite == 0 {
                    return Err("`ausschnitte[].seite` zählt ab 1.".into());
                }
                if !a.bereich.auf_seite() {
                    return Err("`ausschnitte[].bereich` ist `{x, y, b, h}` in Anteilen der Seite von links oben (0 bis 1), `b` und `h` größer als 0, ganz auf der Seite.".into());
                }
            }
        }
        Form::Notiz { ziel, rahmen: r }
        | Form::Pdf {
            ziel, rahmen: r, ..
        }
        | Form::Brett { ziel, rahmen: r } => {
            rahmen(r)?;
            if ziel.parse::<Id>().is_err() {
                return Err(format!("`ziel` „{ziel}“ ist keine ID (ULID)."));
            }
        }
        Form::Web {
            url,
            titel,
            auszug,
            bild,
            von,
            abgerufen,
            rahmen: r,
            ..
        } => {
            rahmen(r)?;
            crate::web_kachel::pruefe_url(url).map_err(|e| e.to_string())?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_KASTEN_TITEL)?;
            }
            if let Some(t) = auszug {
                laenge("auszug", t, 1, MAX_WEB_AUSZUG)?;
            }
            if let Some(p) = bild {
                crate::lektion::anhang::pruefe_pfad(p).map_err(|f| format!("`bild` „{p}“: {f}"))?;
            }
            if let Some(v) = von {
                if v.parse::<Id>().is_err() {
                    return Err(format!("`von` „{v}“ ist keine ID (ULID)."));
                }
            }
            if let Some(d) = abgerufen {
                if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() {
                    return Err(format!("`abgerufen` „{d}“ ist kein Datum (JJJJ-MM-TT)."));
                }
            }
        }
        Form::Gruppe { titel, rahmen: r } => {
            rahmen(r)?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_KASTEN_TITEL)?;
            }
        }
        Form::Ausschnitt {
            quelle,
            seite,
            bereich,
            text,
            rahmen: r,
        } => {
            rahmen(r)?;
            if quelle.parse::<Id>().is_err() && !crate::pdf::gueltige_quelle(quelle) {
                return Err(format!(
                    "`quelle` „{quelle}“ ist weder die ID einer Quelle noch ein PDF-Pfad wie `Optik/Skript.pdf`."
                ));
            }
            if *seite == 0 {
                return Err("`seite` ist eine ganze Zahl ab 1.".into());
            }
            if !bereich.auf_seite() {
                return Err("`bereich` ist `{x, y, b, h}` in Anteilen der Seite von links oben (0 bis 1), `b` und `h` größer als 0, ganz auf der Seite.".into());
            }
            laenge("text", text, 1, MAX_SATZ)?;
        }
        Form::Bild {
            pfad,
            text,
            rahmen: r,
        } => {
            rahmen(r)?;
            crate::lektion::anhang::pruefe_pfad(pfad)
                .map_err(|f| format!("`pfad` „{pfad}“: {f}"))?;
            if let Some(t) = text {
                laenge("text", t, 1, MAX_SATZ)?;
            }
        }
        Form::Frage {
            text,
            optionen,
            richtig,
            rahmen: r,
            ..
        } => {
            rahmen(r)?;
            laenge("text", text, 1, MAX_FRAGE)?;
            if !ANTWORTEN.contains(&optionen.len()) {
                return Err(format!(
                    "`optionen` hat {} Antworten, erlaubt sind 2 bis 5.",
                    optionen.len()
                ));
            }
            for o in optionen {
                laenge("optionen.text", &o.text, 1, MAX_ANTWORT)?;
                formel_befehle("optionen.text", &o.text, false)?;
                if let Some(e) = &o.erklaerung {
                    laenge("optionen.erklaerung", e, 1, MAX_SATZ)?;
                    formel_befehle("optionen.erklaerung", e, false)?;
                }
            }
            if !matches!(richtig[..], [i] if i < optionen.len()) {
                return Err(
                    "`richtig` nennt genau eine Antwort, ihre Nummer in `optionen` ab 0.".into(),
                );
            }
        }
        Form::Graph { rahmen: r, .. }
        | Form::Tabelle { rahmen: r, .. }
        | Form::Dreid { rahmen: r, .. } => rahmen(r)?,
        Form::Abfrage {
            abfrage,
            titel,
            daten,
            rahmen: r,
        } => {
            rahmen(r)?;
            if !ABFRAGEN.contains(&abfrage.as_str()) {
                return Err(format!(
                    "`abfrage` „{abfrage}“ gibt es nicht; es gibt {}.",
                    ABFRAGEN.join(", ")
                ));
            }
            for (k, v) in daten.iter().flatten() {
                formel_befehle("daten", k, false)?;
                abfrage_daten(v, MAX_DATEN_TIEFE)?;
            }
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_KASTEN_TITEL)?;
            }
        }
        Form::Anwendung {
            titel,
            text,
            rahmen: r,
        } => {
            rahmen(r)?;
            laenge("text", text, 1, MAX_TEXT)?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_KASTEN_TITEL)?;
            }
        }
        Form::Kopie {
            titel, rahmen: r, ..
        } => {
            rahmen(r)?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_KASTEN_TITEL)?;
            }
        }
        Form::Pruefblatt {
            probe_id,
            titel,
            schreib_modus,
            rahmen: r,
            ..
        } => {
            rahmen(r)?;
            laenge("probe_id", probe_id, 1, 64)?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_TITEL)?;
            }
            if let Some(m) = schreib_modus {
                if !matches!(m.as_str(), "app" | "papier") {
                    return Err(format!(
                        "`schreib_modus` „{m}“ muss `app` oder `papier` sein."
                    ));
                }
            }
        }
        Form::Pruefbilanz {
            probe_id,
            titel,
            rahmen: r,
            ..
        } => {
            rahmen(r)?;
            laenge("probe_id", probe_id, 1, 64)?;
            if let Some(t) = titel {
                laenge("titel", t, 0, MAX_TITEL)?;
            }
        }
        Form::Rechnung { .. } | Form::Strich { .. } => {}
    }
    kacheln::pruefe(&el.form)
}

/// Deepest nesting inside `abfrage.daten`; a `kurzcheck` with its pairs needs 5.
const MAX_DATEN_TIEFE: usize = 8;

/// Every text and key inside `abfrage.daten`, at any depth, obeys the formula rules.
fn abfrage_daten(v: &Value, tiefe: usize) -> std::result::Result<(), String> {
    if tiefe == 0 {
        return Err(format!(
            "`daten` ist tiefer als {MAX_DATEN_TIEFE} Ebenen verschachtelt."
        ));
    }
    match v {
        Value::String(s) => formel_befehle("daten", s, false),
        Value::Array(a) => a.iter().try_for_each(|v| abfrage_daten(v, tiefe - 1)),
        Value::Object(o) => o.iter().try_for_each(|(k, v)| {
            formel_befehle("daten", k, false)?;
            abfrage_daten(v, tiefe - 1)
        }),
        _ => Ok(()),
    }
}

/// Fields inside `bereich` and the options that this version does not know; only for writing.
fn ist_strich(el: &Map<String, Value>) -> bool {
    el.get("art").and_then(Value::as_str) == Some("strich")
}

fn fremdes_unterfeld(el: &Map<String, Value>) -> Option<String> {
    let bereich = el.get("bereich").and_then(Value::as_object).into_iter();
    let optionen = el
        .get("optionen")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object);
    bereich
        .flat_map(|b| {
            b.keys()
                .filter(|k| !["x", "y", "b", "h"].contains(&k.as_str()))
        })
        .chain(optionen.flat_map(|o| {
            o.keys()
                .filter(|k| !["text", "erklaerung"].contains(&k.as_str()))
        }))
        .next()
        .cloned()
}

fn farbe_bekannt(m: &Map<String, Value>) -> bool {
    m.get("farbe")
        .is_none_or(|f| f.is_null() || serde_json::from_value::<Farbe>(f.clone()).is_ok())
}

/// `formel` is exactly one `$…$`, not `$$…$$` and not two formulas.
pub(crate) fn eine_formel(s: &str) -> std::result::Result<(), String> {
    match s.strip_prefix('$').and_then(|r| r.strip_suffix('$')) {
        Some(innen)
            if !innen.is_empty()
                && !innen
                    .char_indices()
                    .any(|(i, c)| c == '$' && !innen[..i].ends_with('\\')) =>
        {
            Ok(())
        }
        _ => Err("`formel` ist genau eine Formel in `$…$`, etwa `$p V = n R T$`. Text dazu ist ein `text`, eine zweite Formel ein zweites Element `formel`.".into()),
    }
}

fn name_zeichen(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn koord(feld: &str, v: f64) -> std::result::Result<(), String> {
    if v.is_finite() && (-KOORD..=KOORD).contains(&v) {
        Ok(())
    } else {
        Err(format!(
            "`{feld}` ist {v}, erlaubt sind −10 000 bis 10 000 Brett-Einheiten."
        ))
    }
}

fn mass(feld: &str, v: f64) -> std::result::Result<(), String> {
    if v.is_finite() && (1.0..=MAX_MASS).contains(&v) {
        Ok(())
    } else {
        Err(format!(
            "`{feld}` ist {v}, erlaubt sind 1 bis 2 000 Brett-Einheiten."
        ))
    }
}

pub(crate) fn laenge(
    feld: &str,
    s: &str,
    min: usize,
    max: usize,
) -> std::result::Result<(), String> {
    let n = s.chars().count();
    if (min..=max).contains(&n) {
        Ok(())
    } else {
        Err(format!(
            "`{feld}` hat {n} Zeichen, erlaubt sind {min} bis {max}."
        ))
    }
}

/// KaTeX commands that reach out of the formula (links, pictures, raw HTML attributes). Only
/// a `zeile` may use `\htmlClass`, and only with term marks `t-<name>`.
pub(crate) fn formel_befehle(feld: &str, s: &str, marken: bool) -> std::result::Result<(), String> {
    const BEFEHLE: &[&str] = &[
        "\\href",
        "\\url",
        "\\includegraphics",
        "\\htmlId",
        "\\htmlStyle",
        "\\htmlData",
        "\\htmlClass",
    ];
    for (i, _) in s.match_indices('\\') {
        let rest = &s[i..];
        let Some(b) = BEFEHLE.iter().find(|b| {
            rest.starts_with(**b)
                && !rest[b.len()..]
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_alphabetic())
        }) else {
            continue;
        };
        let klasse = rest[b.len()..]
            .strip_prefix('{')
            .and_then(|r| r.split_once('}'))
            .map(|(k, _)| k);
        let marke = klasse
            .and_then(|k| k.strip_prefix("t-"))
            .is_some_and(name_zeichen);
        if !(marken && *b == "\\htmlClass" && marke) {
            return Err(format!(
                "`{feld}`: `{b}` ist nicht erlaubt (nur `\\htmlClass{{t-<name>}}` in einer `zeile`, Name nur a-z, 0-9, -)."
            ));
        }
    }
    Ok(())
}

/// Path data as the contract allows them: `^[MLHVCSQTAZmlhvcsqtaz0-9.,+\- ]{1,5000}$`. No other
/// character gets through, so `d` can never carry markup, script or a reference. The range
/// 0..100 is how the app draws it (a 100 × 100 `viewBox`), not a rule.
fn pruefe_pfad(d: &str) -> std::result::Result<(), String> {
    match d
        .chars()
        .find(|c| !(c.is_ascii_digit() || "MLHVCSQTAZmlhvcsqtaz.,+- ".contains(*c)))
    {
        Some(c) => Err(format!(
            "`d` hat nur die Befehle M L H V C S Q T A Z, Ziffern, `.`, `,`, `+`, `-` und Leerzeichen, nicht „{c}“."
        )),
        None => Ok(()),
    }
}

/// The order of a board's events: by time, at the same time by file name (`<geraet>-…`) and
/// line, as `log::read_all` orders them. It does not depend on the order in which files arrived,
/// so two devices compute the same state. Read line by line here, not with `read_all`, so every
/// skipped line keeps its file and line and an event without valid `t` is skipped, not sorted last.
fn rechnen(zeilen: &[LogZeile]) -> (Zustand, Vec<Gemeldet>) {
    let mut gemeldet = Vec::new();
    let mut melde = |z: &LogZeile, e: Option<&Event>, grund: String| {
        let id = e.and_then(|e| {
            e.get("id")
                .or_else(|| e.get("element").and_then(|el| el.get("id")))
                .and_then(Value::as_str)
                .map(str::to_string)
        });
        gemeldet.push(Gemeldet {
            grund,
            id,
            datei: Some(z.datei.clone()),
            zeile: Some(z.zeile),
        })
    };
    let mut ereignisse = Vec::new();
    let mut nicht_leer = 0;
    for z in zeilen {
        if z.text.trim().is_empty() {
            continue;
        }
        nicht_leer += 1;
        if z.text.len() > MAX_ZEILE {
            melde(
                z,
                None,
                format!("Die Zeile ist länger als {} KB.", MAX_ZEILE / 1024),
            );
            continue;
        }
        let Ok(Value::Object(e)) = serde_json::from_str::<Value>(&z.text) else {
            melde(z, None, "Die Zeile ist kein JSON-Objekt.".into());
            continue;
        };
        let Some(t) = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
        else {
            melde(
                z,
                Some(&e),
                "Pflichtfeld `t` fehlt oder ist keine Zeit mit Zone.".into(),
            );
            continue;
        };
        if !e.get("art").is_some_and(Value::is_string) {
            melde(z, Some(&e), "Pflichtfeld `art` fehlt.".into());
            continue;
        }
        ereignisse.push(((t, z.datei.as_str(), z.zeile), z, e));
    }
    ereignisse.sort_by(|a, b| a.0.cmp(&b.0));
    let mut zustand = Zustand {
        letztes: ereignisse.last().map(|(k, _, _)| k.0),
        zeilen: nicht_leer,
        ..Zustand::default()
    };
    for (_, z, e) in &ereignisse {
        zustand.ereignisse += 1;
        if let Err(grund) = zustand.anwenden(e) {
            melde(z, Some(e), grund);
        }
    }
    gemeldet.sort_by(|a, b| (&a.datei, a.zeile).cmp(&(&b.datei, b.zeile)));
    (zustand, gemeldet)
}

/// The state of a board from its head and its log lines. Pure: reads and writes nothing.
pub fn stand(kopf: &BrettKopf, zeilen: &[LogZeile]) -> BrettStand {
    let (z, gemeldet) = rechnen(zeilen);
    stand_aus(kopf, z, gemeldet)
}

fn stand_aus(kopf: &BrettKopf, z: Zustand, gemeldet: Vec<Gemeldet>) -> BrettStand {
    let liegend: Vec<Liegend> = z.elemente.into_iter().flatten().collect();
    let (bekannt, fremd): (Vec<Liegend>, Vec<Liegend>) =
        liegend.into_iter().partition(|l| ist_bekannt(&l.element));
    let mut weg: HashSet<String> = HashSet::new();
    let mut elemente = Vec::with_capacity(bekannt.len());
    for l in bekannt {
        let mut element = bereinigt(&l.element);
        if l.wer != Wer::Ich && element.get("art").and_then(Value::as_str) == Some("text") {
            if let Some(t) = element.get("text").and_then(Value::as_str) {
                let sauber = ohne_leeren_hinweis(t);
                if sauber.is_empty() {
                    if let Some(id) = element.get("id").and_then(Value::as_str) {
                        weg.insert(id.to_string());
                    }
                    continue;
                }
                if sauber != t {
                    element.insert("text".into(), Value::String(sauber.into_owned()));
                }
            }
        }
        elemente.push(Liegend { element, ..l });
    }
    let nummern: BTreeSet<u32> = elemente
        .iter()
        .chain(fremd.iter())
        .filter_map(|e| e.schritt)
        .collect();
    let antworten = z
        .antworten
        .into_iter()
        .filter(|a| z.element_pos.contains_key(&a.id) && !weg.contains(&a.id))
        .collect();
    let verbindungen = z
        .verbindungen
        .into_iter()
        .flatten()
        .filter(|v| !weg.contains(&v.von) && !weg.contains(&v.nach))
        .collect();
    let feld_analyse = felder::feld_analyse(&elemente);
    let feld_analyse = (!feld_analyse.ist_leer()).then_some(feld_analyse);
    BrettStand {
        id: kopf.id.clone(),
        titel: kopf.titel.clone(),
        fach: kopf.fach.clone(),
        thema: kopf.thema.clone(),
        lektion: kopf.lektion.clone(),
        cortex: kopf.cortex.clone(),
        elemente,
        fremde: fremd
            .into_iter()
            .map(|l| Fremd {
                id: l.element["id"].as_str().unwrap_or_default().to_string(),
                art: l.element["art"].as_str().unwrap_or_default().to_string(),
                wer: l.wer,
                schritt: l.schritt,
            })
            .collect(),
        schritte: nummern
            .into_iter()
            .map(|nr| Schritt {
                nr,
                satz: z.saetze.get(&nr).cloned(),
            })
            .collect(),
        verbindungen,
        gemeldet,
        antworten,
        mit_art: false,
        feld_analyse,
    }
}

/// All lines of all log files of a board folder, files sorted by name.
pub fn log_zeilen(ordner: &Path) -> Result<Vec<LogZeile>> {
    let mut aus = Vec::new();
    for (name, pfad) in eintraege(ordner)? {
        if log::device_from_log_filename(&name).is_none() || !echte_datei(&pfad) {
            continue;
        }
        let bytes = std::fs::read(&pfad).map_err(io(&pfad))?;
        for (i, zeile) in bytes.split(|b| *b == b'\n').enumerate() {
            aus.push(LogZeile {
                datei: name.clone(),
                zeile: i + 1,
                // A line torn inside a character stays a line that is no JSON and is reported.
                text: String::from_utf8_lossy(zeile).into_owned(),
            });
        }
    }
    Ok(aus)
}

/// The names and paths in a folder, sorted by name.
fn eintraege(ordner: &Path) -> Result<Vec<(String, PathBuf)>> {
    let mut aus: Vec<(String, PathBuf)> = std::fs::read_dir(ordner)
        .map_err(io(ordner))?
        .filter_map(|e| e.ok())
        .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
        .collect();
    aus.sort();
    Ok(aus)
}

fn echte_datei(pfad: &Path) -> bool {
    std::fs::symlink_metadata(pfad).is_ok_and(|m| m.is_file())
}

/// The board folders, without hidden ones (a board being built) and symlinks.
pub(crate) fn ordner_liste(vault: &Vault) -> Result<Vec<PathBuf>> {
    let wurzel = vault.path(ORDNER);
    if !wurzel.is_dir() {
        return Ok(Vec::new());
    }
    Ok(eintraege(&wurzel)?
        .into_iter()
        .filter(|(n, p)| {
            !n.starts_with('.') && std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir())
        })
        .map(|(_, p)| p)
        .collect())
}

fn ordner_id(ordner: &Path) -> Option<Id> {
    ordner.file_name()?.to_str()?.get(..26)?.parse().ok()
}

fn kopf_aus(vault: &Vault, ordner: &Path, doc: &Document) -> BrettKopf {
    let text = |k: &str| frontmatter::text(doc, k);
    BrettKopf {
        id: text("id").unwrap_or_default(),
        titel: text("titel").unwrap_or_default(),
        fach: text("fach"),
        thema: text("thema"),
        lektion: text("lektion"),
        cortex: text("cortex"),
        begleit: text("begleit"),
        ordner: crate::notiz::relativ(vault, ordner),
    }
}

pub(crate) fn finde(vault: &Vault, id: &str) -> Result<(PathBuf, BrettKopf)> {
    let fehlt = || abgelehnt(format!("Kein Brett mit der ID „{id}“."));
    let gesucht: Id = id.trim().parse().map_err(|_| fehlt())?;
    if let Some(ordner) = puffer::pfad_holen(vault.root(), gesucht) {
        if ordner_id(&ordner) == Some(gesucht)
            && std::fs::symlink_metadata(&ordner).is_ok_and(|m| m.is_dir())
        {
            let datei = ordner.join(DATEI);
            if datei.is_file() {
                if let Ok(doc) = frontmatter::read(&datei) {
                    let kopf = kopf_aus(vault, &ordner, &doc);
                    if kopf.id.is_empty() || kopf.id == gesucht.to_string() {
                        return Ok((ordner, kopf));
                    }
                }
            }
        }
        puffer::pfad_vergessen(vault.root(), gesucht);
    }
    let ordner = ordner_liste(vault)?
        .into_iter()
        .find(|o| ordner_id(o) == Some(gesucht))
        .ok_or_else(fehlt)?;
    let doc = frontmatter::read(&ordner.join(DATEI))?;
    let kopf = kopf_aus(vault, &ordner, &doc);
    puffer::pfad_merken(vault.root(), gesucht, ordner.clone());
    Ok((ordner, kopf))
}

/// The state of the board with this ID. A `lektion` of an exam kept back is not named, as in
/// [`liste`].
pub fn lesen(vault: &Vault, id: &str) -> Result<BrettStand> {
    let (ordner, kopf) = finde(vault, id)?;
    let (z, gemeldet) = puffer::rechnen_ordner(&ordner)?;
    fertig(vault, stand_aus(&kopf, z, gemeldet))
}

/// What [`lesen`] adds to the computed state from the rest of the vault.
fn fertig(vault: &Vault, mut st: BrettStand) -> Result<BrettStand> {
    if let Some(l) = st.lektion.as_deref().and_then(|l| l.parse::<Id>().ok()) {
        if steuerung::ist_zurueckgehalten(vault, l)? {
            st.lektion = None;
        }
    }
    verdeckte_weg(vault, &mut st)?;
    // Shared, not copied: a yes or no needs no copy of every session event.
    st.mit_art = log::read_shared(&vault.path(protokoll::ORDNER))?
        .events
        .iter()
        .any(|e| {
            e.get("art").and_then(Value::as_str) == Some("wb_block")
                && e.get("brett").and_then(Value::as_str) == Some(st.id.as_str())
                && e.contains_key("erklaerart")
        });
    Ok(st)
}

/// An `ausschnitt` of an exam kept back is never shown, to the tutor neither: it leaves the state
/// with its connections, and `gemeldet` says so. Writing one is refused; this is for one that got
/// into the log anyway (by hand, from Git, or before the exam was kept back).
fn verdeckte_weg(vault: &Vault, st: &mut BrettStand) -> Result<()> {
    if !st.elemente.iter().any(|l| {
        matches!(
            l.element["art"].as_str(),
            Some("ausschnitt" | "pdf" | "loesungsblatt")
        )
    }) {
        return Ok(());
    }
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    let mut weg = HashSet::new();
    for l in &st.elemente {
        if ausschnitt_verdeckt(vault, &verdeckt, &l.element)?
            || kacheln::pdf_verdeckt(vault, &verdeckt, &l.element)?
        {
            weg.insert(l.element["id"].as_str().unwrap_or_default().to_string());
        }
    }
    st.elemente
        .retain(|l| !weg.contains(l.element["id"].as_str().unwrap_or_default()));
    st.verbindungen
        .retain(|v| !weg.contains(&v.von) && !weg.contains(&v.nach));
    if !weg.is_empty() {
        let fa = felder::feld_analyse(&st.elemente);
        st.feld_analyse = (!fa.ist_leer()).then_some(fa);
    }
    st.gemeldet.extend(weg.into_iter().map(|id| Gemeldet {
        grund: "PDF oder Ausschnitt aus einer zurückgehaltenen Prüfung, nicht gezeigt.".into(),
        id: Some(id),
        datei: None,
        zeile: None,
    }));
    Ok(())
}

/// The PDF of a `quelle`: the path itself, or the `datei` of a source object if it is an ID.
fn quelle_datei(vault: &Vault, quelle: &str) -> Result<Option<String>> {
    match quelle.parse::<Id>() {
        Err(_) => Ok(Some(quelle.to_string())),
        Ok(id) => Ok(objekte::find(vault, id)?
            .filter(|o| o.doc.get_str("typ") == Some("quelle"))
            .and_then(|o| frontmatter::text(&o.doc, "datei"))),
    }
}

/// The PDF of an `ausschnitt`: its `quelle` if that is a path, the `datei` of the source if it is
/// the ID of one, `None` if there is no such source.
fn ausschnitt_datei(vault: &Vault, el: &Map<String, Value>) -> Result<Option<String>> {
    let quelle = el.get("quelle").and_then(Value::as_str).unwrap_or_default();
    quelle_datei(vault, quelle)
}

/// Resolves a missing PDF path through `datei_verschoben` events (following the fixed file ID to
/// its current path) when it lives in a local Datei-Vault.
fn finde_verschobenes_pdf(vault: &Vault, alt: &str) -> Result<Option<String>> {
    let log = crate::dateien::ereignisse(vault)?;
    let mut exakt = None;
    let mut nur_name = None;
    let mut nur_name_mehrfach = false;
    let hat_ordner = alt.contains('/');
    // Walk newest-first so the most recent rename from `alt` wins if a path was ever reused.
    for e in log.events.iter().rev() {
        if e.get("art").and_then(Value::as_str) != Some("datei_verschoben") {
            continue;
        }
        let (Some(von), Some(datei_id)) = (
            e.get("von").and_then(Value::as_str),
            e.get("datei")
                .and_then(Value::as_str)
                .and_then(|s| s.parse::<Id>().ok()),
        ) else {
            continue;
        };
        if von == alt {
            exakt = Some(datei_id);
            break;
        }
        if !hat_ordner && crate::pdf::name_von(von) == alt {
            match nur_name {
                None => nur_name = Some(datei_id),
                Some(bisher) if bisher != datei_id => nur_name_mehrfach = true,
                Some(_) => {}
            }
        }
    }
    let Some(id) = exakt.or(if nur_name_mehrfach { None } else { nur_name }) else {
        return Ok(None);
    };
    let Some((_, d)) = crate::dateien::datei_nach_kennung(vault, id)? else {
        return Ok(None);
    };
    if !d.da || !crate::pdf::gueltige_quelle(&d.pfad) {
        return Ok(None);
    }
    Ok(Some(d.pfad))
}

/// The PDF an `ausschnitt` shows, for the app (the `datei` of a source ID, a path as it is).
/// When the stored path is missing locally, resolves it through the `datei_verschoben` history
/// so cut-outs survive renames and moves. Refused when the source is not there or the PDF belongs
/// to an exam kept back.
pub fn ausschnitt_pdf(vault: &Vault, quelle: &str) -> Result<String> {
    let el = Map::from_iter([("quelle".to_string(), Value::from(quelle))]);
    let mut datei = ausschnitt_datei(vault, &el)?
        .ok_or_else(|| abgelehnt(format!("Die Quelle „{quelle}“ gibt es im Vault nicht.")))?;
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    if steuerung::pdf_verdeckt(&verdeckt, &datei) {
        return Err(abgelehnt(
            "Das PDF gehört zu einer zurückgehaltenen Prüfung.",
        ));
    }
    if matches!(crate::pdf::finde(vault, &datei), Ok(None)) {
        if let Some(aktuell) = finde_verschobenes_pdf(vault, &datei)? {
            if steuerung::pdf_verdeckt(&verdeckt, &aktuell) {
                return Err(abgelehnt(
                    "Das PDF gehört zu einer zurückgehaltenen Prüfung.",
                ));
            }
            datei = aktuell;
        }
    }
    Ok(datei)
}

/// A picture pasted onto a whiteboard (0.7, I4): stored as `anhang/wb/<new id>.<ending>`, where a
/// `bild` element can name it and sync carries it to every device. The ending comes from the
/// bytes, the limits are the bridge's (2 MB, 4096 pixels a side), so every pasted file stays small.
pub fn bild_ablegen(vault: &Vault, bytes: &[u8]) -> Result<String> {
    let endung = if bytes.starts_with(b"\x89PNG") {
        "png"
    } else if bytes.starts_with(&[0xff, 0xd8]) {
        "jpg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err(abgelehnt("Nur PNG, JPG oder WebP lassen sich einfügen."));
    };
    let pfad = format!("anhang/wb/{}.{endung}", Id::new());
    crate::bruecke::pruefe_bild(&pfad, bytes).map_err(abgelehnt)?;
    write_atomic(&vault.root().join(&pfad), bytes)?;
    Ok(pfad)
}

fn ausschnitt_verdeckt(
    vault: &Vault,
    verdeckt: &BTreeSet<String>,
    el: &Map<String, Value>,
) -> Result<bool> {
    if verdeckt.is_empty() {
        return Ok(false);
    }
    match el.get("art").and_then(Value::as_str) {
        Some("ausschnitt") => {
            Ok(ausschnitt_datei(vault, el)?.is_some_and(|d| steuerung::pdf_verdeckt(verdeckt, &d)))
        }
        Some("loesungsblatt") => {
            let Some(liste) = el.get("ausschnitte").and_then(Value::as_array) else {
                return Ok(false);
            };
            for a in liste {
                let Some(q) = a.get("quelle").and_then(Value::as_str) else {
                    continue;
                };
                if quelle_datei(vault, q)?.is_some_and(|d| steuerung::pdf_verdeckt(verdeckt, &d)) {
                    return Ok(true);
                }
            }
            Ok(false)
        }
        _ => Ok(false),
    }
}

/// The ID of an object of type `typ` that is in the vault.
fn objekt_id(vault: &Vault, text: &str, typ: &str) -> Result<Id> {
    let fehlt = || abgelehnt(format!("`{typ}` „{text}“ gibt es im Vault nicht."));
    let id: Id = text.trim().parse().map_err(|_| fehlt())?;
    objekte::find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some(typ))
        .map(|_| id)
        .ok_or_else(fehlt)
}

/// Creates a board as a whole: `brett.md` goes into a hidden folder that then takes its place.
pub fn anlegen(
    vault: &Vault,
    titel: &str,
    fach: Option<&str>,
    thema: Option<&str>,
    lektion: Option<&str>,
) -> Result<BrettKopf> {
    anlegen_mit(vault, titel, fach, thema, lektion, None, None)
}

/// [`anlegen`], for a whiteboard with its `cortex` and the file it accompanies (`begleit`), both
/// checked by the caller.
fn anlegen_mit(
    vault: &Vault,
    titel: &str,
    fach: Option<&str>,
    thema: Option<&str>,
    lektion: Option<&str>,
    cortex: Option<&str>,
    begleit: Option<&str>,
) -> Result<BrettKopf> {
    let titel = titel.trim();
    if titel.is_empty() || titel.chars().count() > MAX_TITEL || titel.chars().any(char::is_control)
    {
        return Err(abgelehnt("`titel` ist eine Zeile mit 1 bis 200 Zeichen."));
    }
    let id = Id::new();
    let mut doc = Document::new(id, TYP, titel);
    for (k, v) in [("fach", fach), ("thema", thema), ("lektion", lektion)] {
        if let Some(v) = v.map(str::trim).filter(|v| !v.is_empty()) {
            let oid = objekt_id(vault, v, k)?;
            if k == "lektion" && steuerung::ist_zurueckgehalten(vault, oid)? {
                return Err(abgelehnt(
                    "Die Lektion gehört zu einer zurückgehaltenen Prüfung.",
                ));
            }
            doc.set(k, oid.to_string());
        }
    }
    if let Some(c) = cortex {
        doc.set("cortex", c);
    }
    if let Some(b) = begleit {
        doc.set("begleit", b);
    }
    let bau = vault.path(ORDNER).join(format!(".neu-{id}"));
    let ziel = vault.path(ORDNER).join(format!("{id}-{}", slug(titel)));
    let gebaut =
        write_atomic(&bau.join(DATEI), doc.render().as_bytes()).and_then(|()| rename(&bau, &ziel));
    if gebaut.is_err() {
        let _ = remove_dir_all(&bau);
    }
    gebaut?;
    Ok(kopf_aus(vault, &ziel, &doc))
}

fn tafel_da(vault: &Vault, id: &str) -> Result<bool> {
    Ok(tafeln::liste(vault, None)?.iter().any(|t| t.id == id))
}

fn applet_da(vault: &Vault, key: &str) -> bool {
    crate::lernen::gueltiger_applet_key(key)
        && std::fs::symlink_metadata(vault.path("applets").join(key)).is_ok_and(|m| m.is_dir())
}

fn lektion_da(vault: &Vault, id: &str) -> Result<bool> {
    let Ok(id) = id.trim().parse::<Id>() else {
        return Ok(false);
    };
    Ok(objekte::find(vault, id)?.is_some_and(|o| o.doc.get_str("typ") == Some("lektion")))
}

fn loesungsblatt_da(vault: &Vault, id: &str) -> Result<bool> {
    let Ok(id) = id.trim().parse::<Id>() else {
        return Ok(false);
    };
    crate::loesungsblatt::da(vault, id)
}

/// Whether the `ziel` of a card element exists; `None` for elements without one.
fn ziel_da(vault: &Vault, element: &Map<String, Value>) -> Result<Option<bool>> {
    let ziel = element
        .get("ziel")
        .and_then(Value::as_str)
        .unwrap_or_default();
    Ok(match element.get("art").and_then(Value::as_str) {
        Some("tafel") => Some(tafel_da(vault, ziel)?),
        Some("applet") => Some(applet_da(vault, ziel)),
        Some("lektion") => Some(lektion_da(vault, ziel)?),
        Some("loesungsblatt") => Some(loesungsblatt_da(vault, ziel)?),
        // A path is only valid on devices with the same folders, so only a source ID is checked.
        Some("ausschnitt")
            if element
                .get("quelle")
                .and_then(Value::as_str)
                .is_some_and(|q| q.parse::<Id>().is_ok()) =>
        {
            Some(ausschnitt_datei(vault, element)?.is_some())
        }
        _ => None,
    })
}

/// Why the `ziel` of a card or the source of an `ausschnitt` cannot be laid: not in the vault, or
/// the PDF of an exam kept back.
fn ziel_fehler(
    vault: &Vault,
    brett: Option<&str>,
    el: &Map<String, Value>,
) -> Result<Option<String>> {
    let art = el.get("art").and_then(Value::as_str);
    if matches!(art, Some("notiz" | "pdf" | "brett")) {
        return kacheln::ziel_fehler(vault, brett, el);
    }
    let ausschnitt = art == Some("ausschnitt");
    if ziel_da(vault, el)? == Some(false) {
        let k = if ausschnitt { "quelle" } else { "ziel" };
        return Ok(Some(format!("`{k}` gibt es im Vault nicht.")));
    }
    if matches!(art, Some("ausschnitt" | "loesungsblatt"))
        && ausschnitt_verdeckt(vault, &steuerung::zurueckgehaltene_pdfs(vault)?, el)?
    {
        return Ok(Some(
            "Das PDF gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt.".into(),
        ));
    }
    if art == Some("lektion") {
        if let Some(id) = el
            .get("ziel")
            .and_then(Value::as_str)
            .and_then(|z| z.parse::<Id>().ok())
        {
            if steuerung::ist_zurueckgehalten(vault, id)? {
                return Ok(Some(
                    "Die Lektion gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt."
                        .into(),
                ));
            }
        }
    }
    // Checked when laid, on the device that lays it; a path laid elsewhere stays valid (ziel_da).
    let quelle = el.get("quelle").and_then(Value::as_str).unwrap_or_default();
    if ausschnitt {
        let ist_id = quelle.parse::<Id>().is_ok();
        // A malformed quelle is left to the element's own check and its message.
        let datei = if ist_id {
            ausschnitt_datei(vault, el)?
        } else if crate::pdf::gueltige_quelle(quelle) {
            Some(quelle.to_string())
        } else {
            None
        };
        if let Some(datei) = datei {
            let Some(fund) = crate::pdf::fund(vault, &datei)? else {
                if !ist_id {
                    return Ok(Some(format!(
                        "Ein PDF „{quelle}“ gibt es auf diesem Gerät nicht. Schick als `quelle` `app.pdf.datei` aus `wo_bin_ich` oder die `quelle` eines `suche`-Treffers mit `typ: pdf` (vorher mit `zeige_pdf` prüfen)."
                    )));
                }
                return Ok(None);
            };
            let seite = el
                .get("seite")
                .and_then(Value::as_u64)
                .and_then(|s| u32::try_from(s).ok())
                .filter(|&s| s > 0);
            if let Some(seite) = seite {
                // Only reject when lopdf can parse the file; minimal/exotic PDFs fall back to pdf.js.
                if let Ok(seiten) = crate::pdf::seitenanzahl(&fund.pfad) {
                    if seite > seiten {
                        return Ok(Some(format!(
                            "Das PDF „{datei}“ hat nur {seiten} {}, nicht Seite {seite}.",
                            if seiten == 1 { "Seite" } else { "Seiten" }
                        )));
                    }
                }
            }
        }
    }
    Ok(None)
}

/// Checks one event against the board's state and appends it to this device's log. `t` is
/// `jetzt`, or one second after the latest event of the board if that is later: a clock that is
/// behind, or the same second, must not sort a change before the element it changes. Refused,
/// with nothing appended: whatever the state would skip, an element of an unknown `art` (also
/// changing one), an unknown `farbe`, a missing `ziel`, the 501st lying element and a line over
/// 64 KB.
pub fn anhaengen(
    vault: &Vault,
    brett: &str,
    ereignis: Event,
    jetzt: DateTime<FixedOffset>,
) -> Result<PathBuf> {
    Ok(anhaengen_alle(vault, brett, vec![ereignis], jetzt)?
        .pop()
        .expect("one event, one path"))
}

/// Several events at once, all or none (B4: a step of the tutor is one call). Each is checked
/// against the state the ones before it leave, as [`anhaengen`] would one by one; the first
/// refused one is named by its number and nothing is appended. `t` grows by a second per event.
pub fn anhaengen_alle(
    vault: &Vault,
    brett: &str,
    ereignisse: Vec<Event>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<PathBuf>> {
    Ok(anhaengen_aus(vault, brett, |_| Ok(ereignisse), jetzt)?.0)
}

/// [`anhaengen`] that gives the state after it, as [`lesen`] would, from the state the check
/// already computed: a stroke costs one replay of the board, not two (audit 25. 11., point 7).
pub fn anhaengen_und_lesen(
    vault: &Vault,
    brett: &str,
    ereignis: Event,
    jetzt: DateTime<FixedOffset>,
) -> Result<BrettStand> {
    // The line is on disk before the caller has its state: until then `Wache` must not judge it.
    let schreibt = puffer::EigenesSchreiben::beginnen(&finde(vault, brett)?.0);
    let (_, st) = anhaengen_kern(vault, brett, |_, _, _| Ok(vec![ereignis]), jetzt)?;
    let st = fertig(vault, st)?;
    schreibt.merken(&st);
    Ok(st)
}

/// [`anhaengen_alle`] with the events made from the state under the lock: a change built on what
/// lies (a whole `zeilen` list) must not undo what another writer appended meanwhile.
fn anhaengen_aus(
    vault: &Vault,
    brett: &str,
    mache: impl FnOnce(&Zustand) -> Result<Vec<Event>>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Vec<PathBuf>, BrettStand)> {
    anhaengen_kern(vault, brett, |_, z, _| mache(z), jetzt)
}

/// Like [`anhaengen_aus`], handing `mache` a [`BrettStand`] computed under the board's lock.
/// Returning an empty event list writes nothing.
pub(super) fn anhaengen_mit_stand(
    vault: &Vault,
    brett: &str,
    mache: impl FnOnce(&BrettStand) -> Result<Vec<Event>>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Vec<PathBuf>, BrettStand)> {
    anhaengen_kern(
        vault,
        brett,
        |kopf, z, gemeldet| {
            let st = stand_aus(kopf, z.clone(), gemeldet.to_vec());
            mache(&st)
        },
        jetzt,
    )
}

#[cfg(test)]
thread_local! {
    /// Runs once in [`anhaengen_kern`] when the line is on disk but not yet remembered.
    static NACH_SCHREIBEN: std::cell::RefCell<Option<Box<dyn FnOnce()>>> =
        const { std::cell::RefCell::new(None) };
}

fn anhaengen_kern(
    vault: &Vault,
    brett: &str,
    mache: impl FnOnce(&BrettKopf, &Zustand, &[Gemeldet]) -> Result<Vec<Event>>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Vec<PathBuf>, BrettStand)> {
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    let (ordner, kopf) = finde(vault, brett)?;
    // Read, check and append under the board's lock: the app and the tutor are two processes.
    let _sperre = sperre(vault, ordner_id(&ordner).expect("found by its ID"))?;
    // Deleted (`whiteboards::loeschen`) while this writer waited for the lock.
    if !ordner.join(DATEI).is_file() {
        puffer::entfernen(&ordner);
        return Err(abgelehnt(format!("Kein Brett mit der ID „{brett}“.")));
    }
    let (mut zustand, gemeldet) = puffer::rechnen_ordner(&ordner)?;
    let mut ereignisse = mache(&kopf, &zustand, &gemeldet)?;
    if ereignisse.is_empty() {
        return Ok((Vec::new(), stand_aus(&kopf, zustand, gemeldet)));
    }
    // A free board grows in one tile (WB2); kept only if the folded events pass the same checks.
    if let Some(neu) = fortschreiben::zusammenfassen(&kopf, &zustand, &ereignisse) {
        let mut probe = zustand.clone();
        if pruefe_alle(
            vault,
            Some(&kopf.id),
            &mut probe,
            &mut neu.clone(),
            &geraet,
            jetzt,
        )
        .is_ok()
        {
            ereignisse = neu;
        }
    }
    pruefe_alle(
        vault,
        Some(&kopf.id),
        &mut zustand,
        &mut ereignisse,
        &geraet,
        jetzt,
    )?;
    // One call: a block lands whole or not at all, with one sync, and the watch sees it once.
    let pfade = log::append_many(&ordner, &geraet, ereignisse.clone())?;
    #[cfg(test)]
    if let Some(f) = NACH_SCHREIBEN.take() {
        f();
    }
    // Update the in-memory replay cache under `_sperre` so subsequent reads/appends reuse `zustand`
    // without re-parsing the log.
    puffer::speichern_nach_schreiben(&ordner, &zustand, &gemeldet);
    kacheln::gelegt_protokollieren(vault, &kopf.id, &ereignisse, jetzt);
    // The checked events come after every line (`t` past the latest), so this is the replay.
    Ok((pfade, stand_aus(&kopf, zustand, gemeldet)))
}

/// One writer per board on this device, across processes: without it two writers could both
/// check against the same state (the same free 500th place) and both append. Below `.lern/`,
/// local like every lock; the file is named by the parsed ID, never by what a caller sent.
pub(crate) fn sperre(vault: &Vault, id: Id) -> Result<crate::bruecke::SchreibSperre> {
    let pfad = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join(SPERREN)
        .join(format!("{id}.lock"));
    crate::bruecke::sperre_an(&pfad, crate::bruecke::SPERRE_WARTEN)
}

/// [`anhaengen_alle`] without writing: checks the events against the board `brett`, or against
/// an empty one that is still to be made (`None`). Gives the state they would leave, so a block
/// on them can be checked before anything is written (K2).
/// `einsetzen` of a calculation's line names a side formula that already lies (0.8.34, E2): a
/// `formel`, `rechnung` or `zeile`, laid before the calculation; else the pointer has nothing to take.
fn pruefe_einsetzen(zustand: &Zustand, e: &Event) -> std::result::Result<(), String> {
    let el = e.get("element").or_else(|| e.get("felder"));
    let zeilen = el.and_then(|v| v.get("zeilen")).and_then(Value::as_array);
    for (i, z) in zeilen.into_iter().flatten().enumerate() {
        let Some(id) = z.get("einsetzen").and_then(Value::as_str) else {
            continue;
        };
        let art = zustand
            .element(id)
            .and_then(|l| l.element.get("art").and_then(Value::as_str));
        if !matches!(art, Some("formel" | "rechnung" | "zeile")) {
            return Err(format!(
                "`zeilen[{i}].einsetzen`: {id} ist keine Formel auf dem Whiteboard. Leg die Nebenformel (`formel`) vor der Rechnung und nenne ihre ID oder Nummer."
            ));
        }
    }
    Ok(())
}

pub fn pruefen(vault: &Vault, brett: Option<&str>, ereignisse: &[Event]) -> Result<BrettStand> {
    let (mut zustand, kopf) = match brett {
        Some(b) => {
            let (ordner, kopf) = finde(vault, b)?;
            (puffer::rechnen_ordner(&ordner)?.0, kopf)
        }
        None => (Zustand::default(), BrettKopf::default()),
    };
    let jetzt = chrono::Local::now().fixed_offset();
    pruefe_alle(
        vault,
        brett.map(|_| kopf.id.as_str()),
        &mut zustand,
        &mut ereignisse.to_vec(),
        "pruefen",
        jetzt,
    )?;
    Ok(stand_aus(&kopf, zustand, Vec::new()))
}

/// Checks each event in turn and gives it `t` and `geraet`. With more than one, a refusal says
/// which event it was.
fn pruefe_alle(
    vault: &Vault,
    brett: Option<&str>,
    zustand: &mut Zustand,
    ereignisse: &mut [Event],
    geraet: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let n = ereignisse.len();
    for (i, e) in ereignisse.iter_mut().enumerate() {
        pruefe_eines(vault, brett, zustand, e, geraet, jetzt).map_err(|f| match f {
            Error::Rejected(t) if n > 1 => abgelehnt(format!(
                "Ereignis {} von {n}: {t} Nichts wurde geschrieben.",
                i + 1
            )),
            f => f,
        })?;
    }
    Ok(())
}

fn pruefe_eines(
    vault: &Vault,
    brett: Option<&str>,
    zustand: &mut Zustand,
    ereignis: &mut Event,
    geraet: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let art = ereignis
        .get("art")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let nein = |grund: &str| abgelehnt(format!("`{art}` abgelehnt: {grund}"));
    if !matches!(
        art.as_str(),
        "brett_lege"
            | "brett_aendere"
            | "brett_weg"
            | "brett_verbinde"
            | "brett_antwort"
            | "brett_einschub"
    ) {
        return Err(nein(
            "`art` ist `brett_lege`, `brett_aendere`, `brett_weg`, `brett_verbinde` oder `brett_antwort`.",
        ));
    }
    // The learner's own things are his (B4): the tutor changes and removes only what it laid.
    // Connecting to them stays open.
    if matches!(art.as_str(), "brett_aendere" | "brett_weg")
        && ereignis.get("wer").and_then(Value::as_str) == Some("tutor")
    {
        let id = ereignis
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let wer = zustand.element(id).map(|l| l.wer).or_else(|| {
            let pos = *zustand.verbindung_pos.get(id)?;
            zustand.verbindungen[pos].as_ref().map(|v| v.wer)
        });
        if wer == Some(Wer::Ich) {
            return Err(nein(&format!(
                "{id} gehört dem Lernenden (`wer: ich`); der Tutor ändert und nimmt nur weg, was er selbst gelegt hat."
            )));
        }
    }
    let vom_tutor = ereignis.get("wer").and_then(Value::as_str) == Some("tutor");
    match art.as_str() {
        "brett_lege" => {
            if let Some(Value::Object(el)) = ereignis.get_mut("element") {
                if !ist_bekannt(el) {
                    return Err(nein("Diese Version kennt die `art` des Elements nicht."));
                }
                if !farbe_bekannt(el) {
                    return Err(nein(
                        "`farbe` ist accent, gruen, orange, pink, rot, ink, muted, gelb, blau, himmelblau, tuerkis, hellgruen, mint, sand, pfirsich, rosa, lila oder lavendel.",
                    ));
                }
                // TW1: a field the `art` does not have (`groesse` at a `formel`) changes nothing on
                // the board, but refusing it threw away the tutor's whole block: measured 39 of
                // 81 s of a turn went to the block that was then written again. From the tutor it
                // is left out. Everyone else stays refused: there it may be the field of a newer
                // version, which this one must not drop.
                let art = el["art"].as_str().unwrap_or_default().to_string();
                if vom_tutor {
                    el.retain(|k, _| bekanntes_feld(&art, k));
                } else if let Some(k) = el.keys().find(|k| !bekanntes_feld(&art, k)) {
                    return Err(nein(&format!("`{k}` gibt es bei `{art}` nicht.")));
                }
                let el = &*el;
                let (kacheln, striche) = zustand.liegend();
                if ist_strich(el) && striche >= MAX_STRICHE {
                    return Err(nein(&format!(
                        "Auf dem Brett liegen schon {MAX_STRICHE} Striche, mehr gehen nicht."
                    )));
                }
                if !ist_strich(el) && kacheln >= MAX_ELEMENTE {
                    return Err(nein(&format!(
                        "Auf dem Brett liegen schon {MAX_ELEMENTE} Elemente, mehr gehen nicht."
                    )));
                }
                if let Some(k) = fremdes_unterfeld(el) {
                    return Err(nein(&format!("`{k}` gibt es bei `{art}` nicht.")));
                }
                if let Some(g) = ziel_fehler(vault, brett, el)? {
                    return Err(nein(&g));
                }
                if art == "abfrage" {
                    if let Some(a) = el.get("abfrage").and_then(Value::as_str) {
                        if ABFRAGEN.contains(&a) {
                            kacheln::pruefe_abfrage_daten(
                                a,
                                el.get("daten").and_then(Value::as_object),
                            )
                            .map_err(|g| nein(&g))?;
                        }
                    }
                }
            }
        }
        "brett_verbinde" => {
            if !farbe_bekannt(ereignis) {
                return Err(nein(FARBE_FEHLER));
            }
        }
        "brett_aendere" => {
            let id = ereignis
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let felder = ereignis.get("felder").and_then(Value::as_object);
            if let (true, Some(f)) = (zustand.verbindung_pos.contains_key(id), felder) {
                if !farbe_bekannt(f) {
                    return Err(nein(FARBE_FEHLER));
                }
            }
            if let (Some(el), Some(f)) = (zustand.element(id), felder) {
                if !ist_bekannt(&el.element) {
                    return Err(nein("Diese Version kennt die `art` des Elements nicht."));
                }
                if !farbe_bekannt(f) {
                    return Err(nein(
                        "`farbe` ist accent, gruen, orange, pink, rot, ink, muted, gelb, blau, himmelblau, tuerkis, hellgruen, mint, sand, pfirsich, rosa, lila oder lavendel.",
                    ));
                }
                let mut neu = el.element.clone();
                neu.extend(f.iter().map(|(k, v)| (k.clone(), v.clone())));
                // Only what is written now: a newer version's subfield must not block a move.
                if let Some(k) = fremdes_unterfeld(f) {
                    return Err(nein(&format!("`{k}` gibt es hier nicht.")));
                }
                if f.contains_key("ziel") || f.contains_key("quelle") {
                    if let Some(g) = ziel_fehler(vault, brett, &neu)? {
                        return Err(nein(&g));
                    }
                }
                if el.element.get("art").and_then(Value::as_str) == Some("abfrage")
                    && (f.contains_key("abfrage") || f.contains_key("daten"))
                {
                    let mut geprueft = el.element.clone();
                    for (k, v) in f {
                        match v {
                            Value::Null => {
                                geprueft.remove(k);
                            }
                            v => {
                                geprueft.insert(k.clone(), v.clone());
                            }
                        }
                    }
                    if let Some(a) = geprueft.get("abfrage").and_then(Value::as_str) {
                        if ABFRAGEN.contains(&a) {
                            kacheln::pruefe_abfrage_daten(
                                a,
                                geprueft.get("daten").and_then(Value::as_object),
                            )
                            .map_err(|g| nein(&g))?;
                        }
                    }
                }
            }
        }
        _ => {}
    }
    let t = match zustand.letztes {
        Some(l) if l + chrono::Duration::seconds(1) > jetzt => {
            (l + chrono::Duration::seconds(1)).with_timezone(&jetzt.timezone())
        }
        _ => jetzt,
    };
    // Before applying: an answer takes its `t` from the event, as when the log is replayed.
    ereignis.insert(
        "t".into(),
        t.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    pruefe_einsetzen(zustand, ereignis).map_err(|g| nein(&g))?;
    zustand.anwenden(ereignis).map_err(|g| nein(&g))?;
    if art == "brett_antwort" {
        let richtig = zustand.antworten.last().expect("just applied").ist_richtig;
        ereignis.insert("richtig".into(), richtig.into());
    }
    ereignis.insert("geraet".into(), geraet.into());
    if serde_json::to_string(&ereignis)?.len() >= MAX_ZEILE {
        return Err(nein("Die Zeile wäre länger als 64 KB."));
    }
    // The next event of the same batch comes after this one.
    zustand.ereignisse += 1;
    zustand.zeilen += 1;
    zustand.letztes = Some(t);
    Ok(())
}

/// Quiet time after a change of the log before the state is computed again, so a burst of lines
/// (a tutor laying a step) gives one state.
pub const RUHE: std::time::Duration = std::time::Duration::from_millis(50);
/// At most this long a steady stream of changes postpones the state.
pub const HOECHSTENS: std::time::Duration = std::time::Duration::from_millis(300);

/// Watches the log of one board (B3) like [`crate::buehne::Wache`] watches the commands: a change
/// from another process, another device (sync) or the app itself calls `bei_stand` with the
/// state computed again. Dropping it ends the watch; no call comes after that.
pub struct Wache {
    _watcher: notify::RecommendedWatcher,
    tx: std::sync::mpsc::Sender<()>,
    aus: std::sync::Arc<std::sync::atomic::AtomicBool>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl Wache {
    /// `bei_stand` runs on the watch's own thread.
    pub fn start(
        vault: &Vault,
        id: &str,
        bei_stand: impl Fn(Result<BrettStand>) + Send + 'static,
    ) -> Result<Self> {
        use notify::Watcher as _;
        use std::sync::atomic::Ordering;
        let (ordner, _) = finde(vault, id)?;
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        let ereignis = tx.clone();
        let mut watcher = notify::RecommendedWatcher::new(
            move |res: notify::Result<notify::Event>| {
                // Reading the log for the state is an access too; it must not start another round.
                if !matches!(res, Ok(ref e) if matches!(e.kind, notify::EventKind::Access(_))) {
                    let _ = ereignis.send(());
                }
            },
            notify::Config::default(),
        )
        .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        watcher
            .watch(&ordner, notify::RecursiveMode::NonRecursive)
            .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        let aus = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let ist_aus = aus.clone();
        let (vault, id) = (vault.clone(), id.to_string());
        let nochmal = tx.clone();
        let worker = std::thread::Builder::new()
            .name("lern-brett".into())
            .spawn(move || {
                buendeln(
                    &rx,
                    || ist_aus.load(Ordering::SeqCst),
                    || {
                        let vorher = puffer::echo_nummer(&ordner);
                        let stand = lesen(&vault, &id);
                        match puffer::echo_pruefen(&ordner, vorher, stand.as_ref().ok()) {
                            puffer::Echo::Eigenes => {}
                            puffer::Echo::Fremd => bei_stand(stand),
                            // Looked at again after `RUHE`, so nothing foreign is lost.
                            puffer::Echo::Ueberholt => {
                                let _ = nochmal.send(());
                            }
                        }
                    },
                )
            })
            .map_err(|e| abgelehnt(format!("file watcher: {e}")))?;
        Ok(Wache {
            _watcher: watcher,
            tx,
            aus,
            worker: Some(worker),
        })
    }
}

/// The worker of [`Wache`]: after a change, waits for [`RUHE`] without another one (at most
/// [`HOECHSTENS`]), then calls `bei` once. Ends as soon as `aus` holds or the channel closes.
fn buendeln(rx: &std::sync::mpsc::Receiver<()>, aus: impl Fn() -> bool, mut bei: impl FnMut()) {
    use std::sync::mpsc::RecvTimeoutError;
    while !aus() && rx.recv().is_ok() {
        let ende = std::time::Instant::now() + HOECHSTENS;
        loop {
            // The wake-up of `drop` arrives as a change: end at once, not after the bundle.
            if aus() {
                return;
            }
            let rest = ende.saturating_duration_since(std::time::Instant::now());
            match rx.recv_timeout(RUHE.min(rest)) {
                Ok(()) if !rest.is_zero() => {}
                Ok(()) | Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        if aus() {
            return;
        }
        bei();
    }
}

impl Drop for Wache {
    fn drop(&mut self) {
        self.aus.store(true, std::sync::atomic::Ordering::SeqCst);
        // Wakes the worker; it sees `aus` and ends without another call.
        let _ = self.tx.send(());
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}

/// The readable boards, by ID. A board with `thema` but no `fach` gets the topic's subject; a
/// `lektion` of an exam kept back is left out. Free boards have none of the three.
pub fn liste(vault: &Vault) -> Result<Vec<BrettKopf>> {
    let zurueck = steuerung::zurueckgehaltene_lektionen(vault)?;
    let mut aus = Vec::new();
    for o in ordner_liste(vault)? {
        let Ok(doc) = frontmatter::read(&o.join(DATEI)) else {
            continue;
        };
        let mut k = kopf_aus(vault, &o, &doc);
        if k.fach.is_none() {
            if let Some(t) = k.thema.as_deref().and_then(|t| t.parse().ok()) {
                k.fach = objekte::find(vault, t)?.and_then(|o| frontmatter::text(&o.doc, "fach"));
            }
        }
        if k.lektion
            .as_deref()
            .and_then(|l| l.parse::<Id>().ok())
            .is_some_and(|l| zurueck.contains(&l))
        {
            k.lektion = None;
        }
        aus.push(k);
    }
    aus.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(aus)
}

/// For `lern pruefe`: `brett.md` of every board and what is wrong with each board, by file.
pub fn pruefe(vault: &Vault) -> Result<(Vec<PathBuf>, Befunde)> {
    let mut dateien = Vec::new();
    let mut befunde: Befunde = Vec::new();
    let mut ids: BTreeMap<Id, PathBuf> = BTreeMap::new();
    let mut lektionen: BTreeMap<String, PathBuf> = BTreeMap::new();
    let zurueck = steuerung::zurueckgehaltene_lektionen(vault)?;
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    let tafel_ids: HashSet<String> = tafeln::liste(vault, None)?
        .into_iter()
        .map(|t| t.id)
        .collect();
    if vault.path(ORDNER).is_dir() {
        for (name, pfad) in eintraege(&vault.path(ORDNER))? {
            if name.starts_with(".neu-") {
                befunde.push((
                    pfad,
                    Befund::warnung(None, "Abgebrochenes Anlegen eines Bretts; kann weg."),
                ));
            }
        }
    }
    for o in ordner_liste(vault)? {
        let datei = o.join(DATEI);
        let fehler = |b: &mut Befunde, t: String| b.push((datei.clone(), Befund::fehler(None, t)));
        let warnung =
            |b: &mut Befunde, t: String| b.push((datei.clone(), Befund::warnung(None, t)));
        dateien.push(datei.clone());
        for (name, pfad) in eintraege(&o)? {
            let log = log::device_from_log_filename(&name).is_some() && echte_datei(&pfad);
            // Hidden files (`.DS_Store`, editor files) are passed over; others only warn, so a
            // stray file does not turn the whole check red.
            if name != DATEI && !log && !name.starts_with('.') {
                befunde.push((
                    pfad,
                    Befund::warnung(
                        None,
                        "Gehört nicht ins Brett: nur `brett.md` und Logs `<geraet>-<JJJJ-MM>.jsonl`.",
                    ),
                ));
            }
        }
        let text = match echte_datei(&datei).then(|| std::fs::read_to_string(&datei)) {
            Some(Ok(t)) => t,
            _ => {
                fehler(
                    &mut befunde,
                    "`brett.md` fehlt oder ist nicht lesbar.".into(),
                );
                continue;
            }
        };
        if crate::notiz::hat_konfliktmarken(&text) {
            fehler(&mut befunde, "`brett.md` hat Konfliktmarken.".into());
            continue;
        }
        let doc = match frontmatter::parse(&text) {
            Ok(d) => d,
            Err(e) => {
                fehler(&mut befunde, format!("`brett.md` ist nicht lesbar: {e}"));
                continue;
            }
        };
        match (doc.id(), ordner_id(&o)) {
            (Some(a), Some(b)) if a == b => match ids.get(&a) {
                Some(erste) => fehler(
                    &mut befunde,
                    format!("Die Brett-ID {a} hat schon {}.", erste.display()),
                ),
                None => {
                    ids.insert(a, datei.clone());
                }
            },
            _ => fehler(
                &mut befunde,
                "`id` fehlt, ist keine ULID oder nicht der Anfang des Ordnernamens.".into(),
            ),
        }
        if doc.get_str("typ") != Some(TYP) {
            fehler(&mut befunde, "`typ` muss `brett` sein.".into());
        }
        if doc.meta.get("schema").and_then(serde_yaml::Value::as_u64)
            != Some(u64::from(SCHEMA_VERSION))
        {
            fehler(
                &mut befunde,
                format!("`schema` muss {SCHEMA_VERSION} sein."),
            );
        }
        match doc.get_str("titel") {
            Some(t)
                if !t.trim().is_empty()
                    && t.chars().count() <= MAX_TITEL
                    && !t.contains(['\n', '\r']) => {}
            _ => fehler(
                &mut befunde,
                "`titel` ist eine Zeile mit 1 bis 200 Zeichen.".into(),
            ),
        }
        let mut bezug = BTreeMap::new();
        for k in ["fach", "thema", "lektion"] {
            let Some(v) = frontmatter::text(&doc, k) else {
                continue;
            };
            match v.parse::<Id>() {
                Err(_) => fehler(&mut befunde, format!("`{k}` „{v}“ ist keine ULID.")),
                Ok(id) => {
                    match objekte::find(vault, id)?.filter(|o| o.doc.get_str("typ") == Some(k)) {
                        None => warnung(&mut befunde, format!("`{k}` {v} gibt es im Vault nicht.")),
                        Some(obj) => {
                            bezug.insert(k, obj);
                        }
                    }
                }
            }
        }
        if let (Some(f), Some(t)) = (frontmatter::text(&doc, "fach"), bezug.get("thema")) {
            if frontmatter::text(&t.doc, "fach").as_deref() != Some(f.as_str()) {
                warnung(&mut befunde, "`thema` gehört nicht zu `fach`.".into());
            }
        }
        if let Some(l) = bezug.get("lektion").and_then(|l| l.id()) {
            if zurueck.contains(&l) {
                warnung(
                    &mut befunde,
                    "`lektion` gehört zu einer zurückgehaltenen Prüfung.".into(),
                );
            }
            match lektionen.get(&l.to_string()) {
                Some(erstes) => warnung(
                    &mut befunde,
                    format!(
                        "Die Lektion hat schon ein Brett ({}); das mit der kleinsten ID gilt.",
                        erstes.display()
                    ),
                ),
                None => {
                    lektionen.insert(l.to_string(), datei.clone());
                }
            }
        }
        if !doc.body.trim().is_empty() {
            warnung(
                &mut befunde,
                "Unter dem Frontmatter von `brett.md` steht Text; er gehört nicht dazu.".into(),
            );
        }
        let (z, gemeldet) = puffer::rechnen_ordner(&o)?;
        for g in &gemeldet {
            let id = g.id.as_ref().map(|i| format!(" ({i})")).unwrap_or_default();
            befunde.push((
                o.join(g.datei.as_deref().unwrap_or_default()),
                Befund::warnung(g.zeile, format!("übersprungen{id}: {}", g.grund)),
            ));
        }
        let (kacheln, _) = z.liegend();
        if kacheln > WARN_ELEMENTE {
            warnung(
                &mut befunde,
                format!(
                    "{kacheln} liegende Elemente ohne Striche, ab {WARN_ELEMENTE} wird es eng ({MAX_ELEMENTE} gehen)."
                ),
            );
        }
        if z.ereignisse > WARN_EREIGNISSE {
            warnung(
                &mut befunde,
                format!(
                    "{} Ereignisse im Log, mehr als {WARN_EREIGNISSE}.",
                    z.ereignisse
                ),
            );
        }
        for l in z.elemente.iter().flatten() {
            let id = l
                .element
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !ist_bekannt(&l.element) {
                warnung(
                    &mut befunde,
                    format!("Element {id} hat eine `art`, die diese Version nicht kennt."),
                );
            }
            let ziel = l
                .element
                .get("ziel")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let fehlt = match l.element.get("art").and_then(Value::as_str) {
                Some("tafel") => !tafel_ids.contains(ziel),
                Some("applet") => !applet_da(vault, ziel),
                Some("lektion") => !lektion_da(vault, ziel)?,
                Some("loesungsblatt") => !loesungsblatt_da(vault, ziel)?,
                Some("brett") => finde(vault, ziel).is_err(),
                _ => false,
            };
            if fehlt {
                warnung(
                    &mut befunde,
                    format!("Element {id}: `ziel` {ziel} gibt es im Vault nicht."),
                );
            }
            if l.element.get("art").and_then(Value::as_str) == Some("lektion")
                && ziel.parse::<Id>().is_ok_and(|lid| zurueck.contains(&lid))
            {
                warnung(
                    &mut befunde,
                    format!("Element {id}: Lektion aus einer zurückgehaltenen Prüfung, wird nicht gezeigt."),
                );
            }
            if ziel_da(vault, &l.element)? == Some(false) && l.element["art"] == "ausschnitt" {
                warnung(
                    &mut befunde,
                    format!("Element {id}: Die Quelle gibt es im Vault nicht."),
                );
            }
            if ausschnitt_verdeckt(vault, &verdeckt, &l.element)?
                || kacheln::pdf_verdeckt(vault, &verdeckt, &l.element)?
            {
                warnung(
                    &mut befunde,
                    format!("Element {id}: PDF oder Ausschnitt aus einer zurückgehaltenen Prüfung, wird nicht gezeigt."),
                );
            }
        }
    }
    Ok((dateien, befunde))
}

/// Board strokes as FL10K [`crate::handschrift::Strich`] values.
pub fn striche(stand: &BrettStand) -> Vec<crate::handschrift::Strich> {
    stand
        .elemente
        .iter()
        .filter(|l| l.element.get("art").and_then(Value::as_str) == Some("strich"))
        .filter_map(|l| serde_json::from_value(Value::Object(l.element.clone())).ok())
        .collect()
}

/// FL10K/FL10A: recording place of the nearest time-linked stroke within `radius` board units.
pub fn tonstelle_fuer_punkt(
    vault: &Vault,
    brett: &str,
    x: f64,
    y: f64,
    radius: f64,
) -> Result<Option<crate::handschrift::Tonstelle>> {
    if !(x.is_finite() && y.is_finite() && radius.is_finite() && radius >= 0.0) {
        return Ok(None);
    }
    let stand = lesen(vault, brett)?;
    Ok(crate::handschrift::tonstelle_fuer_punkt(
        &striche(&stand),
        x,
        y,
        radius,
    ))
}

pub mod abschluss;
pub mod arten;
pub mod bau;
pub mod begleit;
pub mod block;
pub mod chat_formel;
pub mod fachgrenze;
pub mod felder;
pub mod formel;
mod fortschreiben;
pub mod kacheln;
pub mod matrix;
pub mod plan;
pub mod platz;
pub mod protokoll;
mod sammeln;
pub use sammeln::formeln_falten;
pub mod schau;
pub mod spalten;
pub mod sprechen;
mod stunde;
pub mod ueberarbeiten;
pub mod uebung;
pub mod vergessen;
pub mod vorab;
pub mod vorbereitung;
pub mod vorlagen;
pub mod vorlesung;
pub mod whiteboards;
pub mod wirkt;
pub mod zettel;
pub mod zuege;
pub use stunde::{der_stunde, fuer_tutor, gezeigt, kurz, neues_freies, neues_zum_thema, Wahl};

/// Bounded in-memory caches for board replay, folder path lookup, and `Wache` self-echo
/// suppression. Derived state is still never persisted to disk (FORMAT.md rule 7); every cache
/// entry is keyed by file stamps and verified by content hash whenever its stamp was or is inside
/// the coarse-clock window.
mod puffer {
    use std::collections::VecDeque;
    use std::path::{Path, PathBuf};
    use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
    use std::time::{Duration, SystemTime};

    use sha2::{Digest, Sha256};

    use super::{eintraege, rechnen, BrettStand, Gemeldet, LogZeile, Zustand};
    use crate::error::{io, Result};
    use crate::{log, Id};

    const MAX_BRETTER: usize = 16;
    const MAX_PFADE: usize = 64;
    const MAX_ECHOS: usize = 16;
    /// Longer than the coarsest filesystem clock in use (FAT 2 s), as in `crate::log::puffer`.
    pub(super) const UNSICHER: Duration = Duration::from_secs(3);

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    struct DateiStempel {
        laenge: u64,
        geaendert: SystemTime,
        zuletzt: SystemTime,
        #[cfg(unix)]
        inode: (u64, u64),
    }

    type LogStempel = Vec<(String, DateiStempel)>;
    type LogDatei = (String, PathBuf);
    type RohLog = ([u8; 32], Vec<(String, Vec<u8>)>);
    type PfadEintrag = ((PathBuf, Id), PathBuf);

    struct BrettEintrag {
        ordner: PathBuf,
        stempel: LogStempel,
        inhalt_hash: [u8; 32],
        /// True while the entry was cached inside the coarse-clock window and has not yet been
        /// hash-verified once the stamp aged past `UNSICHER`.
        jung: bool,
        zustand: Zustand,
        gemeldet: Vec<Gemeldet>,
    }

    #[derive(Default)]
    pub(super) struct BrettPuffer {
        eintraege: VecDeque<BrettEintrag>,
        #[cfg(test)]
        vollparses: std::collections::HashMap<PathBuf, usize>,
    }

    /// The writes of [`EigenesSchreiben`] to one board.
    struct EchoEintrag {
        ordner: PathBuf,
        /// Grows with every write that begins.
        nummer: u64,
        laufend: usize,
        /// What the last writer got back, until `Wache` reports something else.
        stand: Option<BrettStand>,
    }

    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum Echo {
        /// The caller of `anhaengen_und_lesen` already has this state.
        Eigenes,
        Fremd,
        /// An own write runs or began meanwhile: this state may be half of it, or older.
        Ueberholt,
    }

    static BRETTER: OnceLock<Mutex<BrettPuffer>> = OnceLock::new();
    static PFADE: OnceLock<Mutex<VecDeque<PfadEintrag>>> = OnceLock::new();
    static ECHOS: OnceLock<Mutex<VecDeque<EchoEintrag>>> = OnceLock::new();

    fn lock_mutex<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
        m.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn lock<T: Default>(m: &'static OnceLock<Mutex<T>>) -> MutexGuard<'static, T> {
        lock_mutex(m.get_or_init(Mutex::default))
    }

    fn global_bretter() -> &'static Mutex<BrettPuffer> {
        BRETTER.get_or_init(Mutex::default)
    }

    fn stempel_von(m: &std::fs::Metadata) -> Option<DateiStempel> {
        let geaendert = m.modified().ok()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let secs = u64::try_from(m.ctime()).ok()?;
            let ctime =
                SystemTime::UNIX_EPOCH + Duration::new(secs, u32::try_from(m.ctime_nsec()).ok()?);
            Some(DateiStempel {
                laenge: m.len(),
                geaendert,
                zuletzt: geaendert.max(ctime),
                inode: (m.dev(), m.ino()),
            })
        }
        #[cfg(not(unix))]
        Some(DateiStempel {
            laenge: m.len(),
            geaendert,
            zuletzt: geaendert,
        })
    }

    fn ist_jung(stempel: &[(String, DateiStempel)], jetzt: SystemTime) -> bool {
        stempel.iter().any(|(_, s)| {
            jetzt
                .duration_since(s.zuletzt)
                .map_or(true, |d| d < UNSICHER)
        })
    }

    fn log_dateien_und_stempel(ordner: &Path) -> Result<(Vec<LogDatei>, Option<LogStempel>)> {
        let mut dateien = Vec::new();
        let mut stempel = Some(Vec::new());
        for (name, pfad) in eintraege(ordner)? {
            if log::device_from_log_filename(&name).is_none() {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(&pfad) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            if let Some(liste) = stempel.as_mut() {
                match stempel_von(&meta) {
                    Some(s) => liste.push((name.clone(), s)),
                    None => stempel = None,
                }
            }
            dateien.push((name, pfad));
        }
        Ok((dateien, stempel))
    }

    /// Reads and hashes all log files; retains raw bytes in RAM only when `mit_roh` is true.
    fn lies_dateien(dateien: &[LogDatei], mit_roh: bool) -> Result<RohLog> {
        let mut hasher = Sha256::new();
        let mut roh = if mit_roh {
            Vec::with_capacity(dateien.len())
        } else {
            Vec::new()
        };
        for (name, pfad) in dateien {
            let bytes = std::fs::read(pfad).map_err(io(pfad))?;
            hasher.update((name.len() as u64).to_le_bytes());
            hasher.update(name.as_bytes());
            hasher.update((bytes.len() as u64).to_le_bytes());
            hasher.update(&bytes);
            if mit_roh {
                roh.push((name.clone(), bytes));
            }
        }
        Ok((hasher.finalize().into(), roh))
    }

    fn zeilen_aus_roh(roh: &[(String, Vec<u8>)]) -> Vec<LogZeile> {
        let mut aus = Vec::new();
        for (name, bytes) in roh {
            for (i, zeile) in bytes.split(|b| *b == b'\n').enumerate() {
                aus.push(LogZeile {
                    datei: name.clone(),
                    zeile: i + 1,
                    // A line torn inside a character stays a line that is no JSON and is reported.
                    text: String::from_utf8_lossy(zeile).into_owned(),
                });
            }
        }
        aus
    }

    fn brett_eintragen_in(cache: &Mutex<BrettPuffer>, eintrag: BrettEintrag) {
        let mut c = lock_mutex(cache);
        if let Some(pos) = c.eintraege.iter().position(|e| e.ordner == eintrag.ordner) {
            c.eintraege.remove(pos);
        } else if c.eintraege.len() >= MAX_BRETTER {
            c.eintraege.pop_front();
        }
        c.eintraege.push_back(eintrag);
    }

    /// Replays a board folder or returns the cached `(Zustand, Vec<Gemeldet>)` if unchanged.
    pub(super) fn rechnen_ordner(ordner: &Path) -> Result<(Zustand, Vec<Gemeldet>)> {
        rechnen_in(global_bretter(), ordner, SystemTime::now())
    }

    pub(super) fn rechnen_in(
        cache: &Mutex<BrettPuffer>,
        ordner: &Path,
        jetzt: SystemTime,
    ) -> Result<(Zustand, Vec<Gemeldet>)> {
        let (dateien, stempel) = log_dateien_und_stempel(ordner)?;
        let mut bereits_gelesen: Option<RohLog> = None;

        if let Some(ref s) = stempel {
            let stempel_jung = ist_jung(s, jetzt);
            let treffer = {
                let mut c = lock_mutex(cache);
                if let Some(pos) = c
                    .eintraege
                    .iter()
                    .position(|e| e.ordner == ordner && e.stempel == *s)
                {
                    if !c.eintraege[pos].jung && !stempel_jung {
                        let e = c.eintraege.remove(pos).expect("position just found");
                        let res = (e.zustand.clone(), e.gemeldet.clone());
                        c.eintraege.push_back(e);
                        return Ok(res);
                    }
                    Some(c.eintraege[pos].inhalt_hash)
                } else {
                    None
                }
            };
            // While the entry or stamp is inside the coarse-clock window, verify the content hash
            // without holding the cache mutex; on mismatch, reuse the already-read bytes below.
            if let Some(erwarteter_hash) = treffer {
                let (hash, roh) = lies_dateien(&dateien, true)?;
                if hash == erwarteter_hash {
                    let mut c = lock_mutex(cache);
                    if let Some(pos) = c.eintraege.iter().position(|e| {
                        e.ordner == ordner && e.stempel == *s && e.inhalt_hash == hash
                    }) {
                        let mut e = c.eintraege.remove(pos).expect("position just found");
                        if !stempel_jung {
                            e.jung = false;
                        }
                        let res = (e.zustand.clone(), e.gemeldet.clone());
                        c.eintraege.push_back(e);
                        return Ok(res);
                    }
                }
                bereits_gelesen = Some((hash, roh));
            }
        }

        let (inhalt_hash, roh) = match bereits_gelesen {
            Some(g) => g,
            None => lies_dateien(&dateien, true)?,
        };
        let zeilen = zeilen_aus_roh(&roh);
        #[cfg(test)]
        {
            *lock_mutex(cache)
                .vollparses
                .entry(ordner.to_path_buf())
                .or_insert(0) += 1;
        }
        let (zustand, gemeldet) = rechnen(&zeilen);
        if let Some(stempel) = stempel {
            let jung = ist_jung(&stempel, jetzt);
            brett_eintragen_in(
                cache,
                BrettEintrag {
                    ordner: ordner.to_path_buf(),
                    stempel,
                    inhalt_hash,
                    jung,
                    zustand: zustand.clone(),
                    gemeldet: gemeldet.clone(),
                },
            );
        }
        Ok((zustand, gemeldet))
    }

    /// Updates the replay cache right after `log::append_many` (under `_sperre`).
    pub(super) fn speichern_nach_schreiben(
        ordner: &Path,
        zustand: &Zustand,
        gemeldet: &[Gemeldet],
    ) {
        let Ok((dateien, Some(stempel))) = log_dateien_und_stempel(ordner) else {
            entfernen(ordner);
            return;
        };
        let Ok((inhalt_hash, roh)) = lies_dateien(&dateien, true) else {
            entfernen(ordner);
            return;
        };
        // A line that came without the lock (sync, by hand) is not in `zustand`: caching it under
        // this content would hide the line for good. Logs only grow, so counting finds it.
        let zeilen = roh
            .iter()
            .flat_map(|(_, bytes)| bytes.split(|b| *b == b'\n'))
            .filter(|z| !String::from_utf8_lossy(z).trim().is_empty())
            .count();
        if zeilen != zustand.zeilen {
            entfernen(ordner);
            return;
        }
        let jung = ist_jung(&stempel, SystemTime::now());
        brett_eintragen_in(
            global_bretter(),
            BrettEintrag {
                ordner: ordner.to_path_buf(),
                stempel,
                inhalt_hash,
                jung,
                zustand: zustand.clone(),
                gemeldet: gemeldet.to_vec(),
            },
        );
    }

    /// An `anhaengen_und_lesen` from before its line is written until its caller's state is known.
    /// Holds no lock; dropping it (also on an error) ends the write.
    pub(super) struct EigenesSchreiben(PathBuf);

    impl EigenesSchreiben {
        pub(super) fn beginnen(ordner: &Path) -> Self {
            let mut echos = lock(&ECHOS);
            if let Some(e) = echos.iter_mut().find(|e| e.ordner == ordner) {
                e.nummer += 1;
                e.laufend += 1;
            } else {
                if echos.len() >= MAX_ECHOS {
                    if let Some(pos) = echos.iter().position(|e| e.laufend == 0) {
                        echos.remove(pos);
                    }
                }
                echos.push_back(EchoEintrag {
                    ordner: ordner.to_path_buf(),
                    nummer: 1,
                    laufend: 1,
                    stand: None,
                });
            }
            Self(ordner.to_path_buf())
        }

        pub(super) fn merken(self, stand: &BrettStand) {
            if let Some(e) = lock(&ECHOS).iter_mut().find(|e| e.ordner == self.0) {
                e.stand = Some(stand.clone());
            }
        }
    }

    impl Drop for EigenesSchreiben {
        fn drop(&mut self) {
            if let Some(e) = lock(&ECHOS).iter_mut().find(|e| e.ordner == self.0) {
                e.laufend -= 1;
            }
        }
    }

    /// Taken before reading a state that [`echo_pruefen`] shall judge. `u64::MAX`, which no write
    /// gets, while an own write runs: it may end before the check, with this state from before it.
    pub(super) fn echo_nummer(ordner: &Path) -> u64 {
        lock(&ECHOS)
            .iter()
            .find(|e| e.ordner == ordner)
            .map_or(0, |e| if e.laufend > 0 { u64::MAX } else { e.nummer })
    }

    /// Whether `stand` (`None`: unreadable), read after `vorher`, is what the last writer got back.
    /// Compares the state itself, so any foreign change that shows is `Fremd`.
    pub(super) fn echo_pruefen(ordner: &Path, vorher: u64, stand: Option<&BrettStand>) -> Echo {
        let mut echos = lock(&ECHOS);
        let Some(e) = echos.iter_mut().find(|e| e.ordner == ordner) else {
            return Echo::Fremd;
        };
        if e.laufend > 0 || e.nummer != vorher {
            return Echo::Ueberholt;
        }
        if stand.is_some() && e.stand.as_ref() == stand {
            return Echo::Eigenes;
        }
        e.stand = None;
        Echo::Fremd
    }

    pub(super) fn entfernen(ordner: &Path) {
        lock_mutex(global_bretter())
            .eintraege
            .retain(|e| e.ordner != ordner);
    }

    pub(super) fn pfad_holen(vault_root: &Path, id: Id) -> Option<PathBuf> {
        let mut pfade = lock(&PFADE);
        let pos = pfade
            .iter()
            .position(|((root, bid), _)| *bid == id && root == vault_root)?;
        let eintrag = pfade.remove(pos).expect("position just found");
        let ordner = eintrag.1.clone();
        pfade.push_back(eintrag);
        Some(ordner)
    }

    pub(super) fn pfad_merken(vault_root: &Path, id: Id, ordner: PathBuf) {
        let mut pfade = lock(&PFADE);
        if let Some(pos) = pfade
            .iter()
            .position(|((root, bid), _)| *bid == id && root == vault_root)
        {
            pfade.remove(pos);
        } else if pfade.len() >= MAX_PFADE {
            pfade.pop_front();
        }
        pfade.push_back(((vault_root.to_path_buf(), id), ordner));
    }

    pub(super) fn pfad_vergessen(vault_root: &Path, id: Id) {
        lock(&PFADE).retain(|((root, bid), _)| !(*bid == id && root == vault_root));
    }

    #[cfg(test)]
    pub(super) fn vollparses_in(cache: &Mutex<BrettPuffer>, ordner: &Path) -> usize {
        *lock_mutex(cache).vollparses.get(ordner).unwrap_or(&0)
    }

    #[cfg(test)]
    pub(super) fn vollparses_fuer(ordner: &Path) -> usize {
        vollparses_in(global_bretter(), ordner)
    }

    #[cfg(test)]
    pub(super) fn eintrag_ist_jung(cache: &Mutex<BrettPuffer>, ordner: &Path) -> Option<bool> {
        lock_mutex(cache)
            .eintraege
            .iter()
            .find(|e| e.ordner == ordner)
            .map(|e| e.jung)
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod cache_tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;
    use std::time::{Duration, SystemTime};

    fn test_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        (dir, vault)
    }

    fn neues_brett(vault: &Vault, titel: &str) -> (String, PathBuf) {
        let id = Id::new().to_string();
        let ordner = vault.path(ORDNER).join(format!("{id}-{}", slug(titel)));
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(
            ordner.join(DATEI),
            format!("---\nid: {id}\ntyp: brett\nschema: {SCHEMA_VERSION}\ntitel: {titel}\n---\n"),
        )
        .unwrap();
        (id, ordner)
    }

    fn ev(v: Value) -> Event {
        v.as_object().unwrap().clone()
    }

    fn zeit() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-29T10:00:00+01:00").unwrap()
    }

    #[test]
    fn cache_hits_for_large_board_avoid_redundant_full_parses() {
        let (_d, v) = test_vault();
        let (id, ordner) = neues_brett(&v, "Grosses Brett");
        let cache = Mutex::new(puffer::BrettPuffer::default());

        // Write 2,000 strokes + 50 text tiles directly into one monthly log.
        let mut log_text = String::with_capacity(256 * 1024);
        let base = zeit();
        for i in 0..2_000usize {
            let t = (base + chrono::Duration::seconds(i as i64))
                .to_rfc3339_opts(SecondsFormat::Secs, false);
            let eid = Id::new().to_string();
            let x = (i % 100) * 10;
            let y = (i / 100) * 10;
            log_text.push_str(&format!(
                "{{\"art\":\"brett_lege\",\"element\":{{\"art\":\"strich\",\"id\":\"{eid}\",\"punkte\":[[{x},{y}],[{},{}]]}},\"geraet\":\"pc\",\"t\":\"{t}\",\"wer\":\"ich\"}}\n",
                x + 5,
                y + 5
            ));
        }
        for i in 0..50usize {
            let t = (base + chrono::Duration::seconds(2_000 + i as i64))
                .to_rfc3339_opts(SecondsFormat::Secs, false);
            let eid = Id::new().to_string();
            log_text.push_str(&format!(
                "{{\"art\":\"brett_lege\",\"element\":{{\"art\":\"text\",\"id\":\"{eid}\",\"text\":\"Kachel {i}\",\"x\":{i},\"y\":0}},\"geraet\":\"pc\",\"t\":\"{t}\",\"wer\":\"tutor\"}}\n"
            ));
        }
        std::fs::write(ordner.join("pc-2026-12.jsonl"), log_text).unwrap();

        // Isolated local cache guarantees zero interference from parallel `bretter` tests.
        let now = SystemTime::now();
        let (z1, _) = puffer::rechnen_in(&cache, &ordner, now).unwrap();
        assert_eq!(z1.ereignisse, 2_050);
        assert_eq!(puffer::vollparses_in(&cache, &ordner), 1);

        for _ in 0..10 {
            let (z2, _) = puffer::rechnen_in(&cache, &ordner, now).unwrap();
            assert_eq!(z2.ereignisse, 2_050);
        }
        assert_eq!(
            puffer::vollparses_in(&cache, &ordner),
            1,
            "repeated reads of unchanged 2050-element board must hit the replay cache"
        );

        // Smoke-check public `lesen` + `tonstelle_fuer_punkt` on the same board.
        let st = lesen(&v, &id).unwrap();
        assert_eq!(st.elemente.len(), 2_050);
        assert!(tonstelle_fuer_punkt(&v, &id, 10.0, 10.0, 20.0)
            .unwrap()
            .is_none());
    }

    #[test]
    fn racy_mtime_entry_stays_guarded_past_window_until_hash_verified() {
        let (_d, v) = test_vault();
        let (_id, ordner) = neues_brett(&v, "Racy Test");
        let cache = Mutex::new(puffer::BrettPuffer::default());
        let log_pfad = ordner.join("pc-2026-12.jsonl");
        let eid = Id::new().to_string();
        let zeile_10 = format!(
            "{{\"art\":\"brett_lege\",\"element\":{{\"art\":\"text\",\"id\":\"{eid}\",\"text\":\"Hallo\",\"x\":10,\"y\":0}},\"geraet\":\"pc\",\"t\":\"2026-12-29T10:00:00+01:00\",\"wer\":\"tutor\"}}\n"
        );
        std::fs::write(&log_pfad, &zeile_10).unwrap();

        let t0 = SystemTime::now();
        let (z1, _) = puffer::rechnen_in(&cache, &ordner, t0).unwrap();
        assert_eq!(z1.element(&eid).unwrap().element["x"], 10);
        assert_eq!(puffer::eintrag_ist_jung(&cache, &ordner), Some(true));
        assert_eq!(puffer::vollparses_in(&cache, &ordner), 1);

        // Overwrite with identical byte length right after caching (same clock tick on coarse FS).
        let zeile_20 = zeile_10.replace("\"x\":10", "\"x\":20");
        assert_eq!(zeile_10.len(), zeile_20.len());
        std::fs::write(&log_pfad, &zeile_20).unwrap();

        // Reading well past `UNSICHER` must still verify the hash because `jung` was true.
        let t_spaeter = t0 + puffer::UNSICHER + Duration::from_secs(10);
        let (z2, _) = puffer::rechnen_in(&cache, &ordner, t_spaeter).unwrap();
        assert_eq!(
            z2.element(&eid).unwrap().element["x"],
            20,
            "racy same-length overwrite must be detected even when next read occurs past UNSICHER"
        );
        assert_eq!(puffer::vollparses_in(&cache, &ordner), 2);
        // The freshly replayed entry was cached at `t_spaeter` (stamp already old), so `jung` is false.
        assert_eq!(puffer::eintrag_ist_jung(&cache, &ordner), Some(false));

        // Transition from `jung = true` -> `jung = false` on an unchanged file once aged past UNSICHER.
        let cache2 = Mutex::new(puffer::BrettPuffer::default());
        let _ = puffer::rechnen_in(&cache2, &ordner, t0).unwrap();
        assert_eq!(puffer::eintrag_ist_jung(&cache2, &ordner), Some(true));
        let (z3, _) = puffer::rechnen_in(&cache2, &ordner, t_spaeter).unwrap();
        assert_eq!(z3.element(&eid).unwrap().element["x"], 20);
        assert_eq!(puffer::vollparses_in(&cache2, &ordner), 1);
        assert_eq!(
            puffer::eintrag_ist_jung(&cache2, &ordner),
            Some(false),
            "hash-verified aged entry must clear `jung` so subsequent reads skip hashing"
        );
    }

    #[test]
    fn anhaengen_keeps_ereignisse_count_in_sync_with_full_replay() {
        let (_d, v) = test_vault();
        let (id, ordner) = neues_brett(&v, "Ereignisse Test");

        let e1 = Id::new().to_string();
        anhaengen(
            &v,
            &id,
            ev(json!({
                "art": "brett_lege",
                "wer": "tutor",
                "element": {"id": e1, "art": "text", "x": 0, "y": 0, "text": "A"}
            })),
            zeit(),
        )
        .unwrap();
        let e2 = Id::new().to_string();
        let e3 = Id::new().to_string();
        anhaengen_alle(
            &v,
            &id,
            vec![
                ev(json!({
                    "art": "brett_lege",
                    "wer": "ich",
                    "element": {"id": e2, "art": "strich", "punkte": [[0, 0], [5, 5]]}
                })),
                ev(json!({
                    "art": "brett_lege",
                    "wer": "ich",
                    "element": {"id": e3, "art": "strich", "punkte": [[5, 5], [10, 10]]}
                })),
            ],
            zeit(),
        )
        .unwrap();

        let (cached, _) = puffer::rechnen_ordner(&ordner).unwrap();
        let (frisch, _) = rechnen(&log_zeilen(&ordner).unwrap());
        assert_eq!(cached.ereignisse, 3);
        assert_eq!(cached.ereignisse, frisch.ereignisse);
    }

    #[test]
    fn anhaengen_und_lesen_suppresses_only_self_echo_while_anhaengen_still_notifies_wache() {
        let (_d, v) = test_vault();
        let (id, ordner) = neues_brett(&v, "Echo Test");
        let (tx, rx) = std::sync::mpsc::channel();
        let _w = Wache::start(&v, &id, move |res| {
            let _ = tx.send(res.unwrap());
        })
        .unwrap();

        let s1_id = Id::new().to_string();
        let st1 = anhaengen_und_lesen(
            &v,
            &id,
            ev(json!({
                "art": "brett_lege",
                "wer": "ich",
                "element": {"id": s1_id, "art": "strich", "punkte": [[0, 0], [10, 10]]}
            })),
            zeit(),
        )
        .unwrap();
        assert_eq!(st1.elemente.len(), 1);

        // `Wache` must suppress the self-echo of `anhaengen_und_lesen`.
        assert!(
            rx.recv_timeout(Duration::from_millis(300)).is_err(),
            "Wache must suppress self-echo after anhaengen_und_lesen"
        );

        // A tutor/MCP `anhaengen` call must NOT be suppressed by `Wache`.
        let t_id = Id::new().to_string();
        anhaengen(
            &v,
            &id,
            ev(json!({
                "art": "brett_lege",
                "wer": "tutor",
                "element": {"id": t_id, "art": "text", "x": 5, "y": 5, "text": "Vom Tutor"}
            })),
            zeit(),
        )
        .unwrap();
        let from_wache = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let from_wache = std::iter::once(from_wache)
            .chain(rx.try_iter())
            .last()
            .unwrap();
        assert_eq!(from_wache.elemente.len(), 2);

        // Another `anhaengen_und_lesen` followed by a `brett.md` change must still wake `Wache`.
        let s2_id = Id::new().to_string();
        anhaengen_und_lesen(
            &v,
            &id,
            ev(json!({
                "art": "brett_lege",
                "wer": "ich",
                "element": {"id": s2_id, "art": "strich", "punkte": [[1, 1], [2, 2]]}
            })),
            zeit(),
        )
        .unwrap();
        while let Ok(ev_st) = rx.recv_timeout(Duration::from_millis(250)) {
            assert_ne!(
                ev_st.elemente.len(),
                3,
                "Wache must suppress self-echo after second anhaengen_und_lesen"
            );
        }

        // Same-length title edit in `brett.md` must still notify `Wache`.
        std::fs::write(
            ordner.join(DATEI),
            format!("---\nid: {id}\ntyp: brett\nschema: {SCHEMA_VERSION}\ntitel: Neu0 Test\n---\n"),
        )
        .unwrap();
        let md_event = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let md_event = std::iter::once(md_event)
            .chain(rx.try_iter())
            .last()
            .unwrap();
        assert_eq!(md_event.titel, "Neu0 Test");
    }

    /// Longer than `Wache` can postpone a state: what lies by then was looked at.
    const WACHE_SCHAUT: Duration = Duration::from_millis(600);

    fn text_von(wer: &str, text: &str) -> Event {
        ev(json!({
            "art": "brett_lege",
            "wer": wer,
            "element": {"id": Id::new().to_string(), "art": "text", "x": 0, "y": 0, "text": text}
        }))
    }

    #[test]
    fn wache_waking_before_the_own_write_is_remembered_stays_silent() {
        let (_d, v) = test_vault();
        let (id, _) = neues_brett(&v, "Fenster");
        let (tx, rx) = std::sync::mpsc::channel();
        let _w = Wache::start(&v, &id, move |res| {
            let _ = tx.send(res.unwrap());
        })
        .unwrap();
        NACH_SCHREIBEN.set(Some(Box::new(|| std::thread::sleep(WACHE_SCHAUT))));
        anhaengen_und_lesen(&v, &id, text_von("ich", "A"), zeit()).unwrap();
        assert!(NACH_SCHREIBEN.take().is_none(), "the window was entered");
        assert!(rx.recv_timeout(WACHE_SCHAUT).is_err());
    }

    #[test]
    fn a_state_read_while_an_own_write_runs_is_never_judged_foreign() {
        let (_d, v) = test_vault();
        let (id, ordner) = neues_brett(&v, "Nummer");
        for ueberlappend in [false, true] {
            // Overlapping: the first write ends, the second still runs when `Wache` looks.
            let erster = ueberlappend.then(|| puffer::EigenesSchreiben::beginnen(&ordner));
            let schreibt = puffer::EigenesSchreiben::beginnen(&ordner);
            if let Some(e) = erster {
                e.merken(&lesen(&v, &id).unwrap());
            }
            let vorher = puffer::echo_nummer(&ordner);
            let alt = lesen(&v, &id).unwrap();
            anhaengen(&v, &id, text_von("ich", "A"), zeit()).unwrap();
            let neu = lesen(&v, &id).unwrap();
            schreibt.merken(&neu);
            assert_eq!(
                puffer::echo_pruefen(&ordner, vorher, Some(&alt)),
                puffer::Echo::Ueberholt
            );
            let vorher = puffer::echo_nummer(&ordner);
            assert_eq!(
                puffer::echo_pruefen(&ordner, vorher, Some(&neu)),
                puffer::Echo::Eigenes
            );
        }
    }

    #[test]
    fn foreign_changes_inside_the_own_write_still_reach_wache() {
        for titel_statt_zeile in [false, true] {
            let (_d, v) = test_vault();
            let (id, ordner) = neues_brett(&v, "Alt");
            let (tx, rx) = std::sync::mpsc::channel();
            let _w = Wache::start(&v, &id, move |res| {
                let _ = tx.send(res.unwrap());
            })
            .unwrap();
            let (o, i) = (ordner.clone(), id.clone());
            NACH_SCHREIBEN.set(Some(Box::new(move || {
                if titel_statt_zeile {
                    let md = format!(
                        "---\nid: {i}\ntyp: brett\nschema: {SCHEMA_VERSION}\ntitel: Neu\n---\n"
                    );
                    std::fs::write(o.join(DATEI), md).unwrap();
                } else {
                    // Like a sync: another device's log, written without the board's lock.
                    let mut e = text_von("tutor", "B");
                    e.insert("t".into(), "2026-12-29T10:00:05+01:00".into());
                    log::append_many(&o, "laptop", vec![e]).unwrap();
                }
            })));
            let eigen = anhaengen_und_lesen(&v, &id, text_von("ich", "A"), zeit()).unwrap();
            assert_eq!((eigen.elemente.len(), eigen.titel.as_str()), (1, "Alt"));
            let gemeldet = rx
                .recv_timeout(Duration::from_secs(10))
                .expect("the foreign change is reported");
            let erwartet = if titel_statt_zeile {
                (1, "Neu")
            } else {
                (2, "Alt")
            };
            assert_eq!((gemeldet.elemente.len(), gemeldet.titel.as_str()), erwartet);
            assert_eq!(lesen(&v, &id).unwrap(), gemeldet);
        }
    }

    #[test]
    fn fortschreiben_does_not_reparse_log_twice() {
        let (_d, v) = test_vault();
        let (id, ordner) = neues_brett(&v, "Freies Brett");

        // Two formulas in one call on a cold cache trigger `fortschreiben::zusammenfassen` into a
        // `rechnung`; must perform exactly 1 full parse (never 2).
        let f1 = Id::new().to_string();
        let f2 = Id::new().to_string();
        anhaengen_alle(
            &v,
            &id,
            vec![
                ev(json!({
                    "art": "brett_lege",
                    "wer": "tutor",
                    "element": {"id": f1, "art": "formel", "x": 0, "y": 0, "formel": "$a = b$"}
                })),
                ev(json!({
                    "art": "brett_lege",
                    "wer": "tutor",
                    "element": {"id": f2, "art": "formel", "x": 0, "y": 80, "formel": "$b = c$"}
                })),
            ],
            zeit(),
        )
        .unwrap();
        assert_eq!(
            puffer::vollparses_fuer(&ordner),
            1,
            "cold-cache fortschreiben must perform exactly 1 full parse, not 2"
        );

        let st = lesen(&v, &id).unwrap();
        assert!(
            st.elemente
                .iter()
                .any(|l| l.element.get("art").and_then(Value::as_str) == Some("rechnung")),
            "expected fortschreiben to fold the two formulas into a rechnung"
        );

        // Cold-cache `fortschreiben` appending a third row must also parse exactly once (not twice).
        puffer::entfernen(&ordner);
        let f3 = Id::new().to_string();
        let davor = puffer::vollparses_fuer(&ordner);
        anhaengen(
            &v,
            &id,
            ev(json!({
                "art": "brett_lege",
                "wer": "tutor",
                "element": {"id": f3, "art": "formel", "x": 0, "y": 160, "formel": "$c = d$"}
            })),
            zeit(),
        )
        .unwrap();
        assert_eq!(
            puffer::vollparses_fuer(&ordner),
            davor + 1,
            "cold-cache fortschreiben append must perform exactly 1 full parse, not 2"
        );
        let st2 = lesen(&v, &id).unwrap();
        let zeilen_len = st2
            .elemente
            .iter()
            .find(|l| l.element.get("art").and_then(Value::as_str) == Some("rechnung"))
            .and_then(|l| l.element.get("zeilen"))
            .and_then(Value::as_array)
            .map(Vec::len);
        assert_eq!(zeilen_len, Some(3));
    }

    #[test]
    fn cache_invalidates_on_external_log_edit_brett_md_rename_and_delete() {
        let (_d, v) = test_vault();
        let (id, ordner) = neues_brett(&v, "Alt Titel");
        let cache = Mutex::new(puffer::BrettPuffer::default());
        let log_pfad = ordner.join("pc-2026-12.jsonl");
        let eid = Id::new().to_string();
        let zeile_10 = format!(
            "{{\"art\":\"brett_lege\",\"element\":{{\"art\":\"text\",\"id\":\"{eid}\",\"text\":\"Hallo\",\"x\":10,\"y\":0}},\"geraet\":\"pc\",\"t\":\"2026-12-29T10:00:00+01:00\",\"wer\":\"tutor\"}}\n"
        );
        std::fs::write(&log_pfad, &zeile_10).unwrap();

        let now = SystemTime::now();
        let (z1, _) = puffer::rechnen_in(&cache, &ordner, now).unwrap();
        assert_eq!(z1.element(&eid).unwrap().element["x"], 10);
        assert_eq!(puffer::vollparses_in(&cache, &ordner), 1);

        // Same-length in-place overwrite inside the racy mtime window (`x: 10` -> `x: 20`).
        let zeile_20 = zeile_10.replace("\"x\":10", "\"x\":20");
        assert_eq!(zeile_10.len(), zeile_20.len());
        std::fs::write(&log_pfad, &zeile_20).unwrap();

        let (z2, _) = puffer::rechnen_in(&cache, &ordner, now).unwrap();
        assert_eq!(z2.element(&eid).unwrap().element["x"], 20);
        assert_eq!(puffer::vollparses_in(&cache, &ordner), 2);

        // Editing `brett.md` is immediately reflected in `lesen`.
        std::fs::write(
            ordner.join(DATEI),
            format!("---\nid: {id}\ntyp: brett\nschema: {SCHEMA_VERSION}\ntitel: Neu Titel\n---\n"),
        )
        .unwrap();
        let st3 = lesen(&v, &id).unwrap();
        assert_eq!(st3.titel, "Neu Titel");
        assert_eq!(st3.elemente[0].element["x"], 20);

        // Renaming the board folder invalidates the path cache and finds the new path.
        let neuer_ordner = v.path(ORDNER).join(format!("{id}-umbenannt"));
        std::fs::rename(&ordner, &neuer_ordner).unwrap();
        let st4 = lesen(&v, &id).unwrap();
        assert_eq!(st4.titel, "Neu Titel");
        assert_eq!(st4.elemente[0].element["x"], 20);

        // Deleting the board folder invalidates the path cache and returns an error.
        std::fs::remove_dir_all(&neuer_ordner).unwrap();
        assert!(lesen(&v, &id).is_err());
    }

    #[test]
    fn lru_evicts_oldest_board_beyond_capacity() {
        let (_d, v) = test_vault();
        let cache = Mutex::new(puffer::BrettPuffer::default());
        let mut bretter = Vec::new();
        for i in 0..17usize {
            let (_id, ordner) = neues_brett(&v, &format!("Brett {i}"));
            let eid = Id::new().to_string();
            std::fs::write(
                ordner.join("pc-2026-12.jsonl"),
                format!(
                    "{{\"art\":\"brett_lege\",\"element\":{{\"art\":\"text\",\"id\":\"{eid}\",\"text\":\"T{i}\",\"x\":0,\"y\":0}},\"geraet\":\"pc\",\"t\":\"2026-12-29T10:00:00+01:00\",\"wer\":\"tutor\"}}\n"
                ),
            )
            .unwrap();
            bretter.push(ordner);
        }

        let now = SystemTime::now();
        let ordner0 = &bretter[0];
        let _ = puffer::rechnen_in(&cache, ordner0, now).unwrap();
        assert_eq!(puffer::vollparses_in(&cache, ordner0), 1);

        // Reading 16 other boards fills the 16-entry LRU and evicts board 0.
        for ordner in &bretter[1..] {
            let _ = puffer::rechnen_in(&cache, ordner, now).unwrap();
        }
        let _ = puffer::rechnen_in(&cache, ordner0, now).unwrap();
        assert_eq!(
            puffer::vollparses_in(&cache, ordner0),
            2,
            "board 0 must have been evicted after 16 newer boards were cached"
        );
    }
}
