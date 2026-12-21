//! Appends uncaught panics with backtrace to `<app_data>/panics.log` (#2321).
//!
//! Uses only `std` so the hook can be installed as the very first step in `run()`,
//! before Tauri or any runtime exists.

use std::any::Any;
use std::backtrace::Backtrace;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::panic::PanicHookInfo;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const DATEINAME: &str = "panics.log";
const APP_ID: &str = "at.oisela.lernplattform";
pub(crate) const MAX_BYTES: usize = 1024 * 1024;

/// Installs a panic hook that appends panic details to `<app_data>/panics.log`
/// and then forwards to the previous hook. Never panics on I/O errors.
pub(crate) fn installieren() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(pfad) = standard_pfad() {
            let eintrag = format_panic(info);
            let _ = anhaengen_begrenzt(&pfad, eintrag.as_bytes(), MAX_BYTES);
        }
        prev(info);
    }));
}

/// Default log path matching Tauri's `app_data_dir()` and `LERN_APP_DATEN`.
pub(crate) fn standard_pfad() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os(crate::sicherung::DATEN_VARIABLE).filter(|v| !v.is_empty())
    {
        return Some(PathBuf::from(dir).join(DATEINAME));
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA")
            .filter(|v| !v.is_empty())
            .map(|d| PathBuf::from(d).join(APP_ID).join(DATEINAME))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").filter(|v| !v.is_empty()).map(|h| {
            PathBuf::from(h)
                .join("Library")
                .join("Application Support")
                .join(APP_ID)
                .join(DATEINAME)
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let basis = std::env::var_os("XDG_DATA_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(|h| PathBuf::from(h).join(".local").join("share"))
            })?;
        Some(basis.join(APP_ID).join(DATEINAME))
    }
}

fn format_panic(info: &PanicHookInfo<'_>) -> String {
    let sekunden = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let zeit = utc_zeitstempel(sekunden);
    let aktuell = std::thread::current();
    let thread = aktuell.name().unwrap_or("<unnamed>");
    let ort = info.location().map(|l| (l.file(), l.line(), l.column()));
    let meldung = payload_text(info.payload());
    let backtrace = Backtrace::force_capture().to_string();
    format_eintrag(&zeit, thread, ort, meldung, &backtrace)
}

fn payload_text(payload: &(dyn Any + Send)) -> &str {
    if let Some(s) = payload.downcast_ref::<&str>() {
        s
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.as_str()
    } else {
        "<non-string panic payload>"
    }
}

fn format_eintrag(
    zeit: &str,
    thread: &str,
    ort: Option<(&str, u32, u32)>,
    meldung: &str,
    backtrace: &str,
) -> String {
    let ort_text = match ort {
        Some((datei, zeile, spalte)) => format!("{datei}:{zeile}:{spalte}"),
        None => "<unknown>".to_string(),
    };
    format!(
        "=== PANIC {zeit} ===\nthread: {thread}\nlocation: {ort_text}\nmessage: {meldung}\nbacktrace:\n{backtrace}\n"
    )
}

/// Formats Unix seconds as UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`) without external crates.
fn utc_zeitstempel(sekunden: u64) -> String {
    let tage = (sekunden / 86_400) as i64;
    let rest = sekunden % 86_400;
    let h = rest / 3_600;
    let m = (rest % 3_600) / 60;
    let s = rest % 60;
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = tage + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    if mo <= 2 {
        y += 1;
    }
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

/// Appends `eintrag` to `pfad`, keeping the file at or below `max_bytes` while always
/// preserving the newest entry.
fn anhaengen_begrenzt(pfad: &Path, eintrag: &[u8], max_bytes: usize) -> io::Result<()> {
    if let Some(eltern) = pfad.parent() {
        fs::create_dir_all(eltern)?;
    }

    let bestehend = match fs::metadata(pfad) {
        Ok(meta) if meta.is_file() => meta.len(),
        Ok(_) => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "panic log path is not a regular file",
            ));
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => 0,
        Err(e) => return Err(e),
    };

    if bestehend.saturating_add(eintrag.len() as u64) <= max_bytes as u64 {
        let mut datei = OpenOptions::new().create(true).append(true).open(pfad)?;
        datei.write_all(eintrag)?;
        datei.flush()?;
        let _ = datei.sync_data();
        return Ok(());
    }

    // If a single entry exceeds the cap, keep its prefix (header + top frames) up to `max_bytes`.
    if eintrag.len() >= max_bytes {
        let gekuerzt = kuerze_utf8(eintrag, max_bytes);
        let mut datei = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(pfad)?;
        datei.write_all(gekuerzt)?;
        datei.flush()?;
        let _ = datei.sync_data();
        return Ok(());
    }

    // Keep at most half the cap (within the remaining budget) so subsequent panics do not
    // rewrite the file on every write.
    let budget = max_bytes.saturating_sub(eintrag.len());
    let behalten = budget.min(max_bytes / 2);
    let mut rest = Vec::new();
    if behalten > 0 && bestehend > 0 {
        let start = bestehend.saturating_sub(behalten as u64);
        let mut alt = File::open(pfad)?;
        alt.seek(SeekFrom::Start(start))?;
        alt.read_to_end(&mut rest)?;
        // Drop a partial leading line so the file starts cleanly at a line (and UTF-8) boundary.
        if let Some(pos) = rest.iter().position(|&b| b == b'\n') {
            rest.drain(..=pos);
        } else {
            rest.clear();
        }
        if rest.len() > budget {
            rest.clear();
        }
    }

    let mut datei = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(pfad)?;
    datei.write_all(&rest)?;
    datei.write_all(eintrag)?;
    datei.flush()?;
    let _ = datei.sync_data();
    Ok(())
}

fn kuerze_utf8(bytes: &[u8], max_bytes: usize) -> &[u8] {
    if bytes.len() <= max_bytes {
        return bytes;
    }
    let mut ende = max_bytes;
    // Step back over UTF-8 continuation bytes (`10xxxxxx`) to avoid splitting a codepoint.
    while ende > 0 && (bytes[ende] & 0b1100_0000) == 0b1000_0000 {
        ende -= 1;
    }
    &bytes[..ende]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utc_zeitstempel_korrekt() {
        assert_eq!(utc_zeitstempel(0), "1970-01-01T00:00:00Z");
        assert_eq!(utc_zeitstempel(1_700_000_000), "2023-11-14T22:13:20Z");
        // Leap day 2024-02-29T12:00:00Z
        assert_eq!(utc_zeitstempel(1_709_208_000), "2024-02-29T12:00:00Z");
    }

    #[test]
    fn format_eintrag_enthaelt_alle_felder() {
        let bt = Backtrace::force_capture().to_string();
        let text = format_eintrag(
            "2026-12-16T19:20:00Z",
            "worker-1",
            Some(("app/src-tauri/src/lib.rs", 42, 7)),
            "kaputt",
            &bt,
        );
        assert!(text.contains("2026-12-16T19:20:00Z"));
        assert!(text.contains("thread: worker-1"));
        assert!(text.contains("location: app/src-tauri/src/lib.rs:42:7"));
        assert!(text.contains("message: kaputt"));
        assert!(text.contains("backtrace:\n"));
        assert!(!bt.is_empty());
    }

    #[test]
    fn payload_text_downcastet_str_und_string() {
        let statisch: Box<dyn Any + Send> = Box::new("statischer fehler");
        assert_eq!(payload_text(&*statisch), "statischer fehler");

        let dynamisch: Box<dyn Any + Send> = Box::new(String::from("dynamischer fehler"));
        assert_eq!(payload_text(&*dynamisch), "dynamischer fehler");

        let zahl: Box<dyn Any + Send> = Box::new(42u32);
        assert_eq!(payload_text(&*zahl), "<non-string panic payload>");
    }

    #[test]
    fn haengt_mehrere_eintraege_an() {
        let tmp = tempfile::tempdir().unwrap();
        let pfad = tmp.path().join("unterordner").join("panics.log");

        let eins = format_eintrag(
            "2026-12-16T19:00:00Z",
            "main",
            Some(("a.rs", 1, 1)),
            "erster panic",
            "bt1",
        );
        let zwei = format_eintrag(
            "2026-12-16T19:05:00Z",
            "bg",
            Some(("b.rs", 2, 3)),
            "zweiter panic",
            "bt2",
        );

        anhaengen_begrenzt(&pfad, eins.as_bytes(), MAX_BYTES).unwrap();
        anhaengen_begrenzt(&pfad, zwei.as_bytes(), MAX_BYTES).unwrap();

        let inhalt = fs::read_to_string(&pfad).unwrap();
        assert!(inhalt.contains("erster panic"));
        assert!(inhalt.contains("zweiter panic"));
        assert!(inhalt.find("erster panic").unwrap() < inhalt.find("zweiter panic").unwrap());
    }

    #[test]
    fn begrenzt_dateigroesse_auf_ein_megabyte_und_behaelt_neuesten_eintrag() {
        let tmp = tempfile::tempdir().unwrap();
        let pfad = tmp.path().join("panics.log");

        // Pre-fill just over 1 MB with line-delimited old entries.
        let zeile = "alter eintrag 0123456789abcdef0123456789abcdef0123456789abcdef\n";
        let wiederholungen = (MAX_BYTES / zeile.len()) + 50;
        let alt = zeile.repeat(wiederholungen);
        assert!(alt.len() > MAX_BYTES);
        fs::write(&pfad, &alt).unwrap();

        let neu = format_eintrag(
            "2026-12-16T19:30:00Z",
            "main",
            Some(("lib.rs", 99, 1)),
            "neuester panic",
            "frame0\nframe1",
        );
        anhaengen_begrenzt(&pfad, neu.as_bytes(), MAX_BYTES).unwrap();

        let groesse = fs::metadata(&pfad).unwrap().len() as usize;
        assert!(groesse <= MAX_BYTES, "size {groesse} exceeded {MAX_BYTES}");
        let inhalt = fs::read_to_string(&pfad).unwrap();
        assert!(inhalt.ends_with(&neu));
    }

    #[test]
    fn einzelner_eintrag_ueber_limit_bleibt_begrenzt() {
        let tmp = tempfile::tempdir().unwrap();
        let pfad = tmp.path().join("panics.log");

        let riesig = format!("=== PANIC ===\n{}", "ä".repeat(1000));
        anhaengen_begrenzt(&pfad, riesig.as_bytes(), 128).unwrap();

        let bytes = fs::read(&pfad).unwrap();
        assert!(bytes.len() <= 128);
        assert!(std::str::from_utf8(&bytes).is_ok());
        assert!(bytes.starts_with(b"=== PANIC ==="));
    }

    #[test]
    fn fehlerhafter_pfad_panickt_nicht() {
        let tmp = tempfile::tempdir().unwrap();
        // Directory instead of file: must return Err without panicking.
        let ergebnis = anhaengen_begrenzt(tmp.path(), b"test", MAX_BYTES);
        assert!(ergebnis.is_err());
    }
}
