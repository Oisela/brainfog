//! The buttons of closing a whiteboard (0.7, K5) as Tauri commands: „Aufräumen“ (with
//! handwriting typesetting, K5d) and saving the clean solution next to the sheet (Markdown or
//! PDF). What both do decides `lern_core::bretter::abschluss`.

use std::path::Path;
#[cfg(feature = "abo-motor")]
use std::sync::Arc;

use chrono::Local;
use lern_core::bretter::abschluss::merken::{self, Entscheidung, Vorschlag};
use lern_core::bretter::abschluss::{self, ErkannteNotiz, HandschriftNotiz, Mindmap};
use lern_core::bretter::uebung::{self, FeynmanOffen};
use lern_core::verbindungen::{
    Tutor, ART_ABO, ART_API, ART_EIGENER_SERVER, ART_GOOGLE_API, ART_OPENAI_ABO, ART_OPENAI_API,
    ART_OPENROUTER,
};
use lern_core::{Id, Vault};
use lern_ki_http::{
    Client, Gemini, GeminiKonfig, Konfig, OpenAi, OpenAiKonfig, HANDSCHRIFT_MAX_TOKENS, OHNE_KEY,
};
use tauri::State;

use crate::tutor::TutorState;
use crate::verbindungen;
use crate::{aktueller_vault, AppState};

#[tauri::command]
pub async fn abschluss_vorschlag(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Option<Vorschlag>, String> {
    merken::vorschlag(&aktueller_vault(&state)?, &brett).map_err(|e| e.to_string())
}

/// NO9b: the Feynman points he named in no explanation, per task; the core counts, the window shows.
#[tauri::command]
pub async fn abschluss_feynman_offen(
    state: State<'_, AppState>,
    brett: String,
) -> Result<Vec<FeynmanOffen>, String> {
    uebung::feynman_offen(&aktueller_vault(&state)?, &brett).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn abschluss_entscheiden<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    brett: String,
    plan: String,
    entscheidung: Entscheidung,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = tauri::Manager::state::<AppState>(&app);
        // Keep two confirmations or a vault restore from interleaving the reads and writes.
        let _lauf = state.git_lauf.lock().unwrap_or_else(|e| e.into_inner());
        let vault = aktueller_vault(&state)?;
        let proposal = merken::vorschlag(&vault, &brett).map_err(|e| e.to_string())?;
        if !proposal.is_some_and(|p| p.plan == plan) {
            return Err(
                "Der Abschluss gehört nicht mehr zum aktuellen Stand dieses Whiteboards.".into(),
            );
        }
        let jetzt = Local::now().fixed_offset();
        let ids =
            merken::entscheiden(&vault, &brett, &entscheidung, jetzt).map_err(|e| e.to_string())?;
        let cortex = lern_core::bretter::fuer_tutor(&vault, &brett)
            .ok()
            .and_then(|k| k.cortex);
        if let Some(cortex) = cortex.as_deref() {
            let _ =
                lern_core::sitzung_steckbrief::erstelle_lokal(&vault, Some(cortex), &brett, jetzt);
            crate::cortex::starte_sitzung_steckbrief(&app, vault, cortex.to_string(), brett, jetzt);
        }
        Ok(ids)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Recognizes handwritten notes on the configured `Tutor::Frei` connection (fast model, low
/// effort). Used only when the board actually has unrecognized handwriting.
async fn erkenne_handschrift(
    app: &tauri::AppHandle,
    tutor: &TutorState,
    vault: &Vault,
    titel: &str,
    notizen: &[HandschriftNotiz],
) -> Result<(Vec<ErkannteNotiz>, Vec<String>), String> {
    let daten = crate::sicherung::daten_ordner(app)?;
    erkenne_handschrift_aus(&daten, tutor, vault, titel, notizen).await
}

async fn erkenne_handschrift_aus(
    daten: &Path,
    tutor: &TutorState,
    vault: &Vault,
    titel: &str,
    notizen: &[HandschriftNotiz],
) -> Result<(Vec<ErkannteNotiz>, Vec<String>), String> {
    let _belegt = tutor.panel.belege().map_err(|e| e.to_string())?;
    let v = verbindungen::fuer_aus(daten, Tutor::Frei)?;
    let modell = if v.modelle.schnell.trim().is_empty() {
        v.modelle.normal.clone()
    } else {
        v.modelle.schnell.clone()
    };
    match v.art.as_str() {
        #[cfg(feature = "abo-motor")]
        ART_ABO => {
            let transport =
                crate::abo_motor::AboTransport::neu(&modell, "low", daten, Arc::clone(&tutor.abo));
            lern_ki_http::handschrift_erkennen(&transport, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        #[cfg(not(feature = "abo-motor"))]
        ART_ABO => Err("Das Abo gibt es in dieser Fassung der App nicht.".into()),
        ART_OPENAI_ABO => {
            let token = verbindungen::chatgpt_token(false).await?;
            let konfig = OpenAiKonfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                abo: true,
                aufwand: Some("low".into()),
                ..OpenAiKonfig::default()
            };
            let client = OpenAi::neu(&token, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            lern_ki_http::handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_OPENAI_API => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = OpenAiKonfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: Some("low".into()),
                ..OpenAiKonfig::default()
            };
            let client = OpenAi::neu(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            lern_ki_http::handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_OPENROUTER => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = OpenAiKonfig {
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: Some("low".into()),
                ..OpenAiKonfig::openrouter(modell)
            };
            let client = OpenAi::openrouter(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            lern_ki_http::handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_EIGENER_SERVER => {
            let client =
                verbindungen::eigener_client(&v, modell, HANDSCHRIFT_MAX_TOKENS, false).await?;
            lern_ki_http::handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_GOOGLE_API => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = GeminiKonfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: Some("low".into()),
                ..GeminiKonfig::default()
            };
            let client = Gemini::neu(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            lern_ki_http::handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        ART_API => {
            let key = verbindungen::key(&v, false).await?.ok_or(OHNE_KEY)?;
            let konfig = Konfig {
                modell,
                max_tokens: HANDSCHRIFT_MAX_TOKENS,
                aufwand: "low".into(),
                ..Konfig::default()
            };
            let client = Client::neu(&key, konfig)
                .map_err(|e| e.to_string())?
                .mit_verbindung(Some(v.id.clone()));
            lern_ki_http::handschrift_erkennen(&client, vault, titel, notizen)
                .await
                .map_err(|e| e.to_string())
        }
        _ => Err(format!(
            "„{}“ ist kein Sprachmodell und kann hier nicht genutzt werden.",
            v.name
        )),
    }
}

/// Validates a user-selected sketch image (base64, PNG/JPEG/WebP, within `MAX_BILD` and max
/// edge) before touching the vault or any vision provider.
fn pruefe_handschrift_bild(b64: &str) -> Result<Vec<u8>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use lern_core::bruecke::{pruefe_bild, MAX_BILD};

    if b64.is_empty() {
        return Err("Das Bild ist leer.".into());
    }
    if b64.len() > MAX_BILD.div_ceil(3) * 4 {
        return Err("Das Bild ist zu groß (höchstens 2 MB).".into());
    }
    let bytes = STANDARD
        .decode(b64)
        .map_err(|_| "Bild nicht lesbar.".to_string())?;
    if bytes.is_empty() {
        return Err("Das Bild ist leer.".into());
    }
    if bytes.len() > MAX_BILD {
        return Err("Das Bild ist zu groß (höchstens 2 MB).".into());
    }
    let endung = match bytes.as_slice() {
        [0xFF, 0xD8, ..] => "jpg",
        [0x89, b'P', b'N', b'G', ..] => "png",
        [b'R', b'I', b'F', b'F', ..] => "webp",
        _ => return Err("Nur PNG, JPEG oder WebP sind erlaubt.".into()),
    };
    pruefe_bild(&format!("skizze.{endung}"), &bytes)?;
    Ok(bytes)
}

/// FL7C: recognizes handwriting/formulas from a single chosen PNG/JPEG/WebP image through the
/// existing `handschrift_erkennen` bridge (`Tutor::Frei`, fast model, low effort).
#[tauri::command]
pub async fn handschrift_erkennen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    titel: String,
    bild: String,
) -> Result<String, String> {
    let bytes = pruefe_handschrift_bild(&bild)?;
    let vault = aktueller_vault(&state)?;
    let notiz = HandschriftNotiz {
        ids: vec!["skizze".into()],
        png: bytes,
    };
    let (erkannt, _) = erkenne_handschrift(&app, &tutor, &vault, &titel, &[notiz]).await?;
    let texte: Vec<String> = erkannt.into_iter().map(|n| n.inhalt).collect();
    if texte.is_empty() {
        return Err("Keine lesbare Handschrift oder Formel im Bild erkannt.".into());
    }
    Ok(texte.join("\n"))
}

/// Typesets unrecognized handwriting (when a connection is available) and moves the branches on
/// the board (`brett_aendere`), taking nothing away; the map it gives is as written.
#[tauri::command]
pub async fn brett_aufraeumen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    tutor: State<'_, TutorState>,
    brett: String,
) -> Result<Mindmap, String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = Local::now().fixed_offset();
    let vault_les = vault.clone();
    let brett_les = brett.clone();
    let (titel, notizen) = crate::tutor::blockierend(move || {
        abschluss::handschrift_notizen(&vault_les, &brett_les).map_err(|e| e.to_string())
    })
    .await?;
    // If offline, unconfigured or recognition fails, tidying up still works and keeps the strokes
    // as handwriting branches (nothing is lost, and a later press can recognize them).
    let (erkannt, ungelesen) = if notizen.is_empty() {
        (Vec::new(), Vec::new())
    } else {
        match erkenne_handschrift(&app, &tutor, &vault, &titel, &notizen).await {
            Ok(r) => r,
            Err(fehler) => {
                eprintln!("handschrift_erkennen: {fehler}");
                (Vec::new(), Vec::new())
            }
        }
    };
    let git_lauf = std::sync::Arc::clone(&state.git_lauf);
    crate::tutor::blockierend(move || {
        let _lauf = git_lauf.lock().unwrap_or_else(|e| e.into_inner());
        abschluss::aufraeumen_mit_handschrift(&vault, &brett, &erkannt, &ungelesen, jetzt)
            .map_err(|e| e.to_string())
    })
    .await
}

/// The mind map as it would be, written nowhere: for refreshing the view, so only the click on
/// „Aufräumen“ writes.
#[tauri::command]
pub async fn brett_mindmap(state: State<'_, AppState>, brett: String) -> Result<Mindmap, String> {
    let vault = aktueller_vault(&state)?;
    abschluss::ansehen(&vault, &brett, Local::now().fixed_offset()).map_err(|e| e.to_string())
}

/// „Alte Anordnung“: moves back what the last „Aufräumen“ moved.
#[tauri::command]
pub async fn brett_alte_anordnung(state: State<'_, AppState>, brett: String) -> Result<(), String> {
    let git_lauf = std::sync::Arc::clone(&state.git_lauf);
    let vault = aktueller_vault(&state)?;
    crate::tutor::blockierend(move || {
        let _lauf = git_lauf.lock().unwrap_or_else(|e| e.into_inner());
        abschluss::alte_anordnung(&vault, &brett, Local::now().fixed_offset())
            .map_err(|e| e.to_string())
    })
    .await
}

fn kennung(blatt: Option<String>) -> Result<Option<Id>, String> {
    blatt
        .map(|b| b.parse().map_err(|_| format!("{b} ist keine Kennung")))
        .transpose()
}

/// `blatt` is the fixed ID of the sheet beside the board, if the app knows one; an exercise
/// knows its own. Gives the new file's path in its Datei-Vault.
#[tauri::command]
pub async fn loesung_speichern(
    state: State<'_, AppState>,
    brett: String,
    kachel: String,
    blatt: Option<String>,
) -> Result<String, String> {
    let vault = aktueller_vault(&state)?;
    let blatt = kennung(blatt)?;
    abschluss::loesung_speichern(&vault, &brett, &kachel, blatt).map_err(|e| e.to_string())
}

/// „Als PDF speichern“: as [`loesung_speichern`], the same solution as `<Titel> Lösung.pdf`.
#[tauri::command]
pub async fn loesung_pdf_speichern(
    state: State<'_, AppState>,
    brett: String,
    kachel: String,
    blatt: Option<String>,
) -> Result<String, String> {
    let blatt = kennung(blatt)?;
    crate::with_vault_blocking(&state, move |vault| {
        abschluss::loesung_pdf_speichern(vault, &brett, &kachel, blatt).map_err(|e| e.to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::bretter::{self, protokoll};
    use lern_core::objekte::{self, Typ};
    use serde_json::json;
    use tauri::Manager;

    #[test]
    fn closing_commands_only_create_cards_on_confirmation_of_the_current_plan() {
        tauri::async_runtime::block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let vault = Vault::init(dir.path()).unwrap();
            vault.set_device("pc").unwrap();
            let fach = lern_core::anlegen::fach_anlegen(&vault, "Elektrodynamik", true).unwrap();
            let thema =
                objekte::create(&vault, Typ::Thema, "Gauß", Some(fach.parse().unwrap())).unwrap();
            let brett = bretter::anlegen(&vault, "Gauß", Some(&fach), None, None)
                .unwrap()
                .id;
            let plan = Id::new().to_string();
            let state = AppState::default();
            *state.vault.lock().unwrap() = Some(vault.clone());
            let app = tauri::test::mock_app();
            app.manage(state);
            let state = || app.state::<AppState>();
            let write = |event: serde_json::Value| {
                protokoll::schreibe(
                    &vault,
                    event.as_object().unwrap().clone(),
                    Local::now().fixed_offset(),
                )
                .unwrap();
            };
            write(json!({"art": "wb_plan", "brett": brett, "plan": plan,
                "ablauf": "lektion", "schritte": [{"titel": "Gauß"}]}));
            assert!(abschluss_vorschlag(state(), brett.clone())
                .await
                .unwrap()
                .is_none());
            write(json!({"art": "wb_plan_ende", "brett": brett, "plan": plan}));
            write(
                json!({"art": "wb_abschluss_vorschlag", "brett": brett, "plan": plan,
                "merken": ["Symmetrie zuerst."], "formeln": [], "karten": [{
                    "art": "formel", "thema": thema.id().unwrap(), "frage": "Welche Formel?",
                    "loesung": "$E = 0$", "warum": "Folgt aus der Symmetrie."
                }]}),
            );
            let proposal = abschluss_vorschlag(state(), brett.clone())
                .await
                .unwrap()
                .unwrap();
            assert!(!proposal.entschieden);
            let mut decision = abschluss::merken::Entscheidung {
                merken: proposal.merken,
                karten: proposal.karten,
                formeln: vec![],
            };
            decision.karten[0].frage = "Was folgt aus der Symmetrie?".into();
            let cards = || objekte::list(&vault, Typ::Karte).unwrap().0;
            assert!(cards().is_empty());
            assert!(abschluss_entscheiden(
                app.handle().clone(),
                brett.clone(),
                Id::new().to_string(),
                decision.clone()
            )
            .await
            .is_err());
            assert!(cards().is_empty());
            assert_eq!(
                abschluss_entscheiden(
                    app.handle().clone(),
                    brett.clone(),
                    plan.clone(),
                    decision.clone()
                )
                .await
                .unwrap()
                .len(),
                1
            );
            assert!(
                abschluss_vorschlag(state(), brett.clone())
                    .await
                    .unwrap()
                    .unwrap()
                    .entschieden
            );
            assert!(
                abschluss_entscheiden(app.handle().clone(), brett, plan, decision)
                    .await
                    .is_err()
            );
            assert_eq!(cards().len(), 1);
        });
    }

    #[test]
    fn erkenne_handschrift_lehnt_ab_wenn_slot_belegt() {
        tauri::async_runtime::block_on(async {
            let daten = tempfile::tempdir().unwrap();
            let vault_dir = tempfile::tempdir().unwrap();
            let vault = Vault::init(vault_dir.path()).unwrap();
            let tutor = TutorState::default();
            let _sperre = tutor.panel.belege().unwrap();

            let err = erkenne_handschrift_aus(daten.path(), &tutor, &vault, "Brett", &[])
                .await
                .unwrap_err();
            assert_eq!(err, lern_ki_http::TutorFehler::Beschaeftigt.to_string());
        });
    }

    fn test_png(breite: u32, hoehe: u32) -> Vec<u8> {
        let img = image::GrayImage::from_pixel(breite, hoehe, image::Luma([255]));
        let mut out = Vec::new();
        image::DynamicImage::ImageLuma8(img)
            .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    fn test_jpeg(breite: u32, hoehe: u32) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(breite, hoehe, image::Rgb([255, 255, 255]));
        let mut out = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(
                &mut std::io::Cursor::new(&mut out),
                image::ImageFormat::Jpeg,
            )
            .unwrap();
        out
    }

    fn test_webp_vp8l(breite: u32, hoehe: u32) -> Vec<u8> {
        let bits = (breite - 1) | ((hoehe - 1) << 14);
        let mut out = b"RIFF\x00\x00\x00\x00WEBPVP8L\x05\x00\x00\x00\x2f".to_vec();
        out.extend_from_slice(&bits.to_le_bytes());
        let len = (out.len() as u32) - 8;
        out[4..8].copy_from_slice(&len.to_le_bytes());
        out
    }

    #[test]
    fn pruefe_handschrift_bild_validiert_typ_und_groesse() {
        use base64::{engine::general_purpose::STANDARD, Engine};

        let png = test_png(16, 12);
        let jpg = test_jpeg(16, 12);
        let webp = test_webp_vp8l(16, 12);
        assert_eq!(
            pruefe_handschrift_bild(&STANDARD.encode(&png)).unwrap(),
            png
        );
        assert_eq!(
            pruefe_handschrift_bild(&STANDARD.encode(&jpg)).unwrap(),
            jpg
        );
        assert_eq!(
            pruefe_handschrift_bild(&STANDARD.encode(&webp)).unwrap(),
            webp
        );

        assert!(pruefe_handschrift_bild("").is_err());
        assert!(pruefe_handschrift_bild("kein-base64!!!").is_err());
        assert!(pruefe_handschrift_bild(&STANDARD.encode(b"GIF89a...")).is_err());
        assert!(pruefe_handschrift_bild(&STANDARD.encode(b"<svg></svg>")).is_err());
        assert!(pruefe_handschrift_bild(&STANDARD.encode(b"RIFFxxxxWAVEfmt ")).is_err());
        let zu_gross = vec![0u8; lern_core::bruecke::MAX_BILD + 1];
        assert!(pruefe_handschrift_bild(&STANDARD.encode(&zu_gross)).is_err());
    }
}
