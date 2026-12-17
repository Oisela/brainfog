//! Deterministic LaTeX formula decomposition and German ClearSpeak-style phrasing (0.8.39, FL3K).
//!
//! Splits a formula into a pre-order list of navigable [`FormelTeil`] nodes with hierarchical IDs
//! and depth, so the UI can step through equations, fractions, powers, roots and parenthesized
//! groups while reading them aloud offline.

use serde::{Deserialize, Serialize};

/// Guard against pathological nesting (e.g. 64+ nested `\frac{`).
const MAX_TIEFE: usize = 32;

/// One navigable piece of a LaTeX formula.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FormelTeil {
    pub id: String,
    pub latex: String,
    pub sprechtext: String,
    pub tiefe: usize,
}

struct Knoten {
    latex: String,
    sprechtext: String,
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
    aus
}

/// Returns the German spoken text for a LaTeX formula (empty for blank input).
pub fn formel_sprechtext(latex: &str) -> String {
    let kern = entpacke_mathe_rahmen(latex);
    if kern.is_empty() {
        return String::new();
    }
    parse_ausdruck(kern, 0).sprechtext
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

fn flachklopfen(k: &Knoten, id: &str, tiefe: usize, aus: &mut Vec<FormelTeil>) {
    aus.push(FormelTeil {
        id: id.to_string(),
        latex: k.latex.clone(),
        sprechtext: k.sprechtext.clone(),
        tiefe,
    });
    for (idx, kind) in k.kinder.iter().enumerate() {
        let kind_id = format!("{id}.{idx}");
        flachklopfen(kind, &kind_id, tiefe + 1, aus);
    }
}

fn entpacke_mathe_rahmen(raw: &str) -> &str {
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

fn parse_ausdruck(src: &str, tiefe: usize) -> Knoten {
    let s = src.trim();
    if s.is_empty() {
        return blatt("", "");
    }
    if tiefe >= MAX_TIEFE {
        return blatt(s, &roh_sprechtext(s));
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
        let kinder: Vec<Knoten> = faktoren
            .iter()
            .map(|f| parse_faktor(f, tiefe + 1))
            .collect();
        let sprechtext = verbinde_sprechtext(&kinder);
        return Knoten {
            latex: s.to_string(),
            sprechtext,
            kinder,
        };
    }

    // 4. Single factor (fraction, root, parens, scripts, symbol)
    parse_faktor(s, tiefe)
}

fn baue_infix(orig: &str, teile: Vec<(&str, Option<&str>)>, tiefe: usize) -> Knoten {
    let mut kinder = Vec::with_capacity(teile.len());
    for (text, op_sprache) in teile {
        match op_sprache {
            Some(sprache) => kinder.push(blatt(text, sprache)),
            None => kinder.push(parse_ausdruck(text, tiefe + 1)),
        }
    }
    let sprechtext = verbinde_sprechtext(&kinder);
    Knoten {
        latex: orig.to_string(),
        sprechtext,
        kinder,
    }
}

fn verbinde_sprechtext(kinder: &[Knoten]) -> String {
    kinder
        .iter()
        .map(|k| k.sprechtext.trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn blatt(latex: &str, sprechtext: &str) -> Knoten {
    Knoten {
        latex: latex.to_string(),
        sprechtext: sprechtext.to_string(),
        kinder: Vec::new(),
    }
}

/// Splits `s` on top-level operators matched by `op_fn` (outside `{...}`, `(...)`, `[...]`).
fn teile_auf_ebene_null<'a>(
    s: &'a str,
    op_fn: fn(&str, usize, bool) -> Option<(usize, &'static str)>,
) -> Option<Vec<(&'a str, Option<&'static str>)>> {
    let bytes = s.as_bytes();
    let mut i = 0;
    let mut geschweift = 0usize;
    let mut rund = 0usize;
    let mut eckig = 0usize;
    let mut abschnitt_start = 0usize;
    let mut teile: Vec<(&'a str, Option<&'static str>)> = Vec::new();
    let mut hat_inhalt = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' {
            if geschweift == 0 && rund == 0 && eckig == 0 {
                if let Some((len, sprache)) = op_fn(s, i, hat_inhalt) {
                    let links = s[abschnitt_start..i].trim();
                    if !links.is_empty() {
                        teile.push((links, None));
                    }
                    teile.push((&s[i..i + len], Some(sprache)));
                    i += len;
                    abschnitt_start = i;
                    hat_inhalt = false;
                    continue;
                }
            }
            let cmd_ende = befehl_ende(s, i);
            i = cmd_ende;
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
                    if let Some((len, sprache)) = op_fn(s, i, hat_inhalt) {
                        let links = s[abschnitt_start..i].trim();
                        if !links.is_empty() {
                            teile.push((links, None));
                        }
                        teile.push((&s[i..i + len], Some(sprache)));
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
        teile.push((rest, None));
    }
    Some(teile)
}

fn relation_bei(s: &str, i: usize, _hat_inhalt: bool) -> Option<(usize, &'static str)> {
    let rest = &s[i..];
    for (muster, sprache) in [
        (r"\Leftrightarrow", "genau dann wenn"),
        (r"\Rightarrow", "daraus folgt"),
        (r"\rightarrow", "geht gegen"),
        (r"\approx", "ungefähr gleich"),
        (r"\equiv", "identisch gleich"),
        (r"\propto", "proportional zu"),
        (r"\neq", "ungleich"),
        (r"\leq", "kleiner gleich"),
        (r"\geq", "größer gleich"),
        (r"\ne", "ungleich"),
        (r"\le", "kleiner gleich"),
        (r"\ge", "größer gleich"),
        (r"\to", "geht gegen"),
    ] {
        if befehl_passt(rest, muster) {
            return Some((muster.len(), sprache));
        }
    }
    match rest.as_bytes().first()? {
        b'=' => Some((1, "gleich")),
        b'<' => Some((1, "kleiner als")),
        b'>' => Some((1, "größer als")),
        _ => None,
    }
}

fn summe_op_bei(s: &str, i: usize, hat_inhalt: bool) -> Option<(usize, &'static str)> {
    if !hat_inhalt {
        return None;
    }
    let rest = &s[i..];
    if befehl_passt(rest, r"\pm") {
        return Some((3, "plus minus"));
    }
    if befehl_passt(rest, r"\mp") {
        return Some((3, "minus plus"));
    }
    match rest.as_bytes().first()? {
        b'+' => Some((1, "plus")),
        b'-' => Some((1, "minus")),
        _ => None,
    }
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
    if s.is_empty() {
        return blatt("", "");
    }
    if tiefe >= MAX_TIEFE {
        return blatt(s, &roh_sprechtext(s));
    }

    // Explicit multiplicative operators
    match s {
        r"\cdot" | r"\times" | "*" => return blatt(s, "mal"),
        r"\div" | "/" => return blatt(s, "geteilt durch"),
        _ => {}
    }

    // Leading unary minus / plus
    if let Some(rest) = s.strip_prefix('-') {
        let rest = rest.trim();
        if !rest.is_empty() {
            let innen = parse_faktor(rest, tiefe + 1);
            let sprechtext = format!("minus {}", innen.sprechtext);
            return Knoten {
                latex: s.to_string(),
                sprechtext,
                kinder: vec![innen],
            };
        }
    }

    // Check for base + trailing scripts (^ and/or _)
    if let Some((basis_str, sub_str, exp_str)) = trenne_skripte(s) {
        let basis = parse_basis(basis_str, tiefe + 1);
        let mut kinder = vec![basis];
        let mut sprech = kinder[0].sprechtext.clone();
        if let Some(sub) = sub_str {
            let sub_k = parse_ausdruck(sub, tiefe + 1);
            if !sub_k.sprechtext.is_empty() {
                sprech.push_str(" Index ");
                sprech.push_str(&sub_k.sprechtext);
            }
            kinder.push(sub_k);
        }
        if let Some(exp) = exp_str {
            let exp_k = parse_ausdruck(exp, tiefe + 1);
            if !exp_k.sprechtext.is_empty() {
                sprech.push_str(" hoch ");
                sprech.push_str(&exp_k.sprechtext);
            }
            kinder.push(exp_k);
        }
        return Knoten {
            latex: s.to_string(),
            sprechtext: sprech,
            kinder,
        };
    }

    parse_basis(s, tiefe)
}

fn parse_basis(s: &str, tiefe: usize) -> Knoten {
    let s = s.trim();
    if s.is_empty() {
        return blatt("", "");
    }
    if tiefe >= MAX_TIEFE {
        return blatt(s, &roh_sprechtext(s));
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
    if let Some((innen, offen, zu)) = entpacke_klammer(s) {
        let kind = parse_ausdruck(innen, tiefe + 1);
        let sprechtext = if offen == "|" {
            format!("Betrag von {}", kind.sprechtext)
        } else {
            format!("{offen} {} {zu}", kind.sprechtext)
        };
        return Knoten {
            latex: s.to_string(),
            sprechtext,
            kinder: vec![kind],
        };
    }

    // Formatting commands: \text{...}, \mathrm{...}, \mathbf{...}, \mathit{...}, \operatorname{...}
    for cmd in [
        r"\operatorname",
        r"\mathrm",
        r"\mathbf",
        r"\mathit",
        r"\text",
    ] {
        if befehl_passt(s, cmd) {
            if let Some((arg, _)) = lies_arg(s, cmd.len()) {
                return blatt(s, arg.trim());
            }
        }
    }

    // Accents: \vec{x}, \hat{x}, \dot{x}, \ddot{x}, \bar{x}
    for (cmd, praefix, suffix) in [
        (r"\vec", "Vektor ", ""),
        (r"\hat", "", " Dach"),
        (r"\ddot", "", " Doppelpunkt"),
        (r"\dot", "", " Punkt"),
        (r"\bar", "", " Quer"),
    ] {
        if befehl_passt(s, cmd) {
            if let Some((arg, _)) = lies_arg(s, cmd.len()) {
                let innen = parse_ausdruck(arg, tiefe + 1);
                let sprechtext = format!("{praefix}{}{suffix}", innen.sprechtext);
                return Knoten {
                    latex: s.to_string(),
                    sprechtext,
                    kinder: vec![innen],
                };
            }
        }
    }

    // Known LaTeX symbol / Greek letter / function
    if let Some(sprache) = symbol_sprechtext(s) {
        return blatt(s, sprache);
    }

    // Graceful fallback for unknown commands or malformed fragments
    blatt(s, &roh_sprechtext(s))
}

fn parse_bruch(s: &str, nach_cmd: usize, tiefe: usize) -> Knoten {
    let Some((zaehler_raw, pos1)) = lies_arg(s, nach_cmd) else {
        return blatt(s, "Bruch");
    };
    let zaehler = parse_ausdruck(zaehler_raw, tiefe + 1);
    let Some((nenner_raw, _)) = lies_arg(s, pos1) else {
        let sprechtext = if zaehler.sprechtext.is_empty() {
            "Bruch".to_string()
        } else {
            format!("Bruch mit Zähler {}", zaehler.sprechtext)
        };
        return Knoten {
            latex: s.to_string(),
            sprechtext,
            kinder: vec![zaehler],
        };
    };
    let nenner = parse_ausdruck(nenner_raw, tiefe + 1);
    let sprechtext = format!(
        "Bruch mit Zähler {}, Nenner {}",
        zaehler.sprechtext, nenner.sprechtext
    );
    Knoten {
        latex: s.to_string(),
        sprechtext,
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
        return blatt(s, "Wurzel");
    };
    let radikand = parse_ausdruck(rad_raw, tiefe + 1);
    let mut kinder = Vec::new();
    let sprechtext = match grad {
        Some(g) => {
            let txt = format!("{}. Wurzel aus {}", g.sprechtext, radikand.sprechtext);
            kinder.push(g);
            kinder.push(radikand);
            txt
        }
        None => {
            let txt = format!("Wurzel aus {}", radikand.sprechtext);
            kinder.push(radikand);
            txt
        }
    };
    Knoten {
        latex: s.to_string(),
        sprechtext,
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

    // \left ... \right
    if befehl_passt(rest, r"\left") {
        return finde_left_right_ende(s, start);
    }

    // \frac, \dfrac, \tfrac + 2 args
    for cmd in [r"\frac", r"\dfrac", r"\tfrac"] {
        if befehl_passt(rest, cmd) {
            let p1 = konsumiere_skript_arg(s, start + cmd.len());
            return konsumiere_skript_arg(s, p1);
        }
    }

    // \sqrt[n]{x} or \sqrt{x}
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

    // Commands taking 1 argument
    for cmd in [
        r"\operatorname",
        r"\mathrm",
        r"\mathbf",
        r"\mathit",
        r"\text",
        r"\vec",
        r"\hat",
        r"\ddot",
        r"\dot",
        r"\bar",
    ] {
        if befehl_passt(rest, cmd) {
            return konsumiere_skript_arg(s, start + cmd.len());
        }
    }

    // Other LaTeX command
    if bytes[start] == b'\\' {
        return befehl_ende(s, start);
    }

    // Delimited groups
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

fn entpacke_klammer(s: &str) -> Option<(&str, &'static str, &'static str)> {
    if befehl_passt(s, r"\left") && finde_left_right_ende(s, 0) == s.len() {
        let nach_left = ueberspringe_raum(s, r"\left".len());
        let (offen_len, offen, zu) = match s.as_bytes().get(nach_left)? {
            b'(' => (1, "Klammer auf", "Klammer zu"),
            b'[' => (1, "eckige Klammer auf", "eckige Klammer zu"),
            b'|' => (1, "|", "|"),
            _ => return None,
        };
        if let Some(vor_right) = s
            .strip_suffix(r"\right)")
            .or_else(|| s.strip_suffix(r"\right]"))
            .or_else(|| s.strip_suffix(r"\right|"))
        {
            let innen_start = nach_left + offen_len;
            if innen_start <= vor_right.len() {
                return Some((vor_right[innen_start..].trim(), offen, zu));
            }
        }
        return None;
    }
    for (o, c, offen, zu) in [
        (b'(', b')', "Klammer auf", "Klammer zu"),
        (b'[', b']', "eckige Klammer auf", "eckige Klammer zu"),
    ] {
        if s.as_bytes().first() == Some(&o) && s.as_bytes().last() == Some(&c) {
            let ende = finde_klammer_ende(s, 0, o, c);
            if ende + 1 == s.len() {
                return Some((s[1..ende].trim(), offen, zu));
            }
        }
    }
    if s.len() >= 2 && s.starts_with('|') && s.ends_with('|') && !s[1..s.len() - 1].contains('|') {
        return Some((s[1..s.len() - 1].trim(), "|", "|"));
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
                return i;
            }
            continue;
        }
        i += naechste_char_len(s, i);
    }
    bytes.len()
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

fn symbol_sprechtext(s: &str) -> Option<&'static str> {
    Some(match s {
        r"\alpha" => "Alpha",
        r"\beta" => "Beta",
        r"\gamma" => "Gamma",
        r"\Gamma" => "groß Gamma",
        r"\delta" => "Delta",
        r"\Delta" => "Delta",
        r"\epsilon" | r"\varepsilon" => "Epsilon",
        r"\zeta" => "Zeta",
        r"\eta" => "Eta",
        r"\theta" | r"\vartheta" => "Theta",
        r"\Theta" => "groß Theta",
        r"\kappa" => "Kappa",
        r"\lambda" => "Lambda",
        r"\Lambda" => "groß Lambda",
        r"\mu" => "My",
        r"\nu" => "Ny",
        r"\xi" => "Xi",
        r"\pi" => "Pi",
        r"\Pi" => "groß Pi",
        r"\rho" | r"\varrho" => "Rho",
        r"\sigma" => "Sigma",
        r"\Sigma" => "groß Sigma",
        r"\tau" => "Tau",
        r"\phi" | r"\varphi" => "Phi",
        r"\Phi" => "groß Phi",
        r"\chi" => "Chi",
        r"\psi" => "Psi",
        r"\Psi" => "groß Psi",
        r"\omega" => "Omega",
        r"\Omega" => "groß Omega",
        r"\sin" => "Sinus",
        r"\cos" => "Kosinus",
        r"\tan" => "Tangens",
        r"\ln" => "natürlicher Logarithmus",
        r"\log" => "Logarithmus",
        r"\exp" => "Exponentialfunktion",
        r"\lim" => "Limes",
        r"\sum" => "Summe",
        r"\prod" => "Produkt",
        r"\int" => "Integral",
        r"\infty" => "unendlich",
        r"\partial" => "partiell",
        r"\nabla" => "Nabla",
        r"\hbar" => "h quer",
        r"\pm" => "plus minus",
        r"\mp" => "minus plus",
        _ => return None,
    })
}

fn roh_sprechtext(s: &str) -> String {
    let bereinigt: String = s
        .replace(['\\', '{', '}'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if bereinigt.is_empty() {
        s.trim().to_string()
    } else {
        bereinigt
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_or_whitespace_formula_returns_empty() {
        assert!(formel_teilstuecke("").is_empty());
        assert!(formel_teilstuecke("   ").is_empty());
        assert!(formel_teilstuecke("$$  $$").is_empty());
        assert_eq!(formel_sprechtext(""), "");
    }

    #[test]
    fn equation_splits_into_lhs_operator_and_rhs_with_navigation() {
        let teile = formel_teilstuecke(r"F = m \cdot a");
        assert!(!teile.is_empty());
        assert_eq!(teile[0].id, "0");
        assert_eq!(teile[0].tiefe, 0);
        assert!(teile[0].sprechtext.contains("gleich"));
        assert!(teile[0].sprechtext.contains("mal"));

        // Direct children of root: F, =, m \cdot a
        let lhs = hinein(&teile, 0).expect("root has children");
        assert_eq!(teile[lhs].latex, "F");
        assert_eq!(teile[lhs].tiefe, 1);

        let eq = naechster_teil(&teile, lhs).expect("= after F");
        assert_eq!(teile[eq].latex, "=");
        assert_eq!(teile[eq].sprechtext, "gleich");

        let rhs = naechster_teil(&teile, eq).expect("rhs after =");
        assert_eq!(teile[rhs].latex, r"m \cdot a");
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
    fn fraction_has_clearspeak_and_numerator_denominator_children() {
        let teile = formel_teilstuecke(r"\frac{a}{b}");
        assert_eq!(teile[0].tiefe, 0);
        assert_eq!(teile[0].sprechtext, "Bruch mit Zähler a, Nenner b");

        let zaehler = hinein(&teile, 0).expect("numerator");
        assert_eq!(teile[zaehler].latex, "a");
        assert_eq!(teile[zaehler].sprechtext, "a");

        let nenner = naechster_teil(&teile, zaehler).expect("denominator");
        assert_eq!(teile[nenner].latex, "b");
        assert_eq!(teile[nenner].sprechtext, "b");
        assert_eq!(naechster_teil(&teile, nenner), None);
    }

    #[test]
    fn power_and_kinetic_energy_formula() {
        let potenz = formel_teilstuecke("v^2");
        assert_eq!(potenz[0].sprechtext, "v hoch 2");
        let basis = hinein(&potenz, 0).expect("base");
        assert_eq!(potenz[basis].latex, "v");
        let exp = naechster_teil(&potenz, basis).expect("exponent");
        assert_eq!(potenz[exp].latex, "2");

        let ekin = formel_teilstuecke(r"\frac{1}{2} m v^2");
        assert!(ekin[0].sprechtext.contains("Bruch mit Zähler 1, Nenner 2"));
        assert!(ekin[0].sprechtext.contains("hoch 2"));
        // Deterministic IDs, all unique
        let ids: std::collections::HashSet<&str> = ekin.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids.len(), ekin.len());
    }

    #[test]
    fn root_and_parenthesized_sum_relativistic_energy() {
        let wurzel = formel_teilstuecke(r"\sqrt{x}");
        assert_eq!(wurzel[0].sprechtext, "Wurzel aus x");
        let radikand = hinein(&wurzel, 0).expect("radicand");
        assert_eq!(wurzel[radikand].latex, "x");

        let dritte = formel_teilstuecke(r"\sqrt[3]{8}");
        assert_eq!(dritte[0].sprechtext, "3. Wurzel aus 8");
        let grad = hinein(&dritte, 0).expect("root degree");
        assert_eq!(dritte[grad].latex, "3");
        let rad = naechster_teil(&dritte, grad).expect("radicand");
        assert_eq!(dritte[rad].latex, "8");

        let rel = formel_teilstuecke(r"E = \sqrt{(pc)^2 + (mc^2)^2}");
        assert!(rel[0].sprechtext.contains("E gleich Wurzel aus"));
        assert!(rel[0].sprechtext.contains("plus"));
        assert!(rel[0].sprechtext.contains("Klammer auf"));
        assert!(rel[0].sprechtext.contains("hoch 2"));
    }

    #[test]
    fn malformed_or_incomplete_latex_falls_back_without_panic() {
        for kaputt in [
            r"\frac{a}",
            r"\frac{",
            r"\sqrt{",
            "((a + b",
            "a^{",
            "^",
            r"\unbekannt{x}",
            &format!("{}1{}", r"\frac{".repeat(64), "}{1}".repeat(64)),
        ] {
            let teile = formel_teilstuecke(kaputt);
            assert!(!teile.is_empty(), "must produce fallback for {kaputt:?}");
            assert!(
                !teile[0].sprechtext.is_empty(),
                "non-empty speech for {kaputt:?}"
            );
        }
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
}
