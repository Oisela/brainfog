//! Dynamic drawing (0.8.55, D2): a move of the tutor draws a little, in short labels; the story,
//! the analogy and the question stay in the chat or the voice. `brett_lege` and `brett_block`
//! answer with these hints. A hint and no refusal: steps and blocks of four tiles stand in every
//! vault and in the `whiteboard` template, and a refusal would break them.
//!
//! The four fields of a physics explanation (#2541) are four boxes titled „Feld A“ … „Feld D“:
//! `vier_felder: true` lays them, `feld: "B"` on an element puts it into its box, below the title.

use serde_json::{json, Map, Value};

use super::platz::Liegt;
use super::Liegend;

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
/// What one element in a field takes before the next one below it.
const ZEILE: f64 = 4.0;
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
    let mut boxen: Vec<(char, String, [f64; 2], usize)> = Vec::new();
    for el in vorher.iter().map(|l| &l.element) {
        if let (Some(f), Some(i)) = (feld_von(el), id(el)) {
            let Some(k) = liegt.iter().find(|l| l.id == i).map(|l| l.kiste) else {
                continue;
            };
            // Whatever lies with its corner in the box already takes a row of it.
            let drin = liegt
                .iter()
                .filter(|l| l.id != i && (k[0]..k[0] + k[2]).contains(&l.kiste[0]))
                .filter(|l| (k[1]..k[1] + k[3]).contains(&l.kiste[1]))
                .count();
            boxen.push((f, i, [k[2], k[3]], drin));
        }
    }
    for (n, el) in neue.iter_mut().enumerate() {
        let feld = el.remove("feld").filter(|v| !v.is_null());
        if let (Some(f), Some(i)) = (feld_von(el), id(el)) {
            let num = |k: &str, d: f64| el.get(k).and_then(Value::as_f64).unwrap_or(d);
            boxen.push((f, i, [num("b", FELD_B), num("h", FELD_H)], 0));
        }
        let Some(feld) = feld else { continue };
        let wo = format!("elemente[{n}].feld");
        let f = feld
            .as_str()
            .and_then(|s| s.trim().chars().next())
            .map(|c| c.to_ascii_uppercase())
            .filter(|c| ('A'..='D').contains(c))
            .ok_or(format!("`{wo}`: A, B, C oder D."))?;
        if ["neben", "unter", "an"]
            .iter()
            .any(|k| el.get(*k).is_some_and(|v| !v.is_null()))
        {
            return Err(format!(
                "`{wo}`: legt den Platz fest, ohne `neben`, `unter` und `an`."
            ));
        }
        let (_, box_id, [b, h], drin) = boxen.iter_mut().rev().find(|x| x.0 == f).ok_or(format!(
            "`{wo}`: Auf dem Brett liegt kein Kasten „Feld {f}“; die vier Felder legt `vier_felder: true`."
        ))?;
        let y = TITEL + *drin as f64 * ZEILE;
        *drin += 1;
        el.insert("an".into(), json!(box_id));
        el.insert(
            "punkt".into(),
            json!([EINZUG / *b * 100.0, (y / *h * 100.0).min(100.0)]),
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
            id: e["id"].as_str().unwrap().into(),
            kiste: super::super::stunde::rahmen(e),
            art: e["art"].as_str().unwrap().into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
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
}
