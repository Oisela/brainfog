use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

use serde_json::Value;

use crate::error::{io, Error, Result};

/// How often to retry the final rename. On Windows a virus scanner or file indexer
/// briefly holding the target open makes the rename fail with "access denied".
const RENAME_RETRIES: u32 = 5;

/// Decides whether a failed rename is worth another try; if so, waits a little first.
/// Shared with `backup`, which renames with the same Windows pitfall.
pub(crate) fn retry_rename(kind: std::io::ErrorKind, attempt: &mut u32) -> bool {
    if *attempt < RENAME_RETRIES && kind == std::io::ErrorKind::PermissionDenied {
        *attempt += 1;
        std::thread::sleep(Duration::from_millis(50 * u64::from(*attempt)));
        true
    } else {
        false
    }
}

/// The kind [`retry_rename`] judges. A file another process opened without delete sharing
/// (a scanner, a sync tool) makes Windows answer "sharing violation" (os error 32), which
/// std leaves uncategorized; it is as passing as "access denied".
pub(crate) fn wiederhol_art(e: &std::io::Error) -> std::io::ErrorKind {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    if cfg!(windows) && e.raw_os_error() == Some(ERROR_SHARING_VIOLATION) {
        std::io::ErrorKind::PermissionDenied
    } else {
        e.kind()
    }
}

/// Runs `f` (a rename) again while it fails with "access denied", see [`retry_rename`].
pub(crate) fn mit_wiederholung<T>(mut f: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut attempt = 0;
    loop {
        match f() {
            Err(e) if retry_rename(wiederhol_art(&e), &mut attempt) => {}
            other => return other,
        }
    }
}

/// `std::fs::rename` that tries again for a moment when Windows says "access denied"
/// because a virus scanner or sync tool briefly holds the file.
pub fn rename(from: &Path, to: &Path) -> Result<()> {
    let r = mit_wiederholung(|| std::fs::rename(from, to)).map_err(io(from));
    crate::datei_cache::ungueltig(from);
    crate::datei_cache::ungueltig(to);
    r
}

/// `std::fs::copy` that tries again for a moment when Windows says "access denied"
/// or "sharing violation" because a scanner or sync tool briefly holds one of the files.
/// Not atomic: a reader can see a half-copied `to`; for files read meanwhile use [`write_atomic`].
pub fn copy(from: &Path, to: &Path) -> Result<u64> {
    let r = mit_wiederholung(|| std::fs::copy(from, to)).map_err(io(from));
    crate::datei_cache::ungueltig(to);
    r
}

/// `std::fs::remove_file` that tries again for a moment when Windows says "access denied"
/// or "sharing violation" because a scanner, indexer or audio player briefly holds the file.
pub fn remove_file(path: &Path) -> Result<()> {
    let r = mit_wiederholung(|| std::fs::remove_file(path)).map_err(io(path));
    crate::datei_cache::ungueltig(path);
    r
}

/// `std::fs::remove_dir` that tries again for a moment when Windows says "access denied"
/// or "sharing violation" because a scanner or sync tool briefly holds the empty folder.
/// A missing folder counts as already removed (`Ok(())`).
pub fn remove_dir(path: &Path) -> Result<()> {
    match mit_wiederholung(|| std::fs::remove_dir(path)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io(path)(e)),
    }
}

/// `std::fs::remove_dir_all` that tries again for a moment when Windows says "access denied"
/// or "sharing violation" because a scanner or sync tool briefly holds a file inside the folder.
pub fn remove_dir_all(path: &Path) -> Result<()> {
    let r = mit_wiederholung(|| std::fs::remove_dir_all(path)).map_err(io(path));
    crate::datei_cache::ungueltig_unter(path);
    r
}

/// Writes `contents` to `path` so that readers see either the old or the new file,
/// never a half-written one (crash, power loss, sync tool reading mid-write).
pub fn write_atomic(path: &Path, contents: &[u8]) -> Result<()> {
    persist(path, contents, false)
}

/// Like [`write_atomic`], but never replaces an existing file: if `path` exists, this fails
/// with an I/O error of kind `AlreadyExists` and the existing file stays untouched.
/// For writers that may only add files (agents writing to `eingang/`), so that even a
/// colliding name can never destroy someone else's file.
pub fn write_atomic_new(path: &Path, contents: &[u8]) -> Result<()> {
    persist(path, contents, true)
}

/// [`write_atomic`] for a JSON file: pretty with a final newline (FORMAT.md, rule 8). Sorted
/// keys are the caller's part (a `BTreeMap` or a struct in key order).
pub(crate) fn write_json(path: &Path, value: &impl serde::Serialize) -> Result<()> {
    let mut text = serde_json::to_string_pretty(value)?;
    text.push('\n');
    write_atomic(path, text.as_bytes())
}

/// The object in a settings file [`write_json`] wrote; missing or unreadable (e.g. conflict
/// markers after a sync) is empty, so a broken setting never blocks anything.
pub(crate) fn read_json_object(path: &Path) -> BTreeMap<String, Value> {
    read_json_object_to_change(path).unwrap_or_default()
}

/// [`read_json_object`] for a setter that writes the object back: only a missing file or one
/// that is no JSON object (also invalid UTF-8) is empty. Any other I/O error (no rights, a
/// scanner holding the file) is an error, or writing back would drop the other keys.
pub(crate) fn read_json_object_to_change(path: &Path) -> Result<BTreeMap<String, Value>> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(io(path)(e)),
    };
    Ok(match serde_json::from_slice::<Value>(&bytes) {
        Ok(Value::Object(map)) => map.into_iter().collect(),
        _ => BTreeMap::new(),
    })
}

fn persist(path: &Path, contents: &[u8], no_clobber: bool) -> Result<()> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir).map_err(io(dir))?;

    // The temp file must live in the same directory: a rename across file systems is not atomic.
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io(dir))?;
    tmp.write_all(contents).map_err(io(tmp.path()))?;
    tmp.as_file().sync_all().map_err(io(tmp.path()))?;

    let mut attempt = 0;
    loop {
        // `persist_noclobber` checks and renames in one step (link or RENAME_NOREPLACE,
        // MoveFileEx without REPLACE_EXISTING), so there is no window for a race.
        let result = if no_clobber {
            tmp.persist_noclobber(path)
        } else {
            tmp.persist(path)
        };
        match result {
            Ok(_) => {
                // On POSIX, rename durability requires syncing the parent directory; best-effort
                // because some virtual filesystems reject fsync on directories.
                #[cfg(unix)]
                if let Ok(d) = std::fs::File::open(dir) {
                    let _ = d.sync_all();
                }
                crate::datei_cache::ungueltig(path);
                return Ok(());
            }
            Err(e) if retry_rename(wiederhol_art(&e.error), &mut attempt) => {
                tmp = e.file;
            }
            Err(e) => {
                return Err(Error::Io {
                    path: path.to_path_buf(),
                    source: e.error,
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_retries_only_access_denied_and_gives_up() {
        use std::io::{Error as IoError, ErrorKind};
        let mut calls = 0;
        let r = mit_wiederholung(|| {
            calls += 1;
            if calls < 3 {
                Err(IoError::from(ErrorKind::PermissionDenied))
            } else {
                Ok(calls)
            }
        });
        assert_eq!(r.unwrap(), 3);

        let mut calls = 0;
        let r: std::io::Result<()> = mit_wiederholung(|| {
            calls += 1;
            Err(IoError::from(ErrorKind::PermissionDenied))
        });
        assert_eq!(r.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(calls, RENAME_RETRIES + 1);

        let mut calls = 0;
        let r: std::io::Result<()> = mit_wiederholung(|| {
            calls += 1;
            Err(IoError::from(ErrorKind::NotFound))
        });
        assert_eq!(r.unwrap_err().kind(), ErrorKind::NotFound);
        assert_eq!(calls, 1);
    }

    #[test]
    fn rename_moves_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let (alt, neu) = (dir.path().join("a.md"), dir.path().join("b.md"));
        std::fs::write(&alt, b"x").unwrap();
        rename(&alt, &neu).unwrap();
        assert!(!alt.exists());
        assert_eq!(std::fs::read(&neu).unwrap(), b"x");
        assert!(matches!(rename(&alt, &neu), Err(Error::Io { .. })));
    }

    #[test]
    fn rename_moves_a_directory() {
        let dir = tempfile::tempdir().unwrap();
        let (alt, neu) = (dir.path().join(".neu-a"), dir.path().join("a"));
        std::fs::create_dir(&alt).unwrap();
        std::fs::write(alt.join("applet.js"), b"ok").unwrap();
        rename(&alt, &neu).unwrap();
        assert!(!alt.exists());
        assert_eq!(std::fs::read(neu.join("applet.js")).unwrap(), b"ok");
    }

    /// A file held open without sharing (like a scanner does) blocks the rename on Windows
    /// until it is closed; the retries wait that out.
    #[cfg(windows)]
    #[test]
    fn rename_waits_for_a_briefly_locked_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let (alt, neu) = (dir.path().join("a.md"), dir.path().join("b.md"));
        std::fs::write(&alt, b"x").unwrap();
        let gesperrt = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&alt)
            .unwrap();
        let err = std::fs::rename(&alt, &neu).unwrap_err();
        assert_eq!(
            wiederhol_art(&err),
            std::io::ErrorKind::PermissionDenied,
            "{err}"
        );
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(gesperrt);
        });
        rename(&alt, &neu).unwrap();
        frei.join().unwrap();
        assert_eq!(std::fs::read(&neu).unwrap(), b"x");
    }

    #[test]
    fn copy_copies_invalidates_cache_and_reports_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let (von, nach) = (dir.path().join("a.md"), dir.path().join("b.md"));
        std::fs::write(&von, b"neu").unwrap();
        std::fs::write(&nach, b"alter inhalt").unwrap();
        crate::datei_cache::lies_bytes_pfad(&nach).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&nach));

        assert_eq!(copy(&von, &nach).unwrap(), 3);
        assert!(!crate::datei_cache::global_enthaelt(&nach));
        assert_eq!(std::fs::read(&von).unwrap(), b"neu");
        assert_eq!(std::fs::read(&nach).unwrap(), b"neu");

        let fehlt = dir.path().join("fehlt.md");
        match copy(&fehlt, &nach).unwrap_err() {
            Error::Io { path, source } => {
                assert_eq!(path, fehlt);
                assert_eq!(source.kind(), std::io::ErrorKind::NotFound);
            }
            other => panic!("unexpected error: {other}"),
        }
        assert_eq!(std::fs::read(&nach).unwrap(), b"neu");
    }

    /// A source held open without sharing (scanner, sync tool) blocks the copy on Windows
    /// until it is closed; the retries wait that out.
    #[cfg(windows)]
    #[test]
    fn copy_waits_for_a_briefly_locked_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let (von, nach) = (dir.path().join("a.md"), dir.path().join("b.md"));
        std::fs::write(&von, b"x").unwrap();
        let gesperrt = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&von)
            .unwrap();
        let err = std::fs::copy(&von, &nach).unwrap_err();
        assert_eq!(
            wiederhol_art(&err),
            std::io::ErrorKind::PermissionDenied,
            "{err}"
        );
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(gesperrt);
        });
        copy(&von, &nach).unwrap();
        frei.join().unwrap();
        assert_eq!(std::fs::read(&nach).unwrap(), b"x");
    }

    #[test]
    fn remove_file_deletes_invalidates_cache_and_reports_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.md");
        std::fs::write(&p, b"inhalt").unwrap();
        assert_eq!(crate::datei_cache::lies_bytes_pfad(&p).unwrap(), b"inhalt");
        assert!(crate::datei_cache::global_enthaelt(&p));

        remove_file(&p).unwrap();
        assert!(!p.exists());
        assert!(!crate::datei_cache::global_enthaelt(&p));

        let err = remove_file(&p).unwrap_err();
        match err {
            Error::Io { source, .. } => {
                assert_eq!(source.kind(), std::io::ErrorKind::NotFound);
            }
            other => panic!("unexpected error: {other}"),
        }
    }

    /// A file held open without sharing (scanner, indexer, audio player) blocks deletion on
    /// Windows until it is closed; the retries wait that out.
    #[cfg(windows)]
    #[test]
    fn remove_file_waits_for_a_briefly_locked_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("ton.flac");
        std::fs::write(&p, b"fLaC").unwrap();
        let gesperrt = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&p)
            .unwrap();
        let err = std::fs::remove_file(&p).unwrap_err();
        assert_eq!(
            wiederhol_art(&err),
            std::io::ErrorKind::PermissionDenied,
            "{err}"
        );
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(gesperrt);
        });
        remove_file(&p).unwrap();
        frei.join().unwrap();
        assert!(!p.exists());
    }

    #[test]
    fn remove_dir_all_deletes_tree_invalidates_cache_and_reports_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let ordner = dir.path().join(".neu-test");
        let unter = ordner.join("verlauf");
        let datei = unter.join("tafel.md");
        std::fs::create_dir_all(&unter).unwrap();
        std::fs::write(&datei, b"inhalt").unwrap();
        assert_eq!(
            crate::datei_cache::lies_bytes_pfad(&datei).unwrap(),
            b"inhalt"
        );
        assert!(crate::datei_cache::global_enthaelt(&datei));

        remove_dir_all(&ordner).unwrap();
        assert!(!ordner.exists());
        assert!(!crate::datei_cache::global_enthaelt(&datei));

        let err = remove_dir_all(&ordner).unwrap_err();
        match err {
            Error::Io { source, .. } => {
                assert_eq!(source.kind(), std::io::ErrorKind::NotFound);
            }
            other => panic!("unexpected error: {other}"),
        }
    }

    /// A file inside the directory held open without sharing (scanner, indexer, sync tool) blocks
    /// recursive deletion on Windows until it is closed; the retries wait that out.
    #[cfg(windows)]
    #[test]
    fn remove_dir_all_waits_for_a_briefly_locked_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let ordner = dir.path().join(".neu-gesperrt");
        let datei = ordner.join("brett.md");
        std::fs::create_dir(&ordner).unwrap();
        std::fs::write(&datei, b"inhalt").unwrap();
        let gesperrt = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&datei)
            .unwrap();
        let err = std::fs::remove_dir_all(&ordner).unwrap_err();
        assert_eq!(
            wiederhol_art(&err),
            std::io::ErrorKind::PermissionDenied,
            "{err}"
        );
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(gesperrt);
        });
        remove_dir_all(&ordner).unwrap();
        frei.join().unwrap();
        assert!(!ordner.exists());
    }

    #[test]
    fn remove_dir_deletes_empty_is_idempotent_and_rejects_non_empty() {
        let dir = tempfile::tempdir().unwrap();
        let leer = dir.path().join("leer");
        std::fs::create_dir(&leer).unwrap();

        remove_dir(&leer).unwrap();
        assert!(!leer.exists());

        // Missing directory is treated idempotently as Ok(()).
        remove_dir(&leer).unwrap();

        let voll = dir.path().join("voll");
        std::fs::create_dir(&voll).unwrap();
        let datei = voll.join("a.md");
        std::fs::write(&datei, b"inhalt").unwrap();

        assert!(matches!(remove_dir(&voll), Err(Error::Io { .. })));
        assert!(voll.exists());
        assert!(datei.exists());
    }

    #[test]
    fn json_is_pretty_with_a_final_newline() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.json");
        write_json(&p, &serde_json::json!({"a": 1})).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "{\n  \"a\": 1\n}\n");
        assert_eq!(read_json_object(&p)["a"], 1);

        std::fs::write(&p, "[1]").unwrap();
        assert!(read_json_object(&p).is_empty());
        assert!(read_json_object(&dir.path().join("fehlt.json")).is_empty());
    }

    #[test]
    fn creates_and_replaces() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join("a.md");
        write_atomic(&path, b"eins").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"eins");
        write_atomic(&path, b"zwei").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"zwei");
    }

    #[test]
    fn leaves_no_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        write_atomic(&path, b"x").unwrap();
        let entries: Vec<_> = std::fs::read_dir(dir.path()).unwrap().collect();
        assert_eq!(entries.len(), 1);
    }

    #[test]
    fn new_file_is_created_but_never_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join("a.md");
        write_atomic_new(&path, b"eins").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"eins");
        let err = write_atomic_new(&path, b"zwei").unwrap_err();
        match err {
            Error::Io { source, .. } => {
                assert_eq!(source.kind(), std::io::ErrorKind::AlreadyExists)
            }
            other => panic!("unexpected error: {other}"),
        }
        assert_eq!(std::fs::read(&path).unwrap(), b"eins");
        // the failed attempt must not leave its temp file behind
        let entries: Vec<_> = std::fs::read_dir(path.parent().unwrap()).unwrap().collect();
        assert_eq!(entries.len(), 1);
    }
}
