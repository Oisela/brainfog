//! Working a lecture through (VL11): where he stands and a card for an open marker. The code
//! counts the cards of the day and of the marker and looks for doubles; the tutor only hears
//! "noch N heute".

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};

fn schema_vorlesung_stand() -> Value {
    json!({
        "type": "object",
        "properties": {
            "vorlesung": {"type": "string", "description": "ID oder Titel (aus `vorlesungen`)"},
            "fach": {"type": "string", "description": "ID oder Kürzel, wenn der Titel nicht reicht"},
        },
        "required": ["vorlesung"],
    })
}

fn schema_vorlesung_karte() -> Value {
    json!({
        "type": "object",
        "properties": {
            "vorlesung": {"type": "string", "description": "ID der Vorlesung"},
            "marker": {"type": "string", "description": "ID des offenen Markers aus `vorlesung_stand`"},
            "art": {
                "type": "string",
                "enum": ["formel", "mc"],
                "description": "`formel`: Formel in `loesung`; `mc`: Erklärung in `loesung`",
            },
            "thema": {"type": "string", "description": "Themen-ID (aus `faecher`)"},
            "frage": {"type": "string", "description": "Vorderseite, in seinen Worten"},
            "loesung": {"type": "string", "description": "Rückseite, nach der Mitschrift des Profs"},
            "trocken": trocken(),
        },
        "required": ["vorlesung", "marker", "art", "thema", "frage", "loesung"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "vorlesung_stand",
        klasse: Klasse::Lesen,
        beschreibung: "Wo er in einer Vorlesung steht: offene Marker in der Reihenfolge, je mit Abschnitt und Karten, dazu „noch N heute“ (neue Karten) und der Inhalt der Startkachel unter `start`. Aus dem Log, auch am nächsten Tag.",
        schema: schema_vorlesung_stand,
    },
    Werkzeug {
        name: "vorlesung_karte",
        klasse: Klasse::Stunde,
        beschreibung: "Eine Karte zu einem offenen Marker, erst nach seiner eigenen Antwort. Das Programm hält höchstens 5 neue Karten am Tag und 2 je Marker und lehnt ab, was es schon gibt; dann sag es ihm.",
        schema: schema_vorlesung_karte,
    },
];
