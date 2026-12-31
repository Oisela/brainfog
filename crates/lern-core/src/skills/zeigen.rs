//! Where he is and what the stage shows beside the conversation.

use serde_json::{json, Value};

use super::{leer, Klasse, Werkzeug};

fn schema_tutor_anleitung() -> Value {
    json!({
        "type": "object",
        "properties": {
            "modus": {"type": "string", "description": "Sitzungsart für `teile`; ohne: nur Methode, Grundton, Profil und Erfahrungen"},
            "cortex": {"type": "string", "description": "Cortex für getrennte Regeln"},
        },
    })
}

fn spalte() -> Value {
    json!({
        "type": "string",
        "enum": ["links", "rechts"],
        "description": "`links` bei „Nebeneinander“",
    })
}

fn schema_zeige_pdf() -> Value {
    json!({
        "type": "object",
        "properties": {
            "quelle": {"type": "string", "description": "Pfad wie aus `suche`, eindeutiger Dateiname oder ID einer Quelle"},
            "seite": {"type": "integer", "minimum": 1},
            "markiere": {
                "type": "object",
                "description": "`text` (wörtlich) hebt hervor, `bereich` rahmt",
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
            "id": {"type": "string", "description": "vorhandene Tafel-ID"},
            "titel": {"type": "string"},
            "inhalt": {"type": "string", "description": "Markdown mit KaTeX (`$…$`, `$$…$$`)"},
            "markdown": {"type": "string", "description": "Alias für inhalt"},
            "vorlage": {"type": "string", "description": "z. B. herleitung"},
            "daten": {"type": "object", "description": "Für herleitung: schritte mit formel (KaTeX) und optional erklaerung"},
            "spalte": spalte(),
        },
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
        beschreibung: "Wo er in der App ist (`app`), die laufende Lektion mit Schritt und seinen Eingaben (`laufend`), was das Tutor-Fenster zeigt (`app.buehne`) und die Werte von Applet oder Reglern: lies sie, bevor du etwas über das Bild behauptest. `weiter` heißt nicht, dass er gerade lernt. `buehne_wartet: null` ab dem `t` deines Befehls: gezeigt oder verworfen, nicht erneut senden.",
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
        beschreibung: "Zeigt im Tutor-Fenster ein PDF an einer Seite, mit `markiere` eine Stelle. Ein unbekannter Name liefert die passenden.",
        schema: schema_zeige_pdf,
    },
    Werkzeug {
        name: "zeige_lektion",
        klasse: Klasse::Zeigen,
        beschreibung: "Zeigt im Tutor-Fenster eine Lektion, mit `schritt` an diesem Schritt. Läuft eine andere, fragt die App ihn.",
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
        beschreibung: "NUR ohne offenes Whiteboard (sonst Kachel). Schnelle Tafelskizze sofort direkt mit `titel` + `inhalt`/`markdown` (KaTeX) ohne `tafeln` oder `faehigkeit_holen`; oder `vorlage`/`daten` (`herleitung`), Zahlen mit `rechnen`, bestehende mit `id`.",
        schema: schema_zeige_tafel,
    },
    Werkzeug {
        name: "tafeln",
        klasse: Klasse::Lesen,
        beschreibung: "Bestehende Vault-Tafeln (`thema`) + `vorlagen`-Schemas; für neue Skizzen direkt `zeige_tafel` nutzen.",
        schema: schema_tafeln,
    },
];
