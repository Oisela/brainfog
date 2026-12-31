//! Safety around app updates (S2) as Tauri commands: the check at the first start of a new
//! version, the list of backups and putting one back into the vault. The rules live in
//! `lern_core::startpruefung` and `lern_core::backup::wiederherstellen`; this only finds the
//! files, reads the clock and the app version, and translates errors.

use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, Local};
use lern_core::backup::wiederherstellen::{self, Wiederhergestellt, Wiederherstellbar};
use lern_core::startpruefung::{
    self, Pruefung, Rueckfall, StartBericht, StartMarke, UpdateStand, VaultOrt,
};
use lern_core::Vault;
use tauri::{Listener, State};

use crate::sicherung::{auto_ordner, backup_basis, daten_ordner, sicherung_err_fuer};
use crate::tutor::TutorState;
use crate::{aktueller_vault, beende_lektion, lade_vault, AppState};

/// `<app data>/update-stand.json`: survives updates, since the installer leaves that folder.
fn stand_datei(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(daten_ordner(app)?.join("update-stand.json"))
}

/// The vault to check: the open one, else the one of the last start. After an update that
/// broke opening, the window has none open, but the check must still look at it.
fn vault_pfad(state: &AppState, stand: &UpdateStand) -> Option<PathBuf> {
    aktueller_vault(state)
        .ok()
        .map(|v| v.root().to_path_buf())
        .or_else(|| stand.vault.as_ref().map(|o| PathBuf::from(&o.pfad)))
}

/// Delay before a fast-path start refreshes the vault baseline in the background.
const BASIS_VERZOEGERUNG: std::time::Duration = std::time::Duration::from_secs(5);

pub fn start_in(
    state: &AppState,
    datei: &Path,
    basis: &Path,
    version: &str,
    jetzt: DateTime<FixedOffset>,
) -> StartBericht {
    let stand = UpdateStand::lade(datei);
    start_in_mit_stand(state, stand, datei, basis, version, jetzt)
}

fn start_in_mit_stand(
    state: &AppState,
    stand: UpdateStand,
    datei: &Path,
    basis: &Path,
    version: &str,
    jetzt: DateTime<FixedOffset>,
) -> StartBericht {
    let pfad = vault_pfad(state, &stand);
    let pruefung = pfad
        .as_deref()
        .map_or(Pruefung::KeinVault, startpruefung::pruefe_vault);
    let ort = match (&pfad, &pruefung) {
        (Some(p), Pruefung::Fehler(_)) => Some(VaultOrt {
            pfad: p.display().to_string(),
            backups: Vault::open(p)
                .ok()
                .and_then(|v| auto_ordner(basis, &v, "de").ok())
                .map(|b| b.display().to_string()),
        }),
        _ => None,
    };
    let (mut neu, bericht) = startpruefung::nach_start(stand, version, pruefung, jetzt);
    if ort.is_some() {
        neu.vault = ort;
    }
    // Not saving only costs the comparison next time; the start itself must go on.
    if let Err(e) = neu.speichere(datei) {
        eprintln!("Update-Stand nicht gespeichert: {e}");
    }
    bericht
}

/// Fast path when `version` already ran without an open finding: returns the cached report
/// without scanning the vault and signals `true` so the caller defers the baseline refresh.
fn start_oder_schnell(
    state: &AppState,
    datei: &Path,
    basis: &Path,
    version: &str,
    jetzt: DateTime<FixedOffset>,
) -> (StartBericht, bool) {
    let stand = UpdateStand::lade(datei);
    if let Some(bericht) = startpruefung::schneller_bericht(&stand, version) {
        return (bericht, true);
    }
    (
        start_in_mit_stand(state, stand, datei, basis, version, jetzt),
        false,
    )
}

async fn start_async<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    datei: PathBuf,
    basis: PathBuf,
    version: String,
    jetzt: DateTime<FixedOffset>,
    verzoegerung: std::time::Duration,
) -> Result<(StartBericht, Option<tauri::async_runtime::JoinHandle<()>>), String> {
    let app_clone = app.clone();
    let datei_clone = datei.clone();
    let basis_clone = basis.clone();
    let version_clone = version.clone();
    let (bericht, nachholen) = tauri::async_runtime::spawn_blocking(move || {
        start_oder_schnell(
            &tauri::Manager::state::<AppState>(&app_clone),
            &datei_clone,
            &basis_clone,
            &version_clone,
            jetzt,
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    let hintergrund = nachholen.then(|| {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(verzoegerung).await;
            let _ = tauri::async_runtime::spawn_blocking(move || {
                let _ = start_in(
                    &tauri::Manager::state::<AppState>(&app),
                    &datei,
                    &basis,
                    &version,
                    Local::now().fixed_offset(),
                );
            })
            .await;
        })
    });
    Ok((bericht, hintergrund))
}

/// Start parameter that goes back to the previous version at once: the way out when even the
/// shell crashes before it could count two failed starts (`brainfog --vorige-version`).
pub const VORIGE_VERSION_FLAG: &str = "--vorige-version";

/// Whether this start asks for the previous version: the flag, or Shift held while the app
/// opens. The key is the way out for someone who cannot type a start parameter (a desktop icon).
pub fn vorige_gewuenscht(args: &[std::ffi::OsString], shift_gehalten: bool) -> bool {
    shift_gehalten || args.iter().any(|a| a == VORIGE_VERSION_FLAG)
}

/// Whether Shift is down right now. Only Windows can be asked without a window or an extra
/// dependency; elsewhere the flag is the way (`false`).
#[cfg(windows)]
fn shift_gehalten() -> bool {
    // The import library is named here so a release link does not depend on what else pulls it in.
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(vkey: i32) -> i16;
    }
    const VK_SHIFT: i32 = 0x10;
    // SAFETY: plain user32 call with a constant key code; it reads state and has no side effects.
    // The high bit (negative `i16`) means "down now".
    unsafe { GetAsyncKeyState(VK_SHIFT) < 0 }
}

#[cfg(not(windows))]
fn shift_gehalten() -> bool {
    false
}

fn marke_datei(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(daten_ordner(app)?.join("start-marke.json"))
}

/// Counts this start in `marke` and returns the version to go back to, if any (#1316).
pub fn start_zaehlen(marke: &Path, stand: &Path, version: &str, erzwingen: bool) -> Option<String> {
    let mut m = StartMarke::lade(marke);
    let stand = UpdateStand::lade(stand);
    let ziel = m.beim_start(
        version,
        startpruefung::vorige_version(&stand, version),
        erzwingen,
    );
    // Without the count the next start simply counts from one again; the start must go on.
    if let Err(e) = m.speichere(marke) {
        eprintln!("Start-Marke nicht gespeichert: {e}");
    }
    ziel
}

/// Held for the whole life of the process; the OS lets go of it when the process ends, even
/// after a crash. A start that cannot take it runs beside another one (a second click while
/// the app loads) and must not count as a failed start.
static LAEUFT: std::sync::OnceLock<std::fs::File> = std::sync::OnceLock::new();

/// Whether this is the only running instance; takes the lock in `datei` if so.
pub fn einzige_instanz(datei: &Path) -> bool {
    let Ok(f) = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(datei)
    else {
        // Without the lock file count as before rather than never going back.
        return true;
    };
    if f.try_lock().is_err() {
        return false;
    }
    let _ = LAEUFT.set(f);
    true
}

/// First thing at every start, before the window exists: counts the start and, after two
/// starts of this version that never reached "Start ok", installs the version before it.
/// Synchronous on purpose: a version that crashes right after setup would kill a background
/// download and snapshot halfway. On success the app restarts into the old version; if it
/// fails (offline), this start goes on and the next one tries again.
/// A test build has no update channel and is never replaced.
pub fn sicherer_start(app: &tauri::AppHandle) {
    // An event, not a command: the page asks for the restart once its update is installed.
    let handle = app.clone();
    app.listen(NEUSTART_EREIGNIS, move |_| neustart(&handle));
    if crate::sicherung::ist_testinstanz(app) {
        return;
    }
    let (Ok(marke), Ok(stand), Ok(daten)) = (marke_datei(app), stand_datei(app), daten_ordner(app))
    else {
        return;
    };
    if !einzige_instanz(&daten.join("start-marke.lock")) {
        return;
    }
    let version = app.package_info().version.to_string();
    let args: Vec<_> = std::env::args_os().collect();
    let erzwingen = vorige_gewuenscht(&args, shift_gehalten());
    let Some(ziel) = start_zaehlen(&marke, &stand, &version, erzwingen) else {
        if erzwingen {
            eprintln!("Vorige Version gewünscht ({VORIGE_VERSION_FLAG} oder Umschalttaste): keine ältere bekannt.");
        }
        return;
    };
    if let Err(e) = vor_rueckfall_sichern(app, &stand, &ziel) {
        // Like the second click in the settings: installing does not touch the vault.
        eprintln!("Sicherung vor dem Rückfall fehlgeschlagen: {e}");
    }
    if let Err(e) = tauri::async_runtime::block_on(installiere_version(app, &ziel)) {
        eprintln!("Rückfall fehlgeschlagen: {e}");
        // No hint for a way back that did not happen.
        let mut m = StartMarke::lade(&marke);
        m.rueckfall = None;
        let _ = m.speichere(&marke);
        return;
    }
    match appimage_starten() {
        // The event loop does not run yet, so there is nothing to ask for an orderly exit.
        Ok(true) => {
            app.cleanup_before_exit();
            std::process::exit(0);
        }
        Ok(false) => app.restart(),
        // Installed all the same: this start goes on, the next one is the older version.
        Err(e) => eprintln!("Neustart nach dem Rückfall fehlgeschlagen: {e}"),
    }
}

/// The snapshot "vor Update" of the vault of the last start; at this point no vault is open.
fn vor_rueckfall_sichern(app: &tauri::AppHandle, stand: &Path, ziel: &str) -> Result<(), String> {
    let stand = UpdateStand::lade(stand);
    let pfad = stand.vault.ok_or("kein Vault bekannt")?.pfad;
    let vault = Vault::open(Path::new(&pfad)).map_err(|e| e.to_string())?;
    let dest = auto_ordner(&backup_basis(app)?, &vault, "de")?;
    let state = tauri::Manager::state::<AppState>(app);
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    lern_core::backup::snapshot_vor_update(vault.root(), &dest, ziel).map_err(|e| e.to_string())?;
    Ok(())
}

/// Resets the count of failed starts in `marke`; a way back not yet shown stays.
fn start_bestaetigen(marke: &Path, version: &str) -> Result<Option<Rueckfall>, String> {
    let mut m = StartMarke::lade(marke);
    let r = m.start_ok(version);
    m.speichere(marke).map_err(|e| e.to_string())?;
    Ok(r)
}

/// The UI drew its first frame. Returns the automatic way back not yet shown, if any.
#[tauri::command]
pub async fn start_ok(app: tauri::AppHandle) -> Result<Option<Rueckfall>, String> {
    start_bestaetigen(&marke_datei(&app)?, &app.package_info().version.to_string())
}

/// The page sends this after installing an update (`app/src/update/neustart.ts`).
const NEUSTART_EREIGNIS: &str = "update-neustart";

/// Restarts into the installed version. If that fails the app stays open, and the page tells
/// the user after a while to restart by hand.
fn neustart(app: &tauri::AppHandle) {
    // A planned restart is neither a failed start nor a crash.
    if let Err(e) = marke_datei(app)
        .and_then(|m| start_bestaetigen(&m, &app.package_info().version.to_string()))
    {
        eprintln!("Start-Marke nicht bereinigt: {e}");
    }
    crate::absturz::beim_beenden(app);
    match appimage_starten() {
        Ok(true) => app.exit(0),
        // Like `app.restart()`, but also delivers the exit events when called on the main thread.
        Ok(false) => app.request_restart(),
        Err(e) => {
            eprintln!("Neustart fehlgeschlagen: {e}");
            crate::absturz::marker_wiederherstellen(app);
        }
    }
}

/// Waits until process `$1` is gone, then becomes the program `$2`. After 30 s it starts anyway:
/// a process that hangs while quitting must not keep the app from coming back.
#[cfg(target_os = "linux")]
const WARTE_UND_STARTE: &str = r#"n=0
while kill -0 "$1" 2>/dev/null && [ "$n" -lt 150 ]; do sleep 0.2; n=$((n+1)); done
exec "$2""#;

/// Starts the AppImage once process `pid` has ended. `tauri::process::restart` starts it while
/// the old one still runs, hands down paths into the old mount, and quits even if that failed.
/// No arguments: `--vorige-version` must not apply to the version just installed.
#[cfg(target_os = "linux")]
fn appimage_befehl(
    appimage: &Path,
    pid: u32,
    appdir: Option<&Path>,
    umgebung: impl Iterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
) -> Result<std::process::Command, String> {
    use std::os::unix::{fs::PermissionsExt, process::CommandExt};
    use std::process::Stdio;

    // Checked here, because nobody is left to report it once the app has quit.
    let meta = std::fs::metadata(appimage).map_err(|e| format!("{}: {e}", appimage.display()))?;
    if !meta.is_file() || meta.permissions().mode() & 0o111 == 0 {
        return Err(format!("{} ist nicht ausführbar", appimage.display()));
    }
    let mut c = std::process::Command::new("/bin/sh");
    c.args(["-c", WARTE_UND_STARTE, "sh", &pid.to_string()])
        .arg(appimage)
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    if let Some(appdir) = appdir.filter(|a| a.is_absolute()) {
        for (name, wert) in umgebung {
            let (alt, rest): (Vec<_>, Vec<_>) =
                std::env::split_paths(&wert).partition(|p| p.starts_with(appdir));
            if alt.is_empty() {
                continue;
            }
            match std::env::join_paths(&rest) {
                Ok(w) if !w.is_empty() => c.env(name, w),
                _ => c.env_remove(name),
            };
        }
    }
    Ok(c)
}

/// Keeps every open file but stdio from the children started from now on. The AppImage runtime
/// leaves a pipe and a folder of its mount open for inheritance, and the old mount stays for as
/// long as any process holds them.
#[cfg(target_os = "linux")]
fn dateien_nicht_vererben() {
    extern "C" {
        fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    }
    const F_SETFD: i32 = 2;
    const FD_CLOEXEC: i32 = 1;
    let Ok(offen) = std::fs::read_dir("/proc/self/fd") else {
        return;
    };
    for fd in offen
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok())
        .filter(|fd| *fd > 2)
    {
        // SAFETY: only sets a flag; a descriptor closed in the meantime just returns an error.
        unsafe { fcntl(fd, F_SETFD, FD_CLOEXEC) };
    }
}

/// `false`: not running from an AppImage, so Tauri's own restart is the way.
#[cfg(target_os = "linux")]
fn appimage_starten() -> Result<bool, String> {
    // A second click while the app is quitting must not start a second instance.
    static GESTARTET: std::sync::Mutex<bool> = std::sync::Mutex::new(false);
    let Some(appimage) = std::env::var_os("APPIMAGE").filter(|a| !a.is_empty()) else {
        return Ok(false);
    };
    let mut gestartet = GESTARTET.lock().unwrap_or_else(|e| e.into_inner());
    if !*gestartet {
        let appdir = std::env::var_os("APPDIR").map(PathBuf::from);
        dateien_nicht_vererben();
        appimage_befehl(
            Path::new(&appimage),
            std::process::id(),
            appdir.as_deref(),
            std::env::vars_os(),
        )?
        .spawn()
        .map_err(|e| e.to_string())?;
        *gestartet = true;
    }
    Ok(true)
}

#[cfg(not(target_os = "linux"))]
fn appimage_starten() -> Result<bool, String> {
    Ok(false)
}

/// The hint about the way back was shown and reported; it does not come again.
#[tauri::command]
pub async fn rueckfall_quittieren(app: tauri::AppHandle) -> Result<(), String> {
    let datei = marke_datei(&app)?;
    let mut m = StartMarke::lade(&datei);
    m.rueckfall = None;
    m.speichere(&datei).map_err(|e| e.to_string())
}

/// The backups of the vault: all of its own folder, and those in the shared folder that carry
/// its ID. Snapshots before an update lay there, for every vault, until they moved into the
/// vault's folder.
fn backups_von(
    vault: Option<&Vault>,
    stand: &UpdateStand,
    basis: &Path,
    sprache: &str,
) -> Result<Vec<Wiederherstellbar>, String> {
    let (eigener, id) = match vault {
        Some(v) => (
            Some(auto_ordner(basis, v, sprache)?),
            Some(v.info().id.to_string()),
        ),
        None => match &stand.vault {
            Some(ort) => (
                ort.backups.as_ref().map(PathBuf::from),
                wiederherstellen::vault_id(Path::new(&ort.pfad)),
            ),
            None => (None, None),
        },
    };
    let Some(eigener) = eigener else {
        return Ok(Vec::new());
    };
    wiederherstellen::wiederherstellbare_fuer(&eigener, basis, id.as_deref())
        .map_err(|e| sicherung_err_fuer(sprache, e))
}

pub fn backups_in(
    state: &AppState,
    datei: &Path,
    basis: &Path,
) -> Result<Vec<Wiederherstellbar>, String> {
    let vault = aktueller_vault(state).ok();
    let sprache = crate::aktuelle_sprache(state);
    backups_von(vault.as_ref(), &UpdateStand::lade(datei), basis, sprache)
}

/// Restores one backup of the list. Only paths the list offers are accepted, so the window
/// cannot point the restore at any other file. The vault is opened anew afterwards (a lesson
/// still running ends, the summary is fresh).
pub fn wiederherstellen_in(
    state: &AppState,
    datei: &Path,
    basis: &Path,
    pfad: &str,
) -> Result<Wiederhergestellt, String> {
    wiederherstellen_mit(state, datei, basis, pfad, |root, sicherung| {
        wiederherstellen::wiederherstellen(root, Path::new(pfad), sicherung)
    })
}

struct VaultGuard<'a> {
    state: &'a AppState,
    vault: Option<Vault>,
}

impl Drop for VaultGuard<'_> {
    fn drop(&mut self) {
        if let Some(v) = self.vault.take() {
            *self.state.vault.lock().unwrap_or_else(|e| e.into_inner()) = Some(v);
        }
    }
}

/// [`wiederherstellen_in`] with the core step passed in, so a test can look at the locks.
fn wiederherstellen_mit(
    state: &AppState,
    datei: &Path,
    basis: &Path,
    pfad: &str,
    schritt: impl FnOnce(&Path, &Path) -> lern_core::Result<Wiederhergestellt>,
) -> Result<Wiederhergestellt, String> {
    // Held to the end: a commit or log line that lands between the safety backup and the reset
    // would be lost. A sync still running finishes first. A lesson writes through its own
    // handle, so the lesson lock counts as well.
    let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
    let mut guard = VaultGuard {
        state,
        vault: state.vault.lock().unwrap_or_else(|e| e.into_inner()).take(),
    };
    // Drop any index handle or watcher that slipped in before `state.vault` became `None`.
    crate::index_zuruecksetzen(state);
    let mut lernen = state.lernen.lock().unwrap_or_else(|e| e.into_inner());

    let sprache = crate::aktuelle_sprache(state);
    let stand = UpdateStand::lade(datei);
    if !backups_von(guard.vault.as_ref(), &stand, basis, sprache)?
        .iter()
        .any(|w| w.pfad == pfad)
    {
        return Err(crate::ipc_fehler(
            sprache,
            "Dieses Backup steht nicht (mehr) in der Liste.",
            "This backup is no longer in the list.",
        ));
    }
    let (root, sicherung) = match guard.vault.as_ref() {
        Some(v) => (v.root().to_path_buf(), auto_ordner(basis, v, sprache)?),
        None => {
            let ort = stand.vault.as_ref().ok_or_else(|| {
                crate::ipc_fehler(sprache, "Es ist kein Vault bekannt.", "No vault is known.")
            })?;
            let backups = ort.backups.as_ref().ok_or_else(|| {
                crate::ipc_fehler(
                    sprache,
                    "Der Backup-Ordner dieses Vaults ist nicht bekannt.",
                    "The backup folder for this vault is unknown.",
                )
            })?;
            (PathBuf::from(&ort.pfad), PathBuf::from(backups))
        }
    };
    let w = schritt(&root, &sicherung).map_err(|e| wiederherstellen_err(sprache, e))?;
    // The files on disk are already replaced; do not restore the stale handle if opening fails.
    guard.vault = None;
    let (neu, _) = lade_vault(&root).map_err(|e| {
        crate::ipc_fehler(
            sprache,
            format!(
                "Wiederhergestellt, aber der Vault öffnet nicht: {e}. Der Stand davor liegt in {}.",
                w.sicherung
            ),
            format!(
                "Restored, but the vault failed to open: {e}. The previous state is saved in {}.",
                w.sicherung
            ),
        )
    })?;
    *state.vault.lock().unwrap_or_else(|e| e.into_inner()) = Some(neu);
    if let Some(alt) = lernen.take() {
        beende_lektion(alt);
    }
    Ok(w)
}

fn wiederherstellen_err(sprache: &str, e: lern_core::Error) -> String {
    let text = e.to_string();
    let satz = |de: String| crate::uebersetze(sprache, de);
    if text.contains("belongs to another vault") {
        return satz("Dieses Backup gehört zu einem anderen Vault; nichts geändert.".into());
    }
    if text.contains("no readable ID") {
        return satz("Dieser Vault hat keine lesbare ID mehr, darum lässt sich kein Backup zuordnen; nichts geändert.".into());
    }
    if text.contains("holds no vault") {
        return satz("Im Backup ist kein Vault (vault.json fehlt); nichts geändert.".into());
    }
    if let Some(dateien) = text.strip_prefix("the backup holds conflict markers in: ") {
        return satz(format!(
            "Im Backup stehen Konfliktmarken, in: {dateien}; nichts geändert."
        ));
    }
    if text.starts_with("backup not found") {
        return satz("Das Backup gibt es nicht mehr; nichts geändert.".into());
    }
    if text.starts_with("restoring failed") {
        return satz(format!("Wiederherstellen fehlgeschlagen: {text}"));
    }
    sicherung_err_fuer(sprache, e)
}

// async: the check reads every lesson; listing and restoring run git and verify bundles.

#[tauri::command]
pub async fn update_start(app: tauri::AppHandle) -> Result<StartBericht, String> {
    let datei = stand_datei(&app)?;
    let basis = backup_basis(&app)?;
    let version = app.package_info().version.to_string();
    let (bericht, _hintergrund) = start_async(
        app,
        datei,
        basis,
        version,
        Local::now().fixed_offset(),
        BASIS_VERZOEGERUNG,
    )
    .await?;
    Ok(bericht)
}

#[tauri::command]
pub async fn update_befund_quittieren(app: tauri::AppHandle) -> Result<(), String> {
    let datei = stand_datei(&app)?;
    let mut stand = UpdateStand::lade(&datei);
    stand.quittiere();
    stand.speichere(&datei).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn backups_liste(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<Wiederherstellbar>, String> {
    backups_in(&state, &stand_datei(&app)?, &backup_basis(&app)?)
}

async fn wiederherstellen_und_wachen<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    datei: PathBuf,
    basis: PathBuf,
    pfad: String,
) -> Result<Wiederhergestellt, String> {
    let app_clone = app.clone();
    let ergebnis = tauri::async_runtime::spawn_blocking(move || {
        wiederherstellen_in(
            &tauri::Manager::state::<AppState>(&app_clone),
            &datei,
            &basis,
            &pfad,
        )
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    // Restart all vault watchers (including index watcher & initial `refresh()`) whenever an
    // intact vault is active — both after a successful restore and after a rollback.
    if let Ok(v) = aktueller_vault(&tauri::Manager::state::<AppState>(app)) {
        crate::vault_wachen_starten(app, &v);
        crate::sicherung::auto_sync_starten(app, v);
    }
    ergebnis
}

#[tauri::command]
pub async fn backup_wiederherstellen(
    app: tauri::AppHandle,
    tutor: State<'_, TutorState>,
    pfad: String,
) -> Result<Wiederhergestellt, String> {
    let datei = stand_datei(&app)?;
    let basis = backup_basis(&app)?;
    crate::hintergrund_stoppen(&app);
    let w = wiederherstellen_und_wachen(&app, datei, basis, pfad).await?;
    // The exchanges belong to a lesson of the state before.
    tutor.vergiss();
    Ok(w)
}

/// Repos that hold releases, asked in this order. Releases come from brainfog since the bridge
/// version (UM2); older ones stay in the old repo, which is kept as an archive. The updater takes
/// the first endpoint that answers, so no version cutoff is needed here.
const RELEASE_REPOS: [&str; 2] = ["Oisela/brainfog", "Oisela/lernplattform-releases"];

/// The signed manifest of one release, one URL per releases repo. Only a plain `x.y.z` gets
/// in: the version comes from the webview and becomes part of the URL.
fn manifest_urls(version: &str) -> Option<Vec<String>> {
    let teile: Vec<&str> = version.split('.').collect();
    let ok = teile.len() == 3
        && teile
            .iter()
            .all(|t| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()));
    ok.then(|| {
        RELEASE_REPOS
            .iter()
            .map(|repo| {
                format!("https://github.com/{repo}/releases/download/v{version}/latest.json")
            })
            .collect()
    })
}

fn norm_version(s: &str) -> &str {
    s.trim().trim_start_matches('v')
}

/// Whether `ziel` is an update target: it must differ from the currently running version
/// `aktuell`, and match the target version `soll` we asked to install.
pub fn ist_ziel(aktuell: &str, ziel: &str, soll: &str) -> bool {
    let a = norm_version(aktuell);
    let z = norm_version(ziel);
    let s = norm_version(soll);
    !z.is_empty() && z != a && z == s
}

/// Prepends a short German sentence to a raw updater error.
pub fn updater_err(e: tauri_plugin_updater::Error) -> String {
    let text = e.to_string();
    let prefix = match &e {
        tauri_plugin_updater::Error::Reqwest(_)
        | tauri_plugin_updater::Error::Network(_)
        | tauri_plugin_updater::Error::Http(_) => "Keine Verbindung",
        tauri_plugin_updater::Error::Minisign(_)
        | tauri_plugin_updater::Error::SignatureUtf8(_)
        | tauri_plugin_updater::Error::SignedVersionMismatch { .. }
        | tauri_plugin_updater::Error::MissingSignedVersion => "Signatur passt nicht",
        tauri_plugin_updater::Error::ReleaseNotFound => "Release nicht gefunden",
        tauri_plugin_updater::Error::TargetNotFound(_)
        | tauri_plugin_updater::Error::TargetsNotFound(_)
        | tauri_plugin_updater::Error::UnsupportedArch
        | tauri_plugin_updater::Error::UnsupportedOs
        | tauri_plugin_updater::Error::InvalidUpdaterFormat => {
            "Kein passendes Paket für dieses System"
        }
        tauri_plugin_updater::Error::AuthenticationFailed => "Berechtigung verweigert",
        tauri_plugin_updater::Error::DebInstallFailed
        | tauri_plugin_updater::Error::PackageInstallFailed
        | tauri_plugin_updater::Error::PreviousAppNotRestored(_) => "Installation fehlgeschlagen",
        _ => {
            let lower = text.to_lowercase();
            if lower.contains("signature") || lower.contains("minisign") {
                "Signatur passt nicht"
            } else if lower.contains("connect")
                || lower.contains("network")
                || lower.contains("timeout")
                || lower.contains("timed out")
            {
                "Keine Verbindung"
            } else {
                "Update fehlgeschlagen"
            }
        }
    };
    format!("{prefix}: {text}")
}

/// Whether this instance may look for and install updates. A test build (debug build, own data
/// folder, self-test) has no update channel: installing a release over it would replace it.
#[tauri::command]
pub fn update_kanal(app: tauri::AppHandle) -> bool {
    !crate::sicherung::ist_testinstanz(&app)
}

/// Installs an older release and restarts. Returns while the app quits, so the page can say so
/// if it does not.
#[tauri::command]
pub async fn zurueck_zu(app: tauri::AppHandle, version: String) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        installiere_version(&app, &version).await?;
        neustart(&app);
        Ok(())
    })
    .await
}

/// Installs `version` like a normal update (same pubkey, signature checked). The default
/// comparator only takes newer versions, hence the own one.
async fn installiere_version(app: &tauri::AppHandle, version: &str) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let urls = manifest_urls(version)
        .ok_or_else(|| format!("Keine Release-Version: {version}"))?
        .iter()
        .map(|u| u.parse::<tauri::Url>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Ungültige Update-Adresse: {e}"))?;
    let soll = version.to_string();
    let mut update = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(30))
        .endpoints(urls)
        .map_err(updater_err)?
        .version_comparator(move |aktuell, ziel| {
            ist_ziel(&aktuell.to_string(), &ziel.version.to_string(), &soll)
        })
        .build()
        .map_err(updater_err)?
        .check()
        .await
        .map_err(updater_err)?
        .ok_or_else(|| format!("v{version} ist für dieses System nicht installierbar."))?;
    // 30s suffices for the manifest check, but downloading the ~100 MB bundle on slow links needs 900s.
    update.timeout = Some(std::time::Duration::from_secs(900));
    // Remove the run marker before the installer/restart terminates the app so rollback never triggers a crash banner.
    crate::absturz::beim_beenden(app);
    if let Err(e) = update.download_and_install(|_, _| {}, || {}).await {
        crate::absturz::marker_wiederherstellen(app);
        return Err(updater_err(e));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_previous_version_is_asked_for_by_flag_or_shift() {
        let flag = vec!["brainfog".into(), VORIGE_VERSION_FLAG.into()];
        let nichts = vec!["brainfog".into()];
        assert!(vorige_gewuenscht(&flag, false));
        assert!(vorige_gewuenscht(&nichts, true));
        assert!(!vorige_gewuenscht(&nichts, false));
    }

    use crate::open_vault;
    use std::fs;

    #[test]
    fn a_second_instance_does_not_get_the_lock() {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("start-marke.lock");
        assert!(einzige_instanz(&datei));
        // Another handle on the same file stands for the second process.
        let f = fs::OpenOptions::new().write(true).open(&datei).unwrap();
        assert!(f.try_lock().is_err());
        assert!(!einzige_instanz(&datei));
    }

    #[test]
    fn start_zaehlen_goes_back_on_the_third_start_without_ok() {
        let dir = tempfile::tempdir().unwrap();
        let marke = dir.path().join("start-marke.json");
        let stand = dir.path().join("update-stand.json");
        UpdateStand {
            version: Some("0.8.15".into()),
            ..Default::default()
        }
        .speichere(&stand)
        .unwrap();
        assert_eq!(start_zaehlen(&marke, &stand, "0.8.16", false), None);
        assert_eq!(start_zaehlen(&marke, &stand, "0.8.16", false), None);
        assert_eq!(
            start_zaehlen(&marke, &stand, "0.8.16", false).as_deref(),
            Some("0.8.15")
        );
        let m = StartMarke::lade(&marke);
        assert_eq!(m.rueckfall.map(|r| r.nach), Some("0.8.15".into()));
    }

    #[test]
    fn start_zaehlen_with_the_flag_goes_back_at_once_but_not_to_itself() {
        let dir = tempfile::tempdir().unwrap();
        let marke = dir.path().join("start-marke.json");
        let stand = dir.path().join("update-stand.json");
        assert_eq!(start_zaehlen(&marke, &stand, "0.8.16", true), None);
        UpdateStand {
            version: Some("0.8.15".into()),
            ..Default::default()
        }
        .speichere(&stand)
        .unwrap();
        assert_eq!(
            start_zaehlen(&marke, &stand, "0.8.16", true).as_deref(),
            Some("0.8.15")
        );
    }

    #[test]
    fn start_bestaetigen_clears_the_count_but_keeps_the_way_back() {
        let dir = tempfile::tempdir().unwrap();
        let marke = dir.path().join("start-marke.json");
        let rueckfall = Rueckfall {
            von: "0.8.17".into(),
            nach: "0.8.16".into(),
        };
        StartMarke {
            version: Some("0.8.16".into()),
            versuche: 2,
            rueckfall: Some(rueckfall.clone()),
        }
        .speichere(&marke)
        .unwrap();
        assert_eq!(
            start_bestaetigen(&marke, "0.8.16"),
            Ok(Some(rueckfall.clone()))
        );
        let m = StartMarke::lade(&marke);
        assert_eq!((m.versuche, m.rueckfall), (0, Some(rueckfall)));
    }

    #[cfg(target_os = "linux")]
    fn schreibe_appimage(pfad: &Path, skript: &str, modus: u32) {
        use std::os::unix::fs::PermissionsExt;
        fs::write(pfad, skript).unwrap();
        fs::set_permissions(pfad, fs::Permissions::from_mode(modus)).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_appimage_starts_only_after_the_old_process_ended() {
        let dir = tempfile::tempdir().unwrap();
        // A space in the path must survive the shell.
        let bild = dir.path().join("Brain fog.AppImage");
        let aus = dir.path().join("aus");
        schreibe_appimage(
            &bild,
            &format!("#!/bin/sh\necho \"$# $PWD\" > '{}'\n", aus.display()),
            0o755,
        );
        let mut alt = std::process::Command::new("sleep")
            .arg("60")
            .spawn()
            .unwrap();
        let mut neu = appimage_befehl(&bild, alt.id(), None, std::iter::empty())
            .unwrap()
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(500));
        let zu_frueh = aus.exists();
        alt.kill().unwrap();
        alt.wait().unwrap();
        assert!(neu.wait().unwrap().success());
        assert!(!zu_frueh, "started beside the old process");
        assert_eq!(fs::read_to_string(&aus).unwrap(), "0 /\n");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_child_does_not_inherit_files_of_the_old_mount() {
        use std::os::fd::AsRawFd;
        let dir = tempfile::tempdir().unwrap();
        // std opens everything close-on-exec; a plain `dup` is inherited like the runtime's files.
        extern "C" {
            fn dup(fd: i32) -> i32;
        }
        let datei = fs::File::create(dir.path().join("im-mount")).unwrap();
        // SAFETY: `datei` is open; the copy lives until the test process ends.
        let fd = unsafe { dup(datei.as_raw_fd()) };
        let erbt = || {
            std::process::Command::new("test")
                .args(["-e", &format!("/proc/self/fd/{fd}")])
                .status()
                .unwrap()
                .success()
        };
        assert!(erbt());
        dateien_nicht_vererben();
        assert!(!erbt());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_new_appimage_gets_no_paths_into_the_old_mount() {
        let dir = tempfile::tempdir().unwrap();
        let bild = dir.path().join("a.AppImage");
        schreibe_appimage(&bild, "#!/bin/sh\n", 0o755);
        let umgebung = [
            ("APPDIR", "/tmp/.mount_alt"),
            ("PATH", "/tmp/.mount_alt/usr/bin:/usr/bin:/bin"),
            ("GTK_PATH", "/tmp/.mount_alt/usr/lib/gtk-3.0"),
            ("HOME", "/home/x"),
            ("XDG_DATA_DIRS", "/tmp/.mount_altes:/usr/share"),
        ]
        .map(|(k, v)| (k.into(), v.into()));
        let c = appimage_befehl(
            &bild,
            1,
            Some(Path::new("/tmp/.mount_alt")),
            umgebung.into_iter(),
        )
        .unwrap();
        let geaendert: Vec<_> = c
            .get_envs()
            .map(|(k, v)| (k.to_str().unwrap(), v.and_then(|v| v.to_str())))
            .collect();
        assert_eq!(
            geaendert,
            [
                ("APPDIR", None),
                ("GTK_PATH", None),
                ("PATH", Some("/usr/bin:/bin")),
            ]
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_missing_or_not_executable_appimage_is_an_error_before_quitting() {
        let dir = tempfile::tempdir().unwrap();
        let bild = dir.path().join("a.AppImage");
        assert!(appimage_befehl(&bild, 1, None, std::iter::empty()).is_err());
        schreibe_appimage(&bild, "x", 0o644);
        let e = appimage_befehl(&bild, 1, None, std::iter::empty()).unwrap_err();
        assert!(e.contains("nicht ausführbar"), "{e}");
    }

    #[test]
    fn manifest_urls_takes_only_plain_versions() {
        assert_eq!(
            manifest_urls("0.4.2"),
            Some(vec![
                "https://github.com/Oisela/brainfog/releases/download/v0.4.2/latest.json".to_string(),
                "https://github.com/Oisela/lernplattform-releases/releases/download/v0.4.2/latest.json"
                    .to_string(),
            ])
        );
        for bad in [
            "",
            "0.4",
            "0.4.2.1",
            "v0.4.2",
            "0.4.x",
            "0..2",
            "0.4.2-rc1",
            "0.4.2/../../x",
            "0.4.2?x=1",
            " 0.4.2",
            "１.2.3",
        ] {
            assert_eq!(manifest_urls(bad), None, "{bad}");
        }
    }

    #[test]
    fn ist_ziel_prueft_aktuell_ziel_und_soll() {
        // Fall 1: Ziel release passt zu Soll und unterscheidet sich von Aktuell
        assert!(ist_ziel("0.5.0", "0.4.0", "0.4.0"));
        // Fall 2: Ziel release entspricht bereits der aktuellen Version
        assert!(!ist_ziel("0.4.0", "0.4.0", "0.4.0"));
        // Fall 3: Ziel release passt nicht zur gesuchten Soll-Version
        assert!(!ist_ziel("0.5.0", "0.3.0", "0.4.0"));
        // Weiterer Fall: Neuere Version vom Server passt nicht zum Soll
        assert!(!ist_ziel("0.5.0", "0.6.0", "0.4.0"));
        // Präfix v wird toleriert
        assert!(ist_ziel("v0.5.0", "v0.4.0", "0.4.0"));
    }

    #[test]
    fn updater_err_stellt_deutsche_erklaerung_voran() {
        let e1 = tauri_plugin_updater::Error::ReleaseNotFound;
        assert!(updater_err(e1).starts_with("Release nicht gefunden:"));

        let e2 = tauri_plugin_updater::Error::MissingSignedVersion;
        assert!(updater_err(e2).starts_with("Signatur passt nicht:"));

        let e3 = tauri_plugin_updater::Error::AuthenticationFailed;
        assert!(updater_err(e3).starts_with("Berechtigung verweigert:"));

        let e4 = tauri_plugin_updater::Error::Network("connection refused".into());
        assert!(updater_err(e4).starts_with("Keine Verbindung:"));
    }

    fn git(dir: &Path, args: &[&str]) {
        let ok = lern_core::sync::git_command()
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"])
            .args(["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
            .args(args)
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    fn jetzt() -> DateTime<FixedOffset> {
        Local::now().fixed_offset()
    }

    struct Umgebung {
        tmp: tempfile::TempDir,
        root: PathBuf,
        datei: PathBuf,
        basis: PathBuf,
    }

    fn umgebung() -> Umgebung {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        Vault::init(&root).unwrap();
        let daten = tmp.path().join("daten");
        Umgebung {
            datei: daten.join("update-stand.json"),
            basis: daten.join("backups"),
            root,
            tmp,
        }
    }

    #[test]
    fn first_start_of_a_new_version_with_a_new_error_reports_it() {
        let u = umgebung();
        let state = AppState::default();
        // no vault known yet: nothing to check
        let b = start_in(&state, &u.datei, &u.basis, "0.4.0", jetzt());
        assert!(b.befund.is_none() && !b.neue_version);

        open_vault(&state, &u.root).unwrap();
        let b = start_in(&state, &u.datei, &u.basis, "0.4.0", jetzt());
        assert!(b.befund.is_none());

        let lektionen = u.root.join("lektionen");
        fs::create_dir_all(&lektionen).unwrap();
        fs::write(lektionen.join("kaputt.md"), "kein frontmatter\n").unwrap();
        let b = start_in(&state, &u.datei, &u.basis, "0.5.0", jetzt());
        assert!(b.neue_version);
        assert_eq!(b.vorige.unwrap().version, "0.4.0");
        let befund = b.befund.unwrap();
        assert!(
            befund
                .neue_fehler
                .iter()
                .all(|f| f.starts_with("lektionen/kaputt.md")),
            "{befund:?}"
        );

        // a new window that could not open the vault still checks the remembered one
        let leer = AppState::default();
        let b = start_in(&leer, &u.datei, &u.basis, "0.5.0", jetzt());
        assert!(b.befund.is_some());
        fs::remove_file(lektionen.join("kaputt.md")).unwrap();
        let b = start_in(&leer, &u.datei, &u.basis, "0.5.0", jetzt());
        assert!(b.befund.is_none(), "gone once the error is fixed");
        let stand = UpdateStand::lade(&u.datei);
        assert_eq!(stand.vault.unwrap().pfad, u.root.display().to_string());
    }

    #[test]
    fn a_vault_that_stops_opening_after_an_update_is_reported() {
        let u = umgebung();
        let state = AppState::default();
        open_vault(&state, &u.root).unwrap();
        start_in(&state, &u.datei, &u.basis, "0.4.0", jetzt());
        fs::write(u.root.join("vault.json"), "{kaputt").unwrap();
        let b = start_in(&AppState::default(), &u.datei, &u.basis, "0.5.0", jetzt());
        assert!(b.befund.unwrap().vault_fehler.is_some());
    }

    #[test]
    fn list_and_restore_only_what_the_list_offers() {
        let u = umgebung();
        let state = AppState::default();
        assert!(backups_in(&state, &u.datei, &u.basis).unwrap().is_empty());

        git(&u.root, &["init", "-q", "-b", "main"]);
        fs::write(u.root.join("notiz.md"), "eins\n").unwrap();
        git(&u.root, &["add", "-A"]);
        git(&u.root, &["commit", "-q", "-m", "eins"]);
        open_vault(&state, &u.root).unwrap();
        let neu = crate::sicherung::backup_jetzt_in(&state, &u.basis).unwrap();
        // a snapshot from before the move into the vault's folder is listed too
        let alt = lern_core::backup::snapshot_vor_update(&u.root, &u.basis, "0.4.0").unwrap();
        let liste = backups_in(&state, &u.datei, &u.basis).unwrap();
        assert_eq!(liste.len(), 2, "{liste:?}");
        assert!(liste
            .iter()
            .any(|w| w.pfad == alt.backup.pfad.display().to_string()));

        fs::write(u.root.join("notiz.md"), "zwei\n").unwrap();
        let fremd = u.tmp.path().join("fremd.bundle");
        fs::copy(&neu.eintrag.pfad, &fremd).unwrap();
        let err =
            wiederherstellen_in(&state, &u.datei, &u.basis, fremd.to_str().unwrap()).unwrap_err();
        assert!(err.contains("nicht (mehr) in der Liste"), "{err}");
        assert_eq!(
            fs::read_to_string(u.root.join("notiz.md")).unwrap(),
            "zwei\n"
        );

        let w = wiederherstellen_in(&state, &u.datei, &u.basis, &neu.eintrag.pfad).unwrap();
        assert_eq!(
            fs::read_to_string(u.root.join("notiz.md")).unwrap(),
            "eins\n"
        );
        let eigener = auto_ordner(&u.basis, &Vault::open(&u.root).unwrap(), "de").unwrap();
        assert!(Path::new(&w.sicherung).starts_with(&eigener));
        assert_eq!(backups_in(&state, &u.datei, &u.basis).unwrap().len(), 3);
    }

    #[test]
    fn a_broken_vault_is_offered_only_its_own_backups() {
        let u = umgebung();
        let fremd = u.tmp.path().join("fremd");
        Vault::init(&fremd).unwrap();
        for root in [&u.root, &fremd] {
            git(root, &["init", "-q", "-b", "main"]);
            git(root, &["add", "-A"]);
            git(root, &["commit", "-q", "-m", "eins"]);
        }
        let state = AppState::default();
        open_vault(&state, &u.root).unwrap();
        start_in(&state, &u.datei, &u.basis, "0.4.0", jetzt());
        let eigenes = lern_core::backup::snapshot_vor_update(&u.root, &u.basis, "0.5.0").unwrap();
        let fremdes = lern_core::backup::snapshot_vor_update(&fremd, &u.basis, "0.5.0").unwrap();

        // the S2 case: after the update the vault does not open any more
        fs::write(u.root.join("vault.json"), "{kaputt").unwrap();
        let leer = AppState::default();
        let liste = backups_in(&leer, &u.datei, &u.basis).unwrap();
        let pfade: Vec<&str> = liste.iter().map(|w| w.pfad.as_str()).collect();
        assert_eq!(pfade, [eigenes.backup.pfad.display().to_string()]);

        let err = wiederherstellen_in(
            &leer,
            &u.datei,
            &u.basis,
            &fremdes.backup.pfad.display().to_string(),
        )
        .unwrap_err();
        assert!(err.contains("nicht (mehr) in der Liste"), "{err}");
        assert_eq!(
            fs::read_to_string(u.root.join("vault.json")).unwrap(),
            "{kaputt"
        );

        let pfad = eigenes.backup.pfad.display().to_string();
        wiederherstellen_in(&leer, &u.datei, &u.basis, &pfad).unwrap();
        assert_eq!(aktueller_vault(&leer).unwrap().root(), u.root);
    }

    #[test]
    fn conflict_markers_in_a_backup_are_explained() {
        let e = || lern_core::Error::Git("the backup holds conflict markers in: a.md, b.md".into());
        assert_eq!(
            wiederherstellen_err("de", e()),
            "Im Backup stehen Konfliktmarken, in: a.md, b.md; nichts geändert."
        );
        assert_eq!(
            wiederherstellen_err("en", e()),
            "The backup contains conflict markers in: a.md, b.md; nothing was changed."
        );
        assert_eq!(
            wiederherstellen_err("en", lern_core::Error::Git(lern_core::sync::GIT_FEHLT.into())),
            "Git is not installed or not in PATH. Backup and sync require it (git-scm.com, then restart the app)."
        );
    }

    #[test]
    fn the_locks_are_held_for_the_whole_restore() {
        let u = umgebung();
        git(&u.root, &["init", "-q", "-b", "main"]);
        git(&u.root, &["add", "-A"]);
        git(&u.root, &["commit", "-q", "-m", "eins"]);
        let state = AppState::default();
        open_vault(&state, &u.root).unwrap();
        let neu = crate::sicherung::backup_jetzt_in(&state, &u.basis).unwrap();

        let w = wiederherstellen_mit(
            &state,
            &u.datei,
            &u.basis,
            &neu.eintrag.pfad,
            |root, sicherung| {
                assert_eq!(crate::aktueller_vault(&state).unwrap_err(), crate::NO_VAULT);
                assert_eq!(
                    crate::checkout_schreiben(&state, "test", None, None).unwrap_err(),
                    crate::NO_VAULT
                );
                assert!(state.lernen.try_lock().is_err(), "lesson lock is free");
                assert!(state.git_lauf.try_lock().is_err(), "sync could start");
                wiederherstellen::wiederherstellen(root, Path::new(&neu.eintrag.pfad), sicherung)
            },
        );
        assert!(w.is_ok(), "{w:?}");
        // and all of them are free again
        assert!(crate::aktueller_vault(&state).is_ok());
        assert!(state.vault.try_lock().is_ok());
        assert!(state.lernen.try_lock().is_ok());
        assert!(state.git_lauf.try_lock().is_ok());
    }

    #[test]
    fn wiederherstellen_setzt_bei_fehler_alten_vault_zurueck() {
        let u = umgebung();
        git(&u.root, &["init", "-q", "-b", "main"]);
        git(&u.root, &["add", "-A"]);
        git(&u.root, &["commit", "-q", "-m", "eins"]);
        let state = AppState::default();
        open_vault(&state, &u.root).unwrap();
        let neu = crate::sicherung::backup_jetzt_in(&state, &u.basis).unwrap();
        let alter_root = crate::aktueller_vault(&state).unwrap().root().to_path_buf();

        let fehler = wiederherstellen_mit(
            &state,
            &u.datei,
            &u.basis,
            &neu.eintrag.pfad,
            |_root, _sicherung| Err(lern_core::Error::Git("simulierter Fehler".into())),
        );
        assert!(fehler.is_err());
        assert_eq!(crate::aktueller_vault(&state).unwrap().root(), alter_root);
    }

    #[test]
    fn backup_wiederherstellen_startet_index_wache_neu_und_entfernt_geloeschte_datei() {
        use tauri::Manager;

        let u = umgebung();
        fs::create_dir_all(u.root.join("notizen")).unwrap();
        fs::write(
            u.root.join("notizen/alt.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S2A\ntyp: notiz\nschema: 1\ntitel: Alt\n---\nAltStandTokenAlpha\n",
        )
        .unwrap();
        git(&u.root, &["init", "-q", "-b", "main"]);
        git(&u.root, &["add", "-A"]);
        git(&u.root, &["commit", "-q", "-m", "eins"]);

        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        app.manage(crate::buehne::BuehneState::default());
        app.manage(crate::brett::BrettState::default());
        app.manage(crate::tutor::AusgabenWacheState::default());
        let app = app.handle();
        let state = app.state::<AppState>();

        crate::oeffnen_und_wachen(app, &u.root).unwrap();
        let warte_wache = |state: &AppState| {
            let start = std::time::Instant::now();
            while state.index_wache.lock().unwrap().is_none() {
                assert!(
                    start.elapsed() < std::time::Duration::from_secs(5),
                    "index_wache wurde nicht gestartet"
                );
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        };
        let warte_treffer =
            |state: &AppState, query: &str, ok: fn(&[lern_core::index::Hit]) -> bool| {
                let start = std::time::Instant::now();
                loop {
                    let treffer = state
                        .such_index
                        .lock()
                        .unwrap()
                        .as_ref()
                        .and_then(|idx| idx.search_fast(query, 10).ok());
                    if let Some(ref t) = treffer {
                        if ok(t) {
                            return treffer.unwrap();
                        }
                    }
                    assert!(
                        start.elapsed() < std::time::Duration::from_secs(5),
                        "Bedingung fuer '{query}' nicht erfuellt: {treffer:?}"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            };

        warte_wache(&state);
        warte_treffer(&state, "AltStandTokenAlpha", |t| !t.is_empty());

        let backup = crate::sicherung::backup_jetzt_in(&state, &u.basis).unwrap();

        // Add a note after the backup and ensure it reaches the index before restore.
        fs::write(
            u.root.join("notizen/spaeter.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S2B\ntyp: notiz\nschema: 1\ntitel: Spaeter\n---\nNurNachBackupTokenBeta\n",
        )
        .unwrap();
        warte_treffer(&state, "NurNachBackupTokenBeta", |t| {
            t.iter().any(|h| h.pfad == "notizen/spaeter.md")
        });

        // Rejected restore (error rollback) must restart the watcher on the intact vault.
        crate::index_zuruecksetzen(&state);
        assert!(state.index_wache.lock().unwrap().is_none());
        let err = tauri::async_runtime::block_on(wiederherstellen_und_wachen(
            app,
            u.datei.clone(),
            u.basis.clone(),
            "nicht-in-liste.bundle".into(),
        ));
        assert!(err.is_err());
        warte_wache(&state);

        // Successful restore removes `notizen/spaeter.md`, restarts watcher and refreshes index.
        crate::index_zuruecksetzen(&state);
        tauri::async_runtime::block_on(wiederherstellen_und_wachen(
            app,
            u.datei.clone(),
            u.basis.clone(),
            backup.eintrag.pfad.clone(),
        ))
        .unwrap();
        assert!(!u.root.join("notizen/spaeter.md").exists());
        warte_wache(&state);
        warte_treffer(&state, "NurNachBackupTokenBeta", |t| t.is_empty());
        warte_treffer(&state, "AltStandTokenAlpha", |t| {
            t.iter().any(|h| h.pfad == "notizen/alt.md")
        });

        // Live watcher is active again after restore.
        fs::write(
            u.root.join("notizen/danach.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S2C\ntyp: notiz\nschema: 1\ntitel: Danach\n---\nLiveNachRestoreTokenGamma\n",
        )
        .unwrap();
        warte_treffer(&state, "LiveNachRestoreTokenGamma", |t| {
            t.iter().any(|h| h.pfad == "notizen/danach.md")
        });

        // A restore whose files fail to open leaves `state.vault` empty (no stale handle).
        let kaputt_err = wiederherstellen_mit(
            &state,
            &u.datei,
            &u.basis,
            &backup.eintrag.pfad,
            |root, _sicherung| {
                fs::write(root.join("vault.json"), "{kaputt").unwrap();
                Ok(Wiederhergestellt {
                    sicherung: "sicherung.bundle".into(),
                    tag: "vor-wiederherstellen".into(),
                    commit: None,
                    hinweis: None,
                })
            },
        );
        assert!(kaputt_err.is_err());
        assert!(aktueller_vault(&state).is_err());
        crate::index_zuruecksetzen(&state);
    }

    #[tokio::test]
    async fn same_version_without_finding_returns_fast_and_refreshes_baseline_in_background() {
        let u = umgebung();
        let state = AppState::default();
        open_vault(&state, &u.root).unwrap();
        // Establish baseline for 0.4.0 with a clean vault.
        let initial = start_in(&state, &u.datei, &u.basis, "0.4.0", jetzt());
        assert!(initial.befund.is_none());

        // Add broken lessons after the initial start (content edit on the same version).
        let lektionen = u.root.join("lektionen");
        fs::create_dir_all(&lektionen).unwrap();
        for i in 0..40 {
            fs::write(
                lektionen.join(format!("kaputt-{i:02}.md")),
                "kein frontmatter\n",
            )
            .unwrap();
        }

        let app = tauri::test::mock_app();
        tauri::Manager::manage(&app, state);
        // Warm up the blocking pool once so thread creation is not counted against the fast path.
        tauri::async_runtime::spawn_blocking(|| ()).await.unwrap();

        let start = std::time::Instant::now();
        let (bericht, hintergrund) = start_async(
            app.handle().clone(),
            u.datei.clone(),
            u.basis.clone(),
            "0.4.0".into(),
            jetzt(),
            std::time::Duration::from_millis(20),
        )
        .await
        .unwrap();
        let dauer = start.elapsed();

        assert!(
            dauer < std::time::Duration::from_millis(5),
            "fast-return took {dauer:?}, expected < 5 ms"
        );
        assert!(!bericht.neue_version);
        assert_eq!(bericht.befund, None);
        assert_eq!(bericht.version, "0.4.0");
        // Fast path did not scan the vault synchronously: baseline is still empty until background finishes.
        assert!(UpdateStand::lade(&u.datei).basis.unwrap().is_empty());

        let handle = hintergrund.expect("fast-return must schedule delayed baseline refresh");
        handle.await.unwrap();

        let aktualisiert = UpdateStand::lade(&u.datei);
        assert_eq!(aktualisiert.befund, None);
        assert!(
            aktualisiert
                .basis
                .unwrap()
                .iter()
                .any(|f| f.starts_with("lektionen/kaputt-00.md: ")),
            "delayed background refresh must update baseline without creating a finding"
        );
    }

    #[tokio::test]
    async fn version_change_and_open_finding_run_full_check_immediately_in_spawn_blocking() {
        let u = umgebung();
        let state = AppState::default();
        open_vault(&state, &u.root).unwrap();
        start_in(&state, &u.datei, &u.basis, "0.4.0", jetzt());

        let lektionen = u.root.join("lektionen");
        fs::create_dir_all(&lektionen).unwrap();
        let kaputt = lektionen.join("kaputt.md");
        fs::write(&kaputt, "kein frontmatter\n").unwrap();

        let app = tauri::test::mock_app();
        tauri::Manager::manage(&app, state);

        // Version change: must run full check immediately and report the new error.
        let (bericht, hintergrund) = start_async(
            app.handle().clone(),
            u.datei.clone(),
            u.basis.clone(),
            "0.5.0".into(),
            jetzt(),
            std::time::Duration::from_secs(60),
        )
        .await
        .unwrap();
        assert!(hintergrund.is_none());
        assert!(bericht.neue_version);
        assert_eq!(bericht.vorige.unwrap().version, "0.4.0");
        let befund = bericht
            .befund
            .expect("version change must report new error");
        assert!(befund
            .neue_fehler
            .iter()
            .any(|f| f.starts_with("lektionen/kaputt.md: ")));

        // Same version with an open finding: must also run full check immediately so fixing clears it.
        fs::remove_file(&kaputt).unwrap();
        let (bericht, hintergrund) = start_async(
            app.handle().clone(),
            u.datei.clone(),
            u.basis.clone(),
            "0.5.0".into(),
            jetzt(),
            std::time::Duration::from_secs(60),
        )
        .await
        .unwrap();
        assert!(hintergrund.is_none());
        assert!(!bericht.neue_version);
        assert_eq!(bericht.befund, None);
    }

    #[test]
    fn backup_wiederherstellen_aus_geschlossenem_vault_startet_alle_wachen_neu() {
        use tauri::Manager;

        let u = umgebung();
        git(&u.root, &["init", "-q", "-b", "main"]);
        git(&u.root, &["add", "-A"]);
        git(&u.root, &["commit", "-q", "-m", "eins"]);

        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        app.manage(crate::buehne::BuehneState::default());
        app.manage(crate::datei_edit::DateiEditState::default());
        app.manage(crate::brett::BrettState::default());
        app.manage(crate::tutor::AusgabenWacheState::default());
        app.manage(crate::sicherung::AutoSync::default());
        let handle = app.handle();
        let state = handle.state::<AppState>();

        open_vault(&state, &u.root).unwrap();
        let backup = crate::sicherung::backup_jetzt_in(&state, &u.basis).unwrap();
        let sicherung_ordner =
            crate::sicherung::auto_ordner(&u.basis, &aktueller_vault(&state).unwrap(), "de")
                .unwrap();
        let mut stand = UpdateStand::lade(&u.datei);
        stand.vault = Some(VaultOrt {
            pfad: u.root.to_string_lossy().into_owned(),
            backups: Some(sicherung_ordner.to_string_lossy().into_owned()),
        });
        stand.speichere(&u.datei).unwrap();

        // Simulate a broken/closed vault: no active vault and none of the vault watchers running.
        *state.vault.lock().unwrap() = None;
        assert!(handle
            .state::<crate::buehne::BuehneState>()
            .wache
            .lock()
            .unwrap()
            .is_none());
        assert!(handle
            .state::<crate::datei_edit::DateiEditState>()
            .wache
            .lock()
            .unwrap()
            .is_none());
        assert!(handle
            .state::<crate::tutor::AusgabenWacheState>()
            .wache
            .lock()
            .unwrap()
            .is_none());

        tauri::async_runtime::block_on(wiederherstellen_und_wachen(
            handle,
            u.datei.clone(),
            u.basis.clone(),
            backup.eintrag.pfad,
        ))
        .unwrap();

        assert!(aktueller_vault(&state).is_ok());
        assert!(
            handle
                .state::<crate::buehne::BuehneState>()
                .wache
                .lock()
                .unwrap()
                .is_some(),
            "buehne watcher must restart after backup restore"
        );
        assert!(
            handle
                .state::<crate::datei_edit::DateiEditState>()
                .wache
                .lock()
                .unwrap()
                .is_some(),
            "datei_edit watcher must restart after backup restore"
        );
        assert!(
            handle
                .state::<crate::tutor::AusgabenWacheState>()
                .wache
                .lock()
                .unwrap()
                .is_some(),
            "ausgaben watcher must restart after backup restore"
        );
        let start = std::time::Instant::now();
        while state.index_wache.lock().unwrap().is_none() {
            assert!(
                start.elapsed() < std::time::Duration::from_secs(5),
                "index_wache must restart after backup restore"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        // Cleanly stop the auto-sync worker started during restore.
        crate::sicherung::auto_sync_stoppen(handle);
    }
}
