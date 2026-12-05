//! Larger formulas stand on the board (FW1): a small thing like „durch x²“ the tutor may only say,
//! but a formula with more than one operator, a fraction, root, integral or sum that he writes or
//! says in the chat must stand on the whiteboard too. The rule is the core's: after his answer the
//! program lays every such formula that does not lie there yet as a tile of its own.

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use super::{abgelehnt, platz, BrettStand};
use crate::error::Result;
use crate::{Id, Vault};

/// Any of these makes a formula large on its own.
const GROSS: &[&str] = &[
    "\\frac", "\\dfrac", "\\tfrac", "\\sqrt", "\\int", "\\oint", "\\iint", "\\iiint", "\\sum",
    "\\prod", "\\lim",
];
/// Operators and relations as commands; `\le` also counts `\left`, which [`operatoren`] leaves out.
const BEFEHLE: &[&str] = &[
    "\\cdot", "\\times", "\\pm", "\\mp", "\\div", "\\approx", "\\neq", "\\propto", "\\leq",
    "\\geq", "\\le", "\\ge", "\\equiv", "\\sim",
];

fn operatoren(f: &str) -> usize {
    let ohne = f.replace("\\left", "").replace("\\right", "");
    let zeichen = ohne.chars().filter(|c| "+-=<>/".contains(*c)).count();
    let mut befehle = 0;
    let mut rest = ohne.as_str();
    while let Some(i) = rest.find('\\') {
        rest = &rest[i..];
        let name_ende = rest[1..]
            .find(|c: char| !c.is_ascii_alphabetic())
            .map_or(rest.len(), |n| n + 1);
        if BEFEHLE.contains(&&rest[..name_ende]) {
            befehle += 1;
        }
        rest = &rest[name_ende.max(1)..];
    }
    zeichen + befehle
}

/// Whether formula `f` (LaTeX without `$`) is more than a small thing: more than one operator, or
/// a fraction, root, integral, sum, product or limit.
pub fn ist_gross(f: &str) -> bool {
    GROSS.iter().any(|g| f.contains(g)) || operatoren(f) > 1
}

/// The large formulas of `text` in `$…$` or `$$…$$`, each once, in order.
pub fn grosse_formeln(text: &str) -> Vec<String> {
    let norm = text.replace("$$", "$");
    let mut aus: Vec<String> = Vec::new();
    for (i, teil) in norm.split('$').enumerate() {
        let f = teil.trim();
        // Odd parts stand between two `$`; the last one without its closing `$` is no formula.
        if i % 2 == 1
            && norm.split('$').count() > i + 1
            && ist_gross(f)
            && !aus.iter().any(|a| a == f)
        {
            aus.push(f.to_string());
        }
    }
    aus
}

/// A formula as compared: without spaces, braces, `$` and the tutor's term marks.
fn vergleichbar(f: &str) -> String {
    f.replace("\\htmlClass", "")
        .chars()
        .filter(|c| !c.is_whitespace() && !"{}$".contains(*c))
        .collect()
}

/// Every formula that lies on the board, as compared.
fn auf_dem_brett(st: &BrettStand) -> Vec<String> {
    let text = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or_default().to_string();
    st.elemente
        .iter()
        .flat_map(|l| {
            let el = &l.element;
            let mut fs = vec![text(el.get("formel"))];
            for z in el
                .get("zeilen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                // A row of a `formel` has its own `formel` (FG1), one of a `rechnung` two sides.
                let zeichen = z.get("zeichen").and_then(Value::as_str).unwrap_or("=");
                fs.push(match z.get("formel") {
                    Some(f) => text(Some(f)),
                    None => format!("{}{zeichen}{}", text(z.get("links")), text(z.get("rechts"))),
                });
            }
            fs
        })
        .map(|f| vergleichbar(&f))
        .filter(|f| !f.is_empty())
        .collect()
}

/// The large formulas of `text` that do not stand on the board yet, also not as part of a line.
pub fn fehlende(st: &BrettStand, text: &str) -> Vec<String> {
    let da = auf_dem_brett(st);
    grosse_formeln(text)
        .into_iter()
        .filter(|f| {
            let v = vergleichbar(f);
            !da.iter().any(|d| d.contains(&v))
        })
        .collect()
}

/// Lays each large formula of the tutor's answer `text` that board `brett` lacks as a `formel` of
/// the tutor, placed as his tiles are; how many it laid.
pub fn auflegen(
    vault: &Vault,
    brett: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<usize> {
    let st = super::lesen(vault, brett)?;
    let fehlt = fehlende(&st, text);
    if fehlt.is_empty() {
        return Ok(0);
    }
    let liegt = platz::liegt(&st, &super::gezeigt(vault, brett, jetzt));
    let mut els: Vec<Value> = fehlt
        .iter()
        .map(|f| json!({"art": "formel", "id": Id::new().to_string(), "formel": format!("${f}$"), "x": 0, "y": 0}))
        .collect();
    platz::lege(
        liegt,
        els.iter_mut().filter_map(Value::as_object_mut).collect(),
    )
    .map_err(abgelehnt)?;
    let ereignisse = els
        .into_iter()
        .map(
            |el| match json!({"art": "brett_lege", "element": el, "wer": "tutor"}) {
                Value::Object(e) => e,
                _ => unreachable!(),
            },
        )
        .collect();
    super::anhaengen_alle(vault, brett, ereignisse, jetzt)?;
    Ok(fehlt.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_things_may_be_said_larger_formulas_are_large() {
        for klein in ["x^2", "E = mc^2", "\\vec E", "\\varepsilon_0", "-q"] {
            assert!(!ist_gross(klein), "{klein}");
        }
        for gross in [
            "E = \\frac{Q}{4\\pi\\varepsilon_0 r^2}",
            "a = b + c",
            "\\int_0^1 x\\,dx",
            "\\sum_n a_n",
            "F = q \\cdot E \\cdot r",
            "\\sqrt{2}",
        ] {
            assert!(ist_gross(gross), "{gross}");
        }
        // `\left(` is a bracket, not `\le`.
        assert!(!ist_gross("\\left( x \\right)^2"));
    }

    #[test]
    fn finds_each_large_formula_of_a_text_once() {
        let t = "Teil durch $x^2$. Dann gilt $$E = \\frac{Q}{r^2}$$ und wieder $E = \\frac{Q}{r^2}$, offen $a+b+c";
        assert_eq!(grosse_formeln(t), vec!["E = \\frac{Q}{r^2}".to_string()]);
    }

    #[test]
    fn lays_what_the_board_lacks_once_and_nothing_that_stands_there() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-05T15:00:00+01:00").unwrap();
        let antwort = "Mit $E = \\frac{Q}{4\\pi r^2}$ und $x^2$ folgt das.";
        assert_eq!(auflegen(&v, &id, antwort, jetzt).unwrap(), 1);
        let st = super::super::lesen(&v, &id).unwrap();
        let formeln: Vec<_> = st.elemente.iter().map(|l| l.element.clone()).collect();
        assert_eq!(formeln.len(), 1, "{formeln:?}");
        assert!(serde_json::to_string(&formeln[0])
            .unwrap()
            .contains("frac{Q}"));
        // Said again, it stands already: nothing new, also with other spaces.
        assert_eq!(
            auflegen(&v, &id, "Also $E=\\frac{Q}{4\\pi r^2}$.", jetzt).unwrap(),
            0
        );
        assert_eq!(super::super::lesen(&v, &id).unwrap().elemente.len(), 1);
    }
}
