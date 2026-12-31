//! Backup (F-BAK2) and sync as Tauri commands. The rules (daily rhythm, cleanup, conflict
//! handling) live in `lern_core::backup` and `lern_core::sync`; this only finds the folders,
//! reads the clock and translates the errors a user can run into.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, FixedOffset, Local};
use lern_core::backup::{self, BackupNeu, BackupStatus};
use lern_core::sync::{
    self, AenderungsWache, Anlass, Ausgang, AutoStand, AutoTakt, Hindernis, PullOutcome,
    SyncErgebnis, SyncStand,
};
use lern_core::Vault;
use tauri::{Emitter, Manager, State};

use crate::{aktueller_vault, AppState, SelbsttestState};

const GIT_FEHLT_TEXT: &str = "Git ist nicht installiert oder nicht im PATH. Backup und Sync brauchen es (git-scm.com, danach die App neu starten).";
const GIT_FEHLT_TEXT_EN: &str = "Git is not installed or not in PATH. Backup and sync require it (git-scm.com, then restart the app).";

/// Errors from backup and sync in the language of the window; anything unexpected stays as the
/// core words it.
pub(crate) fn sicherung_err_fuer(sprache: &str, e: lern_core::Error) -> String {
    sicherung_text_fuer(sprache, &e.to_string())
}

/// [`sicherung_err_fuer`] for an error that is only text by now (e.g. sent to the sync worker).
pub(crate) fn sicherung_text_fuer(sprache: &str, text: &str) -> String {
    let text = text.to_string();
    if text == sync::GIT_FEHLT {
        return crate::ipc_fehler(sprache, GIT_FEHLT_TEXT, GIT_FEHLT_TEXT_EN);
    }
    let bekannt = [
        (
            "is not a git repository",
            "Der Vault ist noch kein Git-Repository. Backup und Sync brauchen eins.",
            "This vault is not a Git repository yet. Backup and sync require one.",
        ),
        (
            "no remote `origin`",
            "Für den Sync ist kein Ziel (Remote `origin`) eingerichtet.",
            "No sync destination (remote `origin`) is configured.",
        ),
        (
            "has no commit yet",
            "Im Vault ist noch nichts committet, es gibt nichts zu sichern.",
            "Nothing has been committed in the vault yet; there is nothing to back up.",
        ),
        (
            "a merge is still open",
            "Ein Abgleich ist noch offen: erst die Konflikte lösen.",
            "A merge is still open: please resolve the conflicts first.",
        ),
    ];
    if let Some(dateien) = text.strip_prefix("conflict markers are still in: ") {
        return crate::ipc_fehler(
            sprache,
            format!("In diesen Dateien stehen noch Konfliktmarken: {dateien}"),
            format!("Conflict markers remain in these files: {dateien}"),
        );
    }
    if let Some(dateien) = text.strip_prefix("conflict without markers in: ") {
        return crate::ipc_fehler(
            sprache,
            format!(
                "Diese Dateien wurden auf beiden Seiten geändert oder gelöscht und lassen sich nicht zusammenführen: {dateien}. Entscheide in Git, welche Fassung gilt (`git add` oder `git rm`)."
            ),
            format!(
                "These files were modified or deleted on both sides and cannot be merged automatically: {dateien}. Decide in Git which version to keep (`git add` or `git rm`)."
            ),
        );
    }
    if let Some((_, de, en)) = bekannt.iter().find(|(muster, _, _)| text.contains(muster)) {
        return crate::ipc_fehler(sprache, *de, *en);
    }
    match sync::hindernis(&text) {
        Hindernis::Beschaeftigt => {
            crate::ipc_fehler(sprache, BESCHAEFTIGT_TEXT, BESCHAEFTIGT_TEXT_EN)
        }
        Hindernis::Offline => crate::ipc_fehler(sprache, OFFLINE_TEXT, OFFLINE_TEXT_EN),
        Hindernis::Anderes => text,
    }
}

const BESCHAEFTIGT_TEXT: &str =
    "Gerade gleicht schon ein anderer Vorgang ab oder Git ist beschäftigt. In einem Moment klappt es.";
const BESCHAEFTIGT_TEXT_EN: &str =
    "Another sync is already running or Git is busy. Please try again in a moment.";
const OFFLINE_TEXT: &str =
    "Der Server ist gerade nicht erreichbar. Deine Änderungen bleiben hier und werden später abgeglichen.";
const OFFLINE_TEXT_EN: &str =
    "The server is currently unreachable. Your changes stay safe here and will sync later.";

/// Environment variable with another app data folder, for test instances. Tauri finds the
/// normal folder through the Windows API, so `APPDATA` does not move it. Without this variable
/// nothing differs for the installed app.
pub(crate) const DATEN_VARIABLE: &str = "LERN_APP_DATEN";

fn daten_ordner_aus(
    variable: Option<std::ffi::OsString>,
    standard: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<PathBuf, String> {
    match variable.filter(|v| !v.is_empty()) {
        Some(v) => Ok(PathBuf::from(v)),
        None => standard(),
    }
}

/// The app's data folder: `update-stand.json` and the backups live here, not in the vault.
pub(crate) fn daten_ordner<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<PathBuf, String> {
    daten_ordner_aus(std::env::var_os(DATEN_VARIABLE), || {
        app.path().app_data_dir().map_err(|e| {
            crate::ipc_fehler(
                crate::sprache_von(app),
                format!("Datenordner nicht gefunden: {e}"),
                format!("Data folder not found: {e}"),
            )
        })
    })
}

/// `<app data>/backups`; the automatic backups of each vault get their own folder below it.
pub(crate) fn backup_basis(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(daten_ordner(app)?.join("backups"))
}

pub(crate) fn auto_ordner(basis: &Path, vault: &Vault, sprache: &str) -> Result<PathBuf, String> {
    backup::auto_ordner(basis, vault).map_err(|e| sicherung_err_fuer(sprache, e))
}

// The vault is cloned out of the state, so a backup or a slow network does not hold the
// lock that every other command needs.

pub fn backup_status_in(
    state: &AppState,
    basis: &Path,
    jetzt: DateTime<FixedOffset>,
) -> Result<BackupStatus, String> {
    let sprache = crate::aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    let dir = auto_ordner(basis, &vault, sprache)?;
    backup::backup_status(vault.root(), &dir, jetzt).map_err(|e| sicherung_err_fuer(sprache, e))
}

pub fn backup_jetzt_in(state: &AppState, basis: &Path) -> Result<BackupNeu, String> {
    // The ref of the saved state has one name (`refs/lern/stand`), so backups, sync and a restore
    // run one after the other.
    let sprache = crate::aktuelle_sprache(state);
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let vault = aktueller_vault(state)?;
    let dir = auto_ordner(basis, &vault, sprache)?;
    backup::backup_jetzt(vault.root(), &dir, Local::now().date_naive())
        .map_err(|e| sicherung_err_fuer(sprache, e))
}

/// The daily backup of `vault`, one after the other with the others (see [`backup_jetzt_in`]).
pub fn auto_backup_in(state: &AppState, basis: &Path, vault: &Vault) -> Result<(), String> {
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    // Only for the log, so German like the rest of it.
    let dir = auto_ordner(basis, vault, "de")?;
    let neu =
        backup::auto_backup_heute(vault.root(), &dir).map_err(|e| sicherung_err_fuer("de", e))?;
    if let Some(grund) = neu.and_then(|n| n.ohne_stand) {
        eprintln!("Automatisches Backup ohne nicht committete Änderungen: {grund}");
    }
    Ok(())
}

/// The daily automatic backup when a vault is opened. Runs on a blocking worker so opening
/// the vault stays fast; a failure only shows up later as an old backup in `backup_status`.
pub fn auto_backup_starten(app: &tauri::AppHandle, vault: Vault) {
    let Ok(basis) = backup_basis(app) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = auto_backup_in(&app.state::<AppState>(), &basis, &vault) {
            eprintln!("Automatisches Backup fehlgeschlagen: {e}");
        }
    });
}

pub fn sync_status_von(state: &AppState) -> Result<SyncStand, String> {
    let sprache = crate::aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    sync::stand(vault.root()).map_err(|e| sicherung_err_fuer(sprache, e))
}

pub fn sync_jetzt_von(state: &AppState) -> Result<SyncErgebnis, String> {
    let sprache = crate::aktuelle_sprache(state);
    sync_jetzt_roh(state).map_err(|roh| sicherung_text_fuer(sprache, &roh))
}

/// "Jetzt abgleichen" with git's own words on failure, so the worker can still sort them with
/// [`sync::hindernis`]; [`sicherung_text_fuer`] words them for the window.
fn sync_jetzt_roh(state: &AppState) -> Result<SyncErgebnis, String> {
    // Not the vault lock: a slow network must not hold up everything else (see above). This
    // one only keeps a restore from running through the middle of the sync.
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let vault = aktueller_vault(state)?;
    sync::sync_jetzt(vault.root(), "sync").map_err(|e| e.to_string())
}

// ---- Automatic sync ----
//
// One worker thread per app: it syncs on opening a vault, a minute after the last change, every
// five minutes, and once more when the app quits. When is decided by `sync::AutoTakt`, whether
// by `sync::auto_sperre`; this only wires them to the clock, the file watcher and the window.

/// The event the sign in the sidebar listens to; the payload is an [`AutoStand`].
pub const AUTO_EREIGNIS: &str = "auto-sync";
/// How long quitting waits for the last sync. Closing must stay quick; what does not make it
/// stays committed or uncommitted in the vault and goes with the next start.
pub const SCHLUSS_GRENZE: Duration = Duration::from_secs(5);
/// Commit message of the automatic runs, so the history shows which sync was not a click.
const AUTO_NACHRICHT: &str = "auto-sync";

pub(crate) enum Botschaft {
    Vault(Vault),
    Aenderung,
    /// The switch changed: decide again, and run at once if it is on now.
    Schalter,
    /// "Jetzt abgleichen" ran: show its outcome, and the regular run starts over. Carries git's
    /// error text if it failed, so a failure is shown and retried like one of the automatic runs.
    NachHand(Option<String>),
    /// App is shutting down: stop the worker before `lern-schluss-sync` runs.
    Beenden,
}

/// Managed by the app: the channel to the worker and what the sign shows now.
#[derive(Default)]
pub struct AutoSync {
    tx: Mutex<Option<Sender<Botschaft>>>,
    stand: Mutex<Option<AutoStand>>,
    /// Signals `lern-auto-sync` to exit without starting another `auto_lauf`.
    stopp: Mutex<Option<Arc<AtomicBool>>>,
}

impl AutoSync {
    pub(crate) fn senden(&self, b: Botschaft) {
        if let Some(tx) = self.tx.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            let _ = tx.send(b);
        }
    }
}

/// A development or test instance never syncs on its own: the live mode (`tauri dev`, a debug
/// build), every instance with its own data folder (live mode and UI test set
/// [`DATEN_VARIABLE`]) and the self-test after an update. The live copy may hold the real
/// vault's remote, so this does not rely on the copy having no `.git`.
fn testinstanz_aus(
    debug_build: bool,
    daten_variable: Option<std::ffi::OsString>,
    selbsttest: bool,
) -> bool {
    debug_build || daten_variable.is_some_and(|v| !v.is_empty()) || selbsttest
}

pub(crate) fn ist_testinstanz<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    testinstanz_aus(
        cfg!(debug_assertions),
        std::env::var_os(DATEN_VARIABLE),
        app.try_state::<SelbsttestState>()
            .is_some_and(|s| s.0.is_some()),
    )
}

/// How one automatic run ended, for the bookkeeping of the worker.
#[derive(Debug, PartialEq, Eq)]
enum Lauf {
    /// Not allowed for this vault (see [`sync::AutoAus`]).
    Aus,
    /// A change, but nothing for the remote (the sync's own merge, ignored files).
    NichtsZuTun,
    Ende(Ausgang),
}

fn zuletzt(root: &Path) -> Option<String> {
    sync::letzter_abgleich(root).map(|t| t.to_rfc3339())
}

/// One automatic run for `vault`, reporting every state on the way through `melden`. The single
/// way the automatic sync reaches git, so the checks of [`sync::auto_sperre`] come first here,
/// also for the run when quitting.
fn auto_lauf(
    state: &AppState,
    vault: &Vault,
    anlass: Anlass,
    testinstanz: bool,
    melden: &dyn Fn(&AutoStand),
) -> Lauf {
    let root = vault.root();
    let sprache = crate::aktuelle_sprache(state);
    match sync::auto_sperre(root, testinstanz) {
        Ok(Some(grund)) => {
            melden(&AutoStand::Aus { grund });
            return Lauf::Aus;
        }
        Ok(None) => {}
        Err(e) => return fehlgeschlagen(root, &e.to_string(), sprache, melden),
    }
    // An open merge waits for the learner: committing a resolution half done is worse than
    // waiting. "Jetzt abgleichen" finishes it once the markers are gone.
    match sync::stand(root) {
        Ok(s) if !s.konflikte.is_empty() => {
            melden(&AutoStand::Konflikt {
                dateien: s.konflikte.into_iter().map(|k| k.path).collect(),
            });
            return Lauf::Ende(Ausgang::Fertig);
        }
        Ok(_) => {}
        Err(e) => return fehlgeschlagen(root, &e.to_string(), sprache, melden),
    }
    if anlass == Anlass::Aenderung {
        match sync::lokal_offen(root) {
            Ok(true) => {}
            Ok(false) => {
                melden(&AutoStand::Synchron {
                    zuletzt: zuletzt(root),
                    offen: false,
                });
                return Lauf::NichtsZuTun;
            }
            Err(e) => return fehlgeschlagen(root, &e.to_string(), sprache, melden),
        }
    }
    melden(&AutoStand::Laeuft);
    let ergebnis = {
        // One after the other with backups and a restore, see `sync_jetzt_von`.
        let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
        // Unattended: no sign-in window every five minutes, no ssh question that would hold
        // the lock for ever.
        sync::sync_jetzt_unbeaufsichtigt(root, AUTO_NACHRICHT)
    };
    match ergebnis {
        Ok(SyncErgebnis {
            geholt: PullOutcome::Conflicts(k),
            ..
        }) => {
            melden(&AutoStand::Konflikt {
                dateien: k.into_iter().map(|k| k.path).collect(),
            });
            Lauf::Ende(Ausgang::Fertig)
        }
        Ok(_) => {
            melden(&AutoStand::Synchron {
                zuletzt: zuletzt(root),
                offen: false,
            });
            Lauf::Ende(Ausgang::Fertig)
        }
        Err(e) => fehlgeschlagen(root, &e.to_string(), sprache, melden),
    }
}

/// `roh`: the error as git and the core word it, which [`sync::hindernis`] sorts.
fn fehlgeschlagen(root: &Path, roh: &str, sprache: &str, melden: &dyn Fn(&AutoStand)) -> Lauf {
    let grund = sync::hindernis(roh);
    let text = sicherung_text_fuer(sprache, roh);
    let stand = match grund {
        Hindernis::Beschaeftigt | Hindernis::Offline => AutoStand::Wartet { grund, text },
        // e.g. a merge another process left open: the sign shows the files, not git's words
        Hindernis::Anderes => match sync::stand(root) {
            Ok(s) if !s.konflikte.is_empty() => AutoStand::Konflikt {
                dateien: s.konflikte.into_iter().map(|k| k.path).collect(),
            },
            _ => AutoStand::Fehler { text },
        },
    };
    melden(&stand);
    Lauf::Ende(Ausgang::Hindernis(grund))
}

/// What the sign shows after "Jetzt abgleichen", and how the regular run counts it. `fehler`:
/// git's words if it failed. A failure the automatic sync would not even try (no git, switched
/// off) shows why it is off; the button itself reports the error.
fn nach_hand(
    root: &Path,
    testinstanz: bool,
    fehler: Option<&str>,
    sprache: &str,
    melden: &dyn Fn(&AutoStand),
) -> Ausgang {
    let Some(roh) = fehler else {
        melden(&anzeige(root, testinstanz, sprache));
        return Ausgang::Fertig;
    };
    if let Ok(Some(grund)) = sync::auto_sperre(root, testinstanz) {
        melden(&AutoStand::Aus { grund });
        return Ausgang::Fertig;
    }
    match fehlgeschlagen(root, roh, sprache, melden) {
        Lauf::Ende(ausgang) => ausgang,
        Lauf::Aus | Lauf::NichtsZuTun => Ausgang::Fertig,
    }
}

/// What the sign shows without running a sync, e.g. after "Jetzt abgleichen". `offen` asks git,
/// since a change may have come in during the sync.
fn anzeige(root: &Path, testinstanz: bool, sprache: &str) -> AutoStand {
    match sync::auto_sperre(root, testinstanz) {
        Ok(Some(grund)) => return AutoStand::Aus { grund },
        Ok(None) => {}
        Err(e) => {
            return AutoStand::Fehler {
                text: sicherung_err_fuer(sprache, e),
            }
        }
    }
    match sync::stand(root) {
        Ok(s) if !s.konflikte.is_empty() => AutoStand::Konflikt {
            dateien: s.konflikte.into_iter().map(|k| k.path).collect(),
        },
        Ok(_) => match sync::lokal_offen(root) {
            Ok(offen) => AutoStand::Synchron {
                zuletzt: zuletzt(root),
                offen,
            },
            Err(e) => AutoStand::Fehler {
                text: sicherung_err_fuer(sprache, e),
            },
        },
        Err(e) => AutoStand::Fehler {
            text: sicherung_err_fuer(sprache, e),
        },
    }
}

/// Hands the opened vault to the worker, starting it the first time. Called on every open.
pub fn auto_sync_starten<R: tauri::Runtime>(app: &tauri::AppHandle<R>, vault: Vault) {
    let Some(auto) = app.try_state::<AutoSync>() else {
        return;
    };
    let mut tx = auto.tx.lock().unwrap_or_else(|e| e.into_inner());
    if tx.is_none() {
        let (sender, rx) = mpsc::channel();
        let stopp = Arc::new(AtomicBool::new(false));
        let worker_stopp = Arc::clone(&stopp);
        let app = app.clone();
        let fuer_wache = sender.clone();
        let gestartet = std::thread::Builder::new()
            .name("lern-auto-sync".into())
            .spawn(move || arbeiten(&app, &rx, &fuer_wache, &worker_stopp));
        if let Err(e) = gestartet {
            eprintln!("Automatischer Sync startet nicht: {e}");
            return;
        }
        *auto.stopp.lock().unwrap_or_else(|e| e.into_inner()) = Some(stopp);
        *tx = Some(sender);
    }
    if let Some(tx) = tx.as_ref() {
        let _ = tx.send(Botschaft::Vault(vault));
    }
}

/// Signals `lern-auto-sync` to stop so it cannot race with shutdown sync (`lern-schluss-sync`).
pub(crate) fn auto_sync_stoppen<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(auto) = app.try_state::<AutoSync>() else {
        return;
    };
    // Lock order `tx` -> `stopp` matches `auto_sync_starten`.
    let sender = auto.tx.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(flag) = auto.stopp.lock().unwrap_or_else(|e| e.into_inner()).take() {
        flag.store(true, Ordering::SeqCst);
    }
    if let Some(tx) = sender {
        let _ = tx.send(Botschaft::Beenden);
    }
}

fn arbeiten<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    rx: &mpsc::Receiver<Botschaft>,
    tx: &Sender<Botschaft>,
    stopp: &AtomicBool,
) {
    let testinstanz = ist_testinstanz(app);
    let melden = |s: &AutoStand| {
        let auto = app.state::<AutoSync>();
        let mut stand = auto.stand.lock().unwrap_or_else(|e| e.into_inner());
        if stand.as_ref() != Some(s) {
            *stand = Some(s.clone());
            let _ = app.emit(AUTO_EREIGNIS, s);
        }
    };
    let mut vault: Option<Vault> = None;
    let mut wache: Option<AenderungsWache> = None;
    let mut takt = AutoTakt::neu(Instant::now());
    loop {
        if stopp.load(Ordering::SeqCst) {
            return;
        }
        let warten = match vault {
            Some(_) => takt.naechster().saturating_duration_since(Instant::now()),
            None => Duration::from_secs(3600),
        };
        match rx.recv_timeout(warten) {
            Ok(Botschaft::Vault(v)) => {
                // the old vault's watch first, so its last events cannot count for the new one
                drop(wache.take());
                let tx = tx.clone();
                wache = AenderungsWache::start(v.root(), move || {
                    let _ = tx.send(Botschaft::Aenderung);
                })
                .inspect_err(|e| eprintln!("Automatischer Sync ohne Dateiwache: {e}"))
                .ok();
                vault = Some(v);
                takt = AutoTakt::neu(Instant::now());
            }
            Ok(Botschaft::Aenderung) => {
                takt.aenderung(Instant::now());
                let auto = app.state::<AutoSync>();
                let jetzt = auto.stand.lock().unwrap_or_else(|e| e.into_inner()).clone();
                if let Some(AutoStand::Synchron {
                    zuletzt,
                    offen: false,
                }) = jetzt
                {
                    melden(&AutoStand::Synchron {
                        zuletzt,
                        offen: true,
                    });
                }
            }
            Ok(Botschaft::Schalter) => takt = AutoTakt::neu(Instant::now()),
            Ok(Botschaft::NachHand(fehler)) => {
                if let Some(v) = &vault {
                    let sprache = crate::sprache_von(app);
                    let ausgang =
                        nach_hand(v.root(), testinstanz, fehler.as_deref(), sprache, &melden);
                    let jetzt = Instant::now();
                    takt.gelaufen(jetzt, jetzt, ausgang);
                }
            }
            Ok(Botschaft::Beenden) => return,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if stopp.load(Ordering::SeqCst) {
            return;
        }
        let Some(v) = &vault else { continue };
        let begonnen = Instant::now();
        let Some(anlass) = takt.faellig(begonnen) else {
            continue;
        };
        match auto_lauf(&app.state::<AppState>(), v, anlass, testinstanz, &melden) {
            Lauf::Aus => takt.gelaufen(begonnen, Instant::now(), Ausgang::Fertig),
            Lauf::NichtsZuTun => takt.nichts_zu_tun(begonnen),
            Lauf::Ende(ausgang) => takt.gelaufen(begonnen, Instant::now(), ausgang),
        }
    }
}

/// The last sync when the app quits, at most [`SCHLUSS_GRENZE`]. The window is gone by then,
/// so the wait is not seen. Only if there is something to send (`Anlass::Aenderung`): quitting
/// does not wait for the network just to look.
pub fn beim_beenden<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    // Stop `lern-auto-sync` first so it cannot start another sync or hold `.git/index.lock`
    // while `lern-schluss-sync` runs.
    auto_sync_stoppen(app);
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(vault) = aktueller_vault(&state) else {
        return;
    };
    let testinstanz = ist_testinstanz(app);
    let (fertig, warte) = mpsc::channel();
    let app = app.clone();
    let gestartet = std::thread::Builder::new()
        .name("lern-schluss-sync".into())
        .spawn(move || {
            auto_lauf(
                &app.state::<AppState>(),
                &vault,
                Anlass::Aenderung,
                testinstanz,
                &|_| {},
            );
            let _ = fertig.send(());
        });
    if gestartet.is_ok() {
        let _ = warte.recv_timeout(SCHLUSS_GRENZE);
    }
}

// async: bundling, verifying and the network take a moment and must not freeze the window.

#[tauri::command]
pub async fn backup_status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BackupStatus, String> {
    backup_status_in(&state, &backup_basis(&app)?, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn backup_jetzt(app: tauri::AppHandle) -> Result<BackupNeu, String> {
    let basis = backup_basis(&app)?;
    tauri::async_runtime::spawn_blocking(move || backup_jetzt_in(&app.state::<AppState>(), &basis))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sync_status(state: State<'_, AppState>) -> Result<SyncStand, String> {
    sync_status_von(&state)
}

#[tauri::command]
pub async fn sync_jetzt(
    app: tauri::AppHandle,
    auto: State<'_, AutoSync>,
) -> Result<SyncErgebnis, String> {
    let sprache = crate::sprache_von(&app);
    let ergebnis =
        tauri::async_runtime::spawn_blocking(move || sync_jetzt_roh(&app.state::<AppState>()))
            .await
            .map_err(|e| e.to_string())?;
    auto.senden(Botschaft::NachHand(ergebnis.as_ref().err().cloned()));
    ergebnis.map_err(|roh| sicherung_text_fuer(sprache, &roh))
}

/// What the sign in the sidebar shows; `None` until a vault is open.
#[tauri::command]
pub async fn auto_sync_stand(auto: State<'_, AutoSync>) -> Result<Option<AutoStand>, String> {
    Ok(auto.stand.lock().unwrap_or_else(|e| e.into_inner()).clone())
}

/// The switch "Automatisch synchronisieren" of this device.
#[tauri::command]
pub async fn auto_sync_an(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(sync::auto_an(aktueller_vault(&state)?.root()))
}

#[tauri::command]
pub async fn auto_sync_setzen(
    state: State<'_, AppState>,
    auto: State<'_, AutoSync>,
    an: bool,
) -> Result<bool, String> {
    let vault = aktueller_vault(&state)?;
    sync::auto_setzen(vault.root(), an).map_err(|e| e.to_string())?;
    auto.senden(Botschaft::Schalter);
    Ok(sync::auto_an(vault.root()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::sync::AutoAus;

    fn git(dir: &Path, args: &[&str]) {
        let ok = sync::git_command()
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    fn git_bare(dir: &Path, args: &[&str]) {
        let ok = sync::git_command()
            .arg("--git-dir")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn the_data_folder_moves_only_with_the_variable() {
        let standard = || Ok(PathBuf::from("echt"));
        assert_eq!(daten_ordner_aus(None, standard).unwrap(), Path::new("echt"));
        assert_eq!(
            daten_ordner_aus(Some("".into()), standard).unwrap(),
            Path::new("echt"),
            "an empty variable counts as not set"
        );
        assert_eq!(
            daten_ordner_aus(Some("test".into()), || Err("nicht gefragt".into())).unwrap(),
            Path::new("test")
        );
    }

    #[test]
    fn missing_git_is_explained_in_german() {
        let text = sicherung_err_fuer("de", lern_core::Error::Git(sync::GIT_FEHLT.into()));
        assert_eq!(text, GIT_FEHLT_TEXT);
        assert!(!text.contains("  "), "no run of spaces: {text}");
        assert!(text.ends_with("neu starten)."), "{text}");
        let andere = sicherung_err_fuer("de", lern_core::Error::Git("etwas anderes".into()));
        assert_eq!(andere, "etwas anderes");
    }

    #[test]
    fn commands_need_an_open_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let state = AppState::default();
        let jetzt = Local::now().fixed_offset();
        assert!(backup_status_in(&state, tmp.path(), jetzt).is_err());
        assert!(backup_jetzt_in(&state, tmp.path()).is_err());
        assert!(sync_status_von(&state).is_err());
        assert!(sync_jetzt_von(&state).is_err());
    }

    /// `schritt` must not get past a held `git_lauf`: the ref of the saved state has one name,
    /// so a backup beside a sync, another backup or a restore would take it away from them.
    fn wartet_auf_git_lauf(state: &AppState, schritt: impl FnOnce() + Send) {
        use std::sync::atomic::{AtomicBool, Ordering};
        let fertig = AtomicBool::new(false);
        std::thread::scope(|s| {
            let lauf = state.git_lauf.lock().unwrap();
            s.spawn(|| {
                schritt();
                fertig.store(true, Ordering::SeqCst);
            });
            // Long enough for a backup of this small vault to finish if nothing holds it back.
            std::thread::sleep(std::time::Duration::from_secs(2));
            assert!(
                !fertig.load(Ordering::SeqCst),
                "the backup ran past the lock"
            );
            drop(lauf);
        });
        assert!(fertig.load(Ordering::SeqCst));
    }

    #[test]
    fn backups_take_turns_with_sync_and_restore() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        Vault::init(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-q", "-m", "init"]);
        let state = AppState::default();
        open_vault(&state, &root).unwrap();
        let basis = tmp.path().join("backups");

        wartet_auf_git_lauf(&state, || {
            backup_jetzt_in(&state, &basis).unwrap();
        });
        wartet_auf_git_lauf(&state, || {
            crate::update_sichern_nach(&state, &basis, "0.5.0").unwrap();
        });
        let vault = aktueller_vault(&state).unwrap();
        wartet_auf_git_lauf(&state, || {
            auto_backup_in(&state, &tmp.path().join("auto"), &vault).unwrap();
        });
    }

    fn kopf(dir: &Path, rev: &str) -> String {
        let mut cmd = sync::git_command();
        if dir.join(".git").exists() {
            cmd.arg("-C").arg(dir);
        } else {
            cmd.arg("--git-dir").arg(dir);
        }
        let out = cmd.args(["rev-parse", rev]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// A vault `name` below `tmp` with a bare remote `tmp/remote.git`, pushed once.
    fn vault_mit_remote(tmp: &Path, name: &str) -> (PathBuf, PathBuf) {
        let bare = tmp.join("remote.git");
        std::fs::create_dir_all(&bare).unwrap();
        git_bare(&bare, &["init", "-q", "--bare", "-b", "main"]);
        let root = tmp.join(name);
        Vault::init(&root).unwrap();
        std::fs::write(root.join("notiz.md"), "a\nb\nc\n").unwrap();
        git(&root, &["init", "-q", "-b", "main"]);
        for (k, v) in [
            ("user.name", "t"),
            ("user.email", "t@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            git(&root, &["config", k, v]);
        }
        git(&root, &["remote", "add", "origin", bare.to_str().unwrap()]);
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-q", "-m", "init"]);
        git(&root, &["push", "-q", "-u", "origin", "main"]);
        (root, bare)
    }

    /// Runs one automatic run and returns it with every state it reported.
    fn lauf(state: &AppState, anlass: Anlass, testinstanz: bool) -> (Lauf, Vec<AutoStand>) {
        let vault = aktueller_vault(state).unwrap();
        let gemeldet = std::cell::RefCell::new(Vec::new());
        let l = auto_lauf(state, &vault, anlass, testinstanz, &|s| {
            gemeldet.borrow_mut().push(s.clone())
        });
        (l, gemeldet.into_inner())
    }

    #[test]
    fn test_instances_are_known_by_build_data_folder_and_self_test() {
        assert!(!testinstanz_aus(false, None, false), "the installed app");
        assert!(!testinstanz_aus(false, Some("".into()), false));
        assert!(
            testinstanz_aus(true, None, false),
            "tauri dev, the live mode"
        );
        assert!(
            testinstanz_aus(false, Some("C:/live/app-daten".into()), false),
            "live mode and UI test set their own data folder"
        );
        assert!(
            testinstanz_aus(false, None, true),
            "the self-test after an update"
        );
    }

    #[test]
    fn the_live_copy_never_pushes_even_with_the_real_remote() {
        let tmp = tempfile::tempdir().unwrap();
        // the copy carries the remote of the real vault, the worst case
        let (root, bare) = vault_mit_remote(tmp.path(), "vault-kopie");
        std::fs::write(tmp.path().join(sync::LIVE_MARKE), "C:/echter/vault\n").unwrap();
        let state = AppState::default();
        open_vault(&state, &root).unwrap();
        std::fs::write(root.join("im-test.md"), "nur in der Kopie\n").unwrap();
        let (remote, lokal) = (kopf(&bare, "main"), kopf(&root, "HEAD"));

        for anlass in [Anlass::Takt, Anlass::Aenderung] {
            let (l, gemeldet) = lauf(&state, anlass, false);
            assert_eq!(l, Lauf::Aus);
            assert_eq!(
                gemeldet,
                vec![AutoStand::Aus {
                    grund: AutoAus::LiveKopie
                }]
            );
        }
        assert_eq!(kopf(&bare, "main"), remote, "nothing pushed");
        assert_eq!(kopf(&root, "HEAD"), lokal, "nothing committed");
        assert_eq!(
            anzeige(&root, false, "de"),
            AutoStand::Aus {
                grund: AutoAus::LiveKopie
            }
        );
    }

    #[test]
    fn a_test_instance_never_syncs_on_its_own() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, bare) = vault_mit_remote(tmp.path(), "vault");
        let state = AppState::default();
        open_vault(&state, &root).unwrap();
        std::fs::write(root.join("neu.md"), "x\n").unwrap();
        let remote = kopf(&bare, "main");
        let (l, gemeldet) = lauf(&state, Anlass::Takt, true);
        assert_eq!(l, Lauf::Aus);
        assert_eq!(
            gemeldet,
            vec![AutoStand::Aus {
                grund: AutoAus::Testinstanz
            }]
        );
        assert_eq!(kopf(&bare, "main"), remote);
    }

    #[test]
    fn the_automatic_run_syncs_changes_and_skips_when_there_are_none() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, bare) = vault_mit_remote(tmp.path(), "vault");
        let state = AppState::default();
        open_vault(&state, &root).unwrap();

        // switched off on this device
        sync::auto_setzen(&root, false).unwrap();
        assert_eq!(lauf(&state, Anlass::Takt, false).0, Lauf::Aus);
        sync::auto_setzen(&root, true).unwrap();

        std::fs::write(root.join("neu.md"), "x\n").unwrap();
        let (l, gemeldet) = lauf(&state, Anlass::Aenderung, false);
        assert_eq!(l, Lauf::Ende(Ausgang::Fertig));
        assert_eq!(gemeldet[0], AutoStand::Laeuft);
        assert!(
            matches!(
                &gemeldet[1],
                AutoStand::Synchron {
                    zuletzt: Some(_),
                    offen: false
                }
            ),
            "{gemeldet:?}"
        );
        assert_eq!(kopf(&bare, "main"), kopf(&root, "HEAD"), "pushed");

        // nothing new: no network for a change that was only the sync's own
        let (l, gemeldet) = lauf(&state, Anlass::Aenderung, false);
        assert_eq!(l, Lauf::NichtsZuTun);
        assert!(!gemeldet.contains(&AutoStand::Laeuft));
        // the regular run asks the remote anyway
        assert_eq!(
            lauf(&state, Anlass::Takt, false).0,
            Lauf::Ende(Ausgang::Fertig)
        );
    }

    #[test]
    fn the_automatic_run_waits_while_git_is_busy_or_offline() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, _bare) = vault_mit_remote(tmp.path(), "vault");
        let state = AppState::default();
        open_vault(&state, &root).unwrap();
        std::fs::write(root.join("neu.md"), "x\n").unwrap();

        let sperre = root.join(".git").join("index.lock");
        std::fs::write(&sperre, "").unwrap();
        let (l, gemeldet) = lauf(&state, Anlass::Aenderung, false);
        assert_eq!(l, Lauf::Ende(Ausgang::Hindernis(Hindernis::Beschaeftigt)));
        assert_eq!(
            gemeldet.last(),
            Some(&AutoStand::Wartet {
                grund: Hindernis::Beschaeftigt,
                text: BESCHAEFTIGT_TEXT.into()
            })
        );
        std::fs::remove_file(&sperre).unwrap();

        // `.invalid` never resolves (RFC 2606), with or without a network
        git(
            &root,
            &[
                "remote",
                "set-url",
                "origin",
                "https://nicht-da.invalid/vault.git",
            ],
        );
        let (l, gemeldet) = lauf(&state, Anlass::Aenderung, false);
        assert_eq!(l, Lauf::Ende(Ausgang::Hindernis(Hindernis::Offline)));
        assert_eq!(
            gemeldet.last(),
            Some(&AutoStand::Wartet {
                grund: Hindernis::Offline,
                text: OFFLINE_TEXT.into()
            })
        );
    }

    #[test]
    fn a_conflict_stops_the_automatic_sync_until_it_is_resolved_by_hand() {
        let tmp = tempfile::tempdir().unwrap();
        let (a, bare) = vault_mit_remote(tmp.path(), "a");
        let b = tmp.path().join("b");
        git(
            tmp.path(),
            &["clone", "-q", bare.to_str().unwrap(), b.to_str().unwrap()],
        );
        git(&b, &["config", "user.name", "b"]);
        git(&b, &["config", "user.email", "b@example.invalid"]);
        git(&b, &["config", "commit.gpgsign", "false"]);
        std::fs::write(b.join("notiz.md"), "a\nvon b\nc\n").unwrap();
        sync::sync_jetzt(&b, "b").unwrap();

        let state = AppState::default();
        open_vault(&state, &a).unwrap();
        std::fs::write(a.join("notiz.md"), "a\nvon a\nc\n").unwrap();
        let konflikt = AutoStand::Konflikt {
            dateien: vec!["notiz.md".into()],
        };
        let (l, gemeldet) = lauf(&state, Anlass::Aenderung, false);
        assert_eq!(l, Lauf::Ende(Ausgang::Fertig));
        assert_eq!(gemeldet.last(), Some(&konflikt));

        // resolved in the file, but not confirmed: the automatic sync does not commit it
        std::fs::write(a.join("notiz.md"), "a\nbeide\nc\n").unwrap();
        let vorher = kopf(&a, "HEAD");
        let (_, gemeldet) = lauf(&state, Anlass::Takt, false);
        assert_eq!(gemeldet, vec![konflikt]);
        assert_eq!(kopf(&a, "HEAD"), vorher);
        assert_eq!(
            anzeige(&a, false, "de"),
            AutoStand::Konflikt {
                dateien: vec!["notiz.md".into()]
            }
        );

        // "Jetzt abgleichen" finishes it, then all is well again
        sync_jetzt_von(&state).unwrap();
        assert!(matches!(
            anzeige(&a, false, "de"),
            AutoStand::Synchron { .. }
        ));
    }

    /// "Jetzt abgleichen" as the command runs it, then what the worker makes of it.
    fn von_hand(
        state: &AppState,
        root: &Path,
    ) -> (Result<SyncErgebnis, String>, Ausgang, Vec<AutoStand>) {
        let roh = sync_jetzt_roh(state);
        let gemeldet = std::cell::RefCell::new(Vec::new());
        let sprache = crate::aktuelle_sprache(state);
        let ausgang = nach_hand(
            root,
            false,
            roh.as_ref().err().map(String::as_str),
            sprache,
            &|s| gemeldet.borrow_mut().push(s.clone()),
        );
        (roh, ausgang, gemeldet.into_inner())
    }

    #[test]
    fn sync_by_hand_reports_its_real_outcome() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, _bare) = vault_mit_remote(tmp.path(), "vault");
        let state = AppState::default();
        open_vault(&state, &root).unwrap();

        let (ergebnis, ausgang, gemeldet) = von_hand(&state, &root);
        assert!(ergebnis.is_ok());
        assert_eq!(ausgang, Ausgang::Fertig);
        assert!(
            matches!(gemeldet[..], [AutoStand::Synchron { offen: false, .. }]),
            "{gemeldet:?}"
        );
        // a change after the sync is still waiting, the sign says so
        std::fs::write(root.join("danach.md"), "x\n").unwrap();
        assert!(matches!(
            anzeige(&root, false, "de"),
            AutoStand::Synchron { offen: true, .. }
        ));

        // offline: waits and tries again soon, not "Fertig"
        git(
            &root,
            &[
                "remote",
                "set-url",
                "origin",
                "https://nicht-da.invalid/vault.git",
            ],
        );
        let (ergebnis, ausgang, gemeldet) = von_hand(&state, &root);
        assert!(ergebnis.is_err());
        assert_eq!(ausgang, Ausgang::Hindernis(Hindernis::Offline));
        assert_eq!(
            gemeldet,
            vec![AutoStand::Wartet {
                grund: Hindernis::Offline,
                text: OFFLINE_TEXT.into()
            }]
        );

        // a remote that is gone: an error, shown as one
        let weg = tmp.path().join("gibt-es-nicht.git");
        git(
            &root,
            &["remote", "set-url", "origin", weg.to_str().unwrap()],
        );
        let (ergebnis, ausgang, gemeldet) = von_hand(&state, &root);
        let text = ergebnis.unwrap_err();
        assert_eq!(ausgang, Ausgang::Hindernis(Hindernis::Anderes));
        assert_eq!(
            gemeldet,
            vec![AutoStand::Fehler {
                text: sicherung_text_fuer("de", &text)
            }]
        );
        assert_eq!(
            sync_jetzt_von(&state).unwrap_err(),
            sicherung_text_fuer("de", &text)
        );

        // the button and the sign speak the language of the window
        crate::app_sprache_setzen_auf(&state, "en");
        git(
            &root,
            &[
                "remote",
                "set-url",
                "origin",
                "https://nicht-da.invalid/vault.git",
            ],
        );
        assert_eq!(sync_jetzt_von(&state).unwrap_err(), OFFLINE_TEXT_EN);
        let (_, _, gemeldet) = von_hand(&state, &root);
        assert_eq!(
            gemeldet,
            vec![AutoStand::Wartet {
                grund: Hindernis::Offline,
                text: OFFLINE_TEXT_EN.into()
            }]
        );
        let gemeldet = std::cell::RefCell::new(Vec::new());
        let vault = aktueller_vault(&state).unwrap();
        auto_lauf(&state, &vault, Anlass::Takt, false, &|s| {
            gemeldet.borrow_mut().push(s.clone())
        });
        assert_eq!(
            gemeldet.into_inner().last(),
            Some(&AutoStand::Wartet {
                grund: Hindernis::Offline,
                text: OFFLINE_TEXT_EN.into()
            })
        );
        git(&root, &["remote", "remove", "origin"]);
        assert_eq!(
            sync_jetzt_von(&state).unwrap_err(),
            "No sync destination (remote `origin`) is configured."
        );

        // switched off on this device: the sign says why, the button reports the error
        sync::auto_setzen(&root, false).unwrap();
        let (_, ausgang, gemeldet) = von_hand(&state, &root);
        assert_eq!(ausgang, Ausgang::Fertig);
        assert_eq!(
            gemeldet,
            vec![AutoStand::Aus {
                grund: AutoAus::Schalter
            }]
        );
    }

    #[test]
    fn busy_and_offline_are_explained_in_german() {
        assert_eq!(
            sicherung_err_fuer("de", lern_core::Error::Git(sync::SYNC_LAEUFT.into())),
            BESCHAEFTIGT_TEXT
        );
        assert_eq!(
            sicherung_err_fuer("de", lern_core::Error::Git(
                "git fetch origin: fatal: unable to access 'https://x/': Could not resolve host: x"
                    .into()
            )),
            OFFLINE_TEXT
        );
    }

    #[test]
    fn backup_now_then_status_outside_the_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        Vault::init(&root).unwrap();
        let state = AppState::default();
        open_vault(&state, &root).unwrap();
        let basis = tmp.path().join("daten").join("backups");
        let jetzt = Local::now().fixed_offset();

        // no git yet: German errors, a status that warns
        let err = backup_jetzt_in(&state, &basis).unwrap_err();
        assert!(err.contains("kein Git-Repository"), "{err}");
        let s = backup_status_in(&state, &basis, jetzt).unwrap();
        assert!(s.warnung && s.letztes.is_none() && s.uncommitted.is_none());
        let stand = sync_status_von(&state).unwrap();
        assert!(!stand.git);
        assert!(sync_jetzt_von(&state)
            .unwrap_err()
            .contains("kein Git-Repository"));

        git(&root, &["init", "-q", "-b", "main"]);
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-q", "-m", "init"]);
        let neu = backup_jetzt_in(&state, &basis).unwrap();
        assert!(Path::new(&neu.eintrag.pfad).starts_with(&basis));
        assert!(Path::new(&neu.eintrag.pfad).is_file());
        let s = backup_status_in(&state, &basis, jetzt).unwrap();
        assert_eq!(s.letztes, Some(neu.eintrag));
        assert!(!s.warnung);
        assert_eq!(s.uncommitted, Some(0));

        let stand = sync_status_von(&state).unwrap();
        assert!(stand.git && !stand.remote);
        assert!(sync_jetzt_von(&state).unwrap_err().contains("kein Ziel"));
    }

    #[test]
    fn beim_beenden_stops_auto_sync_worker_before_shutdown_sync() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        let vault = Vault::init(&root).unwrap();

        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        app.manage(AutoSync::default());
        let handle = app.handle();
        open_vault(&handle.state::<AppState>(), &root).unwrap();

        auto_sync_starten(handle, vault);
        let stopp_flag = {
            let auto = handle.state::<AutoSync>();
            assert!(auto.tx.lock().unwrap().is_some());
            let flag = auto
                .stopp
                .lock()
                .unwrap()
                .clone()
                .expect("stopp flag must be initialized");
            flag
        };
        assert!(!stopp_flag.load(Ordering::SeqCst));

        beim_beenden(handle);

        let auto = handle.state::<AutoSync>();
        assert!(
            stopp_flag.load(Ordering::SeqCst),
            "lern-auto-sync must receive stop signal before lern-schluss-sync"
        );
        assert!(auto.tx.lock().unwrap().is_none());
        assert!(auto.stopp.lock().unwrap().is_none());
    }
}
