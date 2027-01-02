//! What the tutor reads of a text of the writing coach (0.8.30, T2) and the verified physics
//! plot tools (`plot_spec_schreiben`, `plot_ergebnis_lesen`, Karte 3565). Same core logic as the
//! bridge; the AI never types raw measurement numbers into `.tex`.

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

fn schema_plot_spec_schreiben() -> Value {
    json!({
        "type": "object",
        "properties": {
            "projekt_pfad": {
                "type": "string",
                "description": "Pfad des LaTeX-/Protokoll-Projekts relativ zum Vault (z. B. `protokolle/pendel`). Kein `..`, kein führender `/`.",
            },
            "name": {
                "type": "string",
                "description": "Plot-Name (`[A-Za-z0-9._-]`, ohne `..`). Schreibt nach `plots/<name>.plot.json`.",
            },
            "spec": {
                "type": "object",
                "description": "Deklarative `PlotSpec` (`template`, `rohdatei` unter `daten/`, `spalten`, `x_einheit`, `y_einheit`, optional `fit`, `excluded_points` mit `grund`, `derived`, `type_b`, `vorlaeufer_fits`).",
            },
            "ausfuehren": {
                "type": "boolean",
                "description": "true (Standard): nach dem Speichern sofort den deterministischen Plot-Motor ausführen. false: nur prüfen und speichern.",
            },
        },
        "required": ["projekt_pfad", "name", "spec"],
    })
}

fn schema_plot_ergebnis_lesen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "projekt_pfad": {
                "type": "string",
                "description": "Pfad des LaTeX-/Protokoll-Projekts relativ zum Vault.",
            },
            "name": {
                "type": "string",
                "description": "Plot-Name (`[A-Za-z0-9._-]`, ohne `..`). Liest `plots/<name>.provenance.json` und Makros aus `generiert/werte.tex`.",
            },
        },
        "required": ["projekt_pfad", "name"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "schreib_marken",
        klasse: Klasse::Lesen,
        beschreibung: "Die Marken eines Textes, wie der Schreib-Coach sie zeigt (ohne KI): je Marke `start`, `end`, `word`, `art`, `frage`, `right`. Für „Hausübung 4“: erst hier nachsehen, dann über seine Stellen sprechen, ohne für ihn zu schreiben.",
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
    Werkzeug {
        name: "plot_spec_schreiben",
        klasse: Klasse::Stunde,
        beschreibung: "Validiert eine deklarative Physik-Plot-Spec (`PlotSpec`: `rohdatei` unter `daten/`, Einheiten, Fit-Modell, `derived`-DAG, `excluded_points` mit `grund`), schreibt `plots/<name>.plot.json` atomar und führt bei `ausfuehren: true` den deterministischen Plot-Motor aus. Liefert `pruefsiegel`, `provenance` und die generierten LaTeX-Makros aus `generiert/werte.tex`. Tippe niemals Messwerte, Fit-Parameter oder Unsicherheiten manuell in `.tex` ab.",
        schema: schema_plot_spec_schreiben,
    },
    Werkzeug {
        name: "plot_ergebnis_lesen",
        klasse: Klasse::Lesen,
        beschreibung: "Liest `plots/<name>.provenance.json` (`pruefsiegel`, `n_punkte`, `chi2_red`, `freiheitsgrade`, `fehler`) und die generierten LaTeX-Makros aus `generiert/werte.tex` (nur lesend), um echte, geprüfte Plot-Resultate zu besprechen und Makros korrekt zu referenzieren.",
        schema: schema_plot_ergebnis_lesen,
    },
];
