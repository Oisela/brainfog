//! Tasks, help in stages, the state of a sheet, proofs and the session.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};

fn schema_beleg() -> Value {
    json!({
        "type": "object",
        "properties": {
            "knoten": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 3, "description": "IDs aus `lernstand`"},
            "ergebnis": {"type": "string", "enum": ["richtig", "teilweise", "falsch"]},
            "hilfe": {"description": "0 bis 3 (Stufe des Hinweises) oder \"vorgerechnet\""},
            "form": {"type": "string", "enum": ["frage", "schritt", "erklaeren"]},
            "fehler": {"type": "string", "enum": ["verstaendnis", "fluechtig"]},
            "fehlkonzept": {"type": "string", "enum": ["vorzeichen", "einheit", "unzulaessige_naeherung", "bezugssystem", "faktor", "grenzen", "konzept"]},
            "fehlkonzept_zeile": {"type": "string", "description": "fehlerhafte Zeile (≤200 Z.)"},
            "rechenschritt": {"type": "string", "description": "Rechenschritt oder Kette (`von -> nach`)"},
            "sitzung": {"type": "string", "description": "aus dem ersten `beleg_melden`; beim ersten weglassen"},
            "aufgabe": {"type": "string", "description": "`aufgabe.id` aus `aufgabe_stellen`, wenn es um sie ging"},
            "trocken": trocken(),
        },
        "required": ["knoten", "ergebnis"],
    })
}

fn schema_aufgabe_stellen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "lektion": {"type": "string", "description": "ID einer Lektion"},
            "schritt": {"type": "string", "description": "ID des Schritts; ohne: die nächste"},
            "text": {"type": "string", "description": "statt `lektion`: die Aufgabe als Text"},
            "loesung": {"type": "string", "description": "zu `text`, falls es eine gibt"},
            "vom_tutor": {"type": "boolean", "description": "`text` ist von dir, nicht mitgebracht"},
            "thema": {"type": "string", "description": "eine Zeile, für eine neue Sitzung"},
            "sitzung": {"type": "string", "description": "aus einer früheren Antwort; ohne: neue Sitzung"},
            "trocken": trocken(),
        },
    })
}

fn schema_hilfe(stufe: bool) -> Value {
    let mut s = json!({
        "type": "object",
        "properties": {
            "aufgabe": {"type": "string", "description": "`aufgabe.id` aus `aufgabe_stellen`"},
            "versuch": {"type": "string", "description": "sein Versuch seither, knapp"},
            "weiss_nicht": {"type": "boolean", "description": "kommt nicht weiter (zählt als Versuch)"},
            "text": {"type": "string", "description": "dein Text, wo die Aufgabe keinen fertigen hat"},
            "trocken": trocken(),
        },
        "required": ["aufgabe"],
    });
    if stufe {
        s["properties"]["stufe"] = json!({"type": "integer", "minimum": 1, "maximum": 3, "description": "die nächste, aus der letzten Antwort"});
    }
    s
}

fn schema_hinweis() -> Value {
    schema_hilfe(true)
}

fn schema_vorrechnen() -> Value {
    let mut s = schema_hilfe(false);
    s["properties"]["text"]["description"] = json!("der eine Schritt, den du vorrechnest");
    s["required"] = json!(["aufgabe", "text"]);
    s
}

fn schema_loesung() -> Value {
    schema_hilfe(false)
}

fn schema_beleg_zurueck() -> Value {
    json!({
        "type": "object",
        "properties": {
            "beleg": {"type": "string", "description": "`beleg` aus der Antwort von `beleg_melden`"},
            "trocken": trocken(),
        },
        "required": ["beleg"],
    })
}

fn schema_blatt_stand() -> Value {
    json!({
        "type": "object",
        "properties": {
            "blatt": {"type": "string", "description": "ID des Blatts"},
            "nr": {"type": "string", "description": "Teilaufgabe, z. B. 1a"},
            "stand": {"type": "string", "enum": ["allein", "hilfe", "offen"]},
            "ansatz": {"type": "string", "description": "sein Ansatz in seinen Worten, höchstens 2000 Zeichen"},
            "trocken": trocken(),
        },
        "required": ["blatt", "nr", "stand"],
    })
}

fn schema_uebung_starten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "text": {"type": "string", "description": "seine Worte oder der Pfad aus der Rückfrage"},
            "theorie_zuerst": {"type": "boolean", "description": "er will zuerst die Theorie"},
            "schreibort": {"type": "string", "enum": ["app", "papier"], "description": "ohne: app"},
            "cortex": {"type": "string", "description": "Cortex aus dem Kontext; ohne: alle"},
            "trocken": trocken(),
        },
        "required": ["text"],
    })
}

fn schema_ansatz_bewerten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards der Übung"},
            "stimmt": {"type": "boolean", "description": "führt sein Anfang zum Ziel (auch ein anderer Weg als die Musterlösung)"},
            "satz": {"type": "string", "description": "sein Satz, wörtlich"},
            "trocken": trocken(),
        },
        "required": ["brett", "stimmt", "satz"],
    })
}

fn schema_kette_bewerten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "schritt": {"type": "string", "description": "Kennung des Schritts aus dem Auftrag (Karte, Variante oder alte Aufgabe)"},
            "urteil": {"type": "string", "enum": ["allein", "nachfrage", "korrigiert"]},
            "brett": {"type": "string", "description": "nur beim Ansatz: ID des Whiteboards aus dem Auftrag"},
            "thema": {"type": "string", "description": "nur beim Ansatz: Thema aus dem Auftrag"},
            "satz": {"type": "string", "description": "nur beim Ansatz: sein Satz, wörtlich"},
            "trocken": trocken(),
        },
        "required": ["schritt", "urteil"],
    })
}

fn schema_nachuebung_bewerten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "probe": {"type": "string", "description": "Probeprüfung aus dem Auftrag"},
            "nr": {"type": "string", "description": "Teilaufgabe aus dem Auftrag"},
            "urteil": {"type": "string", "enum": ["allein", "nachfrage", "korrigiert"]},
            "brett": {"type": "string", "description": "nur beim Ansatz: ID des Whiteboards aus dem Auftrag"},
            "satz": {"type": "string", "description": "nur beim Ansatz: sein Satz, wörtlich"},
            "trocken": trocken(),
        },
        "required": ["probe", "nr", "urteil"],
    })
}

fn schema_lektion_starten() -> Value {
    json!({
        "type": "object",
        "properties": {
            "was": {"type": "string", "description": "das Thema aus seinem Satz, eine Zeile"},
            "cortex": {"type": "string", "description": "Cortex aus dem Kontext; ohne: alle"},
            "seite": {"type": "string", "enum": ["start", "quellen"], "description": "nach seiner Wahl: `start` mit diesen Quellen, `quellen` anpassen; ohne: nur suchen"},
            "quellen": {"type": "array", "items": {"type": "string"}, "description": "nur bei seiner Auswahl: Pfade oder Kennungen aus der ersten Antwort"},
            "trocken": trocken(),
        },
        "required": ["was"],
    })
}

fn schema_sitzung() -> Value {
    let punkte = json!({
        "type": "array",
        "description": "je Frage oder Aufgabe",
        "items": {"type": "object", "properties": {"text": {"type": "string"}, "knoten": {"type": "string"}, "hilfe": {"type": "boolean"}}, "required": ["text"]},
    });
    json!({
        "type": "object",
        "properties": {
            "thema": {"type": "string", "description": "eine Zeile"},
            "knoten": {"type": "array", "items": {"type": "string"}},
            "sass": punkte,
            "nicht": punkte,
            "zusammenfassung": {"type": "string", "description": "seine Worte, dazu was sitzt und was wackelt"},
            "trocken": trocken(),
        },
        "required": ["thema", "zusammenfassung"],
    })
}

fn brett_der_uebung() -> Value {
    json!({"type": "string", "description": "ID des Whiteboards der Übung; ohne: die offene Übung aus `wo_bin_ich`"})
}

fn schema_loesungsblatt_schreiben() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "zeile": {
                "type": "object",
                "description": "die Zeile: `art` mit ihren Feldern, dazu `herkunft`",
                "properties": {
                    "art": {"type": "string", "enum": ["satz", "formel", "kette", "ergebnis"]},
                    "text": {"type": "string", "description": "bei `satz`: ein Satz, Formeln in `$…$`"},
                    "formel": {"type": "string", "description": "bei `formel` und `ergebnis`: genau eine Formel `$…$`"},
                    "nr": {"type": "string", "description": "bei `formel`: Nummer, nur wenn sie später genannt wird"},
                    "formeln": {"type": "array", "items": {"type": "string"}, "description": "bei `kette`: 2 bis 20 Glieder, je eine Formel `$…$`"},
                    "stufe": {"type": "string", "enum": ["schluss", "zwischen"], "description": "bei `ergebnis`: Schlusswert oder Zwischenwert"},
                    "herkunft": {"type": "string", "description": "`angesagt` (er hat sie gesagt, nach `zeile_angesagt`), `hilfe:3` oder `hilfe:4` (je Bitte um Leitfrage oder ersten Schritt genau eine Zeile; Skriptum und Theorie bringen keine), `zeitdruck` (nach seinem „Zeitdruck“) oder `tutor_hinweis` (nur mit `ersetzt`: eine Korrektur)"},
                    "skript": {
                        "type": "object",
                        "description": "die Stelle im Skriptum, nur an Formeln",
                        "properties": {
                            "quelle": {"type": "string", "description": "Quellen-ID oder Pfad des PDFs"},
                            "seite": {"type": "integer", "minimum": 1, "description": "Seite ab 1"},
                        },
                        "required": ["quelle", "seite"],
                    },
                },
                "required": ["art", "herkunft"],
            },
            "abschnitt": {
                "type": "object",
                "description": "nur für einen neuen Abschnitt am Ende, die Zeile ist seine erste; ohne: unten an den letzten",
                "properties": {
                    "art": {"type": "string", "enum": ["gegeben", "gesucht", "schritt"]},
                    "aufgabe": {"type": "string", "description": "z. B. `1`"},
                    "teil": {"type": "string", "description": "z. B. `a`, nur mit `aufgabe`"},
                    "titel": {"type": "string", "description": "nur bei `schritt`: die Überschrift"},
                },
                "required": ["art"],
            },
            "ersetzt": {"type": "string", "description": "ID einer Zeile: ersetzt sie an ihrer Stelle (Marke „geändert“), statt anzuhängen"},
            "sprache": {"type": "string", "enum": ["de", "en"], "description": "nur bei der ersten Zeile: die Sprache des Aufgabenblatts"},
            "trocken": trocken(),
        },
        "required": ["zeile"],
    })
}

fn schema_zeile_angesagt() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "satz": {"type": "string", "description": "seine Zeile, wörtlich"},
            "formel": {"type": "string", "description": "seine Zeile als genau eine Formel `$…$`, so wie er sie gesagt hat; das Programm vergleicht sie mit der verdeckten Lösung"},
            "bestaetigt": {"type": "boolean", "description": "true, wenn du fachlich bestätigt hast, dass seine Antwort mathematisch äquivalent und richtig ist (z. B. andere Schreibweise, normierter Faktor wie |f|^2 = 1 oder anderer Weg): deckt die passende verdeckte Zeile/Stufe auf"},
            "zeile": {"type": "string", "description": "optional zusammen mit `bestaetigt: true`: ID einer verdeckten Zeile dieser Teilaufgabe, bis zu der aufgedeckt wird"},
            "schicht": {"type": "string", "enum": ["ansatz", "zwischen", "ergebnis"], "description": "optional zusammen mit `bestaetigt: true`: Zielschicht dieser Teilaufgabe, bis zu der aufgedeckt wird"},
            "trocken": trocken(),
        },
        "required": ["satz"],
    })
}

fn schema_uebung_theorie() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "trocken": trocken(),
        },
    })
}

fn schema_uebung_hilfe() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "stufe": {"type": "integer", "minimum": 1, "maximum": 4, "description": "nur wenn er eine nennt: 1 Skriptum, 2 Theorie zur ganzen Aufgabe, 3 Leitfrage, 4 erster Schritt; ohne: die nächste"},
            "spaeter": {"type": "boolean", "description": "nur wenn der Auftrag das Skriptum anbietet und er „später“ sagt: kein Hilfeschritt, offener Punkt für den Abschluss"},
            "trocken": trocken(),
        },
    })
}

fn schema_uebung_rechenfehler() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "formeln": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 40, "description": "seine Zeilen in seiner Reihenfolge, je eine Formel `$…$`"},
            "trocken": trocken(),
        },
        "required": ["formeln"],
    })
}

fn schema_nur_brett() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "trocken": trocken(),
        },
    })
}

fn schema_uebung_teilaufgaben() -> Value {
    json!({
        "type": "object",
        "properties": {"brett": brett_der_uebung()},
    })
}

fn schema_rechnen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "ausdruck": {"type": "string", "description": "der Ausdruck mit Symbolen, z. B. `m*g*h` oder `x^2*sin(x)`"},
            "schritte": {"type": "array", "items": {"type": "string"}, "description": "statt `ausdruck`: A, Zwischenschritte, B, z. B. [\"(a+b)^2\", \"a^2+2ab+b^2\"]"},
            "symbole": {"type": "array", "items": {"type": "string"}, "description": "die Symbole der `schritte`"},
            "werte": {"type": "object", "additionalProperties": {"type": "string"}, "description": "Symbol → Zahl mit Einheit, z. B. {\"m\": \"2 kg\", \"g\": \"9.81 m/s^2\"}"},
            "ziel": {"type": "string", "description": "Einheit des Ergebnisses, z. B. `kJ`; ohne: SI-Basiseinheiten"},
            "variable": {"type": "string", "description": "nur für ein Integral: die Integrationsvariable; ohne: einsetzen"},
            "von": {"type": "string", "description": "untere Grenze, mit `variable`"},
            "bis": {"type": "string", "description": "obere Grenze"},
        },
    })
}

fn schema_uebung_erklaeren() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "urteil": {"type": "string", "enum": ["ohne_korrektur", "mit_korrektur", "uebersprungen"], "description": "erst wenn er fertig ist oder überspringt; ohne: der Auftrag zum Zuhören"},
            "punkte": {"type": "array", "items": {"type": "integer", "minimum": 1}, "description": "mit `urteil`: Nummern der Feynman-Punkte aus dem Auftrag, die er selbst gesagt hat"},
            "trocken": trocken(),
        },
    })
}

fn schema_loesungsblatt_hinweis() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": brett_der_uebung(),
            "zeile": {"type": "string", "description": "ID der Zeile auf dem Blatt"},
            "ausschnitt": {"type": "string", "description": "der eingekreiste Teil, wörtlich wie in ihrer Formel"},
            "text": {"type": "string", "description": "dein Hinweis, kurz, LaTeX in `$…$`"},
            "trocken": trocken(),
        },
        "required": ["zeile", "text"],
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "beleg_melden",
        klasse: Klasse::Stunde,
        beschreibung: "Sofort nach jeder Frage und jedem Lösungsschritt: `knoten` (1 bis 3 aus \
                       `lernstand`), `ergebnis`, `hilfe`. Zählt sofort im Lernstand. Gib `sitzung` \
                       aus der ersten Antwort danach mit.",
        schema: schema_beleg,
    },
    Werkzeug {
        name: "tutor_beleg_zurueck",
        klasse: Klasse::Stunde,
        beschreibung: "Nimmt einen eigenen Beleg zurück, der falsch war: `beleg` aus der Antwort \
                       von `beleg_melden`. Er zählt dann nirgends mehr; gelöscht wird nichts.",
        schema: schema_beleg_zurueck,
    },
    Werkzeug {
        name: "aufgabe_stellen",
        klasse: Klasse::Stunde,
        beschreibung:
            "Stellt eine Aufgabe zum Üben, aus einer Lektion oder als `text`. Antwort: `aufgabe` und `sitzung`. Hilfe nur über `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen`.",
        schema: schema_aufgabe_stellen,
    },
    Werkzeug {
        name: "hinweis_geben",
        klasse: Klasse::Stunde,
        beschreibung:
            "Der nächste Hinweis zur Aufgabe, Stufe 1 bis 3, eine nach der anderen, erst \
                       nach seinem Versuch (`versuch` oder `weiss_nicht`). Eine fertige Stufe geht \
                       vor, sonst deine aus `text`.",
        schema: schema_hinweis,
    },
    Werkzeug {
        name: "schritt_vorrechnen",
        klasse: Klasse::Stunde,
        beschreibung:
            "Hält fest, dass du einen Schritt vorrechnest (`text`), erst nach seinem Versuch und solange die Lösung zu ist. Führt sein Ansatz zum Ziel, rechne auf seinem Weg weiter. Zählt als Hilfe.",
        schema: schema_vorrechnen,
    },
    Werkzeug {
        name: "loesung_zeigen",
        klasse: Klasse::Stunde,
        beschreibung: "Öffnet die Lösung der Aufgabe, erst nach seinem Versuch. Hat sie keine, \
                       schreibst du sie in `text`; sie gilt dann als ungeprüft.",
        schema: schema_loesung,
    },
    Werkzeug {
        name: "blatt_stand",
        klasse: Klasse::Stunde,
        beschreibung: "Nach jeder Teilaufgabe eines Übungsblatts, wie sie ging: `hilfe`, sobald \
                       von dir ein Anstoß, Hinweis, Fehlerort, Teilschritt oder die Lösung kam, \
                       sonst `allein`.",
        schema: schema_blatt_stand,
    },
    Werkzeug {
        name: "uebung_starten",
        klasse: Klasse::Stunde,
        beschreibung:
            "Will er ein Blatt rechnen: `text` seine Worte. Das Programm sucht das Blatt, die App öffnet das Fenster der Übung. Passt keines oder mehrere, frag nach.",
        schema: schema_uebung_starten,
    },
    Werkzeug {
        name: "ansatz_bewerten",
        klasse: Klasse::Stunde,
        beschreibung: "Nur in der Übung, wenn der Auftrag es sagt: dein Urteil über seinen Anfang \
                       einer Teilaufgabe, `stimmt` und `satz` wörtlich. Das Programm zählt ihn und \
                       sagt, wie es weitergeht (erste Zeile auf seinem Weg oder nächste Hilfe).",
        schema: schema_ansatz_bewerten,
    },
    Werkzeug {
        name: "kette_bewerten",
        klasse: Klasse::Stunde,
        beschreibung: "Nur in der Karten-Kette, wenn der Auftrag es sagt: dein Urteil über seine Antwort auf einen Schritt. Das Programm zählt es; die App stellt den nächsten.",
        schema: schema_kette_bewerten,
    },
    Werkzeug {
        name: "nachuebung_bewerten",
        klasse: Klasse::Stunde,
        beschreibung: "Nur bei einer Nachübung zu einem Fehler der Probeprüfung, wenn der Auftrag es sagt: dein Urteil über seine Antwort auf deine Variante. Das Programm bucht es.",
        schema: schema_nachuebung_bewerten,
    },
    Werkzeug {
        name: "lektion_starten",
        klasse: Klasse::Stunde,
        beschreibung:
            "Will er eine Lektion: zuerst ohne `seite`, das Programm sucht die Quellen im Cortex. Nenn sie und frag: mit diesen, frei ohne Quellen, oder anpassen. Dann mit `seite`; die App öffnet das Lektion-Fenster. Frei: plane wie sonst.",
        schema: schema_lektion_starten,
    },
    Werkzeug {
        name: "loesungsblatt_schreiben",
        klasse: Klasse::Stunde,
        beschreibung: "Eine Zeile aufs Lösungsblatt der Übung: unten anhängen, mit `abschnitt` \
                       als erste eines neuen Abschnitts, mit `ersetzt` an ihrer Stelle. Nur mit \
                       ihrem Eintrag (`herkunft`): seine angesagte Zeile, Hilfe, die er verlangt \
                       hat, oder sein „Zeitdruck“. Sonst lehnt das Programm ab und sagt, was \
                       fehlt; dann warte auf ihn.",
        schema: schema_loesungsblatt_schreiben,
    },
    Werkzeug {
        name: "zeile_angesagt",
        klasse: Klasse::Stunde,
        beschreibung: "Er sagt eine Zeile der Lösung (auch Gegeben und Gesucht): `satz` \
                       wörtlich, mit `formel` als `$…$`. Steht die Lösung verdeckt auf dem \
                       Blatt, vergleicht das Programm und deckt bei einem Treffer auf — bei \
                       mathematisch äquivalenter, aber anders geschriebener Antwort mit \
                       `bestaetigt: true` (optional `zeile` oder `schicht`); sonst danach genau \
                       diese eine Zeile mit `loesungsblatt_schreiben`, `herkunft` `angesagt`. \
                       Die Antwort sagt, was gilt.",
        schema: schema_zeile_angesagt,
    },
    Werkzeug {
        name: "uebung_hilfe",
        klasse: Klasse::Stunde,
        beschreibung: "Nur auf sein Wort „Hilfe“: die nächste Stufe, oder mit `stufe` die, die \
                       er nennt („zeig mir den ersten Schritt“: 4). Antwort: dein Auftrag.",
        schema: schema_uebung_hilfe,
    },
    Werkzeug {
        name: "uebung_theorie",
        klasse: Klasse::Stunde,
        beschreibung: "Will er in der laufenden Übung die Theorie („zuerst Theorie“, „erklär \
                       mir erst die Theorie“): die kurze Lektion zur Theorie der Aufgabe, ein \
                       Schritt je Weiter, danach geht es bei derselben Teilaufgabe weiter. \
                       Antwort: dein Auftrag.",
        schema: schema_uebung_theorie,
    },
    Werkzeug {
        name: "uebung_zeitdruck",
        klasse: Klasse::Stunde,
        beschreibung: "Nur auf sein Wort („Zeitdruck“, „zeig mir die Lösung“), nie selbst \
                       vorschlagen: deckt genau die aktuelle Teilaufgabe auf dem offenen \
                       Lösungsblatt auf (nie per `suche`/`zeige_pdf` ein PDF öffnen), wird \
                       gezählt. Antwort: dein Auftrag.",
        schema: schema_nur_brett,
    },
    Werkzeug {
        name: "uebung_rechenfehler",
        klasse: Klasse::Stunde,
        beschreibung: "Stimmt sein Ergebnis nicht: seine Zeilen als `formeln`. Das Programm \
                       vergleicht sie mit der vorbereiteten Lösung und nennt die erste Zeile, \
                       die abweicht. Zeig nur auf sie; rechne nicht vor, deck nichts auf.",
        schema: schema_uebung_rechenfehler,
    },
    Werkzeug {
        name: "uebung_erklaeren",
        klasse: Klasse::Stunde,
        beschreibung: "Er erklärt die fertige Teilaufgabe: ohne `urteil` der Auftrag zum \
                       Zuhören, danach mit `urteil`, wie es ging (oder `uebersprungen`).",
        schema: schema_uebung_erklaeren,
    },
    Werkzeug {
        name: "uebung_teilaufgaben",
        klasse: Klasse::Lesen,
        beschreibung: "Stand jeder Teilaufgabe der Übung: welche dran ist (`jetzt`), Hilfe, \
                       Zeitdruck, fertig, erklärt.",
        schema: schema_uebung_teilaufgaben,
    },
    Werkzeug {
        name: "rechnen",
        klasse: Klasse::Lesen,
        beschreibung: "Zahlen mit Einheiten einsetzen oder ein Integral numerisch prüfen \
                       (mit `variable`, `von`, `bis`). Die Zahl und ihre Einheit kommen aus dem \
                       Programm, nicht von dir. Umformung A→B: `schritte` (A, jeder Zwischenschritt, \
                       B), das Programm prüft jeden. Spätestens beim zweiten Nachfragen zu A→B \
                       zuerst das, dann die Schritte aufs Brett.",
        schema: schema_rechnen,
    },
    Werkzeug {
        name: "loesungsblatt_hinweis",
        klasse: Klasse::Stunde,
        beschreibung: "Ein Hinweisfeld an einer Zeile des Lösungsblatts, mit `ausschnitt` am \
                       eingekreisten Teil ihrer Formel. Seine Notizen dort änderst du nie.",
        schema: schema_loesungsblatt_hinweis,
    },
    Werkzeug {
        name: "tutor_sitzung_eintragen",
        klasse: Klasse::Stunde,
        beschreibung: "Einmal am Ende der Stunde: `thema`, `zusammenfassung`, dazu `sass` und \
                       `nicht` je Frage mit ihrem Knoten. Was schon mit `beleg_melden` gemeldet \
                       ist, zählt nicht doppelt.",
        schema: schema_sitzung,
    },
];
