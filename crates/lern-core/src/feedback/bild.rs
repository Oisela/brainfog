//! The learner's own pictures in a feedback, for example a screenshot of another program as a
//! model. The file extension says nothing: the kind and the width are read from the bytes. No
//! image library, because only the headers matter and nothing here is ever decoded.

use std::path::Path;

use super::PNG_SIGNATURE;

/// More pictures than this are dropped with a hint.
pub const ANHAENGE_MAX: usize = 4;
/// Wider than the screenshot on purpose: such a picture *is* the message, and small text from
/// another program must stay readable. It costs no sync, the folder stays out of Git.
pub const ANHANG_MAX_BREITE: u32 = 1920;
pub const ANHANG_MAX_BYTES: usize = 2 * 1024 * 1024;
/// Largest file that is read at all. Between this and `ANHANG_MAX_BYTES` the page scales it down.
pub const ANHANG_ROH_MAX_BYTES: u64 = 32 * 1024 * 1024;

const NICHT_ERLAUBT: &str = "nur PNG, JPG oder WebP";

/// The kinds of picture a feedback takes, recognized by their first bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bildart {
    Png,
    Jpg,
    Webp,
}

impl Bildart {
    pub fn aus_bytes(b: &[u8]) -> Option<Self> {
        if b.starts_with(PNG_SIGNATURE) {
            Some(Self::Png)
        } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
            Some(Self::Jpg)
        } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }

    pub fn endung(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpg => "jpg",
            Self::Webp => "webp",
        }
    }

    pub fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpg => "image/jpeg",
            Self::Webp => "image/webp",
        }
    }

    fn breite(self, b: &[u8]) -> Option<u32> {
        match self {
            Self::Png => png_breite(b),
            Self::Jpg => jpg_breite(b),
            Self::Webp => webp_breite(b),
        }
    }
}

/// The kind of the picture if it is within the limits, else a short German reason.
pub fn pruefe_anhang(bytes: &[u8]) -> Result<Bildart, String> {
    let art = Bildart::aus_bytes(bytes).ok_or(NICHT_ERLAUBT)?;
    if bytes.len() > ANHANG_MAX_BYTES {
        return Err(format!(
            "zu groß ({} KB, höchstens {} KB)",
            bytes.len() / 1024,
            ANHANG_MAX_BYTES / 1024
        ));
    }
    let breite = art
        .breite(bytes)
        .filter(|b| *b > 0)
        .ok_or("Bild ist beschädigt")?;
    if breite > ANHANG_MAX_BREITE {
        return Err(format!(
            "{breite} px breit, höchstens {ANHANG_MAX_BREITE} px"
        ));
    }
    Ok(art)
}

/// Reads a file the learner dragged into the window. Only the kind is checked here: a file over
/// the limits is still fine, the page scales it down and `pruefe_anhang` has the last word.
pub fn lies_bilddatei(pfad: &Path) -> Result<(Bildart, Vec<u8>), String> {
    let meta = std::fs::metadata(pfad).map_err(|_| "Datei nicht lesbar".to_string())?;
    if !meta.is_file() {
        return Err(NICHT_ERLAUBT.into());
    }
    if meta.len() > ANHANG_ROH_MAX_BYTES {
        return Err(format!(
            "zu groß (höchstens {} MB)",
            ANHANG_ROH_MAX_BYTES / (1024 * 1024)
        ));
    }
    let bytes = std::fs::read(pfad).map_err(|_| "Datei nicht lesbar".to_string())?;
    let art = Bildart::aus_bytes(&bytes).ok_or(NICHT_ERLAUBT)?;
    Ok((art, bytes))
}

fn u16_be(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?])))
}

/// The first chunk of every PNG is IHDR: length (4), type (4), width (4), height (4).
pub(super) fn png_breite(b: &[u8]) -> Option<u32> {
    if b.len() < 24 || !b.starts_with(PNG_SIGNATURE) || &b[12..16] != b"IHDR" {
        return None;
    }
    Some(u32::from_be_bytes([b[16], b[17], b[18], b[19]]))
}

/// Walks the JPEG segments up to the frame header (SOF), which holds the size.
fn jpg_breite(b: &[u8]) -> Option<u32> {
    let mut i = 2;
    loop {
        if *b.get(i)? != 0xFF {
            return None;
        }
        // Any number of 0xFF may pad before a marker.
        while *b.get(i + 1)? == 0xFF {
            i += 1;
        }
        let marker = *b.get(i + 1)?;
        i += 2;
        match marker {
            // Standalone markers have no length.
            0x01 | 0xD0..=0xD8 => continue,
            // End of image or start of the scan: no frame header came first.
            0xD9 | 0xDA => return None,
            // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range.
            0xC0..=0xCF if !matches!(marker, 0xC4 | 0xC8 | 0xCC) => {
                // Length (2), precision (1), height (2), width (2).
                return u16_be(b, i + 5);
            }
            _ => {}
        }
        let laenge = u16_be(b, i)? as usize;
        if laenge < 2 {
            return None;
        }
        i += laenge;
    }
}

/// The first chunk after the RIFF header tells the flavor; each keeps the width elsewhere.
fn webp_breite(b: &[u8]) -> Option<u32> {
    match b.get(12..16)? {
        // Lossy: chunk header (8), frame tag (3), start code (3), 14 bits of width.
        b"VP8 " => {
            if b.get(23..26)? != [0x9D, 0x01, 0x2A] {
                return None;
            }
            Some(u32::from(*b.get(26)?) | (u32::from(*b.get(27)?) & 0x3F) << 8)
        }
        // Lossless: chunk header (8), signature (1), 14 bits of width minus one.
        b"VP8L" => {
            if *b.get(20)? != 0x2F {
                return None;
            }
            Some((u32::from(*b.get(21)?) | (u32::from(*b.get(22)?) & 0x3F) << 8) + 1)
        }
        // Extended: chunk header (8), flags (4), 24 bits of canvas width minus one.
        b"VP8X" => {
            let w = b.get(24..27)?;
            Some((u32::from(w[0]) | u32::from(w[1]) << 8 | u32::from(w[2]) << 16) + 1)
        }
        _ => None,
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn png(breite: u32) -> Vec<u8> {
        let mut v = PNG_SIGNATURE.to_vec();
        v.extend_from_slice(&13u32.to_be_bytes());
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&breite.to_be_bytes());
        v.extend_from_slice(&600u32.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        v
    }

    /// SOI, an APP0 segment and padding that must be skipped, then a baseline frame header.
    pub fn jpg(breite: u16) -> Vec<u8> {
        let mut v = vec![
            0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0xAA, 0xBB, 0xFF, 0xFF, 0xC0,
        ];
        v.extend_from_slice(&[0x00, 0x11, 8]);
        v.extend_from_slice(&600u16.to_be_bytes());
        v.extend_from_slice(&breite.to_be_bytes());
        v.extend_from_slice(&[3; 12]);
        v
    }

    fn riff(chunk: &[u8], rest: &[u8]) -> Vec<u8> {
        let mut v = b"RIFF\0\0\0\0WEBP".to_vec();
        v.extend_from_slice(chunk);
        v.extend_from_slice(&[0; 4]);
        v.extend_from_slice(rest);
        v
    }

    pub fn webp(breite: u16) -> Vec<u8> {
        let [lo, hi] = breite.to_le_bytes();
        riff(b"VP8 ", &[0, 0, 0, 0x9D, 0x01, 0x2A, lo, hi, 0x58, 0x02])
    }

    fn webp_verlustfrei(breite: u16) -> Vec<u8> {
        let [lo, hi] = (breite - 1).to_le_bytes();
        riff(b"VP8L", &[0x2F, lo, hi, 0, 0])
    }

    fn webp_erweitert(breite: u32) -> Vec<u8> {
        let w = (breite - 1).to_le_bytes();
        riff(b"VP8X", &[0, 0, 0, 0, w[0], w[1], w[2], 0, 0, 0])
    }

    #[test]
    fn accepts_the_three_kinds_and_reads_their_width() {
        assert_eq!(pruefe_anhang(&png(1920)), Ok(Bildart::Png));
        assert_eq!(pruefe_anhang(&jpg(1920)), Ok(Bildart::Jpg));
        assert_eq!(pruefe_anhang(&webp(1920)), Ok(Bildart::Webp));
        assert_eq!(pruefe_anhang(&webp_verlustfrei(1920)), Ok(Bildart::Webp));
        assert_eq!(pruefe_anhang(&webp_erweitert(1920)), Ok(Bildart::Webp));
        for zu_breit in [
            png(1921),
            jpg(1921),
            webp(1921),
            webp_verlustfrei(1921),
            webp_erweitert(1921),
        ] {
            let grund = pruefe_anhang(&zu_breit).unwrap_err();
            assert_eq!(grund, "1921 px breit, höchstens 1920 px");
        }
    }

    #[test]
    fn the_bytes_decide_not_the_name() {
        for falsch in [
            b"GIF89a................".as_slice(),
            b"<svg xmlns='http://www.w3.org/2000/svg'/>",
            b"BM................",
            b"%PDF-1.7",
            b"",
        ] {
            assert_eq!(pruefe_anhang(falsch).unwrap_err(), NICHT_ERLAUBT);
        }
    }

    #[test]
    fn a_broken_header_is_refused_without_panicking() {
        let broken = "Bild ist beschädigt";
        for art in [png(800), jpg(800), webp(800), webp_erweitert(800)] {
            let marke = Bildart::aus_bytes(&art).unwrap();
            // Every prefix of a valid header: nothing may read past the end.
            for n in 0..art.len() {
                let kurz = &art[..n];
                if Bildart::aus_bytes(kurz) == Some(marke) && marke.breite(kurz).is_none() {
                    assert_eq!(pruefe_anhang(kurz).unwrap_err(), broken);
                }
            }
        }
        assert_eq!(pruefe_anhang(&png(0)).unwrap_err(), broken);
        // A JPEG whose scan starts before any frame header, and one with a length of 0.
        assert_eq!(
            pruefe_anhang(&[0xFF, 0xD8, 0xFF, 0xDA, 0, 2]).unwrap_err(),
            broken
        );
        assert_eq!(
            pruefe_anhang(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0xFF]).unwrap_err(),
            broken
        );
        assert_eq!(pruefe_anhang(&riff(b"ICCP", &[0; 20])).unwrap_err(), broken);
    }

    #[test]
    fn too_many_bytes_are_refused_with_the_limit() {
        let mut gross = png(800);
        gross.resize(ANHANG_MAX_BYTES, 0);
        assert!(pruefe_anhang(&gross).is_ok());
        gross.push(0);
        assert_eq!(
            pruefe_anhang(&gross).unwrap_err(),
            "zu groß (2048 KB, höchstens 2048 KB)"
        );
    }

    #[test]
    fn a_dragged_file_only_has_to_be_of_an_allowed_kind() {
        let d = tempfile::tempdir().unwrap();
        // Too wide and too large for a feedback: the page will scale this one.
        let gross = d.path().join("gross.bild");
        let mut bytes = png(4000);
        bytes.resize(ANHANG_MAX_BYTES + 1, 0);
        std::fs::write(&gross, &bytes).unwrap();
        assert_eq!(lies_bilddatei(&gross), Ok((Bildart::Png, bytes)));

        let text = d.path().join("notiz.png");
        std::fs::write(&text, "kein Bild").unwrap();
        assert_eq!(lies_bilddatei(&text).unwrap_err(), NICHT_ERLAUBT);
        assert_eq!(lies_bilddatei(d.path()).unwrap_err(), NICHT_ERLAUBT);
        assert_eq!(
            lies_bilddatei(&d.path().join("fehlt.png")).unwrap_err(),
            "Datei nicht lesbar"
        );

        let riesig = d.path().join("riesig.png");
        let datei = std::fs::File::create(&riesig).unwrap();
        datei.set_len(ANHANG_ROH_MAX_BYTES + 1).unwrap();
        assert_eq!(
            lies_bilddatei(&riesig).unwrap_err(),
            "zu groß (höchstens 32 MB)"
        );
    }
}
