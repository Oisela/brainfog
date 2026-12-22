//! Guards for values that reach a command from the web view, where `lern-core` does not check them
//! itself: base64 length before decoding, text size, and files the shell reads or writes directly.

use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD, Engine};
use lern_core::sync_v2::manifest::lokalen_pfad_pruefen;

/// Largest text or JSON file a command takes or reads. Far above any real note, so it only stops
/// runaway input.
pub(crate) const MAX_TEXT_BYTES: usize = 16 * 1024 * 1024;

/// Whether base64 of `laenge` characters may decode to more than `max` bytes.
pub(crate) fn base64_zu_gross(laenge: usize, max: usize) -> bool {
    laenge.div_ceil(4) > max.div_ceil(3)
}

/// Decodes base64 of at most `max` bytes; larger input is refused before it is decoded.
pub(crate) fn base64_begrenzt(b64: &str, max: usize) -> Result<Vec<u8>, String> {
    if base64_zu_gross(b64.len(), max) {
        return Err(format!(
            "Das Bild ist zu groß (höchstens {} KB).",
            max / 1024
        ));
    }
    STANDARD
        .decode(b64)
        .map_err(|_| "Bild nicht lesbar".to_string())
}

pub(crate) fn pruefe_text(text: &str) -> Result<(), String> {
    if text.len() > MAX_TEXT_BYTES {
        return Err(format!(
            "Der Text ist zu groß (höchstens {} MB).",
            MAX_TEXT_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

/// `rel` below `root`; refuses `..`, absolute paths and any symlink on the way.
pub(crate) fn vault_pfad(root: &Path, rel: &str) -> Result<PathBuf, String> {
    lokalen_pfad_pruefen(root, rel)
        .map_err(|_| format!("{rel} ist kein erlaubter Pfad im Vault (Symlink oder ungültig)."))
}

/// Text of a vault file, `None` if it is missing.
pub(crate) fn vault_text_lesen(root: &Path, rel: &str) -> Result<Option<String>, String> {
    use std::io::Read;
    let pfad = vault_pfad(root, rel)?;
    // Checked before opening: opening a FIFO would block.
    match std::fs::metadata(&pfad) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
        Ok(m) if !m.is_file() => return Err(format!("{rel} ist keine Datei.")),
        Ok(_) => {}
    }
    let mut text = String::new();
    std::fs::File::open(&pfad)
        .and_then(|f| f.take(MAX_TEXT_BYTES as u64 + 1).read_to_string(&mut text))
        .map_err(|e| e.to_string())?;
    pruefe_text(&text)?;
    Ok(Some(text))
}

/// Writes a vault file atomically and creates its folders.
pub(crate) fn vault_text_schreiben(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    pruefe_text(text)?;
    let pfad = vault_pfad(root, rel)?;
    if let Some(eltern) = pfad.parent() {
        std::fs::create_dir_all(eltern).map_err(|e| e.to_string())?;
    }
    lern_core::atomic::write_atomic(&pfad, text.as_bytes()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_measured_before_decoding() {
        for n in 0..8 {
            let b64 = STANDARD.encode(vec![7u8; n]);
            assert_eq!(base64_begrenzt(&b64, n).unwrap().len(), n);
        }
        // Not base64 at all: the size is refused first, so nothing was decoded.
        let fehler = base64_begrenzt(&"%".repeat(2000), 1024).unwrap_err();
        assert!(fehler.contains("zu groß"), "{fehler}");
        assert_eq!(
            base64_begrenzt("%%%", 1024).unwrap_err(),
            "Bild nicht lesbar"
        );
    }

    #[test]
    fn vault_files_stay_inside_and_bounded() {
        let dir = tempfile::tempdir().unwrap();
        for schlecht in [
            "",
            "..",
            "../x.json",
            "a/../../x",
            "/etc/passwd",
            "C:x",
            "a\\b",
            "a\0b",
        ] {
            assert!(
                vault_text_lesen(dir.path(), schlecht).is_err(),
                "{schlecht:?}"
            );
            assert!(
                vault_text_schreiben(dir.path(), schlecht, "x").is_err(),
                "{schlecht:?}"
            );
        }
        assert_eq!(vault_text_lesen(dir.path(), "cortex/a.json").unwrap(), None);
        vault_text_schreiben(dir.path(), "cortex/a.json", "{}").unwrap();
        assert_eq!(
            vault_text_lesen(dir.path(), "cortex/a.json")
                .unwrap()
                .as_deref(),
            Some("{}")
        );
        assert!(vault_text_lesen(dir.path(), "cortex").is_err());

        let genau = "a".repeat(MAX_TEXT_BYTES);
        vault_text_schreiben(dir.path(), "gross.txt", &genau).unwrap();
        assert!(vault_text_lesen(dir.path(), "gross.txt").unwrap().is_some());
        let zu_gross = genau + "a";
        assert!(vault_text_schreiben(dir.path(), "neu.txt", &zu_gross).is_err());
        assert!(!dir.path().join("neu.txt").exists());
        std::fs::write(dir.path().join("gross.txt"), &zu_gross).unwrap();
        assert!(vault_text_lesen(dir.path(), "gross.txt").is_err());
    }
}
