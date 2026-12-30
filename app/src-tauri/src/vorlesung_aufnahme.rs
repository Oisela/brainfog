//! Recording a lecture (VL3): as long as it takes, written to disk while it runs. A thread of its
//! own takes the microphone's samples every half second and hands them to `lern_core`, which
//! writes the FLAC file; so the recording goes on whatever page is open, and a crash costs a
//! second at most. The lecture (and its ID) is made in the vault at the start, the sound lies in
//! the app's data folder and goes after seven days. No text here: that is VL4.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use chrono::Utc;
use lern_core::vorlesung::{self, ton, Vorlesung};
use lern_core::Id;
use serde::Serialize;
use tauri::State;

use crate::sicherung::daten_ordner;
use crate::{aktueller_vault, AppState};

/// Half a second: the clock moves in seconds, and the microphone's buffer holds ten minutes, so a
/// late round loses nothing.
#[cfg(feature = "sprache")]
const TAKT: Duration = Duration::from_millis(500);
const KEINE: &str = "Es läuft keine Vorlesungsaufnahme.";

type Ergebnis = lern_core::Result<(PathBuf, u32)>;

struct Laufend {
    vorlesung: Vorlesung,
    steuerung: Arc<ton::Steuerung>,
    faden: JoinHandle<Ergebnis>,
}

#[derive(Default)]
enum AufnahmeSlot {
    #[default]
    Frei,
    Laeuft(Box<Laufend>),
    Stoppt(Id),
}

impl AufnahmeSlot {
    fn aktiv_id(&self) -> Option<Id> {
        match self {
            Self::Frei => None,
            Self::Laeuft(l) => Some(l.vorlesung.id),
            Self::Stoppt(id) => Some(*id),
        }
    }

    fn laeuft(&self) -> Option<&Laufend> {
        match self {
            Self::Laeuft(l) => Some(l),
            Self::Frei | Self::Stoppt(_) => None,
        }
    }
}

#[derive(Default)]
pub struct VorlesungState {
    laufend: Mutex<AufnahmeSlot>,
}

impl VorlesungState {
    /// Stops any running recording without writing into the current vault and waits briefly for
    /// the recorder thread to drop its audio/parec handle cleanly.
    pub(crate) fn abbrechen(&self) {
        let alt = {
            let mut slot = sperre(&self.laufend);
            match std::mem::replace(&mut *slot, AufnahmeSlot::Frei) {
                AufnahmeSlot::Laeuft(l) => Some(*l),
                other => {
                    *slot = other;
                    None
                }
            }
        };
        let Some(l) = alt else {
            return;
        };
        l.steuerung.stopp();
        let (fertig_tx, fertig_rx) = std::sync::mpsc::channel();
        if std::thread::Builder::new()
            .name("vorlesung-stopp".into())
            .spawn(move || {
                let _ = l.faden.join();
                let _ = fertig_tx.send(());
            })
            .is_ok()
        {
            let _ = fertig_rx.recv_timeout(Duration::from_secs(2));
        }
    }
}

fn sperre<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the status bar shows.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AufnahmeStand {
    pub id: String,
    pub titel: String,
    pub sekunden: u32,
    pub audio_ms: u64,
    pub pausiert: bool,
    /// The thread ended on its own (a full disk, say): stopping says why.
    pub abgebrochen: bool,
}

impl Laufend {
    fn stand(&self) -> AufnahmeStand {
        AufnahmeStand {
            id: self.vorlesung.id.to_string(),
            titel: self.vorlesung.titel.clone(),
            sekunden: self.steuerung.sekunden(),
            audio_ms: self.steuerung.audio_ms(),
            pausiert: self.steuerung.pausiert(),
            abgebrochen: self.faden.is_finished(),
        }
    }
}

fn ton_ordner(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(vorlesung::ton_ordner(&daten_ordner(app)?))
}

/// Deletes sound older than seven days below `app_daten`.
pub fn aufraeumen_in(app_daten: &Path, jetzt: chrono::DateTime<Utc>) -> Result<(), String> {
    vorlesung::ton_aufraeumen(&vorlesung::ton_ordner(app_daten), jetzt)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// At the start of the app: old sound goes even if nothing is recorded for weeks.
pub fn beim_start(app: &tauri::AppHandle) {
    if let Ok(daten) = daten_ordner(app) {
        if let Err(e) = aufraeumen_in(&daten, Utc::now()) {
            eprintln!("Vorlesungston aufräumen: {e}");
        }
    }
}

/// Whether system audio ("PC-Ton") can be recorded on this machine.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PcTonStand {
    pub verfuegbar: bool,
    pub grund: Option<String>,
}

/// Accepts microphone or system audio for live recording; files go through the file import.
pub fn pruefe_aufnahme_quelle(
    quelle: Option<vorlesung::Quelle>,
) -> Result<vorlesung::Quelle, String> {
    match quelle.unwrap_or(vorlesung::Quelle::Mikro) {
        q @ (vorlesung::Quelle::Mikro | vorlesung::Quelle::Pc) => Ok(q),
        vorlesung::Quelle::Datei => Err("Dateien werden über den Datei-Import hinzugefügt.".into()),
    }
}

#[cfg(feature = "sprache")]
pub fn pc_ton_stand_lesen() -> PcTonStand {
    let s = crate::mikrofon::pc_ton_stand();
    PcTonStand {
        verfuegbar: s.verfuegbar,
        grund: s.grund,
    }
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn vorlesung_pc_ton_stand() -> Result<PcTonStand, String> {
    tauri::async_runtime::spawn_blocking(pc_ton_stand_lesen)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn vorlesung_pc_ton_stand() -> Result<PcTonStand, String> {
    Ok(PcTonStand {
        verfuegbar: false,
        grund: Some(crate::sprache::NICHT_EINGEBAUT.to_string()),
    })
}

#[cfg(feature = "sprache")]
fn starte_aufnahme_faden(
    mut aufnahme: Box<dyn crate::sprache::Aufnahme>,
    schreiber: ton::TonSchreiber,
    steuerung: Arc<ton::Steuerung>,
) -> JoinHandle<Ergebnis> {
    std::thread::spawn(move || {
        ton::aufnehmen_fallbar(schreiber, &steuerung, TAKT, || {
            let a = aufnahme.nimm();
            if !a.mono.is_empty() {
                return Ok(lern_sprache::audio::auf_16k(&a.mono, a.rate));
            }
            if let Some(e) = aufnahme.fehler() {
                return Err(lern_core::Error::Rejected(e));
            }
            Ok(Vec::new())
        })
    })
}

/// Starts recording a lecture of `fach` from the microphone or system audio ("PC-Ton").
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn vorlesung_aufnahme_start(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    sprache: State<'_, crate::sprache::SpracheState>,
    state: State<'_, VorlesungState>,
    fach: String,
    quelle: Option<vorlesung::Quelle>,
) -> Result<AufnahmeStand, String> {
    let quelle = pruefe_aufnahme_quelle(quelle)?;
    let vault = aktueller_vault(&app_state)?;
    let ordner = ton_ordner(&app)?;
    if !matches!(*sperre(&state.laufend), AufnahmeSlot::Frei) {
        return Err("Es läuft schon eine Vorlesungsaufnahme.".into());
    }
    // Open the audio source first: if it fails, nothing is left in the vault.
    // PC-Ton spawns external checks (pactl/parec) and verifies startup, so run it off the async thread.
    let aufnahme = match quelle {
        vorlesung::Quelle::Mikro => sprache.mikrofon.starte()?,
        vorlesung::Quelle::Pc => {
            tauri::async_runtime::spawn_blocking(crate::mikrofon::pc_ton_starte)
                .await
                .map_err(|e| e.to_string())??
        }
        vorlesung::Quelle::Datei => unreachable!("checked by pruefe_aufnahme_quelle"),
    };
    let mut laufend = sperre(&state.laufend);
    if !matches!(*laufend, AufnahmeSlot::Frei) {
        return Err("Es läuft schon eine Vorlesungsaufnahme.".into());
    }
    let heute = chrono::Local::now().date_naive();
    let v =
        vorlesung::aufnahme_beginnen(&vault, &fach, quelle, heute).map_err(|e| e.to_string())?;
    let schreiber = ton::TonSchreiber::neu(&ordner, v.id).map_err(|e| e.to_string())?;
    let steuerung = Arc::new(ton::Steuerung::default());
    let faden = starte_aufnahme_faden(aufnahme, schreiber, Arc::clone(&steuerung));
    let l = Laufend {
        vorlesung: v,
        steuerung,
        faden,
    };
    let stand = l.stand();
    *laufend = AufnahmeSlot::Laeuft(Box::new(l));
    Ok(stand)
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn vorlesung_aufnahme_start(
    _fach: String,
    _quelle: Option<vorlesung::Quelle>,
) -> Result<AufnahmeStand, String> {
    Err(crate::sprache::NICHT_EINGEBAUT.to_string())
}

#[tauri::command]
pub fn vorlesung_aufnahme_stand(state: State<'_, VorlesungState>) -> Option<AufnahmeStand> {
    sperre(&state.laufend).laeuft().map(Laufend::stand)
}

/// Pause (`an: true`) or go on. What is said during a pause is not recorded.
#[tauri::command]
pub fn vorlesung_aufnahme_pause(
    state: State<'_, VorlesungState>,
    an: bool,
) -> Result<AufnahmeStand, String> {
    let laufend = sperre(&state.laufend);
    let l = laufend.laeuft().ok_or(KEINE)?;
    l.steuerung.pause(an);
    Ok(l.stand())
}

/// A marker at the second the running recording stands at (VL5). A tap sets it at once; `text`
/// is the line of a note, a todo or an idea and stays empty for the four buttons.
#[tauri::command]
pub async fn vorlesung_marker_setzen(
    app_state: State<'_, AppState>,
    state: State<'_, VorlesungState>,
    was: vorlesung::Was,
    text: Option<String>,
) -> Result<vorlesung::Marker, String> {
    let (id, sekunde) = {
        let laufend = sperre(&state.laufend);
        let l = laufend.laeuft().ok_or(KEINE)?;
        (l.vorlesung.id, l.steuerung.sekunden())
    };
    let vault = aktueller_vault(&app_state)?;
    vorlesung::marker_setzen(&vault, id, was, sekunde, text.as_deref().unwrap_or(""))
        .map_err(|e| e.to_string())
}

/// The markers of the running recording, by second; none without a recording.
#[tauri::command]
pub async fn vorlesung_marker_laufend(
    app_state: State<'_, AppState>,
    state: State<'_, VorlesungState>,
) -> Result<Vec<vorlesung::Marker>, String> {
    let Some(id) = sperre(&state.laufend).laeuft().map(|l| l.vorlesung.id) else {
        return Ok(Vec::new());
    };
    let vault = aktueller_vault(&app_state)?;
    vorlesung::marker(&vault, id).map_err(|e| e.to_string())
}

/// The title the next recording of `fach` gets (`VO 03 · 14.10.`), shown before it starts.
#[tauri::command]
pub async fn vorlesung_vorschlag(
    app_state: State<'_, AppState>,
    fach: String,
) -> Result<String, String> {
    let vault = aktueller_vault(&app_state)?;
    vorlesung::vorschlag(&vault, &fach, chrono::Local::now().date_naive())
        .map(|(_, titel)| titel)
        .map_err(|e| e.to_string())
}

/// Ends the recording: the sound is finished, its length goes into the lecture, old sound goes.
#[tauri::command]
pub async fn vorlesung_aufnahme_stopp(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, VorlesungState>,
) -> Result<Vorlesung, String> {
    let l = {
        let mut slot = sperre(&state.laufend);
        let id = slot.laeuft().ok_or(KEINE)?.vorlesung.id;
        match std::mem::replace(&mut *slot, AufnahmeSlot::Stoppt(id)) {
            AufnahmeSlot::Laeuft(l) => *l,
            _ => unreachable!(),
        }
    };
    struct StoppWaechter<'a>(&'a Mutex<AufnahmeSlot>);
    impl Drop for StoppWaechter<'_> {
        fn drop(&mut self) {
            let mut slot = sperre(self.0);
            if matches!(*slot, AufnahmeSlot::Stoppt(_)) {
                *slot = AufnahmeSlot::Frei;
            }
        }
    }
    let _waechter = StoppWaechter(&state.laufend);
    l.steuerung.stopp();
    let (_, sekunden) = tauri::async_runtime::spawn_blocking(move || l.faden.join())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "Die Aufnahme ist abgestürzt. Beim nächsten Start lässt sie sich retten.")?
        .map_err(|e| e.to_string())?;
    let vault = aktueller_vault(&app_state)?;
    vorlesung::aufnahme_abschliessen(
        &vault,
        &ton_ordner(&app)?,
        l.vorlesung.id,
        sekunden,
        Utc::now(),
    )
    .map_err(|e| e.to_string())
}

/// A recording a crash left behind.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Angefangen {
    pub id: String,
    /// The lecture's title, if it is still in this vault.
    pub titel: Option<String>,
}

/// The recordings a crash left behind, without the one running now.
#[tauri::command]
pub async fn vorlesung_angefangene(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, VorlesungState>,
) -> Result<Vec<Angefangen>, String> {
    let laeuft = sperre(&state.laufend).aktiv_id();
    let vault = aktueller_vault(&app_state)?;
    let mut out = Vec::new();
    for id in ton::angefangene(&ton_ordner(&app)?).map_err(|e| e.to_string())? {
        if Some(id) == laeuft {
            continue;
        }
        let titel = vorlesung::finden(&vault, id)
            .map_err(|e| e.to_string())?
            .map(|(_, v)| v.titel);
        out.push(Angefangen {
            id: id.to_string(),
            titel,
        });
    }
    Ok(out)
}

/// Keeps what a crashed recording wrote and closes its lecture.
#[tauri::command]
pub async fn vorlesung_retten(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, VorlesungState>,
    id: String,
) -> Result<Option<Vorlesung>, String> {
    let id: Id = id.parse().map_err(|_| "Keine gültige ID.".to_string())?;
    if sperre(&state.laufend).aktiv_id() == Some(id) {
        return Err("Diese Aufnahme läuft noch.".into());
    }
    let vault = aktueller_vault(&app_state)?;
    vorlesung::aufnahme_retten(&vault, &ton_ordner(&app)?, id, Utc::now())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn beim_start_geht_alter_ton() {
        let daten = tempfile::tempdir().unwrap();
        let ordner = vorlesung::ton_ordner(daten.path());
        std::fs::create_dir_all(&ordner).unwrap();
        let jetzt = Utc::now();
        let alt = vorlesung::ton_pfad(&ordner, Id::from_parts(1, 1), "flac");
        let neu = vorlesung::ton_pfad(&ordner, Id::new(), "flac");
        std::fs::write(&alt, b"x").unwrap();
        std::fs::write(&neu, b"x").unwrap();
        aufraeumen_in(daten.path(), jetzt).unwrap();
        assert!(!alt.exists() && neu.exists());
    }

    #[test]
    fn aufnahme_quelle_laesst_nur_mikro_und_pc_zu() {
        assert_eq!(
            pruefe_aufnahme_quelle(None).unwrap(),
            vorlesung::Quelle::Mikro
        );
        assert_eq!(
            pruefe_aufnahme_quelle(Some(vorlesung::Quelle::Mikro)).unwrap(),
            vorlesung::Quelle::Mikro
        );
        assert_eq!(
            pruefe_aufnahme_quelle(Some(vorlesung::Quelle::Pc)).unwrap(),
            vorlesung::Quelle::Pc
        );
        assert!(pruefe_aufnahme_quelle(Some(vorlesung::Quelle::Datei)).is_err());
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn pc_ton_stand_meldet_grund_wenn_nicht_verfuegbar() {
        let stand = pc_ton_stand_lesen();
        if !stand.verfuegbar {
            let grund = stand.grund.expect("Grund fehlt");
            assert!(!grund.trim().is_empty());
        } else {
            assert!(stand.grund.is_none());
        }
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn aufnahme_faden_meldet_eof_fehler_nach_letzten_proben() {
        struct EofAufnahme {
            geliefert: bool,
        }
        impl crate::sprache::Aufnahme for EofAufnahme {
            fn beende(self: Box<Self>) -> crate::sprache::Aufgenommen {
                crate::sprache::Aufgenommen {
                    mono: Vec::new(),
                    rate: 16_000,
                }
            }
            fn nimm(&mut self) -> crate::sprache::Aufgenommen {
                let mono = if self.geliefert {
                    Vec::new()
                } else {
                    self.geliefert = true;
                    vec![0.1; 16_000]
                };
                crate::sprache::Aufgenommen { mono, rate: 16_000 }
            }
            fn fehler(&self) -> Option<String> {
                self.geliefert
                    .then(|| "PC-Ton wurde unerwartet beendet: pipe kaputt".to_string())
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let id = Id::new();
        let schreiber = ton::TonSchreiber::neu(dir.path(), id).unwrap();
        let steuerung = Arc::new(ton::Steuerung::default());
        let faden = starte_aufnahme_faden(
            Box::new(EofAufnahme { geliefert: false }),
            schreiber,
            Arc::clone(&steuerung),
        );
        let err = faden.join().unwrap().unwrap_err().to_string();
        assert!(err.contains("pipe kaputt"), "{err}");
        assert_eq!(steuerung.sekunden(), 1);
        assert_eq!(steuerung.audio_ms(), 1000);
        assert!(ton::teil_pfad(dir.path(), id).exists());
        assert!(!ton::fertig_pfad(dir.path(), id).exists());
    }

    #[test]
    fn vorlesung_state_abbrechen_stoppt_aufnahme_und_leert_slot() {
        let state = VorlesungState::default();
        // Idle call is a fast no-op.
        state.abbrechen();
        assert!(matches!(*sperre(&state.laufend), AufnahmeSlot::Frei));

        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(&dir.path().join("vault")).unwrap();
        let fach =
            lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Physik", None)
                .unwrap()
                .id()
                .unwrap()
                .to_string();
        let v = vorlesung::aufnahme_beginnen(
            &vault,
            &fach,
            vorlesung::Quelle::Mikro,
            chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
        )
        .unwrap();
        let ton_dir = dir.path().join("ton");
        let schreiber = ton::TonSchreiber::neu(&ton_dir, v.id).unwrap();
        let steuerung = Arc::new(ton::Steuerung::default());
        let beendet = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let st_bg = Arc::clone(&steuerung);
        let be_bg = Arc::clone(&beendet);
        let faden = std::thread::spawn(move || {
            let res = ton::aufnehmen_fallbar(schreiber, &st_bg, Duration::from_millis(5), || {
                Ok(Vec::new())
            });
            be_bg.store(true, std::sync::atomic::Ordering::SeqCst);
            res
        });
        *sperre(&state.laufend) = AufnahmeSlot::Laeuft(Box::new(Laufend {
            vorlesung: v,
            steuerung: Arc::clone(&steuerung),
            faden,
        }));

        state.abbrechen();
        assert!(matches!(*sperre(&state.laufend), AufnahmeSlot::Frei));
        assert!(beendet.load(std::sync::atomic::Ordering::SeqCst));
    }
}
