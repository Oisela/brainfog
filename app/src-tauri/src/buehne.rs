//! The stage channel in the app (BUEHNE-1): the commands `lern-mcp` writes come in as events,
//! and the app's state goes out to `.lern/`. Which targets are allowed and how the files look
//! decides `lern_core::buehne`; this only watches, emits and opens the browser.

use std::sync::Mutex;

use base64::Engine as _;
use lern_core::buehne::{self, bild, Gesendet, Wache, Zustand};
use lern_core::Vault;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::{aktueller_vault, AppState};

/// Event with the newest command, see `BUEHNE_EREIGNIS` in `app/src/buehne/api.ts`.
pub const EREIGNIS: &str = "buehne";
/// Event with a picture request `{id, spalte?}` (BUEHNE-8), see `BILD_EREIGNIS` in `app/src/buehne/bild.ts`.
pub const BILD_EREIGNIS: &str = "buehne-bild";

#[derive(Default)]
pub struct BuehneState {
    pub(crate) wache: Mutex<Option<Wache>>,
}

/// The newest command of each side after `zuletzt`, which moves on, oldest first. Several at
/// once: only the last of a side counts, a side shows one thing at a time (BUEHNE-10).
fn naechste(vault: &Vault, zuletzt: &mut Option<String>) -> Vec<Gesendet> {
    let alle = buehne::befehle_nach(vault, zuletzt.as_deref()).unwrap_or_default();
    let Some((id, _)) = alle.last() else {
        return Vec::new();
    };
    *zuletzt = Some(id.clone());
    let links = |g: &Gesendet| g.spalte == Some(buehne::Spalte::Links);
    let letzte = |seite: bool| alle.iter().rposition(|(_, g)| links(g) == seite);
    let mut stellen: Vec<usize> = [letzte(true), letzte(false)]
        .into_iter()
        .flatten()
        .collect();
    stellen.sort_unstable();
    stellen.into_iter().map(|i| alle[i].1.clone()).collect()
}

/// The picture requests after `zuletzt`, which moves on.
fn neue_bilder(vault: &Vault, zuletzt: &mut Option<String>) -> Vec<bild::Anfrage> {
    let neu = bild::anfragen_nach(vault, zuletzt.as_deref()).unwrap_or_default();
    if let Some(a) = neu.last() {
        *zuletzt = Some(a.id.clone());
    }
    neu
}

/// Watches the commands of the opened vault, instead of those of the vault before.
pub fn starten<R: tauri::Runtime>(app: &AppHandle<R>, vault: Vault) {
    let zuletzt = std::sync::Arc::new(Mutex::new(None));
    let handle = app.clone();
    let v = vault.clone();
    let in_wache = zuletzt.clone();
    // Picture requests are no commands: each one is answered, none is the "newest" that wins.
    let bilder = std::sync::Arc::new(Mutex::new(None));
    let bilder_wache = bilder.clone();
    // Locked until the old commands are skipped, so a command arriving while the watch starts
    // is neither lost (watch first) nor taken for an old one.
    let mut z = zuletzt.lock().unwrap_or_else(|e| e.into_inner());
    let wache = Wache::start(&vault, move || {
        let mut z = in_wache.lock().unwrap_or_else(|e| e.into_inner());
        for b in naechste(&v, &mut z) {
            let _ = handle.emit(EREIGNIS, b);
        }
        let mut zb = bilder_wache.lock().unwrap_or_else(|e| e.into_inner());
        for a in neue_bilder(&v, &mut zb) {
            let _ = handle.emit(BILD_EREIGNIS, a);
        }
    })
    .inspect_err(|e| eprintln!("Bühne ohne Dateiwache: {e}"))
    .ok();
    // Only commands from now on: an old one must not pull the app somewhere when it opens.
    let _ = naechste(&vault, &mut z);
    let _ = neue_bilder(
        &vault,
        &mut bilder.lock().unwrap_or_else(|e| e.into_inner()),
    );
    drop(z);
    let state = app.state::<BuehneState>();
    *state.wache.lock().unwrap_or_else(|e| e.into_inner()) = wache;
}

#[tauri::command]
pub async fn buehne_zustand(state: State<'_, AppState>, zustand: Zustand) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    buehne::zustand_schreiben(&vault, &zustand, chrono::Local::now().fixed_offset())
        .map_err(|e| e.to_string())
}

/// The picture for `buehne_bild` (BUEHNE-8), with the state it was drawn in: the tool checks that
/// state again, so what is kept back gives no picture even if the regular report came late.
#[tauri::command]
pub async fn buehne_bild(
    state: State<'_, AppState>,
    anfrage: String,
    png: String,
    zustand: Zustand,
) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let png = base64::engine::general_purpose::STANDARD
        .decode(png)
        .map_err(|e| e.to_string())?;
    buehne::zustand_schreiben(&vault, &zustand, chrono::Local::now().fixed_offset())
        .and_then(|()| bild::ablegen(&vault, &anfrage, &png))
        .map_err(|e| e.to_string())
}

/// A tafel to show (BUEHNE-6). The core refuses one that does not pass its check; `tafel.js`
/// travels as a path the UI turns into an asset URL (scope `**/tafeln/*/tafel.js`).
#[tauri::command]
pub async fn tafel_quelle(
    state: State<'_, AppState>,
    id: String,
) -> Result<lern_core::tafeln::Inhalt, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::tafeln::lesen(&vault, &id).map_err(|e| e.to_string())
}

/// The templates a tutor builds a tafel from quickly, for the tab "Tafel" (idea of 10. 11.).
#[tauri::command]
pub async fn tafel_vorlagen(
    state: State<'_, AppState>,
) -> Result<Vec<lern_core::tafeln::VorlageInfo>, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::tafeln::vorlagen(&vault).map_err(|e| e.to_string())
}

/// "Beispiel zeigen": the template with its example on the stage, made once
/// (`lern_core::tafeln::beispiel`).
#[tauri::command]
pub async fn tafel_vorlage_zeigen(state: State<'_, AppState>, key: String) -> Result<(), String> {
    let vault = aktueller_vault(&state)?;
    let jetzt = chrono::Local::now().fixed_offset();
    let t = lern_core::tafeln::beispiel(&vault, &key, jetzt).map_err(|e| e.to_string())?;
    let befehl = buehne::tafel(&vault, &t.id).map_err(|e| e.to_string())?;
    buehne::senden(&vault, &befehl, None)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// "Anschauen" of a subject (ANSCHAUEN-LISTE): its tafeln and applets per topic.
// async: walks the tafeln, lessons, applets and nodes of the vault.
#[tauri::command]
pub async fn anschauen(
    state: State<'_, AppState>,
    fach_id: String,
) -> Result<Vec<lern_core::anschauen::Thema>, String> {
    let vault = aktueller_vault(&state)?;
    lern_core::anschauen::liste(&vault, &fach_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Dieses Fach gibt es nicht.".to_string())
}

/// Opens an entry of "Anschauen" in the tutor window the way `zeige_tafel` and `zeige_applet` do:
/// the checked command goes through the command file, so it lands in the history like theirs.
#[tauri::command]
pub async fn anschauen_zeigen(
    state: State<'_, AppState>,
    art: lern_core::anschauen::Art,
    ziel: String,
) -> Result<(), String> {
    use lern_core::anschauen::Art;
    let vault = aktueller_vault(&state)?;
    let befehl = match art {
        Art::Tafel => buehne::tafel(&vault, &ziel),
        Art::Applet => buehne::applet(&vault, &ziel),
    }
    .map_err(|e| e.to_string())?;
    buehne::senden(&vault, &befehl, None)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// What "Im Tutor öffnen" in the Ablage shows (UI-G-7): the command checked exactly as `zeige_*`
/// checks it (a lesson or PDF of a withheld exam is refused), but not sent: the learner asked
/// for it himself, so the app shows it at once instead of going through `.lern/buehne/`.
/// `ziel` is the lesson ID, the tafel ID, the applet key, or for `pdf` the link of an Unterlage
/// (`datei.pdf#page=N`, or a web link, which the app asks about before opening it).
pub fn ablage_befehl_von(
    vault: &Vault,
    art: &str,
    ziel: &str,
    titel: &str,
) -> Result<buehne::Befehl, String> {
    match art {
        "lektion" => buehne::lektion(vault, ziel, None),
        "tafel" => buehne::tafel(vault, ziel),
        "applet" => buehne::applet(vault, ziel),
        "pdf" => match lern_core::pdf::verweis(ziel) {
            Some(v) => buehne::pdf(vault, &v.datei, v.seite, None),
            None => buehne::link(ziel, titel),
        },
        _ => return Err(format!("Unbekannte Art „{art}“ in der Ablage.")),
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ablage_befehl(
    state: State<'_, AppState>,
    art: String,
    ziel: String,
    titel: String,
) -> Result<buehne::Befehl, String> {
    let vault = aktueller_vault(&state)?;
    ablage_befehl_von(&vault, &art, &ziel, &titel)
}

/// Today's commands for the history of the tutor window, so it survives a restart.
#[tauri::command]
pub async fn buehne_heute(state: State<'_, AppState>) -> Result<Vec<Gesendet>, String> {
    let vault = aktueller_vault(&state)?;
    buehne::befehle_heute(&vault, chrono::Local::now().fixed_offset()).map_err(|e| e.to_string())
}

/// Checked again here: the web view must not be able to open anything but a web link.
#[tauri::command]
pub async fn buehne_link_oeffnen(app: AppHandle, url: String) -> Result<(), String> {
    buehne::link(&url, "Link").map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(url.trim(), None::<&str>)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::buehne::Befehl;

    #[test]
    fn only_the_newest_command_of_each_side_after_the_last_seen_comes_out() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let mut zuletzt = None;
        let g = |b: &Befehl, spalte| Gesendet {
            befehl: b.clone(),
            spalte,
        };
        assert!(naechste(&v, &mut zuletzt).is_empty());
        let alt = buehne::link("https://alt.org", "Alt").unwrap();
        buehne::senden(&v, &alt, None).unwrap();
        assert_eq!(naechste(&v, &mut zuletzt), [g(&alt, None)]);
        assert!(naechste(&v, &mut zuletzt).is_empty());
        let links = Some(buehne::Spalte::Links);
        buehne::senden(&v, &buehne::link("https://a.org", "A").unwrap(), None).unwrap();
        let l = buehne::link("https://l.org", "L").unwrap();
        buehne::senden(&v, &l, links).unwrap();
        let b = buehne::link("https://b.org", "B").unwrap();
        buehne::senden(&v, &b, None).unwrap();
        assert_eq!(naechste(&v, &mut zuletzt), [g(&l, links), g(&b, None)]);
    }

    #[test]
    fn the_ablage_gets_a_checked_command_and_sends_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let web = ablage_befehl_von(&v, "pdf", "https://skript.org/k3", "Skript").unwrap();
        assert_eq!(
            web,
            buehne::link("https://skript.org/k3", "Skript").unwrap()
        );
        // Checked like `zeige_*`: what is not there is refused with the core's message.
        assert!(ablage_befehl_von(&v, "pdf", "fehlt.pdf#page=3", "Fehlt").is_err());
        assert!(ablage_befehl_von(&v, "lektion", "keine-id", "").is_err());
        assert!(ablage_befehl_von(&v, "applet", "fehlt", "").is_err());
        assert!(ablage_befehl_von(&v, "karte", "x", "").is_err());
        let mut zuletzt = None;
        assert!(naechste(&v, &mut zuletzt).is_empty());
    }

    #[test]
    fn every_picture_request_comes_out_once_and_moves_no_command() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let (mut zuletzt, mut bilder) = (None, None);
        let erste = bild::anfragen(&v, None).unwrap();
        let link = buehne::link("https://a.org", "A").unwrap();
        buehne::senden(&v, &link, None).unwrap();
        let zweite = bild::anfragen(&v, None).unwrap();
        let ids: Vec<String> = neue_bilder(&v, &mut bilder)
            .into_iter()
            .map(|a| a.id)
            .collect();
        assert_eq!(ids, [erste, zweite]);
        assert!(neue_bilder(&v, &mut bilder).is_empty());
        assert_eq!(naechste(&v, &mut zuletzt).len(), 1);
    }
}
