//! Cards, task variants and topic importance (0.8.5, T1): thin schemas over `karten::anlegen`,
//! `bretter::abschluss::karte_am_schluss` and `stufen::{themen, setzen}`. The core checks form,
//! references and the five-card cap per lesson.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};

fn schema_wichtigkeiten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {"type": "string", "description": "ID oder Kürzel des Fachs (aus `faecher`)"},
        },
        "required": ["fach"],
    })
}

fn schema_wichtigkeit_setzen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "objekt": {"type": "string", "description": "Themen-ID (aus `wichtigkeiten` oder `faecher`) oder Aufgabentyp `familie:<fach-id>:<familie>`"},
            "wert": {
                "type": "string",
                "enum": ["muss", "behalten", "nicht_vergessen"],
                "description": "`muss` (muss ich wirklich können, mit Karten-Kette), `behalten` (einfach behalten), `nicht_vergessen` (selten); weglassen setzt auf den Vorschlag zurück",
            },
            "trocken": trocken(),
        },
        "required": ["objekt"],
    })
}

fn schema_karte_anlegen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards der Lektion (steht im Kontext)"},
            "art": {
                "type": "string",
                "enum": ["formel", "mc"],
                "description": "`formel` (Name oder Frage in `frage`, Formel in `loesung`) oder `mc` (Frage und Optionen `- [ ]` / `- [x]` in `frage`, Erklärung in `loesung`)",
            },
            "thema": {"type": "string", "description": "Themen-ID (aus `faecher` oder dem Kontext)"},
            "frage": {"type": "string", "description": "Vorderseite; bei `mc` mit Optionen als `- [ ]` und `- [x]`"},
            "loesung": {"type": "string", "description": "Rückseite: bei `formel` die Formel, bei `mc` die Erklärung"},
            "trocken": trocken(),
        },
        "required": ["brett", "art", "thema", "frage", "loesung"],
    })
}

fn schema_variante_anlegen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "thema": {"type": "string", "description": "Themen-ID (aus `faecher` oder dem Kontext)"},
            "bezug": {"type": "string", "description": "Aufgabe, aus der die Variante entstand: ID einer Aufgaben-Lektion oder `<prüfungs-id>#<nr>`"},
            "aenderung": {
                "type": "string",
                "enum": ["getauscht", "grenzfall", "dazu"],
                "description": "Art der Änderung: gegeben/gesucht getauscht, Grenzfall oder etwas dazu",
            },
            "niveau": {"type": "integer", "minimum": 1, "maximum": 3, "description": "1 leichter als die Aufgabe, 2 wie sie (Standard), 3 schwerer"},
            "frage": {"type": "string", "description": "die veränderte Aufgabe"},
            "ansatz": {"type": "string", "description": "der Anfang, nach dem „Wie fängst du an?“ fragt"},
            "loesung": {"type": "string", "description": "optional: der ganze Lösungsweg"},
            "trocken": trocken(),
        },
        "required": ["thema", "bezug", "aenderung", "frage", "ansatz"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "wichtigkeiten",
        klasse: Klasse::Lesen,
        beschreibung: "Themen eines Fachs mit aktueller Stufe (`muss`, `behalten`, \
                       `nicht_vergessen`), ob gewählt oder Vorschlag, und wie oft sie in \
                       Altprüfungen vorkamen.",
        schema: schema_wichtigkeiten,
    },
    Werkzeug {
        name: "wichtigkeit_setzen",
        klasse: Klasse::Stunde,
        beschreibung: "Setzt im Gespräch die Stufe eines Themas oder Aufgabentyps (`muss`, \
                       `behalten`, `nicht_vergessen`; ohne `wert`: zurück zum Vorschlag). Zählt \
                       sofort für FSRS und die Karten-Kette.",
        schema: schema_wichtigkeit_setzen,
    },
    Werkzeug {
        name: "karte_anlegen",
        klasse: Klasse::Stunde,
        beschreibung: "Legt am Schluss einer Lektion auf `brett` eine neue Karte (`formel` oder \
                       `mc`) an, sofort aktiv, höchstens fünf je Lektion. Der Kern prüft Form \
                       und Grenze.",
        schema: schema_karte_anlegen,
    },
    Werkzeug {
        name: "variante_anlegen",
        klasse: Klasse::Stunde,
        beschreibung: "Legt zu einer bestehenden Aufgabe (`bezug`) eine veränderte Variante an \
                       (`getauscht`, `grenzfall` oder `dazu`), sofort aktiv für die Karten-Kette. \
                       Der Kern prüft Form und Bezug.",
        schema: schema_variante_anlegen,
    },
];
