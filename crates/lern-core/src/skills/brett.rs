//! The whiteboard: tiles, blocks, templates, its name, and the PDF beside it.

use serde_json::{json, Value};

use super::{trocken, Klasse, Werkzeug};
use crate::bretter::kacheln::{FEST, ZEICHEN};
use crate::bretter::{arten, block, MAX_KASTEN_TITEL, MAX_SATZ};

/// The colours and sizes the core takes (`bretter::Farbe`, `bretter::Groesse`), for the schemas.
pub(super) const FARBEN: &[&str] = &[
    "accent",
    "gruen",
    "orange",
    "pink",
    "rot",
    "ink",
    "muted",
    "gelb",
    "blau",
    "himmelblau",
    "tuerkis",
    "hellgruen",
    "mint",
    "sand",
    "pfirsich",
    "rosa",
    "lila",
    "lavendel",
];
pub(super) const GROESSEN: &[&str] = &["klein", "normal", "gross"];

fn schema_brett_lege() -> Value {
    let elemente = [
            "Ohne `id` und ohne Koordinaten: den Platz bestimmt das Programm. Ohne Angabe liegt das erste unter allem, jedes weitere rechts daneben (ab rund 100 Einheiten neue Reihe). Sonst genau eines von: `neben` (rechts neben diesem Element; mit `zeile` auf Höhe dieser Zeile einer rechnung: Nebenrechnung), `unter` (darunter), `an` (an einer Zeichnung, also pfad, kasten oder bild: Beschriftung oder weiterer Teil der Skizze; `punkt`: [x, y] in ihrem Feld 0–100, ein pfad, kasten oder bild sitzt mit seiner Mitte darauf, alles andere mit seiner linken oberen Ecke; ohne: rechts daneben), je ID oder Nummer eines früheren Elements dieses Aufrufs (1 = erstes). `feld` A–D. `b`, `h` in Brett-Einheiten (zu sehen rund 100 × 50). Arten: text {text,groesse?,b?} (Merksatz, höchstens 80 Zeichen ohne Formeln), formel {formel (genau eine $…$),herkunft,marke?} oder {zeilen:[{formel,text? (zwei, drei Wörter),herkunft,marke?}] 2–8} (zusammen erklärte Formeln in einer Kachel), zeile {rechnung (Kürzel aus a-z, 0-9 und -, gleich für alle Zeilen einer Rechnung),formel,warum?,herkunft,marke?}, kasten {b,h,titel?}, pfeil {an,von:[x,y],nach:[x,y] (im Feld 0–100 der Zeichnung `an`),text?}, pfad {b,h,d (SVG-Pfad im Feld 0–100, gestreckt auf b × h; Kreis mit b = h: M 50 2 A 48 48 0 1 1 49.9 2 Z),gestrichelt?,fuellen?}, tafel, applet, lektion {b,h,ziel (ID aus suche/lies)}, notiz, pdf {b,h,ziel (Kennung aus datei_finden)}, brett {b,h,ziel (ID eines anderen Whiteboards)}, loesungsblatt {b,h,ziel (ID eines Lösungsblatts)}, web {b,h,url (http(s)-Adresse),titel?}, gruppe {b,h,titel?} (Rahmen), ausschnitt {b,h,quelle (ID unter quellen/ oder PDF-Pfad),seite,bereich:{x,y,b,h} in Anteilen der Seite,text (Ersatz)}, bild {b,h,pfad (Bild unter anhang/ im Vault: png, jpg, webp, svg),text? (was es zeigt)}, frage {b,h,text,optionen:[{text,erklaerung?}] 2–5,richtig:[Index ab 0]}, rechnung {zeilen:[{links,rechts,zeichen? (eines von ",
            &ZEICHEN.join(" "),
            "; ohne: =),warum? (zwei, drei Wörter),ausfuehrlich? (true: Zwischenschritt, den die Detailstufe „kurz“ weglässt),einsetzen? (ID oder Nummer der Nebenformel),herkunft,marke?}] (links und rechts je genau ein $…$, neue Zeile = aendere mit der ganzen Liste),titel?,b?}, ", "graph {b,h,funktionen:[{ausdruck (Rechenausdruck aus `variable`, `regler`-Namen, Zahlen, + - * / ^ ( ) und nur ",
            &FEST.join(" "),
            "; kein min, max, LaTeX),name?,farbe?}],x_achse:{von,bis,name?,einheit?},y_achse:{von,bis,name?,einheit?},variable?,regler?:[{name,von,bis,wert,schritt?}],titel?,groesse?}, tabelle {b,h,spalten:[{name,einheit?}],zeilen:[[je Spalte eine Zahl oder ein Text]],graph? (ID einer graph-Kachel oder ihre Nummer in diesem Aufruf),titel?}, dreid {b,h,koerper?:[{form: kugel|quader|zylinder,ort:[x,y,z],mass:[x,y,z],farbe?}],pfeile?:[{von:[x,y,z],nach:[x,y,z],farbe?,text?}],feld?:{x,y,z (Rechenausdrücke),gitter?},bereich?,regler?,titel?}, strich {an,punkte:[[x,y],…] (im Feld der Zeichnung `an`),breite?}; farbe und groesse wie im Schema",
            ". herkunft jeder Formel: die Stelle im Skriptum {datei oder pdf, seite?, abschnitt?} oder \"hergeleitet\"; marke auswendig, formelblatt oder hergeleitet, ohne schlägt das Programm sie aus dem Fach vor",
        ].concat();
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID; ohne: wie in der Beschreibung, mit `lektion` deren Brett"},
            "lektion": {"type": "string", "description": "ID; ohne: die in der App offene"},
            "thema": {"type": "string", "description": "ID, für ein neues Whiteboard ohne Lektion"},
            "schritt": {"type": "integer", "minimum": 1, "description": "für alle `elemente`: die nächste nach `schritte`"},
            "satz": {"type": "string", "maxLength": MAX_SATZ, "description": "Untertitel, nur mit `schritt`: sprechbar, ohne LaTeX und $ \\ ^ _ { }"},
            "elemente": {
                "type": "array",
                "description": elemente,
                "items": {
                    "type": "object",
                    "properties": {
                        "art": {"type": "string"},
                        "farbe": {"type": "string", "enum": FARBEN},
                        "groesse": {"type": "string", "enum": GROESSEN},
                        "titel": {"type": "string", "maxLength": MAX_KASTEN_TITEL},
                    },
                    "required": ["art"],
                },
            },
            "verbinde": {
                "type": "array",
                "description": "`von`, `nach`: ID oder Nummer (1 = erstes)",
                "items": {
                    "type": "object",
                    "properties": {
                        "von": {},
                        "nach": {},
                        "text": {"type": "string"},
                    },
                    "required": ["von", "nach"],
                },
            },
            "aendere": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"id": {"type": "string"}, "felder": {"type": "object", "description": "ersetzt diese Felder, null entfernt; nie `x` oder `y`"}},
                    "required": ["id", "felder"],
                },
            },
            "weg": {"type": "array", "items": {"type": "string"}, "description": "IDs"},
            "vier_felder": {"type": "boolean", "description": "Feld A–D zuerst (Nr. 1–4)"},
            "trocken": trocken(),
        },
    })
}

/// A place on a tile (`block::Stelle`), for `stelle` and `nach` of a pointer.
pub(super) fn stelle() -> Value {
    json!({
        "type": "object",
        "description": "ohne zeile, marke, punkt: die ganze Kachel",
        "properties": {
            "kachel": {"description": "ID oder Nummer"},
            "zeile": {"type": "integer", "minimum": 0, "description": "ab 0, in rechnung, tabelle, formel mit zeilen"},
            "marke": {"type": "string", "description": "t-<name>, in der Formel gesetzt mit \\htmlClass{t-<name>}{…}"},
            "punkt": {"type": "array", "items": {"type": "number"}, "description": "graph: [x, y] in den Achsen; dreid: [x, y, z]; sonst Anteil der Kachel von links oben, 0–1"},
        },
        "required": ["kachel"],
    })
}

/// Where the content comes from (`block::Quelle`): with the Cortex the mark of the topic.
pub(super) fn quelle() -> Value {
    json!({
        "type": "object",
        "description": "woher, wenn aus einer Datei: `datei` oder `pdf` und die Stelle",
        "properties": {
            "datei": {"type": "string", "description": "Kennung aus `datei_finden`"},
            "pdf": {"type": "string", "description": "wie bei `zeige_pdf`"},
            "seite": {"type": "integer", "minimum": 1},
            "abschnitt": {"type": "string", "description": "die Stelle in Worten, eine Zeile"},
        },
    })
}

fn schema_brett_block() -> Value {
    let mut s = schema_brett_lege();
    let mut arten: Vec<&str> = arten::KATALOG.iter().map(|e| e.key).collect();
    arten.push(block::FREI);
    let wann = format!(
        "Jeder Schritt nennt seinen `teil`, in dieser Reihenfolge, auch die Kacheln (auslassen und zurückkommen geht; * Pflicht, ! bei streng Pflicht). `{}` ohne `teil`, nur wenn keine passt oder du nur änderst. {}",
        block::FREI,
        arten::fuer_tutor()
    );
    let p = s["properties"].as_object_mut().expect("an object");
    // The block has its own sentences, one per step; the old step number has no place in it.
    p.remove("schritt");
    p.remove("satz");
    p.insert("einschub".into(), json!({
        "type": "string", "description": "ID von schritt_einfuegen, nur beim Zeichnen seiner einen Kachel"
    }));
    p.insert(
        "block".into(),
        json!({
            "type": "object",
            "description": "Was die App nacheinander zeigt; `id` und `kacheln` setzt das Programm.",
            "properties": {
                "thema": {"type": "string", "description": "worum es geht, eine Zeile (außen nur eine ID)"},
                "ersetzt": {"type": "boolean", "description": "true nur, wenn er die laufende Erklärung abbricht („nein, zeig mir …“); ohne geht sie nach dieser Frage weiter. Vor `schritte`"},
                "art": {"type": "string", "enum": arten, "description": wann},
                "genauigkeit": {"type": "string", "enum": ["kurz", "normal", "streng"], "description": format!("kurz: höchstens {} Schritte mit `weitere_schritte`; streng: mit Teil `gilt`", arten::MAX_KURZ)},
                "quelle": quelle(),
                "schritte": {
                    "type": "array",
                    "description": "nur der erste Schritt, die übrigen in `weitere_schritte`; zusammen 1–50, je eine neue Kachel oder Zeile",
                    "items": {
                        "type": "object",
                        "properties": {
                            "kachel": {"description": "ID oder Nummer in `elemente`, 1 = erstes"},
                            "zeile": {"type": "integer", "minimum": 0, "description": "Zeile ab 0, nur an rechnung oder tabelle, sonst weglassen"},
                            "satz": {"type": "string", "maxLength": MAX_SATZ, "description": "was du sagst: sprechbar, ohne LaTeX und $ \\ ^ _ { }"},
                            "teil": {"type": "string", "description": "Teil der `block.art`"},
                            "zeiger": {
                                "type": "array",
                                "maxItems": 5,
                                "description": "vergehen mit dem Schritt, nur `streichen` bleibt; ein bleibender Pfeil ist `verbinde`. `pfeil` von `stelle` nach `nach`; eine Zeile zeigst du mit `farbe` und `zeile`; `kreis` um `zeile`, `marke` oder `punkt`, einer je Schritt; `zeigen`: Zeiger geht hin, Stelle leuchtet; `regler`: schiebt Regler `regler` eines `graph` auf `wert`",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "art": {"type": "string", "enum": ["kreis", "pfeil", "farbe", "streichen", "zeigen", "regler"]},
                                        "stelle": stelle(),
                                        "nach": stelle(),
                                        "regler": {"type": "string"},
                                        "wert": {"type": "number"},
                                        "farbe": {"type": "string", "enum": FARBEN, "description": "nur ohne `block.art` oder bei `art: farbe`"},
                                    },
                                    "required": ["art", "stelle"],
                                },
                            },
                        },
                        "required": ["kachel"],
                    },
                },
            },
            "required": ["art", "schritte"],
        }),
    );
    // PA3: the long texts stand once. The elements are those of `brett_lege`, which every skill
    // with `brett_block` names too (test); a later step is a step like the first.
    p["elemente"]["description"] = json!("wie bei `brett_lege`");
    p.remove("vier_felder");
    p.insert(
        "weitere_schritte".into(),
        json!({
            "type": "array",
            "description": "nach `elemente`: die Schritte ab dem zweiten, je wie in `block.schritte`",
            "items": {"type": "object"},
        }),
    );
    p.insert(
        "feedback".into(),
        json!({"type": "string", "description": "nur bei „mach das anders“ zu einer Kachel: seine Worte"}),
    );
    p.insert(
        "neues_whiteboard".into(),
        json!({"type": "boolean", "description": "true: neues Thema, auf ein neues Whiteboard; nur beim ersten Block, als erstes Feld"}),
    );
    p.insert(
        "vorlage".into(),
        json!({"type": "string", "description": "Key der Kachel-Vorlage des ersten Elements"}),
    );
    s["required"] = json!(["block"]);
    s
}

fn schema_kachel_vorlagen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "suche": {"type": "string", "description": "Wörter, nach denen unter dem schon Gebauten gesucht wird, etwa „Pendel“; ohne: alles"},
        },
    })
}

fn schema_kachel_hole() -> Value {
    json!({
        "type": "object",
        "properties": {
            "von_brett": {"type": "string", "description": "Whiteboard der alten Kachel"},
            "kachel": {"type": "string", "description": "alte Kachel"},
            "brett": {"type": "string", "description": "Ziel; ohne: das offene"},
            "runde": {"type": "boolean", "description": "Abendrunde (`vergessen`)"},
            "trocken": trocken(),
        },
        "required": ["von_brett", "kachel"],
    })
}

fn schema_kachel_zeigen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "nummer": {"type": "integer", "minimum": 1, "description": "Nummer der festen Kachel, ab 1"},
            "tat": {"type": "string", "enum": crate::bretter::plan::gang::TATEN,
                "description": "zeigen: aufdecken (ohne: zeigen); tafel: `kachel` ist die nächste Version der Erklärung daneben; wird_kachel: die neueste Tafel wird die Kachel"},
            "kachel": {"type": "string", "description": "ID der Tafel neben der Kachel"},
            "brett": {"type": "string", "description": "ohne: das offene"},
            "trocken": trocken(),
        },
        "required": ["nummer"],
    })
}

fn schema_vergessen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "fach": {"type": "string", "description": "ID des Fachs; ohne: das Programm wählt es"},
        },
        "required": [],
    })
}

fn schema_kachel_bauen() -> Value {
    let lege = schema_brett_lege();
    let zahl = || json!({"type": "number"});
    json!({
        "type": "object",
        "properties": {
            "titel": {"type": "string", "description": "was es zeigt; damit findest du es wieder"},
            "html": {"type": "string", "description": "HTML mit <style> und <script> wie bei einer Tafel, kein Netz"},
            "cortex": {"type": "string", "description": "Ordner der obersten Ebene für `Applets/`; ohne: der des Whiteboards"},
            "b": zahl(), "h": zahl(),
            "satz": {"type": "string", "description": "was du dazu sagst, sprechbar, ohne LaTeX"},
            "brett": lege["properties"]["brett"],
            "lektion": lege["properties"]["lektion"],
            "thema": lege["properties"]["thema"],
            "trocken": trocken(),
        },
        "required": ["titel", "html", "b", "h"],
    })
}

fn schema_kachel_auftrag() -> Value {
    json!({
        "type": "object",
        "properties": {
            "was": {"type": "string", "description": "was sie zeigen soll, verständlich ohne dein Gespräch"},
            "kachel": {"type": "string", "description": "Kachel zum Neuzeichnen; ohne: eine neue Theorie-Kachel"},
            "brett": {"type": "string", "description": "ID des Whiteboards"},
            "trocken": trocken(),
        },
        "required": ["was"],
    })
}

fn schema_schritt_einfuegen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "nach": {"type": "integer", "minimum": 1, "description": "Nummer des Punkts oder Kapitels davor"},
            "abschnitt": {"type": "integer", "minimum": 1, "description": "Bei einem Kapitel: Abschnitt darin, nach dem die Kachel folgt"},
            "titel": {"type": "string", "description": "was der Schritt klärt, bis 80 Zeichen"},
            "brett": {"type": "string", "description": "ID des Whiteboards"},
            "trocken": trocken(),
        },
        "required": ["nach", "titel"],
    })
}

fn schema_whiteboard_umbenennen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards"},
            "titel": {"type": "string", "description": "der neue Name, eine Zeile, 1–200 Zeichen"},
            "trocken": trocken(),
        },
        "required": ["brett", "titel"],
    })
}

fn schema_pdf_notiz() -> Value {
    json!({
        "type": "object",
        "properties": {
            "quelle": {"type": "string", "description": "das PDF, wie bei `zeige_pdf`"},
            "seite": {"type": "integer", "minimum": 1, "description": "Seite; nicht mit `notiz`"},
            "text": {"type": "string", "description": "reiner Text ohne LaTeX und Markdown"},
            "x": {"type": "number", "description": "Anteil der Seitenbreite, 0–1"},
            "y": {"type": "number", "description": "Anteil der Seitenhöhe, 0–1; ohne: am rechten Rand"},
            "notiz": {"type": "string", "description": "Notiz, in der du antwortest"},
            "trocken": trocken(),
        },
        "required": ["quelle", "text"],
    })
}

fn schema_brett_lesen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID; ohne: wie bei `brett_lege`"},
            "lektion": {"type": "string"},
            "thema": {"type": "string"},
        },
    })
}

pub(super) const WERKZEUGE: &[Werkzeug] = &[
    Werkzeug {
        name: "brett_finden",
        klasse: Klasse::Lesen,
        beschreibung: "Sucht Whiteboards nach Wörtern aus dem Titel: bis zu 20 mit `id`, `titel`, `cortex` und letzter Benutzung. Die `id` ist `ziel` einer Kachel `brett` oder `brett` für `brett_lesen`.",
        schema: || json!({
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "Ein oder mehrere Wörter aus dem Titel"},
            },
            "required": ["text"],
        }),
    },
    Werkzeug {
        name: "brett_lesen",
        klasse: Klasse::Lesen,
        beschreibung: "Was auf dem Brett liegt (ohne `brett` das offene, sonst das der Stunde): Elemente mit `id`, `art`, `lage` [x, y, b, h], Kurztext, Schritt, `wer: ich` für seine; dazu `schritte` und `farben`; Zeilen, Funktionen und Regler; bei Notiz-, PDF- und Whiteboard-Kacheln das `ziel` (lies es mit `datei_lesen` oder `brett_lesen`). Seine Stiftstriche kommen als Bild. Nur, wenn die Lage nicht schon im Kontext steht oder du Zeilen, Funktionen oder Regler brauchst.",
        schema: schema_brett_lesen,
    },
    Werkzeug {
        name: "brett_lege",
        klasse: Klasse::Stunde,
        beschreibung: "Legt einen Schritt aufs Brett, alles oder nichts: `elemente` mit \
                       gemeinsamem `schritt` und `satz`, dazu `verbinde`, `aendere`, `weg`. Notizen, \
                       PDFs oder Whiteboards als Kacheln ohne `schritt` und `satz`, `ziel` aus \
                       `datei_finden` oder `brett_finden`. Ohne `brett` das offene, sonst das der \
                       Stunde (eins je Lektion, sonst je Thema und Tag; zeigt die App keines, ein \
                       neues), angelegt, wenn es fehlt. `didaktik`: nur Hinweis, gespeichert.",
        schema: schema_brett_lege,
    },
    Werkzeug {
        name: "brett_block",
        klasse: Klasse::Stunde,
        beschreibung: "NUR für große, dauerhafte Theorie-Blöcke (Kurzfragen/Nebenrechnungen → \
                       `zeige_tafel`). Legt einen ganzen Block aufs Brett, alles oder nichts: \
                       Kacheln wie bei `brett_lege` und `block` mit den Schritten, je Satz und \
                       Zeiger. Reihenfolge: Ziel (`neues_whiteboard`), Änderungen (`aendere`, \
                       `weg`, `verbinde`, `feedback`), `block` mit nur dem ersten Schritt, \
                       `elemente` mit dessen Kachel zuerst, `weitere_schritte`. So spielt die App \
                       schon beim Schreiben. `didaktik`: nur Hinweis, gespeichert.",
        schema: schema_brett_block,
    },
    Werkzeug {
        name: "kachel_vorlagen",
        klasse: Klasse::Lesen,
        beschreibung: "Nur wenn keine Vorlage im Systemtext passt, vor `kachel_bauen`: was schon gebaut ist (`gebaut`) und die mitgelieferten Vorlagen.",
        schema: schema_kachel_vorlagen,
    },
    Werkzeug {
        name: "kachel_hole",
        klasse: Klasse::Stunde,
        beschreibung: "Holt eine alte Kachel zurück, die schon einmal etwas gelöst hat (der Zettel vor der Lektion nennt bis zu drei unter „Kacheln zum Holen“). Das Programm legt eine Kopie neben die Hauptkachel des Punkts. Nur in einer laufenden Lektion nach dem ersten Block des Punkts, außer mit `runde: true`. Zeig danach auf sie und sag in einem Satz, woran sie erinnert.",
        schema: schema_kachel_hole,
    },
    Werkzeug {
        name: "kachel_zeigen",
        klasse: Klasse::Stunde,
        beschreibung: "Feste Kacheln einer Lektion: Erst Denkfrage (`frage_stellen`, `form` „denkfrage“), nachhaken, dann aufdecken (`tat` zeigen). Fall A (nicht verstanden): Tafel daneben (`tat` tafel, Fassung 1–3), hilfreiche ersetzt sie (`tat` wird_kachel). Fall B (Vorwissen fehlt): bleibt Nebenkachel.",
        schema: schema_kachel_zeigen,
    },
    Werkzeug {
        name: "vergessen",
        klasse: Klasse::Lesen,
        beschreibung: "Abends, für die Runde „5 Minuten“: höchstens drei prüfungsrelevante Themen eines Fachs, die lange nicht dran waren, je mit der besten alten Kachel. Das Fach wählt das Programm; `fach` nur, wenn er eines will. Je Thema: `kachel_hole` mit `runde: true`, eine Frage mit `frage_offen`, seine Antwort mit `frage_bewerten` und `thema`. Bau nichts neu.",
        schema: schema_vergessen,
    },
    Werkzeug {
        name: "kachel_bauen",
        klasse: Klasse::Stunde,
        beschreibung: "Nur wenn keine Vorlage passt, etwa für eine Skizze oder Simulation: sag zuerst „ich baue kurz“, dann baust du die Seite (`html` wie bei einer Tafel). Sie liegt sofort als Kachel auf dem Whiteboard und unter `Applets/`; `kachel_vorlagen` findet sie wieder.",
        schema: schema_kachel_bauen,
    },
    Werkzeug {
        name: "kachel_auftrag",
        klasse: Klasse::Stunde,
        beschreibung: "NUR für große, dauerhafte Theorie-Kacheln (nie für spontane Nebenrechnungen/Zwischenfragen — dafür `zeige_tafel`): bestellt eine Kachel im Hintergrund (oder mit `kachel` eine neu gezeichnete). Sag in einem Satz, dass sie kommt, und leg sie nicht selbst.",
        schema: schema_kachel_auftrag,
    },
    Werkzeug {
        name: "schritt_einfuegen",
        klasse: Klasse::Stunde,
        beschreibung: "Nur wenn zwischen zwei Kacheln ein Rechen- oder Denkschritt fehlt: sag in einem Satz „da fehlt ein Schritt, ich setze ihn dazwischen“, ruf das hier (`nach` der Punkt oder das Kapitel davor, bei Kapiteln mit `abschnitt`). Zeichne mit `brett_block` genau eine Kachel und gib die erhaltene ID als `einschub` mit. Die Kacheln darunter rutschen nach unten. Höchstens fünf je Lektion.",
        schema: schema_schritt_einfuegen,
    },
    Werkzeug {
        name: "whiteboard_umbenennen",
        klasse: Klasse::Stunde,
        beschreibung: "Wenn er sagt, wie das Whiteboard heißen soll („nenn es Gauß“): neuer Name, \
                       auch für die Datei unter `Whiteboards/` seines Cortex.",
        schema: schema_whiteboard_umbenennen,
    },
    Werkzeug {
        name: "pdf_notiz",
        klasse: Klasse::Stunde,
        beschreibung: "Setzt eine Notiz an eine Stelle im PDF oder antwortet mit `notiz` in einer Notiz, in der er dich mit `@Tutor` gefragt hat. Eine echte PDF-Notiz in der Datei; das Original ist gesichert. Kurz und in reinem Text.",
        schema: schema_pdf_notiz,
    },
];
