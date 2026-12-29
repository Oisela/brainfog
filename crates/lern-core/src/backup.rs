//! Backup of the vault as a verified `git bundle`.
//!
//! A bundle holds every ref (branches and tags) and all history in one file, so one copy on
//! an external SSD or in a drive is a complete, clonable vault. Like `sync`, this goes
//! through the `git` command line (no C library, the core must build for Android later).
//!
//! A bundle also holds what is not committed yet: the working tree goes into a commit of its
//! own, which only the ref `refs/lern/stand` points to, and that ref exists only while the
//! bundle is written. So no branch and no history in the vault changes (committing stays the
//! user's decision, `lern sync`), and a backup still has the newest log lines. A restore takes
//! that ref first if it is fit to come back (see [`wiederherstellen`]); a plain `git clone` of
//! the bundle shows the last commit, the rest comes with
//! `git fetch <bundle> refs/lern/stand:stand`. Ignored files (`.lern/`, PDFs) are not in it. If
//! git cannot read the working tree, the bundle goes without that ref and the report says so.
//!
//! Encryption of the bundle is planned (PLAN.md section 6) but not implemented yet.

pub mod wiederherstellen;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Datelike, FixedOffset, NaiveDate};
use serde::Serialize;
use tempfile::TempPath;

use crate::atomic::{retry_rename, wiederhol_art};
use crate::error::{io, Error, Result};
use crate::id::Id;
use crate::sync::{ausfuehren, git_command, sync_sperre, GitSync, SPERRE_WARTEN};
use crate::vault::Vault;
use wiederherstellen::{Git, STAND_REF};

/// Result of a successful backup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupReport {
    /// Absolute path of the finished bundle.
    pub pfad: PathBuf,
    /// Size of the bundle in bytes.
    pub groesse: u64,
    /// Files with uncommitted changes (including untracked ones). The bundle holds them under
    /// `refs/lern/stand`, unless `ohne_stand` says otherwise; on other devices they arrive only
    /// with a sync.
    pub uncommitted: usize,
    /// Why the working tree could not be saved, so the bundle holds only the commits.
    pub ohne_stand: Option<String>,
}

/// Writes a verified bundle of the git repo at `vault_root` into `dest_dir`.
///
/// The file name carries the date; an existing file is never overwritten, a later name
/// (time, then counter) is taken instead. The bundle is written to a temporary file next to
/// the target, verified, and only then renamed, so a failed backup leaves nothing behind
/// and a finished file is never half-written.
///
/// `dest_dir` must lie outside the vault: otherwise `lern sync` would commit the bundle
/// into the very repo it backs up.
pub fn backup(vault_root: &Path, dest_dir: &Path) -> Result<BackupReport> {
    let (report, ohne_stand) = mit_stand(vault_root, |stand| {
        backup_with(
            vault_root,
            dest_dir,
            "lern",
            verify_mit_stand(vault_root, stand),
        )
    })?;
    Ok(BackupReport {
        ohne_stand,
        ..report
    })
}

/// A vault can only be bundled as a git repository with at least one commit. The `.git` entry
/// is required on purpose: a vault inside another repo must not silently back up that parent.
fn pruefe_repo(vault_root: &Path) -> Result<()> {
    if !vault_root.join(".git").exists() {
        return Err(Error::Git(format!(
            "{} is not a git repository (run `lern sync` once to set it up)",
            vault_root.display()
        )));
    }
    if !GitSync::new(vault_root).has_commits()? {
        return Err(Error::Git(
            "the repository has no commit yet, there is nothing to back up".into(),
        ));
    }
    Ok(())
}

/// Runs `schritt` with the working tree saved as a commit on top of `HEAD` (see the module
/// comment) and passes that commit in; without changes it is `HEAD` itself. Branch, index and
/// files stay as they are. The ref is gone afterwards, also if `schritt` fails, and the commit
/// is left to git's cleanup.
///
/// If git cannot save the working tree, `schritt` gets `HEAD` too and the reason comes back with
/// its result: one file git cannot read must not cost the backup of everything else, least of
/// all the snapshot before an update.
fn mit_stand<T>(
    vault_root: &Path,
    schritt: impl FnOnce(&str) -> Result<T>,
) -> Result<(T, Option<String>)> {
    pruefe_repo(vault_root)?;
    let _sperre = sync_sperre(vault_root, SPERRE_WARTEN)?;
    mit_stand_gesperrt(vault_root, schritt)
}

fn mit_stand_gesperrt<T>(
    vault_root: &Path,
    schritt: impl FnOnce(&str) -> Result<T>,
) -> Result<(T, Option<String>)> {
    let git = Git(vault_root);
    // Clean up an orphaned restore ref left by a previous crash before `bundle --all`.
    let _ = git.ok(&["update-ref", "-d", wiederherstellen::QUELLE_REF]);
    let head = git.rev("HEAD")?;
    let (stand, ohne_stand) = match git.stand_mit_aenderungen(&head, &[]) {
        Ok(stand) => (stand, None),
        Err(e) => (head.clone(), Some(e.to_string())),
    };
    if stand == head {
        // Left by a crash, it would pass for the state of this bundle.
        let _ = git.ok(&["update-ref", "-d", STAND_REF]);
        return Ok((schritt(&stand)?, ohne_stand));
    }
    git.ok(&["update-ref", STAND_REF, stand.as_str()])?;
    let ergebnis = schritt(&stand);
    // Only our own: the ref has one name, and the app and `lern` may both be at work.
    let _ = git.ok(&["update-ref", "-d", STAND_REF, stand.as_str()]);
    Ok((ergebnis?, ohne_stand))
}

/// The verification of a bundle with a saved state: [`verify_bundle`], and the state really is
/// in it. Another process may have removed the ref in between, and such a bundle must not count
/// as complete.
fn verify_mit_stand<'a>(
    vault_root: &'a Path,
    stand: &'a str,
) -> impl FnOnce(&Path) -> Result<()> + 'a {
    move |bundle| {
        verify_bundle(bundle)?;
        let heads = GitSync::new(vault_root).ok(&["bundle", "list-heads", path_str(bundle)?])?;
        if heads.lines().any(|l| l.starts_with(stand)) {
            return Ok(());
        }
        Err(Error::Git(format!(
            "the bundle lacks the saved state {stand}, a second backup may have run: try again"
        )))
    }
}

/// Result of [`snapshot_vor_update`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateSnapshot {
    /// Tag on the vault's `HEAD`, e.g. `vor-update-0.5.0`.
    pub tag: String,
    /// The bundle, which contains the tag as well.
    pub backup: BackupReport,
}

/// Marks the state of the vault before the app is updated to `version` (S2).
///
/// Sets a local tag `vor-update-<version>` on the current state (`HEAD`, or the saved working
/// tree if something is not committed) and writes a verified bundle named
/// `vor-update-<version>-<date>.bundle` into `dest_dir`. A way back to an older app
/// version then has a fixed point even if an update changed the data. Tags are never moved:
/// if the name is taken (the update was started twice), `-2`, `-3`, ... is appended, so every
/// snapshot stays findable. If the bundle fails, the new tag is removed again. If the working
/// tree cannot be saved, tag and bundle hold the last commit and `backup.ohne_stand` says why.
pub fn snapshot_vor_update(
    vault_root: &Path,
    dest_dir: &Path,
    version: &str,
) -> Result<UpdateSnapshot> {
    check_version(version)?;
    let (snapshot, ohne_stand) = mit_stand(vault_root, |stand| {
        let git = GitSync::new(vault_root);
        let base = format!("vor-update-{version}");
        let mut tag = base.clone();
        let mut n = 1;
        while git.tag_exists(&tag)? {
            n += 1;
            tag = format!("{base}-{n}");
        }
        // Lightweight on purpose: an annotated tag needs a git identity, which a fresh vault
        // may not have. `lern sync` pushes only the branch, so the tag stays local like
        // `snapshot/...`.
        git.ok(&["tag", &tag, stand])?;
        match backup_with(
            vault_root,
            dest_dir,
            &base,
            verify_mit_stand(vault_root, stand),
        ) {
            Ok(backup) => Ok(UpdateSnapshot { tag, backup }),
            Err(e) => {
                // Best effort: a leftover tag would claim a snapshot that does not exist.
                let _ = git.ok(&["tag", "-d", &tag]);
                Err(e)
            }
        }
    })?;
    Ok(UpdateSnapshot {
        backup: BackupReport {
            ohne_stand,
            ..snapshot.backup
        },
        ..snapshot
    })
}

/// Release versions only (`0.5.0`, `v1.2.3-beta.1`): the text becomes part of a tag and a
/// file name, so anything git or Windows could misread is rejected up front.
fn check_version(version: &str) -> Result<()> {
    let ok = !version.is_empty()
        && version.len() <= 64
        && version.starts_with(|c: char| c.is_ascii_alphanumeric())
        && version.ends_with(|c: char| c.is_ascii_alphanumeric())
        && !version.contains("..")
        && !version.ends_with(".lock")
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'));
    if ok {
        Ok(())
    } else {
        Err(Error::Git(format!(
            "invalid version for an update snapshot: {version:?} (expected e.g. 0.5.0)"
        )))
    }
}

/// `backup` with the file name prefix and an injectable verification, so the cleanup after a
/// failed check is testable.
fn backup_with(
    vault_root: &Path,
    dest_dir: &Path,
    prefix: &str,
    verify: impl FnOnce(&Path) -> Result<()>,
) -> Result<BackupReport> {
    pruefe_repo(vault_root)?;
    let git = GitSync::new(vault_root);
    // git runs with `-C <vault>`, so a relative bundle path would resolve against the vault.
    let dest_dir = std::path::absolute(dest_dir).map_err(io(dest_dir))?;
    reject_inside(vault_root, &dest_dir)?;
    std::fs::create_dir_all(&dest_dir).map_err(io(&dest_dir))?;

    // Dropping the TempPath deletes the file, which covers every error path below.
    let tmp_name = dest_dir.join(format!(".lern-backup-{}.tmp", Id::new()));
    let mut tmp = TempPath::try_from_path(&tmp_name).map_err(io(&tmp_name))?;
    git.ok(&["bundle", "create", path_str(&tmp)?, "--all"])?;
    verify(&tmp)?;
    // The data must be on disk before the final name exists, or a crash could leave a
    // bundle under the real name that is cut off.
    std::fs::OpenOptions::new()
        .write(true)
        .open(&tmp)
        .and_then(|f| f.sync_all())
        .map_err(io(&*tmp))?;
    let uncommitted = git.changed_paths()?.len();

    let now = chrono::Local::now();
    let date = now.format("%Y-%m-%d").to_string();
    let time = now.format("%H%M%S").to_string();
    let mut name_no = 0u32;
    let mut denied = 0u32;
    loop {
        let name = match name_no {
            0 => format!("{prefix}-{date}.bundle"),
            1 => format!("{prefix}-{date}-{time}.bundle"),
            n => format!("{prefix}-{date}-{time}-{n}.bundle"),
        };
        let target = dest_dir.join(name);
        // `persist_noclobber` fails instead of replacing a backup that already exists.
        match tmp.persist_noclobber(&target) {
            Ok(()) => {
                let groesse = std::fs::metadata(&target).map_err(io(&target))?.len();
                return Ok(BackupReport {
                    pfad: target,
                    groesse,
                    uncommitted,
                    ohne_stand: None,
                });
            }
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => {
                name_no += 1;
                tmp = e.path;
            }
            Err(e) if retry_rename(wiederhol_art(&e.error), &mut denied) => tmp = e.path,
            Err(e) => return Err(io(&target)(e.error)),
        }
    }
}

/// Checks that the bundle is complete and its objects are readable.
///
/// `git bundle verify` only looks at the header and prerequisites, so a cut-off or corrupt
/// pack still passes. `unbundle` runs `index-pack`, which checks the pack checksum and every
/// object; it runs in a throwaway repo so the vault itself is never touched.
fn verify_bundle(bundle: &Path) -> Result<()> {
    // In the system temp dir, not next to the bundle: on exFAT/FAT32 drives (external SSD,
    // Google Drive for Desktop) files have no real owner, and git refuses such a repo as
    // "dubious ownership". The unpacked vault is small. Dropping the guard removes it.
    let scratch = tempfile::Builder::new()
        .prefix("lern-verify-")
        .tempdir()
        .map_err(io(std::env::temp_dir()))?;
    let run = |args: &[&std::ffi::OsStr]| -> Result<()> {
        let out = ausfuehren(git_command().args(args), scratch.path())?;
        if out.status.success() {
            return Ok(());
        }
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(Error::Git(format!(
            "the bundle failed verification, backup discarded: {err}"
        )))
    };
    // Not bare: under `safe.bareRepository=explicit` (some setups, Git 3 default) `-C` does
    // not find a bare repo and unbundle fails with "need a repository to unbundle".
    run(&["init".as_ref(), "-q".as_ref(), scratch.path().as_ref()])?;
    run(&[
        "-C".as_ref(),
        scratch.path().as_ref(),
        "bundle".as_ref(),
        "unbundle".as_ref(),
        bundle.as_ref(),
    ])
}

/// Fails if `dest` is the vault or lies below it. The target may not exist yet, so the
/// nearest existing ancestor is resolved (symlinks, `..`, casing) and the rest appended.
fn reject_inside(vault_root: &Path, dest: &Path) -> Result<()> {
    let vault = vault_root.canonicalize().map_err(io(vault_root))?;
    let mut rest = Vec::new();
    let mut existing = dest;
    while !existing.exists() {
        if existing
            .symlink_metadata()
            .is_ok_and(|m| m.file_type().is_symlink())
        {
            return Err(Error::Git(format!(
                "invalid backup target (broken symlink): {}",
                dest.display()
            )));
        }
        let (Some(parent), Some(name)) = (existing.parent(), existing.file_name()) else {
            return Err(Error::Git(format!(
                "invalid backup target: {}",
                dest.display()
            )));
        };
        rest.push(name);
        existing = parent;
    }
    let mut resolved = existing.canonicalize().map_err(io(existing))?;
    resolved.extend(rest.iter().rev());
    if resolved.starts_with(&vault) {
        return Err(Error::Git(format!(
            "the backup target {} lies inside the vault; choose a folder outside it",
            dest.display()
        )));
    }
    Ok(())
}

fn path_str(p: &Path) -> Result<&str> {
    p.to_str()
        .ok_or_else(|| Error::Git(format!("path is not valid UTF-8: {}", p.display())))
}

// ---------------------------------------------------------------------------
// Automatic backups (F-BAK2)
// ---------------------------------------------------------------------------

/// If no earlier backup is younger than this many days, the clock may have jumped, and the
/// cleanup skips this run. After a real pause only one run is skipped.
const UHR_SPRUNG_TAGE: i64 = 7;
/// The newest this many bundles always stay. A clock that stays wrong names its bundles wrong
/// too, so the jump shows only once and the rule above does not hold on the next run.
const IMMER_BEHALTEN: usize = 7;
/// Every automatic backup of the last this many days stays (today included).
pub const TAEGLICH_TAGE: i64 = 14;
/// Within the last this many weeks the newest backup of each calendar week stays as well.
pub const WOECHENTLICH_WOCHEN: i64 = 8;
/// The app warns once the newest backup is older than this many days.
pub const WARNUNG_AB_TAGEN: i64 = 3;

/// File name prefix of the bundles that [`aufraeumen`] may delete. Snapshots before an update
/// (`vor-update-…`) and anything else in the folder are never touched.
const AUTO_PREFIX: &str = "lern";

/// One bundle in the folder of automatic backups.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BackupEintrag.ts"))]
pub struct BackupEintrag {
    pub pfad: String,
    /// Day from the file name (ISO date); the cleanup rule works on it.
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub datum: NaiveDate,
    /// When the file was written, local time with offset (ISO); `None` if the file system
    /// does not say.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zeit: Option<DateTime<FixedOffset>>,
    // ts-rs would map u64 to a JS big integer; a vault bundle always fits a plain number.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub groesse: u64,
}

/// What the settings show about backups ("Letztes Backup: heute 08:12").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BackupStatus.ts"))]
pub struct BackupStatus {
    /// Folder of the automatic backups of this vault.
    pub ordner: String,
    pub letztes: Option<BackupEintrag>,
    pub anzahl: usize,
    /// No backup at all, or the newest one is older than [`WARNUNG_AB_TAGEN`] days.
    pub warnung: bool,
    /// Uncommitted changes in the vault: the next bundle holds them, other devices get them
    /// with a sync. `None` if the vault is not a git repository yet.
    pub uncommitted: Option<usize>,
}

/// Result of a backup written by [`backup_jetzt`] or [`auto_backup`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BackupNeu.ts"))]
pub struct BackupNeu {
    pub eintrag: BackupEintrag,
    /// Changed files that are not committed; the bundle holds them unless `ohne_stand` is set.
    pub uncommitted: usize,
    /// Old bundles removed by the cleanup rule afterwards.
    pub aufgeraeumt: usize,
    /// Why the cleanup stopped early, if it did. The backup itself is fine then; the
    /// remaining old bundles go on the next run.
    pub aufraeumen_fehler: Option<String>,
    /// Why the working tree could not be saved, so the bundle holds only the commits.
    pub ohne_stand: Option<String>,
}

/// Folder for the automatic backups of `vault` below `basis` (the app's `backups` folder).
///
/// The name holds the vault ID and a hash of the vault's location: a copy of the vault (live
/// mode, UI test) has the same ID, and its backups must neither count as backups of the real
/// vault nor be cleaned up together with them.
pub fn auto_ordner(basis: &Path, vault: &Vault) -> Result<PathBuf> {
    let root = vault.root().canonicalize().map_err(io(vault.root()))?;
    let hash = fnv1a(root.to_string_lossy().as_bytes());
    Ok(basis.join(format!("{}-{:08x}", vault.info().id, hash as u32)))
}

/// FNV-1a, 64 bit: stable across Rust versions, unlike `DefaultHasher`.
pub(crate) fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// The daily backup: writes one bundle into `dir` unless there already is one from `heute`,
/// then cleans up. `None` means today's backup existed and nothing was done.
///
/// Meant to run when the app starts (or by a scheduled `lern backup --auto`), so that at
/// most one automatic backup per day accumulates however often the app is opened.
pub fn auto_backup(vault_root: &Path, dir: &Path, heute: NaiveDate) -> Result<Option<BackupNeu>> {
    pruefe_repo(vault_root)?;
    let _sperre = sync_sperre(vault_root, SPERRE_WARTEN)?;
    if liste(dir)?.iter().any(|(e, _)| e.datum == heute) {
        return Ok(None);
    }
    backup_jetzt_gesperrt(vault_root, dir, heute, aufraeumen_ausser).map(Some)
}

/// [`auto_backup`] for today on this machine's clock (for the CLI and the app's start).
pub fn auto_backup_heute(vault_root: &Path, dir: &Path) -> Result<Option<BackupNeu>> {
    auto_backup(vault_root, dir, chrono::Local::now().date_naive())
}

/// "Backup jetzt": always writes a new bundle into `dir`, then cleans up by the fixed rule.
pub fn backup_jetzt(vault_root: &Path, dir: &Path, heute: NaiveDate) -> Result<BackupNeu> {
    backup_jetzt_mit(vault_root, dir, heute, aufraeumen_ausser)
}

/// `backup_jetzt` with an injectable cleanup, so a failing cleanup is testable.
fn backup_jetzt_mit(
    vault_root: &Path,
    dir: &Path,
    heute: NaiveDate,
    raeumen: impl FnOnce(&Path, NaiveDate, Option<&std::ffi::OsStr>) -> Result<Vec<PathBuf>>,
) -> Result<BackupNeu> {
    pruefe_repo(vault_root)?;
    let _sperre = sync_sperre(vault_root, SPERRE_WARTEN)?;
    backup_jetzt_gesperrt(vault_root, dir, heute, raeumen)
}

fn backup_jetzt_gesperrt(
    vault_root: &Path,
    dir: &Path,
    heute: NaiveDate,
    raeumen: impl FnOnce(&Path, NaiveDate, Option<&std::ffi::OsStr>) -> Result<Vec<PathBuf>>,
) -> Result<BackupNeu> {
    let (report, ohne_stand) = mit_stand_gesperrt(vault_root, |stand| {
        backup_with(
            vault_root,
            dir,
            AUTO_PREFIX,
            verify_mit_stand(vault_root, stand),
        )
    })?;
    // Built from the new file itself, not from a listing that a concurrent cleanup could
    // disturb: from here on the backup has succeeded, whatever happens next.
    let meta = std::fs::metadata(&report.pfad).map_err(io(&report.pfad))?;
    let name = report.pfad.file_name();
    let datum = name
        .and_then(|n| n.to_str())
        .and_then(auto_name)
        .map_or(heute, |r| r.0);
    let eintrag = eintrag(&report.pfad, datum, &meta);
    // The cleanup must never cost the backup just written, whatever its date says, and a
    // failing cleanup must not turn a good backup into an error.
    let (aufgeraeumt, aufraeumen_fehler) = match raeumen(dir, heute, name) {
        Ok(weg) => (weg.len(), None),
        Err(e) => (0, Some(e.to_string())),
    };
    Ok(BackupNeu {
        eintrag,
        uncommitted: report.uncommitted,
        aufgeraeumt,
        aufraeumen_fehler,
        ohne_stand,
    })
}

fn system_time_to_fixed(t: std::time::SystemTime) -> Option<DateTime<FixedOffset>> {
    let utc = match t.duration_since(std::time::UNIX_EPOCH) {
        Ok(dur) => {
            let secs = i64::try_from(dur.as_secs()).ok()?;
            DateTime::<chrono::Utc>::from_timestamp(secs, dur.subsec_nanos())?
        }
        Err(err) => {
            let dur = err.duration();
            let secs = i64::try_from(dur.as_secs()).ok()?;
            let (neg_secs, nanos) = if dur.subsec_nanos() == 0 {
                (secs.checked_neg()?, 0)
            } else {
                (
                    secs.checked_add(1)?.checked_neg()?,
                    1_000_000_000 - dur.subsec_nanos(),
                )
            };
            DateTime::<chrono::Utc>::from_timestamp(neg_secs, nanos)?
        }
    };
    Some(utc.with_timezone(&chrono::Local).fixed_offset())
}

fn eintrag(pfad: &Path, datum: NaiveDate, meta: &std::fs::Metadata) -> BackupEintrag {
    BackupEintrag {
        pfad: pfad.display().to_string(),
        datum,
        zeit: meta.modified().ok().and_then(system_time_to_fixed),
        groesse: meta.len(),
    }
}

/// State of the automatic backups in `dir` at `jetzt`.
pub fn backup_status(
    vault_root: &Path,
    dir: &Path,
    jetzt: DateTime<FixedOffset>,
) -> Result<BackupStatus> {
    let eintraege = liste(dir)?;
    // A date in the future comes from a wrong clock and says nothing about the newest backup.
    let letztes = eintraege
        .iter()
        .rev()
        .find(|(e, _)| e.datum <= jetzt.date_naive())
        .map(|(e, _)| e.clone());
    let warnung = letztes
        .as_ref()
        .is_none_or(|e| (jetzt.date_naive() - e.datum).num_days() > WARNUNG_AB_TAGEN);
    let uncommitted = if vault_root.join(".git").exists() {
        Some(GitSync::new(vault_root).changed_paths()?.len())
    } else {
        None
    };
    Ok(BackupStatus {
        ordner: dir.display().to_string(),
        letztes,
        anzahl: eintraege.len(),
        warnung,
        uncommitted,
    })
}

/// Deletes old automatic backups in `dir` and returns the removed files.
///
/// The fixed rule: every bundle of the last [`TAEGLICH_TAGE`] days stays; of the older ones
/// within the last [`WOECHENTLICH_WOCHEN`] weeks the newest of each calendar week (ISO) stays;
/// everything older goes. The newest [`IMMER_BEHALTEN`] bundles always stay. If `heute` lies more
/// than [`UHR_SPRUNG_TAGE`] days after the newest bundle, nothing goes: a clock set wrong must not
/// empty the folder. Only `lern-<date>….bundle` files are considered.
pub fn aufraeumen(dir: &Path, heute: NaiveDate) -> Result<Vec<PathBuf>> {
    aufraeumen_ausser(dir, heute, None)
}

fn aufraeumen_ausser(
    dir: &Path,
    heute: NaiveDate,
    behalte: Option<&std::ffi::OsStr>,
) -> Result<Vec<PathBuf>> {
    let eintraege = liste(dir)?;
    // The bundle just written carries `heute` itself, so it does not count here.
    let ohne_neues = || {
        eintraege
            .iter()
            .filter(|(e, _)| behalte.is_none() || Path::new(&e.pfad).file_name() != behalte)
    };
    let neuestes = ohne_neues()
        .filter(|(e, _)| e.datum <= heute)
        .map(|(e, _)| e.datum)
        .max();
    if ohne_neues().next().is_some()
        && neuestes.is_none_or(|d| (heute - d).num_days() > UHR_SPRUNG_TAGE)
    {
        return Ok(Vec::new());
    }
    // Newest per ISO week, among the bundles young enough for the weekly rule.
    let mut neueste_der_woche: BTreeMap<(i32, u32), usize> = BTreeMap::new();
    for (i, (e, _)) in eintraege.iter().enumerate() {
        if (heute - e.datum).num_days() < WOECHENTLICH_WOCHEN * 7 {
            let w = e.datum.iso_week();
            // The list is sorted oldest first, so the last one per week wins.
            neueste_der_woche.insert((w.year(), w.week()), i);
        }
    }
    let mut weg = Vec::new();
    let mut denied = 0u32;
    for (i, (e, _)) in eintraege.iter().enumerate() {
        let alter = (heute - e.datum).num_days();
        let pfad = PathBuf::from(&e.pfad);
        let bleibt = alter < TAEGLICH_TAGE
            || neueste_der_woche.values().any(|&j| j == i)
            || i + IMMER_BEHALTEN >= eintraege.len()
            || (behalte.is_some() && pfad.file_name() == behalte);
        if !bleibt && loesche(&pfad, &mut denied, || std::fs::remove_file(&pfad))? {
            weg.push(pfad);
        }
    }
    Ok(weg)
}

/// Removes one old bundle with `remove`; `false` if it was already gone (another run, e.g. the
/// daily backup in the background and "Backup jetzt", cleaned up at the same time).
///
/// Tries again while a virus scanner or sync tool briefly holds the file. The caller shares
/// `denied` across the whole cleanup: it runs under the sync lock, so many locked files must
/// not add up their waits. What is still locked then goes on the next run.
fn loesche(
    pfad: &Path,
    denied: &mut u32,
    mut remove: impl FnMut() -> std::io::Result<()>,
) -> Result<bool> {
    loop {
        match remove() {
            Ok(()) => return Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(e) if retry_rename(wiederhol_art(&e), denied) => {}
            Err(e) => return Err(io(pfad)(e)),
        }
    }
}

/// Sort key within a day: plain name first, then by time and counter (see `backup_with`).
type Reihung = (NaiveDate, String, u32);

/// Automatic backups in `dir`, oldest first. A missing folder is an empty list.
fn liste(dir: &Path) -> Result<Vec<(BackupEintrag, Reihung)>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(dir)(e)),
    };
    let mut out = Vec::new();
    for entry in entries {
        let entry = entry.map_err(io(dir))?;
        let name = entry.file_name();
        let Some(reihung) = name.to_str().and_then(auto_name) else {
            continue;
        };
        // Gone between listing and reading: deleted by a concurrent cleanup.
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(io(entry.path())(e)),
        };
        if !meta.is_file() || meta.len() == 0 {
            continue;
        }
        out.push((eintrag(&entry.path(), reihung.0, &meta), reihung));
    }
    out.sort_by(|a, b| a.1.cmp(&b.1));
    Ok(out)
}

/// Parses `lern-<YYYY-MM-DD>.bundle`, `lern-<date>-<HHMMSS>.bundle` and
/// `lern-<date>-<HHMMSS>-<n>.bundle`; anything else is not an automatic backup.
fn auto_name(name: &str) -> Option<Reihung> {
    let rest = name
        .strip_prefix(AUTO_PREFIX)?
        .strip_prefix('-')?
        .strip_suffix(".bundle")?;
    let datum = NaiveDate::parse_from_str(rest.get(..10)?, "%Y-%m-%d").ok()?;
    let mut teile = rest.get(10..)?.split('-').skip(1);
    let zeit = match teile.next() {
        None => String::new(),
        Some(t) if t.len() == 6 && t.bytes().all(|b| b.is_ascii_digit()) => t.to_string(),
        Some(_) => return None,
    };
    let n = match teile.next() {
        None => 1,
        Some(n) => n.parse().ok().filter(|n| *n >= 2)?,
    };
    if teile.next().is_some() || (rest.len() > 10 && !rest[10..].starts_with('-')) {
        return None;
    }
    Some((datum, zeit, n))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = git_command()
            .arg("-C")
            .arg(dir)
            .args([
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.invalid",
            ])
            .args(["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// Repo with one commit, one tag and one extra branch.
    fn repo() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("vault");
        fs::create_dir(&dir).unwrap();
        git(&dir, &["init", "-b", "main"]);
        fs::write(dir.join("eins.md"), "inhalt\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-m", "init"]);
        git(&dir, &["tag", "v1"]);
        git(&dir, &["branch", "nebenzweig"]);
        (tmp, dir)
    }

    fn leftovers(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn creates_a_valid_dated_bundle() {
        let (tmp, vault) = repo();
        let dest = tmp.path().join("ziel").join("tief");
        let report = backup(&vault, &dest).unwrap();
        assert!(dest.is_dir(), "target folder is created");
        assert_eq!(report.uncommitted, 0);
        assert!(report.pfad.is_absolute());
        let name = report
            .pfad
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let date = chrono::Local::now().format("%Y-%m-%d").to_string();
        assert!(
            name.starts_with(&format!("lern-{date}")) && name.ends_with(".bundle"),
            "{name}"
        );
        assert_eq!(report.groesse, fs::metadata(&report.pfad).unwrap().len());
        assert!(report.groesse > 0);
        git(&vault, &["bundle", "verify", report.pfad.to_str().unwrap()]);
        assert_eq!(leftovers(&dest), vec![name], "no temp file stays behind");
    }

    #[test]
    fn bundle_can_be_cloned_with_content_and_all_refs() {
        let (tmp, vault) = repo();
        let report = backup(&vault, &tmp.path().join("ziel")).unwrap();
        let clone = tmp.path().join("klon");
        let out = git_command()
            // Windows runners default to core.autocrlf=true, which would rewrite the checkout.
            .args([
                "-c",
                "core.autocrlf=false",
                "clone",
                report.pfad.to_str().unwrap(),
            ])
            .arg(&clone)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(
            fs::read_to_string(clone.join("eins.md")).unwrap(),
            "inhalt\n"
        );
        assert_eq!(git(&clone, &["tag", "--list"]), "v1");
        assert!(git(&clone, &["branch", "-r"]).contains("origin/nebenzweig"));
    }

    #[test]
    fn second_backup_does_not_overwrite() {
        let (tmp, vault) = repo();
        let dest = tmp.path().join("ziel");
        let first = backup(&vault, &dest).unwrap();
        let before = fs::read(&first.pfad).unwrap();
        let second = backup(&vault, &dest).unwrap();
        let third = backup(&vault, &dest).unwrap();
        assert_ne!(first.pfad, second.pfad);
        assert_ne!(second.pfad, third.pfad);
        assert_ne!(first.pfad, third.pfad);
        assert_eq!(fs::read(&first.pfad).unwrap(), before);
        assert_eq!(leftovers(&dest).len(), 3);
    }

    #[test]
    fn plain_folder_is_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        fs::create_dir(&vault).unwrap();
        let dest = tmp.path().join("ziel");
        let err = backup(&vault, &dest).unwrap_err().to_string();
        assert!(err.contains("not a git repository"), "{err}");
        assert!(!dest.exists(), "nothing is created on failure");
    }

    #[test]
    fn repo_without_commit_is_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        fs::create_dir(&vault).unwrap();
        git(&vault, &["init", "-b", "main"]);
        fs::write(vault.join("a.md"), "x").unwrap();
        let dest = tmp.path().join("ziel");
        let err = backup(&vault, &dest).unwrap_err().to_string();
        assert!(err.contains("no commit"), "{err}");
        assert!(!dest.exists());
    }

    #[test]
    fn uncommitted_changes_land_in_the_bundle_but_not_in_the_history() {
        let (tmp, vault) = repo();
        fs::write(vault.join("eins.md"), "geändert\n").unwrap();
        fs::write(vault.join("neu.md"), "neu\n").unwrap();
        fs::write(vault.join("zeile.jsonl"), "{}\n").unwrap();
        git(&vault, &["add", "zeile.jsonl"]);
        let head = git(&vault, &["rev-parse", "HEAD"]);
        let status = git(&vault, &["status", "--porcelain"]);

        let report = backup(&vault, &tmp.path().join("ziel")).unwrap();

        assert_eq!(report.uncommitted, 3);
        // the vault is exactly as it was, no ref stays behind
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        assert_eq!(git(&vault, &["status", "--porcelain"]), status);
        assert_eq!(
            git(&vault, &["log", "--oneline", "--all"]).lines().count(),
            1
        );
        assert_eq!(git(&vault, &["for-each-ref", "refs/lern/"]), "");

        // a clone shows the commit, the saved state comes with its ref
        let pfad = report.pfad.to_str().unwrap();
        let clone = tmp.path().join("klon");
        git(tmp.path(), &["clone", pfad, clone.to_str().unwrap()]);
        assert_eq!(
            fs::read_to_string(clone.join("eins.md")).unwrap(),
            "inhalt\n"
        );
        assert!(!clone.join("neu.md").exists());
        git(&clone, &["fetch", "-q", pfad, "refs/lern/stand:stand"]);
        assert_eq!(git(&clone, &["show", "stand:eins.md"]), "geändert");
        assert_eq!(git(&clone, &["show", "stand:neu.md"]), "neu");
        assert_eq!(git(&clone, &["show", "stand:zeile.jsonl"]), "{}");
        assert_eq!(git(&clone, &["rev-parse", "stand^"]), head);
    }

    #[test]
    fn a_clean_vault_has_no_extra_ref_in_the_bundle_and_a_stale_one_is_dropped() {
        let (tmp, vault) = repo();
        // as if a crash had left the ref of an earlier backup
        let head = git(&vault, &["rev-parse", "HEAD"]);
        git(&vault, &["update-ref", STAND_REF, &head]);

        let report = backup(&vault, &tmp.path().join("ziel")).unwrap();
        let heads = git(
            &vault,
            &["bundle", "list-heads", report.pfad.to_str().unwrap()],
        );
        assert!(!heads.contains(STAND_REF), "{heads}");
        assert_eq!(git(&vault, &["for-each-ref", "refs/lern/"]), "");
    }

    #[test]
    fn a_failed_backup_leaves_no_ref_behind() {
        let (_tmp, vault) = repo();
        fs::write(vault.join("neu.md"), "neu\n").unwrap();
        assert!(backup(&vault, &vault.join("backups")).is_err());
        assert_eq!(git(&vault, &["for-each-ref", "refs/lern/"]), "");
    }

    #[test]
    fn the_daily_backup_saves_new_log_lines_for_a_restore() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        Vault::init(&vault).unwrap();
        git(&vault, &["init", "-q", "-b", "main"]);
        git(&vault, &["config", "core.autocrlf", "false"]);
        git(&vault, &["add", "-A"]);
        git(&vault, &["commit", "-q", "-m", "eins"]);
        let log = vault.join("sitzungen").join("pc-2026-10.jsonl");
        fs::write(&log, "{\"art\":\"neu\"}\n").unwrap();

        let dir = tmp.path().join("auto");
        let neu = auto_backup(&vault, &dir, heute()).unwrap().unwrap();
        assert_eq!(neu.uncommitted, 1);

        // disk lost: a fresh clone gets the line back through the restore
        let klon = tmp.path().join("klon");
        git(
            tmp.path(),
            &["clone", "-q", &neu.eintrag.pfad, klon.to_str().unwrap()],
        );
        let log = klon.join("sitzungen").join("pc-2026-10.jsonl");
        assert!(!log.exists());
        wiederherstellen::wiederherstellen(
            &klon,
            Path::new(&neu.eintrag.pfad),
            &tmp.path().join("sicherung"),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&log).unwrap(), "{\"art\":\"neu\"}\n");
    }

    /// `git add -A` gives up on a nested repository without a commit, as it does on a file it
    /// may not read; the latter cannot be set up the same way on every system.
    fn nicht_lesbar(vault: &Path) {
        let fremd = vault.join("fremd");
        fs::create_dir(&fremd).unwrap();
        git(&fremd, &["init", "-q"]);
        fs::write(fremd.join("a.md"), "x").unwrap();
    }

    #[test]
    fn a_file_git_cannot_read_leaves_a_bundle_without_the_saved_state() {
        let (tmp, vault) = repo();
        fs::write(vault.join("neu.md"), "neu\n").unwrap();
        nicht_lesbar(&vault);
        let dir = tmp.path().join("auto");

        let neu = backup_jetzt(&vault, &dir, heute()).unwrap();
        let heads = git(&vault, &["bundle", "list-heads", &neu.eintrag.pfad]);
        assert!(!heads.contains(STAND_REF), "{heads}");
        assert!(neu.uncommitted > 0);
        let grund = neu.ohne_stand.unwrap();
        assert!(grund.contains("fremd"), "{grund}");

        // the snapshot before an update too: the tag stands on the last commit
        let snap = snapshot_vor_update(&vault, &tmp.path().join("snap"), "0.5.0").unwrap();
        assert!(snap.backup.ohne_stand.is_some());
        let ziel = tmp.path().join("ziel");
        assert!(backup(&vault, &ziel).unwrap().ohne_stand.is_some());
        assert_eq!(
            git(&vault, &["rev-parse", &snap.tag]),
            git(&vault, &["rev-parse", "HEAD"])
        );
        assert_eq!(git(&vault, &["for-each-ref", "refs/lern/"]), "");
    }

    #[test]
    fn broken_repo_is_an_error() {
        let (tmp, vault) = repo();
        // Remove all loose objects: HEAD still resolves, but bundling cannot read the history.
        for entry in fs::read_dir(vault.join(".git").join("objects")).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            if name != "info" && name != "pack" {
                fs::remove_dir_all(&path).unwrap();
            }
        }
        assert!(backup(&vault, &tmp.path().join("ziel")).is_err());
    }

    #[test]
    fn truncated_bundle_is_rejected() {
        let (tmp, vault) = repo();
        let report = backup(&vault, &tmp.path().join("ziel")).unwrap();
        verify_bundle(&report.pfad).unwrap();

        let bytes = fs::read(&report.pfad).unwrap();
        let cut = tmp.path().join("abgeschnitten.bundle");
        fs::write(&cut, &bytes[..bytes.len() - 20]).unwrap();
        // `git bundle verify` alone would accept this one
        assert!(verify_bundle(&cut).is_err());
        let junk = tmp.path().join("kaputt.bundle");
        fs::write(&junk, b"kein bundle").unwrap();
        assert!(verify_bundle(&junk).is_err());
    }

    #[test]
    fn failed_verification_leaves_the_target_empty() {
        let (tmp, vault) = repo();
        let dest = tmp.path().join("ziel");
        // the bundle is fully written first, then damaged, then the real check runs
        let err = backup_with(&vault, &dest, "lern", |bundle| {
            let bytes = fs::read(bundle).unwrap();
            fs::write(bundle, &bytes[..bytes.len() - 20]).unwrap();
            verify_bundle(bundle)
        })
        .unwrap_err()
        .to_string();
        assert!(err.contains("failed verification"), "{err}");
        assert_eq!(leftovers(&dest), Vec::<String>::new());
    }

    #[test]
    fn a_bundle_without_the_saved_state_does_not_count() {
        let (tmp, vault) = repo();
        fs::write(vault.join("neu.md"), "ungesichert\n").unwrap();
        let dest = tmp.path().join("ziel");
        // A second process took the ref away before the bundle was written.
        let err = mit_stand(&vault, |stand| {
            git(&vault, &["update-ref", "-d", STAND_REF]);
            backup_with(&vault, &dest, "lern", verify_mit_stand(&vault, stand))
        })
        .unwrap_err()
        .to_string();
        assert!(err.contains("try again"), "{err}");
        assert_eq!(leftovers(&dest), Vec::<String>::new());
    }

    #[test]
    fn backup_waits_for_sync_lock_and_does_not_clobber_stand_ref() {
        let (tmp, vault) = repo();
        let head = git(&vault, &["rev-parse", "HEAD"]);
        let sperre = sync_sperre(&vault, std::time::Duration::from_secs(1)).unwrap();
        git(&vault, &["update-ref", STAND_REF, &head]);

        let v = vault.clone();
        let dest = tmp.path().join("ziel");
        let handle = std::thread::spawn(move || backup(&v, &dest));

        // While sync_sperre is held (e.g. by restore), backup must not touch refs/lern/stand.
        std::thread::sleep(std::time::Duration::from_millis(150));
        assert!(!handle.is_finished());
        assert_eq!(git(&vault, &["rev-parse", STAND_REF]), head);

        drop(sperre);
        let report = handle.join().unwrap().unwrap();
        assert!(report.pfad.is_file());
        assert_eq!(git(&vault, &["for-each-ref", "refs/lern/"]), "");
    }

    #[test]
    fn target_inside_the_vault_is_rejected() {
        let (tmp, vault) = repo();
        for dest in [
            vault.clone(),
            vault.join("sicherung"),
            vault.join("a").join("b"),
            vault.join("a").join("..").join("c"),
            tmp.path().join("ziel").join("..").join("vault").join("x"),
        ] {
            let err = backup(&vault, &dest).unwrap_err().to_string();
            assert!(
                err.contains("inside the vault") || err.contains("invalid"),
                "{dest:?}: {err}"
            );
        }
        assert!(!vault.join("sicherung").exists(), "nothing is created");
        assert!(!vault.join("a").exists());
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");
    }

    #[test]
    fn sibling_with_the_same_prefix_is_allowed() {
        let (tmp, vault) = repo();
        // "vault-backup" starts with "vault" as a string but is not inside it
        let dest = tmp.path().join("vault-backup");
        assert!(backup(&vault, &dest).is_ok());
    }

    #[test]
    fn update_snapshot_tags_head_and_bundles_the_tag() {
        let (tmp, vault) = repo();
        let dest = tmp.path().join("backups");
        let snap = snapshot_vor_update(&vault, &dest, "0.5.0").unwrap();
        assert_eq!(snap.tag, "vor-update-0.5.0");
        let name = snap.backup.pfad.file_name().unwrap().to_string_lossy();
        assert!(
            name.starts_with("vor-update-0.5.0-") && name.ends_with(".bundle"),
            "{name}"
        );
        assert_eq!(
            git(&vault, &["rev-parse", "vor-update-0.5.0"]),
            git(&vault, &["rev-parse", "HEAD"])
        );
        let heads = git(
            &vault,
            &["bundle", "list-heads", snap.backup.pfad.to_str().unwrap()],
        );
        assert!(heads.contains("refs/tags/vor-update-0.5.0"), "{heads}");
    }

    #[test]
    fn update_snapshot_tags_the_uncommitted_state_too() {
        let (tmp, vault) = repo();
        fs::write(vault.join("neu.md"), "neu\n").unwrap();
        let head = git(&vault, &["rev-parse", "HEAD"]);
        let snap = snapshot_vor_update(&vault, &tmp.path().join("backups"), "0.5.0").unwrap();
        assert_eq!(git(&vault, &["show", "vor-update-0.5.0:neu.md"]), "neu");
        assert_eq!(git(&vault, &["rev-parse", "vor-update-0.5.0^"]), head);
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        let heads = git(
            &vault,
            &["bundle", "list-heads", snap.backup.pfad.to_str().unwrap()],
        );
        assert!(heads.contains(STAND_REF), "{heads}");
    }

    #[test]
    fn second_update_snapshot_keeps_the_first_tag() {
        let (tmp, vault) = repo();
        let dest = tmp.path().join("backups");
        let first = snapshot_vor_update(&vault, &dest, "0.5.0").unwrap();
        let before = git(&vault, &["rev-parse", &first.tag]);
        fs::write(vault.join("zwei.md"), "mehr\n").unwrap();
        git(&vault, &["add", "-A"]);
        git(&vault, &["commit", "-m", "zwei"]);
        let second = snapshot_vor_update(&vault, &dest, "0.5.0").unwrap();
        assert_eq!(second.tag, "vor-update-0.5.0-2");
        assert_eq!(git(&vault, &["rev-parse", &first.tag]), before);
        assert_eq!(
            git(&vault, &["rev-parse", &second.tag]),
            git(&vault, &["rev-parse", "HEAD"])
        );
        assert_ne!(first.backup.pfad, second.backup.pfad);
    }

    #[test]
    fn failed_update_snapshot_removes_its_tag() {
        let (_tmp, vault) = repo();
        // inside the vault, so the bundle step refuses after the tag was set
        let err = snapshot_vor_update(&vault, &vault.join("backups"), "0.5.0")
            .unwrap_err()
            .to_string();
        assert!(err.contains("inside the vault"), "{err}");
        assert_eq!(git(&vault, &["tag", "--list", "vor-update-*"]), "");
    }

    fn heute() -> NaiveDate {
        chrono::Local::now().date_naive()
    }

    fn tag(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn sorted(dir: &Path) -> Vec<String> {
        let mut names = leftovers(dir);
        names.sort();
        names
    }

    #[test]
    fn auto_backup_runs_once_per_day() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        let neu = auto_backup(&vault, &dir, heute()).unwrap().unwrap();
        assert_eq!(neu.eintrag.datum, heute());
        assert_eq!(neu.uncommitted, 0);
        assert_eq!(neu.aufgeraeumt, 0);
        assert!(Path::new(&neu.eintrag.pfad).is_file());
        assert_eq!(
            neu.eintrag.groesse,
            fs::metadata(&neu.eintrag.pfad).unwrap().len()
        );
        // a second start the same day does nothing
        assert_eq!(auto_backup(&vault, &dir, heute()).unwrap(), None);
        assert_eq!(leftovers(&dir).len(), 1);
        // "Backup jetzt" always writes, also on a day that already has one
        let jetzt = backup_jetzt(&vault, &dir, heute()).unwrap();
        assert_ne!(jetzt.eintrag.pfad, neu.eintrag.pfad);
        assert_eq!(leftovers(&dir).len(), 2);
        git(&vault, &["bundle", "verify", &jetzt.eintrag.pfad]);
    }

    #[test]
    fn auto_backup_after_a_day_without_one_writes_again() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        fs::create_dir_all(&dir).unwrap();
        let gestern = heute().pred_opt().unwrap();
        fs::write(dir.join(format!("lern-{gestern}.bundle")), "alt").unwrap();
        assert!(auto_backup(&vault, &dir, heute()).unwrap().is_some());
        assert_eq!(leftovers(&dir).len(), 2);
    }

    #[test]
    fn auto_backup_of_a_plain_folder_is_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        fs::create_dir(&vault).unwrap();
        let err = auto_backup(&vault, &tmp.path().join("auto"), heute())
            .unwrap_err()
            .to_string();
        assert!(err.contains("not a git repository"), "{err}");
    }

    #[test]
    fn auto_backup_prueft_tagesstand_erst_nach_sync_sperre() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        let sperre = sync_sperre(&vault, std::time::Duration::from_secs(1)).unwrap();

        let (tx, rx) = std::sync::mpsc::channel();
        let v_bg = vault.clone();
        let d_bg = dir.clone();
        let tag = heute();
        let h = std::thread::spawn(move || {
            tx.send(()).unwrap();
            auto_backup(&v_bg, &d_bg, tag)
        });

        rx.recv().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(80));
        // Simulate a concurrent backup finishing before releasing the lock.
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(format!("lern-{tag}.bundle")), "heute").unwrap();
        drop(sperre);

        assert_eq!(h.join().unwrap().unwrap(), None);
        assert_eq!(leftovers(&dir).len(), 1);
    }

    #[test]
    fn cleanup_keeps_14_days_and_one_per_week_for_8_weeks() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        // Thursday; ISO weeks start on Monday
        let heute = tag("2026-10-29");
        let mut alle = Vec::new();
        for alter in 0..80 {
            let d = heute - chrono::Duration::days(alter);
            let name = format!("lern-{d}.bundle");
            fs::write(dir.join(&name), "x").unwrap();
            alle.push((alter, d, name));
        }
        // a second bundle on an old day: the later one of that week stays
        fs::write(dir.join("lern-2026-09-27-120000.bundle"), "x").unwrap();
        // never touched: update snapshots, unknown files, broken names
        for fremd in [
            "vor-update-0.5.0-2026-01-01.bundle",
            "notiz.txt",
            "lern-2026-01-01-12.bundle",
            "lern-2026-01-01x.bundle",
            "lern-kaputt.bundle",
        ] {
            fs::write(dir.join(fremd), "x").unwrap();
        }

        let weg = aufraeumen(dir, heute).unwrap();
        let bleibt = sorted(dir);
        for (alter, d, name) in &alle {
            let iso = d.iso_week();
            let sonntag = d.weekday() == chrono::Weekday::Sun;
            let erwartet = *alter < 14
                // 2026-09-27 is a Sunday, but its later bundle wins that week
                || (*alter < 56 && sonntag && d != &tag("2026-09-27"));
            assert_eq!(
                bleibt.contains(name),
                erwartet,
                "{name} (alter {alter}, KW {})",
                iso.week()
            );
        }
        assert!(bleibt.contains(&"lern-2026-09-27-120000.bundle".to_string()));
        // the oldest weeks are gone
        assert!(!bleibt.contains(&"lern-2026-08-30.bundle".to_string()));
        for fremd in [
            "vor-update-0.5.0-2026-01-01.bundle",
            "notiz.txt",
            "lern-kaputt.bundle",
        ] {
            assert!(bleibt.contains(&fremd.to_string()), "{fremd}");
        }
        assert_eq!(weg.len(), alle.len() + 1 - (bleibt.len() - 5));
        // running it again changes nothing
        assert!(aufraeumen(dir, heute).unwrap().is_empty());
    }

    #[test]
    fn cleanup_trusts_no_clock_far_from_the_newest_bundle() {
        let tmp = tempfile::tempdir().unwrap();
        for tage in 0..8 {
            let d = tag("2025-01-01") + chrono::Duration::days(tage);
            fs::write(tmp.path().join(format!("lern-{d}.bundle")), "x").unwrap();
        }
        assert!(aufraeumen(tmp.path(), tag("2025-03-30"))
            .unwrap()
            .is_empty());
        fs::write(tmp.path().join("lern-2025-03-29.bundle"), "x").unwrap();
        assert_eq!(aufraeumen(tmp.path(), tag("2025-03-30")).unwrap().len(), 2);
        assert_eq!(leftovers(tmp.path()).len(), 7);
        // a missing folder is simply empty
        assert!(aufraeumen(&tmp.path().join("fehlt"), tag("2026-10-29"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn a_clock_a_year_ahead_cleans_up_nothing() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        fs::create_dir_all(&dir).unwrap();
        let tage = chrono::Duration::days;
        let alt = [heute() - tage(40), heute() - tage(1)];
        for d in alt {
            fs::write(dir.join(format!("lern-{d}.bundle")), "x").unwrap();
        }
        let falsch = heute() + tage(365);
        let neu = backup_jetzt(&vault, &dir, falsch).unwrap();
        assert_eq!(neu.aufgeraeumt, 0, "{neu:?}");
        assert_eq!(leftovers(&dir).len(), 3);

        // The wrong clock also named that bundle, so on the next run it is the newest and the
        // old ones look far too old; the jump in the date no longer shows.
        let umbenannt = dir.join(format!("lern-{falsch}.bundle"));
        fs::rename(&neu.eintrag.pfad, &umbenannt).unwrap();
        let zweiter = backup_jetzt(&vault, &dir, falsch).unwrap();
        assert_eq!(zweiter.aufgeraeumt, 0, "{zweiter:?}");
        assert_eq!(leftovers(&dir).len(), 4);

        // back on the right day: a bundle from the future is no "newest backup"
        fs::write(dir.join("lern-2099-01-01.bundle"), "x").unwrap();
        let s = backup_status(&vault, &dir, chrono::Local::now().fixed_offset()).unwrap();
        assert_eq!(s.letztes.unwrap().datum, heute());
        assert_eq!(s.anzahl, 5);
    }

    #[test]
    fn the_newest_seven_stay_however_old_they_look() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("lern-2026-10-28.bundle"), "x").unwrap();
        for tage in 0..9 {
            let d = tag("2025-01-01") + chrono::Duration::days(tage);
            fs::write(tmp.path().join(format!("lern-{d}.bundle")), "x").unwrap();
        }
        let weg = aufraeumen(tmp.path(), tag("2026-10-29")).unwrap();
        assert_eq!(weg.len(), 3, "{weg:?}");
        let bleibt = sorted(tmp.path());
        assert_eq!(bleibt.len(), 7);
        assert_eq!(bleibt[0], "lern-2025-01-04.bundle");
    }

    #[test]
    fn a_bundle_already_deleted_by_another_run_is_no_error() {
        let tmp = tempfile::tempdir().unwrap();
        let weg = tmp.path().join("lern-2020-01-01.bundle");
        fs::write(&weg, "x").unwrap();
        let mut denied = 0;
        let mut entferne = || loesche(&weg, &mut denied, || fs::remove_file(&weg)).unwrap();
        assert!(entferne());
        assert!(!entferne(), "second removal finds nothing");
        assert_eq!(denied, 0, "a missing file is not worth waiting for");
    }

    #[test]
    fn a_briefly_locked_bundle_is_deleted_after_a_retry() {
        let tmp = tempfile::tempdir().unwrap();
        let weg = tmp.path().join("lern-2020-01-01.bundle");
        fs::write(&weg, "x").unwrap();
        let mut calls = 0;
        let r = loesche(&weg, &mut 0, || {
            calls += 1;
            if calls < 3 {
                Err(std::io::ErrorKind::PermissionDenied.into())
            } else {
                fs::remove_file(&weg)
            }
        });
        assert!(r.unwrap());
        assert_eq!(calls, 3);
        assert!(!weg.exists());
    }

    #[test]
    fn locked_bundles_share_one_waiting_budget() {
        let weg = Path::new("lern-2020-01-01.bundle");
        let mut denied = 0;
        let mut versuche = || {
            let mut calls = 0;
            let r = loesche(weg, &mut denied, || {
                calls += 1;
                Err(std::io::ErrorKind::PermissionDenied.into())
            });
            assert!(matches!(r, Err(Error::Io { .. })), "{r:?}");
            calls
        };
        assert!(versuche() > 1);
        assert_eq!(versuche(), 1, "the budget is used up, no more waiting");
    }

    /// A scanner or sync tool holding an old bundle open blocks its deletion on Windows
    /// (os error 32) until it is closed; the cleanup waits that out.
    #[cfg(windows)]
    #[test]
    fn cleanup_waits_for_a_briefly_locked_bundle() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        for tage in 0..8 {
            let d = tag("2025-01-01") + chrono::Duration::days(tage);
            fs::write(tmp.path().join(format!("lern-{d}.bundle")), "x").unwrap();
        }
        fs::write(tmp.path().join("lern-2026-10-28.bundle"), "x").unwrap();
        let alt = tmp.path().join("lern-2025-01-01.bundle");
        let gesperrt = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&alt)
            .unwrap();
        assert_eq!(fs::remove_file(&alt).unwrap_err().raw_os_error(), Some(32));
        let frei = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(80));
            drop(gesperrt);
        });
        let weg = aufraeumen(tmp.path(), tag("2026-10-29")).unwrap();
        frei.join().unwrap();
        assert_eq!(weg.len(), 2, "{weg:?}");
        assert!(!alt.exists());
    }

    #[test]
    fn a_failing_cleanup_keeps_the_backup_a_success() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        let neu = backup_jetzt_mit(&vault, &dir, heute(), |_, _, _| {
            Err(Error::Git("aufräumen gestört".into()))
        })
        .unwrap();
        assert_eq!(neu.aufgeraeumt, 0);
        assert_eq!(neu.aufraeumen_fehler.as_deref(), Some("aufräumen gestört"));
        assert!(Path::new(&neu.eintrag.pfad).is_file());
        assert_eq!(neu.eintrag.datum, heute());
        git(&vault, &["bundle", "verify", &neu.eintrag.pfad]);
    }

    #[test]
    fn missing_git_has_its_own_message() {
        let tmp = tempfile::tempdir().unwrap();
        let err = ausfuehren(&mut Command::new("lern-test-gibt-es-nicht"), tmp.path())
            .unwrap_err()
            .to_string();
        assert_eq!(err, crate::sync::GIT_FEHLT);
    }

    #[test]
    fn backup_jetzt_cleans_up_old_ones() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("lern-2020-01-01.bundle"), "alt").unwrap();
        for tage in 1..=7 {
            let d = heute() - chrono::Duration::days(tage);
            fs::write(dir.join(format!("lern-{d}.bundle")), "frisch").unwrap();
        }
        let neu = backup_jetzt(&vault, &dir, heute()).unwrap();
        assert_eq!(neu.aufgeraeumt, 1);
        assert_eq!(neu.aufraeumen_fehler, None);
        assert_eq!(leftovers(&dir).len(), 8);
    }

    #[test]
    fn status_reports_the_newest_and_warns_when_old() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        let jetzt = chrono::Local::now().fixed_offset();
        let leer = backup_status(&vault, &dir, jetzt).unwrap();
        assert_eq!(leer.letztes, None);
        assert_eq!(leer.anzahl, 0);
        assert!(leer.warnung, "no backup at all is worth a warning");
        assert_eq!(leer.uncommitted, Some(0));

        let neu = backup_jetzt(&vault, &dir, heute()).unwrap();
        fs::write(vault.join("neu.md"), "x").unwrap();
        let s = backup_status(&vault, &dir, jetzt).unwrap();
        assert_eq!(s.letztes.as_ref(), Some(&neu.eintrag));
        assert!(s.letztes.unwrap().zeit.is_some());
        assert_eq!(s.anzahl, 1);
        assert!(!s.warnung);
        assert_eq!(s.uncommitted, Some(1));

        // three days old is fine, four days old warns
        let in_tagen = |n| jetzt + chrono::Duration::days(n);
        assert!(!backup_status(&vault, &dir, in_tagen(3)).unwrap().warnung);
        assert!(backup_status(&vault, &dir, in_tagen(4)).unwrap().warnung);

        let ordner = tmp.path().join("ordner");
        fs::create_dir(&ordner).unwrap();
        assert_eq!(
            backup_status(&ordner, &dir, jetzt).unwrap().uncommitted,
            None
        );
    }

    #[test]
    fn auto_folder_differs_for_a_copy_of_the_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a");
        let b = tmp.path().join("b");
        let va = Vault::init(&a).unwrap();
        fs::create_dir(&b).unwrap();
        fs::copy(a.join("vault.json"), b.join("vault.json")).unwrap();
        let vb = Vault::open(&b).unwrap();
        assert_eq!(va.info().id, vb.info().id);
        let basis = tmp.path().join("backups");
        let oa = auto_ordner(&basis, &va).unwrap();
        let ob = auto_ordner(&basis, &vb).unwrap();
        assert_ne!(oa, ob);
        assert!(oa.starts_with(&basis));
        let name = oa.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.starts_with(&va.info().id.to_string()), "{name}");
        // stable for the same vault
        assert_eq!(auto_ordner(&basis, &va).unwrap(), oa);
    }

    #[test]
    fn auto_names_are_parsed_strictly() {
        let d = tag("2026-10-29");
        assert_eq!(
            auto_name("lern-2026-10-29.bundle"),
            Some((d, String::new(), 1))
        );
        assert_eq!(
            auto_name("lern-2026-10-29-081200.bundle"),
            Some((d, "081200".into(), 1))
        );
        assert_eq!(
            auto_name("lern-2026-10-29-081200-3.bundle"),
            Some((d, "081200".into(), 3))
        );
        for bad in [
            "lern-2026-10-29",
            "lern-2026-13-01.bundle",
            "lern-2026-10-29-0812.bundle",
            "lern-2026-10-29-081200-1.bundle",
            "lern-2026-10-29-081200-3-4.bundle",
            "lern-2026-10-29x.bundle",
            "vor-update-1-2026-10-29.bundle",
            ".lern-backup-x.tmp",
        ] {
            assert_eq!(auto_name(bad), None, "{bad}");
        }
    }

    #[test]
    fn update_snapshot_rejects_odd_versions_and_plain_folders() {
        let (tmp, vault) = repo();
        let dest = tmp.path().join("backups");
        for bad in ["", "-x", "0.5.", "1..2", "a/b", "1 2", "0.5.0.lock"] {
            assert!(snapshot_vor_update(&vault, &dest, bad).is_err(), "{bad:?}");
        }
        assert_eq!(git(&vault, &["tag", "--list", "vor-update-*"]), "");
        let plain = tmp.path().join("ordner");
        fs::create_dir(&plain).unwrap();
        let err = snapshot_vor_update(&plain, &dest, "0.5.0")
            .unwrap_err()
            .to_string();
        assert!(err.contains("not a git repository"), "{err}");
    }

    #[test]
    fn zero_byte_bundles_are_ignored_by_status_auto_backup_and_cleanup() {
        let (tmp, vault) = repo();
        let dir = tmp.path().join("auto");
        fs::create_dir_all(&dir).unwrap();
        let h = heute();
        // A 0-byte bundle from today must not suppress auto_backup or clear the warning.
        fs::write(dir.join(format!("lern-{h}.bundle")), b"").unwrap();
        let status = backup_status(&vault, &dir, chrono::Local::now().fixed_offset()).unwrap();
        assert_eq!(status.anzahl, 0);
        assert!(status.warnung);
        assert!(status.letztes.is_none());

        let neu = auto_backup(&vault, &dir, h).unwrap();
        assert!(
            neu.is_some(),
            "0-byte bundle must not suppress today's backup"
        );
    }

    #[test]
    fn backwards_clock_and_extreme_system_times_never_panic_or_delete_backups() {
        let tmp = tempfile::tempdir().unwrap();
        for tage in 0..10 {
            let d = tag("2026-10-20") + chrono::Duration::days(tage);
            fs::write(tmp.path().join(format!("lern-{d}.bundle")), "x").unwrap();
        }
        // Clock jumped backwards to 1970-01-01: cleanup must delete nothing.
        assert!(aufraeumen(tmp.path(), tag("1970-01-01"))
            .unwrap()
            .is_empty());
        assert_eq!(leftovers(tmp.path()).len(), 10);

        // A stray future bundle must not disable the forward clock-jump guard.
        fs::write(tmp.path().join("lern-2099-01-01.bundle"), "x").unwrap();
        assert!(aufraeumen(tmp.path(), tag("2027-06-01"))
            .unwrap()
            .is_empty());
        assert_eq!(leftovers(tmp.path()).len(), 11);

        // Extreme SystemTime values (epoch 0, pre-1970, out-of-range) never panic.
        assert!(system_time_to_fixed(std::time::UNIX_EPOCH).is_some());
        if let Some(vor_epoch) =
            std::time::UNIX_EPOCH.checked_sub(std::time::Duration::from_millis(1500))
        {
            assert!(system_time_to_fixed(vor_epoch).is_some());
        }
        if let Some(fern) =
            std::time::UNIX_EPOCH.checked_add(std::time::Duration::from_secs(u64::MAX / 2))
        {
            assert!(system_time_to_fixed(fern).is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn broken_symlink_backup_target_is_rejected() {
        let (tmp, vault) = repo();
        let kaputter_link = tmp.path().join("ziel-link");
        std::os::unix::fs::symlink(vault.join("nicht-da"), &kaputter_link).unwrap();
        assert!(backup(&vault, &kaputter_link).is_err());
    }

    #[test]
    fn backup_retry_uses_wiederhol_art_for_permission_and_sharing_errors() {
        let mut denied = 0u32;
        let perm = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert!(retry_rename(wiederhol_art(&perm), &mut denied));
        assert_eq!(denied, 1);

        let not_found = std::io::Error::from(std::io::ErrorKind::NotFound);
        assert!(!retry_rename(wiederhol_art(&not_found), &mut denied));
        assert_eq!(denied, 1);

        #[cfg(windows)]
        {
            let sharing = std::io::Error::from_raw_os_error(32);
            assert_eq!(
                wiederhol_art(&sharing),
                std::io::ErrorKind::PermissionDenied
            );
            assert!(retry_rename(wiederhol_art(&sharing), &mut denied));
            assert_eq!(denied, 2);
        }
    }
}
