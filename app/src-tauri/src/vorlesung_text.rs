//! The text of a recorded lecture (VL4), written in the background while the app goes on: on the
//! device a minute of sound at a time, every minute saved in the vault so a stop or a crash loses
//! at most one; or with Scribe as one request for the whole file, price shown before, cost booked
//! after. One run at a time. The work itself is in `lern_core::vorlesung` and `lern_sprache`.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use lern_core::vorlesung::{self, datei};
use lern_core::Id;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::{aktueller_vault, AppState};

/// How the text is written. The default is his choice in Einstellungen › Sprache.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Weg {
    Lokal,
    Scribe,
}

/// A minute: the model gets its pieces of 30 s, and a stop waits for one window at most.
#[cfg(feature = "sprache")]
const FENSTER_SEKUNDEN: u32 = 60;
const LAEUFT: &str = "Es wird schon der Text einer Vorlesung geschrieben.";

struct Lauf {
    id: Id,
    titel: String,
    weg: Weg,
    dauer: u32,
    bis: Arc<AtomicU32>,
    abbruch: Arc<AtomicBool>,
    fertig: Arc<AtomicBool>,
    fehler: Arc<Mutex<Option<String>>>,
    #[cfg(feature = "sprache")]
    aufgabe: Option<tauri::async_runtime::JoinHandle<()>>,
}

#[derive(Default)]
struct TextSlot {
    lauf: Option<Lauf>,
    startet: bool,
}

#[derive(Default)]
pub struct TextState {
    slot: Mutex<TextSlot>,
}

impl TextState {
    /// Cancels any running Whisper/Scribe transcription and clears vault-bound status.
    pub(crate) fn abbrechen(&self) {
        let lauf = sperre(&self.slot).lauf.take();
        if let Some(l) = lauf {
            l.abbruch.store(true, Ordering::Relaxed);
            #[cfg(feature = "sprache")]
            if let Some(a) = &l.aufgabe {
                a.abort();
            }
            l.fertig.store(true, Ordering::Relaxed);
        }
    }
}

fn sperre<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the status bar shows of the run.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TextStand {
    pub id: String,
    pub titel: String,
    pub weg: Weg,
    /// Second the text reaches; with `dauer` the progress.
    pub bis: u32,
    pub dauer: u32,
    pub fertig: bool,
    pub abgebrochen: bool,
    pub fehler: Option<String>,
}

impl Lauf {
    fn stand(&self) -> TextStand {
        TextStand {
            id: self.id.to_string(),
            titel: self.titel.clone(),
            weg: self.weg,
            bis: self.bis.load(Ordering::Relaxed),
            dauer: self.dauer,
            fertig: self.fertig.load(Ordering::Relaxed),
            abgebrochen: self.abbruch.load(Ordering::Relaxed),
            fehler: sperre(&self.fehler).clone(),
        }
    }

    fn laeuft(&self) -> bool {
        !self.fertig.load(Ordering::Relaxed)
    }
}

fn ordner(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(vorlesung::ton_ordner(&daten_ordner(app)?))
}

/// Upper bound for a single Scribe upload: covers 2h FLAC/audio while preventing OOM on huge videos.
#[cfg(feature = "sprache")]
const MAX_SCRIBE_BYTES: u64 = 256 * 1024 * 1024;

#[cfg(feature = "sprache")]
fn zu_gross_fehler(grenze: u64) -> String {
    let mb = grenze / (1024 * 1024);
    if mb > 0 {
        format!("Die Datei ist zu groß für Scribe (maximal {mb} MB).")
    } else {
        format!("Die Datei ist zu groß für Scribe (maximal {grenze} Bytes).")
    }
}

#[cfg(feature = "sprache")]
fn lies_begrenzt(pfad: &std::path::Path, grenze: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let datei = std::fs::File::open(pfad).map_err(|e| e.to_string())?;
    if datei.metadata().map_err(|e| e.to_string())?.len() > grenze {
        return Err(zu_gross_fehler(grenze));
    }
    let mut daten = Vec::new();
    datei
        .take(grenze.saturating_add(1))
        .read_to_end(&mut daten)
        .map_err(|e| e.to_string())?;
    if daten.len() as u64 > grenze {
        return Err(zu_gross_fehler(grenze));
    }
    Ok(daten)
}

/// What Scribe is sent: the recording, or the file the lecture was made from (as it is: Scribe
/// takes video too, and nothing is decoded or copied here).
#[cfg(feature = "sprache")]
fn scribe_bytes(ordner: &std::path::Path, id: Id) -> Result<(Vec<u8>, String), String> {
    let aufnahme = lern_core::vorlesung::ton::fertig_pfad(ordner, id);
    let (pfad, name) = if aufnahme.exists() {
        (aufnahme, format!("{id}.flac"))
    } else {
        let p = datei::quelle_lesen(ordner, id).ok_or(KEIN_TON)?;
        let ende = p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp3")
            .to_string();
        (p, format!("{id}.{ende}"))
    };
    Ok((lies_begrenzt(&pfad, MAX_SCRIBE_BYTES)?, name))
}

const KEIN_TON: &str = "Der Ton dieser Vorlesung ist nicht auf diesem Gerät (oder nach 7 Tagen gelöscht, oder die Datei ist weg).";

/// The words of the subject for Scribe (ST1), within Scribe's rules.
#[cfg(feature = "sprache")]
fn keyterms(vault: &lern_core::Vault, fach: &str) -> Vec<String> {
    lern_ki_http::scribe_keyterms(
        &lern_core::fachwoerter::fachwoerter(vault, Some(fach)).unwrap_or_default(),
    )
}

/// What Scribe would cost for this lecture, and what the month allows.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ScribePreis {
    pub usd: f64,
    pub fachwoerter: usize,
    pub ausgegeben_usd: f64,
    pub grenze_usd: f64,
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn vorlesung_scribe_preis(
    app_state: State<'_, AppState>,
    id: String,
) -> Result<ScribePreis, String> {
    let vault = aktueller_vault(&app_state)?;
    let id: Id = id.parse().map_err(|_| "Keine gültige ID.".to_string())?;
    let (_, v) = vorlesung::finden(&vault, id)
        .map_err(|e| e.to_string())?
        .ok_or("Diese Vorlesung gibt es nicht.")?;
    let k = keyterms(&vault, &v.fach);
    let stand = lern_core::ki::stimme_stand(&vault, lern_core::ki::ANBIETER_ELEVENLABS)
        .map_err(|e| e.to_string())?;
    Ok(ScribePreis {
        usd: lern_ki_http::scribe_datei_kosten_usd(f64::from(v.dauer), !k.is_empty()),
        fachwoerter: k.len(),
        ausgegeben_usd: stand.ausgegeben_usd,
        grenze_usd: stand.grenze_usd,
    })
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn vorlesung_scribe_preis(_id: String) -> Result<ScribePreis, String> {
    Err(crate::sprache::NICHT_EINGEBAUT.to_string())
}

/// Starts writing the text of a lecture. On the device a run that stopped half way goes on where
/// it stopped, as long as the same model writes; Scribe writes the whole text anew and keeps the
/// old one until its answer is there.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn vorlesung_text_start(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, TextState>,
    id: String,
    weg: Weg,
) -> Result<TextStand, String> {
    let vault = aktueller_vault(&app_state)?;
    let id: Id = id.parse().map_err(|_| "Keine gültige ID.".to_string())?;
    {
        let mut slot = sperre(&state.slot);
        if slot.startet || slot.lauf.as_ref().is_some_and(Lauf::laeuft) {
            return Err(LAEUFT.into());
        }
        slot.startet = true;
    }
    struct StartWaechter<'a>(&'a Mutex<TextSlot>);
    impl Drop for StartWaechter<'_> {
        fn drop(&mut self) {
            sperre(self.0).startet = false;
        }
    }
    let _waechter = StartWaechter(&state.slot);
    let (_, v) = vorlesung::finden(&vault, id)
        .map_err(|e| e.to_string())?
        .ok_or("Diese Vorlesung gibt es nicht.")?;
    let ton_ordner = ordner(&app)?;
    if !datei::klang_da(&ton_ordner, id) {
        return Err(KEIN_TON.into());
    }
    let fehler = Arc::new(Mutex::new(None));
    let fertig = Arc::new(AtomicBool::new(false));
    let abbruch = Arc::new(AtomicBool::new(false));
    let bis = Arc::new(AtomicU32::new(0));
    let melde = {
        let (fehler, fertig) = (Arc::clone(&fehler), Arc::clone(&fertig));
        move |e: Option<String>| {
            *sperre(&fehler) = e;
            fertig.store(true, Ordering::Relaxed);
        }
    };
    let aufgabe = match weg {
        Weg::Lokal => {
            let (variante, modell_ordner) = crate::sprache::aktives_modell(&app)?;
            let (klang, ab) =
                vorbereite_lokal(&vault, id, &v, &ton_ordner, variante, &modell_ordner)?;
            bis.store(ab, Ordering::Relaxed);
            let (bis, abbruch) = (Arc::clone(&bis), Arc::clone(&abbruch));
            let dauer = v.dauer;
            starte_lokal_faden(move || {
                let r = lokal_schreiben(&vault, id, dauer, klang, ab, &bis, &abbruch, || {
                    lern_sprache::laden(variante, &modell_ordner).map_err(|e| e.to_string())
                });
                melde(r.err());
            })
            .map_err(|e| format!("Die lokale Transkription ließ sich nicht starten: {e}"))?;
            None
        }
        Weg::Scribe => {
            let k = keyterms(&vault, &v.fach);
            let usd = lern_ki_http::scribe_datei_kosten_usd(f64::from(v.dauer), !k.is_empty());
            lern_core::ki::pruefe_stimme(&vault, lern_core::ki::ANBIETER_ELEVENLABS, usd)
                .map_err(|e| e.to_string())?;
            let client = crate::live::elevenlabs(&app).await?;
            let dauer = v.dauer;
            let bis = Arc::clone(&bis);
            Some(tauri::async_runtime::spawn(async move {
                let r = async {
                    let (ton, name) = scribe_bytes(&ton_ordner, id)?;
                    let woerter = client
                        .scribe_datei(ton, &name, &k)
                        .await
                        .map_err(|e| e.to_string())?;
                    // Booked once the answer is there: a refused request costs nothing.
                    lern_core::ki::buche_stimme(
                        &vault,
                        lern_core::ki::ANBIETER_ELEVENLABS,
                        "vorlesung",
                        lern_ki_http::SCRIBE_DATEI_MODELL,
                        usd,
                    )
                    .map_err(|e| e.to_string())?;
                    vorlesung::text_beginnen(&vault, id, lern_ki_http::SCRIBE_DATEI_MODELL)
                        .map_err(|e| e.to_string())?;
                    vorlesung::text_weiter(
                        &vault,
                        id,
                        vorlesung::stuecke_aus_woertern(&woerter),
                        dauer,
                    )
                    .map_err(|e| e.to_string())?;
                    bis.store(dauer, Ordering::Relaxed);
                    Ok::<(), String>(())
                }
                .await;
                melde(r.err());
            }))
        }
    };
    let lauf = Lauf {
        id,
        titel: v.titel,
        weg,
        dauer: v.dauer,
        bis,
        abbruch,
        fertig,
        fehler,
        aufgabe,
    };
    let stand = lauf.stand();
    {
        let mut slot = sperre(&state.slot);
        slot.lauf = Some(lauf);
        slot.startet = false;
    }
    Ok(stand)
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn vorlesung_text_start(_id: String, _weg: Weg) -> Result<TextStand, String> {
    Err(crate::sprache::NICHT_EINGEBAUT.to_string())
}

/// Spawns the local Whisper transcription thread with the 16 MB stack used by Tokio workers so
/// Windows' 1–2 MB default thread stack cannot overflow during speech inference.
#[cfg(feature = "sprache")]
fn starte_lokal_faden<T: Send + 'static>(
    arbeit: impl FnOnce() -> T + Send + 'static,
) -> std::io::Result<std::thread::JoinHandle<T>> {
    std::thread::Builder::new()
        .name("vorlesung-whisper".into())
        .stack_size(crate::TOKIO_STACK_BYTES)
        .spawn(arbeit)
}

/// Checks the local model, opens the sound from `ton_ordner`, and only then resets the vault's
/// transcript state so a missing or unreadable sound file never wipes earlier progress.
#[cfg(feature = "sprache")]
fn vorbereite_lokal(
    vault: &lern_core::Vault,
    id: Id,
    v: &vorlesung::Vorlesung,
    ton_ordner: &std::path::Path,
    variante: lern_sprache::modell::ModellVariante,
    modell_ordner: &std::path::Path,
) -> Result<(datei::Klang, u32), String> {
    if !variante.vorhanden(modell_ordner) {
        return Err(crate::sprache::OHNE_MODELL.to_string());
    }
    // Opened before `text_beginnen`, so an unreadable file fails at once without resetting state.
    let klang = datei::klang_oeffnen(ton_ordner, id).map_err(|e| e.to_string())?;
    let modell = variante.name();
    let ab = match v.text_bis {
        Some(b) if v.modell.as_deref() == Some(modell) => b,
        _ => {
            vorlesung::text_beginnen(vault, id, modell).map_err(|e| e.to_string())?;
            0
        }
    };
    Ok((klang, ab))
}

/// The loop on the device: a window of sound, its pieces with their seconds, saved, the next.
/// `laden` comes inside so that loading the model (seconds) does not hold the window up.
#[cfg(feature = "sprache")]
#[allow(clippy::too_many_arguments)]
fn lokal_schreiben(
    vault: &lern_core::Vault,
    id: Id,
    dauer: u32,
    mut leser: datei::Klang,
    ab: u32,
    bis: &AtomicU32,
    abbruch: &AtomicBool,
    laden: impl FnOnce() -> Result<Box<dyn lern_sprache::Erkenner + Send>, String>,
) -> Result<(), String> {
    let mut erkenner = laden()?;
    leser.ab(ab).map_err(|e| e.to_string())?;
    let rate = lern_core::vorlesung::ton::RATE as usize;
    loop {
        if abbruch.load(Ordering::Relaxed) {
            return Ok(());
        }
        let Some((start, pcm)) = leser.fenster(FENSTER_SEKUNDEN).map_err(|e| e.to_string())? else {
            // The sound ends before `dauer` (a rescued recording): the text is whole all the same.
            vorlesung::text_weiter(vault, id, Vec::new(), dauer).map_err(|e| e.to_string())?;
            bis.store(dauer, Ordering::Relaxed);
            return Ok(());
        };
        let teile = lern_sprache::stuecke(erkenner.as_mut(), &pcm, &mut |_, _| {})
            .map_err(|e| e.to_string())?;
        if abbruch.load(Ordering::Relaxed) {
            return Ok(());
        }
        let stuecke = teile
            .into_iter()
            .map(|(o, text)| vorlesung::Stueck {
                sekunde: ((start + o) / rate) as u32,
                text,
            })
            .collect();
        let weiter = (((start + pcm.len()) / rate) as u32).min(dauer);
        vorlesung::text_weiter(vault, id, stuecke, weiter).map_err(|e| e.to_string())?;
        bis.store(weiter, Ordering::Relaxed);
        if weiter >= dauer {
            return Ok(());
        }
    }
}

/// The lecture made from a file (VL8).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AusDatei {
    pub id: String,
    pub titel: String,
    pub dauer: u32,
}

/// Makes a lecture of `fach` from a sound or video file the learner chose or dropped. Reading the
/// length takes a moment for a long file, so it runs off the window's thread. The text is
/// started by the caller, the way he chose, like after a recording.
#[tauri::command]
pub async fn vorlesung_aus_datei(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    fach: String,
    pfad: String,
) -> Result<AusDatei, String> {
    let vault = aktueller_vault(&app_state)?;
    let ordner = ordner(&app)?;
    let v = tauri::async_runtime::spawn_blocking(move || {
        let heute = chrono::Local::now().date_naive();
        vorlesung::aus_datei(&vault, &ordner, &fach, std::path::Path::new(&pfad), heute)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    Ok(AusDatei {
        id: v.id.to_string(),
        titel: v.titel,
        dauer: v.dauer,
    })
}

#[tauri::command]
pub fn vorlesung_text_stand(state: State<'_, TextState>) -> Option<TextStand> {
    sperre(&state.slot).lauf.as_ref().map(Lauf::stand)
}

/// Stops the run. What is written stays, the device goes on there next time; a Scribe request is
/// dropped and costs nothing.
#[tauri::command]
pub fn vorlesung_text_abbrechen(state: State<'_, TextState>) -> Option<TextStand> {
    let slot = sperre(&state.slot);
    let l = slot.lauf.as_ref()?;
    l.abbruch.store(true, Ordering::Relaxed);
    #[cfg(feature = "sprache")]
    if let Some(a) = &l.aufgabe {
        a.abort();
        l.fertig.store(true, Ordering::Relaxed);
    }
    Some(l.stand())
}

/// Takes a finished run off the status bar.
#[tauri::command]
pub fn vorlesung_text_quittieren(state: State<'_, TextState>) {
    let mut slot = sperre(&state.slot);
    if slot.lauf.as_ref().is_some_and(|l| !l.laeuft()) {
        slot.lauf = None;
    }
}

/// A lecture whose text stopped half way and whose sound is still on this device.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TextOffen {
    pub id: String,
    pub titel: String,
    pub bis: u32,
    pub dauer: u32,
}

#[tauri::command]
pub async fn vorlesung_text_offen(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, TextState>,
) -> Result<Vec<TextOffen>, String> {
    let vault = aktueller_vault(&app_state)?;
    let ordner = ordner(&app)?;
    let laeuft = sperre(&state.slot)
        .lauf
        .as_ref()
        .filter(|l| l.laeuft())
        .map(|l| l.id);
    Ok(vorlesung::text_offen(&vault)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|v| Some(v.id) != laeuft && datei::klang_da(&ordner, v.id))
        .map(|v| TextOffen {
            id: v.id.to_string(),
            titel: v.titel,
            bis: v.text_bis.unwrap_or(0),
            dauer: v.dauer,
        })
        .collect())
}

#[cfg(all(test, feature = "sprache"))]
mod tests {
    use super::*;
    use lern_core::objekte::{self, Typ};
    use lern_core::vorlesung::ton;
    use lern_core::Vault;

    /// Says which second of the window each piece started at, so the test sees the times.
    struct Zaehler(usize);

    impl lern_sprache::Erkenner for Zaehler {
        fn erkenne(&mut self, _pcm: &[f32]) -> Result<String, lern_sprache::Fehler> {
            self.0 += 1;
            Ok(format!("Stück {}", self.0))
        }
    }

    fn klang(pfad: &std::path::Path) -> datei::Klang {
        datei::Klang::Aufnahme(ton::Leser::oeffnen(pfad).unwrap())
    }

    fn aufnahme(sekunden: usize) -> (tempfile::TempDir, Vault, Id, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("vault")).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Optik", None).unwrap();
        let fach = fach.id().unwrap().to_string();
        let heute = chrono::NaiveDate::from_ymd_opt(2026, 12, 7).unwrap();
        let v =
            vorlesung::aufnahme_beginnen(&vault, &fach, vorlesung::Quelle::Mikro, heute).unwrap();
        let mut s = ton::TonSchreiber::neu(&dir.path().join("ton"), v.id).unwrap();
        let ton: Vec<f32> = (0..sekunden * ton::RATE as usize)
            .map(|i| 0.3 * (i as f32 * 0.2).sin())
            .collect();
        s.schreibe(&ton).unwrap();
        let (pfad, dauer) = s.beende().unwrap();
        vorlesung::aufnahme_beenden(&vault, v.id, dauer).unwrap();
        vorlesung::text_beginnen(&vault, v.id, "test").unwrap();
        (dir, vault, v.id, pfad)
    }

    #[test]
    fn the_device_writes_window_by_window_with_seconds() {
        let (_dir, vault, id, pfad) = aufnahme(150);
        let (bis, abbruch) = (AtomicU32::new(0), AtomicBool::new(false));
        lokal_schreiben(&vault, id, 150, klang(&pfad), 0, &bis, &abbruch, || {
            Ok(Box::new(Zaehler(0)))
        })
        .unwrap();
        let v = vorlesung::finden(&vault, id).unwrap().unwrap().1;
        assert_eq!(v.text_bis, None);
        assert_eq!(bis.load(Ordering::Relaxed), 150);
        let sekunden: Vec<u32> = v.stuecke.iter().map(|s| s.sekunde).collect();
        assert!(sekunden.len() >= 5, "{sekunden:?}");
        assert!(sekunden.windows(2).all(|w| w[0] < w[1]));
        assert!(sekunden.iter().any(|&s| s >= 60), "{sekunden:?}");
    }

    #[test]
    fn a_stop_keeps_what_is_written_and_goes_on_there() {
        let (_dir, vault, id, pfad) = aufnahme(150);
        let (bis, abbruch) = (AtomicU32::new(0), AtomicBool::new(true));
        lokal_schreiben(&vault, id, 150, klang(&pfad), 0, &bis, &abbruch, || {
            Ok(Box::new(Zaehler(0)))
        })
        .unwrap();
        assert_eq!(
            vorlesung::finden(&vault, id).unwrap().unwrap().1.text_bis,
            Some(0)
        );
        // Going on from the middle writes only what is missing.
        vorlesung::text_weiter(&vault, id, vec![], 60).unwrap();
        abbruch.store(false, Ordering::Relaxed);
        lokal_schreiben(&vault, id, 150, klang(&pfad), 60, &bis, &abbruch, || {
            Ok(Box::new(Zaehler(0)))
        })
        .unwrap();
        let v = vorlesung::finden(&vault, id).unwrap().unwrap().1;
        assert_eq!(v.text_bis, None);
        assert!(v.stuecke.iter().all(|s| s.sekunde >= 60));
    }

    /// VL8: the text of a lecture made from a file is written by the same loop, from the file.
    #[test]
    fn a_file_is_written_like_a_recording_and_is_not_touched() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(&dir.path().join("vault")).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Optik", None).unwrap();
        let fach = fach.id().unwrap().to_string();
        let quelle = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../crates/lern-core/src/vorlesung/datei/testdaten/ton.mp4");
        let datei_pfad = dir.path().join("Vorlesung.mp4");
        std::fs::copy(&quelle, &datei_pfad).unwrap();
        let vorher = std::fs::read(&datei_pfad).unwrap();
        let ton_ordner = dir.path().join("ton");
        std::fs::create_dir_all(&ton_ordner).unwrap();
        let heute = chrono::NaiveDate::from_ymd_opt(2026, 12, 7).unwrap();
        let v = vorlesung::aus_datei(&vault, &ton_ordner, &fach, &datei_pfad, heute).unwrap();
        vorlesung::text_beginnen(&vault, v.id, "test").unwrap();
        let (bis, abbruch) = (AtomicU32::new(0), AtomicBool::new(false));
        let klang = datei::klang_oeffnen(&ton_ordner, v.id).unwrap();
        lokal_schreiben(&vault, v.id, v.dauer, klang, 0, &bis, &abbruch, || {
            Ok(Box::new(Zaehler(0)))
        })
        .unwrap();
        let gelesen = vorlesung::finden(&vault, v.id).unwrap().unwrap().1;
        assert_eq!(gelesen.text_bis, None);
        assert!(!gelesen.stuecke.is_empty());
        assert_eq!(bis.load(Ordering::Relaxed), v.dauer);
        // The file is as it was, and nothing but the note was added to the app's folder.
        assert_eq!(std::fs::read(&datei_pfad).unwrap(), vorher);
        assert_eq!(std::fs::read_dir(&ton_ordner).unwrap().count(), 1);
    }

    #[test]
    fn local_prepare_uses_separate_sound_and_model_dirs_and_keeps_state_on_missing_sound() {
        let (dir, vault, id, _pfad) = aufnahme(5);
        vorlesung::text_weiter(&vault, id, vec![], 3).unwrap();
        let v = vorlesung::finden(&vault, id).unwrap().unwrap().1;
        assert_eq!(v.text_bis, Some(3));
        assert_eq!(v.modell.as_deref(), Some("test"));

        let variante = lern_sprache::modell::ModellVariante::Base;
        let modell_ordner = dir.path().join("modell");
        std::fs::create_dir_all(&modell_ordner).unwrap();
        for d in variante.dateien() {
            std::fs::File::create(modell_ordner.join(d.name))
                .unwrap()
                .set_len(d.groesse)
                .unwrap();
        }
        let leerer_ton = dir.path().join("leer");
        std::fs::create_dir_all(&leerer_ton).unwrap();

        // Missing sound must fail before `text_beginnen` touches `text_bis` or `modell`.
        assert!(vorbereite_lokal(&vault, id, &v, &leerer_ton, variante, &modell_ordner).is_err());
        let unveraendert = vorlesung::finden(&vault, id).unwrap().unwrap().1;
        assert_eq!(unveraendert.text_bis, Some(3));
        assert_eq!(unveraendert.modell.as_deref(), Some("test"));

        // Separate audio and model folders succeed and start fresh for the new model.
        let (_, ab) = vorbereite_lokal(
            &vault,
            id,
            &v,
            &dir.path().join("ton"),
            variante,
            &modell_ordner,
        )
        .unwrap();
        assert_eq!(ab, 0);
        let neu = vorlesung::finden(&vault, id).unwrap().unwrap().1;
        assert_eq!(neu.text_bis, Some(0));
        assert_eq!(neu.modell.as_deref(), Some(variante.name()));
    }

    #[test]
    fn scribe_bytes_rejects_oversized_file_without_reading_it() {
        let dir = tempfile::tempdir().unwrap();
        let ton_ordner = dir.path().join("ton");
        std::fs::create_dir_all(&ton_ordner).unwrap();
        let id = Id::new();
        let flac = ton::fertig_pfad(&ton_ordner, id);
        let f = std::fs::File::create(&flac).unwrap();
        f.set_len(MAX_SCRIBE_BYTES + 1).unwrap();
        drop(f);

        let err = scribe_bytes(&ton_ordner, id).unwrap_err();
        assert!(err.contains("zu groß"), "{err}");

        // Small file within limit succeeds.
        std::fs::write(&flac, b"fLaC-ok").unwrap();
        let (bytes, name) = scribe_bytes(&ton_ordner, id).unwrap();
        assert_eq!(bytes, b"fLaC-ok");
        assert_eq!(name, format!("{id}.flac"));

        // Exact boundary passes, one byte over fails.
        assert_eq!(lies_begrenzt(&flac, 7).unwrap(), b"fLaC-ok");
        let err = lies_begrenzt(&flac, 6).unwrap_err();
        assert!(err.contains("zu groß"), "{err}");
    }

    #[test]
    fn local_whisper_thread_uses_large_stack_and_expected_name() {
        fn tief(rest: usize) -> usize {
            let mut puffer = [0u8; 64 * 1024];
            puffer[0] = (rest & 0xff) as u8;
            let wert = std::hint::black_box(puffer[0]) as usize;
            if rest == 0 {
                wert
            } else {
                wert.wrapping_add(tief(rest - 1))
            }
        }
        // 4 MB of stack frames exceed Windows' 1–2 MB default thread stack but fit in 16 MB.
        let handle = starte_lokal_faden(|| {
            let name = std::thread::current().name().map(str::to_owned);
            (name, tief(64))
        })
        .expect("vorlesung-whisper thread should spawn");
        let (name, summe) = handle.join().unwrap();
        assert_eq!(name.as_deref(), Some("vorlesung-whisper"));
        assert!(summe > 0);
    }

    #[test]
    fn text_state_abbrechen_setzt_abbruch_und_leert_slot() {
        let state = TextState::default();
        // Idle call is a no-op.
        state.abbrechen();

        let abbruch = Arc::new(AtomicBool::new(false));
        let fertig = Arc::new(AtomicBool::new(false));
        sperre(&state.slot).lauf = Some(Lauf {
            id: Id::new(),
            titel: "VO 01".into(),
            weg: Weg::Lokal,
            dauer: 60,
            bis: Arc::new(AtomicU32::new(10)),
            abbruch: Arc::clone(&abbruch),
            fertig: Arc::clone(&fertig),
            fehler: Arc::new(Mutex::new(None)),
            #[cfg(feature = "sprache")]
            aufgabe: None,
        });

        state.abbrechen();
        assert!(abbruch.load(Ordering::Relaxed));
        assert!(fertig.load(Ordering::Relaxed));
        assert!(sperre(&state.slot).lauf.is_none());
    }
}
