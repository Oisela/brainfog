//! Handwriting on the whiteboard during „Aufräumen“ (0.7, K5d): renders each note's strokes to
//! a grayscale PNG, defines the recognition tool and system prompt, and validates what the vision
//! model returns into clean `text` or `formel` tiles. The strokes themselves are never deleted.

use std::collections::BTreeSet;
use std::io::Cursor;

use image::{DynamicImage, GrayImage, ImageFormat, Luma};
use serde_json::{json, Map, Value};

use super::{punkte, MAX_FORMEL, MAX_TEXT};
use crate::bretter::block;
use crate::dialog::WerkzeugDef;
use crate::error::{Error, Result};

/// Tool name used by the vision model to return recognized handwriting notes.
pub const WERKZEUG: &str = "handschrift_setzen";

/// Same scale, margin and max edge as the pen-image export in the app (`stift-bild.ts`).
const MAX_SEITE: f64 = 1200.0;
const RAND: f64 = 20.0;
const SKALA: f64 = 20.0;
const STANDARD_BREITE: f64 = 0.2;

/// One handwriting branch ready to be recognized: its stroke IDs and rendered PNG.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HandschriftNotiz {
    pub ids: Vec<String>,
    pub png: Vec<u8>,
}

/// Kind of clean tile laid for a recognized handwriting note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GesetzteArt {
    Text,
    Formel,
}

/// One recognized handwriting note, validated and ready to be laid on the board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ErkannteNotiz {
    pub striche: Vec<String>,
    pub art: GesetzteArt,
    pub inhalt: String,
}

/// System prompt for recognizing handwritten whiteboard notes.
pub fn system_text() -> &'static str {
    "Du erkennst handschriftliche Notizen von einem Physik-Whiteboard. \
     Du bekommst das Thema des Whiteboards und nummerierte Bilder (Notiz 1, Notiz 2, …). \
     Rufe genau einmal das Werkzeug `handschrift_setzen` auf.\n\
     Regeln:\n\
     - Ist eine Notiz eine mathematische oder physikalische Formel oder Gleichung, wähle \
       `art: \"formel\"` und schreibe sie als eine KaTeX-fähige LaTeX-Formel in `$…$`.\n\
     - Ist eine Notiz Text oder Text mit kurzen Formeln dazwischen, wähle `art: \"text\"` \
       (Formeln darin in `$…$`).\n\
     - Übernimm den Inhalt des Lernenden genau; rechne nichts weiter und ergänze nichts.\n\
     - Ist ein Bild unlesbar oder nur eine Skizze ohne Text/Formel, lass diese Nummer weg."
}

/// Tool definition for `handschrift_setzen`.
pub fn werkzeug() -> WerkzeugDef {
    WerkzeugDef {
        name: WERKZEUG.into(),
        beschreibung: "Gibt die erkannten handschriftlichen Notizen als Text oder Formel zurück."
            .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "notizen": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "nr": {"type": "integer", "minimum": 1},
                            "art": {"type": "string", "enum": ["text", "formel"]},
                            "inhalt": {"type": "string"},
                        },
                        "required": ["nr", "art", "inhalt"],
                        "additionalProperties": false,
                    }
                }
            },
            "required": ["notizen"],
            "additionalProperties": false,
        }),
    }
}

/// Renders one note's `strich` elements as black ink on white ground into a grayscale PNG
/// (longest edge at most 1 200 px).
pub fn render_striche(striche: &[&Map<String, Value>]) -> Result<Vec<u8>> {
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    let mut zuege: Vec<(f64, Vec<[f64; 2]>)> = Vec::with_capacity(striche.len());
    for el in striche {
        let p = punkte(el);
        if p.is_empty() {
            continue;
        }
        for &[x, y] in &p {
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
        }
        let b = el
            .get("breite")
            .and_then(Value::as_f64)
            .filter(|b| b.is_finite() && *b > 0.0)
            .unwrap_or(STANDARD_BREITE)
            .min(64.0);
        zuege.push((b, p));
    }
    if zuege.is_empty() {
        return Err(Error::Rejected("Keine Punkte zum Zeichnen.".into()));
    }
    let (span_b, span_h) = ((x1 - x0).max(0.0), (y1 - y0).max(0.0));
    let skala = SKALA.min((MAX_SEITE - 2.0 * RAND) / span_b.max(span_h).max(1.0));
    let breite = ((span_b * skala).ceil() + 2.0 * RAND).clamp(2.0 * RAND, MAX_SEITE) as u32;
    let hoehe = ((span_h * skala).ceil() + 2.0 * RAND).clamp(2.0 * RAND, MAX_SEITE) as u32;
    let mut img = GrayImage::from_pixel(breite, hoehe, Luma([255]));
    let sx = |x: f64| (x - x0) * skala + RAND;
    let sy = |y: f64| (y - y0) * skala + RAND;
    for (b, p) in &zuege {
        let r = ((b * skala) / 2.0).clamp(1.5, 64.0);
        if p.len() == 1 {
            stempel(&mut img, sx(p[0][0]), sy(p[0][1]), r);
            continue;
        }
        for w in p.windows(2) {
            linie(
                &mut img,
                sx(w[0][0]),
                sy(w[0][1]),
                sx(w[1][0]),
                sy(w[1][1]),
                r,
            );
        }
    }
    let mut png = Vec::new();
    DynamicImage::ImageLuma8(img)
        .write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
        .map_err(|e| Error::Rejected(format!("PNG konnte nicht erzeugt werden: {e}")))?;
    Ok(png)
}

fn stempel(img: &mut GrayImage, cx: f64, cy: f64, r: f64) {
    let (w, h) = (img.width() as i32, img.height() as i32);
    let r = r.min(w.max(h) as f64);
    let ri = r.ceil() as i32;
    let r2 = r * r;
    let (ix0, iy0) = (cx.round() as i32, cy.round() as i32);
    for dy in -ri..=ri {
        let y = iy0 + dy;
        if y < 0 || y >= h {
            continue;
        }
        for dx in -ri..=ri {
            let x = ix0 + dx;
            if x < 0 || x >= w {
                continue;
            }
            let d2 = (x as f64 - cx).powi(2) + (y as f64 - cy).powi(2);
            if d2 <= r2 {
                img.put_pixel(x as u32, y as u32, Luma([0]));
            }
        }
    }
}

fn linie(img: &mut GrayImage, x0: f64, y0: f64, x1: f64, y1: f64, r: f64) {
    let dist = (x1 - x0).hypot(y1 - y0);
    let schritte = (dist * 2.0).ceil().max(1.0) as usize;
    for i in 0..=schritte {
        let t = i as f64 / schritte as f64;
        stempel(img, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r);
    }
}

/// Normalizes a recognized formula to one `$…$` and checks length and KaTeX settability.
pub fn richte_formel(s: &str) -> Option<String> {
    let mut t = s.trim();
    if let Some(innen) = t.strip_prefix("$$").and_then(|r| r.strip_suffix("$$")) {
        t = innen.trim();
    } else if let Some(innen) = t.strip_prefix("\\[").and_then(|r| r.strip_suffix("\\]")) {
        t = innen.trim();
    } else if let Some(innen) = t.strip_prefix('$').and_then(|r| r.strip_suffix('$')) {
        t = innen.trim();
    }
    if t.is_empty() || t.contains('$') || t.contains(['\n', '\r']) {
        return None;
    }
    let f = format!("${t}$");
    if f.chars().count() > MAX_FORMEL {
        return None;
    }
    block::setzbar("formel", &f).ok()?;
    Some(f)
}

/// Validates a recognized text note: non-empty, within `MAX_TEXT`, and any inline `$…$` formula
/// must pass `block::setzbar`.
pub fn richte_text(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() || t.chars().count() > MAX_TEXT {
        return None;
    }
    // Check inline `$…$` spans (collapse `$$` to `$` first); odd number of `$` means unclosed.
    let mut norm = t.to_string();
    while norm.contains("$$") {
        norm = norm.replace("$$", "$");
    }
    let teile: Vec<&str> = norm.split('$').collect();
    if teile.len().is_multiple_of(2) {
        return None;
    }
    for (i, teil) in teile.iter().enumerate() {
        if i % 2 == 1 && !teil.trim().is_empty() {
            block::setzbar("text", &format!("${teil}$")).ok()?;
        }
    }
    Some(norm)
}

/// Validates the tool input of `handschrift_setzen` against the requested notes. Unreadable,
/// duplicate, out-of-range or unsettable entries are dropped so the original handwriting stays.
pub fn annehmen(notizen: &[HandschriftNotiz], eingabe: &Value) -> Vec<ErkannteNotiz> {
    let Some(liste) = eingabe.get("notizen").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut gesehen = BTreeSet::new();
    let mut out = Vec::new();
    for item in liste {
        let Some(nr) = item.get("nr").and_then(Value::as_u64) else {
            continue;
        };
        if nr == 0 || nr as usize > notizen.len() || !gesehen.insert(nr) {
            continue;
        }
        let Some(roh) = item.get("inhalt").and_then(Value::as_str) else {
            continue;
        };
        let (art, inhalt) = match item.get("art").and_then(Value::as_str) {
            Some("formel") => match richte_formel(roh) {
                Some(f) => (GesetzteArt::Formel, f),
                None => continue,
            },
            Some("text") => match richte_text(roh) {
                Some(t) => (GesetzteArt::Text, t),
                None => continue,
            },
            _ => continue,
        };
        out.push(ErkannteNotiz {
            striche: notizen[nr as usize - 1].ids.clone(),
            art,
            inhalt,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strich(punkte: Value) -> Map<String, Value> {
        json!({"art": "strich", "id": "S1", "punkte": punkte})
            .as_object()
            .unwrap()
            .clone()
    }

    #[test]
    fn renders_strokes_to_valid_png_with_ink_on_white() {
        let s1 = strich(json!([[10.0, 10.0], [20.0, 10.0], [20.0, 15.0]]));
        let s2 = strich(json!([[15.0, 12.0]]));
        let png = render_striche(&[&s1, &s2]).unwrap();
        let img = image::load_from_memory_with_format(&png, ImageFormat::Png)
            .unwrap()
            .to_luma8();
        assert!(img.width() <= MAX_SEITE as u32 && img.height() <= MAX_SEITE as u32);
        // Corner margin is white, interior has black ink pixels.
        assert_eq!(img.get_pixel(0, 0).0[0], 255);
        assert!(img.pixels().any(|p| p.0[0] == 0));
    }

    #[test]
    fn scales_large_strokes_within_max_edge() {
        let s = strich(json!([[0.0, 0.0], [500.0, 100.0]]));
        let png = render_striche(&[&s]).unwrap();
        let img = image::load_from_memory_with_format(&png, ImageFormat::Png).unwrap();
        assert!(img.width() <= MAX_SEITE as u32 && img.height() <= MAX_SEITE as u32);
    }

    #[test]
    fn normalizes_and_validates_formulas_and_text() {
        assert_eq!(richte_formel("E = mc^2").as_deref(), Some("$E = mc^2$"));
        assert_eq!(richte_formel("$$\\vec{E}$$").as_deref(), Some("$\\vec{E}$"));
        assert_eq!(richte_formel("\\[a + b\\]").as_deref(), Some("$a + b$"));
        assert_eq!(
            richte_formel("$\\frac{1}{2}$").as_deref(),
            Some("$\\frac{1}{2}$")
        );
        assert_eq!(richte_formel("$\\frac{1}{2$"), None);
        assert_eq!(richte_formel("   "), None);

        assert_eq!(
            richte_text("  warum $r^3$? ").as_deref(),
            Some("warum $r^3$?")
        );
        assert_eq!(
            richte_text("Formel $$E = mc^2$$").as_deref(),
            Some("Formel $E = mc^2$")
        );
        assert_eq!(richte_text("unclosed $a"), None);
        assert_eq!(richte_text("broken $\\frac{1$"), None);
        assert_eq!(richte_text("a $$\\frac{1$$"), None);
        assert_eq!(richte_text(""), None);
    }

    #[test]
    fn annehmen_validates_indices_deduplicates_and_drops_invalid() {
        let notizen = vec![
            HandschriftNotiz {
                ids: vec!["A".into()],
                png: vec![1],
            },
            HandschriftNotiz {
                ids: vec!["B".into(), "C".into()],
                png: vec![2],
            },
            HandschriftNotiz {
                ids: vec!["D".into()],
                png: vec![3],
            },
        ];
        let eingabe = json!({
            "notizen": [
                {"nr": 1, "art": "formel", "inhalt": "\\nabla \\cdot \\vec{E} = \\rho / \\varepsilon_0"},
                {"nr": 1, "art": "text", "inhalt": "duplicate ignored"},
                {"nr": 2, "art": "text", "inhalt": "Kugelsymmetrie!"},
                {"nr": 3, "art": "formel", "inhalt": "$\\frac{broken$"},
                {"nr": 99, "art": "text", "inhalt": "out of range"},
            ]
        });
        let r = annehmen(&notizen, &eingabe);
        assert_eq!(
            r,
            vec![
                ErkannteNotiz {
                    striche: vec!["A".into()],
                    art: GesetzteArt::Formel,
                    inhalt: "$\\nabla \\cdot \\vec{E} = \\rho / \\varepsilon_0$".into(),
                },
                ErkannteNotiz {
                    striche: vec!["B".into(), "C".into()],
                    art: GesetzteArt::Text,
                    inhalt: "Kugelsymmetrie!".into(),
                },
            ]
        );
    }

    #[test]
    fn render_striche_clamps_huge_breite() {
        let el = json!({
            "art": "strich",
            "id": "S1",
            "breite": 1e9,
            "punkte": [[0.0, 0.0], [20.0, 20.0]]
        });
        let map = el.as_object().unwrap();
        let png = render_striche(&[map]).unwrap();
        assert!(png.starts_with(b"\x89PNG"));
    }
}
