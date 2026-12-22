//! Putting a backup back into the vault (S2, "Diesen Stand wiederherstellen").
//!
//! A restore never rewrites history: the files of the chosen backup become a new commit on top
//! of the current one, so `lern sync` pushes it like any other change and the restore itself can
//! be undone. Before anything changes, the current state, including changes that are not
//! committed yet, is written to a verified bundle `vor-wiederherstellen-<date>.bundle` and kept
//! under a local tag. If a step after that fails, the vault is put back the way it was.
//!
//! The logs are append-only (`docs/FORMAT.md`), so a restore never shortens them: every line of
//! the state before stays in place, lines only the backup has come after them. The same goes for
//! `.gitignore`, so a file that was ignored stays ignored and `git clean` leaves it alone.
//!
//! The working tree a backup saved (`refs/lern/stand`) is not always fit to come back: a merge
//! that was open leaves conflict markers in it, and `vault.json` may have been broken. Such a
//! state never reaches a commit. The bundle's `HEAD` comes back instead, with the log lines of
//! that state (without the marker lines), and the report says so.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;

use super::{auto_name, backup_with, eintrag, verify_bundle, verify_mit_stand, Reihung};
use crate::bruecke;
use crate::error::{io, Error, Result};
use crate::sync::{ausfuehren, git_command, sync_sperre, SYNC_LAEUFT};
use crate::vault::{Vault, VaultInfo, LOG_FOLDERS};

/// File name prefix (and tag prefix) of the safety backup a restore writes first.
pub const VOR_WIEDERHERSTELLEN: &str = "vor-wiederherstellen";

/// Ref that carries the saved state (with uncommitted changes) inside the safety bundle. It
/// exists in the vault only while that bundle is written, so each bundle holds its own.
pub(super) const STAND_REF: &str = "refs/lern/stand";
/// Where the commit to restore lands while it is fetched from the bundle.
pub(super) const QUELLE_REF: &str = "refs/lern/quelle";
/// How long a restore waits for the locks of sync and bridge. A moment, not their 30 s: the
/// user should hear why it cannot run, not wait. Not zero: a child process another thread forks
/// keeps a copy of a just-released lock until it execs.
const SPERRE_WARTEN: Duration = Duration::from_millis(500);
/// Kept like a log: a rule of the state before must not go, or ignored files would count as
/// untracked and `git clean` would delete them (feedback screenshots, for example).
const IGNORE_DATEI: &str = ".gitignore";

/// What kind of backup a bundle is, from its file name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BackupArt.ts"))]
pub enum BackupArt {
    /// `lern-<date>.bundle`: the daily backup or "Backup jetzt".
    Taeglich,
    /// `vor-update-<version>-<date>.bundle`: written before an app update.
    VorUpdate,
    /// `vor-wiederherstellen-<date>.bundle`: the state before an earlier restore.
    VorWiederherstellen,
}

/// One backup that can be restored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wiederherstellbar.ts"))]
pub struct Wiederherstellbar {
    pub pfad: String,
    pub art: BackupArt,
    /// The app version the update went to; only for [`BackupArt::VorUpdate`].
    pub version: Option<String>,
    /// Day from the file name (ISO date).
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub datum: NaiveDate,
    /// When the file was written, local time with offset (ISO); `None` if the file system
    /// does not say.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zeit: Option<DateTime<FixedOffset>>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub groesse: u64,
}

/// Result of [`wiederherstellen`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Wiederhergestellt.ts"))]
pub struct Wiederhergestellt {
    /// Bundle with the state from just before the restore.
    pub sicherung: String,
    /// Local tag on that state, e.g. `vor-wiederherstellen-2026-10-30-142501`.
    pub tag: String,
    /// The new commit with the restored files; `None` if the committed files already matched
    /// and only uncommitted changes were dropped, or nothing differed at all.
    pub commit: Option<String>,
    /// Set if the saved working tree of the bundle was unfit and its last commit came back
    /// instead: what the user should know about that.
    pub hinweis: Option<String>,
}

/// Why a state in a bundle cannot be restored.
enum Mangel {
    /// `vault.json` is missing or unreadable.
    KeinVault,
    /// Files with conflict markers.
    Marken(Vec<String>),
}

impl Mangel {
    fn fehler(self) -> Error {
        Error::Git(match self {
            Mangel::KeinVault => {
                "the backup holds no vault (vault.json missing or unreadable)".into()
            }
            Mangel::Marken(dateien) => {
                format!(
                    "the backup holds conflict markers in: {}",
                    dateien.join(", ")
                )
            }
        })
    }

    /// The same for [`Wiederhergestellt::hinweis`].
    fn text(&self) -> String {
        match self {
            Mangel::KeinVault => "vault.json fehlt oder ist unlesbar".into(),
            Mangel::Marken(dateien) => format!("Konfliktmarken in {}", dateien.join(", ")),
        }
    }
}

/// A state of the bundle that was passed over, its log lines still count.
struct Verworfen {
    baum: String,
    mangel: Mangel,
}

/// The kind of a backup file and its sort key, or `None` if the name is no backup.
fn art_von(name: &str) -> Option<(BackupArt, Option<String>, Reihung)> {
    if let Some(r) = auto_name(name) {
        return Some((BackupArt::Taeglich, None, r));
    }
    if let Some(rest) = name.strip_prefix("vor-wiederherstellen-") {
        return auto_name(&format!("lern-{rest}"))
            .map(|r| (BackupArt::VorWiederherstellen, None, r));
    }
    let rest = name.strip_prefix("vor-update-")?;
    // A version may contain '-' itself (`0.5.0-rc.1`), so every '-' is tried as the one before
    // the date.
    rest.match_indices('-').find_map(|(i, _)| {
        let version = &rest[..i];
        let r = auto_name(&format!("lern-{}", &rest[i + 1..]))?;
        (!version.is_empty()).then(|| (BackupArt::VorUpdate, Some(version.to_string()), r))
    })
}

/// Every backup in `ordner` (daily, before an update, before a restore), newest first.
/// Missing folders count as empty; other files are ignored; a file listed twice (same folder
/// given twice) appears once.
pub fn wiederherstellbare(ordner: &[&Path]) -> Result<Vec<Wiederherstellbar>> {
    let mut gesehen = BTreeSet::new();
    let mut out: Vec<(Wiederherstellbar, Reihung)> = Vec::new();
    for dir in ordner {
        let entries = match std::fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(io(*dir)(e)),
        };
        for entry in entries {
            let entry = entry.map_err(io(*dir))?;
            let Some((art, version, reihung)) = entry.file_name().to_str().and_then(art_von) else {
                continue;
            };
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(io(entry.path())(e)),
            };
            let pfad = entry.path();
            let schluessel = pfad.canonicalize().unwrap_or_else(|_| pfad.clone());
            if !meta.is_file() || meta.len() == 0 || !gesehen.insert(schluessel) {
                continue;
            }
            let e = eintrag(&pfad, reihung.0, &meta);
            out.push((
                Wiederherstellbar {
                    pfad: e.pfad,
                    art,
                    version,
                    datum: e.datum,
                    zeit: e.zeit,
                    groesse: e.groesse,
                },
                reihung,
            ));
        }
    }
    // Newest first; within the same name key the file time decides.
    out.sort_by(|a, b| (&b.1, b.0.zeit).cmp(&(&a.1, a.0.zeit)));
    Ok(out.into_iter().map(|(w, _)| w).collect())
}

/// The backups a vault may be restored from: everything in its `eigener` folder, and from the
/// `gemeinsam` folder (where snapshots of all vaults once lay) only what provably belongs to
/// vault `id`. Without a known ID nothing of the shared folder is offered. Newest first.
pub fn wiederherstellbare_fuer(
    eigener: &Path,
    gemeinsam: &Path,
    id: Option<&str>,
) -> Result<Vec<Wiederherstellbar>> {
    let mut liste = wiederherstellbare(&[eigener, gemeinsam])?;
    liste.retain(|w| {
        let pfad = Path::new(&w.pfad);
        pfad.parent() == Some(eigener)
            || id.is_some_and(|id| vault_id_im_bundle(pfad).as_deref() == Some(id))
    });
    Ok(liste)
}

/// The vault ID in a `vault.json`, if the text is readable.
fn id_aus(text: &str) -> Option<String> {
    let wert: serde_json::Value = serde_json::from_str(text).ok()?;
    wert.get("id")?.as_str().map(str::to_string)
}

/// How many commits back [`vault_id`] looks for a readable `vault.json`.
const ID_SUCHTIEFE: &str = "20";

/// The ID of the vault at `vault_root`, even if its `vault.json` is damaged (the very case a
/// restore is for): then it comes from the newest commit with a readable file. `None` if
/// neither says.
pub fn vault_id(vault_root: &Path) -> Option<String> {
    let datei = std::fs::read_to_string(vault_root.join("vault.json")).ok();
    if let Some(id) = datei.as_deref().and_then(id_aus) {
        return Some(id);
    }
    // In the root on purpose, as everywhere: a parent repo must not answer for this folder.
    if !vault_root.join(".git").exists() {
        return None;
    }
    let git = Git(vault_root);
    let commits = git
        .ok(&["log", "-n", ID_SUCHTIEFE, "--format=%H", "--", "vault.json"])
        .ok()?;
    commits.lines().find_map(|c| {
        let text = git.ok(&["show", format!("{c}:vault.json").as_str()]).ok()?;
        id_aus(&text)
    })
}

/// The vault ID inside a bundle, read in a throwaway repository, so no vault is touched.
fn vault_id_im_bundle(bundle: &Path) -> Option<String> {
    let bundle = std::path::absolute(bundle).ok()?;
    // In the system temp dir for the reason given at `verify_bundle`.
    let scratch = tempfile::Builder::new().prefix("lern-id-").tempdir().ok()?;
    let git = Git(scratch.path());
    // Not bare, for the reason given at `verify_bundle`.
    git.ok(&["init", "-q"]).ok()?;
    quellen_im_bundle(&git, &bundle)
        .ok()?
        .iter()
        .find_map(|quelle| {
            git.hole_quelle(&bundle, quelle).ok()?;
            let text = git
                .ok(&["show", format!("{QUELLE_REF}:vault.json").as_str()])
                .ok()?;
            id_aus(&text)
        })
}

/// Puts the state of `bundle` back into the vault at `vault_root`.
///
/// The bundle's saved working tree comes back if it is fit, else its last commit with the log
/// lines of that working tree (see the module comment). A bundle with no fit state is refused.
///
/// Order: check the bundle and that it belongs to this vault; save the current state (with
/// uncommitted changes, and ignored files the backup would overwrite) as a verified bundle in
/// `sicherung_dir` and under a local tag; then commit the backup's files on top of `HEAD`, with
/// the log lines of the saved state kept, and bring the working tree to exactly that (untracked
/// files go, other ignored ones like `.lern/` stay). The result must open as a vault and match
/// the commit; otherwise, or if any step fails, the vault goes back to the state saved before.
///
/// A commit or log line that lands between the save and the reset would be lost, so the whole
/// call holds the locks of `lern sync` and of the bridge and refuses to start while one is held.
/// Writers that take neither lock (the app itself) the caller must keep away.
pub fn wiederherstellen(
    vault_root: &Path,
    bundle: &Path,
    sicherung_dir: &Path,
) -> Result<Wiederhergestellt> {
    wiederherstellen_mit(vault_root, bundle, sicherung_dir, |root| {
        Vault::open(root).map(|_| ())
    })
}

/// [`wiederherstellen`] with an injectable final check, so the roll-back is testable.
fn wiederherstellen_mit(
    vault_root: &Path,
    bundle: &Path,
    sicherung_dir: &Path,
    pruefe: impl FnOnce(&Path) -> Result<()>,
) -> Result<Wiederhergestellt> {
    if !vault_root.join(".git").exists() {
        return Err(Error::Git(format!(
            "{} is not a git repository (run `lern sync` once to set it up)",
            vault_root.display()
        )));
    }
    let _sync = sync_sperre(vault_root, SPERRE_WARTEN).map_err(|e| match e {
        Error::Git(t) if t == SYNC_LAEUFT => besetzt("Gerade läuft ein Sync dieses Vaults"),
        e => e,
    })?;
    let _bruecke = bruecke::sperre_an(&bruecke::sperr_pfad(vault_root), SPERRE_WARTEN).map_err(
        |e| match e {
            Error::Rejected(_) => besetzt("Gerade schreibt der Tutor über die Brücke in den Vault"),
            e => e,
        },
    )?;
    let git = Git(vault_root);
    if !git.laeuft(&["rev-parse", "--verify", "-q", "HEAD"])? {
        return Err(Error::Git(
            "the repository has no commit yet, there is nothing to restore into".into(),
        ));
    }
    if git.laeuft(&["rev-parse", "--verify", "-q", "MERGE_HEAD"])? {
        return Err(Error::Git(
            "a merge is still open: resolve the conflicts and commit first".into(),
        ));
    }
    let bundle = std::path::absolute(bundle).map_err(io(bundle))?;
    let bundle_meta = match std::fs::symlink_metadata(&bundle) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(Error::Git(format!(
                "backup not found: {}",
                bundle.display()
            )));
        }
        Err(e) => return Err(io(&bundle)(e)),
    };
    if bundle_meta.file_type().is_symlink() {
        return Err(Error::Rejected(format!(
            "backup path must not be a symlink: {}",
            bundle.display()
        )));
    }
    if !bundle_meta.is_file() {
        return Err(Error::Git(format!(
            "backup not found: {}",
            bundle.display()
        )));
    }
    if bundle_meta.len() == 0 {
        return Err(Error::Git(format!(
            "the bundle is empty (0 bytes): {}",
            bundle.display()
        )));
    }
    verify_bundle(&bundle)?;
    struct QuelleWaechter<'a>(&'a Git<'a>);
    impl Drop for QuelleWaechter<'_> {
        fn drop(&mut self) {
            let _ = self.0.ok(&["update-ref", "-d", QUELLE_REF]);
        }
    }
    let _quelle_waechter = QuelleWaechter(&git);
    quelle_holen(&git, &bundle).and_then(|verworfen| {
        mit_quelle(vault_root, &git, &bundle, sicherung_dir, verworfen, pruefe)
    })
}

fn besetzt(wer: &str) -> Error {
    Error::Rejected(format!(
        "{wer}. Wiederherstellen abgebrochen, am Vault wurde nichts geändert. Bitte gleich noch einmal versuchen."
    ))
}

/// Fetches the best fit state of `bundle` to [`QUELLE_REF`] and returns the state passed over
/// for it, if any. Fails with the last state's defect if none is fit.
fn quelle_holen(git: &Git, bundle: &Path) -> Result<Option<Verworfen>> {
    let mut verworfen = None;
    let mut letzter = None;
    for quelle in quellen_im_bundle(git, bundle)? {
        git.hole_quelle(bundle, &quelle)?;
        let commit = git.rev(&format!("{QUELLE_REF}^{{commit}}"))?;
        let Some(mangel) = git.mangel_von(&commit)? else {
            return Ok(verworfen);
        };
        if quelle == STAND_REF {
            let baum = git.rev(&format!("{commit}^{{tree}}"))?;
            verworfen = Some(Verworfen { baum, mangel });
        } else {
            letzter = Some(mangel);
        }
    }
    let mangel = letzter.or(verworfen.map(|v: Verworfen| v.mangel));
    Err(mangel.unwrap_or(Mangel::KeinVault).fehler())
}

fn mit_quelle(
    vault_root: &Path,
    git: &Git,
    bundle: &Path,
    sicherung_dir: &Path,
    verworfen: Option<Verworfen>,
    pruefe: impl FnOnce(&Path) -> Result<()>,
) -> Result<Wiederhergestellt> {
    let quelle = git.rev(&format!("{QUELLE_REF}^{{commit}}"))?;
    gleicher_vault(vault_root, git, &quelle)?;

    let ziel_baum = git.rev(&format!("{quelle}^{{tree}}"))?;
    let ziel_baum = match &verworfen {
        Some(v) => git.baum_mit_logs(&ziel_baum, &v.baum)?,
        None => ziel_baum,
    };
    git.baum_sicher_pruefen(&ziel_baum)?;
    let hinweis = verworfen.map(|v| {
        format!(
            "Der gesicherte Arbeitsstand des Backups war nicht brauchbar ({}). Zurückgekommen ist sein letzter Commit mit den Log-Zeilen des Arbeitsstands; dessen andere nicht committete Änderungen sind nicht übernommen, sie bleiben im Backup unter {STAND_REF}.",
            v.mangel.text()
        )
    });

    // 1. Save what is there now. Drop QUELLE_REF before bundling so `bundle --all` does not
    // embed the temporary restore ref in the safety backup.
    let _ = git.ok(&["update-ref", "-d", QUELLE_REF]);
    let alt = git.rev("HEAD")?;
    let stand = git.stand_mit_aenderungen(&alt, &git.ignorierte_in(&ziel_baum)?)?;
    let tag = freier_tag(git)?;
    git.ok(&["tag", tag.as_str(), stand.as_str()])?;
    git.ok(&["update-ref", STAND_REF, stand.as_str()])?;
    let sicherung = backup_with(
        vault_root,
        sicherung_dir,
        VOR_WIEDERHERSTELLEN,
        verify_mit_stand(vault_root, &stand),
    );
    let _ = git.ok(&["update-ref", "-d", STAND_REF]);
    let sicherung = match sicherung {
        Ok(s) => s,
        Err(e) => {
            // Nothing changed yet; a leftover tag would claim a saved state without its bundle.
            let _ = git.ok(&["tag", "-d", tag.as_str()]);
            return Err(e);
        }
    };
    let sicherung_pfad = sicherung.pfad.display().to_string();

    // 2. Bring the backup's files in; the logs of the saved state stay.
    let stand_baum = git.rev(&format!("{stand}^{{tree}}"))?;
    let ziel_baum = git.baum_mit_logs(&ziel_baum, &stand_baum)?;
    if ziel_baum == stand_baum {
        return Ok(Wiederhergestellt {
            sicherung: sicherung_pfad,
            tag,
            commit: None,
            hinweis,
        });
    }
    let name = bundle
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    let schritte = || -> Result<Option<String>> {
        let neu = if ziel_baum == git.rev(&format!("{alt}^{{tree}}"))? {
            None
        } else {
            Some(git.commit_tree(
                &ziel_baum,
                &alt,
                &format!("Stand aus Backup {name} wiederhergestellt"),
            )?)
        };
        let ziel = neu.as_deref().unwrap_or(&alt);
        git.ok(&["reset", "-q", "--hard", ziel])?;
        // Without -x: ignored files (`.lern/`, PDFs) are machine-local and stay.
        git.ok(&["clean", "-f", "-d", "-q"])?;
        pruefe(vault_root)?;
        // On Windows a locked file can stay as it was without git failing.
        let rest = git.ok(&["status", "--porcelain"])?;
        if !rest.is_empty() {
            return Err(Error::Git(format!("files did not follow: {rest}")));
        }
        Ok(neu)
    };
    match schritte() {
        Ok(commit) => Ok(Wiederhergestellt {
            sicherung: sicherung_pfad,
            tag,
            commit,
            hinweis,
        }),
        Err(e) => {
            let zurueck = zurueckrollen(git, &alt, &stand);
            let wie = match zurueck {
                Ok(()) => "the vault is back at its previous state".to_string(),
                Err(z) => format!("rolling back failed too ({z})"),
            };
            Err(Error::Git(format!(
                "restoring failed: {e}; {wie}; that state is also saved in {sicherung_pfad} (tag {tag})"
            )))
        }
    }
}

/// The refs in the bundle that can hold the state to restore, best first: the saved state, then
/// the bundle's `HEAD`, without one its only branch.
fn quellen_im_bundle(git: &Git, bundle: &Path) -> Result<Vec<String>> {
    let heads = git.ok(&[os("bundle"), os("list-heads"), os("--"), bundle.as_os_str()])?;
    let refs: Vec<&str> = heads
        .lines()
        .filter_map(|l| l.split_once(' ').map(|(_, r)| r.trim()))
        .collect();
    let mut quellen: Vec<String> = [STAND_REF, "HEAD"]
        .into_iter()
        .filter(|r| refs.contains(r))
        .map(str::to_string)
        .collect();
    if refs.contains(&"HEAD") {
        return Ok(quellen);
    }
    let zweige: Vec<&&str> = refs
        .iter()
        .filter(|r| r.starts_with("refs/heads/"))
        .collect();
    match zweige.as_slice() {
        [einziger] => quellen.push((**einziger).to_string()),
        _ if !quellen.is_empty() => {}
        _ => {
            return Err(Error::Git(format!(
                "the backup has no unique state to restore ({} branches, no HEAD): {}",
                zweige.len(),
                bundle.display()
            )))
        }
    }
    Ok(quellen)
}

/// Refuses a backup of another vault: both sides carry the vault's ID. A vault whose ID cannot
/// be found anywhere (see [`vault_id`]) gets no backup at all, since nothing shows it is its own.
fn gleicher_vault(vault_root: &Path, git: &Git, quelle: &str) -> Result<()> {
    let im_backup = git
        .ok(&["show", format!("{quelle}:vault.json").as_str()])
        .ok()
        .and_then(|t| id_aus(&t))
        .ok_or_else(|| Mangel::KeinVault.fehler())?;
    match vault_id(vault_root) {
        Some(jetzt) if jetzt == im_backup => Ok(()),
        Some(jetzt) => Err(Error::Git(format!(
            "the backup belongs to another vault (ID {im_backup}, this one is {jetzt})"
        ))),
        None => Err(Error::Git(
            "this vault has no readable ID (vault.json, also in its history), so no backup can be matched to it".into(),
        )),
    }
}

/// `vor-wiederherstellen-<date>-<time>`, with `-2`, `-3`, ... if taken. Tags are never moved.
fn freier_tag(git: &Git) -> Result<String> {
    let base = format!(
        "{VOR_WIEDERHERSTELLEN}-{}",
        chrono::Local::now().format("%Y-%m-%d-%H%M%S")
    );
    let mut tag = base.clone();
    let mut n = 1;
    while git.laeuft(&[
        "rev-parse",
        "--verify",
        "-q",
        format!("refs/tags/{tag}").as_str(),
    ])? {
        n += 1;
        tag = format!("{base}-{n}");
    }
    Ok(tag)
}

/// Back to `alt` with the working tree of `stand`: committed state, uncommitted changes and
/// untracked files as they were (the index is reset to `alt`, so nothing stays staged).
fn zurueckrollen(git: &Git, alt: &str, stand: &str) -> Result<()> {
    git.ok(&["reset", "-q", "--hard", alt])?;
    if stand != alt {
        git.ok(&["read-tree", "-u", "--reset", stand])?;
        git.ok(&["reset", "-q", alt])?;
    }
    Ok(())
}

fn os(s: &str) -> &OsStr {
    OsStr::new(s)
}

/// Whether a line is the frame of a conflict block, in a log never a line of its own.
fn ist_marke(zeile: &[u8]) -> bool {
    zeile == b"=======".as_slice()
        || [&b"<<<<<<<"[..], b">>>>>>>", b"|||||||"].iter().any(|m| {
            zeile
                .strip_prefix(*m)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(b" "))
        })
}

/// `text` without the frames of conflict blocks. Both sides stay: a log only ever grows, so each
/// of them holds lines that belong in it.
fn ohne_marken(text: &[u8]) -> Vec<u8> {
    text.split_inclusive(|b| *b == b'\n')
        .filter(|z| {
            let z = z.strip_suffix(b"\n").unwrap_or(z);
            let z = z.strip_suffix(b"\r").unwrap_or(z);
            !ist_marke(z)
        })
        .flatten()
        .copied()
        .collect()
}

/// `stand` as it is, followed by the lines only `ziel` has, in `ziel`'s order. A line that
/// occurs twice on purpose (two events in the same second) stays twice, nothing is doubled.
fn zeilen_vereinen(stand: &[u8], ziel: &[u8]) -> Vec<u8> {
    fn zeilen(text: &[u8]) -> impl Iterator<Item = &[u8]> {
        text.split(|b| *b == b'\n')
            .map(|z| z.strip_suffix(b"\r").unwrap_or(z))
            .filter(|z| !z.is_empty())
    }
    let mut vorhanden: BTreeMap<&[u8], usize> = BTreeMap::new();
    for z in zeilen(stand) {
        *vorhanden.entry(z).or_default() += 1;
    }
    let mut out = stand.to_vec();
    for z in zeilen(ziel) {
        match vorhanden.get_mut(z) {
            Some(n) if *n > 0 => *n -= 1,
            _ => {
                // A torn last line stays a line of its own, as in `log::append`.
                if !out.is_empty() && !out.ends_with(b"\n") {
                    out.push(b'\n');
                }
                out.extend_from_slice(z);
                out.push(b'\n');
            }
        }
    }
    out
}

/// Rejects traversal, absolute paths, Windows backslashes/drive prefixes, control characters,
/// and `.git` segments in paths extracted from a backup tree.
fn restore_pfad_sicher(pfad: &str) -> Result<()> {
    if pfad.is_empty() || pfad.bytes().any(|b| b < 0x20) {
        return Err(Error::Rejected(format!(
            "backup contains invalid path: {pfad:?}"
        )));
    }
    if pfad.starts_with('/') || pfad.contains('\\') || pfad.as_bytes().get(1) == Some(&b':') {
        return Err(Error::Rejected(format!(
            "backup contains unsafe path: {pfad:?}"
        )));
    }
    for segment in pfad.split('/') {
        let hat_laufwerk = segment.as_bytes().get(1) == Some(&b':')
            && segment
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_alphabetic);
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || hat_laufwerk
            || segment.eq_ignore_ascii_case(".git")
        {
            return Err(Error::Rejected(format!(
                "backup contains forbidden path segment: {pfad:?}"
            )));
        }
    }
    Ok(())
}

/// git in the vault, with the few extras a restore needs (own index, fallback identity).
pub(super) struct Git<'a>(pub(super) &'a Path);

impl Git<'_> {
    fn befehl(&self) -> std::process::Command {
        let mut cmd = git_command();
        cmd.arg("-C").arg(self.0);
        cmd
    }

    fn ausgabe(
        &self,
        mut cmd: std::process::Command,
        args: &[&OsStr],
    ) -> Result<std::process::Output> {
        ausfuehren(cmd.args(args), self.0)
    }

    fn ok_mit(&self, cmd: std::process::Command, args: &[&OsStr]) -> Result<String> {
        let out = self.ausgabe(cmd, args)?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
        }
        let text: Vec<_> = args.iter().map(|a| a.to_string_lossy()).collect();
        Err(Error::Git(format!(
            "git {}: {}",
            text.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        )))
    }

    pub(super) fn ok<S: AsRef<OsStr> + ?Sized>(&self, args: &[&S]) -> Result<String> {
        let args: Vec<&OsStr> = args.iter().map(|a| a.as_ref()).collect();
        self.ok_mit(self.befehl(), &args)
    }

    /// Whether git succeeds (for `rev-parse --verify -q`, where failing just means "no").
    fn laeuft<S: AsRef<OsStr> + ?Sized>(&self, args: &[&S]) -> Result<bool> {
        let args: Vec<&OsStr> = args.iter().map(|a| a.as_ref()).collect();
        Ok(self.ausgabe(self.befehl(), &args)?.status.success())
    }

    pub(super) fn rev(&self, was: &str) -> Result<String> {
        self.ok(&["rev-parse", "--verify", "-q", was])
    }

    /// Fetches the ref `quelle` of `bundle` to [`QUELLE_REF`].
    fn hole_quelle(&self, bundle: &Path, quelle: &str) -> Result<()> {
        self.ok(&[
            os("fetch"),
            os("-q"),
            os("--no-tags"),
            os("--"),
            bundle.as_os_str(),
            os(&format!("+{quelle}:{QUELLE_REF}")),
        ])
        .map(|_| ())
    }

    /// Why `commit` cannot be restored, `None` if it can.
    fn mangel_von(&self, commit: &str) -> Result<Option<Mangel>> {
        let vault = self
            .ok(&["show", format!("{commit}:vault.json").as_str()])
            .ok()
            .and_then(|t| serde_json::from_str::<VaultInfo>(&t).ok());
        if vault.is_none() {
            return Ok(Some(Mangel::KeinVault));
        }
        let marken = self.dateien_mit_marken(commit)?;
        Ok((!marken.is_empty()).then_some(Mangel::Marken(marken)))
    }

    /// Text files in `rev` with a line that opens a conflict block, as the sync looks for them.
    fn dateien_mit_marken(&self, rev: &str) -> Result<Vec<String>> {
        let muster = "^<<<<<<<( |$)";
        let args = ["grep", "-I", "-l", "-z", "--no-color", "-E", muster, rev].map(OsStr::new);
        let out = self.ausgabe(self.befehl(), &args)?;
        // 1 means no match.
        if !out.status.success() && out.status.code() != Some(1) {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(Error::Git(format!("git grep: {}", err.trim())));
        }
        let praefix = format!("{rev}:");
        Ok(String::from_utf8_lossy(&out.stdout)
            .split('\0')
            .filter(|p| !p.is_empty())
            .map(|p| p.strip_prefix(&praefix).unwrap_or(p).to_string())
            .collect())
    }

    /// Stdout of git as raw bytes, for text that must stay exactly as it is.
    fn bytes(&self, args: &[&str]) -> Result<Vec<u8>> {
        let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
        let out = self.ausgabe(self.befehl(), &args)?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(Error::Git(format!("git: {}", err.trim())));
        }
        Ok(out.stdout)
    }

    /// Rejects symlinks (`120000`), submodules (`160000`), and unsafe paths (traversal, absolute,
    /// Windows drive/backslash, `.git`) in `baum` before resetting the working tree.
    fn baum_sicher_pruefen(&self, baum: &str) -> Result<()> {
        let aus = self.bytes(&["ls-tree", "-r", "-z", baum])?;
        for eintrag in aus.split(|b| *b == 0).filter(|e| !e.is_empty()) {
            let text = std::str::from_utf8(eintrag)
                .map_err(|_| Error::Rejected("backup tree contains non-UTF-8 path".into()))?;
            let Some((kopf, pfad)) = text.split_once('\t') else {
                return Err(Error::Rejected("malformed git ls-tree entry".into()));
            };
            let modus = kopf.split_whitespace().next().unwrap_or("");
            if modus == "120000" || modus == "160000" {
                return Err(Error::Rejected(format!(
                    "backup contains forbidden git entry ({modus}) at {pfad:?}"
                )));
            }
            restore_pfad_sicher(pfad)?;
        }
        Ok(())
    }

    /// Log files and `.gitignore` in `baum`: path and blob.
    fn log_dateien(&self, baum: &str) -> Result<BTreeMap<String, String>> {
        let mut args = vec!["ls-tree", "-r", "-z", baum, "--", IGNORE_DATEI];
        // Only their `.jsonl` files count. Boards (`bretter/<id>/`) too: like every log their
        // lines stay, so a restore never takes a board back to an older state.
        args.extend(LOG_FOLDERS);
        let aus = self.bytes(&args)?;
        Ok(String::from_utf8_lossy(&aus)
            .split('\0')
            .filter_map(|eintrag| {
                let (kopf, pfad) = eintrag.split_once('\t')?;
                let blob = kopf.split_whitespace().nth(2)?;
                (pfad.ends_with(".jsonl") || pfad == IGNORE_DATEI)
                    .then(|| (pfad.to_string(), blob.to_string()))
            })
            .collect())
    }

    /// The tree `ziel` with every log file (and `.gitignore`) of `stand` kept, see
    /// [`zeilen_vereinen`], without conflict markers; `ziel` itself if nothing is missing. Files
    /// only `ziel` has stay as they are. Built with an index of its own, so the vault's index
    /// and files stay untouched.
    fn baum_mit_logs(&self, ziel: &str, stand: &str) -> Result<String> {
        let im_ziel = self.log_dateien(ziel)?;
        let mut neu = Vec::new();
        let tmp = tempfile::Builder::new()
            .prefix("lern-logs-")
            .tempdir()
            .map_err(io(std::env::temp_dir()))?;
        let datei = tmp.path().join("zeilen");
        for (pfad, blob) in self.log_dateien(stand)? {
            let ziel_blob = im_ziel.get(&pfad);
            if ziel_blob == Some(&blob) {
                continue;
            }
            let ziel_zeilen = match ziel_blob {
                Some(b) => self.bytes(&["cat-file", "blob", b])?,
                None => Vec::new(),
            };
            let stand_zeilen = ohne_marken(&self.bytes(&["cat-file", "blob", &blob])?);
            let vereint = zeilen_vereinen(&stand_zeilen, &ziel_zeilen);
            if vereint == ziel_zeilen {
                continue;
            }
            std::fs::write(&datei, vereint).map_err(io(&datei))?;
            let args = [os("hash-object"), os("-w"), os("--no-filters")];
            let args = [&args[..], &[datei.as_os_str()]].concat();
            neu.push((pfad, self.ok(&args)?));
        }
        if neu.is_empty() {
            return Ok(ziel.to_string());
        }
        let index = tmp.path().join("index");
        let mit_index = || {
            let mut cmd = self.befehl();
            cmd.env("GIT_INDEX_FILE", &index);
            cmd
        };
        self.ok_mit(mit_index(), &[os("read-tree"), os(ziel)])?;
        for (pfad, blob) in neu {
            let eintrag = format!("100644,{blob},{pfad}");
            let args = [
                os("update-index"),
                os("--add"),
                os("--cacheinfo"),
                os(&eintrag),
            ];
            self.ok_mit(mit_index(), &args)?;
        }
        self.ok_mit(mit_index(), &[os("write-tree")])
    }

    /// Ignored files in the working tree that `baum` tracks under the same path, so that
    /// resetting to it would overwrite them (say an old `*.pdf`, committed before the rule).
    fn ignorierte_in(&self, baum: &str) -> Result<Vec<String>> {
        let nul_getrennt = |args: &[&str]| -> Result<Vec<String>> {
            let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
            let out = self.ausgabe(self.befehl(), &args)?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                return Err(Error::Git(format!("git: {}", err.trim())));
            }
            Ok(String::from_utf8_lossy(&out.stdout)
                .split('\0')
                .filter(|p| !p.is_empty())
                .map(str::to_string)
                .collect())
        };
        let im_baum: BTreeSet<String> =
            nul_getrennt(&["ls-tree", "-r", "-z", "--name-only", baum])?
                .into_iter()
                .collect();
        let ignoriert = nul_getrennt(&[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
        ])?;
        Ok(ignoriert
            .into_iter()
            .filter(|p| im_baum.contains(p))
            .collect())
    }

    /// A commit on top of `head` with the working tree as it is, uncommitted and untracked
    /// files and the ignored files in `dazu` included (other ignored ones not), or `head`
    /// itself if nothing differs. Built with an index of its own, so the vault's index, branch
    /// and files stay untouched.
    pub(super) fn stand_mit_aenderungen(&self, head: &str, dazu: &[String]) -> Result<String> {
        let tmp = tempfile::Builder::new()
            .prefix("lern-stand-")
            .tempdir()
            .map_err(io(std::env::temp_dir()))?;
        // git must create the index itself; an empty file is no valid index.
        let index = tmp.path().join("index");
        let mit_index = || {
            let mut cmd = self.befehl();
            cmd.env("GIT_INDEX_FILE", &index);
            cmd
        };
        self.ok_mit(mit_index(), &[os("read-tree"), os(head)])?;
        self.ok_mit(mit_index(), &[os("add"), os("-A")])?;
        // Chunks keep the command line below the Windows limit.
        for teil in dazu.chunks(100) {
            let mut args = vec![os("--literal-pathspecs"), os("add"), os("-f"), os("--")];
            args.extend(teil.iter().map(|p| os(p)));
            self.ok_mit(mit_index(), &args)?;
        }
        let baum = self.ok_mit(mit_index(), &[os("write-tree")])?;
        if baum == self.rev(&format!("{head}^{{tree}}"))? {
            return Ok(head.to_string());
        }
        self.commit_tree(&baum, head, "Stand mit nicht committeten Änderungen")
    }

    /// `git commit-tree`; a vault without a configured git identity (fresh machine) gets a
    /// neutral one instead of failing, since a restore must work there too.
    fn commit_tree(&self, baum: &str, eltern: &str, nachricht: &str) -> Result<String> {
        let mut cmd = self.befehl();
        if !self.laeuft(&["var", "GIT_COMMITTER_IDENT"])?
            || !self.laeuft(&["var", "GIT_AUTHOR_IDENT"])?
        {
            for (k, v) in [
                ("GIT_AUTHOR_NAME", "Lernplattform"),
                ("GIT_AUTHOR_EMAIL", "lernplattform@localhost"),
                ("GIT_COMMITTER_NAME", "Lernplattform"),
                ("GIT_COMMITTER_EMAIL", "lernplattform@localhost"),
            ] {
                cmd.env(k, v);
            }
        }
        self.ok_mit(
            cmd,
            &[
                os("commit-tree"),
                os(baum),
                os("-p"),
                os(eltern),
                os("-m"),
                os(nachricht),
            ],
        )
    }
}

/// The folder a backup file lies in; the CLI puts the safety backup next to the one restored.
pub fn ordner_von(bundle: &Path) -> PathBuf {
    bundle
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map_or_else(|| PathBuf::from("."), Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backup::{backup_jetzt, snapshot_vor_update};
    use std::fs;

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

    /// A real vault (vault.json, .gitignore) in git with one lesson file, committed.
    fn neuer_vault() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("vault");
        Vault::init(&dir).unwrap();
        git(&dir, &["init", "-q", "-b", "main"]);
        git(&dir, &["config", "core.autocrlf", "false"]);
        fs::write(dir.join("notiz.md"), "stand eins\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "eins"]);
        (tmp, dir)
    }

    fn commit(dir: &Path, datei: &str, inhalt: &str) {
        fs::write(dir.join(datei), inhalt).unwrap();
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", datei]);
    }

    fn lies(dir: &Path, datei: &str) -> String {
        fs::read_to_string(dir.join(datei)).unwrap()
    }

    #[test]
    fn restores_files_as_a_new_commit_and_saves_the_state_before() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        let vorher = git(&vault, &["rev-parse", "HEAD"]);

        commit(&vault, "notiz.md", "stand zwei\n");
        commit(&vault, "neu.md", "später dazu\n");
        let zwei = git(&vault, &["rev-parse", "HEAD"]);
        // uncommitted work at the moment of the restore
        fs::write(vault.join("notiz.md"), "ungespeichert\n").unwrap();
        fs::write(vault.join("frisch.md"), "untracked\n").unwrap();
        fs::create_dir_all(vault.join(".lern")).unwrap();
        fs::write(vault.join(".lern").join("lokal"), "bleibt\n").unwrap();

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
        assert!(
            !vault.join("neu.md").exists(),
            "file of the later state is gone"
        );
        assert!(!vault.join("frisch.md").exists(), "untracked file is gone");
        assert_eq!(
            lies(&vault, ".lern/lokal"),
            "bleibt\n",
            "ignored files stay"
        );
        assert_eq!(
            git(&vault, &["status", "--porcelain"]),
            "",
            "clean afterwards"
        );
        // history is kept: the restore is one more commit on top
        let neu = w.commit.clone().unwrap();
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), neu);
        assert_eq!(git(&vault, &["rev-parse", "HEAD^"]), zwei);
        assert_eq!(
            git(&vault, &["rev-parse", "HEAD^{tree}"]),
            git(&vault, &["rev-parse", &format!("{vorher}^{{tree}}")])
        );
        assert_eq!(git(&vault, &["symbolic-ref", "--short", "HEAD"]), "main");
        // no helper refs stay behind
        assert_eq!(git(&vault, &["for-each-ref", "refs/lern/"]), "");

        // the safety backup holds the state with the uncommitted and untracked files
        let name = Path::new(&w.sicherung)
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(name.starts_with("vor-wiederherstellen-"), "{name}");
        assert!(w.tag.starts_with("vor-wiederherstellen-"), "{}", w.tag);
        let gesichert = git(&vault, &["rev-parse", &w.tag]);
        assert_eq!(
            git(&vault, &["show", &format!("{gesichert}:notiz.md")]),
            "ungespeichert"
        );
        assert_eq!(
            git(&vault, &["show", &format!("{gesichert}:frisch.md")]),
            "untracked"
        );
    }

    #[test]
    fn restoring_the_safety_backup_undoes_the_restore() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");
        fs::write(vault.join("frisch.md"), "untracked\n").unwrap();

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");

        // the bundle of the state before carries the uncommitted file back in
        let zurueck = wiederherstellen(&vault, Path::new(&w.sicherung), &dir).unwrap();
        assert!(zurueck.commit.is_some());
        assert_eq!(lies(&vault, "notiz.md"), "stand zwei\n");
        assert_eq!(lies(&vault, "frisch.md"), "untracked\n");
        // two safety backups now, each with its own tag
        assert_ne!(w.tag, zurueck.tag);
        assert_ne!(w.sicherung, zurueck.sicherung);
    }

    const LOG: &str = "sitzungen/pc-2026-10.jsonl";

    #[test]
    fn a_restore_keeps_every_log_line_of_the_state_before() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        commit(&vault, LOG, "{\"n\":1}\n{\"n\":2}\n");
        commit(&vault, "fortschritt/pc-2026-10.jsonl", "{\"f\":1}\n");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();

        // learned on after the backup: committed, not committed, in a new file and in a
        // folder the backup has no log of
        commit(&vault, LOG, "{\"n\":1}\n{\"n\":2}\n{\"n\":3}\n");
        commit(&vault, "notiz.md", "stand zwei\n");
        commit(&vault, "journal/pc-2026-10.jsonl", "{\"j\":1}\n");
        let voll = "{\"n\":1}\n{\"n\":2}\n{\"n\":3}\n{\"n\":4}\n";
        fs::write(vault.join(LOG), voll).unwrap();
        fs::write(vault.join("sitzungen/laptop-2026-10.jsonl"), "{\"l\":1}\n").unwrap();

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        assert_eq!(
            lies(&vault, "notiz.md"),
            "stand eins\n",
            "the rest goes back"
        );
        assert_eq!(lies(&vault, LOG), voll);
        assert_eq!(
            lies(&vault, "sitzungen/laptop-2026-10.jsonl"),
            "{\"l\":1}\n"
        );
        assert_eq!(lies(&vault, "journal/pc-2026-10.jsonl"), "{\"j\":1}\n");
        assert_eq!(lies(&vault, "fortschritt/pc-2026-10.jsonl"), "{\"f\":1}\n");
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");
        // what a sync would push has them too
        let neu = w.commit.unwrap();
        let im_commit = git(&vault, &["show", &format!("{neu}:{LOG}")]);
        assert_eq!(im_commit.lines().count(), 4);

        // restoring again adds no line twice
        let zweimal = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(zweimal.commit, None);
        assert_eq!(lies(&vault, LOG), voll);
    }

    #[test]
    fn a_restore_keeps_note_suggestions_written_after_the_backup() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        fs::create_dir_all(vault.join("notizen-vorschlaege")).unwrap();
        let datei = "notizen-vorschlaege/pc-2026-11.jsonl";
        let eintrag = "{\"art\":\"vorschlag\",\"id\":\"01JD\"}\n";
        commit(&vault, datei, eintrag);
        commit(&vault, "notiz.md", "stand zwei\n");

        wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
        assert_eq!(lies(&vault, datei), eintrag);
    }

    #[test]
    fn a_restore_keeps_the_logs_of_bridge_handwriting_rules_and_boards() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        let logs = [
            "bruecke/pc-2026-11.jsonl",
            "handschrift/pc-2026-11.jsonl",
            "erfahrungen/pc-2026-11.jsonl",
            "bretter/01M75B3740M9S346Q3D25VT4F5-brett/pc-2026-11.jsonl",
        ];
        for log in logs {
            fs::create_dir_all(vault.join(log).parent().unwrap()).unwrap();
            commit(&vault, log, "{\"art\":\"x\"}\n");
        }
        commit(&vault, "notiz.md", "stand zwei\n");

        wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
        for log in logs {
            assert!(vault.join(log).exists(), "{log} was shortened away");
        }
    }

    #[test]
    fn a_running_sync_or_bridge_write_stops_the_restore_before_anything_changes() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");
        let head = git(&vault, &["rev-parse", "HEAD"]);
        let bundles = || fs::read_dir(&dir).unwrap().count();
        let vorher = bundles();

        let sync = crate::sync::sync_sperre(&vault, SPERRE_WARTEN).unwrap();
        let bruecke =
            crate::bruecke::sperre_an(&crate::bruecke::sperr_pfad(&vault), SPERRE_WARTEN).unwrap();
        for (sperre, wer) in [
            (Box::new(sync) as Box<dyn std::any::Any>, "Sync"),
            (Box::new(bruecke), "Tutor"),
        ] {
            let err = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir)
                .unwrap_err()
                .to_string();
            assert!(
                err.contains(wer) && err.contains("nichts geändert"),
                "{err}"
            );
            assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
            assert_eq!(lies(&vault, "notiz.md"), "stand zwei\n");
            assert_eq!(bundles(), vorher, "no safety backup was written");
            drop(sperre);
        }
    }

    #[test]
    fn sync_and_bridge_stay_locked_out_while_the_files_change() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");

        // runs after `reset` and `clean`, the end of the window a writer must not reach into
        wiederherstellen_mit(&vault, Path::new(&backup.eintrag.pfad), &dir, |root| {
            assert!(crate::sync::sync_sperre(root, Duration::ZERO).is_err());
            assert!(
                crate::bruecke::sperre_an(&crate::bruecke::sperr_pfad(root), Duration::ZERO)
                    .is_err()
            );
            Ok(())
        })
        .unwrap();

        // and let go afterwards
        crate::sync::sync_sperre(&vault, SPERRE_WARTEN).unwrap();
        crate::bruecke::sperre_an(&crate::bruecke::sperr_pfad(&vault), SPERRE_WARTEN).unwrap();
    }

    #[test]
    fn a_line_only_the_backup_has_comes_back_after_the_others() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        commit(&vault, LOG, "{\"n\":1}\n{\"n\":2}\n");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        // shortened by hand or by the restore of an older version
        commit(&vault, LOG, "{\"n\":1}\n{\"n\":3}\n");
        wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(lies(&vault, LOG), "{\"n\":1}\n{\"n\":3}\n{\"n\":2}\n");
    }

    #[test]
    fn lines_are_joined_stably_without_doubles() {
        let vereint = |a: &str, b: &str| {
            String::from_utf8(zeilen_vereinen(a.as_bytes(), b.as_bytes())).unwrap()
        };
        assert_eq!(vereint("a\nb\n", "a\n"), "a\nb\n");
        assert_eq!(vereint("a\n", "a\nb\n"), "a\nb\n");
        assert_eq!(vereint("", "a\n"), "a\n");
        assert_eq!(vereint("a\nb\n", ""), "a\nb\n");
        // twice on purpose stays twice; a torn last line stays a line of its own
        assert_eq!(vereint("a\na\n", "a\n"), "a\na\n");
        assert_eq!(vereint("a\n", "a\na\n"), "a\na\n");
        assert_eq!(vereint("a\n{\"to", "b\n"), "a\n{\"to\nb\n");
        // bytes stay as they are, also where they are no valid text
        let kaputt = [b'a', 0xc3, b'\n'];
        let erwartet = [&kaputt[..], b"b\n"].concat();
        assert_eq!(zeilen_vereinen(&kaputt, b"b\n"), erwartet);
    }

    #[test]
    fn the_frames_of_a_conflict_block_go_and_both_sides_stay() {
        let block = b"a\n<<<<<<< HEAD\nb\n||||||| basis\nc\n=======\nd\n>>>>>>> 1234\ne";
        assert_eq!(ohne_marken(block), b"a\nb\nc\nd\ne");
        let kein_block = b"<<<<<<<x\n========\n{\"a\":\"=======\"}\n";
        assert_eq!(ohne_marken(kein_block), kein_block);
    }

    #[test]
    fn feedback_screenshots_survive_a_restore_to_a_state_before_their_ignore_rule() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        crate::feedback::sichere_ignore(&Vault::open(&vault).unwrap()).unwrap();
        let bilder = vault.join("eingang").join("feedback").join("bilder");
        fs::create_dir_all(&bilder).unwrap();
        fs::write(bilder.join("a.png"), "bild").unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");

        wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        assert_eq!(fs::read_to_string(bilder.join("a.png")).unwrap(), "bild");
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");
        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
    }

    #[test]
    fn a_failing_last_step_puts_everything_back() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");
        commit(&vault, "neu.md", "später\n");
        let head = git(&vault, &["rev-parse", "HEAD"]);
        fs::write(vault.join("notiz.md"), "ungespeichert\n").unwrap();
        fs::write(vault.join("frisch.md"), "untracked\n").unwrap();
        let status = git(&vault, &["status", "--porcelain"]);

        let err = wiederherstellen_mit(&vault, Path::new(&backup.eintrag.pfad), &dir, |_| {
            Err(Error::Git("gestört".into()))
        })
        .unwrap_err()
        .to_string();

        assert!(
            err.contains("gestört") && err.contains("back at its previous state"),
            "{err}"
        );
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        assert_eq!(lies(&vault, "notiz.md"), "ungespeichert\n");
        assert_eq!(lies(&vault, "neu.md"), "später\n");
        assert_eq!(lies(&vault, "frisch.md"), "untracked\n");
        assert_eq!(git(&vault, &["status", "--porcelain"]), status);
        // the safety backup was written and stays
        assert!(err.contains("vor-wiederherstellen-"), "{err}");
    }

    #[test]
    fn a_backup_of_another_vault_is_refused_before_anything_changes() {
        let (tmp, vault) = neuer_vault();
        let (tmp2, fremd) = neuer_vault();
        let dir = tmp.path().join("backups");
        let fremdes = backup_jetzt(
            &fremd,
            &tmp2.path().join("b"),
            chrono::Local::now().date_naive(),
        )
        .unwrap();
        let head = git(&vault, &["rev-parse", "HEAD"]);
        let err = wiederherstellen(&vault, Path::new(&fremdes.eintrag.pfad), &dir)
            .unwrap_err()
            .to_string();
        assert!(err.contains("another vault"), "{err}");
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        assert_eq!(git(&vault, &["tag", "--list"]), "");
        assert!(!dir.exists(), "no safety backup for a refused restore");
    }

    #[test]
    fn a_broken_or_missing_bundle_is_refused() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let kaputt = tmp.path().join("lern-2026-10-01.bundle");
        fs::write(&kaputt, "kein bundle").unwrap();
        assert!(wiederherstellen(&vault, &kaputt, &dir).is_err());
        let fehlt = wiederherstellen(&vault, &tmp.path().join("fehlt.bundle"), &dir)
            .unwrap_err()
            .to_string();
        assert!(fehlt.contains("not found"), "{fehlt}");
        assert!(!dir.exists());
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");
    }

    #[test]
    fn with_a_broken_vault_json_a_foreign_backup_is_still_refused() {
        let (tmp, vault) = neuer_vault();
        let (tmp2, fremd) = neuer_vault();
        let dir = tmp.path().join("backups");
        let heute = chrono::Local::now().date_naive();
        let fremdes = backup_jetzt(&fremd, &tmp2.path().join("b"), heute).unwrap();
        let eigenes = backup_jetzt(&vault, &dir, heute).unwrap();
        fs::write(vault.join("vault.json"), "{kaputt").unwrap();

        let err = wiederherstellen(&vault, Path::new(&fremdes.eintrag.pfad), &dir)
            .unwrap_err()
            .to_string();
        assert!(err.contains("another vault"), "{err}");
        assert_eq!(lies(&vault, "vault.json"), "{kaputt", "nothing changed");

        // the vault's own backup repairs it
        wiederherstellen(&vault, Path::new(&eigenes.eintrag.pfad), &dir).unwrap();
        Vault::open(&vault).unwrap();
    }

    #[test]
    fn the_id_comes_from_the_history_when_the_broken_file_was_committed_too() {
        let (tmp, vault) = neuer_vault();
        let (tmp2, fremd) = neuer_vault();
        let id = Vault::open(&vault).unwrap().info().id.to_string();
        commit(&vault, "vault.json", "{kaputt");
        assert_eq!(vault_id(&vault).as_deref(), Some(id.as_str()));
        let fremdes = backup_jetzt(
            &fremd,
            &tmp2.path().join("b"),
            chrono::Local::now().date_naive(),
        )
        .unwrap();
        let err = wiederherstellen(
            &vault,
            Path::new(&fremdes.eintrag.pfad),
            &tmp.path().join("backups"),
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("another vault"), "{err}");
    }

    #[test]
    fn a_vault_without_any_readable_id_gets_no_backup() {
        let (tmp, vault) = neuer_vault();
        let (tmp2, fremd) = neuer_vault();
        let fremdes = backup_jetzt(
            &fremd,
            &tmp2.path().join("b"),
            chrono::Local::now().date_naive(),
        )
        .unwrap();
        // history without vault.json, working file unreadable
        fs::remove_dir_all(vault.join(".git")).unwrap();
        git(&vault, &["init", "-q", "-b", "main"]);
        fs::write(vault.join("vault.json"), "{kaputt").unwrap();
        fs::write(vault.join(".gitignore"), "vault.json\n").unwrap();
        git(&vault, &["add", "-A"]);
        git(&vault, &["commit", "-q", "-m", "ohne"]);
        assert_eq!(vault_id(&vault), None);
        let dir = tmp.path().join("backups");
        let err = wiederherstellen(&vault, Path::new(&fremdes.eintrag.pfad), &dir)
            .unwrap_err()
            .to_string();
        assert!(err.contains("no readable ID"), "{err}");
        assert!(!dir.exists());
    }

    #[test]
    fn the_shared_folder_only_offers_backups_of_this_vault() {
        let (tmp, vault) = neuer_vault();
        let (_tmp2, fremd) = neuer_vault();
        let basis = tmp.path().join("backups");
        let eigener = basis.join("eigener");
        let id = Vault::open(&vault).unwrap().info().id.to_string();
        let hier = snapshot_vor_update(&vault, &basis, "0.5.0").unwrap();
        let dort = snapshot_vor_update(&fremd, &basis, "0.6.0").unwrap();
        let taeglich = backup_jetzt(&vault, &eigener, chrono::Local::now().date_naive()).unwrap();
        fs::write(basis.join("vor-update-0.7.0-2026-10-01.bundle"), "kaputt").unwrap();

        let pfade = |id: Option<&str>| -> Vec<String> {
            wiederherstellbare_fuer(&eigener, &basis, id)
                .unwrap()
                .into_iter()
                .map(|w| w.pfad)
                .collect()
        };
        let mit_id = pfade(Some(&id));
        assert_eq!(mit_id.len(), 2, "{mit_id:?}");
        assert!(mit_id.contains(&hier.backup.pfad.display().to_string()));
        assert!(mit_id.contains(&taeglich.eintrag.pfad));
        assert!(!mit_id.contains(&dort.backup.pfad.display().to_string()));
        // unknown ID: only the vault's own folder
        assert_eq!(pfade(None), vec![taeglich.eintrag.pfad.clone()]);
    }

    #[test]
    fn a_file_that_does_not_follow_rolls_everything_back() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");
        let head = git(&vault, &["rev-parse", "HEAD"]);

        // stands in for a locked file: it differs from the commit once git is done
        let err = wiederherstellen_mit(&vault, Path::new(&backup.eintrag.pfad), &dir, |root| {
            fs::write(root.join("notiz.md"), "gesperrt\n").map_err(io(root))
        })
        .unwrap_err()
        .to_string();
        assert!(err.contains("did not follow"), "{err}");
        assert!(err.contains("notiz.md"), "{err}");
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        assert_eq!(lies(&vault, "notiz.md"), "stand zwei\n");
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");
    }

    #[test]
    fn an_ignored_file_the_backup_tracks_is_saved_before_it_is_overwritten() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        // the backup tracks a.pdf, though `*.pdf` is ignored
        fs::write(vault.join("a.pdf"), "aus dem backup").unwrap();
        fs::write(vault.join("b.pdf"), "nur lokal").unwrap();
        git(&vault, &["add", "-f", "a.pdf"]);
        git(&vault, &["commit", "-q", "-m", "pdf"]);
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        git(&vault, &["rm", "-q", "--cached", "a.pdf"]);
        git(&vault, &["commit", "-q", "-m", "ohne pdf"]);
        fs::write(vault.join("a.pdf"), "lokal neuer").unwrap();

        // a failing restore brings it back and leaves it untracked
        wiederherstellen_mit(&vault, Path::new(&backup.eintrag.pfad), &dir, |_| {
            Err(Error::Git("gestört".into()))
        })
        .unwrap_err();
        assert_eq!(lies(&vault, "a.pdf"), "lokal neuer");
        assert_eq!(git(&vault, &["ls-files", "a.pdf"]), "");
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(lies(&vault, "a.pdf"), "aus dem backup");
        assert_eq!(
            lies(&vault, "b.pdf"),
            "nur lokal",
            "other ignored files stay"
        );
        assert_eq!(
            git(&vault, &["show", &format!("{}:a.pdf", w.tag)]),
            "lokal neuer"
        );
        assert!(git(&vault, &["ls-tree", "-r", "--name-only", &w.tag])
            .lines()
            .all(|p| p != "b.pdf"));
    }

    /// An open merge with conflict markers in `notiz.md`; a log can be added on both sides.
    fn offener_merge(vault: &Path, log: Option<&str>) {
        git(vault, &["checkout", "-q", "-b", "andere"]);
        if let Some(alt) = log {
            commit(vault, LOG, &format!("{alt}{{\"d\":2}}\n"));
        }
        commit(vault, "notiz.md", "von dort\n");
        git(vault, &["checkout", "-q", "main"]);
        if let Some(alt) = log {
            commit(vault, LOG, &format!("{alt}{{\"h\":3}}\n"));
        }
        commit(vault, "notiz.md", "von hier\n");
        // Fails on purpose: the conflict stays open.
        git_command()
            .arg("-C")
            .arg(vault)
            .args(["-c", "user.name=test", "-c", "user.email=t@example.invalid"])
            .args(["-c", "commit.gpgsign=false", "merge", "-q", "andere"])
            .output()
            .unwrap();
        assert!(lies(vault, "notiz.md").contains("<<<<<<< "));
    }

    fn marken_im_commit(vault: &Path, commit: &str) -> usize {
        git(vault, &["ls-tree", "-r", "--name-only", commit])
            .lines()
            .filter(|p| git(vault, &["show", &format!("{commit}:{p}")]).contains("<<<<<<<"))
            .count()
    }

    #[test]
    fn an_open_merge_in_the_backup_brings_no_markers_into_a_commit() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        offener_merge(&vault, None);
        let zeile = "{\"n\":1}\n";
        fs::write(vault.join(LOG), zeile).unwrap();
        let heute = chrono::Local::now().date_naive();
        let backup = backup_jetzt(&vault, &dir, heute).unwrap();
        // the log line lives only in the bundle now, and the vault moved on
        git(&vault, &["merge", "--abort"]);
        fs::remove_file(vault.join(LOG)).unwrap();
        commit(&vault, "notiz.md", "später\n");

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        let neu = w.commit.clone().unwrap();
        assert_eq!(marken_im_commit(&vault, &neu), 0);
        assert_eq!(lies(&vault, "notiz.md"), "von hier\n", "the bundle's HEAD");
        assert_eq!(lies(&vault, LOG), zeile, "the log line is not lost");
        assert_eq!(git(&vault, &["status", "--porcelain"]), "");
        let hinweis = w.hinweis.unwrap();
        assert!(hinweis.contains("Konfliktmarken in notiz.md"), "{hinweis}");
    }

    #[test]
    fn a_log_with_conflict_markers_keeps_both_sides_without_the_markers() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let alt = "{\"n\":1}\n";
        // a vault from before the merge rule for logs: with it Git would keep both sides itself
        commit(&vault, ".gitattributes", "");
        commit(&vault, LOG, alt);
        offener_merge(&vault, Some(alt));
        assert!(lies(&vault, LOG).contains("<<<<<<< "));
        let heute = chrono::Local::now().date_naive();
        let backup = backup_jetzt(&vault, &dir, heute).unwrap();
        git(&vault, &["merge", "--abort"]);

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        let log = lies(&vault, LOG);
        assert_eq!(log.lines().count(), 3, "{log}");
        for zeile in ["{\"n\":1}", "{\"h\":3}", "{\"d\":2}"] {
            assert!(log.lines().any(|z| z == zeile), "{log}");
        }
        assert_eq!(marken_im_commit(&vault, &w.commit.unwrap()), 0);
    }

    #[test]
    fn a_broken_vault_json_in_the_saved_state_falls_back_to_head() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let id = Vault::open(&vault).unwrap().info().id.to_string();
        let echt = lies(&vault, "vault.json");
        fs::write(vault.join("vault.json"), "{kaputt").unwrap();
        fs::write(vault.join(LOG), "{\"n\":1}\n").unwrap();
        let heute = chrono::Local::now().date_naive();
        let backup = backup_jetzt(&vault, &dir, heute).unwrap();
        fs::write(vault.join("vault.json"), echt).unwrap();
        fs::remove_file(vault.join(LOG)).unwrap();
        commit(&vault, "notiz.md", "stand zwei\n");

        // the shared folder offers it, the ID comes from the healthy HEAD
        let eigener = tmp.path().join("eigener");
        let liste = wiederherstellbare_fuer(&eigener, &dir, Some(&id)).unwrap();
        assert_eq!(liste.len(), 1, "{liste:?}");

        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();

        Vault::open(&vault).unwrap();
        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
        assert_eq!(lies(&vault, LOG), "{\"n\":1}\n");
        let hinweis = w.hinweis.unwrap();
        assert!(hinweis.contains("vault.json"), "{hinweis}");
    }

    #[test]
    fn a_saved_state_fit_to_come_back_gives_no_note() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        fs::write(vault.join("frisch.md"), "untracked\n").unwrap();
        let heute = chrono::Local::now().date_naive();
        let backup = backup_jetzt(&vault, &dir, heute).unwrap();
        fs::remove_file(vault.join("frisch.md")).unwrap();
        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(lies(&vault, "frisch.md"), "untracked\n");
        assert_eq!(w.hinweis, None);
    }

    #[test]
    fn a_backup_with_markers_in_every_state_is_refused() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        commit(
            &vault,
            "notiz.md",
            "<<<<<<< HEAD\nhier\n=======\ndort\n>>>>>>> x\n",
        );
        let heute = chrono::Local::now().date_naive();
        let backup = backup_jetzt(&vault, &dir, heute).unwrap();
        commit(&vault, "notiz.md", "aufgelöst\n");
        let head = git(&vault, &["rev-parse", "HEAD"]);

        let err = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir)
            .unwrap_err()
            .to_string();

        assert!(err.contains("conflict markers"), "{err}");
        assert!(err.contains("notiz.md"), "{err}");
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        assert_eq!(lies(&vault, "notiz.md"), "aufgelöst\n");
    }

    #[test]
    fn plain_folder_or_open_merge_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let ordner = tmp.path().join("ordner");
        Vault::init(&ordner).unwrap();
        let err = wiederherstellen(&ordner, &tmp.path().join("x.bundle"), tmp.path())
            .unwrap_err()
            .to_string();
        assert!(err.contains("not a git repository"), "{err}");

        let (tmp, vault) = neuer_vault();
        let head = git(&vault, &["rev-parse", "HEAD"]);
        fs::write(vault.join(".git").join("MERGE_HEAD"), format!("{head}\n")).unwrap();
        let err = wiederherstellen(&vault, &tmp.path().join("x.bundle"), tmp.path())
            .unwrap_err()
            .to_string();
        assert!(err.contains("merge is still open"), "{err}");
    }

    #[test]
    fn same_state_only_drops_uncommitted_changes() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let backup = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();
        let head = git(&vault, &["rev-parse", "HEAD"]);
        let gleich = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(gleich.commit, None);
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);

        fs::write(vault.join("notiz.md"), "ungespeichert\n").unwrap();
        let w = wiederherstellen(&vault, Path::new(&backup.eintrag.pfad), &dir).unwrap();
        assert_eq!(
            w.commit, None,
            "no commit needed, HEAD already has these files"
        );
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head);
        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
        let gesichert = git(&vault, &["rev-parse", &w.tag]);
        assert_eq!(
            git(&vault, &["show", &format!("{gesichert}:notiz.md")]),
            "ungespeichert"
        );
    }

    #[test]
    fn update_snapshots_restore_and_are_listed_with_their_version() {
        let (tmp, vault) = neuer_vault();
        let basis = tmp.path().join("backups");
        let auto = basis.join("auto");
        let snap = snapshot_vor_update(&vault, &auto, "0.5.0-rc.1").unwrap();
        let taeglich = backup_jetzt(&vault, &auto, chrono::Local::now().date_naive()).unwrap();
        commit(&vault, "notiz.md", "nach dem update\n");
        fs::write(basis.join("notiz.txt"), "kein backup").unwrap();
        fs::write(basis.join("vor-update-.bundle"), "kein backup").unwrap();

        let liste = wiederherstellbare(&[&auto, &basis, &auto, &tmp.path().join("fehlt")]).unwrap();
        assert_eq!(liste.len(), 2, "{liste:?}");
        let vor_update = liste
            .iter()
            .find(|w| w.art == BackupArt::VorUpdate)
            .unwrap();
        assert_eq!(vor_update.version.as_deref(), Some("0.5.0-rc.1"));
        assert_eq!(vor_update.pfad, snap.backup.pfad.display().to_string());
        let t = liste.iter().find(|w| w.art == BackupArt::Taeglich).unwrap();
        assert_eq!(t.pfad, taeglich.eintrag.pfad);
        assert_eq!(t.version, None);
        assert!(t.groesse > 0 && t.zeit.is_some());

        wiederherstellen(&vault, &snap.backup.pfad, &auto).unwrap();
        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
        let danach = wiederherstellbare(&[&auto]).unwrap();
        assert_eq!(danach.len(), 3);
        assert_eq!(
            danach
                .iter()
                .filter(|w| w.art == BackupArt::VorWiederherstellen)
                .count(),
            1
        );
    }

    #[test]
    fn names_are_sorted_newest_first_and_parsed_strictly() {
        let tmp = tempfile::tempdir().unwrap();
        for name in [
            "lern-2026-10-01.bundle",
            "vor-update-0.5.0-2026-10-03.bundle",
            "vor-wiederherstellen-2026-10-02-120000.bundle",
            "lern-2026-10-02.bundle",
            "vor-update-2026-10-04.bundle",
            "vor-wiederherstellen-x.bundle",
            "lern-2026-10-05.bundle.tmp",
        ] {
            fs::write(tmp.path().join(name), "x").unwrap();
        }
        let namen: Vec<String> = wiederherstellbare(&[tmp.path()])
            .unwrap()
            .into_iter()
            .map(|w| {
                Path::new(&w.pfad)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(
            namen,
            [
                "vor-update-0.5.0-2026-10-03.bundle",
                "vor-wiederherstellen-2026-10-02-120000.bundle",
                "lern-2026-10-02.bundle",
                "lern-2026-10-01.bundle",
            ]
        );
        assert_eq!(
            art_von("vor-update-1.2.3-beta-2-2026-10-03-101010-2.bundle").map(|a| a.1),
            Some(Some("1.2.3-beta-2".to_string()))
        );
        assert_eq!(ordner_von(Path::new("x.bundle")), PathBuf::from("."));
    }

    #[test]
    fn crlf_conflict_markers_are_stripped_and_lines_deduplicated() {
        let crlf = b"<<<<<<< HEAD\r\n{\"a\":1}\r\n=======\r\n{\"b\":2}\r\n>>>>>>> branch\r\n";
        assert_eq!(ohne_marken(crlf), b"{\"a\":1}\r\n{\"b\":2}\r\n");
        let vereint = zeilen_vereinen(b"{\"a\":1}\r\n", b"{\"a\":1}\n{\"b\":2}\n");
        assert_eq!(vereint, b"{\"a\":1}\r\n{\"b\":2}\n");
    }

    #[test]
    fn restore_path_guard_rejects_traversal_absolute_windows_and_git_paths() {
        assert!(restore_pfad_sicher("notizen/kapitel.md").is_ok());
        assert!(restore_pfad_sicher(".gitignore").is_ok());
        for schlecht in [
            "",
            "/etc/passwd",
            "../ausbruch.md",
            "notizen/../ausbruch.md",
            "./a.md",
            "a//b.md",
            "a\\b.md",
            "C:foo.md",
            "sub/C:foo.md",
            ".git/config",
            "sub/.GIT/HEAD",
            "notiz\0.md",
            "notiz\n.md",
        ] {
            assert!(
                restore_pfad_sicher(schlecht).is_err(),
                "{schlecht:?} must be rejected"
            );
        }
    }

    #[test]
    fn zero_byte_and_symlink_bundles_are_skipped_and_rejected() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let sicherung = tmp.path().join("sicherung");
        let echt = backup_jetzt(&vault, &dir, chrono::Local::now().date_naive()).unwrap();

        let leer = dir.join("lern-2026-10-01.bundle");
        fs::write(&leer, b"").unwrap();
        let gefunden = wiederherstellbare(&[&dir]).unwrap();
        assert!(
            !gefunden.iter().any(|w| Path::new(&w.pfad) == leer),
            "0-byte bundle must not be listed"
        );
        let err = wiederherstellen(&vault, &leer, &sicherung)
            .unwrap_err()
            .to_string();
        assert!(err.contains("empty (0 bytes)"), "{err}");

        #[cfg(unix)]
        {
            let link = dir.join("lern-2026-10-02.bundle");
            std::os::unix::fs::symlink(&echt.eintrag.pfad, &link).unwrap();
            let gefunden = wiederherstellbare(&[&dir]).unwrap();
            assert!(
                !gefunden.iter().any(|w| Path::new(&w.pfad) == link),
                "symlink bundle must not be listed"
            );
            let err = wiederherstellen(&vault, &link, &sicherung)
                .unwrap_err()
                .to_string();
            assert!(err.contains("symlink"), "{err}");
        }
        assert_eq!(lies(&vault, "notiz.md"), "stand eins\n");
    }

    #[cfg(unix)]
    #[test]
    fn restore_rejects_bundle_containing_symlink_entry_in_tree() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let sicherung = tmp.path().join("sicherung");
        let head_vorher = git(&vault, &["rev-parse", "HEAD"]);

        // Build a bundle from a cloned copy of the same vault that contains a committed symlink.
        let manipuliert = tmp.path().join("manipuliert");
        git(
            tmp.path(),
            &[
                "clone",
                "-q",
                vault.to_str().unwrap(),
                manipuliert.to_str().unwrap(),
            ],
        );
        std::os::unix::fs::symlink("/etc/passwd", manipuliert.join("ausbruch.md")).unwrap();
        git(&manipuliert, &["add", "ausbruch.md"]);
        git(&manipuliert, &["commit", "-q", "-m", "symlink"]);
        fs::create_dir_all(&dir).unwrap();
        let boese = dir.join("lern-2026-10-05.bundle");
        git(
            &manipuliert,
            &["bundle", "create", boese.to_str().unwrap(), "--all"],
        );

        let err = wiederherstellen(&vault, &boese, &sicherung)
            .unwrap_err()
            .to_string();
        assert!(err.contains("120000"), "{err}");
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head_vorher);
        assert!(!vault.join("ausbruch.md").exists());
    }

    #[test]
    fn restore_rejects_unsafe_log_path_from_discarded_stand_ref() {
        let (tmp, vault) = neuer_vault();
        let dir = tmp.path().join("backups");
        let sicherung = tmp.path().join("sicherung");
        let head_vorher = git(&vault, &["rev-parse", "HEAD"]);

        let manipuliert = tmp.path().join("manipuliert");
        git(
            tmp.path(),
            &[
                "clone",
                "-q",
                vault.to_str().unwrap(),
                manipuliert.to_str().unwrap(),
            ],
        );
        // Build a STAND_REF commit with a broken vault.json (forces fallback to HEAD + log merge)
        // and an unsafe log path (`sitzungen/C:evil.jsonl`) that must be rejected.
        let kaputt_json = tmp.path().join("kaputt.json");
        fs::write(&kaputt_json, "{kaputt").unwrap();
        let kaputt_blob = git(
            &manipuliert,
            &["hash-object", "-w", kaputt_json.to_str().unwrap()],
        );
        let log_datei = tmp.path().join("evil.jsonl");
        fs::write(&log_datei, "{\"ev\":1}\n").unwrap();
        let log_blob = git(
            &manipuliert,
            &["hash-object", "-w", log_datei.to_str().unwrap()],
        );
        git(
            &manipuliert,
            &[
                "update-index",
                "--add",
                "--cacheinfo",
                &format!("100644,{kaputt_blob},vault.json"),
            ],
        );
        git(
            &manipuliert,
            &[
                "update-index",
                "--add",
                "--cacheinfo",
                &format!("100644,{log_blob},sitzungen/C:evil.jsonl"),
            ],
        );
        let baum = git(&manipuliert, &["write-tree"]);
        let stand_commit = git(
            &manipuliert,
            &["commit-tree", &baum, "-p", "HEAD", "-m", "stand"],
        );
        git(&manipuliert, &["update-ref", STAND_REF, &stand_commit]);

        fs::create_dir_all(&dir).unwrap();
        let boese = dir.join("lern-2026-10-06.bundle");
        git(
            &manipuliert,
            &["bundle", "create", boese.to_str().unwrap(), "--all"],
        );

        let err = wiederherstellen(&vault, &boese, &sicherung)
            .unwrap_err()
            .to_string();
        assert!(err.contains("forbidden path segment"), "{err}");
        assert_eq!(git(&vault, &["rev-parse", "HEAD"]), head_vorher);
        assert!(!vault.join("sitzungen/C:evil.jsonl").exists());
    }
}
