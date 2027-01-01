//! The real page inside a whiteboard web tile (#3123): a second webview in the main window.
//!
//! It shows foreign pages, so it gets nothing of the app: its label is in no capability and in
//! `darf_befehl` of lib.rs, it runs in a private session of its own, and the app reads from it by
//! `eval` instead of listening to it. Only public http(s) addresses load (`lern_core::web_kachel`).

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use lern_core::web_kachel::{
    fremder_text, navigation_erlaubt, pruefe_und_loese_url, MAX_AUSWAHL_ZEICHEN,
};
use serde::{Deserialize, Serialize};
use tauri::webview::{
    DownloadEvent, NewWindowResponse, PermissionResponse, PlatformWebview, WebviewBuilder,
};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, State, Url, Webview, WebviewUrl};

const PREFIX: &str = "mini-browser-";
/// Every webview is built on this and only then sent to the page: Tauri lets the origin of the
/// first address read the answers of `asset:` and `tauri:` (`window_origin`), which on Windows
/// hang on this webview too. From here it is `http://about.localhost`, which no page can be.
const START: &str = "about:blank";
/// Title and selection as JSON; more is a page playing tricks.
const MAX_ANTWORT_BYTES: usize = 64 * 1024;
/// The third is where its video stands (#1873), none before it has one and while an ad runs in it.
const LESE_JS: &str = "(() => { try { const v = document.querySelector('video'); \
    return [String(document.title).slice(0, 300), String(getSelection() || '').slice(0, 8000), \
    v && v.readyState > 0 && !v.closest('.ad-showing') ? v.currentTime : null]; \
    } catch (_) { return null; } })()";
/// YouTube's player in privacy-enhanced mode.
const SPIELER_HOST: &str = "www.youtube-nocookie.com";
/// The opener plugin puts a script into every webview that swallows `target=_blank` links and asks
/// for a command this page may not call; as ordinary links they simply open in the tile.
const LINK_JS: &str = "addEventListener('click', (e) => { \
    const a = e.composedPath().find((n) => n.nodeName === 'A'); \
    if (a && a.target === '_blank') a.target = '_self'; }, true);";

#[derive(Default)]
pub struct MiniBrowserState {
    zaehler: AtomicU32,
    /// Counts the loads of the app, so a page still opening for the one before is not kept.
    app_geladen: AtomicU32,
    /// What the page wanted and did not get, until the tile asks (`mini_browser_stand`).
    hinweis: Mutex<Option<Hinweis>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Hinweis {
    Blockiert,
    Download,
}

/// Place of the page in CSS pixels of the window, and the zoom of the board.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Lage {
    x: f64,
    y: f64,
    b: f64,
    h: f64,
    zoom: f64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Schritt {
    Zurueck,
    Vor,
    Neu,
}

/// What the tile shows of the page. Title and selection come from the foreign page: plain text only.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Stand {
    url: Option<String>,
    titel: String,
    auswahl: String,
    /// Where the video of the page stands, in seconds.
    sekunde: Option<f64>,
    hinweis: Option<Hinweis>,
}

pub(crate) fn label(nr: u32) -> String {
    format!("{PREFIX}{nr}")
}

fn finde(app: &AppHandle, label: &str) -> Result<Webview, String> {
    label
        .starts_with(PREFIX)
        .then(|| app.get_webview(label))
        .flatten()
        .ok_or_else(|| {
            crate::ipc_fehler(
                crate::sprache_von(app),
                "Die Live-Ansicht ist nicht mehr offen.",
                "The live view is no longer open.",
            )
        })
}

/// A typed address also has its host resolved, so a public name for a private address fails here.
async fn adresse(app: &AppHandle, url: String) -> Result<Url, String> {
    let sprache = crate::sprache_von(app);
    let geprueft = tauri::async_runtime::spawn_blocking(move || pruefe_und_loese_url(&url))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.meldung(sprache))?;
    geprueft.url.parse().map_err(|_| {
        lern_core::web_kachel::WebKachelFehler::UngueltigeUrl.meldung(crate::sprache_von(app))
    })
}

fn merke(app: &AppHandle, hinweis: Hinweis) {
    let state = app.state::<MiniBrowserState>();
    *state.hinweis.lock().unwrap_or_else(|e| e.into_inner()) = Some(hinweis);
}

/// Every navigation of the page, redirects included. No DNS here: this runs on the main thread.
/// WebKitGTK also asks for frames, where `about:` is usual; WebView2 only for the page itself,
/// which must not go back to the empty [`START`].
fn navigation(app: &AppHandle, url: &Url, rahmen: bool) -> bool {
    let web = matches!(url.scheme(), "http" | "https");
    let ok = (web || rahmen) && navigation_erlaubt(url.as_str());
    if !ok && web {
        merke(app, Hinweis::Blockiert);
    }
    ok
}

/// The player refuses to play (error 153) unless a `Referer` names who embeds it. An iframe in the
/// app cannot send one from `tauri://`, so the player is the page here and the app names itself by
/// its identifier, as YouTube asks of apps.
fn referer(kennung: &str, url: &Url) -> Option<String> {
    (url.scheme() == "https" && url.host_str() == Some(SPIELER_HOST))
        .then(|| format!("https://{kennung}/"))
}

fn lade(webview: &Webview, url: Url) -> Result<(), String> {
    match referer(&webview.config().identifier, &url) {
        Some(referer) if cfg!(any(target_os = "linux", windows)) => webview
            .with_webview(move |platform| lade_mit_referer(&platform, url.as_str(), &referer)),
        _ => webview.navigate(url),
    }
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
fn lade_mit_referer(platform: &PlatformWebview, url: &str, referer: &str) {
    use webkit2gtk::{URIRequestExt, WebViewExt};
    let anfrage = webkit2gtk::URIRequest::new(url);
    if let Some(kopf) = anfrage.http_headers() {
        kopf.append("Referer", referer);
    }
    platform.inner().load_request(&anfrage);
}

/// Not as a header of the request: Chromium strips a `Referer` from those (`url_request_http_job.cc`)
/// and sends only the referrer of the navigation, which WebView2 lets us set through this command.
/// An ordinary navigation otherwise, so `on_navigation` still sees it.
#[cfg(windows)]
fn lade_mit_referer(platform: &PlatformWebview, url: &str, referer: &str) {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::HSTRING;
    let ziel = serde_json::json!({ "url": url, "referrer": referer }).to_string();
    let fertig = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|ergebnis, _| {
        if let Err(e) = ergebnis {
            eprintln!("mini_browser: {e}");
        }
        Ok(())
    }));
    // SAFETY: plain COM calls on live objects, on the main thread they belong to.
    let geladen = unsafe {
        platform.controller().CoreWebView2().and_then(|seite| {
            seite.CallDevToolsProtocolMethod(
                &HSTRING::from("Page.navigate"),
                &HSTRING::from(ziel),
                &fertig,
            )
        })
    };
    if let Err(e) = geladen {
        eprintln!("mini_browser: {e}");
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
fn lade_mit_referer(_: &PlatformWebview, _: &str, _: &str) {}

fn bauen(app: &AppHandle, label: &str, url: Url, lage: Lage) -> Result<(), String> {
    let (fuer_nav, fuer_neu, fuer_laden) = (app.clone(), app.clone(), app.clone());
    let eigenes = label.to_string();
    let start = START.parse().map_err(|_| START.to_string())?;
    let builder = WebviewBuilder::new(label, WebviewUrl::External(start))
        // Private session: no cookies left behind, and on Linux a web context of its own, without
        // the app's `tauri:`, `asset:` and `ipc:` protocols.
        .incognito(true)
        .disable_drag_drop_handler()
        .initialization_script(LINK_JS)
        .on_navigation(move |url| navigation(&fuer_nav, url, cfg!(target_os = "linux")))
        // `window.open` stays in the tile as well.
        .on_new_window(move |url, _| {
            if navigation(&fuer_neu, &url, false) {
                let (app, label) = (fuer_neu.clone(), eigenes.clone());
                // Not from inside the callback of the very webview that is to move on.
                tauri::async_runtime::spawn(async move {
                    if let Some(w) = app.get_webview(&label) {
                        let _ = w.navigate(url);
                    }
                });
            }
            NewWindowResponse::Deny
        })
        .on_download(move |_, ereignis| {
            if let DownloadEvent::Requested { .. } = ereignis {
                merke(&fuer_laden, Hinweis::Download);
            }
            false
        })
        .on_permission_request(|_, _| PermissionResponse::Deny);
    let fenster = app.get_window("main").ok_or("main")?;
    let webview = fenster
        .add_child(
            builder,
            LogicalPosition::new(lage.x, lage.y),
            LogicalSize::new(lage.b, lage.h),
        )
        .map_err(|e| e.to_string())?;
    // The tile shows it once it lies still and nothing covers it.
    webview.hide().map_err(|e| e.to_string())?;
    setze_lage(&webview, lage)?;
    lade(&webview, url)
}

#[cfg(not(target_os = "linux"))]
fn setze_lage(webview: &Webview, lage: Lage) -> Result<(), String> {
    webview
        .set_bounds(tauri::Rect {
            position: LogicalPosition::new(lage.x, lage.y).into(),
            size: LogicalSize::new(lage.b, lage.h).into(),
        })
        .map_err(|e| e.to_string())
}

/// Tauri packs a child webview under the app into a `GtkBox`, where a position has no effect. So
/// the app's webview moves into a `GtkOverlay` once, and the page fills that up to its margins: a
/// webview asks for the size it last had, so a requested size could only ever grow it.
#[cfg(target_os = "linux")]
fn setze_lage(webview: &Webview, lage: Lage) -> Result<(), String> {
    use gtk::prelude::*;
    webview
        .with_webview(move |platform| {
            let seite = platform.inner();
            let Some(eltern) = seite.parent() else { return };
            let flaeche = eltern.allocation();
            if let Ok(kiste) = eltern.downcast::<gtk::Box>() {
                kiste.remove(&seite);
                let Some(app) = kiste
                    .children()
                    .into_iter()
                    .find(|w| w.is::<gtk::Overlay>() || w.is::<webkit2gtk::WebView>())
                else {
                    return;
                };
                let ebene = app.downcast::<gtk::Overlay>().unwrap_or_else(|app| {
                    let ebene = gtk::Overlay::new();
                    kiste.remove(&app);
                    ebene.add(&app);
                    kiste.pack_start(&ebene, true, true, 0);
                    ebene.show();
                    ebene
                });
                ebene.add_overlay(&seite);
            }
            let (x, y) = (lage.x as i32, lage.y as i32);
            seite.set_margin_start(x);
            seite.set_margin_top(y);
            seite.set_margin_end((flaeche.width() - x - lage.b as i32).max(0));
            seite.set_margin_bottom((flaeche.height() - y - lage.h as i32).max(0));
        })
        .map_err(|e| e.to_string())
}

/// A reload of the app unmounts no tile, so it would leave the live page behind.
pub(crate) fn app_laedt(app: &AppHandle) {
    let state = app.state::<MiniBrowserState>();
    state.app_geladen.fetch_add(1, Ordering::SeqCst);
    alle_schliessen(app);
}

/// With `unstable` Tauri builds the app's own webviews as children too, and wry tells only
/// non-children that the window moved; WebView2 then opens its lists (`<select>`) at the old place.
#[cfg(windows)]
pub(crate) fn fenster_bewegt(fenster: &tauri::Window) {
    for webview in fenster.webviews() {
        let _ = webview.with_webview(|platform| {
            // SAFETY: a plain COM call on a live controller, on the main thread it belongs to.
            let _ = unsafe { platform.controller().NotifyParentWindowPositionChanged() };
        });
    }
}

/// There is never more than one page.
fn alle_schliessen(app: &AppHandle) {
    for (label, webview) in app.webviews() {
        if label.starts_with(PREFIX) {
            let _ = webview.close();
        }
    }
}

/// Opens the page hidden; returns the label the other commands take.
#[tauri::command]
pub async fn mini_browser_oeffnen(
    app: AppHandle,
    state: State<'_, MiniBrowserState>,
    url: String,
    lage: Lage,
) -> Result<String, String> {
    let geladen = state.app_geladen.load(Ordering::SeqCst);
    let url = adresse(&app, url).await?;
    alle_schliessen(&app);
    *state.hinweis.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let label = label(state.zaehler.fetch_add(1, Ordering::Relaxed));
    // GTK: in one go on the main thread, or the app is drawn squeezed into half the window once.
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (app_, label_) = (app.clone(), label.clone());
        app.run_on_main_thread(move || {
            let _ = tx.send(bauen(&app_, &label_, url, lage));
        })
        .map_err(|e| e.to_string())?;
        rx.await.map_err(|e| e.to_string())??;
    }
    // WebView2: never from the main thread, creating a webview waits for its events (wry#583).
    #[cfg(not(target_os = "linux"))]
    bauen(&app, &label, url, lage)?;
    if state.app_geladen.load(Ordering::SeqCst) != geladen {
        // The app reloaded meanwhile: nobody is left to close this page.
        alle_schliessen(&app);
    }
    Ok(label)
}

/// Follows the tile; without a place the page is hidden.
#[tauri::command]
pub async fn mini_browser_lage(
    app: AppHandle,
    label: String,
    lage: Option<Lage>,
) -> Result<(), String> {
    let webview = finde(&app, &label)?;
    let Some(lage) = lage else {
        return webview.hide().map_err(|e| e.to_string());
    };
    setze_lage(&webview, lage)?;
    webview
        .set_zoom(lage.zoom.clamp(0.25, 4.0))
        .and_then(|()| webview.show())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mini_browser_laden(app: AppHandle, label: String, url: String) -> Result<(), String> {
    let url = adresse(&app, url).await?;
    lade(&finde(&app, &label)?, url)
}

/// Moves the video of the page to this second and plays on from there (#1873).
#[tauri::command]
pub async fn mini_browser_springe(
    app: AppHandle,
    label: String,
    sekunde: u32,
) -> Result<(), String> {
    finde(&app, &label)?
        .eval(format!(
            "(() => {{ const v = document.querySelector('video'); if (!v) return; \
             v.currentTime = {sekunde}; v.play().catch(() => {{}}); }})()"
        ))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mini_browser_schritt(
    app: AppHandle,
    label: String,
    art: Schritt,
) -> Result<(), String> {
    let webview = finde(&app, &label)?;
    match art {
        Schritt::Zurueck => webview.eval("history.back()"),
        Schritt::Vor => webview.eval("history.forward()"),
        Schritt::Neu => webview.reload(),
    }
    .map_err(|e| e.to_string())
}

/// Title, selection and time of the video from the answer of [`LESE_JS`].
fn lies_antwort(json: &str) -> (String, String, Option<f64>) {
    if json.len() > MAX_ANTWORT_BYTES {
        return Default::default();
    }
    let (titel, auswahl, sekunde) =
        serde_json::from_str::<(String, String, Option<f64>)>(json).unwrap_or_default();
    (
        fremder_text(&titel, 200),
        fremder_text(&auswahl, MAX_AUSWAHL_ZEICHEN),
        sekunde.filter(|s| *s >= 0.0),
    )
}

#[tauri::command]
pub async fn mini_browser_stand(
    app: AppHandle,
    state: State<'_, MiniBrowserState>,
    label: String,
) -> Result<Stand, String> {
    let webview = finde(&app, &label)?;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    webview
        .eval_with_callback(LESE_JS, move |json| {
            let _ = tx.send(json);
        })
        .map_err(|e| e.to_string())?;
    // While a page loads the answer can stay out.
    let json = tokio::time::timeout(Duration::from_secs(1), rx.recv())
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    let (titel, auswahl, sekunde) = lies_antwort(&json);
    let hinweis = state
        .hinweis
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    let url = webview
        .url()
        .ok()
        .map(String::from)
        .filter(|u| u.starts_with("http") && navigation_erlaubt(u));
    Ok(Stand {
        url,
        titel,
        auswahl,
        sekunde,
        hinweis,
    })
}

#[tauri::command]
pub async fn mini_browser_schliessen(app: AppHandle, label: String) -> Result<(), String> {
    // Already gone is what the tile wants.
    match finde(&app, &label) {
        Ok(webview) => {
            // A closed webview that had the focus leaves the app without keys on Windows.
            if let Some(haupt) = app.get_webview("main") {
                let _ = haupt.set_focus();
            }
            webview.close().map_err(|e| e.to_string())
        }
        Err(_) => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The first address decides who may read `asset:` answers, so it is never the foreign page.
    #[test]
    fn page_is_built_on_an_address_without_host() {
        let start: Url = START.parse().unwrap();
        assert_eq!(start.scheme(), "about");
        assert!(start.host().is_none());
        // The origin Tauri makes of it on Windows is out of reach for the page.
        assert!(!navigation_erlaubt("http://about.localhost/"));
        assert!(!navigation_erlaubt("https://about.localhost/"));
    }

    #[test]
    fn only_the_player_learns_which_app_embeds_it() {
        let fuer = |url: &str| referer("org.example.app", &url.parse().unwrap());
        assert_eq!(
            fuer("https://www.youtube-nocookie.com/embed/aB3_-xyz012?start=83").as_deref(),
            Some("https://org.example.app/")
        );
        for url in [
            "http://www.youtube-nocookie.com/embed/aB3_-xyz012",
            "https://www.youtube-nocookie.com.example.org/embed/aB3_-xyz012",
            "https://www.youtube.com/watch?v=aB3_-xyz012",
            "https://example.org/",
        ] {
            assert_eq!(fuer(url), None, "{url}");
        }
    }

    #[test]
    fn answer_of_the_page_is_untrusted_text() {
        assert_eq!(
            lies_antwort(r#"["Titel\n2","  <b>a</b>\u0000 b ",83.5]"#),
            ("Titel 2".into(), "<b>a</b> b".into(), Some(83.5))
        );
        for ohne_zeit in [r#"["t","a",null]"#, r#"["t","a",-1]"#] {
            assert_eq!(lies_antwort(ohne_zeit), ("t".into(), "a".into(), None));
        }
        for kaputt in [
            "",
            "null",
            "{}",
            "[1,2]",
            r#"["nur titel"]"#,
            r#"["t","a","83"]"#,
        ] {
            assert_eq!(lies_antwort(kaputt), Default::default(), "{kaputt}");
        }
        let riesig = format!(r#"["t","{}",null]"#, "x".repeat(MAX_ANTWORT_BYTES));
        assert_eq!(lies_antwort(&riesig), Default::default());
    }

    /// A capability bound to the window `main` would also hold for the foreign page inside it.
    #[test]
    fn no_capability_reaches_the_live_page() {
        let ordner = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut haupt = false;
        for datei in std::fs::read_dir(ordner).unwrap() {
            let text = std::fs::read_to_string(datei.unwrap().path()).unwrap();
            let c: serde_json::Value = serde_json::from_str(&text).unwrap();
            let liste = |feld: &str| -> Vec<String> {
                serde_json::from_value(c[feld].clone()).unwrap_or_default()
            };
            assert!(!liste("windows")
                .iter()
                .any(|w| w == "main" || w.contains('*')));
            let webviews = liste("webviews");
            assert!(!webviews
                .iter()
                .any(|w| w.starts_with(PREFIX) || w.contains('*')));
            haupt |= webviews.iter().any(|w| w == "main");
            assert!(c.get("remote").is_none());
        }
        assert!(haupt);
    }
}
