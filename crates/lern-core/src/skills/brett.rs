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
            "Ohne `id` (vergibt das Programm) und ohne Koordinaten (`x`, `y` zählen nicht): den Platz bestimmt das Programm, nichts überlappt. Ohne Angabe liegt das erste Element unter allem, was da ist, jedes weitere rechts neben dem davor (voll bei rund 100 Einheiten: neue Reihe). Sonst genau eines von: `neben` (rechts neben diesem Element; mit `zeile` auf Höhe dieser Zeile einer rechnung: Nebenrechnung), `unter` (darunter), `an` (an einer Zeichnung, also pfad, kasten oder bild: Beschriftung oder weiterer Teil der Skizze; `punkt`: [x, y] in ihrem Feld 0–100, ein pfad, kasten oder bild sitzt mit seiner Mitte darauf, alles andere mit seiner linken oberen Ecke; ohne: rechts daneben), je ID oder Nummer eines früheren Elements dieses Aufrufs (1 = erstes). Größen `b`, `h` in Brett-Einheiten (1 Einheit = 10 Pixel, zu sehen sind rund 100 × 50). Arten: text {text,groesse?,b?} (Merksatz, höchstens 80 Zeichen ohne Formeln), formel {formel (genau eine $…$),herkunft,marke?} oder {zeilen:[{formel,text? (zwei, drei Wörter),herkunft,marke?}] 2–8} (Formeln, die zusammen erklärt werden, in einer Kachel; mehrere formel hintereinander in einem Block fasst das Programm so zusammen), zeile {rechnung (Kürzel aus a-z, 0-9 und -, gleich für alle Zeilen einer Rechnung),formel,warum?,herkunft,marke?}, kasten {b,h,titel?}, pfeil {an,von:[x,y],nach:[x,y] (im Feld 0–100 der Zeichnung `an`),text?}, pfad {b,h,d (SVG-Pfad im Feld 0–100, gestreckt auf b × h; Kreis mit b = h: M 50 2 A 48 48 0 1 1 49.9 2 Z),gestrichelt?,fuellen?}, tafel, applet, lektion {b,h,ziel (ID aus suche/lies)}, notiz, pdf {b,h,ziel (feste Kennung einer .md- bzw. .pdf-Datei aus datei_finden)}, brett {b,h,ziel (ID eines anderen Whiteboards)}, loesungsblatt {b,h,ziel (ID eines Lösungsblatts)}, gruppe {b,h,titel?} (Rahmen), ausschnitt {b,h,quelle (ID unter quellen/ oder PDF-Pfad),seite,bereich:{x,y,b,h} in Anteilen der Seite,text (Ersatz)}, bild {b,h,pfad (Bild unter anhang/ im Vault: png, jpg, webp, svg),text? (was es zeigt)}, frage {b,h,text,optionen:[{text,erklaerung?}] 2–5,richtig:[Index ab 0]}, rechnung {zeilen:[{links,rechts,zeichen? (eines von ",
            &ZEICHEN.join(" "),
            "; ohne: =),warum? (zwei, drei Wörter),herkunft,marke?}] (links und rechts je genau ein $…$, neue Zeile = aendere mit der ganzen Liste),titel?,b?}, ", "graph {b,h,funktionen:[{ausdruck (Rechenausdruck aus `variable`, `regler`-Namen, Zahlen, + - * / ^ ( ) und nur ",
            &FEST.join(" "),
            "; kein min, max, LaTeX),name?,farbe?}],x_achse:{von,bis,name?,einheit?},y_achse:{von,bis,name?,einheit?},variable?,regler?:[{name,von,bis,wert,schritt?}],titel?,groesse?}, tabelle {b,h,spalten:[{name,einheit?}],zeilen:[[je Spalte eine Zahl oder ein Text]],graph? (ID einer graph-Kachel oder ihre Nummer in diesem Aufruf),titel?}, dreid {b,h,koerper?:[{form: kugel|quader|zylinder,ort:[x,y,z],mass:[x,y,z],farbe?}],pfeile?:[{von:[x,y,z],nach:[x,y,z],farbe?,text?}],feld?:{x,y,z (Rechenausdrücke),gitter?},bereich?,regler?,titel?}, strich {an,punkte:[[x,y],…] (im Feld der Zeichnung `an`),breite?}; farbe und groesse wie im Schema",
            ". herkunft jeder Formel: die Stelle im Skriptum {datei oder pdf, seite?, abschnitt?} oder \"hergeleitet\"; marke auswendig, formelblatt oder hergeleitet, ohne schlägt das Programm sie aus dem Fach vor",
        ].concat();
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID eines Bretts; ohne (und ohne `lektion`, `thema`) wie in der Beschreibung, mit `lektion` deren Brett. Zeigt die App ein Whiteboard, nur dieses"},
            "lektion": {"type": "string", "description": "ID; ohne: die in der App offene"},
            "thema": {"type": "string", "description": "ID, für ein Brett ohne Lektion; in der App immer ein neues Whiteboard zu diesem Thema"},
            "schritt": {"type": "integer", "minimum": 1, "description": "Nummer des Schritts für alle `elemente`; die nächste nach `schritte` aus `brett_lesen`"},
            "satz": {"type": "string", "description": "Untertitel des Schritts, nur mit `schritt`: eine Zeile, sprechbar, ohne LaTeX und ohne $ \\ ^ _ { }, höchstens 300 Zeichen; die Formel steht auf der Kachel"},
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
                "description": "`von`, `nach`: ID oder Nummer eines Elements dieses Aufrufs (1 = erstes); `text` optional",
                "items": {
                    "type": "object",
                    "properties": {
                        "von": {"description": "ID oder Nummer"},
                        "nach": {"description": "ID oder Nummer"},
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
            "weg": {"type": "array", "items": {"type": "string"}, "description": "IDs, die weg sollen"},
            "trocken": trocken(),
        },
    })
}

/// A place on a tile (`block::Stelle`), for `stelle` and `nach` of a pointer.
pub(super) fn stelle() -> Value {
    json!({
        "type": "object",
        "description": "ohne zeile, marke und punkt die ganze Kachel",
        "properties": {
            "kachel": {"description": "ID oder Nummer"},
            "zeile": {"type": "integer", "minimum": 0, "description": "Zeile einer rechnung, tabelle oder formel mit zeilen, ab 0"},
            "marke": {"type": "string", "description": "t-<name>, in der Formel dieser Zeile mit \\htmlClass{t-<name>}{…} gesetzt"},
            "punkt": {"type": "array", "items": {"type": "number"}, "description": "graph: [x, y] in den Achsen; dreid: [x, y, z]; sonst [x, y] als Anteil der Kachel von links oben, 0–1"},
        },
        "required": ["kachel"],
    })
}

/// Where the content comes from (`block::Quelle`): with the Cortex the mark of the topic.
pub(super) fn quelle() -> Value {
    json!({
        "type": "object",
        "description": "woher der Inhalt stammt, wenn aus einer Datei: `datei` oder `pdf`, dazu die Stelle",
        "properties": {
            "datei": {"type": "string", "description": "feste Kennung aus `datei_finden`"},
            "pdf": {"type": "string", "description": "ID einer Quelle oder PDF-Pfad wie bei `zeige_pdf`"},
            "seite": {"type": "integer", "minimum": 1},
            "abschnitt": {"type": "string", "description": "die Stelle in Worten, eine Zeile, etwa „Kapitel 2, Gaußsches Gesetz“"},
        },
    })
}

fn schema_brett_block() -> Value {
    let mut s = schema_brett_lege();
    let mut arten: Vec<&str> = arten::KATALOG.iter().map(|e| e.key).collect();
    arten.push(block::FREI);
    let wann = format!(
        "Pflicht: die Erklär-Art. Jeder Schritt nennt dann seinen `teil`, und die Teile kommen in dieser Reihenfolge, auch die Kacheln in `elemente` (auslassen und zurückkommen geht). `{}` nur, wenn keine passt oder du nur änderst: Dann zeichnest du frei, ohne `teil`. {}",
        block::FREI,
        arten::fuer_tutor()
    );
    let p = s["properties"].as_object_mut().expect("an object");
    // The block has its own sentences, one per step; the old step number has no place in it.
    p.remove("schritt");
    p.remove("satz");
    p.insert(
        "block".into(),
        json!({
            "type": "object",
            "description": format!("Was die App nacheinander zeigt. `id` und `kacheln` (die neuen und geänderten Elemente) setzt das Programm. Ein richtiger Aufruf: {}", block::BEISPIEL),
            "properties": {
                "thema": {"type": "string", "description": "worum es geht, eine Zeile; hier, nicht außen (dort nur eine ID)"},
                "ersetzt": {"type": "boolean", "description": "true nur, wenn er die laufende Erklärung abbricht und etwas anderes will („nein, zeig mir …“): Dieser Block ersetzt sie, die alte spielt danach nicht weiter. Ohne: eine Frage dazwischen, danach geht die alte weiter. Schreib es vor `schritte`"},
                "art": {"type": "string", "enum": arten, "description": wann},
                "genauigkeit": {"type": "string", "enum": ["kurz", "normal", "streng"], "description": format!("wie genau: kurz höchstens {} Schritte, `schritte` und `weitere_schritte` zusammen (sonst normal); nur streng sagt mit dem Teil `gilt`, wann es gilt", arten::MAX_KURZ)},
                "quelle": quelle(),
                "schritte": {
                    "type": "array",
                    "description": "Schreib hier zuerst nur den ersten Schritt. Die übrigen folgen in `weitere_schritte` nach `elemente`. Zusammen 1–50 Schritte, je einer, in dem eine Kachel erscheint oder eine Zeile dazukommt",
                    "items": {
                        "type": "object",
                        "properties": {
                            "kachel": {"description": "ID oder Nummer eines Elements dieses Aufrufs, 1 = erstes"},
                            "zeile": {"type": "integer", "minimum": 0, "description": "nur an einer rechnung oder tabelle: ihre Zeile ab 0, erscheint einzeln; an jeder anderen Kachel weglassen"},
                            "satz": {"type": "string", "maxLength": MAX_SATZ, "description": "was du dazu sagst: eine Zeile, sprechbar, ohne LaTeX und ohne $ \\ ^ _ { }, höchstens 300 Zeichen"},
                            "teil": {"type": "string", "description": "nur mit `block.art`, dort Pflicht: welcher Teil der Art dieser Schritt ist"},
                            "zeiger": {
                                "type": "array",
                                "maxItems": 5,
                                "description": "flüchtige Zeichen, die mit dem Schritt vergehen (nur `streichen` bleibt: durchgestrichen, was gekürzt wird); ein Pfeil, der bleibt, ist `verbinde`. `pfeil` geht von `stelle` nach `nach` und braucht `nach` (sonst abgelehnt); eine Zeile zeigst du mit `farbe` und `zeile` (orange); `kreis` nur um eine `zeile`, `marke` oder einen `punkt`, höchstens einer je Schritt, nie um die ganze Kachel",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "art": {"type": "string", "enum": ["kreis", "pfeil", "farbe", "streichen"]},
                                        "stelle": stelle(),
                                        "nach": stelle(),
                                        "farbe": {"type": "string", "enum": FARBEN, "description": "gilt nur ohne `block.art` oder bei `art: farbe`; mit `block.art` färbt die App `streichen` orange, `kreis` und `pfeil` accent"},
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
    p.insert(
        "weitere_schritte".into(),
        json!({
            "type": "array",
            "description": "Nach `elemente`: die Schritte ab dem zweiten in ihrer Reihenfolge, je wie ein Schritt in `block.schritte`. Bei nur einem Schritt weglassen.",
            "items": {"type": "object"},
        }),
    );
    p.insert(
        "feedback".into(),
        json!({"type": "string", "description": "Nur wenn du auf sein „mach das anders“ eine Kachel änderst: seine Worte, 1–2000 Zeichen"}),
    );
    p.insert(
        "neues_whiteboard".into(),
        json!({"type": "boolean", "description": "true: ein neues Thema, dieser Block kommt auf ein neues Whiteboard statt aufs offene; nur beim ersten Block des Themas, danach ohne. Schreib es als erstes Feld, vor `block`: Die App spielt den Block schon, während du schreibst"}),
    );
    p.insert(
        "vorlage".into(),
        json!({"type": "string", "description": "Key einer Kachel-Vorlage, wenn das erste der `elemente` aus dieser Vorlage stammt"}),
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
            "titel": {"type": "string", "description": "was es zeigt, 1–200 Zeichen; damit findest du es wieder"},
            "html": {"type": "string", "description": "die Seite wie bei einer Tafel: HTML mit <style> und <script>, kein Netz, nichts nachladen, höchstens 512 KB"},
            "cortex": {"type": "string", "description": "Ordner der obersten Ebene, in dessen `Applets/` es liegen soll; ohne: der des Whiteboards, hat es keinen (so jedes, das du anlegst), wird nichts abgelegt"},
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
            "was": {"type": "string", "description": "was die Kachel zeigen soll, 1–800 Zeichen; so, dass jemand ohne dein Gespräch sie bauen kann"},
            "kachel": {"type": "string", "description": "ID der Kachel, die neu gezeichnet werden soll; ohne: eine neue Kachel neben der Hauptkachel (nur zu seiner Zwischenfrage)"},
            "brett": {"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext)"},
            "trocken": trocken(),
        },
        "required": ["was"],
    })
}

fn schema_whiteboard_umbenennen() -> Value {
    json!({
        "type": "object",
        "properties": {
            "brett": {"type": "string", "description": "ID des Whiteboards (das offene steht im Kontext)"},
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
            "seite": {"type": "integer", "minimum": 1, "description": "Seite der neuen Notiz; entfällt mit `notiz`"},
            "text": {"type": "string", "description": "reiner Text ohne LaTeX und Markdown, 1–2000 Zeichen"},
            "x": {"type": "number", "description": "Stelle der neuen Notiz als Anteil der Seitenbreite von links, 0–1 (nur mit `y`)"},
            "y": {"type": "number", "description": "Anteil der Seitenhöhe von oben, 0–1; ohne `x` und `y` am rechten Rand"},
            "notiz": {"type": "string", "description": "Kennung einer Notiz, in der du antwortest, statt eine neue zu setzen"},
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
        beschreibung: "Sucht Whiteboards nach Wörtern aus ihrem Titel. Gibt bis zu 20 Whiteboards mit +                       `id`, `titel`, `cortex` und letzter Benutzung zurück. Die `id` ist `ziel` +                       für eine Kachel der Art `brett` oder `brett` für `brett_lesen`.",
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
        beschreibung: "Was auf dem Brett liegt (ohne `brett` das in der App offene, sonst das der Stunde): Elemente mit `id`, `art`, `lage` \
                       [x, y, b, h] (wie gezeigt, sonst geschätzt), Kurztext, Schritt, `wer: ich`, \
                       wenn er es selbst gelegt hat; dazu `schritte` und `farben` (wofür jede \
                       Farbe hier schon steht); von `rechnung` und `tabelle` die \
                       `zeilen`, von `graph` und `dreid` `funktionen`, `variable`, `regler`, \
                       `feld`; bei Notiz-, PDF- und Whiteboard-Kacheln das lesbare `ziel` mit `pfad` \
                       bzw. `titel`. Dateiinhalt mit `datei_lesen` (`datei: ziel`), Whiteboard mit \
                       `brett_lesen` (`brett: ziel`). Seine Stiftstriche als ein Eintrag mit `anzahl` und `lage` (sie kommen \
                       als Bild an seiner Nachricht). Vor `brett_lege` und `brett_block`, \
                       wenn die Lage nicht schon im Kontext steht („Lage auf dem Brett“) oder du \
                       Zeilen, Funktionen oder Regler brauchst.",
        schema: schema_brett_lesen,
    },
    Werkzeug {
        name: "brett_lege",
        klasse: Klasse::Stunde,
        beschreibung: "Schreibt einen ganzen Schritt aufs Brett, alles oder nichts: `elemente` mit \
                       gemeinsamem `schritt` und `satz`, dazu `verbinde`, `aendere`, `weg`. Um Notizen, PDFs \
                       oder Whiteboards als Kacheln zu legen, sende die `elemente` ohne `schritt` und `satz`. \
                       `ziel` ist die `kennung` aus `datei_finden` oder die `id` aus `brett_finden`. Ohne \
                       `brett` das in der App offene, sonst das Brett der Stunde (eins je Lektion, \
                       sonst je Thema und Tag; zeigt die App keines, ein neues Whiteboard, ohne App das freie von heute); angelegt, wenn es fehlt. Ein Fehler nennt Ereignis, Feld und Grenze; nichts \
                       ist dann geschrieben. Die App zeigt es im Tutor-Fenster ab Schritt 1; der \
                       Lernende geht mit „Weiter“ zum nächsten; bis wohin er sieht, sagt `wo_bin_ich` \
                       (`app.brett.schritt`).",
        schema: schema_brett_lege,
    },
    Werkzeug {
        name: "brett_block",
        klasse: Klasse::Stunde,
        beschreibung: "Bereitet einen ganzen Block aufs Whiteboard vor, alles oder nichts: die \
                       Kacheln wie bei `brett_lege` (`elemente`, `aendere`, `weg`, `verbinde`) und \
                       `block` mit den Schritten, in denen die App sie im Tempo zeigt, je Schritt \
                       was du sagst und worauf du zeigst. Danach wartet die App auf „weiter“. \
                       Schreib zuerst das Ziel, falls angegeben (etwa `neues_whiteboard`), dann `block` \
                       mit nur dem ersten Schritt in `schritte`, dann `elemente` mit seiner Kachel zuerst, \
                       danach `weitere_schritte` neben `block`. So spielt die App schon, während du den \
                       Rest schreibst. Bei Änderungen schreibe `aendere`, `weg`, `verbinde` oder `feedback` \
                       vor `block`. Formeln, die sich nicht setzen lassen, und Sätze mit LaTeX kommen als \
                       Fehler mit Kachel und Feld zurück; dann ist nichts geschrieben.",
        schema: schema_brett_block,
    },
    Werkzeug {
        name: "kachel_vorlagen",
        klasse: Klasse::Lesen,
        beschreibung: "Nur wenn keine der Kachel-Vorlagen im Systemtext passt, vor `kachel_bauen`: \
                       was schon gebaut ist (`gebaut`, je `ziel` einer Tafel), dazu noch einmal die \
                       mitgelieferten Vorlagen (je `key` und `element` zum Anpassen). Passt etwas, \
                       nimm es; das geht schnell.",
        schema: schema_kachel_vorlagen,
    },
    Werkzeug {
        name: "kachel_hole",
        klasse: Klasse::Stunde,
        beschreibung: "Holt eine alte Kachel zurück, die schon einmal etwas gelöst hat: Der Zettel \
                       vor der Lektion nennt bis zu drei unter „Kacheln zum Holen“, je mit \
                       `von_brett` und `kachel`. Das Programm legt eine Kopie neben die Hauptkachel \
                       des Punkts, sandfarben, verbunden und mit Nummer; die alte bleibt, wie sie \
                       ist. Nur in einer laufenden Lektion, nach dem ersten Block des Punkts, außer \
                       mit `runde: true`. Zeig \
                       danach auf sie und sag in einem Satz, woran sie ihn erinnern soll. Lies dafür \
                       keine Logs.",
        schema: schema_kachel_hole,
    },
    Werkzeug {
        name: "vergessen",
        klasse: Klasse::Lesen,
        beschreibung: "Abends, für die Runde „5 Minuten“: höchstens drei Themen eines Fachs, die \
                       prüfungsrelevant sind und lange nicht dran waren, je mit der besten alten \
                       Kachel (`von_brett`, `kachel`). Das Fach wählt das Programm (die meisten \
                       Themen, bei Gleichstand die nächste Prüfung), es steht im Ergebnis; nenn \
                       nur dann `fach`, wenn er eines will. Das rechnet das Programm. Zeig je Thema die \
                       Kachel mit `kachel_hole` und `runde: true`, stell eine Frage dazu \
                       (`frage_offen`) und halte seine Antwort mit `frage_bewerten` und `thema` fest. \
                       Bau nichts neu.",
        schema: schema_vergessen,
    },
    Werkzeug {
        name: "kachel_bauen",
        klasse: Klasse::Stunde,
        beschreibung: "Nur wenn `kachel_vorlagen` nichts Passendes hat, etwa für eine Skizze oder Simulation: \
                       sag zuerst „ich baue kurz“, dann baust du die Seite (`html` wie bei einer \
                       Tafel). Sie liegt sofort als Kachel auf dem Whiteboard und unter `Applets/` \
                       im Cortex des Whiteboards, und `kachel_vorlagen` findet sie beim nächsten \
                       Mal.",
        schema: schema_kachel_bauen,
    },
    Werkzeug {
        name: "kachel_auftrag",
        klasse: Klasse::Stunde,
        beschreibung: "Bestellt eine Kachel, die ein zweiter Aufruf baut, während du schon \
                       antwortest: zu seiner Zwischenfrage in der Lektion eine neue neben der \
                       Hauptkachel, oder mit `kachel` eine Kachel neu zeichnen. Der Auftrag \
                       kommt sofort zurück; sag ihm in einem Satz, dass sie kommt, und zeig auf \
                       das, was schon liegt (`brett_block` ohne `elemente`). Warte nicht darauf \
                       und leg die Kachel nicht selbst.",
        schema: schema_kachel_auftrag,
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
        beschreibung: "Setzt eine Notiz an eine Stelle im PDF („setz auf Seite 42 eine Notiz, was \
                       hier wichtig ist“) oder antwortet mit `notiz` in einer Notiz, in der er \
                       dich mit `@Tutor` gefragt hat: Dein Text steht dann darunter, an derselben \
                       Stelle. Eine echte PDF-Notiz in der Datei, auch in Okular zu sehen; das \
                       Original ist gesichert. Kurz und in reinem Text.",
        schema: schema_pdf_notiz,
    },
];
