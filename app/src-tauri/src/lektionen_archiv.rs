//! Archiving lessons from the subject page (0.8.22, #1103): the core (`lern_core::archiv`) does
//! the work, these commands only carry the choice of the learner.

use lern_core::archiv::{self, ArchivZeile, Treffer, Ziel};
use lern_core::Id;
use tauri::State;

use crate::{aktueller_vault, AppState};

fn id(text: &str) -> Result<Id, String> {
    text.parse().map_err(|_| format!("Ungültige ID: {text}"))
}

/// The archived lessons of a subject.
pub fn liste_von(state: &AppState, fach: &str) -> Result<Vec<ArchivZeile>, String> {
    let vault = aktueller_vault(state)?;
    archiv::liste(&vault, id(fach)?).map_err(|e| e.to_string())
}

/// Archives (`an`) or restores the lessons of a topic, of single lessons, or else of the whole
/// subject. `trocken` only says what would change, so the window can show the number first.
pub fn aendern_von(
    state: &AppState,
    fach: &str,
    thema: Option<&str>,
    lektionen: Option<&[String]>,
    an: bool,
    trocken: bool,
) -> Result<Vec<Treffer>, String> {
    let vault = aktueller_vault(state)?;
    let ziel = match (lektionen, thema) {
        (Some(l), _) => Ziel::Lektionen(l.iter().map(|x| id(x)).collect::<Result<_, _>>()?),
        (None, Some(t)) => Ziel::Thema(id(t)?),
        (None, None) => Ziel::Fach(id(fach)?),
    };
    archiv::aendern(&vault, &ziel, an, None, trocken).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn lektionen_archiv_liste(
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<ArchivZeile>, String> {
    liste_von(&state, &fach)
}

#[tauri::command]
pub async fn lektionen_archivieren(
    state: State<'_, AppState>,
    fach: String,
    thema: Option<String>,
    lektionen: Option<Vec<String>>,
    an: bool,
    trocken: bool,
) -> Result<Vec<Treffer>, String> {
    aendern_von(
        &state,
        &fach,
        thema.as_deref(),
        lektionen.as_deref(),
        an,
        trocken,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::objekte::{self, Typ};
    use lern_core::Vault;

    #[test]
    fn archive_list_and_restore_through_the_commands() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None)
            .unwrap()
            .id()
            .unwrap();
        let l = objekte::create(&v, Typ::Lektion, "Linsen", Some(fach))
            .unwrap()
            .id()
            .unwrap();
        open_vault(&state, dir.path()).unwrap();
        let fach = fach.to_string();

        let t = aendern_von(&state, &fach, None, None, true, true).unwrap();
        assert_eq!(t.len(), 1);
        assert!(liste_von(&state, &fach).unwrap().is_empty());

        aendern_von(&state, &fach, None, None, true, false).unwrap();
        let z = liste_von(&state, &fach).unwrap();
        assert_eq!(z[0].id, l);

        aendern_von(&state, &fach, None, Some(&[l.to_string()]), false, false).unwrap();
        assert!(liste_von(&state, &fach).unwrap().is_empty());
        assert!(aendern_von(&state, &fach, None, Some(&["x".into()]), true, false).is_err());
    }
}
