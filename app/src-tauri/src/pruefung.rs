//! Thin Tauri bridge for v0.9 exam flows (`P1` past-exam PDF import & outlook × brain gaps,
//! `P3` oral exam Feynman examiner mode & crash-safe written-exam drafts).
//! All validation, spoiler protection, atomic storage and prompt rules stay in `lern_core`.

use chrono::{DateTime, FixedOffset, Local};
use lern_agent::muendlich_modus::MuendlichModus;
use lern_core::altpruefung_import::{self, AusblickLuecke, ImportEntwurf, ImportErgebnis};
use lern_core::dialog::{Bitte, Nachricht, Rolle, Teil, Wahl};
use lern_core::muendlich_auswertung::{self, ThemenAuswertung};
use lern_core::pruefung_muendlich::{
    self, MuendlichFrage, MuendlichKonfig, MuendlichProtokoll, ProbeEntwurf, ThemaBewertung,
};
use lern_core::verbindungen::Tutor;
use lern_ki_http::bezahlt;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::tutor::{blockierend, TutorState};
#[cfg(test)]
use crate::with_vault;
use crate::{aktueller_vault, core_err, parse_id, verbindungen, AppState};
use lern_core::altpruefung::Teilaufgabe;
use lern_core::probepruefung::{self, ProbeStartOptionen};
use lern_core::{frontmatter, log, uebersicht, Vault};

pub const TUTOR_STUMM_MELDUNG: &str = "Prüfungsmodus aktiv: Der Tutor ist während einer laufenden schriftlichen Probeprüfung stummgeschaltet. Gib die Prüfung ab, um wieder Hilfe zu erhalten.";

/// Snapshot of a currently active (running or paused) written mock exam so the UI can restore
/// `PruefWhiteboard` or offer a direct hand-in across app restarts (#2768, #2759).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AktiveSchriftlicheProbe {
    pub probe_id: String,
    pub pruefung_id: String,
    pub titel: String,
    pub fach_id: Option<String>,
    pub fach_name: String,
    pub hilfsmittel: Vec<String>,
    pub aufgespart: bool,
    pub pausiert: bool,
    pub zeit_aktiv: bool,
    pub dauer_min: u32,
    pub schreib_modus: String,
    pub zwischen_korrektur: bool,
    pub teile: Vec<Teilaufgabe>,
}

fn fach_titel_fuer(vault: &Vault, fach_id: &str) -> Option<String> {
    let dir = uebersicht::fach_verzeichnis(vault, fach_id).ok()??;
    let doc = frontmatter::read(&dir.join("fach.md")).ok()?;
    doc.get_str("titel")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn aktive_schriftliche_probe_in(vault: &Vault) -> Result<Option<AktiveSchriftlicheProbe>, String> {
    let events = log::read_all(&vault.path("sitzungen"))
        .map_err(core_err)?
        .events;
    let Some(probe_id) = probepruefung::aktive_schriftliche_pruefung_in(&events) else {
        return Ok(None);
    };
    let probe_str = probe_id.to_string();
    let start_event = events.iter().find(|e| {
        e.get("art").and_then(|v| v.as_str()) == Some("probe_start")
            && e.get("probe").and_then(|v| v.as_str()) == Some(probe_str.as_str())
    });
    let pruefung_id_str = start_event
        .and_then(|e| e.get("pruefung").and_then(|v| v.as_str()))
        .unwrap_or_default()
        .to_string();
    let schreib_modus = start_event
        .and_then(|e| e.get("schreib_modus").and_then(|v| v.as_str()))
        .filter(|s| *s == "app" || *s == "papier")
        .unwrap_or("app")
        .to_string();
    let zwischen_korrektur = start_event
        .and_then(|e| e.get("zwischen_korrektur").and_then(|v| v.as_bool()))
        .unwrap_or(false);

    let gefunden = pruefung_id_str
        .parse()
        .ok()
        .and_then(|pid| uebersicht::finde_pruefung(vault, pid).ok().flatten());

    let uhr = probepruefung::uhr(&events, probe_id, jetzt());
    let zeit_aktiv = uhr.map(|u| !u.ohne_limit).unwrap_or(true);
    let pausiert = uhr.map(|u| !u.laeuft && !u.abgegeben).unwrap_or(false);
    let dauer_min = match uhr {
        Some(u) if !u.ohne_limit => {
            let rest_min = (u.rest.num_seconds() + 59) / 60;
            u32::try_from(rest_min.max(1)).unwrap_or(90)
        }
        _ => gefunden
            .as_ref()
            .and_then(|g| g.pruefung.dauer_min)
            .unwrap_or(90),
    };

    let (titel, fach_id, fach_name, hilfsmittel, aufgespart, teile) = match gefunden {
        Some(g) => {
            let fach_name =
                fach_titel_fuer(vault, &g.fach).unwrap_or_else(|| "Allgemein".to_string());
            let hilfsmittel = g
                .pruefung
                .hilfsmittel
                .as_deref()
                .map(|raw| {
                    raw.split(',')
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let teile = probepruefung::aufgaben(&events, probe_id, &g.pruefung)
                .unwrap_or_else(|| g.pruefung.teilaufgaben.clone());
            (
                g.pruefung.titel,
                Some(g.fach),
                fach_name,
                hilfsmittel,
                g.pruefung.unberuehrt,
                teile,
            )
        }
        None => (
            "Schriftliche Probeprüfung".to_string(),
            None,
            "Allgemein".to_string(),
            Vec::new(),
            false,
            Vec::new(),
        ),
    };

    Ok(Some(AktiveSchriftlicheProbe {
        probe_id: probe_str,
        pruefung_id: pruefung_id_str,
        titel,
        fach_id,
        fach_name,
        hilfsmittel,
        aufgespart,
        pausiert,
        zeit_aktiv,
        dauer_min,
        schreib_modus,
        zwischen_korrektur,
        teile,
    }))
}

/// Hard runtime gate: refuses tutor calls while a written mock exam is active (not handed in),
/// and fails closed if the exam state cannot be read.
pub fn pruefe_tutor_nicht_stumm(vault: &Vault) -> Result<(), String> {
    match probepruefung::aktive_schriftliche_pruefung(vault) {
        Ok(Some(_)) => Err(TUTOR_STUMM_MELDUNG.to_string()),
        Ok(None) => Ok(()),
        Err(e) => Err(format!(
            "Prüfungsstatus konnte nicht geprüft werden ({e}); Tutor bleibt vorsorglich stumm."
        )),
    }
}

/// Stops any running Live/Gemini voice session and in-flight tutor requests deterministically
/// once a written mock exam has started.
pub(crate) fn stoppe_tutor_und_live(
    tutor: &TutorState,
    #[cfg_attr(not(feature = "sprache"), allow(unused_variables))] live: &crate::live::LiveState,
) {
    #[cfg(feature = "sprache")]
    crate::live::stop_session(live);
    tutor.frei_abbrechen();
    crate::tutor_lektion::alle_beenden();
}

#[cfg(test)]
pub fn probe_tutor_gesperrt_von(state: &AppState) -> Result<Option<String>, String> {
    with_vault(state, |v| {
        probepruefung::aktive_schriftliche_pruefung(v).map(|id| id.map(|i| i.to_string()))
    })
}

#[cfg(test)]
pub fn probe_aktive_schriftliche_von(
    state: &AppState,
) -> Result<Option<AktiveSchriftlicheProbe>, String> {
    let vault = aktueller_vault(state)?;
    aktive_schriftliche_probe_in(&vault)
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
    let mut nachrichten: Vec<Nachricht> = Vec::new();
    for eintrag in verlauf {
        let text = eintrag.text.trim();
        if text.is_empty() {
            continue;
        }
        let rolle = if eintrag.rolle == "pruefer" || eintrag.rolle == "assistant" {
            Rolle::Modell
        } else {
            Rolle::Nutzer
        };
        if let Some(letzte) = nachrichten.last_mut().filter(|m| m.rolle == rolle) {
            if let Some(Teil::Text(bisher)) = letzte.teile.last_mut() {
                bisher.push_str("\n\n");
                bisher.push_str(text);
                continue;
            }
        }
        nachrichten.push(match rolle {
            Rolle::Modell => Nachricht::modell(text),
            Rolle::Nutzer => Nachricht::nutzer(text),
        });
    }
    nachrichten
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

fn muendlich_ki_system_prompt(konfig: &MuendlichKonfig, nachrichten: &[Nachricht]) -> String {
    let basis = pruefung_muendlich::pruefer_prompt(konfig);
    let thema = konfig
        .themen
        .iter()
        .map(String::as_str)
        .map(str::trim)
        .find(|t| !t.is_empty())
        .or_else(|| {
            let fach = konfig.fach.trim();
            (!fach.is_empty()).then_some(fach)
        })
        .unwrap_or("Prüfungs-Los");
    let nutzer_runden = nachrichten
        .iter()
        .filter(|m| m.rolle == Rolle::Nutzer)
        .count();
    let regie = MuendlichModus::aus_verlauf(thema, nutzer_runden).system_prompt_baustein();
    format!("{basis}\n\n{regie}")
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
    pruefe_tutor_nicht_stumm(&vault)?;
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let v = verbindungen::fuer(&app, Tutor::Gefuehrt)?;
    let modell = if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    };
    let motor = verbindungen::motor_fuer(&app, &tutor, &v, modell, "low", 1200, false).await?;
    let mut nachrichten = baue_nachrichten(&verlauf);
    let system = muendlich_ki_system_prompt(&konfig, &nachrichten);
    if nachrichten.is_empty() {
        nachrichten.push(Nachricht::nutzer(
            "Beginne die mündliche Prüfung mit der ersten offenen Feynman-Frage.",
        ));
    }
    let bitte = Bitte {
        system,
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

async fn probe_starten_optionen_mit(
    state: &AppState,
    tutor: &TutorState,
    live: &crate::live::LiveState,
    pruefung_id: &str,
    optionen: ProbeStartOptionen,
) -> Result<String, String> {
    let id = parse_id(pruefung_id)?;
    let vault = aktueller_vault(state)?;
    let probe = blockierend(move || {
        let g = uebersicht::finde_pruefung(&vault, id)
            .map_err(core_err)?
            .ok_or("Diese Prüfung gibt es nicht.")?;
        probepruefung::starte_mit_optionen(&vault, &g.pruefung, &optionen)
            .map(|probe| probe.to_string())
            .map_err(core_err)
    })
    .await?;
    stoppe_tutor_und_live(tutor, live);
    Ok(probe)
}

#[tauri::command]
pub async fn probe_starten_optionen(
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    live: State<'_, crate::live::LiveState>,
    pruefung_id: String,
    optionen: ProbeStartOptionen,
) -> Result<String, String> {
    probe_starten_optionen_mit(&state, &tutor, &live, &pruefung_id, optionen).await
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

#[tauri::command]
pub async fn probe_aktive_schriftliche(
    state: State<'_, AppState>,
) -> Result<Option<AktiveSchriftlicheProbe>, String> {
    let vault = aktueller_vault(&state)?;
    blockierend(move || aktive_schriftliche_probe_in(&vault)).await
}

#[cfg(test)]
pub(crate) fn test_aktive_schriftliche_pruefung() -> (tempfile::TempDir, AppState, Vault, String) {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::init(dir.path()).unwrap();
    vault.set_device("pc").unwrap();
    let fach =
        lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Physik", None).unwrap();
    let state = AppState::default();
    crate::open_vault(&state, dir.path()).unwrap();
    let entwurf = ImportEntwurf {
        fach: fach.id().unwrap().to_string(),
        titel: "Klausur Test".into(),
        datum: None,
        pruefer: None,
        dauer_min: Some(90),
        hilfsmittel: Vec::new(),
        pdf_pfad: None,
        aufgespart: true,
        aufgaben: vec![lern_core::altpruefung_import::ImportAufgabe {
            nr: "1".into(),
            titel: "Aufgabe 1".into(),
            punkte: 10.0,
            thema: None,
            pdf_seite: None,
            text: None,
        }],
    };
    let erg = import_speichern_von(&state, &entwurf).unwrap();
    let probe_id = probe_starten_optionen_von(
        &state,
        &erg.id.to_string(),
        &ProbeStartOptionen {
            limit_min: None,
            zeit_aktiv: false,
            schreib_modus: Some("app".into()),
            zwischen_korrektur: false,
            brett_id: None,
        },
    )
    .unwrap();
    (dir, state, vault, probe_id)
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

        let aktiv = probe_aktive_schriftliche_von(&state)
            .unwrap()
            .expect("active written exam snapshot must be returned for restart recovery");
        assert_eq!(aktiv.probe_id, probe_id);
        assert_eq!(aktiv.fach_name, "Quantenmechanik");
        assert_ne!(aktiv.fach_name, fach_id);
        assert_eq!(aktiv.titel, "Elektrostatik WS25");
        assert!(!aktiv.zeit_aktiv);
        assert!(!aktiv.pausiert);
        assert_eq!(aktiv.teile.len(), 1);
        assert_eq!(aktiv.teile[0].nr, "1");

        crate::probe_pausieren_von(&state, &probe_id).unwrap();
        assert!(pruefe_tutor_nicht_stumm(&vault).is_err());
        let pausiert_snap = probe_aktive_schriftliche_von(&state).unwrap().unwrap();
        assert!(pausiert_snap.pausiert);

        // Still `unberuehrt` while paused; only real hand-in clears `unberuehrt` and unmutes tutor.
        let vor_abgabe = uebersicht::finde_pruefung(&vault, erg.id).unwrap().unwrap();
        assert!(vor_abgabe.pruefung.unberuehrt);

        crate::probe_abgeben_von(&state, &probe_id).unwrap();
        assert!(pruefe_tutor_nicht_stumm(&vault).is_ok());
        assert_eq!(probe_tutor_gesperrt_von(&state).unwrap(), None);
        assert_eq!(probe_aktive_schriftliche_von(&state).unwrap(), None);

        let nach_abgabe = uebersicht::finde_pruefung(&vault, erg.id).unwrap().unwrap();
        assert!(!nach_abgabe.pruefung.unberuehrt);
    }

    #[test]
    fn baue_nachrichten_merges_consecutive_same_role_messages() {
        let verlauf = vec![
            MuendlichNachricht {
                rolle: "nutzer".into(),
                text: "  Erste Antwort  ".into(),
            },
            MuendlichNachricht {
                rolle: "pruefer".into(),
                text: "   ".into(),
            },
            MuendlichNachricht {
                rolle: "user".into(),
                text: "Nachtrag".into(),
            },
            MuendlichNachricht {
                rolle: "pruefer".into(),
                text: "Nachfrage 1".into(),
            },
            MuendlichNachricht {
                rolle: "assistant".into(),
                text: "Nachfrage 2".into(),
            },
            MuendlichNachricht {
                rolle: "nutzer".into(),
                text: "Abschluss".into(),
            },
        ];

        let nachrichten = baue_nachrichten(&verlauf);
        assert_eq!(nachrichten.len(), 3);
        assert_eq!(nachrichten[0].rolle, Rolle::Nutzer);
        assert_eq!(
            nachrichten[0].teile,
            vec![Teil::Text("Erste Antwort\n\nNachtrag".into())]
        );
        assert_eq!(nachrichten[1].rolle, Rolle::Modell);
        assert_eq!(
            nachrichten[1].teile,
            vec![Teil::Text("Nachfrage 1\n\nNachfrage 2".into())]
        );
        assert_eq!(nachrichten[2].rolle, Rolle::Nutzer);
        assert_eq!(nachrichten[2].teile, vec![Teil::Text("Abschluss".into())]);
        assert!(baue_nachrichten(&[]).is_empty());
    }

    #[test]
    fn pruefe_tutor_nicht_stumm_schliesst_sicher_bei_unlesbarem_sitzungen_ordner() {
        let (_dir, state, _fach_id) = test_state();
        let vault = aktueller_vault(&state).unwrap();
        let sitzungen = vault.path("sitzungen");
        if sitzungen.is_dir() {
            std::fs::remove_dir_all(&sitzungen).unwrap();
        }
        // Replacing the directory with a regular file forces an I/O read error on all platforms.
        std::fs::write(&sitzungen, b"kein ordner").unwrap();

        let err = pruefe_tutor_nicht_stumm(&vault).unwrap_err();
        assert!(
            err.contains("Prüfungsstatus konnte nicht geprüft werden"),
            "{err}"
        );
        assert!(err.contains("stumm"), "{err}");
    }

    #[test]
    fn probe_starten_optionen_stoppt_aktive_live_und_tutor_sitzung() {
        let (_dir, state, fach_id) = test_state();
        let entwurf = ImportEntwurf {
            fach: fach_id,
            titel: "Mechanik WS26".into(),
            datum: None,
            pruefer: None,
            dauer_min: Some(90),
            hilfsmittel: Vec::new(),
            pdf_pfad: None,
            aufgespart: true,
            aufgaben: vec![ImportAufgabe {
                nr: "1".into(),
                titel: "Pendel".into(),
                punkte: 10.0,
                thema: None,
                pdf_seite: None,
                text: None,
            }],
        };
        let erg = import_speichern_von(&state, &entwurf).unwrap();
        let tutor = TutorState::default();
        let abbruch_rx = tutor.frei_abbruch.subscribe();
        let live = crate::live::LiveState::default();
        #[cfg(feature = "sprache")]
        let ende = live.test_starte_sitzung();
        #[cfg(feature = "sprache")]
        assert!(live.test_ist_aktiv());

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let unbekannt = lern_core::Id::new().to_string();
        assert!(rt
            .block_on(probe_starten_optionen_mit(
                &state,
                &tutor,
                &live,
                &unbekannt,
                ProbeStartOptionen {
                    limit_min: None,
                    zeit_aktiv: false,
                    schreib_modus: Some("app".into()),
                    zwischen_korrektur: false,
                    brett_id: None,
                },
            ))
            .is_err());
        #[cfg(feature = "sprache")]
        assert!(
            live.test_ist_aktiv(),
            "failed exam start must not stop active live session"
        );
        assert!(!abbruch_rx.has_changed().unwrap());

        let probe_id = rt
            .block_on(probe_starten_optionen_mit(
                &state,
                &tutor,
                &live,
                &erg.id.to_string(),
                ProbeStartOptionen {
                    limit_min: None,
                    zeit_aktiv: false,
                    schreib_modus: Some("app".into()),
                    zwischen_korrektur: false,
                    brett_id: None,
                },
            ))
            .unwrap();
        assert!(!probe_id.is_empty());
        #[cfg(feature = "sprache")]
        {
            assert!(ende.load(std::sync::atomic::Ordering::SeqCst));
            assert!(!live.test_ist_aktiv());
        }
        assert!(abbruch_rx.has_changed().unwrap());
    }

    #[test]
    fn muendlich_ki_system_prompt_steuert_phasen_aus_verlauf() {
        let konfig = MuendlichKonfig {
            fach: "Quantenmechanik".into(),
            themen: vec!["Wellenpaket".into()],
            dauer_min: Some(15),
            stil: PrueferStil::Nachbohrend,
            eingabe: MuendlichEingabe::Tippen,
            mit_whiteboard: false,
            blindes_los: false,
        };
        let zug = |rolle: &str, text: &str| MuendlichNachricht {
            rolle: rolle.into(),
            text: text.into(),
        };

        // verlauf.len() == 0 -> Frage
        let p0 = muendlich_ki_system_prompt(&konfig, &baue_nachrichten(&[]));
        assert!(p0.contains("Feynman-Prüfer-Modus"));
        assert!(p0.contains(lern_agent::muendlich_modus::MUENDLICH_KOPF));
        assert!(p0.contains("keine_hilfe=true"));
        assert!(p0.contains("Aktuelles Thema: Wellenpaket"));
        assert!(p0.contains("Phase: Frage."));

        // verlauf.len() == 2 -> Nachbohren (1/2)
        let v2 = vec![zug("pruefer", "Erste Frage"), zug("nutzer", "Antwort 1")];
        assert_eq!(v2.len(), 2);
        let p2 = muendlich_ki_system_prompt(&konfig, &baue_nachrichten(&v2));
        assert!(p2.contains(lern_agent::muendlich_modus::MUENDLICH_KOPF));
        assert!(p2.contains("keine_hilfe=true"));
        assert!(p2.contains("Phase: Nachbohren (Runde 1 von 2)"));
        assert!(!p2.contains("letzte Nachbohr-Runde"));

        // verlauf.len() == 4 -> Nachbohren (2/2)
        let v4 = vec![
            zug("pruefer", "Erste Frage"),
            zug("nutzer", "Antwort 1"),
            zug("pruefer", "Nachfrage 1"),
            zug("nutzer", "Antwort 2"),
        ];
        assert_eq!(v4.len(), 4);
        let p4 = muendlich_ki_system_prompt(&konfig, &baue_nachrichten(&v4));
        assert!(p4.contains(lern_agent::muendlich_modus::MUENDLICH_KOPF));
        assert!(p4.contains("keine_hilfe=true"));
        assert!(p4.contains("Phase: Nachbohren (Runde 2 von 2)"));
        assert!(p4.contains("letzte Nachbohr-Runde"));

        // verlauf.len() == 6 -> Bewertet (mandatory rating, no further follow-up)
        let v6 = vec![
            zug("pruefer", "Erste Frage"),
            zug("nutzer", "Antwort 1"),
            zug("pruefer", "Nachfrage 1"),
            zug("nutzer", "Antwort 2"),
            zug("pruefer", "Nachfrage 2"),
            zug("nutzer", "Antwort 3"),
        ];
        assert_eq!(v6.len(), 6);
        let p6 = muendlich_ki_system_prompt(&konfig, &baue_nachrichten(&v6));
        assert!(p6.contains(lern_agent::muendlich_modus::MUENDLICH_KOPF));
        assert!(p6.contains("keine_hilfe=true"));
        assert!(p6.contains("Phase: Bewertet."));
        assert!(p6.contains("Stelle keine weitere Nachfrage mehr"));
        assert!(p6.contains("bewerte jetzt verbindlich"));

        // Empty topic list falls back to subject name.
        let ohne_thema = MuendlichKonfig {
            themen: Vec::new(),
            ..konfig
        };
        let p_fallback = muendlich_ki_system_prompt(&ohne_thema, &baue_nachrichten(&[]));
        assert!(p_fallback.contains("Aktuelles Thema: Quantenmechanik"));
    }
}
