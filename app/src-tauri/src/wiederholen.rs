//! Rounds of cards as Tauri commands. All rules live in `lern_core::karten`; this only reads the
//! clock and translates errors.

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset, Local};
use lern_core::karten::bearbeiten::{self, KarteGespeichert, KartenEntwurf};
use lern_core::karten::bild_verdeckung::BildVerdeckung;
use lern_core::karten::kalibrierung::{KalibrierungsSpiegel, Rueckseitenpunkt};
use lern_core::karten::liste::{self, KartenZeile};
use lern_core::karten::{
    self, Getippt, Karte, McAntwort, McErgebnis, SitzungsWirkung, Wiederholen,
};
use tauri::State;

use crate::{aktueller_vault, AppState};

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

pub fn runde_von(state: &AppState, jetzt: DateTime<FixedOffset>) -> Result<Wiederholen, String> {
    let vault = aktueller_vault(state)?;
    karten::wiederholen_heute(&vault, jetzt).map_err(|e| e.to_string())
}

pub fn starten_von(state: &AppState, jetzt: DateTime<FixedOffset>) -> Result<String, String> {
    let vault = aktueller_vault(state)?;
    karten::sitzung_starten(&vault, jetzt).map_err(|e| e.to_string())
}

pub fn bewerten_von(
    state: &AppState,
    sitzung: &str,
    karte: &str,
    note: u8,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<Karte>, String> {
    let vault = aktueller_vault(state)?;
    karten::bewerten(&vault, sitzung, karte, note, jetzt).map_err(|e| e.to_string())
}

pub fn mc_von(
    state: &AppState,
    sitzung: &str,
    karte: &str,
    antwort: &McAntwort,
    jetzt: DateTime<FixedOffset>,
) -> Result<McErgebnis, String> {
    let vault = aktueller_vault(state)?;
    karten::mc_bewerten(&vault, sitzung, karte, antwort, jetzt).map_err(|e| e.to_string())
}

pub fn beenden_von(
    state: &AppState,
    sitzung: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<SitzungsWirkung>, String> {
    let vault = aktueller_vault(state)?;
    karten::sitzung_beenden(&vault, sitzung, jetzt).map_err(|e| e.to_string())
}

pub fn entwurf_von(state: &AppState, karte: &str) -> Result<KartenEntwurf, String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::entwurf(&vault, karte).map_err(|e| e.to_string())
}

pub fn speichern_von(
    state: &AppState,
    karte: &str,
    stand: &str,
    felder: &BTreeMap<String, String>,
    jetzt: DateTime<FixedOffset>,
) -> Result<KarteGespeichert, String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::speichern(&vault, karte, stand, felder, jetzt.date_naive())
        .map_err(|e| e.to_string())
}

pub fn bild_verdeckung_speichern_von(
    state: &AppState,
    karte: &str,
    stand: &str,
    bild_verdeckung: Option<&BildVerdeckung>,
    jetzt: DateTime<FixedOffset>,
) -> Result<KarteGespeichert, String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::bild_verdeckung_speichern(&vault, karte, stand, bild_verdeckung, jetzt.date_naive())
        .map_err(|e| e.to_string())
}

pub fn liste_von(
    state: &AppState,
    fach_id: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<KartenZeile>, String> {
    let vault = aktueller_vault(state)?;
    liste::liste(&vault, fach_id, jetzt.date_naive()).map_err(|e| e.to_string())
}

pub fn kalibrierung_von(state: &AppState) -> Result<KalibrierungsSpiegel, String> {
    let vault = aktueller_vault(state)?;
    karten::kalibrierung_im_vault(&vault).map_err(|e| e.to_string())
}

/// Derives a calm 1..=3 grade suggestion from checked back-side checkpoints.
/// Core grade 4 (`EASY`) maps onto the highest existing UI button (`3`).
pub fn notenvorschlag_von(punkte: &[Rueckseitenpunkt]) -> Option<u8> {
    karten::notenvorschlag_aus_pruefpunkten(punkte, false).map(|n| n.min(3))
}

// async: each of these reads all logs and every card of the vault.
#[tauri::command]
pub async fn wiederholen_heute(
    state: State<'_, AppState>,
    nur_mc: Option<bool>,
) -> Result<Wiederholen, String> {
    if nur_mc == Some(true) {
        let vault = aktueller_vault(&state)?;
        return karten::wiederholen_unterwegs(&vault, jetzt()).map_err(|e| e.to_string());
    }
    runde_von(&state, jetzt())
}

#[tauri::command]
pub async fn wiederholen_starten(state: State<'_, AppState>) -> Result<String, String> {
    starten_von(&state, jetzt())
}

#[tauri::command]
pub async fn karte_bewerten(
    state: State<'_, AppState>,
    sitzung: String,
    karte: String,
    note: u8,
) -> Result<Option<Karte>, String> {
    bewerten_von(&state, &sitzung, &karte, note, jetzt())
}

/// The next card to say in a round by voice, or (`beenden`) the end of the round with its effect.
/// The rules (what can be said, which comes next, one grade per card) are `karten::stimme`.
#[tauri::command]
pub async fn karten_stimme_naechste(
    state: State<'_, AppState>,
    sitzung: Option<String>,
    beenden: bool,
) -> Result<karten::stimme::StimmeRunde, String> {
    let vault = aktueller_vault(&state)?;
    let aktion = if beenden {
        karten::stimme::Aktion::Beenden
    } else {
        karten::stimme::Aktion::Naechste
    };
    karten::stimme::naechste(&vault, sitzung.as_deref(), aktion, jetzt()).map_err(|e| e.to_string())
}

/// What he said after the card's answer: a grade, „stop“ or unclear. Read by the rules of the core
/// (`karten::stimme::wort_lesen`), so the same sentence always gives the same grade.
#[tauri::command]
pub fn karten_stimme_wort(text: String, als_antwort: Option<bool>) -> karten::stimme::Wort {
    // His answer to the question: only a bare call to stop counts, every other word belongs to
    // the answer („am Ende null“).
    if als_antwort == Some(true) {
        return if karten::stimme::nur_ende_gesagt(&text) {
            karten::stimme::Wort::Ende
        } else {
            karten::stimme::Wort::Unklar
        };
    }
    karten::stimme::wort_lesen(&text)
}

/// The grade he said (1 to 4): refused unless it is a speakable card of this round, then written
/// as the review of a press on the screen.
#[tauri::command]
pub async fn karten_stimme_bewerten(
    state: State<'_, AppState>,
    sitzung: String,
    karte: String,
    note: u8,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = jetzt();
    karten::stimme::pruefe_bewerten(&vault, &sitzung, &karte, note, jetzt)
        .map_err(|e| e.to_string())?;
    karten::stimme::bewerten_stimme(&vault, &sitzung, &karte, note, jetzt)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn karte_mc_bewerten(
    state: State<'_, AppState>,
    sitzung: String,
    karte: String,
    antwort: McAntwort,
) -> Result<McErgebnis, String> {
    mc_von(&state, &sitzung, &karte, &antwort, jetzt())
}

/// A typed answer: the core compares it with the card and writes the review (PP6, „Eintippen“).
#[tauri::command]
pub async fn karte_eintippen(
    state: State<'_, AppState>,
    sitzung: String,
    karte: String,
    eingabe: String,
) -> Result<Getippt, String> {
    let vault = aktueller_vault(&state)?;
    karten::eintippen_bewerten(&vault, &sitzung, &karte, &eingabe, jetzt())
        .map_err(|e| e.to_string())
}

/// „War doch richtig“ after a typed answer that counted as wrong (K3): the core appends a Good.
#[tauri::command]
pub async fn karte_eintippen_korrigieren(
    state: State<'_, AppState>,
    sitzung: String,
    karte: String,
) -> Result<Getippt, String> {
    let vault = aktueller_vault(&state)?;
    karten::eintippen_korrigieren(&vault, &sitzung, &karte, jetzt()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn wiederholen_beenden(
    state: State<'_, AppState>,
    sitzung: String,
) -> Result<Option<SitzungsWirkung>, String> {
    beenden_von(&state, &sitzung, jetzt())
}

#[tauri::command]
pub async fn karte_entwurf(
    state: State<'_, AppState>,
    karte: String,
) -> Result<KartenEntwurf, String> {
    entwurf_von(&state, &karte)
}

#[tauri::command]
pub async fn karte_speichern(
    state: State<'_, AppState>,
    karte: String,
    stand: String,
    felder: BTreeMap<String, String>,
) -> Result<KarteGespeichert, String> {
    speichern_von(&state, &karte, &stand, &felder, jetzt())
}

#[tauri::command]
pub async fn karte_bild_verdeckung_speichern(
    state: State<'_, AppState>,
    karte: String,
    stand: String,
    bild_verdeckung: Option<BildVerdeckung>,
) -> Result<KarteGespeichert, String> {
    bild_verdeckung_speichern_von(&state, &karte, &stand, bild_verdeckung.as_ref(), jetzt())
}

#[tauri::command]
pub async fn karten_liste(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<KartenZeile>, String> {
    liste_von(&state, &fach_id, jetzt())
}

/// Calibration mirror: card self-grading vs. completed mock-exam scores (`lern_core::karten::kalibrierung`).
#[tauri::command]
pub async fn karten_kalibrierung(
    state: State<'_, AppState>,
) -> Result<KalibrierungsSpiegel, String> {
    kalibrierung_von(&state)
}

/// Calm 1..=3 grade suggestion derived from checked back-side checkpoints (`lern_core::karten`).
#[tauri::command]
pub fn karte_notenvorschlag(punkte: Vec<Rueckseitenpunkt>) -> Option<u8> {
    notenvorschlag_von(&punkte)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::karten::kalibrierung::KalibrierungEinordnung;
    use lern_core::objekte::{self, Typ};
    use lern_core::Vault;

    #[test]
    fn a_round_through_the_commands() {
        let state = AppState::default();
        let t = jetzt();
        assert!(runde_von(&state, t).is_err());
        assert!(kalibrierung_von(&state).is_err());

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Fach", None).unwrap();
        let thema = objekte::create(&vault, Typ::Thema, "Drude", fach.id()).unwrap();
        let themen = vec![thema.id().unwrap().to_string()];
        let schreibe = |titel: &str, art: &str| {
            let mut k = objekte::create(&vault, Typ::Knoten, titel, None).unwrap();
            k.doc.set("art", art);
            k.doc.set("themen", themen.clone());
            k.doc.body = "$$\\sigma$$\n".into();
            lern_core::frontmatter::write(&k.path, &k.doc).unwrap();
            k.id().unwrap().to_string()
        };
        schreibe("Leitfähigkeit", "formel");
        schreibe("Methode", "methode");
        open_vault(&state, dir.path()).unwrap();

        let spiegel = kalibrierung_von(&state).unwrap();
        assert_eq!(spiegel.einordnung, KalibrierungEinordnung::ZuWenigDaten);
        assert_eq!(spiegel.reviews, 0);
        assert_eq!(spiegel.pruefungen, 0);

        // Cards come at every stage of their topic (0.8.5, K3). The list has them.
        let zeilen = liste_von(&state, &fach.id().unwrap().to_string(), t).unwrap();
        assert_eq!(zeilen.len(), 1);
        assert!(!zeilen[0].gesperrt);

        let runde = runde_von(&state, t).unwrap();
        assert_eq!(runde.karten.len(), 1);
        assert_eq!(runde.minuten, 1);
        let karte = runde.karten[0].id.clone();

        // The text of a card changes under its ID.
        let e = entwurf_von(&state, &karte).unwrap();
        let felder = BTreeMap::from([("text".to_string(), "$$\\sigma_0$$".to_string())]);
        let neu = speichern_von(&state, &karte, &e.stand, &felder, t).unwrap();
        assert_eq!(neu.karte.unwrap().antwort, "$$\\sigma_0$$");
        assert!(speichern_von(&state, &karte, &e.stand, &felder, t).is_err());

        // Image occlusion can be added and removed through the command.
        let v = BildVerdeckung {
            bild_pfad: "anhang/optik/linse.png".into(),
            felder: vec![lern_core::karten::bild_verdeckung::VerdeckFeld {
                id: "f1".into(),
                x: 0.1,
                y: 0.2,
                breite: 0.25,
                hoehe: 0.2,
                loesung: "Fokus".into(),
                hinweis: None,
            }],
        };
        let mit_bild =
            bild_verdeckung_speichern_von(&state, &karte, &neu.stand, Some(&v), t).unwrap();
        assert_eq!(
            mit_bild.karte.as_ref().unwrap().bild_verdeckung.as_ref(),
            Some(&v)
        );
        let ohne_bild =
            bild_verdeckung_speichern_von(&state, &karte, &mit_bild.stand, None, t).unwrap();
        assert_eq!(ohne_bild.karte.as_ref().unwrap().bild_verdeckung, None);

        let sitzung = starten_von(&state, t).unwrap();
        bewerten_von(&state, &sitzung, &karte, 3, t).unwrap();
        assert!(bewerten_von(&state, &sitzung, &karte, 9, t).is_err());
        let antwort = McAntwort::default();
        assert!(mc_von(&state, &sitzung, &karte, &antwort, t).is_err());

        let wirkung = beenden_von(&state, &sitzung, t).unwrap().unwrap();
        assert_eq!((wirkung.karten, wirkung.haelt_tage), (1, 2));
        assert!(runde_von(&state, t).unwrap().karten.is_empty());

        // "Karte ist schlecht": the card never comes again, not even when due.
        let spaeter = t + chrono::Duration::days(400);
        assert_eq!(runde_von(&state, spaeter).unwrap().karten.len(), 1);
        let sitzung = starten_von(&state, spaeter).unwrap();
        // The command is `kette::karte_schlecht` (A2), the round calls it with its session.
        crate::kette::karte_schlecht_von(&state, &karte, Some(&sitzung), None, spaeter).unwrap();
        assert!(
            crate::kette::karte_schlecht_von(&state, " ", Some(&sitzung), None, spaeter).is_err()
        );
        assert!(runde_von(&state, spaeter).unwrap().karten.is_empty());
    }

    #[test]
    fn notenvorschlag_maps_checkpoints_deterministically_onto_one_to_three() {
        use lern_core::karten::Rueckseitenpunkt;

        assert_eq!(notenvorschlag_von(&[]), None);

        let keiner = vec![
            Rueckseitenpunkt::neu("A", false),
            Rueckseitenpunkt::neu("B", false),
            Rueckseitenpunkt::neu("C", false),
        ];
        assert_eq!(notenvorschlag_von(&keiner), Some(1));

        let einer = vec![
            Rueckseitenpunkt::neu("A", true),
            Rueckseitenpunkt::neu("B", false),
            Rueckseitenpunkt::neu("C", false),
        ];
        assert_eq!(notenvorschlag_von(&einer), Some(2));

        let zwei = vec![
            Rueckseitenpunkt::neu("A", true),
            Rueckseitenpunkt::neu("B", true),
            Rueckseitenpunkt::neu("C", false),
        ];
        assert_eq!(notenvorschlag_von(&zwei), Some(2));

        let drei_von_vier = vec![
            Rueckseitenpunkt::neu("A", true),
            Rueckseitenpunkt::neu("B", true),
            Rueckseitenpunkt::neu("C", true),
            Rueckseitenpunkt::neu("D", false),
        ];
        assert_eq!(notenvorschlag_von(&drei_von_vier), Some(3));

        let alle = vec![
            Rueckseitenpunkt::neu("A", true),
            Rueckseitenpunkt::neu("B", true),
        ];
        assert_eq!(notenvorschlag_von(&alle), Some(3));

        let pflicht_fehlt = vec![
            Rueckseitenpunkt::pflicht("Kern", false),
            Rueckseitenpunkt::neu("B", true),
            Rueckseitenpunkt::neu("C", true),
            Rueckseitenpunkt::neu("D", true),
        ];
        assert_eq!(notenvorschlag_von(&pflicht_fehlt), Some(1));
    }
}
