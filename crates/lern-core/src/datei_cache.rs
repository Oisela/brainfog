//! Bounded in-memory LRU cache for recently opened files and notes (#2439).
//!
//! Pure `std` implementation without extra crates. Entries are keyed by normalized path and
//! validated against file metadata (`len`, `mtime`, and on Unix `ino`) so external edits are
//! caught even before a watcher event arrives, while own writes and file-watcher events also
//! explicitly invalidate entries via [`ungueltig`], [`ungueltig_unter`], and [`leeren`].

use std::collections::HashMap;
use std::fs::Metadata;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::SystemTime;

use crate::error::{io, Result};
use crate::index::strip_verbatim;

/// Default maximum number of cached files.
pub const MAX_EINTRAEGE: usize = 64;
/// Default maximum total memory held by the file cache (32 MiB).
pub const MAX_BYTES: usize = 32 * 1024 * 1024;
/// Single files larger than this (8 MiB) are read directly so large PDFs do not evict notes.
pub const MAX_DATEI_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DateiStempel {
    len: u64,
    mtime: SystemTime,
    #[cfg(unix)]
    ino: u64,
}

impl DateiStempel {
    fn aus(meta: &Metadata) -> Option<Self> {
        let mtime = meta.modified().ok()?;
        #[cfg(unix)]
        let ino = {
            use std::os::unix::fs::MetadataExt;
            meta.ino()
        };
        Some(Self {
            len: meta.len(),
            mtime,
            #[cfg(unix)]
            ino,
        })
    }
}

struct Eintrag {
    stempel: DateiStempel,
    daten: Arc<[u8]>,
    zugriff: u64,
}

struct Kern {
    eintraege: HashMap<PathBuf, Eintrag>,
    gesamt_bytes: usize,
    takt: u64,
    /// In-flight reads `(id, normalized_path, invalidated)` so an invalidation of the same file
    /// or its parent directory prevents caching stale bytes without ever affecting unrelated paths.
    offen: Vec<(u64, PathBuf, bool)>,
    #[cfg(test)]
    treffer: usize,
    #[cfg(test)]
    verfehlt: usize,
}

/// Thread-safe bounded LRU cache for file contents.
pub struct DateiCache {
    max_eintraege: usize,
    max_bytes: usize,
    max_datei_bytes: usize,
    kern: Mutex<Kern>,
}

impl DateiCache {
    /// Creates a cache with explicit entry, total-byte and per-file-byte caps.
    pub fn neu(max_eintraege: usize, max_bytes: usize, max_datei_bytes: usize) -> Self {
        Self {
            max_eintraege,
            max_bytes,
            max_datei_bytes,
            kern: Mutex::new(Kern {
                eintraege: HashMap::new(),
                gesamt_bytes: 0,
                takt: 0,
                offen: Vec::new(),
                #[cfg(test)]
                treffer: 0,
                #[cfg(test)]
                verfehlt: 0,
            }),
        }
    }

    /// Reads `pfad` using the LRU cache, validating against already-fetched `meta`.
    pub fn lies_bytes(&self, pfad: &Path, meta: &Metadata) -> Result<Vec<u8>> {
        let schluessel = normalisiere(pfad);
        let stempel = DateiStempel::aus(meta);
        let lese_id = {
            let mut k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some(s) = stempel {
                let takt = k.takt + 1;
                let treffer_daten = k.eintraege.get_mut(&schluessel).and_then(|e| {
                    if e.stempel == s {
                        e.zugriff = takt;
                        Some(Arc::clone(&e.daten))
                    } else {
                        None
                    }
                });
                if let Some(daten) = treffer_daten {
                    k.takt = takt;
                    #[cfg(test)]
                    {
                        k.treffer += 1;
                    }
                    // Up to 8 MiB are copied: other readers must not wait for that.
                    drop(k);
                    return Ok(daten.to_vec());
                }
            }
            #[cfg(test)]
            {
                k.verfehlt += 1;
            }
            k.takt += 1;
            let id = k.takt;
            if stempel.is_some() {
                k.offen.push((id, schluessel.clone(), false));
            }
            id
        };

        let roh = match std::fs::read(pfad).map_err(io(pfad)) {
            Ok(b) => b,
            Err(e) => {
                if stempel.is_some() {
                    let mut k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
                    k.offen.retain(|(id, ..)| *id != lese_id);
                    k.entferne_schluessel(&schluessel);
                }
                return Err(e);
            }
        };
        let Some(s) = stempel else {
            return Ok(roh);
        };
        // Only cache if the read bytes still match the metadata length and fit the cache caps
        // (avoids copying large files such as PDFs into an Arc just to discard it).
        // Copied before taking the lock, like the hit above.
        let daten: Option<Arc<[u8]>> =
            (roh.len() as u64 == s.len && self.passt(roh.len())).then(|| Arc::from(roh.as_slice()));
        let mut k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
        let veraltet = k
            .offen
            .iter()
            .position(|(id, ..)| *id == lese_id)
            .is_none_or(|i| k.offen.swap_remove(i).2);
        if veraltet {
            return Ok(roh);
        }
        match daten {
            Some(daten) => self.einfuegen(&mut k, schluessel, s, daten),
            None => k.entferne_schluessel(&schluessel),
        }
        Ok(roh)
    }

    fn passt(&self, groesse: usize) -> bool {
        self.max_eintraege > 0 && groesse <= self.max_datei_bytes && groesse <= self.max_bytes
    }

    /// Convenience wrapper that fetches `Metadata` and reads through the cache.
    pub fn lies_bytes_pfad(&self, pfad: &Path) -> Result<Vec<u8>> {
        let meta = std::fs::metadata(pfad).map_err(|e| {
            // Gone or off limits: do not hold its bytes until the LRU gets there.
            self.ungueltig(pfad);
            io(pfad)(e)
        })?;
        let kanon = std::fs::canonicalize(pfad).unwrap_or_else(|_| pfad.to_path_buf());
        self.lies_bytes(&kanon, &meta)
    }

    fn einfuegen(
        &self,
        k: &mut Kern,
        schluessel: PathBuf,
        stempel: DateiStempel,
        daten: Arc<[u8]>,
    ) {
        k.entferne_schluessel(&schluessel);
        let groesse = daten.len();
        if !self.passt(groesse) {
            return;
        }
        while k.eintraege.len() >= self.max_eintraege || k.gesamt_bytes + groesse > self.max_bytes {
            let Some(aeltester) = k
                .eintraege
                .iter()
                .min_by_key(|(_, e)| e.zugriff)
                .map(|(p, _)| p.clone())
            else {
                break;
            };
            k.entferne_schluessel(&aeltester);
        }
        k.takt += 1;
        let takt = k.takt;
        k.gesamt_bytes += groesse;
        k.eintraege.insert(
            schluessel,
            Eintrag {
                stempel,
                daten,
                zugriff: takt,
            },
        );
    }

    /// Invalidates one file path (normalized and canonical forms so watcher paths always match).
    pub fn ungueltig(&self, pfad: &Path) {
        let mut kandidaten = vec![normalisiere(pfad)];
        if let Ok(kanon) = pfad.canonicalize() {
            let n = normalisiere(&kanon);
            if !kandidaten.contains(&n) {
                kandidaten.push(n);
            }
        } else if let (Some(eltern), Some(name)) = (pfad.parent(), pfad.file_name()) {
            // File may already be gone (rename/remove): canonicalize the surviving parent so
            // entries cached via a symlinked directory still match.
            if let Ok(kanon_eltern) = eltern.canonicalize() {
                let n = normalisiere(&kanon_eltern.join(name));
                if !kandidaten.contains(&n) {
                    kandidaten.push(n);
                }
            }
        }
        let mut k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
        for (_, p, veraltet) in &mut k.offen {
            if kandidaten.iter().any(|c| c == p) {
                *veraltet = true;
            }
        }
        for c in kandidaten {
            k.entferne_schluessel(&c);
        }
    }

    /// Invalidates all cached entries below `ordner` (e.g. after folder moves, rescans or pulls).
    pub fn ungueltig_unter(&self, ordner: &Path) {
        let mut wurzeln = vec![normalisiere(ordner)];
        if let Ok(kanon) = ordner.canonicalize() {
            let n = normalisiere(&kanon);
            if !wurzeln.contains(&n) {
                wurzeln.push(n);
            }
        }
        let mut k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
        for (_, p, veraltet) in &mut k.offen {
            if wurzeln.iter().any(|w| p.starts_with(w)) {
                *veraltet = true;
            }
        }
        let weg: Vec<PathBuf> = k
            .eintraege
            .keys()
            .filter(|p| wurzeln.iter().any(|w| p.starts_with(w)))
            .cloned()
            .collect();
        for p in weg {
            k.entferne_schluessel(&p);
        }
    }

    /// Drops all cached entries.
    pub fn leeren(&self) {
        let mut k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
        for (_, _, veraltet) in &mut k.offen {
            *veraltet = true;
        }
        k.eintraege.clear();
        k.gesamt_bytes = 0;
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.kern
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .eintraege
            .len()
    }

    #[cfg(test)]
    fn gesamt_bytes(&self) -> usize {
        self.kern
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .gesamt_bytes
    }

    #[cfg(test)]
    fn zaehler(&self) -> (usize, usize) {
        let k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
        (k.treffer, k.verfehlt)
    }

    #[cfg(test)]
    fn enthaelt(&self, pfad: &Path) -> bool {
        let k = self.kern.lock().unwrap_or_else(PoisonError::into_inner);
        let n = normalisiere(pfad);
        if k.eintraege.contains_key(&n) {
            return true;
        }
        pfad.canonicalize()
            .ok()
            .is_some_and(|c| k.eintraege.contains_key(&normalisiere(&c)))
    }
}

impl Kern {
    fn entferne_schluessel(&mut self, pfad: &Path) {
        if let Some(alt) = self.eintraege.remove(pfad) {
            self.gesamt_bytes = self.gesamt_bytes.saturating_sub(alt.daten.len());
        }
    }
}

fn normalisiere(pfad: &Path) -> PathBuf {
    strip_verbatim(pfad)
}

fn global() -> &'static DateiCache {
    static CACHE: OnceLock<DateiCache> = OnceLock::new();
    CACHE.get_or_init(|| DateiCache::neu(MAX_EINTRAEGE, MAX_BYTES, MAX_DATEI_BYTES))
}

/// Reads `pfad` through the shared process-wide LRU file cache using already-fetched `meta`.
pub fn lies_bytes(pfad: &Path, meta: &Metadata) -> Result<Vec<u8>> {
    global().lies_bytes(pfad, meta)
}

/// Reads `pfad` through the shared process-wide LRU file cache.
pub fn lies_bytes_pfad(pfad: &Path) -> Result<Vec<u8>> {
    global().lies_bytes_pfad(pfad)
}

/// Invalidates `pfad` in the shared LRU file cache (own writes, watcher events).
pub fn ungueltig(pfad: &Path) {
    global().ungueltig(pfad);
}

/// Invalidates all entries below `ordner` in the shared LRU file cache.
pub fn ungueltig_unter(ordner: &Path) {
    global().ungueltig_unter(ordner);
}

/// Clears the shared LRU file cache.
pub fn leeren() {
    global().leeren();
}

#[cfg(test)]
pub(crate) fn global_enthaelt(pfad: &Path) -> bool {
    global().enthaelt(pfad)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic::write_atomic;

    #[test]
    fn reopening_a_file_hits_the_cache_without_rereading_disk() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("notiz.md");
        write_atomic(&pfad, b"# Quantenmechanik\n").unwrap();
        let cache = DateiCache::neu(8, 1024, 512);

        let erst = cache.lies_bytes_pfad(&pfad).unwrap();
        let zweit = cache.lies_bytes_pfad(&pfad).unwrap();
        assert_eq!(erst, b"# Quantenmechanik\n");
        assert_eq!(zweit, erst);
        assert_eq!(cache.zaehler(), (1, 1));
        assert_eq!(cache.len(), 1);
    }

    #[test]
    fn lru_evicts_least_recently_used_entry_by_count() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.md");
        let b = dir.path().join("b.md");
        let c = dir.path().join("c.md");
        write_atomic(&a, b"aaaa").unwrap();
        write_atomic(&b, b"bbbb").unwrap();
        write_atomic(&c, b"cccc").unwrap();
        let cache = DateiCache::neu(2, 1024, 512);

        cache.lies_bytes_pfad(&a).unwrap();
        cache.lies_bytes_pfad(&b).unwrap();
        // Touch `a` so `b` becomes least recently used.
        cache.lies_bytes_pfad(&a).unwrap();
        cache.lies_bytes_pfad(&c).unwrap();

        assert_eq!(cache.len(), 2);
        assert!(cache.enthaelt(&a));
        assert!(!cache.enthaelt(&b));
        assert!(cache.enthaelt(&c));
    }

    #[test]
    fn lru_evicts_to_stay_within_byte_budget_and_skips_oversized_files() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.bin");
        let b = dir.path().join("b.bin");
        let gross = dir.path().join("gross.bin");
        write_atomic(&a, &[1u8; 6]).unwrap();
        write_atomic(&b, &[2u8; 6]).unwrap();
        write_atomic(&gross, &[3u8; 9]).unwrap();
        let cache = DateiCache::neu(10, 10, 8);

        cache.lies_bytes_pfad(&a).unwrap();
        assert_eq!(cache.gesamt_bytes(), 6);
        // Oversized file (> max_datei_bytes = 8) is read directly without evicting `a`.
        assert_eq!(cache.lies_bytes_pfad(&gross).unwrap(), vec![3u8; 9]);
        assert!(cache.enthaelt(&a));
        assert!(!cache.enthaelt(&gross));
        // Inserting `b` (6 bytes) exceeds max_bytes (10), so `a` is evicted.
        cache.lies_bytes_pfad(&b).unwrap();
        assert!(!cache.enthaelt(&a));
        assert!(cache.enthaelt(&b));
        assert_eq!(cache.gesamt_bytes(), 6);
    }

    #[test]
    fn oversized_growth_evicts_stale_entry_and_zero_cap_skips_caching() {
        let dir = tempfile::tempdir().unwrap();
        let waechst = dir.path().join("waechst.bin");
        let bleibt = dir.path().join("bleibt.bin");
        write_atomic(&waechst, &[1u8; 4]).unwrap();
        write_atomic(&bleibt, &[2u8; 4]).unwrap();
        let cache = DateiCache::neu(10, 16, 8);

        assert_eq!(cache.lies_bytes_pfad(&waechst).unwrap(), vec![1u8; 4]);
        assert_eq!(cache.lies_bytes_pfad(&bleibt).unwrap(), vec![2u8; 4]);
        assert_eq!(cache.gesamt_bytes(), 8);

        // File grows beyond max_datei_bytes: stale small entry is dropped, other entry stays.
        write_atomic(&waechst, &[9u8; 12]).unwrap();
        assert_eq!(cache.lies_bytes_pfad(&waechst).unwrap(), vec![9u8; 12]);
        assert!(!cache.enthaelt(&waechst));
        assert!(cache.enthaelt(&bleibt));
        assert_eq!(cache.gesamt_bytes(), 4);

        // Zero-entry cache never stores anything.
        let aus = DateiCache::neu(0, 1024, 512);
        assert_eq!(aus.lies_bytes_pfad(&bleibt).unwrap(), vec![2u8; 4]);
        assert_eq!(aus.len(), 0);
        assert_eq!(aus.gesamt_bytes(), 0);
    }

    #[test]
    fn explicit_invalidation_drops_single_file_subtree_or_all() {
        let dir = tempfile::tempdir().unwrap();
        let unter = dir.path().join("T3");
        std::fs::create_dir_all(&unter).unwrap();
        let a = unter.join("a.md");
        let b = unter.join("b.md");
        let c = dir.path().join("c.md");
        write_atomic(&a, b"a").unwrap();
        write_atomic(&b, b"b").unwrap();
        write_atomic(&c, b"c").unwrap();
        let cache = DateiCache::neu(8, 1024, 512);

        cache.lies_bytes_pfad(&a).unwrap();
        cache.lies_bytes_pfad(&b).unwrap();
        cache.lies_bytes_pfad(&c).unwrap();
        assert_eq!(cache.len(), 3);

        cache.ungueltig(&a);
        assert!(!cache.enthaelt(&a));
        assert!(cache.enthaelt(&b));
        assert!(cache.enthaelt(&c));

        cache.ungueltig_unter(&unter);
        assert!(!cache.enthaelt(&b));
        assert!(cache.enthaelt(&c));

        cache.leeren();
        assert_eq!(cache.len(), 0);
        assert_eq!(cache.gesamt_bytes(), 0);
    }

    #[test]
    fn external_atomic_write_and_size_change_invalidate_via_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("notiz.md");
        write_atomic(&pfad, b"eins").unwrap();
        let cache = DateiCache::neu(8, 1024, 512);

        assert_eq!(cache.lies_bytes_pfad(&pfad).unwrap(), b"eins");
        // Atomic write with the exact same length (4 bytes): Unix inode changes immediately.
        #[cfg(unix)]
        {
            write_atomic(&pfad, b"zwei").unwrap();
            assert_eq!(cache.lies_bytes_pfad(&pfad).unwrap(), b"zwei");
        }
        // Different length always invalidates on every platform.
        write_atomic(&pfad, b"dreiundzwanzig").unwrap();
        assert_eq!(cache.lies_bytes_pfad(&pfad).unwrap(), b"dreiundzwanzig");
    }

    #[cfg(unix)]
    #[test]
    fn invalidation_of_removed_file_matches_via_symlinked_parent() {
        let dir = tempfile::tempdir().unwrap();
        let echt = dir.path().join("echt");
        let link = dir.path().join("link");
        std::fs::create_dir_all(&echt).unwrap();
        std::os::unix::fs::symlink(&echt, &link).unwrap();
        let echt_datei = echt.join("notiz.md");
        let link_datei = link.join("notiz.md");
        write_atomic(&echt_datei, b"hallo").unwrap();

        let cache = DateiCache::neu(8, 1024, 512);
        assert_eq!(cache.lies_bytes_pfad(&link_datei).unwrap(), b"hallo");
        assert!(cache.enthaelt(&echt_datei));

        // Remove the file before invalidating via the symlink path (mirrors rename/watcher delete).
        std::fs::remove_file(&echt_datei).unwrap();
        cache.ungueltig(&link_datei);
        assert!(!cache.enthaelt(&echt_datei));
        assert_eq!(cache.len(), 0);
    }

    #[test]
    fn read_error_cleans_up_inflight_tracking() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("weg.md");
        write_atomic(&pfad, b"kurz").unwrap();
        let meta = std::fs::metadata(&pfad).unwrap();
        std::fs::remove_file(&pfad).unwrap();

        let cache = DateiCache::neu(8, 1024, 512);
        assert!(cache.lies_bytes(&pfad, &meta).is_err());
        assert_eq!(cache.len(), 0);
        let offen_len = cache
            .kern
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .offen
            .len();
        assert_eq!(offen_len, 0, "failed read must not leak an in-flight entry");
    }

    #[test]
    fn size_change_between_metadata_and_read_skips_caching_and_evicts_stale() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("wachsend.md");
        write_atomic(&pfad, b"1234").unwrap();
        let cache = DateiCache::neu(8, 1024, 512);

        // Populate cache with the initial 4-byte file.
        let kanon = std::fs::canonicalize(&pfad).unwrap();
        let meta_alt = std::fs::metadata(&kanon).unwrap();
        assert_eq!(cache.lies_bytes(&kanon, &meta_alt).unwrap(), b"1234");
        assert_eq!(cache.gesamt_bytes(), 4);

        // Overwrite file with a different length, then pass a fresh metadata snapshot whose length
        // does not match the bytes on disk when `lies_bytes` reads (simulated concurrent write).
        write_atomic(&pfad, b"1234567890").unwrap();
        let pfad_klein = dir.path().join("klein.md");
        write_atomic(&pfad_klein, b"ab").unwrap();
        let fremd_meta = std::fs::metadata(&pfad_klein).unwrap();

        let gelesen = cache.lies_bytes(&kanon, &fremd_meta).unwrap();
        assert_eq!(gelesen, b"1234567890");
        assert!(
            !cache.enthaelt(&kanon),
            "size mismatch must evict stale entry instead of caching"
        );
        assert_eq!(cache.gesamt_bytes(), 0);
    }

    #[test]
    fn a_vanished_file_is_an_error_and_frees_its_entry() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("weg.md");
        write_atomic(&pfad, b"kurz").unwrap();
        let kanon = std::fs::canonicalize(&pfad).unwrap();
        let meta = std::fs::metadata(&kanon).unwrap();
        let cache = DateiCache::neu(8, 1024, 512);

        cache.lies_bytes_pfad(&pfad).unwrap();
        assert_eq!(cache.gesamt_bytes(), 4);
        std::fs::remove_file(&pfad).unwrap();
        assert!(cache.lies_bytes_pfad(&pfad).is_err());
        assert_eq!((cache.len(), cache.gesamt_bytes()), (0, 0));

        // Gone between the caller's `metadata` and the read, with an older entry in the cache.
        write_atomic(&pfad, b"laenger").unwrap();
        cache.lies_bytes_pfad(&pfad).unwrap();
        std::fs::remove_file(&pfad).unwrap();
        assert!(cache.lies_bytes(&kanon, &meta).is_err());
        assert_eq!((cache.len(), cache.gesamt_bytes()), (0, 0));
    }

    #[cfg(unix)]
    #[test]
    fn broken_symlinks_are_an_error_and_never_cached() {
        let dir = tempfile::tempdir().unwrap();
        let link = dir.path().join("link.md");
        std::os::unix::fs::symlink(dir.path().join("fehlt.md"), &link).unwrap();
        let cache = DateiCache::neu(8, 1024, 512);
        assert!(cache.lies_bytes_pfad(&link).is_err());
        assert_eq!(cache.len(), 0);
    }
}
