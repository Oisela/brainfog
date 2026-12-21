//! Suggestions and comments on a note: what an AI over the bridge proposes, what the learner
//! decides. The note itself never changes here, except through [`annehmen_gespeichert`], and
//! only after the learner's click; see `docs/format/notiz-vorschlaege.md`.
//!
//! - Everything is an event in `notizen-vorschlaege/` (logs per device and month, FORMAT.md rule 6):
//!   the AI on the server and the learner on the laptop never write the same file, so a sync
//!   cannot conflict. Which suggestions are open, taken or refused is computed, never stored.
//! - A suggestion points at its place by the exact text it replaces (`anker`), with a little text
//!   before and after when that text occurs more than once. Positions would go stale with the
//!   first keystroke; a text that is still there exactly once is still the same place.
//! - Taking several at once works on the text they were made for: each anchor is found in that
//!   text, overlapping ones are left for later. Taking them one by one finds the others anew.

use std::collections::BTreeMap;
use std::ops::Range;
use std::path::PathBuf;

use chrono::{Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::notizen::{self, NotizGespeichert};
use crate::{Id, Vault};

/// The folder of the events, relative to the vault root.
pub const ORDNER: &str = "notizen-vorschlaege";
/// More in one call would be a rewrite, which is what `notiz_schreiben` is for.
pub const MAX_JE_AUFRUF: usize = 50;
/// Shorter anchors are almost never unique and say nothing to the learner.
pub const MIN_ANKER: usize = 3;
pub const MAX_ANKER: usize = 2000;
/// `davor` and `danach` only tell equal places apart; a sentence is plenty.
pub const MAX_KONTEXT: usize = 200;
pub const MAX_ERSATZ: usize = 8000;
/// A reason, a comment or an answer.
pub const MAX_TEXT: usize = 2000;
/// Who wrote: the learner in the app.
pub const VON_NUTZER: &str = "nutzer";
/// Who wrote: an AI over the MCP bridge.
pub const VON_MCP: &str = "mcp";
/// Who wrote: the tutor of the app, through the same tools as the bridge.
pub const VON_TUTOR: &str = "tutor";
/// The device of a vault without a name, as in the bridge's trail.
const OHNE_GERAET: &str = "unbekannt";
const MAX_CLIENT: usize = 64;

const ART_VORSCHLAG: &str = "vorschlag";
const ART_KOMMENTAR: &str = "kommentar";
const ART_ANTWORT: &str = "antwort";
const ART_ANGENOMMEN: &str = "angenommen";
const ART_ABGELEHNT: &str = "abgelehnt";
const ART_ERLEDIGT: &str = "erledigt";
const ART_ZURUECK: &str = "zurueckgenommen";

/// What kind of change a suggestion is; only for the learner's eye.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagSorte.ts", rename = "VorschlagSorte")
)]
#[serde(rename_all = "snake_case")]
pub enum Sorte {
    Korrektur,
    Stil,
    Inhalt,
    Frage,
}

impl Sorte {
    pub const ALLE: [Sorte; 4] = [Sorte::Korrektur, Sorte::Stil, Sorte::Inhalt, Sorte::Frage];

    pub fn as_str(self) -> &'static str {
        match self {
            Sorte::Korrektur => "korrektur",
            Sorte::Stil => "stil",
            Sorte::Inhalt => "inhalt",
            Sorte::Frage => "frage",
        }
    }

    pub fn aus_text(s: &str) -> Option<Sorte> {
        let s = s.trim().to_lowercase();
        Sorte::ALLE.into_iter().find(|x| x.as_str() == s)
    }
}

/// The place a suggestion or comment is about: the exact text, and when that occurs more than
/// once, the characters directly before or after it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagAnker.ts", rename = "VorschlagAnker")
)]
pub struct Anker {
    pub text: String,
    #[serde(default)]
    pub davor: String,
    #[serde(default)]
    pub danach: String,
}

impl Anker {
    pub fn neu(text: &str, davor: Option<&str>, danach: Option<&str>) -> Anker {
        let lf = |s: &str| s.replace("\r\n", "\n");
        Anker {
            text: lf(text),
            davor: davor.map(lf).unwrap_or_default(),
            danach: danach.map(lf).unwrap_or_default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagStatus.ts", rename = "VorschlagStatus")
)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Offen,
    Angenommen,
    Abgelehnt,
    /// A comment the learner is done with.
    Erledigt,
    /// Open, but its text is no longer in the note exactly once: it cannot be taken any more.
    Veraltet,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagArt.ts", rename = "VorschlagArt")
)]
#[serde(rename_all = "snake_case")]
pub enum Eintragsart {
    /// Replaces its anchor with `ersatz` once the learner takes it.
    Vorschlag,
    /// Only a remark, with or without a place.
    Kommentar,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagAntwort.ts", rename = "VorschlagAntwort")
)]
pub struct Antwort {
    /// `nutzer` or `mcp`.
    pub von: String,
    pub text: String,
    pub am: String,
}

/// Where an anchor stands in the text it was looked for in. `von` and `bis` count UTF-16 code
/// units, as JavaScript and CodeMirror do; `zeile` starts at 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagStelle.ts", rename = "VorschlagStelle")
)]
pub struct Stelle {
    pub von: u32,
    pub bis: u32,
    pub zeile: u32,
}

/// One suggestion or comment with its computed state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagEintrag.ts", rename = "VorschlagEintrag")
)]
pub struct Eintrag {
    pub id: Id,
    pub art: Eintragsart,
    /// Only for a suggestion.
    pub sorte: Option<Sorte>,
    /// A comment may be about the whole note.
    pub anker: Option<Anker>,
    /// Only for a suggestion; empty deletes the anchor.
    pub ersatz: Option<String>,
    /// The reason of a suggestion, the text of a comment.
    pub text: String,
    pub von: String,
    /// What the writing client called itself, if it said.
    pub client: Option<String>,
    pub am: String,
    /// The state of the note text it was made for (as in `NotizSeite`).
    pub stand: Option<String>,
    pub status: Status,
    pub entschieden_am: Option<String>,
    /// Where the anchor stands now; only while it is open and found exactly once.
    pub stelle: Option<Stelle>,
    pub antworten: Vec<Antwort>,
}

impl Eintrag {
    pub fn ist_offen(&self) -> bool {
        self.status == Status::Offen
    }
}

/// What a suggestion or comment belongs to: either a note in `notizen/` (by ULID) or any `.md`
/// file (e.g. in a Datei-Vault, by normalized relative path). Events stay in `notizen-vorschlaege/`
/// without touching the `.md` file itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ziel {
    Notiz(Id),
    Datei(String),
}

/// Normalizes a relative `.md` path (`\` -> `/`, strips `./`, rejects absolute paths,
/// Windows drive prefixes, `..`, and `\0`).
pub fn pfad_normieren(pfad: &str) -> Result<String> {
    let getrimmt = pfad.trim();
    if getrimmt.is_empty() || getrimmt.contains('\0') {
        return Err(Error::Rejected(format!("Ungültiger Dateipfad: {pfad}")));
    }
    let roh = getrimmt.replace('\\', "/");
    if roh.starts_with('/')
        || std::path::Path::new(getrimmt).components().any(|c| {
            matches!(
                c,
                std::path::Component::Prefix(_)
                    | std::path::Component::RootDir
                    | std::path::Component::ParentDir
            )
        })
    {
        return Err(Error::Rejected(format!("Ungültiger Dateipfad: {pfad}")));
    }
    let mut teile = Vec::new();
    for seg in roh.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || (teile.is_empty() && seg.contains(':')) {
            return Err(Error::Rejected(format!("Ungültiger Dateipfad: {pfad}")));
        }
        teile.push(seg);
    }
    let norm = teile.join("/");
    if norm.is_empty() || !norm.to_ascii_lowercase().ends_with(".md") {
        return Err(Error::Rejected(format!("Kein gültiger .md-Pfad: {pfad}")));
    }
    Ok(norm)
}

impl Ziel {
    pub fn datei(pfad: &str) -> Result<Self> {
        Ok(Ziel::Datei(pfad_normieren(pfad)?))
    }

    /// Parses either a note ULID or a normalized `.md` file path.
    pub fn aus_schluessel(s: &str) -> Result<Self> {
        let t = s.trim();
        if let Ok(id) = t.parse::<Id>() {
            return Ok(Ziel::Notiz(id));
        }
        Self::datei(t)
    }

    pub fn schluessel(&self) -> String {
        match self {
            Ziel::Notiz(id) => id.to_string(),
            Ziel::Datei(pfad) => pfad.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorschlagListe.ts"))]
pub struct VorschlagListe {
    /// Note ULID or normalized `.md` file path.
    pub notiz: String,
    /// The state of the text the list was computed for.
    pub stand: String,
    /// Oldest first.
    pub eintraege: Vec<Eintrag>,
    /// Open suggestions and comments that can still be acted on.
    pub offen: u32,
    /// Lines of the log that could not be read (a torn last line after a crash).
    pub unlesbar: u32,
}

/// One change for the editor: replace `von..bis` (UTF-16, in the text that was given) by `ersatz`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "VorschlagErsetzung.ts",
        rename = "VorschlagErsetzung"
    )
)]
pub struct Ersetzung {
    pub id: Id,
    pub von: u32,
    pub bis: u32,
    pub ersatz: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "VorschlagUebersprungen.ts",
        rename = "VorschlagUebersprungen"
    )
)]
pub struct Uebersprungen {
    pub id: Id,
    pub grund: String,
}

/// What taking suggestions does to a text. The changes refer to the text before, all at once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorschlagAnnahme.ts", rename = "VorschlagAnnahme")
)]
pub struct Annahme {
    pub ersetzungen: Vec<Ersetzung>,
    pub uebersprungen: Vec<Uebersprungen>,
    /// The text with all `ersetzungen` applied.
    pub text: String,
}

/// [`annehmen_gespeichert`]: the decision is logged only if the note was written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AnnahmeGespeichert {
    pub annahme: Annahme,
    pub gespeichert: NotizGespeichert,
}

/// A suggestion as it comes in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeuerVorschlag {
    pub anker: Anker,
    pub ersatz: String,
    pub grund: String,
    pub sorte: Sorte,
}

/// A comment as it comes in; without anchor it is about the whole note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeuerKommentar {
    pub anker: Option<Anker>,
    pub text: String,
}

/// What the learner decides about one entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Entscheidung {
    /// A suggestion is refused, a comment is done.
    Ablehnen,
    /// Back to open: after taking (the editor reverts the text) or refusing by mistake.
    Zuruecknehmen,
}

/// Where the events of one write went. They stay there: a log is never cut (`docs/FORMAT.md`, rule 6).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Angehaengt {
    pub datei: PathBuf,
    /// Relative to the vault, with `/`.
    pub pfad: String,
    /// The new suggestions or comments, if the write made any.
    pub ids: Vec<Id>,
}

/// Why an anchor or a suggestion does not work. The text says what to do instead, it goes to
/// the AI unchanged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Problem {
    AnkerLeer,
    AnkerZuKurz,
    AnkerZuLang,
    KontextZuLang,
    /// Not in the note at all; `formel` when the anchor holds formula characters.
    AnkerFehlt {
        formel: bool,
    },
    /// The text is there, but not with this `davor` or `danach`.
    KontextPasstNicht {
        ohne_kontext: usize,
    },
    AnkerMehrfach(usize),
    ErsatzGleich,
    ErsatzZuLang,
    /// Anchor and replacement differ in the parity of `$`: the replacement would open or close a
    /// formula that the anchor does not.
    FormelOffen,
    GrundFehlt,
    /// A comment or an answer without text.
    TextLeer,
    TextZuLang,
    /// Its place overlaps that of suggestion number (1-based) in the same call.
    Ueberlappt(usize),
}

impl std::fmt::Display for Problem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Problem::AnkerLeer => write!(f, "`anker` ist leer. Gib den genauen Originaltext an, den der Vorschlag ersetzt."),
            Problem::AnkerZuKurz => write!(f, "`anker` ist kürzer als {MIN_ANKER} Zeichen. Nimm das ganze Wort oder die Wortgruppe, in der sich etwas ändert."),
            Problem::AnkerZuLang => write!(f, "`anker` ist länger als {MAX_ANKER} Zeichen. Teile die Änderung in kleinere Vorschläge."),
            Problem::KontextZuLang => write!(f, "`davor` oder `danach` ist länger als {MAX_KONTEXT} Zeichen. Ein paar Wörter genügen, um gleiche Stellen zu unterscheiden."),
            Problem::AnkerFehlt { formel: false } => write!(f, "`anker` kommt in der Notiz nicht vor. Übernimm ihn Zeichen für Zeichen aus dem Text von `lies` oder `notiz_vorschlaege`, mit denselben Leerzeichen, Zeilenumbrüchen und Satzzeichen."),
            Problem::AnkerFehlt { formel: true } => write!(f, "`anker` kommt in der Notiz nicht vor. Formeln stehen im Quelltext mit `$`, Backslashes und Leerzeichen genau so, wie `lies` sie zeigt, nicht in der gerenderten Form; kopiere sie von dort."),
            Problem::KontextPasstNicht { ohne_kontext } => write!(f, "`anker` kommt {ohne_kontext}-mal vor, aber nie mit diesem `davor`/`danach`. Sie müssen direkt an den Anker grenzen, ohne Lücke."),
            Problem::AnkerMehrfach(n) => write!(f, "`anker` kommt {n}-mal vor. Gib `davor` oder `danach` an (die Zeichen direkt vor oder nach dem Anker) oder nimm einen längeren Anker, bis er genau eine Stelle trifft."),
            Problem::ErsatzGleich => write!(f, "`ersatz` ist gleich dem `anker`, der Vorschlag ändert nichts. Für eine Anmerkung ohne Änderung gibt es `notiz_kommentieren`."),
            Problem::ErsatzZuLang => write!(f, "`ersatz` ist länger als {MAX_ERSATZ} Zeichen. Teile die Änderung in kleinere Vorschläge."),
            Problem::FormelOffen => write!(f, "`ersatz` öffnet oder schließt eine Formel, die der `anker` nicht öffnet oder schließt (ungleich viele `$`). Nimm die ganze Formel samt `$` in den Anker oder lass die `$` in beiden weg."),
            Problem::GrundFehlt => write!(f, "`grund` fehlt. Sag in einem Satz, warum du es anders machen würdest; das liest der Nutzer beim Entscheiden."),
            Problem::TextLeer => write!(f, "`text` ist leer. Schreib die Anmerkung in einem oder wenigen Sätzen."),
            Problem::TextZuLang => write!(f, "Der Text ist länger als {MAX_TEXT} Zeichen. Fasse dich kürzer oder teile ihn auf."),
            Problem::Ueberlappt(nr) => write!(f, "Die Stelle überschneidet sich mit Vorschlag {nr} in diesem Aufruf. Fasse beide zu einem Vorschlag zusammen."),
        }
    }
}

/// One finding about suggestion `nr` (1-based) of a call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Befund {
    pub nr: usize,
    pub problem: Problem,
}

/// Where an anchor stands in a text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fund {
    Genau(Range<usize>),
    Keiner,
    /// The text is there `n` times, but none of them has this context.
    KontextPasstNicht(usize),
    Mehrere(usize),
}

/// Every place of `anker.text` in `text`, overlapping ones too: in "aaa" the anchor "aa" is
/// there twice, and that has to count as ambiguous.
fn alle_stellen(text: &str, nadel: &str) -> Vec<usize> {
    let mut stellen = Vec::new();
    if nadel.is_empty() {
        return stellen;
    }
    let mut ab = 0;
    while let Some(i) = text[ab..].find(nadel) {
        let p = ab + i;
        stellen.push(p);
        // On to the next character, not past the match.
        ab = p + text[p..].chars().next().map_or(1, char::len_utf8);
    }
    stellen
}

/// The one place of `anker` in `text`, or why there is none.
pub fn finde(text: &str, anker: &Anker) -> Fund {
    let stellen = alle_stellen(text, &anker.text);
    if stellen.is_empty() {
        return Fund::Keiner;
    }
    let passend: Vec<usize> = stellen
        .iter()
        .copied()
        .filter(|&p| {
            text[..p].ends_with(anker.davor.as_str())
                && text[p + anker.text.len()..].starts_with(anker.danach.as_str())
        })
        .collect();
    match passend.as_slice() {
        [p] => Fund::Genau(*p..*p + anker.text.len()),
        [] => Fund::KontextPasstNicht(stellen.len()),
        viele => Fund::Mehrere(viele.len()),
    }
}

/// The checks of an anchor on its own and in `text`; the place if it is fine.
pub fn anker_pruefen(text: &str, anker: &Anker) -> std::result::Result<Range<usize>, Problem> {
    let zeichen = anker.text.chars().count();
    if anker.text.trim().is_empty() {
        return Err(Problem::AnkerLeer);
    }
    if zeichen < MIN_ANKER {
        return Err(Problem::AnkerZuKurz);
    }
    if zeichen > MAX_ANKER {
        return Err(Problem::AnkerZuLang);
    }
    if anker.davor.chars().count() > MAX_KONTEXT || anker.danach.chars().count() > MAX_KONTEXT {
        return Err(Problem::KontextZuLang);
    }
    match finde(text, anker) {
        Fund::Genau(r) => Ok(r),
        Fund::Keiner => Err(Problem::AnkerFehlt {
            formel: anker.text.contains(['$', '\\']),
        }),
        Fund::KontextPasstNicht(n) => Err(Problem::KontextPasstNicht { ohne_kontext: n }),
        Fund::Mehrere(n) => Err(Problem::AnkerMehrfach(n)),
    }
}

/// `$` that open or close a formula: not escaped, not inside inline code. Parity is enough to
/// tell whether a replacement leaves a formula open.
fn dollar_zahl(text: &str) -> usize {
    let mut n = 0;
    let mut code = false;
    let mut vorher = '\0';
    for c in text.chars() {
        match c {
            '`' => code = !code,
            '$' if !code && vorher != '\\' => n += 1,
            _ => {}
        }
        vorher = c;
    }
    n
}

fn text_problem(text: &str) -> Option<Problem> {
    if text.trim().is_empty() {
        Some(Problem::GrundFehlt)
    } else if text.chars().count() > MAX_TEXT {
        Some(Problem::TextZuLang)
    } else {
        None
    }
}

/// Checks suggestions against the text of the note. Empty means all of them fit, each at exactly
/// one place, none overlapping another of the same call.
pub fn vorschlaege_pruefen(text: &str, neu: &[NeuerVorschlag]) -> Vec<Befund> {
    let mut befunde = Vec::new();
    let mut stellen: Vec<(usize, Range<usize>)> = Vec::new();
    for (i, v) in neu.iter().enumerate() {
        let nr = i + 1;
        let mut melde = |problem| befunde.push(Befund { nr, problem });
        if let Some(p) = text_problem(&v.grund) {
            melde(p);
        }
        if v.ersatz.chars().count() > MAX_ERSATZ {
            melde(Problem::ErsatzZuLang);
        }
        if v.ersatz == v.anker.text {
            melde(Problem::ErsatzGleich);
        } else if dollar_zahl(&v.ersatz) % 2 != dollar_zahl(&v.anker.text) % 2 {
            melde(Problem::FormelOffen);
        }
        match anker_pruefen(text, &v.anker) {
            Ok(r) => {
                // Touching is fine (`a|b`), sharing a character is not.
                if let Some((j, _)) = stellen
                    .iter()
                    .find(|(_, s)| s.start < r.end && r.start < s.end)
                {
                    melde(Problem::Ueberlappt(*j));
                }
                stellen.push((nr, r));
            }
            Err(p) => melde(p),
        }
    }
    befunde
}

/// How many characters a replacement keeps from its anchor at the start and the end. A
/// suggestion that keeps most of a long anchor changes less than it shows, which makes it hard
/// to see what it is about; the bridge says so.
pub fn unveraendert(anker: &str, ersatz: &str) -> usize {
    let a: Vec<char> = anker.chars().collect();
    let e: Vec<char> = ersatz.chars().collect();
    let vorne = a.iter().zip(&e).take_while(|(x, y)| x == y).count();
    let rest = a.len().min(e.len()) - vorne;
    let hinten = a
        .iter()
        .rev()
        .zip(e.iter().rev())
        .take(rest)
        .take_while(|(x, y)| x == y)
        .count();
    vorne + hinten
}

/// Checks a comment against the text of the note.
pub fn kommentar_pruefen(text: &str, k: &NeuerKommentar) -> Vec<Problem> {
    let mut probleme = Vec::new();
    match text_problem(&k.text) {
        // A comment has no reason, its text is the point.
        Some(Problem::GrundFehlt) => probleme.push(Problem::TextLeer),
        Some(p) => probleme.push(p),
        None => {}
    }
    if let Some(a) = &k.anker {
        if let Err(p) = anker_pruefen(text, a) {
            probleme.push(p);
        }
    }
    probleme
}

fn utf16(text: &str, byte: usize) -> u32 {
    text[..byte].encode_utf16().count() as u32
}

fn stelle_von(text: &str, r: &Range<usize>) -> Stelle {
    Stelle {
        von: utf16(text, r.start),
        bis: utf16(text, r.end),
        zeile: text[..r.start].matches('\n').count() as u32 + 1,
    }
}

fn jetzt() -> String {
    Local::now()
        .fixed_offset()
        .to_rfc3339_opts(SecondsFormat::Millis, false)
}

fn geraet(vault: &Vault) -> Result<String> {
    Ok(vault.device()?.unwrap_or_else(|| OHNE_GERAET.into()))
}

fn client_name(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_control())
        .take(MAX_CLIENT)
        .collect()
}

fn s(v: &Map<String, Value>, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string)
}

fn id_von(v: &Map<String, Value>, key: &str) -> Option<Id> {
    v.get(key)?.as_str()?.parse().ok()
}

/// The events of one note or `.md` file, in time order, and how many lines could not be read.
fn ereignisse_fuer(vault: &Vault, ziel: &Ziel) -> Result<(Vec<Event>, u32)> {
    let gelesen = log::read_shared(&vault.path(ORDNER))?;
    let eigene = gelesen
        .events
        .iter()
        .filter(|e| match ziel {
            Ziel::Notiz(notiz) => id_von(e, "notiz") == Some(*notiz),
            Ziel::Datei(pfad) => s(e, "datei").as_deref() == Some(pfad.as_str()),
        })
        .cloned()
        .collect();
    Ok((eigene, gelesen.skipped.len() as u32))
}

fn ereignisse(vault: &Vault, notiz: Id) -> Result<(Vec<Event>, u32)> {
    ereignisse_fuer(vault, &Ziel::Notiz(notiz))
}

fn anker_aus(v: &Map<String, Value>) -> Option<Anker> {
    serde_json::from_value::<Anker>(v.get("anker")?.clone())
        .ok()
        .filter(|a| !a.text.is_empty())
}

/// All entries of a note with their state, computed from the events and the current `text`.
fn eintraege(events: &[Event], text: &str) -> Vec<Eintrag> {
    let mut alle: BTreeMap<Id, Eintrag> = BTreeMap::new();
    // In the order they were written: IDs made in the same millisecond do not sort by time.
    let mut reihe: Vec<Id> = Vec::new();
    // Entries first: across devices, a decision can carry the same second as its suggestion and
    // sort before it.
    for e in events {
        let art = match e.get("art").and_then(Value::as_str) {
            Some(ART_VORSCHLAG) => Eintragsart::Vorschlag,
            Some(ART_KOMMENTAR) => Eintragsart::Kommentar,
            _ => continue,
        };
        let Some(id) = id_von(e, "id") else { continue };
        let anker = anker_aus(e);
        let (text, ersatz, sorte) = match art {
            Eintragsart::Vorschlag => {
                // A suggestion without its place or replacement cannot be shown or taken.
                let Some(ersatz) = s(e, "ersatz").filter(|_| anker.is_some()) else {
                    continue;
                };
                (
                    s(e, "grund").unwrap_or_default(),
                    Some(ersatz),
                    Some(
                        s(e, "sorte")
                            .and_then(|x| Sorte::aus_text(&x))
                            .unwrap_or(Sorte::Korrektur),
                    ),
                )
            }
            Eintragsart::Kommentar => (s(e, "text").unwrap_or_default(), None, None),
        };
        if alle.contains_key(&id) {
            continue;
        }
        reihe.push(id);
        alle.insert(
            id,
            Eintrag {
                id,
                art,
                sorte,
                anker,
                ersatz,
                text,
                von: s(e, "von").unwrap_or_else(|| VON_MCP.into()),
                client: s(e, "client"),
                am: s(e, "t").unwrap_or_default(),
                stand: s(e, "stand"),
                status: Status::Offen,
                entschieden_am: None,
                stelle: None,
                antworten: Vec::new(),
            },
        );
    }
    for e in events {
        let Some(zu) = id_von(e, "zu") else { continue };
        let Some(eintrag) = alle.get_mut(&zu) else {
            continue;
        };
        let am = s(e, "t");
        let vorschlag = eintrag.art == Eintragsart::Vorschlag;
        match e.get("art").and_then(Value::as_str) {
            Some(ART_ANTWORT) => {
                if let Some(text) = s(e, "text") {
                    eintrag.antworten.push(Antwort {
                        von: s(e, "von").unwrap_or_else(|| VON_NUTZER.into()),
                        text,
                        am: am.unwrap_or_default(),
                    });
                }
            }
            Some(ART_ANGENOMMEN) if vorschlag => {
                eintrag.status = Status::Angenommen;
                eintrag.entschieden_am = am;
            }
            Some(ART_ABGELEHNT) if vorschlag => {
                eintrag.status = Status::Abgelehnt;
                eintrag.entschieden_am = am;
            }
            Some(ART_ERLEDIGT) if !vorschlag => {
                eintrag.status = Status::Erledigt;
                eintrag.entschieden_am = am;
            }
            Some(ART_ZURUECK) => {
                eintrag.status = Status::Offen;
                eintrag.entschieden_am = None;
            }
            _ => {}
        }
    }
    let mut liste: Vec<Eintrag> = reihe.iter().filter_map(|id| alle.remove(id)).collect();
    for e in &mut liste {
        if e.status != Status::Offen {
            continue;
        }
        if let Some(a) = &e.anker {
            match finde(text, a) {
                Fund::Genau(r) => e.stelle = Some(stelle_von(text, &r)),
                _ => e.status = Status::Veraltet,
            }
        }
    }
    liste
}

/// The text of the note as the editor would have it, with its state.
fn notiz_text(vault: &Vault, notiz: Id) -> Result<(String, String)> {
    let seite = notizen::lesen(vault, notiz)?;
    Ok((seite.text, seite.stand))
}

fn stand_von(text: &str) -> String {
    notizen::stand_von(text)
}

fn ziel_text(vault: &Vault, ziel: &Ziel, text: Option<&str>) -> Result<(String, String)> {
    if let Some(t) = text {
        let t = t.replace("\r\n", "\n");
        let stand = stand_von(&t);
        return Ok((t, stand));
    }
    match ziel {
        Ziel::Notiz(notiz) => notiz_text(vault, *notiz),
        Ziel::Datei(pfad) => {
            let norm = pfad_normieren(pfad)?;
            let gelesen = crate::lesen::read(vault, &norm).map_err(|_| {
                Error::Rejected(format!(
                    "Text für Datei {norm} nicht verfügbar; bitte Editor-Text mitgeben."
                ))
            })?;
            let t = gelesen.inhalt.replace("\r\n", "\n");
            let stand = stand_von(&t);
            Ok((t, stand))
        }
    }
}

/// All suggestions and comments of a note or `.md` file. `text` is the text to place them in,
/// the editor's when it is open; without it the file's text counts.
pub fn liste_fuer(vault: &Vault, ziel: &Ziel, text: Option<&str>) -> Result<VorschlagListe> {
    let (text, stand) = ziel_text(vault, ziel, text)?;
    let (events, unlesbar) = ereignisse_fuer(vault, ziel)?;
    let eintraege = eintraege(&events, &text);
    let offen = eintraege.iter().filter(|e| e.ist_offen()).count() as u32;
    Ok(VorschlagListe {
        notiz: ziel.schluessel(),
        stand,
        eintraege,
        offen,
        unlesbar,
    })
}

/// All suggestions and comments of a note. `text` is the text to place them in, the editor's
/// when it is open; without it the text of the file counts.
pub fn liste(vault: &Vault, notiz: Id, text: Option<&str>) -> Result<VorschlagListe> {
    liste_fuer(vault, &Ziel::Notiz(notiz), text)
}

/// Appends events to this device's file of the month, all with the same time. A crash between
/// two of them leaves the first ones; each line stands on its own.
fn anhaengen(vault: &Vault, events: Vec<Event>, ids: Vec<Id>) -> Result<Angehaengt> {
    let dir = vault.path(ORDNER);
    let geraet = geraet(vault)?;
    let t = jetzt();
    let zeit = chrono::DateTime::parse_from_rfc3339(&t)
        .map_err(|e| Error::InvalidEvent(format!("invalid time {t}: {e}")))?;
    let datei = log::log_file(&dir, &geraet, &zeit);
    for mut e in events {
        e.insert("t".into(), t.clone().into());
        log::append(&dir, &geraet, e)?;
    }
    let pfad = format!(
        "{ORDNER}/{}",
        datei.file_name().unwrap_or_default().to_string_lossy()
    );
    Ok(Angehaengt { datei, pfad, ids })
}

fn ereignis_fuer(art: &str, ziel: &Ziel) -> Event {
    let mut e = Map::new();
    e.insert("art".into(), art.into());
    match ziel {
        Ziel::Notiz(notiz) => {
            e.insert("notiz".into(), notiz.to_string().into());
        }
        Ziel::Datei(pfad) => {
            e.insert("datei".into(), pfad.clone().into());
        }
    }
    e
}

fn ereignis(art: &str, notiz: Id) -> Event {
    ereignis_fuer(art, &Ziel::Notiz(notiz))
}

fn anker_json(a: &Anker) -> Value {
    let mut m = Map::new();
    m.insert("text".into(), a.text.clone().into());
    if !a.davor.is_empty() {
        m.insert("davor".into(), a.davor.clone().into());
    }
    if !a.danach.is_empty() {
        m.insert("danach".into(), a.danach.clone().into());
    }
    Value::Object(m)
}

fn mit_client(e: &mut Event, client: Option<&str>) {
    if let Some(c) = client.map(client_name).filter(|c| !c.is_empty()) {
        e.insert("client".into(), c.into());
    }
}

fn abgelehnt(befunde: impl IntoIterator<Item = String>) -> Error {
    Error::Rejected(befunde.into_iter().collect::<Vec<_>>().join(" "))
}

/// Records new suggestions for a note; the note stays as it is. All or none: one suggestion that
/// does not fit refuses the call.
pub fn vorschlagen(
    vault: &Vault,
    notiz: Id,
    neu: &[NeuerVorschlag],
    von: &str,
    client: Option<&str>,
) -> Result<Angehaengt> {
    if neu.is_empty() || neu.len() > MAX_JE_AUFRUF {
        return Err(Error::Rejected(format!(
            "between 1 and {MAX_JE_AUFRUF} suggestions per call"
        )));
    }
    let (text, stand) = notiz_text(vault, notiz)?;
    let befunde = vorschlaege_pruefen(&text, neu);
    if !befunde.is_empty() {
        return Err(abgelehnt(
            befunde
                .iter()
                .map(|b| format!("Vorschlag {}: {}", b.nr, b.problem)),
        ));
    }
    let mut events = Vec::new();
    let mut ids = Vec::new();
    for v in neu {
        let id = Id::new();
        let mut e = ereignis(ART_VORSCHLAG, notiz);
        e.insert("id".into(), id.to_string().into());
        e.insert("stand".into(), stand.clone().into());
        e.insert("anker".into(), anker_json(&v.anker));
        e.insert("ersatz".into(), v.ersatz.replace("\r\n", "\n").into());
        e.insert("grund".into(), v.grund.trim().into());
        e.insert("sorte".into(), v.sorte.as_str().into());
        e.insert("von".into(), von.into());
        mit_client(&mut e, client);
        events.push(e);
        ids.push(id);
    }
    anhaengen(vault, events, ids)
}

/// Records a comment on a note or `.md` file, about one place or the whole document.
pub fn kommentieren_fuer(
    vault: &Vault,
    ziel: &Ziel,
    text: Option<&str>,
    k: &NeuerKommentar,
    von: &str,
    client: Option<&str>,
) -> Result<Angehaengt> {
    let (doc_text, stand) = ziel_text(vault, ziel, text)?;
    let probleme = kommentar_pruefen(&doc_text, k);
    if !probleme.is_empty() {
        return Err(abgelehnt(probleme.iter().map(ToString::to_string)));
    }
    let id = Id::new();
    let mut e = ereignis_fuer(ART_KOMMENTAR, ziel);
    e.insert("id".into(), id.to_string().into());
    e.insert("stand".into(), stand.into());
    if let Some(a) = &k.anker {
        e.insert("anker".into(), anker_json(a));
    }
    e.insert("text".into(), k.text.trim().into());
    e.insert("von".into(), von.into());
    mit_client(&mut e, client);
    anhaengen(vault, vec![e], vec![id])
}

/// Records a comment on a note, about one place or the whole note.
pub fn kommentieren(
    vault: &Vault,
    notiz: Id,
    k: &NeuerKommentar,
    von: &str,
    client: Option<&str>,
) -> Result<Angehaengt> {
    kommentieren_fuer(vault, &Ziel::Notiz(notiz), None, k, von, client)
}

fn eintrag_von(vault: &Vault, ziel: &Ziel, zu: Id, text: Option<&str>) -> Result<Eintrag> {
    liste_fuer(vault, ziel, text)?
        .eintraege
        .into_iter()
        .find(|e| e.id == zu)
        .ok_or_else(|| {
            Error::Rejected(format!(
                "no suggestion or comment {zu} on note {}",
                ziel.schluessel()
            ))
        })
}

/// An answer in the thread of a suggestion or comment on a note or `.md` file.
pub fn antworten_fuer(
    vault: &Vault,
    ziel: &Ziel,
    zu: Id,
    text: &str,
    von: &str,
) -> Result<Angehaengt> {
    eintrag_von(vault, ziel, zu, Some(""))?;
    match text_problem(text) {
        Some(Problem::GrundFehlt) => return Err(Error::Rejected(Problem::TextLeer.to_string())),
        Some(p) => return Err(Error::Rejected(p.to_string())),
        None => {}
    }
    let mut e = ereignis_fuer(ART_ANTWORT, ziel);
    e.insert("zu".into(), zu.to_string().into());
    e.insert("text".into(), text.trim().into());
    e.insert("von".into(), von.into());
    anhaengen(vault, vec![e], Vec::new())
}

/// An answer in the thread of a suggestion or comment, from the learner or the AI.
pub fn antworten(vault: &Vault, notiz: Id, zu: Id, text: &str, von: &str) -> Result<Angehaengt> {
    antworten_fuer(vault, &Ziel::Notiz(notiz), zu, text, von)
}

/// Refuses a suggestion, closes a comment or opens either again on a note or `.md` file.
pub fn entscheiden_fuer(vault: &Vault, ziel: &Ziel, zu: Id, was: Entscheidung) -> Result<()> {
    // The status without placing: an outdated suggestion can still be refused.
    let e = eintrag_von(vault, ziel, zu, Some(""))?;
    // Refusing what was taken would leave its text in the note while the list says refused;
    // taking it back goes through `Zuruecknehmen` first.
    if was == Entscheidung::Ablehnen && !matches!(e.status, Status::Offen | Status::Veraltet) {
        return Err(Error::Rejected(
            match e.status {
                Status::Angenommen => "Schon angenommen.",
                Status::Abgelehnt => "Schon abgelehnt.",
                _ => "Schon erledigt.",
            }
            .into(),
        ));
    }
    let art = match (was, e.art) {
        (Entscheidung::Ablehnen, Eintragsart::Vorschlag) => ART_ABGELEHNT,
        (Entscheidung::Ablehnen, Eintragsart::Kommentar) => ART_ERLEDIGT,
        (Entscheidung::Zuruecknehmen, _) => ART_ZURUECK,
    };
    let mut ev = ereignis_fuer(art, ziel);
    ev.insert("zu".into(), zu.to_string().into());
    anhaengen(vault, vec![ev], Vec::new()).map(|_| ())
}

/// Refuses a suggestion, closes a comment or opens either again. Taking goes through
/// [`annehmen`], which needs the text.
pub fn entscheiden(vault: &Vault, notiz: Id, zu: Id, was: Entscheidung) -> Result<()> {
    entscheiden_fuer(vault, &Ziel::Notiz(notiz), zu, was)
}

/// The changes of taking `ids` (all open suggestions without) in `text`, nothing recorded.
/// Each anchor is found in `text` as it is; one that overlaps an earlier taken one is skipped.
pub fn annahme_planen(vault: &Vault, notiz: Id, ids: Option<&[Id]>, text: &str) -> Result<Annahme> {
    let text = text.replace("\r\n", "\n");
    let (events, _) = ereignisse(vault, notiz)?;
    let alle = eintraege(&events, &text);
    let gewaehlt: Vec<&Eintrag> = match ids {
        Some(ids) => ids
            .iter()
            .map(|id| {
                alle.iter()
                    .find(|e| e.id == *id)
                    .ok_or_else(|| Error::Rejected(format!("no suggestion {id} on note {notiz}")))
            })
            .collect::<Result<_>>()?,
        None => alle
            .iter()
            .filter(|e| e.art == Eintragsart::Vorschlag && e.ist_offen())
            .collect(),
    };
    let mut uebersprungen = Vec::new();
    let mut nehmen: Vec<(Range<usize>, &Eintrag)> = Vec::new();
    for e in gewaehlt {
        let grund = match (e.art, e.status) {
            (Eintragsart::Kommentar, _) => Some("Ein Kommentar ändert den Text nicht."),
            (_, Status::Angenommen) => Some("Schon angenommen."),
            (_, Status::Abgelehnt) => Some("Schon abgelehnt."),
            (_, Status::Veraltet) => {
                Some("Der Originaltext steht nicht mehr genau einmal in der Notiz.")
            }
            _ => None,
        };
        if let Some(g) = grund {
            uebersprungen.push(Uebersprungen {
                id: e.id,
                grund: g.into(),
            });
            continue;
        }
        let Some(Fund::Genau(r)) = e.anker.as_ref().map(|a| finde(&text, a)) else {
            continue;
        };
        if nehmen
            .iter()
            .any(|(s, _)| s.start < r.end && r.start < s.end)
        {
            uebersprungen.push(Uebersprungen {
                id: e.id,
                grund:
                    "Überschneidet sich mit einem anderen Vorschlag; nach dem Annehmen neu prüfen."
                        .into(),
            });
            continue;
        }
        nehmen.push((r, e));
    }
    nehmen.sort_by_key(|(r, _)| r.start);
    let mut neu = String::with_capacity(text.len());
    let mut ab = 0;
    let mut ersetzungen = Vec::new();
    for (r, e) in &nehmen {
        let ersatz = e.ersatz.clone().unwrap_or_default();
        neu.push_str(&text[ab..r.start]);
        neu.push_str(&ersatz);
        ab = r.end;
        ersetzungen.push(Ersetzung {
            id: e.id,
            von: utf16(&text, r.start),
            bis: utf16(&text, r.end),
            ersatz,
        });
    }
    neu.push_str(&text[ab..]);
    Ok(Annahme {
        ersetzungen,
        uebersprungen,
        text: neu,
    })
}

fn angenommen_vermerken(vault: &Vault, notiz: Id, a: &Annahme) -> Result<()> {
    if a.ersetzungen.is_empty() {
        return Ok(());
    }
    let events = a
        .ersetzungen
        .iter()
        .map(|x| {
            let mut e = ereignis(ART_ANGENOMMEN, notiz);
            e.insert("zu".into(), x.id.to_string().into());
            e
        })
        .collect();
    anhaengen(vault, events, Vec::new()).map(|_| ())
}

/// Takes suggestions in the editor's `text`: records the decision and returns the changes, which
/// the editor applies (one step of its history) and saves the usual way, with its state check.
pub fn annehmen(vault: &Vault, notiz: Id, ids: Option<&[Id]>, text: &str) -> Result<Annahme> {
    let a = annahme_planen(vault, notiz, ids, text)?;
    angenommen_vermerken(vault, notiz, &a)?;
    Ok(a)
}

/// Takes suggestions in the file when no editor holds the note: saved like the editor saves,
/// refused when the text is no longer the one of `stand`. The decision is recorded only after
/// the note was written.
pub fn annehmen_gespeichert(
    vault: &Vault,
    notiz: Id,
    ids: Option<&[Id]>,
    stand: &str,
) -> Result<AnnahmeGespeichert> {
    let (text, jetzt) = notiz_text(vault, notiz)?;
    if jetzt != stand {
        return Ok(AnnahmeGespeichert {
            annahme: Annahme {
                ersetzungen: Vec::new(),
                uebersprungen: Vec::new(),
                text: text.clone(),
            },
            gespeichert: NotizGespeichert::Geaendert { text, stand: jetzt },
        });
    }
    let annahme = annahme_planen(vault, notiz, ids, &text)?;
    if annahme.ersetzungen.is_empty() {
        return Ok(AnnahmeGespeichert {
            annahme,
            gespeichert: NotizGespeichert::Ok {
                stand: jetzt,
                knoten: notizen::lesen(vault, notiz)?.knoten,
            },
        });
    }
    let gespeichert = notizen::speichern(vault, notiz, &annahme.text, stand)?;
    if matches!(gespeichert, NotizGespeichert::Ok { .. }) {
        angenommen_vermerken(vault, notiz, &annahme)?;
    }
    Ok(AnnahmeGespeichert {
        annahme,
        gespeichert,
    })
}

#[cfg(test)]
mod tests;
