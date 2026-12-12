//! Full Sync v2 synchronization run (`abgleichen`):
//! scans local files, diffs against base & remote manifests, uploads/downloads chunked blobs
//! (optionally E2E-encrypted), performs 3-way merges and JSONL unions, isolates conflicts without
//! blocking other files, and saves 30-day trash snapshots before overwrites or deletions.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use chrono::Utc;

use crate::atomic::write_atomic;
use crate::error::{io, Error, Result};
use crate::sync_v2::blob::{
    blob_schluessel, sha256_hex, zerlegen, zusammensetzen, STANDARD_CHUNK_GROESSE,
};
use crate::sync_v2::krypto::{entschluesseln, verschluesseln, SyncSchluessel};
use crate::sync_v2::manifest::{
    abgleich_plan, lokalen_pfad_pruefen, pfad_pruefen, Aktion, GeraeteInfo, ManifestEintrag,
    SelektiverSync, SyncManifest,
};
use crate::sync_v2::merge::{
    drei_wege_merge, ist_jsonl_log, ist_text_datei, jsonl_vereinigen, KonfliktBlock, MergeErgebnis,
};
use crate::sync_v2::speicher::SyncSpeicher;

/// Internal directories never synced as user vault files.
const IGNORIERTE_ORDNER: &[&str] = &[
    ".git",
    crate::vault::LOCAL_DIR,
    ".brainfog",
    ".sync-v2",
    ".obsidian",
];

/// Configuration for a single `abgleichen` run.
#[derive(Debug, Clone)]
pub struct AbgleichOptionen {
    pub geraet: String,
    pub geraete_name: String,
    pub geraete_typ: String,
    pub selektiv: SelektiverSync,
    pub schluessel: Option<SyncSchluessel>,
    pub chunk_groesse: usize,
}

impl AbgleichOptionen {
    pub fn neu(geraet: impl Into<String>, geraete_name: impl Into<String>) -> Self {
        Self {
            geraet: geraet.into(),
            geraete_name: geraete_name.into(),
            geraete_typ: "desktop".to_string(),
            selektiv: SelektiverSync::default(),
            schluessel: None,
            chunk_groesse: STANDARD_CHUNK_GROESSE,
        }
    }
}

/// An unresolved conflict reported without blocking any other file in the sync run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dateikonflikt {
    pub pfad: String,
    pub lokal: String,
    pub remote: String,
    pub markiert: String,
    pub bloecke: Vec<KonfliktBlock>,
    pub ist_binaer: bool,
}

/// Summary of everything performed during one `abgleichen` run.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct AbgleichBericht {
    pub hochgeladen: Vec<String>,
    pub heruntergeladen: Vec<String>,
    pub zusammengefuehrt: Vec<String>,
    pub lokal_geloescht: Vec<String>,
    pub remote_geloescht: Vec<String>,
    pub uebersprungen: Vec<String>,
    pub konflikte: Vec<Dateikonflikt>,
    pub papierkorb_snapshots: Vec<String>,
}

/// Runs a complete two-way sync between `vault_wurzel` and `speicher`.
pub fn abgleichen(
    vault_wurzel: &Path,
    basis_manifest_pfad: &Path,
    speicher: &dyn SyncSpeicher,
    optionen: &AbgleichOptionen,
) -> Result<AbgleichBericht> {
    if optionen.chunk_groesse == 0 {
        return Err(Error::Rejected(
            "chunk_groesse must be greater than 0".into(),
        ));
    }
    let basis = SyncManifest::laden(basis_manifest_pfad)?;
    let remote = speicher.manifest_laden()?.unwrap_or_else(SyncManifest::neu);
    remote.pruefen()?;

    let lokal = lokalen_stand_scannen(vault_wurzel, basis_manifest_pfad, &basis, &optionen.geraet)?;
    let plan = abgleich_plan(&lokal, &basis, &remote, &optionen.selektiv);

    let mut neues_remote = remote.clone();
    let mut neue_basis = basis.clone();
    let mut bericht = AbgleichBericht::default();
    let jetzt = Utc::now();

    for aktion in plan {
        match aktion {
            Aktion::Hochladen { pfad } => {
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                let daten = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
                // Save previous remote revision to trash before overwriting it.
                if let Some(alt_remote) = remote.eintraege.get(&pfad) {
                    if !alt_remote.geloescht {
                        let alt_daten = eintrag_herunterladen(
                            speicher,
                            alt_remote,
                            optionen.schluessel.as_ref(),
                        )?;
                        let snap = papierkorb_mit_krypto(
                            speicher,
                            &pfad,
                            jetzt,
                            &alt_daten,
                            optionen.schluessel.as_ref(),
                        )?;
                        bericht.papierkorb_snapshots.push(snap);
                    }
                }
                let eintrag = datei_hochladen(
                    speicher,
                    &pfad,
                    &daten,
                    lokal.eintraege.get(&pfad).map(|e| e.id.as_str()),
                    optionen,
                    jetzt,
                )?;
                neues_remote.eintraege.insert(pfad.clone(), eintrag.clone());
                neue_basis.eintraege.insert(pfad.clone(), eintrag);
                bericht.hochgeladen.push(pfad);
            }
            Aktion::Herunterladen { pfad } => {
                let Some(rem_eintrag) = remote.eintraege.get(&pfad) else {
                    continue;
                };
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                // Save existing local file to trash before overwriting.
                if vollpfad.is_file() {
                    let alt_lokal = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
                    let snap = papierkorb_mit_krypto(
                        speicher,
                        &pfad,
                        jetzt,
                        &alt_lokal,
                        optionen.schluessel.as_ref(),
                    )?;
                    bericht.papierkorb_snapshots.push(snap);
                }
                let daten =
                    eintrag_herunterladen(speicher, rem_eintrag, optionen.schluessel.as_ref())?;
                write_atomic(&vollpfad, &daten)?;
                let mut basis_eintrag = rem_eintrag.clone();
                basis_eintrag.basis_hash = Some(rem_eintrag.sha256.clone());
                neue_basis.eintraege.insert(pfad.clone(), basis_eintrag);
                bericht.heruntergeladen.push(pfad);
            }
            Aktion::LokalLoeschen { pfad } => {
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                if vollpfad.is_file() {
                    let alt_lokal = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
                    let snap = papierkorb_mit_krypto(
                        speicher,
                        &pfad,
                        jetzt,
                        &alt_lokal,
                        optionen.schluessel.as_ref(),
                    )?;
                    bericht.papierkorb_snapshots.push(snap);
                    std::fs::remove_file(&vollpfad).map_err(io(&vollpfad))?;
                }
                if let Some(rem_tomb) = remote.eintraege.get(&pfad) {
                    neue_basis.eintraege.insert(pfad.clone(), rem_tomb.clone());
                } else {
                    neue_basis.eintraege.remove(&pfad);
                }
                bericht.lokal_geloescht.push(pfad);
            }
            Aktion::RemoteLoeschen { pfad } => {
                if let Some(alt_remote) = remote.eintraege.get(&pfad) {
                    if !alt_remote.geloescht {
                        let alt_daten = eintrag_herunterladen(
                            speicher,
                            alt_remote,
                            optionen.schluessel.as_ref(),
                        )?;
                        let snap = papierkorb_mit_krypto(
                            speicher,
                            &pfad,
                            jetzt,
                            &alt_daten,
                            optionen.schluessel.as_ref(),
                        )?;
                        bericht.papierkorb_snapshots.push(snap);
                    }
                }
                let id = basis
                    .eintraege
                    .get(&pfad)
                    .or_else(|| remote.eintraege.get(&pfad))
                    .map(|e| e.id.clone())
                    .unwrap_or_else(|| ulid::Ulid::new().to_string());
                let tombstone = ManifestEintrag {
                    id,
                    pfad: pfad.clone(),
                    sha256: String::new(),
                    groesse: 0,
                    geaendert: jetzt,
                    basis_hash: None,
                    geloescht: true,
                    geraet: optionen.geraet.clone(),
                    chunks: Vec::new(),
                };
                neues_remote
                    .eintraege
                    .insert(pfad.clone(), tombstone.clone());
                neue_basis.eintraege.insert(pfad.clone(), tombstone);
                bericht.remote_geloescht.push(pfad);
            }
            Aktion::UebersprungenSelektiv { pfad } => {
                bericht.uebersprungen.push(pfad);
            }
            Aktion::Zusammenfuehren { pfad } => {
                zusammenfuehren_ausfuehren(
                    vault_wurzel,
                    speicher,
                    optionen,
                    &pfad,
                    &lokal,
                    &basis,
                    &remote,
                    &mut neues_remote,
                    &mut neue_basis,
                    &mut bericht,
                    jetzt,
                )?;
            }
        }
    }

    // Keep base manifest in sync for paths where local and remote already agree (`zl == zr`),
    // e.g. initial sync of two devices with identical files or after resolving a conflict via
    // `RemoteUebernehmen`. Without this, later deletes or one-sided edits would misclassify.
    for (pfad, rem) in &remote.eintraege {
        let stimmt_ueberein = match lokal.eintraege.get(pfad) {
            Some(lok) => {
                lok.geloescht == rem.geloescht && (rem.geloescht || lok.sha256 == rem.sha256)
            }
            None => false,
        };
        if stimmt_ueberein {
            let mut basis_eintrag = rem.clone();
            basis_eintrag.basis_hash = (!rem.geloescht).then(|| rem.sha256.clone());
            neue_basis.eintraege.insert(pfad.clone(), basis_eintrag);
        }
    }

    let geraet_info = GeraeteInfo {
        geraet: optionen.geraet.clone(),
        name: optionen.geraete_name.clone(),
        typ: optionen.geraete_typ.clone(),
        zuletzt_gesehen: jetzt,
    };
    neues_remote
        .geraete
        .insert(optionen.geraet.clone(), geraet_info.clone());
    neue_basis
        .geraete
        .insert(optionen.geraet.clone(), geraet_info);

    speicher.manifest_speichern(&neues_remote)?;
    neue_basis.speichern(basis_manifest_pfad)?;
    Ok(bericht)
}

#[allow(clippy::too_many_arguments)]
fn zusammenfuehren_ausfuehren(
    vault_wurzel: &Path,
    speicher: &dyn SyncSpeicher,
    optionen: &AbgleichOptionen,
    pfad: &str,
    lokal: &SyncManifest,
    basis: &SyncManifest,
    remote: &SyncManifest,
    neues_remote: &mut SyncManifest,
    neue_basis: &mut SyncManifest,
    bericht: &mut AbgleichBericht,
    jetzt: chrono::DateTime<Utc>,
) -> Result<()> {
    let l = lokal.eintraege.get(pfad);
    let r = remote.eintraege.get(pfad);
    let lokal_aktiv = l.is_some_and(|e| !e.geloescht);
    let remote_aktiv = r.is_some_and(|e| !e.geloescht);

    // Edit vs. delete: preserve the live revision so no user edit is silently lost.
    match (lokal_aktiv, remote_aktiv) {
        (true, false) => {
            let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
            let daten = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
            let eintrag = datei_hochladen(
                speicher,
                pfad,
                &daten,
                l.map(|e| e.id.as_str()),
                optionen,
                jetzt,
            )?;
            neues_remote
                .eintraege
                .insert(pfad.to_string(), eintrag.clone());
            neue_basis.eintraege.insert(pfad.to_string(), eintrag);
            bericht.hochgeladen.push(pfad.to_string());
            return Ok(());
        }
        (false, true) => {
            let rem_eintrag = r.expect("remote active");
            let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
            let daten = eintrag_herunterladen(speicher, rem_eintrag, optionen.schluessel.as_ref())?;
            write_atomic(&vollpfad, &daten)?;
            let mut basis_eintrag = rem_eintrag.clone();
            basis_eintrag.basis_hash = Some(rem_eintrag.sha256.clone());
            neue_basis.eintraege.insert(pfad.to_string(), basis_eintrag);
            bericht.heruntergeladen.push(pfad.to_string());
            return Ok(());
        }
        (false, false) => return Ok(()),
        (true, true) => {}
    }

    let rem_eintrag = r.expect("remote active");
    let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
    let lokal_bytes = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
    let remote_bytes = eintrag_herunterladen(speicher, rem_eintrag, optionen.schluessel.as_ref())?;

    let basis_text = basis
        .eintraege
        .get(pfad)
        .filter(|e| !e.geloescht)
        .and_then(|b| eintrag_herunterladen(speicher, b, optionen.schluessel.as_ref()).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .unwrap_or_default();

    if ist_jsonl_log(pfad) {
        if let (Ok(lokal_text), Ok(remote_text)) = (
            String::from_utf8(lokal_bytes.clone()),
            String::from_utf8(remote_bytes.clone()),
        ) {
            let vereinigt = jsonl_vereinigen(&basis_text, &lokal_text, &remote_text);
            write_atomic(&vollpfad, vereinigt.as_bytes())?;
            let eintrag = datei_hochladen(
                speicher,
                pfad,
                vereinigt.as_bytes(),
                l.map(|e| e.id.as_str()),
                optionen,
                jetzt,
            )?;
            neues_remote
                .eintraege
                .insert(pfad.to_string(), eintrag.clone());
            neue_basis.eintraege.insert(pfad.to_string(), eintrag);
            bericht.zusammengefuehrt.push(pfad.to_string());
            return Ok(());
        }
    }

    if ist_text_datei(pfad) {
        if let (Ok(lokal_text), Ok(remote_text)) = (
            String::from_utf8(lokal_bytes),
            String::from_utf8(remote_bytes.clone()),
        ) {
            match drei_wege_merge(&basis_text, &lokal_text, &remote_text) {
                MergeErgebnis::Sauber(merged) => {
                    let snap = papierkorb_mit_krypto(
                        speicher,
                        pfad,
                        jetzt,
                        &remote_bytes,
                        optionen.schluessel.as_ref(),
                    )?;
                    bericht.papierkorb_snapshots.push(snap);
                    write_atomic(&vollpfad, merged.as_bytes())?;
                    let eintrag = datei_hochladen(
                        speicher,
                        pfad,
                        merged.as_bytes(),
                        l.map(|e| e.id.as_str()),
                        optionen,
                        jetzt,
                    )?;
                    neues_remote
                        .eintraege
                        .insert(pfad.to_string(), eintrag.clone());
                    neue_basis.eintraege.insert(pfad.to_string(), eintrag);
                    bericht.zusammengefuehrt.push(pfad.to_string());
                }
                MergeErgebnis::Konflikt { markiert, bloecke } => {
                    // Isolate conflict: keep local file and remote manifest untouched so
                    // all other files continue syncing cleanly.
                    bericht.konflikte.push(Dateikonflikt {
                        pfad: pfad.to_string(),
                        lokal: lokal_text,
                        remote: remote_text,
                        markiert,
                        bloecke,
                        ist_binaer: false,
                    });
                }
            }
            return Ok(());
        }
    }

    // Binary file changed on both sides: report conflict without blocking other files.
    bericht.konflikte.push(Dateikonflikt {
        pfad: pfad.to_string(),
        lokal: String::new(),
        remote: String::new(),
        markiert: String::new(),
        bloecke: Vec::new(),
        ist_binaer: true,
    });
    Ok(())
}

fn datei_hochladen(
    speicher: &dyn SyncSpeicher,
    pfad: &str,
    daten: &[u8],
    bestehende_id: Option<&str>,
    optionen: &AbgleichOptionen,
    jetzt: chrono::DateTime<Utc>,
) -> Result<ManifestEintrag> {
    let zerlegt = zerlegen(daten, optionen.chunk_groesse)?;
    let mut chunk_hashes = Vec::with_capacity(zerlegt.chunks.len());
    for chunk in zerlegt.chunks {
        let schluessel = blob_schluessel(&chunk.sha256)?;
        if !speicher.blob_vorhanden(&schluessel)? {
            let nutzlast = match optionen.schluessel.as_ref() {
                Some(k) => verschluesseln(k, &chunk.daten)?,
                None => chunk.daten,
            };
            speicher.blob_speichern(&schluessel, &nutzlast)?;
        }
        chunk_hashes.push(chunk.sha256);
    }
    Ok(ManifestEintrag {
        id: bestehende_id
            .map(str::to_string)
            .unwrap_or_else(|| ulid::Ulid::new().to_string()),
        pfad: pfad.to_string(),
        sha256: zerlegt.gesamt_sha256.clone(),
        groesse: zerlegt.groesse,
        geaendert: jetzt,
        basis_hash: Some(zerlegt.gesamt_sha256),
        geloescht: false,
        geraet: optionen.geraet.clone(),
        chunks: chunk_hashes,
    })
}

fn eintrag_herunterladen(
    speicher: &dyn SyncSpeicher,
    eintrag: &ManifestEintrag,
    schluessel: Option<&SyncSchluessel>,
) -> Result<Vec<u8>> {
    let mut chunk_daten = Vec::with_capacity(eintrag.chunks.len());
    for hash in &eintrag.chunks {
        let key = blob_schluessel(hash)?;
        let roh = speicher.blob_laden(&key)?;
        let klartext = match schluessel {
            Some(k) => entschluesseln(k, &roh)?,
            None => roh,
        };
        chunk_daten.push(klartext);
    }
    zusammensetzen(&eintrag.sha256, &eintrag.chunks, &chunk_daten)
}

fn papierkorb_mit_krypto(
    speicher: &dyn SyncSpeicher,
    pfad: &str,
    jetzt: chrono::DateTime<Utc>,
    daten: &[u8],
    schluessel: Option<&SyncSchluessel>,
) -> Result<String> {
    let nutzlast = match schluessel {
        Some(k) => verschluesseln(k, daten)?,
        None => daten.to_vec(),
    };
    speicher.papierkorb_sichern(pfad, jetzt, &nutzlast)
}

fn lokalen_stand_scannen(
    vault_wurzel: &Path,
    basis_manifest_pfad: &Path,
    basis: &SyncManifest,
    geraet: &str,
) -> Result<SyncManifest> {
    let mut manifest = SyncManifest::neu();
    let basis_kanon = std::fs::canonicalize(basis_manifest_pfad).ok();
    let mut gefundene = BTreeMap::<String, PathBuf>::new();

    ordner_sammeln(
        vault_wurzel,
        vault_wurzel,
        basis_kanon.as_deref(),
        &mut gefundene,
    )?;

    let jetzt = Utc::now();
    for (rel, voll) in &gefundene {
        let daten = std::fs::read(voll).map_err(io(voll))?;
        let hash = sha256_hex(&daten);
        let alt = basis.eintraege.get(rel);
        manifest.eintraege.insert(
            rel.clone(),
            ManifestEintrag {
                id: alt
                    .map(|e| e.id.clone())
                    .unwrap_or_else(|| ulid::Ulid::new().to_string()),
                pfad: rel.clone(),
                sha256: hash,
                groesse: daten.len() as u64,
                geaendert: jetzt,
                basis_hash: alt.and_then(|e| e.basis_hash.clone()),
                geloescht: false,
                geraet: geraet.to_string(),
                chunks: Vec::new(),
            },
        );
    }

    // Any previously synced live file that disappeared locally becomes a local tombstone.
    for (rel, alt) in &basis.eintraege {
        if !alt.geloescht && !gefundene.contains_key(rel) {
            manifest.eintraege.insert(
                rel.clone(),
                ManifestEintrag {
                    id: alt.id.clone(),
                    pfad: rel.clone(),
                    sha256: String::new(),
                    groesse: 0,
                    geaendert: jetzt,
                    basis_hash: alt.basis_hash.clone(),
                    geloescht: true,
                    geraet: geraet.to_string(),
                    chunks: Vec::new(),
                },
            );
        } else if alt.geloescht && !gefundene.contains_key(rel) {
            manifest.eintraege.insert(rel.clone(), alt.clone());
        }
    }

    Ok(manifest)
}

fn ordner_sammeln(
    wurzel: &Path,
    aktuell: &Path,
    basis_manifest_kanon: Option<&Path>,
    out: &mut BTreeMap<String, PathBuf>,
) -> Result<()> {
    if !aktuell.exists() {
        return Ok(());
    }
    for eintrag in std::fs::read_dir(aktuell).map_err(io(aktuell))? {
        let eintrag = eintrag.map_err(io(aktuell))?;
        let pfad = eintrag.path();
        let meta = std::fs::symlink_metadata(&pfad).map_err(io(&pfad))?;
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = eintrag.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if meta.is_dir() {
            if IGNORIERTE_ORDNER.contains(&name_str) {
                continue;
            }
            ordner_sammeln(wurzel, &pfad, basis_manifest_kanon, out)?;
        } else if meta.is_file() {
            if let Some(bk) = basis_manifest_kanon {
                if std::fs::canonicalize(&pfad).ok().as_deref() == Some(bk) {
                    continue;
                }
            }
            let rel = pfad
                .strip_prefix(wurzel)
                .map_err(|e| Error::Rejected(e.to_string()))?;
            let rel_posix = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            let norm = pfad_pruefen(&rel_posix)?;
            out.insert(norm, pfad);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync_v2::speicher::SpeicherAttrappe;

    #[test]
    fn two_device_sync_with_e2e_offline_edits_conflict_isolation_and_tombstones() {
        let speicher = SpeicherAttrappe::neu();
        let schluessel = SyncSchluessel::neu_zufaellig();

        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let laptop_basis = laptop_dir.path().join(".sync-v2/basis.json");

        let mut pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        pc_opt.schluessel = Some(schluessel.clone());
        pc_opt.chunk_groesse = 64;

        let mut laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");
        laptop_opt.schluessel = Some(schluessel.clone());
        laptop_opt.chunk_groesse = 64;

        // 1. PC creates three files and syncs.
        write_atomic(
            &pc_dir.path().join("notizen/quanten.md"),
            b"Absatz 1\nFormel: E = hf\nAbsatz 3\n",
        )
        .unwrap();
        write_atomic(&pc_dir.path().join("notizen/alt.md"), b"wird geloescht").unwrap();
        write_atomic(
            &pc_dir.path().join("logs/pc-2026-12.jsonl"),
            b"{\"ev\":1}\n",
        )
        .unwrap();

        let b1 = abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        assert_eq!(b1.hochgeladen.len(), 3);
        assert!(b1.konflikte.is_empty());

        // 2. Laptop syncs and receives all 3 files decrypted.
        let b2 = abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();
        assert_eq!(b2.heruntergeladen.len(), 3);
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("notizen/quanten.md")).unwrap(),
            "Absatz 1\nFormel: E = hf\nAbsatz 3\n"
        );

        // 3. Offline concurrent edits:
        //    - Both devices edit the same line in `notizen/quanten.md` (conflict!)
        //    - PC adds a brand-new note `notizen/neu_pc.md` (must NOT be blocked by the conflict!)
        //    - PC deletes `notizen/alt.md` (must propagate as tombstone + trash snapshot!)
        //    - Both devices append to `logs/pc-2026-12.jsonl` (must merge conflict-free!)
        write_atomic(
            &pc_dir.path().join("notizen/quanten.md"),
            b"Absatz 1\nFormel: E = h * nu (PC)\nAbsatz 3\n",
        )
        .unwrap();
        write_atomic(
            &pc_dir.path().join("notizen/neu_pc.md"),
            b"Neue Notiz vom PC",
        )
        .unwrap();
        std::fs::remove_file(pc_dir.path().join("notizen/alt.md")).unwrap();
        write_atomic(
            &pc_dir.path().join("logs/pc-2026-12.jsonl"),
            b"{\"ev\":1}\n{\"ev\":2,\"von\":\"pc\"}\n",
        )
        .unwrap();

        write_atomic(
            &laptop_dir.path().join("notizen/quanten.md"),
            b"Absatz 1\nFormel: E = hbar * omega (Laptop)\nAbsatz 3\n",
        )
        .unwrap();
        write_atomic(
            &laptop_dir.path().join("logs/pc-2026-12.jsonl"),
            b"{\"ev\":1}\n{\"ev\":3,\"von\":\"laptop\"}\n",
        )
        .unwrap();

        // PC syncs first.
        let b3 = abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        assert!(b3.remote_geloescht.contains(&"notizen/alt.md".to_string()));
        assert!(!b3.papierkorb_snapshots.is_empty());

        // Laptop syncs: conflict on `notizen/quanten.md` is reported, while `notizen/neu_pc.md`,
        // tombstone for `notizen/alt.md`, and JSONL merge all succeed without being blocked!
        let b4 = abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();
        assert_eq!(b4.konflikte.len(), 1);
        assert_eq!(b4.konflikte[0].pfad, "notizen/quanten.md");
        assert!(!b4.konflikte[0].ist_binaer);
        assert_eq!(b4.konflikte[0].bloecke.len(), 1);

        assert!(b4
            .heruntergeladen
            .contains(&"notizen/neu_pc.md".to_string()));
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("notizen/neu_pc.md")).unwrap(),
            "Neue Notiz vom PC"
        );
        assert!(b4.lokal_geloescht.contains(&"notizen/alt.md".to_string()));
        assert!(!laptop_dir.path().join("notizen/alt.md").exists());
        assert!(b4
            .zusammengefuehrt
            .contains(&"logs/pc-2026-12.jsonl".to_string()));

        let log_inhalt =
            std::fs::read_to_string(laptop_dir.path().join("logs/pc-2026-12.jsonl")).unwrap();
        assert!(log_inhalt.contains("{\"ev\":1}"));
        assert!(log_inhalt.contains("{\"ev\":2,\"von\":\"pc\"}"));
        assert!(log_inhalt.contains("{\"ev\":3,\"von\":\"laptop\"}"));

        // Trash snapshots exist in the store and are E2E-encrypted (cannot be read as plaintext).
        let snapshots = speicher.papierkorb_eintraege();
        assert!(snapshots.keys().any(|k| k.ends_with("/notizen/alt.md")));
        for roh in snapshots.values() {
            assert_eq!(&roh[..4], b"BFSC");
        }
    }

    #[test]
    fn disjoint_edits_auto_merge_cleanly_across_two_devices() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let laptop_basis = laptop_dir.path().join(".sync-v2/basis.json");

        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        let laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");

        write_atomic(
            &pc_dir.path().join("notizen/thermo.md"),
            b"Kapitel 1\nZeile A\nZeile B\nZeile C\nKapitel 2\n",
        )
        .unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();

        // Disjoint offline edits.
        write_atomic(
            &pc_dir.path().join("notizen/thermo.md"),
            b"Kapitel 1 (PC)\nZeile A\nZeile B\nZeile C\nKapitel 2\n",
        )
        .unwrap();
        write_atomic(
            &laptop_dir.path().join("notizen/thermo.md"),
            b"Kapitel 1\nZeile A\nZeile B\nZeile C\nKapitel 2 (Laptop)\n",
        )
        .unwrap();

        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        let b = abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();
        assert!(b.konflikte.is_empty());
        assert_eq!(b.zusammengefuehrt, vec!["notizen/thermo.md"]);
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("notizen/thermo.md")).unwrap(),
            "Kapitel 1 (PC)\nZeile A\nZeile B\nZeile C\nKapitel 2 (Laptop)\n"
        );
    }

    #[test]
    fn selective_sync_skips_pdfs_without_deleting_them_remotely() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let mobil_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let mobil_basis = mobil_dir.path().join(".sync-v2/basis.json");

        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        let mut mobil_opt = AbgleichOptionen::neu("mobil", "Handy");
        mobil_opt.selektiv.pdfs = false;

        write_atomic(&pc_dir.path().join("skript/buch.pdf"), b"%PDF-1.7 ...").unwrap();
        write_atomic(&pc_dir.path().join("notizen/kurz.md"), b"Hallo").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();

        // First and second sync on mobile must both skip the PDF and never delete it remotely.
        for _ in 0..2 {
            let b = abgleichen(mobil_dir.path(), &mobil_basis, &speicher, &mobil_opt).unwrap();
            assert_eq!(b.uebersprungen, vec!["skript/buch.pdf"]);
            assert!(b.remote_geloescht.is_empty());
            assert!(!mobil_dir.path().join("skript/buch.pdf").exists());
        }
        let remote = speicher.manifest_aktuell().unwrap();
        assert!(!remote.eintraege["skript/buch.pdf"].geloescht);
    }

    #[test]
    fn internal_lern_directory_is_never_synced() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".lern/sync-v2-basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");

        write_atomic(&pc_dir.path().join(".lern/geraet"), b"pc\n").unwrap();
        write_atomic(&pc_dir.path().join(".lern/index.sqlite"), b"sqlite").unwrap();
        write_atomic(&pc_dir.path().join(".lern/sync.json"), b"{}").unwrap();
        write_atomic(&pc_dir.path().join("notizen/sichtbar.md"), b"ok").unwrap();

        let b = abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        assert_eq!(b.hochgeladen, vec!["notizen/sichtbar.md"]);
        let remote = speicher.manifest_aktuell().unwrap();
        assert!(remote.eintraege.keys().all(|k| !k.starts_with(".lern/")));
    }

    #[test]
    fn initial_sync_with_identical_files_updates_basis_for_future_deletes_and_edits() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".lern/basis.json");
        let laptop_basis = laptop_dir.path().join(".lern/basis.json");

        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        let laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");

        // Both devices start with identical vaults (e.g. migrated from Git sync) and empty bases.
        for dir in [pc_dir.path(), laptop_dir.path()] {
            write_atomic(&dir.join("notizen/a.md"), b"gleich A").unwrap();
            write_atomic(&dir.join("notizen/b.md"), b"gleich B").unwrap();
        }

        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        let b_laptop_init =
            abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();
        assert!(b_laptop_init.hochgeladen.is_empty());
        assert!(b_laptop_init.heruntergeladen.is_empty());
        assert!(b_laptop_init.konflikte.is_empty());

        // Laptop deletes `a.md` -> next sync must propagate tombstone (not re-download).
        std::fs::remove_file(laptop_dir.path().join("notizen/a.md")).unwrap();
        // PC edits `b.md` -> Laptop must cleanly download it (not report a false conflict).
        write_atomic(&pc_dir.path().join("notizen/b.md"), b"neu von PC").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();

        let b_laptop_next =
            abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();
        assert_eq!(b_laptop_next.remote_geloescht, vec!["notizen/a.md"]);
        assert_eq!(b_laptop_next.heruntergeladen, vec!["notizen/b.md"]);
        assert!(b_laptop_next.konflikte.is_empty());
        assert!(!laptop_dir.path().join("notizen/a.md").exists());
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("notizen/b.md")).unwrap(),
            "neu von PC"
        );
    }

    #[test]
    fn failed_trash_snapshot_aborts_before_overwriting_or_deleting_remote() {
        let speicher = SpeicherAttrappe::neu();
        let key_ok = SyncSchluessel::neu_zufaellig();
        let key_falsch = SyncSchluessel::neu_zufaellig();

        let pc_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".lern/basis.json");
        let mut pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        pc_opt.schluessel = Some(key_ok.clone());

        write_atomic(&pc_dir.path().join("notizen/geheim.md"), b"original").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        let remote_vorher = speicher.manifest_aktuell().unwrap();

        // Switch to wrong key and edit locally: snapshot decryption fails -> must error without
        // overwriting the remote manifest.
        let mut falsch_opt = AbgleichOptionen::neu("pc", "Desktop");
        falsch_opt.schluessel = Some(key_falsch.clone());
        write_atomic(&pc_dir.path().join("notizen/geheim.md"), b"geaendert").unwrap();
        assert!(abgleichen(pc_dir.path(), &pc_basis, &speicher, &falsch_opt).is_err());
        assert_eq!(speicher.manifest_aktuell().unwrap(), remote_vorher);

        // Delete locally with wrong key: snapshot decryption fails -> must error without
        // tombstoning the remote manifest.
        std::fs::remove_file(pc_dir.path().join("notizen/geheim.md")).unwrap();
        assert!(abgleichen(pc_dir.path(), &pc_basis, &speicher, &falsch_opt).is_err());
        assert_eq!(speicher.manifest_aktuell().unwrap(), remote_vorher);
    }
}
