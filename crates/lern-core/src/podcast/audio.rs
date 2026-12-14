//! Pure-Rust audio stitching for podcast episodes: PCM-16-LE concatenation, deterministic
//! drill silence (0 TTS tokens), RIFF/WAV framing with exact chapter/turn timestamps, and
//! MP3 chunk concatenation without duplicate ID3 headers.

use crate::error::{Error, Result};

use super::PodcastKapitel;

/// Default PCM sample rate matching Gemini TTS (`audio/L16;rate=24000`) and ElevenLabs (`pcm_24000`).
pub const STANDARD_SAMPLE_RATE: u32 = 24_000;

/// Default channel count (mono speech).
pub const STANDARD_KANAELE: u16 = 1;

const BITS_PRO_SAMPLE: u16 = 16;
const BYTES_PRO_SAMPLE: usize = 2;

/// PCM-16-LE audio parameters for stitching and WAV framing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WavFormat {
    pub sample_rate: u32,
    pub channels: u16,
}

impl Default for WavFormat {
    fn default() -> Self {
        WavFormat {
            sample_rate: STANDARD_SAMPLE_RATE,
            channels: STANDARD_KANAELE,
        }
    }
}

impl WavFormat {
    fn validieren(self) -> Result<usize> {
        if self.sample_rate == 0 || self.channels == 0 {
            return Err(Error::Rejected(
                "Ungültiges Audio-Format: sample_rate und channels müssen > 0 sein.".into(),
            ));
        }
        Ok(usize::from(self.channels) * BYTES_PRO_SAMPLE)
    }
}

/// Upper bound for a single silence block (5 min) so untrusted `pause_nach_s` / `dauer_s`
/// cannot trigger OOM.
pub const MAX_STILLE_S: f64 = 300.0;
/// Upper bound in bytes for a single silence allocation (32 MiB).
const MAX_STILLE_BYTES: usize = 32 * 1024 * 1024;

/// Generates deterministic PCM-16-LE zero-sample silence of `dauer_s` seconds.
pub fn stille_pcm16(dauer_s: f64, format: WavFormat) -> Result<Vec<u8>> {
    let frame_bytes = format.validieren()?;
    if !dauer_s.is_finite() || dauer_s < 0.0 || dauer_s > MAX_STILLE_S {
        return Err(Error::Rejected(format!(
            "Ungültige Stille-Dauer: {dauer_s} s (muss zwischen 0 und {MAX_STILLE_S} s liegen)."
        )));
    }
    let frames = (dauer_s * f64::from(format.sample_rate)).round() as usize;
    let total = frames
        .checked_mul(frame_bytes)
        .filter(|&n| n <= MAX_STILLE_BYTES)
        .ok_or_else(|| Error::Rejected("Stille-Block ist zu groß für den Speicher.".into()))?;
    Ok(vec![0u8; total])
}

/// Exact duration in seconds of a PCM-16-LE buffer.
pub fn pcm16_dauer_s(byte_len: usize, format: WavFormat) -> Result<f64> {
    let frame_bytes = format.validieren()?;
    if !byte_len.is_multiple_of(frame_bytes) {
        return Err(Error::Rejected(format!(
            "PCM-16-LE-Chunk hat unvollständige Frame-Größe ({byte_len} Bytes, erwartet Vielfaches von {frame_bytes})."
        )));
    }
    let frames = byte_len / frame_bytes;
    Ok(frames as f64 / f64::from(format.sample_rate))
}

/// Wraps raw signed 16-bit little-endian PCM bytes in a standard 44-byte RIFF/WAVE header.
pub fn pcm16_zu_wav(pcm: &[u8], format: WavFormat) -> Result<Vec<u8>> {
    let frame_bytes = format.validieren()?;
    if !pcm.len().is_multiple_of(frame_bytes) {
        return Err(Error::Rejected(format!(
            "PCM-16-LE-Daten sind nicht frame-ausgerichtet ({} Bytes).",
            pcm.len()
        )));
    }
    let data_len = u32::try_from(pcm.len())
        .map_err(|_| Error::Rejected("Audio-Daten überschreiten das 4-GiB-WAV-Limit.".into()))?;
    let riff_size = 36u32
        .checked_add(data_len)
        .ok_or_else(|| Error::Rejected("WAV-Datei überschreitet das 4-GiB-Limit.".into()))?;
    let byte_rate = format
        .sample_rate
        .checked_mul(frame_bytes as u32)
        .ok_or_else(|| Error::Rejected("Audio-Byte-Rate läuft über.".into()))?;
    let block_align = frame_bytes as u16;

    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // PCM fmt chunk size
    out.extend_from_slice(&1u16.to_le_bytes()); // AudioFormat = 1 (PCM)
    out.extend_from_slice(&format.channels.to_le_bytes());
    out.extend_from_slice(&format.sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&BITS_PRO_SAMPLE.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(pcm);
    Ok(out)
}

/// Stitches per-turn PCM-16-LE chunks into one RIFF/WAV file, inserts deterministic
/// zero-sample silence for every `turn.pause_nach_s`, and writes exact `start_s`/`ende_s`
/// timestamps onto all turns and chapters.
pub fn stiche_pcm_zu_wav(
    kapitel: &mut [PodcastKapitel],
    turn_pcm: &[Vec<u8>],
    format: WavFormat,
) -> Result<Vec<u8>> {
    let frame_bytes = format.validieren()?;
    let erwartete_turns: usize = kapitel.iter().map(|k| k.turns.len()).sum();
    if turn_pcm.len() != erwartete_turns {
        return Err(Error::Rejected(format!(
            "Anzahl PCM-Chunks ({}) passt nicht zur Anzahl Turns ({erwartete_turns}).",
            turn_pcm.len()
        )));
    }

    let mut gesamt_pcm = Vec::new();
    let mut gesamt_frames = 0usize;
    let mut chunk_idx = 0usize;

    for kap in kapitel.iter_mut() {
        let kap_start_frames = gesamt_frames;
        for turn in kap.turns.iter_mut() {
            let chunk = &turn_pcm[chunk_idx];
            chunk_idx += 1;
            if !chunk.len().is_multiple_of(frame_bytes) {
                return Err(Error::Rejected(format!(
                    "PCM-Chunk {chunk_idx} ist nicht frame-ausgerichtet ({} Bytes).",
                    chunk.len()
                )));
            }
            let turn_start_frames = gesamt_frames;
            gesamt_pcm.extend_from_slice(chunk);
            gesamt_frames += chunk.len() / frame_bytes;
            let turn_ende_frames = gesamt_frames;

            turn.start_s = turn_start_frames as f64 / f64::from(format.sample_rate);
            turn.ende_s = turn_ende_frames as f64 / f64::from(format.sample_rate);

            if let Some(pause_s) = turn.pause_nach_s {
                if pause_s > 0.0 || !pause_s.is_finite() || pause_s < 0.0 {
                    let stille = stille_pcm16(pause_s, format)?;
                    gesamt_frames += stille.len() / frame_bytes;
                    gesamt_pcm.extend_from_slice(&stille);
                }
            }
        }
        kap.start_s = kap_start_frames as f64 / f64::from(format.sample_rate);
        kap.ende_s = gesamt_frames as f64 / f64::from(format.sample_rate);
    }

    pcm16_zu_wav(&gesamt_pcm, format)
}

/// Concatenates MP3 chunks (e.g. from ElevenLabs) while stripping leading ID3v2 headers
/// and trailing ID3v1 tags from each chunk so no duplicate metadata blocks appear mid-stream.
pub fn verkette_mp3(chunks: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    for chunk in chunks {
        let mut slice = *chunk;
        // Strip leading ID3v2 tag ("ID3" + 2 version bytes + 1 flags byte + 4 syncsafe size bytes).
        if slice.len() >= 10 && &slice[..3] == b"ID3" {
            let flags = slice[5];
            let size = ((usize::from(slice[6] & 0x7f)) << 21)
                | ((usize::from(slice[7] & 0x7f)) << 14)
                | ((usize::from(slice[8] & 0x7f)) << 7)
                | usize::from(slice[9] & 0x7f);
            let footer = if flags & 0x10 != 0 { 10 } else { 0 };
            let total_header = 10usize.saturating_add(size).saturating_add(footer);
            if total_header <= slice.len() {
                slice = &slice[total_header..];
            }
        }
        // Strip trailing ID3v1 tag (128 bytes starting with "TAG").
        if slice.len() >= 128 && &slice[slice.len() - 128..slice.len() - 125] == b"TAG" {
            slice = &slice[..slice.len() - 128];
        }
        out.extend_from_slice(slice);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::podcast::SprecherTurn;

    fn pcm_ton(frames: usize, wert: i16) -> Vec<u8> {
        let mut buf = Vec::with_capacity(frames * 2);
        for _ in 0..frames {
            buf.extend_from_slice(&wert.to_le_bytes());
        }
        buf
    }

    #[test]
    fn stille_pcm16_produces_exact_zero_bytes() {
        let fmt = WavFormat::default(); // 24 kHz mono
        let stille = stille_pcm16(7.0, fmt).unwrap();
        assert_eq!(stille.len(), 7 * 24_000 * 2);
        assert!(stille.iter().all(|&b| b == 0));
        assert!((pcm16_dauer_s(stille.len(), fmt).unwrap() - 7.0).abs() < 1e-9);
        assert!(stille_pcm16(-1.0, fmt).is_err());
        assert!(stille_pcm16(f64::NAN, fmt).is_err());
    }

    #[test]
    fn stiche_pcm_zu_wav_builds_valid_wav_and_exact_timestamps() {
        let fmt = WavFormat {
            sample_rate: 1_000,
            channels: 1,
        };
        let mut kapitel = vec![
            PodcastKapitel {
                titel: "Kapitel 1".into(),
                start_s: 0.0,
                ende_s: 0.0,
                turns: vec![
                    SprecherTurn {
                        sprecher: "Frage".into(),
                        text: "Was ist Beugung?".into(),
                        start_s: 0.0,
                        ende_s: 0.0,
                        pause_nach_s: Some(2.0), // 2 s Drill-Stille
                    },
                    SprecherTurn {
                        sprecher: "Antwort".into(),
                        text: "Ablenkung am Hindernis.".into(),
                        start_s: 0.0,
                        ende_s: 0.0,
                        pause_nach_s: None,
                    },
                ],
            },
            PodcastKapitel {
                titel: "Kapitel 2".into(),
                start_s: 0.0,
                ende_s: 0.0,
                turns: vec![SprecherTurn {
                    sprecher: "Fazit".into(),
                    text: "Merke die Formel.".into(),
                    start_s: 0.0,
                    ende_s: 0.0,
                    pause_nach_s: None,
                }],
            },
        ];

        // 1.0 s + 2.0 s silence + 0.5 s = 3.5 s (Kapitel 1), then 1.5 s (Kapitel 2) => 5.0 s total
        let chunks = vec![pcm_ton(1_000, 1234), pcm_ton(500, -567), pcm_ton(1_500, 89)];

        let wav = stiche_pcm_zu_wav(&mut kapitel, &chunks, fmt).unwrap();

        // Check WAV header fields
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[12..16], b"fmt ");
        assert_eq!(u16::from_le_bytes([wav[20], wav[21]]), 1); // PCM
        assert_eq!(u16::from_le_bytes([wav[22], wav[23]]), 1); // mono
        assert_eq!(
            u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]),
            1_000
        );
        assert_eq!(&wav[36..40], b"data");
        let data_len = u32::from_le_bytes([wav[40], wav[41], wav[42], wav[43]]) as usize;
        assert_eq!(data_len, 5_000 * 2);
        assert_eq!(wav.len(), 44 + data_len);

        // Verify silence samples sit right between turn 0 and turn 1
        let data = &wav[44..];
        let stille_bereich = &data[1_000 * 2..3_000 * 2];
        assert!(stille_bereich.iter().all(|&b| b == 0));

        // Verify exact timestamps
        assert!((kapitel[0].start_s - 0.0).abs() < 1e-9);
        assert!((kapitel[0].ende_s - 3.5).abs() < 1e-9);
        assert!((kapitel[0].turns[0].start_s - 0.0).abs() < 1e-9);
        assert!((kapitel[0].turns[0].ende_s - 1.0).abs() < 1e-9);
        assert!((kapitel[0].turns[1].start_s - 3.0).abs() < 1e-9);
        assert!((kapitel[0].turns[1].ende_s - 3.5).abs() < 1e-9);

        assert!((kapitel[1].start_s - 3.5).abs() < 1e-9);
        assert!((kapitel[1].ende_s - 5.0).abs() < 1e-9);
        assert!((kapitel[1].turns[0].start_s - 3.5).abs() < 1e-9);
        assert!((kapitel[1].turns[0].ende_s - 5.0).abs() < 1e-9);
    }

    #[test]
    fn stiche_rejects_mismatched_chunk_count_or_odd_bytes() {
        let mut kapitel = vec![PodcastKapitel {
            titel: "K".into(),
            start_s: 0.0,
            ende_s: 0.0,
            turns: vec![SprecherTurn {
                sprecher: "A".into(),
                text: "Hi".into(),
                start_s: 0.0,
                ende_s: 0.0,
                pause_nach_s: None,
            }],
        }];
        assert!(stiche_pcm_zu_wav(&mut kapitel, &[], WavFormat::default()).is_err());
        assert!(stiche_pcm_zu_wav(&mut kapitel, &[vec![1, 2, 3]], WavFormat::default()).is_err());
    }

    #[test]
    fn verkette_mp3_strips_id3v2_and_id3v1() {
        // ID3v2 header of 10 bytes + 4-byte payload ("abcd") + MP3 frame bytes + 128-byte ID3v1
        let mut c1 = vec![b'I', b'D', b'3', 3, 0, 0, 0, 0, 0, 4];
        c1.extend_from_slice(b"abcd");
        c1.extend_from_slice(&[0xff, 0xfb, 0x90, 0x00]);
        let mut tag1 = vec![0u8; 128];
        tag1[..3].copy_from_slice(b"TAG");
        c1.extend_from_slice(&tag1);

        let mut c2 = vec![b'I', b'D', b'3', 4, 0, 0, 0, 0, 0, 2];
        c2.extend_from_slice(b"xy");
        c2.extend_from_slice(&[0xff, 0xfb, 0x90, 0x01]);

        let out = verkette_mp3(&[&c1, &c2]);
        assert_eq!(out, vec![0xff, 0xfb, 0x90, 0x00, 0xff, 0xfb, 0x90, 0x01]);
    }

    #[test]
    fn stille_pcm16_and_stiche_reject_excessive_silence_duration_without_oom() {
        let fmt = WavFormat::default();
        assert!(stille_pcm16(1e9, fmt).is_err());
        assert!(stille_pcm16(MAX_STILLE_S + 1.0, fmt).is_err());
        let mut kapitel = vec![PodcastKapitel {
            titel: "K".into(),
            start_s: 0.0,
            ende_s: 0.0,
            turns: vec![SprecherTurn {
                sprecher: "A".into(),
                text: "Frage".into(),
                start_s: 0.0,
                ende_s: 0.0,
                pause_nach_s: Some(1e9),
            }],
        }];
        assert!(stiche_pcm_zu_wav(&mut kapitel, &[pcm_ton(10, 0)], fmt).is_err());
    }
}
