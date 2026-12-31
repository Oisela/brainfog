//! The live mode (0.6.5) as Tauri commands: the microphone runs all the time, the ear
//! (`lern_sprache::live`) decides when the user is done and sends his words to the window, and the
//! voice speaks the tutor's sentences through `cpal`. Talking into the voice stops it here at
//! once, before the window hears of it. Audio lives in memory only; only text leaves here.

#[cfg(feature = "sprache")]
mod gemini;
#[cfg(feature = "sprache")]
mod messung;
#[cfg(feature = "sprache")]
use std::collections::HashMap;
#[cfg(feature = "sprache")]
use std::path::PathBuf;
#[cfg(feature = "sprache")]
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
#[cfg(feature = "sprache")]
use std::sync::{Arc, Mutex};
#[cfg(feature = "sprache")]
use std::time::Duration;

#[cfg(feature = "sprache")]
use self::messung::LiveMessung;

#[cfg(feature = "sprache")]
use lern_core::ki::KiFehler;
#[cfg(feature = "sprache")]
use lern_core::verbindungen::ART_ELEVENLABS;
#[cfg(feature = "sprache")]
use lern_core::Vault;
#[cfg(feature = "sprache")]
use lern_ki_http::{
    stimme_gewaehlt, ElevenLabs, ElevenLabsKonfig, Gehoert, HttpFehler, Stimme, TutorFehler,
    STIMME_RATE,
};
#[cfg(feature = "sprache")]
use lern_sprache::live::{self, Erkennung, Meldung, Ohr, OhrSchritt, Regeln};
#[cfg(feature = "sprache")]
use lern_sprache::{audio, aufschreiben, Erkenner};
use tauri::ipc::Channel;
#[cfg(feature = "sprache")]
use tauri::{Emitter, State};

#[cfg(feature = "sprache")]
use crate::lautsprecher::{PcmUmrechner, Wiedergabe};
use crate::sprache::HoerenWeg;
#[cfg(not(feature = "sprache"))]
use crate::sprache::NICHT_EINGEBAUT;
#[cfg(feature = "sprache")]
use crate::sprache::{
    haenge_text_an, scribe_hinweis, verbinde_text, vorbereite_scribe, wecker, Aufnahme,
    ScribeFuture, ScribeLeser, ScribeSchreiber, SpracheState, SCRIBE_COMMIT_FRIST,
};
#[cfg(feature = "sprache")]
use crate::AppState;

#[cfg(feature = "sprache")]
const LAEUFT_SCHON: &str = "Der Live-Modus ist schon an.";
#[cfg(feature = "sprache")]
pub const LIVE_OHNE_MODELL: &str = "Für den Live-Modus fehlt das lokale Sprachmodell: Es hört dir zu, ElevenLabs spricht nur. Lade es einmal unter Einstellungen › Sprache.";
#[cfg(feature = "sprache")]
pub const MIKROFON_WEG: &str =
    "Das Mikrofon liefert keinen Ton mehr. Prüfe, ob es noch angeschlossen ist, und schalte den Live-Modus wieder ein.";
#[cfg(feature = "sprache")]
const OHNE_STIMME: &str = "Für die Stimme fehlt eine Verbindung zu ElevenLabs. Lege sie unter Einstellungen › Verbindungen an.";
/// Event emitted once when the first audio samples of a spoken sentence are queued; payload is the delay (ms) until audible (0.9, FL3B).
#[cfg(feature = "sprache")]
pub const STIMME_TON_EREIGNIS: &str = "stimme-ton";

/// One sentence of the voice; setting it stops that sentence at once.
#[cfg(feature = "sprache")]
#[derive(Default)]
pub struct Abbruch {
    flag: AtomicBool,
    wecker: tokio::sync::Notify,
    /// All of it is queued and the next sentence may come: only its end still plays.
    auslauf: AtomicBool,
    /// Spoken text of this sentence (plus overlapping tail), used to ignore echo.
    text: String,
    /// Output stream silenced synchronously when this sentence is aborted.
    ausgabe: Option<Arc<dyn Ausgabe>>,
}

#[cfg(feature = "sprache")]
impl Abbruch {
    pub fn mit_text(text: String) -> Self {
        Self {
            text,
            ..Self::default()
        }
    }

    pub fn mit_text_und_ausgabe(text: String, ausgabe: Arc<dyn Ausgabe>) -> Self {
        Self {
            text,
            ausgabe: Some(ausgabe),
            ..Self::default()
        }
    }

    pub fn setze(&self) {
        self.flag.store(true, Ordering::SeqCst);
        if let Some(a) = &self.ausgabe {
            a.still();
        }
        self.wecker.notify_one();
    }

    /// Ends this sentence's waiter on seamless handover without silencing its playing tail.
    fn uebergeben(&self) {
        self.flag.store(true, Ordering::SeqCst);
        self.wecker.notify_one();
    }

    pub fn gesetzt(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }
}

/// The sentence the voice speaks right now, if any.
#[cfg(feature = "sprache")]
pub type Satz = Arc<Mutex<Option<Arc<Abbruch>>>>;

#[cfg(feature = "sprache")]
fn sperre<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Whether the voice is speaking: then the ear needs louder speech and silence does not count.
#[cfg(feature = "sprache")]
pub fn spricht(satz: &Satz) -> bool {
    sperre(satz).as_ref().is_some_and(|a| !a.gesetzt())
}

/// Text the voice is speaking right now, or empty when silent.
#[cfg(feature = "sprache")]
pub fn gesprochener_text(satz: &Satz) -> String {
    sperre(satz)
        .as_ref()
        .filter(|a| !a.gesetzt())
        .map(|a| a.text.clone())
        .unwrap_or_default()
}

/// Formats one diagnostic log line explaining what triggered a live interruption.
#[cfg(feature = "sprache")]
pub(crate) fn abbruch_protokoll_zeile(
    ausloeser: &str,
    tutor_spricht: bool,
    pegel_db: i32,
    text: &str,
) -> String {
    format!(
        "Live-Abbruch: ausloeser={ausloeser}, tutor_spricht={tutor_spricht}, pegel={pegel_db} dBFS, text={text:?}"
    )
}

/// Stops the voice mid-word.
#[cfg(feature = "sprache")]
pub fn verstumme(satz: &Satz) {
    let mut guard = sperre(satz);
    if let Some(a) = guard.take() {
        a.setze();
    }
}

#[cfg(feature = "sprache")]
enum VorlaufEintrag {
    Laeuft {
        id: u64,
        rx: tokio::sync::watch::Receiver<Option<Result<Pcm16, String>>>,
    },
    Fertig(Pcm16),
}

#[cfg(feature = "sprache")]
static VORLAUF_ID: AtomicU64 = AtomicU64::new(1);

/// Bounded mic-to-Scribe queue capacity: drops excess chunks under overload instead of growing
/// RAM without bound while keeping the capture thread non-blocking.
#[cfg(feature = "sprache")]
const LIVE_AUDIO_KAPAZITAET: usize = 64;

/// Sends one captured audio chunk onto the bounded live queue. Returns `false` once the
/// receiver is closed so the capture thread can exit immediately.
#[cfg(feature = "sprache")]
fn sende_live_audio(tx: &tokio::sync::mpsc::Sender<Vec<f32>>, wert: Vec<f32>) -> bool {
    !matches!(
        tx.try_send(wert),
        Err(tokio::sync::mpsc::error::TrySendError::Closed(_))
    )
}

/// Removes an in-flight pre-synthesis entry if its command future is cancelled or panics before
/// [`vorlauf_abschliessen`] runs, preventing permanent leakage of the 3-entry cap.
#[cfg(feature = "sprache")]
struct VorlaufWaechter<'a> {
    vorlauf: &'a Mutex<HashMap<(String, String), VorlaufEintrag>>,
    schluessel: (String, String),
    lauf_id: u64,
}

#[cfg(feature = "sprache")]
impl Drop for VorlaufWaechter<'_> {
    fn drop(&mut self) {
        let mut v = sperre(self.vorlauf);
        if matches!(
            v.get(&self.schluessel),
            Some(VorlaufEintrag::Laeuft { id, .. }) if *id == self.lauf_id
        ) {
            v.remove(&self.schluessel);
        }
    }
}

/// Cleans up a temporary `Abbruch` slot installed while waiting on pre-synthesis if the command
/// returns early on error or is cancelled before [`sprich_mit_ton_erwartet`] replaces it.
#[cfg(feature = "sprache")]
struct SatzSlotGuard<'a> {
    slot: &'a Satz,
    abbruch: Arc<Abbruch>,
    ausgabe: Option<Arc<dyn Ausgabe>>,
}

#[cfg(feature = "sprache")]
impl Drop for SatzSlotGuard<'_> {
    fn drop(&mut self) {
        let mut guard = sperre(self.slot);
        let stumm = if guard
            .as_ref()
            .is_some_and(|a| Arc::ptr_eq(a, &self.abbruch))
        {
            *guard = None;
            true
        } else {
            // If `verstumme` cleared the slot (not replaced by a newer sentence), silence any
            // `auslauf` tail that kept playing when `warte_vorlauf` took over the slot.
            guard.is_none() && self.abbruch.gesetzt()
        };
        drop(guard);
        if stumm {
            if let Some(a) = &self.ausgabe {
                a.still();
            }
        }
    }
}

#[cfg(feature = "sprache")]
enum VorlaufWarten<'a> {
    Fertig {
        pcm: Pcm16,
        guard: SatzSlotGuard<'a>,
    },
    Fehlgeschlagen {
        guard: SatzSlotGuard<'a>,
    },
    Abgebrochen,
}

/// Awaits an in-flight pre-synthesis while making the wait abortable through `slot` (barge-in,
/// `stimme_still`, `stop_session`, or a newer sentence).
#[cfg(feature = "sprache")]
async fn warte_vorlauf<'a>(
    slot: &'a Satz,
    ausgabe: Option<Arc<dyn Ausgabe>>,
    mut rx: tokio::sync::watch::Receiver<Option<Result<Pcm16, String>>>,
) -> VorlaufWarten<'a> {
    let abbruch = {
        let mut guard = sperre(slot);
        let (text, auslauf) = match guard.as_ref() {
            Some(alt) if alt.auslauf.load(Ordering::SeqCst) => (alt.text.clone(), true),
            _ => (String::new(), false),
        };
        let neu = Arc::new(match (&ausgabe, auslauf) {
            (Some(a), true) => Abbruch::mit_text_und_ausgabe(text, Arc::clone(a)),
            _ => Abbruch::mit_text(text),
        });
        neu.auslauf.store(auslauf, Ordering::SeqCst);
        if let Some(alt) = guard.replace(Arc::clone(&neu)) {
            if auslauf {
                alt.uebergeben();
            } else {
                alt.setze();
                if let Some(a) = &ausgabe {
                    a.still();
                }
            }
        }
        neu
    };
    let guard = SatzSlotGuard {
        slot,
        abbruch: Arc::clone(&abbruch),
        ausgabe: ausgabe.clone(),
    };
    let ergebnis = tokio::select! {
        biased;
        _ = abbruch.wecker.notified() => None,
        wert = rx.wait_for(|v| v.is_some()) => {
            if abbruch.gesetzt() {
                None
            } else {
                Some(wert.ok().and_then(|v| v.as_ref().and_then(|r| r.as_ref().ok().cloned())))
            }
        }
    };
    match ergebnis {
        None => VorlaufWarten::Abgebrochen,
        Some(Some(pcm)) => VorlaufWarten::Fertig { pcm, guard },
        Some(None) => VorlaufWarten::Fehlgeschlagen { guard },
    }
}

/// Transitions a pre-synthesis entry to `Fertig` (or removes it on error) only if the exact same
/// `Laeuft` run is still present, so consumed or cleared runs cannot leak stale PCM and stall the
/// 3-entry cap.
#[cfg(feature = "sprache")]
fn vorlauf_abschliessen(
    vorlauf: &Mutex<HashMap<(String, String), VorlaufEintrag>>,
    schluessel: &(String, String),
    lauf_id: u64,
    ergebnis: &Result<Pcm16, String>,
) {
    let mut v = sperre(vorlauf);
    let noch_meiner = matches!(
        v.get(schluessel),
        Some(VorlaufEintrag::Laeuft { id, .. }) if *id == lauf_id
    );
    if !noch_meiner {
        return;
    }
    match ergebnis {
        Ok(pcm) => {
            v.insert(schluessel.clone(), VorlaufEintrag::Fertig(Arc::clone(pcm)));
        }
        Err(_) => {
            v.remove(schluessel);
        }
    }
}

#[cfg(feature = "sprache")]
#[derive(Default)]
pub struct LiveState {
    /// Set to end the live mode; its thread sets it too when it ends by itself.
    ende: Mutex<Option<Arc<AtomicBool>>>,
    /// Wakes async live loops immediately when [`stop_session`] ends the run.
    ende_wecker: Arc<tokio::sync::Notify>,
    satz: Satz,
    /// Library voices found once per run: their IDs do not change.
    stimmen: Mutex<HashMap<String, Stimme>>,
    /// The silent stream of [`halte_wach`]; every sentence plays through it.
    wach: Mutex<Option<Arc<dyn Ausgabe>>>,
    /// Sentences made once by [`stimme_vorbereiten`] and kept for the run, by voice: the short
    /// acknowledgements of the live mode (LF1) play at once and cost nothing again.
    vorrat: Mutex<HashMap<(String, String), Pcm16>>,
    /// Ephemeral pre-synthesis of upcoming sentences while the current one plays (0.8.14, LV1).
    vorlauf: Mutex<HashMap<(String, String), VorlaufEintrag>>,
    /// Device-local per-round latency and audio diagnostics (0.8.14, LV1).
    messung: Arc<LiveMessung>,
    /// True while Silero VAD + Smart Turn v3 ONNX files are being fetched in the background.
    endpunkt_laedt: Arc<AtomicBool>,
    /// Cached ElevenLabs client (shares HTTP pool and warm TTS WebSocket), keyed by SHA-256 of the API key.
    elevenlabs_client: Mutex<Option<([u8; 32], Arc<ElevenLabs>)>>,
}

/// One sentence as ElevenLabs sent it: 16-bit samples at [`STIMME_RATE`].
#[cfg(feature = "sprache")]
type Pcm16 = Arc<Vec<u8>>;

#[cfg(feature = "sprache")]
impl LiveState {
    pub(crate) fn merke_anfrage(&self, weg: &str, vorige_abgebrochen: bool) {
        self.messung.anfrage_modell(weg, vorige_abgebrochen);
    }

    pub(crate) fn merke_kontext(&self) {
        self.messung.kontext_fertig();
    }

    pub(crate) fn merke_erstes_token(&self) {
        self.messung.erstes_token();
    }

    pub(crate) fn merke_werkzeug(&self, name: String, dauer_ms: u64) {
        self.messung.werkzeug(name, dauer_ms);
    }

    pub(crate) fn merke_verbrauch(&self, cache_treffer: Option<u64>, thinking_tokens: Option<u64>) {
        self.messung.verbrauch(cache_treffer, thinking_tokens);
    }

    fn unterlaeufe_nehmen(&self) -> (u64, u64) {
        unterlaeufe_aus(&self.wach)
    }

    /// True while a live session is running or speech audio is active/queued.
    pub(crate) fn wiedergabe_aktiv(&self) -> bool {
        let live_laeuft = sperre(&self.ende)
            .as_ref()
            .is_some_and(|e| !e.load(Ordering::SeqCst));
        live_laeuft
            || spricht(&self.satz)
            || sperre(&self.wach).as_ref().is_some_and(|w| w.uebrig() > 0)
    }

    /// True while a silent keepalive output stream is currently open.
    pub(crate) fn ausgabe_offen(&self) -> bool {
        sperre(&self.wach).is_some()
    }

    #[cfg(test)]
    pub(crate) fn test_starte_sitzung(&self) -> Arc<AtomicBool> {
        beginne(self).expect("test live session should start")
    }

    #[cfg(test)]
    pub(crate) fn test_ist_aktiv(&self) -> bool {
        sperre(&self.ende)
            .as_ref()
            .is_some_and(|e| !e.load(Ordering::SeqCst))
    }
}

#[cfg(feature = "sprache")]
fn unterlaeufe_aus(wach: &Mutex<Option<Arc<dyn Ausgabe>>>) -> (u64, u64) {
    let w = sperre(wach).clone();
    match w {
        Some(w) => {
            let u = w.unterlaeufe();
            w.unterlaeufe_zuruecksetzen();
            u
        }
        None => (0, 0),
    }
}

#[cfg(not(feature = "sprache"))]
#[derive(Default)]
pub struct LiveState(());

#[cfg(not(feature = "sprache"))]
impl LiveState {
    pub(crate) fn merke_anfrage(&self, _weg: &str, _vorige_abgebrochen: bool) {}
    pub(crate) fn merke_kontext(&self) {}
    pub(crate) fn merke_erstes_token(&self) {}
    pub(crate) fn merke_werkzeug(&self, _name: String, _dauer_ms: u64) {}
    pub(crate) fn merke_verbrauch(
        &self,
        _cache_treffer: Option<u64>,
        _thinking_tokens: Option<u64>,
    ) {
    }
}

/// Holds one silent output stream open for the rest of the run, so the sound server never
/// suspends the speakers between two answers: waking a suspended HDMI sink (the user's monitor)
/// mutes the first word while the screen locks onto the audio again. Adds no delay; a device that
/// does not open is tried again next time.
// shortcut: in-app output selection resets `wach` immediately, while external system default
// switches rely on `ausgabe-waechter`; reopen proactively if the first word goes missing.
#[cfg(feature = "sprache")]
pub(super) fn oeffne_wach() -> Result<Arc<dyn Ausgabe>, String> {
    Wiedergabe::oeffne().map(|w| Arc::new(w) as Arc<dyn Ausgabe>)
}

#[cfg(feature = "sprache")]
fn halte_wach<T>(wach: &Mutex<Option<T>>, oeffne: impl FnOnce() -> Result<T, String>) {
    let mut w = sperre(wach);
    if w.is_none() {
        *w = oeffne().ok();
    }
}

#[cfg(feature = "sprache")]
fn verwerfe_wach<T>(wach: &Mutex<Option<T>>) {
    // Drop outside the lock so closing the cpal device handle never blocks callers.
    let alt = sperre(wach).take();
    drop(alt);
}

/// Drops the cached output stream so the next sentence opens the newly selected output device.
#[cfg(feature = "sprache")]
pub(crate) fn ausgabe_zuruecksetzen(state: &LiveState) {
    verwerfe_wach(&state.wach);
}

/// No audio at all for this long ends the live mode: the device is gone (USB pulled).
#[cfg(all(feature = "sprache", not(test)))]
const STUMM_NACH: Duration = Duration::from_secs(5);
#[cfg(all(feature = "sprache", test))]
const STUMM_NACH: Duration = Duration::from_millis(300);

/// Listens until `ende` is set or the ear says "aus". Talking into the voice stops it before
/// [`Meldung::Beginnt`] goes out. An error of the recognition or a microphone that delivers
/// nothing ends the live mode with its sentence.
#[cfg(feature = "sprache")]
pub fn hoere(
    mut aufnahme: Box<dyn Aufnahme>,
    mut ohr: Ohr,
    erkenner: &mut dyn Erkenner,
    ende: &AtomicBool,
    satz: &Satz,
    melde: &mut dyn FnMut(Meldung),
) {
    let mut stumm_seit: Option<std::time::Instant> = None;
    while !ende.load(Ordering::SeqCst) {
        let a = aufnahme.nimm();
        if a.mono.is_empty() {
            // A working microphone delivers silence too; nothing at all means it is gone.
            if stumm_seit
                .get_or_insert_with(std::time::Instant::now)
                .elapsed()
                >= STUMM_NACH
            {
                melde(Meldung::Fehler {
                    text: MIKROFON_WEG.into(),
                });
                ende.store(true, Ordering::SeqCst);
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
            continue;
        }
        stumm_seit = None;
        // shortcut: each piece is brought to 16 kHz on its own (a sample lost at the border at
        // 44.1 kHz); keep the raw turn and convert it once if recognition suffers.
        let pcm = audio::auf_16k(&a.mono, a.rate);
        let tutor_spricht = spricht(satz);
        let tutor_text = gesprochener_text(satz);
        let gehoert = ohr.hoere_mit_echo(&pcm, tutor_spricht, &tutor_text, erkenner);
        // A batch recognition can return after the live session has been stopped.
        if ende.load(Ordering::SeqCst) {
            break;
        }
        match gehoert {
            Ok(meldungen) => {
                for m in meldungen {
                    let aus = m == Meldung::Aus;
                    if let Meldung::Beginnt {
                        ausloeser,
                        text,
                        pegel_db,
                    } = &m
                    {
                        eprintln!(
                            "{}",
                            abbruch_protokoll_zeile(ausloeser, tutor_spricht, *pegel_db, text)
                        );
                        verstumme(satz);
                    }
                    melde(m);
                    if aus {
                        ende.store(true, Ordering::SeqCst);
                    }
                }
            }
            Err(e) => {
                melde(Meldung::Fehler {
                    text: e.to_string(),
                });
                ende.store(true, Ordering::SeqCst);
            }
        }
    }
}

/// Takes the slot of the one live mode, or says that it is on.
#[cfg(feature = "sprache")]
fn beginne(state: &LiveState) -> Result<Arc<AtomicBool>, String> {
    let mut ende = sperre(&state.ende);
    if ende.as_ref().is_some_and(|e| !e.load(Ordering::SeqCst)) {
        return Err(LAEUFT_SCHON.to_string());
    }
    let neu = Arc::new(AtomicBool::new(false));
    *ende = Some(Arc::clone(&neu));
    Ok(neu)
}

#[cfg(feature = "sprache")]
type ScribePaar = (Box<dyn ScribeSchreiber>, Box<dyn ScribeLeser>);

#[cfg(feature = "sprache")]
fn melde_beginn(
    ohr: &mut Ohr,
    satz: &Satz,
    ausloeser: &str,
    text: &str,
    melde: &mut dyn FnMut(Meldung),
) {
    if ohr.bestaetige(text) {
        let m = ohr.melde_beginnt(ausloeser, text);
        if let Meldung::Beginnt {
            ausloeser,
            text,
            pegel_db,
        } = &m
        {
            eprintln!(
                "{}",
                abbruch_protokoll_zeile(ausloeser, spricht(satz), *pegel_db, text)
            );
        }
        verstumme(satz);
        melde(m);
    }
}

#[cfg(feature = "sprache")]
fn melde_teil(
    ohr: &mut Ohr,
    satz: &Satz,
    ausloeser: &str,
    text: String,
    melde: &mut dyn FnMut(Meldung),
) {
    melde_beginn(ohr, satz, ausloeser, &text, melde);
    if ohr.bestaetigt() {
        melde(Meldung::Teil { text });
    }
}

#[cfg(feature = "sprache")]
async fn warte_scribe_fertig(
    leser: &mut dyn ScribeLeser,
    praefix: &str,
    letztes_teil: &mut String,
    ohr: &mut Ohr,
    satz: &Satz,
    melde: &mut (dyn FnMut(Meldung) + Send),
) -> Result<String, HttpFehler> {
    let mut frist = wecker(SCRIBE_COMMIT_FRIST);
    loop {
        tokio::select! {
            _ = &mut frist => return Ok(std::mem::take(letztes_teil)),
            g = leser.naechstes() => match g? {
                Some(Gehoert::Teil(t)) => {
                    *letztes_teil = t;
                    melde_teil(ohr, satz, "scribe_teil", verbinde_text(praefix, letztes_teil), melde);
                }
                Some(Gehoert::Fertig { text, .. }) => {
                    letztes_teil.clear();
                    return Ok(text);
                }
                None => return Ok(std::mem::take(letztes_teil)),
            }
        }
    }
}

/// Switches an active live session from Scribe to local recognition, loading the local model on a
/// blocking worker so Tokio workers stay free for TTS and stop commands.
#[cfg(feature = "sprache")]
async fn schalte_auf_lokal<L>(
    grund: &str,
    vault: &Vault,
    offen: &mut Option<ScribePaar>,
    lokal: &mut Option<Box<dyn Erkenner + Send>>,
    lade_lokal: &mut Option<L>,
    ende: &AtomicBool,
    melde: &mut (dyn FnMut(Meldung) + Send),
) -> bool
where
    L: FnOnce() -> Result<Box<dyn Erkenner + Send>, String> + Send + 'static,
{
    if let Some((mut s, _)) = offen.take() {
        let _ = s.buche(vault);
    }
    melde(Meldung::Hinweis {
        text: scribe_hinweis(grund),
    });
    if lokal.is_some() {
        return true;
    }
    let Some(lade) = lade_lokal.take() else {
        ende.store(true, Ordering::SeqCst);
        return false;
    };
    let geladen = tauri::async_runtime::spawn_blocking(lade)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match geladen {
        Ok(e) => {
            *lokal = Some(e);
            true
        }
        Err(e) => {
            melde(Meldung::Fehler { text: e });
            ende.store(true, Ordering::SeqCst);
            false
        }
    }
}

#[cfg(feature = "sprache")]
async fn erkenne_lokal(
    lokal: &mut Option<Box<dyn Erkenner + Send>>,
    pcm: &[f32],
) -> Result<String, String> {
    let Some(mut erkenner) = lokal.take() else {
        return Err("Das lokale Sprachmodell ist nicht geladen.".into());
    };
    let pcm = pcm.to_vec();
    let (erkenner, text) = tauri::async_runtime::spawn_blocking(move || {
        let text = aufschreiben(erkenner.as_mut(), &pcm, &mut |_, _| {});
        (erkenner, text)
    })
    .await
    .map_err(|e| e.to_string())?;
    *lokal = Some(erkenner);
    text.map_err(|e| e.to_string())
}

#[cfg(feature = "sprache")]
type MessKontext = (Arc<LiveMessung>, PathBuf, Option<Arc<dyn Ausgabe>>);

#[cfg(feature = "sprache")]
fn melde_mit_messung(
    m: Meldung,
    messung: &Option<MessKontext>,
    lokal_start: bool,
    kanal: &Channel<Meldung>,
    app: &tauri::AppHandle,
) {
    if matches!(m, Meldung::Gehoert { .. }) {
        let app_klon = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Ok(client) = elevenlabs(&app_klon).await {
                let _ = client.vorwaermen("de").await;
            }
        });
    }
    if let Some((mess, pfad, wach)) = messung {
        let u = || match wach {
            Some(w) => {
                let x = w.unterlaeufe();
                w.unterlaeufe_zuruecksetzen();
                x
            }
            None => (0, 0),
        };
        match &m {
            Meldung::Beginnt { .. } => mess.abbruch("unterbrechen"),
            Meldung::Gehoert { .. } => {
                if lokal_start {
                    mess.sprachende(pfad.clone(), u());
                }
                mess.erkennung_fertig();
            }
            Meldung::Aus | Meldung::Fehler { .. } => mess.abschliessen(u()),
            _ => {}
        }
    }
    let _ = kanal.send(m);
}

/// Live mode via ElevenLabs Scribe: local VAD + rules (`Ohr`), audio is sent to Scribe only while
/// speaking so partial transcripts stream live, costs are booked per turn, and any error or limit
/// falls back seamlessly to local recognition with a German notice.
/// The app itself calls `hoere_scribe_mit` (with the latency measurement, LV1); this wrapper
/// without measurement is only left for the tests.
#[cfg(all(feature = "sprache", test))]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn hoere_scribe<F, L>(
    aufnahme: Box<dyn Aufnahme>,
    regeln: Regeln,
    erkennung: Erkennung,
    ende: Arc<AtomicBool>,
    satz: Satz,
    vault: Vault,
    offen: Option<ScribePaar>,
    oeffne_scribe: F,
    lade_lokal: L,
    melde: Box<dyn FnMut(Meldung) + Send>,
) where
    F: FnMut() -> ScribeFuture<'static, Result<ScribePaar, HttpFehler>> + Send,
    L: FnOnce() -> Result<Box<dyn Erkenner + Send>, String> + Send + 'static,
{
    hoere_scribe_mit(
        aufnahme,
        regeln,
        erkennung,
        None,
        ende,
        satz,
        vault,
        offen,
        oeffne_scribe,
        lade_lokal,
        melde,
        None,
    )
    .await;
}

#[cfg(feature = "sprache")]
#[allow(clippy::too_many_arguments)]
async fn hoere_scribe_mit<F, L>(
    mut aufnahme: Box<dyn Aufnahme>,
    regeln: Regeln,
    erkennung: Erkennung,
    turn_pruefer: Option<lern_sprache::endpunkt::TurnPruefer>,
    ende: Arc<AtomicBool>,
    satz: Satz,
    vault: Vault,
    mut offen: Option<ScribePaar>,
    mut oeffne_scribe: F,
    lade_lokal: L,
    mut melde: Box<dyn FnMut(Meldung) + Send>,
    messung: Option<MessKontext>,
) where
    F: FnMut() -> ScribeFuture<'static, Result<ScribePaar, HttpFehler>> + Send,
    L: FnOnce() -> Result<Box<dyn Erkenner + Send>, String> + Send + 'static,
{
    let (audio_tx, mut audio_rx) = tokio::sync::mpsc::channel::<Vec<f32>>(LIVE_AUDIO_KAPAZITAET);
    let mikro_weg = Arc::new(AtomicBool::new(false));
    let mikro_weg_faden = Arc::clone(&mikro_weg);
    let ende_mikro = Arc::clone(&ende);
    if let Err(e) = std::thread::Builder::new()
        .name("live-scribe-mikro".into())
        .spawn(move || {
            let mut stumm_seit: Option<std::time::Instant> = None;
            while !ende_mikro.load(Ordering::SeqCst) {
                let a = aufnahme.nimm();
                if a.mono.is_empty() {
                    if stumm_seit
                        .get_or_insert_with(std::time::Instant::now)
                        .elapsed()
                        >= STUMM_NACH
                    {
                        mikro_weg_faden.store(true, Ordering::SeqCst);
                        ende_mikro.store(true, Ordering::SeqCst);
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                    continue;
                }
                stumm_seit = None;
                if !sende_live_audio(&audio_tx, audio::auf_16k(&a.mono, a.rate)) {
                    break;
                }
            }
        })
    {
        if let Some((mut schreiber, _)) = offen.take() {
            let _ = schreiber.buche(&vault);
            let _ = schreiber.schliesse().await;
        }
        melde(Meldung::Fehler {
            text: format!("Die Mikrofon-Überwachung ließ sich nicht starten: {e}"),
        });
        ende.store(true, Ordering::SeqCst);
        return;
    }

    let mut ohr = Ohr::neu(regeln, erkennung);
    if let Some(pruefer) = turn_pruefer {
        ohr = ohr.mit_turn_pruefer(pruefer);
    }
    let mut praefix = String::new();
    let mut letztes_teil = String::new();
    let mut lokal: Option<Box<dyn Erkenner + Send>> = None;
    let mut lade_lokal = Some(lade_lokal);

    'hoeren: loop {
        let eingang = if let Some((_, ref mut leser)) = offen {
            // Biased: what the server says comes first, so a closed idle session is dropped
            // before the next piece of audio opens a turn.
            tokio::select! {
                biased;
                g = leser.naechstes() => {
                    match g {
                        Ok(Some(Gehoert::Teil(t))) if ohr.redet() => {
                            letztes_teil = t;
                            melde_teil(
                                &mut ohr,
                                &satz,
                                "scribe_teil",
                                verbinde_text(&praefix, &letztes_teil),
                                melde.as_mut(),
                            );
                        }
                        Ok(Some(Gehoert::Fertig { text, .. })) if ohr.redet() => {
                            haenge_text_an(&mut praefix, &text);
                            letztes_teil.clear();
                            melde_teil(&mut ohr, &satz, "scribe", praefix.clone(), melde.as_mut());
                        }
                        Ok(Some(_)) => {}
                        Ok(None) => {
                            if ohr.redet() {
                                if !schalte_auf_lokal(
                                    "Verbindung unerwartet beendet",
                                    &vault,
                                    &mut offen,
                                    &mut lokal,
                                    &mut lade_lokal,
                                    &ende,
                                    melde.as_mut(),
                                )
                                .await
                                {
                                    break;
                                }
                            } else {
                                offen = None;
                            }
                        }
                        // Scribe closes a session after 15 s without audio, which is what the
                        // session opened at the start is after the tutor's first long sentence.
                        // Between turns that is no failure: the next turn opens a new one. Falling
                        // back here made the whole live mode listen with the small local model
                        // from then on.
                        Err(_) if !ohr.redet() => offen = None,
                        Err(e) => {
                            if !schalte_auf_lokal(
                                &e.to_string(),
                                &vault,
                                &mut offen,
                                &mut lokal,
                                &mut lade_lokal,
                                &ende,
                                melde.as_mut(),
                            )
                            .await
                            {
                                break;
                            }
                        }
                    }
                    None
                },
                c = audio_rx.recv() => Some(c),
            }
        } else {
            Some(audio_rx.recv().await)
        };

        let Some(chunk_opt) = eingang else {
            continue;
        };
        let Some(pcm) = chunk_opt else {
            if mikro_weg.load(Ordering::SeqCst) {
                melde(Meldung::Fehler {
                    text: MIKROFON_WEG.into(),
                });
                ende.store(true, Ordering::SeqCst);
            }
            break;
        };

        let tutor_spricht = spricht(&satz);
        if tutor_spricht {
            ohr.setze_tutor_text(&gesprochener_text(&satz));
        }
        if crate::tutor_lektion::vorbereitung_laeuft() {
            ohr.wach();
        }
        let mut neu_fuer_scribe: Vec<f32> = Vec::new();

        for r in ohr.nimm_rahmen(&pcm) {
            match ohr.schritt(&r, tutor_spricht) {
                OhrSchritt::Kandidat => {
                    praefix.clear();
                    letztes_teil.clear();
                    if lokal.is_none() {
                        if offen.is_none() {
                            match oeffne_scribe().await {
                                Ok(paar) => offen = Some(paar),
                                Err(e) => {
                                    if !schalte_auf_lokal(
                                        &e.to_string(),
                                        &vault,
                                        &mut offen,
                                        &mut lokal,
                                        &mut lade_lokal,
                                        &ende,
                                        melde.as_mut(),
                                    )
                                    .await
                                    {
                                        break 'hoeren;
                                    }
                                }
                            }
                        }
                        if let Some((ref mut schreiber, _)) = offen {
                            if let Err(e) = schreiber.sende(ohr.rede(), false).await {
                                if !schalte_auf_lokal(
                                    &e.to_string(),
                                    &vault,
                                    &mut offen,
                                    &mut lokal,
                                    &mut lade_lokal,
                                    &ende,
                                    melde.as_mut(),
                                )
                                .await
                                {
                                    break 'hoeren;
                                }
                            }
                        }
                    }
                }
                OhrSchritt::Rede => {
                    if offen.is_some() {
                        neu_fuer_scribe.extend_from_slice(&r);
                    } else if let Some(pcm) = ohr.wortprobe(tutor_spricht && lokal.is_some()) {
                        match erkenne_lokal(&mut lokal, pcm).await {
                            Ok(text) => {
                                melde_beginn(&mut ohr, &satz, "lokal_probe", &text, melde.as_mut())
                            }
                            Err(text) => {
                                melde(Meldung::Fehler { text });
                                ende.store(true, Ordering::SeqCst);
                                break 'hoeren;
                            }
                        }
                    }
                }
                OhrSchritt::Pruefe => {
                    if let Some((mess, pfad, wach)) = &messung {
                        let u = match wach {
                            Some(w) => {
                                let x = w.unterlaeufe();
                                w.unterlaeufe_zuruecksetzen();
                                x
                            }
                            None => (0, 0),
                        };
                        mess.sprachende(pfad.clone(), u);
                    }
                    if !neu_fuer_scribe.is_empty() {
                        if let Some((ref mut schreiber, _)) = offen {
                            if let Err(e) = schreiber.sende(&neu_fuer_scribe, false).await {
                                if !schalte_auf_lokal(
                                    &e.to_string(),
                                    &vault,
                                    &mut offen,
                                    &mut lokal,
                                    &mut lade_lokal,
                                    &ende,
                                    melde.as_mut(),
                                )
                                .await
                                {
                                    break 'hoeren;
                                }
                            }
                        }
                        neu_fuer_scribe.clear();
                    }

                    let mut text_opt: Option<String> = None;
                    let mut grenze_erreicht = false;

                    if let Some((ref mut schreiber, ref mut leser)) = offen {
                        let commit = match schreiber.sende(&[], true).await {
                            Ok(()) => {
                                warte_scribe_fertig(
                                    leser.as_mut(),
                                    &praefix,
                                    &mut letztes_teil,
                                    &mut ohr,
                                    &satz,
                                    melde.as_mut(),
                                )
                                .await
                            }
                            Err(e) => Err(e),
                        };
                        match commit {
                            Ok(teil) => {
                                if let Err(TutorFehler::Ki(KiFehler::StimmeGrenze { .. })) =
                                    schreiber.buche(&vault)
                                {
                                    grenze_erreicht = true;
                                }
                                text_opt = Some(verbinde_text(&praefix, &teil));
                            }
                            Err(e) => {
                                if !schalte_auf_lokal(
                                    &e.to_string(),
                                    &vault,
                                    &mut offen,
                                    &mut lokal,
                                    &mut lade_lokal,
                                    &ende,
                                    melde.as_mut(),
                                )
                                .await
                                {
                                    break 'hoeren;
                                }
                            }
                        }
                    }

                    let (text, ausloeser) = match text_opt {
                        Some(t) => (t, "scribe"),
                        None => {
                            if lokal.is_none() {
                                break 'hoeren;
                            }
                            match erkenne_lokal(&mut lokal, ohr.rede()).await {
                                Ok(t) => (t, "lokal"),
                                Err(text) => {
                                    melde(Meldung::Fehler { text });
                                    ende.store(true, Ordering::SeqCst);
                                    break 'hoeren;
                                }
                            }
                        }
                    };

                    melde_beginn(&mut ohr, &satz, ausloeser, &text, melde.as_mut());
                    let meldung = ohr.gehoert(text.clone());
                    if !ohr.redet() {
                        if let Some(m) = meldung {
                            melde(m);
                        }
                        praefix.clear();
                        letztes_teil.clear();
                        if let Some((schreiber, _)) = offen.take() {
                            let _ = schreiber.schliesse().await;
                        }
                    } else {
                        // A thinking word like "weil": keep what was heard so far as prefix.
                        praefix = text;
                        letztes_teil.clear();
                    }

                    if grenze_erreicht
                        && !schalte_auf_lokal(
                            "Monatsgrenze erreicht",
                            &vault,
                            &mut offen,
                            &mut lokal,
                            &mut lade_lokal,
                            &ende,
                            melde.as_mut(),
                        )
                        .await
                    {
                        break 'hoeren;
                    }
                }
                OhrSchritt::Aus => {
                    melde(Meldung::Aus);
                    ende.store(true, Ordering::SeqCst);
                    break 'hoeren;
                }
                OhrSchritt::Still => {}
            }
        }

        if !ende.load(Ordering::SeqCst) && !neu_fuer_scribe.is_empty() {
            if let Some((ref mut schreiber, _)) = offen {
                if let Err(e) = schreiber.sende(&neu_fuer_scribe, false).await {
                    if !schalte_auf_lokal(
                        &e.to_string(),
                        &vault,
                        &mut offen,
                        &mut lokal,
                        &mut lade_lokal,
                        &ende,
                        melde.as_mut(),
                    )
                    .await
                    {
                        break;
                    }
                }
            }
        }
    }

    if let Some((mut schreiber, _)) = offen.take() {
        let _ = schreiber.buche(&vault);
        let _ = schreiber.schliesse().await;
    }
}

#[cfg(feature = "sprache")]
fn endpunkt_holen_wenn_fehlt(basis: std::path::PathBuf, laedt: Arc<AtomicBool>) {
    if lern_sprache::modell::endpunkt_vorhanden(&basis) || laedt.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        struct Waechter(Arc<AtomicBool>);
        impl Drop for Waechter {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _waechter = Waechter(laedt);
        let ordner = basis.join(lern_sprache::modell::NAME_ENDPUNKT);
        let abbruch = AtomicBool::new(false);
        let _ = crate::sprache::modell_holen(
            &ordner,
            &lern_sprache::modell::DATEIEN_ENDPUNKT,
            &abbruch,
            |_| {},
            |url, ziel| {
                let abbruch = &abbruch;
                async move { lern_ki_http::lade_datei(&url, &ziel, abbruch, |_| {}).await }
            },
        )
        .await;
    });
}

/// Spawns the local live-listening loop with the 16 MB stack used by Tokio workers so Windows'
/// 1–2 MB default thread stack cannot overflow natively during speech/VAD inference (#2627).
#[cfg(feature = "sprache")]
fn starte_hoere_faden<T: Send + 'static>(
    arbeit: impl FnOnce() -> T + Send + 'static,
) -> std::io::Result<std::thread::JoinHandle<T>> {
    std::thread::Builder::new()
        .name("live-hoere".into())
        .stack_size(crate::TOKIO_STACK_BYTES)
        .spawn(arbeit)
}

#[cfg(feature = "sprache")]
#[allow(clippy::too_many_arguments)]
async fn starte_lokal(
    app: tauri::AppHandle,
    variante: lern_sprache::modell::ModellVariante,
    ordner: std::path::PathBuf,
    sprache: &SpracheState,
    satz: Satz,
    ende: Arc<AtomicBool>,
    regeln: Regeln,
    messung: Option<MessKontext>,
    kanal: Channel<Meldung>,
) -> Result<(), String> {
    let endpunkt_ordner = ordner
        .parent()
        .map(|b| b.join(lern_sprache::modell::NAME_ENDPUNKT));
    let geladen = tauri::async_runtime::spawn_blocking(move || {
        let erkenner = lern_sprache::laden(variante, &ordner).map_err(|e| e.to_string())?;
        let endpunkt = endpunkt_ordner
            .as_deref()
            .map(lern_sprache::endpunkt::laden_oder_rueckfall)
            .unwrap_or_else(|| (live::earshot(), None));
        Ok((erkenner, endpunkt))
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    let gestartet = geladen.and_then(|(e, ep)| Ok((e, ep, sprache.mikrofon.starte()?)));
    let (mut erkenner, (vad, turn_pruefer), aufnahme) = match gestartet {
        Ok(x) => x,
        Err(e) => {
            ende.store(true, Ordering::SeqCst);
            return Err(e);
        }
    };
    let mut ohr = Ohr::neu(regeln, vad);
    if let Some(pruefer) = turn_pruefer {
        ohr = ohr.mit_turn_pruefer(pruefer);
    }
    let ende_faden = Arc::clone(&ende);
    starte_hoere_faden(move || {
        hoere(
            aufnahme,
            ohr,
            erkenner.as_mut(),
            &ende_faden,
            &satz,
            &mut |m| {
                melde_mit_messung(m, &messung, true, &kanal, &app);
            },
        );
    })
    .map_err(|e| {
        ende.store(true, Ordering::SeqCst);
        format!("Der Live-Modus ließ sich nicht starten: {e}")
    })?;
    Ok(())
}

/// Switches the live mode on; its messages go to `kanal` until it is off. With `HoerenWeg::Lokal`
/// the local model writes his words down; with `HoerenWeg::ElevenLabs` Scribe streams them live
/// and falls back to the local model on missing key, limit or error.
#[cfg(feature = "sprache")]
fn pruefe_live_nicht_stumm(app_state: &AppState) -> Result<(), String> {
    if let Ok(vault) = crate::aktueller_vault(app_state) {
        crate::pruefung::pruefe_tutor_nicht_stumm(&vault)?;
    }
    Ok(())
}

#[cfg(feature = "sprache")]
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn live_start(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    sprache: State<'_, SpracheState>,
    state: State<'_, LiveState>,
    regeln: Option<Regeln>,
    weg: Option<HoerenWeg>,
    fachwoerter: Option<bool>,
    kanal: Channel<Meldung>,
) -> Result<(), String> {
    let gewaehlt = weg.unwrap_or_default();
    crate::sprache::pruefe_hoeren_weg(gewaehlt)?;
    pruefe_live_nicht_stumm(&app_state)?;
    // Subject words cost extra at Scribe: only with his switch (0.8.14, ST1).
    let mit_woertern = fachwoerter.unwrap_or(false);
    let basis = crate::sprache::sprache_basis(&app)?;
    endpunkt_holen_wenn_fehlt(basis.clone(), Arc::clone(&state.endpunkt_laedt));
    let endpunkt_ordner = basis.join(lern_sprache::modell::NAME_ENDPUNKT);
    let (variante, ordner) = crate::sprache::aktives_modell(&app)?;
    let regeln = regeln.unwrap_or_default();
    halte_wach(&state.wach, oeffne_wach);
    let messung: Option<MessKontext> = crate::sicherung::daten_ordner(&app).ok().map(|d| {
        (
            Arc::clone(&state.messung),
            d.join(lern_core::live_log::DATEINAME),
            sperre(&state.wach).clone(),
        )
    });

    if gewaehlt == HoerenWeg::ElevenLabs {
        let ende = beginne(&state)?;
        let bereit = match vorbereite_scribe(&app, &app_state).await {
            Ok((client, vault)) => match client
                .scribe_mit(&crate::sprache::fachwoerter(&vault, mit_woertern))
                .await
            {
                Ok((s, e)) => Ok((
                    client,
                    vault,
                    (
                        Box::new(s) as Box<dyn ScribeSchreiber>,
                        Box::new(e) as Box<dyn ScribeLeser>,
                    ),
                )),
                Err(e) => Err(e.to_string()),
            },
            Err(e) => Err(e),
        };
        match bereit {
            Ok((client, vault, erste)) => {
                let aufnahme = match sprache.mikrofon.starte() {
                    Ok(a) => a,
                    Err(e) => {
                        ende.store(true, Ordering::SeqCst);
                        return Err(e);
                    }
                };
                let satz = Arc::clone(&state.satz);
                let lade_lokal = move || {
                    if !variante.vorhanden(&ordner) {
                        return Err(LIVE_OHNE_MODELL.to_string());
                    }
                    lern_sprache::laden(variante, &ordner).map_err(|e| e.to_string())
                };
                let (vad, turn_pruefer) = tauri::async_runtime::spawn_blocking(move || {
                    lern_sprache::endpunkt::laden_oder_rueckfall(&endpunkt_ordner)
                })
                .await
                .unwrap_or_else(|_| (live::earshot(), None));
                let waerme_app = app.clone();
                tauri::async_runtime::spawn(async move {
                    // A new session after a cut-off hears the words of the lesson open then.
                    let woerter_vault = vault.clone();
                    let oeffne =
                        move || -> ScribeFuture<'static, Result<ScribePaar, HttpFehler>> {
                            let c = client.clone();
                            let woerter = crate::sprache::fachwoerter(&woerter_vault, mit_woertern);
                            Box::pin(async move {
                                c.scribe_mit(&woerter).await.map(|(s, e)| {
                                    (
                                        Box::new(s) as Box<dyn ScribeSchreiber>,
                                        Box::new(e) as Box<dyn ScribeLeser>,
                                    )
                                })
                            })
                        };
                    let messung_melde = messung.clone();
                    hoere_scribe_mit(
                        aufnahme,
                        regeln,
                        vad,
                        turn_pruefer,
                        ende,
                        satz,
                        vault,
                        Some(erste),
                        oeffne,
                        lade_lokal,
                        Box::new(move |m| {
                            melde_mit_messung(m, &messung_melde, false, &kanal, &waerme_app);
                        }),
                        messung,
                    )
                    .await;
                });
                return Ok(());
            }
            Err(grund) => {
                let hinweis = scribe_hinweis(&grund);
                let _ = kanal.send(Meldung::Hinweis {
                    text: hinweis.clone(),
                });
                if !variante.vorhanden(&ordner) {
                    ende.store(true, Ordering::SeqCst);
                    return Err(format!("{hinweis} {LIVE_OHNE_MODELL}"));
                }
                return starte_lokal(
                    app,
                    variante,
                    ordner,
                    &sprache,
                    Arc::clone(&state.satz),
                    ende,
                    regeln,
                    messung,
                    kanal,
                )
                .await;
            }
        }
    }

    if !variante.vorhanden(&ordner) {
        return Err(LIVE_OHNE_MODELL.to_string());
    }
    let ende = beginne(&state)?;
    starte_lokal(
        app,
        variante,
        ordner,
        &sprache,
        Arc::clone(&state.satz),
        ende,
        regeln,
        messung,
        kanal,
    )
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn live_start(
    _regeln: Option<serde_json::Value>,
    _weg: Option<HoerenWeg>,
    _kanal: Channel<serde_json::Value>,
) -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn gemini_live_start(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, LiveState>,
    regeln: Option<Regeln>,
    kanal: Channel<Meldung>,
    turn: Channel<gemini::LiveTurn>,
) -> Result<(), String> {
    pruefe_live_nicht_stumm(&app_state)?;
    gemini::start(app, state, regeln, kanal, turn).await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn gemini_live_start(
    _regeln: Option<serde_json::Value>,
    _kanal: Channel<serde_json::Value>,
    _turn: Channel<serde_json::Value>,
) -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn live_stopp(state: State<'_, LiveState>) -> Result<(), String> {
    stop_session(&state);
    Ok(())
}

#[cfg(feature = "sprache")]
pub(crate) fn stop_session(state: &LiveState) {
    if let Some(e) = sperre(&state.ende).take() {
        e.store(true, Ordering::SeqCst);
    }
    state.ende_wecker.notify_waiters();
    sperre(&state.vorlauf).clear();
    state.messung.abschliessen(state.unterlaeufe_nehmen());
    verstumme(&state.satz);
    if let Some(w) = sperre(&state.wach).clone() {
        w.still();
    }
}

/// Immediately silences active speech and live mode after an output device disconnect and drops
/// the cached stream so the next playback opens the current output device.
#[cfg(feature = "sprache")]
pub(crate) fn ausgabe_stumm(state: &LiveState) {
    stop_session(state);
    // Drop outside the lock so closing the stale cpal device handle never blocks callers.
    if let Some(w) = sperre(&state.wach).take() {
        w.still();
        drop(w);
    }
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn live_stopp() -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

#[cfg(feature = "sprache")]
fn schluessel_fingerabdruck(key: &str) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut out = [0u8; 32];
    out.copy_from_slice(&Sha256::digest(key.as_bytes()));
    out
}

#[cfg(feature = "sprache")]
fn elevenlabs_aus_cache(state: &LiveState, key: &str) -> Result<Arc<ElevenLabs>, String> {
    let abdruck = schluessel_fingerabdruck(key);
    if let Some((_, client)) = sperre(&state.elevenlabs_client)
        .as_ref()
        .filter(|(g, _)| *g == abdruck)
    {
        return Ok(Arc::clone(client));
    }
    let neu =
        Arc::new(ElevenLabs::neu(key, ElevenLabsKonfig::default()).map_err(|e| e.to_string())?);
    *sperre(&state.elevenlabs_client) = Some((abdruck, Arc::clone(&neu)));
    Ok(neu)
}

#[cfg(feature = "sprache")]
async fn elevenlabs_key(app: &tauri::AppHandle) -> Result<String, String> {
    let alle = crate::verbindungen::lade_aus(&crate::sicherung::daten_ordner(app)?)?;
    let v = alle
        .verbindungen
        .into_iter()
        .find(|v| v.art == ART_ELEVENLABS)
        .ok_or(OHNE_STIMME)?;
    crate::verbindungen::key(&v, false)
        .await?
        .ok_or_else(|| "Für die Stimme liegt kein Schlüssel im Schlüsselbund.".to_string())
}

#[cfg(feature = "sprache")]
async fn elevenlabs_arc(
    app: &tauri::AppHandle,
    state: &LiveState,
) -> Result<Arc<ElevenLabs>, String> {
    let key = elevenlabs_key(app).await?;
    elevenlabs_aus_cache(state, &key)
}

#[cfg(feature = "sprache")]
pub(crate) async fn elevenlabs(app: &tauri::AppHandle) -> Result<ElevenLabs, String> {
    let key = elevenlabs_key(app).await?;
    if let Some(state) = tauri::Manager::try_state::<LiveState>(app) {
        return elevenlabs_aus_cache(&state, &key).map(|c| (*c).clone());
    }
    ElevenLabs::neu(&key, ElevenLabsKonfig::default()).map_err(|e| e.to_string())
}

#[cfg(feature = "sprache")]
fn vorwaermen_hintergrund(client: Arc<ElevenLabs>, code: &'static str) {
    tauri::async_runtime::spawn(async move {
        let _ = client.vorwaermen(code).await;
    });
}

/// Speaks one sentence and returns once it is heard to its end, or cut off (`stimme_still`, a
/// new sentence, or the user talking into it). `sprache` (ISO 639-1) picks the voice; German
/// without it. Costs go to `ausgaben/` behind the limit of ElevenLabs. `seit_ms`: how long ago his
/// sentence ended in the live mode; the time to the first sound then goes to the log (LF1).
#[cfg(feature = "sprache")]
#[tauri::command]
// A Tauri command takes its parameters one by one from the call.
#[allow(clippy::too_many_arguments)]
pub async fn stimme_sprich(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, LiveState>,
    satz: String,
    sprache: Option<String>,
    seit_ms: Option<u64>,
    ist_quittung: Option<bool>,
    stimmen: Option<KetteStimmen>,
) -> Result<(), String> {
    let roh_nicht_leer = !satz.trim().is_empty();
    let satz = lern_core::bretter::block::sprechtext(&satz);
    if satz.is_empty() {
        if roh_nicht_leer {
            state.messung.gefiltert_leer();
        }
        return Ok(());
    }
    let quittung = ist_quittung.unwrap_or(false);
    state.messung.stimme_start(quittung);
    let (wahl, code) = stimme_und_code(sprache.as_deref(), stimmen.as_ref());
    let name = schluessel(&wahl);
    let beginn = std::time::Instant::now();
    let gemessen = seit_ms.map(|ms| (ms, satz.clone()));
    let messung = Arc::clone(&state.messung);
    // Into the app log, so a release build (no console) can send it.
    let log_vault = crate::aktueller_vault(&app_state).ok();
    let ton_app = app.clone();
    let erster_ton = move |verzug_ms: u64| {
        messung.ton_hoerbar(quittung);
        let _ = ton_app.emit(STIMME_TON_EREIGNIS, verzug_ms);
        if let (Some((ms, satz)), Some(v)) = (gemessen, &log_vault) {
            lern_core::applog::schreibe(v, "Live", &erster_ton_zeile(ms, beginn.elapsed(), &satz));
        }
    };
    halte_wach(&state.wach, oeffne_wach);
    // One stream for all sentences, so the next one queues right behind the end of this one.
    let wach = sperre(&state.wach).clone();
    let ausgabe_fuer_warten = wach.clone();
    let oeffne = || match wach {
        Some(w) => Ok(w),
        None => oeffne_wach(),
    };
    let mut gemacht = sperre(&state.vorrat)
        .get(&(name.clone(), satz.clone()))
        .cloned();
    let mut warte_guard: Option<SatzSlotGuard<'_>> = None;
    if gemacht.is_none() {
        let eintrag = sperre(&state.vorlauf).remove(&(name.clone(), satz.clone()));
        match eintrag {
            Some(VorlaufEintrag::Fertig(pcm)) => gemacht = Some(pcm),
            Some(VorlaufEintrag::Laeuft { rx, .. }) => {
                match warte_vorlauf(&state.satz, ausgabe_fuer_warten, rx).await {
                    VorlaufWarten::Fertig { pcm, guard } => {
                        gemacht = Some(pcm);
                        warte_guard = Some(guard);
                    }
                    VorlaufWarten::Fehlgeschlagen { guard } => {
                        warte_guard = Some(guard);
                    }
                    VorlaufWarten::Abgebrochen => return Ok(()),
                }
            }
            None => {}
        }
    }
    let erwartet = warte_guard.as_ref().map(|g| Arc::clone(&g.abbruch));
    if let Some(pcm) = gemacht {
        let ergebnis = sprich_mit_ton_erwartet(
            &state.satz,
            satz.clone(),
            oeffne,
            move |mut ton, rate| async move {
                let mut umr = PcmUmrechner::neu(STIMME_RATE, rate);
                ton(&umr.verarbeite(&pcm));
                let rest = umr.beende();
                if !rest.is_empty() {
                    ton(&rest);
                }
                Ok(())
            },
            erster_ton,
            erwartet.as_ref(),
        )
        .await;
        if ergebnis.is_ok() {
            let client = sperre(&state.elevenlabs_client)
                .as_ref()
                .map(|(_, c)| Arc::clone(c));
            if let Some(client) = client {
                vorwaermen_hintergrund(client, code);
            }
        }
        return ergebnis;
    }
    if erwartet.as_ref().is_some_and(|e| e.gesetzt()) {
        return Ok(());
    }
    let vault = crate::aktueller_vault(&app_state)?;
    let client = elevenlabs_arc(&app, &state).await?;
    let stimme = stimme_fertig(&client, &state, &wahl).await?;
    let client_warm = Arc::clone(&client);
    let ergebnis = sprich_mit_ton_erwartet(
        &state.satz,
        satz.clone(),
        oeffne,
        move |mut ton, rate| async move {
            let mut umr = PcmUmrechner::neu(STIMME_RATE, rate);
            let mut bytes = |b: &[u8]| {
                let s = umr.verarbeite(b);
                if !s.is_empty() {
                    ton(&s);
                }
            };
            client
                .sprich_bezahlt(&vault, &satz, &stimme, code, &mut bytes)
                .await
                .map_err(|e| e.to_string())?;
            let rest = umr.beende();
            if !rest.is_empty() {
                ton(&rest);
            }
            Ok(())
        },
        erster_ton,
        erwartet.as_ref(),
    )
    .await;
    if ergebnis.is_ok() {
        vorwaermen_hintergrund(client_warm, code);
    }
    ergebnis
}

/// Pre-synthesizes one upcoming sentence while the previous sentence plays (0.8.14, LV1), so
/// `stimme_sprich` can queue it with zero network delay. Deduplicated against in-flight calls.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn stimme_vorladen(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, LiveState>,
    satz: String,
    sprache: Option<String>,
    stimmen: Option<KetteStimmen>,
) -> Result<(), String> {
    let satz = lern_core::bretter::block::sprechtext(&satz);
    if satz.is_empty() {
        return Ok(());
    }
    let (wahl, code) = stimme_und_code(sprache.as_deref(), stimmen.as_ref());
    let name = schluessel(&wahl);
    let schluessel = (name.clone(), satz.clone());
    if sperre(&state.vorrat).contains_key(&schluessel) {
        return Ok(());
    }
    let (lauf_id, tx) = {
        let mut v = sperre(&state.vorlauf);
        if v.contains_key(&schluessel) {
            return Ok(());
        }
        // Full store: skip this pre-synthesis. Dropping running entries would make
        // `stimme_sprich` synthesize (and pay for) the same sentence a second time.
        if v.len() >= 3 {
            return Ok(());
        }
        let id = VORLAUF_ID.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = tokio::sync::watch::channel(None);
        v.insert(schluessel.clone(), VorlaufEintrag::Laeuft { id, rx });
        (id, tx)
    };
    let _waechter = VorlaufWaechter {
        vorlauf: &state.vorlauf,
        schluessel: schluessel.clone(),
        lauf_id,
    };
    let ergebnis: Result<Pcm16, String> = async {
        let vault = crate::aktueller_vault(&app_state)?;
        let client = elevenlabs_arc(&app, &state).await?;
        let stimme = stimme_fertig(&client, &state, &wahl).await?;
        let mut pcm = Vec::new();
        client
            .sprich_bezahlt(&vault, &satz, &stimme, code, &mut |b: &[u8]| {
                pcm.extend_from_slice(b)
            })
            .await
            .map_err(|e| e.to_string())?;
        Ok(Arc::new(pcm))
    }
    .await;
    vorlauf_abschliessen(&state.vorlauf, &schluessel, lauf_id, &ergebnis);
    match ergebnis {
        Ok(pcm) => {
            let _ = tx.send(Some(Ok(pcm)));
            Ok(())
        }
        Err(e) => {
            let _ = tx.send(Some(Err(e.clone())));
            Err(e)
        }
    }
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn stimme_vorladen(
    _satz: String,
    _sprache: Option<String>,
    _stimmen: Option<KetteStimmen>,
) -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

/// The voices of the chain he chose in Einstellungen › Sprache (#1331); a missing one is the default.
#[derive(Debug, Default, serde::Deserialize)]
#[cfg_attr(not(feature = "sprache"), allow(dead_code))]
pub struct KetteStimmen {
    de: Option<lern_ki_http::Stimme>,
    en: Option<lern_ki_http::Stimme>,
}

/// The chosen voice with its ID and rate as stored, or the default by name.
#[cfg(feature = "sprache")]
type Wahl = Result<Stimme, &'static str>;

#[cfg(feature = "sprache")]
fn stimme_und_code(sprache: Option<&str>, stimmen: Option<&KetteStimmen>) -> (Wahl, &'static str) {
    let s = stimmen.map(|s| (s.de.as_ref(), s.en.as_ref()));
    let (de, en) = s.unwrap_or_default();
    let (wahl, code) = stimme_gewaehlt(sprache, de, en);
    (wahl.cloned(), code)
}

/// Key of a voice in the stores of sentences: the ID of a chosen one, the name of the default.
#[cfg(feature = "sprache")]
fn schluessel(wahl: &Wahl) -> String {
    match wahl {
        Ok(s) => s.id.clone(),
        Err(name) => name.to_string(),
    }
}

/// A chosen voice speaks by its stored ID, never by a new search for its name (#1331).
#[cfg(feature = "sprache")]
async fn stimme_fertig(
    client: &ElevenLabs,
    state: &LiveState,
    wahl: &Wahl,
) -> Result<Stimme, String> {
    match wahl {
        Ok(s) => Ok(s.clone()),
        Err(name) => stimme_von(client, state, name).await,
    }
}

/// The line for the log: from the end of his sentence to the tutor's first sound.
#[cfg(feature = "sprache")]
fn erster_ton_zeile(seit_ms: u64, danach: Duration, satz: &str) -> String {
    let ms = seit_ms.saturating_add(danach.as_millis() as u64);
    format!("{ms} ms vom Satzende bis zum ersten Ton („{satz}“)")
}

/// The library voice by name, found once per run: its ID does not change.
#[cfg(feature = "sprache")]
async fn stimme_von(client: &ElevenLabs, state: &LiveState, name: &str) -> Result<Stimme, String> {
    let gemerkt = sperre(&state.stimmen).get(name).cloned();
    if let Some(s) = gemerkt {
        return Ok(s);
    }
    let s = client
        .stimme_suchen(name)
        .await
        .map_err(|e| e.to_string())?;
    sperre(&state.stimmen).insert(name.to_string(), s.clone());
    Ok(s)
}

/// Upper bound for parallel pre-synthesis calls in [`stimme_vorbereiten`].
#[cfg(feature = "sprache")]
const VORBEREITEN_PARALLEL: usize = 4;

/// Makes the German sentences once and keeps them for the run (LF1), so [`stimme_sprich`] plays
/// them without waiting for ElevenLabs. Sentences already kept cost nothing.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn stimme_vorbereiten(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, LiveState>,
    saetze: Vec<String>,
    stimmen: Option<KetteStimmen>,
) -> Result<(), String> {
    let vault = crate::aktueller_vault(&app_state)?;
    let client = elevenlabs_arc(&app, &state).await?;
    let (wahl, _) = stimme_und_code(None, stimmen.as_ref());
    let name = schluessel(&wahl);
    let stimme = stimme_fertig(&client, &state, &wahl).await?;
    let mut offen = Vec::new();
    {
        let vorrat = sperre(&state.vorrat);
        let mut gesehen = std::collections::HashSet::new();
        for satz in saetze {
            let satz = lern_core::bretter::block::sprechtext(&satz);
            if satz.is_empty()
                || vorrat.contains_key(&(name.clone(), satz.clone()))
                || !gesehen.insert(satz.clone())
            {
                continue;
            }
            offen.push(satz);
        }
    }
    let mut gruppe: tokio::task::JoinSet<Result<(String, Pcm16), String>> =
        tokio::task::JoinSet::new();
    let mut fehler: Option<String> = None;
    let mut naechste = offen.into_iter();
    loop {
        while fehler.is_none() && gruppe.len() < VORBEREITEN_PARALLEL {
            let Some(satz) = naechste.next() else {
                break;
            };
            let client = Arc::clone(&client);
            let vault = vault.clone();
            let stimme = stimme.clone();
            gruppe.spawn(async move {
                let mut pcm = Vec::new();
                client
                    .sprich_bezahlt(&vault, &satz, &stimme, "de", &mut |b: &[u8]| {
                        pcm.extend_from_slice(b)
                    })
                    .await
                    .map_err(|e| e.to_string())?;
                Ok((satz, Arc::new(pcm)))
            });
        }
        let Some(ergebnis) = gruppe.join_next().await else {
            break;
        };
        match ergebnis {
            Ok(Ok((satz, pcm))) => {
                sperre(&state.vorrat).insert((name.clone(), satz), pcm);
            }
            Ok(Err(e)) => {
                if fehler.is_none() {
                    fehler = Some(e);
                }
            }
            Err(e) => {
                if fehler.is_none() {
                    fehler = Some(e.to_string());
                }
            }
        }
    }
    if let Some(e) = fehler {
        return Err(e);
    }
    Ok(())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn stimme_vorbereiten(
    _saetze: Vec<String>,
    _stimmen: Option<KetteStimmen>,
) -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

/// Library voices for `sprache` ("de" or "en") to choose from, with ID and rate (#1331).
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn stimmen_liste(app: tauri::AppHandle, sprache: String) -> Result<Vec<Stimme>, String> {
    let client = elevenlabs(&app).await?;
    client
        .stimmen_liste(&sprache)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn stimmen_liste(_sprache: String) -> Result<Vec<lern_ki_http::Stimme>, String> {
    Err(NICHT_EINGEBAUT.to_string())
}

/// The speakers as [`sprich_mit`] needs them, so it runs in tests without a device.
#[cfg(feature = "sprache")]
pub trait Ausgabe: Send + Sync {
    /// Queues mono samples at [`rate`](Self::rate).
    fn gib(&self, pcm: &[f32]);
    /// Flushes any pre-buffered tail at the end of a sentence.
    fn freigeben(&self) {}
    /// Samples queued and not yet taken by the device.
    fn uebrig(&self) -> usize;
    fn rate(&self) -> u32;
    fn still(&self);
    /// Holds the voice where it is, or lets it go on from there (VP1).
    fn pausiere(&self, _an: bool) {}
    /// Paused by him (VP1): the wait for the sentence's end waits with it.
    fn pausiert(&self) -> bool {
        false
    }
    /// Underrun count and total silence duration (ms) since the last reset.
    fn unterlaeufe(&self) -> (u64, u64) {
        (0, 0)
    }
    fn unterlaeufe_zuruecksetzen(&self) {}
}

#[cfg(feature = "sprache")]
impl Ausgabe for Wiedergabe {
    fn gib(&self, pcm: &[f32]) {
        Wiedergabe::gib(self, pcm)
    }
    fn freigeben(&self) {
        Wiedergabe::freigeben(self)
    }
    fn uebrig(&self) -> usize {
        Wiedergabe::uebrig(self)
    }
    fn rate(&self) -> u32 {
        Wiedergabe::rate(self)
    }
    fn still(&self) {
        Wiedergabe::still(self)
    }
    fn pausiere(&self, an: bool) {
        Wiedergabe::pausiere(self, an)
    }
    fn pausiert(&self) -> bool {
        Wiedergabe::pausiert(self)
    }
    fn unterlaeufe(&self) -> (u64, u64) {
        Wiedergabe::unterlaeufe(self)
    }
    fn unterlaeufe_zuruecksetzen(&self) {
        Wiedergabe::unterlaeufe_zuruecksetzen(self)
    }
}

/// The tempo of the slider (0.5 to 2, `f32` bits), kept here so playback reads it for every
/// audio callback without pre-stretching an entire queued sentence.
static SPRECH_TEMPO: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0x3f80_0000);

/// How fast the voice speaks right now: 1 is as the voice made it, 2 twice as fast.
#[cfg(feature = "sprache")]
pub fn sprech_tempo() -> f64 {
    f64::from(f32::from_bits(
        SPRECH_TEMPO.load(std::sync::atomic::Ordering::Acquire),
    ))
}

/// The slider's value cut to 0.5 to 2; anything that is no number counts as 1.
fn gekappt(wert: f64) -> f32 {
    if wert.is_finite() {
        wert.clamp(0.5, 2.0) as f32
    } else {
        1.0
    }
}

/// The slider moved: playback follows immediately on the next audio buffer.
pub fn setze_sprech_tempo(wert: f64) {
    SPRECH_TEMPO.store(
        gekappt(wert).to_bits(),
        std::sync::atomic::Ordering::Release,
    );
}

#[cfg(test)]
mod tempo_tests {
    use super::gekappt;

    // Only the pure cut: the global tempo is read by other tests of this binary, which run in parallel.
    #[test]
    fn the_slider_value_is_cut_to_half_to_double() {
        for (ein, aus) in [
            (1.0, 1.0),
            (0.1, 0.5),
            (7.0, 2.0),
            (1.5, 1.5),
            (f64::NAN, 1.0),
        ] {
            assert!((gekappt(ein) - aus).abs() < 1e-6, "{ein}");
        }
    }
}

#[tauri::command]
pub fn tempo_setze(wert: f64) {
    setze_sprech_tempo(wert);
}

/// Where the voice's samples go, at the rate of the device.
#[cfg(feature = "sprache")]
pub type Ton = Box<dyn FnMut(&[f32]) + Send>;

/// What the device gets beyond the length of what is queued before the wait gives up: a device
/// that stopped asking for samples (headphones gone) must not hang the step.
#[cfg(feature = "sprache")]
pub const NACHLAUF: Duration = Duration::from_secs(1);

/// How much of a sentence is still to play when the next one is asked for. Each sentence is a new
/// call to ElevenLabs: about 0.2 s until its server answers at all (measured on the user's PC in
/// 0.8.12) plus the model's first audio. Waiting for the end put that silence between every two
/// sentences: the stutter. The step of the board goes on this much early, too.
#[cfg(feature = "sprache")]
pub const UEBERGABE: Duration = Duration::from_millis(700);

/// Until the queued voice is heard, cut off, taken over by the next sentence, or its length plus
/// [`NACHLAUF`] is over; `weiter` goes once only [`UEBERGABE`] is left. Until it ends the sentence
/// holds `slot`, so the ear hears the tutor speaking to the last word.
#[cfg(feature = "sprache")]
fn warte(
    slot: &Satz,
    abbruch: &Arc<Abbruch>,
    ausgabe: &dyn Ausgabe,
    weiter: tokio::sync::oneshot::Sender<()>,
) {
    warte_mit(slot, abbruch, ausgabe, weiter, NACHLAUF, sprech_tempo);
}

#[cfg(feature = "sprache")]
fn warte_mit(
    slot: &Satz,
    abbruch: &Arc<Abbruch>,
    ausgabe: &dyn Ausgabe,
    weiter: tokio::sync::oneshot::Sender<()>,
    nachlauf: Duration,
    lese_tempo: impl Fn() -> f64,
) {
    let rate = ausgabe.rate().max(1);
    let mut letztes_tempo = lese_tempo();
    let frist_fuer = |uebrig: usize| {
        std::time::Instant::now()
            + Duration::from_secs_f64(uebrig as f64 / f64::from(rate))
            + nachlauf
    };
    let mut frist = frist_fuer(ausgabe.uebrig());
    let uebergabe = (f64::from(rate) * UEBERGABE.as_secs_f64()) as usize;
    let eigen = || {
        sperre(slot)
            .as_ref()
            .is_some_and(|a| Arc::ptr_eq(a, abbruch))
    };
    let mut weiter = Some(weiter);
    while !abbruch.gesetzt() && ausgabe.uebrig() > 0 && std::time::Instant::now() < frist && eigen()
    {
        let tempo = lese_tempo();
        let uebrig = ausgabe.uebrig();
        if (tempo - letztes_tempo).abs() > 1e-4 {
            letztes_tempo = tempo;
            frist = frist_fuer(uebrig);
        }
        if ausgabe.pausiert() {
            // Paused, the sentence keeps its place: neither the deadline nor the next one comes.
            frist += Duration::from_millis(10);
        } else if uebrig <= uebergabe {
            if let Some(w) = weiter.take() {
                abbruch.auslauf.store(true, Ordering::SeqCst);
                let _ = w.send(());
            }
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let mut jetzt = sperre(slot);
    // A next sentence plays right behind this one; its queue is not ours to clear.
    if jetzt.as_ref().is_some_and(|a| !Arc::ptr_eq(a, abbruch)) {
        return;
    }
    ausgabe.still();
    *jetzt = None;
}

/// One sentence: takes the place of the sentence before, lets `sprich` fill the speakers (it gets
/// the samples' way in and the device's rate) and returns once only [`UEBERGABE`] is left to hear.
/// Keeps `satz_text` on the slot so echoed words never interrupt.
#[cfg(all(test, feature = "sprache"))]
pub async fn sprich_mit<F>(
    slot: &Satz,
    satz_text: String,
    oeffne: impl FnOnce() -> Result<Arc<dyn Ausgabe>, String>,
    sprich: impl FnOnce(Ton, u32) -> F,
) -> Result<(), String>
where
    F: std::future::Future<Output = Result<(), String>> + Send + 'static,
{
    sprich_mit_ton(slot, satz_text, oeffne, sprich, |_| {}).await
}

/// Like [`sprich_mit`], calling `erster_ton` once with the queued delay (ms) right before the
/// first non-empty, non-aborted chunk reaches `ausgabe`.
#[cfg(all(test, feature = "sprache"))]
async fn sprich_mit_ton<F>(
    slot: &Satz,
    satz_text: String,
    oeffne: impl FnOnce() -> Result<Arc<dyn Ausgabe>, String>,
    sprich: impl FnOnce(Ton, u32) -> F,
    erster_ton: impl FnOnce(u64) + Send + 'static,
) -> Result<(), String>
where
    F: std::future::Future<Output = Result<(), String>> + Send + 'static,
{
    sprich_mit_ton_erwartet(slot, satz_text, oeffne, sprich, erster_ton, None).await
}

/// Like [`sprich_mit`], also cancelling before playback if a pre-synthesis wait guard (`erwartet`)
/// was already aborted by barge-in, `stimme_still`, or a newer sentence.
#[cfg(feature = "sprache")]
async fn sprich_mit_ton_erwartet<F>(
    slot: &Satz,
    satz_text: String,
    oeffne: impl FnOnce() -> Result<Arc<dyn Ausgabe>, String>,
    sprich: impl FnOnce(Ton, u32) -> F,
    erster_ton: impl FnOnce(u64) + Send + 'static,
    erwartet: Option<&Arc<Abbruch>>,
) -> Result<(), String>
where
    F: std::future::Future<Output = Result<(), String>> + Send + 'static,
{
    if erwartet.is_some_and(|e| e.gesetzt()) {
        return Ok(());
    }
    // Only an open device makes him "speaking": otherwise the ear would wait for louder speech
    // and never count silence again.
    let ausgabe = oeffne()?;
    let abbruch = {
        let mut guard = sperre(slot);
        if erwartet.is_some_and(|e| e.gesetzt()) {
            if guard.is_none() {
                ausgabe.still();
            }
            return Ok(());
        }
        let voller_text = match guard.as_ref() {
            Some(alt) if alt.auslauf.load(Ordering::SeqCst) && !alt.text.is_empty() => {
                if satz_text.is_empty() {
                    alt.text.clone()
                } else {
                    format!("{} {satz_text}", alt.text)
                }
            }
            _ => satz_text,
        };
        let neu = Arc::new(Abbruch::mit_text_und_ausgabe(
            voller_text,
            Arc::clone(&ausgabe),
        ));
        if let Some(alt) = guard.replace(Arc::clone(&neu)) {
            // Only its end still plays: this one comes right behind it. Otherwise it is cut.
            if alt.auslauf.load(Ordering::SeqCst) {
                alt.uebergeben();
            } else {
                alt.setze();
                ausgabe.still();
            }
        }
        neu
    };
    // Raw chunks go straight to the speaker buffer; playback applies `sprech_tempo()` lazily on
    // every audio callback so a slider move works immediately mid-sentence.
    let mut erster_ton = Some(erster_ton);
    let ton: Ton = {
        let ausgabe = Arc::clone(&ausgabe);
        let abbruch = Arc::clone(&abbruch);
        Box::new(move |pcm: &[f32]| {
            if !abbruch.gesetzt() && !pcm.is_empty() {
                if let Some(f) = erster_ton.take() {
                    // Remaining audio from the previous sentence plays ahead of this chunk on the shared stream.
                    let rate = u64::from(ausgabe.rate().max(1));
                    let verzug_ms = (ausgabe.uebrig() as u64).saturating_mul(1000) / rate;
                    f(verzug_ms);
                }
                if !abbruch.gesetzt() {
                    ausgabe.gib(pcm);
                }
            }
        })
    };
    // Never dropped when cut off: the text is at ElevenLabs already, and only a call that ends
    // is booked in `ausgaben/`. It runs on by itself; its audio after the cut goes nowhere.
    let (fertig, gesprochen) = tokio::sync::oneshot::channel();
    let lauf = sprich(ton, ausgabe.rate());
    tauri::async_runtime::spawn(async move {
        let _ = fertig.send(lauf.await);
    });
    let ergebnis = tokio::select! {
        r = gesprochen => r.unwrap_or(Ok(())),
        _ = abbruch.wecker.notified() => Ok(()),
    };
    if ergebnis.is_err() {
        // What came of a failed sentence does not play on; silence only if this sentence still
        // owns the slot, otherwise a newer sentence may already play on `ausgabe`.
        let mut jetzt = sperre(slot);
        if matches!(jetzt.as_ref(), Some(a) if Arc::ptr_eq(a, &abbruch)) {
            abbruch.setze();
            *jetzt = None;
        }
        return ergebnis;
    } else if !abbruch.gesetzt() {
        ausgabe.freigeben();
    }
    let (weiter, uebergeben) = tokio::sync::oneshot::channel();
    let slot = Arc::clone(slot);
    tauri::async_runtime::spawn_blocking(move || warte(&slot, &abbruch, ausgabe.as_ref(), weiter));
    // Also when `warte` ends without handing over: its sender is gone then.
    let _ = uebergeben.await;
    ergebnis
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn stimme_sprich(
    _satz: String,
    _sprache: Option<String>,
    _seit_ms: Option<u64>,
    _ist_quittung: Option<bool>,
    _stimmen: Option<KetteStimmen>,
) -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

/// Stops the sentence the voice is speaking.
#[cfg(feature = "sprache")]
fn stimme_still_state(state: &LiveState) {
    state.messung.abbruch("nutzer");
    sperre(&state.vorlauf).clear();
    verstumme(&state.satz);
    // Wiedergabe::still clears buffers and unpauses atomically (no audio blip after pause+stop).
    if let Some(w) = sperre(&state.wach).clone() {
        w.still();
    }
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn stimme_still(state: State<'_, LiveState>) -> Result<(), String> {
    stimme_still_state(&state);
    Ok(())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn stimme_still() -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

/// Pauses the voice where it is, or lets it go on from the same place (VP1). The sentence waiting
/// on it waits too, so the board and the next sentences hold as well.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn stimme_pause(state: State<'_, LiveState>, an: bool) -> Result<(), String> {
    if let Some(w) = sperre(&state.wach).as_ref() {
        w.pausiere(an);
    }
    Ok(())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn stimme_pause(_an: bool) -> Result<(), String> {
    Err(NICHT_EINGEBAUT.to_string())
}

#[cfg(all(test, feature = "sprache"))]
mod tests {
    use super::*;
    use crate::lautsprecher::aus_pcm16;
    use crate::sprache::Aufgenommen;
    use lern_sprache::Fehler;
    use std::collections::VecDeque;

    /// A microphone that hands out prepared pieces at 16 kHz, then says the live mode is over.
    struct Stuecke {
        stuecke: VecDeque<Vec<f32>>,
        ende: Arc<AtomicBool>,
    }

    impl Aufnahme for Stuecke {
        fn beende(self: Box<Self>) -> Aufgenommen {
            unreachable!()
        }

        fn nimm(&mut self) -> Aufgenommen {
            let mono = self.stuecke.pop_front().unwrap_or_else(|| {
                self.ende.store(true, Ordering::SeqCst);
                Vec::new()
            });
            Aufgenommen { mono, rate: 16_000 }
        }
    }

    struct Text(&'static str);

    #[test]
    fn ausgabe_stumm_stops_live_session_and_aborts_current_sentence() {
        let state = LiveState::default();
        let ende = Arc::new(AtomicBool::new(false));
        let abbruch = Arc::new(Abbruch::mit_text("Test".into()));
        *sperre(&state.ende) = Some(Arc::clone(&ende));
        *sperre(&state.satz) = Some(Arc::clone(&abbruch));
        sperre(&state.vorlauf).insert(
            ("v".into(), "satz".into()),
            VorlaufEintrag::Fertig(Arc::new(vec![1, 2])),
        );

        ausgabe_stumm(&state);

        assert!(ende.load(Ordering::SeqCst));
        assert!(abbruch.gesetzt());
        assert!(sperre(&state.ende).is_none());
        assert!(sperre(&state.satz).is_none());
        assert!(sperre(&state.vorlauf).is_empty());
        assert!(sperre(&state.wach).is_none());
    }
    impl Erkenner for Text {
        fn erkenne(&mut self, _: &[f32]) -> Result<String, Fehler> {
            Ok(self.0.into())
        }
    }

    fn laut(ms: usize) -> Vec<f32> {
        (0..ms * 16).map(|i| 0.3 * (i as f32 * 0.3).sin()).collect()
    }

    fn lauf(teile: Vec<Vec<f32>>, satz: &Satz, regeln: Regeln, text: &'static str) -> Vec<Meldung> {
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: teile.into(),
            ende: Arc::clone(&ende),
        });
        let pegel = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        let mut meldungen = Vec::new();
        hoere(
            aufnahme,
            Ohr::neu(regeln, pegel),
            &mut Text(text),
            &ende,
            satz,
            &mut |m| meldungen.push(m),
        );
        meldungen
    }

    #[test]
    fn the_log_line_counts_from_the_end_of_his_sentence() {
        let zeile = erster_ton_zeile(900, Duration::from_millis(350), "Ja, Moment.");
        assert_eq!(
            zeile,
            "1250 ms vom Satzende bis zum ersten Ton („Ja, Moment.“)"
        );
    }

    #[test]
    fn talking_into_the_voice_stops_it_before_the_window_hears() {
        let satz: Satz = Arc::default();
        let abbruch = Arc::new(Abbruch::default());
        *sperre(&satz) = Some(Arc::clone(&abbruch));
        assert!(spricht(&satz));
        let m = lauf(
            vec![laut(600), vec![0.0; 16 * 1100]],
            &satz,
            Regeln::default(),
            "Moment",
        );
        assert_eq!(m.len(), 2, "{m:?}");
        assert!(
            matches!(
                &m[0],
                Meldung::Beginnt {
                    ausloeser,
                    text,
                    pegel_db,
                } if ausloeser == "lokal_probe" && text == "Moment" && *pegel_db > -25
            ),
            "{m:?}"
        );
        assert_eq!(
            m[1],
            Meldung::Gehoert {
                text: "Moment".into()
            }
        );
        assert!(abbruch.gesetzt());
        assert!(!spricht(&satz));
    }

    #[test]
    fn tutor_voice_echo_does_not_stop_local_voice() {
        let abbruch = Arc::new(Abbruch::mit_text(
            "Das elektrische Feld zeigt nach außen.".into(),
        ));
        let satz = Arc::new(Mutex::new(Some(Arc::clone(&abbruch))));
        let m = lauf(
            vec![laut(650), vec![0.0; 16 * 1100]],
            &satz,
            Regeln::default(),
            "elektrische Feld zeigt",
        );
        assert!(m.is_empty(), "{m:?}");
        assert!(!abbruch.gesetzt());
    }

    #[test]
    fn plan_b_keeps_voice_playing_while_tutor_speaks() {
        let abbruch = Arc::new(Abbruch::mit_text("Hallo".into()));
        let satz = Arc::new(Mutex::new(Some(Arc::clone(&abbruch))));
        let regeln = Regeln {
            unterbrechen_erlaubt: false,
            ..Regeln::default()
        };
        let m = lauf(
            vec![laut(800), vec![0.0; 16 * 1100]],
            &satz,
            regeln,
            "Stopp",
        );
        assert!(m.is_empty(), "{m:?}");
        assert!(!abbruch.gesetzt());
    }

    #[test]
    fn interruption_protocol_line_names_trigger_level_and_text() {
        let zeile = abbruch_protokoll_zeile("scribe_teil", true, -14, "Warum zeigt");
        assert!(zeile.contains("ausloeser=scribe_teil"), "{zeile}");
        assert!(zeile.contains("tutor_spricht=true"), "{zeile}");
        assert!(zeile.contains("pegel=-14 dBFS"), "{zeile}");
        assert!(zeile.contains("Warum zeigt"), "{zeile}");
    }

    #[test]
    fn a_local_transcript_without_a_word_leaves_the_voice_playing() {
        let abbruch = Arc::new(Abbruch::default());
        let satz = Arc::new(Mutex::new(Some(Arc::clone(&abbruch))));
        let m = lauf(
            vec![laut(650), vec![0.0; 16 * 1100]],
            &satz,
            Regeln::default(),
            "…",
        );
        assert!(m.is_empty(), "{m:?}");
        assert!(!abbruch.gesetzt());
    }

    #[test]
    fn silence_switches_it_off_and_ends_the_loop() {
        let satz: Satz = Arc::default();
        let regeln = Regeln {
            aus_nach_s: 1,
            ..Regeln::default()
        };
        let m = lauf(vec![vec![0.0; 16 * 1100], laut(600)], &satz, regeln, "nie");
        assert_eq!(m, [Meldung::Aus], "nothing after aus is heard");
    }

    #[test]
    fn only_one_live_mode_and_a_new_one_after_it_ended() {
        let state = LiveState::default();
        let ende = beginne(&state).unwrap();
        assert_eq!(beginne(&state).unwrap_err(), LAEUFT_SCHON);
        ende.store(true, Ordering::SeqCst);
        beginne(&state).unwrap();
    }

    #[test]
    fn a_new_sentence_or_silence_stops_the_old_one() {
        let satz: Satz = Arc::default();
        verstumme(&satz);
        let a = Arc::new(Abbruch::default());
        *sperre(&satz) = Some(Arc::clone(&a));
        verstumme(&satz);
        assert!(a.gesetzt());
        assert!(sperre(&satz).is_none());
    }

    #[test]
    fn a_microphone_that_delivers_nothing_ends_the_live_mode_with_a_sentence() {
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: VecDeque::new(),
            ende: Arc::new(AtomicBool::new(false)),
        });
        let mut meldungen = Vec::new();
        hoere(
            aufnahme,
            Ohr::neu(Regeln::default(), Box::new(|_: &[f32]| false)),
            &mut Text("nie"),
            &ende,
            &Satz::default(),
            &mut |m| meldungen.push(m),
        );
        assert_eq!(
            meldungen,
            [Meldung::Fehler {
                text: MIKROFON_WEG.into()
            }]
        );
        assert!(ende.load(Ordering::SeqCst));
    }

    /// Speakers in a test: `abrufen` false is a device that stopped asking for samples.
    #[derive(Default)]
    struct Probe {
        gegeben: Mutex<Vec<f32>>,
        abrufen: bool,
        vorlauf: std::sync::atomic::AtomicUsize,
        rate: u32,
    }

    impl Ausgabe for Probe {
        fn gib(&self, pcm: &[f32]) {
            sperre(&self.gegeben).extend_from_slice(pcm);
        }
        fn freigeben(&self) {
            self.vorlauf.store(0, Ordering::SeqCst);
        }
        fn uebrig(&self) -> usize {
            if self.abrufen {
                self.vorlauf.load(Ordering::SeqCst)
            } else {
                sperre(&self.gegeben).len()
            }
        }
        fn rate(&self) -> u32 {
            if self.rate == 0 {
                1_000
            } else {
                self.rate
            }
        }
        fn still(&self) {}
    }

    fn warte_auf<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn a_cut_off_sentence_returns_at_once_but_its_call_runs_on_and_is_booked() {
        let slot: Satz = Arc::default();
        let ausgabe = Arc::new(Probe {
            abrufen: true,
            ..Probe::default()
        });
        let (los, freigabe) = tokio::sync::oneshot::channel::<()>();
        let (gebucht, ist_gebucht) = tokio::sync::oneshot::channel::<()>();
        let a = Arc::clone(&ausgabe);
        let lauf = {
            let slot = Arc::clone(&slot);
            tauri::async_runtime::spawn(async move {
                sprich_mit(
                    &slot,
                    String::new(),
                    move || Ok(a as Arc<dyn Ausgabe>),
                    |mut ton, _| async move {
                        let _ = freigabe.await;
                        // Audio after the cut goes nowhere; the call still ends and books.
                        ton(&[0.5; 10]);
                        let _ = gebucht.send(());
                        Ok(())
                    },
                )
                .await
            })
        };
        while !spricht(&slot) {
            std::thread::yield_now();
        }
        verstumme(&slot);
        assert_eq!(warte_auf(lauf).unwrap(), Ok(()));
        los.send(()).unwrap();
        warte_auf(ist_gebucht).expect("the call ran to its end");
        assert!(sperre(&ausgabe.gegeben).is_empty());
    }

    #[test]
    fn erkenne_lokal_returns_error_instead_of_panicking_when_model_is_missing() {
        let mut lokal: Option<Box<dyn Erkenner + Send>> = None;
        let err = tauri::async_runtime::block_on(erkenne_lokal(&mut lokal, &[0.0; 160]))
            .expect_err("missing local model must return Err instead of panicking");
        assert!(err.contains("nicht geladen"), "{err}");
    }

    #[test]
    fn live_hoere_thread_provides_large_stack_like_tokio_workers() {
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
        // 4 MB stack frames exceed Windows' 1–2 MB default thread stack but fit in 16 MB.
        let handle = starte_hoere_faden(|| tief(64)).expect("live-hoere thread should spawn");
        assert!(handle.join().unwrap() > 0);
    }

    #[test]
    fn first_tone_callback_fires_once_and_never_after_abort() {
        let slot: Satz = Arc::default();
        let ausgabe = Arc::new(Probe {
            abrufen: true,
            ..Probe::default()
        });
        let hits = Arc::new(AtomicU64::new(0));
        let delays = Arc::new(Mutex::new(Vec::new()));
        let h = Arc::clone(&hits);
        let d = Arc::clone(&delays);
        let a = Arc::clone(&ausgabe);
        let r = warte_auf(sprich_mit_ton(
            &slot,
            "Hallo.".into(),
            move || Ok(a as Arc<dyn Ausgabe>),
            |mut ton, _| async move {
                ton(&[]);
                ton(&[0.25; 4]);
                ton(&[0.5; 4]);
                Ok(())
            },
            move |verzug_ms| {
                h.fetch_add(1, Ordering::SeqCst);
                sperre(&d).push(verzug_ms);
            },
        ));
        assert_eq!(r, Ok(()));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert_eq!(*sperre(&delays), vec![0]);

        let queued = Arc::new(Probe {
            abrufen: true,
            vorlauf: std::sync::atomic::AtomicUsize::new(1_400),
            rate: 2_000,
            ..Probe::default()
        });
        let queued_delays = Arc::new(Mutex::new(Vec::new()));
        let qd = Arc::clone(&queued_delays);
        let q = Arc::clone(&queued);
        let r_queued = warte_auf(sprich_mit_ton(
            &slot,
            "Zweiter.".into(),
            move || Ok(q as Arc<dyn Ausgabe>),
            |mut ton, _| async move {
                ton(&[0.25; 4]);
                ton(&[0.5; 4]);
                Ok(())
            },
            move |verzug_ms| {
                sperre(&qd).push(verzug_ms);
            },
        ));
        assert_eq!(r_queued, Ok(()));
        assert_eq!(*sperre(&queued_delays), vec![700]);

        let hits_abort = Arc::new(AtomicU64::new(0));
        let h2 = Arc::clone(&hits_abort);
        let a2 = Arc::clone(&ausgabe);
        let (los, freigabe) = tokio::sync::oneshot::channel::<()>();
        let (fertig, ist_fertig) = tokio::sync::oneshot::channel::<()>();
        let slot_lauf = Arc::clone(&slot);
        let lauf = tauri::async_runtime::spawn(async move {
            sprich_mit_ton(
                &slot_lauf,
                String::new(),
                move || Ok(a2 as Arc<dyn Ausgabe>),
                |mut ton, _| async move {
                    let _ = freigabe.await;
                    ton(&[0.5; 4]);
                    let _ = fertig.send(());
                    Ok(())
                },
                move |_| {
                    h2.fetch_add(1, Ordering::SeqCst);
                },
            )
            .await
        });
        while !spricht(&slot) {
            std::thread::yield_now();
        }
        verstumme(&slot);
        assert_eq!(warte_auf(lauf).unwrap(), Ok(()));
        los.send(()).unwrap();
        warte_auf(ist_fertig).unwrap();
        assert_eq!(hits_abort.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn the_first_samples_reach_the_speakers_first_and_whole() {
        let slot: Satz = Arc::default();
        let ausgabe = Arc::new(Probe {
            abrufen: true,
            ..Probe::default()
        });
        let a = Arc::clone(&ausgabe);
        let r = warte_auf(sprich_mit(
            &slot,
            String::new(),
            move || Ok(a as Arc<dyn Ausgabe>),
            |mut ton, _| async move {
                ton(&aus_pcm16(&[0x00, 0x40, 0x00, 0xc0]));
                ton(&[0.5]);
                Ok(())
            },
        ));
        assert_eq!(r, Ok(()));
        assert_eq!(*sperre(&ausgabe.gegeben), [0.5, -0.5, 0.5]);
    }

    #[test]
    fn one_silent_stream_keeps_the_speakers_awake_for_the_whole_run() {
        let wach = Mutex::new(None);
        let mut geoeffnet = 0;
        halte_wach(&wach, || {
            geoeffnet += 1;
            Err("kein Lautsprecher".to_string())
        });
        halte_wach(&wach, || {
            geoeffnet += 1;
            Ok(1)
        });
        halte_wach(&wach, || {
            geoeffnet += 1;
            Ok(2)
        });
        assert_eq!(geoeffnet, 2);
        assert_eq!(*sperre(&wach), Some(1));
    }

    #[test]
    fn speakers_that_do_not_open_leave_no_sentence_behind() {
        let slot: Satz = Arc::default();
        let r = warte_auf(sprich_mit(
            &slot,
            String::new(),
            || Err("kein Lautsprecher".to_string()),
            |_, _| async { Ok(()) },
        ));
        assert_eq!(r, Err("kein Lautsprecher".into()));
        assert!(!spricht(&slot));
        assert!(sperre(&slot).is_none());
    }

    #[test]
    fn a_device_that_stops_asking_does_not_hang_the_step() {
        let slot: Satz = Arc::default();
        let ausgabe = Arc::new(Probe::default());
        let a = Arc::clone(&ausgabe);
        let beginn = std::time::Instant::now();
        let r = warte_auf(sprich_mit(
            &slot,
            String::new(),
            move || Ok(a as Arc<dyn Ausgabe>),
            |mut ton, _| async move {
                // 0.2 s of voice at 1 kHz that the device never takes.
                ton(&[0.1; 200]);
                Ok(())
            },
        ));
        assert_eq!(r, Ok(()));
        // Less than the handover is left, so the step goes on at once; the sentence lets go of
        // the speakers after its length and NACHLAUF.
        assert!(beginn.elapsed() < NACHLAUF, "{:?}", beginn.elapsed());
        while spricht(&slot) {
            assert!(beginn.elapsed() < Duration::from_secs(3), "hangs");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(beginn.elapsed() >= NACHLAUF, "{:?}", beginn.elapsed());
    }

    /// Speakers that hold half a second of voice until the test lets it play out.
    #[derive(Default)]
    struct Halt {
        pausiert: AtomicBool,
        gehoert: AtomicBool,
    }

    impl Ausgabe for Halt {
        fn gib(&self, _pcm: &[f32]) {}
        fn uebrig(&self) -> usize {
            if self.gehoert.load(Ordering::SeqCst) {
                0
            } else {
                500
            }
        }
        fn rate(&self) -> u32 {
            1_000
        }
        fn still(&self) {}
        fn pausiert(&self) -> bool {
            self.pausiert.load(Ordering::SeqCst)
        }
    }

    #[test]
    fn a_paused_sentence_outlasts_its_deadline_and_asks_for_no_next_one() {
        let slot: Satz = Arc::default();
        let abbruch = Arc::new(Abbruch::default());
        *sperre(&slot) = Some(Arc::clone(&abbruch));
        let halt = Arc::new(Halt::default());
        halt.pausiert.store(true, Ordering::SeqCst);
        let (weiter, mut naechster) = tokio::sync::oneshot::channel::<()>();
        let lauf = {
            let (slot, abbruch, halt) =
                (Arc::clone(&slot), Arc::clone(&abbruch), Arc::clone(&halt));
            std::thread::spawn(move || warte(&slot, &abbruch, halt.as_ref(), weiter))
        };
        // Its length plus NACHLAUF is 1.5 s: paused, it is still there after that.
        std::thread::sleep(Duration::from_millis(1_800));
        assert!(!lauf.is_finished(), "the pause holds the sentence");
        assert!(
            naechster.try_recv().is_err(),
            "no next sentence while paused"
        );
        halt.pausiert.store(false, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        assert!(naechster.try_recv().is_ok(), "on again, the handover comes");
        halt.gehoert.store(true, Ordering::SeqCst);
        lauf.join().unwrap();
        assert!(sperre(&slot).is_none());
    }

    /// Speakers that play one sample per millisecond from the start of the test.
    struct Band {
        gegeben: Mutex<Vec<f32>>,
        beginn: std::time::Instant,
        gestillt: AtomicBool,
    }

    impl Band {
        fn neu() -> Arc<Self> {
            Arc::new(Band {
                gegeben: Mutex::default(),
                beginn: std::time::Instant::now(),
                gestillt: AtomicBool::new(false),
            })
        }
    }

    impl Ausgabe for Band {
        fn gib(&self, pcm: &[f32]) {
            sperre(&self.gegeben).extend_from_slice(pcm);
        }
        fn uebrig(&self) -> usize {
            let gespielt = self.beginn.elapsed().as_millis() as usize;
            sperre(&self.gegeben).len().saturating_sub(gespielt)
        }
        fn rate(&self) -> u32 {
            1_000
        }
        fn still(&self) {
            if self.uebrig() > 0 {
                self.gestillt.store(true, Ordering::SeqCst);
            }
        }
    }

    /// A sentence of one second whose samples are all `wert`.
    fn sekunde(
        slot: &Satz,
        band: &Arc<Band>,
        wert: f32,
    ) -> impl std::future::Future<Output = Result<(), String>> {
        let b = Arc::clone(band) as Arc<dyn Ausgabe>;
        let slot = Arc::clone(slot);
        async move {
            sprich_mit(
                &slot,
                String::new(),
                move || Ok(b),
                move |mut ton, _| async move {
                    ton(&[wert; 1000]);
                    Ok(())
                },
            )
            .await
        }
    }

    #[test]
    fn the_next_sentence_is_asked_for_while_the_last_one_ends_and_plays_right_behind_it() {
        let slot: Satz = Arc::default();
        let band = Band::neu();
        assert_eq!(warte_auf(sekunde(&slot, &band, 1.0)), Ok(()));
        let frueh = band.beginn.elapsed();
        let rest = Duration::from_secs(1) - UEBERGABE;
        assert!(
            frueh >= rest && frueh < rest + Duration::from_millis(150),
            "{frueh:?}"
        );
        assert!(
            spricht(&slot),
            "its end still plays: the ear still hears the tutor"
        );
        assert_eq!(warte_auf(sekunde(&slot, &band, 2.0)), Ok(()));
        {
            let g = sperre(&band.gegeben);
            assert_eq!((g.len(), g[999], g[1000]), (2000, 1.0, 2.0));
        }
        assert!(!band.gestillt.load(Ordering::SeqCst), "nothing was cut");
        while spricht(&slot) {
            assert!(band.beginn.elapsed() < Duration::from_secs(4), "hangs");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(band.beginn.elapsed() >= Duration::from_secs(2));
        assert!(!band.gestillt.load(Ordering::SeqCst));
    }

    #[test]
    fn talking_into_the_end_of_a_sentence_still_stops_it() {
        let slot: Satz = Arc::default();
        let band = Band::neu();
        assert_eq!(warte_auf(sekunde(&slot, &band, 1.0)), Ok(()));
        verstumme(&slot);
        std::thread::sleep(Duration::from_millis(100));
        assert!(band.gestillt.load(Ordering::SeqCst));
        assert!(!spricht(&slot));
    }

    #[test]
    fn missing_local_model_in_live_mode_explains_listening_vs_speaking() {
        assert!(
            LIVE_OHNE_MODELL.contains("lokale Sprachmodell")
                && LIVE_OHNE_MODELL.contains("hört")
                && LIVE_OHNE_MODELL.contains("ElevenLabs spricht nur"),
            "{LIVE_OHNE_MODELL}"
        );
    }

    struct LiveMockSchreiber {
        samples: u64,
        gebucht: u64,
        fehler_beim_senden: bool,
        tx: tokio::sync::mpsc::UnboundedSender<Result<Option<Gehoert>, HttpFehler>>,
        teil: Option<String>,
        fertig: String,
    }

    impl ScribeSchreiber for LiveMockSchreiber {
        fn sende<'a>(
            &'a mut self,
            pcm: &'a [f32],
            fertig: bool,
        ) -> ScribeFuture<'a, Result<(), HttpFehler>> {
            self.samples += pcm.len() as u64;
            if self.fehler_beim_senden {
                return Box::pin(async { Err(HttpFehler::KeineVerbindung("offline".into())) });
            }
            if !fertig {
                if let Some(t) = self.teil.take() {
                    let _ = self.tx.send(Ok(Some(Gehoert::Teil(t))));
                }
            } else {
                let _ = self.tx.send(Ok(Some(Gehoert::Fertig {
                    text: self.fertig.clone(),
                    sprache: Some("deu".into()),
                })));
            }
            Box::pin(async { Ok(()) })
        }

        fn buche(&mut self, vault: &Vault) -> Result<(), TutorFehler> {
            let neu = self.samples - self.gebucht;
            if neu > 0 {
                let usd =
                    lern_ki_http::scribe_kosten_usd(neu as f64 / lern_ki_http::SCRIBE_RATE as f64);
                lern_core::ki::buche_stimme(
                    vault,
                    lern_core::ki::ANBIETER_ELEVENLABS,
                    "hoeren",
                    lern_ki_http::SCRIBE_MODELL,
                    usd,
                )?;
                self.gebucht = self.samples;
            }
            lern_core::ki::pruefe_stimme(vault, lern_core::ki::ANBIETER_ELEVENLABS, 0.0)?;
            Ok(())
        }

        fn schliesse(self: Box<Self>) -> ScribeFuture<'static, Result<(), HttpFehler>> {
            Box::pin(async { Ok(()) })
        }
    }

    struct LiveMockLeser {
        rx: tokio::sync::mpsc::UnboundedReceiver<Result<Option<Gehoert>, HttpFehler>>,
    }

    impl ScribeLeser for LiveMockLeser {
        fn naechstes(&mut self) -> ScribeFuture<'_, Result<Option<Gehoert>, HttpFehler>> {
            Box::pin(async move {
                match self.rx.recv().await {
                    Some(r) => r,
                    None => Ok(None),
                }
            })
        }
    }

    fn live_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    #[test]
    fn scribe_live_mode_waits_for_a_word_before_stopping_and_books_costs() {
        let fertig = "Warum zeigt das Feld nach außen?";
        for (teil, erwartet_ausloeser) in [("Warum zeigt", "scribe_teil"), ("…", "scribe")] {
            let (m, abbruch, kosten) = scribe_mit_sprechendem_tutor(teil, fertig, "");
            assert!(abbruch.gesetzt());
            assert!(
                matches!(
                    m.first(),
                    Some(Meldung::Beginnt { ausloeser, .. }) if ausloeser == erwartet_ausloeser
                ),
                "{m:?}"
            );
            assert_eq!(
                m.last(),
                Some(&Meldung::Gehoert {
                    text: fertig.into()
                })
            );
            assert!(kosten > 0.0, "{kosten:?}");
            if teil == "…" {
                assert_eq!(m.len(), 2, "{m:?}");
            } else {
                assert_eq!(m.get(1), Some(&Meldung::Teil { text: teil.into() }));
            }
        }
    }

    #[test]
    fn a_scribe_transcript_without_a_word_leaves_the_voice_playing() {
        let (m, abbruch, _) = scribe_mit_sprechendem_tutor("…", "", "");
        assert!(m.is_empty(), "{m:?}");
        assert!(!abbruch.gesetzt());
    }

    #[test]
    fn tutor_voice_echo_does_not_stop_scribe_voice() {
        let (m, abbruch, _) = scribe_mit_sprechendem_tutor(
            "elektrische Feld",
            "Das elektrische Feld zeigt nach außen",
            "Das elektrische Feld zeigt nach außen.",
        );
        assert!(m.is_empty(), "{m:?}");
        assert!(!abbruch.gesetzt());
    }

    #[test]
    fn thinking_phase_sniffle_does_not_interrupt_local_or_scribe() {
        // Local path during thinking phase (no voice playing).
        let satz: Satz = Arc::default();
        let m = lauf(
            vec![laut(650), vec![0.0; 16 * 1100]],
            &satz,
            Regeln::default(),
            "[Schniefen]",
        );
        assert!(m.is_empty(), "{m:?}");

        // Scribe path during thinking phase (no voice playing).
        let (_dir, vault) = live_vault();
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: vec![laut(600), vec![0.0; 16 * 1100]].into(),
            ende: Arc::clone(&ende),
        });
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let erste: ScribePaar = (
            Box::new(LiveMockSchreiber {
                samples: 0,
                gebucht: 0,
                fehler_beim_senden: false,
                tx,
                teil: Some("[Schniefen]".into()),
                fertig: "…".into(),
            }),
            Box::new(LiveMockLeser { rx }),
        );
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            ende,
            Satz::default(),
            vault,
            Some(erste),
            || Box::pin(async { Err(HttpFehler::Unberechtigt) }),
            || Ok(Box::new(Text("lokal"))),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        assert!(sperre(&meldungen).is_empty(), "{:?}", sperre(&meldungen));
    }

    fn scribe_mit_sprechendem_tutor(
        teil: &str,
        fertig: &str,
        tutor_text: &str,
    ) -> (Vec<Meldung>, Arc<Abbruch>, f64) {
        let (_dir, vault) = live_vault();
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: vec![laut(600), vec![0.0; 16 * 1100]].into(),
            ende: Arc::clone(&ende),
        });
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let erste: ScribePaar = (
            Box::new(LiveMockSchreiber {
                samples: 0,
                gebucht: 0,
                fehler_beim_senden: false,
                tx,
                teil: Some(teil.into()),
                fertig: fertig.into(),
            }),
            Box::new(LiveMockLeser { rx }),
        );
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        let abbruch = Arc::new(Abbruch::mit_text(tutor_text.into()));
        let satz = Arc::new(Mutex::new(Some(Arc::clone(&abbruch))));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            ende,
            satz,
            vault.clone(),
            Some(erste),
            || Box::pin(async { Err(HttpFehler::Unberechtigt) }),
            || Ok(Box::new(Text("lokal"))),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        let m = std::mem::take(&mut *sperre(&meldungen));
        let kosten = lern_core::ki::stimme_stand(&vault, lern_core::ki::ANBIETER_ELEVENLABS)
            .unwrap()
            .ausgegeben_usd;
        (m, abbruch, kosten)
    }

    #[test]
    fn scribe_live_mode_falls_back_to_local_on_error_with_german_notice() {
        let (_dir, vault) = live_vault();
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: vec![laut(600), vec![0.0; 16 * 1100]].into(),
            ende: Arc::clone(&ende),
        });
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let erste: ScribePaar = (
            Box::new(LiveMockSchreiber {
                samples: 0,
                gebucht: 0,
                fehler_beim_senden: true,
                tx,
                teil: None,
                fertig: String::new(),
            }),
            Box::new(LiveMockLeser { rx }),
        );
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            ende,
            Satz::default(),
            vault,
            Some(erste),
            || Box::pin(async { Err(HttpFehler::KeineVerbindung("offline".into())) }),
            || Ok(Box::new(Text("Lokal verstanden"))),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        let m = sperre(&meldungen);
        assert!(
            m.iter().any(|x| matches!(
                x,
                Meldung::Hinweis { text } if text.contains("höre lokal")
            )),
            "{m:?}"
        );
        assert!(
            m.contains(&Meldung::Gehoert {
                text: "Lokal verstanden".into()
            }),
            "{m:?}"
        );
    }

    #[test]
    fn scribe_live_mode_switches_to_local_after_monthly_limit_is_reached() {
        let (_dir, vault) = live_vault();
        lern_core::ki::setze_grenze_stimme(
            &vault,
            lern_core::ki::ANBIETER_ELEVENLABS,
            lern_ki_http::scribe_kosten_usd(0.5),
        )
        .unwrap();
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: vec![
                laut(600),
                vec![0.0; 16 * 1100],
                laut(600),
                vec![0.0; 16 * 1100],
            ]
            .into(),
            ende: Arc::clone(&ende),
        });
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let erste: ScribePaar = (
            Box::new(LiveMockSchreiber {
                samples: 0,
                gebucht: 0,
                fehler_beim_senden: false,
                tx,
                teil: None,
                fertig: "Erster Beitrag".into(),
            }),
            Box::new(LiveMockLeser { rx }),
        );
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            ende,
            Satz::default(),
            vault,
            Some(erste),
            || Box::pin(async { unreachable!("Scribe darf nach Monatsgrenze nicht neu öffnen") }),
            || Ok(Box::new(Text("Lokal nach Grenze"))),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        let m = sperre(&meldungen);
        assert!(
            m.contains(&Meldung::Gehoert {
                text: "Erster Beitrag".into()
            }),
            "{m:?}"
        );
        assert!(
            m.iter().any(|x| matches!(
                x,
                Meldung::Hinweis { text }
                    if text.contains("Monatsgrenze") && text.contains("höre lokal")
            )),
            "{m:?}"
        );
        assert!(
            m.contains(&Meldung::Gehoert {
                text: "Lokal nach Grenze".into()
            }),
            "{m:?}"
        );
    }

    #[test]
    fn an_idle_scribe_session_that_the_server_closed_is_no_reason_to_listen_locally() {
        let (_dir, vault) = live_vault();
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: vec![laut(600), vec![0.0; 16 * 1100]].into(),
            ende: Arc::clone(&ende),
        });
        // The first session died while he was silent (15 s without audio).
        let (tx_alt, rx_alt) = tokio::sync::mpsc::unbounded_channel();
        tx_alt
            .send(Err(HttpFehler::KeineVerbindung(
                "insufficient_audio_activity".into(),
            )))
            .unwrap();
        let alt: ScribePaar = (
            Box::new(LiveMockSchreiber {
                samples: 0,
                gebucht: 0,
                fehler_beim_senden: false,
                tx: tx_alt,
                teil: None,
                fertig: String::new(),
            }),
            Box::new(LiveMockLeser { rx: rx_alt }),
        );
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            ende,
            Satz::default(),
            vault,
            Some(alt),
            || {
                Box::pin(async {
                    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
                    Ok((
                        Box::new(LiveMockSchreiber {
                            samples: 0,
                            gebucht: 0,
                            fehler_beim_senden: false,
                            tx,
                            teil: None,
                            fertig: "Von Scribe".into(),
                        }) as Box<dyn ScribeSchreiber>,
                        Box::new(LiveMockLeser { rx }) as Box<dyn ScribeLeser>,
                    ))
                })
            },
            || Ok(Box::new(Text("lokal"))),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        let m = sperre(&meldungen);
        assert!(
            !m.iter().any(|x| matches!(x, Meldung::Hinweis { .. })),
            "{m:?}"
        );
        assert!(
            m.contains(&Meldung::Gehoert {
                text: "Von Scribe".into()
            }),
            "{m:?}"
        );
    }

    #[test]
    fn scribe_fallback_failure_with_multiple_chunks_ends_cleanly_without_panic() {
        let (_dir, vault) = live_vault();
        let ende = Arc::new(AtomicBool::new(false));
        let aufnahme = Box::new(Stuecke {
            stuecke: vec![laut(600), laut(600), vec![0.0; 16 * 1100]].into(),
            ende: Arc::clone(&ende),
        });
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let erste: ScribePaar = (
            Box::new(LiveMockSchreiber {
                samples: 0,
                gebucht: 0,
                fehler_beim_senden: true,
                tx,
                teil: None,
                fertig: String::new(),
            }),
            Box::new(LiveMockLeser { rx }),
        );
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            ende.clone(),
            Satz::default(),
            vault,
            Some(erste),
            || Box::pin(async { Err(HttpFehler::KeineVerbindung("offline".into())) }),
            || Err(LIVE_OHNE_MODELL.into()),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        assert!(ende.load(Ordering::SeqCst));
        let m = sperre(&meldungen);
        assert!(
            m.iter()
                .any(|x| matches!(x, Meldung::Fehler { text } if text == LIVE_OHNE_MODELL)),
            "{m:?}"
        );
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn wait_extends_deadline_when_tempo_slows_mid_sentence() {
        let out = Arc::new(crate::lautsprecher::TestAusgabe::neu(1_000, 2.0).ohne_vorpuffer());
        let ton: Vec<f32> = (0..300).map(|i| (i as f32 * 0.2).sin() * 0.4).collect();
        out.gib(&ton);
        out.freigeben();

        let slot: Satz = Arc::default();
        let abbruch = Arc::new(Abbruch::mit_text(String::new()));
        *sperre(&slot) = Some(Arc::clone(&abbruch));
        let (weiter, _rx) = tokio::sync::oneshot::channel();

        let spiele_ausgabe = Arc::clone(&out);
        let abgespielt = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let abgespielt_klon = Arc::clone(&abgespielt);
        let spieler = std::thread::spawn(move || {
            for tick in 0..80 {
                if tick == 4 {
                    spiele_ausgabe.setze_tempo(0.5);
                }
                if spiele_ausgabe.uebrig() == 0 && !spiele_ausgabe.spielt() {
                    break;
                }
                let frames = spiele_ausgabe.spiele_frames(10);
                if frames.iter().any(|s| s.abs() > 1e-4) {
                    abgespielt_klon.fetch_add(frames.len(), Ordering::Relaxed);
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        });

        let tempo_out = Arc::clone(&out);
        warte_mit(
            &slot,
            &abbruch,
            out.as_ref(),
            weiter,
            Duration::from_millis(60),
            move || tempo_out.tempo(),
        );
        spieler.join().unwrap();

        let frames = abgespielt.load(Ordering::Relaxed);
        assert!(
            frames >= 380,
            "slowdown should play out the extended duration without cutting off at the initial 2x deadline: {frames}"
        );
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn vorlauf_abschliessen_ignores_consumed_cleared_and_stale_runs() {
        let vorlauf: Mutex<HashMap<(String, String), VorlaufEintrag>> = Mutex::default();
        let key = ("stimme".to_string(), "Hallo Welt.".to_string());
        let pcm = Arc::new(vec![1u8, 2, 3, 4]);

        // 1. stimme_sprich consumes the in-flight entry via remove().
        let (_tx1, rx1) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key.clone(), VorlaufEintrag::Laeuft { id: 1, rx: rx1 });
        assert!(sperre(&vorlauf).remove(&key).is_some());
        vorlauf_abschliessen(&vorlauf, &key, 1, &Ok(Arc::clone(&pcm)));
        assert!(
            sperre(&vorlauf).is_empty(),
            "consumed entry must not be written back as Fertig"
        );

        // 2. stimme_still / stop_session clears the map while synthesis is in flight.
        let (_tx2, rx2) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key.clone(), VorlaufEintrag::Laeuft { id: 2, rx: rx2 });
        sperre(&vorlauf).clear();
        vorlauf_abschliessen(&vorlauf, &key, 2, &Ok(Arc::clone(&pcm)));
        assert!(
            sperre(&vorlauf).is_empty(),
            "cleared entry must not be written back as Fertig"
        );

        // 3. A newer run for the same key is in flight; stale Ok or Err must not touch it.
        let (_tx3, rx3) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key.clone(), VorlaufEintrag::Laeuft { id: 3, rx: rx3 });
        vorlauf_abschliessen(&vorlauf, &key, 2, &Ok(Arc::clone(&pcm)));
        assert!(matches!(
            sperre(&vorlauf).get(&key),
            Some(VorlaufEintrag::Laeuft { id: 3, .. })
        ));
        vorlauf_abschliessen(&vorlauf, &key, 2, &Err("stale error".into()));
        assert!(matches!(
            sperre(&vorlauf).get(&key),
            Some(VorlaufEintrag::Laeuft { id: 3, .. })
        ));

        // 4. Matching active run transitions to Fertig on Ok and is removed on Err.
        vorlauf_abschliessen(&vorlauf, &key, 3, &Ok(Arc::clone(&pcm)));
        assert!(matches!(
            sperre(&vorlauf).get(&key),
            Some(VorlaufEintrag::Fertig(stored)) if Arc::ptr_eq(stored, &pcm)
        ));

        let key_err = ("stimme".to_string(), "Fehler.".to_string());
        let (_tx4, rx4) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key_err.clone(), VorlaufEintrag::Laeuft { id: 4, rx: rx4 });
        vorlauf_abschliessen(&vorlauf, &key_err, 4, &Err("tts failed".into()));
        assert!(!sperre(&vorlauf).contains_key(&key_err));
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn pruefe_live_nicht_stumm_blocks_during_active_written_exam() {
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        let state = AppState::default();
        assert!(pruefe_live_nicht_stumm(&state).is_ok());

        crate::open_vault(&state, dir.path()).unwrap();
        let vault = crate::aktueller_vault(&state).unwrap();
        let fach =
            lern_core::objekte::create(&vault, lern_core::objekte::Typ::Fach, "Physik", None)
                .unwrap();
        let fach_id = fach.id().unwrap().to_string();
        let entwurf = lern_core::altpruefung_import::ImportEntwurf {
            titel: "Quanten Klausur".into(),
            fach: fach_id,
            datum: None,
            pruefer: None,
            dauer_min: Some(90),
            hilfsmittel: Vec::new(),
            pdf_pfad: None,
            aufgespart: true,
            aufgaben: vec![lern_core::altpruefung_import::ImportAufgabe {
                nr: "1".into(),
                titel: "Tunneln".into(),
                punkte: 10.0,
                thema: None,
                pdf_seite: None,
                text: None,
            }],
        };
        let erg = crate::pruefung::import_speichern_von(&state, &entwurf).unwrap();
        assert!(pruefe_live_nicht_stumm(&state).is_ok());

        let probe_id = crate::pruefung::probe_starten_optionen_von(
            &state,
            &erg.id.to_string(),
            &lern_core::probepruefung::ProbeStartOptionen {
                limit_min: None,
                zeit_aktiv: false,
                schreib_modus: Some("app".into()),
                zwischen_korrektur: false,
                brett_id: None,
            },
        )
        .unwrap();
        let err = pruefe_live_nicht_stumm(&state).unwrap_err();
        assert!(err.contains("stummgeschaltet"), "{err}");

        crate::probe_abgeben_von(&state, &probe_id).unwrap();
        assert!(pruefe_live_nicht_stumm(&state).is_ok());
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn verwerfe_wach_drops_cached_stream_so_next_sentence_reopens() {
        let wach = Mutex::new(None);
        let mut geoeffnet = 0;
        halte_wach(&wach, || {
            geoeffnet += 1;
            Ok(1)
        });
        assert_eq!(*sperre(&wach), Some(1));
        verwerfe_wach(&wach);
        assert_eq!(*sperre(&wach), None);
        halte_wach(&wach, || {
            geoeffnet += 1;
            Ok(2)
        });
        assert_eq!(geoeffnet, 2);
        assert_eq!(*sperre(&wach), Some(2));
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn vorlauf_waechter_removes_only_matching_running_entry_on_drop() {
        let vorlauf: Mutex<HashMap<(String, String), VorlaufEintrag>> = Mutex::default();
        let key = ("stimme".to_string(), "Abgebrochener Satz.".to_string());

        // 1. Dropping the guard while Laeuft with matching id frees the slot (cancelled future).
        let (_tx1, rx1) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key.clone(), VorlaufEintrag::Laeuft { id: 10, rx: rx1 });
        {
            let _waechter = VorlaufWaechter {
                vorlauf: &vorlauf,
                schluessel: key.clone(),
                lauf_id: 10,
            };
        }
        assert!(
            sperre(&vorlauf).is_empty(),
            "cancelled pre-synthesis must release its slot"
        );

        // 2. Normal completion replaced Laeuft with Fertig: dropping the guard leaves Fertig intact.
        let pcm = Arc::new(vec![9u8, 8, 7, 6]);
        let (_tx2, rx2) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key.clone(), VorlaufEintrag::Laeuft { id: 11, rx: rx2 });
        {
            let _waechter = VorlaufWaechter {
                vorlauf: &vorlauf,
                schluessel: key.clone(),
                lauf_id: 11,
            };
            vorlauf_abschliessen(&vorlauf, &key, 11, &Ok(Arc::clone(&pcm)));
        }
        assert!(matches!(
            sperre(&vorlauf).get(&key),
            Some(VorlaufEintrag::Fertig(stored)) if Arc::ptr_eq(stored, &pcm)
        ));

        // 3. Stale guard for an older run id must never remove a newer Laeuft entry.
        let (_tx3, rx3) = tokio::sync::watch::channel(None);
        sperre(&vorlauf).insert(key.clone(), VorlaufEintrag::Laeuft { id: 12, rx: rx3 });
        {
            let _stale = VorlaufWaechter {
                vorlauf: &vorlauf,
                schluessel: key.clone(),
                lauf_id: 11,
            };
        }
        assert!(matches!(
            sperre(&vorlauf).get(&key),
            Some(VorlaufEintrag::Laeuft { id: 12, .. })
        ));
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn warte_vorlauf_aborts_immediately_on_barge_in_or_still_and_silences_tail() {
        // 1. Barge-in / stimme_still during rx wait aborts immediately and silences an auslauf tail.
        let slot: Satz = Arc::default();
        let alt = Arc::new(Abbruch::mit_text("Erster Satz.".into()));
        alt.auslauf.store(true, Ordering::SeqCst);
        *sperre(&slot) = Some(Arc::clone(&alt));

        let band = Band::neu();
        band.gib(&[1.0; 1_000]);
        let (_tx, rx) = tokio::sync::watch::channel::<Option<Result<Pcm16, String>>>(None);
        let slot_w = Arc::clone(&slot);
        let ausgabe_w = Arc::clone(&band) as Arc<dyn Ausgabe>;
        let lauf = tauri::async_runtime::spawn(async move {
            matches!(
                warte_vorlauf(&slot_w, Some(ausgabe_w), rx).await,
                VorlaufWarten::Abgebrochen
            )
        });
        // Wait until warte_vorlauf replaced `alt` with its own Abbruch in slot.
        while sperre(&slot).as_ref().is_some_and(|a| Arc::ptr_eq(a, &alt)) {
            std::thread::yield_now();
        }
        verstumme(&slot);
        assert!(
            warte_auf(lauf).unwrap(),
            "verstumme must abort rx wait immediately"
        );
        assert!(sperre(&slot).is_none());
        assert!(
            band.gestillt.load(Ordering::SeqCst),
            "silencing must stop an active handover tail"
        );

        // 2. Barge-in / stimme_still when slot started empty also aborts immediately.
        let leer_slot: Satz = Arc::default();
        let (_tx2, rx2) = tokio::sync::watch::channel::<Option<Result<Pcm16, String>>>(None);
        let slot_w2 = Arc::clone(&leer_slot);
        let lauf2 = tauri::async_runtime::spawn(async move {
            matches!(
                warte_vorlauf(&slot_w2, None, rx2).await,
                VorlaufWarten::Abgebrochen
            )
        });
        while !spricht(&leer_slot) {
            std::thread::yield_now();
        }
        verstumme(&leer_slot);
        assert!(warte_auf(lauf2).unwrap());
        assert!(!spricht(&leer_slot));

        // 3. A newer sentence replacing slot aborts the waiter without silencing the new sentence.
        let slot3: Satz = Arc::default();
        let band3 = Band::neu();
        band3.gib(&[0.5; 1_000]);
        let (_tx3, rx3) = tokio::sync::watch::channel::<Option<Result<Pcm16, String>>>(None);
        let slot_w3 = Arc::clone(&slot3);
        let ausgabe_w3 = Arc::clone(&band3) as Arc<dyn Ausgabe>;
        let lauf3 = tauri::async_runtime::spawn(async move {
            matches!(
                warte_vorlauf(&slot_w3, Some(ausgabe_w3), rx3).await,
                VorlaufWarten::Abgebrochen
            )
        });
        while !spricht(&slot3) {
            std::thread::yield_now();
        }
        let neu = Arc::new(Abbruch::mit_text("Neuer Satz.".into()));
        if let Some(prev) = sperre(&slot3).replace(Arc::clone(&neu)) {
            prev.setze();
        }
        assert!(warte_auf(lauf3).unwrap());
        assert!(
            !band3.gestillt.load(Ordering::SeqCst),
            "preempted waiter must not silence the newer sentence"
        );

        // 4. An abort arriving right after rx resolves still prevents sprich_mit_ton_erwartet from speaking.
        let slot4: Satz = Arc::default();
        let probe4 = Arc::new(Probe {
            abrufen: true,
            ..Probe::default()
        });
        let (tx4, rx4) = tokio::sync::watch::channel::<Option<Result<Pcm16, String>>>(None);
        tx4.send(Some(Ok(Arc::new(vec![0u8, 64, 0, 64])))).unwrap();
        let ausgabe4 = Arc::clone(&probe4) as Arc<dyn Ausgabe>;
        warte_auf(async {
            let ergebnis = warte_vorlauf(&slot4, Some(Arc::clone(&ausgabe4)), rx4).await;
            let VorlaufWarten::Fertig { guard, .. } = ergebnis else {
                panic!("expected Fertig");
            };
            verstumme(&slot4);
            let erwartet = Arc::clone(&guard.abbruch);
            let res = sprich_mit_ton_erwartet(
                &slot4,
                "Zu spät.".into(),
                move || Ok(ausgabe4),
                |mut ton, _| async move {
                    ton(&[0.5; 16]);
                    Ok(())
                },
                |_| {},
                Some(&erwartet),
            )
            .await;
            assert_eq!(res, Ok(()));
        });
        assert!(
            sperre(&probe4.gegeben).is_empty(),
            "aborted sentence must not queue samples after rx resolved"
        );
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn bounded_live_audio_channel_drops_excess_chunks_without_blocking_and_stops_on_close() {
        assert!(
            (64..=128).contains(&LIVE_AUDIO_KAPAZITAET),
            "bounded capacity must be within 64..=128, got {LIVE_AUDIO_KAPAZITAET}"
        );
        let (tx, mut rx) = tokio::sync::mpsc::channel(LIVE_AUDIO_KAPAZITAET);
        for i in 0..(LIVE_AUDIO_KAPAZITAET + 20) {
            assert!(
                sende_live_audio(&tx, vec![i as f32]),
                "overflow must drop chunk instead of failing or blocking"
            );
        }
        let mut empfangen = 0usize;
        while rx.try_recv().is_ok() {
            empfangen += 1;
        }
        assert_eq!(empfangen, LIVE_AUDIO_KAPAZITAET);

        drop(rx);
        assert!(
            !sende_live_audio(&tx, vec![0.0]),
            "closed receiver must signal capture thread to stop"
        );
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn scribe_reports_mikrofon_weg_even_when_audio_queue_is_full() {
        let (_dir, vault) = live_vault();
        let ende = Arc::new(AtomicBool::new(false));
        let mut stuecke = VecDeque::with_capacity(LIVE_AUDIO_KAPAZITAET + 21);
        stuecke.push_back(laut(600));
        for _ in 0..(LIVE_AUDIO_KAPAZITAET + 20) {
            stuecke.push_back(vec![0.0; 16]);
        }
        // Separate `ende` flag on Stuecke so exhausting the chunks keeps yielding empty buffers
        // until STUMM_NACH fires instead of mimicking a manual stop.
        let aufnahme = Box::new(Stuecke {
            stuecke,
            ende: Arc::new(AtomicBool::new(false)),
        });
        let meldungen: Arc<Mutex<Vec<Meldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let ende_wartet = Arc::clone(&ende);
        let erkennung: Erkennung = Box::new(|r: &[f32]| r.iter().any(|s| s.abs() > 0.1));
        warte_auf(hoere_scribe(
            aufnahme,
            Regeln::default(),
            erkennung,
            Arc::clone(&ende),
            Satz::default(),
            vault,
            None,
            move || {
                let ende_wartet = Arc::clone(&ende_wartet);
                Box::pin(async move {
                    // Stall Scribe opening until the bounded queue overflows and STUMM_NACH ends
                    // the capture thread.
                    let frist = std::time::Instant::now() + Duration::from_secs(2);
                    while !ende_wartet.load(Ordering::SeqCst) && std::time::Instant::now() < frist {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
                    Ok((
                        Box::new(LiveMockSchreiber {
                            samples: 0,
                            gebucht: 0,
                            fehler_beim_senden: false,
                            tx,
                            teil: None,
                            fertig: String::new(),
                        }) as Box<dyn ScribeSchreiber>,
                        Box::new(LiveMockLeser { rx }) as Box<dyn ScribeLeser>,
                    ))
                })
            },
            || Ok(Box::new(Text("lokal"))),
            Box::new(move |m| sperre(&m_klon).push(m)),
        ));
        assert!(ende.load(Ordering::SeqCst));
        let m = sperre(&meldungen);
        assert!(
            m.iter()
                .any(|x| matches!(x, Meldung::Fehler { text } if text == MIKROFON_WEG)),
            "expected MIKROFON_WEG despite full audio_tx queue, got {m:?}"
        );
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn vorlauf_fehlgeschlagen_barge_in_silences_tail_and_skips_device_open() {
        // 1. Barge-in after VorlaufWarten::Fehlgeschlagen: sprich_mit_ton_erwartet must not call
        // oeffne(), and dropping the guard must silence the previous sentence's auslauf tail.
        let slot: Satz = Arc::default();
        let alt = Arc::new(Abbruch::mit_text("Erster Satz.".into()));
        alt.auslauf.store(true, Ordering::SeqCst);
        *sperre(&slot) = Some(alt);

        let band = Band::neu();
        band.gib(&[1.0; 1_000]);
        let (tx, rx) = tokio::sync::watch::channel::<Option<Result<Pcm16, String>>>(None);
        tx.send(Some(Err("vorlauf fehlgeschlagen".into()))).unwrap();

        let geoeffnet = Arc::new(AtomicBool::new(false));
        let geoeffnet_klon = Arc::clone(&geoeffnet);
        warte_auf(async {
            let ergebnis =
                warte_vorlauf(&slot, Some(Arc::clone(&band) as Arc<dyn Ausgabe>), rx).await;
            let VorlaufWarten::Fehlgeschlagen { guard } = ergebnis else {
                panic!("expected Fehlgeschlagen");
            };
            verstumme(&slot);
            let erwartet = Arc::clone(&guard.abbruch);
            let res = sprich_mit_ton_erwartet(
                &slot,
                "Ersatzsatz.".into(),
                move || {
                    geoeffnet_klon.store(true, Ordering::SeqCst);
                    Err("darf nach Abbruch nicht geoeffnet werden".into())
                },
                |_, _| async move { Ok(()) },
                |_| {},
                Some(&erwartet),
            )
            .await;
            assert_eq!(res, Ok(()));
            drop(guard);
        });
        assert!(
            !geoeffnet.load(Ordering::SeqCst),
            "aborted sentence must not open a new output device"
        );
        assert!(
            band.gestillt.load(Ordering::SeqCst),
            "dropping SatzSlotGuard after verstumme must silence the auslauf tail"
        );

        // 2. Early error return after Fehlgeschlagen + verstumme (without reaching
        // sprich_mit_ton_erwartet) also silences the auslauf tail on guard drop.
        let slot2: Satz = Arc::default();
        let alt2 = Arc::new(Abbruch::mit_text("Satz eins.".into()));
        alt2.auslauf.store(true, Ordering::SeqCst);
        *sperre(&slot2) = Some(alt2);
        let band2 = Band::neu();
        band2.gib(&[1.0; 1_000]);
        let (tx2, rx2) = tokio::sync::watch::channel::<Option<Result<Pcm16, String>>>(None);
        tx2.send(Some(Err("vorlauf fehlgeschlagen".into())))
            .unwrap();
        warte_auf(async {
            let VorlaufWarten::Fehlgeschlagen { guard } =
                warte_vorlauf(&slot2, Some(Arc::clone(&band2) as Arc<dyn Ausgabe>), rx2).await
            else {
                panic!("expected Fehlgeschlagen");
            };
            verstumme(&slot2);
            drop(guard);
        });
        assert!(band2.gestillt.load(Ordering::SeqCst));
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn wiedergabe_aktiv_tracks_live_session_and_active_speech() {
        let state = LiveState::default();
        assert!(!state.wiedergabe_aktiv());
        assert!(!state.ausgabe_offen());

        let ende = Arc::new(AtomicBool::new(false));
        *sperre(&state.ende) = Some(Arc::clone(&ende));
        assert!(state.wiedergabe_aktiv());
        ende.store(true, Ordering::SeqCst);
        assert!(!state.wiedergabe_aktiv());

        let abbruch = Arc::new(Abbruch::mit_text("Test".into()));
        *sperre(&state.satz) = Some(abbruch);
        assert!(state.wiedergabe_aktiv());
        verstumme(&state.satz);
        assert!(!state.wiedergabe_aktiv());
    }

    #[cfg(feature = "sprache")]
    fn pausierte_test_ausgabe() -> Arc<crate::lautsprecher::TestAusgabe> {
        let out = Arc::new(crate::lautsprecher::TestAusgabe::neu(16_000, 1.0).ohne_vorpuffer());
        out.gib(&[0.4; 16_000]);
        assert!(out.spiele_frames(160).iter().any(|&s| s.abs() > 0.1));
        out.pausiere(true);
        assert!(out.pausiert());
        assert!(out.uebrig() > 0);
        out
    }

    #[cfg(feature = "sprache")]
    fn pruefe_synchron_stumm(
        out: &crate::lautsprecher::TestAusgabe,
        dauer: Duration,
        kontext: &str,
    ) {
        assert!(
            dauer < Duration::from_millis(1),
            "{kontext} took {dauer:?}, expected < 1 ms"
        );
        assert_eq!(
            out.uebrig(),
            0,
            "{kontext}: buffer must be empty synchronously"
        );
        assert!(
            !out.pausiert(),
            "{kontext}: pause must be cleared atomically"
        );
        assert!(
            out.spiele_frames(256).iter().all(|&s| s == 0.0),
            "{kontext}: 0 samples may play after stop"
        );
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn verstumme_silences_and_unpauses_test_ausgabe_synchronously_under_1ms() {
        let slot: Satz = Arc::default();
        let out = Arc::new(crate::lautsprecher::TestAusgabe::neu(16_000, 1.0).ohne_vorpuffer());
        let (bereit_tx, bereit_rx) = tokio::sync::oneshot::channel::<()>();
        let (freigabe_tx, freigabe_rx) = tokio::sync::oneshot::channel::<()>();
        let a = Arc::clone(&out);
        let slot_lauf = Arc::clone(&slot);
        let lauf = tauri::async_runtime::spawn(async move {
            sprich_mit(
                &slot_lauf,
                "Ein langer Satz.".into(),
                move || Ok(a as Arc<dyn Ausgabe>),
                |mut ton, _| async move {
                    ton(&[0.4; 16_000]);
                    let _ = bereit_tx.send(());
                    let _ = freigabe_rx.await;
                    Ok(())
                },
            )
            .await
        });
        warte_auf(bereit_rx).unwrap();
        assert!(out.spiele_frames(160).iter().any(|&s| s.abs() > 0.1));
        out.pausiere(true);
        assert!(out.pausiert());
        assert!(out.uebrig() > 0);

        let start = std::time::Instant::now();
        verstumme(&slot);
        pruefe_synchron_stumm(&out, start.elapsed(), "verstumme");
        assert!(!spricht(&slot));

        let _ = freigabe_tx.send(());
        assert_eq!(warte_auf(lauf).unwrap(), Ok(()));
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn stimme_still_and_stop_session_silence_paused_wach_without_satz_slot() {
        for (name, stopp) in [
            ("stimme_still_state", stimme_still_state as fn(&LiveState)),
            ("stop_session", stop_session as fn(&LiveState)),
        ] {
            let state = LiveState::default();
            let out = pausierte_test_ausgabe();
            *sperre(&state.wach) = Some(Arc::clone(&out) as Arc<dyn Ausgabe>);
            assert!(sperre(&state.satz).is_none());

            let start = std::time::Instant::now();
            stopp(&state);
            pruefe_synchron_stumm(&out, start.elapsed(), name);
        }
    }

    #[cfg(feature = "sprache")]
    #[test]
    fn failed_sentence_does_not_silence_newer_sentence_in_slot() {
        // 1) A failed sentence that still owns the slot silences its output and clears the slot.
        let slot: Satz = Arc::default();
        let out = Arc::new(crate::lautsprecher::TestAusgabe::neu(16_000, 1.0).ohne_vorpuffer());
        let a = Arc::clone(&out);
        let res = warte_auf(sprich_mit(
            &slot,
            "Kaputter Satz.".into(),
            move || Ok(a as Arc<dyn Ausgabe>),
            |mut ton, _| async move {
                ton(&[0.4; 4_000]);
                Err("fehler".into())
            },
        ));
        assert_eq!(res, Err("fehler".into()));
        assert_eq!(out.uebrig(), 0);
        assert!(sperre(&slot).is_none());

        // 2) If a newer sentence already took the slot and queued audio, the older sentence's error
        // path must not silence the newer sentence or clear its slot.
        let folgesatz = Arc::new(Abbruch::mit_text_und_ausgabe(
            "Folgesatz.".into(),
            Arc::clone(&out) as Arc<dyn Ausgabe>,
        ));
        let slot_swap = Arc::clone(&slot);
        let out_swap = Arc::clone(&out);
        let folgesatz_swap = Arc::clone(&folgesatz);
        let a2 = Arc::clone(&out);
        let res2 = warte_auf(sprich_mit(
            &slot,
            "Alter Satz.".into(),
            move || Ok(a2 as Arc<dyn Ausgabe>),
            move |_ton, _| async move {
                *sperre(&slot_swap) = Some(folgesatz_swap);
                out_swap.gib(&[0.5; 4_000]);
                Err("abbruch-fehler".into())
            },
        ));
        assert_eq!(res2, Err("abbruch-fehler".into()));
        assert_eq!(
            out.uebrig(),
            4_000,
            "failed older sentence must not silence the newer sentence's audio"
        );
        assert!(
            sperre(&slot)
                .as_ref()
                .is_some_and(|a| Arc::ptr_eq(a, &folgesatz)),
            "slot must still hold the newer sentence"
        );
    }

    #[test]
    fn elevenlabs_client_cache_reuses_same_key_and_invalidates_on_change() {
        let state = LiveState::default();
        let a = elevenlabs_aus_cache(&state, "xi-key-1").unwrap();
        let b = elevenlabs_aus_cache(&state, "xi-key-1").unwrap();
        assert!(Arc::ptr_eq(&a, &b));
        let c = elevenlabs_aus_cache(&state, "xi-key-2").unwrap();
        assert!(!Arc::ptr_eq(&a, &c));
    }
}
