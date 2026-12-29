//! Atomic Vault persistence for handwriting sheets (`SchreibLeinwand`) under `schreibblaetter/`.
//! Each sheet gets one JSON file named from its strictly validated `blattId`, avoiding 5 MB
//! `localStorage` quota loss and syncing cleanly alongside boards and solution sheets.

use std::path::Path;

use serde_json::Value;
use tauri::State;

use crate::schutz::{vault_text_lesen, vault_text_schreiben};
use crate::{aktueller_vault, AppState};

pub(crate) const ORDNER: &str = "schreibblaetter";
const MAX_BLATT_ID_LEN: usize = 128;
const MAX_DATEI_STAMM_LEN: usize = 200;

/// Validates `blatt_id` against traversal and invalid characters and maps it collision-free
/// to a cross-platform relative Vault path under `schreibblaetter/`.
pub(crate) fn schreibblatt_rel_pfad(blatt_id: &str) -> Result<String, String> {
    if blatt_id.is_empty() || blatt_id.len() > MAX_BLATT_ID_LEN {
        return Err(format!("Ungültige Schreibblatt-ID: {blatt_id:?}"));
    }
    let mut teile = Vec::new();
    for teil in blatt_id.split("::") {
        if teil.is_empty()
            || teil.starts_with('.')
            || teil.ends_with('.')
            || teil.contains("..")
            || !teil
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
        {
            return Err(format!("Ungültige Schreibblatt-ID: {blatt_id:?}"));
        }
        teile.push(teil.replace('_', "_u"));
    }
    let stamm = format!("sb-{}", teile.join("_s"));
    if stamm.len() > MAX_DATEI_STAMM_LEN {
        return Err(format!("Schreibblatt-ID ist zu lang: {blatt_id:?}"));
    }
    Ok(format!("{ORDNER}/{stamm}.json"))
}

pub fn schreibblatt_lesen_in(root: &Path, blatt_id: &str) -> Result<Option<Value>, String> {
    let rel = schreibblatt_rel_pfad(blatt_id)?;
    let Some(inhalt) = vault_text_lesen(root, &rel)? else {
        return Ok(None);
    };
    let daten: Value = serde_json::from_str(&inhalt)
        .map_err(|e| format!("Ungültige Schreibblatt-Datei im Vault: {e}"))?;
    if !daten.is_object() {
        return Err("Ungültige Schreibblatt-Datei im Vault: kein JSON-Objekt.".into());
    }
    Ok(Some(daten))
}

pub fn schreibblatt_speichern_in(root: &Path, blatt_id: &str, daten: &Value) -> Result<(), String> {
    if !daten.is_object() {
        return Err("Schreibblatt-Daten müssen ein JSON-Objekt sein.".into());
    }
    let rel = schreibblatt_rel_pfad(blatt_id)?;
    // Compact single-line JSON with sorted keys (documented exception to Rule 8 in docs/FORMAT.md)
    // keeps dense multi-page stroke point arrays well within the 16 MB Vault text limit.
    let mut text = serde_json::to_string(daten).map_err(|e| e.to_string())?;
    text.push('\n');
    vault_text_schreiben(root, &rel, &text)
}

#[cfg(test)]
pub fn schreibblatt_lesen_von(state: &AppState, blatt_id: &str) -> Result<Option<Value>, String> {
    let vault = aktueller_vault(state)?;
    schreibblatt_lesen_in(vault.root(), blatt_id)
}

#[cfg(test)]
pub fn schreibblatt_speichern_von(
    state: &AppState,
    blatt_id: &str,
    daten: &Value,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    schreibblatt_speichern_in(vault.root(), blatt_id, daten)
}

#[tauri::command]
pub async fn schreibblatt_lesen(
    state: State<'_, AppState>,
    blatt_id: String,
) -> Result<Option<Value>, String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || schreibblatt_lesen_in(vault.root(), &blatt_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn schreibblatt_speichern(
    state: State<'_, AppState>,
    blatt_id: String,
    daten: Value,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        schreibblatt_speichern_in(vault.root(), &blatt_id, &daten)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;
    use serde_json::json;

    #[test]
    fn blatt_id_validation_rejects_traversal_and_maps_collision_free() {
        for ok in [
            "01M75B3838V37E3S3E28JT97KB",
            "01M75B3838V37E3S3E28JT97KB::1",
            "01M75B3838V37E3S3E28JT97KB::5.1a",
            "LB_MULTI::2",
            "sw3-1",
            "CON",
        ] {
            let rel = schreibblatt_rel_pfad(ok).unwrap_or_else(|e| panic!("{ok}: {e}"));
            assert!(rel.starts_with("schreibblaetter/sb-"), "{rel}");
            assert!(rel.ends_with(".json"), "{rel}");
            assert!(!rel.contains(':'), "{rel}");
            assert!(!rel.contains(".."), "{rel}");
        }

        // Collision-free escaping between `_` and `::`.
        assert_ne!(
            schreibblatt_rel_pfad("LB::1").unwrap(),
            schreibblatt_rel_pfad("LB_s1").unwrap()
        );
        assert_ne!(
            schreibblatt_rel_pfad("a_b").unwrap(),
            schreibblatt_rel_pfad("a__b").unwrap()
        );

        let lang = "a".repeat(MAX_BLATT_ID_LEN + 1);
        let viele_unterstriche = "_".repeat(100);
        for schlecht in [
            "",
            ".",
            "..",
            "../secret",
            "..\\secret",
            "a/../b",
            "a/b",
            "a\\b",
            "a\0b",
            ".hidden",
            "foo.",
            "foo..bar",
            "C:foo",
            "::1",
            "a::",
            "a:::b",
            "a:b",
            "a b",
            "a\nb",
            lang.as_str(),
            viele_unterstriche.as_str(),
        ] {
            assert!(
                schreibblatt_rel_pfad(schlecht).is_err(),
                "expected rejection for {schlecht:?}"
            );
        }
    }

    #[test]
    fn roundtrip_atomic_persistence_and_error_bounds() {
        let state = AppState::default();
        assert_eq!(
            schreibblatt_lesen_von(&state, "LB_1").unwrap_err(),
            crate::NO_VAULT
        );

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        open_vault(&state, dir.path()).unwrap();

        assert_eq!(schreibblatt_lesen_von(&state, "LB_1::1").unwrap(), None);

        let v1 = json!({
            "fassung": 1,
            "blattId": "LB_1::1",
            "raster": "kariert",
            "aktiveSeite": 0,
            "seiten": [{ "id": "s-1", "striche": [{ "id": "st-1", "punkte": [{ "x": 10.0, "y": 20.0, "pressure": 0.5 }], "farbe": "ink", "basisBreite": 2 }] }],
            "aktualisiertMs": 1000
        });
        schreibblatt_speichern_von(&state, "LB_1::1", &v1).unwrap();
        assert_eq!(
            schreibblatt_lesen_von(&state, "LB_1::1").unwrap(),
            Some(v1.clone())
        );

        // Overwrite atomically with updated content and verify no stray temp files remain.
        let v2 = json!({
            "fassung": 1,
            "blattId": "LB_1::1",
            "raster": "punktiert",
            "aktiveSeite": 0,
            "seiten": [{ "id": "s-1", "striche": [] }],
            "aktualisiertMs": 2000
        });
        schreibblatt_speichern_von(&state, "LB_1::1", &v2).unwrap();
        assert_eq!(schreibblatt_lesen_von(&state, "LB_1::1").unwrap(), Some(v2));

        let dateien: Vec<_> = std::fs::read_dir(dir.path().join(ORDNER))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(dateien, vec!["sb-LB_u1_s1.json"]);

        // Reject non-object payloads.
        assert!(schreibblatt_speichern_von(&state, "LB_1::1", &json!([1, 2, 3])).is_err());
        assert!(schreibblatt_speichern_von(&state, "LB_1::1", &json!("text")).is_err());

        // Corrupt JSON on disk returns a readable error.
        let rel = schreibblatt_rel_pfad("LB_KAPUTT").unwrap();
        std::fs::write(dir.path().join(&rel), "{kaputt").unwrap();
        assert!(schreibblatt_lesen_von(&state, "LB_KAPUTT").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape_in_schreibblaetter_dir() {
        use std::os::unix::fs::symlink;

        let vault_dir = tempfile::tempdir().unwrap();
        let aussen_dir = tempfile::tempdir().unwrap();
        let ziel = aussen_dir.path().join("geheim.json");
        std::fs::write(&ziel, r#"{"geheim":true}"#).unwrap();

        let ordner = vault_dir.path().join(ORDNER);
        std::fs::create_dir_all(&ordner).unwrap();
        symlink(&ziel, ordner.join("sb-SYM.json")).unwrap();

        assert!(schreibblatt_lesen_in(vault_dir.path(), "SYM").is_err());
        assert!(schreibblatt_speichern_in(vault_dir.path(), "SYM", &json!({"neu": 1})).is_err());
        assert_eq!(
            std::fs::read_to_string(&ziel).unwrap(),
            r#"{"geheim":true}"#
        );
    }
}
