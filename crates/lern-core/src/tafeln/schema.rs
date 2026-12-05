//! The part of JSON Schema a template's `schema.json` may use (docs/format/tafeln.md,
//! "Vorlagen"), and the check of a tafel's data against it. Each message names the place in the
//! data and an example, so the model can fix its call at once.

use serde_json::{Map, Value};

/// Every word the code knows; the last five only describe.
const WOERTER: &[&str] = &[
    "type",
    "properties",
    "required",
    "additionalProperties",
    "items",
    "minItems",
    "maxItems",
    "minLength",
    "maxLength",
    "minimum",
    "maximum",
    "enum",
    "title",
    "description",
    "examples",
    "default",
    "$schema",
];
const TYPEN: &[&str] = &[
    "object", "array", "string", "number", "integer", "boolean", "null",
];
/// Enough to fix a call, short enough for the model's context.
const MAX_FEHLER: usize = 10;
const MAX_BEISPIEL: usize = 200;

/// What is wrong with a schema itself; empty if the code checks every rule in it.
pub(super) fn pruefe_schema(s: &Value) -> Vec<String> {
    let mut fehler = Vec::new();
    schema(s, "schema", &mut fehler);
    fehler
}

fn schema(s: &Value, pfad: &str, f: &mut Vec<String>) {
    let Some(o) = s.as_object() else {
        if !s.is_boolean() {
            f.push(format!("`{pfad}` ist kein Schema (ein Objekt)."));
        }
        return;
    };
    for (k, v) in o {
        let gut = match k.as_str() {
            "type" => v.as_str().is_some_and(|t| TYPEN.contains(&t)),
            "properties" => match v.as_object() {
                Some(p) => {
                    for (n, ps) in p {
                        schema(ps, &format!("{pfad}.properties.{n}"), f);
                    }
                    true
                }
                None => false,
            },
            "items" => {
                schema(v, &format!("{pfad}.items"), f);
                true
            }
            "required" => v.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
            "additionalProperties" => v.is_boolean(),
            "minItems" | "maxItems" | "minLength" | "maxLength" => v.is_u64(),
            "minimum" | "maximum" => v.is_number(),
            "enum" | "examples" => v.is_array(),
            w if WOERTER.contains(&w) => true,
            _ => {
                f.push(format!(
                    "`{pfad}`: `{k}` kennt der Code nicht. Erlaubt: {}.",
                    WOERTER.join(", ")
                ));
                continue;
            }
        };
        if !gut {
            f.push(format!(
                "`{pfad}.{k}` hat die falsche Form (siehe docs/format/tafeln.md, „Vorlagen“)."
            ));
        }
    }
}

/// Where `daten` breaks schema `s`, each with its place (`daten.punkte[2]`) and an example.
pub(super) fn pruefe_daten(s: &Value, daten: &Value) -> Vec<String> {
    let mut fehler = Vec::new();
    pruefe(s, daten, "daten", &mut fehler);
    fehler.truncate(MAX_FEHLER);
    fehler
}

fn pruefe(sv: &Value, d: &Value, pfad: &str, f: &mut Vec<String>) {
    let Some(s) = sv.as_object() else {
        return;
    };
    if f.len() >= MAX_FEHLER {
        return;
    }
    if let Some(t) = s.get("type").and_then(Value::as_str) {
        if !passt(t, d) {
            f.push(format!(
                "`{pfad}`: erwartet {}, gefunden {}. Beispiel: {}",
                wort(t),
                beschreibe(d),
                text(&beispiel(sv))
            ));
            return;
        }
    }
    if let Some(e) = s.get("enum").and_then(Value::as_array) {
        if !e.contains(d) {
            let erlaubt: Vec<String> = e.iter().map(text).collect();
            f.push(format!(
                "`{pfad}`: erlaubt sind {}, gefunden {}.",
                erlaubt.join(", "),
                beschreibe(d)
            ));
        }
    }
    let zahl = |k: &str| s.get(k).and_then(Value::as_f64);
    // Every message names an example, so the model sees the right form at once.
    let vorher = f.len();
    match d {
        Value::Object(o) => {
            let props = s.get("properties").and_then(Value::as_object);
            let pflicht = s.get("required").and_then(Value::as_array);
            for r in pflicht.into_iter().flatten().filter_map(Value::as_str) {
                if !o.contains_key(r) {
                    let b = props.and_then(|p| p.get(r)).map_or(Value::Null, beispiel);
                    f.push(format!("`{pfad}.{r}` fehlt. Beispiel: {}", text(&b)));
                }
            }
            for (k, v) in o {
                match props.and_then(|p| p.get(k)) {
                    Some(ps) => pruefe(ps, v, &format!("{pfad}.{k}"), f),
                    None if s.get("additionalProperties") == Some(&Value::Bool(false)) => {
                        let erlaubt: Vec<&str> = props
                            .into_iter()
                            .flat_map(Map::keys)
                            .map(String::as_str)
                            .collect();
                        f.push(format!(
                            "`{pfad}.{k}` gibt es in dieser Vorlage nicht. Erlaubt: {}.",
                            erlaubt.join(", ")
                        ));
                    }
                    None => {}
                }
            }
        }
        Value::Array(a) => {
            grenzen(
                a.len(),
                zahl("minItems"),
                zahl("maxItems"),
                pfad,
                "Einträge",
                f,
            );
            if let Some(i) = s.get("items") {
                for (n, v) in a.iter().enumerate() {
                    pruefe(i, v, &format!("{pfad}[{n}]"), f);
                }
            }
        }
        Value::String(t) => grenzen(
            t.chars().count(),
            zahl("minLength"),
            zahl("maxLength"),
            pfad,
            "Zeichen",
            f,
        ),
        Value::Number(n) => {
            let x = n.as_f64().unwrap_or_default();
            if let Some(m) = zahl("minimum").filter(|m| x < *m) {
                f.push(format!("`{pfad}`: {n} ist kleiner als das Minimum {m}."));
            }
            if let Some(m) = zahl("maximum").filter(|m| x > *m) {
                f.push(format!("`{pfad}`: {n} ist größer als das Maximum {m}."));
            }
        }
        _ => {}
    }
    // Only the messages of this value itself; those of its items carry their own.
    let eigene = format!("`{pfad}`: ");
    for m in f[vorher..].iter_mut().filter(|m| m.starts_with(&eigene)) {
        m.push_str(&format!(" Beispiel: {}", text(&beispiel(sv))));
    }
}

fn grenzen(
    n: usize,
    min: Option<f64>,
    max: Option<f64>,
    pfad: &str,
    was: &str,
    f: &mut Vec<String>,
) {
    let x = n as f64;
    if let Some(m) = min.filter(|m| x < *m) {
        f.push(format!("`{pfad}`: {n} {was}, mindestens {m}."));
    }
    if let Some(m) = max.filter(|m| x > *m) {
        f.push(format!("`{pfad}`: {n} {was}, höchstens {m}."));
    }
}

fn passt(typ: &str, d: &Value) -> bool {
    match typ {
        "object" => d.is_object(),
        "array" => d.is_array(),
        "string" => d.is_string(),
        "number" => d.is_number(),
        "integer" => d.as_f64().is_some_and(|x| x.fract() == 0.0),
        "boolean" => d.is_boolean(),
        "null" => d.is_null(),
        _ => true,
    }
}

fn wort(typ: &str) -> &'static str {
    match typ {
        "object" => "ein Objekt",
        "array" => "eine Liste",
        "string" => "Text",
        "number" => "eine Zahl",
        "integer" => "eine ganze Zahl",
        "boolean" => "true oder false",
        _ => "null",
    }
}

fn beschreibe(d: &Value) -> String {
    match d {
        Value::Object(_) => "ein Objekt".into(),
        Value::Array(_) => "eine Liste".into(),
        Value::String(_) => format!("Text {}", text(d)),
        Value::Number(n) => format!("Zahl {n}"),
        b => b.to_string(),
    }
}

/// A value as JSON, shortened for a message.
fn text(v: &Value) -> String {
    let t = v.to_string();
    match t.char_indices().nth(MAX_BEISPIEL) {
        Some((i, _)) => format!("{}…", &t[..i]),
        None => t,
    }
}

/// An example that fits `s`: its first `examples` entry, `enum` value or `default`, otherwise
/// one built from the type with the required properties.
pub(crate) fn beispiel(s: &Value) -> Value {
    let Some(o) = s.as_object() else {
        return Value::Null;
    };
    let erstes = |k: &str| o.get(k).and_then(Value::as_array).and_then(|a| a.first());
    if let Some(b) = erstes("examples")
        .or_else(|| erstes("enum"))
        .or(o.get("default"))
    {
        return b.clone();
    }
    match o.get("type").and_then(Value::as_str) {
        Some("object") => {
            let pflicht: Vec<&str> = o
                .get("required")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let props = o.get("properties").and_then(Value::as_object);
            Value::Object(
                props
                    .into_iter()
                    .flatten()
                    .filter(|(k, _)| pflicht.is_empty() || pflicht.contains(&k.as_str()))
                    .map(|(k, ps)| (k.clone(), beispiel(ps)))
                    .collect(),
            )
        }
        Some("array") => Value::Array(o.get("items").map(beispiel).into_iter().collect()),
        Some("string") => "Text".into(),
        Some("number" | "integer") => o.get("minimum").cloned().unwrap_or(1.into()),
        Some("boolean") => true.into(),
        _ => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn schritte() -> Value {
        json!({
            "additionalProperties": false,
            "properties": {
                "schritte": {
                    "items": {"examples": ["$E = mc^2$"], "minLength": 1, "type": "string"},
                    "minItems": 1,
                    "type": "array"
                },
                "farbe": {"enum": ["blau", "rot"]},
                "n": {"maximum": 10, "minimum": 1, "type": "integer"}
            },
            "required": ["schritte"],
            "title": "Schritte untereinander",
            "type": "object"
        })
    }

    #[test]
    fn the_example_of_the_spec_is_a_valid_schema() {
        assert_eq!(pruefe_schema(&schritte()), Vec::<String>::new());
        assert!(pruefe_schema(&json!(true)).is_empty());
    }

    #[test]
    fn a_word_the_code_does_not_check_is_an_error() {
        let f = pruefe_schema(&json!({"type": "object", "properties": {"x": {"pattern": "^a"}}}));
        assert_eq!(f.len(), 1);
        assert!(
            f[0].contains("`schema.properties.x`: `pattern` kennt der Code nicht"),
            "{f:?}"
        );
        let f =
            pruefe_schema(&json!({"type": "zahl", "required": "x", "additionalProperties": {}}));
        assert_eq!(f.len(), 3, "{f:?}");
        assert!(!pruefe_schema(&json!([1])).is_empty());
    }

    #[test]
    fn fitting_data_pass() {
        let d = json!({"schritte": ["$a$", "$b$"], "farbe": "rot", "n": 3.0});
        assert_eq!(pruefe_daten(&schritte(), &d), Vec::<String>::new());
    }

    #[test]
    fn each_error_names_the_place_and_an_example() {
        let f = pruefe_daten(&schritte(), &json!({"schritte": ["a", 3]}));
        assert_eq!(
            f,
            ["`daten.schritte[1]`: erwartet Text, gefunden Zahl 3. Beispiel: \"$E = mc^2$\""]
        );
        let f = pruefe_daten(&schritte(), &json!({"farbe": "gelb", "n": 11, "x": 1}));
        assert_eq!(
            f,
            [
                "`daten.schritte` fehlt. Beispiel: [\"$E = mc^2$\"]",
                "`daten.farbe`: erlaubt sind \"blau\", \"rot\", gefunden Text \"gelb\".",
                "`daten.n`: 11 ist größer als das Maximum 10. Beispiel: 1",
                "`daten.x` gibt es in dieser Vorlage nicht. Erlaubt: farbe, n, schritte.",
            ]
        );
        let f = pruefe_daten(&schritte(), &json!({"schritte": [], "n": 1.5}));
        assert!(
            f.iter()
                .any(|t| t.starts_with("`daten.schritte`: 0 Einträge, mindestens 1")),
            "{f:?}"
        );
        assert!(
            f.iter()
                .any(|t| t.starts_with("`daten.n`: erwartet eine ganze Zahl")),
            "{f:?}"
        );
        let f = pruefe_daten(&schritte(), &json!(["a"]));
        assert_eq!(
            f,
            ["`daten`: erwartet ein Objekt, gefunden eine Liste. Beispiel: {\"schritte\":[\"$E = mc^2$\"]}"]
        );
    }

    #[test]
    fn many_errors_are_cut_off() {
        let d = json!({"schritte": vec![1; 50]});
        assert_eq!(pruefe_daten(&schritte(), &d).len(), MAX_FEHLER);
    }
}
