//! The tutor's voice out of the speakers (0.6.5) via `cpal`, like the microphone: not through the
//! webview, so the audio never crosses the IPC. Samples are queued as they arrive and played as
//! soon as the device asks; what is not yet there plays as silence.

use std::collections::VecDeque;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;

use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};

const KEIN_LAUTSPRECHER: &str =
    "Es wurde kein Lautsprecher gefunden. Wähle in den Systemeinstellungen ein Ausgabegerät.";

type Warteschlange = Arc<Mutex<VecDeque<f32>>>;

fn sperre(q: &Warteschlange) -> std::sync::MutexGuard<'_, VecDeque<f32>> {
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
// shortcut: each piece is converted on its own, so its last sample has no right neighbour; carry
// the position across pieces if a click between pieces is ever audible.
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

/// Fills one buffer of the device: each frame takes the next sample on all its channels.
fn fuelle<T: SizedSample + FromSample<f32>>(daten: &mut [T], kanaele: usize, q: &Warteschlange) {
    let mut q = sperre(q);
    for frame in daten.chunks_mut(kanaele.max(1)) {
        let s = T::from_sample(q.pop_front().unwrap_or(0.0));
        frame.fill(s);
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

fn oeffne_geraet(q: Warteschlange) -> Result<(cpal::Stream, u32), String> {
    let geraet = crate::geraete::ausgang().ok_or(KEIN_LAUTSPRECHER)?;
    let satz = |e: cpal::Error| format!("Der Lautsprecher ließ sich nicht öffnen: {e}");
    let ausgang = geraet.default_output_config().map_err(satz)?;
    let rate = ausgang.sample_rate();
    let konfig = ausgang.config();
    let strom = match ausgang.sample_format() {
        SampleFormat::F32 => baue::<f32>(&geraet, konfig, q),
        SampleFormat::F64 => baue::<f64>(&geraet, konfig, q),
        SampleFormat::I8 => baue::<i8>(&geraet, konfig, q),
        SampleFormat::I16 => baue::<i16>(&geraet, konfig, q),
        SampleFormat::I32 => baue::<i32>(&geraet, konfig, q),
        SampleFormat::U8 => baue::<u8>(&geraet, konfig, q),
        SampleFormat::U16 => baue::<u16>(&geraet, konfig, q),
        SampleFormat::U32 => baue::<u32>(&geraet, konfig, q),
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
        let q: Warteschlange = Arc::default();
        let (bereit, offen) = mpsc::channel();
        let (stopp, warte) = mpsc::channel::<()>();
        // A cpal stream must stay on the thread that built it (see `mikrofon`); the thread ends
        // when the sender is dropped.
        thread::spawn({
            let q = Arc::clone(&q);
            move || match oeffne_geraet(q) {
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
        sperre(&self.q).extend(pcm);
    }

    /// Samples queued and not yet taken by the device.
    pub fn uebrig(&self) -> usize {
        sperre(&self.q).len()
    }

    /// Stops at once: what is queued is dropped.
    pub fn still(&self) {
        sperre(&self.q).clear();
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
    fn every_channel_gets_the_sample_and_an_empty_queue_is_silence() {
        let q: Warteschlange = Arc::new(Mutex::new(VecDeque::from([0.5, -0.5])));
        let mut daten = [9.0f32; 6];
        fuelle(&mut daten, 2, &q);
        assert_eq!(daten, [0.5, 0.5, -0.5, -0.5, 0.0, 0.0]);
        let mut ganz = [9i16; 2];
        sperre(&q).push_back(1.0);
        fuelle(&mut ganz, 1, &q);
        assert_eq!(ganz, [i16::MAX, 0]);
    }
}
