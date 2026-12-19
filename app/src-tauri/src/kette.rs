//! The card chain as Tauri commands (0.8.5, A2): thin wrappers over `lern_core::steuerung::kette`,
//! `kette_auftrag`, `kette_urteil`, `kette_beurteilt` and `lern_core::karten::karte_schlecht`. The
//! tutor asks each step and judges it with his tool; all rules live in `lern-core`.

use chrono::{DateTime, FixedOffset, Local};
use lern_core::karten;
use lern_core::steuerung::{self, KartenKette, KartenKettenStand, KettenBeurteilt};
use lern_core::stufen::{self, Wichtigkeit};
use lern_core::{uebersicht, Id};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{frage_runde, FreiErgebnis, FreiKontext, Zweck};
use crate::{aktueller_vault, AppState};

fn jetzt() -> DateTime<FixedOffset> {
    Local::now().fixed_offset()
}

/// A topic on "muss ich wirklich können" offered to start a chain round.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct KettenThema {
    pub thema: Id,
    pub titel: String,
    pub fach: String,
    pub stand: KartenKettenStand,
    pub offen: usize,
}

pub fn kette_von(
    state: &AppState,
    thema: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<KartenKette, String> {
    let vault = aktueller_vault(state)?;
    let id: Id = thema
        .parse()
        .map_err(|_| "Ungültige Themen-ID.".to_string())?;
    steuerung::kette(&vault, jetzt, id).map_err(|e| e.to_string())
}

pub fn karte_schlecht_von(
    state: &AppState,
    karte: &str,
    sitzung: Option<&str>,
    grund: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    karten::karte_schlecht(&vault, karte, sitzung, grund, jetzt).map_err(|e| e.to_string())
}

pub fn kette_themen_von(
    state: &AppState,
    fach: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<KettenThema>, String> {
    let vault = aktueller_vault(state)?;
    let heute = jetzt.date_naive();
    let filter = fach.map(str::trim).filter(|f| !f.is_empty());
    let faecher = uebersicht::faecher(&vault, heute)
        .map_err(|e| e.to_string())?
        .faecher;
    let mut out = Vec::new();
    for f in faecher {
        if let Some(gesucht) = filter {
            if f.id != gesucht && !f.titel.eq_ignore_ascii_case(gesucht) {
                continue;
            }
        }
        for t in stufen::themen(&vault, heute, &f.id).map_err(|e| e.to_string())? {
            if t.wichtigkeit != Wichtigkeit::Muss {
                continue;
            }
            let Ok(id) = t.thema.parse::<Id>() else {
                continue;
            };
            // shortcut: rebuilds the picture per topic; upgrade with a core call for all topics (K4).
            let k = steuerung::kette(&vault, jetzt, id).map_err(|e| format!("{}: {e}", t.titel))?;
            out.push(KettenThema {
                thema: k.thema,
                titel: k.titel,
                fach: f.titel.clone(),
                stand: k.stand,
                offen: k.schritte.len(),
            });
        }
    }
    Ok(out)
}

pub fn kette_urteil_von(
    state: &AppState,
    brett: &str,
    thema: &str,
    schritt: &str,
    urteil: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    steuerung::kette_urteil(
        &vault,
        jetzt,
        schritt,
        urteil,
        Some(brett),
        Some(thema),
        None,
    )
    .map_err(|e| e.to_string())
}

pub fn kette_beurteilt_von(
    state: &AppState,
    brett: &str,
    seit: &str,
) -> Result<Vec<KettenBeurteilt>, String> {
    let vault = aktueller_vault(state)?;
    let seit = DateTime::parse_from_rfc3339(seit).map_err(|e| e.to_string())?;
    steuerung::kette_beurteilt(&vault, brett, seit).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn steuerung_kette(
    state: State<'_, AppState>,
    thema: String,
) -> Result<KartenKette, String> {
    kette_von(&state, &thema, jetzt())
}

pub fn pruefungsmix_von(
    state: &AppState,
    fach: &str,
    ausgang: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<KartenKette, String> {
    let vault = aktueller_vault(state)?;
    let fach_id: Id = fach.parse().map_err(|_| "Ungültige Fach-ID.".to_string())?;
    let ausgang_id = match ausgang.map(str::trim).filter(|s| !s.is_empty()) {
        Some(a) => Some(
            a.parse::<Id>()
                .map_err(|_| "Ungültige Themen-ID.".to_string())?,
        ),
        None => None,
    };
    steuerung::kette_pruefungsmix(&vault, jetzt, fach_id, ausgang_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn steuerung_pruefungsmix(
    state: State<'_, AppState>,
    fach: String,
    ausgang: Option<String>,
) -> Result<KartenKette, String> {
    pruefungsmix_von(&state, &fach, ausgang.as_deref(), jetzt())
}

#[tauri::command]
pub async fn karte_schlecht(
    state: State<'_, AppState>,
    karte: String,
    sitzung: Option<String>,
    grund: Option<String>,
) -> Result<(), String> {
    karte_schlecht_von(
        &state,
        &karte,
        sitzung.as_deref(),
        grund.as_deref(),
        jetzt(),
    )
}

#[tauri::command]
pub async fn kette_themen(
    state: State<'_, AppState>,
    fach: Option<String>,
) -> Result<Vec<KettenThema>, String> {
    kette_themen_von(&state, fach.as_deref(), jetzt())
}

/// The tutor asks step `schritt` (0.8.5, A2), or with `weiss_nicht` tells the answer after the
/// core counted it `korrigiert`. His verdict comes by his tool `kette_bewerten`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tutor_kette(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
    thema: String,
    schritt: String,
    weiss_nicht: bool,
    kontext: FreiKontext,
    kanal: Channel<TutorStueck>,
) -> Result<FreiErgebnis, String> {
    let vault = aktueller_vault(&state)?;
    let id: Id = thema
        .parse()
        .map_err(|_| "Ungültige Themen-ID.".to_string())?;
    let auftrag = steuerung::kette_auftrag(&vault, jetzt(), id, &schritt, &brett, weiss_nicht)
        .map_err(|e| e.to_string())?;
    frage_runde(
        app,
        state,
        &tutor,
        auftrag,
        kontext,
        kanal,
        false,
        Zweck::Gespraech,
    )
    .await
}

/// „Überspringen“: a start is written as skipped, a card not at all.
#[tauri::command]
pub async fn kette_urteil(
    state: State<'_, AppState>,
    brett: String,
    thema: String,
    schritt: String,
    urteil: String,
) -> Result<(), String> {
    kette_urteil_von(&state, &brett, &thema, &schritt, &urteil, jetzt())
}

/// What is judged since the round began (`seit`, RFC 3339).
#[tauri::command]
pub async fn kette_beurteilt(
    state: State<'_, AppState>,
    brett: String,
    seit: String,
) -> Result<Vec<KettenBeurteilt>, String> {
    kette_beurteilt_von(&state, &brett, &seit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::karten::{Aenderung, NeueKarte};
    use lern_core::objekte::{self, Typ};
    use lern_core::steuerung::{KettenGlied, KettenSchritt};
    use lern_core::stufen::Wer;
    use lern_core::Vault;

    #[test]
    fn kette_commands_roundtrip_and_thumbs_down() {
        let state = AppState::default();
        let t = jetzt();
        assert!(kette_von(&state, "x", t).is_err());

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Optik", None).unwrap();
        let thema = objekte::create(&vault, Typ::Thema, "Linsen", fach.id()).unwrap();
        let tid = thema.id().unwrap().to_string();
        stufen::setzen(&vault, t, &tid, Some(Wichtigkeit::Muss), Wer::Nutzer).unwrap();

        let mut formel = objekte::create(&vault, Typ::Knoten, "Linsengleichung", None).unwrap();
        formel.doc.set("art", "formel");
        formel.doc.set("themen", vec![tid.clone()]);
        formel.doc.body = "$$1/f = 1/g + 1/b$$\n".into();
        lern_core::frontmatter::write(&formel.path, &formel.doc).unwrap();
        let fid = formel.id().unwrap().to_string();

        let mut aufgabe = objekte::create(&vault, Typ::Lektion, "Bildweite", fach.id()).unwrap();
        aufgabe.doc.set("thema", tid.clone());
        aufgabe.doc.set("rolle", "uebung");
        lern_core::frontmatter::write(&aufgabe.path, &aufgabe.doc).unwrap();
        let aid = aufgabe.id().unwrap().to_string();

        let vid = karten::anlegen(
            &vault,
            &NeueKarte {
                art: "variante".into(),
                thema: tid.clone(),
                frage: "Gegeben b und g, gesucht f.".into(),
                ansatz: Some("Linsengleichung umstellen".into()),
                loesung: Some("f = 20 cm".into()),
                bezug: Some(aid),
                aenderung: Some(Aenderung::Getauscht),
                niveau: Some(2),
            },
            None,
        )
        .unwrap()
        .to_string();

        open_vault(&state, dir.path()).unwrap();

        let liste = kette_themen_von(&state, Some("Optik"), t).unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(liste[0].titel, "Linsen");
        assert_eq!(liste[0].stand.formel, KettenGlied::Offen);
        assert_eq!(liste[0].stand.variante, KettenGlied::Offen);

        let runde = kette_von(&state, &tid, t).unwrap();
        assert_eq!(runde.schritte.len(), 2);
        assert!(matches!(runde.schritte[0], KettenSchritt::Formel { .. }));
        assert!(matches!(runde.schritte[1], KettenSchritt::Variante { .. }));

        // The tutor's verdict (here as the core takes it) fills the sign and is read back.
        let brett = lern_core::bretter::anlegen(&vault, "Kette", None, None, None)
            .unwrap()
            .id;
        let seit = t.to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        assert!(kette_beurteilt_von(&state, &brett, &seit)
            .unwrap()
            .is_empty());
        steuerung::kette_urteil(&vault, t, &fid, "allein", None, None, None).unwrap();
        let nach_formel = kette_von(&state, &tid, t).unwrap();
        assert_eq!(nach_formel.stand.formel, KettenGlied::Geschafft);
        assert_eq!(
            kette_beurteilt_von(&state, &brett, &seit).unwrap()[0].schritt,
            fid
        );
        // Skipping a card writes nothing.
        kette_urteil_von(&state, &brett, &tid, &vid, "uebersprungen", t).unwrap();
        assert_eq!(kette_beurteilt_von(&state, &brett, &seit).unwrap().len(), 1);

        // Thumbs down removes the variant forever.
        karte_schlecht_von(&state, &vid, None, Some("Unsinn"), t).unwrap();
        let nach_schlecht = kette_von(&state, &tid, t).unwrap();
        assert_eq!(nach_schlecht.stand.variante, KettenGlied::Entfaellt);
        assert!(nach_schlecht.schritte.is_empty());
    }

    #[test]
    fn pruefungsmix_command_validates_ids_and_returns_empty_without_partners() {
        let state = AppState::default();
        let t = jetzt();
        assert!(pruefungsmix_von(&state, "x", None, t).is_err());

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Optik", None).unwrap();
        let fid = fach.id().unwrap().to_string();
        let thema = objekte::create(&vault, Typ::Thema, "Linsen", fach.id()).unwrap();
        let tid = thema.id().unwrap().to_string();
        open_vault(&state, dir.path()).unwrap();

        assert!(pruefungsmix_von(&state, "x", None, t).is_err());
        assert!(pruefungsmix_von(&state, &fid, Some("x"), t).is_err());

        let leer = pruefungsmix_von(&state, &fid, None, t).unwrap();
        assert!(
            leer.gemischt
                && leer.schritte.is_empty()
                && leer.verberge_kapitelhinweis
                && leer.methodenfrage_vorweg
        );

        let von_thema = pruefungsmix_von(&state, &fid, Some(&tid), t).unwrap();
        assert!(von_thema.gemischt && von_thema.schritte.is_empty());
    }
}
