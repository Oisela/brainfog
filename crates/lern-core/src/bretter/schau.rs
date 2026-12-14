//! „schau“ in the app (0.8.21, T1b, test point 21): he pastes a photo of his work onto the board
//! and says „schau“. The code decides that he asked and which picture it is, the newest one he
//! pasted himself; the tutor only gets it with his question and names the place of the first
//! error (`skills/uebungsblatt.md`). Like `handschrift`, a line says when the tutor saw what.

use std::path::PathBuf;

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use super::{lesen, protokoll, Wer};
use crate::{dateien, Result, Vault};

/// His words ask the tutor to look: „schau“, „schau mal“, „kannst du draufschauen“, „guck“.
pub fn gefragt(frage: &str) -> bool {
    dateien::gefaltet(frage)
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| {
            matches!(
                w,
                "schau" | "schaue" | "schaust" | "schaut" | "guck" | "guckst"
            ) || w.ends_with("schauen")
                || w.ends_with("gucken")
        })
}

/// The picture for „schau“: on that question the newest picture he pasted onto the board, its
/// file in the vault, and a line `wb_schau` that the tutor saw it. `None` for another question
/// or a board without such a picture; then nothing is written.
pub fn bild(
    vault: &Vault,
    brett: &str,
    frage: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<PathBuf>> {
    if !gefragt(frage) {
        return Ok(None);
    }
    let stand = lesen(vault, brett)?;
    let Some(pfad) = stand
        .elemente
        .iter()
        .rev()
        .filter(|l| l.wer == Wer::Ich && l.element.get("art") == Some(&json!("bild")))
        .find_map(|l| l.element.get("pfad").and_then(Value::as_str))
    else {
        return Ok(None);
    };
    let Ok(datei) = crate::sync_v2::manifest::lokalen_pfad_pruefen(vault.root(), pfad) else {
        return Ok(None);
    };
    let Ok(meta) = std::fs::symlink_metadata(&datei) else {
        return Ok(None);
    };
    if !meta.file_type().is_file() || meta.len() > crate::bruecke::MAX_BILD as u64 {
        return Ok(None);
    }
    let e = json!({"art": "wb_schau", "brett": stand.id, "bild": pfad});
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(Some(datei))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_his_words_to_look_count() {
        for ja in [
            "schau",
            "Schau mal bitte",
            "kannst du draufschauen?",
            "guck dir das an",
        ] {
            assert!(gefragt(ja), "{ja}");
        }
        for nein in ["Hilfe", "zeig mir den ersten Schritt", "Schaubild"] {
            assert!(!gefragt(nein), "{nein}");
        }
    }

    /// Test point 21: the newest picture he pasted goes along, one of the tutor never does.
    #[test]
    fn schau_takes_his_newest_pasted_picture_and_logs_it() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-03T10:00:00+01:00").unwrap();
        let b = super::super::anlegen(&v, "Blatt 8", None, None, None).unwrap();
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend(40u32.to_be_bytes());
        png.extend(30u32.to_be_bytes());
        png.extend([8, 6, 0, 0, 0]);
        let lege = |wer: &str, pfad: &str| {
            let el = json!({"art": "bild", "id": crate::Id::new().to_string(), "x": 0, "y": 0,
                "b": 30, "h": 20, "pfad": pfad});
            let e = json!({"art": "brett_lege", "wer": wer, "element": el});
            super::super::anhaengen(&v, &b.id, e.as_object().cloned().unwrap(), jetzt).unwrap();
        };
        assert_eq!(
            bild(&v, &b.id, "schau", jetzt).unwrap(),
            None,
            "no picture yet"
        );
        let alt = super::super::bild_ablegen(&v, &png).unwrap();
        let neu = super::super::bild_ablegen(&v, &png).unwrap();
        lege("ich", &alt);
        lege("ich", &neu);
        lege("tutor", &super::super::bild_ablegen(&v, &png).unwrap());

        assert_eq!(bild(&v, &b.id, "Hilfe", jetzt).unwrap(), None);
        let gesehen = bild(&v, &b.id, "schau mal", jetzt).unwrap().unwrap();
        assert_eq!(gesehen, v.root().join(&neu));
        let log = protokoll::lesen(&v, None).unwrap();
        let zeilen: Vec<_> = log.iter().filter(|e| e["art"] == "wb_schau").collect();
        assert_eq!(zeilen.len(), 1, "only the question that looked");
        assert_eq!(zeilen[0]["bild"], json!(neu));
    }

    #[test]
    fn schau_ignores_symlink_and_oversized() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-03T10:00:00+01:00").unwrap();
        let b = super::super::anlegen(&v, "Blatt 9", None, None, None).unwrap();
        let lege = |pfad: &str| {
            let el = json!({"art": "bild", "id": crate::Id::new().to_string(), "x": 0, "y": 0,
                "b": 30, "h": 20, "pfad": pfad});
            let e = json!({"art": "brett_lege", "wer": "ich", "element": el});
            super::super::anhaengen(&v, &b.id, e.as_object().cloned().unwrap(), jetzt).unwrap();
        };

        // Oversized image (> MAX_BILD) must be ignored.
        let gross = v.root().join("anhang/wb/gross.png");
        std::fs::create_dir_all(gross.parent().unwrap()).unwrap();
        std::fs::write(&gross, vec![0u8; crate::bruecke::MAX_BILD + 1]).unwrap();
        lege("anhang/wb/gross.png");
        assert_eq!(bild(&v, &b.id, "schau", jetzt).unwrap(), None);

        // Symlinked image must be ignored.
        #[cfg(unix)]
        {
            let aussen = tempfile::tempdir().unwrap();
            let ziel = aussen.path().join("secret.png");
            std::fs::write(&ziel, b"secret").unwrap();
            let link = v.root().join("anhang/wb/link.png");
            std::os::unix::fs::symlink(&ziel, &link).unwrap();
            lege("anhang/wb/link.png");
            assert_eq!(bild(&v, &b.id, "schau", jetzt).unwrap(), None);
        }
    }
}
