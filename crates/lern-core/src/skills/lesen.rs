//! Reading the vault, through the filters of the bridge and of `tutorsicht`.

use serde_json::{json, Value};

use super::{leer, Klasse, Werkzeug};

fn schema_suche() -> Value {
    json!({
        "type": "object",
        "properties": {
            "text": {"type": "string"},
            "anzahl": {"type": "integer", "minimum": 1, "maximum": 20},
            "fach": {"type": "string", "description": "ID oder Kürzel des Fachs, dessen Skriptum zuerst gilt (Quellen-Rang)"},
        },
        "required": ["text"],
    })
}

fn schema_lies() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "ID aus `suche` oder `faecher`"},
            "pfad": {"type": "string", "description": "Pfad relativ zum Vault"},
        },
    })
}

fn schema_dateien_ordner() -> Value {
    json!({
        "type": "object",
        "properties": {
            "ordner": {"type": "string", "description": "Name (`T3`) oder Pfad des Ordners; leer: oberste Ebene"},
        },
    })
}

fn schema_datei_finden() -> Value {
    json!({
        "type": "object",
        "properties": {
            "text": {"type": "string", "description": "Wörter aus Datei- oder Ordnernamen"},
        },
        "required": ["text"],
    })
}

fn schema_datei_lesen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "datei": {"type": "string", "description": "`kennung` aus `dateien_ordner` oder `datei_finden`"},
            "seite": {"type": "integer", "minimum": 1, "description": "nur bei einem PDF: ab dieser Seite"},
        },
        "required": ["datei"],
    })
}

fn schema_lernstand() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {"type": "string", "description": "ID oder Kürzel"},
            "thema": {
                "type": "string",
                "description": "ID oder Titel des Themas, das er lernen will: liefert die Tabelle (höchstens 8 Zeilen: `kann_er`, `nachfragen`, `weiss_er_nicht`), „Anfang allein x von y“ und `was_wirkt` (Hinweis, kein Beweis)."
            },
            "anzahl": {"type": "integer", "minimum": 1, "maximum": 30},
        },
    })
}

fn schema_cortex_zettel() -> Value {
    json!({
        "type": "object",
        "properties": {
            "thema": {"type": "string", "description": "ID oder Titel des Themas"},
            "fach": {"type": "string", "description": "ID oder Kürzel, wenn der Titel mehrdeutig ist"},
        },
        "required": ["thema"],
    })
}

fn schema_verlauf() -> Value {
    json!({
        "type": "object",
        "properties": {
            "lektion": {"type": "string"},
            "anzahl": {"type": "integer", "minimum": 1, "maximum": 100},
        },
    })
}

fn schema_dran() -> Value {
    json!({
        "type": "object",
        "properties": {"fach": {"type": "string", "description": "ID oder Kürzel; ohne: alles"}},
    })
}

fn schema_karte() -> Value {
    json!({
        "type": "object",
        "properties": {
            "art": {"type": "string", "enum": ["thema", "lektion", "karten", "blatt", "probe"]},
            "id": {"type": "string", "description": "ID des Ziels; bei `karten` weglassen"},
            "schritt": {"type": "string", "description": "Schritt einer Lektion, wenn es einer sein soll"},
            "nr": {"type": "string", "description": "Teilaufgabe eines Blatts"},
        },
        "required": ["art"],
    })
}

fn schema_anleitung() -> Value {
    json!({
        "type": "object",
        "properties": {
            "art": {
                "type": "string",
                "description": "Inhaltsart, z. B. notiz_vorschlag, lernpfad, aufgabe, notiz; ohne: Übersicht",
            },
        },
    })
}

fn schema_notiz() -> Value {
    json!({
        "type": "object",
        "properties": {
            "notiz": {"type": "string", "description": "ID der Notiz aus `suche` oder `lies`"},
            "offen": {"type": "boolean", "description": "nur offene Einträge"},
        },
        "required": ["notiz"],
    })
}

fn schema_faehigkeit_holen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "name": {"type": "string", "enum": super::NACHLADBAR},
        },
        "required": ["name"],
    })
}

/// The description lists what can be fetched, so the model knows it without a call.
const HOLEN: &str =
    "Holt eine Fähigkeit, die hier fehlt: ihre Anleitung kommt zurück, ihre Werkzeuge hast du ab \
     dem nächsten Schritt. uebung: laufende Übung rechnen (Lösungsblatt, Hilfe, Zeitdruck); \
     probepruefung: er will eine Probeprüfung; plan: Plan, Woche, Fristen, To-dos; \
     schreiben-helfen: an einer Notiz oder einem Text schreiben; entwurf: etwas für den \
     Eingang entwerfen; erklaerung: Erklär-Kacheln bauen.";

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "faehigkeit_holen",
        klasse: Klasse::Lesen,
        beschreibung: HOLEN,
        schema: schema_faehigkeit_holen,
    },
    Werkzeug {
        name: "faecher",
        klasse: Klasse::Lesen,
        beschreibung: "Alle Fächer und Bereiche mit IDs, Themen und Terminen.",
        schema: leer,
    },
    Werkzeug {
        name: "suche",
        klasse: Klasse::Lesen,
        beschreibung: "Volltextsuche im Vault. Verdecktes fehlt in der Liste. Ein PDF kommt als `typ: pdf` mit `quelle` und `seite`, für `zeige_pdf` und einen `ausschnitt`.",
        schema: schema_suche,
    },
    Werkzeug {
        name: "lies",
        klasse: Klasse::Lesen,
        beschreibung: "Liest eine Datei des Vaults, soweit sie schon offen ist. Lösungen kommen \
                       erst nach dem eigenen Versuch.",
        schema: schema_lies,
    },
    Werkzeug {
        name: "dateien_ordner",
        klasse: Klasse::Lesen,
        beschreibung: "Was in einem Ordner seiner eigenen Dateien liegt (Skripte, Blätter, Notizen, \
                       z. B. in Google Drive), für „Was liegt im Ordner T3?“: Unterordner und \
                       Dateien mit `kennung`, Art und Cortex. Ohne `ordner` die oberste Ebene.",
        schema: schema_dateien_ordner,
    },
    Werkzeug {
        name: "datei_finden",
        klasse: Klasse::Lesen,
        beschreibung: "Sucht eine seiner eigenen Dateien nach Wörtern aus Datei- oder Ordnernamen \
                       („Blatt 5“), mit `kennung`.",
        schema: schema_datei_finden,
    },
    Werkzeug {
        name: "datei_lesen",
        klasse: Klasse::Lesen,
        beschreibung: "Liest eine seiner eigenen Dateien über die `kennung`: jede Textdatei ganz \
                       (`.md`, `.tex`, `.txt`, `.py`, `.csv` und mehr), ein PDF seitenweise aus \
                       dem Text, den die App gelesen hat. Verschieben kann der Tutor nichts.",
        schema: schema_datei_lesen,
    },
    Werkzeug {
        name: "lernstand",
        klasse: Klasse::Lesen,
        beschreibung: "Holt vor dem Start einer Lektion die Tabelle zum Thema (`thema`: ID oder Titel; höchstens 8 Zeilen `kann_er` / `nachfragen` / `weiss_er_nicht`, „Anfang allein x von y“ und `was_wirkt` als Hinweis, kein Beweis). Ohne `thema` die Übersicht je Fach. Aus den Logs gerechnet; lies dafür keine Logs oder Dateien.",
        schema: schema_lernstand,
    },
    Werkzeug {
        name: "cortex_zettel",
        klasse: Klasse::Lesen,
        beschreibung: "Der Zettel des Cortex zu einem Thema, unter 2 KB, aus Logs und Plan gerechnet: was er kann, wo es hakte, was wirkt, wie oft es geprüft wird, was die Woche plant, was du früher beobachtet hast. Hol ihn beim Themenwechsel, nicht in jeder Runde.",
        schema: schema_cortex_zettel,
    },
    Werkzeug {
        name: "verlauf",
        klasse: Klasse::Lesen,
        beschreibung: "Eigene Versuche und Ansätze des Lernenden, die neuesten zuletzt.",
        schema: schema_verlauf,
    },
    Werkzeug {
        name: "was_ist_dran",
        klasse: Klasse::Lesen,
        beschreibung: "Was als Nächstes dran ist und warum, vom Programm gerechnet.",
        schema: schema_dran,
    },
    Werkzeug {
        name: "bauanleitung",
        klasse: Klasse::Lesen,
        beschreibung: "Dieselbe Bauanleitung wie für Claude über die Brücke: Regeln, Felder und \
                       typische Fehler einer Art, ohne `art` die Übersicht. Ohne Vorbild aus dem Vault.",
        schema: schema_anleitung,
    },
    Werkzeug {
        name: "notiz_vorschlaege",
        klasse: Klasse::Lesen,
        beschreibung: "Vorschläge und Kommentare zu einer Notiz mit ihrem Stand und den Antworten \
                       des Lernenden. Vor neuen Vorschlägen lesen.",
        schema: schema_notiz,
    },
    Werkzeug {
        name: "karte_zeigen",
        klasse: Klasse::Zeigen,
        beschreibung: "Zeigt eine Karte, die mit einem Klick Lernpfad, Aufgabe, Karten, Blatt oder \
                       Probeprüfung öffnet. Das Programm prüft die ID und nimmt die Stufe aus dem Stand.",
        schema: schema_karte,
    },
];
