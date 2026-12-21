//! Two-stage turn-end detection (0.8.44, #2345):
//!
//! - Stage 1 ([`SileroVad`]): Silero VAD v6.3 ONNX (MIT) at 16 kHz / 512-sample chunks (32 ms)
//!   with 64-sample context and recurrent LSTM state.
//! - Stage 2 ([`SmartTurnModell`]): Pipecat Smart Turn v3.2 CPU ONNX (BSD-2-Clause) on 80-bin
//!   Whisper log-mel features over the last 8 s of speech to separate a thinking pause from a
//!   completed sentence.
//!
//! When either ONNX model is absent, [`laden_oder_rueckfall`] falls back cleanly to `earshot` and
//! fixed silence thresholds.

use std::path::Path;

use candle_transformers::models::whisper::{audio as whisper_audio, Config as WhisperConfig};
#[cfg(feature = "parakeet")]
use ort::session::Session;
#[cfg(feature = "parakeet")]
use ort::value::Tensor;

use crate::audio::RATE;
use crate::live::{earshot, Erkennung};
#[cfg(feature = "parakeet")]
use crate::modell::{SILERO_VAD_DATEI, SMART_TURN_DATEI};
#[cfg(feature = "parakeet")]
use crate::Fehler;

/// Default speech probability threshold for Stage 1 Silero VAD.
pub const SILERO_SCHWELLE: f32 = 0.5;
/// Default turn-completion probability threshold for Stage 2 Smart Turn v3.
pub const SMART_TURN_SCHWELLE: f32 = 0.5;
/// Silence (ms) after which Stage 2 Smart Turn evaluates whether the turn is complete.
pub const SMART_TURN_MIN_STILLE_MS: u64 = 200;

#[cfg(feature = "parakeet")]
const SILERO_STUECK: usize = 512;
#[cfg(feature = "parakeet")]
const SILERO_KONTEXT: usize = 64;
#[cfg(feature = "parakeet")]
const SILERO_ZUSTAND: usize = 2 * 128;

const SMART_TURN_SEKUNDEN: usize = 8;
const SMART_TURN_SAMPLES: usize = SMART_TURN_SEKUNDEN * RATE as usize;
const SMART_TURN_BAENDER: usize = 80;
const SMART_TURN_RAHMEN: usize = 800;
const N_FFT: usize = 400;
const FREQ_BAENDER: usize = N_FFT / 2 + 1;

/// Stage 2 turn-completion callback: given mono PCM at [`RATE`] for the current turn, returns the
/// probability in `0.0..=1.0` that the speaker has finished the sentence.
pub type TurnPruefer = Box<dyn FnMut(&[f32]) -> f32 + Send>;

#[cfg(feature = "parakeet")]
fn modell_fehler(e: impl std::fmt::Display) -> Fehler {
    Fehler::Modell(e.to_string())
}

#[cfg(feature = "parakeet")]
fn rechen_fehler(e: ort::Error) -> Fehler {
    Fehler::Erkennung(e.to_string())
}

/// Truncates `pcm` to the last 8 s or left-pads with zeros, then applies zero-mean / unit-variance
/// normalization matching Pipecat's `WhisperFeatureExtractor(chunk_length=8, do_normalize=True)`.
pub(crate) fn bereite_audio(pcm: &[f32]) -> Vec<f32> {
    let mut buf = vec![0.0f32; SMART_TURN_SAMPLES];
    if pcm.len() >= SMART_TURN_SAMPLES {
        buf.copy_from_slice(&pcm[pcm.len() - SMART_TURN_SAMPLES..]);
    } else if !pcm.is_empty() {
        let start = SMART_TURN_SAMPLES - pcm.len();
        buf[start..].copy_from_slice(pcm);
    }
    let n = buf.len() as f64;
    let mittel = buf.iter().map(|&s| f64::from(s)).sum::<f64>() / n;
    let varianz = buf
        .iter()
        .map(|&s| {
            let d = f64::from(s) - mittel;
            d * d
        })
        .sum::<f64>()
        / n;
    let faktor = 1.0 / (varianz + 1e-7).sqrt();
    for s in &mut buf {
        *s = ((f64::from(*s) - mittel) * faktor) as f32;
    }
    buf
}

fn hz_zu_mel_slaney(hz: f64) -> f64 {
    const F_SP: f64 = 200.0 / 3.0;
    const MIN_LOG_HZ: f64 = 1000.0;
    const MIN_LOG_MEL: f64 = MIN_LOG_HZ / F_SP;
    let logstep = 6.4_f64.ln() / 27.0;
    if hz >= MIN_LOG_HZ {
        MIN_LOG_MEL + (hz / MIN_LOG_HZ).ln() / logstep
    } else {
        hz / F_SP
    }
}

fn mel_zu_hz_slaney(mel: f64) -> f64 {
    const F_SP: f64 = 200.0 / 3.0;
    const MIN_LOG_HZ: f64 = 1000.0;
    const MIN_LOG_MEL: f64 = MIN_LOG_HZ / F_SP;
    let logstep = 6.4_f64.ln() / 27.0;
    if mel >= MIN_LOG_MEL {
        MIN_LOG_HZ * (logstep * (mel - MIN_LOG_MEL)).exp()
    } else {
        mel * F_SP
    }
}

/// Computes the standard 80-bin Slaney mel filterbank (`80 x 201`) for 16 kHz / `n_fft = 400`,
/// matching `WhisperFeatureExtractor` without checking in a binary table.
pub(crate) fn mel_filter_80() -> Vec<f32> {
    let mel_min = hz_zu_mel_slaney(0.0);
    let mel_max = hz_zu_mel_slaney(f64::from(RATE) / 2.0);
    let punkte: Vec<f64> = (0..SMART_TURN_BAENDER + 2)
        .map(|i| {
            let mel =
                mel_min + (mel_max - mel_min) * (i as f64) / ((SMART_TURN_BAENDER + 1) as f64);
            mel_zu_hz_slaney(mel)
        })
        .collect();
    let freqs: Vec<f64> = (0..FREQ_BAENDER)
        .map(|k| (k as f64) * f64::from(RATE) / (N_FFT as f64))
        .collect();

    let mut filter = vec![0.0f32; SMART_TURN_BAENDER * FREQ_BAENDER];
    for m in 0..SMART_TURN_BAENDER {
        let (f_links, f_mitte, f_rechts) = (punkte[m], punkte[m + 1], punkte[m + 2]);
        let enorm = 2.0 / (f_rechts - f_links);
        for (k, &f) in freqs.iter().enumerate() {
            let links = (f - f_links) / (f_mitte - f_links);
            let rechts = (f_rechts - f) / (f_rechts - f_mitte);
            let wert = links.min(rechts).max(0.0) * enorm;
            filter[m * FREQ_BAENDER + k] = wert as f32;
        }
    }
    filter
}

/// Builds the `[1, 80, 800]` log-mel feature tensor expected by Smart Turn v3.
pub(crate) fn bereite_merkmale(pcm: &[f32], filter: &[f32]) -> Vec<f32> {
    let audio = bereite_audio(pcm);
    let konfig = WhisperConfig {
        num_mel_bins: SMART_TURN_BAENDER,
        max_source_positions: 1500,
        d_model: 384,
        encoder_attention_heads: 6,
        encoder_layers: 4,
        vocab_size: 51865,
        decoder_layers: 4,
        decoder_attention_heads: 6,
        max_target_positions: 448,
        suppress_tokens: Vec::new(),
    };
    let mel = whisper_audio::pcm_to_mel(&konfig, &audio, filter);
    kopiere_mel(&mel)
}

fn kopiere_mel(mel: &[f32]) -> Vec<f32> {
    let gesamt_rahmen = mel.len() / SMART_TURN_BAENDER;
    let kopiere = gesamt_rahmen.min(SMART_TURN_RAHMEN);
    let mut out = vec![0.0f32; SMART_TURN_BAENDER * SMART_TURN_RAHMEN];
    for b in 0..SMART_TURN_BAENDER {
        let start = b * gesamt_rahmen;
        if let Some(quelle) = mel.get(start..start + kopiere) {
            out[b * SMART_TURN_RAHMEN..b * SMART_TURN_RAHMEN + kopiere].copy_from_slice(quelle);
        }
    }
    out
}

#[cfg(feature = "parakeet")]
fn lade_sitzung(pfad: &Path) -> Result<Session, Fehler> {
    let umgebung = crate::ort_umgebung()?;
    let mut b = Session::builder(umgebung).map_err(modell_fehler)?;
    b = b.with_intra_threads(1).map_err(modell_fehler)?;
    b = b.with_inter_threads(1).map_err(modell_fehler)?;
    b.commit_from_file(pfad).map_err(modell_fehler)
}

/// Stage 1: Silero VAD v6.3 ONNX (MIT) at 16 kHz / 512-sample chunks with 64-sample context.
#[cfg(feature = "parakeet")]
pub struct SileroVad {
    session: Session,
    zustand: Vec<f32>,
    kontext: [f32; SILERO_KONTEXT],
    schwelle: f32,
}

#[cfg(feature = "parakeet")]
impl SileroVad {
    pub fn laden(pfad: &Path) -> Result<Self, Fehler> {
        Ok(Self {
            session: lade_sitzung(pfad)?,
            zustand: vec![0.0; SILERO_ZUSTAND],
            kontext: [0.0; SILERO_KONTEXT],
            schwelle: SILERO_SCHWELLE,
        })
    }

    /// Evaluates one 512-sample chunk (32 ms at 16 kHz) and returns speech probability `0.0..=1.0`.
    pub fn wahrscheinlichkeit(&mut self, stueck: &[f32]) -> Result<f32, Fehler> {
        let mut eingabe = Vec::with_capacity(SILERO_KONTEXT + SILERO_STUECK);
        eingabe.extend_from_slice(&self.kontext);
        let n = stueck.len().min(SILERO_STUECK);
        eingabe.extend(stueck[..n].iter().map(|s| s.clamp(-1.0, 1.0)));
        eingabe.resize(SILERO_KONTEXT + SILERO_STUECK, 0.0);

        let sr = Tensor::from_array((Vec::<usize>::new(), vec![i64::from(RATE)]))
            .map_err(rechen_fehler)?;
        let aus = self
            .session
            .run(ort::inputs![
                "input" => Tensor::from_array(([1, SILERO_KONTEXT + SILERO_STUECK], eingabe.clone())).map_err(rechen_fehler)?,
                "state" => Tensor::from_array(([2, 1, 128], self.zustand.clone())).map_err(rechen_fehler)?,
                "sr" => sr,
            ])
            .map_err(rechen_fehler)?;

        let mut ausgaben = aus.values();
        let aus0 = ausgaben
            .next()
            .ok_or_else(|| Fehler::Erkennung("Silero-Ausgabe 0 fehlt".into()))?;
        let aus1 = ausgaben
            .next()
            .ok_or_else(|| Fehler::Erkennung("Silero-Ausgabe 1 fehlt".into()))?;
        let (_, p) = aus0.try_extract_tensor::<f32>().map_err(rechen_fehler)?;
        let (_, neuer_zustand) = aus1.try_extract_tensor::<f32>().map_err(rechen_fehler)?;
        if neuer_zustand.len() == SILERO_ZUSTAND {
            self.zustand.copy_from_slice(neuer_zustand);
        }
        self.kontext
            .copy_from_slice(&eingabe[eingabe.len() - SILERO_KONTEXT..]);
        Ok(p.first().copied().unwrap_or(0.0).clamp(0.0, 1.0))
    }

    /// Adapts this Silero VAD to [`Erkennung`] (buffering 256-sample frames into 512-sample chunks).
    pub fn als_erkennung(mut self) -> Erkennung {
        let mut puffer = Vec::with_capacity(SILERO_STUECK);
        let mut letzte_sprache = false;
        Box::new(move |rahmen: &[f32]| {
            puffer.extend_from_slice(rahmen);
            while puffer.len() >= SILERO_STUECK {
                let stueck: Vec<f32> = puffer.drain(..SILERO_STUECK).collect();
                if let Ok(p) = self.wahrscheinlichkeit(&stueck) {
                    letzte_sprache = p >= self.schwelle;
                }
            }
            letzte_sprache
        })
    }
}

/// Stage 2: Pipecat Smart Turn v3.2 CPU ONNX (BSD-2-Clause) turn-completion classifier.
#[cfg(feature = "parakeet")]
pub struct SmartTurnModell {
    session: Session,
    filter: Vec<f32>,
}

#[cfg(feature = "parakeet")]
impl SmartTurnModell {
    pub fn laden(pfad: &Path) -> Result<Self, Fehler> {
        Ok(Self {
            session: lade_sitzung(pfad)?,
            filter: mel_filter_80(),
        })
    }

    /// Returns probability in `0.0..=1.0` that the speaker has completed their turn.
    pub fn wahrscheinlichkeit(&mut self, pcm: &[f32]) -> Result<f32, Fehler> {
        let merkmale = bereite_merkmale(pcm, &self.filter);
        let aus = self
            .session
            .run(ort::inputs![
                "input_features" => Tensor::from_array(([1, SMART_TURN_BAENDER, SMART_TURN_RAHMEN], merkmale)).map_err(rechen_fehler)?,
            ])
            .map_err(rechen_fehler)?;
        let aus0 = aus
            .values()
            .next()
            .ok_or_else(|| Fehler::Erkennung("Smart-Turn-Ausgabe 0 fehlt".into()))?;
        let (_, werte) = aus0.try_extract_tensor::<f32>().map_err(rechen_fehler)?;
        Ok(werte.first().copied().unwrap_or(0.0).clamp(0.0, 1.0))
    }

    /// Adapts this model to [`TurnPruefer`] (returning `0.0` on inference error as safe fallback).
    pub fn als_pruefer(mut self) -> TurnPruefer {
        Box::new(move |pcm: &[f32]| self.wahrscheinlichkeit(pcm).unwrap_or(0.0))
    }
}

/// Loads Stage 1 Silero VAD and Stage 2 Smart Turn v3 from `endpunkt_ordner` when present,
/// falling back to `earshot` and fixed silence (`None`) if a file is missing or cannot load.
pub fn laden_oder_rueckfall(endpunkt_ordner: &Path) -> (Erkennung, Option<TurnPruefer>) {
    #[cfg(feature = "parakeet")]
    {
        let vad = SileroVad::laden(&endpunkt_ordner.join(SILERO_VAD_DATEI))
            .map(SileroVad::als_erkennung)
            .unwrap_or_else(|_| earshot());
        let turn = SmartTurnModell::laden(&endpunkt_ordner.join(SMART_TURN_DATEI))
            .ok()
            .map(SmartTurnModell::als_pruefer);
        (vad, turn)
    }
    #[cfg(not(feature = "parakeet"))]
    {
        let _ = endpunkt_ordner;
        (earshot(), None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bereite_audio_left_pads_short_and_truncates_long_to_8s_normalized() {
        let kurz = vec![0.2f32; 1600];
        let norm = bereite_audio(&kurz);
        assert_eq!(norm.len(), SMART_TURN_SAMPLES);
        let mittel = norm.iter().map(|&s| f64::from(s)).sum::<f64>() / norm.len() as f64;
        assert!(mittel.abs() < 1e-4, "mean {mittel}");

        // Long input keeps the tail (the 1.0 part), not the silent head.
        let mut lang = vec![0.0f32; SMART_TURN_SAMPLES];
        lang.extend(vec![1.0f32; 1000]);
        let norm_lang = bereite_audio(&lang);
        assert_eq!(norm_lang.len(), SMART_TURN_SAMPLES);
        assert!(norm_lang[SMART_TURN_SAMPLES - 1] > norm_lang[0]);
    }

    #[test]
    fn mel_filter_and_features_have_exact_smart_turn_dimensions() {
        let filter = mel_filter_80();
        assert_eq!(filter.len(), SMART_TURN_BAENDER * FREQ_BAENDER);
        assert!(filter.iter().all(|v| v.is_finite() && *v >= 0.0));
        assert!(filter.iter().any(|&v| v > 0.0));

        let ton: Vec<f32> = (0..RATE as usize)
            .map(|i| 0.25 * (i as f32 * 0.15).sin())
            .collect();
        let merkmale = bereite_merkmale(&ton, &filter);
        assert_eq!(merkmale.len(), SMART_TURN_BAENDER * SMART_TURN_RAHMEN);
        assert!(merkmale.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn missing_folder_falls_back_to_earshot_and_no_turn_pruefer() {
        let dir = tempfile::tempdir().unwrap();
        let (mut vad, turn) = laden_oder_rueckfall(dir.path());
        assert!(turn.is_none());
        let still = [0.0f32; crate::live::RAHMEN];
        assert!(!vad(&still));
    }

    #[test]
    fn kopiere_mel_handles_empty_and_short_slices_without_panicking() {
        let leer = kopiere_mel(&[]);
        assert_eq!(leer.len(), SMART_TURN_BAENDER * SMART_TURN_RAHMEN);
        assert!(leer.iter().all(|&v| v == 0.0));

        let kurz = kopiere_mel(&[1.0f32; SMART_TURN_BAENDER * 4]);
        assert_eq!(kurz.len(), SMART_TURN_BAENDER * SMART_TURN_RAHMEN);
        assert_eq!(kurz[0], 1.0);
        assert_eq!(kurz[4], 0.0);

        let filter = mel_filter_80();
        let aus_leer = bereite_merkmale(&[], &filter);
        assert_eq!(aus_leer.len(), SMART_TURN_BAENDER * SMART_TURN_RAHMEN);
    }

    /// Smoke test against real ONNX files:
    /// `LERN_ENDPUNKT=/tmp/endpunkt-check cargo test -p lern-sprache -- --ignored`
    #[cfg(feature = "parakeet")]
    #[test]
    #[ignore]
    fn real_silero_vad_and_smart_turn_run_on_onnx() {
        let Ok(ordner) = std::env::var("LERN_ENDPUNKT") else {
            return;
        };
        let ordner = std::path::PathBuf::from(ordner);
        let mut silero = SileroVad::laden(&ordner.join(SILERO_VAD_DATEI)).unwrap();
        let still = vec![0.0f32; SILERO_STUECK];
        let p_still = silero.wahrscheinlichkeit(&still).unwrap();
        assert!(p_still < 0.2, "silence prob {p_still}");

        let mut st = SmartTurnModell::laden(&ordner.join(SMART_TURN_DATEI)).unwrap();
        let ton: Vec<f32> = (0..RATE as usize)
            .map(|i| 0.2 * (i as f32 * 0.1).sin())
            .collect();
        let p_turn = st.wahrscheinlichkeit(&ton).unwrap();
        assert!((0.0..=1.0).contains(&p_turn), "turn prob {p_turn}");
    }
}
