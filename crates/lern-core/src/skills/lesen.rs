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

fn schema_datei_bearbeiten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "datei": {"type": "string", "description": "`kennung` (oder `pfad`)"},
            "pfad": {"type": "string", "description": "Relativer Pfad (.md/.tex/.txt/.bib)"},
            "vault": {"type": "string", "description": "Name oder ID des Datei-Vaults, falls die Datei in einem Datei-Vault liegt"},
            "aktion": {"type": "string", "enum": ["ersetzen", "einfuegen", "volltext"], "description": "Art der Bearbeitung"},
            "suchen": {"type": "string"},
            "ersetzen": {"type": "string"},
            "alle": {"type": "boolean"},
            "inhalt": {"type": "string"},
            "wo": {"type": "string", "enum": ["ende", "anfang", "nach"]},
            "anker": {"type": "string"},
            "zusammenfassung": {"type": "string"},
        },
        "required": ["aktion"],
    })
}

fn schema_datei_oeffnen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "datei": {"type": "string", "description": "`kennung` (oder `pfad`)"},
            "pfad": {"type": "string", "description": "Relativer Pfad (.md/.tex/.txt/.bib)"},
            "vault": {"type": "string", "description": "Name oder ID des Datei-Vaults, falls die Datei in einem Datei-Vault liegt"},
        },
    })
}

fn schema_pdf_seiten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "quelle": {"type": "string", "description": "PDF-Quelle wie aus `suche`"},
            "von": {"type": "integer", "minimum": 1, "description": "ab Seite (>= 1)"},
            "bis": {"type": "integer", "minimum": 1, "description": "bis Seite (>= von)"},
            "eskalation": {"type": "boolean", "description": "true: >10 Seiten (40er-Teile)"},
        },
        "required": ["quelle", "von", "bis"],
    })
}

fn schema_lernstand() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {"type": "string", "description": "ID oder Kürzel"},
            "thema": {
                "type": "string",
                "description": "ID oder Titel des Themas: Tabelle `kann_er`, `nachfragen`, `weiss_er_nicht`, `was_wirkt`"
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

fn schema_cortex_frage() -> Value {
    json!({
        "type": "object",
        "properties": {
            "thema": {"type": "string", "description": "ID oder Titel des Themas"},
            "fach": {"type": "string", "description": "Optional: ID oder Kürzel, wenn der Titel mehrdeutig ist"},
        },
        "required": ["thema"],
    })
}

fn schema_vorlesungen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {"type": "string", "description": "Fach; ohne: alle"},
        },
    })
}

fn schema_vorlesung_lesen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "vorlesung": {"type": "string", "description": "ID oder Titel"},
            "fach": {"type": "string"},
            "abschnitt": {"type": "string", "description": "Nummer oder Titel"},
            "marker": {"type": "string", "description": "ID oder Nummer aus der Übersicht"},
            "sekunde": {"type": "string", "description": "h:mm:ss oder Sekunden"},
        },
        "required": ["vorlesung"],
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

fn schema_app_hilfe() -> Value {
    json!({
        "type": "object",
        "properties": {
            "stichwort": {"type": "string", "description": "Optionaler Suchbegriff"},
            "bereich": {"type": "string", "enum": ["neuigkeiten", "kuerzel", "ansichten", "alle"]},
        },
    })
}

/// The description lists what can be fetched, so the model knows it without a call.
const HOLEN: &str =
    "Holt eine Fähigkeit, die hier fehlt: ihre Anleitung kommt zurück, ihre Werkzeuge hast du ab \
     dem nächsten Schritt. kachel-vorlagen: Vorlagen für Theorie-Kacheln (Tafel-Skizze: direkt zeige_tafel), einmal je Chat; app-hilfe: Bedienung, Kürzel, Neuerungen; uebung: laufende Übung rechnen (Lösungsblatt, Hilfe, Zeitdruck); \
     probepruefung: er will eine Probeprüfung; vorlesung-aufarbeiten: er will eine Vorlesung aufarbeiten; plan: Plan, Woche, Fristen, To-dos; \
     schreiben-helfen: an einer Notiz oder einem Text schreiben; entwurf: etwas für den \
     Eingang entwerfen; erklaerung: Erklär-Kacheln bauen; karten: Karten, Varianten, Prüfungsstufen; jetzt: was als Nächstes dran ist.";

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "faehigkeit_holen",
        klasse: Klasse::Lesen,
        beschreibung: HOLEN,
        schema: schema_faehigkeit_holen,
    },
    Werkzeug {
        name: "app_hilfe",
        klasse: Klasse::Lesen,
        beschreibung: "Nur bei App-Bedienungsfragen (wo liegt X? Kürzel? Was ist neu?): liefert Ansichten, Tastenkürzel und Neuerungen.",
        schema: schema_app_hilfe,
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
        beschreibung: "Was in einem Ordner seiner eigenen Dateien liegt („Was liegt im Ordner T3?“): Unterordner und Dateien mit `kennung`. Ohne `ordner` die oberste Ebene.",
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
        beschreibung: "Liest eine seiner Dateien über die `kennung`: Textdateien ganz, ein PDF seitenweise aus dem gelesenen Text.",
        schema: schema_datei_lesen,
    },
    Werkzeug {
        name: "datei_bearbeiten",
        klasse: Klasse::Stunde,
        beschreibung: "Bearbeitet oder erstellt eine `.md`-, `.tex`-, `.txt`- oder `.bib`-Datei im Vault oder in seinen freigegebenen Ordnern (`ersetzen`, `einfuegen`, `volltext`) mit atomischem Schreiben und 1-Klick-Rückgängig. Nur auf ausdrückliche Bitte des Nutzers aufrufen.",
        schema: schema_datei_bearbeiten,
    },
    Werkzeug {
        name: "datei_oeffnen",
        klasse: Klasse::Zeigen,
        beschreibung: "Öffnet eine vorhandene `.md`-, `.tex`-, `.txt`- oder `.bib`-Datei direkt im Editor der App.",
        schema: schema_datei_oeffnen,
    },
    Werkzeug {
        name: "pdf_seiten",
        klasse: Klasse::Lesen,
        beschreibung: "Lädt gezielt die PDF-Seiten `von`–`bis` (frisch geprüft). Ohne `eskalation` max. 10; mit `eskalation: true` größere Bereiche in 40er-Abschnitten (`weiter_ab_seite`).",
        schema: schema_pdf_seiten,
    },
    Werkzeug {
        name: "lernstand",
        klasse: Klasse::Lesen,
        beschreibung: "Vor einer Lektion die Tabelle zum `thema` (`kann_er`, `nachfragen`, `weiss_er_nicht`, „Anfang allein x von y“, `was_wirkt` als Hinweis); ohne `thema` die Übersicht je Fach. Aus den Logs gerechnet; lies keine Logs.",
        schema: schema_lernstand,
    },
    Werkzeug {
        name: "cortex_zettel",
        klasse: Klasse::Lesen,
        beschreibung: "Der Zettel des Cortex zu einem Thema, aus Logs und Plan gerechnet: was er kann, wo es hakte, was wirkt, was die Woche plant, was du beobachtet hast. Beim Themenwechsel holen, nicht jede Runde.",
        schema: schema_cortex_zettel,
    },
    Werkzeug {
        name: "cortex_frage",
        klasse: Klasse::Lesen,
        beschreibung: "Schnelle Abfrage vor Lektion oder Übung aus Gehirn und Logs: Langzeit-Stand (was sitzt/wackelt/fehlt), Kurzzeit-Stand (gerade geübt, Vorwissen-Check), Hänger, was wirkt und was gekürzt oder gestrichen werden kann.",
        schema: schema_cortex_frage,
    },
    Werkzeug {
        name: "vorlesungen",
        klasse: Klasse::Lesen,
        beschreibung: "Aufgenommene Vorlesungen mit offenen Markern.",
        schema: schema_vorlesungen,
    },
    Werkzeug {
        name: "vorlesung_lesen",
        klasse: Klasse::Lesen,
        beschreibung: "Übersicht einer Vorlesung mit Abschnitten und Markern; mit `abschnitt` der Text des Abschnitts, mit `marker` oder `sekunde` zwei Minuten davor und danach. Nie alles lesen.",
        schema: schema_vorlesung_lesen,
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
