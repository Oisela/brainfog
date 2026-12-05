//! The launcher entry of the Linux app (DT1). A pinned old "Lernplattform" icon starts the new
//! Brainfog AppImage, but its `.desktop` file names a window class the window no longer has
//! (renamed product), so the taskbar shows a second icon. At start the shell calls
//! [`aktualisiere`]: an old `lernplattform*.desktop` is rewritten in place (so the pin keeps
//! pointing at it) with the class the window really has, and without one a `brainfog.desktop`
//! is laid. Plain std, so it also builds where there is no launcher; the shell calls it on Linux only.

use std::path::{Path, PathBuf};

use crate::atomic::write_atomic;
use crate::error::{io, Result};

/// The file laid when there is no old one.
pub const NEUE_DATEI: &str = "brainfog.desktop";
/// Files of the old name are rewritten, not removed: a pin refers to the file.
const ALT_VORSILBE: &str = "lernplattform";
const SYMBOL_STANDARD: &str = "brainfog";

/// What the file says. `klasse` is the window class (`StartupWMClass`), `symbol` the icon name or path.
fn desktop_text(exec: &Path, klasse: &str, symbol: &str) -> String {
    format!(
        "[Desktop Entry]\nType=Application\nName=Brainfog\nComment=Lernplattform\nExec=\"{}\" %U\nIcon={symbol}\nStartupWMClass={klasse}\nCategories=Education;\nTerminal=false\n",
        exec.display()
    )
}

/// Characters a quoted `Exec` argument would need escaped; a path with one is left alone.
fn sicher(exec: &Path) -> bool {
    exec.to_str()
        .is_some_and(|s| !s.contains(['"', '`', '$', '\\', '%', '\n', '\r']))
}

/// The `Icon=` line of an existing file, so a rewrite keeps the icon the launcher installed.
fn symbol_aus(text: &str) -> Option<&str> {
    text.lines()
        .find_map(|z| z.strip_prefix("Icon="))
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn schreibe_wenn_anders(pfad: &Path, neu: &str) -> Result<bool> {
    if std::fs::read_to_string(pfad).is_ok_and(|alt| alt == neu) {
        return Ok(false);
    }
    write_atomic(pfad, neu.as_bytes())?;
    Ok(true)
}

/// Brings the launcher entries in `ordner` (`~/.local/share/applications`) in line with the
/// running `exec` (the AppImage) and its window class. Returns the files it wrote; nothing
/// changes when they are already right, so the start can call it every time.
pub fn aktualisiere(ordner: &Path, exec: &Path, klasse: &str) -> Result<Vec<PathBuf>> {
    if !sicher(exec) || klasse.is_empty() || klasse.contains(['\n', '\r']) {
        return Ok(vec![]);
    }
    std::fs::create_dir_all(ordner).map_err(io(ordner))?;
    let mut alte: Vec<PathBuf> = std::fs::read_dir(ordner)
        .map_err(io(ordner))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
                n.to_lowercase().starts_with(ALT_VORSILBE) && n.ends_with(".desktop")
            })
        })
        .collect();
    alte.sort();
    let mut geschrieben = vec![];
    for pfad in &alte {
        let alt = std::fs::read_to_string(pfad).unwrap_or_default();
        let neu = desktop_text(exec, klasse, symbol_aus(&alt).unwrap_or(SYMBOL_STANDARD));
        if schreibe_wenn_anders(pfad, &neu)? {
            geschrieben.push(pfad.clone());
        }
    }
    if alte.is_empty() {
        let pfad = ordner.join(NEUE_DATEI);
        let alt = std::fs::read_to_string(&pfad).unwrap_or_default();
        let neu = desktop_text(exec, klasse, symbol_aus(&alt).unwrap_or(SYMBOL_STANDARD));
        if schreibe_wenn_anders(&pfad, &neu)? {
            geschrieben.push(pfad);
        }
    }
    Ok(geschrieben)
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &str = "/home/x/Programme/Brainfog.AppImage";

    #[test]
    fn an_old_entry_is_rewritten_in_place_with_the_right_class_and_keeps_its_icon() {
        let d = tempfile::tempdir().unwrap();
        let alt = d.path().join("lernplattform.desktop");
        std::fs::write(
            &alt,
            "[Desktop Entry]\nName=Lernplattform\nExec=/alt/Lernplattform.AppImage\nIcon=/alt/icon.png\nStartupWMClass=Lernplattform\n",
        )
        .unwrap();
        let fremd = d.path().join("firefox.desktop");
        std::fs::write(&fremd, "[Desktop Entry]\nName=Firefox\n").unwrap();

        let g = aktualisiere(d.path(), Path::new(APP), "lern-app").unwrap();
        assert_eq!(g, vec![alt.clone()]);
        let text = std::fs::read_to_string(&alt).unwrap();
        assert!(text.contains("Exec=\"/home/x/Programme/Brainfog.AppImage\" %U"));
        assert!(text.contains("StartupWMClass=lern-app"));
        assert!(text.contains("Icon=/alt/icon.png"));
        assert!(text.contains("Name=Brainfog"));
        // No second entry beside it, and a foreign file stays as it was.
        assert!(!d.path().join(NEUE_DATEI).exists());
        assert_eq!(
            std::fs::read_to_string(&fremd).unwrap(),
            "[Desktop Entry]\nName=Firefox\n"
        );
    }

    #[test]
    fn without_an_old_entry_brainfog_desktop_is_laid_and_a_second_call_changes_nothing() {
        let d = tempfile::tempdir().unwrap();
        let g = aktualisiere(d.path(), Path::new(APP), "lern-app").unwrap();
        assert_eq!(g, vec![d.path().join(NEUE_DATEI)]);
        let text = std::fs::read_to_string(d.path().join(NEUE_DATEI)).unwrap();
        assert!(text.contains("StartupWMClass=lern-app") && text.contains("Icon=brainfog"));
        assert!(aktualisiere(d.path(), Path::new(APP), "lern-app")
            .unwrap()
            .is_empty());
        // The app moved: the entry follows it.
        let g = aktualisiere(d.path(), Path::new("/neu/B.AppImage"), "lern-app").unwrap();
        assert_eq!(g.len(), 1);
        assert!(std::fs::read_to_string(&g[0])
            .unwrap()
            .contains("/neu/B.AppImage"));
    }

    #[test]
    fn a_path_that_needs_escaping_touches_nothing() {
        let d = tempfile::tempdir().unwrap();
        for p in ["/a/\"b\".AppImage", "/a/$b.AppImage", "/a/%b.AppImage"] {
            assert!(aktualisiere(d.path(), Path::new(p), "lern-app")
                .unwrap()
                .is_empty());
        }
        assert!(aktualisiere(d.path(), Path::new(APP), "")
            .unwrap()
            .is_empty());
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 0);
    }
}
