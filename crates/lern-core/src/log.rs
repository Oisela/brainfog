//! Append-only event logs: one JSONL file per device and month.
//! Devices never write to the same file, so Git merges of logs cannot conflict,
//! and all derived state (FSRS, stages, progress) is recomputed from these events.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, FixedOffset, Local, SecondsFormat};
use serde_json::{Map, Value};

use crate::error::{io, Error, Result};

pub type Event = Map<String, Value>;

pub fn log_file(dir: &Path, device: &str, t: &DateTime<FixedOffset>) -> PathBuf {
    dir.join(format!("{device}-{}.jsonl", t.format("%Y-%m")))
}

/// Extracts the device name from a log file name (`<device>-<YYYY-MM>.jsonl`).
/// Returns `None` if the name does not match the scheme.
pub fn device_from_log_filename(name: &str) -> Option<&str> {
    let stem = name.strip_suffix(".jsonl")?;
    if stem.len() < 9 {
        return None;
    }
    // `get`, not `split_at`: a multi-byte name from sync or by hand must not panic.
    let (dev, date_part) = (stem.get(..stem.len() - 8)?, stem.get(stem.len() - 8..)?);
    let bytes = date_part.as_bytes();
    if bytes[0] == b'-'
        && bytes[1..5].iter().all(|b| b.is_ascii_digit())
        && bytes[5] == b'-'
        && bytes[6..8].iter().all(|b| b.is_ascii_digit())
        && !dev.is_empty()
    {
        Some(dev)
    } else {
        None
    }
}

/// Appends one event. `t` defaults to now and `geraet` is always set to `device`;
/// `art` is required. Keys are serialized sorted (serde_json's default map).
pub fn append(dir: &Path, device: &str, event: Event) -> Result<PathBuf> {
    Ok(append_many(dir, device, vec![event])?.remove(0))
}

/// [`append`] for many events at once, giving the file of each: all are checked and every log
/// file is opened first, then each is written with one call and one sync. So a block of the
/// tutor or the first scan of a folder lands whole or not at all (short of a failing disk), and
/// thousands of events cost one sync per file, not one each.
pub fn append_many(dir: &Path, device: &str, events: Vec<Event>) -> Result<Vec<PathBuf>> {
    let mut pfade = Vec::with_capacity(events.len());
    let mut je_datei: Vec<(PathBuf, String)> = Vec::new();
    for event in events {
        let (path, line) = zeile(dir, device, event)?;
        match je_datei.iter_mut().find(|(p, _)| *p == path) {
            Some((_, text)) => text.push_str(&line),
            None => je_datei.push((path.clone(), line)),
        }
        pfade.push(path);
    }
    let offen = je_datei
        .into_iter()
        .map(|(path, text)| oeffne(dir, &path, text).map(|f| (path, f)))
        .collect::<Result<Vec<_>>>()?;
    for (path, (mut file, text)) in offen {
        schreibe_ganz(&path, &mut file, text.as_bytes()).map_err(io(&path))?;
    }
    Ok(pfade)
}

/// Writes `bytes` and syncs; on any write or sync failure (e.g. full disk, ENOSPC) truncates the
/// file back to its length before the call so no torn half-line stays behind.
fn schreibe_ganz(path: &Path, file: &mut File, bytes: &[u8]) -> std::io::Result<()> {
    schreibe_oder_zurueck(path, file, bytes, |f| {
        // One write call per file keeps concurrent appends from interleaving mid-line.
        f.write_all(bytes)?;
        f.sync_data()
    })
}

fn schreibe_oder_zurueck(
    path: &Path,
    file: &mut File,
    erwartet: &[u8],
    schreibe: impl FnOnce(&mut File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let vorher = file.metadata()?.len();
    if let Err(e) = schreibe(file) {
        // Open without `append(true)` so Windows grants FILE_WRITE_DATA for `set_len`.
        // Truncate only when the trailing bytes match our own partial write, never a concurrent append.
        if let Ok(mut f) = OpenOptions::new().read(true).write(true).open(path) {
            if let Ok(len) = f.metadata().map(|m| m.len()) {
                let zuwachs = len.saturating_sub(vorher) as usize;
                if zuwachs > 0
                    && zuwachs <= erwartet.len()
                    && f.seek(SeekFrom::Start(vorher)).is_ok()
                {
                    let mut rest = vec![0u8; zuwachs];
                    if f.read_exact(&mut rest).is_ok() && rest == erwartet[..zuwachs] {
                        let _ = f.set_len(vorher);
                        let _ = f.sync_data();
                    }
                }
            }
        }
        return Err(e);
    }
    Ok(())
}

/// The log file and the line (with newline) of one event, see [`append`].
fn zeile(dir: &Path, device: &str, mut event: Event) -> Result<(PathBuf, String)> {
    #[cfg(test)]
    crate::vault::assert_log_folder(dir);
    if !event.get("art").is_some_and(Value::is_string) {
        return Err(Error::InvalidEvent("missing string field 'art'".into()));
    }
    let t = match event.get("t").and_then(Value::as_str) {
        Some(s) => DateTime::parse_from_rfc3339(s)
            .map_err(|e| Error::InvalidEvent(format!("invalid 't': {e}")))?,
        None => {
            let now = Local::now().fixed_offset();
            event.insert(
                "t".into(),
                now.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
            );
            now
        }
    };
    event.insert("geraet".into(), device.into());
    let mut line = serde_json::to_string(&event)?;
    line.push('\n');
    Ok((log_file(dir, device, &t), line))
}

fn oeffne(dir: &Path, path: &Path, mut text: String) -> Result<(File, String)> {
    std::fs::create_dir_all(dir).map_err(io(dir))?;
    // A crash can leave a last line without newline; start on a fresh line so
    // only that one torn event is lost, not this one too.
    if !ends_with_newline(path).map_err(io(path))? {
        text.insert(0, '\n');
    }
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(io(path))?;
    Ok((file, text))
}

/// True for missing and empty files as well.
fn ends_with_newline(path: &Path) -> std::io::Result<bool> {
    let mut file = match File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(true),
        Err(e) => return Err(e),
    };
    if file.metadata()?.len() == 0 {
        return Ok(true);
    }
    file.seek(SeekFrom::End(-1))?;
    let mut last = [0u8; 1];
    file.read_exact(&mut last)?;
    Ok(last[0] == b'\n')
}

#[derive(Debug, Default, Clone)]
pub struct LogRead {
    /// All valid events of all devices, ordered by time.
    pub events: Vec<Event>,
    /// Lines that could not be parsed (file, 1-based line number). Reported, not fatal.
    pub skipped: Vec<(PathBuf, usize)>,
}

pub fn read_all(dir: &Path) -> Result<LogRead> {
    read_shared(dir).map(|r| (*r).clone())
}

/// [`read_all`] without copying the events, for callers that only look at them: a year of
/// reviews takes longer to copy than to replay.
pub fn read_shared(dir: &Path) -> Result<Arc<LogRead>> {
    read_at(dir, std::time::SystemTime::now())
}

/// Clears all in-memory log caches (parsed files, raw byte buffers, and merged folders).
pub fn leere_puffer() {
    puffer::leeren();
}

/// `gelesen` is now; tests pass a later time to make the buffer trust what it holds.
fn read_at(dir: &Path, gelesen: std::time::SystemTime) -> Result<Arc<LogRead>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Arc::default()),
        Err(e) => {
            return Err(Error::Io {
                path: dir.to_path_buf(),
                source: e,
            })
        }
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        // Only real logs: a copy such as `pc-2026-11 (1).jsonl` would count every review twice.
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| device_from_log_filename(n).is_some())
        })
        .collect();
    files.sort();
    let stempel = files
        .into_iter()
        .map(|p| {
            let m = std::fs::metadata(&p).map_err(io(&p))?;
            Ok((puffer::stempel(&m), p))
        })
        .collect::<Result<Vec<_>>>()?;
    puffer::ordner(dir, stempel, gelesen)
}

// Events without a valid time sort last instead of being dropped. Cached key: parsing the time
// in every comparison cost more than reading the files.
fn zeitschluessel(e: &Event) -> (bool, Option<DateTime<FixedOffset>>) {
    let t = e
        .get("t")
        .and_then(Value::as_str)
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok());
    (t.is_none(), t)
}

fn sort_by_time(events: &mut [Event]) {
    events.sort_by_cached_key(zeitschluessel);
}

/// The events of one file and its unparsable lines (1-based).
#[derive(Debug, Default)]
struct Datei {
    events: Vec<Event>,
    skipped: Vec<usize>,
}

fn parse_file(path: &Path) -> Result<Datei> {
    Ok(parse_bytes(&std::fs::read(path).map_err(io(path))?))
}

fn parse_bytes(bytes: &[u8]) -> Datei {
    let mut out = Datei::default();
    parse_into(&mut out, bytes, 0);
    out
}

/// Parses `bytes` and appends what it finds to `out`. `davor` is the number of lines that came
/// before `bytes` in the file, so that skipped lines keep their number.
fn parse_into(out: &mut Datei, bytes: &[u8], davor: usize) {
    // Line by line in bytes: a crash can cut a line inside a multi-byte character, and
    // that one line must not cost the whole file (FORMAT.md rule 6).
    for (i, line) in bytes.split(|b| *b == b'\n').enumerate() {
        let nr = davor + i + 1;
        let Ok(line) = std::str::from_utf8(line) else {
            out.skipped.push(nr);
            continue;
        };
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<Value>(line) {
            Ok(Value::Object(event)) => out.events.push(event),
            _ => out.skipped.push(nr),
        }
    }
}

/// Parsed log files in memory, so that a year of logs is not parsed again on every read (one
/// opening of "Wiederholen" reads `reviews/` four times). Only the lines of the files are kept,
/// in this process; everything derived is still computed from them on every read (FORMAT.md,
/// rule 7). Old months never change, so in practice only the current file is read again.
///
/// A file counts as unchanged if its stamp is: length and modification time, on Unix also inode
/// and change time. A sync that replaces a file atomically gets a new inode, and any write sets
/// the change time, which no tool can set back. Clocks are coarse (FAT 2 s), so as in
/// `objekte::lesepuffer` a stamp younger than [`UNSICHER`] proves nothing: such a file (the
/// current month right after an event) is read again every time and its bytes compared with
/// what was parsed. A folder is kept merged as long as each of its files is.
///
/// A log only grows at its end (PA4): the buffer keeps the bytes it parsed, and when the file
/// now starts with exactly those bytes, only the new ones are parsed. If the new events also
/// sort after everything already merged, they are appended to the merged folder instead of
/// merging and sorting it all again. Both are only shortcuts to the same result as a full read.
mod puffer {
    use std::collections::{HashMap, VecDeque};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
    use std::time::{Duration, SystemTime};

    use super::{
        parse_bytes, parse_file, parse_into, sort_by_time, zeitschluessel, Datei, LogRead,
    };
    use crate::error::{io, Result};

    /// Longer than the coarsest file system clock in use, see above.
    const UNSICHER: Duration = Duration::from_secs(3);
    /// Devices times months times log folders stay far below; old entries are only memory.
    const MAX_EINTRAEGE: usize = 10_000;
    /// Only files modified within this window keep raw bytes in RAM for incremental parsing;
    /// older monthly logs are immutable in practice.
    pub(super) const AKTIVES_FENSTER: Duration = Duration::from_secs(35 * 24 * 60 * 60);
    /// Global RAM cap across all cached raw byte buffers (`Eintrag::roh`).
    pub(super) const MAX_ROH_GESAMT: usize = 16 << 20;

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(super) struct Stempel {
        laenge: u64,
        geaendert: SystemTime,
        /// The later of modification and (Unix) change time, for the check against coarse clocks.
        zuletzt: SystemTime,
        #[cfg(unix)]
        inode: (u64, u64),
    }

    pub(super) fn stempel(m: &std::fs::Metadata) -> Option<Stempel> {
        let geaendert = m.modified().ok()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let secs = u64::try_from(m.ctime()).ok()?;
            let ctime =
                SystemTime::UNIX_EPOCH + Duration::new(secs, u32::try_from(m.ctime_nsec()).ok()?);
            Some(Stempel {
                laenge: m.len(),
                geaendert,
                zuletzt: geaendert.max(ctime),
                inode: (m.dev(), m.ino()),
            })
        }
        #[cfg(not(unix))]
        Some(Stempel {
            laenge: m.len(),
            geaendert,
            zuletzt: geaendert,
        })
    }

    pub(super) struct Eintrag {
        pub(super) stempel: Stempel,
        pub(super) datei: Arc<Datei>,
        /// The bytes behind `datei`: to compare while the stamp is too young to prove anything,
        /// and to see that a file only grew.
        pub(super) roh: Option<Vec<u8>>,
        /// The stamp is too young to prove anything.
        pub(super) jung: bool,
        /// Changes whenever `datei` does; the merged folder remembers which one it was built from.
        pub(super) gen: u64,
        /// Ticket assigned when `roh` was stored; oldest `roh` buffers are evicted first.
        pub(super) roh_alter: u64,
    }

    #[derive(Default)]
    pub(super) struct DateiPuffer {
        eintraege: HashMap<PathBuf, Eintrag>,
        roh_reihenfolge: VecDeque<(u64, PathBuf)>,
        roh_bytes: usize,
        naechstes_alter: u64,
    }

    impl DateiPuffer {
        pub(super) fn get(&self, path: &Path) -> Option<&Eintrag> {
            self.eintraege.get(path)
        }

        pub(super) fn remove(&mut self, path: &Path) -> Option<Eintrag> {
            let alt = self.eintraege.remove(path)?;
            if let Some(r) = &alt.roh {
                self.roh_bytes -= r.len();
            }
            Some(alt)
        }

        pub(super) fn clear(&mut self) {
            self.eintraege.clear();
            self.roh_reihenfolge.clear();
            self.roh_bytes = 0;
        }

        pub(super) fn einfuegen(
            &mut self,
            path: PathBuf,
            mut eintrag: Eintrag,
            max_roh_gesamt: usize,
        ) {
            if let Some(alt) = self.eintraege.remove(&path) {
                if let Some(r) = &alt.roh {
                    self.roh_bytes -= r.len();
                }
            }
            if self.eintraege.len() >= MAX_EINTRAEGE {
                self.clear();
            }
            if let Some(len) = eintrag.roh.as_ref().map(Vec::len) {
                if len > max_roh_gesamt {
                    eintrag.roh = None;
                } else {
                    while self.roh_bytes.saturating_add(len) > max_roh_gesamt {
                        let Some((alter, pfad)) = self.roh_reihenfolge.pop_front() else {
                            break;
                        };
                        if let Some(e) = self.eintraege.get_mut(&pfad) {
                            if e.roh_alter == alter {
                                if let Some(alt_roh) = e.roh.take() {
                                    self.roh_bytes -= alt_roh.len();
                                }
                            }
                        }
                    }
                    self.naechstes_alter = self.naechstes_alter.wrapping_add(1);
                    let alter = self.naechstes_alter;
                    eintrag.roh_alter = alter;
                    self.roh_bytes += len;
                    self.roh_reihenfolge.push_back((alter, path.clone()));
                    if self.roh_reihenfolge.len() > MAX_EINTRAEGE * 2 {
                        self.roh_reihenfolge.retain(|(a, p)| {
                            self.eintraege
                                .get(p)
                                .is_some_and(|e| e.roh.is_some() && e.roh_alter == *a)
                        });
                    }
                }
            }
            self.eintraege.insert(path, eintrag);
        }

        #[cfg(test)]
        pub(super) fn len(&self) -> usize {
            self.eintraege.len()
        }

        #[cfg(test)]
        pub(super) fn roh_bytes(&self) -> usize {
            self.roh_bytes
        }

        #[cfg(test)]
        pub(super) fn exakte_roh_summe(&self) -> usize {
            self.eintraege
                .values()
                .filter_map(|e| e.roh.as_ref().map(Vec::len))
                .sum()
        }
    }

    /// A parsed file with the number of its state.
    pub(super) struct Gelesen {
        pub datei: Arc<Datei>,
        gen: u64,
        /// Set if this read only added events to the state `.0`, which had `.1` events.
        wuchs: Option<(u64, usize)>,
    }

    struct Ordner {
        dateien: Vec<(PathBuf, u64)>,
        read: Arc<LogRead>,
    }

    fn neue_gen() -> u64 {
        static NAECHSTE: AtomicU64 = AtomicU64::new(1);
        NAECHSTE.fetch_add(1, Ordering::Relaxed)
    }

    fn lock<T>(m: &'static OnceLock<Mutex<T>>) -> MutexGuard<'static, T>
    where
        T: Default,
    {
        m.get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    static DATEIEN: OnceLock<Mutex<DateiPuffer>> = OnceLock::new();
    static ORDNER: OnceLock<Mutex<HashMap<PathBuf, Ordner>>> = OnceLock::new();

    pub(super) fn leeren() {
        lock(&DATEIEN).clear();
        lock(&ORDNER).clear();
    }

    #[cfg(test)]
    pub(super) fn datei_roh_len(path: &Path) -> Option<usize> {
        lock(&DATEIEN)
            .get(path)
            .map(|e| e.roh.as_ref().map_or(0, Vec::len))
    }

    #[cfg(test)]
    pub(super) fn gesamt_roh_bytes() -> (usize, usize) {
        let p = lock(&DATEIEN);
        (p.roh_bytes(), p.exakte_roh_summe())
    }

    #[cfg(test)]
    pub(super) fn hat_datei(path: &Path) -> bool {
        lock(&DATEIEN).get(path).is_some()
    }

    #[cfg(test)]
    pub(super) fn hat_ordner(dir: &Path) -> bool {
        lock(&ORDNER).contains_key(dir)
    }

    /// All files of a folder merged in time order. Kept while every file is the one it was.
    pub(super) fn ordner(
        dir: &Path,
        stempel: Vec<(Option<Stempel>, PathBuf)>,
        gelesen: SystemTime,
    ) -> Result<Arc<LogRead>> {
        let dateien = stempel
            .into_iter()
            .map(|(s, p)| lies_gen(&p, s, gelesen).map(|d| (p, d)))
            .collect::<Result<Vec<_>>>()?;
        let gens: Vec<(PathBuf, u64)> = dateien.iter().map(|(p, d)| (p.clone(), d.gen)).collect();
        // Taken out while it is worked on: it is then the only holder of its events, which can
        // be appended to without copying them.
        let alt = lock(&ORDNER).remove(dir);
        let mut bisher = None;
        if let Some(o) = alt {
            if o.dateien == gens {
                let read = Arc::clone(&o.read);
                lock(&ORDNER).insert(dir.to_path_buf(), o);
                return Ok(read);
            }
            bisher = Some(o);
        }
        let skipped = || {
            dateien
                .iter()
                .flat_map(|(p, d)| d.datei.skipped.iter().map(move |&n| (p.clone(), n)))
                .collect::<Vec<_>>()
        };
        let mut read = None;
        if let Some(o) = bisher {
            if let Some(neu) = angehaengt(&o, &dateien) {
                // Only if nobody else still holds the merged events: a copy would cost as much
                // as merging again.
                if let Ok(mut lr) = Arc::try_unwrap(o.read) {
                    lr.events.extend(neu);
                    lr.skipped = skipped();
                    read = Some(lr);
                }
            }
        }
        let out = read.unwrap_or_else(|| {
            let mut out = LogRead::default();
            for (_, datei) in &dateien {
                out.events.extend(datei.datei.events.iter().cloned());
            }
            sort_by_time(&mut out.events);
            out.skipped = skipped();
            out
        });
        let read = Arc::new(out);
        let mut p = lock(&ORDNER);
        if p.len() >= MAX_EINTRAEGE {
            p.clear();
        }
        p.insert(
            dir.to_path_buf(),
            Ordner {
                dateien: gens,
                read: Arc::clone(&read),
            },
        );
        Ok(read)
    }

    /// The events that came since `o` was merged, if that is all that changed and each of them
    /// sorts strictly after everything merged (an equal time could belong before an event of a
    /// file that comes later in the folder). In the order a full merge would give them.
    fn angehaengt(o: &Ordner, jetzt: &[(PathBuf, Gelesen)]) -> Option<Vec<super::Event>> {
        if o.dateien.len() != jetzt.len() {
            return None;
        }
        let mut neu = Vec::new();
        for ((p0, g0), (p1, d)) in o.dateien.iter().zip(jetzt) {
            if p0 != p1 {
                return None;
            }
            if *g0 == d.gen {
                continue;
            }
            let (von, n) = d.wuchs?;
            if von != *g0 {
                return None;
            }
            neu.extend(d.datei.events[n..].iter().cloned());
        }
        sort_by_time(&mut neu);
        let letzte = o.read.events.last().map(zeitschluessel);
        match (letzte, neu.first()) {
            (Some(l), Some(e)) if zeitschluessel(e) <= l => None,
            _ => Some(neu),
        }
    }

    /// The parsed file, the same `Arc` as long as the file is unchanged. `gelesen` is the time
    /// of the read, taken before the stamp: a change in between leaves a stamp that the next
    /// look no longer shows. No stamp (unknown time) means no buffer.
    pub(super) fn lies_gen(
        path: &Path,
        stempel: Option<Stempel>,
        gelesen: SystemTime,
    ) -> Result<Gelesen> {
        let Some(s) = stempel else {
            return Ok(Gelesen {
                datei: Arc::new(parse_file(path)?),
                gen: neue_gen(),
                wuchs: None,
            });
        };
        if let Some(e) = lock(&DATEIEN).get(path) {
            if !e.jung && e.stempel == s {
                return Ok(Gelesen {
                    datei: Arc::clone(&e.datei),
                    gen: e.gen,
                    wuchs: None,
                });
            }
        }
        let bytes = std::fs::read(path).map_err(io(path))?;
        let alt = lock(&DATEIEN).remove(path);
        let sicher = s.zuletzt + UNSICHER <= gelesen;
        let aktiv = !gelesen
            .duration_since(s.geaendert)
            .is_ok_and(|alter| alter > AKTIVES_FENSTER);
        let mut wuchs = None;
        let (datei, gen) = match alt {
            Some(e) if e.roh.as_ref() == Some(&bytes) => (e.datei, e.gen),
            Some(Eintrag {
                datei,
                roh: Some(r),
                gen: von,
                ..
            }) if r.ends_with(b"\n") && bytes.len() > r.len() && bytes.starts_with(&r) => {
                let n = datei.events.len();
                let neue = neue_gen();
                // Only the new bytes, if this is the one holder of the old state.
                match Arc::try_unwrap(datei) {
                    Ok(mut d) => {
                        let zeilen = r.iter().filter(|b| **b == b'\n').count();
                        parse_into(&mut d, &bytes[r.len()..], zeilen);
                        wuchs = Some((von, n));
                        (Arc::new(d), neue)
                    }
                    Err(_) => (Arc::new(parse_bytes(&bytes)), neue),
                }
            }
            _ => (Arc::new(parse_bytes(&bytes)), neue_gen()),
        };
        let eintrag = Eintrag {
            stempel: s,
            datei: Arc::clone(&datei),
            jung: !sicher,
            roh: ((!sicher || aktiv) && bytes.len() <= MAX_ROH_GESAMT).then_some(bytes),
            gen,
            roh_alter: 0,
        };
        lock(&DATEIEN).einfuegen(path.to_path_buf(), eintrag, MAX_ROH_GESAMT);
        Ok(Gelesen { datei, gen, wuchs })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn event(v: Value) -> Event {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn appends_per_device_and_month_with_sorted_keys() {
        let dir = tempfile::tempdir().unwrap();
        let ev = event(json!({"art": "review", "t": "2026-11-14T10:00:00+01:00", "note": 3}));
        let path = append(dir.path(), "pc", ev).unwrap();
        assert!(path.ends_with("pc-2026-11.jsonl"));
        let text = std::fs::read_to_string(&path).unwrap();
        assert_eq!(
            text,
            "{\"art\":\"review\",\"geraet\":\"pc\",\"note\":3,\"t\":\"2026-11-14T10:00:00+01:00\"}\n"
        );
    }

    #[test]
    fn append_many_checks_all_first_and_splits_by_month() {
        let dir = tempfile::tempdir().unwrap();
        let ok = event(json!({"art": "a", "t": "2026-10-31T23:00:00+01:00"}));
        let kaputt = event(json!({"t": "2026-11-01T10:00:00+01:00"}));
        assert!(append_many(dir.path(), "pc", vec![ok.clone(), kaputt]).is_err());
        assert!(read_all(dir.path()).unwrap().events.is_empty());

        let nov = |art: &str| event(json!({"art": art, "t": "2026-11-01T10:00:00+01:00"}));
        append_many(dir.path(), "pc", vec![ok, nov("b"), nov("c")]).unwrap();
        let text = std::fs::read_to_string(dir.path().join("pc-2026-11.jsonl")).unwrap();
        assert_eq!(text.lines().count(), 2);
        assert!(dir.path().join("pc-2026-10.jsonl").is_file());
        assert_eq!(read_all(dir.path()).unwrap().events.len(), 3);
    }

    #[test]
    fn merges_devices_in_time_order() {
        let dir = tempfile::tempdir().unwrap();
        append(
            dir.path(),
            "laptop",
            event(json!({"art": "a", "t": "2026-11-14T12:00:00+01:00"})),
        )
        .unwrap();
        append(
            dir.path(),
            "pc",
            event(json!({"art": "b", "t": "2026-11-14T09:00:00+01:00"})),
        )
        .unwrap();
        let read = read_all(dir.path()).unwrap();
        let arts: Vec<_> = read
            .events
            .iter()
            .map(|e| e["art"].as_str().unwrap())
            .collect();
        assert_eq!(arts, ["b", "a"]);
    }

    #[test]
    fn a_copy_of_a_log_file_is_not_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = append(
            dir.path(),
            "pc",
            event(json!({"art": "review", "t": "2026-11-14T09:00:00+01:00"})),
        )
        .unwrap();
        // What a cloud folder or a file manager leaves behind: every review would count twice.
        std::fs::copy(&path, dir.path().join("pc-2026-11 (1).jsonl")).unwrap();
        std::fs::copy(&path, dir.path().join("pc-2026-11 - Kopie.jsonl")).unwrap();
        assert_eq!(read_all(dir.path()).unwrap().events.len(), 1);
    }

    #[test]
    fn failed_write_truncates_half_line_back_to_previous_length() {
        let dir = tempfile::tempdir().unwrap();
        let path = append(
            dir.path(),
            "pc",
            event(json!({"art": "a", "t": "2026-11-14T09:00:00+01:00"})),
        )
        .unwrap();
        let vorher = std::fs::read_to_string(&path).unwrap();
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        let halb = b"{\"art\":\"wb_block\",\"block\":";
        let ganz = b"{\"art\":\"wb_block\",\"block\":\"01M7D4K2Q0V6C1W9T3H5N8R2XA\"}\n";
        let err = schreibe_oder_zurueck(&path, &mut f, ganz, |f| {
            // Simulate ENOSPC mid-line: partial bytes land, then the disk is full.
            f.write_all(halb)?;
            Err(std::io::Error::new(std::io::ErrorKind::StorageFull, "full"))
        })
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::StorageFull);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), vorher);
        let read = read_all(dir.path()).unwrap();
        assert_eq!(read.events.len(), 1);
        assert!(read.skipped.is_empty());

        // If another process appended different bytes in between (even shorter than our buffer),
        // do not truncate them away.
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        let fremd = "{\"art\":\"b\",\"t\":\"2026-11-14T09:01:00+01:00\"}\n";
        let lang = vec![b'x'; fremd.len() + 64];
        let err = schreibe_oder_zurueck(&path, &mut f, &lang, |f| {
            f.write_all(fremd.as_bytes())?;
            Err(std::io::Error::new(std::io::ErrorKind::StorageFull, "full"))
        })
        .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::StorageFull);
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            format!("{vorher}{fremd}")
        );
        assert_eq!(read_all(dir.path()).unwrap().events.len(), 2);
    }

    #[test]
    fn survives_a_torn_last_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = append(
            dir.path(),
            "pc",
            event(json!({"art": "a", "t": "2026-11-14T09:00:00+01:00"})),
        )
        .unwrap();
        // Simulate a crash in the middle of writing the next event.
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(b"{\"art\":\"kap").unwrap();
        drop(f);
        append(
            dir.path(),
            "pc",
            event(json!({"art": "c", "t": "2026-11-14T10:00:00+01:00"})),
        )
        .unwrap();

        let read = read_all(dir.path()).unwrap();
        assert_eq!(read.events.len(), 2);
        assert_eq!(read.skipped, vec![(path, 2)]);
    }

    #[test]
    fn survives_a_line_torn_inside_a_multibyte_character() {
        let dir = tempfile::tempdir().unwrap();
        let path = append(
            dir.path(),
            "pc",
            event(json!({"art": "a", "t": "2026-11-14T09:00:00+01:00"})),
        )
        .unwrap();
        // The first byte of an `ä`, cut off by a crash.
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(b"{\"art\":\"denkfeld\",\"text\":\"\xc3")
            .unwrap();
        drop(f);
        append(
            dir.path(),
            "pc",
            event(json!({"art": "ä", "t": "2026-11-14T10:00:00+01:00"})),
        )
        .unwrap();

        let read = read_all(dir.path()).unwrap();
        assert_eq!(read.events.len(), 2);
        assert_eq!(read.events[1]["art"], "ä");
        assert_eq!(read.skipped, vec![(path, 2)]);
    }

    /// What `read_all` gives without any buffer: every file parsed again.
    fn ohne_puffer(dir: &Path) -> (Vec<Event>, Vec<(PathBuf, usize)>) {
        let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
            .collect();
        files.sort();
        let (mut events, mut skipped) = (Vec::new(), Vec::new());
        for p in files {
            let d = parse_file(&p).unwrap();
            events.extend(d.events);
            skipped.extend(d.skipped.into_iter().map(|n| (p.clone(), n)));
        }
        sort_by_time(&mut events);
        (events, skipped)
    }

    fn gleich_wie_ohne_puffer(dir: &Path) {
        let read = read_all(dir).unwrap();
        assert_eq!((read.events, read.skipped), ohne_puffer(dir));
    }

    /// A read long after every change, so the buffer trusts what it holds.
    fn vertraut(path: &Path) -> std::sync::Arc<Datei> {
        let spaeter = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        let s = puffer::stempel(&std::fs::metadata(path).unwrap());
        puffer::lies_gen(path, s, spaeter).unwrap().datei
    }

    fn arts(d: &Datei) -> Vec<&str> {
        d.events
            .iter()
            .map(|e| e["art"].as_str().unwrap())
            .collect()
    }

    /// Serializes tests that clear or saturate the global caches against tests that assert
    /// `Arc::ptr_eq` or incremental-read timing on those caches.
    static PUFFER_TEST_LOCK: std::sync::RwLock<()> = std::sync::RwLock::new(());

    #[test]
    fn buffer_keeps_an_unchanged_file_and_sees_growth_and_truncation() {
        let _g = PUFFER_TEST_LOCK.read().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("pc-2026-11.jsonl");
        std::fs::write(&p, "{\"art\":\"a\"}\n").unwrap();
        let erst = vertraut(&p);
        assert!(std::sync::Arc::ptr_eq(&erst, &vertraut(&p)));

        let mut f = OpenOptions::new().append(true).open(&p).unwrap();
        f.write_all(b"{\"art\":\"b\"}\n").unwrap();
        drop(f);
        assert_eq!(arts(&vertraut(&p)), ["a", "b"]);

        std::fs::write(&p, "{\"art\":\"c\"}\n").unwrap();
        assert_eq!(arts(&vertraut(&p)), ["c"]);
        std::fs::write(&p, "").unwrap();
        assert!(vertraut(&p).events.is_empty());
    }

    #[test]
    fn buffered_folder_sees_new_grown_and_gone_files() {
        let _g = PUFFER_TEST_LOCK.read().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let spaeter = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        let gleich = || {
            let r = read_at(d, spaeter).unwrap();
            assert_eq!((r.events.clone(), r.skipped.clone()), ohne_puffer(d));
            r
        };
        let ev = |art: &str, t: &str| event(json!({"art": art, "t": t}));
        append(d, "pc", ev("a", "2026-10-14T09:00:00+01:00")).unwrap();
        let erst = gleich();
        assert!(std::sync::Arc::ptr_eq(&erst, &gleich()));
        append(d, "pc", ev("b", "2026-11-14T09:00:00+01:00")).unwrap();
        gleich();
        append(d, "pc", ev("c", "2026-11-14T10:00:00+01:00")).unwrap();
        gleich();
        append(d, "laptop", ev("d", "2026-11-14T08:00:00+01:00")).unwrap();
        assert_eq!(gleich().events[1]["art"], "d");
        std::fs::remove_file(d.join("pc-2026-10.jsonl")).unwrap();
        assert_eq!(gleich().events.len(), 3);
    }

    // Windows has no inode or change time in the stamp: a same-length copy with the old
    // modification time stays unseen there, as in `objekte::lesepuffer`.
    #[cfg(unix)]
    #[test]
    fn buffer_sees_a_replaced_file_of_same_length_and_time() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("pc-2026-11.jsonl");
        std::fs::write(&p, "{\"art\":\"a\"}\n").unwrap();
        let alt = std::fs::metadata(&p).unwrap().modified().unwrap();
        assert_eq!(arts(&vertraut(&p)), ["a"]);
        // As a sync does it: a new file renamed over the old one, the time carried over.
        let tmp = dir.path().join("neu.tmp");
        std::fs::write(&tmp, "{\"art\":\"b\"}\n").unwrap();
        File::options()
            .write(true)
            .open(&tmp)
            .unwrap()
            .set_modified(alt)
            .unwrap();
        std::fs::rename(&tmp, &p).unwrap();
        assert_eq!(arts(&vertraut(&p)), ["b"]);
    }

    #[test]
    fn read_all_never_gives_an_old_state() {
        let _g = PUFFER_TEST_LOCK.read().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let p = d.join("pc-2026-11.jsonl");
        let ev = |art: &str, t: &str| event(json!({"art": art, "t": t}));
        append(d, "pc", ev("a", "2026-11-14T09:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        // Just written, so only its bytes prove it unchanged; the merged folder is still kept.
        let erst = read_shared(d).unwrap();
        assert!(Arc::ptr_eq(&erst, &read_shared(d).unwrap()));
        append(d, "pc", ev("b", "2026-11-14T11:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        // A file from another device arrives by sync.
        append(d, "laptop", ev("c", "2026-11-14T10:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        // Rewritten in place, same length, the old modification time set back.
        let alt = std::fs::metadata(&p).unwrap().modified().unwrap();
        let text = std::fs::read_to_string(&p)
            .unwrap()
            .replace("\"a\"", "\"x\"");
        std::fs::write(&p, text).unwrap();
        File::options()
            .write(true)
            .open(&p)
            .unwrap()
            .set_modified(alt)
            .unwrap();
        gleich_wie_ohne_puffer(d);
        assert_eq!(read_all(d).unwrap().events[0]["art"], "x");
        // Atomically replaced and shortened, then a torn line.
        crate::atomic::write_atomic(&p, b"{\"art\":\"y\"}\n{\"art\":\"kap").unwrap();
        gleich_wie_ohne_puffer(d);
        assert_eq!(read_all(d).unwrap().skipped, vec![(p.clone(), 2)]);
        std::fs::remove_file(&p).unwrap();
        gleich_wie_ohne_puffer(d);
    }

    /// PA4: a file that only grew is parsed from its new bytes and merged by appending; every
    /// step must give what a full read gives, also with equal and earlier times, a bad line in
    /// the new part and a torn last line that is completed later.
    #[test]
    fn growth_gives_what_a_full_read_gives() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let ev = |art: &str, t: &str| event(json!({"art": art, "t": t}));
        let pc = d.join("pc-2026-11.jsonl");
        let anhaengen = |text: &str| {
            let mut f = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&pc)
                .unwrap();
            f.write_all(text.as_bytes()).unwrap();
        };
        append(d, "pc", ev("a", "2026-11-14T09:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        append(d, "pc", ev("b", "2026-11-14T10:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        // Later, equal and earlier than what is merged, from the same and from another device.
        append(d, "pc", ev("c", "2026-11-14T10:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        append(d, "laptop", ev("d", "2026-11-14T10:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        append(d, "pc", ev("e", "2026-11-14T08:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        // A bad line in the new part keeps its number.
        anhaengen("kaputt\n");
        append(d, "pc", ev("f", "2026-11-14T12:00:00+01:00")).unwrap();
        gleich_wie_ohne_puffer(d);
        assert_eq!(read_all(d).unwrap().skipped, vec![(pc.clone(), 5)]);
        // A torn last line, then its completion.
        anhaengen("{\"art\":\"g\",\"t\":\"2026-11-14T13:00:00+01:00\"");
        gleich_wie_ohne_puffer(d);
        anhaengen("}\n{\"art\":\"h\",\"t\":\"2026-11-14T14:00:00+01:00\"}\n");
        gleich_wie_ohne_puffer(d);
        assert_eq!(read_all(d).unwrap().events.last().unwrap()["art"], "h");
    }

    /// PA4: a read after one appended event, on a log of 20 000 events, against reading every
    /// file again (`ohne_puffer`) in the same run: at least three times faster, so a machine's
    /// speed does not matter and reading everything again after each append turns this red.
    /// Release is also held to 10 ms.
    #[test]
    fn read_after_append_is_fast() {
        let _g = PUFFER_TEST_LOCK.read().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let evs: Vec<Event> = (0..20_000_usize)
            .map(|i| {
                event(json!({"art": "review", "karte": format!("K{i}"), "note": 3,
                    "t": format!("2026-11-{:02}T{:02}:{:02}:{:02}+01:00",
                        1 + i / 3000 % 28, i / 120 % 24, i / 2 % 60, i % 60)}))
            })
            .collect();
        append_many(d, "pc", evs).unwrap();
        drop(read_shared(d).unwrap());
        let mut summe = std::time::Duration::ZERO;
        let mut neu = std::time::Duration::ZERO;
        for i in 0..20 {
            append(
                d,
                "pc",
                event(json!({"art": "review", "t": format!("2026-12-01T10:00:{i:02}+01:00")})),
            )
            .unwrap();
            let t = std::time::Instant::now();
            drop(read_shared(d).unwrap());
            summe += t.elapsed();
            let t = std::time::Instant::now();
            drop(ohne_puffer(d));
            neu += t.elapsed();
        }
        let (je, voll) = (summe / 20, neu / 20);
        eprintln!("PA4 nach Anhängen: {je:?}, alles neu lesen: {voll:?}");
        assert!(
            je * 3 < voll,
            "{je:?} is not far below reading all again {voll:?}"
        );
        if !cfg!(debug_assertions) {
            assert!(je < std::time::Duration::from_millis(10), "{je:?}");
        }
    }

    #[test]
    fn raw_byte_budget_evicts_oldest_and_keeps_parsed_entries() {
        let dir = tempfile::tempdir().unwrap();
        let muster = dir.path().join("muster.jsonl");
        std::fs::write(&muster, "{\"art\":\"a\"}\n").unwrap();
        let stempel = puffer::stempel(&std::fs::metadata(&muster).unwrap()).unwrap();

        let mut cache = puffer::DateiPuffer::default();
        let one_mib = 1 << 20;
        let mut dateien = Vec::new();
        for i in 0..20_usize {
            let p = PathBuf::from(format!("pc-2026-{i:02}.jsonl"));
            let d = Arc::new(Datei::default());
            dateien.push((p.clone(), Arc::clone(&d)));
            cache.einfuegen(
                p,
                puffer::Eintrag {
                    stempel,
                    datei: d,
                    roh: Some(vec![b'x'; one_mib]),
                    jung: false,
                    gen: i as u64 + 1,
                    roh_alter: 0,
                },
                puffer::MAX_ROH_GESAMT,
            );
            assert!(cache.roh_bytes() <= puffer::MAX_ROH_GESAMT);
            assert_eq!(cache.roh_bytes(), cache.exakte_roh_summe());
        }
        assert_eq!(cache.len(), 20);
        assert_eq!(cache.roh_bytes(), puffer::MAX_ROH_GESAMT);
        // Oldest 4 raw buffers were evicted, but `(stempel, datei)` stayed cached.
        for (p, d) in &dateien[..4] {
            let e = cache.get(p).unwrap();
            assert!(e.roh.is_none());
            assert_eq!(e.stempel, stempel);
            assert!(Arc::ptr_eq(&e.datei, d));
        }
        for (p, _) in &dateien[4..] {
            assert_eq!(
                cache.get(p).unwrap().roh.as_ref().map(Vec::len),
                Some(one_mib)
            );
        }

        // An oversized single entry (> 16 MiB) is stored with `roh = None` without evicting others.
        let gross = PathBuf::from("gross.jsonl");
        let gross_d = Arc::new(Datei::default());
        cache.einfuegen(
            gross.clone(),
            puffer::Eintrag {
                stempel,
                datei: Arc::clone(&gross_d),
                roh: Some(vec![b'z'; puffer::MAX_ROH_GESAMT + 1]),
                jung: false,
                gen: 99,
                roh_alter: 0,
            },
            puffer::MAX_ROH_GESAMT,
        );
        assert!(cache.get(&gross).unwrap().roh.is_none());
        assert!(Arc::ptr_eq(&cache.get(&gross).unwrap().datei, &gross_d));
        assert_eq!(cache.roh_bytes(), puffer::MAX_ROH_GESAMT);
        assert_eq!(cache.roh_bytes(), cache.exakte_roh_summe());

        // Updating and removing entries keeps the byte counter exact.
        cache.einfuegen(
            dateien[4].0.clone(),
            puffer::Eintrag {
                stempel,
                datei: Arc::clone(&dateien[4].1),
                roh: Some(vec![b'y'; 512]),
                jung: false,
                gen: 100,
                roh_alter: 0,
            },
            puffer::MAX_ROH_GESAMT,
        );
        assert_eq!(cache.roh_bytes(), 15 * one_mib + 512);
        assert_eq!(cache.roh_bytes(), cache.exakte_roh_summe());
        assert!(cache.remove(&dateien[5].0).is_some());
        assert_eq!(cache.roh_bytes(), 14 * one_mib + 512);
        assert_eq!(cache.roh_bytes(), cache.exakte_roh_summe());

        cache.clear();
        assert_eq!(cache.len(), 0);
        assert_eq!(cache.roh_bytes(), 0);
    }

    #[test]
    fn raw_byte_budget_caps_global_cache_at_16_mib() {
        let _g = PUFFER_TEST_LOCK.write().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let pad = "a".repeat((1 << 20) - 32);
        let zeile = format!("{{\"art\":\"review\",\"p\":\"{pad}\"}}\n");
        let spaeter = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);

        let mut pfade = Vec::new();
        let mut erste_datei = None;
        for i in 0..18_usize {
            let p = dir.path().join(format!("pc-2026-{i:02}.jsonl"));
            std::fs::write(&p, &zeile).unwrap();
            let s = puffer::stempel(&std::fs::metadata(&p).unwrap());
            let gelesen = puffer::lies_gen(&p, s, spaeter).unwrap();
            if i == 0 {
                erste_datei = Some(gelesen.datei);
            }
            pfade.push(p);
            let (gezaehlt, exakt) = puffer::gesamt_roh_bytes();
            assert_eq!(gezaehlt, exakt);
            assert!(gezaehlt <= puffer::MAX_ROH_GESAMT);
        }

        // Oldest raw buffer was dropped, yet the parsed entry stays cached and is reused.
        assert_eq!(puffer::datei_roh_len(&pfade[0]), Some(0));
        let s0 = puffer::stempel(&std::fs::metadata(&pfade[0]).unwrap());
        let erneut = puffer::lies_gen(&pfade[0], s0, spaeter).unwrap().datei;
        assert!(Arc::ptr_eq(&erste_datei.unwrap(), &erneut));
        // Newest active file kept its raw bytes.
        assert_eq!(
            puffer::datei_roh_len(pfade.last().unwrap()),
            Some(zeile.len())
        );
    }

    #[test]
    fn historical_files_keep_no_raw_bytes() {
        let _g = PUFFER_TEST_LOCK.read().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let alt = dir.path().join("pc-2025-01.jsonl");
        let aktiv = dir.path().join("pc-2026-11.jsonl");
        let inhalt = "{\"art\":\"review\",\"t\":\"2025-01-10T10:00:00+01:00\"}\n";
        std::fs::write(&alt, inhalt).unwrap();
        std::fs::write(&aktiv, inhalt).unwrap();

        let s_alt = puffer::stempel(&std::fs::metadata(&alt).unwrap()).unwrap();
        let mtime_alt = std::fs::metadata(&alt).unwrap().modified().unwrap();
        let nach_36_tagen =
            mtime_alt + puffer::AKTIVES_FENSTER + std::time::Duration::from_secs(86_400);

        let erst = puffer::lies_gen(&alt, Some(s_alt), nach_36_tagen)
            .unwrap()
            .datei;
        assert_eq!(puffer::datei_roh_len(&alt), Some(0));
        // Parsed entry is still cached and reused on the next read.
        let zweit = puffer::lies_gen(&alt, Some(s_alt), nach_36_tagen)
            .unwrap()
            .datei;
        assert!(Arc::ptr_eq(&erst, &zweit));

        // Countercheck: a file within the 35-day active window keeps its raw bytes.
        let s_aktiv = puffer::stempel(&std::fs::metadata(&aktiv).unwrap()).unwrap();
        let mtime_aktiv = std::fs::metadata(&aktiv).unwrap().modified().unwrap();
        let nach_10_tagen = mtime_aktiv + std::time::Duration::from_secs(10 * 86_400);
        puffer::lies_gen(&aktiv, Some(s_aktiv), nach_10_tagen).unwrap();
        assert_eq!(puffer::datei_roh_len(&aktiv), Some(inhalt.len()));
    }

    #[test]
    fn leere_puffer_empties_file_and_folder_caches() {
        let _g = PUFFER_TEST_LOCK.write().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let p = append(
            d,
            "pc",
            event(json!({"art": "review", "t": "2026-11-14T10:00:00+01:00"})),
        )
        .unwrap();
        let spaeter = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        let vorher = read_at(d, spaeter).unwrap();
        assert!(puffer::hat_datei(&p));
        assert!(puffer::hat_ordner(d));

        leere_puffer();

        assert!(!puffer::hat_datei(&p));
        assert!(!puffer::hat_ordner(d));
        let (gezaehlt, exakt) = puffer::gesamt_roh_bytes();
        assert_eq!(gezaehlt, exakt);
        let nachher = read_at(d, spaeter).unwrap();
        assert!(!Arc::ptr_eq(&vorher, &nachher));
    }

    #[test]
    fn requires_art_and_valid_time() {
        let dir = tempfile::tempdir().unwrap();
        assert!(append(dir.path(), "pc", event(json!({"x": 1}))).is_err());
        assert!(append(dir.path(), "pc", event(json!({"art": "a", "t": "gestern"}))).is_err());
    }

    #[test]
    fn missing_dir_reads_empty() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_all(&dir.path().join("nope"))
            .unwrap()
            .events
            .is_empty());
    }

    #[test]
    fn parses_device_from_log_filename() {
        assert_eq!(device_from_log_filename("pc-2026-11.jsonl"), Some("pc"));
        assert_eq!(
            device_from_log_filename("surface-pro-2026-11.jsonl"),
            Some("surface-pro")
        );
        assert_eq!(
            device_from_log_filename("geraet-123456-2026-01.jsonl"),
            Some("geraet-123456")
        );
        assert_eq!(device_from_log_filename("pc-kaputt.jsonl"), None);
        assert_eq!(device_from_log_filename("2026-11.jsonl"), None);
        assert_eq!(device_from_log_filename("-2026-11.jsonl"), None);
        assert_eq!(device_from_log_filename("pc-2026-1.jsonl"), None);
        assert_eq!(device_from_log_filename("nodes.jsonl"), None);
        assert_eq!(device_from_log_filename("pc-2026-11.txt"), None);
        assert_eq!(device_from_log_filename("€€€.jsonl"), None);
        assert_eq!(device_from_log_filename("gerät-€2026-11.jsonl"), None);
        assert_eq!(
            device_from_log_filename("gerät-2026-11.jsonl"),
            Some("gerät")
        );
    }
}
