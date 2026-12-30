//! What the tutor sees of the Datei-Vaults (0.5, D8): list a folder, find a file by name, read
//! one. The one place that applies the switch `lesen` for the tutor; the app's tutor and the
//! bridge both come through here. A folder with `lesen` off is not there at all: it is neither
//! listed nor found, and its files cannot be read.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use serde::Serialize;

use super::dokument::MAX_TEXT_BYTES;
use super::{
    abgelehnt, auf_platte, bekannte_dateien, dateien, gefaltet, lesen_erlaubt, ordner_liste,
    vaults, Datei,
};
use crate::error::{io, Result};
use crate::{Id, Vault};

/// At most this many hits of [`finden`]; a word like "pdf" would else list the whole studies.
pub const MAX_FUNDE: usize = 30;
/// What [`lesen`] gives of a text in one answer.
pub const MAX_ZEICHEN: usize = 40_000;

/// The folder of a path inside a Datei-Vault, `""` for the top level.
fn eltern(pfad: &str) -> &str {
    pfad.rsplit_once('/').map_or("", |(o, _)| o)
}

/// A file with the name of its Datei-Vault.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fund {
    pub vault: String,
    #[serde(flatten)]
    pub datei: Datei,
}

/// One folder as the tutor sees it: the subfolders and files directly inside.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ordner {
    pub vault: String,
    /// Relative to the Datei-Vault, `""` is its top level.
    pub ordner: String,
    pub unterordner: Vec<String>,
    pub dateien: Vec<Datei>,
}

/// Each Datei-Vault on this device with its known files, its folders on disk and the switch.
fn je_vault(
    v: &Vault,
    mut f: impl FnMut(&str, &[Datei], &[String], &dyn Fn(&str) -> bool),
) -> Result<()> {
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(v)?;
    for d in vaults(v)?.into_iter().filter(|d| d.pfad.is_some()) {
        let darf = lesen_erlaubt(v, d.id)?;
        let alle: Vec<Datei> = dateien(v, d.id)?
            .into_iter()
            .filter(|datei| !crate::steuerung::pdf_verdeckt(&verdeckt, &datei.pfad))
            .collect();
        f(&d.name, &alle, &ordner_liste(v, d.id)?, &darf);
    }
    Ok(())
}

/// The folder `ordner` in every Datei-Vault of this device: `""` is the top level, else a path
/// relative to the vault, else a folder of that name anywhere ("T3"), case and umlauts aside.
/// Empty if there is none the tutor may read.
// shortcut: a folder whose files all "kommt noch" is not on disk and so not listed; `finden` still
// finds those files. Upgrade if a second device asks for such folders.
pub fn ordner(v: &Vault, ordner: &str) -> Result<Vec<Ordner>> {
    let gesucht = ordner.trim().trim_matches('/');
    let mut out = Vec::new();
    je_vault(v, |name, alle, liste, darf| {
        let ziele: Vec<&str> = if gesucht.is_empty() {
            vec![""]
        } else if liste.iter().any(|o| o == gesucht) {
            vec![gesucht]
        } else {
            let g = gefaltet(gesucht);
            liste
                .iter()
                .filter(|o| gefaltet(o.rsplit('/').next().unwrap_or(o)) == g)
                .map(String::as_str)
                .collect()
        };
        for ziel in ziele.into_iter().filter(|z| darf(z)) {
            out.push(Ordner {
                vault: name.to_string(),
                ordner: ziel.to_string(),
                unterordner: liste
                    .iter()
                    .filter(|o| eltern(o) == ziel && darf(o))
                    .map(|o| o.rsplit('/').next().unwrap_or(o).to_string())
                    .collect(),
                dateien: alle
                    .iter()
                    .filter(|d| eltern(&d.pfad) == ziel)
                    .cloned()
                    .collect(),
            });
        }
    })?;
    Ok(out)
}

/// Files whose path holds every word of `text` (case and umlauts aside), at most [`MAX_FUNDE`].
pub fn finden(v: &Vault, text: &str) -> Result<Vec<Fund>> {
    let woerter: Vec<String> = gefaltet(text)
        .split_whitespace()
        .map(str::to_string)
        .collect();
    let mut out = Vec::new();
    if woerter.is_empty() {
        return Ok(out);
    }
    je_vault(v, |name, alle, _, darf| {
        for d in alle {
            let pfad = gefaltet(&d.pfad);
            if out.len() < MAX_FUNDE
                && woerter.iter().all(|w| pfad.contains(w.as_str()))
                && darf(eltern(&d.pfad))
            {
                out.push(Fund {
                    vault: name.to_string(),
                    datei: d.clone(),
                });
            }
        }
    })?;
    Ok(out)
}

/// The fixed IDs of files by their exact path, of those the tutor may read; of two Datei-Vaults
/// with the same path the first counts. One look into the memory for all paths and none on disk:
/// a search asks for up to 50 hits at once, and [`finden`] checks every known file per call.
pub fn kennungen(v: &Vault, pfade: &BTreeSet<&str>) -> Result<BTreeMap<String, Id>> {
    let mut out = BTreeMap::new();
    if pfade.is_empty() {
        return Ok(out);
    }
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(v)?;
    for d in vaults(v)?.into_iter().filter(|d| d.pfad.is_some()) {
        let darf = lesen_erlaubt(v, d.id)?;
        for f in bekannte_dateien(v, d.id)? {
            if pfade.contains(f.pfad.as_str())
                && !crate::steuerung::pdf_verdeckt(&verdeckt, &f.pfad)
                && darf(eltern(&f.pfad))
            {
                out.entry(f.pfad).or_insert(f.kennung);
            }
        }
    }
    Ok(out)
}

/// What [`lesen`] found in a file.
#[derive(Debug, Clone, PartialEq)]
pub enum Inhalt {
    /// The text, cut after [`MAX_ZEICHEN`] characters if `gekuerzt`.
    Text { text: String, gekuerzt: bool },
    /// A PDF: its text comes from the PDF cache of the app, which the caller reads.
    Pdf { pfad: PathBuf },
}

/// A file read for the tutor.
#[derive(Debug, Clone, PartialEq)]
pub struct Gelesen {
    pub fund: Fund,
    pub inhalt: Inhalt,
}

/// A known file by its fixed ID, if the tutor may read where it lies: the file open in the app,
/// named to the tutor. Refused with the same words as one that does not exist.
pub fn finde(v: &Vault, datei: Id) -> Result<Fund> {
    let (d, datei) = gefunden(v, datei)?;
    Ok(Fund {
        vault: d.name,
        datei,
    })
}

fn gefunden(v: &Vault, datei: Id) -> Result<(super::DateiVault, Datei)> {
    let verdeckt = crate::steuerung::zurueckgehaltene_pdfs(v)?;
    let mut fund = None;
    for d in vaults(v)?.into_iter().filter(|d| d.pfad.is_some()) {
        if let Some(f) = dateien(v, d.id)?.into_iter().find(|f| f.kennung == datei) {
            if lesen_erlaubt(v, d.id)?(eltern(&f.pfad)) {
                if crate::steuerung::pdf_verdeckt(&verdeckt, &f.pfad) {
                    return Err(abgelehnt(
                        "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.",
                    ));
                }
                fund = Some((d, f));
            }
            break;
        }
    }
    fund.ok_or_else(|| {
        abgelehnt(format!(
            "Eine Datei {datei} gibt es nicht, oder der Tutor darf dort nicht lesen"
        ))
    })
}

/// The active Cortex of a file the tutor may read; `None` outside every Cortex.
pub fn cortex_der_datei(v: &Vault, datei: Id) -> Option<String> {
    let (d, datei) = gefunden(v, datei).ok()?;
    super::cortex_von(&super::cortexe(v, d.id).ok()?, &datei)
}

/// Reads a known file by its fixed ID: a PDF by its text, any other file that is UTF-8 text
/// (`.md`, `.tex`, `.py`, …) as it is. A file in a folder the tutor may not read is refused with
/// the same words as one that does not exist: there is nothing to find there.
pub fn lesen(v: &Vault, datei: Id) -> Result<Gelesen> {
    let (d, f) = gefunden(v, datei)?;
    let (pfad, rel) = auf_platte(v, d.id, datei)?;
    let fund = Fund {
        vault: d.name,
        datei: f,
    };
    if rel.to_lowercase().ends_with(".pdf") {
        return Ok(Gelesen {
            fund,
            inhalt: Inhalt::Pdf { pfad },
        });
    }
    let text = if super::dokument::ist_office_endung(&rel) {
        let meta = std::fs::metadata(&pfad).map_err(io(&pfad))?;
        super::dokument::extrahiere_office_pfad(&pfad, &rel, &meta)?
    } else {
        if std::fs::metadata(&pfad).map_err(io(&pfad))?.len() > MAX_TEXT_BYTES {
            return Err(abgelehnt(format!("{rel} ist zu groß, um es hier zu lesen")));
        }
        String::from_utf8(std::fs::read(&pfad).map_err(io(&pfad))?).map_err(|_| {
            abgelehnt(format!(
                "{rel} ist kein Text (ein Bild oder eine Binärdatei)"
            ))
        })?
    };
    let gekuerzt = text.chars().count() > MAX_ZEICHEN;
    let text = if gekuerzt {
        text.chars().take(MAX_ZEICHEN).collect()
    } else {
        text
    };
    Ok(Gelesen {
        fund,
        inhalt: Inhalt::Text { text, gekuerzt },
    })
}

#[cfg(test)]
mod tests {
    use super::super::{einlesen, einrichten, schalter_setzen, Schalter};
    use super::*;

    /// One Datei-Vault: `T3` with a sheet and a note, `T3/privat` and `Geheim` kept from the tutor.
    fn aufbau() -> (tempfile::TempDir, tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        let inhalte: [(&str, &[u8]); 5] = [
            ("T3/Blatt 5.pdf", b"pdf"),
            ("T3/Übung.md", "# Notiz ohne Kopf".as_bytes()),
            ("T3/privat/Blatt 6.pdf", b"pdf"),
            ("Geheim/Blatt 7.md", b"geheim"),
            ("00_Inbox/bild.png", &[0u8, 0xff, 0xfe]),
        ];
        for (rel, inhalt) in inhalte {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, inhalt).unwrap();
        }
        let id = einrichten(&v, drive.path()).unwrap().id;
        einlesen(&v, id).unwrap();
        schalter_setzen(&v, id, "T3/privat", Schalter::Lesen, false).unwrap();
        schalter_setzen(&v, id, "Geheim", Schalter::Lesen, false).unwrap();
        (dir, drive, v)
    }

    fn kennung(v: &Vault, pfad: &str) -> Id {
        let id = vaults(v).unwrap()[0].id;
        dateien(v, id)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == pfad)
            .unwrap()
            .kennung
    }

    /// Card 3002: a search over thousands of files took minutes, because every hit looked up every
    /// known file on disk, once more per Cortex with a saved exam.
    #[test]
    fn ids_of_hits_and_saved_exams_need_no_look_at_the_disk() {
        let (_d, _drive, v) = aufbau();
        let dv = vaults(&v).unwrap()[0].id;
        let (blatt, uebung) = (kennung(&v, "T3/Blatt 5.pdf"), kennung(&v, "T3/Übung.md"));
        crate::cortex::einrichten(
            &v,
            dv,
            "T3",
            crate::cortex::Angaben {
                aufgespart: vec![blatt],
                ..Default::default()
            },
        )
        .unwrap();
        let pfade = BTreeSet::from([
            "T3/Blatt 5.pdf",
            "T3/Übung.md",
            "T3/privat/Blatt 6.pdf",
            "gibt/es/nicht.pdf",
        ]);
        super::super::GEPRUEFT.set(0);
        let ids = kennungen(&v, &pfade).unwrap();
        assert_eq!(super::super::GEPRUEFT.get(), 0);
        // Neither the saved exam nor what is kept from the tutor.
        assert_eq!(ids, BTreeMap::from([("T3/Übung.md".to_string(), uebung)]));
    }

    #[test]
    fn a_folder_is_listed_by_name_without_what_is_kept_from_the_tutor() {
        let (_d, _drive, v) = aufbau();
        let oben = ordner(&v, "").unwrap();
        assert_eq!(oben.len(), 1);
        assert_eq!(
            oben[0].unterordner,
            ["00_Inbox", "T3"],
            "Geheim is not there"
        );
        let t3 = ordner(&v, "t3").unwrap();
        assert_eq!(t3.len(), 1, "found by name, case aside");
        assert_eq!(t3[0].ordner, "T3");
        assert!(t3[0].unterordner.is_empty(), "privat is not there");
        let namen: Vec<_> = t3[0].dateien.iter().map(|d| d.pfad.as_str()).collect();
        assert_eq!(namen, ["T3/Blatt 5.pdf", "T3/Übung.md"]);
        assert!(ordner(&v, "privat").unwrap().is_empty());
        assert!(ordner(&v, "T3/privat").unwrap().is_empty());
        assert!(ordner(&v, "Geheim").unwrap().is_empty());
    }

    #[test]
    fn a_file_in_a_locked_folder_is_neither_found_nor_read() {
        let (_d, _drive, v) = aufbau();
        let funde: Vec<_> = finden(&v, "blatt")
            .unwrap()
            .into_iter()
            .map(|f| f.datei.pfad)
            .collect();
        assert_eq!(funde, ["T3/Blatt 5.pdf"]);
        assert_eq!(
            finden(&v, "uebung t3").unwrap().len(),
            1,
            "umlauts folded, all words"
        );
        assert!(finden(&v, "  ").unwrap().is_empty());

        for gesperrt in ["T3/privat/Blatt 6.pdf", "Geheim/Blatt 7.md"] {
            let e = lesen(&v, kennung(&v, gesperrt)).unwrap_err().to_string();
            assert!(e.contains("gibt es nicht"), "{e}");
        }
        let g = lesen(&v, kennung(&v, "T3/Übung.md")).unwrap();
        assert_eq!(
            g.inhalt,
            Inhalt::Text {
                text: "# Notiz ohne Kopf".into(),
                gekuerzt: false
            }
        );
        assert!(matches!(
            lesen(&v, kennung(&v, "T3/Blatt 5.pdf")).unwrap().inhalt,
            Inhalt::Pdf { .. }
        ));
        assert!(lesen(&v, kennung(&v, "00_Inbox/bild.png"))
            .unwrap_err()
            .to_string()
            .contains("kein Text"));
    }

    #[test]
    fn any_plain_text_file_is_read_as_text_under_the_same_switch() {
        let (_d, drive, v) = aufbau();
        for (rel, text) in [
            ("T3/Protokoll.tex", "\\section{Spin}"),
            ("T3/rechnung.py", "print(1)"),
            ("T3/daten.csv", "a,b"),
            ("T3/liesmich.txt", "Hallo"),
            ("Geheim/geheim.tex", "x"),
        ] {
            std::fs::write(drive.path().join(rel), text).unwrap();
        }
        einlesen(&v, vaults(&v).unwrap()[0].id).unwrap();
        for (rel, text) in [
            ("T3/Protokoll.tex", "\\section{Spin}"),
            ("T3/rechnung.py", "print(1)"),
            ("T3/daten.csv", "a,b"),
            ("T3/liesmich.txt", "Hallo"),
        ] {
            let g = lesen(&v, kennung(&v, rel)).unwrap();
            assert_eq!(
                g.inhalt,
                Inhalt::Text {
                    text: text.into(),
                    gekuerzt: false
                },
                "{rel}"
            );
        }
        assert!(lesen(&v, kennung(&v, "Geheim/geheim.tex")).is_err());
        assert_eq!(
            finde(&v, kennung(&v, "T3/Protokoll.tex"))
                .unwrap()
                .datei
                .pfad,
            "T3/Protokoll.tex"
        );
        assert!(finde(&v, kennung(&v, "Geheim/geheim.tex")).is_err());
    }

    #[test]
    fn withheld_exam_pdfs_are_hidden_from_tutor_file_tools() {
        let (_d, _drive, v) = aufbau();
        let fach = Id::new();
        let pruefung = Id::new();
        let pruef_dir = v.path("faecher/t3/pruefungen");
        std::fs::create_dir_all(&pruef_dir).unwrap();
        std::fs::write(
            v.path("faecher/t3/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
        )
        .unwrap();
        std::fs::write(
            pruef_dir.join(format!("{pruefung}-p.md")),
            format!(
                "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: \"Blatt 5.pdf\"\nteilaufgaben:\n  - nr: \"1\"\n    punkte: 10\n---\n"
            ),
        )
        .unwrap();

        let t3 = ordner(&v, "T3").unwrap();
        let namen: Vec<_> = t3[0].dateien.iter().map(|d| d.pfad.as_str()).collect();
        assert_eq!(namen, ["T3/Übung.md"], "withheld exam PDF not listed");
        assert!(finden(&v, "blatt 5").unwrap().is_empty());
        let id = kennung(&v, "T3/Blatt 5.pdf");
        assert!(finde(&v, id).is_err());
        assert!(lesen(&v, id).is_err());
    }

    #[test]
    fn office_files_are_read_via_tutor_and_text_lesen_under_the_same_switch() {
        use std::io::{Cursor, Write};
        use zip::write::SimpleFileOptions;
        use zip::{CompressionMethod, ZipWriter};

        let make_zip = |name: &str, xml: &str| {
            let mut buf = Vec::new();
            {
                let mut w = ZipWriter::new(Cursor::new(&mut buf));
                let opts =
                    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
                w.start_file(name, opts).unwrap();
                w.write_all(xml.as_bytes()).unwrap();
                w.finish().unwrap();
            }
            buf
        };

        let (_d, drive, v) = aufbau();
        let docx = make_zip(
            "word/document.xml",
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Hallo DOCX</w:t></w:r></w:p></w:body></w:document>"#,
        );
        let pptx = make_zip(
            "ppt/slides/slide1.xml",
            r#"<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Folie Eins</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#,
        );
        std::fs::write(drive.path().join("T3/Skript.docx"), &docx).unwrap();
        std::fs::write(drive.path().join("T3/Vortrag.pptx"), &pptx).unwrap();
        std::fs::write(drive.path().join("Geheim/Privat.docx"), &docx).unwrap();
        std::fs::write(drive.path().join("T3/code.py"), "x = 42\n").unwrap();

        let vid = vaults(&v).unwrap()[0].id;
        einlesen(&v, vid).unwrap();

        let docx_id = kennung(&v, "T3/Skript.docx");
        let pptx_id = kennung(&v, "T3/Vortrag.pptx");
        let py_id = kennung(&v, "T3/code.py");

        assert_eq!(
            lesen(&v, docx_id).unwrap().inhalt,
            Inhalt::Text {
                text: "Hallo DOCX".into(),
                gekuerzt: false
            }
        );
        assert_eq!(
            lesen(&v, pptx_id).unwrap().inhalt,
            Inhalt::Text {
                text: "## Folie 1\n\nFolie Eins".into(),
                gekuerzt: false
            }
        );
        assert!(lesen(&v, kennung(&v, "Geheim/Privat.docx")).is_err());

        // Explorer `text_lesen` reuses the exact same extractor and allows code/text previews,
        // while `text_schreiben` remains restricted to Markdown.
        assert_eq!(
            super::super::text_lesen(&v, vid, docx_id).unwrap(),
            "Hallo DOCX"
        );
        assert_eq!(
            super::super::text_lesen(&v, vid, pptx_id).unwrap(),
            "## Folie 1\n\nFolie Eins"
        );
        assert_eq!(
            super::super::text_lesen(&v, vid, py_id).unwrap(),
            "x = 42\n"
        );
        assert!(super::super::text_schreiben(&v, vid, py_id, "x = 42\n", "x = 0\n").is_err());
        assert!(super::super::text_schreiben(&v, vid, docx_id, "Hallo DOCX", "x").is_err());
    }
}
