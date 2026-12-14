//! A sound or video file as the source of a lecture (VL8).
//!
//! Only the sound track is read, decoded in pure Rust (Android later) block by block, mixed down
//! to mono and brought to the 16 kHz the speech models hear, so the text is written the way it
//! is for a recording: window by window, faster than real time, with a stop and a go-on. The
//! file is only read: never copied into the app, never changed, never deleted. A device-local
//! note next to the sound of other lectures remembers where it lies (`<id>.quelle`), because a
//! path means nothing on another device and must not enter the synced vault.

use std::collections::VecDeque;
use std::fs::File;
use std::path::{Path, PathBuf};

use symphonia::core::audio::sample::Sample;
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

use super::ton::{self, RATE};
use crate::error::{io, Error, Result};
use crate::Id;

/// What can be chosen. The container decides, not the name, but the dialog filters by these.
pub const ENDUNGEN: [&str; 6] = ["mp3", "m4a", "mp4", "wav", "ogg", "flac"];

fn fehler(text: impl std::fmt::Display) -> Error {
    Error::Rejected(format!("Datei: {text}"))
}

/// The note that says where the file of lecture `id` lies.
pub fn quelle_pfad(ordner: &Path, id: Id) -> PathBuf {
    ordner.join(format!("{id}.quelle"))
}

/// Remembers the file of a lecture on this device.
pub fn quelle_merken(ordner: &Path, id: Id, datei: &Path) -> Result<()> {
    let text = datei
        .to_str()
        .ok_or_else(|| fehler("Der Pfad ist kein Text."))?;
    crate::atomic::write_atomic(&quelle_pfad(ordner, id), text.as_bytes())
}

/// The file of a lecture, if it was made from one and the file is still there.
pub fn quelle_lesen(ordner: &Path, id: Id) -> Option<PathBuf> {
    let text = std::fs::read_to_string(quelle_pfad(ordner, id)).ok()?;
    let pfad = PathBuf::from(text.trim());
    pfad.is_file().then_some(pfad)
}

struct Strom {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    spur: u32,
}

fn oeffnen(pfad: &Path) -> Result<Strom> {
    let datei = File::open(pfad).map_err(io(pfad))?;
    let mss = MediaSourceStream::new(Box::new(datei), Default::default());
    let mut hint = Hint::new();
    if let Some(e) = pfad.extension().and_then(|e| e.to_str()) {
        hint.with_extension(e);
    }
    let format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|_| fehler("Das Format kennt die App nicht (gehen: mp3, m4a, mp4, wav, ogg)."))?;
    let spur = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| fehler("Die Datei hat keine Tonspur."))?;
    let params = spur
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| fehler("Die Tonspur ist nicht lesbar."))?;
    let decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &AudioDecoderOptions::default())
        .map_err(|_| fehler("Diese Art von Ton kann die App nicht lesen."))?;
    let spur = spur.id;
    Ok(Strom {
        format,
        decoder,
        spur,
    })
}

/// Length in whole seconds, to the nearest (a codec adds a few milliseconds of padding). The track says it when the container knows it; else the
/// packets are counted, without decoding them.
pub fn dauer(pfad: &Path) -> Result<u32> {
    let mut s = oeffnen(pfad)?;
    let spur = s
        .format
        .tracks()
        .iter()
        .find(|t| t.id == s.spur)
        .ok_or_else(|| fehler("Die Tonspur ist nicht lesbar."))?;
    if let (Some(basis), Some(d)) = (spur.time_base, spur.duration) {
        if let Some(t) = basis.calc_duration(d) {
            return sekunden(t.as_secs_f64());
        }
    }
    let basis = spur
        .time_base
        .ok_or_else(|| fehler("Die Länge der Datei ist nicht zu lesen."))?;
    let mut summe = 0.0;
    while let Some(p) = s
        .format
        .next_packet()
        .map_err(|e| fehler(format!("Beim Lesen: {e}")))?
    {
        if p.track_id == s.spur {
            summe += basis.calc_duration_saturating(p.dur).as_secs_f64();
        }
    }
    sekunden(summe)
}

fn sekunden(s: f64) -> Result<u32> {
    if !s.is_finite() || s <= 0.0 {
        return Err(fehler("Die Datei hat keinen Ton."));
    }
    u32::try_from(s.round().max(1.0) as u64).map_err(|_| fehler("Die Datei ist zu lang."))
}

/// Brings sound of any rate to [`RATE`] by averaging the input samples under each output sample
/// (weighted at the edges): a plain low-pass, enough for speech and cheap.
struct Herunter {
    /// Input samples per output sample.
    schritt: f64,
    /// Where the next output sample starts, in input samples from the start of the file.
    start: f64,
    /// Input held back, beginning at input sample `ab`.
    puffer: VecDeque<f32>,
    ab: usize,
}

impl Herunter {
    fn neu(rate_ein: u32) -> Result<Self> {
        if rate_ein == 0 {
            return Err(fehler("Die Abtastrate der Datei ist 0."));
        }
        Ok(Herunter {
            schritt: f64::from(rate_ein) / f64::from(RATE),
            start: 0.0,
            puffer: VecDeque::new(),
            ab: 0,
        })
    }

    fn schiebe(&mut self, mono: &[f32], aus: &mut Vec<f32>) {
        self.puffer.extend(mono.iter().copied());
        loop {
            let ende = self.start + self.schritt;
            if ende > (self.ab + self.puffer.len()) as f64 {
                break;
            }
            let (von, bis) = (self.start.floor() as usize, ende.ceil() as usize);
            let mut summe = 0.0;
            for i in von..bis {
                let links = (i as f64).max(self.start);
                let rechts = ((i + 1) as f64).min(ende);
                summe += f64::from(self.puffer[i - self.ab]) * (rechts - links);
            }
            aus.push((summe / self.schritt) as f32);
            self.start = ende;
            let weg = (self.start.floor() as usize).saturating_sub(self.ab);
            self.puffer.drain(..weg);
            self.ab += weg;
        }
    }
}

/// Reads a file window by window like [`ton::Leser`] reads the FLAC of a recording.
pub struct DateiLeser {
    strom: Strom,
    herunter: Option<Herunter>,
    /// Mono samples at [`RATE`] decoded and not yet handed over.
    vorrat: VecDeque<f32>,
    /// Samples handed over so far, from the start of the file.
    position: usize,
    ende: bool,
}

impl DateiLeser {
    pub fn oeffnen(pfad: &Path) -> Result<Self> {
        Ok(DateiLeser {
            strom: oeffnen(pfad)?,
            herunter: None,
            vorrat: VecDeque::new(),
            position: 0,
            ende: false,
        })
    }

    /// Decodes one more packet into the store. `false` at the end of the file.
    fn weiter(&mut self) -> Result<bool> {
        loop {
            let paket = match self.strom.format.next_packet() {
                Ok(Some(p)) => p,
                Ok(None) => return Ok(false),
                // A file cut off mid-packet is read up to the cut, like a rescued recording.
                Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                    return Ok(false);
                }
                Err(e) => return Err(fehler(format!("Beim Lesen: {e}"))),
            };
            if paket.track_id != self.strom.spur {
                continue;
            }
            let puffer = match self.strom.decoder.decode(&paket) {
                Ok(p) => p,
                // One bad packet is a click, not the end of a lecture.
                Err(SymError::DecodeError(_)) => continue,
                Err(e) => return Err(fehler(format!("Beim Dekodieren: {e}"))),
            };
            let kanaele = puffer.spec().channels().count().max(1);
            let mut alle: Vec<f32> = vec![f32::MID; puffer.samples_interleaved()];
            puffer.copy_to_slice_interleaved(&mut alle);
            let mono: Vec<f32> = alle
                .chunks_exact(kanaele)
                .map(|f| f.iter().sum::<f32>() / kanaele as f32)
                .collect();
            let h = match self.herunter.as_mut() {
                Some(h) => h,
                None => self.herunter.insert(Herunter::neu(puffer.spec().rate())?),
            };
            let mut aus = Vec::new();
            h.schiebe(&mono, &mut aus);
            self.vorrat.extend(aus);
            return Ok(true);
        }
    }

    /// Skips to `sekunde`. The file is decoded up to there and thrown away: no container has to
    /// seek, and a resumed run still costs much less than the run itself.
    pub fn ab(&mut self, sekunde: u32) -> Result<()> {
        let ziel = sekunde as usize * RATE as usize;
        while self.position < ziel {
            if self.vorrat.is_empty() && !self.ende && !self.weiter()? {
                self.ende = true;
            }
            if self.vorrat.is_empty() {
                break;
            }
            let n = self.vorrat.len().min(ziel - self.position);
            self.vorrat.drain(..n);
            self.position += n;
        }
        Ok(())
    }

    /// Up to `sekunden` of sound from where the reader stands, with its first sample counted
    /// from the start of the file. `None` at the end.
    pub fn fenster(&mut self, sekunden: u32) -> Result<Option<(usize, Vec<f32>)>> {
        let max = sekunden as usize * RATE as usize;
        while self.vorrat.len() < max && !self.ende {
            if !self.weiter()? {
                self.ende = true;
            }
        }
        let n = self.vorrat.len().min(max);
        if n == 0 {
            return Ok(None);
        }
        let start = self.position;
        let proben: Vec<f32> = self.vorrat.drain(..n).collect();
        self.position += n;
        Ok(Some((start, proben)))
    }
}

/// The sound of a lecture, wherever it lies: the FLAC of a recording or the file it was made from.
pub enum Klang {
    Aufnahme(ton::Leser),
    Datei(Box<DateiLeser>),
}

impl Klang {
    pub fn ab(&mut self, sekunde: u32) -> Result<()> {
        match self {
            Klang::Aufnahme(l) => l.ab(sekunde),
            Klang::Datei(l) => l.ab(sekunde),
        }
    }

    pub fn fenster(&mut self, sekunden: u32) -> Result<Option<(usize, Vec<f32>)>> {
        match self {
            Klang::Aufnahme(l) => l.fenster(sekunden),
            Klang::Datei(l) => l.fenster(sekunden),
        }
    }
}

/// The file that plays a place of the text: the recording, or the file the lecture was made from.
pub fn abspielpfad(ordner: &Path, id: Id) -> Option<PathBuf> {
    let aufnahme = ton::fertig_pfad(ordner, id);
    if aufnahme.is_file() {
        Some(aufnahme)
    } else {
        quelle_lesen(ordner, id)
    }
}

/// Where the sound of lecture `id` can be read from on this device: its recording, else its file.
pub fn klang_da(ordner: &Path, id: Id) -> bool {
    ton::fertig_pfad(ordner, id).exists() || quelle_lesen(ordner, id).is_some()
}

pub fn klang_oeffnen(ordner: &Path, id: Id) -> Result<Klang> {
    let aufnahme = ton::fertig_pfad(ordner, id);
    if aufnahme.exists() {
        return Ok(Klang::Aufnahme(ton::Leser::oeffnen(&aufnahme)?));
    }
    match quelle_lesen(ordner, id) {
        Some(p) => Ok(Klang::Datei(Box::new(DateiLeser::oeffnen(&p)?))),
        None => Err(fehler(
            "Der Ton dieser Vorlesung ist nicht auf diesem Gerät (oder nach 7 Tagen gelöscht, oder die Datei ist weg).",
        )),
    }
}

#[cfg(test)]
mod tests;
