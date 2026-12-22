//! Tauri command for the 1-click mini test vault (#2723): creates an isolated deterministic
//! physics test vault in a fresh temporary subfolder and strictly refuses any path overlapping
//! the active productive vault.

use std::path::{Component, Path, PathBuf};

use lern_core::mini_test_vault::{self, MiniTestVaultErgebnis};
use lern_core::Id;
use tauri::State;

use crate::AppState;

const UNTERORDNER: &str = "brainfog-mini-test-vault";

/// Normalizes `pfad` for prefix comparison: anchors relative paths against `current_dir()`,
/// canonicalizes the deepest existing ancestor, and appends remaining components lexically.
fn normalisiere_fuer_vergleich(pfad: &Path) -> Result<PathBuf, String> {
    let absolut = if pfad.is_relative() {
        std::env::current_dir()
            .map_err(|e| format!("Arbeitsverzeichnis konnte nicht ermittelt werden: {e}"))?
            .join(pfad)
    } else {
        pfad.to_path_buf()
    };
    if let Ok(kanon) = std::fs::canonicalize(&absolut) {
        return Ok(kanon);
    }
    let mut rest = Vec::new();
    let mut aktuell = absolut.as_path();
    loop {
        if let Ok(kanon) = std::fs::canonicalize(aktuell) {
            let mut ergebnis = kanon;
            for teil in rest.into_iter().rev() {
                ergebnis.push(teil);
            }
            return Ok(ergebnis);
        }
        match (aktuell.parent(), aktuell.file_name()) {
            (Some(eltern), Some(name)) => {
                rest.push(name.to_os_string());
                aktuell = eltern;
            }
            _ => return Ok(absolut),
        }
    }
}

/// Validates that `ziel` is safe: no `..`, not existing/non-empty, and never equal to, inside, or
/// a parent of `aktiver_vault`.
pub(crate) fn pruefe_zielpfad(ziel: &Path, aktiver_vault: Option<&Path>) -> Result<(), String> {
    if ziel.as_os_str().is_empty() {
        return Err("Zielpfad darf nicht leer sein.".into());
    }
    if ziel.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Zielpfad darf kein `..` enthalten.".into());
    }
    if let Ok(meta) = std::fs::symlink_metadata(ziel) {
        if meta.file_type().is_symlink() {
            return Err("Zielpfad darf kein Symlink sein.".into());
        }
        if !meta.is_dir() {
            return Err("Zielpfad existiert bereits als Datei.".into());
        }
        if std::fs::read_dir(ziel)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
        {
            return Err(
                "Zielordner ist nicht leer; bestehende Dateien werden nicht überschrieben.".into(),
            );
        }
    }
    if let Some(aktiv) = aktiver_vault {
        let ziel_norm = normalisiere_fuer_vergleich(ziel)?;
        let aktiv_norm = normalisiere_fuer_vergleich(aktiv)?;
        if ziel_norm == aktiv_norm
            || ziel_norm.starts_with(&aktiv_norm)
            || aktiv_norm.starts_with(&ziel_norm)
        {
            return Err(
                "Der Mini-Test-Vault darf niemals im aktiven Produktiv-Vault (oder einem Unter-/Elternordner davon) erstellt werden."
                    .into(),
            );
        }
    }
    Ok(())
}

/// Ensures `basis` (if it already exists) is a real directory and not a symlink or file.
fn pruefe_basis(basis: &Path) -> Result<(), String> {
    if basis.as_os_str().is_empty() {
        return Err("Basisordner darf nicht leer sein.".into());
    }
    if basis
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Basisordner darf kein `..` enthalten.".into());
    }
    match std::fs::symlink_metadata(basis) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("Basisordner darf kein Symlink sein.".into());
            }
            if !meta.is_dir() {
                return Err("Basisordner ist kein Verzeichnis.".into());
            }
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Creates a fresh unique mini test vault inside `basis`, checking it against `aktiver_vault`.
pub(crate) fn erzeuge_in_basis(
    basis: &Path,
    aktiver_vault: Option<&Path>,
) -> Result<MiniTestVaultErgebnis, String> {
    pruefe_basis(basis)?;
    let ziel = basis.join(format!("mini-{}", Id::new()));
    pruefe_zielpfad(&ziel, aktiver_vault)?;
    mini_test_vault::erzeuge(&ziel).map_err(|e| e.to_string())
}

/// Creates a fresh isolated 1-click mini test vault under the system temp directory.
#[tauri::command]
pub(crate) async fn mini_test_vault_erstellen(
    state: State<'_, AppState>,
) -> Result<MiniTestVaultErgebnis, String> {
    let aktiver_vault = state
        .vault
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|v| v.root().to_path_buf());
    let basis = std::env::temp_dir().join(UNTERORDNER);
    tauri::async_runtime::spawn_blocking(move || erzeuge_in_basis(&basis, aktiver_vault.as_deref()))
        .await
        .map_err(|e| format!("Mini-Test-Vault-Aufgabe abgebrochen: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn erstellt_isolierten_mini_vault_in_frischem_unterordner() {
        let tmp = tempfile::tempdir().unwrap();
        let produktiv = tmp.path().join("produktiv-vault");
        std::fs::create_dir_all(&produktiv).unwrap();
        let basis = tmp.path().join("mini-basis");

        let erg = erzeuge_in_basis(&basis, Some(&produktiv)).unwrap();
        assert!(erg.pfad.starts_with(&basis));
        assert!(erg.pfad.join("vault.json").is_file());
        assert_eq!(erg.fach, mini_test_vault::FACH_ORDNER);
        assert!(erg.dateien > 0);
        assert!(std::fs::read_dir(&produktiv).unwrap().next().is_none());
    }

    #[test]
    fn lehnt_aktiven_produktiv_vault_unterordner_und_elternordner_ab() {
        let tmp = tempfile::tempdir().unwrap();
        let produktiv = tmp.path().join("mein-vault");
        std::fs::create_dir_all(&produktiv).unwrap();

        // Exact same folder
        let err_gleich = pruefe_zielpfad(&produktiv, Some(&produktiv)).unwrap_err();
        assert!(err_gleich.contains("Produktiv-Vault"), "{err_gleich}");

        // Subfolder inside active vault
        let unter = produktiv.join("unterordner").join("mini");
        let err_unter = pruefe_zielpfad(&unter, Some(&produktiv)).unwrap_err();
        assert!(err_unter.contains("Produktiv-Vault"), "{err_unter}");

        // Parent folder of active vault
        let err_eltern = pruefe_zielpfad(tmp.path(), Some(&produktiv)).unwrap_err();
        assert!(
            err_eltern.contains("nicht leer") || err_eltern.contains("Produktiv-Vault"),
            "{err_eltern}"
        );

        // Parent folder when active vault is a not-yet-created subfolder of an empty target
        let leer_eltern = tmp.path().join("leer-eltern");
        std::fs::create_dir_all(&leer_eltern).unwrap();
        let virtueller_aktiv = leer_eltern.join("aktiv");
        let err_eltern_leer = pruefe_zielpfad(&leer_eltern, Some(&virtueller_aktiv)).unwrap_err();
        assert!(
            err_eltern_leer.contains("Produktiv-Vault"),
            "{err_eltern_leer}"
        );
    }

    #[test]
    fn lehnt_relativen_pfad_im_aktiven_produktiv_vault_ab() {
        let cwd = std::env::current_dir().unwrap();
        // Non-existent relative path without leading "./" inside active vault (= cwd).
        let err = pruefe_zielpfad(Path::new("mini-unexistierend-2723"), Some(&cwd)).unwrap_err();
        assert!(err.contains("Produktiv-Vault"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn lehnt_symlink_als_basisordner_ab() {
        let tmp = tempfile::tempdir().unwrap();
        let fremd = tmp.path().join("fremd-ziel");
        std::fs::create_dir_all(&fremd).unwrap();
        let symlink_basis = tmp.path().join("basis-link");
        std::os::unix::fs::symlink(&fremd, &symlink_basis).unwrap();

        let err = erzeuge_in_basis(&symlink_basis, None).unwrap_err();
        assert!(err.contains("Symlink"), "{err}");
        assert!(std::fs::read_dir(&fremd).unwrap().next().is_none());
    }

    #[test]
    fn lehnt_ueberschreiben_bestehender_dateien_ab() {
        let tmp = tempfile::tempdir().unwrap();
        let ziel = tmp.path().join("belegt");
        std::fs::create_dir_all(&ziel).unwrap();
        let sentinel = ziel.join("alt.txt");
        std::fs::write(&sentinel, "bleibt").unwrap();

        let err = pruefe_zielpfad(&ziel, None).unwrap_err();
        assert!(err.contains("nicht leer"), "{err}");
        assert_eq!(std::fs::read_to_string(&sentinel).unwrap(), "bleibt");
    }
}
