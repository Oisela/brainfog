//! Formulas written differently from the subject's script (docs/format/leseplan.md › Notation).
//! Only a warning, and only for what the script names under `nicht`: the check compares LaTeX
//! tokens and cannot tell a different meaning from a different symbol.

use std::collections::BTreeSet;

use super::{kopf_ende, zeilen, Befund, Lektion};
use crate::{leseplan, Vault};

pub(super) fn notation(v: &Vault, text: &str, l: &Lektion, b: &mut Vec<Befund>) {
    let Some(fach) = l.frontmatter.get_str("fach") else {
        return;
    };
    let regeln: Vec<(leseplan::Notation, Vec<Vec<String>>)> = leseplan::notation(v, fach)
        .into_iter()
        .map(|n| {
            let nicht = n.nicht.iter().map(|s| tokens(s)).collect();
            (n, nicht)
        })
        .collect();
    if regeln.iter().all(|(_, nicht)| nicht.is_empty()) {
        return;
    }
    let mut gemeldet = BTreeSet::new();
    for formel in formeln(text) {
        let toks: Vec<String> = formel.iter().map(|(_, t)| t.clone()).collect();
        for (n, nicht) in &regeln {
            let symbol_toks = tokens(&n.symbol);
            let symbol_treffer = treffer(&toks, &symbol_toks);
            for (roh, muster) in n.nicht.iter().zip(nicht) {
                for i in treffer(&toks, muster) {
                    if symbol_treffer
                        .iter()
                        .any(|&s| i >= s && i + muster.len() <= s + symbol_toks.len())
                    {
                        continue;
                    }
                    let zeile = formel[i].0;
                    if !gemeldet.insert((zeile, roh.clone())) {
                        continue;
                    }
                    let mehr: Vec<&str> = [n.bedeutung.as_deref(), n.quelle.as_deref()]
                        .into_iter()
                        .flatten()
                        .collect();
                    let mehr = if mehr.is_empty() {
                        String::new()
                    } else {
                        format!(" ({})", mehr.join(", "))
                    };
                    b.push(Befund::warnung(
                        zeile,
                        format!(
                            "Notation: `{roh}` weicht vom Skript ab, dort `{}`{mehr}",
                            n.symbol
                        ),
                    ));
                }
            }
        }
    }
}

/// Occurrences of `muster` as a contiguous run in `toks`.
fn treffer(toks: &[String], muster: &[String]) -> Vec<usize> {
    if muster.is_empty() || muster.len() > toks.len() {
        return Vec::new();
    }
    toks.windows(muster.len())
        .enumerate()
        .filter_map(|(i, w)| if w == muster { Some(i) } else { None })
        .collect()
}

/// LaTeX tokens: a command `\name`, an escaped character `\{`, or one other character.
/// Spaces and braces `{}` fall away, so `\mathbf {F}`, `\mathbf{F}` and `\mathbf F` are the same.
fn tokens(s: &str) -> Vec<String> {
    tokens_mit_zeile(s, 0).into_iter().map(|(_, t)| t).collect()
}

fn tokens_mit_zeile(s: &str, zeile: usize) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    let mut zeile = zeile;
    let mut zeichen = s.chars().peekable();
    while let Some(c) = zeichen.next() {
        match c {
            '\n' => zeile += 1,
            c if c.is_whitespace() => {}
            '{' | '}' => {}
            '\\' => {
                let mut t = String::from('\\');
                while let Some(&n) = zeichen.peek().filter(|n| n.is_ascii_alphabetic()) {
                    t.push(n);
                    zeichen.next();
                }
                if t.len() == 1 {
                    if let Some(n) = zeichen.next() {
                        t.push(n);
                    }
                }
                out.push((zeile, t));
            }
            c => out.push((zeile, c.to_string())),
        }
    }
    out
}

/// The formulas of the body, `$…$` and `$$…$$`, each as tokens with their line. Code blocks
/// and inline code are no formulas; an inline formula ends at its line.
fn formeln(text: &str) -> Vec<Vec<(usize, String)>> {
    let zeilen = zeilen(text);
    let start = kopf_ende(&zeilen).map_or(0, |e| e + 1);
    let mut out = Vec::new();
    let mut im_code = false;
    // Open display formula: its start line and its text so far.
    let mut block: Option<(usize, String)> = None;
    for z in &zeilen[start.min(zeilen.len())..] {
        if z.text.trim_start().starts_with("```") {
            im_code = !im_code;
            continue;
        }
        if im_code {
            continue;
        }
        let ohne_code: String = z.text.split('`').step_by(2).collect::<Vec<_>>().join(" ");
        let mut inline: Option<String> = None;
        let mut zeichen = ohne_code.chars().peekable();
        let mut vorher = ' ';
        while let Some(c) = zeichen.next() {
            match c {
                '\\' => {
                    let n = zeichen.next();
                    let ziel = block.as_mut().map(|(_, t)| t).or(inline.as_mut());
                    if let Some(t) = ziel {
                        t.push('\\');
                        t.extend(n);
                    }
                    vorher = n.unwrap_or('\\');
                }
                '$' if zeichen.peek() == Some(&'$') => {
                    zeichen.next();
                    match block.take() {
                        Some((nr, t)) => out.push(tokens_mit_zeile(&t, nr)),
                        None => {
                            inline = None;
                            block = Some((z.nr, String::new()));
                        }
                    }
                    vorher = '$';
                }
                '$' if block.is_none() => {
                    match inline.take() {
                        Some(t) => out.push(tokens_mit_zeile(&t, z.nr)),
                        None if !vorher.is_alphanumeric()
                            && zeichen
                                .peek()
                                .is_some_and(|&n| !n.is_whitespace() && n != '$') =>
                        {
                            inline = Some(String::new());
                        }
                        None => {}
                    }
                    vorher = '$';
                }
                c => {
                    if let Some((_, t)) = block.as_mut() {
                        t.push(c);
                    } else if let Some(t) = inline.as_mut() {
                        t.push(c);
                    }
                    vorher = c;
                }
            }
        }
        if let Some((_, t)) = block.as_mut() {
            t.push('\n');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn als_text(f: &[(usize, String)]) -> String {
        f.iter().map(|(_, t)| t.as_str()).collect()
    }

    #[test]
    fn formulas_are_found_outside_code_with_their_lines() {
        let text = "---\nid: x\n---\nKraft $\\mathbf {F} = m a$ und `$x$`.\n\
                    ```\n$y$\n```\n$$\na\n+ \\$b\n$$\nPreis 5 $ offen und 10$ extra\n";
        let f = formeln(text);
        assert_eq!(f.len(), 2, "{f:?}");
        assert_eq!(als_text(&f[0]), "\\mathbfF=ma");
        assert_eq!(f[0][0].0, 4);
        assert_eq!(als_text(&f[1]), "a+\\$b");
        assert_eq!(f[1][0].0, 9);
        assert_eq!(f[1][1].0, 10);
    }

    #[test]
    fn tokens_skip_braces_and_keep_commands() {
        assert_eq!(tokens("\\mathbf{F}"), ["\\mathbf", "F"]);
        assert_eq!(tokens("\\mathbf F"), ["\\mathbf", "F"]);
        assert_eq!(tokens("x^2"), ["x", "^", "2"]);
        assert_eq!(tokens("x^{2}"), ["x", "^", "2"]);
        assert_eq!(tokens("\\{x\\}"), ["\\{", "x", "\\}"]);
        assert_eq!(tokens("\\Epsilon_0"), ["\\Epsilon", "_", "0"]);
        assert_eq!(
            treffer(&tokens("\\Epsilon"), &tokens("E")),
            Vec::<usize>::new()
        );
        assert_eq!(treffer(&tokens("x+\\vec F"), &tokens("\\vec F")), vec![2]);
    }

    #[test]
    fn symbol_occurrence_protects_contained_nicht() {
        let toks = tokens("\\int f(x) \\mathrm{d}x + d");
        let sym = tokens("\\mathrm{d}");
        let muster = tokens("d");
        let sym_treffer = treffer(&toks, &sym);
        let m_treffer: Vec<usize> = treffer(&toks, &muster)
            .into_iter()
            .filter(|&i| {
                !sym_treffer
                    .iter()
                    .any(|&s| i >= s && i + muster.len() <= s + sym.len())
            })
            .collect();
        assert_eq!(m_treffer.len(), 1);
        assert_eq!(toks[m_treffer[0]], "d");
    }
}
