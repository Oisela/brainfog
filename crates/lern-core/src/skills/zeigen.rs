//! Where he is and what the stage shows beside the conversation.

use serde_json::{json, Value};

use super::{leer, Klasse, Werkzeug};

fn schema_tutor_anleitung() -> Value {
    json!({
        "type": "object",
        "properties": {
            "modus": {"type": "string", "description": "Sitzungsart für `teile`; ohne: nur Methode, Grundton, Profil und Erfahrungen"},
        },
    })
}

fn spalte() -> Value {
    json!({
        "type": "string",
        "enum": ["links", "rechts"],
        "description": "Bei „Nebeneinander“: `links` statt der Ansicht, sonst rechts",
    })
}

fn schema_zeige_pdf() -> Value {
    json!({
        "type": "object",
        "properties": {
            "quelle": {"type": "string", "description": "Pfad unter einem PDF-Ordner, wie `suche` ihn nennt, ein eindeutiger Dateiname oder die ID einer Quelle"},
            "seite": {"type": "integer", "minimum": 1},
            "markiere": {
                "type": "object",
                "description": "`text` (wörtlich von der Seite, 1–300 Zeichen) hebt hervor, `bereich` zeichnet einen Rahmen",
                "properties": {
                    "text": {"type": "string"},
                    "bereich": {
                        "type": "object",
                        "description": "Anteile der Seite von links oben, 0 bis 1",
                        "properties": {
                            "x": {"type": "number"},
                            "y": {"type": "number"},
                            "b": {"type": "number"},
                            "h": {"type": "number"},
                        },
                        "required": ["x", "y", "b", "h"],
                    },
                },
            },
            "spalte": spalte(),
        },
        "required": ["quelle"],
    })
}

fn schema_zeige_lektion() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "ID der Lektion aus `suche`"},
            "schritt": {"type": "string", "description": "ID eines Schritts; ohne: von vorn"},
        },
        "required": ["id"],
    })
}

fn schema_zeige_applet() -> Value {
    json!({
        "type": "object",
        "properties": {"key": {"type": "string"}, "spalte": spalte()},
        "required": ["key"],
    })
}

fn schema_zeige_link() -> Value {
    json!({
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "nur http:// oder https://"},
            "titel": {"type": "string", "description": "1–200 Zeichen"},
            "spalte": spalte(),
        },
        "required": ["url", "titel"],
    })
}

fn schema_zeige_tafel() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "ID einer vorhandenen Tafel aus `tafeln` oder `suche`"},
            "spalte": spalte(),
        },
        "required": ["id"],
    })
}

fn schema_tafeln() -> Value {
    json!({
        "type": "object",
        "properties": {"thema": {"type": "string", "description": "nur die Tafeln dieses Themas (ID)"}},
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "wo_bin_ich",
        klasse: Klasse::Lesen,
        beschreibung: "Dasselbe wie für Claude über die Brücke: wo er in der App ist (`app`), die \
                       laufende Lektion mit Schritt, `tutor_sicht` und seinen Eingaben (`laufend`), \
                       was das Tutor-Fenster zeigt (`app.buehne`) und die Werte eines Applets oder der Regler einer \
                       Erklärkachel: Lies sie, bevor du etwas über das Bild behauptest. \
                       `weiter` heißt nicht, dass er gerade lernt. `buehne_wartet: null` bei \
                       `app.t` ab dem `t` deines Befehls heißt: gezeigt oder verworfen, nicht \
                       erneut senden.",
        schema: leer,
    },
    Werkzeug {
        name: "tutor_anleitung",
        klasse: Klasse::Lesen,
        beschreibung: "Dieselbe Anleitung wie für Claude: `begleitung` (die Methode), `teile`, \
                       `profil` (fehlt es, frag nicht danach) und `erfahrungen`. Nichts davon vorlesen.",
        schema: schema_tutor_anleitung,
    },
    Werkzeug {
        name: "zeige_pdf",
        klasse: Klasse::Zeigen,
        beschreibung: "Zeigt im Tutor-Fenster ein PDF an einer Seite, mit `markiere` eine Stelle. \
                       Ein unbekannter Name liefert die passenden. Ob es ankam, sagt `wo_bin_ich`, \
                       erst wenn dort `app.t` nicht vor dem `t` der Antwort liegt.",
        schema: schema_zeige_pdf,
    },
    Werkzeug {
        name: "zeige_lektion",
        klasse: Klasse::Zeigen,
        beschreibung: "Zeigt im Tutor-Fenster eine Lektion, mit `schritt` an diesem Schritt, nur \
                       wenn gerade keine läuft. Läuft diese schon, zeigt die App ihren Spieler, \
                       läuft eine andere, fragt sie ihn. Zurückgehaltenes wird abgelehnt.",
        schema: schema_zeige_lektion,
    },
    Werkzeug {
        name: "zeige_applet",
        klasse: Klasse::Zeigen,
        beschreibung: "Zeigt im Tutor-Fenster ein Applet aus dem Vault frei, ohne Wette.",
        schema: schema_zeige_applet,
    },
    Werkzeug {
        name: "zeige_link",
        klasse: Klasse::Zeigen,
        beschreibung: "Schlägt einen Weblink vor; die App fragt ihn, bevor sie den Browser öffnet.",
        schema: schema_zeige_link,
    },
    Werkzeug {
        name: "zeige_tafel",
        klasse: Klasse::Zeigen,
        beschreibung: "Zeigt eine vorhandene Tafel im Tutor-Fenster wieder. Eine neue baut es hier nicht.",
        schema: schema_zeige_tafel,
    },
    Werkzeug {
        name: "tafeln",
        klasse: Klasse::Lesen,
        beschreibung: "Die Tafeln im Vault, die neueste zuerst, je mit `id`, `titel`, `thema` und \
                       `knoten`; mit `thema` nur die dazu.",
        schema: schema_tafeln,
    },
];
