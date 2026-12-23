//! Deterministic didactic checks for physics tiles, explanations, and guiding
//! questions (0.9, DID-SYM):
//!
//! 1. **Symbol collisions (#1931):** detects when the same formula symbol is
//!    defined with two contradictory meanings inside one tile or explanation
//!    without disambiguation (index, `\mathcal`, `\vec`, …), e.g. `L` as both
//!    Lagrange function and angular momentum. Recognizes list/colon, `=`, `:=`,
//!    `\equiv`, verb connectors (`ist`/`sei` with article, `steht für`,
//!    `bezeichnet`, `bedeutet`), German V2 order, dashes (`–`/`—`/` - `),
//!    parenthetical definitions (`$L$ (Drehimpuls)`), Markdown/HTML legend
//!    tables, "meaning before symbol" (`Die Lagrange-Funktion $L$`,
//!    `Drehimpuls L`), and the canonical polar-coordinate Lagrangian
//!    `$L = ... - V(r)$`.
//!    *Limits:* free prose without a clear noun/symbol pattern and multi-tile
//!    collisions across separate tiles are not detected.
//! 2. **QM operator sign / `i`-factor (#1926):** detects sign or missing-`i`
//!    errors in Hermitian quantum mechanics operators (`\hat{E} = i\hbar \partial_t`,
//!    `\hat{p} = -i\hbar \nabla`, optional trailing wavefunction `\psi`),
//!    their squares (`i^2 = (-i)^2 = -1`, `\hat{E}^2 = -\hbar^2 \partial_t^2`,
//!    `\hat{p}^2 = -\hbar^2 \nabla^2`), and the quantized electric field operator
//!    (`\hat{\vec{E}} = i\varepsilon_\omega(\hat{a}\vec{f} - \hat{a}^\dagger\vec{f}^*)`,
//!    as well as unphased mode-function squares `(\hat{a}\cdots + \hat{a}^\dagger\cdots)^2`).
//!    *Limits:* bare quadrature combinations `(\hat{a} + \hat{a}^\dagger)^2` without
//!    mode functions or ellipses are allowed (valid for `\hat{X}`); arbitrary
//!    symbolic algebra is not performed.
//!
//! Works on Markdown, plain text, and HTML fragments (`<style>` is stripped;
//! from `<script>` only `Erklaer.regler` `titel:` labels are inspected).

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

/// Strips HTML tags while preserving math inequalities like `E < 0`, converting
/// table cells to ` | ` so legend tables share the Markdown table parser, and
/// keeping only `titel:` labels from `<script>` blocks (e.g. `Erklaer.regler`).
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
                    let ist_ende = tag.starts_with('/');
                    if !ist_ende && (name == "style" || name == "script") {
                        let body_start = i + 1 + rel_end + 1;
                        let body_end = finde_schliess_tag(&chars, body_start, &name);
                        if name == "script" {
                            let js: String = chars[body_start..body_end].iter().collect();
                            extrahiere_regler_titel(&js, &mut out);
                        }
                        if let Some(close_rel) = chars[body_end..].iter().position(|&c| c == '>') {
                            i = body_end + close_rel + 1;
                        } else {
                            i = chars.len();
                        }
                        continue;
                    }
                    match name.as_str() {
                        "br" | "p" | "li" | "div" | "tr" | "h1" | "h2" | "h3" | "h4" => {
                            out.push('\n');
                        }
                        "td" | "th" => {
                            if ist_ende {
                                out.push_str(" | ");
                            } else {
                                out.push(' ');
                            }
                        }
                        _ => out.push(' '),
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
        .replace("&ndash;", "–")
        .replace("&mdash;", "—")
}

fn finde_schliess_tag(chars: &[char], start: usize, tag_name: &str) -> usize {
    let nadel = format!("</{tag_name}");
    let nadel_len = nadel.len();
    let mut i = start;
    while i + nadel_len <= chars.len() {
        if chars[i] == '<' && chars[i + 1] == '/' {
            let cand: String = chars[i..i + nadel_len].iter().collect();
            if cand.eq_ignore_ascii_case(&nadel) {
                return i;
            }
        }
        i += 1;
    }
    chars.len()
}

/// Extracts `titel: "..."` values from `Erklaer.regler(...)` calls inside `<script>`.
fn extrahiere_regler_titel(js: &str, out: &mut String) {
    for zeile in js.lines() {
        if !zeile.contains("Erklaer.regler") {
            continue;
        }
        let Some(pos) = zeile.find("titel") else {
            continue;
        };
        let rest = zeile[pos + "titel".len()..].trim_start();
        let Some(rest) = rest.strip_prefix(':') else {
            continue;
        };
        let rest = rest.trim_start();
        let Some(quote) = rest.chars().next().filter(|&c| c == '"' || c == '\'') else {
            continue;
        };
        if let Some(end) = rest[1..].find(quote) {
            out.push('\n');
            out.push_str(&rest[1..1 + end]);
            out.push('\n');
        }
    }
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

/// Filler adverbs allowed between `ist`/`sei` and a defining article.
const FUELLWOERTER: &[&str] = &[
    "hier ",
    "dabei ",
    "stets ",
    "immer ",
    "meist ",
    "also ",
    "nun ",
    "jetzt ",
    "somit ",
    "damit ",
    "noch ",
    "auch ",
    "dann ",
    "daher ",
    "folglich ",
    "genau ",
    "einfach ",
];

/// Generic meta-nouns that never denote a physical quantity in "noun $sym$".
const GENERISCHE_NOMEN: &[&str] = &[
    "symbol",
    "zeichen",
    "größe",
    "variable",
    "konstante",
    "parameter",
    "wert",
    "zahl",
    "nummer",
    "index",
    "exponent",
    "faktor",
    "term",
    "summand",
    "ausdruck",
    "formel",
    "gleichung",
    "bedingung",
    "annahme",
    "näherung",
    "ergebnis",
    "lösung",
    "antwort",
    "frage",
    "option",
    "hinweis",
    "legende",
    "regler",
    "kachel",
    "schritt",
    "aufgabe",
    "teil",
    "abschnitt",
    "kapitel",
    "spalte",
    "zeile",
    "beispiel",
    "abbildung",
    "bild",
    "grafik",
    "fall",
    "punkt",
    "stelle",
    "position",
    "ort",
    "richtung",
    "komponente",
    "achse",
    "ebene",
    "gerade",
    "kurve",
    "linie",
    "fläche",
    "seite",
    "ecke",
    "kante",
    "knoten",
    "bereich",
    "intervall",
    "funktion",
    "vektor",
    "skalar",
    "operator",
    "matrix",
    "tensor",
    "menge",
    "klasse",
    "typ",
    "art",
    "form",
    "zustand",
    "prozess",
    "vorgang",
    "änderung",
    "differenz",
    "summe",
    "produkt",
    "quotient",
    "ableitung",
    "integral",
    "koordinaten",
    "polarkoordinaten",
    "vorzeichen",
    "einheit",
    "satz",
    "lemma",
    "korollar",
    "beweis",
    "überblick",
    "definition",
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

const EINHEITEN_KURZ: &[&str] = &[
    "m", "cm", "mm", "km", "nm", "s", "ms", "min", "h", "kg", "g", "mg", "n", "j", "ev", "kev",
    "mev", "gev", "w", "kw", "hz", "khz", "mhz", "ghz", "pa", "bar", "v", "mv", "kv", "a", "ma",
    "c", "f", "t", "k", "mol", "rad", "deg", "ohm",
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
    let a_compact: String = a.chars().filter(|c| c.is_alphanumeric()).collect();
    let b_compact: String = b.chars().filter(|c| c.is_alphanumeric()).collect();
    if a_compact == b_compact {
        return true;
    }
    let a_worte: Vec<&str> = a.split_whitespace().collect();
    let b_worte: Vec<&str> = b.split_whitespace().collect();
    // Single-word refinements like "energie" vs. "gesamtenergie".
    if a_worte.len() == 1 && b_worte.len() == 1 {
        let (kurz, lang) = if a_compact.len() <= b_compact.len() {
            (&a_compact, &b_compact)
        } else {
            (&b_compact, &a_compact)
        };
        if kurz.chars().count() >= 5 && lang.contains(kurz.as_str()) {
            return true;
        }
    }
    // Multi-word refinements with the same head noun when one side is only that noun
    // ("masse" vs. "träge masse", "energie" vs. "kinetische energie"), while
    // "elektrische feldstärke" vs. "magnetische feldstärke" still collides.
    if (a_worte.len() == 1 && b_worte.len() > 1) || (b_worte.len() == 1 && a_worte.len() > 1) {
        let (kurz, lang) = if a_worte.len() == 1 {
            (a_worte[0], &b_worte)
        } else {
            (b_worte[0], &a_worte)
        };
        if let Some(&hauptwort) = lang.last() {
            if kurz == hauptwort {
                return true;
            }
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
    // Legend table row (Markdown or converted HTML `<tr><td>…</td><td>…</td></tr>`).
    if let Some(paar) = extrahiere_tabellenzeile(zeile) {
        return vec![paar];
    }

    let mut out = Vec::new();
    let chars: Vec<char> = zeile.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        // 1. Math-delimited symbol or canonical Lagrangian formula: `$L$`, `$L = T - V$`, ...
        if chars[i] == '$' && (i == 0 || chars[i - 1] != '\\') {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '$') {
                let inner: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                let after = i + 1 + rel_end + 1;
                if let Some(lagrange) = erkenne_lagrange_formel(inner.trim()) {
                    out.push(lagrange);
                    i = after;
                    continue;
                }
                if let Some(sym) = normalisiere_symbol(inner.trim()) {
                    if let Some((bed, next)) = lies_verbinder_und_bedeutung(&chars, after, true) {
                        out.push((sym, bed));
                        i = next;
                        continue;
                    }
                    if vorangehendes_ist_oder_sei(&chars, i) {
                        if let Some((bed, next)) = lies_bedeutung(&chars, after, true) {
                            out.push((sym, bed));
                            i = next;
                            continue;
                        }
                    }
                    if let Some(bed) = bedeutung_vor_symbol(&chars, i) {
                        out.push((sym, bed));
                        i = after;
                        continue;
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
                    // "Drehimpuls L" (only uppercase or Greek bare symbols to avoid prose noise).
                    let erst = sym.chars().find(|c| c.is_alphabetic());
                    if erst.is_some_and(|c| c.is_ascii_uppercase() || ist_griechisch(c)) {
                        if let Some(bed) = bedeutung_vor_symbol(&chars, i) {
                            out.push((sym, bed));
                            i = after;
                            continue;
                        }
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

/// Parses a two-column legend row like `| $L$ | Lagrange-Funktion |`.
fn extrahiere_tabellenzeile(zeile: &str) -> Option<(String, String)> {
    if !zeile.contains('|') {
        return None;
    }
    let zellen: Vec<&str> = zeile
        .trim()
        .trim_matches('|')
        .split('|')
        .map(str::trim)
        .collect();
    if zellen.len() < 2 {
        return None;
    }
    // Skip Markdown table separator rows (`| --- | --- |`).
    if zellen
        .iter()
        .all(|z| z.chars().all(|c| matches!(c, '-' | ':' | ' ')))
    {
        return None;
    }
    let sym_raw = zellen[0].trim_matches(|c: char| matches!(c, '$' | '*' | '_' | '`' | ' '));
    let sym = normalisiere_symbol(sym_raw)?;
    let bed_chars: Vec<char> = zellen[1].chars().collect();
    let (bed, _) = lies_bedeutung(&bed_chars, 0, false)?;
    Some((sym, bed))
}

/// Recognizes the canonical Lagrangian formula `L = T - V(...)` or polar-coordinate
/// `L = ... \dot{r}^2 + r^2\dot{\varphi}^2 ... - V(r)` (#1931).
fn erkenne_lagrange_formel(expr: &str) -> Option<(String, String)> {
    let kompakt = expr.replace([' ', '\t'], "");
    let (lhs, rhs) = kompakt.split_once('=')?;
    if lhs != "L" && lhs != "\\mathcal{L}" {
        return None;
    }
    let ist_t_minus_v = rhs.starts_with("T-V")
        || ((rhs.contains("\\dot{r}") || rhs.contains("\\dot{\\varphi}")) && rhs.contains("-V("));
    if ist_t_minus_v {
        return Some((lhs.to_string(), "Lagrange-Funktion".to_string()));
    }
    None
}

/// Handles "meaning before symbol", e.g. `Die Lagrange-Funktion $L$` or `Drehimpuls L`.
fn bedeutung_vor_symbol(chars: &[char], sym_start: usize) -> Option<String> {
    if sym_start == 0 {
        return None;
    }
    let before = chars[..sym_start]
        .iter()
        .collect::<String>()
        .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '_'))
        .to_string();
    if before.is_empty() {
        return None;
    }
    // Cut at the start of the current clause.
    let seg = before
        .rsplit(['.', '!', '?', ';', ':', ',', '|', '\n', '(', ')'])
        .next()
        .unwrap_or(&before)
        .trim();
    let words: Vec<&str> = seg.split_whitespace().collect();
    let nomen = *words.last()?;
    if nomen.chars().count() < 4
        || !nomen.chars().next().is_some_and(char::is_uppercase)
        || !nomen.chars().any(char::is_lowercase)
        || !nomen.chars().all(|c| c.is_alphabetic() || c == '-')
    {
        return None;
    }
    let nomen_lower = nomen.to_lowercase();
    if GENERISCHE_NOMEN.contains(&nomen_lower.as_str()) {
        return None;
    }
    // Include one preceding lowercase adjective ("elektrische Feldstärke $E$").
    let phrase = if words.len() >= 2 {
        let prev = words[words.len() - 2];
        let prev_lower = prev.to_lowercase();
        let ist_artikel_oder_fuell = ARTIKEL.iter().any(|a| a.trim() == prev_lower)
            || matches!(
                prev_lower.as_str(),
                "und"
                    | "oder"
                    | "sowie"
                    | "mit"
                    | "für"
                    | "von"
                    | "aus"
                    | "bei"
                    | "zur"
                    | "zum"
                    | "als"
                    | "ist"
                    | "sei"
                    | "in"
                    | "im"
                    | "an"
                    | "am"
                    | "auf"
                    | "auch"
                    | "hier"
            );
        if !ist_artikel_oder_fuell
            && prev.chars().count() >= 4
            && prev.chars().next().is_some_and(char::is_lowercase)
            && prev.chars().all(char::is_alphabetic)
        {
            format!("{prev} {nomen}")
        } else {
            nomen.to_string()
        }
    } else {
        nomen.to_string()
    };
    if !ist_gueltige_bedeutung(&phrase) {
        return None;
    }
    Some(phrase)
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
    if i >= chars.len() {
        return None;
    }

    // Parenthetical definition: `$L$ (Lagrange-Funktion)`.
    if chars[i] == '(' {
        let close_rel = chars[i + 1..].iter().position(|&c| c == ')')?;
        let inner: String = chars[i + 1..i + 1 + close_rel].iter().collect();
        let trimmed = inner.trim();
        if EINHEITEN_KURZ.contains(&trimmed.to_lowercase().as_str()) {
            return None;
        }
        let inner_chars: Vec<char> = trimmed.chars().collect();
        let (bed, _) = lies_bedeutung(&inner_chars, 0, false)?;
        return Some((bed, i + 1 + close_rel + 1));
    }

    let rest: String = chars[i..].iter().collect();
    let mut artikel_pflicht = false;

    let after_conn = if rest.starts_with(":=") {
        i + 2
    } else if rest.starts_with("\\equiv") {
        i + 6
    } else if rest.starts_with('≡')
        || (rest.starts_with('=') && !rest.starts_with("=="))
        || (doppelpunkt_erlaubt && rest.starts_with(':'))
        || rest.starts_with('–')
        || rest.starts_with('—')
        || (rest.starts_with("- ") && i > 0 && chars[i - 1].is_whitespace())
    {
        i + 1
    } else {
        let mut hit = None;
        for v in VERB_VERBINDER {
            if starts_with_ignore_case(&rest, v) {
                artikel_pflicht = *v == "ist " || *v == "sei ";
                hit = Some(i + v.chars().count());
                break;
            }
        }
        hit?
    };

    let (bed, end) = lies_bedeutung(chars, after_conn, artikel_pflicht)?;
    Some((bed, end))
}

fn lies_bedeutung(chars: &[char], start: usize, artikel_pflicht: bool) -> Option<(String, usize)> {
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

    // Trim trailing clause conjunctions using byte offsets directly on `text`
    // (safe for multi-byte case mappings like `ẞ` -> `ß`).
    let mut cut = text.len();
    for t in KLAUSEL_TRENNER {
        if let Some(pos) = finde_trenner_byte(&text, t) {
            cut = cut.min(pos);
        }
    }
    text.truncate(cut);
    let mut text = text.trim().to_string();

    // Skip filler adverbs like "hier" right after `ist`/`sei`.
    if artikel_pflicht {
        loop {
            let mut stripped = false;
            for fw in FUELLWOERTER {
                if let Some(rest) = strip_prefix_ignore_case(&text, fw) {
                    text = rest.trim().to_string();
                    stripped = true;
                    break;
                }
            }
            if !stripped {
                break;
            }
        }
    }

    // Strip leading German articles / qualifiers.
    let mut hatte_artikel = false;
    loop {
        let mut stripped = false;
        for art in ARTIKEL {
            if let Some(rest) = strip_prefix_ignore_case(&text, art) {
                text = rest.trim().to_string();
                hatte_artikel = true;
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }

    if artikel_pflicht && !hatte_artikel {
        return None;
    }

    if !ist_gueltige_bedeutung(&text) {
        return None;
    }
    Some((text, end))
}

/// Finds `trenner` (lowercase, starting with `' '`) case-insensitively and
/// returns its byte offset in the original `text` (UTF-8 boundary safe even for `ẞ`).
fn finde_trenner_byte(text: &str, trenner: &str) -> Option<usize> {
    let t_len = trenner.chars().count();
    text.char_indices().find_map(|(byte_pos, c)| {
        if c != ' ' {
            return None;
        }
        let mut it = text[byte_pos..].chars();
        let mut prefix = String::new();
        for _ in 0..t_len {
            prefix.push(it.next()?);
        }
        (prefix.to_lowercase() == trenner).then_some(byte_pos)
    })
}

fn starts_with_ignore_case(text: &str, prefix_lower: &str) -> bool {
    strip_prefix_ignore_case(text, prefix_lower).is_some()
}

fn strip_prefix_ignore_case<'a>(text: &'a str, prefix_lower: &str) -> Option<&'a str> {
    let p_len = prefix_lower.chars().count();
    let mut end_byte = 0usize;
    let mut prefix = String::new();
    let mut it = text.char_indices();
    for _ in 0..p_len {
        let (idx, c) = it.next()?;
        prefix.push(c);
        end_byte = idx + c.len_utf8();
    }
    (prefix.to_lowercase() == prefix_lower).then_some(&text[end_byte..])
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
    !text.to_lowercase().starts_with("antwort ")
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
/// `(i)^2 = (-i)^2 = -1`, `\hat{E}^2 = -\hbar^2 \partial_t^2`), as well as the
/// quantized electric field operator (`\hat{\vec{E}} = i\varepsilon_\omega(\hat{a}\vec{f} - \hat{a}^\dagger\vec{f}^*)`)
/// and unphased mode-function squares `(\hat{a}\cdots + \hat{a}^\dagger\cdots)^2`.
pub fn pruefe_qm_vorzeichen(text: &str) -> Vec<SymbolHinweis> {
    let bereinigt = entferne_html(text);
    let norm = normalisiere_mathe(&bereinigt);
    let mut hinweise = Vec::new();

    if pruefe_feldoperator_quadrat(&norm) {
        hinweise.push(qm_hinweis(
            "\\hat{\\vec{E}}",
            "Vorzeichen-/i-Faktor-Fehler beim Feldoperator (#1926): korrekt ist \\hat{\\vec{E}} = i\\varepsilon_\\omega(\\hat{a}\\vec{f} - \\hat{a}^\\dagger\\vec{f}^*) (mit i und Minuszeichen, da (i\\hat{a})^\\dagger = -i\\hat{a}^\\dagger und i^2 = -1).",
        ));
    }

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
            if !hinweise.iter().any(|x| x.meldung == h.meldung) {
                hinweise.push(h);
            }
        }
    }

    hinweise
}

/// Detects `(\hat{a}\cdots + \hat{a}^\dagger\cdots)^2` or `(\hat{a}\vec{f} + \hat{a}^\dagger\vec{f}^*)^2`
/// without the factor `i` and minus sign (#1926). Bare quadratures like `(\hat{a} + \hat{a}^\dagger)^2`
/// without mode functions or ellipses are not flagged.
fn pruefe_feldoperator_quadrat(norm: &str) -> bool {
    let mut rest = norm;
    while let Some(open) = rest.find('(') {
        let inner_start = open + 1;
        let Some(rel_close) = finde_passende_klammer_rund(&rest[inner_start..]) else {
            break;
        };
        let inner = &rest[inner_start..inner_start + rel_close];
        let after = &rest[inner_start + rel_close + 1..];
        if after.starts_with("^2") {
            let hat_a_und_dagger =
                inner.contains("\\hat{a}") && inner.contains("\\hat{a}^\\dagger");
            let hat_moden = inner.contains("\\cdots")
                || inner.contains("...")
                || inner.contains('…')
                || inner.contains("\\vec{f}")
                || inner.contains("f^*");
            let hat_plus_statt_minus = inner.contains("+\\hat{a}^\\dagger")
                || (!inner.contains("-\\hat{a}^\\dagger") && inner.contains('+'));
            if hat_a_und_dagger && hat_moden && hat_plus_statt_minus {
                return true;
            }
        }
        rest = &rest[inner_start..];
    }
    false
}

fn finde_passende_klammer_rund(s: &str) -> Option<usize> {
    let mut tiefe = 1usize;
    for (idx, c) in s.char_indices() {
        match c {
            '(' => tiefe += 1,
            ')' => {
                tiefe -= 1;
                if tiefe == 0 {
                    return Some(idx);
                }
            }
            _ => {}
        }
    }
    None
}

fn normalisiere_mathe(text: &str) -> String {
    let base = zeichen::normalisiere(text).unwrap_or_else(|_| text.to_string());
    let s = base
        .replace("\\dfrac", "\\frac")
        .replace("\\tfrac", "\\frac")
        .replace(['ħ', 'ℏ'], "\\hbar")
        .replace('∂', "\\partial")
        .replace('∇', "\\nabla")
        .replace('Δ', "\\Delta")
        .replace("^{2}", "^2")
        .replace("^{\\dagger}", "^\\dagger")
        .replace("^†", "^\\dagger");
    // Wrap unbraced `\hat p`, `\hat E`, `\hat a`, `\vec f` before stripping whitespace.
    let s = klammere_kurze_dekoratoren(&s);
    let mut s = s.replace([' ', '\t', '*'], "");
    // Canonicalize vector/bold wrappers on momentum and electric-field operators.
    for (alt, neu) in [
        ("\\hat{\\vec{p}}", "\\hat{p}"),
        ("\\vec{\\hat{p}}", "\\hat{p}"),
        ("\\hat{\\mathbf{p}}", "\\hat{p}"),
        ("\\mathbf{\\hat{p}}", "\\hat{p}"),
        ("\\hat{\\vec{E}}", "\\hat{E}"),
        ("\\vec{\\hat{E}}", "\\hat{E}"),
        ("\\hat{\\mathbf{E}}", "\\hat{E}"),
        ("\\mathbf{\\hat{E}}", "\\hat{E}"),
    ] {
        s = s.replace(alt, neu);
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

/// Turns `\hat p` / `\hat E` / `\hat a` / `\vec f` into `\hat{p}` etc.
fn klammere_kurze_dekoratoren(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len() + 8);
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' {
            let mut end = i + 1;
            while end < chars.len() && chars[end].is_ascii_alphabetic() {
                end += 1;
            }
            let cmd: String = chars[i + 1..end].iter().collect();
            if matches!(cmd.as_str(), "hat" | "vec") {
                let mut j = end;
                while j < chars.len() && chars[j].is_whitespace() {
                    j += 1;
                }
                if let Some(&c) = chars.get(j) {
                    let next = chars.get(j + 1).copied();
                    if c.is_ascii_alphabetic() && !next.is_some_and(|n| n.is_ascii_alphabetic()) {
                        out.push('\\');
                        out.push_str(&cmd);
                        out.push('{');
                        out.push(c);
                        out.push('}');
                        i = j + 1;
                        continue;
                    }
                }
            }
            out.extend(&chars[i..end]);
            i = end;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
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

/// Strips a trailing wavefunction like `\psi`, `\Psi`, `\varphi`, `\phi` (with optional `(...)`).
fn ohne_wellenfunktion(lhs: &str) -> &str {
    let s = if lhs.ends_with(')') {
        lhs.rfind('(').map_or(lhs, |idx| &lhs[..idx])
    } else {
        lhs
    };
    for wf in ["\\varphi", "\\psi", "\\Psi", "\\phi"] {
        if let Some(rest) = s.strip_suffix(wf) {
            return rest;
        }
    }
    lhs
}

/// Matches `rhs` starting with `prefix` unless immediately divided (`\hbar\nabla/i`).
fn startet_nicht_dividiert(rhs: &str, prefix: &str) -> bool {
    rhs.strip_prefix(prefix)
        .is_some_and(|rest| !rest.starts_with('/'))
}

fn pruefe_qm_gleichung(lhs: &str, rhs: &str) -> Option<SymbolHinweis> {
    // 1. Standalone `i^2 = +1` / `(i)^2 = 1` / `(-i)^2 = 1`.
    if lhs.ends_with("(-i)^2") || lhs.ends_with("(i)^2") || lhs.ends_with("i^2") {
        // Ensure we don't match e.g. `pi^2` or subscripted indices like `n_i^2`.
        let valid_lhs = lhs.ends_with("(-i)^2")
            || lhs.ends_with("(i)^2")
            || lhs == "i^2"
            || lhs.strip_suffix("i^2").is_some_and(|p| {
                !p.chars()
                    .last()
                    .is_some_and(|c| c.is_ascii_alphabetic() || matches!(c, '_' | '{' | '\\'))
            });
        if valid_lhs && (rhs == "1" || rhs == "+1") {
            return Some(qm_hinweis(
                "i^2",
                "Vorzeichen-/i-Faktor-Fehler: (i)^2 = (-i)^2 = -1, nicht +1.",
            ));
        }
    }

    let lhs_op = ohne_wellenfunktion(lhs);

    // 2. Quantized electric field operator (#1926): `\hat{\vec{E}} = i\varepsilon_\omega(\hat{a}\vec{f} - \hat{a}^\dagger\vec{f}^*)`.
    if lhs_op.ends_with("\\hat{E}") && rhs.contains("\\hat{a}") && rhs.contains("\\hat{a}^\\dagger")
    {
        let hat_i = rhs.starts_with('i') || rhs.starts_with("-i") || rhs.starts_with("+i");
        let hat_plus = rhs.contains("+\\hat{a}^\\dagger");
        if !hat_i || hat_plus {
            return Some(qm_hinweis(
                "\\hat{\\vec{E}}",
                "Vorzeichen-/i-Faktor-Fehler beim Feldoperator (#1926): korrekt ist \\hat{\\vec{E}} = i\\varepsilon_\\omega(\\hat{a}\\vec{f} - \\hat{a}^\\dagger\\vec{f}^*) (mit i und Minuszeichen, da (i\\hat{a})^\\dagger = -i\\hat{a}^\\dagger und i^2 = -1).",
            ));
        }
    }

    // 3. Squared operators: `(i\hbar \partial_t)^2`, `(-i\hbar \nabla)^2`, `\hat{E}^2`, `\hat{p}^2`.
    if lhs_op.ends_with("(i\\hbar\\partial_t)^2") || lhs_op.ends_with("\\hat{E}^2") {
        return pruefe_quadrat_rhs(
            "\\hat{E}^2",
            rhs,
            "\\hbar^2\\partial_t^2",
            "\\hat{E}^2 = -\\hbar^2 \\partial_t^2",
        );
    }
    if lhs_op.ends_with("(-i\\hbar\\nabla)^2") || lhs_op.ends_with("\\hat{p}^2") {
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
        if lhs_op.ends_with(&lhs_k) {
            let kern = format!("\\hbar^2\\partial_{komponente}^2");
            let soll = format!("\\hat{{p}}_{komponente}^2 = -\\hbar^2 \\partial_{komponente}^2");
            return pruefe_quadrat_rhs(&lhs_k, rhs, &kern, &soll);
        }
    }

    // 4. Linear energy operator: `\hat{E} = i\hbar \partial_t` (or `\frac{\hbar}{-i}\partial_t`).
    if lhs_op.ends_with("\\hat{E}")
        && [
            "-i\\hbar\\partial_t",
            "\\hbar\\partial_t",
            "-\\hbar\\partial_t",
            "\\frac{\\hbar}{i}\\partial_t",
        ]
        .iter()
        .any(|p| startet_nicht_dividiert(rhs, p))
    {
        return Some(qm_hinweis(
            "\\hat{E}",
            "Vorzeichen-/i-Faktor-Fehler beim Energieoperator: korrekt ist \\hat{E} = i\\hbar \\partial_t.",
        ));
    }

    // 5. Linear momentum operator: `\hat{p} = -i\hbar \nabla` (or 1D `\hat{p} = -i\hbar \partial_{x,y,z}`).
    if lhs_op.ends_with("\\hat{p}") {
        let falsch = [
            "i\\hbar\\nabla",
            "+i\\hbar\\nabla",
            "\\hbar\\nabla",
            "-\\hbar\\nabla",
            "-\\frac{\\hbar}{i}\\nabla",
        ]
        .iter()
        .any(|p| startet_nicht_dividiert(rhs, p))
            || ["x", "y", "z"].iter().any(|k| {
                [
                    format!("i\\hbar\\partial_{k}"),
                    format!("+i\\hbar\\partial_{k}"),
                    format!("\\hbar\\partial_{k}"),
                    format!("-\\hbar\\partial_{k}"),
                    format!("-\\frac{{\\hbar}}{{i}}\\partial_{k}"),
                ]
                .iter()
                .any(|p| startet_nicht_dividiert(rhs, p))
            });
        if falsch {
            return Some(qm_hinweis(
                "\\hat{p}",
                "Vorzeichen-/i-Faktor-Fehler beim Impulsoperator: korrekt ist \\hat{p} = -i\\hbar \\nabla.",
            ));
        }
    }
    for komponente in ["x", "y", "z"] {
        let lhs_k = format!("\\hat{{p}}_{komponente}");
        if lhs_op.ends_with(&lhs_k) {
            let falsch = [
                format!("i\\hbar\\partial_{komponente}"),
                format!("+i\\hbar\\partial_{komponente}"),
                format!("\\hbar\\partial_{komponente}"),
                format!("-\\hbar\\partial_{komponente}"),
                format!("-\\frac{{\\hbar}}{{i}}\\partial_{komponente}"),
            ]
            .iter()
            .any(|p| startet_nicht_dividiert(rhs, p));
            if falsch {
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
    if falsch_vorne
        .iter()
        .any(|p| startet_nicht_dividiert(rhs, p.as_str()))
    {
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
    fn detects_original_1931_collision_and_common_legend_forms() {
        // Exact #1931 tile snippet (Lagrangian formula + slider label Drehimpuls L).
        let orig =
            "In Polarkoordinaten ist $T = \\frac{1}{2}m(\\dot{r}^2 + r^2\\dot{\\varphi}^2)$. \
                    $L = \\frac{1}{2}m(\\dot{r}^2 + r^2\\dot{\\varphi}^2) - V(r)$\n\
                    Drehimpuls L\n\
                    $mr^2\\dot{\\varphi} = L\\ \\text{konstant}$";
        let h = pruefe_symbolkollisionen(orig);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "L");

        for text in [
            "Die Lagrange-Funktion $L$ und der Drehimpuls $L$.",
            "$L$ (Lagrange-Funktion) und $L$ (Drehimpuls).",
            "$L$ – Lagrange-Funktion, $L$ – Drehimpuls",
            "| $L$ | Lagrange-Funktion |\n| --- | --- |\n| $L$ | Drehimpuls |",
            "<table><tr><td>$L$</td><td>Lagrange-Funktion</td></tr><tr><td>$L$</td><td>Drehimpuls</td></tr></table>",
            "$L$ ist hier die Lagrange-Funktion. $L$ ist hier der Drehimpuls.",
            "<script>Erklaer.regler('L', {titel: 'Drehimpuls L', von: 0, bis: 5});</script><p>$L$: Lagrange-Funktion</p>",
        ] {
            let h = pruefe_symbolkollisionen(text);
            assert_eq!(h.len(), 1, "erwartet Kollision für `{text}`: {h:?}");
            assert_eq!(h[0].symbol, "L");
        }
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
- $E$: kinetische Energie
- $m$: Masse
- $m$: träge Masse
- $p$: Impuls
- $p$: Impuls des Teilchens
"#;
        assert!(pruefe_symbolkollisionen(text).is_empty());
    }

    #[test]
    fn ignores_properties_formulas_and_prose_words() {
        let text = r#"
Hinweis: Schritt 1 erklärt die Formel.
- $\psi$ ist die Wellenfunktion. $\psi$ ist normiert.
- $E$ ist die Energie. $E$ ist quantisiert.
- $L$ ist die Lagrange-Funktion. $L$ ist zeitunabhängig.
- $E$ ist reell und $E$ ist erhalten.
- $E = E_k + E_p$
- $L = m r v$
- $L = 0$
- $A$: Antwort A
- Der Punkt $P$ liegt auf der Geraden $g$.
- Die Masse $m$ in (kg)
A: Erste Option
B: Zweite Option
"#;
        let h = pruefe_symbolkollisionen(text);
        assert!(h.is_empty(), "{h:?}");
    }

    #[test]
    fn handles_capital_eszett_without_panicking() {
        let text = "$L$ ist die GRÖẞEN ẞẞẞ und ä";
        let _ = pruefe_symbolkollisionen(text);
        let text2 = "$L$: GRÖẞEN ẞẞẞ und Drehimpuls";
        let _ = pruefe_symbolkollisionen(text2);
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
            r"\hat{p} = \hbar\nabla/i",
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
            r"\hat{\vec E} = i\varepsilon_\omega(\hat a\vec f - \hat a^\dagger\vec f^*)",
            r"(\hat{a} + \hat{a}^\dagger)^2",
            r"i^2 = -1",
            r"(-i)^2 = -1",
            r"n_i^2 = 1",
            r"pi^2 = 1",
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
    fn catches_original_1926_field_operator_errors() {
        for bad in [
            r"Wenn du $(\hat a\cdots + \hat a^\dagger\cdots)^2$ ausmultiplizierst",
            r"$\hat{\vec E} = \varepsilon_\omega(\hat a\vec f + \hat a^\dagger\vec f^*)$",
        ] {
            let h = pruefe_qm_vorzeichen(bad);
            assert_eq!(h.len(), 1, "erwartet Fehler für `{bad}`: {h:?}");
            assert_eq!(h[0].art, SymbolHinweisArt::VorzeichenIFaktor);
        }
    }

    #[test]
    fn catches_energy_operator_sign_and_missing_i_errors() {
        for bad in [
            r"\hat{E} = -i\hbar \partial_t",
            r"\hat{E} = -i\hbar \frac{\partial}{\partial t}",
            r"\hat{E} = -i\hbar \dfrac{\partial}{\partial t}",
            r"\hat{E}\psi = -i\hbar \partial_t \psi",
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
            r"\hat p = i\hbar \nabla",
            r"\hat{p}\psi = i\hbar \nabla \psi",
            r"\hat{p} = i\hbar \frac{\partial}{\partial x}",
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
