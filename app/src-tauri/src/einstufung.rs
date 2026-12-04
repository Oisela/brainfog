//! Tauri commands for the placement test of a topic (`docs/format/einstufung.md`). The same core
//! functions as the MCP tools `einstufung_fragen` and `einstufung_auswerten`.

use chrono::Local;
use lern_core::einstufung::{
    self, EingabeGeprueft, Einstufung, EinstufungsAntwort, EinstufungsErgebnis,
};
use tauri::State;

use crate::{aktueller_vault, AppState};

pub fn einstufung_fragen_von(state: &AppState, thema: &str) -> Result<Einstufung, String> {
    let vault = aktueller_vault(state)?;
    einstufung::fragen(&vault, thema, Local::now().fixed_offset()).map_err(|e| e.to_string())
}

pub fn einstufung_eingabe_pruefen_von(
    state: &AppState,
    thema: &str,
    frage: &str,
    eingabe: &str,
) -> Result<EingabeGeprueft, String> {
    let vault = aktueller_vault(state)?;
    einstufung::eingabe_pruefen(&vault, thema, frage, eingabe, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

pub fn einstufung_auswerten_von(
    state: &AppState,
    thema: &str,
    antworten: &[EinstufungsAntwort],
) -> Result<EinstufungsErgebnis, String> {
    let vault = aktueller_vault(state)?;
    einstufung::auswerten(&vault, thema, antworten, Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

// async: reads the brain, the cards and the tasks of the vault.
#[tauri::command]
pub async fn einstufung_fragen(
    state: State<'_, AppState>,
    thema: String,
) -> Result<Einstufung, String> {
    einstufung_fragen_von(&state, &thema)
}

#[tauri::command]
pub async fn einstufung_eingabe_pruefen(
    state: State<'_, AppState>,
    thema: String,
    frage: String,
    eingabe: String,
) -> Result<EingabeGeprueft, String> {
    einstufung_eingabe_pruefen_von(&state, &thema, &frage, &eingabe)
}

// async: appends one line per node to `fortschritt/`.
#[tauri::command]
pub async fn einstufung_auswerten(
    state: State<'_, AppState>,
    thema: String,
    antworten: Vec<EinstufungsAntwort>,
) -> Result<EinstufungsErgebnis, String> {
    einstufung_auswerten_von(&state, &thema, &antworten)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::einstufung::Einschaetzung;
    use lern_core::objekte::{self, Typ};
    use lern_core::{Id, Vault};

    #[test]
    fn without_a_vault_it_says_so() {
        let state = AppState::default();
        assert!(einstufung_fragen_von(&state, "x")
            .unwrap_err()
            .contains("kein Vault"));
    }

    #[test]
    fn asks_and_refuses_through_the_core() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Optik", None)
            .unwrap()
            .id()
            .unwrap();
        let thema = objekte::create(&vault, Typ::Thema, "Linsen", Some(fach))
            .unwrap()
            .id()
            .unwrap()
            .to_string();
        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();

        let e = einstufung_fragen_von(&state, &thema).unwrap();
        assert_eq!(e.thema.titel, "Linsen");
        assert!(e.fragen.is_empty());
        assert!(einstufung_fragen_von(&state, "kein-thema")
            .unwrap_err()
            .contains("Thema"));
        assert!(einstufung_eingabe_pruefen_von(&state, &thema, "karte:x", "1").is_err());
        // Nothing answered: nothing to place, nothing written.
        assert!(einstufung_auswerten_von(&state, &thema, &[]).is_err());
    }

    #[test]
    fn asks_checks_and_evaluates_a_calculation() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = Vault::init(tmp.path()).unwrap();
        vault.set_device("pc").unwrap();
        let f = objekte::create(&vault, Typ::Fach, "Optik", None).unwrap();
        let fach = f.id().unwrap();
        let ordner = f.path.parent().unwrap();
        let thema_id = objekte::create(&vault, Typ::Thema, "Linsen", Some(fach))
            .unwrap()
            .id()
            .unwrap();
        let thema = thema_id.to_string();
        let knoten_id = Id::new();
        std::fs::create_dir_all(vault.path("knoten")).unwrap();
        std::fs::write(
            vault.path("knoten").join(format!("{knoten_id}.md")),
            format!(
                "---\nid: {knoten_id}\ntyp: knoten\nschema: 1\ntitel: Brennweite\nfach: {fach}\nthemen: [{thema}]\n---\n"
            ),
        )
        .unwrap();
        let aufgabe_id = Id::new();
        let lektionen_dir = ordner.join("lektionen");
        std::fs::create_dir_all(&lektionen_dir).unwrap();
        std::fs::write(
            lektionen_dir.join(format!("{aufgabe_id}.md")),
            format!(
                "---\nid: {aufgabe_id}\ntyp: lektion\nschema: 1\ntitel: Übung Brennweite\nfach: {fach}\nthema: {thema}\nrolle: uebung\nknoten: [{knoten_id}]\n---\n## Rechnen {{#s-rechnen}}\n\n:::frage\nWie groß ist f?\n```antwort\nart: zahl\nwert: 2\neinheit: m\n```\n:::\n\n:::loesung\n$f = 2\\,\\mathrm{{m}}$\n:::\n"
            ),
        )
        .unwrap();

        let state = AppState::default();
        open_vault(&state, tmp.path()).unwrap();

        let e = einstufung_fragen_von(&state, &thema).unwrap();
        assert_eq!(e.fragen.len(), 1);
        let frage_id = &e.fragen[0].id;
        assert!(e.fragen[0].eingabe);

        // Immediate check: wrong unit gives unreadable/error message, right unit gives gekonnt.
        let falsch = einstufung_eingabe_pruefen_von(&state, &thema, frage_id, "7 kg").unwrap();
        assert_eq!(falsch.ergebnis, None);
        assert!(falsch.meldung.is_some());

        let richtig = einstufung_eingabe_pruefen_von(&state, &thema, frage_id, "2 m").unwrap();
        assert_eq!(richtig.ergebnis, Some(Einschaetzung::Gekonnt));

        // Auswerten appends result to fortschritt:
        let antwort = EinstufungsAntwort {
            frage: frage_id.clone(),
            eingabe: Some("2 m".into()),
            ..Default::default()
        };
        let r = einstufung_auswerten_von(&state, &thema, &[antwort]).unwrap();
        assert_eq!(r.knoten.len(), 1);
        assert_eq!(r.knoten[0].id, knoten_id);
        assert_eq!(r.knoten[0].ergebnis, Einschaetzung::Gekonnt);
        assert!(r.knoten[0].geprueft);
    }
}
