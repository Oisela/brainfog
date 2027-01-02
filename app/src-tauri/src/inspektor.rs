//! Developer inspector: bounded in-memory live trace ring buffer, strictly read-only
//! vault/index/cache metrics, and anonymized 1-click diagnostic package export (0.9, INSP1).
//!
//! Honest by construction: zero mock data, zero write access to the vault or SQLite index,
//! and strict secret/path redaction reusing `lern_core::absturz::redaktiere_mit_vault`.

use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

use bytes::Bytes;
use chrono::{DateTime, SecondsFormat, Utc};
use lern_core::absturz::redaktiere_mit_vault;
#[cfg(test)]
use lern_core::assembler_abgleich::{
    baue_praefix_balken, buchhaltung_aus_kandidaten, Ablehnungsgrund, CacheDiagnose, GedaechtnisId,
    KandidatEintrag, KandidatStatus, PraefixAbschnittId, SteuerungsAktion, SteuerungsQuelle,
    SteuerungsVerdict,
};
pub use lern_core::assembler_abgleich::{
    kuerze_utf8_bytes, pruefe_cache_diff_gegen_messung, sha256_hex, vergleiche_prompt_cache,
    ZugAssemblerBericht, PROMPT_CACHE_TTL_MS,
};
use lern_core::einblick;
pub use lern_ki_http::WahrheitsGrenze;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};

use crate::{aktueller_vault, AppState};

/// Fixed ring-buffer capacity so tracing memory stays strictly bounded (no OOM).
pub const MAX_TRACE_EINTRAEGE: usize = 500;
/// Fixed RAM ring-buffer capacity for live Glasbox tutor turns (0.8.90, GB-01).
pub const MAX_GLASBOX_ZUEGE: usize = 30;
/// Maximum UTF-8 byte length of inline live previews before truncation metadata kicks in.
pub const VORSCHAU_MAX_BYTES: usize = 512;
/// Bounded non-blocking ingress queue capacity for live Glasbox captures.
const GLASBOX_KANAL_KAPAZITAET: usize = 64;
/// Extra slice margin read before redaction so secrets straddling byte 512 are still redacted.
const VORSCHAU_REDAKTION_FENSTER: usize = 4096;
/// Tauri event emitted for every ingested live Glasbox turn.
pub const GLASBOX_EVENT_NAME: &str = "inspektor:glasbox";
/// Default number of trace entries returned in a feedback package.
const PAKET_TRACE_STANDARD: usize = 100;
/// Hard cap for trace entries embedded in a feedback package.
const PAKET_TRACE_MAX: usize = 200;
/// Hard cap for a single event name string.
const MAX_EREIGNIS_ZEICHEN: usize = 120;
/// SQLite file header size (bytes).
const SQLITE_HEADER_BYTES: usize = 100;
/// Magic prefix at offset 0 of every valid SQLite 3 database file.
const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";
/// Bounded filesystem walk limits for cache size computation.
const MAX_SCAN_TIEFE: usize = 8;
const MAX_SCAN_DATEIEN: usize = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TraceKategorie {
    Ipc,
    Llm,
    Db,
}

impl TraceKategorie {
    fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ipc" => Ok(Self::Ipc),
            "llm" => Ok(Self::Llm),
            "db" => Ok(Self::Db),
            _ => Err(format!("Unbekannte Kategorie: {raw}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TraceStatus {
    Gesendet,
    Ok,
    Fehler,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TraceEintrag {
    pub seq: u64,
    pub zeit: String,
    pub kategorie: TraceKategorie,
    pub ereignis: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dauer_ms: Option<u64>,
    pub status: TraceStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fehlercode: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TraceStatistik {
    pub kapazitaet: usize,
    pub eintraege: usize,
    pub gesamt: u64,
    pub verworfen: u64,
    pub fehler: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TraceSnapshot {
    pub statistik: TraceStatistik,
    pub eintraege: Vec<TraceEintrag>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SqliteIndexInfo {
    pub vorhanden: bool,
    pub gueltig_header: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema_version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_size_bytes: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_count: Option<u32>,
    pub datei_bytes: u64,
    pub wal_bytes: u64,
    pub shm_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letzte_index_zeit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpeicherGroesse {
    pub bereich: String,
    pub bytes: u64,
    pub dateien: u64,
    pub gekappt: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabellenZaehler {
    pub name: String,
    pub bereich: String,
    pub anzahl: u32,
    pub unlesbar: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zuletzt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbSpeicherBericht {
    pub schreibgeschuetzt: bool,
    pub vault_schema_version: u32,
    pub index_db: SqliteIndexInfo,
    pub speicher: Vec<SpeicherGroesse>,
    pub tabellen: Vec<TabellenZaehler>,
    pub ki_aufrufe: u32,
    pub ki_offen: u32,
    pub fehler_anzahl: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_zuletzt: Option<String>,
    pub gemessen_am: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FeedbackPaket {
    pub format_version: u32,
    pub erstellt_am: String,
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub redaktion_aktiv: bool,
    pub trace_statistik: TraceStatistik,
    pub trace_auszug: Vec<TraceEintrag>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub db_speicher: Option<DbSpeicherBericht>,
}

/// Fixed-capacity FIFO ring buffer for live trace events.
#[derive(Debug)]
pub struct TracePuffer {
    kapazitaet: usize,
    naechste_seq: u64,
    gesamt: u64,
    verworfen: u64,
    eintraege: VecDeque<TraceEintrag>,
}

impl Default for TracePuffer {
    fn default() -> Self {
        Self::neu(MAX_TRACE_EINTRAEGE)
    }
}

impl TracePuffer {
    pub fn neu(kapazitaet: usize) -> Self {
        let cap = kapazitaet.max(1);
        Self {
            kapazitaet: cap,
            naechste_seq: 1,
            gesamt: 0,
            verworfen: 0,
            eintraege: VecDeque::with_capacity(cap.min(MAX_TRACE_EINTRAEGE)),
        }
    }

    pub fn aufnehmen(
        &mut self,
        kategorie: TraceKategorie,
        ereignis: &str,
        dauer_ms: Option<u64>,
        status: TraceStatus,
        fehlercode: Option<&str>,
    ) {
        if ereignis.starts_with("inspektor_") {
            return;
        }
        let bereinigt = kuerze(&redaktiere_text(ereignis, None), MAX_EREIGNIS_ZEICHEN);
        let code = fehlercode.map(kurz_fehlercode);
        let eintrag = TraceEintrag {
            seq: self.naechste_seq,
            zeit: jetzt_rfc3339(),
            kategorie,
            ereignis: bereinigt,
            dauer_ms,
            status,
            fehlercode: code,
        };
        self.naechste_seq = self.naechste_seq.saturating_add(1);
        self.gesamt = self.gesamt.saturating_add(1);
        if self.eintraege.len() >= self.kapazitaet {
            self.eintraege.pop_front();
            self.verworfen = self.verworfen.saturating_add(1);
        }
        self.eintraege.push_back(eintrag);
    }

    pub fn aufnehmen_dispatch(&mut self, cmd: &str, erlaubt: bool, behandelt: bool) {
        let kat = kategorie_fuer_befehl(cmd);
        if !erlaubt {
            self.aufnehmen(
                kat,
                cmd,
                None,
                TraceStatus::Fehler,
                Some("zugriff_verweigert"),
            );
        } else if behandelt {
            self.aufnehmen(kat, cmd, None, TraceStatus::Gesendet, None);
        } else {
            self.aufnehmen(
                kat,
                cmd,
                None,
                TraceStatus::Fehler,
                Some("unbekannter_befehl"),
            );
        }
    }

    pub fn aufnehmen_ergebnis<T, E: std::fmt::Display>(
        &mut self,
        kategorie: TraceKategorie,
        ereignis: &str,
        start: std::time::Instant,
        res: &Result<T, E>,
    ) {
        let dauer_ms = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
        match res {
            Ok(_) => self.aufnehmen(kategorie, ereignis, Some(dauer_ms), TraceStatus::Ok, None),
            Err(e) => {
                let text = e.to_string();
                self.aufnehmen(
                    kategorie,
                    ereignis,
                    Some(dauer_ms),
                    TraceStatus::Fehler,
                    Some(&text),
                );
            }
        }
    }

    pub fn leeren(&mut self) {
        self.eintraege.clear();
        self.gesamt = 0;
        self.verworfen = 0;
    }

    pub fn statistik(&self) -> TraceStatistik {
        let fehler = self
            .eintraege
            .iter()
            .filter(|e| e.status == TraceStatus::Fehler)
            .count();
        TraceStatistik {
            kapazitaet: self.kapazitaet,
            eintraege: self.eintraege.len(),
            gesamt: self.gesamt,
            verworfen: self.verworfen,
            fehler,
        }
    }

    pub fn snapshot(
        &self,
        kategorie: Option<TraceKategorie>,
        nur_fehler: bool,
        limit: Option<usize>,
    ) -> TraceSnapshot {
        let mut liste: Vec<TraceEintrag> = self
            .eintraege
            .iter()
            .filter(|e| kategorie.is_none_or(|k| e.kategorie == k))
            .filter(|e| !nur_fehler || e.status == TraceStatus::Fehler)
            .cloned()
            .collect();
        if let Some(max) = limit {
            let max = max.min(self.kapazitaet);
            if liste.len() > max {
                liste.drain(..liste.len() - max);
            }
        }
        TraceSnapshot {
            statistik: self.statistik(),
            eintraege: liste,
        }
    }
}

static TRACE_PUFFER: OnceLock<Mutex<TracePuffer>> = OnceLock::new();

fn globaler_puffer() -> &'static Mutex<TracePuffer> {
    TRACE_PUFFER.get_or_init(|| Mutex::new(TracePuffer::default()))
}

fn jetzt_rfc3339() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn systemzeit_rfc3339(t: SystemTime) -> String {
    DateTime::<Utc>::from(t).to_rfc3339_opts(SecondsFormat::Secs, true)
}

fn kuerze(text: &str, max_zeichen: usize) -> String {
    if text.chars().count() <= max_zeichen {
        return text.to_string();
    }
    text.chars().take(max_zeichen).collect()
}

/// Classifies real Tauri command names into `llm`, `db`, or `ipc`.
pub fn kategorie_fuer_befehl(cmd: &str) -> TraceKategorie {
    // Named one by one: neighbours with the same prefix (`tutor_lektion_stand`) only read the vault.
    if matches!(
        cmd,
        "tutor_frage"
            | "gefuehrt_zug"
            | "tutor_frei_frage"
            | "tutor_frei_vorbereiten"
            | "tutor_blatt_lesen"
            | "tutor_kette"
            | "tutor_nachuebung"
            | "tutor_lektion_gliederung_erkennen"
            | "tutor_lektion_vorbereiten"
            | "tutor_lektion_weiter"
            | "tutor_messen_fragen"
            | "tutor_messen_feynman_pruefen"
            | "tutor_uebung_vorbereiten"
            | "tutor_uebung_hilfe"
            | "tutor_uebung_hilfe_waehlen"
            | "tutor_uebung_zeitdruck"
            | "tutor_uebung_erklaeren"
            | "tutor_uebung_theorie"
            | "tutor_uebung_zeile"
            | "tutor_uebung_ansatz"
            | "tutor_uebung_ueberspringen"
            | "muendlich_ki_zug"
            | "ki_probe_erzeugen"
            | "korrektur_vorschlag_holen"
            | "schreiben_ki"
            | "schreiben_ueberdenken"
            | "schreiben_punkte_vorschlagen"
            | "plan_wizard_tutor_fragen"
            | "ab_varianten_erzeugen"
            | "decision_router_waehlen"
            | "physik_benchmark_laufen"
            | "handschrift_erkennen"
            | "brett_aufraeumen"
            | "skript_vorverarbeiten"
            | "vorlesung_gliedern"
            | "dateien_einordnen_vorschlagen"
            | "podcast_skript_entwurf"
            | "gemini_live_start"
    ) {
        return TraceKategorie::Llm;
    }
    if cmd == "vault_open"
        || cmd == "vault_info"
        || cmd == "einblick_stand"
        || cmd == "heute_laden"
        || cmd == "faecher_uebersicht"
        || cmd == "lektionen"
        || cmd == "aufgaben_suchen"
        || cmd.starts_with("backup_")
        || cmd.starts_with("sync_")
        || cmd.starts_with("auto_sync_")
        || cmd.starts_with("brett_")
        || cmd.starts_with("cortex_")
        || cmd.starts_with("notiz_")
        || cmd.starts_with("pruefung_")
        || cmd.starts_with("plan_")
    {
        return TraceKategorie::Db;
    }
    TraceKategorie::Ipc
}

/// Maps any raw error message to a fixed short code so secrets or private text can never leak.
pub fn kurz_fehlercode(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    // Already-mapped canonical codes must pass through unchanged when re-validated during export.
    match lower.as_str() {
        "zugriff_verweigert" | "unbekannter_befehl" | "kein_vault" | "timeout" | "db_fehler"
        | "llm_fehler" | "io_fehler" | "ungueltige_eingabe" | "fehler" => return lower,
        _ => {}
    }
    // Real message openings first: the rest may carry a path or text that hits any word below.
    if lower.starts_with("i/o error at") {
        "io_fehler"
    } else if lower.starts_with("search index:") {
        "db_fehler"
    } else if lower.starts_with("invalid ")
        || lower.starts_with("json error")
        || lower.starts_with("not a vault")
    {
        "ungueltige_eingabe"
    } else if lower.contains("ki-dienst")
        || lower.starts_with("zu viele anfragen")
        || lower.contains("api-schlüssel")
    {
        "llm_fehler"
    } else if lower.contains("zugriff_verweigert") || lower.contains("nur aus dem hauptfenster") {
        "zugriff_verweigert"
    } else if lower.contains("unbekannter_befehl") || lower.contains("unbekannter befehl") {
        "unbekannter_befehl"
    } else if lower.contains("kein_vault") || lower.contains("kein vault") {
        "kein_vault"
    } else if lower.contains("timeout") || lower.contains("zeitüberschreitung") {
        "timeout"
    } else if lower.contains("sqlite") || lower.contains("index") || lower.contains("datenbank") {
        "db_fehler"
    } else if lower.contains("llm") || lower.contains("rate limit") {
        "llm_fehler"
    } else if lower.contains("permission")
        || lower.contains("not found")
        || lower.contains("datei")
        || lower.contains("ordner")
    {
        "io_fehler"
    } else if lower.contains("ungültig") || lower.contains("invalid") {
        "ungueltige_eingabe"
    } else {
        "fehler"
    }
    .to_string()
}

/// Redacts API keys, tokens, auth headers, emails, URLs, user paths, and the active vault path.
pub fn redaktiere_text(text: &str, vault_root: Option<&Path>) -> String {
    redaktiere_mit_vault(text, vault_root)
}

/// Records only what the IPC dispatcher knows: accepted (`gesendet`) or rejected (`fehler`),
/// without fabricating `ok` or a dispatch duration.
pub fn aufzeichnen_dispatch(cmd: &str, erlaubt: bool, behandelt: bool) {
    let mut guard = globaler_puffer().lock().unwrap_or_else(|e| e.into_inner());
    guard.aufnehmen_dispatch(cmd, erlaubt, behandelt);
}

/// Measures a synchronous call and records its real duration, status, and mapped error code.
pub fn messe<T, E: std::fmt::Display>(
    kategorie: TraceKategorie,
    ereignis: &str,
    f: impl FnOnce() -> Result<T, E>,
) -> Result<T, E> {
    let start = std::time::Instant::now();
    let res = f();
    let mut guard = globaler_puffer().lock().unwrap_or_else(|e| e.into_inner());
    guard.aufnehmen_ergebnis(kategorie, ereignis, start, &res);
    res
}

/// Measures an async call and records its real duration, status, and mapped error code.
pub async fn messe_async<T, E: std::fmt::Display>(
    kategorie: TraceKategorie,
    ereignis: &str,
    fut: impl std::future::Future<Output = Result<T, E>>,
) -> Result<T, E> {
    let start = std::time::Instant::now();
    let res = fut.await;
    let mut guard = globaler_puffer().lock().unwrap_or_else(|e| e.into_inner());
    guard.aufnehmen_ergebnis(kategorie, ereignis, start, &res);
    res
}

fn datei_meta_ohne_symlink(pfad: &Path) -> Option<fs::Metadata> {
    let meta = fs::symlink_metadata(pfad).ok()?;
    meta.file_type().is_file().then_some(meta)
}

fn neben_datei_bytes(db_pfad: &Path, endung: &str) -> (u64, Option<SystemTime>) {
    let mut os = db_pfad.as_os_str().to_os_string();
    os.push(endung);
    let pfad = Path::new(&os);
    match datei_meta_ohne_symlink(pfad) {
        Some(m) => (m.len(), m.modified().ok()),
        None => (0, None),
    }
}

/// Reads metadata and the 100-byte SQLite header strictly read-only (`File::open`, no symlinks).
pub fn lese_sqlite_info(db_pfad: &Path) -> SqliteIndexInfo {
    let Some(meta) = datei_meta_ohne_symlink(db_pfad) else {
        return SqliteIndexInfo {
            vorhanden: false,
            gueltig_header: false,
            schema_version: None,
            page_size_bytes: None,
            page_count: None,
            datei_bytes: 0,
            wal_bytes: 0,
            shm_bytes: 0,
            letzte_index_zeit: None,
        };
    };

    let (wal_bytes, wal_mtime) = neben_datei_bytes(db_pfad, "-wal");
    let (shm_bytes, _) = neben_datei_bytes(db_pfad, "-shm");
    let neueste_zeit = [meta.modified().ok(), wal_mtime]
        .into_iter()
        .flatten()
        .max()
        .map(systemzeit_rfc3339);

    let mut header = [0u8; SQLITE_HEADER_BYTES];
    let mut gelesen = 0usize;
    if let Ok(mut f) = File::open(db_pfad) {
        let mut rest = &mut header[..];
        while !rest.is_empty() {
            match f.read(rest) {
                Ok(0) => break,
                Ok(n) => {
                    gelesen += n;
                    rest = &mut rest[n..];
                }
                Err(_) => break,
            }
        }
    }

    let gueltig = gelesen == SQLITE_HEADER_BYTES && &header[..16] == SQLITE_MAGIC;
    let (schema_version, page_size_bytes, page_count) = if gueltig {
        let raw_ps = u16::from_be_bytes([header[16], header[17]]);
        let page_size = if raw_ps == 1 {
            65_536
        } else {
            u32::from(raw_ps)
        };
        let pages = u32::from_be_bytes([header[28], header[29], header[30], header[31]]);
        let user_ver = u32::from_be_bytes([header[60], header[61], header[62], header[63]]);
        (Some(user_ver), Some(page_size), Some(pages))
    } else {
        (None, None, None)
    };

    SqliteIndexInfo {
        vorhanden: true,
        gueltig_header: gueltig,
        schema_version,
        page_size_bytes,
        page_count,
        datei_bytes: meta.len(),
        wal_bytes,
        shm_bytes,
        letzte_index_zeit: neueste_zeit,
    }
}

fn verzeichnis_groesse(root: &Path, bereich: &str) -> SpeicherGroesse {
    let Ok(meta) = fs::symlink_metadata(root) else {
        return SpeicherGroesse {
            bereich: bereich.to_string(),
            bytes: 0,
            dateien: 0,
            gekappt: false,
        };
    };
    if !meta.file_type().is_dir() {
        return SpeicherGroesse {
            bereich: bereich.to_string(),
            bytes: if meta.file_type().is_file() {
                meta.len()
            } else {
                0
            },
            dateien: u64::from(meta.file_type().is_file()),
            gekappt: false,
        };
    }

    let mut stack = vec![(root.to_path_buf(), 0usize)];
    let mut bytes = 0u64;
    let mut dateien = 0u64;
    let mut gesehen = 0usize;
    let mut gekappt = false;

    while let Some((dir, tiefe)) = stack.pop() {
        let Ok(eintraege) = fs::read_dir(&dir) else {
            continue;
        };
        for eintrag in eintraege.flatten() {
            if gesehen >= MAX_SCAN_DATEIEN {
                gekappt = true;
                return SpeicherGroesse {
                    bereich: bereich.to_string(),
                    bytes,
                    dateien,
                    gekappt,
                };
            }
            gesehen += 1;
            let Ok(m) = fs::symlink_metadata(eintrag.path()) else {
                continue;
            };
            let ft = m.file_type();
            if ft.is_symlink() {
                continue;
            }
            if ft.is_file() {
                bytes = bytes.saturating_add(m.len());
                dateien = dateien.saturating_add(1);
            } else if ft.is_dir() && tiefe < MAX_SCAN_TIEFE {
                stack.push((eintrag.path(), tiefe + 1));
            } else if ft.is_dir() {
                gekappt = true;
            }
        }
    }

    SpeicherGroesse {
        bereich: bereich.to_string(),
        bytes,
        dateien,
        gekappt,
    }
}

/// Strictly read-only snapshot of vault schema, object/log counts, SQLite index header,
/// and bounded cache directory sizes. Never creates or modifies any file.
pub fn db_speicher_lesen(state: &AppState) -> Result<DbSpeicherBericht, String> {
    let vault = aktueller_vault(state)?;
    let root = vault.root();
    let einblick = einblick::einblick(&vault).map_err(|e| e.to_string())?;
    let lern_dir = root.join(".lern");
    let index_db = lese_sqlite_info(&lern_dir.join("index.sqlite"));

    let mut tabellen = Vec::with_capacity(einblick.objekte.len() + einblick.logs.len());
    for obj in einblick.objekte {
        tabellen.push(TabellenZaehler {
            name: obj.typ,
            bereich: "objekte".to_string(),
            anzahl: obj.anzahl,
            unlesbar: 0,
            zuletzt: None,
        });
    }
    for log in einblick.logs {
        tabellen.push(TabellenZaehler {
            name: log.ordner,
            bereich: "log".to_string(),
            anzahl: log.ereignisse,
            unlesbar: log.unlesbar,
            zuletzt: log.zuletzt,
        });
    }

    let speicher = vec![
        verzeichnis_groesse(&lern_dir, ".lern"),
        verzeichnis_groesse(&lern_dir.join("pdf-text"), ".lern/pdf-text"),
        verzeichnis_groesse(&lern_dir.join("cache"), ".lern/cache"),
        verzeichnis_groesse(&lern_dir.join("app.log"), ".lern/app.log"),
    ];

    let fehler_anzahl = u32::try_from(einblick.fehler.len())
        .unwrap_or(u32::MAX)
        .saturating_add(einblick.fehler_weitere);

    Ok(DbSpeicherBericht {
        schreibgeschuetzt: true,
        vault_schema_version: vault.info().schema,
        index_db,
        speicher,
        tabellen,
        ki_aufrufe: einblick.ki.aufrufe,
        ki_offen: einblick.ki.offen,
        fehler_anzahl,
        sync_zuletzt: einblick.sync_zuletzt,
        gemessen_am: jetzt_rfc3339(),
    })
}

/// Builds an anonymized diagnostic JSON package from an already-cloned snapshot
/// so the global trace mutex is never held while scanning the vault.
pub fn feedback_paket_aus_snapshot(
    snap: TraceSnapshot,
    state: &AppState,
    app_version: &str,
) -> FeedbackPaket {
    let vault_root = aktueller_vault(state).ok().map(|v| v.root().to_path_buf());
    let trace_auszug = snap
        .eintraege
        .into_iter()
        .map(|mut e| {
            e.ereignis = kuerze(
                &redaktiere_text(&e.ereignis, vault_root.as_deref()),
                MAX_EREIGNIS_ZEICHEN,
            );
            e.fehlercode = e.fehlercode.as_deref().map(kurz_fehlercode);
            e
        })
        .collect();

    FeedbackPaket {
        format_version: 1,
        erstellt_am: jetzt_rfc3339(),
        app_version: app_version.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        redaktion_aktiv: true,
        trace_statistik: snap.statistik,
        trace_auszug,
        db_speicher: db_speicher_lesen(state).ok(),
    }
}

/// Returns the bounded live trace ring buffer snapshot (readable by UI & auto-test).
#[tauri::command]
pub fn inspektor_trace_lesen(
    kategorie: Option<String>,
    nur_fehler: Option<bool>,
    limit: Option<usize>,
) -> Result<TraceSnapshot, String> {
    let kat = kategorie
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(TraceKategorie::parse)
        .transpose()?;
    let guard = globaler_puffer().lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.snapshot(kat, nur_fehler.unwrap_or(false), limit))
}

/// Clears the in-memory live trace ring buffer (never touches the vault or disk).
#[tauri::command]
pub fn inspektor_trace_leeren() -> Result<(), String> {
    let mut guard = globaler_puffer().lock().unwrap_or_else(|e| e.into_inner());
    guard.leeren();
    Ok(())
}

/// Returns strictly read-only vault/index/cache metrics (readable by UI & auto-test).
#[tauri::command]
pub async fn inspektor_db_speicher(
    state: State<'_, AppState>,
) -> Result<DbSpeicherBericht, String> {
    db_speicher_lesen(&state)
}

/// Exports an anonymized 1-click diagnostic package without keys, tokens, or private text.
#[tauri::command]
pub async fn inspektor_feedback_paket(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<FeedbackPaket, String> {
    let version = app.package_info().version.to_string();
    let max = limit.unwrap_or(PAKET_TRACE_STANDARD).min(PAKET_TRACE_MAX);
    // Copy only the bounded snapshot under the lock so IPC tracing never blocks on disk I/O.
    let snap = {
        let guard = globaler_puffer().lock().unwrap_or_else(|e| e.into_inner());
        guard.snapshot(None, false, Some(max))
    };
    Ok(feedback_paket_aus_snapshot(snap, &state, &version))
}

// ---------------------------------------------------------------------------
// Live Glasbox Core: 30-turn RAM ring buffer, non-blocking ingress,
// truncation transparency (> 512 B + SHA-256), and on-demand ArrayBuffer blobs (0.8.90, GB-01).

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PayloadVorschau {
    pub blob_id: String,
    pub raw_bytes: usize,
    pub sha256_hex: String,
    pub gekuerzt: bool,
    pub vorschau_utf8: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CliUsage {
    pub tokens_ein: u64,
    pub tokens_aus: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_treffer: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking_tokens: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GlasboxZug {
    pub seq: u64,
    pub zeit: String,
    pub wahrheits_grenze: WahrheitsGrenze,
    pub anbieter: String,
    pub modell: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub endpunkt: Option<String>,
    pub dauer_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erstes_wort_ms: Option<u64>,
    pub status: TraceStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fehlercode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eingabe: Option<PayloadVorschau>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ausgabe: Option<PayloadVorschau>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_flags: Option<PayloadVorschau>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_usage: Option<CliUsage>,
    /// Whitelisted reasoning/thinking effort sent on the wire (`minimal|low|medium|high`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aufwand: Option<String>,
    /// Provider-reported token usage parsed from the captured HTTP JSON/SSE response.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub http_usage: Option<CliUsage>,
    #[serde(default)]
    pub ausgabe_gekappt: bool,
    /// Productive G1–G6 accounting, prefix token bar, steering verdicts, and prompt-cache diff (0.8.90, GB-02).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assembler: Option<ZugAssemblerBericht>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GlasboxStatistik {
    pub kapazitaet: usize,
    pub eintraege: usize,
    pub gesamt: u64,
    pub dropped_total: u64,
    pub verworfen_ring: u64,
    pub fehler: usize,
    pub blobs_bytes: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GlasboxSnapshot {
    pub statistik: GlasboxStatistik,
    pub zuege: Vec<GlasboxZug>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GlasboxLiveEreignis {
    pub zug: GlasboxZug,
    pub dropped_total: u64,
}

#[derive(Debug, Clone)]
pub struct CliSubprozessAufnahme {
    pub programm: String,
    pub flags: Vec<String>,
    pub modell: String,
    pub stdin: Bytes,
    pub stdout_jsonl: Bytes,
    pub stdout_gekappt: bool,
    pub usage: Option<CliUsage>,
    pub dauer_ms: u64,
    pub erstes_wort_ms: Option<u64>,
    pub exit_code: Option<i32>,
    pub fehler: Option<String>,
    pub lauf_id: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct GlasboxAssemblerAufnahme {
    pub modell: String,
    pub anbieter: Option<String>,
    /// Session/view/role key so prefix diffs only compare turns within the same context.
    pub kontext_schluessel: Option<String>,
    /// Number of HTTP/CLI rounds executed in this turn (attaches report to follow-up rounds too).
    pub runden_anzahl: usize,
    /// Optional run correlation ID to isolate parallel turns on the same model/boundary.
    pub lauf_id: Option<u64>,
    pub bericht: ZugAssemblerBericht,
    /// Monotonic timestamp (ms since arbitrary origin) for deterministic TTL diffing.
    pub zeit_ms: u64,
}

#[derive(Debug)]
pub enum GlasboxRohZug {
    Http(lern_ki_http::HttpWireAufnahme),
    Cli(CliSubprozessAufnahme),
    Assembler(GlasboxAssemblerAufnahme),
}

fn decodiere_vorschau_fenster(raw: &[u8]) -> String {
    let slice = if raw.len() <= VORSCHAU_REDAKTION_FENSTER {
        raw
    } else {
        let cut = &raw[..VORSCHAU_REDAKTION_FENSTER];
        match std::str::from_utf8(cut) {
            Ok(s) => return s.to_string(),
            Err(e) if e.error_len().is_none() => &cut[..e.valid_up_to()],
            Err(_) => cut,
        }
    };
    String::from_utf8_lossy(slice).into_owned()
}

/// Builds transparent preview metadata for any payload: exact `raw_bytes`, `sha256_hex`,
/// `gekuerzt` (`true` when > 512 B), and redacted UTF-8-safe preview (`<= 512 B`).
pub fn baue_payload_vorschau(
    blob_id: impl Into<String>,
    raw: &[u8],
    vault_root: Option<&Path>,
) -> PayloadVorschau {
    let raw_bytes = raw.len();
    let hash = sha256_hex(raw);
    let fenster = decodiere_vorschau_fenster(raw);
    let redaktiert = redaktiere_text(&fenster, vault_root);
    let gekuerzt = raw_bytes > VORSCHAU_MAX_BYTES || redaktiert.len() > VORSCHAU_MAX_BYTES;
    let vorschau_utf8 = kuerze_utf8_bytes(&redaktiert, VORSCHAU_MAX_BYTES).to_string();
    PayloadVorschau {
        blob_id: blob_id.into(),
        raw_bytes,
        sha256_hex: hash,
        gekuerzt,
        vorschau_utf8,
    }
}

#[derive(Debug)]
struct GlasboxZugIntern {
    zug: GlasboxZug,
    blobs: Vec<(String, Bytes)>,
    lauf_id: Option<u64>,
    assembler_zeit_ms: Option<u64>,
    assembler_kontext: Option<String>,
}

fn redaktiere_kurz(text: &str, max_bytes: usize, vault_root: Option<&Path>) -> String {
    let bereinigt = redaktiere_text(text, vault_root);
    kuerze_utf8_bytes(&bereinigt, max_bytes).to_string()
}

fn redaktiere_assembler_bericht(bericht: &mut ZugAssemblerBericht, vault_root: Option<&Path>) {
    for g in &mut bericht.gedaechtnisse {
        for k in &mut g.kandidaten {
            k.quelle = redaktiere_kurz(&k.quelle, MAX_EREIGNIS_ZEICHEN, vault_root);
            k.titel = redaktiere_kurz(&k.titel, MAX_EREIGNIS_ZEICHEN, vault_root);
            if let Some(d) = k.detail.as_mut() {
                *d = redaktiere_kurz(d, VORSCHAU_MAX_BYTES, vault_root);
            }
        }
    }
    for v in &mut bericht.verdicts {
        v.begruendung = redaktiere_kurz(&v.begruendung, VORSCHAU_MAX_BYTES, vault_root);
        if let Some(z) = v.ziel.as_mut() {
            *z = redaktiere_kurz(z, MAX_EREIGNIS_ZEICHEN, vault_root);
        }
        if let Some(vorher) = v.vorher.as_mut() {
            *vorher = redaktiere_kurz(vorher, VORSCHAU_MAX_BYTES, vault_root);
        }
        if let Some(nachher) = v.nachher.as_mut() {
            *nachher = redaktiere_kurz(nachher, VORSCHAU_MAX_BYTES, vault_root);
        }
    }
}

fn ist_snapshot_suffix(rest: &str) -> bool {
    let Some(suffix) = rest.strip_prefix('-').or_else(|| rest.strip_prefix('@')) else {
        return false;
    };
    let bytes = suffix.as_bytes();
    // Dated snapshots: `YYYYMMDD` (Anthropic/Google) or `YYYY-MM-DD` (OpenAI).
    if bytes.len() == 8 && bytes.iter().all(u8::is_ascii_digit) {
        return true;
    }
    if bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        return true;
    }
    if suffix == "latest" || suffix == "preview" || suffix == "exp" {
        return true;
    }
    if let Some(tail) = suffix
        .strip_prefix("preview-")
        .or_else(|| suffix.strip_prefix("exp-"))
    {
        return !tail.is_empty()
            && tail
                .bytes()
                .all(|b| b.is_ascii_digit() || b == b'-' || b == b'.');
    }
    false
}

fn modell_passt(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    a.strip_prefix(b).is_some_and(ist_snapshot_suffix)
        || b.strip_prefix(a).is_some_and(ist_snapshot_suffix)
}

/// Bounded in-memory ring buffer holding the last 30 tutor turns and their exact raw `Bytes` blobs.
#[derive(Debug)]
pub struct GlasboxPuffer {
    kapazitaet: usize,
    naechste_seq: u64,
    gesamt: u64,
    verworfen_ring: u64,
    eintraege: VecDeque<GlasboxZugIntern>,
}

impl Default for GlasboxPuffer {
    fn default() -> Self {
        Self::neu(MAX_GLASBOX_ZUEGE)
    }
}

impl GlasboxPuffer {
    pub fn neu(kapazitaet: usize) -> Self {
        let cap = kapazitaet.max(1);
        Self {
            kapazitaet: cap,
            naechste_seq: 1,
            gesamt: 0,
            verworfen_ring: 0,
            eintraege: VecDeque::with_capacity(cap.min(MAX_GLASBOX_ZUEGE)),
        }
    }

    #[cfg(test)]
    pub fn aufnehmen(&mut self, roh: GlasboxRohZug, vault_root: Option<&Path>) -> GlasboxZug {
        self.aufnehmen_alle(roh, vault_root)
            .pop()
            .expect("aufnehmen_alle always produces at least one GlasboxZug")
    }

    pub fn aufnehmen_alle(
        &mut self,
        roh: GlasboxRohZug,
        vault_root: Option<&Path>,
    ) -> Vec<GlasboxZug> {
        if let GlasboxRohZug::Assembler(mut asm) = roh {
            redaktiere_assembler_bericht(&mut asm.bericht, vault_root);
            let modell_bereinigt = kuerze(
                &redaktiere_text(&asm.modell, vault_root),
                MAX_EREIGNIS_ZEICHEN,
            );
            let erwartete_grenze = if asm.anbieter.as_deref() == Some("claude-cli") {
                WahrheitsGrenze::CliSubprocessStdio
            } else {
                WahrheitsGrenze::HttpWireBytes
            };
            // When a run ID is supplied, match strictly on that run ID (plus boundary and model)
            // so interleaved parallel turns never steal each other's reports; fall back to
            // untagged boundary/model matching only when `lauf_id` is `None`.
            let max_runden = asm.runden_anzahl.max(1);
            let mut ziel_indices = Vec::new();
            for (idx, e) in self.eintraege.iter().enumerate().rev() {
                let passt_lauf = match asm.lauf_id {
                    Some(id) => e.lauf_id == Some(id),
                    None => e.lauf_id.is_none(),
                };
                if !passt_lauf
                    || e.zug.wahrheits_grenze != erwartete_grenze
                    || !modell_passt(&e.zug.modell, &modell_bereinigt)
                {
                    continue;
                }
                if e.zug.assembler.is_some() {
                    break;
                }
                ziel_indices.push(idx);
                if ziel_indices.len() >= max_runden {
                    break;
                }
            }
            ziel_indices.reverse();

            // Compare prefix only against the last completed turn in the same context/run,
            // never across unrelated sessions or overlapping parallel runs.
            let erste_ziel_idx = ziel_indices
                .first()
                .copied()
                .unwrap_or(self.eintraege.len());
            let mut vorher_info = self
                .eintraege
                .iter()
                .take(erste_ziel_idx)
                .rev()
                .find(|e| {
                    if e.zug.assembler.is_none() {
                        return false;
                    }
                    let kontext_passt = match (&asm.kontext_schluessel, asm.lauf_id) {
                        (Some(_), _) => e.assembler_kontext == asm.kontext_schluessel,
                        (None, Some(id)) => e.lauf_id == Some(id),
                        (None, None) => e.lauf_id.is_none(),
                    };
                    if !kontext_passt {
                        return false;
                    }
                    let ist_paralleler_lauf = e.lauf_id.is_some()
                        && e.lauf_id != asm.lauf_id
                        && self
                            .eintraege
                            .iter()
                            .skip(erste_ziel_idx)
                            .any(|sp| sp.lauf_id == e.lauf_id);
                    !ist_paralleler_lauf
                })
                .and_then(|e| {
                    e.zug.assembler.as_ref().map(|a| {
                        (
                            e.zug.seq,
                            e.zug.modell.clone(),
                            a.praefix_balken.clone(),
                            a.verlauf_hashes.clone(),
                            e.assembler_zeit_ms.unwrap_or(asm.zeit_ms),
                        )
                    })
                });

            if !ziel_indices.is_empty() {
                let mut aktualisiert = Vec::with_capacity(ziel_indices.len());
                for idx in ziel_indices {
                    let mut bericht = asm.bericht.clone();
                    let eintrag = &mut self.eintraege[idx];
                    if let Some((v_seq, v_modell, v_balken, v_hashes, v_zeit_ms)) = &vorher_info {
                        let abstand_ms = asm.zeit_ms.saturating_sub(*v_zeit_ms);
                        let mut diff = vergleiche_prompt_cache(
                            *v_seq,
                            v_modell,
                            &eintrag.zug.modell,
                            v_balken,
                            &bericht.praefix_balken,
                            v_hashes,
                            &bericht.verlauf_hashes,
                            abstand_ms,
                            PROMPT_CACHE_TTL_MS,
                        );
                        let antwort_bytes = eintrag.zug.ausgabe.as_ref().and_then(|a| {
                            eintrag
                                .blobs
                                .iter()
                                .find(|(id, _)| id == &a.blob_id)
                                .map(|(_, b)| b.as_ref())
                        });
                        if let Some(messung) = glassbox::cache_messung(&eintrag.zug, antwort_bytes)
                        {
                            pruefe_cache_diff_gegen_messung(
                                &mut diff,
                                messung.treffer,
                                messung.eingabe,
                            );
                        }
                        bericht.cache_diff = Some(diff);
                    }
                    vorher_info = Some((
                        eintrag.zug.seq,
                        eintrag.zug.modell.clone(),
                        bericht.praefix_balken.clone(),
                        bericht.verlauf_hashes.clone(),
                        asm.zeit_ms,
                    ));
                    eintrag.zug.assembler = Some(bericht);
                    eintrag.assembler_zeit_ms = Some(asm.zeit_ms);
                    eintrag.assembler_kontext = asm.kontext_schluessel.clone();
                    aktualisiert.push(eintrag.zug.clone());
                }
                return aktualisiert;
            }

            if let Some((v_seq, v_modell, v_balken, v_hashes, v_zeit_ms)) = vorher_info {
                let abstand_ms = asm.zeit_ms.saturating_sub(v_zeit_ms);
                asm.bericht.cache_diff = Some(vergleiche_prompt_cache(
                    v_seq,
                    &v_modell,
                    &modell_bereinigt,
                    &v_balken,
                    &asm.bericht.praefix_balken,
                    &v_hashes,
                    &asm.bericht.verlauf_hashes,
                    abstand_ms,
                    PROMPT_CACHE_TTL_MS,
                ));
            }

            let seq = self.naechste_seq;
            self.naechste_seq = self.naechste_seq.saturating_add(1);
            self.gesamt = self.gesamt.saturating_add(1);
            let anbieter = asm.anbieter.unwrap_or_else(|| "assembler".to_string());
            let grenze = if anbieter == "claude-cli" {
                WahrheitsGrenze::CliSubprocessStdio
            } else {
                WahrheitsGrenze::HttpWireBytes
            };
            let zug = GlasboxZug {
                seq,
                zeit: jetzt_rfc3339(),
                wahrheits_grenze: grenze,
                anbieter,
                modell: modell_bereinigt,
                endpunkt: None,
                dauer_ms: 0,
                erstes_wort_ms: None,
                status: TraceStatus::Ok,
                http_status: None,
                exit_code: None,
                fehlercode: None,
                eingabe: None,
                ausgabe: None,
                cli_flags: None,
                cli_usage: None,
                aufwand: None,
                http_usage: None,
                ausgabe_gekappt: false,
                assembler: Some(asm.bericht),
            };
            if self.eintraege.len() >= self.kapazitaet {
                self.eintraege.pop_front();
                self.verworfen_ring = self.verworfen_ring.saturating_add(1);
            }
            self.eintraege.push_back(GlasboxZugIntern {
                zug: zug.clone(),
                blobs: Vec::new(),
                lauf_id: asm.lauf_id,
                assembler_zeit_ms: Some(asm.zeit_ms),
                assembler_kontext: asm.kontext_schluessel,
            });
            return vec![zug];
        }

        let seq = self.naechste_seq;
        self.naechste_seq = self.naechste_seq.saturating_add(1);
        self.gesamt = self.gesamt.saturating_add(1);

        let mut blobs: Vec<(String, Bytes)> = Vec::with_capacity(3);
        let (zug, lauf_id) = match roh {
            GlasboxRohZug::Http(http) => {
                let lauf_id = http.lauf_id;
                let aufwand = glassbox::http_aufwand(&http.request_body);
                let req_id = format!("zug-{seq}-req");
                let eingabe = baue_payload_vorschau(&req_id, &http.request_body, vault_root);
                blobs.push((req_id, http.request_body));

                let mut http_usage = None;
                let ausgabe = http.response_body.map(|res_bytes| {
                    http_usage = glassbox::http_usage(&res_bytes).map(|u| CliUsage {
                        tokens_ein: u.eingabe.unwrap_or(0),
                        tokens_aus: u.ausgabe.unwrap_or(0),
                        cache_treffer: u.cache_treffer,
                        thinking_tokens: u.thinking,
                    });
                    let res_id = format!("zug-{seq}-res");
                    let v = baue_payload_vorschau(&res_id, &res_bytes, vault_root);
                    blobs.push((res_id, res_bytes));
                    v
                });
                let fehlercode = http.fehler.as_deref().map(kurz_fehlercode);
                let status =
                    if fehlercode.is_some() || http.response_status.is_some_and(|s| s != 200) {
                        TraceStatus::Fehler
                    } else {
                        TraceStatus::Ok
                    };
                (
                    GlasboxZug {
                        seq,
                        zeit: jetzt_rfc3339(),
                        wahrheits_grenze: http.wahrheits_grenze,
                        anbieter: http.anbieter.to_string(),
                        modell: kuerze(
                            &redaktiere_text(&http.modell, vault_root),
                            MAX_EREIGNIS_ZEICHEN,
                        ),
                        endpunkt: Some(http.endpunkt),
                        dauer_ms: http.dauer_ms,
                        erstes_wort_ms: http.erstes_wort_ms,
                        status,
                        http_status: http.response_status,
                        exit_code: None,
                        fehlercode,
                        eingabe: Some(eingabe),
                        ausgabe,
                        cli_flags: None,
                        cli_usage: None,
                        aufwand,
                        http_usage,
                        ausgabe_gekappt: http.response_gekappt,
                        assembler: None,
                    },
                    lauf_id,
                )
            }
            GlasboxRohZug::Cli(cli) => {
                let lauf_id = cli.lauf_id;
                let aufwand = glassbox::cli_aufwand(&cli.flags);
                let stdin_id = format!("zug-{seq}-stdin");
                let eingabe = baue_payload_vorschau(&stdin_id, &cli.stdin, vault_root);
                blobs.push((stdin_id, cli.stdin));

                let ausgabe = if cli.stdout_jsonl.is_empty() {
                    None
                } else {
                    let out_id = format!("zug-{seq}-stdout");
                    let v = baue_payload_vorschau(&out_id, &cli.stdout_jsonl, vault_root);
                    blobs.push((out_id, cli.stdout_jsonl));
                    Some(v)
                };

                let flags_json = serde_json::json!({
                    "programm": cli.programm,
                    "flags": cli.flags,
                });
                let flags_bytes = lern_ki_http::serialisiere_einmal(&flags_json);
                let flags_id = format!("zug-{seq}-flags");
                let cli_flags = baue_payload_vorschau(&flags_id, &flags_bytes, vault_root);
                blobs.push((flags_id, flags_bytes));

                let fehlercode = cli.fehler.as_deref().map(kurz_fehlercode);
                let status = if fehlercode.is_some() || cli.exit_code.is_some_and(|code| code != 0)
                {
                    TraceStatus::Fehler
                } else {
                    TraceStatus::Ok
                };
                (
                    GlasboxZug {
                        seq,
                        zeit: jetzt_rfc3339(),
                        wahrheits_grenze: WahrheitsGrenze::CliSubprocessStdio,
                        anbieter: "claude-cli".to_string(),
                        modell: kuerze(
                            &redaktiere_text(&cli.modell, vault_root),
                            MAX_EREIGNIS_ZEICHEN,
                        ),
                        endpunkt: None,
                        dauer_ms: cli.dauer_ms,
                        erstes_wort_ms: cli.erstes_wort_ms,
                        status,
                        http_status: None,
                        exit_code: cli.exit_code,
                        fehlercode,
                        eingabe: Some(eingabe),
                        ausgabe,
                        cli_flags: Some(cli_flags),
                        cli_usage: cli.usage,
                        aufwand,
                        http_usage: None,
                        ausgabe_gekappt: cli.stdout_gekappt,
                        assembler: None,
                    },
                    lauf_id,
                )
            }
            GlasboxRohZug::Assembler(_) => unreachable!("handled above"),
        };

        if self.eintraege.len() >= self.kapazitaet {
            // Dropping the evicted turn automatically frees its raw `Bytes` blobs.
            self.eintraege.pop_front();
            self.verworfen_ring = self.verworfen_ring.saturating_add(1);
        }
        self.eintraege.push_back(GlasboxZugIntern {
            zug: zug.clone(),
            blobs,
            lauf_id,
            assembler_zeit_ms: None,
            assembler_kontext: None,
        });
        vec![zug]
    }

    pub fn leeren(&mut self) {
        self.eintraege.clear();
        self.gesamt = 0;
        self.verworfen_ring = 0;
    }

    pub fn blob(&self, blob_id: &str) -> Option<Bytes> {
        self.eintraege
            .iter()
            .rev()
            .flat_map(|e| e.blobs.iter())
            .find(|(id, _)| id == blob_id)
            .map(|(_, bytes)| bytes.clone())
    }

    pub fn statistik(&self, dropped_total: u64) -> GlasboxStatistik {
        let fehler = self
            .eintraege
            .iter()
            .filter(|e| e.zug.status == TraceStatus::Fehler)
            .count();
        let blobs_bytes = self
            .eintraege
            .iter()
            .flat_map(|e| e.blobs.iter())
            .map(|(_, b)| b.len())
            .sum();
        GlasboxStatistik {
            kapazitaet: self.kapazitaet,
            eintraege: self.eintraege.len(),
            gesamt: self.gesamt,
            dropped_total,
            verworfen_ring: self.verworfen_ring,
            fehler,
            blobs_bytes,
        }
    }

    pub fn snapshot(&self, dropped_total: u64, limit: Option<usize>) -> GlasboxSnapshot {
        let mut zuege: Vec<GlasboxZug> = self.eintraege.iter().map(|e| e.zug.clone()).collect();
        if let Some(max) = limit {
            let max = max.min(self.kapazitaet);
            if zuege.len() > max {
                zuege.drain(..zuege.len() - max);
            }
        }
        GlasboxSnapshot {
            statistik: self.statistik(dropped_total),
            zuege,
        }
    }
}

/// Strictly non-blocking lock-free ingress handle (`tokio::sync::mpsc::Sender::try_send`)
/// with a visible atomic `dropped_total` counter.
#[derive(Clone, Debug)]
pub struct GlasboxKanal {
    tx: tokio::sync::mpsc::Sender<GlasboxRohZug>,
    dropped_total: Arc<AtomicU64>,
}

impl GlasboxKanal {
    pub fn neu(kapazitaet: usize) -> (Self, tokio::sync::mpsc::Receiver<GlasboxRohZug>) {
        let (tx, rx) = tokio::sync::mpsc::channel(kapazitaet.max(1));
        (
            Self {
                tx,
                dropped_total: Arc::new(AtomicU64::new(0)),
            },
            rx,
        )
    }

    /// Enqueues without ever blocking or returning an error to the learning path.
    /// Increments `dropped_total` immediately on backpressure or disconnection.
    pub fn try_send(&self, zug: GlasboxRohZug) -> bool {
        if self.tx.try_send(zug).is_err() {
            self.dropped_total.fetch_add(1, Ordering::Relaxed);
            return false;
        }
        true
    }

    pub fn dropped_total(&self) -> u64 {
        self.dropped_total.load(Ordering::Relaxed)
    }

    pub fn reset_dropped(&self) {
        self.dropped_total.store(0, Ordering::Relaxed);
    }
}

/// Generic over the runtime so the CI proof drives this very worker with Tauri's mock runtime (GB-04).
struct GlasboxDienst<R: tauri::Runtime = tauri::Wry> {
    kanal: GlasboxKanal,
    puffer: Arc<Mutex<GlasboxPuffer>>,
    vault_root: Arc<Mutex<Option<PathBuf>>>,
    app_handle: Arc<Mutex<Option<tauri::AppHandle<R>>>>,
    /// Filled only while the `glassbox` window is open (GB-03).
    abo: glassbox::AboPlatz,
}

impl<R: tauri::Runtime> GlasboxDienst<R> {
    fn starten(kapazitaet: usize) -> Self {
        let (kanal, mut rx) = GlasboxKanal::neu(kapazitaet);
        let puffer = Arc::new(Mutex::new(GlasboxPuffer::default()));
        let vault_root: Arc<Mutex<Option<PathBuf>>> = Arc::new(Mutex::new(None));
        let app_handle: Arc<Mutex<Option<tauri::AppHandle<R>>>> = Arc::new(Mutex::new(None));

        let v_bg = Arc::clone(&vault_root);
        let a_bg = Arc::clone(&app_handle);
        let abo = glassbox::AboPlatz::default();
        let quelle = glassbox::Quelle {
            abo: Arc::clone(&abo),
            puffer: Arc::clone(&puffer),
            dropped_total: Arc::clone(&kanal.dropped_total),
        };

        let _ = std::thread::Builder::new()
            .name("inspektor-glasbox".into())
            .spawn(move || {
                while let Some(roh) = rx.blocking_recv() {
                    let root = v_bg.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    let zuege = {
                        let mut guard = quelle.puffer.lock().unwrap_or_else(|e| e.into_inner());
                        guard.aufnehmen_alle(roh, root.as_deref())
                    };
                    let handle = a_bg.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    for zug in zuege {
                        quelle.melde(&zug);
                        if let Some(app) = handle.as_ref() {
                            let ereignis = GlasboxLiveEreignis {
                                zug,
                                dropped_total: quelle.dropped_total.load(Ordering::Relaxed),
                            };
                            let _ = app.emit_to("main", GLASBOX_EVENT_NAME, &ereignis);
                        }
                    }
                }
            });

        Self {
            kanal,
            puffer,
            vault_root,
            app_handle,
            abo,
        }
    }

    fn quelle(&self) -> glassbox::Quelle {
        glassbox::Quelle {
            abo: Arc::clone(&self.abo),
            puffer: Arc::clone(&self.puffer),
            dropped_total: Arc::clone(&self.kanal.dropped_total),
        }
    }

    fn blob_antwort(&self, blob_id: &str) -> Result<tauri::ipc::Response, String> {
        // Clone only the O(1) `Bytes` handle under the lock; copy to `Vec<u8>` outside.
        let bytes = {
            let guard = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
            guard.blob(blob_id)
        };
        glasbox_blob_antwort(bytes, blob_id)
    }
}

static GLASBOX: OnceLock<GlasboxDienst> = OnceLock::new();

fn glasbox_dienst() -> &'static GlasboxDienst {
    GLASBOX.get_or_init(|| GlasboxDienst::starten(GLASBOX_KANAL_KAPAZITAET))
}

/// Attaches the Tauri app handle so ingested turns are also emitted as live events.
pub fn verbinde_app(handle: tauri::AppHandle) {
    let dienst = glasbox_dienst();
    *dienst.app_handle.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
}

/// Updates the active vault root used by `redaktiere_mit_vault` for live preview redaction.
pub fn setze_vault_root(root: Option<PathBuf>) {
    let dienst = glasbox_dienst();
    *dienst.vault_root.lock().unwrap_or_else(|e| e.into_inner()) = root;
}

/// Returns a non-blocking, zero-copy `lern_ki_http::Wiretap` sink feeding the RAM ring buffer.
pub fn http_wiretap() -> lern_ki_http::Wiretap {
    kanal_wiretap(glasbox_dienst().kanal.clone())
}

fn kanal_wiretap(kanal: GlasboxKanal) -> lern_ki_http::Wiretap {
    Arc::new(move |aufnahme| {
        let _ = kanal.try_send(GlasboxRohZug::Http(aufnahme));
    })
}

static GLASBOX_URSPRUNG: OnceLock<std::time::Instant> = OnceLock::new();

/// Monotonic millisecond timestamp for prompt-cache TTL comparisons across turns.
pub fn glasbox_zeit_ms() -> u64 {
    let start = GLASBOX_URSPRUNG.get_or_init(std::time::Instant::now);
    u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// Enqueues a CLI subprocess boundary capture (`CliSubprocessStdio`) without ever blocking or failing.
#[cfg_attr(not(feature = "abo-motor"), allow(dead_code))]
pub fn aufzeichnen_cli_subprozess(aufnahme: CliSubprozessAufnahme) {
    let _ = glasbox_dienst()
        .kanal
        .try_send(GlasboxRohZug::Cli(aufnahme));
}

/// Enqueues a productive turn's G1–G6 assembler accounting, prefix token bar, and steering verdicts
/// without ever blocking or failing (0.8.90, GB-02).
pub fn aufzeichnen_assembler(
    modell: &str,
    anbieter: Option<&str>,
    kontext_schluessel: Option<String>,
    runden_anzahl: usize,
    lauf_id: Option<u64>,
    bericht: ZugAssemblerBericht,
) {
    let _ = glasbox_dienst()
        .kanal
        .try_send(GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
            modell: modell.to_string(),
            anbieter: anbieter.map(str::to_string),
            kontext_schluessel,
            runden_anzahl: runden_anzahl.max(1),
            lauf_id,
            bericht,
            zeit_ms: glasbox_zeit_ms(),
        }));
}

/// Converts an optional raw blob into a binary `tauri::ipc::Response` (ArrayBuffer).
pub fn glasbox_blob_antwort(
    bytes: Option<Bytes>,
    blob_id: &str,
) -> Result<tauri::ipc::Response, String> {
    let Some(bytes) = bytes else {
        return Err(format!(
            "Blob '{blob_id}' nicht im RAM-Puffer vorhanden (evtl. verdrängt oder geleert)."
        ));
    };
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

/// Returns the bounded 30-turn Live Glasbox RAM ring buffer snapshot.
#[tauri::command]
pub fn inspektor_glasbox_lesen(limit: Option<usize>) -> Result<GlasboxSnapshot, String> {
    let dienst = glasbox_dienst();
    let guard = dienst.puffer.lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.snapshot(dienst.kanal.dropped_total(), limit))
}

/// Returns the exact full raw payload blob from the 30-turn RAM buffer as an IPC ArrayBuffer.
#[tauri::command]
pub fn inspektor_glasbox_blob(blob_id: String) -> Result<tauri::ipc::Response, String> {
    glasbox_dienst().blob_antwort(&blob_id)
}

/// Clears the 30-turn Live Glasbox RAM ring buffer and resets `dropped_total`.
#[tauri::command]
pub fn inspektor_glasbox_leeren() -> Result<(), String> {
    let dienst = glasbox_dienst();
    let mut guard = dienst.puffer.lock().unwrap_or_else(|e| e.into_inner());
    guard.leeren();
    dienst.kanal.reset_dropped();
    Ok(())
}

pub mod glassbox;

#[cfg(test)]
mod beweis_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;
    use std::io::Write;

    fn gueltiger_sqlite_header(user_version: u32, page_size: u16, page_count: u32) -> [u8; 100] {
        let mut h = [0u8; 100];
        h[..16].copy_from_slice(SQLITE_MAGIC);
        h[16..18].copy_from_slice(&page_size.to_be_bytes());
        h[28..32].copy_from_slice(&page_count.to_be_bytes());
        h[60..64].copy_from_slice(&user_version.to_be_bytes());
        h
    }

    #[test]
    fn ringpuffer_ueberlauf_verwirft_aelteste_eintraege() {
        let mut p = TracePuffer::neu(MAX_TRACE_EINTRAEGE);
        for i in 0..(MAX_TRACE_EINTRAEGE + 50) {
            let status = if i % 10 == 0 {
                TraceStatus::Fehler
            } else {
                TraceStatus::Ok
            };
            p.aufnehmen(
                TraceKategorie::Ipc,
                &format!("cmd_{i}"),
                Some(i as u64),
                status,
                (status == TraceStatus::Fehler).then_some("timeout"),
            );
        }
        let stat = p.statistik();
        assert_eq!(stat.kapazitaet, MAX_TRACE_EINTRAEGE);
        assert_eq!(stat.eintraege, MAX_TRACE_EINTRAEGE);
        assert_eq!(stat.gesamt, (MAX_TRACE_EINTRAEGE + 50) as u64);
        assert_eq!(stat.verworfen, 50);

        let snap = p.snapshot(None, false, None);
        assert_eq!(snap.eintraege.len(), MAX_TRACE_EINTRAEGE);
        assert_eq!(snap.eintraege.first().unwrap().ereignis, "cmd_50");
        assert_eq!(
            snap.eintraege.last().unwrap().ereignis,
            format!("cmd_{}", MAX_TRACE_EINTRAEGE + 49)
        );
        assert_eq!(snap.eintraege.first().unwrap().seq, 51);
        assert_eq!(
            snap.eintraege.last().unwrap().seq,
            (MAX_TRACE_EINTRAEGE + 50) as u64
        );
    }

    #[test]
    fn ringpuffer_filtert_nach_kategorie_fehler_und_limit() {
        let mut p = TracePuffer::neu(16);
        p.aufnehmen(TraceKategorie::Ipc, "a", Some(1), TraceStatus::Ok, None);
        p.aufnehmen(
            TraceKategorie::Llm,
            "tutor_frage",
            Some(42),
            TraceStatus::Fehler,
            Some("timeout"),
        );
        p.aufnehmen(
            TraceKategorie::Db,
            "vault_open",
            Some(5),
            TraceStatus::Ok,
            None,
        );
        p.aufnehmen(
            TraceKategorie::Db,
            "heute_laden",
            Some(8),
            TraceStatus::Fehler,
            Some("io_fehler"),
        );

        let nur_llm = p.snapshot(Some(TraceKategorie::Llm), false, None);
        assert_eq!(nur_llm.eintraege.len(), 1);
        assert_eq!(nur_llm.eintraege[0].ereignis, "tutor_frage");

        let nur_fehler = p.snapshot(None, true, None);
        assert_eq!(nur_fehler.eintraege.len(), 2);
        assert_eq!(nur_fehler.statistik.fehler, 2);

        let begrenzt = p.snapshot(None, false, Some(2));
        assert_eq!(begrenzt.eintraege.len(), 2);
        assert_eq!(begrenzt.eintraege[0].ereignis, "vault_open");
        assert_eq!(begrenzt.eintraege[1].ereignis, "heute_laden");

        p.leeren();
        assert_eq!(p.statistik().eintraege, 0);
        assert_eq!(p.statistik().gesamt, 0);
        assert_eq!(p.statistik().verworfen, 0);
    }

    #[test]
    fn inspektor_befehle_werden_nicht_selbst_aufgezeichnet() {
        let mut p = TracePuffer::neu(10);
        p.aufnehmen(
            TraceKategorie::Ipc,
            "inspektor_trace_lesen",
            None,
            TraceStatus::Gesendet,
            None,
        );
        p.aufnehmen(
            TraceKategorie::Ipc,
            "inspektor_db_speicher",
            None,
            TraceStatus::Gesendet,
            None,
        );
        p.aufnehmen(
            TraceKategorie::Db,
            "heute_laden",
            Some(3),
            TraceStatus::Ok,
            None,
        );
        assert_eq!(p.statistik().eintraege, 1);
        assert_eq!(
            p.snapshot(None, false, None).eintraege[0].ereignis,
            "heute_laden"
        );
    }

    #[test]
    fn dispatch_und_ergebnis_sind_ehrlich_ohne_fake_ok() {
        let mut p = TracePuffer::neu(10);
        p.aufnehmen_dispatch("tutor_frage", true, true);
        p.aufnehmen_dispatch("vault_oeffnen", false, false);
        p.aufnehmen_dispatch("gibt_es_nicht", true, false);
        let start = std::time::Instant::now();
        let err: Result<(), &str> = Err("Timeout beim Aufruf");
        p.aufnehmen_ergebnis(TraceKategorie::Llm, "tutor_frage", start, &err);
        let ok: Result<(), &str> = Ok(());
        p.aufnehmen_ergebnis(TraceKategorie::Db, "heute_laden", start, &ok);

        let eintraege = p.snapshot(None, false, None).eintraege;
        assert_eq!(eintraege.len(), 5);
        assert_eq!(eintraege[0].status, TraceStatus::Gesendet);
        assert_eq!(eintraege[0].dauer_ms, None);
        assert_eq!(eintraege[1].status, TraceStatus::Fehler);
        assert_eq!(eintraege[1].dauer_ms, None);
        assert_eq!(
            eintraege[1].fehlercode.as_deref(),
            Some("zugriff_verweigert")
        );
        assert_eq!(eintraege[2].status, TraceStatus::Fehler);
        assert_eq!(
            eintraege[2].fehlercode.as_deref(),
            Some("unbekannter_befehl")
        );
        assert_eq!(eintraege[3].status, TraceStatus::Fehler);
        assert!(eintraege[3].dauer_ms.is_some());
        assert_eq!(eintraege[3].fehlercode.as_deref(), Some("timeout"));
        assert_eq!(eintraege[4].status, TraceStatus::Ok);
        assert!(eintraege[4].dauer_ms.is_some());

        let nur_fehler = p.snapshot(None, true, None);
        assert_eq!(nur_fehler.statistik.fehler, 3);
        assert_eq!(nur_fehler.eintraege.len(), 3);
        assert!(nur_fehler
            .eintraege
            .iter()
            .all(|e| e.status == TraceStatus::Fehler));
    }

    #[test]
    fn klassifiziert_befehle_ehrlich() {
        assert_eq!(kategorie_fuer_befehl("tutor_frage"), TraceKategorie::Llm);
        assert_eq!(kategorie_fuer_befehl("gefuehrt_zug"), TraceKategorie::Llm);
        assert_eq!(
            kategorie_fuer_befehl("ab_varianten_erzeugen"),
            TraceKategorie::Llm
        );
        assert_eq!(
            kategorie_fuer_befehl("decision_router_waehlen"),
            TraceKategorie::Llm
        );
        assert_eq!(kategorie_fuer_befehl("vault_open"), TraceKategorie::Db);
        assert_eq!(kategorie_fuer_befehl("einblick_stand"), TraceKategorie::Db);
        assert_eq!(
            kategorie_fuer_befehl("sync_v2_abgleichen"),
            TraceKategorie::Db
        );
        assert_eq!(kategorie_fuer_befehl("fenster_farbe"), TraceKategorie::Ipc);
        for cmd in [
            "tutor_frei_frage",
            "tutor_lektion_weiter",
            "tutor_uebung_hilfe",
            "muendlich_ki_zug",
            "schreiben_ki",
            "ki_probe_erzeugen",
        ] {
            assert_eq!(kategorie_fuer_befehl(cmd), TraceKategorie::Llm, "{cmd}");
        }
        for cmd in [
            "tutor_lektion_stand",
            "tutor_lektion_im_chat",
            "tutor_uebung_selbst",
            "probe_korrigieren",
            "liveblick_schauen",
        ] {
            assert_ne!(kategorie_fuer_befehl(cmd), TraceKategorie::Llm, "{cmd}");
        }
    }

    #[test]
    fn read_only_db_inspektor_schreibt_nichts_und_erstellt_keinen_index() {
        let dir = tempfile::tempdir().unwrap();
        let _vault = Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();

        let index_pfad = dir.path().join(".lern").join("index.sqlite");
        assert!(!index_pfad.exists());

        let bericht = db_speicher_lesen(&state).unwrap();
        assert!(bericht.schreibgeschuetzt);
        assert_eq!(bericht.vault_schema_version, lern_core::SCHEMA_VERSION);
        assert!(!bericht.index_db.vorhanden);
        assert!(!bericht.index_db.gueltig_header);
        assert_eq!(bericht.index_db.schema_version, None);
        assert!(!index_pfad.exists(), "must never create index.sqlite");
        assert!(bericht.tabellen.iter().any(|t| t.bereich == "objekte"));
        assert!(bericht.tabellen.iter().any(|t| t.bereich == "log"));
    }

    #[test]
    fn sqlite_header_wird_read_only_gelesen_und_datei_bleibt_unveraendert() {
        let dir = tempfile::tempdir().unwrap();
        let _vault = Vault::init(dir.path()).unwrap();
        let lern_dir = dir.path().join(".lern");
        fs::create_dir_all(&lern_dir).unwrap();
        let db = lern_dir.join("index.sqlite");
        let mut f = File::create(&db).unwrap();
        f.write_all(&gueltiger_sqlite_header(4, 4096, 12)).unwrap();
        f.write_all(&vec![0u8; 4096 - 100]).unwrap();
        drop(f);
        fs::write(lern_dir.join("index.sqlite-wal"), vec![1u8; 128]).unwrap();
        fs::write(lern_dir.join("index.sqlite-shm"), vec![2u8; 64]).unwrap();

        let vorher_bytes = fs::read(&db).unwrap();
        let vorher_mtime = fs::metadata(&db).unwrap().modified().unwrap();

        let info = lese_sqlite_info(&db);
        assert!(info.vorhanden);
        assert!(info.gueltig_header);
        assert_eq!(info.schema_version, Some(4));
        assert_eq!(info.page_size_bytes, Some(4096));
        assert_eq!(info.page_count, Some(12));
        assert_eq!(info.datei_bytes, 4096);
        assert_eq!(info.wal_bytes, 128);
        assert_eq!(info.shm_bytes, 64);
        assert!(info.letzte_index_zeit.is_some());

        assert_eq!(fs::read(&db).unwrap(), vorher_bytes);
        assert_eq!(fs::metadata(&db).unwrap().modified().unwrap(), vorher_mtime);
    }

    #[test]
    fn sqlite_header_korrupt_oder_zu_kurz_stuerzt_nicht_ab() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("index.sqlite");
        fs::write(&db, b"kaputt").unwrap();
        let info = lese_sqlite_info(&db);
        assert!(info.vorhanden);
        assert!(!info.gueltig_header);
        assert_eq!(info.schema_version, None);
        assert_eq!(info.page_size_bytes, None);
        assert_eq!(info.page_count, None);
        assert_eq!(info.datei_bytes, 6);
    }

    #[cfg(unix)]
    #[test]
    fn sqlite_symlink_wird_nicht_verfolgt() {
        let dir = tempfile::tempdir().unwrap();
        let ziel = dir.path().join("echt.sqlite");
        fs::write(&ziel, gueltiger_sqlite_header(4, 4096, 3)).unwrap();
        let link = dir.path().join("index.sqlite");
        std::os::unix::fs::symlink(&ziel, &link).unwrap();

        let info = lese_sqlite_info(&link);
        assert!(!info.vorhanden);
        assert!(!info.gueltig_header);
    }

    #[test]
    fn secret_redaktion_entfernt_keys_tokens_pfade_und_lerndaten() {
        let dir = tempfile::tempdir().unwrap();
        let vault_path = dir.path().to_string_lossy().into_owned();
        let geheim = format!(
            "Fehler bei api_key=sk-ant-api03-ABCDEF12345678901234567890 Bearer eyJhbGciOiJIUzI1NiJ9.secret AIzaSyD123456789012345678901234567 mail=alice@example.com pfad=/home/alice/notiz.md vault={vault_path}/privat.md"
        );
        let bereinigt = redaktiere_text(&geheim, Some(dir.path()));
        for verboten in [
            "sk-ant-api03",
            "ABCDEF12345678901234567890",
            "eyJhbGciOiJIUzI1NiJ9",
            "AIzaSyD123456789012345678901234567",
            "alice@example.com",
            "/home/alice",
            &vault_path,
        ] {
            assert!(
                !bereinigt.contains(verboten),
                "secret leaked ({verboten}): {bereinigt}"
            );
        }
    }

    #[test]
    fn feedback_paket_ist_anonymisiert_und_ohne_secrets() {
        let dir = tempfile::tempdir().unwrap();
        let _vault = Vault::init(dir.path()).unwrap();
        // Store a private note that must never appear in the exported package.
        let notiz = dir.path().join("notizen").join("privat.md");
        fs::create_dir_all(notiz.parent().unwrap()).unwrap();
        fs::write(&notiz, "STRENG_GEHEIMER_LERNTEXT_42").unwrap();

        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();

        let mut p = TracePuffer::neu(10);
        p.aufnehmen(
            TraceKategorie::Llm,
            "tutor_frage sk-ant-api03-SECRET12345678901234567890",
            Some(123),
            TraceStatus::Fehler,
            Some("Der KI-Dienst meldet auth: api_key=AIzaSySECRETKEY999999999999999999"),
        );
        p.aufnehmen(
            TraceKategorie::Db,
            "vault_open",
            Some(12),
            TraceStatus::Fehler,
            Some("SQLite index defekt"),
        );
        p.aufnehmen(
            TraceKategorie::Db,
            "vault_open",
            Some(8),
            TraceStatus::Fehler,
            Some("Datei not found"),
        );
        p.aufnehmen(
            TraceKategorie::Ipc,
            "lektion_laden",
            Some(3),
            TraceStatus::Fehler,
            Some("Ungültige Eingabe"),
        );

        let snap = p.snapshot(None, false, Some(50));
        let paket = feedback_paket_aus_snapshot(snap, &state, "0.9.0");
        let codes: Vec<Option<&str>> = paket
            .trace_auszug
            .iter()
            .map(|e| e.fehlercode.as_deref())
            .collect();
        assert_eq!(
            codes,
            vec![
                Some("llm_fehler"),
                Some("db_fehler"),
                Some("io_fehler"),
                Some("ungueltige_eingabe"),
            ]
        );
        let json = serde_json::to_string(&paket).unwrap();
        assert_eq!(paket.format_version, 1);
        assert_eq!(paket.app_version, "0.9.0");
        assert!(paket.redaktion_aktiv);
        assert!(paket.db_speicher.is_some());
        assert!(!json.contains("STRENG_GEHEIMER_LERNTEXT_42"));
        assert!(!json.contains("sk-ant-api03"));
        assert!(!json.contains("AIzaSySECRETKEY"));
        assert!(!json.contains(&dir.path().to_string_lossy().into_owned()));
    }

    #[test]
    fn kurz_fehlercode_trifft_echte_fehlermeldungen() {
        use lern_core::Error;
        use lern_ki_http::HttpFehler;
        let io = |art| Error::Io {
            path: "/v/Kapitel_3/index.md".into(),
            source: std::io::Error::from(art),
        };
        let faelle = [
            (
                HttpFehler::ZuViele { retry_after: None }.to_string(),
                "llm_fehler",
            ),
            (HttpFehler::Server { status: 503 }.to_string(), "llm_fehler"),
            (HttpFehler::Unberechtigt.to_string(), "llm_fehler"),
            (
                HttpFehler::KeineVerbindung("dns".into()).to_string(),
                "llm_fehler",
            ),
            (HttpFehler::Netz("reset".into()).to_string(), "llm_fehler"),
            (io(std::io::ErrorKind::NotFound).to_string(), "io_fehler"),
            (
                io(std::io::ErrorKind::PermissionDenied).to_string(),
                "io_fehler",
            ),
            (Error::Index("locked".into()).to_string(), "db_fehler"),
            (
                Error::NotAVault("/v/Kapitel".into()).to_string(),
                "ungueltige_eingabe",
            ),
            (
                Error::Frontmatter {
                    path: "/v/kapitel-1.md".into(),
                    message: "x".into(),
                }
                .to_string(),
                "ungueltige_eingabe",
            ),
            ("Das Kapitel gibt es nicht.".to_string(), "fehler"),
        ];
        for (text, code) in faelle {
            assert_eq!(kurz_fehlercode(&text), code, "{text}");
        }
    }

    #[test]
    fn kurz_fehlercode_gibt_niemals_rohtext_oder_secrets_zurueck() {
        assert_eq!(
            kurz_fehlercode("Timeout waiting for sk-ant-api03-SECRET12345678901234567890"),
            "timeout"
        );
        assert_eq!(
            kurz_fehlercode("Befehle nur aus dem Hauptfenster."),
            "zugriff_verweigert"
        );
        assert_eq!(kurz_fehlercode("Es ist kein Vault geöffnet."), "kein_vault");
        assert_eq!(
            kurz_fehlercode("irgendein geheimer Rohtext Bearer abcdef123456"),
            "fehler"
        );
        for code in [
            "zugriff_verweigert",
            "unbekannter_befehl",
            "kein_vault",
            "timeout",
            "db_fehler",
            "llm_fehler",
            "io_fehler",
            "ungueltige_eingabe",
            "fehler",
        ] {
            assert_eq!(kurz_fehlercode(code), code);
        }
    }

    fn beispiel_http_zug(nr: usize, body: Bytes) -> GlasboxRohZug {
        GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
            wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
            anbieter: "anthropic",
            modell: format!("claude-test-{nr}"),
            endpunkt: "https://api.anthropic.com/v1/messages".into(),
            request_body: body,
            response_status: Some(200),
            response_body: Some(Bytes::from(format!("event: ok-{nr}\n"))),
            response_gekappt: false,
            dauer_ms: (nr as u64) + 10,
            erstes_wort_ms: None,
            fehler: None,
            lauf_id: None,
        })
    }

    #[test]
    fn glasbox_ringbuffer_haelt_letzte_30_zuege_und_verwirft_alte_blobs() {
        let mut p = GlasboxPuffer::default();
        for i in 1..=45 {
            p.aufnehmen(
                beispiel_http_zug(i, Bytes::from(format!("req-payload-{i}"))),
                None,
            );
        }

        let snap = p.snapshot(0, None);
        assert_eq!(snap.statistik.kapazitaet, MAX_GLASBOX_ZUEGE);
        assert_eq!(snap.statistik.eintraege, 30);
        assert_eq!(snap.statistik.gesamt, 45);
        assert_eq!(snap.statistik.verworfen_ring, 15);
        assert_eq!(snap.statistik.dropped_total, 0);
        assert_eq!(snap.zuege.len(), 30);
        assert_eq!(snap.zuege.first().unwrap().seq, 16);
        assert_eq!(snap.zuege.last().unwrap().seq, 45);

        // Blobs of evicted turns (1..=15) are freed; retained turns (16..=45) stay available.
        assert!(p.blob("zug-1-req").is_none());
        assert!(p.blob("zug-15-req").is_none());
        assert_eq!(
            p.blob("zug-16-req").as_deref(),
            Some(&b"req-payload-16"[..])
        );
        assert_eq!(
            p.blob("zug-45-req").as_deref(),
            Some(&b"req-payload-45"[..])
        );
    }

    #[test]
    fn glasbox_kanal_ist_strikt_non_blocking_und_zaehlt_dropped_total() {
        let (kanal, mut rx) = GlasboxKanal::neu(3);
        let mut angenommen = 0usize;
        for i in 1..=8 {
            if kanal.try_send(beispiel_http_zug(i, Bytes::from_static(b"ok"))) {
                angenommen += 1;
            }
        }
        assert_eq!(angenommen, 3);
        assert_eq!(kanal.dropped_total(), 5);

        // Drain the 3 queued events into the ringbuffer and verify visible dropped_total.
        let mut p = GlasboxPuffer::default();
        while let Ok(roh) = rx.try_recv() {
            p.aufnehmen(roh, None);
        }
        let snap = p.snapshot(kanal.dropped_total(), None);
        assert_eq!(snap.statistik.eintraege, 3);
        assert_eq!(snap.statistik.dropped_total, 5);

        // Dropping the receiver never panics or errors in the hot path; it counts as dropped.
        drop(rx);
        assert!(!kanal.try_send(beispiel_http_zug(9, Bytes::from_static(b"after-close"))));
        assert_eq!(kanal.dropped_total(), 6);
    }

    #[test]
    fn kuerzungs_transparenz_ueber_512_bytes_sha256_und_utf8_grenzen() {
        // Exact 512 B boundary is NOT truncated.
        let genau_512 = vec![b'a'; VORSCHAU_MAX_BYTES];
        let v_512 = baue_payload_vorschau("b-512", &genau_512, None);
        assert_eq!(v_512.raw_bytes, 512);
        assert!(!v_512.gekuerzt);
        assert_eq!(v_512.vorschau_utf8.len(), 512);
        assert_eq!(v_512.sha256_hex.len(), 64);
        assert_eq!(v_512.sha256_hex, sha256_hex(&genau_512));

        // 513 B triggers mandatory truncation metadata.
        let ueber_512 = vec![b'x'; VORSCHAU_MAX_BYTES + 1];
        let v_513 = baue_payload_vorschau("b-513", &ueber_512, None);
        assert_eq!(v_513.raw_bytes, 513);
        assert!(v_513.gekuerzt);
        assert_eq!(v_513.vorschau_utf8.len(), 512);
        assert_eq!(v_513.sha256_hex, sha256_hex(&ueber_512));

        // 4-byte emoji straddling byte 512 (bytes 510..514) cuts cleanly at byte 510.
        let mut straddle = "a".repeat(510);
        straddle.push('🧪');
        straddle.push_str("rest");
        assert!(straddle.len() > 512);
        let v_utf8 = baue_payload_vorschau("b-utf8", straddle.as_bytes(), None);
        assert!(v_utf8.gekuerzt);
        assert_eq!(v_utf8.raw_bytes, straddle.len());
        assert_eq!(v_utf8.vorschau_utf8.len(), 510);
        assert_eq!(v_utf8.sha256_hex, sha256_hex(straddle.as_bytes()));

        // 2-byte umlaut straddling byte 512 (bytes 511..513) cuts cleanly at byte 511.
        let mut umlaut = "b".repeat(511);
        umlaut.push('ä');
        let v_umlaut = baue_payload_vorschau("b-umlaut", umlaut.as_bytes(), None);
        assert!(v_umlaut.gekuerzt);
        assert_eq!(v_umlaut.vorschau_utf8.len(), 511);
        assert_eq!(v_umlaut.sha256_hex, sha256_hex(umlaut.as_bytes()));

        // Redaction reuses `redaktiere_mit_vault` on the preview while preserving exact raw hash.
        let dir = tempfile::tempdir().unwrap();
        let raw_geheim = format!(
            "prompt={} key=sk-ant-api03-SECRET12345678901234567890 {}",
            dir.path().display(),
            "z".repeat(600)
        );
        let v_red = baue_payload_vorschau("b-red", raw_geheim.as_bytes(), Some(dir.path()));
        assert!(v_red.gekuerzt);
        assert_eq!(v_red.raw_bytes, raw_geheim.len());
        assert_eq!(v_red.sha256_hex, sha256_hex(raw_geheim.as_bytes()));
        assert!(!v_red.vorschau_utf8.contains("sk-ant-api03"));
        assert!(!v_red
            .vorschau_utf8
            .contains(&dir.path().to_string_lossy().into_owned()));
        assert!(v_red.vorschau_utf8.len() <= VORSCHAU_MAX_BYTES);
    }

    #[test]
    fn wahrheits_grenze_unterscheidet_http_wire_bytes_und_cli_subprocess_stdio() {
        let mut p = GlasboxPuffer::default();
        let http_zug = p.aufnehmen(
            beispiel_http_zug(1, Bytes::from_static(b"{\"model\":\"claude\"}")),
            None,
        );
        assert_eq!(http_zug.wahrheits_grenze, WahrheitsGrenze::HttpWireBytes);
        assert_eq!(http_zug.anbieter, "anthropic");
        assert!(http_zug.cli_flags.is_none());
        assert!(http_zug.cli_usage.is_none());

        let cli_zug = p.aufnehmen(
            GlasboxRohZug::Cli(CliSubprozessAufnahme {
                programm: "claude".into(),
                flags: vec!["-p".into(), "--output-format".into(), "stream-json".into()],
                modell: "claude-sonnet-5-5".into(),
                stdin: Bytes::from_static(b"Erklaere den harmonischen Oszillator."),
                stdout_jsonl: Bytes::from_static(
                    b"{\"type\":\"result\",\"is_error\":false,\"result\":\"Fertig\"}\n",
                ),
                stdout_gekappt: false,
                usage: Some(CliUsage {
                    tokens_ein: 120,
                    tokens_aus: 45,
                    cache_treffer: Some(80),
                    thinking_tokens: Some(15),
                }),
                dauer_ms: 420,
                erstes_wort_ms: Some(110),
                exit_code: Some(0),
                fehler: None,
                lauf_id: None,
            }),
            None,
        );
        assert_eq!(
            cli_zug.wahrheits_grenze,
            WahrheitsGrenze::CliSubprocessStdio
        );
        assert_eq!(cli_zug.anbieter, "claude-cli");
        assert_eq!(cli_zug.dauer_ms, 420);
        assert_eq!(cli_zug.erstes_wort_ms, Some(110));
        assert_eq!(cli_zug.exit_code, Some(0));
        assert_eq!(cli_zug.status, TraceStatus::Ok);
        assert!(cli_zug.eingabe.is_some());
        assert!(cli_zug.ausgabe.is_some());
        assert!(cli_zug.cli_flags.is_some());
        assert_eq!(cli_zug.cli_usage.as_ref().unwrap().tokens_ein, 120);
        assert_eq!(cli_zug.cli_usage.as_ref().unwrap().cache_treffer, Some(80));
        assert!(cli_zug.aufwand.is_none());
        assert!(cli_zug.http_usage.is_none());
    }

    #[test]
    fn glasbox_erfasst_aufwand_und_http_usage_ohne_freitext_leck() {
        let mut p = GlasboxPuffer::default();
        let gemini_req = Bytes::from_static(
            br#"{"generationConfig":{"maxOutputTokens":32000,"thinkingConfig":{"thinkingLevel":"HIGH"}}}"#,
        );
        let gemini_res = Bytes::from_static(
            b"data: {\"usageMetadata\":{\"promptTokenCount\":12000,\"candidatesTokenCount\":1800,\"cachedContentTokenCount\":9000,\"thoughtsTokenCount\":6400}}\n\n",
        );
        let gemini_zug = p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "gemini",
                modell: "gemini-4-neon".into(),
                endpunkt: "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse".into(),
                request_body: gemini_req,
                response_status: Some(200),
                response_body: Some(gemini_res),
                response_gekappt: false,
                dauer_ms: 63_489,
                erstes_wort_ms: Some(41_200),
                fehler: None,
                lauf_id: None,
            }),
            None,
        );
        assert_eq!(gemini_zug.aufwand.as_deref(), Some("high"));
        assert!(gemini_zug.cli_usage.is_none());
        assert_eq!(
            gemini_zug.http_usage,
            Some(CliUsage {
                tokens_ein: 12_000,
                tokens_aus: 1_800,
                cache_treffer: Some(9_000),
                thinking_tokens: Some(6_400),
            })
        );

        // OpenAI, Anthropic, and CLI effort extraction + strict whitelist rejection.
        assert_eq!(
            glassbox::http_aufwand(br#"{"reasoning":{"effort":"medium"}}"#).as_deref(),
            Some("medium")
        );
        assert_eq!(
            glassbox::http_aufwand(br#"{"output_config":{"effort":"low"}}"#).as_deref(),
            Some("low")
        );
        assert_eq!(
            glassbox::http_aufwand(br#"{"reasoning":{"effort":"geheimer-prompt-text"}}"#),
            None
        );
        assert_eq!(
            glassbox::cli_aufwand(&["-p".into(), "--effort".into(), "high".into()]).as_deref(),
            Some("high")
        );
        assert_eq!(
            glassbox::cli_aufwand(&["--effort=minimal".into()]).as_deref(),
            Some("minimal")
        );
        assert_eq!(glassbox::cli_aufwand(&["--effort=unbekannt".into()]), None);
    }

    #[test]
    fn on_demand_blob_abruf_liefert_exakten_voll_blob_als_arraybuffer() {
        let mut p = GlasboxPuffer::default();
        let gross = Bytes::from(format!("{{\"payload\":\"{}\"}}", "Ω".repeat(400)));
        assert!(gross.len() > VORSCHAU_MAX_BYTES);

        let zug = p.aufnehmen(beispiel_http_zug(1, gross.clone()), None);
        let meta = zug.eingabe.as_ref().unwrap();
        assert!(meta.gekuerzt);
        assert_eq!(meta.raw_bytes, gross.len());
        assert_eq!(meta.sha256_hex, sha256_hex(&gross));

        // On-demand IPC response returns raw binary bytes (ArrayBuffer), bit-identical to input.
        use tauri::ipc::IpcResponse;
        let resp = glasbox_blob_antwort(p.blob(&meta.blob_id), &meta.blob_id).unwrap();
        match resp.body().unwrap() {
            tauri::ipc::InvokeResponseBody::Raw(bytes) => {
                assert_eq!(bytes.as_slice(), gross.as_ref());
                assert_eq!(bytes.len(), meta.raw_bytes);
                assert_eq!(sha256_hex(&bytes), meta.sha256_hex);
            }
            tauri::ipc::InvokeResponseBody::Json(_) => {
                panic!("expected raw binary ArrayBuffer response, got JSON")
            }
        }

        // Unknown / evicted blob IDs return a clear error.
        assert!(glasbox_blob_antwort(p.blob("zug-999-req"), "zug-999-req").is_err());
    }

    #[test]
    fn glasbox_inspektor_befehle_triggern_kein_self_tracing() {
        let mut p = TracePuffer::neu(10);
        for cmd in [
            "inspektor_glasbox_lesen",
            "inspektor_glasbox_blob",
            "inspektor_glasbox_leeren",
        ] {
            p.aufnehmen(TraceKategorie::Ipc, cmd, None, TraceStatus::Gesendet, None);
        }
        assert_eq!(p.statistik().eintraege, 0);
    }

    #[test]
    fn glasbox_gb02_verbindet_g1_g6_buchhaltung_verdicts_und_cache_diff_am_wire_zug() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = GlasboxPuffer::default();

        // Turn 1: HTTP wire capture followed by productive assembler report.
        p.aufnehmen(
            beispiel_http_zug(1, Bytes::from_static(b"{\"model\":\"claude-test-1\"}")),
            Some(dir.path()),
        );
        let h0 = sha256_hex(b"erste-nachricht");
        let zug1_bericht = ZugAssemblerBericht {
            gedaechtnisse: buchhaltung_aus_kandidaten(vec![
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G1,
                    quelle: "app:grundsatz".into(),
                    titel: "Grundsatz (G1)".into(),
                    status: KandidatStatus::Geladen,
                    tokens: 210,
                    grund: None,
                    detail: None,
                },
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G2,
                    quelle: "cortex/g2-kalibrierung.json".into(),
                    titel: "strahlengang".into(),
                    status: KandidatStatus::Gekuerzt,
                    tokens: 45,
                    grund: None,
                    detail: None,
                },
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G3,
                    quelle: "erfahrungen/".into(),
                    titel: "doppelte Regel".into(),
                    status: KandidatStatus::Verworfen,
                    tokens: 18,
                    grund: Some(Ablehnungsgrund::Duplikat),
                    detail: Some("bereits aktiv".into()),
                },
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G4,
                    quelle: "cortexe/".into(),
                    titel: format!("{}/geheim.md", dir.path().display()),
                    status: KandidatStatus::Verworfen,
                    tokens: 300,
                    grund: Some(Ablehnungsgrund::Budget),
                    detail: Some("Limit erreicht".into()),
                },
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G5,
                    quelle: "didaktik_policy".into(),
                    titel: "Phase 1/5".into(),
                    status: KandidatStatus::Verworfen,
                    tokens: 90,
                    grund: Some(Ablehnungsgrund::Phase),
                    detail: Some("Schnellpfad".into()),
                },
                KandidatEintrag {
                    gedaechtnis: GedaechtnisId::G6,
                    quelle: "ace".into(),
                    titel: "schwach".into(),
                    status: KandidatStatus::Verworfen,
                    tokens: 20,
                    grund: Some(Ablehnungsgrund::Score),
                    detail: Some("ACE-Pruning".into()),
                },
            ]),
            praefix_balken: baue_praefix_balken(
                b"[{\"name\":\"brett_lege\"}]",
                b"SYSTEM_STABIL_V1",
                b"SKRIPT_OPTIK_V1",
                b"VERLAUF_1",
                b"FRAGE_1",
            ),
            verlauf_hashes: vec![h0.clone()],
            verdicts: vec![
                SteuerungsVerdict {
                    quelle: SteuerungsQuelle::Router,
                    aktion: SteuerungsAktion::Route,
                    regel: "decision_router:decision".into(),
                    begruendung: "Vorlage `strahlengang` gewählt (94 %).".into(),
                    ziel: Some("strahlengang".into()),
                    vorher: None,
                    nachher: None,
                },
                SteuerungsVerdict {
                    quelle: SteuerungsQuelle::DidaktikPhasenGate,
                    aktion: SteuerungsAktion::Rewrite,
                    regel: "didaktik:pseudofrage_entfernt".into(),
                    begruendung: "Pseudofrage entfernt.".into(),
                    ziel: None,
                    vorher: Some(
                        "Erklärung mit sk-ant-api03-SECRET12345678901234567890. Alles klar? Was fällt dir auf?".into(),
                    ),
                    nachher: Some("Erklärung ohne Geheimnis. Was fällt dir auf?".into()),
                },
                SteuerungsVerdict {
                    quelle: SteuerungsQuelle::NoSpoilerGuardrail,
                    aktion: SteuerungsAktion::Allow,
                    regel: "no_spoiler:ausgabe".into(),
                    begruendung: "Kein Spoiler.".into(),
                    ziel: None,
                    vorher: None,
                    nachher: None,
                },
            ],
            cache_diff: None,
        };
        let z1 = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-test-1".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 1,
                lauf_id: None,
                bericht: zug1_bericht.clone(),
                zeit_ms: 10_000,
            }),
            Some(dir.path()),
        );
        // Attached directly to seq 1 without creating a duplicate turn.
        assert_eq!(z1.seq, 1);
        assert_eq!(p.snapshot(0, None).zuege.len(), 1);
        let asm1 = z1.assembler.as_ref().unwrap();
        assert!(asm1.cache_diff.is_none(), "first turn has no N-1 diff");
        assert_eq!(asm1.gedaechtnisse.len(), 6);
        // Vault path and API secret were redacted in candidate titles and rewrite snippets.
        let json1 = serde_json::to_string(&z1).unwrap();
        assert!(!json1.contains("sk-ant-api03-SECRET"));
        assert!(!json1.contains(&dir.path().to_string_lossy().into_owned()));
        assert_eq!(asm1.verdicts[0].aktion, SteuerungsAktion::Route);
        assert_eq!(asm1.verdicts[1].aktion, SteuerungsAktion::Rewrite);
        assert!(asm1.verdicts[1].vorher.is_some() && asm1.verdicts[1].nachher.is_some());

        // Turn 2 (within TTL, identical prefix + monotonic verlauf append) -> Gruen (Cache-Hit).
        let h1 = sha256_hex(b"zweite-nachricht");
        p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "anthropic",
                modell: "claude-test-1".into(),
                endpunkt: "https://api.anthropic.com/v1/messages".into(),
                request_body: Bytes::from_static(b"{\"turn\":2}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(b"ok")),
                response_gekappt: false,
                dauer_ms: 20,
                erstes_wort_ms: None,
                fehler: None,
                lauf_id: None,
            }),
            Some(dir.path()),
        );
        let mut zug2_bericht = zug1_bericht.clone();
        zug2_bericht.praefix_balken = baue_praefix_balken(
            b"[{\"name\":\"brett_lege\"}]",
            b"SYSTEM_STABIL_V1",
            b"SKRIPT_OPTIK_V1",
            b"VERLAUF_1+2",
            b"FRAGE_2",
        );
        zug2_bericht.verlauf_hashes = vec![h0.clone(), h1.clone()];
        let z2 = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-test-1".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 1,
                lauf_id: None,
                bericht: zug2_bericht.clone(),
                zeit_ms: 40_000,
            }),
            Some(dir.path()),
        );
        assert_eq!(z2.seq, 2);
        let diff2 = z2.assembler.as_ref().unwrap().cache_diff.as_ref().unwrap();
        assert_eq!(diff2.vorher_seq, 1);
        assert_eq!(diff2.diagnose, CacheDiagnose::Gruen);
        assert_eq!(diff2.erster_bruch, None);

        // Turn 3 (past 5 min TTL, prefix still identical) -> Gelb (TTL).
        p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "anthropic",
                modell: "claude-test-1".into(),
                endpunkt: "https://api.anthropic.com/v1/messages".into(),
                request_body: Bytes::from_static(b"{\"turn\":3}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(b"ok")),
                response_gekappt: false,
                dauer_ms: 25,
                erstes_wort_ms: None,
                fehler: None,
                lauf_id: None,
            }),
            Some(dir.path()),
        );
        let z3 = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-test-1".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 1,
                lauf_id: None,
                bericht: zug2_bericht.clone(),
                zeit_ms: 40_000 + PROMPT_CACHE_TTL_MS + 15_000,
            }),
            Some(dir.path()),
        );
        let diff3 = z3.assembler.as_ref().unwrap().cache_diff.as_ref().unwrap();
        assert_eq!(diff3.vorher_seq, 2);
        assert_eq!(diff3.diagnose, CacheDiagnose::Gelb);
        assert_eq!(diff3.erster_bruch, None);

        // Turn 4 (within TTL, but system block silently changed) -> Rot (stiller Präfix-Bruch at System).
        p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "anthropic",
                modell: "claude-test-1".into(),
                endpunkt: "https://api.anthropic.com/v1/messages".into(),
                request_body: Bytes::from_static(b"{\"turn\":4}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(b"ok")),
                response_gekappt: false,
                dauer_ms: 30,
                erstes_wort_ms: None,
                fehler: None,
                lauf_id: None,
            }),
            Some(dir.path()),
        );
        let mut zug4_bericht = zug2_bericht;
        zug4_bericht.praefix_balken = baue_praefix_balken(
            b"[{\"name\":\"brett_lege\"}]",
            b"SYSTEM_STILL_GEAENDERT_V2",
            b"SKRIPT_OPTIK_V1",
            b"VERLAUF_1+2",
            b"FRAGE_4",
        );
        let z4 = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-test-1".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 1,
                lauf_id: None,
                bericht: zug4_bericht,
                zeit_ms: 40_000 + PROMPT_CACHE_TTL_MS + 20_000,
            }),
            Some(dir.path()),
        );
        let diff4 = z4.assembler.as_ref().unwrap().cache_diff.as_ref().unwrap();
        assert_eq!(diff4.vorher_seq, 3);
        assert_eq!(diff4.diagnose, CacheDiagnose::Rot);
        assert_eq!(diff4.erster_bruch, Some(PraefixAbschnittId::System));
    }

    #[test]
    fn glasbox_assembler_haengt_nicht_blind_an_fremde_wire_eintraege_und_prueft_snapshot_suffixe() {
        // Snapshot matching: dated/preview/latest snapshots match, distinct tiers do not.
        assert!(modell_passt("gpt-5", "gpt-5"));
        assert!(modell_passt("gpt-5", "gpt-5-2025-08-07"));
        assert!(modell_passt(
            "claude-sonnet-4-5",
            "claude-sonnet-4-5-20250929"
        ));
        assert!(modell_passt(
            "gemini-2.5-flash",
            "gemini-2.5-flash-preview-05-20"
        ));
        assert!(modell_passt(
            "claude-3-5-sonnet",
            "claude-3-5-sonnet-latest"
        ));
        assert!(!modell_passt("gpt-5", "gpt-5-mini"));
        assert!(!modell_passt("gpt-5", "gpt-5-nano"));
        assert!(!modell_passt("claude-sonnet-4", "claude-sonnet-4-5"));
        assert!(!modell_passt("gemini-2.5-flash", "gemini-2.5-flash-lite"));

        // Unrelated HTTP router call must never absorb a subscription CLI assembler report.
        let mut p = GlasboxPuffer::neu(10);
        p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "gemini",
                modell: "gemini-2.5-flash".into(),
                endpunkt: "https://generativelanguage.googleapis.com".into(),
                request_body: Bytes::from_static(b"{\"router\":true}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(b"ok")),
                response_gekappt: false,
                dauer_ms: 12,
                erstes_wort_ms: None,
                fehler: None,
                lauf_id: None,
            }),
            None,
        );
        // Also add an HTTP call with a different tier (`gpt-5-mini`) that must not absorb `gpt-5`.
        p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "openai",
                modell: "gpt-5-mini".into(),
                endpunkt: "https://api.openai.com/v1/responses".into(),
                request_body: Bytes::from_static(b"{\"denker\":true}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(b"ok")),
                response_gekappt: false,
                dauer_ms: 20,
                erstes_wort_ms: None,
                fehler: None,
                lauf_id: None,
            }),
            None,
        );

        let abo_zug = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-sonnet-4-5".into(),
                anbieter: Some("claude-cli".into()),
                kontext_schluessel: None,
                runden_anzahl: 1,
                lauf_id: None,
                bericht: ZugAssemblerBericht::default(),
                zeit_ms: 1_000,
            }),
            None,
        );
        assert_eq!(abo_zug.seq, 3);
        assert_eq!(abo_zug.modell, "claude-sonnet-4-5");
        assert_eq!(
            abo_zug.wahrheits_grenze,
            WahrheitsGrenze::CliSubprocessStdio
        );

        let api_zug = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "gpt-5".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 1,
                lauf_id: None,
                bericht: ZugAssemblerBericht::default(),
                zeit_ms: 2_000,
            }),
            None,
        );
        assert_eq!(api_zug.seq, 4);
        assert_eq!(api_zug.modell, "gpt-5");
        let snap = p.snapshot(0, None);
        assert_eq!(snap.zuege.len(), 4);
        assert!(snap.zuege[0].assembler.is_none());
        assert!(snap.zuege[1].assembler.is_none());
    }

    #[test]
    fn glasbox_praefix_diff_isoliert_sitzung_unterdrueckt_fehlalarm_und_versorgt_folge_zuege() {
        let mut p = GlasboxPuffer::neu(16);
        let gemini_hit =
            br#"{"usageMetadata":{"promptTokenCount":10000,"cachedContentTokenCount":9800}}"#;

        // Turn 1 in Session A (Gespraech): records HTTP TTFT.
        let http1 = p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "gemini",
                modell: "gemini-4-neon".into(),
                endpunkt: "https://generativelanguage.googleapis.com".into(),
                request_body: Bytes::from_static(b"{}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(gemini_hit)),
                response_gekappt: false,
                dauer_ms: 4800,
                erstes_wort_ms: Some(320),
                fehler: None,
                lauf_id: None,
            }),
            None,
        );
        assert_eq!(http1.erstes_wort_ms, Some(320));
        let bericht_a = ZugAssemblerBericht {
            praefix_balken: baue_praefix_balken(b"tools-a", b"sys-a", b"", b"v1", b"f1"),
            ..ZugAssemblerBericht::default()
        };
        p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "gemini-4-neon".into(),
                anbieter: None,
                kontext_schluessel: Some("sitzung-a:brett:Gespraech".into()),
                runden_anzahl: 1,
                lauf_id: None,
                bericht: bericht_a,
                zeit_ms: 1_000,
            }),
            None,
        );

        // Turn 2 in Session B (Vorbereiten) with 2 HTTP rounds (tool round + final round).
        for _ in 0..2 {
            p.aufnehmen(
                GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                    wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                    anbieter: "gemini",
                    modell: "gemini-4-neon".into(),
                    endpunkt: "https://generativelanguage.googleapis.com".into(),
                    request_body: Bytes::from_static(b"{}"),
                    response_status: Some(200),
                    response_body: Some(Bytes::from_static(gemini_hit)),
                    response_gekappt: false,
                    dauer_ms: 1200,
                    erstes_wort_ms: Some(150),
                    fehler: None,
                    lauf_id: None,
                }),
                None,
            );
        }
        let bericht_b = ZugAssemblerBericht {
            praefix_balken: baue_praefix_balken(b"tools-b", b"sys-b", b"", b"", b"f-b"),
            ..ZugAssemblerBericht::default()
        };
        let aktualisiert = p.aufnehmen_alle(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "gemini-4-neon".into(),
                anbieter: None,
                kontext_schluessel: Some("sitzung-b:brett:Vorbereiten".into()),
                runden_anzahl: 2,
                lauf_id: None,
                bericht: bericht_b,
                zeit_ms: 450_000,
            }),
            None,
        );
        // Both follow-up rounds received the assembler report; round 1 has no cross-session diff.
        assert_eq!(aktualisiert.len(), 2);
        assert!(aktualisiert[0]
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .is_none());
        let diff_r2 = aktualisiert[1]
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .as_ref()
            .unwrap();
        assert_eq!(diff_r2.vorher_seq, aktualisiert[0].seq);
        assert_eq!(diff_r2.diagnose, CacheDiagnose::Gruen);

        // Turn 3 in Session A: tools hash changed, but provider measured 98 % cache hit -> Gruen!
        p.aufnehmen(
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "gemini",
                modell: "gemini-4-neon".into(),
                endpunkt: "https://generativelanguage.googleapis.com".into(),
                request_body: Bytes::from_static(b"{}"),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(gemini_hit)),
                response_gekappt: false,
                dauer_ms: 4800,
                erstes_wort_ms: Some(280),
                fehler: None,
                lauf_id: None,
            }),
            None,
        );
        let bericht_a2 = ZugAssemblerBericht {
            praefix_balken: baue_praefix_balken(b"tools-a-mutiert", b"sys-a", b"", b"v1", b"f2"),
            ..ZugAssemblerBericht::default()
        };
        let z_a2 = p.aufnehmen(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "gemini-4-neon".into(),
                anbieter: None,
                kontext_schluessel: Some("sitzung-a:brett:Gespraech".into()),
                runden_anzahl: 1,
                lauf_id: None,
                bericht: bericht_a2,
                zeit_ms: 460_000,
            }),
            None,
        );
        let diff_a2 = z_a2
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .as_ref()
            .unwrap();
        assert_eq!(diff_a2.vorher_seq, 1);
        assert_eq!(diff_a2.diagnose, CacheDiagnose::Gruen);
        assert_eq!(diff_a2.erster_bruch, None);
    }

    #[test]
    fn glasbox_parallele_laeufe_trennen_assembler_und_cache_diff_per_lauf_id() {
        let mut p = GlasboxPuffer::neu(16);
        let http_zug = |tag: &'static [u8], lauf_id: u64| {
            GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
                wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
                anbieter: "anthropic",
                modell: "claude-sonnet-4-5".into(),
                endpunkt: "https://api.anthropic.com/v1/messages".into(),
                request_body: Bytes::from_static(tag),
                response_status: Some(200),
                response_body: Some(Bytes::from_static(b"ok")),
                response_gekappt: false,
                dauer_ms: 50,
                erstes_wort_ms: Some(15),
                fehler: None,
                lauf_id: Some(lauf_id),
            })
        };

        // Interleaved rounds from two concurrent turns on the exact same model + HttpWireBytes:
        // seq 1 = A1, seq 2 = B1, seq 3 = A2, seq 4 = B2.
        let a1 = p.aufnehmen(http_zug(b"A1", 101), None);
        let b1 = p.aufnehmen(http_zug(b"B1", 202), None);
        let a2 = p.aufnehmen(http_zug(b"A2", 101), None);
        let b2 = p.aufnehmen(http_zug(b"B2", 202), None);
        assert_eq!((a1.seq, b1.seq, a2.seq, b2.seq), (1, 2, 3, 4));

        // Run A finishes first -> must attach strictly to A1 (seq 1) and A2 (seq 3), leaving B1/B2 untouched.
        let bericht_a = ZugAssemblerBericht {
            praefix_balken: baue_praefix_balken(b"tools-a", b"sys-a", b"", b"va", b"fa"),
            ..ZugAssemblerBericht::default()
        };
        let aktualisiert_a = p.aufnehmen_alle(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-sonnet-4-5".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 2,
                lauf_id: Some(101),
                bericht: bericht_a.clone(),
                zeit_ms: 10_000,
            }),
            None,
        );
        let seqs_a: Vec<u64> = aktualisiert_a.iter().map(|z| z.seq).collect();
        assert_eq!(seqs_a, vec![1, 3]);
        assert!(aktualisiert_a[0]
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .is_none());
        let diff_a2 = aktualisiert_a[1]
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .as_ref()
            .unwrap();
        assert_eq!(diff_a2.vorher_seq, 1);
        assert_eq!(diff_a2.diagnose, CacheDiagnose::Gruen);

        let snap_mitte = p.snapshot(0, None);
        assert_eq!(snap_mitte.zuege.len(), 4);
        assert!(snap_mitte.zuege[0].assembler.is_some());
        assert!(snap_mitte.zuege[1].assembler.is_none());
        assert!(snap_mitte.zuege[2].assembler.is_some());
        assert!(snap_mitte.zuege[3].assembler.is_none());

        // Run B finishes next -> attaches strictly to B1 (seq 2) and B2 (seq 4),
        // and B1's cache_diff must NOT diff across parallel run A (seq 1).
        let bericht_b = ZugAssemblerBericht {
            praefix_balken: baue_praefix_balken(b"tools-b", b"sys-b", b"", b"vb", b"fb"),
            ..ZugAssemblerBericht::default()
        };
        let aktualisiert_b = p.aufnehmen_alle(
            GlasboxRohZug::Assembler(GlasboxAssemblerAufnahme {
                modell: "claude-sonnet-4-5".into(),
                anbieter: None,
                kontext_schluessel: None,
                runden_anzahl: 2,
                lauf_id: Some(202),
                bericht: bericht_b.clone(),
                zeit_ms: 12_000,
            }),
            None,
        );
        let seqs_b: Vec<u64> = aktualisiert_b.iter().map(|z| z.seq).collect();
        assert_eq!(seqs_b, vec![2, 4]);
        assert!(aktualisiert_b[0]
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .is_none());
        let diff_b2 = aktualisiert_b[1]
            .assembler
            .as_ref()
            .unwrap()
            .cache_diff
            .as_ref()
            .unwrap();
        assert_eq!(diff_b2.vorher_seq, 2);
        assert_eq!(diff_b2.diagnose, CacheDiagnose::Gruen);

        let snap_ende = p.snapshot(0, None);
        assert_eq!(snap_ende.zuege.len(), 4);
        assert_eq!(
            snap_ende.zuege[0]
                .assembler
                .as_ref()
                .unwrap()
                .praefix_balken,
            bericht_a.praefix_balken
        );
        assert_eq!(
            snap_ende.zuege[1]
                .assembler
                .as_ref()
                .unwrap()
                .praefix_balken,
            bericht_b.praefix_balken
        );
        assert_eq!(
            snap_ende.zuege[2]
                .assembler
                .as_ref()
                .unwrap()
                .praefix_balken,
            bericht_a.praefix_balken
        );
        assert_eq!(
            snap_ende.zuege[3]
                .assembler
                .as_ref()
                .unwrap()
                .praefix_balken,
            bericht_b.praefix_balken
        );
    }
}
