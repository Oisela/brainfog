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
    let _ = (|| -> std::io::Result<()> {
        if let Some(d) = p.parent() {
            fs::create_dir_all(d)?;
        }
        if fs::metadata(&p).is_ok_and(|m| m.len() > MAX_BYTES) {
            let alt = fs::read_to_string(&p).unwrap_or_default();
            let zeilen: Vec<&str> = alt.lines().collect();
            let rest = zeilen[zeilen.len() / 2..].join("\n") + "\n";
            atomic::write_atomic(&p, rest.as_bytes()).map_err(std::io::Error::other)?;
        }
        let mut f = OpenOptions::new().create(true).append(true).open(&p)?;
        writeln!(f, "{zeile}")
    })();
}

/// The newest `n` lines, oldest first; none if there is no file.
pub fn letzte(vault: &Vault, n: usize) -> Vec<String> {
    let text = fs::read_to_string(pfad(vault)).unwrap_or_default();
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
}
