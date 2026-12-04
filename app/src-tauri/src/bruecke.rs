//! The MCP page of the settings as Tauri commands. The rules live in `lern_core::bruecke`; here
//! is only what the shell can see and the core should not: where `lern-mcp` lies on this computer.

use std::path::{Path, PathBuf};

use lern_core::atomic::write_atomic;
use lern_core::bruecke::{self, BrueckeStatus};
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::{aktueller_vault, AppState};

/// How many writes the page lists; the whole trail is in the vault.
const LETZTE: usize = 5;

#[cfg(windows)]
const PROGRAMM: &str = "lern-mcp.exe";
#[cfg(not(windows))]
const PROGRAMM: &str = "lern-mcp";

/// Where the server lies, and whether it is the one the installer put there.
#[derive(Debug, PartialEq, Eq)]
struct Fund {
    pfad: String,
    mitgeliefert: bool,
}

/// `lern-mcp` next to the app (where the installer puts it), on the `PATH` or where
/// `cargo install` puts it. Only looks, never starts anything: the clients start the server
/// themselves.
fn programm_finden(neben_app: Option<PathBuf>, pfad: Option<std::ffi::OsString>) -> Option<Fund> {
    let datei = |ordner: &Path| Some(ordner.join(PROGRAMM)).filter(|p| p.is_file());
    if let Some(p) = neben_app.as_deref().and_then(datei) {
        return Some(Fund {
            pfad: p.to_string_lossy().into_owned(),
            mitgeliefert: true,
        });
    }
    let cargo = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|h| Path::new(&h).join(".cargo").join("bin"));
    pfad.iter()
        .flat_map(std::env::split_paths)
        .chain(cargo)
        .find_map(|o| datei(&o))
        .map(|p| Fund {
            pfad: p.to_string_lossy().into_owned(),
            mitgeliefert: false,
        })
}

/// An AppImage runs from a mount that is gone once the app is closed, under a new name each time,
/// so a client could not start the server from there. A copy in the data folder stays where it
/// is, and the next start of a new version replaces it. A running server keeps its old file.
fn dauerhafte_kopie(quelle: &Path, ordner: &Path) -> std::io::Result<PathBuf> {
    let ziel = ordner.join(PROGRAMM);
    let inhalt = std::fs::read(quelle)?;
    if std::fs::read(&ziel).ok().as_ref() != Some(&inhalt) {
        write_atomic(&ziel, &inhalt).map_err(std::io::Error::other)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&ziel, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(ziel)
}

fn programm(daten: Option<&Path>) -> Option<Fund> {
    let neben_app = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf));
    let mut fund = programm_finden(neben_app, std::env::var_os("PATH"))?;
    if std::env::var_os("APPIMAGE").is_some() && fund.mitgeliefert {
        // Without the copy the page shows the mount: true for now, and useless to a client.
        if let Some(kopie) =
            daten.and_then(|d| dauerhafte_kopie(Path::new(&fund.pfad), &d.join("bin")).ok())
        {
            fund.pfad = kopie.to_string_lossy().into_owned();
        }
    }
    Some(fund)
}

/// Where `lern-mcp` lies, for the subscription tutor that starts it through `claude`.
#[cfg(feature = "abo-motor")]
pub(crate) fn programm_pfad(daten: Option<&Path>) -> Option<String> {
    programm(daten).map(|f| f.pfad)
}

pub fn status_von(state: &AppState, daten: Option<&Path>) -> Result<BrueckeStatus, String> {
    let vault = aktueller_vault(state)?;
    let fund = programm(daten);
    let mitgeliefert = fund.as_ref().is_some_and(|f| f.mitgeliefert);
    bruecke::status(&vault, fund.map(|f| f.pfad), mitgeliefert, LETZTE).map_err(|e| e.to_string())
}

pub fn setzen_von(
    state: &AppState,
    daten: Option<&Path>,
    an: bool,
) -> Result<BrueckeStatus, String> {
    let vault = aktueller_vault(state)?;
    bruecke::schreiben_setzen(&vault, an).map_err(|e| e.to_string())?;
    status_von(state, daten)
}

// async: an AppImage compares its server with the copy, which reads both files.
#[tauri::command]
pub async fn mcp_status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BrueckeStatus, String> {
    status_von(&state, daten_ordner(&app).ok().as_deref())
}

#[tauri::command]
pub async fn mcp_schreiben_setzen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    an: bool,
) -> Result<BrueckeStatus, String> {
    setzen_von(&state, daten_ordner(&app).ok().as_deref(), an)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::bruecke::SpurNeu;
    use lern_core::Vault;

    #[test]
    fn the_switch_goes_through_the_commands_and_is_off_by_default() {
        let state = AppState::default();
        assert!(status_von(&state, None).is_err());
        assert!(setzen_von(&state, None, true).is_err());

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        assert!(!status_von(&state, None).unwrap().schreiben);
        assert!(setzen_von(&state, None, true).unwrap().schreiben);
        assert!(bruecke::schreiben_erlaubt(&vault));
        assert!(!setzen_von(&state, None, false).unwrap().schreiben);
        assert!(!bruecke::schreiben_erlaubt(&vault));

        bruecke::spur_anhaengen(
            &vault,
            &SpurNeu {
                werkzeug: "notiz_schreiben".into(),
                aktion: "neu".into(),
                pfad: "notizen/a.md".into(),
                ..SpurNeu::default()
            },
        )
        .unwrap();
        assert_eq!(status_von(&state, None).unwrap().letzte.len(), 1);
    }

    #[test]
    fn the_server_beside_the_app_comes_first_and_counts_as_delivered() {
        let neben = tempfile::tempdir().unwrap();
        let auf_pfad = tempfile::tempdir().unwrap();
        std::fs::write(auf_pfad.path().join(PROGRAMM), "x").unwrap();
        let pfad = std::env::join_paths([auf_pfad.path()]).unwrap();
        let gefunden =
            programm_finden(Some(neben.path().to_path_buf()), Some(pfad.clone())).unwrap();
        assert!(gefunden.pfad.ends_with(PROGRAMM));
        assert!(!gefunden.mitgeliefert);

        std::fs::write(neben.path().join(PROGRAMM), "x").unwrap();
        let gefunden = programm_finden(Some(neben.path().to_path_buf()), Some(pfad)).unwrap();
        assert!(gefunden
            .pfad
            .starts_with(&neben.path().to_string_lossy().into_owned()));
        assert!(gefunden.mitgeliefert);
    }

    #[test]
    fn the_copy_for_an_appimage_follows_the_version() {
        let mount = tempfile::tempdir().unwrap();
        let daten = tempfile::tempdir().unwrap();
        let quelle = mount.path().join(PROGRAMM);
        let ordner = daten.path().join("bin");

        std::fs::write(&quelle, "eins").unwrap();
        let kopie = dauerhafte_kopie(&quelle, &ordner).unwrap();
        assert_eq!(kopie, ordner.join(PROGRAMM));
        assert_eq!(std::fs::read(&kopie).unwrap(), b"eins");

        std::fs::write(&quelle, "zwei").unwrap();
        dauerhafte_kopie(&quelle, &ordner).unwrap();
        assert_eq!(std::fs::read(&kopie).unwrap(), b"zwei");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let modus = std::fs::metadata(&kopie).unwrap().permissions().mode();
            assert_eq!(modus & 0o111, 0o111, "a client has to be able to start it");
        }
    }
}
