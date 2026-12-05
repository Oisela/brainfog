//! The last way to an outline (QE2): neither bookmarks nor a table of contents the code can
//! read, so on a click the model reads the first pages and names the chapters. The core decides
//! what it sees (the text of the first pages, nothing else) and checks what comes back; the
//! result is kept like any other outline in `gliederungen/<datei>.json`, `herkunft: modell`.

use std::path::PathBuf;

use serde_json::{json, Value};

use super::{gliederung, pdf_ort, GliederungHerkunft, LektionGliederung};
use crate::ki::{self, Prompt};
use crate::pdftext;
use crate::{Result, Vault};

pub const PROMPT_NAME: &str = "gliederung";
pub const STANDARD_PROMPT: &str = include_str!("../../ki/gliederung.md");
pub const WERKZEUG: &str = "gliederung";
/// The pages the model sees: a contents lies in front, and every page costs tokens.
const SEITEN: u32 = 15;
/// Per page: a contents page is short, a page of text need not be read to its end.
const ZEICHEN_JE_SEITE: usize = 2500;
const MAX_KAPITEL: usize = 300;
/// Fewer is no outline, only a misread.
const MIN_KAPITEL: usize = 3;

/// What one call is about.
#[derive(Debug, Clone)]
pub struct Auftrag {
    /// The fixed ID of the file, as in `quellen`.
    pub datei: String,
    /// The PDF as `pdf_lesen` takes it.
    pub quelle: String,
    ort: PathBuf,
    /// Pages of the PDF.
    pub seiten: u32,
    pub prompt: Prompt,
    pub kontext: String,
}

fn abgelehnt(text: &str) -> crate::Error {
    crate::Error::Rejected(text.into())
}

/// The first pages of the PDF `datei` as the model gets them. Exams kept back and folders kept
/// from the tutor are refused.
pub fn auftrag(vault: &Vault, datei: &str) -> ki::Result<Auftrag> {
    let Some((quelle, ort)) = pdf_ort(vault, datei)? else {
        return Err(abgelehnt("Das ist kein PDF, das der Tutor lesen darf.").into());
    };
    pdftext::nicht_verdeckt(vault, &quelle)?;
    let Some((seiten, _)) = pdftext::lesezeichen(vault, &quelle)? else {
        return Err(abgelehnt("Das PDF lässt sich nicht lesen.").into());
    };
    let bis = seiten.min(SEITEN);
    let text = match pdftext::aktuell(vault, &quelle)? {
        Some(s) => s,
        None => pdftext::seiten_jetzt(vault, &quelle, &[(1, bis)])?.unwrap_or_default(),
    };
    let mut kontext = format!("PDF mit {seiten} Seiten, hier die ersten {bis}.\n\n");
    let mut da = false;
    for s in text.iter().filter(|s| s.seite <= bis) {
        da = true;
        let t: String = s.text.chars().take(ZEICHEN_JE_SEITE).collect();
        kontext.push_str(&format!("=== PDF-Seite {} ===\n{t}\n\n", s.seite));
    }
    if !da {
        return Err(abgelehnt("Auf den ersten Seiten liegt kein Text (ein Scan?).").into());
    }
    Ok(Auftrag {
        datei: datei.to_string(),
        quelle,
        ort,
        seiten,
        prompt: ki::lade_prompt_mit(vault, PROMPT_NAME, STANDARD_PROMPT)?,
        kontext,
    })
}

/// The tool of the call; [`annehmen`] checks its input again, the schema is only a guide.
pub fn werkzeug() -> Value {
    json!([{
        "name": WERKZEUG,
        "description": "Gibt die Gliederung ab, leer wenn kein Inhaltsverzeichnis zu sehen ist. Genau einmal aufrufen.",
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["kapitel"],
            "properties": {
                "kapitel": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["titel", "ebene", "seite"],
                        "properties": {
                            "titel": {"type": "string"},
                            "ebene": {"type": "integer", "minimum": 1, "maximum": 4},
                            "seite": {"type": "integer", "description": "PDF-Seite, nicht die gedruckte"},
                        },
                    },
                },
            },
        },
    }])
}

/// Keeps the chapters with a title and a page of this PDF, the pages rising (a page before the
/// last one is a misread, as in the code's own contents reading), and keeps the outline. Fewer
/// than [`MIN_KAPITEL`] is an error: the call brought no outline, and nothing is kept.
pub fn annehmen(vault: &Vault, auftrag: &Auftrag, eingabe: &Value) -> Result<LektionGliederung> {
    let mut marken: Vec<(String, u32, u32)> = Vec::new();
    for e in eingabe["kapitel"].as_array().into_iter().flatten() {
        let titel = e["titel"].as_str().map(str::trim).unwrap_or("");
        let Some(seite) = e["seite"].as_u64().and_then(|s| u32::try_from(s).ok()) else {
            continue;
        };
        if titel.is_empty()
            || titel.chars().count() > 120
            || titel.contains(char::is_control)
            || !(1..=auftrag.seiten).contains(&seite)
            || marken.last().is_some_and(|(_, _, p)| seite < *p)
        {
            continue;
        }
        let ebene = e["ebene"].as_u64().unwrap_or(1).clamp(1, 4) as u32;
        marken.push((titel.to_string(), ebene, seite));
        if marken.len() == MAX_KAPITEL {
            break;
        }
    }
    if marken.len() < MIN_KAPITEL {
        return Err(abgelehnt("Das Modell hat keine Gliederung erkannt."));
    }
    let g = LektionGliederung {
        quelle: auftrag.quelle.clone(),
        seiten: auftrag.seiten,
        kapitel: gliederung::kapitel_aus(&marken, auftrag.seiten),
        herkunft: GliederungHerkunft::Modell,
    };
    // A vault that cannot be written only costs another click next time.
    let _ = gliederung::speichern(vault, &auftrag.datei, &auftrag.ort, &g);
    Ok(g)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dateien;
    use crate::quelltext::SeitenText;

    fn aufbau() -> (tempfile::TempDir, tempfile::TempDir, Vault, String) {
        let g = tempfile::tempdir().unwrap();
        let v = Vault::init(g.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("T3")).unwrap();
        std::fs::write(
            drive.path().join("T3/Skript.pdf"),
            crate::testvault::pdf("Skript", 12),
        )
        .unwrap();
        let id = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, id).unwrap();
        let k = dateien::dateien(&v, id)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "T3/Skript.pdf")
            .unwrap()
            .kennung
            .to_string();
        (g, drive, v, k)
    }

    #[test]
    fn the_model_sees_the_first_pages_only() {
        let (_g, _d, v, k) = aufbau();
        let seiten: Vec<SeitenText> = (1..=12)
            .map(|p| SeitenText {
                seite: p,
                text: format!("Seite {p}"),
            })
            .collect();
        pdftext::ablegen(&v, "T3/Skript.pdf", &seiten).unwrap();
        let a = auftrag(&v, &k).unwrap();
        assert_eq!(a.seiten, 12);
        assert!(
            a.kontext.contains("=== PDF-Seite 12 ===") && a.kontext.contains("hier die ersten 12")
        );
        assert!(auftrag(&v, "01ARZ3NDEKTSV4RRFFQ69G5FAV").is_err());
    }

    #[test]
    fn only_chapters_with_a_page_of_this_pdf_in_rising_order_are_kept() {
        let (_g, _d, v, k) = aufbau();
        let seiten = vec![SeitenText {
            seite: 1,
            text: "Inhalt".into(),
        }];
        pdftext::ablegen(&v, "T3/Skript.pdf", &seiten).unwrap();
        let a = auftrag(&v, &k).unwrap();
        let eingabe = json!({"kapitel": [
            {"titel": "1 Coulomb", "ebene": 1, "seite": 3},
            {"titel": "1.1 Ladung", "ebene": 9, "seite": 4},
            {"titel": "", "ebene": 1, "seite": 5},
            {"titel": "Zu weit", "ebene": 1, "seite": 99},
            {"titel": "Zurück", "ebene": 1, "seite": 2},
            {"titel": "2 Gauß", "ebene": 1, "seite": 7},
        ]});
        let g = annehmen(&v, &a, &eingabe).unwrap();
        let k2: Vec<_> = g
            .kapitel
            .iter()
            .map(|c| (c.titel.as_str(), c.ebene, c.von, c.bis))
            .collect();
        assert_eq!(
            k2,
            [
                ("1 Coulomb", 1, 3, 6),
                ("1.1 Ladung", 4, 4, 6),
                ("2 Gauß", 1, 7, 12)
            ]
        );
        assert_eq!(g.herkunft, GliederungHerkunft::Modell);
        // Kept: the window gets it back without another call.
        let h = super::super::pdf_gliederung(&v, &a.datei).unwrap().unwrap();
        assert_eq!(
            (h.herkunft, h.kapitel.len()),
            (GliederungHerkunft::Modell, 3)
        );
        // Too few is no outline and keeps nothing new.
        let wenig = json!({"kapitel": [{"titel": "A", "ebene": 1, "seite": 1}]});
        assert!(annehmen(&v, &a, &wenig).is_err());
        assert!(annehmen(&v, &a, &json!("kaputt")).is_err());
    }

    #[test]
    fn another_pdf_of_the_same_size_is_not_the_kept_outline() {
        let (_g, d, v, k) = aufbau();
        pdftext::ablegen(
            &v,
            "T3/Skript.pdf",
            &[SeitenText {
                seite: 1,
                text: "x".into(),
            }],
        )
        .unwrap();
        let a = auftrag(&v, &k).unwrap();
        let eingabe = json!({"kapitel": [
            {"titel": "A", "ebene": 1, "seite": 1},
            {"titel": "B", "ebene": 1, "seite": 2},
            {"titel": "C", "ebene": 1, "seite": 3},
        ]});
        annehmen(&v, &a, &eingabe).unwrap();
        let p = d.path().join("T3/Skript.pdf");
        let mut bytes = std::fs::read(&p).unwrap();
        // Same length, other content: a different PDF to the hash, the same one to the size.
        let i = bytes.iter().position(|b| *b == b'S').unwrap();
        bytes[i] = b'T';
        std::fs::write(&p, &bytes).unwrap();
        let h = super::super::pdf_gliederung(&v, &k).unwrap().unwrap();
        assert_ne!(h.herkunft, GliederungHerkunft::Modell);
    }
}
