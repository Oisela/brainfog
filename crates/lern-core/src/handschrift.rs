//! Handwriting from the Boox (HANDSCHRIFT-1): the newest screenshot in a folder of this device,
//! which Syncthing or the upload page of `lern-mcp` fills, cut to what is new since the tutor
//! last looked. Comparing and cutting is plain code, no model. See `docs/format/handschrift.md`.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use chrono::{DateTime, FixedOffset, Local, NaiveTime, SecondsFormat};
use image::imageops::{self, FilterType};
use image::{GrayImage, ImageFormat, ImageReader, Limits};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::{write_atomic, write_atomic_new};
use crate::bruecke;
use crate::error::{io, Error, Result};
use crate::feedback::Bildart;
use crate::lektion::anhang;
use crate::log;
use crate::vault::{Vault, LOCAL_DIR};
use crate::Id;

const ORDNER_DATEI: &str = "handschrift-ordner";
/// Used when no folder is set; the upload page writes there too.
const EINGANG: &str = "handschrift-eingang";
const LOG_ORDNER: &str = "handschrift";
const ART: &str = "handschrift";
/// Below `.lern/`, so the cut-outs stay on this device and out of Git (9. 11.): only
/// the log line of what was seen travels; the pages are in Drive as PDF anyway.
const ABLAGE: &str = "handschrift";
/// The longest edge Claude takes without scaling the image down itself.
pub const MAX_KANTE: u32 = 1568;
/// A screenshot of the Boox is about 1 MB, a phone photo up to 10 MB.
pub const MAX_BYTES: usize = 20 * 1024 * 1024;
/// Guards the memory of the decoder against a broken or hostile file.
const MAX_EINGANG_KANTE: u32 = 8000;
/// Steps of 255 a pixel has to change by; less is JPEG noise or anti-aliasing.
const SCHWELLE: u8 = 48;
/// Space around the new part, in pixels of the screenshot.
const RAND: u32 = 40;

/// The folder of screenshots on this device: the line in `.lern/handschrift-ordner`, else
/// `.lern/handschrift-eingang/`. Kept in `.lern/` because the path means nothing on another machine.
pub fn ordner(vault: &Vault) -> Result<PathBuf> {
    let lokal = vault.root().join(LOCAL_DIR);
    let datei = lokal.join(ORDNER_DATEI);
    let zeile = match std::fs::read_to_string(&datei) {
        Ok(s) => s
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(PathBuf::from),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(io(crate::pdf::pfad_anzeige(Some(vault), &datei))(e)),
    };
    Ok(zeile.unwrap_or_else(|| lokal.join(EINGANG)))
}

/// A plain file name ending in png, jpg or jpeg. Hidden files are left out: Syncthing writes
/// into `.syncthing.<name>.tmp` first.
fn ist_bild(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    !n.starts_with('.') && [".png", ".jpg", ".jpeg"].iter().any(|e| n.ends_with(e))
}

/// The images directly in `ordner`, oldest first (change time, then name). A missing folder
/// has none.
pub fn bilder(ordner: &Path) -> Result<Vec<(PathBuf, SystemTime)>> {
    let eintraege = match std::fs::read_dir(ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io(crate::pdf::pfad_anzeige(None, ordner))(e)),
    };
    let mut out = Vec::new();
    for e in eintraege.flatten() {
        let p = e.path();
        let Ok(meta) = std::fs::symlink_metadata(&p) else {
            continue;
        };
        if meta.is_file() && e.file_name().to_str().is_some_and(ist_bild) {
            out.push((
                p.clone(),
                meta.modified()
                    .map_err(io(crate::pdf::pfad_anzeige(None, &p)))?,
            ));
        }
    }
    out.sort_by(|a, b| (a.1, &a.0).cmp(&(b.1, &b.0)));
    Ok(out)
}

/// The part of the page that is new, ready for the tutor.
#[derive(Debug, Clone, PartialEq)]
pub struct Ausschnitt {
    /// Grey PNG, at most [`MAX_KANTE`] on the long edge.
    pub png: Vec<u8>,
    /// One line for the tutor, e.g. „neu seit 14:02, unterer Bereich“.
    pub zeile: String,
    quelle: String,
    quelle_t: DateTime<FixedOffset>,
    basis: Option<String>,
    bereich: &'static str,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Blick {
    Bild(Ausschnitt),
    /// Nothing to see (no new screenshot, nothing changed); only the line.
    Nichts(String),
}

/// The newest screenshot, compared with the base: without `neu_seit` the screenshot the tutor
/// got last (log), with it the newest one taken at or before that time. Reads only.
pub fn schauen(
    vault: &Vault,
    neu_seit: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Blick> {
    let ordner = ordner(vault)?;
    let bilder = bilder(&ordner)?;
    let Some((neu_pfad, neu_t)) = bilder.last() else {
        return Err(Error::Rejected(format!(
            "Im Ordner {} liegt noch kein Bildschirmfoto (png, jpg).",
            crate::pdf::pfad_anzeige(Some(vault), &ordner)
        )));
    };
    let basis = match neu_seit {
        Some(text) => {
            let grenze = zeitpunkt(text, jetzt)?;
            bilder.iter().rev().find(|(_, t)| zeit(*t) <= grenze)
        }
        // Matched against the listing, so a name from the (synced) log never reaches elsewhere.
        None => zuletzt_gesehen(vault)?.and_then(|name| {
            bilder
                .iter()
                .find(|(p, _)| p.file_name() == Some(name.as_ref()))
        }),
    };
    if let Some((_, t)) = basis.filter(|(p, _)| p == neu_pfad) {
        return Ok(Blick::Nichts(format!(
            "Kein neues Bildschirmfoto seit {}.",
            uhrzeit(*t, jetzt)
        )));
    }
    let neu = lade(neu_pfad)?;
    // A base that is gone, broken or of another size (page turned) is no base: whole page.
    let alt = basis
        .and_then(|(p, t)| lade(p).ok().map(|b| (p, *t, b)))
        .filter(|(_, _, b)| b.dimensions() == neu.dimensions());
    let Some(r) = geaendert(alt.as_ref().map(|(_, _, b)| b), &neu) else {
        return Ok(Blick::Nichts(match &alt {
            Some((_, t, _)) => format!(
                "Bildschirmfoto von {}, aber nichts geändert seit {}.",
                uhrzeit(*neu_t, jetzt),
                uhrzeit(*t, jetzt)
            ),
            None => format!(
                "Das Bildschirmfoto von {} ist leer.",
                uhrzeit(*neu_t, jetzt)
            ),
        }));
    };
    let (bereich, zeile) = match &alt {
        Some((_, t, _)) => {
            let bereich = lage(r, neu.height());
            (
                bereich,
                format!("neu seit {}, {bereich}", uhrzeit(*t, jetzt)),
            )
        }
        None => (
            "ganze Seite",
            format!("ganze Seite, Bildschirmfoto von {}", uhrzeit(*neu_t, jetzt)),
        ),
    };
    Ok(Blick::Bild(Ausschnitt {
        png: png(&verkleinern(zuschneiden(&neu, r)))?,
        zeile,
        quelle: dateiname(neu_pfad),
        quelle_t: zeit(*neu_t),
        basis: alt.map(|(p, _, _)| dateiname(p)),
        bereich,
    }))
}

/// Stores the cut-out as `.lern/handschrift/<JJJJ-MM>/<id>.png` (this device only) and
/// appends its log line, which makes it the screenshot seen last. Returns the path in the vault.
pub fn ablegen(
    vault: &Vault,
    a: &Ausschnitt,
    id: Id,
    jetzt: DateTime<FixedOffset>,
) -> Result<String> {
    if a.png.len() > bruecke::MAX_BILD {
        return Err(Error::Rejected(format!(
            "zu groß (über {})",
            anhang::mb(bruecke::MAX_BILD as u64)
        )));
    }
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    let rel = format!("{LOCAL_DIR}/{ABLAGE}/{}/{id}.png", jetzt.format("%Y-%m"));
    write_atomic(&vault.root().join(&rel), &a.png)?;
    let Value::Object(ereignis) = json!({
        "art": ART,
        "t": jetzt.to_rfc3339_opts(SecondsFormat::Secs, false),
        "bild": rel,
        "quelle": a.quelle,
        "quelle_t": a.quelle_t.to_rfc3339_opts(SecondsFormat::Secs, false),
        "basis": a.basis,
        "bereich": a.bereich,
    }) else {
        unreachable!("json! of an object is an object")
    };
    log::append(&vault.path(LOG_ORDNER), &geraet, ereignis)?;
    Ok(rel)
}

/// Puts an uploaded image into the folder unchanged, as `hochgeladen-<id>.<png|jpg>`. Only
/// PNG or JPEG, as the bytes say, and only one that decodes: a broken file must not become
/// the newest screenshot.
pub fn hochladen(vault: &Vault, bytes: &[u8]) -> Result<PathBuf> {
    let endung = match Bildart::aus_bytes(bytes) {
        Some(art @ (Bildart::Png | Bildart::Jpg)) => art.endung(),
        _ => return Err(Error::Rejected("Das ist kein PNG oder JPEG.".into())),
    };
    if bytes.len() > MAX_BYTES {
        return Err(Error::Rejected("Das Bild ist größer als 20 MB.".into()));
    }
    dekodieren(bytes).map_err(Error::Rejected)?;
    let ziel = ordner(vault)?.join(format!("hochgeladen-{}.{endung}", Id::new()));
    write_atomic_new(&ziel, bytes)?;
    Ok(ziel)
}

/// `HH:MM` of the day of `jetzt`, or a time after RFC 3339.
pub fn zeitpunkt(text: &str, jetzt: DateTime<FixedOffset>) -> Result<DateTime<FixedOffset>> {
    let text = text.trim();
    if let Ok(t) = DateTime::parse_from_rfc3339(text) {
        return Ok(t);
    }
    NaiveTime::parse_from_str(text, "%H:%M")
        .ok()
        .and_then(|z| {
            jetzt
                .date_naive()
                .and_time(z)
                .and_local_timezone(*jetzt.offset())
                .single()
        })
        .ok_or_else(|| {
            Error::Rejected(format!(
                "`neu_seit` ist „{text}“; erwartet wird HH:MM von heute oder eine Zeit nach RFC 3339."
            ))
        })
}

/// `quelle` of the newest log line, the screenshot the tutor got last.
fn zuletzt_gesehen(vault: &Vault) -> Result<Option<String>> {
    Ok(log::read_shared(&vault.path(LOG_ORDNER))?
        .events
        .iter()
        .rev()
        .find(|e| e.get("art").and_then(Value::as_str) == Some(ART))
        .and_then(|e| e.get("quelle").and_then(Value::as_str))
        .map(str::to_string))
}

fn dateiname(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn zeit(t: SystemTime) -> DateTime<FixedOffset> {
    DateTime::<Local>::from(t).fixed_offset()
}

/// The time alone on the day of `jetzt`, else with the date („8. 11. 14:02“).
fn uhrzeit(t: SystemTime, jetzt: DateTime<FixedOffset>) -> String {
    let t = DateTime::<Local>::from(t);
    if t.date_naive() == jetzt.with_timezone(&Local).date_naive() {
        t.format("%H:%M").to_string()
    } else {
        t.format("%-d. %-m. %H:%M").to_string()
    }
}

fn lade(pfad: &Path) -> Result<GrayImage> {
    let groesse = std::fs::metadata(pfad)
        .map_err(io(crate::pdf::pfad_anzeige(None, pfad)))?
        .len();
    if groesse > MAX_BYTES as u64 {
        return Err(Error::Rejected(format!(
            "{} ist größer als 20 MB.",
            dateiname(pfad)
        )));
    }
    let bytes = std::fs::read(pfad).map_err(io(crate::pdf::pfad_anzeige(None, pfad)))?;
    dekodieren(&bytes).map_err(|e| Error::Rejected(format!("{}: {e}", dateiname(pfad))))
}

fn dekodieren(bytes: &[u8]) -> std::result::Result<GrayImage, String> {
    let mut leser = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut grenzen = Limits::default();
    grenzen.max_image_width = Some(MAX_EINGANG_KANTE);
    grenzen.max_image_height = Some(MAX_EINGANG_KANTE);
    leser.limits(grenzen);
    let bild = leser
        .decode()
        .map_err(|e| format!("kein lesbares PNG oder JPEG ({e})"))?;
    Ok(bild.to_luma8())
}

/// Corners `[x0, y0, x1, y1]` (inclusive) of the smallest rectangle around every pixel that
/// changed, `None` if none did. `alt` has the size of `neu`; without it the base is a white
/// page, so the rectangle holds everything written.
pub fn geaendert(alt: Option<&GrayImage>, neu: &GrayImage) -> Option<[u32; 4]> {
    let breite = neu.width() as usize;
    let alt = alt.map(|a| a.as_raw());
    let mut r: Option<[u32; 4]> = None;
    for (i, &p) in neu.as_raw().iter().enumerate() {
        let vorher = alt.and_then(|a| a.get(i)).copied().unwrap_or(u8::MAX);
        if p.abs_diff(vorher) > SCHWELLE {
            let (x, y) = ((i % breite) as u32, (i / breite) as u32);
            r = Some(match r {
                None => [x, y, x, y],
                Some([x0, y0, x1, y1]) => [x0.min(x), y0.min(y), x1.max(x), y1.max(y)],
            });
        }
    }
    r
}

/// The rectangle plus [`RAND`], inside the page.
pub fn zuschneiden(bild: &GrayImage, [x0, y0, x1, y1]: [u32; 4]) -> GrayImage {
    let (x, y) = (x0.saturating_sub(RAND), y0.saturating_sub(RAND));
    let ende_x = (x1 + RAND + 1).min(bild.width());
    let ende_y = (y1 + RAND + 1).min(bild.height());
    imageops::crop_imm(bild, x, y, ende_x - x, ende_y - y).to_image()
}

/// At most [`MAX_KANTE`] on the long edge, never larger than it was.
pub fn verkleinern(bild: GrayImage) -> GrayImage {
    let (b, h) = bild.dimensions();
    let lang = b.max(h);
    if lang <= MAX_KANTE {
        return bild;
    }
    let skaliert = |x: u32| ((u64::from(x) * u64::from(MAX_KANTE) / u64::from(lang)) as u32).max(1);
    imageops::resize(&bild, skaliert(b), skaliert(h), FilterType::Triangle)
}

/// Where on the page the rectangle lies, by the third its middle is in.
fn lage([_, y0, _, y1]: [u32; 4], hoehe: u32) -> &'static str {
    if (y1 - y0 + 1) * 10 > hoehe * 6 {
        return "große Teile der Seite";
    }
    match (y0 + y1) / 2 * 3 / hoehe.max(1) {
        0 => "oberer Bereich",
        1 => "mittlerer Bereich",
        _ => "unterer Bereich",
    }
}

fn png(bild: &GrayImage) -> Result<Vec<u8>> {
    let mut out = Cursor::new(Vec::new());
    bild.write_to(&mut out, ImageFormat::Png)
        .map_err(|e| Error::Rejected(format!("PNG schreiben: {e}")))?;
    Ok(out.into_inner())
}

/// One handwritten stroke, its points in page units; same shape as a board stroke, so old
/// stroke data reads unchanged. With a time mark it points into a lecture recording.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Strich {
    pub punkte: Vec<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub breite: Option<f64>,
    /// The recording the stroke was written during; none if the page has only one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tonspur_id: Option<String>,
    /// Milliseconds into that recording when the stroke began.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_ms: Option<u64>,
}

/// The place in the recording a tap leads to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Tonstelle {
    pub tonspur_id: Option<String>,
    pub audio_ms: u64,
}

/// Distance from `p` to the segment `a`–`b`.
fn abstand(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let laenge2 = dx * dx + dy * dy;
    let t = if laenge2 > 0.0 {
        (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / laenge2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (p[0] - a[0] - t * dx).hypot(p[1] - a[1] - t * dy)
}

/// Tap on the page (like Notability): the recording place of the nearest stroke with a time
/// mark whose line passes within `radius`. On a tie the earlier stroke wins.
pub fn tonstelle_fuer_punkt(striche: &[Strich], x: f64, y: f64, radius: f64) -> Option<Tonstelle> {
    let mut best: Option<(f64, &Strich)> = None;
    for s in striche.iter().filter(|s| s.audio_ms.is_some()) {
        let d = match s.punkte.as_slice() {
            [] => continue,
            [p] => abstand([x, y], *p, *p),
            ps => ps
                .windows(2)
                .map(|w| abstand([x, y], w[0], w[1]))
                .fold(f64::INFINITY, f64::min),
        };
        if d <= radius && best.is_none_or(|(b, _)| d < b) {
            best = Some((d, s));
        }
    }
    best.map(|(_, s)| Tonstelle {
        tonspur_id: s.tonspur_id.clone(),
        audio_ms: s.audio_ms.unwrap_or_default(),
    })
}

/// The strokes begun in `[von_ms, bis_ms)` of the recording, in page order: what to highlight
/// while it plays. Half-open, so consecutive windows never show a stroke twice.
pub fn striche_im_zeitfenster(striche: &[Strich], von_ms: u64, bis_ms: u64) -> Vec<&Strich> {
    striche
        .iter()
        .filter(|s| s.audio_ms.is_some_and(|t| von_ms <= t && t < bis_ms))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn datei(pfad: &Path, inhalt: &[u8], alter_s: u64) {
        std::fs::write(pfad, inhalt).unwrap();
        std::fs::File::options()
            .write(true)
            .open(pfad)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(alter_s))
            .unwrap();
    }

    #[test]
    fn the_folder_is_set_per_device_or_defaults_to_the_inbox() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let standard = dir.path().join(".lern/handschrift-eingang");
        assert_eq!(ordner(&vault).unwrap(), standard);
        std::fs::create_dir_all(dir.path().join(".lern")).unwrap();
        std::fs::write(dir.path().join(".lern/handschrift-ordner"), "\n").unwrap();
        assert_eq!(ordner(&vault).unwrap(), standard);
        std::fs::write(
            dir.path().join(".lern/handschrift-ordner"),
            "  /home/a/Sync/Boox \n",
        )
        .unwrap();
        assert_eq!(ordner(&vault).unwrap(), PathBuf::from("/home/a/Sync/Boox"));
    }

    #[test]
    fn only_images_count_and_the_newest_is_last() {
        let dir = tempfile::tempdir().unwrap();
        assert!(bilder(&dir.path().join("fehlt")).unwrap().is_empty());
        datei(&dir.path().join("alt.PNG"), b"a", 60);
        datei(&dir.path().join("neu.jpeg"), b"b", 1);
        datei(&dir.path().join("mitte.jpg"), b"c", 30);
        datei(&dir.path().join(".syncthing.x.png.tmp"), b"d", 0);
        datei(&dir.path().join(".versteckt.png"), b"d", 0);
        datei(&dir.path().join("notiz.txt"), b"e", 0);
        std::fs::create_dir(dir.path().join("ordner.png")).unwrap();
        let namen: Vec<_> = bilder(dir.path())
            .unwrap()
            .into_iter()
            .map(|(p, _)| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(namen, ["alt.PNG", "mitte.jpg", "neu.jpeg"]);
    }

    fn seite(b: u32, h: u32) -> GrayImage {
        GrayImage::from_pixel(b, h, image::Luma([255]))
    }

    /// A dark stroke, as a pen leaves it.
    fn strich(bild: &mut GrayImage, x: u32, y: u32, b: u32, h: u32) {
        for yy in y..y + h {
            for xx in x..x + b {
                bild.put_pixel(xx, yy, image::Luma([20]));
            }
        }
    }

    fn als_png(bild: &GrayImage) -> Vec<u8> {
        png(bild).unwrap()
    }

    fn jetzt() -> DateTime<FixedOffset> {
        Local::now().fixed_offset()
    }

    #[test]
    fn only_what_changed_counts() {
        let mut alt = seite(200, 300);
        strich(&mut alt, 20, 10, 50, 5);
        let mut neu = alt.clone();
        strich(&mut neu, 30, 250, 40, 8);
        // Grey noise below the threshold, as a JPEG leaves it.
        neu.put_pixel(150, 100, image::Luma([255 - SCHWELLE]));
        assert_eq!(geaendert(Some(&alt), &neu), Some([30, 250, 69, 257]));
        assert_eq!(geaendert(Some(&neu), &neu), None);
        // Without a base everything written counts, empty margins do not.
        assert_eq!(geaendert(None, &neu), Some([20, 10, 69, 257]));
        assert_eq!(geaendert(None, &seite(10, 10)), None);
    }

    #[test]
    fn the_cut_keeps_a_margin_inside_the_page() {
        let bild = seite(200, 300);
        assert_eq!(
            zuschneiden(&bild, [100, 100, 109, 119]).dimensions(),
            (90, 100)
        );
        assert_eq!(
            zuschneiden(&bild, [5, 280, 194, 299]).dimensions(),
            (200, 60)
        );
        assert_eq!(lage([0, 250, 9, 257], 300), "unterer Bereich");
        assert_eq!(lage([0, 120, 9, 160], 300), "mittlerer Bereich");
        assert_eq!(lage([0, 0, 9, 40], 300), "oberer Bereich");
        assert_eq!(lage([0, 10, 9, 250], 300), "große Teile der Seite");
    }

    #[test]
    fn the_long_edge_is_at_most_1568() {
        assert_eq!(verkleinern(seite(1404, 1872)).dimensions(), (1176, 1568));
        assert_eq!(verkleinern(seite(1872, 300)).dimensions(), (1568, 251));
        assert_eq!(verkleinern(seite(800, 600)).dimensions(), (800, 600));
    }

    #[test]
    fn a_full_page_stays_far_below_the_image_warning() {
        let mut bild = seite(1404, 1872);
        // Forty lines of „writing“: short strokes at varying places.
        let mut z: u32 = 7;
        for zeile in 0..40 {
            for _ in 0..60 {
                z = z.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                let x = 40 + (z >> 8) % 1300;
                strich(
                    &mut bild,
                    x,
                    60 + zeile * 44 + (z >> 20) % 12,
                    3 + (z >> 4) % 18,
                    3,
                );
            }
        }
        let png = als_png(&verkleinern(bild));
        assert!(png.len() < 600 * 1024, "{} Bytes", png.len());
        assert!((png.len() as u64) < crate::lektion::anhang::GROESSE_WARNUNG);
    }

    #[test]
    fn neu_seit_is_a_time_of_today_or_rfc3339() {
        let jetzt = DateTime::parse_from_rfc3339("2026-11-09T15:30:00+01:00").unwrap();
        assert_eq!(
            zeitpunkt("14:02", jetzt).unwrap().to_rfc3339(),
            "2026-11-09T14:02:00+01:00"
        );
        assert_eq!(
            zeitpunkt(" 9:05 ", jetzt).unwrap().to_rfc3339(),
            "2026-11-09T09:05:00+01:00"
        );
        assert_eq!(
            zeitpunkt("2026-11-08T20:00:00Z", jetzt)
                .unwrap()
                .to_rfc3339(),
            "2026-11-08T20:00:00+00:00"
        );
        assert!(zeitpunkt("gestern", jetzt)
            .unwrap_err()
            .to_string()
            .contains("HH:MM"));
    }

    fn bild_von(b: &Blick) -> &Ausschnitt {
        match b {
            Blick::Bild(a) => a,
            Blick::Nichts(z) => panic!("kein Bild: {z}"),
        }
    }

    fn zeile_von(b: &Blick) -> &str {
        match b {
            Blick::Nichts(z) => z,
            Blick::Bild(a) => panic!("ein Bild: {}", a.zeile),
        }
    }

    #[test]
    fn looking_gives_the_new_part_and_stores_what_was_seen() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let eingang = ordner(&vault).unwrap();
        std::fs::create_dir_all(&eingang).unwrap();
        assert!(schauen(&vault, None, jetzt())
            .unwrap_err()
            .to_string()
            .contains("noch kein Bildschirmfoto"));

        let mut erste = seite(1404, 1872);
        strich(&mut erste, 100, 200, 600, 30);
        datei(&eingang.join("s1.png"), &als_png(&erste), 600);
        let blick = schauen(&vault, None, jetzt()).unwrap();
        let a = bild_von(&blick);
        assert!(
            a.zeile.starts_with("ganze Seite, Bildschirmfoto von "),
            "{}",
            a.zeile
        );
        // Only the written part with its margin: no empty page around it.
        let gezeigt = image::load_from_memory(&a.png).unwrap();
        assert_eq!((gezeigt.width(), gezeigt.height()), (680, 110));
        assert!(matches!(gezeigt, image::DynamicImage::ImageLuma8(_)));

        let rel = ablegen(&vault, a, Id::new(), jetzt()).unwrap();
        assert!(
            rel.starts_with(".lern/handschrift/") && rel.ends_with(".png"),
            "{rel}"
        );
        assert_eq!(std::fs::read(dir.path().join(&rel)).unwrap(), a.png);
        let log = log::read_all(&vault.path("handschrift")).unwrap().events;
        assert_eq!(log.len(), 1);
        assert_eq!(log[0]["bild"], rel.as_str());
        assert_eq!(log[0]["quelle"], "s1.png");
        assert!(log[0]["basis"].is_null());
        assert_eq!(log[0]["bereich"], "ganze Seite");
        assert_eq!(log[0]["geraet"], "pc");

        // Seen, and no new screenshot since.
        let z = schauen(&vault, None, jetzt()).unwrap();
        assert!(
            zeile_von(&z).starts_with("Kein neues Bildschirmfoto seit "),
            "{z:?}"
        );

        // A new line at the bottom: only that strip comes, named as such.
        let mut zweite = erste.clone();
        strich(&mut zweite, 300, 1700, 500, 40);
        datei(&eingang.join("s2.png"), &als_png(&zweite), 10);
        let blick = schauen(&vault, None, jetzt()).unwrap();
        let b = bild_von(&blick);
        assert!(
            b.zeile.starts_with("neu seit ") && b.zeile.ends_with(", unterer Bereich"),
            "{}",
            b.zeile
        );
        let gezeigt = image::load_from_memory(&b.png).unwrap();
        assert_eq!((gezeigt.width(), gezeigt.height()), (580, 120));
        assert_eq!(b.basis.as_deref(), Some("s1.png"));

        // `neu_seit` before the first screenshot: no base, the whole page.
        let frueh = (jetzt() - chrono::Duration::hours(1)).to_rfc3339();
        assert_eq!(
            bild_von(&schauen(&vault, Some(&frueh), jetzt()).unwrap()).bereich,
            "ganze Seite"
        );
        // `neu_seit` between both: compared with the first.
        let mitte = (jetzt() - chrono::Duration::minutes(5)).to_rfc3339();
        assert!(bild_von(&schauen(&vault, Some(&mitte), jetzt()).unwrap())
            .zeile
            .ends_with("unterer Bereich"));

        // The same page once more: nothing changed. Turned (other size): whole page.
        ablegen(&vault, b, Id::new(), jetzt()).unwrap();
        datei(&eingang.join("s3.png"), &als_png(&zweite), 5);
        let z = schauen(&vault, None, jetzt()).unwrap();
        assert!(zeile_von(&z).contains("aber nichts geändert seit"), "{z:?}");
        let mut quer = seite(1872, 1404);
        strich(&mut quer, 10, 10, 20, 20);
        datei(&eingang.join("s4.png"), &als_png(&quer), 1);
        assert_eq!(
            bild_von(&schauen(&vault, None, jetzt()).unwrap()).bereich,
            "ganze Seite"
        );

        // A base whose file is gone counts as none.
        ablegen(
            &vault,
            bild_von(&schauen(&vault, None, jetzt()).unwrap()),
            Id::new(),
            jetzt(),
        )
        .unwrap();
        std::fs::remove_file(eingang.join("s4.png")).unwrap();
        datei(&eingang.join("s5.png"), &als_png(&zweite), 0);
        assert_eq!(
            bild_von(&schauen(&vault, None, jetzt()).unwrap()).bereich,
            "ganze Seite"
        );
    }

    #[test]
    fn storing_needs_a_device_name() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let a = Ausschnitt {
            png: als_png(&seite(2, 2)),
            zeile: String::new(),
            quelle: "x.png".into(),
            quelle_t: jetzt(),
            basis: None,
            bereich: "ganze Seite",
        };
        assert!(matches!(
            ablegen(&vault, &a, Id::new(), jetzt()),
            Err(Error::NoDevice)
        ));
        // Too large is never stored, a noisy photo included.
        vault.set_device("pc").unwrap();
        let mut gross = a.clone();
        gross.png.resize(bruecke::MAX_BILD + 1, 0);
        assert!(ablegen(&vault, &gross, Id::new(), jetzt())
            .unwrap_err()
            .to_string()
            .contains("zu groß"));
        assert!(!dir.path().join(".lern/handschrift").exists());
        assert!(ablegen(&vault, &a, Id::new(), jetzt()).is_ok());
    }

    #[test]
    fn an_upload_lands_in_the_folder_only_if_it_is_an_image() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let bytes = als_png(&seite(4, 4));
        let ziel = hochladen(&vault, &bytes).unwrap();
        assert_eq!(ziel.parent().unwrap(), ordner(&vault).unwrap());
        let name = dateiname(&ziel);
        assert!(
            name.starts_with("hochgeladen-") && name.ends_with(".png"),
            "{name}"
        );
        assert_eq!(std::fs::read(&ziel).unwrap(), bytes);
        assert!(hochladen(&vault, b"GIF89a").is_err());
        // Wider than the decoder takes: refused before it allocates the page.
        assert!(
            hochladen(&vault, &als_png(&seite(MAX_EINGANG_KANTE + 1, 1)))
                .unwrap_err()
                .to_string()
                .contains("kein lesbares")
        );
        assert!(hochladen(&vault, &bytes[..20]).is_err());
        let mut gross = bytes.clone();
        gross.resize(MAX_BYTES + 1, 0);
        assert!(hochladen(&vault, &gross)
            .unwrap_err()
            .to_string()
            .contains("20 MB"));
        assert_eq!(bilder(&ordner(&vault).unwrap()).unwrap().len(), 1);
    }

    #[test]
    fn errors_do_not_leak_local_paths() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let eingang = ordner(&vault).unwrap();
        std::fs::create_dir_all(&eingang).unwrap();
        let wurzel = dir.path().display().to_string();

        let leer = schauen(&vault, None, jetzt()).unwrap_err().to_string();
        assert!(leer.contains(".lern/handschrift-eingang"), "{leer}");
        assert!(!leer.contains(&wurzel), "{leer}");

        // External folder outside the vault: only its basename appears, never the full local path.
        let extern_root = tempfile::tempdir().unwrap();
        let extern_dir = extern_root.path().join("Boox");
        std::fs::create_dir_all(&extern_dir).unwrap();
        std::fs::write(
            dir.path().join(".lern/handschrift-ordner"),
            extern_dir.display().to_string(),
        )
        .unwrap();
        let extern_wurzel = extern_root.path().display().to_string();
        let leer_ext = schauen(&vault, None, jetzt()).unwrap_err().to_string();
        assert!(leer_ext.contains("Boox"), "{leer_ext}");
        assert!(!leer_ext.contains(&extern_wurzel), "{leer_ext}");

        // Broken image: only the file name appears, never the full local path.
        datei(&extern_dir.join("kaputt.png"), b"kein bild", 0);
        let kaputt = schauen(&vault, None, jetzt()).unwrap_err().to_string();
        assert!(kaputt.contains("kaputt.png"), "{kaputt}");
        assert!(!kaputt.contains(&extern_wurzel), "{kaputt}");

        // Regular file configured as folder triggers an I/O error without leaking the full path.
        let keine_dir = extern_root.path().join("keine-dir.txt");
        std::fs::write(&keine_dir, b"x").unwrap();
        std::fs::write(
            dir.path().join(".lern/handschrift-ordner"),
            keine_dir.display().to_string(),
        )
        .unwrap();
        let lesefehler = schauen(&vault, None, jetzt()).unwrap_err().to_string();
        assert!(lesefehler.contains("keine-dir.txt"), "{lesefehler}");
        assert!(!lesefehler.contains(&extern_wurzel), "{lesefehler}");

        // Image disappearing before read: I/O error names only the file, never the full path.
        let weg = lade(&extern_dir.join("verschwunden.png"))
            .unwrap_err()
            .to_string();
        assert!(weg.contains("verschwunden.png"), "{weg}");
        assert!(!weg.contains(&extern_wurzel), "{weg}");

        // Home directory as external folder: neutral `~`, never the account name.
        std::fs::write(
            dir.path().join(".lern/handschrift-ordner"),
            "/home/geheimkonto-nicht-vorhanden",
        )
        .unwrap();
        let leer_home = schauen(&vault, None, jetzt()).unwrap_err().to_string();
        assert!(leer_home.contains("~"), "{leer_home}");
        assert!(
            !leer_home.contains("geheimkonto-nicht-vorhanden"),
            "{leer_home}"
        );
    }

    fn mit_ton(punkte: Vec<[f64; 2]>, audio_ms: Option<u64>) -> Strich {
        Strich {
            punkte,
            breite: None,
            tonspur_id: audio_ms.map(|_| "vo-03".into()),
            audio_ms,
        }
    }

    #[test]
    fn old_strokes_without_audio_still_read_and_write_the_same() {
        let alt = r#"{"punkte":[[1.0,2.0],[3.0,4.0]],"breite":2.0}"#;
        let s: Strich = serde_json::from_str(alt).unwrap();
        assert_eq!((s.tonspur_id.as_deref(), s.audio_ms), (None, None));
        assert_eq!(serde_json::to_string(&s).unwrap(), alt);
        let neu: Strich =
            serde_json::from_str(r#"{"punkte":[[0,0]],"tonspur_id":"vo-03","audio_ms":61250}"#)
                .unwrap();
        assert_eq!(neu.audio_ms, Some(61_250));
    }

    #[test]
    fn a_tap_finds_the_nearest_timed_stroke_within_the_radius() {
        let striche = vec![
            // Nearer, but without a time mark: ignored.
            mit_ton(vec![[10.0, 10.0], [20.0, 10.0]], None),
            mit_ton(vec![[0.0, 20.0], [100.0, 20.0]], Some(5_000)),
            mit_ton(vec![[0.0, 30.0], [100.0, 30.0]], Some(9_000)),
        ];
        // Between two points of a line: the segment counts, not only its points.
        let t = tonstelle_fuer_punkt(&striche, 50.0, 23.0, 5.0).unwrap();
        assert_eq!(
            t,
            Tonstelle {
                tonspur_id: Some("vo-03".into()),
                audio_ms: 5_000
            }
        );
        assert_eq!(
            tonstelle_fuer_punkt(&striche, 50.0, 28.0, 5.0).map(|t| t.audio_ms),
            Some(9_000)
        );
        assert_eq!(tonstelle_fuer_punkt(&striche, 15.0, 10.0, 5.0), None);
        assert_eq!(tonstelle_fuer_punkt(&striche, 50.0, 60.0, 5.0), None);
        assert_eq!(tonstelle_fuer_punkt(&[], 0.0, 0.0, 5.0), None);
        // A single point is a stroke too (a dot).
        let punkt = [mit_ton(vec![[5.0, 5.0]], Some(1))];
        assert_eq!(
            tonstelle_fuer_punkt(&punkt, 6.0, 5.0, 2.0).map(|t| t.audio_ms),
            Some(1)
        );
    }

    #[test]
    fn the_time_window_holds_the_strokes_written_in_it() {
        let striche = vec![
            mit_ton(vec![[0.0, 0.0]], Some(1_000)),
            mit_ton(vec![[0.0, 0.0]], None),
            mit_ton(vec![[0.0, 0.0]], Some(2_000)),
            mit_ton(vec![[0.0, 0.0]], Some(3_000)),
        ];
        let ms = |v: Vec<&Strich>| v.iter().map(|s| s.audio_ms).collect::<Vec<_>>();
        assert_eq!(
            ms(striche_im_zeitfenster(&striche, 1_000, 3_000)),
            [Some(1_000), Some(2_000)]
        );
        assert!(striche_im_zeitfenster(&striche, 3_001, 9_000).is_empty());
        assert!(striche_im_zeitfenster(&striche, 3_000, 1_000).is_empty());
    }
}
