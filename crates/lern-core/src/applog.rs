//! The app's own log: measurements (TW1, SY1) and failures that must not stop anything, as text
//! lines in `.lern/app.log`. A release build has no console (Windows), so `eprintln` was lost; this
//! file stays on the device, the page "Einblick" shows its end, and it can be sent as it is.
//! Never synced (`.lern/`), never in a vault log: it is about this device, not the learning.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::{atomic, Vault};

pub const DATEI: &str = "app.log";
/// The file never grows past this: the newest lines up to half of it stay, older ones go. A
/// measurement per turn stays far below in a day.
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

fn schreibe_zeile(p: &Path, zeile: &str) -> std::io::Result<()> {
    if let Some(d) = p.parent() {
        fs::create_dir_all(d)?;
    }
    // At most half the cap with its newline, so that it always fits next to the kept lines.
    let zeile = &zeile[..zeile.floor_char_boundary(MAX_BYTES as usize / 2 - 2)];
    let sperr_datei = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(p.with_extension("log.lock"))?;
    let _ = sperr_datei.lock();
    let voll = fs::metadata(p).is_ok_and(|m| m.len() + zeile.len() as u64 + 1 > MAX_BYTES);
    let ergebnis = if voll {
        rotiere(p, zeile)
    } else {
        haenge_an(p, zeile)
    };
    let _ = sperr_datei.unlock();
    ergebnis
}

fn haenge_an(p: &Path, zeile: &str) -> std::io::Result<()> {
    let mut f = OpenOptions::new().create(true).append(true).open(p)?;
    writeln!(f, "{zeile}")?;
    f.flush()?;
    let _ = f.sync_data();
    Ok(())
}

/// Replaces the file by its newest lines and `zeile`; if that fails, the old file stays as it is.
fn rotiere(p: &Path, zeile: &str) -> std::io::Result<()> {
    let alt = match fs::read(p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return haenge_an(p, zeile),
        r => r?,
    };
    let mut neu = neueste(&alt, MAX_BYTES as usize / 2).to_vec();
    // A write cut off by a crash leaves the last line without its end.
    if neu.last().is_some_and(|b| *b != b'\n') {
        neu.push(b'\n');
    }
    neu.extend_from_slice(zeile.as_bytes());
    neu.push(b'\n');
    atomic::write_atomic(p, &neu).map_err(std::io::Error::other)
}

/// The newest whole lines of `bytes` in at most `max` bytes. It cuts only after a newline, which
/// is never part of a multi-byte character in UTF-8.
fn neueste(bytes: &[u8], max: usize) -> &[u8] {
    let Some(ab) = bytes.len().checked_sub(max).filter(|ab| *ab > 0) else {
        return bytes;
    };
    // From one byte earlier: a line that starts exactly at the cut stays.
    match bytes[ab - 1..].iter().position(|b| *b == b'\n') {
        Some(i) => &bytes[ab + i..],
        None => &[],
    }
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
        assert!(groesse <= MAX_BYTES, "{groesse}");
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

    #[test]
    fn neueste_keeps_whole_newest_lines_for_every_cut() {
        let text = "alt\nÜbung: ∫ x² dx = ⅓x³\nGröße 😀\n";
        let grenzen = [0, 4, 4 + "Übung: ∫ x² dx = ⅓x³\n".len(), text.len()];
        for max in 0..=text.len() + 1 {
            let rest = std::str::from_utf8(neueste(text.as_bytes(), max)).unwrap();
            // The longest run of whole lines that fits, wherever the cut lands.
            let start = grenzen.into_iter().find(|g| text.len() - g <= max);
            assert_eq!(rest, &text[start.unwrap()..], "max {max}");
        }
    }

    #[test]
    fn rotation_caps_uneven_lines_and_reads_back_cleanly() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let p = pfad(&v);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        // Many short old lines, few long new ones: half of the lines is not half of the bytes.
        let mut alt = "kurz\n".repeat(1000);
        for i in 0..5 {
            alt.push_str(&format!("lang {i} {}\n", "ü∫😀".repeat(8000)));
        }
        fs::write(&p, &alt).unwrap();
        schreibe(&v, "Neu", "Größe ∫ x² dx");
        let text = String::from_utf8(fs::read(&p).unwrap()).unwrap();
        assert!(text.len() as u64 <= MAX_BYTES, "{}", text.len());
        let l = letzte(&v, 10);
        assert!(l.last().unwrap().ends_with(" Neu: Größe ∫ x² dx"));
        assert!(l[l.len() - 2].starts_with("lang 4 "));
        assert!(l
            .iter()
            .all(|z| alt.lines().any(|a| a == z) || z.contains(" Neu: ")));
    }

    #[test]
    fn a_huge_line_is_cut_at_a_char_and_keeps_the_cap() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        for i in 0..4 {
            schreibe(&v, "Riesig", &format!("{i}{}", "∫😀".repeat(100_000)));
            schreibe(&v, "Danach", &format!("{i} ü"));
            let text = String::from_utf8(fs::read(pfad(&v)).unwrap()).unwrap();
            assert!(text.len() as u64 <= MAX_BYTES, "{}", text.len());
            let l = letzte(&v, 2);
            assert!(l[0].contains(&format!(" Riesig: {i}∫😀")));
            assert!(l[1].ends_with(&format!(" Danach: {i} ü")));
        }
    }

    #[test]
    fn parallel_writers_lose_no_line_across_a_rotation() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join(DATEI);
        let alt = "alt ü\n".repeat(MAX_BYTES as usize / "alt ü\n".len());
        fs::write(&p, &alt).unwrap();
        // Straight to `schreibe_zeile`: only the file lock guards, as between two processes.
        std::thread::scope(|s| {
            for t in 0..8 {
                let p = &p;
                s.spawn(move || {
                    for i in 0..20 {
                        schreibe_zeile(p, &format!("faden {t} zeile {i} ∫")).unwrap();
                    }
                });
            }
        });
        let text = String::from_utf8(fs::read(&p).unwrap()).unwrap();
        assert!(text.len() < alt.len(), "expected a rotation");
        for t in 0..8 {
            let anfang = format!("faden {t} ");
            let ist: Vec<_> = text.lines().filter(|z| z.starts_with(&anfang)).collect();
            let soll: Vec<_> = (0..20).map(|i| format!("faden {t} zeile {i} ∫")).collect();
            assert_eq!(ist, soll);
        }
    }
}
