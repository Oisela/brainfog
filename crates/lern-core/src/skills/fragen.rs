//! Questions to the learner (0.7, K3): the check question as multiple choice, and the open ones
//! (In eigenen Worten, Feynman, Was wäre wenn) with what he knew of each. Only lines in the
//! history of the whiteboard; the rules are the core's (`bretter::protokoll`).

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};
use crate::bretter::protokoll::{FRAGE_FORMEN, URTEILE};

fn brett() -> Value {
    json!({"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext), nie „neu“ oder „offen“"})
}

fn schema_frage_stellen() -> Value {
    let mut nachsehen = super::brett::stelle();
    nachsehen["description"] =
        "wo die Antwort steht; bei falscher Antwort zeigt die App dort hin, du verrätst nichts"
            .into();
    nachsehen["properties"]["kachel"] = json!({"type": "string", "description": "ID einer Kachel, die schon auf dem Whiteboard liegt (aus `brett_lesen` oder der Antwort von `brett_block`), keine Nummer"});
    json!({
        "type": "object",
        "properties": {
            "brett": brett(),
            "text": {"type": "string", "description": "die Frage, 1–500 Zeichen, Formeln in $…$"},
            "optionen": {
                "type": "array",
                "description": "2–5 Antworten je {text, erklaerung?}; `erklaerung` sieht er nach seiner Antwort",
                "items": {
                    "type": "object",
                    "properties": {"text": {"type": "string"}, "erklaerung": {"type": "string"}},
                    "required": ["text"],
                },
            },
            "richtig": {"type": "integer", "minimum": 0, "description": "Index der richtigen Antwort in `optionen`, ab 0"},
            "kachel": {"type": "string", "description": "ID der Kachel, zu der die Frage gehört"},
            "form": {
                "type": "string",
                "enum": ["kontrollfrage", "einstieg", "probe"],
                "description": "kontrollfrage: die eine Frage zum Kernpunkt nach einem Block, höchstens eine je Block; braucht `nachsehen`. einstieg: eine der Fragen am Anfang. probe: die Probe der Lehrskizze am Schluss",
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
                "description": "eigene_worte: zu genau einer Formel oder einem Beweis; feynman: „aber wieso?“, wie jemand, der es nicht weiß; was_waere_wenn: du drehst etwas um, er sagt die Folge",
            },
            "text": {"type": "string", "description": "die Frage, 1–2000 Zeichen, Formeln in $…$"},
            "punkte": {
                "type": "array",
                "items": {"type": "string"},
                "description": "nur bei eigene_worte, dort Pflicht: was dazugehört, je ein kurzer Punkt (1–300 Zeichen); sie stehen leer da, bis er sie trifft",
            },
            "kachel": {"type": "string", "description": "ID der Kachel, um die es geht (Formel, Beweis, das Umgedrehte)"},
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
            "frage": {"type": "string", "description": "die ID, die `frage_offen` zurückgab; ohne: die offene Frage des Whiteboards (steht im Kontext)"},
            "urteil": {
                "type": "string",
                "enum": URTEILE,
                "description": "allein: ohne Hilfe gewusst; nachfrage: erst, nachdem du nachgefragt hast; korrigiert: erst nach deiner Korrektur",
            },
            "punkt": {"type": "integer", "minimum": 0, "description": "bei eigene_worte Pflicht: welcher Punkt, Index in `punkte` ab 0"},
            "text": {"type": "string", "description": "was er sagte, in Kurzform; steht neben der Frage"},
            "thema": {"type": "string", "description": "nur in der Abendrunde (`vergessen`): die ID des Themas, zu dem die alte Kachel gehört; dann zählt seine Antwort als Wiederholung dieses Themas"},
        },
        "required": ["brett", "urteil"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "frage_stellen",
        klasse: Klasse::Stunde,
        beschreibung: "Stellt auf dem Whiteboard eine Multiple-Choice-Frage, mit `form` \
                       „kontrollfrage“ die eine Frage nach einem Block. Sie geht im \
                       Tutor-Fenster auf und ist nach seiner Antwort weg; aufs Whiteboard kommt \
                       nichts. Ob er richtig lag, rechnet das Programm. Danach gibst du ab und \
                       wartest auf seine Antwort oder sein „weiter“.",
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
