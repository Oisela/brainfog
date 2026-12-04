//! What only the learner's click writes: suggestions, comments, drafts, a sheet.

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};

fn schema_notiz_vorschlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "notiz": {"type": "string", "description": "ID der Notiz"},
            "vorschlaege": {
                "type": "array",
                "minItems": 1,
                "maxItems": 50,
                "items": {
                    "type": "object",
                    "properties": {
                        "anker": {"type": "string", "description": "Genauer Originaltext, genau einmal in der Notiz"},
                        "davor": {"type": "string"},
                        "danach": {"type": "string"},
                        "ersatz": {"type": "string", "description": "Tritt an die Stelle des Ankers; leer heißt löschen"},
                        "grund": {"type": "string", "description": "Ein Satz, warum"},
                        "sorte": {"type": "string", "enum": ["korrektur", "stil", "inhalt", "frage"]},
                    },
                    "required": ["anker", "ersatz", "grund"],
                },
            },
            "trocken": {"type": "boolean", "description": "nur prüfen, nichts schreiben"},
        },
        "required": ["notiz", "vorschlaege"],
    })
}

fn schema_notiz_kommentieren() -> Value {
    json!({
        "type": "object",
        "properties": {
            "notiz": {"type": "string", "description": "ID der Notiz"},
            "text": {"type": "string", "description": "Die Anmerkung, höchstens 2000 Zeichen"},
            "anker": {"type": "string", "description": "Genauer Text der Stelle; ohne: die ganze Notiz"},
            "davor": {"type": "string"},
            "danach": {"type": "string"},
            "zu": {"type": "string", "description": "ID aus `notiz_vorschlaege`: Antwort im Verlauf"},
            "trocken": {"type": "boolean", "description": "nur prüfen, nichts schreiben"},
        },
        "required": ["notiz", "text"],
    })
}

fn schema_eingang() -> Value {
    json!({
        "type": "object",
        "properties": {
            "titel": {"type": "string"},
            "text": {"type": "string"},
            "typ_vorschlag": {"type": "string"},
            "bezug": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["titel", "text"],
    })
}

fn schema_entwurf() -> Value {
    json!({
        "type": "object",
        "properties": {
            "art": {"type": "string", "enum": ["lernpfad", "aufgabe", "knoten"]},
            "text": {"type": "string", "description": "Die ganze Datei mit Frontmatter"},
        },
        "required": ["art", "text"],
    })
}

fn schema_blatt() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {"type": "string", "description": "ID oder Kürzel aus der Liste"},
            "titel": {"type": "string"},
            "abgabe": {"type": "string"},
            "abgabe_ab": {"type": "string"},
            "teilaufgaben": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "nr": {"type": "string"},
                        "titel": {"type": "string", "description": "Nur, was so auf dem Blatt steht"},
                        "abgabe": {"type": "string"},
                        "abgabe_ab": {"type": "string"},
                        "themen": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["nr"],
                },
            },
        },
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "notiz_vorschlagen",
        klasse: Klasse::Anmerken,
        beschreibung:
            "Schlägt kleine Änderungen an einer Notiz vor. Die Notiz bleibt, wie sie ist: \
                       Der Lernende nimmt jeden Vorschlag neben der Notiz an oder lehnt ihn ab. \
                       Alle oder keiner; Regeln mit `bauanleitung` art notiz_vorschlag.",
        schema: schema_notiz_vorschlagen,
    },
    Werkzeug {
        name: "notiz_kommentieren",
        klasse: Klasse::Anmerken,
        beschreibung: "Ein Kommentar zu einer Stelle oder zur ganzen Notiz, mit `zu` eine Antwort \
                       im Verlauf. Ändert die Notiz nicht.",
        schema: schema_notiz_kommentieren,
    },
    Werkzeug {
        name: "eingang_vorschlag",
        klasse: Klasse::Vorschlagen,
        beschreibung:
            "Schlägt einen neuen Eintrag für den Eingang vor. Gespeichert wird erst nach \
                       dem Klick des Nutzers.",
        schema: schema_eingang,
    },
    Werkzeug {
        name: "entwurf_schreiben",
        klasse: Klasse::Vorschlagen,
        beschreibung:
            "Schlägt einen neuen Entwurf (Lernpfad, Aufgabe, Knoten) für den Eingang vor. \
                       Gespeichert wird erst nach dem Klick des Nutzers.",
        schema: schema_entwurf,
    },
    Werkzeug {
        name: "blatt_vorschlagen",
        klasse: Klasse::Vorschlagen,
        beschreibung: "Gibt ab, was auf dem Übungsblatt steht. Der Nutzer sieht eine Vorschau und \
                       trägt mit einem Klick ein.",
        schema: schema_blatt,
    },
];
