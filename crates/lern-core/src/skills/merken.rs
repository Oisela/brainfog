//! What the tutor keeps of his feedback, in his own guide.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};

fn schema_anleitung_aendern() -> Value {
    json!({
        "type": "object",
        "properties": {
            "regel": {"type": "string", "description": "wie du es ab jetzt machst, ein Satz, höchstens 500 Zeichen, etwa „Achsenbeschriftung im Graph größer setzen.“"},
            "grund": {"type": "string", "description": "der Anlass: seine Worte, höchstens 500 Zeichen"},
            "ersetzt": {"type": "string", "description": "`id` einer geltenden Regel, die diese ablöst"},
            "brett": {"type": "string", "description": "ID des Whiteboards, auf dem er es gesagt hat"},
            "trocken": trocken(),
        },
        "required": ["regel", "grund"],
    })
}

fn schema_anleitung_zurueck() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "`id` der Regel; ohne: die zuletzt gemerkte"},
            "brett": {"type": "string", "description": "ID des Whiteboards, auf dem er es gesagt hat"},
            "trocken": trocken(),
        },
    })
}

fn schema_tutor_beobachtung() -> Value {
    json!({
        "type": "object",
        "properties": {
            "thema": {"type": "string", "description": "ID oder Titel des Themas"},
            "text": {"type": "string", "description": "was dir aufgefallen ist, ein Satz, höchstens 300 Zeichen"},
            "kachel": {"type": "string", "description": "ID der Kachel, bei der es auffiel"},
            "trocken": trocken(),
        },
        "required": ["thema", "text"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "tutor_beobachtung",
        klasse: Klasse::Stunde,
        beschreibung: "Gibt dem Cortex eine Beobachtung zu einem Thema zurück (ein Satz, z. B. \
                       „verwechselt Feder- und Fadenpendel“). Nur Beobachtungen: keine Stufe, \
                       keine Karte, keine Datei, der Lernstand bleibt. Der nächste `cortex_zettel` \
                       zeigt sie unter „Beobachtet“.",
        schema: schema_tutor_beobachtung,
    },
    Werkzeug {
        name: "anleitung_aendern",
        klasse: Klasse::Stunde,
        beschreibung: "Nur nach seinem Ja auf „Soll ich mir das merken?“ oder auf seinen \
                       ausdrücklichen Wunsch: merkt dir eine Regel zum Wie. Sie steht ab der \
                       nächsten Runde in deiner Anleitung, auf jedem Whiteboard. Nie gegen die \
                       Lernregeln (eigener Versuch zuerst, Hilfe in Stufen); solche Regeln lehnt \
                       das Programm ab. Höchstens 15 Regeln, `ersetzt` löst eine ab.",
        schema: schema_anleitung_aendern,
    },
    Werkzeug {
        name: "anleitung_zurueck",
        klasse: Klasse::Stunde,
        beschreibung: "„Nimm das zurück“: nimmt eine gemerkte Regel zurück, ohne `id` die zuletzt \
                       gemerkte. Hatte sie eine andere abgelöst, gilt die wieder.",
        schema: schema_anleitung_zurueck,
    },
];
