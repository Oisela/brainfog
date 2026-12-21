//! The app's own log: measurements (TW1, SY1) and failures that must not stop anything, as text
//! lines in `.lern/app.log`. A release build has no console (Windows), so `eprintln` was lost; this
//! file stays on the device, the page "Einblick" shows its end, and it can be sent as it is.
//! Never synced (`.lern/`), never in a vault log: it is about this device, not the learning.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use crate::{atomic, Vault};

pub const DATEI: &str = "app.log";
/// Past this the older half goes; a measurement per turn stays far below in a day.
const MAX_BYTES: u64 = 256 * 1024;

pub fn pfad(vault: &Vault) -> PathBuf {
    vault.root().join(crate::vault::LOCAL_DIR).join(DATEI)
}

use std::sync::Mutex;

static SCHREIB_SPERRE: Mutex<()> = Mutex::new(());

/// One line `<time> <was>: <text>`, also to stderr for a dev build. Never fails: a full disk must
/// not cost the turn or the sync whose time it notes.
pub fn schreibe(vault: &Vault, was: &str, text: &str) {
    let zeile = format!(
        "{} {was}: {}",
        chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%:z"),
        text.replace(['\r', '\n'], " ")
    );
    eprintln!("{zeile}");
    let p = pfad(vault);
    let _in_proc = SCHREIB_SPERRE.lock().unwrap_or_else(|e| e.into_inner());
    let _ = schreibe_zeile(&p, &zeile);
}

fn schreibe_zeile(p: &std::path::Path, zeile: &str) -> std::io::Result<()> {
    if let Some(d) = p.parent() {
        fs::create_dir_all(d)?;
    }
    let sperr_datei = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(p.with_extension("log.lock"))?;
    let _ = sperr_datei.lock();
    let ergebnis = if fs::metadata(p).is_ok_and(|m| m.len() > MAX_BYTES) {
        match fs::read(p) {
            Ok(bytes) => {
                let alt = String::from_utf8_lossy(&bytes);
                let zeilen: Vec<&str> = alt.lines().collect();
                let mut rest = zeilen[zeilen.len() / 2..].join("\n");
                if !rest.is_empty() {
                    rest.push('\n');
                }
                rest.push_str(zeile);
                rest.push('\n');
                atomic::write_atomic(p, rest.as_bytes()).map_err(std::io::Error::other)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let mut f = OpenOptions::new().create(true).append(true).open(p)?;
                writeln!(f, "{zeile}")?;
                f.flush()?;
                let _ = f.sync_data();
                Ok(())
            }
            Err(e) => Err(e),
        }
    } else {
        let mut f = OpenOptions::new().create(true).append(true).open(p)?;
        writeln!(f, "{zeile}")?;
        f.flush()?;
        let _ = f.sync_data();
        Ok(())
    };
    let _ = sperr_datei.unlock();
    ergebnis
}

/// The newest `n` lines, oldest first; none if there is no file.
pub fn letzte(vault: &Vault, n: usize) -> Vec<String> {
    let Ok(bytes) = fs::read(pfad(vault)) else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&bytes);
    let zeilen: Vec<&str> = text.lines().collect();
    zeilen[zeilen.len().saturating_sub(n)..]
        .iter()
        .map(|z| z.to_string())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_appended_and_the_newest_are_read() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        assert!(letzte(&v, 5).is_empty());
        schreibe(&v, "Abgleich", "drive 12 ms");
        schreibe(&v, "Tutor-Zug", "zwei\nZeilen");
        let l = letzte(&v, 5);
        assert_eq!(l.len(), 2);
        assert!(l[0].ends_with(" Abgleich: drive 12 ms"), "{l:?}");
        assert!(l[1].ends_with(" Tutor-Zug: zwei Zeilen"));
        assert_eq!(letzte(&v, 1), l[1..]);
        // Local to the device: under `.lern/`, which never syncs.
        assert!(pfad(&v).starts_with(d.path().join(".lern")));
    }

    #[test]
    fn a_full_log_drops_its_older_half() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let lang = "x".repeat(1000);
        for i in 0..300 {
            schreibe(&v, "Probe", &format!("{i} {lang}"));
        }
        let groesse = fs::metadata(pfad(&v)).unwrap().len();
        assert!(groesse <= MAX_BYTES + 2_000, "{groesse}");
        assert!(letzte(&v, 1)[0].contains(" Probe: 299 "));
    }

    #[test]
    fn invalid_utf8_does_not_wipe_log_on_rotation() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let p = pfad(&v);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        let mut bytes = Vec::new();
        for i in 0..300 {
            bytes.extend_from_slice(
                format!("2026-12-13T00:00:00+00:00 Alt: {i} {}\n", "x".repeat(1000)).as_bytes(),
            );
        }
        bytes.extend_from_slice(b"2026-12-13T00:00:00+00:00 Kaputt: \xff\xfe\n");
        fs::write(&p, &bytes).unwrap();
        schreibe(&v, "Neu", "bleibt");
        let l = letzte(&v, 5);
        assert!(
            l.len() >= 2,
            "expected kept lines after rotation, got {l:?}"
        );
        assert!(l.last().unwrap().ends_with(" Neu: bleibt"));
    }

    #[cfg(unix)]
    #[test]
    fn read_error_during_rotation_does_not_wipe_log() {
        use std::os::unix::fs::PermissionsExt;

        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let p = pfad(&v);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        let mut bytes = Vec::new();
        for i in 0..300 {
            bytes.extend_from_slice(
                format!("2026-12-16T00:00:00+00:00 Alt: {i} {}\n", "x".repeat(1000)).as_bytes(),
            );
        }
        fs::write(&p, &bytes).unwrap();
        assert!(fs::metadata(&p).unwrap().len() > MAX_BYTES);

        // Remove read permission so metadata succeeds (> MAX_BYTES) while fs::read fails.
        fs::set_permissions(&p, fs::Permissions::from_mode(0o200)).unwrap();
        let err = schreibe_zeile(&p, "2026-12-16T00:00:00+00:00 Neu: darf nicht loeschen");
        schreibe(&v, "Neu", "darf nicht loeschen");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o644)).unwrap();

        assert!(err.is_err(), "expected read error to abort rotation");
        assert_eq!(
            fs::read(&p).unwrap(),
            bytes,
            "existing app.log must not be wiped on read error"
        );
    }

    #[test]
    fn schreibe_persists_every_line_immediately_in_order() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        for schritt in [
            "vorbereiten_start",
            "vorbereiten_ok",
            "wache_start",
            "runde_start",
            "erster_chunk",
        ] {
            schreibe(&v, "Übung vorbereiten", schritt);
            let raw = fs::read_to_string(pfad(&v)).unwrap();
            assert!(
                raw.lines().last().unwrap_or("").ends_with(schritt),
                "expected `{schritt}` flushed immediately, got:\n{raw}"
            );
        }
    }
}
