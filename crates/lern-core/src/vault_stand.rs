//! A cheap fingerprint of the vault's files, so a caller can tell "nothing changed since last
//! time" without recomputing what it would compute from them (TE3: the bridge keeps answers of
//! `lernstand`, `wiederholen` and `heute` in memory per stand).
//!
//! Only metadata is read (path, size, modification time in nanoseconds), never a file, so it
//! costs a directory walk, not the calculation behind an answer. Hidden entries (`.git`,
//! `.lern`) are left out like in the search index; the logs the answers come from lie in
//! ordinary folders. Nothing is stored: the number means something only within one process.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::Path;

use crate::{Result, Vault};

/// A number that changes whenever a file below the vault root is added, removed, resized or
/// written again.
pub fn vault_stand(vault: &Vault) -> Result<u64> {
    let mut h = DefaultHasher::new();
    // Sorted per folder, so the walk order of the file system cannot change the number.
    laufe(vault.root(), &mut h)?;
    Ok(h.finish())
}

fn laufe(dir: &Path, h: &mut DefaultHasher) -> Result<()> {
    let Ok(eintraege) = std::fs::read_dir(dir) else {
        // A folder that vanishes or is off limits while we walk counts as empty (sync tools move
        // things around); the next walk sees it again.
        return Ok(());
    };
    let mut liste: Vec<_> = eintraege.flatten().collect();
    liste.sort_by_key(|e| e.file_name());
    for e in liste {
        let name = e.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let Ok(art) = e.file_type() else { continue };
        if art.is_dir() {
            name.hash(h);
            laufe(&e.path(), h)?;
        } else if art.is_file() {
            let Ok(m) = e.metadata() else { continue };
            let ns = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos());
            (&name, m.len(), ns).hash(h);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_stand_changes_with_a_new_a_rewritten_or_a_removed_file_and_not_without() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let a = vault_stand(&v).unwrap();
        assert_eq!(a, vault_stand(&v).unwrap());
        let datei = d.path().join("sitzungen").join("pc-2026-12.jsonl");
        std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
        std::fs::write(&datei, "{\"a\":1}\n").unwrap();
        let b = vault_stand(&v).unwrap();
        assert_ne!(a, b);
        // Same size, later write: only the time differs.
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(&datei, "{\"a\":2}\n").unwrap();
        let c = vault_stand(&v).unwrap();
        assert_ne!(b, c);
        std::fs::remove_file(&datei).unwrap();
        assert_ne!(c, vault_stand(&v).unwrap());
        // Hidden folders are not part of it.
        let e = vault_stand(&v).unwrap();
        std::fs::create_dir_all(d.path().join(".lern")).unwrap();
        std::fs::write(d.path().join(".lern").join("x"), "1").unwrap();
        assert_eq!(e, vault_stand(&v).unwrap());
    }
}
