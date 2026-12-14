//! Formulas explained together stand together (FG1): a block whose `elemente` hold several
//! `formel` one after another gets one `formel` tile with `zeilen` instead of one tile each
//! (test 0.8.20: three statements of one explanation lay in three tiles). Steps and pointers that
//! named one of them by its number now name its row, so the tutor still points at the formula he
//! talks about. The rule is the core's (code before AI); the prompt only mentions it.

use serde_json::{Map, Value};

use crate::log::Event;

/// What a formula carries into its row; anything else (a colour, a place of its own) keeps it a
/// tile of its own.
const ZEILE: &[&str] = &["art", "formel", "herkunft", "marke"];

fn nummer(v: &Value) -> Option<usize> {
    match v {
        Value::Number(n) => n.as_u64().map(|n| n as usize),
        Value::String(s) if s.len() <= 3 => s.parse().ok(),
        _ => None,
    }
}

fn ist_formel(el: &Value) -> bool {
    el.get("art").and_then(Value::as_str) == Some("formel")
        && el.get("formel").is_some_and(Value::is_string)
        && el.get("zeilen").is_none()
}

/// Folds each run of `formel` in `aufruf.elemente` into one tile, if `aufruf` has a `block`.
pub(super) fn formeln_sammeln(aufruf: &mut Map<String, Value>) {
    if !aufruf.get("block").is_some_and(Value::is_object) {
        return;
    }
    let Some(Value::Array(elemente)) = aufruf.get("elemente") else {
        return;
    };
    // Numbers (from 1) that another element or a connection names: such a formula stays a tile.
    let mut genannt: Vec<usize> = Vec::new();
    for el in elemente {
        for k in ["neben", "unter", "an", "graph"] {
            genannt.extend(el.get(k).and_then(nummer));
        }
    }
    for v in aufruf
        .get("verbinde")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        for k in ["von", "nach"] {
            genannt.extend(v.get(k).and_then(nummer));
        }
    }
    let folgt = |i: usize, el: &Value| {
        ist_formel(el)
            && !genannt.contains(&(i + 1))
            && el
                .as_object()
                .is_some_and(|m| m.keys().all(|k| ZEILE.contains(&k.as_str())))
    };
    // For each old element: its new number (from 1) and, if it became a row, the row.
    let mut ziel: Vec<(usize, Option<usize>)> = Vec::new();
    let mut neu: Vec<Value> = Vec::new();
    let mut i = 0;
    while i < elemente.len() {
        let mut j = i + 1;
        while ist_formel(&elemente[i])
            && !genannt.contains(&(i + 1))
            && j < elemente.len()
            && folgt(j, &elemente[j])
        {
            j += 1;
        }
        if j - i < 2 {
            ziel.push((neu.len() + 1, None));
            neu.push(elemente[i].clone());
            i += 1;
            continue;
        }
        let zeilen: Vec<Value> = elemente[i..j]
            .iter()
            .filter_map(Value::as_object)
            .map(|m| {
                let mut z = Map::new();
                for k in ["formel", "herkunft", "marke"] {
                    if let Some(v) = m.get(k) {
                        z.insert(k.into(), v.clone());
                    }
                }
                Value::Object(z)
            })
            .collect();
        let mut kachel = elemente[i].as_object().cloned().unwrap_or_default();
        for k in ["formel", "herkunft", "marke"] {
            kachel.remove(k);
        }
        kachel.insert("zeilen".into(), zeilen.into());
        for z in 0..j - i {
            ziel.push((neu.len() + 1, Some(z)));
        }
        neu.push(Value::Object(kachel));
        i = j;
    }
    if neu.len() == elemente.len() {
        return;
    }
    let umschreiben = |v: &mut Value| -> Option<usize> {
        let (nr, zeile) = *ziel.get(nummer(v)?.checked_sub(1)?)?;
        *v = nr.into();
        zeile
    };
    for el in &mut neu {
        for k in ["neben", "unter", "an", "graph"] {
            if let Some(v) = el.get_mut(k) {
                umschreiben(v);
            }
        }
    }
    aufruf.insert("elemente".into(), neu.into());
    for v in aufruf
        .get_mut("verbinde")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        for k in ["von", "nach"] {
            if let Some(v) = v.get_mut(k) {
                umschreiben(v);
            }
        }
    }
    // A place on a tile: the formula it named is now a row of it.
    let stelle = |s: &mut Value| {
        let Some(Value::Object(s)) = Some(s) else {
            return;
        };
        let zeile = s.get_mut("kachel").and_then(umschreiben);
        if let (Some(z), false) = (zeile, s.contains_key("zeile") || s.contains_key("punkt")) {
            s.insert("zeile".into(), z.into());
        }
    };
    let schritte = aufruf
        .get_mut("block")
        .and_then(|b| b.get_mut("schritte"))
        .and_then(Value::as_array_mut);
    for s in schritte.into_iter().flatten() {
        stelle(s);
        let zeiger = s.get_mut("zeiger").and_then(Value::as_array_mut);
        for z in zeiger.into_iter().flatten() {
            for k in ["stelle", "nach"] {
                if let Some(o) = z.get_mut(k) {
                    stelle(o);
                }
            }
        }
    }
}

/// What a laid formula may carry to become a row: the program's `id` besides [`ZEILE`].
fn faltbar(el: &Map<String, Value>) -> bool {
    el.get("formel").is_some_and(Value::is_string)
        && el.keys().all(|k| k == "id" || ZEILE.contains(&k.as_str()))
}

fn gelegte_formel(e: &Event) -> Option<&Map<String, Value>> {
    (e.get("art").and_then(Value::as_str) == Some("brett_lege")
        && e.get("wer").and_then(Value::as_str) == Some("tutor"))
    .then(|| e.get("element")?.as_object())
    .flatten()
    .filter(|el| {
        el.get("art").and_then(Value::as_str) == Some("formel") && !el.contains_key("zeilen")
    })
}

/// The same rule for `brett_lege` (FG1 follow-up, Übung and free board), on the events of one
/// call before they get their places: formulas laid one after another become one `formel` with
/// `zeilen`, which keeps the ID of the first. Not folded: a run whose first formula the tutor
/// placed (`neben`, `unter`, `an`: he wants each where he put it), a formula with any other field,
/// one another event of the call names, one with a sentence of its own, and on a free board a run
/// of nothing but relations (`=`, ...): WB2 makes those one `rechnung`. `None` if nothing folds.
pub fn formeln_falten(frei: bool, ereignisse: &[Event]) -> Option<Vec<Event>> {
    let genannt = |i: usize| {
        let id = gelegte_formel(&ereignisse[i]).and_then(|el| el.get("id")?.as_str());
        id.is_some_and(|id| {
            ereignisse
                .iter()
                .enumerate()
                .any(|(j, e)| j != i && Value::Object(e.clone()).to_string().contains(id))
        })
    };
    let schlicht = |e: &Event| {
        e.keys()
            .all(|k| ["art", "element", "wer", "schritt", "satz"].contains(&k.as_str()))
    };
    let mut aus: Vec<Event> = Vec::new();
    let mut geaendert = false;
    let mut i = 0;
    while i < ereignisse.len() {
        let Some(erste) = gelegte_formel(&ereignisse[i]) else {
            aus.push(ereignisse[i].clone());
            i += 1;
            continue;
        };
        let mut ende = i + 1;
        while ende < ereignisse.len() && gelegte_formel(&ereignisse[ende]).is_some() {
            ende += 1;
        }
        if ["neben", "unter", "an"]
            .iter()
            .any(|k| erste.contains_key(*k))
        {
            aus.extend_from_slice(&ereignisse[i..ende]);
            i = ende;
            continue;
        }
        while i < ende {
            let start = &ereignisse[i];
            let passt = |j: usize| {
                let e = &ereignisse[j];
                schlicht(e)
                    && gelegte_formel(e).is_some_and(faltbar)
                    && !genannt(j)
                    && (j == i
                        || (e.get("satz").is_none_or(Value::is_null)
                            && e.get("schritt") == start.get("schritt")))
            };
            let mut j = i;
            while j < ende && j - i < super::kacheln::MAX_FORMELZEILEN && passt(j) {
                j += 1;
            }
            let formeln: Vec<&Map<String, Value>> =
                ereignisse[i..j].iter().filter_map(gelegte_formel).collect();
            let nur_relationen = formeln.iter().all(|el| {
                el.get("formel")
                    .and_then(Value::as_str)
                    .and_then(super::fortschreiben::teile)
                    .is_some()
            });
            if formeln.len() < 2 || (frei && nur_relationen) {
                let n = (j - i).max(1);
                aus.extend_from_slice(&ereignisse[i..i + n]);
                i += n;
                continue;
            }
            let zeilen: Vec<Value> = formeln
                .iter()
                .map(|m| {
                    let z: Map<String, Value> = ["formel", "herkunft", "marke"]
                        .iter()
                        .filter_map(|k| Some((k.to_string(), m.get(*k)?.clone())))
                        .collect();
                    Value::Object(z)
                })
                .collect();
            let mut kachel = formeln[0].clone();
            for k in ["formel", "herkunft", "marke"] {
                kachel.remove(k);
            }
            kachel.insert("zeilen".into(), zeilen.into());
            let mut e = start.clone();
            e.insert("element".into(), kachel.into());
            aus.push(e);
            geaendert = true;
            i = j;
        }
    }
    geaendert.then_some(aus)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn gesammelt(v: Value) -> Value {
        let mut m = v.as_object().cloned().unwrap();
        formeln_sammeln(&mut m);
        Value::Object(m)
    }

    fn f(formel: &str) -> Value {
        json!({"art": "formel", "formel": formel, "herkunft": "hergeleitet"})
    }

    #[test]
    fn three_formulas_of_one_block_become_one_tile_with_three_rows() {
        let a = gesammelt(json!({
            "elemente": [f("$a=1$"), f("$[a,b]=1$"), f("$\\Delta A\\,\\Delta B \\ge 1$")],
            "block": {"art": "frei", "schritte": [
                {"kachel": 1, "satz": "Erst das Feld."},
                {"kachel": 2, "satz": "Dann der Kommutator."},
                {"kachel": 3, "satz": "Und die Unschärfe.",
                 "zeiger": [{"art": "kreis", "stelle": {"kachel": 3}}]},
            ]},
        }));
        let el = a["elemente"].as_array().unwrap();
        assert_eq!(el.len(), 1);
        assert_eq!(el[0]["art"], "formel");
        assert!(el[0].get("formel").is_none());
        assert_eq!(el[0]["zeilen"][1]["formel"], "$[a,b]=1$");
        assert_eq!(el[0]["zeilen"][2]["herkunft"], "hergeleitet");
        let s = &a["block"]["schritte"];
        assert_eq!(
            (s[0]["kachel"].clone(), s[0]["zeile"].clone()),
            (json!(1), json!(0))
        );
        assert_eq!(s[1]["zeile"], 1);
        assert_eq!(
            s[2]["zeiger"][0]["stelle"],
            json!({"kachel": 1, "zeile": 2})
        );
    }

    #[test]
    fn numbers_after_the_run_move_up_and_named_formulas_stay_single() {
        let a = gesammelt(json!({
            "elemente": [
                f("$a$"), f("$b$"),
                {"art": "text", "text": "Merksatz", "neben": 2},
                f("$c$"),
                {"art": "formel", "formel": "$d$", "farbe": "rot"},
            ],
            "verbinde": [{"von": 4, "nach": 1}],
            "block": {"art": "frei", "schritte": [{"kachel": 3}, {"kachel": "01ABC"}]},
        }));
        // `$b$` is named by the text and `$c$` by the connection; the red one has its own colour.
        let el = a["elemente"].as_array().unwrap();
        assert_eq!(el.len(), 5);
        assert!(el.iter().all(|e| e.get("zeilen").is_none()));

        let a = gesammelt(json!({
            "elemente": [
                {"art": "text", "text": "Vorher"},
                f("$a$"), f("$b$"),
                {"art": "text", "text": "Danach", "unter": 4},
            ],
            "verbinde": [{"von": 1, "nach": "4"}],
            "block": {"art": "frei", "schritte": [
                {"kachel": 4, "zeiger": [{"art": "pfeil", "stelle": {"kachel": 3},
                                          "nach": {"kachel": 1}}]},
            ]},
        }));
        let el = a["elemente"].as_array().unwrap();
        assert_eq!(el.len(), 3);
        assert_eq!(el[1]["zeilen"].as_array().unwrap().len(), 2);
        assert_eq!(el[2]["unter"], 3);
        assert_eq!(a["verbinde"][0]["nach"], 3);
        let s = &a["block"]["schritte"][0];
        assert_eq!(s["kachel"], 3);
        assert!(s.get("zeile").is_none());
        assert_eq!(s["zeiger"][0]["stelle"], json!({"kachel": 2, "zeile": 1}));
        assert_eq!(s["zeiger"][0]["nach"], json!({"kachel": 1}));
    }

    #[test]
    fn a_single_formula_and_a_call_without_block_stay_as_laid() {
        let ein = json!({"elemente": [f("$a$")], "block": {"schritte": [{"kachel": 1}]}});
        assert_eq!(gesammelt(ein.clone()), ein);
        let ohne = json!({"elemente": [f("$a$"), f("$b$")]});
        assert_eq!(gesammelt(ohne.clone()), ohne);
    }

    fn liegt_eine(el: Value) -> super::super::BrettStand {
        use super::super::{stand, BrettKopf, LogZeile};
        let zeile = LogZeile {
            datei: "pc-2026-12.jsonl".into(),
            zeile: 1,
            text: json!({"art": "brett_lege", "element": el, "wer": "tutor",
                "t": "2026-12-05T10:00:00+01:00"})
            .to_string(),
        };
        let kopf = BrettKopf {
            id: crate::Id::new().to_string(),
            titel: "FG1".into(),
            fach: None,
            thema: None,
            lektion: None,
            cortex: None,
            ordner: String::new(),
        };
        stand(&kopf, &[zeile])
    }

    #[test]
    fn a_formula_with_rows_lies_and_a_pointer_names_one_of_its_rows() {
        use super::super::block::{pruefe_stelle, Stelle};
        let id = crate::Id::new().to_string();
        let el = json!({"art": "formel", "id": id, "x": 0, "y": 0, "zeilen": [
            {"formel": "$[a,b]=1$", "text": "Kommutator", "herkunft": "hergeleitet"},
            {"formel": "$n = a^\\dagger a$", "herkunft": "hergeleitet", "marke": "auswendig"},
        ]});
        let st = liegt_eine(el.clone());
        assert_eq!(st.gemeldet, vec![]);
        let an = |zeile| Stelle {
            kachel: id.clone(),
            zeile: Some(zeile),
            marke: None,
            punkt: None,
        };
        assert!(pruefe_stelle(&st, "s", &an(1)).is_ok());
        assert!(pruefe_stelle(&st, "s", &an(2))
            .unwrap_err()
            .contains("2 Zeilen"));
        // Every row names its origin, as a single formula does.
        let mut ohne = el.as_object().cloned().unwrap();
        ohne["zeilen"][1]
            .as_object_mut()
            .unwrap()
            .remove("herkunft");
        assert!(super::super::formel::pruefe("k", &ohne)
            .unwrap_err()
            .contains("zeilen[1]"));
    }

    fn lege(formel: &str, extra: Value) -> Event {
        let mut el = json!({"art": "formel", "id": crate::Id::new().to_string(),
            "formel": formel, "herkunft": "hergeleitet"});
        for (k, v) in extra.as_object().cloned().unwrap_or_default() {
            el[k] = v;
        }
        json!({"art": "brett_lege", "element": el, "wer": "tutor"})
            .as_object()
            .cloned()
            .unwrap()
    }

    fn arten(ev: &[Event]) -> Vec<usize> {
        ev.iter()
            .map(|e| e["element"]["zeilen"].as_array().map_or(1, Vec::len))
            .collect()
    }

    #[test]
    fn formulas_of_one_brett_lege_become_rows_of_the_first_tile() {
        // Test 0.8.20 (Übung Blatt 9): field operator, commutator, uncertainty in three tiles.
        let ev = vec![
            lege(
                "$\\hat E = i(a - a^\\dagger)$",
                json!({"marke": "auswendig"}),
            ),
            lege("$[a, a^\\dagger] = 1$", json!({})),
            lege("$\\Delta E\\, \\Delta n \\ge 1/2$", json!({})),
        ];
        let id = ev[0]["element"]["id"].clone();
        let neu = formeln_falten(false, &ev).unwrap();
        assert_eq!(arten(&neu), vec![3]);
        let el = &neu[0]["element"];
        assert_eq!(el["id"], id);
        assert!(el.get("formel").is_none() && el.get("herkunft").is_none());
        assert_eq!(el["zeilen"][0]["marke"], "auswendig");
        assert_eq!(
            el["zeilen"][2]["formel"],
            "$\\Delta E\\, \\Delta n \\ge 1/2$"
        );
        // On a free board the relations are WB2's (one `rechnung`); a statement without one folds.
        assert_eq!(formeln_falten(true, &ev), None);
        let mut mit = ev.clone();
        mit.push(lege("$\\hat n = a^\\dagger a$", json!({})));
        mit.push(lege("$\\hat n$", json!({})));
        assert_eq!(arten(&formeln_falten(true, &mit).unwrap()), vec![5]);
    }

    #[test]
    fn placed_named_or_spoken_formulas_stay_as_laid() {
        // The tutor placed the first: the whole run stays.
        let ev = vec![
            lege("$a$", json!({"neben": "01X"})),
            lege("$b$", json!({})),
            lege("$c$", json!({})),
        ];
        assert_eq!(formeln_falten(false, &ev), None);
        // Placed later: the run before it folds, the placed one stays single.
        let ev = vec![
            lege("$a$", json!({})),
            lege("$b$", json!({})),
            lege("$c$", json!({"unter": "01X"})),
        ];
        assert_eq!(arten(&formeln_falten(false, &ev).unwrap()), vec![2, 1]);
        // A connection names the second; a sentence of its own; a colour.
        let b = lege("$b$", json!({}));
        let verbinde: Event =
            json!({"art": "brett_verbinde", "von": b["element"]["id"], "nach": "01X"})
                .as_object()
                .cloned()
                .unwrap();
        assert_eq!(
            formeln_falten(false, &[lege("$a$", json!({})), b, verbinde]),
            None
        );
        let mut c = lege("$c$", json!({}));
        c.insert("satz".into(), "Und das.".into());
        assert_eq!(formeln_falten(false, &[lege("$a$", json!({})), c]), None);
        assert_eq!(
            formeln_falten(
                false,
                &[lege("$a$", json!({})), lege("$b$", json!({"farbe": "rot"}))]
            ),
            None
        );
        // From the learner, or a single one: nothing.
        let mut ich = lege("$b$", json!({}));
        ich.insert("wer".into(), "ich".into());
        assert_eq!(formeln_falten(false, &[lege("$a$", json!({})), ich]), None);
        assert_eq!(formeln_falten(false, &[lege("$a$", json!({}))]), None);
    }

    #[test]
    fn more_than_eight_formulas_make_a_second_tile() {
        let ev: Vec<Event> = (0..11)
            .map(|i| lege(&format!("$x_{i}$"), json!({})))
            .collect();
        assert_eq!(arten(&formeln_falten(false, &ev).unwrap()), vec![8, 3]);
    }

    #[test]
    fn a_formula_has_either_one_formula_or_rows() {
        let pruefe = |el: Value| super::super::pruefe_element(el.as_object().unwrap());
        let id = crate::Id::new().to_string();
        let zeile = json!({"formel": "$a$", "herkunft": "hergeleitet"});
        assert!(pruefe(json!({"art": "formel", "id": id, "x": 0, "y": 0,
            "zeilen": [zeile, zeile]}))
        .is_ok());
        for falsch in [
            json!({"art": "formel", "id": id, "x": 0, "y": 0, "formel": "$a$", "zeilen": [zeile, zeile]}),
            json!({"art": "formel", "id": id, "x": 0, "y": 0}),
            json!({"art": "formel", "id": id, "x": 0, "y": 0, "zeilen": [zeile]}),
            json!({"art": "formel", "id": id, "x": 0, "y": 0, "zeilen": [zeile, {"formel": "a"}]}),
            json!({"art": "formel", "id": id, "x": 0, "y": 0, "zeilen": [zeile, zeile],
                "herkunft": "hergeleitet"}),
        ] {
            assert!(pruefe(falsch.clone()).is_err(), "{falsch}");
        }
    }
}
