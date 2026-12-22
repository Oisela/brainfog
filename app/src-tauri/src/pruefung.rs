//! Thin Tauri bridge for v0.9 exam flows (`P1` past-exam PDF import & outlook × brain gaps,
//! `P3` oral exam Feynman examiner mode & crash-safe written-exam drafts).
//! All validation, spoiler protection, atomic storage and prompt rules stay in `lern_core`.

use chrono::{DateTime, FixedOffset, Local};
use lern_agent::muendlich_modus::MuendlichModus;
use lern_core::altpruefung_import::{self, AusblickLuecke, ImportEntwurf, ImportErgebnis};
use lern_core::dialog::{Bitte, Nachricht, Wahl};
use lern_core::muendlich_auswertung::{self, ThemenAuswertung};
use lern_core::pruefung_muendlich::{
    self, MuendlichFrage, MuendlichKonfig, MuendlichProtokoll, ProbeEntwurf, ThemaBewertung,
};
use lern_core::verbindungen::Tutor;
use lern_ki_http::bezahlt;
use serde::Deserialize;
use tauri::State;

use crate::tutor::{blockierend, TutorState};
#[cfg(test)]
use crate::with_vault;
use crate::{aktueller_vault, core_err, parse_id, verbindungen, AppState};
use lern_core::probepruefung::{self, ProbeStartOptionen};
use lern_core::{uebersicht, Vault};

pub const TUTOR_STUMM_MELDUNG: &str = "Prüfungsmodus aktiv: Der Tutor ist während einer laufenden schriftlichen Probeprüfung stummgeschaltet. Gib die Prüfung ab, um wieder Hilfe zu erhalten.";

/// Hard runtime gate: refuses tutor calls while a written mock exam is active (not handed in).
pub fn pruefe_tutor_nicht_stumm(vault: &Vault) -> Result<(), String> {
    match probepruefung::aktive_schriftliche_pruefung(vault) {
        Ok(Some(_)) => Err(TUTOR_STUMM_MELDUNG.to_string()),
        Ok(None) | Err(_) => Ok(()),
    }
}

#[cfg(test)]
pub fn probe_tutor_gesperrt_von(state: &AppState) -> Result<Option<String>, String> {
    with_vault(state, |v| {
        probepruefung::aktive_schriftliche_pruefung(v).map(|id| id.map(|i| i.to_string()))
    })
}

#[cfg(test)]
pub fn probe_starten_optionen_von(
    state: &AppState,
    pruefung_id: &str,
    optionen: &ProbeStartOptionen,
) -> Result<String, String> {
    let id = parse_id(pruefung_id)?;
    let vault = aktueller_vault(state)?;
    let g = uebersicht::finde_pruefung(&vault, id)
        .map_err(core_err)?
        .ok_or("Diese Prüfung gibt es nicht.")?;
    probepruefung::starte_mit_optionen(&vault, &g.pruefung, optionen)
        .map(|probe| probe.to_string())
        .map_err(core_err)
}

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

#[cfg(test)]
pub fn import_speichern_von(
    state: &AppState,
    entwurf: &ImportEntwurf,
) -> Result<ImportErgebnis, String> {
    with_vault(state, |v| altpruefung_import::import_speichern(v, entwurf))
}

#[cfg(test)]
pub fn ausblick_luecken_am(
    state: &AppState,
    jetzt: DateTime<FixedOffset>,
    fach_id: &str,
) -> Result<Vec<AusblickLuecke>, String> {
    with_vault(state, |v| {
        altpruefung_import::ausblick_mit_luecken(v, fach_id, jetzt)
    })
}

#[cfg(test)]
pub fn muendlich_starten_von(state: &AppState, konfig: &MuendlichKonfig) -> Result<String, String> {
    with_vault(state, |v| {
        pruefung_muendlich::sitzung_starten(v, konfig).map(|id| id.to_string())
    })
}

#[cfg(test)]
pub fn muendlich_frage_von(
    state: &AppState,
    sitzung_id: &str,
    frage: &MuendlichFrage,
) -> Result<(), String> {
    let id = parse_id(sitzung_id)?;
    with_vault(state, |v| pruefung_muendlich::frage_eintragen(v, id, frage))
}

#[cfg(test)]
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

#[cfg(test)]
pub fn muendlich_protokolle_von(
    state: &AppState,
    fach: Option<&str>,
) -> Result<Vec<MuendlichProtokoll>, String> {
    with_vault(state, |v| pruefung_muendlich::protokolle_lesen(v, fach))
}

/// Topic states of one subject; the list order is the order in which to examine them next.
#[cfg(test)]
pub fn muendlich_stand_von(state: &AppState, fach: &str) -> Result<Vec<ThemenAuswertung>, String> {
    // An empty filter would mix the protocols of all subjects.
    if fach.trim().is_empty() {
        return Err("Das Fach darf nicht leer sein.".into());
    }
    let protokolle = muendlich_protokolle_von(state, Some(fach))?;
    Ok(muendlich_auswertung::themen_auswerten(&protokolle, &[]))
}

pub fn muendlich_modus_prompt_von(thema: &str) -> Result<String, String> {
    let mut modus = MuendlichModus::neu();
    modus.frage_stellen(thema).map_err(|e| e.to_string())?;
    Ok(modus.system_prompt_baustein())
}

#[cfg(test)]
pub fn probe_entwurf_speichern_von(state: &AppState, entwurf: &ProbeEntwurf) -> Result<(), String> {
    with_vault(state, |v| {
        pruefung_muendlich::entwurf_speichern(v, entwurf).map(|_| ())
    })
}

#[cfg(test)]
pub fn probe_entwurf_laden_von(
    state: &AppState,
    probe_id: &str,
) -> Result<Option<ProbeEntwurf>, String> {
    with_vault(state, |v| pruefung_muendlich::entwurf_laden(v, probe_id))
}

#[cfg(test)]
pub fn probe_entwurf_loeschen_von(state: &AppState, probe_id: &str) -> Result<bool, String> {
    with_vault(state, |v| pruefung_muendlich::entwurf_loeschen(v, probe_id))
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
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    entwurf: ImportEntwurf,
) -> Result<ImportErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let entwurf_clone = entwurf.clone();
    let vault_save = vault.clone();
    let res = blockierend(move || {
        altpruefung_import::import_speichern(&vault_save, &entwurf_clone).map_err(|e| e.to_string())
    })
    .await?;
    if !entwurf.aufgespart {
        if let Some(pdf_pfad) = entwurf
            .pdf_pfad
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            crate::cortex::starte_aufgaben_vorverarbeitung(
                &app,
                vault,
                pdf_pfad.to_string(),
                lern_core::aufgaben_cache::QuellenArt::Altpruefung,
                entwurf.fach.clone(),
            );
        }
    }
    Ok(res)
}

#[tauri::command]
pub async fn ausblick_mit_luecken(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<AusblickLuecke>, String> {
    let vault = aktueller_vault(&state)?;
    let t = jetzt();
    blockierend(move || {
        altpruefung_import::ausblick_mit_luecken(&vault, &fach_id, t).map_err(|e| e.to_string())
    })
    .await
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
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::sitzung_starten(&vault, &konfig)
            .map(|id| id.to_string())
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn muendlich_frage_eintragen(
    state: State<'_, AppState>,
    sitzung_id: String,
    frage: MuendlichFrage,
) -> Result<(), String> {
    let id = parse_id(&sitzung_id)?;
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::frage_eintragen(&vault, id, &frage).map_err(|e| e.to_string())
    })
    .await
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
    let id = parse_id(&sitzung_id)?;
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::ergebnis_eintragen(
            &vault,
            id,
            &fach,
            dauer_s,
            &themen,
            fazit.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn muendlich_protokolle(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<Vec<MuendlichProtokoll>, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::protokolle_lesen(&vault, fach.as_deref()).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn muendlich_stand_laden(
    state: State<'_, AppState>,
    fach: String,
) -> Result<Vec<ThemenAuswertung>, String> {
    if fach.trim().is_empty() {
        return Err("Das Fach darf nicht leer sein.".into());
    }
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        let protokolle =
            pruefung_muendlich::protokolle_lesen(&vault, Some(&fach)).map_err(|e| e.to_string())?;
        Ok(muendlich_auswertung::themen_auswerten(&protokolle, &[]))
    })
    .await
}

#[tauri::command]
pub async fn muendlich_modus_prompt(thema: String) -> Result<String, String> {
    muendlich_modus_prompt_von(&thema)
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
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::entwurf_speichern(&vault, &entwurf)
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn probe_entwurf_laden(
    state: State<'_, AppState>,
    probe_id: String,
) -> Result<Option<ProbeEntwurf>, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::entwurf_laden(&vault, &probe_id).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn probe_entwurf_loeschen(
    state: State<'_, AppState>,
    probe_id: String,
) -> Result<bool, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        pruefung_muendlich::entwurf_loeschen(&vault, &probe_id).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn probe_starten_optionen(
    state: State<'_, AppState>,
    pruefung_id: String,
    optionen: ProbeStartOptionen,
) -> Result<String, String> {
    let id = parse_id(&pruefung_id)?;
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        let g = uebersicht::finde_pruefung(&vault, id)
            .map_err(core_err)?
            .ok_or("Diese Prüfung gibt es nicht.")?;
        probepruefung::starte_mit_optionen(&vault, &g.pruefung, &optionen)
            .map(|probe| probe.to_string())
            .map_err(core_err)
    })
    .await
}

#[tauri::command]
pub async fn probe_tutor_gesperrt(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || {
        probepruefung::aktive_schriftliche_pruefung(&vault)
            .map(|id| id.map(|i| i.to_string()))
            .map_err(|e| e.to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use chrono::NaiveDate;
    use lern_core::altpruefung_import::ImportAufgabe;
    use lern_core::muendlich_auswertung::ThemenStand;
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
            stil: PrueferStil::Nachbohrend,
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
    fn muendlich_stand_leeres_fach() {
        let (_dir, state, fach_id) = test_state();
        assert!(muendlich_stand_von(&state, &fach_id).unwrap().is_empty());
        assert!(muendlich_stand_von(&state, "  ").is_err());
    }

    #[test]
    fn muendlich_stand_gemischte_protokolle_nach_prioritaet() {
        let (_dir, state, fach_id) = test_state();
        let pruefe = |fach: &str, themen: &[&str], bewertet: &[(&str, MuendlichStand)]| {
            let konfig = MuendlichKonfig {
                fach: fach.into(),
                themen: themen.iter().map(|t| t.to_string()).collect(),
                dauer_min: None,
                stil: PrueferStil::Nachbohrend,
                eingabe: MuendlichEingabe::Tippen,
                mit_whiteboard: false,
                blindes_los: false,
            };
            let id = muendlich_starten_von(&state, &konfig).unwrap();
            let bewertungen: Vec<_> = bewertet
                .iter()
                .map(|(thema, stand)| ThemaBewertung {
                    thema: thema.to_string(),
                    stand: *stand,
                    grund: "Testgrund".into(),
                    muster_antwort: None,
                })
                .collect();
            if !bewertungen.is_empty() {
                muendlich_ergebnis_von(&state, &id, fach, 60, &bewertungen, None).unwrap();
            }
        };
        pruefe(
            &fach_id,
            &["Messung", "Spin", "Tunneleffekt"],
            &[
                ("Messung", MuendlichStand::Sitzt),
                ("Spin", MuendlichStand::Wacklig),
                ("Tunneleffekt", MuendlichStand::Nicht),
            ],
        );
        // Started but never rated: the topic stays open.
        pruefe(&fach_id, &["Drehimpuls"], &[]);
        pruefe(
            "anderes-fach",
            &["Maxwell"],
            &[("Maxwell", MuendlichStand::Nicht)],
        );

        let stand = muendlich_stand_von(&state, &fach_id).unwrap();
        let kurz: Vec<_> = stand.iter().map(|t| (t.thema.as_str(), t.stand)).collect();
        assert_eq!(
            kurz,
            [
                ("Tunneleffekt", ThemenStand::Unsicher),
                ("Spin", ThemenStand::Unsicher),
                ("Drehimpuls", ThemenStand::Offen),
                ("Messung", ThemenStand::Sitzt),
            ]
        );
        assert_eq!(muendlich_stand_von(&state, &fach_id).unwrap(), stand);
    }

    #[test]
    fn muendlich_modus_prompt_startet_pruefer_ohne_hilfe() {
        let prompt = muendlich_modus_prompt_von(" Tunneleffekt ").unwrap();
        assert!(prompt.contains("keine_hilfe=true"));
        assert!(prompt.contains("Aktuelles Thema: Tunneleffekt\n"));
        assert!(prompt.contains("Phase: Frage."));
        assert_eq!(muendlich_modus_prompt_von("Tunneleffekt").unwrap(), prompt);
        assert!(muendlich_modus_prompt_von("  ").is_err());
    }

    #[test]
    fn schriftliche_pruefung_sperrt_tutor_hart_bis_abgabe_und_unterstuetzt_zeit_aus() {
        let (_dir, state, fach_id) = test_state();
        let entwurf = ImportEntwurf {
            fach: fach_id.clone(),
            titel: "Elektrostatik WS25".into(),
            datum: Some(NaiveDate::from_ymd_opt(2025, 2, 10).unwrap()),
            pruefer: None,
            dauer_min: None,
            hilfsmittel: vec!["Formelsammlung".into()],
            pdf_pfad: None,
            aufgespart: true,
            aufgaben: vec![ImportAufgabe {
                nr: "1".into(),
                titel: "Gauß".into(),
                punkte: 10.0,
                thema: Some("Elektrostatik".into()),
                pdf_seite: None,
                text: None,
            }],
        };
        let erg = import_speichern_von(&state, &entwurf).unwrap();
        let vault = aktueller_vault(&state).unwrap();
        assert!(pruefe_tutor_nicht_stumm(&vault).is_ok());
        assert_eq!(probe_tutor_gesperrt_von(&state).unwrap(), None);

        // Start with Zeit: AUS (`zeit_aktiv: false`)
        let pruefung_id_str = erg.id.to_string();
        let probe_id = probe_starten_optionen_von(
            &state,
            &pruefung_id_str,
            &ProbeStartOptionen {
                limit_min: None,
                zeit_aktiv: false,
                schreib_modus: Some("app".into()),
                zwischen_korrektur: false,
                brett_id: None,
            },
        )
        .unwrap();

        // Tutor is hard-muted while running AND while paused.
        let err = pruefe_tutor_nicht_stumm(&vault).unwrap_err();
        assert!(err.contains("stummgeschaltet"), "{err}");
        assert_eq!(
            probe_tutor_gesperrt_von(&state).unwrap().as_deref(),
            Some(probe_id.as_str())
        );

        crate::probe_pausieren_von(&state, &probe_id).unwrap();
        assert!(pruefe_tutor_nicht_stumm(&vault).is_err());

        // Still `unberuehrt` while paused; only real hand-in clears `unberuehrt` and unmutes tutor.
        let vor_abgabe = uebersicht::finde_pruefung(&vault, erg.id).unwrap().unwrap();
        assert!(vor_abgabe.pruefung.unberuehrt);

        crate::probe_abgeben_von(&state, &probe_id).unwrap();
        assert!(pruefe_tutor_nicht_stumm(&vault).is_ok());
        assert_eq!(probe_tutor_gesperrt_von(&state).unwrap(), None);

        let nach_abgabe = uebersicht::finde_pruefung(&vault, erg.id).unwrap().unwrap();
        assert!(!nach_abgabe.pruefung.unberuehrt);
    }
}
