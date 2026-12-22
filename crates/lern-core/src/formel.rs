//! Deterministic LaTeX formula decomposition and navigation (0.8.39, FL3K).
//!
//! Splits a formula into a pre-order list of navigable [`FormelTeil`] nodes with hierarchical IDs
//! and depth, so the UI can step through equations, fractions, powers, roots and parenthesized
//! groups. All spoken text comes from the single FS2 reader ([`crate::bretter::sprechen`]) so
//! voice, read-aloud highlighting and piece navigation always agree.

use serde::{Deserialize, Serialize};

use crate::bretter::sprechen::{formel_in_worten, formel_worte};

/// Guard against pathological nesting (e.g. 64+ nested `\frac{`).
const MAX_TIEFE: usize = 32;

/// One navigable piece of a LaTeX formula.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FormelTeil.ts"))]
pub struct FormelTeil {
    pub id: String,
    pub latex: String,
    /// German spoken text from FS2, or empty if this piece cannot be read aloud.
    pub sprechtext: String,
    pub tiefe: usize,
    /// Neighbor indices filled by [`formel_teilstuecke`] so callers do not recompute navigation.
    pub vor: Option<usize>,
    pub nach: Option<usize>,
    pub hinein: Option<usize>,
    pub hinaus: Option<usize>,
}

struct Knoten {
    latex: String,
    kinder: Vec<Knoten>,
}

/// Decomposes a LaTeX formula into navigable pieces in pre-order (parent before children).
pub fn formel_teilstuecke(latex: &str) -> Vec<FormelTeil> {
    let kern = entpacke_mathe_rahmen(latex);
    if kern.is_empty() {
        return Vec::new();
    }
    let baum = parse_ausdruck(kern, 0);
    let mut aus = Vec::new();
    flachklopfen(&baum, "0", 0, &mut aus);
    for i in 0..aus.len() {
        aus[i].vor = voriger_teil(&aus, i);
        aus[i].nach = naechster_teil(&aus, i);
        aus[i].hinein = hinein(&aus, i);
        aus[i].hinaus = hinaus(&aus, i);
    }
    aus
}

/// Returns the FS2 German spoken text for a LaTeX formula, or `None` if empty, unsayable, or
/// longer than the voice word limit.
pub fn formel_sprechtext(latex: &str) -> Option<String> {
    let kern = entpacke_mathe_rahmen(latex);
    if kern.is_empty() || ist_zu_tief(kern) {
        return None;
    }
    formel_in_worten(kern)
}

/// Next sibling at the same depth within the same parent.
pub fn naechster_teil(teile: &[FormelTeil], aktuell: usize) -> Option<usize> {
    let tiefe = teile.get(aktuell)?.tiefe;
    for (i, teil) in teile.iter().enumerate().skip(aktuell + 1) {
        if teil.tiefe < tiefe {
            return None;
        }
        if teil.tiefe == tiefe {
            return Some(i);
        }
    }
    None
}

/// Previous sibling at the same depth within the same parent.
pub fn voriger_teil(teile: &[FormelTeil], aktuell: usize) -> Option<usize> {
    let tiefe = teile.get(aktuell)?.tiefe;
    for i in (0..aktuell).rev() {
        if teile[i].tiefe < tiefe {
            return None;
        }
        if teile[i].tiefe == tiefe {
            return Some(i);
        }
    }
    None
}

/// First direct child of `aktuell` (`tiefe + 1`).
pub fn hinein(teile: &[FormelTeil], aktuell: usize) -> Option<usize> {
    let tiefe = teile.get(aktuell)?.tiefe;
    let naechster = aktuell.checked_add(1)?;
    (teile.get(naechster)?.tiefe == tiefe + 1).then_some(naechster)
}

/// Direct parent of `aktuell` (`tiefe - 1`).
pub fn hinaus(teile: &[FormelTeil], aktuell: usize) -> Option<usize> {
    let tiefe = teile.get(aktuell)?.tiefe;
    if tiefe == 0 {
        return None;
    }
    (0..aktuell).rev().find(|&i| teile[i].tiefe == tiefe - 1)
}

pub(crate) fn entpacke_mathe_rahmen(raw: &str) -> &str {
    let s = raw.trim();
    if let Some(innen) = s.strip_prefix("$$").and_then(|r| r.strip_suffix("$$")) {
        return innen.trim();
    }
    if let Some(innen) = s.strip_prefix('$').and_then(|r| r.strip_suffix('$')) {
        return innen.trim();
    }
    if let Some(innen) = s.strip_prefix(r"\[").and_then(|r| r.strip_suffix(r"\]")) {
        return innen.trim();
    }
    if let Some(innen) = s.strip_prefix(r"\(").and_then(|r| r.strip_suffix(r"\)")) {
        return innen.trim();
    }
    s
}

fn flachklopfen(k: &Knoten, id: &str, tiefe: usize, aus: &mut Vec<FormelTeil>) {
    let sprechtext = if ist_zu_tief(&k.latex) {
        String::new()
    } else {
        formel_worte(&k.latex)
            .map(|w| w.join(" "))
            .unwrap_or_default()
    };
    aus.push(FormelTeil {
        id: id.to_string(),
        latex: k.latex.clone(),
        sprechtext,
        tiefe,
        vor: None,
        nach: None,
        hinein: None,
        hinaus: None,
    });
    for (idx, kind) in k.kinder.iter().enumerate() {
        let kind_id = format!("{id}.{idx}");
        flachklopfen(kind, &kind_id, tiefe + 1, aus);
    }
}

fn parse_ausdruck(src: &str, tiefe: usize) -> Knoten {
    let s = src.trim();
    if s.is_empty() || tiefe >= MAX_TIEFE {
        return blatt(s);
    }
    // Strip redundant outer `{...}` when it wraps the whole expression.
    if let Some(innen) = entpacke_geschweift(s) {
        return parse_ausdruck(innen, tiefe + 1);
    }

    // 1. Top-level relations (=, \approx, \le, <, >, ...)
    if let Some(teile) = teile_auf_ebene_null(s, relation_bei) {
        return baue_infix(s, teile, tiefe);
    }

    // 2. Top-level binary + / - / \pm / \mp
    if let Some(teile) = teile_auf_ebene_null(s, summe_op_bei) {
        return baue_infix(s, teile, tiefe);
    }

    // 3. Factors (explicit \cdot, \times, * or implicit juxtaposition)
    let faktoren = scanne_faktoren(s);
    if faktoren.len() > 1 {
        let kinder = faktoren
            .iter()
            .map(|f| parse_faktor(f, tiefe + 1))
            .collect();
        return Knoten {
            latex: s.to_string(),
            kinder,
        };
    }

    // 4. Single factor (fraction, root, parens, scripts, symbol)
    parse_faktor(s, tiefe)
}

fn baue_infix(orig: &str, teile: Vec<(&str, bool)>, tiefe: usize) -> Knoten {
    let mut kinder = Vec::with_capacity(teile.len());
    for (text, ist_op) in teile {
        if ist_op {
            kinder.push(blatt(text));
        } else {
            kinder.push(parse_ausdruck(text, tiefe + 1));
        }
    }
    Knoten {
        latex: orig.to_string(),
        kinder,
    }
}

fn blatt(latex: &str) -> Knoten {
    Knoten {
        latex: latex.to_string(),
        kinder: Vec::new(),
    }
}

/// Splits `s` on top-level operators matched by `op_fn` (outside `{...}`, `(...)`, `[...]`).
fn teile_auf_ebene_null<'a>(
    s: &'a str,
    op_fn: fn(&str, usize, bool) -> Option<usize>,
) -> Option<Vec<(&'a str, bool)>> {
    let bytes = s.as_bytes();
    let mut i = 0;
    let mut geschweift = 0usize;
    let mut rund = 0usize;
    let mut eckig = 0usize;
    let mut abschnitt_start = 0usize;
    let mut teile: Vec<(&'a str, bool)> = Vec::new();
    let mut hat_inhalt = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' {
            if geschweift == 0 && rund == 0 && eckig == 0 {
                if let Some(len) = op_fn(s, i, hat_inhalt) {
                    let links = s[abschnitt_start..i].trim();
                    if !links.is_empty() {
                        teile.push((links, false));
                    }
                    teile.push((&s[i..i + len], true));
                    i += len;
                    abschnitt_start = i;
                    hat_inhalt = false;
                    continue;
                }
            }
            i = befehl_ende(s, i);
            hat_inhalt = true;
            continue;
        }
        match b {
            b'{' => {
                geschweift += 1;
                i += 1;
                hat_inhalt = true;
            }
            b'}' => {
                geschweift = geschweift.saturating_sub(1);
                i += 1;
                hat_inhalt = true;
            }
            b'(' => {
                rund += 1;
                i += 1;
                hat_inhalt = true;
            }
            b')' => {
                rund = rund.saturating_sub(1);
                i += 1;
                hat_inhalt = true;
            }
            b'[' => {
                eckig += 1;
                i += 1;
                hat_inhalt = true;
            }
            b']' => {
                eckig = eckig.saturating_sub(1);
                i += 1;
                hat_inhalt = true;
            }
            _ if b.is_ascii_whitespace() => {
                i += 1;
            }
            _ => {
                if geschweift == 0 && rund == 0 && eckig == 0 {
                    if let Some(len) = op_fn(s, i, hat_inhalt) {
                        let links = s[abschnitt_start..i].trim();
                        if !links.is_empty() {
                            teile.push((links, false));
                        }
                        teile.push((&s[i..i + len], true));
                        i += len;
                        abschnitt_start = i;
                        hat_inhalt = false;
                        continue;
                    }
                }
                i += naechste_char_len(s, i);
                hat_inhalt = true;
            }
        }
    }

    if teile.is_empty() {
        return None;
    }
    let rest = s[abschnitt_start..].trim();
    if !rest.is_empty() {
        teile.push((rest, false));
    }
    Some(teile)
}

fn relation_bei(s: &str, i: usize, _hat_inhalt: bool) -> Option<usize> {
    let rest = &s[i..];
    for muster in [
        r"\Leftrightarrow",
        r"\Rightarrow",
        r"\rightarrow",
        r"\implies",
        r"\approx",
        r"\propto",
        r"\mapsto",
        r"\subseteq",
        r"\subset",
        r"\notin",
        r"\equiv",
        r"\neq",
        r"\leq",
        r"\geq",
        r"\iff",
        r"\sim",
        r"\ne",
        r"\le",
        r"\ge",
        r"\to",
        r"\in",
    ] {
        if befehl_passt(rest, muster) {
            return Some(muster.len());
        }
    }
    matches!(rest.as_bytes().first(), Some(b'=' | b'<' | b'>')).then_some(1)
}

fn summe_op_bei(s: &str, i: usize, hat_inhalt: bool) -> Option<usize> {
    if !hat_inhalt {
        return None;
    }
    let rest = &s[i..];
    if befehl_passt(rest, r"\pm") || befehl_passt(rest, r"\mp") {
        return Some(3);
    }
    matches!(rest.as_bytes().first(), Some(b'+' | b'-')).then_some(1)
}

/// Scans top-level multiplicative factors and explicit multiplication operators (`\cdot`, `\times`, `*`).
fn scanne_faktoren(s: &str) -> Vec<&str> {
    let bytes = s.as_bytes();
    let mut i = 0;
    let mut aus = Vec::new();

    while i < bytes.len() {
        i = ueberspringe_raum_und_abstand(s, i);
        if i >= bytes.len() {
            break;
        }
        let start = i;
        let rest = &s[i..];

        // Explicit multiplication operators stand as their own sibling token.
        if befehl_passt(rest, r"\cdot") {
            aus.push(&s[i..i + 5]);
            i += 5;
            continue;
        }
        if befehl_passt(rest, r"\times") {
            aus.push(&s[i..i + 6]);
            i += 6;
            continue;
        }
        if befehl_passt(rest, r"\div") {
            aus.push(&s[i..i + 4]);
            i += 4;
            continue;
        }
        if bytes[i] == b'*' || bytes[i] == b'/' {
            aus.push(&s[i..i + 1]);
            i += 1;
            continue;
        }

        // Unary sign attached to the first factor
        if (bytes[i] == b'-' || bytes[i] == b'+') && aus.is_empty() {
            i += 1;
            i = ueberspringe_raum_und_abstand(s, i);
            if i >= bytes.len() {
                aus.push(&s[start..i]);
                break;
            }
        }

        i = konsumiere_atom(s, i);
        // Attach any trailing `^...` / `_...` scripts to this factor.
        loop {
            let nach_raum = ueberspringe_raum(s, i);
            if nach_raum < bytes.len() && (bytes[nach_raum] == b'^' || bytes[nach_raum] == b'_') {
                i = konsumiere_skript_arg(s, nach_raum + 1);
            } else {
                break;
            }
        }

        if i == start {
            i += naechste_char_len(s, i);
        }
        let teil = s[start..i].trim();
        if !teil.is_empty() {
            aus.push(teil);
        }
    }
    aus
}

fn parse_faktor(s: &str, tiefe: usize) -> Knoten {
    let s = s.trim();
    if s.is_empty() || tiefe >= MAX_TIEFE {
        return blatt(s);
    }

    if matches!(s, r"\cdot" | r"\times" | "*" | r"\div" | "/") {
        return blatt(s);
    }

    // Leading unary minus
    if let Some(rest) = s.strip_prefix('-') {
        let rest = rest.trim();
        if !rest.is_empty() {
            return Knoten {
                latex: s.to_string(),
                kinder: vec![parse_faktor(rest, tiefe + 1)],
            };
        }
    }

    // Base + trailing scripts (^ and/or _)
    if let Some((basis_str, sub_str, exp_str)) = trenne_skripte(s) {
        let mut kinder = vec![parse_basis(basis_str, tiefe + 1)];
        if let Some(sub) = sub_str {
            kinder.push(parse_ausdruck(sub, tiefe + 1));
        }
        if let Some(exp) = exp_str {
            kinder.push(parse_ausdruck(exp, tiefe + 1));
        }
        return Knoten {
            latex: s.to_string(),
            kinder,
        };
    }

    parse_basis(s, tiefe)
}

fn parse_basis(s: &str, tiefe: usize) -> Knoten {
    let s = s.trim();
    if s.is_empty() || tiefe >= MAX_TIEFE {
        return blatt(s);
    }
    if let Some(innen) = entpacke_geschweift(s) {
        return parse_ausdruck(innen, tiefe + 1);
    }

    // \frac, \dfrac, \tfrac
    for cmd in [r"\frac", r"\dfrac", r"\tfrac"] {
        if befehl_passt(s, cmd) {
            return parse_bruch(s, cmd.len(), tiefe);
        }
    }

    // \sqrt[n]{x} or \sqrt{x}
    if befehl_passt(s, r"\sqrt") {
        return parse_wurzel(s, tiefe);
    }

    // \left(...\right) or (...) or [...] or |...|
    if let Some(innen) = entpacke_klammer(s) {
        return Knoten {
            latex: s.to_string(),
            kinder: vec![parse_ausdruck(innen, tiefe + 1)],
        };
    }

    // Accents: \vec{x}, \hat{x}, \dot{x}, \ddot{x}, \bar{x}, \overline{x}, \tilde{x}
    for cmd in [
        r"\overline",
        r"\tilde",
        r"\ddot",
        r"\vec",
        r"\hat",
        r"\dot",
        r"\bar",
    ] {
        if befehl_passt(s, cmd) {
            if let Some((arg, _)) = lies_arg(s, cmd.len()) {
                return Knoten {
                    latex: s.to_string(),
                    kinder: vec![parse_ausdruck(arg, tiefe + 1)],
                };
            }
        }
    }

    blatt(s)
}

fn parse_bruch(s: &str, nach_cmd: usize, tiefe: usize) -> Knoten {
    let Some((zaehler_raw, pos1)) = lies_arg(s, nach_cmd) else {
        return blatt(s);
    };
    let zaehler = parse_ausdruck(zaehler_raw, tiefe + 1);
    let Some((nenner_raw, _)) = lies_arg(s, pos1) else {
        return Knoten {
            latex: s.to_string(),
            kinder: vec![zaehler],
        };
    };
    let nenner = parse_ausdruck(nenner_raw, tiefe + 1);
    Knoten {
        latex: s.to_string(),
        kinder: vec![zaehler, nenner],
    }
}

fn parse_wurzel(s: &str, tiefe: usize) -> Knoten {
    let mut pos = ueberspringe_raum(s, r"\sqrt".len());
    let mut grad: Option<Knoten> = None;
    if pos < s.len() && s.as_bytes()[pos] == b'[' {
        let ende = finde_klammer_ende(s, pos, b'[', b']');
        let inhalt = &s[pos + 1..ende];
        if !inhalt.trim().is_empty() {
            grad = Some(parse_ausdruck(inhalt, tiefe + 1));
        }
        pos = if ende < s.len() && s.as_bytes()[ende] == b']' {
            ende + 1
        } else {
            ende
        };
    }

    let Some((rad_raw, _)) = lies_arg(s, pos) else {
        return blatt(s);
    };
    let radikand = parse_ausdruck(rad_raw, tiefe + 1);
    let mut kinder = Vec::new();
    if let Some(g) = grad {
        kinder.push(g);
    }
    kinder.push(radikand);
    Knoten {
        latex: s.to_string(),
        kinder,
    }
}

fn trenne_skripte(s: &str) -> Option<(&str, Option<&str>, Option<&str>)> {
    let bytes = s.as_bytes();
    let basis_ende = konsumiere_atom(s, 0);
    if basis_ende == 0 || basis_ende >= bytes.len() {
        return None;
    }
    let mut pos = basis_ende;
    let mut sub = None;
    let mut exp = None;
    loop {
        let p = ueberspringe_raum(s, pos);
        if p >= bytes.len() {
            break;
        }
        match bytes[p] {
            b'_' => {
                let (arg, weiter) = lies_arg(s, p + 1)?;
                sub = Some(arg);
                pos = weiter;
            }
            b'^' => {
                let (arg, weiter) = lies_arg(s, p + 1)?;
                exp = Some(arg);
                pos = weiter;
            }
            _ => return None,
        }
    }
    if sub.is_none() && exp.is_none() {
        return None;
    }
    Some((s[..basis_ende].trim(), sub, exp))
}

fn konsumiere_atom(s: &str, start: usize) -> usize {
    let bytes = s.as_bytes();
    if start >= bytes.len() {
        return start;
    }
    let rest = &s[start..];

    if befehl_passt(rest, r"\left") {
        return finde_left_right_ende(s, start);
    }

    for cmd in [r"\frac", r"\dfrac", r"\tfrac"] {
        if befehl_passt(rest, cmd) {
            let p1 = konsumiere_skript_arg(s, start + cmd.len());
            return konsumiere_skript_arg(s, p1);
        }
    }

    if befehl_passt(rest, r"\sqrt") {
        let mut p = ueberspringe_raum(s, start + r"\sqrt".len());
        if p < bytes.len() && bytes[p] == b'[' {
            let ende = finde_klammer_ende(s, p, b'[', b']');
            p = if ende < bytes.len() && bytes[ende] == b']' {
                ende + 1
            } else {
                ende
            };
        }
        return konsumiere_skript_arg(s, p);
    }

    for cmd in [
        r"\operatorname",
        r"\boldsymbol",
        r"\overline",
        r"\mathcal",
        r"\mathrm",
        r"\mathbf",
        r"\mathit",
        r"\mathbb",
        r"\tilde",
        r"\text",
        r"\ddot",
        r"\vec",
        r"\hat",
        r"\dot",
        r"\bar",
        r"\bm",
    ] {
        if befehl_passt(rest, cmd) {
            return konsumiere_skript_arg(s, start + cmd.len());
        }
    }

    if bytes[start] == b'\\' {
        return befehl_ende(s, start);
    }

    match bytes[start] {
        b'{' => {
            let ende = finde_klammer_ende(s, start, b'{', b'}');
            if ende < bytes.len() && bytes[ende] == b'}' {
                ende + 1
            } else {
                ende
            }
        }
        b'(' => {
            let ende = finde_klammer_ende(s, start, b'(', b')');
            if ende < bytes.len() && bytes[ende] == b')' {
                ende + 1
            } else {
                ende
            }
        }
        b'[' => {
            let ende = finde_klammer_ende(s, start, b'[', b']');
            if ende < bytes.len() && bytes[ende] == b']' {
                ende + 1
            } else {
                ende
            }
        }
        b'0'..=b'9' => {
            let mut i = start;
            while i < bytes.len()
                && (bytes[i].is_ascii_digit() || bytes[i] == b'.' || bytes[i] == b',')
            {
                i += 1;
            }
            i
        }
        _ => start + naechste_char_len(s, start),
    }
}

fn konsumiere_skript_arg(s: &str, pos: usize) -> usize {
    let p = ueberspringe_raum(s, pos);
    let bytes = s.as_bytes();
    if p >= bytes.len() {
        return p;
    }
    if bytes[p] == b'{' {
        let ende = finde_klammer_ende(s, p, b'{', b'}');
        if ende < bytes.len() && bytes[ende] == b'}' {
            ende + 1
        } else {
            ende
        }
    } else if bytes[p] == b'\\' {
        befehl_ende(s, p)
    } else {
        p + naechste_char_len(s, p)
    }
}

fn lies_arg(s: &str, pos: usize) -> Option<(&str, usize)> {
    let p = ueberspringe_raum(s, pos);
    let bytes = s.as_bytes();
    if p >= bytes.len() {
        return None;
    }
    if bytes[p] == b'{' {
        let ende = finde_klammer_ende(s, p, b'{', b'}');
        let inhalt = &s[p + 1..ende];
        let weiter = if ende < bytes.len() && bytes[ende] == b'}' {
            ende + 1
        } else {
            ende
        };
        Some((inhalt.trim(), weiter))
    } else if bytes[p] == b'\\' {
        let ende = befehl_ende(s, p);
        Some((&s[p..ende], ende))
    } else {
        let ende = p + naechste_char_len(s, p);
        Some((&s[p..ende], ende))
    }
}

fn entpacke_geschweift(s: &str) -> Option<&str> {
    if !s.starts_with('{') || !s.ends_with('}') {
        return None;
    }
    let ende = finde_klammer_ende(s, 0, b'{', b'}');
    (ende + 1 == s.len()).then_some(s[1..ende].trim())
}

fn entpacke_klammer(s: &str) -> Option<&str> {
    if befehl_passt(s, r"\left") && finde_left_right_geschlossen(s, 0) == Some(s.len()) {
        let nach_left = ueberspringe_raum(s, r"\left".len());
        if !matches!(s.as_bytes().get(nach_left), Some(b'(' | b'[' | b'|')) {
            return None;
        }
        if let Some(vor_right) = s
            .strip_suffix(r"\right)")
            .or_else(|| s.strip_suffix(r"\right]"))
            .or_else(|| s.strip_suffix(r"\right|"))
        {
            let innen_start = nach_left + 1;
            if innen_start <= vor_right.len() {
                return Some(vor_right[innen_start..].trim());
            }
        }
        return None;
    }
    for (o, c) in [(b'(', b')'), (b'[', b']')] {
        if s.as_bytes().first() == Some(&o) && s.as_bytes().last() == Some(&c) {
            let ende = finde_klammer_ende(s, 0, o, c);
            if ende + 1 == s.len() {
                return Some(s[1..ende].trim());
            }
        }
    }
    if s.len() >= 2 && s.starts_with('|') && s.ends_with('|') && !s[1..s.len() - 1].contains('|') {
        return Some(s[1..s.len() - 1].trim());
    }
    None
}

fn finde_klammer_ende(s: &str, start: usize, offen: u8, zu: u8) -> usize {
    let bytes = s.as_bytes();
    let mut tiefe = 0usize;
    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' {
            i = befehl_ende(s, i);
            continue;
        }
        if b == offen {
            tiefe += 1;
        } else if b == zu {
            tiefe = tiefe.saturating_sub(1);
            if tiefe == 0 {
                return i;
            }
        }
        i += naechste_char_len(s, i);
    }
    bytes.len()
}

fn finde_left_right_ende(s: &str, start: usize) -> usize {
    finde_left_right_geschlossen(s, start).unwrap_or(s.len())
}

fn finde_left_right_geschlossen(s: &str, start: usize) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut tiefe = 0usize;
    let mut i = start;
    while i < bytes.len() {
        let rest = &s[i..];
        if befehl_passt(rest, r"\left") {
            tiefe += 1;
            i += r"\left".len();
            i = ueberspringe_raum(s, i);
            if i < bytes.len() {
                i += naechste_char_len(s, i);
            }
            continue;
        }
        if befehl_passt(rest, r"\right") {
            tiefe = tiefe.saturating_sub(1);
            i += r"\right".len();
            i = ueberspringe_raum(s, i);
            if i < bytes.len() {
                i += naechste_char_len(s, i);
            }
            if tiefe == 0 {
                return Some(i);
            }
            continue;
        }
        i += naechste_char_len(s, i);
    }
    None
}

/// Iterative nesting guard matching FS2's recursive reader so adversarial LaTeX cannot overflow the stack.
fn ist_zu_tief(s: &str) -> bool {
    #[derive(Clone, Copy)]
    enum Rahmen {
        Gruppe,
        Args(usize),
        Grenzen(u8),
    }

    let bytes = s.as_bytes();
    let mut i = 0;
    let mut rund = 0usize;
    let mut eckig = 0usize;
    let mut left_tiefe = 0usize;
    let mut dirac_tiefe = 0usize;
    let mut rahmen: Vec<Rahmen> = Vec::new();

    let beende_atom = |rahmen: &mut Vec<Rahmen>, nach: usize| {
        let naechster = ueberspringe_raum(s, nach);
        let folgt_grenze = matches!(bytes.get(naechster), Some(b'_' | b'^'));
        while let Some(top) = rahmen.last_mut() {
            match top {
                Rahmen::Gruppe => break,
                Rahmen::Args(rest) => {
                    *rest -= 1;
                    if *rest == 0 {
                        rahmen.pop();
                    } else {
                        break;
                    }
                }
                Rahmen::Grenzen(rest) => {
                    if *rest > 1 && folgt_grenze {
                        *rest -= 1;
                        break;
                    }
                    rahmen.pop();
                }
            }
        }
    };

    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b == b'\\' {
            let rest = &s[i..];
            let weiter = befehl_ende(s, i);
            if befehl_passt(rest, r"\left") {
                left_tiefe += 1;
                if left_tiefe > MAX_TIEFE {
                    return true;
                }
                beende_atom(&mut rahmen, weiter);
            } else if befehl_passt(rest, r"\right") {
                left_tiefe = left_tiefe.saturating_sub(1);
                beende_atom(&mut rahmen, weiter);
            } else if befehl_passt(rest, r"\langle") {
                dirac_tiefe += 1;
                if dirac_tiefe > MAX_TIEFE {
                    return true;
                }
                beende_atom(&mut rahmen, weiter);
            } else if befehl_passt(rest, r"\rangle") {
                dirac_tiefe = dirac_tiefe.saturating_sub(1);
                beende_atom(&mut rahmen, weiter);
            } else if [r"\frac", r"\dfrac", r"\tfrac"]
                .iter()
                .any(|cmd| befehl_passt(rest, cmd))
            {
                rahmen.push(Rahmen::Args(2));
                if rahmen.len() > MAX_TIEFE {
                    return true;
                }
            } else if befehl_passt(rest, r"\sqrt") {
                let mut p = ueberspringe_raum(s, weiter);
                if p < bytes.len() && bytes[p] == b'[' {
                    p = s[p..].find(']').map_or(bytes.len(), |rel| p + rel + 1);
                }
                rahmen.push(Rahmen::Args(1));
                if rahmen.len() > MAX_TIEFE {
                    return true;
                }
                i = p;
                continue;
            } else if [
                r"\braket",
                r"\ket",
                r"\bra",
                r"\overline",
                r"\tilde",
                r"\ddot",
                r"\vec",
                r"\hat",
                r"\dot",
                r"\bar",
            ]
            .iter()
            .any(|cmd| befehl_passt(rest, cmd))
            {
                rahmen.push(Rahmen::Args(1));
                if rahmen.len() > MAX_TIEFE {
                    return true;
                }
            } else if [
                r"\sum", r"\prod", r"\int", r"\oint", r"\limsup", r"\liminf", r"\lim", r"\sup",
                r"\inf", r"\max", r"\min",
            ]
            .iter()
            .any(|cmd| befehl_passt(rest, cmd))
            {
                let mut p = ueberspringe_raum(s, weiter);
                if befehl_passt(&s[p..], r"\limits") {
                    p = ueberspringe_raum(s, p + r"\limits".len());
                } else if befehl_passt(&s[p..], r"\nolimits") {
                    p = ueberspringe_raum(s, p + r"\nolimits".len());
                }
                if matches!(bytes.get(p), Some(b'_' | b'^')) {
                    rahmen.push(Rahmen::Grenzen(2));
                    if rahmen.len() > MAX_TIEFE {
                        return true;
                    }
                } else {
                    beende_atom(&mut rahmen, p);
                }
                i = p;
                continue;
            } else if [
                r"\operatorname",
                r"\boldsymbol",
                r"\mathcal",
                r"\mathrm",
                r"\mathbf",
                r"\mathit",
                r"\mathbb",
                r"\text",
                r"\bm",
            ]
            .iter()
            .any(|cmd| befehl_passt(rest, cmd))
            {
                let p = ueberspringe_raum(s, weiter);
                i = if p >= bytes.len() {
                    p
                } else if bytes[p] == b'{' {
                    s[p..].find('}').map_or(bytes.len(), |rel| p + rel + 1)
                } else {
                    p + naechste_char_len(s, p)
                };
                beende_atom(&mut rahmen, i);
                continue;
            } else {
                beende_atom(&mut rahmen, weiter);
            }
            i = weiter;
            continue;
        }
        match b {
            b'{' => {
                rahmen.push(Rahmen::Gruppe);
                if rahmen.len() > MAX_TIEFE {
                    return true;
                }
                i += 1;
            }
            b'}' => {
                // Close the innermost `{...}` frame (discarding any unfinished inner prefixes).
                while let Some(top) = rahmen.pop() {
                    if matches!(top, Rahmen::Gruppe) {
                        beende_atom(&mut rahmen, i + 1);
                        break;
                    }
                }
                i += 1;
            }
            b'(' => {
                rund += 1;
                if rund > MAX_TIEFE {
                    return true;
                }
                beende_atom(&mut rahmen, i + 1);
                i += 1;
            }
            b')' => {
                rund = rund.saturating_sub(1);
                beende_atom(&mut rahmen, i + 1);
                i += 1;
            }
            b'[' => {
                eckig += 1;
                if eckig > MAX_TIEFE {
                    return true;
                }
                beende_atom(&mut rahmen, i + 1);
                i += 1;
            }
            b']' => {
                eckig = eckig.saturating_sub(1);
                beende_atom(&mut rahmen, i + 1);
                i += 1;
            }
            b'^' | b'_' => {
                rahmen.push(Rahmen::Args(1));
                if rahmen.len() > MAX_TIEFE {
                    return true;
                }
                i += 1;
            }
            b'0'..=b'9' => {
                while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
                    i += 1;
                }
                beende_atom(&mut rahmen, i);
            }
            _ => {
                let rest = &s[i..];
                let weiter = i + naechste_char_len(s, i);
                if rest.starts_with('√') {
                    rahmen.push(Rahmen::Args(1));
                    if rahmen.len() > MAX_TIEFE {
                        return true;
                    }
                } else if rest.starts_with('⟨') {
                    dirac_tiefe += 1;
                    if dirac_tiefe > MAX_TIEFE {
                        return true;
                    }
                    beende_atom(&mut rahmen, weiter);
                } else if rest.starts_with('⟩') {
                    dirac_tiefe = dirac_tiefe.saturating_sub(1);
                    beende_atom(&mut rahmen, weiter);
                } else {
                    beende_atom(&mut rahmen, weiter);
                }
                i = weiter;
            }
        }
    }
    false
}

fn ueberspringe_raum(s: &str, mut i: usize) -> usize {
    let bytes = s.as_bytes();
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    i
}

fn ueberspringe_raum_und_abstand(s: &str, mut i: usize) -> usize {
    loop {
        i = ueberspringe_raum(s, i);
        let rest = &s[i..];
        if rest.starts_with(r"\,")
            || rest.starts_with(r"\;")
            || rest.starts_with(r"\:")
            || rest.starts_with(r"\!")
            || rest.starts_with(r"\ ")
        {
            i += 2;
        } else if befehl_passt(rest, r"\qquad") {
            i += 6;
        } else if befehl_passt(rest, r"\quad") {
            i += 5;
        } else {
            return i;
        }
    }
}

fn befehl_passt(rest: &str, cmd: &str) -> bool {
    let Some(danach) = rest.strip_prefix(cmd) else {
        return false;
    };
    // Avoid matching `\le` against `\left` or `\ne` against `\neq`.
    !danach
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphabetic)
}

fn befehl_ende(s: &str, start: usize) -> usize {
    let bytes = s.as_bytes();
    if start + 1 >= bytes.len() {
        return bytes.len();
    }
    if bytes[start + 1].is_ascii_alphabetic() {
        let mut i = start + 1;
        while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
            i += 1;
        }
        i
    } else {
        start + 1 + naechste_char_len(s, start + 1)
    }
}

fn naechste_char_len(s: &str, i: usize) -> usize {
    s[i..].chars().next().map_or(1, char::len_utf8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_or_whitespace_formula_returns_empty() {
        assert!(formel_teilstuecke("").is_empty());
        assert!(formel_teilstuecke("   ").is_empty());
        assert!(formel_teilstuecke("$$  $$").is_empty());
        assert_eq!(formel_sprechtext(""), None);
    }

    #[test]
    fn equation_splits_into_lhs_operator_and_rhs_with_navigation() {
        let teile = formel_teilstuecke(r"F = m \cdot a");
        assert!(!teile.is_empty());
        assert_eq!(teile[0].id, "0");
        assert_eq!(teile[0].tiefe, 0);
        assert_eq!(teile[0].sprechtext, "F gleich m mal a");
        assert_eq!(
            formel_sprechtext(r"$F = m \cdot a$").as_deref(),
            Some("F gleich m mal a")
        );

        // Direct children of root: F, =, m \cdot a
        let lhs = hinein(&teile, 0).expect("root has children");
        assert_eq!(teile[lhs].latex, "F");
        assert_eq!(teile[lhs].tiefe, 1);

        let eq = naechster_teil(&teile, lhs).expect("= after F");
        assert_eq!(teile[eq].latex, "=");
        assert_eq!(teile[eq].sprechtext, "gleich");

        let rhs = naechster_teil(&teile, eq).expect("rhs after =");
        assert_eq!(teile[rhs].latex, r"m \cdot a");
        assert_eq!(teile[rhs].sprechtext, "m mal a");
        assert_eq!(naechster_teil(&teile, rhs), None);

        // Navigate back and up
        assert_eq!(voriger_teil(&teile, rhs), Some(eq));
        assert_eq!(voriger_teil(&teile, eq), Some(lhs));
        assert_eq!(voriger_teil(&teile, lhs), None);
        assert_eq!(hinaus(&teile, rhs), Some(0));
        assert_eq!(hinaus(&teile, 0), None);

        // Descend into rhs: m, \cdot, a
        let rhs_first = hinein(&teile, rhs).expect("rhs has children");
        assert_eq!(teile[rhs_first].latex, "m");
        assert_eq!(teile[rhs_first].tiefe, 2);
        assert_eq!(hinaus(&teile, rhs_first), Some(rhs));
    }

    #[test]
    fn speech_matches_fs2_voice_word_for_word() {
        for latex in [
            r"\frac{a}{b}",
            r"\sqrt[3]{8}",
            r"v^2",
            r"\frac{1}{2} m v^2",
            r"\nabla \cdot \vec B = 0",
            r"E = \sqrt{(pc)^2 + (mc^2)^2}",
        ] {
            let teile = formel_teilstuecke(latex);
            let fs2 = formel_in_worten(latex).expect("FS2 reads formula");
            assert_eq!(teile[0].sprechtext, fs2, "{latex}");
            assert_eq!(formel_sprechtext(latex).as_deref(), Some(fs2.as_str()));
        }

        // Fraction children
        let bruch = formel_teilstuecke(r"\frac{a}{b}");
        assert_eq!(bruch[0].sprechtext, "a durch b");
        let zaehler = hinein(&bruch, 0).expect("numerator");
        assert_eq!(bruch[zaehler].latex, "a");
        assert_eq!(bruch[zaehler].sprechtext, "a");
        let nenner = naechster_teil(&bruch, zaehler).expect("denominator");
        assert_eq!(bruch[nenner].latex, "b");
        assert_eq!(bruch[nenner].sprechtext, "b");
        assert_eq!(naechster_teil(&bruch, nenner), None);

        // N-th root children
        let dritte = formel_teilstuecke(r"\sqrt[3]{8}");
        assert_eq!(dritte[0].sprechtext, "3-te Wurzel aus 8");
        let grad = hinein(&dritte, 0).expect("root degree");
        assert_eq!(dritte[grad].latex, "3");
        let rad = naechster_teil(&dritte, grad).expect("radicand");
        assert_eq!(dritte[rad].latex, "8");

        // Power children and unique deterministic IDs
        let ekin = formel_teilstuecke(r"\frac{1}{2} m v^2");
        let ids: std::collections::HashSet<&str> = ekin.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids.len(), ekin.len());
    }

    #[test]
    fn malformed_or_unknown_latex_never_panics_and_never_invents_speech() {
        for kaputt in [
            r"\frac{a}",
            r"\frac{",
            r"\sqrt{",
            "((a + b",
            "a^{",
            "^",
            r"\wp(z)",
            &format!("{}1{}", r"\frac{".repeat(64), "}{1}".repeat(64)),
        ] {
            let teile = formel_teilstuecke(kaputt);
            assert!(!teile.is_empty(), "must produce nodes for {kaputt:?}");
        }
        assert_eq!(formel_sprechtext(r"\wp(z)"), None);
        assert_eq!(formel_sprechtext(r"\frac{a"), None);
    }

    #[test]
    fn navigation_handles_out_of_bounds_and_empty_safely() {
        assert_eq!(naechster_teil(&[], 0), None);
        assert_eq!(voriger_teil(&[], 0), None);
        assert_eq!(hinein(&[], 0), None);
        assert_eq!(hinaus(&[], 0), None);

        let teile = formel_teilstuecke("x");
        assert_eq!(naechster_teil(&teile, 99), None);
        assert_eq!(voriger_teil(&teile, 99), None);
        assert_eq!(hinein(&teile, 99), None);
        assert_eq!(hinaus(&teile, 99), None);
        assert_eq!(hinein(&teile, 0), None);
    }

    #[test]
    fn equation_sum_and_nested_parentheses_navigate_cleanly() {
        // Equation `a + b = c`: top-level children are `a + b`, `=`, `c`.
        let eq = formel_teilstuecke("a + b = c");
        let lhs = hinein(&eq, 0).expect("lhs");
        assert_eq!(eq[lhs].latex, "a + b");
        assert_eq!(eq[lhs].sprechtext, "a plus b");
        let op = naechster_teil(&eq, lhs).expect("=");
        assert_eq!(eq[op].latex, "=");
        let rhs = naechster_teil(&eq, op).expect("rhs");
        assert_eq!(eq[rhs].latex, "c");
        assert_eq!(naechster_teil(&eq, rhs), None);
        assert_eq!(voriger_teil(&eq, lhs), None);

        // Descend into `a + b`: `a`, `+`, `b`.
        let a = hinein(&eq, lhs).expect("a");
        assert_eq!(eq[a].latex, "a");
        let plus = naechster_teil(&eq, a).expect("+");
        assert_eq!(eq[plus].latex, "+");
        let b = naechster_teil(&eq, plus).expect("b");
        assert_eq!(eq[b].latex, "b");
        assert_eq!(naechster_teil(&eq, b), None);

        // Nested parentheses preserve inner structure without dropping pieces.
        let klammern = formel_teilstuecke(r"\left(a + (b + c)\right)");
        assert_eq!(klammern[0].sprechtext, "a plus b plus c");
        let innen = hinein(&klammern, 0).expect("unwrapped body");
        assert_eq!(klammern[innen].latex, "a + (b + c)");
        let first = hinein(&klammern, innen).expect("a inside outer");
        let plus2 = naechster_teil(&klammern, first).expect("+ inside outer");
        let inner_group = naechster_teil(&klammern, plus2).expect("(b + c)");
        assert_eq!(klammern[inner_group].latex, "(b + c)");
        let inner_body = hinein(&klammern, inner_group).expect("b + c");
        assert_eq!(klammern[inner_body].latex, "b + c");
        assert_eq!(hinaus(&klammern, inner_body), Some(inner_group));

        for teile in [&eq, &klammern] {
            for (i, teil) in teile.iter().enumerate() {
                assert_eq!(teil.vor, voriger_teil(teile, i));
                assert_eq!(teil.nach, naechster_teil(teile, i));
                assert_eq!(teil.hinein, hinein(teile, i));
                assert_eq!(teil.hinaus, hinaus(teile, i));
            }
        }
    }

    #[test]
    fn unclosed_brackets_and_left_right_never_panic_or_falsely_unwrap() {
        for kaputt in [
            "{a + b",
            "(a + b",
            "[a + b",
            r"\left(a + b",
            r"\left[a + b",
            r"\left|a + b",
            r"\left(\left(a\right)",
            r"\left",
            r"\frac{a}{",
            r"\sqrt[3{x}",
            r"\sqrt[3]{",
            r"a^{",
            r"a_{",
            r"a + \",
            r"\",
            "$a + b",
        ] {
            let teile = formel_teilstuecke(kaputt);
            assert!(!teile.is_empty(), "must return nodes for {kaputt:?}");
            let _ = formel_sprechtext(kaputt);
        }
        // Unclosed outer `\left(` with a trailing `\right)` must stay a leaf, not strip `\left(`.
        let unbal = formel_teilstuecke(r"\left(\left(a\right)");
        assert_eq!(unbal.len(), 1);
        assert_eq!(unbal[0].latex, r"\left(\left(a\right)");
    }

    #[test]
    fn deeply_nested_formulas_never_overflow_stack() {
        let tief_geschweift = "{".repeat(5_000);
        let tief_geschlossen = format!("{}1{}", "{".repeat(5_000), "}".repeat(5_000));
        let tief_rund = format!("{}x{}", "(".repeat(2_000), ")".repeat(2_000));
        let tief_left = format!("{}x{}", r"\left(".repeat(1_000), r"\right)".repeat(1_000));
        let tief_bruch = format!("{}1{}", r"\frac{".repeat(500), "}{1}".repeat(500));
        let tief_bruch_rechts = r"\frac{1}".repeat(5_000);
        let tief_bruch_atom = r"\frac 1 ".repeat(5_000);
        let tief_bruch_zahl = r"\frac 12 ".repeat(5_000);
        let tief_summe = r"\sum_".repeat(5_000);
        let tief_summe_grenzen = r"\sum_{1}^".repeat(5_000);
        let tief_integral = r"\int\limits_".repeat(5_000);
        let tief_braket = format!(r"\braket{{{}1}}", r"\frac 1 ".repeat(5_000));
        let tief_sqrt_opt = format!(r"\sqrt[[]{}1", r"\frac 1 ".repeat(5_000));
        let tief_text_roh = format!(r"\text{{{{}}{}1", r"\frac 1 ".repeat(5_000));
        let tief_hoch = format!("{}x", "^".repeat(5_000));
        let tief_wurzel = format!("{}x", "√".repeat(5_000));

        for tief in [
            tief_geschweift,
            tief_geschlossen,
            tief_rund,
            tief_left,
            tief_bruch,
            tief_bruch_rechts,
            tief_bruch_atom,
            tief_bruch_zahl,
            tief_summe,
            tief_summe_grenzen,
            tief_integral,
            tief_braket,
            tief_sqrt_opt,
            tief_text_roh,
            tief_hoch,
            tief_wurzel,
        ] {
            let teile = formel_teilstuecke(&tief);
            assert!(!teile.is_empty());
            assert_eq!(formel_sprechtext(&tief), None);
        }

        // Flat sums of fractions and normal sums with limits must NOT be flagged as too deep.
        let flache_brueche = vec![r"\frac{1}{2}"; 40].join(" + ");
        assert!(!ist_zu_tief(&flache_brueche));
        assert!(formel_sprechtext(r"\sum_{n=0}^{\infty} \frac{1}{n^2}").is_some());
    }

    #[test]
    fn empty_and_unicode_whitespace_inputs_return_empty() {
        for leer in [
            "",
            "   ",
            "\t\n\u{00A0}\u{2003}",
            "$$",
            "$$ \u{00A0} $$",
            r"\[\]",
            r"\(\)",
        ] {
            assert!(
                formel_teilstuecke(leer).is_empty(),
                "expected empty for {leer:?}"
            );
            assert_eq!(formel_sprechtext(leer), None);
        }
    }

    #[test]
    fn multibyte_utf8_characters_handle_slice_boundaries_cleanly() {
        for eingabe in [
            "α + β = π",
            r"\frac{α + β}{π}",
            r"\left(α + π\right)",
            r"\α",
            "Länge = ä + ö + ü + ß",
            "∑ + ∫ + ≤ + ∞ + √α",
            "🚀 = α + 👩‍🔬",
            r"\frac{🚀}{β}",
            r"a^🚀 + b_β",
            r"\left(🚀\right)",
            "a\u{00A0}+\u{00A0}b",
        ] {
            let teile = formel_teilstuecke(eingabe);
            assert!(!teile.is_empty(), "must produce nodes for {eingabe:?}");
            let _ = formel_sprechtext(eingabe);
        }

        // Verify equation splitting works across Greek Unicode symbols.
        let eq = formel_teilstuecke("α + β = π");
        let lhs = hinein(&eq, 0).expect("lhs");
        assert_eq!(eq[lhs].latex, "α + β");
        let op = naechster_teil(&eq, lhs).expect("=");
        assert_eq!(eq[op].latex, "=");
        let rhs = naechster_teil(&eq, op).expect("rhs");
        assert_eq!(eq[rhs].latex, "π");
    }
}
