//! What the tutor reads of a text of the writing coach (0.8.30, T2): its marks and its
//! assignment. Same answer as the bridge gives, from `schreiben::ansicht`; nothing is written.

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};

fn schema_marken() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "ID des Textes (einer Notiz) aus `suche`"},
            "ss": {"type": "boolean", "description": "true: Schweizer Schreibung, `ss` statt `ß`"},
        },
        "required": ["id"],
    })
}

fn schema_auftrag() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "ID des Textes (einer Notiz) aus `suche`"},
        },
        "required": ["id"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "schreib_marken",
        klasse: Klasse::Lesen,
        beschreibung: "Die Marken eines Textes, wie sie der Schreib-Coach zeigt (Stufe „Wörter“, \
                       ohne KI): je Marke `start`, `end`, `word`, `art`, `frage` und `right`, dazu \
                       die Wörter und `wortliste` (false: nur feste Regeln). Für „Hausübung 4“: \
                       erst hier nachsehen, dann mit ihm über seine Stellen sprechen, ohne für \
                       ihn zu schreiben. Liest nur.",
        schema: schema_marken,
    },
    Werkzeug {
        name: "schreib_auftrag",
        klasse: Klasse::Lesen,
        beschreibung: "Der Auftrag eines Textes und wo er steht: Aufgabe, Punkte, Wörter von bis, \
                       `woerter_erfuellt` (vom Programm gezählt) und je Punkt `stand`. Hat der \
                       Text keinen Auftrag, ist `auftrag` null. Liest nur.",
        schema: schema_auftrag,
    },
];
