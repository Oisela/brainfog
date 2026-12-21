//! Sync of the vault between devices through the `git` command line.
//!
//! The command line is used on purpose: it honours the user's existing credentials and
//! config, and it needs no C library (the core must build for Android later).
//! Conflicts are never resolved here; they are reported and left for the user.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use chrono::{DateTime, FixedOffset};
use notify::event::EventKind;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher as _};
use serde::{Deserialize, Serialize};

use crate::atomic::write_json;
use crate::error::{io, Error, Result};
use crate::vault::{sichere_merge_regel, LOCAL_DIR};

/// A file that both devices changed in incompatible ways.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Conflict.ts"))]
pub struct Conflict {
    pub path: String,
}

/// Working-tree state relative to the remote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Status.ts"))]
pub struct Status {
    pub branch: String,
    /// Paths with uncommitted changes (including untracked files).
    pub changed: Vec<String>,
    /// Commits not yet pushed; `None` while the remote branch does not exist.
    pub ahead: Option<usize>,
    /// Remote commits not yet merged; `None` while the remote branch does not exist.
    pub behind: Option<usize>,
}

/// JSON shape: `{"art": "up_to_date"}`, `{"art": "merged"}` or
/// `{"art": "conflicts", "konflikte": [{"path": "..."}]}`. Adjacent tagging because the
/// conflict list is a tuple variant, which internal tagging cannot express.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", content = "konflikte", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PullOutcome.ts"))]
pub enum PullOutcome {
    UpToDate,
    Merged,
    /// The merge stopped. The conflicting files stay in the working tree with markers,
    /// and the merge stays open until the user commits the resolution.
    Conflicts(Vec<Conflict>),
}

pub trait Sync {
    fn status(&self) -> Result<Status>;
    /// Commits everything; returns `false` if there was nothing to commit.
    fn commit_all(&self, msg: &str) -> Result<bool>;
    /// Tags a snapshot, then merges the remote branch.
    fn pull(&self) -> Result<PullOutcome>;
    fn push(&self) -> Result<()>;
}

/// Error text when `git` cannot be started at all. The app matches on it for its German
/// message, so it must not change.
pub const GIT_FEHLT: &str = "git is not installed or not on the PATH";

/// A `git` command as backup and sync need it.
///
/// - Windows: `CREATE_NO_WINDOW`. The release app has no console, so every git call would
///   otherwise flash its own console window.
/// - `GIT_TERMINAL_PROMPT=0`: a push without stored credentials fails instead of waiting
///   for a password prompt nobody can see.
/// - `http.lowSpeedLimit`/`http.lowSpeedTime`: an HTTPS transfer below 1000 bytes/s for 30 s is
///   given up. Without it a server that stops answering keeps git waiting for ever, and with it
///   the lock of the sync. Local commands ignore both.
pub fn git_command() -> Command {
    let mut cmd = Command::new("git");
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.args([
        "-c",
        "http.lowSpeedLimit=1000",
        "-c",
        "http.lowSpeedTime=30",
    ]);
    ohne_konsole(&mut cmd);
    cmd
}

/// Windows: `CREATE_NO_WINDOW`. The release app has no console, so Windows would open a
/// console window for every console program it starts (git, claude, rclone …).
pub fn ohne_konsole(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "linux")]
    host_bibliotheken(
        cmd,
        std::env::var_os("APPDIR").as_deref().map(Path::new),
        std::env::var_os("LD_LIBRARY_PATH").as_deref(),
        std::env::var_os("LD_PRELOAD").as_deref(),
    );
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

// Host programs need their own ABI even when started from a mounted AppImage or after an
// updater restart (where APPDIR may be missing or point to a different `/tmp/.mount_*`).
#[cfg(target_os = "linux")]
fn ist_appimage_pfad(pfad: &Path, appdir: Option<&Path>) -> bool {
    if appdir.is_some_and(|a| a.is_absolute() && pfad.starts_with(a)) {
        return true;
    }
    let mut c = pfad.components();
    matches!(
        (c.next(), c.next(), c.next()),
        (
            Some(std::path::Component::RootDir),
            Some(std::path::Component::Normal(tmp)),
            Some(std::path::Component::Normal(mount)),
        ) if tmp == "tmp" && mount.as_encoded_bytes().starts_with(b".mount_")
    )
}

#[cfg(target_os = "linux")]
fn host_bibliotheken(
    cmd: &mut Command,
    appdir: Option<&Path>,
    ld_library_path: Option<&std::ffi::OsStr>,
    ld_preload: Option<&std::ffi::OsStr>,
) {
    if let Some(pfade) = ld_library_path {
        let alle: Vec<_> = std::env::split_paths(pfade).collect();
        if alle.iter().any(|p| ist_appimage_pfad(p, appdir)) {
            let host: Vec<_> = alle
                .into_iter()
                .filter(|p| !p.as_os_str().is_empty() && !ist_appimage_pfad(p, appdir))
                .collect();
            if host.is_empty() {
                cmd.env_remove("LD_LIBRARY_PATH");
            } else {
                cmd.env(
                    "LD_LIBRARY_PATH",
                    std::env::join_paths(host).expect("split Linux library paths"),
                );
            }
        }
    }
    if let Some(preload) = ld_preload {
        use std::os::unix::ffi::OsStrExt;
        // ld.so(8) separates LD_PRELOAD entries by colons or ASCII whitespace.
        let teile: Vec<_> = preload
            .as_bytes()
            .split(|b| *b == b':' || b.is_ascii_whitespace())
            .filter(|s| !s.is_empty())
            .map(std::ffi::OsStr::from_bytes)
            .collect();
        if teile
            .iter()
            .any(|p| ist_appimage_pfad(Path::new(p), appdir))
        {
            let host: Vec<_> = teile
                .into_iter()
                .filter(|p| !ist_appimage_pfad(Path::new(p), appdir))
                .collect();
            if host.is_empty() {
                cmd.env_remove("LD_PRELOAD");
            } else {
                cmd.env(
                    "LD_PRELOAD",
                    std::env::join_paths(host).expect("split Linux preload paths"),
                );
            }
        }
    }
}

/// Runs `cmd` to completion. A missing program becomes [`GIT_FEHLT`] instead of a bare
/// "file not found" with the vault's path, which would point the user at the wrong thing.
pub(crate) fn ausfuehren(cmd: &mut Command, ort: &Path) -> Result<std::process::Output> {
    cmd.output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            Error::Git(GIT_FEHLT.into())
        } else {
            io(ort)(e)
        }
    })
}

/// The ssh of an unattended run: no passphrase or host key question that nobody could answer
/// (`BatchMode`), no endless wait for a server that does not answer, before or after connecting.
const SSH_UNBEAUFSICHTIGT: &str =
    "ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4";

/// Extra environment for a git run nobody watches. `eigenes_ssh`: the user chose their own ssh
/// (`GIT_SSH_COMMAND`, `GIT_SSH` or `core.sshCommand`), which `GIT_SSH_COMMAND` would override.
fn umgebung_unbeaufsichtigt(eigenes_ssh: bool) -> Vec<(&'static str, &'static str)> {
    // The Git Credential Manager opens a sign-in window for an expired token, every five minutes
    // and over whatever the learner is doing. "Jetzt abgleichen" still may, it is a click.
    let mut umgebung = vec![("GCM_INTERACTIVE", "never")];
    if !eigenes_ssh {
        umgebung.push(("GIT_SSH_COMMAND", SSH_UNBEAUFSICHTIGT));
    }
    umgebung
}

pub struct GitSync {
    root: PathBuf,
    umgebung: Vec<(&'static str, &'static str)>,
}

impl GitSync {
    pub fn new(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
            umgebung: Vec::new(),
        }
    }

    /// For runs nobody watches (the automatic sync): git never waits for an answer, see
    /// [`umgebung_unbeaufsichtigt`]. Costs one local git call to read `core.sshCommand`.
    pub fn unbeaufsichtigt(root: &Path) -> Self {
        let mut git = Self::new(root);
        let gesetzt = |name: &str| std::env::var_os(name).is_some_and(|v| !v.is_empty());
        let eigenes_ssh = gesetzt("GIT_SSH_COMMAND")
            || gesetzt("GIT_SSH")
            || git
                .run(&["config", "--get", "core.sshCommand"])
                .is_ok_and(|(ok, _)| ok);
        git.umgebung = umgebung_unbeaufsichtigt(eigenes_ssh);
        git
    }

    fn befehl(&self) -> Command {
        let mut cmd = git_command();
        cmd.envs(self.umgebung.iter().copied())
            .arg("-C")
            .arg(&self.root);
        cmd
    }

    /// Runs git and returns `(success, stdout)`; on failure with empty stdout, stderr is returned instead.
    fn run(&self, args: &[&str]) -> Result<(bool, String)> {
        let out = ausfuehren(self.befehl().args(args), &self.root)?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !out.status.success() && stdout.is_empty() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Ok((false, err));
        }
        Ok((out.status.success(), stdout))
    }

    pub(crate) fn ok(&self, args: &[&str]) -> Result<String> {
        match self.run(args)? {
            (true, out) => Ok(out),
            (false, err) => Err(Error::Git(format!("git {}: {err}", args.join(" ")))),
        }
    }

    /// Parses `status --porcelain -z` from untrimmed output: the first column may be a space
    /// (`" M file"`), so trimming would shift the path. `-z` also avoids path quoting.
    pub(crate) fn changed_paths(&self) -> Result<Vec<String>> {
        let out = ausfuehren(
            self.befehl().args(["status", "--porcelain", "-z", "-uall"]),
            &self.root,
        )?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(Error::Git(format!("git status: {err}")));
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let mut entries = text.split('\0').filter(|e| !e.is_empty());
        let mut paths = Vec::new();
        while let Some(entry) = entries.next() {
            let Some(path) = entry.get(3..) else { continue };
            paths.push(path.to_string());
            // renames and copies carry the original path as an extra entry
            if entry.starts_with(['R', 'C']) || entry[1..].starts_with(['R', 'C']) {
                entries.next();
            }
        }
        Ok(paths)
    }

    fn branch(&self) -> Result<String> {
        self.ok(&["symbolic-ref", "--short", "HEAD"])
    }

    pub(crate) fn has_commits(&self) -> Result<bool> {
        Ok(self.run(&["rev-parse", "--verify", "-q", "HEAD"])?.0)
    }

    fn merge_in_progress(&self) -> Result<bool> {
        Ok(self.run(&["rev-parse", "--verify", "-q", "MERGE_HEAD"])?.0)
    }

    fn conflicts(&self) -> Result<Vec<Conflict>> {
        Ok(self
            // `-z`, or git quotes every path with an umlaut, and the check for conflict markers
            // would look for a file that does not exist and call it clean.
            .ok(&["diff", "--name-only", "--diff-filter=U", "-z"])?
            .split('\0')
            .filter(|p| !p.is_empty())
            .map(|p| Conflict {
                path: p.to_string(),
            })
            .collect())
    }

    /// Files of the open merge whose conflict no marker can show: one side deleted them (git
    /// holds only one version) or they are binary. Without this check the next commit would
    /// silently decide for the local version.
    fn konflikte_ohne_marken(&self) -> Result<Vec<String>> {
        let mut seiten: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for zeile in self.ok(&["ls-files", "-u", "-z"])?.split('\0') {
            // `<mode> <blob> <stage>\t<path>`
            if let Some((kopf, pfad)) = zeile.split_once('\t') {
                let stufe = kopf.split_whitespace().nth(2).unwrap_or_default();
                seiten
                    .entry(pfad.to_string())
                    .or_default()
                    .insert(stufe.to_string());
            }
        }
        Ok(seiten
            .into_iter()
            .filter(|(pfad, s)| {
                !s.contains("2") || !s.contains("3") || ist_binaer(&self.root.join(pfad))
            })
            .map(|(pfad, _)| pfad)
            .collect())
    }

    pub(crate) fn tag_exists(&self, name: &str) -> Result<bool> {
        Ok(self
            .run(&["rev-parse", "--verify", "-q", &format!("refs/tags/{name}")])?
            .0)
    }

    /// Picks a tag name that is free, since two pulls can land in the same second.
    fn snapshot_tag(&self) -> Result<String> {
        // no ':' because git forbids it in ref names
        let base = format!(
            "snapshot/{}",
            chrono::Utc::now().format("%Y-%m-%dT%H-%M-%SZ")
        );
        let mut name = base.clone();
        let mut n = 1;
        while self.tag_exists(&name)? {
            n += 1;
            name = format!("{base}-{n}");
        }
        Ok(name)
    }

    /// Keeps at most `behalten` newest `snapshot/*` tags so `.git/refs/tags` stays bounded.
    fn snapshot_tags_rotieren(&self, behalten: usize) -> Result<()> {
        let liste = self.ok(&["tag", "--list", "snapshot/*", "--sort=version:refname"])?;
        let tags: Vec<&str> = liste.lines().filter(|l| !l.is_empty()).collect();
        if tags.len() <= behalten {
            return Ok(());
        }
        let mut args = vec!["tag", "-d"];
        args.extend_from_slice(&tags[..tags.len() - behalten]);
        self.ok(&args)?;
        Ok(())
    }
}

/// Number of `snapshot/*` pull tags kept locally before older ones are rotated away.
const MAX_SNAPSHOT_TAGS: usize = 30;

/// What the app shows about sync, without touching the network.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SyncStand.ts"))]
pub struct SyncStand {
    /// The vault is a git repository (`.git` in its root).
    pub git: bool,
    /// A remote `origin` is set up, so there is somewhere to sync with.
    pub remote: bool,
    /// `None` without git. `ahead`/`behind` are as of the last fetch.
    pub status: Option<Status>,
    /// Files of a merge that is still open; empty otherwise.
    pub konflikte: Vec<Conflict>,
}

/// Result of [`sync_jetzt`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SyncErgebnis.ts"))]
pub struct SyncErgebnis {
    /// Local changes were committed first.
    pub committet: bool,
    pub geholt: PullOutcome,
    /// Pushed to `origin`; never after a conflict.
    pub hochgeladen: bool,
}

/// The `.git` entry must be in the vault's root: a vault inside another repo must not
/// silently sync (or commit into) that parent repo.
fn ist_repo(root: &Path) -> bool {
    root.join(".git").exists()
}

fn kein_repo(root: &Path) -> Error {
    Error::Git(format!(
        "{} is not a git repository (set it up once with `git init` and a remote `origin`)",
        root.display()
    ))
}

/// Sync state of the vault at `root`.
pub fn stand(root: &Path) -> Result<SyncStand> {
    if !ist_repo(root) {
        return Ok(SyncStand {
            git: false,
            remote: false,
            status: None,
            konflikte: Vec::new(),
        });
    }
    let git = GitSync::new(root);
    let remote = git.run(&["remote", "get-url", "origin"])?.0;
    let konflikte = if git.merge_in_progress()? {
        git.conflicts()?
    } else {
        Vec::new()
    };
    Ok(SyncStand {
        git: true,
        remote,
        status: Some(git.status()?),
        konflikte,
    })
}

/// The last time this device fetched from the remote: git rewrites `FETCH_HEAD` on every fetch.
/// A local fact like the backups, and no process is started for it.
pub fn letzter_abgleich(root: &Path) -> Option<DateTime<FixedOffset>> {
    let zeit = std::fs::metadata(root.join(".git").join("FETCH_HEAD"))
        .ok()?
        .modified()
        .ok()?;
    Some(DateTime::<chrono::Local>::from(zeit).fixed_offset())
}

/// "Sync jetzt": commit everything, fetch and merge, push. The same steps as `lern sync`.
///
/// Conflicts are reported in the result, not resolved, and nothing is pushed then. While a
/// merge is open, files that still hold conflict markers are refused, so one click cannot
/// commit `<<<<<<<` lines into the vault, and so are conflicts git can show no markers for
/// (binary files, changed on one side and deleted on the other): those need a decision.
///
/// Only `ideen.md` and the logs never conflict: the merge rules of `.gitattributes` keep both
/// sides, and this adds them to vaults from before them (see [`sichere_merge_regel`]).
///
/// Only one sync of a vault runs at a time on a device, across processes (the app, `lern sync`
/// from a timer, a second window): the others wait up to [`SPERRE_WARTEN`] and then give up with
/// [`SYNC_LAEUFT`]. Without this, one could see the open merge of the other and commit it half done.
pub fn sync_jetzt(root: &Path, nachricht: &str) -> Result<SyncErgebnis> {
    sync_jetzt_warten(root, nachricht, SPERRE_WARTEN, false)
}

/// [`sync_jetzt`] for a run nobody watches (the automatic sync): git gives up instead of
/// asking for a sign-in, a passphrase or a host key (see [`GitSync::unbeaufsichtigt`]).
pub fn sync_jetzt_unbeaufsichtigt(root: &Path, nachricht: &str) -> Result<SyncErgebnis> {
    sync_jetzt_warten(root, nachricht, SPERRE_WARTEN, true)
}

fn sync_jetzt_warten(
    root: &Path,
    nachricht: &str,
    warten: Duration,
    unbeaufsichtigt: bool,
) -> Result<SyncErgebnis> {
    if !ist_repo(root) {
        return Err(kein_repo(root));
    }
    let git = if unbeaufsichtigt {
        GitSync::unbeaufsichtigt(root)
    } else {
        GitSync::new(root)
    };
    if !git.run(&["remote", "get-url", "origin"])?.0 {
        return Err(Error::Git(
            "no remote `origin` is set up, there is nothing to sync with".into(),
        ));
    }
    let _sperre = sync_sperre(root, warten)?;
    // Same lock order as backup::wiederherstellen (`sync_sperre` -> `bruecke`) so commit/pull
    // never interleave with multi-file vault writes; dropped before the network push.
    let bruecke = if root.join("vault.json").is_file() {
        Some(
            crate::bruecke::sperre_an(&crate::bruecke::sperr_pfad(root), warten).map_err(|e| {
                match e {
                    Error::Rejected(_) => Error::Git(SYNC_LAEUFT.into()),
                    other => other,
                }
            })?,
        )
    } else {
        None
    };
    if git.merge_in_progress()? {
        let offen: Vec<String> = git
            .conflicts()?
            .into_iter()
            .map(|c| c.path)
            .filter(|p| hat_konfliktmarken(&root.join(p)))
            .collect();
        if !offen.is_empty() {
            return Err(Error::Git(format!(
                "conflict markers are still in: {}",
                offen.join(", ")
            )));
        }
        let ohne_marken = git.konflikte_ohne_marken()?;
        if !ohne_marken.is_empty() {
            return Err(Error::Git(format!(
                "conflict without markers in: {}",
                ohne_marken.join(", ")
            )));
        }
    }
    sichere_merge_regel(root)?;
    if root.join("vault.json").is_file() {
        crate::feedback::sichere_ignore(&crate::vault::Vault::open(root)?)?;
    }
    let committet = git.commit_all(nachricht)?;
    let geholt = git.pull()?;
    drop(bruecke);
    let hochgeladen = !matches!(geholt, PullOutcome::Conflicts(_));
    if hochgeladen {
        git.push()?;
    }
    Ok(SyncErgebnis {
        committet,
        geholt,
        hochgeladen,
    })
}

/// A line that starts a conflict block as git writes it. Unreadable files count as clean:
/// a deleted file is a valid resolution.
fn hat_konfliktmarken(pfad: &Path) -> bool {
    std::fs::read(pfad).is_ok_and(|bytes| {
        String::from_utf8_lossy(&bytes)
            .lines()
            .any(|l| l.starts_with("<<<<<<< ") || l == "<<<<<<<")
    })
}

/// Git's own test for binary content: a NUL byte near the start.
fn ist_binaer(pfad: &Path) -> bool {
    const PRUEFLAENGE: usize = 8000;
    std::fs::read(pfad).is_ok_and(|b| b.iter().take(PRUEFLAENGE).any(|x| *x == 0))
}

// ---- Several syncs at once ----

/// How long [`sync_jetzt`] waits for another sync of the same vault. A sync takes seconds; this
/// is only for a slow network on the other side.
pub const SPERRE_WARTEN: Duration = Duration::from_secs(30);

/// Error text while another process syncs the vault. [`hindernis`] reads it as "try again soon".
pub const SYNC_LAEUFT: &str = "another sync of this vault is running";

/// The lock file of [`sync_jetzt`]. Inside `.git/`, which is local to the device and never
/// committed. Only where `.git` is a file (a linked worktree) does it fall back to `.lern/`.
fn sperr_pfad(root: &Path) -> PathBuf {
    let git = root.join(".git");
    if git.is_dir() {
        git.join("lern-sync.lock")
    } else {
        root.join(LOCAL_DIR).join("sync.lock")
    }
}

/// Takes the lock of [`sync_jetzt`]. Like the lock of the MCP bridge it is held by the operating
/// system on the open file and ends with the process, also after a crash or when the app quits in
/// the middle of a sync, so an orphaned lock cannot exist. The file itself means nothing.
pub(crate) fn sync_sperre(root: &Path, warten: Duration) -> Result<File> {
    let pfad = sperr_pfad(root);
    if let Some(ordner) = pfad.parent() {
        std::fs::create_dir_all(ordner).map_err(io(ordner))?;
    }
    let datei = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&pfad)
        .map_err(io(&pfad))?;
    let ende = Instant::now() + warten;
    loop {
        match datei.try_lock() {
            Ok(()) => return Ok(datei),
            Err(TryLockError::Error(e)) => return Err(io(&pfad)(e)),
            Err(TryLockError::WouldBlock) if Instant::now() >= ende => {
                return Err(Error::Git(SYNC_LAEUFT.into()))
            }
            Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

/// Why a sync did not go through, as far as it decides when to try again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SyncHindernis.ts"))]
pub enum Hindernis {
    /// Another sync or git process holds the vault, or the other device pushed in between:
    /// nothing is wrong, the next attempt in a moment goes through.
    Beschaeftigt,
    /// The server cannot be reached. Everything stays local until the network is back.
    Offline,
    /// Anything else (no access, a broken repository, an open conflict). Needs a look.
    Anderes,
}

/// Sorts the error text of a failed sync. Matches on what git prints, in lower case, since git
/// has no error codes; anything unknown is [`Hindernis::Anderes`] so it is shown, not hidden.
pub fn hindernis(fehler: &str) -> Hindernis {
    const BESCHAEFTIGT: &[&str] = &[
        SYNC_LAEUFT,
        "index.lock",
        "another git process",
        ".lock': file exists",
        "cannot lock ref",
        "unable to lock",
        "[rejected]",
        "fetch first",
        "non-fast-forward",
    ];
    // Checked before "offline": these also say "unable to access" (HTTPS) or "could not read from
    // remote repository" (ssh), but waiting for the network does not fix them.
    const ZUGANG: &[&str] = &[
        "authentication failed",
        "permission denied",
        "could not read username",
        "could not read password",
        "terminal prompts disabled",
        "error: 403",
        "error: 401",
        "returned error: 4",
        "host key verification failed",
        "repository not found",
        "does not appear to be a git repository",
        "ssl certificate problem",
        "certificate verify failed",
        "server certificate verification failed",
    ];
    const OFFLINE: &[&str] = &[
        "could not resolve host",
        "could not resolve hostname",
        "temporary failure in name resolution",
        "name or service not known",
        "failed to connect",
        "connection timed out",
        "operation timed out",
        "timed out",
        "connection refused",
        "connection reset",
        "network is unreachable",
        "no route to host",
        "the remote end hung up unexpectedly",
        "early eof",
        "unable to access",
        "could not read from remote repository",
    ];
    let text = fehler.to_lowercase();
    let hat = |muster: &[&str]| muster.iter().any(|m| text.contains(m));
    if hat(BESCHAEFTIGT) {
        Hindernis::Beschaeftigt
    } else if hat(ZUGANG) {
        Hindernis::Anderes
    } else if hat(OFFLINE) {
        Hindernis::Offline
    } else {
        Hindernis::Anderes
    }
}

// ---- Automatic sync ----

/// The device-local switch of the automatic sync, in `.lern/` (never synced: a vault that one
/// device must not sync automatically does not stop the others).
const AUTO_DATEI: &str = "sync.json";

/// The live mode (`scripts/live-debug.ps1`) writes this file next to the copy of the vault it
/// opens. A vault with it beside it is a copy and never syncs on its own, whatever remote it has.
pub const LIVE_MARKE: &str = "echter-vault.txt";

#[derive(Debug, Default, Deserialize, Serialize)]
struct AutoDatei {
    auto: Option<bool>,
}

/// True unless the learner switched the automatic sync off on this device. Standard is on; a
/// missing or damaged file means on as well, since the other checks of [`auto_sperre`] protect
/// what has to be protected.
pub fn auto_an(root: &Path) -> bool {
    std::fs::read_to_string(root.join(LOCAL_DIR).join(AUTO_DATEI))
        .ok()
        .and_then(|t| serde_json::from_str::<AutoDatei>(&t).ok())
        .and_then(|d| d.auto)
        .unwrap_or(true)
}

pub fn auto_setzen(root: &Path, an: bool) -> Result<()> {
    write_json(
        &root.join(LOCAL_DIR).join(AUTO_DATEI),
        &AutoDatei { auto: Some(an) },
    )
}

/// Why the automatic sync stays off. Variants in the order [`auto_sperre`] checks them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AutoAus.ts"))]
pub enum AutoAus {
    /// A development or test instance of the app (live mode, UI test, self-test).
    Testinstanz,
    /// The vault is the copy of the live mode ([`LIVE_MARKE`] beside it).
    LiveKopie,
    /// Switched off on this device.
    Schalter,
    KeinGit,
    KeinRemote,
}

/// Whether the automatic sync may run for the vault at `root`; `None` means yes. `testinstanz`
/// is the app's own knowledge (debug build, own data folder, self-test). The live and test checks
/// come first: a copy of the real vault may carry its remote, and must never push to it.
pub fn auto_sperre(root: &Path, testinstanz: bool) -> Result<Option<AutoAus>> {
    if testinstanz {
        return Ok(Some(AutoAus::Testinstanz));
    }
    if ist_live_kopie(root) {
        return Ok(Some(AutoAus::LiveKopie));
    }
    if !auto_an(root) {
        return Ok(Some(AutoAus::Schalter));
    }
    if !ist_repo(root) {
        return Ok(Some(AutoAus::KeinGit));
    }
    if !GitSync::new(root).run(&["remote", "get-url", "origin"])?.0 {
        return Ok(Some(AutoAus::KeinRemote));
    }
    Ok(None)
}

fn ist_live_kopie(root: &Path) -> bool {
    let root = std::path::absolute(root).unwrap_or_else(|_| root.to_path_buf());
    root.parent().is_some_and(|p| p.join(LIVE_MARKE).exists())
}

/// True if this device has something the remote does not: uncommitted changes or commits not
/// pushed yet (also when nothing was ever pushed). Local only, no network.
pub fn lokal_offen(root: &Path) -> Result<bool> {
    let status = GitSync::new(root).status()?;
    Ok(!status.changed.is_empty() || status.ahead != Some(0))
}

/// What the sign at the foot of the sidebar shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AutoStand.ts"))]
pub enum AutoStand {
    /// No automatic sync, and why. A manual sync may still be possible.
    Aus {
        grund: AutoAus,
    },
    /// The last attempt went through. `zuletzt`: the last fetch from the remote (RFC 3339), by
    /// whoever did it; `offen`: changes since then are waiting for the next run.
    Synchron {
        zuletzt: Option<String>,
        offen: bool,
    },
    Laeuft,
    /// Busy or offline: tried again later without anyone having to do anything.
    Wartet {
        grund: Hindernis,
        text: String,
    },
    /// A merge is open; the automatic sync waits until the learner resolved it and synced by hand.
    Konflikt {
        dateien: Vec<String>,
    },
    /// Something else went wrong; tried again with the next regular run.
    Fehler {
        text: String,
    },
}

/// After a change, how long the vault has to stay quiet before it is synced. Learning writes a
/// log line every few seconds; the regular run picks those up.
pub const NACH_AENDERUNG: Duration = Duration::from_secs(60);
/// The regular run while a vault is open, which also brings what the other devices pushed.
pub const TAKT: Duration = Duration::from_secs(5 * 60);
/// Another sync or git process had the vault.
pub const BESCHAEFTIGT_NOCHMAL: Duration = Duration::from_secs(20);
/// After this many busy attempts in a row the wait grows to [`TAKT`]: a push the server keeps
/// refusing (a protected branch) is not "busy" any more.
pub const BESCHAEFTIGT_HOECHSTENS: u32 = 3;
pub const OFFLINE_NOCHMAL: Duration = Duration::from_secs(2 * 60);

/// What triggered an automatic run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anlass {
    /// Opening the vault or the regular [`TAKT`]: always asks the remote.
    Takt,
    /// The vault was quiet for [`NACH_AENDERUNG`] after a change. Only goes to the network if
    /// something is [`lokal_offen`]; the sync's own merge also changes files.
    Aenderung,
}

/// How an automatic run ended, for [`AutoTakt::gelaufen`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ausgang {
    Fertig,
    Hindernis(Hindernis),
}

/// When the automatic sync runs. Pure bookkeeping with the caller's clock, so the rules are
/// tested without waiting: once on opening, [`NACH_AENDERUNG`] after the last change, every
/// [`TAKT`], and after a failure not before the wait of [`Ausgang`].
#[derive(Debug, Clone)]
pub struct AutoTakt {
    takt: Instant,
    aenderung: Option<Instant>,
    nicht_vor: Option<Instant>,
    beschaeftigt_folge: u32,
}

impl AutoTakt {
    /// A vault was just opened: the first run is due at once.
    pub fn neu(jetzt: Instant) -> Self {
        AutoTakt {
            takt: jetzt,
            aenderung: None,
            nicht_vor: None,
            beschaeftigt_folge: 0,
        }
    }

    pub fn aenderung(&mut self, jetzt: Instant) {
        self.aenderung = Some(jetzt);
    }

    /// Changes since the last run that no sync has picked up yet.
    pub fn offen(&self) -> bool {
        self.aenderung.is_some()
    }

    pub fn faellig(&self, jetzt: Instant) -> Option<Anlass> {
        if self.nicht_vor.is_some_and(|n| jetzt < n) {
            return None;
        }
        if jetzt >= self.takt {
            return Some(Anlass::Takt);
        }
        match self.aenderung {
            Some(a) if jetzt >= a + NACH_AENDERUNG => Some(Anlass::Aenderung),
            _ => None,
        }
    }

    /// The earliest moment [`AutoTakt::faellig`] can say yes without a new change.
    pub fn naechster(&self) -> Instant {
        let mut t = self.takt;
        if let Some(a) = self.aenderung {
            t = t.min(a + NACH_AENDERUNG);
        }
        match self.nicht_vor {
            Some(n) => t.max(n),
            None => t,
        }
    }

    /// A run that started at `begonnen` ended at `jetzt`. Changes that came in while it ran stay
    /// open: the run may have committed before they were written.
    pub fn gelaufen(&mut self, begonnen: Instant, jetzt: Instant, ausgang: Ausgang) {
        match ausgang {
            Ausgang::Fertig => {
                self.takt = jetzt + TAKT;
                self.nicht_vor = None;
                self.beschaeftigt_folge = 0;
                if self.aenderung.is_some_and(|a| a <= begonnen) {
                    self.aenderung = None;
                }
            }
            Ausgang::Hindernis(h) => {
                let warten = match h {
                    Hindernis::Beschaeftigt => {
                        self.beschaeftigt_folge += 1;
                        if self.beschaeftigt_folge > BESCHAEFTIGT_HOECHSTENS {
                            TAKT
                        } else {
                            BESCHAEFTIGT_NOCHMAL
                        }
                    }
                    Hindernis::Offline => OFFLINE_NOCHMAL,
                    Hindernis::Anderes => TAKT,
                };
                self.nicht_vor = Some(jetzt + warten);
            }
        }
    }

    /// A run for a change found nothing to send (the change was the sync's own merge, or only
    /// ignored files). The regular run stays where it was.
    pub fn nichts_zu_tun(&mut self, begonnen: Instant) {
        if self.aenderung.is_some_and(|a| a <= begonnen) {
            self.aenderung = None;
        }
    }
}

/// Tells the automatic sync that files of the vault changed. Only *that* matters, not which:
/// [`lokal_offen`] asks git afterwards. `.git/` and `.lern/` do not count, or every sync (and
/// every lock file) would set off the next one. Dropping it stops watching.
pub struct AenderungsWache {
    watcher: Option<RecommendedWatcher>,
}

impl Drop for AenderungsWache {
    fn drop(&mut self) {
        if let Some(watcher) = self.watcher.take() {
            // notify's drop unwraps its shutdown channel send; catching unwinds avoids a
            // panic-in-drop abort if the OS watcher thread already stopped (#2627).
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
                drop(watcher);
            }));
        }
    }
}

impl AenderungsWache {
    /// `bei_aenderung` runs on the watcher's thread, once per batch of events; keep it short.
    pub fn start(root: &Path, bei_aenderung: impl Fn() + Send + 'static) -> Result<Self> {
        let root = std::path::absolute(root).unwrap_or_else(|_| root.to_path_buf());
        let mut wurzeln = vec![root.clone()];
        if let Ok(c) = root.canonicalize() {
            wurzeln.push(c);
        }
        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| {
                // Never unwind on notify's background watcher thread (Windows ReadDirectoryChangesW / inotify).
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    // A failed event (lost events on Windows) may hide a change: count it.
                    let zaehlt = match res {
                        Ok(e) => {
                            let relevant = !matches!(e.kind, EventKind::Access(_));
                            if relevant {
                                if e.need_rescan() || e.paths.is_empty() {
                                    for w in &wurzeln {
                                        crate::datei_cache::ungueltig_unter(w);
                                    }
                                } else {
                                    for p in &e.paths {
                                        crate::datei_cache::ungueltig(p);
                                    }
                                }
                            }
                            relevant && e.paths.iter().any(|p| zaehlt_fuer_sync(&wurzeln, p))
                        }
                        Err(_) => {
                            for w in &wurzeln {
                                crate::datei_cache::ungueltig_unter(w);
                            }
                            true
                        }
                    };
                    if zaehlt {
                        bei_aenderung();
                    }
                }));
            },
            Config::default().with_follow_symlinks(false),
        )
        .map_err(|e| Error::Git(format!("file watcher: {e}")))?;
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|e| Error::Git(format!("file watcher: {e}")))?;
        Ok(AenderungsWache {
            watcher: Some(watcher),
        })
    }
}

fn zaehlt_fuer_sync(wurzeln: &[PathBuf], pfad: &Path) -> bool {
    let intern = |teil: &std::ffi::OsStr| teil == ".git" || teil == LOCAL_DIR;
    match wurzeln.iter().find_map(|w| pfad.strip_prefix(w).ok()) {
        Some(relativ) => match relativ.components().next() {
            Some(std::path::Component::Normal(erster)) => !intern(erster),
            // the root itself, e.g. a rename of the vault folder
            _ => true,
        },
        // A spelling of the path no root matches (`\\?\` on Windows): judge by its parts.
        None => !pfad.iter().any(intern),
    }
}

impl Sync for GitSync {
    fn status(&self) -> Result<Status> {
        let branch = self.branch()?;
        let changed = self.changed_paths()?;
        let remote = format!("origin/{branch}");
        let (ahead, behind) = match self.run(&[
            "rev-list",
            "--left-right",
            "--count",
            &format!("HEAD...{remote}"),
        ])? {
            (true, out) => {
                let mut it = out.split_whitespace().map(|n| n.parse::<usize>().ok());
                (it.next().flatten(), it.next().flatten())
            }
            (false, _) => (None, None),
        };
        Ok(Status {
            branch,
            changed,
            ahead,
            behind,
        })
    }

    fn commit_all(&self, msg: &str) -> Result<bool> {
        self.ok(&["add", "-A"])?;
        // `diff --cached --quiet` exits 1 when something is staged; an unborn HEAD has no tree to diff against.
        let staged = if self.has_commits()? {
            !self.run(&["diff", "--cached", "--quiet"])?.0
        } else {
            !self.ok(&["ls-files"])?.is_empty()
        };
        // A merge commit is needed even when the resolution leaves nothing staged.
        if !staged && !self.merge_in_progress()? {
            return Ok(false);
        }
        self.ok(&["commit", "-m", msg])?;
        Ok(true)
    }

    fn pull(&self) -> Result<PullOutcome> {
        if self.merge_in_progress()? {
            return Err(Error::Git(
                "a merge is still open: resolve the conflicts and commit first".into(),
            ));
        }
        let branch = self.branch()?;
        self.ok(&["fetch", "origin"])?;
        let remote = format!("origin/{branch}");
        if !self.run(&["rev-parse", "--verify", "-q", &remote])?.0 {
            return Ok(PullOutcome::UpToDate); // nothing pushed yet
        }
        if !self.has_commits()? {
            // fresh clone of a remote: nothing local to protect
            self.ok(&["merge", "--ff-only", &remote])?;
            crate::datei_cache::ungueltig_unter(&self.root);
            return Ok(PullOutcome::Merged);
        }
        if self
            .run(&["merge-base", "--is-ancestor", &remote, "HEAD"])?
            .0
        {
            return Ok(PullOutcome::UpToDate);
        }
        let tag = self.snapshot_tag()?;
        self.ok(&["tag", &tag])?;
        self.snapshot_tags_rotieren(MAX_SNAPSHOT_TAGS)?;
        // A folder renamed on one device takes along what the other just put into it. Without
        // this, git calls that a conflict, and one new note holds up the whole sync.
        let (merged, out) = self.run(&[
            "-c",
            "merge.directoryRenames=true",
            "merge",
            "--no-edit",
            &remote,
        ])?;
        if merged {
            crate::datei_cache::ungueltig_unter(&self.root);
            return Ok(PullOutcome::Merged);
        }
        let conflicts = self.conflicts()?;
        if conflicts.is_empty() {
            // failed for another reason (e.g. local changes would be overwritten)
            return Err(Error::Git(format!("git merge {remote}: {out}")));
        }
        crate::datei_cache::ungueltig_unter(&self.root);
        Ok(PullOutcome::Conflicts(conflicts))
    }

    fn push(&self) -> Result<()> {
        self.ok(&["push", "--set-upstream", "origin", "HEAD"])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) {
        let out = git_command()
            .arg("-C")
            .arg(dir)
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn git_bare(dir: &Path, args: &[&str]) {
        let out = git_command()
            .arg("--git-dir")
            .arg(dir)
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    /// Bare remote plus two clones that already share one initial commit, with the merge rules
    /// a vault gets from `lern init`.
    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
        setup_mit(&[(
            ".gitattributes",
            "ideen.md merge=union\n*-[0-9][0-9][0-9][0-9]-[0-9][0-9].jsonl merge=union\n",
        )])
    }

    /// [`setup`] with these extra files in the initial commit instead of the merge rule.
    fn setup_mit(dateien: &[(&str, &str)]) -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let bare = tmp.path().join("remote.git");
        fs::create_dir(&bare).unwrap();
        git_bare(&bare, &["init", "--bare", "-b", "main"]);
        let mut clones = Vec::new();
        for name in ["a", "b"] {
            let dir = tmp.path().join(name);
            fs::create_dir(&dir).unwrap();
            git(&dir, &["init", "-b", "main"]);
            git(&dir, &["config", "user.name", name]);
            git(&dir, &["config", "user.email", "test@example.invalid"]);
            git(&dir, &["config", "commit.gpgsign", "false"]);
            git(&dir, &["config", "core.autocrlf", "false"]);
            git(&dir, &["remote", "add", "origin", bare.to_str().unwrap()]);
            clones.push(dir);
        }
        let (a, b) = (clones.remove(0), clones.remove(0));
        fs::write(a.join("eins.md"), "a\nb\nc\n").unwrap();
        fs::write(a.join("zwei.md"), "x\ny\nz\n").unwrap();
        for (name, inhalt) in dateien {
            fs::create_dir_all(a.join(name).parent().unwrap()).unwrap();
            fs::write(a.join(name), inhalt).unwrap();
        }
        let sa = GitSync::new(&a);
        assert!(sa.commit_all("init").unwrap());
        sa.push().unwrap();
        let sb = GitSync::new(&b);
        assert_eq!(sb.pull().unwrap(), PullOutcome::Merged);
        (tmp, a, b)
    }

    fn snapshot_tags(dir: &Path) -> String {
        let out = git_command()
            .arg("-C")
            .arg(dir)
            .args(["tag", "--list", "snapshot/*"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    #[test]
    fn separate_files_merge_automatically() {
        let (_tmp, a, b) = setup();
        let (sa, sb) = (GitSync::new(&a), GitSync::new(&b));
        fs::write(a.join("eins.md"), "a\nB\nc\n").unwrap();
        fs::write(b.join("zwei.md"), "x\nY\nz\n").unwrap();
        sa.commit_all("a").unwrap();
        sa.push().unwrap();
        sb.commit_all("b").unwrap();
        assert_eq!(sb.pull().unwrap(), PullOutcome::Merged);
        sb.push().unwrap();
        assert_eq!(fs::read_to_string(b.join("eins.md")).unwrap(), "a\nB\nc\n");
        assert_eq!(fs::read_to_string(b.join("zwei.md")).unwrap(), "x\nY\nz\n");
        assert!(!snapshot_tags(&b).is_empty());
        assert_eq!(sb.status().unwrap().ahead, Some(0));
    }

    #[test]
    fn same_line_is_reported_not_resolved() {
        let (_tmp, a, b) = setup();
        let (sa, sb) = (GitSync::new(&a), GitSync::new(&b));
        fs::write(a.join("eins.md"), "a\nA-version\nc\n").unwrap();
        fs::write(b.join("eins.md"), "a\nB-version\nc\n").unwrap();
        sa.commit_all("a").unwrap();
        sa.push().unwrap();
        sb.commit_all("b").unwrap();
        assert_eq!(
            sb.pull().unwrap(),
            PullOutcome::Conflicts(vec![Conflict {
                path: "eins.md".into()
            }])
        );
        assert!(snapshot_tags(&b).starts_with("snapshot/"));
        // the conflict stays visible in the file and blocks further pulls
        assert!(fs::read_to_string(b.join("eins.md"))
            .unwrap()
            .contains("<<<<<<<"));
        assert!(sb.pull().is_err());
    }

    #[test]
    fn commit_all_without_changes_is_a_noop() {
        let (_tmp, a, _b) = setup();
        assert!(!GitSync::new(&a).commit_all("nothing").unwrap());
    }

    #[test]
    fn status_keeps_paths_of_unstaged_changes_intact() {
        let (_tmp, a, _b) = setup();
        let s = GitSync::new(&a);
        // tracked + unstaged gives " M <path>", whose leading space must survive
        fs::write(
            a.join("eins.md"),
            "geändert
",
        )
        .unwrap();
        fs::write(
            a.join("zwei.md"),
            "geändert
",
        )
        .unwrap();
        fs::write(
            a.join("mit leer.md"),
            "neu
",
        )
        .unwrap();
        let mut changed = s.status().unwrap().changed;
        changed.sort();
        assert_eq!(changed, vec!["eins.md", "mit leer.md", "zwei.md"]);
    }

    #[test]
    fn git_never_waits_for_a_password_prompt() {
        let cmd = git_command();
        let prompt = cmd
            .get_envs()
            .find(|(k, _)| *k == "GIT_TERMINAL_PROMPT")
            .and_then(|(_, v)| v);
        assert_eq!(prompt, Some(std::ffi::OsStr::new("0")));
        assert_eq!(cmd.get_program(), "git");
        let args: Vec<_> = cmd.get_args().collect();
        assert_eq!(
            args,
            [
                "-c",
                "http.lowSpeedLimit=1000",
                "-c",
                "http.lowSpeedTime=30"
            ],
            "a stalled transfer gives up"
        );
    }

    fn umgebung_von(cmd: &Command) -> Vec<(String, String)> {
        cmd.get_envs()
            .filter_map(|(k, v)| {
                Some((
                    k.to_string_lossy().into_owned(),
                    v?.to_string_lossy().into_owned(),
                ))
            })
            .collect()
    }

    #[test]
    fn an_unattended_run_never_waits_for_an_answer() {
        let tmp = tempfile::tempdir().unwrap();
        let hat = |u: &[(String, String)], k: &str| {
            u.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone())
        };

        // a click may still open the sign-in window
        let von_hand = umgebung_von(&GitSync::new(tmp.path()).befehl());
        assert_eq!(hat(&von_hand, "GCM_INTERACTIVE"), None);
        assert_eq!(hat(&von_hand, "GIT_SSH_COMMAND"), None);

        let ohne = umgebung_unbeaufsichtigt(false);
        assert!(ohne.contains(&("GCM_INTERACTIVE", "never")));
        let ssh = ohne
            .iter()
            .find(|(k, _)| *k == "GIT_SSH_COMMAND")
            .map(|(_, v)| *v)
            .unwrap();
        assert!(
            ssh.starts_with("ssh ") && ssh.contains("BatchMode=yes"),
            "{ssh}"
        );
        assert!(ssh.contains("ConnectTimeout=20"), "{ssh}");
        // the user's own ssh (e.g. plink, or Windows' OpenSSH for its agent) stays
        assert_eq!(
            umgebung_unbeaufsichtigt(true),
            vec![("GCM_INTERACTIVE", "never")]
        );

        // and the run carries it, whatever the test machine has set for ssh
        let auto = umgebung_von(&GitSync::unbeaufsichtigt(tmp.path()).befehl());
        assert_eq!(hat(&auto, "GCM_INTERACTIVE").as_deref(), Some("never"));
        assert_eq!(hat(&auto, "GIT_TERMINAL_PROMPT").as_deref(), Some("0"));
    }

    #[test]
    fn core_ssh_command_is_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a");
        fs::create_dir_all(&a).unwrap();
        git(&a, &["init", "-q"]);
        let schon_eigenes = std::env::var_os("GIT_SSH_COMMAND").is_some()
            || std::env::var_os("GIT_SSH").is_some()
            || GitSync::new(&a)
                .run(&["config", "--get", "core.sshCommand"])
                .unwrap()
                .0;
        if schon_eigenes {
            return; // this machine has its own ssh, which wins anyway
        }
        let ssh = |root: &Path| {
            umgebung_von(&GitSync::unbeaufsichtigt(root).befehl())
                .into_iter()
                .find(|(k, _)| k == "GIT_SSH_COMMAND")
                .map(|(_, v)| v)
        };
        assert_eq!(ssh(&a).as_deref(), Some(SSH_UNBEAUFSICHTIGT));
        GitSync::new(&a)
            .ok(&["config", "core.sshCommand", "plink -batch"])
            .unwrap();
        assert_eq!(ssh(&a), None, "core.sshCommand is the user's choice");
    }

    #[test]
    fn stand_without_git_or_remote() {
        let tmp = tempfile::tempdir().unwrap();
        let s = stand(tmp.path()).unwrap();
        assert_eq!(
            s,
            SyncStand {
                git: false,
                remote: false,
                status: None,
                konflikte: vec![]
            }
        );
        let err = sync_jetzt(tmp.path(), "sync").unwrap_err().to_string();
        assert!(err.contains("not a git repository"), "{err}");

        git(tmp.path(), &["init", "-b", "main"]);
        let s = stand(tmp.path()).unwrap();
        assert!(s.git && !s.remote);
        assert_eq!(s.status.unwrap().branch, "main");
        let err = sync_jetzt(tmp.path(), "sync").unwrap_err().to_string();
        assert!(err.contains("no remote"), "{err}");
    }

    #[test]
    fn sync_jetzt_commits_pulls_and_pushes() {
        let (_tmp, a, b) = setup();
        fs::write(a.join("neu.md"), "von a\n").unwrap();
        let e = sync_jetzt(&a, "sync").unwrap();
        assert_eq!(
            e,
            SyncErgebnis {
                committet: true,
                geholt: PullOutcome::UpToDate,
                hochgeladen: true
            }
        );
        let e = sync_jetzt(&b, "sync").unwrap();
        assert_eq!(e.geholt, PullOutcome::Merged);
        assert!(!e.committet);
        assert_eq!(fs::read_to_string(b.join("neu.md")).unwrap(), "von a\n");
        let s = stand(&b).unwrap();
        assert!(s.git && s.remote);
        assert_eq!(s.status.unwrap().ahead, Some(0));
    }

    #[test]
    fn sync_jetzt_stops_at_conflicts_and_refuses_markers() {
        let (_tmp, a, b) = setup();
        fs::write(a.join("eins.md"), "a\nA-version\nc\n").unwrap();
        sync_jetzt(&a, "sync").unwrap();
        fs::write(b.join("eins.md"), "a\nB-version\nc\n").unwrap();
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(e.committet);
        assert!(!e.hochgeladen);
        let konflikt = vec![Conflict {
            path: "eins.md".into(),
        }];
        assert_eq!(e.geholt, PullOutcome::Conflicts(konflikt.clone()));
        assert_eq!(stand(&b).unwrap().konflikte, konflikt);

        // markers still in the file: nothing is committed
        let head = GitSync::new(&b).ok(&["rev-parse", "HEAD"]).unwrap();
        let err = sync_jetzt(&b, "sync").unwrap_err().to_string();
        assert!(err.contains("eins.md"), "{err}");
        assert_eq!(GitSync::new(&b).ok(&["rev-parse", "HEAD"]).unwrap(), head);

        // resolved by hand: the merge is committed and pushed
        fs::write(b.join("eins.md"), "a\nbeide\nc\n").unwrap();
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(e.committet && e.hochgeladen);
        assert!(stand(&b).unwrap().konflikte.is_empty());
        sync_jetzt(&a, "sync").unwrap();
        assert_eq!(
            fs::read_to_string(a.join("eins.md")).unwrap(),
            "a\nbeide\nc\n"
        );
    }

    const IDEEN: &str = "---\nid: 01JD0000000000000000000000\ntyp: ideen\nschema: 1\ntitel: Ideen\n---\nIdeen.\n\n## Alt {#alt}\nstatus: offen\n";

    fn idee(titel: &str, id: &str) -> String {
        format!("\n## {titel} {{#{id}}}\nstatus: vorschlag\nquelle: mcp\n\nText {titel}.\n")
    }

    fn haenge_an(pfad: &Path, text: &str) {
        let alt = fs::read_to_string(pfad).unwrap();
        fs::write(pfad, alt + text).unwrap();
    }

    /// Ideas added on both devices, each new one at the end of the same file. `a` syncs first.
    fn beide_haengen_an(a: &Path, b: &Path) -> SyncErgebnis {
        haenge_an(&a.join("ideen.md"), &idee("Von a", "von-a"));
        haenge_an(&b.join("ideen.md"), &idee("Von b", "von-b"));
        fs::write(b.join("eigen.md"), "auch das geht mit\n").unwrap();
        assert!(sync_jetzt(a, "sync").unwrap().hochgeladen);
        sync_jetzt(b, "sync").unwrap()
    }

    fn pruefe_beide_ideen(dir: &Path) {
        let text = fs::read_to_string(dir.join("ideen.md")).unwrap();
        assert!(!text.contains("<<<<<<<"), "{text}");
        let ideen = crate::ideen::parse(&text);
        assert_eq!(ideen.kaputt, vec![], "{text}");
        let ids: Vec<&str> = ideen.ideen.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids.len(), 3, "{text}");
        for id in ["alt", "von-a", "von-b"] {
            assert!(ids.contains(&id), "{id} fehlt: {text}");
        }
    }

    #[test]
    fn a_conflict_in_the_ideas_keeps_both_sides_and_does_not_stop_the_sync() {
        let (_tmp, a, b) = setup_mit(&[
            (".gitattributes", "ideen.md merge=union\n"),
            ("ideen.md", IDEEN),
        ]);
        let e = beide_haengen_an(&a, &b);
        assert_eq!(e.geholt, PullOutcome::Merged);
        assert!(e.hochgeladen, "the rest of the sync goes through");
        assert!(stand(&b).unwrap().konflikte.is_empty());
        pruefe_beide_ideen(&b);

        assert!(sync_jetzt(&a, "sync").unwrap().hochgeladen);
        pruefe_beide_ideen(&a);
        assert_eq!(
            fs::read_to_string(a.join("eigen.md")).unwrap(),
            "auch das geht mit\n"
        );
    }

    #[test]
    fn two_devices_with_the_same_name_do_not_conflict_in_a_log() {
        // a vault from before the rule for logs, copied with `.lern/`: both are "pc"
        let log = "reviews/pc-2026-11.jsonl";
        let (_tmp, a, b) = setup_mit(&[(log, "{\"art\":\"review\",\"n\":0}\n")]);
        haenge_an(&a.join(log), "{\"art\":\"review\",\"n\":1}\n");
        haenge_an(&b.join(log), "{\"art\":\"review\",\"n\":2}\n");
        assert!(sync_jetzt(&a, "sync").unwrap().hochgeladen);
        let e = sync_jetzt(&b, "sync").unwrap();
        assert_eq!(e.geholt, PullOutcome::Merged);
        assert!(e.hochgeladen, "{e:?}");
        let read = crate::log::read_all(&b.join("reviews")).unwrap();
        assert_eq!(read.skipped, vec![]);
        let mut n: Vec<_> = read
            .events
            .iter()
            .map(|e| e["n"].as_u64().unwrap())
            .collect();
        n.sort();
        assert_eq!(n, [0, 1, 2]);
    }

    #[test]
    fn the_rule_for_logs_leaves_other_jsonl_files_alone() {
        // `quellen/<id>.text.jsonl` is rewritten, not appended to: both sides kept would be wrong
        let text = "quellen/01JABC.text.jsonl";
        let (_tmp, a, b) = setup_mit(&[(text, "{\"seite\":1}\n")]);
        fs::write(a.join(text), "{\"seite\":1,\"von\":\"a\"}\n").unwrap();
        fs::write(b.join(text), "{\"seite\":1,\"von\":\"b\"}\n").unwrap();
        sync_jetzt(&a, "sync").unwrap();
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(matches!(e.geholt, PullOutcome::Conflicts(_)), "{e:?}");
    }

    #[test]
    fn a_vault_from_before_the_rule_gets_it_once_at_the_first_sync() {
        // like the real vault: `.gitattributes` without the rule, on both devices
        let attribute = "* text=auto eol=lf\n";
        let (_tmp, a, b) = setup_mit(&[(".gitattributes", attribute), ("ideen.md", IDEEN)]);
        let e = beide_haengen_an(&a, &b);
        assert!(e.hochgeladen, "{e:?}");
        pruefe_beide_ideen(&b);
        let regel = "* text=auto eol=lf\nideen.md merge=union\n*-[0-9][0-9][0-9][0-9]-[0-9][0-9].jsonl merge=union\n";
        assert_eq!(fs::read_to_string(b.join(".gitattributes")).unwrap(), regel);

        // nothing left to do afterwards
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(!e.committet, "{e:?}");
        sync_jetzt(&a, "sync").unwrap();
        assert_eq!(fs::read_to_string(a.join(".gitattributes")).unwrap(), regel);
        assert!(!sync_jetzt(&a, "sync").unwrap().committet);
    }

    #[test]
    fn other_conflicts_still_stop_the_sync() {
        let (_tmp, a, b) = setup_mit(&[("ideen.md", IDEEN)]);
        fs::write(a.join("eins.md"), "a\nvon a\nc\n").unwrap();
        fs::write(b.join("eins.md"), "a\nvon b\nc\n").unwrap();
        sync_jetzt(&a, "sync").unwrap();
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(!e.hochgeladen);
        assert!(matches!(e.geholt, PullOutcome::Conflicts(_)));
    }

    #[test]
    fn a_binary_conflict_is_not_decided_by_the_second_click() {
        let (_tmp, a, b) = setup();
        fs::write(a.join("bild.png"), [0u8, 1, 2]).unwrap();
        sync_jetzt(&a, "sync").unwrap();
        sync_jetzt(&b, "sync").unwrap();
        fs::write(a.join("bild.png"), [0u8, 1, 3]).unwrap();
        fs::write(b.join("bild.png"), [0u8, 1, 4]).unwrap();
        sync_jetzt(&a, "sync").unwrap();
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(!e.hochgeladen);

        let head = GitSync::new(&b).ok(&["rev-parse", "HEAD"]).unwrap();
        let err = sync_jetzt(&b, "sync").unwrap_err().to_string();
        assert_eq!(err, "conflict without markers in: bild.png");
        assert_eq!(GitSync::new(&b).ok(&["rev-parse", "HEAD"]).unwrap(), head);

        // the decision made in git counts
        git(&b, &["add", "bild.png"]);
        let e = sync_jetzt(&b, "sync").unwrap();
        assert!(e.committet && e.hochgeladen);
    }

    #[test]
    fn a_file_deleted_on_one_side_needs_a_decision() {
        let (_tmp, a, b) = setup();
        fs::remove_file(a.join("zwei.md")).unwrap();
        sync_jetzt(&a, "sync").unwrap();
        fs::write(b.join("zwei.md"), "x\nY\nz\n").unwrap();
        assert!(!sync_jetzt(&b, "sync").unwrap().hochgeladen);
        let err = sync_jetzt(&b, "sync").unwrap_err().to_string();
        assert_eq!(err, "conflict without markers in: zwei.md");
    }

    fn head(dir: &Path) -> String {
        GitSync::new(dir).ok(&["rev-parse", "HEAD"]).unwrap()
    }

    #[test]
    fn a_held_sync_lock_means_try_again_and_changes_nothing() {
        let (_tmp, a, _b) = setup();
        fs::write(a.join("neu.md"), "von a\n").unwrap();
        let vorher = head(&a);
        // as if `lern sync` from the timer were in the middle of it
        let anderer = sync_sperre(&a, Duration::ZERO).unwrap();
        let err = sync_jetzt_warten(&a, "sync", Duration::from_millis(200), false)
            .unwrap_err()
            .to_string();
        assert_eq!(err, SYNC_LAEUFT);
        assert_eq!(hindernis(&err), Hindernis::Beschaeftigt);
        assert_eq!(head(&a), vorher, "nothing committed beside the other sync");
        assert!(
            sperr_pfad(&a).starts_with(a.join(".git")),
            "never in the vault's files"
        );

        drop(anderer);
        let e = sync_jetzt(&a, "sync").unwrap();
        assert!(e.committet && e.hochgeladen);
        assert!(
            GitSync::new(&a).changed_paths().unwrap().is_empty(),
            "the lock file is not committed"
        );
    }

    #[test]
    fn two_syncs_at_once_take_turns() {
        let (_tmp, a, b) = setup();
        fs::write(a.join("eins-neu.md"), "1\n").unwrap();
        fs::write(a.join("zwei-neu.md"), "2\n").unwrap();
        // Each thread opens its own handle on the lock file, like two processes do.
        let ergebnisse: Vec<_> = std::thread::scope(|s| {
            let laeufe: Vec<_> = (0..2).map(|_| s.spawn(|| sync_jetzt(&a, "sync"))).collect();
            laeufe.into_iter().map(|l| l.join().unwrap()).collect()
        });
        for e in &ergebnisse {
            assert!(e.as_ref().is_ok_and(|e| e.hochgeladen), "{e:?}");
        }
        assert_eq!(
            ergebnisse
                .iter()
                .filter(|e| e.as_ref().unwrap().committet)
                .count(),
            1,
            "one commit, no half one"
        );
        sync_jetzt(&b, "sync").unwrap();
        assert!(b.join("eins-neu.md").exists() && b.join("zwei-neu.md").exists());
    }

    #[test]
    fn a_foreign_git_lock_is_busy_not_broken() {
        let (_tmp, a, _b) = setup();
        fs::write(a.join("neu.md"), "von a\n").unwrap();
        // git leaves this while it writes the index, e.g. `git status` in a terminal
        fs::write(a.join(".git").join("index.lock"), "").unwrap();
        let err = sync_jetzt(&a, "sync").unwrap_err().to_string();
        assert!(err.contains("index.lock"), "{err}");
        assert_eq!(hindernis(&err), Hindernis::Beschaeftigt);

        fs::remove_file(a.join(".git").join("index.lock")).unwrap();
        let e = sync_jetzt(&a, "sync").unwrap();
        assert!(
            e.committet && e.hochgeladen,
            "the next attempt goes through"
        );
    }

    #[test]
    fn git_errors_are_sorted_by_when_to_try_again() {
        use Hindernis::*;
        let faelle = [
            (SYNC_LAEUFT, Beschaeftigt),
            ("git add -A: fatal: Unable to create '/v/.git/index.lock': File exists.\n\nAnother git process seems to be running", Beschaeftigt),
            ("git push --set-upstream origin HEAD: ! [rejected]        HEAD -> main (fetch first)", Beschaeftigt),
            ("git fetch origin: error: cannot lock ref 'refs/remotes/origin/main'", Beschaeftigt),
            ("git fetch origin: fatal: unable to access 'https://github.com/x/v.git/': Could not resolve host: github.com", Offline),
            ("git fetch origin: ssh: Could not resolve hostname github.com: Temporary failure in name resolution\r\nfatal: Could not read from remote repository.", Offline),
            ("git fetch origin: fatal: unable to access 'https://github.com/x/v.git/': Failed to connect to github.com port 443 after 21 ms: Couldn't connect to server", Offline),
            ("git push: fatal: the remote end hung up unexpectedly", Offline),
            ("git fetch origin: remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/x/v.git/'", Anderes),
            ("git fetch origin: git@github.com: Permission denied (publickey).\r\nfatal: Could not read from remote repository.", Anderes),
            ("git fetch origin: fatal: could not read Username for 'https://github.com': terminal prompts disabled", Anderes),
            // these also read "unable to access" or "could not read from remote repository",
            // but stay wrong until someone looks: never "offline, later"
            ("git fetch origin: Host key verification failed.\r\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.", Anderes),
            ("git fetch origin: ERROR: Repository not found.\nfatal: Could not read from remote repository.", Anderes),
            ("git fetch origin: remote: Repository not found.\nfatal: repository 'https://github.com/x/v.git/' not found", Anderes),
            ("git fetch origin: fatal: '/weg/vault.git' does not appear to be a git repository\nfatal: Could not read from remote repository.", Anderes),
            ("git fetch origin: fatal: unable to access 'https://github.com/x/v.git/': SSL certificate problem: unable to get local issuer certificate", Anderes),
            ("git fetch origin: fatal: unable to access 'https://h/v.git/': server certificate verification failed. CAfile: none CRLfile: none", Anderes),
            ("conflict markers are still in: eins.md", Anderes),
            (GIT_FEHLT, Anderes),
        ];
        for (text, erwartet) in faelle {
            assert_eq!(hindernis(text), erwartet, "{text}");
        }
    }

    #[test]
    fn the_switch_is_on_by_default_and_local() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(auto_an(tmp.path()));
        auto_setzen(tmp.path(), false).unwrap();
        assert!(!auto_an(tmp.path()));
        let datei = tmp.path().join(".lern").join("sync.json");
        assert_eq!(
            fs::read_to_string(&datei).unwrap(),
            "{\n  \"auto\": false\n}\n"
        );
        auto_setzen(tmp.path(), true).unwrap();
        assert!(auto_an(tmp.path()));
        fs::write(&datei, "{kaputt").unwrap();
        assert!(
            auto_an(tmp.path()),
            "a damaged file falls back to the standard"
        );
    }

    #[test]
    fn the_live_copy_never_syncs_on_its_own_even_with_the_real_remote() {
        let (tmp, a, _b) = setup();
        assert_eq!(auto_sperre(&a, false).unwrap(), None);
        // what the test and live instances of the app know about themselves
        assert_eq!(auto_sperre(&a, true).unwrap(), Some(AutoAus::Testinstanz));

        // `scripts/live-debug.ps1` writes the marker next to the copy it opens
        fs::write(tmp.path().join(LIVE_MARKE), "C:\\echter\\vault\n").unwrap();
        assert_eq!(auto_sperre(&a, false).unwrap(), Some(AutoAus::LiveKopie));
        // the switch on this device cannot turn it on again
        auto_setzen(&a, true).unwrap();
        assert_eq!(auto_sperre(&a, false).unwrap(), Some(AutoAus::LiveKopie));
    }

    #[test]
    fn no_automatic_sync_without_the_switch_git_or_a_remote() {
        let (_tmp, a, _b) = setup();
        auto_setzen(&a, false).unwrap();
        assert_eq!(auto_sperre(&a, false).unwrap(), Some(AutoAus::Schalter));

        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            auto_sperre(tmp.path(), false).unwrap(),
            Some(AutoAus::KeinGit)
        );
        git(tmp.path(), &["init", "-b", "main"]);
        assert_eq!(
            auto_sperre(tmp.path(), false).unwrap(),
            Some(AutoAus::KeinRemote)
        );
    }

    #[test]
    fn lokal_offen_sees_changes_and_unpushed_commits() {
        let (_tmp, a, _b) = setup();
        assert!(!lokal_offen(&a).unwrap());
        fs::write(a.join("neu.md"), "x\n").unwrap();
        assert!(lokal_offen(&a).unwrap());
        GitSync::new(&a).commit_all("neu").unwrap();
        assert!(lokal_offen(&a).unwrap(), "committed, not pushed");
        GitSync::new(&a).push().unwrap();
        assert!(!lokal_offen(&a).unwrap());
    }

    #[test]
    fn the_watch_ignores_git_and_the_local_folder() {
        let w = vec![PathBuf::from("/v")];
        assert!(zaehlt_fuer_sync(&w, Path::new("/v/notizen/a.md")));
        assert!(zaehlt_fuer_sync(&w, Path::new("/v/logs.jsonl")));
        assert!(!zaehlt_fuer_sync(&w, Path::new("/v/.git/index.lock")));
        assert!(!zaehlt_fuer_sync(&w, Path::new("/v/.git")));
        assert!(!zaehlt_fuer_sync(&w, Path::new("/v/.lern/index.sqlite")));
        assert!(zaehlt_fuer_sync(&w, Path::new("/v/notizen/.lernen.md")));
        // another spelling of the root
        assert!(!zaehlt_fuer_sync(&w, Path::new("/anders/v/.git/HEAD")));
        assert!(zaehlt_fuer_sync(&w, Path::new("/anders/v/a.md")));
    }

    #[test]
    fn the_watch_reports_a_change_of_the_vault() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir(tmp.path().join(".git")).unwrap();
        fs::create_dir(tmp.path().join(".lern")).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _wache = AenderungsWache::start(tmp.path(), move || {
            let _ = tx.send(());
        })
        .unwrap();
        fs::write(tmp.path().join(".git").join("index.lock"), "x").unwrap();
        fs::write(tmp.path().join(".lern").join("sync.json"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(800));
        assert!(rx.try_recv().is_err(), "own files set nothing off");
        fs::write(tmp.path().join("notiz.md"), "neu\n").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(10)).is_ok());
    }

    #[test]
    fn the_watch_survives_a_panicking_callback_and_rejects_missing_root() {
        let tmp = tempfile::tempdir().unwrap();
        let fehlt = tmp.path().join("nicht-da");
        assert!(AenderungsWache::start(&fehlt, || {}).is_err());

        let (tx, rx) = std::sync::mpsc::channel();
        let anzahl = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let zaehler = std::sync::Arc::clone(&anzahl);
        let _wache = AenderungsWache::start(tmp.path(), move || {
            let n = zaehler.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if n == 0 {
                panic!("erster Callback-Fehler darf Watcher nicht abbrechen");
            }
            let _ = tx.send(n);
        })
        .unwrap();

        fs::write(tmp.path().join("eins.md"), "1\n").unwrap();
        std::thread::sleep(Duration::from_millis(300));
        fs::write(tmp.path().join("zwei.md"), "2\n").unwrap();
        assert!(
            rx.recv_timeout(Duration::from_secs(10)).is_ok(),
            "watcher must keep delivering events after a callback panic"
        );
    }

    #[test]
    fn auto_takt_runs_on_opening_after_quiet_and_regularly() {
        let t0 = Instant::now();
        let s = Duration::from_secs;
        let mut takt = AutoTakt::neu(t0);
        assert_eq!(takt.faellig(t0), Some(Anlass::Takt), "on opening");
        takt.gelaufen(t0, t0 + s(2), Ausgang::Fertig);
        assert_eq!(takt.faellig(t0 + s(3)), None);
        assert_eq!(takt.naechster(), t0 + s(2) + TAKT);

        // a burst of changes: due 60 s after the last one, not the first
        takt.aenderung(t0 + s(10));
        takt.aenderung(t0 + s(40));
        assert!(takt.offen());
        assert_eq!(takt.faellig(t0 + s(80)), None);
        assert_eq!(takt.naechster(), t0 + s(100));
        assert_eq!(takt.faellig(t0 + s(100)), Some(Anlass::Aenderung));
        // a change while the run is going stays open
        takt.aenderung(t0 + s(101));
        takt.gelaufen(t0 + s(100), t0 + s(103), Ausgang::Fertig);
        assert!(takt.offen());
        assert_eq!(takt.faellig(t0 + s(161)), Some(Anlass::Aenderung));
        takt.nichts_zu_tun(t0 + s(161));
        assert!(!takt.offen());

        // nothing changes: the regular run
        assert_eq!(takt.faellig(t0 + s(103) + TAKT), Some(Anlass::Takt));
    }

    #[test]
    fn auto_takt_waits_quietly_when_busy_or_offline() {
        let t0 = Instant::now();
        let s = Duration::from_secs;
        let mut takt = AutoTakt::neu(t0);
        takt.gelaufen(t0, t0, Ausgang::Hindernis(Hindernis::Offline));
        assert_eq!(
            takt.faellig(t0 + s(60)),
            None,
            "no new attempt every second"
        );
        takt.aenderung(t0 + s(1));
        assert_eq!(
            takt.faellig(t0 + s(100)),
            None,
            "a change does not hurry it"
        );
        assert_eq!(takt.naechster(), t0 + OFFLINE_NOCHMAL);
        assert_eq!(takt.faellig(t0 + OFFLINE_NOCHMAL), Some(Anlass::Takt));

        // busy: again in a moment, but not forever
        let mut t = t0 + OFFLINE_NOCHMAL;
        for _ in 0..BESCHAEFTIGT_HOECHSTENS {
            takt.gelaufen(t, t, Ausgang::Hindernis(Hindernis::Beschaeftigt));
            assert_eq!(takt.naechster(), t + BESCHAEFTIGT_NOCHMAL);
            t += BESCHAEFTIGT_NOCHMAL;
        }
        takt.gelaufen(t, t, Ausgang::Hindernis(Hindernis::Beschaeftigt));
        assert_eq!(takt.naechster(), t + TAKT);
        assert!(takt.offen(), "failed runs leave the change open");
        // one success starts the count again
        takt.gelaufen(t + TAKT, t + TAKT, Ausgang::Fertig);
        assert!(!takt.offen());
        let t = t + TAKT * 2;
        takt.gelaufen(t, t, Ausgang::Hindernis(Hindernis::Beschaeftigt));
        assert_eq!(takt.naechster(), t + BESCHAEFTIGT_NOCHMAL);
    }

    #[test]
    fn auto_stand_json_names_its_kind() {
        let json = |s: &AutoStand| serde_json::to_value(s).unwrap();
        assert_eq!(
            json(&AutoStand::Aus {
                grund: AutoAus::LiveKopie
            }),
            serde_json::json!({"art": "aus", "grund": "live_kopie"})
        );
        assert_eq!(
            json(&AutoStand::Laeuft),
            serde_json::json!({"art": "laeuft"})
        );
        assert_eq!(
            json(&AutoStand::Wartet {
                grund: Hindernis::Offline,
                text: "x".into()
            }),
            serde_json::json!({"art": "wartet", "grund": "offline", "text": "x"})
        );
    }

    #[test]
    fn status_lists_changes_and_counts() {
        let (_tmp, a, _b) = setup();
        let s = GitSync::new(&a);
        fs::write(a.join("neu.md"), "x").unwrap();
        let st = s.status().unwrap();
        assert_eq!(st.branch, "main");
        assert_eq!(st.changed, vec!["neu.md".to_string()]);
        assert_eq!((st.ahead, st.behind), (Some(0), Some(0)));
    }

    #[test]
    fn snapshot_tag_rotation_keeps_newest_and_leaves_other_tags() {
        let (_tmp, a, _b) = setup();
        let s = GitSync::new(&a);
        for tag in [
            "v1.0.0",
            "snapshot/2026-01-01T00-00-00Z",
            "snapshot/2026-01-01T00-00-00Z-2",
            "snapshot/2026-01-01T00-00-00Z-10",
            "snapshot/2026-01-02T00-00-00Z",
            "snapshot/2026-01-03T00-00-00Z",
        ] {
            git(&a, &["tag", tag]);
        }

        s.snapshot_tags_rotieren(3).unwrap();

        let verbleibend: Vec<String> = snapshot_tags(&a).lines().map(ToString::to_string).collect();
        assert_eq!(
            verbleibend,
            vec![
                "snapshot/2026-01-01T00-00-00Z-10",
                "snapshot/2026-01-02T00-00-00Z",
                "snapshot/2026-01-03T00-00-00Z",
            ]
        );
        assert!(s.tag_exists("v1.0.0").unwrap());
    }

    #[test]
    fn sync_jetzt_enforces_local_bilder_sync_and_size_limits_before_commit() {
        let tmp = tempfile::tempdir().unwrap();
        let bare = tmp.path().join("remote.git");
        let a = tmp.path().join("a");
        let b = tmp.path().join("b");
        fs::create_dir(&bare).unwrap();
        git_bare(&bare, &["init", "--bare", "-b", "main"]);

        let va = crate::vault::Vault::init(&a).unwrap();
        crate::feedback::sichere_ignore(&va).unwrap();
        git(&a, &["init", "-b", "main"]);
        git(&a, &["config", "user.name", "a"]);
        git(&a, &["config", "user.email", "test@example.invalid"]);
        git(&a, &["config", "commit.gpgsign", "false"]);
        git(&a, &["config", "core.autocrlf", "false"]);
        git(&a, &["remote", "add", "origin", bare.to_str().unwrap()]);
        GitSync::new(&a).commit_all("init").unwrap();
        git(&a, &["push", "-u", "origin", "main"]);

        git(
            tmp.path(),
            &["clone", bare.to_str().unwrap(), b.to_str().unwrap()],
        );
        git(&b, &["config", "user.name", "b"]);
        git(&b, &["config", "user.email", "test@example.invalid"]);
        git(&b, &["config", "commit.gpgsign", "false"]);
        git(&b, &["config", "core.autocrlf", "false"]);
        let vb = crate::vault::Vault::open(&b).unwrap();

        // Device A enables screenshot sync and pushes `.gitignore` without `eingang/feedback/bilder/`.
        crate::feedback::bilder_sync_setzen(&va, true).unwrap();
        sync_jetzt(&a, "a enables bilder sync").unwrap();

        // Device B keeps screenshot sync OFF and has a local image.
        let bilder_b = b.join("eingang/feedback/bilder");
        fs::create_dir_all(&bilder_b).unwrap();
        fs::write(bilder_b.join("lokal-b.png"), vec![0u8; 4096]).unwrap();

        // First sync on B pulls A's `.gitignore` (which does not ignore `eingang/feedback/bilder/`).
        sync_jetzt(&b, "b pull").unwrap();
        // Second sync on B must enforce B's local OFF switch before `git add -A`.
        fs::write(b.join("notiz.md"), "hallo\n").unwrap();
        sync_jetzt(&b, "b sync").unwrap();

        let tracked = GitSync::new(&b)
            .run(&["ls-files", "eingang/feedback/bilder"])
            .unwrap()
            .1;
        assert!(
            tracked.trim().is_empty(),
            "device B with bilder_sync OFF must never commit local images: {tracked}"
        );
        assert!(fs::read_to_string(b.join(".gitignore"))
            .unwrap()
            .lines()
            .any(|l| l.trim() == "eingang/feedback/bilder/"));

        // Now both devices enable sync; B has a local >400 KB image and a small image.
        crate::feedback::bilder_sync_setzen(&vb, true).unwrap();
        fs::write(
            bilder_b.join("lokal-gross.png"),
            vec![0u8; crate::feedback::SCREENSHOT_MAX_BYTES + 1024],
        )
        .unwrap();
        fs::write(bilder_b.join("lokal-klein.png"), vec![0u8; 4096]).unwrap();
        // Device A pushes `.gitignore` (from A, which does not list B's oversized file).
        crate::feedback::sichere_ignore(&va).unwrap();
        sync_jetzt(&a, "a sync").unwrap();

        // B syncs: `sichere_ignore` before commit keeps `lokal-gross.png` out of Git.
        sync_jetzt(&b, "b sync 2").unwrap();
        let tracked2 = GitSync::new(&b)
            .run(&["ls-files", "eingang/feedback/bilder"])
            .unwrap()
            .1;
        assert!(
            !tracked2.contains("lokal-gross.png"),
            "oversized >400 KB file on B must not be committed: {tracked2}"
        );
        assert!(
            tracked2.contains("lokal-klein.png"),
            "small screenshot on B should sync when enabled: {tracked2}"
        );
    }
}

#[cfg(test)]
mod serialize_tests {
    use super::*;

    #[test]
    fn pull_outcome_json_is_tagged() {
        let json = |o: &PullOutcome| serde_json::to_value(o).unwrap();
        assert_eq!(
            json(&PullOutcome::UpToDate),
            serde_json::json!({"art": "up_to_date"})
        );
        assert_eq!(
            json(&PullOutcome::Merged),
            serde_json::json!({"art": "merged"})
        );
        let conflicts = PullOutcome::Conflicts(vec![Conflict {
            path: "a.md".into(),
        }]);
        assert_eq!(
            json(&conflicts),
            serde_json::json!({"art": "conflicts", "konflikte": [{"path": "a.md"}]})
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn host_bibliotheken_filters_appimage_paths_and_preload() {
        use std::ffi::OsStr;

        let env_of = |appdir: Option<&str>, lib: Option<&str>, preload: Option<&str>| {
            let mut cmd = Command::new("true");
            host_bibliotheken(
                &mut cmd,
                appdir.map(Path::new),
                lib.map(OsStr::new),
                preload.map(OsStr::new),
            );
            let mut lib_out = None;
            let mut preload_out = None;
            for (k, v) in cmd.get_envs() {
                if k == "LD_LIBRARY_PATH" {
                    lib_out = Some(v.map(|s| s.to_string_lossy().into_owned()));
                } else if k == "LD_PRELOAD" {
                    preload_out = Some(v.map(|s| s.to_string_lossy().into_owned()));
                }
            }
            (lib_out, preload_out)
        };

        // APPDIR with and without trailing slash, plus trailing slash and colon in LD_LIBRARY_PATH.
        assert_eq!(
            env_of(
                Some("/tmp/.mount_brainfjjcdbA"),
                Some("/tmp/.mount_brainfjjcdbA/usr/lib/:"),
                None,
            ),
            (Some(None), None),
        );
        assert_eq!(
            env_of(
                Some("/tmp/.mount_brainfjjcdbA/"),
                Some("/tmp/.mount_brainfjjcdbA/usr/lib/:/opt/lib:"),
                None,
            ),
            (Some(Some("/opt/lib".into())), None),
        );

        // Missing APPDIR or different APPDIR after updater restart still drops `/tmp/.mount_*`.
        assert_eq!(
            env_of(
                None,
                Some("/tmp/.mount_brainfjjcdbA/usr/lib:/opt/lib"),
                None,
            ),
            (Some(Some("/opt/lib".into())), None),
        );
        assert_eq!(
            env_of(
                Some("/tmp/.mount_brainfNEW"),
                Some("/tmp/.mount_brainfNEW/usr/lib:/tmp/.mount_brainfOLD/usr/lib"),
                None,
            ),
            (Some(None), None),
        );

        // Non-`/tmp/.mount_*` APPDIR (e.g. extracted AppImage) uses component-wise prefix match.
        assert_eq!(
            env_of(
                Some("/opt/app"),
                Some("/opt/app/usr/lib:/opt/app2/lib:/opt/app/"),
                None,
            ),
            (Some(Some("/opt/app2/lib".into())), None),
        );

        // Outside an AppImage, host LD_LIBRARY_PATH and LD_PRELOAD are left untouched.
        assert_eq!(
            env_of(None, Some("/opt/lib"), Some("/usr/lib/libhost.so")),
            (None, None),
        );

        // LD_PRELOAD entries inside APPDIR or `/tmp/.mount_*` are removed, host entries kept.
        assert_eq!(
            env_of(
                Some("/tmp/.mount_brainfNEW"),
                None,
                Some("/tmp/.mount_brainfOLD/usr/lib/libhook.so /usr/lib/libhost.so"),
            ),
            (None, Some(Some("/usr/lib/libhost.so".into()))),
        );
        assert_eq!(
            env_of(
                None,
                None,
                Some("/tmp/.mount_brainfjjcdbA/usr/lib/libhook.so"),
            ),
            (None, Some(None)),
        );
    }
}
