//! Pluggable storage abstraction (`SyncSpeicher`) for Sync v2 backends (S3/R2, WebDAV, tests).

use std::collections::BTreeMap;
use std::sync::Mutex;

use chrono::{DateTime, Utc};

use crate::error::{Error, Result};
use crate::sync_v2::manifest::{pfad_pruefen, SyncManifest};

/// Remote manifest together with its opaque revision token (ETag / generation) for CAS updates.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestStand {
    pub manifest: SyncManifest,
    pub revision: String,
}

/// Raw remote manifest bytes (plaintext JSON or E2E-encrypted packet) with CAS revision token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManifestRohStand {
    pub daten: Vec<u8>,
    pub revision: String,
}

/// Backend-agnostic storage interface for manifests, content-addressed blobs, and 30-day trash snapshots.
pub trait SyncSpeicher: Send + Sync {
    /// Loads raw (plaintext JSON or E2E-encrypted) remote manifest bytes with its revision,
    /// or `None` if not initialized yet.
    fn manifest_roh_laden(&self) -> Result<Option<ManifestRohStand>>;

    /// Persists raw remote manifest bytes only if the remote revision still matches
    /// `erwartete_revision` (`None` requires that no remote manifest exists yet).
    /// Returns the new revision token.
    fn manifest_roh_speichern(
        &self,
        daten: &[u8],
        erwartete_revision: Option<&str>,
    ) -> Result<String>;

    /// Loads and validates an unencrypted remote manifest with its revision, or `None` if not initialized yet.
    fn manifest_laden(&self) -> Result<Option<ManifestStand>> {
        let Some(stand) = self.manifest_roh_laden()? else {
            return Ok(None);
        };
        let manifest: SyncManifest = serde_json::from_slice(&stand.daten)?;
        manifest.pruefen()?;
        Ok(Some(ManifestStand {
            manifest,
            revision: stand.revision,
        }))
    }

    /// Validates and persists an unencrypted remote manifest as pretty JSON with CAS check.
    fn manifest_speichern(
        &self,
        manifest: &SyncManifest,
        erwartete_revision: Option<&str>,
    ) -> Result<String> {
        manifest.pruefen()?;
        let bytes = serde_json::to_vec_pretty(manifest)?;
        self.manifest_roh_speichern(&bytes, erwartete_revision)
    }

    /// Checks whether a content-addressed blob (`blobs/<hash>`) already exists remotely.
    fn blob_vorhanden(&self, schluessel: &str) -> Result<bool>;

    /// Downloads raw (possibly E2E-encrypted) blob bytes by storage key.
    fn blob_laden(&self, schluessel: &str) -> Result<Vec<u8>>;

    /// Uploads raw (possibly E2E-encrypted) blob bytes under `schluessel`.
    fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> Result<()>;

    /// Stores a safety snapshot before overwriting or deleting a file (30-day trash retention).
    /// Returns the storage key of the saved snapshot.
    fn papierkorb_sichern(
        &self,
        pfad: &str,
        zeitstempel: DateTime<Utc>,
        daten: &[u8],
    ) -> Result<String>;
}

/// Builds a deterministic trash snapshot key under `papierkorb/<YYYYMMDDTHHMMSSZ>/<pfad>`.
pub fn papierkorb_schluessel(pfad: &str, zeitstempel: DateTime<Utc>) -> Result<String> {
    let norm = pfad_pruefen(pfad)?;
    let ts = zeitstempel.format("%Y%m%dT%H%M%S%.3fZ");
    Ok(format!("papierkorb/{ts}/{norm}"))
}

#[derive(Default)]
struct AttrappeZustand {
    manifest_roh: Option<Vec<u8>>,
    revision: u64,
    blobs: BTreeMap<String, Vec<u8>>,
    papierkorb: BTreeMap<String, Vec<u8>>,
}

/// Thread-safe in-memory `SyncSpeicher` for unit/integration tests and dry runs.
#[derive(Default)]
pub struct SpeicherAttrappe {
    zustand: Mutex<AttrappeZustand>,
}

impl SpeicherAttrappe {
    pub fn neu() -> Self {
        Self::default()
    }

    pub fn blob_anzahl(&self) -> usize {
        self.zustand.lock().expect("attrappe lock").blobs.len()
    }

    pub fn blob_schluessel_liste(&self) -> Vec<String> {
        self.zustand
            .lock()
            .expect("attrappe lock")
            .blobs
            .keys()
            .cloned()
            .collect()
    }

    pub fn papierkorb_eintraege(&self) -> BTreeMap<String, Vec<u8>> {
        self.zustand
            .lock()
            .expect("attrappe lock")
            .papierkorb
            .clone()
    }

    pub fn manifest_roh(&self) -> Option<Vec<u8>> {
        self.zustand
            .lock()
            .expect("attrappe lock")
            .manifest_roh
            .clone()
    }

    /// Parses the stored remote manifest if it is unencrypted JSON; returns `None` if empty or encrypted.
    pub fn manifest_aktuell(&self) -> Option<SyncManifest> {
        let roh = self.manifest_roh()?;
        serde_json::from_slice(&roh).ok()
    }
}

impl SyncSpeicher for SpeicherAttrappe {
    fn manifest_roh_laden(&self) -> Result<Option<ManifestRohStand>> {
        let g = self.zustand.lock().unwrap_or_else(|e| e.into_inner());
        Ok(g.manifest_roh.clone().map(|daten| ManifestRohStand {
            daten,
            revision: g.revision.to_string(),
        }))
    }

    fn manifest_roh_speichern(
        &self,
        daten: &[u8],
        erwartete_revision: Option<&str>,
    ) -> Result<String> {
        let mut g = self.zustand.lock().unwrap_or_else(|e| e.into_inner());
        let aktuell = g.manifest_roh.as_ref().map(|_| g.revision.to_string());
        if aktuell.as_deref() != erwartete_revision {
            return Err(Error::Rejected(
                "remote manifest changed concurrently; retry sync".into(),
            ));
        }
        g.revision += 1;
        g.manifest_roh = Some(daten.to_vec());
        Ok(g.revision.to_string())
    }

    fn blob_vorhanden(&self, schluessel: &str) -> Result<bool> {
        Ok(self
            .zustand
            .lock()
            .expect("attrappe lock")
            .blobs
            .contains_key(schluessel))
    }

    fn blob_laden(&self, schluessel: &str) -> Result<Vec<u8>> {
        self.zustand
            .lock()
            .expect("attrappe lock")
            .blobs
            .get(schluessel)
            .cloned()
            .ok_or_else(|| Error::Rejected(format!("remote blob not found: {schluessel}")))
    }

    fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> Result<()> {
        self.zustand
            .lock()
            .expect("attrappe lock")
            .blobs
            .insert(schluessel.to_string(), daten.to_vec());
        Ok(())
    }

    fn papierkorb_sichern(
        &self,
        pfad: &str,
        zeitstempel: DateTime<Utc>,
        daten: &[u8],
    ) -> Result<String> {
        let schluessel = papierkorb_schluessel(pfad, zeitstempel)?;
        self.zustand
            .lock()
            .expect("attrappe lock")
            .papierkorb
            .insert(schluessel.clone(), daten.to_vec());
        Ok(schluessel)
    }
}
