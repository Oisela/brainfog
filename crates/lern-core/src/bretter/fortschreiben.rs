//! A free board grows downwards in one tile (WB2): formulas the tutor lays one after another
//! without a step of their own become the rows of one `rechnung`, instead of one small tile each.
//! The rule is the core's, the prompt only hints at it. Only what splits at a relation sign
//! (`=`, `\approx`, ...) can be a row (`links`, `zeichen`, `rechts`); every other element, every
//! step (`schritt`, `satz`) and everything a connection points at stays as laid.

use serde_json::{json, Map, Value};

use super::{BrettKopf, Wer, Zustand};
use crate::log::Event;
use crate::Id;

/// Longest first where one is the start of another; `\le` is no start of `\left`, see [`teile`].
const RELATIONEN: &[&str] = &[
    "\\Leftrightarrow",
    "\\Rightarrow",
    "\\approx",
    "\\equiv",
    "\\propto",
    "\\neq",
    "\\sim",
    "\\ll",
    "\\gg",
    "\\leq",
    "\\geq",
    "\\le",
    "\\ge",
    // ASCII forms before their first character, or `a <= b` would split at `<` and leave `= b`.
    "<=",
    ">=",
    "=",
    "<",
    ">",
];

/// The sign a row shows: the long and ASCII spellings become the short form the tile knows.
fn zeichen_von(relation: &'static str) -> &'static str {
    match relation {
        "\\leq" | "<=" => "\\le",
        "\\geq" | ">=" => "\\ge",
        r => r,
    }
}

/// What may stand at a `formel` that becomes a row: its place hints go to the tile.
const FORMEL_FELDER: &[&str] = &[
    "art",
    "id",
    "x",
    "y",
    "b",
    "h",
    "neben",
    "unter",
    "raster",
    "col",
    "row",
    "spanB",
    "spanH",
    "buchstabe",
    "formel",
    "herkunft",
    "marke",
];

/// `$links <relation> rechts$` at the first relation outside any bracket.
pub(super) fn teile(formel: &str) -> Option<(String, &'static str, String)> {
    let innen = formel.strip_prefix('$')?.strip_suffix('$')?;
    let b = innen.as_bytes();
    let (mut tiefe, mut i) = (0usize, 0usize);
    while i < b.len() {
        match b[i] {
            b'{' | b'(' | b'[' => tiefe += 1,
            b'}' | b')' | b']' => tiefe = tiefe.saturating_sub(1),
            b'\\' | b'=' | b'<' | b'>' => {
                if tiefe == 0 {
                    let rest = &innen[i..];
                    let hit = RELATIONEN.iter().find(|r| {
                        rest.starts_with(**r)
                            && !(r.starts_with('\\')
                                && rest[r.len()..].starts_with(|c: char| c.is_ascii_alphabetic()))
                    });
                    if let Some(r) = hit {
                        let (l, rr) = (innen[..i].trim(), innen[i + r.len()..].trim());
                        return (!l.is_empty() && !rr.is_empty())
                            .then(|| (format!("${l}$"), zeichen_von(r), format!("${rr}$")));
                    }
                }
                // `\{`, `\\` and the like are no brackets, at any nesting depth.
                if b[i] == b'\\'
                    && b.get(i + 1)
                        .is_some_and(|c| c.is_ascii() && !c.is_ascii_alphabetic())
                {
                    i += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

fn zeile(formel: &Map<String, Value>) -> Option<Value> {
    let (links, zeichen, rechts) = teile(formel.get("formel")?.as_str()?)?;
    let mut z = Map::new();
    z.insert("links".into(), links.into());
    z.insert("rechts".into(), rechts.into());
    if zeichen != "=" {
        z.insert("zeichen".into(), zeichen.into());
    }
    for k in ["herkunft", "marke"] {
        if let Some(v) = formel.get(k) {
            z.insert(k.into(), v.clone());
        }
    }
    Some(Value::Object(z))
}

/// The last thing the tutor laid, as far as it can grow.
enum Kette {
    Nichts,
    /// A `rechnung`; `lege` is the index of its `brett_lege` in this call, `aendere` that of the
    /// change already made for it.
    Rechnung {
        id: String,
        zeilen: Vec<Value>,
        lege: Option<usize>,
        aendere: Option<usize>,
    },
    /// A single `formel` that can be a row; `lege` as above, `ort` its place keys.
    Formel {
        id: String,
        zeile: Value,
        lege: Option<usize>,
        ort: Map<String, Value>,
    },
}

fn ort(el: &Map<String, Value>) -> Map<String, Value> {
    [
        "x",
        "y",
        "b",
        "h",
        "neben",
        "unter",
        "raster",
        "col",
        "row",
        "spanB",
        "spanH",
        "buchstabe",
    ]
    .iter()
    .filter_map(|k| Some((k.to_string(), el.get(*k)?.clone())))
    .collect()
}

fn lege_rechnung(id: &str, ort: &Map<String, Value>, zeilen: &[Value]) -> Event {
    let mut el = ort.clone();
    el.insert("art".into(), "rechnung".into());
    el.insert("id".into(), id.into());
    el.insert("zeilen".into(), zeilen.to_vec().into());
    json!({"art": "brett_lege", "element": el, "wer": "tutor"})
        .as_object()
        .cloned()
        .unwrap_or_default()
}

fn aendere_zeilen(id: &str, zeilen: &[Value]) -> Event {
    json!({"art": "brett_aendere", "id": id, "felder": {"zeilen": zeilen}, "wer": "tutor"})
        .as_object()
        .cloned()
        .unwrap_or_default()
}

/// The events of one call with its runs of formulas folded into one `rechnung`, or `None` if
/// nothing folds (also not on a board of a lesson, a topic or a subject: only the free board).
/// The caller checks the result like any events and keeps the original if it fails.
pub(super) fn zusammenfassen(
    kopf: &BrettKopf,
    zustand: &Zustand,
    ereignisse: &[Event],
) -> Option<Vec<Event>> {
    if kopf.fach.is_some() || kopf.thema.is_some() || kopf.lektion.is_some() {
        return None;
    }
    let angeschlossen = |id: &str| {
        zustand
            .verbindungen
            .iter()
            .flatten()
            .any(|v| v.von == id || v.nach == id)
    };
    let mut kette = match zustand.elemente.iter().flatten().last() {
        Some(l) if l.wer == Wer::Tutor && !angeschlossen_el(&l.element, &angeschlossen) => {
            match l.element.get("art").and_then(Value::as_str) {
                Some("rechnung") => match (
                    l.element.get("id").and_then(Value::as_str),
                    l.element.get("zeilen").and_then(Value::as_array),
                ) {
                    (Some(id), Some(z)) => Kette::Rechnung {
                        id: id.into(),
                        zeilen: z.clone(),
                        lege: None,
                        aendere: None,
                    },
                    _ => Kette::Nichts,
                },
                // A lone `formel` of an earlier call is never turned into a calculation: the tutor
                // may still hold its ID (a connection, a change in a later call).
                _ => Kette::Nichts,
            }
        }
        _ => Kette::Nichts,
    };
    let mut aus: Vec<Event> = Vec::new();
    let mut geaendert = false;
    // IDs that no longer lie after this: nothing else in the call may name them.
    let mut verschwunden: Vec<String> = Vec::new();
    for e in ereignisse {
        let art = e.get("art").and_then(Value::as_str).unwrap_or_default();
        let tutor = e.get("wer").and_then(Value::as_str) == Some("tutor");
        let el = e.get("element").and_then(Value::as_object);
        let schlicht = !e.contains_key("schritt") && !e.contains_key("satz");
        let reihe = (art == "brett_lege" && tutor && schlicht)
            .then_some(el)
            .flatten()
            .filter(|el| {
                el.get("art").and_then(Value::as_str) == Some("formel")
                    // A `marke` goes into the row: the bridge suggests one for every formula with
                    // an origin (K3), so it says nothing about wanting a tile of its own.
                    && el.keys().all(|k| FORMEL_FELDER.contains(&k.as_str()))
            })
            .and_then(|el| Some((el, zeile(el)?)));
        match (reihe, std::mem::replace(&mut kette, Kette::Nichts)) {
            (
                Some((el, z)),
                Kette::Rechnung {
                    id,
                    mut zeilen,
                    lege,
                    aendere,
                },
            ) => {
                zeilen.push(z);
                let aendere = match (lege, aendere) {
                    (Some(i), _) => {
                        aus[i]
                            .get_mut("element")
                            .and_then(Value::as_object_mut)
                            .map(|m| m.insert("zeilen".into(), zeilen.clone().into()));
                        None
                    }
                    (None, Some(i)) => {
                        aus[i] = aendere_zeilen(&id, &zeilen);
                        Some(i)
                    }
                    (None, None) => {
                        aus.push(aendere_zeilen(&id, &zeilen));
                        Some(aus.len() - 1)
                    }
                };
                verschwunden.extend(el.get("id").and_then(Value::as_str).map(String::from));
                geaendert = true;
                kette = Kette::Rechnung {
                    id,
                    zeilen,
                    lege,
                    aendere,
                };
            }
            (
                Some((el, z)),
                Kette::Formel {
                    id: alt,
                    zeile: z0,
                    lege,
                    ort,
                },
            ) => {
                let id = Id::new().to_string();
                let zeilen = vec![z0, z];
                let neu = lege_rechnung(&id, &ort, &zeilen);
                let lege = match lege {
                    Some(i) => {
                        aus[i] = neu;
                        i
                    }
                    None => {
                        aus.push(
                            json!({"art": "brett_weg", "id": alt, "wer": "tutor"})
                                .as_object()
                                .cloned()
                                .unwrap_or_default(),
                        );
                        aus.push(neu);
                        aus.len() - 1
                    }
                };
                verschwunden.push(alt);
                verschwunden.extend(el.get("id").and_then(Value::as_str).map(String::from));
                geaendert = true;
                kette = Kette::Rechnung {
                    id,
                    zeilen,
                    lege: Some(lege),
                    aendere: None,
                };
            }
            (Some((el, z)), _) => {
                aus.push(e.clone());
                if let Some(id) = el.get("id").and_then(Value::as_str) {
                    kette = Kette::Formel {
                        id: id.into(),
                        zeile: z,
                        lege: Some(aus.len() - 1),
                        ort: ort(el),
                    };
                }
            }
            (None, alt) => {
                // Whatever else is laid, changed or taken away ends the run, unless it is
                // unrelated to the tile that could grow.
                let text = Value::Object(e.clone()).to_string();
                let beruehrt = |id: &str| text.contains(id);
                kette = match (&alt, art) {
                    (_, "brett_lege") => Kette::Nichts,
                    (Kette::Rechnung { id, .. } | Kette::Formel { id, .. }, _) if beruehrt(id) => {
                        Kette::Nichts
                    }
                    _ => alt,
                };
                aus.push(e.clone());
            }
        }
    }
    if !geaendert {
        return None;
    }
    // A later event of the call may have meant a tile that is now a row: then nothing folds.
    for id in &verschwunden {
        let genannt = aus.iter().any(|e| {
            let art = e.get("art").and_then(Value::as_str);
            // A `brett_weg` of the old tile is the one thing that names it.
            !(art == Some("brett_weg") && e.get("id").and_then(Value::as_str) == Some(id))
                && Value::Object(e.clone()).to_string().contains(id.as_str())
        });
        if genannt {
            return None;
        }
    }
    Some(aus)
}

fn angeschlossen_el(el: &Map<String, Value>, angeschlossen: &dyn Fn(&str) -> bool) -> bool {
    el.get("id")
        .and_then(Value::as_str)
        .is_some_and(angeschlossen)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bretter::Liegend;

    fn formel_event(id: &str, formel: &str, extra: Value) -> Event {
        let mut el = json!({"art": "formel", "id": id, "formel": formel})
            .as_object()
            .cloned()
            .unwrap();
        if let Some(m) = extra.as_object() {
            for (k, v) in m {
                el.insert(k.clone(), v.clone());
            }
        }
        json!({"art": "brett_lege", "element": el, "wer": "tutor"})
            .as_object()
            .cloned()
            .unwrap()
    }

    #[test]
    fn teile_splits_normal_and_normalized_relations() {
        assert_eq!(
            teile("$F = m a$"),
            Some(("$F$".into(), "=", "$m a$".into()))
        );
        assert_eq!(
            teile("$E \\approx m c^2$"),
            Some(("$E$".into(), "\\approx", "$m c^2$".into()))
        );
        assert_eq!(
            teile("$a = b = c$"),
            Some(("$a$".into(), "=", "$b = c$".into()))
        );
        for f in ["$a \\leq b$", "$a <= b$", "$a \\le b$"] {
            assert_eq!(teile(f), Some(("$a$".into(), "\\le", "$b$".into())), "{f}");
        }
        for f in ["$a \\geq b$", "$a >= b$", "$a \\ge b$"] {
            assert_eq!(teile(f), Some(("$a$".into(), "\\ge", "$b$".into())), "{f}");
        }
        assert_eq!(teile("$a < b$"), Some(("$a$".into(), "<", "$b$".into())));
        assert_eq!(teile("$a > b$"), Some(("$a$".into(), ">", "$b$".into())));
    }

    #[test]
    fn teile_does_not_mistake_left_or_leftarrow_for_le() {
        assert_eq!(teile("$a \\leftarrow b$"), None);
        assert_eq!(teile("$\\left( a = b \\right)$"), None);
        assert_eq!(
            teile("$\\left( a = b \\right) = c$"),
            Some(("$\\left( a = b \\right)$".into(), "=", "$c$".into()))
        );
    }

    #[test]
    fn teile_handles_escaped_brackets_at_zero_and_positive_depth() {
        // Depth 0: escaped brackets do not open a group.
        assert_eq!(
            teile("$\\{a = b\\} = c$"),
            Some(("$\\{a$".into(), "=", "$b\\} = c$".into()))
        );
        assert_eq!(
            teile("$\\(a = b\\) = c$"),
            Some(("$\\(a$".into(), "=", "$b\\) = c$".into()))
        );
        assert_eq!(
            teile("$\\[a = b\\] = c$"),
            Some(("$\\[a$".into(), "=", "$b\\] = c$".into()))
        );

        // Depth > 0: escaped brackets must not alter nesting depth.
        assert_eq!(
            teile("$f(\\{a\\}) = b$"),
            Some(("$f(\\{a\\})$".into(), "=", "$b$".into()))
        );
        assert_eq!(
            teile("$(\\}) = c$"),
            Some(("$(\\})$".into(), "=", "$c$".into()))
        );
        assert_eq!(
            teile("$(\\{) = c$"),
            Some(("$(\\{)$".into(), "=", "$c$".into()))
        );
        assert_eq!(
            teile("$f(\\(a\\)) = b$"),
            Some(("$f(\\(a\\))$".into(), "=", "$b$".into()))
        );
        assert_eq!(
            teile("$f(\\[a\\]) = b$"),
            Some(("$f(\\[a\\])$".into(), "=", "$b$".into()))
        );
        assert_eq!(
            teile("$f(\\{a = 1\\}) = b$"),
            Some(("$f(\\{a = 1\\})$".into(), "=", "$b$".into()))
        );
    }

    #[test]
    fn teile_handles_double_backslash_before_real_bracket_and_trailing_backslash() {
        // `\\` is a line break, so the following `{` is a real group.
        assert_eq!(
            teile("$\\\\{a = b} = c$"),
            Some(("$\\\\{a = b}$".into(), "=", "$c$".into()))
        );
        assert_eq!(
            teile("$f(\\\\{a = 1}) = b$"),
            Some(("$f(\\\\{a = 1})$".into(), "=", "$b$".into()))
        );
        assert_eq!(
            teile("$a = b\\$"),
            Some(("$a$".into(), "=", "$b\\$".into()))
        );
        assert_eq!(teile("$a\\$"), None);
    }

    #[test]
    fn teile_clamps_depth_for_half_open_intervals_and_stray_closing_brackets() {
        assert_eq!(
            teile("$]a, b] = c$"),
            Some(("$]a, b]$".into(), "=", "$c$".into()))
        );
        assert_eq!(teile("$a) = b$"), Some(("$a)$".into(), "=", "$b$".into())));
        assert_eq!(
            teile("$(a)) = b$"),
            Some(("$(a))$".into(), "=", "$b$".into()))
        );
        assert_eq!(
            teile("$]a, b) = c$"),
            Some(("$]a, b)$".into(), "=", "$c$".into()))
        );
    }

    #[test]
    fn teile_handles_utf8_and_missing_sides() {
        assert_eq!(teile("$ä = ö$"), Some(("$ä$".into(), "=", "$ö$".into())));
        assert_eq!(
            teile("$f(\\ä) = b$"),
            Some(("$f(\\ä)$".into(), "=", "$b$".into()))
        );
        assert_eq!(
            teile("$\\text{Länge} = 5$"),
            Some(("$\\text{Länge}$".into(), "=", "$5$".into()))
        );

        for ungleichung in [
            "",
            "$",
            "$$",
            "a = b",
            "$= b$",
            "$a =$",
            "$ = $",
            "$\\leq a$",
        ] {
            assert_eq!(teile(ungleichung), None, "{ungleichung}");
        }
    }

    #[test]
    fn zeichen_von_normalizes_long_and_ascii_forms() {
        assert_eq!(zeichen_von("\\leq"), "\\le");
        assert_eq!(zeichen_von("<="), "\\le");
        assert_eq!(zeichen_von("\\geq"), "\\ge");
        assert_eq!(zeichen_von(">="), "\\ge");
        assert_eq!(zeichen_von("="), "=");
        assert_eq!(zeichen_von("\\approx"), "\\approx");
    }

    #[test]
    fn zeile_builds_row_and_keeps_metadata() {
        let m = json!({
            "art": "formel",
            "id": "f1",
            "x": 10,
            "formel": "$F = m a$",
            "herkunft": "skript",
            "marke": "M1"
        })
        .as_object()
        .cloned()
        .unwrap();
        assert_eq!(
            zeile(&m),
            Some(json!({
                "links": "$F$",
                "rechts": "$m a$",
                "herkunft": "skript",
                "marke": "M1"
            }))
        );

        let leq = json!({"formel": "$a <= b$"}).as_object().cloned().unwrap();
        assert_eq!(
            zeile(&leq),
            Some(json!({"links": "$a$", "rechts": "$b$", "zeichen": "\\le"}))
        );

        let ohne = json!({"formel": "$x + 1$"}).as_object().cloned().unwrap();
        assert_eq!(zeile(&ohne), None);
    }

    #[test]
    fn zusammenfassen_folds_multiline_chain_and_appends_to_existing_rechnung() {
        let kopf = BrettKopf::default();
        let leer = Zustand::default();
        let ereignisse = vec![
            formel_event("f1", "$F = m a$", json!({"x": 10, "y": 20})),
            formel_event("f2", "$a = F / m$", json!({"unter": "f1"})),
            formel_event("f3", "$a <= g$", json!({"unter": "f2"})),
        ];

        let gefaltet = zusammenfassen(&kopf, &leer, &ereignisse).expect("should fold chain");
        assert_eq!(gefaltet.len(), 1);
        let el = gefaltet[0]
            .get("element")
            .and_then(Value::as_object)
            .unwrap();
        assert_eq!(el.get("art").and_then(Value::as_str), Some("rechnung"));
        assert_eq!(el.get("x"), Some(&json!(10)));
        assert_eq!(el.get("y"), Some(&json!(20)));
        let zeilen = el.get("zeilen").and_then(Value::as_array).unwrap();
        assert_eq!(zeilen.len(), 3);
        assert_eq!(zeilen[0]["links"], "$F$");
        assert_eq!(zeilen[2]["zeichen"], "\\le");

        // Appending to an existing tutor `rechnung` emits `brett_aendere`.
        let mut zustand = Zustand::default();
        zustand.elemente.push(Some(Liegend {
            element: json!({
                "art": "rechnung",
                "id": "r1",
                "zeilen": [{"links": "$x$", "rechts": "$1$"}]
            })
            .as_object()
            .cloned()
            .unwrap(),
            wer: Wer::Tutor,
            schritt: None,
        }));
        let weiter = zusammenfassen(&kopf, &zustand, &[formel_event("f4", "$y = 2$", json!({}))])
            .expect("should append to existing rechnung");
        assert_eq!(weiter.len(), 1);
        assert_eq!(
            weiter[0].get("art").and_then(Value::as_str),
            Some("brett_aendere")
        );
        assert_eq!(weiter[0].get("id").and_then(Value::as_str), Some("r1"));
        assert_eq!(
            weiter[0]["felder"]["zeilen"].as_array().map(Vec::len),
            Some(2)
        );
    }

    #[test]
    fn zusammenfassen_skips_non_free_board_and_referenced_ids() {
        let mit_fach = BrettKopf {
            fach: Some("physik".into()),
            ..BrettKopf::default()
        };
        let paar = vec![
            formel_event("f1", "$a = 1$", json!({})),
            formel_event("f2", "$b = 2$", json!({})),
        ];
        assert!(zusammenfassen(&mit_fach, &Zustand::default(), &paar).is_none());

        // A later event referencing a folded formula ID cancels folding.
        let mut mit_bezug = paar;
        mit_bezug.push(
            json!({"art": "brett_verbinde", "von": "f1", "nach": "f2", "wer": "tutor"})
                .as_object()
                .cloned()
                .unwrap(),
        );
        assert!(zusammenfassen(&BrettKopf::default(), &Zustand::default(), &mit_bezug).is_none());
    }
}
