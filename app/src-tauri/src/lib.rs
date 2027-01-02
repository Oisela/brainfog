//! Tauri shell. Commands here only translate between the UI and `lern-core`;
//! any rule about the vault belongs in the core so the CLI and MCP share it.

pub mod selbsttest;
pub mod sicherung;
mod sync_v2;
pub mod update;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Duration, FixedOffset, Local, NaiveDate};
use lern_core::ablauf::{AblaufFehler, Phase};
use lern_core::altpruefung::{self, Heatmap, Pruefung, PruefungKurz, Teilaufgabe, Vorschlag};
use lern_core::angaben::{self, FachAngaben};
use lern_core::feedback::{self, Art as FeedbackArt, Feedback, Kontext, Markierung};
use lern_core::frontmatter;
use lern_core::heute::{self, Heute};
use lern_core::lektion::Stufe;
use lern_core::lernen::{
    self, Aktion, AppletQuelle, LektionKurz, Lernsitzung, Stand, Voraussetzung,
};
use lern_core::log;
use lern_core::probepruefung::{self, Auswertung, Fehlertyp};
use lern_core::tiefe::{Tiefe, TiefeVorschlag};
use lern_core::uebersicht::{self, Kaputt, Uebersicht, Wirkung};
use lern_core::{Id, Vault};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

use crate::selbsttest::{Nachweis, Selbsttest};

mod ab_training;
mod ablage;
mod absturz;
mod anlegen;
mod aussen;
mod bauen;
mod baustand;
mod blatt;
mod cortex;
mod datei_edit;
mod dateien;
mod didaktik_feedback;
mod kamera;
mod kette;
mod latex;
mod latex_plots;
mod lektionen_archiv;
mod leseplan;
mod mini_browser;
mod mini_vault;
mod nachuebung;
mod panic_log;
mod plan_seite;
mod pruefstand;
mod tagesgrenze;
mod todos;

mod tutor;
mod tutor_frei;
mod tutor_lektion;
mod tutor_prefetch;
mod tutor_uebung;
mod verbindungen;

mod notiz;
mod notizen;
// Suggestions and comments on a note over the bridge (notizen-vorschlaege).
mod notiz_vorschlaege;
mod schreibblatt;
mod schreiben;
mod schreiben_auftrag;

mod geraete;
#[cfg(feature = "sprache")]
mod lautsprecher;
mod lesespur;
mod live;
mod liveblick;
#[cfg(feature = "sprache")]
mod mikrofon;
mod sprache;
mod vorlesung_ansicht;
mod vorlesung_aufnahme;
mod vorlesung_text;

mod einstufung;
mod erklaer;
mod feedback_thread;
mod ideen;
mod inspektor;
mod ipc_text;
mod meine_feedbacks;

#[cfg(feature = "abo-motor")]
mod abo_motor;
mod abschliessen;
mod brett;
mod bretter;
mod bruecke;
mod buehne;
mod einblick;
mod eingang;
mod einsortieren;
mod fach_pruefung;
mod formel;
mod nachrichten;
mod neu;
mod podcast;
mod pruefung;

mod gehirn;
mod pruefungsbereich;
mod recherche;
mod rss;
mod schutz;
mod sortieren;
mod steuerung;
mod wiederholen;
mod zettel;
mod zuruecksetzen;

/// The vault the window currently works on. `None` until the user picks one.
#[derive(Default)]
pub struct AppState {
    vault: Mutex<Option<Vault>>,
    /// The lesson being learned. It survives switching views, so leaving
    /// "Lernen" for a moment does not end the session.
    lernen: Mutex<Option<Lernsitzung>>,
    /// Held by whatever moves the vault's branch or files over a longer time (Git sync, Sync v2,
    /// backup, restore), so one never runs into the other. Lock order: this, `SYNC_V2_LAUF` /
    /// `vault`, `lernen`.
    git_lauf: std::sync::Arc<Mutex<()>>,
    /// Active UI language (`"de"` or `"en"`). Empty defaults to `"de"`.
    sprache: Mutex<String>,
    /// Background file watcher keeping `<vault>/.lern/index.sqlite` in sync with disk edits.
    pub(crate) index_wache: Mutex<Option<lern_core::watch::Watcher>>,
    /// Shared WAL search index handle for instant reads and targeted incremental `update_path`.
    pub(crate) such_index: Arc<Mutex<Option<lern_core::index::Index>>>,
    /// Bumped on vault switch, backup restore, and exit so late async tasks drop stale handles.
    index_gen: Arc<AtomicU64>,
    /// Speculative background prefetch state for the next „Weiter“ step (Karte 3358).
    pub(crate) prefetch: tutor_prefetch::PrefetchState,
}

pub(crate) use ipc_text::{lokal, lokal_async, uebersetze};

pub(crate) const NO_VAULT: &str = "Es ist kein Vault geöffnet.";

pub(crate) fn normalisiere_sprache(sprache: &str) -> &'static str {
    if sprache.trim().to_ascii_lowercase().starts_with("en") {
        "en"
    } else {
        "de"
    }
}

pub(crate) fn aktuelle_sprache(state: &AppState) -> &'static str {
    let guard = state.sprache.lock().unwrap_or_else(|e| e.into_inner());
    normalisiere_sprache(&guard)
}

pub fn app_sprache_setzen_auf(state: &AppState, sprache: &str) -> &'static str {
    let ziel = normalisiere_sprache(sprache);
    let mut guard = state.sprache.lock().unwrap_or_else(|e| e.into_inner());
    *guard = ziel.to_string();
    ziel
}

#[tauri::command]
async fn app_sprache_setzen(sprache: String, state: State<'_, AppState>) -> Result<String, String> {
    Ok(app_sprache_setzen_auf(&state, &sprache).to_string())
}

pub(crate) fn ipc_fehler(sprache: &str, de: impl Into<String>, en: impl Into<String>) -> String {
    if normalisiere_sprache(sprache) == "en" {
        en.into()
    } else {
        de.into()
    }
}

/// The language of the window for code that only has the app; German before the state is there.
pub(crate) fn sprache_von<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> &'static str {
    app.try_state::<AppState>()
        .map_or("de", |state| aktuelle_sprache(&state))
}

pub(crate) fn no_vault(sprache: &str) -> String {
    uebersetze(sprache, NO_VAULT.to_string())
}

pub(crate) fn kern_fehler(sprache: &str, e: lern_core::Error) -> String {
    e.meldung(normalisiere_sprache(sprache))
}

pub(crate) fn ablauf_fehler(sprache: &str, e: AblaufFehler) -> String {
    e.meldung(normalisiere_sprache(sprache))
}

pub(crate) fn ki_fehler(sprache: &str, e: lern_core::ki::KiFehler) -> String {
    e.meldung(normalisiere_sprache(sprache))
}

fn aktueller_vault(state: &AppState) -> Result<Vault, String> {
    let sprache = aktuelle_sprache(state);
    state
        .vault
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| no_vault(sprache))
}

pub fn lektionen_liste(state: &AppState) -> Result<Vec<LektionKurz>, String> {
    let sprache = aktuelle_sprache(state);
    lernen::lektionen(&aktueller_vault(state)?).map_err(|e| ablauf_fehler(sprache, e))
}

/// Starts a lesson. Only once it has loaded is a session still running
/// aborted (logged as `ende{grund: abbruch}`, its open step stays open
/// without a grade), so a broken lesson never ends the one being learned.
pub fn lektion_starten(
    state: &AppState,
    lektion: &str,
    stufe: Option<&str>,
    t_ms: f64,
) -> Result<Stand, String> {
    lektion_starten_mit(state, lektion, stufe, None, t_ms)
}

/// [`lektion_starten`] with the depth the learner chose for the hour (`voll` without one).
pub fn lektion_starten_mit(
    state: &AppState,
    lektion: &str,
    stufe: Option<&str>,
    tiefe: Option<&str>,
    t_ms: f64,
) -> Result<Stand, String> {
    let sprache = aktuelle_sprache(state);
    let tiefe: Tiefe = tiefe
        .map(|t| t.parse::<Tiefe>())
        .transpose()
        .map_err(|e| uebersetze(sprache, e))?
        .unwrap_or_default();
    let vault = aktueller_vault(state)?;
    let id: Id = lektion
        .parse()
        .map_err(|_| uebersetze(sprache, "Ungültige Lektions-ID.".into()))?;
    let stufe: Option<Stufe> = stufe
        .map(|s| {
            s.parse()
                .map_err(|_| uebersetze(sprache, format!("Unbekannte Stufe {s:?}.")))
        })
        .transpose()?;
    let mut guard = state.lernen.lock().unwrap_or_else(|e| e.into_inner());
    let (sitzung, stand) =
        Lernsitzung::starte_mit(&vault, id, stufe, tiefe, None, lernen::zeit(t_ms))
            .map_err(|e| ablauf_fehler(sprache, e))?;
    if let Some(mut alt) = guard.replace(sitzung) {
        // Already ended is fine; anything else must not block the new lesson.
        let _ = alt.aktion(Aktion::Abbruch, lernen::zeit(t_ms));
    }
    Ok(stand)
}

pub fn lektion_handeln(state: &AppState, aktion: Aktion, t_ms: f64) -> Result<Stand, String> {
    let sprache = aktuelle_sprache(state);
    let mut guard = state.lernen.lock().unwrap_or_else(|e| e.into_inner());
    let sitzung = guard
        .as_mut()
        .ok_or_else(|| ablauf_fehler(sprache, AblaufFehler::NichtGestartet))?;
    sitzung
        .aktion(aktion, lernen::zeit(t_ms))
        .map_err(|e| ablauf_fehler(sprache, e))
}

/// The running lesson after coming back to "Lernen"; `None` if there is none.
pub fn lektion_jetzt(state: &AppState, t_ms: f64) -> Result<Option<Stand>, String> {
    let sprache = aktuelle_sprache(state);
    let mut guard = state.lernen.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .as_mut()
        .map(|s| {
            s.aktion(Aktion::Uhr, lernen::zeit(t_ms))
                .map_err(|e| ablauf_fehler(sprache, e))
        })
        .transpose()
}

/// `applet.js` travels as a path; the UI turns it into an asset URL.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AppletDaten {
    pub meta: serde_json::Value,
    pub code: String,
}

pub fn applet_daten(state: &AppState, key: &str) -> Result<Option<AppletDaten>, String> {
    let sprache = aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    Ok(lernen::applet_quelle(&vault, key)
        .map_err(|e| ablauf_fehler(sprache, e))?
        // The key is checked by the core; a symlinked folder could still lead out of the vault.
        .filter(|q| {
            matches!((q.code.canonicalize(), vault.root().canonicalize()),
                (Ok(code), Ok(root)) if code.starts_with(&root))
        })
        .map(|AppletQuelle { meta, code }| AppletDaten {
            meta,
            code: code.display().to_string(),
        }))
}

/// An image of a lesson under `anhang/`, as raw bytes. The core checks the path
/// (inside `anhang/` also after following symlinks, known type, size limit), so
/// the UI cannot read anything else of the vault or the disk through this.
pub fn bild_bytes(state: &AppState, pfad: &str) -> Result<Vec<u8>, String> {
    let vault = aktueller_vault(state)?;
    lern_core::lektion::anhang::lies(&vault, pfad).map_err(|e| e.to_string())
}

/// What the UI needs to show about an open vault.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct VaultSummary {
    pub root: String,
    pub id: String,
    pub schema: u32,
    pub device: Option<String>,
    pub devices: Vec<String>,
    pub stats: BTreeMap<String, usize>,
    /// A generated test vault: the app shows a stripe so it is never taken for the real one.
    pub test: bool,
}

fn summarize(vault: &Vault) -> lern_core::Result<VaultSummary> {
    Ok(VaultSummary {
        root: vault.root().display().to_string(),
        id: vault.info().id.to_string(),
        schema: vault.info().schema,
        device: vault.device()?,
        devices: vault.devices()?.into_iter().collect(),
        stats: vault.stats()?,
        test: vault.info().test,
    })
}

/// Opens an existing vault and makes it the current one. A running lesson
/// belongs to the old vault (its events go there, applets would resolve
/// against the new one), so it is aborted once the new vault has opened.
pub fn open_vault(state: &AppState, path: &Path) -> lern_core::Result<VaultSummary> {
    let (vault, summary) = inspektor::messe(inspektor::TraceKategorie::Db, "open_vault", || {
        lade_vault(path)
    })?;
    let neu_root = vault.root().to_path_buf();
    inspektor::setze_vault_root(Some(neu_root.clone()));
    // Drop the old vault's watcher and SQLite handle before publishing the new vault, bump
    // `index_gen` under `state.vault`'s lock with the swap, and reset once more afterwards.
    index_zuruecksetzen(state);
    let alter_vault = {
        let mut guard = state.vault.lock().unwrap_or_else(|e| e.into_inner());
        let alt = guard.replace(vault);
        state.index_gen.fetch_add(1, Ordering::AcqRel);
        alt
    };
    index_zuruecksetzen(state);
    if let Some(alt) = alter_vault.as_ref() {
        if alt.root() != neu_root {
            lern_mcp::index_cache_schliessen(alt.root());
        }
    }
    let alt = state
        .lernen
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    if let Some(alt) = alt {
        beende_lektion(alt);
    }
    Ok(summary)
}

fn spawn_index_arbeit(f: impl FnOnce() + Send + 'static) {
    if let Ok(rt) = tokio::runtime::Handle::try_current() {
        rt.spawn_blocking(f);
    } else {
        tauri::async_runtime::spawn_blocking(f);
    }
}

/// Drops the running index watcher and shared SQLite handle, and invalidates any in-flight
/// async startup or incremental update for the previous vault.
pub(crate) fn index_zuruecksetzen(state: &AppState) {
    state.index_gen.fetch_add(1, Ordering::AcqRel);
    state.prefetch.invalidiere_alle();
    // Drop the watcher first so its worker stops touching SQLite before the shared handle closes.
    let alt_wache = state
        .index_wache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    drop(alt_wache);
    let alt_index = state
        .such_index
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    drop(alt_index);
}

/// Reads `index_gen` under `state.vault`'s lock only if `vault` is still the active vault,
/// preventing a TOCTOU race where a stale task picks up a newly switched vault's generation.
fn aktuelle_index_gen(state: &AppState, vault: &Vault) -> Option<u64> {
    let guard = state.vault.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .as_ref()
        .is_some_and(|v| v.root() == vault.root())
        .then(|| state.index_gen.load(Ordering::Acquire))
}

/// Starts the shared WAL search index and background file watcher off the UI thread.
pub(crate) fn index_wache_starten<R: tauri::Runtime>(app: &tauri::AppHandle<R>, vault: Vault) {
    let state = app.state::<AppState>();
    let Some(gen) = aktuelle_index_gen(&state, &vault) else {
        return;
    };
    let app_bg = app.clone();
    spawn_index_arbeit(move || {
        let state = app_bg.state::<AppState>();
        if state.index_gen.load(Ordering::Acquire) != gen
            || !vault.root().join("vault.json").is_file()
        {
            return;
        }
        match lern_core::index::Index::open(&vault) {
            Ok(idx) => {
                let mut guard = state.such_index.lock().unwrap_or_else(|e| e.into_inner());
                let ueberz = if state.index_gen.load(Ordering::Acquire) == gen && guard.is_none() {
                    *guard = Some(idx);
                    None
                } else {
                    Some(idx)
                };
                drop(guard);
                drop(ueberz);
            }
            Err(e) => eprintln!("Suchindex nicht geöffnet: {e}"),
        }
        if state.index_gen.load(Ordering::Acquire) != gen {
            return;
        }
        // `Watcher::start` registers the OS watch and runs the initial incremental `refresh()`.
        match lern_core::watch::Watcher::start(
            &vault,
            lern_core::watch::WatchOptions::default(),
            |_| {},
            |e| eprintln!("Suchindex-Wache: {e}"),
        ) {
            Ok(wache) => {
                let mut guard = state.index_wache.lock().unwrap_or_else(|e| e.into_inner());
                let abwerfen = if state.index_gen.load(Ordering::Acquire) == gen {
                    guard.replace(wache)
                } else {
                    Some(wache)
                };
                drop(guard);
                drop(abwerfen);
            }
            Err(e) => {
                eprintln!("Suchindex ohne Dateiwache: {e}");
                let mut guard = state.such_index.lock().unwrap_or_else(|e| e.into_inner());
                if state.index_gen.load(Ordering::Acquire) == gen {
                    if let Some(idx) = guard.as_mut() {
                        if let Err(re) = idx.refresh() {
                            eprintln!("Initialer Suchindex-Abgleich fehlgeschlagen: {re}");
                        }
                    }
                }
            }
        }
    });
}

fn pfad_fuer_index(vault: &Vault, pfad: &Path) -> Option<PathBuf> {
    let rel = if !pfad.is_absolute() {
        pfad.to_path_buf()
    } else if let Ok(rel) = pfad.strip_prefix(vault.root()) {
        rel.to_path_buf()
    } else if let Some(rel) = std::path::absolute(vault.root())
        .ok()
        .and_then(|r| pfad.strip_prefix(&r).ok().map(Path::to_path_buf))
    {
        rel
    } else {
        let root_canon = vault.root().canonicalize().ok()?;
        let pfad_canon = pfad.canonicalize().ok().or_else(|| {
            let parent = pfad.parent()?.canonicalize().ok()?;
            Some(parent.join(pfad.file_name()?))
        })?;
        pfad_canon.strip_prefix(&root_canon).ok()?.to_path_buf()
    };
    (!rel.as_os_str().is_empty()).then_some(rel)
}

/// Schedules targeted incremental `update_path` calls on `AppState.such_index` off the caller's
/// thread. Paths outside the Gedächtnis-Vault and updates for a replaced vault are ignored.
pub(crate) fn index_pfade_aktualisieren(state: &AppState, vault: Vault, pfade: Vec<PathBuf>) {
    let Some(gen) = aktuelle_index_gen(state, &vault) else {
        return;
    };
    let ziele: Vec<PathBuf> = pfade
        .into_iter()
        .filter_map(|p| pfad_fuer_index(&vault, &p))
        .collect();
    if ziele.is_empty() {
        return;
    }
    let such_index = state.such_index.clone();
    let index_gen = state.index_gen.clone();
    spawn_index_arbeit(move || {
        let mut guard = such_index.lock().unwrap_or_else(|e| e.into_inner());
        if index_gen.load(Ordering::Acquire) != gen {
            return;
        }
        if guard.is_none() {
            match lern_core::index::Index::open(&vault) {
                Ok(idx) => {
                    if index_gen.load(Ordering::Acquire) != gen {
                        drop(guard);
                        drop(idx);
                        return;
                    }
                    *guard = Some(idx);
                }
                Err(e) => {
                    eprintln!("Suchindex nicht geöffnet: {e}");
                    return;
                }
            }
        }
        if let Some(idx) = guard.as_mut() {
            for pfad in ziele {
                if index_gen.load(Ordering::Acquire) != gen {
                    return;
                }
                if let Err(e) = idx.update_path(&pfad) {
                    eprintln!(
                        "Suchindex-Aktualisierung für {} fehlgeschlagen: {e}",
                        pfad.display()
                    );
                }
            }
        }
    });
}

pub(crate) fn index_pfad_aktualisieren(state: &AppState, vault: Vault, pfad: PathBuf) {
    index_pfade_aktualisieren(state, vault, vec![pfad]);
}

/// Asks the running file watcher for a full comparison (e.g. after a git sync pull).
pub(crate) fn index_wache_neu_scannen(state: &AppState) {
    let guard = state.index_wache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(wache) = guard.as_ref() {
        wache.rescan();
    }
}

/// Derives `.lern/skript-cache/<hash>.json` from `pdftext::index_pfad` so both use the exact
/// same source hash without duplicating hashing logic.
pub(crate) fn skript_cache_index_pfad(quelle: &str) -> PathBuf {
    let pdf_pfad = lern_core::pdftext::index_pfad(quelle);
    if let Some(hash) = pdf_pfad
        .strip_prefix(".lern/pdf-text/")
        .and_then(|s| s.strip_suffix(".jsonl"))
    {
        PathBuf::from(format!(".lern/skript-cache/{hash}.json"))
    } else {
        PathBuf::from(".lern/skript-cache")
    }
}

/// Opens the vault from `LERN_VAULT` at start, but only a test vault: other scripts use the same
/// variable for the real vault, and UI tests must never write into real study data.
fn open_start_vault<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: &Path,
) -> Result<(), String> {
    if !Vault::open(path).map_err(|e| e.to_string())?.info().test {
        return Err("kein Test-Vault, nicht geöffnet".into());
    }
    oeffnen_und_wachen(app, path).map(drop)
}

/// Opens a vault and watches it, on every way in: without the stage watch no command of
/// `lern-mcp` (board, zeige_*) reaches the app.
fn oeffnen_und_wachen<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: &Path,
) -> Result<(VaultSummary, Vault), String> {
    let state = app.state::<AppState>();
    let alter_vault = state
        .vault
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let summary = open_vault(&state, path).map_err(|e| kern_fehler(aktuelle_sprache(&state), e))?;
    let vault = aktueller_vault(&state)?;
    let gewechselt = alter_vault.as_ref().map(|v| v.root()) != Some(vault.root());
    if gewechselt {
        if let Some(alt) = alter_vault.as_ref() {
            absturz::beim_beenden_vault(alt);
        }
        if let Some(absturz_state) = app.try_state::<absturz::AbsturzState>() {
            let version = app.package_info().version.to_string();
            absturz::beim_vault_start(&absturz_state, &vault, &version);
        }
    }
    vault_wachen_starten(app, &vault);
    Ok((summary, vault))
}

/// Starts all vault-bound watchers for `vault` (shared by `oeffnen_und_wachen` and backup restore).
pub(crate) fn vault_wachen_starten<R: tauri::Runtime>(app: &tauri::AppHandle<R>, vault: &Vault) {
    brett::wache_beenden(app);
    buehne::starten(app, vault.clone());
    datei_edit::starten(app, vault.clone());
    tutor::ausgaben_wache_starten(app, vault);
    index_wache_starten(app, vault.clone());
}

fn lade_vault(path: &Path) -> lern_core::Result<(Vault, VaultSummary)> {
    let vault = Vault::open(path)?;
    if vault.info().test {
        tutor::test_vault_offen();
    }
    heute::ensure_device(&vault)?;
    let summary = summarize(&vault)?;
    Ok((vault, summary))
}

fn beende_lektion(mut alt: Lernsitzung) {
    // The UI sends no time here; it only drives the help clock, which ends anyway.
    let _ = alt.aktion(Aktion::Abbruch, std::time::Duration::ZERO);
}

/// Summary of the current vault, or `None` if none is open yet.
pub fn current_info(state: &AppState) -> lern_core::Result<Option<VaultSummary>> {
    let guard = state.vault.lock().unwrap_or_else(|e| e.into_inner());
    guard.as_ref().map(summarize).transpose()
}

/// Runs `f` on the open vault.
fn with_vault<T>(
    state: &AppState,
    f: impl FnOnce(&Vault) -> lern_core::Result<T>,
) -> Result<T, String> {
    let vault = aktueller_vault(state)?;
    f(&vault).map_err(|e| uebersetze(aktuelle_sprache(state), core_err(e)))
}

/// Like [`with_vault`] for steps that have their own German error text (unknown IDs).
fn with_vault_text<T>(
    state: &AppState,
    f: impl FnOnce(&Vault) -> Result<T, String>,
) -> Result<T, String> {
    let vault = aktueller_vault(state)?;
    lokal(aktuelle_sprache(state), f(&vault))
}

/// Runs `f` on the open vault off the Tokio async worker pool.
pub(crate) async fn with_vault_blocking<T: Send + 'static>(
    state: &AppState,
    f: impl FnOnce(&Vault) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let vault = aktueller_vault(state)?;
    let sprache = aktuelle_sprache(state);
    lokal(sprache, tutor::blockierend(move || f(&vault)).await)
}

/// Subjects with days until the exam and stage progress per topic.
pub fn faecher_uebersicht_am(state: &AppState, heute: NaiveDate) -> Result<Uebersicht, String> {
    with_vault(state, |v| uebersicht::faecher(v, heute))
}

/// [`faecher_uebersicht_am`] for the app: what was learned at the whiteboard shows as a stage
/// too (PF1). The plain function stays for the callers that mean the stage events only.
pub fn faecher_uebersicht_jetzt(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
) -> Result<Uebersicht, String> {
    with_vault(state, |v| uebersicht::faecher_mit_tafel(v, jetzt))
}

/// The "bereit" ring of every subject with an exam date (0.8.5 K2, 0.8.7 A2).
pub fn faecher_bereit_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
) -> Result<std::collections::BTreeMap<String, lern_core::stufen::Bereit>, String> {
    with_vault(state, |v| lern_core::stufen::bereit_alle(v, jetzt))
}

/// Learning days of the current week on which the learner solved something alone (0.8.7 A2).
pub fn heute_woche_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<NaiveDate>, String> {
    with_vault(state, |v| heute::woche_geschafft(v, jetzt))
}

/// Topics that moved up since `seit`, newest first.
pub fn wirkungen_seit(
    state: &AppState,
    seit: DateTime<FixedOffset>,
) -> Result<Vec<Wirkung>, String> {
    with_vault(state, |v| uebersicht::wirkungen(v, seit))
}

/// `jetzt` minus `tage` days. The UI passes `tage` freely; a value beyond chrono's range
/// must come back as an error, not panic inside the command.
pub fn vor_tagen(jetzt: DateTime<FixedOffset>, tage: u32) -> Result<DateTime<FixedOffset>, String> {
    Duration::try_days(i64::from(tage))
        .and_then(|d| jetzt.checked_sub_signed(d))
        .ok_or_else(|| format!("Zeitraum zu groß: {tage} Tage."))
}

// ---------------------------------------------------------------------------
// Past exams (B6) and mock exam (C7)
// ---------------------------------------------------------------------------

/// Translates the errors a user can run into during a mock exam; the rest stays as the core
/// words it. Matching on the text is a stopgap until the core has typed error variants.
pub(crate) fn core_err(e: lern_core::Error) -> String {
    let text = e.to_string();
    let bekannt = [
        (
            "has no teilaufgaben",
            "Diese Prüfung hat keine Teilaufgaben, die man danach korrigieren könnte.",
        ),
        ("must be running", "Die Probeprüfung läuft gerade nicht."),
        ("must be paused", "Die Probeprüfung ist nicht pausiert."),
        (
            "must be not handed in yet",
            "Die Probeprüfung ist schon abgegeben.",
        ),
        (
            "must be handed in",
            "Die Probeprüfung ist noch nicht abgegeben.",
        ),
        (
            "is not handed in yet",
            "Die Probeprüfung ist noch nicht abgegeben.",
        ),
        (
            "no correction before the hand-in",
            "Korrigieren geht erst nach der Abgabe.",
        ),
        (
            "after the first correction",
            "Die Erwartung gilt nur vor der ersten Korrektur.",
        ),
        (
            "invalid device name",
            "Ungültiger Gerätename: Bitte 1–32 Zeichen aus a–z, 0–9 oder '-' verwenden.",
        ),
    ];
    bekannt
        .iter()
        .find(|(muster, _)| text.contains(muster))
        .map_or(text, |(_, deutsch)| (*deutsch).to_string())
}

fn parse_id(text: &str) -> Result<Id, String> {
    text.trim()
        .parse()
        .map_err(|_| format!("Ungültige ID: {text}"))
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Altpruefungen {
    pub pruefungen: Vec<PruefungKurz>,
    pub heatmap: Heatmap,
    pub vorschlag: Option<Vorschlag>,
    pub kaputt: Vec<Kaputt>,
    /// Percent needed for grade 1 to 4 (`notenschluessel` in `fach.md`), if set.
    pub notenschluessel: Option<Vec<f64>>,
    /// Examiner, aids and further dates of the subject, if it states any.
    pub angaben: Option<FachAngaben>,
    /// PP3: the exams by examiner, and who sets the next one.
    pub je_prof: altpruefung::JeProf,
}

/// Past exams of one subject with heatmap and the "keep one untouched" suggestion.
pub fn altpruefungen_von(state: &AppState, fach_id: &str) -> Result<Altpruefungen, String> {
    altpruefungen_am(state, fach_id, Local::now().date_naive())
}

/// As of `heute`, which only matters for the age of an exam in a subject without an exam date.
pub fn altpruefungen_am(
    state: &AppState,
    fach_id: &str,
    heute: NaiveDate,
) -> Result<Altpruefungen, String> {
    with_vault_text(state, |v| {
        let dir = uebersicht::fach_verzeichnis(v, fach_id)
            .map_err(core_err)?
            .ok_or("Dieses Fach gibt es nicht.")?;
        let (pruefungen, kaputt) = altpruefung::lade_fach(&dir).map_err(core_err)?;
        let fach = frontmatter::read(&dir.join("fach.md")).map_err(core_err)?;
        Ok(Altpruefungen {
            pruefungen: lern_core::fachformat::altpruefungen(v, &fach, &pruefungen, heute)
                .map_err(core_err)?,
            angaben: angaben::lies(&fach),
            heatmap: altpruefung::heatmap(&pruefungen),
            je_prof: altpruefung::je_prof(
                &pruefungen,
                angaben::Massstab::aus_fach(&fach, heute)
                    .aktueller_prof
                    .as_deref(),
            ),
            vorschlag: altpruefung::unberuehrt_vorschlag(&pruefungen),
            notenschluessel: altpruefung::notenschluessel(&dir),
            kaputt: kaputt
                .into_iter()
                .map(|(pfad, grund)| Kaputt {
                    pfad: pfad
                        .strip_prefix(v.root())
                        .unwrap_or(&pfad)
                        .components()
                        .map(|c| c.as_os_str().to_string_lossy())
                        .collect::<Vec<_>>()
                        .join("/"),
                    grund,
                })
                .collect(),
        })
    })
}

/// Sets or clears the "untouched" flag in the exam's file.
pub fn unberuehrt_setzen_von(
    state: &AppState,
    pruefung_id: &str,
    wert: bool,
) -> Result<(), String> {
    let id = parse_id(pruefung_id)?;
    with_vault_text(state, |v| {
        let g = uebersicht::finde_pruefung(v, id)
            .map_err(core_err)?
            .ok_or("Diese Prüfung gibt es nicht.")?;
        altpruefung::markiere_unberuehrt(&g.datei, wert).map_err(core_err)
    })
}

/// FX3: sets the cut-out of part `nr` to the frame he drew on page `seite` of the exam's PDF;
/// gives back the part's new `link`.
pub fn ausschnitt_setzen_von(
    state: &AppState,
    pruefung_id: &str,
    nr: &str,
    seite: u32,
    bereich: lern_core::buehne::Bereich,
) -> Result<String, String> {
    let id = parse_id(pruefung_id)?;
    with_vault_text(state, |v| {
        let g = uebersicht::finde_pruefung(v, id)
            .map_err(core_err)?
            .ok_or("Diese Prüfung gibt es nicht.")?;
        altpruefung::setze_ausschnitt(&g.datei, nr, seite, bereich).map_err(core_err)
    })
}

/// Sets or removes the exam date of a subject (ISO date, empty for none).
pub fn pruefungsdatum_setzen_von(
    state: &AppState,
    fach_id: &str,
    datum: &str,
) -> Result<(), String> {
    let datum = match datum.trim() {
        "" => None,
        d => {
            Some(NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| format!("Kein Datum: {d}"))?)
        }
    };
    with_vault_text(state, |v| {
        lern_core::bearbeiten::setze_pruefungsdatum(v, fach_id, datum).map_err(core_err)
    })
}

/// Renames a subject (`art` "fach"), a topic ("thema") or a lesson ("lektion").
pub fn titel_setzen_von(state: &AppState, art: &str, id: &str, titel: &str) -> Result<(), String> {
    with_vault_text(state, |v| match art {
        "fach" => lern_core::bearbeiten::benenne_fach_um(v, id, titel).map_err(bearbeiten_err),
        "thema" => lern_core::bearbeiten::benenne_thema_um(v, id, titel).map_err(bearbeiten_err),
        "lektion" => {
            lern_core::bearbeiten::benenne_lektion_um(v, id, titel).map_err(bearbeiten_err)
        }
        other => Err(format!("Unbekannte Art {other}")),
    })
}

/// The clock of a mock exam in whole seconds; the core computes it, this only converts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct UhrDaten {
    pub gerechnet_s: i64,
    pub pausiert_s: i64,
    pub limit_s: i64,
    pub ohne_limit: bool,
    /// Rounded up, so the display only says "0" when the core's rest really is zero.
    pub rest_s: i64,
    pub ueberzogen_s: i64,
    pub laeuft: bool,
    pub abgegeben: bool,
}

fn aufrunden_s(d: Duration) -> i64 {
    (d.num_milliseconds() + 999).div_euclid(1000)
}

impl From<probepruefung::Uhr> for UhrDaten {
    fn from(u: probepruefung::Uhr) -> Self {
        UhrDaten {
            gerechnet_s: u.gerechnet.num_seconds(),
            pausiert_s: u.pausiert.num_seconds(),
            limit_s: u.limit.num_seconds(),
            ohne_limit: u.ohne_limit,
            rest_s: aufrunden_s(u.rest),
            ueberzogen_s: u.ueberzogen.num_seconds(),
            laeuft: u.laeuft,
            abgegeben: u.abgegeben,
        }
    }
}

/// One mock exam in the list "continue where I stopped".
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProbeZeile {
    pub probe: Id,
    pub pruefung: Id,
    /// `None` if the exam file is gone or broken.
    pub titel: Option<String>,
    pub fach: Option<String>,
    pub start: DateTime<FixedOffset>,
    /// Phase and "final" come from the core, so the MCP server reports the same.
    #[serde(flatten)]
    pub stand: probepruefung::Stand,
}

fn ereignisse(v: &Vault) -> Result<Arc<log::LogRead>, String> {
    log::read_shared(&v.path("sitzungen")).map_err(core_err)
}

const KEINE_PROBE: &str = "Diese Probeprüfung gibt es nicht.";

/// The exam a mock exam belongs to, reusing already-loaded session events.
fn pruefung_zur_probe_in(v: &Vault, events: &[log::Event], probe: Id) -> Result<Pruefung, String> {
    let (_, pruefung, _) = probepruefung::probe_ids(events)
        .into_iter()
        .find(|(p, _, _)| *p == probe)
        .ok_or(KEINE_PROBE)?;
    Ok(uebersicht::finde_pruefung(v, pruefung)
        .map_err(core_err)?
        .ok_or("Die Prüfung dieser Probeprüfung gibt es nicht mehr.")?
        .pruefung)
}

/// The exam a mock exam belongs to.
fn pruefung_zur_probe(v: &Vault, probe: Id) -> Result<Pruefung, String> {
    let log = ereignisse(v)?;
    pruefung_zur_probe_in(v, &log.events, probe)
}

/// Starts a mock exam; the limit defaults to the exam's `dauer`.
pub fn probe_starten_von(
    state: &AppState,
    pruefung_id: &str,
    limit_min: Option<u32>,
) -> Result<Id, String> {
    let id = parse_id(pruefung_id)?;
    with_vault_text(state, |v| {
        let g = uebersicht::finde_pruefung(v, id)
            .map_err(core_err)?
            .ok_or("Diese Prüfung gibt es nicht.")?;
        probepruefung::starte(v, &g.pruefung, limit_min).map_err(core_err)
    })
}

pub fn probe_pausieren_von(state: &AppState, probe: &str) -> Result<(), String> {
    let probe = parse_id(probe)?;
    with_vault(state, |v| probepruefung::pausiere(v, probe))
}

pub fn probe_weiter_von(state: &AppState, probe: &str) -> Result<(), String> {
    let probe = parse_id(probe)?;
    with_vault(state, |v| probepruefung::weiter(v, probe))
}

pub fn probe_abgeben_von(state: &AppState, probe: &str) -> Result<(), String> {
    let probe = parse_id(probe)?;
    with_vault(state, |v| {
        probepruefung::gib_ab(v, probe)?;
        // Mark `unberuehrt: true -> false` strictly upon real hand-in, never on pause or abort.
        if let Ok(log) = ereignisse(v) {
            if let Some((_, pruefung_id, _)) = probepruefung::probe_ids(&log.events)
                .into_iter()
                .find(|(p, _, _)| *p == probe)
            {
                if let Ok(Some(g)) = uebersicht::finde_pruefung(v, pruefung_id) {
                    if g.pruefung.unberuehrt {
                        let _ = lern_core::altpruefung::markiere_aufgespart(&g.datei, false);
                    }
                }
            }
        }
        Ok(())
    })
}

pub fn probe_erwarten_von(
    state: &AppState,
    probe: &str,
    punkte: f64,
    nr: Option<&str>,
) -> Result<(), String> {
    let probe = parse_id(probe)?;
    with_vault_text(state, |v| {
        let pruefung = pruefung_zur_probe(v, probe)?;
        probepruefung::erwarte(v, probe, &pruefung, punkte, nr).map_err(core_err)
    })
}

pub fn probe_korrigieren_von(
    state: &AppState,
    probe: &str,
    nr: &str,
    punkte: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<&str>,
) -> Result<(), String> {
    let probe = parse_id(probe)?;
    with_vault_text(state, |v| {
        let pruefung = pruefung_zur_probe(v, probe)?;
        probepruefung::korrigiere(v, probe, &pruefung, nr, punkte, fehler, notiz).map_err(core_err)
    })
}

/// The clock at `jetzt`; the time is passed in so the test does not depend on the wall clock.
pub fn probe_uhr_am(
    state: &AppState,
    probe: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<UhrDaten, String> {
    let probe = parse_id(probe)?;
    with_vault_text(state, |v| {
        let log = ereignisse(v)?;
        probepruefung::uhr(&log.events, probe, jetzt)
            .map(UhrDaten::from)
            .ok_or_else(|| KEINE_PROBE.to_string())
    })
}

pub fn probe_auswertung_von(state: &AppState, probe: &str) -> Result<Auswertung, String> {
    let probe = parse_id(probe)?;
    with_vault_text(state, |v| {
        let log = ereignisse(v)?;
        let pruefung = pruefung_zur_probe_in(v, &log.events, probe)?;
        probepruefung::auswerten(&log.events, probe, &pruefung).map_err(core_err)
    })
}

/// The parts of the exam a mock exam is about, also of an exam kept back (`unberuehrt`),
/// whose parts the list hides. The core leaves the solutions out until the hand-in.
pub fn probe_aufgaben_von(state: &AppState, probe: &str) -> Result<Vec<Teilaufgabe>, String> {
    let probe = parse_id(probe)?;
    with_vault_text(state, |v| {
        let log = ereignisse(v)?;
        let pruefung = pruefung_zur_probe_in(v, &log.events, probe)?;
        probepruefung::aufgaben(&log.events, probe, &pruefung)
            .ok_or_else(|| KEINE_PROBE.to_string())
    })
}

/// All mock exams, newest first.
pub fn probe_liste_von(state: &AppState) -> Result<Vec<ProbeZeile>, String> {
    with_vault_text(state, |v| {
        let log = ereignisse(v)?;
        let mut zeilen = Vec::new();
        for (probe, pruefung, start) in probepruefung::probe_ids(&log.events) {
            let gefunden = uebersicht::finde_pruefung(v, pruefung).map_err(core_err)?;
            let Some(stand) =
                probepruefung::stand(&log.events, probe, gefunden.as_ref().map(|g| &g.pruefung))
            else {
                continue;
            };
            zeilen.push(ProbeZeile {
                probe,
                pruefung,
                titel: gefunden.as_ref().map(|g| g.pruefung.titel.clone()),
                fach: gefunden.map(|g| g.fach),
                start,
                stand,
            });
        }
        zeilen.reverse();
        Ok(zeilen)
    })
}

/// What the UI knows about where the learner is. The app version is deliberately
/// not part of it: it comes from Tauri, so feedback cannot name a wrong version.
#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct AnsichtKontext {
    pub ansicht: String,
    pub lektion: Option<String>,
    pub schritt: Option<String>,
    pub stufe: Option<String>,
    pub letzte_eingabe: Option<String>,
    /// Window size in CSS pixels, e.g. `1280x800`.
    pub fenster: Option<String>,
    /// Theme and color world, e.g. `dunkel graphit`.
    pub darstellung: Option<String>,
    /// A comment on a feature of the former Bau › Features page; kept so older feedback still reads.
    pub feature: Option<String>,
    pub unterpunkt: Option<String>,
    /// Feedback on a novelty from Bau › Neuerungen.
    pub neuerung: Option<String>,
}

/// Everything beyond the sentence: kind, screenshot (PNG as Base64, without a `data:` prefix),
/// marks and the learner's own pictures (Base64 too). All optional, so an older UI still saves
/// its feedback.
#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct FeedbackAnhang {
    pub art: Option<FeedbackArt>,
    pub screenshot: Option<String>,
    pub screenshot_roh: Option<String>,
    pub screenshot_hinweis: Option<String>,
    pub markierungen: Vec<Markierung>,
    pub anhaenge: Vec<String>,
    /// Voice feedback (SF1): transcript and trace, saved as `quelle: sprache`.
    pub sprache: Option<feedback::Sprachaufnahme>,
    /// Opt-in flag: true when marked for public sharing (`extern: true` in frontmatter).
    #[serde(rename = "extern")]
    pub ist_extern: bool,
    /// Opt-in flag (CR2632): appends strictly redacted technical log lines (no study data).
    pub mit_log: bool,
    /// Opt-in flag (#3118): an answer or A/B/C preview from the lead is wanted.
    pub rueckmeldung_gewuenscht: bool,
}

/// Base64 from the UI to bytes; a broken string only costs the picture, with a reason.
fn png_aus_base64(b64: Option<&str>, was: &str, hinweise: &mut Vec<String>) -> Option<Vec<u8>> {
    use base64::Engine;
    let b64 = b64?;
    // Base64 is 4/3 of the bytes: refuse oversized input before decoding it.
    if b64.len() / 4 * 3 > feedback::SCREENSHOT_MAX_BYTES + 3 {
        hinweise.push(format!("{was} nicht gespeichert: zu groß."));
        return None;
    }
    match base64::engine::general_purpose::STANDARD.decode(b64) {
        Ok(bytes) => Some(bytes),
        Err(_) => {
            hinweise.push(format!("{was} nicht gespeichert: nicht lesbar."));
            None
        }
    }
}

/// Saves feedback into the open vault and returns the path of the new file.
pub fn sende_feedback(
    state: &AppState,
    text: &str,
    sperrt_lernen: bool,
    kontext: AnsichtKontext,
    anhang: FeedbackAnhang,
    app_version: &str,
) -> Result<String, String> {
    let sprache = aktuelle_sprache(state);
    let guard = state.vault.lock().unwrap_or_else(|e| e.into_inner());
    let vault = guard.as_ref().ok_or_else(|| {
        uebersetze(
            sprache,
            "Kein Vault geöffnet. Das Feedback wurde nicht gespeichert.".into(),
        )
    })?;
    let ist_sprache = anhang.sprache.is_some();
    let mut hinweise: Vec<String> = anhang.screenshot_hinweis.into_iter().collect();
    let screenshot = png_aus_base64(anhang.screenshot.as_deref(), "Screenshot", &mut hinweise);
    let screenshot_roh = png_aus_base64(
        anhang.screenshot_roh.as_deref(),
        "Original ohne Markierungen",
        &mut hinweise,
    );
    let hat_inhalt = !text.trim().is_empty()
        || anhang
            .markierungen
            .iter()
            .any(|m| !m.text.trim().is_empty())
        || screenshot.is_some()
        || !anhang.anhaenge.is_empty()
        || ist_sprache;
    let volltext = if anhang.mit_log && !anhang.ist_extern && hat_inhalt {
        let log_teil = lern_core::absturz::technischer_log_abschnitt(vault, app_version);
        if text.trim().is_empty() {
            log_teil
        } else {
            format!("{}\n\n{log_teil}", text.trim_end())
        }
    } else {
        text.to_string()
    };
    let fb = Feedback {
        text: volltext,
        sperrt_lernen,
        kontext: Kontext {
            ansicht: kontext.ansicht,
            lektion: kontext.lektion,
            schritt: kontext.schritt,
            stufe: kontext.stufe,
            letzte_eingabe: kontext.letzte_eingabe,
            app_version: app_version.to_string(),
            fenster: kontext.fenster,
            darstellung: kontext.darstellung,
            // From the shell, not the page: the WebView's user agent can be frozen or spoofed.
            betriebssystem: Some(format!(
                "{} {}",
                std::env::consts::OS,
                std::env::consts::ARCH
            )),
            feature: kontext.feature,
            unterpunkt: kontext.unterpunkt,
            neuerung: kontext.neuerung,
        },
        art: anhang.art,
        screenshot,
        screenshot_roh,
        screenshot_hinweis: (!hinweise.is_empty()).then(|| hinweise.join(" ")),
        markierungen: anhang.markierungen,
        // Broken or oversized Base64 becomes no bytes: the core refuses that with a reason, at its position.
        anhaenge: anhang
            .anhaenge
            .iter()
            .map(|b64| schutz::base64_begrenzt(b64, feedback::ANHANG_MAX_BYTES).unwrap_or_default())
            .collect(),
        sprache: anhang.sprache,
        ist_extern: anhang.ist_extern,
        rueckmeldung_gewuenscht: anhang.rueckmeldung_gewuenscht,
    };
    match feedback::speichere(vault, &fb) {
        Ok(path) => Ok(path.display().to_string()),
        Err(lern_core::Error::EmptyFeedback) if ist_sprache => Err(uebersetze(
            sprache,
            "Im Sprach-Feedback war kein Wort zu verstehen.".into(),
        )),
        Err(lern_core::Error::EmptyFeedback) => {
            Err(uebersetze(sprache, "Bitte schreib kurz etwas auf.".into()))
        }
        Err(e) => Err(kern_fehler(sprache, e)),
    }
}

fn hintergrund_tasks_stoppen<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(tutor) = app.try_state::<tutor::TutorState>() {
        tutor.frei_abbrechen();
        tutor.hintergrund_abbrechen();
    }
    if let Some(bau) = app.try_state::<bauen::BauState>() {
        bau.alle_abbrechen();
    }
    tutor_lektion::alle_beenden();
    #[cfg(feature = "sprache")]
    if let Some(live) = app.try_state::<live::LiveState>() {
        live::stop_session(&live);
    }
    if let Some(schreiben) = app.try_state::<schreiben::SchreibState>() {
        schreiben.leeren();
    }
    if let Some(vorlesung) = app.try_state::<vorlesung_aufnahme::VorlesungState>() {
        vorlesung.abbrechen();
    }
    if let Some(text) = app.try_state::<vorlesung_text::TextState>() {
        text.abbrechen();
    }
    if let Some(podcast) = app.try_state::<podcast::PodcastState>() {
        podcast.abbrechen();
    }
    if let Some(sprache) = app.try_state::<sprache::SpracheState>() {
        sprache.alle_abbrechen();
    }
    latex::alle_builds_abbrechen();
    liveblick::stoppen();
    if let Some(kamera) = app.try_state::<kamera::KameraState>() {
        kamera.zuruecksetzen();
    }
    #[cfg(feature = "sprache")]
    geraete::pegel_stopp();
}

/// Stops all running background tasks and clears vault-dependent caches (including index watcher
/// and SQLite handle) on backup restore or exit so nothing writes into a closed or replaced vault.
pub(crate) fn hintergrund_stoppen<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    hintergrund_tasks_stoppen(app);
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(v) = aktueller_vault(&state) {
            lern_mcp::index_cache_schliessen(v.root());
        }
        index_zuruecksetzen(&state);
    }
}

// Errors cross the IPC boundary as the core's plain text; the UI adds the German context.
// async: Tauri runs these off the main thread, so a large vault on a slow drive
// does not freeze the window while `stats()` walks it.
#[tauri::command]
async fn vault_open(
    app: tauri::AppHandle,
    tutor: State<'_, tutor::TutorState>,
    path: String,
) -> Result<VaultSummary, String> {
    let (summary, vault) = oeffnen_und_wachen(&app, Path::new(&path))?;
    // `oeffnen_und_wachen` already reset the old index/watcher and started the new one.
    hintergrund_tasks_stoppen(&app);
    // The exchanges belong to a lesson of the old vault.
    tutor.vergiss();
    // F-BAK2: the daily backup happens on the first open of the day, in the background.
    sicherung::auto_backup_starten(&app, vault.clone());
    // Sync on opening, then after changes and regularly, see `sicherung::AutoSync`.
    sicherung::auto_sync_starten(&app, vault);
    Ok(summary)
}

#[tauri::command]
async fn vault_info(state: State<'_, AppState>) -> Result<Option<VaultSummary>, String> {
    inspektor::messe(inspektor::TraceKategorie::Db, "vault_info", || {
        current_info(&state).map_err(|e| e.to_string())
    })
}

#[tauri::command]
async fn geraet_setzen(state: State<'_, AppState>, name: String) -> Result<VaultSummary, String> {
    geraet_setzen_in(&state, &name)
}

pub fn geraet_setzen_in(state: &AppState, name: &str) -> Result<VaultSummary, String> {
    let name = name.trim();
    with_vault(state, |v| {
        v.set_device(name)?;
        summarize(v)
    })
}

/// What "Heute" shows, computed from the logs at call time.
pub fn heute_daten(state: &AppState) -> Result<Heute, String> {
    with_vault(state, |v| {
        heute::heute(v, chrono::Local::now().fixed_offset())
    })
}

pub fn checkout_schreiben(
    state: &AppState,
    text: &str,
    lektion: Option<&str>,
    schritt: Option<&str>,
) -> Result<(), String> {
    with_vault(state, |v| heute::checkout(v, text, lektion, schritt))
}

/// Evening check-out preview: what was added today and the plan spread anew from tomorrow on.
pub fn abend_vorschau_daten(state: &AppState) -> Result<heute::AbendCheckout, String> {
    with_vault(state, |v| {
        heute::abend_vorschau(v, chrono::Local::now().fixed_offset())
    })
}

/// Closes the evening ("Schluss für heute"): appends `{art:"checkout", satz?}` and replans.
pub fn abend_abschliessen_schreiben(
    state: &AppState,
    satz: Option<&str>,
) -> Result<heute::AbendCheckout, String> {
    with_vault(state, |v| {
        heute::abend_abschliessen(v, chrono::Local::now().fixed_offset(), satz)
    })
}

fn parse_ids(liste: &[String]) -> Result<Vec<Id>, String> {
    liste
        .iter()
        .map(|s| {
            s.trim()
                .parse()
                .map_err(|_| format!("Ungültige Punkt-ID: {s}"))
        })
        .collect()
}

pub fn checkin_vorschau_daten(state: &AppState) -> Result<heute::CheckinVorschau, String> {
    with_vault(state, |v| {
        heute::checkin_vorschau(v, chrono::Local::now().fixed_offset())
    })
}

pub fn checkin_abschliessen_schreiben(
    state: &AppState,
    punkte: &[String],
) -> Result<Vec<heute::TagesPunkt>, String> {
    let ids = parse_ids(punkte)?;
    with_vault(state, |v| {
        heute::checkin_abschliessen(v, chrono::Local::now().fixed_offset(), &ids)
    })
}

pub fn checkout_vorschau_daten(state: &AppState) -> Result<heute::CheckoutVorschau, String> {
    with_vault(state, |v| {
        heute::checkout_vorschau(v, chrono::Local::now().fixed_offset())
    })
}

pub fn checkout_abschliessen_schreiben(
    state: &AppState,
    notiz: Option<&str>,
    morgen: &[String],
) -> Result<heute::CheckoutVorschau, String> {
    let ids = parse_ids(morgen)?;
    with_vault(state, |v| {
        heute::checkout_abschliessen(v, chrono::Local::now().fixed_offset(), notiz, &ids)
    })
}

pub fn fristen_daten(state: &AppState, fach: Option<&str>) -> Result<Vec<heute::Frist>, String> {
    let fach = match fach.map(str::trim).filter(|f| !f.is_empty()) {
        Some(f) => Some(f.parse().map_err(|_| format!("Ungültige Fach-ID: {f}"))?),
        None => None,
    };
    let heute_tag = heute::lerntag(chrono::Local::now().fixed_offset());
    with_vault(state, |v| heute::fristen(v, heute_tag, fach))
}

/// The week of the plan in force that holds `tag`, target vs. actual per subject (0.8.20, K2):
/// what the check-in shows as planned and the check-out as grown. `None` without a plan for it.
pub fn woche_stand_am(
    state: &AppState,
    tag: NaiveDate,
) -> Result<Option<lern_core::plan::WocheFortschritt>, String> {
    with_vault(state, |v| {
        let Some(plan) = lern_core::plan::gilt_am(v, tag)? else {
            return Ok(None);
        };
        let ab = plan.woche(tag).map(|w| w.ab);
        let stand = lern_core::plan::fortschritt(v, &plan, tag)?;
        Ok(stand.wochen.into_iter().find(|w| Some(w.ab) == ab))
    })
}

/// What a click on Home opens (0.8.20, S2): with `id` that point of the day while it is open,
/// without the small "Weiter": the first open point of "Dein Tag" that opens something (to-dos
/// open nothing), else the next step by the fixed rules (`plan::weiter`).
pub fn tag_ziel_am(
    state: &AppState,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
    id: Option<&str>,
) -> Result<Option<lern_core::plan::VorschlagPunkt>, String> {
    let id: Option<Id> = id
        .map(|s| {
            s.trim()
                .parse()
                .map_err(|_| format!("Ungültige Punkt-ID: {s}"))
        })
        .transpose()?;
    with_vault(state, |v| {
        let tag = heute::lerntag(jetzt);
        // Use the same plan that Home renders (including an upcoming plan before its Monday; #1807).
        let plan = plan_seite::plan_am(v, tag)?;
        if let Some(id) = id {
            return lern_core::plan::punkt_ziel(v, plan.as_ref(), tag, id);
        }
        let ids: Vec<Id> = heute::dein_tag(v, jetzt)?
            .iter()
            .filter(|p| p.art != heute::PunktArt::Todo)
            .map(|p| p.id)
            .collect();
        lern_core::plan::weiter(v, plan.as_ref(), tag, &ids)
    })
}

pub fn punkt_abhaken_schreiben(state: &AppState, id: &str) -> Result<(), String> {
    let id = id
        .trim()
        .parse()
        .map_err(|_| format!("Ungültige Punkt-ID: {id}"))?;
    with_vault(state, |v| heute::punkt_abhaken(v, id))
}

/// "Weiter" on "Heute": opens the lesson where the core says (resume step, or
/// a safe step after a break). A session of that lesson still running in this
/// window simply goes on instead, so leaving "Lernen" for "Heute" loses nothing.
pub fn weiter_starten(
    state: &AppState,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
    t_ms: f64,
) -> Result<Stand, String> {
    let sprache = aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    let einstieg = heute::heute(&vault, jetzt)
        .map_err(|e| kern_fehler(sprache, e))?
        .weiter
        .ok_or_else(|| {
            uebersetze(
                sprache,
                "Es gibt noch keine Lektion zum Weitermachen.".into(),
            )
        })?;
    let id: Id = einstieg
        .lektion
        .parse()
        .map_err(|_| uebersetze(sprache, "Ungültige Lektions-ID.".into()))?;
    let mut guard = state.lernen.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(laufend) = guard.as_mut() {
        let stand = laufend
            .aktion(Aktion::Uhr, lernen::zeit(t_ms))
            .map_err(|e| ablauf_fehler(sprache, e))?;
        if stand.lektion == einstieg.lektion && stand.ansicht.phase != Phase::Beendet {
            return Ok(stand);
        }
    }
    let (sitzung, stand) = Lernsitzung::starte_ab(
        &vault,
        id,
        None,
        einstieg.schritt.as_deref(),
        lernen::zeit(t_ms),
    )
    .map_err(|e| ablauf_fehler(sprache, e))?;
    if let Some(mut alt) = guard.replace(sitzung) {
        let _ = alt.aktion(Aktion::Abbruch, lernen::zeit(t_ms));
    }
    Ok(stand)
}

#[tauri::command]
async fn heute_weiter(state: State<'_, AppState>, t: f64) -> Result<Stand, String> {
    weiter_starten(&state, chrono::Local::now().fixed_offset(), t)
}

#[tauri::command]
async fn heute_laden(state: State<'_, AppState>) -> Result<Heute, String> {
    inspektor::messe(inspektor::TraceKategorie::Db, "heute_laden", || {
        heute_daten(&state)
    })
}

#[tauri::command]
async fn checkout_speichern(
    state: State<'_, AppState>,
    text: String,
    lektion: Option<String>,
    schritt: Option<String>,
) -> Result<(), String> {
    checkout_schreiben(&state, &text, lektion.as_deref(), schritt.as_deref())
}

#[tauri::command]
async fn abend_vorschau(state: State<'_, AppState>) -> Result<heute::AbendCheckout, String> {
    abend_vorschau_daten(&state)
}

#[tauri::command]
async fn abend_abschliessen(
    state: State<'_, AppState>,
    satz: Option<String>,
) -> Result<heute::AbendCheckout, String> {
    abend_abschliessen_schreiben(&state, satz.as_deref())
}

#[tauri::command]
async fn checkin_vorschau(state: State<'_, AppState>) -> Result<heute::CheckinVorschau, String> {
    checkin_vorschau_daten(&state)
}

#[tauri::command]
async fn checkin_abschliessen(
    state: State<'_, AppState>,
    punkte: Vec<String>,
) -> Result<Vec<heute::TagesPunkt>, String> {
    checkin_abschliessen_schreiben(&state, &punkte)
}

#[tauri::command]
async fn checkout_vorschau(state: State<'_, AppState>) -> Result<heute::CheckoutVorschau, String> {
    checkout_vorschau_daten(&state)
}

#[tauri::command]
async fn checkout_abschliessen(
    state: State<'_, AppState>,
    notiz: Option<String>,
    morgen: Vec<String>,
) -> Result<heute::CheckoutVorschau, String> {
    checkout_abschliessen_schreiben(&state, notiz.as_deref(), &morgen)
}

#[tauri::command]
async fn fristen_laden(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<Vec<heute::Frist>, String> {
    fristen_daten(&state, fach.as_deref())
}

#[tauri::command]
async fn woche_stand(
    state: State<'_, AppState>,
) -> Result<Option<lern_core::plan::WocheFortschritt>, String> {
    woche_stand_am(&state, heute::lerntag(chrono::Local::now().fixed_offset()))
}

#[tauri::command]
async fn punkt_abhaken(state: State<'_, AppState>, id: String) -> Result<(), String> {
    punkt_abhaken_schreiben(&state, &id)
}

#[tauri::command]
async fn tag_ziel(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<Option<lern_core::plan::VorschlagPunkt>, String> {
    tag_ziel_am(&state, chrono::Local::now().fixed_offset(), id.as_deref())
}

// The lesson commands are thin on purpose: every rule lives in
// `lern_core::lernen`, which CLI and MCP use the same way.
#[tauri::command]
async fn lektionen(state: State<'_, AppState>) -> Result<Vec<LektionKurz>, String> {
    inspektor::messe(inspektor::TraceKategorie::Db, "lektionen", || {
        lektionen_liste(&state)
    })
}

#[tauri::command]
async fn lektion_start(
    state: State<'_, AppState>,
    lektion: String,
    stufe: Option<String>,
    tiefe: Option<String>,
    t: f64,
) -> Result<Stand, String> {
    lektion_starten_mit(&state, &lektion, stufe.as_deref(), tiefe.as_deref(), t)
}

/// What the plan suggests for the depth of an hour, with the reason; `None` while no exam is near.
#[tauri::command]
async fn tiefe_vorschlag(state: State<'_, AppState>) -> Result<Option<TiefeVorschlag>, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::tiefe::vorschlag(&vault, chrono::Local::now().date_naive())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn lektion_aktion(
    state: State<'_, AppState>,
    aktion: Aktion,
    t: f64,
) -> Result<Stand, String> {
    lektion_handeln(&state, aktion, t)
}

/// The prerequisites that do not sit yet, shown before the choice of the level.
#[tauri::command]
async fn lektion_voraussetzungen(
    state: State<'_, AppState>,
    lektion: String,
) -> Result<Vec<Voraussetzung>, String> {
    let sprache = aktuelle_sprache(&state);
    let id: Id = lektion
        .parse()
        .map_err(|_| uebersetze(sprache, "Ungültige Lektions-ID.".into()))?;
    lernen::unsichere_voraussetzungen(&aktueller_vault(&state)?, id, Local::now().fixed_offset())
        .map_err(|e| kern_fehler(sprache, e))
}

#[tauri::command]
async fn lektion_stand(state: State<'_, AppState>, t: f64) -> Result<Option<Stand>, String> {
    lektion_jetzt(&state, t)
}

#[tauri::command]
async fn applet_quelle(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<AppletDaten>, String> {
    applet_daten(&state, &key)
}

// Raw bytes arrive in the UI as an ArrayBuffer instead of a JSON array of numbers.
// The UI turns them into a data URL, which the CSP already allows for images, so
// neither the asset scope nor the CSP needs to grow.
#[tauri::command]
async fn anhang_bild(
    state: State<'_, AppState>,
    pfad: String,
) -> Result<tauri::ipc::Response, String> {
    bild_bytes(&state, &pfad).map(tauri::ipc::Response::new)
}

// The clock lives here and is passed into the core, which never reads the time itself.
// async for the same reason as above: the overview walks every object in the vault.
#[tauri::command]
async fn faecher_uebersicht(state: State<'_, AppState>) -> Result<Uebersicht, String> {
    inspektor::messe(inspektor::TraceKategorie::Db, "faecher_uebersicht", || {
        faecher_uebersicht_jetzt(&state, Local::now().fixed_offset())
    })
}

#[tauri::command]
async fn faecher_bereit(
    state: State<'_, AppState>,
) -> Result<std::collections::BTreeMap<String, lern_core::stufen::Bereit>, String> {
    faecher_bereit_am(&state, Local::now().fixed_offset())
}

#[tauri::command]
async fn heute_woche(state: State<'_, AppState>) -> Result<Vec<NaiveDate>, String> {
    heute_woche_am(&state, Local::now().fixed_offset())
}

#[tauri::command]
async fn wirkungen(state: State<'_, AppState>, tage: u32) -> Result<Vec<Wirkung>, String> {
    let seit = vor_tagen(Local::now().fixed_offset(), tage)?;
    wirkungen_seit(&state, seit)
}

// async as well: these read exam files and every session log, and `probe_uhr` is polled.
#[tauri::command]
async fn altpruefungen(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Altpruefungen, String> {
    altpruefungen_von(&state, &fach_id)
}

#[tauri::command]
async fn unberuehrt_setzen(
    state: State<'_, AppState>,
    pruefung_id: String,
    wert: bool,
) -> Result<(), String> {
    unberuehrt_setzen_von(&state, &pruefung_id, wert)
}

#[tauri::command]
async fn ausschnitt_setzen(
    state: State<'_, AppState>,
    pruefung_id: String,
    nr: String,
    seite: u32,
    bereich: lern_core::buehne::Bereich,
) -> Result<String, String> {
    ausschnitt_setzen_von(&state, &pruefung_id, &nr, seite, bereich)
}

#[tauri::command]
async fn pruefungsdatum_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    datum: String,
) -> Result<(), String> {
    pruefungsdatum_setzen_von(&state, &fach_id, &datum)
}

#[tauri::command]
async fn titel_setzen(
    state: State<'_, AppState>,
    art: String,
    id: String,
    titel: String,
) -> Result<(), String> {
    titel_setzen_von(&state, &art, &id, &titel)
}

async fn probe_starten_mit(
    state: &AppState,
    tutor: &tutor::TutorState,
    live: &live::LiveState,
    pruefung_id: &str,
    limit_min: Option<u32>,
) -> Result<Id, String> {
    let id = parse_id(pruefung_id)?;
    let vault = aktueller_vault(state)?;
    let probe = tutor::blockierend(move || {
        let g = uebersicht::finde_pruefung(&vault, id)
            .map_err(core_err)?
            .ok_or("Diese Prüfung gibt es nicht.")?;
        probepruefung::starte(&vault, &g.pruefung, limit_min).map_err(core_err)
    })
    .await?;
    pruefung::stoppe_tutor_und_live(tutor, live);
    Ok(probe)
}

#[tauri::command]
async fn probe_starten(
    state: State<'_, AppState>,
    tutor: State<'_, tutor::TutorState>,
    live: State<'_, live::LiveState>,
    pruefung_id: String,
    limit_min: Option<u32>,
) -> Result<Id, String> {
    probe_starten_mit(&state, &tutor, &live, &pruefung_id, limit_min).await
}

#[tauri::command]
async fn probe_pausieren(state: State<'_, AppState>, probe: String) -> Result<(), String> {
    let id = parse_id(&probe)?;
    let vault = aktueller_vault(&state)?;
    tutor::blockierend(move || probepruefung::pausiere(&vault, id).map_err(core_err)).await
}

#[tauri::command]
async fn probe_weiter(state: State<'_, AppState>, probe: String) -> Result<(), String> {
    let id = parse_id(&probe)?;
    let vault = aktueller_vault(&state)?;
    tutor::blockierend(move || probepruefung::weiter(&vault, id).map_err(core_err)).await
}

#[tauri::command]
async fn probe_abgeben(state: State<'_, AppState>, probe: String) -> Result<(), String> {
    let id = parse_id(&probe)?;
    let vault = aktueller_vault(&state)?;
    tutor::blockierend(move || {
        probepruefung::gib_ab(&vault, id).map_err(core_err)?;
        if let Ok(log) = ereignisse(&vault) {
            if let Some((_, pruefung_id, _)) = probepruefung::probe_ids(&log.events)
                .into_iter()
                .find(|(p, _, _)| *p == id)
            {
                if let Ok(Some(g)) = uebersicht::finde_pruefung(&vault, pruefung_id) {
                    if g.pruefung.unberuehrt {
                        let _ = lern_core::altpruefung::markiere_aufgespart(&g.datei, false);
                    }
                }
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn probe_erwarten(
    state: State<'_, AppState>,
    probe: String,
    punkte: f64,
    nr: Option<String>,
) -> Result<(), String> {
    probe_erwarten_von(&state, &probe, punkte, nr.as_deref())
}

#[tauri::command]
async fn probe_korrigieren(
    state: State<'_, AppState>,
    probe: String,
    nr: String,
    punkte: f64,
    fehler: Option<Fehlertyp>,
    notiz: Option<String>,
    vorschlag: Option<String>,
) -> Result<(), String> {
    match vorschlag {
        None => probe_korrigieren_von(&state, &probe, &nr, punkte, fehler, notiz.as_deref()),
        Some(vorschlag) => {
            let probe = parse_id(&probe)?;
            with_vault_text(&state, |v| {
                let pruefung = pruefung_zur_probe(v, probe)?;
                lern_core::korrektur::bestaetigen(
                    v,
                    probe,
                    &pruefung,
                    &nr,
                    punkte,
                    fehler,
                    notiz.as_deref(),
                    &vorschlag,
                )
                .map_err(core_err)
            })
        }
    }
}

// Like the date above, the clock is read here and passed into the core.
#[tauri::command]
async fn probe_uhr(state: State<'_, AppState>, probe: String) -> Result<UhrDaten, String> {
    probe_uhr_am(&state, &probe, Local::now().fixed_offset())
}

#[tauri::command]
async fn probe_auswertung(state: State<'_, AppState>, probe: String) -> Result<Auswertung, String> {
    probe_auswertung_von(&state, &probe)
}

#[tauri::command]
async fn probe_aufgaben(
    state: State<'_, AppState>,
    probe: String,
) -> Result<Vec<Teilaufgabe>, String> {
    probe_aufgaben_von(&state, &probe)
}

#[tauri::command]
async fn probe_liste(state: State<'_, AppState>) -> Result<Vec<ProbeZeile>, String> {
    probe_liste_von(&state)
}

/// What the UI shows after the snapshot before an update (S2).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UpdateSicherung {
    pub tag: String,
    pub pfad: String,
    /// Why the uncommitted changes are not in the bundle, if they could not be saved.
    pub ohne_stand: Option<String>,
}

/// Tags and bundles the open vault into `dest` before the update to `version`.
pub fn update_sichern_nach(
    state: &AppState,
    dest: &Path,
    version: &str,
) -> Result<UpdateSicherung, String> {
    // Not beside a sync, a restore or another backup, see `sicherung::backup_jetzt_in`.
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let vault = aktueller_vault(state)?;
    let snap =
        lern_core::backup::snapshot_vor_update(vault.root(), dest, version).map_err(core_err)?;
    Ok(UpdateSicherung {
        tag: snap.tag,
        pfad: snap.backup.pfad.display().to_string(),
        ohne_stand: snap.backup.ohne_stand,
    })
}

// The bundles go to the app's data folder, never into the vault (the backup refuses that,
// `lern sync` would commit them), next to this vault's daily backups: a copy of the vault
// (live mode) has the same ID, so a shared folder would mix their snapshots in the restore
// list. async: bundling and verifying take a moment.
#[tauri::command]
async fn update_sichern(app: tauri::AppHandle, version: String) -> Result<UpdateSicherung, String> {
    tutor::blockierend(move || {
        let state = app.state::<AppState>();
        let vault = aktueller_vault(&state)?;
        let dest =
            sicherung::auto_ordner(&sicherung::backup_basis(&app)?, &vault, sprache_von(&app))?;
        update_sichern_nach(&state, &dest, &version)
    })
    .await
}

// async for the same reason as `vault_open`: the write must not block the window.
#[tauri::command]
async fn feedback_senden(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    text: String,
    sperrt_lernen: bool,
    kontext: AnsichtKontext,
    anhang: Option<FeedbackAnhang>,
) -> Result<String, String> {
    let version = app.package_info().version.to_string();
    sende_feedback(
        &state,
        &text,
        sperrt_lernen,
        kontext,
        anhang.unwrap_or_default(),
        &version,
    )
}

/// A file dragged into the window as data URL. The native drop only hands the page a path, and
/// its own file access stops at the sandbox. The UI then scales it like a pasted picture.
pub(crate) fn bild_als_data_url(pfad: &Path) -> Result<String, String> {
    use base64::Engine;
    let (art, bytes) = feedback::lies_bilddatei(pfad)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{b64}", art.mime()))
}

/// The check `feedback::speichere` runs later, asked before sending: the learner sees the
/// reason in the dialog, while the picture can still be replaced.
fn bild_pruefen(b64: &str) -> Result<(), String> {
    let bytes = schutz::base64_begrenzt(b64, feedback::ANHANG_MAX_BYTES)?;
    feedback::pruefe_anhang(&bytes).map(|_| ())
}

/// Canonical paths recently dropped onto the native window, so `feedback_bild_lesen` and
/// `dateien_hineinlegen` only read files the user explicitly dropped (or files inside the open
/// vault / Datei-Vaults).
#[derive(Default)]
pub(crate) struct AbwurfPfade(Mutex<std::collections::VecDeque<std::path::PathBuf>>);

impl AbwurfPfade {
    const MAX: usize = 1024;

    pub(crate) fn merken(&self, pfade: &[std::path::PathBuf]) {
        let mut liste = self.0.lock().unwrap_or_else(|e| e.into_inner());
        // Never evict earlier files of the same native bulk drop event.
        let limit = Self::MAX.max(pfade.len());
        for p in pfade {
            if let Ok(echt) = std::fs::canonicalize(p) {
                if let Some(pos) = liste.iter().position(|x| x == &echt) {
                    liste.remove(pos);
                }
                while liste.len() >= limit {
                    liste.pop_front();
                }
                liste.push_back(echt);
            }
        }
    }

    pub(crate) fn enthaelt(&self, echt: &Path) -> bool {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|p| p == echt)
    }
}

pub(crate) fn pfad_im_vault(state: &AppState, echt: &Path) -> bool {
    let Ok(guard) = state.vault.lock() else {
        return false;
    };
    let Some(v) = guard.as_ref() else {
        return false;
    };
    if v.root().canonicalize().is_ok_and(|w| echt.starts_with(&w)) {
        return true;
    }
    lern_core::dateien::vaults(v).is_ok_and(|ds| {
        ds.into_iter().any(|d| {
            d.pfad
                .as_deref()
                .and_then(|p| Path::new(p).canonicalize().ok())
                .is_some_and(|w| echt.starts_with(&w))
        })
    })
}

pub(crate) fn erlaubter_abwurf_pfad(
    state: &AppState,
    abwurf: &AbwurfPfade,
    pfad: &Path,
) -> Result<std::path::PathBuf, String> {
    let sprache = aktuelle_sprache(state);
    let echt = std::fs::canonicalize(pfad)
        .map_err(|_| uebersetze(sprache, "Datei nicht lesbar.".into()))?;
    if !abwurf.enthaelt(&echt) && !pfad_im_vault(state, &echt) {
        return Err(uebersetze(
            sprache,
            "Diese Datei liegt außerhalb der erlaubten Ordner (nur im Vault oder direkt ins Fenster gezogen)."
                .into(),
        ));
    }
    Ok(echt)
}

fn feedback_bild_lesen_erlaubt(
    state: &AppState,
    abwurf: &AbwurfPfade,
    pfad: &Path,
) -> Result<String, String> {
    let echt = erlaubter_abwurf_pfad(state, abwurf, pfad)?;
    bild_als_data_url(&echt)
}

#[tauri::command]
async fn feedback_bild_lesen(
    state: State<'_, AppState>,
    abwurf: State<'_, AbwurfPfade>,
    pfad: String,
) -> Result<String, String> {
    feedback_bild_lesen_erlaubt(&state, &abwurf, Path::new(&pfad))
}

#[tauri::command]
async fn feedback_bild_pruefen(bild: String) -> Result<(), String> {
    bild_pruefen(&bild)
}

/// `Some` only when started with `--sandbox-selbsttest <datei>` (release gate).
struct SelbsttestState(Option<Selbsttest>);

/// The UI asks once at start whether it has to run the sandbox self test.
#[tauri::command]
fn selbsttest_modus(state: State<'_, SelbsttestState>) -> bool {
    state.0.is_some()
}

/// Ends the self test: writes the verdict and exits with the gate's code. Only the first call
/// (UI report or watchdog) counts.
fn selbsttest_beenden(app: &tauri::AppHandle, test: &Selbsttest, nachweis: &Nachweis) {
    let version = app.package_info().version.to_string();
    if let Some(code) = test.abschliessen(nachweis, std::env::consts::OS, &version) {
        std::process::exit(code);
    }
}

/// Judges the evidence from the UI. Without the flag this does nothing, so no page can end
/// a normal session through it.
#[tauri::command]
fn selbsttest_melden(
    app: tauri::AppHandle,
    state: State<'_, SelbsttestState>,
    nachweis: Nachweis,
) -> Result<(), String> {
    let test = state.0.as_ref().ok_or("Kein Selbsttest aktiv.")?;
    selbsttest_beenden(&app, test, &nachweis);
    Ok(())
}

/// Canary of the break-in test: `sonde.js` tries to call it from inside the sandboxed frame.
/// Every call that arrives is recorded and fails the gate. Without the flag it does nothing,
/// so in a normal session it is useless to an applet.
#[tauri::command]
fn selbsttest_kanarie(
    state: State<'_, SelbsttestState>,
    weg: String,
    rahmen: String,
) -> Result<(), String> {
    let test = state.0.as_ref().ok_or("Kein Selbsttest aktiv.")?;
    test.kanarie(selbsttest::KanarienRuf { weg, rahmen });
    Ok(())
}

/// The applets of one subject, to open each without a lesson.
pub fn applets_liste_von(
    state: &AppState,
    fach_id: &str,
) -> Result<Vec<lern_core::applets::AppletZeile>, String> {
    with_vault_text(state, |v| {
        lern_core::applets::applets_liste(v, fach_id)
            .map_err(core_err)?
            .ok_or_else(|| "Dieses Fach gibt es nicht.".to_string())
    })
}

// async: walks lessons, applets and nodes of the vault.
#[tauri::command]
async fn applets_liste(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<lern_core::applets::AppletZeile>, String> {
    applets_liste_von(&state, &fach_id)
}

/// The edit errors a user can run into, in German; the rest stays as the core words it.
fn bearbeiten_err(e: lern_core::Error) -> String {
    let text = e.to_string();
    let bekannt = [
        (
            "read-only in the app",
            "Das kommt aus einem Import und ist in der App schreibgeschützt.",
        ),
        ("title is empty", "Der Name darf nicht leer sein."),
        ("text must be one line", "Das muss in eine Zeile passen."),
        ("must be one line", "Der Name muss in eine Zeile passen."),
        (
            "share their position",
            "Die beiden Themen haben keine eigene Nummer (nr), darum entscheidet der Titel. Die Reihenfolge lässt sich hier nicht ändern.",
        ),
        (
            "please change it by hand",
            "Diese Zeile ist ungewöhnlich geschrieben. Bitte in der Datei selbst ändern.",
        ),
    ];
    bekannt
        .iter()
        .find(|(muster, _)| text.contains(muster))
        .map(|(_, de)| de.to_string())
        .unwrap_or(text)
}

/// Swaps the places of two topics of one chapter (their `knr` and `nr` lines).
pub fn themen_tauschen_von(state: &AppState, a: &str, b: &str) -> Result<(), String> {
    with_vault_text(state, |v| {
        lern_core::bearbeiten::tausche_themen(v, a, b).map_err(bearbeiten_err)
    })
}

/// Renames a chapter of a subject; an empty title removes it ("Kapitel n" again).
pub fn kapitel_titel_setzen_von(
    state: &AppState,
    fach_id: &str,
    kapitel: u32,
    titel: &str,
) -> Result<(), String> {
    with_vault_text(state, |v| {
        lern_core::bearbeiten::setze_kapitel_titel(v, fach_id, kapitel, titel)
            .map_err(bearbeiten_err)
    })
}

#[tauri::command]
async fn themen_tauschen(state: State<'_, AppState>, a: String, b: String) -> Result<(), String> {
    themen_tauschen_von(&state, &a, &b)
}

#[tauri::command]
async fn kapitel_titel_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    kapitel: u32,
    titel: String,
) -> Result<(), String> {
    kapitel_titel_setzen_von(&state, &fach_id, kapitel, &titel)
}

/// Fonts are fetched in CORS mode, and an applet or tafel frame (sandbox, origin `null`) gets the
/// bundled ones only if the answer allows `null`; Tauri sends its app origin there, which WebView2
/// enforces (WebKitGTK does not). Fonts only: a frame still reads no other file of the app.
fn schrift_fuer_rahmen(pfad: &str, kopf: &mut tauri::http::HeaderMap) {
    if [".woff2", ".woff", ".ttf"]
        .iter()
        .any(|e| pfad.ends_with(e))
    {
        kopf.insert(
            tauri::http::header::ACCESS_CONTROL_ALLOW_ORIGIN,
            tauri::http::HeaderValue::from_static("null"),
        );
    }
}

/// Isolated CSP applied ONLY to `/applet/kachel.html` (sandboxed live HTML tile host page, #1918):
/// allows inline scripts and styles inside that opaque-origin iframe without loosening the main
/// window's strict `script-src`, while still blocking network, child frames, workers, and eval.
const KACHEL_CSP: &str = "default-src 'none'; script-src 'self' 'unsafe-inline' tauri://localhost http://tauri.localhost; style-src 'self' 'unsafe-inline' tauri://localhost http://tauri.localhost; img-src data:; font-src 'self' data: tauri://localhost http://tauri.localhost; frame-src 'none'; child-src 'none'; worker-src 'none'; connect-src 'none'";

fn kachel_csp_fuer_rahmen(pfad: &str, kopf: &mut tauri::http::HeaderMap) {
    if pfad == "/applet/kachel.html" {
        kopf.insert(
            tauri::http::header::CONTENT_SECURITY_POLICY,
            tauri::http::HeaderValue::from_static(KACHEL_CSP),
        );
    }
}

/// DT1: keeps the launcher entry of the AppImage in line with the window class, so a pinned old
/// "Lernplattform" icon and the running Brainfog window are one icon in the taskbar. The window
/// class is what GTK takes from the program name, the name of the running binary. Best effort:
/// a failure is no reason not to start.
#[cfg(target_os = "linux")]
fn startsymbol_pflegen() {
    let (Some(abbild), Ok(exe)) = (std::env::var_os("APPIMAGE"), std::env::current_exe()) else {
        return;
    };
    let Some(klasse) = exe.file_name().and_then(|n| n.to_str()) else {
        return;
    };
    let basis = std::env::var_os("XDG_DATA_HOME")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/share"))
        });
    let Some(basis) = basis else { return };
    if let Err(e) = lern_core::startsymbol::aktualisiere(
        &basis.join("applications"),
        Path::new(&abbild),
        klasse,
    ) {
        eprintln!("Starter-Eintrag: {e}");
    }
}

/// 0.6.1 (#488): in the AppImage under KDE Wayland the key field took no key at all (typing,
/// Ctrl+V, Backspace); with `GDK_BACKEND=x11` (XWayland) it works. Only the AppImage, only with
/// XWayland, and never against a backend someone set.
fn gdk_x11_erzwingen(gesetzt: impl Fn(&str) -> bool) -> bool {
    gesetzt("APPIMAGE")
        && gesetzt("WAYLAND_DISPLAY")
        && gesetzt("DISPLAY")
        && !gesetzt("GDK_BACKEND")
}

const FENSTER_FARBE_DATEI: &str = "fenster-farbe.txt";

fn parse_farbe(s: &str) -> Option<tauri::window::Color> {
    let hex = s.trim().strip_prefix('#')?;
    if hex.len() != 6 || !hex.is_ascii() {
        return None;
    }
    let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
    let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
    let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
    Some(tauri::window::Color(r, g, b, 255))
}

fn fenster_farbe_aus(daten: &Path) -> Option<tauri::window::Color> {
    let text = std::fs::read_to_string(daten.join(FENSTER_FARBE_DATEI)).ok()?;
    parse_farbe(&text)
}

fn fenster_farbe_speichern_in(daten: &Path, farbe: &str) -> Result<tauri::window::Color, String> {
    let c = parse_farbe(farbe).ok_or_else(|| "Ungültige Fensterfarbe.".to_string())?;
    lern_core::atomic::write_atomic(&daten.join(FENSTER_FARBE_DATEI), farbe.trim().as_bytes())
        .map_err(|e| e.to_string())?;
    Ok(c)
}

/// Remembers the paper color of the active color scheme so the next window opens in it without flashing.
#[tauri::command]
async fn fenster_farbe(
    app: tauri::AppHandle,
    // Not `WebviewWindow`: that fails while the live web tile shares the window (#3123).
    fenster: tauri::Window,
    farbe: String,
) -> Result<(), String> {
    let daten = sicherung::daten_ordner(&app)?;
    let c =
        tauri::async_runtime::spawn_blocking(move || fenster_farbe_speichern_in(&daten, &farbe))
            .await
            .map_err(|e| e.to_string())??;
    let _ = fenster.set_background_color(Some(c));
    Ok(())
}

#[cfg(any(target_os = "linux", test))]
const WEB_PROCESS_COOLDOWN: std::time::Duration = std::time::Duration::from_secs(10);

#[cfg(any(target_os = "linux", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WebProcessAction {
    Reload,
    ShowErrorPage,
    GiveUp,
}

#[cfg(any(target_os = "linux", test))]
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum ErrorPageState {
    #[default]
    Inactive,
    Pending,
    Shown,
}

#[cfg(any(target_os = "linux", test))]
#[derive(Default)]
struct WebProcessRecovery {
    last_reload: Option<std::time::Instant>,
    error_page: ErrorPageState,
    last_uri: Option<String>,
}

#[cfg(any(target_os = "linux", test))]
impl WebProcessRecovery {
    fn is_reloadable_uri(uri: &str) -> bool {
        (uri.starts_with("tauri://") || uri.starts_with("http://") || uri.starts_with("https://"))
            && !uri.chars().any(char::is_control)
    }

    fn note_uri(&mut self, uri: &str) {
        if Self::is_reloadable_uri(uri) {
            self.last_uri = Some(uri.to_string());
        }
    }

    fn on_load_event(&mut self, started: bool, uri: Option<&str>) {
        let reloadable = uri.is_some_and(Self::is_reloadable_uri);
        if reloadable {
            self.last_uri = uri.map(str::to_string);
        }
        match (started, reloadable, self.error_page) {
            (false, false, ErrorPageState::Pending) => self.error_page = ErrorPageState::Shown,
            (false, true, _) => self.error_page = ErrorPageState::Inactive,
            (true, true, ErrorPageState::Shown) => self.error_page = ErrorPageState::Inactive,
            _ => {}
        }
    }

    fn on_terminated(&mut self, now: std::time::Instant) -> WebProcessAction {
        if self.error_page != ErrorPageState::Inactive {
            return WebProcessAction::GiveUp;
        }
        if self
            .last_reload
            .is_some_and(|last| now.duration_since(last) < WEB_PROCESS_COOLDOWN)
        {
            self.error_page = ErrorPageState::Pending;
            return WebProcessAction::ShowErrorPage;
        }
        self.last_reload = Some(now);
        WebProcessAction::Reload
    }
}

#[cfg(any(target_os = "linux", test))]
fn escape_html_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

#[cfg(any(target_os = "linux", test))]
fn web_process_error_html(reload_uri: Option<&str>) -> String {
    let valid_uri = reload_uri.filter(|u| WebProcessRecovery::is_reloadable_uri(u));
    let action = match valid_uri {
        Some(uri) => format!(
            r#"<a class="btn" href="{}">Neu laden</a><p class="hint">Hilft das nicht, schließe Brainfog und öffne die App neu.</p>"#,
            escape_html_attr(uri),
        ),
        None => r#"<p class="hint">Bitte schließe Brainfog und öffne die App neu.</p>"#.to_string(),
    };
    format!(
        r#"<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Brainfog – Ansicht beendet</title><style>
:root{{color-scheme:light dark;--bg:#f2f3f3;--card:#fff;--ink:#1d2024;--muted:#5d636b;--accent:#2b55a3;--rule:#d3d6d0}}
@media(prefers-color-scheme:dark){{:root{{--bg:#181a1d;--card:#212428;--ink:#e9ecef;--muted:#9aa1aa;--accent:#3b6fd4;--rule:#343940}}}}
*{{box-sizing:border-box}}body{{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}}
main{{max-width:460px;padding:28px;border:1px solid var(--rule);border-radius:12px;background:var(--card)}}
h1{{margin:0 0 10px;font-size:20px}}p{{margin:0 0 16px;color:var(--muted)}}
.btn{{display:inline-block;padding:10px 18px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;font-weight:600}}
.hint{{margin:16px 0 0;font-size:14px}}
</style></head><body><main role="alert"><h1>Ansicht wurde unerwartet beendet</h1><p>Die Darstellung ist mehrfach hintereinander abgestürzt. Deine Dateien im Vault sind nicht betroffen.</p>{action}</main></body></html>"#
    )
}

#[cfg(target_os = "linux")]
fn recover_web_process(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use std::{cell::RefCell, rc::Rc, time::Instant};
    use webkit2gtk::{glib, LoadEvent, WebViewExt};

    #[cfg(feature = "sprache")]
    let app = window.app_handle().clone();
    window.with_webview(move |platform| {
        let webview = platform.inner();
        let recovery = Rc::new(RefCell::new(WebProcessRecovery::default()));
        if let Some(uri) = webview.uri() {
            recovery.borrow_mut().note_uri(uri.as_str());
        }
        let load_recovery = Rc::clone(&recovery);
        webview.connect_load_changed(move |view, event| {
            let started = match event {
                LoadEvent::Started => true,
                LoadEvent::Committed => false,
                _ => return,
            };
            let uri = view.uri();
            load_recovery
                .borrow_mut()
                .on_load_event(started, uri.as_deref());
        });
        webview.connect_web_process_terminated(move |view, reason| {
            eprintln!("WebKitWebProcess beendet: {reason:?}");
            // The renderer's IPC channel is gone, so its live session must stop here.
            #[cfg(feature = "sprache")]
            live::stop_session(&app.state::<live::LiveState>());
            let mut state = recovery.borrow_mut();
            if let Some(uri) = view.uri() {
                state.note_uri(uri.as_str());
            }
            let action = state.on_terminated(Instant::now());
            let reload_uri = state.last_uri.clone();
            drop(state);
            match action {
                WebProcessAction::Reload => {
                    let view = view.clone();
                    // Let WebKit finish handling the termination before it starts a new process.
                    glib::idle_add_local_once(move || view.reload());
                }
                WebProcessAction::ShowErrorPage => {
                    eprintln!(
                        "WebKitWebProcess erneut beendet: zeige Fehlerseite statt leerem Fenster"
                    );
                    let html = web_process_error_html(reload_uri.as_deref());
                    let view = view.clone();
                    glib::idle_add_local_once(move || view.load_html(&html, None));
                }
                WebProcessAction::GiveUp => {
                    eprintln!(
                        "WebKitWebProcess auf der Fehlerseite beendet: automatische Wiederherstellung gestoppt"
                    );
                }
            }
        });
    })
}

/// The app's commands answer the main and camera windows; detached live-view windows may only
/// touch the live-view session commands (WS2), the Glasbox window only its three (GB-03). Tauri checks app commands against the capabilities
/// only when the app ships its own ACL manifest, which this one does not, so any other local
/// webview (applets in a webview of their own) is rejected here.
fn nur_hauptfenster<R: tauri::Runtime>(
    befehle: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let cmd = invoke.message.command().to_string();
        if !darf_befehl(invoke.message.webview_ref().label(), &cmd) {
            inspektor::aufzeichnen_dispatch(&cmd, false, false);
            let sprache = sprache_von(invoke.message.webview_ref().app_handle());
            let text = uebersetze(sprache, "Befehle nur aus dem Hauptfenster.".into());
            invoke.resolver.reject(text);
            return true;
        }
        let behandelt = befehle(invoke);
        inspektor::aufzeichnen_dispatch(&cmd, true, behandelt);
        behandelt
    }
}

fn darf_befehl(label: &str, befehl: &str) -> bool {
    match label {
        "main" => true,
        // The address of an own model server comes from the settings of the main window only.
        "kamera" => {
            !befehl.starts_with("mini_browser_")
                && !matches!(
                    befehl,
                    "verbindung_server_pruefen" | "verbindungen_speichern"
                )
        }
        "liveblick" | "schreibblatt" => matches!(
            befehl,
            "liveblick_quellen"
                | "liveblick_starten"
                | "liveblick_stoppen"
                | "liveblick_status"
                | "liveblick_pause"
                | "liveblick_frame"
                | "liveblick_schauen"
        ),
        // Read-only (GB-03): the live stream, the raw bytes of a turn, and "open the feedback dialog".
        inspektor::glassbox::LABEL => matches!(
            befehl,
            "inspektor_glassbox_abonnieren"
                | "inspektor_glasbox_blob"
                | "inspektor_glassbox_feedback"
        ),
        _ => false,
    }
}

/// Feasibility probe WS2 (release gate): a hidden webview without capability tries an app and
/// a plugin command. It cannot report over IPC (that is the point), so it navigates to
/// `http://probe.invalid/?bericht=…`; this handler keeps the report and stops the navigation.
fn webview_probe(app: &tauri::AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    tauri::WebviewWindowBuilder::new(
        app,
        selbsttest::PROBE_LABEL,
        tauri::WebviewUrl::App("applet/webview-probe.html".into()),
    )
    .visible(false)
    .on_navigation(move |url| {
        if url.host_str() != Some("probe.invalid") {
            return true;
        }
        let bericht = url
            .query_pairs()
            .find(|(k, _)| k == "bericht")
            .and_then(|(_, v)| serde_json::from_str::<selbsttest::WebviewBericht>(&v).ok());
        if let (Some(b), Some(test)) = (bericht, handle.state::<SelbsttestState>().0.as_ref()) {
            test.webview_bericht(b);
        }
        false
    })
    .build()?;
    Ok(())
}

/// Stack size for Tokio worker and blocking threads: Windows defaults to 1–2 MB, which large
/// async/IPC futures or nested parsing can overflow natively without hitting `panics.log` (#2627).
pub(crate) const TOKIO_STACK_BYTES: usize = 16 * 1024 * 1024;

pub(crate) fn baue_tokio_runtime() -> std::io::Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .thread_stack_size(TOKIO_STACK_BYTES)
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    panic_log::installieren();
    // Before Tauri initializes its default runtime: keep `_tokio_runtime` alive for all of `run()`.
    let _tokio_runtime = match baue_tokio_runtime() {
        Ok(rt) => {
            tauri::async_runtime::set(rt.handle().clone());
            Some(rt)
        }
        Err(e) => {
            eprintln!("Tokio-Runtime mit 16-MB-Stack fehlgeschlagen: {e}");
            None
        }
    };
    // Before any thread and before GTK starts: GDK reads it once at startup.
    // shortcut: children (browser via the opener) inherit it too, drop it once Wayland input works.
    if gdk_x11_erzwingen(|n| std::env::var_os(n).is_some()) {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    let selbsttest = match selbsttest::ziel_aus_args(std::env::args_os()) {
        Ok(ziel) => ziel.map(Selbsttest::new),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(selbsttest::EXIT_KEIN_NACHWEIS);
        }
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState::default())
        .manage(absturz::AbsturzState::default())
        .manage(tutor::TutorState::default())
        .manage(tutor::AusgabenWacheState::default())
        .manage(bauen::BauState::default())
        .manage(sprache::SpracheState::default())
        .manage(vorlesung_aufnahme::VorlesungState::default())
        .manage(vorlesung_text::TextState::default())
        .manage(podcast::PodcastState::default())
        .manage(kamera::KameraState::default())
        .manage(live::LiveState::default())
        .manage(SelbsttestState(selbsttest))
        .manage(sicherung::AutoSync::default())
        .manage(buehne::BuehneState::default())
        .manage(datei_edit::DateiEditState::default())
        .manage(brett::BrettState::default())
        .manage(schreiben::SchreibState::default())
        .manage(AbwurfPfade::default())
        .manage(mini_browser::MiniBrowserState::default())
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if let tauri::WindowEvent::Moved(_) = event {
                mini_browser::fenster_bewegt(window);
            }
            if let tauri::WindowEvent::Destroyed = event {
                inspektor::glassbox::fenster_zerstoert(window.app_handle(), window.label());
            }
        })
        // With Tauri's `unstable` feature a drop reaches the webview, no longer the window.
        .on_webview_event(|webview, event| {
            if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                webview.state::<AbwurfPfade>().merken(paths);
            }
        })
        .setup(|app| {
            // Before the window: a start that crashes from here on counts (#1316).
            inspektor::verbinde_app(app.handle().clone());
            update::sicherer_start(app.handle());
            vorlesung_aufnahme::beim_start(app.handle());
            // The window is created here, not by tauri.conf.json ("create": false), because only
            // a builder can change responses (schrift_fuer_rahmen) and apply the remembered scheme.
            let mut fenster = tauri::WebviewWindowBuilder::from_config(
                app.handle(),
                &app.config().app.windows[0],
            )?;
            if let Some(farbe) = sicherung::daten_ordner(app.handle())
                .ok()
                .and_then(|d| fenster_farbe_aus(&d))
            {
                fenster = fenster.background_color(farbe);
            }
            let _window = fenster
                .on_page_load(|fenster, laden| {
                    if laden.event() == tauri::webview::PageLoadEvent::Started {
                        mini_browser::app_laedt(fenster.app_handle());
                    }
                })
                .on_web_resource_request(|anfrage, antwort| {
                    let pfad = anfrage.uri().path();
                    schrift_fuer_rahmen(pfad, antwort.headers_mut());
                    kachel_csp_fuer_rahmen(pfad, antwort.headers_mut());
                })
                .build()?;
            #[cfg(target_os = "linux")]
            recover_web_process(&_window)?;
            #[cfg(target_os = "linux")]
            kamera::berechtigung_einrichten(&_window)?;
            #[cfg(feature = "sprache")]
            geraete::starte_ausgabe_waechter(app.handle().clone());
            liveblick::kuerzel_einrichten(app.handle());
            verbindungen::modelle_beim_start(app.handle());
            #[cfg(target_os = "linux")]
            startsymbol_pflegen();
            // A test build opens the vault it is started with (scripts/testbuild-starten.sh), so it
            // never falls back to the vault the installed app remembered. Opened like a webview
            // reload finds it, with the stage watch but without backup and sync: a test vault has
            // nowhere to sync to.
            if let Some(pfad) = std::env::var_os("LERN_VAULT") {
                if let Err(e) = open_start_vault(app.handle(), Path::new(&pfad)) {
                    eprintln!("LERN_VAULT {}: {e}", Path::new(&pfad).display());
                }
            }
            if app.state::<SelbsttestState>().0.is_some() {
                webview_probe(app.handle())?;
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(selbsttest::WACHHUND);
                    let state = handle.state::<SelbsttestState>();
                    if let Some(test) = state.0.as_ref() {
                        let nachweis = selbsttest::kein_nachweis(selbsttest::WACHHUND);
                        selbsttest_beenden(&handle, test, &nachweis);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(nur_hauptfenster(tauri::generate_handler![
            app_sprache_setzen,
            vault_open,
            absturz::absturz_befund,
            absturz::absturz_quittieren,
            absturz::absturz_geplanter_neustart,
            fenster_farbe,
            buehne::buehne_zustand,
            buehne::buehne_heute,
            buehne::buehne_bild,
            buehne::buehne_link_oeffnen,
            buehne::tafel_quelle,
            buehne::tafel_vorlagen,
            buehne::tafel_vorlage_zeigen,
            buehne::anschauen,
            buehne::anschauen_zeigen,
            buehne::ablage_befehl,
            datei_edit::datei_edit_undo,
            datei_edit::datei_edit_undo_verwerfen,
            datei_edit::datei_edit_offener_undo,
            ab_training::ab_varianten_erzeugen,
            ab_training::decision_router_waehlen,
            ab_training::ab_persoenlich_laden,
            ab_training::ab_persoenlich_speichern,
            ab_training::g2_kalibrierung_laden,
            ab_training::g2_kalibrierung_speichern,
            ab_training::g2_vorlage_laden,
            ab_training::g2_vorlage_speichern,
            ab_training::physik_benchmark_laden,
            ab_training::physik_benchmark_laufen,
            pruefstand::didaktik_pruefstand_laufen,
            abschliessen::brett_aufraeumen,
            abschliessen::handschrift_erkennen,
            abschliessen::brett_alte_anordnung,
            abschliessen::brett_mindmap,
            abschliessen::abschluss_vorschlag,
            abschliessen::abschluss_feynman_offen,
            abschliessen::abschluss_entscheiden,
            abschliessen::loesung_speichern,
            abschliessen::loesung_pdf_speichern,
            brett::bretter_liste,
            brett::vergessen_anzahl,
            brett::brett_lesen,
            bretter::brett_assembler_abgleich,
            brett::brett_anlegen,
            brett::brett_anhaengen,
            brett::brett_karte_anlegen,
            brett::brett_marke,
            brett::brett_tonstelle,
            brett::brett_wache,
            brett::brett_kachel_datei,
            brett::brett_dateien,
            brett::web_kachel_laden,
            brett::web_bild_ablegen,
            mini_browser::mini_browser_oeffnen,
            mini_browser::mini_browser_lage,
            mini_browser::mini_browser_laden,
            mini_browser::mini_browser_springe,
            mini_browser::mini_browser_schritt,
            mini_browser::mini_browser_stand,
            mini_browser::mini_browser_schliessen,
            brett::brett_notiz_schreiben,
            brett::brett_ausschnitt_pdf,
            brett::brett_bild_ablegen,
            brett::brett_lektion,
            brett::loesungsblatt_lesen,
            brett::loesungsblatt_pdf_speichern,
            schreibblatt::schreibblatt_lesen,
            schreibblatt::schreibblatt_speichern,
            brett::loesungsblatt_aufdecken,
            brett::loesungsblatt_naechste_stufe,
            brett::uebung_skriptum_spalte,
            brett::loesungsblatt_notiz,
            brett::loesungsblatt_notiz_aendern,
            brett::wb_protokoll,
            brett::wb_zuege,
            brett::wb_feedback_knopf,
            brett::wb_ueberarbeitung,
            brett::wb_ab_kachel,
            brett::wb_ab_punkt,
            brett::wb_weg_befehl,
            brett::vorlesung_heute,
            brett::whiteboards_liste,
            brett::begleit_brett,
            brett::quelle_ort,
            brett::datei_neu_zuordnen,
            brett::whiteboard_umbenennen,
            einsortieren::whiteboard_einsortieren,
            brett::wb_verlauf,
            vault_info,
            geraet_setzen,
            heute_laden,
            checkout_speichern,
            abend_vorschau,
            abend_abschliessen,
            checkin_vorschau,
            checkin_abschliessen,
            checkout_vorschau,
            checkout_abschliessen,
            fristen_laden,
            punkt_abhaken,
            tag_ziel,
            woche_stand,
            heute_weiter,
            plan_seite::plan_seite,
            plan_seite::aufgaben_suchen,
            plan_seite::plan_aenderungen,
            plan_seite::plan_hinweis_snooze,
            plan_seite::plan_wizard_tutor_fragen,
            plan_seite::plan_vorschlag_entscheiden,
            plan_seite::plan_rest_vorschlagen,
            plan_seite::plan_punkt_aendern,
            plan_seite::plan_punkt_einfuegen,
            plan_seite::plan_punkt_notiz_lesen,
            plan_seite::plan_punkt_notiz_schreiben,
            plan_seite::plan_punkt_notiz_leeren,
            plan_seite::plan_woche_status_setzen,
            plan_seite::plan_woche_notiz_lesen,
            plan_seite::plan_woche_notiz_schreiben,
            todos::todo_anlegen,
            todos::todo_abhaken,
            zuruecksetzen::zuruecksetzen_vorschau,
            zuruecksetzen::zuruecksetzen_ausfuehren,
            zuruecksetzen::zuruecksetzen_aufheben,
            zuruecksetzen::zuruecksetzen_liste,
            zuruecksetzen::zuruecksetzen_vorschlaege,
            zuruecksetzen::zuruecksetzen_vorschlag_lassen,
            tagesgrenze::tagesgrenze_lesen,
            tagesgrenze::tagesgrenze_setzen,
            tagesgrenze::lernzeit_heute,
            tagesgrenze::karten_grenzen_lesen,
            tagesgrenze::karten_grenzen_setzen,
            tagesgrenze::pomodoro_lesen,
            tagesgrenze::pausen_erfolg,
            tagesgrenze::pomodoro_setzen,
            tagesgrenze::lernpause_merken,
            cortex::cortex_themen,
            cortex::wichtigkeit_setzen,
            cortex::themen_bloecke,
            cortex::fach_farbe_setzen,
            cortex::fach_pause_setzen,
            cortex::quellen_rang,
            cortex::quellen_rang_setzen,
            cortex::skript_cache_status,
            cortex::skript_cache_lesen,
            cortex::skript_notations_delta_setzen,
            cortex::skript_vorverarbeiten,
            cortex::kapitel_graph_lesen,
            cortex::sitzung_steckbrief_lesen,
            lektionen_archiv::lektionen_archiv_liste,
            lektionen_archiv::lektionen_archivieren,
            cortex::behaltensraten_lesen,
            cortex::behaltensraten_setzen,
            cortex::grenze_je_tag_lesen,
            cortex::grenze_tag_setzen,
            aussen::heute_lage,
            aussen::aussen_stand,
            aussen::aussen_aktualisieren,
            aussen::aussen_einstellung,
            aussen::wetter_ort_setzen,
            aussen::kalender_setzen,
            nachrichten::nachrichten_stand,
            nachrichten::nachrichten_aktualisieren,
            nachrichten::nachrichten_an_setzen,
            nachrichten::nachrichten_angebot_weg,
            nachrichten::nachrichten_thema_setzen,
            nachrichten::nachrichten_quelle_hinzufuegen,
            nachrichten::nachrichten_quelle_entfernen,
            nachrichten::nachricht_oeffnen,
            rss::rss_stand,
            rss::rss_aktualisieren,
            rss::rss_abonnieren,
            rss::rss_abbestellen,
            rss::rss_artikel,
            rss::rss_gelesen_setzen,
            rss::rss_volltext,
            rss::rss_uebernehmen,
            neu::neu_abgehakt,
            neu::neu_abhaken,
            bruecke::mcp_status,
            bruecke::mcp_schreiben_setzen,
            einblick::einblick_stand,
            einblick::messung_schreiben,
            inspektor::inspektor_trace_lesen,
            inspektor::inspektor_trace_leeren,
            inspektor::inspektor_db_speicher,
            inspektor::inspektor_feedback_paket,
            inspektor::inspektor_glasbox_lesen,
            inspektor::inspektor_glasbox_blob,
            inspektor::inspektor_glasbox_leeren,
            inspektor::glassbox::inspektor_glassbox_oeffnen,
            inspektor::glassbox::inspektor_glassbox_abonnieren,
            inspektor::glassbox::inspektor_glassbox_feedback,
            lektionen,
            lektion_start,
            tiefe_vorschlag,
            lektion_aktion,
            lektion_stand,
            lektion_voraussetzungen,
            applet_quelle,
            faecher_uebersicht,
            faecher_bereit,
            heute_woche,
            wirkungen,
            altpruefungen,
            unberuehrt_setzen,
            ausschnitt_setzen,
            pruefungsdatum_setzen,
            titel_setzen,
            notiz::notiz_lesen,
            notiz::notiz_schreiben,
            probe_starten,
            probe_pausieren,
            probe_weiter,
            probe_abgeben,
            probe_erwarten,
            probe_korrigieren,
            probe_uhr,
            probe_auswertung,
            probe_liste,
            feedback_senden,
            feedback_bild_lesen,
            feedback_bild_pruefen,
            update_sichern,
            sicherung::backup_status,
            sicherung::backup_jetzt,
            sicherung::sync_status,
            sicherung::sync_jetzt,
            sicherung::auto_sync_stand,
            sicherung::auto_sync_an,
            sicherung::auto_sync_setzen,
            sync_v2::sync_v2_konfig_lesen,
            sync_v2::sync_v2_konfig_speichern,
            sync_v2::sync_v2_verbindung_testen,
            sync_v2::sync_v2_abgleichen,
            sync_v2::sync_v2_schluessel_erstellen,
            sync_v2::sync_v2_konflikt_loesen,
            selbsttest_modus,
            selbsttest_melden,
            selbsttest_kanarie,
            tutor::tutor_stand,
            tutor::tutor_frage,
            tutor::tutor_key_da,
            tutor::tutor_key_setzen,
            tutor::tutor_key_entfernen,
            tutor::gefuehrt_gehirnbild,
            tutor::quelle_text_ablegen,
            tutor::api_verbrauch,
            tutor::tutor_budget,
            tutor::tutor_budget_setzen,
            tutor::tutor_redemenge,
            tutor::tutor_redemenge_setzen,
            tutor::tutor_internet_einstellungen,
            tutor::tutor_internet_einstellungen_setzen,
            tutor::tutor_zeitraum_start_setzen,
            tutor::tutor_budget_verbindung_setzen,
            tutor_frei::tutor_frei_stand,
            tutor_frei::tutor_frei_frage,
            tutor_frei::tutor_frei_leeren,
            tutor_frei::tutor_frei_oeffnen,
            tutor_frei::tutor_frei_loeschen,
            tutor_frei::whiteboard_anlegen,
            tutor_frei::whiteboard_oeffnen,
            tutor_frei::whiteboard_loeschen,
            tutor_frei::tutor_vorhaben_ausfuehren,
            tutor_frei::tutor_vorhaben_verwerfen,
            tutor_frei::tutor_blatt_lesen,
            tutor_frei::tutor_blatt_eintragen,
            tutor_lektion::tutor_lektion_start,
            tutor_lektion::tutor_lektion_gliederung,
            tutor_lektion::tutor_lektion_gliederung_erkennen,
            tutor_lektion::tutor_lektion_vorbereiten,
            tutor_lektion::tutor_hintergrund_ansage,
            tutor_lektion::tutor_frei_vorbereiten,
            tutor_lektion::tutor_lektion_go,
            tutor_lektion::tutor_lektion_weiter,
            tutor_lektion::tutor_lektion_stand,
            tutor_lektion::tutor_lektion_abschnitt,
            erklaer::erklaer_proben_offen,
            erklaer::erklaer_stand,
            erklaer::erklaer_abschnitte,
            tutor_lektion::tutor_lektion_im_chat,
            tutor_lektion::tutor_plan_frei,
            zettel::zettel_stand,
            zettel::zettel_antworten,
            zettel::zettel_tippen,
            zettel::zettel_vorwissen_ueberspringen,
            zettel::zettel_schliessen,
            tutor_uebung::tutor_uebung_vorbereiten,
            tutor_uebung::tutor_uebung_abbrechen,
            tutor_lektion::tutor_vorbereitung_stand,
            tutor_lektion::tutor_messen_fragen,
            tutor_lektion::tutor_messen_abgeben,
            tutor_lektion::tutor_messen_feynman_pruefen,
            tutor_lektion::tutor_messen_feynman_abgeben,
            tutor_lektion::tutor_vorbereitungen,
            tutor_lektion::tutor_vorbereitung_weg,
            tutor_lektion::tutor_halt_beginne,
            tutor_lektion::tutor_halt_ende,
            tutor_lektion::tutor_halt_weg,
            tutor_lektion::tutor_halt_offen,
            tutor_uebung::tutor_uebung_go,
            tutor_uebung::tutor_uebung_theorie_abschnitt,
            tutor_uebung::tutor_uebung_hilfe,
            tutor_uebung::tutor_uebung_hilfe_waehlen,
            tutor_uebung::tutor_uebung_zeitdruck,
            tutor_uebung::tutor_uebung_erklaeren,
            tutor_uebung::tutor_uebung_erklaeren_ueberspringen,
            tutor_uebung::tutor_uebung_theorie,
            tutor_uebung::tutor_uebung_zeile,
            tutor_uebung::tutor_uebung_ansatz,
            tutor_uebung::tutor_uebung_ueberspringen,
            tutor_uebung::tutor_uebung_selbst,
            tutor_uebung::tutor_uebung_von_vorn,
            tutor_uebung::tutor_uebung_im_chat,
            verbindungen::verbindungen_lesen,
            verbindungen::verbindungen_speichern,
            verbindungen::verbindung_key_setzen,
            verbindungen::verbindung_key_entfernen,
            verbindungen::verbindungen_neu_anlegen,
            verbindungen::verbindung_testen,
            verbindungen::verbindung_key_testen,
            verbindungen::verbindung_server_pruefen,
            verbindungen::modelle_aktualisieren,
            verbindungen::tutor_frei_wahl,
            verbindungen::tutor_frei_waehlen,
            verbindungen::tutor_vorbereiten_waehlen,
            verbindungen::chatgpt_anmelden,
            verbindungen::chatgpt_abmelden,
            verbindungen::chatgpt_stand,
            tutor_frei::tutor_frei_abbrechen,
            bauen::bau_abbrechen,
            bauen::bau_offen,
            tutor::korrektur_key_da,
            tutor::korrektur_stand,
            tutor::korrektur_vorschlag_holen,
            tutor::korrektur_vorschlaege,
            applets_liste,
            anhang_bild,
            notiz::notiz_laden,
            notizen::notizen_liste,
            schreiben::schreiben_zaehlen,
            schreiben::schreiben_marken,
            schreiben::schreiben_sprung,
            schreiben::schreiben_ki,
            schreiben::schreiben_ueberdenken,
            schreiben::schreiben_ueberdacht_logge,
            schreiben::schreiben_anschluss,
            schreiben::schreiben_eigene_woerter,
            schreiben::schreiben_eigenes_wort,
            schreiben_auftrag::schreiben_auftrag,
            schreiben_auftrag::schreiben_auftrag_speichern,
            schreiben_auftrag::schreiben_auftrag_uebernehmen,
            schreiben_auftrag::schreiben_auftrag_texte,
            schreiben_auftrag::schreiben_ueben,
            schreiben_auftrag::schreiben_fehler,
            schreiben_auftrag::schreiben_geuebt,
            schreiben_auftrag::schreiben_wort_vorschlag,
            schreiben_auftrag::schreiben_schnell_an,
            schreiben_auftrag::schreiben_punkte_vorschlagen,
            notizen::notiz_seite_lesen,
            notizen::notiz_seite_anlegen,
            notizen::notiz_seite_speichern,
            notizen::notiz_titel_setzen,
            notizen::notiz_zuordnen,
            notizen::notiz_loeschen,
            notizen::notiz_wiederherstellen,
            notizen::verweis_ziele,
            notizen::notiz_rueckverweise,
            notizen::notiz_verschieben,
            notizen::notiz_verschieben_zurueck,
            notizen::ordner_anlegen,
            notizen::ordner_umbenennen,
            notizen::ordner_fach_setzen,
            notizen::ordner_fuer_fach,
            notizen::ordner_als_bereich,
            notizen::ordner_bereich_zurueck,
            notiz_vorschlaege::notiz_vorschlaege,
            notiz_vorschlaege::notiz_vorschlag_kommentieren,
            notiz_vorschlaege::notiz_vorschlaege_annehmen,
            notiz_vorschlaege::notiz_vorschlag_ablehnen,
            notiz_vorschlaege::notiz_vorschlag_zuruecknehmen,
            notiz_vorschlaege::notiz_vorschlag_antworten,
            sprache::sprache_stand,
            sprache::sprache_modell_waehlen,
            sprache::sprache_start,
            sprache::sprache_stopp,
            sprache::sprache_abbruch,
            vorlesung_aufnahme::vorlesung_aufnahme_start,
            vorlesung_aufnahme::vorlesung_pc_ton_stand,
            vorlesung_aufnahme::vorlesung_aufnahme_stand,
            vorlesung_aufnahme::vorlesung_aufnahme_pause,
            vorlesung_aufnahme::vorlesung_aufnahme_stopp,
            vorlesung_aufnahme::vorlesung_angefangene,
            vorlesung_aufnahme::vorlesung_retten,
            vorlesung_text::vorlesung_aus_datei,
            vorlesung_aufnahme::vorlesung_marker_setzen,
            vorlesung_aufnahme::vorlesung_marker_laufend,
            vorlesung_aufnahme::vorlesung_vorschlag,
            vorlesung_ansicht::vorlesungen_liste,
            vorlesung_ansicht::vorlesung_ansicht,
            vorlesung_ansicht::vorlesung_suche,
            vorlesung_ansicht::vorlesung_loeschen,
            vorlesung_ansicht::vorlesung_ton_loeschen,
            vorlesung_ansicht::vorlesung_stelle,
            vorlesung_ansicht::vorlesung_marker_an_stelle,
            vorlesung_ansicht::vorlesung_gliedern,
            vorlesung_text::vorlesung_text_start,
            vorlesung_text::vorlesung_text_stand,
            vorlesung_text::vorlesung_text_abbrechen,
            vorlesung_text::vorlesung_text_quittieren,
            vorlesung_text::vorlesung_text_offen,
            vorlesung_text::vorlesung_scribe_preis,
            podcast::podcast_folgen_liste,
            podcast::podcast_folge_laden,
            podcast::podcast_quellen_liste,
            podcast::podcast_skript_entwurf,
            podcast::podcast_vorschau_berechnen,
            podcast::podcast_audio_starten,
            podcast::podcast_job_stand,
            podcast::podcast_job_abbrechen,
            podcast::podcast_fortschritt_speichern,
            podcast::podcast_lesezeichen_hinzufuegen,
            podcast::podcast_lesezeichen_loeschen,
            podcast::podcast_audio_pfad,
            podcast::podcast_exportieren,
            podcast::podcast_loeschen,
            sprache::sprachfeedback_start,
            sprache::sprachfeedback_schnitt,
            sprache::sprachfeedback_stopp,
            sprache::sprachfeedback_abbruch,
            sprache::sprache_modell_laden,
            sprache::sprache_modell_abbruch,
            sprache::sprache_modell_loeschen,
            sprache::gedanke_sammeln,
            sprache::stimme_kosten,
            sprache::stimme_grenze_setzen,
            geraete::geraete_liste,
            geraete::geraete_waehlen,
            geraete::geraete_testton,
            geraete::geraete_pegel_start,
            geraete::geraete_pegel,
            geraete::geraete_pegel_stopp,
            geraete::mikrofon_pegel,
            live::live_start,
            live::gemini_live_start,
            live::live_stopp,
            live::stimme_sprich,
            live::stimme_still,
            live::tempo_setze,
            live::stimme_pause,
            live::stimme_vorbereiten,
            live::stimme_vorladen,
            lesespur::geschaetzte_dauer_ms,
            lesespur::lesespur_berechnen,
            formel::formel_teilstuecke,
            live::stimmen_liste,
            meine_feedbacks::feedback_liste,
            meine_feedbacks::feedback_bilder_sync_an,
            meine_feedbacks::feedback_bilder_sync_setzen,
            feedback_thread::feedback_threads_laden,
            feedback_thread::feedback_thread_laden,
            feedback_thread::feedback_thread_screenshot,
            feedback_thread::feedback_badge_stand,
            feedback_thread::feedback_thread_antworten,
            feedback_thread::feedback_queue_flushen,
            feedback_thread::feedback_queue_stand,
            feedback_thread::feedback_auto_kontext_bauen,
            dateien::dateien_vaults,
            dateien::dateien_cortexe,
            dateien::dateien_einrichten,
            dateien::dateien_entfernen,
            dateien::dateien_ordner,
            dateien::dateien_schalter_setzen,
            dateien::dateien_einlesen,
            dateien::dateien_drive_befehl,
            dateien::dateien_drive_befehl_setzen,
            dateien::dateien_baum,
            dateien::dateien_lesen,
            dateien::dateien_meta,
            dateien::dateien_pdf_schreiben,
            dateien::dateien_pdf_notizen,
            dateien::dateien_pdf_notiz_setzen,
            dateien::dateien_pdf_notiz_bearbeiten,
            dateien::dateien_pdf_notiz_loeschen,
            dateien::dateien_text_lesen,
            dateien::dateien_lektion,
            dateien::dateien_text_schreiben,
            dateien::dateien_notiz_anlegen,
            dateien::dateien_ordner_anlegen,
            dateien::dateien_geoeffnet,
            dateien::dateien_extern_oeffnen,
            dateien::dateien_im_ordner_anzeigen,
            dateien::dateien_abgleichen,
            dateien::dateien_herunterladen,
            dateien::dateien_vorschlaege,
            dateien::dateien_vorschlag_uebernehmen,
            dateien::dateien_einordnen,
            dateien::dateien_alle_zustimmen,
            dateien::dateien_verschieben,
            dateien::dateien_hineinlegen,
            dateien::dateien_verweis,
            dateien::dateien_rueckverweise,
            dateien::dateien_schalter,
            dateien::cortex_lage,
            dateien::cortex_durchsehen,
            dateien::cortex_einrichten,
            dateien::cortex_hauptskriptum_setzen,
            dateien::cortex_entfernen,
            dateien::cortex_auffrischen,
            dateien::cortex_lernregeln,
            dateien::cortex_lernregel_speichern,
            dateien::cortex_lernregel_entfernen,
            didaktik_feedback::didaktik_diagnose_speichern,
            didaktik_feedback::didaktik_diagnose_freitext_setzen,
            didaktik_feedback::didaktik_regel_uebernehmen,
            didaktik_feedback::didaktik_abschluss_speichern,
            dateien::tutor_brain_uebersicht,
            dateien::tutor_brain_erfahrung_zurueck,
            dateien::tutor_brain_bereich_leeren,
            dateien::dateien_einordnen_vorschlagen,
            dateien::dateien_einordnen_bestaetigen,
            sortieren::sortieren_plan_lesen,
            sortieren::sortieren_plan_verwerfen,
            sortieren::sortieren_plan_erstellen,
            sortieren::sortieren_anwenden,
            sortieren::sortieren_rueckgaengig,
            sortieren::sortieren_regeln_laden,
            sortieren::sortieren_regel_speichern,
            sortieren::sortieren_regel_loeschen,
            ideen::ideen_liste,
            ideen::idee_setzen,
            baustand::baustand_laden,
            einstufung::einstufung_fragen,
            einstufung::einstufung_eingabe_pruefen,
            einstufung::einstufung_auswerten,
            update::update_start,
            update::update_befund_quittieren,
            update::backups_liste,
            update::backup_wiederherstellen,
            update::zurueck_zu,
            update::update_kanal,
            update::start_ok,
            update::rueckfall_quittieren,
            probe_aufgaben,
            themen_tauschen,
            kapitel_titel_setzen,
            pruefungsbereich::pdf_stand,
            pruefungsbereich::pdf_lesen,
            pruefungsbereich::pdf_meta,
            pruefungsbereich::pdf_schreiben,
            pruefungsbereich::pdf_notizen,
            pruefungsbereich::pdf_notiz_setzen,
            pruefungsbereich::pdf_notiz_bearbeiten,
            pruefungsbereich::pdf_notiz_loeschen,
            pruefungsbereich::pdf_ordner_hinzufuegen,
            pruefungsbereich::pdf_ordner_liste,
            pruefungsbereich::pdf_ordner_entfernen,
            pruefungsbereich::pdf_text_offen,
            pruefungsbereich::pdf_text_ablegen,
            pruefungsbereich::pruefer_setzen,
            pruefungsbereich::hilfsmittel_setzen,
            pruefungsbereich::termine_setzen,
            pruefungsbereich::thema_anlegen,
            pruefungsbereich::thema_verschieben,
            tutor::gefuehrt_stand,
            tutor::gefuehrt_suche,
            tutor::gefuehrt_start,
            tutor::gefuehrt_laden,
            tutor::gefuehrt_aktion,
            tutor::gefuehrt_zug,
            tutor::ki_probe_stand,
            tutor::ki_probe_erzeugen,
            pruefungsbereich::pruefbereich,
            pruefungsbereich::ki_probe_bestaetigen,
            pruefungsbereich::mini_starten,
            pruefungsbereich::mini_antworten,
            pruefungsbereich::mini_beenden,
            steuerung::steuerung_lage,
            steuerung::uebungen_wiederholen,
            steuerung::steuerung_probe,
            steuerung::stunde_start,
            kette::steuerung_kette,
            kette::steuerung_pruefungsmix,
            kette::karte_schlecht,
            kette::kette_themen,
            kette::tutor_kette,
            kette::kette_urteil,
            kette::kette_beurteilt,
            nachuebung::nachuebung_liste,
            nachuebung::tutor_nachuebung,
            gehirn::gehirn_ansicht,
            gehirn::gehirn_verlauf,
            gehirn::gehirn_chronik,
            gehirn::gehirn_schritt_oeffnen,
            gehirn::gehirn_quelle_oeffnen,
            gehirn::gehirn_thema_aendern,
            wiederholen::wiederholen_heute,
            wiederholen::wiederholen_starten,
            wiederholen::karte_bewerten,
            wiederholen::karte_mc_bewerten,
            wiederholen::karte_eintippen,
            wiederholen::karte_eintippen_korrigieren,
            wiederholen::karten_stimme_naechste,
            wiederholen::karten_stimme_bewerten,
            wiederholen::karten_stimme_wort,
            wiederholen::wiederholen_beenden,
            wiederholen::karte_entwurf,
            wiederholen::karte_speichern,
            wiederholen::karte_bild_verdeckung_speichern,
            wiederholen::karten_liste,
            wiederholen::karten_kalibrierung,
            wiederholen::karte_notenvorschlag,
            fach_pruefung::taschenrechner_setzen,
            fach_pruefung::uebung_zweck_setzen,
            fach_pruefung::notation_setzen,
            fach_pruefung::blatt_zweck_setzen,
            fach_pruefung::form_setzen,
            fach_pruefung::lernmittel_liste,
            fach_pruefung::lernmittel_setzen,
            fach_pruefung::aufsparen_offen,
            fach_pruefung::aufsparen_entscheiden,
            fach_pruefung::karten_geordnet,
            fach_pruefung::karte_markieren,
            fach_pruefung::karten_zum_verbessern,
            fach_pruefung::karten_vorschlaege_lesen,
            fach_pruefung::karte_verbessern_entscheiden,
            pruefung::altpruefung_import_vorschau,
            pruefung::altpruefung_import_speichern,
            pruefung::ausblick_mit_luecken,
            pruefung::muendlich_prompt,
            pruefung::muendlich_starten,
            pruefung::muendlich_frage_eintragen,
            pruefung::muendlich_ergebnis_eintragen,
            pruefung::muendlich_protokolle,
            pruefung::muendlich_stand_laden,
            pruefung::muendlich_modus_prompt,
            pruefung::muendlich_ki_zug,
            pruefung::probe_entwurf_speichern,
            pruefung::probe_entwurf_laden,
            pruefung::probe_entwurf_loeschen,
            pruefung::probe_starten_optionen,
            pruefung::probe_tutor_gesperrt,
            pruefung::probe_aktive_schriftliche,
            blatt::blaetter,
            blatt::alle_blaetter,
            blatt::blatt_neu,
            blatt::blatt_aus_pdf,
            blatt::blatt_schreiben,
            blatt::blatt_stand_setzen,
            blatt::blatt_ansatz_setzen,
            blatt::abgaben_nah,
            blatt::blatt_naechstes,
            blatt::nochmal_rechnen,
            blatt::fach_jetzt,
            blatt::prio_setzen,
            ablage::ablage_regal,
            leseplan::leseplan,
            leseplan::weiterlesen,
            leseplan::abschnitt_abhaken,
            leseplan::abschnitt_oeffnen,
            anlegen::fach_anlegen,
            anlegen::fach_zuruecknehmen,
            anlegen::lernbeginn_setzen,
            anlegen::datei_aufnehmen,
            anlegen::datei_zuruecknehmen,
            anlegen::fach_bestand,
            anlegen::fach_abdeckung,
            eingang::eingang_stand,
            eingang::knoten_bestaetigen,
            eingang::knoten_zuruecknehmen,
            eingang::knoten_ablehnen,
            eingang::knoten_zurueckholen,
            recherche::recherche_suchen,
            recherche::recherche_bibtex,
            recherche::recherche_in_vault_speichern,
            latex::latex_compiler_status,
            latex::latex_projekt_anlegen,
            latex::latex_projekt_laden,
            latex::latex_kompilieren,
            latex::latex_pdf_exportieren,
            latex::latex_pdf_lesen,
            latex::latex_synctex_vorwaerts,
            latex::latex_synctex_rueckwaerts,
            latex_plots::latex_plot_status,
            latex_plots::latex_plot_ausfuehren,
            latex_plots::latex_plot_provenance_lesen,
            latex_plots::latex_daten_vorschau,
            latex_plots::latex_plot_spec_speichern,
            latex_plots::latex_plot_datei_lesen,
            kamera::kamera_freigabe_setzen,
            kamera::kamera_kalibrierung_laden,
            kamera::kamera_kalibrierung_speichern,
            kamera::kamera_frame_verarbeiten,
            kamera::kamera_foto_speichern,
            kamera::kamera_filter_zuruecksetzen,
            kamera::kamera_fenster_oeffnen,
            liveblick::liveblick_quellen,
            liveblick::liveblick_starten,
            liveblick::liveblick_stoppen,
            liveblick::liveblick_status,
            liveblick::liveblick_pause,
            liveblick::liveblick_frame,
            liveblick::liveblick_schauen,
            liveblick::liveblick_fenster_oeffnen,
            mini_vault::mini_test_vault_erstellen
        ]))
        .build(tauri::generate_context!())
        .expect("Tauri runtime failed to start")
        .run(|app, ereignis| {
            // The window is gone: one last sync of what is still open, with a time limit.
            if let tauri::RunEvent::Exit = ereignis {
                // Running background tasks and any subscription `claude` + `lern-mcp` must not
                // write after that sync.
                #[cfg(feature = "sprache")]
                geraete::stoppe_ausgabe_waechter();
                hintergrund_stoppen(app);
                sicherung::beim_beenden(app);
                absturz::beim_beenden(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_allowed_windows_reach_their_commands() {
        assert!(darf_befehl("main", "vault_oeffnen"));
        assert!(darf_befehl("kamera", "kamera_frame_verarbeiten"));
        assert!(darf_befehl("liveblick", "liveblick_schauen"));
        assert!(darf_befehl("liveblick", "liveblick_status"));
        assert!(darf_befehl("schreibblatt", "liveblick_frame"));
        for b in ["verbindung_server_pruefen", "verbindungen_speichern"] {
            assert!(darf_befehl("main", b));
            assert!(!darf_befehl("kamera", b) && !darf_befehl("liveblick", b));
        }
        assert!(!darf_befehl("liveblick", "vault_oeffnen"));
        assert!(!darf_befehl("liveblick", "liveblick_fenster_oeffnen"));
        assert!(!darf_befehl("schreibblatt", "key_lesen"));
        assert!(!darf_befehl("schreibblatt", "liveblick_fenster_oeffnen"));
        assert!(!darf_befehl(selbsttest::PROBE_LABEL, "liveblick_status"));
        assert!(!darf_befehl("Main", "vault_oeffnen"));
        assert!(!darf_befehl("Kamera", "kamera_frame_verarbeiten"));
        assert!(!darf_befehl("applet", "liveblick_status"));
        // The live web tile shows foreign pages: no command at all, and only the app itself steers it.
        let fremd = mini_browser::label(1);
        for befehl in ["vault_open", "liveblick_status", "mini_browser_stand", ""] {
            assert!(!darf_befehl(&fremd, befehl), "{befehl}");
        }
        assert!(darf_befehl("main", "mini_browser_oeffnen"));
        assert!(!darf_befehl("kamera", "mini_browser_oeffnen"));
        let glassbox = inspektor::glassbox::LABEL;
        assert!(darf_befehl(glassbox, "inspektor_glassbox_abonnieren"));
        assert!(darf_befehl(glassbox, "inspektor_glasbox_blob"));
        assert!(darf_befehl(glassbox, "inspektor_glassbox_feedback"));
        for verboten in [
            "vault_open",
            "key_lesen",
            "feedback_senden",
            "inspektor_glassbox_oeffnen",
            "inspektor_glasbox_leeren",
            "inspektor_db_speicher",
            "liveblick_status",
        ] {
            assert!(!darf_befehl(glassbox, verboten), "{verboten}");
        }
    }

    #[test]
    fn appimage_on_wayland_runs_on_x11_unless_told_otherwise() {
        let wahl = |vars: &[&str]| {
            let da = vars.to_vec();
            gdk_x11_erzwingen(|n| da.contains(&n))
        };
        assert!(wahl(&["APPIMAGE", "WAYLAND_DISPLAY", "DISPLAY"]));
        // Someone chose a backend: keep it, also GDK_BACKEND=wayland.
        assert!(!wahl(&[
            "APPIMAGE",
            "WAYLAND_DISPLAY",
            "DISPLAY",
            "GDK_BACKEND"
        ]));
        // Without XWayland, X11 would not start at all.
        assert!(!wahl(&["APPIMAGE", "WAYLAND_DISPLAY"]));
        assert!(!wahl(&["APPIMAGE", "DISPLAY"]));
        // `cargo tauri dev` and other packages stay as they are.
        assert!(!wahl(&["WAYLAND_DISPLAY", "DISPLAY"]));
    }

    // The window is painted before any CSS is there; without a color it flashes white. Before a
    // user-chosen scheme has been saved to disk, it falls back to the light paper (`STANDARD`).
    #[test]
    fn the_window_opens_in_the_paper_color_of_the_default_look() {
        let konfig: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let farbe = konfig["app"]["windows"][0]["backgroundColor"]
            .as_str()
            .unwrap();
        let tokens = include_str!("../../src/design/tokens.css");
        let hell = tokens.split_once(":root {").unwrap().1;
        assert!(hell
            .split_once('}')
            .unwrap()
            .0
            .contains(&format!("--paper: {farbe};")));
    }

    #[test]
    fn the_shell_remembers_and_validates_the_window_background_color() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(fenster_farbe_aus(dir.path()), None);

        let dunkel = fenster_farbe_speichern_in(dir.path(), "#121b2d").unwrap();
        assert_eq!(dunkel, tauri::window::Color(0x12, 0x1b, 0x2d, 255));
        assert_eq!(fenster_farbe_aus(dir.path()), Some(dunkel));

        let papier = fenster_farbe_speichern_in(dir.path(), "#f6f2e8").unwrap();
        assert_eq!(papier, tauri::window::Color(0xf6, 0xf2, 0xe8, 255));
        assert_eq!(fenster_farbe_aus(dir.path()), Some(papier));

        for falsch in ["", "121b2d", "#12345", "#1234567", "#12345g", "rgb(0,0,0)"] {
            assert!(fenster_farbe_speichern_in(dir.path(), falsch).is_err());
        }
        // Invalid writes must not touch the remembered color.
        assert_eq!(fenster_farbe_aus(dir.path()), Some(papier));

        // Corrupt file on disk falls back cleanly to the config default.
        std::fs::write(dir.path().join(FENSTER_FARBE_DATEI), "kaputt").unwrap();
        assert_eq!(fenster_farbe_aus(dir.path()), None);
    }

    #[test]
    fn only_fonts_are_readable_from_sandbox_frames() {
        let acao = |pfad: &str| {
            let mut kopf = tauri::http::HeaderMap::new();
            schrift_fuer_rahmen(pfad, &mut kopf);
            kopf.get("access-control-allow-origin")
                .map(|v| v.to_str().unwrap().to_string())
        };
        assert_eq!(
            acao("/assets/KaTeX_Main-Regular-B22Nviop.woff2").as_deref(),
            Some("null")
        );
        assert_eq!(
            acao("/assets/KaTeX_Main-Regular-Dr94JaBh.woff").as_deref(),
            Some("null")
        );
        assert_eq!(
            acao("/assets/KaTeX_Main-Regular-ypZvNtVU.ttf").as_deref(),
            Some("null")
        );
        assert_eq!(acao("/assets/index-pRTOSNaR.js"), None);
        assert_eq!(acao("/applet/tafel.html"), None);
        assert_eq!(acao("/assets/schriften-CWmKn5QR.css"), None);
    }

    #[test]
    fn kachel_host_page_gets_isolated_inline_csp_only() {
        let csp = |pfad: &str| {
            let mut kopf = tauri::http::HeaderMap::new();
            kopf.insert(
                tauri::http::header::CONTENT_SECURITY_POLICY,
                tauri::http::HeaderValue::from_static("default-src 'self'; script-src 'self'"),
            );
            kachel_csp_fuer_rahmen(pfad, &mut kopf);
            kopf.get("content-security-policy")
                .map(|v| v.to_str().unwrap().to_string())
                .unwrap()
        };
        let kachel = csp("/applet/kachel.html");
        assert!(kachel.contains("default-src 'none'"), "{kachel}");
        assert!(kachel.contains("connect-src 'none'"), "{kachel}");
        assert!(kachel.contains("frame-src 'none'"), "{kachel}");
        assert!(kachel.contains("worker-src 'none'"), "{kachel}");
        assert!(
            kachel.contains(
                "script-src 'self' 'unsafe-inline' tauri://localhost http://tauri.localhost"
            ),
            "{kachel}"
        );
        assert!(!kachel.contains("unsafe-eval"), "{kachel}");

        // Main app and other frame pages must keep their untouched strict CSP.
        for andere in [
            "/",
            "/index.html",
            "/applet/frame.html",
            "/applet/tafel.html",
        ] {
            assert_eq!(
                csp(andere),
                "default-src 'self'; script-src 'self'",
                "{andere}"
            );
        }
    }

    #[test]
    fn no_vault_before_open() {
        let state = AppState::default();
        assert_eq!(current_info(&state).unwrap(), None);
    }

    #[test]
    fn start_vault_opens_only_a_test_vault_and_watches_its_stage() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        app.manage(buehne::BuehneState::default());
        app.manage(brett::BrettState::default());
        app.manage(tutor::AusgabenWacheState::default());
        let app = app.handle();
        let state = app.state::<AppState>();
        let echt = tempfile::tempdir().unwrap();
        Vault::init(echt.path()).unwrap();
        assert!(open_start_vault(app, echt.path()).is_err());
        assert_eq!(current_info(&state).unwrap(), None);

        let test = tempfile::tempdir().unwrap();
        let mut info = Vault::init(test.path()).unwrap().info().clone();
        info.test = true;
        std::fs::write(
            test.path().join("vault.json"),
            serde_json::to_string(&info).unwrap(),
        )
        .unwrap();
        open_start_vault(app, test.path()).unwrap();
        assert!(current_info(&state).unwrap().unwrap().test);
        // Without the watch no stage command reaches the app (TESTWEG-2: test build via LERN_VAULT).
        let buehne = app.state::<buehne::BuehneState>();
        assert!(buehne.wache.lock().unwrap().is_some());
        let ausgaben = app.state::<tutor::AusgabenWacheState>();
        assert!(ausgaben.wache.lock().unwrap().is_some());
    }

    #[test]
    fn applet_list_needs_a_known_subject() {
        let state = AppState::default();
        assert!(applets_liste_von(&state, "F").is_err());
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        assert_eq!(
            applets_liste_von(&state, "F").unwrap_err(),
            "Dieses Fach gibt es nicht."
        );
    }

    #[test]
    fn open_then_info_returns_same_vault() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test-geraet").unwrap();

        let state = AppState::default();
        let opened = open_vault(&state, dir.path()).unwrap();
        assert_eq!(opened.id, vault.info().id.to_string());
        assert_eq!(opened.schema, lern_core::SCHEMA_VERSION);
        assert_eq!(opened.device.as_deref(), Some("test-geraet"));
        assert!(opened.stats.contains_key("faecher"));

        assert_eq!(current_info(&state).unwrap(), Some(opened));
    }

    #[test]
    fn geraet_setzen_updates_summary_and_validates_name() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("mein-pc").unwrap();

        // Create log from another device "anderes-geraet"
        let sitzungen = vault.path("sitzungen");
        std::fs::create_dir_all(&sitzungen).unwrap();
        std::fs::write(sitzungen.join("anderes-geraet-2026-11.jsonl"), "{}\n").unwrap();

        let state = AppState::default();
        let opened = open_vault(&state, dir.path()).unwrap();
        assert_eq!(opened.device.as_deref(), Some("mein-pc"));
        assert!(opened.devices.contains(&"anderes-geraet".to_string()));

        // Setting same name succeeds
        let res = geraet_setzen_in(&state, "mein-pc").unwrap();
        assert_eq!(res.device.as_deref(), Some("mein-pc"));

        // Setting new unused name succeeds
        let res = geraet_setzen_in(&state, "neuer-pc").unwrap();
        assert_eq!(res.device.as_deref(), Some("neuer-pc"));
        assert_eq!(
            current_info(&state).unwrap().unwrap().device.as_deref(),
            Some("neuer-pc")
        );

        // Setting earlier/known name succeeds in backend (UI displays honest warning instead)
        let res = geraet_setzen_in(&state, "anderes-geraet").unwrap();
        assert_eq!(res.device.as_deref(), Some("anderes-geraet"));

        // Setting invalid name fails with German message translated from core
        let err = geraet_setzen_in(&state, "Invalid Name!").unwrap_err();
        assert!(err.contains("Ungültiger Gerätename"), "{err}");
    }

    #[test]
    fn update_snapshot_needs_a_vault_and_lands_outside_it() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("daten").join("backups");
        let state = AppState::default();
        assert!(update_sichern_nach(&state, &dest, "0.5.0").is_err());

        let root = tmp.path().join("vault");
        Vault::init(&root).unwrap();
        let git = |args: &[&str]| {
            let ok = std::process::Command::new("git")
                .arg("-C")
                .arg(&root)
                .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"])
                .args(["-c", "commit.gpgsign=false"])
                .args(args)
                .status()
                .unwrap()
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "init"]);
        open_vault(&state, &root).unwrap();

        let s = update_sichern_nach(&state, &dest, "0.5.0").unwrap();
        assert_eq!(s.tag, "vor-update-0.5.0");
        assert!(Path::new(&s.pfad).starts_with(&dest), "{}", s.pfad);
        assert!(Path::new(&s.pfad).is_file());
    }

    fn beispiel_vault() -> tempfile::TempDir {
        fn kopiere(von: &Path, nach: &Path) {
            std::fs::create_dir_all(nach).unwrap();
            for e in std::fs::read_dir(von).unwrap() {
                let e = e.unwrap();
                let ziel = nach.join(e.file_name());
                if e.file_type().unwrap().is_dir() {
                    kopiere(&e.path(), &ziel);
                } else {
                    std::fs::copy(e.path(), ziel).unwrap();
                }
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let beispiel = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        kopiere(&beispiel, dir.path());
        Vault::open(dir.path()).unwrap().set_device("test").unwrap();
        dir
    }

    const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

    #[test]
    fn lesson_commands_need_a_vault() {
        let state = AppState::default();
        assert!(lektionen_liste(&state).is_err());
        assert!(lektion_handeln(&state, Aktion::Weiter, 0.0).is_err());
        assert_eq!(lektion_jetzt(&state, 0.0).unwrap(), None);
    }

    #[test]
    fn a_lesson_runs_through_the_commands() {
        let dir = beispiel_vault();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        assert_eq!(lektionen_liste(&state).unwrap()[0].id, LEKTION);
        let stand = lektion_starten(&state, LEKTION, Some("H"), 0.0).unwrap();
        assert_eq!(stand.ansicht.stufe, Stufe::H);
        let aktion: Aktion = serde_json::from_str(r#"{"art":"weiter"}"#).unwrap();
        let stand = lektion_handeln(&state, aktion, 10.0).unwrap();
        assert_eq!(stand.ansicht.schritte.len(), 1);
        assert!(lektion_handeln(&state, Aktion::Hinweis, 20.0).is_err());
        let jetzt = lektion_jetzt(&state, 30.0).unwrap().unwrap();
        assert_eq!(jetzt.sitzung, stand.sitzung);

        // A new start aborts the running session first.
        let neu = lektion_starten(&state, LEKTION, None, 40.0).unwrap();
        assert_ne!(neu.sitzung, stand.sitzung);
        assert!(lektion_starten(&state, "kaputt", None, 0.0).is_err());
        assert_eq!(applet_daten(&state, "test-feder").unwrap(), None);
    }

    #[test]
    fn images_come_only_from_anhang() {
        let state = AppState::default();
        assert!(bild_bytes(&state, "anhang/federpendel-skizze.svg").is_err());
        let dir = beispiel_vault();
        open_vault(&state, dir.path()).unwrap();
        let svg = bild_bytes(&state, "anhang/federpendel-skizze.svg").unwrap();
        assert!(svg.starts_with(b"<svg"));
        for pfad in [
            "vault.json",
            "anhang/../vault.json",
            "../anhang/federpendel-skizze.svg",
            "anhang/fehlt.png",
        ] {
            assert!(bild_bytes(&state, pfad).is_err(), "{pfad}");
        }
        let absolut = dir.path().join("anhang/federpendel-skizze.svg");
        assert!(bild_bytes(&state, &absolut.display().to_string()).is_err());
    }

    #[test]
    fn a_broken_lesson_does_not_end_the_running_one() {
        let dir = beispiel_vault();
        let kaputt = "01M61H2CRWABBTQCJQ6750P1X3";
        std::fs::write(
            dir.path().join(
                "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen\
                 /01M61H2CRWABBTQCJQ6750P1X3-kaputt.md",
            ),
            format!(
                "---\nid: {kaputt}\ntyp: lektion\nschema: 1\ntitel: Kaputt\n\
                 fach: 01M61H2CE45YKR6N0PCTWSMM3C\nki: geprueft\n---\n\
                 ## A {{#s-a}}\n\n## B {{#s-a}}\n"
            ),
        )
        .unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let laufend = lektion_starten(&state, LEKTION, None, 0.0).unwrap();
        lektion_handeln(&state, Aktion::Weiter, 1.0).unwrap();

        let fehler = lektion_starten(&state, kaputt, None, 2.0).unwrap_err();
        assert!(fehler.starts_with("Die Lektion hat Fehler"), "{fehler}");
        let jetzt = lektion_jetzt(&state, 3.0).unwrap().unwrap();
        assert_eq!(jetzt.sitzung, laufend.sitzung);
        assert_eq!(jetzt.ansicht.schritte.len(), 1);
        let log = lern_core::log::read_all(&dir.path().join("sitzungen")).unwrap();
        assert!(
            log.events.iter().all(|e| e["art"] != "ende"),
            "X was not aborted"
        );
    }

    #[test]
    fn switching_the_vault_aborts_the_running_lesson() {
        let a = beispiel_vault();
        let b = beispiel_vault();
        let state = AppState::default();
        open_vault(&state, a.path()).unwrap();
        lektion_starten(&state, LEKTION, None, 0.0).unwrap();

        open_vault(&state, b.path()).unwrap();
        assert_eq!(lektion_jetzt(&state, 1.0).unwrap(), None);
        let log = lern_core::log::read_all(&a.path().join("sitzungen")).unwrap();
        assert_eq!(log.events.last().unwrap()["art"], "ende");
        assert!(
            !b.path().join("sitzungen").exists() || {
                let log = lern_core::log::read_all(&b.path().join("sitzungen")).unwrap();
                log.events.is_empty()
            }
        );
    }

    #[test]
    fn opening_a_non_vault_fails_and_keeps_previous() {
        let good = tempfile::tempdir().unwrap();
        Vault::init(good.path()).unwrap();
        let empty = tempfile::tempdir().unwrap();

        let state = AppState::default();
        let first = open_vault(&state, good.path()).unwrap();
        assert!(open_vault(&state, empty.path()).is_err());
        assert_eq!(current_info(&state).unwrap(), Some(first));
    }

    #[test]
    fn weiter_opens_the_resume_step_and_keeps_a_running_session() {
        let dir = beispiel_vault();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        assert!(
            weiter_starten(&state, jetzt, 0.0).is_err(),
            "nothing to go on with"
        );

        lektion_starten(&state, LEKTION, None, 0.0).unwrap();
        lektion_handeln(&state, Aktion::Weiter, 1.0).unwrap();
        let laufend = lektion_handeln(&state, Aktion::Ueberspringen, 2.0).unwrap();
        let weiter = weiter_starten(&state, jetzt, 3.0).unwrap();
        assert_eq!(weiter.sitzung, laufend.sitzung);

        // A fresh window (no running session) reopens the lesson at that step.
        let neu = AppState::default();
        open_vault(&neu, dir.path()).unwrap();
        let stand = weiter_starten(&neu, jetzt, 0.0).unwrap();
        assert_ne!(stand.sitzung, laufend.sitzung);
        assert_eq!(stand.ansicht.schritte.len(), 2);
        assert_eq!(stand.ansicht.phase, Phase::Schritt);
    }

    #[test]
    fn checkout_then_heute_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        assert_eq!(heute_daten(&state).unwrap_err(), NO_VAULT);
        open_vault(&state, dir.path()).unwrap();
        assert_eq!(heute_daten(&state).unwrap().fortsetzung, None);
        checkout_schreiben(&state, "Weiter mit Federn", Some("L1"), None).unwrap();
        let f = heute_daten(&state).unwrap().fortsetzung.unwrap();
        assert_eq!(f.text, "Weiter mit Federn");
        assert_eq!(f.lektion.as_deref(), Some("L1"));
    }

    #[test]
    fn abend_checkout_sets_ruhe_through_the_commands() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        assert_eq!(abend_vorschau_daten(&state).unwrap_err(), NO_VAULT);
        open_vault(&state, dir.path()).unwrap();
        assert!(!heute_daten(&state).unwrap().ruhe);
        let vorschau = abend_vorschau_daten(&state).unwrap();
        assert_eq!(vorschau.dazugekommen.karten, 0);
        let ergebnis = abend_abschliessen_schreiben(&state, Some("Phase unklar.")).unwrap();
        assert_eq!(ergebnis.lerntag, vorschau.lerntag);
        assert!(heute_daten(&state).unwrap().ruhe);
    }

    #[test]
    fn checkin_checkout_and_hand_tick_work_through_the_commands() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        assert_eq!(checkin_vorschau_daten(&state).unwrap_err(), NO_VAULT);
        open_vault(&state, dir.path()).unwrap();

        let t = todos::anlegen_in(&state, "WSP-Vortrag", Some("2027-01-12"), None).unwrap();
        assert_eq!(fristen_daten(&state, None).unwrap().len(), 1);
        assert!(heute_daten(&state).unwrap().checkin_faellig);

        let tag = checkin_abschliessen_schreiben(&state, &[t.id.to_string()]).unwrap();
        assert_eq!(tag.len(), 1);
        assert!(!heute_daten(&state).unwrap().checkin_faellig);

        punkt_abhaken_schreiben(&state, &t.id.to_string()).unwrap();
        assert!(heute_daten(&state).unwrap().dein_tag[0].erledigt);
        assert!(fristen_daten(&state, None).unwrap().is_empty());

        let vorschau = checkout_vorschau_daten(&state).unwrap();
        assert_eq!(vorschau.geschafft.len(), 1);
        checkout_abschliessen_schreiben(&state, Some("Morgen weiter"), &[]).unwrap();
        assert!(heute_daten(&state).unwrap().ruhe);
    }

    #[test]
    fn tag_ziel_opens_an_open_point_and_weiter_follows_the_rules() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-11T10:00:00+01:00").unwrap();
        assert_eq!(tag_ziel_am(&state, jetzt, None).unwrap_err(), NO_VAULT);
        open_vault(&state, dir.path()).unwrap();
        assert_eq!(tag_ziel_am(&state, jetzt, None).unwrap(), None);

        let t = todos::anlegen_in(&state, "WSP-Vortrag", Some("2026-12-14"), None).unwrap();
        let id = t.id.to_string();
        // Rule 1 puts the near deadline first, but a to-do opens nothing.
        assert_eq!(tag_ziel_am(&state, jetzt, None).unwrap(), None);
        assert_eq!(
            tag_ziel_am(&state, jetzt, Some(&id))
                .unwrap()
                .unwrap()
                .punkt_id,
            t.id
        );
        // An unknown point opens nothing instead of something else.
        let fremd = Id::new().to_string();
        assert_eq!(tag_ziel_am(&state, jetzt, Some(&fremd)).unwrap(), None);
        assert!(tag_ziel_am(&state, jetzt, Some("kaputt")).is_err());

        punkt_abhaken_schreiben(&state, &id).unwrap();
        assert_eq!(tag_ziel_am(&state, jetzt, Some(&id)).unwrap(), None);
    }

    #[test]
    fn weiter_skips_a_todo_at_the_top_of_dein_tag() {
        use lern_core::plan::{FachWoche, Plan, Posten, Tagesart, VorschlagZiel, Woche};
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let fach = Id::new();
        std::fs::create_dir_all(dir.path().join("faecher/t3")).unwrap();
        std::fs::write(
            dir.path().join("faecher/t3/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
        )
        .unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-11T10:00:00+01:00").unwrap();
        let montag: NaiveDate = "2026-12-07".parse().unwrap();
        let posten = Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: Some("Blatt 3 · 3.1".into()),
            tag: None,
            farbe: None,
            zeichen: None,
            weitere: Default::default(),
        };
        let plan = Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen: vec![Woche {
                ab: montag,
                titel: None,
                tage: [(jetzt.date_naive(), Tagesart::Ganz)].into_iter().collect(),
                faecher: vec![FachWoche {
                    fach,
                    lerntage: 1.0,
                    posten: vec![posten.clone()],
                    weitere: Default::default(),
                }],
                weitere: Default::default(),
            }],
            meilensteine: Vec::new(),
            streichen: Vec::new(),
            hintergrund: Default::default(),
            text: String::new(),
        };
        let vault = aktueller_vault(&state).unwrap();
        lern_core::plan::schreiben(&vault, &plan, None).unwrap();
        let t = todos::anlegen_in(&state, "WSP-Vortrag", Some("2026-12-14"), None).unwrap();
        // Without "Dein Tag" the near deadline comes first by rule 1; "Weiter" skips it.
        let weiter = tag_ziel_am(&state, jetzt, None).unwrap().unwrap();
        assert_eq!(weiter.punkt_id, posten.id);
        heute::checkin_abschliessen(&vault, jetzt, &[t.id, posten.id]).unwrap();

        let weiter = tag_ziel_am(&state, jetzt, None).unwrap().unwrap();
        assert_eq!(weiter.punkt_id, posten.id);
        assert!(matches!(weiter.ziel, VorschlagZiel::Posten { .. }));
    }

    #[test]
    fn tag_ziel_opens_posten_in_upcoming_plan_and_after_tick_off() {
        use lern_core::plan::{FachWoche, Plan, Posten, Tagesart, VorschlagZiel, Woche};
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let fach = Id::new();
        std::fs::create_dir_all(dir.path().join("faecher/t3")).unwrap();
        std::fs::write(
            dir.path().join("faecher/t3/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
        )
        .unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        // Saturday 2026-12-12 while the plan starts Monday 2026-12-14 (matches plan_seite::plan_am; #1807).
        let samstag = chrono::DateTime::parse_from_rfc3339("2026-12-12T10:00:00+01:00").unwrap();
        let montag: NaiveDate = "2026-12-14".parse().unwrap();
        let posten = Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: Some("Blatt 3 · 3.1".into()),
            tag: None,
            farbe: None,
            zeichen: None,
            weitere: Default::default(),
        };
        let plan = Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen: vec![Woche {
                ab: montag,
                titel: None,
                tage: [(montag, Tagesart::Ganz)].into_iter().collect(),
                faecher: vec![FachWoche {
                    fach,
                    lerntage: 1.0,
                    posten: vec![posten.clone()],
                    weitere: Default::default(),
                }],
                weitere: Default::default(),
            }],
            meilensteine: Vec::new(),
            streichen: Vec::new(),
            hintergrund: Default::default(),
            text: String::new(),
        };
        let vault = aktueller_vault(&state).unwrap();
        lern_core::plan::schreiben(&vault, &plan, None).unwrap();

        let id = posten.id.to_string();
        let ziel = tag_ziel_am(&state, samstag, Some(&id)).unwrap().unwrap();
        assert_eq!(ziel.punkt_id, posten.id);
        assert!(matches!(ziel.ziel, VorschlagZiel::Posten { .. }));

        // Even after ticking off the posten, clicking it in the weekly plan still opens its target.
        punkt_abhaken_schreiben(&state, &id).unwrap();
        let danach = tag_ziel_am(&state, samstag, Some(&id)).unwrap().unwrap();
        assert_eq!(danach.punkt_id, posten.id);
    }

    #[test]
    fn woche_stand_shows_the_week_of_the_plan_that_holds_the_day() {
        use lern_core::plan::{FachWoche, Plan, Tagesart, Woche};
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let fach = Id::new();
        std::fs::create_dir_all(dir.path().join("faecher/optik")).unwrap();
        std::fs::write(
            dir.path().join("faecher/optik/fach.md"),
            format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        )
        .unwrap();
        let state = AppState::default();
        let montag: NaiveDate = "2026-12-07".parse().unwrap();
        assert_eq!(woche_stand_am(&state, montag).unwrap_err(), NO_VAULT);
        open_vault(&state, dir.path()).unwrap();
        assert_eq!(woche_stand_am(&state, montag).unwrap(), None);

        let woche = |ab: NaiveDate| Woche {
            ab,
            titel: None,
            tage: [(ab, Tagesart::Ganz)].into_iter().collect(),
            faecher: vec![FachWoche {
                fach,
                lerntage: 1.0,
                posten: Vec::new(),
                weitere: Default::default(),
            }],
            weitere: Default::default(),
        };
        let plan = Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen: vec![woche(montag), woche(montag + chrono::Duration::days(7))],
            meilensteine: Vec::new(),
            streichen: Vec::new(),
            hintergrund: Default::default(),
            text: String::new(),
        };
        let vault = aktueller_vault(&state).unwrap();
        lern_core::plan::schreiben(&vault, &plan, None).unwrap();

        let freitag = montag + chrono::Duration::days(4);
        let stand = woche_stand_am(&state, freitag).unwrap().unwrap();
        assert_eq!(stand.ab, montag);
        assert_eq!(stand.faecher.len(), 1);
        let naechste = montag + chrono::Duration::days(8);
        assert_eq!(
            woche_stand_am(&state, naechste).unwrap().unwrap().ab,
            montag + chrono::Duration::days(7)
        );
        assert_eq!(
            woche_stand_am(&state, montag - chrono::Duration::days(1)).unwrap(),
            None
        );
    }

    #[test]
    fn befehle_ohne_offenen_vault_liefern_fehlermeldung() {
        let state = AppState::default();
        assert_eq!(heute_daten(&state).unwrap_err(), NO_VAULT);
        assert_eq!(
            checkout_schreiben(&state, "x", None, None).unwrap_err(),
            NO_VAULT
        );
        let heute = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
        assert_eq!(faecher_uebersicht_am(&state, heute).unwrap_err(), NO_VAULT);
    }

    fn seed(root: &Path) {
        let write = |rel: &str, text: &str| {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write(
            "faecher/F1-ana/fach.md",
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: Analysis\ndatum: 2026-11-11\n---\n",
        );
        write(
            "faecher/F1-ana/themen/T1-grenzwerte.md",
            "---\nid: T1\ntyp: thema\nschema: 1\ntitel: Grenzwerte\n---\n",
        );
        write(
            "knoten/K1-epsilon.md",
            "---\nid: K1\ntyp: knoten\nschema: 1\ntitel: Epsilon\nart: methode\nthemen: [T1]\n---\n",
        );
    }

    #[test]
    fn huge_day_counts_are_an_error_not_a_panic() {
        let jetzt = DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap();
        assert_eq!(
            vor_tagen(jetzt, 7).unwrap(),
            DateTime::parse_from_rfc3339("2026-10-25T12:00:00+01:00").unwrap()
        );
        assert_eq!(
            vor_tagen(jetzt, u32::MAX).unwrap_err(),
            format!("Zeitraum zu groß: {} Tage.", u32::MAX)
        );
    }

    #[test]
    fn overview_needs_an_open_vault() {
        let state = AppState::default();
        let heute = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
        assert_eq!(faecher_uebersicht_am(&state, heute).unwrap_err(), NO_VAULT);
        let seit = Local::now().fixed_offset();
        assert_eq!(wirkungen_seit(&state, seit).unwrap_err(), NO_VAULT);
    }

    #[test]
    fn overview_and_effects_come_from_the_core() {
        use lern_core::fortschritt::{melde_stufe, Stufe};

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test-geraet").unwrap();
        seed(dir.path());
        melde_stufe(&vault, "K1", Stufe::C, "test").unwrap();
        melde_stufe(&vault, "K1", Stufe::H, "test").unwrap();

        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let heute = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
        let u = faecher_uebersicht_am(&state, heute).unwrap();
        assert_eq!(u.faecher[0].tage_bis, Some(10));
        assert_eq!(u.faecher[0].themen[0].titel, "Grenzwerte");

        let gestern = Local::now().fixed_offset() - Duration::days(1);
        let w = wirkungen_seit(&state, gestern).unwrap();
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].titel, "Grenzwerte");
        let morgen = Local::now().fixed_offset() + Duration::days(1);
        assert!(wirkungen_seit(&state, morgen).unwrap().is_empty());
    }

    #[test]
    fn exam_date_and_titles_can_be_edited() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        seed(dir.path());
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let heute = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();

        pruefungsdatum_setzen_von(&state, "F1", "2026-11-13").unwrap();
        titel_setzen_von(&state, "fach", "F1", "Analysis 1").unwrap();
        titel_setzen_von(&state, "thema", "T1", "Grenzwerte und Folgen").unwrap();
        let u = faecher_uebersicht_am(&state, heute).unwrap();
        assert_eq!(u.faecher[0].tage_bis, Some(12));
        assert_eq!(u.faecher[0].titel, "Analysis 1");
        assert_eq!(u.faecher[0].themen[0].titel, "Grenzwerte und Folgen");

        pruefungsdatum_setzen_von(&state, "F1", "").unwrap();
        assert_eq!(
            faecher_uebersicht_am(&state, heute).unwrap().faecher[0].tage_bis,
            None
        );
        assert!(pruefungsdatum_setzen_von(&state, "F1", "13.11.").is_err());
        assert!(titel_setzen_von(&state, "knoten", "K1", "x").is_err());
    }

    #[test]
    fn an_old_mistake_by_hand_does_not_block_the_exam_date() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        seed(dir.path());
        let datei = dir.path().join("faecher/F1-ana/fach.md");
        let alt = std::fs::read_to_string(&datei).unwrap();
        std::fs::write(&datei, alt.replace("datum:", "ects: viele\ndatum:")).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();

        pruefungsdatum_setzen_von(&state, "F1", "2026-12-01").unwrap();
        let text = std::fs::read_to_string(&datei).unwrap();
        assert!(text.contains("datum: 2026-12-01\n"), "{text}");
        assert!(
            text.contains("ects: viele\n"),
            "the old mistake stays as it was"
        );
    }

    // ----- past exams and mock exam -----

    fn write_exam(root: &Path, id: Id, name: &str, datum: &str, extra: &str) {
        let path = root.join(format!("faecher/F1-ana/pruefungen/{name}.md"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            path,
            format!(
                "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {name}\nart: pruefung\ndatum: {datum}\n\
                 dauer: 60\nmax: 20\n{extra}teilaufgaben:\n  - {{nr: '1', punkte: 12, familie: Grenzwerte}}\n  \
                 - {{nr: '2', punkte: 8, familie: Reihen}}\n---\n"
            ),
        )
        .unwrap();
    }

    /// Four exams, so that the core suggests keeping the newest one back.
    fn vault_with_exams() -> (tempfile::TempDir, AppState, Vec<Id>) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("test-geraet").unwrap();
        seed(dir.path());
        let ids: Vec<Id> = (0..4).map(|_| Id::new()).collect();
        for (i, id) in ids.iter().enumerate() {
            write_exam(
                dir.path(),
                *id,
                &format!("klausur{i}"),
                &format!("202{i}-02-01"),
                "",
            );
        }
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        (dir, state, ids)
    }

    #[test]
    fn past_exams_come_with_heatmap_and_suggestion() {
        let (_dir, state, ids) = vault_with_exams();
        let a = altpruefungen_von(&state, "F1").unwrap();
        assert_eq!(a.pruefungen.len(), 4);
        assert_eq!(a.pruefungen[0].titel, "klausur0");
        assert_eq!(a.pruefungen[0].max, 20.0);
        assert_eq!(a.pruefungen[0].teilaufgaben.as_ref().unwrap().len(), 2);
        assert_eq!(a.heatmap.familien[0].familie, "Grenzwerte");
        assert_eq!(a.heatmap.familien[0].punkte, 48.0);
        assert_eq!(a.vorschlag.unwrap().pruefung, ids[3]);
        assert!(a.kaputt.is_empty());
    }

    #[test]
    fn untouched_exam_is_kept_out_of_list_details_and_heatmap() {
        let (dir, state, ids) = vault_with_exams();
        write_exam(
            dir.path(),
            ids[3],
            "klausur3",
            "2023-02-01",
            "unberuehrt: true\n",
        );
        let a = altpruefungen_von(&state, "F1").unwrap();
        let geheim = a.pruefungen.iter().find(|p| p.id == ids[3]).unwrap();
        assert!(geheim.unberuehrt);
        assert!(geheim.teilaufgaben.is_none());
        assert_eq!(a.heatmap.familien[0].punkte, 36.0);
        assert_eq!(a.vorschlag, None);
        // The serialized form must not carry the parts either.
        let json = serde_json::to_value(geheim).unwrap();
        assert!(json["teilaufgaben"].is_null());
    }

    #[test]
    fn broken_exam_files_are_reported_with_a_relative_path() {
        let (dir, state, _) = vault_with_exams();
        std::fs::write(
            dir.path().join("faecher/F1-ana/pruefungen/kaputt.md"),
            "---\ntitel: [x\n---\n",
        )
        .unwrap();
        let a = altpruefungen_von(&state, "F1").unwrap();
        assert_eq!(a.kaputt.len(), 1);
        assert_eq!(a.kaputt[0].pfad, "faecher/F1-ana/pruefungen/kaputt.md");
    }

    #[test]
    fn every_exam_comes_with_its_assessment() {
        let (_dir, state, _) = vault_with_exams();
        let heute = "2026-01-01".parse().unwrap();
        let a = altpruefungen_am(&state, "F1", heute).unwrap();
        assert!(a.pruefungen.iter().all(|p| p.einschaetzung.is_some()));
        assert_eq!(a.angaben, None);
    }

    #[test]
    fn unknown_subject_and_exam_give_german_errors() {
        let (_dir, state, _) = vault_with_exams();
        assert_eq!(
            altpruefungen_von(&state, "F9").unwrap_err(),
            "Dieses Fach gibt es nicht."
        );
        let fremd = Id::new().to_string();
        assert_eq!(
            unberuehrt_setzen_von(&state, &fremd, true).unwrap_err(),
            "Diese Prüfung gibt es nicht."
        );
        assert!(unberuehrt_setzen_von(&state, "kein-id", true)
            .unwrap_err()
            .starts_with("Ungültige ID"));
        let leer = AppState::default();
        assert_eq!(altpruefungen_von(&leer, "F1").unwrap_err(), NO_VAULT);
    }

    #[test]
    fn untouched_flag_is_set_and_cleared_in_the_file() {
        let (_dir, state, ids) = vault_with_exams();
        unberuehrt_setzen_von(&state, &ids[3].to_string(), true).unwrap();
        let a = altpruefungen_von(&state, "F1").unwrap();
        assert!(a.pruefungen[3].unberuehrt);
        unberuehrt_setzen_von(&state, &ids[3].to_string(), false).unwrap();
        let a = altpruefungen_von(&state, "F1").unwrap();
        assert!(!a.pruefungen[3].unberuehrt);
    }

    #[test]
    fn mock_exam_runs_from_start_to_evaluation() {
        let (_dir, state, ids) = vault_with_exams();
        let pruefung = ids[3].to_string();
        let probe = probe_starten_von(&state, &pruefung, None)
            .unwrap()
            .to_string();

        let jetzt = Local::now().fixed_offset();
        let uhr = probe_uhr_am(&state, &probe, jetzt).unwrap();
        assert_eq!(uhr.limit_s, 3600);
        assert!(uhr.laeuft && !uhr.abgegeben);
        assert!(uhr.rest_s > 3500 && uhr.rest_s <= 3600);
        // Half an hour later the core, not the shell, says what is left.
        let spaeter = probe_uhr_am(&state, &probe, jetzt + Duration::minutes(30)).unwrap();
        assert!((1790..=1800).contains(&spaeter.rest_s));
        let zu_spaet = probe_uhr_am(&state, &probe, jetzt + Duration::minutes(70)).unwrap();
        assert_eq!(zu_spaet.rest_s, 0);
        assert!(zu_spaet.ueberzogen_s >= 600);

        assert!(probe_auswertung_von(&state, &probe).is_err());
        probe_pausieren_von(&state, &probe).unwrap();
        assert!(probe_pausieren_von(&state, &probe).is_err());
        probe_weiter_von(&state, &probe).unwrap();
        probe_abgeben_von(&state, &probe).unwrap();

        probe_erwarten_von(&state, &probe, 14.0, None).unwrap();
        probe_korrigieren_von(
            &state,
            &probe,
            "1",
            9.5,
            Some(Fehlertyp::Einheit),
            Some("m statt cm"),
        )
        .unwrap();
        let a = probe_auswertung_von(&state, &probe).unwrap();
        assert!(!a.vollstaendig);
        assert_eq!(a.offen, ["2"]);

        probe_korrigieren_von(&state, &probe, "2", 6.0, None, None).unwrap();
        // Correcting again is saving again; the last one counts.
        probe_korrigieren_von(&state, &probe, "1", 10.0, None, None).unwrap();
        let a = probe_auswertung_von(&state, &probe).unwrap();
        assert!(a.vollstaendig);
        assert_eq!(a.erreicht, 16.0);
        assert_eq!(a.differenz, Some(2.0));
        assert_eq!(a.soll_minuten_pro_punkt, Some(3.0));
        assert!(probe_erwarten_von(&state, &probe, 15.0, None).is_err());
    }

    #[test]
    fn mock_exam_shows_the_parts_of_an_untouched_exam() {
        let (dir, state, ids) = vault_with_exams();
        write_exam(
            dir.path(),
            ids[3],
            "klausur3",
            "2023-02-01",
            "unberuehrt: true\n",
        );
        let a = altpruefungen_von(&state, "F1").unwrap();
        assert!(a.pruefungen[3].teilaufgaben.is_none());

        let probe = probe_starten_von(&state, &ids[3].to_string(), None)
            .unwrap()
            .to_string();
        let teile = probe_aufgaben_von(&state, &probe).unwrap();
        assert_eq!(teile.len(), 2);
        assert_eq!(teile[0].nr, "1");
        // While running (and never on pause), the exam stays `unberuehrt` and hidden in the list.
        let waehrend = altpruefungen_von(&state, "F1").unwrap();
        assert!(waehrend.pruefungen[3].unberuehrt);
        assert!(waehrend.pruefungen[3].teilaufgaben.is_none());

        // Real hand-in flips `unberuehrt: true -> false` (v0.9 WF3) so the list now shows its parts.
        probe_abgeben_von(&state, &probe).unwrap();
        assert_eq!(probe_aufgaben_von(&state, &probe).unwrap().len(), 2);
        let a = altpruefungen_von(&state, "F1").unwrap();
        assert!(!a.pruefungen[3].unberuehrt);
        assert_eq!(a.pruefungen[3].teilaufgaben.as_ref().map(Vec::len), Some(2));
        assert_eq!(
            probe_aufgaben_von(&state, &Id::new().to_string()).unwrap_err(),
            "Diese Probeprüfung gibt es nicht."
        );
    }

    #[test]
    fn mock_exam_list_tells_what_can_be_continued() {
        let (_dir, state, ids) = vault_with_exams();
        assert!(probe_liste_von(&state).unwrap().is_empty());

        let erste = probe_starten_von(&state, &ids[3].to_string(), Some(5))
            .unwrap()
            .to_string();
        probe_abgeben_von(&state, &erste).unwrap();
        for nr in ["1", "2"] {
            probe_korrigieren_von(&state, &erste, nr, 1.0, None, None).unwrap();
        }
        let zweite = probe_starten_von(&state, &ids[2].to_string(), None).unwrap();

        let liste = probe_liste_von(&state).unwrap();
        assert_eq!(liste.len(), 2);
        assert_eq!(liste[0].probe, zweite);
        assert_eq!(liste[0].stand.phase, probepruefung::Phase::Laeuft);
        assert!(!liste[0].stand.vollstaendig);
        assert_eq!(liste[0].titel.as_deref(), Some("klausur2"));
        assert_eq!(liste[0].fach.as_deref(), Some("F1"));
        assert_eq!(liste[1].stand.phase, probepruefung::Phase::Abgegeben);
        assert!(liste[1].stand.vollstaendig);

        let json = serde_json::to_value(&liste[0]).unwrap();
        assert_eq!(json["phase"], "laeuft");
        assert_eq!(json["vollstaendig"], false);
    }

    #[test]
    fn expected_core_errors_are_translated() {
        let (_dir, state, ids) = vault_with_exams();
        let probe = probe_starten_von(&state, &ids[3].to_string(), None)
            .unwrap()
            .to_string();
        assert_eq!(
            probe_weiter_von(&state, &probe).unwrap_err(),
            "Die Probeprüfung ist nicht pausiert."
        );
        probe_pausieren_von(&state, &probe).unwrap();
        assert_eq!(
            probe_pausieren_von(&state, &probe).unwrap_err(),
            "Die Probeprüfung läuft gerade nicht."
        );
        assert_eq!(
            probe_korrigieren_von(&state, &probe, "1", 1.0, None, None).unwrap_err(),
            "Korrigieren geht erst nach der Abgabe."
        );
        assert_eq!(
            probe_erwarten_von(&state, &probe, 1.0, None).unwrap_err(),
            "Die Probeprüfung ist noch nicht abgegeben."
        );
        assert_eq!(
            probe_auswertung_von(&state, &probe).unwrap_err(),
            "Die Probeprüfung ist noch nicht abgegeben."
        );
        probe_abgeben_von(&state, &probe).unwrap();
        assert_eq!(
            probe_abgeben_von(&state, &probe).unwrap_err(),
            "Die Probeprüfung ist schon abgegeben."
        );
        probe_korrigieren_von(&state, &probe, "1", 1.0, None, None).unwrap();
        assert_eq!(
            probe_erwarten_von(&state, &probe, 1.0, None).unwrap_err(),
            "Die Erwartung gilt nur vor der ersten Korrektur."
        );
    }

    #[test]
    fn mock_exam_needs_a_known_probe_and_a_limit() {
        let (_dir, state, ids) = vault_with_exams();
        let fremd = Id::new().to_string();
        let jetzt = Local::now().fixed_offset();
        assert_eq!(
            probe_uhr_am(&state, &fremd, jetzt).unwrap_err(),
            "Diese Probeprüfung gibt es nicht."
        );
        assert!(probe_korrigieren_von(&state, &fremd, "1", 1.0, None, None).is_err());
        // The limit comes from `dauer`; 0 minutes is refused by the core.
        assert!(probe_starten_von(&state, &ids[0].to_string(), Some(0)).is_err());
    }

    #[test]
    fn probe_starten_stoppt_aktive_live_und_tutor_sitzung() {
        let (_dir, state, ids) = vault_with_exams();
        let tutor = tutor::TutorState::default();
        let abbruch_rx = tutor.frei_abbruch.subscribe();
        let live = live::LiveState::default();
        #[cfg(feature = "sprache")]
        let ende = live.test_starte_sitzung();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let probe = rt
            .block_on(probe_starten_mit(
                &state,
                &tutor,
                &live,
                &ids[3].to_string(),
                None,
            ))
            .unwrap();
        assert!(!probe.to_string().is_empty());
        #[cfg(feature = "sprache")]
        {
            assert!(ende.load(std::sync::atomic::Ordering::SeqCst));
            assert!(!live.test_ist_aktiv());
        }
        assert!(abbruch_rx.has_changed().unwrap());
    }

    #[test]
    fn evaluation_serializes_error_types_for_the_app() {
        let (_dir, state, ids) = vault_with_exams();
        let probe = probe_starten_von(&state, &ids[3].to_string(), None)
            .unwrap()
            .to_string();
        probe_abgeben_von(&state, &probe).unwrap();
        probe_korrigieren_von(
            &state,
            &probe,
            "1",
            3.0,
            Some(Fehlertyp::FaktorVorzeichen),
            None,
        )
        .unwrap();
        let json = serde_json::to_value(probe_auswertung_von(&state, &probe).unwrap()).unwrap();
        assert_eq!(json["fehler"]["faktor_vorzeichen"], 1);
        assert_eq!(json["teilaufgaben"][0]["erreicht"], 3.0);
        assert!(json["teilaufgaben"][1]["erreicht"].is_null());
    }

    fn kontext() -> AnsichtKontext {
        AnsichtKontext {
            ansicht: "lernen".into(),
            lektion: Some("01JC8Z5Q6V3T9X0M2K4N7R8S1A".into()),
            ..AnsichtKontext::default()
        }
    }

    #[test]
    fn feedback_needs_an_open_vault() {
        let state = AppState::default();
        let err = sende_feedback(
            &state,
            "Hallo",
            false,
            kontext(),
            FeedbackAnhang::default(),
            "1.2.3",
        )
        .unwrap_err();
        assert!(err.contains("Kein Vault"));
    }

    #[test]
    fn feedback_is_saved_with_version_from_the_shell() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();

        let path = sende_feedback(
            &state,
            "Der Knopf fehlt",
            true,
            kontext(),
            FeedbackAnhang::default(),
            "1.2.3",
        )
        .unwrap();
        let doc = lern_core::frontmatter::read(Path::new(&path)).unwrap();
        assert_eq!(doc.get_str("typ"), Some("feedback"));
        assert_eq!(doc.get_str("sperrt_lernen"), Some("ja"));
        assert_eq!(doc.get_str("ansicht"), Some("lernen"));
        assert_eq!(doc.get_str("app_version"), Some("1.2.3"));
        assert!(path.contains("eingang"));
    }

    #[test]
    fn empty_feedback_gives_a_german_message() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let err = sende_feedback(
            &state,
            "  ",
            false,
            kontext(),
            FeedbackAnhang::default(),
            "1",
        )
        .unwrap_err();
        assert!(err.contains("Bitte"));
    }

    #[test]
    fn ui_context_may_omit_optional_fields() {
        let k: AnsichtKontext = serde_json::from_str(r#"{"ansicht":"heute"}"#).unwrap();
        assert_eq!(k.ansicht, "heute");
        assert_eq!(k.lektion, None);
        let a: FeedbackAnhang = serde_json::from_str("{}").unwrap();
        assert_eq!(a, FeedbackAnhang::default());
        assert!(!a.ist_extern);
    }

    #[test]
    fn feedback_mit_log_haengt_bereinigte_app_log_zeilen_nur_bei_opt_in_an() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        lern_core::applog::schreibe(
            &vault,
            "Probe",
            "pfad C:\\Users\\geheim\\datei.pdf token=sk-proj-1234567890abcdef",
        );
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();

        let ohne = sende_feedback(
            &state,
            "Kleiner Fehler",
            false,
            kontext(),
            FeedbackAnhang::default(),
            "0.8.58",
        )
        .unwrap();
        let ohne_inhalt = std::fs::read_to_string(&ohne).unwrap();
        assert!(!ohne_inhalt.contains("Technische Diagnose"));

        let mit = sende_feedback(
            &state,
            "Kleiner Fehler",
            false,
            kontext(),
            FeedbackAnhang {
                mit_log: true,
                ..FeedbackAnhang::default()
            },
            "0.8.58",
        )
        .unwrap();
        let mit_inhalt = std::fs::read_to_string(&mit).unwrap();
        assert!(mit_inhalt.contains("Technische Diagnose"));
        assert!(mit_inhalt.contains("C:\\Users\\<USER>\\datei.pdf"));
        assert!(!mit_inhalt.contains("geheim"));
        assert!(!mit_inhalt.contains("sk-proj-1234567890abcdef"));

        // Public GitHub feedback (`extern: true`) must never attach app.log even when `mit_log` is true.
        let extern_mit_log = sende_feedback(
            &state,
            "Oeffentlicher Fehler",
            false,
            kontext(),
            FeedbackAnhang {
                mit_log: true,
                ist_extern: true,
                ..FeedbackAnhang::default()
            },
            "0.8.58",
        )
        .unwrap();
        let extern_inhalt = std::fs::read_to_string(&extern_mit_log).unwrap();
        assert!(!extern_inhalt.contains("Technische Diagnose"));
        assert!(!extern_inhalt.contains("App-Log"));
    }

    #[test]
    fn feedback_extern_flag_is_written_only_when_opted_in() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();

        let privat_pfad = sende_feedback(
            &state,
            "Privat",
            false,
            kontext(),
            FeedbackAnhang::default(),
            "1.0.0",
        )
        .unwrap();
        let privat_doc = lern_core::frontmatter::read(Path::new(&privat_pfad)).unwrap();
        assert!(!privat_doc.meta.contains_key("extern"));

        let anhang: FeedbackAnhang =
            serde_json::from_value(serde_json::json!({ "extern": true })).unwrap();
        assert!(anhang.ist_extern);
        let extern_pfad =
            sende_feedback(&state, "Oeffentlich", false, kontext(), anhang, "1.0.0").unwrap();
        let extern_doc = lern_core::frontmatter::read(Path::new(&extern_pfad)).unwrap();
        assert_eq!(
            extern_doc.meta.get("extern").and_then(|v| v.as_bool()),
            Some(true)
        );
    }

    #[test]
    fn attachment_from_the_ui_lands_next_to_the_feedback() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        // Signature plus IHDR of a 2x2 image; the core checks no more than that.
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        png.extend_from_slice(&[0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
        let anhang: FeedbackAnhang = serde_json::from_value(serde_json::json!({
            "art": "fehler",
            "screenshot": base64::engine::general_purpose::STANDARD.encode(&png),
            "screenshot_roh": "%%% kein base64",
            "markierungen": [{"nr": 1, "text": "hier", "ziel": "#knopf",
                              "rahmen": {"x": 1, "y": 2, "b": 3, "h": 4}}]
        }))
        .unwrap();
        let mut k = kontext();
        k.fenster = Some("1280x800".into());
        let path = sende_feedback(&state, "Bild", false, k, anhang, "1").unwrap();
        let doc = lern_core::frontmatter::read(Path::new(&path)).unwrap();
        let id = doc.id().unwrap();
        assert_eq!(doc.get_str("art"), Some("fehler"));
        assert_eq!(doc.get_str("fenster"), Some("1280x800"));
        assert!(doc
            .get_str("betriebssystem")
            .unwrap()
            .starts_with(std::env::consts::OS));
        assert_eq!(
            doc.get_str("screenshot"),
            Some(format!("bilder/{id}.png").as_str())
        );
        assert!(doc
            .get_str("screenshot_hinweis")
            .unwrap()
            .contains("nicht lesbar"));
        assert!(doc.meta.contains_key("markierungen"));
        let bild = Path::new(&path)
            .with_file_name("bilder")
            .join(format!("{id}.png"));
        assert_eq!(std::fs::read(bild).unwrap(), png);
    }

    /// Signature plus IHDR of a 2x2 image; the core checks no more than that.
    fn kleines_png() -> Vec<u8> {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        png.extend_from_slice(&[0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
        png
    }

    #[test]
    fn own_pictures_from_the_ui_land_in_the_file_and_broken_base64_only_costs_itself() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(kleines_png());
        let anhang: FeedbackAnhang = serde_json::from_value(serde_json::json!({
            "anhaenge": ["%%% kein base64", b64],
        }))
        .unwrap();
        let path = sende_feedback(&state, "Vorbild", false, kontext(), anhang, "1").unwrap();
        let doc = lern_core::frontmatter::read(Path::new(&path)).unwrap();
        let id = doc.id().unwrap();
        let liste = doc.meta.get("anhaenge").unwrap().as_sequence().unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(
            liste[0].as_str(),
            Some(format!("bilder/{id}-anhang-2.png").as_str())
        );
        assert!(doc
            .get_str("anhaenge_hinweis")
            .unwrap()
            .starts_with("Bild 1 nicht gespeichert"));
        assert_eq!(doc.body.lines().next(), Some("Vorbild"));
    }

    #[test]
    fn a_dragged_picture_comes_back_as_data_url_and_other_files_with_a_reason() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let bild = dir.path().join("vorbild.png");
        std::fs::write(&bild, kleines_png()).unwrap();
        let url = bild_als_data_url(&bild).unwrap();
        let b64 = url.strip_prefix("data:image/png;base64,").unwrap();
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .unwrap(),
            kleines_png()
        );
        let text = dir.path().join("notiz.txt");
        std::fs::write(&text, "kein Bild").unwrap();
        assert_eq!(
            bild_als_data_url(&text).unwrap_err(),
            "nur PNG, JPG oder WebP"
        );
    }

    #[test]
    fn feedback_bild_lesen_erlaubt_blocks_arbitrary_paths_and_allows_vault_or_drop() {
        let draussen = tempfile::tempdir().unwrap();
        let fremd = draussen.path().join("fremd.png");
        std::fs::write(&fremd, kleines_png()).unwrap();

        let vault_dir = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(vault_dir.path()).unwrap();
        let im_vault = vault_dir.path().join("ok.png");
        std::fs::write(&im_vault, kleines_png()).unwrap();

        let state = AppState::default();
        *state.vault.lock().unwrap() = Some(v);
        let abwurf = AbwurfPfade::default();

        // Outside vault and not dropped: refused.
        assert!(feedback_bild_lesen_erlaubt(&state, &abwurf, &fremd).is_err());
        // Inside vault: allowed.
        assert!(feedback_bild_lesen_erlaubt(&state, &abwurf, &im_vault).is_ok());
        // After native window drop: allowed.
        abwurf.merken(std::slice::from_ref(&fremd));
        assert!(feedback_bild_lesen_erlaubt(&state, &abwurf, &fremd).is_ok());
    }

    #[test]
    fn abwurf_pfade_keeps_all_files_of_large_single_drop() {
        let dir = tempfile::tempdir().unwrap();
        let pfade: Vec<_> = (0..40)
            .map(|i| {
                let p = dir.path().join(format!("blatt-{i:02}.pdf"));
                std::fs::write(&p, b"%PDF-1.4").unwrap();
                p
            })
            .collect();

        let state = AppState::default();
        let abwurf = AbwurfPfade::default();
        abwurf.merken(&pfade);

        // Even the very first file of a >32-file bulk drop must stay allowlisted.
        for p in &pfade {
            assert!(
                erlaubter_abwurf_pfad(&state, &abwurf, p).is_ok(),
                "expected {:?} to remain in AbwurfPfade",
                p
            );
        }
    }

    #[test]
    fn abwurf_pfade_refreshes_known_file_in_bulk_drop_at_max() {
        let dir = tempfile::tempdir().unwrap();
        let alt_behalten = dir.path().join("bekannt.pdf");
        let alt_verdrangt = dir.path().join("alt.pdf");
        std::fs::write(&alt_behalten, b"%PDF").unwrap();
        std::fs::write(&alt_verdrangt, b"%PDF").unwrap();

        let mut zweiter_drop = Vec::with_capacity(AbwurfPfade::MAX);
        zweiter_drop.push(alt_behalten.clone());
        for i in 1..AbwurfPfade::MAX {
            let p = dir.path().join(format!("f-{i:04}.pdf"));
            std::fs::write(&p, b"%PDF").unwrap();
            zweiter_drop.push(p);
        }

        let state = AppState::default();
        let abwurf = AbwurfPfade::default();
        abwurf.merken(&[alt_behalten.clone(), alt_verdrangt.clone()]);
        abwurf.merken(&zweiter_drop);

        // The previously dropped file included again in a MAX-sized bulk drop must stay allowlisted.
        assert!(erlaubter_abwurf_pfad(&state, &abwurf, &alt_behalten).is_ok());
        assert!(erlaubter_abwurf_pfad(&state, &abwurf, zweiter_drop.last().unwrap()).is_ok());
        assert!(erlaubter_abwurf_pfad(&state, &abwurf, &alt_verdrangt).is_err());
    }

    #[test]
    fn the_check_before_sending_gives_the_reason_of_the_core() {
        use base64::Engine;
        let enc = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        assert_eq!(bild_pruefen(&enc(&kleines_png())), Ok(()));
        assert_eq!(
            bild_pruefen(&enc(b"GIF89a....")).unwrap_err(),
            "nur PNG, JPG oder WebP"
        );
        assert_eq!(bild_pruefen("%%%").unwrap_err(), "Bild nicht lesbar");
    }

    #[test]
    fn topics_chapters_and_lessons_can_be_edited() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        seed(dir.path());
        let write = |rel: &str, text: &str| std::fs::write(dir.path().join(rel), text).unwrap();
        write(
            "faecher/F1-ana/themen/T1-grenzwerte.md",
            "---
id: T1
typ: thema
schema: 1
titel: Grenzwerte
kapitel: 1
nr: 1
---
",
        );
        write(
            "faecher/F1-ana/themen/T2-reihen.md",
            "---
id: T2
typ: thema
schema: 1
titel: Reihen
kapitel: 1
nr: 2
---
",
        );
        std::fs::create_dir_all(dir.path().join("faecher/F1-ana/lektionen")).unwrap();
        write(
            "faecher/F1-ana/lektionen/L1-alt.md",
            "---
id: L1
typ: lektion
schema: 1
titel: Alt
fach: F1
herkunft: x
---
",
        );
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let heute = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();

        themen_tauschen_von(&state, "T1", "T2").unwrap();
        kapitel_titel_setzen_von(&state, "F1", 1, "Folgen").unwrap();
        let themen = &faecher_uebersicht_am(&state, heute).unwrap().faecher[0].themen;
        let ids: Vec<&str> = themen.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, ["T2", "T1"]);
        assert_eq!(themen[0].kapitel_titel.as_deref(), Some("Folgen"));

        let err = titel_setzen_von(&state, "lektion", "L1", "Neu").unwrap_err();
        assert!(err.contains("schreibgeschützt"), "{err}");
        assert!(themen_tauschen_von(&state, "T1", "T9").is_err());
    }

    #[test]
    fn faecher_bereit_only_includes_subjects_with_exam_date() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        std::fs::create_dir_all(dir.path().join("faecher/F1-optik")).unwrap();
        std::fs::write(
            dir.path().join("faecher/F1-optik/fach.md"),
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: Optik\ndatum: 2026-12-05\n---\n",
        )
        .unwrap();
        std::fs::create_dir_all(dir.path().join("faecher/F2-research")).unwrap();
        std::fs::write(
            dir.path().join("faecher/F2-research/fach.md"),
            "---\nid: F2\ntyp: fach\nschema: 1\ntitel: Research\n---\n",
        )
        .unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-23T09:00:00+01:00").unwrap();
        let b = faecher_bereit_am(&state, jetzt).unwrap();
        assert_eq!(b.len(), 1);
        assert_eq!(b["F1"].tage_bis, Some(12));
        assert_eq!((b["F1"].muss, b["F1"].bereit, b["F1"].gesehen), (0, 0, 0));
    }

    #[test]
    fn heute_woche_returns_completed_learning_days_from_core() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let e: lern_core::log::Event = serde_json::from_value(serde_json::json!({
            "art": "wb_ansatz",
            "plan": "P1",
            "urteil": "allein",
            "hilfe": 0,
            "t": "2026-11-25T01:00:00+01:00"
        }))
        .unwrap();
        lern_core::log::append(&v.path("sitzungen"), "pc", e).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-25T10:00:00+01:00").unwrap();
        assert_eq!(
            heute_woche_am(&state, jetzt).unwrap(),
            vec![NaiveDate::from_ymd_opt(2026, 11, 24).unwrap()]
        );
    }

    #[test]
    fn web_process_recovery_reloads_first_then_shows_error_page_and_stops_loops() {
        use std::time::{Duration, Instant};

        let t0 = Instant::now();
        let mut r = WebProcessRecovery::default();
        r.on_load_event(true, Some("tauri://localhost/"));
        r.on_load_event(false, Some("tauri://localhost/"));
        assert_eq!(r.last_uri.as_deref(), Some("tauri://localhost/"));

        // First crash reloads automatically.
        assert_eq!(r.on_terminated(t0), WebProcessAction::Reload);

        // Second crash within 10 s shows the fallback error page instead of a dead window.
        assert_eq!(
            r.on_terminated(t0 + Duration::from_secs(3)),
            WebProcessAction::ShowErrorPage
        );

        // A stale LoadEvent::Started or note_uri with the old URI before load_html commits must not unlock a loop.
        r.note_uri("about:blank");
        assert_eq!(r.last_uri.as_deref(), Some("tauri://localhost/"));
        r.note_uri("http://localhost:1420/");
        assert_eq!(r.last_uri.as_deref(), Some("http://localhost:1420/"));
        r.on_load_event(true, Some("tauri://localhost/"));
        assert_eq!(
            r.on_terminated(t0 + Duration::from_secs(4)),
            WebProcessAction::GiveUp
        );

        // Once the error page commits (about:blank), crashing on the error page itself still gives up.
        r.on_load_event(false, Some("about:blank"));
        assert_eq!(
            r.on_terminated(t0 + Duration::from_secs(5)),
            WebProcessAction::GiveUp
        );

        // User clicks "Neu laden" on the shown error page -> navigating to app URI resets error state.
        r.on_load_event(true, Some("tauri://localhost/"));
        assert_eq!(
            r.on_terminated(t0 + Duration::from_secs(6)),
            WebProcessAction::ShowErrorPage
        );

        // After the 10 s cooldown, a new crash after app navigation reloads normally again.
        r.on_load_event(false, Some("about:blank"));
        r.on_load_event(true, Some("tauri://localhost/"));
        r.on_load_event(false, Some("tauri://localhost/"));
        assert_eq!(
            r.on_terminated(t0 + WEB_PROCESS_COOLDOWN),
            WebProcessAction::Reload
        );
    }

    #[test]
    fn web_process_error_html_includes_hint_and_escapes_only_safe_reload_uris() {
        let with_uri = web_process_error_html(Some("tauri://localhost/?a=1&b=\"x\""));
        assert!(with_uri.contains("Ansicht wurde unerwartet beendet"));
        assert!(with_uri.contains("Neu laden"));
        assert!(with_uri.contains(r#"href="tauri://localhost/?a=1&amp;b=&quot;x&quot;""#));
        assert!(!with_uri.contains("<script"));

        let without_uri = web_process_error_html(None);
        assert!(without_uri.contains("Brainfog"));
        assert!(!without_uri.contains("href="));

        // Unsafe or non-app URIs must never become clickable links.
        for bad in [
            "javascript:alert(1)",
            "about:blank",
            "file:///etc/passwd",
            "tauri://localhost/\nfoo",
        ] {
            assert!(
                !web_process_error_html(Some(bad)).contains("href="),
                "unexpected href for {bad:?}"
            );
        }
    }

    fn sync_appstate_befehle_ohne_grund(quelle: &str) -> Vec<(usize, String)> {
        let zeilen: Vec<&str> = quelle.lines().collect();
        let mut treffer = Vec::new();
        for (i, zeile) in zeilen.iter().enumerate() {
            if !zeile.trim_start().starts_with("#[tauri::command") {
                continue;
            }
            let mut fn_idx = i + 1;
            while fn_idx < zeilen.len() {
                let t = zeilen[fn_idx].trim_start();
                if t.is_empty() || t.starts_with("//") || t.starts_with("#[") {
                    fn_idx += 1;
                } else {
                    break;
                }
            }
            if fn_idx >= zeilen.len() {
                continue;
            }
            let mut sig = String::new();
            let mut k = fn_idx;
            while k < zeilen.len() && k < fn_idx + 30 {
                sig.push(' ');
                sig.push_str(zeilen[k].trim());
                if zeilen[k].contains('{') || zeilen[k].contains(';') {
                    break;
                }
                k += 1;
            }
            let Some(fn_pos) = sig.find("fn ") else {
                continue;
            };
            let vor_fn = &sig[..fn_pos];
            if vor_fn.split_whitespace().any(|w| w == "async") {
                continue;
            }
            let nach_fn = &sig[fn_pos + 3..];
            let Some(auf) = nach_fn.find('(') else {
                continue;
            };
            let name = nach_fn[..auf].trim().to_string();
            let mut tiefe = 0usize;
            let mut param_ende = None;
            for (offset, ch) in nach_fn[auf..].char_indices() {
                match ch {
                    '(' => tiefe += 1,
                    ')' => {
                        tiefe -= 1;
                        if tiefe == 0 {
                            param_ende = Some(auf + offset);
                            break;
                        }
                    }
                    _ => {}
                }
            }
            let Some(zu) = param_ende else {
                continue;
            };
            let params = &nach_fn[auf + 1..zu];
            if !params.contains("AppState") {
                continue;
            }

            let hat_grund = |s: &str| {
                let low = s.to_ascii_lowercase();
                low.contains("sync:") || low.contains("synchron:") || low.contains("not async")
            };
            let mut begruendet = false;
            let mut j = i;
            while j > 0 {
                j -= 1;
                let t = zeilen[j].trim_start();
                if t.starts_with("//") {
                    if hat_grund(t) {
                        begruendet = true;
                        break;
                    }
                } else if t.starts_with("#[") {
                    continue;
                } else {
                    break;
                }
            }
            if !begruendet {
                for l in &zeilen[i + 1..fn_idx] {
                    let t = l.trim_start();
                    if t.starts_with("//") && hat_grund(t) {
                        begruendet = true;
                        break;
                    }
                }
            }
            if !begruendet {
                treffer.push((fn_idx + 1, name));
            }
        }
        treffer
    }

    fn sammle_rs_dateien(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
        let mut eintraege: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        eintraege.sort();
        for pfad in eintraege {
            if pfad.is_dir() {
                sammle_rs_dateien(&pfad, out);
            } else if pfad.extension().and_then(|e| e.to_str()) == Some("rs") {
                out.push(pfad);
            }
        }
    }

    #[test]
    fn sync_appstate_befehle_guard_erkennt_beispiele() {
        let attr = concat!("#[tauri::", "command]");
        let beispiel = format!(
            "\
/// Doc without sync reason.
{attr}
pub fn verboten_sync(state: State<'_, AppState>) -> Result<(), String> {{ Ok(()) }}

// sync: runs on main thread to preserve order
{attr}
pub fn erlaubt_sync_en(state: State<'_, AppState>) -> Result<(), String> {{ Ok(()) }}

// synchron: Reihenfolge auf Hauptthread nötig
{attr}
pub fn erlaubt_sync_de(state: State<'_, AppState>) -> Result<(), String> {{ Ok(()) }}

// Not async on purpose: preserves call order
{attr}
pub fn erlaubt_not_async(state: State<'_, AppState>) -> Result<(), String> {{ Ok(()) }}

{attr}
pub async fn erlaubt_async(state: State<'_, AppState>) -> Result<(), String> {{ Ok(()) }}

{attr}
pub fn erlaubt_ohne_appstate(x: String) -> usize {{ x.len() }}
"
        );
        assert_eq!(
            sync_appstate_befehle_ohne_grund(&beispiel),
            vec![(3, "verboten_sync".to_string())]
        );
    }

    #[test]
    fn keine_unbegruendeten_sync_tauri_befehle_mit_appstate() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut dateien = Vec::new();
        sammle_rs_dateien(&src, &mut dateien);
        assert!(!dateien.is_empty());

        let mut verstoessen = Vec::new();
        for pfad in dateien {
            let inhalt = std::fs::read_to_string(&pfad).unwrap();
            for (zeile, name) in sync_appstate_befehle_ohne_grund(&inhalt) {
                let rel = pfad.strip_prefix(&src).unwrap_or(&pfad);
                verstoessen.push(format!("{}:{zeile} {name}", rel.display()));
            }
        }
        assert!(
            verstoessen.is_empty(),
            "Sync #[tauri::command] mit AppState ohne Begründung (// sync: / // synchron: / // Not async) gefunden:\n{}",
            verstoessen.join("\n")
        );
    }

    #[test]
    fn umgestellte_io_befehle_sind_async() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let pruefliste = [
            ("lib.rs", "fenster_farbe"),
            ("buehne.rs", "buehne_link_oeffnen"),
            ("neu.rs", "neu_abhaken"),
            ("bauen.rs", "bau_abbrechen"),
            ("tutor_frei/mod.rs", "tutor_frei_abbrechen"),
            ("geraete.rs", "geraete_pegel_stopp"),
            ("geraete.rs", "geraete_waehlen"),
            ("brett.rs", "brett_wache"),
        ];
        for (datei, name) in pruefliste {
            let inhalt = std::fs::read_to_string(src.join(datei)).unwrap();
            let muster = format!("fn {name}(");
            let mut gefunden = 0usize;
            for zeile in inhalt.lines() {
                let t = zeile.trim_start();
                if (t.starts_with("fn ")
                    || t.starts_with("pub fn ")
                    || t.starts_with("async fn ")
                    || t.starts_with("pub async fn "))
                    && t.contains(&muster)
                {
                    gefunden += 1;
                    assert!(
                        t.starts_with("async fn ") || t.starts_with("pub async fn "),
                        "{datei}: `{t}` muss async fn sein"
                    );
                }
            }
            assert!(gefunden > 0, "{datei}: Befehl `{name}` nicht gefunden");
        }
    }

    #[test]
    fn with_vault_blocking_runs_off_worker_and_handles_missing_vault() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let state = AppState::default();
            let err = with_vault_blocking(&state, |_| Ok(())).await.unwrap_err();
            assert_eq!(err, NO_VAULT);

            let dir = tempfile::tempdir().unwrap();
            Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
            open_vault(&state, dir.path()).unwrap();

            let root = dir.path().to_path_buf();
            let worker_tid = std::thread::current().id();
            let blocking_tid = with_vault_blocking(&state, move |v| {
                assert_eq!(v.root(), root);
                Ok(std::thread::current().id())
            })
            .await
            .unwrap();
            assert_ne!(blocking_tid, worker_tid);
        });
    }

    #[test]
    fn tokio_runtime_provides_large_stack_on_workers_and_blocking_threads() {
        // 4 MB of stack frames exceeds Windows' 1–2 MB default thread stack but fits easily in 16 MB.
        fn tief(rest: usize) -> usize {
            let mut puffer = [0u8; 64 * 1024];
            puffer[0] = (rest & 0xff) as u8;
            let wert = std::hint::black_box(puffer[0]) as usize;
            if rest == 0 {
                wert
            } else {
                wert.wrapping_add(tief(rest - 1))
            }
        }

        let rt = baue_tokio_runtime().expect("16 MB Tokio runtime");
        let worker_summe = rt.block_on(async { rt.spawn(async { tief(64) }).await.unwrap() });
        let blocking_summe = rt.block_on(async { rt.spawn_blocking(|| tief(64)).await.unwrap() });
        assert!(worker_summe > 0);
        assert!(blocking_summe > 0);
    }

    #[cfg(unix)]
    #[test]
    fn applet_hinter_einem_symlink_aus_dem_vault_laeuft_nicht() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let quelle = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/applet/test-applet");
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let ziel = dir.path().join("applets/test-feder");
        std::os::unix::fs::symlink(&quelle, &ziel).unwrap();
        assert_eq!(applet_daten(&state, "test-feder").unwrap(), None);

        std::fs::remove_file(&ziel).unwrap();
        std::fs::create_dir(&ziel).unwrap();
        for name in ["meta.json", "applet.js"] {
            std::fs::copy(quelle.join(name), ziel.join(name)).unwrap();
        }
        assert!(applet_daten(&state, "test-feder").unwrap().is_some());
        for key in ["..", "../applets/test-feder", "/etc", "a/b"] {
            assert_eq!(applet_daten(&state, key).unwrap(), None, "{key}");
        }
    }

    #[test]
    fn oversized_pictures_are_refused_before_decoding() {
        let fehler = bild_pruefen(&"%".repeat(4 * 1024 * 1024)).unwrap_err();
        assert!(fehler.contains("zu groß"), "{fehler}");
    }

    #[test]
    fn app_sprache_defaults_to_de_and_normalizes_inputs() {
        let state = AppState::default();
        assert_eq!(aktuelle_sprache(&state), "de");
        assert_eq!(app_sprache_setzen_auf(&state, "en"), "en");
        assert_eq!(aktuelle_sprache(&state), "en");
        assert_eq!(app_sprache_setzen_auf(&state, "EN-US"), "en");
        assert_eq!(aktuelle_sprache(&state), "en");
        assert_eq!(app_sprache_setzen_auf(&state, "fr"), "de");
        assert_eq!(aktuelle_sprache(&state), "de");
    }

    #[test]
    fn ipc_errors_localize_between_de_and_en() {
        let state = AppState::default();
        assert_eq!(aktueller_vault(&state).unwrap_err(), NO_VAULT);
        assert_eq!(
            lektion_handeln(&state, Aktion::Uhr, 0.0).unwrap_err(),
            AblaufFehler::NichtGestartet.meldung("de")
        );

        app_sprache_setzen_auf(&state, "en");
        assert_eq!(aktueller_vault(&state).unwrap_err(), "No vault is open.");
        assert_eq!(
            lektion_handeln(&state, Aktion::Uhr, 0.0).unwrap_err(),
            AblaufFehler::NichtGestartet.meldung("en")
        );

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();

        assert_eq!(
            lektion_starten_mit(&state, "nicht-gueltig", None, None, 0.0).unwrap_err(),
            "Invalid lesson ID."
        );
        let id = Id::new().to_string();
        assert_eq!(
            lektion_starten_mit(&state, &id, Some("unbekannt"), None, 0.0).unwrap_err(),
            "Unknown level \"unbekannt\"."
        );
        assert_eq!(
            lektion_starten_mit(&state, &id, None, Some("tiefer"), 0.0).unwrap_err(),
            "Unknown depth \"tiefer\"."
        );
        assert_eq!(
            weiter_starten(&state, chrono::Local::now().fixed_offset(), 0.0).unwrap_err(),
            "There is no lesson to continue yet."
        );
        assert_eq!(
            with_vault(&state, |_| Err::<(), _>(lern_core::Error::Rejected(
                "the mock exam must be running".into()
            )))
            .unwrap_err(),
            "The mock exam is not running."
        );
        assert_eq!(
            dateien::ordner_von(&state, Id::new()).unwrap_err(),
            "This vault is not set up on this device."
        );

        app_sprache_setzen_auf(&state, "de");
        assert_eq!(
            lektion_starten_mit(&state, "nicht-gueltig", None, None, 0.0).unwrap_err(),
            "Ungültige Lektions-ID."
        );
        assert_eq!(
            lektion_starten_mit(&state, &id, Some("unbekannt"), None, 0.0).unwrap_err(),
            "Unbekannte Stufe \"unbekannt\"."
        );
    }

    fn warte_auf_treffer(
        state: &AppState,
        suche: &str,
        timeout: std::time::Duration,
        bedingung: impl Fn(&[lern_core::index::Hit]) -> bool,
    ) -> Vec<lern_core::index::Hit> {
        let start = std::time::Instant::now();
        loop {
            let treffer = state
                .such_index
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .as_ref()
                .and_then(|idx| idx.search_fast(suche, 10).ok())
                .unwrap_or_default();
            if bedingung(&treffer) {
                return treffer;
            }
            assert!(
                start.elapsed() < timeout,
                "Index-Suche nach {suche:?} erfüllte Bedingung nicht innerhalb {timeout:?}; letzter Stand: {treffer:?}"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    #[test]
    fn oeffnen_und_wachen_startet_index_wache_asynchron_und_wechselt_sauber() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        app.manage(buehne::BuehneState::default());
        app.manage(brett::BrettState::default());
        app.manage(tutor::AusgabenWacheState::default());
        let app = app.handle();
        let state = app.state::<AppState>();

        let dir_a = tempfile::tempdir().unwrap();
        Vault::init(dir_a.path()).unwrap();
        std::fs::create_dir_all(dir_a.path().join("notizen")).unwrap();
        std::fs::write(
            dir_a.path().join("notizen/a.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: notiz\nschema: 1\ntitel: A\n---\nQuantenmechanik_Alpha\n",
        )
        .unwrap();

        let dir_b = tempfile::tempdir().unwrap();
        Vault::init(dir_b.path()).unwrap();
        std::fs::create_dir_all(dir_b.path().join("notizen")).unwrap();
        std::fs::write(
            dir_b.path().join("notizen/b.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: notiz\nschema: 1\ntitel: B\n---\nThermodynamik_Beta\n",
        )
        .unwrap();

        oeffnen_und_wachen(app, dir_a.path()).unwrap();
        let treffer_a = warte_auf_treffer(
            &state,
            "Quantenmechanik_Alpha",
            std::time::Duration::from_secs(5),
            |t| t.iter().any(|h| h.pfad == "notizen/a.md"),
        );
        assert_eq!(treffer_a[0].pfad, "notizen/a.md");

        // Wait until background watcher is attached, then verify live FS edit reaches shared WAL index.
        let wache_start = std::time::Instant::now();
        while state.index_wache.lock().unwrap().is_none() {
            assert!(
                wache_start.elapsed() < std::time::Duration::from_secs(5),
                "index_wache wurde nicht gestartet"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        std::fs::write(
            dir_a.path().join("notizen/live.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1C\ntyp: notiz\nschema: 1\ntitel: Live\n---\nSuperposition_LiveWatch\n",
        )
        .unwrap();
        warte_auf_treffer(
            &state,
            "Superposition_LiveWatch",
            std::time::Duration::from_secs(5),
            |t| t.iter().any(|h| h.pfad == "notizen/live.md"),
        );

        // Switching to Vault B cleanly replaces both watcher and shared SQLite handle.
        oeffnen_und_wachen(app, dir_b.path()).unwrap();
        warte_auf_treffer(
            &state,
            "Thermodynamik_Beta",
            std::time::Duration::from_secs(5),
            |t| t.iter().any(|h| h.pfad == "notizen/b.md"),
        );
        let alt_treffer = state
            .such_index
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .search_fast("Quantenmechanik_Alpha", 10)
            .unwrap();
        assert!(
            alt_treffer.is_empty(),
            "alter Vault darf im neuen Index nicht auftauchen: {alt_treffer:?}"
        );

        // Reset (used on Backup-Restore and App-Exit) drops watcher and SQLite handle cleanly.
        index_zuruecksetzen(&state);
        assert!(state.index_wache.lock().unwrap().is_none());
        assert!(state.such_index.lock().unwrap().is_none());
    }

    #[test]
    fn index_zuruecksetzen_verwirft_veralteten_pfad_update() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        let app = app.handle();
        let state = app.state::<AppState>();

        let dir_a = tempfile::tempdir().unwrap();
        let vault_a = Vault::init(dir_a.path()).unwrap();
        std::fs::write(
            dir_a.path().join("fremd.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1D\ntyp: notiz\nschema: 1\ntitel: Fremd\n---\nAltVaultText\n",
        )
        .unwrap();
        let dir_b = tempfile::tempdir().unwrap();
        Vault::init(dir_b.path()).unwrap();

        open_vault(&state, dir_a.path()).unwrap();
        let gen_vorher = state.index_gen.load(Ordering::Acquire);

        // Hold `such_index` while Vault A is still active so `index_pfad_aktualisieren` passes
        // `aktuelle_index_gen` and spawns its blocking task, then switch to Vault B mid-flight.
        let such_guard = state.such_index.lock().unwrap();
        index_pfad_aktualisieren(
            &state,
            vault_a.clone(),
            std::path::PathBuf::from("fremd.md"),
        );

        let app_bg = app.clone();
        let pfad_b = dir_b.path().to_path_buf();
        let wechsel = std::thread::spawn(move || {
            open_vault(&app_bg.state::<AppState>(), &pfad_b).unwrap();
        });
        let warte_start = std::time::Instant::now();
        while state.index_gen.load(Ordering::Acquire) == gen_vorher {
            assert!(
                warte_start.elapsed() < std::time::Duration::from_secs(5),
                "open_vault hat index_gen nicht erhoeht"
            );
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        drop(such_guard);
        wechsel.join().unwrap();

        // Also test a delayed `index_wache_starten` carrying Vault A after Vault B is open.
        index_wache_starten(app, vault_a);
        std::thread::sleep(std::time::Duration::from_millis(80));
        assert!(
            state.such_index.lock().unwrap().is_none(),
            "veraltetes Update oder verspaeteter Start darf keinen Handle fuer alten Vault oeffnen"
        );
        assert!(
            state.index_wache.lock().unwrap().is_none(),
            "verspaetetes index_wache_starten darf keinen Watcher fuer alten Vault starten"
        );
    }

    #[test]
    fn hintergrund_stoppen_stops_all_background_states_and_is_noop_when_idle() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        app.manage(tutor::TutorState::default());
        app.manage(bauen::BauState::default());
        app.manage(schreiben::SchreibState::default());
        app.manage(vorlesung_aufnahme::VorlesungState::default());
        app.manage(vorlesung_text::TextState::default());
        app.manage(podcast::PodcastState::default());
        app.manage(sprache::SpracheState::default());
        app.manage(kamera::KameraState::default());
        #[cfg(feature = "sprache")]
        app.manage(live::LiveState::default());
        let handle = app.handle();

        // Calling on completely idle state must be a fast no-op.
        hintergrund_stoppen(handle);

        // Smoke-check that active camera permission and liveblick session are cleared too.
        let kamera = handle.state::<kamera::KameraState>();
        tauri::async_runtime::block_on(kamera::kamera_freigabe_setzen(kamera, true)).unwrap();
        tauri::async_runtime::block_on(liveblick::liveblick_starten(
            handle.state::<AppState>(),
            liveblick::Quelle::Blatt,
        ))
        .unwrap();

        hintergrund_stoppen(handle);

        let lb_status =
            tauri::async_runtime::block_on(liveblick::liveblick_status(handle.state::<AppState>()))
                .unwrap();
        assert_eq!(lb_status.quelle, None);
    }
}
