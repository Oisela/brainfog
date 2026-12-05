//! The tutor's voice out of the speakers (0.6.5) via `cpal`, like the microphone: not through the
//! webview, so the audio never crosses the IPC. Samples are pre-buffered slightly before playback
//! starts so streaming jitter does not cause mid-sentence underruns; what is not yet there plays as
//! silence.

use std::collections::VecDeque;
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
    samples: VecDeque<f32>,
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
        let vorpuffer = ((u64::from(rate) * VORPUFFER_MS) / 1000) as usize;
        Self {
            samples: VecDeque::new(),
            vorpuffer,
            spielt: false,
            freigegeben: false,
            pausiert: false,
            unterlaeufe: 0,
            unterlauf_samples: 0,
        }
    }
}

type Warteschlange = Arc<Mutex<Puffer>>;

fn sperre(q: &Warteschlange) -> std::sync::MutexGuard<'_, Puffer> {
    q.lock().unwrap_or_else(|e| e.into_inner())
}

/// 16-bit little-endian PCM (what ElevenLabs sends) as samples in [-1, 1]. An odd last byte is
/// dropped.
pub fn aus_pcm16(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0)
        .collect()
}

/// From `von` to `nach` Hz by linear interpolation; enough for a voice going to the speakers.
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
    if !p.spielt {
        if !p.samples.is_empty() && (p.samples.len() >= p.vorpuffer || p.freigegeben) {
            p.spielt = true;
        } else {
            daten.fill(T::from_sample(0.0));
            return;
        }
    }
    let mut fehlend = 0u64;
    for frame in daten.chunks_mut(kanaele.max(1)) {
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
        |e| eprintln!("Lautsprecher: {e}"),
        None,
    )
}

fn oeffne_geraet(q: &Warteschlange) -> Result<(cpal::Stream, u32), String> {
    let geraet = crate::geraete::ausgang().ok_or(KEIN_LAUTSPRECHER)?;
    let satz = |e: cpal::Error| format!("Der Lautsprecher ließ sich nicht öffnen: {e}");
    let ausgang = geraet.default_output_config().map_err(satz)?;
    let rate = ausgang.sample_rate();
    {
        let mut p = sperre(q);
        p.vorpuffer = ((u64::from(rate) * VORPUFFER_MS) / 1000) as usize;
    }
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
    _stopp: mpsc::Sender<()>,
}

impl Wiedergabe {
    pub fn oeffne() -> Result<Self, String> {
        let q: Warteschlange = Arc::new(Mutex::new(Puffer::neu(48_000)));
        let (bereit, offen) = mpsc::channel();
        let (stopp, warte) = mpsc::channel::<()>();
        // A cpal stream must stay on the thread that built it (see `mikrofon`); the thread ends
        // when the sender is dropped.
        thread::spawn({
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
        });
        let rate = offen.recv().map_err(|_| KEIN_LAUTSPRECHER.to_string())??;
        Ok(Wiedergabe {
            q,
            rate,
            _stopp: stopp,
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
        let mut p = sperre(&self.q);
        p.freigegeben = false;
        p.samples.extend(pcm);
    }

    /// Signals that no more chunks are expected for the current sentence so short clips play out
    /// immediately and draining to zero does not count as an underrun.
    pub fn freigeben(&self) {
        sperre(&self.q).freigegeben = true;
    }

    /// Samples queued and not yet taken by the device.
    pub fn uebrig(&self) -> usize {
        sperre(&self.q).samples.len()
    }

    /// Stops at once: what is queued is dropped, a pause ends with it.
    pub fn still(&self) {
        let mut p = sperre(&self.q);
        p.samples.clear();
        p.spielt = false;
        p.freigegeben = false;
        p.pausiert = false;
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
mod tests {
    use super::*;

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
}
