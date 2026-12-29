//! Tauri commands and keychain-backed configuration for Sync v2 (S3/R2 and WebDAV).
//!
//! Non-secret settings live in `<app-data>/sync-v2.json` (written atomically).
//! Credentials (S3 secret access key, WebDAV password/token) and the E2E recovery key live
//! exclusively in the OS keychain via the shared keyring helpers in [`crate::tutor`].

use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

use chrono::Utc;
use lern_core::atomic::write_atomic;
use lern_core::sync_v2::abgleich::{
    abgleichen, eintrag_herunterladen, remote_manifest_laden, AbgleichBericht, AbgleichOptionen,
    Dateikonflikt,
};
use lern_core::sync_v2::blob::sha256_hex;
use lern_core::sync_v2::krypto::SyncSchluessel;
use lern_core::sync_v2::manifest::{
    lokalen_pfad_pruefen, pfad_pruefen, ManifestEintrag, SelektiverSync, SyncManifest,
};
use lern_core::sync_v2::merge::{
    konflikt_loesen, BlockWahl, KonfliktBlock, KonfliktLoesung, LoesungsErgebnis,
};
use lern_core::sync_v2::speicher::SyncSpeicher;
use lern_ki_http::sync_transport::{
    Geheimnis, S3Konfig, S3Speicher, WebDavAuth, WebDavKonfig, WebDavSpeicher, STANDARD_S3_REGION,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::tutor::{blockierend, geheimnis_setzen_in, key_entfernen_aus, key_lesen_aus, known_key};
use crate::{aktueller_vault, AppState};

const KONFIG_DATEI: &str = "sync-v2.json";
const KONTO_GEHEIMNIS: &str = "sync-v2-geheimnis";
const KONTO_E2E: &str = "sync-v2-e2e-schluessel";
const STANDARD_TAKT_S: u64 = 30;
const MIN_TAKT_S: u64 = 5;

/// Serializes concurrent Sync v2 runs on the blocking worker pool.
static SYNC_V2_LAUF: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

/// Serializes Sync v2 vault mutations against Git sync (including manual runs), backups,
/// restore (`update::wiederherstellen`), archiving (`git_lauf`) and other Sync v2 runs
/// (`SYNC_V2_LAUF`). Lock order: `git_lauf` before `SYNC_V2_LAUF`.
fn mit_sync_v2_sperre<T>(git_lauf: &Mutex<()>, f: impl FnOnce() -> T) -> T {
    let _git = git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let _sperre = SYNC_V2_LAUF.lock().unwrap_or_else(|e| e.into_inner());
    f()
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncV2Ziel {
    #[default]
    Aus,
    S3,
    Webdav,
}

/// Non-secret Sync v2 configuration stored in `<app-data>/sync-v2.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncV2Konfig {
    #[serde(default)]
    pub ziel: SyncV2Ziel,
    #[serde(default)]
    pub endpoint: String,
    #[serde(default)]
    pub bucket: String,
    #[serde(default = "standard_region")]
    pub region: String,
    #[serde(default)]
    pub prefix: String,
    /// S3 `access_key_id` or WebDAV username (empty for WebDAV Bearer tokens).
    #[serde(default)]
    pub zugang: String,
    #[serde(default)]
    pub webdav_bearer: bool,
    #[serde(default)]
    pub selektiv: SelektiverSync,
    #[serde(default = "standard_wahr")]
    pub e2e_aktiv: bool,
    #[serde(default = "standard_takt")]
    pub takt_s: u64,
}

fn standard_region() -> String {
    STANDARD_S3_REGION.to_string()
}

fn standard_wahr() -> bool {
    true
}

fn standard_takt() -> u64 {
    STANDARD_TAKT_S
}

impl Default for SyncV2Konfig {
    fn default() -> Self {
        Self {
            ziel: SyncV2Ziel::Aus,
            endpoint: String::new(),
            bucket: String::new(),
            region: standard_region(),
            prefix: String::new(),
            zugang: String::new(),
            webdav_bearer: false,
            selektiv: SelektiverSync::default(),
            e2e_aktiv: true,
            takt_s: STANDARD_TAKT_S,
        }
    }
}

/// Config returned to the UI: never contains plaintext secrets or keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SyncV2KonfigAntwort {
    pub konfig: SyncV2Konfig,
    pub hat_geheimnis: bool,
    pub hat_e2e_schluessel: bool,
}

/// Input for `sync_v2_konfig_speichern`. Secrets are masked in `Debug`.
#[derive(Clone, Deserialize)]
pub struct SyncV2KonfigEingabe {
    pub konfig: SyncV2Konfig,
    #[serde(default)]
    pub geheimnis: Option<String>,
    #[serde(default)]
    pub geheimnis_loeschen: bool,
    #[serde(default)]
    pub e2e_schluessel: Option<String>,
    #[serde(default)]
    pub e2e_schluessel_loeschen: bool,
}

impl fmt::Debug for SyncV2KonfigEingabe {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SyncV2KonfigEingabe")
            .field("konfig", &self.konfig)
            .field("geheimnis", &self.geheimnis.as_ref().map(|_| "<verborgen>"))
            .field("geheimnis_loeschen", &self.geheimnis_loeschen)
            .field(
                "e2e_schluessel",
                &self.e2e_schluessel.as_ref().map(|_| "<verborgen>"),
            )
            .field("e2e_schluessel_loeschen", &self.e2e_schluessel_loeschen)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct KonfliktBlockDto {
    pub index: usize,
    pub basis: String,
    pub lokal: String,
    pub remote: String,
}

impl From<KonfliktBlock> for KonfliktBlockDto {
    fn from(b: KonfliktBlock) -> Self {
        Self {
            index: b.index,
            basis: b.basis,
            lokal: b.lokal,
            remote: b.remote,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DateikonfliktDto {
    pub pfad: String,
    pub lokal: String,
    pub remote: String,
    pub markiert: String,
    pub bloecke: Vec<KonfliktBlockDto>,
    pub ist_binaer: bool,
}

impl From<Dateikonflikt> for DateikonfliktDto {
    fn from(k: Dateikonflikt) -> Self {
        Self {
            pfad: k.pfad,
            lokal: k.lokal,
            remote: k.remote,
            markiert: k.markiert,
            bloecke: k.bloecke.into_iter().map(Into::into).collect(),
            ist_binaer: k.ist_binaer,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SyncV2BerichtDto {
    pub hochgeladen: Vec<String>,
    pub heruntergeladen: Vec<String>,
    pub zusammengefuehrt: Vec<String>,
    pub lokal_geloescht: Vec<String>,
    pub remote_geloescht: Vec<String>,
    pub uebersprungen: Vec<String>,
    pub konflikte: Vec<DateikonfliktDto>,
    pub papierkorb_snapshots: Vec<String>,
}

impl From<AbgleichBericht> for SyncV2BerichtDto {
    fn from(b: AbgleichBericht) -> Self {
        Self {
            hochgeladen: b.hochgeladen,
            heruntergeladen: b.heruntergeladen,
            zusammengefuehrt: b.zusammengefuehrt,
            lokal_geloescht: b.lokal_geloescht,
            remote_geloescht: b.remote_geloescht,
            uebersprungen: b.uebersprungen,
            konflikte: b.konflikte.into_iter().map(Into::into).collect(),
            papierkorb_snapshots: b.papierkorb_snapshots,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockWahlDto {
    Lokal,
    Remote,
    Beide,
}

impl From<BlockWahlDto> for BlockWahl {
    fn from(w: BlockWahlDto) -> Self {
        match w {
            BlockWahlDto::Lokal => BlockWahl::Lokal,
            BlockWahlDto::Remote => BlockWahl::Remote,
            BlockWahlDto::Beide => BlockWahl::Beide,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "strategie", rename_all = "snake_case")]
pub enum KonfliktLoesungDto {
    LokalBehalten,
    RemoteUebernehmen,
    BeideBehalten,
    AbsatzweiseZusammenfuehren { wahlen: Vec<BlockWahlDto> },
}

impl From<KonfliktLoesungDto> for KonfliktLoesung {
    fn from(l: KonfliktLoesungDto) -> Self {
        match l {
            KonfliktLoesungDto::LokalBehalten => KonfliktLoesung::LokalBehalten,
            KonfliktLoesungDto::RemoteUebernehmen => KonfliktLoesung::RemoteUebernehmen,
            KonfliktLoesungDto::BeideBehalten => KonfliktLoesung::BeideBehalten,
            KonfliktLoesungDto::AbsatzweiseZusammenfuehren { wahlen } => {
                KonfliktLoesung::AbsatzweiseZusammenfuehren(
                    wahlen.into_iter().map(Into::into).collect(),
                )
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct SyncV2KonfliktEingabe {
    pub pfad: String,
    pub lokal: String,
    pub remote: String,
    pub markiert: String,
    pub loesung: KonfliktLoesungDto,
    #[serde(default)]
    pub ist_binaer: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SyncV2KonfliktAntwort {
    pub haupt_pfad: String,
    pub kopie_pfad: Option<String>,
}

fn konfig_pfad(ordner: &Path) -> PathBuf {
    ordner.join(KONFIG_DATEI)
}

pub(crate) fn konfig_laden_aus(ordner: &Path) -> Result<SyncV2Konfig, String> {
    let pfad = konfig_pfad(ordner);
    let bytes = match std::fs::read(&pfad) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SyncV2Konfig::default()),
        Err(e) => return Err(format!("Sync-Konfiguration ließ sich nicht lesen: {e}")),
    };
    serde_json::from_slice(&bytes)
        .map_err(|_| "Die Sync-Konfiguration ist beschädigt und ließ sich nicht lesen.".into())
}

pub(crate) fn pruefe_konfig(konfig: &SyncV2Konfig) -> Result<(), String> {
    if konfig.takt_s < MIN_TAKT_S {
        return Err(format!(
            "Der Sync-Takt muss mindestens {MIN_TAKT_S} Sekunden betragen."
        ));
    }
    match konfig.ziel {
        SyncV2Ziel::Aus => Ok(()),
        SyncV2Ziel::S3 => {
            if konfig.endpoint.trim().is_empty() {
                return Err("Bitte gib einen S3/R2-Endpoint an.".into());
            }
            if konfig.bucket.trim().is_empty() {
                return Err("Bitte gib einen S3/R2-Bucket an.".into());
            }
            if konfig.zugang.trim().is_empty() {
                return Err("Bitte gib eine Access-Key-ID an.".into());
            }
            Ok(())
        }
        SyncV2Ziel::Webdav => {
            if konfig.endpoint.trim().is_empty() {
                return Err("Bitte gib eine WebDAV-Adresse an.".into());
            }
            if !konfig.webdav_bearer && konfig.zugang.trim().is_empty() {
                return Err("Bitte gib einen WebDAV-Benutzernamen an.".into());
            }
            Ok(())
        }
    }
}

pub(crate) fn konfig_speichern_in(ordner: &Path, konfig: &SyncV2Konfig) -> Result<(), String> {
    pruefe_konfig(konfig)?;
    let mut bytes = serde_json::to_vec_pretty(konfig)
        .map_err(|e| format!("Sync-Konfiguration ließ sich nicht kodieren: {e}"))?;
    bytes.push(b'\n');
    write_atomic(&konfig_pfad(ordner), &bytes)
        .map_err(|e| format!("Sync-Konfiguration ließ sich nicht speichern: {e}"))
}

enum TransportBackend {
    S3(S3Speicher),
    Webdav(WebDavSpeicher),
}

impl TransportBackend {
    fn bauen(konfig: &SyncV2Konfig, geheimnis: Geheimnis) -> Result<Self, String> {
        match konfig.ziel {
            SyncV2Ziel::Aus => Err("Sync v2 ist derzeit ausgeschaltet.".into()),
            SyncV2Ziel::S3 => {
                let s3 = S3Speicher::neu(S3Konfig {
                    endpoint: konfig.endpoint.clone(),
                    bucket: konfig.bucket.clone(),
                    region: konfig.region.clone(),
                    prefix: konfig.prefix.clone(),
                    access_key_id: konfig.zugang.clone(),
                    secret_access_key: geheimnis,
                })
                .map_err(|e| e.to_string())?;
                Ok(Self::S3(s3))
            }
            SyncV2Ziel::Webdav => {
                let auth = if konfig.webdav_bearer {
                    WebDavAuth::Bearer(geheimnis)
                } else {
                    WebDavAuth::Basic {
                        benutzer: konfig.zugang.clone(),
                        passwort: geheimnis,
                    }
                };
                let dav = WebDavSpeicher::neu(WebDavKonfig {
                    basis_url: konfig.endpoint.clone(),
                    auth,
                })
                .map_err(|e| e.to_string())?;
                Ok(Self::Webdav(dav))
            }
        }
    }

    fn verbindung_testen(&self) -> Result<(), String> {
        match self {
            Self::S3(s3) => s3.verbindung_testen().map_err(|e| e.to_string()),
            Self::Webdav(dav) => dav.verbindung_testen().map_err(|e| e.to_string()),
        }
    }

    fn als_speicher(&self) -> &dyn SyncSpeicher {
        match self {
            Self::S3(s3) => s3,
            Self::Webdav(dav) => dav,
        }
    }
}

fn kopie_relativpfad(pfad: &str, zeitstempel: &str) -> String {
    match pfad.rsplit_once('.') {
        Some((stamm, ext)) if !stamm.ends_with('/') && !ext.contains('/') => {
            format!("{stamm}.konflikt-{zeitstempel}.{ext}")
        }
        _ => format!("{pfad}.konflikt-{zeitstempel}"),
    }
}

/// The manifest itself is checked by `SyncManifest`; its folder must not lead out of the vault.
fn basis_manifest_pfad(vault_wurzel: &Path) -> Result<PathBuf, String> {
    let ordner = vault_wurzel.join(".sync-v2");
    if ordner.is_symlink() {
        return Err("Der Ordner .sync-v2 ist eine Verknüpfung (Symlink), kein Sync.".into());
    }
    Ok(ordner.join("basis-manifest.json"))
}

pub(crate) fn konflikt_loesen_in(
    vault_wurzel: &Path,
    eingabe: &SyncV2KonfliktEingabe,
) -> Result<SyncV2KonfliktAntwort, String> {
    if eingabe.ist_binaer {
        return Err("Binärkonflikte können nicht als Textkonflikt gelöst werden.".into());
    }
    let pfad_norm = pfad_pruefen(&eingabe.pfad).map_err(|e| e.to_string())?;
    let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad_norm).map_err(|e| e.to_string())?;
    let basis_pfad = basis_manifest_pfad(vault_wurzel)?;
    let loesung: KonfliktLoesung = eingabe.loesung.clone().into();
    let ergebnis = konflikt_loesen(&eingabe.lokal, &eingabe.remote, &eingabe.markiert, &loesung)
        .map_err(|e| e.to_string())?;

    let antwort = match ergebnis {
        LoesungsErgebnis::EineDatei(inhalt) => {
            write_atomic(&vollpfad, inhalt.as_bytes()).map_err(|e| e.to_string())?;
            SyncV2KonfliktAntwort {
                haupt_pfad: pfad_norm.clone(),
                kopie_pfad: None,
            }
        }
        LoesungsErgebnis::ZweiDateien { haupt, kopie } => {
            let ts = Utc::now().format("%Y%m%d-%H%M%S").to_string();
            let kopie_rel = kopie_relativpfad(&pfad_norm, &ts);
            let kopie_voll =
                lokalen_pfad_pruefen(vault_wurzel, &kopie_rel).map_err(|e| e.to_string())?;
            write_atomic(&vollpfad, haupt.as_bytes()).map_err(|e| e.to_string())?;
            write_atomic(&kopie_voll, kopie.as_bytes()).map_err(|e| e.to_string())?;
            SyncV2KonfliktAntwort {
                haupt_pfad: pfad_norm.clone(),
                kopie_pfad: Some(kopie_rel),
            }
        }
    };

    // Advance basis manifest to the acknowledged remote revision so the next `abgleichen`
    // sees `zr == zb` and uploads the resolved file instead of re-entering the same conflict.
    let mut basis = SyncManifest::laden(&basis_pfad).map_err(|e| e.to_string())?;
    let remote_hash = sha256_hex(eingabe.remote.as_bytes());
    let jetzt = Utc::now();
    match basis.eintraege.get_mut(&pfad_norm) {
        Some(eintrag) => {
            eintrag.sha256 = remote_hash.clone();
            eintrag.groesse = eingabe.remote.len() as u64;
            eintrag.geaendert = jetzt;
            eintrag.basis_hash = Some(remote_hash);
            eintrag.geloescht = false;
        }
        None => {
            basis.eintraege.insert(
                pfad_norm.clone(),
                ManifestEintrag {
                    id: format!("konflikt-{}", &remote_hash[..16]),
                    pfad: pfad_norm,
                    sha256: remote_hash.clone(),
                    groesse: eingabe.remote.len() as u64,
                    geaendert: jetzt,
                    basis_hash: Some(remote_hash),
                    geloescht: false,
                    geraet: "konflikt".into(),
                    chunks: Vec::new(),
                },
            );
        }
    }
    basis.speichern(&basis_pfad).map_err(|e| e.to_string())?;

    Ok(antwort)
}

/// Network phase of binary conflict resolution: validates path/strategy and downloads the
/// remote revision into memory without holding `git_lauf`.
fn binaer_konflikt_vorbereiten(
    eingabe: &SyncV2KonfliktEingabe,
    speicher: &dyn SyncSpeicher,
    schluessel: Option<&SyncSchluessel>,
) -> Result<(String, ManifestEintrag, Option<Vec<u8>>), String> {
    let pfad_norm = pfad_pruefen(&eingabe.pfad).map_err(|e| e.to_string())?;
    if matches!(
        eingabe.loesung,
        KonfliktLoesungDto::AbsatzweiseZusammenfuehren { .. }
    ) {
        return Err("Binärdateien lassen sich nicht absatzweise zusammenführen.".into());
    }

    let (remote_manifest, _) =
        remote_manifest_laden(speicher, schluessel).map_err(|e| e.to_string())?;
    let remote_eintrag = remote_manifest
        .eintraege
        .get(&pfad_norm)
        .filter(|e| !e.geloescht)
        .ok_or_else(|| {
            format!("Die Datei „{pfad_norm}“ ist auf dem Sync-Ziel nicht mehr vorhanden.")
        })?
        .clone();

    let remote_bytes = match eingabe.loesung {
        KonfliktLoesungDto::LokalBehalten => None,
        KonfliktLoesungDto::RemoteUebernehmen | KonfliktLoesungDto::BeideBehalten => Some(
            eintrag_herunterladen(speicher, &remote_eintrag, schluessel)
                .map_err(|e| e.to_string())?,
        ),
        KonfliktLoesungDto::AbsatzweiseZusammenfuehren { .. } => unreachable!(),
    };

    Ok((pfad_norm, remote_eintrag, remote_bytes))
}

/// Local write phase of binary conflict resolution; call under `mit_sync_v2_sperre`.
fn binaer_konflikt_schreiben(
    vault_wurzel: &Path,
    eingabe: &SyncV2KonfliktEingabe,
    pfad_norm: String,
    remote_eintrag: ManifestEintrag,
    remote_bytes: Option<Vec<u8>>,
) -> Result<SyncV2KonfliktAntwort, String> {
    let vollpfad = lokalen_pfad_pruefen(vault_wurzel, &pfad_norm).map_err(|e| e.to_string())?;
    let basis_pfad = basis_manifest_pfad(vault_wurzel)?;

    let antwort = match eingabe.loesung {
        KonfliktLoesungDto::LokalBehalten => {
            if !vollpfad.is_file() {
                return Err(format!(
                    "Die lokale Datei „{pfad_norm}“ wurde nicht gefunden."
                ));
            }
            SyncV2KonfliktAntwort {
                haupt_pfad: pfad_norm.clone(),
                kopie_pfad: None,
            }
        }
        KonfliktLoesungDto::RemoteUebernehmen => {
            let remote_bytes = remote_bytes.expect("remote bytes loaded");
            write_atomic(&vollpfad, &remote_bytes).map_err(|e| e.to_string())?;
            SyncV2KonfliktAntwort {
                haupt_pfad: pfad_norm.clone(),
                kopie_pfad: None,
            }
        }
        KonfliktLoesungDto::BeideBehalten => {
            let lokal_bytes = std::fs::read(&vollpfad)
                .map_err(|e| format!("Lokale Datei „{pfad_norm}“ ließ sich nicht lesen: {e}"))?;
            let remote_bytes = remote_bytes.expect("remote bytes loaded");
            let ts = Utc::now().format("%Y%m%d-%H%M%S").to_string();
            let kopie_rel = kopie_relativpfad(&pfad_norm, &ts);
            let kopie_voll =
                lokalen_pfad_pruefen(vault_wurzel, &kopie_rel).map_err(|e| e.to_string())?;
            // Persist the local copy before overwriting the main file so no local bytes are lost on crash.
            write_atomic(&kopie_voll, &lokal_bytes).map_err(|e| e.to_string())?;
            write_atomic(&vollpfad, &remote_bytes).map_err(|e| e.to_string())?;
            SyncV2KonfliktAntwort {
                haupt_pfad: pfad_norm.clone(),
                kopie_pfad: Some(kopie_rel),
            }
        }
        KonfliktLoesungDto::AbsatzweiseZusammenfuehren { .. } => unreachable!(),
    };

    let mut basis = SyncManifest::laden(&basis_pfad).map_err(|e| e.to_string())?;
    let mut basis_eintrag = remote_eintrag.clone();
    basis_eintrag.basis_hash = Some(remote_eintrag.sha256);
    basis.eintraege.insert(pfad_norm, basis_eintrag);
    basis.speichern(&basis_pfad).map_err(|e| e.to_string())?;

    Ok(antwort)
}

#[cfg(test)]
pub(crate) fn binaer_konflikt_loesen_in(
    vault_wurzel: &Path,
    eingabe: &SyncV2KonfliktEingabe,
    speicher: &dyn SyncSpeicher,
    schluessel: Option<&SyncSchluessel>,
) -> Result<SyncV2KonfliktAntwort, String> {
    let (pfad_norm, remote_eintrag, remote_bytes) =
        binaer_konflikt_vorbereiten(eingabe, speicher, schluessel)?;
    binaer_konflikt_schreiben(
        vault_wurzel,
        eingabe,
        pfad_norm,
        remote_eintrag,
        remote_bytes,
    )
}

/// Checks keychain presence without prompting the OS keychain while Sync v2 is disabled (`Aus`).
fn schluessel_status_mit(
    konfig: &SyncV2Konfig,
    bekannt: impl Fn(&str) -> Option<bool>,
    lesen: impl Fn(&str) -> Result<Option<String>, String>,
) -> (bool, bool) {
    if konfig.ziel == SyncV2Ziel::Aus {
        return (
            bekannt(KONTO_GEHEIMNIS).unwrap_or(false),
            bekannt(KONTO_E2E).unwrap_or(false),
        );
    }
    let hat_geheimnis = lesen(KONTO_GEHEIMNIS).ok().flatten().is_some();
    let hat_e2e_schluessel = lesen(KONTO_E2E).ok().flatten().is_some();
    (hat_geheimnis, hat_e2e_schluessel)
}

fn schluessel_status(konfig: &SyncV2Konfig) -> (bool, bool) {
    schluessel_status_mit(konfig, known_key, |konto| key_lesen_aus(konto, false))
}

/// Reads Sync v2 config and whether credentials / E2E key exist in the OS keychain (never plaintext).
#[tauri::command]
pub async fn sync_v2_konfig_lesen(app: tauri::AppHandle) -> Result<SyncV2KonfigAntwort, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        blockierend(move || {
            let konfig = konfig_laden_aus(&ordner)?;
            let (hat_geheimnis, hat_e2e_schluessel) = schluessel_status(&konfig);
            Ok(SyncV2KonfigAntwort {
                konfig,
                hat_geheimnis,
                hat_e2e_schluessel,
            })
        })
        .await
    })
    .await
}

/// Saves non-secret Sync v2 config atomically and updates optional secrets in the OS keychain.
#[tauri::command]
pub async fn sync_v2_konfig_speichern(
    app: tauri::AppHandle,
    eingabe: SyncV2KonfigEingabe,
) -> Result<SyncV2KonfigAntwort, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        blockierend(move || {
            pruefe_konfig(&eingabe.konfig)?;

            if let Some(ref e2e_text) = eingabe.e2e_schluessel {
                let schluessel = SyncSchluessel::aus_wiederherstellungs_schluessel(e2e_text)
                    .map_err(|_| "Ungültiger Wiederherstellungs-Schlüssel.".to_string())?;
                let normiert = schluessel.als_wiederherstellungs_schluessel();
                geheimnis_setzen_in(KONTO_E2E, &normiert, true)?;
            } else if eingabe.e2e_schluessel_loeschen {
                key_entfernen_aus(KONTO_E2E)?;
            }

            if let Some(ref geheimnis) = eingabe.geheimnis {
                geheimnis_setzen_in(KONTO_GEHEIMNIS, geheimnis, true)?;
            } else if eingabe.geheimnis_loeschen {
                key_entfernen_aus(KONTO_GEHEIMNIS)?;
            }

            konfig_speichern_in(&ordner, &eingabe.konfig)?;

            let (hat_geheimnis, hat_e2e_schluessel) = schluessel_status(&eingabe.konfig);
            Ok(SyncV2KonfigAntwort {
                konfig: eingabe.konfig,
                hat_geheimnis,
                hat_e2e_schluessel,
            })
        })
        .await
    })
    .await
}

/// Tests reachability and credentials for the configured Sync v2 backend (S3/R2 or WebDAV).
#[tauri::command]
pub async fn sync_v2_verbindung_testen(app: tauri::AppHandle) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        blockierend(move || {
            let konfig = konfig_laden_aus(&ordner)?;
            pruefe_konfig(&konfig)?;
            let geheimnis = key_lesen_aus(KONTO_GEHEIMNIS, true)?.ok_or_else(|| {
                "Im Schlüsselbund ist kein Sync-Geheimnis gespeichert.".to_string()
            })?;
            let backend = TransportBackend::bauen(&konfig, Geheimnis::neu(geheimnis))?;
            backend.verbindung_testen()
        })
        .await
    })
    .await
}

fn backend_und_schluessel_laden_mit(
    ordner: &Path,
    schluesselbund_retry: bool,
    lesen: impl Fn(&str, bool) -> Result<Option<String>, String>,
) -> Result<(SyncV2Konfig, TransportBackend, Option<SyncSchluessel>), String> {
    let konfig = konfig_laden_aus(ordner)?;
    pruefe_konfig(&konfig)?;
    let geheimnis = lesen(KONTO_GEHEIMNIS, schluesselbund_retry)?
        .ok_or_else(|| "Im Schlüsselbund ist kein Sync-Geheimnis gespeichert.".to_string())?;
    let schluessel = if konfig.e2e_aktiv {
        let text = lesen(KONTO_E2E, schluesselbund_retry)?.ok_or_else(|| {
            "E2E-Verschlüsselung ist aktiv, aber kein Wiederherstellungs-Schlüssel im Schlüsselbund."
                .to_string()
        })?;
        Some(
            SyncSchluessel::aus_wiederherstellungs_schluessel(&text)
                .map_err(|_| "Gespeicherter E2E-Schlüssel ist ungültig.".to_string())?,
        )
    } else {
        None
    };
    let backend = TransportBackend::bauen(&konfig, Geheimnis::neu(geheimnis))?;
    Ok((konfig, backend, schluessel))
}

fn backend_und_schluessel_laden(
    ordner: &Path,
    schluesselbund_retry: bool,
) -> Result<(SyncV2Konfig, TransportBackend, Option<SyncSchluessel>), String> {
    backend_und_schluessel_laden_mit(ordner, schluesselbund_retry, key_lesen_aus)
}

/// Runs a full Sync v2 synchronization between the currently open vault and the configured remote.
/// Automatic runs pass `automatisch = Some(true)` so a blocked OS keychain is never re-prompted.
#[tauri::command]
pub async fn sync_v2_abgleichen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    automatisch: Option<bool>,
) -> Result<SyncV2BerichtDto, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        let vault = aktueller_vault(&state)?;
        let vault_wurzel = vault.root().to_path_buf();
        let geraet = vault
            .device()
            .map_err(|e| e.to_string())?
            .unwrap_or_else(|| "geraet".to_string());
        let git_lauf = Arc::clone(&state.git_lauf);
        let schluesselbund_retry = !automatisch.unwrap_or(false);

        blockierend(move || {
            let (konfig, backend, schluessel) =
                backend_und_schluessel_laden(&ordner, schluesselbund_retry)?;
            mit_sync_v2_sperre(&git_lauf, || {
                let mut optionen = AbgleichOptionen::neu(geraet.clone(), geraet);
                optionen.selektiv = konfig.selektiv;
                optionen.schluessel = schluessel;

                let basis_pfad = basis_manifest_pfad(&vault_wurzel)?;
                let bericht = abgleichen(
                    &vault_wurzel,
                    &basis_pfad,
                    backend.als_speicher(),
                    &optionen,
                )
                .map_err(|e| e.to_string())?;
                Ok(bericht.into())
            })
        })
        .await
    })
    .await
}

fn schluessel_erstellen_mit(
    lesen: impl FnOnce() -> Result<Option<String>, String>,
    setzen: impl FnOnce(&str) -> Result<(), String>,
) -> Result<String, String> {
    if lesen()?.is_some() {
        return Err(
            "Im Schlüsselbund ist bereits ein E2E-Schlüssel gespeichert. Entferne ihn zuerst, bevor ein neuer erzeugt wird."
                .into(),
        );
    }
    let schluessel = SyncSchluessel::neu_zufaellig();
    let wiederherstellung = schluessel.als_wiederherstellungs_schluessel();
    setzen(&wiederherstellung)?;
    Ok(wiederherstellung)
}

/// Generates a new random 256-bit E2E key, stores it in the OS keychain, and returns its recovery key once.
/// Refuses to overwrite an existing key so a second click cannot render encrypted remotes unreadable.
#[tauri::command]
pub async fn sync_v2_schluessel_erstellen(
    state: tauri::State<'_, crate::AppState>,
) -> Result<String, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal(
        sprache,
        blockierend(|| {
            schluessel_erstellen_mit(
                || key_lesen_aus(KONTO_E2E, true),
                |wert| geheimnis_setzen_in(KONTO_E2E, wert, true),
            )
        })
        .await,
    )
}

/// Resolves a text or binary conflict using the chosen strategy.
#[tauri::command]
pub async fn sync_v2_konflikt_loesen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    eingabe: SyncV2KonfliktEingabe,
) -> Result<SyncV2KonfliktAntwort, String> {
    let sprache = crate::aktuelle_sprache(&state);
    crate::lokal_async(sprache, async {
        let ordner = daten_ordner(&app)?;
        let vault = aktueller_vault(&state)?;
        let vault_wurzel = vault.root().to_path_buf();
        let git_lauf = Arc::clone(&state.git_lauf);
        blockierend(move || {
            if eingabe.ist_binaer {
                if matches!(
                    eingabe.loesung,
                    KonfliktLoesungDto::AbsatzweiseZusammenfuehren { .. }
                ) {
                    return Err("Binärdateien lassen sich nicht absatzweise zusammenführen.".into());
                }
                let (_konfig, backend, schluessel) = backend_und_schluessel_laden(&ordner, true)?;
                let (pfad_norm, remote_eintrag, remote_bytes) = binaer_konflikt_vorbereiten(
                    &eingabe,
                    backend.als_speicher(),
                    schluessel.as_ref(),
                )?;
                mit_sync_v2_sperre(&git_lauf, || {
                    binaer_konflikt_schreiben(
                        &vault_wurzel,
                        &eingabe,
                        pfad_norm,
                        remote_eintrag,
                        remote_bytes,
                    )
                })
            } else {
                mit_sync_v2_sperre(&git_lauf, || konflikt_loesen_in(&vault_wurzel, &eingabe))
            }
        })
        .await
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn konfig_roundtrip_und_defaults() {
        let tmp = TempDir::new().unwrap();
        // Missing file yields defaults cleanly.
        let standard = konfig_laden_aus(tmp.path()).unwrap();
        assert_eq!(standard.ziel, SyncV2Ziel::Aus);
        assert!(standard.e2e_aktiv);
        assert_eq!(standard.takt_s, 30);

        let konfig = SyncV2Konfig {
            ziel: SyncV2Ziel::S3,
            endpoint: "https://account.r2.cloudflarestorage.com".into(),
            bucket: "mein-vault".into(),
            region: "auto".into(),
            prefix: "prod".into(),
            zugang: "AKIA_PUBLIC_ID".into(),
            webdav_bearer: false,
            selektiv: SelektiverSync {
                pdfs: false,
                on_demand_ab_bytes: Some(5 * 1024 * 1024),
                ..SelektiverSync::default()
            },
            e2e_aktiv: true,
            takt_s: 15,
        };
        konfig_speichern_in(tmp.path(), &konfig).unwrap();
        let geladen = konfig_laden_aus(tmp.path()).unwrap();
        assert_eq!(geladen, konfig);

        // Verify the JSON file contains no secret keys or password fields.
        let roh = std::fs::read_to_string(konfig_pfad(tmp.path())).unwrap();
        assert!(!roh.contains("secret"));
        assert!(!roh.contains("passwort"));
        assert!(!roh.contains("e2e_schluessel"));
    }

    #[test]
    fn konfig_validierung_lehnt_unvollstaendige_werte_ab() {
        let mut s3_ohne_bucket = SyncV2Konfig {
            ziel: SyncV2Ziel::S3,
            endpoint: "https://example.com".into(),
            zugang: "AKIA".into(),
            ..SyncV2Konfig::default()
        };
        assert!(pruefe_konfig(&s3_ohne_bucket).is_err());

        s3_ohne_bucket.bucket = "b".into();
        s3_ohne_bucket.takt_s = 2;
        assert!(pruefe_konfig(&s3_ohne_bucket).is_err());

        let dav_bearer = SyncV2Konfig {
            ziel: SyncV2Ziel::Webdav,
            endpoint: "https://dav.example.com/files".into(),
            webdav_bearer: true,
            ..SyncV2Konfig::default()
        };
        assert!(pruefe_konfig(&dav_bearer).is_ok());
    }

    #[test]
    fn eingabe_debug_maskiert_geheimnisse() {
        let eingabe = SyncV2KonfigEingabe {
            konfig: SyncV2Konfig::default(),
            geheimnis: Some("SUPER_SECRET_PASSWORD_123".into()),
            geheimnis_loeschen: false,
            e2e_schluessel: Some("AAAA-BBBB-CCCC-DDDD".into()),
            e2e_schluessel_loeschen: false,
        };
        let dbg = format!("{eingabe:?}");
        assert!(!dbg.contains("SUPER_SECRET_PASSWORD_123"));
        assert!(!dbg.contains("AAAA-BBBB-CCCC-DDDD"));
        assert!(dbg.contains("<verborgen>"));
    }

    #[test]
    fn konflikt_loesen_alle_strategien_und_pfadschutz() {
        let tmp = TempDir::new().unwrap();
        let markiert = concat!(
            "Kopf\n",
            "<<<<<<< ours\n",
            "Lokal A\n",
            "||||||| base\n",
            "Basis A\n",
            "=======\n",
            "Remote A\n",
            ">>>>>>> theirs\n",
            "Fuss\n"
        );

        // 1. Absatzweise zusammenfuehren
        let eingabe = SyncV2KonfliktEingabe {
            pfad: "notizen/quanten.md".into(),
            lokal: "Kopf\nLokal A\nFuss\n".into(),
            remote: "Kopf\nRemote A\nFuss\n".into(),
            markiert: markiert.into(),
            loesung: KonfliktLoesungDto::AbsatzweiseZusammenfuehren {
                wahlen: vec![BlockWahlDto::Beide],
            },
            ist_binaer: false,
        };
        let antwort = konflikt_loesen_in(tmp.path(), &eingabe).unwrap();
        assert_eq!(antwort.haupt_pfad, "notizen/quanten.md");
        assert!(antwort.kopie_pfad.is_none());
        let geschrieben = std::fs::read_to_string(tmp.path().join("notizen/quanten.md")).unwrap();
        assert_eq!(geschrieben, "Kopf\nLokal A\nRemote A\nFuss\n");

        // 2. Beide behalten legt Kopie an
        let beide = SyncV2KonfliktEingabe {
            loesung: KonfliktLoesungDto::BeideBehalten,
            ..eingabe.clone()
        };
        let antwort2 = konflikt_loesen_in(tmp.path(), &beide).unwrap();
        let kopie = antwort2.kopie_pfad.expect("kopie pfad");
        assert!(kopie.starts_with("notizen/quanten.konflikt-"));
        assert!(kopie.ends_with(".md"));
        assert_eq!(
            std::fs::read_to_string(tmp.path().join(&kopie)).unwrap(),
            "Kopf\nRemote A\nFuss\n"
        );

        // 3. Path traversal muss abgelehnt werden
        let traversal = SyncV2KonfliktEingabe {
            pfad: "../ausserhalb.md".into(),
            ..eingabe
        };
        assert!(konflikt_loesen_in(tmp.path(), &traversal).is_err());
    }

    #[test]
    fn konflikt_loesen_roundtrip_mit_abgleichen_ohne_endlosschleife() {
        use lern_core::sync_v2::speicher::SpeicherAttrappe;

        let strategien = [
            (
                KonfliktLoesungDto::LokalBehalten,
                "Kopf\nLokal A\nFuss\n",
                false,
            ),
            (
                KonfliktLoesungDto::BeideBehalten,
                "Kopf\nLokal A\nFuss\n",
                true,
            ),
            (
                KonfliktLoesungDto::AbsatzweiseZusammenfuehren {
                    wahlen: vec![BlockWahlDto::Beide],
                },
                "Kopf\nLokal A\nRemote A\nFuss\n",
                false,
            ),
        ];

        for (loesung, erwartet_inhalt, erwartet_kopie) in strategien {
            let speicher = SpeicherAttrappe::neu();
            let vault_a = TempDir::new().unwrap();
            let vault_b = TempDir::new().unwrap();
            let basis_a = basis_manifest_pfad(vault_a.path()).unwrap();
            let basis_b = basis_manifest_pfad(vault_b.path()).unwrap();
            let opts_a = AbgleichOptionen::neu("geraet-a", "PC A");
            let opts_b = AbgleichOptionen::neu("geraet-b", "PC B");

            // Initial common base synced to both devices.
            write_atomic(
                &vault_a.path().join("notizen/quanten.md"),
                b"Kopf\nBasis\nFuss\n",
            )
            .unwrap();
            let b0 = abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
            assert!(b0.konflikte.is_empty());
            let b0_b = abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b).unwrap();
            assert!(b0_b.konflikte.is_empty());

            // Conflicting offline edits on both devices; device B syncs first.
            write_atomic(
                &vault_a.path().join("notizen/quanten.md"),
                b"Kopf\nLokal A\nFuss\n",
            )
            .unwrap();
            write_atomic(
                &vault_b.path().join("notizen/quanten.md"),
                b"Kopf\nRemote A\nFuss\n",
            )
            .unwrap();
            let b1_b = abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b).unwrap();
            assert!(b1_b.konflikte.is_empty());

            // Device A sees 1 conflict.
            let b1_a = abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
            assert_eq!(b1_a.konflikte.len(), 1);
            let k = &b1_a.konflikte[0];

            // Resolve conflict on device A (updates file(s) and basis-manifest.json).
            let antwort = konflikt_loesen_in(
                vault_a.path(),
                &SyncV2KonfliktEingabe {
                    pfad: k.pfad.clone(),
                    lokal: k.lokal.clone(),
                    remote: k.remote.clone(),
                    markiert: k.markiert.clone(),
                    loesung,
                    ist_binaer: k.ist_binaer,
                },
            )
            .unwrap();
            assert_eq!(antwort.kopie_pfad.is_some(), erwartet_kopie);

            // Second sync on device A must have 0 conflicts and upload the resolved file cleanly.
            let b2_a = abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
            assert!(
                b2_a.konflikte.is_empty(),
                "expected 0 conflicts after resolution, got {:?}",
                b2_a.konflikte
            );
            assert!(b2_a.hochgeladen.contains(&"notizen/quanten.md".to_string()));

            // Device B pulls the resolved revision cleanly with 0 conflicts.
            let b2_b = abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b).unwrap();
            assert!(b2_b.konflikte.is_empty());
            assert_eq!(
                std::fs::read_to_string(vault_b.path().join("notizen/quanten.md")).unwrap(),
                erwartet_inhalt
            );
        }
    }

    #[test]
    fn binaer_konflikt_loesen_alle_strategien_und_e2e_roundtrip() {
        use lern_core::sync_v2::speicher::SpeicherAttrappe;

        // Real non-UTF-8 binary payloads (PNG header + invalid UTF-8 bytes and PDF header).
        let basis_bytes: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\xff\xfe\x01basis";
        let lokal_bytes: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\xff\xfe\x02lokal-bild";
        let remote_bytes: &[u8] = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\nremote-pdf\n%%EOF\n";

        let strategien = [
            KonfliktLoesungDto::LokalBehalten,
            KonfliktLoesungDto::RemoteUebernehmen,
            KonfliktLoesungDto::BeideBehalten,
            KonfliktLoesungDto::AbsatzweiseZusammenfuehren {
                wahlen: vec![BlockWahlDto::Lokal],
            },
        ];

        for mit_e2e in [false, true] {
            let schluessel = mit_e2e.then(SyncSchluessel::neu_zufaellig);

            for loesung in &strategien {
                let speicher = SpeicherAttrappe::neu();
                let vault_a = TempDir::new().unwrap();
                let vault_b = TempDir::new().unwrap();
                let basis_a = basis_manifest_pfad(vault_a.path()).unwrap();
                let basis_b = basis_manifest_pfad(vault_b.path()).unwrap();
                let mut opts_a = AbgleichOptionen::neu("geraet-a", "PC A");
                let mut opts_b = AbgleichOptionen::neu("geraet-b", "PC B");
                opts_a.schluessel = schluessel.clone();
                opts_b.schluessel = schluessel.clone();

                let datei = "anhang/skizze.png";

                // Sync common binary base to both devices.
                write_atomic(&vault_a.path().join(datei), basis_bytes).unwrap();
                assert!(abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a)
                    .unwrap()
                    .konflikte
                    .is_empty());
                assert!(abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b)
                    .unwrap()
                    .konflikte
                    .is_empty());

                // Both devices modify the binary file offline; device B syncs first.
                write_atomic(&vault_a.path().join(datei), lokal_bytes).unwrap();
                write_atomic(&vault_b.path().join(datei), remote_bytes).unwrap();
                assert!(abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b)
                    .unwrap()
                    .konflikte
                    .is_empty());

                // Device A sees 1 binary conflict with empty text fields.
                let b1_a = abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
                assert_eq!(b1_a.konflikte.len(), 1);
                let k = &b1_a.konflikte[0];
                assert!(k.ist_binaer);
                assert!(k.lokal.is_empty());
                assert!(k.remote.is_empty());

                let eingabe = SyncV2KonfliktEingabe {
                    pfad: k.pfad.clone(),
                    lokal: k.lokal.clone(),
                    remote: k.remote.clone(),
                    markiert: k.markiert.clone(),
                    loesung: loesung.clone(),
                    ist_binaer: true,
                };

                // Text resolver must refuse binary conflicts instead of writing 0 bytes.
                assert!(konflikt_loesen_in(vault_a.path(), &eingabe).is_err());
                assert_eq!(
                    std::fs::read(vault_a.path().join(datei)).unwrap(),
                    lokal_bytes
                );

                match loesung {
                    KonfliktLoesungDto::AbsatzweiseZusammenfuehren { .. } => {
                        let err = binaer_konflikt_loesen_in(
                            vault_a.path(),
                            &eingabe,
                            &speicher,
                            schluessel.as_ref(),
                        )
                        .unwrap_err();
                        assert!(err.contains("absatzweise"), "unexpected error: {err}");
                        assert_eq!(
                            std::fs::read(vault_a.path().join(datei)).unwrap(),
                            lokal_bytes
                        );
                    }
                    KonfliktLoesungDto::LokalBehalten => {
                        let antwort = binaer_konflikt_loesen_in(
                            vault_a.path(),
                            &eingabe,
                            &speicher,
                            schluessel.as_ref(),
                        )
                        .unwrap();
                        assert!(antwort.kopie_pfad.is_none());
                        assert_eq!(
                            std::fs::read(vault_a.path().join(datei)).unwrap(),
                            lokal_bytes
                        );

                        // Next sync uploads local bytes without conflict; device B receives them.
                        let b2_a =
                            abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
                        assert!(b2_a.konflikte.is_empty());
                        assert!(b2_a.hochgeladen.contains(&datei.to_string()));
                        let b2_b =
                            abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b).unwrap();
                        assert!(b2_b.konflikte.is_empty());
                        assert_eq!(
                            std::fs::read(vault_b.path().join(datei)).unwrap(),
                            lokal_bytes
                        );
                    }
                    KonfliktLoesungDto::RemoteUebernehmen => {
                        let antwort = binaer_konflikt_loesen_in(
                            vault_a.path(),
                            &eingabe,
                            &speicher,
                            schluessel.as_ref(),
                        )
                        .unwrap();
                        assert!(antwort.kopie_pfad.is_none());
                        assert_eq!(
                            std::fs::read(vault_a.path().join(datei)).unwrap(),
                            remote_bytes
                        );

                        // Next sync sees clean convergence with 0 conflicts.
                        let b2_a =
                            abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
                        assert!(b2_a.konflikte.is_empty());
                        assert_eq!(
                            std::fs::read(vault_a.path().join(datei)).unwrap(),
                            remote_bytes
                        );
                    }
                    KonfliktLoesungDto::BeideBehalten => {
                        let antwort = binaer_konflikt_loesen_in(
                            vault_a.path(),
                            &eingabe,
                            &speicher,
                            schluessel.as_ref(),
                        )
                        .unwrap();
                        let kopie = antwort.kopie_pfad.expect("kopie pfad");
                        assert!(kopie.starts_with("anhang/skizze.konflikt-"));
                        assert!(kopie.ends_with(".png"));
                        assert_eq!(
                            std::fs::read(vault_a.path().join(&kopie)).unwrap(),
                            lokal_bytes
                        );
                        assert_eq!(
                            std::fs::read(vault_a.path().join(datei)).unwrap(),
                            remote_bytes
                        );

                        // Next sync uploads the preserved local copy with 0 conflicts.
                        let b2_a =
                            abgleichen(vault_a.path(), &basis_a, &speicher, &opts_a).unwrap();
                        assert!(b2_a.konflikte.is_empty());
                        assert!(b2_a.hochgeladen.contains(&kopie));
                        let b2_b =
                            abgleichen(vault_b.path(), &basis_b, &speicher, &opts_b).unwrap();
                        assert!(b2_b.konflikte.is_empty());
                        assert_eq!(
                            std::fs::read(vault_b.path().join(&kopie)).unwrap(),
                            lokal_bytes
                        );
                        assert_eq!(
                            std::fs::read(vault_b.path().join(datei)).unwrap(),
                            remote_bytes
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn sync_v2_wartet_auf_git_lauf_auch_bei_auto_false() {
        use lern_core::sync_v2::speicher::SpeicherAttrappe;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::time::Duration;

        let tmp = TempDir::new().unwrap();
        // Even with Git auto-sync explicitly switched off (`auto: false`), Sync v2 must still
        // serialize against `git_lauf` so `update::wiederherstellen`, backups and manual Git sync
        // cannot race with vault files or `.sync-v2/basis-manifest.json`.
        let status = lern_core::sync::git_command()
            .args(["init", "-q"])
            .current_dir(tmp.path())
            .status()
            .unwrap();
        assert!(status.success());
        lern_core::sync::auto_setzen(tmp.path(), false).unwrap();
        assert!(lern_core::sync::auto_sperre(tmp.path(), false)
            .unwrap()
            .is_some());

        let state = AppState::default();
        let eingabe = SyncV2KonfliktEingabe {
            pfad: "notizen/sperre.md".into(),
            lokal: "Lokal\n".into(),
            remote: "Remote\n".into(),
            markiert: String::new(),
            loesung: KonfliktLoesungDto::LokalBehalten,
            ist_binaer: false,
        };
        let gestartet = AtomicBool::new(false);
        let fertig = AtomicBool::new(false);
        let git_lauf = Arc::clone(&state.git_lauf);

        std::thread::scope(|s| {
            let git = state.git_lauf.lock().unwrap();
            s.spawn(|| {
                gestartet.store(true, Ordering::SeqCst);
                mit_sync_v2_sperre(&git_lauf, || {
                    assert!(
                        state.git_lauf.try_lock().is_err(),
                        "git_lauf must stay held during Sync v2 even when Git auto-sync is off"
                    );
                    assert!(
                        SYNC_V2_LAUF.try_lock().is_err(),
                        "SYNC_V2_LAUF must stay held during Sync v2"
                    );
                    konflikt_loesen_in(tmp.path(), &eingabe).unwrap();
                });
                fertig.store(true, Ordering::SeqCst);
            });

            while !gestartet.load(Ordering::SeqCst) {
                std::thread::yield_now();
            }
            std::thread::sleep(Duration::from_millis(150));
            assert!(
                !fertig.load(Ordering::SeqCst),
                "Sync v2 ran past a held git_lauf while auto: false"
            );
            assert!(!tmp.path().join("notizen/sperre.md").exists());
            drop(git);
        });

        assert!(fertig.load(Ordering::SeqCst));
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("notizen/sperre.md")).unwrap(),
            "Lokal\n"
        );
        assert!(state.git_lauf.try_lock().is_ok());
        assert!(SYNC_V2_LAUF.try_lock().is_ok());

        // Binary conflict download phase runs without needing `git_lauf`, while the local commit
        // phase stays behind `mit_sync_v2_sperre(&git_lauf, ...)`.
        let speicher = SpeicherAttrappe::neu();
        let basis_pfad = basis_manifest_pfad(tmp.path()).unwrap();
        let opts = AbgleichOptionen::neu("geraet-b", "PC B");
        let quelle = TempDir::new().unwrap();
        let remote_bytes = b"\x89PNG\r\n\x1a\nremote";
        write_atomic(&quelle.path().join("anhang/bild.png"), remote_bytes).unwrap();
        abgleichen(
            quelle.path(),
            &basis_manifest_pfad(quelle.path()).unwrap(),
            &speicher,
            &opts,
        )
        .unwrap();

        let bin_eingabe = SyncV2KonfliktEingabe {
            pfad: "anhang/bild.png".into(),
            lokal: String::new(),
            remote: String::new(),
            markiert: String::new(),
            loesung: KonfliktLoesungDto::RemoteUebernehmen,
            ist_binaer: true,
        };
        let git_gehalten = state.git_lauf.lock().unwrap();
        let (pfad_norm, eintrag, daten) =
            binaer_konflikt_vorbereiten(&bin_eingabe, &speicher, None).unwrap();
        drop(git_gehalten);
        mit_sync_v2_sperre(&git_lauf, || {
            binaer_konflikt_schreiben(tmp.path(), &bin_eingabe, pfad_norm, eintrag, daten).unwrap();
        });
        assert_eq!(
            std::fs::read(tmp.path().join("anhang/bild.png")).unwrap(),
            remote_bytes
        );
        assert!(basis_pfad.is_file());
    }

    #[test]
    fn backend_und_schluessel_laden_reicht_retry_flag_durch() {
        let tmp = TempDir::new().unwrap();
        let konfig = SyncV2Konfig {
            ziel: SyncV2Ziel::S3,
            endpoint: "https://acct.r2.cloudflarestorage.com".into(),
            bucket: "vault".into(),
            zugang: "AKIA".into(),
            e2e_aktiv: true,
            ..SyncV2Konfig::default()
        };
        konfig_speichern_in(tmp.path(), &konfig).unwrap();
        let e2e = SyncSchluessel::neu_zufaellig().als_wiederherstellungs_schluessel();

        // Automatic run passes retry = false and surfaces KEY_UNREADABLE without prompting.
        let mut gesehene_retries = std::cell::RefCell::new(Vec::new());
        let err = backend_und_schluessel_laden_mit(tmp.path(), false, |konto, retry| {
            gesehene_retries
                .borrow_mut()
                .push((konto.to_string(), retry));
            Err("Der API-Schlüssel ist gerade nicht lesbar.".into())
        })
        .err()
        .expect("expected keychain error");
        assert!(err.contains("nicht lesbar"));
        assert_eq!(
            gesehene_retries.get_mut().as_slice(),
            &[(KONTO_GEHEIMNIS.to_string(), false)]
        );

        // Manual run passes retry = true for both secret and E2E key.
        let mut manuell_retries = std::cell::RefCell::new(Vec::new());
        let (_k, _b, schluessel) =
            backend_und_schluessel_laden_mit(tmp.path(), true, |konto, retry| {
                manuell_retries
                    .borrow_mut()
                    .push((konto.to_string(), retry));
                match konto {
                    KONTO_GEHEIMNIS => Ok(Some("secret".into())),
                    KONTO_E2E => Ok(Some(e2e.clone())),
                    _ => Ok(None),
                }
            })
            .unwrap();
        assert!(schluessel.is_some());
        assert_eq!(
            manuell_retries.get_mut().as_slice(),
            &[
                (KONTO_GEHEIMNIS.to_string(), true),
                (KONTO_E2E.to_string(), true),
            ]
        );
    }

    #[test]
    fn schluessel_status_liest_keychain_nicht_bei_aus() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let reads = AtomicUsize::new(0);
        let aus = SyncV2Konfig::default();
        let (hat_g, hat_e2e) = schluessel_status_mit(
            &aus,
            |konto| match konto {
                KONTO_E2E => Some(true),
                _ => None,
            },
            |_| {
                reads.fetch_add(1, Ordering::SeqCst);
                Ok(Some("darf-nicht-gelesen-werden".into()))
            },
        );
        assert_eq!(
            reads.load(Ordering::SeqCst),
            0,
            "Aus must never read keychain"
        );
        assert!(!hat_g);
        assert!(hat_e2e);

        let s3 = SyncV2Konfig {
            ziel: SyncV2Ziel::S3,
            endpoint: "https://example.com".into(),
            bucket: "b".into(),
            zugang: "AKIA".into(),
            ..SyncV2Konfig::default()
        };
        let (hat_g_s3, hat_e2e_s3) = schluessel_status_mit(
            &s3,
            |_| None,
            |konto| {
                reads.fetch_add(1, Ordering::SeqCst);
                Ok((konto == KONTO_GEHEIMNIS).then(|| "secret".into()))
            },
        );
        assert_eq!(
            reads.load(Ordering::SeqCst),
            2,
            "S3 must check keychain entries"
        );
        assert!(hat_g_s3);
        assert!(!hat_e2e_s3);
    }

    #[test]
    fn schluessel_erstellen_ueberschreibt_bestehenden_schluessel_nicht() {
        let mut gespeichert: Option<String> = None;

        // 1. No existing key -> creates and stores one.
        let neu = schluessel_erstellen_mit(
            || Ok(None),
            |wert| {
                gespeichert = Some(wert.to_string());
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(gespeichert.as_deref(), Some(neu.as_str()));

        // 2. Existing key -> refuses to overwrite and leaves stored key untouched.
        let mut gesetzt = false;
        let err = schluessel_erstellen_mit(
            || Ok(gespeichert.clone()),
            |_| {
                gesetzt = true;
                Ok(())
            },
        )
        .unwrap_err();
        assert!(err.contains("bereits"), "unexpected error: {err}");
        assert!(!gesetzt, "existing key must not be overwritten");
        assert_eq!(gespeichert.as_deref(), Some(neu.as_str()));

        // 3. Keychain read error -> refuses to overwrite.
        let mut gesetzt_bei_fehler = false;
        let err_lesen = schluessel_erstellen_mit(
            || Err("Schlüsselbund gesperrt".into()),
            |_| {
                gesetzt_bei_fehler = true;
                Ok(())
            },
        )
        .unwrap_err();
        assert!(err_lesen.contains("gesperrt"));
        assert!(!gesetzt_bei_fehler);
    }

    #[cfg(unix)]
    #[test]
    fn basis_manifest_hinter_einem_symlink_wird_abgelehnt() {
        let vault = TempDir::new().unwrap();
        let draussen = TempDir::new().unwrap();
        std::os::unix::fs::symlink(draussen.path(), vault.path().join(".sync-v2")).unwrap();
        let eingabe = SyncV2KonfliktEingabe {
            pfad: "notizen/a.md".into(),
            lokal: "a".into(),
            remote: "b".into(),
            markiert: "a".into(),
            loesung: KonfliktLoesungDto::LokalBehalten,
            ist_binaer: false,
        };
        assert!(konflikt_loesen_in(vault.path(), &eingabe).is_err());
        // Refused before anything was written, in the vault or outside.
        assert!(!vault.path().join("notizen/a.md").exists());
        assert_eq!(std::fs::read_dir(draussen.path()).unwrap().count(), 0);
    }
}
