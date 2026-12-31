//! Speech as Tauri commands: one recording at a time, turned into text on this machine. The audio
//! lives in memory between `sprache_start` and the end of `sprache_stopp` and is written nowhere;
//! only the text leaves here. The work itself is in `lern_sprache`, the device in `mikrofon`.

use std::collections::BTreeMap;
#[cfg(feature = "sprache")]
use std::future::Future;
#[cfg(feature = "sprache")]
use std::path::{Path, PathBuf};
#[cfg(feature = "sprache")]
use std::pin::Pin;
#[cfg(feature = "sprache")]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(feature = "sprache")]
use std::sync::{Arc, Mutex};
#[cfg(feature = "sprache")]
use std::time::Duration;

use lern_core::ki::{self, StimmeStand, ANBIETER_ELEVENLABS, ANBIETER_GEMINI_LIVE};
use lern_core::notizen::{self, NotizSeite};
#[cfg(feature = "sprache")]
use lern_core::Vault;
#[cfg(feature = "sprache")]
use lern_ki_http::{AbrufFehler, Gehoert, HttpFehler, ScribeEmpfaenger, ScribeSender, TutorFehler};
#[cfg(feature = "sprache")]
use lern_sprache::modell::{self, ModellDatei};
#[cfg(feature = "sprache")]
use lern_sprache::{audio, aufschreiben, Erkenner};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

#[cfg(feature = "sprache")]
use crate::mikrofon::SystemMikrofon;
#[cfg(feature = "sprache")]
use crate::sicherung::daten_ordner;
use crate::{aktueller_vault, AppState};

#[cfg(not(feature = "sprache"))]
pub const NICHT_EINGEBAUT: &str = "Spracherkennung ist in diesem Build nicht eingebaut.";

/// Ten minutes hold about 120 MB and take as long again to write down on a laptop. The window
/// stops a recording at this limit, the buffer takes no more anyway.
#[cfg(feature = "sprache")]
pub const MAX_SEKUNDEN: u32 = 600;

#[cfg(feature = "sprache")]
pub const OHNE_MODELL: &str =
    "Das Sprachmodell fehlt. Lade es einmal unter Einstellungen › Sprache.";
#[cfg(feature = "sprache")]
pub const NICHTS_GEHOERT: &str =
    "Ich habe nichts gehört. Prüfe, ob das Mikrofon an ist und die App es benutzen darf.";
#[cfg(feature = "sprache")]
const LAEUFT_SCHON: &str = "Es läuft schon eine Aufnahme.";
#[cfg(feature = "sprache")]
const KEINE_AUFNAHME: &str = "Es läuft keine Aufnahme.";

/// What a microphone delivered: mono at its own rate.
#[cfg(feature = "sprache")]
pub struct Aufgenommen {
    pub mono: Vec<f32>,
    pub rate: u32,
}

/// The seam to the hardware, so all of this runs in tests without a device.
#[cfg(feature = "sprache")]
pub trait Mikrofon: Send + Sync {
    /// Recording has begun when this returns; the error is a sentence for the learner.
    fn starte(&self) -> Result<Box<dyn Aufnahme>, String>;
}

/// A running recording. Dropping it ends it and frees the device without a result.
#[cfg(feature = "sprache")]
pub trait Aufnahme: Send {
    fn beende(self: Box<Self>) -> Aufgenommen;
    /// What came in since the last call, while the recording goes on (the live mode, 0.6.5).
    fn nimm(&mut self) -> Aufgenommen;
    /// If the source ended on its own (e.g. an audio helper crashed or hit EOF), says why.
    fn fehler(&self) -> Option<String> {
        None
    }
}

/// Where speech recognition runs on this device: locally, via ElevenLabs Scribe, or Gemini Transcribe.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HoerenWeg {
    #[default]
    Lokal,
    #[serde(rename = "elevenlabs")]
    ElevenLabs,
    GeminiTranscribeBatch,
    GeminiTranscribeLive,
}

#[cfg(feature = "sprache")]
pub(crate) const GEMINI_TRANSCRIBE_NICHT_VERFUEGBAR: &str =
    "Gemini Transcribe ist noch nicht verbunden. Bitte wähle in den Einstellungen Lokal oder ElevenLabs.";

#[cfg(feature = "sprache")]
impl HoerenWeg {
    pub(crate) fn ist_gemini_transcribe(self) -> bool {
        matches!(
            self,
            Self::GeminiTranscribeBatch | Self::GeminiTranscribeLive
        )
    }
}

/// Rejects unconnected Gemini Transcribe variants early with a clear error instead of requiring
/// a local model or silently falling back.
#[cfg(feature = "sprache")]
pub(crate) fn pruefe_hoeren_weg(weg: HoerenWeg) -> Result<(), String> {
    if weg.ist_gemini_transcribe() {
        return Err(GEMINI_TRANSCRIBE_NICHT_VERFUEGBAR.to_string());
    }
    Ok(())
}

/// Messages sent while dictating (`sprache_start`): live transcript or German fallback notice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "lowercase")]
pub enum DiktatMeldung {
    Teil { text: String },
    Hinweis { text: String },
}

#[cfg(feature = "sprache")]
pub(crate) type ScribeFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Sending half of a Scribe session, abstracted so dictation and live mode run in tests without a socket.
#[cfg(feature = "sprache")]
pub(crate) trait ScribeSchreiber: Send {
    fn sende<'a>(
        &'a mut self,
        pcm: &'a [f32],
        fertig: bool,
    ) -> ScribeFuture<'a, Result<(), HttpFehler>>;
    fn buche(&mut self, vault: &Vault) -> Result<(), TutorFehler>;
    fn schliesse(self: Box<Self>) -> ScribeFuture<'static, Result<(), HttpFehler>>;
}

/// Receiving half of a Scribe session.
#[cfg(feature = "sprache")]
pub(crate) trait ScribeLeser: Send {
    fn naechstes(&mut self) -> ScribeFuture<'_, Result<Option<Gehoert>, HttpFehler>>;
}

#[cfg(feature = "sprache")]
impl ScribeSchreiber for ScribeSender {
    fn sende<'a>(
        &'a mut self,
        pcm: &'a [f32],
        fertig: bool,
    ) -> ScribeFuture<'a, Result<(), HttpFehler>> {
        Box::pin(ScribeSender::sende(self, pcm, fertig))
    }

    fn buche(&mut self, vault: &Vault) -> Result<(), TutorFehler> {
        ScribeSender::buche(self, vault)
    }

    fn schliesse(self: Box<Self>) -> ScribeFuture<'static, Result<(), HttpFehler>> {
        Box::pin(ScribeSender::schliesse(*self))
    }
}

#[cfg(feature = "sprache")]
impl ScribeLeser for ScribeEmpfaenger {
    fn naechstes(&mut self) -> ScribeFuture<'_, Result<Option<Gehoert>, HttpFehler>> {
        Box::pin(ScribeEmpfaenger::naechstes(self))
    }
}

#[cfg(feature = "sprache")]
pub(crate) fn scribe_hinweis(grund: &str) -> String {
    format!("ElevenLabs Scribe nicht verfügbar ({grund}) – höre lokal.")
}

#[cfg(feature = "sprache")]
pub(crate) fn verbinde_text(fertig: &str, teil: &str) -> String {
    let a = fertig.trim();
    let b = teil.trim();
    match (a.is_empty(), b.is_empty()) {
        (true, true) => String::new(),
        (true, false) => b.to_string(),
        (false, true) => a.to_string(),
        (false, false) => format!("{a} {b}"),
    }
}

#[cfg(feature = "sprache")]
pub(crate) fn haenge_text_an(ziel: &mut String, neu: &str) {
    let n = neu.trim();
    if n.is_empty() {
        return;
    }
    if !ziel.is_empty() {
        ziel.push(' ');
    }
    ziel.push_str(n);
}

/// Resolves with `true` after `dauer` (without pulling in `tokio/time`).
#[cfg(feature = "sprache")]
pub(crate) fn wecker(dauer: Duration) -> tokio::sync::oneshot::Receiver<()> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        std::thread::sleep(dauer);
        let _ = tx.send(());
    });
    rx
}

/// Checks vault, device, monthly limit and ElevenLabs key before opening Scribe.
#[cfg(feature = "sprache")]
pub(crate) async fn vorbereite_scribe(
    app: &tauri::AppHandle,
    app_state: &AppState,
) -> Result<(lern_ki_http::ElevenLabs, Vault), String> {
    let vault = aktueller_vault(app_state)?;
    ki::geraet(&vault).map_err(|e| e.to_string())?;
    ki::pruefe_stimme(&vault, ANBIETER_ELEVENLABS, 0.0).map_err(|e| e.to_string())?;
    let client = crate::live::elevenlabs(app).await?;
    Ok((client, vault))
}

/// The subject words of the lesson open now, as a hint to Scribe (0.8.14, ST1). They cost extra,
/// so only with his switch `an` (Einstellungen › Sprache, off by default). A vault that cannot
/// be read hears without them.
#[cfg(feature = "sprache")]
pub(crate) fn fachwoerter(vault: &Vault, an: bool) -> Vec<String> {
    use lern_core::fachwoerter as f;
    if !an {
        return Vec::new();
    }
    let fach = f::aktives_fach(vault, chrono::Local::now().fixed_offset());
    f::fachwoerter(vault, fach.as_deref()).unwrap_or_default()
}

#[cfg(feature = "sprache")]
#[derive(Debug)]
enum DiktatBefehl {
    Fertig,
    Abbruch,
}

#[cfg(feature = "sprache")]
#[derive(Debug, PartialEq)]
pub(crate) enum ScribeDiktatEnde {
    Text(String),
    LokalRueckfall { pcm: Vec<f32>, bisher: String },
}

#[cfg(feature = "sprache")]
struct ScribeDiktat {
    befehl: Option<tokio::sync::oneshot::Sender<DiktatBefehl>>,
    ergebnis: tokio::sync::oneshot::Receiver<ScribeDiktatEnde>,
}

#[cfg(feature = "sprache")]
enum LaufendeAufnahme {
    Startet,
    Lokal(Box<dyn Aufnahme>),
    Scribe(ScribeDiktat),
}

#[cfg(feature = "sprache")]
enum AufnahmeEnde {
    Text(String),
    Lokal { pcm: Vec<f32>, bisher: String },
}

#[cfg(feature = "sprache")]
const MAX_SAMPLES: usize = MAX_SEKUNDEN as usize * 16_000;

#[cfg(all(feature = "sprache", not(test)))]
pub(crate) const SCRIBE_COMMIT_FRIST: Duration = Duration::from_secs(4);
#[cfg(all(feature = "sprache", test))]
pub(crate) const SCRIBE_COMMIT_FRIST: Duration = Duration::from_millis(250);

#[cfg(feature = "sprache")]
const SCRIBE_AUDIO_KAPAZITAET: usize = 64;
#[cfg(all(feature = "sprache", not(test)))]
const SCRIBE_SENDE_FRIST: Duration = Duration::from_secs(15);
#[cfg(all(feature = "sprache", test))]
const SCRIBE_SENDE_FRIST: Duration = Duration::from_millis(120);

/// Sends one 16 kHz chunk into the bounded dictation queue. Returns `false` once the receiver
/// is gone so the microphone thread can stop immediately; drops chunks when the queue is full.
#[cfg(feature = "sprache")]
fn schiebe_audio_stueck(tx: &tokio::sync::mpsc::Sender<Vec<f32>>, pcm: Vec<f32>) -> bool {
    match tx.try_send(pcm) {
        Ok(()) | Err(tokio::sync::mpsc::error::TrySendError::Full(_)) => true,
        Err(tokio::sync::mpsc::error::TrySendError::Closed(_)) => false,
    }
}

#[cfg(feature = "sprache")]
async fn sende_mit_frist(
    schreiber: &mut dyn ScribeSchreiber,
    pcm: &[f32],
    fertig: bool,
    frist: Duration,
) -> Result<(), String> {
    match tokio::time::timeout(frist, schreiber.sende(pcm, fertig)).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("Zeitüberschreitung beim Senden".to_string()),
    }
}

/// Streams microphone audio to Scribe while keeping a PCM copy in RAM for a seamless local
/// fallback if Scribe fails mid-dictation.
#[cfg(feature = "sprache")]
fn starte_scribe_diktat(
    mut aufnahme: Box<dyn Aufnahme>,
    mut schreiber: Box<dyn ScribeSchreiber>,
    mut leser: Box<dyn ScribeLeser>,
    vault: Vault,
    mut melde: Box<dyn FnMut(DiktatMeldung) + Send>,
) -> ScribeDiktat {
    let (befehl_tx, mut befehl_rx) = tokio::sync::oneshot::channel();
    let (ergebnis_tx, ergebnis_rx) = tokio::sync::oneshot::channel();
    let gestoppt = Arc::new(AtomicBool::new(false));
    let (audio_tx, mut audio_rx) = tokio::sync::mpsc::channel::<Vec<f32>>(SCRIBE_AUDIO_KAPAZITAET);

    let gestoppt_mikro = Arc::clone(&gestoppt);
    std::thread::spawn(move || {
        while !gestoppt_mikro.load(Ordering::SeqCst) {
            let a = aufnahme.nimm();
            if !a.mono.is_empty()
                && !schiebe_audio_stueck(&audio_tx, audio::auf_16k(&a.mono, a.rate))
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        let rest = aufnahme.beende();
        if !rest.mono.is_empty() {
            let _ = schiebe_audio_stueck(&audio_tx, audio::auf_16k(&rest.mono, rest.rate));
        }
    });

    tauri::async_runtime::spawn(async move {
        let mut pcm_puffer: Vec<f32> = Vec::new();
        let mut fertig_text = String::new();
        let mut letztes_teil = String::new();
        let mut fehler = false;

        let ende_befehl = loop {
            tokio::select! {
                befehl = &mut befehl_rx => break befehl.unwrap_or(DiktatBefehl::Abbruch),
                stueck = audio_rx.recv() => {
                    let Some(pcm) = stueck else {
                        break DiktatBefehl::Fertig;
                    };
                    let platz = MAX_SAMPLES.saturating_sub(pcm_puffer.len());
                    if platz > 0 {
                        let nehmen = pcm.len().min(platz);
                        pcm_puffer.extend_from_slice(&pcm[..nehmen]);
                    }
                    if !fehler {
                        if let Err(grund) = sende_mit_frist(
                            schreiber.as_mut(),
                            &pcm,
                            false,
                            SCRIBE_SENDE_FRIST,
                        )
                        .await
                        {
                            fehler = true;
                            melde(DiktatMeldung::Hinweis { text: scribe_hinweis(&grund) });
                        }
                    }
                }
                g = leser.naechstes(), if !fehler => {
                    match g {
                        Ok(Some(Gehoert::Teil(t))) => {
                            letztes_teil = t;
                            melde(DiktatMeldung::Teil { text: verbinde_text(&fertig_text, &letztes_teil) });
                        }
                        Ok(Some(Gehoert::Fertig { text, .. })) => {
                            haenge_text_an(&mut fertig_text, &text);
                            letztes_teil.clear();
                            melde(DiktatMeldung::Teil { text: fertig_text.clone() });
                        }
                        Ok(None) => {
                            fehler = true;
                            melde(DiktatMeldung::Hinweis {
                                text: scribe_hinweis("Verbindung unerwartet beendet"),
                            });
                        }
                        Err(e) => {
                            fehler = true;
                            melde(DiktatMeldung::Hinweis { text: scribe_hinweis(&e.to_string()) });
                        }
                    }
                }
            }
        };

        gestoppt.store(true, Ordering::SeqCst);
        if matches!(ende_befehl, DiktatBefehl::Abbruch) {
            let _ = schreiber.buche(&vault);
            if !fehler {
                let _ = tokio::time::timeout(SCRIBE_SENDE_FRIST, schreiber.schliesse()).await;
            }
            return;
        }

        // Collect the final microphone buffer after `aufnahme.beende()`.
        let mut rest = Vec::new();
        while let Some(pcm) = audio_rx.recv().await {
            let platz = MAX_SAMPLES.saturating_sub(pcm_puffer.len());
            if platz > 0 {
                let nehmen = pcm.len().min(platz);
                pcm_puffer.extend_from_slice(&pcm[..nehmen]);
            }
            rest.extend_from_slice(&pcm);
        }

        if !fehler {
            if let Err(grund) =
                sende_mit_frist(schreiber.as_mut(), &rest, true, SCRIBE_SENDE_FRIST).await
            {
                fehler = true;
                melde(DiktatMeldung::Hinweis {
                    text: scribe_hinweis(&grund),
                });
            }
        }

        if !fehler {
            let mut frist = wecker(SCRIBE_COMMIT_FRIST);
            loop {
                tokio::select! {
                    _ = &mut frist => break,
                    g = leser.naechstes() => match g {
                        Ok(Some(Gehoert::Teil(t))) => {
                            letztes_teil = t;
                            melde(DiktatMeldung::Teil { text: verbinde_text(&fertig_text, &letztes_teil) });
                        }
                        Ok(Some(Gehoert::Fertig { text, .. })) => {
                            haenge_text_an(&mut fertig_text, &text);
                            letztes_teil.clear();
                            break;
                        }
                        Ok(None) => break,
                        Err(e) => {
                            fehler = true;
                            melde(DiktatMeldung::Hinweis { text: scribe_hinweis(&e.to_string()) });
                            break;
                        }
                    }
                }
            }
        }

        // Book whatever audio was sent (even if the monthly limit is now crossed, the result is ours).
        let _ = schreiber.buche(&vault);
        if !fehler {
            let _ = tokio::time::timeout(SCRIBE_SENDE_FRIST, schreiber.schliesse()).await;
        }

        let bisher = verbinde_text(&fertig_text, &letztes_teil);
        let ausgang = if fehler {
            ScribeDiktatEnde::LokalRueckfall {
                pcm: pcm_puffer,
                bisher,
            }
        } else {
            ScribeDiktatEnde::Text(bisher)
        };
        let _ = ergebnis_tx.send(ausgang);
    });

    ScribeDiktat {
        befehl: Some(befehl_tx),
        ergebnis: ergebnis_rx,
    }
}

#[cfg(feature = "sprache")]
type FeedbackErkenner = Option<(
    modell::ModellVariante,
    PathBuf,
    Box<dyn lern_sprache::Erkenner + Send>,
)>;

#[cfg(feature = "sprache")]
pub struct SpracheState {
    pub(crate) mikrofon: Box<dyn Mikrofon>,
    laufend: Mutex<Option<LaufendeAufnahme>>,
    /// The voice feedback (SF1), a stream of its own beside dictation and the live mode.
    feedback: Mutex<Option<Box<dyn Aufnahme>>>,
    /// Reused across voice-feedback cuts so the local model is not reloaded from disk on every cut.
    feedback_erkenner: Arc<Mutex<FeedbackErkenner>>,
    /// Set while the model is being fetched; storing `true` in it cancels that.
    laden: Mutex<Option<Arc<AtomicBool>>>,
}

#[cfg(feature = "sprache")]
impl SpracheState {
    fn mit(mikrofon: impl Mikrofon + 'static) -> Self {
        Self {
            mikrofon: Box::new(mikrofon),
            laufend: Mutex::new(None),
            feedback: Mutex::new(None),
            feedback_erkenner: Arc::new(Mutex::new(None)),
            laden: Mutex::new(None),
        }
    }

    /// Stops any active dictation, voice-feedback recording, and model download.
    pub(crate) fn alle_abbrechen(&self) {
        abbrechen(self);
        // Drop outside the lock so joining the audio teardown thread never stalls callers.
        let feedback = sperre(&self.feedback).take();
        drop(feedback);
        if let Some(abbruch) = sperre(&self.laden).as_ref() {
            abbruch.store(true, Ordering::Relaxed);
        }
    }
}

#[cfg(feature = "sprache")]
impl Default for SpracheState {
    fn default() -> Self {
        Self::mit(SystemMikrofon)
    }
}

#[cfg(not(feature = "sprache"))]
#[derive(Default)]
pub struct SpracheState(());

#[cfg(not(feature = "sprache"))]
impl SpracheState {
    pub(crate) fn alle_abbrechen(&self) {}
}

#[cfg(feature = "sprache")]
fn sperre<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Checks the model first: a recording that cannot be written down must not even begin.
#[cfg(feature = "sprache")]
pub fn starten(
    state: &SpracheState,
    ordner: &Path,
    variante: &modell::ModellVariante,
) -> Result<(), String> {
    if !variante.vorhanden(ordner) {
        return Err(OHNE_MODELL.to_string());
    }
    let mut laufend = sperre(&state.laufend);
    if laufend.is_some() {
        return Err(LAEUFT_SCHON.to_string());
    }
    *laufend = Some(LaufendeAufnahme::Lokal(state.mikrofon.starte()?));
    Ok(())
}

/// Ends a running recording (local or Scribe) and returns either the finished Scribe text or the
/// PCM buffer (plus any text Scribe already delivered) for local recognition.
#[cfg(feature = "sprache")]
async fn aufnahme_beenden(state: &SpracheState) -> Result<AufnahmeEnde, String> {
    let laufend = sperre(&state.laufend).take().ok_or(KEINE_AUFNAHME)?;
    match laufend {
        LaufendeAufnahme::Startet => Err(KEINE_AUFNAHME.to_string()),
        LaufendeAufnahme::Lokal(a) => {
            let a = a.beende();
            Ok(AufnahmeEnde::Lokal {
                pcm: audio::auf_16k(&a.mono, a.rate),
                bisher: String::new(),
            })
        }
        LaufendeAufnahme::Scribe(mut s) => {
            if let Some(tx) = s.befehl.take() {
                let _ = tx.send(DiktatBefehl::Fertig);
            }
            match s.ergebnis.await.map_err(|_| NICHTS_GEHOERT.to_string())? {
                ScribeDiktatEnde::Text(t) => Ok(AufnahmeEnde::Text(t)),
                ScribeDiktatEnde::LokalRueckfall { pcm, bisher } => {
                    Ok(AufnahmeEnde::Lokal { pcm, bisher })
                }
            }
        }
    }
}

/// Runs local recognition in a blocking worker; if the local model is missing or fails, preserves
/// whatever Scribe already transcribed instead of losing the dictation.
#[cfg(feature = "sprache")]
async fn lokal_oder_bisher<F>(
    variante: modell::ModellVariante,
    ordner: PathBuf,
    bisher: String,
    erkenne: F,
) -> Result<String, String>
where
    F: FnOnce(modell::ModellVariante, PathBuf) -> Result<String, String> + Send + 'static,
{
    if !variante.vorhanden(&ordner) {
        return if !bisher.trim().is_empty() {
            Ok(bisher)
        } else {
            Err(OHNE_MODELL.to_string())
        };
    }
    let ergebnis = tauri::async_runtime::spawn_blocking(move || erkenne(variante, ordner))
        .await
        .map_err(|e| e.to_string())?;
    match ergebnis {
        Ok(text) => Ok(text),
        Err(_) if !bisher.trim().is_empty() => Ok(bisher),
        Err(e) => Err(e),
    }
}

#[cfg(feature = "sprache")]
pub fn abbrechen(state: &SpracheState) {
    // Release `state.laufend` before dropping a non-Scribe recording whose Drop joins the audio thread.
    let alt = sperre(&state.laufend).take();
    if let Some(LaufendeAufnahme::Scribe(mut s)) = alt {
        if let Some(tx) = s.befehl.take() {
            let _ = tx.send(DiktatBefehl::Abbruch);
        }
    }
}

// Voice feedback (SF1): the learner talks about the app while using it, tutor and dictation
// included, so it records on a stream of its own and never takes their slot. Every minute the
// window takes the audio so far (`sprachfeedback_schnitt`) and it is written down while the
// recording goes on: 30 minutes never pile up in memory (the buffer holds 10) and no word falls
// into the gap a stop and restart would leave. Local model only: Scribe would bill every
// minute of a half-hour talk, and the app adds no AI here (decision of 4. 12.).

/// Checks the model first, like dictation: a recording that cannot be written down must not begin.
#[cfg(feature = "sprache")]
pub fn feedback_starten(
    state: &SpracheState,
    ordner: &Path,
    variante: &modell::ModellVariante,
) -> Result<(), String> {
    if !variante.vorhanden(ordner) {
        return Err(OHNE_MODELL.to_string());
    }
    let mut feedback = sperre(&state.feedback);
    if feedback.is_some() {
        return Err(LAEUFT_SCHON.to_string());
    }
    *feedback = Some(state.mikrofon.starte()?);
    Ok(())
}

/// The audio since the last cut, at 16 kHz; the recording goes on.
#[cfg(feature = "sprache")]
pub fn feedback_nimm(state: &SpracheState) -> Result<Vec<f32>, String> {
    let mut feedback = sperre(&state.feedback);
    let a = feedback.as_mut().ok_or(KEINE_AUFNAHME)?.nimm();
    Ok(audio::auf_16k(&a.mono, a.rate))
}

/// Ends the recording and returns the audio since the last cut, at 16 kHz.
/// Releases `state.feedback` before calling `beende()` so teardown never stalls callers on the lock.
#[cfg(feature = "sprache")]
pub fn feedback_beenden(state: &SpracheState) -> Result<Vec<f32>, String> {
    let aufnahme = sperre(&state.feedback).take().ok_or(KEINE_AUFNAHME)?;
    let a = aufnahme.beende();
    Ok(audio::auf_16k(&a.mono, a.rate))
}

/// Silence is no error here: a minute of clicking without a word is normal.
#[cfg(feature = "sprache")]
async fn feedback_text(
    app: &tauri::AppHandle,
    cache: Arc<Mutex<FeedbackErkenner>>,
    pcm: Vec<f32>,
    freigeben: bool,
) -> Result<String, String> {
    if pcm.is_empty() {
        if freigeben {
            *sperre(&cache) = None;
        }
        return Ok(String::new());
    }
    let (variante, ordner) = match aktives_modell(app) {
        Ok(m) => m,
        Err(e) => {
            if freigeben {
                *sperre(&cache) = None;
            }
            return Err(e);
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = sperre(&cache);
        let neu_laden = !matches!(slot.as_ref(), Some((v, o, _)) if *v == variante && *o == ordner);
        if neu_laden {
            *slot = Some((
                variante,
                ordner.clone(),
                lern_sprache::laden(variante, &ordner).map_err(|e| e.to_string())?,
            ));
        }
        let ergebnis = {
            let (_, _, erkenner) = slot.as_mut().expect("recognizer just loaded");
            aufschreiben(erkenner.as_mut(), &pcm, &mut |_, _| {}).map_err(|e| e.to_string())
        };
        if freigeben {
            *slot = None;
        }
        ergebnis
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprachfeedback_start(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
) -> Result<(), String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let (variante, ordner) = aktives_modell(&app)?;
        feedback_starten(&state, &ordner, &variante)
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprachfeedback_start(state: State<'_, AppState>) -> Result<(), String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

/// The words since the last cut, while the recording goes on.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprachfeedback_schnitt(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
) -> Result<String, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let pcm = feedback_nimm(&state)?;
        feedback_text(&app, Arc::clone(&state.feedback_erkenner), pcm, false).await
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprachfeedback_schnitt(state: State<'_, AppState>) -> Result<String, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

/// Ends the recording and returns the words since the last cut.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprachfeedback_stopp(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
) -> Result<String, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let pcm = feedback_beenden(&state)?;
        feedback_text(&app, Arc::clone(&state.feedback_erkenner), pcm, true).await
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprachfeedback_stopp(state: State<'_, AppState>) -> Result<String, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprachfeedback_abbruch(state: State<'_, SpracheState>) -> Result<(), String> {
    let aufnahme = sperre(&state.feedback).take();
    let cache = Arc::clone(&state.feedback_erkenner);
    // Drop the audio stream and clear any cached model off the async runtime workers.
    let _ = tauri::async_runtime::spawn_blocking(move || {
        drop(aufnahme);
        *sperre(&cache) = None;
    })
    .await;
    Ok(())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprachfeedback_abbruch() -> Result<(), String> {
    Ok(())
}

/// The words of a finished recording; no words are an error with a sentence of their own.
#[cfg(feature = "sprache")]
pub fn zu_text(
    erkenner: &mut dyn Erkenner,
    pcm: &[f32],
    fortschritt: &mut dyn FnMut(usize, usize),
) -> Result<String, String> {
    let text = aufschreiben(erkenner, pcm, fortschritt).map_err(|e| e.to_string())?;
    if text.is_empty() {
        return Err(NICHTS_GEHOERT.to_string());
    }
    Ok(text)
}

#[cfg(feature = "sprache")]
pub(crate) fn sprache_basis(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(daten_ordner(app)?.join("sprache"))
}

#[cfg(feature = "sprache")]
pub(crate) fn aktives_modell(
    app: &tauri::AppHandle,
) -> Result<(modell::ModellVariante, PathBuf), String> {
    let basis = sprache_basis(app)?;
    let variante = modell::aktive_variante(&basis);
    Ok((variante, basis.join(variante.name())))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct VarianteInfo {
    pub id: String,
    pub titel: String,
    pub beschreibung: String,
    pub bytes: u64,
    pub da: bool,
}

/// What the settings show.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SpracheStand {
    pub modell_da: bool,
    pub modell_bytes: u64,
    pub laedt: bool,
    pub variante: String,
    pub varianten: Vec<VarianteInfo>,
}

/// What came in so far and how much there is to come.
#[derive(Clone, Serialize)]
pub struct Ladestand {
    pub bytes: u64,
    pub gesamt: u64,
}

/// One recording's progress: how many of how many pieces are written down.
#[derive(Clone, Serialize)]
pub struct Schreibstand {
    pub fertig: usize,
    pub gesamt: usize,
}

#[cfg(feature = "sprache")]
#[derive(Debug, PartialEq, Eq)]
pub enum LadeEnde {
    Fertig,
    Abgebrochen,
}

#[cfg(feature = "sprache")]
fn lade_satz(e: AbrufFehler) -> String {
    match e {
        AbrufFehler::Netz => {
            "Keine Verbindung zum Download. Prüfe das Netz und versuch es noch einmal.".to_string()
        }
        andere => format!("Das Modell ließ sich nicht laden: {andere}"),
    }
}

/// Fetches what is missing of `dateien` into `ordner`, each file checked before it gets its name.
/// `holer` moves the bytes; a file that is there with its size is kept, so a retry goes on where
/// the last one ended.
#[cfg(feature = "sprache")]
pub async fn modell_holen<F, Z>(
    ordner: &Path,
    dateien: &[ModellDatei],
    abbruch: &AtomicBool,
    fortschritt: impl Fn(u64),
    holer: F,
) -> Result<LadeEnde, String>
where
    F: Fn(String, PathBuf) -> Z,
    Z: std::future::Future<Output = Result<(), AbrufFehler>>,
{
    std::fs::create_dir_all(ordner).map_err(|e| e.to_string())?;
    for datei in dateien {
        let da = std::fs::metadata(ordner.join(datei.name)).is_ok_and(|m| m.len() == datei.groesse);
        if da {
            fortschritt(datei.groesse);
            continue;
        }
        let teil = modell::teil_pfad(ordner, datei);
        let ergebnis = holer(datei.url(), teil.clone()).await;
        match ergebnis {
            Ok(()) => modell::einsetzen(ordner, datei).map_err(|e| e.to_string())?,
            Err(e) => {
                let _ = lern_core::atomic::remove_file(&teil);
                if e == AbrufFehler::Abgebrochen || abbruch.load(Ordering::Relaxed) {
                    return Ok(LadeEnde::Abgebrochen);
                }
                return Err(lade_satz(e));
            }
        }
    }
    Ok(LadeEnde::Fertig)
}

/// Takes the slot of the one download, or says that one is running.
#[cfg(feature = "sprache")]
fn lade_beginn(state: &SpracheState) -> Result<Arc<AtomicBool>, String> {
    let mut laden = sperre(&state.laden);
    if laden.is_some() {
        return Err("Das Modell wird schon geladen.".to_string());
    }
    let abbruch = Arc::new(AtomicBool::new(false));
    *laden = Some(Arc::clone(&abbruch));
    Ok(abbruch)
}

/// Frees the space of one model, but not while a download runs: it may be writing into it.
#[cfg(feature = "sprache")]
pub fn loeschen(state: &SpracheState, basis: &Path, variante: &str) -> Result<(), String> {
    let variante = modell::ModellVariante::aus_id(variante)
        .ok_or_else(|| format!("Unbekanntes Modell: {variante}"))?;
    let laden = sperre(&state.laden);
    if laden.is_some() {
        return Err("Gerade wird ein Modell geladen. Lösche danach.".to_string());
    }
    modell::loeschen(basis, variante)
        .map_err(|e| format!("Das Modell ließ sich nicht löschen: {e}"))
}

pub fn gedanke_von(
    state: &AppState,
    text: &str,
    lektion: Option<&str>,
    erstellt: &str,
) -> Result<NotizSeite, String> {
    let vault = aktueller_vault(state)?;
    // A context that no longer parses only costs the link, never the thought.
    let lektion = lektion.and_then(|l| l.trim().parse().ok());
    notizen::gedanke_sammeln(&vault, text, lektion, erstellt).map_err(|e| e.to_string())
}

const STIMME_ANBIETER: [&str; 2] = [ANBIETER_ELEVENLABS, ANBIETER_GEMINI_LIVE];

pub fn stimme_kosten_von(state: &AppState) -> Result<BTreeMap<String, StimmeStand>, String> {
    let sprache = crate::aktuelle_sprache(state);
    let vault = aktueller_vault(state)?;
    STIMME_ANBIETER
        .iter()
        .map(|&a| {
            ki::stimme_stand(&vault, a)
                .map(|s| (a.to_string(), s))
                .map_err(|e| crate::ki_fehler(sprache, e))
        })
        .collect()
}

pub fn stimme_grenze_setzen_von(
    state: &AppState,
    anbieter: &str,
    usd: f64,
) -> Result<BTreeMap<String, StimmeStand>, String> {
    let sprache = crate::aktuelle_sprache(state);
    if !STIMME_ANBIETER.contains(&anbieter) {
        return Err(crate::ipc_fehler(
            sprache,
            format!("Unbekannter Sprach-Anbieter: {anbieter}"),
            format!("Unknown voice provider: {anbieter}"),
        ));
    }
    let vault = aktueller_vault(state)?;
    ki::setze_grenze_stimme(&vault, anbieter, usd).map_err(|e| crate::ki_fehler(sprache, e))?;
    stimme_kosten_von(state)
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_stand(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
) -> Result<SpracheStand, String> {
    let basis = sprache_basis(&app)?;
    let aktiv = modell::aktive_variante(&basis);
    let varianten = modell::ModellVariante::ALL
        .iter()
        .map(|v| {
            let ordner = basis.join(v.name());
            VarianteInfo {
                id: v.id().to_string(),
                titel: v.titel().to_string(),
                beschreibung: v.beschreibung().to_string(),
                bytes: v.gesamt(),
                da: v.vorhanden(&ordner),
            }
        })
        .collect();
    let aktiver_ordner = basis.join(aktiv.name());
    Ok(SpracheStand {
        modell_da: aktiv.vorhanden(&aktiver_ordner),
        modell_bytes: aktiv.gesamt(),
        laedt: sperre(&state.laden).is_some(),
        variante: aktiv.id().to_string(),
        varianten,
    })
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_stand(state: State<'_, AppState>) -> Result<SpracheStand, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_modell_waehlen(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
    variante: String,
) -> Result<SpracheStand, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let neu = modell::ModellVariante::aus_id(&variante)
            .ok_or_else(|| format!("Unbekanntes Modell: {variante}"))?;
        let basis = sprache_basis(&app)?;
        std::fs::create_dir_all(&basis).map_err(|e| e.to_string())?;
        let datei = basis.join(modell::EINSTELLUNG_DATEI);
        let json = serde_json::to_vec_pretty(&neu).map_err(|e| e.to_string())?;
        lern_core::atomic::write_atomic(&datei, &json).map_err(|e| e.to_string())?;
        sprache_stand(app, state).await
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_modell_waehlen(
    state: State<'_, AppState>,
    _variante: String,
) -> Result<SpracheStand, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_start(
    app: tauri::AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, SpracheState>,
    weg: Option<HoerenWeg>,
    fachwoerter: Option<bool>,
    fachbegriffe: Option<Vec<String>>,
    kanal: Channel<DiktatMeldung>,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&app_state);
    crate::lokal_async(sprache, async {
        let _ = fachbegriffe;
        let gewaehlt = weg.unwrap_or_default();
        pruefe_hoeren_weg(gewaehlt)?;
        let basis = sprache_basis(&app)?;
        let variante = modell::aktive_variante(&basis);
        let ordner = basis.join(variante.name());
        if gewaehlt == HoerenWeg::ElevenLabs {
            {
                let mut laufend = sperre(&state.laufend);
                if laufend.is_some() {
                    return Err(LAEUFT_SCHON.to_string());
                }
                *laufend = Some(LaufendeAufnahme::Startet);
            }
            struct StartWaechter<'a>(&'a Mutex<Option<LaufendeAufnahme>>);
            impl Drop for StartWaechter<'_> {
                fn drop(&mut self) {
                    let mut laufend = sperre(self.0);
                    if matches!(*laufend, Some(LaufendeAufnahme::Startet)) {
                        *laufend = None;
                    }
                }
            }
            let _waechter = StartWaechter(&state.laufend);
            let bereit = match vorbereite_scribe(&app, &app_state).await {
                Ok((client, vault)) => client
                    .scribe_mit(&self::fachwoerter(&vault, fachwoerter.unwrap_or(false)))
                    .await
                    .map(|(s, e)| (s, e, vault))
                    .map_err(|e| e.to_string()),
                Err(e) => Err(e),
            };
            match bereit {
                Ok((sender, empfaenger, vault)) => {
                    let abgebrochen = {
                        let mut laufend = sperre(&state.laufend);
                        if !matches!(*laufend, Some(LaufendeAufnahme::Startet)) {
                            true
                        } else {
                            let aufnahme = state.mikrofon.starte()?;
                            let melde: Box<dyn FnMut(DiktatMeldung) + Send> = Box::new(move |m| {
                                let m = match m {
                                    DiktatMeldung::Hinweis { text } => DiktatMeldung::Hinweis {
                                        text: crate::uebersetze(sprache, text),
                                    },
                                    m => m,
                                };
                                let _ = kanal.send(m);
                            });
                            *laufend = Some(LaufendeAufnahme::Scribe(starte_scribe_diktat(
                                aufnahme,
                                Box::new(sender),
                                Box::new(empfaenger),
                                vault,
                                melde,
                            )));
                            return Ok(());
                        }
                    };
                    if abgebrochen {
                        let _ = sender.schliesse().await;
                    }
                    return Ok(());
                }
                Err(grund) => {
                    {
                        let mut laufend = sperre(&state.laufend);
                        if !matches!(*laufend, Some(LaufendeAufnahme::Startet)) {
                            return Ok(());
                        }
                        *laufend = None;
                    }
                    let hinweis = crate::uebersetze(sprache, scribe_hinweis(&grund));
                    let _ = kanal.send(DiktatMeldung::Hinweis {
                        text: hinweis.clone(),
                    });
                    return starten(&state, &ordner, &variante).map_err(|e| {
                        if e == OHNE_MODELL {
                            format!("{hinweis} {}", crate::uebersetze(sprache, e))
                        } else {
                            e
                        }
                    });
                }
            }
        }
        starten(&state, &ordner, &variante)
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_start(
    state: State<'_, AppState>,
    _weg: Option<HoerenWeg>,
    _fachbegriffe: Option<Vec<String>>,
    _kanal: Channel<DiktatMeldung>,
) -> Result<(), String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

/// Ends the recording and returns its words. Local recognition takes seconds to minutes on all
/// cores; Scribe finishes with the already streamed words and falls back locally if it failed.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_stopp(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
    kanal: Channel<Schreibstand>,
) -> Result<String, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let (pcm, bisher) = match aufnahme_beenden(&state).await? {
            AufnahmeEnde::Text(text) => {
                if text.trim().is_empty() {
                    return Err(NICHTS_GEHOERT.to_string());
                }
                return Ok(text);
            }
            AufnahmeEnde::Lokal { pcm, bisher } => (pcm, bisher),
        };
        let (variante, ordner) = aktives_modell(&app)?;
        lokal_oder_bisher(variante, ordner, bisher, move |variante, ordner| {
            let mut erkenner = lern_sprache::laden(variante, &ordner).map_err(|e| e.to_string())?;
            zu_text(erkenner.as_mut(), &pcm, &mut |fertig, gesamt| {
                let _ = kanal.send(Schreibstand { fertig, gesamt });
            })
        })
        .await
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_stopp(
    state: State<'_, AppState>,
    _kanal: Channel<Schreibstand>,
) -> Result<String, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_abbruch(state: State<'_, SpracheState>) -> Result<(), String> {
    abbrechen(&state);
    Ok(())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_abbruch(state: State<'_, AppState>) -> Result<(), String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

/// Resolves when the model is complete, or with `false` after cancelling.
#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_modell_laden(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
    kanal: Channel<Ladestand>,
) -> Result<bool, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let basis = sprache_basis(&app)?;
        let aktiv = modell::aktive_variante(&basis);
        let ordner = basis.join(aktiv.name());
        let dateien = aktiv.dateien();
        let abbruch = lade_beginn(&state)?;
        struct LadeWaechter<'a>(&'a Mutex<Option<Arc<AtomicBool>>>);
        impl Drop for LadeWaechter<'_> {
            fn drop(&mut self) {
                sperre(self.0).take();
            }
        }
        let _waechter = LadeWaechter(&state.laden);
        let gesamt = aktiv.gesamt();
        let bytes = std::sync::atomic::AtomicU64::new(0);
        let melde = |neu: u64| {
            let bytes = bytes.fetch_add(neu, Ordering::Relaxed) + neu;
            let _ = kanal.send(Ladestand { bytes, gesamt });
        };
        let ende = modell_holen(&ordner, dateien, &abbruch, melde, |url, ziel| {
            let abbruch = &abbruch;
            let melde = &melde;
            async move { lern_ki_http::lade_datei(&url, &ziel, abbruch, melde).await }
        })
        .await;
        Ok(ende? == LadeEnde::Fertig)
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_modell_laden(
    state: State<'_, AppState>,
    _kanal: Channel<Ladestand>,
) -> Result<bool, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_modell_abbruch(state: State<'_, SpracheState>) -> Result<(), String> {
    if let Some(abbruch) = sperre(&state.laden).as_ref() {
        abbruch.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_modell_abbruch(state: State<'_, AppState>) -> Result<(), String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[cfg(feature = "sprache")]
#[tauri::command]
pub async fn sprache_modell_loeschen(
    app: tauri::AppHandle,
    state: State<'_, SpracheState>,
    variante: String,
) -> Result<SpracheStand, String> {
    let sprache = crate::sprache_von(&app);
    crate::lokal_async(sprache, async {
        let basis = sprache_basis(&app)?;
        loeschen(&state, &basis, &variante)?;
        sprache_stand(app, state).await
    })
    .await
}

#[cfg(not(feature = "sprache"))]
#[tauri::command]
pub async fn sprache_modell_loeschen(
    state: State<'_, AppState>,
    _variante: String,
) -> Result<SpracheStand, String> {
    crate::lokal(
        crate::aktuelle_sprache(&state),
        Err(NICHT_EINGEBAUT.to_string()),
    )
}

#[tauri::command]
pub async fn gedanke_sammeln(
    state: State<'_, AppState>,
    text: String,
    lektion: Option<String>,
) -> Result<NotizSeite, String> {
    let erstellt = chrono::Local::now().to_rfc3339();
    gedanke_von(&state, &text, lektion.as_deref(), &erstellt)
}

#[tauri::command]
pub async fn stimme_kosten(
    state: State<'_, AppState>,
) -> Result<BTreeMap<String, StimmeStand>, String> {
    stimme_kosten_von(&state)
}

#[tauri::command]
pub async fn stimme_grenze_setzen(
    state: State<'_, AppState>,
    anbieter: String,
    usd: f64,
) -> Result<BTreeMap<String, StimmeStand>, String> {
    stimme_grenze_setzen_von(&state, &anbieter, usd)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_vault;
    use lern_core::Vault;

    #[test]
    fn a_thought_goes_into_the_open_vault() {
        let state = AppState::default();
        assert_eq!(
            gedanke_von(&state, "x", None, "t").unwrap_err(),
            "Es ist kein Vault geöffnet."
        );
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();
        let n = gedanke_von(&state, "Ein Gedanke.", Some("kein-id"), "t").unwrap();
        assert_eq!(n.titel, "Ein Gedanke");
        assert!(n.pfad.starts_with("notizen/gedanken/"));
    }

    #[test]
    fn voice_costs_read_defaults_and_update_limits_in_the_open_vault() {
        let state = AppState::default();
        assert_eq!(
            stimme_kosten_von(&state).unwrap_err(),
            "Es ist kein Vault geöffnet."
        );
        let dir = tempfile::tempdir().unwrap();
        Vault::init(dir.path()).unwrap();
        open_vault(&state, dir.path()).unwrap();

        let anfang = stimme_kosten_von(&state).unwrap();
        assert_eq!(anfang.len(), 2);
        assert_eq!(
            anfang[ANBIETER_ELEVENLABS],
            StimmeStand {
                grenze_usd: ki::STANDARD_GRENZE_STIMME_USD,
                ausgegeben_usd: 0.0,
            }
        );
        assert_eq!(
            anfang[ANBIETER_GEMINI_LIVE],
            StimmeStand {
                grenze_usd: ki::STANDARD_GRENZE_STIMME_USD,
                ausgegeben_usd: 0.0,
            }
        );

        let neu = stimme_grenze_setzen_von(&state, ANBIETER_ELEVENLABS, 25.5).unwrap();
        assert_eq!(neu[ANBIETER_ELEVENLABS].grenze_usd, 25.5);
        assert_eq!(
            neu[ANBIETER_GEMINI_LIVE].grenze_usd,
            ki::STANDARD_GRENZE_STIMME_USD
        );
        assert_eq!(stimme_kosten_von(&state).unwrap(), neu);

        assert!(stimme_grenze_setzen_von(&state, "unbekannt", 10.0).is_err());
        crate::app_sprache_setzen_auf(&state, "en");
        assert_eq!(
            stimme_grenze_setzen_von(&state, "unbekannt", 10.0).unwrap_err(),
            "Unknown voice provider: unbekannt"
        );
        for (de, en) in [
            (OHNE_MODELL, "The speech model is missing."),
            (NICHTS_GEHOERT, "I did not hear anything."),
            (LAEUFT_SCHON, "A recording is already running."),
            (KEINE_AUFNAHME, "No recording is running."),
        ] {
            let text = crate::uebersetze("en", de.to_string());
            assert!(text.starts_with(en), "{text}");
        }
    }

    #[cfg(not(feature = "sprache"))]
    #[test]
    fn without_speech_feature_commands_report_not_built_in() {
        use tauri::async_runtime::block_on;
        assert!(block_on(sprache_stand())
            .unwrap_err()
            .contains("nicht eingebaut"));
        assert!(block_on(sprache_modell_waehlen("base".into()))
            .unwrap_err()
            .contains("nicht eingebaut"));
        assert!(
            block_on(sprache_start(None, None, Channel::new(|_| Ok(()))))
                .unwrap_err()
                .contains("nicht eingebaut")
        );
        assert!(block_on(sprache_abbruch())
            .unwrap_err()
            .contains("nicht eingebaut"));
        assert!(block_on(sprache_modell_abbruch())
            .unwrap_err()
            .contains("nicht eingebaut"));
        assert!(block_on(sprache_modell_loeschen("parakeet".into()))
            .unwrap_err()
            .contains("nicht eingebaut"));
    }
}

#[cfg(all(test, feature = "sprache"))]
mod speech_tests {
    use super::*;
    use lern_sprache::Fehler;
    use std::sync::atomic::AtomicUsize;

    /// A microphone that delivers one second of a tone at 48 kHz, or refuses.
    struct Attrappe {
        offen: Arc<AtomicUsize>,
        fehler: Option<&'static str>,
    }

    struct AttrappenAufnahme {
        offen: Arc<AtomicUsize>,
    }

    impl Mikrofon for Attrappe {
        fn starte(&self) -> Result<Box<dyn Aufnahme>, String> {
            if let Some(f) = self.fehler {
                return Err(f.to_string());
            }
            self.offen.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(AttrappenAufnahme {
                offen: Arc::clone(&self.offen),
            }))
        }
    }

    impl Aufnahme for AttrappenAufnahme {
        fn beende(self: Box<Self>) -> Aufgenommen {
            Aufgenommen {
                mono: (0..48_000).map(|i| (i as f32 * 0.05).sin()).collect(),
                rate: 48_000,
            }
        }

        fn nimm(&mut self) -> Aufgenommen {
            Aufgenommen {
                mono: Vec::new(),
                rate: 48_000,
            }
        }
    }

    impl Drop for AttrappenAufnahme {
        fn drop(&mut self) {
            self.offen.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn zustand(fehler: Option<&'static str>) -> (SpracheState, Arc<AtomicUsize>) {
        let offen = Arc::new(AtomicUsize::new(0));
        let mikrofon = Attrappe {
            offen: Arc::clone(&offen),
            fehler,
        };
        (SpracheState::mit(mikrofon), offen)
    }

    /// Files of the model's real names and sizes, without their contents.
    fn modell_da() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for d in modell::ModellVariante::Base.dateien() {
            let f = std::fs::File::create(dir.path().join(d.name)).unwrap();
            f.set_len(d.groesse).unwrap();
        }
        dir
    }

    #[test]
    fn without_a_model_no_recording_begins_and_the_message_says_what_to_do() {
        let (state, offen) = zustand(None);
        let leer = tempfile::tempdir().unwrap();
        assert_eq!(
            starten(&state, leer.path(), &modell::ModellVariante::Base).unwrap_err(),
            OHNE_MODELL
        );
        assert_eq!(offen.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn voice_feedback_records_beside_a_dictation_and_goes_on_after_a_cut() {
        let (state, offen) = zustand(None);
        let modell = modell_da();
        let variante = modell::ModellVariante::Base;
        starten(&state, modell.path(), &variante).unwrap();
        feedback_starten(&state, modell.path(), &variante).unwrap();
        assert_eq!(offen.load(Ordering::SeqCst), 2);
        assert_eq!(
            feedback_starten(&state, modell.path(), &variante).unwrap_err(),
            LAEUFT_SCHON
        );
        assert!(feedback_nimm(&state).unwrap().is_empty());
        assert_eq!(offen.load(Ordering::SeqCst), 2, "a cut keeps recording");
        assert_eq!(feedback_beenden(&state).unwrap().len(), 16_000);
        assert_eq!(offen.load(Ordering::SeqCst), 1, "the dictation runs on");
        assert_eq!(feedback_nimm(&state).unwrap_err(), KEINE_AUFNAHME);
        assert_eq!(feedback_beenden(&state).unwrap_err(), KEINE_AUFNAHME);
    }

    #[test]
    fn feedback_beenden_drops_state_lock_before_joining_aufnahme() {
        struct LockCheckAufnahme {
            state: *const SpracheState,
            lock_war_frei: Arc<AtomicBool>,
        }
        // SAFETY: test-only synchronous call while `state` stays alive on the caller's stack.
        unsafe impl Send for LockCheckAufnahme {}
        impl Aufnahme for LockCheckAufnahme {
            fn beende(self: Box<Self>) -> Aufgenommen {
                let frei = unsafe { (*self.state).feedback.try_lock().is_ok() };
                self.lock_war_frei.store(frei, Ordering::SeqCst);
                Aufgenommen {
                    mono: vec![0.1; 160],
                    rate: 16_000,
                }
            }
            fn nimm(&mut self) -> Aufgenommen {
                Aufgenommen {
                    mono: Vec::new(),
                    rate: 16_000,
                }
            }
        }

        let (state, _) = zustand(None);
        let lock_war_frei = Arc::new(AtomicBool::new(false));
        *sperre(&state.feedback) = Some(Box::new(LockCheckAufnahme {
            state: &state,
            lock_war_frei: Arc::clone(&lock_war_frei),
        }));

        let pcm = feedback_beenden(&state).unwrap();
        assert_eq!(pcm.len(), 160);
        assert!(
            lock_war_frei.load(Ordering::SeqCst),
            "feedback mutex must be released before beende() joins the audio thread"
        );
    }

    #[test]
    fn voice_feedback_without_a_model_does_not_begin() {
        let (state, offen) = zustand(None);
        let leer = tempfile::tempdir().unwrap();
        assert_eq!(
            feedback_starten(&state, leer.path(), &modell::ModellVariante::Base).unwrap_err(),
            OHNE_MODELL
        );
        assert_eq!(offen.load(Ordering::SeqCst), 0);
    }

    fn beende_lokal(state: &SpracheState) -> Result<Vec<f32>, String> {
        match warte(aufnahme_beenden(state))? {
            AufnahmeEnde::Lokal { pcm, .. } => Ok(pcm),
            AufnahmeEnde::Text(_) => unreachable!(),
        }
    }

    #[test]
    fn a_refusing_microphone_passes_its_sentence_on_and_nothing_stays_open() {
        let (state, _) = zustand(Some("Die App darf das Mikrofon nicht benutzen."));
        let modell = modell_da();
        assert_eq!(
            starten(&state, modell.path(), &modell::ModellVariante::Base).unwrap_err(),
            "Die App darf das Mikrofon nicht benutzen."
        );
        assert_eq!(beende_lokal(&state).unwrap_err(), KEINE_AUFNAHME);
    }

    #[test]
    fn one_recording_at_a_time_and_its_audio_comes_back_at_the_rate_of_the_model() {
        let (state, offen) = zustand(None);
        let modell = modell_da();
        let base = modell::ModellVariante::Base;
        starten(&state, modell.path(), &base).unwrap();
        assert_eq!(
            starten(&state, modell.path(), &base).unwrap_err(),
            LAEUFT_SCHON
        );
        assert_eq!(offen.load(Ordering::SeqCst), 1);

        let pcm = beende_lokal(&state).unwrap();
        assert_eq!(pcm.len(), 16_000);
        assert_eq!(offen.load(Ordering::SeqCst), 0, "device is free again");
        assert_eq!(beende_lokal(&state).unwrap_err(), KEINE_AUFNAHME);
        starten(&state, modell.path(), &base).unwrap();
    }

    #[test]
    fn cancelling_frees_the_device_without_a_result() {
        let (state, offen) = zustand(None);
        let modell = modell_da();
        abbrechen(&state);
        starten(&state, modell.path(), &modell::ModellVariante::Base).unwrap();
        abbrechen(&state);
        assert_eq!(offen.load(Ordering::SeqCst), 0);
        assert_eq!(beende_lokal(&state).unwrap_err(), KEINE_AUFNAHME);
    }

    struct FesterText(&'static str);

    impl Erkenner for FesterText {
        fn erkenne(&mut self, _: &[f32]) -> Result<String, Fehler> {
            Ok(self.0.to_string())
        }
    }

    #[test]
    fn words_come_through_and_silence_gets_its_own_sentence() {
        let ton = vec![0.2; 16_000];
        let mut schritte = 0;
        let text = zu_text(&mut FesterText("Hallo"), &ton, &mut |_, _| schritte += 1);
        assert_eq!(text.unwrap(), "Hallo");
        assert_eq!(schritte, 1);

        let leer = zu_text(&mut FesterText(""), &ton, &mut |_, _| {});
        assert_eq!(leer.unwrap_err(), NICHTS_GEHOERT);
        let still = zu_text(&mut FesterText("erfunden"), &[0.0; 16_000], &mut |_, _| {});
        assert_eq!(still.unwrap_err(), NICHTS_GEHOERT);
    }

    const ABC: ModellDatei = ModellDatei {
        name: "abc.bin",
        groesse: 3,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        basis: "https://example.com",
    };

    fn warte<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn a_fetched_model_file_lands_and_is_not_fetched_again() {
        let dir = tempfile::tempdir().unwrap();
        let ordner = dir.path().join("neu");
        let abbruch = AtomicBool::new(false);
        let geholt = AtomicUsize::new(0);
        let hole = |_: String, ziel: PathBuf| {
            geholt.fetch_add(1, Ordering::SeqCst);
            async move {
                std::fs::write(ziel, "abc").map_err(|_| AbrufFehler::Datei)?;
                Ok(())
            }
        };
        let ende = warte(modell_holen(&ordner, &[ABC], &abbruch, |_| {}, hole));
        assert_eq!(ende, Ok(LadeEnde::Fertig));
        assert_eq!(std::fs::read(ordner.join("abc.bin")).unwrap(), b"abc");

        let ende = warte(modell_holen(&ordner, &[ABC], &abbruch, |_| {}, hole));
        assert_eq!(ende, Ok(LadeEnde::Fertig));
        assert_eq!(geholt.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_wrong_file_is_an_error_and_never_counts_as_the_model() {
        let dir = tempfile::tempdir().unwrap();
        let abbruch = AtomicBool::new(false);
        let hole = |_: String, ziel: PathBuf| async move {
            std::fs::write(ziel, "xyz").map_err(|_| AbrufFehler::Datei)
        };
        let ende = warte(modell_holen(dir.path(), &[ABC], &abbruch, |_| {}, hole));
        assert!(ende.is_err());
        assert!(!dir.path().join("abc.bin").exists());
    }

    #[test]
    fn a_cancelled_or_failed_download_leaves_no_part_behind() {
        let dir = tempfile::tempdir().unwrap();
        let abbruch = AtomicBool::new(false);
        let hole = |fehler: AbrufFehler| {
            move |_: String, ziel: PathBuf| async move {
                std::fs::write(ziel, "halb").map_err(|_| AbrufFehler::Datei)?;
                Err(fehler)
            }
        };
        let ende = warte(modell_holen(
            dir.path(),
            &[ABC],
            &abbruch,
            |_| {},
            hole(AbrufFehler::Abgebrochen),
        ));
        assert_eq!(ende, Ok(LadeEnde::Abgebrochen));
        assert!(!modell::teil_pfad(dir.path(), &ABC).exists());

        let ende = warte(modell_holen(
            dir.path(),
            &[ABC],
            &abbruch,
            |_| {},
            hole(AbrufFehler::Netz),
        ));
        assert!(ende.unwrap_err().contains("Prüfe das Netz"));
        assert!(!modell::teil_pfad(dir.path(), &ABC).exists());
    }

    #[test]
    fn deleting_frees_the_model_but_waits_for_a_running_download() {
        let (state, _) = zustand(None);
        let basis = tempfile::tempdir().unwrap();
        let ordner = basis.path().join(modell::NAME_PARAKEET);
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join("vocab.txt"), "x").unwrap();

        lade_beginn(&state).unwrap();
        assert!(loeschen(&state, basis.path(), "parakeet")
            .unwrap_err()
            .contains("geladen"));
        assert!(ordner.exists());

        sperre(&state.laden).take();
        assert!(loeschen(&state, basis.path(), "gibts-nicht").is_err());
        loeschen(&state, basis.path(), "parakeet").unwrap();
        assert!(!ordner.exists());
    }

    #[test]
    fn only_one_download_runs() {
        let (state, _) = zustand(None);
        let abbruch = lade_beginn(&state).unwrap();
        assert!(lade_beginn(&state).is_err());
        sperre(&state.laden).take();
        assert!(!abbruch.load(Ordering::Relaxed));
        lade_beginn(&state).unwrap();
    }

    struct MockSchreiber {
        samples: u64,
        gebucht: u64,
        aufrufe: usize,
        fehler_ab: Option<usize>,
        blockiere_ab: Option<usize>,
        tx: tokio::sync::mpsc::UnboundedSender<Result<Option<Gehoert>, HttpFehler>>,
        antworten: std::collections::VecDeque<Result<Option<Gehoert>, HttpFehler>>,
    }

    impl ScribeSchreiber for MockSchreiber {
        fn sende<'a>(
            &'a mut self,
            pcm: &'a [f32],
            fertig: bool,
        ) -> ScribeFuture<'a, Result<(), HttpFehler>> {
            self.samples += pcm.len() as u64;
            let nr = self.aufrufe;
            self.aufrufe += 1;
            if self.blockiere_ab.is_some_and(|ab| nr >= ab) {
                return Box::pin(std::future::pending());
            }
            if self.fehler_ab.is_some_and(|ab| nr >= ab) {
                return Box::pin(async { Err(HttpFehler::KeineVerbindung("offline".into())) });
            }
            if let Some(a) = self.antworten.pop_front() {
                let _ = self.tx.send(a);
            }
            if fertig {
                while let Some(a) = self.antworten.pop_front() {
                    let _ = self.tx.send(a);
                }
            }
            Box::pin(async { Ok(()) })
        }

        fn buche(&mut self, vault: &Vault) -> Result<(), TutorFehler> {
            let neu = self.samples - self.gebucht;
            if neu > 0 {
                let usd =
                    lern_ki_http::scribe_kosten_usd(neu as f64 / lern_ki_http::SCRIBE_RATE as f64);
                ki::buche_stimme(
                    vault,
                    ANBIETER_ELEVENLABS,
                    "hoeren",
                    lern_ki_http::SCRIBE_MODELL,
                    usd,
                )?;
                self.gebucht = self.samples;
            }
            ki::pruefe_stimme(vault, ANBIETER_ELEVENLABS, 0.0)?;
            Ok(())
        }

        fn schliesse(self: Box<Self>) -> ScribeFuture<'static, Result<(), HttpFehler>> {
            Box::pin(async { Ok(()) })
        }
    }

    struct MockLeser {
        rx: tokio::sync::mpsc::UnboundedReceiver<Result<Option<Gehoert>, HttpFehler>>,
    }

    impl ScribeLeser for MockLeser {
        fn naechstes(&mut self) -> ScribeFuture<'_, Result<Option<Gehoert>, HttpFehler>> {
            Box::pin(async move {
                match self.rx.recv().await {
                    Some(r) => r,
                    None => Ok(None),
                }
            })
        }
    }

    struct StueckAufnahme {
        stuecke: std::collections::VecDeque<Vec<f32>>,
        rest: Vec<f32>,
    }

    impl Aufnahme for StueckAufnahme {
        fn beende(self: Box<Self>) -> Aufgenommen {
            Aufgenommen {
                mono: self.rest,
                rate: 16_000,
            }
        }

        fn nimm(&mut self) -> Aufgenommen {
            Aufgenommen {
                mono: self.stuecke.pop_front().unwrap_or_default(),
                rate: 16_000,
            }
        }
    }

    fn temp_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    #[test]
    fn scribe_dictation_streams_partial_text_finishes_and_books_costs() {
        let (_dir, vault) = temp_vault();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let schreiber = MockSchreiber {
            samples: 0,
            gebucht: 0,
            aufrufe: 0,
            fehler_ab: None,
            blockiere_ab: None,
            tx,
            antworten: [
                Ok(Some(Gehoert::Teil("Was ist".into()))),
                Ok(Some(Gehoert::Fertig {
                    text: "Was ist Fluss?".into(),
                    sprache: Some("deu".into()),
                })),
            ]
            .into(),
        };
        let leser = MockLeser { rx };
        let aufnahme = Box::new(StueckAufnahme {
            stuecke: [vec![0.2; 8_000]].into(),
            rest: vec![0.2; 8_000],
        });
        let meldungen: Arc<Mutex<Vec<DiktatMeldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let mut diktat = starte_scribe_diktat(
            aufnahme,
            Box::new(schreiber),
            Box::new(leser),
            vault.clone(),
            Box::new(move |m| sperre(&m_klon).push(m)),
        );
        // Wait briefly so the first audio chunk and its partial transcript arrive.
        std::thread::sleep(Duration::from_millis(80));
        diktat
            .befehl
            .take()
            .unwrap()
            .send(DiktatBefehl::Fertig)
            .unwrap();
        let ende = warte(diktat.ergebnis).unwrap();
        assert_eq!(ende, ScribeDiktatEnde::Text("Was ist Fluss?".into()));
        assert!(
            sperre(&meldungen).iter().any(|m| m
                == &DiktatMeldung::Teil {
                    text: "Was ist".into()
                }),
            "{:?}",
            sperre(&meldungen)
        );
        let stand = ki::stimme_stand(&vault, ANBIETER_ELEVENLABS).unwrap();
        assert!(
            (stand.ausgegeben_usd - lern_ki_http::scribe_kosten_usd(1.0)).abs() < 1e-12,
            "{stand:?}"
        );
    }

    #[test]
    fn scribe_dictation_error_falls_back_to_local_with_german_notice_and_buffered_pcm() {
        let (_dir, vault) = temp_vault();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let schreiber = MockSchreiber {
            samples: 0,
            gebucht: 0,
            aufrufe: 0,
            fehler_ab: Some(0),
            blockiere_ab: None,
            tx,
            antworten: Default::default(),
        };
        let leser = MockLeser { rx };
        let aufnahme = Box::new(StueckAufnahme {
            stuecke: [vec![0.25; 4_000]].into(),
            rest: vec![0.25; 4_000],
        });
        let meldungen: Arc<Mutex<Vec<DiktatMeldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let mut diktat = starte_scribe_diktat(
            aufnahme,
            Box::new(schreiber),
            Box::new(leser),
            vault,
            Box::new(move |m| sperre(&m_klon).push(m)),
        );
        std::thread::sleep(Duration::from_millis(80));
        diktat
            .befehl
            .take()
            .unwrap()
            .send(DiktatBefehl::Fertig)
            .unwrap();
        let ende = warte(diktat.ergebnis).unwrap();
        let ScribeDiktatEnde::LokalRueckfall { pcm, bisher } = ende else {
            panic!("erwartete lokalen Rückfall, bekam {ende:?}");
        };
        assert_eq!(pcm.len(), 8_000);
        assert!(bisher.is_empty());
        let leer = tempfile::tempdir().unwrap();
        assert_eq!(
            warte(lokal_oder_bisher(
                modell::ModellVariante::Base,
                leer.path().to_path_buf(),
                bisher,
                |_, _| unreachable!(),
            ))
            .unwrap_err(),
            OHNE_MODELL
        );
        assert!(
            sperre(&meldungen).iter().any(|m| matches!(
                m,
                DiktatMeldung::Hinweis { text } if text.contains("höre lokal")
            )),
            "{:?}",
            sperre(&meldungen)
        );
    }

    #[test]
    fn scribe_dictation_error_mid_stream_keeps_already_transcribed_text_without_local_model() {
        let (_dir, vault) = temp_vault();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let schreiber = MockSchreiber {
            samples: 0,
            gebucht: 0,
            aufrufe: 0,
            fehler_ab: Some(1),
            blockiere_ab: None,
            tx,
            antworten: [Ok(Some(Gehoert::Fertig {
                text: "Der erste Satz.".into(),
                sprache: Some("deu".into()),
            }))]
            .into(),
        };
        let leser = MockLeser { rx };
        let aufnahme = Box::new(StueckAufnahme {
            stuecke: [vec![0.25; 4_000], vec![0.25; 4_000]].into(),
            rest: vec![0.25; 4_000],
        });
        let meldungen: Arc<Mutex<Vec<DiktatMeldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let mut diktat = starte_scribe_diktat(
            aufnahme,
            Box::new(schreiber),
            Box::new(leser),
            vault,
            Box::new(move |m| sperre(&m_klon).push(m)),
        );
        std::thread::sleep(Duration::from_millis(120));
        diktat
            .befehl
            .take()
            .unwrap()
            .send(DiktatBefehl::Fertig)
            .unwrap();
        let ende = warte(diktat.ergebnis).unwrap();
        let ScribeDiktatEnde::LokalRueckfall { pcm, bisher } = ende else {
            panic!("erwartete lokalen Rückfall, bekam {ende:?}");
        };
        assert_eq!(pcm.len(), 12_000);
        assert_eq!(bisher, "Der erste Satz.");
        let leer = tempfile::tempdir().unwrap();
        let text = warte(lokal_oder_bisher(
            modell::ModellVariante::Base,
            leer.path().to_path_buf(),
            bisher,
            |_, _| unreachable!(),
        ))
        .unwrap();
        assert_eq!(text, "Der erste Satz.");
    }

    #[test]
    fn scribe_audio_queue_caps_at_64_chunks_and_stops_when_closed() {
        let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<f32>>(SCRIBE_AUDIO_KAPAZITAET);
        for i in 0..100 {
            assert!(
                schiebe_audio_stueck(&tx, vec![i as f32; 4]),
                "full queue must drop excess chunks without stopping the producer"
            );
        }
        let mut empfangen = Vec::new();
        while let Ok(chunk) = rx.try_recv() {
            empfangen.push(chunk[0] as usize);
        }
        assert_eq!(empfangen.len(), 64);
        assert_eq!(empfangen, (0..64).collect::<Vec<_>>());

        drop(rx);
        assert!(
            !schiebe_audio_stueck(&tx, vec![0.0; 4]),
            "closed receiver must signal immediate producer stop"
        );
    }

    #[test]
    fn scribe_dictation_send_timeout_falls_back_to_local() {
        let (_dir, vault) = temp_vault();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let schreiber = MockSchreiber {
            samples: 0,
            gebucht: 0,
            aufrufe: 0,
            fehler_ab: None,
            blockiere_ab: Some(0),
            tx,
            antworten: Default::default(),
        };
        let leser = MockLeser { rx };
        let aufnahme = Box::new(StueckAufnahme {
            stuecke: [vec![0.25; 4_000]].into(),
            rest: vec![0.25; 4_000],
        });
        let meldungen: Arc<Mutex<Vec<DiktatMeldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let start = std::time::Instant::now();
        let mut diktat = starte_scribe_diktat(
            aufnahme,
            Box::new(schreiber),
            Box::new(leser),
            vault,
            Box::new(move |m| sperre(&m_klon).push(m)),
        );
        std::thread::sleep(SCRIBE_SENDE_FRIST + Duration::from_millis(80));
        diktat
            .befehl
            .take()
            .unwrap()
            .send(DiktatBefehl::Fertig)
            .unwrap();
        let ende = warte(diktat.ergebnis).unwrap();
        assert!(
            start.elapsed() < Duration::from_secs(2),
            "timeout fallback took too long: {:?}",
            start.elapsed()
        );
        let ScribeDiktatEnde::LokalRueckfall { pcm, bisher } = ende else {
            panic!("erwartete lokalen Rückfall nach Timeout, bekam {ende:?}");
        };
        assert_eq!(pcm.len(), 8_000);
        assert!(bisher.is_empty());
        assert!(
            sperre(&meldungen).iter().any(|m| matches!(
                m,
                DiktatMeldung::Hinweis { text }
                    if text.contains("Zeitüberschreitung") && text.contains("höre lokal")
            )),
            "{:?}",
            sperre(&meldungen)
        );
    }

    #[test]
    fn scribe_dictation_final_commit_timeout_falls_back_and_keeps_transcribed_text() {
        let (_dir, vault) = temp_vault();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let schreiber = MockSchreiber {
            samples: 0,
            gebucht: 0,
            aufrufe: 0,
            fehler_ab: None,
            blockiere_ab: Some(1),
            tx,
            antworten: [Ok(Some(Gehoert::Fertig {
                text: "Bereits gehört.".into(),
                sprache: Some("deu".into()),
            }))]
            .into(),
        };
        let leser = MockLeser { rx };
        let aufnahme = Box::new(StueckAufnahme {
            stuecke: [vec![0.25; 4_000]].into(),
            rest: vec![0.25; 4_000],
        });
        let meldungen: Arc<Mutex<Vec<DiktatMeldung>>> = Arc::default();
        let m_klon = Arc::clone(&meldungen);
        let start = std::time::Instant::now();
        let mut diktat = starte_scribe_diktat(
            aufnahme,
            Box::new(schreiber),
            Box::new(leser),
            vault,
            Box::new(move |m| sperre(&m_klon).push(m)),
        );
        std::thread::sleep(Duration::from_millis(80));
        diktat
            .befehl
            .take()
            .unwrap()
            .send(DiktatBefehl::Fertig)
            .unwrap();
        let ende = warte(diktat.ergebnis).unwrap();
        assert!(
            start.elapsed() < Duration::from_secs(2),
            "final commit timeout fallback took too long: {:?}",
            start.elapsed()
        );
        let ScribeDiktatEnde::LokalRueckfall { pcm, bisher } = ende else {
            panic!("erwartete lokalen Rückfall nach Final-Timeout, bekam {ende:?}");
        };
        assert_eq!(pcm.len(), 8_000);
        assert_eq!(bisher, "Bereits gehört.");
        assert!(
            sperre(&meldungen).iter().any(|m| matches!(
                m,
                DiktatMeldung::Hinweis { text }
                    if text.contains("Zeitüberschreitung") && text.contains("höre lokal")
            )),
            "{:?}",
            sperre(&meldungen)
        );
    }

    #[test]
    fn abbrechen_drops_state_lock_before_dropping_aufnahme() {
        struct DropLockCheckAufnahme {
            state: *const SpracheState,
            lock_war_frei: Arc<AtomicBool>,
        }
        // SAFETY: test-only synchronous call while `state` stays alive on the caller's stack.
        unsafe impl Send for DropLockCheckAufnahme {}
        impl Drop for DropLockCheckAufnahme {
            fn drop(&mut self) {
                let frei = unsafe { (*self.state).laufend.try_lock().is_ok() };
                self.lock_war_frei.store(frei, Ordering::SeqCst);
            }
        }
        impl Aufnahme for DropLockCheckAufnahme {
            fn beende(self: Box<Self>) -> Aufgenommen {
                Aufgenommen {
                    mono: Vec::new(),
                    rate: 16_000,
                }
            }
            fn nimm(&mut self) -> Aufgenommen {
                Aufgenommen {
                    mono: Vec::new(),
                    rate: 16_000,
                }
            }
        }

        let (state, _) = zustand(None);
        let lock_war_frei = Arc::new(AtomicBool::new(false));
        *sperre(&state.laufend) = Some(LaufendeAufnahme::Lokal(Box::new(DropLockCheckAufnahme {
            state: &state,
            lock_war_frei: Arc::clone(&lock_war_frei),
        })));

        abbrechen(&state);
        assert!(
            lock_war_frei.load(Ordering::SeqCst),
            "laufend mutex must be released before dropping the recording joins the audio thread"
        );
    }

    #[test]
    fn hoeren_weg_defaults_to_local_and_rejects_gemini_transcribe() {
        assert_eq!(HoerenWeg::default(), HoerenWeg::Lokal);
        assert_eq!(
            serde_json::from_str::<HoerenWeg>("\"lokal\"").unwrap(),
            HoerenWeg::Lokal
        );
        assert_eq!(
            serde_json::from_str::<HoerenWeg>("\"elevenlabs\"").unwrap(),
            HoerenWeg::ElevenLabs
        );
        assert_eq!(
            serde_json::from_str::<HoerenWeg>("\"gemini_transcribe_batch\"").unwrap(),
            HoerenWeg::GeminiTranscribeBatch
        );
        assert_eq!(
            serde_json::from_str::<HoerenWeg>("\"gemini_transcribe_live\"").unwrap(),
            HoerenWeg::GeminiTranscribeLive
        );
        assert_eq!(pruefe_hoeren_weg(HoerenWeg::Lokal), Ok(()));
        assert_eq!(pruefe_hoeren_weg(HoerenWeg::ElevenLabs), Ok(()));
        assert_eq!(
            pruefe_hoeren_weg(HoerenWeg::GeminiTranscribeBatch).unwrap_err(),
            GEMINI_TRANSCRIBE_NICHT_VERFUEGBAR
        );
        assert_eq!(
            pruefe_hoeren_weg(HoerenWeg::GeminiTranscribeLive).unwrap_err(),
            GEMINI_TRANSCRIBE_NICHT_VERFUEGBAR
        );
    }

    #[test]
    fn alle_abbrechen_stops_dictation_feedback_and_model_download() {
        let (state, _) = zustand(None);
        state.alle_abbrechen();

        let (mikro_beendet, mikro_flag) = {
            let flag = Arc::new(AtomicBool::new(false));
            struct DropFlag(Arc<AtomicBool>);
            impl Drop for DropFlag {
                fn drop(&mut self) {
                    self.0.store(true, Ordering::SeqCst);
                }
            }
            impl Aufnahme for DropFlag {
                fn beende(self: Box<Self>) -> Aufgenommen {
                    Aufgenommen {
                        mono: Vec::new(),
                        rate: 16_000,
                    }
                }
                fn nimm(&mut self) -> Aufgenommen {
                    Aufgenommen {
                        mono: Vec::new(),
                        rate: 16_000,
                    }
                }
            }
            (
                Box::new(DropFlag(Arc::clone(&flag))) as Box<dyn Aufnahme>,
                flag,
            )
        };
        let laden_abbruch = Arc::new(AtomicBool::new(false));
        *sperre(&state.feedback) = Some(mikro_beendet);
        *sperre(&state.laden) = Some(Arc::clone(&laden_abbruch));

        state.alle_abbrechen();
        assert!(mikro_flag.load(Ordering::SeqCst));
        assert!(sperre(&state.feedback).is_none());
        assert!(laden_abbruch.load(Ordering::Relaxed));
    }
}
