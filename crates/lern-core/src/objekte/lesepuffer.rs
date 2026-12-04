//! Parsed files in memory, so that a read of the vault does not open every file again.
//!
//! One opening of "Wiederholen" walks the vault seven times (nodes, lessons, cards, subjects, each
//! on its own), and the time goes into opening 600 small files, not into computing anything. Only
//! the text of a file is kept here, never anything derived from the logs, and only in this
//! process: the FSRS state and the stages are still computed on every read (FORMAT.md, rule 7).
//!
//! A file counts as unchanged if length and modification time are what they were. The listing of
//! a folder delivers both without opening anything. Clocks are coarse (Windows about 15 ms, FAT
//! 2 s), so a second write of the same length could carry the same time: like git with its "racy"
//! files, a file changed just before it was read is therefore not trusted and read again.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, SystemTime};

use crate::error::Result;
use crate::frontmatter::{self, Document};

/// Longer than the coarsest file system clock in use, see above.
const UNSICHER: Duration = Duration::from_secs(3);
/// A vault is far smaller. Old entries do no harm, they are only memory.
const MAX_EINTRAEGE: usize = 50_000;

/// What the listing of a folder says about a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Stempel {
    pub laenge: u64,
    pub geaendert: SystemTime,
}

struct Eintrag {
    stempel: Stempel,
    doc: Arc<Document>,
}

fn puffer() -> &'static Mutex<HashMap<PathBuf, Eintrag>> {
    static PUFFER: OnceLock<Mutex<HashMap<PathBuf, Eintrag>>> = OnceLock::new();
    PUFFER.get_or_init(Mutex::default)
}

/// Whether a file read at `gelesen` can be told from any later change by its time.
fn verlaesslich(s: Stempel, gelesen: SystemTime) -> bool {
    s.geaendert + UNSICHER <= gelesen
}

/// The parsed file. `stempel` comes from the listing, taken before this read: a change in between
/// leaves a stamp that the next listing no longer shows. Without a stamp (a symbolic link, whose
/// entry says nothing about its target) the file is simply read. Failures are not kept, so a file
/// that cannot be read is reported every time.
pub(super) fn lies(path: &Path, stempel: Option<Stempel>) -> Result<Arc<Document>> {
    let Some(s) = stempel else {
        return frontmatter::read(path).map(Arc::new);
    };
    let puffer = puffer();
    let lock = |p: &'static Mutex<_>| p.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(e) = lock(puffer).get(path) {
        if e.stempel == s {
            return Ok(Arc::clone(&e.doc));
        }
    }
    let gelesen = SystemTime::now();
    let doc = Arc::new(frontmatter::read(path)?);
    let mut p = lock(puffer);
    if verlaesslich(s, gelesen) {
        if p.len() >= MAX_EINTRAEGE {
            p.clear();
        }
        let eintrag = Eintrag {
            stempel: s,
            doc: Arc::clone(&doc),
        };
        p.insert(path.to_path_buf(), eintrag);
    } else {
        p.remove(path);
    }
    Ok(doc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self, File, FileTimes};

    fn datei(pfad: &Path, text: &str, geaendert: SystemTime) -> Stempel {
        fs::write(pfad, text).unwrap();
        let f = File::options().write(true).open(pfad).unwrap();
        f.set_times(FileTimes::new().set_modified(geaendert))
            .unwrap();
        let m = fs::metadata(pfad).unwrap();
        Stempel {
            laenge: m.len(),
            geaendert: m.modified().unwrap(),
        }
    }

    fn titel(pfad: &Path, s: Stempel) -> String {
        lies(pfad, Some(s))
            .unwrap()
            .get_str("titel")
            .unwrap()
            .to_string()
    }

    #[test]
    fn an_old_file_is_read_once_and_a_change_shows_at_once() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        let alt = SystemTime::now() - Duration::from_secs(3600);
        let s = datei(&p, "---\ntitel: eins\n---\n", alt);
        assert_eq!(titel(&p, s), "eins");
        let erster = lies(&p, Some(s)).unwrap();
        assert!(Arc::ptr_eq(&erster, &lies(&p, Some(s)).unwrap()));

        // Same length, later time.
        let s2 = datei(&p, "---\ntitel: zwei\n---\n", alt + Duration::from_secs(1));
        assert_eq!(titel(&p, s2), "zwei");
        // Same length, an older time, as a restored backup has it.
        let s3 = datei(&p, "---\ntitel: drei\n---\n", alt - Duration::from_secs(60));
        assert_eq!(titel(&p, s3), "drei");
    }

    #[test]
    fn a_file_just_written_is_not_trusted() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        let jetzt = SystemTime::now();
        let s = datei(&p, "---\ntitel: eins\n---\n", jetzt);
        assert_eq!(titel(&p, s), "eins");
        // Same length, and the clock did not move: the stamp cannot tell these two apart.
        let s2 = datei(&p, "---\ntitel: zwei\n---\n", jetzt);
        assert_eq!(s, s2);
        assert_eq!(titel(&p, s2), "zwei");
    }

    #[test]
    fn a_broken_file_stays_an_error_and_a_gone_file_too() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        let alt = SystemTime::now() - Duration::from_secs(3600);
        let s = datei(&p, "---\ntitel: offen\n", alt);
        assert!(lies(&p, Some(s)).is_err());
        assert!(lies(&p, Some(s)).is_err());
        fs::remove_file(&p).unwrap();
        assert!(lies(&p, None).is_err());
    }
}
