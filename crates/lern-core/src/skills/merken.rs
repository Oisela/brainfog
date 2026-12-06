//! What the tutor keeps of his feedback, in his own guide.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};

fn schema_anleitung_aendern() -> Value {
    json!({
        "type": "object",
        "properties": {
            "regel": {"type": "string", "description": "wie du es ab jetzt machst, ein Satz"},
            "grund": {"type": "string", "description": "der Anlass: seine Worte"},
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

fn schema_vorlesung_heute() -> Value {
    json!({
        "type": "object",
        "properties": {
            "themen": {
                "type": "array",
                "items": {"type": "string"},
                "description": "nur wenn er es gesagt hat: IDs oder Titel der Themen, die heute in der Vorlesung dran waren; ohne: nur lesen"
            },
            "text": {"type": "string", "description": "seine Worte dazu, kurz"},
            "trocken": trocken(),
        },
    })
}

fn schema_marker_erledigen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "vorlesung": {"type": "string", "description": "ID oder Titel"},
            "marker": {"type": "string", "description": "ID oder Nummer"},
            "erledigt": {"type": "boolean", "description": "false: Haken weg"},
            "trocken": trocken(),
        },
        "required": ["vorlesung", "marker"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "vorlesung_heute",
        klasse: Klasse::Stunde,
        beschreibung: "Was heute in der Vorlesung dran war, vom Programm eingeordnet: je Thema eine Zeile (neu, hängt an etwas, das hakte, prüfungsrelevant), höchstens drei. Ohne `gesagt` frag ihn in einem Satz, welche Themen heute dran waren, und gib sie mit `themen` zurück; rate nicht. Danach siehst du die Einordnung.",
        schema: schema_vorlesung_heute,
    },
    Werkzeug {
        name: "tutor_beobachtung",
        klasse: Klasse::Stunde,
        beschreibung: "Gibt dem Cortex eine Beobachtung zu einem Thema zurück, ein Satz (z. B. „verwechselt Feder- und Fadenpendel“). Nur Beobachtungen, der Lernstand bleibt. `cortex_zettel` zeigt sie unter „Beobachtet“.",
        schema: schema_tutor_beobachtung,
    },
    Werkzeug {
        name: "marker_erledigen",
        klasse: Klasse::Stunde,
        beschreibung: "Hakt einen geklärten Marker einer Vorlesung ab. Nur der Haken, der Lernstand bleibt.",
        schema: schema_marker_erledigen,
    },
    Werkzeug {
        name: "anleitung_aendern",
        klasse: Klasse::Stunde,
        beschreibung: "Nur nach seinem Ja auf „Soll ich mir das merken?“ oder auf seinen Wunsch: merkt dir eine Regel zum Wie, ab der nächsten Runde auf jedem Whiteboard. Regeln gegen die Lernregeln lehnt das Programm ab. `ersetzt` löst eine ab.",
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
