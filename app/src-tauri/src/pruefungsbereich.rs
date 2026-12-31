//! Exam area of a subject as Tauri commands: the PDF of a past exam, the exam details and the
//! place of topics. The rules live in `lern_core`; this only translates.

use std::path::Path;

use base64::Engine as _;
use chrono::{DateTime, FixedOffset, Local, NaiveDate};
use lern_core::altpruefung::KiBeleg;
use lern_core::angaben::{Hilfsmittel, Termin};
use lern_core::ausblick::{self, Ausblick, ProbePlan};
use lern_core::bearbeiten::{self, KapitelZiel, ThemaAngelegt};
use lern_core::bretter::Wer;
use lern_core::karten::McAntwort;
use lern_core::minitest::{self, MiniErgebnis, MiniRueckmeldung, MiniStand, MiniTest};
use lern_core::quelltext::SeitenText;
use lern_core::{kiprobe, pdf, pdf_anmerkungen, pdf_notizen, pdftext};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::State;

use crate::{aktueller_vault, bearbeiten_err, parse_id, AppState};

/// What could come and the mini-tests of a subject; both exist without any exam.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Pruefbereich {
    pub ausblick: Option<Ausblick>,
    pub plan: Option<ProbePlan>,
    pub mini: MiniStand,
}

pub fn pruefbereich_am(
    state: &AppState,
    fach_id: &str,
    heute: NaiveDate,
) -> Result<Pruefbereich, String> {
    let vault = aktueller_vault(state)?;
    let lage = ausblick::lage(&vault, fach_id, heute, None).map_err(|e| e.to_string())?;
    Ok(Pruefbereich {
        ausblick: lage.ausblick,
        plan: lage.plan,
        mini: minitest::stand(&vault, fach_id, heute).map_err(|e| e.to_string())?,
    })
}

pub fn ki_bestaetigen_von(state: &AppState, pruefung_id: &str) -> Result<KiBeleg, String> {
    let id = parse_id(pruefung_id)?;
    let vault = aktueller_vault(state)?;
    kiprobe::bestaetigen(&vault, id).map_err(|e| e.to_string())
}

pub fn mini_starten_von(
    state: &AppState,
    fach_id: &str,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<MiniTest, String> {
    let vault = aktueller_vault(state)?;
    minitest::starten(&vault, fach_id, thema, jetzt).map_err(|e| e.to_string())
}

pub fn mini_antworten_von(
    state: &AppState,
    sitzung: &str,
    karte: &str,
    antwort: &McAntwort,
    jetzt: DateTime<FixedOffset>,
) -> Result<MiniRueckmeldung, String> {
    let vault = aktueller_vault(state)?;
    minitest::antworten(&vault, sitzung, karte, antwort, jetzt).map_err(|e| e.to_string())
}

pub fn mini_beenden_von(
    state: &AppState,
    sitzung: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<MiniErgebnis>, String> {
    let vault = aktueller_vault(state)?;
    minitest::beenden(&vault, sitzung, jetzt).map_err(|e| e.to_string())
}

/// What the UI needs to know about a link of an exam.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PdfStand {
    pub datei: String,
    pub seite: Option<u32>,
    pub vorhanden: bool,
    /// The folder chosen on this device, to say where else the file could lie.
    pub ordner: Option<String>,
    /// Why it is not there although it lies in the folders: its name is there more than once.
    pub hinweis: Option<String>,
}

/// `None` when the link names no local PDF, e.g. a web link.
pub fn pdf_stand_von(state: &AppState, link: &str) -> Result<Option<PdfStand>, String> {
    let Some(v) = pdf::verweis(link) else {
        return Ok(None);
    };
    let vault = aktueller_vault(state)?;
    // A name twice in the folders is no error for the exam: it runs on its task text and says
    // how to make the link unique.
    let (vorhanden, hinweis) = match pdf::finde(&vault, &v.datei) {
        Ok(p) => (p.is_some(), None),
        Err(e) => (
            false,
            Some(format!(
                "{e} Leg die richtige Datei nach quellen/dateien/ im Vault, dann gilt sie."
            )),
        ),
    };
    Ok(Some(PdfStand {
        vorhanden,
        hinweis,
        ordner: Some(
            pdf::ordner(&vault)
                .map_err(|e| e.to_string())?
                .iter()
                .map(|o| o.display().to_string())
                .collect::<Vec<_>>()
                .join(", "),
        )
        .filter(|o| !o.is_empty()),
        datei: v.datei,
        seite: v.seite,
    }))
}

fn pdf_fehler(datei: &str, e: lern_core::Error) -> String {
    let text = e.to_string();
    if text.contains("no local PDF") {
        format!("{datei} liegt nicht auf diesem Gerät.")
    } else if text.contains("too large") {
        format!("{datei} ist zu groß, um es hier zu öffnen.")
    } else if text.contains("original backup") {
        format!("{datei} ist die Originalsicherung und kann nicht überschrieben werden.")
    } else {
        text
    }
}

#[cfg(test)]
pub fn pdf_bytes(state: &AppState, datei: &str) -> Result<Vec<u8>, String> {
    let vault = aktueller_vault(state)?;
    pdf::lies(&vault, datei).map_err(|e| pdf_fehler(datei, e))
}

#[cfg(test)]
pub fn pdf_schreiben_von(
    state: &AppState,
    datei: &str,
    bytes: &[u8],
    stand: &str,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    pdf_anmerkungen::schreibe(&vault, datei, bytes, stand).map_err(|e| pdf_fehler(datei, e))
}

/// The notes in a PDF (0.6, P2), for the marks the app lays over its pages.
#[cfg(test)]
pub fn pdf_notizen_von(state: &AppState, datei: &str) -> Result<Vec<pdf_notizen::Notiz>, String> {
    let vault = aktueller_vault(state)?;
    let bytes = pdf::lies(&vault, datei).map_err(|e| pdf_fehler(datei, e))?;
    pdf_notizen::liste(&bytes).map_err(|e| e.to_string())
}

fn pdf_notiz_mit_frage(
    datei: &str,
    notiz: pdf_notizen::Notiz,
) -> (pdf_notizen::Notiz, Option<String>) {
    let frage =
        pdf_notizen::fragt_tutor(&notiz.text).then(|| pdf_notizen::frage_an_tutor(datei, &notiz));
    (notiz, frage)
}

/// He sets a note at a place. With `@Tutor` in it the second value is what goes to the tutor.
pub fn pdf_notiz_setzen_von(
    state: &AppState,
    datei: &str,
    seite: u32,
    ort: (f64, f64),
    text: &str,
) -> Result<(pdf_notizen::Notiz, Option<String>), String> {
    let vault = aktueller_vault(state)?;
    let notiz = pdf_notizen::setze_in(&vault, datei, seite, Some(ort), text, Wer::Ich, |_| Ok(()))
        .map_err(|e| pdf_fehler(datei, e))?;
    Ok(pdf_notiz_mit_frage(datei, notiz))
}

/// Updates an existing note in a PDF. With `@Tutor` in it the second value goes to the tutor.
pub fn pdf_notiz_bearbeiten_von(
    state: &AppState,
    datei: &str,
    notiz: &str,
    text: &str,
) -> Result<(pdf_notizen::Notiz, Option<String>), String> {
    let vault = aktueller_vault(state)?;
    let aktualisiert = pdf_notizen::bearbeite_in(&vault, datei, notiz, text, |_| Ok(()))
        .map_err(|e| pdf_fehler(datei, e))?;
    Ok(pdf_notiz_mit_frage(datei, aktualisiert))
}

/// Deletes an existing note in a PDF.
pub fn pdf_notiz_loeschen_von(state: &AppState, datei: &str, notiz: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    pdf_notizen::loesche_in(&vault, datei, notiz).map_err(|e| pdf_fehler(datei, e))
}

/// Adds a folder; choosing one never drops those chosen before.
pub fn pdf_ordner_hinzufuegen_von(state: &AppState, ordner: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    pdf::ordner_hinzufuegen(&vault, Path::new(ordner)).map_err(|e| e.to_string())
}

pub fn pruefer_setzen_von(state: &AppState, fach_id: &str, name: &str) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_pruefer(&vault, fach_id, name).map_err(bearbeiten_err)
}

pub fn hilfsmittel_setzen_von(
    state: &AppState,
    fach_id: &str,
    modus: Option<String>,
    text: Option<String>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_hilfsmittel(&vault, fach_id, &Hilfsmittel { modus, text })
        .map_err(bearbeiten_err)
}

/// A further exam date as the UI sends it.
#[derive(Debug, Clone, Deserialize)]
pub struct TerminEingabe {
    pub datum: String,
    pub text: Option<String>,
}

pub fn termine_setzen_von(
    state: &AppState,
    fach_id: &str,
    termine: &[TerminEingabe],
) -> Result<(), String> {
    let termine = termine
        .iter()
        .map(|t| {
            Ok(Termin {
                datum: NaiveDate::parse_from_str(t.datum.trim(), "%Y-%m-%d")
                    .map_err(|_| format!("Kein Datum: {}", t.datum))?,
                text: t.text.clone(),
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let vault = aktueller_vault(state)?;
    bearbeiten::setze_termine(&vault, fach_id, &termine).map_err(bearbeiten_err)
}

/// `neues_kapitel` wins: with it the topic opens a new chapter under that name, which may be
/// empty. Without both it goes to the group without a chapter.
fn ziel(kapitel: Option<u32>, neues_kapitel: Option<&str>) -> KapitelZiel<'_> {
    match (neues_kapitel, kapitel) {
        (Some(name), _) => KapitelZiel::Neu(name),
        (None, Some(n)) => KapitelZiel::Nummer(n),
        (None, None) => KapitelZiel::Ohne,
    }
}

pub fn thema_anlegen_von(
    state: &AppState,
    fach_id: &str,
    titel: &str,
    kapitel: Option<u32>,
    neues_kapitel: Option<&str>,
) -> Result<ThemaAngelegt, String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::thema_anlegen(&vault, fach_id, titel, ziel(kapitel, neues_kapitel))
        .map_err(bearbeiten_err)
}

pub fn thema_verschieben_von(
    state: &AppState,
    thema_id: &str,
    kapitel: Option<u32>,
    neues_kapitel: Option<&str>,
    vor: Option<&str>,
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    bearbeiten::verschiebe_thema(&vault, thema_id, ziel(kapitel, neues_kapitel), vor)
        .map_err(bearbeiten_err)
}

// async: these read and write files, and a PDF can be large.
#[tauri::command]
pub async fn pruefbereich(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Pruefbereich, String> {
    pruefbereich_am(&state, &fach_id, Local::now().date_naive())
}

#[tauri::command]
pub async fn ki_probe_bestaetigen(
    state: State<'_, AppState>,
    pruefung_id: String,
) -> Result<KiBeleg, String> {
    ki_bestaetigen_von(&state, &pruefung_id)
}

#[tauri::command]
pub async fn mini_starten(
    state: State<'_, AppState>,
    fach_id: String,
    thema: Option<String>,
) -> Result<MiniTest, String> {
    mini_starten_von(
        &state,
        &fach_id,
        thema.as_deref(),
        Local::now().fixed_offset(),
    )
}

#[tauri::command]
pub async fn mini_antworten(
    state: State<'_, AppState>,
    sitzung: String,
    karte: String,
    antwort: McAntwort,
) -> Result<MiniRueckmeldung, String> {
    mini_antworten_von(
        &state,
        &sitzung,
        &karte,
        &antwort,
        Local::now().fixed_offset(),
    )
}

#[tauri::command]
pub async fn mini_beenden(
    state: State<'_, AppState>,
    sitzung: String,
) -> Result<Option<MiniErgebnis>, String> {
    mini_beenden_von(&state, &sitzung, Local::now().fixed_offset())
}

#[tauri::command]
pub async fn pdf_stand(
    state: State<'_, AppState>,
    link: String,
) -> Result<Option<PdfStand>, String> {
    pdf_stand_von(&state, &link)
}

// Raw bytes arrive as an ArrayBuffer. pdf.js takes them directly, so neither the asset scope nor
// the CSP has to reach folders outside the vault.
#[tauri::command]
pub async fn pdf_lesen(
    state: State<'_, AppState>,
    datei: String,
) -> Result<tauri::ipc::Response, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::absturz::setze_breadcrumb(&vault, "pdf_oeffnen");
    tokio::task::spawn_blocking(move || {
        pdf::lies(&vault, &datei).map_err(|e| pdf_fehler(&datei, e))
    })
    .await
    .map_err(|_| "PDF-Lesen unerwartet beendet.".to_string())?
    .map(tauri::ipc::Response::new)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateiMeta {
    pub mtime_ms: u64,
    pub groesse: u64,
}

#[tauri::command]
pub async fn pdf_meta(state: State<'_, AppState>, datei: String) -> Result<DateiMeta, String> {
    let vault = aktueller_vault(&state)?;
    let (mtime_ms, groesse) = tokio::task::spawn_blocking(move || {
        pdf::meta(&vault, &datei).map_err(|e| pdf_fehler(&datei, e))
    })
    .await
    .map_err(|_| "PDF-Metadaten unerwartet beendet.".to_string())??;
    Ok(DateiMeta { mtime_ms, groesse })
}

/// One header of a raw request, as base64 of its UTF-8: a header takes no umlauts (`koepfe` in `app/src/api.ts`).
pub(crate) fn kopf(koepfe: &tauri::http::HeaderMap, name: &str) -> Result<String, String> {
    koepfe
        .get(name)
        .and_then(|w| {
            base64::engine::general_purpose::STANDARD
                .decode(w.as_bytes())
                .ok()
        })
        .and_then(|b| String::from_utf8(b).ok())
        .ok_or_else(|| format!("Der Anfrage fehlt „{name}“."))
}

/// The bytes of a PDF to save come raw in the body, not as base64 text a third larger (audit 0.6, finding 30).
pub(crate) fn roh_pdf_bytes<'a>(datei: &str, body: &'a InvokeBody) -> Result<&'a [u8], String> {
    let InvokeBody::Raw(bytes) = body else {
        return Err(format!("Ungültige PDF-Daten für {datei}."));
    };
    if bytes.len() as u64 > pdf::MAX_BYTES {
        return Err(format!("{datei} ist zu groß, um es hier zu speichern."));
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn pdf_schreiben(state: State<'_, AppState>, request: Request<'_>) -> Result<(), String> {
    let datei = kopf(request.headers(), "datei")?;
    let stand = kopf(request.headers(), "stand")?;
    let bytes = roh_pdf_bytes(&datei, request.body())?.to_vec();
    crate::with_vault_blocking(&state, move |vault| {
        pdf_anmerkungen::schreibe(vault, &datei, &bytes, &stand).map_err(|e| pdf_fehler(&datei, e))
    })
    .await
}

#[tauri::command]
pub async fn pdf_notizen(
    state: State<'_, AppState>,
    datei: String,
) -> Result<Vec<pdf_notizen::Notiz>, String> {
    crate::with_vault_blocking(&state, move |vault| {
        let bytes = pdf::lies(vault, &datei).map_err(|e| pdf_fehler(&datei, e))?;
        pdf_notizen::liste(&bytes).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn pdf_notiz_setzen(
    state: State<'_, AppState>,
    datei: String,
    seite: u32,
    x: f64,
    y: f64,
    text: String,
) -> Result<(pdf_notizen::Notiz, Option<String>), String> {
    pdf_notiz_setzen_von(&state, &datei, seite, (x, y), &text)
}

#[tauri::command]
pub async fn pdf_notiz_bearbeiten(
    state: State<'_, AppState>,
    datei: String,
    notiz: String,
    text: String,
) -> Result<(pdf_notizen::Notiz, Option<String>), String> {
    pdf_notiz_bearbeiten_von(&state, &datei, &notiz, &text)
}

#[tauri::command]
pub async fn pdf_notiz_loeschen(
    state: State<'_, AppState>,
    datei: String,
    notiz: String,
) -> Result<(), String> {
    pdf_notiz_loeschen_von(&state, &datei, &notiz)
}

#[tauri::command]
pub async fn pdf_ordner_hinzufuegen(
    state: State<'_, AppState>,
    ordner: String,
) -> Result<(), String> {
    pdf_ordner_hinzufuegen_von(&state, &ordner)
}

#[tauri::command]
pub async fn pdf_ordner_liste(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let vault = aktueller_vault(&state)?;
    Ok(pdf::ordner(&vault)
        .map_err(|e| e.to_string())?
        .iter()
        .map(|o| o.display().to_string())
        .collect())
}

/// The PDFs whose text the app has to read for `suche` and `lies` (`lern_core::pdftext`).
#[tauri::command]
pub async fn pdf_text_offen(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    pdftext::offen(&aktueller_vault(&state)?).map_err(|e| e.to_string())
}

pub fn pdf_text_ablegen_von(
    state: &AppState,
    quelle: &str,
    seiten: &[SeitenText],
    labels: &[String],
) -> Result<(), String> {
    let vault = aktueller_vault(state)?;
    pdftext::ablegen_mit_labels(&vault, quelle, seiten, labels).map_err(|e| e.to_string())?;
    let kanonisch = pdf::fund(&vault, quelle)
        .ok()
        .flatten()
        .map(|f| f.quelle)
        .unwrap_or_else(|| quelle.to_string());
    crate::index_pfad_aktualisieren(
        state,
        vault,
        std::path::PathBuf::from(pdftext::index_pfad(&kanonisch)),
    );
    Ok(())
}

#[tauri::command]
pub async fn pdf_text_ablegen(
    state: State<'_, AppState>,
    quelle: String,
    seiten: Vec<SeitenText>,
    labels: Option<Vec<String>>,
) -> Result<(), String> {
    pdf_text_ablegen_von(&state, &quelle, &seiten, &labels.unwrap_or_default())
}

#[tauri::command]
pub async fn pdf_ordner_entfernen(
    state: State<'_, AppState>,
    ordner: String,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    pdf::ordner_entfernen(&vault, Path::new(&ordner)).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pruefer_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    name: String,
) -> Result<(), String> {
    pruefer_setzen_von(&state, &fach_id, &name)
}

#[tauri::command]
pub async fn hilfsmittel_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    modus: Option<String>,
    text: Option<String>,
) -> Result<(), String> {
    hilfsmittel_setzen_von(&state, &fach_id, modus, text)
}

#[tauri::command]
pub async fn termine_setzen(
    state: State<'_, AppState>,
    fach_id: String,
    termine: Vec<TerminEingabe>,
) -> Result<(), String> {
    termine_setzen_von(&state, &fach_id, &termine)
}

#[tauri::command]
pub async fn thema_anlegen(
    state: State<'_, AppState>,
    fach_id: String,
    titel: String,
    kapitel: Option<u32>,
    neues_kapitel: Option<String>,
) -> Result<ThemaAngelegt, String> {
    thema_anlegen_von(&state, &fach_id, &titel, kapitel, neues_kapitel.as_deref())
}

#[tauri::command]
pub async fn thema_verschieben(
    state: State<'_, AppState>,
    thema_id: String,
    kapitel: Option<u32>,
    neues_kapitel: Option<String>,
    vor: Option<String>,
) -> Result<(), String> {
    thema_verschieben_von(
        &state,
        &thema_id,
        kapitel,
        neues_kapitel.as_deref(),
        vor.as_deref(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::{uebersicht, Vault};
    use std::fs;

    fn fixture() -> (tempfile::TempDir, AppState) {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let f = dir.path().join("faecher/F1-e4");
        fs::create_dir_all(f.join("themen")).unwrap();
        fs::write(
            f.join("fach.md"),
            "---\nid: F1\ntyp: fach\nschema: 1\ntitel: E4\n---\n",
        )
        .unwrap();
        for (id, nr) in [("T1", 1), ("T2", 2)] {
            fs::write(
                f.join(format!("themen/{id}-x.md")),
                format!("---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {id}\nkapitel: 1\nnr: {nr}\n---\n"),
            )
            .unwrap();
        }
        let state = AppState::default();
        open_vault(&state, dir.path()).unwrap();
        (dir, state)
    }

    fn reihe(state: &AppState) -> Vec<String> {
        let vault = aktueller_vault(state).unwrap();
        let heute = "2026-01-01".parse().unwrap();
        uebersicht::faecher(&vault, heute).unwrap().faecher[0]
            .themen
            .iter()
            .map(|t| t.id.clone())
            .collect()
    }

    #[test]
    fn the_app_learns_where_a_pdf_is_and_reads_it() {
        let (dir, state) = fixture();
        assert_eq!(
            pdf_stand_von(&state, "https://example.org/x").unwrap(),
            None
        );
        let s = pdf_stand_von(&state, "alt.pdf#page=3").unwrap().unwrap();
        assert!(!s.vorhanden);
        assert_eq!(s.seite, Some(3));
        assert!(pdf_bytes(&state, "alt.pdf")
            .unwrap_err()
            .contains("nicht auf diesem Gerät"));

        // Outside the vault: a folder inside it is refused.
        let draussen = tempfile::tempdir().unwrap();
        let drive = draussen.path().join("drive");
        fs::create_dir_all(&drive).unwrap();
        fs::write(drive.join("alt.pdf"), "pdf").unwrap();
        assert!(pdf_ordner_hinzufuegen_von(&state, dir.path().to_str().unwrap()).is_err());
        pdf_ordner_hinzufuegen_von(&state, drive.to_str().unwrap()).unwrap();
        let s = pdf_stand_von(&state, "alt.pdf#page=3").unwrap().unwrap();
        assert!(s.vorhanden);
        assert_eq!(s.ordner.as_deref(), drive.to_str());
        assert_eq!(pdf_bytes(&state, "alt.pdf").unwrap(), b"pdf");
        assert_eq!(s.hinweis, None);

        // The name twice below the folder: not there, and the exam says why.
        fs::create_dir_all(drive.join("a")).unwrap();
        fs::write(drive.join("a/zwei.pdf"), "1").unwrap();
        fs::create_dir_all(drive.join("b")).unwrap();
        fs::write(drive.join("b/zwei.pdf"), "2").unwrap();
        let z = pdf_stand_von(&state, "zwei.pdf").unwrap().unwrap();
        assert!(!z.vorhanden);
        assert!(z.hinweis.unwrap().contains("quellen/dateien/"));
    }

    #[test]
    fn he_sets_a_note_in_a_pdf_and_at_tutor_makes_the_question_for_the_tutor() {
        let (_dir, state) = fixture();
        let draussen = tempfile::tempdir().unwrap();
        let original =
            include_bytes!("../../../crates/lern-core/src/testvault/blatt-optik.pdf").as_slice();
        fs::write(draussen.path().join("Skript.pdf"), original).unwrap();
        pdf_ordner_hinzufuegen_von(&state, draussen.path().to_str().unwrap()).unwrap();
        assert_eq!(pdf_notizen_von(&state, "Skript.pdf").unwrap(), []);

        let (n, frage) =
            pdf_notiz_setzen_von(&state, "Skript.pdf", 1, (0.5, 0.25), "Merken!").unwrap();
        assert_eq!(frage, None);
        let (f, frage) = pdf_notiz_setzen_von(
            &state,
            "Skript.pdf",
            1,
            (0.2, 0.6),
            "@Tutor woher kommt der Faktor 4π?",
        )
        .unwrap();
        let frage = frage.unwrap();
        assert!(frage.contains(&f.notiz) && frage.contains("Faktor 4π"));
        let gelesen = pdf_notizen_von(&state, "Skript.pdf").unwrap();
        assert_eq!(
            gelesen.iter().map(|g| &g.notiz).collect::<Vec<_>>(),
            [&n.notiz, &f.notiz]
        );
        assert_eq!(
            fs::read(draussen.path().join("Skript.original.pdf")).unwrap(),
            original
        );
        assert!(pdf_notiz_setzen_von(&state, "Skript.pdf", 2, (0.5, 0.5), "x").is_err());
        assert!(pdf_notiz_setzen_von(&state, "fehlt.pdf", 1, (0.5, 0.5), "x").is_err());

        let (bearbeitet, frage2) =
            pdf_notiz_bearbeiten_von(&state, "Skript.pdf", &n.notiz, "@Tutor neue Frage").unwrap();
        assert_eq!(bearbeitet.text, "@Tutor neue Frage");
        assert!(frage2.as_deref().unwrap_or("").contains(&n.notiz));
        assert_eq!(
            pdf_notizen_von(&state, "Skript.pdf").unwrap()[0].text,
            "@Tutor neue Frage"
        );

        pdf_notiz_loeschen_von(&state, "Skript.pdf", &n.notiz).unwrap();
        assert_eq!(
            pdf_notizen_von(&state, "Skript.pdf")
                .unwrap()
                .iter()
                .map(|g| &g.notiz)
                .collect::<Vec<_>>(),
            [&f.notiz]
        );
    }

    #[test]
    fn pdf_schreiben_creates_backup_once_and_refuses_backups_or_unknown_paths() {
        let (_dir, state) = fixture();
        let draussen = tempfile::tempdir().unwrap();
        let drive = draussen.path().join("drive");
        fs::create_dir_all(&drive).unwrap();
        fs::write(drive.join("alt.pdf"), b"%PDF-1.4\nalt\n").unwrap();
        pdf_ordner_hinzufuegen_von(&state, drive.to_str().unwrap()).unwrap();

        let stand = pdf_anmerkungen::stand;
        pdf_schreiben_von(
            &state,
            "alt.pdf",
            b"%PDF-1.4\nneu1\n",
            &stand(b"%PDF-1.4\nalt\n"),
        )
        .unwrap();
        assert_eq!(pdf_bytes(&state, "alt.pdf").unwrap(), b"%PDF-1.4\nneu1\n");
        assert_eq!(
            fs::read(drive.join("alt.original.pdf")).unwrap(),
            b"%PDF-1.4\nalt\n"
        );

        pdf_schreiben_von(
            &state,
            "alt.pdf",
            b"%PDF-1.4\nneu2\n",
            &stand(b"%PDF-1.4\nneu1\n"),
        )
        .unwrap();
        assert_eq!(pdf_bytes(&state, "alt.pdf").unwrap(), b"%PDF-1.4\nneu2\n");
        assert_eq!(
            fs::read(drive.join("alt.original.pdf")).unwrap(),
            b"%PDF-1.4\nalt\n"
        );

        assert!(
            pdf_schreiben_von(&state, "alt.original.pdf", b"%PDF-1.4\nx\n", "")
                .unwrap_err()
                .contains("Originalsicherung")
        );
        assert!(pdf_schreiben_von(&state, "fehlt.pdf", b"%PDF-1.4\nx\n", "")
            .unwrap_err()
            .contains("nicht auf diesem Gerät"));
    }

    #[test]
    fn a_pdf_to_save_comes_raw_with_its_name_in_a_header() {
        let mut koepfe = tauri::http::HeaderMap::new();
        // "Störung.pdf" as base64 of its UTF-8, as `koepfe` in app/src/api.ts sends it.
        koepfe.insert("datei", "U3TDtnJ1bmcucGRm".parse().unwrap());
        assert_eq!(kopf(&koepfe, "datei").unwrap(), "Störung.pdf");
        assert!(kopf(&koepfe, "vault").unwrap_err().contains("vault"));
        koepfe.insert("vault", "kein base64!".parse().unwrap());
        assert!(kopf(&koepfe, "vault").is_err());

        let roh = InvokeBody::Raw(b"%PDF-1.4\n".to_vec());
        assert_eq!(roh_pdf_bytes("a.pdf", &roh).unwrap(), b"%PDF-1.4\n");
        let json = InvokeBody::Json(serde_json::json!({"daten": "JVBERg=="}));
        assert!(roh_pdf_bytes("a.pdf", &json)
            .unwrap_err()
            .contains("Ungültige PDF-Daten"));
    }

    #[test]
    fn exam_details_arrive_in_the_overview_and_can_be_removed() {
        let (_dir, state) = fixture();
        let angaben = || {
            let vault = aktueller_vault(&state).unwrap();
            let heute = "2026-01-01".parse().unwrap();
            uebersicht::faecher(&vault, heute).unwrap().faecher[0]
                .angaben
                .clone()
        };
        assert_eq!(angaben(), None);
        pruefer_setzen_von(&state, "F1", "Beispiel").unwrap();
        hilfsmittel_setzen_von(
            &state,
            "F1",
            Some("eigene".into()),
            Some("A4, Taschenrechner".into()),
        )
        .unwrap();
        let termin = TerminEingabe {
            datum: "2027-01-20".into(),
            text: Some("2. Antritt".into()),
        };
        termine_setzen_von(&state, "F1", std::slice::from_ref(&termin)).unwrap();
        let a = angaben().unwrap();
        assert_eq!(a.prof.as_deref(), Some("Beispiel"));
        assert_eq!(a.termine.len(), 1);
        assert_eq!(a.hilfsmittel.unwrap().modus.as_deref(), Some("eigene"));

        pruefer_setzen_von(&state, "F1", "").unwrap();
        hilfsmittel_setzen_von(&state, "F1", None, None).unwrap();
        termine_setzen_von(&state, "F1", &[]).unwrap();
        assert_eq!(angaben(), None);

        let falsch = TerminEingabe {
            datum: "morgen".into(),
            text: None,
        };
        assert!(termine_setzen_von(&state, "F1", &[falsch]).is_err());
    }

    #[test]
    fn a_subject_without_exams_still_has_an_exam_area() {
        let (_dir, state) = fixture();
        let heute = "2026-01-01".parse().unwrap();
        let b = pruefbereich_am(&state, "F1", heute).unwrap();
        assert_eq!(b.ausblick, None);
        assert!(b.mini.frei.is_empty() && b.mini.zuletzt.is_none());
        assert_eq!(b.plan.unwrap().themen.len(), 2);
        assert!(pruefbereich_am(&state, "F2", heute).is_err());
    }

    #[test]
    fn a_mini_test_refuses_a_subject_without_free_questions() {
        let (_dir, state) = fixture();
        let t = Local::now().fixed_offset();
        let e = mini_starten_von(&state, "F1", None, t).unwrap_err();
        assert!(e.contains("noch keine Fragen"), "{e}");
        let antwort = McAntwort::default();
        assert!(mini_antworten_von(&state, "s", "k", &antwort, t).is_err());
    }

    #[test]
    fn only_a_generated_exam_can_be_confirmed() {
        let (dir, state) = fixture();
        assert!(ki_bestaetigen_von(&state, "kaputt").is_err());
        let id = lern_core::Id::new();
        fs::create_dir_all(dir.path().join("faecher/F1-e4/pruefungen")).unwrap();
        fs::write(
            dir.path()
                .join(format!("faecher/F1-e4/pruefungen/{id}-p.md")),
            format!("---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: P\nart: pruefung\n---\n"),
        )
        .unwrap();
        let e = ki_bestaetigen_von(&state, &id.to_string()).unwrap_err();
        assert!(e.contains("keine KI-Probeprüfung"), "{e}");
    }

    #[test]
    fn topics_are_created_and_moved_by_chapter_and_place() {
        let (_dir, state) = fixture();
        let neu = thema_anlegen_von(&state, "F1", "Drittes", Some(1), None).unwrap();
        assert_eq!(neu.kapitel, Some(1));
        assert_eq!(reihe(&state), ["T1", "T2", neu.id.as_str()]);

        thema_verschieben_von(&state, &neu.id, Some(1), None, Some("T1")).unwrap();
        assert_eq!(reihe(&state), [neu.id.as_str(), "T1", "T2"]);

        thema_verschieben_von(&state, &neu.id, None, Some("Neu"), None).unwrap();
        assert_eq!(reihe(&state), ["T1", "T2", neu.id.as_str()]);

        thema_verschieben_von(&state, "T1", None, None, None).unwrap();
        assert_eq!(reihe(&state), ["T2", neu.id.as_str(), "T1"]);

        assert!(thema_anlegen_von(&state, "F1", " ", None, None)
            .unwrap_err()
            .contains("leer"));
    }

    #[test]
    fn pdf_text_ablegen_indexiert_sofort_ohne_refresh() {
        let (_dir, state) = fixture();
        let draussen = tempfile::tempdir().unwrap();
        fs::create_dir_all(draussen.path().join("Optik")).unwrap();
        fs::write(
            draussen.path().join("Optik/Skript.pdf"),
            lern_core::testvault::pdf("Skript", 4),
        )
        .unwrap();
        pdf_ordner_hinzufuegen_von(&state, draussen.path().to_str().unwrap()).unwrap();

        let vault = aktueller_vault(&state).unwrap();
        *state.such_index.lock().unwrap() = Some(lern_core::index::Index::open(&vault).unwrap());

        let start = std::time::Instant::now();
        // Short name resolves to canonical `Optik/Skript.pdf`; hook must update that exact path.
        pdf_text_ablegen_von(
            &state,
            "Skript.pdf",
            &[SeitenText {
                seite: 3,
                text: "Beugungsgitter_IDX03 Phasenverschiebung".into(),
            }],
            &["1".into(), "2".into(), "S. 3".into()],
        )
        .unwrap();

        let budget = std::time::Duration::from_millis(250);
        let treffer = loop {
            let hits = state
                .such_index
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .search_fast("Beugungsgitter_IDX03", 10)
                .unwrap();
            if !hits.is_empty() {
                break hits;
            }
            assert!(
                start.elapsed() < budget,
                "PDF-Text nach pdf_text_ablegen nicht innerhalb {budget:?} im such_index"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        assert_eq!(treffer[0].typ.as_deref(), Some("pdf_seite"));
        assert_eq!(treffer[0].seite, Some(3));
        assert_eq!(treffer[0].quelle.as_deref(), Some("Optik/Skript.pdf"));
        assert_eq!(treffer[0].label.as_deref(), Some("S. 3"));
    }
}
