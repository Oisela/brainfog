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

fn ausgabe<'a>(
    aus: &'a ort::session::SessionOutputs<'_>,
    name: &str,
) -> ort::Result<&'a ort::value::DynValue> {
    aus.get(name)
        .ok_or_else(|| ort::Error::new(format!("ONNX-Ausgabe `{name}` fehlt")))
}

fn kodiere_frames(form: &[i64], werte: &[f32], laenge: &[i64]) -> ort::Result<Vec<Vec<f32>>> {
    // [1, dim, frames]: one column per frame.
    let (Some(&dim_i), Some(&frames_i), Some(&laenge_i)) =
        (form.get(1), form.get(2), laenge.first())
    else {
        return Err(ort::Error::new("unerwartete Form der Encoder-Ausgabe"));
    };
    if dim_i < 0 || frames_i < 0 {
        return Err(ort::Error::new("unerwartete Form der Encoder-Ausgabe"));
    }
    let (dim, frames) = (dim_i as usize, frames_i as usize);
    if dim.checked_mul(frames).is_none_or(|n| werte.len() < n) {
        return Err(ort::Error::new("Encoder-Ausgabe kleiner als Tensor-Form"));
    }
    let gueltig = (laenge_i.max(0) as usize).min(frames);
    Ok((0..gueltig)
        .map(|t| {
            (0..dim)
                .map(|d| werte.get(d * frames + t).copied().unwrap_or(0.0))
                .collect()
        })
        .collect())
}

fn tokens_zu_text(tokens: &[usize], woerter: &[String]) -> String {
    let text: String = tokens
        .iter()
        .filter_map(|&t| woerter.get(t).map(String::as_str))
        .collect();
    text.trim().to_string()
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
        let umgebung = crate::ort_umgebung()?;
        let sitzung = |name: &str| {
            Session::builder(umgebung)
                .and_then(|mut b| b.commit_from_file(ordner.join(name)))
                .map_err(modell_fehler)
        };
        let woerter = woerter_lesen(
            &fs::read_to_string(ordner.join(PARAKEET_WOERTER)).map_err(modell_fehler)?,
        )?;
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
        let (form, merkmale) = ausgabe(&aus, "features")?.try_extract_tensor::<f32>()?;
        let merkmale = Tensor::from_array((form.to_vec(), merkmale.to_vec()))?;
        let (_, laengen) = ausgabe(&aus, "features_lens")?.try_extract_tensor::<i64>()?;
        let laengen = Tensor::from_array(([1], laengen.to_vec()))?;
        drop(aus);

        let aus = self.kodierer.run(ort::inputs![
            "audio_signal" => merkmale,
            "length" => laengen,
        ])?;
        let (form, werte) = ausgabe(&aus, "outputs")?.try_extract_tensor::<f32>()?;
        let (_, laenge) = ausgabe(&aus, "encoded_lengths")?.try_extract_tensor::<i64>()?;
        kodiere_frames(form, werte, laenge)
    }

    fn entschluessle(&mut self, frames: &[Vec<f32>]) -> ort::Result<Vec<usize>> {
        let Some(leer) = self.woerter.len().checked_sub(1) else {
            return Ok(Vec::new());
        };
        let mut zustand = (
            vec![0f32; SCHICHTEN * ZUSTAND],
            vec![0f32; SCHICHTEN * ZUSTAND],
        );
        let mut tokens = Vec::new();
        let (mut t, mut am_selben) = (0, 0);
        while let Some(frame) = frames.get(t) {
            let dim = frame.len();
            let aus = self.dekodierer.run(ort::inputs![
                "encoder_outputs" => Tensor::from_array(([1, dim, 1], frame.clone()))?,
                "targets" => Tensor::from_array(([1, 1], vec![*tokens.last().unwrap_or(&leer) as i32]))?,
                "target_length" => Tensor::from_array(([1], vec![1i32]))?,
                "input_states_1" => Tensor::from_array(([SCHICHTEN, 1, ZUSTAND], zustand.0.clone()))?,
                "input_states_2" => Tensor::from_array(([SCHICHTEN, 1, ZUSTAND], zustand.1.clone()))?,
            ])?;
            let (_, logits) = ausgabe(&aus, "outputs")?.try_extract_tensor::<f32>()?;
            let (token, sprung) = tdt_schritt(logits, self.woerter.len())
                .ok_or_else(|| ort::Error::new("Decoder-Logits kürzer als Vokabular"))?;
            if token != leer {
                zustand = (
                    ausgabe(&aus, "output_states_1")?
                        .try_extract_tensor::<f32>()?
                        .1
                        .to_vec(),
                    ausgabe(&aus, "output_states_2")?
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
fn tdt_schritt(logits: &[f32], woerter: usize) -> Option<(usize, usize)> {
    if woerter == 0 || logits.len() <= woerter {
        return None;
    }
    let bester = |xs: &[f32]| {
        xs.iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map_or(0, |(i, _)| i)
    };
    Some((bester(&logits[..woerter]), bester(&logits[woerter..])))
}

/// `vocab.txt` holds "piece id" per line; a piece starting a word begins with "▁".
fn woerter_lesen(text: &str) -> Result<Vec<String>, Fehler> {
    let mut paare = Vec::new();
    let mut max_id = 0usize;
    for z in text.lines().filter(|z| !z.trim().is_empty()) {
        let Some((w, id_str)) = z.rsplit_once(' ') else {
            return Err(Fehler::Modell(PARAKEET_WOERTER.into()));
        };
        let id: usize = id_str
            .trim()
            .parse()
            .map_err(|_| Fehler::Modell(PARAKEET_WOERTER.into()))?;
        if id >= 100_000 {
            return Err(Fehler::Modell(PARAKEET_WOERTER.into()));
        }
        max_id = max_id.max(id);
        paare.push((id, w.replace('▁', " ")));
    }
    if paare.is_empty() {
        return Err(Fehler::Modell(PARAKEET_WOERTER.into()));
    }
    let mut woerter = vec![String::new(); max_id + 1];
    for (id, w) in paare {
        woerter[id] = w;
    }
    Ok(woerter)
}

impl Erkenner for Parakeet {
    fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler> {
        let frames = self.kodiere(pcm).map_err(rechen_fehler)?;
        let tokens = self.entschluessle(&frames).map_err(rechen_fehler)?;
        Ok(tokens_zu_text(&tokens, &self.woerter))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_become_words() {
        let w = woerter_lesen("<unk> 0\n▁Hal 1\nlo 2\n▁ 3\n<blk> 4\n").unwrap();
        assert_eq!(w, ["<unk>", " Hal", "lo", " ", "<blk>"]);
    }

    #[test]
    fn a_step_picks_token_and_duration_apart() {
        // Three tokens, then durations 0..=2.
        assert_eq!(
            tdt_schritt(&[0.1, 0.9, 0.2, 0.0, 0.0, 5.0], 3),
            Some((1, 2))
        );
        assert_eq!(
            tdt_schritt(&[0.1, 0.0, 0.9, 3.0, 0.0, 0.0], 3),
            Some((2, 0))
        );
    }

    #[test]
    fn tdt_schritt_rejects_short_logits_without_panicking() {
        assert_eq!(tdt_schritt(&[0.1, 0.9], 3), None);
        assert_eq!(tdt_schritt(&[0.1, 0.9, 0.2], 3), None);
        assert_eq!(tdt_schritt(&[0.1, 0.9, 0.2, 5.0], 3), Some((1, 0)));
    }

    #[test]
    fn woerter_lesen_respects_explicit_ids_and_rejects_corrupt_lines() {
        let w = woerter_lesen("lo 2\n▁Hal 1\n<unk> 0\n").unwrap();
        assert_eq!(w, ["<unk>", " Hal", "lo"]);
        assert!(woerter_lesen("kaputte_zeile_ohne_id").is_err());
    }

    #[test]
    fn kodiere_frames_and_tokens_handle_short_empty_and_oob_slices_without_panicking() {
        assert!(kodiere_frames(&[], &[], &[]).is_err());
        assert!(kodiere_frames(&[1, 2], &[0.0; 4], &[1]).is_err());
        assert!(kodiere_frames(&[1, 2, 2], &[0.0; 4], &[]).is_err());
        assert!(kodiere_frames(&[1, 2, 2], &[0.0; 2], &[2]).is_err());
        assert!(kodiere_frames(&[1, -1, 2], &[0.0; 4], &[1]).is_err());
        let ok = kodiere_frames(&[1, 2, 2], &[1.0, 2.0, 3.0, 4.0], &[2]).unwrap();
        assert_eq!(ok, vec![vec![1.0, 3.0], vec![2.0, 4.0]]);

        let woerter = vec!["<unk>".into(), " Hal".into(), "lo".into()];
        assert_eq!(tokens_zu_text(&[1, 99, 2], &woerter), "Hallo");
        assert_eq!(tokens_zu_text(&[0], &[]), "");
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
