//! The live mode's ear (0.6.5): it hears all the time, tells by itself when the user is done, and
//! notices him talking into the tutor. All of it is rules in code (14. 11.), fed with
//! audio time, so it runs in tests without a microphone or a clock.
//!
//! [`Zuhoerer`] is the rule machine on "speaks or not" per frame. [`Ohr`] puts the voice activity
//! detection (`earshot`, local, no model file) in front of it and keeps the audio of one turn.

use serde::{Deserialize, Serialize};

use crate::audio::RATE;
use crate::endpunkt::{TurnPruefer, SMART_TURN_MIN_STILLE_MS, SMART_TURN_SCHWELLE};
use crate::{aufschreiben, Erkenner, Fehler};

/// The detector hears 16 ms at a time.
pub const RAHMEN: usize = 256;
const RAHMEN_MS: u64 = (RAHMEN as u64 * 1000) / RATE as u64;
/// Speech must last this long before it counts: a click or a cough does not start a turn.
pub const MIN_REDE_MS: u64 = 300;
/// A word at the end ("weil …") makes him wait this many times the pause.
pub const WORT_FAKTOR: u64 = 3;
/// What is kept from before speech was noticed, so the first syllable is not lost.
const VORLAUF_MS: u64 = 500;
/// While the tutor speaks, his own voice comes back through the microphone and the detector calls
/// it speech the whole time; a level of -26 dBFS for 250 ms was reached by that echo alone
/// (1. 12.). Talking into him needs the level over [`GLAETTUNG_MS`] above this (RMS,
/// -20 dBFS): spoken test sentences at -19 dBFS pass it, their echo up to -22 dBFS does not
/// (measured with synthesized speech, 0.8.12).
// shortcut: a level instead of echo cancellation; take the system's echo cancellation if loud
// speakers still interrupt the tutor.
pub const REINREDE_PEGEL: f32 = 0.1;
const REINREDE_PEGEL_LEICHT: f32 = 0.06;
const REINREDE_PEGEL_SCHWER: f32 = 0.14;
const REINREDE_MS_SCHWER: u64 = 800;
/// The level is smoothed over about this long: single frames of speech dip between syllables, so
/// a level per frame cut real speech into pieces shorter than [`MIN_REDE_MS`] (measured, 0.8.12).
const GLAETTUNG_MS: f32 = 300.0;
/// Give the batch recognizer some audio past the VAD threshold to finish the first word.
const WORTPROBE_NACH_MS: usize = 128;
const WORTPROBE_ABSTAND_MS: usize = 500;
const WORTPROBE_AUDIO_MS: usize = 1500;
/// Short acoustic reverb window after the tutor stops speaking during which residual echo
/// is still filtered against `tutor_echo`.
const ECHO_NACHHALL_MS: u64 = 300;
/// Upper bound on buffered tutor echo text so long sessions never accumulate unbounded memory.
pub const MAX_TUTOR_ECHO_BYTES: usize = 4_096;

/// How long a pause ends his turn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Geduld {
    Ungeduldig,
    #[default]
    Normal,
    Geduldig,
}

impl Geduld {
    pub fn pause_ms(self) -> u64 {
        match self {
            Geduld::Ungeduldig => 600,
            Geduld::Normal => 1000,
            Geduld::Geduldig => 1600,
        }
    }
}

/// How easily he interrupts the tutor while the tutor speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Unterbrechen {
    /// For quiet speakers or a headset.
    Leicht,
    #[default]
    Normal,
    /// For loud speakers: only a loud and long sentence.
    Schwer,
}

impl Unterbrechen {
    /// The smoothed level (RMS) and the time at a stretch his speech needs while the tutor speaks.
    pub fn schwelle(self) -> (f32, u64) {
        match self {
            Unterbrechen::Leicht => (REINREDE_PEGEL_LEICHT, MIN_REDE_MS),
            Unterbrechen::Normal => (REINREDE_PEGEL, MIN_REDE_MS),
            Unterbrechen::Schwer => (REINREDE_PEGEL_SCHWER, REINREDE_MS_SCHWER),
        }
    }
}

/// What the settings of the live mode hold (0.6.5, „Live-Modus feinstellen und Stille“).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Regeln {
    pub geduld: Geduld,
    /// Words after which he is probably still thinking.
    pub woerter: Vec<String>,
    /// Silence after which the live mode switches itself off.
    pub aus_nach_s: u64,
    pub unterbrechen: Unterbrechen,
    /// Plan B: when false, the microphone is ignored while the tutor speaks.
    pub unterbrechen_erlaubt: bool,
    /// The voice of Gemini Live (`voiceName`, one of `lern_ki_http::GEMINI_STIMMEN`); `None`: Google's default.
    pub gemini_stimme: Option<String>,
}

impl Default for Regeln {
    fn default() -> Self {
        Regeln {
            geduld: Geduld::Normal,
            woerter: ["weil", "aber", "und", "also"].map(String::from).to_vec(),
            aus_nach_s: 5 * 60,
            unterbrechen: Unterbrechen::Normal,
            unterbrechen_erlaubt: true,
            gemini_stimme: None,
        }
    }
}

/// Whether `text` ends with one of `woerter`, ignoring case and punctuation ("…, weil." counts).
pub fn endet_mit_wort(text: &str, woerter: &[String]) -> bool {
    let letztes = text.split_whitespace().next_back().map(|w| {
        w.trim_matches(|c: char| !c.is_alphanumeric())
            .to_lowercase()
    });
    letztes.is_some_and(|l| !l.is_empty() && woerter.iter().any(|w| w.to_lowercase() == l))
}

/// What the rules say after a frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Takt {
    /// The detector heard enough speech to start recognition.
    Beginnt,
    /// He paused long enough: write down what he said and tell [`Zuhoerer::gehoert`].
    Pruefe,
    /// Silence for [`Regeln::aus_nach_s`]: the live mode goes off.
    Aus,
}

/// The rules of the live mode on "speaks or not", in audio time.
#[derive(Debug, Clone)]
pub struct Zuhoerer {
    regeln: Regeln,
    /// Speech without a gap so far.
    rede_ms: u64,
    /// Time since the last speech that counted.
    still_ms: u64,
    redet: bool,
    /// Pause after which his turn is checked; longer after a word like "weil".
    frist_ms: u64,
    geprueft: bool,
    /// Speech that must last before it counts: longer while the tutor speaks.
    min_ms: u64,
}

impl Zuhoerer {
    pub fn neu(regeln: Regeln) -> Self {
        Zuhoerer {
            frist_ms: regeln.geduld.pause_ms(),
            regeln,
            rede_ms: 0,
            still_ms: 0,
            redet: false,
            geprueft: false,
            min_ms: MIN_REDE_MS,
        }
    }

    /// Whether a turn of his is open.
    pub fn redet(&self) -> bool {
        self.redet
    }

    /// Silence accumulated since the last counted speech frame.
    pub fn still_ms(&self) -> u64 {
        self.still_ms
    }

    /// Marks the open turn as checked right now (when Stage 2 Smart Turn detects sentence end).
    fn pruefe_jetzt(&mut self) {
        self.geprueft = true;
    }

    /// Extends the silence deadline to the hard fallback (when Stage 2 detects a thinking pause).
    fn verlaengere_pause(&mut self) {
        self.frist_ms = self.regeln.geduld.pause_ms() * WORT_FAKTOR;
    }

    /// The tutor speaks: that is no silence, the time to "aus" starts again.
    pub fn wach(&mut self) {
        if !self.redet {
            self.still_ms = 0;
        }
    }

    /// Aborts an open turn (e.g. when the tutor takes over while interrupting is disabled).
    pub fn abbrechen(&mut self) {
        self.rede_ms = 0;
        self.still_ms = 0;
        self.redet = false;
        self.geprueft = false;
        self.frist_ms = self.regeln.geduld.pause_ms();
    }

    pub fn takt(&mut self, spricht: bool, ms: u64) -> Option<Takt> {
        if spricht {
            self.rede_ms += ms;
            if self.rede_ms < self.min_ms {
                return None;
            }
            self.still_ms = 0;
            // Also when he goes on after a word like "weil": the next pause is a normal one again.
            self.frist_ms = self.regeln.geduld.pause_ms();
            self.geprueft = false;
            if !self.redet {
                self.redet = true;
                return Some(Takt::Beginnt);
            }
            return None;
        }
        self.rede_ms = 0;
        self.still_ms += ms;
        if self.redet && !self.geprueft && self.still_ms >= self.frist_ms {
            self.geprueft = true;
            return Some(Takt::Pruefe);
        }
        if !self.redet && self.still_ms >= self.regeln.aus_nach_s * 1000 {
            self.still_ms = 0;
            return Some(Takt::Aus);
        }
        None
    }

    /// The text of his turn so far, after [`Takt::Pruefe`]. `true`: the turn is over and goes to
    /// the tutor. After a word like "weil" he gets [`WORT_FAKTOR`] times the pause, once.
    pub fn gehoert(&mut self, text: &str) -> bool {
        let pause = self.regeln.geduld.pause_ms();
        if !text.trim().is_empty()
            && self.frist_ms == pause
            && endet_mit_wort(text, &self.regeln.woerter)
        {
            self.frist_ms = pause * WORT_FAKTOR;
            self.geprueft = false;
            return false;
        }
        self.redet = false;
        self.geprueft = false;
        !text.trim().is_empty()
    }
}

/// What the ear reports to the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "lowercase")]
pub enum Meldung {
    /// The detector heard speech and the recognizer confirmed a word. The tutor stops.
    Beginnt {
        ausloeser: String,
        text: String,
        pegel_db: i32,
    },
    /// Words understood so far while he is still speaking (e.g. ElevenLabs Scribe).
    Teil { text: String },
    /// Direct voice output (e.g. Gemini Live) is speaking, optionally with its transcript so far.
    Spricht {
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
    },
    /// His turn is over.
    Gehoert { text: String },
    /// It was no speech after all (noise, a cough): nothing to send.
    Nichts,
    /// Silence for too long: the live mode is off.
    Aus,
    /// Non-fatal German notice, e.g. falling back from Scribe to local recognition.
    Hinweis { text: String },
    /// Writing his words down failed; the live mode is off. One sentence for the window.
    Fehler { text: String },
}

/// "Is he speaking?" for one frame of [`RAHMEN`] samples at [`RATE`].
pub type Erkennung = Box<dyn FnMut(&[f32]) -> bool + Send>;

/// The local voice activity detection: costs nothing, sends nothing anywhere.
pub fn earshot() -> Erkennung {
    let mut detektor = earshot::Detector::default();
    let mut rahmen = [0.0f32; RAHMEN];
    Box::new(move |probe: &[f32]| {
        rahmen.fill(0.0);
        for (z, s) in rahmen.iter_mut().zip(probe) {
            *z = s.clamp(-1.0, 1.0);
        }
        detektor.predict_f32(&rahmen) >= 0.5
    })
}

fn pegel(pcm: &[f32]) -> f32 {
    (pcm.iter().map(|s| s * s).sum::<f32>() / pcm.len().max(1) as f32).sqrt()
}

/// Which microphone sound goes to a model that listens for itself (Gemini Live) while the tutor
/// speaks. Its own voice comes back through loud speakers and the model takes that echo for
/// the user talking into it: it stopped after its first word (4. 12.). So the same
/// settings as the chain decide: with interrupting off nothing goes out while the tutor speaks,
/// with it on only a level above [`Unterbrechen::schwelle`] for its time opens the gate.
#[derive(Debug, Clone)]
pub struct EchoTor {
    erlaubt: bool,
    ab: f32,
    min_samples: u64,
    glatt: f32,
    laut_samples: u64,
    offen: bool,
    vorlauf: Vec<f32>,
}

impl EchoTor {
    pub fn neu(regeln: &Regeln) -> Self {
        let (ab, min_ms) = regeln.unterbrechen.schwelle();
        EchoTor {
            erlaubt: regeln.unterbrechen_erlaubt,
            ab,
            min_samples: min_ms * u64::from(RATE) / 1000,
            glatt: 0.0,
            laut_samples: 0,
            offen: false,
            vorlauf: Vec::new(),
        }
    }

    /// Resets the echo gate and clears buffered preroll immediately (barge-in / stop).
    pub fn abbrechen(&mut self) {
        self.glatt = 0.0;
        self.laut_samples = 0;
        self.offen = false;
        self.vorlauf.clear();
    }

    /// `pcm` at [`RATE`]; gives what may be sent (empty while the gate holds). Once open, the held
    /// start of his sentence goes out first, so the model hears the first syllable.
    pub fn durch(&mut self, pcm: &[f32], tutor_spricht: bool) -> Vec<f32> {
        if !tutor_spricht {
            self.abbrechen();
            return pcm.to_vec();
        }
        if self.offen {
            return pcm.to_vec();
        }
        if !self.erlaubt || pcm.is_empty() {
            return Vec::new();
        }
        let ms = pcm.len() as f32 * 1000.0 / RATE as f32;
        let p = pegel(pcm);
        self.glatt += (p * p - self.glatt) * (ms / GLAETTUNG_MS).min(1.0);
        self.laut_samples = if self.glatt.sqrt() >= self.ab {
            self.laut_samples + pcm.len() as u64
        } else {
            0
        };
        let halte = (VORLAUF_MS * u64::from(RATE) / 1000 + self.min_samples) as usize;
        if pcm.len() >= halte {
            self.vorlauf.clear();
            self.vorlauf.extend_from_slice(&pcm[pcm.len() - halte..]);
        } else {
            self.vorlauf.extend_from_slice(pcm);
            let weg = self.vorlauf.len().saturating_sub(halte);
            self.vorlauf.drain(..weg);
        }
        if self.laut_samples >= self.min_samples {
            self.offen = true;
            return std::mem::take(&mut self.vorlauf);
        }
        Vec::new()
    }
}

/// What one frame of [`RAHMEN`] samples means for the live mode, before any recognizer runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OhrSchritt {
    /// A possible turn began; [`Ohr::rede`] holds the preroll and start of speech.
    Kandidat,
    /// Ongoing frame within an open turn.
    Rede,
    /// Pause long enough: recognize [`Ohr::rede`] and pass the text to [`Ohr::gehoert`].
    Pruefe,
    /// Silence for too long: the live mode goes off.
    Aus,
    /// Silence or noise outside a turn.
    Still,
}

/// The ear of the live mode: detection, rules and the audio of the current turn, which lives in
/// memory only until it is written down.
pub struct Ohr {
    zuhoerer: Zuhoerer,
    erkennung: Erkennung,
    rest: Vec<f32>,
    rede: Vec<f32>,
    bestaetigt: bool,
    naechste_probe: usize,
    /// Mean square of the input over about [`GLAETTUNG_MS`].
    glatt: f32,
    /// Spoken tutor words heard during the current turn, so echo never interrupts him.
    tutor_echo: String,
    /// Audio time elapsed since `tutor_spricht` was last `true`, in ms.
    tutor_stille_ms: u64,
    /// Optional Stage 2 Smart-Turn classifier evaluated once per silence pause.
    turn_pruefer: Option<TurnPruefer>,
    /// Whether `turn_pruefer` already evaluated the current silence gap.
    turn_geprueft: bool,
}

impl Ohr {
    pub fn neu(regeln: Regeln, erkennung: Erkennung) -> Self {
        Ohr {
            zuhoerer: Zuhoerer::neu(regeln),
            erkennung,
            rest: Vec::new(),
            rede: Vec::new(),
            bestaetigt: false,
            naechste_probe: 0,
            glatt: 0.0,
            tutor_echo: String::new(),
            tutor_stille_ms: 0,
            turn_pruefer: None,
            turn_geprueft: false,
        }
    }

    /// Attaches a Stage 2 Smart-Turn classifier to shorten clear sentence ends and hold thinking pauses.
    pub fn mit_turn_pruefer(mut self, pruefer: TurnPruefer) -> Self {
        self.turn_pruefer = Some(pruefer);
        self
    }

    /// Something else is going on (a lesson is prepared): no silence, the time to "aus" starts again.
    pub fn wach(&mut self) {
        self.zuhoerer.wach();
    }

    /// Records what the tutor is saying right now so echoed words never interrupt him.
    pub fn setze_tutor_text(&mut self, text: &str) {
        let text = text.trim();
        if text.is_empty() {
            return;
        }
        self.tutor_stille_ms = 0;
        if self.tutor_echo.is_empty() {
            self.tutor_echo.push_str(text);
        } else if !self.tutor_echo.contains(text) {
            self.tutor_echo.push(' ');
            self.tutor_echo.push_str(text);
        }
        if self.tutor_echo.len() > MAX_TUTOR_ECHO_BYTES {
            let mut ab = self.tutor_echo.len() - MAX_TUTOR_ECHO_BYTES;
            while ab < self.tutor_echo.len() && !self.tutor_echo.is_char_boundary(ab) {
                ab += 1;
            }
            if let Some(leer) = self.tutor_echo[ab..].find(char::is_whitespace) {
                let ws_len = self.tutor_echo[ab + leer..]
                    .chars()
                    .next()
                    .map_or(1, char::len_utf8);
                let nach_leer = ab + leer + ws_len;
                if nach_leer < self.tutor_echo.len() {
                    ab = nach_leer;
                }
            }
            self.tutor_echo.drain(..ab);
        }
    }

    /// Atomically clears all open turn state and buffered audio/echo (barge-in / stop).
    pub fn abbrechen(&mut self) {
        self.zuhoerer.abbrechen();
        self.zuhoerer.min_ms = MIN_REDE_MS;
        self.rest.clear();
        self.rede.clear();
        self.bestaetigt = false;
        self.naechste_probe = 0;
        self.glatt = 0.0;
        self.tutor_echo.clear();
        self.tutor_stille_ms = 0;
        self.turn_geprueft = false;
    }

    /// Smoothed input level in dBFS for interruption logs.
    pub fn pegel_db(&self) -> i32 {
        (20.0 * self.glatt.sqrt().max(1e-6).log10()).round() as i32
    }

    /// Builds the `Beginnt` message with trigger metadata for the log.
    pub fn melde_beginnt(&self, ausloeser: &str, text: &str) -> Meldung {
        Meldung::Beginnt {
            ausloeser: ausloeser.into(),
            text: text.trim().into(),
            pegel_db: self.pegel_db(),
        }
    }

    /// Whether a turn of his is currently open.
    pub fn redet(&self) -> bool {
        self.zuhoerer.redet()
    }

    /// Audio of the current turn (preroll + speech so far) at [`RATE`].
    pub fn rede(&self) -> &[f32] {
        &self.rede
    }

    /// Audio for early local recognition while there is a voice to cut off.
    pub fn wortprobe(&mut self, tutor_spricht: bool) -> Option<&[f32]> {
        if !tutor_spricht
            || !self.redet()
            || self.bestaetigt
            || self.rede.len() < self.naechste_probe
        {
            return None;
        }
        self.naechste_probe = self.rede.len() + WORTPROBE_ABSTAND_MS * RATE as usize / 1000;
        // The whole turn stays available for the final transcript.
        let ab = self
            .rede
            .len()
            .saturating_sub(WORTPROBE_AUDIO_MS * RATE as usize / 1000);
        Some(&self.rede[ab..])
    }

    /// Returns true only when the current VAD candidate gains its first non-echo word.
    pub fn bestaetige(&mut self, text: &str) -> bool {
        if self.redet() && !self.bestaetigt && hat_eigenes_wort(text, &self.tutor_echo) {
            self.bestaetigt = true;
            return true;
        }
        false
    }

    pub fn bestaetigt(&self) -> bool {
        self.bestaetigt
    }

    /// Buffers `pcm` and returns all complete frames of [`RAHMEN`] samples.
    pub fn nimm_rahmen(&mut self, pcm: &[f32]) -> Vec<[f32; RAHMEN]> {
        self.rest.extend_from_slice(pcm);
        let ganz = self.rest.len() / RAHMEN * RAHMEN;
        let roh: Vec<f32> = self.rest.drain(..ganz).collect();
        roh.as_chunks::<RAHMEN>().0.to_vec()
    }

    fn kuerze_vorlauf(&mut self) {
        let vorlauf = ((VORLAUF_MS + self.zuhoerer.min_ms) * RATE as u64 / 1000) as usize;
        let weg = self.rede.len().saturating_sub(vorlauf);
        self.rede.drain(..weg);
    }

    /// Processes one frame of [`RAHMEN`] samples without running a recognizer.
    pub fn schritt(&mut self, rahmen: &[f32; RAHMEN], tutor_spricht: bool) -> OhrSchritt {
        if tutor_spricht && !self.zuhoerer.regeln.unterbrechen_erlaubt {
            self.abbrechen();
            return OhrSchritt::Still;
        }
        if tutor_spricht {
            self.tutor_stille_ms = 0;
        } else {
            self.tutor_stille_ms = self.tutor_stille_ms.saturating_add(RAHMEN_MS);
        }
        let (ab, min_ms) = self.zuhoerer.regeln.unterbrechen.schwelle();
        let p = pegel(rahmen);
        self.glatt += (p * p - self.glatt) * (RAHMEN_MS as f32 / GLAETTUNG_MS);
        let spricht = (self.erkennung)(rahmen) && (!tutor_spricht || self.glatt.sqrt() >= ab);
        if spricht {
            self.turn_geprueft = false;
            if !tutor_spricht && self.tutor_stille_ms >= ECHO_NACHHALL_MS {
                // Speech after the tutor stopped and past the short reverb tail is the user, not echo.
                self.tutor_echo.clear();
            }
        }
        self.zuhoerer.min_ms = MIN_REDE_MS;
        if tutor_spricht {
            self.zuhoerer.wach();
            self.zuhoerer.min_ms = min_ms;
        }
        self.rede.extend_from_slice(rahmen);
        const MAX_REDE_SAMPLES: usize = 5 * 60 * RATE as usize;
        let ueber = self.rede.len().saturating_sub(MAX_REDE_SAMPLES);
        if ueber > 0 {
            self.rede.drain(..ueber);
            self.naechste_probe = self.naechste_probe.saturating_sub(ueber);
        }
        let war_redend = self.zuhoerer.redet();
        let mut schritt = match self.zuhoerer.takt(spricht, RAHMEN_MS) {
            Some(Takt::Beginnt) => {
                self.naechste_probe = self.rede.len() + WORTPROBE_NACH_MS * RATE as usize / 1000;
                OhrSchritt::Kandidat
            }
            Some(Takt::Pruefe) => OhrSchritt::Pruefe,
            Some(Takt::Aus) => OhrSchritt::Aus,
            None if war_redend && self.zuhoerer.redet() => OhrSchritt::Rede,
            None => OhrSchritt::Still,
        };
        if schritt == OhrSchritt::Rede
            && !spricht
            && !self.turn_geprueft
            && self.zuhoerer.still_ms() >= SMART_TURN_MIN_STILLE_MS
        {
            if let Some(ref mut pruefer) = self.turn_pruefer {
                self.turn_geprueft = true;
                if pruefer(&self.rede) >= SMART_TURN_SCHWELLE {
                    self.zuhoerer.pruefe_jetzt();
                    schritt = OhrSchritt::Pruefe;
                } else {
                    self.zuhoerer.verlaengere_pause();
                }
            }
        }
        if !self.zuhoerer.redet() {
            self.kuerze_vorlauf();
            self.turn_geprueft = false;
            if !tutor_spricht && self.tutor_stille_ms >= ECHO_NACHHALL_MS {
                self.tutor_echo.clear();
            }
        }
        schritt
    }

    /// Evaluates the recognized text after [`OhrSchritt::Pruefe`]. Returns `Some(Gehoert)` when
    /// the turn ends with words, or `Some(Nichts)` when a confirmed turn loses its words.
    /// An unconfirmed turn ends silently. A word like "weil" can extend the pause.
    pub fn gehoert(&mut self, text: String) -> Option<Meldung> {
        let eigenes_wort = hat_eigenes_wort(&text, &self.tutor_echo);
        let meldung = if self.zuhoerer.gehoert(if eigenes_wort { &text } else { "" }) {
            Some(Meldung::Gehoert { text })
        } else if !self.zuhoerer.redet() {
            Some(Meldung::Nichts)
        } else {
            None
        };
        if !self.zuhoerer.redet() {
            self.kuerze_vorlauf();
            self.tutor_echo.clear();
            self.turn_geprueft = false;
            if !std::mem::take(&mut self.bestaetigt) {
                return None;
            }
        }
        meldung
    }

    /// Feeds mono audio at [`RATE`]. While the tutor speaks, use the interruption setting and
    /// keep the listener awake. Even between tutor sentences, the board waits for a word.
    pub fn hoere(
        &mut self,
        pcm: &[f32],
        tutor_spricht: bool,
        erkenner: &mut dyn Erkenner,
    ) -> Result<Vec<Meldung>, Fehler> {
        self.hoere_mit_echo(pcm, tutor_spricht, "", erkenner)
    }

    /// Same as [`Ohr::hoere`], additionally ignoring words that match `tutor_text` while the tutor
    /// speaks.
    pub fn hoere_mit_echo(
        &mut self,
        pcm: &[f32],
        tutor_spricht: bool,
        tutor_text: &str,
        erkenner: &mut dyn Erkenner,
    ) -> Result<Vec<Meldung>, Fehler> {
        if tutor_spricht {
            self.setze_tutor_text(tutor_text);
        }
        let mut meldungen = Vec::new();
        for r in self.nimm_rahmen(pcm) {
            match self.schritt(&r, tutor_spricht) {
                OhrSchritt::Rede => {
                    if let Some(pcm) = self.wortprobe(tutor_spricht) {
                        let text = aufschreiben(erkenner, pcm, &mut |_, _| {})?;
                        if self.bestaetige(&text) {
                            meldungen.push(self.melde_beginnt("lokal_probe", &text));
                        }
                    }
                }
                OhrSchritt::Pruefe => {
                    let text = aufschreiben(erkenner, &self.rede, &mut |_, _| {})?;
                    if self.bestaetige(&text) {
                        meldungen.push(self.melde_beginnt("lokal", &text));
                    }
                    if let Some(m) = self.gehoert(text) {
                        meldungen.push(m);
                    }
                }
                OhrSchritt::Aus => meldungen.push(Meldung::Aus),
                OhrSchritt::Kandidat | OhrSchritt::Still => {}
            }
        }
        Ok(meldungen)
    }
}

fn woerter(text: &str) -> Vec<String> {
    let mut liste = Vec::new();
    let mut aktuell = String::new();
    let mut in_geraeuschmarke = false;
    for zeichen in text.chars() {
        match zeichen {
            '[' | '(' => {
                if !aktuell.is_empty() {
                    liste.push(std::mem::take(&mut aktuell));
                }
                in_geraeuschmarke = true;
            }
            ']' | ')' => in_geraeuschmarke = false,
            _ if !in_geraeuschmarke && zeichen.is_alphanumeric() => {
                for c in zeichen.to_lowercase() {
                    aktuell.push(c);
                }
            }
            _ => {
                if !aktuell.is_empty() {
                    liste.push(std::mem::take(&mut aktuell));
                }
            }
        }
    }
    if !aktuell.is_empty() {
        liste.push(aktuell);
    }
    liste
}

/// Whether `text` holds a word the tutor did not say in `echo`: what only repeats him is his echo.
pub fn hat_eigenes_wort(text: &str, echo: &str) -> bool {
    let erkannt = woerter(text);
    if erkannt.is_empty() {
        return false;
    }
    let tutor = woerter(echo);
    if tutor.is_empty() {
        return true;
    }
    erkannt.iter().any(|w| !tutor.contains(w))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn regeln() -> Regeln {
        Regeln::default()
    }

    #[test]
    fn the_chosen_gemini_voice_comes_with_the_stored_rules() {
        let r: Regeln = serde_json::from_str(r#"{"gemini_stimme":"Kore"}"#).unwrap();
        assert_eq!(r.gemini_stimme.as_deref(), Some("Kore"));
        // Nothing stored: Google's own voice.
        assert_eq!(Regeln::default().gemini_stimme, None);
        let r: Regeln = serde_json::from_str("{}").unwrap();
        assert_eq!(r.gemini_stimme, None);
    }

    /// 40 ms of a constant level at [`RATE`], as Gemini Live gets it per tick.
    fn stueck(pegel: f32) -> Vec<f32> {
        vec![pegel; RATE as usize / 25]
    }

    #[test]
    fn echo_tor_holds_echo_while_the_tutor_speaks_and_opens_for_a_loud_sentence() {
        // Interrupting off: not even loud sound goes out while the tutor speaks.
        let mut aus = EchoTor::neu(&Regeln {
            unterbrechen_erlaubt: false,
            ..regeln()
        });
        for _ in 0..50 {
            assert!(aus.durch(&stueck(0.5), true).is_empty());
        }
        assert_eq!(aus.durch(&stueck(0.5), false), stueck(0.5));

        // Interrupting on: echo below the level stays in, however long.
        let mut tor = EchoTor::neu(&regeln());
        for _ in 0..50 {
            assert!(tor.durch(&stueck(0.05), true).is_empty());
        }
        // A loud sentence opens it after its time, with the held start first.
        let mut raus = Vec::new();
        let mut stuecke = 0;
        while raus.is_empty() {
            raus = tor.durch(&stueck(0.3), true);
            stuecke += 1;
            assert!(stuecke < 50, "gate never opened");
        }
        assert!(
            stuecke * 40 >= MIN_REDE_MS as usize,
            "opened after {stuecke} pieces"
        );
        assert!(
            raus.len() > stueck(0.3).len(),
            "held start of the sentence goes out"
        );
        assert!(raus.len() <= ((VORLAUF_MS + MIN_REDE_MS) * RATE as u64 / 1000) as usize);
        assert_eq!(tor.durch(&stueck(0.01), true), stueck(0.01), "stays open");

        // Once the tutor is quiet everything passes and the gate starts closed again.
        assert_eq!(tor.durch(&stueck(0.01), false), stueck(0.01));
        assert!(tor.durch(&stueck(0.05), true).is_empty());
    }

    /// Runs `ms` of speech or silence through the rules and collects what they say.
    fn lauf(z: &mut Zuhoerer, spricht: bool, ms: u64) -> Vec<Takt> {
        (0..ms / 16).filter_map(|_| z.takt(spricht, 16)).collect()
    }

    #[test]
    fn a_turn_begins_after_real_speech_and_is_checked_after_the_pause() {
        let mut z = Zuhoerer::neu(regeln());
        assert!(lauf(&mut z, true, 160).is_empty(), "a click is no turn");
        assert!(lauf(&mut z, false, 400).is_empty());
        assert_eq!(lauf(&mut z, true, 800), [Takt::Beginnt]);
        assert!(
            lauf(&mut z, false, 900).is_empty(),
            "normal patience waits 1 s"
        );
        assert_eq!(lauf(&mut z, false, 200), [Takt::Pruefe]);
        assert!(z.gehoert("Was ist ein Feld?"));
        assert!(!z.redet());
    }

    #[test]
    fn patience_sets_the_pause() {
        for (geduld, pause) in [
            (Geduld::Ungeduldig, 600),
            (Geduld::Normal, 1000),
            (Geduld::Geduldig, 1600),
        ] {
            let mut z = Zuhoerer::neu(Regeln { geduld, ..regeln() });
            lauf(&mut z, true, 400);
            assert!(lauf(&mut z, false, pause - 32).is_empty(), "{geduld:?}");
            assert_eq!(lauf(&mut z, false, 64), [Takt::Pruefe], "{geduld:?}");
        }
    }

    #[test]
    fn after_weil_he_waits_longer_and_does_not_interrupt() {
        let mut z = Zuhoerer::neu(regeln());
        lauf(&mut z, true, 800);
        assert_eq!(lauf(&mut z, false, 1008), [Takt::Pruefe]);
        assert!(!z.gehoert("Das Feld verschwindet, weil"), "keeps listening");
        assert!(z.redet());
        // Three times the pause in all, counted from his last word.
        assert!(lauf(&mut z, false, 1900).is_empty());
        assert_eq!(lauf(&mut z, false, 160), [Takt::Pruefe]);
        assert!(z.gehoert("Das Feld verschwindet, weil"), "only once longer");
    }

    #[test]
    fn going_on_after_the_word_brings_back_the_normal_pause() {
        let mut z = Zuhoerer::neu(regeln());
        lauf(&mut z, true, 800);
        lauf(&mut z, false, 1008);
        assert!(!z.gehoert("Ich denke, also"));
        assert!(
            lauf(&mut z, true, 800).is_empty(),
            "same turn, no new begin"
        );
        assert_eq!(lauf(&mut z, false, 1008), [Takt::Pruefe]);
        assert!(
            !z.gehoert("Ich denke, also bin ich und"),
            "a new word, longer again"
        );
        lauf(&mut z, false, 2000);
        assert!(z.gehoert("Ich denke, also bin ich und"));
    }

    #[test]
    fn the_words_are_his_and_punctuation_does_not_matter() {
        let w = regeln().woerter;
        assert!(endet_mit_wort("Weil", &w));
        assert!(endet_mit_wort("…, aber…", &w));
        assert!(endet_mit_wort("Ja UND", &w));
        assert!(!endet_mit_wort("Und dann?", &w));
        assert!(!endet_mit_wort("", &w));
        let eigen = vec!["sozusagen".to_string()];
        assert!(endet_mit_wort("Das ist sozusagen", &eigen));
        assert!(!endet_mit_wort("Das ist, weil", &eigen));
    }

    #[test]
    fn noise_that_writes_no_words_ends_the_turn_without_sending() {
        let mut z = Zuhoerer::neu(regeln());
        lauf(&mut z, true, 400);
        lauf(&mut z, false, 1008);
        assert!(!z.gehoert("  "));
        assert!(!z.redet());
    }

    #[test]
    fn five_minutes_of_silence_switch_it_off_but_the_tutor_speaking_is_no_silence() {
        let mut z = Zuhoerer::neu(regeln());
        assert!(lauf(&mut z, false, 299_000).is_empty());
        assert_eq!(lauf(&mut z, false, 1_008), [Takt::Aus]);

        let mut z = Zuhoerer::neu(regeln());
        lauf(&mut z, false, 200_000);
        z.wach();
        assert!(lauf(&mut z, false, 200_000).is_empty());

        let mut z = Zuhoerer::neu(Regeln {
            aus_nach_s: 60,
            ..regeln()
        });
        assert_eq!(lauf(&mut z, false, 60_016), [Takt::Aus]);
    }

    #[test]
    fn the_ear_kept_awake_does_not_switch_off_and_counts_anew_after() {
        let mut ohr = Ohr::neu(
            Regeln {
                aus_nach_s: 1,
                ..regeln()
            },
            Box::new(|_: &[f32]| false),
        );
        let still = [0.0; RAHMEN];
        let lauf = |ohr: &mut Ohr, ms: u64, wach: bool| {
            let mut aus = 0;
            for _ in 0..ms / RAHMEN_MS {
                if wach {
                    ohr.wach();
                }
                if ohr.schritt(&still, false) == OhrSchritt::Aus {
                    aus += 1;
                }
            }
            aus
        };
        assert_eq!(
            lauf(&mut ohr, 3_000, true),
            0,
            "kept awake for three times the limit"
        );
        assert_eq!(lauf(&mut ohr, 900, false), 0, "the clock starts anew");
        assert_eq!(lauf(&mut ohr, 200, false), 1);
    }

    #[test]
    fn settings_without_fields_keep_the_defaults() {
        let r: Regeln = serde_json::from_str(r#"{"geduld":"geduldig"}"#).unwrap();
        assert_eq!(r.geduld, Geduld::Geduldig);
        assert_eq!(r.aus_nach_s, 300);
        assert_eq!(r.woerter, ["weil", "aber", "und", "also"]);
        assert_eq!(r.unterbrechen, Unterbrechen::Normal);
        assert!(r.unterbrechen_erlaubt);
    }

    /// Writes down how long the audio was in seconds, so the test sees what reached it.
    struct Laenge;
    impl Erkenner for Laenge {
        fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler> {
            Ok(format!("{} Proben", pcm.len()))
        }
    }

    struct Transkript(&'static str);
    impl Erkenner for Transkript {
        fn erkenne(&mut self, _: &[f32]) -> Result<String, Fehler> {
            Ok(self.0.into())
        }
    }

    fn laut(ms: usize) -> Vec<f32> {
        (0..ms * 16).map(|i| 0.3 * (i as f32 * 0.3).sin()).collect()
    }

    fn pegel_erkennung() -> Erkennung {
        Box::new(|r: &[f32]| pegel(r) > 0.01)
    }

    #[test]
    fn the_ear_sends_his_turn_with_its_start_and_nothing_else() {
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        let mut e = Laenge;
        let mut alles = Vec::new();
        for teil in [vec![0.0; 16 * 3000], laut(1000), vec![0.0; 16 * 1200]] {
            // In pieces as a microphone delivers them, not on frame borders.
            for stueck in teil.chunks(1000) {
                alles.extend(ohr.hoere(stueck, false, &mut e).unwrap());
            }
        }
        assert_eq!(alles.len(), 2, "{alles:?}");
        assert!(
            matches!(&alles[0], Meldung::Beginnt { ausloeser, .. } if ausloeser == "lokal"),
            "{alles:?}"
        );
        let Meldung::Gehoert { text } = &alles[1] else {
            panic!("{alles:?}")
        };
        let proben: usize = text.split(' ').next().unwrap().parse().unwrap();
        // The second of speech, what came just before it and the pause; not the 3 s of silence.
        assert!(proben >= 16 * 1000 + 16 * 500, "{proben}");
        assert!(proben <= 16 * (1000 + 750 + 1100), "{proben}");
    }

    #[test]
    fn while_the_tutor_speaks_only_louder_speech_interrupts_him() {
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        let leise: Vec<f32> = laut(1000).iter().map(|s| s * 0.1).collect();
        assert!(ohr.hoere(&leise, true, &mut Laenge).unwrap().is_empty());
        let m = ohr.hoere(&laut(600), true, &mut Laenge).unwrap();
        assert_eq!(m.len(), 1, "{m:?}");
        assert!(
            matches!(&m[0], Meldung::Beginnt { ausloeser, text, pegel_db } if ausloeser == "lokal_probe" && !text.is_empty() && *pegel_db > -25),
            "{m:?}"
        );
    }

    #[test]
    fn a_speech_candidate_without_words_does_not_interrupt() {
        let mut pcm = laut(650);
        pcm.extend(vec![0.0; 16 * 1100]);
        for text in ["…", "[Husten] (lautes Klopfen)"] {
            let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
            assert!(ohr
                .hoere(&pcm, true, &mut Transkript(text))
                .unwrap()
                .is_empty());
            assert!(!ohr.redet());
        }
    }

    #[test]
    fn recordings_pass_both_gates_before_interrupting() {
        for (name, wav, text, unterbricht) in [
            (
                "Klopfen",
                &include_bytes!("../tests/aufnahmen/klopfen.pcm")[..],
                "Wort",
                false,
            ),
            (
                "Rascheln",
                &include_bytes!("../tests/aufnahmen/rascheln.pcm")[..],
                "Wort",
                false,
            ),
            (
                "Tippen",
                &include_bytes!("../tests/aufnahmen/tippen.pcm")[..],
                "Wort",
                false,
            ),
            (
                "Husten",
                &include_bytes!("../tests/aufnahmen/husten.pcm")[..],
                "Wort",
                false,
            ),
            (
                "Wort",
                &include_bytes!("../tests/aufnahmen/wort.pcm")[..],
                "[Husten] True",
                true,
            ),
            (
                "Satz",
                &include_bytes!("../tests/aufnahmen/satz.pcm")[..],
                "Where is my brother now?",
                true,
            ),
            (
                "VAD ohne Wort",
                &include_bytes!("../tests/aufnahmen/satz.pcm")[..],
                "",
                false,
            ),
        ] {
            let mut pcm: Vec<_> = wav
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&b| f32::from(i16::from_le_bytes(b)) / 32768.0)
                .collect();
            pcm.extend([0.0; 320 * 16]);
            let mut ohr = Ohr::neu(regeln(), earshot());
            let mut erkenner = Transkript(text);
            let mut meldungen = Vec::new();
            for block in pcm.chunks(960) {
                meldungen.extend(ohr.hoere(block, true, &mut erkenner).unwrap());
            }
            let hat_beginnt = meldungen
                .iter()
                .any(|m| matches!(m, Meldung::Beginnt { .. }));
            assert_eq!(hat_beginnt, unterbricht, "{name}");
            meldungen.extend(ohr.hoere(&[0.0; 1100 * 16], true, &mut erkenner).unwrap());
            if unterbricht {
                assert_eq!(meldungen.len(), 2, "{name}: {meldungen:?}");
                assert!(
                    matches!(&meldungen[0], Meldung::Beginnt { text: t, .. } if t == text),
                    "{name}: {meldungen:?}"
                );
                assert_eq!(
                    meldungen[1],
                    Meldung::Gehoert { text: text.into() },
                    "{name}"
                );
            } else {
                assert!(meldungen.is_empty(), "{name}: {meldungen:?}");
            }
        }
    }

    #[test]
    fn tutor_voice_played_back_into_mic_never_interrupts() {
        // Feed the recorded sentence right back as mic input while the tutor speaks the same words.
        let wav = &include_bytes!("../tests/aufnahmen/satz.pcm")[..];
        let mut pcm: Vec<_> = wav
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&b| f32::from(i16::from_le_bytes(b)) / 32768.0)
            .collect();
        pcm.extend([0.0; 320 * 16]);
        let mut ohr = Ohr::neu(regeln(), earshot());
        let tutor_text = "Where is my brother now?";
        let mut erkenner = Transkript("Where is my brother");
        let mut meldungen = Vec::new();
        for block in pcm.chunks(960) {
            meldungen.extend(
                ohr.hoere_mit_echo(block, true, tutor_text, &mut erkenner)
                    .unwrap(),
            );
        }
        // Even if the tutor stops speaking right before the pause ends, the echo stays ignored.
        meldungen.extend(
            ohr.hoere_mit_echo(&[0.0; 1100 * 16], false, "", &mut erkenner)
                .unwrap(),
        );
        assert!(meldungen.is_empty(), "{meldungen:?}");

        // A genuinely new word while the tutor speaks still interrupts.
        let mut ohr = Ohr::neu(regeln(), earshot());
        let mut neu = Transkript("Moment, brother?");
        let mut meldungen = Vec::new();
        for block in pcm.chunks(960) {
            meldungen.extend(
                ohr.hoere_mit_echo(block, true, tutor_text, &mut neu)
                    .unwrap(),
            );
        }
        assert!(
            meldungen
                .iter()
                .any(|m| matches!(m, Meldung::Beginnt { .. })),
            "{meldungen:?}"
        );
    }

    #[test]
    fn plan_b_ignores_microphone_while_tutor_speaks_and_listens_immediately_after() {
        let r = Regeln {
            unterbrechen_erlaubt: false,
            ..regeln()
        };
        let mut ohr = Ohr::neu(r, pegel_erkennung());
        // Loud speech with a different word while tutor speaks: ignored.
        assert!(ohr
            .hoere(&laut(1000), true, &mut Transkript("Stopp"))
            .unwrap()
            .is_empty());
        assert!(!ohr.redet());
        // As soon as the tutor stops speaking, speech is heard immediately.
        let mut m = ohr
            .hoere(&laut(600), false, &mut Transkript("Stopp"))
            .unwrap();
        m.extend(
            ohr.hoere(&[0.0; 16 * 1100], false, &mut Transkript("Stopp"))
                .unwrap(),
        );
        assert_eq!(m.len(), 2, "{m:?}");
        assert!(
            matches!(&m[0], Meldung::Beginnt { ausloeser, text, .. } if ausloeser == "lokal" && text == "Stopp")
        );
        assert_eq!(
            m[1],
            Meldung::Gehoert {
                text: "Stopp".into()
            }
        );
    }

    #[test]
    fn thinking_phase_ignores_short_noises_and_sniffles_without_words() {
        // Real noise recordings during thinking phase (tutor_spricht = false): never interrupt.
        for (name, wav) in [
            (
                "Klopfen",
                &include_bytes!("../tests/aufnahmen/klopfen.pcm")[..],
            ),
            (
                "Rascheln",
                &include_bytes!("../tests/aufnahmen/rascheln.pcm")[..],
            ),
            (
                "Tippen",
                &include_bytes!("../tests/aufnahmen/tippen.pcm")[..],
            ),
            (
                "Husten",
                &include_bytes!("../tests/aufnahmen/husten.pcm")[..],
            ),
        ] {
            let mut pcm: Vec<_> = wav
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&b| f32::from(i16::from_le_bytes(b)) / 32768.0)
                .collect();
            pcm.extend([0.0; 1100 * 16]);
            let mut ohr = Ohr::neu(regeln(), earshot());
            let m = ohr.hoere(&pcm, false, &mut Transkript("Wort")).unwrap();
            assert!(m.is_empty(), "{name}: {m:?}");
        }
        // Longer sniffle passing VAD during thinking phase with no word in transcript: ignored.
        let mut schniefen = laut(650);
        schniefen.extend(vec![0.0; 16 * 1100]);
        for text in ["", "…", "[Schniefen]", "(Schniefen)"] {
            let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
            let m = ohr.hoere(&schniefen, false, &mut Transkript(text)).unwrap();
            assert!(m.is_empty(), "{text}: {m:?}");
        }
    }

    /// Everything one frame after the other, the tutor speaking; whether he was interrupted.
    fn unterbricht(regeln: Regeln, teile: &[Vec<f32>]) -> bool {
        let mut ohr = Ohr::neu(regeln, pegel_erkennung());
        teile.iter().any(|t| {
            ohr.hoere(t, true, &mut Laenge)
                .unwrap()
                .iter()
                .any(|m| matches!(m, Meldung::Beginnt { .. }))
        })
    }

    #[test]
    fn noise_clicks_and_a_short_mhm_do_not_interrupt_the_tutor_but_speech_does() {
        let still = vec![0.0; 16 * 200];
        let klick: Vec<f32> = (0..16 * 300)
            .map(|i| if i < 80 { 0.9 } else { 0.0 })
            .collect();
        // Keys: a short loud burst every 120 ms.
        let tasten: Vec<f32> = (0..16 * 1500)
            .map(|i| if i % (16 * 120) < 128 { 0.6 } else { 0.0 })
            .collect();
        // RMS about 0.064: above the level before 0.8.12 (0.05), below the one now; long enough
        // for the smoothed level to settle.
        let echo: Vec<f32> = laut(3000).iter().map(|s| s * 0.3).collect();
        for (was, teile) in [
            ("click", vec![klick]),
            ("keys", vec![tasten]),
            ("mhm", vec![laut(300), still.clone(), laut(300)]),
            ("echo of his own voice", vec![echo]),
            ("under 300 ms", vec![laut(250)]),
        ] {
            assert!(!unterbricht(regeln(), &teile), "{was}");
        }
        assert!(unterbricht(regeln(), &[laut(600)]), "600 ms of speech");
        // Real speech dips between syllables; the detector still hears speech there.
        let silben: Vec<f32> = (0..4)
            .flat_map(|_| [laut(150), laut(60).iter().map(|s| s * 0.15).collect()])
            .flatten()
            .collect();
        assert!(unterbricht(regeln(), &[silben]), "speech with dips");
    }

    #[test]
    fn how_easily_he_interrupts_is_a_setting() {
        let leicht = Regeln {
            unterbrechen: Unterbrechen::Leicht,
            ..regeln()
        };
        assert!(unterbricht(leicht, &[laut(400), vec![0.0; 16 * 200]]));
        let schwer = Regeln {
            unterbrechen: Unterbrechen::Schwer,
            ..regeln()
        };
        assert!(!unterbricht(schwer.clone(), &[laut(600)]));
        assert!(unterbricht(schwer, &[laut(1200)]));
        let r: Regeln = serde_json::from_str(r#"{"unterbrechen":"schwer"}"#).unwrap();
        assert_eq!(r.unterbrechen, Unterbrechen::Schwer);
    }

    #[test]
    fn between_tutor_sentences_it_also_waits_for_speech_and_a_word() {
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        assert!(ohr
            .hoere(&laut(288), false, &mut Laenge)
            .unwrap()
            .is_empty());
        assert!(ohr
            .hoere(&laut(160), false, &mut Laenge)
            .unwrap()
            .is_empty());
        assert!(matches!(
            ohr.hoere(&[0.0; 16 * 1100], false, &mut Laenge).unwrap()[0],
            Meldung::Beginnt { .. }
        ));
    }

    #[test]
    fn the_detector_hears_no_speech_in_silence() {
        let mut e = earshot();
        assert!((0..20).all(|_| !e(&[0.0; RAHMEN])));
    }

    #[test]
    fn echo_tor_opens_also_for_sub_millisecond_chunks() {
        let mut tor = EchoTor::neu(&regeln());
        let klein = vec![0.3f32; 8]; // 0.5 ms at 16 kHz
        let mut geoeffnet = false;
        for _ in 0..2_000 {
            if !tor.durch(&klein, true).is_empty() {
                geoeffnet = true;
                break;
            }
        }
        assert!(geoeffnet, "EchoTor must also open for 0.5 ms chunks");
    }

    #[test]
    fn plan_b_resets_an_already_open_turn_when_tutor_starts_speaking() {
        let r = Regeln {
            unterbrechen_erlaubt: false,
            ..regeln()
        };
        let mut ohr = Ohr::neu(r, pegel_erkennung());
        // User starts speaking before the tutor takes over.
        let _ = ohr.hoere(&laut(400), false, &mut Laenge).unwrap();
        assert!(ohr.redet());
        // Tutor starts speaking with interrupting disabled.
        let _ = ohr.hoere(&laut(200), true, &mut Laenge).unwrap();
        assert!(!ohr.redet());
        assert!(ohr.rede().is_empty());
    }

    #[test]
    fn rede_buffer_is_capped_during_continuous_speech() {
        let mut ohr = Ohr::neu(regeln(), Box::new(|_| true));
        let rahmen = [0.2f32; RAHMEN];
        let max_samples = 5 * 60 * RATE as usize;
        let schritte = max_samples / RAHMEN + 50;
        for _ in 0..schritte {
            let _ = ohr.schritt(&rahmen, false);
        }
        assert!(ohr.rede().len() <= max_samples);
    }

    #[test]
    fn ohr_smart_turn_ends_quickly_when_model_reports_complete() {
        let mut ohr = Ohr::neu(
            Regeln {
                geduld: Geduld::Geduldig,
                ..regeln()
            },
            pegel_erkennung(),
        )
        .mit_turn_pruefer(Box::new(|_| 0.9));
        for r in ohr.nimm_rahmen(&laut(600)) {
            let _ = ohr.schritt(&r, false);
        }
        assert!(ohr.redet());
        let still = [0.0f32; RAHMEN];
        let mut pruefe_nach_ms = None;
        for i in 1..=(1600 / RAHMEN_MS) {
            if ohr.schritt(&still, false) == OhrSchritt::Pruefe {
                pruefe_nach_ms = Some(i * RAHMEN_MS);
                break;
            }
        }
        let ms = pruefe_nach_ms.expect("Pruefe must trigger quickly");
        assert!(
            ms <= SMART_TURN_MIN_STILLE_MS + RAHMEN_MS,
            "expected fast end around {SMART_TURN_MIN_STILLE_MS} ms, got {ms} ms"
        );
    }

    #[test]
    fn ohr_smart_turn_holds_thinking_pause_and_falls_back_on_long_silence() {
        let aufrufe = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let zaehler = std::sync::Arc::clone(&aufrufe);
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung()).mit_turn_pruefer(Box::new(move |_| {
            zaehler.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            0.1
        }));
        for r in ohr.nimm_rahmen(&laut(600)) {
            let _ = ohr.schritt(&r, false);
        }
        assert!(ohr.redet());
        let still = [0.0f32; RAHMEN];
        // Well past normal 1000 ms pause: must stay open and evaluate Smart Turn only once.
        for _ in 0..(1400 / RAHMEN_MS) {
            assert_ne!(ohr.schritt(&still, false), OhrSchritt::Pruefe);
        }
        assert_eq!(aufrufe.load(std::sync::atomic::Ordering::Relaxed), 1);
        // Hard fallback (3 * 1000 ms) eventually ends the turn cleanly.
        let mut ausgeloest = false;
        for _ in 0..(1800 / RAHMEN_MS) {
            if ohr.schritt(&still, false) == OhrSchritt::Pruefe {
                ausgeloest = true;
                break;
            }
        }
        assert!(ausgeloest, "hard fallback must trigger after long silence");
        assert!(ohr.bestaetige("Das Feld verschwindet, weil"));
        assert_eq!(
            ohr.gehoert("Das Feld verschwindet, weil".into()),
            Some(Meldung::Gehoert {
                text: "Das Feld verschwindet, weil".into()
            })
        );
        assert!(!ohr.redet());
    }

    #[test]
    fn short_user_answers_after_tutor_finishes_are_not_swallowed_as_echo() {
        let tutor_text = "Ist die Energie erhalten? Sag Ja oder Nein, oder F = m a.";
        for antwort in ["Ja", "Nein", "F = m a", "Energie"] {
            let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
            // Echo opens a turn while the tutor is still speaking.
            let m = ohr
                .hoere_mit_echo(&laut(400), true, tutor_text, &mut Transkript(antwort))
                .unwrap();
            assert!(
                m.is_empty(),
                "{antwort}: echo while tutor speaks must not interrupt: {m:?}"
            );
            assert!(ohr.redet());

            // Tutor finishes speaking; after the short reverb window the user answers.
            let mut meldungen = Vec::new();
            meldungen.extend(
                ohr.hoere_mit_echo(&[0.0; 16 * 400], false, "", &mut Transkript(antwort))
                    .unwrap(),
            );
            meldungen.extend(
                ohr.hoere_mit_echo(&laut(400), false, "", &mut Transkript(antwort))
                    .unwrap(),
            );
            meldungen.extend(
                ohr.hoere_mit_echo(&[0.0; 16 * 1100], false, "", &mut Transkript(antwort))
                    .unwrap(),
            );
            assert!(
                meldungen.contains(&Meldung::Gehoert {
                    text: antwort.into()
                }),
                "{antwort}: short answer after tutor stopped must not be swallowed: {meldungen:?}"
            );
        }

        // Residual echo solely within the short reverb tail after tutor stops stays filtered.
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        let mut meldungen = Vec::new();
        meldungen.extend(
            ohr.hoere_mit_echo(&laut(400), true, tutor_text, &mut Transkript("Energie"))
                .unwrap(),
        );
        meldungen.extend(
            ohr.hoere_mit_echo(&laut(200), false, "", &mut Transkript("Energie"))
                .unwrap(),
        );
        meldungen.extend(
            ohr.hoere_mit_echo(&[0.0; 16 * 1100], false, "", &mut Transkript("Energie"))
                .unwrap(),
        );
        assert!(
            meldungen.is_empty(),
            "echo within reverb tail must stay filtered: {meldungen:?}"
        );
    }

    #[test]
    fn tutor_echo_buffer_is_capped_and_keeps_recent_words() {
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        for i in 0..400 {
            ohr.setze_tutor_text(&format!("Übungsabschnitt_{i} mit Feldlinien und Fluss."));
        }
        assert!(
            ohr.tutor_echo.len() <= MAX_TUTOR_ECHO_BYTES,
            "tutor_echo exceeded cap: {} > {MAX_TUTOR_ECHO_BYTES}",
            ohr.tutor_echo.len()
        );
        assert!(ohr.tutor_echo.contains("Übungsabschnitt_399"));
        assert!(!hat_eigenes_wort("Übungsabschnitt_399", &ohr.tutor_echo));
    }

    #[test]
    fn tutor_echo_cap_handles_multibyte_whitespace_without_panicking() {
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        for i in 0..300 {
            ohr.setze_tutor_text(&format!("9,81\u{00A0}m/s²\u{202F}Abschnitt_{i}"));
        }
        assert!(
            ohr.tutor_echo.len() <= MAX_TUTOR_ECHO_BYTES,
            "tutor_echo exceeded cap: {} > {MAX_TUTOR_ECHO_BYTES}",
            ohr.tutor_echo.len()
        );
        assert!(ohr.tutor_echo.contains("Abschnitt_299"));
    }

    #[test]
    fn ohr_abbrechen_clears_buffers_cleanly_across_rapid_double_barge_in() {
        let mut ohr = Ohr::neu(regeln(), pegel_erkennung());
        // Feed partial frame + open a speech turn + record tutor echo.
        let _ = ohr.nimm_rahmen(&[0.2; 100]);
        let _ = ohr
            .hoere_mit_echo(
                &laut(400),
                true,
                "Erster Satz des Tutors",
                &mut Transkript("Unterbrechung eins"),
            )
            .unwrap();
        assert!(ohr.redet());
        assert!(!ohr.rede().is_empty());

        // First barge-in / stop: everything cleared atomically.
        ohr.abbrechen();
        assert!(!ohr.redet());
        assert!(!ohr.bestaetigt());
        assert!(ohr.rede().is_empty());
        assert!(ohr.rest.is_empty());
        assert!(ohr.tutor_echo.is_empty());

        // Second rapid barge-in / turn right after: clean start with no leftover audio or echo.
        let mut meldungen = Vec::new();
        meldungen.extend(
            ohr.hoere_mit_echo(&laut(400), false, "", &mut Transkript("Zweite Frage"))
                .unwrap(),
        );
        meldungen.extend(
            ohr.hoere_mit_echo(
                &[0.0; 16 * 1100],
                false,
                "",
                &mut Transkript("Zweite Frage"),
            )
            .unwrap(),
        );
        assert!(meldungen.contains(&Meldung::Gehoert {
            text: "Zweite Frage".into()
        }));
    }

    #[test]
    fn echo_tor_abbrechen_and_oversized_burst_stay_bounded() {
        let mut tor = EchoTor::neu(&regeln());
        // Oversized quiet burst while tutor speaks must not grow vorlauf beyond halte.
        let riesig = vec![0.02; RATE as usize * 5];
        assert!(tor.durch(&riesig, true).is_empty());
        let halte = ((VORLAUF_MS + MIN_REDE_MS) * u64::from(RATE) / 1000) as usize;
        assert!(tor.vorlauf.len() <= halte);

        tor.abbrechen();
        assert!(tor.vorlauf.is_empty());
        assert!(!tor.offen);
        assert_eq!(tor.laut_samples, 0);
    }
}
