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
            "brett": {"type": "string", "description": "ID des Whiteboards"},
            "fragen": {
                "type": "array",
                "items": {"type": "string"},
                "description": "IDs der Fragen am Anfang aus `frage_stellen`",
            },
            "uebersprungen": {"type": "boolean", "description": "er sagte „Überspringen“; ohne `fragen`"},
            "satz": {"type": "string", "description": "sein Satz zum Vorwissen"},
            "abgefragt": {
                "type": "array",
                "items": {"type": "string"},
                "description": "kurz abgefragte unsichere Punkte",
            },
            "uebersprungene": {
                "type": "array",
                "items": {"type": "string"},
                "description": "übersprungene sitzende Punkte",
            },
            "quelle": super::brett::quelle(),
        },
        "required": ["brett"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[Werkzeug {
    name: "einstieg_festhalten",
    klasse: Klasse::Stunde,
    beschreibung: "Hält den Einstieg einer Lektion fest: die Einstiegsfragen (`fragen`), beim Vorwissen-Zettel seinen `satz`, `abgefragt` und `uebersprungene`, oder `uebersprungen: true`. Nur im Verlauf, nichts auf dem Brett.",
    schema: schema_einstieg_festhalten,
}];
