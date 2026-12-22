//! Developer inspector: bounded in-memory live trace ring buffer, strictly read-only
//! vault/index/cache metrics, and anonymized 1-click diagnostic package export (0.9, INSP1).
//!
//! Honest by construction: zero mock data, zero write access to the vault or SQLite index,
//! and strict secret/path redaction reusing `lern_core::absturz::redaktiere_mit_vault`.

use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use chrono::{DateTime, SecondsFormat, Utc};
use lern_core::absturz::redaktiere_mit_vault;
use lern_core::einblick;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{aktueller_vault, AppState};

/// Fixed ring-buffer capacity so tracing memory stays strictly bounded (no OOM).
pub const MAX_TRACE_EINTRAEGE: usize = 500;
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
            | "tutor_uebung_weiter"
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
}
