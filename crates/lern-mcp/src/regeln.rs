//! Findings as the client sees them: file, line, severity, the rule that was broken, where
//! it is specified and an example of the correct form, so that any AI can fix its draft
//! without guessing. The core reports German sentences; this table sorts them into rules.
//! The examples show format only (placeholders, no course content).

use lern_core::lektion::{Befund, Schwere};
use serde_json::{json, Value};

/// A finding with its rule. `zeile` is 1-based and counts the frontmatter.
#[derive(Debug, Clone, PartialEq)]
pub struct Meldung {
    pub datei: String,
    pub zeile: Option<usize>,
    pub schwere: Schwere,
    pub text: String,
    pub regel: &'static str,
    pub abschnitt: &'static str,
    pub beispiel: &'static str,
}

impl Meldung {
    pub fn neu(
        datei: &str,
        zeile: Option<usize>,
        schwere: Schwere,
        text: impl Into<String>,
        r: Regel,
    ) -> Self {
        Meldung {
            datei: datei.to_string(),
            zeile,
            schwere,
            text: text.into(),
            regel: r.0,
            abschnitt: r.1,
            beispiel: r.2,
        }
    }

    pub fn fehler(datei: &str, zeile: Option<usize>, text: impl Into<String>, r: Regel) -> Self {
        Self::neu(datei, zeile, Schwere::Fehler, text, r)
    }

    pub fn warnung(datei: &str, zeile: Option<usize>, text: impl Into<String>, r: Regel) -> Self {
        Self::neu(datei, zeile, Schwere::Warnung, text, r)
    }

    /// A finding of the core lesson check, sorted into its rule.
    pub fn aus_lektion(datei: &str, b: &Befund) -> Self {
        Self::neu(
            datei,
            b.zeile,
            b.schwere,
            b.text.clone(),
            lektion_regel(&b.text),
        )
    }

    /// A finding of the core `meta.json` check; the line is looked up in `meta_text`.
    pub fn aus_applet(datei: &str, meta_text: &str, b: &Befund) -> Self {
        let zeile = b.zeile.or_else(|| zeile_von_name(meta_text, &b.text));
        Self::neu(
            datei,
            zeile,
            b.schwere,
            b.text.clone(),
            applet_regel(&b.text),
        )
    }

    pub fn json(&self) -> Value {
        json!({
            "datei": self.datei,
            "zeile": self.zeile,
            "schwere": match self.schwere {
                Schwere::Fehler => "fehler",
                Schwere::Warnung => "warnung",
            },
            "regel": self.regel,
            "abschnitt": self.abschnitt,
            "text": self.text,
            "beispiel": self.beispiel,
        })
    }
}

/// (rule id, section of `docs/FORMAT.md`, example of the correct form)
pub type Regel = (&'static str, &'static str, &'static str);

pub const FRONTMATTER: Regel = (
    "lektion.frontmatter",
    "FORMAT.md › Typen › lektion",
    "---\nid: <ULID, lässt der Server beim Entwurf selbst ein>\ntyp: lektion\nschema: 1\ntitel: <Titel>\nfach: <ID des Fachs, aus `faecher`>\nthema: <ID des Themas>\napplet: <key aus `applets_liste`, optional>\nknoten:\n- <Knoten-ID, aus `objekte` typ knoten>\ndauer_min: 15\nki: ungeprueft\n---",
);
pub const ROLLE: Regel = (
    "lektion.rolle",
    "FORMAT.md › Typen › lektion (`rolle`)",
    "rolle: uebung      # oder: rolle: altaufgabe; ein Lernpfad hat keine `rolle`",
);
pub const HERKUNFT: Regel = (
    "lektion.herkunft",
    "FORMAT.md › Import aus der Lernzentrale",
    "# `herkunft` weglassen: das Feld setzt nur ein Import.",
);
pub const KI: Regel = (
    "lektion.ki",
    "FORMAT.md › Typen › lektion (`ki`)",
    "ki: ungeprueft",
);
pub const VORBILD: Regel = (
    "vorbild",
    "FORMAT.md › Typen (`vorbild`)",
    "# `vorbild: true` setzt nur der Nutzer an einer bewährten Lektion oder Prüfung.",
);
pub const DATEINAME: Regel = (
    "lektion.dateiname",
    "FORMAT.md › Grundregeln (Dateinamen)",
    "<id>-<slug>.md, z. B. 01JC8Z5Q6V3T9X0M2K4N7R8S1A-federpendel.md",
);
const SCHRITT: Regel = (
    "lektion.schritt",
    "FORMAT.md › Lektionen › Aufbau des Texts",
    "## Ansatz {#s-ansatz verdeckt_ab=H lehrt=<knoten-id>,<knoten-id>}",
);
const CONTAINER: Regel = (
    "lektion.container",
    "FORMAT.md › Lektionen › Aufbau des Texts (Blöcke)",
    ":::frage\nFragestellung als Markdown\n:::\n\nErlaubt: frage, fehlbilder, hinweise, loesung, kontrolle, kernaussage; nicht verschachtelt, jeder höchstens einmal pro Schritt, immer mit `:::` geschlossen, erst nach dem ersten `## `-Schritt.",
);
const YAML_OHNE_LATEX: Regel = (
    "lektion.yaml_ohne_latex",
    "FORMAT.md › Lektionen (Grundregel)",
    "Formeln nur im Markdown ($…$). In ```szene, ```wette und ```antwort steht nie ein `$`: frage: Was passiert mit der Periodendauer?",
);
const YAML: Regel = (
    "lektion.yaml",
    "FORMAT.md › Lektionen › Blöcke",
    "```szene\npreset: grundzustand\n```  (YAML aus `schlüssel: wert`, nur bekannte Schlüssel, Texte als Text)",
);
const SZENE: Regel = (
    "lektion.szene",
    "FORMAT.md › Lektionen › Blöcke › szene",
    "```szene\npreset: <preset aus meta.json>\nparameter:\n  <parameter>: 2\nfest: [<parameter>]\n```",
);
const WETTE: Regel = (
    "lektion.wette",
    "FORMAT.md › Lektionen › Blöcke › wette",
    "```wette\nfrage: Was passiert mit der Periodendauer?\nmessgroesse: <messgröße aus meta.json>\npreset: <preset aus meta.json, zeigt das Ergebnis>\nregel: bereich\noptionen:\n  - text: Sie halbiert sich.\n    bereich: [null, 2.2]\n  - text: Sie bleibt gleich.\n    bereich: [2.2, 4.4]\n  - text: Sie verdoppelt sich.\n    bereich: [4.4, null]\n```\n(oder `regel: zahl` mit `toleranz: 5%`; braucht `applet` im Frontmatter)",
);
const ANTWORT: Regel = (
    "lektion.antwort",
    "FORMAT.md › Lektionen › Blöcke › frage und › Antworten",
    "```antwort\nart: zahl\nwert: 3.1416\neinheit: s\ntoleranz: 1%\n```\noder\n```antwort\nart: ausdruck\nausdruck: sqrt(D/m)\nsymbole:\n  D: kg s^-2\n  m: kg\neinheit: s^-1\n```",
);
const FRAGE: Regel = (
    "lektion.frage",
    "FORMAT.md › Lektionen › Blöcke › frage",
    ":::frage\nWovon hängt die Periodendauer ab?\n\n- [ ] von der Amplitude\n- [x] von $m$ und $D$\n:::\n(genau eine Antwortform: ```antwort, Auswahlliste mit mindestens einem `- [x]`, oder keine = Selbstvergleich mit Pflicht-`:::loesung`)",
);
const FEHLBILDER: Regel = (
    "lektion.fehlbilder",
    "FORMAT.md › Lektionen › Blöcke › fehlbilder",
    ":::fehlbilder\n- `2*sqrt(D/m)` (faktor): Woher kommt die 2?\n- `sqrt(m/D)` (konzept): Ist das wirklich eine Frequenz?\n:::\n(nur zu einer `:::frage` mit erwarteter Antwort; Typen: modell, gueltigkeit, konzept, faktor, einheit, mathe, lesen, zeit)",
);
const TOR: Regel = (
    "lektion.tor",
    "FORMAT.md › Lektionen › Blöcke (Voraussetzung für hinweise und loesung)",
    "## Ansatz {#s-ansatz verdeckt_ab=H}   (oder eine `:::frage` im Schritt)",
);
const HINWEISE: Regel = (
    "lektion.hinweise",
    "FORMAT.md › Lektionen › Blöcke › hinweise",
    ":::hinweise\n1. Anstoß\n2. Konkreter\n3. Kurz vor der Lösung\n:::",
);
const LOESUNG: Regel = (
    "lektion.loesung",
    "FORMAT.md › Lektionen › Blöcke › loesung",
    ":::loesung\nVollständige Lösung als Markdown, Formeln in $…$.\n:::",
);
const KONTROLLE: Regel = (
    "lektion.kontrolle",
    "FORMAT.md › Lektionen › Blöcke › kontrolle",
    ":::kontrolle\n- E: Einheit prüfen\n- G: Grenzfall\n- V: Vorzeichen\n- O: Größenordnung\n:::",
);
const KERNAUSSAGE: Regel = (
    "lektion.kernaussage",
    "FORMAT.md › Lektionen › Blöcke › kernaussage",
    ":::kernaussage\nEin Satz, der das Wichtigste festhält.\n:::\n(höchstens einmal pro Lektion, meist im letzten Schritt)",
);
const VERWEIS: Regel = (
    "lektion.verweis",
    "FORMAT.md › Typen › lektion",
    "IDs nur aus dem Vault übernehmen: `faecher` (fach, thema), `objekte` mit typ knoten (knoten, lehrt, voraussetzungen).",
);
const APPLET_VERWEIS: Regel = (
    "lektion.applet",
    "FORMAT.md › Applets",
    "applet: <key aus `applets_liste`>; Presets, Parameter und Messgrößen in ```szene und ```wette genau wie in dessen meta.json.",
);
const ORT: Regel = (
    "lektion.ort",
    "FORMAT.md › Lektionen (Ort)",
    "faecher/<fach-id>-<slug>/lektionen/<id>-<slug>.md",
);
const LEKTION: Regel = (
    "lektion",
    "FORMAT.md › Lektionen",
    "Siehe `bauanleitung` mit art lernpfad oder aufgabe (Feld `geruest`).",
);

const BEGRIFF: Regel = (
    "lektion.begriff",
    "docs/format/voraussetzungen.md",
    "voraussetzungen: [<Knoten-ID>]   (oder den Begriff vorher mit `lehrt=<Knoten-ID>` oder `==Begriff==` einführen)",
);

const NOTATION: Regel = (
    "lektion.notation",
    "docs/format/leseplan.md › Notation",
    "Das `symbol` aus `notation` im Leseplan des Fachs, z. B. `$\\vec F$` statt `$\\mathbf{F}$`; weicht es bewusst ab, im Text sagen „im Skript heißt das …“",
);

/// First match wins, so the specific rules come before the general ones.
const LEKTION_TABELLE: &[(&[&str], Regel)] = &[
    (&["Fachbegriff"], BEGRIFF),
    (&["Notation: "], NOTATION),
    (&["enthält `$`"], YAML_OHNE_LATEX),
    // Structure problems name a block, but the block is not the problem.
    (
        &[
            "Code-Block",
            "unbekannter Block",
            "verschachtelt",
            "schließt keinen",
            "nicht mit `:::` geschlossen",
            "vor dem ersten Schritt",
        ],
        CONTAINER,
    ),
    (&["Versuchs-Tor"], TOR),
    // YAML that does not parse or has unknown keys, before the block it sits in.
    (
        &[
            "kein gültiges YAML",
            "`schlüssel: wert`",
            "unbekannter Schlüssel",
        ],
        YAML,
    ),
    (&["```szene"], SZENE),
    (&["Fehlbild", "fehlbilder"], FEHLBILDER),
    (
        &[
            "```antwort",
            "`art`",
            "`wert`",
            "`symbole`",
            "`ausdruck`",
            "Symbol `",
            "`toleranz` muss",
        ],
        ANTWORT,
    ),
    (&["`:::frage`", "Auswahl", "Selbstvergleich"], FRAGE),
    (
        &[
            "```wette",
            "`regel",
            ". Option",
            "Bereich",
            "Lücke",
            "`optionen` gelten",
            "`toleranz` gilt",
        ],
        WETTE,
    ),
    (&["`:::hinweise`"], HINWEISE),
    (&["`:::loesung`"], LOESUNG),
    (&["Check", "`:::kontrolle`"], KONTROLLE),
    (&["kernaussage"], KERNAUSSAGE),
    (&["Block `", "gehört nicht in", "Listenpunkt"], CONTAINER),
    (
        &["Schritt", "verdeckt_ab", "`lehrt`", "unbekanntes Attribut"],
        SCHRITT,
    ),
    (&["verweist auf", "ist nicht lesbar"], VERWEIS),
    (&["applets/", "Applet `"], APPLET_VERWEIS),
    (&["liegt nicht im Ordner"], ORT),
    (&["Dateiname"], DATEINAME),
    (
        &[
            "YAML",
            "schlüssel: wert",
            "unbekannter Schlüssel",
            "fehlt in ```",
            "muss Text sein",
        ],
        YAML,
    ),
    (
        &[
            "Frontmatter",
            "`typ",
            "`schema`",
            "`id`",
            "`fach`",
            "`titel`",
            "`thema`",
            "`knoten`",
            "`voraussetzungen`",
            "`dauer_min`",
            "`ki`",
            "`applet`",
        ],
        FRONTMATTER,
    ),
];

pub fn lektion_regel(text: &str) -> Regel {
    LEKTION_TABELLE
        .iter()
        .find(|(nadeln, _)| nadeln.iter().any(|n| text.contains(n)))
        .map(|(_, r)| *r)
        .unwrap_or(LEKTION)
}

pub const APPLET_META: Regel = (
    "applet.meta",
    "FORMAT.md › Applets (meta.json)",
    "{\n  \"key\": \"<gleich dem Ordnernamen>\",\n  \"titel\": \"<Titel>\",\n  \"version\": 1,\n  \"protokoll\": 1,\n  \"parameter\": {},\n  \"presets\": {},\n  \"messgroessen\": {}\n}",
);
const APPLET_PARAMETER: Regel = (
    "applet.parameter",
    "FORMAT.md › Applets (parameter)",
    "\"parameter\": {\n  \"m\": {\"titel\": \"Masse\", \"einheit\": \"kg\", \"min\": 0.25, \"max\": 8, \"schritt\": 0.25, \"standard\": 1}\n}",
);
const APPLET_PRESET: Regel = (
    "applet.presets",
    "FORMAT.md › Applets (presets)",
    "\"presets\": {\n  \"grundzustand\": {\"titel\": \"Grundzustand\", \"parameter\": {\"m\": 1}}\n}  (Werte zwischen min und max, nur bekannte Parameter)",
);
const APPLET_MESSGROESSE: Regel = (
    "applet.messgroessen",
    "FORMAT.md › Applets (messgroessen)",
    "\"messgroessen\": {\n  \"T\": {\"titel\": \"Periodendauer\", \"einheit\": \"s\"}\n}",
);
const APPLET_GRUPPEN: Regel = (
    "applet.gruppen",
    "FORMAT.md › Applets (Optionale Felder für den Rahmen)",
    "\"gruppen\": [{\"titel\": \"Feder\", \"parameter\": [\"D\", \"m\"]}]",
);
pub const APPLET_KEY: Regel = (
    "applet.key",
    "FORMAT.md › Applets (Ort)",
    "key aus a-z, 0-9 und `-`, z. B. `federpendel`; gleich dem Ordnernamen und `key` in meta.json; keine unter Windows reservierten Namen wie `con` oder `nul`",
);
pub const APPLET_VERSION: Regel = (
    "applet.version",
    "FORMAT.md › Applets (meta.json, version)",
    "\"version\": <bisherige Version + 1>",
);
pub const APPLET_CODE: Regel = (
    "applet.code",
    "FORMAT.md › Applet-Protokoll v1 und Kit (app/src/applet/kit/applet-kit.js)",
    "Kit.start({\n  zeichnung: \"canvas\",\n  anim: true,\n  zeichne: function (ctx, w, info) { /* zeichnen mit w.<parameter>, info.breite, info.hoehe, info.t, info.farben */ },\n  messgroessen: {\n    T: function (w) { return 2 * Math.PI * Math.sqrt(w.m / w.D); }\n  }\n});",
);
pub const APPLET_SANDBOX: Regel = (
    "applet.sandbox",
    "FORMAT.md › Applet-Protokoll v1 (Transport) und app/public/applet/frame.html (CSP)",
    "Kein Netz, kein Speicher, kein eval: alles, was das Applet braucht, steht in applet.js und meta.json.",
);

pub fn applet_regel(text: &str) -> Regel {
    // "Preset `x` setzt den unbekannten Parameter `y`" is about the preset, so presets first.
    if text.contains("Preset `") {
        APPLET_PRESET
    } else if text.contains("Parameter `") {
        APPLET_PARAMETER
    } else if text.contains("Messgröße `") {
        APPLET_MESSGROESSE
    } else if text.contains("gruppen") {
        APPLET_GRUPPEN
    } else if text.contains("`key`") {
        APPLET_KEY
    } else if text.contains("`version`") {
        APPLET_VERSION
    } else {
        APPLET_META
    }
}

/// Line of the first name in backticks of `text` (e.g. "Parameter `m` …") in a JSON text.
fn zeile_von_name(json_text: &str, text: &str) -> Option<usize> {
    let name = text.split('`').nth(1).filter(|n| !n.is_empty())?;
    let gesucht = format!("\"{name}\"");
    json_text
        .lines()
        .position(|z| z.contains(&gesucht))
        .map(|i| i + 1)
}

pub const PRUEFUNG_KOPF: Regel = (
    "pruefung.frontmatter",
    "FORMAT.md › Typen › pruefung",
    "---\nid: <ULID, lässt der Server beim Entwurf selbst ein>\ntyp: pruefung\nschema: 1\ntitel: <z. B. Prüfung SoSe 2024>\nfach: <ID des Fachs, aus `faecher`>\ndatum: 2024-07-01\nart: pruefung\ndauer: 90\nmax: 40\nprof: <Name>\nteilaufgaben:\n- nr: '1a'\n  punkte: 4\n  titel: <kurz>\n  familie: <Aufgabenfamilie>\n  themen: [<Thema-ID>]\n---",
);
pub const PRUEFUNG_TEIL: Regel = (
    "pruefung.teilaufgabe",
    "FORMAT.md › Typen › pruefung (teilaufgaben)",
    "- nr: '2b'          # Text, eindeutig; '1.10' immer in Anführungszeichen\n  punkte: 7.5       # Zahl ≥ 0, halbe Punkte erlaubt\n  familie: <Familie>\n  themen: [<Thema-ID>]\n  hauptknoten: <Knoten-ID>\n  quelle: alt.pdf#page=47",
);
pub const PRUEFUNG_KI: Regel = (
    "pruefung.ki_probe",
    "docs/format/ki-probe.md › KI-Probeprüfung",
    "---\ntyp: pruefung\nschema: 1\ntitel: KI-Probeprüfung 1\nfach: <ID des Fachs>\nart: ki_probe\nki: ungeprueft\ndauer: 90\nmax: 40\nteilaufgaben:\n- nr: '1'\n  punkte: 40\n  titel: <kurz>\n  themen: [<Thema-ID>]\n---\n## 1\n\n:::frage\n<Aufgabenstellung>\n:::\n\n:::loesung\n<ganzer Lösungsweg>\n:::",
);
pub const PRUEFUNG_UNBERUEHRT: Regel = (
    "pruefung.unberuehrt",
    "FORMAT.md › Typen › pruefung (Vorschlag „unberührt“)",
    "# `unberuehrt` weglassen: das Häkchen setzt der Nutzer in der App.",
);

pub const FACH: Regel = (
    "fach",
    "FORMAT.md › Typen › fach",
    "---\ntyp: fach\nschema: 1\ntitel: <Name des Fachs oder Gebiets>\nkurz: <kurz, optional>\n---\nWorum es geht, frei als Markdown.\n\n(`datum`, `ects`, `prof`, `notenschluessel` nur, wenn es sie gibt: ein Gebiet ohne Prüfung lässt sie weg.)",
);
pub const THEMA: Regel = (
    "thema",
    "FORMAT.md › Typen › thema",
    "---\ntyp: thema\nschema: 1\ntitel: <Titel>\nfach: <ID des Fachs, aus `faecher`>\nkapitel: 2\nkapitel_titel: <Name des Kapitels>\nnr: 3\n---\nText des Themas als Markdown.",
);
pub const KARTE: Regel = (
    "karte",
    "docs/format/karten.md › Kartendateien",
    "---\ntyp: karte\nschema: 1\ntitel: <Frage>\nart: mc\nfach: <ID des Fachs>\nthema: <ID des Themas>\n---\n:::frage\nFrage mit $Formeln$?\n\n- [ ] falsch\n- [x] richtig\n:::\n\n:::loesung\nErklärung.\n:::\n\n(`art: formel`: `:::frage` ist der Name, `:::loesung` die Formel. `art: fallen`: Liste aus `- …`.)",
);
pub const NOTIZ: Regel = (
    "notiz",
    "docs/format/notizen.md › Datei",
    "---\ntyp: notiz\nschema: 1\ntitel: <Titel>\nfach: <ID, optional>\nthemen: [<Thema-ID>]\nknoten: [<Knoten-ID>]\n---\nText als Markdown, Links als [[<id>|Titel]].\n\n(Alles außer `titel` ist optional. Eine zweite Notiz zum selben einzelnen Thema braucht `seite: true`.)",
);
pub const KNOTEN: Regel = (
    "knoten",
    "FORMAT.md › Typen › knoten",
    "---\ntyp: knoten\nschema: 1\ntitel: <kurzer Name>\nart: formel\naussage: <Kernaussage in einem Satz>\nfach: <ID, optional>\nthemen:\n- <Thema-ID>\nfolgt_aus:\n- - <Knoten-ID>\n---\n$$Formel$$",
);
pub const LESEPLAN: Regel = (
    "leseplan",
    "docs/format/leseplan.md › Datei",
    "---\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: <ID des Fachs, aus `faecher`>\nabschnitte:\n- nr: '4.2'\n  titel: <Titel des Abschnitts>\n  art: lesen\n  quelle: <Name der Quelle>\n  seiten: 81-94\n  link: skript.pdf#page=81\n  minuten: 25\n  themen: [<Thema-ID>]\n- nr: '4.3'\n  titel: <Video zur Vorlesung>\n  art: video\n  link: https://example.org/video\n  optional: true\n---\n\n(Nur `nr` und `titel` sind je Abschnitt Pflicht. `nr` immer in Anführungszeichen.)",
);
pub const BILD: Regel = (
    "bild",
    "docs/format/bilder.md › Ablage",
    "pfad: anhang/<ordner>/<name>.svg (nur a-z, 0-9, `-`, `_`, `.`, `/`, keine Windows-Namen wie `con`)\nsvg: <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 100 100\">…</svg>\n\noder für png, jpg, jpeg, webp: base64: <Bilddaten>. Höchstens 2 MB, Rasterbilder höchstens 4096 Pixel je Kante. Im Text: ![Beschreibung](anhang/<ordner>/<name>.svg)",
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, schreibe, FACH_ORDNER, LEKTION};
    use lern_core::lektion;

    /// The rule ids are a stable interface, but the core reports German sentences. These
    /// cases send real broken lessons and `meta.json` files through the core check, so a
    /// reworded core message that loses its rule fails here instead of reaching clients.
    #[test]
    fn real_core_findings_keep_their_rule() {
        let (d, w) = beispiel();
        let rel = format!("{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md");
        let basis = std::fs::read_to_string(d.path().join(&rel)).unwrap();
        let faelle: &[(&str, &str, &str)] = &[
            ("fach: 01M61H2CE45YKR6N0PCTWSMM3C\n", "", "lektion.frontmatter"),
            ("## Erst raten {#s-wette}", "## Erst raten", "lektion.schritt"),
            (
                ":::kontrolle\n- E: Das Ergebnis",
                ":::kontroll\n- E: Das Ergebnis",
                "lektion.container",
            ),
            ("fest: [A]", "fest: [A]\nfoo: 1", "lektion.yaml"),
            ("fest: [A]", "fest: [A]\n# $x$", "lektion.yaml_ohne_latex"),
            (
                "preset: grundzustand\nfest: [A]",
                "preset: gibtsnicht\nfest: [A]",
                "lektion.szene",
            ),
            ("preset: masse-x4", "preset: gibtsnicht", "lektion.wette"),
            ("- [x] von $m$ und $D$", "- [ ] von $m$ und $D$", "lektion.frage"),
            ("wert: 3.1416", "wert: abc", "lektion.antwort"),
            ("- `2` (lesen)", "- `7` (lesen)", "lektion.fehlbilder"),
            (
                ":::kernaussage\nDie Periodendauer",
                ":::loesung\nx\n:::\n\n:::kernaussage\nDie Periodendauer",
                "lektion.tor",
            ),
            (
                "3. Es muss $\\omega^2 = \\frac{D}{m}$ gelten.\n",
                "",
                "lektion.hinweise",
            ),
            (
                "$T = 2\\pi\\sqrt{m/D}$ enthält $A$ nicht. Das gilt, solange die Feder linear ist.\n",
                "",
                "lektion.loesung",
            ),
            ("- O: Ein Kilogramm", "- X: Ein Kilogramm", "lektion.kontrolle"),
            (
                "## Was zählt {#s-auswahl verdeckt_ab=A}\n",
                "## Was zählt {#s-auswahl verdeckt_ab=A}\n\n:::kernaussage\nZwei.\n:::\n",
                "lektion.kernaussage",
            ),
            (
                "thema: 01M61H2CKRFX9D24ABQ3HJ2CND",
                "thema: 01M61H2C0000000000000000ZZ",
                "lektion.verweis",
            ),
            ("applet: test-feder", "applet: gibtsnicht", "lektion.applet"),
        ];
        for (alt, neu, regel) in faelle {
            assert!(basis.contains(alt), "Fall passt nicht mehr: {alt}");
            let text = basis.replacen(alt, neu, 1);
            let befunde = lektion::pruefe_text(Some(&w.vault), &text);
            let regeln: Vec<&str> = befunde.iter().map(|b| lektion_regel(&b.text).0).collect();
            assert!(regeln.contains(regel), "{regel}: {befunde:?}");
        }

        // File name and place need a file.
        schreibe(d.path(), "notizen/falsch.md", &basis);
        let befunde = lektion::pruefe_lektion(Some(&w.vault), &d.path().join("notizen/falsch.md"));
        let regeln: Vec<&str> = befunde.iter().map(|b| lektion_regel(&b.text).0).collect();
        assert!(regeln.contains(&"lektion.dateiname"), "{befunde:?}");
        assert!(regeln.contains(&"lektion.ort"), "{befunde:?}");

        let meta: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(d.path().join("applets/test-feder/meta.json")).unwrap(),
        )
        .unwrap();
        let applet_faelle: &[(&str, serde_json::Value, &str)] = &[
            (
                "/parameter/m/einheit",
                serde_json::Value::Null,
                "applet.parameter",
            ),
            (
                "/presets/grundzustand/parameter/x",
                serde_json::json!(1),
                "applet.presets",
            ),
            (
                "/messgroessen/T/einheit",
                serde_json::Value::Null,
                "applet.messgroessen",
            ),
            ("/gruppen", serde_json::json!(1), "applet.gruppen"),
            ("/key", serde_json::json!("anders"), "applet.key"),
            ("/version", serde_json::json!("eins"), "applet.version"),
            ("/protokoll", serde_json::json!(2), "applet.meta"),
        ];
        for (zeiger, wert, regel) in applet_faelle {
            let mut m = meta.clone();
            let (eltern, name) = zeiger.rsplit_once('/').unwrap();
            let ziel = if eltern.is_empty() {
                &mut m
            } else {
                m.pointer_mut(eltern).unwrap()
            };
            let obj = ziel.as_object_mut().unwrap();
            if wert.is_null() {
                obj.remove(name);
            } else {
                obj.insert(name.to_string(), wert.clone());
            }
            let tmp = tempfile::tempdir().unwrap();
            let ordner = tmp.path().join("test-feder");
            std::fs::create_dir(&ordner).unwrap();
            std::fs::write(ordner.join("meta.json"), m.to_string()).unwrap();
            let befunde = lektion::pruefe_applet(&ordner);
            let regeln: Vec<&str> = befunde.iter().map(|b| applet_regel(&b.text).0).collect();
            assert!(regeln.contains(regel), "{regel}: {befunde:?}");
        }
    }

    #[test]
    fn core_messages_find_their_rule() {
        for (text, regel) in [
            ("Schritt ohne ID, erwartet `## Titel {#s-<id>}`", "lektion.schritt"),
            ("`:::hinweise` hat 2 Stufen, vorgesehen sind genau 3", "lektion.hinweise"),
            ("```wette enthält `$`; Formeln gehören in Markdown, nicht in YAML", "lektion.yaml_ohne_latex"),
            ("```szene: Preset `x` gibt es in applets/k/meta.json nicht", "lektion.szene"),
            ("```wette braucht `applet` im Frontmatter", "lektion.wette"),
            ("Auswahl braucht mindestens 2 Optionen", "lektion.frage"),
            ("2. Option braucht `text`", "lektion.wette"),
            ("Fehlbild `0`: Option 4 gibt es nicht, nummeriert wird ab 0 (0 bis 2)", "lektion.fehlbilder"),
            ("`wert` fehlt in ```antwort", "lektion.antwort"),
            ("`fach` verweist auf 01JC8Z5Q6V3T9X0M2K4N7R8S1A, das gibt es im Vault nicht", "lektion.verweis"),
            ("`fach` fehlt", "lektion.frontmatter"),
            ("`typ: lektion` fehlt", "lektion.frontmatter"),
            ("unbekannter Block `:::hinweis` (erlaubt: frage)", "lektion.container"),
            ("`:::loesung` braucht im Schritt eine `:::frage` oder `verdeckt_ab`, sonst gibt es kein Versuchs-Tor", "lektion.tor"),
            ("Check `E` steht schon in Zeile 3", "lektion.kontrolle"),
            ("`:::frage` wird nicht mit `:::` geschlossen (ein Block endet spätestens vor dem nächsten Schritt)", "lektion.container"),
            ("Code-Block ```hinweise ist normaler Text; meintest du `:::hinweise`?", "lektion.container"),
            ("Applet `x` gibt es nicht (applets/x/meta.json fehlt)", "lektion.applet"),
            ("etwas ganz anderes", "lektion"),
        ] {
            assert_eq!(lektion_regel(text).0, regel, "{text}");
        }
    }

    #[test]
    fn applet_messages_get_rule_and_line() {
        let meta = "{\n  \"parameter\": {\n    \"m\": {}\n  }\n}";
        let b = Befund::fehler(None, "Parameter `m` braucht `einheit`");
        let m = Meldung::aus_applet("eingang/applets/x/meta.json", meta, &b);
        assert_eq!(m.regel, "applet.parameter");
        assert_eq!(m.zeile, Some(3));
        let j = m.json();
        assert_eq!(j["schwere"], "fehler");
        assert!(j["beispiel"].as_str().unwrap().contains("einheit"));
    }
}
