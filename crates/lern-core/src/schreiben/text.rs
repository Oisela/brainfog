//! Finding words and sentences in a Markdown text, the fixed rules and the word count.
//! Everything here works on byte offsets; `schreiben` turns them into UTF-16 for the editor.
//! Ported from the `logic` block of `docs/entwurf/v0.8.30/schreib-coach/index.html`, which
//! stays the reference for the behaviour (its tests are in `tests.rs`).

use super::Art;

/// A word char of the draft's TOKEN: letters, digits and combining marks.
fn word_char(c: char) -> bool {
    c.is_alphanumeric() || combining(c)
}

/// Combining marks, so a decomposed umlaut (u + U+0308) stays one word.
fn combining(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F)
}

fn letter(c: char) -> bool {
    c.is_alphabetic()
}

/// End of the part at `i` that is never checked: `$$..$$`, `$..$`, `\(..\)`, `\[..\]`,
/// fenced and inline code, URLs and LaTeX commands. Same order as the draft's SKIP.
// shortcut: an unclosed $ while typing still lets the formula letters through (as in the draft).
fn skip_at(t: &str, i: usize) -> Option<usize> {
    let r = &t[i..];
    let closed = |open: &str, close: &str| -> Option<usize> {
        let rest = r.strip_prefix(open)?;
        rest.find(close).map(|k| i + open.len() + k + close.len())
    };
    // `$..$` and `` `..` `` stay in one line.
    let inline = |mark: char| -> Option<usize> {
        let rest = r.strip_prefix(mark)?;
        let k = rest.find([mark, '\n'])?;
        rest[k..].starts_with(mark).then(|| i + 1 + k + 1)
    };
    if let Some(e) = closed("$$", "$$") {
        return Some(e);
    }
    if let Some(e) = inline('$') {
        return Some(e);
    }
    for (open, close) in [("\\(", "\\)"), ("\\[", "\\]"), ("```", "```")] {
        if let Some(e) = closed(open, close) {
            return Some(e);
        }
    }
    if let Some(e) = inline('`') {
        return Some(e);
    }
    for prefix in ["https://", "http://", "www."] {
        if let Some(rest) = r.strip_prefix(prefix) {
            let k = rest.find(char::is_whitespace).unwrap_or(rest.len());
            if k > 0 {
                return Some(i + prefix.len() + k);
            }
        }
    }
    if let Some(rest) = r.strip_prefix('\\') {
        let k = rest
            .find(|c: char| !c.is_ascii_alphabetic())
            .unwrap_or(rest.len());
        if k > 0 {
            return Some(i + 1 + k);
        }
    }
    None
}

/// The text with every never-checked part replaced by spaces, byte for byte, so offsets stay.
pub(crate) fn mask(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        if let Some(end) = skip_at(text, i) {
            out.extend(std::iter::repeat_n(' ', end - i));
            i = end;
        } else {
            let c = text[i..].chars().next().expect("char boundary");
            out.push(c);
            i += c.len_utf8();
        }
    }
    out
}

/// The draft's TOKEN at `i` (a word char there): word chars joined by `'`, `’` or `-`.
fn token_end(t: &str, i: usize) -> usize {
    let run = |from: usize| {
        t[from..]
            .find(|c: char| !word_char(c))
            .map_or(t.len(), |k| from + k)
    };
    let mut end = run(i);
    loop {
        let mut it = t[end..].chars();
        match (it.next(), it.next()) {
            (Some(j @ ('\'' | '’' | '-')), Some(c)) if word_char(c) => {
                end = run(end + j.len_utf8());
            }
            _ => return end,
        }
    }
}

/// All tokens of `t` as byte ranges, left to right.
fn tokens(t: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(k) = t[i..].find(word_char) {
        let start = i + k;
        let end = token_end(t, start);
        out.push((start, end));
        i = end;
    }
    out
}

/// A word with its place (bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct W {
    pub word: String,
    pub start: usize,
    pub end: usize,
}

/// The words to check: no digits, at least two letters, nothing in formulas, code or links.
pub(crate) fn words(text: &str) -> Vec<W> {
    tokens(&mask(text))
        .into_iter()
        .filter_map(|(start, end)| {
            let w = &text[start..end];
            let ok =
                !w.chars().any(char::is_numeric) && w.chars().filter(|c| letter(*c)).count() >= 2;
            ok.then(|| W {
                word: w.to_string(),
                start,
                end,
            })
        })
        .collect()
}

// shortcut: a short list of abbreviations; an unknown one ends the sentence and rule b may mark
// one word too many, upgrade by adding it here.
const ABBR: [&str; 21] = [
    "bzw.", "usw.", "vgl.", "ca.", "etc.", "evtl.", "ggf.", "inkl.", "bspw.", "Bsp.", "Nr.", "Dr.",
    "Prof.", "Abb.", "Kap.", "Gl.", "ff.", "resp.", "vs.", "Fig.", "Eq.",
];

/// `z.B.`, `3.` or a listed abbreviation.
fn is_abbr(tok: &str) -> bool {
    let letters_dots = {
        let cs: Vec<char> = tok.chars().collect();
        !cs.is_empty()
            && cs.len().is_multiple_of(2)
            && cs.chunks(2).all(|p| letter(p[0]) && p[1] == '.')
    };
    // An ordinal ("am 3. Mai") has one or two digits; "2020." ends the sentence.
    let number = tok
        .strip_suffix('.')
        .is_some_and(|n| (1..=2).contains(&n.len()) && n.chars().all(|c| c.is_ascii_digit()));
    letters_dots || number || ABBR.contains(&tok)
}

/// The last run of non-space chars (`\S+$`), empty if there is none at the very end.
fn last_token(s: &str) -> &str {
    s.rsplit(char::is_whitespace).next().unwrap_or("")
}

fn trim_lead_nonword(s: &str) -> &str {
    s.trim_start_matches(|c: char| !c.is_alphanumeric())
}

const CLOSE: &[char] = &['"', '\'', '»', '«', '“', '”', '„', '‘', '’', ')', ']'];

/// A sentence with its place (bytes). `done`: it may be checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct S {
    pub start: usize,
    pub end: usize,
    pub text: String,
    pub done: bool,
    pub prev: String,
}

/// Sentences with positions. Done: ended by `.`, `!`, `?` (also at the end of the text), by a
/// line break, or (the last one) after the pause with the cursor not inside its last word.
/// Headings, list points without end mark and empty lines are none.
// shortcut: a list point counts as "without verb" when it has no end mark, upgrade if he writes
// list points as sentences without one.
pub(crate) fn sentences(text: &str, pos: Option<usize>, idle: bool) -> Vec<S> {
    let masked = mask(text);
    let mut out: Vec<S> = Vec::new();
    let mut add = |mut a: usize, mut b: usize, done: Option<bool>| {
        let lead = text[a..b].len() - text[a..b].trim_start().len();
        a += lead;
        b = a + text[a..b].trim_end().len();
        if !masked[a..b].chars().any(letter) {
            return;
        }
        let s = &text[a..b];
        let last = last_token(s).len();
        let done = done.unwrap_or_else(|| idle && !pos.is_some_and(|p| p > b - last && p < b));
        let prev = out.last().map(|x: &S| x.text.clone()).unwrap_or_default();
        out.push(S {
            start: a,
            end: b,
            text: s.to_string(),
            done,
            prev,
        });
    };
    let mut ls = 0;
    for line in masked.split('\n') {
        let line_start = ls;
        let le = ls + line.len();
        let nl = le < text.len();
        ls = le + 1;
        let head = line.trim_start();
        // Table rows are no sentences either.
        if head.is_empty() || head.starts_with(['#', '|']) {
            continue;
        }
        let item = list_item(head);
        if item.is_some() && !line.trim_end().ends_with(['.', '!', '?', ':']) {
            continue;
        }
        // From the text, not the masked head: a leading formula belongs to the sentence.
        let mut s = item.map_or(line_start, |n| le - head.len() + n);
        for (at, len, close) in end_marks(line) {
            let cut = line_start + at + len + close;
            if cut >= le {
                break;
            }
            // The dot of a numbered list marker ("1. ") is not an end; the draft crashed here.
            if cut <= s {
                continue;
            }
            if &line[at..at + len] == "."
                && is_abbr(trim_lead_nonword(last_token(&text[s..cut])).trim_end_matches(CLOSE))
            {
                continue;
            }
            add(s, cut, Some(true));
            s = cut;
        }
        // . ! ? at the end of the text ends the sentence at once, unless the last token is an
        // abbreviation (or masked, as a URL).
        let tok = trim_lead_nonword(last_token(line[s - line_start..].trim_end()))
            .trim_end_matches(CLOSE);
        let ended = tok.ends_with(['.', '!', '?']) && !is_abbr(tok);
        add(s, le, (nl || ended).then_some(true));
    }
    out
}

/// Length of a list marker with its spaces (`- `, `* `, `+ `, `• `, `1. `, `2) `).
fn list_item(head: &str) -> Option<usize> {
    let c = head.chars().next()?;
    let mark = if matches!(c, '-' | '*' | '+' | '•') {
        c.len_utf8()
    } else {
        let d = head
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(head.len());
        if d == 0 || !head[d..].starts_with(['.', ')']) {
            return None;
        }
        d + 1
    };
    let rest = &head[mark..];
    let sp = rest.len() - rest.trim_start().len();
    (sp > 0).then_some(mark + sp)
}

/// Runs of `.`, `!`, `?`, maybe with closing quotes or brackets, followed by a space or the
/// end of the line, as (offset, length of the run, length of the closing chars).
fn end_marks(line: &str) -> Vec<(usize, usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(k) = line[i..].find(['.', '!', '?']) {
        let a = i + k;
        let e = line[a..]
            .find(|c: char| !matches!(c, '.' | '!' | '?'))
            .map_or(line.len(), |k| a + k);
        let close = line[e..].len() - line[e..].trim_start_matches(CLOSE).len();
        if line[e + close..]
            .chars()
            .next()
            .is_none_or(char::is_whitespace)
        {
            out.push((a, e - a, close));
        }
        i = e;
    }
    out
}

/// A finding of the fixed rules or of Claude (bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct F {
    pub start: usize,
    pub end: usize,
    pub word: String,
    pub art: Art,
    pub frage: String,
    pub right: String,
}

/// The three fixed rules for one sentence, no Claude.
pub(crate) fn rule_findings(text: &str, masked: &str, s: &S) -> Vec<F> {
    let mut out = Vec::new();
    let mut add = |start: usize, word: &str, art: Art, frage: &str, right: String| {
        out.push(F {
            start,
            end: start + word.len(),
            word: word.to_string(),
            art,
            frage: frage.to_string(),
            right,
        })
    };
    // b) small first letter. Abbreviations with a dot do not split a sentence, so this never
    // guesses after them.
    let first = text[s.start..].chars().next().filter(|c| word_char(*c));
    if first.is_some() && masked.as_bytes()[s.start] == text.as_bytes()[s.start] {
        let tok = &text[s.start..token_end(text, s.start)];
        let mut cs = tok.chars();
        let c0 = cs.next().expect("token");
        if c0.is_lowercase() && !tok.chars().any(char::is_uppercase) {
            add(
                s.start,
                tok,
                Art::Gross,
                "Wie fängt ein Satz an?",
                c0.to_uppercase().chain(cs).collect(),
            );
        }
    }
    // c) space before a punctuation mark
    for (a, p, q) in space_before_mark(&s.text) {
        let at = s.start + a;
        if masked.as_bytes()[s.start + q] != s.text.as_bytes()[q] {
            continue;
        }
        let word = &s.text[a..=q];
        let right = format!("{}{}", &s.text[a..p], &s.text[q..=q]);
        add(
            at,
            word,
            Art::Zeichen,
            "Hier steht ein Leerzeichen zu viel.",
            right,
        );
    }
    // a) a done sentence or paragraph ends without . ! ? :
    if s.done
        && !s
            .text
            .trim_end_matches(CLOSE)
            .ends_with(['.', '!', '?', ':', '…'])
    {
        let last = last_token(&s.text);
        let right = format!("{}.", last.trim_end_matches([',', ';']));
        add(
            s.end - last.len(),
            last,
            Art::Zeichen,
            "Hier fehlt ein Satzzeichen am Ende.",
            right,
        );
    }
    out
}

/// The draft's `(\S+)[ \t]+([,.!?;:])(?=\s|$)`: (start of the word, end of the word, the mark).
fn space_before_mark(t: &str) -> Vec<(usize, usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(k) = t[i..].find(|c: char| !c.is_whitespace()) {
        let a = i + k;
        let p = t[a..].find(char::is_whitespace).map_or(t.len(), |k| a + k);
        let sp = t[p..].len() - t[p..].trim_start_matches([' ', '\t']).len();
        let q = p + sp;
        let mark = t[q..].chars().next();
        let after = t.get(q + 1..).and_then(|r| r.chars().next());
        if sp > 0
            && matches!(mark, Some(',' | '.' | '!' | '?' | ';' | ':'))
            && after.is_none_or(char::is_whitespace)
        {
            out.push((a, p, q));
            i = q + 1;
        } else {
            i = p;
        }
    }
    out
}

/// Headings whose section does not count (with the heading), until the next heading of the
/// same or a higher level.
const REFERENCES: [&str; 9] = [
    "literaturverzeichnis",
    "literatur",
    "quellen",
    "quellenverzeichnis",
    "bibliographie",
    "bibliografie",
    "references",
    "bibliography",
    "literature",
];

/// Words as a writer counts them: every token with a letter or digit, numbers too; formulas,
/// code and links are not words. Returns (all, without the references section).
pub(crate) fn count(text: &str) -> (usize, usize) {
    let masked = mask(text);
    let (mut all, mut without) = (0, 0);
    let mut skip_level: Option<usize> = None;
    for line in masked.split('\n') {
        let head = line.trim_start();
        let level = head.chars().take_while(|c| *c == '#').count();
        if (1..=6).contains(&level) && head[level..].starts_with([' ', '\t']) {
            if skip_level.is_some_and(|l| level <= l) {
                skip_level = None;
            }
            let title = head[level..]
                .trim()
                .trim_end_matches(':')
                .trim()
                .to_lowercase();
            if skip_level.is_none() && REFERENCES.contains(&title.as_str()) {
                skip_level = Some(level);
            }
        }
        // "3,5" and "3.14" are one word: a single `,` or `.` between digits joins two tokens.
        let ts = tokens(line);
        let joined = ts
            .windows(2)
            .filter(|p| {
                let gap = &line[p[0].1..p[1].0];
                (gap == "," || gap == ".")
                    && line[..p[0].1].ends_with(|c: char| c.is_ascii_digit())
                    && line[p[1].0..].starts_with(|c: char| c.is_ascii_digit())
            })
            .count();
        let n = ts.len() - joined;
        all += n;
        if skip_level.is_none() {
            without += n;
        }
    }
    (all, without)
}
