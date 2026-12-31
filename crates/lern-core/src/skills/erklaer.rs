//! Building the sections of a prepared lesson (0.8.9, H4): the Erklärkachel with its probe, the
//! script with questions and formulas, and the templates to start from. The rules are the core's
//! (`crate::erklaer`, `docs/format/erklaerkachel.md`); the schemas only say them to the model.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};
use crate::bretter::MAX_SATZ;
use crate::erklaer::bibliothek::BIBLIOTHEK;
use crate::erklaer::vorlagen::VORLAGEN;
use crate::erklaer::{MAX_BEFEHLE, MAX_DREHBUCH, MAX_FORMELN, MAX_FRAGEN, MAX_NAME};

fn plan() -> Value {
    json!({"type": "string", "description": "Kennung der Vorbereitung, wörtlich aus dem Auftrag"})
}

fn name(was: &str) -> Value {
    json!({"type": "string", "maxLength": MAX_NAME,
           "description": format!("{was}, ein Name aus der Probe der Kachel")})
}

fn schema_erklaer_vorlagen() -> Value {
    let keys: Vec<&str> = VORLAGEN
        .iter()
        .map(|v| v.key)
        .chain(BIBLIOTHEK.iter().map(|k| k.key))
        .collect();
    json!({
        "type": "object",
        "properties": {
            "key": {"type": "string", "enum": keys,
                "description": "mit `key` kommt die ganze Seite dieser Vorlage oder dieser Kachel der Bibliothek, ohne nur die Listen"},
        },
    })
}

fn schema_erklaer_bauen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "plan": plan(),
            "titel": {"type": "string", "description": "Titel der Kachel; beim Berichtigen nach Befunden derselbe"},
            "html": {"type": "string", "description": "die ganze Seite auf dem Grundgerüst `Erklaer`: Markup mit `data-schritt` und `data-teil`, Inline-Skript mit `Erklaer.bei`, `Erklaer.regler`, `Erklaer.jedesBild`; aus einer Vorlage oder frei. Kein Netz, jede Schleife mit `{ }`"},
            "breite": {"type": "integer", "minimum": 1, "description": "geplante Breite in px, sonst 960"},
            "hoehe": {"type": "integer", "minimum": 1, "description": "geplante Höhe in px, sonst 540"},
            "trocken": trocken(),
        },
        "required": ["plan", "titel", "html"],
    })
}

fn befehl() -> Value {
    json!({
        "type": "object",
        "description": "genau eines der vier Felder",
        "properties": {
            "schritt": {"type": "integer", "minimum": 0, "description": "Sprung nach diesem Schritt der Kachel"},
            "zeige": {"type": "object", "description": "Zeichen über der Kachel auf einen Teil, der im laufenden Schritt schon zu sehen ist",
                "properties": {
                    "art": {"type": "string", "enum": ["zeiger", "kreis", "pfeil", "farbe", "streichen"],
                        "description": "`pfeil` geht von `teil` nach `nach`"},
                    "teil": name("der Teil"),
                    "nach": name("nur und immer beim `pfeil`: der Teil, auf den er zeigt"),
                },
                "required": ["art", "teil"]},
            "regler": {"type": "object", "description": "stellt einen Regler (nur in Ich-Form, nie zugleich mit Aufforderung wie „Stell auf …“)",
                "properties": {
                    "name": name("der Regler"),
                    "wert": {"type": "number", "description": "im Bereich des Reglers (`von` bis `bis` der Probe)"},
                },
                "required": ["name", "wert"]},
            "weg": {"type": "boolean", "description": "`true`: alle Zeichen weg"},
        },
    })
}

fn schema_drehbuch_schreiben() -> Value {
    let befehl = befehl();
    json!({
        "type": "object",
        "properties": {
            "plan": plan(),
            "punkt": {"type": "integer", "minimum": 0, "description": "Nummer des Schritts im Plan ab 0 (Schritt 1 ist 0)"},
            "tafel": {"type": "string", "description": "ID der Kachel, wie `erklaer_bauen` sie zurückgab"},
            "drehbuch": {"type": "array", "minItems": 1, "maxItems": MAX_DREHBUCH,
                "description": "je Schritt der Lektion der Satz und die Befehle an die Kachel, in ihrer Reihenfolge",
                "items": {"type": "object", "properties": {
                    "satz": {"type": "string", "maxLength": MAX_SATZ,
                        "description": "der Satz, den du sagst: eine Zeile, Formeln in `$…$`"},
                    "befehle": {"type": "array", "maxItems": MAX_BEFEHLE, "items": befehl,
                        "description": "was die Kachel zu diesem Satz tut; darf fehlen"},
                }, "required": ["satz"]}},
            "fragen": {"type": "array", "maxItems": MAX_FRAGEN,
                "description": "die Fragen des Abschnitts, fertig geschrieben; ohne Frage ist er nicht bereit",
                "items": {"type": "object", "properties": {
                    "text": {"type": "string", "description": "die Frage"},
                    "optionen": {"type": "array", "minItems": 2, "maxItems": 5,
                        "description": "die Antworten zur Wahl",
                        "items": {"type": "object", "properties": {
                            "text": {"type": "string", "description": "die Antwort"},
                            "erklaerung": {"type": "string", "description": "die Rückmeldung zu dieser Antwort"},
                        }, "required": ["text"]}},
                    "richtig": {"type": "array", "items": {"type": "integer"},
                        "description": "`[n]`: die Nummer der richtigen Antwort ab 0"},
                    "nachhaken": {"type": "string", "description": "nach richtiger Antwort: „Bist du sicher? Was wäre, wenn …“"},
                    "kleiner": {"type": "object", "description": "kleinere Frage für „Weiß ich nicht“: `text`, `optionen`, `richtig` wie oben"},
                }, "required": ["text", "optionen", "richtig"]}},
            "formeln": {"type": "array", "maxItems": MAX_FORMELN, "items": {"type": "string"},
                "description": "jede Formel, die im Abschnitt vorkommt, je eine Zeile ganz in `$…$`"},
            "trocken": trocken(),
        },
        "required": ["plan", "punkt", "tafel", "drehbuch", "fragen"],
    })
}

fn schema_erklaer_befehl() -> Value {
    json!({
        "type": "object",
        "properties": {
            "plan": {"type": "string", "description": "Kennung der Lektion, wörtlich aus der Zwischenfrage"},
            "punkt": {"type": "integer", "minimum": 0, "description": "`punkt` wörtlich aus der Zwischenfrage"},
            "zeile": {"type": "integer", "minimum": 0, "description": "`zeile` wörtlich aus der Zwischenfrage"},
            "befehle": {"type": "array", "minItems": 1, "maxItems": MAX_BEFEHLE, "items": befehl(),
                "description": "was die gezeigte Kachel jetzt tut, in dieser Reihenfolge"},
            "trocken": trocken(),
        },
        "required": ["plan", "punkt", "zeile", "befehle"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "erklaer_vorlagen",
        klasse: Klasse::Lesen,
        beschreibung: "Die Vorlagen der Erklärkachel (Grundgerüst, Achsen mit Funktion, \
                       Strahlengang, Feldlinien, Vektoren, 3D) und die Bibliothek fertiger \
                       Kacheln zu einzelnen Themen. Ohne `key` beide Listen mit je einer Zeile, \
                       mit `key` die ganze Seite einer Vorlage oder einer Kachel der Bibliothek. \
                       Passt eine fertige Kachel, schick sie unverändert oder angepasst mit \
                       `erklaer_bauen`; sonst nimm eine Vorlage und ändere frei. Beim Vorbereiten \
                       einer Lektion stehen die Vorlagen ganz und die Bibliothek als Liste schon \
                       im Auftrag.",
        schema: schema_erklaer_vorlagen,
    },
    Werkzeug {
        name: "erklaer_bauen",
        klasse: Klasse::Stunde,
        beschreibung: "NUR für große, dauerhafte Theorie-Kacheln/Abschnitte (nie für Kurzfragen \
                       oder spontane Nebenrechnungen — dafür `zeige_tafel`). Baut die Erklärkachel \
                       eines Abschnitts: schreibt die Seite als Tafel auf dem Grundgerüst, lässt \
                       die App sie unsichtbar zur Probe rendern und wartet höchstens 20 s darauf. \
                       Zurück kommen `tafel` (die ID für `drehbuch_schreiben`) und die Probe: \
                       `schritte`, `teile` (je `ab` welchem Schritt zu sehen), `regler` und \
                       `befunde`, wörtlich. Befunde berichtigen und mit demselben `titel` noch \
                       einmal schicken; je Kachel höchstens zwei Runden, dann bleibt der Abschnitt \
                       mit Befund stehen. `fachhinweise` blockiert nicht und verlangt keine neue \
                       Runde. Legt nichts aufs Brett.",
        schema: schema_erklaer_bauen,
    },
    Werkzeug {
        name: "drehbuch_schreiben",
        klasse: Klasse::Stunde,
        beschreibung: "Schreibt den Abschnitt zu einem Schritt des Plans: Kachel, Drehbuch, \
                       Fragen und Formeln; ein neuer zum selben `punkt` ersetzt den alten. Der \
                       Kern prüft jeden Befehl gegen die Probe der Kachel und lehnt mit allen \
                       Fehlern ab: Schritt, Teil und Regler muss es geben, ein Teil muss im \
                       laufenden Schritt schon zu sehen sein. Zurück kommt, ob der Abschnitt \
                       bereit ist und was noch fehlt.",
        schema: schema_drehbuch_schreiben,
    },
    Werkzeug {
        name: "erklaer_befehl",
        klasse: Klasse::Stunde,
        beschreibung: "Bei einer Zwischenfrage in der vorbereiteten Lektion: Befehle an die \
                       gezeigte Erklärkachel, die sofort wirken (`schritt`, `zeige`, `regler`, \
                       `weg`). `regler` nur bei Ich-Form-Demo — soll er selbst probieren, keinen `regler`-Befehl senden und warten. `plan`, `punkt` und `zeile` stehen in der Zwischenfrage. Der Kern \
                       prüft jeden Befehl gegen die Probe und den Schritt, auf dem die Kachel \
                       steht, und lehnt mit allen Fehlern ab. Nach seinem „Weiter“ geht das \
                       Drehbuch an derselben Stelle weiter.",
        schema: schema_erklaer_befehl,
    },
];

#[cfg(test)]
mod tests {
    use super::super::{waehle, werkzeug, werkzeuge_von, FREI};
    use super::*;
    use crate::erklaer::{
        Befehl, DrehbuchSchritt, Frage, FrageOption, ReglerWert, Zeige, ZeigeArt,
    };

    /// As for `brett_block` (Gesamtblick 0.6, 4): a field the core takes and the schema does not
    /// name is a field Gemini leaves out.
    #[test]
    fn the_script_schema_names_every_field_and_limit_the_core_takes() {
        let schema = werkzeug("drehbuch_schreiben").unwrap().def().schema;
        let schritt = &schema["properties"]["drehbuch"]["items"];
        let befehl = &schritt["properties"]["befehle"]["items"]["properties"];
        let voll = DrehbuchSchritt {
            satz: "Hier.".into(),
            befehle: vec![
                Befehl::Schritt(1),
                Befehl::Zeige(Zeige {
                    art: ZeigeArt::Pfeil,
                    teil: "q".into(),
                    nach: Some("ladung".into()),
                }),
                Befehl::Regler(ReglerWert {
                    name: "lambda".into(),
                    wert: 2.0,
                }),
                Befehl::Weg(true),
            ],
        };
        let frage = Frage {
            text: "Was?".into(),
            optionen: vec![FrageOption {
                text: "Das.".into(),
                erklaerung: Some("Weil.".into()),
            }],
            richtig: vec![0],
            nachhaken: Some("Sicher?".into()),
            kleiner: Some(Box::new(Frage {
                text: "Kleiner?".into(),
                optionen: Vec::new(),
                richtig: vec![0],
                nachhaken: None,
                kleiner: None,
            })),
        };
        let voll = serde_json::to_value(&voll).unwrap();
        let frage = serde_json::to_value(&frage).unwrap();
        let fragen = &schema["properties"]["fragen"]["items"];
        let mut paare = vec![
            (&voll, schritt),
            (&frage, fragen),
            (
                &frage["optionen"][0],
                &fragen["properties"]["optionen"]["items"],
            ),
        ];
        for b in voll["befehle"].as_array().unwrap() {
            let (k, innen) = b.as_object().unwrap().iter().next().unwrap();
            assert!(befehl.get(k).is_some(), "{k} fehlt");
            if innen.is_object() {
                paare.push((innen, &befehl[k]));
            }
        }
        for (wert, teil) in paare {
            for k in wert.as_object().unwrap().keys() {
                assert!(teil["properties"].get(k).is_some(), "{k} fehlt: {teil}");
            }
        }
        let arten = befehl["zeige"]["properties"]["art"]["enum"]
            .as_array()
            .unwrap();
        assert_eq!(arten.len(), 5);
        for a in arten {
            serde_json::from_value::<ZeigeArt>(a.clone()).unwrap();
        }
        let d = &schema["properties"]["drehbuch"];
        assert_eq!(d["maxItems"], MAX_DREHBUCH);
        assert_eq!(schritt["properties"]["satz"]["maxLength"], MAX_SATZ);
        assert_eq!(schritt["properties"]["befehle"]["maxItems"], MAX_BEFEHLE);
        assert_eq!(schema["properties"]["fragen"]["maxItems"], MAX_FRAGEN);
        assert_eq!(schema["properties"]["formeln"]["maxItems"], MAX_FORMELN);
        assert_eq!(befehl["zeige"]["properties"]["teil"]["maxLength"], MAX_NAME);
        let keys = werkzeug("erklaer_vorlagen").unwrap().def().schema["properties"]["key"]["enum"]
            .as_array()
            .unwrap()
            .clone();
        // A key the schema does not name is a page the model cannot ask for.
        assert_eq!(keys.len(), VORLAGEN.len() + BIBLIOTHEK.len());
        assert_eq!(keys[0], "geruest");
        assert_eq!(keys[VORLAGEN.len()], BIBLIOTHEK[0].key);
    }

    /// Abo and API take their tools from the skills of a free turn: only there the tutor of the
    /// preparation has them.
    #[test]
    fn the_skill_gives_every_free_turn_the_three_tools_and_says_how_a_section_is_built() {
        let skill = waehle(FREI)
            .into_iter()
            .find(|s| s.name == "erklaerung")
            .expect("erklaerung in FREI");
        assert_eq!(skill.version, 10);
        assert_eq!(
            skill.werkzeuge,
            [
                "erklaer_vorlagen",
                "erklaer_bauen",
                "drehbuch_schreiben",
                "erklaer_befehl"
            ]
        );
        let klassen: Vec<Klasse> = skill
            .werkzeuge
            .iter()
            .map(|n| werkzeug(n).unwrap().klasse)
            .collect();
        assert_eq!(
            klassen,
            [
                Klasse::Lesen,
                Klasse::Stunde,
                Klasse::Stunde,
                Klasse::Stunde
            ]
        );
        let reihe = [
            "Nur wenn der Auftrag",
            "`data-schritt`",
            "`data-teil`",
            "`erklaer_vorlagen`",
            "Symbol-Legende",
            "Vergleich",
            "`erklaer_bauen`",
            "Befunde",
            "demselben `titel`",
            "`drehbuch_schreiben`",
            "nur mit Namen aus der Probe",
            "Fragen mit Rückmeldung",
            "alle Formeln des Abschnitts",
            "Zwischenfrage",
            "`erklaer_befehl`",
        ];
        let orte: Vec<usize> = reihe
            .iter()
            .map(|w| {
                skill
                    .text
                    .find(w)
                    .unwrap_or_else(|| panic!("{w} fehlt: {}", skill.text))
            })
            .collect();
        assert!(orte.windows(2).all(|p| p[0] < p[1]), "Reihenfolge");
        // A text cannot ask for a tool or field the turn does not have.
        let da = werkzeuge_von(&waehle(FREI));
        for wort in skill.text.split('`').skip(1).step_by(2) {
            let bekannt = wort.starts_with("Erklaer")
                || wort.starts_with("data-")
                || wort.contains('$')
                || wort.contains('{')
                || da
                    .iter()
                    .any(|w| w.name == wort || w.def().schema.to_string().contains(wort));
            assert!(bekannt, "`{wort}` kennt der Tutor nicht");
        }
    }
}
