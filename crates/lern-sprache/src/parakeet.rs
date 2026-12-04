//! Parakeet TDT v3 (NVIDIA, CC-BY-4.0) on ONNX Runtime: the three files of onnx-asr (features,
//! encoder, decoder with joint) and the greedy TDT loop around them, which predicts a token and
//! how many frames to skip.

use std::fs;
use std::path::Path;

use ort::session::Session;
use ort::value::Tensor;

use crate::modell::{PARAKEET_DEKODIERER, PARAKEET_KODIERER, PARAKEET_VOR, PARAKEET_WOERTER};
use crate::{Erkenner, Fehler};

/// Size of the decoder's LSTM state: two layers of 640, as NeMo exports it.
const SCHICHTEN: usize = 2;
const ZUSTAND: usize = 640;
/// More tokens on one frame than this is a loop, as in NeMo's greedy decoding.
const MAX_JE_SCHRITT: usize = 10;

fn modell_fehler(e: impl std::fmt::Display) -> Fehler {
    Fehler::Modell(e.to_string())
}

fn rechen_fehler(e: ort::Error) -> Fehler {
    Fehler::Erkennung(e.to_string())
}

pub struct Parakeet {
    vor: Session,
    kodierer: Session,
    dekodierer: Session,
    /// Token pieces, "▁" already a space; the last one is the blank.
    woerter: Vec<String>,
}

impl Parakeet {
    pub fn laden(ordner: &Path) -> Result<Self, Fehler> {
        let umgebung = ort::init().build().map_err(modell_fehler)?;
        let sitzung = |name: &str| {
            Session::builder(&umgebung)
                .and_then(|mut b| b.commit_from_file(ordner.join(name)))
                .map_err(modell_fehler)
        };
        let woerter = woerter_lesen(
            &fs::read_to_string(ordner.join(PARAKEET_WOERTER)).map_err(modell_fehler)?,
        );
        if woerter.is_empty() {
            return Err(Fehler::Modell(PARAKEET_WOERTER.into()));
        }
        Ok(Self {
            vor: sitzung(PARAKEET_VOR)?,
            kodierer: sitzung(PARAKEET_KODIERER)?,
            dekodierer: sitzung(PARAKEET_DEKODIERER)?,
            woerter,
        })
    }

    /// Encoder frames as rows of their dimension.
    fn kodiere(&mut self, pcm: &[f32]) -> ort::Result<Vec<Vec<f32>>> {
        let n = pcm.len();
        let aus = self.vor.run(ort::inputs![
            "waveforms" => Tensor::from_array(([1, n], pcm.to_vec()))?,
            "waveforms_lens" => Tensor::from_array(([1], vec![n as i64]))?,
        ])?;
        let (form, merkmale) = aus["features"].try_extract_tensor::<f32>()?;
        let merkmale = Tensor::from_array((form.to_vec(), merkmale.to_vec()))?;
        let (_, laengen) = aus["features_lens"].try_extract_tensor::<i64>()?;
        let laengen = Tensor::from_array(([1], laengen.to_vec()))?;
        drop(aus);

        let aus = self.kodierer.run(ort::inputs![
            "audio_signal" => merkmale,
            "length" => laengen,
        ])?;
        let (form, werte) = aus["outputs"].try_extract_tensor::<f32>()?;
        let (_, laenge) = aus["encoded_lengths"].try_extract_tensor::<i64>()?;
        // [1, dim, frames]: one column per frame.
        let (dim, frames) = (form[1] as usize, form[2] as usize);
        let gueltig = (laenge[0].max(0) as usize).min(frames);
        Ok((0..gueltig)
            .map(|t| (0..dim).map(|d| werte[d * frames + t]).collect())
            .collect())
    }

    fn entschluessle(&mut self, frames: &[Vec<f32>]) -> ort::Result<Vec<usize>> {
        let leer = self.woerter.len() - 1;
        let mut zustand = (
            vec![0f32; SCHICHTEN * ZUSTAND],
            vec![0f32; SCHICHTEN * ZUSTAND],
        );
        let mut tokens = Vec::new();
        let (mut t, mut am_selben) = (0, 0);
        while t < frames.len() {
            let dim = frames[t].len();
            let aus = self.dekodierer.run(ort::inputs![
                "encoder_outputs" => Tensor::from_array(([1, dim, 1], frames[t].clone()))?,
                "targets" => Tensor::from_array(([1, 1], vec![*tokens.last().unwrap_or(&leer) as i32]))?,
                "target_length" => Tensor::from_array(([1], vec![1i32]))?,
                "input_states_1" => Tensor::from_array(([SCHICHTEN, 1, ZUSTAND], zustand.0.clone()))?,
                "input_states_2" => Tensor::from_array(([SCHICHTEN, 1, ZUSTAND], zustand.1.clone()))?,
            ])?;
            let (_, logits) = aus["outputs"].try_extract_tensor::<f32>()?;
            let (token, sprung) = tdt_schritt(logits, self.woerter.len());
            if token != leer {
                zustand = (
                    aus["output_states_1"]
                        .try_extract_tensor::<f32>()?
                        .1
                        .to_vec(),
                    aus["output_states_2"]
                        .try_extract_tensor::<f32>()?
                        .1
                        .to_vec(),
                );
                tokens.push(token);
                am_selben += 1;
            }
            if sprung > 0 {
                t += sprung;
                am_selben = 0;
            } else if token == leer || am_selben == MAX_JE_SCHRITT {
                t += 1;
                am_selben = 0;
            }
        }
        Ok(tokens)
    }
}

/// The logits hold the tokens first, then the durations; each picks its best.
fn tdt_schritt(logits: &[f32], woerter: usize) -> (usize, usize) {
    let bester = |xs: &[f32]| {
        xs.iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map_or(0, |(i, _)| i)
    };
    (bester(&logits[..woerter]), bester(&logits[woerter..]))
}

/// `vocab.txt` holds "piece id" per line; a piece starting a word begins with "▁".
fn woerter_lesen(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|z| z.rsplit_once(' ').map(|(w, _)| w.replace('▁', " ")))
        .collect()
}

impl Erkenner for Parakeet {
    fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler> {
        let frames = self.kodiere(pcm).map_err(rechen_fehler)?;
        let tokens = self.entschluessle(&frames).map_err(rechen_fehler)?;
        let text: String = tokens.iter().map(|&t| self.woerter[t].as_str()).collect();
        Ok(text.trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_become_words() {
        let w = woerter_lesen("<unk> 0\n▁Hal 1\nlo 2\n▁ 3\n<blk> 4\n");
        assert_eq!(w, ["<unk>", " Hal", "lo", " ", "<blk>"]);
    }

    #[test]
    fn a_step_picks_token_and_duration_apart() {
        // Three tokens, then durations 0..=2.
        assert_eq!(tdt_schritt(&[0.1, 0.9, 0.2, 0.0, 0.0, 5.0], 3), (1, 2));
        assert_eq!(tdt_schritt(&[0.1, 0.0, 0.9, 3.0, 0.0, 0.0], 3), (2, 0));
    }

    /// Needs the real files: `LERN_PARAKEET=<folder> cargo test -p lern-sprache -- --ignored`, and
    /// `probe.f32` (16 kHz mono f32) in that folder.
    #[test]
    #[ignore]
    fn real_parakeet_hears_speech() {
        let Ok(ordner) = std::env::var("LERN_PARAKEET") else {
            return;
        };
        let ordner = std::path::PathBuf::from(ordner);
        let pcm: Vec<f32> = fs::read(ordner.join("probe.f32"))
            .unwrap()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect();
        let start = std::time::Instant::now();
        let mut p = Parakeet::laden(&ordner).unwrap();
        let text = p.erkenne(&pcm).unwrap();
        println!("{:?}: {text}", start.elapsed());
        assert!(!text.is_empty());
    }
}
