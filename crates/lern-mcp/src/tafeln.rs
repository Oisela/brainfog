//! Tafeln (BUEHNE-6) over the bridge: write a new one (a page or a template with data) and show
//! it at once, show an old one again, list them with the templates. Every rule of a tafel lives
//! in `lern_core::tafeln`; this guards the write like every other write tool (release, lock,
//! trail) and shapes JSON.

use chrono::{DateTime, FixedOffset};
use lern_core::bretter;
use lern_core::bruecke::{self, SpurNeu};
use lern_core::buehne;
use lern_core::tafeln::{self, Aenderung, Quelle};
use lern_core::Vault;
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn fehler(e: lern_core::Error) -> String {
    format!("Fehler: {e}")
}

const FALSCH: &str = "Fehler: Entweder nur `id` (eine vorhandene Tafel wieder zeigen), oder `id` mit `html`, `anhaengen`, `ersetze` oder `vorlage` und `daten` (die Tafel fortschreiben, `titel` optional), oder `titel` mit `html` (neue freie Seite), oder `titel` mit `vorlage` und `daten` (neu aus einer Vorlage).";

/// Returned when `zeige_tafel` is called while a free whiteboard is open (Karte 3453).
pub(crate) const TAFEL_AUF_WHITEBOARD: &str = "Fehler: Du bist auf einem offenen Whiteboard — nutze `zeige_tafel` hier nicht, sondern lege Inhalte direkt als Whiteboard-Kachel (`brett_block` oder `brett_lege`) aufs Brett.";

/// True when `brett_id` is a whiteboard rather than a structured exercise or lesson plan.
pub(crate) fn ist_freies_whiteboard(vault: &Vault, brett_id: &str) -> bool {
    !bretter::plan::ist_struktur_plan(vault, brett_id)
}

/// True when the fresh app stage state shows an open whiteboard (not an exercise/lesson sheet).
pub(crate) fn offenes_whiteboard(vault: &Vault, jetzt: DateTime<FixedOffset>) -> bool {
    let Some(z) = buehne::zustand_frisch(vault, jetzt) else {
        return false;
    };
    let brett_befehl = |b: &Option<buehne::Befehl>| match b {
        Some(buehne::Befehl::Brett { brett, .. }) => Some(brett.as_str()),
        _ => None,
    };
    let id = brett_befehl(&z.buehne)
        .or_else(|| z.links.as_ref().and_then(|l| brett_befehl(&l.buehne)))
        .or_else(|| z.brett.as_ref().map(|b| b.id.as_str()))
        .or_else(|| {
            z.links
                .as_ref()
                .and_then(|l| l.brett.as_ref().map(|b| b.id.as_str()))
        });
    id.is_some_and(|id| ist_freies_whiteboard(vault, id))
}

/// What `zeige_tafel` is asked to do, as the client sent it.
#[derive(Debug, Default)]
pub struct TafelWunsch<'a> {
    pub id: Option<&'a str>,
    pub titel: Option<&'a str>,
    pub html: Option<&'a str>,
    pub vorlage: Option<&'a str>,
    pub daten: Option<&'a Value>,
    /// With `id`: HTML to put behind the markup of the tafel.
    pub anhaengen: Option<&'a str>,
    /// With `id`: a passage of its markup (`alt`) and what takes its place (`neu`).
    pub ersetze: Option<(&'a str, &'a str)>,
    pub thema: Option<&'a str>,
    pub knoten: &'a [String],
    /// The side of the tutor window (BUEHNE-10).
    pub spalte: Option<buehne::Spalte>,
}

impl Werkzeuge {
    /// `id` alone shows a tafel of the vault again; `id` with a new page, new data, `anhaengen`
    /// or `ersetze` carries it on as its next version; `titel` with `html` or with `vorlage`
    /// and `daten` writes a new one and shows it.
    pub fn zeige_tafel(&self, t: &TafelWunsch, w: &Wunsch) -> ToolResult {
        // Clients that type `daten` as `any` send the object as JSON text (test 10. 11.).
        let geparst = match t.daten {
            Some(Value::String(text)) => Some(serde_json::from_str::<Value>(text).map_err(|e| {
                format!("Fehler: `daten` kam als Text, ist aber kein JSON ({e}). Ein JSON-Objekt passend zum `schema` der Vorlage schicken.")
            })?),
            _ => None,
        };
        let daten = geparst.as_ref().or(t.daten);
        let aenderung = match (t.html, t.vorlage, daten, t.anhaengen, t.ersetze) {
            (Some(h), None, None, None, None) => Some(Aenderung::Neu(Quelle::Html(h))),
            (None, Some(key), Some(daten), None, None) => {
                Some(Aenderung::Neu(Quelle::Vorlage { key, daten }))
            }
            (None, None, None, Some(f), None) => Some(Aenderung::Anhaengen(f)),
            (None, None, None, None, Some((alt, neu))) => Some(Aenderung::Ersetzen { alt, neu }),
            (None, None, None, None, None) => None,
            _ => return Err(FALSCH.into()),
        };
        let (id, titel, quelle) = match (t.id, t.titel, aenderung) {
            (Some(id), None, None) => return self.zeige(buehne::tafel(&self.vault, id), t.spalte),
            (Some(id), titel, Some(a)) => (Some(id), titel, a),
            (None, Some(titel), Some(Aenderung::Neu(q))) => (None, Some(titel), Aenderung::Neu(q)),
            _ => return Err(FALSCH.into()),
        };
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let (neu, aktion) = match (id, quelle) {
            (Some(id), a) => (
                tafeln::fortschreiben(
                    &self.vault,
                    id,
                    titel,
                    t.thema,
                    (!t.knoten.is_empty()).then_some(t.knoten),
                    a,
                    jetzt,
                )
                .map_err(fehler)?,
                "fortschreiben",
            ),
            (None, Aenderung::Neu(q)) => (
                tafeln::neu(
                    &self.vault,
                    titel.unwrap_or_default(),
                    q,
                    t.thema,
                    t.knoten,
                    jetzt,
                )
                .map_err(fehler)?,
                "neu",
            ),
            (None, _) => return Err(FALSCH.into()),
        };
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "tafel": neu.tafel }));
        }
        let _sperre = self.sperre(w)?;
        // The trail comes first, as for a session entry: a line without its tafel only says that
        // writing was tried, a tafel without its line would be a write nobody can trace.
        let spur = SpurNeu {
            werkzeug: "zeige_tafel".into(),
            aktion: aktion.into(),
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
        assert_eq!(
            keys,
            vec!["funktion", "herleitung", "skizze", "whiteboard", "zeiger"]
        );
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
    fn a_tafel_is_carried_on_with_the_same_id_and_shown_again() {
        let (_d, w) = beispiel();
        let id = json(
            &w.zeige_tafel(&neu("<p>eins</p>"), &Wunsch::default())
                .unwrap(),
        )["tafel"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        let weiter =
            |t: TafelWunsch| w.zeige_tafel(&TafelWunsch { id: Some(&id), ..t }, &Wunsch::default());

        let out = json(
            &weiter(TafelWunsch {
                anhaengen: Some("<p>zwei</p>"),
                ..TafelWunsch::default()
            })
            .unwrap(),
        );
        assert_eq!(
            (
                out["tafel"]["id"].as_str(),
                out["tafel"]["fassung"].as_u64()
            ),
            (Some(id.as_str()), Some(2))
        );
        assert_eq!(
            out["gesendet"]["tafel"],
            id.as_str(),
            "the app is sent to the same tafel"
        );
        let out = json(
            &weiter(TafelWunsch {
                ersetze: Some(("<p>eins</p>", "<p>1</p>")),
                titel: Some("Neu benannt"),
                ..TafelWunsch::default()
            })
            .unwrap(),
        );
        assert_eq!(
            (
                out["tafel"]["fassung"].as_u64(),
                out["tafel"]["titel"].as_str()
            ),
            (Some(3), Some("Neu benannt"))
        );
        let html = tafeln::lesen(&w.vault, &id).unwrap().html;
        assert!(
            html.contains("<p>1</p>") && html.contains("<p>zwei</p>"),
            "{html}"
        );

        // Topic and nodes asked for while carrying on are taken, not dropped.
        let knoten = [KNOTEN.to_string()];
        let out = json(
            &weiter(TafelWunsch {
                anhaengen: Some("<p>drei</p>"),
                thema: Some(THEMA),
                knoten: &knoten,
                ..TafelWunsch::default()
            })
            .unwrap(),
        );
        assert_eq!(out["tafel"]["thema"], THEMA);
        assert_eq!(out["tafel"]["knoten"], serde_json::json!([KNOTEN]));
        assert_eq!(out["tafel"]["fassung"], 4);

        // One tafel, the newest version in the list; the trail says what was done.
        let liste = json(&w.tafeln(None).unwrap());
        assert_eq!(liste["tafeln"].as_array().unwrap().len(), 1);
        assert_eq!(liste["tafeln"][0]["fassung"], 4);
        let spur = json(&w.schreibspur(None).unwrap());
        assert!(spur["spur"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["aktion"] == "fortschreiben"));

        // A dry run writes nothing; a refused page leaves the tafel as it was.
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let probe = json(
            &w.zeige_tafel(
                &TafelWunsch {
                    id: Some(&id),
                    html: Some("<p>x</p>"),
                    ..TafelWunsch::default()
                },
                &trocken,
            )
            .unwrap(),
        );
        assert_eq!(probe["tafel"]["fassung"], 5);
        let e = weiter(TafelWunsch {
            html: Some("<script>fetch('/x')</script>"),
            ..TafelWunsch::default()
        })
        .unwrap_err();
        assert!(e.contains("`fetch`"), "{e}");
        assert_eq!(tafeln::lesen(&w.vault, &id).unwrap().tafel.fassung, 4);
        // Two ways at once are no request.
        let e = weiter(TafelWunsch {
            html: Some("<p>x</p>"),
            anhaengen: Some("<p>y</p>"),
            ..TafelWunsch::default()
        })
        .unwrap_err();
        assert!(e.contains("Entweder nur `id`"), "{e}");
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
                anhaengen: Some("<p>y</p>"),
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
