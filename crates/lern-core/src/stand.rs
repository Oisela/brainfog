//! Results that several calls of one start share, kept in memory for as long as nothing they
//! read has changed (PA12).
//!
//! The home screen asks for the round of cards, the weak topics, the importance of the topics and
//! more, and each of them replays the same logs and walks the same objects. This module keeps
//! such a result under a key and the learning day. Only this process holds it: nothing is stored
//! in the vault (FORMAT.md, rule 7), and the result is what a fresh computation gives.
//!
//! Valid means: the same vault, the same learning day, and the same stamp of every file of the
//! vault (path, length, modification time, on Unix inode and change time). The stamp is taken
//! before the computation, so a change during it leaves a stamp that the next call no longer
//! shows. As in `log` and `objekte::lesepuffer`, a file younger than [`UNSICHER`] proves nothing
//! against a coarse clock (FAT 2 s): then nothing is kept, and the next call computes again.
//! `.lern/` (device name, local settings) is not part of the stamp: nothing kept here may read
//! from it, or a change there would show only on the next day.
//! Whatever depends on the time of day, not only on the day (the learning time of an open
//! session), does not belong in here.

use std::any::Any;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, SystemTime};

use chrono::NaiveDate;

use crate::error::Result;
use crate::Vault;

/// Longer than the coarsest file system clock in use, see above.
const UNSICHER: Duration = Duration::from_secs(3);
/// Few results per start; a handful of vaults at most. Old entries are only memory.
const MAX_EINTRAEGE: usize = 64;
/// Not part of the stamp: nothing that results are computed from, and big or busy.
const OHNE: &[&str] = &[".git", ".lern", "anhang"];

type Schluessel = (PathBuf, String, NaiveDate);

struct Eintrag {
    stempel: u64,
    wert: Arc<dyn Any + Send + Sync>,
}

fn speicher() -> &'static Mutex<HashMap<Schluessel, Eintrag>> {
    static SPEICHER: OnceLock<Mutex<HashMap<Schluessel, Eintrag>>> = OnceLock::new();
    SPEICHER.get_or_init(Mutex::default)
}

/// The result of `rechne` for `name` on `heute`, the one kept from an earlier call if nothing
/// changed since. `name` must say everything else the result depends on (a flag, for example).
pub(crate) fn gemerkt<T>(
    vault: &Vault,
    name: &str,
    heute: NaiveDate,
    rechne: impl FnOnce() -> Result<T>,
) -> Result<Arc<T>>
where
    T: Any + Send + Sync,
{
    gemerkt_um(vault, name, heute, jetzt(), rechne)
}

/// Now. Tests set a later time: files written in a test are always younger than [`UNSICHER`].
fn jetzt() -> SystemTime {
    #[cfg(test)]
    if let Some(t) = tests::UHR.with(std::cell::Cell::get) {
        return t;
    }
    SystemTime::now()
}

/// [`gemerkt`] with `jetzt` given: tests pass a later time to make the stamps trustworthy.
pub(crate) fn gemerkt_um<T>(
    vault: &Vault,
    name: &str,
    heute: NaiveDate,
    jetzt: SystemTime,
    rechne: impl FnOnce() -> Result<T>,
) -> Result<Arc<T>>
where
    T: Any + Send + Sync,
{
    let key = (vault.root().to_path_buf(), name.to_string(), heute);
    let lock = || speicher().lock().unwrap_or_else(PoisonError::into_inner);
    // A vault that cannot be walked is not worth a cache: computing reports the error itself.
    let Some(stempel) = stempel(vault.root(), jetzt) else {
        lock().remove(&key);
        return rechne().map(Arc::new);
    };
    if let Some(e) = lock().get(&key) {
        if e.stempel == stempel {
            if let Ok(wert) = Arc::clone(&e.wert).downcast::<T>() {
                return Ok(wert);
            }
        }
    }
    let wert = Arc::new(rechne()?);
    let mut s = lock();
    if s.len() >= MAX_EINTRAEGE {
        s.clear();
    }
    s.insert(
        key,
        Eintrag {
            stempel,
            wert: Arc::clone(&wert) as Arc<dyn Any + Send + Sync>,
        },
    );
    Ok(wert)
}

/// One number for the state of every file below `root`; `None` if a file is too young to be
/// told from a later change by its time, or if the walk fails.
pub(crate) fn stempel(root: &Path, jetzt: SystemTime) -> Option<u64> {
    let mut h = DefaultHasher::new();
    let mut besucht = std::collections::HashSet::new();
    if let Ok(kanon) = std::fs::canonicalize(root) {
        besucht.insert(kanon);
    }
    let mut offen = vec![root.to_path_buf()];
    while let Some(dir) = offen.pop() {
        let mut eintraege: Vec<_> = std::fs::read_dir(&dir)
            .ok()?
            .collect::<std::io::Result<_>>()
            .ok()?;
        // The listing order is the file system's: the number must not depend on it.
        eintraege.sort_by_key(|e| e.file_name());
        for e in eintraege {
            let name = e.file_name();
            if name.to_string_lossy().starts_with('.')
                || (dir == root && OHNE.iter().any(|o| name == *o))
            {
                continue;
            }
            let art = e.file_type().ok()?;
            let pfad = e.path();
            // A link says nothing about its target; follow it like the listings do.
            if art.is_dir() || (art.is_symlink() && pfad.is_dir()) {
                pfad.hash(&mut h);
                let Ok(kanon) = std::fs::canonicalize(&pfad) else {
                    return None;
                };
                if besucht.insert(kanon) {
                    offen.push(pfad);
                }
                continue;
            }
            let m = std::fs::metadata(&pfad).ok()?;
            pfad.hash(&mut h);
            m.len().hash(&mut h);
            let geaendert = m.modified().ok()?;
            let mut zuletzt = geaendert;
            geaendert.hash(&mut h);
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                (m.dev(), m.ino(), m.ctime(), m.ctime_nsec()).hash(&mut h);
                let secs = u64::try_from(m.ctime()).ok()?;
                let ctime = SystemTime::UNIX_EPOCH
                    + Duration::new(secs, u32::try_from(m.ctime_nsec()).ok()?);
                zuletzt = zuletzt.max(ctime);
            }
            if zuletzt + UNSICHER > jetzt {
                return None;
            }
        }
    }
    Some(h.finish())
}

#[cfg(test)]
mod tests;
