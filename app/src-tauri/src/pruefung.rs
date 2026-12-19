//! Thin Tauri bridge for v0.9 exam flows (`P1` past-exam PDF import & outlook × brain gaps,
//! `P3` oral exam Feynman examiner mode & crash-safe written-exam drafts).
//! All validation, spoiler protection, atomic storage and prompt rules stay in `lern_core`.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::altpruefung_import::{self, AusblickLuecke, ImportEntwurf, ImportErgebnis};
use lern_core::dialog::{Bitte, Nachricht, Wahl};
use lern_core::pruefung_muendlich::{
    self, MuendlichFrage, MuendlichKonfig, MuendlichProtokoll, ProbeEntwurf, ThemaBewertung,
};
use lern_core::rubrik::{self, KonsensErgebnis, RubrikErgebnis, RubrikPunkt, RubrikUrteil};
use lern_core::verbindungen::Tutor;
use lern_ki_http::bezahlt;
use serde::Deserialize;
use tauri::State;

use crate::tutor::TutorState;
use crate::{aktueller_vault, parse_id, verbindungen, with_vault, AppState};

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

/// One turn sent to the oral examiner model.
#[derive(Debug, Clone, Deserialize)]
pub struct MuendlichNachricht {
    pub rolle: String,
    pub text: String,
}

pub fn import_vorschau_von(entwurf: &ImportEntwurf) -> Result<ImportEntwurf, String> {
    altpruefung_import::entwurf_pruefen(entwurf).map_err(|e| e.to_string())?;
    Ok(altpruefung_import::entwurf_fuer_vorschau(entwurf))
}

pub fn import_speichern_von(
    state: &AppState,
    entwurf: &ImportEntwurf,
) -> Result<ImportErgebnis, String> {
    with_vault(state, |v| altpruefung_import::import_speichern(v, entwurf))
}

pub fn ausblick_luecken_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach_id: &str,
) -> Result<Vec<AusblickLuecke>, String> {
    with_vault(state, |v| {
        altpruefung_import::ausblick_mit_luecken(v, fach_id, jetzt)
    })
}

pub fn muendlich_starten_von(state: &AppState, konfig: &MuendlichKonfig) -> Result<String, String> {
    with_vault(state, |v| {
        pruefung_muendlich::sitzung_starten(v, konfig).map(|id| id.to_string())
    })
}

pub fn muendlich_frage_von(
    state: &AppState,
    sitzung_id: &str,
    frage: &MuendlichFrage,
) -> Result<(), String> {
    let id = parse_id(sitzung_id)?;
    with_vault(state, |v| pruefung_muendlich::frage_eintragen(v, id, frage))
}

pub fn muendlich_ergebnis_von(
    state: &AppState,
    sitzung_id: &str,
    fach: &str,
    dauer_s: u64,
    themen: &[ThemaBewertung],
    fazit: Option<&str>,
) -> Result<(), String> {
    let id = parse_id(sitzung_id)?;
    with_vault(state, |v| {
        pruefung_muendlich::ergebnis_eintragen(v, id, fach, dauer_s, themen, fazit)
    })
}

pub fn muendlich_protokolle_von(
    state: &AppState,
    fach: Option<&str>,
) -> Result<Vec<MuendlichProtokoll>, String> {
    with_vault(state, |v| pruefung_muendlich::protokolle_lesen(v, fach))
}

pub fn probe_entwurf_speichern_von(state: &AppState, entwurf: &ProbeEntwurf) -> Result<(), String> {
    with_vault(state, |v| {
        pruefung_muendlich::entwurf_speichern(v, entwurf).map(|_| ())
    })
}

pub fn probe_entwurf_laden_von(
    state: &AppState,
    probe_id: &str,
) -> Result<Option<ProbeEntwurf>, String> {
    with_vault(state, |v| pruefung_muendlich::entwurf_laden(v, probe_id))
}

pub fn probe_entwurf_loeschen_von(state: &AppState, probe_id: &str) -> Result<bool, String> {
    with_vault(state, |v| pruefung_muendlich::entwurf_loeschen(v, probe_id))
}

pub fn rubrik_bewerten_von(
    rubrik: &[RubrikPunkt],
    urteile: &[RubrikUrteil],
) -> Result<RubrikErgebnis, String> {
    rubrik::bewerte_urteile(rubrik, urteile).map_err(|e| e.to_string())
}

pub fn rubrik_konsens_von(
    rubrik: &[RubrikPunkt],
    durchlaeufe: &[Vec<RubrikUrteil>],
) -> Result<KonsensErgebnis, String> {
    rubrik::konsens_urteile(rubrik, durchlaeufe).map_err(|e| e.to_string())
}

fn baue_nachrichten(verlauf: &[MuendlichNachricht]) -> Vec<Nachricht> {
    verlauf
        .iter()
        .filter(|n| !n.text.trim().is_empty())
        .map(|n| {
            if n.rolle == "pruefer" || n.rolle == "assistant" {
                Nachricht::modell(n.text.trim())
            } else {
                Nachricht::nutzer(n.text.trim())
            }
        })
        .collect()
}

#[tauri::command]
pub async fn altpruefung_import_vorschau(entwurf: ImportEntwurf) -> Result<ImportEntwurf, String> {
    import_vorschau_von(&entwurf)
}

#[tauri::command]
pub async fn altpruefung_import_speichern(
    state: State<'_, AppState>,
    entwurf: ImportEntwurf,
) -> Result<ImportErgebnis, String> {
    import_speichern_von(&state, &entwurf)
}

#[tauri::command]
pub async fn ausblick_mit_luecken(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<AusblickLuecke>, String> {
    ausblick_luecken_am(&state, jetzt(), &fach_id)
}

#[tauri::command]
pub async fn muendlich_prompt(konfig: MuendlichKonfig) -> Result<String, String> {
    Ok(pruefung_muendlich::pruefer_prompt(&konfig))
}

#[tauri::command]
pub async fn muendlich_starten(
    state: State<'_, AppState>,
    konfig: MuendlichKonfig,
) -> Result<String, String> {
    muendlich_starten_von(&state, &konfig)
}

#[tauri::command]
pub async fn muendlich_frage_eintragen(
    state: State<'_, AppState>,
    sitzung_id: String,
    frage: MuendlichFrage,
) -> Result<(), String> {
    muendlich_frage_von(&state, &sitzung_id, &frage)
}

#[tauri::command]
pub async fn muendlich_ergebnis_eintragen(
    state: State<'_, AppState>,
    sitzung_id: String,
    fach: String,
    dauer_s: u64,
    themen: Vec<ThemaBewertung>,
    fazit: Option<String>,
) -> Result<(), String> {
    muendlich_ergebnis_von(
        &state,
        &sitzung_id,
        &fach,
        dauer_s,
        &themen,
        fazit.as_deref(),
    )
}

#[tauri::command]
pub async fn muendlich_protokolle(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<Vec<MuendlichProtokoll>, String> {
    muendlich_protokolle_von(&state, fach.as_deref())
}

#[tauri::command]
pub async fn muendlich_ki_zug(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    konfig: MuendlichKonfig,
    verlauf: Vec<MuendlichNachricht>,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let v = verbindungen::fuer(&app, Tutor::Gefuehrt)?;
    let modell = if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    };
    let motor = verbindungen::motor_fuer(&app, &tutor, &v, modell, "low", 1200, false).await?;
    let mut nachrichten = baue_nachrichten(&verlauf);
    if nachrichten.is_empty() {
        nachrichten.push(Nachricht::nutzer(
            "Beginne die mündliche Prüfung mit der ersten offenen Feynman-Frage.",
        ));
    }
    let bitte = Bitte {
        system: pruefung_muendlich::pruefer_prompt(&konfig),
        nachrichten,
        werkzeuge: Vec::new(),
        wahl: Wahl::Auto,
    };
    let mut text = String::new();
    let mut warnungen = Vec::new();
    bezahlt(
        &motor,
        &vault,
        "muendlich_pruefung",
        1,
        None,
        &bitte,
        &mut |teil: &str| text.push_str(teil),
        &mut warnungen,
    )
    .await
    .map_err(|e| e.to_string())?;
    Ok(text.trim().to_string())
}

#[tauri::command]
pub async fn probe_entwurf_speichern(
    state: State<'_, AppState>,
    entwurf: ProbeEntwurf,
) -> Result<(), String> {
    probe_entwurf_speichern_von(&state, &entwurf)
}

#[tauri::command]
pub async fn probe_entwurf_laden(
    state: State<'_, AppState>,
    probe_id: String,
) -> Result<Option<ProbeEntwurf>, String> {
    probe_entwurf_laden_von(&state, &probe_id)
}

#[tauri::command]
pub async fn probe_entwurf_loeschen(
    state: State<'_, AppState>,
    probe_id: String,
) -> Result<bool, String> {
    probe_entwurf_loeschen_von(&state, &probe_id)
}

#[tauri::command]
pub async fn rubrik_bewerten(
    rubrik: Vec<RubrikPunkt>,
    urteile: Vec<RubrikUrteil>,
) -> Result<RubrikErgebnis, String> {
    rubrik_bewerten_von(&rubrik, &urteile)
}

#[tauri::command]
pub async fn rubrik_konsens(
    rubrik: Vec<RubrikPunkt>,
    durchlaeufe: Vec<Vec<RubrikUrteil>>,
) -> Result<KonsensErgebnis, String> {
    rubrik_konsens_von(&rubrik, &durchlaeufe)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use chrono::NaiveDate;
    use lern_core::altpruefung_import::ImportAufgabe;
    use lern_core::objekte::{self, Typ};
    use lern_core::pruefung_muendlich::{MuendlichEingabe, MuendlichStand, PrueferStil};
    use lern_core::Vault;
    use std::collections::BTreeMap;

    fn test_state() -> (tempfile::TempDir, AppState, String) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Quantenmechanik", None).unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        (dir, state, fach_id)
    }

    #[test]
    fn import_vorschau_und_speichern_schuetzen_aufgesparte_aufgaben() {
        let (_dir, state, fach_id) = test_state();
        let entwurf = ImportEntwurf {
            fach: fach_id.clone(),
            titel: "Klausur WS 2025".into(),
            datum: Some(NaiveDate::from_ymd_opt(2025, 2, 10).unwrap()),
            pruefer: Some("Prof. Beispiel".into()),
            dauer_min: Some(90),
            hilfsmittel: vec!["Formelsammlung".into()],
            pdf_pfad: Some("ws2025.pdf".into()),
            aufgespart: true,
            aufgaben: vec![ImportAufgabe {
                nr: "1".into(),
                titel: "Geheimer Titel".into(),
                punkte: 20.0,
                thema: Some("Operatoren".into()),
                pdf_seite: Some(1),
                text: Some("Geheimer Text".into()),
            }],
        };

        let vorschau = import_vorschau_von(&entwurf).unwrap();
        assert!(vorschau.aufgaben[0].titel.is_empty());
        assert_eq!(vorschau.aufgaben[0].text, None);

        let erg = import_speichern_von(&state, &entwurf).unwrap();
        assert!(erg.pruefung.unberuehrt);
        assert!(erg.pfad.is_file());

        let luecken = ausblick_luecken_am(&state, jetzt(), &fach_id).unwrap();
        assert!(luecken.is_empty());
    }

    #[test]
    fn muendlich_sitzung_protokoll_und_probe_entwurf_roundtrip() {
        let (_dir, state, fach_id) = test_state();
        let konfig = MuendlichKonfig {
            fach: fach_id.clone(),
            themen: vec!["Wellenfunktion".into()],
            dauer_min: Some(20),
            stil: PrueferStil::Realistisch,
            eingabe: MuendlichEingabe::Tippen,
            mit_whiteboard: false,
            blindes_los: false,
        };
        let sitzung_id = muendlich_starten_von(&state, &konfig).unwrap();
        muendlich_frage_von(
            &state,
            &sitzung_id,
            &MuendlichFrage {
                nr: 1,
                thema: "Wellenfunktion".into(),
                frage: "Was bedeutet die Normierung?".into(),
                nachfragen: vec!["Warum |psi|^2?".into()],
                abgebrochen: false,
            },
        )
        .unwrap();
        muendlich_ergebnis_von(
            &state,
            &sitzung_id,
            &fach_id,
            420,
            &[ThemaBewertung {
                thema: "Wellenfunktion".into(),
                stand: MuendlichStand::Sitzt,
                grund: "Klar erklärt.".into(),
                muster_antwort: None,
            }],
            Some("Guter Durchgang."),
        )
        .unwrap();

        let protokolle = muendlich_protokolle_von(&state, Some(&fach_id)).unwrap();
        assert_eq!(protokolle.len(), 1);
        assert_eq!(protokolle[0].fragen.len(), 1);
        assert_eq!(protokolle[0].bewertungen[0].stand, MuendlichStand::Sitzt);
        assert_eq!(protokolle[0].fazit.as_deref(), Some("Guter Durchgang."));

        let mut antworten = BTreeMap::new();
        antworten.insert("1".into(), "Integral |psi|^2 dx = 1".into());
        let entwurf = ProbeEntwurf {
            probe_id: "probe_42".into(),
            antworten,
            flaggen: vec!["1".into()],
            fertig: vec![],
            gespeichert_am: "2026-12-19T06:00:00+01:00".into(),
        };
        probe_entwurf_speichern_von(&state, &entwurf).unwrap();
        assert_eq!(
            probe_entwurf_laden_von(&state, "probe_42").unwrap(),
            Some(entwurf)
        );
        assert!(probe_entwurf_loeschen_von(&state, "probe_42").unwrap());
        assert_eq!(probe_entwurf_laden_von(&state, "probe_42").unwrap(), None);
    }

    #[test]
    fn rubrik_bewerten_und_konsens_liefern_ergebnis_und_weisen_fehler_ab() {
        let rubrik = vec![
            RubrikPunkt {
                id: "ansatz".into(),
                beschreibung: "Richtiger Ansatz".into(),
                gewicht: 2,
            },
            RubrikPunkt {
                id: "einheit".into(),
                beschreibung: "Korrekte Einheit".into(),
                gewicht: 1,
            },
        ];
        let ja = vec![
            RubrikUrteil {
                id: "ansatz".into(),
                erfuellt: true,
            },
            RubrikUrteil {
                id: "einheit".into(),
                erfuellt: true,
            },
        ];
        let teil = vec![
            RubrikUrteil {
                id: "ansatz".into(),
                erfuellt: false,
            },
            RubrikUrteil {
                id: "einheit".into(),
                erfuellt: true,
            },
        ];

        let erg = rubrik_bewerten_von(&rubrik, &teil).unwrap();
        assert_eq!((erg.erreicht, erg.maximal), (1, 3));
        assert!((erg.score - 1.0 / 3.0).abs() < 1e-12);
        assert_eq!(erg.erfuellt, ["einheit"]);
        assert_eq!(erg.fehlend, ["ansatz"]);

        let kons = rubrik_konsens_von(&rubrik, &[ja.clone(), teil.clone(), ja]).unwrap();
        assert_eq!(kons.ergebnis.erfuellt, ["ansatz", "einheit"]);
        assert_eq!(kons.strittig, ["ansatz"]);
        assert!((kons.konfidenz - (2.0 / 3.0 + 1.0) / 2.0).abs() < 1e-12);

        let unbekannt = vec![
            RubrikUrteil {
                id: "ansatz".into(),
                erfuellt: true,
            },
            RubrikUrteil {
                id: "fremd".into(),
                erfuellt: true,
            },
        ];
        assert!(rubrik_bewerten_von(&rubrik, &unbekannt).is_err());
        assert!(rubrik_konsens_von(&rubrik, &[]).is_err());
        assert!(rubrik_konsens_von(&rubrik, &[teil, unbekannt]).is_err());
    }

    #[test]
    fn probe_auswertung_ohne_rubrik_bleibt_kompatibel() {
        use lern_core::altpruefung::{Art, Pruefung, Teilaufgabe};
        use lern_core::{log, probepruefung, Id};

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let pruefung = Pruefung {
            id: Id::new(),
            titel: "Altpruefung".into(),
            fach: None,
            datum: None,
            art: Art::Pruefung,
            dauer_min: Some(60),
            max: None,
            unberuehrt: false,
            teilaufgaben: vec![Teilaufgabe {
                nr: "1".into(),
                punkte: 4.0,
                typ: None,
                familie: None,
                hauptknoten: None,
                themen: vec![],
                titel: None,
                quelle: None,
                link: None,
                ausschnitt: None,
                kapitel: vec![],
                lektionen: vec![],
                altaufgaben: vec![],
            }],
            prof: None,
            quelle: None,
            link: None,
            notenschluessel: None,
            hilfsmittel: None,
            ki: None,
            ki_bestaetigt: None,
        };
        let probe = probepruefung::starte(&vault, &pruefung, None).unwrap();
        probepruefung::gib_ab(&vault, probe).unwrap();
        probepruefung::korrigiere(&vault, probe, &pruefung, "1", 3.5, None, None).unwrap();
        let events = log::read_all(&vault.path("sitzungen")).unwrap().events;
        let ausw = probepruefung::auswerten(&events, probe, &pruefung).unwrap();
        assert_eq!(ausw.erreicht, 3.5);
        assert_eq!(ausw.max, 4.0);
        assert!(ausw.vollstaendig);
        assert!(lern_core::korrektur::vorschlaege(&vault, probe)
            .unwrap()
            .is_empty());
    }
}
