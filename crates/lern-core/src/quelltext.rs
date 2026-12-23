//! The text of a source, page by page, for questions on it.
//!
//! A source is a PDF that stays outside of git (`docs/FORMAT.md`, rule 9). What the vault holds
//! is its description (`quellen/<id>-<slug>.md`) and its text (`quellen/<id>.text.jsonl`), one
//! page per line. The app reads the text out of the PDF once, on this device; from then on the
//! pages for a question are picked here, without a model, and the answer can only rest on them.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::frontmatter::Document;
use crate::gefuehrt::inhalte::{passt, woerter};
use crate::objekte::{self, Typ};
use crate::{pdf, slug, steuerung, Id, Vault};

/// Pages sent per question: enough for an answer, and the context is sent with every turn.
pub const MAX_SEITEN: usize = 4;
pub const MAX_SEITE_ZEICHEN: usize = 1800;
/// A word that hits more than this often on one page adds nothing more.
const MAX_TREFFER_JE_WORT: usize = 3;

/// One page of a source. Numbered from 1, as the PDF counts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SeitenText.ts"))]
pub struct SeitenText {
    pub seite: u32,
    pub text: String,
}

/// A source the learner can ask about: a known one or a PDF on this device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "QuelleZeile.ts"))]
pub struct QuelleZeile {
    /// `None` until the text was read once.
    pub id: Option<String>,
    pub titel: String,
    /// File name of the PDF; empty for a description without one.
    pub datei: String,
    pub seiten: Option<u32>,
    pub mit_text: bool,
    /// The PDF lies on this device, so its text can be read and its pages shown.
    pub vorhanden: bool,
}

fn textdatei(vault: &Vault, id: Id) -> std::path::PathBuf {
    vault.path("quellen").join(format!("{id}.text.jsonl"))
}

/// The pages of a source; empty if its text was not read yet. A broken line is skipped like in
/// any other JSONL file of the vault, one page less is no reason to lose the source.
pub fn seiten(vault: &Vault, id: Id) -> Result<Vec<SeitenText>> {
    if zurueckgehalten(vault, id)? {
        return Ok(Vec::new());
    }
    let pfad = textdatei(vault, id);
    let text = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(&pfad)(e)),
    };
    Ok(text
        .lines()
        .filter_map(|z| serde_json::from_str(z).ok())
        .collect())
}

/// A source read before its exam was kept back (`unberuehrt`): its text and name stay out.
fn zurueckgehalten(vault: &Vault, id: Id) -> Result<bool> {
    let Some(o) = objekte::find(vault, id)? else {
        return Ok(false);
    };
    Ok(o.doc.get_str("typ") == Some(Typ::Quelle.as_str())
        && steuerung::pdf_verdeckt(
            &steuerung::zurueckgehaltene_pdfs(vault)?,
            o.doc.get_str("datei").unwrap_or_default(),
        ))
}

/// Title and file name of a source; `None` for one of an exam kept back.
pub fn kurz(vault: &Vault, id: Id) -> Result<Option<(String, String)>> {
    let Some(o) = objekte::find(vault, id)? else {
        return Ok(None);
    };
    if o.doc.get_str("typ") != Some(Typ::Quelle.as_str()) || zurueckgehalten(vault, id)? {
        return Ok(None);
    }
    Ok(Some((
        o.titel().to_string(),
        o.doc.get_str("datei").unwrap_or_default().to_string(),
    )))
}

/// Known sources by title, then the PDFs on this device, the last changed first: a drive folder
/// holds a thousand, the app shows the newest and searches the rest. Exams kept back are left out,
/// their text must never reach a source.
pub fn liste(vault: &Vault) -> Result<Vec<QuelleZeile>> {
    let (bekannt, _) = objekte::list(vault, Typ::Quelle)?;
    let verdeckt = steuerung::zurueckgehaltene_pdfs(vault)?;
    // One walk of the folders for the whole list, not one per source.
    let mut lokal: Vec<(std::time::SystemTime, String)> = pdf::bestand(vault)?
        .into_iter()
        .map(|f| {
            let zeit = std::fs::metadata(&f.pfad)
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            (zeit, f.quelle)
        })
        .collect();
    let alle: Vec<String> = lokal.iter().map(|(_, q)| q.clone()).collect();
    let mut zeilen = Vec::new();
    for o in &bekannt {
        let Some(id) = o.id() else { continue };
        let datei = o.doc.get_str("datei").unwrap_or_default().to_string();
        if steuerung::pdf_verdeckt(&verdeckt, &datei) {
            continue;
        }
        lokal.retain(|(_, d)| d != &datei);
        zeilen.push(QuelleZeile {
            id: Some(id.to_string()),
            titel: o.titel().to_string(),
            vorhanden: alle
                .iter()
                .any(|q| q == &datei || pdf::name_von(q) == datei),
            mit_text: textdatei(vault, id).is_file(),
            seiten: o
                .doc
                .meta
                .get("seiten")
                .and_then(serde_yaml::Value::as_u64)
                .map(|s| s as u32),
            datei,
        });
    }
    zeilen.sort_by_key(|z| z.titel.to_lowercase());
    lokal.retain(|(_, q)| !steuerung::pdf_verdeckt(&verdeckt, q));
    lokal.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    zeilen.extend(lokal.into_iter().map(|(_, datei)| QuelleZeile {
        id: None,
        titel: datei.trim_end_matches(".pdf").to_string(),
        seiten: None,
        mit_text: false,
        vorhanden: true,
        datei,
    }));
    Ok(zeilen)
}

/// Keeps the text of a PDF read on this device and returns the source, new or known. The file
/// is written as a whole: it is the text of the PDF, not a log. `hash` is the sha256 of the PDF
/// if the device could work it out.
pub fn ablegen(
    vault: &Vault,
    datei: &str,
    seiten: &[SeitenText],
    hash: Option<&str>,
) -> Result<QuelleZeile> {
    if !pdf::gueltige_quelle(datei) {
        return Err(Error::InvalidObject(format!("{datei} is no PDF name")));
    }
    // The text would land in the vault's git: of an exam kept back nothing goes there.
    if steuerung::pdf_verdeckt(&steuerung::zurueckgehaltene_pdfs(vault)?, datei) {
        return Err(Error::Rejected(
            "Diese PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.".into(),
        ));
    }
    let mit_inhalt: Vec<&SeitenText> = seiten
        .iter()
        .filter(|s| !s.text.trim().is_empty())
        .collect();
    if mit_inhalt.is_empty() {
        return Err(Error::InvalidObject(
            "Diese PDF hat keine Textebene, sie ist vermutlich ein Scan.".into(),
        ));
    }
    let (bekannt, _) = objekte::list(vault, Typ::Quelle)?;
    let vorhanden = bekannt
        .iter()
        .find(|o| o.doc.get_str("datei") == Some(datei))
        .and_then(|o| Some((o.id()?, o.titel().to_string())));
    let (id, titel) = match vorhanden {
        Some(v) => v,
        None => {
            let titel = datei.trim_end_matches(".pdf").to_string();
            let id = Id::new();
            let mut doc = Document::new(id, Typ::Quelle.as_str(), &titel);
            doc.set("datei", datei);
            doc.set("seiten", seiten.len() as u64);
            doc.set("ort", "lokal");
            if let Some(h) = hash {
                doc.set("hash", h);
            }
            let pfad = vault.path("quellen").join(slug::file_name(&id, &titel));
            crate::frontmatter::write(&pfad, &doc)?;
            (id, titel)
        }
    };
    let mut text = String::new();
    for s in mit_inhalt {
        let zeile: Value = json!({"seite": s.seite, "text": s.text.trim()});
        text.push_str(&zeile.to_string());
        text.push('\n');
    }
    write_atomic(&textdatei(vault, id), text.as_bytes())?;
    Ok(QuelleZeile {
        id: Some(id.to_string()),
        titel,
        datei: datei.to_string(),
        seiten: Some(seiten.len() as u32),
        mit_text: true,
        vorhanden: true,
    })
}

/// The pages that fit `suche` best, in page order. A word found on few pages counts more than
/// one found everywhere, so a question is not answered from the pages that say "Energie" most.
pub fn auswahl(seiten: &[SeitenText], suche: &str) -> Vec<SeitenText> {
    let mut gesucht = woerter(suche);
    gesucht.sort();
    gesucht.dedup();
    if gesucht.is_empty() {
        return Vec::new();
    }
    let inhalte: Vec<Vec<String>> = seiten.iter().map(|s| woerter(&s.text)).collect();
    let mut auf_seiten: BTreeMap<&str, usize> = BTreeMap::new();
    for w in &gesucht {
        let n = inhalte
            .iter()
            .filter(|i| i.iter().any(|x| passt(w, x)))
            .count();
        auf_seiten.insert(w, n);
    }
    let gesamt = seiten.len() as f64;
    let mut wertung: Vec<(f64, usize)> = inhalte
        .iter()
        .enumerate()
        .map(|(i, inhalt)| {
            let punkte = gesucht
                .iter()
                .map(|w| {
                    let hier = inhalt.iter().filter(|x| passt(w, x)).count();
                    let selten = (1.0 + gesamt / auf_seiten[w.as_str()].max(1) as f64).ln();
                    hier.min(MAX_TREFFER_JE_WORT) as f64 * selten
                })
                .sum();
            (punkte, i)
        })
        .filter(|(p, _)| *p > 0.0)
        .collect();
    wertung.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    wertung.truncate(MAX_SEITEN);
    let mut gewaehlt: Vec<usize> = wertung.into_iter().map(|(_, i)| i).collect();
    gewaehlt.sort_unstable();
    gewaehlt.into_iter().map(|i| seiten[i].clone()).collect()
}

/// Words that name a kind of text or belong to the question, not to its topic.
const KEIN_THEMA: &[&str] = &[
    "and",
    "aufgabe",
    "basics",
    "bei",
    "beispiel",
    "blatt",
    "einfuehrung",
    "for",
    "formel",
    "formeln",
    "grundlagen",
    "introduction",
    "ist",
    "kapitel",
    "mein",
    "meine",
    "meinen",
    "meiner",
    "seite",
    "sind",
    "skript",
    "skripte",
    "skripten",
    "skriptum",
    "steht",
    "the",
    "theorie",
    "theory",
    "uebung",
    "vault",
    "vorlesung",
    "with",
];

/// The page of `quelle` that is really about `suche` (#2770): more than half of the topic's words
/// stand on it or in the file's name. `None` if no page is, so nothing opens by itself.
pub fn treffende_seite(quelle: &str, seiten: &[SeitenText], suche: &str) -> Option<u32> {
    let mut thema = woerter(suche);
    thema.retain(|w| !KEIN_THEMA.contains(&w.as_str()));
    thema.sort();
    thema.dedup();
    // Stricter than `passt`: „Leitung“ is no hit for „Supraleitung“.
    let trifft = |w: &str, x: &str| {
        w == x
            || (w.chars().count() >= 4 && x.contains(w))
            || (x.chars().count() >= 5 && w.starts_with(x))
    };
    let name = pdf::name_von(quelle);
    // Only the topic: rare filler words would fill the few pages with prefaces.
    auswahl(seiten, &thema.join(" "))
        .iter()
        .map(|s| {
            let inhalt = woerter(&format!("{name} {}", s.text));
            let n = thema
                .iter()
                .filter(|w| inhalt.iter().any(|x| trifft(w, x)))
                .count();
            (n, s.seite)
        })
        .filter(|(n, _)| n * 2 > thema.len())
        // Of equal pages the first.
        .max_by_key(|(n, seite)| (*n, std::cmp::Reverse(*seite)))
        .map(|(_, seite)| seite)
}

/// The pages as the model reads them.
pub fn als_kontext(seiten: &[SeitenText]) -> String {
    let mut t = String::new();
    for s in seiten {
        let text = match s.text.char_indices().nth(MAX_SEITE_ZEICHEN) {
            Some((bis, _)) => &s.text[..bis],
            None => s.text.as_str(),
        };
        t.push_str(&format!("### Seite {}\n\n{}\n\n", s.seite, text.trim()));
    }
    t
}

/// The pages an answer names as `Seite 12`, `Seiten 12 und 13` or `S. 12`, as far as it was
/// shown them: a page number the model made up is no reference.
pub fn zitierte_seiten(text: &str, gezeigt: &[SeitenText]) -> Vec<u32> {
    let mut out = Vec::new();
    let woerter: Vec<&str> = text
        .split(|c: char| c.is_whitespace() || matches!(c, '(' | ')' | ',' | ';' | ':' | '[' | ']'))
        .filter(|w| !w.is_empty())
        .collect();
    for (i, w) in woerter.iter().enumerate() {
        if !matches!(*w, "Seite" | "Seiten" | "S." | "S" | "seite" | "seiten") {
            continue;
        }
        for z in woerter[i + 1..].iter().take(5) {
            let zahl = z.trim_end_matches('.');
            match zahl.parse::<u32>() {
                Ok(n) => {
                    if gezeigt.iter().any(|s| s.seite == n) && !out.contains(&n) {
                        out.push(n);
                    }
                }
                Err(_) if matches!(zahl, "und" | "bis" | "sowie" | "f" | "ff") => {}
                Err(_) => break,
            }
        }
    }
    out.sort_unstable();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seite(seite: u32, text: &str) -> SeitenText {
        SeitenText {
            seite,
            text: text.into(),
        }
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(&dir.path().join("v")).unwrap();
        (dir, v)
    }

    #[test]
    fn the_rare_word_decides_which_page_is_read() {
        let seiten = vec![
            seite(1, "Energie Energie Energie im Kristall"),
            seite(2, "Die Energie des Fermigases folgt aus der Fermikante"),
            seite(3, "Nichts davon"),
        ];
        let a = auswahl(&seiten, "Was ist die Fermikante und ihre Energie");
        assert_eq!(a.first().map(|s| s.seite), Some(1));
        assert!(a.iter().any(|s| s.seite == 2));
        assert!(!a.iter().any(|s| s.seite == 3));
        assert!(auswahl(&seiten, "Quantenchromodynamik").is_empty());
    }

    #[test]
    fn only_a_page_about_the_topic_is_worth_opening() {
        let seiten = vec![
            seite(
                7,
                "Introduction and Basics: Theorie der Leitung, Elektronen",
            ),
            seite(8, "Beugung am Doppelspalt"),
            seite(9, "Beugung am Gitter: Interferenz der Elektronen"),
        ];
        let s = |suche: &str| {
            treffende_seite(
                "10-Quantenmechanik/Optik Skript (Stand 9.10.).pdf",
                &seiten,
                suche,
            )
        };
        for fremd in [
            "Supraleitung BCS-Theorie",
            "Supraleitung Elektronen",
            "Was steht in meinen Skripten im Vault zur Supraleitung und BCS-Theorie?",
            "Theorie Grundlagen Skript",
            // The folder is not the file's name.
            "Stand der Supraleitung in der Quantenmechanik?",
            "",
        ] {
            assert_eq!(s(fremd), None, "{fremd}");
        }
        assert_eq!(s("Beugung"), Some(8));
        assert_eq!(s("Was ist Beugung und Interferenz am Gitter?"), Some(9));
        assert_eq!(s("Optik Skript Doppelspalt"), Some(8));
    }

    #[test]
    fn filler_words_do_not_crowd_out_the_topic() {
        let mut seiten: Vec<_> = ["steht", "meinen", "Skripten", "Vault"]
            .iter()
            .zip(1..)
            .map(|(w, i)| seite(i, &format!("{w} {w} {w}")))
            .collect();
        seiten.extend((5..=50).map(|i| seite(i, if i % 2 == 0 { "Beugung" } else { "Linse" })));
        let suche = "Was steht in meinen Skripten im Vault zu Beugung?";
        assert_eq!(treffende_seite("Optik.pdf", &seiten, suche), Some(6));
    }

    #[test]
    fn at_most_the_limit_of_pages_goes_out_in_page_order() {
        let seiten: Vec<SeitenText> = (1..=9).map(|i| seite(i, "Bloch Welle")).collect();
        let a = auswahl(&seiten, "Bloch");
        assert_eq!(a.len(), MAX_SEITEN);
        assert!(a.windows(2).all(|w| w[0].seite < w[1].seite));
    }

    #[test]
    fn only_pages_it_was_shown_count_as_a_reference() {
        let gezeigt = vec![seite(12, "a"), seite(13, "b")];
        assert_eq!(zitierte_seiten("Das steht so (Seite 12).", &gezeigt), [12]);
        assert_eq!(
            zitierte_seiten("Siehe Seiten 12 und 13, nicht S. 99.", &gezeigt),
            [12, 13]
        );
        assert!(zitierte_seiten("Es gibt 12 Atome.", &gezeigt).is_empty());
    }

    #[test]
    fn the_text_of_a_pdf_is_kept_once_and_found_again() {
        let (_d, v) = vault();
        let q = ablegen(&v, "skript.pdf", &[seite(1, "Bloch"), seite(2, " ")], None).unwrap();
        let id: Id = q.id.clone().unwrap().parse().unwrap();
        assert_eq!(seiten(&v, id).unwrap(), [seite(1, "Bloch")]);
        assert_eq!(kurz(&v, id).unwrap().unwrap().1, "skript.pdf");

        // A second reading replaces the text of the same source.
        let zweite = ablegen(&v, "skript.pdf", &[seite(1, "Neu")], None).unwrap();
        assert_eq!(zweite.id, q.id);
        assert_eq!(seiten(&v, id).unwrap(), [seite(1, "Neu")]);
        assert_eq!(liste(&v).unwrap().len(), 1);
        assert!(liste(&v).unwrap()[0].mit_text);
    }

    #[test]
    fn a_scan_has_no_text_and_a_path_is_no_name() {
        let (_d, v) = vault();
        assert!(ablegen(&v, "scan.pdf", &[seite(1, "  ")], None).is_err());
        assert!(ablegen(&v, "../boese.pdf", &[seite(1, "x")], None).is_err());
        assert!(liste(&v).unwrap().is_empty());
    }

    /// An untouched exam whose sheet is `sose.pdf`.
    fn sose_zurueckhalten(v: &Vault) {
        let fach = "01M61H2CE45YKR6N0PCTWSMM3C";
        let ordner = v.path("faecher").join(format!("{fach}-optik"));
        std::fs::create_dir_all(ordner.join("pruefungen")).unwrap();
        std::fs::write(
            ordner.join("fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        )
        .unwrap();
        std::fs::write(
            ordner.join("pruefungen/p.md"),
            format!("---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: sose.pdf\nteilaufgaben: []\n---\n", Id::new()),
        )
        .unwrap();
    }

    #[test]
    fn an_exam_kept_back_is_no_source() {
        let (_d, v) = vault();
        sose_zurueckhalten(&v);
        let dateien = v.path("quellen/dateien");
        std::fs::create_dir_all(&dateien).unwrap();
        std::fs::write(dateien.join("SoSe.pdf"), "pdf").unwrap();
        std::fs::write(dateien.join("skript.pdf"), "pdf").unwrap();
        let l = liste(&v).unwrap();
        assert_eq!(
            l.iter().map(|q| q.datei.as_str()).collect::<Vec<_>>(),
            ["skript.pdf"]
        );
        assert!(ablegen(&v, "SoSe.pdf", &[seite(1, "Aufgabe 1")], None).is_err());
        assert!(!v.path("quellen").read_dir().unwrap().any(|e| e
            .unwrap()
            .path()
            .extension()
            .is_some_and(|x| x == "jsonl")));
    }

    #[test]
    fn a_source_read_before_its_exam_was_kept_back_stays_hidden() {
        let (_d, v) = vault();
        let q = ablegen(&v, "SoSe.pdf", &[seite(1, "Aufgabe 1")], None).unwrap();
        let id: Id = q.id.unwrap().parse().unwrap();
        sose_zurueckhalten(&v);
        assert_eq!(kurz(&v, id).unwrap(), None);
        assert!(seiten(&v, id).unwrap().is_empty());
        assert!(liste(&v).unwrap().is_empty());
    }

    #[test]
    fn pdfs_of_the_device_are_listed_without_being_known() {
        let (_d, v) = vault();
        let ort = v.path("quellen").join("dateien");
        std::fs::create_dir_all(&ort).unwrap();
        std::fs::write(ort.join("alt.pdf"), "pdf").unwrap();
        let l = liste(&v).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].id, None);
        assert!(l[0].vorhanden);
        assert!(!l[0].mit_text);
    }
}
