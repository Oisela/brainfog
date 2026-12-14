//! `handschrift` for the tutor outside the app: what the user wrote on the Boox, as an image.
//! Comparing, cutting and storing live in `lern_core::handschrift`; this only adds the release.
//!
//! Writes, with the release only: the part it showed to `.lern/handschrift/` (this device, not
//! in Git), one line to `handschrift/` (log, append only) and the trail.

use chrono::{DateTime, FixedOffset};
use lern_core::bruecke::{self, SpurNeu};
use lern_core::handschrift::{self, Ausschnitt, Blick};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{ToolResult, Werkzeuge};

impl Werkzeuge {
    /// The new part of the newest screenshot. Looking reads only; storing what was seen is a
    /// write and needs the release. Without it the image still comes, and the line says why
    /// it was not stored. Gives one line, and the image when there is something to see.
    pub fn handschrift(
        &self,
        neu_seit: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult<(String, Option<Vec<u8>>)> {
        let jetzt = chrono::Local::now().fixed_offset();
        let a = match handschrift::schauen(&self.vault, neu_seit, jetzt)
            .map_err(|e| format!("Fehler: {e}"))?
        {
            Blick::Nichts(zeile) => return Ok((zeile, None)),
            Blick::Bild(a) => a,
        };
        let zeile = match self.handschrift_ablegen(&a, jetzt, w) {
            Ok(()) => a.zeile.clone(),
            Err(grund) => format!("{} (nicht abgelegt: {grund})", a.zeile),
        };
        Ok((zeile, Some(a.png)))
    }

    fn handschrift_ablegen(
        &self,
        a: &Ausschnitt,
        jetzt: DateTime<FixedOffset>,
        w: &Wunsch,
    ) -> ToolResult<()> {
        if let Some(grund) = self.schreibsperre_grund() {
            return Err(grund.into());
        }
        let _sperre = self.sperre(w)?;
        // The trail comes first: a log line cannot be taken back (append only).
        let id = lern_core::Id::new();
        let spur = SpurNeu {
            werkzeug: "handschrift".into(),
            aktion: "neu".into(),
            pfad: "handschrift".into(),
            id: Some(id.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur).map_err(|e| format!("Spur: {e}"))?;
        handschrift::ablegen(&self.vault, a, id, jetzt).map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json};

    fn png(bild: &image::GrayImage) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        bild.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn the_new_part_comes_and_is_stored_only_with_the_release() {
        let (d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let schau = || w.handschrift(None, &Wunsch::default());
        assert!(schau().unwrap_err().contains("noch kein Bildschirmfoto"));
        let mut seite = image::GrayImage::from_pixel(300, 400, image::Luma([255]));
        for x in 50..150 {
            seite.put_pixel(x, 60, image::Luma([0]));
        }
        handschrift::hochladen(&w.vault, &png(&seite)).unwrap();

        // Without the release: the image comes, nothing is stored, nothing counts as seen.
        bruecke::schreiben_setzen(&w.vault, false).unwrap();
        let (zeile, bild) = schau().unwrap();
        assert!(
            zeile.starts_with("ganze Seite, Bildschirmfoto von "),
            "{zeile}"
        );
        assert!(
            zeile.contains("nicht abgelegt: Schreiben über die Brücke ist aus"),
            "{zeile}"
        );
        assert!(bild.unwrap().starts_with(b"\x89PNG"));
        assert!(!d.path().join(".lern/handschrift").exists());
        assert!(schau().unwrap().1.is_some());

        bruecke::schreiben_setzen(&w.vault, true).unwrap();
        let (zeile, bild) = schau().unwrap();
        assert!(!zeile.contains("nicht abgelegt"), "{zeile}");
        assert!(bild.is_some());
        assert!(d.path().join(".lern/handschrift").is_dir());
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "handschrift");
        let (zeile, bild) = schau().unwrap();
        assert!(
            zeile.starts_with("Kein neues Bildschirmfoto seit "),
            "{zeile}"
        );
        assert!(bild.is_none());
        assert!(w
            .handschrift(Some("bald"), &Wunsch::default())
            .unwrap_err()
            .contains("HH:MM"));
    }

    #[test]
    fn io_errors_do_not_leak_local_paths() {
        let (d, w) = beispiel();
        let extern_root = tempfile::tempdir().unwrap();
        let keine_dir = extern_root.path().join("kein-ordner.txt");
        std::fs::write(&keine_dir, b"x").unwrap();
        std::fs::create_dir_all(d.path().join(".lern")).unwrap();
        std::fs::write(
            d.path().join(".lern/handschrift-ordner"),
            keine_dir.display().to_string(),
        )
        .unwrap();

        let fehler = w.handschrift(None, &Wunsch::default()).unwrap_err();
        let extern_wurzel = extern_root.path().display().to_string();
        assert!(fehler.contains("kein-ordner.txt"), "{fehler}");
        assert!(!fehler.contains(&extern_wurzel), "{fehler}");
    }
}
