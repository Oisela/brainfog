//! Lessons (`typ: lektion`, see "Lektionen" in `docs/FORMAT.md`): parsing the
//! step structure into typed blocks and checking every rule of the spec.
//!
//! The parser is tolerant on purpose: it always returns a lesson and collects
//! findings instead of stopping at the first problem, so an author sees every
//! mistake in one run of `lern pruefe`. Units, tolerances and expressions stay
//! strings here; evaluating them is the job of the answer checker
//! ([`crate::pruefen`]), which also validates them during parsing.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::path::Path;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};

use crate::error::{Error, Result};
use crate::frontmatter::{self, Document};
use crate::objekte::{self, Typ};
use crate::pruefen::{self, Bewertung, Erwartet};
use crate::{Id, Vault, SCHEMA_VERSION};

pub mod anhang;
mod begriffe;
mod notation;

/// Learning level. The derived order C < H < A is what the step masks rely on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "LektionStufe.ts", rename = "LektionStufe")
)]
pub enum Stufe {
    C,
    H,
    A,
}

impl Stufe {
    pub const ALL: [Stufe; 3] = [Stufe::C, Stufe::H, Stufe::A];

    pub fn as_str(self) -> &'static str {
        match self {
            Stufe::C => "C",
            Stufe::H => "H",
            Stufe::A => "A",
        }
    }
}

impl fmt::Display for Stufe {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Stufe {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self> {
        Stufe::ALL
            .into_iter()
            .find(|x| x.as_str() == s)
            .ok_or_else(|| Error::InvalidObject(format!("unknown level {s:?}, expected C, H or A")))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Schwere {
    Fehler,
    Warnung,
}

impl fmt::Display for Schwere {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Schwere::Fehler => "Fehler",
            Schwere::Warnung => "Warnung",
        })
    }
}

/// One finding of the lesson check. `zeile` is 1-based and counts the
/// frontmatter, so editors can jump straight to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Befund {
    pub zeile: Option<usize>,
    pub schwere: Schwere,
    pub text: String,
}

impl Befund {
    pub fn fehler(zeile: impl Into<Option<usize>>, text: impl Into<String>) -> Self {
        Befund {
            zeile: zeile.into(),
            schwere: Schwere::Fehler,
            text: text.into(),
        }
    }

    pub fn warnung(zeile: impl Into<Option<usize>>, text: impl Into<String>) -> Self {
        Befund {
            zeile: zeile.into(),
            schwere: Schwere::Warnung,
            text: text.into(),
        }
    }
}

impl fmt::Display for Befund {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.zeile {
            Some(z) => write!(f, "{z}: {}: {}", self.schwere, self.text),
            None => write!(f, "{}: {}", self.schwere, self.text),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Lektion {
    pub frontmatter: Document,
    /// Markdown before the first step; visible at every level.
    pub einleitung: String,
    /// `:::bild` blocks of the introduction, shown below its text at every level.
    pub einleitung_bilder: Vec<Bild>,
    pub schritte: Vec<Schritt>,
}

impl Lektion {
    pub fn id(&self) -> Option<Id> {
        self.frontmatter.id()
    }

    /// Step by its log ID (`s-<id>`).
    pub fn schritt(&self, id: &str) -> Option<&Schritt> {
        self.schritte.iter().find(|s| s.id == id)
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Schritt {
    /// Including the `s-` prefix, exactly as the logs refer to it. Empty if the
    /// heading has no valid ID (that is reported as an error).
    pub id: String,
    pub titel: String,
    pub verdeckt_ab: Option<Stufe>,
    pub lehrt: Vec<Id>,
    /// Unknown attributes as written, kept so that nothing gets lost.
    pub attribute: Vec<String>,
    /// Markdown of the step outside its blocks, in file order.
    pub erklaerung: String,
    /// Line of the heading.
    pub zeile: usize,
    pub szene: Option<Szene>,
    pub wette: Option<Wette>,
    pub frage: Option<Frage>,
    /// One Markdown text per hint level.
    pub hinweise: Option<Vec<String>>,
    pub loesung: Option<String>,
    pub kontrolle: Option<Vec<Check>>,
    pub kernaussage: Option<String>,
    /// `:::bild` blocks in file order; they are shown below the explanation.
    pub bilder: Vec<Bild>,
}

/// A `:::bild <pfad>` block: an image under `anhang/` with a caption.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bild {
    /// Vault-relative path, e.g. `anhang/gitter.svg`.
    pub pfad: String,
    /// Caption, Markdown; may be empty.
    pub text: String,
    /// From this level on the image waits for an attempt in the step
    /// ("sketch it from memory first").
    pub verdeckt_ab: Option<Stufe>,
    pub zeile: usize,
}

impl Bild {
    pub fn ist_verdeckt(&self, stufe: Stufe) -> bool {
        self.verdeckt_ab.is_some_and(|ab| stufe >= ab)
    }
}

impl Schritt {
    /// Whether the explanation is hidden at this level (see "Stufen-Masken").
    pub fn ist_verdeckt(&self, stufe: Stufe) -> bool {
        self.verdeckt_ab.is_some_and(|ab| stufe >= ab)
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Szene {
    pub zeile: usize,
    pub preset: Option<String>,
    pub parameter: BTreeMap<String, f64>,
    pub fest: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Wette {
    pub zeile: usize,
    pub frage: String,
    pub messgroesse: String,
    pub preset: String,
    pub regel: WettRegel,
}

#[derive(Debug, Clone, PartialEq)]
pub enum WettRegel {
    Bereich(Vec<WettOption>),
    /// `toleranz` as written (`"2%"` or an absolute number); `None` means the default.
    Zahl {
        toleranz: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct WettOption {
    pub text: String,
    /// `None` means unbounded.
    pub von: Option<f64>,
    pub bis: Option<f64>,
}

impl WettOption {
    /// Half-open: `von <= x < bis`, so adjacent ranges never both match.
    pub fn enthaelt(&self, x: f64) -> bool {
        self.von.is_none_or(|v| x >= v) && self.bis.is_none_or(|b| x < b)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Frage {
    pub zeile: usize,
    /// The question as Markdown, without the answer block and the options.
    pub text: String,
    pub antwort: Antwort,
    /// From the step's `:::fehlbilder`; the logs refer to them by index from 0.
    pub fehlbilder: Vec<Fehlbild>,
}

impl Frage {
    /// Checks an input against the answer and the Fehlbilder. `None` for a
    /// Selbstvergleich, which the learner judges himself.
    pub fn pruefe(&self, eingabe: &str) -> Option<Bewertung> {
        let erwartet = self.antwort.erwartet()?;
        let fehlbilder: Vec<&str> = self.fehlbilder.iter().map(|f| f.antwort.as_str()).collect();
        Some(pruefen::pruefe_mit_fehlbildern(
            &erwartet,
            eingabe,
            &fehlbilder,
        ))
    }
}

/// A typical wrong answer with a prepared question back (`:::fehlbilder`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fehlbild {
    /// Written like the learner's input: expression, number with unit or option numbers.
    pub antwort: String,
    pub typ: Fehlertyp,
    /// Markdown, may contain LaTeX.
    pub rueckfrage: String,
    pub zeile: usize,
}

/// Error types of `docs/PLAN.md` §4 (Faktor/Vorzeichen is `faktor`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Fehlertyp {
    Modell,
    Gueltigkeit,
    Konzept,
    Faktor,
    Einheit,
    Mathe,
    Lesen,
    Zeit,
}

impl Fehlertyp {
    pub const ALL: [Fehlertyp; 8] = [
        Fehlertyp::Modell,
        Fehlertyp::Gueltigkeit,
        Fehlertyp::Konzept,
        Fehlertyp::Faktor,
        Fehlertyp::Einheit,
        Fehlertyp::Mathe,
        Fehlertyp::Lesen,
        Fehlertyp::Zeit,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Fehlertyp::Modell => "modell",
            Fehlertyp::Gueltigkeit => "gueltigkeit",
            Fehlertyp::Konzept => "konzept",
            Fehlertyp::Faktor => "faktor",
            Fehlertyp::Einheit => "einheit",
            Fehlertyp::Mathe => "mathe",
            Fehlertyp::Lesen => "lesen",
            Fehlertyp::Zeit => "zeit",
        }
    }
}

impl fmt::Display for Fehlertyp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Fehlertyp {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self> {
        Fehlertyp::ALL
            .into_iter()
            .find(|x| x.as_str() == s)
            .ok_or_else(|| Error::InvalidObject(format!("unknown error type {s:?}")))
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Antwort {
    Zahl {
        wert: f64,
        einheit: String,
        toleranz: Option<String>,
    },
    Ausdruck {
        ausdruck: String,
        symbole: BTreeMap<String, String>,
        einheit: String,
    },
    /// Options in file order; the logs refer to them by index from 0.
    Auswahl(Vec<AuswahlOption>),
    Selbstvergleich,
}

impl Antwort {
    /// The expectation for the answer checker; `None` for a Selbstvergleich.
    pub fn erwartet(&self) -> Option<Erwartet> {
        Some(match self {
            Antwort::Zahl {
                wert,
                einheit,
                toleranz,
            } => Erwartet::Zahl {
                wert: *wert,
                einheit: einheit.clone(),
                toleranz: toleranz.clone(),
            },
            Antwort::Ausdruck {
                ausdruck,
                symbole,
                einheit,
            } => Erwartet::Ausdruck {
                ausdruck: ausdruck.clone(),
                symbole: symbole.clone(),
                einheit: einheit.clone(),
            },
            Antwort::Auswahl(optionen) => Erwartet::Auswahl {
                richtig: (0..optionen.len())
                    .filter(|&i| optionen[i].richtig)
                    .collect(),
            },
            Antwort::Selbstvergleich => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuswahlOption {
    pub text: String,
    pub richtig: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum CheckArt {
    Einheit,
    Grenzfall,
    Vorzeichen,
    Groessenordnung,
}

impl CheckArt {
    pub fn buchstabe(self) -> char {
        match self {
            CheckArt::Einheit => 'E',
            CheckArt::Grenzfall => 'G',
            CheckArt::Vorzeichen => 'V',
            CheckArt::Groessenordnung => 'O',
        }
    }

    fn aus_buchstabe(s: &str) -> Option<Self> {
        match s {
            "E" => Some(CheckArt::Einheit),
            "G" => Some(CheckArt::Grenzfall),
            "V" => Some(CheckArt::Vorzeichen),
            "O" => Some(CheckArt::Groessenordnung),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Check {
    pub art: CheckArt,
    pub text: String,
}

/// Valid step ID including the `s-` prefix: `a-z`, `0-9` and single `-`, at most
/// 40 characters after the prefix.
pub fn ist_schritt_id(id: &str) -> bool {
    id.strip_prefix("s-").is_some_and(|rest| {
        !rest.is_empty()
            && rest.len() <= 40
            && rest
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !rest.starts_with('-')
            && !rest.ends_with('-')
            && !rest.contains("--")
    })
}

const CONTAINER: &[&str] = &[
    "frage",
    "fehlbilder",
    "hinweise",
    "loesung",
    "kontrolle",
    "kernaussage",
];
const KI: &[&str] = &["geprueft", "ungeprueft"];

/// Parses a lesson and returns every finding that does not need the vault.
pub fn parse(text: &str) -> (Lektion, Vec<Befund>) {
    let zeilen = zeilen(text);
    let mut leser = Leser::default();

    let (frontmatter, start) = leser.kopf(text, &zeilen);
    leser.hat_applet = frontmatter.meta.contains_key("applet");
    leser.aufgabe = frontmatter
        .get_str("rolle")
        .is_some_and(|r| !r.trim().is_empty());
    leser.knoten = frontmatter
        .meta
        .get("knoten")
        .and_then(Value::as_sequence)
        .map(|l| l.iter().filter_map(id_wert).collect())
        .unwrap_or_default();

    let stuecke = leser.fences(&zeilen[start..]);
    for s in &stuecke {
        if let Stueck::Zeile(z) = s {
            leser.bilder_im_text(*z);
        }
    }
    let mut abschnitte: Vec<Abschnitt> = vec![(None, Vec::new())];
    for s in stuecke {
        if let Stueck::Zeile(z) = &s {
            if let Some(rest) = h2(z.text) {
                abschnitte.push((Some((*z, rest)), Vec::new()));
                continue;
            }
        }
        if let Some((_, teil)) = abschnitte.last_mut() {
            teil.push(s);
        }
    }

    let mut lektion = Lektion {
        frontmatter,
        ..Lektion::default()
    };
    let mut ids: BTreeMap<String, usize> = BTreeMap::new();
    for (kopf, stuecke) in abschnitte {
        let teile = leser.container(stuecke);
        match kopf {
            None => (lektion.einleitung, lektion.einleitung_bilder) = leser.einleitung(teile),
            Some((zeile, rest)) => {
                let schritt = leser.schritt(zeile, rest, teile);
                if !schritt.id.is_empty() {
                    if let Some(vorher) = ids.get(&schritt.id) {
                        leser.fehler(
                            zeile.nr,
                            format!(
                                "Schritt-ID `{}` gibt es schon in Zeile {vorher}",
                                schritt.id
                            ),
                        );
                    } else {
                        ids.insert(schritt.id.clone(), zeile.nr);
                    }
                }
                lektion.schritte.push(schritt);
            }
        }
    }

    let mut befunde = leser.befunde;
    sortiere(&mut befunde);
    (lektion, befunde)
}

/// Parses a lesson for playing. A lesson with any error is rejected, so the
/// player never has to guess what a broken block was meant to be.
pub fn lade(text: &str) -> std::result::Result<Lektion, Vec<Befund>> {
    let (lektion, befunde) = parse(text);
    if befunde.iter().any(|b| b.schwere == Schwere::Fehler) {
        Err(befunde)
    } else {
        Ok(lektion)
    }
}

/// Checks a lesson file. With a vault, references to objects and to the
/// applet's `meta.json` are checked too, and whether the file lies in the
/// folder of its fach.
pub fn pruefe_lektion(vault: Option<&Vault>, pfad: &Path) -> Vec<Befund> {
    let text = match std::fs::read_to_string(pfad) {
        Ok(text) => text,
        Err(e) => return vec![Befund::fehler(None, format!("Datei nicht lesbar: {e}"))],
    };
    let (lektion, mut befunde) = parse(&text);
    let zeilen = zeilen(&text);
    let kopf = kopf_bereich(&zeilen);
    if let Some(id) = lektion.id() {
        // Programs find objects by the ID prefix of the file name (objekte::find).
        let name = pfad.file_name().map(|n| n.to_string_lossy().into_owned());
        if !name.is_some_and(|n| n.starts_with(&format!("{id}-"))) {
            befunde.push(Befund::fehler(
                kopf_zeile(kopf, "id"),
                format!(
                    "Dateiname muss mit `{id}-` beginnen, sonst findet die App die Lektion nicht"
                ),
            ));
        }
    }
    if let Some(v) = vault {
        verweise(v, &lektion, kopf, &mut befunde);
        ort(v, &lektion, pfad, kopf, &mut befunde);
        anhaenge(v, &text, &lektion, &mut befunde);
        begriffe::begriffe(v, &text, &lektion, &mut befunde);
        notation::notation(v, &text, &lektion, &mut befunde);
    }
    sortiere(&mut befunde);
    befunde
}

/// Like [`pruefe_lektion`], for text that is already in memory (e.g. an editor).
/// Checks that need the file name are left out.
pub fn pruefe_text(vault: Option<&Vault>, text: &str) -> Vec<Befund> {
    let (lektion, mut befunde) = parse(text);
    if let Some(v) = vault {
        let zeilen = zeilen(text);
        verweise(v, &lektion, kopf_bereich(&zeilen), &mut befunde);
        anhaenge(v, text, &lektion, &mut befunde);
        begriffe::begriffe(v, text, &lektion, &mut befunde);
        notation::notation(v, text, &lektion, &mut befunde);
    }
    sortiere(&mut befunde);
    befunde
}

/// Checks `applets/<key>/meta.json` in this folder against "Applets" in the spec.
pub fn pruefe_applet(ordner: &Path) -> Vec<Befund> {
    lies_meta(ordner).1
}

/// Loads `meta.json` from an applet folder; `Err` if it has any error.
pub fn lade_applet(ordner: &Path) -> std::result::Result<AppletMeta, Vec<Befund>> {
    match lies_meta(ordner) {
        (Some(meta), b) if !b.iter().any(|x| x.schwere == Schwere::Fehler) => Ok(meta),
        (_, b) => Err(b),
    }
}

/// `applets/<key>/meta.json`, see "Applets" in `docs/FORMAT.md`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct AppletMeta {
    pub key: String,
    pub titel: String,
    pub version: u64,
    pub parameter: BTreeMap<String, AppletParameter>,
    pub presets: BTreeMap<String, AppletPreset>,
    pub messgroessen: BTreeMap<String, Messgroesse>,
    pub knoten: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct AppletParameter {
    pub titel: String,
    pub einheit: String,
    pub min: f64,
    pub max: f64,
    pub schritt: Option<f64>,
    pub standard: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct AppletPreset {
    pub titel: String,
    pub parameter: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Messgroesse {
    pub titel: String,
    pub einheit: String,
}

fn sortiere(befunde: &mut [Befund]) {
    // Stable, so findings on the same line keep the order they were found in.
    befunde.sort_by_key(|b| b.zeile.unwrap_or(0));
}

#[derive(Debug, Clone, Copy)]
struct Zeile<'a> {
    nr: usize,
    text: &'a str,
}

/// Splits into numbered lines. `str::lines` also strips the `\r` of CRLF, so
/// files edited on Windows parse the same way.
fn zeilen(text: &str) -> Vec<Zeile<'_>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    text.lines()
        .enumerate()
        .map(|(i, text)| Zeile { nr: i + 1, text })
        .collect()
}

/// End of the frontmatter: index of the closing `---`, if there is one.
fn kopf_ende(zeilen: &[Zeile]) -> Option<usize> {
    if zeilen.first()?.text.trim_end() != "---" {
        return None;
    }
    zeilen
        .iter()
        .skip(1)
        .position(|z| z.text.trim_end() == "---")
        .map(|i| i + 1)
}

/// First body line index after the frontmatter, or `zeilen.len()` when the
/// frontmatter starts with `---` but is never closed.
fn body_start(zeilen: &[Zeile]) -> usize {
    if zeilen.first().is_some_and(|z| z.text.trim_end() == "---") {
        kopf_ende(zeilen).map_or(zeilen.len(), |i| i + 1)
    } else {
        0
    }
}

fn kopf_bereich<'z, 'a>(zeilen: &'z [Zeile<'a>]) -> &'z [Zeile<'a>] {
    match kopf_ende(zeilen) {
        Some(ende) => &zeilen[1..ende],
        None => &[],
    }
}

/// Line of a top-level frontmatter key; falls back to line 1.
fn kopf_zeile(kopf: &[Zeile], key: &str) -> usize {
    kopf.iter()
        .find(|z| {
            z.text
                .strip_prefix(key)
                .is_some_and(|r| r.trim_start().starts_with(':'))
        })
        .map_or(1, |z| z.nr)
}

struct Fence<'a> {
    sprache: &'a str,
    auf: Zeile<'a>,
    inhalt: Vec<Zeile<'a>>,
    zu: Option<Zeile<'a>>,
}

impl<'a> Fence<'a> {
    fn roh(&self) -> impl Iterator<Item = &'a str> + '_ {
        std::iter::once(self.auf.text)
            .chain(self.inhalt.iter().map(|z| z.text))
            .chain(self.zu.map(|z| z.text))
    }

    /// Line of a key inside a YAML block, for findings that point at it.
    fn zeile_von(&self, key: &str) -> usize {
        self.inhalt
            .iter()
            .find(|z| {
                z.text
                    .trim_start()
                    .strip_prefix(key)
                    .is_some_and(|r| r.starts_with(':'))
            })
            .map_or(self.auf.nr, |z| z.nr)
    }
}

enum Stueck<'a> {
    Zeile(Zeile<'a>),
    Fence(Fence<'a>),
}

/// A section of the body: the step heading (line and text after `##`), or
/// `None` for the introduction, and everything up to the next step.
type Abschnitt<'a> = (Option<(Zeile<'a>, &'a str)>, Vec<Stueck<'a>>);

enum Teil<'a> {
    Zeile(Zeile<'a>),
    Fence(Fence<'a>),
    Container {
        name: &'a str,
        /// Text after the name on the opening line (`:::bild anhang/a.svg`).
        arg: &'a str,
        auf: Zeile<'a>,
        inhalt: Vec<Stueck<'a>>,
    },
}

/// Splits `name rest` after `:::` into the block name and its argument.
fn name_und_arg(text: &str) -> (&str, &str) {
    match text.split_once(char::is_whitespace) {
        Some((name, arg)) => (name, arg.trim()),
        None => (text, ""),
    }
}

/// Opening code fence: (fence char, length, language).
fn fence_auf(text: &str) -> Option<(char, usize, &str)> {
    let t = text.trim_start();
    let ch = t.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let n = t.chars().take_while(|c| *c == ch).count();
    if n < 3 {
        return None;
    }
    // Both fence chars are ASCII, so `n` chars are `n` bytes.
    let info = t[n..].trim();
    if ch == '`' && info.contains('`') {
        return None;
    }
    Some((ch, n, info.split_whitespace().next().unwrap_or("")))
}

fn fence_zu(text: &str, ch: char, n: usize) -> bool {
    let t = text.trim();
    t.len() >= n && t.chars().all(|c| c == ch)
}

/// Text of a level-2 heading, or `None` for any other line.
fn h2(text: &str) -> Option<&str> {
    let einzug = text.len() - text.trim_start_matches(' ').len();
    if einzug > 3 {
        return None;
    }
    let rest = text[einzug..].strip_prefix("##")?;
    if rest.is_empty() {
        Some("")
    } else if rest.starts_with([' ', '\t']) {
        Some(rest.trim())
    } else {
        None
    }
}

fn eingerueckt(text: &str) -> bool {
    text.starts_with([' ', '\t'])
}

/// Removes up to `n` leading spaces, keeping deeper indentation (nested lists).
fn ausruecken(text: &str, n: usize) -> String {
    let weg = text.len() - text.trim_start_matches(' ').len();
    text[weg.min(n)..].to_string()
}

/// Joins lines and drops blank lines at both ends.
fn zusammen<S: AsRef<str>>(zeilen: &[S]) -> String {
    let leer = |s: &S| s.as_ref().trim().is_empty();
    let start = zeilen.iter().position(|s| !leer(s)).unwrap_or(zeilen.len());
    let ende = zeilen
        .iter()
        .rposition(|s| !leer(s))
        .map_or(start, |i| i + 1);
    zeilen[start..ende]
        .iter()
        .map(AsRef::as_ref)
        .collect::<Vec<_>>()
        .join("\n")
}

fn markdown(inhalt: &[Stueck]) -> String {
    let mut zeilen = Vec::new();
    for s in inhalt {
        match s {
            Stueck::Zeile(z) => zeilen.push(z.text),
            Stueck::Fence(f) => zeilen.extend(f.roh()),
        }
    }
    zusammen(&zeilen)
}

/// Splits off up to 3 leading spaces, as CommonMark allows before a list
/// marker: (indent, rest). More indentation is a continuation, not an item.
fn listen_einzug(text: &str) -> Option<(usize, &str)> {
    let n = text.len() - text.trim_start_matches(' ').len();
    (n <= 3).then(|| (n, &text[n..]))
}

/// Ordered list item: (content indent incl. leading spaces, rest).
fn nummer(text: &str) -> Option<(usize, &str)> {
    let (n, text) = listen_einzug(text)?;
    let ziffern = text.bytes().take_while(u8::is_ascii_digit).count();
    if ziffern == 0 || ziffern > 9 {
        return None;
    }
    let rest = &text[ziffern..];
    let rest = rest.strip_prefix(['.', ')'])?;
    if rest.is_empty() {
        Some((n + ziffern + 1, ""))
    } else if rest.starts_with([' ', '\t']) {
        Some((n + ziffern + 2, rest.trim_start()))
    } else {
        None
    }
}

/// Bullet list item: (content indent incl. leading spaces, rest).
fn strich(text: &str) -> Option<(usize, &str)> {
    let (n, text) = listen_einzug(text)?;
    let rest = text.strip_prefix(['-', '*', '+'])?;
    if rest.is_empty() {
        Some((n + 2, ""))
    } else if rest.starts_with([' ', '\t']) {
        Some((n + 2, rest.trim_start()))
    } else {
        None
    }
}

/// Task list item `- [ ]` / `- [x]`: (checked, text).
fn aufgabe(text: &str) -> Option<(bool, &str)> {
    let (_, rest) = strich(text)?;
    let (richtig, rest) = match rest.strip_prefix("[ ]") {
        Some(r) => (false, r),
        None => (
            true,
            rest.strip_prefix("[x]")
                .or_else(|| rest.strip_prefix("[X]"))?,
        ),
    };
    if rest.is_empty() || rest.starts_with([' ', '\t']) {
        Some((richtig, rest.trim()))
    } else {
        None
    }
}

/// One entry of `:::fehlbilder`: `` `antwort` (typ): Rückfrage ``.
fn lies_fehlbild(zeile: usize, text: &str) -> std::result::Result<Fehlbild, String> {
    let form = || "Fehlbild braucht die Form „- `Antwort` (Typ): Rückfrage“".to_string();
    let (antwort, rest) = text
        .strip_prefix('`')
        .and_then(|r| r.split_once('`'))
        .ok_or_else(form)?;
    let (typ, rest) = rest
        .trim_start()
        .strip_prefix('(')
        .and_then(|r| r.split_once(')'))
        .ok_or_else(form)?;
    let rueckfrage = rest.trim_start().strip_prefix(':').ok_or_else(form)?.trim();
    let antwort = antwort.trim();
    if antwort.is_empty() {
        return Err("Fehlbild ohne Antwort zwischen den Backticks".into());
    }
    let typ = typ.trim().parse().map_err(|_| {
        let erlaubt: Vec<_> = Fehlertyp::ALL.iter().map(|t| t.as_str()).collect();
        format!(
            "unbekannter Fehlertyp `{}` (erlaubt: {})",
            typ.trim(),
            erlaubt.join(", ")
        )
    })?;
    if rueckfrage.is_empty() {
        return Err(format!(
            "Fehlbild `{antwort}` hat keine Rückfrage nach dem `:`"
        ));
    }
    Ok(Fehlbild {
        antwort: antwort.to_string(),
        typ,
        rueckfrage: rueckfrage.to_string(),
        zeile,
    })
}

/// Finite number; YAML also knows `.inf` and `.nan`, which no applet or
/// answer checker can use.
fn endlich(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}

/// `toleranz` is `<number>%` (relative) or a number ≥ 0 (absolute).
fn ist_toleranz(t: &str) -> bool {
    let zahl = t.trim().strip_suffix('%').unwrap_or(t.trim()).trim();
    zahl.parse::<f64>().is_ok_and(|x| x.is_finite() && x >= 0.0)
}

/// Names that may appear in `ausdruck` without being in `symbole`.
const AUSDRUCK_NAMEN: &[&str] = &[
    "sqrt", "abs", "exp", "ln", "log", "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh",
    "tanh", "pi", "e",
];

/// Identifiers `[A-Za-z][A-Za-z0-9_]*` in an expression. Only the names are
/// needed here; evaluating the expression is the answer checker's job.
fn bezeichner(ausdruck: &str) -> Vec<&str> {
    let b = ausdruck.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i].is_ascii_digit() || b[i] == b'.' {
            while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
                i += 1;
            }
            // Exponent of a number like 3e8 or 1.5E-3, not the symbol e.
            if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
                let mut j = i + 1;
                if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
                    j += 1;
                }
                if j < b.len() && b[j].is_ascii_digit() {
                    i = j;
                    while i < b.len() && b[i].is_ascii_digit() {
                        i += 1;
                    }
                }
            }
        } else if b[i].is_ascii_alphabetic() {
            let start = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
                i += 1;
            }
            out.push(&ausdruck[start..i]);
        } else {
            i += 1;
        }
    }
    out
}

fn ist_symbol(name: &str) -> bool {
    let mut b = name.bytes();
    b.next().is_some_and(|c| c.is_ascii_alphabetic())
        && b.all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

fn zeige(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        _ => serde_yaml::to_string(v)
            .unwrap_or_default()
            .trim()
            .to_string(),
    }
}

/// Scalar as text. YAML reads `einheit: 1` or `toleranz: 0.1` as numbers, but
/// for us they are text that the answer checker interprets.
fn text_wert(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// The valid IDs in `voraussetzungen` (docs/format/voraussetzungen.md); bad entries are
/// reported by the check.
pub fn voraussetzungen(doc: &Document) -> Vec<Id> {
    doc.meta
        .get("voraussetzungen")
        .and_then(Value::as_sequence)
        .map(|l| l.iter().filter_map(id_wert).collect())
        .unwrap_or_default()
}

fn id_wert(v: &Value) -> Option<Id> {
    v.as_str()?.parse().ok()
}

fn ist_key(key: &str) -> bool {
    !key.is_empty()
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Names of parameters, presets and measured quantities in `meta.json`.
fn ist_name(name: &str) -> bool {
    let mut b = name.bytes();
    b.next().is_some_and(|c| c.is_ascii_alphabetic())
        && b.all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

#[derive(Default)]
struct Leser {
    befunde: Vec<Befund>,
    hat_applet: bool,
    /// Frontmatter `knoten`; every `lehrt` ID should be listed there.
    knoten: BTreeSet<Id>,
    /// Line of the first `:::kernaussage`; there may be only one per lesson.
    kernaussage: Option<usize>,
    /// The lesson is one task (`rolle`), not a topic's learning path: a single tip from an
    /// import is complete, so fewer than 3 hint levels are fine.
    aufgabe: bool,
}

impl Leser {
    fn fehler(&mut self, zeile: usize, text: impl Into<String>) {
        self.befunde.push(Befund::fehler(zeile, text));
    }

    fn anzahl_fehler(&self) -> usize {
        self.befunde
            .iter()
            .filter(|b| b.schwere == Schwere::Fehler)
            .count()
    }

    fn warnung(&mut self, zeile: usize, text: impl Into<String>) {
        self.befunde.push(Befund::warnung(zeile, text));
    }

    /// Frontmatter and index of the first body line.
    fn kopf(&mut self, text: &str, zeilen: &[Zeile]) -> (Document, usize) {
        let erste = zeilen.first().map(|z| z.text.trim_end());
        if erste != Some("---") {
            self.fehler(1, "Frontmatter fehlt (`---` in der ersten Zeile)");
            let doc = Document {
                body: text.strip_prefix('\u{feff}').unwrap_or(text).to_string(),
                ..Document::default()
            };
            return (doc, 0);
        }
        let Some(ende) = kopf_ende(zeilen) else {
            self.fehler(1, "Frontmatter wird nicht mit `---` geschlossen");
            return (Document::default(), zeilen.len());
        };
        match frontmatter::parse(text) {
            Ok(doc) => {
                self.pruefe_kopf(&doc, &zeilen[1..ende]);
                (doc, ende + 1)
            }
            Err(e) => {
                self.fehler(1, format!("Frontmatter ist ungültig: {e}"));
                (Document::default(), ende + 1)
            }
        }
    }

    fn pruefe_kopf(&mut self, doc: &Document, kopf: &[Zeile]) {
        let z = |k: &str| kopf_zeile(kopf, k);
        match doc.meta.get("typ") {
            Some(v) if v.as_str() == Some("lektion") => {}
            Some(v) => self.fehler(
                z("typ"),
                format!("`typ` ist `{}`, erwartet `lektion`", zeige(v)),
            ),
            None => self.fehler(1, "`typ: lektion` fehlt"),
        }
        match doc.meta.get("schema") {
            None => self.fehler(1, "`schema` fehlt"),
            Some(v) if v.as_u64() == Some(u64::from(SCHEMA_VERSION)) => {}
            Some(v) => self.fehler(
                z("schema"),
                format!("`schema` ist `{}`, erwartet {SCHEMA_VERSION}", zeige(v)),
            ),
        }
        for key in ["id", "fach"] {
            match doc.meta.get(key) {
                None => self.fehler(1, format!("`{key}` fehlt")),
                Some(v) if id_wert(v).is_none() => self.fehler(
                    z(key),
                    format!("`{key}` ist keine gültige ID: `{}`", zeige(v)),
                ),
                Some(_) => {}
            }
        }
        match doc.meta.get("titel") {
            Some(v) => match v.as_str() {
                Some(t) if !t.trim().is_empty() => {}
                Some(_) => self.fehler(z("titel"), "`titel` fehlt oder ist leer"),
                None => self.fehler(
                    z("titel"),
                    format!("`titel` muss Text sein, nicht `{}`", zeige(v)),
                ),
            },
            None => self.fehler(1, "`titel` fehlt oder ist leer"),
        }
        if let Some(v) = doc.meta.get("thema") {
            if id_wert(v).is_none() {
                self.fehler(
                    z("thema"),
                    format!("`thema` ist keine gültige ID: `{}`", zeige(v)),
                );
            }
        }
        if let Some(v) = doc.meta.get("applet") {
            if !v.as_str().is_some_and(ist_key) {
                self.fehler(
                    z("applet"),
                    format!(
                        "`applet` muss ein Key aus a-z, 0-9 und `-` sein, nicht `{}`",
                        zeige(v)
                    ),
                );
            }
        }
        for key in ["knoten", "voraussetzungen"] {
            let Some(v) = doc.meta.get(key) else { continue };
            match v.as_sequence() {
                Some(liste) => {
                    for e in liste.iter().filter(|e| id_wert(e).is_none()) {
                        self.fehler(
                            z(key),
                            format!("`{key}` enthält keine gültige ID: `{}`", zeige(e)),
                        );
                    }
                }
                None => self.fehler(z(key), format!("`{key}` muss eine Liste von IDs sein")),
            }
        }
        if let Some(v) = doc.meta.get("dauer_min") {
            if !v.as_u64().is_some_and(|n| n > 0) {
                self.fehler(
                    z("dauer_min"),
                    format!(
                        "`dauer_min` muss eine ganze Zahl von Minuten sein, nicht `{}`",
                        zeige(v)
                    ),
                );
            }
        }
        if let Some(v) = doc.meta.get("ki") {
            if !v.as_str().is_some_and(|k| KI.contains(&k)) {
                self.fehler(
                    z("ki"),
                    format!(
                        "`ki` muss `geprueft` oder `ungeprueft` sein, nicht `{}`",
                        zeige(v)
                    ),
                );
            }
        }
    }

    /// Groups code fences, so that nothing inside them is read as structure.
    fn fences<'a>(&mut self, zeilen: &[Zeile<'a>]) -> Vec<Stueck<'a>> {
        let mut out = Vec::new();
        let mut offen: Option<(char, usize, Fence<'a>)> = None;
        for &z in zeilen {
            if let Some((ch, n, mut f)) = offen.take() {
                if fence_zu(z.text, ch, n) {
                    f.zu = Some(z);
                    out.push(Stueck::Fence(f));
                } else {
                    f.inhalt.push(z);
                    offen = Some((ch, n, f));
                }
                continue;
            }
            match fence_auf(z.text) {
                Some((ch, n, sprache)) => {
                    let f = Fence {
                        sprache,
                        auf: z,
                        inhalt: Vec::new(),
                        zu: None,
                    };
                    offen = Some((ch, n, f));
                }
                None => out.push(Stueck::Zeile(z)),
            }
        }
        if let Some((_, _, f)) = offen {
            self.fehler(f.auf.nr, "Code-Block wird nicht geschlossen");
            out.push(Stueck::Fence(f));
        }
        out
    }

    /// Groups `:::name` … `:::` containers within one section.
    fn container<'a>(&mut self, stuecke: Vec<Stueck<'a>>) -> Vec<Teil<'a>> {
        let mut out = Vec::new();
        let mut offen: Option<(&'a str, &'a str, Zeile<'a>, Vec<Stueck<'a>>)> = None;
        for s in stuecke {
            let marke = match &s {
                Stueck::Zeile(z) => z
                    .text
                    .trim()
                    .strip_prefix(":::")
                    .map(|name| (*z, name.trim())),
                Stueck::Fence(_) => None,
            };
            match (marke, offen.as_mut()) {
                (Some((_, "")), Some(_)) => {
                    if let Some((name, arg, auf, inhalt)) = offen.take() {
                        out.push(Teil::Container {
                            name,
                            arg,
                            auf,
                            inhalt,
                        });
                    }
                }
                (Some((z, "")), None) => self.fehler(z.nr, "`:::` schließt keinen offenen Block"),
                (Some((z, name)), Some((aussen, _, auf, inhalt))) => {
                    let name = name_und_arg(name).0;
                    let text = format!(
                        "`:::{name}` steht in `:::{aussen}` (Zeile {}); Blöcke werden nicht verschachtelt",
                        auf.nr
                    );
                    inhalt.push(s);
                    self.fehler(z.nr, text);
                }
                (Some((z, rest)), None) => {
                    let (name, arg) = name_und_arg(rest);
                    offen = Some((name, arg, z, Vec::new()));
                }
                (None, Some((_, _, _, inhalt))) => inhalt.push(s),
                (None, None) => out.push(match s {
                    Stueck::Zeile(z) => Teil::Zeile(z),
                    Stueck::Fence(f) => Teil::Fence(f),
                }),
            }
        }
        if let Some((name, arg, auf, inhalt)) = offen {
            self.fehler(
                auf.nr,
                format!("`:::{name}` wird nicht mit `:::` geschlossen (ein Block endet spätestens vor dem nächsten Schritt)"),
            );
            out.push(Teil::Container {
                name,
                arg,
                auf,
                inhalt,
            });
        }
        out
    }

    fn einleitung(&mut self, teile: Vec<Teil>) -> (String, Vec<Bild>) {
        let mut text = Vec::new();
        let mut bilder = Vec::new();
        for t in teile {
            match t {
                Teil::Zeile(z) => text.push(z.text),
                Teil::Fence(f) if matches!(f.sprache, "szene" | "wette" | "antwort") => self
                    .fehler(
                        f.auf.nr,
                        format!("```{} steht vor dem ersten Schritt", f.sprache),
                    ),
                Teil::Fence(f) => {
                    self.fence_wie_container(&f);
                    text.extend(f.roh());
                }
                // The introduction is where an object is first shown, so images may
                // stand here; there is no attempt yet, so nothing can wait for one.
                Teil::Container {
                    name: "bild",
                    arg,
                    auf,
                    inhalt,
                } => {
                    self.fremde_yaml("bild", &inhalt);
                    if let Some(b) = self.bild(auf, arg, &inhalt) {
                        if b.verdeckt_ab.is_some() {
                            self.fehler(
                                auf.nr,
                                "`verdeckt_ab` geht bei einem `:::bild` vor dem ersten Schritt nicht: dort gibt es kein Versuchs-Tor",
                            );
                        }
                        bilder.push(b);
                    }
                }
                Teil::Container { name, auf, .. } => {
                    self.fehler(auf.nr, format!("`:::{name}` steht vor dem ersten Schritt"))
                }
            }
        }
        (zusammen(&text), bilder)
    }

    fn schritt(&mut self, kopf: Zeile, rest: &str, teile: Vec<Teil>) -> Schritt {
        let mut s = Schritt {
            zeile: kopf.nr,
            ..Schritt::default()
        };
        self.attribute(kopf.nr, rest, &mut s);

        let mut erklaerung = Vec::new();
        let mut bloecke: BTreeMap<&str, usize> = BTreeMap::new();
        let mut hat_frage = false;
        let mut fehlbilder = None;
        for t in teile {
            let (name, auf) = match &t {
                Teil::Zeile(_) => ("", 0),
                Teil::Fence(f) => (f.sprache, f.auf.nr),
                Teil::Container { name, auf, .. } => (*name, auf.nr),
            };
            let ist_block = match &t {
                Teil::Zeile(_) => false,
                Teil::Fence(f) => matches!(f.sprache, "szene" | "wette"),
                Teil::Container { name, .. } => CONTAINER.contains(name) || *name == "bild",
            };
            // Images are the one block a step may have several of.
            if ist_block && name != "bild" {
                if let Some(vorher) = bloecke.get(name) {
                    self.fehler(
                        auf,
                        format!("Block `{name}` steht schon in Zeile {vorher}; erlaubt ist einer pro Schritt"),
                    );
                    continue;
                }
                bloecke.insert(name, auf);
            }
            match t {
                Teil::Zeile(z) => erklaerung.push(z.text),
                Teil::Fence(f) => match f.sprache {
                    "szene" => s.szene = self.szene(&f),
                    "wette" => s.wette = self.wette(&f),
                    "antwort" => {
                        self.fehler(f.auf.nr, "```antwort gehört in einen `:::frage`-Block")
                    }
                    _ => {
                        self.fence_wie_container(&f);
                        erklaerung.extend(f.roh());
                    }
                },
                Teil::Container {
                    name,
                    arg,
                    auf,
                    inhalt,
                } => {
                    if !ist_block {
                        self.fehler(
                            auf.nr,
                            format!(
                                "unbekannter Block `:::{name}` (erlaubt: {}, bild)",
                                CONTAINER.join(", ")
                            ),
                        );
                        continue;
                    }
                    self.fremde_yaml(name, &inhalt);
                    if name != "bild" && !arg.is_empty() {
                        self.fehler(
                            auf.nr,
                            format!("`:::{name}` hat keine Angaben hinter dem Namen (`{arg}`)"),
                        );
                    }
                    match name {
                        "bild" => {
                            if let Some(b) = self.bild(auf, arg, &inhalt) {
                                s.bilder.push(b);
                            }
                        }
                        "frage" => {
                            hat_frage = true;
                            s.frage = self.frage(auf, &inhalt);
                        }
                        "fehlbilder" => fehlbilder = Some(self.fehlbilder(auf, &inhalt)),
                        "hinweise" => s.hinweise = Some(self.hinweise(auf, &inhalt)),
                        "loesung" => {
                            let text = markdown(&inhalt);
                            if text.is_empty() {
                                self.fehler(auf.nr, "`:::loesung` ist leer");
                            }
                            s.loesung = Some(text);
                        }
                        "kontrolle" => s.kontrolle = Some(self.kontrolle(auf, &inhalt)),
                        _ => match self.kernaussage {
                            Some(vorher) => self.fehler(
                                auf.nr,
                                format!("`:::kernaussage` steht schon in Zeile {vorher}; erlaubt ist eine pro Lektion"),
                            ),
                            None => {
                                self.kernaussage = Some(auf.nr);
                                let text = markdown(&inhalt);
                                if text.is_empty() {
                                    self.warnung(auf.nr, "`:::kernaussage` ist leer");
                                }
                                s.kernaussage = Some(text);
                            }
                        },
                    }
                }
            }
        }
        s.erklaerung = zusammen(&erklaerung);

        if !hat_frage && s.verdeckt_ab.is_none() {
            for name in ["hinweise", "loesung"] {
                if let Some(&zeile) = bloecke.get(name) {
                    self.fehler(
                        zeile,
                        format!("`:::{name}` braucht im Schritt eine `:::frage` oder `verdeckt_ab`, sonst gibt es kein Versuchs-Tor"),
                    );
                }
            }
        }
        for b in &s.bilder {
            let Some(ab) = b.verdeckt_ab else { continue };
            // The image waits for an attempt; without a gate at every level from
            // `ab` on, it would never be shown there.
            if !hat_frage && s.verdeckt_ab.is_none_or(|v| v > ab) {
                self.fehler(
                    b.zeile,
                    format!("`:::bild` mit `verdeckt_ab={ab}` braucht im Schritt eine `:::frage` oder `verdeckt_ab` bis {ab}, sonst gibt es kein Versuchs-Tor und das Bild käme nie"),
                );
            }
        }
        if let Some(f) = &s.frage {
            if f.antwort == Antwort::Selbstvergleich && !bloecke.contains_key("loesung") {
                self.fehler(
                    f.zeile,
                    "Frage ohne `antwort` und ohne Auswahl ist ein Selbstvergleich und braucht `:::loesung`",
                );
            }
        }
        if let (Some(liste), Some(&zeile)) = (fehlbilder, bloecke.get("fehlbilder")) {
            match s.frage.as_mut() {
                _ if !hat_frage => self.fehler(
                    zeile,
                    "`:::fehlbilder` braucht im Schritt eine `:::frage`, zu der sie gehören",
                ),
                // The question itself is broken; that is reported already.
                None => {}
                Some(f) => match f.antwort.erwartet() {
                    None => self.fehler(
                        zeile,
                        "`:::fehlbilder` geht nicht beim Selbstvergleich: ohne erwartete Antwort gibt es nichts abzugleichen",
                    ),
                    Some(erwartet) => {
                        self.pruefe_fehlbilder(&f.antwort, &erwartet, &liste);
                        f.fehlbilder = liste;
                    }
                },
            }
        }
        if !self.hat_applet {
            if let Some(&zeile) = bloecke.get("wette") {
                self.fehler(zeile, "```wette braucht `applet` im Frontmatter");
            }
            if let Some(&zeile) = bloecke.get("szene") {
                self.warnung(
                    zeile,
                    "```szene ohne `applet` im Frontmatter hat keine Wirkung",
                );
            }
        }
        s
    }

    fn attribute(&mut self, nr: usize, rest: &str, s: &mut Schritt) {
        let (titel, attribute) = match rest
            .strip_suffix('}')
            .and_then(|r| r.rfind('{').map(|i| (r, i)))
        {
            Some((r, i)) => (r[..i].trim(), &r[i + 1..]),
            None => (rest.trim(), ""),
        };
        s.titel = titel.to_string();
        let mut verdeckt = false;
        let mut lehrt = false;
        let mut hat_id = false;
        for a in attribute.split_whitespace() {
            if let Some(id) = a.strip_prefix('#') {
                if std::mem::replace(&mut hat_id, true) {
                    self.fehler(nr, format!("Schritt hat mehr als eine ID (`{a}`)"));
                } else if ist_schritt_id(id) {
                    s.id = id.to_string();
                } else {
                    self.fehler(
                        nr,
                        format!("ungültige Schritt-ID `{a}`: `#s-` gefolgt von a-z, 0-9 und einzelnen `-`, höchstens 40 Zeichen"),
                    );
                }
            } else if let Some(wert) = a.strip_prefix("verdeckt_ab=") {
                if std::mem::replace(&mut verdeckt, true) {
                    self.fehler(nr, "`verdeckt_ab` steht doppelt");
                }
                match wert.parse() {
                    Ok(stufe) => s.verdeckt_ab = Some(stufe),
                    Err(_) => self.fehler(
                        nr,
                        format!("`verdeckt_ab={wert}` ist ungültig, erlaubt sind C, H und A"),
                    ),
                }
            } else if let Some(liste) = a.strip_prefix("lehrt=") {
                if std::mem::replace(&mut lehrt, true) {
                    self.fehler(nr, "`lehrt` steht doppelt");
                }
                for e in liste.split(',') {
                    match e.parse::<Id>() {
                        Ok(id) => {
                            if !self.knoten.contains(&id) {
                                self.warnung(
                                    nr,
                                    format!("`lehrt` nennt {id}, das nicht im Frontmatter `knoten` steht"),
                                );
                            }
                            s.lehrt.push(id);
                        }
                        Err(_) => {
                            self.fehler(nr, format!("`lehrt` enthält keine gültige ID: `{e}`"))
                        }
                    }
                }
            } else {
                self.warnung(nr, format!("unbekanntes Attribut `{a}`"));
                s.attribute.push(a.to_string());
            }
        }
        if !hat_id {
            self.fehler(nr, "Schritt ohne ID, erwartet `## Titel {#s-<id>}`");
        }
    }

    /// ```` ```loesung ```` instead of `:::loesung` renders as code and is never
    /// gated, so the solution would be visible right away.
    fn fence_wie_container(&mut self, f: &Fence) {
        if CONTAINER.contains(&f.sprache) || f.sprache == "bild" {
            self.warnung(
                f.auf.nr,
                format!(
                    "Code-Block ```{0} ist normaler Text; meintest du `:::{0}`?",
                    f.sprache
                ),
            );
        }
    }

    /// Markdown images in the text. A bad path is only a warning: text is not
    /// a block, and the lesson stays playable (the app shows a placeholder).
    fn bilder_im_text(&mut self, z: Zeile) {
        for ziel in anhang::markdown_bilder(z.text) {
            if let Err(e) = anhang::pruefe_pfad(ziel) {
                self.warnung(z.nr, format!("Bild `{ziel}`: {e}, die App zeigt es nicht"));
            }
        }
    }

    /// `:::bild <pfad> [verdeckt_ab=C|H|A]`, the caption as content.
    fn bild(&mut self, auf: Zeile, arg: &str, inhalt: &[Stueck]) -> Option<Bild> {
        let mut teile = arg.split_whitespace();
        let Some(pfad) = teile.next() else {
            self.fehler(
                auf.nr,
                "`:::bild` braucht den Pfad der Datei, z. B. `:::bild anhang/gitter.svg`",
            );
            return None;
        };
        let mut ok = true;
        if let Err(e) = anhang::pruefe_pfad(pfad) {
            self.fehler(auf.nr, format!("`:::bild {pfad}`: {e}"));
            ok = false;
        }
        let mut verdeckt_ab = None;
        for a in teile {
            match a.strip_prefix("verdeckt_ab=") {
                Some(_) if verdeckt_ab.is_some() => {
                    self.fehler(auf.nr, "`verdeckt_ab` steht doppelt");
                    ok = false;
                }
                Some(wert) => match wert.parse() {
                    Ok(stufe) => verdeckt_ab = Some(stufe),
                    Err(_) => {
                        self.fehler(
                            auf.nr,
                            format!("`verdeckt_ab={wert}` ist ungültig, erlaubt sind C, H und A"),
                        );
                        ok = false;
                    }
                },
                None => self.warnung(
                    auf.nr,
                    format!("unbekannte Angabe `{a}` in `:::bild` (Dateinamen ohne Leerzeichen)"),
                ),
            }
        }
        ok.then(|| Bild {
            pfad: pfad.to_string(),
            text: markdown(inhalt),
            verdeckt_ab,
            zeile: auf.nr,
        })
    }

    /// YAML blocks inside containers would be shown as code and silently ignored.
    fn fremde_yaml(&mut self, name: &str, inhalt: &[Stueck]) {
        for s in inhalt {
            if let Stueck::Fence(f) = s {
                let fremd = matches!(f.sprache, "szene" | "wette")
                    || (f.sprache == "antwort" && name != "frage");
                if fremd {
                    self.fehler(
                        f.auf.nr,
                        format!("```{} gehört nicht in `:::{name}`", f.sprache),
                    );
                }
            }
        }
    }

    fn yaml(&mut self, f: &Fence) -> Option<Mapping> {
        let name = f.sprache;
        for z in f.inhalt.iter().filter(|z| z.text.contains('$')) {
            self.fehler(
                z.nr,
                format!("```{name} enthält `$`; Formeln gehören in Markdown, nicht in YAML"),
            );
        }
        let text = f
            .inhalt
            .iter()
            .map(|z| z.text)
            .collect::<Vec<_>>()
            .join("\n");
        if text.trim().is_empty() {
            self.fehler(f.auf.nr, format!("```{name} ist leer"));
            return None;
        }
        match serde_yaml::from_str::<Value>(&text) {
            Ok(Value::Mapping(m)) => Some(m),
            Ok(_) => {
                self.fehler(
                    f.auf.nr,
                    format!("```{name} muss aus `schlüssel: wert` bestehen"),
                );
                None
            }
            Err(e) => {
                let nr = e.location().map_or(f.auf.nr, |l| f.auf.nr + l.line());
                self.fehler(nr, format!("```{name} ist kein gültiges YAML: {e}"));
                None
            }
        }
    }

    fn unbekannte(&mut self, m: &Mapping, f: &Fence, erlaubt: &[&str]) {
        for k in m.keys() {
            let name = zeige(k);
            if !erlaubt.contains(&name.as_str()) {
                self.warnung(
                    f.zeile_von(&name),
                    format!("unbekannter Schlüssel `{name}` in ```{}", f.sprache),
                );
            }
        }
    }

    fn pflicht_text(&mut self, m: &Mapping, f: &Fence, key: &str) -> Option<String> {
        match m.get(key).map(text_wert) {
            Some(Some(t)) if !t.trim().is_empty() => Some(t),
            Some(_) => {
                self.fehler(
                    f.zeile_von(key),
                    format!("`{key}` in ```{} muss Text sein", f.sprache),
                );
                None
            }
            None => {
                self.fehler(f.auf.nr, format!("`{key}` fehlt in ```{}", f.sprache));
                None
            }
        }
    }

    /// Optional text field; `Err` if it is there but not text.
    fn kann_text(
        &mut self,
        m: &Mapping,
        f: &Fence,
        key: &str,
    ) -> std::result::Result<Option<String>, ()> {
        match m.get(key) {
            None => Ok(None),
            Some(v) => match text_wert(v) {
                Some(t) => Ok(Some(t)),
                None => {
                    self.fehler(
                        f.zeile_von(key),
                        format!("`{key}` in ```{} muss Text sein", f.sprache),
                    );
                    Err(())
                }
            },
        }
    }

    /// Optional `toleranz`: `<number>%` or a number ≥ 0.
    fn toleranz(&mut self, m: &Mapping, f: &Fence) -> std::result::Result<Option<String>, ()> {
        let t = self.kann_text(m, f, "toleranz")?;
        match t {
            Some(t) if !ist_toleranz(&t) => {
                self.fehler(
                    f.zeile_von("toleranz"),
                    format!("`toleranz` muss `<Zahl>%` oder eine Zahl ≥ 0 sein, nicht `{t}`"),
                );
                Err(())
            }
            t => Ok(t),
        }
    }

    fn szene(&mut self, f: &Fence) -> Option<Szene> {
        let m = self.yaml(f)?;
        self.unbekannte(&m, f, &["preset", "parameter", "fest"]);
        let mut s = Szene {
            zeile: f.auf.nr,
            ..Szene::default()
        };
        if let Some(v) = m.get("preset") {
            match v.as_str() {
                Some(p) if !p.trim().is_empty() => s.preset = Some(p.to_string()),
                _ => self.fehler(f.zeile_von("preset"), "`preset` muss ein Name sein"),
            }
        }
        if let Some(v) = m.get("parameter") {
            match v.as_mapping() {
                Some(pm) => {
                    for (k, w) in pm {
                        match (k.as_str(), endlich(w)) {
                            (Some(n), Some(x)) => {
                                s.parameter.insert(n.to_string(), x);
                            }
                            _ => self.fehler(
                                f.zeile_von("parameter"),
                                format!(
                                    "`parameter`: `{}` braucht einen Namen und eine endliche Zahl",
                                    zeige(k)
                                ),
                            ),
                        }
                    }
                }
                None => self.fehler(
                    f.zeile_von("parameter"),
                    "`parameter` muss eine Zuordnung `name: wert` sein",
                ),
            }
        }
        if let Some(v) = m.get("fest") {
            let namen: Option<Vec<String>> = v
                .as_sequence()
                .and_then(|l| l.iter().map(|e| e.as_str().map(String::from)).collect());
            match namen {
                Some(n) => s.fest = n,
                None => self.fehler(
                    f.zeile_von("fest"),
                    "`fest` muss eine Liste von Parameternamen sein",
                ),
            }
        }
        Some(s)
    }

    fn wette(&mut self, f: &Fence) -> Option<Wette> {
        let m = self.yaml(f)?;
        self.unbekannte(
            &m,
            f,
            &[
                "frage",
                "messgroesse",
                "preset",
                "regel",
                "optionen",
                "toleranz",
            ],
        );
        let frage = self.pflicht_text(&m, f, "frage");
        let messgroesse = self.pflicht_text(&m, f, "messgroesse");
        let preset = self.pflicht_text(&m, f, "preset");
        let regel = match m.get("regel").map(zeige).as_deref() {
            Some("bereich") => {
                if m.contains_key("toleranz") {
                    self.warnung(
                        f.zeile_von("toleranz"),
                        "`toleranz` gilt nur bei `regel: zahl`",
                    );
                }
                self.wett_optionen(&m, f).map(WettRegel::Bereich)
            }
            Some("zahl") => {
                if m.contains_key("optionen") {
                    self.warnung(
                        f.zeile_von("optionen"),
                        "`optionen` gelten nur bei `regel: bereich`",
                    );
                }
                self.toleranz(&m, f)
                    .ok()
                    .map(|toleranz| WettRegel::Zahl { toleranz })
            }
            Some(r) => {
                self.fehler(
                    f.zeile_von("regel"),
                    format!("`regel` muss `bereich` oder `zahl` sein, nicht `{r}`"),
                );
                None
            }
            None => {
                self.fehler(f.auf.nr, "`regel` fehlt in ```wette (bereich oder zahl)");
                None
            }
        };
        Some(Wette {
            zeile: f.auf.nr,
            frage: frage?,
            messgroesse: messgroesse?,
            preset: preset?,
            regel: regel?,
        })
    }

    fn wett_optionen(&mut self, m: &Mapping, f: &Fence) -> Option<Vec<WettOption>> {
        let zeile = f.zeile_von("optionen");
        let Some(liste) = m.get("optionen").and_then(Value::as_sequence) else {
            self.fehler(zeile, "`regel: bereich` braucht eine Liste `optionen`");
            return None;
        };
        let mut ok = true;
        let mut out = Vec::new();
        for (i, o) in liste.iter().enumerate() {
            let nr = i + 1;
            let grenze = |v: &Value| match v {
                Value::Null => Some(None),
                _ => endlich(v).map(Some),
            };
            let bereich = o
                .get("bereich")
                .and_then(Value::as_sequence)
                .filter(|b| b.len() == 2)
                .and_then(|b| Some((grenze(&b[0])?, grenze(&b[1])?)));
            match (
                o.get("text")
                    .and_then(text_wert)
                    .filter(|t| !t.trim().is_empty()),
                bereich,
            ) {
                (Some(text), Some((von, bis))) => {
                    if let (Some(a), Some(b)) = (von, bis) {
                        if a >= b {
                            self.fehler(
                                zeile,
                                format!("{nr}. Option: Bereich [{a}, {b}) ist leer"),
                            );
                            ok = false;
                        }
                    }
                    out.push((nr, WettOption { text, von, bis }));
                }
                (None, _) => {
                    self.fehler(zeile, format!("{nr}. Option braucht `text`"));
                    ok = false;
                }
                (_, None) => {
                    self.fehler(
                        zeile,
                        format!(
                            "{nr}. Option braucht `bereich: [min, max]` mit endlichen Zahlen oder `null`"
                        ),
                    );
                    ok = false;
                }
            }
        }
        if liste.len() < 2 {
            self.fehler(zeile, "`regel: bereich` braucht mindestens 2 Optionen");
            ok = false;
        }
        let mut sortiert: Vec<(f64, f64, usize)> = out
            .iter()
            .map(|(nr, o)| {
                (
                    o.von.unwrap_or(f64::NEG_INFINITY),
                    o.bis.unwrap_or(f64::INFINITY),
                    *nr,
                )
            })
            .collect();
        sortiert.sort_by(|a, b| a.0.total_cmp(&b.0));
        for w in sortiert.windows(2) {
            if w[0].1 > w[1].0 {
                self.fehler(
                    zeile,
                    format!(
                        "Bereiche der {}. und {}. Option überschneiden sich",
                        w[0].2, w[1].2
                    ),
                );
                ok = false;
            } else if w[0].1 < w[1].0 {
                self.warnung(
                    zeile,
                    format!(
                        "Lücke zwischen der {}. und {}. Option: Werte in [{}, {}) zählen für keine Option",
                        w[0].2, w[1].2, w[0].1, w[1].0
                    ),
                );
            }
        }
        ok.then(|| out.into_iter().map(|(_, o)| o).collect())
    }

    fn frage(&mut self, auf: Zeile, inhalt: &[Stueck]) -> Option<Frage> {
        let mut text = Vec::new();
        let mut optionen: Vec<AuswahlOption> = Vec::new();
        let mut antworten: Vec<&Fence> = Vec::new();
        let mut in_option = false;
        for s in inhalt {
            match s {
                Stueck::Fence(f) if f.sprache == "antwort" => {
                    antworten.push(f);
                    in_option = false;
                }
                Stueck::Fence(f) => {
                    text.extend(f.roh());
                    in_option = false;
                }
                Stueck::Zeile(z) => {
                    if let Some((richtig, rest)) = aufgabe(z.text) {
                        optionen.push(AuswahlOption {
                            text: rest.to_string(),
                            richtig,
                        });
                        in_option = true;
                    } else if in_option && eingerueckt(z.text) && !z.text.trim().is_empty() {
                        if let Some(o) = optionen.last_mut() {
                            o.text.push('\n');
                            o.text.push_str(z.text.trim());
                        }
                    } else {
                        in_option = false;
                        text.push(z.text);
                    }
                }
            }
        }
        let text = zusammen(&text);
        if text.is_empty() {
            self.fehler(auf.nr, "`:::frage` hat keine Fragestellung");
        }
        if let Some(zweite) = antworten.get(1) {
            self.fehler(
                zweite.auf.nr,
                "`:::frage` hat mehr als einen ```antwort-Block",
            );
            return None;
        }
        let antwort = match (antworten.first(), optionen.is_empty()) {
            (Some(f), false) => {
                self.fehler(
                    f.auf.nr,
                    "`:::frage` braucht genau eine Antwortform: ```antwort oder eine Auswahlliste, nicht beides",
                );
                return None;
            }
            (Some(f), true) => {
                let vorher = self.anzahl_fehler();
                let a = self.antwort(f)?;
                // The YAML checks already reported this block; the checker would
                // only repeat it (e.g. a name missing in `symbole`).
                if self.anzahl_fehler() > vorher {
                    return None;
                }
                // Same rules as when the learner answers, so a broken unit or
                // expression fails here and not in the middle of a lesson.
                if let Some(Err(e)) = a.erwartet().map(|e| pruefen::pruefe_erwartet(&e)) {
                    self.fehler(f.auf.nr, format!("```antwort: {e}"));
                    return None;
                }
                a
            }
            (None, false) => {
                let mut ok = true;
                if optionen.len() < 2 {
                    self.fehler(auf.nr, "Auswahl braucht mindestens 2 Optionen");
                    ok = false;
                }
                if !optionen.iter().any(|o| o.richtig) {
                    self.fehler(
                        auf.nr,
                        "Auswahl braucht mindestens eine richtige Option (`- [x]`)",
                    );
                    ok = false;
                }
                if !ok {
                    return None;
                }
                Antwort::Auswahl(optionen)
            }
            (None, true) => Antwort::Selbstvergleich,
        };
        Some(Frage {
            zeile: auf.nr,
            text,
            antwort,
            fehlbilder: Vec::new(),
        })
    }

    fn fehlbilder(&mut self, auf: Zeile, inhalt: &[Stueck]) -> Vec<Fehlbild> {
        let punkte = self.liste("fehlbilder", inhalt, strich);
        if punkte.is_empty() {
            self.fehler(auf.nr, "`:::fehlbilder` enthält keine Fehlbilder");
        }
        let mut out = Vec::new();
        for (zeile, text) in punkte {
            match lies_fehlbild(zeile, &text) {
                Ok(f) => out.push(f),
                Err(e) => self.fehler(zeile, e),
            }
        }
        out
    }

    /// Fehlbilder go through the answer checker like an input would.
    fn pruefe_fehlbilder(&mut self, antwort: &Antwort, erwartet: &Erwartet, liste: &[Fehlbild]) {
        for (i, f) in liste.iter().enumerate() {
            if let Err(e) = pruefen::pruefe_fehlbild(erwartet, &f.antwort) {
                self.fehler(f.zeile, format!("Fehlbild `{}`: {e}", f.antwort));
                continue;
            }
            if let Antwort::Auswahl(optionen) = antwort {
                let nummern = pruefen::lies_auswahl(&f.antwort).unwrap_or_default();
                if let Some(n) = nummern.into_iter().find(|&n| n >= optionen.len()) {
                    self.fehler(
                        f.zeile,
                        format!(
                            "Fehlbild `{}`: Option {n} gibt es nicht, nummeriert wird ab 0 (0 bis {})",
                            f.antwort,
                            optionen.len() - 1
                        ),
                    );
                    continue;
                }
            }
            let frueher: Vec<&str> = liste[..i].iter().map(|f| f.antwort.as_str()).collect();
            if let Some(j) = pruefen::finde_fehlbild(erwartet, &f.antwort, &frueher) {
                self.warnung(
                    f.zeile,
                    format!(
                        "Fehlbild `{}` wird nie erkannt, weil das Fehlbild in Zeile {} schon passt",
                        f.antwort, liste[j].zeile
                    ),
                );
            }
        }
    }

    fn antwort(&mut self, f: &Fence) -> Option<Antwort> {
        let m = self.yaml(f)?;
        match m.get("art").map(zeige).as_deref() {
            Some("zahl") => {
                self.unbekannte(&m, f, &["art", "wert", "einheit", "toleranz"]);
                let wert = match m.get("wert") {
                    Some(v) => {
                        let x = endlich(v);
                        if x.is_none() {
                            self.fehler(
                                f.zeile_von("wert"),
                                format!("`wert` muss eine endliche Zahl mit Punkt als Dezimaltrenner sein, nicht `{}`", zeige(v)),
                            );
                        }
                        x
                    }
                    None => {
                        self.fehler(f.auf.nr, "`wert` fehlt in ```antwort");
                        None
                    }
                };
                let einheit = self.pflicht_text(&m, f, "einheit");
                let toleranz = self.toleranz(&m, f);
                Some(Antwort::Zahl {
                    wert: wert?,
                    einheit: einheit?,
                    toleranz: toleranz.ok()?,
                })
            }
            Some("ausdruck") => {
                self.unbekannte(&m, f, &["art", "ausdruck", "symbole", "einheit"]);
                let ausdruck = self.pflicht_text(&m, f, "ausdruck");
                let einheit = self.pflicht_text(&m, f, "einheit");
                let symbole = match m.get("symbole") {
                    None => {
                        self.fehler(
                            f.auf.nr,
                            "`symbole` fehlt in ```antwort (`{name: einheit}`, bei keinem Symbol `{}`)",
                        );
                        None
                    }
                    Some(v) => {
                        let s: Option<BTreeMap<String, String>> = v.as_mapping().and_then(|sm| {
                            sm.iter()
                                .map(|(k, e)| Some((k.as_str()?.to_string(), text_wert(e)?)))
                                .collect()
                        });
                        if s.is_none() {
                            self.fehler(
                                f.zeile_von("symbole"),
                                "`symbole` muss eine Zuordnung `name: einheit` sein",
                            );
                        }
                        s
                    }
                };
                if let Some(sym) = &symbole {
                    for name in sym.keys().filter(|n| !ist_symbol(n)) {
                        self.fehler(
                            f.zeile_von("symbole"),
                            format!(
                                "Symbol `{name}` ist ungültig (erlaubt: [A-Za-z][A-Za-z0-9_]*)"
                            ),
                        );
                    }
                    if let Some(a) = &ausdruck {
                        let fehlt: BTreeSet<&str> = bezeichner(a)
                            .into_iter()
                            .filter(|n| !sym.contains_key(*n) && !AUSDRUCK_NAMEN.contains(n))
                            .collect();
                        for name in fehlt {
                            self.fehler(
                                f.zeile_von("ausdruck"),
                                format!("`ausdruck` nutzt `{name}`, das nicht in `symbole` steht"),
                            );
                        }
                    }
                }
                Some(Antwort::Ausdruck {
                    ausdruck: ausdruck?,
                    symbole: symbole?,
                    einheit: einheit?,
                })
            }
            Some(a) => {
                self.fehler(
                    f.zeile_von("art"),
                    format!("`art` muss `zahl` oder `ausdruck` sein, nicht `{a}`"),
                );
                None
            }
            None => {
                self.fehler(f.auf.nr, "`art` fehlt in ```antwort (zahl oder ausdruck)");
                None
            }
        }
    }

    /// Top-level list items of a container: (line, Markdown). Indented lines and
    /// lazy continuation lines belong to the item above.
    fn liste(
        &mut self,
        name: &str,
        inhalt: &[Stueck],
        marke: fn(&str) -> Option<(usize, &str)>,
    ) -> Vec<(usize, String)> {
        struct Punkt {
            zeile: usize,
            einzug: usize,
            zeilen: Vec<String>,
        }
        let mut punkte: Vec<Punkt> = Vec::new();
        let mut nach_leerzeile = false;
        for s in inhalt {
            match s {
                Stueck::Fence(f) => match punkte.last_mut() {
                    Some(p) => p.zeilen.extend(f.roh().map(|t| ausruecken(t, p.einzug))),
                    None => self.fehler(
                        f.auf.nr,
                        format!("Code-Block in `:::{name}` steht vor dem ersten Listenpunkt"),
                    ),
                },
                Stueck::Zeile(z) if z.text.trim().is_empty() => {
                    if let Some(p) = punkte.last_mut() {
                        p.zeilen.push(String::new());
                    }
                    nach_leerzeile = true;
                    continue;
                }
                Stueck::Zeile(z) => {
                    let neu = marke(z.text).filter(|_| {
                        // Indented as deep as the item's content: a nested list.
                        let vorne = z.text.len() - z.text.trim_start_matches(' ').len();
                        punkte.last().is_none_or(|p| vorne < p.einzug)
                    });
                    if let Some((einzug, rest)) = neu {
                        punkte.push(Punkt {
                            zeile: z.nr,
                            einzug,
                            zeilen: vec![rest.to_string()],
                        });
                    } else if let Some(p) = punkte
                        .last_mut()
                        .filter(|_| !nach_leerzeile || eingerueckt(z.text))
                    {
                        p.zeilen.push(ausruecken(z.text, p.einzug));
                    } else {
                        self.fehler(
                            z.nr,
                            format!("Text in `:::{name}` gehört zu keinem Listenpunkt"),
                        );
                    }
                }
            }
            nach_leerzeile = false;
        }
        punkte
            .into_iter()
            .map(|p| (p.zeile, zusammen(&p.zeilen)))
            .collect()
    }

    fn hinweise(&mut self, auf: Zeile, inhalt: &[Stueck]) -> Vec<String> {
        let stufen: Vec<String> = self
            .liste("hinweise", inhalt, nummer)
            .into_iter()
            .map(|(_, t)| t)
            .collect();
        let (erlaubt, soll) = if self.aufgabe {
            (1..=3, "1 bis 3")
        } else {
            (3..=3, "genau 3")
        };
        if !erlaubt.contains(&stufen.len()) {
            self.warnung(
                auf.nr,
                format!(
                    "`:::hinweise` hat {} Stufen, vorgesehen sind {soll}",
                    stufen.len()
                ),
            );
        }
        stufen
    }

    fn kontrolle(&mut self, auf: Zeile, inhalt: &[Stueck]) -> Vec<Check> {
        let punkte = self.liste("kontrolle", inhalt, strich);
        if punkte.is_empty() {
            self.fehler(auf.nr, "`:::kontrolle` enthält keine Checks");
        }
        let mut gesehen: BTreeMap<CheckArt, usize> = BTreeMap::new();
        let mut out = Vec::new();
        for (nr, text) in punkte {
            let check = text
                .split_once(':')
                .and_then(|(k, r)| Some((CheckArt::aus_buchstabe(k.trim())?, r.trim())));
            match check {
                Some((art, rest)) => {
                    if let Some(vorher) = gesehen.get(&art) {
                        self.fehler(
                            nr,
                            format!("Check `{}` steht schon in Zeile {vorher}", art.buchstabe()),
                        );
                    } else {
                        gesehen.insert(art, nr);
                        out.push(Check {
                            art,
                            text: rest.to_string(),
                        });
                    }
                }
                None => self.fehler(nr, "Check muss mit `E:`, `G:`, `V:` oder `O:` beginnen"),
            }
        }
        out
    }
}

/// Text of a JSON scalar; numbers count as text for units like `1`.
fn json_text(v: Option<&serde_json::Value>) -> Option<String> {
    match v? {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn lies_meta(ordner: &Path) -> (Option<AppletMeta>, Vec<Befund>) {
    use std::io::Read;
    let pfad = ordner.join("meta.json");
    let mut b = Vec::new();
    let meta = match std::fs::symlink_metadata(&pfad) {
        Ok(m) => m,
        Err(e) => {
            b.push(Befund::fehler(None, format!("meta.json nicht lesbar: {e}")));
            return (None, b);
        }
    };
    if !meta.is_file() {
        b.push(Befund::fehler(
            None,
            "meta.json ist keine normale Datei (symbolische Links werden nicht gelesen)",
        ));
        return (None, b);
    }
    let max = crate::bruecke::MAX_META as u64;
    if meta.len() > max {
        b.push(Befund::fehler(
            None,
            format!("meta.json ist größer als {max} Bytes"),
        ));
        return (None, b);
    }
    let mut bytes = Vec::new();
    if let Err(e) = std::fs::File::open(&pfad).and_then(|f| f.take(max + 1).read_to_end(&mut bytes))
    {
        b.push(Befund::fehler(None, format!("meta.json nicht lesbar: {e}")));
        return (None, b);
    }
    if bytes.len() as u64 > max {
        b.push(Befund::fehler(
            None,
            format!("meta.json ist größer als {max} Bytes"),
        ));
        return (None, b);
    }
    let text = match String::from_utf8(bytes) {
        Ok(t) => t,
        Err(e) => {
            b.push(Befund::fehler(
                None,
                format!("meta.json ist kein UTF-8: {e}"),
            ));
            return (None, b);
        }
    };
    // Windows editors may save a BOM; JSON itself does not allow one.
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let wert: serde_json::Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(e) => {
            b.push(Befund::fehler(e.line(), format!("kein gültiges JSON: {e}")));
            return (None, b);
        }
    };
    let Some(obj) = wert.as_object() else {
        b.push(Befund::fehler(None, "meta.json muss ein JSON-Objekt sein"));
        return (None, b);
    };
    let ordnername = ordner
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    match obj.get("key").and_then(|k| k.as_str()) {
        Some(k) if k == ordnername => {}
        Some(k) => b.push(Befund::fehler(
            None,
            format!("`key` ist `{k}`, der Ordner heißt aber `{ordnername}`"),
        )),
        None => b.push(Befund::fehler(None, "`key` fehlt")),
    }
    if obj.get("protokoll").and_then(|p| p.as_u64()) != Some(1) {
        b.push(Befund::fehler(None, "`protokoll` muss 1 sein"));
    }
    let version = obj.get("version").and_then(|v| v.as_u64());
    if version.is_none() {
        b.push(Befund::fehler(None, "`version` muss eine Ganzzahl sein"));
    }

    let mut meta = AppletMeta {
        key: ordnername,
        titel: json_text(obj.get("titel")).unwrap_or_default(),
        version: version.unwrap_or_default(),
        knoten: obj
            .get("knoten")
            .and_then(|k| k.as_array())
            .map(|l| {
                l.iter()
                    .filter_map(|e| e.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        ..AppletMeta::default()
    };
    let abschnitt = |key: &str, b: &mut Vec<Befund>| -> Vec<(String, serde_json::Value)> {
        match obj.get(key) {
            None => Vec::new(),
            Some(serde_json::Value::Object(m)) => {
                let mut out = Vec::new();
                for (name, v) in m {
                    if !ist_name(name) {
                        b.push(Befund::fehler(
                            None,
                            format!("`{key}`: ungültiger Name `{name}` (erlaubt: [A-Za-z][A-Za-z0-9_-]*)"),
                        ));
                    }
                    out.push((name.clone(), v.clone()));
                }
                out
            }
            Some(_) => {
                b.push(Befund::fehler(
                    None,
                    format!("`{key}` muss ein Objekt sein"),
                ));
                Vec::new()
            }
        }
    };
    let parameter = abschnitt("parameter", &mut b);
    let presets = abschnitt("presets", &mut b);
    let messgroessen = abschnitt("messgroessen", &mut b);

    let mut unbrauchbar = BTreeSet::new();
    for (name, p) in parameter {
        let zahl = |k: &str| p.get(k).and_then(|v| v.as_f64()).filter(|x| x.is_finite());
        let einheit = json_text(p.get("einheit"));
        if einheit.is_none() {
            b.push(Befund::fehler(
                None,
                format!("Parameter `{name}` braucht `einheit`"),
            ));
        }
        // Kit 2 fields (FORMAT.md, "meta.json"): the frame trusts them, so wrong types show up here.
        if p.get("regler").is_some_and(|v| !v.is_boolean()) {
            b.push(Befund::fehler(
                None,
                format!("Parameter `{name}`: `regler` muss true oder false sein"),
            ));
        }
        if p.get("hinweis").is_some_and(|v| !v.is_string()) {
            b.push(Befund::fehler(
                None,
                format!("Parameter `{name}`: `hinweis` muss Text sein"),
            ));
        }
        match (zahl("min"), zahl("max")) {
            (Some(min), Some(max)) if min <= max => {
                pruefe_optionen(&name, p.get("optionen"), min, max, &mut b);
                let param = AppletParameter {
                    titel: json_text(p.get("titel")).unwrap_or_default(),
                    einheit: einheit.unwrap_or_default(),
                    min,
                    max,
                    schritt: zahl("schritt"),
                    standard: zahl("standard"),
                };
                meta.parameter.insert(name, param);
            }
            _ => {
                b.push(Befund::fehler(
                    None,
                    format!("Parameter `{name}` braucht endliche Zahlen `min` ≤ `max`"),
                ));
                unbrauchbar.insert(name);
            }
        }
    }
    for (name, p) in presets {
        let mut preset = AppletPreset {
            titel: json_text(p.get("titel")).unwrap_or_default(),
            parameter: BTreeMap::new(),
        };
        let werte = p.get("parameter").and_then(|v| v.as_object());
        for (pn, v) in werte.into_iter().flatten() {
            let x = v.as_f64().filter(|x| x.is_finite());
            match (meta.parameter.get(pn), x) {
                (Some(par), Some(x)) if x < par.min || x > par.max => b.push(Befund::fehler(
                    None,
                    format!(
                        "Preset `{name}`: `{pn}` = {x} liegt nicht zwischen {} und {}",
                        par.min, par.max
                    ),
                )),
                (Some(_), Some(x)) => {
                    preset.parameter.insert(pn.clone(), x);
                }
                (_, None) => b.push(Befund::fehler(
                    None,
                    format!("Preset `{name}`: `{pn}` muss eine endliche Zahl sein"),
                )),
                (None, Some(_)) if unbrauchbar.contains(pn) => {}
                (None, Some(_)) => b.push(Befund::fehler(
                    None,
                    format!("Preset `{name}` setzt den unbekannten Parameter `{pn}`"),
                )),
            }
        }
        meta.presets.insert(name, preset);
    }
    for (name, m) in messgroessen {
        let einheit = json_text(m.get("einheit"));
        if einheit.is_none() {
            // The app needs it to read a `regel: zahl` bet in the right unit.
            b.push(Befund::fehler(
                None,
                format!("Messgröße `{name}` braucht `einheit`"),
            ));
        }
        let mg = Messgroesse {
            titel: json_text(m.get("titel")).unwrap_or_default(),
            einheit: einheit.unwrap_or_default(),
        };
        meta.messgroessen.insert(name, mg);
    }
    for key in ["theorie", "info"] {
        if obj.get(key).is_some_and(|v| !v.is_string()) {
            b.push(Befund::fehler(None, format!("`{key}` muss Text sein")));
        }
    }
    pruefe_gruppen(obj.get("gruppen"), &meta, &unbrauchbar, &mut b);
    (Some(meta), b)
}

/// `optionen: [{wert, titel}]` of a parameter: a list of objects whose `wert` lies in [min, max].
/// A value outside would be clamped silently by the frame and the button would set the wrong thing.
fn pruefe_optionen(
    name: &str,
    optionen: Option<&serde_json::Value>,
    min: f64,
    max: f64,
    b: &mut Vec<Befund>,
) {
    let Some(optionen) = optionen else { return };
    let Some(liste) = optionen.as_array().filter(|l| !l.is_empty()) else {
        b.push(Befund::fehler(
            None,
            format!("Parameter `{name}`: `optionen` muss eine nicht leere Liste sein"),
        ));
        return;
    };
    for (n, o) in liste.iter().enumerate() {
        match o.get("wert").and_then(|w| w.as_f64()).filter(|x| x.is_finite()) {
            Some(w) if w < min || w > max => b.push(Befund::fehler(
                None,
                format!(
                    "Parameter `{name}`: `optionen[{n}].wert` = {w} liegt nicht zwischen {min} und {max}"
                ),
            )),
            Some(_) => {}
            None => b.push(Befund::fehler(
                None,
                format!("Parameter `{name}`: `optionen[{n}].wert` muss eine endliche Zahl sein"),
            )),
        }
        if o.get("titel")
            .is_some_and(|t| !t.is_string() && !t.is_number())
        {
            b.push(Befund::fehler(
                None,
                format!("Parameter `{name}`: `optionen[{n}].titel` muss Text sein"),
            ));
        }
    }
}

/// `gruppen: [{titel, parameter: [Namen]}]`: every name must be a parameter, written exactly,
/// otherwise it would silently land under "Weitere".
fn pruefe_gruppen(
    gruppen: Option<&serde_json::Value>,
    meta: &AppletMeta,
    unbrauchbar: &BTreeSet<String>,
    b: &mut Vec<Befund>,
) {
    let Some(gruppen) = gruppen else { return };
    let Some(liste) = gruppen.as_array() else {
        b.push(Befund::fehler(None, "`gruppen` muss eine Liste sein"));
        return;
    };
    for (n, g) in liste.iter().enumerate() {
        if g.get("titel").is_some_and(|t| !t.is_string()) {
            b.push(Befund::fehler(
                None,
                format!("`gruppen[{n}].titel` muss Text sein"),
            ));
        }
        let Some(namen) = g.get("parameter").and_then(|p| p.as_array()) else {
            b.push(Befund::fehler(
                None,
                format!("`gruppen[{n}].parameter` muss eine Liste von Parameter-Namen sein"),
            ));
            continue;
        };
        for p in namen {
            match p.as_str() {
                Some(p) if meta.parameter.contains_key(p) || unbrauchbar.contains(p) => {}
                Some(p) => b.push(Befund::fehler(
                    None,
                    format!("`gruppen[{n}]` nennt den unbekannten Parameter `{p}`"),
                )),
                None => b.push(Befund::fehler(
                    None,
                    format!("`gruppen[{n}].parameter` darf nur Namen enthalten"),
                )),
            }
        }
    }
}

fn verweise(v: &Vault, l: &Lektion, kopf: &[Zeile], b: &mut Vec<Befund>) {
    let fm = &l.frontmatter;
    let z = |k: &str| kopf_zeile(kopf, k);
    if let Some(id) = fm.meta.get("fach").and_then(id_wert) {
        objekt(v, id, Typ::Fach, "`fach`", z("fach"), b);
    }
    if let Some(id) = fm.meta.get("thema").and_then(id_wert) {
        objekt(v, id, Typ::Thema, "`thema`", z("thema"), b);
    }
    if let Some(liste) = fm.meta.get("knoten").and_then(Value::as_sequence) {
        for id in liste.iter().filter_map(id_wert) {
            objekt(v, id, Typ::Knoten, "`knoten`", z("knoten"), b);
        }
    }
    for id in voraussetzungen(fm) {
        objekt(
            v,
            id,
            Typ::Knoten,
            "`voraussetzungen`",
            z("voraussetzungen"),
            b,
        );
    }
    for s in &l.schritte {
        for &id in &s.lehrt {
            objekt(v, id, Typ::Knoten, "`lehrt`", s.zeile, b);
        }
    }

    let Some(key) = fm.get_str("applet").filter(|k| ist_key(k)) else {
        return;
    };
    let zeile = z("applet");
    let ordner = v.path("applets").join(key);
    if !ordner.join("meta.json").is_file() {
        b.push(Befund::fehler(
            zeile,
            format!("Applet `{key}` gibt es nicht (applets/{key}/meta.json fehlt)"),
        ));
        return;
    }
    let (meta, befunde) = lies_meta(&ordner);
    for x in befunde {
        b.push(Befund {
            zeile: Some(zeile),
            schwere: x.schwere,
            text: format!("applets/{key}/meta.json: {}", x.text),
        });
    }
    let Some(meta) = meta else { return };
    let quelle = format!("applets/{key}/meta.json");
    for s in &l.schritte {
        if let Some(sz) = &s.szene {
            if let Some(p) = sz
                .preset
                .as_ref()
                .filter(|p| !meta.presets.contains_key(*p))
            {
                b.push(Befund::fehler(
                    sz.zeile,
                    format!("```szene: Preset `{p}` gibt es in {quelle} nicht"),
                ));
            }
            for (name, &x) in &sz.parameter {
                match meta.parameter.get(name) {
                    None => b.push(Befund::fehler(
                        sz.zeile,
                        format!("```szene: Parameter `{name}` gibt es in {quelle} nicht"),
                    )),
                    Some(p) if x < p.min || x > p.max => b.push(Befund::fehler(
                        sz.zeile,
                        format!(
                            "```szene: `{name}` = {x} liegt nicht zwischen {} und {}",
                            p.min, p.max
                        ),
                    )),
                    Some(_) => {}
                }
            }
            for name in sz.fest.iter().filter(|n| !meta.parameter.contains_key(*n)) {
                b.push(Befund::fehler(
                    sz.zeile,
                    format!("```szene: `fest` nennt den Parameter `{name}`, den es in {quelle} nicht gibt"),
                ));
            }
        }
        if let Some(w) = &s.wette {
            if !meta.presets.contains_key(&w.preset) {
                b.push(Befund::fehler(
                    w.zeile,
                    format!("```wette: Preset `{}` gibt es in {quelle} nicht", w.preset),
                ));
            }
            if !meta.messgroessen.contains_key(&w.messgroesse) {
                b.push(Befund::fehler(
                    w.zeile,
                    format!(
                        "```wette: Messgröße `{}` gibt es in {quelle} nicht",
                        w.messgroesse
                    ),
                ));
            }
        }
    }
}

/// Every image the lesson names (`:::bild` and Markdown images with a valid
/// path) must exist under `anhang/` and be small enough to load.
fn anhaenge(v: &Vault, text: &str, l: &Lektion, b: &mut Vec<Befund>) {
    let zeilen = zeilen(text);
    let start = body_start(&zeilen);
    let stuecke = Leser::default().fences(&zeilen[start..]);
    let mut ziele: Vec<(usize, &str)> = l
        .einleitung_bilder
        .iter()
        .chain(l.schritte.iter().flat_map(|s| &s.bilder))
        .map(|x| (x.zeile, x.pfad.as_str()))
        .collect();
    for s in &stuecke {
        if let Stueck::Zeile(z) = s {
            for ziel in anhang::markdown_bilder(z.text) {
                if anhang::pruefe_pfad(ziel).is_ok() {
                    ziele.push((z.nr, ziel));
                }
            }
        }
    }
    for (zeile, pfad) in ziele {
        match anhang::datei(v.root(), pfad) {
            Ok((_, n)) if n > anhang::GROESSE_WARNUNG => b.push(Befund::warnung(
                zeile,
                format!(
                    "Bild `{pfad}` ist {} groß; halte Bilder unter {} (Git, Sync, Laden)",
                    anhang::mb(n),
                    anhang::mb(anhang::GROESSE_WARNUNG)
                ),
            )),
            Ok(_) => {}
            Err(e) => b.push(Befund::fehler(zeile, format!("Bild `{pfad}`: {e}"))),
        }
    }
}

/// A lesson belongs into `faecher/<fach>/lektionen/`; elsewhere the app's
/// subject view does not show it.
fn ort(v: &Vault, l: &Lektion, pfad: &Path, kopf: &[Zeile], b: &mut Vec<Befund>) {
    let Some(fach) = l.frontmatter.meta.get("fach").and_then(id_wert) else {
        return;
    };
    // A missing or wrong fach is already reported by `verweise`.
    let Ok(Some(o)) = objekte::find(v, fach) else {
        return;
    };
    if o.doc.get_str("typ") != Some(Typ::Fach.as_str()) {
        return;
    }
    let Some(soll) = o.path.parent().map(|d| d.join("lektionen")) else {
        return;
    };
    let ist = pfad
        .canonicalize()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));
    if ist.is_none() || ist != soll.canonicalize().ok() {
        let anzeige = soll.strip_prefix(v.root()).unwrap_or(&soll).to_path_buf();
        b.push(Befund::warnung(
            kopf_zeile(kopf, "fach"),
            format!(
                "Lektion liegt nicht im Ordner ihres Fachs ({})",
                anzeige.display()
            ),
        ));
    }
}

fn objekt(v: &Vault, id: Id, typ: Typ, wer: &str, zeile: usize, b: &mut Vec<Befund>) {
    match objekte::find(v, id) {
        Ok(Some(o)) if o.doc.get_str("typ") == Some(typ.as_str()) => {}
        Ok(Some(o)) => b.push(Befund::fehler(
            zeile,
            format!(
                "{wer} verweist auf {id}, das ist aber kein {typ}, sondern {}",
                o.doc.get_str("typ").unwrap_or("ohne typ")
            ),
        )),
        Ok(None) => b.push(Befund::fehler(
            zeile,
            format!("{wer} verweist auf {id}, das gibt es im Vault nicht"),
        )),
        Err(e) => b.push(Befund::fehler(
            zeile,
            format!("{wer}: {id} ist nicht lesbar: {e}"),
        )),
    }
}

/// Title and Markdown body of a lesson for read-only display (e.g. on a board tile).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LektionInhalt {
    pub id: String,
    pub titel: String,
    pub text: String,
}

/// Strips `{#…}` attributes at the end of Markdown headings inside free text.
fn ueberschriften_ohne_attr(text: &str) -> String {
    text.split('\n')
        .map(|zeile| {
            let trimmed = zeile.trim_start();
            if trimmed.starts_with('#') {
                if let Some((vor, attr)) = zeile.rsplit_once("{#") {
                    if attr.trim_end().ends_with('}') {
                        return vor.trim_end();
                    }
                }
            }
            zeile
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Formats a lesson (frontmatter optional) as readable Markdown without solution/authoring blocks.
pub fn lesetext(raw: &str) -> String {
    let (l, _) = parse(raw);
    let mut teile: Vec<String> = Vec::new();
    let push_bild = |teile: &mut Vec<String>, b: &Bild| {
        if b.verdeckt_ab.is_some() {
            return;
        }
        let img = format!("![]({})", b.pfad.trim());
        let cap = b.text.trim();
        if cap.is_empty() {
            teile.push(img);
        } else {
            teile.push(format!("{img}\n\n{cap}"));
        }
    };

    let einl = ueberschriften_ohne_attr(&l.einleitung);
    if !einl.trim().is_empty() {
        teile.push(einl.trim().to_string());
    }
    for b in &l.einleitung_bilder {
        push_bild(&mut teile, b);
    }

    for s in &l.schritte {
        teile.push(format!("## {}", s.titel));
        let erklaerung = ueberschriften_ohne_attr(&s.erklaerung);
        if !erklaerung.trim().is_empty() {
            teile.push(erklaerung.trim().to_string());
        }
        for b in &s.bilder {
            push_bild(&mut teile, b);
        }
        if let Some(f) = &s.frage {
            let mut fteile = Vec::new();
            if !f.text.trim().is_empty() {
                fteile.push(f.text.trim().to_string());
            }
            if let Antwort::Auswahl(opts) = &f.antwort {
                let liste = opts
                    .iter()
                    .map(|o| format!("- {}", o.text))
                    .collect::<Vec<_>>()
                    .join("\n");
                if !liste.is_empty() {
                    fteile.push(liste);
                }
            }
            if !fteile.is_empty() {
                teile.push(fteile.join("\n\n"));
            }
        }
        if let Some(k) = &s.kernaussage {
            if !k.trim().is_empty() {
                teile.push(k.trim().to_string());
            }
        }
    }

    teile.join("\n\n")
}

/// Returns title and prepared Markdown body of lesson `id`; refuses missing IDs and lessons of a
/// held-back exam so their text never leaves the core.
pub fn lesen(vault: &Vault, id: &str) -> Result<LektionInhalt> {
    let fehlt = || Error::Rejected(format!("Keine Lektion mit der ID „{id}“."));
    let lid: Id = id.trim().parse().map_err(|_| fehlt())?;
    let objekt = objekte::find(vault, lid)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Lektion.as_str()))
        .ok_or_else(fehlt)?;
    if crate::steuerung::ist_zurueckgehalten(vault, lid)? {
        return Err(Error::Rejected(
            "Die Lektion gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt.".into(),
        ));
    }
    Ok(LektionInhalt {
        id: lid.to_string(),
        titel: objekt.titel().to_string(),
        text: lesetext(&objekt.doc.body),
    })
}

/// Returns title and prepared Markdown body of a lesson file in a Datei-Vault (`datei.art == lektion`);
/// refuses files without a valid lesson header and lessons of a held-back exam.
pub fn lesen_datei(v: &Vault, vault: Id, datei: Id) -> Result<LektionInhalt> {
    let raw = crate::dateien::text_lesen(v, vault, datei)?;
    let doc = crate::frontmatter::parse(&raw)
        .map_err(|m| Error::Rejected(format!("Ungültiger Lektions-Kopf: {m}")))?;
    if doc.get_str("typ") != Some(Typ::Lektion.as_str()) {
        return Err(Error::Rejected(
            "Lektions-Kopf braucht `typ: lektion`.".into(),
        ));
    }
    let Some(lid) = doc.id() else {
        return Err(Error::Rejected("Lektions-Kopf ohne gültige `id`.".into()));
    };
    let Some(titel) = doc
        .get_str("titel")
        .map(str::trim)
        .filter(|t| !t.is_empty())
    else {
        return Err(Error::Rejected("Lektions-Kopf ohne `titel`.".into()));
    };
    if crate::steuerung::ist_zurueckgehalten(v, lid)? {
        return Err(Error::Rejected(
            "Die Lektion gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt.".into(),
        ));
    }
    Ok(LektionInhalt {
        id: lid.to_string(),
        titel: titel.to_string(),
        text: lesetext(&raw),
    })
}

#[cfg(test)]
mod tests;
