//! Sync manifest, tombstones, selective sync rules, path validation, and 3-way sync planning.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::atomic::write_json;
use crate::error::{io, Error, Result};

/// Current manifest schema version. Newer versions are rejected to prevent silent corruption.
pub const MANIFEST_SCHEMA_VERSION: u32 = 1;

/// Metadata for a device that has participated in sync.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GeraeteInfo {
    pub geraet: String,
    pub name: String,
    pub typ: String,
    pub zuletzt_gesehen: DateTime<Utc>,
}

/// A single tracked file (or tombstone when `geloescht == true`) in the sync manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestEintrag {
    /// Stable ULID for the tracked file across edits and deletions.
    pub id: String,
    /// Normalized relative POSIX path inside the vault.
    pub pfad: String,
    /// Lowercase hex SHA-256 of the plaintext file content.
    pub sha256: String,
    /// Plaintext size in bytes (0 for tombstones).
    pub groesse: u64,
    /// Last modification or deletion timestamp (UTC).
    pub geaendert: DateTime<Utc>,
    /// Last common synced SHA-256 known to this device (for 3-way change detection).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub basis_hash: Option<String>,
    /// Tombstone marker: deletions propagate cleanly instead of re-downloading old files.
    #[serde(default)]
    pub geloescht: bool,
    /// Device ID that produced this revision.
    pub geraet: String,
    /// Ordered SHA-256 hashes of content-addressed blob chunks.
    #[serde(default)]
    pub chunks: Vec<String>,
}

/// Complete sync manifest. `BTreeMap` guarantees sorted JSON keys per FORMAT.md.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncManifest {
    pub schema: u32,
    #[serde(default)]
    pub geraete: BTreeMap<String, GeraeteInfo>,
    #[serde(default)]
    pub eintraege: BTreeMap<String, ManifestEintrag>,
}

impl Default for SyncManifest {
    fn default() -> Self {
        Self::neu()
    }
}

impl SyncManifest {
    pub fn neu() -> Self {
        Self {
            schema: MANIFEST_SCHEMA_VERSION,
            geraete: BTreeMap::new(),
            eintraege: BTreeMap::new(),
        }
    }

    /// Loads a manifest from disk. A missing file yields an empty manifest for first sync.
    pub fn laden(pfad: &Path) -> Result<Self> {
        if std::fs::symlink_metadata(pfad).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(Error::Rejected(format!(
                "manifest path must not be a symlink: {}",
                pfad.display()
            )));
        }
        let bytes = match std::fs::read(pfad) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::neu()),
            Err(e) => return Err(io(pfad)(e)),
        };
        let manifest: Self = serde_json::from_slice(&bytes)?;
        manifest.pruefen()?;
        Ok(manifest)
    }

    /// Validates schema version and every entry path, then writes atomically as pretty JSON.
    pub fn speichern(&self, pfad: &Path) -> Result<()> {
        if std::fs::symlink_metadata(pfad).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(Error::Rejected(format!(
                "manifest path must not be a symlink: {}",
                pfad.display()
            )));
        }
        self.pruefen()?;
        write_json(pfad, self)
    }

    /// Validates schema version and ensures all map keys match validated relative paths.
    pub fn pruefen(&self) -> Result<()> {
        if self.schema == 0 {
            return Err(Error::Rejected("invalid manifest schema version: 0".into()));
        }
        if self.schema > MANIFEST_SCHEMA_VERSION {
            return Err(Error::SchemaTooNew {
                found: self.schema,
                supported: MANIFEST_SCHEMA_VERSION,
            });
        }
        for (schluessel, eintrag) in &self.eintraege {
            let norm = pfad_pruefen(schluessel)?;
            if norm != *schluessel || eintrag.pfad != norm {
                return Err(Error::Rejected(format!(
                    "manifest path mismatch: key {schluessel:?} vs entry {:?}",
                    eintrag.pfad
                )));
            }
        }
        Ok(())
    }
}

/// Logical file category for selective sync filtering.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DateiKategorie {
    Logs,
    NotizenLatex,
    Pdfs,
    PodcastsAudio,
    Bilder,
    Sonstige,
}

/// Per-device selective sync configuration.
///
/// Logs (`*.jsonl` / `logs/*`) are always synced so spaced-repetition state stays consistent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelektiverSync {
    /// Kept for schema clarity; logs are always synced even if deserialized as `false`.
    #[serde(default = "immer_wahr")]
    pub logs: bool,
    #[serde(default = "immer_wahr")]
    pub notizen_latex: bool,
    #[serde(default = "immer_wahr")]
    pub pdfs: bool,
    #[serde(default = "immer_wahr")]
    pub podcasts_audio: bool,
    #[serde(default = "immer_wahr")]
    pub bilder: bool,
    /// Optional size threshold in bytes above which non-log files are fetched on demand.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_demand_ab_bytes: Option<u64>,
}

fn immer_wahr() -> bool {
    true
}

impl Default for SelektiverSync {
    fn default() -> Self {
        Self {
            logs: true,
            notizen_latex: true,
            pdfs: true,
            podcasts_audio: true,
            bilder: true,
            on_demand_ab_bytes: None,
        }
    }
}

impl SelektiverSync {
    /// Decides whether a remote file of `groesse` bytes at `pfad` should be downloaded locally.
    pub fn soll_laden(&self, pfad: &str, groesse: u64) -> bool {
        let kategorie = kategorie_fuer_pfad(pfad);
        if kategorie == DateiKategorie::Logs {
            return true;
        }
        let kategorie_aktiv = match kategorie {
            DateiKategorie::Logs => true,
            DateiKategorie::NotizenLatex => self.notizen_latex,
            DateiKategorie::Pdfs => self.pdfs,
            DateiKategorie::PodcastsAudio => self.podcasts_audio,
            DateiKategorie::Bilder => self.bilder,
            DateiKategorie::Sonstige => true,
        };
        if !kategorie_aktiv {
            return false;
        }
        if let Some(grenze) = self.on_demand_ab_bytes {
            if groesse > grenze {
                return false;
            }
        }
        true
    }
}

/// Classifies a normalized relative vault path into a selective-sync category.
pub fn kategorie_fuer_pfad(pfad: &str) -> DateiKategorie {
    let klein = pfad.to_ascii_lowercase();
    if klein.starts_with("logs/") || klein.ends_with(".jsonl") {
        return DateiKategorie::Logs;
    }
    let endung = klein.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("");
    match endung {
        "md" | "tex" | "bib" | "cls" | "sty" | "txt" | "json" | "yaml" | "yml" | "toml" => {
            DateiKategorie::NotizenLatex
        }
        "pdf" => DateiKategorie::Pdfs,
        "mp3" | "m4a" | "mp4" | "wav" | "ogg" | "opus" | "flac" | "aac" => {
            DateiKategorie::PodcastsAudio
        }
        "png" | "jpg" | "jpeg" | "webp" | "svg" | "gif" => DateiKategorie::Bilder,
        _ => DateiKategorie::Sonstige,
    }
}

/// Internal directories never synced as user vault files and never writable from a remote manifest.
pub const IGNORIERTE_ORDNER: &[&str] = &[
    ".git",
    crate::vault::LOCAL_DIR,
    ".brainfog",
    ".sync-v2",
    ".obsidian",
];

/// Validates a relative POSIX vault path against traversal, absolute paths, Windows prefixes,
/// and internal/ignored directories (e.g. `.git`, `.lern`).
pub fn pfad_pruefen(pfad: &str) -> Result<String> {
    if pfad.is_empty() {
        return Err(Error::Rejected("sync path must not be empty".into()));
    }
    if pfad.bytes().any(|b| b < 0x20) {
        return Err(Error::Rejected(format!(
            "sync path contains control character: {pfad:?}"
        )));
    }
    if pfad.starts_with('/') || pfad.starts_with('\\') || pfad.contains('\\') {
        return Err(Error::Rejected(format!(
            "sync path must be relative POSIX: {pfad:?}"
        )));
    }
    // Reject Windows drive letters like "C:foo" even when running on Linux.
    if pfad.as_bytes().get(1) == Some(&b':') {
        return Err(Error::Rejected(format!(
            "sync path must not contain a drive prefix: {pfad:?}"
        )));
    }
    for segment in pfad.split('/') {
        let hat_laufwerk = segment.as_bytes().get(1) == Some(&b':')
            && segment
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_alphabetic);
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || hat_laufwerk
            || IGNORIERTE_ORDNER
                .iter()
                .any(|o| segment.eq_ignore_ascii_case(o))
        {
            return Err(Error::Rejected(format!(
                "sync path contains forbidden segment: {pfad:?}"
            )));
        }
    }
    Ok(pfad.to_string())
}

/// Resolves a validated relative sync path inside `wurzel` and rejects any symlink component.
pub fn lokalen_pfad_pruefen(wurzel: &Path, pfad: &str) -> Result<PathBuf> {
    let norm = pfad_pruefen(pfad)?;
    let mut aktuell = wurzel.to_path_buf();
    for segment in norm.split('/') {
        aktuell.push(segment);
        match std::fs::symlink_metadata(&aktuell) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(Error::Rejected(format!(
                    "symlinks are not allowed in sync: {norm:?}"
                )));
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(io(&aktuell)(e)),
        }
    }
    Ok(aktuell)
}

/// Planned sync action for a single relative path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Aktion {
    Hochladen { pfad: String },
    Herunterladen { pfad: String },
    LokalLoeschen { pfad: String },
    RemoteLoeschen { pfad: String },
    Zusammenfuehren { pfad: String },
    UebersprungenSelektiv { pfad: String },
}

#[derive(Debug, PartialEq, Eq)]
enum Zustand<'a> {
    Fehlt,
    Geloescht,
    Datei(&'a str),
}

fn zustand(eintrag: Option<&ManifestEintrag>) -> Zustand<'_> {
    match eintrag {
        None => Zustand::Fehlt,
        Some(e) if e.geloescht => Zustand::Geloescht,
        Some(e) => Zustand::Datei(e.sha256.as_str()),
    }
}

/// Computes the deterministic sync plan from local state, last synced base, and remote manifest.
pub fn abgleich_plan(
    lokal: &SyncManifest,
    basis: &SyncManifest,
    remote: &SyncManifest,
    selektiv: &SelektiverSync,
) -> Vec<Aktion> {
    let mut alle_pfade = BTreeSet::new();
    alle_pfade.extend(lokal.eintraege.keys().cloned());
    alle_pfade.extend(basis.eintraege.keys().cloned());
    alle_pfade.extend(remote.eintraege.keys().cloned());

    let mut plan = Vec::new();
    for pfad in alle_pfade {
        let l = lokal.eintraege.get(&pfad);
        let b = basis.eintraege.get(&pfad);
        let r = remote.eintraege.get(&pfad);

        let zl = zustand(l);
        let zb = zustand(b);
        let zr = zustand(r);

        if zl == zr {
            continue;
        }

        let lokal_geaendert = zl != zb;
        let remote_geaendert = zr != zb;

        match (lokal_geaendert, remote_geaendert) {
            (true, false) => match zl {
                Zustand::Datei(_) => plan.push(Aktion::Hochladen { pfad }),
                Zustand::Geloescht | Zustand::Fehlt => {
                    let groesse = r.or(b).map(|e| e.groesse).unwrap_or(0);
                    if selektiv.soll_laden(&pfad, groesse) {
                        plan.push(Aktion::RemoteLoeschen { pfad });
                    } else {
                        plan.push(Aktion::UebersprungenSelektiv { pfad });
                    }
                }
            },
            (false, true) => match zr {
                Zustand::Datei(_) => {
                    let groesse = r.map(|e| e.groesse).unwrap_or(0);
                    if selektiv.soll_laden(&pfad, groesse) {
                        plan.push(Aktion::Herunterladen { pfad });
                    } else {
                        plan.push(Aktion::UebersprungenSelektiv { pfad });
                    }
                }
                Zustand::Geloescht => {
                    if matches!(zl, Zustand::Datei(_)) {
                        plan.push(Aktion::LokalLoeschen { pfad });
                    }
                }
                Zustand::Fehlt => {
                    // Base is per vault, not per remote store: a missing remote entry (e.g. fresh
                    // or empty remote) must re-upload the unchanged local file instead of deleting it.
                    if matches!(zl, Zustand::Datei(_)) {
                        plan.push(Aktion::Hochladen { pfad });
                    }
                }
            },
            (true, true) => {
                if matches!(zl, Zustand::Geloescht | Zustand::Fehlt)
                    && matches!(zr, Zustand::Datei(_))
                    && !selektiv.soll_laden(&pfad, r.map(|e| e.groesse).unwrap_or(0))
                {
                    plan.push(Aktion::UebersprungenSelektiv { pfad });
                } else {
                    plan.push(Aktion::Zusammenfuehren { pfad });
                }
            }
            // Unreachable because zl != zr implies at least one differs from zb.
            (false, false) => {}
        }
    }
    plan
}

#[cfg(test)]
mod tests {
    use super::*;

    fn eintrag(pfad: &str, hash: &str, geloescht: bool, groesse: u64) -> ManifestEintrag {
        ManifestEintrag {
            id: ulid::Ulid::new().to_string(),
            pfad: pfad.to_string(),
            sha256: hash.to_string(),
            groesse,
            geaendert: Utc::now(),
            basis_hash: None,
            geloescht,
            geraet: "pc".to_string(),
            chunks: vec![hash.to_string()],
        }
    }

    #[test]
    fn manifest_roundtrip_and_schema_guard() {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("manifest.json");

        // Missing file loads as empty manifest.
        assert!(SyncManifest::laden(&datei).unwrap().eintraege.is_empty());

        let mut m = SyncManifest::neu();
        m.geraete.insert(
            "pc".into(),
            GeraeteInfo {
                geraet: "pc".into(),
                name: "Arbeitsrechner".into(),
                typ: "desktop".into(),
                zuletzt_gesehen: Utc::now(),
            },
        );
        m.eintraege.insert(
            "notizen/mechanik.md".into(),
            eintrag("notizen/mechanik.md", "abc", false, 42),
        );
        m.speichern(&datei).unwrap();

        let geladen = SyncManifest::laden(&datei).unwrap();
        assert_eq!(geladen, m);

        // Future schema version must be rejected.
        let mut zukunft = m;
        zukunft.schema = MANIFEST_SCHEMA_VERSION + 1;
        assert!(matches!(
            zukunft.speichern(&datei),
            Err(Error::SchemaTooNew { .. })
        ));
    }

    #[test]
    fn path_validation_rejects_traversal_absolute_and_symlinks() {
        assert_eq!(pfad_pruefen("notizen/a.md").unwrap(), "notizen/a.md");
        for schlecht in [
            "",
            "/etc/passwd",
            "../geheim.md",
            "notizen/../geheim.md",
            "./a.md",
            "a//b.md",
            "a\\b.md",
            "C:foo.md",
            "a\0b.md",
        ] {
            assert!(
                pfad_pruefen(schlecht).is_err(),
                "should reject {schlecht:?}"
            );
        }

        #[cfg(unix)]
        {
            let dir = tempfile::tempdir().unwrap();
            let ziel = dir.path().join("echt.md");
            std::fs::write(&ziel, b"ok").unwrap();
            let link = dir.path().join("link.md");
            std::os::unix::fs::symlink(&ziel, &link).unwrap();
            assert!(lokalen_pfad_pruefen(dir.path(), "echt.md").is_ok());
            assert!(lokalen_pfad_pruefen(dir.path(), "link.md").is_err());
        }
    }

    #[test]
    fn selective_sync_keeps_logs_always_on_and_respects_categories_and_limit() {
        let sel = SelektiverSync {
            logs: false, // Even if false, logs must always sync.
            notizen_latex: true,
            pdfs: false,
            podcasts_audio: false,
            bilder: true,
            on_demand_ab_bytes: Some(5 * 1024 * 1024),
        };
        assert!(sel.soll_laden("logs/pc-2026-12.jsonl", 10 * 1024 * 1024));
        assert!(sel.soll_laden("notizen/a.md", 1024));
        assert!(!sel.soll_laden("skript/buch.pdf", 1024));
        assert!(!sel.soll_laden("audio/vorlesung.flac", 1024));
        assert!(sel.soll_laden("anhang/bild.png", 100_000));
        assert!(!sel.soll_laden("anhang/riesig.png", 6 * 1024 * 1024));
    }

    #[test]
    fn plan_handles_upload_download_tombstones_and_conflicts() {
        let mut basis = SyncManifest::neu();
        let mut lokal = SyncManifest::neu();
        let mut remote = SyncManifest::neu();

        // 1. Local edit -> upload
        basis
            .eintraege
            .insert("a.md".into(), eintrag("a.md", "h1", false, 10));
        lokal
            .eintraege
            .insert("a.md".into(), eintrag("a.md", "h2", false, 12));
        remote
            .eintraege
            .insert("a.md".into(), eintrag("a.md", "h1", false, 10));

        // 2. Remote tombstone -> local delete
        basis
            .eintraege
            .insert("b.md".into(), eintrag("b.md", "h1", false, 10));
        lokal
            .eintraege
            .insert("b.md".into(), eintrag("b.md", "h1", false, 10));
        remote
            .eintraege
            .insert("b.md".into(), eintrag("b.md", "h1", true, 0));

        // 3. Local tombstone -> remote delete
        basis
            .eintraege
            .insert("c.md".into(), eintrag("c.md", "h1", false, 10));
        lokal
            .eintraege
            .insert("c.md".into(), eintrag("c.md", "h1", true, 0));
        remote
            .eintraege
            .insert("c.md".into(), eintrag("c.md", "h1", false, 10));

        // 4. Both edited -> merge
        basis
            .eintraege
            .insert("d.md".into(), eintrag("d.md", "h1", false, 10));
        lokal
            .eintraege
            .insert("d.md".into(), eintrag("d.md", "h2", false, 11));
        remote
            .eintraege
            .insert("d.md".into(), eintrag("d.md", "h3", false, 12));

        // 5. Remote PDF skipped by selective sync
        remote
            .eintraege
            .insert("e.pdf".into(), eintrag("e.pdf", "h9", false, 999));

        let sel = SelektiverSync {
            pdfs: false,
            ..Default::default()
        };
        let plan = abgleich_plan(&lokal, &basis, &remote, &sel);
        assert_eq!(
            plan,
            vec![
                Aktion::Hochladen {
                    pfad: "a.md".into()
                },
                Aktion::LokalLoeschen {
                    pfad: "b.md".into()
                },
                Aktion::RemoteLoeschen {
                    pfad: "c.md".into()
                },
                Aktion::Zusammenfuehren {
                    pfad: "d.md".into()
                },
                Aktion::UebersprungenSelektiv {
                    pfad: "e.pdf".into()
                },
            ]
        );
    }

    #[test]
    fn pfad_pruefen_lehnt_ignorierte_ordner_ab() {
        for bad in [
            ".git/config",
            ".git/hooks/pre-commit",
            ".GIT/config",
            "sub/.git/HEAD",
            ".lern/sync-v2.lock",
            ".LERN/state.json",
            ".brainfog/settings.json",
            ".sync-v2/manifest.json",
            ".obsidian/app.json",
        ] {
            assert!(pfad_pruefen(bad).is_err(), "{bad:?} must be rejected");
        }
        assert!(pfad_pruefen("notizen/quanten.md").is_ok());
    }

    #[test]
    fn selective_sync_local_delete_never_triggers_remote_delete() {
        let mut basis = SyncManifest::neu();
        basis
            .eintraege
            .insert("skript.pdf".into(), eintrag("skript.pdf", "h1", false, 500));
        let mut remote = SyncManifest::neu();
        remote
            .eintraege
            .insert("skript.pdf".into(), eintrag("skript.pdf", "h1", false, 500));
        let lokal = SyncManifest::neu();
        let sel = SelektiverSync {
            pdfs: false,
            ..Default::default()
        };
        assert_eq!(
            abgleich_plan(&lokal, &basis, &remote, &sel),
            vec![Aktion::UebersprungenSelektiv {
                pfad: "skript.pdf".into()
            }]
        );
    }

    #[test]
    fn missing_remote_uploads_unchanged_local_while_tombstone_deletes_locally() {
        let mut basis = SyncManifest::neu();
        let mut lokal = SyncManifest::neu();
        let mut remote = SyncManifest::neu();

        // Unchanged local file missing on remote (e.g. fresh/empty remote store) -> upload.
        basis
            .eintraege
            .insert("a.md".into(), eintrag("a.md", "h1", false, 10));
        lokal
            .eintraege
            .insert("a.md".into(), eintrag("a.md", "h1", false, 10));

        // Unchanged local file with explicit remote tombstone -> local delete.
        basis
            .eintraege
            .insert("b.md".into(), eintrag("b.md", "h1", false, 10));
        lokal
            .eintraege
            .insert("b.md".into(), eintrag("b.md", "h1", false, 10));
        remote
            .eintraege
            .insert("b.md".into(), eintrag("b.md", "h1", true, 0));

        // Already tombstoned locally and missing remotely -> no-op.
        basis
            .eintraege
            .insert("c.md".into(), eintrag("c.md", "h1", true, 0));
        lokal
            .eintraege
            .insert("c.md".into(), eintrag("c.md", "h1", true, 0));

        let plan = abgleich_plan(&lokal, &basis, &remote, &SelektiverSync::default());
        assert_eq!(
            plan,
            vec![
                Aktion::Hochladen {
                    pfad: "a.md".into()
                },
                Aktion::LokalLoeschen {
                    pfad: "b.md".into()
                },
            ]
        );
    }

    #[test]
    fn manifest_rejects_zero_byte_truncated_schema_zero_and_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let leer = dir.path().join("leer.json");
        std::fs::write(&leer, b"").unwrap();
        assert!(SyncManifest::laden(&leer).is_err());

        let abgeschnitten = dir.path().join("kaputt.json");
        std::fs::write(&abgeschnitten, b"{\"schema\": 1, \"eintraege\": {").unwrap();
        assert!(SyncManifest::laden(&abgeschnitten).is_err());

        let schema_null = dir.path().join("schema0.json");
        std::fs::write(
            &schema_null,
            b"{\"schema\": 0, \"geraete\": {}, \"eintraege\": {}}",
        )
        .unwrap();
        assert!(SyncManifest::laden(&schema_null).is_err());

        let mut m = SyncManifest::neu();
        m.schema = 0;
        assert!(m.pruefen().is_err());

        #[cfg(unix)]
        {
            let echt = dir.path().join("echt.json");
            SyncManifest::neu().speichern(&echt).unwrap();
            let link = dir.path().join("link.json");
            std::os::unix::fs::symlink(&echt, &link).unwrap();
            assert!(SyncManifest::laden(&link).is_err());
            assert!(SyncManifest::neu().speichern(&link).is_err());
        }
    }

    #[test]
    fn path_validation_rejects_control_chars_nested_drive_and_dir_symlinks() {
        for schlecht in [
            "notizen/a\nb.md",
            "notizen/a\rb.md",
            "notizen/C:evil.md",
            "a/b/d:foo.md",
            "\\\\server\\share\\a.md",
        ] {
            assert!(
                pfad_pruefen(schlecht).is_err(),
                "should reject {schlecht:?}"
            );
        }

        #[cfg(unix)]
        {
            let aussen = tempfile::tempdir().unwrap();
            let vault = tempfile::tempdir().unwrap();
            let link_dir = vault.path().join("notizen");
            std::os::unix::fs::symlink(aussen.path(), &link_dir).unwrap();
            assert!(lokalen_pfad_pruefen(vault.path(), "notizen/ausbruch.md").is_err());
        }
    }

    #[test]
    fn manifest_handles_extreme_and_zero_timestamps_without_panic() {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("zeiten.json");
        let json = r#"{
            "schema": 1,
            "geraete": {
                "alt": {
                    "geraet": "alt",
                    "name": "Alt",
                    "typ": "desktop",
                    "zuletzt_gesehen": "1970-01-01T00:00:00Z"
                }
            },
            "eintraege": {
                "a.md": {
                    "id": "01TEST00000000000000000001",
                    "pfad": "a.md",
                    "sha256": "abc",
                    "groesse": 3,
                    "geaendert": "1969-12-31T23:59:59Z",
                    "geloescht": false,
                    "geraet": "alt",
                    "chunks": ["abc"]
                },
                "b.md": {
                    "id": "01TEST00000000000000000002",
                    "pfad": "b.md",
                    "sha256": "def",
                    "groesse": 3,
                    "geaendert": "2099-12-31T23:59:59Z",
                    "geloescht": false,
                    "geraet": "alt",
                    "chunks": ["def"]
                }
            }
        }"#;
        std::fs::write(&datei, json).unwrap();
        let m = SyncManifest::laden(&datei).unwrap();
        assert_eq!(m.eintraege.len(), 2);
        assert_eq!(m.geraete["alt"].zuletzt_gesehen.timestamp(), 0);
    }
}
