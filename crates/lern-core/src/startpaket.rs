//! The opening package of a tutor session (TE1): what the tutor would otherwise fetch with four
//! tool calls (`wo_bin_ich`, `heute`, `plan_lesen`, `tutor_anleitung`), put together in one answer
//! with a size limit. Each extra round of the model costs 15 to 30 s (docs/tempo/2026-12-05.md),
//! so what is known before the first word goes in at once. Pure assembly: the parts come from the
//! functions the single tools already use, so the package never says something they do not.

use serde_json::{json, Value};

use crate::heute::Heute;

/// Default size limit of the package in bytes (32 KB: about 8 000 tokens, everything of a normal vault).
pub const STANDARD_BYTES: usize = 32 * 1024;
/// The largest limit a caller may ask for.
pub const GRENZE_BYTES: usize = 64 * 1024;

/// One part of the package, in the order of its priority.
pub struct Teil {
    pub name: &'static str,
    /// The tool that returns the whole of it, named when the part had to be left out.
    pub holen: &'static str,
    pub wert: Value,
}

/// Puts the parts together up to `max_bytes` (clamped to [`GRENZE_BYTES`]). A part that does not
/// fit in what is left is replaced by a note with its size and the tool that returns it; a smaller
/// part after it may still fit. A part is never cut in the middle.
pub fn baue(teile: Vec<Teil>, max_bytes: usize) -> Value {
    let max = max_bytes.min(GRENZE_BYTES);
    let mut rest = max;
    let mut drin = serde_json::Map::new();
    let mut gekuerzt = Vec::new();
    for t in teile {
        let n = t.wert.to_string().len();
        if n <= rest {
            rest -= n;
            drin.insert(t.name.to_string(), t.wert);
        } else {
            gekuerzt.push(json!({"teil": t.name, "bytes": n, "holen": t.holen}));
        }
    }
    json!({
        "teile": drin,
        "gekuerzt": gekuerzt,
        "bytes": max - rest,
        "grenze": max,
    })
}

/// How many deadlines the line names.
const FRISTEN: usize = 3;

/// A short block for the context of a question: where "Heute" goes on, the nearest deadlines and
/// how many to-dos are open. `None` if there is nothing to say. Built from the `Heute` the caller
/// already has, so it costs no second read of the vault.
pub fn heute_zeilen(h: &Heute) -> Option<String> {
    let mut t = String::new();
    if let Some(w) = &h.weiter {
        t.push_str(&format!(
            "Heute geht es weiter bei: {} ({}), Schritt {}/{}\n",
            w.titel, w.lektion, w.nummer, w.schritte
        ));
    }
    if !h.fristen.is_empty() {
        let f: Vec<String> = h
            .fristen
            .iter()
            .take(FRISTEN)
            .map(|f| format!("{} ({})", f.titel, f.tag))
            .collect();
        t.push_str(&format!("Nächste Fristen: {}\n", f.join(", ")));
    }
    if !h.todos.is_empty() {
        t.push_str(&format!("Offene To-dos: {}\n", h.todos.len()));
    }
    (!t.is_empty()).then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::heute::{Checkout, Einstieg};
    use crate::Id;

    fn teil(name: &'static str, n: usize) -> Teil {
        Teil {
            name,
            holen: "werkzeug",
            wert: json!("x".repeat(n)),
        }
    }

    fn heute(weiter: Option<Einstieg>) -> Heute {
        Heute {
            fortsetzung: None,
            letzte_sitzung: None,
            tage_seit_letzter_lernsitzung: None,
            sicherer_einstieg: false,
            weiter,
            checkout: Checkout {
                vorschlag: String::new(),
                lektion: None,
                schritt: None,
            },
            lerntag: chrono::NaiveDate::from_ymd_opt(2026, 12, 5).unwrap(),
            whiteboard: None,
            todos: Vec::new(),
            ruhe: false,
            startfrage: None,
            checkin_faellig: false,
            dein_tag: Vec::new(),
            fristen: Vec::new(),
        }
    }

    #[test]
    fn keeps_every_part_that_fits_in_order_of_priority() {
        let p = baue(vec![teil("a", 100), teil("b", 100)], 1000);
        assert_eq!(p["teile"].as_object().unwrap().len(), 2);
        assert_eq!(p["gekuerzt"], json!([]));
        assert_eq!(p["bytes"], 204); // two strings with their quotes
    }

    #[test]
    fn leaves_out_a_part_that_does_not_fit_and_says_where_to_get_it() {
        let p = baue(
            vec![
                teil("klein", 10),
                teil("gross", 500),
                teil("auch_klein", 10),
            ],
            100,
        );
        assert!(p["teile"].get("klein").is_some());
        assert!(p["teile"].get("gross").is_none());
        // A smaller part after the big one still fits.
        assert!(p["teile"].get("auch_klein").is_some());
        assert_eq!(p["gekuerzt"][0]["teil"], "gross");
        assert_eq!(p["gekuerzt"][0]["bytes"], 502);
        assert_eq!(p["gekuerzt"][0]["holen"], "werkzeug");
        assert!(p["bytes"].as_u64().unwrap() <= 100);
    }

    #[test]
    fn never_exceeds_the_hard_limit_whatever_is_asked() {
        let p = baue(vec![teil("a", GRENZE_BYTES + 10)], usize::MAX);
        assert_eq!(p["grenze"], GRENZE_BYTES);
        assert!(p["teile"].get("a").is_none());
        assert!(p["bytes"].as_u64().unwrap() as usize <= GRENZE_BYTES);
    }

    #[test]
    fn heute_line_names_where_it_goes_on() {
        let h = heute(Some(Einstieg {
            lektion: Id::new().to_string(),
            titel: "Beugung".into(),
            schritt: None,
            nummer: 2,
            schritte: 7,
            sicher: false,
        }));
        let t = heute_zeilen(&h).unwrap();
        assert!(t.contains("weiter bei: Beugung"));
        assert!(t.contains("Schritt 2/7"));
    }

    #[test]
    fn heute_line_is_empty_when_there_is_nothing() {
        assert_eq!(heute_zeilen(&heute(None)), None);
    }
}
