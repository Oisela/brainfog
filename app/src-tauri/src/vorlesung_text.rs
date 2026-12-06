//! The text of a recorded lecture (VL4), written in the background while the app goes on: on the
//! device a minute of sound at a time, every minute saved in the vault so a stop or a crash loses
//! at most one; or with Scribe as one request for the whole file, price shown before, cost booked
//! after. One run at a time. The work itself is in `lern_core::vorlesung` and `lern_sprache`.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use lern_core::vorlesung::{self, ton};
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
pub struct TextState {
    lauf: Mutex<Option<Lauf>>,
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

fn ton_datei(app: &tauri::AppHandle, id: Id) -> Result<std::path::PathBuf, String> {
    let pfad = ton::fertig_pfad(&vorlesung::ton_ordner(&daten_ordner(app)?), id);
    if !pfad.exists() {
        return Err(
            "Der Ton dieser Vorlesung ist nicht auf diesem Gerät (oder nach 7 Tagen gelöscht)."
                .into(),
        );
    }
    Ok(pfad)
}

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
pub fn vorlesung_scribe_preis(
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
pub fn vorlesung_scribe_preis(_id: String) -> Result<ScribePreis, String> {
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
    if sperre(&state.lauf).as_ref().is_some_and(Lauf::laeuft) {
        return Err(LAEUFT.into());
    }
    let (_, v) = vorlesung::finden(&vault, id)
        .map_err(|e| e.to_string())?
        .ok_or("Diese Vorlesung gibt es nicht.")?;
    let pfad = ton_datei(&app, id)?;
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
            let (variante, ordner) = crate::sprache::aktives_modell(&app)?;
            if !variante.vorhanden(&ordner) {
                return Err(crate::sprache::OHNE_MODELL.to_string());
            }
            let modell = variante.name();
            let ab = match v.text_bis {
                Some(b) if v.modell.as_deref() == Some(modell) => b,
                _ => {
                    vorlesung::text_beginnen(&vault, id, modell).map_err(|e| e.to_string())?;
                    0
                }
            };
            bis.store(ab, Ordering::Relaxed);
            let (bis, abbruch) = (Arc::clone(&bis), Arc::clone(&abbruch));
            let dauer = v.dauer;
            std::thread::spawn(move || {
                let r = lokal_schreiben(&vault, id, dauer, &pfad, ab, &bis, &abbruch, || {
                    lern_sprache::laden(variante, &ordner).map_err(|e| e.to_string())
                });
                melde(r.err());
            });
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
                    let ton = std::fs::read(&pfad).map_err(|e| e.to_string())?;
                    let woerter = client
                        .scribe_datei(ton, &format!("{id}.flac"), &k)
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
    *sperre(&state.lauf) = Some(lauf);
    Ok(stand)
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn vorlesung_text_start(_id: String, _weg: Weg) -> Result<TextStand, String> {
    Err(crate::sprache::NICHT_EINGEBAUT.to_string())
}

/// The loop on the device: a window of sound, its pieces with their seconds, saved, the next.
/// `laden` comes inside so that loading the model (seconds) does not hold the window up.
#[cfg(feature = "sprache")]
#[allow(clippy::too_many_arguments)]
fn lokal_schreiben(
    vault: &lern_core::Vault,
    id: Id,
    dauer: u32,
    pfad: &std::path::Path,
    ab: u32,
    bis: &AtomicU32,
    abbruch: &AtomicBool,
    laden: impl FnOnce() -> Result<Box<dyn lern_sprache::Erkenner + Send>, String>,
) -> Result<(), String> {
    let mut erkenner = laden()?;
    let mut leser = ton::Leser::oeffnen(pfad).map_err(|e| e.to_string())?;
    leser.ab(ab).map_err(|e| e.to_string())?;
    let rate = ton::RATE as usize;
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

#[tauri::command]
pub fn vorlesung_text_stand(state: State<'_, TextState>) -> Option<TextStand> {
    sperre(&state.lauf).as_ref().map(Lauf::stand)
}

/// Stops the run. What is written stays, the device goes on there next time; a Scribe request is
/// dropped and costs nothing.
#[tauri::command]
pub fn vorlesung_text_abbrechen(state: State<'_, TextState>) -> Option<TextStand> {
    let lauf = sperre(&state.lauf);
    let l = lauf.as_ref()?;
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
    let mut lauf = sperre(&state.lauf);
    if lauf.as_ref().is_some_and(|l| !l.laeuft()) {
        *lauf = None;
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
pub fn vorlesung_text_offen(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, TextState>,
) -> Result<Vec<TextOffen>, String> {
    let vault = aktueller_vault(&app_state)?;
    let laeuft = sperre(&state.lauf)
        .as_ref()
        .filter(|l| l.laeuft())
        .map(|l| l.id);
    Ok(vorlesung::text_offen(&vault)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|v| Some(v.id) != laeuft && ton_datei(&app, v.id).is_ok())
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
    use lern_core::Vault;

    /// Says which second of the window each piece started at, so the test sees the times.
    struct Zaehler(usize);

    impl lern_sprache::Erkenner for Zaehler {
        fn erkenne(&mut self, _pcm: &[f32]) -> Result<String, lern_sprache::Fehler> {
            self.0 += 1;
            Ok(format!("Stück {}", self.0))
        }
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
        lokal_schreiben(&vault, id, 150, &pfad, 0, &bis, &abbruch, || {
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
        lokal_schreiben(&vault, id, 150, &pfad, 0, &bis, &abbruch, || {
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
        lokal_schreiben(&vault, id, 150, &pfad, 60, &bis, &abbruch, || {
            Ok(Box::new(Zaehler(0)))
        })
        .unwrap();
        let v = vorlesung::finden(&vault, id).unwrap().unwrap().1;
        assert_eq!(v.text_bis, None);
        assert!(v.stuecke.iter().all(|s| s.sekunde >= 60));
    }
}
