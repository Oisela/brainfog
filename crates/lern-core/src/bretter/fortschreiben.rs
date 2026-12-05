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
    "art", "id", "x", "y", "neben", "unter", "formel", "herkunft", "marke",
];

/// `$links <relation> rechts$` at the first relation outside any bracket.
pub(super) fn teile(formel: &str) -> Option<(String, &'static str, String)> {
    let innen = formel.strip_prefix('$')?.strip_suffix('$')?;
    let b = innen.as_bytes();
    let (mut tiefe, mut i) = (0i32, 0usize);
    while i < b.len() {
        match b[i] {
            b'{' | b'(' | b'[' => tiefe += 1,
            b'}' | b')' | b']' => tiefe -= 1,
            b'\\' | b'=' | b'<' | b'>' if tiefe == 0 => {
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
                // `\{` and the like are no brackets.
                if b[i] == b'\\' && b.get(i + 1).is_some_and(|c| !c.is_ascii_alphabetic()) {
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
    ["x", "y", "neben", "unter"]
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
