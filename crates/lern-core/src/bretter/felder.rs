//! Dynamic drawing (0.8.55, D2): a move of the tutor draws a little, in short labels; the story,
//! the analogy and the question stay in the chat or the voice. `brett_lege` and `brett_block`
//! answer with these hints. A hint and no refusal: steps and blocks of four tiles stand in every
//! vault and in the `whiteboard` template, and a refusal would break them.

use serde_json::{Map, Value};

/// New elements of one move: more would be a poster to read, not a drawing to follow.
pub const MAX_NEU_JE_ZUG: usize = 2;
/// Words of one label; above that it is a paragraph, which belongs in the chat.
pub const MAX_WOERTER: usize = 15;

/// The label of an element that is read as words; formulas and drawings have none.
fn label(el: &Map<String, Value>) -> Option<&str> {
    let feld = match el.get("art")?.as_str()? {
        "text" | "pfeil" => "text",
        "kasten" => "titel",
        _ => return None,
    };
    el.get(feld)?.as_str()
}

/// Words outside inline formulas (`$…$`, an escaped `\$` is a dollar sign).
fn woerter(text: &str) -> usize {
    let mut ohne = String::with_capacity(text.len());
    let (mut formel, mut vorher) = (false, ' ');
    for c in text.chars() {
        if c == '$' && vorher != '\\' {
            formel = !formel;
            ohne.push(' ');
        } else if !formel {
            ohne.push(c);
        }
        vorher = c;
    }
    ohne.split_whitespace().count()
}

/// What breaks the rules of a move (empty: fine), each as a hint the tutor can act on.
pub fn zug_hinweise(neue: &[&Map<String, Value>]) -> Vec<String> {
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
}
