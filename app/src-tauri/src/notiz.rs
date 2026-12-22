//! The note of a topic as Tauri commands. Which file is "the" note and how it is written is
//! decided in `lern_core::notiz`.

use lern_core::{notiz, Id};
use serde::Serialize;
use tauri::State;

use crate::{aktueller_vault, AppState};

fn thema_id(text: &str) -> Result<Id, String> {
    text.trim()
        .parse()
        .map_err(|_| format!("Ungültige Thema-ID: {text}"))
}

fn notiz_err(e: lern_core::Error) -> String {
    if let lern_core::Error::NotizKonflikt(pfade) = &e {
        return format!(
            "Die Notiz zu diesem Thema hat Konfliktmarken aus dem Sync ({}). Bitte den Konflikt zuerst lösen, sonst bliebe ihr Text unsichtbar.",
            pfade.join(", ")
        );
    }
    let text = e.to_string();
    if text.contains("no thema with id") {
        "Dieses Thema gibt es nicht.".to_string()
    } else {
        text
    }
}

/// Text of the topic's note; empty if it has none yet.
pub fn notiz_lesen_von(state: &AppState, thema: &str) -> Result<String, String> {
    let id = thema_id(thema)?;
    let vault = aktueller_vault(state)?;
    Ok(notiz::notiz_lesen(&vault, id)
        .map_err(notiz_err)?
        .map(|n| n.text)
        .unwrap_or_default())
}

/// The note as the app shows it: the text and how many further single-topic notes exist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotizStand {
    /// `None` if the topic has no note yet; with it the note opens as a whole page.
    pub id: Option<Id>,
    /// Empty if the topic has no note yet.
    pub text: String,
    /// Identifies `text`; writing needs it back, so a change from outside is not overwritten.
    pub stand: String,
    /// Further notes about only this topic that are not shown (e.g. from a second device).
    pub weitere: usize,
}

/// Text of the topic's note plus the count of further notes, for a hint in the app.
pub fn notiz_laden_von(state: &AppState, thema: &str) -> Result<NotizStand, String> {
    let id = thema_id(thema)?;
    let vault = aktueller_vault(state)?;
    Ok(notiz::notiz_lesen(&vault, id)
        .map_err(notiz_err)?
        .map(|n| NotizStand {
            id: Some(n.id),
            text: n.text,
            stand: n.stand,
            weitere: n.weitere,
        })
        .unwrap_or_else(|| NotizStand {
            id: None,
            text: String::new(),
            stand: notiz::stand_ohne_notiz(),
            weitere: 0,
        }))
}

/// What writing did; the same shape as `NotizGespeichert` of a page, without the nodes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum NotizGeschrieben {
    /// The text is in the file; `stand` is the new state.
    Ok { stand: String },
    /// Nothing was written: the file holds another text than the one `stand` belonged to.
    Geaendert { text: String, stand: String },
}

/// Saves the text unless the note changed since `stand`; the first non-empty text creates it.
pub fn notiz_schreiben_von(
    state: &AppState,
    thema: &str,
    text: &str,
    stand: &str,
) -> Result<NotizGeschrieben, String> {
    let id = thema_id(thema)?;
    crate::schutz::pruefe_text(text)?;
    let vault = aktueller_vault(state)?;
    Ok(
        match notiz::notiz_schreiben(&vault, id, text, stand).map_err(notiz_err)? {
            notiz::NotizGeschrieben::Ok(n) => NotizGeschrieben::Ok {
                stand: n.map_or_else(notiz::stand_ohne_notiz, |n| n.stand),
            },
            notiz::NotizGeschrieben::Geaendert { text, stand } => {
                NotizGeschrieben::Geaendert { text, stand }
            }
        },
    )
}

// async: finding the note walks `notizen/` and the subjects, which must not block the window.

#[tauri::command]
pub async fn notiz_lesen(state: State<'_, AppState>, thema_id: String) -> Result<String, String> {
    notiz_lesen_von(&state, &thema_id)
}

#[tauri::command]
pub async fn notiz_laden(
    state: State<'_, AppState>,
    thema_id: String,
) -> Result<NotizStand, String> {
    notiz_laden_von(&state, &thema_id)
}

#[tauri::command]
pub async fn notiz_schreiben(
    state: State<'_, AppState>,
    thema_id: String,
    text: String,
    stand: String,
) -> Result<NotizGeschrieben, String> {
    notiz_schreiben_von(&state, &thema_id, &text, &stand)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::objekte::{self, Typ};
    use lern_core::Vault;

    #[test]
    fn note_roundtrip_through_the_commands() {
        let state = AppState::default();
        assert!(notiz_lesen_von(&state, &Id::new().to_string()).is_err());

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Federn", fach.id()).unwrap();
        let tid = thema.id().unwrap().to_string();
        open_vault(&state, dir.path()).unwrap();

        assert_eq!(notiz_lesen_von(&state, &tid).unwrap(), "");
        assert_eq!(notiz_laden_von(&state, &tid).unwrap().text, "");
        let leer = notiz_laden_von(&state, &tid).unwrap().stand;
        let NotizGeschrieben::Ok { stand: neu } =
            notiz_schreiben_von(&state, &tid, "Hookesches Gesetz\n", &leer).unwrap()
        else {
            panic!("expected a write");
        };
        assert_eq!(
            notiz_lesen_von(&state, &tid).unwrap(),
            "Hookesches Gesetz\n"
        );

        let stand = notiz_laden_von(&state, &tid).unwrap();
        assert!(stand.id.is_some());
        assert_eq!(stand.text, "Hookesches Gesetz\n");
        assert_eq!(stand.weitere, 0);
        assert_eq!(stand.stand, neu);

        // Written from an old state (a sync came in between): nothing is overwritten.
        assert_eq!(
            notiz_schreiben_von(&state, &tid, "veraltet\n", &leer).unwrap(),
            NotizGeschrieben::Geaendert {
                text: "Hookesches Gesetz\n".into(),
                stand: neu,
            }
        );
        assert_eq!(
            notiz_lesen_von(&state, &tid).unwrap(),
            "Hookesches Gesetz\n"
        );

        assert_eq!(
            notiz_lesen_von(&state, "kaputt").unwrap_err(),
            "Ungültige Thema-ID: kaputt"
        );
        assert_eq!(
            notiz_schreiben_von(&state, &Id::new().to_string(), "x", &leer).unwrap_err(),
            "Dieses Thema gibt es nicht."
        );

        // The only note of a topic has conflict markers: named, not shown as empty.
        let zwei = objekte::create(&v, Typ::Thema, "Pendel", fach.id()).unwrap();
        let zid = zwei.id().unwrap();
        std::fs::write(
            v.path("notizen").join("konflikt.md"),
            format!(
                "---\nid: {}\ntyp: notiz\n<<<<<<< HEAD\ntitel: A\n=======\ntitel: B\n>>>>>>> x\nthemen: [{zid}]\n---\nalt\n",
                Id::new()
            ),
        )
        .unwrap();
        let err = notiz_lesen_von(&state, &zid.to_string()).unwrap_err();
        assert!(
            err.starts_with("Die Notiz zu diesem Thema hat Konfliktmarken"),
            "{err}"
        );
        assert!(err.contains("notizen/konflikt.md"), "{err}");
    }
}
