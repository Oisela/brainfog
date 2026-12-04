//! Closing a lesson or an exercise (0.7, K5): what stuck goes into the history of the whiteboard
//! (`wb_abschluss`), for the brain of 0.8. The clean solution is a `rechnung` of `brett_block`,
//! saved by his click; „Aufräumen“ is his button. Neither needs a tool.

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};

fn liste(was: &str) -> Value {
    json!({"type": "array", "items": {"type": "string"},
           "description": format!("{was}, je ein kurzer Punkt (1–300 Zeichen), höchstens 50, auch leer")})
}

fn schema_abschluss_festhalten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext)"},
            "allein": liste("was er allein konnte"),
            "mit_hilfe": liste("was er mit Hilfe konnte"),
            "offen": liste("was offen blieb oder falsch verstanden war"),
            "gedankenbild": {"type": "string", "description": "das Bild, das geholfen hat, in Worten (1–2000 Zeichen)"},
        },
        "required": ["brett"],
    })
}

fn schema_abschluss_vorschlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext)"},
            "merken": liste("was er sich merken soll"),
            "karten": {"type": "array", "description": "höchstens 5 Karten, die du vorschlägst",
                "items": {"type": "object", "properties": {
                    "art": {"type": "string", "enum": ["formel", "mc"],
                        "description": "`formel` (Name oder Frage in `frage`, Formel in `loesung`) oder `mc` (Frage und Optionen `- [ ]` / `- [x]` in `frage`, Erklärung in `loesung`)"},
                    "thema": {"type": "string", "description": "ID des Themas"},
                    "frage": {"type": "string", "description": "Vorderseite; bei `mc` mit Optionen als `- [ ]` und `- [x]`"},
                    "loesung": {"type": "string", "description": "Rückseite: bei `formel` die Formel, bei `mc` die Erklärung"},
                    "warum": {"type": "string", "description": "warum diese Karte, ein Satz (1–300 Zeichen)"},
                }, "required": ["art", "thema", "frage", "loesung", "warum"]}},
            "formeln": {"type": "array", "description": "jede Formel der Abschnitte genau einmal, wörtlich",
                "items": {"type": "object", "properties": {
                    "formel": {"type": "string", "description": "wörtlich wie im Abschnitt, ganz in `$…$`"},
                    "herkunft": {"description": "die Stelle im Skriptum {datei oder pdf, seite?, abschnitt?} oder \"hergeleitet\""},
                    "warum": {"type": "string", "description": "warum er sie so hält, ein Satz (1–300 Zeichen)"},
                }, "required": ["formel", "herkunft", "warum"]}},
        },
        "required": ["brett", "formeln"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "abschluss_vorschlagen",
        klasse: Klasse::Stunde,
        beschreibung: "Am Ende einer vorbereiteten Lektion (mit Abschnitten): Schlägt vor, was \
                       er sich merken soll, welche Karten entstehen und zu jeder Formel der \
                       Abschnitte ihre Herkunft mit einem Satz, warum. Die Marke (auswendig, \
                       Formelblatt, hergeleitet) setzt das Programm aus Herkunft und Fach. \
                       Fehlt eine Formel, nennt die Antwort alle. Es entsteht nichts: Er \
                       entscheidet je Punkt, erst dann gibt es Karten und Marken. Während der \
                       Lektion geht es nicht.",
        schema: schema_abschluss_vorschlagen,
    },
    Werkzeug {
        name: "abschluss_festhalten",
        klasse: Klasse::Stunde,
        beschreibung: "Hält am Schluss fest, was hängen blieb: drei Listen (allein, mit Hilfe, \
                   offen) und das Gedankenbild, das geholfen hat. Nach einer Lektion oder \
                   Übung rechnet das Programm die Listen aus seinen Antworten; deine zählen \
                   dann nicht. Nur im Verlauf des Whiteboards, nichts auf dem Brett; das \
                   Zusammenfassen zeigst du davor mit `brett_block`.",
        schema: schema_abschluss_festhalten,
    },
];
