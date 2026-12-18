//! Suggestions and comments on a note as Tauri commands. Everything is decided in
//! `lern_core::notiz_vorschlaege`; the app only sends the editor's text along, because that is
//! the text the learner sees, saved or not.

use lern_core::notiz_vorschlaege::{
    self as nv, Anker, Annahme, Entscheidung, NeuerKommentar, VorschlagListe, Ziel,
};
use lern_core::Id;
use tauri::State;

use crate::{aktueller_vault, AppState};

fn id_von(text: &str) -> Result<Id, String> {
    text.trim()
        .parse()
        .map_err(|_| format!("Ungültige ID: {text}"))
}

fn ziel_von(text: &str) -> Result<Ziel, String> {
    let t = text.trim();
    if let Ok(id) = t.parse::<Id>() {
        return Ok(Ziel::Notiz(id));
    }
    if t.to_ascii_lowercase().ends_with(".md") {
        return Ziel::datei(t).map_err(fehler);
    }
    Err(format!("Ungültige ID: {text}"))
}

fn fehler(e: lern_core::Error) -> String {
    let text = e.to_string();
    if text.contains("no notiz with id") {
        "Diese Notiz gibt es nicht mehr.".to_string()
    } else if text.contains("no suggestion") {
        "Diesen Vorschlag gibt es nicht mehr.".to_string()
    } else {
        text
    }
}

pub fn liste_von(
    state: &AppState,
    notiz: &str,
    text: Option<&str>,
) -> Result<VorschlagListe, String> {
    nv::liste_fuer(&aktueller_vault(state)?, &ziel_von(notiz)?, text).map_err(fehler)
}

pub fn kommentieren_von(
    state: &AppState,
    notiz: &str,
    text: Option<&str>,
    anker: Option<Anker>,
    kommentar: &str,
) -> Result<String, String> {
    let a = nv::kommentieren_fuer(
        &aktueller_vault(state)?,
        &ziel_von(notiz)?,
        text,
        &NeuerKommentar {
            anker,
            text: kommentar.into(),
        },
        nv::VON_NUTZER,
        None,
    )
    .map_err(fehler)?;
    Ok(a.ids[0].to_string())
}

/// `ids` empty: all open suggestions.
pub fn annehmen_von(
    state: &AppState,
    notiz: &str,
    ids: &[String],
    text: &str,
) -> Result<Annahme, String> {
    let ids = ids
        .iter()
        .map(|t| id_von(t))
        .collect::<Result<Vec<_>, _>>()?;
    let ids = (!ids.is_empty()).then_some(ids.as_slice());
    nv::annehmen(&aktueller_vault(state)?, id_von(notiz)?, ids, text).map_err(fehler)
}

pub fn entscheiden_von(
    state: &AppState,
    notiz: &str,
    zu: &str,
    was: Entscheidung,
) -> Result<(), String> {
    nv::entscheiden_fuer(
        &aktueller_vault(state)?,
        &ziel_von(notiz)?,
        id_von(zu)?,
        was,
    )
    .map_err(fehler)
}

pub fn antworten_von(state: &AppState, notiz: &str, zu: &str, text: &str) -> Result<(), String> {
    nv::antworten_fuer(
        &aktueller_vault(state)?,
        &ziel_von(notiz)?,
        id_von(zu)?,
        text,
        nv::VON_NUTZER,
    )
    .map(|_| ())
    .map_err(fehler)
}

#[tauri::command]
pub async fn notiz_vorschlaege(
    state: State<'_, AppState>,
    notiz: String,
    text: Option<String>,
) -> Result<VorschlagListe, String> {
    liste_von(&state, &notiz, text.as_deref())
}

#[tauri::command]
pub async fn notiz_vorschlag_kommentieren(
    state: State<'_, AppState>,
    notiz: String,
    text: Option<String>,
    anker: Option<Anker>,
    kommentar: String,
) -> Result<String, String> {
    kommentieren_von(&state, &notiz, text.as_deref(), anker, &kommentar)
}

#[tauri::command]
pub async fn notiz_vorschlaege_annehmen(
    state: State<'_, AppState>,
    notiz: String,
    ids: Vec<String>,
    text: String,
) -> Result<Annahme, String> {
    annehmen_von(&state, &notiz, &ids, &text)
}

#[tauri::command]
pub async fn notiz_vorschlag_ablehnen(
    state: State<'_, AppState>,
    notiz: String,
    zu: String,
) -> Result<(), String> {
    entscheiden_von(&state, &notiz, &zu, Entscheidung::Ablehnen)
}

#[tauri::command]
pub async fn notiz_vorschlag_zuruecknehmen(
    state: State<'_, AppState>,
    notiz: String,
    zu: String,
) -> Result<(), String> {
    entscheiden_von(&state, &notiz, &zu, Entscheidung::Zuruecknehmen)
}

#[tauri::command]
pub async fn notiz_vorschlag_antworten(
    state: State<'_, AppState>,
    notiz: String,
    zu: String,
    text: String,
) -> Result<(), String> {
    antworten_von(&state, &notiz, &zu, &text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::notiz_vorschlaege::{Anker, NeuerVorschlag, Sorte, Status};
    use lern_core::{notizen, Vault};

    #[test]
    fn a_suggestion_goes_from_the_list_to_taken_and_back() {
        let state = AppState::default();
        assert_eq!(
            liste_von(&state, "x", None).unwrap_err(),
            "Es ist kein Vault geöffnet."
        );
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let n = notizen::anlegen(&v, "Seite", None, &[], &[]).unwrap();
        notizen::speichern(&v, n.id, "Die Masse ist träge.", &n.stand).unwrap();
        let a = nv::vorschlagen(
            &v,
            n.id,
            &[NeuerVorschlag {
                anker: Anker::neu("träge", None, None),
                ersatz: "schwer".into(),
                grund: "Genauer.".into(),
                sorte: Sorte::Stil,
            }],
            nv::VON_MCP,
            None,
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();
        let notiz = n.id.to_string();
        let vid = a.ids[0].to_string();

        // The editor's text counts, also unsaved.
        let l = liste_von(&state, &notiz, Some("Ganz neu: träge.")).unwrap();
        assert_eq!(l.eintraege[0].stelle.unwrap().von, 10);
        antworten_von(&state, &notiz, &vid, "Warum?").unwrap();

        let t = annehmen_von(&state, &notiz, &[], "Die Masse ist träge.").unwrap();
        assert_eq!(t.text, "Die Masse ist schwer.");
        assert_eq!((t.ersetzungen[0].von, t.ersetzungen[0].bis), (14, 19));
        let l = liste_von(&state, &notiz, Some(&t.text)).unwrap();
        assert_eq!(l.eintraege[0].status, Status::Angenommen);
        assert_eq!(l.eintraege[0].antworten[0].von, "nutzer");

        entscheiden_von(&state, &notiz, &vid, Entscheidung::Zuruecknehmen).unwrap();
        entscheiden_von(&state, &notiz, &vid, Entscheidung::Ablehnen).unwrap();
        let l = liste_von(&state, &notiz, None).unwrap();
        assert_eq!(l.eintraege[0].status, Status::Abgelehnt);

        assert_eq!(
            annehmen_von(&state, &notiz, &[Id::new().to_string()], "x").unwrap_err(),
            "Diesen Vorschlag gibt es nicht mehr."
        );
        assert_eq!(
            liste_von(&state, &Id::new().to_string(), None).unwrap_err(),
            "Diese Notiz gibt es nicht mehr."
        );
        assert_eq!(
            antworten_von(&state, "kaputt", &vid, "x").unwrap_err(),
            "Ungültige ID: kaputt"
        );
    }

    #[test]
    fn md_file_path_comments_work_through_tauri_commands() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();

        let pfad = "vault-a/Physik/Mechanik.md";
        let text = "Der Impuls bleibt erhalten.";
        let kid = kommentieren_von(
            &state,
            pfad,
            Some(text),
            Some(Anker::neu("Impuls", None, None)),
            "Formel ergänzen?",
        )
        .unwrap();

        let l = liste_von(&state, pfad, Some(text)).unwrap();
        assert_eq!(l.eintraege.len(), 1);
        assert_eq!(l.eintraege[0].id.to_string(), kid);
        assert_eq!(l.eintraege[0].stelle.unwrap().von, 4);

        antworten_von(&state, pfad, &kid, "Ja, p = m * v.").unwrap();
        entscheiden_von(&state, pfad, &kid, Entscheidung::Ablehnen).unwrap();
        let l = liste_von(&state, pfad, Some(text)).unwrap();
        assert_eq!(l.eintraege[0].status, Status::Erledigt);
        assert_eq!(l.eintraege[0].antworten.len(), 1);
    }
}
