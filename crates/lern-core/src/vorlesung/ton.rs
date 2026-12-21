//! The sound of a lecture on disk while it is recorded (VL3).
//!
//! FLAC, 16 kHz mono, 16 bit: the rate speech recognition works at, lossless so that the text
//! later hears what the microphone heard. Every full block goes to the file as soon as it is
//! encoded, so a crash costs at most the samples of one block and those not yet handed over. The
//! file is `<id>.flac.teil` until [`TonSchreiber::beende`] renames it; one left over after a crash
//! is found by [`angefangene`] and finished by [`retten`]. Memory stays flat: only one block of
//! samples is ever held.

use std::fs::{File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::time::Duration;

use flacenc::bitsink::MemSink;
use flacenc::component::{parser, BitRepr, Frame, Stream, StreamInfo};
use flacenc::error::Verify;
use flacenc::source::{Fill, FrameBuf};

use crate::error::{io, Error, Result};
use crate::Id;

/// Samples per second of the stored sound.
pub const RATE: u32 = 16_000;
/// 4096 samples, a quarter second: the standard block of FLAC, and all a crash can cost.
const BLOCK: usize = 4096;
const BITS: usize = 16;
/// An fsync every ~10 s: a power cut costs at most that, without a sync per block.
const SYNC_JE_BLOECKE: usize = 40;
/// Extension of the finished sound.
pub const ENDUNG: &str = "flac";
const TEIL: &str = "flac.teil";

fn bytes(teil: &impl BitRepr) -> Result<Vec<u8>> {
    let mut sink = MemSink::<u8>::with_capacity(teil.count_bits());
    teil.write(&mut sink).map_err(fehler)?;
    Ok(sink.into_inner())
}

fn fehler(text: impl std::fmt::Display) -> Error {
    Error::Rejected(format!("Ton: {text}"))
}

fn stream_info(samples: usize) -> Result<StreamInfo> {
    let mut info = StreamInfo::new(RATE as usize, 1, BITS).map_err(fehler)?;
    info.set_block_sizes(BLOCK, BLOCK).map_err(fehler)?;
    info.set_total_samples(samples);
    Ok(info)
}

/// `fLaC` and STREAMINFO. Same length for every sample count, so the finished count can be
/// written over the start of the file.
fn kopf(samples: usize) -> Result<Vec<u8>> {
    bytes(&Stream::with_stream_info(stream_info(samples)?))
}

pub fn teil_pfad(ordner: &Path, id: Id) -> PathBuf {
    ordner.join(format!("{id}.{TEIL}"))
}

pub fn fertig_pfad(ordner: &Path, id: Id) -> PathBuf {
    super::ton_pfad(ordner, id, ENDUNG)
}

/// Writes the sound of one recording while it runs.
pub struct TonSchreiber {
    datei: File,
    pfad: PathBuf,
    ordner: PathBuf,
    id: Id,
    info: StreamInfo,
    konfig: flacenc::error::Verified<flacenc::config::Encoder>,
    block: FrameBuf,
    /// Samples of the block being filled, as 16-bit values.
    offen: Vec<i32>,
    bloecke: usize,
    samples: usize,
}

impl TonSchreiber {
    /// Starts `<id>.flac.teil` in `ordner`. Refuses when sound for this ID exists.
    pub fn neu(ordner: &Path, id: Id) -> Result<Self> {
        std::fs::create_dir_all(ordner).map_err(io(ordner))?;
        let pfad = teil_pfad(ordner, id);
        if fertig_pfad(ordner, id).exists() {
            return Err(fehler("Für diese Vorlesung gibt es schon Ton."));
        }
        let mut datei = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&pfad)
            .map_err(io(&pfad))?;
        datei.write_all(&kopf(0)?).map_err(io(&pfad))?;
        datei.sync_all().map_err(io(&pfad))?;
        Ok(TonSchreiber {
            datei,
            ordner: ordner.to_path_buf(),
            id,
            info: stream_info(0)?,
            konfig: flacenc::config::Encoder::default()
                .into_verified()
                .map_err(|(_, e)| fehler(e))?,
            block: FrameBuf::with_size(1, BLOCK).map_err(fehler)?,
            offen: Vec::with_capacity(BLOCK),
            bloecke: 0,
            samples: 0,
            pfad,
        })
    }

    /// Takes samples at [`RATE`], -1.0 to 1.0. Full blocks go to disk right away.
    pub fn schreibe(&mut self, proben: &[f32]) -> Result<()> {
        for p in proben {
            self.offen
                .push((p.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i32);
            if self.offen.len() == BLOCK {
                self.block_schreiben()?;
            }
        }
        Ok(())
    }

    fn block_schreiben(&mut self) -> Result<()> {
        if self.offen.is_empty() {
            return Ok(());
        }
        self.block.resize(self.offen.len());
        self.block.fill_interleaved(&self.offen).map_err(fehler)?;
        let frame =
            flacenc::encode_fixed_size_frame(&self.konfig, &self.block, self.bloecke, &self.info)
                .map_err(fehler)?;
        self.datei
            .write_all(&bytes(&frame)?)
            .map_err(io(&self.pfad))?;
        self.samples += self.offen.len();
        self.offen.clear();
        self.bloecke += 1;
        if self.bloecke.is_multiple_of(SYNC_JE_BLOECKE) {
            self.datei.sync_data().map_err(io(&self.pfad))?;
        }
        Ok(())
    }

    /// Milliseconds of sound handed over so far.
    pub fn audio_ms(&self) -> u64 {
        ((self.samples + self.offen.len()) as u64).saturating_mul(1000) / u64::from(RATE)
    }

    /// Seconds of sound handed over so far.
    pub fn sekunden(&self) -> u32 {
        (self.audio_ms() / 1000) as u32
    }

    /// Samples held in memory, never more than one block: what the two-hour test watches.
    pub fn im_speicher(&self) -> usize {
        self.offen.capacity()
    }

    pub fn id(&self) -> Id {
        self.id
    }

    /// Writes the rest, puts the length into the header and renames the file to `<id>.flac`.
    /// Gives the path and the length in seconds.
    pub fn beende(mut self) -> Result<(PathBuf, u32)> {
        self.block_schreiben()?;
        abschliessen(&mut self.datei, &self.pfad, self.samples)?;
        drop(self.datei);
        let ziel = fertig_pfad(&self.ordner, self.id);
        crate::atomic::rename(&self.pfad, &ziel)?;
        Ok((ziel, (self.samples / RATE as usize) as u32))
    }
}

fn abschliessen(datei: &mut File, pfad: &Path, samples: usize) -> Result<()> {
    datei.seek(SeekFrom::Start(0)).map_err(io(pfad))?;
    datei.write_all(&kopf(samples)?).map_err(io(pfad))?;
    datei.sync_all().map_err(io(pfad))
}

/// Switches of a running recording, shared between the thread that records and the window.
#[derive(Debug, Default)]
pub struct Steuerung {
    pausiert: AtomicBool,
    stopp: AtomicBool,
    sekunden: AtomicU32,
    audio_ms: AtomicU64,
}

impl Steuerung {
    pub fn pause(&self, an: bool) {
        self.pausiert.store(an, Ordering::Relaxed);
    }

    pub fn pausiert(&self) -> bool {
        self.pausiert.load(Ordering::Relaxed)
    }

    pub fn stopp(&self) {
        self.stopp.store(true, Ordering::Relaxed);
    }

    /// Seconds recorded so far, pauses not counted: the clock of the window.
    pub fn sekunden(&self) -> u32 {
        self.sekunden.load(Ordering::Relaxed)
    }

    /// Milliseconds recorded so far, pauses not counted: exact time mark for strokes (FL10A).
    pub fn audio_ms(&self) -> u64 {
        self.audio_ms.load(Ordering::Relaxed)
    }
}

/// Runs a recording until [`Steuerung::stopp`]: every `takt` it takes what came in (`nimm`, at
/// [`RATE`]) and writes it, or drops it while paused. The source is drained during a pause too,
/// so nothing piles up and the pause is not recorded later. Gives what [`TonSchreiber::beende`]
/// gives.
pub fn aufnehmen(
    schreiber: TonSchreiber,
    steuerung: &Steuerung,
    takt: Duration,
    mut nimm: impl FnMut() -> Vec<f32>,
) -> Result<(PathBuf, u32)> {
    aufnehmen_fallbar(schreiber, steuerung, takt, || Ok(nimm()))
}

/// Like [`aufnehmen`], but aborts with an error without finishing the file when `nimm` fails.
pub fn aufnehmen_fallbar(
    mut schreiber: TonSchreiber,
    steuerung: &Steuerung,
    takt: Duration,
    mut nimm: impl FnMut() -> Result<Vec<f32>>,
) -> Result<(PathBuf, u32)> {
    loop {
        let proben = nimm()?;
        // Read after taking: what came in up to the stop is the end of the lecture.
        let ende = steuerung.stopp.load(Ordering::Relaxed);
        if !steuerung.pausiert() {
            schreiber.schreibe(&proben)?;
            let ms = schreiber.audio_ms();
            steuerung.audio_ms.store(ms, Ordering::Relaxed);
            steuerung
                .sekunden
                .store((ms / 1000) as u32, Ordering::Relaxed);
        }
        if ende {
            return schreiber.beende();
        }
        std::thread::sleep(takt);
    }
}

/// Reads the sound back for the text (VL4), a window at a time: two hours as numbers would take
/// half a gigabyte, so the file is read in pieces of a megabyte and decoded block by block.
pub struct Leser {
    datei: File,
    pfad: PathBuf,
    puffer: Vec<u8>,
    info: StreamInfo,
    /// Samples read so far, from the start of the file.
    position: usize,
    ende: bool,
}

const LESEN: usize = 1 << 20;
/// A valid 4096-sample mono frame is ~8 KB; cap buffer so corrupt input cannot grow it unboundedly.
const MAX_PUFFER: usize = LESEN * 2;

impl Leser {
    pub fn oeffnen(pfad: &Path) -> Result<Self> {
        let datei = File::open(pfad).map_err(io(pfad))?;
        let mut l = Leser {
            datei,
            pfad: pfad.to_path_buf(),
            puffer: Vec::new(),
            info: stream_info(0)?,
            position: 0,
            ende: false,
        };
        let kopf_len = kopf(0)?.len();
        while l.puffer.len() < kopf_len && l.nachladen()? {}
        if l.puffer.get(..4) != Some(b"fLaC") {
            return Err(fehler("Die Datei ist kein FLAC dieser App."));
        }
        l.puffer.drain(..kopf_len.min(l.puffer.len()));
        Ok(l)
    }

    fn nachladen(&mut self) -> Result<bool> {
        use std::io::Read;
        if self.ende {
            return Ok(false);
        }
        let alt = self.puffer.len();
        self.puffer.resize(alt + LESEN, 0);
        let n = self
            .datei
            .read(&mut self.puffer[alt..])
            .map_err(io(&self.pfad))?;
        self.puffer.truncate(alt + n);
        self.ende = n == 0;
        Ok(n > 0)
    }

    /// The next block, or `None` at the end (or where a crash cut the file).
    fn block(&mut self) -> Result<Option<Frame>> {
        loop {
            let ergebnis = match parser::frame::<()>(&self.info, true)(&self.puffer) {
                Ok((rest, frame)) => Ok((self.puffer.len() - rest.len(), frame)),
                Err(nom::Err::Incomplete(_)) => Err(true),
                Err(_) => Err(false),
            };
            match ergebnis {
                Ok((gelesen, frame)) => {
                    self.puffer.drain(..gelesen);
                    self.position += frame.block_size();
                    return Ok(Some(frame));
                }
                Err(true) => {
                    if self.puffer.len() >= MAX_PUFFER {
                        return Err(fehler("FLAC-Block überschreitet das Pufferlimit."));
                    }
                    if !self.nachladen()? {
                        return Ok(None);
                    }
                }
                Err(_) => return Ok(None),
            }
        }
    }

    /// Skips to `sekunde` without decoding (to the block it falls into).
    pub fn ab(&mut self, sekunde: u32) -> Result<()> {
        let ziel = sekunde as usize * RATE as usize;
        while self.position + BLOCK <= ziel {
            if self.block()?.is_none() {
                break;
            }
        }
        Ok(())
    }

    /// Up to `sekunden` of sound from where the reader stands, with its first sample counted
    /// from the start of the recording. `None` at the end.
    pub fn fenster(&mut self, sekunden: u32) -> Result<Option<(usize, Vec<f32>)>> {
        use flacenc::component::Decode;
        let start = self.position;
        let max = sekunden as usize * RATE as usize;
        let mut proben = Vec::with_capacity(max.min(1 << 22));
        while proben.len() < max {
            match self.block()? {
                Some(f) => proben.extend(
                    f.decode()
                        .into_iter()
                        .map(|p| p as f32 / f32::from(i16::MAX)),
                ),
                None => break,
            }
        }
        Ok((!proben.is_empty()).then_some((start, proben)))
    }
}

/// Recordings a crash left behind: IDs of `<id>.flac.teil` in `ordner`, oldest first.
pub fn angefangene(ordner: &Path) -> Result<Vec<Id>> {
    let eintraege = match std::fs::read_dir(ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(ordner)(e)),
    };
    let mut ids: Vec<Id> = eintraege
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(&format!(".{TEIL}"))?.parse().ok())
        .collect();
    ids.sort();
    Ok(ids)
}

/// Hands each whole block at the start of a file to `je`, one at a time so two hours do not sit
/// in memory, and gives the byte length they reach to. Stops at the first
/// block that does not parse with its checksum: from there on the file is what a crash cut off.
fn ganze_bloecke(
    mut quelle: impl std::io::Read,
    pfad: &Path,
    mut je: impl FnMut(&Frame),
) -> Result<u64> {
    let kopf_len = kopf(0)?.len();
    let info = stream_info(0)?;
    let mut puffer = Vec::new();
    let mut ende = false;
    let mut nachladen = |puffer: &mut Vec<u8>, ende: &mut bool| -> Result<()> {
        let alt = puffer.len();
        puffer.resize(alt + LESEN, 0);
        let n = quelle.read(&mut puffer[alt..]).map_err(io(pfad))?;
        puffer.truncate(alt + n);
        *ende = n == 0;
        Ok(())
    };
    while puffer.len() < kopf_len && !ende {
        nachladen(&mut puffer, &mut ende)?;
    }
    if puffer.len() < kopf_len {
        return Ok(kopf_len as u64);
    }
    puffer.drain(..kopf_len);
    let mut gut = kopf_len as u64;
    loop {
        let ergebnis = match parser::frame::<()>(&info, true)(&puffer) {
            Ok((rest, frame)) => Ok((puffer.len() - rest.len(), frame)),
            Err(nom::Err::Incomplete(_)) => Err(true),
            Err(_) => Err(false),
        };
        match ergebnis {
            Ok((gelesen, frame)) => {
                je(&frame);
                puffer.drain(..gelesen);
                gut += gelesen as u64;
            }
            // A valid 4096-sample mono frame is ~8 KB; cap buffer so corrupt input cannot grow it.
            Err(true) if !ende && puffer.len() < MAX_PUFFER => {
                nachladen(&mut puffer, &mut ende)?;
            }
            Err(_) => break,
        }
    }
    Ok(gut)
}

/// Finishes a recording a crash left behind: keeps every whole block, cuts what was half
/// written, and renames it like [`TonSchreiber::beende`]. Gives the path and the seconds kept.
pub fn retten(ordner: &Path, id: Id) -> Result<(PathBuf, u32)> {
    let pfad = teil_pfad(ordner, id);
    let mut datei = OpenOptions::new()
        .read(true)
        .write(true)
        .open(&pfad)
        .map_err(io(&pfad))?;
    let mut samples = 0;
    let gut = ganze_bloecke(&mut datei, &pfad, |f| samples += f.block_size())?;
    datei.set_len(gut).map_err(io(&pfad))?;
    abschliessen(&mut datei, &pfad, samples)?;
    drop(datei);
    let ziel = fertig_pfad(ordner, id);
    crate::atomic::rename(&pfad, &ziel)?;
    Ok((ziel, (samples / RATE as usize) as u32))
}

#[cfg(test)]
mod tests;
