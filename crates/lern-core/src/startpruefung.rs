//! The check at the first start of a new app version (S2), and what the app remembers for it.
//!
//! An update must not leave the user with a vault that no longer opens or suddenly shows errors.
//! So the app keeps a small file in its data folder ([`UpdateStand`]): which version ran last,
//! the version before it (for "Vorige Version wiederherstellen") and the errors `lern pruefe`
//! found at the last start. At the first start of a new version the vault is opened and checked
//! again; errors that were not there before, or a vault that does not open, become a
//! [`UpdateBefund`] that the app shows until the problem is gone or the user dismisses it.
//!
//! The clock and the app version come from the caller, the core never reads them itself.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use crate::atomic::write_json;
use crate::error::{io, Result};
use crate::lektion::{self, Befund, Schwere};
use crate::{gehirn, objekte, tafeln, vorlesung, Id, Vault};

/// What the app remembers between starts. Unknown or broken content counts as empty, so a
/// damaged file can never block the start.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateStand {
    /// The version that started last.
    #[serde(default)]
    pub version: Option<String>,
    /// The schema version of the app that started last.
    #[serde(default)]
    pub schema: Option<u32>,
    /// The version that ran before the current one.
    #[serde(default)]
    pub vorige: Option<VorigeVersion>,
    /// The vault checked last, so the check also works when the app cannot open it.
    #[serde(default)]
    pub vault: Option<VaultOrt>,
    /// Errors of the last check without a finding: the baseline for "new" errors.
    #[serde(default)]
    pub basis: Option<BTreeSet<String>>,
    /// An open finding after an update; shown until it is gone or dismissed.
    #[serde(default)]
    pub befund: Option<UpdateBefund>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorigeVersion.ts"))]
pub struct VorigeVersion {
    /// Version without `v`, as the app reported it.
    pub version: String,
    /// First start of the version after it (local time with offset, ISO).
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub bis: DateTime<FixedOffset>,
    /// Schema version that this version ran with (defaults to 1 if unknown).
    #[serde(default)]
    pub schema: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultOrt {
    pub pfad: String,
    /// Folder of this vault's automatic backups, known once the vault opened.
    pub backups: Option<String>,
}

/// What went wrong at the first start of a new version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "UpdateBefund.ts"))]
pub struct UpdateBefund {
    /// The version that showed the problem.
    pub version: String,
    /// The vault did not open (or could not be checked); the reason.
    pub vault_fehler: Option<String>,
    /// Errors of `lern pruefe` that the version before did not have, as `datei: text`.
    pub neue_fehler: Vec<String>,
}

/// Result of checking the vault at this start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pruefung {
    /// No vault known yet (first start); nothing to check.
    KeinVault,
    /// The vault did not open or could not be checked.
    NichtLesbar(String),
    /// The vault opened; its errors as `datei: text`.
    Fehler(BTreeSet<String>),
}

/// What the app shows after the start.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "StartBericht.ts"))]
pub struct StartBericht {
    pub version: String,
    /// Schema version of the currently running app.
    pub schema: u32,
    /// This is the first start of this version after another one.
    pub neue_version: bool,
    pub vorige: Option<VorigeVersion>,
    pub befund: Option<UpdateBefund>,
    /// True when the previous version ran under a different schema version than this one.
    pub schema_sprung: bool,
}

impl UpdateStand {
    /// Reads the file; a missing or unreadable one is an empty state.
    pub fn lade(datei: &Path) -> Self {
        std::fs::read_to_string(datei)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn speichere(&self, datei: &Path) -> Result<()> {
        write_json(datei, self)
    }

    /// Dismisses the open finding. The next start takes the errors then present as the baseline.
    pub fn quittiere(&mut self) {
        self.befund = None;
    }
}

/// Records this start of `version` and judges `pruefung` (the check of the vault just now).
///
/// After an update, or while a finding is open, the errors are compared with the baseline of
/// the last good start: new errors or a vault that does not open make (or keep) a finding; a
/// clean result clears it. Otherwise the result simply becomes the new baseline, so errors
/// that come from editing content between two versions do not count as "new".
pub fn nach_start(
    stand: UpdateStand,
    version: &str,
    pruefung: Pruefung,
    jetzt: DateTime<FixedOffset>,
) -> (UpdateStand, StartBericht) {
    nach_start_mit_schema(stand, version, crate::SCHEMA_VERSION, pruefung, jetzt)
}

/// Like [`nach_start`], with the current schema version passed in (for tests).
pub fn nach_start_mit_schema(
    mut stand: UpdateStand,
    version: &str,
    schema: u32,
    pruefung: Pruefung,
    jetzt: DateTime<FixedOffset>,
) -> (UpdateStand, StartBericht) {
    // Old update-stand.json files without a schema field originate from schema 1.
    let alt_schema = stand.schema.unwrap_or(1);
    let neue_version = match stand.version.as_deref() {
        Some(alt) if alt != version => {
            stand.vorige = Some(VorigeVersion {
                version: alt.to_string(),
                bis: jetzt,
                schema: Some(alt_schema),
            });
            true
        }
        // None: first start that keeps this file; there is no version to compare with.
        _ => false,
    };
    stand.version = Some(version.to_string());
    stand.schema = Some(schema);
    let schema_sprung = stand
        .vorige
        .as_ref()
        .and_then(|v| v.schema)
        .is_some_and(|s| s != schema);
    let vergleichen = neue_version || stand.befund.is_some();
    let befund = |vault_fehler, neue_fehler| UpdateBefund {
        version: version.to_string(),
        vault_fehler,
        neue_fehler,
    };
    match pruefung {
        Pruefung::KeinVault => {}
        // Outside an update a vault that does not open is the app's ordinary start problem.
        Pruefung::NichtLesbar(grund) => {
            if vergleichen {
                stand.befund = Some(befund(Some(grund), Vec::new()));
            }
        }
        Pruefung::Fehler(fehler) => {
            let neu: Vec<String> = match &stand.basis {
                Some(basis) if vergleichen => fehler.difference(basis).cloned().collect(),
                _ => Vec::new(),
            };
            if neu.is_empty() {
                stand.befund = None;
                stand.basis = Some(fehler);
            } else {
                stand.befund = Some(befund(None, neu));
            }
        }
    }
    let bericht = StartBericht {
        version: version.to_string(),
        schema,
        neue_version,
        vorige: stand.vorige.clone(),
        befund: stand.befund.clone(),
        schema_sprung,
    };
    (stand, bericht)
}

/// Returns the cached [`StartBericht`] without reading the vault when `version` already ran
/// without an open finding. In that case [`nach_start`] can never produce a finding — it only
/// refreshes the baseline, which the caller can defer to a background task.
pub fn schneller_bericht(stand: &UpdateStand, version: &str) -> Option<StartBericht> {
    schneller_bericht_mit_schema(stand, version, crate::SCHEMA_VERSION)
}

/// Like [`schneller_bericht`], with the current schema version passed in (for tests).
pub fn schneller_bericht_mit_schema(
    stand: &UpdateStand,
    version: &str,
    schema: u32,
) -> Option<StartBericht> {
    if stand.version.as_deref() != Some(version) || stand.befund.is_some() {
        return None;
    }
    let schema_sprung = stand
        .vorige
        .as_ref()
        .and_then(|v| v.schema)
        .is_some_and(|s| s != schema);
    Some(StartBericht {
        version: version.to_string(),
        schema,
        neue_version: false,
        vorige: stand.vorige.clone(),
        befund: None,
        schema_sprung,
    })
}

/// Starts of one version that may end without "Start ok" before the app goes back by itself.
pub const VERSUCHE_BIS_RUECKFALL: u32 = 2;

/// `start-marke.json` beside [`UpdateStand`]: the shell counts each start at the beginning of
/// its setup, the UI resets the count after its first paint. A version that never gets there
/// (crash after the count, a blank window) piles up starts and is replaced by the one before.
/// A crash before the count (plugin start) and an error after the first paint are not seen.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StartMarke {
    /// The version whose starts are counted.
    #[serde(default)]
    pub version: Option<String>,
    /// Starts of `version` since its last "Start ok".
    #[serde(default)]
    pub versuche: u32,
    /// The last automatic way back, until the UI has told the user about it.
    #[serde(default)]
    pub rueckfall: Option<Rueckfall>,
}

/// An automatic way back: `von` did not start, so `nach` was installed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Rueckfall.ts"))]
pub struct Rueckfall {
    pub von: String,
    pub nach: String,
}

impl StartMarke {
    /// Like [`UpdateStand::lade`]: a missing or broken file is an empty marker.
    pub fn lade(datei: &Path) -> Self {
        std::fs::read_to_string(datei)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn speichere(&self, datei: &Path) -> Result<()> {
        write_json(datei, self)
    }

    /// Counts this start of `version`. Returns the version to go back to when `version` already
    /// failed [`VERSUCHE_BIS_RUECKFALL`] times in a row, or right away when `erzwingen` (start
    /// parameter). Only an older `vorige` qualifies: going back must never bounce between two
    /// versions that both fail.
    pub fn beim_start(
        &mut self,
        version: &str,
        vorige: Option<&str>,
        erzwingen: bool,
    ) -> Option<String> {
        // Tauri restarts with the same arguments (`process::restart`, NSIS `/ARGS`), so the
        // version just gone back to sees the start parameter again; it must not go on back.
        let erzwingen = erzwingen && !self.rueckfall.as_ref().is_some_and(|r| r.nach == version);
        // A version installed again after it was replaced counts afresh: the version it was
        // replaced with may not know this file and left the old count behind.
        let wieder = self.rueckfall.as_ref().is_some_and(|r| r.von == version);
        if wieder {
            self.rueckfall = None;
        }
        if self.version.as_deref() == Some(version) && !wieder {
            self.versuche += 1;
        } else {
            self.version = Some(version.to_string());
            self.versuche = 1;
        }
        let ziel = vorige.filter(|v| ist_aelter(v, version))?;
        if !erzwingen && self.versuche <= VERSUCHE_BIS_RUECKFALL {
            return None;
        }
        self.rueckfall = Some(Rueckfall {
            von: version.to_string(),
            nach: ziel.to_string(),
        });
        Some(ziel.to_string())
    }

    /// The UI drew its first frame: this version starts. Returns the way back to show, but
    /// never in the version it went back from: there it did not happen.
    pub fn start_ok(&mut self, version: &str) -> Option<Rueckfall> {
        self.versuche = 0;
        self.rueckfall.clone().filter(|r| r.von != version)
    }
}

/// The version that ran before `version`. `UpdateStand` is written by the UI, so after a
/// version whose window never came up its `version` is still the one before.
pub fn vorige_version<'a>(stand: &'a UpdateStand, version: &str) -> Option<&'a str> {
    match stand.version.as_deref() {
        Some(v) if v != version => Some(v),
        _ => stand.vorige.as_ref().map(|v| v.version.as_str()),
    }
}

/// `a < b` for plain `x.y.z` versions; anything else is not older.
fn ist_aelter(a: &str, b: &str) -> bool {
    let teile = |s: &str| -> Option<Vec<u64>> {
        s.trim()
            .trim_start_matches('v')
            .split('.')
            .map(|t| t.parse().ok())
            .collect()
    };
    matches!((teile(a), teile(b)), (Some(a), Some(b)) if a < b)
}

/// The errors `lern pruefe <vault>` reports, as `datei: text` with the path relative to the
/// vault and without line numbers, so the same error stays the same entry when lines move.
/// Warnings do not count.
pub fn fehler_im_vault(vault: &Vault) -> Result<BTreeSet<String>> {
    let root = vault.root();
    let schluessel = |datei: &Path, b: &Befund| -> Option<String> {
        if b.schwere != Schwere::Fehler {
            return None;
        }
        let rel = datei.strip_prefix(root).unwrap_or(datei);
        let rel: Vec<_> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect();
        Some(format!("{}: {}", rel.join("/"), b.text))
    };
    let mut out = BTreeSet::new();
    let mut ids: BTreeMap<Id, PathBuf> = BTreeMap::new();
    for datei in lektionsdateien(root)? {
        let mut befunde = lektion::pruefe_lektion(Some(vault), &datei);
        let id = objekte::lies_gepuffert(&datei)
            .ok()
            .and_then(|doc| doc.id());
        if let Some(id) = id {
            match ids.get(&id) {
                Some(erste) => {
                    let erste = erste.strip_prefix(root).unwrap_or(erste);
                    befunde.push(Befund::fehler(
                        None,
                        format!(
                            "Lektions-ID {id} gibt es schon in {}",
                            erste.to_string_lossy().replace('\\', "/")
                        ),
                    ));
                }
                None => {
                    ids.insert(id, datei.clone());
                }
            }
        }
        out.extend(befunde.iter().filter_map(|b| schluessel(&datei, b)));
    }
    let knoten = gehirn::pruefe_knoten(vault)?;
    out.extend(
        knoten
            .befunde
            .iter()
            .filter_map(|k| schluessel(&k.datei, &k.befund)),
    );
    let (_, tafel_befunde) = tafeln::pruefe(vault)?;
    out.extend(
        tafel_befunde
            .iter()
            .filter_map(|(datei, b)| schluessel(datei, b)),
    );
    let (_, vorlesung_befunde) = vorlesung::pruefe(vault)?;
    out.extend(
        vorlesung_befunde
            .iter()
            .filter_map(|(datei, b)| schluessel(datei, b)),
    );
    Ok(out)
}

/// The vault opened at `pfad` and checked, as [`nach_start`] wants it.
pub fn pruefe_vault(pfad: &Path) -> Pruefung {
    match Vault::open(pfad).and_then(|v| fehler_im_vault(&v)) {
        Ok(fehler) => Pruefung::Fehler(fehler),
        Err(e) => Pruefung::NichtLesbar(e.to_string()),
    }
}

/// Folders that never hold vault content.
const NICHT_DURCHSUCHEN: &[&str] = &["node_modules", "target"];

/// Lessons below `dir`, sorted: every `.md` in a `lektionen` folder, whatever its frontmatter
/// says (a typo in `typ` must not hide a lesson from the check), and elsewhere every `.md` with
/// `typ: lektion`. Hidden folders (`.git`, `.lern`) are skipped. Shared with `lern pruefe`.
pub fn lektionsdateien(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    lektionen_in(dir, &mut out)?;
    out.sort();
    Ok(out)
}

fn lektionen_in(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    let im_lektionen_ordner = dir.file_name().is_some_and(|d| d == "lektionen");
    for entry in std::fs::read_dir(dir).map_err(io(dir))? {
        let entry = entry.map_err(io(dir))?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        // `file_type` does not follow symlinks, so a link cannot send us in circles.
        let art = entry.file_type().map_err(io(dir))?;
        if art.is_dir() {
            if !name.starts_with('.') && !NICHT_DURCHSUCHEN.contains(&name.as_str()) {
                lektionen_in(&path, out)?;
            }
            continue;
        }
        if !name.ends_with(".md") {
            continue;
        }
        let ist_lektion = im_lektionen_ordner
            || objekte::lies_gepuffert(&path)
                .ok()
                .is_some_and(|doc| doc.get_str("typ") == Some("lektion"));
        if ist_lektion {
            out.push(path);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn marke_nach(starts: &[&str], vorige: Option<&str>) -> (StartMarke, Option<String>) {
        let mut m = StartMarke::default();
        let mut ziel = None;
        for v in starts {
            ziel = m.beim_start(v, vorige, false);
        }
        (m, ziel)
    }

    #[test]
    fn two_starts_without_ok_go_back_on_the_third() {
        let (m, ziel) = marke_nach(&["0.8.16", "0.8.16"], Some("0.8.15"));
        assert_eq!(ziel, None);
        assert_eq!(m.rueckfall, None);
        let (m, ziel) = marke_nach(&["0.8.16", "0.8.16", "0.8.16"], Some("0.8.15"));
        assert_eq!(ziel.as_deref(), Some("0.8.15"));
        assert_eq!(
            m.rueckfall,
            Some(Rueckfall {
                von: "0.8.16".into(),
                nach: "0.8.15".into()
            })
        );
    }

    #[test]
    fn forced_way_back_is_not_repeated_after_the_restart() {
        let mut m = StartMarke::default();
        assert_eq!(
            m.beim_start("0.8.17", Some("0.8.16"), true).as_deref(),
            Some("0.8.16")
        );
        // The restart into 0.8.16 passes `--vorige-version` again.
        assert_eq!(m.beim_start("0.8.16", Some("0.8.15"), true), None);
        assert_eq!(
            m.rueckfall,
            Some(Rueckfall {
                von: "0.8.17".into(),
                nach: "0.8.16".into()
            })
        );
        // Once the hint is gone, the parameter works again.
        m.rueckfall = None;
        assert_eq!(
            m.beim_start("0.8.16", Some("0.8.15"), true).as_deref(),
            Some("0.8.15")
        );
    }

    #[test]
    fn start_ok_resets_the_count() {
        let mut m = StartMarke::default();
        for _ in 0..5 {
            assert_eq!(m.beim_start("0.8.16", Some("0.8.15"), false), None);
            assert_eq!(m.start_ok("0.8.16"), None);
        }
        assert_eq!(m.rueckfall, None);
    }

    #[test]
    fn never_goes_back_to_the_same_or_a_newer_version() {
        let starts = ["0.8.16"; 3];
        assert_eq!(marke_nach(&starts, Some("0.8.16")).1, None);
        assert_eq!(marke_nach(&starts, Some("0.8.17")).1, None);
        assert_eq!(marke_nach(&starts, Some("0.10.0")).1, None);
        assert_eq!(marke_nach(&starts, None).1, None);
        assert_eq!(marke_nach(&starts, Some("kaputt")).1, None);
        assert_eq!(
            marke_nach(&starts, Some("0.8.9")).1.as_deref(),
            Some("0.8.9")
        );
    }

    #[test]
    fn a_new_version_starts_counting_from_one_and_keeps_the_note() {
        let (mut m, _) = marke_nach(&["0.8.16"; 3], Some("0.8.15"));
        assert_eq!(m.beim_start("0.8.15", Some("0.8.14"), false), None);
        assert_eq!(m.versuche, 1);
        assert_eq!(m.rueckfall.as_ref().map(|r| r.von.as_str()), Some("0.8.16"));
    }

    #[test]
    fn a_version_installed_again_after_going_back_counts_afresh() {
        // 0.8.15 did not know the marker and left `0.8.16, 3` behind.
        let (mut m, _) = marke_nach(&["0.8.16"; 3], Some("0.8.15"));
        assert_eq!(m.beim_start("0.8.16", Some("0.8.15"), false), None);
        assert_eq!(m.versuche, 1);
        assert_eq!(m.rueckfall, None);
    }

    #[test]
    fn the_way_back_is_shown_only_outside_the_version_it_left() {
        let (mut m, _) = marke_nach(&["0.8.16"; 3], Some("0.8.15"));
        // The third start drew after all, before the way back was done.
        assert_eq!(m.start_ok("0.8.16"), None);
        assert_eq!(m.start_ok("0.8.15").map(|r| r.nach), Some("0.8.15".into()));
    }

    #[test]
    fn the_start_parameter_goes_back_at_once() {
        let mut m = StartMarke::default();
        assert_eq!(
            m.beim_start("0.8.16", Some("0.8.15"), true).as_deref(),
            Some("0.8.15")
        );
    }

    #[test]
    fn marker_survives_a_round_trip_and_a_broken_file() {
        let dir = tempfile::tempdir().unwrap();
        let datei = dir.path().join("start-marke.json");
        let (m, _) = marke_nach(&["0.8.16"; 3], Some("0.8.15"));
        m.speichere(&datei).unwrap();
        assert_eq!(StartMarke::lade(&datei), m);
        fs::write(&datei, "{kaputt").unwrap();
        assert_eq!(StartMarke::lade(&datei), StartMarke::default());
    }

    #[test]
    fn previous_version_is_the_last_one_the_ui_saw() {
        let jetzt = DateTime::parse_from_rfc3339("2026-12-04T10:00:00+01:00").unwrap();
        let mut stand = UpdateStand {
            version: Some("0.8.15".into()),
            ..Default::default()
        };
        // The window of 0.8.16 never came up: the UI never recorded it.
        assert_eq!(vorige_version(&stand, "0.8.16"), Some("0.8.15"));
        stand.version = Some("0.8.16".into());
        assert_eq!(vorige_version(&stand, "0.8.16"), None);
        stand.vorige = Some(VorigeVersion {
            version: "0.8.15".into(),
            bis: jetzt,
            schema: None,
        });
        assert_eq!(vorige_version(&stand, "0.8.16"), Some("0.8.15"));
    }

    fn zeit(tag: u32) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&format!("2026-11-{tag:02}T08:00:00+01:00")).unwrap()
    }

    fn fehler(liste: &[&str]) -> Pruefung {
        Pruefung::Fehler(liste.iter().map(|s| s.to_string()).collect())
    }

    #[test]
    fn first_start_records_the_version_and_the_baseline() {
        let (stand, b) = nach_start(
            UpdateStand::default(),
            "0.4.0",
            fehler(&["a: alt"]),
            zeit(1),
        );
        assert!(!b.neue_version);
        assert_eq!(b.vorige, None);
        assert_eq!(b.befund, None);
        assert_eq!(stand.version.as_deref(), Some("0.4.0"));
        assert_eq!(stand.basis.unwrap().len(), 1);
    }

    #[test]
    fn same_version_refreshes_the_baseline_without_a_finding() {
        let (stand, _) = nach_start(UpdateStand::default(), "0.4.0", fehler(&[]), zeit(1));
        // content edited between two starts: not the app's fault
        let (stand, b) = nach_start(stand, "0.4.0", fehler(&["a: neu"]), zeit(2));
        assert_eq!(b.befund, None);
        assert!(!b.neue_version);
        assert!(stand.basis.unwrap().contains("a: neu"));
    }

    #[test]
    fn an_update_without_new_errors_remembers_the_previous_version() {
        let (stand, _) = nach_start(
            UpdateStand::default(),
            "0.4.0",
            fehler(&["a: alt"]),
            zeit(1),
        );
        let (stand, b) = nach_start(stand, "0.5.0", fehler(&["a: alt"]), zeit(2));
        assert!(b.neue_version);
        assert_eq!(b.befund, None);
        assert_eq!(
            b.vorige,
            Some(VorigeVersion {
                version: "0.4.0".into(),
                bis: zeit(2),
                schema: Some(crate::SCHEMA_VERSION),
            })
        );
        // later starts keep the previous version and are no update any more
        let (_, b) = nach_start(stand, "0.5.0", fehler(&["a: alt"]), zeit(3));
        assert!(!b.neue_version);
        assert_eq!(b.vorige.unwrap().version, "0.4.0");
    }

    #[test]
    fn new_errors_after_an_update_stay_until_fixed_or_dismissed() {
        let (stand, _) = nach_start(
            UpdateStand::default(),
            "0.4.0",
            fehler(&["a: alt"]),
            zeit(1),
        );
        let (stand, b) = nach_start(stand, "0.5.0", fehler(&["a: alt", "b: neu"]), zeit(2));
        let befund = b.befund.unwrap();
        assert_eq!(befund.version, "0.5.0");
        assert_eq!(befund.neue_fehler, ["b: neu"]);
        assert_eq!(befund.vault_fehler, None);
        // the baseline is not overwritten by the broken state
        assert_eq!(stand.basis.as_ref().unwrap().len(), 1);

        // next start, same version: still shown
        let (stand, b) = nach_start(stand, "0.5.0", fehler(&["a: alt", "b: neu"]), zeit(3));
        assert!(b.befund.is_some());

        // fixed (e.g. a backup restored): gone
        let (fixed, b) = nach_start(stand.clone(), "0.5.0", fehler(&["a: alt"]), zeit(4));
        assert_eq!(b.befund, None);
        assert_eq!(fixed.befund, None);

        // dismissed: the next start takes the errors as they are
        let mut dismissed = stand;
        dismissed.quittiere();
        let (stand, b) = nach_start(dismissed, "0.5.0", fehler(&["a: alt", "b: neu"]), zeit(4));
        assert_eq!(b.befund, None);
        assert_eq!(stand.basis.unwrap().len(), 2);
    }

    #[test]
    fn a_vault_that_no_longer_opens_after_an_update_is_a_finding() {
        let (stand, _) = nach_start(UpdateStand::default(), "0.4.0", fehler(&[]), zeit(1));
        let (stand, b) = nach_start(
            stand,
            "0.5.0",
            Pruefung::NichtLesbar("schema 9".into()),
            zeit(2),
        );
        assert_eq!(b.befund.unwrap().vault_fehler.as_deref(), Some("schema 9"));
        // without an update or an open finding it is the app's ordinary problem
        let (_, b) = nach_start(
            UpdateStand::default(),
            "0.5.0",
            Pruefung::NichtLesbar("weg".into()),
            zeit(2),
        );
        assert_eq!(b.befund, None);
        // no vault known: nothing changes about an open finding
        let (_, b) = nach_start(stand, "0.5.0", Pruefung::KeinVault, zeit(3));
        assert!(b.befund.is_some());
    }

    #[test]
    fn an_update_without_a_baseline_cannot_call_errors_new() {
        let stand = UpdateStand {
            version: Some("0.3.0".into()),
            ..Default::default()
        };
        let (stand, b) = nach_start(stand, "0.4.0", fehler(&["a: alt"]), zeit(1));
        assert!(b.neue_version && b.befund.is_none());
        assert!(stand.basis.is_some());
    }

    #[test]
    fn schema_version_is_recorded_and_schema_jump_detected() {
        // Start 1: v0.4.0 with schema 1
        let (stand, b) =
            nach_start_mit_schema(UpdateStand::default(), "0.4.0", 1, fehler(&[]), zeit(1));
        assert_eq!(stand.schema, Some(1));
        assert_eq!(b.schema, 1);
        assert!(!b.schema_sprung);
        assert_eq!(b.vorige, None);

        // Start 2: update to v0.5.0 with schema 2 (schema jump!)
        let (stand, b) = nach_start_mit_schema(stand, "0.5.0", 2, fehler(&[]), zeit(2));
        assert_eq!(stand.schema, Some(2));
        assert_eq!(b.schema, 2);
        assert!(b.schema_sprung);
        assert_eq!(
            b.vorige,
            Some(VorigeVersion {
                version: "0.4.0".into(),
                bis: zeit(2),
                schema: Some(1),
            })
        );

        // Start 3: restart v0.5.0 (still schema 2, previous version was schema 1)
        let (stand, b) = nach_start_mit_schema(stand, "0.5.0", 2, fehler(&[]), zeit(3));
        assert_eq!(stand.schema, Some(2));
        assert!(b.schema_sprung);

        // Start 4: update to v0.6.0 with same schema 2 (no schema jump)
        let (_stand, b) = nach_start_mit_schema(stand, "0.6.0", 2, fehler(&[]), zeit(4));
        assert_eq!(b.schema, 2);
        assert!(!b.schema_sprung);
        assert_eq!(b.vorige.unwrap().schema, Some(2));
    }

    #[test]
    fn old_update_stand_without_schema_field_defaults_to_schema_1() {
        let json = r#"{"version":"0.4.0","basis":[]}"#;
        let stand: UpdateStand = serde_json::from_str(json).expect("valid old json without schema");
        assert_eq!(stand.schema, None);

        // Update to 0.5.0 with schema 1: no jump
        let (_, b) = nach_start_mit_schema(stand.clone(), "0.5.0", 1, fehler(&[]), zeit(2));
        assert!(!b.schema_sprung);
        assert_eq!(b.vorige.unwrap().schema, Some(1));

        // Update to 0.5.0 with schema 2: jump!
        let (_, b) = nach_start_mit_schema(stand, "0.5.0", 2, fehler(&[]), zeit(2));
        assert!(b.schema_sprung);
        assert_eq!(b.vorige.unwrap().schema, Some(1));
    }

    #[test]
    fn the_file_round_trips_and_a_broken_one_is_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let datei = tmp.path().join("daten").join("update-stand.json");
        assert_eq!(UpdateStand::lade(&datei), UpdateStand::default());
        let (stand, _) = nach_start(UpdateStand::default(), "0.4.0", fehler(&["x: y"]), zeit(1));
        let (stand, _) = nach_start(stand, "0.5.0", fehler(&["x: y", "z: neu"]), zeit(2));
        stand.speichere(&datei).unwrap();
        assert_eq!(UpdateStand::lade(&datei), stand);
        fs::write(&datei, "{kaputt").unwrap();
        assert_eq!(UpdateStand::lade(&datei), UpdateStand::default());
        fs::write(&datei, r#"{"version":"0.1.0","neu_unbekannt":1}"#).unwrap();
        assert_eq!(UpdateStand::lade(&datei).version.as_deref(), Some("0.1.0"));
    }

    #[test]
    fn errors_of_a_real_vault_are_relative_and_without_lines() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        assert_eq!(fehler_im_vault(&vault).unwrap(), BTreeSet::new());
        assert_eq!(pruefe_vault(tmp.path()), Pruefung::Fehler(BTreeSet::new()));

        let ordner = tmp.path().join("lektionen");
        fs::create_dir_all(&ordner).unwrap();
        fs::write(ordner.join("kaputt.md"), "kein frontmatter\n").unwrap();
        // hidden folders are not searched
        fs::create_dir_all(tmp.path().join(".lern").join("lektionen")).unwrap();
        fs::write(tmp.path().join(".lern").join("lektionen").join("x.md"), "x").unwrap();
        let fehler = fehler_im_vault(&vault).unwrap();
        assert!(!fehler.is_empty());
        assert!(
            fehler
                .iter()
                .all(|f| f.starts_with("lektionen/kaputt.md: ")),
            "{fehler:?}"
        );
        assert_eq!(
            lektionsdateien(tmp.path()).unwrap(),
            vec![ordner.join("kaputt.md")]
        );

        let weg = tmp.path().join("gibt-es-nicht");
        assert!(matches!(pruefe_vault(&weg), Pruefung::NichtLesbar(_)));
    }

    #[test]
    fn fehler_im_vault_reports_broken_tafeln_and_vorlesungen() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        let tafel_ordner = tmp.path().join("tafeln").join("kaputt");
        fs::create_dir_all(&tafel_ordner).unwrap();
        fs::write(tafel_ordner.join("tafel.md"), "kein frontmatter\n").unwrap();

        let vo_ordner = tmp.path().join("faecher").join("optik").join("vorlesungen");
        fs::create_dir_all(&vo_ordner).unwrap();
        fs::write(vo_ordner.join("vo-01.md"), "kein frontmatter\n").unwrap();

        let fehler = fehler_im_vault(&vault).unwrap();
        assert!(
            fehler.iter().any(|f| f.starts_with("tafeln/kaputt/")),
            "expected tafel error, got: {fehler:?}"
        );
        assert!(
            fehler
                .iter()
                .any(|f| f.starts_with("faecher/optik/vorlesungen/vo-01.md: ")),
            "expected vorlesung error, got: {fehler:?}"
        );
    }

    #[test]
    fn schneller_bericht_matches_nach_start_only_for_same_version_without_finding() {
        // First start without recorded version must run the full check.
        assert_eq!(schneller_bericht(&UpdateStand::default(), "0.5.0"), None);

        let (stand, _) = nach_start_mit_schema(
            UpdateStand::default(),
            "0.4.0",
            1,
            fehler(&["a: alt"]),
            zeit(1),
        );
        // Update from 0.4.0 (schema 1) to 0.5.0 (schema 2): version change must run full check.
        assert_eq!(schneller_bericht_mit_schema(&stand, "0.5.0", 2), None);

        let (stand, _) = nach_start_mit_schema(stand, "0.5.0", 2, fehler(&["a: alt"]), zeit(2));
        // Same version without finding: fast report matches full `nach_start` report.
        let (_, voll) =
            nach_start_mit_schema(stand.clone(), "0.5.0", 2, fehler(&["a: alt"]), zeit(3));
        assert_eq!(schneller_bericht_mit_schema(&stand, "0.5.0", 2), Some(voll));

        // Open finding: must not take fast path even for the same version.
        let (mit_befund, _) = nach_start_mit_schema(
            UpdateStand {
                version: Some("0.4.0".into()),
                basis: Some(BTreeSet::new()),
                ..Default::default()
            },
            "0.5.0",
            2,
            fehler(&["b: neu"]),
            zeit(2),
        );
        assert!(mit_befund.befund.is_some());
        assert_eq!(schneller_bericht_mit_schema(&mit_befund, "0.5.0", 2), None);
    }

    #[test]
    fn fehler_im_vault_finds_external_lessons_and_duplicate_ids_via_lesepuffer() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();

        let alt = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        let zeiten = fs::FileTimes::new().set_modified(alt);
        let schreibe = |pfad: &Path, inhalt: &str| {
            if let Some(eltern) = pfad.parent() {
                fs::create_dir_all(eltern).unwrap();
            }
            fs::write(pfad, inhalt).unwrap();
            fs::File::options()
                .write(true)
                .open(pfad)
                .unwrap()
                .set_times(zeiten)
                .unwrap();
        };

        let id = Id::new();
        let inhalt = format!("---\nid: {id}\ntyp: lektion\ntitel: Test\n---\nInhalt\n");
        let eins = tmp.path().join("lektionen").join(format!("{id}-eins.md"));
        let zwei = tmp.path().join("notizen").join(format!("{id}-zwei.md"));
        schreibe(&eins, &inhalt);
        schreibe(&zwei, &inhalt);

        // Second pass exercises cached entries in `objekte::lesepuffer`.
        let erwartet = format!("Lektions-ID {id} gibt es schon in lektionen/{id}-eins.md");
        for _ in 0..2 {
            let dateien = lektionsdateien(tmp.path()).unwrap();
            assert_eq!(dateien, vec![eins.clone(), zwei.clone()]);
            let fehler = fehler_im_vault(&vault).unwrap();
            assert!(
                fehler.iter().any(|f| f.contains(&erwartet)),
                "expected duplicate ID finding, got: {fehler:?}"
            );
        }
    }
}
