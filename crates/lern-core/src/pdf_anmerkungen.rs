//! Writing annotated PDFs back to disk while keeping a backup of the original.

use std::path::{Path, PathBuf};

use crate::atomic::{write_atomic, write_atomic_new};
use crate::error::{io, Error, Result};
use crate::{pdf, Vault};
use sha2::{Digest, Sha256};

const SICHERUNG_ENDUNG: &str = ".original.pdf";

/// The version of a PDF as the app read it. SHA-256, because the app hashes the bytes it read
/// itself (`crypto.subtle`): they come raw, without a field for it.
pub fn stand(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// Writes updated PDF bytes to `datei`, creating `<name>.original.pdf` once beforehand.
///
/// The path is resolved through [`pdf::finde`], so only PDFs readable by the app can be modified.
/// Backup files (`*.original.pdf`) are never overwritten. `stand` is the [`stand`] of the version
/// the bytes were made from; is the file another one by now, nothing is written.
pub fn schreibe(vault: &Vault, datei: &str, bytes: &[u8], stand: &str) -> Result<()> {
    if ist_sicherung(datei) {
        return Err(Error::Rejected(format!(
            "{datei} is an original backup and cannot be modified"
        )));
    }
    // Reading the file, carrying its notes over and writing belong together: the tutor's
    // `pdf_notiz` writes the same file under this lock.
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    schreibe_in(&finde(vault, datei)?, datei, bytes, Some(stand))
}

/// [`schreibe`] for bytes made from the file as it is now (`pdf_notizen`): nothing to carry over.
/// The caller holds the write lock.
pub(crate) fn schreibe_aktuell(vault: &Vault, datei: &str, bytes: &[u8]) -> Result<()> {
    schreibe_in(&finde(vault, datei)?, datei, bytes, None)
}

fn finde(vault: &Vault, datei: &str) -> Result<PathBuf> {
    pdf::finde(vault, datei)?
        .ok_or_else(|| Error::InvalidObject(format!("no local PDF named {datei}")))
}

/// [`schreibe_pfad`] for bytes made from the file as it is now (`dateien::pdf_notizen`): nothing to carry over.
/// The caller holds the write lock.
pub(crate) fn schreibe_pfad_aktuell(pfad: &Path, datei: &str, bytes: &[u8]) -> Result<()> {
    schreibe_in(pfad, datei, bytes, None)
}

/// Writes updated PDF bytes directly to an already validated file path, creating `<name>.original.pdf` once beforehand.
/// The caller holds the write lock ([`schreibe`] says why, also for `stand`).
pub fn schreibe_pfad(pfad: &Path, datei: &str, bytes: &[u8], stand: &str) -> Result<()> {
    schreibe_in(pfad, datei, bytes, Some(stand))
}

fn schreibe_in(pfad: &Path, datei: &str, bytes: &[u8], gelesen: Option<&str>) -> Result<()> {
    if bytes.is_empty() {
        return Err(Error::InvalidObject(format!(
            "{datei} cannot be overwritten with empty bytes"
        )));
    }
    if bytes.len() as u64 > pdf::MAX_BYTES {
        return Err(Error::InvalidObject(format!(
            "{datei} is too large to save ({} MB)",
            bytes.len() as u64 / (1024 * 1024)
        )));
    }
    if ist_sicherung(datei) {
        return Err(Error::Rejected(format!(
            "{datei} is an original backup and cannot be modified"
        )));
    }

    let name = pfad
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if ist_sicherung(name) {
        return Err(Error::Rejected(format!(
            "{datei} is an original backup and cannot be modified"
        )));
    }
    let meta = std::fs::symlink_metadata(pfad).map_err(io(pfad))?;
    if !meta.is_file() {
        return Err(Error::Rejected(format!(
            "{datei} is not a regular file and cannot be modified"
        )));
    }

    let alt = match gelesen {
        Some(g) => {
            let alt = std::fs::read(pfad).map_err(io(pfad))?;
            // Last writer wins would drop the strokes someone else saved since (audit 19. 11.).
            if stand(&alt) != g {
                return Err(Error::Rejected(format!(
                    "{datei} hat sich inzwischen geändert, es wurde nichts gespeichert."
                )));
            }
            Some(alt)
        }
        None => None,
    };
    let sicherung = sicherungspfad(pfad)?;
    sichere_einmal(pfad, &sicherung)?;
    if let Some(alt) = alt {
        // Only a safety net: with the stand checked, the notes of `alt` are already in `bytes`.
        if let Some(mit_notizen) = crate::pdf_notizen::uebernimm(&alt, bytes)? {
            return write_atomic(pfad, &mit_notizen);
        }
    }
    write_atomic(pfad, bytes)
}

fn ist_sicherung(name: &str) -> bool {
    name.trim().to_ascii_lowercase().ends_with(SICHERUNG_ENDUNG)
}

fn sicherungspfad(pfad: &Path) -> Result<PathBuf> {
    let stamm = pfad
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| Error::InvalidObject(format!("invalid PDF path: {}", pfad.display())))?;
    Ok(pfad.with_file_name(format!("{stamm}{SICHERUNG_ENDUNG}")))
}

fn sichere_einmal(pfad: &Path, sicherung: &Path) -> Result<()> {
    match std::fs::symlink_metadata(sicherung) {
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let original = std::fs::read(pfad).map_err(io(pfad))?;
            match write_atomic_new(sicherung, &original) {
                Ok(()) => Ok(()),
                Err(Error::Io { source, .. })
                    if source.kind() == std::io::ErrorKind::AlreadyExists =>
                {
                    Ok(())
                }
                Err(e) => Err(e),
            }
        }
        Err(e) => Err(io(sicherung)(e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, Vault, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("v")).unwrap();
        let uni = dir.path().join("uni");
        std::fs::create_dir_all(&uni).unwrap();
        pdf::ordner_hinzufuegen(&vault, &uni).unwrap();
        (dir, vault, uni)
    }

    #[test]
    fn first_write_creates_backup_with_matching_checksum_and_second_keeps_it() {
        let (_dir, vault, uni) = fixture();
        let pdf_pfad = uni.join("blatt.pdf");
        let sicherung = uni.join("blatt.original.pdf");
        let original = b"%PDF-1.4\noriginal content\n";
        let geaendert_1 = b"%PDF-1.4\nfirst annotation\n";
        let geaendert_2 = b"%PDF-1.4\nsecond annotation\n";
        std::fs::write(&pdf_pfad, original).unwrap();
        let original_hash = Sha256::digest(original);

        schreibe(&vault, "blatt.pdf", geaendert_1, &stand(original)).unwrap();
        assert!(sicherung.is_file());
        let sicherung_bytes = std::fs::read(&sicherung).unwrap();
        assert_eq!(sicherung_bytes, original);
        assert_eq!(Sha256::digest(&sicherung_bytes), original_hash);
        assert_eq!(std::fs::read(&pdf_pfad).unwrap(), geaendert_1);

        schreibe(&vault, "blatt.pdf", geaendert_2, &stand(geaendert_1)).unwrap();
        let sicherung_danach = std::fs::read(&sicherung).unwrap();
        assert_eq!(sicherung_danach, original);
        assert_eq!(Sha256::digest(&sicherung_danach), original_hash);
        assert_eq!(std::fs::read(&pdf_pfad).unwrap(), geaendert_2);
    }

    #[test]
    fn writing_from_an_older_version_is_refused_and_leaves_the_file() {
        let (_dir, vault, uni) = fixture();
        let pdf_pfad = uni.join("blatt.pdf");
        let original = b"%PDF-1.4\noriginal\n";
        std::fs::write(&pdf_pfad, original).unwrap();
        // The app hashes the same way (`pdfVersion` in app/src/api.ts, same value in its test).
        assert_eq!(
            stand(b"%PDF"),
            "315d429b7714cedb6ad04ac31240145257692630457f3c88253c5beceac76027"
        );
        let gelesen = stand(original);
        // Someone else saved his strokes in between.
        schreibe(&vault, "blatt.pdf", b"%PDF-1.4\nfremd\n", &gelesen).unwrap();

        let err = schreibe(&vault, "blatt.pdf", b"%PDF-1.4\nmeins\n", &gelesen).unwrap_err();
        assert!(err.to_string().contains("inzwischen geändert"), "{err}");
        assert_eq!(std::fs::read(&pdf_pfad).unwrap(), b"%PDF-1.4\nfremd\n");
        let neu = stand(b"%PDF-1.4\nfremd\n");
        schreibe(&vault, "blatt.pdf", b"%PDF-1.4\nbeides\n", &neu).unwrap();
        assert_eq!(std::fs::read(&pdf_pfad).unwrap(), b"%PDF-1.4\nbeides\n");
    }

    #[test]
    fn writing_to_original_backup_is_rejected_and_leaves_it_untouched() {
        let (_dir, vault, uni) = fixture();
        let original = b"%PDF-1.4\noriginal\n";
        std::fs::write(uni.join("blatt.pdf"), original).unwrap();
        schreibe(&vault, "blatt.pdf", b"%PDF-1.4\nv1\n", &stand(original)).unwrap();

        let err = schreibe(
            &vault,
            "blatt.original.pdf",
            b"%PDF-1.4\nvandal\n",
            &stand(original),
        )
        .unwrap_err();
        assert!(matches!(err, Error::Rejected(_)), "{err:?}");
        assert_eq!(
            std::fs::read(uni.join("blatt.original.pdf")).unwrap(),
            original
        );
        assert!(!uni.join("blatt.original.original.pdf").exists());
    }

    #[test]
    fn writing_outside_allowed_paths_is_rejected() {
        let (dir, vault, uni) = fixture();
        vault.set_device("pc").unwrap();
        let aussen = dir.path().join("aussen.pdf");
        std::fs::write(&aussen, b"%PDF-1.4\noutside\n").unwrap();
        assert!(schreibe(
            &vault,
            "../../aussen.pdf",
            b"%PDF-1.4\nx\n",
            &stand(b"%PDF-1.4\noutside\n")
        )
        .is_err());
        assert_eq!(std::fs::read(&aussen).unwrap(), b"%PDF-1.4\noutside\n");

        // A folder marked unreadable for the tutor must also be rejected.
        let geheim_dir = uni.join("Privat");
        std::fs::create_dir_all(&geheim_dir).unwrap();
        let geheim = geheim_dir.join("geheim.pdf");
        std::fs::write(&geheim, b"%PDF-1.4\nsecret\n").unwrap();
        let id = crate::dateien::einrichten(&vault, &uni).unwrap().id;
        crate::dateien::schalter_setzen(
            &vault,
            id,
            "Privat",
            crate::dateien::Schalter::Lesen,
            false,
        )
        .unwrap();
        assert!(schreibe(
            &vault,
            "Privat/geheim.pdf",
            b"%PDF-1.4\nx\n",
            &stand(b"%PDF-1.4\nsecret\n")
        )
        .is_err());
        assert_eq!(std::fs::read(&geheim).unwrap(), b"%PDF-1.4\nsecret\n");
    }

    #[test]
    fn empty_payload_is_rejected() {
        let (_dir, vault, uni) = fixture();
        std::fs::write(uni.join("blatt.pdf"), b"%PDF-1.4\noriginal\n").unwrap();
        assert!(schreibe(&vault, "blatt.pdf", b"", &stand(b"%PDF-1.4\noriginal\n")).is_err());
        assert!(!uni.join("blatt.original.pdf").exists());
    }

    #[test]
    fn after_writing_namen_contains_no_backup() {
        let (_dir, vault, uni) = fixture();
        let eigen = vault.path("quellen/dateien");
        std::fs::create_dir_all(&eigen).unwrap();
        std::fs::write(eigen.join("Klausur.pdf"), b"%PDF-1.4\nklausur\n").unwrap();
        std::fs::write(uni.join("Skript.pdf"), b"%PDF-1.4\nskript\n").unwrap();

        schreibe(
            &vault,
            "Klausur.pdf",
            b"%PDF-1.4\nmarkiert\n",
            &stand(b"%PDF-1.4\nklausur\n"),
        )
        .unwrap();
        schreibe(
            &vault,
            "Skript.pdf",
            b"%PDF-1.4\nmarkiert\n",
            &stand(b"%PDF-1.4\nskript\n"),
        )
        .unwrap();
        assert!(eigen.join("Klausur.original.pdf").is_file());
        assert!(uni.join("Skript.original.pdf").is_file());
        assert_eq!(pdf::namen(&vault).unwrap(), ["Klausur.pdf", "Skript.pdf"]);
        assert_eq!(pdf::finde(&vault, "Klausur.original.pdf").unwrap(), None);
    }

    #[test]
    fn case_insensitive_backup_suffix_is_rejected_by_schreibe_pfad() {
        let (_dir, _vault, uni) = fixture();
        let pfad = uni.join("BLATT.ORIGINAL.PDF");
        let original = b"%PDF-1.4\nbackup\n";
        std::fs::write(&pfad, original).unwrap();

        let err = schreibe_pfad(
            &pfad,
            "BLATT.ORIGINAL.PDF",
            b"%PDF-1.4\nneu\n",
            &stand(original),
        )
        .unwrap_err();
        assert!(matches!(err, Error::Rejected(_)), "{err:?}");
        assert_eq!(std::fs::read(&pfad).unwrap(), original);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_target_is_rejected_by_schreibe_pfad() {
        let (dir, _vault, uni) = fixture();
        let echt = dir.path().join("echt.pdf");
        let link = uni.join("link.pdf");
        let original = b"%PDF-1.4\necht\n";
        std::fs::write(&echt, original).unwrap();
        std::os::unix::fs::symlink(&echt, &link).unwrap();

        let err =
            schreibe_pfad(&link, "link.pdf", b"%PDF-1.4\nneu\n", &stand(original)).unwrap_err();
        assert!(matches!(err, Error::Rejected(_)), "{err:?}");
        assert_eq!(std::fs::read(&echt).unwrap(), original);
    }

    #[test]
    fn corrupt_replacement_does_not_overwrite_pdf_with_notes() {
        let (_dir, vault, uni) = fixture();
        let pdf_pfad = uni.join("blatt.pdf");
        let basis = crate::testvault::pdf("Skript", 1);
        let (mit_notiz, _) =
            crate::pdf_notizen::setze(&basis, 1, None, "Wichtig ∫π 🔥", crate::bretter::Wer::Ich)
                .unwrap();
        std::fs::write(&pdf_pfad, &mit_notiz).unwrap();

        let err = schreibe(
            &vault,
            "blatt.pdf",
            b"\xEF\xBB\xBF%PDF-1.4\r\nkaputt\r\n",
            &stand(&mit_notiz),
        )
        .unwrap_err();
        assert!(matches!(err, Error::Rejected(_)), "{err:?}");
        assert_eq!(std::fs::read(&pdf_pfad).unwrap(), mit_notiz);
    }
}
