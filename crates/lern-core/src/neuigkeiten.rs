//! Which entries of "Was ist neu" the learner has ticked off.
//!
//! The texts ship with the app, the ticks belong to the learner. So they sit in the vault, in
//! their own file `neuigkeiten.json` (docs/format/neuigkeiten.md): an update of the app does not
//! touch them, not even one that removes the app's local data, and every device sees the same
//! list. Rules as for `lernzeit.json`: a broken file only means "nothing ticked yet", and it
//! never gets in the way of opening the vault.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::atomic::{read_json_object, write_json};
use crate::error::{Error, Result};
use crate::Vault;

const DATEI: &str = "neuigkeiten.json";
/// Key in `neuigkeiten.json`.
const FELD: &str = "abgehakt";
/// Longest entry id, in characters.
pub const ID_MAX: usize = 80;

/// The release entries shared with the app (`app/src/neu/neuigkeiten.json`).
const TEXTE: &str = include_str!("../../../app/src/neu/neuigkeiten.json");
/// Full release notes per version (`docs/RELEASES.md`), including fixes and background points.
const RELEASES_MD: &str = include_str!("../../../docs/RELEASES.md");

/// One entry of "Was ist neu", matching `app/src/neu/neuigkeiten.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Neuigkeit {
    pub id: String,
    pub titel: String,
    pub satz: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ziel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub probier: Option<String>,
}

fn semver(v: &str) -> Option<(u64, u64, u64)> {
    let mut teile = v.split('.');
    let major = teile.next()?.parse().ok()?;
    let minor = teile.next()?.parse().ok()?;
    let patch = teile.next()?.parse().ok()?;
    teile.next().is_none().then_some((major, minor, patch))
}

fn normalisiere_version(v: &str) -> &str {
    let v = v.trim();
    v.strip_prefix('v')
        .or_else(|| v.strip_prefix('V'))
        .unwrap_or(v)
}

fn katalog() -> &'static BTreeMap<String, Vec<Neuigkeit>> {
    static KATALOG: OnceLock<BTreeMap<String, Vec<Neuigkeit>>> = OnceLock::new();
    KATALOG.get_or_init(|| serde_json::from_str(TEXTE).expect("bundled neuigkeiten.json is valid"))
}

/// All versions with release entries, newest first (same order as `app/src/neu/logik.ts`).
pub fn versionen() -> Vec<String> {
    let mut alle: Vec<String> = katalog()
        .iter()
        .filter(|(v, e)| !e.is_empty() && semver(v).is_some())
        .map(|(v, _)| v.clone())
        .collect();
    alle.sort_by_key(|a| std::cmp::Reverse(semver(a)));
    alle
}

/// The newest version bundled in this build.
pub fn aktuell() -> &'static str {
    static AKTUELL: OnceLock<String> = OnceLock::new();
    AKTUELL
        .get_or_init(|| versionen().into_iter().next().unwrap_or_default())
        .as_str()
}

/// The entries of "Was ist neu" for `version` (with or without leading `v`).
pub fn eintraege(version: &str) -> Option<Vec<Neuigkeit>> {
    katalog().get(normalisiere_version(version)).cloned()
}

/// The section for `version` from `docs/RELEASES.md` (`## v<version> ...` up to the next `## `).
pub fn release_text(version: &str) -> Option<String> {
    let v = normalisiere_version(version);
    if v.is_empty() {
        return None;
    }
    let kopf = format!("## v{v}");
    let mut start = None;
    let mut zeilen = Vec::new();
    for zeile in RELEASES_MD.lines() {
        if let Some(rest) = zeile.strip_prefix(&kopf) {
            if rest.is_empty() || rest.starts_with(' ') || rest.starts_with('(') {
                start = Some(());
                zeilen.push(zeile);
                continue;
            }
        }
        if start.is_some() {
            if zeile.starts_with("## ") {
                break;
            }
            zeilen.push(zeile);
        }
    }
    let text = zeilen.join("\n").trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// The object in `neuigkeiten.json`; missing or unreadable (e.g. conflict markers) is empty.
fn inhalt(vault: &Vault) -> BTreeMap<String, Value> {
    read_json_object(&vault.root().join(DATEI))
}

fn ids(info: &BTreeMap<String, Value>) -> BTreeSet<String> {
    info.get(FELD)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|id| gueltig(id))
        .map(str::to_string)
        .collect()
}

fn gueltig(id: &str) -> bool {
    !id.trim().is_empty() && id.chars().count() <= ID_MAX && !id.chars().any(char::is_control)
}

/// The ids ticked off so far. Ids the running app does not know stay in here: they may belong
/// to a newer version on another device.
pub fn abgehakt(vault: &Vault) -> BTreeSet<String> {
    ids(&inhalt(vault))
}

/// Ticks off `id` and returns all ticked ids. Other keys of a readable file stay; an unreadable
/// file is replaced. Ticking twice writes nothing, so it leaves no change for the next sync.
pub fn hake_ab(vault: &Vault, id: &str) -> Result<BTreeSet<String>> {
    if !gueltig(id) {
        return Err(Error::Rejected(format!("invalid entry id {id:?}")));
    }
    let mut info = inhalt(vault);
    let mut alle = ids(&info);
    if !alle.insert(id.to_string()) {
        return Ok(alle);
    }
    info.insert(
        FELD.to_string(),
        alle.iter().cloned().map(Value::String).collect(),
    );
    // BTreeMap: sorted keys (FORMAT.md, rule 8), whatever features serde_json has elsewhere.
    write_json(&vault.root().join(DATEI), &info)?;
    Ok(alle)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn liste(ids: &[&str]) -> BTreeSet<String> {
        ids.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn ticks_stay_in_the_vault_sorted_and_without_doubles() {
        let (dir, v) = vault();
        assert!(abgehakt(&v).is_empty());
        assert!(!dir.path().join(DATEI).exists());

        assert_eq!(hake_ab(&v, "tutor").unwrap(), liste(&["tutor"]));
        assert_eq!(hake_ab(&v, "gehirn").unwrap(), liste(&["gehirn", "tutor"]));
        let text = std::fs::read_to_string(dir.path().join(DATEI)).unwrap();
        assert_eq!(
            text,
            "{\n  \"abgehakt\": [\n    \"gehirn\",\n    \"tutor\"\n  ]\n}\n"
        );

        assert_eq!(hake_ab(&v, "tutor").unwrap().len(), 2);
        // What an update of the app sees: only the vault on disk.
        let wieder = Vault::open(dir.path()).unwrap();
        assert_eq!(abgehakt(&wieder), liste(&["gehirn", "tutor"]));
    }

    #[test]
    fn ticking_again_leaves_the_file_alone() {
        let (dir, v) = vault();
        hake_ab(&v, "tutor").unwrap();
        // Spaces only a rewrite would remove show whether it was written again.
        let von_hand = "{ \"abgehakt\": [\"tutor\"] }\n";
        std::fs::write(dir.path().join(DATEI), von_hand).unwrap();
        hake_ab(&v, "tutor").unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.path().join(DATEI)).unwrap(),
            von_hand
        );
    }

    #[test]
    fn unknown_keys_and_ids_of_other_versions_survive() {
        let (dir, v) = vault();
        std::fs::write(
            dir.path().join(DATEI),
            "{\"abgehakt\": [\"aus-0.9\"], \"zukunft\": 1}",
        )
        .unwrap();
        assert_eq!(hake_ab(&v, "tutor").unwrap(), liste(&["aus-0.9", "tutor"]));
        let text = std::fs::read_to_string(dir.path().join(DATEI)).unwrap();
        let wert: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(wert["zukunft"], 1);
    }

    #[test]
    fn a_broken_file_counts_as_nothing_ticked_and_is_replaced() {
        let (dir, v) = vault();
        for kaputt in [
            "<<<<<<< HEAD\n{\"abgehakt\": [\"a\"]}\n=======\n{}\n>>>>>>> origin/main\n",
            "[1]",
            "",
            "{\"abgehakt\": \"tutor\"}",
        ] {
            std::fs::write(dir.path().join(DATEI), kaputt).unwrap();
            assert!(abgehakt(&v).is_empty(), "{kaputt}");
        }
        assert_eq!(hake_ab(&v, "tutor").unwrap(), liste(&["tutor"]));
        assert_eq!(abgehakt(&v), liste(&["tutor"]));
    }

    #[test]
    fn entries_of_the_wrong_kind_are_skipped() {
        let (dir, v) = vault();
        std::fs::write(
            dir.path().join(DATEI),
            "{\"abgehakt\": [\"tutor\", 3, null, \"\", \"  \"]}",
        )
        .unwrap();
        assert_eq!(abgehakt(&v), liste(&["tutor"]));
    }

    #[test]
    fn rejects_ids_that_cannot_be_an_entry() {
        let (dir, v) = vault();
        let zu_lang = "x".repeat(ID_MAX + 1);
        for falsch in ["", "   ", "a\nb", zu_lang.as_str()] {
            assert!(hake_ab(&v, falsch).is_err(), "{falsch:?}");
        }
        assert!(!dir.path().join(DATEI).exists());
        assert!(hake_ab(&v, &"x".repeat(ID_MAX)).is_ok());
    }

    #[test]
    fn bundled_novelties_match_package_version_and_release_notes() {
        let pkg: Value = serde_json::from_str(include_str!("../../../app/package.json")).unwrap();
        let pkg_ver = pkg["version"].as_str().unwrap();
        assert_eq!(aktuell(), pkg_ver);
        let alle = versionen();
        assert_eq!(alle.first().map(String::as_str), Some(pkg_ver));
        assert!(alle.iter().any(|v| v == "0.2.0"));

        let e1 = eintraege(pkg_ver).expect("current version has entries");
        assert!(!e1.is_empty());
        assert_eq!(eintraege(&format!("v{pkg_ver}")), Some(e1));
        assert_eq!(eintraege("99.99.99"), None);

        let text = release_text("0.8.11").expect("0.8.11 in RELEASES.md");
        assert!(text.contains("## v0.8.11"));
        assert!(text.contains("Tafel als eigener Reiter"));
        assert!(!text.contains("## v0.8.10"));
        assert_eq!(release_text("v0.8.11").as_deref(), Some(text.as_str()));
        assert_eq!(release_text("99.99.99"), None);
    }
}
