//! News on "Heute" as Tauri commands, and the one place that fetches the feeds. What is due, how
//! a feed is read and what shows decides `lern_core::nachrichten`; this only reads the clock and
//! moves bytes. Time and size limits and the https-only redirects are those of `hole`.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{DateTime, FixedOffset, Local};
use lern_core::nachrichten::{self, NachrichtenStand, MAX_ANTWORT_BYTES};
use lern_core::Vault;
use lern_ki_http::{hole, AbrufFehler};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::{aktueller_vault, AppState};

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

/// Fetches what is due and stores it. `holen` is the network, so a test can count the calls.
/// A failure is not an error: the line keeps the last state.
pub async fn aktualisieren<F, Fut>(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    holen: F,
) -> Result<(), String>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<Vec<u8>, AbrufFehler>>,
{
    for quelle in nachrichten::faellig(vault, jetzt) {
        let antwort = holen(quelle.adresse.clone()).await.ok();
        nachrichten::merken(vault, &quelle, jetzt, antwort.as_deref())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn stand_jetzt(vault: &Vault) -> NachrichtenStand {
    nachrichten::stand(vault, Local::now().fixed_offset())
}

/// The last known state from local files: "Heute" shows it at once, without the network.
#[tauri::command]
pub async fn nachrichten_stand(state: State<'_, AppState>) -> Result<NachrichtenStand, String> {
    Ok(stand_jetzt(&aktueller_vault(&state)?))
}

/// Fetches what is due and returns the new state. While off nothing is due, so no request goes
/// out.
#[tauri::command]
pub async fn nachrichten_aktualisieren(
    state: State<'_, AppState>,
) -> Result<NachrichtenStand, String> {
    let vault = aktueller_vault(&state)?;
    if let Some(_riegel) = Riegel::nimm() {
        aktualisieren(&vault, Local::now().fixed_offset(), |url| async move {
            hole(&url, MAX_ANTWORT_BYTES).await
        })
        .await?;
    }
    Ok(stand_jetzt(&vault))
}

#[tauri::command]
pub async fn nachrichten_an_setzen(
    state: State<'_, AppState>,
    an: bool,
) -> Result<NachrichtenStand, String> {
    let vault = aktueller_vault(&state)?;
    nachrichten::an_setzen(&vault, an).map_err(|e| e.to_string())?;
    Ok(stand_jetzt(&vault))
}

#[tauri::command]
pub async fn nachrichten_angebot_weg(
    state: State<'_, AppState>,
) -> Result<NachrichtenStand, String> {
    let vault = aktueller_vault(&state)?;
    nachrichten::angebot_weg(&vault).map_err(|e| e.to_string())?;
    Ok(stand_jetzt(&vault))
}

#[tauri::command]
pub async fn nachrichten_thema_setzen(
    state: State<'_, AppState>,
    thema: String,
    an: bool,
) -> Result<NachrichtenStand, String> {
    let vault = aktueller_vault(&state)?;
    nachrichten::thema_setzen(&vault, &thema, an).map_err(|e| e.to_string())?;
    Ok(stand_jetzt(&vault))
}

#[tauri::command]
pub async fn nachrichten_quelle_hinzufuegen(
    state: State<'_, AppState>,
    name: String,
    adresse: String,
    thema: String,
) -> Result<NachrichtenStand, String> {
    let vault = aktueller_vault(&state)?;
    nachrichten::quelle_hinzufuegen(&vault, &name, &adresse, &thema).map_err(|e| e.to_string())?;
    Ok(stand_jetzt(&vault))
}

#[tauri::command]
pub async fn nachrichten_quelle_entfernen(
    state: State<'_, AppState>,
    adresse: String,
) -> Result<NachrichtenStand, String> {
    let vault = aktueller_vault(&state)?;
    nachrichten::quelle_entfernen(&vault, &adresse).map_err(|e| e.to_string())?;
    Ok(stand_jetzt(&vault))
}

/// Opens a line in the default browser. On the Rust side of the opener: the capability of the web
/// view stays scoped to this project's releases, and here only an address from a feed goes out.
#[tauri::command]
pub async fn nachricht_oeffnen(
    app: AppHandle,
    state: State<'_, AppState>,
    link: String,
) -> Result<(), String> {
    if !nachrichten::link_bekannt(&aktueller_vault(&state)?, &link) {
        return Err("Diese Adresse kommt aus keiner deiner Quellen.".into());
    }
    app.opener()
        .open_url(link, None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Mutex;

    const FEED: &str = r#"<rss version="2.0"><channel><item><title>Eine Meldung</title>
        <link>https://a.example/1</link><pubDate>Sun, 01 Nov 2026 10:00:00 +0100</pubDate>
        </item></channel></rss>"#;

    fn um(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn block<T>(f: impl Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn while_off_no_request_goes_out() {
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
    fn after_the_yes_every_source_is_fetched_once_and_stays_fresh() {
        let (_d, v) = vault();
        nachrichten::an_setzen(&v, true).unwrap();
        let jetzt = um("2026-11-02T09:00:00+01:00");
        let urls = Mutex::new(Vec::new());
        let holen = |url: String| {
            urls.lock().unwrap().push(url);
            async { Ok(FEED.as_bytes().to_vec()) }
        };
        block(aktualisieren(&v, jetzt, holen)).unwrap();
        block(aktualisieren(&v, jetzt, holen)).unwrap();
        let urls = urls.into_inner().unwrap();
        assert_eq!(urls.len(), nachrichten::stand(&v, jetzt).quellen.len());
        assert!(urls.iter().all(|u| u.starts_with("https://")), "{urls:?}");
        assert_eq!(nachrichten::stand(&v, jetzt).meldungen.len(), 1);
    }

    #[test]
    fn a_failing_network_is_no_error_and_keeps_the_last_state() {
        let (_d, v) = vault();
        nachrichten::an_setzen(&v, true).unwrap();
        block(aktualisieren(
            &v,
            um("2026-11-02T09:00:00+01:00"),
            |_| async { Ok(FEED.as_bytes().to_vec()) },
        ))
        .unwrap();
        let morgen = um("2026-11-03T09:00:00+01:00");
        block(aktualisieren(&v, morgen, |_| async {
            Err(AbrufFehler::Netz)
        }))
        .unwrap();
        block(aktualisieren(&v, morgen, |_| async {
            Err(AbrufFehler::ZuGross)
        }))
        .unwrap();
        let stand = nachrichten::stand(&v, morgen);
        assert_eq!(stand.meldungen.len(), 1);
        assert!(stand.quellen.iter().all(|q| q.hakt));
    }

    /// Real network, by hand: `cargo test --locked nachrichten -- --ignored --nocapture`. Shows
    /// that every start source answers and that the core reads what it really sends.
    #[test]
    #[ignore]
    fn the_start_sources_answer_what_the_core_reads() {
        let (_d, v) = vault();
        nachrichten::an_setzen(&v, true).unwrap();
        let jetzt = Local::now().fixed_offset();
        for quelle in nachrichten::faellig(&v, jetzt) {
            let antwort = block(hole(&quelle.adresse, MAX_ANTWORT_BYTES)).unwrap();
            let eintraege = nachrichten::lies(&antwort).unwrap();
            let mit_datum = eintraege.iter().filter(|e| e.datum.is_some()).count();
            println!(
                "{}: {} Bytes, {} Einträge, {mit_datum} mit Datum",
                quelle.name,
                antwort.len(),
                eintraege.len()
            );
            assert!(!eintraege.is_empty(), "{}", quelle.name);
            nachrichten::merken(&v, &quelle, jetzt, Some(&antwort)).unwrap();
        }
        let stand = nachrichten::stand(&v, jetzt);
        for m in &stand.meldungen {
            println!("{} [{}]", m.titel, m.grund);
        }
        assert_eq!(stand.meldungen.len(), nachrichten::AUF_HEUTE);
        assert!(stand.quellen.iter().all(|q| !q.hakt));
    }

    #[test]
    fn only_one_round_runs_at_a_time() {
        let erster = Riegel::nimm().unwrap();
        assert!(Riegel::nimm().is_none());
        drop(erster);
        assert!(Riegel::nimm().is_some());
    }
}
