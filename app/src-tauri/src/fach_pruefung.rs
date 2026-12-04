//! The tabs "Prüfung" and "Karten" of a subject (0.8.20, S5) as Tauri commands: calculator and
//! form, "Womit wir lernen", the proposals to keep exams back, sorting the cards, marking a card to
//! improve and the tutor's new versions. All rules live in `lern_core`; this only translates.

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset, Local};
use lern_core::fachformat::{
    self, Aufsparen, Entscheidung, Form, Lernmittel, LernmittelZeile, Schreibweise, Zweck,
};
use lern_core::karten::bearbeiten::KarteGespeichert;
use lern_core::karten::liste::{self, KartenZeile, Sortierung};
use lern_core::karten::verbessern::{self, Vorschlag, ZumVerbessern};
use lern_core::{bearbeiten, heute};
use tauri::State;

use crate::{aktueller_vault, bearbeiten_err, parse_id, with_vault, AppState};

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

pub fn taschenrechner_setzen_von(
    state: &AppState,
    fach_id: &str,
    erlaubt: Option<bool>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_taschenrechner(&vault, fach_id, erlaubt).map_err(bearbeiten_err)
}

/// The switches of 0.8.21 (A3): exercise sheets of the subject to understand or to master, and
/// whose notation; `None` removes the line. `lern_core` logs every change.
pub fn uebung_zweck_setzen_von(
    state: &AppState,
    fach_id: &str,
    zweck: Option<Zweck>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_uebung_zweck(&vault, fach_id, zweck).map_err(bearbeiten_err)
}

pub fn notation_setzen_von(
    state: &AppState,
    fach_id: &str,
    notation: Option<Schreibweise>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_notation(&vault, fach_id, notation).map_err(bearbeiten_err)
}

/// The switch of one exercise sheet; `None` lets the subject's apply again.
pub fn blatt_zweck_setzen_von(
    state: &AppState,
    blatt: &str,
    zweck: Option<Zweck>,
) -> Result<(), String> {
    let blatt = parse_id(blatt)?;
    with_vault(state, |v| fachformat::setze_zweck(v, blatt, None, zweck))
}

pub fn form_setzen_von(state: &AppState, fach_id: &str, form: &Form) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_form(&vault, fach_id, form).map_err(bearbeiten_err)
}

pub fn lernmittel_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach_id: &str,
) -> Result<Vec<LernmittelZeile>, String> {
    let fach = parse_id(fach_id)?;
    with_vault(state, |v| {
        fachformat::lernmittel_liste(v, fach, heute::lerntag(jetzt))
    })
}

pub fn lernmittel_setzen_von(
    state: &AppState,
    fach_id: &str,
    datei: &str,
    entscheidung: Entscheidung,
    text: Option<String>,
) -> Result<(), String> {
    let l = Lernmittel {
        fach: parse_id(fach_id)?,
        datei: parse_id(datei)?,
        entscheidung,
        text,
    };
    with_vault(state, |v| fachformat::entscheiden(v, &l, None))
}

/// Open proposals to keep exams of this subject back, oldest first.
pub fn aufsparen_offen_von(state: &AppState, fach_id: &str) -> Result<Vec<Aufsparen>, String> {
    let fach = parse_id(fach_id)?;
    let alle = with_vault(state, fachformat::aufsparen_offen)?;
    Ok(alle.into_iter().filter(|a| a.fach == fach).collect())
}

pub fn aufsparen_entscheiden_von(
    state: &AppState,
    vorschlag: &str,
    uebernehmen: bool,
) -> Result<(), String> {
    let id = parse_id(vorschlag)?;
    with_vault(state, |v| {
        if uebernehmen {
            fachformat::aufsparen_uebernehmen(v, id)
        } else {
            fachformat::aufsparen_lassen(v, id)
        }
    })
}

/// The cards of a subject in the order of the button "Sortiert", only `art` if given.
pub fn karten_geordnet_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach_id: &str,
    nach: Sortierung,
    art: Option<&str>,
) -> Result<Vec<KartenZeile>, String> {
    with_vault(state, |v| {
        let zeilen = liste::liste(v, fach_id, heute::lerntag(jetzt))?;
        Ok(liste::ordnen(zeilen, nach, art))
    })
}

pub fn karte_markieren_von(
    state: &AppState,
    karte: &str,
    grund: &str,
    sitzung: Option<&str>,
) -> Result<(), String> {
    with_vault(state, |v| {
        fachformat::karte_markieren(v, karte, grund, sitzung)
    })
}

/// The marked cards of a subject and, if any can be changed, the task for the tutor.
#[derive(Debug, serde::Serialize)]
pub struct ZumVerbessernSeite {
    pub karten: Vec<ZumVerbessern>,
    pub auftrag: Option<String>,
}

pub fn zum_verbessern_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach_id: &str,
) -> Result<ZumVerbessernSeite, String> {
    with_vault(state, |v| {
        let karten = verbessern::zum_verbessern(v, fach_id, heute::lerntag(jetzt))?;
        let auftrag = verbessern::auftrag(&karten);
        Ok(ZumVerbessernSeite { karten, auftrag })
    })
}

pub fn vorschlaege_lesen_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach_id: &str,
    antwort: &str,
) -> Result<Vec<Vorschlag>, String> {
    with_vault(state, |v| {
        let karten = verbessern::zum_verbessern(v, fach_id, heute::lerntag(jetzt))?;
        verbessern::vorschlaege_lesen(v, &karten, antwort)
    })
}

/// Takes the new version (`felder`), or leaves it when `felder` is `None`.
pub fn verbessern_entscheiden_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    karte: &str,
    stand: &str,
    felder: Option<&BTreeMap<String, String>>,
) -> Result<Option<KarteGespeichert>, String> {
    with_vault(state, |v| match felder {
        Some(f) => verbessern::uebernehmen(v, karte, stand, f, heute::lerntag(jetzt)).map(Some),
        None => fachformat::karte_verbessert(v, karte, false).map(|()| None),
    })
}

#[tauri::command]
pub async fn taschenrechner_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    erlaubt: Option<bool>,
) -> Result<(), String> {
    taschenrechner_setzen_von(&state, &fach_id, erlaubt)
}

#[tauri::command]
pub async fn uebung_zweck_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    zweck: Option<Zweck>,
) -> Result<(), String> {
    uebung_zweck_setzen_von(&state, &fach_id, zweck)
}

#[tauri::command]
pub async fn notation_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    notation: Option<Schreibweise>,
) -> Result<(), String> {
    notation_setzen_von(&state, &fach_id, notation)
}

#[tauri::command]
pub async fn blatt_zweck_setzen(
    state: State<'_, AppState>,
    blatt: String,
    zweck: Option<Zweck>,
) -> Result<(), String> {
    blatt_zweck_setzen_von(&state, &blatt, zweck)
}

#[tauri::command]
pub async fn form_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    form: Form,
) -> Result<(), String> {
    form_setzen_von(&state, &fach_id, &form)
}

#[tauri::command]
pub async fn lernmittel_liste(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<LernmittelZeile>, String> {
    lernmittel_am(&state, jetzt(), &fach_id)
}

#[tauri::command]
pub async fn lernmittel_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    datei: String,
    entscheidung: Entscheidung,
    text: Option<String>,
) -> Result<(), String> {
    lernmittel_setzen_von(&state, &fach_id, &datei, entscheidung, text)
}

#[tauri::command]
pub async fn aufsparen_offen(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<Aufsparen>, String> {
    aufsparen_offen_von(&state, &fach_id)
}

#[tauri::command]
pub async fn aufsparen_entscheiden(
    state: State<'_, AppState>,
    vorschlag: String,
    uebernehmen: bool,
) -> Result<(), String> {
    aufsparen_entscheiden_von(&state, &vorschlag, uebernehmen)
}

#[tauri::command]
pub async fn karten_geordnet(
    state: State<'_, AppState>,
    fach_id: String,
    nach: Sortierung,
    art: Option<String>,
) -> Result<Vec<KartenZeile>, String> {
    karten_geordnet_am(&state, jetzt(), &fach_id, nach, art.as_deref())
}

#[tauri::command]
pub async fn karte_markieren(
    state: State<'_, AppState>,
    karte: String,
    grund: String,
    sitzung: Option<String>,
) -> Result<(), String> {
    karte_markieren_von(&state, &karte, &grund, sitzung.as_deref())
}

#[tauri::command]
pub async fn karten_zum_verbessern(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<ZumVerbessernSeite, String> {
    zum_verbessern_am(&state, jetzt(), &fach_id)
}

#[tauri::command]
pub async fn karten_vorschlaege_lesen(
    state: State<'_, AppState>,
    fach_id: String,
    antwort: String,
) -> Result<Vec<Vorschlag>, String> {
    vorschlaege_lesen_am(&state, jetzt(), &fach_id, &antwort)
}

#[tauri::command]
pub async fn karte_verbessern_entscheiden(
    state: State<'_, AppState>,
    karte: String,
    stand: String,
    felder: Option<BTreeMap<String, String>>,
) -> Result<Option<KarteGespeichert>, String> {
    verbessern_entscheiden_am(&state, jetzt(), &karte, &stand, felder.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::objekte::{self, Typ};
    use lern_core::Vault;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-02T12:00:00+01:00").unwrap()
    }

    /// Testpunkte 22, 23 and 25 through the commands.
    #[test]
    fn exam_tab_and_cards_through_the_commands() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "T3", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let ordner = fach.path.parent().unwrap().to_path_buf();
        let pruefung = lern_core::Id::new();
        std::fs::create_dir_all(ordner.join("pruefungen")).unwrap();
        std::fs::write(
            ordner.join("pruefungen").join(format!("{pruefung}-ws.md")),
            format!(
                "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\nfach: {fach_id}\ntitel: WS 24\n\
                 art: pruefung\ndatum: 2025-01-27\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n---\n"
            ),
        )
        .unwrap();
        let karte = objekte::create(&vault, Typ::Karte, "Karte", fach.id()).unwrap();
        let karte_id = karte.id().unwrap().to_string();
        std::fs::write(
            &karte.path,
            format!(
                "---\nid: {karte_id}\ntyp: karte\nschema: 1\ntitel: Karte\nfach: {fach_id}\n\
                 art: formel\n---\n:::frage\nBorn-Regel\n:::\n\n:::loesung\n$$P = |a|^2$$\n:::\n"
            ),
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        // Calculator and form change the details, a file goes to "nicht".
        taschenrechner_setzen_von(&state, &fach_id, Some(true)).unwrap();
        let form = Form {
            art: Some("schriftlich".into()),
            dauer: Some(90),
            ..Form::default()
        };
        form_setzen_von(&state, &fach_id, &form).unwrap();
        let doc = lern_core::frontmatter::read(&fach.path).unwrap();
        let a = lern_core::angaben::lies(&doc).unwrap();
        assert_eq!((a.taschenrechner, a.form), (Some(true), Some(form)));
        let l = lernmittel_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!((l.len(), l[0].entscheidung), (1, None));
        lernmittel_setzen_von(
            &state,
            &fach_id,
            &pruefung.to_string(),
            Entscheidung::Nicht,
            None,
        )
        .unwrap();
        let l = lernmittel_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!(l[0].entscheidung, Some(Entscheidung::Nicht));

        // A proposal to keep back is only shown until it is decided.
        let fid = fach.id().unwrap();
        fachformat::aufsparen_vorschlagen(&vault, fid, &[pruefung], None, Some("bruecke")).unwrap();
        let offen = aufsparen_offen_von(&state, &fach_id).unwrap();
        assert_eq!(offen.len(), 1);
        assert!(
            aufsparen_offen_von(&state, &lern_core::Id::new().to_string())
                .unwrap()
                .is_empty()
        );
        aufsparen_entscheiden_von(&state, &offen[0].vorschlag.to_string(), true).unwrap();
        assert!(aufsparen_offen_von(&state, &fach_id).unwrap().is_empty());

        // Cards: sorted list, a mark, the task, the answer and taking it.
        let z = karten_geordnet_am(
            &state,
            jetzt(),
            &fach_id,
            Sortierung::Wackelig,
            Some("formel"),
        )
        .unwrap();
        assert_eq!(z.len(), 1);
        assert!(
            karten_geordnet_am(&state, jetzt(), &fach_id, Sortierung::Thema, Some("mc"))
                .unwrap()
                .is_empty()
        );
        assert!(karte_markieren_von(&state, &karte_id, " ", None).is_err());
        karte_markieren_von(&state, &karte_id, "zu knapp", None).unwrap();
        let seite = zum_verbessern_am(&state, jetzt(), &fach_id).unwrap();
        assert_eq!(seite.karten.len(), 1);
        assert!(seite.auftrag.unwrap().contains("zu knapp"));
        let antwort = format!(r#"[{{"karte":"{karte_id}","felder":{{"frage":"Born-Regel: P"}}}}]"#);
        let v = vorschlaege_lesen_am(&state, jetzt(), &fach_id, &antwort).unwrap();
        assert!(v[0].fehler.is_none());
        let stand = &seite.karten[0].vorher.stand;
        let g = verbessern_entscheiden_am(&state, jetzt(), &karte_id, stand, Some(&v[0].felder))
            .unwrap();
        assert!(g.is_some());
        assert!(zum_verbessern_am(&state, jetzt(), &fach_id)
            .unwrap()
            .karten
            .is_empty());
        // Leaving needs a mark.
        assert!(verbessern_entscheiden_am(&state, jetzt(), &karte_id, "", None).is_err());
    }

    /// The switches of 0.8.21 (A3): subject, notation and one sheet, each logged by the core.
    #[test]
    fn switches_of_subject_and_sheet_through_the_commands() {
        let state = AppState::default();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let blatt = lern_core::blatt::blatt_schreiben(
            &vault,
            &lern_core::blatt::BlattEingabe {
                fach: fach_id.clone(),
                titel: Some("Blatt 8".into()),
                ..Default::default()
            },
        )
        .unwrap();
        open_vault(&state, dir.path()).unwrap();

        uebung_zweck_setzen_von(&state, &fach_id, Some(Zweck::Verstehen)).unwrap();
        notation_setzen_von(&state, &fach_id, Some(Schreibweise::Eigen)).unwrap();
        let doc = lern_core::frontmatter::read(&fach.path).unwrap();
        assert_eq!(fachformat::uebung_zweck(&doc), Zweck::Verstehen);
        assert_eq!(fachformat::schreibweise(&doc), Schreibweise::Eigen);

        blatt_zweck_setzen_von(&state, &blatt, Some(Zweck::Koennen)).unwrap();
        let heute = heute::lerntag(jetzt());
        let b = lern_core::blatt::blaetter(&vault, &fach_id, heute).unwrap();
        assert_eq!(b[0].zweck, Zweck::Koennen, "the sheet's own switch wins");
        blatt_zweck_setzen_von(&state, &blatt, None).unwrap();
        let b = lern_core::blatt::blaetter(&vault, &fach_id, heute).unwrap();
        assert_eq!(
            b[0].zweck,
            Zweck::Verstehen,
            "removed: the subject's applies again"
        );
        assert!(blatt_zweck_setzen_von(&state, "kein-blatt", None).is_err());
    }
}
