//! Full Sync v2 synchronization run (`abgleichen`):
//! scans local files, diffs against base & remote manifests, uploads/downloads chunked blobs
//! (optionally E2E-encrypted), performs 3-way merges and JSONL unions, isolates conflicts without
//! blocking other files, and saves 30-day trash snapshots before overwrites or deletions.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::Utc;

use crate::atomic::{retry_rename, wiederhol_art, write_atomic};
use crate::error::{io, Error, Result};
use crate::sync_v2::blob::{
    blob_schluessel, sha256_hex, zerlegen, zusammensetzen, STANDARD_CHUNK_GROESSE,
};
use crate::sync_v2::krypto::{
    entschluesseln, entschluesseln_mit_aad, verschluesseln, verschluesseln_mit_aad, SyncSchluessel,
    FORMAT_MAGIC,
};
use crate::sync_v2::manifest::{
    abgleich_plan, lokalen_pfad_pruefen, pfad_pruefen, Aktion, GeraeteInfo, ManifestEintrag,
    SelektiverSync, SyncManifest, IGNORIERTE_ORDNER,
};
use crate::sync_v2::merge::{
    drei_wege_merge, ist_jsonl_log, ist_text_datei, jsonl_vereinigen, KonfliktBlock, MergeErgebnis,
};
use crate::sync_v2::speicher::SyncSpeicher;

const MANIFEST_AAD: &[u8] = b"manifest";
const PAPIERKORB_AAD: &[u8] = b"papierkorb";
const RACY_MTIME_SCHUTZ: Duration = Duration::from_secs(5);
const GERAET_AUFFRISCH_STUNDEN: i64 = 24;

fn sperr_pfad(vault_wurzel: &Path) -> PathBuf {
    vault_wurzel
        .join(crate::vault::LOCAL_DIR)
        .join("sync-v2.lock")
}

/// Acquires the shared vault write lock (`bruecke::sperr_pfad`), always after `sync-v2.lock`
/// (same order as Git sync and restore) and only around local filesystem read/write phases.
fn vault_sperre(vault_wurzel: &Path) -> Result<crate::bruecke::SchreibSperre> {
    crate::bruecke::sperre_an(
        &crate::bruecke::sperr_pfad(vault_wurzel),
        crate::bruecke::SPERRE_WARTEN,
    )
}

/// Verifies under the vault lock that `vollpfad` still matches what the initial scan saw,
/// so a concurrent app write during network I/O is never overwritten or deleted.
fn pruefe_lokal_unveraendert(
    vollpfad: &Path,
    pfad: &str,
    erwartet: Option<&ManifestEintrag>,
) -> Result<()> {
    let erwartet_hash = erwartet.filter(|e| !e.geloescht).map(|e| e.sha256.as_str());
    match (std::fs::read(vollpfad), erwartet_hash) {
        (Ok(bytes), Some(hash)) if sha256_hex(&bytes) == hash => Ok(()),
        (Err(e), None) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        (Err(e), Some(_)) if e.kind() == std::io::ErrorKind::NotFound => Err(Error::Rejected(
            format!("local file changed during sync: {pfad:?}"),
        )),
        (Ok(_), _) => Err(Error::Rejected(format!(
            "local file changed during sync: {pfad:?}"
        ))),
        (Err(e), _) => Err(io(vollpfad)(e)),
    }
}

/// Deletes `pfad` for a remote tombstone (`entfernen` is `remove_file`), trying again while a
/// virus scanner or indexer briefly holds the file on Windows. Call under the vault lock.
///
/// Every attempt repeats the safety checks, because programs outside the app ignore that lock and
/// may save the file during the wait; `atomic::remove_file` would not notice. A file that is
/// already gone counts as deleted.
fn lokal_loeschen(
    vault_wurzel: &Path,
    pfad: &str,
    erwartet: Option<&ManifestEintrag>,
    mut entfernen: impl FnMut(&Path) -> std::io::Result<()>,
) -> Result<()> {
    let mut versuch = || {
        let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
        let ergebnis = pruefe_lokal_unveraendert(&vollpfad, pfad, erwartet)
            .and_then(|()| entfernen(&vollpfad).map_err(io(&vollpfad)));
        crate::datei_cache::ungueltig(&vollpfad);
        if ergebnis.is_err() && matches!(vollpfad.try_exists(), Ok(false)) {
            return Ok(());
        }
        ergebnis
    };
    let mut wiederholungen = 0;
    loop {
        match versuch() {
            Err(Error::Io { source, .. })
                if retry_rename(wiederhol_art(&source), &mut wiederholungen) => {}
            ergebnis => return ergebnis,
        }
    }
}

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
    let _sperre = crate::bruecke::sperre_an(&sperr_pfad(vault_wurzel), Duration::ZERO)?;

    let basis = SyncManifest::laden(basis_manifest_pfad)?;
    let (remote, erwartete_revision) =
        remote_manifest_laden(speicher, optionen.schluessel.as_ref())?;

    let lokal = lokalen_stand_scannen(vault_wurzel, basis_manifest_pfad, &basis, &optionen.geraet)?;
    let plan = abgleich_plan(&lokal, &basis, &remote, &optionen.selektiv);
    let plan_leer = plan.is_empty();

    let mut neues_remote = remote.clone();
    let mut neue_basis = basis.clone();
    // Tracks only local-only mutations mirroring already-committed remote state so a partial
    // abort or CAS conflict preserves basis progress without claiming uncommitted uploads.
    let mut abgesicherte_basis = basis.clone();
    let mut basis_geaendert = false;
    let mut bericht = AbgleichBericht::default();
    let jetzt = Utc::now();

    let lauf = (|| -> Result<bool> {
        for aktion in plan {
            match aktion {
                Aktion::Hochladen { pfad } => {
                    let daten = {
                        let _vault = vault_sperre(vault_wurzel)?;
                        let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                        std::fs::read(&vollpfad).map_err(io(&vollpfad))?
                    };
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
                    let alt_lokal = {
                        let _vault = vault_sperre(vault_wurzel)?;
                        let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                        if vollpfad.is_file() {
                            Some(std::fs::read(&vollpfad).map_err(io(&vollpfad))?)
                        } else {
                            None
                        }
                    };
                    // Save existing local file to trash before overwriting.
                    if let Some(alt_lokal) = alt_lokal {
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
                    {
                        let _vault = vault_sperre(vault_wurzel)?;
                        let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                        pruefe_lokal_unveraendert(&vollpfad, &pfad, lokal.eintraege.get(&pfad))?;
                        write_atomic(&vollpfad, &daten)?;
                    }
                    let mut basis_eintrag = rem_eintrag.clone();
                    basis_eintrag.basis_hash = Some(rem_eintrag.sha256.clone());
                    abgesicherte_basis
                        .eintraege
                        .insert(pfad.clone(), basis_eintrag.clone());
                    basis_geaendert = true;
                    neue_basis.eintraege.insert(pfad.clone(), basis_eintrag);
                    bericht.heruntergeladen.push(pfad);
                }
                Aktion::LokalLoeschen { pfad } => {
                    let alt_lokal = {
                        let _vault = vault_sperre(vault_wurzel)?;
                        let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad)?;
                        if vollpfad.is_file() {
                            Some(std::fs::read(&vollpfad).map_err(io(&vollpfad))?)
                        } else {
                            None
                        }
                    };
                    if let Some(alt_lokal) = alt_lokal {
                        let snap = papierkorb_mit_krypto(
                            speicher,
                            &pfad,
                            jetzt,
                            &alt_lokal,
                            optionen.schluessel.as_ref(),
                        )?;
                        bericht.papierkorb_snapshots.push(snap);
                        {
                            let _vault = vault_sperre(vault_wurzel)?;
                            lokal_loeschen(vault_wurzel, &pfad, lokal.eintraege.get(&pfad), |p| {
                                std::fs::remove_file(p)
                            })?;
                        }
                    }
                    if let Some(rem_tomb) = remote.eintraege.get(&pfad) {
                        abgesicherte_basis
                            .eintraege
                            .insert(pfad.clone(), rem_tomb.clone());
                        neue_basis.eintraege.insert(pfad.clone(), rem_tomb.clone());
                    } else {
                        abgesicherte_basis.eintraege.remove(&pfad);
                        neue_basis.eintraege.remove(&pfad);
                    }
                    basis_geaendert = true;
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
                        &mut abgesicherte_basis,
                        &mut basis_geaendert,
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

        let geraet_aktuell = remote.geraete.get(&optionen.geraet).is_some_and(|info| {
            info.name == optionen.geraete_name
                && info.typ == optionen.geraete_typ
                && jetzt.signed_duration_since(info.zuletzt_gesehen)
                    < chrono::Duration::hours(GERAET_AUFFRISCH_STUNDEN)
        });
        if plan_leer
            && neues_remote.eintraege == remote.eintraege
            && geraet_aktuell
            && neue_basis == basis
            && basis_manifest_pfad.exists()
        {
            return Ok(false);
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

        remote_manifest_speichern(
            speicher,
            &neues_remote,
            erwartete_revision.as_deref(),
            optionen.schluessel.as_ref(),
        )?;
        Ok(true)
    })();

    let manifest_geschrieben = match lauf {
        Ok(geschrieben) => geschrieben,
        Err(err) => {
            if basis_geaendert {
                let _ = abgesicherte_basis.speichern(basis_manifest_pfad);
            }
            return Err(err);
        }
    };

    if manifest_geschrieben {
        neue_basis.speichern(basis_manifest_pfad)?;
    }
    Ok(bericht)
}

fn basis_text_laden(
    speicher: &dyn SyncSpeicher,
    basis: &SyncManifest,
    pfad: &str,
    schluessel: Option<&SyncSchluessel>,
) -> Result<String> {
    match basis.eintraege.get(pfad).filter(|e| !e.geloescht) {
        None => Ok(String::new()),
        Some(b) => {
            let bytes = eintrag_herunterladen(speicher, b, schluessel)?;
            String::from_utf8(bytes).map_err(|_| {
                Error::Rejected(format!("base revision of {pfad:?} is not valid UTF-8"))
            })
        }
    }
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
    abgesicherte_basis: &mut SyncManifest,
    basis_geaendert: &mut bool,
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
            let daten = {
                let _vault = vault_sperre(vault_wurzel)?;
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
                std::fs::read(&vollpfad).map_err(io(&vollpfad))?
            };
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
            let daten = eintrag_herunterladen(speicher, rem_eintrag, optionen.schluessel.as_ref())?;
            {
                let _vault = vault_sperre(vault_wurzel)?;
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
                pruefe_lokal_unveraendert(&vollpfad, pfad, l)?;
                write_atomic(&vollpfad, &daten)?;
            }
            let mut basis_eintrag = rem_eintrag.clone();
            basis_eintrag.basis_hash = Some(rem_eintrag.sha256.clone());
            abgesicherte_basis
                .eintraege
                .insert(pfad.to_string(), basis_eintrag.clone());
            *basis_geaendert = true;
            neue_basis.eintraege.insert(pfad.to_string(), basis_eintrag);
            bericht.heruntergeladen.push(pfad.to_string());
            return Ok(());
        }
        (false, false) => return Ok(()),
        (true, true) => {}
    }

    let rem_eintrag = r.expect("remote active");
    let remote_bytes = eintrag_herunterladen(speicher, rem_eintrag, optionen.schluessel.as_ref())?;

    if ist_jsonl_log(pfad) {
        if let Ok(remote_text) = String::from_utf8(remote_bytes.clone()) {
            let basis_text = basis_text_laden(speicher, basis, pfad, optionen.schluessel.as_ref())?;
            // Re-read local file, merge, and write atomically under one vault lock so concurrent
            // log appends cannot be lost between read and write_atomic.
            let vereinigt = {
                let _vault = vault_sperre(vault_wurzel)?;
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
                let lokal_bytes = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
                if let Ok(lokal_text) = String::from_utf8(lokal_bytes) {
                    let vereinigt = jsonl_vereinigen(&basis_text, &lokal_text, &remote_text);
                    write_atomic(&vollpfad, vereinigt.as_bytes())?;
                    Some(vereinigt)
                } else {
                    None
                }
            };
            if let Some(vereinigt) = vereinigt {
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
    }

    if ist_text_datei(pfad) {
        if let Ok(remote_text) = String::from_utf8(remote_bytes.clone()) {
            let basis_text = basis_text_laden(speicher, basis, pfad, optionen.schluessel.as_ref())?;
            let ergebnis = {
                let _vault = vault_sperre(vault_wurzel)?;
                let vollpfad = lokalen_pfad_pruefen(vault_wurzel, pfad)?;
                let lokal_bytes = std::fs::read(&vollpfad).map_err(io(&vollpfad))?;
                match String::from_utf8(lokal_bytes) {
                    Ok(lokal_text) => match drei_wege_merge(&basis_text, &lokal_text, &remote_text)
                    {
                        MergeErgebnis::Sauber(merged) => {
                            write_atomic(&vollpfad, merged.as_bytes())?;
                            Some(Ok(merged))
                        }
                        MergeErgebnis::Konflikt { markiert, bloecke } => {
                            Some(Err((lokal_text, markiert, bloecke)))
                        }
                    },
                    Err(_) => None,
                }
            };
            match ergebnis {
                Some(Ok(merged)) => {
                    let snap = papierkorb_mit_krypto(
                        speicher,
                        pfad,
                        jetzt,
                        &remote_bytes,
                        optionen.schluessel.as_ref(),
                    )?;
                    bericht.papierkorb_snapshots.push(snap);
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
                    return Ok(());
                }
                Some(Err((lokal_text, markiert, bloecke))) => {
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
                    return Ok(());
                }
                None => {}
            }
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

/// Loads and verifies the remote Sync v2 manifest, decrypting it when E2E is enabled.
pub fn remote_manifest_laden(
    speicher: &dyn SyncSpeicher,
    schluessel: Option<&SyncSchluessel>,
) -> Result<(SyncManifest, Option<String>)> {
    let Some(stand) = speicher.manifest_roh_laden()? else {
        return Ok((SyncManifest::neu(), None));
    };
    let ist_verschluesselt = stand.daten.starts_with(&FORMAT_MAGIC);
    let json_bytes = match (schluessel, ist_verschluesselt) {
        (Some(k), true) => entschluesseln_mit_aad(k, &stand.daten, MANIFEST_AAD)?,
        (Some(_), false) => {
            return Err(Error::Rejected(
                "remote manifest is not encrypted, but E2E sync key is configured".into(),
            ));
        }
        (None, true) => {
            return Err(Error::Rejected(
                "remote manifest is E2E-encrypted, but no sync key is configured".into(),
            ));
        }
        (None, false) => stand.daten,
    };
    let manifest: SyncManifest = serde_json::from_slice(&json_bytes)?;
    manifest.pruefen()?;
    Ok((manifest, Some(stand.revision)))
}

fn remote_manifest_speichern(
    speicher: &dyn SyncSpeicher,
    manifest: &SyncManifest,
    erwartete_revision: Option<&str>,
    schluessel: Option<&SyncSchluessel>,
) -> Result<String> {
    manifest.pruefen()?;
    let daten = match schluessel {
        Some(k) => {
            let json = serde_json::to_vec(manifest)?;
            verschluesseln_mit_aad(k, &json, MANIFEST_AAD)?
        }
        None => serde_json::to_vec_pretty(manifest)?,
    };
    speicher.manifest_roh_speichern(&daten, erwartete_revision)
}

fn remote_blob_schluessel(
    klartext_sha256: &str,
    schluessel: Option<&SyncSchluessel>,
) -> Result<String> {
    // Validate plaintext hash first so malformed hashes are rejected in both modes.
    let klartext_key = blob_schluessel(klartext_sha256)?;
    match schluessel {
        Some(k) => blob_schluessel(&k.blob_id(klartext_sha256)),
        None => Ok(klartext_key),
    }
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
        let schluessel = remote_blob_schluessel(&chunk.sha256, optionen.schluessel.as_ref())?;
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

/// Downloads, decrypts, reassembles, and integrity-checks all chunks of a manifest entry.
pub fn eintrag_herunterladen(
    speicher: &dyn SyncSpeicher,
    eintrag: &ManifestEintrag,
    schluessel: Option<&SyncSchluessel>,
) -> Result<Vec<u8>> {
    let mut chunk_daten = Vec::with_capacity(eintrag.chunks.len());
    for hash in &eintrag.chunks {
        let key = remote_blob_schluessel(hash, schluessel)?;
        let roh = speicher.blob_laden(&key)?;
        let klartext = match schluessel {
            Some(k) => entschluesseln(k, &roh)?,
            None => roh,
        };
        chunk_daten.push(klartext);
    }
    let daten = zusammensetzen(&eintrag.sha256, &eintrag.chunks, &chunk_daten)?;
    if daten.len() as u64 != eintrag.groesse {
        return Err(Error::Rejected(format!(
            "corrupted blob size for {:?}: manifest claims {} bytes, got {}",
            eintrag.pfad,
            eintrag.groesse,
            daten.len()
        )));
    }
    Ok(daten)
}

#[derive(serde::Serialize, serde::Deserialize)]
struct PapierkorbMeta {
    pfad: String,
}

/// Decrypts an E2E-encrypted trash snapshot envelope and returns `(original_path, file_bytes)`.
pub fn papierkorb_umschlag_oeffnen(
    schluessel: &SyncSchluessel,
    paket: &[u8],
) -> Result<(String, Vec<u8>)> {
    let klartext = entschluesseln_mit_aad(schluessel, paket, PAPIERKORB_AAD)?;
    if klartext.len() < 4 {
        return Err(Error::Rejected("trash envelope is too short".into()));
    }
    let meta_len =
        u32::from_be_bytes([klartext[0], klartext[1], klartext[2], klartext[3]]) as usize;
    let ende = 4usize
        .checked_add(meta_len)
        .ok_or_else(|| Error::Rejected("trash envelope metadata length overflow".into()))?;
    if klartext.len() < ende {
        return Err(Error::Rejected(
            "trash envelope metadata is truncated".into(),
        ));
    }
    let meta: PapierkorbMeta = serde_json::from_slice(&klartext[4..ende])?;
    let pfad = pfad_pruefen(&meta.pfad)?;
    Ok((pfad, klartext[ende..].to_vec()))
}

fn papierkorb_mit_krypto(
    speicher: &dyn SyncSpeicher,
    pfad: &str,
    jetzt: chrono::DateTime<Utc>,
    daten: &[u8],
    schluessel: Option<&SyncSchluessel>,
) -> Result<String> {
    match schluessel {
        Some(k) => {
            let norm = pfad_pruefen(pfad)?;
            let meta_json = serde_json::to_vec(&PapierkorbMeta { pfad: norm })?;
            let meta_len = u32::try_from(meta_json.len())
                .map_err(|_| Error::Rejected("trash metadata too large".into()))?;
            let mut umschlag = Vec::with_capacity(4 + meta_json.len() + daten.len());
            umschlag.extend_from_slice(&meta_len.to_be_bytes());
            umschlag.extend_from_slice(&meta_json);
            umschlag.extend_from_slice(daten);
            let nutzlast = verschluesseln_mit_aad(k, &umschlag, PAPIERKORB_AAD)?;
            let opake_id = format!("{}.bin", ulid::Ulid::new());
            speicher.papierkorb_sichern(&opake_id, jetzt, &nutzlast)
        }
        None => speicher.papierkorb_sichern(pfad, jetzt, daten),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
struct ScanCacheEintrag {
    mtime_ns: i128,
    groesse: u64,
    sha256: String,
}

type ScanCache = BTreeMap<String, ScanCacheEintrag>;

fn scan_cache_pfad(basis_manifest_pfad: &Path) -> PathBuf {
    basis_manifest_pfad.with_file_name("scan-cache.json")
}

fn scan_cache_laden(pfad: &Path) -> ScanCache {
    if std::fs::symlink_metadata(pfad).is_ok_and(|m| m.file_type().is_symlink()) {
        return ScanCache::new();
    }
    std::fs::read(pfad)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn scan_cache_speichern(pfad: &Path, cache: &ScanCache) {
    if std::fs::symlink_metadata(pfad).is_ok_and(|m| m.file_type().is_symlink()) {
        return;
    }
    if let Ok(bytes) = serde_json::to_vec(cache) {
        let _ = write_atomic(pfad, &bytes);
    }
}

fn system_time_ns(t: SystemTime) -> i128 {
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_nanos() as i128,
        Err(e) => -(e.duration().as_nanos() as i128),
    }
}

/// Returns canonical paths for `pfade` that lie inside `vault_wurzel` outside any ignored folder,
/// so `ordner_sammeln` avoids per-file `canonicalize` syscalls in the common case.
fn auszuschliessende_pfade(vault_wurzel: &Path, pfade: &[&Path]) -> Vec<PathBuf> {
    let Ok(wurzel_kanon) = std::fs::canonicalize(vault_wurzel) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for pfad in pfade {
        let Ok(kanon) = std::fs::canonicalize(pfad) else {
            continue;
        };
        let Ok(rel) = kanon.strip_prefix(&wurzel_kanon) else {
            continue;
        };
        let in_ignoriertem_ordner = rel.components().any(|c| {
            c.as_os_str()
                .to_str()
                .is_some_and(|s| IGNORIERTE_ORDNER.iter().any(|o| s.eq_ignore_ascii_case(o)))
        });
        if !in_ignoriertem_ordner {
            out.push(kanon);
        }
    }
    out
}

fn lokalen_stand_scannen(
    vault_wurzel: &Path,
    basis_manifest_pfad: &Path,
    basis: &SyncManifest,
    geraet: &str,
) -> Result<SyncManifest> {
    let mut manifest = SyncManifest::neu();
    let cache_pfad = scan_cache_pfad(basis_manifest_pfad);
    let alter_cache = scan_cache_laden(&cache_pfad);
    let mut neuer_cache = ScanCache::new();
    let auszuschliessen =
        auszuschliessende_pfade(vault_wurzel, &[basis_manifest_pfad, &cache_pfad]);
    let mut gefundene = BTreeMap::<String, (PathBuf, std::fs::Metadata)>::new();

    ordner_sammeln(vault_wurzel, vault_wurzel, &auszuschliessen, &mut gefundene)?;

    let jetzt = Utc::now();
    let jetzt_sys = SystemTime::now();
    for (rel, (voll, meta)) in &gefundene {
        let mtime = meta.modified().ok();
        let mtime_ns = mtime.map(system_time_ns);
        let groesse_meta = meta.len();
        // Only cache or reuse hashes when mtime is strictly older than 5s (racy-mtime guard).
        let ist_stabil = mtime
            .and_then(|m| jetzt_sys.duration_since(m).ok())
            .is_some_and(|alter| alter > RACY_MTIME_SCHUTZ);

        let (hash, groesse) = match (ist_stabil, mtime_ns, alter_cache.get(rel)) {
            (true, Some(ns), Some(eintrag))
                if eintrag.mtime_ns == ns && eintrag.groesse == groesse_meta =>
            {
                neuer_cache.insert(rel.clone(), eintrag.clone());
                (eintrag.sha256.clone(), eintrag.groesse)
            }
            _ => {
                let daten = std::fs::read(voll).map_err(io(voll))?;
                let hash = sha256_hex(&daten);
                let groesse = daten.len() as u64;
                if ist_stabil {
                    if let Some(ns) = mtime_ns {
                        neuer_cache.insert(
                            rel.clone(),
                            ScanCacheEintrag {
                                mtime_ns: ns,
                                groesse,
                                sha256: hash.clone(),
                            },
                        );
                    }
                }
                (hash, groesse)
            }
        };

        let alt = basis.eintraege.get(rel);
        manifest.eintraege.insert(
            rel.clone(),
            ManifestEintrag {
                id: alt
                    .map(|e| e.id.clone())
                    .unwrap_or_else(|| ulid::Ulid::new().to_string()),
                pfad: rel.clone(),
                sha256: hash,
                groesse,
                geaendert: jetzt,
                basis_hash: alt.and_then(|e| e.basis_hash.clone()),
                geloescht: false,
                geraet: geraet.to_string(),
                chunks: Vec::new(),
            },
        );
    }

    if neuer_cache != alter_cache {
        scan_cache_speichern(&cache_pfad, &neuer_cache);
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
    auszuschliessen: &[PathBuf],
    out: &mut BTreeMap<String, (PathBuf, std::fs::Metadata)>,
) -> Result<()> {
    if !aktuell.exists() {
        return Ok(());
    }
    for eintrag in std::fs::read_dir(aktuell).map_err(io(aktuell))? {
        let eintrag = eintrag.map_err(io(aktuell))?;
        let pfad = eintrag.path();
        let meta = match std::fs::symlink_metadata(&pfad) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(io(&pfad)(e)),
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = eintrag.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if meta.is_dir() {
            if IGNORIERTE_ORDNER
                .iter()
                .any(|o| name_str.eq_ignore_ascii_case(o))
            {
                continue;
            }
            ordner_sammeln(wurzel, &pfad, auszuschliessen, out)?;
        } else if meta.is_file() {
            if !auszuschliessen.is_empty() {
                if let Ok(kanon) = std::fs::canonicalize(&pfad) {
                    if auszuschliessen.iter().any(|a| a == &kanon) {
                        continue;
                    }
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
            out.insert(norm, (pfad, meta));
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

        // Trash snapshots exist in the store with opaque keys and E2E-encrypted envelopes.
        let snapshots = speicher.papierkorb_eintraege();
        assert!(!snapshots.is_empty());
        let mut alt_gefunden = false;
        for (k, roh) in &snapshots {
            assert!(k.starts_with("papierkorb/") && k.ends_with(".bin"));
            assert!(
                !k.contains("notizen") && !k.contains("alt.md") && !k.contains("quanten"),
                "leaked path in trash key: {k}"
            );
            assert_eq!(&roh[..4], b"BFSC");
            let (pfad, daten) = papierkorb_umschlag_oeffnen(&schluessel, roh).unwrap();
            if pfad == "notizen/alt.md" && daten == b"wird geloescht" {
                alt_gefunden = true;
            }
        }
        assert!(
            alt_gefunden,
            "expected encrypted trash envelope for notizen/alt.md"
        );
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
        let remote_vorher = speicher.manifest_roh().unwrap();

        // Switch to wrong key and edit locally: manifest/snapshot decryption fails -> must error
        // without overwriting the remote manifest.
        let mut falsch_opt = AbgleichOptionen::neu("pc", "Desktop");
        falsch_opt.schluessel = Some(key_falsch.clone());
        write_atomic(&pc_dir.path().join("notizen/geheim.md"), b"geaendert").unwrap();
        assert!(abgleichen(pc_dir.path(), &pc_basis, &speicher, &falsch_opt).is_err());
        assert_eq!(speicher.manifest_roh().unwrap(), remote_vorher);

        // Delete locally with wrong key: decryption fails -> must error without
        // tombstoning the remote manifest.
        std::fs::remove_file(pc_dir.path().join("notizen/geheim.md")).unwrap();
        assert!(abgleichen(pc_dir.path(), &pc_basis, &speicher, &falsch_opt).is_err());
        assert_eq!(speicher.manifest_roh().unwrap(), remote_vorher);
    }

    #[test]
    fn concurrent_remote_manifest_change_is_rejected_instead_of_overwriting() {
        let speicher = SpeicherAttrappe::neu();
        let mut m1 = SyncManifest::neu();
        let rev1 = speicher.manifest_speichern(&m1, None).unwrap();

        // Device B updates the manifest concurrently to rev2.
        m1.geraete.insert(
            "b".into(),
            GeraeteInfo {
                geraet: "b".into(),
                name: "B".into(),
                typ: "desktop".into(),
                zuletzt_gesehen: Utc::now(),
            },
        );
        let _rev2 = speicher.manifest_speichern(&m1, Some(&rev1)).unwrap();

        // Device A tries to save with stale rev1 -> must fail without overwriting B's update.
        assert!(speicher
            .manifest_speichern(&SyncManifest::neu(), Some(&rev1))
            .is_err());
        assert!(speicher
            .manifest_aktuell()
            .unwrap()
            .geraete
            .contains_key("b"));
    }

    #[test]
    fn abgleichen_rejects_stale_revision_when_remote_changes_mid_sync() {
        use std::sync::atomic::{AtomicBool, Ordering};

        struct ZwischenUpdateSpeicher {
            innen: SpeicherAttrappe,
            eingefuegt: AtomicBool,
        }

        impl SyncSpeicher for ZwischenUpdateSpeicher {
            fn manifest_roh_laden(
                &self,
            ) -> Result<Option<crate::sync_v2::speicher::ManifestRohStand>> {
                let stand = self.innen.manifest_roh_laden()?;
                // Simulate another device committing a new manifest right after we loaded it.
                if let Some(ref s) = stand {
                    if !self.eingefuegt.swap(true, Ordering::SeqCst) {
                        let mut fremd: SyncManifest = serde_json::from_slice(&s.daten)?;
                        fremd.geraete.insert(
                            "fremd".into(),
                            GeraeteInfo {
                                geraet: "fremd".into(),
                                name: "Fremd".into(),
                                typ: "desktop".into(),
                                zuletzt_gesehen: Utc::now(),
                            },
                        );
                        self.innen
                            .manifest_speichern(&fremd, Some(&s.revision))
                            .unwrap();
                    }
                }
                Ok(stand)
            }

            fn manifest_roh_speichern(
                &self,
                daten: &[u8],
                erwartete_revision: Option<&str>,
            ) -> Result<String> {
                self.innen.manifest_roh_speichern(daten, erwartete_revision)
            }

            fn blob_vorhanden(&self, schluessel: &str) -> Result<bool> {
                self.innen.blob_vorhanden(schluessel)
            }

            fn blob_laden(&self, schluessel: &str) -> Result<Vec<u8>> {
                self.innen.blob_laden(schluessel)
            }

            fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> Result<()> {
                self.innen.blob_speichern(schluessel, daten)
            }

            fn papierkorb_sichern(
                &self,
                pfad: &str,
                zeitstempel: chrono::DateTime<Utc>,
                daten: &[u8],
            ) -> Result<String> {
                self.innen.papierkorb_sichern(pfad, zeitstempel, daten)
            }
        }

        let wrapper = ZwischenUpdateSpeicher {
            innen: SpeicherAttrappe::neu(),
            eingefuegt: AtomicBool::new(false),
        };
        let pc_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "PC");

        write_atomic(&pc_dir.path().join("notizen/a.md"), b"v1").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &wrapper, &pc_opt).unwrap();

        // Second sync triggers concurrent remote update during manifest_laden -> CAS must fail
        // and leave the concurrent device's manifest intact.
        write_atomic(&pc_dir.path().join("notizen/a.md"), b"v2").unwrap();
        assert!(abgleichen(pc_dir.path(), &pc_basis, &wrapper, &pc_opt).is_err());
        assert!(wrapper
            .innen
            .manifest_aktuell()
            .unwrap()
            .geraete
            .contains_key("fremd"));
    }

    #[test]
    fn missing_or_undecryptable_base_blob_fails_merge_instead_of_using_empty_base() {
        let speicher = SpeicherAttrappe::neu();
        let key_ok = SyncSchluessel::neu_zufaellig();
        let key_falsch = SyncSchluessel::neu_zufaellig();
        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let laptop_basis = laptop_dir.path().join(".sync-v2/basis.json");
        let mut pc_opt = AbgleichOptionen::neu("pc", "PC");
        pc_opt.schluessel = Some(key_ok.clone());
        let mut laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");
        laptop_opt.schluessel = Some(key_ok.clone());

        write_atomic(&pc_dir.path().join("notizen/a.md"), b"A\nB\nC\n").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();

        write_atomic(&pc_dir.path().join("notizen/a.md"), b"A1\nB\nC\n").unwrap();
        write_atomic(&laptop_dir.path().join("notizen/a.md"), b"A\nB\nC1\n").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();

        // 1. Missing base chunk must fail explicitly instead of falling back to "".
        let orig_basis = SyncManifest::laden(&laptop_basis).unwrap();
        let mut fehlende_basis = orig_basis.clone();
        fehlende_basis
            .eintraege
            .get_mut("notizen/a.md")
            .unwrap()
            .chunks = vec!["0".repeat(64)];
        fehlende_basis.speichern(&laptop_basis).unwrap();
        assert!(abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).is_err());

        // 2. Undecryptable base chunk (encrypted with a different key) must also fail explicitly.
        let fremd_daten = verschluesseln(&key_falsch, b"A\nB\nC\n").unwrap();
        let fremd_hash = sha256_hex(b"A\nB\nC\n");
        let fremd_key = remote_blob_schluessel(&fremd_hash, Some(&key_ok)).unwrap();
        speicher.blob_speichern(&fremd_key, &fremd_daten).unwrap();
        let mut kaputte_basis = orig_basis;
        kaputte_basis
            .eintraege
            .get_mut("notizen/a.md")
            .unwrap()
            .chunks = vec![fremd_hash];
        kaputte_basis.speichern(&laptop_basis).unwrap();
        assert!(abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).is_err());
    }

    #[test]
    fn local_lock_rejects_concurrent_sync_on_same_vault() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "PC");

        let sperre = crate::bruecke::sperre_an(&sperr_pfad(pc_dir.path()), Duration::ZERO).unwrap();
        assert!(abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).is_err());
        drop(sperre);

        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
    }

    #[test]
    fn partial_abort_persists_basis_for_completed_local_downloads() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let laptop_basis = laptop_dir.path().join(".sync-v2/basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "PC");
        let laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");

        write_atomic(&pc_dir.path().join("notizen/a.md"), b"A v1").unwrap();
        write_atomic(&pc_dir.path().join("notizen/z.md"), b"Z\n1\n2\n").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();

        // PC updates a.md (will download on laptop first alphabetically) and z.md (will merge).
        write_atomic(&pc_dir.path().join("notizen/a.md"), b"A v2").unwrap();
        write_atomic(&pc_dir.path().join("notizen/z.md"), b"Z PC\n1\n2\n").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();

        // Laptop edits z.md and has a broken base chunk for z.md so the sync aborts on z.md
        // right after downloading a.md.
        write_atomic(&laptop_dir.path().join("notizen/z.md"), b"Z\n1\n2 Laptop\n").unwrap();
        let mut basis = SyncManifest::laden(&laptop_basis).unwrap();
        basis.eintraege.get_mut("notizen/z.md").unwrap().chunks = vec!["0".repeat(64)];
        basis.speichern(&laptop_basis).unwrap();

        assert!(abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).is_err());

        // a.md was downloaded and its new hash must already be recorded in laptop_basis.
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("notizen/a.md")).unwrap(),
            "A v2"
        );
        let nachher = SyncManifest::laden(&laptop_basis).unwrap();
        assert_eq!(
            nachher.eintraege["notizen/a.md"].sha256,
            sha256_hex(b"A v2")
        );
    }

    #[test]
    fn e2e_sync_hides_manifest_blob_hashes_and_trash_paths_from_remote() {
        let speicher = SpeicherAttrappe::neu();
        let key = SyncSchluessel::neu_zufaellig();
        let a_dir = tempfile::tempdir().unwrap();
        let b_dir = tempfile::tempdir().unwrap();
        let a_basis = a_dir.path().join(".sync-v2/basis.json");
        let b_basis = b_dir.path().join(".sync-v2/basis.json");

        let mut opt_a = AbgleichOptionen::neu("geraet-alpha", "MeinGeheimerDesktop");
        opt_a.schluessel = Some(key.clone());
        let mut opt_b = AbgleichOptionen::neu("geraet-beta", "MeinGeheimerLaptop");
        opt_b.schluessel = Some(key.clone());

        let geheim_inhalt = b"Geheime Tagebuch-Notiz";
        let geheim_hash = sha256_hex(geheim_inhalt);
        let konflikt_v1 = b"Zeile 1\nOriginal\nZeile 3\n";
        let konflikt_hash = sha256_hex(konflikt_v1);

        write_atomic(&a_dir.path().join("privat/tagebuch.md"), geheim_inhalt).unwrap();
        write_atomic(&a_dir.path().join("privat/konflikt.md"), konflikt_v1).unwrap();
        abgleichen(a_dir.path(), &a_basis, &speicher, &opt_a).unwrap();

        // 1. Remote manifest must be encrypted (not plaintext JSON) and leak no metadata.
        assert!(speicher.manifest_aktuell().is_none());
        let manifest_roh = speicher.manifest_roh().unwrap();
        assert_eq!(&manifest_roh[..4], b"BFSC");
        let manifest_lossy = String::from_utf8_lossy(&manifest_roh);
        for verboten in [
            "privat",
            "tagebuch.md",
            "konflikt.md",
            "geraet-alpha",
            "MeinGeheimerDesktop",
            geheim_hash.as_str(),
            konflikt_hash.as_str(),
        ] {
            assert!(
                !manifest_lossy.contains(verboten),
                "remote manifest leaked {verboten:?}"
            );
        }

        // 2. Remote blob keys must use keyed digests, never plaintext SHA-256.
        assert!(!speicher
            .blob_vorhanden(&format!("blobs/{geheim_hash}"))
            .unwrap());
        assert!(!speicher
            .blob_vorhanden(&format!("blobs/{konflikt_hash}"))
            .unwrap());
        assert!(speicher
            .blob_vorhanden(&format!("blobs/{}", key.blob_id(&geheim_hash)))
            .unwrap());
        for blob_key in speicher.blob_schluessel_liste() {
            assert!(!blob_key.contains(&geheim_hash));
            assert!(!blob_key.contains(&konflikt_hash));
        }

        // 3. Second device decrypts everything cleanly.
        let b_sync = abgleichen(b_dir.path(), &b_basis, &speicher, &opt_b).unwrap();
        assert_eq!(b_sync.heruntergeladen.len(), 2);
        assert_eq!(
            std::fs::read(b_dir.path().join("privat/tagebuch.md")).unwrap(),
            geheim_inhalt
        );

        // 4. Delete on A + conflicting edit on A & B -> trash keys hide paths & envelopes decrypt.
        std::fs::remove_file(a_dir.path().join("privat/tagebuch.md")).unwrap();
        write_atomic(
            &a_dir.path().join("privat/konflikt.md"),
            b"Zeile 1\nA-Version\nZeile 3\n",
        )
        .unwrap();
        write_atomic(
            &b_dir.path().join("privat/konflikt.md"),
            b"Zeile 1\nB-Version\nZeile 3\n",
        )
        .unwrap();
        abgleichen(a_dir.path(), &a_basis, &speicher, &opt_a).unwrap();
        let b_after = abgleichen(b_dir.path(), &b_basis, &speicher, &opt_b).unwrap();
        assert_eq!(b_after.lokal_geloescht, vec!["privat/tagebuch.md"]);
        assert_eq!(b_after.konflikte.len(), 1);
        assert_eq!(b_after.konflikte[0].pfad, "privat/konflikt.md");

        let snapshots = speicher.papierkorb_eintraege();
        assert!(!snapshots.is_empty());
        let mut wiederhergestellt = Vec::new();
        for (k, roh) in &snapshots {
            assert!(
                !k.contains("privat") && !k.contains("tagebuch") && !k.contains("konflikt"),
                "trash key leaked path: {k}"
            );
            assert_eq!(&roh[..4], b"BFSC");
            assert!(papierkorb_umschlag_oeffnen(&SyncSchluessel::neu_zufaellig(), roh).is_err());
            wiederhergestellt.push(papierkorb_umschlag_oeffnen(&key, roh).unwrap());
        }
        assert!(wiederhergestellt
            .iter()
            .any(|(p, d)| p == "privat/tagebuch.md" && d == geheim_inhalt));
    }

    #[test]
    fn e2e_manifest_key_mismatch_and_encryption_mode_mismatch_fail_cleanly() {
        // Case 1: Encrypted remote vs. wrong key and vs. unencrypted client.
        let enc_speicher = SpeicherAttrappe::neu();
        let key_a = SyncSchluessel::neu_zufaellig();
        let key_b = SyncSchluessel::neu_zufaellig();
        let dir_a = tempfile::tempdir().unwrap();
        let basis_a = dir_a.path().join(".sync-v2/basis.json");
        let mut opt_a = AbgleichOptionen::neu("a", "A");
        opt_a.schluessel = Some(key_a);
        write_atomic(&dir_a.path().join("notiz.md"), b"geheim").unwrap();
        abgleichen(dir_a.path(), &basis_a, &enc_speicher, &opt_a).unwrap();

        let dir_b = tempfile::tempdir().unwrap();
        let basis_b = dir_b.path().join(".sync-v2/basis.json");
        let mut opt_wrong = AbgleichOptionen::neu("b", "B");
        opt_wrong.schluessel = Some(key_b.clone());
        let err_wrong = abgleichen(dir_b.path(), &basis_b, &enc_speicher, &opt_wrong).unwrap_err();
        assert!(err_wrong.to_string().contains("decryption failed"));

        let opt_plain = AbgleichOptionen::neu("b", "B");
        let err_plain = abgleichen(dir_b.path(), &basis_b, &enc_speicher, &opt_plain).unwrap_err();
        assert!(err_plain.to_string().contains("E2E-encrypted"));

        // Case 2: Unencrypted remote vs. encrypted client.
        let plain_speicher = SpeicherAttrappe::neu();
        let dir_c = tempfile::tempdir().unwrap();
        let basis_c = dir_c.path().join(".sync-v2/basis.json");
        write_atomic(&dir_c.path().join("offen.md"), b"klartext").unwrap();
        abgleichen(dir_c.path(), &basis_c, &plain_speicher, &opt_plain).unwrap();

        let mut opt_enc = AbgleichOptionen::neu("d", "D");
        opt_enc.schluessel = Some(key_b);
        let dir_d = tempfile::tempdir().unwrap();
        let basis_d = dir_d.path().join(".sync-v2/basis.json");
        let err_enc = abgleichen(dir_d.path(), &basis_d, &plain_speicher, &opt_enc).unwrap_err();
        assert!(err_enc.to_string().contains("not encrypted"));
    }

    #[test]
    fn empty_remote_store_uploads_existing_vault_instead_of_deleting_it() {
        let speicher_alt = SpeicherAttrappe::neu();
        let speicher_neu = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");

        write_atomic(&pc_dir.path().join("notizen/wichtig.md"), b"mein vault").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher_alt, &pc_opt).unwrap();

        // Pointing the same vault (with existing basis) at a fresh empty store must upload,
        // never delete local files.
        let bericht = abgleichen(pc_dir.path(), &pc_basis, &speicher_neu, &pc_opt).unwrap();
        assert_eq!(bericht.hochgeladen, vec!["notizen/wichtig.md"]);
        assert!(bericht.lokal_geloescht.is_empty());
        assert_eq!(
            std::fs::read_to_string(pc_dir.path().join("notizen/wichtig.md")).unwrap(),
            "mein vault"
        );
    }

    #[test]
    fn quellen_text_jsonl_stays_conflict_while_device_log_merges() {
        let speicher = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let laptop_basis = laptop_dir.path().join(".sync-v2/basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        let laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");

        write_atomic(
            &pc_dir.path().join("quellen/abc.text.jsonl"),
            b"{\"seite\":1,\"text\":\"alt\"}\n",
        )
        .unwrap();
        write_atomic(
            &pc_dir.path().join("reviews/pc-2026-12.jsonl"),
            b"{\"id\":1}\n",
        )
        .unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();

        // Concurrent edits on both files.
        write_atomic(
            &pc_dir.path().join("quellen/abc.text.jsonl"),
            b"{\"seite\":1,\"text\":\"pc\"}\n",
        )
        .unwrap();
        write_atomic(
            &pc_dir.path().join("reviews/pc-2026-12.jsonl"),
            b"{\"id\":1}\n{\"id\":2}\n",
        )
        .unwrap();
        write_atomic(
            &laptop_dir.path().join("quellen/abc.text.jsonl"),
            b"{\"seite\":1,\"text\":\"laptop\"}\n",
        )
        .unwrap();
        write_atomic(
            &laptop_dir.path().join("reviews/pc-2026-12.jsonl"),
            b"{\"id\":1}\n{\"id\":3}\n",
        )
        .unwrap();

        abgleichen(pc_dir.path(), &pc_basis, &speicher, &pc_opt).unwrap();
        let b = abgleichen(laptop_dir.path(), &laptop_basis, &speicher, &laptop_opt).unwrap();

        assert_eq!(b.zusammengefuehrt, vec!["reviews/pc-2026-12.jsonl"]);
        assert_eq!(b.konflikte.len(), 1);
        assert_eq!(b.konflikte[0].pfad, "quellen/abc.text.jsonl");
        // Local `.text.jsonl` must remain untouched (not line-unioned).
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("quellen/abc.text.jsonl")).unwrap(),
            "{\"seite\":1,\"text\":\"laptop\"}\n"
        );
    }

    #[test]
    fn vault_lock_serializes_local_writes_and_is_not_held_during_network_io() {
        use std::sync::atomic::{AtomicBool, Ordering};

        struct NetzPruefSpeicher {
            innen: SpeicherAttrappe,
            vault_wurzel: PathBuf,
            pruefen_aktiv: AtomicBool,
            sperre_frei_bei_transfer: AtomicBool,
            transfer_gesehen: AtomicBool,
        }

        impl NetzPruefSpeicher {
            fn pruefe_sperre_frei(&self) {
                if !self.pruefen_aktiv.load(Ordering::SeqCst) {
                    return;
                }
                self.transfer_gesehen.store(true, Ordering::SeqCst);
                let frei = crate::bruecke::sperre_an(
                    &crate::bruecke::sperr_pfad(&self.vault_wurzel),
                    Duration::ZERO,
                )
                .is_ok();
                if !frei {
                    self.sperre_frei_bei_transfer.store(false, Ordering::SeqCst);
                }
            }
        }

        impl SyncSpeicher for NetzPruefSpeicher {
            fn manifest_roh_laden(
                &self,
            ) -> Result<Option<crate::sync_v2::speicher::ManifestRohStand>> {
                self.pruefe_sperre_frei();
                self.innen.manifest_roh_laden()
            }
            fn manifest_roh_speichern(
                &self,
                daten: &[u8],
                erwartete_revision: Option<&str>,
            ) -> Result<String> {
                self.pruefe_sperre_frei();
                self.innen.manifest_roh_speichern(daten, erwartete_revision)
            }
            fn blob_vorhanden(&self, schluessel: &str) -> Result<bool> {
                self.pruefe_sperre_frei();
                self.innen.blob_vorhanden(schluessel)
            }
            fn blob_laden(&self, schluessel: &str) -> Result<Vec<u8>> {
                self.pruefe_sperre_frei();
                self.innen.blob_laden(schluessel)
            }
            fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> Result<()> {
                self.pruefe_sperre_frei();
                self.innen.blob_speichern(schluessel, daten)
            }
            fn papierkorb_sichern(
                &self,
                pfad: &str,
                zeitstempel: chrono::DateTime<Utc>,
                daten: &[u8],
            ) -> Result<String> {
                self.pruefe_sperre_frei();
                self.innen.papierkorb_sichern(pfad, zeitstempel, daten)
            }
        }

        let innen = SpeicherAttrappe::neu();
        let pc_dir = tempfile::tempdir().unwrap();
        let laptop_dir = tempfile::tempdir().unwrap();
        let pc_basis = pc_dir.path().join(".sync-v2/basis.json");
        let laptop_basis = laptop_dir.path().join(".sync-v2/basis.json");
        let pc_opt = AbgleichOptionen::neu("pc", "Desktop");
        let laptop_opt = AbgleichOptionen::neu("laptop", "Laptop");

        write_atomic(&pc_dir.path().join("notizen/a.md"), b"vom pc").unwrap();
        abgleichen(pc_dir.path(), &pc_basis, &innen, &pc_opt).unwrap();

        let wrapper = NetzPruefSpeicher {
            innen,
            vault_wurzel: laptop_dir.path().to_path_buf(),
            pruefen_aktiv: AtomicBool::new(false),
            sperre_frei_bei_transfer: AtomicBool::new(true),
            transfer_gesehen: AtomicBool::new(false),
        };

        // 1. Holding the shared vault lock must block abgleichen until released.
        let gestartet = AtomicBool::new(false);
        let fertig = AtomicBool::new(false);
        std::thread::scope(|s| {
            let sperre = crate::bruecke::sperre_an(
                &crate::bruecke::sperr_pfad(laptop_dir.path()),
                Duration::ZERO,
            )
            .unwrap();
            s.spawn(|| {
                gestartet.store(true, Ordering::SeqCst);
                abgleichen(laptop_dir.path(), &laptop_basis, &wrapper, &laptop_opt).unwrap();
                fertig.store(true, Ordering::SeqCst);
            });

            while !gestartet.load(Ordering::SeqCst) {
                std::thread::yield_now();
            }
            std::thread::sleep(Duration::from_millis(120));
            assert!(
                !fertig.load(Ordering::SeqCst),
                "abgleichen ran past a held vault lock"
            );
            assert!(!laptop_dir.path().join("notizen/a.md").exists());
            drop(sperre);
            wrapper.pruefen_aktiv.store(true, Ordering::SeqCst);
        });

        assert!(fertig.load(Ordering::SeqCst));
        assert_eq!(
            std::fs::read_to_string(laptop_dir.path().join("notizen/a.md")).unwrap(),
            "vom pc"
        );
        // 2. The vault lock must never be held during remote storage calls.
        assert!(wrapper.transfer_gesehen.load(Ordering::SeqCst));
        assert!(
            wrapper.sperre_frei_bei_transfer.load(Ordering::SeqCst),
            "vault lock was held during network I/O"
        );
    }

    #[test]
    fn ordner_sammeln_ignoriert_ordner_case_insensitiv() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".GIT")).unwrap();
        std::fs::write(dir.path().join(".GIT/config"), "intern").unwrap();
        std::fs::create_dir_all(dir.path().join(".Obsidian")).unwrap();
        std::fs::write(dir.path().join(".Obsidian/workspace.json"), "{}").unwrap();
        std::fs::create_dir_all(dir.path().join("notizen")).unwrap();
        std::fs::write(dir.path().join("notizen/a.md"), "hallo").unwrap();

        let mut out = BTreeMap::new();
        ordner_sammeln(dir.path(), dir.path(), &[], &mut out).unwrap();
        assert_eq!(
            out.keys().cloned().collect::<Vec<_>>(),
            vec!["notizen/a.md"]
        );
    }

    #[test]
    fn toctou_local_edit_during_download_or_delete_aborts_without_data_loss() {
        use std::sync::atomic::{AtomicBool, Ordering};

        struct StoerSpeicher {
            inner: SpeicherAttrappe,
            ziel_pfad: PathBuf,
            neuer_inhalt: Vec<u8>,
            ausgeloest: AtomicBool,
            bei_papierkorb: bool,
        }

        impl SyncSpeicher for StoerSpeicher {
            fn manifest_roh_laden(
                &self,
            ) -> Result<Option<crate::sync_v2::speicher::ManifestRohStand>> {
                self.inner.manifest_roh_laden()
            }
            fn manifest_roh_speichern(
                &self,
                daten: &[u8],
                erwartete_revision: Option<&str>,
            ) -> Result<String> {
                self.inner.manifest_roh_speichern(daten, erwartete_revision)
            }
            fn blob_vorhanden(&self, schluessel: &str) -> Result<bool> {
                self.inner.blob_vorhanden(schluessel)
            }
            fn blob_laden(&self, schluessel: &str) -> Result<Vec<u8>> {
                let daten = self.inner.blob_laden(schluessel)?;
                if !self.bei_papierkorb && !self.ausgeloest.swap(true, Ordering::SeqCst) {
                    std::fs::write(&self.ziel_pfad, &self.neuer_inhalt).unwrap();
                }
                Ok(daten)
            }
            fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> Result<()> {
                self.inner.blob_speichern(schluessel, daten)
            }
            fn papierkorb_sichern(
                &self,
                pfad: &str,
                zeitstempel: chrono::DateTime<Utc>,
                daten: &[u8],
            ) -> Result<String> {
                let res = self.inner.papierkorb_sichern(pfad, zeitstempel, daten)?;
                if self.bei_papierkorb && !self.ausgeloest.swap(true, Ordering::SeqCst) {
                    std::fs::write(&self.ziel_pfad, &self.neuer_inhalt).unwrap();
                }
                Ok(res)
            }
        }

        // Case 1: Local file changes concurrently while a remote update is being downloaded.
        let v_a = tempfile::tempdir().unwrap();
        let v_b = tempfile::tempdir().unwrap();
        let basis_a = v_a.path().join(".lern/sync-basis.json");
        let basis_b = v_b.path().join(".lern/sync-basis.json");
        let ram = SpeicherAttrappe::neu();

        std::fs::create_dir_all(v_a.path().join("notizen")).unwrap();
        std::fs::write(v_a.path().join("notizen/a.md"), "v1").unwrap();
        abgleichen(v_a.path(), &basis_a, &ram, &AbgleichOptionen::neu("a", "A")).unwrap();
        abgleichen(v_b.path(), &basis_b, &ram, &AbgleichOptionen::neu("b", "B")).unwrap();

        // Device A updates notizen/a.md -> v2.
        std::fs::write(v_a.path().join("notizen/a.md"), "v2-remote").unwrap();
        abgleichen(v_a.path(), &basis_a, &ram, &AbgleichOptionen::neu("a", "A")).unwrap();

        // While Device B downloads v2, a concurrent local write changes notizen/a.md on B.
        let stoerer_dl = StoerSpeicher {
            inner: ram,
            ziel_pfad: v_b.path().join("notizen/a.md"),
            neuer_inhalt: b"lokal-waehrend-download".to_vec(),
            ausgeloest: AtomicBool::new(false),
            bei_papierkorb: false,
        };
        let err = abgleichen(
            v_b.path(),
            &basis_b,
            &stoerer_dl,
            &AbgleichOptionen::neu("b", "B"),
        )
        .unwrap_err();
        assert!(err.to_string().contains("local file changed"), "{err}");
        assert_eq!(
            std::fs::read_to_string(v_b.path().join("notizen/a.md")).unwrap(),
            "lokal-waehrend-download"
        );

        // Case 2: Local file changes concurrently before LokalLoeschen removes it.
        let ram2 = stoerer_dl.inner;
        std::fs::write(v_b.path().join("notizen/a.md"), "v2-remote").unwrap();
        abgleichen(
            v_b.path(),
            &basis_b,
            &ram2,
            &AbgleichOptionen::neu("b", "B"),
        )
        .unwrap();
        std::fs::remove_file(v_a.path().join("notizen/a.md")).unwrap();
        abgleichen(
            v_a.path(),
            &basis_a,
            &ram2,
            &AbgleichOptionen::neu("a", "A"),
        )
        .unwrap();

        let stoerer_del = StoerSpeicher {
            inner: ram2,
            ziel_pfad: v_b.path().join("notizen/a.md"),
            neuer_inhalt: b"lokal-gerettet".to_vec(),
            ausgeloest: AtomicBool::new(false),
            bei_papierkorb: true,
        };
        let err = abgleichen(
            v_b.path(),
            &basis_b,
            &stoerer_del,
            &AbgleichOptionen::neu("b", "B"),
        )
        .unwrap_err();
        assert!(err.to_string().contains("local file changed"), "{err}");
        assert_eq!(
            std::fs::read_to_string(v_b.path().join("notizen/a.md")).unwrap(),
            "lokal-gerettet"
        );
    }

    /// A vault with `notizen/a.md` = "v1" and the manifest entry the scan would record for it.
    fn vault_mit_notiz() -> (tempfile::TempDir, PathBuf, ManifestEintrag) {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("notizen/a.md");
        write_atomic(&datei, b"v1").unwrap();
        let basis = dir.path().join(".sync-v2/basis.json");
        let mut lokal =
            lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "a").unwrap();
        let eintrag = lokal.eintraege.remove("notizen/a.md").unwrap();
        (dir, datei, eintrag)
    }

    fn zugriff_verweigert() -> std::io::Error {
        std::io::Error::from(std::io::ErrorKind::PermissionDenied)
    }

    #[test]
    fn local_delete_retries_while_access_is_denied_and_drops_the_cached_file() {
        let (dir, datei, eintrag) = vault_mit_notiz();
        crate::datei_cache::lies_bytes_pfad(&datei).unwrap();
        assert!(crate::datei_cache::global_enthaelt(&datei));

        let mut aufrufe = 0;
        lokal_loeschen(dir.path(), "notizen/a.md", Some(&eintrag), |p| {
            aufrufe += 1;
            if aufrufe < 3 {
                return Err(zugriff_verweigert());
            }
            std::fs::remove_file(p)
        })
        .unwrap();
        assert_eq!(aufrufe, 3);
        assert!(!datei.exists());
        assert!(!crate::datei_cache::global_enthaelt(&datei));
    }

    #[test]
    fn local_delete_gives_up_on_lasting_and_other_errors() {
        let (dir, datei, eintrag) = vault_mit_notiz();
        for (art, erwartet) in [
            (std::io::ErrorKind::PermissionDenied, 6),
            (std::io::ErrorKind::InvalidInput, 1),
        ] {
            let mut aufrufe = 0;
            let err = lokal_loeschen(dir.path(), "notizen/a.md", Some(&eintrag), |_| {
                aufrufe += 1;
                Err(std::io::Error::from(art))
            })
            .unwrap_err();
            assert!(
                matches!(&err, Error::Io { source, .. } if source.kind() == art),
                "{err}"
            );
            assert_eq!(aufrufe, erwartet, "{art:?}");
            assert_eq!(std::fs::read(&datei).unwrap(), b"v1");
        }
    }

    #[test]
    fn local_delete_accepts_a_file_that_is_already_gone() {
        // Gone before the check, and gone between the check and the removal.
        let (dir, datei, eintrag) = vault_mit_notiz();
        std::fs::remove_file(&datei).unwrap();
        lokal_loeschen(dir.path(), "notizen/a.md", Some(&eintrag), |p| {
            std::fs::remove_file(p)
        })
        .unwrap();

        let (dir, datei, eintrag) = vault_mit_notiz();
        lokal_loeschen(dir.path(), "notizen/a.md", Some(&eintrag), |p| {
            std::fs::remove_file(p).unwrap();
            std::fs::remove_file(p)
        })
        .unwrap();
        assert!(!datei.exists());
    }

    #[test]
    fn local_delete_keeps_a_file_edited_between_two_attempts() {
        let (dir, datei, eintrag) = vault_mit_notiz();
        let mut aufrufe = 0;
        let err = lokal_loeschen(dir.path(), "notizen/a.md", Some(&eintrag), |p| {
            aufrufe += 1;
            if aufrufe == 1 {
                std::fs::write(p, "neu").unwrap();
                return Err(zugriff_verweigert());
            }
            std::fs::remove_file(p)
        })
        .unwrap_err();
        assert!(err.to_string().contains("local file changed"), "{err}");
        assert_eq!(aufrufe, 1);
        assert_eq!(std::fs::read_to_string(&datei).unwrap(), "neu");
    }

    /// A scanner holding the file without any sharing blocks even the check's read (os error 32).
    #[cfg(windows)]
    #[test]
    fn local_delete_waits_for_a_briefly_locked_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let (dir, datei, eintrag) = vault_mit_notiz();
        let gesperrt = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&datei)
            .unwrap();
        assert_eq!(std::fs::read(&datei).unwrap_err().raw_os_error(), Some(32));
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(gesperrt);
        });
        lokal_loeschen(dir.path(), "notizen/a.md", Some(&eintrag), |p| {
            std::fs::remove_file(p)
        })
        .unwrap();
        frei.join().unwrap();
        assert!(!datei.exists());
    }

    /// A file that stays undeletable aborts the run, and the stored base must still list it as
    /// live, so the next run deletes it instead of uploading it again.
    #[test]
    fn undeletable_file_stays_live_in_the_base_until_a_later_run_deletes_it() {
        let speicher = SpeicherAttrappe::neu();
        let (a_dir, a_datei, _) = vault_mit_notiz();
        let b_dir = tempfile::tempdir().unwrap();
        let a_basis = a_dir.path().join(".sync-v2/basis.json");
        let b_basis = b_dir.path().join(".sync-v2/basis.json");
        let a_opt = AbgleichOptionen::neu("a", "A");
        let b_opt = AbgleichOptionen::neu("b", "B");
        abgleichen(a_dir.path(), &a_basis, &speicher, &a_opt).unwrap();
        abgleichen(b_dir.path(), &b_basis, &speicher, &b_opt).unwrap();
        std::fs::remove_file(&a_datei).unwrap();
        abgleichen(a_dir.path(), &a_basis, &speicher, &a_opt).unwrap();

        let b_datei = b_dir.path().join("notizen/a.md");
        // Readable for the scan, but not deletable.
        #[cfg(windows)]
        let sperre = {
            use std::os::windows::fs::OpenOptionsExt;
            const FILE_SHARE_READ: u32 = 1;
            std::fs::OpenOptions::new()
                .read(true)
                .share_mode(FILE_SHARE_READ)
                .open(&b_datei)
                .unwrap()
        };
        #[cfg(unix)]
        let ordner = b_datei.parent().unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(ordner, std::fs::Permissions::from_mode(0o555)).unwrap();
            // root ignores directory permissions, so nothing would block the delete.
            if std::fs::write(ordner.join("probe"), "").is_ok() {
                return;
            }
        }

        let err = abgleichen(b_dir.path(), &b_basis, &speicher, &b_opt).unwrap_err();
        assert!(matches!(err, Error::Io { .. }), "{err}");
        assert_eq!(std::fs::read(&b_datei).unwrap(), b"v1");
        let basis = SyncManifest::laden(&b_basis).unwrap();
        assert!(!basis.eintraege["notizen/a.md"].geloescht);

        #[cfg(windows)]
        drop(sperre);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(ordner, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let bericht = abgleichen(b_dir.path(), &b_basis, &speicher, &b_opt).unwrap();
        assert_eq!(bericht.lokal_geloescht, ["notizen/a.md"]);
        assert!(!b_datei.exists());
    }

    #[test]
    fn edit_vs_delete_preserves_live_edit_in_both_directions() {
        let v_a = tempfile::tempdir().unwrap();
        let v_b = tempfile::tempdir().unwrap();
        let basis_a = v_a.path().join(".lern/sync-basis.json");
        let basis_b = v_b.path().join(".lern/sync-basis.json");
        let speicher = SpeicherAttrappe::neu();

        std::fs::create_dir_all(v_a.path().join("notizen")).unwrap();
        std::fs::write(v_a.path().join("notizen/eins.md"), "basis-1").unwrap();
        std::fs::write(v_a.path().join("notizen/zwei.md"), "basis-2").unwrap();
        abgleichen(
            v_a.path(),
            &basis_a,
            &speicher,
            &AbgleichOptionen::neu("a", "A"),
        )
        .unwrap();
        abgleichen(
            v_b.path(),
            &basis_b,
            &speicher,
            &AbgleichOptionen::neu("b", "B"),
        )
        .unwrap();

        // Device A deletes eins.md and edits zwei.md.
        std::fs::remove_file(v_a.path().join("notizen/eins.md")).unwrap();
        std::fs::write(v_a.path().join("notizen/zwei.md"), "a-edit-zwei").unwrap();
        abgleichen(
            v_a.path(),
            &basis_a,
            &speicher,
            &AbgleichOptionen::neu("a", "A"),
        )
        .unwrap();

        // Device B edits eins.md (local edit vs remote delete) and deletes zwei.md (local delete vs remote edit).
        std::fs::write(v_b.path().join("notizen/eins.md"), "b-edit-eins").unwrap();
        std::fs::remove_file(v_b.path().join("notizen/zwei.md")).unwrap();
        let bericht = abgleichen(
            v_b.path(),
            &basis_b,
            &speicher,
            &AbgleichOptionen::neu("b", "B"),
        )
        .unwrap();

        assert!(bericht.hochgeladen.contains(&"notizen/eins.md".to_string()));
        assert!(bericht
            .heruntergeladen
            .contains(&"notizen/zwei.md".to_string()));
        assert_eq!(
            std::fs::read_to_string(v_b.path().join("notizen/eins.md")).unwrap(),
            "b-edit-eins"
        );
        assert_eq!(
            std::fs::read_to_string(v_b.path().join("notizen/zwei.md")).unwrap(),
            "a-edit-zwei"
        );

        // Next sync on A receives B's preserved edit for eins.md.
        abgleichen(
            v_a.path(),
            &basis_a,
            &speicher,
            &AbgleichOptionen::neu("a", "A"),
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(v_a.path().join("notizen/eins.md")).unwrap(),
            "b-edit-eins"
        );
    }

    #[test]
    fn corrupt_or_zero_byte_manifests_and_blobs_fail_without_overwriting_valid_data() {
        let speicher = SpeicherAttrappe::neu();
        let vault = tempfile::tempdir().unwrap();
        let basis = vault.path().join(".sync-v2/basis.json");
        let opt = AbgleichOptionen::neu("pc", "Desktop");

        write_atomic(&vault.path().join("notizen/wertvoll.md"), b"wichtig").unwrap();
        abgleichen(vault.path(), &basis, &speicher, &opt).unwrap();

        // 1. 0-byte local basis manifest must error and never overwrite local or remote data.
        std::fs::write(&basis, b"").unwrap();
        assert!(abgleichen(vault.path(), &basis, &speicher, &opt).is_err());
        assert_eq!(
            std::fs::read_to_string(vault.path().join("notizen/wertvoll.md")).unwrap(),
            "wichtig"
        );
        assert!(speicher.manifest_aktuell().is_some());

        // 2. Truncated local basis manifest must also error cleanly.
        std::fs::write(&basis, b"{\"schema\": 1, \"eintraege\":").unwrap();
        assert!(abgleichen(vault.path(), &basis, &speicher, &opt).is_err());

        // 3. 0-byte remote manifest (plaintext & E2E) must error without overwriting local files.
        let basis2 = vault.path().join(".sync-v2/basis2.json");
        let speicher_leer = SpeicherAttrappe::neu();
        speicher_leer.manifest_roh_speichern(b"", None).unwrap();
        assert!(abgleichen(vault.path(), &basis2, &speicher_leer, &opt).is_err());
        let mut opt_e2e = opt.clone();
        opt_e2e.schluessel = Some(SyncSchluessel::neu_zufaellig());
        assert!(abgleichen(vault.path(), &basis2, &speicher_leer, &opt_e2e).is_err());
        assert_eq!(speicher_leer.manifest_roh(), Some(Vec::new()));

        // 4. Truncated remote JSON manifest must error cleanly.
        let speicher_kaputt = SpeicherAttrappe::neu();
        speicher_kaputt
            .manifest_roh_speichern(b"{\"schema\": 1, \"eintraege\": {", None)
            .unwrap();
        assert!(abgleichen(vault.path(), &basis2, &speicher_kaputt, &opt).is_err());

        // 5. Forged blob size in remote manifest must be rejected before overwriting local data.
        let speicher_groesse = SpeicherAttrappe::neu();
        let inhalt = b"echte daten";
        let hash = sha256_hex(inhalt);
        speicher_groesse
            .blob_speichern(&blob_schluessel(&hash).unwrap(), inhalt)
            .unwrap();
        let mut m = SyncManifest::neu();
        m.eintraege.insert(
            "notizen/wertvoll.md".into(),
            ManifestEintrag {
                id: ulid::Ulid::new().to_string(),
                pfad: "notizen/wertvoll.md".into(),
                sha256: hash.clone(),
                groesse: 0, // Forged size (actual is 11 bytes).
                geaendert: chrono::DateTime::from_timestamp(0, 0).unwrap(),
                basis_hash: None,
                geloescht: false,
                geraet: "remote".into(),
                chunks: vec![hash],
            },
        );
        speicher_groesse.manifest_speichern(&m, None).unwrap();
        let laptop = tempfile::tempdir().unwrap();
        let laptop_basis = laptop.path().join(".sync-v2/basis.json");
        assert!(abgleichen(laptop.path(), &laptop_basis, &speicher_groesse, &opt).is_err());
        assert!(!laptop.path().join("notizen/wertvoll.md").exists());
    }

    #[test]
    fn zero_byte_vault_file_and_backwards_remote_timestamps_sync_cleanly() {
        let speicher = SpeicherAttrappe::neu();
        let v_a = tempfile::tempdir().unwrap();
        let v_b = tempfile::tempdir().unwrap();
        let basis_a = v_a.path().join(".sync-v2/basis.json");
        let basis_b = v_b.path().join(".sync-v2/basis.json");

        // 0-byte local file syncs cleanly to device B.
        write_atomic(&v_a.path().join("notizen/leer.md"), b"").unwrap();
        abgleichen(
            v_a.path(),
            &basis_a,
            &speicher,
            &AbgleichOptionen::neu("a", "A"),
        )
        .unwrap();

        // Rewrite remote manifest timestamp to epoch 0 (backwards clock).
        let stand = speicher.manifest_laden().unwrap().unwrap();
        let mut m = stand.manifest;
        for e in m.eintraege.values_mut() {
            e.geaendert = chrono::DateTime::from_timestamp(0, 0).unwrap();
        }
        speicher
            .manifest_speichern(&m, Some(&stand.revision))
            .unwrap();

        let b = abgleichen(
            v_b.path(),
            &basis_b,
            &speicher,
            &AbgleichOptionen::neu("b", "B"),
        )
        .unwrap();
        assert_eq!(b.heruntergeladen, vec!["notizen/leer.md".to_string()]);
        assert_eq!(
            std::fs::read(v_b.path().join("notizen/leer.md")).unwrap(),
            b""
        );
    }

    #[cfg(unix)]
    #[test]
    fn sync_download_rejects_local_symlink_escape() {
        let speicher = SpeicherAttrappe::neu();
        let v_a = tempfile::tempdir().unwrap();
        let v_b = tempfile::tempdir().unwrap();
        let aussen = tempfile::tempdir().unwrap();
        let basis_a = v_a.path().join(".sync-v2/basis.json");
        let basis_b = v_b.path().join(".sync-v2/basis.json");

        write_atomic(&v_a.path().join("notizen/ziel.md"), b"remote-inhalt").unwrap();
        abgleichen(
            v_a.path(),
            &basis_a,
            &speicher,
            &AbgleichOptionen::neu("a", "A"),
        )
        .unwrap();

        // Device B has a symlink directory `notizen -> aussen`.
        std::os::unix::fs::symlink(aussen.path(), v_b.path().join("notizen")).unwrap();
        assert!(abgleichen(
            v_b.path(),
            &basis_b,
            &speicher,
            &AbgleichOptionen::neu("b", "B")
        )
        .is_err());
        assert!(!aussen.path().join("ziel.md").exists());
    }

    fn setze_mtime(pfad: &Path, zeit: std::time::SystemTime) {
        let f = std::fs::OpenOptions::new().write(true).open(pfad).unwrap();
        f.set_modified(zeit).unwrap();
    }

    #[test]
    fn warm_noop_abgleichen_skips_manifest_put_and_basis_rewrite_until_24h_elapsed() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct ZaehlSpeicher {
            innen: SpeicherAttrappe,
            manifest_puts: AtomicUsize,
        }

        impl SyncSpeicher for ZaehlSpeicher {
            fn manifest_roh_laden(
                &self,
            ) -> Result<Option<crate::sync_v2::speicher::ManifestRohStand>> {
                self.innen.manifest_roh_laden()
            }
            fn manifest_roh_speichern(
                &self,
                daten: &[u8],
                erwartete_revision: Option<&str>,
            ) -> Result<String> {
                self.manifest_puts.fetch_add(1, Ordering::SeqCst);
                self.innen.manifest_roh_speichern(daten, erwartete_revision)
            }
            fn blob_vorhanden(&self, schluessel: &str) -> Result<bool> {
                self.innen.blob_vorhanden(schluessel)
            }
            fn blob_laden(&self, schluessel: &str) -> Result<Vec<u8>> {
                self.innen.blob_laden(schluessel)
            }
            fn blob_speichern(&self, schluessel: &str, daten: &[u8]) -> Result<()> {
                self.innen.blob_speichern(schluessel, daten)
            }
            fn papierkorb_sichern(
                &self,
                pfad: &str,
                zeitstempel: chrono::DateTime<Utc>,
                daten: &[u8],
            ) -> Result<String> {
                self.innen.papierkorb_sichern(pfad, zeitstempel, daten)
            }
        }

        let speicher = ZaehlSpeicher {
            innen: SpeicherAttrappe::neu(),
            manifest_puts: AtomicUsize::new(0),
        };
        let dir = tempfile::tempdir().unwrap();
        let basis = dir.path().join(".sync-v2/basis.json");
        let cache = dir.path().join(".sync-v2/scan-cache.json");
        let opt = AbgleichOptionen::neu("pc", "Desktop");

        let datei = dir.path().join("notizen/a.md");
        write_atomic(&datei, b"unveraendert").unwrap();
        let alt = std::time::SystemTime::now() - Duration::from_secs(60);
        setze_mtime(&datei, alt);

        // 1. Initial sync uploads the file and writes remote manifest, basis, and scan cache.
        let b1 = abgleichen(dir.path(), &basis, &speicher, &opt).unwrap();
        assert_eq!(b1.hochgeladen, vec!["notizen/a.md"]);
        assert_eq!(speicher.manifest_puts.load(Ordering::SeqCst), 1);
        assert!(basis.exists());
        assert!(cache.exists());

        setze_mtime(&basis, alt);
        setze_mtime(&cache, alt);
        let basis_mtime_vorher = std::fs::metadata(&basis).unwrap().modified().unwrap();
        let cache_mtime_vorher = std::fs::metadata(&cache).unwrap().modified().unwrap();

        // 2. Warm no-op sync: 0 manifest PUTs, basis and scan cache must not be rewritten.
        let b2 = abgleichen(dir.path(), &basis, &speicher, &opt).unwrap();
        assert_eq!(b2, AbgleichBericht::default());
        assert_eq!(speicher.manifest_puts.load(Ordering::SeqCst), 1);
        assert_eq!(
            std::fs::metadata(&basis).unwrap().modified().unwrap(),
            basis_mtime_vorher
        );
        assert_eq!(
            std::fs::metadata(&cache).unwrap().modified().unwrap(),
            cache_mtime_vorher
        );

        // 3. When zuletzt_gesehen >= 24h old, the device heartbeat is refreshed with a manifest PUT.
        let stand = speicher.innen.manifest_laden().unwrap().unwrap();
        let mut veraltet = stand.manifest;
        veraltet.geraete.get_mut("pc").unwrap().zuletzt_gesehen =
            Utc::now() - chrono::Duration::hours(25);
        speicher
            .innen
            .manifest_speichern(&veraltet, Some(&stand.revision))
            .unwrap();

        let b3 = abgleichen(dir.path(), &basis, &speicher, &opt).unwrap();
        assert_eq!(b3, AbgleichBericht::default());
        assert_eq!(speicher.manifest_puts.load(Ordering::SeqCst), 2);
        let aktuell = speicher.innen.manifest_aktuell().unwrap();
        assert!(
            Utc::now().signed_duration_since(aktuell.geraete["pc"].zuletzt_gesehen)
                < chrono::Duration::minutes(1)
        );
    }

    #[test]
    fn scan_cache_reuses_hash_for_old_files_and_invalidates_on_change_or_fresh_mtime() {
        let dir = tempfile::tempdir().unwrap();
        // Put basis directly inside vault root to also verify neither basis nor scan-cache is scanned.
        let basis = dir.path().join("basis.json");
        let cache = dir.path().join("scan-cache.json");
        SyncManifest::neu().speichern(&basis).unwrap();

        let datei = dir.path().join("notizen/test.md");
        write_atomic(&datei, b"inhalt v1").unwrap();
        let alt_60s = std::time::SystemTime::now() - Duration::from_secs(60);
        setze_mtime(&datei, alt_60s);

        // 1. Cold scan populates scan-cache.json and excludes basis.json & scan-cache.json.
        let s1 = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(
            s1.eintraege.keys().cloned().collect::<Vec<_>>(),
            vec!["notizen/test.md"]
        );
        assert_eq!(
            s1.eintraege["notizen/test.md"].sha256,
            sha256_hex(b"inhalt v1")
        );
        assert!(cache.exists());

        // 2. Replace cached hash with a sentinel -> cache hit must return sentinel without reading.
        let sentinel = "c".repeat(64);
        let mut cache_json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&cache).unwrap()).unwrap();
        cache_json["notizen/test.md"]["sha256"] = serde_json::Value::String(sentinel.clone());
        write_atomic(&cache, &serde_json::to_vec(&cache_json).unwrap()).unwrap();

        let s2 = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(s2.eintraege["notizen/test.md"].sha256, sentinel);

        // 3. Size change (even with same old mtime) invalidates cache and rehashes.
        write_atomic(&datei, b"inhalt v2 laenger").unwrap();
        setze_mtime(&datei, alt_60s);
        let s3 = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(
            s3.eintraege["notizen/test.md"].sha256,
            sha256_hex(b"inhalt v2 laenger")
        );

        // 4. Mtime change (same size) invalidates cache and rehashes.
        let mut cache_json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&cache).unwrap()).unwrap();
        cache_json["notizen/test.md"]["sha256"] = serde_json::Value::String(sentinel.clone());
        write_atomic(&cache, &serde_json::to_vec(&cache_json).unwrap()).unwrap();
        let alt_30s = std::time::SystemTime::now() - Duration::from_secs(30);
        setze_mtime(&datei, alt_30s);
        let s4 = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(
            s4.eintraege["notizen/test.md"].sha256,
            sha256_hex(b"inhalt v2 laenger")
        );

        // 5. Fresh mtime (<= 5s) must never hit the cache even when (mtime_ns, groesse) match.
        let frisch = std::time::SystemTime::now() - Duration::from_secs(1);
        setze_mtime(&datei, frisch);
        let frisch_ns = std::fs::metadata(&datei)
            .unwrap()
            .modified()
            .unwrap()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos() as i128;
        let groesse = std::fs::metadata(&datei).unwrap().len();
        let frisch_cache = serde_json::json!({
            "notizen/test.md": {
                "mtime_ns": frisch_ns,
                "groesse": groesse,
                "sha256": sentinel,
            }
        });
        write_atomic(&cache, &serde_json::to_vec(&frisch_cache).unwrap()).unwrap();
        let s5 = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(
            s5.eintraege["notizen/test.md"].sha256,
            sha256_hex(b"inhalt v2 laenger")
        );

        // 6. Corrupt cache falls back silently to normal hashing.
        write_atomic(&cache, b"{kaputtes json").unwrap();
        let s6 = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(
            s6.eintraege["notizen/test.md"].sha256,
            sha256_hex(b"inhalt v2 laenger")
        );
        assert_eq!(
            s6.eintraege.keys().cloned().collect::<Vec<_>>(),
            vec!["notizen/test.md"]
        );
    }

    #[test]
    fn lokalen_stand_scannen_and_noop_abgleichen_do_not_require_vault_lock() {
        let speicher = SpeicherAttrappe::neu();
        let dir = tempfile::tempdir().unwrap();
        let basis = dir.path().join(".sync-v2/basis.json");
        let opt = AbgleichOptionen::neu("pc", "Desktop");

        write_atomic(&dir.path().join("notizen/a.md"), b"hallo").unwrap();
        abgleichen(dir.path(), &basis, &speicher, &opt).unwrap();

        // Hold the exclusive vault write lock while scanning and running a no-op sync.
        let _vault_sperre =
            crate::bruecke::sperre_an(&crate::bruecke::sperr_pfad(dir.path()), Duration::ZERO)
                .unwrap();

        let scan = lokalen_stand_scannen(dir.path(), &basis, &SyncManifest::neu(), "pc").unwrap();
        assert_eq!(scan.eintraege.len(), 1);

        let bericht = abgleichen(dir.path(), &basis, &speicher, &opt).unwrap();
        assert_eq!(bericht, AbgleichBericht::default());
    }
}
