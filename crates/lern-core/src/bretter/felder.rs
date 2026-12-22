//! Dynamic drawing (0.8.55, D2): a move of the tutor draws a little, in short labels; the story,
//! the analogy and the question stay in the chat or the voice. `brett_lege` and `brett_block`
//! answer with these hints. A hint and no refusal: steps and blocks of four tiles stand in every
//! vault and in the `whiteboard` template, and a refusal would break them.
//!
//! The four fields of a physics explanation (#2541) are four boxes titled „Feld A“ … „Feld D“:
//! `vier_felder: true` lays them, `feld: "B"` on an element puts it into its box, below the title.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::platz::Liegt;
use super::{Liegend, Wer};

/// Everyday wording translated to a physics condition in Feld A (0.8.56, D2b).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Uebersetzung.ts"))]
pub struct Uebersetzung {
    pub begriff: String,
    pub formel: String,
}

/// Core-computed field helper state for „Feld A/B/C“ (0.8.56, D2b), shared by app and MCP.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeldAnalyse.ts"))]
pub struct FeldAnalyse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub feld_a: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub uebersetzungen: Vec<Uebersetzung>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bruchstellen: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub feld_c: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feld_c_tutor_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub glossar: Vec<Uebersetzung>,
}

impl FeldAnalyse {
    pub fn ist_leer(&self) -> bool {
        self.feld_a.is_none()
            && self.uebersetzungen.is_empty()
            && self.bruchstellen.is_empty()
            && self.feld_c.is_none()
            && self.feld_c_tutor_ids.is_empty()
    }
}

/// Canonical everyday-to-physics glossary for Feld A („Gegeben & Annahmen“).
const UEBERSETZUNGEN: [(&str, &str); 8] = [
    ("reibungsfrei", r"$\mu = 0$"),
    (r"$v_{\max}$", r"$dv/dt = 0$"),
    ("löst nicht ab", r"$N \ge 0$"),
    ("aus der Ruhe", r"$v_0 = 0$"),
    (
        "konstante Geschwindigkeit",
        r"$\vec a = 0$ (nur geradlinig)",
    ),
    ("im Gleichgewicht", r"$\sum F = 0$"),
    ("masselos", r"$m = 0$"),
    ("stationär", r"$\partial/\partial t = 0$"),
];

fn ist_wort(c: char) -> bool {
    c.is_alphanumeric()
}

fn hat_grenze(s: &str, start: usize, end: usize, exakt_ende: bool) -> bool {
    let davor_ok = s[..start].chars().next_back().is_none_or(|c| !ist_wort(c));
    let danach_ok = !exakt_ende || s[end..].chars().next().is_none_or(|c| !ist_wort(c));
    davor_ok && danach_ok
}

fn ist_verneint(s: &str, start: usize) -> bool {
    s[..start]
        .rsplit(|c: char| !ist_wort(c) && !c.is_whitespace())
        .next()
        .unwrap_or_default()
        .split_whitespace()
        .rev()
        .take(3)
        .any(|w| w == "nicht" || w.starts_with("kein"))
}

fn enthaelt(s: &str, muster: &str, exakt_ende: bool) -> bool {
    s.match_indices(muster)
        .any(|(i, _)| hat_grenze(s, i, i + muster.len(), exakt_ende) && !ist_verneint(s, i))
}

fn ruht_ohne_nicht(s: &str) -> bool {
    s.match_indices("ruht").any(|(i, _)| {
        let end = i + "ruht".len();
        hat_grenze(s, i, end, true)
            && !ist_verneint(s, i)
            && s[end..].trim_start().split(|c: char| !ist_wort(c)).next() != Some("nicht")
    })
}

fn hat_v_max(s: &str) -> bool {
    s.match_indices("v_{").any(|(i, _)| {
        if !hat_grenze(s, i, i, false) {
            return false;
        }
        let rest = &s[i + 3..];
        let Some(zu) = rest.find('}') else {
            return false;
        };
        let innen = rest[..zu].trim();
        (innen == r"\max" || innen == "max") && hat_grenze(s, i, i + 3 + zu + 1, true)
    })
}

fn trifft_uebersetzung(s: &str, idx: usize) -> bool {
    match idx {
        0 => enthaelt(s, "reibungsfrei", false) || enthaelt(s, "ohne reibung", true),
        1 => {
            hat_v_max(s)
                || [
                    "v_max",
                    "maximalgeschwindigkeit",
                    "maximale geschwindigkeit",
                    "maximalen geschwindigkeit",
                    "maximaler geschwindigkeit",
                    "höchstgeschwindigkeit",
                    "hochstgeschwindigkeit",
                ]
                .iter()
                .any(|m| enthaelt(s, m, true))
        }
        2 => [
            "löst nicht ab",
            "löst sich nicht ab",
            "lost nicht ab",
            "lost sich nicht ab",
            "ohne abzuheben",
            "bleibt in kontakt",
        ]
        .iter()
        .any(|m| enthaelt(s, m, true)),
        3 => enthaelt(s, "aus der ruhe", true) || ruht_ohne_nicht(s),
        4 => [
            "konstante geschwindigkeit",
            "konstanten geschwindigkeit",
            "konstanter geschwindigkeit",
        ]
        .iter()
        .any(|m| enthaelt(s, m, true)),
        5 => [
            "im gleichgewicht",
            "kräftegleichgewicht",
            "kraftegleichgewicht",
        ]
        .iter()
        .any(|m| enthaelt(s, m, true)),
        6 => enthaelt(s, "masselos", false),
        7 => enthaelt(s, "stationär", false) || enthaelt(s, "stationar", false),
        _ => false,
    }
}

/// All glossary entries in canonical order.
pub fn glossar() -> Vec<Uebersetzung> {
    UEBERSETZUNGEN
        .iter()
        .map(|(begriff, formel)| Uebersetzung {
            begriff: (*begriff).into(),
            formel: (*formel).into(),
        })
        .collect()
}

/// Matches everyday physics wording in `text` in canonical order, each rule at most once.
pub fn uebersetzungen_fuer_text(text: &str) -> Vec<Uebersetzung> {
    let normalisiert = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    UEBERSETZUNGEN
        .iter()
        .enumerate()
        .filter(|(i, _)| trifft_uebersetzung(&normalisiert, *i))
        .map(|(_, (begriff, formel))| Uebersetzung {
            begriff: (*begriff).into(),
            formel: (*formel).into(),
        })
        .collect()
}

fn punkt_in_box(x: f64, y: f64, k: [f64; 4]) -> bool {
    (k[0]..k[0] + k[2]).contains(&x) && (k[1]..k[1] + k[3]).contains(&y)
}

/// Whether `el` belongs to field box `(k_id, k)`. Arrows count solely by their midpoint so an
/// arrow crossing two fields never leaks into the other field.
fn liegt_in_feld(el: &Map<String, Value>, k_id: &str, k: [f64; 4]) -> bool {
    let art = el.get("art").and_then(Value::as_str).unwrap_or_default();
    if el.get("id").and_then(Value::as_str) == Some(k_id) || art == "strich" {
        return false;
    }
    if feld_von(el).is_some() {
        return false;
    }
    if art == "pfeil" {
        let p = |name: &str, i: usize| el.get(name).and_then(|v| v.get(i)).and_then(Value::as_f64);
        let (Some(x0), Some(y0), Some(x1), Some(y1)) =
            (p("von", 0), p("von", 1), p("nach", 0), p("nach", 1))
        else {
            return false;
        };
        return punkt_in_box((x0 + x1) / 2.0, (y0 + y1) / 2.0, k);
    }
    let (Some(x), Some(y)) = (
        el.get("x").and_then(Value::as_f64),
        el.get("y").and_then(Value::as_f64),
    ) else {
        return false;
    };
    punkt_in_box(x, y, k)
}

fn text_von(el: &Map<String, Value>) -> String {
    let str_feld = |k: &str| el.get(k).and_then(Value::as_str).unwrap_or_default();
    match el.get("art").and_then(Value::as_str).unwrap_or_default() {
        "text" | "pfeil" | "frage" => str_feld("text").to_string(),
        "kasten" => str_feld("titel").to_string(),
        "formel" => {
            let mut teile = vec![str_feld("formel")];
            if let Some(zeilen) = el.get("zeilen").and_then(Value::as_array) {
                for z in zeilen.iter().filter_map(Value::as_object) {
                    if let Some(f) = z.get("formel").and_then(Value::as_str) {
                        teile.push(f);
                    }
                    if let Some(t) = z.get("text").and_then(Value::as_str) {
                        teile.push(t);
                    }
                }
            }
            teile.join(" ")
        }
        "zeile" => format!("{} {}", str_feld("formel"), str_feld("warum")),
        "rechnung" => {
            let mut teile = vec![str_feld("titel")];
            if let Some(zeilen) = el.get("zeilen").and_then(Value::as_array) {
                for z in zeilen.iter().filter_map(Value::as_object) {
                    for k in ["links", "rechts", "warum"] {
                        if let Some(v) = z.get(k).and_then(Value::as_str) {
                            teile.push(v);
                        }
                    }
                }
            }
            teile.join(" ")
        }
        _ => String::new(),
    }
}

/// Finds the active fields (last box titled „Feld A/B/C“) and computes Feld A translations,
/// Feld B analogy breaking points, and Feld C tutor element IDs for both app and MCP.
pub fn feld_analyse(elemente: &[Liegend]) -> FeldAnalyse {
    let finde = |f: char| -> Option<(&str, [f64; 4])> {
        elemente.iter().rev().find_map(|l| {
            if feld_von(&l.element) != Some(f) {
                return None;
            }
            let id = l.element.get("id")?.as_str()?;
            Some((id, super::stunde::rahmen(&l.element)))
        })
    };
    let a = finde('A');
    let b = finde('B');
    let c = finde('C');
    let uebersetzungen = match a {
        Some((a_id, a_k)) => {
            let a_text = elemente
                .iter()
                .filter(|l| liegt_in_feld(&l.element, a_id, a_k))
                .map(|l| text_von(&l.element))
                .collect::<Vec<_>>()
                .join("\n");
            uebersetzungen_fuer_text(&a_text)
        }
        None => Vec::new(),
    };
    let bruchstellen = match b {
        Some((b_id, b_k)) => elemente
            .iter()
            .filter(|l| {
                liegt_in_feld(&l.element, b_id, b_k)
                    && text_von(&l.element).to_lowercase().contains("bruchstelle")
            })
            .filter_map(|l| {
                l.element
                    .get("id")
                    .and_then(Value::as_str)
                    .map(String::from)
            })
            .collect(),
        None => Vec::new(),
    };
    let feld_c_tutor_ids = match c {
        Some((c_id, c_k)) => elemente
            .iter()
            .filter(|l| l.wer == Wer::Tutor && liegt_in_feld(&l.element, c_id, c_k))
            .filter_map(|l| {
                l.element
                    .get("id")
                    .and_then(Value::as_str)
                    .map(String::from)
            })
            .collect(),
        None => Vec::new(),
    };
    FeldAnalyse {
        feld_a: a.map(|(id, _)| id.to_string()),
        uebersetzungen,
        bruchstellen,
        feld_c: c.map(|(id, _)| id.to_string()),
        feld_c_tutor_ids,
        glossar: if a.is_some() { glossar() } else { Vec::new() },
    }
}

/// New elements of one move: more would be a poster to read, not a drawing to follow.
pub const MAX_NEU_JE_ZUG: usize = 2;
/// Words of one label; above that it is a paragraph, which belongs in the chat.
pub const MAX_WOERTER: usize = 15;
/// The four fields, as box titles; the app knows a box by „Feld X“ (`felder.ts`, `feldVon`).
pub const FELDER: [&str; 4] = [
    "Feld A: Gegeben & Annahmen",
    "Feld B: Skizze & Wirkmodell",
    "Feld C: Schritte & Gleichungen",
    "Feld D: Grenzfall & Fazit",
];
/// Two boxes and the gap between fill a row of the flow (`platz`, 100 units): four stand 2 × 2.
const FELD_B: f64 = 48.0;
const FELD_H: f64 = 30.0;
/// Below a box's top its title stands (app: 10 px down, 22 px high, 10 px a unit).
pub const TITEL: f64 = 4.0;
/// Left of the elements in a field.
const EINZUG: f64 = 2.0;

/// The four field boxes, to lay first in a call: the core's flow sets them 2 × 2.
pub fn vier_felder() -> Vec<Value> {
    FELDER
        .iter()
        .map(|t| json!({"art": "kasten", "b": FELD_B, "h": FELD_H, "titel": t}))
        .collect()
}

/// The field a box title names („Feld B: …“ is `B`), as `feldVon` in the app.
fn feld_von(el: &Map<String, Value>) -> Option<char> {
    if el.get("art")?.as_str()? != "kasten" {
        return None;
    }
    let t = el.get("titel")?.as_str()?.trim().to_lowercase();
    let c = t.strip_prefix("feld ")?.chars().next()?;
    let danach = t.chars().nth(6);
    (('a'..='d').contains(&c) && !danach.is_some_and(char::is_alphanumeric))
        .then(|| c.to_ascii_uppercase())
}

/// Turns `feld` of each new element into `an` its box with a `punkt` below the title and below
/// what lies in the field already, for `platz::lege`. The box is the last one so titled, on the
/// board (`vorher`, its elements) or earlier in this call.
pub fn in_felder(
    vorher: &[Liegend],
    liegt: &[Liegt],
    neue: &mut [&mut Map<String, Value>],
) -> Result<(), String> {
    let id = |el: &Map<String, Value>| el.get("id").and_then(Value::as_str).map(String::from);
    let mut boxen: Vec<(char, String, [f64; 2], f64)> = Vec::new();
    for el in vorher.iter().map(|l| &l.element) {
        if let (Some(f), Some(i)) = (feld_von(el), id(el)) {
            let Some(k) = liegt.iter().find(|l| l.id == i).map(|l| l.kiste) else {
                continue;
            };
            // The occupied bottom edge inside the box; arrows and strokes do not take a row.
            let unten = liegt
                .iter()
                .filter(|l| l.id != i && !matches!(l.art.as_str(), "pfeil" | "strich"))
                .filter(|l| punkt_in_box(l.kiste[0], l.kiste[1], k))
                .map(|l| (l.kiste[1] + l.kiste[3] - k[1]).ceil())
                .fold(TITEL, f64::max);
            boxen.push((f, i, [k[2], k[3]], unten));
        }
    }
    for (n, el) in neue.iter_mut().enumerate() {
        let feld = el.remove("feld").filter(|v| !v.is_null());
        if let (Some(f), Some(i)) = (feld_von(el), id(el)) {
            let num = |k: &str, d: f64| el.get(k).and_then(Value::as_f64).unwrap_or(d);
            boxen.push((f, i, [num("b", FELD_B), num("h", FELD_H)], TITEL));
        }
        let Some(feld) = feld else { continue };
        let wo = format!("elemente[{n}].feld");
        let f = match feld
            .as_str()
            .map(|s| s.trim().to_ascii_uppercase())
            .as_deref()
        {
            Some("A") => 'A',
            Some("B") => 'B',
            Some("C") => 'C',
            Some("D") => 'D',
            _ => return Err(format!("`{wo}`: A, B, C oder D.")),
        };
        if ["neben", "unter", "an"]
            .iter()
            .any(|k| el.get(*k).is_some_and(|v| !v.is_null()))
        {
            return Err(format!(
                "`{wo}`: legt den Platz fest, ohne `neben`, `unter` und `an`."
            ));
        }
        let (_, box_id, [b, h], unten) = boxen.iter_mut().rev().find(|x| x.0 == f).ok_or(format!(
            "`{wo}`: Auf dem Brett liegt kein Kasten „Feld {f}“; die vier Felder legt `vier_felder: true`."
        ))?;
        let [_, _, eb, eh] = super::stunde::rahmen(el);
        let y = *unten;
        // `platz::lege` centers `WIRTE` on `punkt`; shift by half the element size so the title stays free.
        let art = el.get("art").and_then(Value::as_str).unwrap_or_default();
        let (px, py) = if super::platz::WIRTE.contains(&art) {
            (EINZUG + eb / 2.0, y + eh / 2.0)
        } else {
            (EINZUG, y)
        };
        *unten = (y + eh).ceil();
        el.insert("an".into(), json!(box_id));
        el.insert(
            "punkt".into(),
            json!([(px / *b * 100.0).min(100.0), (py / *h * 100.0).min(100.0)]),
        );
    }
    Ok(())
}

/// The label of an element that is read as words; formulas and drawings have none.
fn label(el: &Map<String, Value>) -> Option<&str> {
    let feld = match el.get("art")?.as_str()? {
        "text" | "pfeil" => "text",
        "kasten" => "titel",
        "zeile" => "warum",
        _ => return None,
    };
    el.get(feld)?.as_str()
}

/// Words outside formulas, as the app draws them (`formelTeile`): `$…$`, `$$…$$`, `\(…\)`,
/// `\[…\]`; `\$` is a dollar sign, `\\` a backslash.
fn woerter(text: &str) -> usize {
    const PAARE: [(&str, &str); 4] = [("$$", "$$"), ("\\(", "\\)"), ("\\[", "\\]"), ("$", "$")];
    let mut ohne = String::with_capacity(text.len());
    let mut zu: Option<&str> = None;
    let mut r = text;
    while let Some(c) = r.chars().next() {
        let (weiter, rein) = match zu {
            Some(z) if r.starts_with(z) => {
                zu = None;
                (z.len(), " ")
            }
            Some(_) if c == '\\' => (1 + r[1..].chars().next().map_or(0, char::len_utf8), ""),
            Some(_) => (c.len_utf8(), ""),
            None if r.starts_with("\\\\") || r.starts_with("\\$") => (2, "x"),
            None => match PAARE.iter().find(|(a, _)| r.starts_with(a)) {
                Some((a, z)) => {
                    zu = Some(z);
                    (a.len(), " ")
                }
                None => (c.len_utf8(), &r[..c.len_utf8()]),
            },
        };
        ohne.push_str(rein);
        r = &r[weiter..];
    }
    ohne.split_whitespace().count()
}

/// What breaks the rules of a move (empty: fine), each as a hint the tutor can act on. The four
/// field boxes are the frame, not part of the drawing, and do not count.
pub fn zug_hinweise(neue: &[&Map<String, Value>]) -> Vec<String> {
    let neue: Vec<_> = neue.iter().filter(|el| feld_von(el).is_none()).collect();
    let mut hinweise = Vec::new();
    if neue.len() > MAX_NEU_JE_ZUG {
        hinweise.push(format!(
            "Höchstens {MAX_NEU_JE_ZUG} neue Elemente je Zug, hier sind es {}. Den Rest im nächsten Zug zeichnen.",
            neue.len()
        ));
    }
    for el in neue {
        let n = label(el).map_or(0, woerter);
        if n > MAX_WOERTER {
            let id = el.get("id").and_then(Value::as_str).unwrap_or_default();
            hinweise.push(format!(
                "„{id}“ hat {n} Wörter. Aufs Brett ein Kurzlabel (1–4 Wörter); Erklärung, Analogie und Frage gehören in den Chat."
            ));
        }
    }
    hinweise
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn el(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }
    fn text(id: &str, t: &str) -> Map<String, Value> {
        el(json!({"art": "text", "id": id, "text": t}))
    }
    fn hinweise(els: &[Map<String, Value>]) -> Vec<String> {
        zug_hinweise(&els.iter().collect::<Vec<_>>())
    }
    fn lang(n: usize) -> String {
        vec!["w"; n].join(" ")
    }

    #[test]
    fn one_or_two_short_elements_pass() {
        assert!(hinweise(&[text("a", "kurz")]).is_empty());
        assert!(hinweise(&[text("a", "kurz"), text("b", "eins zwei drei vier")]).is_empty());
    }

    #[test]
    fn a_third_element_gets_a_hint() {
        let h = hinweise(&[text("a", "x"), text("b", "x"), text("c", "x")]);
        assert_eq!(h.len(), 1);
        assert!(h[0].contains("Höchstens 2 neue Elemente je Zug, hier sind es 3"));
    }

    #[test]
    fn a_label_over_15_words_points_to_short_labels_and_the_chat() {
        assert!(hinweise(&[text("a", &lang(15))]).is_empty());
        let h = hinweise(&[text("a", &lang(16))]);
        assert_eq!(h.len(), 1);
        assert!(h[0].contains("„a“ hat 16 Wörter"));
        assert!(h[0].contains("1–4 Wörter") && h[0].contains("Chat"));
    }

    #[test]
    fn box_titles_and_arrow_labels_count_formulas_do_not() {
        let kasten = el(json!({"art": "kasten", "id": "k", "titel": lang(16)}));
        let pfeil = el(json!({"art": "pfeil", "id": "p", "text": lang(16)}));
        let formel = el(json!({"art": "formel", "id": "f", "formel": format!("${}$", lang(16))}));
        assert_eq!(hinweise(&[kasten]).len(), 1);
        assert_eq!(hinweise(&[pfeil]).len(), 1);
        assert!(hinweise(&[formel]).is_empty());
    }

    #[test]
    fn inline_formulas_are_no_words() {
        let t = "Gegeben: $a = 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8$";
        assert!(hinweise(&[text("a", t)]).is_empty());
        assert_eq!(woerter(r"kostet \$ 5"), 3);
    }

    #[test]
    fn display_and_bracket_formulas_are_no_words_and_reasons_count() {
        for t in [
            "Gegeben: $$a = 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8$$",
            r"Gegeben: \(a = 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8\)",
            r"Gegeben: \[a = 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8\]",
        ] {
            assert_eq!(woerter(t), 1, "{t}");
        }
        // An even run of backslashes is a backslash, the `$` after it opens a formula.
        assert_eq!(woerter(r"a \\$b c d$ e"), 3);
        let warum = el(json!({"art": "zeile", "id": "z", "warum": lang(16)}));
        assert_eq!(hinweise(&[warum]).len(), 1);
    }

    fn platz(liegt: &[Liegt], id: &str) -> [f64; 4] {
        liegt.iter().find(|l| l.id == id).unwrap().kiste
    }

    /// Lays a call as `brett_lege` does: ids from `ab`, fields, then the core's places; returns
    /// what lies after and the laid elements.
    fn lege(
        vorher: &[Liegend],
        liegt: Vec<Liegt>,
        ab: usize,
        els: Vec<Value>,
    ) -> Result<(Vec<Liegt>, Vec<Liegend>), String> {
        let mut els: Vec<Map<String, Value>> = els
            .into_iter()
            .enumerate()
            .map(|(i, mut v)| {
                v["id"] = json!(format!("n{}", ab + i));
                el(v)
            })
            .collect();
        let mut neue: Vec<&mut Map<String, Value>> = els.iter_mut().collect();
        in_felder(vorher, &liegt, &mut neue)?;
        let mut alle = liegt;
        crate::bretter::platz::lege(alle.clone(), neue).unwrap();
        alle.extend(els.iter().map(|e| Liegt {
            zelle: None,
            id: e["id"].as_str().unwrap().into(),
            kiste: super::super::stunde::rahmen(e),
            art: e["art"].as_str().unwrap().into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: super::super::platz::hat_titel(e),
        }));
        let gelegt = els
            .into_iter()
            .map(|element| Liegend {
                element,
                wer: crate::bretter::Wer::Tutor,
                schritt: None,
            })
            .collect();
        Ok((alle, gelegt))
    }

    #[test]
    fn the_four_fields_stand_two_by_two_and_an_element_sits_below_its_title() {
        let mut els = vier_felder();
        els.push(json!({"art": "text", "text": "Feder", "feld": "b"}));
        els.push(json!({"art": "text", "text": "Masse", "feld": "B"}));
        let (liegt, _) = lege(&[], vec![], 0, els).unwrap();
        let [a, b, c, d] = ["n0", "n1", "n2", "n3"].map(|i| platz(&liegt, i));
        assert_eq!((a[1], a[0]), (b[1], c[0]), "A beside B, C below A");
        assert!(
            b[0] >= a[0] + a[2] && c[1] >= a[1] + a[3],
            "{a:?} {b:?} {c:?}"
        );
        assert_eq!((d[0], d[1]), (b[0], c[1]));
        let (t1, t2) = (platz(&liegt, "n4"), platz(&liegt, "n5"));
        for t in [t1, t2] {
            assert!(t[0] >= b[0] && t[0] + t[2] <= b[0] + b[2], "{t:?} in {b:?}");
            assert!(
                t[1] >= b[1] + TITEL && t[1] + t[3] <= b[1] + b[3],
                "{t:?} below the title of {b:?}"
            );
        }
        assert!(t2[1] >= t1[1] + t1[3], "{t1:?} {t2:?}");
        // The frame is no drawing of the move: the boxes do not count.
        let neue: Vec<Map<String, Value>> = vier_felder().into_iter().map(el).collect();
        assert!(hinweise(&neue).is_empty());
    }

    #[test]
    fn a_later_move_finds_the_field_on_the_board_below_what_lies_in_it() {
        let (liegt, mut brett) = lege(&[], vec![], 0, vier_felder()).unwrap();
        let ruht = json!({"art": "text", "text": "ruht", "feld": "A"});
        let (liegt, erst) = lege(&brett, liegt, 4, vec![ruht]).unwrap();
        brett.extend(erst);
        let glatt = json!({"art": "text", "text": "glatt", "feld": "A"});
        let (liegt, _) = lege(&brett, liegt, 5, vec![glatt]).unwrap();
        let (a, x, neu) = (
            platz(&liegt, "n0"),
            platz(&liegt, "n4"),
            platz(&liegt, "n5"),
        );
        assert!(
            x[1] >= a[1] + TITEL && neu[1] >= x[1] + x[3],
            "{a:?} {x:?} {neu:?}"
        );
        let e = json!({"art": "text", "text": "x", "feld": "E"});
        let f = lege(&brett, liegt, 6, vec![e]).unwrap_err();
        assert!(f.contains("A, B, C oder D"), "{f}");
        let c = json!({"art": "text", "text": "x", "feld": "C"});
        let f = lege(&[], vec![], 0, vec![c]).unwrap_err();
        assert!(f.contains("`vier_felder: true`"), "{f}");
    }

    #[test]
    fn a_pfad_stays_below_the_title_and_keeps_its_left_margin() {
        let mut els = vier_felder();
        els.push(json!({"art": "pfad", "b": 20, "h": 16, "d": "M 0 100 L 100 0", "feld": "B"}));
        let (liegt, _) = lege(&[], vec![], 0, els).unwrap();
        let (b, p) = (platz(&liegt, "n1"), platz(&liegt, "n4"));
        assert!(p[0] >= b[0] && p[0] + p[2] <= b[0] + b[2], "{p:?} in {b:?}");
        assert!(p[0] > b[0], "left indent lost: {p:?} in {b:?}");
        assert!(
            p[1] >= b[1] + TITEL && p[1] + p[3] <= b[1] + b[3],
            "{p:?} below the title of {b:?}"
        );
    }

    #[test]
    fn tall_elements_do_not_overlap_following_elements_in_the_same_field() {
        let mut els = vier_felder();
        els.push(json!({"art": "pfad", "b": 20, "h": 16, "d": "M 0 100 L 100 0", "feld": "B"}));
        els.push(json!({"art": "text", "text": "Kraft", "feld": "B"}));
        els.push(json!({
            "art": "formel",
            "zeilen": [{"formel": "$a = 1$"}, {"formel": "$b = 2$"}],
            "feld": "C"
        }));
        let (liegt, mut brett) = lege(&[], vec![], 0, els).unwrap();
        let (p, t) = (platz(&liegt, "n4"), platz(&liegt, "n5"));
        assert!(t[1] >= p[1] + p[3], "{p:?} {t:?}");
        let (c, f1) = (platz(&liegt, "n2"), platz(&liegt, "n6"));
        assert!(f1[1] >= c[1] + TITEL, "{f1:?} in {c:?}");
        // Next move reads the occupied bottom edge from `liegt`.
        let next = json!({"art": "text", "text": "Ergebnis", "feld": "C"});
        let (liegt2, erst) = lege(&brett, liegt, 7, vec![next]).unwrap();
        brett.extend(erst);
        let t2 = platz(&liegt2, "n7");
        assert!(t2[1] >= f1[1] + f1[3], "{f1:?} {t2:?}");
        // An arrow inside Feld B must not push the next element down past the arrow's bottom.
        let pfeil = json!({"art": "pfeil", "an": "n1", "von": [10, 95], "nach": [90, 95]});
        let (liegt3, pfeil_el) = lege(&brett, liegt2, 8, vec![pfeil]).unwrap();
        brett.extend(pfeil_el);
        let t3 = json!({"art": "text", "text": "noch", "feld": "B"});
        let (liegt4, _) = lege(&brett, liegt3, 9, vec![t3]).unwrap();
        assert_eq!(platz(&liegt4, "n9")[1], (t[1] + t[3]).ceil());
    }

    fn liegend(v: Value, wer: Wer) -> Liegend {
        Liegend {
            element: el(v),
            wer,
            schritt: Some(1),
        }
    }

    #[test]
    fn translates_everyday_physics_phrases_without_duplicates_or_false_positives() {
        let treffer = uebersetzungen_fuer_text(
            "Die Kugel gleitet reibungsfrei, erreicht $v_{\\max}$, löst nicht ab; reibungsfrei!",
        );
        let paare: Vec<(&str, &str)> = treffer
            .iter()
            .map(|u| (u.begriff.as_str(), u.formel.as_str()))
            .collect();
        assert_eq!(
            paare,
            vec![
                ("reibungsfrei", r"$\mu = 0$"),
                (r"$v_{\max}$", r"$dv/dt = 0$"),
                ("löst nicht ab", r"$N \ge 0$"),
            ]
        );
        let alle: Vec<String> = uebersetzungen_fuer_text(
            "ohne\nReibung, v_{ \\max }, aus der Ruhe, konstante Geschwindigkeit, im Gleichgewicht, masselos, stationär",
        )
        .into_iter()
        .map(|u| u.formel)
        .collect();
        assert_eq!(
            alle,
            vec![
                r"$\mu = 0$",
                r"$dv/dt = 0$",
                r"$v_0 = 0$",
                r"$\vec a = 0$ (nur geradlinig)",
                r"$\sum F = 0$",
                r"$m = 0$",
                r"$\partial/\partial t = 0$",
            ]
        );
        assert!(uebersetzungen_fuer_text("v_max").len() == 1);
        assert!(uebersetzungen_fuer_text("Das Gesetz beruht auf Symmetrie.").is_empty());
        assert!(uebersetzungen_fuer_text("av_max und v_{\\max}2").is_empty());

        for falsch in [
            "gleichförmig beschleunigt",
            "gleichförmige Kreisbewegung",
            "Die Ebene ist nicht reibungsfrei, μ = 0,2",
            "Die Ebene ist nicht ganz reibungsfrei, μ = 0,1",
            "Die Rolle ist nicht masselos",
            "Das System ist nicht im Gleichgewicht",
            "Das System ist nicht mehr im Gleichgewicht",
            "keine konstante Geschwindigkeit",
            "kein Kräftegleichgewicht",
            "nicht ohne Reibung",
            "nicht ohne abzuheben",
        ] {
            assert!(
                uebersetzungen_fuer_text(falsch).is_empty(),
                "unerwarteter Treffer für {falsch:?}"
            );
        }
        assert_eq!(
            uebersetzungen_fuer_text("Der Wagen fährt gleichförmig beschleunigt aus der Ruhe los.")
                .iter()
                .map(|u| u.begriff.as_str())
                .collect::<Vec<_>>(),
            vec!["aus der Ruhe"]
        );
        assert_eq!(
            uebersetzungen_fuer_text("Die Rolle ist nicht masselos, das Seil ist masselos")
                .iter()
                .map(|u| u.begriff.as_str())
                .collect::<Vec<_>>(),
            vec!["masselos"]
        );
        assert_eq!(
            uebersetzungen_fuer_text("Es ruht nicht. Im Gleichgewicht gilt das.")
                .iter()
                .map(|u| u.begriff.as_str())
                .collect::<Vec<_>>(),
            vec!["im Gleichgewicht"]
        );
    }

    #[test]
    fn scopes_analysis_to_fields_and_places_arrows_by_midpoint_only() {
        let els = vec![
            liegend(
                json!({"art": "kasten", "id": "FA", "titel": "Feld A: Gegeben & Annahmen", "x": 0, "y": 0, "b": 48, "h": 30}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "kasten", "id": "FB", "titel": "Feld B: Skizze & Wirkmodell", "x": 52, "y": 0, "b": 48, "h": 30}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "kasten", "id": "FC", "titel": "Feld C: Schritte & Gleichungen", "x": 0, "y": 34, "b": 48, "h": 30}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "text", "id": "a1", "x": 2, "y": 6, "text": "reibungsfrei, löst nicht ab"}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "text", "id": "b1", "x": 54, "y": 6, "text": "Bruchstelle: Licht hat keine Räder"}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "pfeil", "id": "b2", "von": [56, 12], "nach": [80, 12], "text": "Bruchstelle: keine Masse"}),
                Wer::Tutor,
            ),
            // Arrow starting in A and ending in B with midpoint in B: belongs only to B.
            liegend(
                json!({"art": "pfeil", "id": "ab", "von": [40, 10], "nach": [90, 10], "text": "Bruchstelle: masselos"}),
                Wer::Tutor,
            ),
            // Arrow from B to C with midpoint (56, 26) in B: must not be covered with Feld C.
            liegend(
                json!({"art": "pfeil", "id": "bc", "von": [72, 10], "nach": [40, 42], "text": "führt zu"}),
                Wer::Tutor,
            ),
            // Arrow whose midpoint lies in the gap (x=50): belongs to neither field.
            liegend(
                json!({"art": "pfeil", "id": "gap", "von": [40, 20], "nach": [60, 20], "text": "Bruchstelle: stationär"}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "text", "id": "c1", "x": 2, "y": 40, "text": "Schritt 1: F = m a"}),
                Wer::Tutor,
            ),
            liegend(
                json!({"art": "text", "id": "c2", "x": 2, "y": 48, "text": "Mein Versuch"}),
                Wer::Ich,
            ),
            // Outside all fields: must not affect any helper.
            liegend(
                json!({"art": "text", "id": "x1", "x": 120, "y": 80, "text": "masselos, Bruchstelle außen"}),
                Wer::Tutor,
            ),
        ];
        let a = feld_analyse(&els);
        assert_eq!(a.feld_a.as_deref(), Some("FA"));
        assert_eq!(
            a.uebersetzungen
                .iter()
                .map(|u| u.begriff.as_str())
                .collect::<Vec<_>>(),
            vec!["reibungsfrei", "löst nicht ab"]
        );
        assert_eq!(a.bruchstellen, vec!["b1", "b2", "ab"]);
        assert_eq!(a.feld_c.as_deref(), Some("FC"));
        assert_eq!(a.feld_c_tutor_ids, vec!["c1"]);
        assert_eq!(a.glossar.len(), 8);
        assert!(!a.ist_leer());

        let ohne = feld_analyse(&els[11..]);
        assert!(ohne.ist_leer());
        assert!(ohne.glossar.is_empty());

        let st = crate::bretter::BrettStand {
            id: "D2b".into(),
            titel: "Brett".into(),
            fach: None,
            thema: None,
            lektion: None,
            cortex: None,
            elemente: els.clone(),
            fremde: Vec::new(),
            verbindungen: Vec::new(),
            schritte: Vec::new(),
            gemeldet: Vec::new(),
            antworten: Vec::new(),
            mit_art: false,
            feld_analyse: Some(a.clone()),
        };
        let kurz = super::super::kurz(&st, &std::collections::BTreeMap::new());
        assert_eq!(kurz["felder"]["uebersetzungen"], json!(a.uebersetzungen));
        assert_eq!(kurz["felder"]["bruchstellen"], json!(["b1", "b2", "ab"]));
        assert_eq!(kurz["felder"]["feld_c_tutor_ids"], json!(["c1"]));

        // Keep `els` populated to verify `kurz` uses `st.feld_analyse` instead of recomputing.
        let st_leer = crate::bretter::BrettStand {
            feld_analyse: None,
            ..st
        };
        let kurz_leer = super::super::kurz(&st_leer, &std::collections::BTreeMap::new());
        assert!(kurz_leer.get("felder").is_none());
    }

    #[test]
    fn wide_formula_text_and_full_height_pfad_stay_inside_left_and_below_title() {
        // MCP (#2560): 65-char text (guessed b = 52) below another element in Feld A (b = 48)
        // rounded to x = -2. Live-Tutor: 70-char text (b = 56) rounded to x = -6, and a pfad with
        // h = 30 in Feld B (h = 30) landed at y = 2 on top of the field title.
        let f52 = format!("$E={}$", "a".repeat(61));
        let f56 = format!("$E={}$", "a".repeat(66));
        assert_eq!(f52.chars().count(), 65);
        assert_eq!(f56.chars().count(), 70);
        let mut els = vier_felder();
        els.push(json!({"art": "text", "text": "Start", "feld": "A"}));
        els.push(json!({"art": "text", "text": f52, "feld": "A"}));
        els.push(json!({"art": "pfad", "b": 20, "h": 30, "d": "M 0 100 L 100 0", "feld": "B"}));
        let (liegt, _) = lege(&[], vec![], 0, els).unwrap();
        let (a, b, t52, p) = (
            platz(&liegt, "n0"),
            platz(&liegt, "n1"),
            platz(&liegt, "n5"),
            platz(&liegt, "n6"),
        );
        assert_eq!(t52[0], a[0], "wide text in Feld A: {t52:?} in {a:?}");
        assert!(t52[1] >= a[1] + TITEL, "{t52:?} in {a:?}");
        assert_eq!(p[0], 56.0, "pfad left indent in Feld B: {p:?} in {b:?}");
        assert!(p[1] >= b[1] + TITEL, "pfad below title: {p:?} in {b:?}");
        assert!(
            p[1] + p[3] <= b[1] + b[3],
            "pfad stays inside bottom of Feld B: {p:?} in {b:?}"
        );

        let mut els2 = vier_felder();
        els2.push(json!({"art": "text", "text": f56, "feld": "A"}));
        let (liegt2, _) = lege(&[], vec![], 0, els2).unwrap();
        let (a2, t56) = (platz(&liegt2, "n0"), platz(&liegt2, "n4"));
        assert_eq!(t56[0], a2[0], "very wide text in Feld A: {t56:?} in {a2:?}");
        assert!(t56[1] >= a2[1] + TITEL, "{t56:?} in {a2:?}");
    }

    #[test]
    fn in_felder_requires_exact_letter_a_to_d() {
        let (liegt, brett) = lege(&[], vec![], 0, vier_felder()).unwrap();
        for bad in ["Apfel", "AB", "B1", "Feld A", "", "   ", "E"] {
            let e = json!({"art": "text", "text": "x", "feld": bad});
            let f = lege(&brett, liegt.clone(), 4, vec![e]).unwrap_err();
            assert!(f.contains("A, B, C oder D"), "{bad:?}: {f}");
        }
        let ok = vec![
            json!({"art": "text", "text": "a", "feld": " a "}),
            json!({"art": "text", "text": "b", "feld": "b"}),
            json!({"art": "text", "text": "c", "feld": " C"}),
            json!({"art": "text", "text": "d", "feld": "d "}),
        ];
        assert!(lege(&brett, liegt, 4, ok).is_ok());
    }
}
