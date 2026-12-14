//! Voxtral Mini 3B (Mistral, Apache-2.0) on `candle`: the network comes from
//! `candle-transformers`; here are the transcription prompt of `mistral_common` and the reading of
//! Mistral's `tekken.json` vocabulary. No language is given, so German and English both work.

use std::fs;
use std::path::Path;

use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::voxtral::{
    audio::pcm_to_mel, VoxtralConfig, VoxtralForConditionalGeneration, VoxtralGenerationConfig,
    VoxtralLlamaConfig, N_MELS,
};
use serde::Deserialize;

use crate::modell::{TEKKEN, VOXTRAL_TEIL_1, VOXTRAL_TEIL_2};
use crate::whisper::mel_filter_128;
use crate::{audio, Erkenner, Fehler};

// Control tokens of tekken v7 (`special_tokens` in `tekken.json`).
const BOS: u32 = 1;
const INST: u32 = 3;
const INST_ENDE: u32 = 4;
const AUDIO: u32 = 24;
const AUDIO_BEGINN: u32 = 25;
const TRANSKRIBIERE: u32 = 34;
/// 30 s of audio are 3000 mel frames, the encoder halves them, the projector takes four at once.
const FRAMES: usize = 3000;
const AUDIO_TOKENS: usize = FRAMES / 2 / 4;
const MAX_TOKENS: usize = 448;

fn modell_fehler(e: impl std::fmt::Display) -> Fehler {
    Fehler::Modell(e.to_string())
}

fn rechen_fehler(e: candle_core::Error) -> Fehler {
    Fehler::Erkennung(e.to_string())
}

pub struct Voxtral {
    netz: VoxtralForConditionalGeneration,
    filter: Vec<f32>,
    woerter: Woerter,
}

impl Voxtral {
    pub fn laden(ordner: &Path) -> Result<Self, Fehler> {
        let device = Device::Cpu;
        let woerter = Woerter::lesen(&fs::read(ordner.join(TEKKEN)).map_err(modell_fehler)?)?;
        let teile = [ordner.join(VOXTRAL_TEIL_1), ordner.join(VOXTRAL_TEIL_2)];
        // Half width: in F32 the 4.7 billion weights would need 19 GB. F16, not the shipped BF16:
        // on the CPU candle is about six times faster with it, same text in the test.
        // Memory mapped so that only the F16 copies (9.4 GB) take RAM; reading the BF16 files
        // into memory first would double the peak and get the app killed on 16 GB machines.
        // SAFETY: the downloader writes to `.teil` files and renames them when complete, so a
        // mapped file is never changed in place; the mapping ends with `vb` after `new` copied it.
        let vb = unsafe { VarBuilder::from_mmaped_safetensors(&teile, DType::F16, &device) }
            .map_err(modell_fehler)?;
        let konfig = VoxtralConfig {
            text_config: VoxtralLlamaConfig {
                use_flash_attn: false,
                ..VoxtralLlamaConfig::voxtral_3b()
            },
            ..VoxtralConfig::default()
        };
        let netz = VoxtralForConditionalGeneration::new(&konfig, vb).map_err(modell_fehler)?;
        Ok(Self {
            netz,
            filter: mel_filter_128(),
            woerter,
        })
    }

    fn entschluessle(&self, pcm: &[f32]) -> candle_core::Result<Vec<u32>> {
        // Padded to 30 s before the spectrogram, as Whisper's feature extractor does.
        let mut ton = pcm[..pcm.len().min(audio::MAX_ABSCHNITT)].to_vec();
        ton.resize(audio::MAX_ABSCHNITT, 0.0);
        let mel = pcm_to_mel(&ton, &self.filter);
        let laenge = mel.len() / N_MELS;
        let device = Device::Cpu;
        let mel = Tensor::from_vec(mel, (1, N_MELS, laenge), &device)?.narrow(2, 0, FRAMES)?;
        let vorspann = vorspann();
        let eingabe = Tensor::new(vorspann.as_slice(), &device)?.unsqueeze(0)?;
        let mut konfig = VoxtralGenerationConfig::new(device);
        konfig.max_new_tokens = MAX_TOKENS;
        let mut tokens = self.netz.generate(&eingabe, Some(&mel), konfig)?;
        let ab = vorspann.len().min(tokens.len());
        Ok(tokens.split_off(ab))
    }
}

/// `<s>[INST][BEGIN_AUDIO][AUDIO]…[/INST][TRANSCRIBE]`, the transcription request without language.
fn vorspann() -> Vec<u32> {
    let mut ids = vec![BOS, INST, AUDIO_BEGINN];
    ids.extend(std::iter::repeat_n(AUDIO, AUDIO_TOKENS));
    ids.extend([INST_ENDE, TRANSKRIBIERE]);
    ids
}

impl Erkenner for Voxtral {
    fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler> {
        let tokens = self.entschluessle(pcm).map_err(rechen_fehler)?;
        Ok(self.woerter.text(&tokens))
    }
}

#[derive(Deserialize)]
struct Tekken {
    config: TekkenKonfig,
    vocab: Vec<TekkenWort>,
}

#[derive(Deserialize)]
struct TekkenKonfig {
    default_num_special_tokens: usize,
}

#[derive(Deserialize)]
struct TekkenWort {
    token_bytes: String,
}

/// Ids below `spezial` are control tokens; above, id − `spezial` is the rank in `vocab`.
struct Woerter {
    spezial: usize,
    bytes: Vec<Vec<u8>>,
}

impl Woerter {
    fn lesen(json: &[u8]) -> Result<Self, Fehler> {
        let t: Tekken = serde_json::from_slice(json).map_err(modell_fehler)?;
        let bytes = t
            .vocab
            .iter()
            .map(|w| base64(&w.token_bytes).ok_or_else(|| Fehler::Modell(TEKKEN.into())))
            .collect::<Result<_, _>>()?;
        Ok(Self {
            spezial: t.config.default_num_special_tokens,
            bytes,
        })
    }

    fn text(&self, tokens: &[u32]) -> String {
        let bytes: Vec<u8> = tokens
            .iter()
            .filter_map(|&t| (t as usize).checked_sub(self.spezial))
            .filter_map(|r| self.bytes.get(r))
            .flatten()
            .copied()
            .collect();
        String::from_utf8_lossy(&bytes).trim().to_string()
    }
}

/// Standard base64 with padding; `tekken.json` stores each token's bytes so.
fn base64(text: &str) -> Option<Vec<u8>> {
    let wert = |c: u8| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    };
    let mut aus = Vec::new();
    let (mut puffer, mut bits) = (0u32, 0);
    for c in text.bytes().filter(|&c| c != b'=') {
        puffer = (puffer << 6) | u32::from(wert(c)?);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            aus.push((puffer >> bits) as u8);
        }
    }
    Some(aus)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn base64_decodes_tekken_bytes() {
        assert_eq!(base64("AA==").unwrap(), [0]);
        assert_eq!(base64("w6Q=").unwrap(), "ä".as_bytes());
        assert_eq!(base64("SGFsbG8").unwrap(), b"Hallo");
        assert!(base64("a*b").is_none());
    }

    #[test]
    fn control_tokens_never_reach_the_text() {
        let json = json!({
            "config": {"default_num_special_tokens": 3},
            "vocab": [{"token_bytes": "SGFs"}, {"token_bytes": "bG8="}, {"token_bytes": "IMOk"}],
        });
        let w = Woerter::lesen(json.to_string().as_bytes()).unwrap();
        assert_eq!(w.text(&[1, 3, 4, 5, 2]), "Hallo ä");
    }

    #[test]
    fn the_prompt_holds_one_audio_token_per_projected_frame() {
        let v = vorspann();
        assert_eq!(v.iter().filter(|&&t| t == AUDIO).count(), 375);
        assert_eq!(v[..3], [BOS, INST, AUDIO_BEGINN]);
        assert_eq!(v[v.len() - 2..], [INST_ENDE, TRANSKRIBIERE]);
    }

    /// Needs the real files: `LERN_VOXTRAL=<folder> cargo test -p lern-sprache --release --
    /// --ignored`, and `probe.f32` (16 kHz mono f32) in that folder.
    #[test]
    #[ignore]
    fn real_voxtral_hears_speech() {
        let Ok(ordner) = std::env::var("LERN_VOXTRAL") else {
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
        let mut v = Voxtral::laden(&ordner).unwrap();
        println!("geladen nach {:?}", start.elapsed());
        let text = v.erkenne(&pcm).unwrap();
        println!("{:?}: {text}", start.elapsed());
        assert!(!text.is_empty());
    }
}
