//! LaTeX prose filter for the writing coach (0.9, L1).
//!
//! Strips preamble, comments (`%...`), math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`,
//! `\begin{equation}...\end{equation}`, `align`, …), verbatim blocks, and non-prose commands
//! (`\cite`, `\ref`, `\label`, `\includegraphics`, …) while preserving exact byte and line
//! offset mappings back to the original `.tex` source.

use super::{Mark, Units};

/// One contiguous 1:1 byte-copied span between `fliesstext` and the original `.tex` source.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Segment {
    pub text_start: usize,
    pub text_end: usize,
    pub quell_start: usize,
    pub quell_end: usize,
}

/// Cleaned prose text extracted from a `.tex` document plus its exact offset map.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GefiltertesLatex {
    pub fliesstext: String,
    pub segmente: Vec<Segment>,
    /// Start byte offset of each 1-based line in the original `.tex` source.
    zeilen_starts: Vec<usize>,
}

impl GefiltertesLatex {
    /// Maps a byte offset inside `fliesstext` back to the exact byte offset in the original `.tex`.
    pub fn original_byte(&self, text_byte: usize) -> Option<usize> {
        let idx = self.segmente.partition_point(|s| s.text_end <= text_byte);
        if let Some(seg) = self.segmente.get(idx) {
            if text_byte >= seg.text_start {
                let delta = text_byte - seg.text_start;
                return Some((seg.quell_start + delta).min(seg.quell_end));
            }
        }
        // Map an offset sitting right on the end of a segment (e.g. `fliesstext.len()` or before
        // a placeholder gap) to that segment's source end.
        if let Some(prev) = idx.checked_sub(1).and_then(|i| self.segmente.get(i)) {
            if text_byte == prev.text_end {
                return Some(prev.quell_end);
            }
        }
        None
    }

    /// Maps a byte span `[text_start, text_end)` inside `fliesstext` (e.g. a word or sentence)
    /// back to the byte span `(orig_start, orig_end)` in the original `.tex` source.
    /// Returns `None` if either endpoint lies outside a copied segment or if the span crosses
    /// stripped LaTeX markup or synthetic characters, so applying a fix cannot corrupt `.tex`.
    pub fn original_spanne(&self, text_start: usize, text_end: usize) -> Option<(usize, usize)> {
        if text_start >= text_end || text_end > self.fliesstext.len() {
            return None;
        }
        let idx = self.segmente.partition_point(|s| s.text_end <= text_start);
        let first = self.segmente.get(idx)?;
        if text_start < first.text_start {
            return None;
        }
        let orig_start = (first.quell_start + (text_start - first.text_start)).min(first.quell_end);
        let mut prev = first;
        for seg in &self.segmente[idx + 1..] {
            if prev.text_end >= text_end {
                break;
            }
            if seg.text_start != prev.text_end || seg.quell_start != prev.quell_end {
                return None;
            }
            prev = seg;
        }
        if prev.text_end < text_end {
            return None;
        }
        let orig_end = (prev.quell_start + (text_end - prev.text_start)).min(prev.quell_end);
        Some((orig_start, orig_end))
    }

    /// Maps a byte offset in the original `.tex` into `fliesstext`; `None` inside stripped markup.
    pub fn text_byte(&self, orig_byte: usize) -> Option<usize> {
        self.segmente
            .iter()
            .find(|s| (s.quell_start..=s.quell_end).contains(&orig_byte))
            .map(|s| s.text_start + orig_byte - s.quell_start)
    }

    /// The editor's cursor (UTF-16 in `tex`) in `fliesstext`; inside markup the next prose spot.
    pub fn cursor_im_text(&self, tex: &str, cursor: Option<u32>) -> Option<u32> {
        let b = Units::new(tex).byte(cursor?);
        let t = self
            .text_byte(b)
            .or_else(|| {
                self.segmente
                    .iter()
                    .find(|s| s.quell_start >= b)
                    .map(|s| s.text_start)
            })
            .unwrap_or(self.fliesstext.len());
        Some(Units::new(&self.fliesstext).u16(t))
    }

    /// Coach marks found on `fliesstext`, moved onto `tex` (UTF-16 like every mark); a mark
    /// across stripped markup is dropped, so a fix can never corrupt the source.
    pub fn marken_auf_quelle(&self, tex: &str, marken: Vec<Mark>) -> Vec<Mark> {
        let (ut, uq) = (Units::new(&self.fliesstext), Units::new(tex));
        marken
            .into_iter()
            .filter_map(|mut m| {
                let (a, e) = self.original_spanne(ut.byte(m.start), ut.byte(m.end))?;
                m.start = uq.u16(a);
                m.end = uq.u16(e);
                if let Some(n) = m.nach {
                    m.nach = Some(uq.u16(self.original_byte(ut.byte(n))?));
                }
                Some(m)
            })
            .collect()
    }

    /// Converts a byte offset in the original `.tex` source into 1-based `(line, byte_column)`.
    pub fn original_zeile_spalte(&self, orig_byte: usize) -> (u32, u32) {
        let idx = self
            .zeilen_starts
            .partition_point(|&s| s <= orig_byte)
            .saturating_sub(1);
        let zeilen_start = self.zeilen_starts.get(idx).copied().unwrap_or(0);
        (
            (idx + 1) as u32,
            (orig_byte.saturating_sub(zeilen_start) + 1) as u32,
        )
    }
}

/// Environments whose entire body is non-prose (math, code, figures/diagrams).
const SKIP_UMGEBUNGEN: &[&str] = &[
    "equation",
    "align",
    "alignat",
    "flalign",
    "gather",
    "multline",
    "eqnarray",
    "math",
    "displaymath",
    "verbatim",
    "lstlisting",
    "minted",
    "tikzpicture",
    "pgfpicture",
    "tabular",
    "array",
];

/// Non-word, non-whitespace placeholder for stripped inline math, citations, and references so
/// the writing coach neither invents lowercase sentence starts nor flags spaces before punctuation.
const PLATZHALTER: char = '\u{FFFC}';

/// Inline commands whose rendered output stands in for a term, citation, reference, or value.
const PLATZHALTER_BEFEHLE: &[&str] = &[
    "cite",
    "citep",
    "citet",
    "autocite",
    "textcite",
    "parencite",
    "ref",
    "eqref",
    "pageref",
    "autoref",
    "cref",
    "Cref",
    "url",
    "SI",
    "si",
    "num",
    "unit",
    "qty",
    "ce",
    "texttt",
];

/// Structural/invisible commands whose mandatory `{...}` argument(s) are technical keys/paths
/// or out-of-line annotations attached to surrounding words or sentence-ending punctuation.
// shortcut: footnote/footnotetext/marginpar prose is skipped instead of checked separately;
// upgrade by extracting footnote bodies into separate checked spans with their own offsets.
const SKIP_ARG_BEFEHLE: &[&str] = &[
    "label",
    "index",
    "footnote",
    "footnotetext",
    "marginpar",
    "includegraphics",
    "input",
    "include",
    "bibliography",
    "bibliographystyle",
    "addbibresource",
    "usepackage",
    "documentclass",
    "newcommand",
    "renewcommand",
    "DeclareMathOperator",
    "color",
    "hspace",
    "vspace",
    "setlength",
    "setcounter",
    "pagestyle",
    "thispagestyle",
    "begin",
    "end",
];

/// Commands where the first `{...}` is non-prose (e.g. URL/color) and the second `{...}` is prose.
const SKIP_ERSTES_ARG_BEFEHLE: &[&str] = &["href", "textcolor", "colorbox"];

/// Strips LaTeX markup, math, comments, and preamble, returning clean prose plus exact offset map.
pub fn latex_bereinigen(tex: &str) -> GefiltertesLatex {
    let mut zeilen_starts = vec![0usize];
    for (i, b) in tex.bytes().enumerate() {
        if b == b'\n' && i + 1 < tex.len() {
            zeilen_starts.push(i + 1);
        }
    }

    let (mut i, ende) = dokument_grenzen(tex);
    let mut out = String::with_capacity(ende.saturating_sub(i));
    let mut segmente: Vec<Segment> = Vec::new();
    let bytes = tex.as_bytes();

    while i < ende {
        let b = bytes[i];

        // 1. Line comment `% ...` (stops before `\n` so line breaks remain intact).
        if b == b'%' {
            let nl = tex[i..ende].find('\n').map(|k| i + k).unwrap_or(ende);
            i = nl;
            trennzeichen_vor(&mut out, tex, i, ende);
            continue;
        }

        // 2. Display / inline dollar math (`$$...$$` and `$...$`).
        if b == b'$' {
            if tex[i..ende].starts_with("$$") {
                i = finde_ende_display_dollar(tex, i + 2, ende);
            } else {
                i = finde_ende_inline_dollar(tex, i + 1, ende);
            }
            platzhalter(&mut out);
            continue;
        }

        // 3. Backslash commands, escaped characters, `\(..\)`, `\[..\]`, `\begin{...}`.
        if b == b'\\' {
            let rest = &tex[i..ende];
            if rest.starts_with(r"\(") {
                i = finde_ende_muster(tex, i + 2, ende, r"\)");
                platzhalter(&mut out);
                continue;
            }
            if rest.starts_with(r"\[") {
                i = finde_ende_muster(tex, i + 2, ende, r"\]");
                platzhalter(&mut out);
                continue;
            }
            if rest.starts_with(r"\\") {
                // Line break in prose (`\\` or `\\[4pt]`): skip optional spacing bracket.
                i += 2;
                if i < ende && bytes[i] == b'[' {
                    i = ueberspringe_gruppe(tex, i, ende, b'[', b']');
                }
                trennzeichen_vor(&mut out, tex, i, ende);
                continue;
            }

            // Single-character escaped symbol like `\%`, `\&`, `\$`, `\_`, `\#`, `\{`, `\}`.
            if i + 1 < ende && !bytes[i + 1].is_ascii_alphabetic() {
                let sym_start = i + 1;
                let ch = tex[sym_start..ende].chars().next().unwrap();
                let sym_end = sym_start + ch.len_utf8();
                i = sym_end;
                if matches!(ch, '%' | '&' | '$' | '#' | '_') {
                    kopiere(&mut out, &mut segmente, tex, sym_start, sym_end);
                } else {
                    trennzeichen_vor(&mut out, tex, i, ende);
                }
                continue;
            }

            // Named command `\name` (plus optional `*`).
            let name_start = i + 1;
            let mut name_end = name_start;
            while name_end < ende && bytes[name_end].is_ascii_alphabetic() {
                name_end += 1;
            }
            let name = &tex[name_start..name_end];
            let mut nach = name_end;
            if nach < ende && bytes[nach] == b'*' {
                nach += 1;
            }

            // `\verb|...|`
            if name == "verb" && nach < ende {
                let delim = tex[nach..ende].chars().next().unwrap();
                let nach_delim = nach + delim.len_utf8();
                let k = tex[nach_delim..ende]
                    .find(delim)
                    .map(|p| nach_delim + p + delim.len_utf8())
                    .unwrap_or(ende);
                i = k;
                platzhalter(&mut out);
                continue;
            }

            // `\begin{env}`: skip entire body for math/verbatim environments.
            if name == "begin" {
                let after_ws = skip_ws(tex, nach, ende);
                if after_ws < ende && bytes[after_ws] == b'{' {
                    if let Some(group_end) = finde_gruppen_ende(tex, after_ws, ende, b'{', b'}') {
                        let env_raw = tex[after_ws + 1..group_end - 1].trim();
                        let env_base = env_raw.trim_end_matches('*');
                        if SKIP_UMGEBUNGEN.contains(&env_base) {
                            let end_tag = format!(r"\end{{{env_raw}}}");
                            i = finde_ende_muster(tex, group_end, ende, &end_tag);
                            platzhalter(&mut out);
                            continue;
                        }
                        // Non-math environment: skip `\begin{env}` + optional `[...]`.
                        let mut p = group_end;
                        let q = skip_ws(tex, p, ende);
                        if q < ende && bytes[q] == b'[' {
                            p = ueberspringe_gruppe(tex, q, ende, b'[', b']');
                        }
                        i = p;
                        trennzeichen_vor(&mut out, tex, i, ende);
                        continue;
                    }
                    // Unclosed `\begin{` while live-typing: advance past `{` without panicking.
                    i = after_ws + 1;
                    trennzeichen_vor(&mut out, tex, i, ende);
                    continue;
                }
            }

            let ist_platzhalter = PLATZHALTER_BEFEHLE.contains(&name);
            if ist_platzhalter || SKIP_ARG_BEFEHLE.contains(&name) {
                let mut p = nach;
                loop {
                    let q = skip_ws(tex, p, ende);
                    if q < ende && bytes[q] == b'[' {
                        p = ueberspringe_gruppe(tex, q, ende, b'[', b']');
                    } else {
                        break;
                    }
                }
                // Commands like `\SI{9.81}{m/s^2}` or `\newcommand{\x}{y}` can have multiple `{...}`.
                let max_args = if matches!(
                    name,
                    "SI" | "qty" | "newcommand" | "renewcommand" | "DeclareMathOperator"
                ) {
                    2
                } else {
                    1
                };
                for _ in 0..max_args {
                    let q = skip_ws(tex, p, ende);
                    if q < ende && bytes[q] == b'{' {
                        p = ueberspringe_gruppe(tex, q, ende, b'{', b'}');
                    } else {
                        break;
                    }
                }
                i = p;
                if ist_platzhalter {
                    platzhalter(&mut out);
                } else {
                    trennzeichen_vor(&mut out, tex, i, ende);
                }
                continue;
            }

            if SKIP_ERSTES_ARG_BEFEHLE.contains(&name) {
                let mut p = nach;
                let q = skip_ws(tex, p, ende);
                if q < ende && bytes[q] == b'{' {
                    p = ueberspringe_gruppe(tex, q, ende, b'{', b'}');
                }
                i = p;
                if i < ende && bytes[i] != b'{' {
                    trennzeichen_vor(&mut out, tex, i, ende);
                }
                continue;
            }

            // Prose command (e.g. `\textbf{...}`, `\section[short]{...}`, `\item[label]`):
            // drop the command token and any optional `[...]` argument; braces `{` `}` are skipped
            // in the main loop so nested prose commands preserve exact 1:1 offsets.
            let mut p = nach;
            let ws_after = skip_ws(tex, p, ende);
            if ws_after < ende && bytes[ws_after] == b'[' {
                p = ueberspringe_gruppe(tex, ws_after, ende, b'[', b']');
            }
            // Add a separator only when a standalone command sits between words (not `\textbf{x}`).
            if p < ende && bytes[p] != b'{' {
                trennzeichen_vor(&mut out, tex, p, ende);
            }
            i = p;
            continue;
        }

        // 4. Grouping braces `{` and `}` (already stripped from commands above).
        if b == b'{' || b == b'}' {
            i += 1;
            continue;
        }

        // 5. Non-breaking space `~`.
        if b == b'~' {
            i += 1;
            trennzeichen_vor(&mut out, tex, i, ende);
            continue;
        }

        // 6. Regular prose character (UTF-8 safe, including umlauts `ä ö ü ß`).
        let ch = tex[i..ende].chars().next().expect("char boundary");
        let next = i + ch.len_utf8();
        kopiere(&mut out, &mut segmente, tex, i, next);
        i = next;
    }

    GefiltertesLatex {
        fliesstext: out,
        segmente,
        zeilen_starts,
    }
}

/// Finds `(start, end)` inside `\begin{document}...\end{document}`, or `(0, tex.len())` for
/// subfiles without a preamble.
fn dokument_grenzen(tex: &str) -> (usize, usize) {
    let start = finde_unauskommentiert(tex, r"\begin{document}")
        .map(|k| k + r"\begin{document}".len())
        .unwrap_or(0);
    let ende = finde_unauskommentiert(&tex[start..], r"\end{document}")
        .map(|k| start + k)
        .unwrap_or(tex.len());
    (start, ende)
}

fn finde_unauskommentiert(tex: &str, muster: &str) -> Option<usize> {
    let mut offset = 0;
    for zeile in tex.split_inclusive('\n') {
        let sichtbar = zeile_ohne_kommentar(zeile);
        if let Some(pos) = sichtbar.find(muster) {
            return Some(offset + pos);
        }
        offset += zeile.len();
    }
    None
}

fn nach_escape(tex: &str, backslash_pos: usize, ende: usize) -> usize {
    let nach = backslash_pos + 1;
    if nach >= ende {
        return ende;
    }
    let ch = tex[nach..ende].chars().next().expect("char boundary");
    (nach + ch.len_utf8()).min(ende)
}

fn zeile_ohne_kommentar(zeile: &str) -> &str {
    let bytes = zeile.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            i = nach_escape(zeile, i, bytes.len());
            continue;
        }
        if bytes[i] == b'%' {
            return &zeile[..i];
        }
        i += 1;
    }
    zeile
}

fn kopiere(
    out: &mut String,
    segmente: &mut Vec<Segment>,
    tex: &str,
    quell_start: usize,
    quell_end: usize,
) {
    let text_start = out.len();
    out.push_str(&tex[quell_start..quell_end]);
    let text_end = out.len();
    if let Some(letztes) = segmente.last_mut() {
        if letztes.text_end == text_start && letztes.quell_end == quell_start {
            letztes.text_end = text_end;
            letztes.quell_end = quell_end;
            return;
        }
    }
    segmente.push(Segment {
        text_start,
        text_end,
        quell_start,
        quell_end,
    });
}

fn platzhalter(out: &mut String) {
    if !out.ends_with(PLATZHALTER) {
        out.push(PLATZHALTER);
    }
}

fn trennzeichen_vor(out: &mut String, tex: &str, i: usize, ende: usize) {
    if i >= ende || out.is_empty() || out.ends_with(|c: char| c.is_whitespace()) {
        return;
    }
    let b = tex.as_bytes()[i];
    if !b.is_ascii_whitespace()
        && !matches!(b, b',' | b'.' | b'!' | b'?' | b';' | b':' | b')' | b']')
    {
        out.push(' ');
    }
}

fn skip_ws(tex: &str, mut i: usize, ende: usize) -> usize {
    let bytes = tex.as_bytes();
    while i < ende && matches!(bytes[i], b' ' | b'\t') {
        i += 1;
    }
    i
}

fn finde_gruppen_ende(tex: &str, start: usize, ende: usize, auf: u8, zu: u8) -> Option<usize> {
    let bytes = tex.as_bytes();
    let mut i = start;
    let mut tiefe = 0u32;
    while i < ende {
        if bytes[i] == b'\\' {
            i = nach_escape(tex, i, ende);
            continue;
        }
        if bytes[i] == auf {
            tiefe += 1;
        } else if bytes[i] == zu {
            tiefe = tiefe.saturating_sub(1);
            if tiefe == 0 {
                return Some(i + 1);
            }
        }
        i += 1;
    }
    None
}

fn ueberspringe_gruppe(tex: &str, start: usize, ende: usize, auf: u8, zu: u8) -> usize {
    finde_gruppen_ende(tex, start, ende, auf, zu).unwrap_or(ende)
}

fn finde_ende_inline_dollar(tex: &str, mut i: usize, ende: usize) -> usize {
    let bytes = tex.as_bytes();
    while i < ende {
        if bytes[i] == b'\\' {
            i = nach_escape(tex, i, ende);
            continue;
        }
        if bytes[i] == b'$' {
            return i + 1;
        }
        if bytes[i] == b'\n' && i + 1 < ende && bytes[i + 1] == b'\n' {
            // Unclosed `$` never swallows the rest of the document across a paragraph break.
            return i;
        }
        i += 1;
    }
    ende
}

fn finde_ende_display_dollar(tex: &str, mut i: usize, ende: usize) -> usize {
    let bytes = tex.as_bytes();
    while i + 1 < ende {
        if bytes[i] == b'\\' {
            i = nach_escape(tex, i, ende);
            continue;
        }
        if bytes[i] == b'$' && bytes[i + 1] == b'$' {
            return i + 2;
        }
        i += 1;
    }
    ende
}

fn finde_ende_muster(tex: &str, start: usize, ende: usize, muster: &str) -> usize {
    tex[start..ende]
        .find(muster)
        .map(|k| start + k + muster.len())
        .unwrap_or(ende)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_preamble_comments_math_and_keeps_exact_umlaut_offsets() {
        let tex = "\
\\documentclass{article}
\\usepackage[ngerman]{babel}
\\begin{document}
% Ein Kommentar mit Stopuhr
Die \\textbf{Größe} der Stopuhr bei $\\Delta x = \\frac{1}{2} a t^2$ und \\cite{halliday2018}.
\\begin{equation*}
  E = m c^2
\\end{equation*}
Auch $$a^2 + b^2 = c^2$$ sowie \\(x + y\\) und \\[\\int f(x)\\,dx\\] fehlen im Fließtext.
Überprüfung mit \\emph{sehr \\textbf{wichtigen}} Übungen.
\\end{document}
Nachspann wird ignoriert.
";
        let res = latex_bereinigen(tex);
        assert!(!res.fliesstext.contains("documentclass"));
        assert!(!res.fliesstext.contains("Kommentar"));
        assert!(!res.fliesstext.contains("frac"));
        assert!(!res.fliesstext.contains("halliday2018"));
        assert!(!res.fliesstext.contains("m c^2"));
        assert!(!res.fliesstext.contains("Nachspann"));

        // Every prose word (including multibyte umlauts) maps back to the exact bytes in `tex`.
        for wort in [
            "Größe",
            "Stopuhr",
            "Fließtext",
            "Überprüfung",
            "wichtigen",
            "Übungen",
        ] {
            let pos = res.fliesstext.find(wort).expect(wort);
            let (orig_s, orig_e) = res.original_spanne(pos, pos + wort.len()).unwrap();
            assert_eq!(&tex[orig_s..orig_e], wort);
        }

        // Line number of "Stopuhr" is 5 (line 4 was the comment!).
        let pos = res.fliesstext.find("Stopuhr").unwrap();
        let (orig_s, _) = res.original_spanne(pos, pos + "Stopuhr".len()).unwrap();
        let (zeile, _) = res.original_zeile_spalte(orig_s);
        assert_eq!(zeile, 5);
    }

    #[test]
    fn subfile_without_document_environment_and_href_keep_prose() {
        let tex = "Siehe \\href{https://example.org}{dieses Kapitel} und 100\\% Erfolg.\n";
        let res = latex_bereinigen(tex);
        assert!(!res.fliesstext.contains("example.org"));
        let pos = res.fliesstext.find("Kapitel").unwrap();
        let (orig_s, orig_e) = res.original_spanne(pos, pos + "Kapitel".len()).unwrap();
        assert_eq!(&tex[orig_s..orig_e], "Kapitel");
        assert!(res.fliesstext.contains("100% Erfolg."));
    }

    #[test]
    fn unclosed_inline_dollar_stops_at_paragraph_break() {
        let tex = "Erster Absatz mit $x + 1\n\nZweiter Absatz mit Fehler.\n";
        let res = latex_bereinigen(tex);
        let pos = res.fliesstext.find("Fehler").unwrap();
        let (orig_s, orig_e) = res.original_spanne(pos, pos + "Fehler".len()).unwrap();
        assert_eq!(&tex[orig_s..orig_e], "Fehler");
    }

    #[test]
    fn live_typing_incomplete_commands_never_panics() {
        let samples = [
            r"\begin{",
            r"\begin{ä",
            r"\begin{foo\}",
            r"\begin{}",
            r"\begin{ä\end{document}",
            r"\begin{equation} E = m c^2",
            r"Text \cite{",
            r"Text \href{https://example.org",
            r"Text \verb|",
            r"Die \textbf{Größe} bei $\Delta x$ und \begin{align*} a & b \end{align*} mit \SI{9.81}{m/s^2}.",
        ];
        for sample in samples {
            // Slice at every UTF-8 prefix boundary to simulate live typing.
            for (idx, _) in sample.char_indices() {
                let _ = latex_bereinigen(&sample[..idx]);
            }
            let _ = latex_bereinigen(sample);
        }
    }

    #[test]
    fn writing_coach_marks_have_no_false_positives_around_math_and_citations() {
        use crate::schreiben::{marks, words, Art, Findings, Verdicts};

        let ok_verdicts = |text: &str| -> Verdicts {
            words(text)
                .into_iter()
                .map(|w| (w.word.clone(), w.word))
                .collect()
        };

        // Reviewer cases: inline math, citations, refs, SI units, leading formula.
        for satz in [
            r"$x$ ist klein.",
            r"\(x\) ist klein.",
            r"Bei $x = 0$, gilt dies.",
            r"Siehe \ref{abb:1}.",
            r"Siehe Abb.~\ref{abb:1} und \cite[S. 12]{halliday2018}.",
            r"Die Beschleunigung ist \SI{9.81}{m/s^2}.",
            r"Das ist gut\label{sec:1}.",
            r"Die Stoppuhr\footnote{Siehe Anhang.} misst.",
            r"Die Stoppuhr misst.\footnote{Siehe Anhang.}",
            r"Die Stoppuhr misst.\footnote{Siehe Anhang.} Danach geht es weiter.",
            r"Die Stoppuhr\footnotetext{Siehe Anhang.} misst.",
            r"Die Stoppuhr misst.\footnotetext{Siehe Anhang.}",
            r"Die Stoppuhr\marginpar{Hinweis} misst.",
            r"Die Stoppuhr misst.\marginpar{Hinweis}",
            r"Die Stoppuhr\index{Stoppuhr} misst.",
        ] {
            let res = latex_bereinigen(satz);
            let ms = marks(
                &res.fliesstext,
                &ok_verdicts(&res.fliesstext),
                &Findings::new(),
                None,
                true,
            );
            assert!(
                ms.is_empty(),
                "unerwartete Marken für {satz:?} -> {:?}: {ms:?}",
                res.fliesstext
            );
        }

        // Real spelling mistake is still caught with exact original `.tex` span, without false `"und ."`.
        let tex = r"Die \textbf{Größe} der Stopuhr bei $\Delta x = \frac{1}{2} a t^2$ und \cite{halliday2018}.";
        let res = latex_bereinigen(tex);
        let mut verdicts = ok_verdicts(&res.fliesstext);
        verdicts.insert("Stopuhr".into(), "Stoppuhr".into());
        let ms = marks(&res.fliesstext, &verdicts, &Findings::new(), None, true);
        assert_eq!(ms.len(), 1, "{ms:?}");
        assert_eq!(ms[0].art, Art::Wort);
        assert_eq!(ms[0].word, "Stopuhr");

        // Real space-before-punctuation typo is still caught.
        let typo = r"Bei $x = 0$ gilt dies .";
        let res_typo = latex_bereinigen(typo);
        let ms_typo = marks(
            &res_typo.fliesstext,
            &ok_verdicts(&res_typo.fliesstext),
            &Findings::new(),
            None,
            true,
        );
        assert_eq!(ms_typo.len(), 1, "{ms_typo:?}");
        assert_eq!(ms_typo[0].art, Art::Zeichen);
        assert_eq!(ms_typo[0].word, "dies .");
    }

    #[test]
    fn original_byte_maps_segment_boundaries_and_end_of_text() {
        let tex = r"\textbf{foo}bar und \cite{x}.";
        let res = latex_bereinigen(tex);
        // End of `fliesstext` maps to the end of `tex`.
        assert_eq!(res.original_byte(res.fliesstext.len()), Some(tex.len()));
        // Boundary between `\textbf{foo}` and `bar` maps to `'b'`, not `'}'`.
        let bar_pos = res.fliesstext.find("bar").unwrap();
        let orig_bar = res.original_byte(bar_pos).unwrap();
        assert!(tex[orig_bar..].starts_with("bar"));
        // Segment end right before the `\cite{x}` placeholder still maps cleanly.
        let vor_platzhalter = res.fliesstext.find(PLATZHALTER).unwrap();
        let orig_vor = res.original_byte(vor_platzhalter).unwrap();
        assert_eq!(&tex[..orig_vor], r"\textbf{foo}bar und ");
    }

    #[test]
    fn original_spanne_returns_none_across_stripped_markup_or_placeholders() {
        use crate::schreiben::{marks, words, Art, Findings, Units, Verdicts};

        let ok_verdicts = |text: &str| -> Verdicts {
            words(text)
                .into_iter()
                .map(|w| (w.word.clone(), w.word))
                .collect()
        };

        // Scenario A: stripped `\label{...}` sits between word and stray space before `.`.
        let tex_a = r"Abschnitt \label{sec:a} .";
        let res_a = latex_bereinigen(tex_a);
        let u_a = Units::new(&res_a.fliesstext);
        let ms_a = marks(
            &res_a.fliesstext,
            &ok_verdicts(&res_a.fliesstext),
            &Findings::new(),
            None,
            true,
        );
        assert_eq!(ms_a.len(), 1, "{ms_a:?}");
        assert_eq!(ms_a[0].art, Art::Zeichen);
        assert_eq!(
            res_a.original_spanne(u_a.byte(ms_a[0].start), u_a.byte(ms_a[0].end)),
            None
        );

        // Scenario B: mark starts on the U+FFFC placeholder for `\cite{x}`.
        let tex_b = r"Wie in \cite{x} , gezeigt.";
        let res_b = latex_bereinigen(tex_b);
        let u_b = Units::new(&res_b.fliesstext);
        let ms_b = marks(
            &res_b.fliesstext,
            &ok_verdicts(&res_b.fliesstext),
            &Findings::new(),
            None,
            true,
        );
        assert_eq!(ms_b.len(), 1, "{ms_b:?}");
        assert_eq!(ms_b[0].art, Art::Zeichen);
        assert!(ms_b[0].word.starts_with(PLATZHALTER));
        assert_eq!(
            res_b.original_spanne(u_b.byte(ms_b[0].start), u_b.byte(ms_b[0].end)),
            None
        );

        // Span ending inside a placeholder or crossing a dropped `}` brace also returns `None`.
        let ph = res_b.fliesstext.find(PLATZHALTER).unwrap();
        assert_eq!(res_b.original_spanne(0, ph + PLATZHALTER.len_utf8()), None);
        let tex_c = r"\textbf{foo}bar";
        let res_c = latex_bereinigen(tex_c);
        assert_eq!(res_c.fliesstext, "foobar");
        assert_eq!(res_c.original_spanne(0, 6), None);
        assert_eq!(res_c.original_spanne(0, 3), Some((8, 11)));
        assert_eq!(res_c.original_spanne(3, 6), Some((12, 15)));

        // Real spelling error right before `\footnote{...}` still maps to exact `.tex` bytes.
        let tex_d = r"Die Stopuhr\footnote{Siehe Anhang.} misst.";
        let res_d = latex_bereinigen(tex_d);
        let u_d = Units::new(&res_d.fliesstext);
        let mut verdicts_d = ok_verdicts(&res_d.fliesstext);
        verdicts_d.insert("Stopuhr".into(), "Stoppuhr".into());
        let ms_d = marks(&res_d.fliesstext, &verdicts_d, &Findings::new(), None, true);
        assert_eq!(ms_d.len(), 1, "{ms_d:?}");
        let (s, e) = res_d
            .original_spanne(u_d.byte(ms_d[0].start), u_d.byte(ms_d[0].end))
            .unwrap();
        assert_eq!(&tex_d[s..e], "Stopuhr");
    }

    #[test]
    fn coach_marks_on_prose_land_on_the_tex_source_and_skip_markup() {
        use crate::schreiben::{marks, words, Findings, Verdicts};

        let tex = "\\documentclass{article}\n\\begin{document}\nDie Stopuhr läuft $x^2$ und \\cite{a} weiter.\n\\end{document}\n";
        let res = latex_bereinigen(tex);
        let mut verdicts: Verdicts = words(&res.fliesstext)
            .into_iter()
            .map(|w| (w.word.clone(), w.word))
            .collect();
        verdicts.insert("Stopuhr".into(), "Stoppuhr".into());
        // A cursor in the `.tex` maps into the prose (UTF-16, as the editor counts).
        let cursor_tex = Units::new(tex).u16(tex.find("weiter").unwrap());
        let cursor = res.cursor_im_text(tex, Some(cursor_tex));
        assert_eq!(
            cursor,
            Some(Units::new(&res.fliesstext).u16(res.fliesstext.find("weiter").unwrap()))
        );
        let ms = res.marken_auf_quelle(
            tex,
            marks(&res.fliesstext, &verdicts, &Findings::new(), None, true),
        );
        assert_eq!(ms.len(), 1, "{ms:?}");
        let u = Units::new(tex);
        assert_eq!(&tex[u.byte(ms[0].start)..u.byte(ms[0].end)], "Stopuhr");
        // A mark across stripped markup (placeholder of `\cite`) is dropped, never shifted.
        let quer = Mark {
            start: 0,
            end: res.fliesstext.encode_utf16().count() as u32,
            word: res.fliesstext.clone(),
            art: crate::schreiben::Art::Zeichen,
            frage: String::new(),
            right: String::new(),
            nach: None,
        };
        assert!(res.marken_auf_quelle(tex, vec![quer]).is_empty());
    }
}
