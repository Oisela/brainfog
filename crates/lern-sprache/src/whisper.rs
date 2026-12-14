//! Whisper on `candle`: the greedy decoder around the model of `candle-transformers`, which only
//! holds the network. The steps follow OpenAI's reference (German, no timestamps, the tokens of
//! `config.json` suppressed, a piece that is probably no speech left out).

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use candle_core::{Device, IndexOp, Tensor};
use candle_nn::{ops::softmax, VarBuilder};
use candle_transformers::models::whisper::{self as m, audio, model, Config};
use serde::Deserialize;

use crate::modell::{GENERIERUNG, GEWICHTE, KONFIG, VORVERARBEITUNG, WOERTER};
use crate::{Erkenner, Fehler};

/// the user talks German. Asking the model to guess costs a pass and goes wrong on short pieces.
const SPRACHE: &str = "<|de|>";
/// Up to this many tokens repeated this many times in a row are a loop; a speaker does not do that.
const MAX_SCHLEIFE: usize = 16;
const SCHLEIFE_RUNDEN: usize = 4;

fn modell_fehler(e: impl std::fmt::Display) -> Fehler {
    Fehler::Modell(e.to_string())
}

fn rechen_fehler(e: candle_core::Error) -> Fehler {
    Fehler::Erkennung(e.to_string())
}

#[derive(Deserialize, Default)]
struct Unterdrueckung {
    #[serde(default)]
    suppress_tokens: Option<Vec<u32>>,
    #[serde(default)]
    begin_suppress_tokens: Option<Vec<u32>>,
}

#[derive(Deserialize)]
struct Vorverarbeitung {
    #[serde(default)]
    mel_filters: Vec<Vec<f32>>,
}

/// 128 mel-filterbank for Whisper large-v3 / turbo (128 bins x 201 FFT frequency bins in little-endian f32).
/// Byte-identical to candle's filterbank (`candle-transformers/src/models/whisper/melfilters128.bytes`),
/// licensed under MIT / Apache-2.0.
const MEL_FILTERS_128: &[u8] = include_bytes!("melfilters128.bytes");

pub fn mel_filter_128() -> Vec<f32> {
    MEL_FILTERS_128
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect()
}

#[derive(Deserialize)]
struct Spezial {
    id: u32,
    content: String,
}

#[derive(Deserialize)]
struct WoerterModell {
    vocab: HashMap<String, u32>,
}

#[derive(Deserialize)]
struct Tokenizer {
    model: WoerterModell,
    added_tokens: Vec<Spezial>,
}

/// GPT-2's table: each byte has a printable character standing in for it in the vocabulary.
fn zeichen_zu_byte() -> HashMap<char, u8> {
    let sichtbar = |b: u32| (33..=126).contains(&b) || (161..=172).contains(&b) || b >= 174;
    let mut tabelle = HashMap::new();
    let mut extra = 0;
    for b in 0u32..256 {
        let zeichen = if sichtbar(b) {
            b
        } else {
            extra += 1;
            255 + extra
        };
        if let Some(c) = char::from_u32(zeichen) {
            tabelle.insert(c, b as u8);
        }
    }
    tabelle
}

/// What the vocabulary holds: the bytes of each ordinary token by ID, the special ones by name.
type Woerter = (Vec<Vec<u8>>, HashMap<String, u32>);

/// Upper bound against corrupt `tokenizer.json` (Whisper v3 has 51,866 tokens).
const MAX_VOCAB_ID: usize = 200_000;

fn woerter_lesen(json: &[u8]) -> Result<Woerter, Fehler> {
    let t: Tokenizer = serde_json::from_slice(json).map_err(modell_fehler)?;
    let bytes = zeichen_zu_byte();
    let groesste = t.model.vocab.values().copied().max().unwrap_or(0) as usize;
    if groesste >= MAX_VOCAB_ID {
        return Err(Fehler::Modell(format!("Token-ID {groesste} zu groß")));
    }
    let mut woerter = vec![Vec::new(); groesste + 1];
    for (wort, id) in &t.model.vocab {
        woerter[*id as usize] = wort
            .chars()
            .filter_map(|c| bytes.get(&c).copied())
            .collect();
    }
    let spezial = t.added_tokens.into_iter().map(|s| (s.content, s.id));
    Ok((woerter, spezial.collect()))
}

/// The best token that is not barred.
fn bester(logits: &[f32], gesperrt: &[bool]) -> u32 {
    let mut beste = (f32::NEG_INFINITY, 0);
    for (i, &l) in logits.iter().enumerate() {
        if l > beste.0 && !gesperrt.get(i).copied().unwrap_or(false) {
            beste = (l, i as u32);
        }
    }
    beste.1
}

/// The length to cut `tokens` back to if their end keeps repeating. Greedy decoding can get stuck
/// in a loop until the token limit, and the reference's way out (again with more randomness) would
/// cost a second pass on a laptop. One round of the loop stays, the rest was never spoken.
fn ohne_schleife(tokens: &[u32]) -> Option<usize> {
    (1..=MAX_SCHLEIFE).find_map(|breite| {
        let laenge = tokens.len().checked_sub(breite * SCHLEIFE_RUNDEN)?;
        let ende = &tokens[laenge..];
        ende.chunks(breite)
            .all(|runde| runde == &ende[..breite])
            .then_some(laenge + breite)
    })
}

fn sperrliste(laenge: usize, tokens: &[u32]) -> Vec<bool> {
    let mut liste = vec![false; laenge];
    for &t in tokens {
        if let Some(platz) = liste.get_mut(t as usize) {
            *platz = true;
        }
    }
    liste
}

fn unterdrueckungslisten(
    konfig_json: &[u8],
    generierung_json: Option<&[u8]>,
    vocab_size: usize,
) -> Result<(Vec<bool>, Vec<bool>), Fehler> {
    let konfig_u: Unterdrueckung = serde_json::from_slice(konfig_json).map_err(modell_fehler)?;
    let gen_u: Option<Unterdrueckung> = match generierung_json {
        Some(json) => Some(serde_json::from_slice(json).map_err(modell_fehler)?),
        None => None,
    };

    let suppress_tokens = gen_u
        .as_ref()
        .and_then(|u| u.suppress_tokens.as_deref())
        .or(konfig_u.suppress_tokens.as_deref())
        .unwrap_or(&[]);

    let begin_suppress_tokens = gen_u
        .as_ref()
        .and_then(|u| u.begin_suppress_tokens.as_deref())
        .or(konfig_u.begin_suppress_tokens.as_deref())
        .unwrap_or(&[]);

    let gesperrt = sperrliste(vocab_size, suppress_tokens);
    let mut am_anfang = gesperrt.clone();
    for (platz, weitere) in am_anfang
        .iter_mut()
        .zip(sperrliste(vocab_size, begin_suppress_tokens))
    {
        *platz |= weitere;
    }
    Ok((gesperrt, am_anfang))
}

/// A loaded model. Base takes about 300 MB in RAM; Turbo takes about 3.2 GB in RAM
/// (1.6 GB F16 weights on disk loaded as F32). The app loads it for a recording and lets it go.
pub struct Whisper {
    netz: model::Whisper,
    konfig: Config,
    device: Device,
    filter: Vec<f32>,
    woerter: Vec<Vec<u8>>,
    start: [u32; 4],
    ende: u32,
    keine_sprache: Option<u32>,
    gesperrt: Vec<bool>,
    gesperrt_am_anfang: Vec<bool>,
}

impl Whisper {
    /// Loads the model from `ordner`, the files of a model variant.
    pub fn laden(ordner: &Path) -> Result<Self, Fehler> {
        let lies = |name: &str| fs::read(ordner.join(name)).map_err(modell_fehler);
        let device = Device::Cpu;

        let konfig_json = lies(KONFIG)?;
        let konfig: Config = serde_json::from_slice(&konfig_json).map_err(modell_fehler)?;
        let generierung_json = if ordner.join(GENERIERUNG).exists() {
            Some(lies(GENERIERUNG)?)
        } else {
            None
        };
        let (gesperrt, am_anfang) =
            unterdrueckungslisten(&konfig_json, generierung_json.as_deref(), konfig.vocab_size)?;

        let vor: Vorverarbeitung =
            serde_json::from_slice(&lies(VORVERARBEITUNG)?).map_err(modell_fehler)?;
        let spalten = 1 + m::N_FFT / 2;
        let filter = if vor.mel_filters.len() == konfig.num_mel_bins
            && !vor.mel_filters.iter().any(|z| z.len() != spalten)
        {
            vor.mel_filters.concat()
        } else if konfig.num_mel_bins == 128 {
            mel_filter_128()
        } else {
            return Err(Fehler::Modell("Mel-Filter".into()));
        };

        let (woerter, spezial) = woerter_lesen(&lies(WOERTER)?)?;
        let token = |name: &str| {
            spezial
                .get(name)
                .copied()
                .ok_or_else(|| Fehler::Modell(name.into()))
        };
        let start = [
            token(m::SOT_TOKEN)?,
            token(SPRACHE)?,
            token(m::TRANSCRIBE_TOKEN)?,
            token(m::NO_TIMESTAMPS_TOKEN)?,
        ];
        let ende = token(m::EOT_TOKEN)?;
        let keine_sprache = m::NO_SPEECH_TOKENS
            .iter()
            .find_map(|n| spezial.get(*n).copied());

        // Not memory mapped: that needs `unsafe`, and the file is read once per recording.
        // Turbo's 1.6 GB F16 weights expand to ~3.2 GB in F32 tensor memory.
        let tensoren = candle_core::safetensors::load(ordner.join(GEWICHTE), &device)
            .map_err(modell_fehler)?;
        let vb = VarBuilder::from_tensors(tensoren, m::DTYPE, &device);
        let netz = model::Whisper::load(&vb, konfig.clone()).map_err(modell_fehler)?;

        Ok(Self {
            netz,
            konfig,
            device,
            filter,
            woerter,
            start,
            ende,
            keine_sprache,
            gesperrt,
            gesperrt_am_anfang: am_anfang,
        })
    }

    fn text(&self, tokens: &[u32]) -> String {
        let bytes: Vec<u8> = tokens
            .iter()
            .filter(|&&t| t < self.ende)
            .filter_map(|&t| self.woerter.get(t as usize))
            .flatten()
            .copied()
            .collect();
        String::from_utf8_lossy(&bytes).trim().to_string()
    }

    /// How likely the piece holds no speech, from the first step of the decoder.
    fn keine_sprache_von(&self, ys: &Tensor) -> candle_core::Result<f64> {
        let Some(token) = self.keine_sprache else {
            return Ok(0.0);
        };
        let logits = self.netz.decoder.final_linear(&ys.i((.., 0..1))?)?;
        let wahrscheinlichkeiten = softmax(&logits.i((0, 0))?, 0)?;
        Ok(f64::from(
            wahrscheinlichkeiten.i(token as usize)?.to_scalar::<f32>()?,
        ))
    }

    fn entschluessle(&mut self, pcm: &[f32]) -> candle_core::Result<Option<Vec<u32>>> {
        if !pcm.is_empty() && pcm.len() < m::HOP_LENGTH {
            return Ok(None);
        }
        let mel = audio::pcm_to_mel(&self.konfig, pcm, &self.filter);
        let baender = self.konfig.num_mel_bins;
        let mel = Tensor::from_vec(mel, (1, baender, pcm_frames(pcm.len())), &self.device)?
            .narrow(2, 0, m::N_FRAMES)?;
        let merkmale = self.netz.encoder.forward(&mel, true)?;

        let mut tokens = self.start.to_vec();
        let vorspann = tokens.len();
        let hoechstens = self.konfig.max_target_positions / 2;
        for schritt in 0..hoechstens {
            let eingabe = Tensor::new(tokens.as_slice(), &self.device)?.unsqueeze(0)?;
            let ys = self
                .netz
                .decoder
                .forward(&eingabe, &merkmale, schritt == 0)?;
            if schritt == 0 && self.keine_sprache_von(&ys)? > m::NO_SPEECH_THRESHOLD {
                return Ok(None);
            }
            let (_, laenge, _) = ys.dims3()?;
            let logits = self
                .netz
                .decoder
                .final_linear(&ys.i((.., laenge - 1..))?)?
                .i((0, 0))?
                .to_vec1::<f32>()?;
            let gesperrt = if schritt == 0 {
                &self.gesperrt_am_anfang
            } else {
                &self.gesperrt
            };
            let naechster = bester(&logits, gesperrt);
            if naechster == self.ende {
                break;
            }
            tokens.push(naechster);
            if let Some(laenge) = ohne_schleife(&tokens[vorspann..]) {
                tokens.truncate(vorspann + laenge);
                break;
            }
        }
        Ok(Some(tokens.split_off(vorspann)))
    }
}

/// Frames of the spectrogram `pcm_to_mel` returns: it pads to whole 15 seconds and adds 15 more.
fn pcm_frames(samples: usize) -> usize {
    let halb = 100 * m::CHUNK_LENGTH / 2;
    let frames = samples / m::HOP_LENGTH;
    let frames = if frames.is_multiple_of(halb) {
        frames
    } else {
        (frames / halb + 1) * halb
    };
    frames + halb
}

impl Erkenner for Whisper {
    fn erkenne(&mut self, pcm: &[f32]) -> Result<String, Fehler> {
        let ergebnis = self.entschluessle(pcm);
        // Always clear, even after an error mid-decoding.
        self.netz.reset_kv_cache();
        let tokens = ergebnis.map_err(rechen_fehler)?;
        Ok(tokens.map(|t| self.text(&t)).unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{audio as sprache_audio, aufschreiben};
    use candle_core::DType;
    use candle_nn::VarMap;
    use serde_json::json;

    #[test]
    fn the_byte_table_is_gpt2s() {
        let t = zeichen_zu_byte();
        assert_eq!(t.len(), 256);
        // A space stands as "Ġ", the two bytes of "ä" as "Ã¤".
        assert_eq!(t[&'Ġ'], b' ');
        assert_eq!(t[&'a'], b'a');
        assert_eq!([t[&'Ã'], t[&'¤']], [0xc3, 0xa4]);
    }

    #[test]
    fn words_come_back_as_utf8() {
        let json = json!({
            "model": {"vocab": {"Ã¤": 0, "Ġh": 1, "ier": 2}},
            "added_tokens": [{"id": 3, "content": "<|endoftext|>"}],
        });
        let (woerter, spezial) = woerter_lesen(json.to_string().as_bytes()).unwrap();
        assert_eq!(woerter[1], b" h");
        assert_eq!(String::from_utf8_lossy(&woerter[0]), "ä");
        assert_eq!(spezial["<|endoftext|>"], 3);
    }

    #[test]
    fn a_barred_token_never_wins() {
        let logits = [0.1, 3.0, 2.0, f32::NAN];
        assert_eq!(bester(&logits, &[false; 4]), 1);
        assert_eq!(bester(&logits, &[false, true, false, false]), 2);
    }

    #[test]
    fn a_decoder_stuck_in_a_loop_is_cut_back_to_one_round() {
        assert_eq!(ohne_schleife(&[1, 2, 3, 4]), None);
        assert_eq!(ohne_schleife(&[9, 7, 7, 7]), None);
        assert_eq!(ohne_schleife(&[9, 7, 7, 7, 7]), Some(2));
        assert_eq!(ohne_schleife(&[9, 1, 2, 1, 2, 1, 2, 1, 2]), Some(3));
        assert_eq!(ohne_schleife(&[]), None);
    }

    #[test]
    fn the_frame_count_matches_what_the_spectrogram_returns() {
        for sekunden in [1usize, 14, 15, 29, 30] {
            let samples = sekunden * m::SAMPLE_RATE;
            let frames = pcm_frames(samples);
            let konfig = kleine_konfig();
            let filter = vec![0.1; 80 * 201];
            let mel = audio::pcm_to_mel(&konfig, &vec![0.1f32; samples], &filter);
            assert_eq!(mel.len(), frames * 80, "{sekunden}");
            assert!(frames >= m::N_FRAMES, "{sekunden}");
        }
    }

    fn kleine_konfig() -> Config {
        Config {
            num_mel_bins: 80,
            max_source_positions: 1500,
            d_model: 8,
            encoder_attention_heads: 2,
            encoder_layers: 1,
            vocab_size: 12,
            max_target_positions: 16,
            decoder_attention_heads: 2,
            decoder_layers: 1,
            suppress_tokens: vec![1],
        }
    }

    /// A model of the real shape with random weights, as files like the real one: what it says
    /// means nothing, but loading, spectrogram, encoder and decoder all run for real.
    fn modell_ordner() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let k = kleine_konfig();
        let vm = VarMap::new();
        let vb = VarBuilder::from_varmap(&vm, DType::F32, &Device::Cpu);
        model::Whisper::load(&vb, k.clone()).unwrap();
        vm.save(dir.path().join(GEWICHTE)).unwrap();

        let konfig = json!({
            "num_mel_bins": k.num_mel_bins,
            "max_source_positions": k.max_source_positions,
            "d_model": k.d_model,
            "encoder_attention_heads": k.encoder_attention_heads,
            "encoder_layers": k.encoder_layers,
            "vocab_size": k.vocab_size,
            "max_target_positions": k.max_target_positions,
            "decoder_attention_heads": k.decoder_attention_heads,
            "decoder_layers": k.decoder_layers,
            "suppress_tokens": k.suppress_tokens,
            "begin_suppress_tokens": [2],
        });
        fs::write(dir.path().join(KONFIG), konfig.to_string()).unwrap();
        let filter = vec![vec![0.01f32; 201]; 80];
        fs::write(
            dir.path().join(VORVERARBEITUNG),
            json!({ "mel_filters": filter }).to_string(),
        )
        .unwrap();
        let spezial = [
            (6, m::EOT_TOKEN),
            (7, m::SOT_TOKEN),
            (8, SPRACHE),
            (9, m::TRANSCRIBE_TOKEN),
            (10, m::NO_TIMESTAMPS_TOKEN),
        ]
        .map(|(id, content)| json!({"id": id, "content": content}));
        fs::write(
            dir.path().join(WOERTER),
            json!({
                "model": {"vocab": {"a": 0, "b": 1, "c": 2, "d": 3, "e": 4, "f": 5}},
                "added_tokens": spezial,
            })
            .to_string(),
        )
        .unwrap();
        dir
    }

    #[test]
    fn a_small_random_model_runs_through_every_step() {
        let dir = modell_ordner();
        let mut w = Whisper::laden(dir.path()).unwrap();
        assert_eq!(w.gesperrt.iter().filter(|g| **g).count(), 1);
        assert_eq!(w.gesperrt_am_anfang.iter().filter(|g| **g).count(), 2);
        assert_eq!(w.keine_sprache, None);

        let pcm: Vec<f32> = (0..sprache_audio::RATE * 2)
            .map(|i| 0.3 * (i as f32 * 0.1).sin())
            .collect();
        let eins = aufschreiben(&mut w, &pcm, &mut |_, _| {}).unwrap();
        // Decoding is deterministic, and a second piece starts clean.
        assert_eq!(aufschreiben(&mut w, &pcm, &mut |_, _| {}).unwrap(), eins);
        assert!(eins.chars().count() <= kleine_konfig().max_target_positions / 2);
        assert!(!eins.contains('b'), "suppressed token in {eins:?}");
    }

    #[test]
    fn a_missing_file_says_so() {
        let dir = modell_ordner();
        fs::remove_file(dir.path().join(GEWICHTE)).unwrap();
        let Err(fehler) = Whisper::laden(dir.path()) else {
            panic!("loaded without weights")
        };
        assert!(matches!(fehler, Fehler::Modell(_)));
    }

    #[test]
    fn filters_of_the_wrong_shape_are_refused() {
        let dir = modell_ordner();
        fs::write(
            dir.path().join(VORVERARBEITUNG),
            json!({ "mel_filters": [[0.0, 0.0, 0.0]] }).to_string(),
        )
        .unwrap();
        assert!(Whisper::laden(dir.path()).is_err());
    }

    #[test]
    fn mel_filter_128_has_exact_length_and_valid_floats() {
        let filter = mel_filter_128();
        assert_eq!(filter.len(), 128 * (1 + m::N_FFT / 2));
        assert!(filter.iter().all(|f| f.is_finite()));
    }

    #[test]
    fn turbo_variant_with_128_mel_bins_and_4_decoder_layers_loads() {
        let dir = tempfile::tempdir().unwrap();
        let k = Config {
            num_mel_bins: 128,
            max_source_positions: 1500,
            d_model: 8,
            encoder_attention_heads: 2,
            encoder_layers: 1,
            vocab_size: 12,
            max_target_positions: 16,
            decoder_attention_heads: 2,
            decoder_layers: 4,
            suppress_tokens: vec![1],
        };
        let vm = VarMap::new();
        let vb = VarBuilder::from_varmap(&vm, DType::F32, &Device::Cpu);
        model::Whisper::load(&vb, k.clone()).unwrap();
        vm.save(dir.path().join(GEWICHTE)).unwrap();

        let konfig = json!({
            "num_mel_bins": k.num_mel_bins,
            "max_source_positions": k.max_source_positions,
            "d_model": k.d_model,
            "encoder_attention_heads": k.encoder_attention_heads,
            "encoder_layers": k.encoder_layers,
            "vocab_size": k.vocab_size,
            "max_target_positions": k.max_target_positions,
            "decoder_attention_heads": k.decoder_attention_heads,
            "decoder_layers": k.decoder_layers,
            "begin_suppress_tokens": [99],
        });
        fs::write(dir.path().join(KONFIG), konfig.to_string()).unwrap();
        fs::write(
            dir.path().join(GENERIERUNG),
            json!({
                "suppress_tokens": k.suppress_tokens,
                "begin_suppress_tokens": [2],
            })
            .to_string(),
        )
        .unwrap();
        // HuggingFace's turbo preprocessor_config has NO mel_filters
        fs::write(
            dir.path().join(VORVERARBEITUNG),
            json!({
                "feature_size": 128,
                "sampling_rate": 16000,
            })
            .to_string(),
        )
        .unwrap();
        let spezial = [
            (6, m::EOT_TOKEN),
            (7, m::SOT_TOKEN),
            (8, SPRACHE),
            (9, m::TRANSCRIBE_TOKEN),
            (10, m::NO_TIMESTAMPS_TOKEN),
        ]
        .map(|(id, content)| json!({"id": id, "content": content}));
        fs::write(
            dir.path().join(WOERTER),
            json!({
                "model": {"vocab": {"a": 0, "b": 1, "c": 2, "d": 3, "e": 4, "f": 5}},
                "added_tokens": spezial,
            })
            .to_string(),
        )
        .unwrap();

        let mut w = Whisper::laden(dir.path()).unwrap();
        assert_eq!(w.filter.len(), 128 * (1 + m::N_FFT / 2));
        assert_eq!(w.konfig.decoder_layers, 4);

        let pcm: Vec<f32> = (0..sprache_audio::RATE * 2)
            .map(|i| 0.3 * (i as f32 * 0.1).sin())
            .collect();
        let text = aufschreiben(&mut w, &pcm, &mut |_, _| {}).unwrap();
        assert!(text.chars().count() <= k.max_target_positions / 2);
    }

    const REAL_TURBO_CONFIG: &str = r#"{
  "_name_or_path": "/raid/yoach/tmp_whisper_turbo",
  "activation_dropout": 0.0,
  "activation_function": "gelu",
  "apply_spec_augment": false,
  "architectures": [
    "WhisperForConditionalGeneration"
  ],
  "attention_dropout": 0.0,
  "begin_suppress_tokens": [
    220,
    50256
  ],
  "bos_token_id": 50257,
  "classifier_proj_size": 256,
  "d_model": 1280,
  "decoder_attention_heads": 20,
  "decoder_ffn_dim": 5120,
  "decoder_layerdrop": 0.0,
  "decoder_layers": 4,
  "decoder_start_token_id": 50258,
  "dropout": 0.0,
  "encoder_attention_heads": 20,
  "encoder_ffn_dim": 5120,
  "encoder_layerdrop": 0.0,
  "encoder_layers": 32,
  "eos_token_id": 50257,
  "init_std": 0.02,
  "is_encoder_decoder": true,
  "mask_feature_length": 10,
  "mask_feature_min_masks": 0,
  "mask_feature_prob": 0.0,
  "mask_time_length": 10,
  "mask_time_min_masks": 2,
  "mask_time_prob": 0.05,
  "max_source_positions": 1500,
  "max_target_positions": 448,
  "median_filter_width": 7,
  "model_type": "whisper",
  "num_hidden_layers": 32,
  "num_mel_bins": 128,
  "pad_token_id": 50257,
  "scale_embedding": false,
  "torch_dtype": "float16",
  "transformers_version": "4.46.0.dev0",
  "use_cache": true,
  "use_weighted_layer_sum": false,
  "vocab_size": 51866
}"#;

    const REAL_TURBO_GENERATION_CONFIG: &str = r#"{
  "begin_suppress_tokens": [
    220,
    50257
  ],
  "bos_token_id": 50257,
  "decoder_start_token_id": 50258,
  "eos_token_id": 50257,
  "suppress_tokens": [
    1, 2, 7, 8, 9, 10, 14, 25, 26, 27, 28, 29, 31, 58, 59, 60, 61, 62, 63,
    90, 91, 92, 93, 359, 503, 522, 542, 873, 893, 902, 918, 922, 931, 1350,
    1853, 1982, 2460, 2627, 3246, 3253, 3268, 3536, 3846, 3961, 4183, 4667,
    6585, 6647, 7273, 9061, 9383, 10428, 10929, 11938, 12033, 12331, 12562,
    13793, 14157, 14635, 15265, 15618, 16553, 16604, 18362, 18956, 20075,
    21675, 22520, 26130, 26161, 26435, 28279, 29464, 31650, 32302, 32470,
    36865, 42863, 47425, 49870, 50254, 50258, 50359, 50360, 50361, 50362, 50363
  ]
}"#;

    #[test]
    fn real_turbo_config_requires_generation_config_to_suppress_end_token_at_start() {
        let vocab_size = 51866;
        let eot_token = 50257;

        // Without generation_config.json, turbo config.json has no suppress_tokens and
        // outdated begin_suppress_tokens [220, 50256], so EOT (50257) would NOT be barred!
        let (gesperrt_ohne, am_anfang_ohne) =
            unterdrueckungslisten(REAL_TURBO_CONFIG.as_bytes(), None, vocab_size).unwrap();
        assert_eq!(gesperrt_ohne.iter().filter(|g| **g).count(), 0);
        assert!(!am_anfang_ohne[eot_token]);
        assert!(am_anfang_ohne[220]);
        assert!(am_anfang_ohne[50256]);

        // With generation_config.json, suppress_tokens are populated and EOT (50257) IS barred am anfang!
        let (gesperrt_mit, am_anfang_mit) = unterdrueckungslisten(
            REAL_TURBO_CONFIG.as_bytes(),
            Some(REAL_TURBO_GENERATION_CONFIG.as_bytes()),
            vocab_size,
        )
        .unwrap();
        assert!(gesperrt_mit.iter().filter(|g| **g).count() > 50);
        assert!(
            am_anfang_mit[eot_token],
            "Ende-Token 50257 must be barred at the start"
        );
        assert!(am_anfang_mit[220]);
        assert!(!am_anfang_mit[50256]);
    }

    #[test]
    #[ignore]
    fn real_turbo_model_runs_when_files_present() {
        let dirs = std::env::var("HOME").ok().map(std::path::PathBuf::from);
        if let Some(home) = dirs {
            let turbo_dir = home
                .join(".local/share/lernplattform/sprache")
                .join(crate::modell::NAME_TURBO);
            if turbo_dir.join(GEWICHTE).exists() {
                let start = std::time::Instant::now();
                let mut w = Whisper::laden(&turbo_dir).unwrap();
                let load_duration = start.elapsed();
                let pcm = vec![0.0f32; 16000 * 2];
                let trans_start = std::time::Instant::now();
                let _ = aufschreiben(&mut w, &pcm, &mut |_, _| {}).unwrap();
                let trans_duration = trans_start.elapsed();
                println!("Loaded in {load_duration:?}, transcribed in {trans_duration:?}");
            }
        }
    }

    #[test]
    fn oversize_vocab_id_is_rejected_without_oom() {
        let json = json!({
            "model": {"vocab": {"a": 1_000_000_000u32}},
            "added_tokens": [],
        });
        let err = woerter_lesen(json.to_string().as_bytes()).unwrap_err();
        assert!(matches!(err, Fehler::Modell(_)));
    }

    #[test]
    fn failed_erkenne_still_leaves_model_usable() {
        let dir = modell_ordner();
        let mut w = Whisper::laden(dir.path()).unwrap();
        // Empty slice fails at narrow(2, 0, N_FRAMES).
        assert!(w.erkenne(&[]).is_err());
        let pcm: Vec<f32> = (0..sprache_audio::RATE * 2)
            .map(|i| 0.3 * (i as f32 * 0.1).sin())
            .collect();
        assert!(w.erkenne(&pcm).is_ok());
    }
}
