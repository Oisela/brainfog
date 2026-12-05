//! Deadlines and the written plan (0.8.7, T1; 0.8.20, T1): thin schemas over
//! `todo::frist_anlegen` and `plan::{gilt_am, vorschlagen}`. The tutor never writes `plaene/`;
//! a change is a proposal the learner takes or leaves in the app.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};

fn schema_todo_anlegen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "text": {
                "type": "string",
                "description": "Was zu tun ist (höchstens 200 Zeichen)",
            },
            "bis": {
                "type": "string",
                "description": "Fälligkeitsdatum als JJJJ-MM-TT, nur wenn der Lernende ein Datum nennt (z. B. „bis Freitag“ vorher zum Datum rechnen); sonst weglassen",
            },
            "fach": {
                "type": "string",
                "description": "ID des Fachs, zu dem die Frist gehört (aus `faecher`); weglassen, wenn unklar",
            },
            "trocken": trocken(),
        },
        "required": ["text"],
    })
}

fn schema_plan_lesen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "tag": {
                "type": "string",
                "description": "Tag als JJJJ-MM-TT, für den der Plan gilt; weglassen für heute",
            },
        },
    })
}

fn texte(beschreibung: &str) -> Value {
    json!({"type": "array", "items": {"type": "string"}, "description": beschreibung})
}

fn schema_plan_vorschlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "plan": {
                "type": "object",
                "description": "Der ganze Plan nachher, in der Form von `plan_lesen` (docs/format/plan.md): \
                    `titel`, `wochen` (je `ab` = Montag, `titel`?, `tage` {JJJJ-MM-TT: ganz|halb|reise|frei}, \
                    `faecher` [{`fach`, `lerntage` in halben Tagen, `posten` [{`thema`|`lektion`|`pruefung`+`nr`|`datei`+`seite`, `text`}]}]), \
                    `meilensteine` [{`tag`, `titel`, `bedingung`?}], `streichen` [{`text`, `posten`?}], \
                    `hintergrund` {`nicht_im_plan`, `beruht_auf`, `regeln`}, `text`. \
                    Zum Ändern `id` und die `id` der Posten aus `plan_lesen` übernehmen; ein neuer Plan und neue Posten kommen ohne `id`.",
            },
            "grund": {"type": "string", "description": "Warum, in einem Satz (höchstens 500 Zeichen)"},
            "bedacht": texte("Was du berücksichtigt hast (höchstens 20)"),
            "nachteile": texte("Was dabei schlechter wird (höchstens 20)"),
            "hinweis": {"type": "string", "description": "Optional: eine Alternative (höchstens 500 Zeichen)"},
            "trocken": trocken(),
        },
        "required": ["plan"],
    })
}

fn schema_aufsparen_vorschlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {
                "type": "string",
                "description": "ID oder Kürzel des Fachs (aus `faecher`)",
            },
            "pruefungen": {
                "type": "array",
                "items": {"type": "string"},
                "description": "IDs der Altprüfungen dieses Fachs, die für echte Probeprüfungen aufgespart werden sollen (nur noch offene zum Üben)",
            },
            "grund": {
                "type": "string",
                "description": "Warum diese Prüfungen, eine Zeile (höchstens 200 Zeichen)",
            },
            "trocken": trocken(),
        },
        "required": ["fach", "pruefungen"],
    })
}

fn schema_zuruecksetzen_vorschlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {
                "type": "string",
                "description": "ID oder Kürzel des Fachs (aus `faecher`); weglassen heißt alle Fächer",
            },
            "vor": {
                "type": "string",
                "description": "Alles vor diesem Tag vergessen (JJJJ-MM-TT); weglassen heißt alles bis heute",
            },
            "verlauf": {
                "type": "boolean",
                "description": "Auch Verlauf und Lernzeit vergessen (Standard false)",
            },
            "grund": {
                "type": "string",
                "description": "Warum, in einem Satz (höchstens 500 Zeichen)",
            },
            "trocken": trocken(),
        },
        "required": ["grund"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "todo_anlegen",
        klasse: Klasse::Stunde,
        beschreibung:
            "Legt eine Frist oder ein To-do auf Home an (sofort sichtbar, `quelle: tutor`). \
                       `bis` nur wenn der Lernende ein Datum nennt (JJJJ-MM-TT), sonst weglassen; \
                       `fach` (ID), wenn sie zu einem Fach gehört.",
        schema: schema_todo_anlegen,
    },
    Werkzeug {
        name: "plan_lesen",
        klasse: Klasse::Lesen,
        beschreibung: "Der geschriebene Plan, der am `tag` gilt (sonst der nächste kommende): \
                       `plan` (ganz, mit IDs), `auslastung` (je Woche Lerntage verfügbar gegen \
                       verplant), `fortschritt` (geschafft je Woche und Fach aus den Logs) und \
                       offene `vorschlaege`. `plan: null` heißt: noch keiner.",
        schema: schema_plan_lesen,
    },
    Werkzeug {
        name: "plan_vorschlagen",
        klasse: Klasse::Stunde,
        beschreibung: "Legt einen Plan an oder ändert ihn, nur als Vorschlag: Der Lernende sieht \
                       vorher und nachher und drückt in der App „Übernehmen“ oder „Lassen“; bis \
                       dahin bleibt der Plan, wie er ist. Der Kern prüft den ganzen Plan und gibt \
                       den Vergleich (`vergleich`) zurück.",
        schema: schema_plan_vorschlagen,
    },
    Werkzeug {
        name: "aufsparen_vorschlagen",
        klasse: Klasse::Stunde,
        beschreibung: "Schlägt vor, eine oder mehrere Altprüfungen eines Fachs für echte \
                       Probeprüfungen aufzusparen: ändert noch keine Datei; erst nach Bestätigung \
                       des Lernenden in der App werden sie als `unberuehrt` gesperrt.",
        schema: schema_aufsparen_vorschlagen,
    },
    Werkzeug {
        name: "zuruecksetzen_vorschlagen",
        klasse: Klasse::Stunde,
        beschreibung: "Schlägt vor, den Lernstand zurückzusetzen (ein Fach oder alle, alles bis \
                       heute oder vor einem Tag): Karten, Wiederholungen und Gehirn beginnen neu, \
                       Material, Plan und Fristen bleiben. Ändert nichts; der Lernende sieht die \
                       Zahlen in Einstellungen › Lernen und entscheidet dort. Selbst \
                       zurücksetzen kannst du nie.",
        schema: schema_zuruecksetzen_vorschlagen,
    },
];
