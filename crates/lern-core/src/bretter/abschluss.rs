//! Closing a whiteboard (0.7, K5): the clean solution saved as Markdown or PDF next to the sheet,
//! and „Aufräumen“ as a mind map. See `docs/format/whiteboard.md`, "Abschließen".
//!
//! Aufräumen moves the branches with `brett_aendere` (K5b) and takes nothing away. What is
//! hidden or folded, the middle and its lines stay a view: the format has no field for them.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Map, Value};

use super::platz::{self, Kiste};
use super::protokoll::{self, WbGesetzt, WbZug};
use super::stunde::{gezeigt, rahmen, umfasst};
use super::uebung::ENDE_TEILE;
use super::{BrettStand, Liegend, Wer, MAX_FORMEL, MAX_TEXT};
use crate::error::{Error, Result};
use crate::log::Event;
use crate::objekte::{self, Typ};
use crate::{dateien, karten, Id, Vault};

pub mod handschrift;
pub mod merken;
mod pdf;

pub use handschrift::{ErkannteNotiz, GesetzteArt, HandschriftNotiz};
pub use pdf::aus_jpeg_seiten;

/// Room between two branches and between a branch and the middle; strokes of the learner closer
/// than this are one note.
const ABSTAND: f64 = 4.0;
/// Room between two branches: more than `ABSTAND` plus the rounding of two moves, so two notes
/// never lie within `ABSTAND` and tidying again finds the same branches.
const LUFT: f64 = 8.0;
/// Width to height of the map, about a screen, so „Ganzes Brett“ shows it as large as it can.
const SEITEN: f64 = 1.6;
/// Height of the middle.
const MITTE_H: f64 = 5.0;
/// A stroke of the learner is scribble when at least this share of its turns are sharper than
/// 120° (a zigzag crossing something out); a written line or a circle has almost none.
const KRITZEL_ANTEIL: f64 = 0.5;
/// What the tutor labels with `an` (`platz`).
const ZEICHNUNGEN: &[&str] = &["pfad", "kasten", "bild"];
/// A label lies in its drawing or 1 unit right of it, a tile laid `neben` it 2 units away.
const AN: f64 = 1.5;
/// Tries to widen the room between branches by `LUFT` until no drawing lands on a hidden arrow
/// of the tutor.
const WEITER: usize = 64;
/// A pen's wobble along a line, in board units: less is no corner.
const GLATT: f64 = 0.3;
/// Fewer turns say nothing about a stroke: angular handwriting in one go ("ww", "www") stays
/// below. shortcut: a short scribble with fewer turns stays a note (shown, not lost); if that
/// bothers, also ask that it lies over something.
const KRITZEL_MIN: usize = 12;
/// `warum` of the first line of a clean solution that states what is to be shown.
const ZU_ZEIGEN: &str = "Zu zeigen";
/// Tries for a free file name next to the sheet (`… Lösung 2.md` and so on).
const NAMEN: usize = 99;

/// New cards of the tutor per lesson (23. 11.): the most important points, no more.
pub const MAX_KARTEN_JE_LEKTION: usize = 5;

/// Writes a card at the close of the lesson on `brett` (0.8.5, K3): active at once, without a
/// confirmation, counted by `plan`. The sixth of a lesson is refused.
pub fn karte_am_schluss(vault: &Vault, brett: &str, neu: &karten::NeueKarte) -> Result<String> {
    let Some(lektion) = super::plan::lauf(vault, brett)?.filter(|l| l.ablauf == "lektion") else {
        return Err(abgelehnt(
            "Karten am Schluss gibt es nur nach einer Lektion auf diesem Whiteboard.",
        ));
    };
    if merken::vorbereitet(vault, &lektion.plan)? {
        return Err(abgelehnt("In einer vorbereiteten Lektion schlägst du Karten mit `abschluss_vorschlagen` vor; sie entstehen erst, wenn er entscheidet."));
    }
    let (dateien, _) = objekte::list(vault, Typ::Karte)?;
    let schon = dateien
        .iter()
        .filter(|o| o.doc.get_str("plan") == Some(lektion.plan.as_str()))
        .count();
    if schon >= MAX_KARTEN_JE_LEKTION {
        return Err(abgelehnt(format!(
            "Diese Lektion hat schon {MAX_KARTEN_JE_LEKTION} neue Karten, mehr gibt es nicht."
        )));
    }
    Ok(karten::anlegen(vault, neu, Some(&lektion.plan))?.to_string())
}

/// One branch of the mind map: a tile (a sketch with its labels and arrows), or a note in the
/// learner's handwriting, and where its box goes. The app moves every element of `ids` by
/// `verschiebung`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MindmapAst.ts"))]
pub struct Ast {
    pub ids: Vec<String>,
    /// `[dx, dy]` in board units.
    pub verschiebung: [f64; 2],
    /// `[x, y, b, h]` after moving, for the line from the middle.
    pub kiste: [f64; 4],
    /// The learner's handwriting, not a tile.
    pub handschrift: bool,
}

/// „Aufräumen“: the topic in the middle, the parts around it, nothing in an order.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Mindmap.ts"))]
pub struct Mindmap {
    /// The title of the whiteboard.
    pub mitte: String,
    /// `[x, y, b, h]` of the middle.
    pub kiste: [f64; 4],
    /// In log order; the app gives each its colour and a line from the middle.
    pub aeste: Vec<Ast>,
    /// Hidden, still lying: the learner's scribble, and arrows of the tutor outside any drawing
    /// (before 0.7 they pointed between tiles; once the tiles moved, they point at nothing).
    pub ausgeblendet: Vec<String>,
    /// Discarded tiles, shown folded: a block struck the whole tile through (`streichen`).
    pub eingeklappt: Vec<String>,
}

fn abgelehnt(text: impl Into<String>) -> Error {
    Error::Rejected(text.into())
}

fn art(el: &Map<String, Value>) -> &str {
    el.get("art").and_then(Value::as_str).unwrap_or_default()
}

fn punkte(el: &Map<String, Value>) -> Vec<[f64; 2]> {
    el.get("punkte")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| Some([p.get(0)?.as_f64()?, p.get(1)?.as_f64()?]))
        .collect()
}

/// The corners of a stroke (Douglas-Peucker): points less than [`GLATT`] off the line between
/// their neighbours fall away, so a pen's many points along one line count as none.
fn ecken(p: &[[f64; 2]]) -> Vec<[f64; 2]> {
    let (Some(&a), Some(&b)) = (p.first(), p.last()) else {
        return Vec::new();
    };
    let weg = |q: &[f64; 2]| {
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let l = dx.hypot(dy);
        if l == 0.0 {
            (q[0] - a[0]).hypot(q[1] - a[1])
        } else {
            ((q[0] - a[0]) * dy - (q[1] - a[1]) * dx).abs() / l
        }
    };
    let weitest = (1..p.len().saturating_sub(1))
        .map(|i| (i, weg(&p[i])))
        .fold(None, |m: Option<(usize, f64)>, x| match m {
            Some(m) if m.1 >= x.1 => Some(m),
            _ => Some(x),
        });
    match weitest {
        Some((i, d)) if d > GLATT => {
            let mut v = ecken(&p[..=i]);
            v.pop();
            v.extend(ecken(&p[i..]));
            v
        }
        _ if p.len() > 1 => vec![a, b],
        _ => vec![a],
    }
}

/// Many sharp turns between its corners: a zigzag over something, not a written line, a circle
/// or an arrow.
fn ist_gekritzel(p: &[[f64; 2]]) -> bool {
    let p = ecken(p);
    let (mut scharf, mut alle) = (0, 0);
    for w in p.windows(3) {
        let u = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
        let v = [w[2][0] - w[1][0], w[2][1] - w[1][1]];
        let (lu, lv) = (u[0].hypot(u[1]), v[0].hypot(v[1]));
        if lu == 0.0 || lv == 0.0 {
            continue;
        }
        alle += 1;
        if (u[0] * v[0] + u[1] * v[1]) / (lu * lv) < -0.5 {
            scharf += 1;
        }
    }
    alle >= KRITZEL_MIN && scharf as f64 >= KRITZEL_ANTEIL * alle as f64
}

/// Tiles a block struck through as a whole (`streichen` without `zeile`, `marke` or `punkt`).
fn gestrichen(verlauf: &[Event]) -> BTreeSet<String> {
    verlauf
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))
        .filter_map(|e| e.get("schritte")?.as_array())
        .flatten()
        .filter_map(|s| s.get("zeiger")?.as_array())
        .flatten()
        .filter(|z| z["art"] == "streichen")
        .map(|z| &z["stelle"])
        .filter(|s| {
            s.get("zeile").is_none() && s.get("marke").is_none() && s.get("punkt").is_none()
        })
        .filter_map(|s| s["kachel"].as_str().map(str::to_string))
        .collect()
}

/// `a` and `b` closer than `luft` (or overlapping).
fn nahe(a: &Kiste, b: &Kiste, luft: f64) -> bool {
    a[0] - luft < b[0] + b[2]
        && b[0] - luft < a[0] + a[2]
        && a[1] - luft < b[1] + b[3]
        && b[1] - luft < a[1] + a[3]
}

/// The map laid out in rows (Z2a-S: a circle round the middle grew with the largest box times
/// the number of branches, 15 000 px for a lesson): the branches in log order fill rows, each row
/// centred; the middle stands alone between the upper and the lower half, the rows lean towards
/// it. Of the widths tried, the one that fits a screen of [`SEITEN`] largest. Gives the middle
/// of the middle and the top left corner of each branch, relative to each other, `luft` between
/// all.
fn reihen(groessen: &[[f64; 2]], luft: f64) -> ([f64; 2], Vec<[f64; 2]>) {
    let breitest = groessen.iter().map(|g| g[0]).fold(MITTE_H, f64::max);
    let alle: f64 = groessen.iter().map(|g| g[0] + luft).sum();
    // From one column to one row, a seventh wider each time; the best width wins.
    let (mut beste, mut mass) = (breitest, f64::INFINITY);
    let mut breit = breitest;
    loop {
        let [b, h] = in_reihen(groessen, luft, breit).2;
        if b.max(h * SEITEN) < mass {
            (beste, mass) = (breit, b.max(h * SEITEN));
        }
        if breit >= alle {
            break;
        }
        breit *= 8.0 / 7.0;
    }
    let (mitte, ecken, _) = in_reihen(groessen, luft, beste);
    (mitte, ecken)
}

/// [`reihen`] with rows at most `breit` wide; also gives width and height of all.
fn in_reihen(groessen: &[[f64; 2]], luft: f64, breit: f64) -> ([f64; 2], Vec<[f64; 2]>, [f64; 2]) {
    let mut zeilen: Vec<Vec<usize>> = Vec::new();
    let mut frei = 0.0;
    for (i, [b, _]) in groessen.iter().enumerate() {
        match zeilen.last_mut() {
            Some(z) if frei >= luft + b => {
                z.push(i);
                frei -= luft + b;
            }
            _ => {
                zeilen.push(vec![i]);
                frei = breit - b;
            }
        }
    }
    let oben = zeilen.len().div_ceil(2);
    let mut ecken = vec![[0.0, 0.0]; groessen.len()];
    let (mut y, mut weitest) = (0.0, 0.0_f64);
    let mut mitte = [0.0, 0.0];
    for (n, z) in zeilen.iter().enumerate() {
        if n == oben {
            mitte = [0.0, y + MITTE_H / 2.0];
            y += MITTE_H + luft;
        }
        let hoch = z.iter().map(|&i| groessen[i][1]).fold(0.0, f64::max);
        let weit: f64 =
            z.iter().map(|&i| groessen[i][0]).sum::<f64>() + luft * (z.len() - 1) as f64;
        weitest = weitest.max(weit);
        let mut x = -weit / 2.0;
        for &i in z {
            let [b, h] = groessen[i];
            ecken[i] = [x, if n < oben { y + hoch - h } else { y }];
            x += b + luft;
        }
        y += hoch + luft;
    }
    if zeilen.len() == oben {
        mitte = [0.0, y + MITTE_H / 2.0];
        y += MITTE_H + luft;
    }
    (mitte, ecken, [weitest, y - luft])
}

/// Stroke IDs already typeset into a tile that still lies on `st` (from `wb_aufgeraeumt.gesetzt`).
/// If the learner erases the typeset tile later, its strokes become unrecognized handwriting again.
fn bereits_gesetzt(st: &BrettStand, verlauf: &[Event]) -> BTreeSet<String> {
    let liegend: BTreeSet<&str> = st
        .elemente
        .iter()
        .filter_map(|l| l.element.get("id").and_then(Value::as_str))
        .collect();
    let mut out = BTreeSet::new();
    for e in verlauf {
        if e.get("art").and_then(Value::as_str) != Some("wb_aufgeraeumt") {
            continue;
        }
        let Some(g) = e.get("gesetzt") else {
            continue;
        };
        let Ok(liste) = serde_json::from_value::<Vec<WbGesetzt>>(g.clone()) else {
            continue;
        };
        for eintrag in liste {
            let k = eintrag.kachel.to_string();
            if liegend.contains(k.as_str()) {
                out.extend(eintrag.striche.into_iter().map(|id| id.to_string()));
            }
        }
    }
    out
}

/// Stroke IDs already sent to handwriting recognition and left unrecognized (e.g. sketches),
/// so pressing „Aufräumen“ again does not trigger another model call.
fn bereits_versucht(verlauf: &[Event]) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for e in verlauf {
        if e.get("art").and_then(Value::as_str) != Some("wb_handschrift_ungelesen") {
            continue;
        }
        let Some(u) = e.get("striche") else {
            continue;
        };
        if let Ok(ids) = serde_json::from_value::<Vec<Id>>(u.clone()) {
            out.extend(ids.into_iter().map(|id| id.to_string()));
        }
    }
    out
}

/// The mind map of `st`: `verlauf` are its `wb_…` events (for what was struck through and which
/// handwriting strokes were already typeset), `gezeigt` the boxes the app shows (else guessed).
/// Branches sit in rows round the middle ([`reihen`]), so no two boxes and none with the middle
/// overlap.
pub fn mindmap(
    st: &BrettStand,
    verlauf: &[Event],
    gezeigt: &BTreeMap<String, [i32; 4]>,
) -> Mindmap {
    mindmap_mit(st, verlauf, gezeigt, &BTreeSet::new())
}

fn mindmap_mit(
    st: &BrettStand,
    verlauf: &[Event],
    gezeigt: &BTreeMap<String, [i32; 4]>,
    extra_gesetzt: &BTreeSet<String>,
) -> Mindmap {
    let mut gesetzt = bereits_gesetzt(st, verlauf);
    gesetzt.extend(extra_gesetzt.iter().cloned());
    let mut teile: Vec<(Vec<String>, Kiste, bool)> = Vec::new();
    // Drawings (index in `teile`, own box, log index): what the tutor labelled with `an` lies at
    // or in them.
    let mut zeichnungen: Vec<(usize, Kiste, usize)> = Vec::new();
    let mut ausgeblendet = Vec::new();
    // Hidden arrows and strokes of the tutor (log index, box): they stay where they lie, so no
    // drawing may land at them, or tidying again would take them in and move everything.
    let mut frei: Vec<(usize, Kiste)> = Vec::new();
    let mut rechnungen: BTreeMap<&str, usize> = BTreeMap::new();
    for (n, (l, mut liegt)) in st
        .elemente
        .iter()
        .zip(platz::liegt(st, gezeigt))
        .enumerate()
    {
        // The size as the app shows it, the place from the log: right after tidying the app
        // still reports the old places, and pressing again must not move everything once more.
        let [x, y, ..] = rahmen(&l.element);
        (liegt.kiste[0], liegt.kiste[1]) = (x, y);
        let a = art(&l.element);
        let ich = l.wer == Wer::Ich;
        if ich && a == "strich" {
            if ist_gekritzel(&punkte(&l.element)) || gesetzt.contains(&liegt.id) {
                ausgeblendet.push(liegt.id);
                continue;
            }
            // One note: the strokes near each other; a stroke between two notes joins them.
            let nah: Vec<usize> = (0..teile.len())
                .filter(|&i| teile[i].2 && !teile[i].0.is_empty())
                .filter(|&i| nahe(&teile[i].1, &liegt.kiste, ABSTAND))
                .collect();
            let Some((&erst, rest)) = nah.split_first() else {
                teile.push((vec![liegt.id], liegt.kiste, true));
                continue;
            };
            let mut kisten = vec![teile[erst].1, liegt.kiste];
            teile[erst].0.push(liegt.id);
            for &i in rest {
                // Emptied, not removed, so the indexes stay; empty ones are dropped below.
                let ids = std::mem::take(&mut teile[i].0);
                teile[erst].0.extend(ids);
                kisten.push(teile[i].1);
            }
            teile[erst].1 = umfasst(&kisten).expect("two boxes");
            continue;
        }
        if !ich && matches!(a, "pfeil" | "strich" | "text") {
            if let Some(&(i, _, _)) = zeichnungen
                .iter()
                .rev()
                .find(|(_, z, _)| nahe(z, &liegt.kiste, AN))
            {
                teile[i].0.push(liegt.id);
                teile[i].1 = umfasst(&[teile[i].1, liegt.kiste]).expect("two boxes");
                continue;
            }
            if a != "text" {
                frei.push((n, liegt.kiste));
                ausgeblendet.push(liegt.id);
                continue;
            }
        }
        if a == "zeile" {
            // Before 0.6 a calculation was many `zeile` sharing `rechnung`: one branch, in order.
            let r = l.element.get("rechnung").and_then(Value::as_str);
            if let Some(&i) = r.and_then(|r| rechnungen.get(r)) {
                teile[i].0.push(liegt.id);
                teile[i].1 = umfasst(&[teile[i].1, liegt.kiste]).expect("two boxes");
                continue;
            }
            if let Some(r) = r {
                rechnungen.insert(r, teile.len());
            }
        }
        if ZEICHNUNGEN.contains(&a) {
            zeichnungen.push((teile.len(), liegt.kiste, n));
        }
        teile.push((vec![liegt.id], liegt.kiste, false));
    }
    // Where each part lands once the emptied ones are dropped.
    let neu: Vec<usize> = teile
        .iter()
        .scan(0, |k, t| {
            let i = *k;
            *k += usize::from(!t.0.is_empty());
            Some(i)
        })
        .collect();
    teile.retain(|t| !t.0.is_empty());
    let b = (st.titel.chars().count() as f64 * 1.6 * 0.8 + 4.0).clamp(16.0, 60.0);
    let groessen: Vec<[f64; 2]> = teile.iter().map(|t| [t.1[2], t.1[3]]).collect();
    // Half a unit off is in place (and never -0.0).
    let runde = |x: f64| if x.abs() <= 0.5 { 0.0 } else { x.round() };
    // The first branch stays where it lies and the others go round: a board that is tidy
    // already gives no move, so pressing again writes nothing.
    let plan = |luft: f64| {
        let (m, ecken) = reihen(&groessen, luft);
        let [ox, oy] = teile
            .first()
            .map_or([0.0, 0.0], |t| [t.1[0] - ecken[0][0], t.1[1] - ecken[0][1]]);
        let v: Vec<[f64; 2]> = teile
            .iter()
            .zip(&ecken)
            .map(|(t, e)| [runde(ox + e[0] - t.1[0]), runde(oy + e[1] - t.1[1])])
            .collect();
        ([ox + m[0], oy + m[1]], v)
    };
    // A hidden arrow joins only a drawing laid before it (see above).
    let frei_von = |v: &[[f64; 2]]| {
        zeichnungen.iter().all(|&(t, z, li)| {
            let [dx, dy] = v[neu[t]];
            let z = [z[0] + dx, z[1] + dy, z[2], z[3]];
            frei.iter().all(|&(fi, f)| fi < li || !nahe(&z, &f, AN))
        })
    };
    // shortcut: more room between the branches in steps of `LUFT`, at most `WEITER` times;
    // search free places if a board ever needs more.
    let mut luft = LUFT;
    for _ in 0..WEITER {
        if frei_von(&plan(luft).1) {
            break;
        }
        luft += LUFT;
    }
    let ([cx, cy], v) = plan(luft);
    let kiste = [cx - b / 2.0, cy - MITTE_H / 2.0, b, MITTE_H];
    let gestrichen = gestrichen(verlauf);
    let mut eingeklappt = Vec::new();
    let aeste = teile
        .into_iter()
        .enumerate()
        .map(|(i, (ids, k, handschrift))| {
            let v = v[i];
            if !handschrift && gestrichen.contains(&ids[0]) {
                eingeklappt.push(ids[0].clone());
            }
            Ast {
                ids,
                verschiebung: v,
                kiste: [k[0] + v[0], k[1] + v[1], k[2], k[3]],
                handschrift,
            }
        })
        .collect();
    Mindmap {
        mitte: st.titel.clone(),
        kiste,
        aeste,
        ausgeblendet,
        eingeklappt,
    }
}

/// A coordinate as the app writes it: whole where it is whole, else two decimals (0.1 px), so
/// a moved stroke of 2 000 points stays under the 64 KB of a log line.
fn zahl(x: f64) -> Value {
    let x = (x * 100.0).round() / 100.0;
    if x.fract() == 0.0 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

/// `felder` of the `brett_aendere` that moves `el` by `[dx, dy]`: an arrow and a stroke have
/// points, everything else a corner.
pub(super) fn verschoben(el: &Map<String, Value>, [dx, dy]: [f64; 2]) -> Value {
    let punkt = |k: &str| {
        let p = |i: usize| el.get(k).and_then(|p| p.get(i)).and_then(Value::as_f64);
        json!([
            zahl(p(0).unwrap_or(0.0) + dx),
            zahl(p(1).unwrap_or(0.0) + dy)
        ])
    };
    let ecke = |k: &str, d: f64| zahl(el.get(k).and_then(Value::as_f64).unwrap_or(0.0) + d);
    match art(el) {
        "pfeil" => json!({"von": punkt("von"), "nach": punkt("nach")}),
        "strich" => json!({"punkte": punkte(el)
            .iter()
            .map(|p| [zahl(p[0] + dx), zahl(p[1] + dy)])
            .collect::<Vec<_>>()}),
        _ => json!({"x": ecke("x", dx), "y": ecke("y", dy)}),
    }
}

/// Unrecognized, non-scribble handwriting notes on `brett`, rendered to PNG so a vision model
/// can read them before [`aufraeumen_mit_handschrift`]. Returns `(title, notes)`.
pub fn handschrift_notizen(vault: &Vault, brett: &str) -> Result<(String, Vec<HandschriftNotiz>)> {
    let st = super::lesen(vault, brett)?;
    let verlauf = protokoll::lesen(vault, Some(&st.id))?;
    let versucht = bereits_versucht(&verlauf);
    let m = mindmap(&st, &verlauf, &BTreeMap::new());
    let elemente: BTreeMap<&str, &Map<String, Value>> = st
        .elemente
        .iter()
        .filter_map(|l| Some((l.element.get("id")?.as_str()?, &l.element)))
        .collect();
    let mut out = Vec::new();
    for ast in m.aeste.into_iter().filter(|a| a.handschrift) {
        if ast.ids.iter().all(|id| versucht.contains(id)) {
            continue;
        }
        let striche: Vec<&Map<String, Value>> = ast
            .ids
            .iter()
            .filter_map(|id| elemente.get(id.as_str()).copied())
            .collect();
        if let Ok(png) = handschrift::render_striche(&striche) {
            out.push(HandschriftNotiz { ids: ast.ids, png });
        }
    }
    Ok((st.titel, out))
}

/// „Aufräumen“: [`mindmap`] of the whiteboard `brett` as it lies now, with the boxes the app
/// shows, written on the board: every element of a branch moved by its `verschiebung`, all in
/// one call or none (`wer: ich`, he pressed the button), then `wb_aufgeraeumt` with the moves
/// for [`alte_anordnung`] (none when nothing moved). Nothing is taken away. Gives the map
/// of the board as it lies afterwards: every `verschiebung` is `[0, 0]`, so the app, which moves
/// the stand by it, moves nothing twice once the new stand arrives.
pub fn aufraeumen(vault: &Vault, brett: &str, jetzt: DateTime<FixedOffset>) -> Result<Mindmap> {
    aufraeumen_mit_handschrift(vault, brett, &[], &[], jetzt)
}

/// Like [`aufraeumen`], additionally laying clean `text` or `formel` tiles for `erkannt`
/// (0.7, K5d) and recording stroke IDs in `ungelesen` that were attempted without a match.
/// The original strokes stay on the board (never deleted) and are hidden in the mind map via
/// `wb_aufgeraeumt.gesetzt`.
pub fn aufraeumen_mit_handschrift(
    vault: &Vault,
    brett: &str,
    erkannt: &[ErkannteNotiz],
    ungelesen: &[String],
    jetzt: DateTime<FixedOffset>,
) -> Result<Mindmap> {
    let st = super::lesen(vault, brett)?;
    let verlauf = protokoll::lesen(vault, Some(&st.id))?;
    let g = gezeigt(vault, &st.id, jetzt);
    let schon = bereits_gesetzt(&st, &verlauf);
    let versucht = bereits_versucht(&verlauf);
    let eigene_striche: BTreeMap<&str, &Map<String, Value>> = st
        .elemente
        .iter()
        .filter(|l| l.wer == Wer::Ich && art(&l.element) == "strich")
        .filter_map(|l| Some((l.element.get("id")?.as_str()?, &l.element)))
        .collect();

    let mut proj = st.clone();
    let mut extra_gesetzt: BTreeSet<String> = BTreeSet::new();
    let mut neu_kacheln: Vec<(Id, Map<String, Value>, [f64; 2])> = Vec::new();
    let mut gesetzt: Vec<WbGesetzt> = Vec::new();

    for notiz in erkannt {
        if notiz.striche.is_empty() {
            continue;
        }
        if !notiz.striche.iter().all(|id| {
            eigene_striche.contains_key(id.as_str())
                && !schon.contains(id)
                && !extra_gesetzt.contains(id)
        }) {
            continue;
        }
        let Ok(strich_ids) = notiz
            .striche
            .iter()
            .map(|id| id.parse::<Id>())
            .collect::<std::result::Result<Vec<_>, _>>()
        else {
            continue;
        };
        let (art_name, feld, inhalt) = match notiz.art {
            GesetzteArt::Formel => {
                let Some(f) = handschrift::richte_formel(&notiz.inhalt) else {
                    continue;
                };
                ("formel", "formel", f)
            }
            GesetzteArt::Text => {
                let Some(t) = handschrift::richte_text(&notiz.inhalt) else {
                    continue;
                };
                ("text", "text", t)
            }
        };
        let kisten: Vec<Kiste> = notiz
            .striche
            .iter()
            .map(|id| rahmen(eigene_striche[id.as_str()]))
            .collect();
        let Some([x, y, ..]) = umfasst(&kisten) else {
            continue;
        };
        let kachel_id = Id::new();
        let el = json!({
            "art": art_name,
            "id": kachel_id.to_string(),
            "x": zahl(x),
            "y": zahl(y),
            feld: inhalt,
        })
        .as_object()
        .cloned()
        .expect("object");
        extra_gesetzt.extend(notiz.striche.iter().cloned());
        proj.elemente.push(Liegend {
            element: el.clone(),
            wer: Wer::Ich,
            schritt: None,
        });
        neu_kacheln.push((kachel_id, el, [x, y]));
        gesetzt.push(WbGesetzt {
            striche: strich_ids,
            kachel: kachel_id,
        });
    }

    let ungelesen_ids: Vec<Id> = ungelesen
        .iter()
        .filter(|id| {
            eigene_striche.contains_key(id.as_str())
                && !schon.contains(*id)
                && !extra_gesetzt.contains(*id)
                && !versucht.contains(*id)
        })
        .filter_map(|id| id.parse::<Id>().ok())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();

    let m = mindmap_mit(&proj, &verlauf, &g, &extra_gesetzt);
    let neu_ids: BTreeSet<String> = neu_kacheln
        .iter()
        .map(|(id, _, _)| id.to_string())
        .collect();
    let schub_neu: BTreeMap<&str, [f64; 2]> = m
        .aeste
        .iter()
        .filter(|a| a.ids.len() == 1 && neu_ids.contains(&a.ids[0]))
        .map(|a| (a.ids[0].as_str(), a.verschiebung))
        .collect();
    let zuege: Vec<WbZug> = m
        .aeste
        .iter()
        .filter(|a| a.verschiebung != [0.0, 0.0])
        .map(|a| WbZug {
            ids: a.ids.iter().filter_map(|id| id.parse().ok()).collect(),
            verschiebung: a.verschiebung,
        })
        .collect();

    let mut e = json!({"art": "wb_aufgeraeumt", "brett": st.id, "aeste": zuege})
        .as_object()
        .cloned()
        .expect("object");
    if !gesetzt.is_empty() {
        e.insert("gesetzt".into(), serde_json::to_value(&gesetzt)?);
    }
    let ungelesen_ev = (!ungelesen_ids.is_empty()).then(|| {
        json!({"art": "wb_handschrift_ungelesen", "brett": st.id, "striche": ungelesen_ids})
            .as_object()
            .cloned()
            .expect("object")
    });

    if zuege.is_empty() && gesetzt.is_empty() {
        // Still lying as the last tidying left it (a double click, or back on the board): its
        // way back stays. Else logged, so „Alte Anordnung“ takes nothing older back.
        if letztes_aufraeumen(vault, &st.id)?
            .is_none_or(|e| e.get("art").and_then(Value::as_str) != Some("wb_aufgeraeumt"))
        {
            protokoll::schreibe(vault, e, jetzt)?;
        }
        if let Some(u) = ungelesen_ev {
            protokoll::schreibe(vault, u, jetzt)?;
        }
        return Ok(m);
    }
    // The way back is checked before the board moves: what it cannot hold is not tidied.
    protokoll::fertig(vault, e.clone(), jetzt)?;
    if let Some(u) = &ungelesen_ev {
        protokoll::fertig(vault, u.clone(), jetzt)?;
    }

    let mut ereignisse: Vec<Event> = Vec::with_capacity(neu_kacheln.len() + zuege.len());
    for (id, mut el, [x, y]) in neu_kacheln {
        let id_s = id.to_string();
        let [dx, dy] = schub_neu.get(id_s.as_str()).copied().unwrap_or([0.0, 0.0]);
        el.insert("x".into(), zahl(x + dx));
        el.insert("y".into(), zahl(y + dy));
        ereignisse.push(
            json!({"art": "brett_lege", "wer": "ich", "element": el})
                .as_object()
                .cloned()
                .expect("object"),
        );
    }
    // `st` does not contain `neu_kacheln` yet, so they are skipped here (already laid shifted),
    // while their move stays in `zuege` so „Alte Anordnung“ moves them back to their strokes.
    ereignisse.extend(zuege_als_ereignisse(&st, &zuege));
    if !ereignisse.is_empty() {
        super::anhaengen_alle(vault, &st.id, ereignisse, jetzt)?;
    }
    if let Err(f) = protokoll::schreibe(vault, e, jetzt) {
        // Only a failing disk gets here; without its line the board goes back where it lay
        // and the newly laid tiles (not yet linked by `gesetzt`) are removed again.
        let zurueck: Vec<WbZug> = zuege.into_iter().map(gegen).collect();
        if let Ok(st) = super::lesen(vault, brett) {
            let mut rueck = zuege_als_ereignisse(&st, &zurueck);
            rueck.retain(|ev| {
                ev.get("id")
                    .and_then(Value::as_str)
                    .is_none_or(|id| !neu_ids.contains(id))
            });
            for id in &neu_ids {
                rueck.push(
                    json!({"art": "brett_weg", "id": id, "wer": "ich"})
                        .as_object()
                        .cloned()
                        .expect("object"),
                );
            }
            if !rueck.is_empty() {
                let _ = super::anhaengen_alle(vault, &st.id, rueck, jetzt);
            }
        }
        return Err(f);
    }
    if let Some(u) = ungelesen_ev {
        let _ = protokoll::schreibe(vault, u, jetzt);
    }
    Ok(karte(vault, brett, jetzt)?.1)
}

fn karte(
    vault: &Vault,
    brett: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<(BrettStand, Mindmap)> {
    let st = super::lesen(vault, brett)?;
    let verlauf = protokoll::lesen(vault, Some(&st.id))?;
    let m = mindmap(&st, &verlauf, &gezeigt(vault, &st.id, jetzt));
    Ok((st, m))
}

/// [`mindmap`] of the whiteboard `brett` as it lies now, written nowhere: for refreshing the
/// view; only the click writes ([`aufraeumen`]).
pub fn ansehen(vault: &Vault, brett: &str, jetzt: DateTime<FixedOffset>) -> Result<Mindmap> {
    Ok(karte(vault, brett, jetzt)?.1)
}

/// „Alte Anordnung“: moves back what the last „Aufräumen“ of `brett` moved (by the opposite of
/// its `wb_aufgeraeumt`), elements gone since are left out. Rejected when nothing was tidied
/// or that was taken back already.
pub fn alte_anordnung(vault: &Vault, brett: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let st = super::lesen(vault, brett)?;
    let Some(e) = letztes_aufraeumen(vault, &st.id)?
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("wb_aufgeraeumt"))
    else {
        return Err(abgelehnt(
            "Es gibt keine alte Anordnung: seit dem letzten Zurücknehmen wurde nicht aufgeräumt.",
        ));
    };
    let aeste = e
        .get("aeste")
        .cloned()
        .ok_or_else(|| abgelehnt("Der letzte Aufräum-Eintrag ist unvollständig."))?;
    let zuege: Vec<WbZug> = serde_json::from_value(aeste)?;
    let zurueck: Vec<WbZug> = zuege.iter().cloned().map(gegen).collect();
    schiebe(vault, &st, &zurueck, jetzt)?;
    let e = json!({"art": "wb_aufgeraeumt_zurueck", "brett": st.id});
    if let Err(f) = protokoll::schreibe(vault, e.as_object().cloned().expect("object"), jetzt) {
        // Without its line the log still says tidied; the board goes back to match it.
        if let Ok(st) = super::lesen(vault, brett) {
            let _ = schiebe(vault, &st, &zuege, jetzt);
        }
        return Err(f);
    }
    Ok(())
}

/// The last `wb_aufgeraeumt` or `wb_aufgeraeumt_zurueck` of board `brett`.
fn letztes_aufraeumen(vault: &Vault, brett: &str) -> Result<Option<Event>> {
    let verlauf = protokoll::lesen(vault, Some(brett))?;
    Ok(verlauf.into_iter().rev().find(|e| {
        e.get("art")
            .and_then(Value::as_str)
            .is_some_and(|a| a.starts_with("wb_aufgeraeumt"))
    }))
}

/// The move that takes `z` back.
fn gegen(z: WbZug) -> WbZug {
    WbZug {
        verschiebung: z.verschiebung.map(|d| -d),
        ..z
    }
}

/// `brett_aendere` events (`wer: ich`) for every element of `zuege` that lies on `st`.
fn zuege_als_ereignisse(st: &BrettStand, zuege: &[WbZug]) -> Vec<Event> {
    let elemente: BTreeMap<&str, &Map<String, Value>> = st
        .elemente
        .iter()
        .filter_map(|l| Some((l.element.get("id")?.as_str()?, &l.element)))
        .collect();
    zuege
        .iter()
        .flat_map(|z| z.ids.iter().map(move |id| (id.to_string(), z.verschiebung)))
        .filter_map(|(id, v)| {
            let felder = verschoben(elemente.get(id.as_str())?, v);
            json!({"art": "brett_aendere", "id": id, "felder": felder, "wer": "ich"})
                .as_object()
                .cloned()
        })
        .collect()
}

/// Every element of `zuege` that lies on `st` moved by its `verschiebung`, one `brett_aendere`
/// each (`wer: ich`, he pressed the button), all in one call or none.
// shortcut: `st` is read before the board's lock, so a move of the tutor in between is
// overwritten; with one learner that is rare, read under the lock if it ever shows.
fn schiebe(
    vault: &Vault,
    st: &BrettStand,
    zuege: &[WbZug],
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let ereignisse = zuege_als_ereignisse(st, zuege);
    if !ereignisse.is_empty() {
        super::anhaengen_alle(vault, &st.id, ereignisse, jetzt)?;
    }
    Ok(())
}

/// `\htmlClass{t-…}{X}` becomes `X`: the marks are for pointing on the board, other Markdown
/// readers do not know them.
pub(super) fn ohne_marken(s: &str) -> String {
    const MARKE: &str = "\\htmlClass{";
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(MARKE) {
        out.push_str(&rest[..i]);
        let nach = &rest[i + MARKE.len()..];
        let Some(j) = nach.find("}{") else {
            out.push_str(&rest[i..]);
            return out;
        };
        let inhalt = &nach[j + 2..];
        let ende = gruppen_ende(inhalt);
        let Some(ende) = ende else {
            out.push_str(&rest[i..]);
            return out;
        };
        out.push_str(&ohne_marken(&inhalt[..ende]));
        rest = &inhalt[ende + 1..];
    }
    out.push_str(rest);
    out
}

/// Index of the `}` that closes a group opened just before `s`. A masked `\{` or `\}` is a
/// visible LaTeX brace, not a group (`\left\{ x\right.` opens none), so it is skipped.
pub(super) fn gruppen_ende(s: &str) -> Option<usize> {
    let mut tiefe = 1usize;
    let mut maskiert = false;
    for (k, c) in s.char_indices() {
        if maskiert {
            maskiert = false;
            continue;
        }
        match c {
            '\\' => maskiert = true,
            '{' => tiefe += 1,
            '}' => {
                tiefe -= 1;
                if tiefe == 0 {
                    return Some(k);
                }
            }
            _ => {}
        }
    }
    None
}

/// The inside of a text that is exactly one formula `$…$`.
fn formel(s: &str) -> Option<&str> {
    let innen = s.trim().strip_prefix('$')?.strip_suffix('$')?;
    (!innen.contains('$') && !innen.is_empty()).then_some(innen)
}

/// One line of a calculation, as one formula if both sides are one.
fn zeile(z: &Value) -> String {
    let teil = |k: &str| ohne_marken(z[k].as_str().unwrap_or_default());
    let (l, r) = (teil("links"), teil("rechts"));
    let zeichen = z["zeichen"].as_str().unwrap_or("=");
    match (formel(&l), formel(&r)) {
        (Some(l), Some(r)) => format!("${l} {zeichen} {r}$"),
        _ => format!("{l} {zeichen} {r}"),
    }
}

/// The clean solution as Markdown: the title, what is to be shown (a first line with this
/// `warum`), the steps numbered (what on the left, the formula on the right), the last line as
/// the result when it is one (`verlauf`, the board's log, says so). `kachel` is a `rechnung` that
/// lies; gives the title (without one `None`) and the text.
pub fn loesung_markdown(
    st: &BrettStand,
    verlauf: &[Event],
    kachel: &str,
) -> Result<(Option<String>, String)> {
    let el = st
        .elemente
        .iter()
        .map(|l| &l.element)
        .find(|el| el.get("id").and_then(Value::as_str) == Some(kachel))
        .ok_or_else(|| {
            abgelehnt(format!(
                "Die Kachel {kachel} liegt nicht auf dem Whiteboard"
            ))
        })?;
    if art(el) != "rechnung" {
        return Err(abgelehnt(
            "Die schöne Lösung ist eine Rechnung; diese Kachel ist keine",
        ));
    }
    let titel = el.get("titel").and_then(Value::as_str).map(str::to_string);
    let zeilen = el
        .get("zeilen")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut md = format!("# {}\n\n", titel.as_deref().unwrap_or("Lösung"));
    let alle = zeilen.len();
    let mut zeilen = &zeilen[..];
    if let Some((erste, rest)) = zeilen.split_first() {
        if erste["warum"].as_str().map(str::trim) == Some(ZU_ZEIGEN) {
            md.push_str(&format!("**{ZU_ZEIGEN}:** {}\n\n", zeile(erste)));
            zeilen = rest;
        }
    }
    if zeilen.is_empty() {
        return Err(abgelehnt("Die Rechnung hat keine Zeile"));
    }
    // The log knows the result: a step of a part's end (`teil` as in `uebung`) on this tile,
    // on its last line or the whole of it. Only without one the reason's words decide
    // (Nachtest Z2: a proof ending in „Maxwell-Relation“ is no „Ergebnis“).
    let zuletzt = alle - 1;
    let ende: Vec<Option<u64>> = verlauf
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("wb_block"))
        .filter_map(|e| e.get("schritte")?.as_array())
        .flatten()
        .filter(|s| s["kachel"].as_str() == Some(kachel))
        .filter(|s| s["teil"].as_str().is_some_and(|t| ENDE_TEILE.contains(&t)))
        .map(|s| s["zeile"].as_u64())
        .collect();
    let ist_ergebnis = |z: &Value| match &ende[..] {
        [] => z["warum"]
            .as_str()
            .is_none_or(|w| w.trim().is_empty() || w.to_lowercase().contains("ergebnis")),
        _ => ende.iter().any(|n| n.is_none_or(|n| n == zuletzt as u64)),
    };
    let ergebnis = zeilen.split_last().filter(|(z, _)| ist_ergebnis(z));
    let schritte = ergebnis.map_or(zeilen, |(_, s)| s);
    for (i, z) in schritte.iter().enumerate() {
        let was = z["warum"]
            .as_str()
            .map(|w| format!("{w}: "))
            .unwrap_or_default();
        md.push_str(&format!("{}. {was}{}\n", i + 1, zeile(z)));
    }
    if let Some((letzte, _)) = ergebnis {
        if !schritte.is_empty() {
            md.push('\n');
        }
        md.push_str(&format!("**Ergebnis:** {}\n", zeile(letzte)));
    }
    Ok((titel, md))
}

/// No character a file name on Windows, macOS or Linux would refuse.
fn dateiname(s: &str) -> String {
    let s: String = s
        .chars()
        .map(|c| {
            if "/\\:*?\"<>|".contains(c) || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .take(80)
        .collect();
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Saves the clean solution `kachel` of the whiteboard `brett` as Markdown in the folder of its
/// sheet, as `<Titel> Lösung.md`, never over a file that is there. The sheet is that of the
/// exercise on the board, else `blatt` (a fixed ID in a Datei-Vault, what the app has beside
/// it). Gives the path relative to the Datei-Vault.
pub fn loesung_speichern(
    vault: &Vault,
    brett: &str,
    kachel: &str,
    blatt: Option<Id>,
) -> Result<String> {
    ablegen(vault, brett, kachel, blatt, false)
}

/// Like [`loesung_speichern`], as `<Titel> Lösung.pdf` set from the same Markdown.
pub fn loesung_pdf_speichern(
    vault: &Vault,
    brett: &str,
    kachel: &str,
    blatt: Option<Id>,
) -> Result<String> {
    ablegen(vault, brett, kachel, blatt, true)
}

fn ablegen(
    vault: &Vault,
    brett: &str,
    kachel: &str,
    blatt: Option<Id>,
    als_pdf: bool,
) -> Result<String> {
    let st = super::lesen(vault, brett)?;
    // The exercise's own sheet first: beside it may lie the script he opened for the theory.
    let uebung = super::plan::lauf(vault, brett)?
        .filter(|l| l.ablauf == "uebung")
        .and_then(|l| {
            l.quellen
                .iter()
                .find_map(|q| q.datei.as_deref()?.parse().ok())
        });
    let blatt = uebung
        .or(blatt)
        .ok_or_else(|| abgelehnt("Öffne zuerst das Blatt daneben."))?;
    let verlauf = protokoll::lesen(vault, Some(&st.id))?;
    let (titel, md) = loesung_markdown(&st, &verlauf, kachel)?;
    let (endung, inhalt) = if als_pdf {
        ("pdf", pdf::aus_markdown(&md)?)
    } else {
        ("md", md.into_bytes())
    };
    neben_blatt(vault, blatt, titel.as_deref(), endung, &inhalt)
}

/// Saves `inhalt` as `<titel> Lösung.<endung>` in the folder of the sheet `blatt` (a fixed ID in a
/// Datei-Vault), never over a file that is there; without a title the sheet's name. Gives the path
/// relative to the Datei-Vault. Also for the solution sheet as PDF (0.8.21, A1b).
pub fn neben_blatt(
    vault: &Vault,
    blatt: Id,
    titel: Option<&str>,
    endung: &str,
    inhalt: &[u8],
) -> Result<String> {
    let mut fund = None;
    for d in dateien::vaults(vault)?
        .into_iter()
        .filter(|d| d.pfad.is_some())
    {
        if let Some(f) = dateien::dateien(vault, d.id)?
            .into_iter()
            .find(|f| f.kennung == blatt)
        {
            fund = Some((d.id, f.pfad));
            break;
        }
    }
    let (dv, pfad) =
        fund.ok_or_else(|| abgelehnt(format!("Ein Blatt {blatt} gibt es auf diesem Gerät nicht")))?;
    let (ordner, name) = pfad.rsplit_once('/').unwrap_or(("", &pfad));
    let stamm = name.rsplit_once('.').map_or(name, |(s, _)| s);
    let mut grund = dateiname(titel.unwrap_or(stamm));
    if grund.is_empty() || grund.starts_with('.') {
        grund = dateiname(stamm);
    }
    let ziel = |n: usize| {
        let zahl = if n == 1 {
            String::new()
        } else {
            format!(" {n}")
        };
        let datei = format!("{grund} Lösung{zahl}.{endung}");
        if ordner.is_empty() {
            datei
        } else {
            format!("{ordner}/{datei}")
        }
    };
    for n in 1..=NAMEN {
        let neu = ziel(n);
        let schon = dateien::dateien(vault, dv)?.iter().any(|f| f.pfad == neu);
        if schon {
            continue;
        }
        match dateien::anlegen(vault, dv, &neu, inhalt) {
            Ok(_) => return Ok(neu),
            // Lies there without being known yet (Drive brought it): take the next name.
            Err(Error::Rejected(m)) if m.contains("gibt es schon") => continue,
            Err(e) => return Err(e),
        }
    }
    Err(abgelehnt(format!(
        "Neben dem Blatt ist kein Name „{grund} Lösung …“ mehr frei"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bretter::{anhaengen_alle, whiteboards};

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-18T10:00:00+01:00").unwrap()
    }

    fn ev(v: Value) -> Event {
        v.as_object().unwrap().clone()
    }

    fn lege(wer: &str, element: Value) -> Event {
        ev(json!({"art": "brett_lege", "wer": wer, "element": element}))
    }

    fn rechnung(id: &str) -> Value {
        json!({"art": "rechnung", "id": id, "x": 4, "y": 4, "b": 40, "titel": "Aufgabe 2",
               "zeilen": [
                   {"links": "$dF$", "rechts": "$-S\\,dT-p\\,dV$", "warum": "Freie Energie"},
                   {"links": "$\\htmlClass{t-s}{S}$", "rechts": "$-\\partial_T F$", "warum": "Ablesen"},
                   {"links": "$\\partial_V S$", "zeichen": "=", "rechts": "$\\partial_T p$"}]})
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn welle(y: f64) -> Value {
        let p: Vec<[f64; 2]> = (0..=60)
            .map(|i| {
                let t = i as f64 / 2.0;
                let w = 0.8 * (t * 2.1).sin() + 0.3 * (t * 5.3).cos();
                [50.0 + t, ((y + w) * 10.0).round() / 10.0]
            })
            .collect();
        json!(p)
    }

    fn zickzack() -> Value {
        let p: Vec<[f64; 2]> = (0..=26)
            .map(|i| [50.0 + i as f64, 12.0 + if i % 2 == 0 { -1.2 } else { 1.2 }])
            .collect();
        json!(p)
    }

    fn ueberlappt(a: &[f64; 4], b: &[f64; 4]) -> bool {
        a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
    }

    /// Test point 9: a mind map round the topic, scribble hidden, the struck tile folded, the
    /// two lines of handwriting one branch, nothing missing; the view alone writes nothing.
    #[test]
    fn tidying_up_is_a_mind_map_that_deletes_nothing() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Maxwell-Relation", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..7).map(|_| Id::new().to_string()).collect();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", rechnung(&ids[0])),
                lege("tutor", json!({"art": "text", "id": ids[1], "x": 50, "y": 34, "text": "Ansatz mit H"})),
                lege("ich", json!({"art": "strich", "id": ids[2], "punkte": welle(6.0)})),
                lege("ich", json!({"art": "strich", "id": ids[3], "punkte": welle(9.0)})),
                lege("ich", json!({"art": "strich", "id": ids[4], "punkte": zickzack()})),
                lege("tutor", json!({"art": "pfeil", "id": ids[5], "von": [44, 30], "nach": [61, 24]})),
                lege("ich", json!({"art": "text", "id": ids[6], "x": 50, "y": 40, "text": "warum r³/R³ ??"})),
            ],
            jetzt(),
        )
        .unwrap();
        let verlauf = vec![ev(json!({"art": "wb_block", "brett": wb.id, "schritte": [
            {"kachel": ids[1], "satz": "Den lassen wir.",
             "zeiger": [{"art": "streichen", "stelle": {"kachel": ids[1]}}]},
            {"kachel": ids[0], "satz": "Nur ein Term.",
             "zeiger": [{"art": "streichen", "stelle": {"kachel": ids[0], "marke": "t-s"}}]}]}))];
        let vorher = std::fs::read_dir(v.root().join("bretter")).unwrap().count();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let m = mindmap(&st, &verlauf, &BTreeMap::new());

        assert_eq!(m.mitte, "Maxwell-Relation");
        let aeste: Vec<&Vec<String>> = m.aeste.iter().map(|a| &a.ids).collect();
        assert_eq!(
            aeste,
            [
                &vec![ids[0].clone()],
                &vec![ids[1].clone()],
                &vec![ids[2].clone(), ids[3].clone()],
                &vec![ids[6].clone()]
            ]
        );
        assert!(m.aeste[2].handschrift && !m.aeste[0].handschrift);
        assert_eq!(m.ausgeblendet, [ids[4].clone(), ids[5].clone()]);
        assert_eq!(m.eingeklappt, [ids[1].clone()]);
        // Every element is somewhere: nothing is lost from the view.
        let mut alle: Vec<&String> = m
            .aeste
            .iter()
            .flat_map(|a| &a.ids)
            .chain(&m.ausgeblendet)
            .collect();
        alle.sort();
        let mut liegt: Vec<&String> = ids.iter().collect();
        liegt.sort();
        assert_eq!(alle, liegt);
        // No two branches and no branch with the middle overlap.
        for (i, a) in m.aeste.iter().enumerate() {
            assert!(!ueberlappt(&a.kiste, &m.kiste), "{i}");
            for b in &m.aeste[i + 1..] {
                assert!(!ueberlappt(&a.kiste, &b.kiste));
            }
        }
        // The view alone writes nothing.
        assert_eq!(crate::bretter::lesen(&v, &wb.id).unwrap(), st);
        assert_eq!(
            std::fs::read_dir(v.root().join("bretter")).unwrap().count(),
            vorher
        );
    }

    /// Boxes the app reported before the last move give the size only, never the place.
    #[test]
    fn a_stale_box_of_the_app_moves_nothing() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Zwei", None, jetzt()).unwrap();
        let ids = [Id::new().to_string(), Id::new().to_string()];
        let text = |id: &str, x: i32| json!({"art": "text", "id": id, "x": x, "y": 0, "text": "a"});
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", text(&ids[0], 0)),
                lege("tutor", text(&ids[1], 90)),
            ],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let bei = |x: i32| BTreeMap::from([(ids[1].clone(), [x, 0, 12, 3])]);
        let (da, alt) = (mindmap(&st, &[], &bei(90)), mindmap(&st, &[], &bei(500)));
        assert_eq!(da, alt);
        assert_eq!(da.aeste[1].kiste[2..], [12.0, 3.0]);
    }

    fn zeilen(v: &Vault, brett: &str) -> usize {
        let (ordner, _) = crate::bretter::finde(v, brett).unwrap();
        crate::bretter::log_zeilen(&ordner).unwrap().len()
    }

    fn element(st: &BrettStand, id: &str) -> Map<String, Value> {
        let l = st.elemente.iter().find(|l| l.element["id"] == id);
        l.unwrap_or_else(|| panic!("{id} is gone")).element.clone()
    }

    /// Test point 9 (K5b): „Aufräumen“ writes the mind map on the board, every part of a branch
    /// moved alike with `brett_aendere`; nothing is taken away, what is hidden stays where it
    /// lies, and pressing again writes nothing more.
    #[test]
    fn tidying_up_moves_the_branches_on_the_board_and_deletes_nothing() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Schiefe Ebene", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..7).map(|_| Id::new().to_string()).collect();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", rechnung(&ids[0])),
                lege("tutor", json!({"art": "pfad", "id": ids[1], "x": 10, "y": 60, "b": 30, "h": 20, "d": "M0,100 L100 100 L0 0 Z"})),
                lege("tutor", json!({"art": "pfeil", "id": ids[2], "von": [20, 70], "nach": [20, 78]})),
                lege("tutor", json!({"art": "text", "id": ids[3], "x": 21, "y": 76, "text": "$F_g$"})),
                lege("ich", json!({"art": "strich", "id": ids[4], "punkte": notiz(200.0, 0.0)})),
                lege("ich", json!({"art": "strich", "id": ids[5], "punkte": zickzack()})),
                lege("ich", json!({"art": "text", "id": ids[6], "x": 150, "y": 90, "text": "warum?"})),
            ],
            jetzt(),
        )
        .unwrap();
        let vorher = crate::bretter::lesen(&v, &wb.id).unwrap();
        let n = zeilen(&v, &wb.id);

        // What the button will write, computed without writing.
        let m = mindmap(&vorher, &[], &BTreeMap::new());
        let gegeben = aufraeumen(&v, &wb.id, jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        assert_eq!(st.elemente.len(), 7, "nothing is taken away");
        // The answer is the board as it lies now: nothing left to move, so the app showing it
        // on the new stand moves nothing twice.
        assert!(gegeben.aeste.iter().all(|a| a.verschiebung == [0.0, 0.0]));
        assert_eq!(m.aeste.len(), 4);
        // The first branch is the anchor; the others went round it.
        assert_eq!(m.aeste[0].verschiebung, [0.0, 0.0]);
        assert!(m.aeste[1..].iter().all(|a| a.verschiebung != [0.0, 0.0]));
        let zahl = |el: &Map<String, Value>, k: &str, i: Option<usize>| match i {
            Some(i) => el[k][i].as_f64().unwrap(),
            None => el[k].as_f64().unwrap(),
        };
        for a in &m.aeste {
            let [dx, dy] = a.verschiebung;
            for id in &a.ids {
                let (alt, neu) = (element(&vorher, id), element(&st, id));
                let paare: Vec<(&str, Option<usize>)> = match art(&alt) {
                    "pfeil" => vec![("von", Some(0)), ("nach", Some(0))],
                    "strich" => vec![],
                    _ => vec![("x", None)],
                };
                for (k, i) in paare {
                    assert_eq!(zahl(&neu, k, i), zahl(&alt, k, i) + dx, "{k} of {id}");
                }
                if art(&alt) == "pfeil" {
                    assert_eq!(
                        zahl(&neu, "nach", Some(1)),
                        zahl(&alt, "nach", Some(1)) + dy
                    );
                } else if art(&alt) == "strich" {
                    let (p, q) = (punkte(&alt), punkte(&neu));
                    assert_eq!(p.len(), q.len());
                    for (p, q) in p.iter().zip(&q) {
                        assert!((q[0] - p[0] - dx).abs() < 0.01 && (q[1] - p[1] - dy).abs() < 0.01);
                    }
                } else {
                    assert_eq!(zahl(&neu, "y", None), zahl(&alt, "y", None) + dy);
                }
                // Only the place changed.
                assert_eq!(neu.get("text"), alt.get("text"));
                assert_eq!(neu.get("zeilen"), alt.get("zeilen"));
            }
        }
        // The scribble is hidden by the view, not moved and not gone.
        assert_eq!(m.ausgeblendet, [ids[5].clone()]);
        assert_eq!(element(&st, &ids[5]), element(&vorher, &ids[5]));
        // One change per moved element (three of the sketch, the note, the text), nothing else.
        assert_eq!(zeilen(&v, &wb.id), n + 5);

        // Again: the board is the mind map already.
        let nochmal = aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert!(
            nochmal.aeste.iter().all(|a| a.verschiebung == [0.0, 0.0]),
            "{:?}",
            nochmal.aeste
        );
        // The same places as planned (a stroke's points are written with two decimals).
        for (a, b) in nochmal
            .aeste
            .iter()
            .zip(&m.aeste)
            .chain(gegeben.aeste.iter().zip(&m.aeste))
        {
            assert!(
                a.kiste
                    .iter()
                    .zip(&b.kiste)
                    .all(|(x, y)| (x - y).abs() < 0.01),
                "{a:?} {b:?}"
            );
        }
        assert_eq!(zeilen(&v, &wb.id), n + 5);
        assert_eq!(crate::bretter::lesen(&v, &wb.id).unwrap(), st);
    }

    /// „Alte Anordnung“ (entwurf `lehren/`, test point 9): pressing again brings back where
    /// everything lay before tidying; once back, there is nothing more to take back.
    #[test]
    fn the_old_arrangement_comes_back() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Schiefe Ebene", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..4).map(|_| Id::new().to_string()).collect();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", rechnung(&ids[0])),
                lege(
                    "tutor",
                    json!({"art": "pfeil", "id": ids[1], "von": [20, 70], "nach": [20, 78]}),
                ),
                lege(
                    "ich",
                    json!({"art": "strich", "id": ids[2], "punkte": notiz(200.0, 0.0)}),
                ),
                lege(
                    "ich",
                    json!({"art": "text", "id": ids[3], "x": 150, "y": 90, "text": "warum?"}),
                ),
            ],
            jetzt(),
        )
        .unwrap();
        let vorher = crate::bretter::lesen(&v, &wb.id).unwrap();
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert_ne!(crate::bretter::lesen(&v, &wb.id).unwrap(), vorher);

        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        for id in &ids {
            let (alt, neu) = (element(&vorher, id), element(&st, id));
            if art(&alt) == "strich" {
                for (p, q) in punkte(&alt).iter().zip(&punkte(&neu)) {
                    assert!((q[0] - p[0]).abs() < 0.02 && (q[1] - p[1]).abs() < 0.02);
                }
            } else {
                assert_eq!(neu, alt, "{id}");
            }
        }
        assert!(alte_anordnung(&v, &wb.id, jetzt()).is_err(), "nothing left");
        // Tidying again works as before, and can be taken back again.
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert_ne!(crate::bretter::lesen(&v, &wb.id).unwrap(), st);
        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
    }

    /// Refreshing the view only computes: the moves are there, the log stays as it was.
    #[test]
    fn looking_at_the_mind_map_writes_nothing() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Zwei", None, jetzt()).unwrap();
        let text = |x: i32| json!({"art": "text", "id": Id::new().to_string(), "x": x, "y": 0, "text": "a"});
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege("tutor", text(0)), lege("tutor", text(300))],
            jetzt(),
        )
        .unwrap();
        let n = zeilen(&v, &wb.id);
        let m = ansehen(&v, &wb.id, jetzt()).unwrap();
        assert_ne!(m.aeste[1].verschiebung, [0.0, 0.0]);
        assert_eq!(zeilen(&v, &wb.id), n);
        assert!(
            alte_anordnung(&v, &wb.id, jetzt()).is_err(),
            "nothing was tidied"
        );
    }

    /// A drawing never lands on a hidden arrow of the tutor (it would take it in next time and
    /// move everything again): the circle widens, and pressing again writes nothing.
    #[test]
    fn a_drawing_does_not_land_on_a_hidden_arrow() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Zwei Skizzen", None, jetzt()).unwrap();
        let pfad = |x: i32| json!({"art": "pfad", "id": Id::new().to_string(), "x": x, "y": 0, "b": 30, "h": 20, "d": "M0,0 L100 100"});
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege("tutor", pfad(0)), lege("tutor", pfad(300))],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let ziel = mindmap(&st, &[], &BTreeMap::new()).aeste[1].kiste;
        let [x, y] = [ziel[0] + 10.0, ziel[1] + 10.0];
        let pfeil = Id::new().to_string();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege(
                "tutor",
                json!({"art": "pfeil", "id": pfeil, "von": [x, y], "nach": [x + 5.0, y]}),
            )],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let m = mindmap(&st, &[], &BTreeMap::new());
        assert_eq!(m.ausgeblendet, std::slice::from_ref(&pfeil));
        assert!(
            !ueberlappt(&m.aeste[1].kiste, &[x, y, 5.0, 1.0]),
            "{:?}",
            m.aeste[1]
        );

        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        let n = zeilen(&v, &wb.id);
        let nochmal = aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert_eq!(nochmal.ausgeblendet, [pfeil]);
        assert!(nochmal.aeste.iter().all(|a| a.verschiebung == [0.0, 0.0]));
        assert_eq!(zeilen(&v, &wb.id), n);
    }

    /// Nothing tidied: no old arrangement.
    #[test]
    fn no_old_arrangement_before_tidying() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Leer", None, jetzt()).unwrap();
        assert!(alte_anordnung(&v, &wb.id, jetzt()).is_err());
    }

    /// A press that moved nothing right after a tidying (a double click, or back on the board
    /// and pressed again) keeps the way back of that tidying; on a board never tidied (or
    /// taken back) it is logged, so „Alte Anordnung“ takes nothing older back.
    #[test]
    fn a_press_that_moved_nothing_keeps_the_way_back() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Zwei", None, jetzt()).unwrap();
        let text = |x: i32| json!({"art": "text", "id": Id::new().to_string(), "x": x, "y": 0, "text": "a"});
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege("tutor", text(0)), lege("tutor", text(300))],
            jetzt(),
        )
        .unwrap();
        let vorher = crate::bretter::lesen(&v, &wb.id).unwrap();
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        let n = protokoll::lesen(&v, Some(&wb.id)).unwrap().len();
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert_eq!(protokoll::lesen(&v, Some(&wb.id)).unwrap().len(), n);
        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
        assert_eq!(crate::bretter::lesen(&v, &wb.id).unwrap(), vorher);

        // On a board never tidied but lying like a mind map already, the press is logged.
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Eine", None, jetzt()).unwrap();
        anhaengen_alle(&v, &wb.id, vec![lege("tutor", text(0))], jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
        assert_eq!(crate::bretter::lesen(&v, &wb.id).unwrap(), st);
    }

    /// When the way back cannot be logged, the board goes back to the tidied places: otherwise a
    /// second „Alte Anordnung“ would move everything once more.
    #[test]
    fn an_old_arrangement_that_cannot_be_logged_moves_nothing() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Zwei", None, jetzt()).unwrap();
        let text = |x: i32| json!({"art": "text", "id": Id::new().to_string(), "x": x, "y": 0, "text": "a"});
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege("tutor", text(0)), lege("tutor", text(300))],
            jetzt(),
        )
        .unwrap();
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        // The session log can be read but not written, like a full disk.
        let log = v.path(protokoll::ORDNER).join("pc-2026-11.jsonl");
        let mut rechte = std::fs::metadata(&log).unwrap().permissions();
        rechte.set_readonly(true);
        std::fs::set_permissions(&log, rechte).unwrap();
        // Root (a container, some CI) writes to a read-only file anyway: nothing to test there.
        if std::fs::OpenOptions::new().append(true).open(&log).is_ok() {
            return;
        }
        assert!(alte_anordnung(&v, &wb.id, jetzt()).is_err());
        let nach = crate::bretter::lesen(&v, &wb.id).unwrap();
        let plaetze = |s: &BrettStand| -> Vec<(Value, Value)> {
            s.elemente
                .iter()
                .map(|l| (l.element["x"].clone(), l.element["y"].clone()))
                .collect()
        };
        assert_eq!(plaetze(&nach), plaetze(&st));
    }

    /// A tile and a note of `n` strokes of handwriting (each its own element) far from it.
    fn handschrift(n: usize) -> (tempfile::TempDir, Vault, String) {
        let (d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Handschrift", None, jetzt()).unwrap();
        let mut ev = vec![lege("tutor", rechnung(&Id::new().to_string()))];
        ev.extend((0..n).map(|i| {
            let p = [[200.0 + (i % 50) as f64, 200.0 + (i / 50) as f64]; 2];
            lege(
                "ich",
                json!({"art": "strich", "id": Id::new().to_string(), "punkte": p}),
            )
        }));
        anhaengen_alle(&v, &wb.id, ev, jetzt()).unwrap();
        (d, v, wb.id)
    }

    /// More strokes than 500 elements (a page of handwriting) tidy up and come back.
    #[test]
    fn much_handwriting_tidies_up_and_comes_back() {
        let (_d, v, brett) = handschrift(600);
        // Every stroke's points as numbers (`200` and `200.0` are the same place).
        let plaetze = || -> Vec<Vec<[f64; 2]>> {
            let st = crate::bretter::lesen(&v, &brett).unwrap();
            st.elemente.iter().map(|l| punkte(&l.element)).collect()
        };
        let vorher = plaetze();
        aufraeumen(&v, &brett, jetzt()).unwrap();
        assert_ne!(plaetze(), vorher);
        alte_anordnung(&v, &brett, jetzt()).unwrap();
        assert_eq!(plaetze(), vorher);
    }

    /// What the way back cannot hold is not tidied at all: the board stays as it lay, nothing
    /// is logged (all or nothing).
    #[test]
    fn tidying_that_cannot_be_taken_back_moves_nothing() {
        let (_d, v, brett) = handschrift(2_500);
        let vorher = crate::bretter::lesen(&v, &brett).unwrap();
        let n = (
            zeilen(&v, &brett),
            protokoll::lesen(&v, Some(&brett)).unwrap().len(),
        );
        let f = aufraeumen(&v, &brett, jetzt()).unwrap_err().to_string();
        assert!(f.contains("Zu viel Handschrift zum Aufräumen"), "{f}");
        assert_eq!(crate::bretter::lesen(&v, &brett).unwrap(), vorher);
        let m = (
            zeilen(&v, &brett),
            protokoll::lesen(&v, Some(&brett)).unwrap().len(),
        );
        assert_eq!(m, n);
    }

    /// A note in the learner's hand at the top left, one at the bottom right.
    fn notiz(x: f64, y: f64) -> Value {
        json!((0..=20)
            .map(|i| [x + i as f64 / 2.0, y + (i as f64 / 3.0).sin()])
            .collect::<Vec<_>>())
    }

    /// A sketch of the tutor keeps its arrows, strokes and labels in its branch (MUSS 1), and
    /// notes far apart are branches of their own, so the map stays small (SOLL 3).
    #[test]
    fn a_sketch_keeps_its_parts_and_far_notes_stay_apart() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Schiefe Ebene", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..8).map(|_| Id::new().to_string()).collect();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", json!({"art": "pfad", "id": ids[0], "x": 10, "y": 10, "b": 30, "h": 20, "d": "M0,100 L100 100 L0 0 Z"})),
                lege("tutor", json!({"art": "pfeil", "id": ids[1], "von": [20, 20], "nach": [20, 28]})),
                lege("tutor", json!({"art": "pfeil", "id": ids[2], "von": [20, 20], "nach": [26, 16]})),
                lege("tutor", json!({"art": "text", "id": ids[3], "x": 21, "y": 26, "text": "$F_g$"})),
                lege("tutor", json!({"art": "text", "id": ids[4], "x": 41, "y": 19, "text": "$\\alpha$"})),
                lege("tutor", json!({"art": "strich", "id": ids[5], "punkte": [[12, 29], [38, 29]]})),
                lege("ich", json!({"art": "strich", "id": ids[6], "punkte": notiz(0.0, 300.0)})),
                lege("ich", json!({"art": "strich", "id": ids[7], "punkte": notiz(300.0, 0.0)})),
            ],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let m = mindmap(&st, &[], &BTreeMap::new());
        let aeste: Vec<(&[String], bool)> = m
            .aeste
            .iter()
            .map(|a| (&a.ids[..], a.handschrift))
            .collect();
        assert_eq!(
            aeste,
            [(&ids[..6], false), (&ids[6..7], true), (&ids[7..8], true)]
        );
        assert!(m.ausgeblendet.is_empty());
        // Small notes stay small: the circle is set by the sketch, not by the 300 units between.
        assert!(m.aeste.iter().all(|a| a.kiste[2] < 40.0), "{:?}", m.aeste);
    }

    /// A first line „Zu zeigen“ stands on top, not as a step (design `lehren/`, Schöne Lösung).
    #[test]
    fn what_is_to_be_shown_stands_on_top() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Blatt 5", None, jetzt()).unwrap();
        let k = Id::new().to_string();
        let mut r = rechnung(&k);
        r["zeilen"].as_array_mut().unwrap().insert(
            0,
            json!({"links": "$\\partial_V S$", "rechts": "$\\partial_T p$", "warum": "Zu zeigen"}),
        );
        anhaengen_alle(&v, &wb.id, vec![lege("tutor", r)], jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let (_, md) = loesung_markdown(&st, &[], &k).unwrap();
        assert!(
            md.starts_with("# Aufgabe 2\n\n**Zu zeigen:** $\\partial_V S = \\partial_T p$\n\n1. Freie Energie:"),
            "{md}"
        );
        assert!(md.contains("2. Ablesen") && !md.contains("3."), "{md}");
    }

    /// Lines of a calculation before 0.6 (`zeile`) with the same `rechnung` are one branch, so
    /// a derivation stays readable; another calculation is a branch of its own.
    #[test]
    fn old_lines_of_one_calculation_stay_together() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Brewster", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..3).map(|_| Id::new().to_string()).collect();
        let z = |id: &str, r: &str, y: i32| json!({"art": "zeile", "id": id, "rechnung": r, "x": 80, "y": y, "formel": "$a = b$"});
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", z(&ids[0], "brewster", 8)),
                lege("tutor", z(&ids[1], "snellius", 100)),
                lege("tutor", z(&ids[2], "brewster", 16)),
            ],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let m = mindmap(&st, &[], &BTreeMap::new());
        let aeste: Vec<&Vec<String>> = m.aeste.iter().map(|a| &a.ids).collect();
        assert_eq!(
            aeste,
            [&vec![ids[0].clone(), ids[2].clone()], &vec![ids[1].clone()]]
        );
        // The box holds both lines.
        assert!(m.aeste[0].kiste[3] > 8.0, "{:?}", m.aeste[0]);
    }

    #[test]
    fn an_empty_board_has_only_its_middle() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Leer", None, jetzt()).unwrap();
        let n = zeilen(&v, &wb.id);
        let m = aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert!(m.aeste.is_empty() && m.ausgeblendet.is_empty());
        assert_eq!(m.mitte, "Leer");
        assert_eq!(zeilen(&v, &wb.id), n);
    }

    #[test]
    fn marks_are_dropped_and_formulas_joined() {
        assert_eq!(
            ohne_marken("a\\htmlClass{t-x}{\\frac{1}{2}}b"),
            "a\\frac{1}{2}b"
        );
        assert_eq!(ohne_marken("\\htmlClass{t-a}{\\htmlClass{t-b}{c}}"), "c");
        assert_eq!(ohne_marken("\\htmlClass{kaputt"), "\\htmlClass{kaputt");
        // Review #401, finding 3: `\{` is a visible brace, not a group.
        assert_eq!(
            ohne_marken("\\htmlClass{t-f}{f=\\left\\{ x\\right.}"),
            "f=\\left\\{ x\\right."
        );
        assert_eq!(
            zeile(&json!({"links": "$a$", "rechts": "$b$", "zeichen": "<"})),
            "$a < b$"
        );
        assert_eq!(
            zeile(&json!({"links": "Energie", "rechts": "$E$"})),
            "Energie = $E$"
        );
    }

    /// Test point 30: „Speichern“ puts the clean solution as Markdown into the folder of the
    /// sheet, next to it, and never over a file that is there.
    #[test]
    fn the_clean_solution_lands_next_to_the_sheet() {
        let (_d, v) = vault();
        let drive = tempfile::tempdir().unwrap();
        let ordner = drive.path().join("T3/Übungen");
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join("Blatt 5.pdf"), b"pdf").unwrap();
        let dv = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, dv).unwrap();
        let blatt = dateien::dateien(&v, dv).unwrap()[0].kennung;

        let wb = whiteboards::anlegen_frei(&v, "Blatt 5", None, jetzt()).unwrap();
        let (k, text) = (Id::new().to_string(), Id::new().to_string());
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", rechnung(&k)),
                lege(
                    "tutor",
                    json!({"art": "text", "id": text, "x": 0, "y": 40, "text": "kein Blatt"}),
                ),
            ],
            jetzt(),
        )
        .unwrap();

        let pfad = loesung_speichern(&v, &wb.id, &k, Some(blatt)).unwrap();
        assert_eq!(pfad, "T3/Übungen/Aufgabe 2 Lösung.md");
        assert_eq!(
            std::fs::read_to_string(drive.path().join(&pfad)).unwrap(),
            "# Aufgabe 2\n\n\
             1. Freie Energie: $dF = -S\\,dT-p\\,dV$\n\
             2. Ablesen: $S = -\\partial_T F$\n\n\
             **Ergebnis:** $\\partial_V S = \\partial_T p$\n"
        );
        // Saving again keeps the first file and takes the next name.
        assert_eq!(
            loesung_speichern(&v, &wb.id, &k, Some(blatt)).unwrap(),
            "T3/Übungen/Aufgabe 2 Lösung 2.md"
        );
        assert!(loesung_speichern(&v, &wb.id, &text, Some(blatt)).is_err());
        assert!(loesung_speichern(&v, &wb.id, &k, Some(Id::new())).is_err());

        // K5c: the same solution as a PDF in the same folder, a file of the Datei-Vault.
        let pfad = loesung_pdf_speichern(&v, &wb.id, &k, Some(blatt)).unwrap();
        assert_eq!(pfad, "T3/Übungen/Aufgabe 2 Lösung.pdf");
        let doc = lopdf::Document::load(drive.path().join(&pfad)).unwrap();
        assert!(doc.extract_text(&[1]).unwrap().contains("Freie Energie"));
        assert!(dateien::dateien(&v, dv)
            .unwrap()
            .iter()
            .any(|f| f.pfad == pfad));
        assert_eq!(
            loesung_pdf_speichern(&v, &wb.id, &k, Some(blatt)).unwrap(),
            "T3/Übungen/Aufgabe 2 Lösung 2.pdf"
        );
        assert!(loesung_pdf_speichern(&v, &wb.id, &text, Some(blatt)).is_err());
    }

    /// K5f (Nachtest Z2, 30): an exercise knows its sheet; nothing has to be open beside it.
    #[test]
    fn an_exercise_saves_next_to_its_own_sheet() {
        let (_d, v) = vault();
        let drive = tempfile::tempdir().unwrap();
        let ordner = drive.path().join("T3/Übungen");
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join("Blatt 5.pdf"), b"pdf").unwrap();
        std::fs::write(drive.path().join("Skriptum.pdf"), b"pdf").unwrap();
        let dv = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, dv).unwrap();
        let kennung = |pfad: &str| {
            dateien::dateien(&v, dv)
                .unwrap()
                .into_iter()
                .find(|f| f.pfad == pfad)
                .unwrap()
                .kennung
        };
        let (blatt, skript) = (kennung("T3/Übungen/Blatt 5.pdf"), kennung("Skriptum.pdf"));

        let wb = whiteboards::anlegen_frei(&v, "Blatt 5", None, jetzt()).unwrap();
        let k = Id::new().to_string();
        anhaengen_alle(&v, &wb.id, vec![lege("tutor", rechnung(&k))], jetzt()).unwrap();
        // A free board without a sheet beside it has none.
        assert!(loesung_speichern(&v, &wb.id, &k, None).is_err());
        let plan = json!({"art": "wb_plan", "brett": wb.id, "plan": Id::new().to_string(),
                          "ablauf": "uebung", "schritte": [{"titel": "Aufgabe 2"}],
                          "quellen": [{"datei": blatt.to_string()}]});
        protokoll::schreibe(&v, plan.as_object().unwrap().clone(), jetzt()).unwrap();
        assert_eq!(
            loesung_speichern(&v, &wb.id, &k, None).unwrap(),
            "T3/Übungen/Aufgabe 2 Lösung.md"
        );
        // The script opened for the theory beside it does not move the solution there.
        assert_eq!(
            loesung_pdf_speichern(&v, &wb.id, &k, Some(skript)).unwrap(),
            "T3/Übungen/Aufgabe 2 Lösung.pdf"
        );
    }

    /// K5f: „Ergebnis“ only before a result: a last line with a reason of its own is a step.
    #[test]
    fn only_a_result_is_called_result() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Beweis", None, jetzt()).unwrap();
        let k = Id::new().to_string();
        let mut r = rechnung(&k);
        r["zeilen"][2]["warum"] = json!("Maxwell-Relation");
        let e = Id::new().to_string();
        let mut mit = rechnung(&e);
        mit["zeilen"][2]["warum"] = json!("Endergebnis");
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege("tutor", r), lege("tutor", mit)],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let (_, md) = loesung_markdown(&st, &[], &k).unwrap();
        assert!(!md.contains("Ergebnis"), "{md}");
        assert!(
            md.ends_with("3. Maxwell-Relation: $\\partial_V S = \\partial_T p$\n"),
            "{md}"
        );
        let (_, md) = loesung_markdown(&st, &[], &e).unwrap();
        assert!(
            md.ends_with("\n\n**Ergebnis:** $\\partial_V S = \\partial_T p$\n"),
            "{md}"
        );
    }

    /// Nachbesserung K5f (Code vor KI): the log names the result; the reason's words only
    /// decide without it.
    #[test]
    fn the_log_names_the_result() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Übung", None, jetzt()).unwrap();
        let (k, e) = (Id::new().to_string(), Id::new().to_string());
        let mut r = rechnung(&k);
        r["zeilen"][2]["warum"] = json!("Einsetzen");
        let mut z = rechnung(&e);
        z["zeilen"][2]["warum"] = json!("Zwischenergebnis");
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege("tutor", r), lege("tutor", z)],
            jetzt(),
        )
        .unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let verlauf = vec![ev(json!({"art": "wb_block", "brett": wb.id, "schritte": [
            {"kachel": k, "zeile": 2, "teil": "ergebnis", "satz": "Das ist es."},
            {"kachel": e, "zeile": 1, "teil": "schluss", "satz": "Fertig."}]}))];
        let (_, md) = loesung_markdown(&st, &verlauf, &k).unwrap();
        assert!(
            md.ends_with("\n\n**Ergebnis:** $\\partial_V S = \\partial_T p$\n"),
            "{md}"
        );
        let (_, md) = loesung_markdown(&st, &verlauf, &e).unwrap();
        assert!(
            !md.contains("**Ergebnis:**") && md.contains("3. Zwischenergebnis:"),
            "{md}"
        );
    }

    /// The camera of „Ganzes Brett“ on a view of 1280 × 800 px (`geometrie.ts::rahme`, margin
    /// 32, at most 130 %): the middle and every branch in view.
    fn ganzes_brett(m: &Mindmap) -> f64 {
        let k = umfasst(
            &m.aeste
                .iter()
                .map(|a| a.kiste)
                .chain([m.kiste])
                .collect::<Vec<_>>(),
        )
        .unwrap();
        ((1280.0 - 64.0) / (k[2] * 10.0))
            .min((800.0 - 64.0) / (k[3] * 10.0))
            .min(1.3)
    }

    /// A board of `n` tiles as a lesson leaves it, with the sizes the app shows: notes, formulas,
    /// calculations and now and then a cut from the script.
    fn lektion(n: usize) -> (Mindmap, BrettStand) {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Maxwell-Relationen", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..n).map(|_| Id::new().to_string()).collect();
        let groesse = |i: usize| [[30, 6], [24, 5], [44, 18], [36, 8], [48, 30]][i % 5];
        let ev = ids
            .iter()
            .enumerate()
            .map(|(i, id)| {
                lege(
                    "tutor",
                    json!({"art": "text", "id": id, "x": (i % 4) * 60, "y": (i / 4) * 40, "text": "a"}),
                )
            })
            .collect();
        anhaengen_alle(&v, &wb.id, ev, jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        let gezeigt = ids
            .iter()
            .enumerate()
            .map(|(i, id)| {
                let [b, h] = groesse(i);
                (
                    id.clone(),
                    [((i % 4) * 60) as i32, ((i / 4) * 40) as i32, b, h],
                )
            })
            .collect();
        (mindmap(&st, &[], &gezeigt), st)
    }

    /// Z2a-S (Nachtest 20. 11.): after a lesson of 53 tiles the map was a star of 57 rays over
    /// 15 000 × 14 000 px, „Ganzes Brett“ gave 10 %; a board of 11 tiles 16 %. Now the branches
    /// lie in rows round the middle, about as wide as the screen, with nothing overlapping.
    #[test]
    fn a_big_lesson_tidies_up_into_a_map_one_can_read() {
        let (klein, _) = lektion(11);
        assert!(ganzes_brett(&klein) >= 0.65, "{}", ganzes_brett(&klein));
        let (gross, _) = lektion(53);
        assert!(ganzes_brett(&gross) >= 0.3, "{}", ganzes_brett(&gross));
        for m in [&klein, &gross] {
            for (i, a) in m.aeste.iter().enumerate() {
                assert!(!nahe(&a.kiste, &m.kiste, LUFT - 1.0), "{i}");
                for b in &m.aeste[i + 1..] {
                    assert!(!nahe(&a.kiste, &b.kiste, LUFT - 1.0));
                }
            }
        }
    }

    /// Pen input has a point every few pixels, so between two corners of a zigzag almost every
    /// turn is straight (Nachtest 20. 11.: 2 of 14 strokes hidden, three zigzags as branches).
    /// Handwriting and a circle stay notes.
    #[test]
    fn scribble_as_the_pen_draws_it_is_hidden() {
        let dicht = |ecken: &[[f64; 2]]| -> Vec<[f64; 2]> {
            let mut p: Vec<[f64; 2]> = ecken
                .windows(2)
                .flat_map(|w| {
                    (0..8).map(move |i| {
                        let t = i as f64 / 8.0;
                        [
                            w[0][0] + t * (w[1][0] - w[0][0]),
                            w[0][1] + t * (w[1][1] - w[0][1]) + 0.05 * (i % 2) as f64,
                        ]
                    })
                })
                .collect();
            p.push(*ecken.last().unwrap());
            p
        };
        let zickzack: Vec<[f64; 2]> = (0..17)
            .map(|i| [i as f64, if i % 2 == 0 { 0.0 } else { 2.0 }])
            .collect();
        assert!(ist_gekritzel(&dicht(&zickzack)));
        // Angular handwriting in one go, 2 units high: "ww" and "www" have sharp corners too.
        let w = |n: usize| -> Vec<[f64; 2]> {
            (0..=4 * n)
                .map(|i| [0.3 * i as f64, if i % 2 == 0 { 2.0 } else { 0.0 }])
                .collect()
        };
        assert!(!ist_gekritzel(&dicht(&w(2))));
        assert!(!ist_gekritzel(&dicht(&w(3))));
        let kreis: Vec<[f64; 2]> = (0..=80)
            .map(|i| {
                let w = std::f64::consts::TAU * i as f64 / 80.0;
                [3.0 * w.cos(), 3.0 * w.sin()]
            })
            .collect();
        assert!(!ist_gekritzel(&kreis));
        let schrift: Vec<[f64; 2]> = (0..=120)
            .map(|i| {
                let t = i as f64 / 8.0;
                [t, 0.8 * (t * 2.1).sin() + 0.3 * (t * 5.3).cos()]
            })
            .collect();
        assert!(!ist_gekritzel(&schrift));
    }

    /// Test point 9 (K5d): handwriting is recognized and laid as clean `formel` or `text` tiles;
    /// the original strokes stay on the board (never deleted), are hidden in the mind map, and
    /// tidying again neither re-recognizes nor duplicates them.
    #[test]
    fn handwriting_is_typeset_without_deleting_strokes() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Gaußsches Gesetz", None, jetzt()).unwrap();
        let ids: Vec<String> = (0..5).map(|_| Id::new().to_string()).collect();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", rechnung(&ids[0])),
                // Note 1: two strokes near each other
                lege(
                    "ich",
                    json!({"art": "strich", "id": ids[1], "punkte": notiz(120.0, 20.0)}),
                ),
                lege(
                    "ich",
                    json!({"art": "strich", "id": ids[2], "punkte": notiz(120.0, 22.0)}),
                ),
                // Note 2: far away
                lege(
                    "ich",
                    json!({"art": "strich", "id": ids[3], "punkte": notiz(240.0, 120.0)}),
                ),
                // Scribble: must never be offered for recognition
                lege(
                    "ich",
                    json!({"art": "strich", "id": ids[4], "punkte": zickzack()}),
                ),
            ],
            jetzt(),
        )
        .unwrap();

        let (titel, notizen) = handschrift_notizen(&v, &wb.id).unwrap();
        assert_eq!(titel, "Gaußsches Gesetz");
        assert_eq!(notizen.len(), 2);
        assert_eq!(notizen[0].ids, [ids[1].clone(), ids[2].clone()]);
        assert_eq!(notizen[1].ids, [ids[3].clone()]);
        assert!(notizen.iter().all(|n| !n.png.is_empty()));

        let erkannt = vec![
            ErkannteNotiz {
                striche: notizen[0].ids.clone(),
                art: GesetzteArt::Formel,
                inhalt: "\\nabla \\cdot \\vec{E} = \\frac{\\rho}{\\varepsilon_0}".into(),
            },
            ErkannteNotiz {
                striche: notizen[1].ids.clone(),
                art: GesetzteArt::Text,
                inhalt: "Kugelsymmetrie".into(),
            },
        ];
        let m = aufraeumen_mit_handschrift(&v, &wb.id, &erkannt, &[], jetzt()).unwrap();
        let st = crate::bretter::lesen(&v, &wb.id).unwrap();
        // Original 5 elements + 2 newly typeset tiles; nothing deleted!
        assert_eq!(st.elemente.len(), 7);
        for id in &ids {
            assert!(
                st.elemente.iter().any(|l| l.element["id"] == *id),
                "stroke {id} must remain on the board"
            );
        }
        let formel = st
            .elemente
            .iter()
            .find(|l| art(&l.element) == "formel")
            .expect("typeset formula");
        assert_eq!(formel.wer, Wer::Ich);
        assert_eq!(
            formel.element["formel"],
            "$\\nabla \\cdot \\vec{E} = \\frac{\\rho}{\\varepsilon_0}$"
        );
        let text = st
            .elemente
            .iter()
            .find(|l| art(&l.element) == "text")
            .expect("typeset text");
        assert_eq!(text.wer, Wer::Ich);
        assert_eq!(text.element["text"], "Kugelsymmetrie");
        // Both newly laid tiles were moved into the mind-map rows (away from their strokes).
        let notiz1_ecke = umfasst(&[
            rahmen(
                &st.elemente
                    .iter()
                    .find(|l| l.element["id"] == ids[1])
                    .unwrap()
                    .element,
            ),
            rahmen(
                &st.elemente
                    .iter()
                    .find(|l| l.element["id"] == ids[2])
                    .unwrap()
                    .element,
            ),
        ])
        .unwrap();
        let notiz2_ecke = rahmen(
            &st.elemente
                .iter()
                .find(|l| l.element["id"] == ids[3])
                .unwrap()
                .element,
        );
        assert_ne!(
            (formel.element["x"].clone(), formel.element["y"].clone()),
            (zahl(notiz1_ecke[0]), zahl(notiz1_ecke[1]))
        );

        // Mind map hides the typeset strokes and the scribble, shows the 3 clean branches,
        // and every branch is already in place (verschiebung == [0, 0]).
        assert_eq!(m.aeste.len(), 3);
        assert!(m.aeste.iter().all(|a| !a.handschrift));
        assert!(m.aeste.iter().all(|a| a.verschiebung == [0.0, 0.0]));
        for id in [&ids[1], &ids[2], &ids[3], &ids[4]] {
            assert!(m.ausgeblendet.contains(id), "{id} should be hidden in map");
        }
        // No unrecognized handwriting left!
        assert!(handschrift_notizen(&v, &wb.id).unwrap().1.is_empty());

        // Tidying again writes nothing and creates no duplicate tiles.
        let n = zeilen(&v, &wb.id);
        let nochmal = aufraeumen_mit_handschrift(&v, &wb.id, &erkannt, &[], jetzt()).unwrap();
        assert_eq!(zeilen(&v, &wb.id), n);
        assert_eq!(nochmal.aeste.len(), 3);

        // „Alte Anordnung“ keeps strokes and moves the typeset tiles back to the top-left corner
        // of their strokes; tidying again still knows they are set.
        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
        let st_alt = crate::bretter::lesen(&v, &wb.id).unwrap();
        assert_eq!(st_alt.elemente.len(), 7);
        let formel_alt = st_alt
            .elemente
            .iter()
            .find(|l| art(&l.element) == "formel")
            .unwrap();
        assert_eq!(formel_alt.element["x"], zahl(notiz1_ecke[0]));
        assert_eq!(formel_alt.element["y"], zahl(notiz1_ecke[1]));
        let text_alt = st_alt
            .elemente
            .iter()
            .find(|l| art(&l.element) == "text")
            .unwrap();
        assert_eq!(text_alt.element["x"], zahl(notiz2_ecke[0]));
        assert_eq!(text_alt.element["y"], zahl(notiz2_ecke[1]));
        assert!(handschrift_notizen(&v, &wb.id).unwrap().1.is_empty());

        // If the learner erases the typeset formula tile, its strokes become unrecognized again.
        let formel_id = formel.element["id"].as_str().unwrap().to_string();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![ev(
                json!({"art": "brett_weg", "id": formel_id, "wer": "ich"}),
            )],
            jetzt(),
        )
        .unwrap();
        let wieder = handschrift_notizen(&v, &wb.id).unwrap().1;
        assert_eq!(wieder.len(), 1);
        assert_eq!(wieder[0].ids, [ids[1].clone(), ids[2].clone()]);
    }

    /// A board with only one handwriting note (no branch moves at all, `aeste` empty) still lays
    /// the typeset tile and logs `wb_aufgeraeumt` with `gesetzt`.
    #[test]
    fn single_handwriting_note_is_typeset_even_when_nothing_moves() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Notiz", None, jetzt()).unwrap();
        let s = Id::new().to_string();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege(
                "ich",
                json!({"art": "strich", "id": s, "punkte": notiz(40.0, 40.0)}),
            )],
            jetzt(),
        )
        .unwrap();
        let erkannt = vec![ErkannteNotiz {
            striche: vec![s.clone()],
            art: GesetzteArt::Formel,
            inhalt: "$F = m a$".into(),
        }];
        let m = aufraeumen_mit_handschrift(&v, &wb.id, &erkannt, &[], jetzt()).unwrap();
        assert_eq!(m.aeste.len(), 1);
        assert!(!m.aeste[0].handschrift);
        assert_eq!(m.ausgeblendet, [s]);
        assert!(handschrift_notizen(&v, &wb.id).unwrap().1.is_empty());
    }

    /// Strokes attempted and left unrecognized (e.g. a hand-drawn sketch) are logged under
    /// `ungelesen` and skipped on later „Aufräumen“ presses until a new stroke joins the branch.
    #[test]
    fn unrecognized_handwriting_is_not_offered_again_until_new_stroke() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Skizze", None, jetzt()).unwrap();
        let s1 = Id::new().to_string();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege(
                "ich",
                json!({"art": "strich", "id": s1, "punkte": notiz(40.0, 40.0)}),
            )],
            jetzt(),
        )
        .unwrap();
        let (_, notizen) = handschrift_notizen(&v, &wb.id).unwrap();
        assert_eq!(notizen.len(), 1);
        aufraeumen_mit_handschrift(&v, &wb.id, &[], &notizen[0].ids, jetzt()).unwrap();
        // Second press (and even after „Alte Anordnung“): 0 notes to send to the model.
        assert!(handschrift_notizen(&v, &wb.id).unwrap().1.is_empty());
        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
        assert!(handschrift_notizen(&v, &wb.id).unwrap().1.is_empty());
        // Adding a new stroke right next to it makes the branch eligible again.
        let s2 = Id::new().to_string();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![lege(
                "ich",
                json!({"art": "strich", "id": s2, "punkte": notiz(41.0, 41.0)}),
            )],
            jetzt(),
        )
        .unwrap();
        let (_, wieder) = handschrift_notizen(&v, &wb.id).unwrap();
        assert_eq!(wieder.len(), 1);
        assert_eq!(wieder[0].ids, [s1, s2]);
    }

    /// Tidying once (e.g. offline), then pressing again where nothing moves and only `ungelesen`
    /// is recorded must not overwrite the way back for „Alte Anordnung“.
    #[test]
    fn ungelesen_alone_keeps_the_way_back() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Skizze", None, jetzt()).unwrap();
        let t = Id::new().to_string();
        let s = Id::new().to_string();
        anhaengen_alle(
            &v,
            &wb.id,
            vec![
                lege("tutor", rechnung(&t)),
                lege(
                    "ich",
                    json!({"art": "strich", "id": s, "punkte": notiz(200.0, 120.0)}),
                ),
            ],
            jetzt(),
        )
        .unwrap();
        let vorher = crate::bretter::lesen(&v, &wb.id).unwrap();
        // First tidying without recognition (e.g. offline) moves the stroke.
        aufraeumen(&v, &wb.id, jetzt()).unwrap();
        assert_ne!(crate::bretter::lesen(&v, &wb.id).unwrap(), vorher);
        // Second tidying: nothing moves, stroke comes back as `ungelesen`.
        aufraeumen_mit_handschrift(&v, &wb.id, &[], std::slice::from_ref(&s), jetzt()).unwrap();
        assert!(handschrift_notizen(&v, &wb.id).unwrap().1.is_empty());
        // „Alte Anordnung“ still restores the original board from before the first tidying.
        alte_anordnung(&v, &wb.id, jetzt()).unwrap();
        let nach = crate::bretter::lesen(&v, &wb.id).unwrap();
        for (p, q) in punkte(&element(&vorher, &s))
            .iter()
            .zip(&punkte(&element(&nach, &s)))
        {
            assert!((q[0] - p[0]).abs() < 0.02 && (q[1] - p[1]).abs() < 0.02);
        }
    }

    /// Test point 8: at most five cards at the close of a lesson, active without a confirmation.
    #[test]
    fn at_most_five_cards_close_a_lesson() {
        let (_d, v) = vault();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Linsen", fach.id()).unwrap();
        let neu = |i: usize| karten::NeueKarte {
            art: "formel".into(),
            thema: thema.id().unwrap().to_string(),
            frage: format!("Formel {i}"),
            loesung: Some("$x = 1$".into()),
            ..karten::NeueKarte::default()
        };
        let wb = whiteboards::anlegen_frei(&v, "Linsen", None, jetzt()).unwrap();
        let e = karte_am_schluss(&v, &wb.id, &neu(0))
            .unwrap_err()
            .to_string();
        assert!(e.contains("nur nach einer Lektion"), "{e}");

        let plan = |ablauf: &str| {
            let p = Id::new().to_string();
            let z = json!({"art": "wb_plan", "brett": wb.id, "plan": p, "ablauf": ablauf,
                           "schritte": [{"titel": "Linsen"}]});
            protokoll::schreibe(&v, z.as_object().unwrap().clone(), jetzt()).unwrap();
            p
        };
        let p = plan("lektion");
        for i in 0..MAX_KARTEN_JE_LEKTION {
            karte_am_schluss(&v, &wb.id, &neu(i)).unwrap();
        }
        let e = karte_am_schluss(&v, &wb.id, &neu(5))
            .unwrap_err()
            .to_string();
        assert!(e.contains("schon 5"), "{e}");
        let (dateien, _) = objekte::list(&v, Typ::Karte).unwrap();
        assert_eq!(dateien.len(), 5);
        assert!(dateien
            .iter()
            .all(|o| o.doc.get_str("plan") == Some(p.as_str())));
        let heute = jetzt().date_naive();
        assert_eq!(karten::faellige_karten(&v, heute).unwrap().len(), 5);

        // The next lesson has its five again; an exercise has none at its close.
        plan("lektion");
        karte_am_schluss(&v, &wb.id, &neu(6)).unwrap();
        plan("uebung");
        assert!(karte_am_schluss(&v, &wb.id, &neu(7)).is_err());
    }

    #[test]
    fn alte_anordnung_rejects_wb_aufgeraeumt_missing_aeste_key() {
        let (_d, v) = vault();
        let wb = whiteboards::anlegen_frei(&v, "Optik", None, jetzt()).unwrap();
        let mut e = json!({"art": "wb_aufgeraeumt", "brett": wb.id})
            .as_object()
            .unwrap()
            .clone();
        e.insert("t".into(), "2026-11-28T10:00:00+01:00".into());
        crate::log::append(&v.path(protokoll::ORDNER), "pc", e).unwrap();

        let err = alte_anordnung(&v, &wb.id, jetzt()).unwrap_err().to_string();
        assert!(err.contains("unvollständig"), "{err}");
    }
}
