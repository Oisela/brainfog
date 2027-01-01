use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic::{write_atomic, write_json};
use crate::error::{io, Error, Result};
use crate::index::skippable;
use crate::Id;

/// Version of `docs/FORMAT.md`. Bump it only together with a migration.
pub const SCHEMA_VERSION: u32 = 1;

/// Top-level folders of a vault, see `docs/FORMAT.md`.
pub const FOLDERS: &[&str] = &[
    "faecher",
    "notizen",
    "knoten",
    "quellen",
    "applets",
    "eingang",
    "sitzungen",
    "reviews",
    "fortschritt",
    "journal",
    "status",
    "prompts",
    "ausgaben",
];

/// Top-level folders containing event logs (`<device>-<YYYY-MM>.jsonl`), the one list of them:
/// a restore keeps every line in here (`backup::wiederherstellen`), and in tests `log::append`
/// refuses any other folder of a vault. `bretter/` keeps its logs one folder down, per board.
pub(crate) const LOG_FOLDERS: &[&str] = &[
    "sitzungen",
    "fortschritt",
    "reviews",
    "journal",
    "ausgaben",
    "notizen-vorschlaege",
    "bruecke",
    "handschrift",
    "erfahrungen",
    "bretter",
    "dateien",
    "schreiben",
    "lernregeln",
    "rss",
];

const INFO_FILE: &str = "vault.json";

/// Panics if `dir` lies in a vault outside [`LOG_FOLDERS`] (and outside the local `.lern/`), so a
/// new log folder cannot be forgotten there: every test that writes such a log fails.
#[cfg(test)]
pub(crate) fn assert_log_folder(dir: &Path) {
    // Only inside a vault: tests of the log module itself write to bare temporary folders.
    let Some(root) = dir.ancestors().find(|a| a.join(INFO_FILE).is_file()) else {
        return;
    };
    let erster = dir
        .strip_prefix(root)
        .ok()
        .and_then(|r| r.components().next())
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .unwrap_or_default();
    assert!(
        erster == LOCAL_DIR || LOG_FOLDERS.contains(&erster.as_str()),
        "log folder {} is missing in vault::LOG_FOLDERS, a restore would shorten its logs",
        dir.display()
    );
}
pub(crate) const LOCAL_DIR: &str = ".lern";
const DEVICE_FILE: &str = "geraet";
// `anhang/` is left out on purpose: small lesson images are synced through Git
// (docs/FORMAT.md rule 9, the user's decision of 30 Oct); `lern pruefe` keeps them small.
pub(crate) const VAULT_GITIGNORE: &str = ".lern/\nquellen/dateien/\n*.pdf\n";
/// FORMAT.md rule 10 wants LF on every device, but Git for Windows checks text out with
/// CRLF by default (`core.autocrlf=true`). With this file the vault says so itself,
/// whatever each machine's Git settings are. Binary types are listed so that `text=auto`
/// never has to guess.
const VAULT_GITATTRIBUTES: &str = "\
# Written by `lern init`: text with LF on every device (docs/FORMAT.md, rule 10).
* text=auto eol=lf

*.pdf binary
*.png binary
*.jpg binary
*.jpeg binary
*.gif binary
*.webp binary
*.ico binary
*.zip binary
*.gz binary
*.woff binary
*.woff2 binary
*.ttf binary
*.otf binary
*.mp3 binary
*.mp4 binary
*.bundle binary

ideen.md merge=union
*-[0-9][0-9][0-9][0-9]-[0-9][0-9].jsonl merge=union
";
/// `ideen.md` is one file for all devices and new ideas land at its end, so two devices collide
/// there. With this rule Git keeps both sides and the sync goes on; every other conflict stays
/// a conflict. Lines from a parallel change of the same idea can end up doubled, reading takes
/// the first one (see `ideen::parse`).
const REGEL_IDEEN: &str = "ideen.md merge=union";
/// Logs (`<device>-<YYYY-MM>.jsonl`) only grow, so keeping both sides is right when two devices
/// share a name and append to the same file (a vault copied with `.lern/`). Not `*.jsonl`:
/// `quellen/<id>.text.jsonl` is rewritten, there a conflict must stay a conflict.
const REGEL_LOGS: &str = "*-[0-9][0-9][0-9][0-9]-[0-9][0-9].jsonl merge=union";
/// The line-ending rule of `VAULT_GITATTRIBUTES`.
const REGEL_ZEILENENDEN: &str = "* text=auto eol=lf";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VaultInfo.ts"))]
pub struct VaultInfo {
    pub id: Id,
    pub schema: u32,
    /// A generated test vault (`lern testvault`): the app shows a stripe and `wo_bin_ich` says so,
    /// so nobody takes it for the real one. Missing in real vaults, so older readers stay happy.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub test: bool,
}

#[derive(Debug, Clone)]
pub struct Vault {
    root: PathBuf,
    info: VaultInfo,
}

impl Vault {
    /// Creates the folder layout in `root`, or opens it if it already is a vault.
    pub fn init(root: &Path) -> Result<Self> {
        if root.join(INFO_FILE).exists() {
            let vault = Self::open(root)?;
            // Vaults from before `.gitattributes` get it here; one written by hand or by a sync
            // stays and only gains the rules it lacks.
            write_if_missing(&root.join(".gitattributes"), VAULT_GITATTRIBUTES)?;
            sichere_zeilenenden_regel(root)?;
            sichere_merge_regel(root)?;
            return Ok(vault);
        }
        for folder in FOLDERS {
            let dir = root.join(folder);
            std::fs::create_dir_all(&dir).map_err(io(&dir))?;
            // Git does not track empty folders; the layout should exist on every clone.
            let keep = dir.join(".gitkeep");
            if !keep.exists() {
                write_atomic(&keep, b"")?;
            }
        }
        write_if_missing(&root.join(".gitignore"), VAULT_GITIGNORE)?;
        write_if_missing(&root.join(".gitattributes"), VAULT_GITATTRIBUTES)?;
        let info = VaultInfo {
            id: Id::new(),
            schema: SCHEMA_VERSION,
            test: false,
        };
        write_json(&root.join(INFO_FILE), &info)?;
        Ok(Vault {
            root: root.to_path_buf(),
            info,
        })
    }

    pub fn open(root: &Path) -> Result<Self> {
        let path = root.join(INFO_FILE);
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(Error::NotAVault(root.to_path_buf()))
            }
            Err(e) => return Err(Error::Io { path, source: e }),
        };
        let info: VaultInfo = serde_json::from_str(&text)?;
        if info.schema > SCHEMA_VERSION {
            return Err(Error::SchemaTooNew {
                found: info.schema,
                supported: SCHEMA_VERSION,
            });
        }
        Ok(Vault {
            root: root.to_path_buf(),
            info,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn info(&self) -> &VaultInfo {
        &self.info
    }

    pub fn path(&self, folder: &str) -> PathBuf {
        self.root.join(folder)
    }

    /// Device name used in log file names. Stored in `.lern/`, which is not synced,
    /// because every machine needs its own name.
    pub fn device(&self) -> Result<Option<String>> {
        let path = self.root.join(LOCAL_DIR).join(DEVICE_FILE);
        match std::fs::read_to_string(&path) {
            Ok(s) => Ok(Some(s.trim().to_string()).filter(|s| !s.is_empty())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(Error::Io { path, source: e }),
        }
    }

    pub fn set_device(&self, name: &str) -> Result<()> {
        let valid = !name.is_empty()
            && name.len() <= 32
            && name
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
        if !valid {
            return Err(Error::InvalidDevice(name.to_string()));
        }
        let path = self.root.join(LOCAL_DIR).join(DEVICE_FILE);
        write_atomic(&path, format!("{name}\n").as_bytes())
    }

    /// All device names found in existing log files across the vault.
    pub fn devices(&self) -> Result<BTreeSet<String>> {
        let mut out = BTreeSet::new();
        for folder in LOG_FOLDERS {
            let dir = self.path(folder);
            let entries = match std::fs::read_dir(&dir) {
                Ok(e) => e,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => {
                    return Err(Error::Io {
                        path: dir,
                        source: e,
                    })
                }
            };
            for entry in entries.flatten() {
                if let Some(file_name) = entry.file_name().to_str() {
                    if let Some(device) = crate::log::device_from_log_filename(file_name) {
                        out.insert(device.to_string());
                    }
                }
            }
        }
        Ok(out)
    }

    /// Number of Markdown and event-log (`.jsonl`) files per top-level folder: `sitzungen/` and
    /// `journal/` hold only logs, so counting `.md` alone showed 0 there.
    pub fn stats(&self) -> Result<BTreeMap<String, usize>> {
        let mut out = BTreeMap::new();
        for folder in FOLDERS {
            out.insert((*folder).to_string(), count_markdown(&self.path(folder))?);
        }
        Ok(out)
    }
}

/// A line of `.gitattributes` with the spaces evened out.
fn wortlaut(zeile: &str) -> String {
    zeile.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Puts the line-ending rule on top of an existing `.gitattributes` that lacks it, such as the
/// one a sync leaves (see [`sichere_merge_regel`]). On top because the last matching line wins:
/// `*` at the end would override `*.png binary` and the file's own lines. Not part of a sync, it
/// would switch the vault's line endings.
fn sichere_zeilenenden_regel(root: &Path) -> Result<()> {
    let pfad = root.join(".gitattributes");
    let alt = std::fs::read_to_string(&pfad).map_err(io(&pfad))?;
    if alt.lines().any(|z| wortlaut(z) == REGEL_ZEILENENDEN) {
        return Ok(());
    }
    write_atomic(&pfad, format!("{REGEL_ZEILENENDEN}\n{alt}").as_bytes())
}

/// Makes sure `.gitattributes` in `root` has the merge rules for `ideen.md` and the logs.
/// Idempotent: an existing rule is left alone, other lines are never changed, a missing file
/// gets just these rules (a sync must not switch a vault's line endings). `true` if the file
/// changed.
pub fn sichere_merge_regel(root: &Path) -> Result<bool> {
    let pfad = root.join(".gitattributes");
    let alt = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(io(pfad)(e)),
    };
    let mut neu = alt.clone();
    for regel in [REGEL_IDEEN, REGEL_LOGS] {
        if alt.lines().any(|z| wortlaut(z) == regel) {
            continue;
        }
        if !neu.is_empty() && !neu.ends_with('\n') {
            neu.push('\n');
        }
        neu.push_str(regel);
        neu.push('\n');
    }
    if neu == alt {
        return Ok(false);
    }
    write_atomic(&pfad, neu.as_bytes())?;
    Ok(true)
}

fn count_markdown(dir: &Path) -> Result<usize> {
    let mut besucht = BTreeSet::new();
    if let Ok(k) = std::fs::canonicalize(dir) {
        besucht.insert(k);
    }
    count_markdown_in(dir, &mut besucht)
}

fn count_markdown_in(dir: &Path, besucht: &mut BTreeSet<PathBuf>) -> Result<usize> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(e) => {
            return Err(Error::Io {
                path: dir.to_path_buf(),
                source: e,
            })
        }
    };
    let mut n = 0;
    for entry in entries {
        let entry = match entry {
            Ok(e) => e,
            Err(e) if skippable(&e) => continue,
            Err(e) => return Err(io(dir)(e)),
        };
        let path = entry.path();
        let Ok(mut kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            // Links count like their target; a broken one is no file.
            let Ok(ziel) = std::fs::metadata(&path) else {
                continue;
            };
            kind = ziel.file_type();
        }
        if kind.is_dir() {
            if let Ok(k) = std::fs::canonicalize(&path) {
                if besucht.insert(k) {
                    n += match count_markdown_in(&path, besucht) {
                        // One locked subfolder must not hide the numbers of the whole vault.
                        Err(Error::Io { source, .. }) if skippable(&source) => 0,
                        r => r?,
                    };
                }
            }
        } else if path.extension().is_some_and(|x| x == "md" || x == "jsonl") {
            n += 1;
        }
    }
    Ok(n)
}

fn write_if_missing(path: &Path, text: &str) -> Result<()> {
    if path.exists() {
        return Ok(());
    }
    write_atomic(path, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_creates_layout_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let v1 = Vault::init(dir.path()).unwrap();
        for folder in FOLDERS {
            assert!(dir.path().join(folder).join(".gitkeep").exists());
        }
        let v2 = Vault::init(dir.path()).unwrap();
        assert_eq!(v1.info(), v2.info());
        assert_eq!(v2.info().schema, SCHEMA_VERSION);
    }

    #[test]
    fn open_rejects_non_vault_and_newer_schema() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(Vault::open(dir.path()), Err(Error::NotAVault(_))));
        let json = format!("{{\"id\":\"{}\",\"schema\":99}}", Id::new());
        std::fs::write(dir.path().join(INFO_FILE), json).unwrap();
        assert!(matches!(
            Vault::open(dir.path()),
            Err(Error::SchemaTooNew { found: 99, .. })
        ));
    }

    #[test]
    fn device_name_is_validated_and_local() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        assert_eq!(v.device().unwrap(), None);
        assert!(v.set_device("Mein PC").is_err());
        v.set_device("pc-windows").unwrap();
        assert_eq!(v.device().unwrap().as_deref(), Some("pc-windows"));
        let ignore = std::fs::read_to_string(dir.path().join(".gitignore")).unwrap();
        assert!(ignore.contains(".lern/"));
    }

    #[test]
    fn a_log_outside_the_listed_folders_fails_the_test_that_writes_it() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let ereignis = || {
            let mut e = crate::log::Event::new();
            e.insert("art".into(), "x".into());
            e
        };
        for ordner in [
            "sitzungen",
            "schreiben",
            "bretter/01M75B3740M9S346Q3D25VT4F5-b",
            ".lern/buehne",
        ] {
            crate::log::append(&v.path(ordner), "pc", ereignis()).unwrap();
        }
        let neu = std::panic::catch_unwind(|| {
            crate::log::append(&v.path("neuer-ordner"), "pc", ereignis()).unwrap();
        });
        assert!(neu.is_err(), "an unlisted log folder must not pass");
    }

    #[test]
    fn devices_finds_names_from_existing_log_files() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        assert!(v.devices().unwrap().is_empty());

        let sitzungen = v.path("sitzungen");
        std::fs::create_dir_all(&sitzungen).unwrap();
        std::fs::write(sitzungen.join("pc-2026-10.jsonl"), "{}\n").unwrap();
        std::fs::write(sitzungen.join("pc-2026-11.jsonl"), "{}\n").unwrap();
        std::fs::write(sitzungen.join("laptop-2026-11.jsonl"), "{}\n").unwrap();
        std::fs::write(sitzungen.join("not-a-log.jsonl"), "{}\n").unwrap();

        let reviews = v.path("reviews");
        std::fs::create_dir_all(&reviews).unwrap();
        std::fs::write(reviews.join("tablet-2026-11.jsonl"), "{}\n").unwrap();

        let mut expected = BTreeSet::new();
        expected.insert("pc".to_string());
        expected.insert("laptop".to_string());
        expected.insert("tablet".to_string());

        assert_eq!(v.devices().unwrap(), expected);
    }

    #[test]
    fn set_device_validates_name() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("mein-pc").unwrap();

        // Invalid name format is rejected
        assert!(matches!(
            v.set_device("Ungueltig!"),
            Err(Error::InvalidDevice(_))
        ));

        // Setting a different name succeeds
        v.set_device("anderes").unwrap();
        assert_eq!(v.device().unwrap().as_deref(), Some("anderes"));
    }

    #[test]
    fn init_writes_gitattributes_for_lf() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let text = std::fs::read_to_string(dir.path().join(".gitattributes")).unwrap();
        assert!(text.lines().any(|l| l == "* text=auto eol=lf"), "{text}");
        for typ in ["*.pdf", "*.png", "*.jpg", "*.zip"] {
            assert!(text.lines().any(|l| l == format!("{typ} binary")), "{text}");
        }
        // The file itself must follow the rule it sets.
        assert!(!text.contains('\r'));
    }

    #[test]
    fn init_adds_missing_gitattributes_to_an_existing_vault_but_keeps_own_ones() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let datei = dir.path().join(".gitattributes");
        std::fs::remove_file(&datei).unwrap();
        let wieder = Vault::init(dir.path()).unwrap();
        assert_eq!(wieder.info(), v.info());
        assert!(std::fs::read_to_string(&datei)
            .unwrap()
            .contains("* text=auto eol=lf"));

        std::fs::write(&datei, "*.md text eol=lf\n").unwrap();
        Vault::init(dir.path()).unwrap();
        assert_eq!(
            std::fs::read_to_string(&datei).unwrap(),
            format!("* text=auto eol=lf\n*.md text eol=lf\n{REGEL_IDEEN}\n{REGEL_LOGS}\n"),
            "own lines stay and keep winning, only the missing rules join them"
        );
    }

    #[test]
    fn init_adds_the_line_ending_rule_to_a_file_the_sync_wrote() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let datei = dir.path().join(".gitattributes");
        std::fs::remove_file(&datei).unwrap();
        sichere_merge_regel(dir.path()).unwrap();

        Vault::init(dir.path()).unwrap();
        let text = std::fs::read_to_string(&datei).unwrap();
        assert_eq!(
            text,
            format!("* text=auto eol=lf\n{REGEL_IDEEN}\n{REGEL_LOGS}\n")
        );

        // a second run finds it, also spaced differently
        let weit = format!("*   text=auto  eol=lf\nideen.md   merge=union\n{REGEL_LOGS}\n");
        std::fs::write(&datei, &weit).unwrap();
        Vault::init(dir.path()).unwrap();
        assert_eq!(std::fs::read_to_string(&datei).unwrap(), weit);
    }

    #[test]
    fn the_merge_rule_is_added_once() {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join(".gitattributes");
        assert!(sichere_merge_regel(dir.path()).unwrap());
        assert_eq!(
            std::fs::read_to_string(&datei).unwrap(),
            format!("{REGEL_IDEEN}\n{REGEL_LOGS}\n"),
            "a missing file gets the rules, no line-ending settings"
        );
        assert!(!sichere_merge_regel(dir.path()).unwrap());

        // a vault from before the rule for logs: only that one joins
        std::fs::write(&datei, "*.md text\nideen.md   merge=union").unwrap();
        assert!(sichere_merge_regel(dir.path()).unwrap());
        assert_eq!(
            std::fs::read_to_string(&datei).unwrap(),
            format!("*.md text\nideen.md   merge=union\n{REGEL_LOGS}\n")
        );
        assert!(!sichere_merge_regel(dir.path()).unwrap());
        std::fs::write(&datei, "*.md text").unwrap();
        assert!(sichere_merge_regel(dir.path()).unwrap());
        assert_eq!(
            std::fs::read_to_string(&datei).unwrap(),
            format!("*.md text\n{REGEL_IDEEN}\n{REGEL_LOGS}\n")
        );
        // a rule in a comment does not count
        std::fs::write(&datei, "# ideen.md merge=union\n").unwrap();
        assert!(sichere_merge_regel(dir.path()).unwrap());
        // a fresh vault has it from the start
        let neu = tempfile::tempdir().unwrap();
        Vault::init(neu.path()).unwrap();
        assert!(!sichere_merge_regel(neu.path()).unwrap());
    }

    #[test]
    fn git_stores_crlf_text_as_lf_and_leaves_binaries_alone() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let git = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .args(args)
                .current_dir(dir.path())
                .output()
                .expect("git runs");
            assert!(out.status.success(), "{args:?}: {out:?}");
            String::from_utf8(out.stdout).unwrap()
        };
        git(&["init", "-q"]);
        // A Windows editor saved this with CRLF; autocrlf=true is the Git for Windows default.
        std::fs::write(dir.path().join("notizen/n.md"), "a\r\nb\r\n").unwrap();
        std::fs::write(
            dir.path().join("applets/bild.png"),
            [0x89, b'P', b'N', b'G', b'\r', b'\n'],
        )
        .unwrap();
        git(&[
            "-c",
            "core.autocrlf=true",
            "add",
            "notizen/n.md",
            "applets/bild.png",
        ]);
        let eol = git(&["ls-files", "--eol", "notizen/n.md"]);
        assert!(eol.starts_with("i/lf"), "{eol}");
        assert!(eol.contains("attr/text=auto eol=lf"), "{eol}");
        let attr = git(&["check-attr", "binary", "--", "applets/bild.png"]);
        assert!(attr.trim_end().ends_with("binary: set"), "{attr}");
    }

    #[test]
    fn stats_count_markdown_recursively() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        std::fs::create_dir_all(dir.path().join("faecher/x/themen")).unwrap();
        std::fs::write(dir.path().join("faecher/x/fach.md"), "").unwrap();
        std::fs::write(dir.path().join("faecher/x/themen/t.md"), "").unwrap();
        std::fs::write(dir.path().join("notizen/n.md"), "").unwrap();
        let stats = v.stats().unwrap();
        assert_eq!(stats["faecher"], 2);
        assert_eq!(stats["notizen"], 1);
        assert_eq!(stats["knoten"], 0);
    }

    #[test]
    fn stats_count_the_log_files_of_sitzungen_and_journal() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        std::fs::write(dir.path().join("sitzungen/pc-2026-12.jsonl"), "{}\n").unwrap();
        std::fs::write(dir.path().join("journal/pc-2026-12.jsonl"), "{}\n").unwrap();
        std::fs::write(dir.path().join("journal/pc-2026-11.jsonl"), "{}\n").unwrap();
        let stats = v.stats().unwrap();
        assert_eq!(stats["sitzungen"], 1);
        assert_eq!(stats["journal"], 2);
    }

    #[cfg(unix)]
    #[test]
    fn stats_skip_symlink_cycles() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let notizen = dir.path().join("notizen");
        std::fs::write(notizen.join("a.md"), "").unwrap();
        std::os::unix::fs::symlink(&notizen, notizen.join("loop")).unwrap();
        let stats = v.stats().unwrap();
        assert_eq!(stats["notizen"], 1);
    }

    #[test]
    fn stats_and_devices_of_a_vault_without_folders_are_empty() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        for folder in FOLDERS {
            std::fs::remove_dir_all(dir.path().join(folder)).unwrap();
        }
        assert!(v.stats().unwrap().values().all(|n| *n == 0));
        assert!(v.devices().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn stats_skip_broken_links_and_locked_subfolders() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let notizen = dir.path().join("notizen");
        std::fs::write(notizen.join("a.md"), "").unwrap();
        symlink(notizen.join("a.md"), notizen.join("link.md")).unwrap();
        symlink(notizen.join("fehlt.md"), notizen.join("kaputt.md")).unwrap();
        let locked = notizen.join("gesperrt");
        std::fs::create_dir(&locked).unwrap();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        let stats = v.stats();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            stats.unwrap()["notizen"],
            2,
            "the file and the working link"
        );
    }
}
