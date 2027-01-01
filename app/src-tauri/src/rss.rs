//! The feed reader as Tauri commands, and the one place that fetches its feeds. Reading, limits
//! and storage are `lern_core::rss`; the way out is the one of the web tile, which checks the
//! address and every redirect against private targets. Nothing is fetched in the background: only
//! the view asks (`docs/format/rss.md`).

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::Local;
use lern_core::rss::{self, Antwort, RssArtikel, RssStand, RssUebernommen, MAX_ANTWORT_BYTES};
use lern_core::{Id, Vault};
use tauri::State;

use crate::brett::{web_kachel_abrufen, web_kachel_laden, WebAbruf};
use crate::ipc_text::{lokal_async, uebersetze};
use crate::tutor::blockierend;
use crate::{aktuelle_sprache, aktueller_vault, with_vault_blocking, AppState};

/// Feeds fetched at the same time.
const GLEICHZEITIG: usize = 6;

/// One round at a time: the view can open again while the last one still waits.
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

async fn hole(url: String) -> Result<WebAbruf, String> {
    web_kachel_abrufen(&url, MAX_ANTWORT_BYTES, false).await
}

fn antwort(abruf: &WebAbruf) -> Antwort<'_> {
    Antwort {
        url: &abruf.url,
        content_type: abruf.content_type.as_deref(),
        bytes: &abruf.bytes,
    }
}

fn text(e: lern_core::Error) -> String {
    e.meldung("de")
}

/// `holen` is the network, so a test can stand in for it. A failed feed is no error: it keeps its
/// articles and says why.
async fn aktualisieren<F, Fut>(vault: &Vault, sofort: bool, holen: F) -> Result<(), String>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<WebAbruf, String>> + Send + 'static,
{
    let v = vault.clone();
    let jetzt = Local::now().fixed_offset();
    let faellig = blockierend(move || rss::faellig(&v, jetzt, sofort).map_err(text)).await?;
    for gruppe in faellig.chunks(GLEICHZEITIG) {
        let laufend: Vec<_> = gruppe
            .iter()
            .map(|(id, adresse)| (*id, tokio::spawn(holen(adresse.clone()))))
            .collect();
        for (id, abruf) in laufend {
            let abruf = abruf
                .await
                .unwrap_or_else(|_| Err("Keine Antwort.".to_string()));
            let v = vault.clone();
            // Unsubscribed in the meantime is no reason to skip the others.
            let _ = blockierend(move || {
                rss::merken(
                    &v,
                    id,
                    jetzt,
                    abruf.as_ref().map(antwort).map_err(Clone::clone),
                )
                .map_err(text)
            })
            .await;
        }
    }
    Ok(())
}

async fn abonnieren<F, Fut>(vault: &Vault, adresse: &str, holen: F) -> Result<(), String>
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = Result<WebAbruf, String>>,
{
    let adresse = rss::neue_adresse(vault, adresse).map_err(text)?;
    let abruf = holen(adresse.clone()).await?;
    let v = vault.clone();
    blockierend(move || {
        rss::abonnieren(&v, &adresse, &antwort(&abruf), Local::now().fixed_offset())
            .map(|_| ())
            .map_err(text)
    })
    .await
}

async fn stand(state: &AppState) -> Result<RssStand, String> {
    let sprache = aktuelle_sprache(state);
    with_vault_blocking(state, move |v| {
        let mut stand = rss::stand(v).map_err(text)?;
        for f in &mut stand.feeds {
            f.fehler = f.fehler.take().map(|e| uebersetze(sprache, e));
        }
        Ok(stand)
    })
    .await
}

/// What is there from local files, at once and without the network.
#[tauri::command]
pub async fn rss_stand(state: State<'_, AppState>) -> Result<RssStand, String> {
    stand(&state).await
}

/// Fetches what is due, or everything with `sofort`, and returns the new state.
#[tauri::command]
pub async fn rss_aktualisieren(
    state: State<'_, AppState>,
    sofort: bool,
) -> Result<RssStand, String> {
    let vault = aktueller_vault(&state)?;
    if let Some(_riegel) = Riegel::nimm() {
        aktualisieren(&vault, sofort, hole).await?;
    }
    stand(&state).await
}

#[tauri::command]
pub async fn rss_abonnieren(
    state: State<'_, AppState>,
    adresse: String,
) -> Result<RssStand, String> {
    let sprache = aktuelle_sprache(&state);
    let vault = aktueller_vault(&state)?;
    lokal_async(sprache, abonnieren(&vault, &adresse, hole)).await?;
    stand(&state).await
}

#[tauri::command]
pub async fn rss_abbestellen(state: State<'_, AppState>, feed: Id) -> Result<RssStand, String> {
    with_vault_blocking(&state, move |v| rss::abbestellen(v, feed).map_err(text)).await?;
    stand(&state).await
}

#[tauri::command]
pub async fn rss_artikel(
    state: State<'_, AppState>,
    feed: Id,
    artikel: String,
) -> Result<RssArtikel, String> {
    with_vault_blocking(&state, move |v| {
        rss::artikel(v, feed, &artikel).map_err(text)
    })
    .await
}

/// One article, or without `artikel` all of `feed`, or of every feed.
#[tauri::command]
pub async fn rss_gelesen_setzen(
    state: State<'_, AppState>,
    feed: Option<Id>,
    artikel: Option<String>,
    gelesen: bool,
) -> Result<RssStand, String> {
    with_vault_blocking(&state, move |v| {
        rss::gelesen_setzen(v, feed, artikel.as_deref(), gelesen).map_err(text)
    })
    .await?;
    stand(&state).await
}

/// Loads the page behind an article with the reader of the web tile and keeps its text.
#[tauri::command]
pub async fn rss_volltext(
    state: State<'_, AppState>,
    feed: Id,
    artikel: String,
) -> Result<RssArtikel, String> {
    let id = artikel.clone();
    let link = with_vault_blocking(&state, move |v| {
        rss::artikel(v, feed, &id).map(|a| a.link).map_err(text)
    })
    .await?;
    let seite = web_kachel_laden(state.clone(), link.unwrap_or_default()).await?;
    with_vault_blocking(&state, move |v| {
        rss::volltext_merken(v, feed, &artikel, seite)
            .and_then(|()| rss::artikel(v, feed, &artikel))
            .map_err(text)
    })
    .await
}

#[tauri::command]
pub async fn rss_uebernehmen(
    state: State<'_, AppState>,
    feed: Id,
    artikel: String,
    fach: Option<Id>,
) -> Result<RssUebernommen, String> {
    let sprache = aktuelle_sprache(&state);
    with_vault_blocking(&state, move |v| {
        rss::uebernehmen(v, feed, &artikel, fach, Local::now().date_naive(), sprache).map_err(text)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const FEED: &str =
        "<rss><channel><title>F</title><item><title>A</title></item></channel></rss>";

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    async fn feed(url: String) -> Result<WebAbruf, String> {
        if url.contains("kaputt") {
            return Err("Keine Antwort.".into());
        }
        Ok(WebAbruf {
            url,
            content_type: None,
            bytes: FEED.into(),
        })
    }

    #[tokio::test]
    async fn the_real_way_out_refuses_private_targets() {
        let (_d, v) = vault();
        for privat in [
            "http://127.0.0.1:1/f",
            "http://localhost/f",
            "http://169.254.169.254/",
        ] {
            let e = abonnieren(&v, privat, hole).await.unwrap_err();
            assert!(e.contains("blockiert"), "{privat}: {e}");
            // Also without the check of the core, as after a redirect.
            let e = hole(privat.into()).await.err().unwrap();
            assert!(e.contains("blockiert"), "{privat}: {e}");
        }
        assert!(rss::stand(&v).unwrap().feeds.is_empty());
    }

    #[tokio::test]
    async fn a_round_takes_every_feed_and_one_failure_stops_none() {
        let (_d, v) = vault();
        for i in 0..GLEICHZEITIG + 2 {
            abonnieren(&v, &format!("https://f{i}.example/"), feed)
                .await
                .unwrap();
        }
        // Just fetched: nothing goes out, unless he asks for it.
        aktualisieren(&v, false, |_| async { Err("kaputt".into()) })
            .await
            .unwrap();
        assert!(rss::stand(&v)
            .unwrap()
            .feeds
            .iter()
            .all(|f| f.fehler.is_none()));
        aktualisieren(&v, true, |url| {
            feed(url.replace("https://f1.", "https://kaputt."))
        })
        .await
        .unwrap();
        let s = rss::stand(&v).unwrap();
        assert_eq!(s.feeds.iter().filter(|f| f.fehler.is_some()).count(), 1);
        assert_eq!(s.artikel.len(), GLEICHZEITIG + 2);
    }

    #[test]
    fn only_one_round_runs_at_a_time() {
        let erster = Riegel::nimm().unwrap();
        assert!(Riegel::nimm().is_none());
        drop(erster);
        assert!(Riegel::nimm().is_some());
    }
}
