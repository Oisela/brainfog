//! Learning beside a PDF or a note (0.9, WBB3): the companion board of a file, and the rules of
//! the tutor while that file is open next to it. What code can check is checked here, for the
//! tutor in the app and `lern-mcp --rolle tutor` alike; the prompt only says why. See
//! `docs/format/whiteboard.md`, „Begleit-Board“.

use serde_json::json;

use super::matrix::{ZELLE_B, ZELLE_H};
use super::*;
use crate::buehne::Bereich;
use crate::dateien;

/// New tiles one answer may lay beside an open file.
pub const MAX_KACHELN: usize = 3;
const MAX_TEXT: usize = 2000;
const MAX_ZEILE: usize = 200;
/// Elements that belong to a tile and take no room of their own.
const KEINE_KACHEL: &[&str] = &["pfeil", "strich", "gruppe", "zeile"];

/// The file open beside the board and the place in it he asked about. Comes from the window (or
/// `lern-mcp --begleit`), so it is cleaned like anything from outside ([`Begleit::sauber`]).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Begleit {
    /// The path as `zeige_pdf` takes it, `T3/Skriptum.pdf`, or that of a note.
    pub datei: String,
    /// Its fixed ID, where it has one.
    pub kennung: Option<String>,
    pub seite: Option<u32>,
    /// The marked text; `None` for a drawn frame in a scan.
    pub text: Option<String>,
    pub bereich: Option<Bereich>,
    /// The heading over the marked place of a note.
    pub abschnitt: Option<String>,
    /// He asked for another file himself; set by code from his request.
    pub anderes: bool,
    /// He asked for a lesson or an exercise himself; set by code from his request.
    pub lektion: bool,
}

impl Begleit {
    /// The context without what does not belong in a prompt; `None` when it names no file.
    pub fn sauber(self) -> Option<Self> {
        let zeile = |t: String, max: usize| {
            let t: String = t.chars().filter(|c| !c.is_control()).take(max).collect();
            Some(t.trim().to_string()).filter(|t| !t.is_empty())
        };
        Some(Begleit {
            datei: zeile(self.datei, 1000)?,
            kennung: self.kennung.filter(|k| k.parse::<Id>().is_ok()),
            seite: self.seite.filter(|s| *s > 0),
            text: self
                .text
                .map(|t| t.replace(['\n', '\r', '\t'], " "))
                .and_then(|t| zeile(t, MAX_TEXT)),
            bereich: self.bereich.filter(Bereich::auf_seite),
            abschnitt: self.abschnitt.and_then(|a| zeile(a, MAX_ZEILE)),
            ..self
        })
    }

    pub fn ist_pdf(&self) -> bool {
        self.datei.to_lowercase().ends_with(".pdf")
    }

    /// Whether `quelle` (a path, a plain file name or a fixed ID) names the open file.
    pub fn ist_offen(&self, quelle: &str) -> bool {
        let q = quelle.trim();
        if self.kennung.as_deref() == Some(q) || self.datei == q {
            return true;
        }
        // A plain name is enough; two paths have to be the same path.
        !q.contains('/') && crate::pdf::name_von(&self.datei).eq_ignore_ascii_case(q)
    }

    /// What goes along with his question: the open file, the place, and the rules checked below.
    pub fn text(&self) -> String {
        let mut t = format!("Begleit-Modus: neben dem Brett liegt {}", self.datei);
        if let Some(k) = &self.kennung {
            t.push_str(&format!(" (Kennung {k})"));
        }
        if let Some(s) = self.seite {
            t.push_str(&format!(", Seite {s}"));
        }
        t.push('\n');
        if let Some(a) = &self.abschnitt {
            t.push_str(&format!("Abschnitt: {a}\n"));
        }
        if let Some(b) = &self.bereich {
            t.push_str(&format!(
                "Rechteck der Stelle (Anteile der Seite): {}\n",
                json!({"x": b.x, "y": b.y, "b": b.b, "h": b.h})
            ));
        }
        match &self.text {
            Some(x) => t.push_str(&format!("Markierte Stelle: {x}\n")),
            None if self.bereich.is_some() => t.push_str(
                "Die Stelle hat keinen Text (Scan): Der Ausschnitt liegt als Bild an seiner Nachricht.\n",
            ),
            None => {}
        }
        t.push_str(&format!(
            "Er liest diese Datei und fragt dazu. Antworte mit 1 bis {MAX_KACHELN} kompakten Kacheln (je höchstens {ZELLE_B}×{ZELLE_H}) auf dem offenen Brett, ohne neues Whiteboard, ohne Plan und ohne Lektion. "
        ));
        if self.ist_pdf() {
            t.push_str("Zeig mit `zeige_pdf` genau auf die Stelle in dieser Datei (`seite`, `markiere`). Formeln daraus tragen in `herkunft` Datei, Seite und `bereich`. ");
        } else {
            t.push_str("Formeln daraus tragen in `herkunft` Datei und `abschnitt`. ");
        }
        t.push_str("Die Datei bleibt offen. Eine Lektion startest du nur, wenn er danach fragt. Ist die Quelle englisch, erklär auf Deutsch und nenn den englischen Fachbegriff in Klammern.\n");
        t
    }

    /// Checks a call of the tutor before it runs; `gelegt` counts the tiles this answer laid. The
    /// message says what to do instead.
    pub fn pruefe(
        &self,
        werkzeug: &str,
        e: &Value,
        gelegt: usize,
    ) -> std::result::Result<(), String> {
        match werkzeug {
            "lektion_starten" | "uebung_starten" | "zeige_lektion" if !self.lektion => Err(format!(
                "Er liest gerade {} und hat keine Lektion oder Übung verlangt. Beantworte seine Frage mit 1 bis {MAX_KACHELN} Kacheln.",
                self.datei
            )),
            "zeige_pdf" if !self.anderes => {
                let q = e["quelle"].as_str().unwrap_or_default();
                if self.ist_offen(q) {
                    return Ok(());
                }
                Err(format!(
                    "Offen ist {}; „{q}“ würde die Datei schließen, die er liest. Zeig auf die Stelle in der offenen Datei oder nenn die andere nur im Satz.",
                    self.datei
                ))
            }
            // Each of these takes the place of the open file.
            "datei_oeffnen" | "zeige_applet" | "zeige_link" if !self.anderes => Err(format!(
                "Neben dem Brett liegt {}, sie bleibt offen. Leg es als Kachel aufs Brett oder nenn es im Satz.",
                self.datei
            )),
            "brett_lege" | "brett_block" => self.pruefe_kacheln(e, gelegt),
            _ => Ok(()),
        }
    }

    fn pruefe_kacheln(&self, e: &Value, gelegt: usize) -> std::result::Result<(), String> {
        if e["neues_whiteboard"] == true || !e["thema"].is_null() {
            return Err("Alles zu dieser Datei liegt auf ihrem Begleit-Board: ohne `neues_whiteboard` und ohne `thema`.".into());
        }
        let neu = neue_kacheln(e);
        if gelegt + neu.len() > MAX_KACHELN {
            return Err(format!(
                "Neben einer offenen Datei liegen je Antwort höchstens {MAX_KACHELN} neue Kacheln, hier wären es {}. Nimm die wichtigsten; mehrere Formeln gehören als `zeilen` in eine Kachel.",
                gelegt + neu.len()
            ));
        }
        for k in neu {
            let zu_gross = |feld: &str, max: f64| k[feld].as_f64().is_some_and(|n| n > max);
            if zu_gross("b", ZELLE_B)
                || zu_gross("h", ZELLE_H)
                || zu_gross("spanB", 1.0)
                || zu_gross("spanH", 1.0)
            {
                return Err(format!(
                    "Neben einer offenen Datei ist Platz für kompakte Kacheln: `b` höchstens {ZELLE_B}, `h` höchstens {ZELLE_H}, im Raster 1×1."
                ));
            }
        }
        Ok(())
    }

    /// Puts the exact rectangle he marked into every `herkunft` that names this file and page and
    /// no place of its own: the dot at the formula then leads back to it.
    pub fn ergaenze_anker(&self, e: &mut Value) {
        let (Some(b), Some(seite)) = (self.bereich, self.seite) else {
            return;
        };
        let setze = |ziel: &mut Value| {
            let Some(h) = ziel.get_mut("herkunft").and_then(Value::as_object_mut) else {
                return;
            };
            let nennt = ["datei", "pdf"]
                .iter()
                .filter_map(|k| h.get(*k).and_then(Value::as_str))
                .any(|q| self.ist_offen(q));
            if nennt && h.get("seite") == Some(&json!(seite)) && !h.contains_key("bereich") {
                h.insert("bereich".into(), json!(b));
            }
        };
        for el in e["elemente"].as_array_mut().into_iter().flatten() {
            setze(el);
            for z in el["zeilen"].as_array_mut().into_iter().flatten() {
                setze(z);
            }
        }
    }
}

/// The tiles among `elemente` of a `brett_lege` or `brett_block`.
pub fn neue_kacheln(e: &Value) -> Vec<&Value> {
    e["elemente"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|k| !KEINE_KACHEL.contains(&k["art"].as_str().unwrap_or_default()))
        .collect()
}

/// Whether he asks for a lesson or an exercise: only then the tutor may start one beside a file.
pub fn lektion_gefragt(auftrag: &str) -> bool {
    let t = auftrag.to_lowercase();
    if ["keine lektion", "keine übung", "nicht als lektion"]
        .iter()
        .any(|n| t.contains(n))
    {
        return false;
    }
    let will = [
        "mach",
        "start",
        "beginn",
        "erstell",
        "leg ",
        "bereite",
        "will",
        "möchte",
        "üben wir",
        "gib mir",
        "lass uns",
        "bitte",
    ];
    ["lektion", "übung"].iter().any(|w| t.contains(w)) && will.iter().any(|w| t.contains(w))
}

/// The name by which a file is known today: its fixed ID after any „Datei neu zuordnen“, else its path.
fn schluessel(vault: &Vault, datei: &str) -> Result<String> {
    let datei = datei.trim();
    if let Some(id) = dateien::zugeordnet(vault, datei)? {
        return Ok(id.to_string());
    }
    if let Ok(id) = datei.parse::<Id>() {
        return Ok(id.to_string());
    }
    let Some((id, _)) = protokoll::pdf_datei(vault, datei) else {
        return Ok(datei.to_string());
    };
    let id = id.to_string();
    Ok(dateien::zugeordnet(vault, &id)?.map_or(id, |n| n.to_string()))
}

/// The companion board of a PDF or a note, made the first time, the same one ever after and never
/// cleared. `datei` is the fixed ID, or the path of a PDF outside the Datei-Vaults. Two devices
/// that each made one before they synced: the older one is it, the other stays a whiteboard.
pub fn begleit_brett_fuer_datei(
    vault: &Vault,
    datei: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<BrettKopf> {
    let key = schluessel(vault, datei)?;
    let (pfad, cortex) = match key.parse::<Id>() {
        Ok(id) => {
            let (dv, d) = dateien::datei_nach_kennung(vault, id)?
                .ok_or_else(|| abgelehnt("Diese Datei gibt es auf diesem Gerät nicht."))?;
            let cortex = dateien::cortexe(vault, dv)?
                .into_iter()
                .find(|c| d.pfad.starts_with(&format!("{c}/")))
                .or(d.cortex);
            (d.pfad, cortex)
        }
        Err(_) if crate::pdf::finde(vault, &key)?.is_some() => (key.clone(), None),
        Err(_) => {
            return Err(abgelehnt(format!(
                "„{key}“ gibt es auf diesem Gerät nicht."
            )))
        }
    };
    let name = crate::pdf::name_von(&pfad);
    let (stamm, art) = match name.rsplit_once('.') {
        Some((s, e)) if e.eq_ignore_ascii_case("pdf") => (s, "PDF-Board"),
        Some((s, e)) if e.eq_ignore_ascii_case("md") => (s, "MD-Board"),
        _ => {
            return Err(abgelehnt(
                "Ein Begleit-Board gibt es zu PDFs und Notizen (.md).",
            ))
        }
    };
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    if steuerung::pdf_verdeckt(&verdeckt, &pfad) {
        return Err(abgelehnt(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.",
        ));
    }
    // Looking and making are one step: two quick clicks must not make two boards.
    let sperre = vault
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join("begleit.lock");
    let _sperre = crate::bruecke::sperre_an(&sperre, crate::bruecke::SPERRE_WARTEN)?;
    let mut da: Option<BrettKopf> = None;
    for k in liste(vault)? {
        let Some(b) = k.begleit.as_deref() else {
            continue;
        };
        let aelter = da.as_ref().is_none_or(|d| k.id < d.id);
        if aelter && (b == key || schluessel(vault, b)? == key) {
            da = Some(k);
        }
    }
    if let Some(k) = da {
        return Ok(k);
    }
    let titel: String = format!("{art} · {stamm}").chars().take(MAX_TITEL).collect();
    whiteboards::anlegen_begleit(vault, &titel, cortex.as_deref(), &key, jetzt)
}

/// Where a `Quelle` leads on this device.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "QuelleOrt.ts"))]
pub struct QuelleOrt {
    /// The path the app opens; empty when the file is not known on this device.
    pub pfad: String,
    /// The Datei-Vault it lies in; none for a PDF in `quellen/dateien/`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub vault: Option<String>,
    /// The entry of the file, where it has a fixed ID.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub datei: Option<dateien::Datei>,
    /// Whether it lies there now. If not, „Datei neu zuordnen“ is the way on.
    pub da: bool,
}

/// Finds the file a formula or board names (`datei` or `pdf` of a [`block::Quelle`]), after any
/// „Datei neu zuordnen“.
pub fn quelle_ort(vault: &Vault, datei: &str) -> Result<QuelleOrt> {
    let key = schluessel(vault, datei)?;
    if let Ok(id) = key.parse::<Id>() {
        if let Some((dv, d)) = dateien::datei_nach_kennung(vault, id)? {
            return Ok(QuelleOrt {
                pfad: d.pfad.clone(),
                vault: Some(dv.to_string()),
                da: d.da,
                datei: Some(d),
            });
        }
    }
    let da = crate::pdf::finde(vault, &key)?.is_some();
    Ok(QuelleOrt {
        pfad: if key.parse::<Id>().is_ok() {
            String::new()
        } else {
            key
        },
        vault: None,
        datei: None,
        da,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dateien::Schalter;

    fn um() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-22T10:00:00+01:00").unwrap()
    }

    /// A vault with the Cortex `T3` holding a script and a note.
    fn welt() -> (tempfile::TempDir, tempfile::TempDir, Vault, Id) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir(drive.path().join("T3")).unwrap();
        std::fs::write(drive.path().join("T3/Skriptum.pdf"), "%PDF").unwrap();
        std::fs::write(drive.path().join("T3/Notiz.md"), "# Gauß").unwrap();
        std::fs::write(drive.path().join("T3/Tabelle.csv"), "1").unwrap();
        let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
        dateien::einlesen(&v, vid).unwrap();
        (dir, drive, v, vid)
    }

    fn kennung(v: &Vault, vid: Id, pfad: &str) -> String {
        dateien::dateien(v, vid)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == pfad)
            .unwrap()
            .kennung
            .to_string()
    }

    fn begleit() -> Begleit {
        Begleit {
            datei: "T3/Skriptum.pdf".into(),
            seite: Some(4),
            bereich: Some(Bereich {
                x: 0.1,
                y: 0.2,
                b: 0.5,
                h: 0.1,
            }),
            ..Begleit::default()
        }
    }

    #[test]
    fn a_file_has_one_companion_board_that_is_never_cleared() {
        let (_d, _g, v, vid) = welt();
        let pdf = kennung(&v, vid, "T3/Skriptum.pdf");
        let kopf = begleit_brett_fuer_datei(&v, &pdf, um()).unwrap();
        assert_eq!(kopf.titel, "PDF-Board · Skriptum");
        assert_eq!(kopf.cortex.as_deref(), Some("T3"));
        assert_eq!(kopf.begleit.as_deref(), Some(pdf.as_str()));
        let Value::Object(e) = json!({"art": "brett_lege", "wer": "ich",
            "element": {"art": "text", "id": Id::new().to_string(), "text": "a", "x": 1, "y": 1}})
        else {
            unreachable!()
        };
        anhaengen(&v, &kopf.id, e, um()).unwrap();
        // By ID and by path, once more and again: the same board with what lies on it.
        for wie in [pdf.as_str(), "T3/Skriptum.pdf"] {
            assert_eq!(begleit_brett_fuer_datei(&v, wie, um()).unwrap(), kopf);
        }
        assert_eq!(lesen(&v, &kopf.id).unwrap().elemente.len(), 1);
        assert_eq!(whiteboards::liste(&v).unwrap().len(), 1);

        let md = kennung(&v, vid, "T3/Notiz.md");
        let notiz = begleit_brett_fuer_datei(&v, &md, um()).unwrap();
        assert_eq!(notiz.titel, "MD-Board · Notiz");
        assert_ne!(notiz.id, kopf.id);
        let csv = kennung(&v, vid, "T3/Tabelle.csv");
        assert!(begleit_brett_fuer_datei(&v, &csv, um()).is_err());
        assert!(begleit_brett_fuer_datei(&v, "T3/Fehlt.pdf", um()).is_err());
    }

    #[test]
    fn a_pdf_outside_the_file_vaults_is_named_by_its_path() {
        let (_d, _g, v, _) = welt();
        let ordner = v.path("quellen").join("dateien");
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join("Blatt.pdf"), "%PDF").unwrap();
        let kopf = begleit_brett_fuer_datei(&v, "Blatt.pdf", um()).unwrap();
        assert_eq!(kopf.begleit.as_deref(), Some("Blatt.pdf"));
        assert_eq!(kopf.cortex, None);
        assert_eq!(
            begleit_brett_fuer_datei(&v, "Blatt.pdf", um()).unwrap(),
            kopf
        );
    }

    #[test]
    fn a_reassigned_file_keeps_its_board_and_its_formulas() {
        let (_d, drive, v, vid) = welt();
        let alt = kennung(&v, vid, "T3/Skriptum.pdf");
        let kopf = begleit_brett_fuer_datei(&v, &alt, um()).unwrap();
        std::fs::remove_file(drive.path().join("T3/Skriptum.pdf")).unwrap();
        std::fs::write(drive.path().join("T3/Skriptum 2.pdf"), "%PDF neu").unwrap();
        dateien::einlesen(&v, vid).unwrap();
        assert!(!quelle_ort(&v, &alt).unwrap().da);

        let neu = kennung(&v, vid, "T3/Skriptum 2.pdf");
        dateien::neu_zuordnen(&v, &alt, neu.parse().unwrap()).unwrap();
        let ort = quelle_ort(&v, &alt).unwrap();
        assert!(ort.da);
        assert_eq!(ort.pfad, "T3/Skriptum 2.pdf");
        for wie in [&alt, &neu] {
            assert_eq!(
                begleit_brett_fuer_datei(&v, wie, um()).unwrap().id,
                kopf.id,
                "the board goes along"
            );
        }
        // Chosen back: the last choice counts, not a circle.
        std::fs::write(drive.path().join("T3/Skriptum.pdf"), "%PDF").unwrap();
        dateien::einlesen(&v, vid).unwrap();
        dateien::neu_zuordnen(&v, &neu, alt.parse().unwrap()).unwrap();
        assert_eq!(quelle_ort(&v, &alt).unwrap().pfad, "T3/Skriptum.pdf");
        assert_eq!(quelle_ort(&v, &neu).unwrap().pfad, "T3/Skriptum.pdf");

        let md = kennung(&v, vid, "T3/Notiz.md").parse().unwrap();
        assert!(dateien::neu_zuordnen(&v, "", md).is_err());
        assert!(dateien::neu_zuordnen(&v, &md.to_string(), md).is_err());
        assert!(dateien::neu_zuordnen(&v, &alt, Id::new()).is_err());
    }

    #[test]
    fn beside_a_file_the_tutor_lays_few_small_tiles_and_starts_nothing() {
        let b = begleit();
        let lege = |n: usize| json!({"elemente": vec![json!({"art": "text", "text": "a"}); n]});
        assert!(b.pruefe("brett_block", &lege(3), 0).is_ok());
        assert!(b.pruefe("brett_block", &lege(4), 0).is_err());
        assert!(
            b.pruefe("brett_lege", &lege(1), 3).is_err(),
            "counts per answer"
        );
        let pfeile = json!({"elemente": [{"art": "text"}, {"art": "pfeil"}, {"art": "pfeil"}, {"art": "strich"}]});
        assert!(b.pruefe("brett_lege", &pfeile, 2).is_ok());
        for gross in [
            json!({"art": "tafel", "b": 90, "h": 30}),
            json!({"art": "tafel", "b": 40, "h": 60}),
            json!({"art": "abfrage", "spanB": 2}),
        ] {
            assert!(b
                .pruefe("brett_lege", &json!({"elemente": [gross]}), 0)
                .is_err());
        }
        assert!(b
            .pruefe(
                "brett_block",
                &json!({"neues_whiteboard": true, "elemente": []}),
                0
            )
            .is_err());
        for zu in [
            "lektion_starten",
            "uebung_starten",
            "zeige_lektion",
            "datei_oeffnen",
        ] {
            assert!(b.pruefe(zu, &json!({}), 0).is_err(), "{zu}");
        }
        let gefragt = Begleit {
            lektion: true,
            ..begleit()
        };
        assert!(gefragt.pruefe("lektion_starten", &json!({}), 0).is_ok());
        for (quelle, geht) in [
            ("T3/Skriptum.pdf", true),
            ("skriptum.pdf", true),
            ("T4/Skriptum.pdf", false),
            ("T3/Blatt.pdf", false),
        ] {
            let e = json!({"quelle": quelle, "seite": 4});
            assert_eq!(b.pruefe("zeige_pdf", &e, 0).is_ok(), geht, "{quelle}");
        }
        assert!(b.pruefe("brett_lesen", &json!({}), 0).is_ok());
    }

    #[test]
    fn a_formula_from_the_marked_page_gets_the_exact_place() {
        let b = begleit();
        let mut e = json!({"elemente": [
            {"art": "formel", "herkunft": {"pdf": "T3/Skriptum.pdf", "seite": 4}},
            {"art": "rechnung", "zeilen": [
                {"herkunft": {"pdf": "Skriptum.pdf", "seite": 5}},
                {"herkunft": {"pdf": "Skriptum.pdf", "seite": 4, "bereich": {"x": 0, "y": 0, "b": 1, "h": 1}}},
                {"herkunft": "hergeleitet"},
            ]},
        ]});
        b.ergaenze_anker(&mut e);
        assert_eq!(e["elemente"][0]["herkunft"]["bereich"]["x"], 0.1);
        let z = &e["elemente"][1]["zeilen"];
        assert!(z[0]["herkunft"].get("bereich").is_none(), "another page");
        assert_eq!(z[1]["herkunft"]["bereich"]["b"], 1, "his own place stays");
        assert_eq!(z[2]["herkunft"], "hergeleitet");
    }

    #[test]
    fn a_source_reads_with_and_without_the_rectangle() {
        let alt: block::Quelle =
            serde_json::from_value(json!({"pdf": "Skriptum.pdf", "seite": 3})).unwrap();
        assert_eq!(alt.bereich, None);
        assert!(block::pruefe_quelle("herkunft", &alt).is_ok());
        assert_eq!(
            serde_json::to_value(&alt).unwrap(),
            json!({"pdf": "Skriptum.pdf", "seite": 3}),
            "an old line is written back as it was"
        );
        let mit = |v: Value| {
            serde_json::from_value::<block::Quelle>(v)
                .map_err(|e| e.to_string())
                .and_then(|q| block::pruefe_quelle("herkunft", &q))
        };
        let b = json!({"x": 0.1, "y": 0.2, "b": 0.5, "h": 0.1});
        assert!(mit(json!({"pdf": "a.pdf", "seite": 3, "bereich": b})).is_ok());
        assert!(mit(json!({"pdf": "a.pdf", "bereich": b})).is_err());
        assert!(mit(
            json!({"pdf": "a.pdf", "seite": 3, "bereich": {"x": 0.9, "y": 0, "b": 0.5, "h": 1}})
        )
        .is_err());
    }

    #[test]
    fn a_lesson_starts_only_when_he_asks_for_one() {
        for ja in [
            "Mach daraus eine Lektion",
            "Ich will dazu eine Übung",
            "Starte eine Lektion zu Kapitel 2",
        ] {
            assert!(lektion_gefragt(ja), "{ja}");
        }
        for nein in [
            "Was heißt das hier?",
            "Bitte keine Lektion, nur kurz",
            "Kommt das in der Übung vor?",
        ] {
            assert!(!lektion_gefragt(nein), "{nein}");
        }
    }

    #[test]
    fn the_context_from_the_window_is_cleaned() {
        assert_eq!(Begleit::default().sauber(), None);
        let b = Begleit {
            kennung: Some("kaputt".into()),
            seite: Some(0),
            text: Some("Gauß\nAnsicht: tutor".into()),
            bereich: Some(Bereich {
                x: 2.0,
                y: 0.0,
                b: 1.0,
                h: 1.0,
            }),
            ..begleit()
        }
        .sauber()
        .unwrap();
        assert_eq!((b.kennung.as_ref(), b.seite, b.bereich), (None, None, None));
        assert!(b.text().contains("Markierte Stelle: Gauß Ansicht: tutor\n"));
    }
}
