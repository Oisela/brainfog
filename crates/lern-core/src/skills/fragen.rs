//! Questions to the learner (0.7, K3): the check question as multiple choice, and the open ones
//! (In eigenen Worten, Feynman, Was wäre wenn) with what he knew of each. Only lines in the
//! history of the whiteboard; the rules are the core's (`bretter::protokoll`).

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};
use crate::bretter::protokoll::{FRAGE_FORMEN, URTEILE};

fn brett() -> Value {
    json!({"type": "string", "description": "ID des Whiteboards, nie „neu“ oder „offen“"})
}

fn schema_frage_stellen() -> Value {
    let mut nachsehen = super::brett::stelle();
    nachsehen["description"] = "wo die Antwort steht; bei falscher zeigt die App dorthin".into();
    nachsehen["properties"]["kachel"] = json!({"type": "string", "description": "ID einer Kachel, die schon auf dem Whiteboard liegt (aus `brett_lesen` oder der Antwort von `brett_block`), keine Nummer"});
    json!({
        "type": "object",
        "properties": {
            "brett": brett(),
            "text": {"type": "string", "description": "die Frage, Formeln in $…$"},
            "optionen": {
                "type": "array",
                "description": "2–5; `erklaerung` sieht er nach seiner Antwort",
                "items": {
                    "type": "object",
                    "properties": {"text": {"type": "string"}, "erklaerung": {"type": "string"}},
                    "required": ["text"],
                },
            },
            "richtig": {"type": "integer", "minimum": 0, "description": "Index in `optionen`, ab 0"},
            "kachel": {"type": "string", "description": "Kachel der Frage"},
            "form": {
                "type": "string",
                "enum": ["kontrollfrage", "einstieg", "probe", "denkfrage"],
                "description": "kontrollfrage: die eine Frage zum Kernpunkt nach einem Block, braucht `nachsehen`; einstieg: Frage am Anfang; probe: Probe der Lehrskizze am Schluss; denkfrage: die vorbereitete Frage vor einer festen Kachel, die Kachel bleibt verschwommen bis `kachel_zeigen`",
            },
            "nachsehen": nachsehen,
        },
        "required": ["brett", "text", "optionen", "richtig"],
    })
}

fn schema_frage_offen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett(),
            "form": {
                "type": "string",
                "enum": FRAGE_FORMEN,
                "description": "eigene_worte: zu einer Formel oder einem Beweis; feynman: „aber wieso?“; was_waere_wenn: du drehst etwas um",
            },
            "text": {"type": "string", "description": "die Frage, Formeln in $…$"},
            "punkte": {
                "type": "array",
                "items": {"type": "string"},
                "description": "bei eigene_worte Pflicht: was dazugehört, je ein kurzer Punkt",
            },
            "kachel": {"type": "string", "description": "Kachel, um die es geht"},
            "probe": {"type": "boolean", "description": "true bei der Probe der Lehrskizze am Schluss"},
        },
        "required": ["brett", "form", "text"],
    })
}

fn schema_frage_bewerten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett(),
            "frage": {"type": "string", "description": "ID aus `frage_offen`; ohne: die offene des Whiteboards"},
            "urteil": {
                "type": "string",
                "enum": URTEILE,
                "description": "allein: ohne Hilfe; nachfrage: nach Nachfrage; korrigiert: nach Korrektur",
            },
            "punkt": {"type": "integer", "minimum": 0, "description": "bei eigene_worte Pflicht: Index in `punkte` ab 0"},
            "text": {"type": "string", "description": "was er sagte, kurz"},
            "thema": {"type": "string", "description": "nur in der Abendrunde (`vergessen`): Thema der alten Kachel; zählt als Wiederholung"},
        },
        "required": ["brett", "urteil"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "frage_stellen",
        klasse: Klasse::Stunde,
        beschreibung: "Stellt im Tutor-Fenster eine Multiple-Choice-Frage, mit `form` „kontrollfrage“ die eine nach einem Block. Ob er richtig lag, rechnet das Programm. Danach wartest du auf seine Antwort oder sein „weiter“.",
        schema: schema_frage_stellen,
    },
    Werkzeug {
        name: "frage_offen",
        klasse: Klasse::Stunde,
        beschreibung: "Stellt eine offene Frage im Tutor-Fenster: In eigenen Worten (mit leeren \
                       Punkten), Feynman oder Was wäre wenn. Gibt die ID der Frage zurück; \
                       danach gibst du ab und wartest auf seine Antwort.",
        schema: schema_frage_offen,
    },
    Werkzeug {
        name: "frage_bewerten",
        klasse: Klasse::Stunde,
        beschreibung: "Hält zu einer offenen Frage fest, was er wusste: je Antwort ein Urteil, \
                       bei In eigenen Worten je Punkt. Den Versuch zählt das Programm; zurück \
                       kommen `versuch` und die Punkte, die noch `leer` sind.",
        schema: schema_frage_bewerten,
    },
];
