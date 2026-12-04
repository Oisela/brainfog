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
fn sort_by_time(events: &mut [Event]) {
    events.sort_by_cached_key(|e| {
        let t = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok());
        (t.is_none(), t)
    });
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
    // Line by line in bytes: a crash can cut a line inside a multi-byte character, and
    // that one line must not cost the whole file (FORMAT.md rule 6).
    let mut out = Datei::default();
    for (i, line) in bytes.split(|b| *b == b'\n').enumerate() {
        let Ok(line) = std::str::from_utf8(line) else {
            out.skipped.push(i + 1);
            continue;
        };
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<Value>(line) {
            Ok(Value::Object(event)) => out.events.push(event),
            _ => out.skipped.push(i + 1),
        }
    }
    out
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
mod puffer {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
    use std::time::{Duration, SystemTime};

    use super::{parse_bytes, parse_file, sort_by_time, Datei, LogRead};
    use crate::error::{io, Result};

    /// Longer than the coarsest file system clock in use, see above.
    const UNSICHER: Duration = Duration::from_secs(3);
    /// Devices times months times log folders stay far below; old entries are only memory.
    const MAX_EINTRAEGE: usize = 10_000;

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

    struct Eintrag {
        stempel: Stempel,
        datei: Arc<Datei>,
        /// The bytes behind `datei` while its stamp was too young to prove anything.
        roh: Option<Vec<u8>>,
    }

    struct Ordner {
        dateien: Vec<(PathBuf, Arc<Datei>)>,
        read: Arc<LogRead>,
    }

    fn lock<T>(m: &'static OnceLock<Mutex<T>>) -> MutexGuard<'static, T>
    where
        T: Default,
    {
        m.get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    static DATEIEN: OnceLock<Mutex<HashMap<PathBuf, Eintrag>>> = OnceLock::new();
    static ORDNER: OnceLock<Mutex<HashMap<PathBuf, Ordner>>> = OnceLock::new();

    /// All files of a folder merged in time order. Kept while every file is the one it was.
    pub(super) fn ordner(
        dir: &Path,
        stempel: Vec<(Option<Stempel>, PathBuf)>,
        gelesen: SystemTime,
    ) -> Result<Arc<LogRead>> {
        let dateien = stempel
            .into_iter()
            .map(|(s, p)| lies(&p, s, gelesen).map(|d| (p, d)))
            .collect::<Result<Vec<_>>>()?;
        if let Some(o) = lock(&ORDNER).get(dir) {
            let gleich = |a: &[(PathBuf, Arc<Datei>)]| {
                a.len() == dateien.len()
                    && a.iter()
                        .zip(&dateien)
                        .all(|(x, y)| x.0 == y.0 && Arc::ptr_eq(&x.1, &y.1))
            };
            if gleich(&o.dateien) {
                return Ok(Arc::clone(&o.read));
            }
        }
        let mut out = LogRead::default();
        for (path, datei) in &dateien {
            out.events.extend(datei.events.iter().cloned());
            out.skipped
                .extend(datei.skipped.iter().map(|&n| (path.clone(), n)));
        }
        sort_by_time(&mut out.events);
        let read = Arc::new(out);
        let mut p = lock(&ORDNER);
        if p.len() >= MAX_EINTRAEGE {
            p.clear();
        }
        let o = Ordner {
            dateien,
            read: Arc::clone(&read),
        };
        p.insert(dir.to_path_buf(), o);
        Ok(read)
    }

    /// The parsed file, the same `Arc` as long as the file is unchanged. `gelesen` is the time
    /// of the read, taken before the stamp: a change in between leaves a stamp that the next
    /// look no longer shows. No stamp (unknown time) means no buffer.
    pub(super) fn lies(
        path: &Path,
        stempel: Option<Stempel>,
        gelesen: SystemTime,
    ) -> Result<Arc<Datei>> {
        let Some(s) = stempel else {
            return parse_file(path).map(Arc::new);
        };
        if let Some(e) = lock(&DATEIEN).get(path) {
            if e.roh.is_none() && e.stempel == s {
                return Ok(Arc::clone(&e.datei));
            }
        }
        let bytes = std::fs::read(path).map_err(io(path))?;
        let gleich = lock(&DATEIEN)
            .get(path)
            .filter(|e| e.roh.as_ref() == Some(&bytes))
            .map(|e| Arc::clone(&e.datei));
        let datei = gleich.unwrap_or_else(|| Arc::new(parse_bytes(&bytes)));
        let sicher = s.zuletzt + UNSICHER <= gelesen;
        let mut p = lock(&DATEIEN);
        if p.len() >= MAX_EINTRAEGE {
            p.clear();
        }
        let eintrag = Eintrag {
            stempel: s,
            datei: Arc::clone(&datei),
            roh: (!sicher).then_some(bytes),
        };
        p.insert(path.to_path_buf(), eintrag);
        Ok(datei)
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
        puffer::lies(path, s, spaeter).unwrap()
    }

    fn arts(d: &Datei) -> Vec<&str> {
        d.events
            .iter()
            .map(|e| e["art"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn buffer_keeps_an_unchanged_file_and_sees_growth_and_truncation() {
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
