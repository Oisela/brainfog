//! Exercise sheets, the button of a subject and its priority as Tauri commands. The rules live in
//! `lern_core::blatt`, `lern_core::steuerung` and `lern_core::bearbeiten`; this only reads the
//! clock and translates errors.

use chrono::{DateTime, FixedOffset, Local, NaiveDate};
use lern_core::bearbeiten;
use lern_core::blatt::aus_pdf::{self, BlattAusPdf, BlattAusPdfErgebnis};
use lern_core::blatt::{
    self, AbgabeNah, Blatt, BlattEingabe, NochmalRechnen, TeilEingabe, TeilStand,
};
use lern_core::steuerung::{self, FachJetzt};
use lern_core::uebersicht::Prio;
use tauri::State;

use crate::{aktueller_vault, bearbeiten_err, AppState};

pub fn blaetter_am(
    state: &AppState,
    fach_id: &str,
    heute: NaiveDate,
) -> Result<Vec<Blatt>, String> {
    let vault = aktueller_vault(state)?;
    blatt::blaetter(&vault, fach_id, heute).map_err(bearbeiten_err)
}

pub fn blatt_schreiben_von(state: &AppState, eingabe: &BlattEingabe) -> Result<String, String> {
    let vault = aktueller_vault(state)?;
    blatt::blatt_schreiben(&vault, eingabe).map_err(bearbeiten_err)
}

/// A sheet from the three things one types by hand. `nummern` is `5` or `1a, 1b, 2`.
pub fn blatt_neu_von(
    state: &AppState,
    fach_id: &str,
    titel: &str,
    abgabe: &str,
    nummern: &str,
) -> Result<String, String> {
    let teile = blatt::nummern(nummern)
        .into_iter()
        .map(|nr| TeilEingabe {
            nr,
            ..TeilEingabe::default()
        })
        .collect();
    blatt_schreiben_von(
        state,
        &BlattEingabe {
            fach: fach_id.to_string(),
            titel: Some(titel.to_string()),
            abgabe: Some(abgabe.to_string()),
            teilaufgaben: Some(teile),
            ..BlattEingabe::default()
        },
    )
}

fn pdf_nicht_gefunden_ui(gesucht: &str) -> String {
    let name = gesucht.trim();
    if name.is_empty() {
        "Das PDF wurde in keinem PDF-Ordner gefunden. Prüfe den Dateinamen oder lege die Datei in einen eingerichteten PDF-Ordner.".to_string()
    } else {
        format!(
            "Das PDF „{name}“ wurde in keinem PDF-Ordner gefunden. Prüfe den Dateinamen oder lege die Datei in einen eingerichteten PDF-Ordner."
        )
    }
}

fn aus_pdf_err(e: lern_core::Error, gesucht: &str) -> String {
    let text = e.to_string();
    if text.contains("Bitte den Nutzer um einen Screenshot") || text.contains("Durchsucht:") {
        return pdf_nicht_gefunden_ui(gesucht);
    }
    bearbeiten_err(e)
}

/// A sheet from its PDF, the same rule as `blatt_aus_pdf` of the bridge (0.8.21, T1b).
pub fn aus_pdf_von(
    state: &AppState,
    eingabe: &BlattAusPdf,
    heute: NaiveDate,
) -> Result<BlattAusPdfErgebnis, String> {
    let vault = aktueller_vault(state)?;
    aus_pdf::anlegen(&vault, eingabe, heute).map_err(|e| aus_pdf_err(e, &eingabe.pdf))
}

pub fn stand_setzen_von(
    state: &AppState,
    blatt_id: &str,
    nr: &str,
    stand: TeilStand,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    blatt::stand_setzen(&vault, blatt_id, nr, stand, jetzt).map_err(bearbeiten_err)
}

pub fn ansatz_setzen_von(
    state: &AppState,
    blatt_id: &str,
    nr: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    blatt::ansatz_setzen(&vault, blatt_id, nr, text, jetzt).map_err(bearbeiten_err)
}

pub fn abgaben_nah_am(state: &AppState, heute: NaiveDate) -> Result<Vec<AbgabeNah>, String> {
    let vault = aktueller_vault(state)?;
    blatt::abgaben_nah(&vault, heute).map_err(|e| e.to_string())
}

pub fn naechstes_am(state: &AppState, heute: NaiveDate) -> Result<Option<(String, Blatt)>, String> {
    let vault = aktueller_vault(state)?;
    blatt::naechstes(&vault, heute).map_err(|e| e.to_string())
}

pub fn nochmal_rechnen_am(
    state: &AppState,
    heute: NaiveDate,
) -> Result<Vec<NochmalRechnen>, String> {
    let vault = aktueller_vault(state)?;
    blatt::nochmal_rechnen(&vault, heute).map_err(|e| e.to_string())
}

pub fn fach_jetzt_am(
    state: &AppState,
    fach_id: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<FachJetzt, String> {
    let vault = aktueller_vault(state)?;
    steuerung::jetzt(&vault, jetzt, fach_id).map_err(|e| e.to_string())
}

pub fn prio_setzen_von(state: &AppState, fach_id: &str, prio: Option<Prio>) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_prio(&vault, fach_id, prio).map_err(bearbeiten_err)
}

// async: these read every log and every lesson of the vault.
#[tauri::command]
pub async fn blaetter(state: State<'_, AppState>, fach_id: String) -> Result<Vec<Blatt>, String> {
    blaetter_am(&state, &fach_id, Local::now().date_naive())
}

#[tauri::command]
pub async fn blatt_schreiben(
    state: State<'_, AppState>,
    eingabe: BlattEingabe,
) -> Result<String, String> {
    blatt_schreiben_von(&state, &eingabe)
}

#[tauri::command]
pub async fn blatt_neu(
    state: State<'_, AppState>,
    fach_id: String,
    titel: String,
    abgabe: String,
    nummern: String,
) -> Result<String, String> {
    blatt_neu_von(&state, &fach_id, &titel, &abgabe, &nummern)
}

// async: reads the PDF.
#[tauri::command]
pub async fn blatt_aus_pdf(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    eingabe: BlattAusPdf,
) -> Result<BlattAusPdfErgebnis, String> {
    let res = aus_pdf_von(&state, &eingabe, Local::now().date_naive())?;
    if !eingabe.trocken && res.id.is_some() {
        if let Ok(vault) = aktueller_vault(&state) {
            crate::cortex::starte_aufgaben_vorverarbeitung(
                &app,
                vault,
                res.link.clone(),
                lern_core::aufgaben_cache::QuellenArt::Uebungsblatt,
                eingabe.fach.clone(),
            );
        }
    }
    Ok(res)
}

#[tauri::command]
pub async fn blatt_stand_setzen(
    state: State<'_, AppState>,
    blatt_id: String,
    nr: String,
    stand: TeilStand,
) -> Result<(), String> {
    stand_setzen_von(&state, &blatt_id, &nr, stand, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn blatt_ansatz_setzen(
    state: State<'_, AppState>,
    blatt_id: String,
    nr: String,
    text: String,
) -> Result<(), String> {
    ansatz_setzen_von(&state, &blatt_id, &nr, &text, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn abgaben_nah(state: State<'_, AppState>) -> Result<Vec<AbgabeNah>, String> {
    abgaben_nah_am(&state, Local::now().date_naive())
}

pub fn alle_blaetter_am(
    state: &AppState,
    heute: NaiveDate,
) -> Result<Vec<(String, Blatt)>, String> {
    let vault = aktueller_vault(state)?;
    blatt::alle_blaetter(&vault, heute).map_err(|e| e.to_string())
}

/// Every sheet with the title of its subject: the choice „Übung“ at the start of the tutor (0.8.21, A4).
#[tauri::command]
pub async fn alle_blaetter(state: State<'_, AppState>) -> Result<Vec<(String, Blatt)>, String> {
    alle_blaetter_am(&state, Local::now().date_naive())
}

#[tauri::command]
pub async fn blatt_naechstes(
    state: State<'_, AppState>,
) -> Result<Option<(String, Blatt)>, String> {
    naechstes_am(&state, Local::now().date_naive())
}

#[tauri::command]
pub async fn nochmal_rechnen(state: State<'_, AppState>) -> Result<Vec<NochmalRechnen>, String> {
    nochmal_rechnen_am(&state, Local::now().date_naive())
}

#[tauri::command]
pub async fn fach_jetzt(state: State<'_, AppState>, fach_id: String) -> Result<FachJetzt, String> {
    fach_jetzt_am(&state, &fach_id, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn prio_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    prio: Option<Prio>,
) -> Result<(), String> {
    prio_setzen_von(&state, &fach_id, prio)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anlegen::fach_anlegen_von;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn a_sheet_through_the_commands() {
        let state = AppState::default();
        let heute = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap();
        assert!(abgaben_nah_am(&state, heute).is_err());

        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        aktueller_vault(&state).unwrap().set_device("pc").unwrap();
        let fach = fach_anlegen_von(&state, "Optik", true).unwrap();

        assert!(blatt_neu_von(&state, &fach, " ", "", "").is_err());
        let id = blatt_neu_von(&state, &fach, "Blatt 1", "2026-11-03", "2").unwrap();
        let b = &blaetter_am(&state, &fach, heute).unwrap()[0];
        assert_eq!((b.id.as_str(), b.offen), (id.as_str(), 2));
        assert_eq!(abgaben_nah_am(&state, heute).unwrap().len(), 1);
        assert_eq!(naechstes_am(&state, heute).unwrap().unwrap().1.id, id);
        let alle = alle_blaetter_am(&state, heute).unwrap();
        assert_eq!(
            (alle[0].0.as_str(), alle[0].1.id.as_str()),
            ("Optik", id.as_str())
        );

        stand_setzen_von(&state, &id, "1", TeilStand::Hilfe, jetzt).unwrap();
        assert_eq!(nochmal_rechnen_am(&state, heute).unwrap()[0].nr, "1");
        ansatz_setzen_von(&state, &id, "2", "Erst skizzieren", jetzt).unwrap();
        assert!(stand_setzen_von(&state, &id, "9", TeilStand::Allein, jetzt).is_err());
        let b = &blaetter_am(&state, &fach, heute).unwrap()[0];
        assert_eq!(
            (b.hilfe, b.teile[1].ansatz.as_deref()),
            (1, Some("Erst skizzieren"))
        );

        let j = fach_jetzt_am(&state, &fach, jetzt).unwrap();
        assert_eq!(j.jetzt.unwrap().grund, "Abgabe in 2 Tagen, 2 offen.");

        prio_setzen_von(&state, &fach, Some(Prio::Hoch)).unwrap();
        prio_setzen_von(&state, &fach, None).unwrap();
        assert!(prio_setzen_von(&state, "x", None).is_err());

        let fehlt = BlattAusPdf {
            fach: fach.clone(),
            pdf: "fehlt.pdf".into(),
            trocken: true,
            ..BlattAusPdf::default()
        };
        let err = aus_pdf_von(&state, &fehlt, heute).unwrap_err();
        assert!(err.contains("fehlt.pdf"), "{err}");
        assert!(!err.contains("Screenshot"), "{err}");
        assert!(!err.contains("Durchsucht:"), "{err}");
        assert!(!err.contains(&dir.path().display().to_string()), "{err}");
    }
}
