//! Local cache of the providers' live model lists (`modelle-cache.json` in the app's data folder,
//! next to `verbindungen.json`). One entry per kind (`art`) with the time it was fetched. Holds
//! model IDs and names only, never a key. A missing or unreadable file is an empty cache: the
//! app then falls back to its built-in list.

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::atomic::write_json;
use crate::error::io;

pub const CACHE_DATEI: &str = "modelle-cache.json";
pub const CACHE_SCHEMA: &str = "modelle-cache/1";
/// A list older than this is fetched again in the background.
pub const CACHE_TTL_SEKUNDEN: i64 = 24 * 60 * 60;

/// One model as a provider lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LiveModell {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CacheEintrag {
    /// Unix seconds of the last successful fetch.
    pub abgerufen: i64,
    pub modelle: Vec<LiveModell>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModellCache {
    // Fields in key order: the file is written with sorted keys (docs/FORMAT.md).
    #[serde(default)]
    pub arten: BTreeMap<String, CacheEintrag>,
    pub schema: String,
}

impl Default for ModellCache {
    fn default() -> Self {
        ModellCache {
            schema: CACHE_SCHEMA.into(),
            arten: BTreeMap::new(),
        }
    }
}

impl ModellCache {
    /// Never fails: a missing, broken or foreign file is an empty cache (fallback to built-ins).
    pub fn lade(ordner: &Path) -> Self {
        std::fs::read_to_string(ordner.join(CACHE_DATEI))
            .ok()
            .and_then(|t| serde_json::from_str::<Self>(&t).ok())
            .filter(|c| c.schema == CACHE_SCHEMA)
            .unwrap_or_default()
    }

    pub fn speichere(&self, ordner: &Path) -> crate::Result<()> {
        std::fs::create_dir_all(ordner).map_err(io(ordner))?;
        write_json(&ordner.join(CACHE_DATEI), self)
    }

    /// Whether the list of `art` is missing or older than [`CACHE_TTL_SEKUNDEN`].
    pub fn abgelaufen(&self, art: &str, jetzt: i64) -> bool {
        self.arten
            .get(art)
            .is_none_or(|e| jetzt - e.abgerufen >= CACHE_TTL_SEKUNDEN || e.abgerufen > jetzt)
    }

    /// Stores a fresh list; an empty one is ignored so the last good list stays.
    pub fn setze(&mut self, art: &str, jetzt: i64, modelle: Vec<LiveModell>) -> bool {
        if modelle.is_empty() {
            return false;
        }
        self.arten.insert(
            art.into(),
            CacheEintrag {
                abgerufen: jetzt,
                modelle,
            },
        );
        true
    }

    pub fn modelle(&self, art: &str) -> &[LiveModell] {
        self.arten.get(art).map_or(&[], |e| &e.modelle)
    }

    /// The newest fetch over all kinds, for "Stand: …" in the settings.
    pub fn zuletzt(&self) -> Option<i64> {
        self.arten.values().map(|e| e.abgerufen).max()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(id: &str) -> LiveModell {
        LiveModell {
            id: id.into(),
            name: id.into(),
        }
    }

    #[test]
    fn round_trips_and_a_missing_or_broken_file_is_an_empty_cache() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(ModellCache::lade(dir.path()), ModellCache::default());

        let mut c = ModellCache::default();
        assert!(c.setze("openai-api", 100, vec![m("gpt-x")]));
        c.speichere(dir.path()).unwrap();
        let geladen = ModellCache::lade(dir.path());
        assert_eq!(geladen.schema, CACHE_SCHEMA);
        assert_eq!(geladen.modelle("openai-api"), &[m("gpt-x")]);
        assert_eq!(geladen.zuletzt(), Some(100));
        assert!(geladen.modelle("google-api").is_empty());

        std::fs::write(dir.path().join(CACHE_DATEI), "{kaputt").unwrap();
        assert_eq!(ModellCache::lade(dir.path()), ModellCache::default());
        std::fs::write(
            dir.path().join(CACHE_DATEI),
            r#"{"schema":"modelle-cache/9","arten":{}}"#,
        )
        .unwrap();
        assert_eq!(ModellCache::lade(dir.path()), ModellCache::default());
    }

    #[test]
    fn ttl_expires_after_a_day_and_an_empty_list_never_replaces_a_good_one() {
        let mut c = ModellCache::default();
        assert!(c.abgelaufen("openai-api", 0));
        c.setze("openai-api", 1_000, vec![m("gpt-x")]);
        assert!(!c.abgelaufen("openai-api", 1_000 + CACHE_TTL_SEKUNDEN - 1));
        assert!(c.abgelaufen("openai-api", 1_000 + CACHE_TTL_SEKUNDEN));
        // A clock set back must not freeze the list forever.
        assert!(c.abgelaufen("openai-api", 10));

        assert!(!c.setze("openai-api", 5_000, Vec::new()));
        assert_eq!(c.modelle("openai-api"), &[m("gpt-x")]);
        assert_eq!(c.zuletzt(), Some(1_000));
    }

    #[test]
    fn the_file_holds_ids_and_names_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = ModellCache::default();
        c.setze("anthropic-api", 1, vec![m("claude-x")]);
        c.speichere(dir.path()).unwrap();
        let text = std::fs::read_to_string(dir.path().join(CACHE_DATEI)).unwrap();
        // Sorted keys on disk, not only in the parsed value.
        assert!(text.find("\"arten\"").unwrap() < text.find("\"schema\"").unwrap());
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            v,
            serde_json::json!({
                "arten": {"anthropic-api": {"abgerufen": 1, "modelle": [{"id": "claude-x", "name": "claude-x"}]}},
                "schema": CACHE_SCHEMA,
            })
        );
    }
}
