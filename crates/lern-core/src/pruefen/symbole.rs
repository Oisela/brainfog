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
//!    *Blocking vs. hint:* only clear legend forms block (`SymbolHinweis::blockierend == true`):
//!    a whole line or list item `Symbol: Nomen`, a table row, a slider title
//!    (`Erklaer.regler`), a standalone title line (`Drehimpuls L`), and the
//!    canonical Lagrange formula. Prose matches (`ist` + article, dashes,
//!    parentheses, meaning before symbol in a sentence, colons mid-sentence,
//!    `=`) are returned with `blockierend: false` for `fachhinweise`.
//!    *Limits:* free prose without a clear noun/symbol pattern, multi-tile
//!    collisions across separate tiles, and intentional negative examples
//!    ("Falsch wäre …") are not specially excluded.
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
    /// Valid expression that deviates from the script convention (non-blocking hint, #1926).
    Konventionshinweis,
}

/// Internal check finding for a physics tile, explanation, or guiding question.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SymbolHinweis {
    pub art: SymbolHinweisArt,
    pub symbol: String,
    pub meldung: String,
    /// `true` for blocking findings (`befunde`), `false` for non-blocking hints (`fachhinweise`).
    pub blockierend: bool,
}

/// Runs both the symbol collision check (#1931) and the QM sign/`i` check (#1926).
pub fn pruefe_physik_kachel(text: &str) -> Vec<SymbolHinweis> {
    let mut out = pruefe_symbolkollisionen(text);
    out.extend(pruefe_qm_vorzeichen(text));
    out
}

/// Strips HTML tags while preserving math inequalities like `E < 0`, converting
/// table cells to ` | ` so legend tables share the Markdown table parser, and
/// returning `titel:` labels from `<script>` blocks (e.g. `Erklaer.regler`) separately.
fn entferne_html(text: &str) -> (String, Vec<String>) {
    let mut out = String::with_capacity(text.len());
    let mut regler_titel = Vec::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '<' {
            let next = chars.get(i + 1).copied();
            let ist_tag =
                matches!(next, Some(c) if c.is_ascii_alphabetic() || c == '/' || c == '!');
            if ist_tag {
                // Skip HTML comments until `-->` so math inequalities like `s² > 0` inside a
                // comment do not leak the rest of the comment into the visible tile text.
                if chars[i..].starts_with(&['<', '!', '-', '-']) {
                    if let Some(rel_end) =
                        chars[i + 4..].windows(3).position(|w| w == ['-', '-', '>'])
                    {
                        i += 4 + rel_end + 3;
                    } else {
                        i = chars.len();
                    }
                    continue;
                }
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
                            extrahiere_regler_titel(&js, &mut regler_titel);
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
    let clean = |s: String| {
        s.replace("&nbsp;", " ")
            .replace("&ndash;", "–")
            .replace("&mdash;", "—")
    };
    (clean(out), regler_titel.into_iter().map(clean).collect())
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
fn extrahiere_regler_titel(js: &str, out: &mut Vec<String>) {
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
            out.push(rest[1..1 + end].to_string());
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
/// Only collisions between two clear legend forms set `blockierend: true`.
pub fn pruefe_symbolkollisionen(text: &str) -> Vec<SymbolHinweis> {
    let (bereinigt, regler_titel) = entferne_html(text);
    let mut gesehen: BTreeMap<String, Vec<(String, String, bool)>> = BTreeMap::new();
    let mut tabelle_ist_legende: Option<bool> = None;
    let mut vorher_leer = false;

    for (zeile, ist_regler) in bereinigt
        .lines()
        .map(|z| (z, false))
        .chain(regler_titel.iter().map(|z| (z.as_str(), true)))
    {
        let z = zeile.trim();
        if ist_regler || (!z.is_empty() && !z.contains('|')) {
            tabelle_ist_legende = None;
        }
        if z.is_empty() {
            vorher_leer = true;
            continue;
        }
        if !ist_regler && z.contains('|') {
            let zellen = tabellen_zellen(z);
            if zellen.len() >= 2 {
                if ist_tabellen_trenner(&zellen) {
                    vorher_leer = false;
                    continue;
                }
                if tabelle_ist_legende.is_none() || vorher_leer {
                    if let Some(leg_spalte) = tabellenkopf_ist_legende(&zellen) {
                        tabelle_ist_legende = Some(leg_spalte);
                        vorher_leer = false;
                        continue;
                    }
                }
            }
        }
        vorher_leer = false;
        let ist_liste = z.starts_with("- ")
            || z.starts_with("* ")
            || z.starts_with("• ")
            || z.chars()
                .next()
                .is_some_and(|c| c.is_ascii_digit() && z.contains(". "));

        for (symbol, bedeutung, ist_legende) in
            extrahiere_definitionen(z, ist_liste, ist_regler, tabelle_ist_legende)
        {
            let norm = normalisiere_bedeutung(&bedeutung);
            if norm.is_empty() {
                continue;
            }
            let eintraege = gesehen.entry(symbol).or_default();
            // Compare legends only with legends so earlier prose cannot be promoted.
            if eintraege
                .iter()
                .any(|(n, _, leg)| *leg == ist_legende && vertraeglich(n, &norm))
            {
                continue;
            }
            eintraege.push((norm, bedeutung, ist_legende));
        }
    }

    let mut hinweise = Vec::new();
    for (symbol, eintraege) in gesehen {
        if eintraege.len() < 2 {
            continue;
        }
        let legenden: Vec<&(String, String, bool)> = eintraege.iter().filter(|e| e.2).collect();
        if legenden.len() >= 2 {
            let erste = &legenden[0].1;
            for (_, bedeutung, _) in &legenden[1..] {
                hinweise.push(SymbolHinweis {
                    art: SymbolHinweisArt::Symbolkollision,
                    symbol: symbol.clone(),
                    meldung: format!(
                        "Symbolkollision: „{symbol}“ wird mehrfach mit unterschiedlicher Bedeutung definiert („{erste}“ vs. „{bedeutung}“). Bitte eindeutig abgrenzen (z. B. mit Index, \\mathcal{{…}} oder \\vec{{…}})."
                    ),
                    blockierend: true,
                });
            }
        } else {
            let mut eindeutig: Vec<&(String, String, bool)> = Vec::new();
            for e in &eintraege {
                if !eindeutig.iter().any(|prev| vertraeglich(&prev.0, &e.0)) {
                    eindeutig.push(e);
                }
            }
            if eindeutig.len() >= 2 {
                let erste = &eindeutig[0].1;
                for (_, bedeutung, _) in &eindeutig[1..] {
                    hinweise.push(SymbolHinweis {
                        art: SymbolHinweisArt::Symbolkollision,
                        symbol: symbol.clone(),
                        meldung: format!(
                            "Hinweis: „{symbol}“ hat im Fließtext möglicherweise verschiedene Bedeutungen („{erste}“ vs. „{bedeutung}“). Falls gemeint, eindeutig abgrenzen (z. B. mit Index, \\mathcal{{…}} oder \\vec{{…}})."
                        ),
                        blockierend: false,
                    });
                }
            }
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
    // Single-word refinements like "energie" vs. "gesamtenergie" or "zeit" vs. "laufzeit".
    if a_worte.len() == 1 && b_worte.len() == 1 {
        let (kurz, lang) = if a_compact.len() <= b_compact.len() {
            (&a_compact, &b_compact)
        } else {
            (&b_compact, &a_compact)
        };
        if kurz.chars().count() >= 4 && lang.contains(kurz.as_str()) {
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
            if kurz == hauptwort || (hauptwort.chars().count() >= 4 && kurz.starts_with(hauptwort))
            {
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

fn hat_grosses_hauptwort(text: &str) -> bool {
    let mut s = text.trim();
    for p in PRAEPOSITION_SCHWANZ {
        if let Some(pos) = finde_trenner_byte(s, p) {
            let kopf = s[..pos].trim();
            if kopf.chars().count() >= 3 {
                s = kopf;
                break;
            }
        }
    }
    s.split_whitespace()
        .last()
        .is_some_and(|w| w.chars().next().is_some_and(char::is_uppercase))
}

fn extrahiere_definitionen(
    zeile: &str,
    ist_liste: bool,
    ist_regler: bool,
    tabelle_ist_legende: Option<bool>,
) -> Vec<(String, String, bool)> {
    // Legend/comparison table row (Markdown or converted HTML `<tr><td>…</td><td>…</td></tr>`).
    if let Some(entry) = extrahiere_tabellenzeile(zeile, tabelle_ist_legende) {
        return vec![entry];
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
                if let Some((sym, bed)) = erkenne_lagrange_formel(inner.trim()) {
                    out.push((sym, bed, true));
                    i = after;
                    continue;
                }
                if let Some(sym) = normalisiere_symbol(inner.trim()) {
                    if let Some((bed, ist_doppelpunkt, next)) =
                        lies_verbinder_und_bedeutung(&chars, i, after, true)
                    {
                        let legende = ist_regler
                            || (ist_doppelpunkt
                                && nach_listenmarker(&chars, i)
                                && ist_zeilenende(&chars, next)
                                && hat_grosses_hauptwort(&bed));
                        out.push((sym, bed, legende));
                        i = next;
                        continue;
                    }
                    if vorangehendes_ist_oder_sei(&chars, i) {
                        if let Some((bed, next)) = lies_bedeutung(&chars, after, true) {
                            out.push((sym, bed, ist_regler));
                            i = next;
                            continue;
                        }
                    }
                    if let Some(bed) = bedeutung_vor_symbol(&chars, i, after) {
                        let legende =
                            ist_regler || ist_standalone_bedeutung(&chars, i, after, &bed);
                        out.push((sym, bed, legende));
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
                    if let Some((bed, ist_doppelpunkt, next)) =
                        lies_verbinder_und_bedeutung(&chars, i, after, ist_liste || ist_regler)
                    {
                        let legende = ist_regler
                            || (ist_doppelpunkt
                                && nach_listenmarker(&chars, i)
                                && ist_zeilenende(&chars, next)
                                && hat_grosses_hauptwort(&bed));
                        out.push((sym, bed, legende));
                        i = next;
                        continue;
                    }
                    // "Drehimpuls L" (only uppercase or Greek bare symbols to avoid prose noise).
                    let erst = sym.chars().find(|c| c.is_alphabetic());
                    if erst.is_some_and(|c| c.is_ascii_uppercase() || ist_griechisch(c)) {
                        if let Some(bed) = bedeutung_vor_symbol(&chars, i, after) {
                            let legende =
                                ist_regler || ist_standalone_bedeutung(&chars, i, after, &bed);
                            out.push((sym, bed, legende));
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

fn nach_listenmarker(chars: &[char], sym_start: usize) -> bool {
    let prefix: String = chars[..sym_start].iter().collect();
    let p = prefix.trim_start();
    let p = if let Some(rest) = p
        .strip_prefix("- ")
        .or_else(|| p.strip_prefix("* "))
        .or_else(|| p.strip_prefix("• "))
    {
        rest
    } else if let Some(idx) = p.find(". ") {
        if idx > 0 && p[..idx].bytes().all(|b| b.is_ascii_digit()) {
            &p[idx + 2..]
        } else {
            p
        }
    } else {
        p
    };
    p.chars()
        .all(|c| c.is_whitespace() || matches!(c, '*' | '_'))
}

fn ist_zeilenende(chars: &[char], pos: usize) -> bool {
    chars[pos..]
        .iter()
        .all(|c| c.is_whitespace() || matches!(c, '*' | '_' | '.' | '`'))
}

fn ist_standalone_bedeutung(
    chars: &[char],
    sym_start: usize,
    sym_after: usize,
    phrase: &str,
) -> bool {
    if !ist_zeilenende(chars, sym_after) {
        return false;
    }
    let before: String = chars[..sym_start].iter().collect();
    let trimmed = before.trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '_'));
    let Some(rest) = trimmed.strip_suffix(phrase) else {
        return false;
    };
    let mut kopf = rest.trim_end();
    for art in ARTIKEL {
        let a = art.trim();
        let pos = kopf
            .char_indices()
            .rev()
            .find(|(_, c)| c.is_whitespace())
            .map_or(0, |(idx, c)| idx + c.len_utf8());
        if kopf[pos..].to_lowercase() == a {
            kopf = kopf[..pos].trim_end();
            break;
        }
    }
    let kopf_chars: Vec<char> = kopf.chars().collect();
    nach_listenmarker(&kopf_chars, kopf_chars.len())
}

fn tabellen_zellen(zeile: &str) -> Vec<&str> {
    zeile
        .trim()
        .trim_matches('|')
        .split('|')
        .map(str::trim)
        .collect()
}

fn ist_tabellen_trenner(zellen: &[&str]) -> bool {
    zellen
        .iter()
        .all(|z| z.chars().all(|c| matches!(c, '-' | ':' | ' ')))
}

fn tabellenkopf_ist_legende(zellen: &[&str]) -> Option<bool> {
    let sym_raw = zellen[0].trim_matches(|c: char| matches!(c, '$' | '*' | '_' | '`' | ' '));
    if normalisiere_symbol(sym_raw).is_some() {
        return None;
    }
    let spalte = zellen[1]
        .trim_matches(|c: char| matches!(c, '*' | '_' | '`' | ' ' | ':' | '"'))
        .to_lowercase();
    let ist_leg = matches!(
        spalte.as_str(),
        "bedeutung"
            | "name"
            | "bezeichnung"
            | "größe"
            | "groesse"
            | "symbolbedeutung"
            | "physikalische größe"
            | "physikalische groesse"
    ) || spalte.contains("bedeutung")
        || spalte.contains("bezeichnung");
    Some(ist_leg)
}

/// Parses a legend/comparison table row like `| $L$ | Lagrange-Funktion |`.
fn extrahiere_tabellenzeile(
    zeile: &str,
    tabelle_ist_legende: Option<bool>,
) -> Option<(String, String, bool)> {
    if !zeile.contains('|') {
        return None;
    }
    let zellen = tabellen_zellen(zeile);
    if zellen.len() < 2 || ist_tabellen_trenner(&zellen) {
        return None;
    }
    let sym_raw = zellen[0].trim_matches(|c: char| matches!(c, '$' | '*' | '_' | '`' | ' '));
    let sym = normalisiere_symbol(sym_raw)?;
    let bed_chars: Vec<char> = zellen[1].chars().collect();
    let (bed, _) = lies_bedeutung(&bed_chars, 0, false)?;
    let legende = tabelle_ist_legende.unwrap_or(zellen.len() == 2) && hat_grosses_hauptwort(&bed);
    Some((sym, bed, legende))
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
fn bedeutung_vor_symbol(chars: &[char], sym_start: usize, sym_after: usize) -> Option<String> {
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
    // Reject prepositional phrases like "Zum Zeitpunkt $t$" or "Am Ort $x$".
    if words.len() >= 2 {
        let prev_lower = words[words.len() - 2].to_lowercase();
        if matches!(
            prev_lower.as_str(),
            "zum"
                | "zur"
                | "beim"
                | "im"
                | "am"
                | "vom"
                | "nach"
                | "vor"
                | "ohne"
                | "durch"
                | "bei"
                | "mit"
                | "für"
                | "von"
                | "in"
                | "an"
                | "auf"
                | "aus"
                | "über"
                | "unter"
                | "gegen"
        ) {
            return None;
        }
    }
    // Do not treat the first word of a sentence ("Wenn $E$ wächst", "Ohne $m$ schwingt")
    // as a defining noun; keep standalone titles like "Drehimpuls L".
    if words.len() == 1 {
        let sep = before
            .strip_suffix(seg)
            .unwrap_or("")
            .trim_end()
            .chars()
            .last();
        let nach_satzende = matches!(sep, Some('.' | '!' | '?'));
        let hat_text_danach = chars[sym_after..].iter().any(|c| c.is_alphanumeric());
        if nach_satzende || hat_text_danach {
            return None;
        }
    }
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

/// Returns true when the symbol at `sym_start` stands in subject position before `ist`/`sei`
/// (rejects prepositional phrases like "Zum Zeitpunkt $t$ ist die Kugel unten").
fn ist_subjekt_vor_ist(chars: &[char], sym_start: usize) -> bool {
    let prefix: String = chars[..sym_start].iter().collect();
    let trimmed = prefix.trim_end_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '_'));
    let seg = trimmed
        .rsplit(['.', '!', '?', ';', ':', ',', '|', '\n', '(', '['])
        .next()
        .unwrap_or(trimmed)
        .trim()
        .trim_start_matches(['-', '*', '•', ' '])
        .trim();
    if seg.is_empty() {
        return true;
    }
    seg.split_whitespace().all(|w| {
        matches!(
            w.to_lowercase().as_str(),
            "und"
                | "oder"
                | "sowie"
                | "aber"
                | "denn"
                | "wobei"
                | "während"
                | "hier"
                | "dabei"
                | "also"
                | "nun"
                | "jetzt"
                | "dann"
                | "somit"
                | "damit"
                | "auch"
                | "daher"
                | "folglich"
                | "stets"
                | "immer"
                | "meist"
        )
    })
}

fn lies_verbinder_und_bedeutung(
    chars: &[char],
    sym_start: usize,
    start: usize,
    doppelpunkt_erlaubt: bool,
) -> Option<(String, bool, usize)> {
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
        return Some((bed, false, i + 1 + close_rel + 1));
    }

    let rest: String = chars[i..].iter().collect();
    let mut artikel_pflicht = false;
    let mut ist_doppelpunkt = false;

    let after_conn = if rest.starts_with(":=") {
        i + 2
    } else if rest.starts_with("\\equiv") {
        i + 6
    } else if rest.starts_with('≡')
        || (rest.starts_with('=') && !rest.starts_with("=="))
        || rest.starts_with('–')
        || rest.starts_with('—')
        || (rest.starts_with("- ") && i > 0 && chars[i - 1].is_whitespace())
    {
        i + 1
    } else if doppelpunkt_erlaubt && rest.starts_with(':') {
        ist_doppelpunkt = true;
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

    if artikel_pflicht && !ist_subjekt_vor_ist(chars, sym_start) {
        return None;
    }

    let (bed, end) = lies_bedeutung(chars, after_conn, artikel_pflicht)?;
    Some((bed, ist_doppelpunkt, end))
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
    let (bereinigt, _) = entferne_html(text);
    let norm_ws = normalisiere_mathe_ws(&bereinigt);
    let mut hinweise = Vec::new();

    if pruefe_feldoperator_quadrat(&norm_ws) {
        hinweise.push(qm_hinweis(
            "\\hat{\\vec{E}}",
            "Vorzeichen-/i-Faktor-Fehler beim Feldoperator (#1926): korrekt ist \\hat{\\vec{E}} = i\\varepsilon_\\omega(\\hat{a}\\vec{f} - \\hat{a}^\\dagger\\vec{f}^*) (mit i und Minuszeichen, da (i\\hat{a})^\\dagger = -i\\hat{a}^\\dagger und i^2 = -1).",
        ));
    }

    let teile: Vec<&str> = norm_ws.split('=').collect();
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
        let lhs_ws = letzte_formel_seite(lhs_raw);
        let rhs_ws = erste_formel_seite(rhs_raw);
        let lhs = verdichte_mathe(&lhs_ws);
        let rhs = verdichte_mathe(&rhs_ws);
        if lhs.is_empty() || rhs.is_empty() {
            continue;
        }

        if let Some(h) = pruefe_qm_gleichung(&lhs, &rhs, &rhs_ws) {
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
fn pruefe_feldoperator_quadrat(norm_ws: &str) -> bool {
    let mut rest = norm_ws;
    while let Some(open) = rest.find('(') {
        let inner_start = open + 1;
        let Some(rel_close) = finde_passende_klammer_rund(&rest[inner_start..]) else {
            break;
        };
        let inner = &rest[inner_start..inner_start + rel_close];
        let after = rest[inner_start + rel_close + 1..].trim_start();
        if after.starts_with("^2") {
            let compact = inner.replace([' ', '\t'], "");
            let hat_a_und_dagger =
                compact.contains("\\hat{a}") && compact.contains("\\hat{a}^\\dagger");
            let hat_moden = inner.contains("\\cdots")
                || inner.contains("...")
                || inner.contains('…')
                || inner.contains("\\vec{f}")
                || inner.contains("f^*");
            let hat_plus_statt_minus = compact.contains("+\\hat{a}^\\dagger")
                || (!compact.contains("-\\hat{a}^\\dagger") && compact.contains('+'));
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

/// Normalizes LaTeX tokens while preserving whitespace so standalone `i` factors stay distinct
/// from preceding tokens (e.g. `\sum_k i\varepsilon_k`).
fn normalisiere_mathe_ws(text: &str) -> String {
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
    // Wrap unbraced `\hat p`, `\hat E`, `\hat a`, `\vec f`.
    klammere_kurze_dekoratoren(&s)
}

fn verdichte_mathe(norm_ws: &str) -> String {
    let mut s = norm_ws.replace([' ', '\t', '*'], "");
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
    let mut tiefe = 0usize;
    let mut start = 0usize;
    for (idx, c) in s.char_indices().rev() {
        match c {
            ')' => tiefe += 1,
            '(' => tiefe = tiefe.saturating_sub(1),
            '\n' | '\r' | ';' | ':' | '?' | '!' => {
                start = idx + c.len_utf8();
                break;
            }
            ',' if tiefe == 0 => {
                start = idx + c.len_utf8();
                break;
            }
            _ => {}
        }
    }
    s[start..].to_string()
}

fn erste_formel_seite(s: &str) -> String {
    let mut tiefe = 0usize;
    let mut end = s.len();
    for (idx, c) in s.char_indices() {
        match c {
            '(' => tiefe += 1,
            ')' => tiefe = tiefe.saturating_sub(1),
            '\n' | '\r' | ';' | ':' | '?' | '!' => {
                end = idx;
                break;
            }
            ',' if tiefe == 0 => {
                end = idx;
                break;
            }
            _ => {}
        }
    }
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

fn hat_imaginaer_faktor(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    for (idx, &c) in chars.iter().enumerate() {
        if c != 'i' {
            continue;
        }
        let prev = idx.checked_sub(1).and_then(|p| chars.get(p).copied());
        let next = chars.get(idx + 1).copied();
        let prev_ok = prev.is_none_or(|p| !p.is_ascii_alphabetic() && !matches!(p, '\\' | '_'));
        let next_ok = next.is_none_or(|n| !n.is_ascii_alphabetic());
        if prev_ok && next_ok {
            return true;
        }
    }
    false
}

fn finde_klammer_mit_a(s: &str) -> Option<(&str, &str)> {
    let mut rest_offset = 0usize;
    while let Some(rel_open) = s[rest_offset..].find('(') {
        let open = rest_offset + rel_open;
        let inner_start = open + 1;
        let Some(rel_close) = finde_passende_klammer_rund(&s[inner_start..]) else {
            break;
        };
        let inner = &s[inner_start..inner_start + rel_close];
        if inner.contains("\\hat{a}") && inner.contains("\\hat{a}^\\dagger") {
            return Some((&s[..open], inner));
        }
        rest_offset = inner_start;
    }
    None
}

fn pruefe_feldoperator(rhs_ws: &str, rhs_compact: &str) -> Option<SymbolHinweis> {
    if !(rhs_compact.contains("\\hat{a}") && rhs_compact.contains("\\hat{a}^\\dagger")) {
        return None;
    }
    let (vor, innen) = finde_klammer_mit_a(rhs_ws).unwrap_or(("", rhs_ws));
    let pos_ad = innen.find("\\hat{a}^\\dagger")?;
    let vor_ad_full = &innen[..pos_ad];
    let pos_a = vor_ad_full.find("\\hat{a}")?;
    let vor_a = &vor_ad_full[..pos_a];
    let zwischen = &vor_ad_full[pos_a + "\\hat{a}".len()..];
    let zwischen_trimmed = zwischen.trim_end();
    let operator = zwischen_trimmed
        .chars()
        .rev()
        .find(|&c| c == '+' || c == '-');
    let hat_i = hat_imaginaer_faktor(vor) || hat_imaginaer_faktor(vor_a);
    // `i a + (-i) a^\dagger` flips the sign back to Hermitian.
    let (op_ist_plus, op_ist_minus) = match zwischen_trimmed {
        z if z.ends_with("+ (-i)")
            || z.ends_with("+(-i)")
            || z.ends_with("+ (-i")
            || z.ends_with("+(-i") =>
        {
            (false, true)
        }
        _ => (operator == Some('+'), operator == Some('-')),
    };
    let hat_moden = rhs_compact.contains("\\vec{f}") || rhs_ws.contains("f^*");

    if hat_i && op_ist_plus {
        return Some(qm_hinweis(
            "\\hat{\\vec{E}}",
            "Vorzeichen-/i-Faktor-Fehler beim Feldoperator (#1926): nicht hermitesch (bei Faktor i gehört ein Minus zwischen \\hat{a} und \\hat{a}^\\dagger). Korrekt ist \\hat{\\vec{E}} = i\\varepsilon_\\omega(\\hat{a}\\vec{f} - \\hat{a}^\\dagger\\vec{f}^*).".to_string(),
        ));
    }
    if !hat_i && op_ist_minus {
        return Some(qm_hinweis(
            "\\hat{\\vec{E}}",
            "Vorzeichen-/i-Faktor-Fehler beim Feldoperator (#1926): nicht hermitesch (bei Minus zwischen \\hat{a} und \\hat{a}^\\dagger fehlt der Faktor i). Korrekt ist \\hat{\\vec{E}} = i\\varepsilon_\\omega(\\hat{a}\\vec{f} - \\hat{a}^\\dagger\\vec{f}^*).".to_string(),
        ));
    }
    if !hat_i && op_ist_plus && hat_moden {
        return Some(SymbolHinweis {
            art: SymbolHinweisArt::Konventionshinweis,
            symbol: "\\hat{\\vec{E}}".to_string(),
            meldung: "Hinweis beim Feldoperator (#1926): weicht von der Skript-Konvention ab (dort steht \\hat{\\vec{E}} = i\\varepsilon_\\omega(\\hat{a}\\vec{f} - \\hat{a}^\\dagger\\vec{f}^*), mit i und Minuszeichen).".to_string(),
            blockierend: false,
        });
    }
    None
}

fn pruefe_qm_gleichung(lhs: &str, rhs: &str, rhs_ws: &str) -> Option<SymbolHinweis> {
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

    // 2. Quantized electric field operator (#1926): only flag non-Hermitian forms as errors,
    // and the unphased mode-function plus form as a non-blocking convention hint.
    if lhs_op.ends_with("\\hat{E}") {
        if let Some(h) = pruefe_feldoperator(rhs_ws, rhs) {
            return Some(h);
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
        blockierend: true,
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
        assert!(h[0].blockierend, "{h:?}");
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
        assert!(h[0].blockierend, "{h:?}");

        // Exact #1931 combination with Erklaer.regler title.
        let orig_regler = "<p>$L = \\frac{1}{2}m(\\dot{r}^2 + r^2\\dot{\\varphi}^2) - V(r)$</p>\
             <script>Erklaer.regler('L', {titel: 'Drehimpuls L', von: 0, bis: 5});</script>";
        let h = pruefe_symbolkollisionen(orig_regler);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "L");
        assert!(h[0].blockierend, "{h:?}");

        // Blocking legend forms.
        for text in [
            "| $L$ | Lagrange-Funktion |\n| --- | --- |\n| $L$ | Drehimpuls |",
            "<table><tr><td>$L$</td><td>Lagrange-Funktion</td></tr><tr><td>$L$</td><td>Drehimpuls</td></tr></table>",
            "<script>Erklaer.regler('L', {titel: 'Drehimpuls L', von: 0, bis: 5});</script><p>$L$: Lagrange-Funktion</p>",
        ] {
            let h = pruefe_symbolkollisionen(text);
            assert_eq!(h.len(), 1, "erwartet Kollision für `{text}`: {h:?}");
            assert_eq!(h[0].symbol, "L");
            assert!(h[0].blockierend, "muss blockieren für `{text}`: {h:?}");
        }

        // Prose forms: non-blocking hints only (`fachhinweise`, never `befunde`).
        for text in [
            "Die Lagrange-Funktion $L$ und der Drehimpuls $L$.",
            "$L$ (Lagrange-Funktion) und $L$ (Drehimpuls).",
            "$L$ – Lagrange-Funktion, $L$ – Drehimpuls",
            "$L$ ist hier die Lagrange-Funktion. $L$ ist hier der Drehimpuls.",
        ] {
            let h = pruefe_symbolkollisionen(text);
            assert_eq!(h.len(), 1, "erwartet Hinweis für `{text}`: {h:?}");
            assert_eq!(h[0].symbol, "L");
            assert!(
                !h[0].blockierend,
                "darf nicht blockieren für `{text}`: {h:?}"
            );
        }
    }

    #[test]
    fn prose_sentences_never_produce_blocking_findings() {
        for text in [
            "$L$ ist der Drehimpuls. $L$ ist eine Erhaltungsgröße.",
            "$\\psi$ ist die Wellenfunktion. $\\psi$ ist eine Lösung der Schrödingergleichung.",
            "$F$: Kraft. $F$ ist die Ursache der Beschleunigung.",
            "$E$: Energie. So wächst $E$: Die Kugel wird schneller.",
            "$E$: Energie. Steigt $E$ – und damit die Frequenz – wird das Licht blauer.",
            "$E$: Energie. Hier bleibt $E$ (konstant) stehen.",
            "$t$: Zeit. Für lange Zeiten $t$ klingt es ab.",
            "$t$: Zeit. Der Zeitpunkt $t$ ist frei.",
            "$v$: Geschwindigkeit. Das Tempo $v$ steigt.",
        ] {
            let h = pruefe_symbolkollisionen(text);
            assert!(
                h.iter().all(|x| !x.blockierend),
                "unerwarteter blockierender Befund für `{text}`: {h:?}"
            );
        }
    }

    #[test]
    fn detects_collision_in_prose_and_equations() {
        let prose = "Hier ist $L$ die Lagrange-Funktion und $L$ bezeichnet den Drehimpuls.";
        let h = pruefe_symbolkollisionen(prose);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "L");
        assert!(!h[0].blockierend, "{h:?}");

        let eq = "L = Lagrange-Funktion; L = Drehimpuls.";
        let h = pruefe_symbolkollisionen(eq);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "L");
        assert!(!h[0].blockierend, "{h:?}");

        let e_feld = "$E$ = elektrische Feldstärke, $E$ = Energie.";
        let h = pruefe_symbolkollisionen(e_feld);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "E");
        assert!(!h[0].blockierend, "{h:?}");
    }

    #[test]
    fn detects_collision_inside_html_tile() {
        let html = "<ul><li><b>$p$</b>: Impuls</li><li><b>$p$</b>: Druck</li></ul>";
        let h = pruefe_symbolkollisionen(html);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "p");
        assert!(h[0].blockierend, "{h:?}");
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
    fn legend_plus_comparison_table_or_predicate_never_blocks() {
        for text in [
            "- $I$: Intensität\n\n| Größe | Erwartung | Beobachtung |\n| --- | --- | --- |\n| $I$ | löst Elektronen aus | ändert nur die Anzahl |",
            "- $E$: Energie\n\n| klassisch | Quanten |\n| --- | --- |\n| $E$ | kontinuierlich | diskret |",
            "- $E$: Energie\n\n| Größe | Einheit |\n| --- | --- |\n| $E$ | Joule |",
            "- $E$: Energie\n- $E$: wird größer",
        ] {
            let h = pruefe_symbolkollisionen(text);
            assert!(
                h.iter().all(|x| !x.blockierend),
                "unerwarteter blockierender Befund für `{text}`: {h:?}"
            );
        }

        // Legend table with explicit header still blocks on collision.
        let legend_tbl = "| Symbol | Bedeutung |\n| --- | --- |\n| $L$ | Lagrange-Funktion |\n| $L$ | Drehimpuls |";
        let h = pruefe_symbolkollisionen(legend_tbl);
        assert_eq!(h.len(), 1, "{h:?}");
        assert!(h[0].blockierend, "{h:?}");

        // HTML comparison table with <th> headers also stays non-blocking.
        let html_cmp = "<p>$E$: Energie</p><table><tr><th>Größe</th><th>Einheit</th></tr><tr><td>$E$</td><td>Joule</td></tr></table>";
        let h = pruefe_symbolkollisionen(html_cmp);
        assert!(h.iter().all(|x| !x.blockierend), "{h:?}");
    }

    #[test]
    fn prose_before_legends_is_not_promoted_and_short_compounds_match() {
        let prose_then_legends =
            "Die kinetische Energie $E$ wächst.\n- $E$: Energie\n- $E$: Gesamtenergie";
        let h = pruefe_symbolkollisionen(prose_then_legends);
        assert!(h.is_empty(), "{h:?}");

        let zeit = "- $t$: Zeit\n- $t$: Laufzeit";
        let h = pruefe_symbolkollisionen(zeit);
        assert!(h.is_empty(), "{h:?}");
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

        let feld = "- $E$: elektrisches Feld\n- $E$: Feldstärke";
        assert!(pruefe_symbolkollisionen(feld).is_empty());
    }

    #[test]
    fn ignores_sentence_starts_and_prepositional_phrases() {
        for text in [
            "$E$: Energie. Wenn $E$ wächst, steigt die Frequenz.",
            "Die Energie $E$ ist erhalten. Setze $E$ ein.",
            "Der Drehimpuls $L$ bleibt gleich. Weil $L$ konstant ist, gilt der Flächensatz.",
            "Die Masse $m$ hängt an der Feder. Ohne $m$ schwingt nichts.",
            "Die Zeit $t$ läuft. Zum Zeitpunkt $t$ ist die Kugel unten.",
        ] {
            let h = pruefe_symbolkollisionen(text);
            assert!(h.is_empty(), "Fehlalarm für `{text}`: {h:?}");
        }
    }

    #[test]
    fn skips_html_comments_with_greater_than_sign() {
        let html = "<!-- Ereignis E: s² > 0 zeitartig. Griff E, Tutor E. --><p>$E$: Energie.</p>";
        assert!(pruefe_physik_kachel(html).is_empty());
    }

    #[test]
    fn library_and_template_tiles_produce_no_findings() {
        for k in crate::erklaer::bibliothek::BIBLIOTHEK {
            let h = pruefe_physik_kachel(k.html);
            assert!(h.is_empty(), "{}/{}.html: {h:?}", k.fach, k.key);
        }
        for v in crate::erklaer::vorlagen::VORLAGEN {
            let h = pruefe_physik_kachel(v.html);
            assert!(h.is_empty(), "vorlage {}.html: {h:?}", v.key);
        }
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
        assert!(h[0].blockierend, "{h:?}");
    }

    #[test]
    fn detects_electric_vs_magnetic_field_collision() {
        let text = "- $E$: elektrische Feldstärke\n- $E$: magnetische Feldstärke";
        let h = pruefe_symbolkollisionen(text);
        assert_eq!(h.len(), 1, "{h:?}");
        assert!(h[0].blockierend, "{h:?}");
    }

    #[test]
    fn handles_html_inequality_without_stripping_math() {
        let text = "<p>Für $E < 0$ gilt: $E$ = Energie und $E$ = elektrische Feldstärke.</p>";
        let h = pruefe_symbolkollisionen(text);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[0].symbol, "E");
        assert!(!h[0].blockierend, "{h:?}");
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
            r"\hat{\vec E} = \sum_k i\varepsilon_k(\hat a\vec f - \hat a^\dagger\vec f^*)",
            r"\hat{\vec E} = \varepsilon_\omega(i\hat a\vec f - i\hat a^\dagger\vec f^*)",
            r"\hat{\vec E} = \varepsilon_\omega(i\hat a\vec f + (-i)\hat a^\dagger\vec f^*)",
            r"\hat{E} = E_0(\hat{a} + \hat{a}^\dagger)\sin(kz)",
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
        let h_sq = pruefe_qm_vorzeichen(
            r"Wenn du $(\hat a\cdots + \hat a^\dagger\cdots)^2$ ausmultiplizierst",
        );
        assert_eq!(h_sq.len(), 1, "{h_sq:?}");
        assert_eq!(h_sq[0].art, SymbolHinweisArt::VorzeichenIFaktor);

        // #1926 unphased mode-function plus form is a convention hint, not an error.
        let h_conv = pruefe_qm_vorzeichen(
            r"$\hat{\vec E} = \varepsilon_\omega(\hat a\vec f + \hat a^\dagger\vec f^*)$",
        );
        assert_eq!(h_conv.len(), 1, "{h_conv:?}");
        assert_eq!(h_conv[0].art, SymbolHinweisArt::Konventionshinweis);
        assert!(
            h_conv[0]
                .meldung
                .contains("weicht von der Skript-Konvention ab"),
            "{h_conv:?}"
        );
        assert!(!h_conv[0].meldung.contains("Fehler"), "{h_conv:?}");

        // Truly non-Hermitian field operators remain hard errors.
        for bad in [
            r"$\hat{\vec E} = \varepsilon_\omega(\hat a\vec f - \hat a^\dagger\vec f^*)$",
            r"$\hat{E} = E_0(\hat{a} - \hat{a}^\dagger)\sin(kz)$",
            r"$\hat{\vec E} = i\varepsilon_\omega(\hat a\vec f + \hat a^\dagger\vec f^*)$",
            r"$\hat{\vec E} = \varepsilon_\omega(i\hat a\vec f + i\hat a^\dagger\vec f^*)$",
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
            r"\hat{E}\psi(x,t) = -i\hbar \partial_t \psi(x,t)",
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
