//! Closing a lesson or an exercise (0.7, K5): what stuck goes into the history of the whiteboard
//! (`wb_abschluss`), for the brain of 0.8. The clean solution is a `rechnung` of `brett_block`,
//! saved by his click; „Aufräumen“ is his button. Neither needs a tool.

use serde_json::{json, Value};

use super::{Klasse, Werkzeug};

fn liste(was: &str) -> Value {
    json!({"type": "array", "items": {"type": "string"},
           "description": format!("{was}, je ein kurzer Punkt")})
}

fn schema_abschluss_festhalten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards"},
            "allein": liste("was er allein konnte"),
            "mit_hilfe": liste("was er mit Hilfe konnte"),
            "offen": liste("was offen blieb oder falsch verstanden war"),
            "gedankenbild": {"type": "string", "description": "das Bild, das geholfen hat, in Worten (1–2000 Zeichen)"},
        },
        "required": ["brett"],
    })
}

fn schema_abschluss_vorschlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards"},
            "merken": liste("was er sich merken soll"),
            "karten": {"type": "array", "description": "höchstens 5 Karten, die du vorschlägst",
                "items": {"type": "object", "properties": {
                    "art": {"type": "string", "enum": ["formel", "mc"],
                        "description": "`formel`: Formel in `loesung`; `mc`: Erklärung in `loesung`"},
                    "thema": {"type": "string", "description": "ID des Themas"},
                    "frage": {"type": "string", "description": "Vorderseite; bei `mc` Optionen als `- [ ]` und `- [x]`"},
                    "loesung": {"type": "string", "description": "Rückseite"},
                    "warum": {"type": "string", "description": "warum diese Karte, ein Satz (1–300 Zeichen)"},
                }, "required": ["art", "thema", "frage", "loesung", "warum"]}},
            "formeln": {"type": "array", "description": "in einer vorbereiteten Lektion jede Formel der Abschnitte genau einmal, wörtlich; sonst beliebige gültige Formeln (auch leer)",
                "items": {"type": "object", "properties": {
                    "formel": {"type": "string", "description": "wörtlich wie im Abschnitt (vorbereitete Lektion), sonst eine Zeile in `$…$`"},
                    "herkunft": {"description": "die Stelle im Skriptum {datei oder pdf, seite?, abschnitt?} oder \"hergeleitet\""},
                    "warum": {"type": "string", "description": "warum er sie so hält, ein Satz (1–300 Zeichen)"},
                }, "required": ["formel", "herkunft", "warum"]}},
        },
        "required": ["brett", "formeln"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "abschluss_vorschlagen",
        klasse: Klasse::Stunde,
        beschreibung: "Am Ende einer Lektion oder Übung (nach `wb_plan_ende`) oder auf einem \
                       freien Whiteboard jederzeit (auch in einer neuen Abschluss-Runde): Schlägt \
                       vor, was er sich merken soll, welche Karten entstehen und Formeln mit \
                       ihrer Herkunft und einem Satz, warum. Nur in einer vorbereiteten Lektion \
                       (mit Abschnitten) muss jede Formel der Abschnitte genau einmal, wörtlich, \
                       dabei sein; fehlt dort eine, nennt die Antwort alle. Sonst sind beliebige \
                       gültige Formeln (oder keine) erlaubt. Die Marke (auswendig, Formelblatt, \
                       hergeleitet) setzt das Programm aus Herkunft und Fach. Es entsteht nichts: \
                       Er entscheidet je Punkt, erst dann gibt es Karten und Marken. Während einer \
                       laufenden Lektion oder Übung geht es nicht.",
        schema: schema_abschluss_vorschlagen,
    },
    Werkzeug {
        name: "abschluss_festhalten",
        klasse: Klasse::Stunde,
        beschreibung: "Hält am Schluss fest, was hängen blieb: allein, mit Hilfe, offen, und das Gedankenbild, das geholfen hat. Nach Lektion oder Übung rechnet das Programm die Listen selbst. Nur im Verlauf; das Zusammenfassen zeigst du davor mit `brett_block`.",
        schema: schema_abschluss_festhalten,
    },
];
