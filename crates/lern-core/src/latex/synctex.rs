//! SyncTeX v1 parser (`.synctex` and `.synctex.gz`) for forward (`(file, line) -> PDF box`)
//! and inverse (`(page, x, y) -> (file, line)`) search.
//!
//! Coordinates are converted to PDF points (`pt`, 1/72 inch) using the SyncTeX header's
//! `Unit`, `Magnification`, `X Offset`, and `Y Offset`.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};

use crate::error::{io, Error, Result};
use crate::latex::normiere_relativ_pfad;

/// Cap decompressed `.synctex.gz` size so a corrupt or hostile archive cannot exhaust RAM.
const MAX_SYNCTEX_BYTES: u64 = 64 * 1024 * 1024;
const GZIP_MAGIC: [u8; 2] = [0x1F, 0x8B];
/// One TeX point (`pt`) is 65536 scaled points (`sp`).
const SP_PRO_PT: f64 = 65_536.0;

/// Target rectangle in PDF point coordinates (origin at top-left of page, as in SyncTeX).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PdfStelle {
    pub seite: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Source location returned by inverse search.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuellStelle {
    pub datei: String,
    pub zeile: u32,
}

#[derive(Debug, Clone, Copy)]
struct Eintrag {
    tag: u32,
    zeile: u32,
    seite: u32,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    /// `true` for outer vboxes (`[...`), which span whole paragraphs/pages; hboxes and leaf nodes
    /// are preferred for pinpoint highlights.
    ist_vbox: bool,
}

/// Parsed SyncTeX index for a compiled PDF.
#[derive(Debug, Clone)]
pub struct SyncTex {
    eingaben: BTreeMap<u32, String>,
    eintraege: Vec<Eintrag>,
}

impl SyncTex {
    /// Reads and parses a `.synctex` or `.synctex.gz` file from disk.
    pub fn laden(pfad: &Path) -> Result<Self> {
        let bytes = std::fs::read(pfad).map_err(io(pfad))?;
        Self::parse_bytes(&bytes)
    }

    /// Parses raw `.synctex` or gzip-compressed `.synctex.gz` bytes (auto-detected via gzip magic).
    pub fn parse_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.starts_with(&GZIP_MAGIC) {
            let mut dec = GzDecoder::new(bytes).take(MAX_SYNCTEX_BYTES + 1);
            let mut text = String::new();
            dec.read_to_string(&mut text)
                .map_err(|e| Error::Rejected(format!("SyncTeX-Gzip ungültig: {e}")))?;
            if text.len() as u64 > MAX_SYNCTEX_BYTES {
                return Err(Error::Rejected("SyncTeX-Datei ist zu groß.".into()));
            }
            Self::parse_str(&text)
        } else {
            if bytes.len() as u64 > MAX_SYNCTEX_BYTES {
                return Err(Error::Rejected("SyncTeX-Datei ist zu groß.".into()));
            }
            let text = std::str::from_utf8(bytes)
                .map_err(|e| Error::Rejected(format!("SyncTeX ist kein gültiges UTF-8: {e}")))?;
            Self::parse_str(text)
        }
    }

    /// Parses uncompressed SyncTeX v1 text.
    pub fn parse_str(text: &str) -> Result<Self> {
        let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
        let mut eingaben = BTreeMap::new();
        let mut eintraege = Vec::new();
        let mut unit: f64 = 1.0;
        let mut magnification: f64 = 1000.0;
        let mut x_offset: f64 = 0.0;
        let mut y_offset: f64 = 0.0;
        let mut im_inhalt = false;
        let mut seite: u32 = 0;
        let mut letztes_h: f64 = 0.0;
        let mut letztes_v: f64 = 0.0;
        let mut hat_header = false;

        for rohe_zeile in text.lines() {
            let zeile = rohe_zeile.trim_end_matches('\r');
            // TeX engines emit `Input:` lines both in the header and dynamically inside `Content:`
            // when `\input`/`\include` subfiles are opened (synctex(5)).
            if let Some(rest) = zeile.strip_prefix("Input:") {
                if let Some((tag_s, pfad)) = rest.split_once(':') {
                    if let Ok(tag) = tag_s.trim().parse::<u32>() {
                        eingaben.insert(tag, normiere_relativ_pfad(pfad));
                    }
                }
                continue;
            }
            if !im_inhalt {
                if zeile.starts_with("SyncTeX Version:") {
                    hat_header = true;
                } else if let Some(v) = zeile.strip_prefix("Unit:") {
                    if let Ok(n) = v.trim().parse::<f64>() {
                        if n > 0.0 && n.is_finite() {
                            unit = n;
                        }
                    }
                } else if let Some(v) = zeile.strip_prefix("Magnification:") {
                    if let Ok(n) = v.trim().parse::<f64>() {
                        if n > 0.0 && n.is_finite() {
                            magnification = n;
                        }
                    }
                } else if let Some(v) = zeile.strip_prefix("X Offset:") {
                    if let Ok(n) = v.trim().parse::<f64>() {
                        if n.is_finite() {
                            x_offset = n;
                        }
                    }
                } else if let Some(v) = zeile.strip_prefix("Y Offset:") {
                    if let Ok(n) = v.trim().parse::<f64>() {
                        if n.is_finite() {
                            y_offset = n;
                        }
                    }
                } else if zeile == "Content:" {
                    im_inhalt = true;
                }
                continue;
            }

            if zeile.starts_with("Postamble:") {
                break;
            }
            let Some(erstes) = zeile.as_bytes().first().copied() else {
                continue;
            };
            match erstes {
                b'{' => {
                    if let Ok(p) = zeile[1..].trim().parse::<u32>() {
                        seite = p;
                    }
                }
                b'}' => seite = 0,
                b'[' | b'(' | b'h' | b'v' | b'x' | b'k' | b'g' | b'$' if seite > 0 => {
                    let skala = unit * magnification / 1000.0 / SP_PRO_PT;
                    if let Some(e) = parse_eintrag(
                        erstes,
                        &zeile[1..],
                        seite,
                        skala,
                        x_offset,
                        y_offset,
                        &mut letztes_h,
                        &mut letztes_v,
                    ) {
                        eintraege.push(e);
                    }
                }
                _ => {}
            }
        }

        if !hat_header && eingaben.is_empty() {
            return Err(Error::Rejected("Keine gültige SyncTeX-Datei.".into()));
        }
        Ok(Self {
            eingaben,
            eintraege,
        })
    }

    /// Number of parsed geometry records.
    pub fn anzahl_eintraege(&self) -> usize {
        self.eintraege.len()
    }

    /// Forward search: maps `(file, 1-based line)` to a PDF rectangle on the matching page.
    pub fn vorwaerts(&self, datei: &str, zeile: u32) -> Option<PdfStelle> {
        let tag = self.finde_tag(datei)?;
        // First try exact line match; if empty (e.g. blank line), pick the closest line in the file.
        let mut treffer: Vec<&Eintrag> = self
            .eintraege
            .iter()
            .filter(|e| e.tag == tag && e.zeile == zeile)
            .collect();
        if treffer.is_empty() {
            let naechste = self
                .eintraege
                .iter()
                .filter(|e| e.tag == tag)
                .min_by_key(|e| e.zeile.abs_diff(zeile))?
                .zeile;
            treffer = self
                .eintraege
                .iter()
                .filter(|e| e.tag == tag && e.zeile == naechste)
                .collect();
        }
        if treffer.is_empty() {
            return None;
        }
        // Prefer hboxes/nodes over outer vboxes so forward jump highlights the line, not the page.
        let spezifisch: Vec<&Eintrag> = treffer.iter().copied().filter(|e| !e.ist_vbox).collect();
        let auswahl = if spezifisch.is_empty() {
            &treffer
        } else {
            &spezifisch
        };
        let ziel_seite = auswahl[0].seite;
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for e in auswahl.iter().filter(|e| e.seite == ziel_seite) {
            min_x = min_x.min(e.x);
            min_y = min_y.min(e.y);
            max_x = max_x.max(e.x + e.w.max(0.0));
            max_y = max_y.max(e.y + e.h.max(0.0));
        }
        Some(PdfStelle {
            seite: ziel_seite,
            x: min_x,
            y: min_y,
            w: (max_x - min_x).max(0.0),
            h: (max_y - min_y).max(0.0),
        })
    }

    /// Inverse search: maps `(1-based page, x_pt, y_pt)` back to `(file, 1-based line)`.
    pub fn rueckwaerts(&self, seite: u32, x: f64, y: f64) -> Option<QuellStelle> {
        if !x.is_finite() || !y.is_finite() {
            return None;
        }
        // 1. Smallest box containing (x, y), preferring non-vbox records.
        let mut bester_treffer: Option<(&Eintrag, f64)> = None;
        for e in self.eintraege.iter().filter(|e| e.seite == seite) {
            if e.w > 0.0 && e.h > 0.0 && x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h {
                let flaeche = e.w * e.h;
                let besser = match bester_treffer {
                    None => true,
                    Some((alt, alt_f)) => {
                        (!e.ist_vbox && alt.ist_vbox)
                            || (e.ist_vbox == alt.ist_vbox && flaeche < alt_f)
                    }
                };
                if besser {
                    bester_treffer = Some((e, flaeche));
                }
            }
        }
        if let Some((e, _)) = bester_treffer {
            return self.zu_quelle(e);
        }

        // 2. Fallback: nearest record center on the same page.
        let naechster = self
            .eintraege
            .iter()
            .filter(|e| e.seite == seite)
            .min_by(|a, b| {
                let da = abstand_quadrat(a, x, y);
                let db = abstand_quadrat(b, x, y);
                da.total_cmp(&db)
            })?;
        self.zu_quelle(naechster)
    }

    fn zu_quelle(&self, e: &Eintrag) -> Option<QuellStelle> {
        let datei = self.eingaben.get(&e.tag)?.clone();
        Some(QuellStelle {
            datei,
            zeile: e.zeile,
        })
    }

    fn finde_tag(&self, datei: &str) -> Option<u32> {
        let gesucht = normiere_relativ_pfad(datei);
        if gesucht.is_empty() {
            return None;
        }
        // 1. Exact normalized match.
        if let Some((&tag, _)) = self.eingaben.iter().find(|(_, p)| *p == &gesucht) {
            return Some(tag);
        }
        // 2. Path suffix match (e.g. `kapitel/einleitung.tex` against `/abs/kapitel/einleitung.tex`).
        let suffix = format!("/{gesucht}");
        if let Some((&tag, _)) = self
            .eingaben
            .iter()
            .find(|(_, p)| p.ends_with(&suffix) || gesucht.ends_with(&format!("/{p}")))
        {
            return Some(tag);
        }
        // 3. Unique basename fallback.
        let name = gesucht.rsplit('/').next()?;
        let mut treffer = self
            .eingaben
            .iter()
            .filter(|(_, p)| p.rsplit('/').next() == Some(name));
        let (&tag, _) = treffer.next()?;
        treffer.next().is_none().then_some(tag)
    }
}

#[allow(clippy::too_many_arguments)]
fn parse_eintrag(
    art: u8,
    rest: &str,
    seite: u32,
    skala: f64,
    x_offset: f64,
    y_offset: f64,
    letztes_h: &mut f64,
    letztes_v: &mut f64,
) -> Option<Eintrag> {
    let mut teile = rest.split(':');
    let link = teile.next()?;
    let pos = teile.next()?;
    let groesse = teile.next();

    let mut link_teile = link.split(',');
    let tag: u32 = link_teile.next()?.parse().ok()?;
    let zeile: u32 = link_teile.next()?.parse().ok()?;

    let (hs, vs) = pos.split_once(',')?;
    let h_raw = parse_koord(hs, *letztes_h)?;
    let v_raw = parse_koord(vs, *letztes_v)?;
    *letztes_h = h_raw;
    *letztes_v = v_raw;

    let (w_raw, height_raw, depth_raw) = match groesse {
        Some(g) => {
            let mut gt = g.split(',');
            let w = gt
                .next()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|v| v.is_finite())
                .unwrap_or(0.0);
            let h = gt
                .next()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|v| v.is_finite())
                .unwrap_or(0.0);
            let d = gt
                .next()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|v| v.is_finite())
                .unwrap_or(0.0);
            (w, h, d)
        }
        None => (0.0, 0.0, 0.0),
    };

    // SyncTeX `v` is the baseline; box spans vertically from `v - H` to `v + D`.
    let x = (h_raw + x_offset) * skala;
    let y = (v_raw - height_raw + y_offset) * skala;
    let w = w_raw.max(0.0) * skala;
    let h = (height_raw + depth_raw).max(0.0) * skala;
    if !(x.is_finite() && y.is_finite() && w.is_finite() && h.is_finite()) {
        return None;
    }

    Some(Eintrag {
        tag,
        zeile,
        seite,
        x,
        y,
        w,
        h,
        ist_vbox: matches!(art, b'[' | b'v'),
    })
}

fn parse_koord(s: &str, vorher: f64) -> Option<f64> {
    if s == "=" {
        Some(vorher)
    } else {
        s.parse::<f64>().ok().filter(|v| v.is_finite())
    }
}

fn abstand_quadrat(e: &Eintrag, x: f64, y: f64) -> f64 {
    let cx = e.x + e.w * 0.5;
    let cy = e.y + e.h * 0.5;
    let dx = cx - x;
    let dy = cy - y;
    dx * dx + dy * dy
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    // 1 pt = 65536 sp when Unit=1, Magnification=1000.
    const BEISPIEL_SYNCTEX: &str = "\
SyncTeX Version:1
Input:1:./main.tex
Input:2:./kapitel/einleitung.tex
Output:main.pdf
Magnification:1000
Unit:1
X Offset:0
Y Offset:0
Content:
!120
{1
[1,10:4718592,6553600:26214400,6553600,0
(1,12:4718592,7864320:13107200,786432,131072
x1,12:4718592,7864320
)
(2,25:4718592,9830400:19660800,786432,131072
x2,25:=,=
)
]
}1
{2
(2,40:4718592,6553600:13107200,786432,0
)
}2
Postamble:
Count:5
SyncTeX Version:1
";

    #[test]
    fn forward_and_inverse_search_roundtrip_across_input_files() {
        let st = SyncTex::parse_str(BEISPIEL_SYNCTEX).unwrap();
        assert!(st.anzahl_eintraege() >= 5);

        // Forward: main.tex line 12 -> page 1, x=72 pt, baseline y=120 pt, H=12 pt, D=2 pt -> top=108 pt, h=14 pt.
        let stelle = st.vorwaerts("main.tex", 12).unwrap();
        assert_eq!(stelle.seite, 1);
        assert!((stelle.x - 72.0).abs() < 1e-6, "{stelle:?}");
        assert!((stelle.y - 108.0).abs() < 1e-6, "{stelle:?}");
        assert!((stelle.w - 200.0).abs() < 1e-6, "{stelle:?}");
        assert!((stelle.h - 14.0).abs() < 1e-6, "{stelle:?}");

        // Inverse: click inside that box returns main.tex line 12 (not the outer vbox on line 10!).
        let rueck = st.rueckwaerts(1, 100.0, 114.0).unwrap();
        assert_eq!(
            rueck,
            QuellStelle {
                datei: "main.tex".into(),
                zeile: 12,
            }
        );

        // Subfile via `\input`: kapitel/einleitung.tex line 25 (with `=,=` shorthand).
        let sub = st.vorwaerts("kapitel/einleitung.tex", 25).unwrap();
        assert_eq!(sub.seite, 1);
        assert!((sub.y - 138.0).abs() < 1e-6, "{sub:?}");
        let rueck_sub = st.rueckwaerts(1, 150.0, 144.0).unwrap();
        assert_eq!(
            rueck_sub,
            QuellStelle {
                datei: "kapitel/einleitung.tex".into(),
                zeile: 25,
            }
        );

        // Page 2 inverse search.
        let p2 = st.rueckwaerts(2, 90.0, 95.0).unwrap();
        assert_eq!(
            p2,
            QuellStelle {
                datei: "kapitel/einleitung.tex".into(),
                zeile: 40,
            }
        );
    }

    #[test]
    fn gzip_synctex_loads_identically_to_plain_text() {
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(BEISPIEL_SYNCTEX.as_bytes()).unwrap();
        let gz = enc.finish().unwrap();

        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("main.synctex.gz");
        std::fs::write(&pfad, &gz).unwrap();

        let st = SyncTex::laden(&pfad).unwrap();
        let stelle = st.vorwaerts("main.tex", 12).unwrap();
        assert_eq!(stelle.seite, 1);
        assert!((stelle.x - 72.0).abs() < 1e-6);

        // Rejects garbage input cleanly.
        assert!(SyncTex::parse_bytes(b"kein synctex").is_err());
    }

    #[test]
    fn parses_dynamic_input_lines_inside_content_section() {
        let synctex = "\
SyncTeX Version:1
Input:1:./main.tex
Output:main.pdf
Magnification:1000
Unit:1
X Offset:0
Y Offset:0
Content:
Input:2:./kapitel/einleitung.tex
{1
(2,15:4718592,7864320:13107200,786432,131072
)
}1
Input:3:./kapitel/methode.tex
{2
(3,30:4718592,6553600:13107200,786432,0
)
}2
Postamble:
Count:2
SyncTeX Version:1
";
        let st = SyncTex::parse_str(synctex).unwrap();

        let p1 = st.vorwaerts("kapitel/einleitung.tex", 15).unwrap();
        assert_eq!(p1.seite, 1);
        assert_eq!(
            st.rueckwaerts(1, 100.0, 114.0).unwrap(),
            QuellStelle {
                datei: "kapitel/einleitung.tex".into(),
                zeile: 15,
            }
        );

        let p2 = st.vorwaerts("kapitel/methode.tex", 30).unwrap();
        assert_eq!(p2.seite, 2);
        assert_eq!(
            st.rueckwaerts(2, 100.0, 95.0).unwrap(),
            QuellStelle {
                datei: "kapitel/methode.tex".into(),
                zeile: 30,
            }
        );
    }

    #[test]
    fn handles_empty_bom_crlf_multibyte_utf8_and_non_finite_records() {
        assert!(SyncTex::parse_str("").is_err());
        assert!(SyncTex::parse_str("\u{FEFF}\r\n").is_err());

        let synctex = "\u{FEFF}SyncTeX Version:1\r\n\
Input:1:\u{FEFF}./Übung_α_🧪.tex\r\n\
Unit:1\r\n\
Magnification:1000\r\n\
Content:\r\n\
{1\r\n\
(1,5:4718592,7864320:NaN,inf,0\r\n\
(1,6:1e308,1e308:1e308,1e308,0\r\n\
(1,7:4718592,7864320:13107200,786432,131072\r\n\
)\r\n\
}1\r\n";
        let st = SyncTex::parse_str(synctex).unwrap();
        let stelle = st.vorwaerts("Übung_α_🧪.tex", 7).unwrap();
        assert_eq!(stelle.seite, 1);
        assert!(stelle.x.is_finite() && stelle.y.is_finite());
        assert!(st.rueckwaerts(1, f64::NAN, 0.0).is_none());
        let rueck = st.rueckwaerts(1, 100.0, 114.0).unwrap();
        assert_eq!(rueck.datei, "Übung_α_🧪.tex");
        assert_eq!(rueck.zeile, 7);
    }
}
