//! Test fixtures: a temporary copy of the synthetic example vault in `docs/beispiel/vault`.

use std::fs;
use std::path::Path;

use lern_core::Vault;

use crate::werkzeuge::Werkzeuge;

pub const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";
pub const THEMA: &str = "01M61H2CKRFX9D24ABQ3HJ2CND";
pub const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
pub const KNOTEN: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";
pub const FACH_ORDNER: &str = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";

fn kopiere(von: &Path, nach: &Path) {
    fs::create_dir_all(nach).unwrap();
    for e in fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        let ziel = nach.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &ziel);
        } else {
            fs::copy(e.path(), ziel).unwrap();
        }
    }
}

pub fn beispiel() -> (tempfile::TempDir, Werkzeuge) {
    let dir = tempfile::tempdir().unwrap();
    let quelle = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&quelle, dir.path());
    let vault = Vault::open(dir.path()).unwrap();
    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
    (dir, Werkzeuge::new(vault))
}

/// Writes `text` to `rel` inside the vault, creating folders.
pub fn schreibe(dir: &Path, rel: &str, text: &str) {
    let pfad = dir.join(rel);
    fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    fs::write(pfad, text).unwrap();
}

pub fn json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap_or_else(|e| panic!("kein JSON ({e}): {text}"))
}
