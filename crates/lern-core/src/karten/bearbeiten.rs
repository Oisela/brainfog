//! Changing a card from the app: its text and formula, nothing else (`docs/format/karten.md`).
//!
//! The ID and the file name stay, and so does the place in `reviews/`: the FSRS state hangs on the
//! ID. Only the text in question changes, byte for byte the rest of the file stays: frontmatter
//! with everything that belongs to the learner, and the blocks `:::mc` and `:::antwort`, which
//! are the second form of a card. After the change the file has to read as a card again and hold
//! those blocks unchanged, otherwise nothing is written.
//!
//! Imported card files are the one exception to the rule that `herkunft` locks an object
//! (`crate::bearbeiten`): the first change marks the file `bearbeitet`, and from then on the import
//! leaves it alone. Nodes stay locked like everything else that came from an import. A pair has no
//! file at all, it comes from two nodes.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde::Serialize;
use serde_yaml::Value as Yaml;

use super::bild_verdeckung::{self, pruefe_bild_verdeckung, BildVerdeckung};
use super::{
    alle_eintraege, block, datei_lesen, eigene_bloecke, knoten_art, ohne_block, DateiInhalt, Karte,
    ART_FALLEN, ART_FORMEL, ART_MC, BLOCK_MC, FELD_BEARBEITET,
};
use crate::atomic::write_atomic;
use crate::bearbeiten::{aendere_text, mit_koerper, titel_yaml, Aenderung};
use crate::error::{Error, Result};
use crate::frontmatter::Document;
use crate::objekte::{self, Objekt, Typ};
use crate::{bruecke, frontmatter, Id, Vault};

const GESPERRT_IMPORT: &str =
    "Dieser Knoten kommt aus einem Import. Ein neuer Import würde eine Änderung überschreiben, darum bleibt er hier unverändert.";
const GESPERRT_PAAR: &str =
    "Diese Karte entsteht aus zwei Knoten, sie hat keinen eigenen Text. Ändere die beiden Knoten.";
const GESPERRT_BLOCK: &str =
    "Der Block :::mc dieser Karte ist nicht geschlossen. Das muss zuerst in der Datei geklärt werden.";

/// One thing to edit. The app shows every field the same way; which ones a card has is decided
/// here, where the format is known.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenFeld.ts"))]
pub struct KartenFeld {
    pub name: String,
    pub titel: String,
    pub wert: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KartenEntwurf.ts"))]
pub struct KartenEntwurf {
    pub id: String,
    pub felder: Vec<KartenFeld>,
    /// Why this card cannot be changed here. No fields then.
    pub gesperrt: Option<String>,
    /// State of the file, to be named when saving.
    pub stand: String,
    /// Image occlusion fields if the card has a valid `bild_verdeckung`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bild_verdeckung: Option<BildVerdeckung>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KarteGespeichert.ts"))]
pub struct KarteGespeichert {
    /// The card in the form it has now; `None` if a change left it out of the cards.
    pub karte: Option<Karte>,
    pub stand: String,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn feld(name: &str, titel: &str, wert: impl Into<String>) -> KartenFeld {
    KartenFeld {
        name: name.to_string(),
        titel: titel.to_string(),
        wert: wert.into(),
    }
}

fn gesperrt(id: &str, grund: &str, stand: String) -> KartenEntwurf {
    KartenEntwurf {
        id: id.to_string(),
        felder: Vec::new(),
        gesperrt: Some(grund.to_string()),
        stand,
        bild_verdeckung: None,
    }
}

/// A `:::mc` line without its end: the rest of the file would look like part of the block.
fn mc_offen(body: &str) -> bool {
    body.lines().any(|z| z.trim_end() == ":::mc") && block(body, BLOCK_MC).is_none()
}

fn ist_knoten(doc: &Document) -> bool {
    doc.get_str("typ") == Some(Typ::Knoten.as_str())
}

/// The object behind a card; pairs have none.
fn objekt_von(vault: &Vault, karte: &str) -> Result<Option<Objekt>> {
    let Ok(id) = karte.parse::<Id>() else {
        return Ok(None);
    };
    let o =
        objekte::find(vault, id)?.ok_or_else(|| abgelehnt("Diese Karte gibt es nicht mehr."))?;
    let doc = &o.doc;
    if doc.get_str("typ") == Some(Typ::Karte.as_str()) || ist_knoten(doc) {
        Ok(Some(o))
    } else {
        Err(abgelehnt("Das ist keine Karte."))
    }
}

fn felder_der_datei(doc: &Document) -> Result<Vec<KartenFeld>> {
    let block_oder_leer = |name: &str| block(&doc.body, name).unwrap_or_default();
    match datei_lesen(doc).map_err(abgelehnt)? {
        DateiInhalt::Mc { .. } => Ok(vec![
            feld("frage", "Frage und Optionen", block_oder_leer("frage")),
            feld("loesung", "Erklärung", block_oder_leer("loesung")),
        ]),
        DateiInhalt::Formel { .. } => Ok(vec![
            feld("frage", "Name der Formel", block_oder_leer("frage")),
            feld("loesung", "Formel", block_oder_leer("loesung")),
        ]),
        DateiInhalt::Fallen(_) => Ok(vec![feld(
            "fallen",
            "Fallen, jede als Zeile mit - davor",
            doc.body.trim(),
        )]),
        // shortcut: no editor for variants yet, a bad one goes with "Karte ist schlecht".
        DateiInhalt::Variante(_) => Err(abgelehnt(
            "Eine Variante lässt sich hier nicht ändern. Ist sie schlecht, drück „Karte ist schlecht“.",
        )),
    }
}

fn felder_des_knotens(doc: &Document) -> Vec<KartenFeld> {
    let wort = |key: &str| doc.get_str(key).unwrap_or_default().trim().to_string();
    vec![
        feld("titel", "Titel, daraus wird die Frage", wort("titel")),
        feld("aussage", "Kernaussage", wort("aussage")),
        feld("gueltig_wenn", "Gilt, wenn", wort("gueltig_wenn")),
        feld(
            "text",
            "Formel und Text",
            ohne_block(&doc.body, BLOCK_MC).trim(),
        ),
    ]
}

/// What the app offers for a card. Reasons are answers, not errors: the card just stays as it is.
pub fn entwurf(vault: &Vault, karte: &str) -> Result<KartenEntwurf> {
    let Some(o) = objekt_von(vault, karte)? else {
        return Ok(gesperrt(karte, GESPERRT_PAAR, String::new()));
    };
    let text = std::fs::read(&o.path).map_err(crate::error::io(&o.path))?;
    let stand = bruecke::stand(&text);
    if ist_knoten(&o.doc) && o.doc.meta.contains_key("herkunft") {
        return Ok(gesperrt(karte, GESPERRT_IMPORT, stand));
    }
    if mc_offen(&o.doc.body) {
        return Ok(gesperrt(karte, GESPERRT_BLOCK, stand));
    }
    let felder = if ist_knoten(&o.doc) {
        if knoten_art(o.doc.get_str("art")).is_none() {
            return Err(abgelehnt("Dieser Knoten ist keine Karte."));
        }
        felder_des_knotens(&o.doc)
    } else {
        felder_der_datei(&o.doc)?
    };
    Ok(KartenEntwurf {
        id: karte.to_string(),
        felder,
        gesperrt: None,
        stand,
        bild_verdeckung: bild_verdeckung::von(&o.doc),
    })
}

/// Text from a field: LF, no blanks around it. A line starting with `:::` would end the block it
/// goes into, or open one, and the card would read differently from what was typed.
fn eingabe(wert: &str, name: &str) -> Result<String> {
    let wert = wert.replace("\r\n", "\n");
    let wert = wert.trim();
    if wert.lines().any(|z| z.trim_start().starts_with(":::")) {
        return Err(abgelehnt(format!(
            "Eine Zeile mit ::: gehört nicht in das Feld „{name}“."
        )));
    }
    Ok(wert.to_string())
}

/// `body` with the inside of `:::<name>` replaced, or with the block added if it is not there.
fn block_setzen(body: &str, name: &str, inhalt: &str) -> String {
    let zeilen: Vec<&str> = body.lines().collect();
    let kopf = format!(":::{name}");
    let anfang = zeilen.iter().position(|z| z.trim_end() == kopf);
    let ende = anfang.and_then(|a| {
        zeilen[a + 1..]
            .iter()
            .position(|z| z.trim_end() == ":::")
            .map(|e| a + 1 + e)
    });
    let (Some(a), Some(e)) = (anfang, ende) else {
        if inhalt.is_empty() {
            return body.to_string();
        }
        let davor = body.trim_end();
        let abstand = if davor.is_empty() { "" } else { "\n\n" };
        return format!("{davor}{abstand}{kopf}\n{inhalt}\n:::\n");
    };
    let mut out: Vec<&str> = zeilen[..=a].to_vec();
    if !inhalt.is_empty() {
        out.extend(inhalt.lines());
    }
    out.extend(&zeilen[e..]);
    let mut neu = out.join("\n");
    if body.ends_with('\n') {
        neu.push('\n');
    }
    neu
}

fn neue_datei(o: &Objekt, alt: &str, felder: &BTreeMap<String, String>) -> Result<String> {
    let mut body = o.doc.body.replace("\r\n", "\n");
    for (name, titel, pflicht) in [
        ("frage", "Frage", true),
        (
            "loesung",
            "Lösung",
            o.doc.get_str("art") == Some(ART_FORMEL),
        ),
    ] {
        let Some(wert) = felder.get(name) else {
            continue;
        };
        let wert = eingabe(wert, titel)?;
        if pflicht && wert.is_empty() {
            return Err(abgelehnt(format!("Das Feld „{titel}“ ist leer.")));
        }
        body = block_setzen(&body, name, &wert);
    }
    if let (Some(ART_FALLEN), Some(wert)) = (o.doc.get_str("art"), felder.get("fallen")) {
        body = format!("{}\n", eingabe(wert, "Fallen")?);
    }
    let neu = mit_koerper(alt, &body)?;
    let doc = frontmatter::parse(&neu).map_err(abgelehnt)?;
    if let Err(grund) = datei_lesen(&doc) {
        let wie = if doc.get_str("art") == Some(ART_MC) {
            " Optionen stehen als - [ ] und - [x] untereinander."
        } else {
            ""
        };
        return Err(abgelehnt(format!("So ist es keine Karte: {grund}.{wie}")));
    }
    if eigene_bloecke(&doc) != eigene_bloecke(&o.doc) {
        return Err(abgelehnt(
            "Die zweite Form der Karte wäre verloren gegangen.",
        ));
    }
    Ok(neu)
}

/// A frontmatter line, only if its value really changes: an untouched line keeps its form.
fn zeile_aendern<'a>(
    doc: &Document,
    key: &'a str,
    wert: Option<&String>,
    aenderungen: &mut Vec<Aenderung<'a>>,
) -> Result<()> {
    let Some(wert) = wert else { return Ok(()) };
    let wert = wert.split_whitespace().collect::<Vec<_>>().join(" ");
    if doc.get_str(key).unwrap_or_default().trim() == wert {
        return Ok(());
    }
    aenderungen.push(if wert.is_empty() {
        (key, None)
    } else {
        let (yaml, wert) = titel_yaml(&wert)?;
        (key, Some((yaml, Yaml::String(wert))))
    });
    Ok(())
}

fn neuer_knoten(o: &Objekt, alt: &str, felder: &BTreeMap<String, String>) -> Result<String> {
    let doc = &o.doc;
    if felder.get("titel").is_some_and(|t| t.trim().is_empty()) {
        return Err(abgelehnt("Der Titel darf nicht leer sein."));
    }
    let mut aenderungen = Vec::new();
    for key in ["titel", "aussage", "gueltig_wenn"] {
        zeile_aendern(doc, key, felder.get(key), &mut aenderungen)?;
    }
    let mut neu = aendere_text(&o.path, alt, &aenderungen, true, true)?;

    let mc = block(&doc.body, BLOCK_MC);
    if let Some(text) = felder.get("text") {
        let text = text.replace("\r\n", "\n");
        let text = text.trim();
        if ohne_block(&doc.body, BLOCK_MC).trim() != text {
            if mc.is_some() && text.lines().any(|z| z.trim_end() == ":::mc") {
                return Err(abgelehnt("Diese Karte hat schon einen Block :::mc."));
            }
            let mut koerper = text.to_string();
            if let Some(m) = &mc {
                let abstand = if koerper.is_empty() { "" } else { "\n\n" };
                koerper.push_str(&format!("{abstand}:::mc\n{m}\n:::"));
            }
            if !koerper.is_empty() {
                koerper.push('\n');
            }
            neu = mit_koerper(&neu, &koerper)?;
        }
    }
    let gelesen = frontmatter::parse(&neu).map_err(abgelehnt)?;
    if block(&gelesen.body, BLOCK_MC) != mc {
        return Err(abgelehnt(
            "Die zweite Form der Karte wäre verloren gegangen.",
        ));
    }
    let aussage = gelesen.get_str("aussage").unwrap_or_default().trim();
    if aussage.is_empty() && ohne_block(&gelesen.body, BLOCK_MC).trim().is_empty() {
        return Err(abgelehnt("Die Karte hätte keine Antwort."));
    }
    Ok(neu)
}

/// The mark that keeps the import away. Only imported files need it: without `herkunft` the import
/// never touches a file anyway, and such a file stays byte for byte what the learner wrote.
fn import_markieren(o: &Objekt, neu: String) -> Result<String> {
    if !o.doc.meta.contains_key("herkunft") {
        return Ok(neu);
    }
    let zeile = ("true".to_string(), Yaml::Bool(true));
    aendere_text(
        &o.path,
        &neu,
        &[(FELD_BEARBEITET, Some(zeile))],
        false,
        false,
    )
}

/// The file with what the fields say, without writing it; checks everything [`speichern`] checks.
fn neue_fassung(
    vault: &Vault,
    karte: &str,
    stand: &str,
    felder: &BTreeMap<String, String>,
) -> Result<(Objekt, String, String)> {
    let e = entwurf(vault, karte)?;
    if let Some(grund) = e.gesperrt {
        return Err(abgelehnt(grund));
    }
    let Some(o) = objekt_von(vault, karte)? else {
        return Err(abgelehnt(GESPERRT_PAAR));
    };
    if e.stand != stand {
        return Err(abgelehnt(
            "Die Karte hat sich inzwischen geändert. Öffne sie noch einmal.",
        ));
    }
    let alt = std::fs::read_to_string(&o.path).map_err(crate::error::io(&o.path))?;
    let neu = if ist_knoten(&o.doc) {
        neuer_knoten(&o, &alt, felder)?
    } else {
        neue_datei(&o, &alt, felder)?
    };
    Ok((o, alt, neu))
}

/// Whether [`speichern`] would take these fields now. Writes nothing.
pub fn pruefen(
    vault: &Vault,
    karte: &str,
    stand: &str,
    felder: &BTreeMap<String, String>,
) -> Result<()> {
    neue_fassung(vault, karte, stand, felder).map(|_| ())
}

/// Saves what the fields say. Fields left out stay as they are. `stand` is what the app showed:
/// the file may have changed meanwhile (a sync, the bridge), and then nothing is overwritten.
pub fn speichern(
    vault: &Vault,
    karte: &str,
    stand: &str,
    felder: &BTreeMap<String, String>,
    heute: NaiveDate,
) -> Result<KarteGespeichert> {
    let sperre = bruecke::sperre_nehmen(vault)?;
    let (o, alt, neu) = neue_fassung(vault, karte, stand, felder)?;
    let neu = if neu == alt {
        neu
    } else {
        let neu = import_markieren(&o, neu)?;
        write_atomic(&o.path, neu.as_bytes())?;
        neu
    };
    drop(sperre);
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    Ok(KarteGespeichert {
        karte: eintraege
            .into_iter()
            .map(|e| e.karte)
            .find(|k| k.id == karte),
        stand: bruecke::stand(neu.as_bytes()),
    })
}

/// Saves or removes `bild_verdeckung` in the frontmatter of a card or node, leaving the rest of
/// the file byte for byte. Refuses invalid masks or a stale `stand` before writing anything.
pub fn bild_verdeckung_speichern(
    vault: &Vault,
    karte: &str,
    stand: &str,
    verdeckung: Option<&BildVerdeckung>,
    heute: NaiveDate,
) -> Result<KarteGespeichert> {
    if let Some(v) = verdeckung {
        if let Err(fehler) = pruefe_bild_verdeckung(v) {
            return Err(abgelehnt(format!(
                "Ungültige Bild-Verdeckung: {}",
                fehler.join("; ")
            )));
        }
    }
    let sperre = bruecke::sperre_nehmen(vault)?;
    let e = entwurf(vault, karte)?;
    if let Some(grund) = e.gesperrt {
        return Err(abgelehnt(grund));
    }
    let Some(o) = objekt_von(vault, karte)? else {
        return Err(abgelehnt(GESPERRT_PAAR));
    };
    if e.stand != stand {
        return Err(abgelehnt(
            "Die Karte hat sich inzwischen geändert. Öffne sie noch einmal.",
        ));
    }
    let alt = std::fs::read_to_string(&o.path).map_err(crate::error::io(&o.path))?;
    let aenderung = match verdeckung {
        Some(v) => {
            let wert = serde_yaml::to_value(v).map_err(|e| abgelehnt(e.to_string()))?;
            let block = serde_yaml::to_string(v).map_err(|e| abgelehnt(e.to_string()))?;
            let mut eingerueckt = String::new();
            for z in block.lines() {
                eingerueckt.push('\n');
                eingerueckt.push_str("  ");
                eingerueckt.push_str(z);
            }
            ("bild_verdeckung", Some((eingerueckt, wert)))
        }
        None => ("bild_verdeckung", None),
    };
    // Imported card files are editable and get `bearbeitet: true`; imported nodes were blocked above.
    let neu = aendere_text(&o.path, &alt, &[aenderung], false, true)?;
    let neu = if neu == alt {
        neu
    } else {
        let neu = import_markieren(&o, neu)?;
        write_atomic(&o.path, neu.as_bytes())?;
        neu
    };
    drop(sperre);
    let (eintraege, _) = alle_eintraege(vault, heute)?;
    Ok(KarteGespeichert {
        karte: eintraege
            .into_iter()
            .map(|e| e.karte)
            .find(|k| k.id == karte),
        stand: bruecke::stand(neu.as_bytes()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::karten::{bewerten, stand as fsrs_stand};
    use chrono::{DateTime, FixedOffset};

    const MC_DATEI: &str = "---\nid: ID\ntyp: karte\nschema: 1\ntitel: Frage\nart: mc\ntiefe: koennen\nfach: 01M63GBT56G637ZN7Z7N0XAC5X\nvorbild: true\n# ein Kommentar\n---\n:::frage\nWie groß?\n\n- [ ] $1$\n- [x] $2$\n:::\n\n:::loesung\nDarum.\n:::\n\n:::antwort\nEigene Antwort\n:::\n";

    struct Welt {
        _dir: tempfile::TempDir,
        v: Vault,
        fach: Id,
    }

    fn welt() -> Welt {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Fach", None).unwrap();
        Welt {
            _dir: dir,
            v,
            fach: fach.id().unwrap(),
        }
    }

    fn heute() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 10, 31).unwrap()
    }

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-10-31T10:00:00+01:00").unwrap()
    }

    fn felder(paare: &[(&str, &str)]) -> BTreeMap<String, String> {
        paare
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    impl Welt {
        fn datei(&self, inhalt: &str) -> (String, std::path::PathBuf) {
            let o = objekte::create(&self.v, Typ::Karte, "Frage", Some(self.fach)).unwrap();
            let id = o.id().unwrap().to_string();
            std::fs::write(&o.path, inhalt.replace("ID", &id)).unwrap();
            (id, o.path)
        }

        fn knoten(&self, kopf: &str, text: &str) -> (String, std::path::PathBuf) {
            let o = objekte::create(&self.v, Typ::Knoten, "Hall", None).unwrap();
            let id = o.id().unwrap().to_string();
            let inhalt = format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: Hall\nart: formel\n{kopf}---\n{text}"
            );
            std::fs::write(&o.path, inhalt).unwrap();
            (id, o.path)
        }

        fn sichere(&self, id: &str, f: &[(&str, &str)]) -> Result<KarteGespeichert> {
            let e = entwurf(&self.v, id)?;
            speichern(&self.v, id, &e.stand, &felder(f), heute())
        }
    }

    #[test]
    fn text_changes_and_everything_else_stays_byte_for_byte() {
        let w = welt();
        let (id, pfad) = w.datei(MC_DATEI);
        let e = entwurf(&w.v, &id).unwrap();
        assert_eq!(e.felder[0].wert, "Wie groß?\n\n- [ ] $1$\n- [x] $2$");
        assert_eq!(e.felder[1].wert, "Darum.");

        w.sichere(
            &id,
            &[
                ("frage", "Wie groß ist $\\pi$?\n\n- [ ] $1$\n- [x] $3$"),
                ("loesung", "$$\\pi \\approx 3$$"),
            ],
        )
        .unwrap();
        let soll = MC_DATEI
            .replace("ID", &id)
            .replace("Wie groß?", "Wie groß ist $\\pi$?")
            .replace("- [x] $2$", "- [x] $3$")
            .replace("Darum.", "$$\\pi \\approx 3$$");
        assert_eq!(std::fs::read_to_string(pfad).unwrap(), soll);
    }

    #[test]
    fn id_file_and_history_of_a_card_stay() {
        let w = welt();
        let (id, pfad) = w.knoten("aussage: Satz\n", "$$R$$\n");
        bewerten(&w.v, "S", &id, 3, jetzt()).unwrap();
        let vorher = fsrs_stand(&w.v).unwrap();
        w.sichere(&id, &[("text", "$$R_H = -1/(ne)$$")]).unwrap();
        assert_eq!(fsrs_stand(&w.v).unwrap(), vorher);
        assert!(pfad.is_file());
        assert_eq!(
            objekte::find(&w.v, id.parse().unwrap())
                .unwrap()
                .unwrap()
                .path,
            pfad
        );
    }

    #[test]
    fn a_node_keeps_its_second_form_and_what_is_the_learners() {
        let w = welt();
        let mc = ":::mc\nWelche?\n\n- [ ] $a$\n- [x] $b$\n:::\n";
        let (id, pfad) = w.knoten(
            "aussage: Alt\ntiefe: erkennen\nvorbild: true\nthemen: [01M63GBXDHR96JVT5CKSW5EDHP]\n",
            &format!("$$R$$\n\n{mc}"),
        );
        let e = entwurf(&w.v, &id).unwrap();
        let text = e.felder.iter().find(|f| f.name == "text").unwrap();
        assert_eq!(text.wert, "$$R$$", "the block is not part of the text");

        let g = w
            .sichere(
                &id,
                &[
                    ("titel", "Hall-Konstante: neu"),
                    ("aussage", "Neu"),
                    ("gueltig_wenn", "ein Bandtyp"),
                    ("text", "$$R_H$$"),
                ],
            )
            .unwrap();
        assert!(g.stand != e.stand);
        let t = std::fs::read_to_string(pfad).unwrap();
        assert!(
            t.contains("tiefe: erkennen\nvorbild: true\nthemen: [01M63GBXDHR96JVT5CKSW5EDHP]\n")
        );
        assert!(t.contains("titel: 'Hall-Konstante: neu'\n"), "{t}");
        assert!(t.contains("aussage: Neu\n"));
        assert!(t.contains("gueltig_wenn: ein Bandtyp\n"));
        assert!(t.ends_with(&format!("---\n$$R_H$$\n\n{mc}")), "{t}");
    }

    #[test]
    fn crlf_files_stay_crlf() {
        let w = welt();
        let (id, pfad) = w.datei(&MC_DATEI.replace('\n', "\r\n"));
        w.sichere(&id, &[("loesung", "Eins\nZwei")]).unwrap();
        let t = std::fs::read_to_string(pfad).unwrap();
        assert!(t.contains("Eins\r\nZwei\r\n"));
        assert!(!t.replace("\r\n", "").contains('\n'), "{t:?}");
    }

    #[test]
    fn a_missing_explanation_is_added_and_an_empty_one_kept_out() {
        let w = welt();
        let datei = MC_DATEI.replace(":::loesung\nDarum.\n:::\n\n", "");
        let (id, pfad) = w.datei(&datei);
        w.sichere(&id, &[("loesung", "")]).unwrap();
        assert!(!std::fs::read_to_string(&pfad)
            .unwrap()
            .contains(":::loesung"));
        w.sichere(&id, &[("loesung", "Neu")]).unwrap();
        let t = std::fs::read_to_string(&pfad).unwrap();
        assert!(
            t.ends_with(":::antwort\nEigene Antwort\n:::\n\n:::loesung\nNeu\n:::\n"),
            "{t}"
        );
    }

    #[test]
    fn what_would_not_be_a_card_is_refused_and_nothing_written() {
        let w = welt();
        let (id, pfad) = w.datei(MC_DATEI);
        let vorher = std::fs::read(&pfad).unwrap();
        for f in [
            [("frage", "Ohne Optionen")],
            [("frage", "Text\n\n- [ ] nur\n- [ ] falsche")],
            [("frage", "Wie?\n:::\n\n:::antwort\nweg\n\n- [x] a\n- [ ] b")],
            [("frage", "")],
        ] {
            assert!(w.sichere(&id, &f).is_err(), "{f:?}");
        }
        assert_eq!(std::fs::read(&pfad).unwrap(), vorher);
        let (fn_id, _) = w.datei("---\nid: ID\ntyp: karte\nschema: 1\ntitel: F\nart: formel\n---\n:::frage\nName\n:::\n\n:::loesung\n$x$\n:::\n");
        assert!(w.sichere(&fn_id, &[("loesung", " ")]).is_err());
        let (k, _) = w.knoten("", "$$R$$\n");
        assert!(w.sichere(&k, &[("text", "")]).is_err());
        assert!(w.sichere(&k, &[("titel", "  ")]).is_err());
    }

    #[test]
    fn a_change_elsewhere_is_never_overwritten() {
        let w = welt();
        let (id, pfad) = w.datei(MC_DATEI);
        let e = entwurf(&w.v, &id).unwrap();
        let neuer = MC_DATEI.replace("ID", &id).replace("Darum.", "Vom Handy.");
        std::fs::write(&pfad, &neuer).unwrap();
        let f = felder(&[("loesung", "Hier")]);
        assert!(speichern(&w.v, &id, &e.stand, &f, heute()).is_err());
        assert_eq!(std::fs::read_to_string(pfad).unwrap(), neuer);
    }

    #[test]
    fn an_imported_card_gets_the_mark_with_its_first_change_and_keeps_the_rest() {
        let w = welt();
        let quelle = MC_DATEI.replace("tiefe:", "herkunft: lernzentrale:e4/mc/x\ntiefe:");
        let (id, pfad) = w.datei(&quelle);
        let e = entwurf(&w.v, &id).unwrap();
        assert!(e.gesperrt.is_none());

        // Saving what is there is no change, the import may go on owning the file.
        let alle: Vec<(&str, &str)> = e
            .felder
            .iter()
            .map(|f| (f.name.as_str(), f.wert.as_str()))
            .collect();
        w.sichere(&id, &alle).unwrap();
        assert_eq!(
            std::fs::read_to_string(&pfad).unwrap(),
            quelle.replace("ID", &id)
        );

        w.sichere(&id, &[("loesung", "Neu")]).unwrap();
        let soll = quelle
            .replace("ID", &id)
            .replace("# ein Kommentar\n", "# ein Kommentar\nbearbeitet: true\n")
            .replace("Darum.", "Neu");
        assert_eq!(std::fs::read_to_string(&pfad).unwrap(), soll);

        // A second change leaves the one line alone.
        w.sichere(&id, &[("loesung", "Noch neuer")]).unwrap();
        let t = std::fs::read_to_string(&pfad).unwrap();
        assert_eq!(t.matches("bearbeitet: true").count(), 1);
        assert!(t.contains(":::antwort\nEigene Antwort\n:::"), "{t}");
    }

    #[test]
    fn imported_nodes_stay_closed_like_every_other_imported_object() {
        let w = welt();
        let (k, pfad) = w.knoten("herkunft: lernzentrale:e4/x\n", "$$R$$\n");
        let e = entwurf(&w.v, &k).unwrap();
        assert!(e.felder.is_empty());
        assert!(e.gesperrt.as_deref().unwrap().contains("Import"));
        let vorher = std::fs::read(&pfad).unwrap();
        let f = felder(&[("text", "Hier")]);
        assert!(speichern(&w.v, &k, &e.stand, &f, heute()).is_err());
        assert_eq!(std::fs::read(&pfad).unwrap(), vorher);
    }

    #[test]
    fn traps_change_as_one_text_and_stay_a_list() {
        let w = welt();
        let datei = "---\nid: ID\ntyp: karte\nschema: 1\ntitel: Fallen\nart: fallen\nherkunft: lernzentrale:e4/fallen/x\n---\n- Alt\n";
        let (id, pfad) = w.datei(datei);
        let e = entwurf(&w.v, &id).unwrap();
        assert_eq!(e.felder[0].wert, "- Alt");
        assert!(w.sichere(&id, &[("fallen", "kein Punkt")]).is_err());
        let g = w.sichere(&id, &[("fallen", "- Neu\n- Zwei")]).unwrap();
        assert!(g.karte.is_none(), "traps are no card of a round");
        let t = std::fs::read_to_string(pfad).unwrap();
        assert!(t.ends_with("bearbeitet: true\n---\n- Neu\n- Zwei\n"), "{t}");
    }

    #[test]
    fn a_pair_has_no_text_of_its_own() {
        let w = welt();
        let e = entwurf(&w.v, &format!("v-{}-{}", Id::new(), Id::new())).unwrap();
        assert!(e.felder.is_empty() && e.gesperrt.is_some());
    }

    #[test]
    fn an_open_block_does_not_swallow_the_rest_of_the_node() {
        let w = welt();
        let (id, pfad) = w.knoten("", "$$R$$\n\n:::mc\nFrage\n\nWichtiger Rest\n");
        assert!(entwurf(&w.v, &id).unwrap().gesperrt.is_some());
        let vorher = std::fs::read(&pfad).unwrap();
        assert!(w.sichere(&id, &[("text", "x")]).is_err());
        assert_eq!(std::fs::read(&pfad).unwrap(), vorher);
    }

    #[test]
    fn nothing_changed_writes_nothing_and_the_saved_card_comes_back() {
        let w = welt();
        let (id, pfad) = w.knoten("aussage: Satz\n", "$$R$$\n");
        let vorher = std::fs::metadata(&pfad).unwrap().modified().unwrap();
        let e = entwurf(&w.v, &id).unwrap();
        let alle: Vec<(&str, &str)> = e
            .felder
            .iter()
            .map(|f| (f.name.as_str(), f.wert.as_str()))
            .collect();
        let g = w.sichere(&id, &alle).unwrap();
        assert_eq!(g.stand, e.stand);
        assert_eq!(
            std::fs::metadata(&pfad).unwrap().modified().unwrap(),
            vorher
        );
        assert_eq!(g.karte.unwrap().antwort, "$$R$$");
    }

    #[test]
    fn bild_verdeckung_can_be_saved_updated_and_removed() {
        use super::super::bild_verdeckung::VerdeckFeld;

        let w = welt();
        let (id, pfad) = w.knoten("aussage: Satz\n", "$$R$$\n");
        let e = entwurf(&w.v, &id).unwrap();
        assert_eq!(e.bild_verdeckung, None);

        let v1 = BildVerdeckung {
            bild_pfad: "anhang/optik/linse.png".into(),
            felder: vec![VerdeckFeld {
                id: "f1".into(),
                x: 0.1,
                y: 0.2,
                breite: 0.3,
                hoehe: 0.25,
                loesung: "Brennpunkt".into(),
                hinweis: Some("Mitte".into()),
            }],
        };
        let g1 = bild_verdeckung_speichern(&w.v, &id, &e.stand, Some(&v1), heute()).unwrap();
        assert_eq!(
            g1.karte.as_ref().unwrap().bild_verdeckung.as_ref(),
            Some(&v1)
        );
        assert_eq!(
            entwurf(&w.v, &id).unwrap().bild_verdeckung,
            Some(v1.clone())
        );

        // Stale stand is rejected without modifying the file.
        let vorher = std::fs::read(&pfad).unwrap();
        assert!(bild_verdeckung_speichern(&w.v, &id, &e.stand, None, heute()).is_err());
        assert_eq!(std::fs::read(&pfad).unwrap(), vorher);

        // Invalid occlusion is rejected without modifying the file.
        let kaputt = BildVerdeckung {
            bild_pfad: "../geheim.png".into(),
            felder: v1.felder.clone(),
        };
        assert!(bild_verdeckung_speichern(&w.v, &id, &g1.stand, Some(&kaputt), heute()).is_err());
        assert_eq!(std::fs::read(&pfad).unwrap(), vorher);

        // Update and then remove.
        let v2 = BildVerdeckung {
            bild_pfad: "anhang/optik/linse.png".into(),
            felder: vec![
                v1.felder[0].clone(),
                VerdeckFeld {
                    id: "f2".into(),
                    x: 0.5,
                    y: 0.5,
                    breite: 0.2,
                    hoehe: 0.2,
                    loesung: "Gegenstand".into(),
                    hinweis: None,
                },
            ],
        };
        let g2 = bild_verdeckung_speichern(&w.v, &id, &g1.stand, Some(&v2), heute()).unwrap();
        assert_eq!(
            g2.karte.as_ref().unwrap().bild_verdeckung.as_ref(),
            Some(&v2)
        );

        let g3 = bild_verdeckung_speichern(&w.v, &id, &g2.stand, None, heute()).unwrap();
        assert_eq!(g3.karte.as_ref().unwrap().bild_verdeckung, None);
        assert!(!std::fs::read_to_string(&pfad)
            .unwrap()
            .contains("bild_verdeckung"));
    }
}
