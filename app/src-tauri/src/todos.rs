//! To-dos on Home as Tauri commands. The list comes with `heute_laden`; the rules live in
//! `lern_core::todo`.

use chrono::NaiveDate;
use lern_core::todo::{self, Todo};
use tauri::State;

use crate::{with_vault, AppState};

/// `bis` as `JJJJ-MM-TT`, empty or missing for none. `fach` as subject ULID, optional.
pub fn anlegen_in(
    state: &AppState,
    text: &str,
    bis: Option<&str>,
    fach: Option<&str>,
) -> Result<Todo, String> {
    let bis = match bis.map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) => Some(
            b.parse::<NaiveDate>()
                .map_err(|_| format!("Ungültiges Datum: {b}"))?,
        ),
        None => None,
    };
    let fach = match fach.map(str::trim).filter(|f| !f.is_empty()) {
        Some(f) => Some(f.parse().map_err(|_| format!("Ungültige Fach-ID: {f}"))?),
        None => None,
    };
    with_vault(state, |v| todo::frist_anlegen(v, text, bis, fach, false))
}

pub fn abhaken_in(state: &AppState, id: &str) -> Result<(), String> {
    let id = id
        .trim()
        .parse()
        .map_err(|_| format!("Ungültige To-do-ID: {id}"))?;
    with_vault(state, |v| todo::abhaken(v, id))
}

#[tauri::command]
pub async fn todo_anlegen(
    state: State<'_, AppState>,
    text: String,
    bis: Option<String>,
    fach: Option<String>,
) -> Result<Todo, String> {
    anlegen_in(&state, &text, bis.as_deref(), fach.as_deref())
}

#[tauri::command]
pub async fn todo_abhaken(state: State<'_, AppState>, id: String) -> Result<(), String> {
    abhaken_in(&state, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{heute_daten, open_vault};
    use lern_core::Vault;

    #[test]
    fn todo_roundtrip_through_heute() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        assert!(anlegen_in(&state, "x", Some("Freitag"), None).is_err());
        let t = anlegen_in(&state, "Blatt 6 abgeben", Some("2026-11-27"), None).unwrap();
        assert_eq!(heute_daten(&state).unwrap().todos, vec![t.clone()]);
        assert!(abhaken_in(&state, "kaputt").is_err());
        abhaken_in(&state, &t.id.to_string()).unwrap();
        assert!(heute_daten(&state).unwrap().todos.is_empty());
    }
}
