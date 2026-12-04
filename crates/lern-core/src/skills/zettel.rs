//! The slip at the right edge (0.8, I1): the tutor writes what he says onto it, ticks it off and
//! lets it go out and in. Only lines in the history of the whiteboard; the rules and the state
//! are the core's (`bretter::zettel`).

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};
use crate::bretter::protokoll::{VORWISSEN_STAENDE, ZETTEL_ARTEN};

fn felder(mit: &[(&str, Value)]) -> Value {
    let mut p = json!({
        "brett": {"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext)"},
        "trocken": trocken(),
    });
    for (k, v) in mit {
        p[*k] = v.clone();
    }
    p
}

fn eintrag() -> Value {
    json!({"type": "string", "description": "`eintrag` aus der Antwort von `zettel_eintrag`"})
}

fn stand() -> Value {
    json!({"type": "string", "enum": VORWISSEN_STAENDE, "description": "nur Vorwissen: sitzt (voller Kreis), unsicher (lange her oder mit Hilfe), neu (leer)"})
}

fn kachel() -> Value {
    json!({"type": "string", "description": "ID der Kachel mit der Antwort; Antippen springt dorthin"})
}

fn thema() -> Value {
    json!({"type": "string", "description": "Themen-ID aus der Themenliste des Cortex oder `neu`"})
}

fn schema_eintrag() -> Value {
    json!({
        "type": "object",
        "properties": felder(&[
            ("zettelart", json!({"type": "string", "enum": ZETTEL_ARTEN})),
            ("text", json!({"type": "string", "description": "eine kurze Zeile: das Thema oder seine Frage in seinen Worten, keine Erklärung"})),
            ("stand", stand()),
            ("thema", thema()),
            ("kachel", kachel()),
        ]),
        "required": ["brett", "zettelart", "text"],
    })
}

fn schema_aendern() -> Value {
    json!({
        "type": "object",
        "properties": felder(&[
            ("eintrag", eintrag()),
            ("text", json!({"type": "string"})),
            ("stand", stand()),
            ("thema", thema()),
            ("kachel", kachel()),
        ]),
        "required": ["brett", "eintrag"],
    })
}

fn schema_abhaken() -> Value {
    json!({
        "type": "object",
        "properties": felder(&[
            ("eintrag", eintrag()),
            ("kachel", kachel()),
            ("text", json!({"type": "string", "description": "kurze Zeile für den Zettel, z. B. was er gezeigt hat"})),
            ("uebersprungen", json!({"type": "boolean", "description": "sitzt schon oder er will nicht; eine Frage gilt dann als nicht geklärt"})),
        ]),
        "required": ["brett", "eintrag"],
    })
}

fn schema_zeigen() -> Value {
    json!({
        "type": "object",
        "properties": felder(&[
            ("offen", json!({"type": "boolean", "description": "true: fährt aus, false: fährt ein"})),
            ("zettelart", json!({"type": "string", "enum": ZETTEL_ARTEN, "description": "beim Ausfahren: ein leerer Zettel dieser Art, z. B. `frage` nach „hä?“"})),
        ]),
        "required": ["brett", "offen"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "zettel_eintrag",
        klasse: Klasse::Stunde,
        beschreibung: "Schreibt eine Zeile auf den Zettel am rechten Rand: Vorwissen mit `stand` \
                       oder eine Frage von ihm. Der Zettel fährt aus. Antwort: `eintrag`, bei \
                       einer Frage ihre `nummer` für die Antwort-Kachel.",
        schema: schema_eintrag,
    },
    Werkzeug {
        name: "zettel_aendern",
        klasse: Klasse::Stunde,
        beschreibung: "Ändert eine Zeile des Zettels: Text, Kreis, Thema oder die Kachel mit der \
                       Antwort.",
        schema: schema_aendern,
    },
    Werkzeug {
        name: "zettel_abhaken",
        klasse: Klasse::Stunde,
        beschreibung: "Hakt eine Zeile ab, sobald er es gezeigt hat oder die Frage geklärt ist. \
                       Sind alle abgehakt, fährt der Zettel von selbst ein.",
        schema: schema_abhaken,
    },
    Werkzeug {
        name: "zettel_zeigen",
        klasse: Klasse::Stunde,
        beschreibung: "Lässt den Zettel aus- oder einfahren. Nach „hä?“ mit `zettelart` `frage`: \
                       ein leerer Zettel für seine Fragen.",
        schema: schema_zeigen,
    },
];
