//! A cheap fingerprint of the vault's files, so a caller can tell "nothing changed since last
//! time" without recomputing what it would compute from them (TE3: the bridge keeps answers of
//! `lernstand`, `wiederholen` and `heute` in memory per stand).
//!
//! Delegates to [`crate::stand::stempel`]: only metadata is read (path, size, modification time,
//! and on Unix device/inode/ctime), never a file. Hidden entries (`.git`, `.lern`) and `anhang/`
//! are left out; files younger than the coarse-clock window return `None` so fast writes never
//! poison a cache. Nothing is stored: the number means something only within one process.

use std::time::SystemTime;

use crate::Vault;

/// A number that changes whenever a file below the vault root is added, removed, resized or
/// written again; `None` if the walk fails or a file is too young to trust against a coarse clock.
pub fn vault_stand(vault: &Vault) -> Option<u64> {
    vault_stand_um(vault, SystemTime::now())
}

/// [`vault_stand`] with `jetzt` given, so tests can pass a later clock to trust fresh files.
pub fn vault_stand_um(vault: &Vault, jetzt: SystemTime) -> Option<u64> {
    crate::stand::stempel(vault.root(), jetzt)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    fn spaeter() -> SystemTime {
        SystemTime::now() + Duration::from_secs(60)
    }

    #[test]
    fn the_stand_changes_with_a_new_a_rewritten_or_a_removed_file_and_not_without() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let t = spaeter();
        let a = vault_stand_um(&v, t).unwrap();
        assert_eq!(a, vault_stand_um(&v, t).unwrap());
        let datei = d.path().join("sitzungen").join("pc-2026-12.jsonl");
        std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
        std::fs::write(&datei, "{\"a\":1}\n").unwrap();
        let b = vault_stand_um(&v, t).unwrap();
        assert_ne!(a, b);
        // Same size, later write: only the time differs.
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(&datei, "{\"a\":2}\n").unwrap();
        let c = vault_stand_um(&v, t).unwrap();
        assert_ne!(b, c);
        std::fs::remove_file(&datei).unwrap();
        assert_ne!(c, vault_stand_um(&v, t).unwrap());
        // Hidden folders are not part of it.
        let e = vault_stand_um(&v, t).unwrap();
        std::fs::create_dir_all(d.path().join(".lern")).unwrap();
        std::fs::write(d.path().join(".lern").join("x"), "1").unwrap();
        assert_eq!(e, vault_stand_um(&v, t).unwrap());
    }

    #[test]
    fn fast_writes_return_none_until_past_unsicher() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let datei = d.path().join("sitzungen").join("pc-2026-12.jsonl");
        std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
        std::fs::write(&datei, "{\"a\":1}\n").unwrap();
        // Immediately after a write, the file is younger than UNSICHER: never cached.
        assert_eq!(vault_stand(&v), None);
        // A second fast write of the same size stays uncacheable too.
        std::fs::write(&datei, "{\"a\":2}\n").unwrap();
        assert_eq!(vault_stand(&v), None);
        // Once past the coarse-clock window, the stamp is trusted.
        assert!(vault_stand_um(&v, spaeter()).is_some());
    }

    #[cfg(unix)]
    #[test]
    fn atomic_replace_of_same_size_changes_stand_via_inode() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let ordner = d.path().join("sitzungen");
        std::fs::create_dir_all(&ordner).unwrap();
        let datei = ordner.join("pc-2026-12.jsonl");
        let neu = ordner.join(".tmp-replace");
        std::fs::write(&datei, "{\"a\":1}\n").unwrap();
        let t = spaeter();
        let vorher = vault_stand_um(&v, t).unwrap();
        // Atomic replace with the exact same byte length, no sleep: inode changes.
        std::fs::write(&neu, "{\"a\":2}\n").unwrap();
        std::fs::rename(&neu, &datei).unwrap();
        let nachher = vault_stand_um(&v, t).unwrap();
        assert_ne!(vorher, nachher);
    }
}
