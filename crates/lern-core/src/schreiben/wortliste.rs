//! The word list of the stage „Wörter“ (0.8.30, feature 2): is a word known, and if not, the
//! nearest word as the solution. No AI here (`CLAUDE.md`, Code vor KI).
//!
//! - The lists (Free German Dictionary, SCOWL) are not in the repo: `scripts/wortliste/laden.sh`
//!   downloads them with a fixed SHA-256 and builds the search file with [`Wortliste::bauen`].
//!   Tests build a tiny list in memory, so `cargo test` needs no network.
//! - German and English share one list: a word is known if either language knows it.
//! - The list holds ß spellings only. With [`Schreibung::Ss`] (Swiss) every „ss“ may stand for
//!   an „ß“ of the list, and a „ß“ itself is wrong.

use std::collections::HashSet;
use std::path::Path;

use fst::automaton::Levenshtein;
use fst::{IntoStreamer, Set, Streamer};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use super::Verdicts;
use crate::error::{io, Error, Result};

/// ß or ss (Einstellungen › Schreiben). ß is the default (der Nutzer studies in Vienna).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibSchreibung.ts",
        rename = "SchreibSchreibung"
    )
)]
#[serde(rename_all = "snake_case")]
pub enum Schreibung {
    #[default]
    Eszett,
    Ss,
}

/// The search file: a sorted set of words (`fst`), a few MB for millions of words.
pub struct Wortliste(Set<Vec<u8>>);

/// Same form for list and text: NFC, trimmed, the typographic apostrophe as `'`.
pub fn normal(word: &str) -> String {
    word.trim().nfc().collect::<String>().replace('’', "'")
}

/// A list line as an entry: hunspell flags (`/X`) and comments dropped.
fn entry(line: &str) -> Option<String> {
    let w = normal(line.split('/').next().unwrap_or(""));
    (!w.is_empty() && !w.starts_with('#') && !w.contains(char::is_whitespace)).then_some(w)
}

/// First letter upper case, the rest as is.
fn capital(w: &str) -> String {
    let mut c = w.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

/// First letter lower case, the rest as is.
fn small(w: &str) -> String {
    let mut c = w.chars();
    c.next()
        .map(|f| f.to_lowercase().chain(c).collect())
        .unwrap_or_default()
}

fn starts_upper(w: &str) -> bool {
    w.chars().next().is_some_and(char::is_uppercase)
}

/// Every way to read some „ss“ of `w` as „ß“ (Swiss spelling), `w` itself first.
// shortcut: only the first four „ss“ of a word vary (16 forms); no real word has more.
fn ss_forms(w: &str) -> Vec<String> {
    let at: Vec<usize> = w.match_indices("ss").map(|(i, _)| i).take(4).collect();
    (0..1u32 << at.len())
        .map(|mask| {
            let mut out = String::with_capacity(w.len());
            let mut last = 0;
            for (k, &i) in at.iter().enumerate() {
                if mask & (1 << k) != 0 {
                    out.push_str(&w[last..i]);
                    out.push('ß');
                    last = i + 2;
                }
            }
            out.push_str(&w[last..]);
            out
        })
        .collect()
}

/// Letters that sound alike, so one is typed for the other: „Standart“ for „Standard“.
fn alike(x: char, y: char) -> bool {
    let (x, y) = (x.to_ascii_lowercase(), y.to_ascii_lowercase());
    let pair = |a, b| (x == a && y == b) || (x == b && y == a);
    pair('d', 't')
        || pair('b', 'p')
        || pair('g', 'k')
        || pair('f', 'v')
        || pair('c', 'k')
        || pair('s', 'z')
}

/// What typing `typed` instead of `cand` costs, as a weighted edit distance (optimal string
/// alignment). Usual slips cost less than 1, so „recieve“ finds „receive“ (a swap), not
/// „relieve“ (one other letter): a swap, a doubled or missing double letter, a letter that
/// sounds alike, only the case.
fn cost(typed: &str, cand: &str) -> f32 {
    let a: Vec<char> = typed.chars().collect();
    let b: Vec<char> = cand.chars().collect();
    let (n, m) = (a.len(), b.len());
    let mut d = vec![vec![0f32; m + 1]; n + 1];
    // Inserting or dropping a letter next to the same letter: „dan“ for „dann“.
    let double =
        |s: &[char], i: usize| (i > 0 && s[i - 1] == s[i]) || (i + 1 < s.len() && s[i + 1] == s[i]);
    for i in 0..=n {
        for j in 0..=m {
            d[i][j] = match (i, j) {
                (0, 0) => 0.0,
                (0, _) => d[0][j - 1] + if double(&b, j - 1) { 0.5 } else { 1.0 },
                (_, 0) => d[i - 1][0] + if double(&a, i - 1) { 0.5 } else { 1.0 },
                _ => {
                    let (x, y) = (a[i - 1], b[j - 1]);
                    let sub = if x == y {
                        0.0
                    } else if x.to_lowercase().eq(y.to_lowercase()) {
                        0.25
                    } else if alike(x, y) {
                        0.5
                    } else {
                        1.0
                    };
                    let del = if double(&a, i - 1) { 0.5 } else { 1.0 };
                    let ins = if double(&b, j - 1) { 0.5 } else { 1.0 };
                    let mut v = (d[i - 1][j - 1] + sub)
                        .min(d[i - 1][j] + del)
                        .min(d[i][j - 1] + ins);
                    if i > 1 && j > 1 && x == b[j - 2] && a[i - 2] == y {
                        v = v.min(d[i - 2][j - 2] + 0.5);
                    }
                    v
                }
            };
        }
    }
    d[n][m]
}

fn prefix(a: &str, b: &str) -> usize {
    a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count()
}

impl Wortliste {
    /// The search file from list lines (any order, duplicates and flags allowed).
    pub fn bauen(lines: impl IntoIterator<Item = String>) -> Result<Vec<u8>> {
        let mut words: Vec<String> = lines.into_iter().filter_map(|l| entry(&l)).collect();
        words.sort_unstable();
        words.dedup();
        let set = Set::from_iter(words).map_err(|e| Error::Rejected(format!("Wortliste: {e}")))?;
        Ok(set.into_fst().into_inner())
    }

    pub fn aus_bytes(bytes: Vec<u8>) -> Result<Self> {
        Set::new(bytes)
            .map(Self)
            .map_err(|e| Error::Rejected(format!("Wortliste ist kaputt: {e}")))
    }

    pub fn laden(path: &Path) -> Result<Self> {
        Self::aus_bytes(std::fs::read(path).map_err(io(path))?)
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Known as written, at a sentence start (first letter raised) or in capitals.
    fn has(&self, w: &str) -> bool {
        let up = w.chars().count() > 1 && !w.chars().any(char::is_lowercase);
        self.0.contains(w)
            || (starts_upper(w) && self.0.contains(small(w)))
            || (up && {
                let low = w.to_lowercase();
                self.0.contains(&low) || self.0.contains(capital(&low))
            })
    }

    fn known(&self, w: &str, s: Schreibung) -> bool {
        let whole = match s {
            Schreibung::Eszett => self.has(w),
            Schreibung::Ss => ss_forms(w).iter().any(|f| self.has(f)),
        };
        whole
            // Hyphenated words („Physik-Vorlesung“, „E-Mail“): every part known, single letters too.
            || (w.contains('-')
                && w
                    .split('-')
                    .all(|p| p.chars().count() == 1 || (!p.is_empty() && self.known(p, s))))
            // „geht's“, „Newton's“: the word before the apostrophe.
            || w
                .strip_suffix("'s")
                .is_some_and(|stem| !stem.is_empty() && self.known(stem, s))
    }

    /// Whether the list knows `word` in this spelling.
    pub fn kennt(&self, word: &str, s: Schreibung) -> bool {
        let w = normal(word);
        !(s == Schreibung::Ss && w.contains('ß')) && self.known(&w, s)
    }

    /// The nearest known word (at most two slips away), in this spelling. `None` if none is near.
    pub fn vorschlag(&self, word: &str, s: Schreibung) -> Option<String> {
        let w = normal(word);
        let fix = |c: String| match s {
            Schreibung::Eszett => c,
            Schreibung::Ss => c.replace('ß', "ss"),
        };
        // The slip between ß and ss first: it is two edits, so other words would come closer.
        let swap = match s {
            Schreibung::Eszett => ss_forms(&w).into_iter().skip(1).find(|f| self.has(f)),
            Schreibung::Ss => Some(w.replace('ß', "ss")).filter(|f| *f != w && self.known(f, s)),
        };
        if swap.is_some() {
            return swap;
        }
        let mut found: Vec<String> = Vec::new();
        // A capital first letter may only be the sentence start: search the small form too.
        let mut queries = vec![(w.clone(), false)];
        if starts_upper(&w) {
            queries.push((small(&w), true));
        }
        for (q, raise) in queries {
            // shortcut: a very long word can overflow the automaton; then there is no solution.
            let Ok(aut) = Levenshtein::new(&q, 2) else {
                continue;
            };
            let mut stream = self.0.search(aut).into_stream();
            while let Some(k) = stream.next() {
                let c = String::from_utf8_lossy(k).into_owned();
                found.push(fix(if raise { capital(&c) } else { c }));
            }
        }
        found
            .into_iter()
            .filter(|c| *c != w)
            .map(|c| (cost(&w, &c), prefix(&w, &c), c))
            // Equal cost: the longer common start wins (slips are rarer at the start), then A-Z.
            .min_by(|(x, p, a), (y, q, b)| x.total_cmp(y).then(q.cmp(p)).then_with(|| a.cmp(b)))
            .map(|(_, _, c)| c)
    }

    /// Verdicts for the words of a text (`Verdicts`): a known or own word maps to itself, an
    /// unknown one to the nearest word, or to "" if there is none (a mark without a solution).
    pub fn urteile(&self, words: &[String], eigene: &HashSet<String>, s: Schreibung) -> Verdicts {
        words
            .iter()
            .map(|w| {
                let right = if eigene.contains(&normal(w)) || self.kennt(w, s) {
                    w.clone()
                } else {
                    self.vorschlag(w, s).unwrap_or_default()
                };
                (w.clone(), right)
            })
            .collect()
    }
}
