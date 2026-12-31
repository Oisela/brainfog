//! Where the tutor's elements go (0.7, G2). The tutor never gives board coordinates: he says
//! `neben`, `unter` or `an` another element, or nothing, and the core finds the place, by the
//! boxes the app shows (else guessed ones, `stunde::rahmen`). See `docs/format/bretter.md`,
//! "Der Tutor am Brett".

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use super::matrix;
use super::stunde::{rahmen, umfasst};
use super::{BrettStand, Wer};

/// Whether a `brett` tile showing `ziel` on `brett` closes a circle (0.8.9): `brett` is `ziel` or
/// lies as a tile on it or on a board shown there, at any depth. Boards that are not there end the
/// way; each board is read once, so a circle already in the logs (two devices) ends too.
pub(super) fn kreis(vault: &crate::Vault, brett: &str, ziel: &str) -> crate::error::Result<bool> {
    let mut offen = vec![ziel.to_string()];
    let mut gesehen = std::collections::HashSet::new();
    while let Some(b) = offen.pop() {
        if b == brett {
            return Ok(true);
        }
        if !gesehen.insert(b.clone()) {
            continue;
        }
        let Ok((ordner, _)) = super::finde(vault, &b) else {
            continue;
        };
        let (z, _) = super::rechnen(&super::log_zeilen(&ordner)?);
        offen.extend(
            z.elemente
                .iter()
                .flatten()
                .filter(|l| art(&l.element) == "brett")
                .filter_map(|l| l.element.get("ziel")?.as_str().map(str::to_string)),
        );
    }
    Ok(false)
}

/// `[x, y, b, h]` in board units.
pub type Kiste = [f64; 4];

/// Room between two tiles of a call, and between a block and what lies above it: whole units, at least the 32 px the surface keeps (`geometrie.ts`, `ABSTAND_MIN`, BL1), so it rarely has to push.
const ABSTAND: f64 = 4.0;
/// Room between two lines of one calculation: they stand close by design (rule 5), as on the surface.
const ZEILE_ABSTAND: f64 = 2.0;
/// Room between sub-boxes sharing one `rechenrahmen` Matrix cell.
const RAHMEN_ABSTAND: f64 = 2.0;
/// Share of cell width given to the main `rechnung` in a 2-wide `rechenrahmen`.
const RAHMEN_RECHNUNG_ANTEIL: f64 = 0.62;
const BLOCK: f64 = 4.0;
/// A row of a block is at most this wide (about what he sees at 100 %), then the next begins.
const BREITE: f64 = 100.0;
/// What lies is taller than this share of its width: the next block starts a new column at the
/// top, so "Ganzes Brett" fills a wide screen instead of one narrow column (test Z1).
const HOCH: f64 = 0.75;
/// The app frames a sketch of the tutor with its title 3 units above the drawing (test Z1); that
/// head is kept free like the drawing.
const KOPF: f64 = 3.0;
/// The frame reaches 1.4 units left and right of the drawing and 1.2 below it (test Z1b: a note
/// lay on its bottom edge); kept free like its head, rounded up to whole units.
const RAND: f64 = 2.0;
/// A note on the whiteboard, counted without its formulas; more is said in the `satz` (rule 8).
pub const MAX_MERKSATZ: usize = 80;
/// Kinds a label or a part of a sketch may sit on: drawings, which the surface never pushes apart.
pub(super) const WIRTE: &[&str] = &["pfad", "kasten", "bild"];

/// An element that lies: its box, kind, number of lines (of a `rechnung` or `tabelle`), for
/// a `zeile` the calculation it belongs to, for a `pfeil` its line `[x0, y0, x1, y1]`, whether
/// the learner laid it, and whether a `kasten` shows a title strip at its top.
#[derive(Debug, Clone)]
pub struct Liegt {
    pub id: String,
    pub kiste: Kiste,
    pub art: String,
    pub zeilen: usize,
    pub rechnung: String,
    pub linie: Option<[f64; 4]>,
    pub ich: bool,
    pub hat_titel: bool,
    /// Its cell in a Matrix-Raster (0.9, WBA2): it stays there and is never pushed.
    pub zelle: Option<super::matrix::Zelle>,
}

impl Liegt {
    /// Its box with the frame of a sketch ([`KOPF`], [`RAND`]), which nothing may cover.
    fn platz(&self) -> Kiste {
        let [x, y, b, h] = self.kiste;
        match self.art.as_str() {
            "pfad" if !self.ich => [x - RAND, y - KOPF, b + 2.0 * RAND, h + KOPF + RAND],
            _ => self.kiste,
        }
    }
}

fn art(el: &Map<String, Value>) -> &str {
    el.get("art").and_then(Value::as_str).unwrap_or_default()
}

fn rechnung(el: &Map<String, Value>) -> String {
    el.get("rechnung")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .into()
}

fn linie(el: &Map<String, Value>) -> Option<[f64; 4]> {
    let p = |k: &str, i: usize| el.get(k)?.get(i)?.as_f64();
    (art(el) == "pfeil").then_some([p("von", 0)?, p("von", 1)?, p("nach", 0)?, p("nach", 1)?])
}

/// Default width and height in board units when a loose tile omits `b` or `h`.
fn standard_groesse(art: &str) -> Option<(f64, f64)> {
    match art {
        "dreid" => Some((36.0, 36.0)),
        "pfad" => Some((24.0, 24.0)),
        "loesungsblatt" => Some((80.0, 113.0)),
        "kasten" | "tafel" | "applet" | "lektion" | "notiz" | "pdf" | "brett" | "web"
        | "gruppe" | "ausschnitt" | "bild" | "frage" | "graph" | "tabelle" | "abfrage"
        | "anwendung" | "kopie" => Some((matrix::ZELLE_B, matrix::ZELLE_H)),
        _ => None,
    }
}

/// Whether a new `feynman` tile in a Matrix cell omitted both spans and defaults to 2×2.
pub(super) fn feynman_ohne_span(el: &Map<String, Value>) -> bool {
    art(el) == "abfrage"
        && el.get("abfrage").and_then(Value::as_str) == Some("feynman")
        && el.get("col").is_some_and(|v| !v.is_null())
        && el.get("row").is_some_and(|v| !v.is_null())
        && el.get("spanB").is_none_or(Value::is_null)
        && el.get("spanH").is_none_or(Value::is_null)
}

fn zelle(el: &Map<String, Value>) -> Option<matrix::Zelle> {
    // `lege` runs before the core drops the raster fields of lines and strokes.
    if !matrix::traegt(art(el)) {
        return None;
    }
    matrix::aus(el).ok()?.zelle()
}

fn zeilen(el: &Map<String, Value>) -> usize {
    el.get("zeilen")
        .and_then(Value::as_array)
        .map_or(0, Vec::len)
}

pub(super) fn hat_titel(el: &Map<String, Value>) -> bool {
    art(el) == "kasten"
        && el
            .get("titel")
            .and_then(Value::as_str)
            .is_some_and(|t| !t.trim().is_empty())
}

/// What lies on `st`, each with the box the app shows (`gezeigt`), else the guessed one.
pub fn liegt(st: &BrettStand, gezeigt: &BTreeMap<String, [i32; 4]>) -> Vec<Liegt> {
    st.elemente
        .iter()
        .map(|l| {
            let id = l.element.get("id").and_then(Value::as_str).unwrap_or("");
            Liegt {
                zelle: zelle(&l.element),
                id: id.to_string(),
                kiste: gezeigt
                    .get(id)
                    .map_or_else(|| rahmen(&l.element), |k| k.map(f64::from)),
                art: art(&l.element).to_string(),
                zeilen: zeilen(&l.element),
                rechnung: rechnung(&l.element),
                linie: linie(&l.element),
                ich: l.wer == Wer::Ich,
                hat_titel: hat_titel(&l.element),
            }
        })
        .collect()
}

/// A text of the tutor is a note, not running text (rule 8): at most [`MAX_MERKSATZ`] characters
/// outside `$…$`, and never an empty sheet-hint placeholder (T6e).
pub fn pruefe_merksatz(text: &str) -> Result<(), String> {
    let sauber = super::ohne_leeren_hinweis(text);
    if !text.trim().is_empty() && sauber.is_empty() {
        return Err(
            "Ein leerer Hinweis („Hinweis vom Blatt: keiner“) gehört nicht aufs Whiteboard.".into(),
        );
    }
    let n = sauber.split('$').step_by(2).flat_map(str::chars).count();
    if n > MAX_MERKSATZ {
        return Err(format!(
            "`text` hat {n} Zeichen; auf dem Whiteboard steht nur ein Merksatz (höchstens {MAX_MERKSATZ}, Formeln in $…$ nicht gezählt). Längeres sagst du im `satz`."
        ));
    }
    Ok(())
}

pub(super) fn auf(a: &Kiste, b: &Kiste) -> bool {
    a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
}

/// Whether the line `[x0, y0, x1, y1]` runs through the box (Liang–Barsky); touching is not through.
pub(super) fn quer(l: &[f64; 4], k: &Kiste) -> bool {
    let (mut t0, mut t1) = (0.0_f64, 1.0_f64);
    for (d, von, bis) in [
        (l[2] - l[0], k[0] - l[0], k[0] + k[2] - l[0]),
        (l[3] - l[1], k[1] - l[1], k[1] + k[3] - l[1]),
    ] {
        if d == 0.0 {
            if von >= 0.0 || bis <= 0.0 {
                return false;
            }
            continue;
        }
        t0 = t0.max((von / d).min(bis / d));
        t1 = t1.min((von / d).max(bis / d));
    }
    t0 < t1
}

/// A label off the arrows that lie (test Z1: "E" sat on its arrow's head): beside a steep arrow,
/// above or below a flat one, the first side that stays in `feld` (the drawing) and is free.
fn neben_pfeilen(mut k: Kiste, feld: Option<Kiste>, liegt: &[Liegt]) -> Kiste {
    let drin = |k: &Kiste| {
        feld.is_none_or(|f| {
            k[0] >= f[0] && k[1] >= f[1] && k[0] + k[2] <= f[0] + f[2] && k[1] + k[3] <= f[1] + f[3]
        })
    };
    let frei = |k: &Kiste| !liegt.iter().filter_map(|l| l.linie).any(|l| quer(&l, k));
    // Each move clears one arrow; a label among more arrows than that keeps the last try.
    for _ in 0..liegt.len() {
        let Some(l) = liegt.iter().filter_map(|l| l.linie).find(|l| quer(l, &k)) else {
            break;
        };
        let steil = (l[3] - l[1]).abs() > (l[2] - l[0]).abs();
        let seiten = if steil {
            [
                [l[0].max(l[2]) + 0.5, k[1]],
                [l[0].min(l[2]) - 0.5 - k[2], k[1]],
            ]
        } else {
            [
                [k[0], l[1].min(l[3]) - 0.5 - k[3]],
                [k[0], l[1].max(l[3]) + 0.5],
            ]
        };
        let versuche = seiten.map(|[x, y]| [x, y, k[2], k[3]]);
        k = versuche
            .into_iter()
            .find(|v| drin(v) && frei(v))
            .or_else(|| versuche.into_iter().find(drin))
            .unwrap_or(versuche[0]);
    }
    k
}

/// A label off the labels already on its drawing `feld` (Befund 3 of the version test 0.8: „Normale
/// n“ on „Feld E“): the nearest free place in whole units below, above, right or left, inside the
/// drawing and off the arrows; with none free it keeps its place.
fn neben_namen(k: Kiste, feld: Kiste, liegt: &[Liegt]) -> Kiste {
    let innen = |k: &Kiste| {
        k[0] >= feld[0]
            && k[1] >= feld[1]
            && k[0] + k[2] <= feld[0] + feld[2]
            && k[1] + k[3] <= feld[1] + feld[3]
    };
    let namen: Vec<Kiste> = liegt
        .iter()
        .filter(|l| l.art == "text" && innen(&l.kiste))
        .map(|l| l.kiste)
        .collect();
    let frei = |k: &Kiste| {
        !namen.iter().any(|n| auf(k, n))
            && !liegt.iter().filter_map(|l| l.linie).any(|l| quer(&l, k))
    };
    if !namen.iter().any(|n| auf(&k, n)) {
        return k;
    }
    // Whole units, as the place is rounded to them afterwards.
    let [x, y] = [k[0].round(), k[1].round()];
    (1..=feld[2].max(feld[3]) as i64)
        .map(|i| i as f64)
        .flat_map(|s| [[0.0, s], [0.0, -s], [s, 0.0], [-s, 0.0]])
        .map(|[dx, dy]| [x + dx, y + dy, k[2], k[3]])
        .find(|v| innen(v) && frei(v))
        .unwrap_or(k)
}

/// Minimum size of a newly laid `dreid` tile in board units so its content stays readable (Z3-K, 23).
const MIN_DREID_B: f64 = 28.0;
const MIN_DREID_H: f64 = 24.0;

/// The elements of a call with their number, a 3D model moved to right after the sketch before it
/// and its parts (`an` it): laid there, nothing laid between takes its place beside the sketch
/// (Z1d, Z3-K, point 23). Explicit `neben`/`unter` pointing to the sketch or one of its parts stays.
fn skizze_dann_dreid(neu: Vec<&mut Map<String, Value>>) -> Vec<(usize, &mut Map<String, Value>)> {
    let ohne = |el: &Map<String, Value>, k: &str| el.get(k).is_none_or(Value::is_null);
    let mut neu: Vec<_> = neu.into_iter().enumerate().collect();
    for i in 0..neu.len() {
        let el = &neu[i].1;
        if art(el) != "dreid" || !ohne(el, "an") {
            continue;
        }
        let Some(s) = (0..i).rev().find(|&j| {
            let el = &neu[j].1;
            matches!(art(el), "pfad" | "kasten") && ohne(el, "an")
        }) else {
            continue;
        };
        let id = neu[s].1.get("id").cloned();
        let skizze_ids: Vec<Value> = neu[s..i]
            .iter()
            .filter(|(_, e)| {
                id.as_ref()
                    .is_some_and(|sid| e.get("id") == Some(sid) || e.get("an") == Some(sid))
            })
            .filter_map(|(_, e)| e.get("id").cloned())
            .collect();
        let auf_skizze = |k: &str| neu[i].1.get(k).is_some_and(|v| skizze_ids.contains(v));
        if auf_skizze("neben") || auf_skizze("unter") {
            continue;
        }
        let nach = (s..i)
            .rev()
            .find(|&j| j == s || neu[j].1.get("an") == id.as_ref())
            .unwrap_or(s);
        let d = neu.remove(i);
        // Beside the sketch wins over an `unter`/`neben` on a formula or other tile between them.
        d.1.remove("unter");
        d.1.remove("neben");
        neu.insert(nach + 1, d);
    }
    neu
}

/// How far past its field a point still means the edge (0.8, S5); farther is something else.
const UEBER_RAND: f64 = 25.0;

/// `[px, py]` in the field 0–100 of a tile, as in `pfad.d`.
fn im_feld(v: &Value, feld: &str) -> Result<[f64; 2], String> {
    let p: Vec<f64> = v
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_f64)
        .filter(|z| (-UEBER_RAND..=100.0 + UEBER_RAND).contains(z))
        .map(|z| z.clamp(0.0, 100.0))
        .collect();
    <[f64; 2]>::try_from(p)
        .map_err(|_| format!("`{feld}` ist `[x, y]` im Feld der Kachel, je 0 bis 100."))
}

fn neben_oder_unter(l: &Liegt, w: &Liegt) -> bool {
    let wp = w.platz();
    let [wk_x, wk_y, wk_b, wk_h] = w.kiste;
    let [x, y, _, h] = l.kiste;
    auf(&l.kiste, &wp)
        || ((x - (wk_x + wk_b + 1.0)).abs() <= 1.0 && y + h >= wk_y - 1.0 && y <= wk_y + wk_h + 1.0)
        || ((x - (wp[0] + wp[2] + ABSTAND)).abs() <= 1.0
            && y + h >= wp[1] - 1.0
            && y <= wp[1] + wp[3] + 1.0)
        || ((x - wp[0]).abs() <= 1.0 && (y - (wp[1] + wp[3] + ABSTAND)).abs() <= 1.0)
}

fn soll_auto_matrix(liegt: &[Liegt]) -> bool {
    if liegt.iter().any(|l| l.zelle.is_some()) {
        return true;
    }
    // `an`/`neben`/`unter` are stripped on save, so walk anchors starting from sketches/lines.
    let mut nicht_alt: Vec<bool> = liegt
        .iter()
        .map(|l| l.ich || l.art == "weg" || matches!(l.art.as_str(), "pfad" | "zeile"))
        .collect();
    loop {
        let mut neu = false;
        for (i, l) in liegt.iter().enumerate() {
            if nicht_alt[i] || !matrix::traegt(&l.art) {
                continue;
            }
            let an_anker = liegt.iter().enumerate().any(|(j, w)| {
                nicht_alt[j]
                    && !w.ich
                    && w.art != "weg"
                    && matrix::traegt(&w.art)
                    && neben_oder_unter(l, w)
            });
            if an_anker {
                nicht_alt[i] = true;
                neu = true;
            }
        }
        if !neu {
            break;
        }
    }
    !liegt
        .iter()
        .enumerate()
        .any(|(i, l)| !nicht_alt[i] && matrix::traegt(&l.art))
}

fn auto_span(el: &Map<String, Value>, idx: usize) -> (u32, u32) {
    if art(el) == "abfrage" && el.get("abfrage").and_then(Value::as_str) == Some("feynman") {
        return (2, 2);
    }
    if art(el) == "ausschnitt" {
        let [_, _, b, h] = rahmen(el);
        return if b > 0.0 && h > b { (1, 2) } else { (1, 1) };
    }
    match idx % 4 {
        0 => (2, 1),
        1 => (2, 2),
        2 => (1, 2),
        _ => (1, 1),
    }
}

/// Keeps an `ausschnitt`'s aspect ratio (picture height + source line) inside a Matrix cell.
fn passe_ausschnitt(el: &Map<String, Value>, max_b: f64, max_h: f64) -> (f64, f64) {
    const QUELLZEILE: f64 = 4.0;
    let (Some(eb), Some(eh)) = (
        el.get("b").and_then(Value::as_f64).filter(|&v| v > 0.0),
        el.get("h")
            .and_then(Value::as_f64)
            .filter(|&v| v > QUELLZEILE),
    ) else {
        return (max_b, max_h);
    };
    let ratio = (eh - QUELLZEILE) / eb;
    let fit_h = (max_b * ratio).ceil().max(1.0) + QUELLZEILE;
    if fit_h <= max_h {
        (max_b, fit_h)
    } else {
        let fit_b = ((max_h - QUELLZEILE).max(1.0) / ratio)
            .floor()
            .max(1.0)
            .min(max_b);
        (fit_b, max_h)
    }
}

/// Stacks `n` sub-boxes vertically inside `box_` with [`RAHMEN_ABSTAND`], clamped to `box_`.
fn stapel_vertikal(box_: Kiste, n: usize) -> Vec<Kiste> {
    if n == 0 {
        return Vec::new();
    }
    let [x, y, b, h] = box_;
    let (b, h) = (b.max(1.0), h.max(1.0));
    if n == 1 {
        return vec![[x, y, b, h]];
    }
    let netto = (h - (n - 1) as f64 * RAHMEN_ABSTAND).max(1.0);
    let slot_h = (netto / n as f64).floor().max(1.0);
    (0..n)
        .map(|i| {
            let sy = (y + i as f64 * (slot_h + RAHMEN_ABSTAND)).min(y + h - 1.0);
            let sh = if i + 1 == n {
                (y + h - sy).max(1.0)
            } else {
                slot_h.min((y + h - sy).max(1.0))
            };
            [x, sy, b, sh]
        })
        .collect()
}

/// Splits a 2-wide cell box into left (~62% for `rechnung`) and right (for side formulas).
fn rahmen_spalten(kiste: Kiste) -> (Kiste, Kiste) {
    let [kx, ky, kb, kh] = kiste;
    let kh = kh.max(1.0);
    let max_links = (kb - RAHMEN_ABSTAND - 1.0).max(1.0);
    let links_b = ((kb - RAHMEN_ABSTAND) * RAHMEN_RECHNUNG_ANTEIL)
        .floor()
        .clamp(1.0, max_links);
    let rechts_x = (kx + links_b + RAHMEN_ABSTAND).min(kx + kb - 1.0);
    let rechts_b = (kx + kb - rechts_x).max(1.0);
    ([kx, ky, links_b, kh], [rechts_x, ky, rechts_b, kh])
}

/// Computes non-overlapping sub-boxes inside `zell_kiste` for new tiles of one `rechenrahmen`.
fn rahmen_sub_kisten(
    z: &matrix::Zelle,
    zell_kiste: Kiste,
    vorher: &[&Liegt],
    arten: &[&str],
) -> Vec<Kiste> {
    let stapel_nach = |ziel: Kiste, alt: &[&Liegt], anzahl: usize| -> Vec<Kiste> {
        if alt.is_empty() {
            return stapel_vertikal(ziel, anzahl);
        }
        let start_y = alt
            .iter()
            .map(|l| l.kiste[1] + l.kiste[3])
            .fold(ziel[1], f64::max)
            + RAHMEN_ABSTAND;
        if start_y < ziel[1] + ziel[3] - 1.0 {
            let rest = [
                ziel[0],
                start_y,
                ziel[2],
                (ziel[1] + ziel[3] - start_y).max(1.0),
            ];
            stapel_vertikal(rest, anzahl)
        } else {
            let alle = stapel_vertikal(ziel, alt.len() + anzahl);
            alle[alt.len()..].to_vec()
        }
    };

    let hat_rechnung = vorher.iter().any(|l| l.art == "rechnung") || arten.contains(&"rechnung");
    // Side `formel` tiles laid before their `rechnung` in a 2-wide frame take the right column
    // so a later `rechnung` fits cleanly on the left without overlapping.
    let zwei_spalten = z.b >= 2
        && (hat_rechnung
            || (vorher.iter().all(|l| l.art == "formel") && arten.iter().all(|&a| a == "formel")));
    if !zwei_spalten {
        return stapel_nach(zell_kiste, vorher, arten.len());
    }

    let (links, rechts) = rahmen_spalten(zell_kiste);
    let mut ergebnis = vec![rechts; arten.len()];
    let mut haupt_alt = vorher.iter().position(|l| l.art == "rechnung");
    let mut rechts_pos = Vec::new();
    for (idx, &a) in arten.iter().enumerate() {
        if haupt_alt.is_none() && a == "rechnung" {
            ergebnis[idx] = links;
            haupt_alt = Some(usize::MAX);
        } else {
            rechts_pos.push(idx);
        }
    }
    if !rechts_pos.is_empty() {
        let alt_rechts: Vec<&Liegt> = vorher
            .iter()
            .enumerate()
            .filter(|(i, _)| Some(*i) != haupt_alt)
            .map(|(_, l)| *l)
            .collect();
        let slots = stapel_nach(rechts, &alt_rechts, rechts_pos.len());
        for (pos, slot) in rechts_pos.into_iter().zip(slots) {
            ergebnis[pos] = slot;
        }
    }
    ergebnis
}

fn setze_matrix_kiste(el: &mut Map<String, Value>, kiste: Kiste) {
    let (ziel_b, ziel_h) = if art(el) == "ausschnitt" {
        passe_ausschnitt(el, kiste[2], kiste[3])
    } else {
        (kiste[2], kiste[3])
    };
    let felder = super::felder_der_art(art(el)).unwrap_or_default();
    for (k, v) in [
        ("x", kiste[0]),
        ("y", kiste[1]),
        ("b", ziel_b),
        ("h", ziel_h),
    ] {
        if felder.contains(&k) {
            el.insert(k.into(), json!(v as i64));
        }
    }
}

/// Sets the place of each new element of one call, in order, and takes the tutor's words for it
/// (`neben`, `unter`, `an`, `zeile`, `punkt`) off again, so the log keeps the format it has.
///
/// - `an`: on a drawing ([`WIRTE`]): at `punkt` of its field (0–100), without one right beside it
///   at half height (a label sits at its part, rule 4). `pfeil` and `strich` always need it; their
///   points are in that field.
/// - `neben`: right of that element, with `zeile` at the height of that line (a side calculation).
/// - `unter`: below that element.
/// - nothing, for a `zeile`: below the last `zeile` of its `rechnung`, so the steps of one
///   calculation stand one under the other (rule 5).
/// - nothing: the first below everything that lies, the next ones right of the one before, a new
///   row once [`BREITE`] is full.
///
/// A place that is taken moves on (right or down) until it is free: tiles never overlap (rule 1).
/// `x` and `y` of the tutor do not count.
pub fn lege(liegt: Vec<Liegt>, neu: Vec<&mut Map<String, Value>>) -> Result<(), String> {
    lege_ab(liegt, neu, None, None, None)
}

/// Places a `brett_block` call: on new or matrix boards without legacy non-matrix tiles, elements
/// lacking `col`/`row` (and `neben`/`unter`/`an`) automatically receive a free 2D Matrix-Raster
/// cell (`raster`, `col`, `row`, `spanB`, `spanH`, `buchstabe`). Legacy boards stay untouched.
/// When a lesson plan runs on the board, `plan_auto_matrix` overrides the heuristic (`Some(true)`
/// if its `weg.matrix` is set, `Some(false)` if empty).
pub fn lege_block(
    liegt: Vec<Liegt>,
    neu: Vec<&mut Map<String, Value>>,
    vorher: Option<&BrettStand>,
    geplant: &std::collections::BTreeSet<(String, String)>,
    plan_auto_matrix: Option<bool>,
) -> Result<(), String> {
    let mut buchstaben = geplant.clone();
    if let Some(st) = vorher {
        for l in &st.elemente {
            let id = l.element.get("id").and_then(Value::as_str);
            if !liegt.iter().any(|x| Some(x.id.as_str()) == id) {
                continue;
            }
            if let Ok(mx) = matrix::aus(&l.element) {
                if let Some(b) = mx.buchstabe {
                    let r = mx.raster.unwrap_or_default();
                    buchstaben.insert((r, b));
                }
            }
        }
    }
    lege_ab(liegt, neu, None, Some(buchstaben), plan_auto_matrix)
}

/// Start at the reservation for a single inserted lesson tile.
pub fn lege_am(
    liegt: Vec<Liegt>,
    neu: Vec<&mut Map<String, Value>>,
    [x, y, b, _]: Kiste,
) -> Result<(), String> {
    lege_ab(liegt, neu, Some([x, y, b]), None, None)
}

fn lege_ab(
    mut liegt: Vec<Liegt>,
    neu: Vec<&mut Map<String, Value>>,
    anker: Option<[f64; 3]>,
    auto_buchstaben: Option<std::collections::BTreeSet<(String, String)>>,
    plan_auto_matrix: Option<bool>,
) -> Result<(), String> {
    let vorher_len = liegt.len();
    let mut neu = skizze_dann_dreid(neu);
    let auto_active = anker.is_none()
        && auto_buchstaben.is_some()
        && plan_auto_matrix.unwrap_or_else(|| soll_auto_matrix(&liegt));
    let mut belegt_buchstaben = auto_buchstaben.unwrap_or_default();
    let default_raster = if liegt.iter().any(|l| {
        l.zelle
            .as_ref()
            .is_some_and(|z| z.raster == matrix::STANDARD_RASTER)
    }) {
        matrix::STANDARD_RASTER.to_string()
    } else {
        liegt
            .iter()
            .find_map(|l| l.zelle.as_ref().map(|z| z.raster.clone()))
            .filter(|r| !r.is_empty())
            .unwrap_or_else(|| matrix::STANDARD_RASTER.to_string())
    };
    let mut belegt_zellen: Vec<matrix::Zelle> = Vec::new();
    let mut auto_idx = 0usize;
    if auto_active {
        belegt_zellen.extend(liegt.iter().filter_map(|l| l.zelle.clone()));
        auto_idx = belegt_zellen
            .iter()
            .filter(|z| z.raster == default_raster)
            .count();
        for (_, el) in &neu {
            if let Some(z) = zelle(el) {
                belegt_zellen.push(z);
            }
            if let Ok(mx) = matrix::aus(el) {
                if let Some(b) = mx.buchstabe {
                    let r = mx.raster.unwrap_or_else(|| default_raster.clone());
                    belegt_buchstaben.insert((r, b));
                }
            }
        }
    }
    // His own notes and strokes do not steer the tutor's flow; they only stand in its way.
    // With a sketch's head: a column that begins with a sketch begins at its title (review 2).
    let alles: Vec<Kiste> = liegt.iter().filter(|l| !l.ich).map(Liegt::platz).collect();
    let vor = |x: f64| {
        umfasst(
            &alles
                .iter()
                .copied()
                .filter(|k| k[0] < x)
                .collect::<Vec<_>>(),
        )
    };
    let breite = anker
        .and_then(|[_, _, b]| (b > 0.0).then_some(b))
        .unwrap_or(BREITE);
    let start = anker
        .map(|[x, y, _]| [x, y])
        .unwrap_or_else(|| match umfasst(&alles) {
            None => [2.0, 2.0],
            Some(a) if a[3] > a[2] * HOCH => [a[0] + a[2] + BLOCK, a[1]],
            Some(a) => {
                // Below the last column. A column began at the top, [`BLOCK`] right of all before it
                // (less 1 for rounding; a row keeps [`ABSTAND`]), and only when that was taller than wide.
                let links = alles
                    .iter()
                    .filter(|k| k[1] < a[1] + ABSTAND)
                    .map(|k| k[0])
                    .filter(|&x| {
                        vor(x)
                            .is_some_and(|v| v[0] + v[2] <= x - (BLOCK - 1.0) && v[3] > v[2] * HOCH)
                    })
                    .fold(a[0], f64::max);
                let spalte: Vec<Kiste> = alles.iter().copied().filter(|k| k[0] >= links).collect();
                let s = umfasst(&spalte).unwrap_or(a);
                [links, s[1] + s[3] + BLOCK]
            }
        });
    // The tile before in the flow, the top of its row, and the bottom of all this call laid.
    let mut letzte: Option<Kiste> = None;
    // The frame of the last sketch this call laid, for a 3D model beside it.
    let mut skizze: Option<Kiste> = None;
    let (mut reihe, mut unten) = (start[1], start[1] - ABSTAND);
    let matrix_ursprung = |liegt: &[Liegt], raster: &str, unten: f64| {
        if let Some(l) = liegt.iter().find(|l| {
            l.zelle
                .as_ref()
                .is_some_and(|lz| lz.raster == raster && lz.rahmen.is_none())
        }) {
            return matrix::ursprung(l.zelle.as_ref().unwrap(), l.kiste);
        }
        if let Some(l) = liegt[vorher_len..]
            .iter()
            .find(|l| l.zelle.as_ref().is_some_and(|lz| lz.raster == raster))
        {
            return matrix::ursprung(l.zelle.as_ref().unwrap(), l.kiste);
        }
        if let Some(anker_l) = liegt[..vorher_len]
            .iter()
            .find(|l| l.zelle.as_ref().is_some_and(|lz| lz.raster == raster))
        {
            let lz = anker_l.zelle.as_ref().unwrap();
            let zell_kacheln: Vec<&Liegt> = liegt[..vorher_len]
                .iter()
                .filter(|l| l.zelle.as_ref() == Some(lz))
                .collect();
            let min_x = zell_kacheln
                .iter()
                .map(|l| l.kiste[0])
                .fold(f64::INFINITY, f64::min);
            let min_y = zell_kacheln
                .iter()
                .map(|l| l.kiste[1])
                .fold(f64::INFINITY, f64::min);
            let mut k = [min_x, min_y, 0.0, 0.0];
            if lz.rahmen.is_some() && lz.b >= 2 && zell_kacheln.iter().all(|l| l.art == "formel") {
                let voll = matrix::kiste([0.0, 0.0], lz);
                let (_, rechts) = rahmen_spalten(voll);
                k[0] -= rechts[0] - voll[0];
            }
            return matrix::ursprung(lz, k);
        }
        match anker {
            Some([x, y, _]) => [x, y],
            None => [start[0], unten + ABSTAND],
        }
    };
    let mut rahmen_kacheln: Vec<(usize, matrix::Zelle, Kiste)> = Vec::new();
    for (pos, (i, el)) in neu.iter_mut().enumerate() {
        let i = *i;
        let el: &mut Map<String, Value> = el;
        let feld = format!("elemente[{i}]");
        let [neben, unter, an, zeile, punkt] = ["neben", "unter", "an", "zeile", "punkt"]
            .map(|k| el.remove(k).filter(|v| !v.is_null()));
        if anker.is_some() && (neben.is_some() || unter.is_some() || an.is_some()) {
            return Err(format!(
                "`{feld}`: Der Einschub legt den Platz der Kachel fest."
            ));
        }
        if [&neben, &unter, &an].iter().filter(|v| v.is_some()).count() > 1 {
            return Err(format!(
                "`{feld}`: nur eines von `neben`, `unter` und `an`."
            ));
        }
        // Validate explicit Matrix-Raster fields before `auto_active` sees `zelle(el) == None`
        // and silently overwrites invalid values like `spanB: 3` with `auto_span`.
        if matrix::traegt(art(el)) {
            matrix::aus(el).map_err(|f| format!("`{feld}`: {f}"))?;
        }
        // #3083: on new or matrix boards, a `brett_block` element without coordinates gets a free
        // 2D Matrix-Raster cell instead of falling back to the legacy vertical stack.
        // Calculation lines (`zeile`) stay stacked under their `rechnung` (rule 5); drawings
        // (`pfad`) keep their aspect ratio because the app stretches them to `b`/`h`.
        if auto_active
            && neben.is_none()
            && unter.is_none()
            && an.is_none()
            && !matches!(art(el), "zeile" | "pfad")
            && matrix::traegt(art(el))
            && zelle(el).is_none()
        {
            if art(el) == "text" {
                let text = el.get("text").and_then(Value::as_str).unwrap_or_default();
                pruefe_merksatz(text).map_err(|f| format!("`{feld}`: {f}"))?;
            }
            let raster = el
                .get("raster")
                .and_then(Value::as_str)
                .filter(|r| !r.trim().is_empty())
                .map_or_else(|| default_raster.clone(), str::to_string);
            let (sb, sh) = auto_span(el, auto_idx);
            let ursprung = matrix_ursprung(&liegt, &raster, unten);
            let frei = matrix::freie_zelle(sb, |col, row| {
                let kand = matrix::Zelle {
                    raster: raster.clone(),
                    col,
                    row,
                    b: sb,
                    h: sh,
                    rahmen: None,
                };
                let k = matrix::kiste(ursprung, &kand);
                !belegt_zellen.iter().any(|b| matrix::ueberlappen(b, &kand))
                    && !liegt.iter().any(|l| auf(&k, &l.platz()))
            });
            if let Some((col, row)) = frei {
                el.insert("raster".into(), json!(raster));
                el.insert("col".into(), json!(col));
                el.insert("row".into(), json!(row));
                el.insert("spanB".into(), json!(sb));
                el.insert("spanH".into(), json!(sh));
                if el.get("buchstabe").is_none_or(Value::is_null) {
                    if let Some(ch) = ('A'..='Z')
                        .map(|c| c.to_string())
                        .find(|b| !belegt_buchstaben.contains(&(raster.clone(), b.clone())))
                    {
                        belegt_buchstaben.insert((raster.clone(), ch.clone()));
                        el.insert("buchstabe".into(), json!(ch));
                    }
                }
                belegt_zellen.push(matrix::Zelle {
                    raster,
                    col,
                    row,
                    b: sb,
                    h: sh,
                    rahmen: None,
                });
                auto_idx += 1;
            }
        }
        // A tile in a Matrix-Raster cell lies where its cell is: never pushed, never in the flow.
        if let Some(mut z) = zelle(el) {
            let feynman_default = feynman_ohne_span(el);
            if feynman_default {
                (z.b, z.h) = (2, 2);
            }
            if neben.is_some() || unter.is_some() || an.is_some() {
                return Err(format!(
                    "`{feld}`: Die Matrix-Zelle (`col`, `row`) legt den Platz fest, ohne `neben`, `unter` oder `an`."
                ));
            }
            let ursprung = matrix_ursprung(&liegt, &z.raster, unten);
            if let Some(l) = liegt.iter().find(|l| {
                l.art != "weg"
                    && l.zelle
                        .as_ref()
                        .is_some_and(|lz| matrix::ueberlappen(lz, &z))
            }) {
                return Err(format!(
                    "`{feld}`: Die Matrix-Zelle {}/{} ist schon belegt ({}).",
                    z.col, z.row, l.id
                ));
            }
            if feynman_default {
                el.insert("spanB".into(), json!(2));
                el.insert("spanH".into(), json!(2));
            }
            let kiste = matrix::kiste(ursprung, &z);
            if z.rahmen.is_some() {
                rahmen_kacheln.push((pos, z.clone(), kiste));
            } else {
                setze_matrix_kiste(el, kiste);
            }
            let neu = Liegt {
                id: el.get("id").and_then(Value::as_str).unwrap_or("").into(),
                kiste,
                art: art(el).to_string(),
                zeilen: zeilen(el),
                rechnung: rechnung(el),
                linie: None,
                ich: false,
                hat_titel: hat_titel(el),
                zelle: Some(z),
            };
            unten = unten.max(kiste[1] + kiste[3]);
            letzte = None;
            liegt.push(neu);
            continue;
        }
        let finde = |v: &Value, k: &str| -> Result<Liegt, String> {
            liegt
                .iter()
                .find(|l| Some(l.id.as_str()) == v.as_str())
                .cloned()
                .ok_or(format!(
                    "`{feld}.{k}`: {v} liegt nicht auf diesem Brett und nicht vor diesem Element im Aufruf."
                ))
        };
        let art = art(el).to_string();
        let unter = unter.or_else(|| {
            let r = rechnung(el);
            (art == "zeile" && neben.is_none() && an.is_none())
                .then(|| {
                    liegt
                        .iter()
                        .rev()
                        .find(|l| l.art == "zeile" && l.rechnung == r)
                })
                .flatten()
                .map(|l| json!(l.id))
        });
        if art == "text" {
            let text = el.get("text").and_then(Value::as_str).unwrap_or_default();
            pruefe_merksatz(text).map_err(|f| format!("`{feld}`: {f}"))?;
        }
        let frei = matches!(art.as_str(), "pfeil" | "strich");
        if !frei {
            el.remove("x");
            el.remove("y");
            if let Some((sb, sh)) = standard_groesse(&art) {
                for (k, v) in [("b", sb), ("h", sh)] {
                    if el.get(k).is_none_or(Value::is_null) {
                        el.insert(k.into(), json!(v as i64));
                    }
                }
            }
        }
        let [_, _, b, h] = rahmen(el);
        if art == "dreid" && (b < MIN_DREID_B || h < MIN_DREID_H) {
            return Err(format!(
                "`{feld}`: Eine `dreid`-Kachel ist mindestens {MIN_DREID_B} mal {MIN_DREID_H} \
                 Einheiten groß (hier {b} × {h}), damit man darin etwas erkennt (Vorlage `3d-feld`: 36 × 36)."
            ));
        }
        let (rand, kopf) = if art == "pfad" {
            (RAND, KOPF)
        } else {
            (0.0, 0.0)
        };
        let kiste = if let Some(an) = &an {
            let w = finde(an, "an")?;
            if !WIRTE.contains(&w.art.as_str()) {
                return Err(format!(
                    "`{feld}.an`: nur an eine Zeichnung ({}); eine Kachel ({}) beschriftest du in ihren eigenen Feldern oder legst es `neben` sie.",
                    WIRTE.join(", "),
                    w.art
                ));
            }
            let [wx, wy, wb, wh] = w.kiste;
            let welt = |p: [f64; 2]| [wx + p[0] / 100.0 * wb, wy + p[1] / 100.0 * wh];
            if frei {
                // In whole numbers the core would move a short arrow; these keep their decimals.
                let um =
                    |v: &Value, k: &str| im_feld(v, &format!("{feld}.{k}")).map(|p| json!(welt(p)));
                match art.as_str() {
                    "pfeil" => {
                        for k in ["von", "nach"] {
                            let p = um(el.get(k).unwrap_or(&Value::Null), k)?;
                            el.insert(k.into(), p);
                        }
                    }
                    _ => {
                        let punkte = el.get("punkte").and_then(Value::as_array).cloned();
                        let punkte: Vec<Value> = punkte
                            .unwrap_or_default()
                            .iter()
                            .map(|p| um(p, "punkte"))
                            .collect::<Result<_, _>>()?;
                        el.insert("punkte".into(), punkte.into());
                    }
                }
                rahmen(el)
            } else {
                let (k, feld) = match &punkt {
                    // Inside the drawing, even at its edge: "Q" hung out below its frame (test Z1).
                    Some(p) => {
                        let [x, y] = welt(im_feld(p, &format!("{feld}.punkt"))?);
                        // A part of the drawing sits on its point, a label at it (Z1d, point
                        // 23: the charge's circle sat beside the middle of its field lines).
                        let [x, y] = match WIRTE.contains(&art.as_str()) {
                            true => [x - b / 2.0, y - h / 2.0],
                            false => [x, y],
                        };
                        // Keep a titled box's title strip clear when there is room below it.
                        let mit_titel =
                            w.art == "kasten" && w.hat_titel && wh > super::felder::TITEL;
                        let oben = if mit_titel {
                            wy + super::felder::TITEL
                        } else {
                            wy
                        };
                        let fh = wy + wh - oben;
                        // Fit nested drawings below the title so they do not stick out at the bottom.
                        let h = if mit_titel && WIRTE.contains(&art.as_str()) && h > fh && fh >= 1.0
                        {
                            let h = fh.floor();
                            el.insert("h".into(), json!(h as i64));
                            h
                        } else {
                            h
                        };
                        let x = x.min(wx + wb - b).max(wx);
                        let y = y.min(wy + wh - h).max(oben);
                        ([x, y, b, h], Some([wx, oben, wb, fh]))
                    }
                    None => ([wx + wb + 1.0, wy + (wh - h) / 2.0, b, h], None),
                };
                let k = neben_pfeilen(k, feld, &liegt);
                let [x, y, _, _] = match (feld, art.as_str()) {
                    (Some(f), "text") => neben_namen(k, f, &liegt),
                    _ => k,
                };
                // Whole units, without rounding out of the drawing again; lower bound wins when wider/taller.
                let [x, y] = match feld {
                    Some([fx, fy, fb, fh]) => [
                        x.round().min((fx + fb - b).floor()).max(fx.ceil()),
                        y.round().min((fy + fh - h).floor()).max(fy.ceil()),
                    ],
                    None => [x.round(), y.round()],
                };
                [x, y, b, h]
            }
        } else if frei {
            return Err(format!(
                "`{feld}`: `an` fehlt. Ein {art} gehört an eine Zeichnung (`an`: ID oder Nummer, Punkte in ihrem Feld 0–100); ein Pfeil zwischen Kacheln ist `verbinde`."
            ));
        } else {
            // Where it would like to lie, with a sketch's frame, and which way it gives way: 0 right, 1 down.
            let (b, h) = (b + 2.0 * rand, h + kopf + rand);
            let ab = match &unter {
                Some(u) if art == "zeile" && finde(u, "unter")?.art == "zeile" => ZEILE_ABSTAND,
                _ => ABSTAND,
            };
            let (mut k, weg) = if let Some(n) = &neben {
                let w = finde(n, "neben")?;
                let dy = match zeile.as_ref().map(|z| z.as_u64().map(|z| z as usize)) {
                    None => 0.0,
                    Some(Some(z)) if z < w.zeilen => w.kiste[3] * z as f64 / w.zeilen as f64,
                    Some(_) => {
                        return Err(format!(
                            "`{feld}.zeile`: {} hat {} Zeilen (ab 0).",
                            w.id, w.zeilen
                        ))
                    }
                };
                // Past a sketch's frame, not only its drawing.
                let wp = w.platz();
                ([wp[0] + wp[2] + ABSTAND, w.kiste[1] + dy, b, h], 0)
            } else if let Some(u) = &unter {
                let w = finde(u, "unter")?;
                let wp = w.platz();
                ([wp[0], wp[1] + wp[3] + ab, b, h], 1)
            } else {
                match letzte {
                    // "Skizze und daneben 3D" (test Z1b, point 23): a legend or formula between
                    // them must not push the model below everything.
                    _ if art == "dreid" && skizze.is_some() => {
                        let s = skizze.unwrap_or_default();
                        ([s[0] + s[2] + ABSTAND, s[1], b, h], 0)
                    }
                    // A note (Merksatz, Schluss) starts its own row at the block's left edge (test Z1).
                    Some(l) if art != "text" && l[0] + l[2] + ABSTAND + b <= start[0] + breite => {
                        ([l[0] + l[2] + ABSTAND, reihe, b, h], 0)
                    }
                    _ => ([start[0], unten + ABSTAND, b, h], 1),
                }
            };
            k[0] = k[0].round();
            k[1] = k[1].round();
            // Each move passes one more box and only goes one way, so this ends.
            while let Some(im) = liegt.iter().map(Liegt::platz).find(|l| auf(&k, l)) {
                k[weg] = (im[weg] + im[weg + 2] + ab).ceil();
            }
            letzte = Some(k);
            if matches!(art.as_str(), "pfad" | "kasten" | "graph") {
                skizze = Some(k);
            }
            if neben.is_some() || unter.is_some() || weg == 1 {
                reihe = k[1];
            }
            [k[0] + rand, k[1] + kopf, b - 2.0 * rand, h - kopf - rand]
        };
        if !frei {
            el.insert("x".into(), json!(kiste[0] as i64));
            el.insert("y".into(), json!(kiste[1] as i64));
        }
        let neu = Liegt {
            zelle: None,
            id: el.get("id").and_then(Value::as_str).unwrap_or("").into(),
            kiste,
            zeilen: zeilen(el),
            rechnung: rechnung(el),
            linie: linie(el),
            hat_titel: hat_titel(el),
            art,
            ich: false,
        };
        let p = neu.platz();
        unten = unten.max(p[1] + p[3]);
        liegt.push(neu);
    }
    if !rahmen_kacheln.is_empty() {
        let mut gruppen: Vec<(matrix::Zelle, Kiste, Vec<usize>)> = Vec::new();
        for (pos, z, kiste) in rahmen_kacheln {
            if let Some((_, _, pos_liste)) = gruppen.iter_mut().find(|(gz, _, _)| *gz == z) {
                pos_liste.push(pos);
            } else {
                gruppen.push((z, kiste, vec![pos]));
            }
        }
        for (z, zell_kiste, positionen) in gruppen {
            let vorher: Vec<&Liegt> = liegt[..vorher_len]
                .iter()
                .filter(|l| l.zelle.as_ref() == Some(&z))
                .collect();
            let arten: Vec<&str> = positionen.iter().map(|&p| art(neu[p].1)).collect();
            let sub_kisten = rahmen_sub_kisten(&z, zell_kiste, &vorher, &arten);
            for (pos, sub) in positionen.into_iter().zip(sub_kisten) {
                setze_matrix_kiste(neu[pos].1, sub);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn el(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    fn lege_alle(liegt: Vec<Liegt>, neu: &mut [Map<String, Value>]) -> Result<Vec<Kiste>, String> {
        lege(liegt, neu.iter_mut().collect())?;
        Ok(neu.iter().map(rahmen).collect())
    }

    fn alt(id: &str, kiste: Kiste) -> Liegt {
        Liegt {
            zelle: None,
            id: id.into(),
            kiste,
            art: "graph".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        }
    }

    fn zelle(col: u32, row: u32) -> matrix::Zelle {
        matrix::Zelle {
            raster: "1".into(),
            col,
            row,
            b: 1,
            h: 1,
            rahmen: None,
        }
    }

    fn tafel(id: &str, extra: Value) -> Map<String, Value> {
        let mut e =
            el(json!({"art": "tafel", "id": id, "x": 0, "y": 0, "b": 10, "h": 10, "ziel": "z"}));
        e.extend(extra.as_object().unwrap().clone());
        e
    }

    #[test]
    fn matrix_cells_lie_on_their_grid_are_never_pushed_and_loose_tiles_avoid_them() {
        let z0 = zelle(0, 0);
        let mut zelle0 = alt("a0", matrix::kiste([100.0, 100.0], &z0));
        zelle0.zelle = Some(z0);
        // A loose tile lies where the next cell of raster 1 goes.
        let frei = alt("frei", [160.0, 100.0, 20.0, 20.0]);
        let mut neu = vec![
            tafel(
                "b",
                json!({"raster": "1", "col": 1, "row": 0, "spanB": 2, "spanH": 3}),
            ),
            tafel("c", json!({})),
        ];
        let k = lege_alle(vec![zelle0, frei], &mut neu).unwrap();
        // Same raster origin as a0, exactly on the grid, spanning 2×3 cells: not pushed.
        assert_eq!(k[0], [163.0, 103.0, 116.0, 140.0]);
        // The loose tile in the same call avoids the cell.
        assert!(!auf(&k[1], &k[0]), "{k:?}");
    }

    #[test]
    fn a_new_raster_starts_in_the_flow_and_a_taken_cell_or_a_place_word_is_refused() {
        let mut neu = vec![tafel("a", json!({"raster": "2", "col": 0, "row": 0}))];
        let k = lege_alle(Vec::new(), &mut neu).unwrap();
        assert_eq!(k[0], [5.0, 5.0, 56.0, 44.0]);
        let z = zelle(0, 0);
        let mut belegt = alt("a0", matrix::kiste([0.0, 0.0], &z));
        belegt.zelle = Some(matrix::Zelle { b: 2, h: 2, ..z });
        let mut neu = vec![tafel("b", json!({"raster": "1", "col": 1, "row": 1}))];
        let f = lege_alle(vec![belegt.clone()], &mut neu).unwrap_err();
        assert!(f.contains("schon belegt"), "{f}");
        let mut neu = vec![tafel(
            "c",
            json!({"raster": "1", "col": 3, "row": 0, "neben": "a0"}),
        )];
        let f = lege_alle(vec![belegt], &mut neu).unwrap_err();
        assert!(f.contains("legt den Platz fest"), "{f}");
    }

    #[test]
    fn an_arrow_with_raster_fields_takes_no_cell() {
        let mut pfeil = el(
            json!({"art": "pfeil", "id": "p", "von": [0, 0], "nach": [9, 9],
            "raster": "1", "col": 0, "row": 0}),
        );
        assert_eq!(super::zelle(&pfeil), None);
        pfeil.insert("art".into(), "strich".into());
        assert_eq!(super::zelle(&pfeil), None);
        // Without `an` it is refused like any arrow, not laid in the cell.
        pfeil.insert("art".into(), "pfeil".into());
        assert!(lege_alle(Vec::new(), &mut [pfeil]).is_err());
    }

    #[test]
    fn a_calculation_and_its_side_formula_share_one_cell() {
        let z = matrix::Zelle {
            raster: "1".into(),
            col: 0,
            row: 0,
            b: 2,
            h: 2,
            rahmen: Some("r".into()),
        };
        let zell_kiste = matrix::kiste([2.0, 2.0], &z);
        let r =
            json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2, "rechenrahmen": "r"});
        let mut neu = vec![tafel("a", r.clone()), tafel("b", r)];
        let k = lege_alle(Vec::new(), &mut neu).unwrap();
        assert!(!auf(&k[0], &k[1]), "{k:?}");
        for box_ in &k {
            assert!(
                box_[0] >= zell_kiste[0]
                    && box_[1] >= zell_kiste[1]
                    && box_[0] + box_[2] <= zell_kiste[0] + zell_kiste[2]
                    && box_[1] + box_[3] <= zell_kiste[1] + zell_kiste[3],
                "{box_:?} outside {zell_kiste:?}"
            );
        }
    }

    #[test]
    fn rechenrahmen_places_calculation_and_side_formulas_without_overlap() {
        let in_zelle = |k: Kiste, zell: Kiste| {
            k[0] >= zell[0]
                && k[1] >= zell[1]
                && k[2] >= 1.0
                && k[3] >= 1.0
                && k[0] + k[2] <= zell[0] + zell[2]
                && k[1] + k[3] <= zell[1] + zell[3]
        };
        let paarweise_frei = |ks: &[Kiste]| {
            for (i, a) in ks.iter().enumerate() {
                for (j, b) in ks.iter().enumerate().skip(i + 1) {
                    assert!(!auf(a, b), "box {i} {a:?} overlaps box {j} {b:?}");
                }
            }
        };
        let rechnung_el = |id: &str, extra: Value| {
            let mut e = el(json!({
                "art": "rechnung",
                "id": id,
                "titel": "Rechnung",
                "zeilen": [{"links": "$F$", "rechts": "$m \\cdot a$"}]
            }));
            e.extend(extra.as_object().unwrap().clone());
            e
        };
        let formel_el = |id: &str, extra: Value| {
            let mut e = el(json!({
                "art": "formel",
                "id": id,
                "formel": "$a = \\Delta v / \\Delta t$",
                "herkunft": "hergeleitet"
            }));
            e.extend(extra.as_object().unwrap().clone());
            e
        };

        // 1. Canary: 2×2 calculation + 1 side formula.
        let z22 = matrix::Zelle {
            raster: "1".into(),
            col: 0,
            row: 0,
            b: 2,
            h: 2,
            rahmen: Some("r".into()),
        };
        let k22 = matrix::kiste([2.0, 2.0], &z22);
        let r22 =
            json!({"raster": "1", "col": 0, "row": 0, "spanB": 2, "spanH": 2, "rechenrahmen": "r"});
        let mut neu = vec![
            rechnung_el("calc", r22.clone()),
            formel_el("side", r22.clone()),
        ];
        let k = lege_alle(Vec::new(), &mut neu).unwrap();
        paarweise_frei(&k);
        assert!(k.iter().all(|&b| in_zelle(b, k22)), "{k:?} vs {k22:?}");
        assert!(
            k[0][0] < k[1][0],
            "calculation sits left of side formula: {k:?}"
        );

        // 2. 2×2 calculation + 3 side formulas stacked on the right.
        let mut neu = vec![
            rechnung_el("calc", r22.clone()),
            formel_el("f1", r22.clone()),
            formel_el("f2", r22.clone()),
            formel_el("f3", r22.clone()),
        ];
        let k = lege_alle(Vec::new(), &mut neu).unwrap();
        paarweise_frei(&k);
        assert!(k.iter().all(|&b| in_zelle(b, k22)), "{k:?} vs {k22:?}");
        assert!(k[1][1] < k[2][1] && k[2][1] < k[3][1], "{k:?}");

        // 3. spanB == 1 (1×2): vertical stacking inside the cell.
        let z12 = matrix::Zelle {
            b: 1,
            h: 2,
            ..z22.clone()
        };
        let k12 = matrix::kiste([2.0, 2.0], &z12);
        let r12 =
            json!({"raster": "1", "col": 0, "row": 0, "spanB": 1, "spanH": 2, "rechenrahmen": "r"});
        let mut neu = vec![
            rechnung_el("calc", r12.clone()),
            formel_el("f1", r12.clone()),
            formel_el("f2", r12),
        ];
        let k = lege_alle(Vec::new(), &mut neu).unwrap();
        paarweise_frei(&k);
        assert!(k.iter().all(|&b| in_zelle(b, k12)), "{k:?} vs {k12:?}");
        assert!(k[0][1] < k[1][1] && k[1][1] < k[2][1], "{k:?}");

        // 4. Reversed order (side formula before calculation) in one call.
        let mut neu = vec![
            formel_el("side", r22.clone()),
            rechnung_el("calc", r22.clone()),
        ];
        let k = lege_alle(Vec::new(), &mut neu).unwrap();
        paarweise_frei(&k);
        assert!(k.iter().all(|&b| in_zelle(b, k22)), "{k:?} vs {k22:?}");
        assert!(
            k[1][0] < k[0][0],
            "calculation still left of side formula: {k:?}"
        );

        // 5. Reversed order across two separate calls (side formula already laid, then calculation).
        let mut f = vec![formel_el("side", r22.clone())];
        let kf = lege_alle(Vec::new(), &mut f).unwrap();
        let mut f_liegt = alt("side", kf[0]);
        f_liegt.art = "formel".into();
        f_liegt.zelle = Some(z22.clone());
        let mut c = vec![rechnung_el("calc", r22.clone())];
        let kc = lege_alle(vec![f_liegt], &mut c).unwrap();
        assert!(!auf(&kf[0], &kc[0]), "{kf:?} vs {kc:?}");
        assert!(
            in_zelle(kf[0], k22) && in_zelle(kc[0], k22),
            "{kf:?} {kc:?} vs {k22:?}"
        );
        assert!(kc[0][0] < kf[0][0], "{kc:?} vs {kf:?}");

        // 6. spanB == 1: formel before rechnung, then a second call in the same raster keeps origin [2, 2].
        let r12 =
            json!({"raster": "1", "col": 0, "row": 0, "spanB": 1, "spanH": 2, "rechenrahmen": "r"});
        let mut neu = vec![formel_el("f1", r12.clone()), rechnung_el("calc", r12)];
        let k_s1 = lege_alle(Vec::new(), &mut neu).unwrap();
        paarweise_frei(&k_s1);
        assert!(
            k_s1.iter().all(|&b| in_zelle(b, k12)),
            "{k_s1:?} vs {k12:?}"
        );
        let mut l_f = alt("f1", k_s1[0]);
        l_f.art = "formel".into();
        l_f.zelle = Some(z12.clone());
        let mut l_r = alt("calc", k_s1[1]);
        l_r.art = "rechnung".into();
        l_r.zelle = Some(z12);
        let mut next = vec![tafel("next", json!({"raster": "1", "col": 1, "row": 0}))];
        let k_next = lege_alle(vec![l_f, l_r], &mut next).unwrap();
        assert_eq!(
            k_next[0],
            matrix::kiste([2.0, 2.0], &zelle(1, 0)),
            "raster origin must stay [2, 2] after spanB=1 formel+rechnung"
        );

        // 7. spanB == 2: three separate calls formel -> formel -> rechnung, no overlap, stable origin.
        let mut call1 = vec![formel_el("f1", r22.clone())];
        let k1 = lege_alle(Vec::new(), &mut call1).unwrap();
        let mut l1 = alt("f1", k1[0]);
        l1.art = "formel".into();
        l1.zelle = Some(z22.clone());
        let mut call2 = vec![formel_el("f2", r22.clone())];
        let k2 = lege_alle(vec![l1.clone()], &mut call2).unwrap();
        let mut l2 = alt("f2", k2[0]);
        l2.art = "formel".into();
        l2.zelle = Some(z22.clone());
        let mut call3 = vec![rechnung_el("calc", r22.clone())];
        let k3 = lege_alle(vec![l1, l2], &mut call3).unwrap();
        let alle3 = [k1[0], k2[0], k3[0]];
        paarweise_frei(&alle3);
        assert!(
            alle3.iter().all(|&b| in_zelle(b, k22)),
            "{alle3:?} vs {k22:?}"
        );
        assert!(k3[0][0] < k1[0][0] && k3[0][0] < k2[0][0], "{alle3:?}");
        assert!(k1[0][1] < k2[0][1], "f2 stacks below f1: {alle3:?}");

        // 8. spanB == 2: separate calls rechnung -> formel.
        let mut cr = vec![rechnung_el("calc", r22.clone())];
        let kr = lege_alle(Vec::new(), &mut cr).unwrap();
        let mut lr = alt("calc", kr[0]);
        lr.art = "rechnung".into();
        lr.zelle = Some(z22);
        let mut cf = vec![formel_el("side", r22)];
        let kf = lege_alle(vec![lr], &mut cf).unwrap();
        assert!(!auf(&kr[0], &kf[0]), "{kr:?} vs {kf:?}");
        assert!(
            in_zelle(kr[0], k22) && in_zelle(kf[0], k22),
            "{kr:?} {kf:?} vs {k22:?}"
        );
        assert!(kr[0][0] < kf[0][0], "{kr:?} vs {kf:?}");
    }

    #[test]
    fn zwischen_kachel_starts_at_its_reserved_place() {
        let mut neu = el(json!({"art": "graph", "id": "tile", "x": 400, "y": 400}));
        lege_am(
            vec![alt("later", [10.0, 200.0, 30.0, 30.0])],
            vec![&mut neu],
            [10.0, 75.0, 96.0, 54.0],
        )
        .unwrap();
        assert_eq!((neu["x"].as_i64(), neu["y"].as_i64()), (Some(10), Some(75)));
    }

    #[test]
    fn a_block_goes_below_everything_in_rows_and_nothing_overlaps() {
        let liegt = vec![
            alt("a", [10.0, 5.0, 40.0, 20.0]),
            alt("b", [60.0, 0.0, 30.0, 50.0]),
        ];
        let mut neu = vec![
            // His own coordinates do not count: this one would lie on `a`.
            el(json!({"id": "1", "art": "graph", "x": 12, "y": 6, "b": 40, "h": 30})),
            el(json!({"id": "2", "art": "rechnung", "zeilen": [{}, {}, {}]})),
            el(json!({"id": "3", "art": "graph", "b": 40, "h": 20})),
            el(json!({"id": "4", "art": "text", "text": "Merksatz"})),
        ];
        let k = lege_alle(liegt.clone(), &mut neu).unwrap();
        // Below all that lies, at its left edge; the calculation right beside the graph.
        assert_eq!(k[0][..2], [10.0, 54.0]);
        assert_eq!(k[1][..2], [54.0, 54.0]);
        // 40 more do not fit into 100: a new row below the highest of the first.
        assert_eq!(k[2][..2], [10.0, 88.0]);
        // The note starts its own row at the left edge, below the row before (test Z1).
        assert_eq!(k[3][..2], [10.0, 112.0]);
        let alle: Vec<Kiste> = liegt.iter().map(|l| l.kiste).chain(k).collect();
        for (i, a) in alle.iter().enumerate() {
            assert!(alle[i + 1..].iter().all(|b| !auf(a, b)), "{a:?} overlaps");
        }
        // The words of the tutor are gone, the log keeps its format.
        assert!(neu.iter().all(|e| e["x"].is_i64() && e["y"].is_i64()));

        let mut leer = vec![el(json!({"id": "1", "art": "formel", "formel": "E"}))];
        assert_eq!(lege_alle(vec![], &mut leer).unwrap()[0][..2], [2.0, 2.0]);
    }

    #[test]
    fn beside_and_below_give_way_until_the_place_is_free() {
        let liegt = vec![
            alt("a", [0.0, 0.0, 20.0, 20.0]),
            alt("b", [22.0, 0.0, 20.0, 10.0]),
            alt("c", [0.0, 22.0, 10.0, 10.0]),
            Liegt {
                zelle: None,
                id: "r".into(),
                kiste: [0.0, 40.0, 40.0, 30.0],
                art: "rechnung".into(),
                zeilen: 3,
                rechnung: String::new(),
                linie: None,
                ich: false,
                hat_titel: false,
            },
        ];
        let mut neu = vec![
            el(json!({"id": "1", "art": "kasten", "b": 5, "h": 5, "neben": "a"})),
            el(json!({"id": "2", "art": "kasten", "b": 5, "h": 5, "unter": "a"})),
            // A side calculation at the height of line 2 of 3.
            el(json!({"id": "3", "art": "formel", "formel": "x", "neben": "r", "zeile": 2})),
            el(json!({"id": "4", "art": "kasten", "b": 5, "h": 5, "unter": "3"})),
        ];
        let k = lege_alle(liegt, &mut neu).unwrap();
        assert_eq!(k[0][..2], [46.0, 0.0], "past b");
        assert_eq!(
            k[1][..2],
            [0.0, 74.0],
            "past c, which pushes it onto r, so past r"
        );
        assert_eq!(k[2][..2], [44.0, 60.0]);
        assert_eq!(k[3][..2], [44.0, 68.0], "an element of this call");
        assert!(neu[2].get("neben").is_none() && neu[2].get("zeile").is_none());

        let fehler = |v: Value| lege_alle(vec![alt("a", [0.0; 4])], &mut [el(v)]).unwrap_err();
        assert!(fehler(json!({"art": "text", "text": "a", "neben": "z"})).contains("liegt nicht"));
        assert!(
            fehler(json!({"art": "text", "text": "a", "neben": "a", "zeile": 0}))
                .contains("0 Zeilen")
        );
        assert!(
            fehler(json!({"art": "text", "text": "a", "neben": "a", "unter": "a"}))
                .contains("nur eines")
        );
    }

    #[test]
    fn the_lines_of_a_calculation_stand_one_under_the_other() {
        let zeile = |id: &str, r: &str| {
            el(json!({"id": id, "art": "zeile", "rechnung": r, "formel": "$a=b$"}))
        };
        let mut neu = vec![zeile("1", "r"), zeile("2", "r"), zeile("3", "s")];
        let k = lege_alle(vec![alt("g", [0.0, 0.0, 30.0, 10.0])], &mut neu).unwrap();
        assert_eq!(k[1][0], k[0][0]);
        assert!(k[1][1] >= k[0][1] + k[0][3], "{k:?}");
        // Another calculation is not a step of this one.
        assert!(k[2][0] > k[0][0], "{k:?}");

        // The next call goes on below the last line, not below everything.
        let mut liegt: Vec<Liegt> = neu
            .iter()
            .zip(&k)
            .map(|(e, &kiste)| Liegt {
                zelle: None,
                id: e["id"].as_str().unwrap().into(),
                kiste,
                art: "zeile".into(),
                zeilen: 0,
                rechnung: rechnung(e),
                linie: None,
                ich: false,
                hat_titel: false,
            })
            .collect();
        liegt.push(alt("hoch", [60.0, 0.0, 20.0, 80.0]));
        let mut weiter = vec![zeile("4", "r")];
        let k4 = lege_alle(liegt, &mut weiter).unwrap()[0];
        assert_eq!(k4[0], k[0][0]);
        assert!(k4[1] >= k[1][1] + k[1][3] && k4[1] < 80.0, "{k4:?}");
    }

    #[test]
    fn labels_and_arrows_sit_on_the_drawing_they_belong_to() {
        let skizze = Liegt {
            zelle: None,
            id: "s".into(),
            kiste: [10.0, 20.0, 40.0, 20.0],
            art: "pfad".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        let mut neu = vec![
            el(json!({"id": "1", "art": "text", "text": "Ladung", "an": "s"})),
            el(json!({"id": "2", "art": "text", "text": "r", "an": "s", "punkt": [50, 0]})),
            el(json!({"id": "3", "art": "pfeil", "an": "s", "von": [0, 50], "nach": [100, 100]})),
            el(json!({"id": "4", "art": "strich", "an": "s", "punkte": [[25, 25], [50, 50]]})),
            // The next tile keeps clear of the label too.
            el(json!({"id": "5", "art": "graph", "b": 10, "h": 10, "neben": "s"})),
        ];
        let k = lege_alle(vec![skizze.clone()], &mut neu).unwrap();
        assert_eq!(k[0][..2], [51.0, 29.0], "right beside it, at half height");
        assert_eq!(k[1][..2], [30.0, 20.0]);
        assert_eq!(neu[2]["von"], json!([10.0, 30.0]));
        assert_eq!(neu[2]["nach"], json!([50.0, 40.0]));
        assert_eq!(neu[3]["punkte"], json!([[20.0, 25.0], [30.0, 30.0]]));
        assert!(neu[2].get("x").is_none() && neu[2].get("an").is_none());
        assert!(k[4][0] >= k[0][0] + k[0][2]);

        let fehler = |liegt: Liegt, v: Value| lege_alle(vec![liegt], &mut [el(v)]).unwrap_err();
        let pfeil = json!({"art": "pfeil", "von": [0, 0], "nach": [5, 5]});
        assert!(fehler(skizze.clone(), pfeil).contains("`an` fehlt"));
        let weit = json!({"art": "pfeil", "an": "s", "von": [0, 0], "nach": [500, 5]});
        assert!(fehler(skizze.clone(), weit).contains("0 bis 100"));
        // Just past the edge means the edge (0.8, S5: 8 of 58 refusals).
        let mut knapp = [el(
            json!({"art": "pfeil", "an": "s", "von": [-5, 50], "nach": [110, 120]}),
        )];
        lege_alle(vec![skizze.clone()], &mut knapp).unwrap();
        assert_eq!(knapp[0]["von"], json!([10.0, 30.0]));
        assert_eq!(knapp[0]["nach"], json!([50.0, 40.0]));
        // On a tile the surface would push the label away.
        let kachel = json!({"art": "text", "text": "a", "an": "a"});
        assert!(fehler(alt("a", [0.0; 4]), kachel).contains("nur an eine Zeichnung"));
    }

    #[test]
    fn a_board_taller_than_wide_goes_on_in_a_new_column() {
        // One column, taller than wide: the next block starts right of it, at the top.
        let spalte = vec![
            alt("a", [0.0, 0.0, 100.0, 40.0]),
            alt("b", [0.0, 44.0, 100.0, 46.0]),
        ];
        let mut neu = vec![el(json!({"id": "1", "art": "formel", "formel": "E"}))];
        assert_eq!(
            lege_alle(spalte.clone(), &mut neu).unwrap()[0][..2],
            [104.0, 0.0]
        );

        // Wide again: the next block goes below the last column, not below the first.
        let mut zwei = spalte;
        zwei.push(alt("c", [104.0, 0.0, 100.0, 40.0]));
        let mut neu = vec![el(json!({"id": "1", "art": "formel", "formel": "E"}))];
        assert_eq!(lege_alle(zwei, &mut neu).unwrap()[0][..2], [104.0, 44.0]);
    }

    #[test]
    fn narrow_blocks_go_on_below_the_last_column_not_back_to_the_first() {
        // Blocks 60 wide, one after the other (finding 1 of the review): they used to jump back.
        let mut liegt: Vec<Liegt> = Vec::new();
        let mut orte = Vec::new();
        for i in 0..5 {
            let mut neu = vec![el(
                json!({"id": i.to_string(), "art": "graph", "b": 60, "h": 30}),
            )];
            let k = lege_alle(liegt.clone(), &mut neu).unwrap()[0];
            orte.push([k[0], k[1]]);
            liegt.push(alt(&i.to_string(), k));
        }
        assert_eq!(
            orte,
            [
                [2.0, 2.0],
                [2.0, 36.0],
                [66.0, 2.0],
                [66.0, 36.0],
                [66.0, 70.0]
            ]
        );

        // A stroke of his own right of the tutor's content: the next block stays below that content.
        let mut liegt = vec![alt("a", [2.0, 2.0, 100.0, 40.0])];
        liegt.push(Liegt {
            zelle: None,
            art: "strich".into(),
            ich: true,
            ..alt("s", [300.0, 0.0, 50.0, 10.0])
        });
        let mut neu = vec![el(json!({"id": "1", "art": "graph", "b": 20, "h": 10}))];
        assert_eq!(lege_alle(liegt, &mut neu).unwrap()[0][..2], [2.0, 46.0]);

        // Each block begins with a sketch: its head starts the column, not its drawing (review 2).
        let mut liegt: Vec<Liegt> = Vec::new();
        let mut orte = Vec::new();
        for i in 0..4 {
            let mut neu = vec![el(
                json!({"id": i.to_string(), "art": "pfad", "b": 30, "h": 40}),
            )];
            let k = lege_alle(liegt.clone(), &mut neu).unwrap()[0];
            orte.push([k[0], k[1]]);
            liegt.push(Liegt {
                zelle: None,
                art: "pfad".into(),
                ..alt(&i.to_string(), k)
            });
        }
        assert_eq!(orte, [[4.0, 5.0], [42.0, 5.0], [42.0, 54.0], [80.0, 5.0]]);
    }

    #[test]
    fn the_head_of_a_sketch_stays_free() {
        // The frame's title sits 3 units above the drawing: a new sketch leaves room for it ...
        let mut neu = vec![el(json!({"id": "p", "art": "pfad", "b": 20, "h": 10}))];
        let k = lege_alle(vec![alt("a", [0.0, 0.0, 100.0, 10.0])], &mut neu).unwrap()[0];
        assert_eq!(k[..2], [2.0, 17.0]);
        // ... and nothing is laid on the head of one that lies.
        let skizze = Liegt {
            zelle: None,
            art: "pfad".into(),
            ..alt("p", [0.0, 20.0, 20.0, 10.0])
        };
        let mut neu = vec![el(
            json!({"id": "1", "art": "kasten", "b": 20, "h": 2, "unter": "a"}),
        )];
        let liegt = vec![alt("a", [0.0, 0.0, 20.0, 15.0]), skizze.clone()];
        assert_eq!(lege_alle(liegt, &mut neu).unwrap()[0][..2], [0.0, 36.0]);
        // His own drawing has no frame.
        let seine = Liegt {
            zelle: None,
            ich: true,
            kiste: [0.0, 30.0, 20.0, 10.0],
            ..skizze
        };
        let mut neu = vec![el(
            json!({"id": "1", "art": "kasten", "b": 20, "h": 2, "unter": "a"}),
        )];
        let liegt = vec![alt("a", [0.0, 0.0, 20.0, 15.0]), seine];
        assert_eq!(lege_alle(liegt, &mut neu).unwrap()[0][..2], [0.0, 19.0]);
    }

    #[test]
    fn lines_of_one_calculation_stay_close() {
        // Rule 5: the steps of one calculation stand one under the other, not apart like tiles.
        let mut neu: Vec<Map<String, Value>> = (1..=3)
            .map(|i| el(json!({"id": format!("z{i}"), "art": "zeile", "rechnung": "r", "links": "a", "rechts": "b"})))
            .collect();
        let k = lege_alle(vec![], &mut neu).unwrap();
        for w in k.windows(2) {
            assert_eq!(w[1][1] - (w[0][1] + w[0][3]), ZEILE_ABSTAND, "{w:?}");
            assert_eq!(w[1][0], w[0][0]);
        }
    }

    #[test]
    fn tiles_of_a_call_lie_at_least_32_px_apart() {
        // The surface keeps 32 px between tiles (`geometrie.ts`, BL1); the core lays them so far
        // apart at once, so the surface does not have to push nearly every tile.
        let mut neu = vec![
            el(json!({"id": "1", "art": "graph", "b": 30, "h": 20})),
            el(json!({"id": "2", "art": "graph", "b": 30, "h": 20})),
            el(json!({"id": "3", "art": "graph", "b": 30, "h": 20, "unter": "1"})),
            el(json!({"id": "4", "art": "graph", "b": 30, "h": 20, "neben": "1"})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        let luecke = |a: &Kiste, b: &Kiste| {
            (b[0] - (a[0] + a[2]))
                .max(a[0] - (b[0] + b[2]))
                .max((b[1] - (a[1] + a[3])).max(a[1] - (b[1] + b[3])))
        };
        for (i, a) in k.iter().enumerate() {
            for b in &k[i + 1..] {
                assert!(luecke(a, b) * 10.0 >= 32.0, "{a:?} {b:?}");
            }
        }
    }

    #[test]
    fn nothing_is_laid_on_the_frame_of_a_sketch() {
        // Test Z1b (api-14, abo-26): the note below a sketch lay on the bottom of its frame, which
        // the app draws 1.4 units left and right of the drawing and 1.2 below it.
        let mut neu = vec![
            el(json!({"id": "p", "art": "pfad", "b": 26, "h": 24})),
            el(json!({"id": "t", "art": "text", "text": "Merksatz"})),
            el(json!({"id": "f", "art": "formel", "formel": "E", "neben": "p"})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        let [px, py, pb, ph] = k[0];
        assert!(k[1][1] >= py + ph + RAND + ABSTAND, "{k:?}");
        assert!(k[2][0] >= px + pb + RAND + ABSTAND, "{k:?}");
        // Its frame stays on the board's edge too.
        assert!(px >= RAND && py >= KOPF, "{k:?}");
    }

    #[test]
    fn a_3d_model_stands_beside_the_sketch_of_its_call() {
        // Test Z1b, point 23 (abo): sketch, legend, formula, 3D; the legend opened a new row and
        // the 3D went below everything, where the API (sketch, formula, 3D) had it beside the sketch.
        let mut neu = vec![
            el(json!({"id": "p", "art": "pfad", "b": 30, "h": 30})),
            el(
                json!({"id": "t", "art": "text", "b": 30, "text": "Rot: Ladung $q$. Pfeile: Feld $\\vec E$"}),
            ),
            el(
                json!({"id": "f", "art": "formel", "formel": "$\\vec E(\\vec r)=\\dfrac{1}{4\\pi\\varepsilon_0}\\,\\dfrac{q}{r^2}\\,\\hat r$"}),
            ),
            el(json!({"id": "d", "art": "dreid", "b": 36, "h": 36})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        let (p, d) = (k[0], k[3]);
        assert!(d[0] >= p[0] + p[2], "right of the sketch: {k:?}");
        assert!(d[1] < p[1] + p[3], "at its height, not below it: {k:?}");
        for (i, a) in k.iter().enumerate() {
            assert!(
                k[i + 1..].iter().all(|b| !auf(a, b)),
                "{a:?} overlaps: {k:?}"
            );
        }
    }

    /// Z1d, point 23 (abo): run 1 drew the sketch as a `kasten` with the charge's circle `an` its
    /// middle, the 3D went below; run 2 had sketch and 3D in a row, 72 units apart, a formula between.
    #[test]
    fn a_3d_model_stands_right_beside_its_sketch_and_a_part_sits_on_its_point() {
        let formel = "$\\vec E = \\dfrac{q}{4\\pi\\varepsilon_0 r^2}\\hat r$";
        let mut neu = vec![
            el(json!({"id": "k", "art": "kasten", "b": 30, "h": 30, "titel": "Feld"})),
            el(
                json!({"id": "q", "art": "pfad", "b": 4, "h": 4, "d": "M 50 2 A 48 48 0 1 1 49.9 2 Z", "an": "k", "punkt": [50, 50]}),
            ),
            el(json!({"id": "f", "art": "formel", "formel": formel})),
            el(json!({"id": "d", "art": "dreid", "b": 36, "h": 36})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        let (s, q, d) = (k[0], k[1], k[3]);
        assert_eq!(
            [q[0] + q[2] / 2.0, q[1] + q[3] / 2.0],
            [s[0] + s[2] / 2.0, s[1] + s[3] / 2.0],
            "the circle on the middle: {k:?}"
        );
        assert!(
            d[0] >= s[0] + s[2] && d[0] <= s[0] + s[2] + 2.0 * ABSTAND,
            "{k:?}"
        );
        assert_eq!(d[1], s[1], "{k:?}");

        let mut neu = vec![
            el(json!({"id": "p", "art": "pfad", "b": 30, "h": 30, "d": "M 0 0 L 100 100"})),
            el(json!({"id": "t", "art": "text", "text": "q", "an": "p"})),
            el(json!({"id": "f", "art": "formel", "formel": formel})),
            el(json!({"id": "d", "art": "dreid", "b": 36, "h": 36})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        let (p, d) = (k[0], k[3]);
        assert!(
            d[0] - (p[0] + p[2]) <= 10.0,
            "beside, not 72 units off: {k:?}"
        );
        for (i, a) in k.iter().enumerate().filter(|(i, _)| *i != 1) {
            assert!(
                k[i + 1..].iter().all(|b| !auf(a, b)),
                "{a:?} overlaps: {k:?}"
            );
        }
        // Z3-K, point 23: when the tutor puts `neben` a formula below the sketch on `dreid`, 3D
        // still lands right beside the sketch, not diagonally below it.
        let mut neu = vec![
            el(json!({"id": "p", "art": "pfad", "b": 30, "h": 30, "d": "M 0 0 L 100 100"})),
            el(json!({"id": "f", "art": "formel", "formel": formel, "unter": "p"})),
            el(json!({"id": "d", "art": "dreid", "b": 36, "h": 36, "neben": "f"})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        let (p, d) = (k[0], k[2]);
        assert!(d[0] >= p[0] + p[2], "right of sketch: {k:?}");
        assert!(
            d[1] < p[1] + p[3],
            "same height as sketch, not below: {k:?}"
        );
        // Explicit `unter` on the sketch itself or on a `graph` is kept.
        let mut neu = vec![
            el(json!({"id": "p", "art": "pfad", "b": 30, "h": 30, "d": "M 0 0 L 100 100"})),
            el(json!({"id": "d", "art": "dreid", "b": 36, "h": 36, "unter": "p"})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        assert!(k[1][1] >= k[0][1] + k[0][3], "below sketch: {k:?}");
        let mut neu = vec![
            el(json!({"id": "g", "art": "graph", "b": 30, "h": 24})),
            el(json!({"id": "d", "art": "dreid", "b": 36, "h": 36, "unter": "g"})),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        assert!(k[1][1] >= k[0][1] + k[0][3], "below graph: {k:?}");
        // Newly laid `dreid` tiles smaller than 28×24 are refused.
        let mut klein = vec![el(json!({"id": "d", "art": "dreid", "b": 16, "h": 16}))];
        assert!(lege_alle(vec![], &mut klein)
            .unwrap_err()
            .contains("mindestens 28 mal 24"));
    }

    #[test]
    fn a_label_stays_inside_its_drawing_and_off_its_arrows() {
        let skizze = Liegt {
            zelle: None,
            id: "s".into(),
            kiste: [10.0, 20.0, 40.0, 20.0],
            art: "pfad".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        let mut neu = vec![
            // At the bottom edge it would hang out below the drawing.
            el(json!({"id": "1", "art": "text", "text": "Q", "an": "s", "punkt": [50, 100]})),
            // A steep arrow through the middle, then a label laid across it.
            el(json!({"id": "2", "art": "pfeil", "an": "s", "von": [50, 100], "nach": [50, 0]})),
            el(
                json!({"id": "3", "art": "text", "text": "Wärme rein", "an": "s", "punkt": [45, 50]}),
            ),
        ];
        let k = lege_alle(vec![skizze], &mut neu).unwrap();
        assert!(k[0][1] + k[0][3] <= 40.0, "{:?}", k[0]);
        assert!(k[2][0] > 30.0 && k[2][0] + k[2][2] <= 50.0, "{:?}", k[2]);
        assert!(!quer(&[30.0, 40.0, 30.0, 20.0], &k[2]));
    }

    /// Befund 3 of the version test 0.8: in the lesson „Normale n“ sat on „Feld E“, „Fläche A“ on
    /// „Flächenelement dA“. A label the tutor sets onto another of the same drawing moves off it.
    #[test]
    fn a_label_moves_off_the_labels_of_its_drawing() {
        let skizze = Liegt {
            zelle: None,
            id: "s".into(),
            kiste: [10.0, 20.0, 40.0, 20.0],
            art: "pfad".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        let name = |id: &str, text: &str, y: f64| {
            el(
                json!({"id": id, "art": "text", "text": text, "groesse": "klein", "an": "s", "punkt": [40, y]}),
            )
        };
        let mut neu = vec![
            name("1", "Feld $E$", 30.0),
            name("2", "Normale $n$", 32.0),
            name("3", "Fläche $A$", 30.0),
        ];
        let k = lege_alle(vec![skizze.clone()], &mut neu).unwrap();
        for (i, a) in k.iter().enumerate() {
            assert!(
                auf(a, &skizze.kiste) && a[0] >= 10.0 && a[1] + a[3] <= 40.0,
                "{a:?}"
            );
            for b in &k[i + 1..] {
                assert!(!auf(a, b), "{a:?} on {b:?}");
            }
        }
        // The first keeps the place it was given.
        assert_eq!((k[0][0], k[0][1]), (26.0, 26.0));
    }

    #[test]
    fn oversized_element_on_a_drawing_clamps_to_left_and_top_edges() {
        let skizze = Liegt {
            zelle: None,
            id: "s".into(),
            kiste: [10.0, 20.0, 20.0, 12.0],
            art: "pfad".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        let mut neu = vec![el(
            json!({"id": "1", "art": "pfad", "b": 30, "h": 20, "d": "M 0 0 L 100 100", "an": "s", "punkt": [50, 50]}),
        )];
        let k = lege_alle(vec![skizze], &mut neu).unwrap();
        assert_eq!((k[0][0], k[0][1]), (10.0, 20.0), "{k:?}");
    }

    #[test]
    fn untitled_box_keeps_full_height_while_titled_box_protects_title() {
        let block = Liegt {
            zelle: None,
            id: "k".into(),
            kiste: [10.0, 10.0, 5.0, 5.0],
            art: "kasten".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        let mut mitte = vec![el(
            json!({"id": "1", "art": "text", "text": "m", "an": "k", "punkt": [50, 50]}),
        )];
        let km = lege_alle(vec![block], &mut mitte).unwrap();
        assert_eq!(km[0][1], 12.0, "{km:?}");
        assert!(km[0][1] + km[0][3] <= 15.0, "{km:?}");

        let gross_ohne = Liegt {
            zelle: None,
            id: "u".into(),
            kiste: [10.0, 10.0, 20.0, 20.0],
            art: "kasten".into(),
            zeilen: 0,
            rechnung: String::new(),
            linie: None,
            ich: false,
            hat_titel: false,
        };
        let mut oben_ohne = vec![el(
            json!({"id": "2", "art": "text", "text": "a", "an": "u", "punkt": [50, 0]}),
        )];
        let ko = lege_alle(vec![gross_ohne], &mut oben_ohne).unwrap();
        assert_eq!(ko[0][1], 10.0, "{ko:?}");

        let mut mit_titel = vec![
            el(json!({"id": "t", "art": "kasten", "b": 48, "h": 30, "titel": "Feld B"})),
            el(json!({"id": "3", "art": "text", "text": "a", "an": "t", "punkt": [50, 0]})),
            el(
                json!({"id": "4", "art": "pfad", "b": 30, "h": 30, "d": "M 0 0 L 100 100", "an": "t", "punkt": [50, 50]}),
            ),
        ];
        let kt = lege_alle(vec![], &mut mit_titel).unwrap();
        assert_eq!(kt[1][1], kt[0][1] + super::super::felder::TITEL, "{kt:?}");
        assert_eq!(kt[2][1], kt[0][1] + super::super::felder::TITEL, "{kt:?}");
        assert_eq!(kt[2][3], 26.0, "{kt:?}");
        assert_eq!(mit_titel[2]["h"], json!(26));

        let mut leer_titel = vec![
            el(json!({"id": "e", "art": "kasten", "b": 20, "h": 20, "titel": "  "})),
            el(json!({"id": "5", "art": "text", "text": "a", "an": "e", "punkt": [50, 0]})),
        ];
        let ke = lege_alle(vec![], &mut leer_titel).unwrap();
        assert_eq!(ke[1][1], ke[0][1], "{ke:?}");
    }

    #[test]
    fn a_text_is_a_note_not_running_text() {
        let lang = "Wort ".repeat(17);
        let fehler =
            lege_alle(vec![], &mut [el(json!({"art": "text", "text": lang}))]).unwrap_err();
        assert!(
            fehler.contains("elemente[0]") && fehler.contains("85 Zeichen"),
            "{fehler}"
        );
        // Formulas are not counted: their source is long, what he reads is short.
        let formel = format!("Es gilt ${}$ immer.", "\\alpha".repeat(30));
        assert!(pruefe_merksatz(&formel).is_ok());
        assert!(pruefe_merksatz(&"a".repeat(80)).is_ok());
        // T6e: an empty sheet-hint tile is refused, a note carrying a tool alongside it passes.
        assert!(pruefe_merksatz("Hinweis vom Blatt: keiner.").is_err());
        assert!(
            pruefe_merksatz("Feld durch Leiteroperatoren.\nHinweis vom Blatt: keiner.").is_ok()
        );
    }

    #[test]
    fn missing_tile_sizes_fall_back_to_matrix_defaults_and_feynman_defaults_to_2x2() {
        let mut neu = vec![
            el(json!({"id": "g", "art": "graph"})),
            el(json!({"id": "d", "art": "dreid"})),
            el(
                json!({"id": "f", "art": "abfrage", "abfrage": "feynman", "raster": "1", "col": 0, "row": 0}),
            ),
            el(
                json!({"id": "f1", "art": "abfrage", "abfrage": "feynman", "raster": "1", "col": 2, "row": 0, "spanB": 1, "spanH": 1}),
            ),
        ];
        let k = lege_alle(vec![], &mut neu).unwrap();
        assert_eq!((k[0][2], k[0][3]), (matrix::ZELLE_B, matrix::ZELLE_H));
        assert_eq!((k[1][2], k[1][3]), (36.0, 36.0));
        // Feynman without explicit spans gets 2×2 in the Matrix-Raster AND persists spanB/spanH.
        assert_eq!(
            (k[2][2], k[2][3]),
            (
                2.0 * matrix::ZELLE_B + matrix::LUECKE,
                2.0 * matrix::ZELLE_H + matrix::LUECKE
            )
        );
        assert_eq!(neu[2]["spanB"], json!(2));
        assert_eq!(neu[2]["spanH"], json!(2));
        // Stored Feynman element matches assembler_abgleich without findings.
        let stand_mit = |id: &str, element: Map<String, Value>| BrettStand {
            id: id.into(),
            titel: id.into(),
            fach: None,
            thema: None,
            lektion: None,
            cortex: None,
            elemente: vec![crate::bretter::Liegend {
                element,
                wer: crate::bretter::Wer::Tutor,
                schritt: None,
            }],
            fremde: vec![],
            verbindungen: vec![],
            schritte: vec![],
            gemeldet: vec![],
            antworten: vec![],
            mit_art: false,
            feld_analyse: None,
        };
        let ab = crate::assembler_abgleich::aus_stand(&stand_mit("b", neu[2].clone()), vec![]);
        assert!(ab.ok, "{:?}", ab.befunde);
        // Existing stored 1×1 Feynman without spans stays 1×1 so cell 1/0 remains free.
        let alt = stand_mit(
            "alt",
            el(json!({
                "id": "f_alt", "art": "abfrage", "abfrage": "feynman",
                "raster": "1", "col": 0, "row": 0, "b": 56, "h": 44
            })),
        );
        let belegt = liegt(&alt, &BTreeMap::new());
        assert_eq!(belegt[0].zelle.as_ref().map(|z| (z.b, z.h)), Some((1, 1)));
        let mut neben = el(json!({"id": "n", "art": "graph", "raster": "1", "col": 1, "row": 0}));
        assert!(lege(belegt, vec![&mut neben]).is_ok());
        // Explicit spans always win.
        assert_eq!((k[3][2], k[3][3]), (matrix::ZELLE_B, matrix::ZELLE_H));
        // Explicit invalid zero size is never silently overwritten.
        let mut bad = el(json!({"id": "bad", "art": "graph", "b": 0, "h": 0}));
        let _ = lege(vec![], vec![&mut bad]);
        assert_eq!(bad["b"], json!(0));
        assert_eq!(bad["h"], json!(0));
    }

    #[test]
    fn lege_block_assigns_2d_matrix_cells_on_new_board_and_keeps_legacy_board() {
        let leer = std::collections::BTreeSet::new();
        // Fresh board without col/row/raster: auto-assigned 2D Matrix-Raster cells with letters.
        let mut neu = vec![
            el(json!({"id": "a", "art": "formel", "formel": "$E=mc^2$"})),
            el(json!({"id": "b", "art": "text", "text": "Energie-Masse-Äquivalenz."})),
            el(json!({"id": "c", "art": "abfrage", "abfrage": "feynman"})),
        ];
        lege_block(vec![], neu.iter_mut().collect(), None, &leer, None).unwrap();
        let k: Vec<Kiste> = neu.iter().map(rahmen).collect();
        for (i, e) in neu.iter().enumerate() {
            assert_eq!(e["raster"], json!("Lektion"), "tile {i}: {e:?}");
            assert!(e["col"].is_u64() && e["row"].is_u64(), "tile {i}: {e:?}");
            let sb = e["spanB"].as_u64().unwrap() as u32;
            let sh = e["spanH"].as_u64().unwrap() as u32;
            assert!(matrix::GROESSEN.contains(&(sb, sh)), "tile {i}: {e:?}");
        }
        assert_eq!(
            (
                neu[0]["col"].as_u64(),
                neu[0]["row"].as_u64(),
                neu[0]["buchstabe"].as_str()
            ),
            (Some(0), Some(0), Some("A"))
        );
        assert_eq!(
            (
                neu[1]["col"].as_u64(),
                neu[1]["row"].as_u64(),
                neu[1]["buchstabe"].as_str()
            ),
            (Some(2), Some(0), Some("B"))
        );
        assert!(
            k[1][0] > k[0][0],
            "multi-column 2D, not 1-column stack: {k:?}"
        );
        assert_eq!((&neu[2]["spanB"], &neu[2]["spanH"]), (&json!(2), &json!(2)));
        assert_eq!(neu[2]["buchstabe"], json!("C"));
        for i in 0..k.len() {
            for j in (i + 1)..k.len() {
                assert!(!auf(&k[i], &k[j]), "{k:?}");
            }
        }

        // Second call on the same matrix board skips occupied cells and existing letters.
        let vorher = BrettStand {
            id: "b1".into(),
            titel: "Neu".into(),
            fach: None,
            thema: None,
            lektion: None,
            cortex: None,
            elemente: neu
                .iter()
                .cloned()
                .map(|element| crate::bretter::Liegend {
                    element,
                    wer: crate::bretter::Wer::Tutor,
                    schritt: None,
                })
                .collect(),
            fremde: vec![],
            verbindungen: vec![],
            schritte: vec![],
            gemeldet: vec![],
            antworten: vec![],
            mit_art: false,
            feld_analyse: None,
        };
        let belegt = liegt(&vorher, &BTreeMap::new());
        let mut zweiter = [el(json!({"id": "d", "art": "graph"}))];
        lege_block(
            belegt,
            zweiter.iter_mut().collect(),
            Some(&vorher),
            &leer,
            None,
        )
        .unwrap();
        assert_eq!(zweiter[0]["raster"], json!("Lektion"));
        assert_eq!(zweiter[0]["buchstabe"], json!("D"));
        let z_neu = zelle_aus(&zweiter[0]).unwrap();
        for e in &neu {
            assert!(!matrix::ueberlappen(&zelle_aus(e).unwrap(), &z_neu));
        }

        // Legacy board with non-matrix tiles stays untouched (no matrix fields injected).
        let alt_lies = vec![alt("legacy", [2.0, 2.0, 40.0, 20.0])];
        let mut alt_neu = [el(json!({"id": "e", "art": "formel", "formel": "$F=ma$"}))];
        lege_block(alt_lies, alt_neu.iter_mut().collect(), None, &leer, None).unwrap();
        assert!(alt_neu[0].get("raster").is_none());
        assert!(alt_neu[0].get("col").is_none());
        assert!(alt_neu[0].get("buchstabe").is_none());

        // Mixed batch: auto-assigned element avoids explicit cell in the same call.
        let mut gemischt = [
            el(json!({"id": "m0", "art": "formel", "formel": "$a$"})),
            el(
                json!({"id": "m1", "art": "graph", "raster": "Lektion", "col": 0, "row": 0, "spanB": 2, "spanH": 1, "buchstabe": "A"}),
            ),
        ];
        lege_block(vec![], gemischt.iter_mut().collect(), None, &leer, None).unwrap();
        assert!(!matrix::ueberlappen(
            &zelle_aus(&gemischt[0]).unwrap(),
            &zelle_aus(&gemischt[1]).unwrap()
        ));
        assert_ne!(gemischt[0]["buchstabe"], gemischt[1]["buchstabe"]);

        // Drawings (`pfad`) stay out of auto-matrix so their aspect ratio is preserved; `an` stays attached.
        let mut skizze = [
            el(json!({"id": "p", "art": "pfad", "b": 20, "h": 20, "d": "M 0 0 L 100 100"})),
            el(json!({"id": "t", "art": "text", "text": "x", "an": "p", "punkt": [50, 50]})),
        ];
        lege_block(vec![], skizze.iter_mut().collect(), None, &leer, None).unwrap();
        assert!(skizze[0].get("col").is_none());
        assert_eq!((&skizze[0]["b"], &skizze[0]["h"]), (&json!(20), &json!(20)));
        assert!(skizze[1].get("col").is_none());

        // Too-long `text` merksatz is still rejected even when auto-assigned to a matrix cell.
        let mut lang = [el(
            json!({"id": "l", "art": "text", "text": "Wort ".repeat(17)}),
        )];
        assert!(lege_block(vec![], lang.iter_mut().collect(), None, &leer, None).is_err());
    }

    #[test]
    fn lege_block_avoids_user_notes_non_cell_tiles_and_keeps_zeile_stacked() {
        let leer = std::collections::BTreeSet::new();
        // User's own note (`ich: true`) must not be covered by an auto-assigned matrix cell.
        let note = Liegt {
            ich: true,
            ..alt("n1", [2.0, 2.0, 60.0, 40.0])
        };
        let mut auf_notiz = [el(
            json!({"id": "f1", "art": "formel", "formel": "$E=mc^2$"}),
        )];
        lege_block(
            vec![note.clone()],
            auf_notiz.iter_mut().collect(),
            None,
            &leer,
            None,
        )
        .unwrap();
        assert!(!auf(&rahmen(&auf_notiz[0]), &note.platz()));

        // A tile placed with `neben` has no cell; a following auto-matrix tile must not cover it.
        let mut mit_neben = [
            el(json!({"id": "a", "art": "graph"})),
            el(json!({"id": "b", "art": "graph", "neben": "a"})),
            el(json!({"id": "c", "art": "graph"})),
        ];
        lege_block(vec![], mit_neben.iter_mut().collect(), None, &leer, None).unwrap();
        let kb: Vec<Kiste> = mit_neben.iter().map(rahmen).collect();
        for i in 0..kb.len() {
            for j in (i + 1)..kb.len() {
                assert!(!auf(&kb[i], &kb[j]), "overlap {i}/{j}: {kb:?}");
            }
        }

        // Three `zeile` steps of one calculation stay stacked vertically (rule 5), no cell letters.
        let mut rechnung = [
            el(json!({"id": "z1", "art": "zeile", "rechnung": "r1", "text": "a = 1"})),
            el(json!({"id": "z2", "art": "zeile", "rechnung": "r1", "text": "b = 2"})),
            el(json!({"id": "z3", "art": "zeile", "rechnung": "r1", "text": "c = 3"})),
        ];
        lege_block(vec![], rechnung.iter_mut().collect(), None, &leer, None).unwrap();
        let kz: Vec<Kiste> = rechnung.iter().map(rahmen).collect();
        for e in &rechnung {
            assert!(e.get("col").is_none(), "zeile got cell: {e:?}");
            assert!(e.get("buchstabe").is_none(), "zeile got letter: {e:?}");
        }
        assert_eq!(kz[0][0], kz[1][0]);
        assert_eq!(kz[1][0], kz[2][0]);
        assert_eq!(kz[1][1], kz[0][1] + kz[0][3] + ZEILE_ABSTAND);
        assert_eq!(kz[2][1], kz[1][1] + kz[1][3] + ZEILE_ABSTAND);
        // A circle `pfad` keeps its exact dimensions (no cell stretching) and a following auto tile avoids it.
        let mut kreis = [
            el(
                json!({"id": "k", "art": "pfad", "b": 24, "h": 24, "d": "M 50 2 A 48 48 0 1 1 49.9 2 Z"}),
            ),
            el(json!({"id": "f2", "art": "formel", "formel": "$r=1$"})),
        ];
        lege_block(vec![], kreis.iter_mut().collect(), None, &leer, None).unwrap();
        assert!(kreis[0].get("col").is_none());
        assert_eq!((&kreis[0]["b"], &kreis[0]["h"]), (&json!(24), &json!(24)));
        assert!(kreis[1].get("col").is_some());
        let kk = rahmen(&kreis[0]);
        let kk_mit_rand = [
            kk[0] - RAND,
            kk[1] - KOPF,
            kk[2] + 2.0 * RAND,
            kk[3] + KOPF + RAND,
        ];
        assert!(!auf(&rahmen(&kreis[1]), &kk_mit_rand));
    }

    #[test]
    fn lege_block_stays_matrix_after_sketch_or_zeile_and_skips_planned_letters() {
        let leer = std::collections::BTreeSet::new();
        // First call: sketch (`pfad`) with attached label (`an`). Second call: formula gets a matrix cell.
        let mut skizze = [
            el(json!({"id": "p", "art": "pfad", "b": 24, "h": 24, "d": "M 0 0 L 100 100"})),
            el(json!({"id": "t", "art": "text", "text": "F", "an": "p", "punkt": [50, 50]})),
        ];
        lege_block(vec![], skizze.iter_mut().collect(), None, &leer, None).unwrap();
        let st_skizze = BrettStand {
            id: "b_sk".into(),
            titel: "Skizze".into(),
            fach: None,
            thema: None,
            lektion: None,
            cortex: None,
            elemente: skizze
                .iter()
                .cloned()
                .map(|element| crate::bretter::Liegend {
                    element,
                    wer: crate::bretter::Wer::Tutor,
                    schritt: None,
                })
                .collect(),
            fremde: vec![],
            verbindungen: vec![],
            schritte: vec![],
            gemeldet: vec![],
            antworten: vec![],
            mit_art: false,
            feld_analyse: None,
        };
        let mut formel = [el(json!({"id": "f", "art": "formel", "formel": "$F=ma$"}))];
        lege_block(
            liegt(&st_skizze, &BTreeMap::new()),
            formel.iter_mut().collect(),
            Some(&st_skizze),
            &leer,
            None,
        )
        .unwrap();
        assert_eq!(formel[0]["raster"], json!("Lektion"));
        assert!(formel[0]["col"].is_u64() && formel[0]["row"].is_u64());
        assert_eq!(formel[0]["buchstabe"], json!("A"));

        // Board starting with a `zeile` also stays in auto-matrix on the next call.
        let z_liegt = vec![Liegt {
            art: "zeile".into(),
            rechnung: "r1".into(),
            ..alt("z1", [2.0, 2.0, 40.0, 8.0])
        }];
        let mut formel2 = [el(json!({"id": "f2", "art": "formel", "formel": "$E=hf$"}))];
        lege_block(z_liegt, formel2.iter_mut().collect(), None, &leer, None).unwrap();
        assert_eq!(formel2[0]["raster"], json!("Lektion"));
        assert_eq!(formel2[0]["buchstabe"], json!("A"));

        // Reserved letters from unlaid lesson steps (`weg.matrix`) are skipped.
        let geplant: std::collections::BTreeSet<(String, String)> = [
            ("Lektion".into(), "A".into()),
            ("Lektion".into(), "B".into()),
            ("Lektion".into(), "C".into()),
        ]
        .into_iter()
        .collect();
        let mut frei = [el(json!({"id": "x", "art": "graph"}))];
        lege_block(vec![], frei.iter_mut().collect(), None, &geplant, None).unwrap();
        assert_eq!(frei[0]["buchstabe"], json!("D"));

        // First call: `pfad` + `text` `neben` it (or `formel` `unter` it).
        // Second call: `formel` + `graph` without place still receive matrix cells.
        for (name, erster_zweiter) in [
            (
                "neben",
                json!({"id": "t_n", "art": "text", "text": "F", "neben": "p"}),
            ),
            (
                "unter",
                json!({"id": "f_u", "art": "formel", "formel": "$F=ma$", "unter": "p"}),
            ),
        ] {
            let mut erster = [
                el(json!({"id": "p", "art": "pfad", "b": 24, "h": 24, "d": "M 0 0 L 100 100"})),
                el(erster_zweiter),
            ];
            lege_block(vec![], erster.iter_mut().collect(), None, &leer, None).unwrap();
            let st_erster = BrettStand {
                id: format!("b_{name}"),
                titel: name.into(),
                fach: None,
                thema: None,
                lektion: None,
                cortex: None,
                elemente: erster
                    .iter()
                    .cloned()
                    .map(|element| crate::bretter::Liegend {
                        element,
                        wer: crate::bretter::Wer::Tutor,
                        schritt: None,
                    })
                    .collect(),
                fremde: vec![],
                verbindungen: vec![],
                schritte: vec![],
                gemeldet: vec![],
                antworten: vec![],
                mit_art: false,
                feld_analyse: None,
            };
            let mut zweiter = [
                el(json!({"id": "f2", "art": "formel", "formel": "$E=hf$"})),
                el(json!({"id": "g2", "art": "graph"})),
            ];
            lege_block(
                liegt(&st_erster, &BTreeMap::new()),
                zweiter.iter_mut().collect(),
                Some(&st_erster),
                &leer,
                None,
            )
            .unwrap();
            for item in &zweiter {
                assert_eq!(item["raster"], json!("Lektion"), "{name}: {item:?}");
                assert!(
                    item["col"].is_u64() && item["row"].is_u64(),
                    "{name}: {item:?}"
                );
                assert!(item["buchstabe"].is_string(), "{name}: {item:?}");
            }
            assert_ne!(zweiter[0]["buchstabe"], zweiter[1]["buchstabe"], "{name}");
        }
    }

    fn zelle_aus(e: &Map<String, Value>) -> Option<matrix::Zelle> {
        matrix::aus(e).ok()?.zelle()
    }

    #[test]
    fn ausschnitt_keeps_aspect_ratio_in_matrix_cells_and_auto_span() {
        let mut hoch = el(json!({
            "art": "ausschnitt", "id": "h", "quelle": "Skript.pdf", "seite": 1,
            "bereich": {"x": 0.0, "y": 0.0, "b": 1.0, "h": 1.0}, "text": "S. 1",
            "b": 40, "h": 61
        }));
        assert_eq!(auto_span(&hoch, 0), (1, 2));
        let quer = el(json!({
            "art": "ausschnitt", "id": "q", "quelle": "Skript.pdf", "seite": 1,
            "bereich": {"x": 0.0, "y": 0.0, "b": 1.0, "h": 1.0}, "text": "Abb.",
            "b": 40, "h": 26
        }));
        assert_eq!(auto_span(&quer, 0), (1, 1));

        // Explicit 1×1 cell (56×44) shrinks width instead of clipping portrait height.
        hoch.insert("raster".into(), json!("R"));
        hoch.insert("col".into(), json!(0));
        hoch.insert("row".into(), json!(0));
        let mut neu = [hoch];
        lege(Vec::new(), neu.iter_mut().collect()).unwrap();
        assert_eq!(neu[0]["b"], 28);
        assert_eq!(neu[0]["h"], 44);
    }
}
