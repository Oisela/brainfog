//! Tafeln (BUEHNE-6) over the bridge: write a new one (a page or a template with data) and show
//! it at once, show an old one again, list them with the templates. Every rule of a tafel lives
//! in `lern_core::tafeln`; this guards the write like every other write tool (release, lock,
//! trail) and shapes JSON.

use lern_core::bruecke::{self, SpurNeu};
use lern_core::buehne;
use lern_core::tafeln::{self, Quelle};
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn fehler(e: lern_core::Error) -> String {
    format!("Fehler: {e}")
}

/// What `zeige_tafel` is asked to do, as the client sent it.
#[derive(Debug, Default)]
pub struct TafelWunsch<'a> {
    pub id: Option<&'a str>,
    pub titel: Option<&'a str>,
    pub html: Option<&'a str>,
    pub vorlage: Option<&'a str>,
    pub daten: Option<&'a Value>,
    pub thema: Option<&'a str>,
    pub knoten: &'a [String],
    /// The side of the tutor window (BUEHNE-10).
    pub spalte: Option<buehne::Spalte>,
}

impl Werkzeuge {
    /// `id` shows a tafel of the vault again; `titel` with `html` or with `vorlage` and `daten`
    /// writes a new one and shows it.
    pub fn zeige_tafel(&self, t: &TafelWunsch, w: &Wunsch) -> ToolResult {
        // Clients that type `daten` as `any` send the object as JSON text (test 10. 11.).
        let geparst = match t.daten {
            Some(Value::String(text)) => Some(serde_json::from_str::<Value>(text).map_err(|e| {
                format!("Fehler: `daten` kam als Text, ist aber kein JSON ({e}). Ein JSON-Objekt passend zum `schema` der Vorlage schicken.")
            })?),
            _ => None,
        };
        let daten = geparst.as_ref().or(t.daten);
        let (titel, quelle) = match (t.id, t.titel, t.html, t.vorlage, daten) {
            (Some(id), None, None, None, None) => {
                return self.zeige(buehne::tafel(&self.vault, id), t.spalte)
            }
            (None, Some(titel), Some(html), None, None) => (titel, Quelle::Html(html)),
            (None, Some(titel), None, Some(key), Some(daten)) => {
                (titel, Quelle::Vorlage { key, daten })
            }
            _ => {
                return Err("Fehler: Entweder nur `id` (eine vorhandene Tafel wieder zeigen), oder `titel` mit `html` (freie Seite), oder `titel` mit `vorlage` und `daten` (aus einer Vorlage).".into())
            }
        };
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let neu =
            tafeln::neu(&self.vault, titel, quelle, t.thema, t.knoten, jetzt).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "tafel": neu.tafel }));
        }
        let _sperre = self.sperre(w)?;
        // The trail comes first, as for a session entry: a line without its tafel only says that
        // writing was tried, a tafel without its line would be a write nobody can trace.
        let spur = SpurNeu {
            werkzeug: "zeige_tafel".into(),
            aktion: "neu".into(),
            pfad: format!("{}/", neu.tafel.ordner),
            id: Some(neu.tafel.id.clone()),
            stand: Some(bruecke::stand(&neu.bytes())),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts gespeichert."))?;
        let tafel = tafeln::schreiben(&self.vault, &neu).map_err(fehler)?;
        // The answer of every stage command, with what was saved on top.
        let gezeigt = self.zeige(buehne::tafel(&self.vault, &tafel.id), t.spalte)?;
        let mut aus: Value = serde_json::from_str(&gezeigt).map_err(|e| format!("Fehler: {e}"))?;
        aus["gespeichert"] = json!(true);
        aus["tafel"] = json!(tafel);
        pretty(&aus)
    }

    pub fn tafeln(&self, thema: Option<&str>) -> ToolResult {
        let tafeln = tafeln::liste(&self.vault, thema).map_err(fehler)?;
        let vorlagen = tafeln::vorlagen(&self.vault).map_err(fehler)?;
        pretty(&json!({ "tafeln": tafeln, "vorlagen": vorlagen }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json, schreibe, KNOTEN, THEMA};

    const SEITE: &str = "<p>$d \\sin\\theta = m\\lambda$</p><input id=\"m\" type=\"range\"><script>document.getElementById(\"m\").addEventListener(\"input\", () => {})</script>";

    fn neu(html: &str) -> TafelWunsch<'_> {
        TafelWunsch {
            titel: Some("Gitter"),
            html: Some(html),
            ..TafelWunsch::default()
        }
    }

    fn wieder(id: &str) -> TafelWunsch<'_> {
        TafelWunsch {
            id: Some(id),
            ..TafelWunsch::default()
        }
    }

    #[test]
    fn a_new_tafel_is_saved_traced_and_shown() {
        let (_d, w) = beispiel();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let probe = json(&w.zeige_tafel(&neu(SEITE), &trocken).unwrap());
        assert_eq!(probe["gespeichert"], false);
        assert!(tafeln::liste(&w.vault, None).unwrap().is_empty());
        assert!(buehne::befehle_nach(&w.vault, None).unwrap().is_empty());

        let knoten = [KNOTEN.to_string()];
        let mit = TafelWunsch {
            thema: Some(THEMA),
            knoten: &knoten,
            ..neu(SEITE)
        };
        let out = json(&w.zeige_tafel(&mit, &Wunsch::default()).unwrap());
        assert_eq!(out["gespeichert"], true);
        let id = out["tafel"]["id"].as_str().unwrap().to_string();
        assert_eq!(
            out["gesendet"],
            serde_json::json!({"art": "tafel", "tafel": id, "titel": "Gitter"})
        );
        assert_eq!(buehne::befehle_nach(&w.vault, None).unwrap().len(), 1);
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "zeige_tafel");
        assert_eq!(spur["spur"][0]["id"], id.as_str());

        let liste = json(&w.tafeln(Some(THEMA)).unwrap());
        assert_eq!(liste["tafeln"][0]["id"], id.as_str());
        assert_eq!(liste["tafeln"][0]["knoten"], serde_json::json!([KNOTEN]));
        let keys: Vec<_> = liste["vorlagen"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["key"].as_str().unwrap())
            .collect();
        assert_eq!(keys, vec!["funktion", "herleitung", "whiteboard", "zeiger"]);
        assert_eq!(
            json(&w.tafeln(Some(KNOTEN)).unwrap())["tafeln"],
            serde_json::json!([])
        );

        // Shown again by its ID, without writing.
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        let nochmal = json(&w.zeige_tafel(&wieder(&id), &Wunsch::default()).unwrap());
        assert_eq!(nochmal["gesendet"]["tafel"], id.as_str());
        assert_eq!(buehne::befehle_nach(&w.vault, None).unwrap().len(), 2);
    }

    #[test]
    fn a_template_takes_data_checked_by_its_schema() {
        let (d, w) = beispiel();
        // A small synthetic template; the real ones come with VORLAGEN-3.
        schreibe(
            d.path(),
            "vorlagen/werte/vorlage.html",
            "<p id=\"w\"></p><script>document.getElementById(\"w\").textContent = window.__TAFEL_DATEN__.wert;</script>",
        );
        schreibe(
            d.path(),
            "vorlagen/werte/schema.json",
            r#"{"additionalProperties": false, "properties": {"wert": {"examples": [9.81], "type": "number"}}, "required": ["wert"], "type": "object"}"#,
        );
        let gut = serde_json::json!({"wert": 9.81});
        let schlecht = serde_json::json!({"wert": "neun"});
        let mit = |daten| TafelWunsch {
            titel: Some("g"),
            vorlage: Some("werte"),
            daten: Some(daten),
            ..TafelWunsch::default()
        };
        let e = w
            .zeige_tafel(&mit(&schlecht), &Wunsch::default())
            .unwrap_err();
        assert!(
            e.contains("`daten.wert`: erwartet eine Zahl, gefunden Text \"neun\". Beispiel: 9.81"),
            "{e}"
        );
        assert!(tafeln::liste(&w.vault, None).unwrap().is_empty());

        let out = json(&w.zeige_tafel(&mit(&gut), &Wunsch::default()).unwrap());
        assert_eq!(out["tafel"]["vorlage"], "werte");
        let liste = json(&w.tafeln(None).unwrap());
        let werte = liste["vorlagen"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["key"] == "werte")
            .unwrap();
        assert_eq!(werte["schema"]["required"], serde_json::json!(["wert"]));
        let id = out["tafel"]["id"].as_str().unwrap();
        assert_eq!(
            tafeln::lesen(&w.vault, id).unwrap().daten,
            Some(gut.clone())
        );

        // The same data as JSON text, as a client typing `daten` as `any` sends it (10. 11.).
        let als_text = serde_json::Value::String(gut.to_string());
        let out = json(&w.zeige_tafel(&mit(&als_text), &Wunsch::default()).unwrap());
        let id = out["tafel"]["id"].as_str().unwrap();
        assert_eq!(
            tafeln::lesen(&w.vault, id).unwrap().daten,
            Some(gut.clone())
        );
        let kaputt = serde_json::Value::String("{wert: 9.81".into());
        let e = w
            .zeige_tafel(&mit(&kaputt), &Wunsch::default())
            .unwrap_err();
        assert!(
            e.contains("`daten` kam als Text, ist aber kein JSON"),
            "{e}"
        );
    }

    #[test]
    fn writing_needs_the_release_and_a_refused_page_leaves_nothing() {
        let (_d, w) = beispiel();
        let schreib = |html: &str| w.zeige_tafel(&neu(html), &Wunsch::default());
        let e = schreib("<script src=\"https://cdn.x/katex.js\"></script>").unwrap_err();
        assert!(e.starts_with("Fehler: `<script src"), "{e}");
        let e = schreib("<script>fetch('/x')</script>").unwrap_err();
        assert!(
            e.contains("`fetch` (Netzwerk) ist im abgeschotteten Rahmen gesperrt"),
            "{e}"
        );

        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        let e = schreib("<p>x</p>").unwrap_err();
        assert!(e.contains("Schreiben über die Brücke ist aus"), "{e}");
        assert!(tafeln::liste(&w.vault, None).unwrap().is_empty());
        assert!(buehne::befehle_nach(&w.vault, None).unwrap().is_empty());
        assert!(json(&w.schreibspur(None).unwrap())["spur"]
            .as_array()
            .unwrap()
            .is_empty());

        for falsch in [
            TafelWunsch {
                id: Some("x"),
                ..neu("<p>x</p>")
            },
            TafelWunsch {
                vorlage: Some("werte"),
                ..neu("<p>x</p>")
            },
            TafelWunsch {
                titel: Some("T"),
                ..TafelWunsch::default()
            },
        ] {
            let e = w.zeige_tafel(&falsch, &Wunsch::default()).unwrap_err();
            assert!(e.contains("Entweder nur `id`"), "{falsch:?}: {e}");
        }
        let fehlt = w
            .zeige_tafel(&wieder(THEMA), &Wunsch::default())
            .unwrap_err();
        assert!(fehlt.contains("Keine Tafel"), "{fehlt}");
    }

    #[test]
    fn each_vorlage_can_be_shown_via_zeige_tafel() {
        let (_d, w) = beispiel();
        let faelle = [
            (
                "funktion",
                serde_json::json!({
                    "funktionen": [{"ausdruck": "sin(x)"}],
                    "regler": [{"name": "a", "min": 0, "max": 1, "wert": 0.5}]
                }),
            ),
            (
                "zeiger",
                serde_json::json!({
                    "modus": "kette",
                    "zeiger": [{"name": "E", "betrag": 1.0, "winkel_grad": 45.0}]
                }),
            ),
            (
                "herleitung",
                serde_json::json!({
                    "schritte": [{"formel": "$E = mc^2$"}]
                }),
            ),
            ("whiteboard", whiteboard_beispiel()),
        ];

        for (vorlage, daten) in faelle {
            let req = TafelWunsch {
                titel: Some("Test"),
                vorlage: Some(vorlage),
                daten: Some(&daten),
                ..TafelWunsch::default()
            };
            let res = json(&w.zeige_tafel(&req, &Wunsch::default()).unwrap());
            assert_eq!(res["gespeichert"], true);
            assert_eq!(res["tafel"]["vorlage"], vorlage);
            let id = res["tafel"]["id"].as_str().unwrap();
            let inhalt = tafeln::lesen(&w.vault, id).unwrap();
            assert_eq!(inhalt.daten, Some(daten));
        }
    }

    /// The example of the whiteboard's schema, as `zeige_tafel` would get it.
    fn whiteboard_beispiel() -> serde_json::Value {
        let pfad = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../docs/beispiel/vault/vorlagen/whiteboard/schema.json"
        );
        let schema: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(pfad).unwrap()).unwrap();
        schema["examples"][0].clone()
    }
}
