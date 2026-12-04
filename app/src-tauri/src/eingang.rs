//! The view "Eingang" as Tauri commands. All rules live in `lern_core::eingang::knoten`; this only
//! reads the clock and turns IDs and errors into what the window can use.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::eingang::knoten::{self, EingangStand, Uebernommen};
use lern_core::Id;
use tauri::State;

use crate::{aktueller_vault, AppState};

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

fn id_von(text: &str) -> Result<Id, String> {
    text.trim()
        .parse()
        .map_err(|_| format!("Ungültige ID: {text}"))
}

pub fn stand_von(state: &AppState) -> Result<EingangStand, String> {
    knoten::liste(&aktueller_vault(state)?).map_err(|e| e.to_string())
}

pub fn bestaetigen_von(
    state: &AppState,
    id: &str,
    stand: &str,
    aussage: &str,
    text: &str,
    ohne_offene: bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<Uebernommen, String> {
    let vault = aktueller_vault(state)?;
    knoten::bestaetigen(
        &vault,
        id_von(id)?,
        stand,
        aussage,
        text,
        ohne_offene,
        jetzt,
    )
    .map_err(|e| e.to_string())
}

pub fn zuruecknehmen_von(state: &AppState, id: &str, stand: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    knoten::zuruecknehmen(&vault, id_von(id)?, stand).map_err(|e| e.to_string())
}

pub fn ablehnen_von(
    state: &AppState,
    id: &str,
    stand: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    knoten::ablehnen(&vault, id_von(id)?, stand, jetzt).map_err(|e| e.to_string())
}

pub fn zurueckholen_von(state: &AppState, id: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    knoten::zurueckholen(&vault, id_von(id)?).map_err(|e| e.to_string())
}

// async: these read the folders of the vault and wait for the lock of the bridge.
#[tauri::command]
pub async fn eingang_stand(state: State<'_, AppState>) -> Result<EingangStand, String> {
    stand_von(&state)
}

#[tauri::command]
pub async fn knoten_bestaetigen(
    state: State<'_, AppState>,
    id: String,
    stand: String,
    aussage: String,
    text: String,
    ohne_offene: bool,
) -> Result<Uebernommen, String> {
    bestaetigen_von(&state, &id, &stand, &aussage, &text, ohne_offene, jetzt())
}

#[tauri::command]
pub async fn knoten_zuruecknehmen(
    state: State<'_, AppState>,
    id: String,
    stand: String,
) -> Result<(), String> {
    zuruecknehmen_von(&state, &id, &stand)
}

#[tauri::command]
pub async fn knoten_ablehnen(
    state: State<'_, AppState>,
    id: String,
    stand: String,
) -> Result<(), String> {
    ablehnen_von(&state, &id, &stand, jetzt())
}

#[tauri::command]
pub async fn knoten_zurueckholen(state: State<'_, AppState>, id: String) -> Result<(), String> {
    zurueckholen_von(&state, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn a_proposal_goes_through_the_commands_and_back() {
        let state = AppState::default();
        assert!(stand_von(&state).is_err());

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let id = Id::new();
        let ordner = vault.path(knoten::ORDNER);
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(
            ordner.join(format!("{id}-hooke.md")),
            format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: Hooke\naussage: KI\n---\n"),
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        let v = stand_von(&state).unwrap().vorschlaege.remove(0);
        let t = jetzt();
        assert!(bestaetigen_von(&state, "keine-id", &v.stand, "Satz", "", false, t).is_err());
        let u = bestaetigen_von(&state, &v.id, &v.stand, "Eigener Satz", "", false, t).unwrap();
        assert!(stand_von(&state).unwrap().vorschlaege.is_empty());

        zuruecknehmen_von(&state, &v.id, &u.stand).unwrap();
        let v = stand_von(&state).unwrap().vorschlaege.remove(0);
        assert_eq!(v.aussage, "KI");

        ablehnen_von(&state, &v.id, &v.stand, t).unwrap();
        assert_eq!(stand_von(&state).unwrap().abgelehnt.len(), 1);
        zurueckholen_von(&state, &v.id).unwrap();
        assert_eq!(stand_von(&state).unwrap().vorschlaege.len(), 1);
    }
}
