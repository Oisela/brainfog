//! "Heute" as Tauri commands: the info field, and the one place that fetches weather and
//! calendar. What is due, how answers are read and where they stay decides
//! `lern_core::aussen`; this only reads the clock and moves bytes.
//!
//! The calendar address never goes back to the web view and never into a message: the only
//! error text here comes from the core or is written here.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{DateTime, FixedOffset, Local};
use lern_core::aussen::{self, AussenEinstellung, AussenStand, KalenderQuelle, MAX_ANTWORT_BYTES};
use lern_core::zeitplan::{self, HeuteLage};
use lern_core::Vault;
use lern_ki_http::{hole, AbrufFehler};
use tauri::State;

use crate::{aktueller_vault, tutor, AppState};

/// One round of fetches at a time: "Heute" can open again while the last one still waits.
static HOLT: AtomicBool = AtomicBool::new(false);

struct Riegel;

impl Riegel {
    fn nimm() -> Option<Self> {
        (!HOLT.swap(true, Ordering::SeqCst)).then_some(Riegel)
    }
}

impl Drop for Riegel {
    fn drop(&mut self) {
        HOLT.store(false, Ordering::SeqCst);
    }
}

/// Reads a local file up to `max` bytes; returns `None` on I/O error or if it is larger.
fn lies_begrenzt(pfad: &std::path::Path, max: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    let f = std::fs::File::open(pfad).ok()?;
    let mut buf = Vec::new();
    f.take(max as u64 + 1).read_to_end(&mut buf).ok()?;
    (buf.len() <= max).then_some(buf)
}

/// Fetches what is due and stores it. `holen` is the network, so a test can count the calls.
/// A failure is not an error: the field keeps the last state.
pub async fn aktualisieren<F, Fut>(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    holen: F,
) -> Result<(), String>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, AbrufFehler>>,
{
    let faellig = aussen::faellig(vault, jetzt);
    if let Some((ort, url)) = faellig.wetter {
        let antwort = holen(url).await.ok();
        let text = antwort.as_deref().map(String::from_utf8_lossy);
        aussen::wetter_merken(vault, &ort, jetzt, text.as_deref()).map_err(|e| e.to_string())?;
    }
    if let Some(quelle) = faellig.kalender {
        let antwort = match &quelle {
            KalenderQuelle::Adresse(url) => holen(url.clone()).await.ok(),
            KalenderQuelle::Datei(pfad) => lies_begrenzt(pfad, MAX_ANTWORT_BYTES),
        };
        aussen::kalender_merken(vault, &quelle, jetzt, antwort.as_deref())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// async: reads every lesson and log; the clock is read here and passed into the core.
#[tauri::command]
pub async fn heute_lage(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<HeuteLage, String> {
    let vault = aktueller_vault(&state)?;
    let key_da = tutor::tutor_key_da(app).await.unwrap_or(false);
    zeitplan::heute_lage(&vault, Local::now().fixed_offset(), key_da).map_err(|e| e.to_string())
}

/// The last known state from local files: "Heute" shows it at once, without the network.
#[tauri::command]
pub async fn aussen_stand(state: State<'_, AppState>) -> Result<AussenStand, String> {
    let vault = aktueller_vault(&state)?;
    Ok(aussen::stand(&vault, Local::now().fixed_offset()))
}

/// Fetches what is due and returns the new state. Without settings nothing is due, so no request
/// goes out.
#[tauri::command]
pub async fn aussen_aktualisieren(state: State<'_, AppState>) -> Result<AussenStand, String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = Local::now().fixed_offset();
    if let Some(_riegel) = Riegel::nimm() {
        aktualisieren(&vault, jetzt, |url| async move {
            hole(&url, MAX_ANTWORT_BYTES).await
        })
        .await?;
    }
    Ok(aussen::stand(&vault, Local::now().fixed_offset()))
}

#[tauri::command]
pub async fn aussen_einstellung(state: State<'_, AppState>) -> Result<AussenEinstellung, String> {
    Ok(aussen::einstellung(&aktueller_vault(&state)?))
}

/// Looks the place up once and sets it; an empty name switches the weather off.
#[tauri::command]
pub async fn wetter_ort_setzen(
    state: State<'_, AppState>,
    name: String,
) -> Result<AussenEinstellung, String> {
    let vault = aktueller_vault(&state)?;
    let ort = match name.trim() {
        "" => None,
        name => {
            let antwort = hole(&aussen::ort_url(name), MAX_ANTWORT_BYTES)
                .await
                .map_err(|_| "Der Wetterdienst ist gerade nicht erreichbar.".to_string())?;
            let ort = aussen::ort_aus_antwort(&String::from_utf8_lossy(&antwort))
                .ok_or_else(|| "Diesen Ort finde ich nicht.".to_string())?;
            Some(ort)
        }
    };
    aussen::ort_setzen(&vault, ort).map_err(|e| e.to_string())?;
    Ok(aussen::einstellung(&vault))
}

/// Sets the calendar; an empty text switches it off. Whether the source answers shows on "Heute".
#[tauri::command]
pub async fn kalender_setzen(
    state: State<'_, AppState>,
    quelle: String,
) -> Result<AussenEinstellung, String> {
    let vault = aktueller_vault(&state)?;
    let quelle = match quelle.trim() {
        "" => None,
        text => Some(aussen::kalender_quelle(text).map_err(str::to_string)?),
    };
    aussen::kalender_setzen(&vault, quelle).map_err(|e| e.to_string())?;
    Ok(aussen::einstellung(&vault))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::aussen::Ort;
    use std::sync::atomic::AtomicUsize;

    const ICS: &str = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Vorlesung\r\n\
        DTSTART:20261102T101500\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    const WETTER: &str = r#"{"current":{"temperature_2m":11.6,"weather_code":3},"daily":{"temperature_2m_max":[14.2],"temperature_2m_min":[7.9]}}"#;

    fn um(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn berlin() -> Ort {
        Ort {
            name: "Berlin".into(),
            breite: 52.5,
            laenge: 13.4,
        }
    }

    fn block<T>(f: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn without_settings_no_request_goes_out() {
        let (_d, v) = vault();
        let aufrufe = AtomicUsize::new(0);
        block(aktualisieren(&v, um("2026-11-02T09:00:00+01:00"), |_| {
            aufrufe.fetch_add(1, Ordering::SeqCst);
            async { Ok(Vec::new()) }
        }))
        .unwrap();
        assert_eq!(aufrufe.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn what_is_set_is_fetched_once_and_then_stays_fresh() {
        let (_d, v) = vault();
        aussen::ort_setzen(&v, Some(berlin())).unwrap();
        let quelle = aussen::kalender_quelle("webcal://k.example/geheim.ics").unwrap();
        aussen::kalender_setzen(&v, Some(quelle)).unwrap();
        let jetzt = um("2026-11-02T09:00:00+01:00");
        let urls = std::sync::Mutex::new(Vec::new());
        let holen = |url: String| {
            urls.lock().unwrap().push(url.clone());
            async move {
                Ok(if url.ends_with(".ics") {
                    ICS.as_bytes().to_vec()
                } else {
                    WETTER.as_bytes().to_vec()
                })
            }
        };
        block(aktualisieren(&v, jetzt, holen)).unwrap();
        block(aktualisieren(&v, jetzt, holen)).unwrap();
        let urls = urls.into_inner().unwrap();
        assert_eq!(urls.len(), 2, "{urls:?}");
        assert!(urls[0].starts_with("https://api.open-meteo.com/"));
        assert_eq!(urls[1], "https://k.example/geheim.ics");
        let stand = aussen::stand(&v, jetzt);
        assert_eq!(stand.wetter.unwrap().grad, 12);
        assert_eq!(stand.kalender.unwrap().termine[0].titel, "Vorlesung");
    }

    #[test]
    fn a_failing_network_is_no_error_and_keeps_the_last_state() {
        let (_d, v) = vault();
        aussen::ort_setzen(&v, Some(berlin())).unwrap();
        block(aktualisieren(
            &v,
            um("2026-11-02T09:00:00+01:00"),
            |_| async { Ok(WETTER.as_bytes().to_vec()) },
        ))
        .unwrap();
        let morgen = um("2026-11-03T09:00:00+01:00");
        block(aktualisieren(&v, morgen, |_| async {
            Err(AbrufFehler::Netz)
        }))
        .unwrap();
        assert_eq!(aussen::stand(&v, morgen).wetter.unwrap().stand_tage, 1);
    }

    #[test]
    fn a_calendar_file_needs_no_network() {
        let (dir, v) = vault();
        let datei = dir.path().join("k.ics");
        std::fs::write(&datei, ICS).unwrap();
        let quelle = aussen::kalender_quelle(&datei.display().to_string()).unwrap();
        aussen::kalender_setzen(&v, Some(quelle)).unwrap();
        let jetzt = um("2026-11-02T09:00:00+01:00");
        block(aktualisieren(&v, jetzt, |_| async {
            Err(AbrufFehler::Netz)
        }))
        .unwrap();
        assert_eq!(aussen::stand(&v, jetzt).kalender.unwrap().termine.len(), 1);
    }

    /// Real network, by hand: `cargo test --locked aussen -- --ignored`. Needs no key and shows
    /// that the TLS stack works and the core reads what Open-Meteo really answers.
    #[test]
    #[ignore]
    fn open_meteo_answers_what_the_core_reads() {
        let (_d, v) = vault();
        let antwort = block(hole(&aussen::ort_url("Berlin"), MAX_ANTWORT_BYTES)).unwrap();
        let ort = aussen::ort_aus_antwort(&String::from_utf8_lossy(&antwort)).unwrap();
        assert!(ort.name.starts_with("Berlin"), "{}", ort.name);
        aussen::ort_setzen(&v, Some(ort)).unwrap();
        let jetzt = Local::now().fixed_offset();
        block(aktualisieren(&v, jetzt, |url| async move {
            hole(&url, MAX_ANTWORT_BYTES).await
        }))
        .unwrap();
        let wetter = aussen::stand(&v, jetzt).wetter.unwrap();
        assert!(wetter.tief.is_some() && wetter.hoch.is_some(), "{wetter:?}");
        assert_eq!(wetter.stunden.len(), 3, "{wetter:?}");
    }

    #[test]
    fn only_one_round_runs_at_a_time() {
        let erster = Riegel::nimm().unwrap();
        assert!(Riegel::nimm().is_none());
        drop(erster);
        assert!(Riegel::nimm().is_some());
    }

    #[test]
    fn bounded_read_rejects_oversized_file() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("k.ics");
        std::fs::write(&p, b"123456").unwrap();
        assert_eq!(lies_begrenzt(&p, 6).as_deref(), Some(&b"123456"[..]));
        assert!(lies_begrenzt(&p, 5).is_none());
    }
}
