//! Pluggable storage abstraction (`SyncSpeicher`) for Sync v2 backends (S3/R2, WebDAV, tests).

use std::collections::BTreeMap;
use std::sync::Mutex;

use chrono::{DateTime, Utc};

use crate::error::{Error, Result};
use crate::sync_v2::manifest::{pfad_pruefen, SyncManifest};

/// Backend-agnostic storage interface for manifests, content-addressed blobs, and 30-day trash snapshots.
pub trait SyncSpeicher: Send + Sync {
    /// Loads the current remote manifest, or `None` if the remote has not been initialized yet.
    fn manifest_laden(&self) -> Result<Option<SyncManifest>>;

    /// Persists the updated remote manifest.
    fn manifest_speichern(&self, manifest: &SyncManifest) -> Result<()>;

    /// Checks whether a content-addressed blob (`blobs/<sha256>`) already exists remotely.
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
    manifest: Option<SyncManifest>,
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

    pub fn papierkorb_eintraege(&self) -> BTreeMap<String, Vec<u8>> {
        self.zustand
            .lock()
            .expect("attrappe lock")
            .papierkorb
            .clone()
    }

    pub fn manifest_aktuell(&self) -> Option<SyncManifest> {
        self.zustand.lock().expect("attrappe lock").manifest.clone()
    }
}

impl SyncSpeicher for SpeicherAttrappe {
    fn manifest_laden(&self) -> Result<Option<SyncManifest>> {
        Ok(self.zustand.lock().expect("attrappe lock").manifest.clone())
    }

    fn manifest_speichern(&self, manifest: &SyncManifest) -> Result<()> {
        manifest.pruefen()?;
        self.zustand.lock().expect("attrappe lock").manifest = Some(manifest.clone());
        Ok(())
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
