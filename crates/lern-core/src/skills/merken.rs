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
            "cortex": {"type": "string", "description": "Cortex; ohne: global"},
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
            "cortex": {"type": "string", "description": "Cortex (ohne `id`)"},
            "brett": {"type": "string", "description": "ID des Whiteboards, auf dem er es gesagt hat"},
            "trocken": trocken(),
        },
    })
}

fn schema_tutor_brain() -> Value {
    json!({
        "type": "object",
        "properties": {
            "cortex": {"type": "string", "description": "Optional: Ordnername eines Cortex; ohne: alle Cortices"},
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

fn schema_cortex_lernregeln() -> Value {
    json!({
        "type": "object",
        "properties": {
            "cortex": {"type": "string", "description": "Optional: Ordnername des Cortex; ohne: alle Cortices"},
        },
    })
}

fn schema_cortex_lernregel_speichern() -> Value {
    json!({
        "type": "object",
        "properties": {
            "cortex": {"type": "string", "description": "Ordnername des Cortex auf oberster Ebene"},
            "text": {"type": "string", "description": "dauerhafte Lernregel für diesen Cortex, eine Zeile, höchstens 300 Zeichen"},
            "quelle": {"type": "string", "description": "Optional: Herkunft der Rückmeldung, z. B. `chat` oder `tafel`"},
            "trocken": trocken(),
        },
        "required": ["cortex", "text"],
    })
}

fn schema_cortex_lernregel_entfernen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "ID der Lernregel aus `cortex_lernregeln`"},
            "trocken": trocken(),
        },
        "required": ["id"],
    })
}

fn schema_cortex_onboarding() -> Value {
    json!({
        "type": "object",
        "properties": {
            "ordner": {"type": "string", "description": "Ordnername auf oberster Ebene (Cortex oder neuer Fach-Ordner)"},
            "datei_vault": {"type": "string", "description": "Optional: ID des Datei-Vaults, falls es mehrere gibt"},
        },
        "required": ["ordner"],
    })
}

fn schema_cortex_onboarding_speichern() -> Value {
    json!({
        "type": "object",
        "properties": {
            "ordner": {"type": "string", "description": "Ordnername auf oberster Ebene"},
            "datei_vault": {"type": "string", "description": "Optional: ID des Datei-Vaults"},
            "art": {"type": "string", "description": "Optional: `fach`, `projekt` oder `forschung`"},
            "hauptskriptum": {"type": "string", "description": "Optional: Datei-ID des Hauptskriptums (oder leer zum Löschen)"},
            "zweitskript": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional: Datei-IDs ergänzender Zweitskripte/Bücher/Folien"
            },
            "loesung_zu": {
                "type": "object",
                "additionalProperties": {"type": "string"},
                "description": "Optional: Zuordnung Lösungs-Datei-ID -> Übungsblatt-Datei-ID"
            },
            "ignorieren": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional: Datei-IDs, die ignoriert/archiviert werden sollen"
            },
            "aufgespart": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional: Datei-IDs aufgesparter Altprüfungen (harte Code-Sperre)"
            },
            "pruefer": {"type": "string", "description": "Optional: Name der Prüferin oder des Prüfers"},
            "form": {"type": "string", "description": "Optional: `schriftlich`, `muendlich` oder `beides`"},
            "dauer_min": {"type": "integer", "description": "Optional: Prüfungsdauer in Minuten"},
            "termin": {"type": "string", "description": "Optional: Prüfungstermin als YYYY-MM-DD"},
            "notenschluessel": {
                "type": "array",
                "items": {"type": "number"},
                "description": "Optional: 4 streng absteigende Prozentwerte (Noten 1 bis 4)"
            },
            "pruefungsstil": {"type": "string", "description": "Optional: Prüfungsstil, z. B. Rechnungen + Verständnisfragen"},
            "hilfsmittel": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional: erlaubte Hilfsmittel (`nichts`, `taschenrechner`, `cheatsheet`, `formelsammlung`, `skript`)"
            },
            "tiefe": {"type": "string", "description": "Optional: `auswendig`, `herleiten` oder `nachschauen`"},
            "vorwissen": {"type": "string", "description": "Optional: Vorwissen für diesen Cortex"},
            "verknuepft": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional: Ordnernamen verknüpfter Cortices"
            },
            "notation": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "symbol": {"type": "string"},
                        "bedeutung": {"type": "string"},
                        "einheit": {"type": "string"},
                        "standard_abweichung": {"type": "string"},
                        "quelle": {"type": "string"}
                    },
                    "required": ["symbol", "bedeutung"]
                },
                "description": "Optional: verbindliche Notationstabelle des Fachs"
            },
            "entwurf": {"type": "boolean", "description": "Optional: true für Entwurf-Autosave"},
            "trocken": trocken(),
        },
        "required": ["ordner"],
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
                       gemerkte (optional begrenzt auf `cortex`). Hatte sie eine andere abgelöst, gilt die wieder.",
        schema: schema_anleitung_zurueck,
    },
    Werkzeug {
        name: "tutor_brain",
        klasse: Klasse::Lesen,
        beschreibung: "Zeigt die 2-Schichten-Übersicht des Tutor-Brains: was vom Haupt-Brain im App-Kern kommt und welche persönlichen Nutzer-Regeln (global und pro Cortex) im Vault liegen.",
        schema: schema_tutor_brain,
    },
    Werkzeug {
        name: "cortex_lernregeln",
        klasse: Klasse::Lesen,
        beschreibung: "Listet dauerhafte Lernregeln eines Cortex (oder aller Cortices) auf und liefert den Tutor-Kontext dieses Cortex.",
        schema: schema_cortex_lernregeln,
    },
    Werkzeug {
        name: "cortex_lernregel_speichern",
        klasse: Klasse::Stunde,
        beschreibung: "Speichert eine dauerhafte Lernregel für einen Cortex (z. B. aus Rückmeldungen im Chat oder auf Tafeln). Fließt automatisch in Vorbereitung und Tutor-Kontext ein.",
        schema: schema_cortex_lernregel_speichern,
    },
    Werkzeug {
        name: "cortex_lernregel_entfernen",
        klasse: Klasse::Stunde,
        beschreibung: "Entfernt eine dauerhafte Lernregel eines Cortex anhand ihrer ID aus `cortex_lernregeln`.",
        schema: schema_cortex_lernregel_entfernen,
    },
    Werkzeug {
        name: "cortex_onboarding",
        klasse: Klasse::Lesen,
        beschreibung: "Zeigt den Onboarding-Stand eines Fach-/Cortex-Ordners: was gesetzt ist, was noch offen ist (Hauptskript, Prüfungsstil, Vorwissen, verknüpfte Cortices) und welche PDFs/Cortices zur Auswahl stehen.",
        schema: schema_cortex_onboarding,
    },
    Werkzeug {
        name: "cortex_onboarding_speichern",
        klasse: Klasse::Stunde,
        beschreibung: "Speichert Angaben aus dem geführten Cortex-Onboarding (Hauptskript, Prüfungsstil, Vorwissen, verknüpfte Cortices, Notation, Hilfsmittel, aufgesparte Altprüfungen u. a.) und schaltet den Ordner als Cortex frei. Nicht angegebene Felder bleiben erhalten.",
        schema: schema_cortex_onboarding_speichern,
    },
    Werkzeug {
        name: "cortex_auffrischen",
        klasse: Klasse::Stunde,
        beschreibung: "Scannt einen eingerichteten Cortex-Ordner neu nach hinzugekommenen Dateien und ergänzt sie mit Vorschlag-Rollen, ohne manuelle Rollen, `aufgespart`-Sperren, Notation oder Prüfungsangaben zu überschreiben.",
        schema: schema_cortex_auffrischen,
    },
];

fn schema_cortex_auffrischen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "ordner": {"type": "string", "description": "Ordnername auf oberster Ebene (eingerichteter Cortex)"},
            "datei_vault": {"type": "string", "description": "Optional: ID des Datei-Vaults, falls es mehrere gibt"},
            "trocken": trocken(),
        },
        "required": ["ordner"],
    })
}
