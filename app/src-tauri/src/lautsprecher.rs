//! The tutor's voice out of the speakers (0.6.5) via `cpal`, like the microphone: not through the
//! webview, so the audio never crosses the IPC. Samples are pre-buffered slightly before playback
//! starts so streaming jitter does not cause mid-sentence underruns; what is not yet there plays as
//! silence.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;

use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};

const KEIN_LAUTSPRECHER: &str =
    "Es wurde kein Lautsprecher gefunden. Wähle in den Systemeinstellungen ein Ausgabegerät.";

/// Jitter pre-buffer before starting playback from idle (0.8.14, LV1): prevents mid-sentence
/// underruns when streaming chunks arrive unevenly over the network.
pub const VORPUFFER_MS: u64 = 180;

struct Puffer {
    roh: VecDeque<f32>,
    samples: VecDeque<f32>,
    rate: u32,
    strecker: lern_sprache::strecken::Strecker,
    tempo: Option<Arc<AtomicU32>>,
    vorpuffer: usize,
    spielt: bool,
    freigegeben: bool,
    /// Paused by him (VP1): the device gets silence and the queue keeps its place.
    pausiert: bool,
    unterlaeufe: u64,
    unterlauf_samples: u64,
}

impl Puffer {
    fn neu(rate: u32) -> Self {
        Self::mit_tempo_quelle(rate, None)
    }

    #[cfg(test)]
    fn mit_tempo(rate: u32, tempo: Arc<AtomicU32>) -> Self {
        Self::mit_tempo_quelle(rate, Some(tempo))
    }

    fn mit_tempo_quelle(rate: u32, tempo: Option<Arc<AtomicU32>>) -> Self {
        let vorpuffer = ((u64::from(rate) * VORPUFFER_MS) / 1000) as usize;
        Self {
            roh: VecDeque::new(),
            samples: VecDeque::new(),
            rate,
            strecker: lern_sprache::strecken::Strecker::neu(rate),
            tempo,
            vorpuffer,
            spielt: false,
            freigegeben: false,
            pausiert: false,
            unterlaeufe: 0,
            unterlauf_samples: 0,
        }
    }

    fn setze_rate(&mut self, rate: u32) {
        self.rate = rate;
        self.vorpuffer = ((u64::from(rate) * VORPUFFER_MS) / 1000) as usize;
        self.strecker = lern_sprache::strecken::Strecker::neu(rate);
    }

    fn aktuelles_tempo(&self) -> f64 {
        let t = match &self.tempo {
            Some(quelle) => f64::from(f32::from_bits(quelle.load(Ordering::Acquire))),
            None => crate::live::sprech_tempo(),
        };
        if t.is_finite() {
            t.clamp(0.25, 4.0)
        } else {
            1.0
        }
    }

    fn gib(&mut self, pcm: &[f32]) {
        self.freigegeben = false;
        self.roh.extend(pcm);
    }

    /// Remaining output samples at the current tempo.
    fn uebrig(&self) -> usize {
        let roh = ((self.roh.len() as f64) / self.aktuelles_tempo()).ceil() as usize;
        self.samples.len() + roh
    }

    fn still(&mut self) {
        self.roh.clear();
        self.samples.clear();
        self.strecker = lern_sprache::strecken::Strecker::neu(self.rate);
        self.spielt = false;
        self.freigegeben = false;
        self.pausiert = false;
    }

    /// Pulls and stretches only enough raw audio for the device buffer right now, so a tempo
    /// change reaches the speakers within one callback instead of waiting for pre-stretched audio.
    fn strecke_bis(&mut self, gebraucht: usize) {
        let tempo = self.aktuelles_tempo();
        let mindest = ((u64::from(self.rate) / 100) as usize).max(16);
        while self.samples.len() < gebraucht {
            if !self.roh.is_empty() {
                let fehlt = gebraucht - self.samples.len();
                let schritt = ((fehlt as f64 * tempo).ceil() as usize)
                    .max(mindest)
                    .min(self.roh.len());
                let stueck: Vec<f32> = self.roh.drain(..schritt).collect();
                let aus = self.strecker.schiebe(&stueck, tempo);
                self.samples.extend(aus);
            } else {
                if self.freigegeben {
                    let rest = self.strecker.beende(tempo);
                    self.samples.extend(rest);
                }
                break;
            }
        }
    }
}

type Warteschlange = Arc<Mutex<Puffer>>;

fn sperre(q: &Warteschlange) -> std::sync::MutexGuard<'_, Puffer> {
    q.lock().unwrap_or_else(|e| e.into_inner())
}

/// 16-bit little-endian PCM (what ElevenLabs sends) as samples in [-1, 1]. An odd last byte is
/// dropped.
#[cfg(test)]
pub fn aus_pcm16(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0)
        .collect()
}

/// From `von` to `nach` Hz by linear interpolation; enough for a voice going to the speakers.
#[cfg(test)]
pub fn umrechnen(pcm: &[f32], von: u32, nach: u32) -> Vec<f32> {
    if von == nach || pcm.is_empty() || von == 0 || nach == 0 {
        return pcm.to_vec();
    }
    let schritt = f64::from(von) / f64::from(nach);
    let laenge = (pcm.len() as f64 / schritt).round() as usize;
    (0..laenge)
        .map(|i| {
            let ort = i as f64 * schritt;
            let a = (ort as usize).min(pcm.len() - 1);
            let b = (a + 1).min(pcm.len() - 1);
            let rest = (ort - a as f64) as f32;
            pcm[a] + (pcm[b] - pcm[a]) * rest
        })
        .collect()
}

/// Stateful PCM16 decoder + linear resampler for streamed audio chunks: carries any odd trailing
/// byte and the interpolation phase across chunk boundaries so chunks never click or misalign.
pub struct PcmUmrechner {
    von: u32,
    nach: u32,
    rest_byte: Option<u8>,
    letztes: Option<f32>,
    phase: f64,
}

impl PcmUmrechner {
    pub fn neu(von: u32, nach: u32) -> Self {
        Self {
            von,
            nach,
            rest_byte: None,
            letztes: None,
            phase: 0.0,
        }
    }

    pub fn verarbeite(&mut self, bytes: &[u8]) -> Vec<f32> {
        let mut neu = Vec::with_capacity(bytes.len().div_ceil(2));
        let mut rest = bytes;
        if let Some(alt) = self.rest_byte.take() {
            if let Some((&erstes, danach)) = rest.split_first() {
                neu.push(f32::from(i16::from_le_bytes([alt, erstes])) / 32768.0);
                rest = danach;
            } else {
                self.rest_byte = Some(alt);
                return Vec::new();
            }
        }
        let (paare, uebrig) = rest.as_chunks::<2>();
        for b in paare {
            neu.push(f32::from(i16::from_le_bytes(*b)) / 32768.0);
        }
        if let Some(&b) = uebrig.first() {
            self.rest_byte = Some(b);
        }
        if neu.is_empty() {
            return Vec::new();
        }
        if self.von == self.nach || self.von == 0 || self.nach == 0 {
            return neu;
        }
        let schritt = f64::from(self.von) / f64::from(self.nach);
        let mut buf = Vec::with_capacity(neu.len() + usize::from(self.letztes.is_some()));
        if let Some(prev) = self.letztes {
            buf.push(prev);
        }
        buf.extend_from_slice(&neu);
        let grenze = (buf.len() - 1) as f64;
        let mut out = Vec::new();
        while self.phase < grenze {
            let a = self.phase as usize;
            let bruch = (self.phase - a as f64) as f32;
            out.push(buf[a] + (buf[a + 1] - buf[a]) * bruch);
            self.phase += schritt;
        }
        self.letztes = Some(buf[buf.len() - 1]);
        self.phase -= grenze;
        out
    }

    /// Emits the final held sample when the stream ends.
    pub fn beende(&mut self) -> Vec<f32> {
        self.rest_byte = None;
        if let Some(s) = self.letztes.take() {
            if self.phase < 1.0 {
                self.phase = 0.0;
                return vec![s];
            }
        }
        self.phase = 0.0;
        Vec::new()
    }
}

/// Fills one buffer of the device: each frame takes the next sample on all its channels.
fn fuelle<T: SizedSample + FromSample<f32>>(daten: &mut [T], kanaele: usize, q: &Warteschlange) {
    let mut p = sperre(q);
    if p.pausiert {
        daten.fill(T::from_sample(0.0));
        return;
    }
    let bereit = p.samples.len() + p.roh.len();
    if !p.spielt {
        if bereit > 0 && (bereit >= p.vorpuffer || p.freigegeben) {
            p.spielt = true;
        } else {
            daten.fill(T::from_sample(0.0));
            return;
        }
    }
    let schritt = kanaele.max(1);
    let gebraucht = daten.len().div_ceil(schritt);
    p.strecke_bis(gebraucht);
    let mut fehlend = 0u64;
    for frame in daten.chunks_mut(schritt) {
        match p.samples.pop_front() {
            Some(s) => frame.fill(T::from_sample(s)),
            None => {
                frame.fill(T::from_sample(0.0));
                fehlend += 1;
            }
        }
    }
    if fehlend > 0 {
        if p.freigegeben {
            p.spielt = false;
            p.freigegeben = false;
        } else {
            p.unterlaeufe += 1;
            p.unterlauf_samples += fehlend;
        }
    }
}

fn log_lautsprecher_fehler(e: cpal::Error) {
    use std::io::Write;
    let _ = writeln!(std::io::stderr(), "Lautsprecher: {e}");
}

fn baue<T>(
    geraet: &cpal::Device,
    konfig: cpal::StreamConfig,
    q: Warteschlange,
) -> Result<cpal::Stream, cpal::Error>
where
    T: SizedSample + FromSample<f32>,
{
    let kanaele = usize::from(konfig.channels);
    geraet.build_output_stream(
        konfig,
        move |daten: &mut [T], _: &cpal::OutputCallbackInfo| fuelle(daten, kanaele, &q),
        // Never use `eprintln!` inside a cpal callback: a write failure would panic and abort.
        log_lautsprecher_fehler,
        None,
    )
}

fn oeffne_geraet(q: &Warteschlange) -> Result<(cpal::Stream, u32), String> {
    let geraet = crate::geraete::ausgang().ok_or(KEIN_LAUTSPRECHER)?;
    let satz = |e: cpal::Error| format!("Der Lautsprecher ließ sich nicht öffnen: {e}");
    let ausgang = geraet.default_output_config().map_err(satz)?;
    let rate = ausgang.sample_rate();
    sperre(q).setze_rate(rate);
    let konfig = ausgang.config();
    let strom = match ausgang.sample_format() {
        SampleFormat::F32 => baue::<f32>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::F64 => baue::<f64>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::I8 => baue::<i8>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::I16 => baue::<i16>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::I32 => baue::<i32>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::U8 => baue::<u8>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::U16 => baue::<u16>(&geraet, konfig, Arc::clone(q)),
        SampleFormat::U32 => baue::<u32>(&geraet, konfig, Arc::clone(q)),
        andere => {
            return Err(format!(
                "Dieser Lautsprecher erwartet ein unbekanntes Format ({andere})."
            ))
        }
    }
    .map_err(satz)?;
    strom.play().map_err(satz)?;
    Ok((strom, rate))
}

/// The open default output device. Dropping it closes the device.
pub struct Wiedergabe {
    q: Warteschlange,
    rate: u32,
    stopp: Option<mpsc::Sender<()>>,
    faden: Option<thread::JoinHandle<()>>,
}

impl Drop for Wiedergabe {
    fn drop(&mut self) {
        if let Some(stopp) = self.stopp.take() {
            let _ = stopp.send(());
        }
        if let Some(faden) = self.faden.take() {
            let _ = faden.join();
        }
    }
}

impl Wiedergabe {
    pub fn oeffne() -> Result<Self, String> {
        let q: Warteschlange = Arc::new(Mutex::new(Puffer::neu(48_000)));
        let (bereit, offen) = mpsc::channel();
        let (stopp, warte) = mpsc::channel::<()>();
        // A cpal stream must stay on the thread that built it (see `mikrofon`); dropping `Wiedergabe`
        // signals and joins the thread so the device handle finishes closing deterministically.
        let faden = thread::Builder::new()
            .name("lautsprecher-cpal".into())
            .stack_size(crate::TOKIO_STACK_BYTES)
            .spawn({
                let q = Arc::clone(&q);
                move || match oeffne_geraet(&q) {
                    Ok((strom, rate)) => {
                        let _ = bereit.send(Ok(rate));
                        let _ = warte.recv();
                        drop(strom);
                    }
                    Err(e) => {
                        let _ = bereit.send(Err(e));
                    }
                }
            })
            .map_err(|_| KEIN_LAUTSPRECHER.to_string())?;
        let rate = match offen.recv() {
            Ok(Ok(rate)) => rate,
            Ok(Err(e)) => {
                let _ = faden.join();
                return Err(e);
            }
            Err(_) => {
                let _ = faden.join();
                return Err(KEIN_LAUTSPRECHER.to_string());
            }
        };
        Ok(Wiedergabe {
            q,
            rate,
            stopp: Some(stopp),
            faden: Some(faden),
        })
    }

    pub fn rate(&self) -> u32 {
        self.rate
    }

    /// Queues mono samples at [`rate`](Self::rate).
    pub fn gib(&self, pcm: &[f32]) {
        if pcm.is_empty() {
            return;
        }
        sperre(&self.q).gib(pcm);
    }

    /// Signals that no more chunks are expected for the current sentence so short clips play out
    /// immediately and draining to zero does not count as an underrun.
    pub fn freigeben(&self) {
        sperre(&self.q).freigegeben = true;
    }

    /// Estimated remaining output samples at the current tempo.
    pub fn uebrig(&self) -> usize {
        sperre(&self.q).uebrig()
    }

    /// Stops at once: what is queued is dropped, a pause ends with it.
    pub fn still(&self) {
        sperre(&self.q).still();
    }

    /// Holds the voice where it is, or lets it go on from there (VP1).
    pub fn pausiere(&self, an: bool) {
        sperre(&self.q).pausiert = an;
    }

    pub fn pausiert(&self) -> bool {
        sperre(&self.q).pausiert
    }

    /// Underrun count and total silence duration (ms) since the last reset.
    pub fn unterlaeufe(&self) -> (u64, u64) {
        let p = sperre(&self.q);
        let ms = p.unterlauf_samples.saturating_mul(1000) / u64::from(self.rate.max(1));
        (p.unterlaeufe, ms)
    }

    pub fn unterlaeufe_zuruecksetzen(&self) {
        let mut p = sperre(&self.q);
        p.unterlaeufe = 0;
        p.unterlauf_samples = 0;
    }
}

#[cfg(test)]
pub(crate) struct TestAusgabe {
    q: Warteschlange,
    rate: u32,
    tempo: Arc<AtomicU32>,
}

#[cfg(test)]
impl TestAusgabe {
    pub(crate) fn neu(rate: u32, anfangs_tempo: f64) -> Self {
        let tempo = Arc::new(AtomicU32::new(
            (anfangs_tempo.clamp(0.25, 4.0) as f32).to_bits(),
        ));
        let p = Puffer::mit_tempo(rate, Arc::clone(&tempo));
        Self {
            q: Arc::new(Mutex::new(p)),
            rate,
            tempo,
        }
    }

    pub(crate) fn ohne_vorpuffer(self) -> Self {
        sperre(&self.q).vorpuffer = 0;
        self
    }

    pub(crate) fn setze_tempo(&self, wert: f64) {
        self.tempo
            .store((wert.clamp(0.25, 4.0) as f32).to_bits(), Ordering::Release);
    }

    pub(crate) fn tempo(&self) -> f64 {
        f64::from(f32::from_bits(self.tempo.load(Ordering::Acquire)))
    }

    pub(crate) fn pausiere(&self, an: bool) {
        sperre(&self.q).pausiert = an;
    }

    pub(crate) fn spielt(&self) -> bool {
        sperre(&self.q).spielt
    }

    pub(crate) fn spiele_frames(&self, frames: usize) -> Vec<f32> {
        let mut out = vec![0.0f32; frames];
        fuelle(&mut out, 1, &self.q);
        out
    }
}

#[cfg(test)]
impl crate::live::Ausgabe for TestAusgabe {
    fn gib(&self, pcm: &[f32]) {
        if !pcm.is_empty() {
            sperre(&self.q).gib(pcm);
        }
    }
    fn freigeben(&self) {
        sperre(&self.q).freigegeben = true;
    }
    fn uebrig(&self) -> usize {
        sperre(&self.q).uebrig()
    }
    fn rate(&self) -> u32 {
        self.rate
    }
    fn still(&self) {
        sperre(&self.q).still();
    }
    fn pausiere(&self, an: bool) {
        TestAusgabe::pausiere(self, an);
    }
    fn pausiert(&self) -> bool {
        sperre(&self.q).pausiert
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dropping_wiedergabe_waits_for_worker_thread_to_finish() {
        let fertig = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let fertig_faden = Arc::clone(&fertig);
        let (stopp, warte) = mpsc::channel::<()>();
        let faden = thread::spawn(move || {
            let _ = warte.recv();
            thread::sleep(std::time::Duration::from_millis(60));
            fertig_faden.store(true, Ordering::SeqCst);
        });
        let wiedergabe = Wiedergabe {
            q: Arc::new(Mutex::new(Puffer::neu(48_000))),
            rate: 48_000,
            stopp: Some(stopp),
            faden: Some(faden),
        };
        drop(wiedergabe);
        assert!(
            fertig.load(Ordering::SeqCst),
            "Drop must join the output thread before returning so WASAPI handles do not overlap"
        );
    }

    #[test]
    fn pcm16_becomes_samples() {
        let bytes = [0x00, 0x80, 0xff, 0x7f, 0x00, 0x00, 0x01];
        let s = aus_pcm16(&bytes);
        assert_eq!(s.len(), 3);
        assert_eq!(s[0], -1.0);
        assert!((s[1] - 1.0).abs() < 1e-4);
        assert_eq!(s[2], 0.0);
    }

    #[test]
    fn the_voice_keeps_its_length_at_the_rate_of_the_device() {
        let ton: Vec<f32> = (0..24_000).map(|i| (i as f32 * 0.1).sin()).collect();
        assert_eq!(umrechnen(&ton, 24_000, 48_000).len(), 48_000);
        assert_eq!(umrechnen(&ton, 24_000, 44_100).len(), 44_100);
        assert_eq!(umrechnen(&ton, 24_000, 24_000), ton);
        let doppelt = umrechnen(&[0.0, 1.0], 1, 2);
        assert_eq!(doppelt, vec![0.0, 0.5, 1.0, 1.0]);
        assert!(umrechnen(&[], 24_000, 48_000).is_empty());
    }

    #[test]
    fn streaming_resampler_carries_odd_bytes_and_phase_across_chunks() {
        // Three 16-bit samples split across an odd boundary: [0, 16384 (0.5), 32767 (~1.0)].
        let s0 = 0i16.to_le_bytes();
        let s1 = 16384i16.to_le_bytes();
        let s2 = 32767i16.to_le_bytes();
        let mut r = PcmUmrechner::neu(1, 2);
        let a = r.verarbeite(&[s0[0], s0[1], s1[0]]);
        let b = r.verarbeite(&[s1[1], s2[0], s2[1]]);
        let c = r.beende();
        let mut alle = Vec::new();
        alle.extend(a);
        alle.extend(b);
        alle.extend(c);
        assert_eq!(alle.len(), 5);
        assert!((alle[0] - 0.0).abs() < 1e-4);
        assert!((alle[1] - 0.25).abs() < 1e-4);
        assert!((alle[2] - 0.5).abs() < 1e-4);
        assert!((alle[3] - 0.75).abs() < 1e-3);
        assert!((alle[4] - 1.0).abs() < 1e-3);
    }

    #[test]
    fn every_channel_gets_the_sample_and_an_empty_queue_is_silence() {
        let mut p = Puffer::neu(1_000);
        p.vorpuffer = 0;
        p.freigegeben = true;
        p.samples.extend([0.5, -0.5]);
        let q: Warteschlange = Arc::new(Mutex::new(p));
        let mut daten = [9.0f32; 6];
        fuelle(&mut daten, 2, &q);
        assert_eq!(daten, [0.5, 0.5, -0.5, -0.5, 0.0, 0.0]);
        assert_eq!(sperre(&q).unterlaeufe, 0, "normal drain is no underrun");

        let mut ganz = [9i16; 2];
        {
            let mut g = sperre(&q);
            g.samples.push_back(1.0);
            g.freigegeben = true;
        }
        fuelle(&mut ganz, 1, &q);
        assert_eq!(ganz, [i16::MAX, 0]);
    }

    #[test]
    fn a_pause_plays_silence_and_goes_on_at_the_same_sample() {
        let mut p = Puffer::neu(1_000);
        p.vorpuffer = 0;
        p.samples.extend([0.1, 0.2, 0.3]);
        let q: Warteschlange = Arc::new(Mutex::new(p));
        let mut out = [9.0f32; 1];
        fuelle(&mut out, 1, &q);
        assert_eq!(out, [0.1]);
        sperre(&q).pausiert = true;
        let mut still = [9.0f32; 4];
        fuelle(&mut still, 1, &q);
        assert_eq!(still, [0.0; 4]);
        assert_eq!(sperre(&q).samples.len(), 2, "the queue keeps its place");
        assert_eq!(sperre(&q).unterlaeufe, 0, "a pause is no underrun");
        sperre(&q).pausiert = false;
        let mut weiter = [9.0f32; 2];
        fuelle(&mut weiter, 1, &q);
        assert_eq!(weiter, [0.2, 0.3]);
    }

    #[test]
    fn prebuffer_waits_until_full_and_counts_midstream_underruns() {
        let mut p = Puffer::neu(1_000);
        p.vorpuffer = 4;
        p.samples.extend([0.2, 0.3]);
        let q: Warteschlange = Arc::new(Mutex::new(p));
        let mut out = [9.0f32; 2];
        fuelle(&mut out, 1, &q);
        assert_eq!(out, [0.0, 0.0], "holds back until pre-buffer is full");
        assert_eq!(sperre(&q).samples.len(), 2);
        assert_eq!(sperre(&q).unterlaeufe, 0);

        sperre(&q).samples.extend([0.4, 0.5]);
        let mut out6 = [9.0f32; 6];
        fuelle(&mut out6, 1, &q);
        assert_eq!(out6, [0.2, 0.3, 0.4, 0.5, 0.0, 0.0]);
        assert_eq!(sperre(&q).unterlaeufe, 1);
        assert_eq!(sperre(&q).unterlauf_samples, 2);
    }

    #[test]
    fn mid_sentence_speedup_takes_effect_on_already_queued_audio() {
        let out = TestAusgabe::neu(16_000, 1.0).ohne_vorpuffer();
        let ton: Vec<f32> = (0..32_000).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        crate::live::Ausgabe::gib(&out, &ton);
        crate::live::Ausgabe::freigeben(&out);

        for _ in 0..50 {
            let chunk = out.spiele_frames(160);
            assert!(chunk.iter().any(|s| s.abs() > 0.1));
        }
        assert_eq!(crate::live::Ausgabe::uebrig(&out), 24_000);

        out.setze_tempo(2.0);
        let uebrig_nachher = crate::live::Ausgabe::uebrig(&out);
        assert!(
            (11_500..=12_500).contains(&uebrig_nachher),
            "remaining duration should halve immediately: {uebrig_nachher}"
        );

        let mut gesamt = 0usize;
        let mut spitze = 0.0f32;
        while crate::live::Ausgabe::uebrig(&out) > 0 || out.spielt() {
            let chunk = out.spiele_frames(160);
            for s in &chunk {
                spitze = spitze.max(s.abs());
            }
            gesamt += chunk.len();
            assert!(gesamt < 30_000, "queue did not drain: {gesamt}");
        }
        assert!(
            (10_500..=13_500).contains(&gesamt),
            "expected ~12_000 frames after 2x switch, got {gesamt}"
        );
        assert!(spitze > 0.2, "audio turned silent: {spitze}");
    }

    #[test]
    fn mid_sentence_slowdown_stretches_queued_audio_and_keeps_place_across_pause() {
        let out = TestAusgabe::neu(16_000, 1.0).ohne_vorpuffer();
        let ton: Vec<f32> = (0..16_000).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        crate::live::Ausgabe::gib(&out, &ton);
        crate::live::Ausgabe::freigeben(&out);

        for _ in 0..20 {
            out.spiele_frames(160);
        }
        assert_eq!(crate::live::Ausgabe::uebrig(&out), 12_800);

        out.pausiere(true);
        out.setze_tempo(0.5);
        for _ in 0..5 {
            assert_eq!(out.spiele_frames(160), vec![0.0; 160]);
        }
        assert_eq!(crate::live::Ausgabe::uebrig(&out), 25_600);
        out.pausiere(false);

        let mut gesamt = 0usize;
        let mut spitze = 0.0f32;
        while crate::live::Ausgabe::uebrig(&out) > 0 || out.spielt() {
            let chunk = out.spiele_frames(160);
            for s in &chunk {
                spitze = spitze.max(s.abs());
            }
            gesamt += chunk.len();
            assert!(gesamt < 40_000, "queue did not drain: {gesamt}");
        }
        assert!(
            (23_500..=27_500).contains(&gesamt),
            "expected ~25_600 frames after 0.5x switch, got {gesamt}"
        );
        assert!(spitze > 0.2, "audio turned silent: {spitze}");
    }
}
