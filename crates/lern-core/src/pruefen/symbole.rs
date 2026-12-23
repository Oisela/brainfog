//! Deterministic didactic checks for physics tiles, explanations, and guiding
//! questions (0.9, DID-SYM):
//!
//! 1. **Symbol collisions (#1931):** detects when the same formula symbol is
//!    defined with two contradictory meanings inside one tile or explanation
//!    without disambiguation (index, `\mathcal`, `\vec`, …), e.g. `L` as both
//!    Lagrange function and angular momentum.
//! 2. **QM operator sign / `i`-factor (#1926):** detects sign or missing-`i`
//!    errors in Hermitian quantum mechanics operators (`\hat{E} = i\hbar \partial_t`,
//!    `\hat{p} = -i\hbar \nabla`) and their squares (`i^2 = (-i)^2 = -1`, e.g.
//!    `\hat{E}^2 = -\hbar^2 \partial_t^2`, `\hat{p}^2 = -\hbar^2 \nabla^2`).
//!
//! Works on Markdown, plain text, and HTML fragments (tags are stripped).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::zeichen;

/// Kind of didactic/physics finding returned by the checks in this module.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SymbolHinweisArt {
    /// Same symbol defined with contradictory meanings inside one tile/explanation (#1931).
    Symbolkollision,
    /// Sign or imaginary-unit error in a Hermitian QM operator or its square (#1926).
    VorzeichenIFaktor,
}

/// Internal check finding for a physics tile, explanation, or guiding question.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SymbolHinweis {
    pub art: SymbolHinweisArt,
    pub symbol: String,
    pub meldung: String,
}

/// Runs both the symbol collision check (#1931) and the QM sign/`i` check (#1926).
pub fn pruefe_physik_kachel(text: &str) -> Vec<SymbolHinweis> {
    let mut out = pruefe_symbolkollisionen(text);
    out.extend(pruefe_qm_vorzeichen(text));
    out
}

/// Strips HTML tags while preserving math inequalities like `E < 0`.
fn entferne_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '<' {
            let next = chars.get(i + 1).copied();
            let ist_tag =
                matches!(next, Some(c) if c.is_ascii_alphabetic() || c == '/' || c == '!');
            if ist_tag {
                if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '>') {
                    let tag: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                    let name = tag
                        .trim_start_matches('/')
                        .split(|c: char| c.is_whitespace() || c == '/')
                        .next()
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    if matches!(
                        name.as_str(),
                        "br" | "p" | "li" | "div" | "tr" | "h1" | "h2" | "h3" | "h4"
                    ) {
                        out.push('\n');
                    } else {
                        out.push(' ');
                    }
                    i += rel_end + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out.replace("&nbsp;", " ")
}

// --- Symbol collisions (#1931) ---

const GRIECHISCH: &[(&str, char)] = &[
    ("alpha", 'α'),
    ("beta", 'β'),
    ("gamma", 'γ'),
    ("delta", 'δ'),
    ("epsilon", 'ε'),
    ("varepsilon", 'ε'),
    ("zeta", 'ζ'),
    ("eta", 'η'),
    ("theta", 'θ'),
    ("vartheta", 'ϑ'),
    ("iota", 'ι'),
    ("kappa", 'κ'),
    ("lambda", 'λ'),
    ("mu", 'µ'),
    ("nu", 'ν'),
    ("xi", 'ξ'),
    ("pi", 'π'),
    ("rho", 'ρ'),
    ("varrho", 'ϱ'),
    ("sigma", 'σ'),
    ("tau", 'τ'),
    ("upsilon", 'υ'),
    ("phi", 'φ'),
    ("varphi", 'ϕ'),
    ("chi", 'χ'),
    ("psi", 'ψ'),
    ("omega", 'ω'),
    ("Gamma", 'Γ'),
    ("Delta", 'Δ'),
    ("Theta", 'Θ'),
    ("Lambda", 'Λ'),
    ("Xi", 'Ξ'),
    ("Pi", 'Π'),
    ("Sigma", 'Σ'),
    ("Upsilon", 'Υ'),
    ("Phi", 'Φ'),
    ("Psi", 'Ψ'),
    ("Omega", 'Ω'),
];

const DEKORATOREN: &[&str] = &[
    "vec",
    "hat",
    "mathbf",
    "boldsymbol",
    "mathcal",
    "mathfrak",
    "tilde",
    "bar",
    "dot",
    "ddot",
    "overline",
];

const ARTIKEL: &[&str] = &[
    "der ", "die ", "das ", "den ", "dem ", "des ", "ein ", "eine ", "einen ", "einem ", "einer ",
    "als ",
];

const EIGENSCHAFTEN: &[&str] = &[
    "gegeben",
    "gesucht",
    "konstant",
    "null",
    "unbekannt",
    "bekannt",
    "groß",
    "klein",
    "positiv",
    "negativ",
    "reell",
    "komplex",
    "symmetrisch",
    "antisymmetrisch",
    "hermitesch",
    "erhalten",
    "frei",
    "beliebig",
    "gleich",
    "ungleich",
    "größer",
    "kleiner",
    "hier",
    "nur",
    "noch",
    "auch",
    "nicht",
    "abhängig",
    "unabhängig",
    "proportional",
    "minimal",
    "maximal",
    "richtig",
    "falsch",
    "wahr",
    "vektor",
    "skalar",
    "operator",
    "größe",
    "antwort",
];

const VERB_VERBINDER: &[&str] = &["steht für ", "bezeichnet ", "bedeutet ", "ist ", "sei "];

const KLAUSEL_TRENNER: &[&str] = &[
    " und ",
    " sowie ",
    " bzw. ",
    " aber ",
    " während ",
    " wobei ",
    " oder ",
];

const PRAEPOSITION_SCHWANZ: &[&str] = &[
    " des ", " der ", " eines ", " einer ", " im ", " in ", " mit ", " von ", " für ", " bei ",
    " auf ", " aus ", " zum ", " zur ", " am ", " an ",
];

/// Checks whether the same physics formula symbol is defined with contradictory
/// meanings inside one tile or explanation without index/style disambiguation.
pub fn pruefe_symbolkollisionen(text: &str) -> Vec<SymbolHinweis> {
    let bereinigt = entferne_html(text);
    let mut gesehen: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    let mut hinweise = Vec::new();

    for zeile in bereinigt.lines() {
        let z = zeile.trim();
        let ist_liste = z.starts_with("- ")
            || z.starts_with("* ")
            || z.starts_with("• ")
            || z.chars()
                .next()
                .is_some_and(|c| c.is_ascii_digit() && z.contains(". "));

        for (symbol, bedeutung) in extrahiere_definitionen(z, ist_liste) {
            let norm = normalisiere_bedeutung(&bedeutung);
            if norm.is_empty() {
                continue;
            }
            let eintraege = gesehen.entry(symbol.clone()).or_default();
            if eintraege.iter().any(|(n, _)| vertraeglich(n, &norm)) {
                continue;
            }
            if let Some((_, erste)) = eintraege.first() {
                hinweise.push(SymbolHinweis {
                    art: SymbolHinweisArt::Symbolkollision,
                    symbol: symbol.clone(),
                    meldung: format!(
                        "Symbolkollision: „{symbol}“ wird mehrfach mit unterschiedlicher Bedeutung definiert („{erste}“ vs. „{bedeutung}“). Bitte eindeutig abgrenzen (z. B. mit Index, \\mathcal{{…}} oder \\vec{{…}})."
                    ),
                });
            }
            eintraege.push((norm, bedeutung));
        }
    }

    hinweise
}

fn vertraeglich(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    // Single-word refinements like "energie" vs. "gesamtenergie" are not contradictions,
    // while multi-word opposites like "elektrischefeldstärke" vs. "magnetischefeldstärke" are.
    let a_compact: String = a.chars().filter(|c| c.is_alphanumeric()).collect();
    let b_compact: String = b.chars().filter(|c| c.is_alphanumeric()).collect();
    if a_compact == b_compact {
        return true;
    }
    let a_worte = a.split_whitespace().count();
    let b_worte = b.split_whitespace().count();
    if a_worte == 1 && b_worte == 1 {
        let (kurz, lang) = if a_compact.len() <= b_compact.len() {
            (&a_compact, &b_compact)
        } else {
            (&b_compact, &a_compact)
        };
        if kurz.chars().count() >= 5 && lang.contains(kurz.as_str()) {
            return true;
        }
    }
    false
}

fn normalisiere_bedeutung(text: &str) -> String {
    let mut s = text.trim().to_lowercase();
    for p in PRAEPOSITION_SCHWANZ {
        if let Some(pos) = s.find(p) {
            let kopf = s[..pos].trim();
            if kopf.chars().count() >= 4 {
                s = kopf.to_string();
                break;
            }
        }
    }
    s.replace(['-', '–', '—'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn extrahiere_definitionen(zeile: &str, ist_liste: bool) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let chars: Vec<char> = zeile.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        // 1. Math-delimited symbol: `$L$`, `$\mathcal{L}$`, `$L_z$`, ...
        if chars[i] == '$' && (i == 0 || chars[i - 1] != '\\') {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '$') {
                let inner: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                let after = i + 1 + rel_end + 1;
                if let Some(sym) = normalisiere_symbol(inner.trim()) {
                    if let Some((bed, next)) = lies_verbinder_und_bedeutung(&chars, after, true) {
                        out.push((sym, bed));
                        i = next;
                        continue;
                    }
                    if vorangehendes_ist_oder_sei(&chars, i) {
                        if let Some((bed, next)) = lies_bedeutung(&chars, after) {
                            out.push((sym, bed));
                            i = next;
                            continue;
                        }
                    }
                }
                i = after;
                continue;
            }
        }

        // 2. Bare symbol at a word boundary.
        let prev_ok = i == 0
            || matches!(
                chars[i - 1],
                ' ' | '\t' | '-' | '*' | '•' | ';' | ',' | '.' | '(' | '[' | ':'
            );
        if prev_ok
            && (chars[i].is_ascii_alphabetic() || chars[i] == '\\' || ist_griechisch(chars[i]))
        {
            if let Some((raw_sym, after)) = lies_bare_symbol(&chars, i) {
                if let Some(sym) = normalisiere_symbol(&raw_sym) {
                    if let Some((bed, next)) =
                        lies_verbinder_und_bedeutung(&chars, after, ist_liste)
                    {
                        out.push((sym, bed));
                        i = next;
                        continue;
                    }
                }
                i = after.max(i + 1);
                continue;
            }
        }

        i += 1;
    }

    out
}

/// Handles German V2 word order like "Hier ist $L$ die Lagrange-Funktion".
fn vorangehendes_ist_oder_sei(chars: &[char], sym_start: usize) -> bool {
    let prefix: String = chars[..sym_start].iter().collect();
    let trimmed = prefix.trim_end().to_lowercase();
    for wort in ["ist", "sei"] {
        if let Some(vorher) = trimmed.strip_suffix(wort) {
            if vorher.is_empty() || vorher.chars().last().is_some_and(|c| !c.is_alphanumeric()) {
                return true;
            }
        }
    }
    false
}

fn lies_bare_symbol(chars: &[char], start: usize) -> Option<(String, usize)> {
    let mut end = start;
    if chars[start] == '\\' {
        end += 1;
        while end < chars.len() && chars[end].is_ascii_alphabetic() {
            end += 1;
        }
        if end == start + 1 {
            return None;
        }
        if chars.get(end) == Some(&'{') {
            let close = schliessende_klammer(chars, end)?;
            end = close + 1;
        }
    } else {
        end += 1;
        // Must not be part of a longer prose word (e.g. "Lagrange", "Hinweis").
        if let Some(&c) = chars.get(end) {
            if c.is_alphanumeric() && c != '_' {
                return None;
            }
        }
    }

    if chars.get(end) == Some(&'_') {
        end += 1;
        if chars.get(end) == Some(&'{') {
            let close = schliessende_klammer(chars, end)?;
            end = close + 1;
        } else {
            while end < chars.len() && chars[end].is_alphanumeric() {
                end += 1;
            }
        }
    }
    while chars.get(end) == Some(&'\'') {
        end += 1;
    }

    let raw: String = chars[start..end].iter().collect();
    Some((raw, end))
}

fn lies_verbinder_und_bedeutung(
    chars: &[char],
    start: usize,
    doppelpunkt_erlaubt: bool,
) -> Option<(String, usize)> {
    let mut i = start;
    // Skip closing bold/italic markdown markers right after `$L$`.
    while i < chars.len() && matches!(chars[i], '*' | '_') {
        i += 1;
    }
    while i < chars.len() && chars[i].is_whitespace() {
        i += 1;
    }
    let rest: String = chars[i..].iter().collect();

    let after_conn = if rest.starts_with(":=") {
        i + 2
    } else if rest.starts_with("\\equiv") {
        i + 6
    } else if rest.starts_with('≡')
        || (rest.starts_with('=') && !rest.starts_with("=="))
        || (doppelpunkt_erlaubt && rest.starts_with(':'))
    {
        i + 1
    } else {
        let lower = rest.to_lowercase();
        let mut hit = None;
        for v in VERB_VERBINDER {
            if lower.starts_with(v) {
                hit = Some(i + v.chars().count());
                break;
            }
        }
        hit?
    };

    let (bed, end) = lies_bedeutung(chars, after_conn)?;
    Some((bed, end))
}

fn lies_bedeutung(chars: &[char], start: usize) -> Option<(String, usize)> {
    let mut i = start;
    while i < chars.len() && (chars[i].is_whitespace() || matches!(chars[i], '*' | '_' | '`')) {
        i += 1;
    }
    let mut end = i;
    while end < chars.len() {
        let c = chars[end];
        if matches!(
            c,
            ',' | ';' | '.' | ':' | '|' | '—' | '–' | '(' | ')' | '[' | ']' | '$' | '\n' | '\r'
        ) {
            break;
        }
        end += 1;
    }
    let mut text: String = chars[i..end]
        .iter()
        .collect::<String>()
        .trim_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '_' | '`'))
        .to_string();

    // Trim trailing clause conjunctions like "und", "sowie", "bzw.".
    let mut cut = text.len();
    for t in KLAUSEL_TRENNER {
        if let Some(pos) = text.to_lowercase().find(t) {
            cut = cut.min(pos);
        }
    }
    text.truncate(cut);
    let mut text = text.trim().to_string();

    // Strip leading German articles / qualifiers.
    loop {
        let lower = text.to_lowercase();
        let mut stripped = false;
        for art in ARTIKEL {
            if lower.starts_with(art) {
                text = text[art.len()..].trim().to_string();
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }

    if !ist_gueltige_bedeutung(&text) {
        return None;
    }
    Some((text, end))
}

fn ist_gueltige_bedeutung(text: &str) -> bool {
    if text.chars().count() < 3 {
        return false;
    }
    if !text.chars().next().is_some_and(char::is_alphabetic) {
        return false;
    }
    if text.chars().any(|c| {
        matches!(
            c,
            '=' | '\\' | '^' | '{' | '}' | '/' | '*' | '+' | '<' | '>' | '_'
        ) || c.is_ascii_digit()
    }) {
        return false;
    }
    // Reject single-letter formula products like "m r v".
    if !text
        .split(|c: char| c.is_whitespace() || c == '-')
        .any(|w| w.chars().count() >= 4)
    {
        return false;
    }
    if !text.chars().any(char::is_lowercase) {
        return false;
    }
    let lower = text.to_lowercase();
    let erstes_wort = lower.split_whitespace().next().unwrap_or("");
    if EIGENSCHAFTEN.contains(&erstes_wort) || lower.starts_with("antwort ") {
        return false;
    }
    true
}

fn ist_griechisch(c: char) -> bool {
    matches!(c, 'α'..='ω' | 'Α'..='Ω' | 'µ' | 'ℏ' | 'ħ' | 'ϕ' | 'ϑ' | 'ϱ')
}

fn griechisch_zu_unicode(name: &str) -> Option<char> {
    GRIECHISCH.iter().find(|(n, _)| *n == name).map(|(_, c)| *c)
}

fn normalisiere_symbol(raw: &str) -> Option<String> {
    let norm = zeichen::normalisiere(raw).ok()?;
    let s = norm.trim().replace(' ', "");
    if s.is_empty() {
        return None;
    }

    // Optional LaTeX decorator prefix (`\mathcal{L}`, `\vec{L}`, `\hat{E}`, ...).
    let (deko, rest) = if let Some(after_bs) = s.strip_prefix('\\') {
        let cmd_end = after_bs
            .find(|c: char| !c.is_ascii_alphabetic())
            .unwrap_or(after_bs.len());
        let cmd = &after_bs[..cmd_end];
        if DEKORATOREN.contains(&cmd) {
            let after_cmd = &after_bs[cmd_end..];
            let chars: Vec<char> = after_cmd.chars().collect();
            if chars.first() == Some(&'{') {
                let close = schliessende_klammer(&chars, 0)?;
                let inner: String = chars[1..close].iter().collect();
                let tail: String = chars[close + 1..].iter().collect();
                let kern = format!("{inner}{tail}");
                (Some(cmd.to_string()), kern)
            } else {
                return None;
            }
        } else {
            (None, s.clone())
        }
    } else {
        (None, s.clone())
    };

    // Split optional subscript (`_...`) and prime suffix (`'`).
    let (basis_raw, suffix_raw) = match rest.find(['_', '\'']) {
        Some(pos) => (&rest[..pos], &rest[pos..]),
        None => (rest.as_str(), ""),
    };

    let basis = if let Some(cmd) = basis_raw.strip_prefix('\\') {
        if let Some(c) = griechisch_zu_unicode(cmd) {
            c.to_string()
        } else if cmd == "hbar" {
            "ℏ".to_string()
        } else if cmd == "ell" {
            "ℓ".to_string()
        } else {
            return None;
        }
    } else {
        let mut chs = basis_raw.chars();
        let c = chs.next()?;
        if chs.next().is_some() {
            return None;
        }
        if c == 'ħ' {
            "ℏ".to_string()
        } else if c.is_ascii_alphabetic() || ist_griechisch(c) {
            c.to_string()
        } else {
            return None;
        }
    };

    // Collapse single-character subscript braces (`L_{z}` -> `L_z`).
    let suffix = if let Some(sub) = suffix_raw.strip_prefix("_{") {
        if let Some((inner, tail)) = sub.split_once('}') {
            if inner.chars().count() == 1 {
                format!("_{inner}{tail}")
            } else {
                suffix_raw.to_string()
            }
        } else {
            return None;
        }
    } else {
        suffix_raw.to_string()
    };

    let ergebnis = match deko {
        Some(d) => format!("\\{d}{{{basis}}}{suffix}"),
        None => format!("{basis}{suffix}"),
    };
    Some(ergebnis)
}

fn schliessende_klammer(chars: &[char], open: usize) -> Option<usize> {
    let mut tiefe = 0usize;
    for (j, &c) in chars.iter().enumerate().skip(open) {
        match c {
            '{' => tiefe += 1,
            '}' => {
                tiefe -= 1;
                if tiefe == 0 {
                    return Some(j);
                }
            }
            _ => {}
        }
    }
    None
}

// --- QM operator sign / `i`-factor check (#1926) ---

/// Checks Hermitian QM operator definitions and squares for sign / `i`-factor
/// errors (`\hat{E} = i\hbar \partial_t`, `\hat{p} = -i\hbar \nabla`,
/// `(i)^2 = (-i)^2 = -1`, e.g. `\hat{E}^2 = -\hbar^2 \partial_t^2`).
pub fn pruefe_qm_vorzeichen(text: &str) -> Vec<SymbolHinweis> {
    let norm = normalisiere_mathe(text);
    let mut hinweise = Vec::new();
    let teile: Vec<&str> = norm.split('=').collect();
    if teile.len() < 2 {
        return hinweise;
    }

    for fenster in teile.windows(2) {
        let lhs_raw = fenster[0].trim_end();
        let rhs_raw = fenster[1].trim_start();
        // Skip `==`, `!=`, `<=`, `>=`.
        if lhs_raw.ends_with(['!', '<', '>']) || rhs_raw.starts_with('=') {
            continue;
        }
        let lhs = letzte_formel_seite(lhs_raw);
        let rhs = erste_formel_seite(rhs_raw);
        if lhs.is_empty() || rhs.is_empty() {
            continue;
        }

        if let Some(h) = pruefe_qm_gleichung(&lhs, &rhs) {
            hinweise.push(h);
        }
    }

    hinweise
}

fn normalisiere_mathe(text: &str) -> String {
    let base = zeichen::normalisiere(text).unwrap_or_else(|_| text.to_string());
    let mut s = base
        .replace(['ħ', 'ℏ'], "\\hbar")
        .replace('∂', "\\partial")
        .replace('∇', "\\nabla")
        .replace('Δ', "\\Delta")
        .replace("^{2}", "^2")
        .replace([' ', '\t', '*'], "");
    // Canonicalize vector/bold wrappers on the momentum operator.
    for p in [
        "\\hat{\\vec{p}}",
        "\\vec{\\hat{p}}",
        "\\hat{\\mathbf{p}}",
        "\\mathbf{\\hat{p}}",
    ] {
        s = s.replace(p, "\\hat{p}");
    }
    // Canonicalize common derivative fractions.
    for var in ["t", "x", "y", "z"] {
        s = s.replace(
            &format!("\\frac{{\\partial^2}}{{\\partial{var}^2}}"),
            &format!("\\partial_{var}^2"),
        );
        s = s.replace(
            &format!("\\frac{{\\partial}}{{\\partial{var}}}"),
            &format!("\\partial_{var}"),
        );
    }
    s
}

fn letzte_formel_seite(s: &str) -> String {
    let s = s.trim_end_matches(':');
    let start = s
        .rfind(['\n', '\r', ',', ';', ':', '?', '!'])
        .map(|p| p + 1)
        .unwrap_or(0);
    s[start..].to_string()
}

fn erste_formel_seite(s: &str) -> String {
    let end = s
        .find(['\n', '\r', ',', ';', ':', '?', '!'])
        .unwrap_or(s.len());
    s[..end].to_string()
}

fn pruefe_qm_gleichung(lhs: &str, rhs: &str) -> Option<SymbolHinweis> {
    // 1. Standalone `i^2 = +1` / `(i)^2 = 1` / `(-i)^2 = 1`.
    if lhs.ends_with("(-i)^2") || lhs.ends_with("(i)^2") || lhs.ends_with("i^2") {
        // Ensure we don't match e.g. `pi^2` when checking `i^2`.
        let valid_lhs = lhs.ends_with("(-i)^2")
            || lhs.ends_with("(i)^2")
            || lhs == "i^2"
            || lhs
                .strip_suffix("i^2")
                .is_some_and(|p| !p.chars().last().is_some_and(|c| c.is_ascii_alphabetic()));
        if valid_lhs && (rhs == "1" || rhs == "+1") {
            return Some(qm_hinweis(
                "i^2",
                "Vorzeichen-/i-Faktor-Fehler: (i)^2 = (-i)^2 = -1, nicht +1.",
            ));
        }
    }

    // 2. Squared operators: `(i\hbar \partial_t)^2`, `(-i\hbar \nabla)^2`, `\hat{E}^2`, `\hat{p}^2`.
    if lhs.ends_with("(i\\hbar\\partial_t)^2") || lhs.ends_with("\\hat{E}^2") {
        return pruefe_quadrat_rhs(
            "\\hat{E}^2",
            rhs,
            "\\hbar^2\\partial_t^2",
            "\\hat{E}^2 = -\\hbar^2 \\partial_t^2",
        );
    }
    if lhs.ends_with("(-i\\hbar\\nabla)^2") || lhs.ends_with("\\hat{p}^2") {
        if let Some(h) = pruefe_quadrat_rhs(
            "\\hat{p}^2",
            rhs,
            "\\hbar^2\\nabla^2",
            "\\hat{p}^2 = -\\hbar^2 \\nabla^2",
        ) {
            return Some(h);
        }
        return pruefe_quadrat_rhs(
            "\\hat{p}^2",
            rhs,
            "\\hbar^2\\Delta",
            "\\hat{p}^2 = -\\hbar^2 \\Delta",
        );
    }
    for komponente in ["x", "y", "z"] {
        let lhs_k = format!("\\hat{{p}}_{komponente}^2");
        if lhs.ends_with(&lhs_k) {
            let kern = format!("\\hbar^2\\partial_{komponente}^2");
            let soll = format!("\\hat{{p}}_{komponente}^2 = -\\hbar^2 \\partial_{komponente}^2");
            return pruefe_quadrat_rhs(&lhs_k, rhs, &kern, &soll);
        }
    }

    // 3. Linear energy operator: `\hat{E} = i\hbar \partial_t` (or `\frac{\hbar}{-i}\partial_t`).
    if lhs.ends_with("\\hat{E}")
        && (rhs.starts_with("-i\\hbar\\partial_t")
            || rhs.starts_with("\\hbar\\partial_t")
            || rhs.starts_with("-\\hbar\\partial_t")
            || rhs.starts_with("\\frac{\\hbar}{i}\\partial_t"))
    {
        return Some(qm_hinweis(
            "\\hat{E}",
            "Vorzeichen-/i-Faktor-Fehler beim Energieoperator: korrekt ist \\hat{E} = i\\hbar \\partial_t.",
        ));
    }

    // 4. Linear momentum operator: `\hat{p} = -i\hbar \nabla` (or `\frac{\hbar}{i}\nabla`).
    if lhs.ends_with("\\hat{p}")
        && (rhs.starts_with("i\\hbar\\nabla")
            || rhs.starts_with("+i\\hbar\\nabla")
            || rhs.starts_with("\\hbar\\nabla")
            || rhs.starts_with("-\\hbar\\nabla")
            || rhs.starts_with("-\\frac{\\hbar}{i}\\nabla"))
    {
        return Some(qm_hinweis(
            "\\hat{p}",
            "Vorzeichen-/i-Faktor-Fehler beim Impulsoperator: korrekt ist \\hat{p} = -i\\hbar \\nabla.",
        ));
    }
    for komponente in ["x", "y", "z"] {
        let lhs_k = format!("\\hat{{p}}_{komponente}");
        if lhs.ends_with(&lhs_k) {
            let p_pos = format!("i\\hbar\\partial_{komponente}");
            let p_plus = format!("+i\\hbar\\partial_{komponente}");
            let p_no_i = format!("\\hbar\\partial_{komponente}");
            let p_neg_no_i = format!("-\\hbar\\partial_{komponente}");
            let p_bad_frac = format!("-\\frac{{\\hbar}}{{i}}\\partial_{komponente}");
            if rhs.starts_with(&p_pos)
                || rhs.starts_with(&p_plus)
                || rhs.starts_with(&p_no_i)
                || rhs.starts_with(&p_neg_no_i)
                || rhs.starts_with(&p_bad_frac)
            {
                return Some(qm_hinweis(
                    &lhs_k,
                    format!(
                        "Vorzeichen-/i-Faktor-Fehler beim Impulsoperator: korrekt ist \\hat{{p}}_{komponente} = -i\\hbar \\partial_{komponente}."
                    ),
                ));
            }
        }
    }

    None
}

fn pruefe_quadrat_rhs(symbol: &str, rhs: &str, kern: &str, soll: &str) -> Option<SymbolHinweis> {
    let falsch_vorne = [
        kern.to_string(),
        format!("+{kern}"),
        format!("i{kern}"),
        format!("-i{kern}"),
        format!("+i{kern}"),
    ];
    if falsch_vorne.iter().any(|p| rhs.starts_with(p.as_str())) {
        return Some(qm_hinweis(
            symbol,
            format!(
                "Vorzeichen-/i-Faktor-Fehler beim Quadrieren: (i)^2 = (-i)^2 = -1, korrekt ist {soll}."
            ),
        ));
    }
    None
}

fn qm_hinweis(symbol: &str, meldung: impl Into<String>) -> SymbolHinweis {
    SymbolHinweis {
        art: SymbolHinweisArt::VorzeichenIFaktor,
        symbol: symbol.to_string(),
        meldung: meldung.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // --- Symbol collisions (#1931) ---

    #[test]
    fn detects_lagrange_and_angular_momentum_collision() {
        let text = "In diesem Abschnitt gilt:\n- $L$: Lagrange-Funktion\n- $L$: Drehimpuls\n";
        let h = pruefe_symbolkollisionen(text);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].art, SymbolHinweisArt::Symbolkollision);
        assert_eq!(h[0].symbol, "L");
        assert!(h[0].meldung.contains("Lagrange-Funktion"), "{h:?}");
        assert!(h[0].meldung.contains("Drehimpuls"), "{h:?}");
    }

    #[test]
    fn detects_collision_in_prose_and_equations() {
        let prose = "Hier ist $L$ die Lagrange-Funktion und $L$ bezeichnet den Drehimpuls.";
        let h = pruefe_symbolkollisionen(prose);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "L");

        let eq = "L = Lagrange-Funktion; L = Drehimpuls.";
        let h = pruefe_symbolkollisionen(eq);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "L");

        let e_feld = "$E$ = elektrische Feldstärke, $E$ = Energie.";
        let h = pruefe_symbolkollisionen(e_feld);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "E");
    }

    #[test]
    fn detects_collision_inside_html_tile() {
        let html = "<ul><li><b>$p$</b>: Impuls</li><li><b>$p$</b>: Druck</li></ul>";
        let h = pruefe_symbolkollisionen(html);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "p");
    }

    #[test]
    fn disambiguated_symbols_do_not_collide() {
        let text = r#"
- $\mathcal{L}$: Lagrange-Funktion
- $\vec{L}$: Drehimpuls
- $L_z$: Drehimpuls-Komponente
- $L$: Länge des Kastens
"#;
        assert!(pruefe_symbolkollisionen(text).is_empty());

        let indexed =
            "- $p_x$: Impuls\n- $p_0$: Druck\n- $E_k$: Energie\n- $E_0$: elektrische Feldstärke";
        assert!(pruefe_symbolkollisionen(indexed).is_empty());
    }

    #[test]
    fn repeated_or_refined_same_meaning_does_not_collide() {
        let text = r#"
- $L$: Lagrange-Funktion
- $L$: die Lagrangefunktion
- $E$: Energie
- $E$: Gesamtenergie
- $p$: Impuls
- $p$: Impuls des Teilchens
"#;
        assert!(pruefe_symbolkollisionen(text).is_empty());
    }

    #[test]
    fn ignores_properties_formulas_and_prose_words() {
        let text = r#"
Hinweis: Schritt 1 erklärt die Formel.
- $E$ ist reell und $E$ ist erhalten.
- $E = E_k + E_p$
- $L = m r v$
- $L = 0$
- $A$: Antwort A
A: Erste Option
B: Zweite Option
"#;
        assert!(pruefe_symbolkollisionen(text).is_empty());
    }

    #[test]
    fn detects_mixed_unicode_and_latex_greek_collision() {
        let text = "- $\\omega$: Kreisfrequenz\n- $ω$: Raumwinkel";
        let h = pruefe_symbolkollisionen(text);
        assert_eq!(h.len(), 1, "{h:?}");
    }

    #[test]
    fn detects_electric_vs_magnetic_field_collision() {
        let text = "- $E$: elektrische Feldstärke\n- $E$: magnetische Feldstärke";
        let h = pruefe_symbolkollisionen(text);
        assert_eq!(h.len(), 1, "{h:?}");
    }

    #[test]
    fn handles_html_inequality_without_stripping_math() {
        let text = "<p>Für $E < 0$ gilt: $E$ = Energie und $E$ = elektrische Feldstärke.</p>";
        let h = pruefe_symbolkollisionen(text);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "E");
    }

    // --- QM operator sign & i-factor (#1926) ---

    #[test]
    fn accepts_correct_hermitian_qm_operators_and_squares() {
        let valid = [
            r"\hat{E} = i\hbar \partial_t",
            r"\hat{E} = +i\hbar \frac{\partial}{\partial t}",
            r"\hat{E} = \frac{\hbar}{-i}\partial_t",
            r"\hat{p} = -i\hbar \nabla",
            r"\hat{\mathbf{p}} = -i\hbar \nabla",
            r"\hat{\vec{p}} = -i\hbar \nabla",
            r"\hat{p}_x = -i\hbar \partial_x",
            r"\hat{p}_y = -i\hbar \frac{\partial}{\partial y}",
            r"\hat{p} = \frac{\hbar}{i}\nabla",
            r"\hat{E}^2 = -\hbar^2 \partial_t^2",
            r"\hat{E}^2 = (i\hbar \partial_t)^2 = -\hbar^2 \partial_t^2",
            r"\hat{p}^2 = -\hbar^2 \nabla^2",
            r"\hat{p}^2 = -\hbar^2 \Delta",
            r"\hat{p}_x^2 = -\hbar^2 \partial_x^2",
            r"(i\hbar \partial_t)^2 = -\hbar^2 \partial_t^2",
            r"(-i\hbar \nabla)^2 = -\hbar^2 \nabla^2",
            r"i^2 = -1",
            r"(-i)^2 = -1",
            r"\hat{H} = -\frac{\hbar^2}{2m}\nabla^2 + V(x)",
            r"i\hbar \partial_t \psi = \hat{H}\psi",
            r"\hat{E} = iħ ∂_t",
            r"\hat{E}^2 = −ħ² ∂_t²",
        ];
        for expr in valid {
            let h = pruefe_qm_vorzeichen(expr);
            assert!(h.is_empty(), "fälschlich gemeldet für `{expr}`: {h:?}");
        }
    }

    #[test]
    fn catches_energy_operator_sign_and_missing_i_errors() {
        for bad in [
            r"\hat{E} = -i\hbar \partial_t",
            r"\hat{E} = -i\hbar \frac{\partial}{\partial t}",
            r"\hat{E} = \hbar \partial_t",
            r"\hat{E} = -\hbar \partial_t",
            r"\hat{E} = \frac{\hbar}{i}\partial_t",
            r"$\hat{E} = -iħ ∂_t$",
        ] {
            let h = pruefe_qm_vorzeichen(bad);
            assert_eq!(h.len(), 1, "erwartet Fehler für `{bad}`: {h:?}");
            assert_eq!(h[0].art, SymbolHinweisArt::VorzeichenIFaktor);
        }
    }

    #[test]
    fn catches_momentum_operator_sign_and_missing_i_errors() {
        for bad in [
            r"\hat{p} = i\hbar \nabla",
            r"\hat{p} = +i\hbar \nabla",
            r"\hat{\vec{p}} = i\hbar \nabla",
            r"\hat{p}_x = i\hbar \partial_x",
            r"\hat{p}_z = +i\hbar \frac{\partial}{\partial z}",
            r"\hat{p} = \hbar \nabla",
            r"\hat{p} = -\hbar \nabla",
            r"\hat{p} = -\frac{\hbar}{i}\nabla",
        ] {
            let h = pruefe_qm_vorzeichen(bad);
            assert_eq!(h.len(), 1, "erwartet Fehler für `{bad}`: {h:?}");
            assert_eq!(h[0].art, SymbolHinweisArt::VorzeichenIFaktor);
        }
    }

    #[test]
    fn catches_operator_square_and_i_squared_sign_errors() {
        for bad in [
            r"\hat{E}^2 = \hbar^2 \partial_t^2",
            r"\hat{E}^2 = +\hbar^2 \partial_t^2",
            r"\hat{E}^2 = i\hbar^2 \partial_t^2",
            r"\hat{E}^2 = -i\hbar^2 \partial_t^2",
            r"\hat{E}^2 = (i\hbar \partial_t)^2 = \hbar^2 \partial_t^2",
            r"(i\hbar \partial_t)^2 = +\hbar^2 \partial_t^2",
            r"(-i\hbar \nabla)^2 = \hbar^2 \nabla^2",
            r"\hat{p}^2 = \hbar^2 \nabla^2",
            r"\hat{p}^2 = +\hbar^2 \nabla^2",
            r"\hat{p}^2 = \hbar^2 \Delta",
            r"\hat{p}_x^2 = \hbar^2 \partial_x^2",
            r"\hat{E}^2 = ħ² ∂_t²",
            r"i^2 = 1",
            r"(i)^2 = +1",
            r"(-i)^2 = 1",
        ] {
            let h = pruefe_qm_vorzeichen(bad);
            assert_eq!(h.len(), 1, "erwartet Fehler für `{bad}`: {h:?}");
            assert_eq!(h[0].art, SymbolHinweisArt::VorzeichenIFaktor);
        }
    }

    #[test]
    fn combined_check_reports_both_findings() {
        let text = r#"
- $L$: Lagrange-Funktion
- $L$: Drehimpuls
Leitfrage: Was ergibt $\hat{E}^2 = +\hbar^2 \partial_t^2$?
"#;
        let h = pruefe_physik_kachel(text);
        assert!(
            h.iter().any(|x| x.art == SymbolHinweisArt::Symbolkollision),
            "{h:?}"
        );
        assert!(
            h.iter()
                .any(|x| x.art == SymbolHinweisArt::VorzeichenIFaktor),
            "{h:?}"
        );
    }
}
