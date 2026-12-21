//! Mitspielen (0.8, S5): the app plays the first step of a block while the tutor still writes the
//! rest of its `brett_block` call. From the call as far as it has come, [`vorab`] makes a complete
//! call of the steps that are there and the tiles they need. The app checks and places it like the
//! real call, without writing (`trocken`), and plays it until the real block takes over.

use serde_json::{Map, Value};

use super::block::{weitere_schritte_anhaengen, FREI};

/// The part of a `brett_block` call that can play already, or `None` while no step is complete.
/// Its block is drawn freely (`art: frei`, no `teil`): the parts a kind needs come later in the
/// call, and only the real call is checked against its kind. A call that changes or takes away
/// what lies waits for the whole call.
pub fn vorab(teil: &str) -> Option<Value> {
    let mut leser = Leser {
        b: teil.as_bytes(),
        i: 0,
        tiefe: 0,
        offen: Vec::new(),
    };
    let (Value::Object(mut aufruf), ganz) = leser.wert()? else {
        return None;
    };
    // The whole call is there: it runs as it is.
    if ganz
        || ["aendere", "weg", "verbinde", "feedback"]
            .iter()
            .any(|k| aufruf.contains_key(*k))
    {
        return None;
    }
    weitere_schritte_anhaengen(&mut aufruf).ok()?;
    let mut elemente = match aufruf.remove("elemente") {
        Some(Value::Array(e)) => e,
        _ => Vec::new(),
    };
    // A drawing written last may still get its labels; without one it is refused.
    let wurzel = |e: &Value| e["art"] == "pfad" && e.get("an").is_none();
    let mut da = elemente.len();
    if leser.offen.iter().any(|k| k == "elemente") && elemente.last().is_some_and(wurzel) {
        da -= 1;
    }
    let block = aufruf.get_mut("block")?.as_object_mut()?;
    let schritte = block.remove("schritte")?;
    let bereit: Vec<Value> = schritte
        .as_array()?
        .iter()
        // A `falsch` step gets its sentence from the log (`plan::ersetze_falsch`, only for the
        // real block), so it never plays ahead with the tutor's own words.
        .take_while(|s| s["teil"] != "falsch" && nummern(s).iter().all(|n| *n <= da))
        .cloned()
        .map(|mut s| {
            if let Value::Object(m) = &mut s {
                m.remove("teil");
            }
            s
        })
        .collect();
    if bereit.is_empty() {
        return None;
    }
    let mut bis = bereit.iter().flat_map(nummern).max().unwrap_or(0);
    // The labels after a drawing come along.
    while elemente.get(bis).is_some_and(|e| {
        e.get("an")
            .and_then(Value::as_u64)
            .is_some_and(|an| an as usize <= bis)
    }) {
        bis += 1;
    }
    elemente.truncate(bis);
    block.insert("art".into(), FREI.into());
    block.insert("schritte".into(), bereit.into());
    block.remove("kacheln");
    aufruf.insert("elemente".into(), elemente.into());
    Some(Value::Object(aufruf))
}

/// The numbers of the call's tiles a step names (`kachel`, also in its pointers); an ID names a
/// tile that lies already.
fn nummern(v: &Value) -> Vec<usize> {
    match v {
        Value::Object(m) => m
            .iter()
            .flat_map(|(k, v)| match (k.as_str(), v.as_u64()) {
                ("kachel", Some(n)) => vec![n as usize],
                _ => nummern(v),
            })
            .collect(),
        Value::Array(a) => a.iter().flat_map(nummern).collect(),
        _ => Vec::new(),
    }
}

/// Depth limit for streaming JSON parsing, matching `serde_json`'s default.
const MAX_TIEFE: usize = 128;

/// Reads JSON that may stop anywhere. A list keeps its complete items, an object its complete
/// members and, if it stops inside one, that member as far as it goes if it is a list or object.
/// A value that is cut off is gone: a number or a string may still grow.
struct Leser<'a> {
    b: &'a [u8],
    i: usize,
    tiefe: usize,
    /// The members cut off, at any depth.
    offen: Vec<String>,
}

impl Leser<'_> {
    fn leer(&mut self) {
        while self.b.get(self.i).is_some_and(u8::is_ascii_whitespace) {
            self.i += 1;
        }
    }

    /// The value here and whether it is complete; `None` for a value cut off before it is one.
    fn wert(&mut self) -> Option<(Value, bool)> {
        if self.tiefe >= MAX_TIEFE {
            return None;
        }
        self.leer();
        match *self.b.get(self.i)? {
            b'{' => {
                self.i += 1;
                self.tiefe += 1;
                let res = self.objekt();
                self.tiefe -= 1;
                Some(res)
            }
            b'[' => {
                self.i += 1;
                self.tiefe += 1;
                let res = self.liste();
                self.tiefe -= 1;
                Some(res)
            }
            b'"' => self.text().map(|t| (Value::String(t), true)),
            _ => self.einfach().map(|v| (v, true)),
        }
    }

    fn objekt(&mut self) -> (Value, bool) {
        let mut m = Map::new();
        loop {
            self.leer();
            match self.b.get(self.i) {
                Some(b'}') => {
                    self.i += 1;
                    return (Value::Object(m), true);
                }
                Some(b',') => self.i += 1,
                Some(b'"') => {}
                _ => return (Value::Object(m), false),
            }
            self.leer();
            let Some(k) = self.text() else {
                return (Value::Object(m), false);
            };
            self.leer();
            if self.b.get(self.i) != Some(&b':') {
                return (Value::Object(m), false);
            }
            self.i += 1;
            match self.wert() {
                Some((v, true)) => {
                    m.insert(k, v);
                }
                Some((v, false)) => {
                    self.offen.push(k.clone());
                    m.insert(k, v);
                    return (Value::Object(m), false);
                }
                None => return (Value::Object(m), false),
            }
        }
    }

    fn liste(&mut self) -> (Value, bool) {
        let mut l = Vec::new();
        loop {
            self.leer();
            match self.b.get(self.i) {
                Some(b']') => {
                    self.i += 1;
                    return (Value::Array(l), true);
                }
                Some(b',') => self.i += 1,
                _ => {}
            }
            match self.wert() {
                Some((v, true)) => l.push(v),
                _ => return (Value::Array(l), false),
            }
        }
    }

    /// A string to its closing quote, decoded by serde.
    fn text(&mut self) -> Option<String> {
        let start = self.i;
        if self.b.get(start) != Some(&b'"') {
            return None;
        }
        let mut j = start + 1;
        loop {
            match *self.b.get(j)? {
                b'\\' => j += 2,
                b'"' => break,
                _ => j += 1,
            }
        }
        self.i = j + 1;
        serde_json::from_slice(&self.b[start..=j]).ok()
    }

    /// A number, `true`, `false` or `null`; complete only once something follows it.
    fn einfach(&mut self) -> Option<Value> {
        let start = self.i;
        let ende = self.b[start..]
            .iter()
            .position(|c| matches!(c, b',' | b']' | b'}') || c.is_ascii_whitespace())?;
        self.i = start + ende;
        serde_json::from_slice(&self.b[start..self.i]).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const AUFRUF: &str = r#"{"block": {"art": "rechnen", "thema": "Gauß", "schritte": [
        {"kachel": 1, "teil": "start", "satz": "Wir starten bei Gauß."},
        {"kachel": 2, "teil": "ergebnis", "satz": "Auf der Kugel ist E gleich.",
         "zeiger": [{"art": "kreis", "stelle": {"kachel": 1}}]}]},
      "elemente": [{"art": "formel", "formel": "$E$", "herkunft": "hergeleitet"},
        {"art": "pfad", "b": 20, "h": 20, "d": "M 0 0 L 100 100"},
        {"art": "text", "text": "Kugel", "an": 2},
        {"art": "text", "text": "danach"}]}"#;

    /// Every prefix of the call: the steps that play are a prefix of the real ones, with the
    /// tiles they name, and nothing cut off.
    #[test]
    fn a_step_plays_once_it_and_its_tiles_are_written() {
        let mut gesehen = Vec::new();
        for n in 0..=AUFRUF.len() {
            let Some(teil) = AUFRUF.get(..n) else {
                continue;
            };
            let Some(v) = vorab(teil) else { continue };
            let schritte = v["block"]["schritte"].as_array().unwrap();
            let elemente = v["elemente"].as_array().unwrap();
            assert_eq!(v["block"]["art"], FREI);
            assert!(schritte.iter().all(|s| s.get("teil").is_none()));
            assert_eq!(v["block"]["thema"], "Gauß");
            gesehen.push((schritte.len(), elemente.len()));
        }
        // The first step waits for its tile; the second also for the label of its drawing.
        assert_eq!(gesehen.first(), Some(&(1, 1)), "{gesehen:?}");
        assert!(gesehen.contains(&(2, 3)), "{gesehen:?}");
        assert!(gesehen.iter().all(|g| [(1, 1), (2, 3)].contains(g)));
        // Complete, the call runs as it is.
        assert_eq!(vorab(AUFRUF), None);
    }

    #[test]
    fn first_step_plays_before_the_rest_of_the_tiles_and_steps() {
        let start = r#"{"neues_whiteboard": true, "block": {"thema": "Differenzen", "art": "frei", "schritte": [{"kachel": 1, "satz": "Erst a."}]}, "elemente": ["#;
        let tile = r#"{"art": "text", "text": "a"}"#;
        assert_eq!(vorab(start), None);
        assert_eq!(vorab(&format!("{start}{}", &tile[..tile.len() - 1])), None);
        let prefix = format!("{start}{tile}");
        let first = json!({"kachel": 1, "satz": "Erst a."});
        let preview = vorab(&prefix).unwrap();
        assert_eq!(preview["neues_whiteboard"], true);
        assert_eq!(preview["block"]["thema"], "Differenzen");
        assert_eq!(preview["block"]["schritte"], json!([first]));
        assert_eq!(preview["elemente"], json!([{"art": "text", "text": "a"}]));
        let rest = r#", {"art": "text", "text": "b"}], "weitere_schritte": [{"kachel": 2, "satz": "Dann b."}"#;
        let with_second = format!("{prefix}{rest}");
        assert_eq!(
            vorab(&with_second).unwrap()["block"]["schritte"],
            json!([first, {"kachel": 2, "satz": "Dann b."}])
        );
        assert_eq!(vorab(&format!("{with_second}]}}")), None);
    }

    #[test]
    fn a_call_that_changes_what_lies_or_has_no_step_yet_waits() {
        let teil = r#"{"aendere": [], "block": {"schritte": [{"kachel": "01M86QDGKQF4RREN9RMBW3733V"}, {"ka"#;
        assert_eq!(vorab(teil), None);
        assert_eq!(
            vorab(r#"{"block": {"schritte": [{"kachel": 1, "satz": "Hal"#),
            None
        );
        assert_eq!(
            vorab(r#"{"elemente": [{"art": "text", "text": "a"}], "bl"#),
            None
        );
        // A tile that lies already plays at once; a number cut off waits.
        let da =
            r#"{"block": {"schritte": [{"kachel": "01M86QDGKQF4RREN9RMBW3733V"}, {"kachel": 1"#;
        let v = vorab(da).unwrap();
        assert_eq!(
            v["block"]["schritte"],
            json!([{"kachel": "01M86QDGKQF4RREN9RMBW3733V"}])
        );
    }

    #[test]
    fn a_wrong_step_never_plays_ahead() {
        let teil = r#"{"block": {"art": "zusammenfassen", "schritte": [
            {"kachel": 1, "satz": "Erst das."},
            {"kachel": 2, "teil": "falsch", "satz": "Eigene Falle."},
            {"kachel": 3, "satz": "Danach."}]},
          "elemente": [{"art": "text", "text": "a"}, {"art": "text", "text": "b"},
            {"art": "text", "text": "c"}, {"art": "te"#;
        let v = vorab(teil).unwrap();
        assert_eq!(
            v["block"]["schritte"],
            json!([{"kachel": 1, "satz": "Erst das."}])
        );
    }

    #[test]
    fn the_reader_keeps_what_is_complete_and_decodes_strings() {
        let mut l = Leser {
            b: br#"{"a": "x\"y\u00e4", "b": [1, 2.5, tru"#,
            i: 0,
            tiefe: 0,
            offen: Vec::new(),
        };
        assert_eq!(
            l.wert(),
            Some((json!({"a": "x\"yä", "b": [1, 2.5]}), false))
        );
        let mut l = Leser {
            b: br#"[{"a": 1}, {"b": 2"#,
            i: 0,
            tiefe: 0,
            offen: Vec::new(),
        };
        assert_eq!(l.wert(), Some((json!([{"a": 1}]), false)));
    }

    #[test]
    fn deeply_nested_json_stops_at_max_depth_without_stack_overflow() {
        let tief_liste = format!("{}1{}", "[".repeat(512), "]".repeat(512));
        let mut l = Leser {
            b: tief_liste.as_bytes(),
            i: 0,
            tiefe: 0,
            offen: Vec::new(),
        };
        let res = l.wert();
        assert!(matches!(res, Some((Value::Array(_), false))));

        let tief_obj = format!("{}{}", r#"{"a":"#.repeat(512), "}".repeat(512));
        assert_eq!(vorab(&tief_obj), None);
    }
}
