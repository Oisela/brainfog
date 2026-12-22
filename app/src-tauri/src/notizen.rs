//! The notes area as Tauri commands. Everything is decided in `lern_core::notizen`.

use lern_core::notizen::{
    self, NotizGespeichert, NotizListe, NotizSeite, NotizVerschoben, NotizZeile, VerweisZiel,
};
use lern_core::ordner::{self, NotizOrdner};
use lern_core::{Id, Vault};
use tauri::State;

use crate::{aktueller_vault, AppState};

fn id_von(text: &str) -> Result<Id, String> {
    text.trim()
        .parse()
        .map_err(|_| format!("Ungültige ID: {text}"))
}

fn ids_von(texte: &[String]) -> Result<Vec<Id>, String> {
    texte.iter().map(|t| id_von(t)).collect()
}

fn fach_von(fach: Option<&str>) -> Result<Option<Id>, String> {
    fach.map(id_von).transpose()
}

fn fehler(e: lern_core::Error) -> String {
    let text = e.to_string();
    if text.contains("no notiz with id") {
        "Diese Notiz gibt es nicht mehr.".to_string()
    } else if text.contains("no fach with id") {
        "Dieses Fach gibt es nicht.".to_string()
    } else if text.contains("no thema with id") {
        "Dieses Thema gibt es nicht.".to_string()
    } else if text.contains("no knoten with id") {
        "Diesen Knoten gibt es nicht.".to_string()
    } else if text.contains("title is empty") {
        "Der Titel darf nicht leer sein.".to_string()
    } else if text.contains("folder name") {
        "Ein Ordnername hat höchstens 40 Zeichen, beginnt und endet nicht mit einem Punkt und enthält keins von / \\ : * ? \" < > | # ^ [ ].".to_string()
    } else if text.contains("folder depth") {
        "Ordner gehen höchstens zwei Ebenen tief.".to_string()
    } else if text.contains("folder is locked") {
        "Der Ordner „Gedanken“ bleibt, wie er ist.".to_string()
    } else if text.contains("is no folder description") {
        "Die Datei ordner.md in diesem Ordner ist nicht lesbar. Sie bleibt unverändert.".to_string()
    } else if text.contains("no folder ") {
        "Diesen Ordner gibt es nicht mehr.".to_string()
    } else if text.contains("folder already exists") {
        "Diesen Ordner gibt es schon.".to_string()
    } else if text.contains("already exists") {
        "Dort liegt schon eine Datei mit diesem Namen. Sie bleibt unverändert.".to_string()
    } else {
        text
    }
}

/// The core checks `..` and names; a symlinked folder below `notizen/` would still lead out of the
/// vault, and the list skips such folders, so a note moved there would be gone.
fn ohne_symlink(vault: &Vault, ordner: &str) -> Result<(), String> {
    let mut pfad = vault.path("notizen");
    for teil in ordner.split('/') {
        pfad.push(teil);
        if pfad.is_symlink() {
            return Err(
                "Dieser Ordner ist eine Verknüpfung (Symlink). Notizen bleiben im Vault.".into(),
            );
        }
    }
    Ok(())
}

pub fn liste_von(state: &AppState) -> Result<NotizListe, String> {
    notizen::liste(&aktueller_vault(state)?).map_err(fehler)
}

pub fn lesen_von(state: &AppState, id: &str) -> Result<NotizSeite, String> {
    let id = id_von(id)?;
    notizen::lesen(&aktueller_vault(state)?, id).map_err(fehler)
}

pub fn anlegen_von(
    state: &AppState,
    titel: &str,
    ablage: &str,
    fach: Option<&str>,
    themen: &[String],
    knoten: &[String],
) -> Result<NotizSeite, String> {
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, ablage)?;
    notizen::anlegen_in(
        &vault,
        titel,
        ablage,
        fach_von(fach)?,
        &ids_von(themen)?,
        &ids_von(knoten)?,
    )
    .map_err(fehler)
}

pub fn speichern_von(
    state: &AppState,
    id: &str,
    text: &str,
    stand: &str,
) -> Result<NotizGespeichert, String> {
    let id = id_von(id)?;
    crate::schutz::pruefe_text(text)?;
    notizen::speichern(&aktueller_vault(state)?, id, text, stand).map_err(fehler)
}

pub fn titel_von(state: &AppState, id: &str, titel: &str) -> Result<(), String> {
    let id = id_von(id)?;
    notizen::titel_setzen(&aktueller_vault(state)?, id, titel).map_err(fehler)
}

pub fn zuordnen_von(
    state: &AppState,
    id: &str,
    fach: Option<&str>,
    themen: &[String],
    knoten: &[String],
) -> Result<NotizSeite, String> {
    let id = id_von(id)?;
    let vault = aktueller_vault(state)?;
    notizen::zuordnen(
        &vault,
        id,
        fach_von(fach)?,
        &ids_von(themen)?,
        &ids_von(knoten)?,
    )
    .map_err(fehler)
}

pub fn loeschen_von(state: &AppState, id: &str) -> Result<String, String> {
    let id = id_von(id)?;
    notizen::loeschen(&aktueller_vault(state)?, id).map_err(fehler)
}

pub fn wiederherstellen_von(state: &AppState, id: &str) -> Result<NotizSeite, String> {
    let id = id_von(id)?;
    notizen::wiederherstellen(&aktueller_vault(state)?, id).map_err(fehler)
}

pub fn ziele_von(state: &AppState) -> Result<Vec<VerweisZiel>, String> {
    notizen::verweis_ziele(&aktueller_vault(state)?).map_err(fehler)
}

pub fn rueckverweise_von(state: &AppState, id: &str) -> Result<Vec<NotizZeile>, String> {
    let id = id_von(id)?;
    let vault = aktueller_vault(state)?;
    let liste = notizen::liste(&vault).map_err(fehler)?;
    Ok(notizen::rueckverweise(&liste.notizen, id)
        .into_iter()
        .cloned()
        .collect())
}

pub fn verschieben_von(
    state: &AppState,
    id: &str,
    ablage: &str,
) -> Result<NotizVerschoben, String> {
    let id = id_von(id)?;
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, ablage)?;
    notizen::verschieben(&vault, id, ablage).map_err(fehler)
}

pub fn verschieben_zurueck_von(
    state: &AppState,
    id: &str,
    von: &str,
    fach: Option<&str>,
) -> Result<NotizSeite, String> {
    let id = id_von(id)?;
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, von)?;
    notizen::verschieben_zurueck(&vault, id, von, fach_von(fach)?).map_err(fehler)
}

pub fn ordner_anlegen_von(
    state: &AppState,
    pfad: &str,
    fach: Option<&str>,
) -> Result<NotizOrdner, String> {
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, pfad)?;
    ordner::anlegen(&vault, pfad, fach_von(fach)?).map_err(fehler)
}

pub fn ordner_umbenennen_von(
    state: &AppState,
    pfad: &str,
    name: &str,
) -> Result<NotizOrdner, String> {
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, pfad)?;
    ordner::umbenennen(&vault, pfad, name).map_err(fehler)
}

pub fn ordner_fach_von(
    state: &AppState,
    pfad: &str,
    fach: Option<&str>,
) -> Result<NotizOrdner, String> {
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, pfad)?;
    ordner::fach_setzen(&vault, pfad, fach_von(fach)?).map_err(fehler)
}

pub fn ordner_fuer_fach_von(state: &AppState, fach: &str) -> Result<NotizOrdner, String> {
    let fid = id_von(fach)?;
    ordner::fuer_fach(&aktueller_vault(state)?, fid).map_err(fehler)
}

pub fn ordner_als_bereich_von(state: &AppState, pfad: &str) -> Result<NotizOrdner, String> {
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, pfad)?;
    ordner::als_bereich(&vault, pfad).map_err(fehler)
}

pub fn ordner_bereich_zurueck_von(
    state: &AppState,
    pfad: &str,
    fach: &str,
) -> Result<NotizOrdner, String> {
    let fid = id_von(fach)?;
    let vault = aktueller_vault(state)?;
    ohne_symlink(&vault, pfad)?;
    ordner::bereich_zuruecknehmen(&vault, pfad, fid).map_err(fehler)
}

// async: all of these read files, and the list and the link targets walk the vault, which must
// not block the window.

#[tauri::command]
pub async fn notizen_liste(state: State<'_, AppState>) -> Result<NotizListe, String> {
    liste_von(&state)
}

#[tauri::command]
pub async fn notiz_seite_lesen(
    state: State<'_, AppState>,
    id: String,
) -> Result<NotizSeite, String> {
    lesen_von(&state, &id)
}

#[tauri::command]
pub async fn notiz_seite_anlegen(
    state: State<'_, AppState>,
    titel: String,
    ablage: Option<String>,
    fach: Option<String>,
    themen: Vec<String>,
    knoten: Vec<String>,
) -> Result<NotizSeite, String> {
    let ablage = ablage.unwrap_or_default();
    anlegen_von(&state, &titel, &ablage, fach.as_deref(), &themen, &knoten)
}

#[tauri::command]
pub async fn notiz_seite_speichern(
    state: State<'_, AppState>,
    id: String,
    text: String,
    stand: String,
) -> Result<NotizGespeichert, String> {
    speichern_von(&state, &id, &text, &stand)
}

#[tauri::command]
pub async fn notiz_titel_setzen(
    state: State<'_, AppState>,
    id: String,
    titel: String,
) -> Result<(), String> {
    titel_von(&state, &id, &titel)
}

#[tauri::command]
pub async fn notiz_zuordnen(
    state: State<'_, AppState>,
    id: String,
    fach: Option<String>,
    themen: Vec<String>,
    knoten: Vec<String>,
) -> Result<NotizSeite, String> {
    zuordnen_von(&state, &id, fach.as_deref(), &themen, &knoten)
}

#[tauri::command]
pub async fn notiz_loeschen(state: State<'_, AppState>, id: String) -> Result<String, String> {
    loeschen_von(&state, &id)
}

#[tauri::command]
pub async fn notiz_wiederherstellen(
    state: State<'_, AppState>,
    id: String,
) -> Result<NotizSeite, String> {
    wiederherstellen_von(&state, &id)
}

#[tauri::command]
pub async fn verweis_ziele(state: State<'_, AppState>) -> Result<Vec<VerweisZiel>, String> {
    ziele_von(&state)
}

#[tauri::command]
pub async fn notiz_rueckverweise(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<NotizZeile>, String> {
    rueckverweise_von(&state, &id)
}

#[tauri::command]
pub async fn notiz_verschieben(
    state: State<'_, AppState>,
    id: String,
    ablage: String,
) -> Result<NotizVerschoben, String> {
    verschieben_von(&state, &id, &ablage)
}

#[tauri::command]
pub async fn notiz_verschieben_zurueck(
    state: State<'_, AppState>,
    id: String,
    von: String,
    fach: Option<String>,
) -> Result<NotizSeite, String> {
    verschieben_zurueck_von(&state, &id, &von, fach.as_deref())
}

#[tauri::command]
pub async fn ordner_anlegen(
    state: State<'_, AppState>,
    pfad: String,
    fach: Option<String>,
) -> Result<NotizOrdner, String> {
    ordner_anlegen_von(&state, &pfad, fach.as_deref())
}

#[tauri::command]
pub async fn ordner_umbenennen(
    state: State<'_, AppState>,
    pfad: String,
    name: String,
) -> Result<NotizOrdner, String> {
    ordner_umbenennen_von(&state, &pfad, &name)
}

#[tauri::command]
pub async fn ordner_fach_setzen(
    state: State<'_, AppState>,
    pfad: String,
    fach: Option<String>,
) -> Result<NotizOrdner, String> {
    ordner_fach_von(&state, &pfad, fach.as_deref())
}

#[tauri::command]
pub async fn ordner_fuer_fach(
    state: State<'_, AppState>,
    fach: String,
) -> Result<NotizOrdner, String> {
    ordner_fuer_fach_von(&state, &fach)
}

#[tauri::command]
pub async fn ordner_als_bereich(
    state: State<'_, AppState>,
    pfad: String,
) -> Result<NotizOrdner, String> {
    ordner_als_bereich_von(&state, &pfad)
}

#[tauri::command]
pub async fn ordner_bereich_zurueck(
    state: State<'_, AppState>,
    pfad: String,
    fach: String,
) -> Result<NotizOrdner, String> {
    ordner_bereich_zurueck_von(&state, &pfad, &fach)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notiz::notiz_laden_von;
    use crate::open_vault;
    use lern_core::objekte::{self, Typ};

    #[test]
    fn a_page_goes_through_the_commands_from_creating_to_the_bin_and_back() {
        let state = AppState::default();
        assert_eq!(
            liste_von(&state).unwrap_err(),
            "Es ist kein Vault geöffnet."
        );

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Federn", fach.id()).unwrap();
        let tid = thema.id().unwrap().to_string();
        open_vault(&state, dir.path()).unwrap();

        let neu = anlegen_von(&state, "Seite", "", None, std::slice::from_ref(&tid), &[]).unwrap();
        let id = neu.id.to_string();
        assert_eq!(neu.fach, fach.id());

        let stand = match speichern_von(&state, &id, "Text", &neu.stand).unwrap() {
            NotizGespeichert::Ok { stand, .. } => stand,
            andere => panic!("{andere:?}"),
        };
        // The button at the topic shows the same file and knows its ID.
        let am_thema = notiz_laden_von(&state, &tid).unwrap();
        assert_eq!(am_thema.text, "Text");
        assert_eq!(am_thema.id, Some(neu.id));

        titel_von(&state, &id, "Neuer Titel").unwrap();
        assert_eq!(lesen_von(&state, &id).unwrap().titel, "Neuer Titel");
        assert_eq!(lesen_von(&state, &id).unwrap().stand, stand);
        assert_eq!(
            titel_von(&state, &id, " ").unwrap_err(),
            "Der Titel darf nicht leer sein."
        );
        assert_eq!(liste_von(&state).unwrap().notizen.len(), 1);
        assert!(ziele_von(&state)
            .unwrap()
            .iter()
            .any(|z| z.id == neu.id && z.art == "notiz"));

        let link_notiz = anlegen_von(&state, "Andere", "", None, &[], &[]).unwrap();
        let link_id = link_notiz.id.to_string();
        speichern_von(
            &state,
            &link_id,
            &format!("Verweis auf [[{id}|Seite]]"),
            &link_notiz.stand,
        )
        .unwrap();
        let rv = rueckverweise_von(&state, &id).unwrap();
        assert_eq!(rv.len(), 1);
        assert_eq!(rv[0].id, link_notiz.id);

        let frei = zuordnen_von(&state, &id, None, &[], &[]).unwrap();
        assert!(frei.themen.is_empty());
        assert_eq!(frei.fach, None);

        assert!(loeschen_von(&state, &id)
            .unwrap()
            .starts_with("papierkorb/notizen/"));
        assert_eq!(
            lesen_von(&state, &id).unwrap_err(),
            "Diese Notiz gibt es nicht mehr."
        );
        assert_eq!(liste_von(&state).unwrap().papierkorb.len(), 1);
        assert_eq!(wiederherstellen_von(&state, &id).unwrap().text, "Text");

        assert_eq!(
            lesen_von(&state, "kaputt").unwrap_err(),
            "Ungültige ID: kaputt"
        );
        assert_eq!(
            anlegen_von(&state, "x", "", Some(&id), &[], &[]).unwrap_err(),
            "Dieses Fach gibt es nicht."
        );
        assert_eq!(
            anlegen_von(&state, "x", "", None, std::slice::from_ref(&id), &[]).unwrap_err(),
            "Dieses Thema gibt es nicht."
        );
    }

    #[test]
    fn a_note_goes_through_the_folders_and_the_refusals_read_well() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
        let fid = fach.id().unwrap().to_string();
        open_vault(&state, dir.path()).unwrap();

        let wellen = ordner_anlegen_von(&state, "Wellen", Some(&fid)).unwrap();
        assert_eq!(wellen.pfad, "Wellen");
        let n = anlegen_von(&state, "Seite", "", None, &[], &[]).unwrap();
        let id = n.id.to_string();
        let m = verschieben_von(&state, &id, "Wellen").unwrap();
        assert_eq!(m.fach, fach.id());
        let f = m.fach.map(|f| f.to_string());
        let z = verschieben_zurueck_von(&state, &id, &m.von, f.as_deref()).unwrap();
        assert_eq!((z.pfad.as_str(), z.fach), (n.pfad.as_str(), None));

        let schall = ordner_umbenennen_von(&state, "Wellen", "Schall").unwrap();
        assert_eq!(schall.pfad, "Schall");
        assert_eq!(ordner_fach_von(&state, "Schall", None).unwrap().fach, None);
        assert_eq!(
            ordner_anlegen_von(&state, "Schall", None).unwrap_err(),
            "Diesen Ordner gibt es schon."
        );
        assert_eq!(
            verschieben_von(&state, &id, "Fehlt").unwrap_err(),
            "Diesen Ordner gibt es nicht mehr."
        );
        assert_eq!(
            ordner_anlegen_von(&state, "a/b/c", None).unwrap_err(),
            "Ordner gehen höchstens zwei Ebenen tief."
        );
        assert_eq!(
            ordner_umbenennen_von(&state, "gedanken", "x").unwrap_err(),
            "Der Ordner „Gedanken“ bleibt, wie er ist."
        );
        assert!(ordner_anlegen_von(&state, "a:b", None)
            .unwrap_err()
            .starts_with("Ein Ordnername"));

        let f_ordner = ordner_fuer_fach_von(&state, &fid).unwrap();
        assert_eq!(f_ordner.pfad, "Mechanik");
        assert_eq!(f_ordner.fach, fach.id());

        let bereich = ordner_als_bereich_von(&state, "Schall").unwrap();
        assert!(bereich.fach.is_some());
        let bereich_fid = bereich.fach.unwrap().to_string();
        let undo = ordner_bereich_zurueck_von(&state, "Schall", &bereich_fid).unwrap();
        assert_eq!(undo.fach, None);
    }

    #[cfg(unix)]
    #[test]
    fn ordner_hinter_einem_symlink_werden_abgelehnt() {
        let dir = tempfile::tempdir().unwrap();
        let draussen = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        std::fs::create_dir(draussen.path().join("tief")).unwrap();
        std::os::unix::fs::symlink(draussen.path(), vault.path("notizen").join("raus")).unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let id = anlegen_von(&state, "Bleibt", "", None, &[], &[])
            .unwrap()
            .id;
        let id = id.to_string();
        let fach = Id::new().to_string();

        for pfad in ["raus", "raus/tief", "raus/neu"] {
            let symlink = |r: Result<(), String>| {
                let fehler = r.unwrap_err();
                assert!(fehler.contains("Verknüpfung"), "{pfad}: {fehler}");
            };
            symlink(anlegen_von(&state, "Neu", pfad, None, &[], &[]).map(|_| ()));
            symlink(verschieben_von(&state, &id, pfad).map(|_| ()));
            symlink(verschieben_zurueck_von(&state, &id, pfad, None).map(|_| ()));
            symlink(ordner_anlegen_von(&state, pfad, None).map(|_| ()));
            symlink(ordner_umbenennen_von(&state, pfad, "anders").map(|_| ()));
            symlink(ordner_fach_von(&state, pfad, None).map(|_| ()));
            symlink(ordner_als_bereich_von(&state, pfad).map(|_| ()));
            symlink(ordner_bereich_zurueck_von(&state, pfad, &fach).map(|_| ()));
        }
        assert_eq!(std::fs::read_dir(draussen.path()).unwrap().count(), 1);
        assert!(lesen_von(&state, &id).is_ok());
        for pfad in ["..", "../x", "a/../../x"] {
            assert!(verschieben_von(&state, &id, pfad).is_err(), "{pfad}");
            assert!(ordner_anlegen_von(&state, pfad, None).is_err(), "{pfad}");
        }
    }

    #[test]
    fn zu_grosser_text_wird_nicht_gespeichert() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap().set_device("pc").unwrap();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        let n = anlegen_von(&state, "Klein", "", None, &[], &[]).unwrap();
        let gross = "a".repeat(crate::schutz::MAX_TEXT_BYTES + 1);
        let fehler = speichern_von(&state, &n.id.to_string(), &gross, &n.stand).unwrap_err();
        assert!(fehler.contains("zu groß"), "{fehler}");
    }
}
