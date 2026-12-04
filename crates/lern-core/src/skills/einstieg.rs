//! The questions at the start of a lesson (0.7, K7): „wie gut bin ich noch“. The tutor asks them
//! with `frage_stellen` (`form: einstieg`, multiple choice only, the user 16. 11.); this tool names
//! them in one line `wb_einstieg`, with the mark of the topic, for the brain of 0.8, or that he
//! skipped them. 0.7 judges nothing of it.

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};

fn schema_einstieg_festhalten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext)"},
            "fragen": {
                "type": "array",
                "items": {"type": "string"},
                "description": "die IDs der Fragen am Anfang, wie `frage_stellen` sie zurückgab, in ihrer Reihenfolge",
            },
            "uebersprungen": {"type": "boolean", "description": "`true`, wenn er „Überspringen“ sagte; dann ohne `fragen`"},
            "satz": {"type": "string", "description": "sein eigener Satz zum Vorwissen am Anfang der Lektion"},
            "abgefragt": {
                "type": "array",
                "items": {"type": "string"},
                "description": "kurze Zeilen: welche unsicheren Punkte am Anfang kurz abgefragt wurden",
            },
            "uebersprungene": {
                "type": "array",
                "items": {"type": "string"},
                "description": "kurze Zeilen: welche sitzenden Punkte übersprungen wurden",
            },
            "quelle": super::brett::quelle(),
        },
        "required": ["brett"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[Werkzeug {
    name: "einstieg_festhalten",
    klasse: Klasse::Stunde,
    beschreibung: "Hält den Einstieg am Anfang einer Lektion fest: entweder die gestellten \
                   Einstiegsfragen (`fragen`) oder beim Vorwissen-Zettel seinen Satz (`satz`), \
                   was kurz abgefragt (`abgefragt`) und was übersprungen wurde (`uebersprungene`), \
                   oder mit `uebersprungen: true`, dass er übersprang. Nur im Verlauf des \
                   Whiteboards, nichts auf dem Brett.",
    schema: schema_einstieg_festhalten,
}];
