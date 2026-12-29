//! The writing coach's text logic (0.8.30, `docs/versionen/v0.8.30.md`): words and sentences of a
//! Markdown text, the fixed rules without AI, merging all marks, the jump target and the word
//! count. The app computes nothing itself; it calls these and only holds the cursor.
//!
//! - Every position here is in UTF-16 code units, like the editor (CodeMirror) and JavaScript
//!   strings. Inside, `text` works on bytes; this module converts at the edge.
//! - Nothing here writes: marks are never stored, the `.md` file never holds one (feature 1).
//! - The behaviour follows the `logic` block of `docs/entwurf/v0.8.30/schreib-coach/index.html`;
//!   its tests are ported to `schreiben/tests.rs`.

pub mod ansicht;
pub mod aufrufe;
pub mod auftrag;
pub mod ereignisse;
pub mod latex_filter;
mod text;
mod wortliste;

pub use auftrag::{Auftrag, AuftragInhalt, AuftragStand, Punkt};
pub use ereignisse::{
    eigene_woerter, eintragen, ueben, zuletzt, Ereignis, PunktStand, PunktUrteil, Stufe, UebWort,
};
pub use latex_filter::{latex_bereinigen, GefiltertesLatex, Segment};
pub use wortliste::{normal, Schreibung, Wortliste};

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// What a mark says. `wort` is spelling (from the word list or the AI), the rest punctuation and
/// grammar (from the fixed rules or the sentence check).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibArt.ts", rename = "SchreibArt")
)]
#[serde(rename_all = "snake_case")]
pub enum Art {
    Wort,
    Komma,
    Zeichen,
    Gross,
    Grammatik,
    Satz,
    /// A clearer wording of a holprig part (stage „Schnell“, SW2); the app puts it in itself.
    Klar,
    /// A remark of „Überdenken“ (feature 5). The core never produces it; the app adds the
    /// remarks to the marks it hands to the jump, so one place decides where the key goes.
    Anmerkung,
}

/// The kinds the page shows, each with its own color and line (features 2 to 5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibKlasse.ts", rename = "SchreibKlasse")
)]
#[serde(rename_all = "snake_case")]
pub enum Klasse {
    Falsch,
    Zeichen,
    Grammatik,
    Anmerkung,
}

impl Art {
    pub fn klasse(self) -> Klasse {
        match self {
            Art::Wort => Klasse::Falsch,
            Art::Komma | Art::Zeichen => Klasse::Zeichen,
            Art::Gross | Art::Grammatik | Art::Satz | Art::Klar => Klasse::Grammatik,
            Art::Anmerkung => Klasse::Anmerkung,
        }
    }
}

/// A word to check, with its place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibWort.ts", rename = "SchreibWort")
)]
pub struct Word {
    pub word: String,
    pub start: u32,
    pub end: u32,
}

/// A sentence with its place. `done`: finished, so it may be checked; `prev` is the sentence
/// before, as context for the AI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibSatz.ts", rename = "SchreibSatz")
)]
pub struct Sentence {
    pub start: u32,
    pub end: u32,
    pub text: String,
    pub done: bool,
    pub prev: String,
}

/// An accepted finding of the sentence check, kept per sentence text. `at` and `len` count in
/// the sentence, so the finding holds while text before it changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibBefund.ts", rename = "SchreibBefund")
)]
pub struct Finding {
    pub at: u32,
    pub len: u32,
    pub word: String,
    pub art: Art,
    pub frage: String,
    pub right: String,
    /// A word in the wrong place (0.8.31, SW1): UTF-16 in the sentence, the end of the word it
    /// goes behind. Only the app moves it, and only on his yes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nach: Option<u32>,
}

/// A mark in the text: the spot, what it is, and the solution (shown only after a miss).
/// `frage` is empty for spelling.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibMarke.ts", rename = "SchreibMarke")
)]
pub struct Mark {
    pub start: u32,
    pub end: u32,
    pub word: String,
    pub art: Art,
    pub frage: String,
    pub right: String,
    /// A word that should move: UTF-16 in the text, the end of the word it goes behind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nach: Option<u32>,
}

/// The word count of the coach line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibZaehlung.ts", rename = "SchreibZaehlung")
)]
pub struct Count {
    pub words: u32,
    /// Without a section headed „Literaturverzeichnis“, „Literatur“, „Quellen“, „References“ or
    /// „Bibliography“ (feature 6: „ohne Literaturverzeichnis“).
    pub without_references: u32,
}

/// Verdicts of the word check: spelling -> right spelling, equal when correct. A word without an
/// entry is not checked yet.
pub type Verdicts = HashMap<String, String>;
/// Accepted sentence findings by sentence text. A changed sentence has no entry, so its marks
/// are gone at once.
pub type Findings = HashMap<String, Vec<Finding>>;

/// Byte <-> UTF-16 offsets of one text, at every char boundary.
struct Units(Vec<(usize, u32)>);

impl Units {
    fn new(t: &str) -> Self {
        let mut v = Vec::with_capacity(t.len() + 1);
        let mut u = 0u32;
        for (b, c) in t.char_indices() {
            v.push((b, u));
            u += c.len_utf16() as u32;
        }
        v.push((t.len(), u));
        Units(v)
    }

    fn u16(&self, byte: usize) -> u32 {
        match self.0.binary_search_by_key(&byte, |x| x.0) {
            Ok(i) | Err(i) => self.0[i.min(self.0.len() - 1)].1,
        }
    }

    /// A position inside a surrogate pair rounds up to the next char.
    fn byte(&self, u: u32) -> usize {
        match self.0.binary_search_by_key(&u, |x| x.1) {
            Ok(i) | Err(i) => self.0[i.min(self.0.len() - 1)].0,
        }
    }
}

/// The words to check: no digits, at least two letters, nothing in formulas, code or links.
pub fn words(text: &str) -> Vec<Word> {
    let u = Units::new(text);
    text::words(text)
        .into_iter()
        .map(|w| Word {
            start: u.u16(w.start),
            end: u.u16(w.end),
            word: w.word,
        })
        .collect()
}

/// Sentences of the text. `cursor` None: after the pause the wiring passes no cursor, so the
/// last sentence counts as done if `idle`.
pub fn sentences(text: &str, cursor: Option<u32>, idle: bool) -> Vec<Sentence> {
    let u = Units::new(text);
    text::sentences(text, cursor.map(|c| u.byte(c)), idle)
        .into_iter()
        .map(|s| Sentence {
            start: u.u16(s.start),
            end: u.u16(s.end),
            text: s.text,
            done: s.done,
            prev: s.prev,
        })
        .collect()
}

fn at_cursor(w: &text::W, pos: Option<usize>) -> bool {
    pos.is_some_and(|p| p >= w.start && p <= w.end)
}

/// Spellings still to ask, each once; the word at the cursor waits until it is finished.
pub fn pending_words(text: &str, verdicts: &Verdicts, cursor: Option<u32>) -> Vec<String> {
    let pos = cursor.map(|c| Units::new(text).byte(c));
    let mut out: Vec<String> = Vec::new();
    for w in text::words(text) {
        if !verdicts.contains_key(&w.word) && !at_cursor(&w, pos) && !out.contains(&w.word) {
            out.push(w.word);
        }
    }
    out
}

/// The sentences the AI reads now (stage „Sätze“): finished, never asked before (`findings` has no
/// entry for the text, an empty list counts: it was asked and was fine), each text once, and all
/// their words judged and right, since a sentence with a wrong word is not worth a call yet.
/// `liste` false: no word list judged anything, so the words do not hold a sentence back.
pub fn sentences_to_ask(
    text: &str,
    verdicts: &Verdicts,
    findings: &Findings,
    cursor: Option<u32>,
    idle: bool,
    liste: bool,
) -> Vec<Sentence> {
    let u = Units::new(text);
    let masked = text::mask(text);
    let woerter = text::words_masked(text, &masked);
    let mut out: Vec<Sentence> = Vec::new();
    for s in text::sentences_masked(text, &masked, cursor.map(|c| u.byte(c)), idle) {
        if !s.done
            || findings.contains_key(&s.text)
            || out.iter().any(|o| o.text == s.text)
            || s.text.trim().is_empty()
        {
            continue;
        }
        let ok = !liste
            || woerter
                .iter()
                .filter(|w| w.start >= s.start && w.end <= s.end)
                .all(|w| verdicts.get(&w.word).is_some_and(|r| *r == w.word));
        if ok {
            out.push(Sentence {
                start: u.u16(s.start),
                end: u.u16(s.end),
                text: s.text,
                done: s.done,
                prev: s.prev,
            });
        }
    }
    out
}

/// All marks, not merged: wrong words, the fixed rules and the cached sentence findings. A mark
/// the cursor is still writing waits, unless its sentence is done.
pub fn all_marks(
    text: &str,
    verdicts: &Verdicts,
    findings: &Findings,
    cursor: Option<u32>,
    idle: bool,
) -> Vec<Mark> {
    let u = Units::new(text);
    let pos = cursor.map(|c| u.byte(c));
    let masked = text::mask(text);
    // With each mark the byte offset a word should move behind, if it should.
    let mut out: Vec<(text::F, Option<usize>)> = Vec::new();
    for w in text::words_masked(text, &masked) {
        match verdicts.get(&w.word) {
            Some(right) if *right != w.word && !at_cursor(&w, pos) => out.push((
                text::F {
                    start: w.start,
                    end: w.end,
                    right: right.clone(),
                    word: w.word,
                    art: Art::Wort,
                    frage: String::new(),
                },
                None,
            )),
            _ => {}
        }
    }
    for s in text::sentences_masked(text, &masked, pos, idle) {
        let rules = text::rule_findings(text, &masked, &s);
        let su = Units::new(&s.text);
        let claude = findings.get(&s.text).into_iter().flatten().filter_map(|f| {
            let a = s.start + su.byte(f.at);
            // `at` and `len` come from an AI answer: anything is possible, nothing may panic.
            let e = s.start + su.byte(f.at.saturating_add(f.len));
            if a >= e || text::touches_markdown(text, &masked, a, e, &f.right) {
                return None;
            }
            let nach = f.nach.map(|n| s.start + su.byte(n)).filter(|&n| {
                n <= text.len()
                    && (n == text.len() || masked.as_bytes()[n] == text.as_bytes()[n])
                    && (n == 0 || masked.as_bytes()[n - 1] == text.as_bytes()[n - 1])
            });
            let c = text::F {
                start: a,
                end: e,
                word: f.word.clone(),
                art: f.art,
                frage: f.frage.clone(),
                right: f.right.clone(),
            };
            (!rules
                .iter()
                .any(|r| r.art == c.art && overlaps(r.start, r.end, a, e)))
            .then_some((c, nach))
        });
        let all: Vec<(text::F, Option<usize>)> = rules
            .iter()
            .cloned()
            .map(|r| (r, None))
            .chain(claude)
            .collect();
        for (m, nach) in all {
            let writing =
                pos.is_some_and(|p| (p > m.start && p < m.end) || (p == m.end && !s.done));
            if !writing {
                out.push((m, nach));
            }
        }
    }
    out.into_iter()
        .map(|(f, nach)| Mark {
            start: u.u16(f.start),
            end: u.u16(f.end),
            word: f.word,
            art: f.art,
            frage: f.frage,
            right: f.right,
            nach: nach.map(|n| u.u16(n)),
        })
        .collect()
}

fn overlaps(a0: usize, a1: usize, b0: usize, b1: usize) -> bool {
    a0 < b1 && b0 < a1
}

/// What the page shows: red wins over every other kind; of two other overlapping marks the
/// shorter one is shown, of two equal ones the first. Sorted by start.
pub fn merge_marks(marks: Vec<Mark>) -> Vec<Mark> {
    let len = |m: &Mark| m.end - m.start;
    let beats = |o: &Mark, m: &Mark, i: usize, k: usize| {
        if o.art == Art::Wort {
            m.art != Art::Wort
        } else {
            m.art != Art::Wort && (len(o) < len(m) || (len(o) == len(m) && i < k))
        }
    };
    let keep: Vec<bool> = marks
        .iter()
        .enumerate()
        .map(|(k, m)| {
            !marks.iter().enumerate().any(|(i, o)| {
                i != k
                    && overlaps(
                        o.start as usize,
                        o.end as usize,
                        m.start as usize,
                        m.end as usize,
                    )
                    && beats(o, m, i, k)
            })
        })
        .collect();
    let mut out: Vec<Mark> = marks
        .into_iter()
        .zip(keep)
        .filter(|(_, k)| *k)
        .map(|(m, _)| m)
        .collect();
    out.sort_by_key(|m| m.start);
    out
}

/// All marks of the text, merged: what the page shows and the jump key walks.
pub fn marks(
    text: &str,
    verdicts: &Verdicts,
    findings: &Findings,
    cursor: Option<u32>,
    idle: bool,
) -> Vec<Mark> {
    merge_marks(all_marks(text, verdicts, findings, cursor, idle))
}

/// The jump key: the nearest mark before the cursor, else the first after it. `again` (the key
/// once more without typing, the cursor at the mark): with none before, wrap to the last.
/// `marks` sorted by start, as [`merge_marks`] returns them.
pub fn jump_target(marks: &[Mark], cursor: u32, again: bool) -> Option<&Mark> {
    match marks.iter().rev().find(|m| m.end <= cursor) {
        Some(m) => Some(m),
        None if again => marks.last(),
        None => marks.first(),
    }
}

/// Words that open a sentence by leaning on the one before it: after a sentence moved, they may
/// no longer fit (feature 5). A plain list, no AI: it is only a hint to look at the spot.
const ANSCHLUSS: &[&str] = &[
    "daher",
    "deshalb",
    "deswegen",
    "dann",
    "danach",
    "außerdem",
    "zudem",
    "ebenso",
    "also",
    "somit",
    "folglich",
    "trotzdem",
    "dennoch",
    "dabei",
    "dadurch",
    "jedoch",
    "schließlich",
    "dies",
    "dieser",
    "diese",
    "dieses",
    "therefore",
    "thus",
    "then",
    "hence",
    "however",
    "moreover",
    "furthermore",
    "finally",
    "this",
    "these",
    "additionally",
];

/// A sentence that opens with a leaning word: the word's place (UTF-16) and the word.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibAnschluss.ts", rename = "SchreibAnschluss")
)]
pub struct Anschluss {
    pub at: u32,
    pub len: u32,
    pub wort: String,
}

/// For each place in `stellen` (UTF-16, in the text as it is now): if the sentence there starts
/// with a leaning word, that word. The app asks after moving a sentence, for the moved sentence
/// and the one that now follows the gap.
pub fn connectors_at(text: &str, stellen: &[u32]) -> Vec<Anschluss> {
    let saetze = sentences(text, None, true);
    let mut out: Vec<Anschluss> = Vec::new();
    for x in stellen {
        let Some(s) = saetze
            .iter()
            .find(|s| s.start <= *x && *x < s.end.max(s.start + 1))
        else {
            continue;
        };
        let lead_ws = s.text.len() - s.text.trim_start().len();
        let lead_md =
            s.text[lead_ws..].len() - s.text[lead_ws..].trim_start_matches(text::MD_INLINE).len();
        let lead = lead_ws + lead_md;
        let erstes: String = s.text[lead..]
            .chars()
            .take_while(|c| c.is_alphabetic())
            .collect();
        if erstes.is_empty() || !ANSCHLUSS.contains(&erstes.to_lowercase().as_str()) {
            continue;
        }
        let vor = s.text[..lead].encode_utf16().count() as u32;
        let a = Anschluss {
            at: s.start + vor,
            len: erstes.encode_utf16().count() as u32,
            wort: erstes,
        };
        if !out.iter().any(|o| o.at == a.at) {
            out.push(a);
        }
    }
    out
}

/// The word count for the coach line.
pub fn count(text: &str) -> Count {
    let (all, without) = text::count(text);
    Count {
        words: all as u32,
        without_references: without as u32,
    }
}

#[cfg(test)]
mod tests;
