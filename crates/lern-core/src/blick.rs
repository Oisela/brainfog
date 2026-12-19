//! Shared vision core for camera whiteboard tutor and live writing (0.9, B0).
//!
//! Pure Rust on top of the existing `image` crate (no OpenCV, no extra dependencies):
//! 4-point projective rectification, local white-point normalization for whiteboard markers,
//! motion/stability filtering, diff cropping with margin and 1568 px scaling, rate/cost guard,
//! and text-only metadata logging. Raw frames are never persisted in Git.

use std::collections::VecDeque;
use std::io::Cursor;
use std::path::PathBuf;

use chrono::{DateTime, Duration, FixedOffset, SecondsFormat};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::{self, FilterType};
pub use image::RgbImage;
use image::{ImageFormat, ImageReader, Limits, Rgb};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::atomic::write_atomic;
use crate::error::{Error, Result};
use crate::handschrift::{MAX_BYTES, MAX_KANTE};
use crate::log;
use crate::vault::{Vault, LOCAL_DIR};

/// Maximum output edge allowed for rectification to guard memory against hostile dimensions.
const MAX_ZIEL_KANTE: u32 = 8000;
/// Default margin (in pixels) added around a cropped diff region.
pub const STANDARD_RAND: u32 = 40;
/// Default per-channel pixel difference threshold to ignore sensor/JPEG noise.
pub const STANDARD_PIXEL_SCHWELLE: u8 = 32;
/// Tile size (in pixels) for local white-point estimation on whiteboards.
const WEISS_KACHEL: u32 = 32;
/// Minimum local white denominator so dark/occluded tiles do not amplify sensor noise.
const MIN_WEISSPUNKT: f32 = 32.0;
const LOG_ORDNER: &str = "handschrift";

/// Four corners `[x, y]` in source pixel coordinates: top-left, top-right, bottom-right, bottom-left.
pub type Ecken = [[f64; 2]; 4];

/// Inverts a 3×3 matrix; returns `None` if singular or non-finite.
pub fn invertiere_3x3(m: &[[f64; 3]; 3]) -> Option<[[f64; 3]; 3]> {
    let c00 = m[1][1] * m[2][2] - m[1][2] * m[2][1];
    let c01 = m[1][2] * m[2][0] - m[1][0] * m[2][2];
    let c02 = m[1][0] * m[2][1] - m[1][1] * m[2][0];
    let det = m[0][0] * c00 + m[0][1] * c01 + m[0][2] * c02;
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let inv = 1.0 / det;
    let out = [
        [
            c00 * inv,
            (m[0][2] * m[2][1] - m[0][1] * m[2][2]) * inv,
            (m[0][1] * m[1][2] - m[0][2] * m[1][1]) * inv,
        ],
        [
            c01 * inv,
            (m[0][0] * m[2][2] - m[0][2] * m[2][0]) * inv,
            (m[0][2] * m[1][0] - m[0][0] * m[1][2]) * inv,
        ],
        [
            c02 * inv,
            (m[0][1] * m[2][0] - m[0][0] * m[2][1]) * inv,
            (m[0][0] * m[1][1] - m[0][1] * m[1][0]) * inv,
        ],
    ];
    out.iter().flatten().all(|v| v.is_finite()).then_some(out)
}

fn mul_3x3(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut out = [[0.0; 3]; 3];
    for r in 0..3 {
        for c in 0..3 {
            out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
        }
    }
    out
}

/// Projective map from the unit square `[(0,0), (1,0), (1,1), (0,1)]` to `quad`.
fn einheitsquadrat_zu_viereck(quad: Ecken) -> Option<[[f64; 3]; 3]> {
    let turns: [f64; 4] = std::array::from_fn(|i| {
        let [ax, ay] = quad[i];
        let [bx, by] = quad[(i + 1) % 4];
        let [cx, cy] = quad[(i + 2) % 4];
        (bx - ax) * (cy - by) - (by - ay) * (cx - bx)
    });
    // Crossed or concave corners can put the projection's pole inside the unit square.
    if !turns.iter().all(|turn| {
        turn.is_finite() && *turn != 0.0 && turn.is_sign_positive() == turns[0].is_sign_positive()
    }) {
        return None;
    }
    let [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
    let dx1 = x1 - x2;
    let dx2 = x3 - x2;
    let sx = x0 - x1 + x2 - x3;
    let dy1 = y1 - y2;
    let dy2 = y3 - y2;
    let sy = y0 - y1 + y2 - y3;
    let det = dx1 * dy2 - dx2 * dy1;
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let g = (sx * dy2 - sy * dx2) / det;
    let h = (dx1 * sy - dy1 * sx) / det;
    let m = [
        [x1 - x0 + g * x1, x3 - x0 + h * x3, x0],
        [y1 - y0 + g * y1, y3 - y0 + h * y3, y0],
        [g, h, 1.0],
    ];
    // Rejects collinear corners where the projective matrix itself would be singular.
    invertiere_3x3(&m)?;
    Some(m)
}

/// Computes the 3×3 homography `H` mapping `quelle[i]` to `ziel[i]` for all 4 corners.
/// Both sets of corners must describe convex quadrilaterals in perimeter order.
pub fn homographie(quelle: Ecken, ziel: Ecken) -> Option<[[f64; 3]; 3]> {
    let m_q = einheitsquadrat_zu_viereck(quelle)?;
    let m_z = einheitsquadrat_zu_viereck(ziel)?;
    let inv_q = invertiere_3x3(&m_q)?;
    Some(mul_3x3(&m_z, &inv_q))
}

/// Applies a 3×3 homography to `[x, y]`; returns `None` on the line at infinity (`w == 0`).
pub fn projiziere(h: &[[f64; 3]; 3], [x, y]: [f64; 2]) -> Option<[f64; 2]> {
    let w = h[2][0] * x + h[2][1] * y + h[2][2];
    if !w.is_finite() || w.abs() < 1e-12 {
        return None;
    }
    let px = (h[0][0] * x + h[0][1] * y + h[0][2]) / w;
    let py = (h[1][0] * x + h[1][1] * y + h[1][2]) / w;
    (px.is_finite() && py.is_finite()).then_some([px, py])
}

/// Estimates natural output dimensions `(width, height)` from the 4 quad edge lengths,
/// scaled down so the longest edge is at most `max_kante`.
pub fn zielgroesse(ecken: Ecken, max_kante: u32) -> Result<(u32, u32)> {
    if !(2..=MAX_ZIEL_KANTE).contains(&max_kante) {
        return Err(Error::Rejected(format!(
            "Zielkante muss zwischen 2 und {MAX_ZIEL_KANTE} liegen."
        )));
    }
    if !ecken.iter().flatten().all(|v| v.is_finite()) {
        return Err(Error::Rejected("Ungültige Rahmen-Koordinaten.".into()));
    }
    let dist = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).hypot(a[1] - b[1]);
    let breite = dist(ecken[0], ecken[1]).max(dist(ecken[3], ecken[2]));
    let hoehe = dist(ecken[0], ecken[3]).max(dist(ecken[1], ecken[2]));
    if breite < 2.0 || hoehe < 2.0 {
        return Err(Error::Rejected("Rahmen ist zu klein zum Entzerren.".into()));
    }
    let lang = breite.max(hoehe);
    let faktor = (f64::from(max_kante) / lang).min(1.0);
    let b = (breite * faktor).round().max(2.0) as u32;
    let h = (hoehe * faktor).round().max(2.0) as u32;
    Ok((b, h))
}

/// Rectifies the perspective quad `ecken` (TL, TR, BR, BL) from `bild` into a `ziel_b × ziel_h`
/// RGB image using inverse homography and bilinear interpolation.
pub fn entzerren(bild: &RgbImage, ecken: Ecken, ziel_b: u32, ziel_h: u32) -> Result<RgbImage> {
    if bild.width() == 0 || bild.height() == 0 {
        return Err(Error::Rejected("Leeres Quellbild.".into()));
    }
    if !(2..=MAX_ZIEL_KANTE).contains(&ziel_b) || !(2..=MAX_ZIEL_KANTE).contains(&ziel_h) {
        return Err(Error::Rejected(format!(
            "Zielgröße muss zwischen 2 und {MAX_ZIEL_KANTE} Pixeln liegen."
        )));
    }
    let max_u = f64::from(ziel_b - 1);
    let max_v = f64::from(ziel_h - 1);
    let ziel_ecken: Ecken = [[0.0, 0.0], [max_u, 0.0], [max_u, max_v], [0.0, max_v]];
    let h_inv = homographie(ziel_ecken, ecken)
        .ok_or_else(|| Error::Rejected("Ungültiger 4-Ecken-Rahmen (degeneriert).".into()))?;

    let mut out = RgbImage::new(ziel_b, ziel_h);
    let max_x = f64::from(bild.width() - 1);
    let max_y = f64::from(bild.height() - 1);
    for y in 0..ziel_h {
        let fy = f64::from(y);
        for x in 0..ziel_b {
            let px = match projiziere(&h_inv, [f64::from(x), fy]) {
                Some([sx, sy]) => bilinear_rgb(bild, sx, sy, max_x, max_y),
                None => Rgb([255, 255, 255]),
            };
            out.put_pixel(x, y, px);
        }
    }
    Ok(out)
}

fn bilinear_rgb(bild: &RgbImage, sx: f64, sy: f64, max_x: f64, max_y: f64) -> Rgb<u8> {
    // Allow tiny floating-point overshoot at exact corner coordinates so edges never turn blank.
    const EPS: f64 = 1e-6;
    if sx < -EPS || sy < -EPS || sx > max_x + EPS || sy > max_y + EPS {
        return Rgb([255, 255, 255]);
    }
    let sx = sx.clamp(0.0, max_x);
    let sy = sy.clamp(0.0, max_y);
    let x0 = sx.floor() as u32;
    let y0 = sy.floor() as u32;
    let x1 = (x0 + 1).min(bild.width() - 1);
    let y1 = (y0 + 1).min(bild.height() - 1);
    let fx = sx - f64::from(x0);
    let fy = sy - f64::from(y0);

    let p00 = bild.get_pixel(x0, y0).0;
    let p10 = bild.get_pixel(x1, y0).0;
    let p01 = bild.get_pixel(x0, y1).0;
    let p11 = bild.get_pixel(x1, y1).0;

    let w00 = (1.0 - fx) * (1.0 - fy);
    let w10 = fx * (1.0 - fy);
    let w01 = (1.0 - fx) * fy;
    let w11 = fx * fy;

    let mut rgb = [0u8; 3];
    for c in 0..3 {
        let v = w00 * f64::from(p00[c])
            + w10 * f64::from(p10[c])
            + w01 * f64::from(p01[c])
            + w11 * f64::from(p11[c]);
        rgb[c] = v.round().clamp(0.0, 255.0) as u8;
    }
    Rgb(rgb)
}

/// Local white-point normalization for whiteboard markers: estimates the local background
/// brightness per tile (90th percentile per RGB channel) and divides out uneven lighting while
/// preserving marker ink and colors.
pub fn weissabgleich(bild: &RgbImage) -> RgbImage {
    let (b, h) = bild.dimensions();
    if b == 0 || h == 0 {
        return bild.clone();
    }
    let gx = b.div_ceil(WEISS_KACHEL) as usize;
    let gy = h.div_ceil(WEISS_KACHEL) as usize;
    let mut gitter = vec![[255.0f32; 3]; gx * gy];
    let mut werte = Vec::with_capacity((WEISS_KACHEL * WEISS_KACHEL) as usize);

    for ty in 0..gy {
        let y0 = (ty as u32) * WEISS_KACHEL;
        let y1 = (y0 + WEISS_KACHEL).min(h);
        for tx in 0..gx {
            let x0 = (tx as u32) * WEISS_KACHEL;
            let x1 = (x0 + WEISS_KACHEL).min(b);
            let mut weiss = [255.0f32; 3];
            for (c, slot) in weiss.iter_mut().enumerate() {
                werte.clear();
                for y in y0..y1 {
                    for x in x0..x1 {
                        werte.push(bild.get_pixel(x, y).0[c]);
                    }
                }
                let idx = (werte.len() * 9 / 10).min(werte.len().saturating_sub(1));
                let (_, nth, _) = werte.select_nth_unstable(idx);
                *slot = f32::from(*nth).max(MIN_WEISSPUNKT);
            }
            gitter[ty * gx + tx] = weiss;
        }
    }

    let mut out = RgbImage::new(b, h);
    let kachel = WEISS_KACHEL as f32;
    for y in 0..h {
        let fy = (y as f32 + 0.5) / kachel - 0.5;
        let y0 = fy.floor().max(0.0) as usize;
        let y1 = (y0 + 1).min(gy - 1);
        let wy = (fy - y0 as f32).clamp(0.0, 1.0);
        for x in 0..b {
            let fx = (x as f32 + 0.5) / kachel - 0.5;
            let x0 = fx.floor().max(0.0) as usize;
            let x1 = (x0 + 1).min(gx - 1);
            let wx = (fx - x0 as f32).clamp(0.0, 1.0);

            let c00 = gitter[y0 * gx + x0];
            let c10 = gitter[y0 * gx + x1];
            let c01 = gitter[y1 * gx + x0];
            let c11 = gitter[y1 * gx + x1];

            let p = bild.get_pixel(x, y).0;
            let mut rgb = [0u8; 3];
            for c in 0..3 {
                let top = c00[c] * (1.0 - wx) + c10[c] * wx;
                let bot = c01[c] * (1.0 - wx) + c11[c] * wx;
                let lokal_weiss = (top * (1.0 - wy) + bot * wy).max(MIN_WEISSPUNKT);
                rgb[c] = (f32::from(p[c]) * 255.0 / lokal_weiss)
                    .round()
                    .clamp(0.0, 255.0) as u8;
            }
            out.put_pixel(x, y, Rgb(rgb));
        }
    }
    out
}

/// Fraction of pixels (`0.0..=1.0`) whose max RGB channel difference exceeds `schwelle`.
/// Returns `1.0` if dimensions differ (e.g. window resized) and `0.0` for empty images.
pub fn diff_anteil(a: &RgbImage, b: &RgbImage, schwelle: u8) -> f32 {
    if a.dimensions() != b.dimensions() {
        return 1.0;
    }
    let gesamt = (a.width() as usize) * (a.height() as usize);
    if gesamt == 0 {
        return 0.0;
    }
    let geaendert = a
        .as_raw()
        .as_chunks::<3>()
        .0
        .iter()
        .zip(b.as_raw().as_chunks::<3>().0.iter())
        .filter(|(pa, pb)| {
            pa[0].abs_diff(pb[0]) > schwelle
                || pa[1].abs_diff(pb[1]) > schwelle
                || pa[2].abs_diff(pb[2]) > schwelle
        })
        .count();
    geaendert as f32 / gesamt as f32
}

/// Bounding box `[x0, y0, x1, y1]` (inclusive) of all pixels that differ by more than `schwelle`
/// on any RGB channel. Without `alt`, compares against a white background (`255, 255, 255`).
/// When the dimensions change, the entire new frame is the changed region.
pub fn diff_bereich(alt: Option<&RgbImage>, neu: &RgbImage, schwelle: u8) -> Option<[u32; 4]> {
    let (width, height) = neu.dimensions();
    if width == 0 || height == 0 {
        return None;
    }
    if alt.is_some_and(|previous| previous.dimensions() != (width, height)) {
        return Some([0, 0, width - 1, height - 1]);
    }
    let breite = width as usize;
    let alt_chunks = alt.map(|a| a.as_raw().as_chunks::<3>().0);
    let mut r: Option<[u32; 4]> = None;
    for (i, p) in neu.as_raw().as_chunks::<3>().0.iter().enumerate() {
        let vorher = alt_chunks
            .and_then(|c| c.get(i))
            .unwrap_or(&[255, 255, 255]);
        if p[0].abs_diff(vorher[0]) > schwelle
            || p[1].abs_diff(vorher[1]) > schwelle
            || p[2].abs_diff(vorher[2]) > schwelle
        {
            let (x, y) = ((i % breite) as u32, (i / breite) as u32);
            r = Some(match r {
                None => [x, y, x, y],
                Some([x0, y0, x1, y1]) => [x0.min(x), y0.min(y), x1.max(x), y1.max(y)],
            });
        }
    }
    r
}

/// Crops `bild` to `[x0, y0, x1, y1]` expanded by `rand` pixels on all sides, clamped to bounds.
pub fn zuschneiden(bild: &RgbImage, [x0, y0, x1, y1]: [u32; 4], rand: u32) -> RgbImage {
    let (b, h) = bild.dimensions();
    if b == 0 || h == 0 {
        return bild.clone();
    }
    let x = x0.min(b - 1).saturating_sub(rand);
    let y = y0.min(h - 1).saturating_sub(rand);
    let ende_x = x1.saturating_add(rand).saturating_add(1).min(b).max(x + 1);
    let ende_y = y1.saturating_add(rand).saturating_add(1).min(h).max(y + 1);
    imageops::crop_imm(bild, x, y, ende_x - x, ende_y - y).to_image()
}

/// Scales `bild` down so its longest edge is at most `max_kante` (never upscales).
pub fn skalieren(bild: RgbImage, max_kante: u32) -> RgbImage {
    let max_kante = max_kante.max(1);
    let (b, h) = bild.dimensions();
    let lang = b.max(h);
    if lang <= max_kante {
        return bild;
    }
    let skaliert = |x: u32| ((u64::from(x) * u64::from(max_kante) / u64::from(lang)) as u32).max(1);
    imageops::resize(&bild, skaliert(b), skaliert(h), FilterType::Triangle)
}

/// Crops the changed region (plus `rand`) and scales the result to at most [`MAX_KANTE`] (1568 px).
pub fn ausschnitt_1568(bild: &RgbImage, rechteck: [u32; 4], rand: u32) -> RgbImage {
    skalieren(zuschneiden(bild, rechteck, rand), MAX_KANTE)
}

/// Human-readable German area label for the log line (matches `handschrift.rs`).
pub fn bereich_text(rechteck: Option<[u32; 4]>, hoehe: u32) -> &'static str {
    let Some([_, y0, _, y1]) = rechteck else {
        return "ganze Fläche";
    };
    if hoehe == 0 || (y1.saturating_sub(y0) + 1) * 10 > hoehe * 6 {
        return "große Teile";
    }
    match (y0 + y1) / 2 * 3 / hoehe.max(1) {
        0 => "oberer Bereich",
        1 => "mittlerer Bereich",
        _ => "unterer Bereich",
    }
}

/// Encodes an RGB image as PNG bytes.
pub fn als_png(bild: &RgbImage) -> Result<Vec<u8>> {
    let mut out = Cursor::new(Vec::new());
    bild.write_to(&mut out, ImageFormat::Png)
        .map_err(|e| Error::Rejected(format!("PNG schreiben: {e}")))?;
    Ok(out.into_inner())
}

/// Encodes an RGB image as JPEG bytes (e.g. for `LiveSender::sende_bild`).
pub fn als_jpeg(bild: &RgbImage, qualitaet: u8) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut out, qualitaet.clamp(1, 100));
    enc.encode_image(bild)
        .map_err(|e| Error::Rejected(format!("JPEG schreiben: {e}")))?;
    Ok(out)
}

/// Thresholds for [`StabilitaetsFilter`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct FilterKonfig {
    /// Per-channel delta above which a pixel counts as changed.
    pub pixel_schwelle: u8,
    /// `diff(t, t-1) < bewegungs_schwelle` counts as calm (no hand/person moving).
    pub bewegungs_schwelle: f32,
    /// `diff(t, zuletzt_gesendet) > neu_schwelle` counts as genuinely new content.
    pub neu_schwelle: f32,
    /// Consecutive calm frames required before triggering.
    pub stabile_frames: u32,
}

impl Default for FilterKonfig {
    fn default() -> Self {
        Self {
            pixel_schwelle: STANDARD_PIXEL_SCHWELLE,
            bewegungs_schwelle: 0.005,
            neu_schwelle: 0.01,
            stabile_frames: 3,
        }
    }
}

/// Result of feeding one frame into [`StabilitaetsFilter`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum FilterZustand {
    /// Motion detected between consecutive frames (`diff(t, t-1) >= bewegungs_schwelle`).
    Bewegung { diff: f32 },
    /// Frame is calm, waiting for `stabile_frames` consecutive calm frames.
    Wartet { ruhig_seit: u32, noetig: u32 },
    /// Calm, but not enough new content compared to the last sent frame.
    Unveraendert { diff: f32 },
    /// Calm for `N` frames AND enough new content compared to the last sent frame.
    Bereit {
        diff: f32,
        bereich: Option<[u32; 4]>,
    },
}

/// Motion and stability filter: only triggers once the frame stays calm across `N` consecutive
/// frames (`diff(t, t-1) < bewegungs_schwelle`) AND differs enough from the last sent frame
/// (`diff(t, zuletzt_gesendet) > neu_schwelle`).
#[derive(Debug, Clone)]
pub struct StabilitaetsFilter {
    konfig: FilterKonfig,
    letzter_frame: Option<RgbImage>,
    zuletzt_gesendet: Option<RgbImage>,
    ruhig_zaehler: u32,
}

impl StabilitaetsFilter {
    pub fn neu(konfig: FilterKonfig) -> Self {
        Self {
            konfig,
            letzter_frame: None,
            zuletzt_gesendet: None,
            ruhig_zaehler: 0,
        }
    }

    pub fn pruefen(&mut self, frame: &RgbImage) -> FilterZustand {
        let noetig = self.konfig.stabile_frames.max(1);
        if let Some(prev) = &self.letzter_frame {
            let d_prev = diff_anteil(prev, frame, self.konfig.pixel_schwelle);
            if d_prev >= self.konfig.bewegungs_schwelle {
                self.ruhig_zaehler = 0;
                self.letzter_frame = Some(frame.clone());
                return FilterZustand::Bewegung { diff: d_prev };
            }
            self.ruhig_zaehler = self.ruhig_zaehler.saturating_add(1);
        } else {
            self.ruhig_zaehler = 1;
        }
        self.letzter_frame = Some(frame.clone());

        if self.ruhig_zaehler < noetig {
            return FilterZustand::Wartet {
                ruhig_seit: self.ruhig_zaehler,
                noetig,
            };
        }

        match &self.zuletzt_gesendet {
            None => FilterZustand::Bereit {
                diff: 1.0,
                bereich: diff_bereich(None, frame, self.konfig.pixel_schwelle),
            },
            Some(gesendet) => {
                let d_neu = diff_anteil(gesendet, frame, self.konfig.pixel_schwelle);
                if d_neu > self.konfig.neu_schwelle {
                    FilterZustand::Bereit {
                        diff: d_neu,
                        bereich: diff_bereich(Some(gesendet), frame, self.konfig.pixel_schwelle),
                    }
                } else {
                    FilterZustand::Unveraendert { diff: d_neu }
                }
            }
        }
    }

    /// Records `frame` as the baseline that was just sent to the tutor.
    pub fn markiere_gesendet(&mut self, frame: RgbImage) {
        self.letzter_frame = Some(frame.clone());
        self.zuletzt_gesendet = Some(frame);
    }

    pub fn zuruecksetzen(&mut self) {
        self.letzter_frame = None;
        self.zuletzt_gesendet = None;
        self.ruhig_zaehler = 0;
    }
}

/// Rate and session-cost limits for automatic vision triggers.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct TaktKonfig {
    /// Minimum seconds between two automatic sends.
    pub mindestabstand_s: u64,
    /// Maximum sends within a rolling 60-minute window (`0` = unlimited).
    pub max_pro_stunde: u32,
    /// Maximum cumulative USD cost for this session (`None` = no session cap).
    pub max_kosten_usd: Option<f64>,
}

impl Default for TaktKonfig {
    fn default() -> Self {
        Self {
            mindestabstand_s: 15,
            max_pro_stunde: 60,
            max_kosten_usd: Some(1.0),
        }
    }
}

/// Decision of [`TaktWaechter::pruefen`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TaktEntscheidung {
    Erlaubt,
    ZuFrueh { warte_s: u64 },
    StundenlimitErreicht { gesendet: u32, max: u32 },
    KostenlimitErreicht { verbraucht_usd: f64, max_usd: f64 },
}

/// Deterministic rate and cost guard (takes explicit timestamps for testability).
#[derive(Debug, Clone)]
pub struct TaktWaechter {
    konfig: TaktKonfig,
    gesendet: VecDeque<DateTime<FixedOffset>>,
    verbraucht_usd: f64,
}

impl TaktWaechter {
    pub fn neu(konfig: TaktKonfig) -> Self {
        Self {
            konfig,
            gesendet: VecDeque::new(),
            verbraucht_usd: 0.0,
        }
    }

    pub fn pruefen(
        &self,
        jetzt: DateTime<FixedOffset>,
        naechste_kosten_usd: f64,
    ) -> TaktEntscheidung {
        if let Some(max_usd) = self.konfig.max_kosten_usd {
            let ungueltig = !max_usd.is_finite()
                || !self.verbraucht_usd.is_finite()
                || !naechste_kosten_usd.is_finite()
                || naechste_kosten_usd < 0.0;
            let gesamt = self.verbraucht_usd + naechste_kosten_usd;
            if ungueltig || gesamt > max_usd + 1e-12 {
                return TaktEntscheidung::KostenlimitErreicht {
                    verbraucht_usd: self.verbraucht_usd,
                    max_usd,
                };
            }
        }
        if let Some(&letzte) = self.gesendet.back() {
            let vergangen = jetzt.signed_duration_since(letzte).num_seconds();
            let abstand = self.konfig.mindestabstand_s as i64;
            if vergangen < abstand {
                return TaktEntscheidung::ZuFrueh {
                    warte_s: (abstand - vergangen).max(1) as u64,
                };
            }
        }
        if self.konfig.max_pro_stunde > 0 {
            let anzahl = self.anzahl_letzte_stunde(jetzt);
            if anzahl >= self.konfig.max_pro_stunde {
                return TaktEntscheidung::StundenlimitErreicht {
                    gesendet: anzahl,
                    max: self.konfig.max_pro_stunde,
                };
            }
        }
        TaktEntscheidung::Erlaubt
    }

    /// Records a completed send and prunes timestamps older than one hour.
    pub fn verbuchen(&mut self, jetzt: DateTime<FixedOffset>, kosten_usd: f64) {
        let grenze = jetzt - Duration::hours(1);
        while self.gesendet.front().is_some_and(|t| *t <= grenze) {
            self.gesendet.pop_front();
        }
        self.gesendet.push_back(jetzt);
        if kosten_usd.is_finite() && kosten_usd > 0.0 {
            self.verbraucht_usd += kosten_usd;
        }
    }

    pub fn verbraucht_usd(&self) -> f64 {
        self.verbraucht_usd
    }

    pub fn anzahl_letzte_stunde(&self, jetzt: DateTime<FixedOffset>) -> u32 {
        let grenze = jetzt - Duration::hours(1);
        self.gesendet.iter().filter(|t| **t > grenze).count() as u32
    }
}

/// Source of a vision frame for metadata logging.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlickQuelle {
    Kamera,
    Fenster,
    Bereich,
    Schreibblatt,
}

impl BlickQuelle {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Kamera => "kamera",
            Self::Fenster => "fenster",
            Self::Bereich => "bereich",
            Self::Schreibblatt => "schreibblatt",
        }
    }

    fn log_art(self) -> &'static str {
        match self {
            Self::Kamera => "kamera_blick",
            Self::Fenster | Self::Bereich | Self::Schreibblatt => "live_blick",
        }
    }
}

/// Text-only metadata logged when a frame is sent; never contains raw image bytes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BlickLogEintrag {
    pub quelle: BlickQuelle,
    pub bereich: String,
    pub breite: u32,
    pub hoehe: u32,
    pub diff_anteil: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kosten_usd: Option<f64>,
}

/// Appends one text-only metadata event to `handschrift/` (append-only JSONL).
pub fn loggen(
    vault: &Vault,
    eintrag: &BlickLogEintrag,
    jetzt: DateTime<FixedOffset>,
) -> Result<PathBuf> {
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    let mut obj = match json!({
        "art": eintrag.quelle.log_art(),
        "t": jetzt.to_rfc3339_opts(SecondsFormat::Secs, false),
        "quelle": eintrag.quelle.as_str(),
        "bereich": eintrag.bereich,
        "breite": eintrag.breite,
        "hoehe": eintrag.hoehe,
        "diff_anteil": (f64::from(eintrag.diff_anteil) * 10_000.0).round() / 10_000.0,
    }) {
        Value::Object(m) => m,
        _ => unreachable!("json! of an object is an object"),
    };
    if let Some(kosten) = eintrag.kosten_usd {
        obj.insert("kosten_usd".into(), json!(kosten));
    }
    log::append(&vault.path(LOG_ORDNER), &geraet, obj)
}

/// Atomically overwrites the single transient preview file `.lern/blick/zuletzt.png`
/// (outside Git, at most 1 file for privacy transparency).
pub fn vorschau_speichern(vault: &Vault, png_bytes: &[u8]) -> Result<PathBuf> {
    let pfad = vault
        .root()
        .join(LOCAL_DIR)
        .join("blick")
        .join("zuletzt.png");
    write_atomic(&pfad, png_bytes)?;
    Ok(pfad)
}

/// Decodes PNG or JPEG bytes into an RGB image with strict size and dimension limits.
pub fn dekodieren(bytes: &[u8]) -> Result<RgbImage> {
    if bytes.is_empty() {
        return Err(Error::Rejected("Leere Bilddaten.".into()));
    }
    if bytes.len() > MAX_BYTES {
        return Err(Error::Rejected("Kamerabild ist größer als 20 MB.".into()));
    }
    let mut leser = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| Error::Rejected(format!("Bildformat nicht erkennbar ({e}).")))?;
    if !matches!(leser.format(), Some(ImageFormat::Png | ImageFormat::Jpeg)) {
        return Err(Error::Rejected(
            "Nur PNG- oder JPEG-Bilder werden unterstützt.".into(),
        ));
    }
    let mut grenzen = Limits::default();
    grenzen.max_image_width = Some(MAX_ZIEL_KANTE);
    grenzen.max_image_height = Some(MAX_ZIEL_KANTE);
    leser.limits(grenzen);
    let bild = leser
        .decode()
        .map_err(|e| Error::Rejected(format!("Kein lesbares PNG oder JPEG ({e}).")))?;
    Ok(bild.to_rgb8())
}

/// Converts normalized corners (`0.0..=1.0`, TL/TR/BR/BL) into pixel coordinates and checks
/// that they describe a convex, non-degenerate quadrilateral.
pub fn normierte_ecken_zu_pixel(normiert: Ecken, breite: u32, hoehe: u32) -> Result<Ecken> {
    if breite < 2 || hoehe < 2 {
        return Err(Error::Rejected("Quellbild ist zu klein.".into()));
    }
    for [x, y] in normiert {
        if !x.is_finite()
            || !y.is_finite()
            || !(0.0..=1.0).contains(&x)
            || !(0.0..=1.0).contains(&y)
        {
            return Err(Error::Rejected(
                "Rahmen-Ecken müssen normiert zwischen 0 und 1 liegen.".into(),
            ));
        }
    }
    let max_x = f64::from(breite - 1);
    let max_y = f64::from(hoehe - 1);
    let px: Ecken = normiert.map(|[x, y]| [x * max_x, y * max_y]);
    if einheitsquadrat_zu_viereck(px).is_none() {
        return Err(Error::Rejected(
            "Die vier Rahmen-Ecken müssen ein konvexes Viereck ohne Überschneidung bilden.".into(),
        ));
    }
    Ok(px)
}

/// Applies clockwise rotation (`0`, `90`, `180`, `270`) and optional horizontal mirroring.
pub fn transformieren(bild: RgbImage, drehung_grad: u16, spiegeln: bool) -> Result<RgbImage> {
    let gedreht = match drehung_grad {
        0 => bild,
        90 => imageops::rotate90(&bild),
        180 => imageops::rotate180(&bild),
        270 => imageops::rotate270(&bild),
        _ => {
            return Err(Error::Rejected(
                "Drehung muss 0, 90, 180 oder 270 Grad sein.".into(),
            ));
        }
    };
    Ok(if spiegeln {
        imageops::flip_horizontal(&gedreht)
    } else {
        gedreht
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn weiss_bild(b: u32, h: u32) -> RgbImage {
        RgbImage::from_pixel(b, h, Rgb([255, 255, 255]))
    }

    fn rechteck_malen(bild: &mut RgbImage, x: u32, y: u32, b: u32, h: u32, farbe: [u8; 3]) {
        for yy in y..(y + h).min(bild.height()) {
            for xx in x..(x + b).min(bild.width()) {
                bild.put_pixel(xx, yy, Rgb(farbe));
            }
        }
    }

    fn zeit(rfc: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(rfc).unwrap()
    }

    #[test]
    fn matrix_inversion_roundtrips_and_rejects_singular() {
        let m = [[2.0, 1.0, 0.5], [0.0, 3.0, -1.0], [1.0, -2.0, 4.0]];
        let inv = invertiere_3x3(&m).unwrap();
        let prod = mul_3x3(&m, &inv);
        for (r, zeile) in prod.iter().enumerate() {
            for (c, &wert) in zeile.iter().enumerate() {
                let soll = if r == c { 1.0 } else { 0.0 };
                assert!((wert - soll).abs() < 1e-10, "prod[{r}][{c}]={wert}");
            }
        }
        let singulaer = [[1.0, 2.0, 3.0], [2.0, 4.0, 6.0], [7.0, 8.0, 9.0]];
        assert!(invertiere_3x3(&singulaer).is_none());
        let nan = [[f64::NAN, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
        assert!(invertiere_3x3(&nan).is_none());
    }

    #[test]
    fn homography_maps_all_four_corners_and_rejects_degenerate() {
        let quelle: Ecken = [[0.0, 0.0], [99.0, 0.0], [99.0, 59.0], [0.0, 59.0]];
        let ziel: Ecken = [[20.0, 15.0], [180.0, 25.0], [195.0, 130.0], [10.0, 115.0]];
        let h = homographie(quelle, ziel).unwrap();
        for (q, z) in quelle.iter().zip(ziel.iter()) {
            let p = projiziere(&h, *q).unwrap();
            assert!((p[0] - z[0]).abs() < 1e-8 && (p[1] - z[1]).abs() < 1e-8);
        }
        // Collinear points must be rejected.
        let kollinear: Ecken = [[0.0, 0.0], [50.0, 0.0], [100.0, 0.0], [0.0, 50.0]];
        assert!(homographie(quelle, kollinear).is_none());
    }

    #[test]
    fn rectification_rejects_crossed_and_concave_frames() {
        let image = weiss_bild(20, 20);
        let crossed = [[0.0, 0.0], [19.0, 0.0], [0.0, 19.0], [19.0, 19.0]];
        let concave = [[0.0, 0.0], [19.0, 0.0], [5.0, 5.0], [0.0, 19.0]];
        for corners in [crossed, concave] {
            assert!(matches!(
                entzerren(&image, corners, 20, 20),
                Err(Error::Rejected(_))
            ));
        }
    }

    #[test]
    fn entzerren_rectifies_perspective_quad_with_bilinear_interpolation() {
        // Synthesize a 200x160 scene containing a perspective-warped 80x60 whiteboard
        // with distinct colored blocks in its four quadrants.
        let mut muster = weiss_bild(80, 60);
        rechteck_malen(&mut muster, 10, 8, 20, 15, [220, 20, 20]); // top-left: red
        rechteck_malen(&mut muster, 50, 8, 20, 15, [20, 180, 20]); // top-right: green
        rechteck_malen(&mut muster, 50, 37, 20, 15, [20, 40, 220]); // bottom-right: blue
        rechteck_malen(&mut muster, 10, 37, 20, 15, [30, 30, 30]); // bottom-left: dark

        let ecken: Ecken = [[35.0, 20.0], [165.0, 12.0], [185.0, 142.0], [18.0, 135.0]];
        let muster_ecken: Ecken = [[0.0, 0.0], [79.0, 0.0], [79.0, 59.0], [0.0, 59.0]];
        let h_szene_zu_muster = homographie(ecken, muster_ecken).unwrap();

        let mut szene = RgbImage::from_pixel(200, 160, Rgb([100, 100, 100]));
        for y in 0..160 {
            for x in 0..200 {
                if let Some([mx, my]) = projiziere(&h_szene_zu_muster, [f64::from(x), f64::from(y)])
                {
                    if (0.0..=79.0).contains(&mx) && (0.0..=59.0).contains(&my) {
                        szene.put_pixel(
                            x,
                            y,
                            *muster.get_pixel(mx.round() as u32, my.round() as u32),
                        );
                    }
                }
            }
        }

        let entzerrt = entzerren(&szene, ecken, 80, 60).unwrap();
        // Check center of each colored marker block after rectification.
        let tl = entzerrt.get_pixel(20, 15).0;
        let tr = entzerrt.get_pixel(60, 15).0;
        let br = entzerrt.get_pixel(60, 44).0;
        let bl = entzerrt.get_pixel(20, 44).0;
        assert!(tl[0] > 180 && tl[1] < 60 && tl[2] < 60, "tl={tl:?}");
        assert!(tr[1] > 140 && tr[0] < 60 && tr[2] < 60, "tr={tr:?}");
        assert!(br[2] > 180 && br[0] < 60 && br[1] < 80, "br={br:?}");
        assert!(bl[0] < 60 && bl[1] < 60 && bl[2] < 60, "bl={bl:?}");

        // Natural size estimation respects max_kante.
        let (zb, zh) = zielgroesse(ecken, 100).unwrap();
        assert_eq!(zb.max(zh), 100);
        assert!(zb > 0 && zh > 0);
    }

    #[test]
    fn weissabgleich_normalizes_uneven_lighting_and_preserves_markers() {
        let mut bild = RgbImage::new(128, 64);
        for y in 0..64 {
            for x in 0..128 {
                // Bright left side (225) fading into shadowed right side (125).
                let bg = (225.0 - (x as f32 / 127.0) * 100.0).round() as u8;
                bild.put_pixel(x, y, Rgb([bg, bg, bg]));
            }
        }
        // Dark blue marker stroke on the shadowed right side.
        rechteck_malen(&mut bild, 95, 24, 16, 12, [20, 25, 80]);

        let norm = weissabgleich(&bild);
        let bg_links = norm.get_pixel(10, 10).0;
        let bg_rechts = norm.get_pixel(118, 10).0;
        let strich = norm.get_pixel(102, 30).0;
        // Steep gradient is lifted from ~132 into bright white while the marker stays dark blue.
        assert!(
            bg_links[0] >= 240 && bg_rechts[0] >= 225,
            "{bg_links:?} {bg_rechts:?}"
        );
        assert!(
            strich[0] < 60 && strich[2] > strich[0] + 40,
            "strich={strich:?}"
        );

        // Uniformly shadowed whiteboard normalizes directly to pure white.
        let schatten = RgbImage::from_pixel(64, 64, Rgb([130, 130, 130]));
        let hell = weissabgleich(&schatten);
        assert_eq!(hell.get_pixel(32, 32).0, [255, 255, 255]);
    }

    #[test]
    fn diff_crop_and_scale_respect_margin_and_1568_limit() {
        let alt = weiss_bild(400, 300);
        let mut neu = alt.clone();
        rechteck_malen(&mut neu, 100, 200, 50, 20, [20, 20, 220]);

        let rect = diff_bereich(Some(&alt), &neu, STANDARD_PIXEL_SCHWELLE).unwrap();
        assert_eq!(rect, [100, 200, 149, 219]);
        assert_eq!(bereich_text(Some(rect), 300), "unterer Bereich");
        assert!(diff_anteil(&alt, &neu, STANDARD_PIXEL_SCHWELLE) > 0.005);
        assert_eq!(diff_anteil(&neu, &neu, STANDARD_PIXEL_SCHWELLE), 0.0);

        let zugeschnitten = zuschneiden(&neu, rect, STANDARD_RAND);
        assert_eq!(
            zugeschnitten.dimensions(),
            (50 + 2 * STANDARD_RAND, 20 + 2 * STANDARD_RAND)
        );

        let gross = weiss_bild(3200, 1600);
        let klein = skalieren(gross, MAX_KANTE);
        assert_eq!(klein.dimensions(), (MAX_KANTE, MAX_KANTE / 2));

        let png_bytes = als_png(&zugeschnitten).unwrap();
        let jpg_bytes = als_jpeg(&zugeschnitten, 85).unwrap();
        assert!(png_bytes.starts_with(b"\x89PNG"));
        assert!(jpg_bytes.starts_with(&[0xFF, 0xD8]));
    }

    #[test]
    fn resized_white_frame_has_a_full_diff_region() {
        let mut filter = StabilitaetsFilter::neu(FilterKonfig {
            stabile_frames: 1,
            ..FilterKonfig::default()
        });
        let mut previous = weiss_bild(10, 10);
        previous.put_pixel(3, 5, Rgb([0, 0, 0]));
        filter.markiere_gesendet(previous);
        let resized = weiss_bild(20, 15);

        assert_eq!(
            filter.pruefen(&resized),
            FilterZustand::Bewegung { diff: 1.0 }
        );
        assert_eq!(
            filter.pruefen(&resized),
            FilterZustand::Bereit {
                diff: 1.0,
                bereich: Some([0, 0, 19, 14]),
            }
        );
        filter.markiere_gesendet(resized.clone());
        assert_eq!(
            filter.pruefen(&resized),
            FilterZustand::Unveraendert { diff: 0.0 }
        );
    }

    #[test]
    fn stabilitaets_filter_waits_for_calm_frames_and_requires_new_content() {
        let mut filter = StabilitaetsFilter::neu(FilterKonfig {
            pixel_schwelle: 32,
            bewegungs_schwelle: 0.01,
            neu_schwelle: 0.02,
            stabile_frames: 3,
        });
        let basis = weiss_bild(100, 100);

        // First 2 identical frames wait, 3rd triggers initial Bereit.
        assert_eq!(
            filter.pruefen(&basis),
            FilterZustand::Wartet {
                ruhig_seit: 1,
                noetig: 3
            }
        );
        assert_eq!(
            filter.pruefen(&basis),
            FilterZustand::Wartet {
                ruhig_seit: 2,
                noetig: 3
            }
        );
        assert!(matches!(
            filter.pruefen(&basis),
            FilterZustand::Bereit { .. }
        ));
        filter.markiere_gesendet(basis.clone());

        // Same frame again -> unchanged.
        assert!(matches!(
            filter.pruefen(&basis),
            FilterZustand::Unveraendert { .. }
        ));

        // Moving hand across two frames -> Bewegung resets stability counter.
        let mut hand1 = basis.clone();
        rechteck_malen(&mut hand1, 10, 10, 30, 30, [40, 40, 40]);
        assert!(matches!(
            filter.pruefen(&hand1),
            FilterZustand::Bewegung { .. }
        ));

        let mut hand2 = basis.clone();
        rechteck_malen(&mut hand2, 40, 10, 30, 30, [40, 40, 40]);
        assert!(matches!(
            filter.pruefen(&hand2),
            FilterZustand::Bewegung { .. }
        ));

        // Hand leaves, leaving a new equation (500 pixels = 5% > neu_schwelle 2%).
        let mut neu = basis.clone();
        rechteck_malen(&mut neu, 20, 60, 50, 10, [10, 10, 10]);
        assert!(matches!(
            filter.pruefen(&neu),
            FilterZustand::Bewegung { .. }
        ));
        assert_eq!(
            filter.pruefen(&neu),
            FilterZustand::Wartet {
                ruhig_seit: 1,
                noetig: 3
            }
        );
        assert_eq!(
            filter.pruefen(&neu),
            FilterZustand::Wartet {
                ruhig_seit: 2,
                noetig: 3
            }
        );
        match filter.pruefen(&neu) {
            FilterZustand::Bereit { diff, bereich } => {
                assert!((diff - 0.05).abs() < 1e-4, "diff={diff}");
                assert_eq!(bereich, Some([20, 60, 69, 69]));
            }
            other => panic!("expected Bereit, got {other:?}"),
        }
        filter.markiere_gesendet(neu.clone());
        assert!(matches!(
            filter.pruefen(&neu),
            FilterZustand::Unveraendert { .. }
        ));
    }

    #[test]
    fn takt_waechter_enforces_interval_hourly_and_cost_limits() {
        let mut w = TaktWaechter::neu(TaktKonfig {
            mindestabstand_s: 15,
            max_pro_stunde: 2,
            max_kosten_usd: Some(0.05),
        });
        let t0 = zeit("2026-12-10T10:00:00+01:00");
        assert_eq!(w.pruefen(t0, 0.02), TaktEntscheidung::Erlaubt);
        w.verbuchen(t0, 0.02);

        // Too soon (5 s < 15 s).
        let t1 = t0 + Duration::seconds(5);
        assert_eq!(
            w.pruefen(t1, 0.02),
            TaktEntscheidung::ZuFrueh { warte_s: 10 }
        );

        // Allowed after 15 s.
        let t2 = t0 + Duration::seconds(15);
        assert_eq!(w.pruefen(t2, 0.02), TaktEntscheidung::Erlaubt);
        w.verbuchen(t2, 0.02);

        // Hourly limit (2/2) reached.
        let t3 = t2 + Duration::seconds(30);
        assert_eq!(
            w.pruefen(t3, 0.005),
            TaktEntscheidung::StundenlimitErreicht {
                gesendet: 2,
                max: 2
            }
        );

        // Cost limit (0.04 + 0.02 > 0.05) triggers even after an hour.
        let t4 = t0 + Duration::hours(2);
        assert_eq!(
            w.pruefen(t4, 0.02),
            TaktEntscheidung::KostenlimitErreicht {
                verbraucht_usd: 0.04,
                max_usd: 0.05,
            }
        );
        // Smaller cost within remaining budget is allowed once the hour window rolled over.
        assert_eq!(w.pruefen(t4, 0.01), TaktEntscheidung::Erlaubt);
    }

    #[test]
    fn loggen_writes_text_metadata_only_and_vorschau_overwrites_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();

        let eintrag = BlickLogEintrag {
            quelle: BlickQuelle::Kamera,
            bereich: "unterer Bereich".into(),
            breite: 1280,
            hoehe: 720,
            diff_anteil: 0.042,
            kosten_usd: Some(0.003),
        };
        let log_pfad = loggen(&vault, &eintrag, zeit("2026-12-10T10:00:00+01:00")).unwrap();
        let zeilen = std::fs::read_to_string(&log_pfad).unwrap();
        let v: Value = serde_json::from_str(zeilen.trim()).unwrap();
        assert_eq!(v["art"], "kamera_blick");
        assert_eq!(v["quelle"], "kamera");
        assert_eq!(v["bereich"], "unterer Bereich");
        assert_eq!(v["breite"], 1280);
        assert_eq!(v["hoehe"], 720);
        assert!(v.get("bild").is_none());

        let p1 = vorschau_speichern(&vault, b"png-1").unwrap();
        let p2 = vorschau_speichern(&vault, b"png-2").unwrap();
        assert_eq!(p1, p2);
        assert_eq!(std::fs::read(&p2).unwrap(), b"png-2");
        let dateien: Vec<_> = std::fs::read_dir(p2.parent().unwrap()).unwrap().collect();
        assert_eq!(dateien.len(), 1, "at most one transient preview file");
    }

    #[test]
    fn takt_waechter_blocks_nan_and_negative_costs() {
        let mut w = TaktWaechter::neu(TaktKonfig {
            mindestabstand_s: 0,
            max_pro_stunde: 100,
            max_kosten_usd: Some(1.0),
        });
        let t = zeit("2026-12-10T10:00:00+01:00");
        assert!(matches!(
            w.pruefen(t, f64::NAN),
            TaktEntscheidung::KostenlimitErreicht { .. }
        ));
        assert!(matches!(
            w.pruefen(t, -0.5),
            TaktEntscheidung::KostenlimitErreicht { .. }
        ));
        assert!(matches!(
            w.pruefen(t, f64::INFINITY),
            TaktEntscheidung::KostenlimitErreicht { .. }
        ));
        w.verbuchen(t, f64::NAN);
        w.verbuchen(t, f64::INFINITY);
        w.verbuchen(t, -5.0);
        assert_eq!(w.verbraucht_usd(), 0.0);
        assert_eq!(w.pruefen(t, 0.5), TaktEntscheidung::Erlaubt);
    }

    #[test]
    fn dekodieren_reads_png_and_jpeg_and_rejects_corrupt_or_empty() {
        let mut bild = weiss_bild(16, 12);
        rechteck_malen(&mut bild, 4, 3, 6, 4, [20, 40, 200]);
        let png = als_png(&bild).unwrap();
        let jpg = als_jpeg(&bild, 90).unwrap();

        assert_eq!(dekodieren(&png).unwrap().dimensions(), (16, 12));
        assert_eq!(dekodieren(&jpg).unwrap().dimensions(), (16, 12));
        assert!(matches!(dekodieren(&[]), Err(Error::Rejected(_))));
        assert!(matches!(
            dekodieren(b"not an image"),
            Err(Error::Rejected(_))
        ));
        // Valid GIF header must still be rejected because only PNG/JPEG are allowed.
        let gif = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
        assert!(matches!(dekodieren(gif), Err(Error::Rejected(_))));
    }

    #[test]
    fn normierte_ecken_zu_pixel_scales_and_rejects_invalid_quads() {
        let ecken: Ecken = [[0.1, 0.2], [0.9, 0.2], [0.9, 0.8], [0.1, 0.8]];
        let px = normierte_ecken_zu_pixel(ecken, 101, 51).unwrap();
        assert!((px[0][0] - 10.0).abs() < 1e-9 && (px[0][1] - 10.0).abs() < 1e-9);
        assert!((px[2][0] - 90.0).abs() < 1e-9 && (px[2][1] - 40.0).abs() < 1e-9);

        let ausserhalb: Ecken = [[-0.1, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
        assert!(matches!(
            normierte_ecken_zu_pixel(ausserhalb, 100, 100),
            Err(Error::Rejected(_))
        ));

        let gekreuzt: Ecken = [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0], [1.0, 1.0]];
        assert!(matches!(
            normierte_ecken_zu_pixel(gekreuzt, 100, 100),
            Err(Error::Rejected(_))
        ));
    }

    #[test]
    fn transformieren_rotates_and_mirrors_and_rejects_invalid_angle() {
        let mut bild = weiss_bild(4, 2);
        bild.put_pixel(0, 0, Rgb([200, 0, 0]));

        let r90 = transformieren(bild.clone(), 90, false).unwrap();
        assert_eq!(r90.dimensions(), (2, 4));
        assert_eq!(r90.get_pixel(1, 0).0, [200, 0, 0]);

        let gespiegelt = transformieren(bild.clone(), 0, true).unwrap();
        assert_eq!(gespiegelt.get_pixel(3, 0).0, [200, 0, 0]);

        assert!(matches!(
            transformieren(bild, 45, false),
            Err(Error::Rejected(_))
        ));
    }
}
