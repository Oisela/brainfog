//! Where one task stands on an exercise sheet, computed from the PDF (UE6, code before AI).
//!
//! The tutor laid a task as an `ausschnitt` it chose itself and cut it off in the middle (test
//! 5 Dec: the frame ended at „b) Calculate“, formula (1) and the questions of b were missing).
//! Here the program finds the task's heading in the PDF's text with its position and frames
//! everything down to the next task's heading, without the sheet's head, over a page break as
//! one frame per page. The tutor gets the finished frames.

use lopdf::{Document, Encoding, Object, ObjectId};

use super::{mit_pdf_worker, pfad_pruefen};
use crate::bretter::uebung::aufgabe_zahl;
use crate::buehne::Bereich;
use crate::error::Result;
use crate::Vault;

/// One frame of a task: page (from 1) and the frame in fractions of the page from its top left.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stelle {
    pub seite: u32,
    pub bereich: Bereich,
    /// Width over height of the frame in points, so the tile shows it undistorted.
    pub seitenverhaeltnis: f64,
}

/// A line of text on a page: its baseline from the top of the page, left edge, font size, in
/// points.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Zeile {
    pub y: f64,
    pub x: f64,
    pub groesse: f64,
    pub text: String,
}

/// A page: width, height and its lines from top to bottom.
pub(crate) struct Seite {
    pub breite: f64,
    pub hoehe: f64,
    pub zeilen: Vec<Zeile>,
}

/// White space kept around the text, in points.
const RAND: f64 = 6.0;
/// A task of a sheet is not longer than this many pages; without a next heading it ends there.
const MAX_SEITEN: usize = 3;
/// A sheet the app has not read yet is read here up to this many pages.
const MAX_BLATT_SEITEN: usize = 20;
/// Words that may open a task's heading; without one a heading is a bare number („1 More Fun…“).
const WOERTER: &[&str] = &[
    "aufgabe", "exercise", "problem", "task", "übung", "uebung", "beispiel",
];

/// The frames of task `nr` on the sheet `quelle` (an ID of a source or a PDF path): `None` if the
/// PDF cannot be read here, has no text layer, or its heading is not found. Then the tutor
/// chooses the frame as before.
pub fn stellen(vault: &Vault, quelle: &str, nr: u32) -> Result<Option<Vec<Stelle>>> {
    let Some(f) = pfad_pruefen(vault, quelle)? else {
        return Ok(None);
    };
    mit_pdf_worker(move || {
        let Ok(doc) = Document::load(&f.pfad) else {
            return Ok(None);
        };
        let seiten: Vec<Seite> = doc
            .get_pages()
            .values()
            .map(|&id| seite_lesen(&doc, id))
            .collect();
        Ok(rahmen(&seiten, nr))
    })
}

/// Task `nr` word for word as it stands on the PDF `quelle`, heading included, to the next task's
/// heading (#2711): the tutor's outline shortens and rephrases, the statement must not. `None`
/// where there is no text or the heading is not found.
pub fn wortlaut(vault: &Vault, quelle: &str, nr: u32) -> Result<Option<String>> {
    let seiten = match super::aktuell(vault, quelle)? {
        Some(s) => s,
        None => super::sofort(vault, quelle, 1, MAX_BLATT_SEITEN)?
            .map(|(_, s)| s)
            .unwrap_or_default(),
    };
    let texte: Vec<&str> = seiten.iter().map(|s| s.text.as_str()).collect();
    Ok(wortlaut_aus(&texte, nr))
}

/// [`wortlaut`] from the text of the pages; a note is one page.
pub(crate) fn wortlaut_aus(texte: &[&str], nr: u32) -> Option<String> {
    let seiten: Vec<Seite> = texte
        .iter()
        .map(|t| Seite {
            breite: 0.0,
            hoehe: 0.0,
            zeilen: t
                .lines()
                .filter(|z| !z.trim().is_empty())
                .map(|z| Zeile {
                    y: 0.0,
                    x: 0.0,
                    groesse: 1.0,
                    text: z.trim_end().to_string(),
                })
                .collect(),
        })
        .collect();
    // A note writes its headings as Markdown.
    let kopf = |z: &Zeile| kopf(z.text.trim_start_matches(['#', '*', ' ']));
    let rumpf = rumpf(&seiten);
    let (p0, i0, wort) = rumpf.iter().enumerate().find_map(|(p, zs)| {
        zs.iter().enumerate().find_map(|(i, z)| {
            kopf(z)
                .filter(|&(n, _)| n == nr)
                .map(|(_, wort)| (p, i, wort))
        })
    })?;
    let zeilen: Vec<&str> = rumpf
        .iter()
        .skip(p0)
        .take(MAX_SEITEN)
        .flatten()
        .skip(i0)
        .enumerate()
        .take_while(|(i, z)| *i == 0 || !kopf(z).is_some_and(|(n, w)| n > nr && w == wort))
        .map(|(_, z)| z.text.as_str())
        .collect();
    Some(zeilen.join("\n"))
}

/// The task's heading: its number and whether a word like „Aufgabe“ opens it.
fn kopf(text: &str) -> Option<(u32, bool)> {
    let t = text.trim_start_matches('\u{FEFF}').trim();
    let klein = t.to_lowercase();
    let (rest, wort) = match WOERTER.iter().find_map(|w| klein.strip_prefix(w)) {
        Some(r) => (
            r.trim_start_matches(|c: char| c.is_whitespace() || c == '.'),
            true,
        ),
        None => (klein.as_str(), false),
    };
    let ziffern = rest.bytes().take_while(u8::is_ascii_digit).count();
    if ziffern == 0 || ziffern > 2 {
        return None;
    }
    let nr = rest[..ziffern].parse::<u32>().ok().filter(|&n| n > 0)?;
    if wort {
        // „Aufgabe 9.2“ is task 2 of sheet 9. A bare „1.2 Title“ stays a section inside its task.
        return aufgabe_zahl(rest).map(|n| (n, true));
    }
    // A bare number heads a task only with a title after it („1 More Fun“, „2. Optik“): a
    // formula line „2 x + 1“ or a page number does not.
    let titel = t
        .get(ziffern..)?
        .trim_start_matches(|c: char| c.is_whitespace() || ".):".contains(c));
    let erstes = titel.chars().next()?;
    (erstes.is_uppercase() && titel.chars().filter(|c| c.is_alphabetic()).count() >= 3)
        .then_some((nr, false))
}

fn normiert(z: &str) -> String {
    z.trim_start_matches('\u{FEFF}')
        .trim()
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| if c.is_ascii_digit() { '#' } else { c })
        .collect()
}

/// A page number alone („1“, „- 2 -“, „Seite 1 von 2“, „1/2“).
fn ist_seitenzahl(z: &str) -> bool {
    let n = normiert(z);
    let ohne: String = n
        .replace("seite", "")
        .replace("page", "")
        .replace("von", "")
        .replace("of", "");
    !ohne.is_empty() && ohne.chars().all(|c| "#-/.".contains(c)) && ohne.contains('#')
}

/// The lines of each page without the running head and foot: a first or last line that is a
/// page number or comes back as first or last line on another page.
fn rumpf(seiten: &[Seite]) -> Vec<Vec<&Zeile>> {
    let rand = |s: &Seite| -> Vec<String> {
        [s.zeilen.first(), s.zeilen.last()]
            .into_iter()
            .flatten()
            .map(|z| normiert(&z.text))
            .collect()
    };
    let raender: Vec<Vec<String>> = seiten.iter().map(rand).collect();
    seiten
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let n = s.zeilen.len();
            s.zeilen
                .iter()
                .enumerate()
                .filter(|(j, z)| {
                    if *j != 0 && *j + 1 != n {
                        return true;
                    }
                    let k = normiert(&z.text);
                    let wieder = raender
                        .iter()
                        .enumerate()
                        .any(|(o, r)| o != i && r.contains(&k));
                    !(ist_seitenzahl(&z.text) || (wieder && !k.is_empty()))
                })
                .map(|(_, z)| z)
                .collect()
        })
        .collect()
}

/// The frames of task `nr` from the lines of the pages (see [`stellen`]).
pub(crate) fn rahmen(seiten: &[Seite], nr: u32) -> Option<Vec<Stelle>> {
    let rumpf = rumpf(seiten);
    let (p0, i0, wort, groesse) = rumpf.iter().enumerate().find_map(|(p, zs)| {
        zs.iter().enumerate().find_map(|(i, z)| {
            kopf(&z.text)
                .filter(|&(n, _)| n == nr)
                .map(|(_, w)| (p, i, w, z.groesse))
        })
    })?;
    // The next task's heading: the same kind, a higher number, a bare number not in smaller type.
    let naechster = |z: &Zeile| {
        kopf(&z.text)
            .is_some_and(|(n, w)| n > nr && w == wort && (w || z.groesse >= groesse * 0.95))
    };
    let mut aus = Vec::new();
    for (p, zs) in rumpf.iter().enumerate().skip(p0).take(MAX_SEITEN) {
        let s = &seiten[p];
        if !s.breite.is_finite() || !s.hoehe.is_finite() || s.breite <= 0.0 || s.hoehe <= 0.0 {
            continue;
        }
        // On its own page the search starts after the heading, on the next pages at the top.
        let (ab, suche) = if p == p0 { (i0, i0 + 1) } else { (0, 0) };
        let ende = zs[suche..]
            .iter()
            .position(|z| naechster(z))
            .map(|i| suche + i);
        let drin = &zs[ab..ende.unwrap_or(zs.len())];
        if let Some(erste) = drin.first() {
            let oben = erste.y - erste.groesse - RAND;
            let unten = match ende {
                // Down to just above the next heading.
                Some(e) => zs[e].y - zs[e].groesse - RAND / 2.0,
                None => drin
                    .iter()
                    .map(|z| z.y + 0.35 * z.groesse + RAND)
                    .fold(f64::MIN, f64::max),
            };
            // Left from the leftmost text of the page, right as far in from the other edge:
            // the sheet's margins, so an equation number at the right stays in.
            let min_x = zs
                .iter()
                .map(|z| z.x)
                .filter(|x| x.is_finite())
                .fold(f64::INFINITY, f64::min);
            let links_max = (s.breite - 1.0).max(0.0);
            let links = if min_x.is_finite() {
                (min_x - RAND).clamp(0.0, links_max)
            } else {
                0.0
            };
            let rechts = (s.breite - links).max(links + 1.0).min(s.breite);
            let oben_max = (s.hoehe - 1.0).max(0.0);
            let oben = if oben.is_finite() {
                oben.clamp(0.0, oben_max)
            } else {
                0.0
            };
            let unten_min = (oben + 1.0).min(s.hoehe);
            let unten = if unten.is_finite() {
                unten.clamp(unten_min, s.hoehe)
            } else {
                s.hoehe
            };
            if unten <= oben || rechts <= links {
                continue;
            }
            let Some(seite_nr) = u32::try_from(p).ok().and_then(|n| n.checked_add(1)) else {
                continue;
            };
            let bereich = Bereich {
                x: runde(links / s.breite),
                y: runde(oben / s.hoehe),
                b: runde((rechts - links) / s.breite),
                h: runde((unten - oben) / s.hoehe),
            };
            aus.push(Stelle {
                seite: seite_nr,
                bereich,
                seitenverhaeltnis: (rechts - links) / (unten - oben),
            });
        }
        if ende.is_some() {
            break;
        }
    }
    (!aus.is_empty()).then_some(aus)
}

fn runde(v: f64) -> f64 {
    ((v * 1000.0).round() / 1000.0).clamp(0.0, 1.0)
}

fn zahl(o: &Object) -> Option<f64> {
    match o {
        Object::Integer(i) => Some(*i as f64),
        Object::Real(r) => r.is_finite().then_some(f64::from(*r)),
        _ => None,
    }
}

type Matrix = [f64; 6];
const EINS: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// `a` then `b`, as PDF matrices are applied.
fn mal(a: &Matrix, b: &Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

/// The page's box: its own `MediaBox` or one inherited from its parents; A4 without one.
fn kasten(doc: &Document, id: ObjectId) -> [f64; 4] {
    let mut dict = doc.get_dictionary(id).ok();
    for _ in 0..8 {
        let Some(d) = dict else { break };
        if let Ok(Object::Array(a)) = d.get_deref(b"MediaBox", doc) {
            let v: Vec<f64> = a.iter().filter_map(zahl).collect();
            if v.len() == 4 && (v[2] - v[0]).abs() > 0.0 && (v[3] - v[1]).abs() > 0.0 {
                return [v[0], v[1], v[2], v[3]];
            }
        }
        dict = d
            .get(b"Parent")
            .and_then(Object::as_reference)
            .and_then(|r| doc.get_dictionary(r))
            .ok();
    }
    [0.0, 0.0, 595.0, 842.0]
}

/// Text shown by one operand list, decoded as well as the font allows (formula fonts may give
/// nothing: their place still counts).
fn text_von(enc: Option<&Encoding>, ops: &[Object], aus: &mut String) {
    for o in ops {
        match o {
            Object::String(b, _) => {
                if let Some(t) = enc.and_then(|e| Document::decode_text(e, b).ok()) {
                    aus.push_str(&t);
                }
            }
            Object::Array(a) => text_von(enc, a, aus),
            // A big kern in TJ is a space between words.
            o if zahl(o).is_some_and(|k| k < -100.0) => aus.push(' '),
            _ => {}
        }
    }
}

/// The lines of one page, read from its content stream with lopdf. A page lopdf cannot read
/// has no lines.
fn seite_lesen(doc: &Document, id: ObjectId) -> Seite {
    let [x0, y0, x1, y1] = kasten(doc, id);
    let (breite, hoehe) = ((x1 - x0).abs().max(1.0), (y1 - y0).abs().max(1.0));
    let mut stuecke: Vec<Zeile> = Vec::new();
    let encs: Vec<(Vec<u8>, Encoding)> = doc
        .get_page_fonts(id)
        .map(|f| {
            f.into_iter()
                .filter_map(|(n, d)| d.get_font_encoding(doc).ok().map(|e| (n, e)))
                .collect()
        })
        .unwrap_or_default();
    if let Ok(inhalt) = doc.get_and_decode_page_content(id) {
        let (mut ctm, mut stapel) = (EINS, Vec::new());
        let (mut tm, mut tlm, mut tl, mut groesse) = (EINS, EINS, 0.0, 0.0);
        let mut font: Option<Vec<u8>> = None;
        for op in &inhalt.operations {
            let n: Vec<f64> = op.operands.iter().filter_map(zahl).collect();
            let td = |tx: f64, ty: f64, tlm: &Matrix| mal(&[1.0, 0.0, 0.0, 1.0, tx, ty], tlm);
            match op.operator.as_str() {
                "q" => stapel.push(ctm),
                "Q" => ctm = stapel.pop().unwrap_or(EINS),
                "cm" if n.len() == 6 => ctm = mal(&[n[0], n[1], n[2], n[3], n[4], n[5]], &ctm),
                "BT" => (tm, tlm) = (EINS, EINS),
                "Tf" => {
                    font = op
                        .operands
                        .first()
                        .and_then(|o| o.as_name().ok())
                        .map(<[u8]>::to_vec);
                    groesse = n.last().copied().unwrap_or(0.0);
                }
                "TL" if !n.is_empty() => tl = n[0],
                "Td" | "TD" if n.len() == 2 => {
                    if op.operator == "TD" {
                        tl = -n[1];
                    }
                    tlm = td(n[0], n[1], &tlm);
                    tm = tlm;
                }
                "Tm" if n.len() == 6 => {
                    tlm = [n[0], n[1], n[2], n[3], n[4], n[5]];
                    tm = tlm;
                }
                "T*" => {
                    tlm = td(0.0, -tl, &tlm);
                    tm = tlm;
                }
                "Tj" | "TJ" | "'" | "\"" => {
                    if op.operator != "Tj" && op.operator != "TJ" {
                        tlm = td(0.0, -tl, &tlm);
                        tm = tlm;
                    }
                    let m = mal(&tm, &ctm);
                    let mut text = String::new();
                    let enc = font
                        .as_ref()
                        .and_then(|f| encs.iter().find(|(n, _)| n == f).map(|(_, e)| e));
                    let ops = if op.operator == "\"" {
                        op.operands.get(2..).unwrap_or(&[])
                    } else {
                        &op.operands[..]
                    };
                    text_von(enc, ops, &mut text);
                    stuecke.push(Zeile {
                        y: y1 - m[5],
                        x: m[4] - x0,
                        groesse: (groesse * (m[2] * m[2] + m[3] * m[3]).sqrt()).abs(),
                        text,
                    });
                }
                _ => {}
            }
        }
    }
    Seite {
        breite,
        hoehe,
        zeilen: zeilen_aus(stuecke),
    }
}

/// Pieces of text on about the same baseline make one line, left to right.
pub(crate) fn zeilen_aus(mut stuecke: Vec<Zeile>) -> Vec<Zeile> {
    stuecke
        .retain(|s| s.groesse.is_finite() && s.groesse > 0.0 && s.y.is_finite() && s.x.is_finite());
    stuecke.sort_by(|a, b| a.y.total_cmp(&b.y));
    let mut gruppen: Vec<Vec<Zeile>> = Vec::new();
    for s in stuecke {
        match gruppen.last_mut() {
            Some(g) if (s.y - g[0].y).abs() <= 0.3 * g[0].groesse.max(s.groesse) => g.push(s),
            _ => gruppen.push(vec![s]),
        }
    }
    gruppen
        .into_iter()
        .map(|mut g| {
            g.sort_by(|a, b| a.x.total_cmp(&b.x));
            let text = g
                .iter()
                .map(|s| s.text.trim_start_matches('\u{FEFF}').trim())
                .filter(|t| !t.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            Zeile {
                y: g.iter().map(|s| s.y).fold(f64::MIN, f64::max),
                x: g[0].x,
                groesse: g.iter().map(|s| s.groesse).fold(0.0, f64::max),
                text,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests;
