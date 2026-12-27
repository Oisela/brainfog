//! Matrix-Raster (0.9, WBA2): a raster is a fixed grid of cells, a tile names its cell with
//! `col`/`row` (from 0) and its size with `spanB`/`spanH` in cells. The sizes come from one list
//! ([`GROESSEN`]); the core turns a cell into board units, so the
//! tutor never gives x/y and a tile in a cell is never pushed aside. Same numbers as the sketch
//! in `app/src/dev/spiel/raster.ts` (`MATRIX_ZELLE`, `LUECKE`, `KOPF`).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::platz::Kiste;

/// Width and height of one cell in board units.
pub const ZELLE_B: f64 = 56.0;
pub const ZELLE_H: f64 = 44.0;
/// Room between two cells: above the 32 px the surface keeps (`ABSTAND_MIN`), so it never pushes.
pub const LUECKE: f64 = 4.0;
/// Room from the raster's edge to its first cell; the raster title sits above, outside.
pub const RAND: f64 = 3.0;
/// The only tile sizes, `spanB × spanH` in cells: 1×1, 2×1, 1×2, 2×2, 2×3. No tile is wider
/// than 2 cells.
pub const GROESSEN: [(u32, u32); 5] = [(1, 1), (2, 1), (1, 2), (2, 2), (2, 3)];
/// Highest `col` and `row`.
pub const MAX_ZELLE: u32 = 50;
/// Standard raster name for auto-assigned 2D Matrix-Raster blocks and lessons.
pub const STANDARD_RASTER: &str = "Lektion";
/// Default column count when packing tiles into a Matrix-Raster.
pub const STANDARD_SPALTEN: u32 = 4;
const MAX_RASTER: usize = 60;
const MAX_RECHENRAHMEN: usize = 40;

/// First free `(col, row)` in [`STANDARD_SPALTEN`] columns where a cell of width `sb` satisfies `frei`.
pub fn freie_zelle(sb: u32, mut frei: impl FnMut(u32, u32) -> bool) -> Option<(u32, u32)> {
    for row in 0..=MAX_ZELLE {
        for col in 0..=STANDARD_SPALTEN.saturating_sub(sb) {
            if frei(col, row) {
                return Some((col, row));
            }
        }
    }
    None
}

/// The raster fields a tile may carry besides those of its `art`.
pub const FELDER: &[&str] = &[
    "raster",
    "col",
    "row",
    "spanB",
    "spanH",
    "buchstabe",
    "aufdecken",
    "rechenrahmen",
];

/// Whether an `art` sits in a cell: everything but lines and strokes.
pub fn traegt(art: &str) -> bool {
    !matches!(art, "pfeil" | "strich")
}

/// The raster fields of an element, all optional, so old boards read as before.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettMatrix.ts"))]
pub struct Matrix {
    /// Which raster on the board the cell belongs to; cells of one raster share it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub raster: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub col: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub row: Option<u32>,
    #[serde(default, rename = "spanB", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub span_b: Option<u32>,
    #[serde(default, rename = "spanH", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub span_h: Option<u32>,
    /// `A`, `B`, … inside bottom right of the tile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub buchstabe: Option<String>,
    /// Blurred until the tutor takes it or the learner taps it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub aufdecken: Option<bool>,
    /// A calculation and its side formulas share one frame: the same name on each of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub rechenrahmen: Option<String>,
}

/// A cell, with its size in cells.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Zelle {
    pub raster: String,
    pub col: u32,
    pub row: u32,
    pub b: u32,
    pub h: u32,
    /// Its `rechenrahmen`: tiles of one frame share the cell.
    pub rahmen: Option<String>,
}

impl Matrix {
    /// Its cell, if it names one.
    pub fn zelle(&self) -> Option<Zelle> {
        Some(Zelle {
            raster: self.raster.clone().unwrap_or_default(),
            col: self.col?,
            row: self.row?,
            b: self.span_b.unwrap_or(1),
            h: self.span_h.unwrap_or(1),
            rahmen: self.rechenrahmen.clone(),
        })
    }
}

/// The raster fields of `m`, checked.
pub fn aus(m: &Map<String, Value>) -> Result<Matrix, String> {
    let nur: Map<String, Value> = m
        .iter()
        .filter(|(k, v)| FELDER.contains(&k.as_str()) && !v.is_null())
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let mx: Matrix = serde_json::from_value(Value::Object(nur)).map_err(|e| e.to_string())?;
    if mx.col.is_some() != mx.row.is_some() {
        return Err("`col` und `row` stehen nur zusammen.".into());
    }
    if mx.col.is_none() && (mx.span_b.is_some() || mx.span_h.is_some()) {
        return Err("`spanB` und `spanH` nur mit `col` und `row`.".into());
    }
    if let Some(z) = mx.zelle() {
        if z.col > MAX_ZELLE || z.row > MAX_ZELLE {
            return Err(format!("`col` und `row` liegen in 0–{MAX_ZELLE}."));
        }
        pruefe_groesse(z.b, z.h)?;
    }
    if let Some(r) = &mx.raster {
        if r.trim().is_empty() || r.chars().count() > MAX_RASTER {
            return Err(format!("`raster` hat 1 bis {MAX_RASTER} Zeichen."));
        }
    }
    if let Some(b) = &mx.buchstabe {
        let mut z = b.chars();
        if !matches!((z.next(), z.next()), (Some('A'..='Z'), None)) {
            return Err(format!("`buchstabe` „{b}“ ist ein Großbuchstabe A–Z."));
        }
    }
    if let Some(r) = &mx.rechenrahmen {
        let gut = !r.is_empty()
            && r.len() <= MAX_RECHENRAHMEN
            && r.bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-');
        if !gut {
            return Err(format!(
                "`rechenrahmen` hat 1 bis {MAX_RECHENRAHMEN} Zeichen aus `a-z`, `0-9` und `-`."
            ));
        }
    }
    Ok(mx)
}

/// Whether `spanB × spanH` is one of [`GROESSEN`].
pub fn pruefe_groesse(b: u32, h: u32) -> Result<(), String> {
    if GROESSEN.contains(&(b, h)) {
        return Ok(());
    }
    Err(format!(
        "Kachelgröße {b}×{h} gibt es nicht; nur 1×1, 2×1, 1×2, 2×2 und 2×3 (`spanB`×`spanH`)."
    ))
}

/// The box of a cell in a raster whose top left corner is `ursprung`.
pub fn kiste([x, y]: [f64; 2], z: &Zelle) -> Kiste {
    let (sb, sh) = (f64::from(z.b), f64::from(z.h));
    [
        x + RAND + f64::from(z.col) * (ZELLE_B + LUECKE),
        y + RAND + f64::from(z.row) * (ZELLE_H + LUECKE),
        sb * ZELLE_B + (sb - 1.0) * LUECKE,
        sh * ZELLE_H + (sh - 1.0) * LUECKE,
    ]
}

/// The top left corner of the raster in which `z` lies at `kiste` (the inverse of [`kiste`]).
pub fn ursprung(z: &Zelle, kiste: Kiste) -> [f64; 2] {
    [
        kiste[0] - RAND - f64::from(z.col) * (ZELLE_B + LUECKE),
        kiste[1] - RAND - f64::from(z.row) * (ZELLE_H + LUECKE),
    ]
}

/// Whether two cells of one raster share a grid square; the same cell in one `rechenrahmen` is
/// meant to be shared.
pub fn ueberlappen(a: &Zelle, b: &Zelle) -> bool {
    !(a == b && a.rahmen.is_some())
        && a.raster == b.raster
        && a.col < b.col + b.b
        && b.col < a.col + a.b
        && a.row < b.row + b.h
        && b.row < a.row + a.h
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn m(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn old_elements_have_no_cell() {
        let mx = aus(&m(json!({"art": "tafel", "x": 0, "y": 0}))).unwrap();
        assert_eq!(mx, Matrix::default());
        assert_eq!(mx.zelle(), None);
    }

    #[test]
    fn a_cell_has_one_of_the_five_sizes_and_never_more_than_two_wide() {
        for (b, h) in GROESSEN {
            let el = m(json!({"col": 0, "row": 0, "spanB": b, "spanH": h}));
            assert!(aus(&el).is_ok(), "{b}×{h}");
        }
        for (b, h) in [(3, 1), (3, 2), (1, 3), (4, 4), (0, 1)] {
            let el = m(json!({"col": 0, "row": 0, "spanB": b, "spanH": h}));
            assert!(aus(&el).unwrap_err().contains("gibt es nicht"), "{b}×{h}");
        }
        // Without spans it is 1×1.
        let z = aus(&m(json!({"col": 2, "row": 1})))
            .unwrap()
            .zelle()
            .unwrap();
        assert_eq!((z.col, z.row, z.b, z.h), (2, 1, 1, 1));
    }

    #[test]
    fn the_raster_fields_are_checked() {
        for (el, fehler) in [
            (json!({"col": 1}), "zusammen"),
            (json!({"spanB": 2}), "nur mit"),
            (json!({"col": 51, "row": 0}), "0–50"),
            (json!({"col": -1, "row": 0}), "invalid"),
            (json!({"buchstabe": "a"}), "Großbuchstabe"),
            (json!({"buchstabe": "AB"}), "Großbuchstabe"),
            (json!({"rechenrahmen": "R 1"}), "a-z"),
            (json!({"raster": " "}), "raster"),
            (json!({"aufdecken": "ja"}), "invalid"),
        ] {
            let f = aus(&m(el.clone())).unwrap_err();
            assert!(f.contains(fehler), "{el}: {f}");
        }
        let gut = json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2,
            "buchstabe": "C", "aufdecken": true, "rechenrahmen": "r-1"});
        assert!(aus(&m(gut)).is_ok());
    }

    #[test]
    fn cells_become_boxes_on_the_grid_and_back() {
        let z = Zelle {
            raster: "1".into(),
            col: 1,
            row: 2,
            b: 2,
            h: 3,
            rahmen: None,
        };
        let k = kiste([10.0, 20.0], &z);
        assert_eq!(k, [10.0 + 3.0 + 60.0, 20.0 + 3.0 + 96.0, 116.0, 140.0]);
        assert_eq!(ursprung(&z, k), [10.0, 20.0]);
    }

    #[test]
    fn cells_overlap_only_in_one_raster() {
        let z = |raster: &str, col, row, b, h| Zelle {
            raster: raster.into(),
            col,
            row,
            b,
            h,
            rahmen: None,
        };
        assert!(ueberlappen(&z("1", 0, 0, 2, 2), &z("1", 1, 1, 1, 1)));
        assert!(!ueberlappen(&z("1", 0, 0, 2, 2), &z("1", 2, 0, 1, 1)));
        assert!(!ueberlappen(&z("1", 0, 0, 2, 2), &z("2", 0, 0, 1, 1)));
        // One calculation frame shares its cell, but only the very same one.
        let r = |col, b| Zelle {
            rahmen: Some("r".into()),
            ..z("1", col, 0, b, 2)
        };
        assert!(!ueberlappen(&r(0, 2), &r(0, 2)));
        assert!(ueberlappen(&r(0, 2), &r(1, 1)));
        assert!(ueberlappen(&r(0, 2), &z("1", 0, 0, 2, 2)));
    }
}
