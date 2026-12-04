//! The big features of the platform and what each must do, in `features.json` at the vault root
//! (`docs/format/features.md`). The app only reads it; it is written whole over MCP
//! (`features_schreiben`), checked by the same rules as reading.
//! Comments on a feature are ordinary feedback with `feature` (and `unterpunkt`) set, see
//! `crate::feedback`, so there is no second store.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::error::{io, Error, Result};
use crate::Vault;

/// File name at the vault root.
pub const DATEI: &str = "features.json";
/// The format this version reads; a newer file is refused rather than misread.
pub const SCHEMA: u32 = 1;
/// Values of `status` the app names; another word is kept as written.
pub const STATUS: &[&str] = &["geplant", "in-arbeit", "zum-testen", "fertig"];
const ID_MAX: usize = 40;

fn schema_standard() -> u32 {
    SCHEMA
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Features.ts"))]
pub struct Features {
    /// False when the file is missing; the list is empty then. Set when reading, never written.
    #[serde(default)]
    pub vorhanden: bool,
    /// When the list was last gone through (ISO date), as written.
    #[serde(default)]
    pub durchgesehen_am: Option<String>,
    #[serde(default)]
    pub features: Vec<Feature>,
    #[serde(default = "schema_standard")]
    pub schema: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Feature.ts"))]
pub struct Feature {
    /// Stable: comments point at it.
    pub id: String,
    pub name: String,
    /// One sentence: what it is for.
    #[serde(default)]
    pub zweck: String,
    /// One of [`STATUS`]; another word is kept as written.
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub unterpunkte: Vec<Unterpunkt>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "FeatureUnterpunkt.ts",
        rename = "FeatureUnterpunkt"
    )
)]
pub struct Unterpunkt {
    /// Stable within its feature.
    pub id: String,
    pub name: String,
    /// The platform can do it today.
    #[serde(default)]
    pub da: bool,
}

/// The bytes of `features.json`, `None` when it is missing. A symlink is refused: it could show
/// or replace a file outside the vault.
pub fn roh(vault: &Vault) -> Result<Option<Vec<u8>>> {
    let pfad = vault.root().join(DATEI);
    match std::fs::symlink_metadata(&pfad) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(pfad)(e)),
        Ok(m) if !m.is_file() => {
            return Err(Error::Rejected(format!("{DATEI} is not a regular file")))
        }
        Ok(_) => {}
    }
    std::fs::read(&pfad).map(Some).map_err(io(&pfad))
}

/// Reads `features.json`. A missing file is an empty list; a broken one is an error that names
/// the file and what is wrong, so whoever keeps it sees what to fix.
pub fn lies(vault: &Vault) -> Result<Features> {
    match roh(vault)? {
        None => Ok(Features {
            schema: SCHEMA,
            ..Features::default()
        }),
        Some(bytes) => aus_text(&String::from_utf8_lossy(&bytes)),
    }
}

/// Parses and checks a whole file: the rules for reading and for writing are the same.
pub fn aus_text(text: &str) -> Result<Features> {
    let falsch = |grund: String| Error::Rejected(format!("{DATEI}: {grund}"));
    let mut f: Features =
        serde_json::from_str(text).map_err(|e| falsch(format!("not readable: {e}")))?;
    if f.schema > SCHEMA {
        return Err(falsch(format!(
            "schema {} is newer than {SCHEMA}, update the app",
            f.schema
        )));
    }
    let mut features = BTreeSet::new();
    for x in &f.features {
        pruefe_id(&x.id, "feature").map_err(falsch)?;
        if !features.insert(x.id.as_str()) {
            return Err(falsch(format!("feature id `{}` appears twice", x.id)));
        }
        let mut punkte = BTreeSet::new();
        for u in &x.unterpunkte {
            pruefe_id(&u.id, &format!("point of `{}`", x.id)).map_err(falsch)?;
            if !punkte.insert(u.id.as_str()) {
                return Err(falsch(format!(
                    "point id `{}` appears twice in `{}`",
                    u.id, x.id
                )));
            }
        }
    }
    f.vorhanden = true;
    Ok(f)
}

/// The file text for `f`: sorted keys, two spaces, final newline (FORMAT.md, rule 8).
pub fn als_text(f: &Features) -> Result<String> {
    // serde_json's map is a BTreeMap here (no `preserve_order`), so keys come out sorted.
    let mut wert = serde_json::to_value(f)?;
    if let Some(o) = wert.as_object_mut() {
        o.remove("vorhanden");
    }
    let mut text = serde_json::to_string_pretty(&wert)?;
    text.push('\n');
    Ok(text)
}

fn pruefe_id(id: &str, was: &str) -> std::result::Result<(), String> {
    let gut = !id.is_empty()
        && id.len() <= ID_MAX
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if gut {
        Ok(())
    } else {
        Err(format!(
            "id `{id}` of a {was} must be 1 to {ID_MAX} characters a-z, 0-9 or -"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    #[test]
    fn a_missing_file_is_an_empty_list() {
        let (_d, v) = vault();
        let f = lies(&v).unwrap();
        assert!(!f.vorhanden);
        assert!(f.features.is_empty());
    }

    #[test]
    fn reads_features_with_their_points() {
        let (d, v) = vault();
        std::fs::write(
            d.path().join(DATEI),
            r#"{"features": [{"id": "brett", "name": "Brett", "status": "in-arbeit", "neu": 1,
                "unterpunkte": [{"id": "erhalten", "name": "Brett bleibt erhalten", "da": true},
                                {"id": "abspielen", "name": "Abspielen"}]}], "schema": 1}"#,
        )
        .unwrap();
        let f = lies(&v).unwrap();
        assert!(f.vorhanden);
        let b = &f.features[0];
        assert_eq!((b.id.as_str(), b.status.as_str()), ("brett", "in-arbeit"));
        assert_eq!(b.zweck, "");
        assert!(b.unterpunkte[0].da);
        assert!(!b.unterpunkte[1].da);
    }

    #[test]
    fn a_broken_file_says_so() {
        let (d, v) = vault();
        std::fs::write(
            d.path().join(DATEI),
            "{\"features\": [{\"name\": \"ohne id\"}]}",
        )
        .unwrap();
        assert!(lies(&v).unwrap_err().to_string().contains(DATEI));
    }

    #[test]
    fn empty_doubled_or_odd_ids_and_newer_schemas_are_refused() {
        let feature = |id: &str, punkte: &str| {
            format!(r#"{{"features": [{{"id": "{id}", "name": "X", "unterpunkte": [{punkte}]}}]}}"#)
        };
        let punkt = |id: &str| format!(r#"{{"id": "{id}", "name": "P"}}"#);
        for kaputt in [
            feature("", ""),
            feature("Brett", ""),
            feature("brett", &punkt("")),
            feature("brett", &format!("{}, {}", punkt("a"), punkt("a"))),
            r#"{"features": [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}]}"#.into(),
            r#"{"features": [], "schema": 2}"#.into(),
        ] {
            assert!(aus_text(&kaputt).is_err(), "{kaputt}");
        }
        // The same point id in two features is fine: it is stable within its feature.
        let zwei = r#"{"features": [{"id": "a", "name": "A", "unterpunkte": [{"id": "x", "name": "X"}]},
            {"id": "b", "name": "B", "unterpunkte": [{"id": "x", "name": "X"}]}]}"#;
        assert!(aus_text(zwei).is_ok());
    }

    #[test]
    fn the_start_list_in_the_repo_is_readable_and_written_back_byte_for_byte() {
        let text = include_str!("../../../docs/beispiel/features.json");
        let f = aus_text(text).unwrap();
        assert_eq!(f.features.len(), 11);
        assert!(f
            .features
            .iter()
            .all(|x| STATUS.contains(&x.status.as_str())));
        assert_eq!(als_text(&f).unwrap(), text);
    }
}
