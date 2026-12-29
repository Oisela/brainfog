//! The tiles of 0.6 (F1): the parts of `rechnung`, `graph`, `tabelle`, `dreid` and `strich` and
//! their rules. The app draws them; the core only lets through what is well formed, so nothing
//! from a model reaches the surface unchecked. See `docs/format/bretter.md`, „Kacheln (0.6)“.
//! Since 0.8.9 also the tiles for own overviews: a note, a PDF or another board as a tile, and a
//! new card as a Markdown file beside the whiteboard („Kacheln für eigene Übersichten“).

use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::block::{self, FormelHerkunft, FormelMarke};
use super::{
    eine_formel, formel_befehle, koord, laenge, Farbe, Form, MAX_FORMEL, MAX_KASTEN_TITEL,
    MAX_WARUM,
};
use crate::error::Result as KernResult;
use crate::{dateien, steuerung, Id, Vault};

/// Lines of a `rechnung` and rows of a `tabelle`.
pub const MAX_ZEILEN: usize = 50;
/// Rows of one `formel` (FG1): formulas explained together, not a whole sheet.
pub const MAX_FORMELZEILEN: usize = 8;
pub const MAX_SPALTEN: usize = 8;
pub const MAX_ZELLE: usize = 60;
pub const MAX_FUNKTIONEN: usize = 5;
pub const MAX_REGLER: usize = 3;
pub const MAX_AUSDRUCK: usize = 200;
pub const MAX_NAME: usize = 40;
pub const MAX_KOERPER: usize = 20;
pub const MAX_PFEILE: usize = 200;
/// Points of one `strich`; with two numbers each they stay far below the 64 KB of a line.
pub const MAX_PUNKTE: usize = 2_000;
/// Model coordinates of a `dreid` and the values of axes and sliders lie in `-MAX_WERT..=MAX_WERT`.
pub const MAX_WERT: f64 = 1e9;
/// An element ID named by `einsetzen` (IDs are short; the bound only keeps junk out).
const MAX_EINSETZEN: usize = 80;
/// What may stand between the two sides of a line; without `zeichen` it is `=`.
pub const ZEICHEN: &[&str] = &[
    "=",
    "\\approx",
    "\\neq",
    "\\equiv",
    "\\sim",
    "\\propto",
    "<",
    ">",
    "\\le",
    "\\ge",
    "\\ll",
    "\\gg",
    "\\Rightarrow",
    "\\Leftrightarrow",
];

/// One row of a `formel` with `zeilen` (FG1): formulas the tutor explains together stand in one
/// tile, each with its own label, origin and mark; pointers aim at a row by `zeile`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettFormelzeile.ts"))]
pub struct BrettFormelzeile {
    pub formel: String,
    /// A few words beside the formula: what it says.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub herkunft: Option<FormelHerkunft>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub marke: Option<FormelMarke>,
}

/// Checks the rows of a `formel` (FG1) like single formulas.
pub(super) fn pruefe_formelzeilen(zeilen: &[BrettFormelzeile]) -> Result<(), String> {
    anzahl("zeilen", zeilen.len(), 2, MAX_FORMELZEILEN)?;
    for (i, z) in zeilen.iter().enumerate() {
        let feld = format!("zeilen[{i}].formel");
        laenge(&feld, &z.formel, 1, MAX_FORMEL)?;
        eine_formel(&z.formel).map_err(|_| format!("`{feld}` ist genau eine Formel in `$…$`."))?;
        formel_befehle(&feld, &z.formel, false)?;
        text_opt(&format!("zeilen[{i}].text"), &z.text, MAX_WARUM)?;
        if let Some(h) = &z.herkunft {
            block::pruefe_herkunft(&format!("zeilen[{i}].herkunft"), h)?;
        }
    }
    Ok(())
}

/// One line of a `rechnung`: `links zeichen rechts`, aligned at the sign.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettRechenzeile.ts"))]
pub struct BrettRechenzeile {
    pub links: String,
    pub rechts: String,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub zeichen: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub warum: Option<String>,
    /// Where this formula comes from: a script place or `"hergeleitet"` (0.8, G1).
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub herkunft: Option<FormelHerkunft>,
    /// How the learner should handle this formula (0.8, G1).
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub marke: Option<FormelMarke>,
    /// An in-between step: shown only with the detail "ausführlich"; with "kurz" the next line
    /// comes straight from the one before (Testfeld `lvl: 2`).
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ausfuehrlich: Option<bool>,
    /// The ID of a side formula on the board (a `formel` or `rechnung` tile) that this line puts
    /// in: the app's pointer shows it, takes it and drags it onto the place it replaces (0.8.34, E2).
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub einsetzen: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettFunktion.ts"))]
pub struct BrettFunktion {
    /// Plain arithmetic in the graph's variable and its sliders, never run as code.
    pub ausdruck: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub name: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<Farbe>,
}

/// An axis with a fixed scale.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettAchse.ts"))]
pub struct BrettAchse {
    pub von: f64,
    pub bis: f64,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub name: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub einheit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettRegler.ts"))]
pub struct BrettRegler {
    /// The name the expressions use.
    pub name: String,
    pub von: f64,
    pub bis: f64,
    pub wert: f64,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub schritt: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettSpalte.ts"))]
pub struct BrettSpalte {
    pub name: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub einheit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(untagged)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettZelle.ts"))]
pub enum BrettZelle {
    Zahl(f64),
    Text(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum KoerperForm {
    Kugel,
    Quader,
    Zylinder,
}

/// A body of a `dreid`: `mass` is its extent along x, y and z around `ort`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettKoerper.ts"))]
pub struct BrettKoerper {
    #[cfg_attr(feature = "ts", ts(inline))]
    pub form: KoerperForm,
    pub ort: [f64; 3],
    pub mass: [f64; 3],
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<Farbe>,
}

/// A vector arrow of a `dreid`, in model coordinates.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettVektor.ts"))]
pub struct BrettVektor {
    pub von: [f64; 3],
    pub nach: [f64; 3],
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<Farbe>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<String>,
}

/// A vector field: three expressions in `x`, `y`, `z` and the sliders, drawn as arrows on a grid.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BrettFeld.ts"))]
pub struct BrettFeld {
    pub x: String,
    pub y: String,
    pub z: String,
    /// Grid points per axis, 2 to 9.
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gitter: Option<u8>,
}

fn wert(feld: &str, v: f64) -> Result<(), String> {
    if v.is_finite() && v.abs() <= MAX_WERT {
        Ok(())
    } else {
        Err(format!("`{feld}` ist {v}, erlaubt ist eine Zahl bis ±1e9."))
    }
}

fn anzahl(feld: &str, n: usize, min: usize, max: usize) -> Result<(), String> {
    if (min..=max).contains(&n) {
        Ok(())
    } else {
        Err(format!(
            "`{feld}` hat {n} Einträge, erlaubt sind {min} bis {max}."
        ))
    }
}

/// Text with formulas in `$…$` like every text on the board: one line, no reaching commands.
fn text(feld: &str, s: &str, max: usize) -> Result<(), String> {
    laenge(feld, s, 1, max)?;
    if s.contains(['\n', '\r']) {
        return Err(format!("`{feld}` ist eine Zeile."));
    }
    formel_befehle(feld, s, false)
}

fn text_opt(feld: &str, s: &Option<String>, max: usize) -> Result<(), String> {
    s.as_deref().map_or(Ok(()), |s| text(feld, s, max))
}

/// A name expressions can use: a letter, then letters, digits and `_`, at most 16 characters.
pub(super) fn bezeichner(s: &str) -> bool {
    s.len() <= 16
        && s.starts_with(|c: char| c.is_ascii_alphabetic())
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Only letters, digits and `_ + - * / ^ ( ) . ,` and spaces: an expression can never carry
/// markup or code. Whether it computes decides the app's parser, which never evaluates text.
fn ausdruck(feld: &str, s: &str) -> Result<(), String> {
    laenge(feld, s, 1, MAX_AUSDRUCK)?;
    match s
        .chars()
        .find(|c| !(c.is_ascii_alphanumeric() || "_+-*/^()., ".contains(*c)))
    {
        Some(c) => Err(format!(
            "`{feld}` ist ein Rechenausdruck aus Buchstaben, Ziffern und `_ + - * / ^ ( ) . ,`, nicht „{c}“."
        )),
        None => Ok(()),
    }
}

fn spanne(feld: &str, von: f64, bis: f64) -> Result<(), String> {
    wert(&format!("{feld}.von"), von)?;
    wert(&format!("{feld}.bis"), bis)?;
    if von < bis {
        Ok(())
    } else {
        Err(format!("`{feld}.von` liegt unter `{feld}.bis`."))
    }
}

fn regler(liste: &Option<Vec<BrettRegler>>) -> Result<(), String> {
    let liste = liste.as_deref().unwrap_or_default();
    anzahl("regler", liste.len(), 0, MAX_REGLER)?;
    for (i, r) in liste.iter().enumerate() {
        let feld = format!("regler[{i}]");
        if !bezeichner(&r.name) {
            return Err(format!(
                "`{feld}.name` beginnt mit einem Buchstaben und hat nur Buchstaben, Ziffern und `_`, höchstens 16 Zeichen."
            ));
        }
        if liste[..i].iter().any(|a| a.name == r.name) {
            return Err(format!("Den Regler `{}` gibt es zweimal.", r.name));
        }
        spanne(&feld, r.von, r.bis)?;
        if !(r.von..=r.bis).contains(&r.wert) {
            return Err(format!("`{feld}.wert` liegt zwischen `von` und `bis`."));
        }
        if r.schritt.is_some_and(|s| !(s > 0.0 && s <= r.bis - r.von)) {
            return Err(format!(
                "`{feld}.schritt` ist größer als 0 und höchstens `bis` − `von`."
            ));
        }
    }
    Ok(())
}

fn punkt3(feld: &str, p: &[f64; 3]) -> Result<(), String> {
    p.iter().try_for_each(|v| wert(feld, *v))
}

/// The rules of the tiles of 0.6; every other form passes (its rules are in `pruefe_element`).
pub(super) fn pruefe(form: &Form) -> Result<(), String> {
    match form {
        Form::Rechnung {
            x,
            y,
            zeilen,
            titel,
            b,
        } => {
            koord("x", *x)?;
            koord("y", *y)?;
            if let Some(b) = b {
                super::mass("b", *b)?;
            }
            text_opt("titel", titel, MAX_KASTEN_TITEL)?;
            anzahl("zeilen", zeilen.len(), 1, MAX_ZEILEN)?;
            for (i, z) in zeilen.iter().enumerate() {
                for (seite, f) in [("links", &z.links), ("rechts", &z.rechts)] {
                    let feld = format!("zeilen[{i}].{seite}");
                    laenge(&feld, f, 1, MAX_FORMEL)?;
                    eine_formel(f)
                        .map_err(|_| format!("`{feld}` ist genau eine Formel in `$…$`."))?;
                    // Term marks stay: the tutor points at a term by its mark.
                    formel_befehle(&feld, f, true)?;
                }
                if z.zeichen.as_deref().is_some_and(|s| !ZEICHEN.contains(&s)) {
                    return Err(format!(
                        "`zeilen[{i}].zeichen` ist eines von: {}.",
                        ZEICHEN.join(" ")
                    ));
                }
                text_opt(&format!("zeilen[{i}].warum"), &z.warum, MAX_WARUM)?;
                if let Some(e) = &z.einsetzen {
                    laenge(&format!("zeilen[{i}].einsetzen"), e, 1, MAX_EINSETZEN)?;
                }
                if let Some(h) = &z.herkunft {
                    block::pruefe_herkunft(&format!("zeilen[{i}].herkunft"), h)?;
                }
            }
        }
        Form::Graph {
            funktionen,
            x_achse,
            y_achse,
            titel,
            variable,
            regler: r,
            ..
        } => {
            text_opt("titel", titel, MAX_KASTEN_TITEL)?;
            if variable.as_deref().is_some_and(|v| !bezeichner(v)) {
                return Err("`variable` beginnt mit einem Buchstaben und hat nur Buchstaben, Ziffern und `_`, höchstens 16 Zeichen.".into());
            }
            anzahl("funktionen", funktionen.len(), 1, MAX_FUNKTIONEN)?;
            for (i, f) in funktionen.iter().enumerate() {
                ausdruck(&format!("funktionen[{i}].ausdruck"), &f.ausdruck)?;
                text_opt(&format!("funktionen[{i}].name"), &f.name, MAX_NAME)?;
            }
            for (feld, a) in [("x_achse", x_achse), ("y_achse", y_achse)] {
                spanne(feld, a.von, a.bis)?;
                text_opt(&format!("{feld}.name"), &a.name, MAX_NAME)?;
                text_opt(&format!("{feld}.einheit"), &a.einheit, MAX_NAME)?;
            }
            regler(r)?;
        }
        Form::Tabelle {
            spalten,
            zeilen,
            titel,
            graph,
            ..
        } => {
            text_opt("titel", titel, MAX_KASTEN_TITEL)?;
            anzahl("spalten", spalten.len(), 1, MAX_SPALTEN)?;
            for (i, s) in spalten.iter().enumerate() {
                text(&format!("spalten[{i}].name"), &s.name, MAX_NAME)?;
                text_opt(&format!("spalten[{i}].einheit"), &s.einheit, MAX_NAME)?;
            }
            anzahl("zeilen", zeilen.len(), 1, MAX_ZEILEN)?;
            for (i, z) in zeilen.iter().enumerate() {
                if z.len() != spalten.len() {
                    return Err(format!(
                        "`zeilen[{i}]` hat {} Zellen, die Tabelle hat {} Spalten.",
                        z.len(),
                        spalten.len()
                    ));
                }
                for zelle in z {
                    match zelle {
                        BrettZelle::Zahl(v) => wert(&format!("zeilen[{i}]"), *v)?,
                        BrettZelle::Text(t) => text(&format!("zeilen[{i}]"), t, MAX_ZELLE)?,
                    }
                }
            }
            if graph.as_deref().is_some_and(|g| g.parse::<Id>().is_err()) {
                return Err("`graph` ist die ID einer Graph-Kachel (ULID).".into());
            }
        }
        Form::Dreid {
            titel,
            koerper,
            pfeile,
            feld,
            bereich,
            regler: r,
            ..
        } => {
            text_opt("titel", titel, MAX_KASTEN_TITEL)?;
            let koerper = koerper.as_deref().unwrap_or_default();
            let pfeile = pfeile.as_deref().unwrap_or_default();
            if koerper.is_empty() && pfeile.is_empty() && feld.is_none() {
                return Err("`dreid` braucht `koerper`, `pfeile` oder `feld`.".into());
            }
            anzahl("koerper", koerper.len(), 0, MAX_KOERPER)?;
            for (i, k) in koerper.iter().enumerate() {
                punkt3(&format!("koerper[{i}].ort"), &k.ort)?;
                punkt3(&format!("koerper[{i}].mass"), &k.mass)?;
                if k.mass.iter().any(|m| *m <= 0.0) {
                    return Err(format!("`koerper[{i}].mass` ist je Achse größer als 0."));
                }
            }
            anzahl("pfeile", pfeile.len(), 0, MAX_PFEILE)?;
            for (i, p) in pfeile.iter().enumerate() {
                punkt3(&format!("pfeile[{i}].von"), &p.von)?;
                punkt3(&format!("pfeile[{i}].nach"), &p.nach)?;
                text_opt(&format!("pfeile[{i}].text"), &p.text, MAX_NAME)?;
            }
            if let Some(f) = feld {
                for (achse, a) in [("x", &f.x), ("y", &f.y), ("z", &f.z)] {
                    ausdruck(&format!("feld.{achse}"), a)?;
                }
                if f.gitter.is_some_and(|g| !(2..=9).contains(&g)) {
                    return Err("`feld.gitter` ist eine ganze Zahl von 2 bis 9.".into());
                }
            }
            if let Some(b) = bereich {
                wert("bereich", *b)?;
                if *b <= 0.0 {
                    return Err("`bereich` ist größer als 0.".into());
                }
            }
            regler(r)?;
        }
        Form::Strich {
            punkte,
            breite,
            tonspur_id,
            audio_ms,
        } => {
            anzahl("punkte", punkte.len(), 1, MAX_PUNKTE)?;
            for [x, y] in punkte {
                koord("punkte", *x)?;
                koord("punkte", *y)?;
            }
            if breite.is_some_and(|b| !(0.1..=10.0).contains(&b)) {
                return Err("`breite` liegt zwischen 0,1 und 10 Brett-Einheiten.".into());
            }
            if tonspur_id.is_some() != audio_ms.is_some() {
                return Err("`tonspur_id` und `audio_ms` gehören zusammen.".into());
            }
            if let Some(id) = tonspur_id {
                if id.parse::<Id>().is_err() {
                    return Err("`tonspur_id` muss eine ULID sein.".into());
                }
            }
            if audio_ms.is_some_and(|ms| u32::try_from(ms / 1000).is_err()) {
                return Err("`audio_ms` liegt außerhalb des gültigen Bereichs.".into());
            }
        }
        _ => {}
    }
    Ok(())
}

/// Checks `daten` of an `abfrage` tile on write so the app never renders a dead error tile
/// (mirrors `app/src/brett/kacheln/Abfrage.tsx:istAbfrageDaten` for all 11 `ABFRAGEN` kinds).
/// Called from `pruefe_eines` on write only, not from `rechnen`, so existing logs stay readable.
pub(super) fn pruefe_abfrage_daten(
    abfrage: &str,
    daten: Option<&Map<String, Value>>,
) -> Result<(), String> {
    let hint = || {
        match abfrage {
        "luecke" | "erinnern" => format!(
            "`abfrage: \"{abfrage}\"` braucht `daten: {{vor, loesungen: [...], warum, nach?}}`."
        ),
        "zuordnen" => "`abfrage: \"zuordnen\"` braucht `daten: {paare: [[links, rechts], ...], warum}`.".into(),
        "beschriften" => "`abfrage: \"beschriften\"` braucht `daten: {marken: [[marke, richtig], ...], warum}`.".into(),
        "reihenfolge" => "`abfrage: \"reihenfolge\"` braucht `daten: {schritte: [...], warum}`.".into(),
        "einsortieren" => "`abfrage: \"einsortieren\"` braucht `daten: {gruppen: [...], dinge: [[text, gruppe], ...], warum}`.".into(),
        "fehler" => "`abfrage: \"fehler\"` braucht `daten: {zeilen: [...], falsch (0..zeilen), richtig, warum}`.".into(),
        "vorhersage" => "`abfrage: \"vorhersage\"` braucht `daten: {frage, optionen: [...], richtig (0..optionen), ergebnis, warum}`.".into(),
        "mc" => "`abfrage: \"mc\"` braucht `daten: {frage, antworten: [{text, warum}, ...], richtig (0..antworten)}`.".into(),
        "feynman" => "`abfrage: \"feynman\"` braucht `daten: {thema, kernpunkte: [...], fragen?: [...]}`.".into(),
        "kurzcheck" => "`abfrage: \"kurzcheck\"` braucht `daten: {fragen: [{art, ...}, ...]}` (ohne verschachtelten `kurzcheck`).".into(),
        _ => format!("`abfrage` „{abfrage}“ gibt es nicht."),
    }
    };
    let Some(d) = daten else {
        return Err(hint());
    };
    let ist_text = |v: &Value| v.is_string();
    let text_feld = |k: &str| d.get(k).is_some_and(ist_text);
    let text_liste = |k: &str, nicht_leer: bool| {
        d.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| (!nicht_leer || !a.is_empty()) && a.iter().all(ist_text))
    };
    let ist_paar = |v: &Value| {
        v.as_array()
            .is_some_and(|a| a.len() == 2 && a[0].is_string() && a[1].is_string())
    };
    let ist_text_zahl = |v: &Value| {
        v.as_array().is_some_and(|a| {
            a.len() == 2
                && a[0].is_string()
                && (a[1].as_i64().is_some()
                    || a[1].as_u64().is_some()
                    || a[1]
                        .as_f64()
                        .is_some_and(|n| n.is_finite() && n.fract() == 0.0))
        })
    };
    let ist_index = |k: &str, len: usize| {
        d.get(k).is_some_and(|v| {
            v.as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .or_else(|| {
                    v.as_f64()
                        .filter(|n| {
                            n.is_finite() && n.fract() == 0.0 && *n >= 0.0 && *n < len as f64
                        })
                        .map(|n| n as usize)
                })
                .is_some_and(|i| i < len)
        })
    };

    let ok = match abfrage {
        "luecke" | "erinnern" => {
            text_feld("vor")
                && d.get("nach").is_none_or(ist_text)
                && text_liste("loesungen", true)
                && text_feld("warum")
        }
        "zuordnen" => {
            d.get("paare")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty() && a.iter().all(ist_paar))
                && text_feld("warum")
        }
        "beschriften" => {
            d.get("marken")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty() && a.iter().all(ist_paar))
                && text_feld("warum")
        }
        "reihenfolge" => text_liste("schritte", true) && text_feld("warum"),
        "einsortieren" => {
            text_liste("gruppen", true)
                && d.get("dinge")
                    .and_then(Value::as_array)
                    .is_some_and(|a| !a.is_empty() && a.iter().all(ist_text_zahl))
                && text_feld("warum")
        }
        "fehler" => {
            let len = d
                .get("zeilen")
                .and_then(Value::as_array)
                .filter(|a| !a.is_empty() && a.iter().all(ist_text))
                .map_or(0, Vec::len);
            len > 0 && ist_index("falsch", len) && text_feld("richtig") && text_feld("warum")
        }
        "vorhersage" => {
            let len = d
                .get("optionen")
                .and_then(Value::as_array)
                .filter(|a| !a.is_empty() && a.iter().all(ist_text))
                .map_or(0, Vec::len);
            text_feld("frage")
                && len > 0
                && ist_index("richtig", len)
                && text_feld("ergebnis")
                && text_feld("warum")
        }
        "mc" => {
            let len = d
                .get("antworten")
                .and_then(Value::as_array)
                .filter(|a| {
                    !a.is_empty()
                        && a.iter().all(|x| {
                            x.as_object().is_some_and(|o| {
                                o.get("text").is_some_and(ist_text)
                                    && o.get("warum").is_some_and(ist_text)
                            })
                        })
                })
                .map_or(0, Vec::len);
            text_feld("frage") && len > 0 && ist_index("richtig", len)
        }
        "feynman" => {
            text_feld("thema")
                && text_liste("kernpunkte", false)
                && d.get("fragen")
                    .is_none_or(|v| v.as_array().is_some_and(|a| a.iter().all(ist_text)))
        }
        "kurzcheck" => {
            let Some(fragen) = d
                .get("fragen")
                .and_then(Value::as_array)
                .filter(|a| !a.is_empty())
            else {
                return Err(hint());
            };
            for (i, f) in fragen.iter().enumerate() {
                let Some(o) = f.as_object() else {
                    return Err(format!(
                        "`abfrage: \"kurzcheck\"` in `daten.fragen[{i}]`: {}",
                        hint()
                    ));
                };
                let Some(art) = o.get("art").and_then(Value::as_str) else {
                    return Err(format!(
                        "`abfrage: \"kurzcheck\"` in `daten.fragen[{i}]`: `art` fehlt."
                    ));
                };
                if art == "kurzcheck" || !super::ABFRAGEN.contains(&art) {
                    return Err(format!(
                        "`abfrage: \"kurzcheck\"` in `daten.fragen[{i}]`: `art` „{art}“ ist nicht erlaubt."
                    ));
                }
                pruefe_abfrage_daten(art, Some(o))
                    .map_err(|g| format!("`abfrage: \"kurzcheck\"` in `daten.fragen[{i}]`: {g}"))?;
            }
            true
        }
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(hint())
    }
}

/// What the app's parser knows by itself (`app/src/brett/kacheln/ausdruck.ts`).
pub const FEST: &[&str] = &[
    "pi", "e", "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "ln",
    "log", "sqrt", "abs",
];

/// The names in the expressions of a `graph` or `dreid` (tile `k`): each is its variable, one of
/// its sliders or known to the parser. Anything else shows „Unbekannter Name“ instead of the
/// curve, so a block with such a tile is refused (test report 0.6, finding 8). Asked of a block
/// only, not of the log: a tile laid before stays in the state.
pub(super) fn namen(
    k: &str,
    el: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
    let (ausdruecke, mut erlaubt): (Vec<(String, &str)>, Vec<&str>) =
        match el.get("art").and_then(|a| a.as_str()) {
            Some("graph") => (
                el.get("funktionen")
                    .and_then(|f| f.as_array())
                    .into_iter()
                    .flatten()
                    .enumerate()
                    .filter_map(|(i, f)| {
                        Some((
                            format!("funktionen[{i}].ausdruck"),
                            f.get("ausdruck")?.as_str()?,
                        ))
                    })
                    .collect(),
                vec![el.get("variable").and_then(|v| v.as_str()).unwrap_or("x")],
            ),
            Some("dreid") => (
                ["x", "y", "z"]
                    .iter()
                    .filter_map(|a| Some((format!("feld.{a}"), el.get("feld")?.get(a)?.as_str()?)))
                    .collect(),
                vec!["x", "y", "z"],
            ),
            _ => return Ok(()),
        };
    erlaubt.extend(
        el.get("regler")
            .and_then(|r| r.as_array())
            .into_iter()
            .flatten()
            .filter_map(|r| r.get("name")?.as_str()),
    );
    for (feld, a) in ausdruecke {
        // As the parser reads it (`zerlege`): `2x` is the number 2 and the name `x`, `1e-3` and
        // `2.5E3` are numbers unless `e`/`E` or e.g. `e3` is declared.
        let b = a.as_bytes();
        let (mut i, mut fremd) = (0, None);
        while i < b.len() && fremd.is_none() {
            if b[i].is_ascii_digit() || b[i] == b'.' {
                while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
                    i += 1;
                }
                if matches!(b.get(i), Some(b'e' | b'E')) {
                    let k = i + 1 + usize::from(matches!(b.get(i + 1), Some(b'+' | b'-')));
                    let ziffern = b[i + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
                    if b.get(k).is_some_and(u8::is_ascii_digit)
                        && !erlaubt.contains(&&a[i..i + 1])
                        && !erlaubt.contains(&&a[i..i + 1 + ziffern])
                    {
                        i = k;
                        while b.get(i).is_some_and(u8::is_ascii_digit) {
                            i += 1;
                        }
                    }
                }
            } else if b[i].is_ascii_alphabetic() || b[i] == b'_' {
                let start = i;
                while b
                    .get(i)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_')
                {
                    i += 1;
                }
                let n = &a[start..i];
                fremd = (!erlaubt.contains(&n) && !FEST.contains(&n)).then_some(n);
            } else {
                i += 1;
            }
        }
        if let Some(n) = fremd {
            return Err(format!(
                "`{k}.{feld}` nennt „{n}“, das gibt es auf dieser Kachel nicht. Bekannt sind {} (Variable und `regler[].name`) und {}.",
                erlaubt.join(", "),
                FEST.join(", ")
            ));
        }
    }
    Ok(())
}

/// Lines of a `rechnung` or rows of a `tabelle`: what a step or a pointer may name with `zeile`.
pub(super) fn zeilen_von(el: &serde_json::Map<String, serde_json::Value>) -> Option<usize> {
    matches!(el.get("art")?.as_str()?, "rechnung" | "tabelle" | "formel")
        .then(|| el.get("zeilen")?.as_array().map(Vec::len))?
}

/// Reads `m` as `T`; a refusal names the field of `felder` it lies in. serde does not say it for a
/// value of the wrong type inside a tagged or flattened form („invalid type: integer `1`,
/// expected string or map“), so the model could not tell what to mend (Gesamtblick 0.6, 8 a). The
/// field is the one whose removal lets `m` pass or only leaves it missing; never a guess between two.
pub(super) fn mit_feld<T: serde::de::DeserializeOwned>(
    m: &serde_json::Map<String, serde_json::Value>,
    felder: &[&str],
) -> Result<T, String> {
    let fehler = match serde_json::from_value(serde_json::Value::Object(m.clone())) {
        Ok(t) => return Ok(t),
        Err(e) => e.to_string(),
    };
    // A field of `m` itself that is missing names itself; the search below would blame the first
    // one serde misses then (Nachtest 0.6, N8: no `x_achse` named `funktionen`).
    if felder
        .iter()
        .any(|k| !m.contains_key(*k) && fehler == format!("missing field `{k}`"))
    {
        return Err(fehler);
    }
    let mut fehlt = Vec::new();
    for k in felder.iter().filter(|k| m.contains_key(**k)) {
        let mut ohne = m.clone();
        ohne.remove(*k);
        match serde_json::from_value::<T>(serde_json::Value::Object(ohne)) {
            Ok(_) => return Err(format!("`{k}`: {fehler}")),
            Err(e) if e.to_string() == format!("missing field `{k}`") => fehlt.push(*k),
            Err(_) => {}
        }
    }
    Err(match fehlt[..] {
        [k] => format!("`{k}`: {fehler}"),
        _ => fehler,
    })
}

// ---- 0.8.9: notes, PDFs and boards as tiles ----

/// Tiles that show a file or a board; laying one is recorded (`wb_kachel_gelegt`).
pub const MIT_ZIEL: &[&str] = &["notiz", "pdf", "brett"];
/// A new card in board units: wide enough for a sentence, high enough for three lines.
const KARTE: [f64; 2] = [26.0, 14.0];
/// The name of a new card's file until the learner renames it; then it gets its proposal.
const KARTE_NAME: &str = "Neue Karte";

/// A new card: the tile and the fixed ID of its file.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NeueKarte.ts"))]
pub struct NeueKarte {
    pub kachel: String,
    pub datei: Id,
}

fn text_von<'a>(el: &'a Map<String, Value>, k: &str) -> &'a str {
    el.get(k).and_then(Value::as_str).unwrap_or_default()
}

fn als_ereignis(v: Value) -> crate::log::Event {
    match v {
        Value::Object(m) => m,
        _ => unreachable!("events are objects"),
    }
}

/// The file with this fixed ID in a Datei-Vault set up on this device, with that Datei-Vault.
pub fn kachel_datei(vault: &Vault, kennung: &str) -> KernResult<Option<(Id, dateien::Datei)>> {
    let Ok(id) = kennung.parse::<Id>() else {
        return Ok(None);
    };
    dateien::datei_nach_kennung(vault, id)
}

/// Why a `notiz`, `pdf` or `brett` tile cannot show its `ziel` when written: no such file on this
/// device or not of its kind, the PDF of an exam kept back, no such board, or a board that would
/// contain itself (also over other boards, [`super::platz::kreis`]). `brett` is the board it is
/// laid on, `None` for one still to be made.
pub(super) fn ziel_fehler(
    vault: &Vault,
    brett: Option<&str>,
    el: &Map<String, Value>,
) -> KernResult<Option<String>> {
    let ziel = text_von(el, "ziel");
    if text_von(el, "art") == "brett" {
        if brett == Some(ziel) {
            return Ok(Some(
                "Ein Whiteboard kann sich nicht selbst enthalten.".into(),
            ));
        }
        if super::finde(vault, ziel).is_err() {
            return Ok(Some(format!(
                "Ein Whiteboard {ziel} gibt es im Vault nicht."
            )));
        }
        if let Some(b) = brett {
            if super::platz::kreis(vault, b, ziel)? {
                return Ok(Some(
                    "Dieses Whiteboard liegt schon in jenem; ein Whiteboard kann sich nicht selbst enthalten."
                        .into(),
                ));
            }
        }
        return Ok(None);
    }
    let (endung, was) = match text_von(el, "art") {
        "notiz" => (".md", "keine Markdown-Datei"),
        _ => (".pdf", "kein PDF"),
    };
    let Some((_, d)) = kachel_datei(vault, ziel)? else {
        return Ok(Some(format!(
            "Eine Datei mit der Kennung {ziel} gibt es auf diesem Gerät nicht."
        )));
    };
    if !d.pfad.to_lowercase().ends_with(endung) {
        return Ok(Some(format!("{} ist {was}.", d.pfad)));
    }
    if endung == ".pdf"
        && steuerung::pdf_verdeckt(&steuerung::zurueckgehaltene_pdfs(vault)?, &d.pfad)
    {
        return Ok(Some(
            "Das PDF gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt.".into(),
        ));
    }
    Ok(None)
}

/// Whether a `pdf` tile shows the PDF of an exam kept back, by its name as with `ausschnitt`. A
/// file not known on this device cannot be told and is not hidden; it cannot be opened here.
pub(super) fn pdf_verdeckt(
    vault: &Vault,
    verdeckt: &std::collections::BTreeSet<String>,
    el: &Map<String, Value>,
) -> KernResult<bool> {
    if text_von(el, "art") != "pdf" || verdeckt.is_empty() {
        return Ok(false);
    }
    Ok(kachel_datei(vault, text_von(el, "ziel"))?
        .is_some_and(|(_, d)| steuerung::pdf_verdeckt(verdeckt, &d.pfad)))
}

/// „Kachel gelegt“: `wb_kachel_gelegt` for each note, PDF or board in `ereignisse` that was just
/// appended to `brett`, with the file of a note or PDF as `datei`.
pub(super) fn gelegt_protokollieren(
    vault: &Vault,
    brett: &str,
    ereignisse: &[crate::log::Event],
    jetzt: chrono::DateTime<chrono::FixedOffset>,
) {
    for e in ereignisse {
        let Some(Value::Object(el)) = e.get("element") else {
            continue;
        };
        let art = text_von(el, "art");
        if e.get("art").and_then(Value::as_str) != Some("brett_lege") || !MIT_ZIEL.contains(&art) {
            continue;
        }
        let mut z = json!({"art": "wb_kachel_gelegt", "brett": brett, "kachel": text_von(el, "id"), "kachelart": art});
        if art != "brett" {
            z["datei"] = text_von(el, "ziel").into();
        }
        // The tile lies already: a record line that fails must not make the caller lay it twice.
        let _ = super::protokoll::schreibe(vault, als_ereignis(z), jetzt);
    }
}

/// „Karte hinzufügen“ (0.8.9): an empty Markdown file beside the whiteboard's own file in
/// `<Cortex>/Whiteboards/`, laid at `x`, `y` as a `notiz` tile of the learner. The file is not
/// filed: once renamed it gets its proposal like every new file (`dateien::vorschlaege`), and the
/// tile keeps showing it by its fixed ID.
pub fn karte_anlegen(
    vault: &Vault,
    brett: &str,
    x: f64,
    y: f64,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
) -> KernResult<NeueKarte> {
    karte_anlegen_mit_id(vault, brett, x, y, None, None, jetzt)
}

/// Lays a new note and, if `von` is set, its incoming connection in one board append.
pub fn karte_anlegen_mit_verbindung(
    vault: &Vault,
    brett: &str,
    x: f64,
    y: f64,
    von: Option<&str>,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
) -> KernResult<NeueKarte> {
    karte_anlegen_mit_id(vault, brett, x, y, None, von, jetzt)
}

/// Like [`karte_anlegen_mit_verbindung`], using `kachel` as the tile's ID when the app already
/// drew it optimistically (#2439); the board refuses an ID that is already taken.
pub fn karte_anlegen_mit_id(
    vault: &Vault,
    brett: &str,
    x: f64,
    y: f64,
    kachel: Option<&str>,
    von: Option<&str>,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
) -> KernResult<NeueKarte> {
    let (_, kopf) = super::finde(vault, brett)?;
    let Some(cortex) = kopf.cortex.as_deref() else {
        return Err(super::abgelehnt(
            "Eine Karte liegt neben ihrem Whiteboard im Cortex; dieses Whiteboard hat keinen Cortex.",
        ));
    };
    let Some((vid, wurzel)) = super::whiteboards::cortex_wurzel(vault, cortex)? else {
        return Err(super::abgelehnt(format!(
            "Einen Cortex „{cortex}“ gibt es auf diesem Gerät nicht."
        )));
    };
    let ordner = format!("{cortex}/{}", super::whiteboards::WHITEBOARDS);
    let alle = dateien::dateien_im_ordner(vault, vid, &ordner)?;
    let pfad = (1..)
        .map(|n| match n {
            1 => format!("{ordner}/{KARTE_NAME}.md"),
            n => format!("{ordner}/{KARTE_NAME} {n}.md"),
        })
        .find(|p| !alle.iter().any(|d| &d.pfad == p) && wurzel.join(p).symlink_metadata().is_err())
        .expect("some number is free");
    let ort = wurzel.join(&pfad);
    std::fs::create_dir_all(wurzel.join(&ordner))
        .map_err(crate::error::io(wurzel.join(&ordner)))?;
    crate::atomic::write_atomic_new(&ort, b"")?;
    let ergebnis = (|| {
        dateien::einlesen_im_ordner(vault, vid, &ordner)?;
        let datei = dateien::dateien_im_ordner(vault, vid, &ordner)?
            .into_iter()
            .find(|d| d.pfad == pfad)
            .map(|d| d.kennung)
            .ok_or_else(|| super::abgelehnt(format!("{pfad} wurde nicht eingelesen")))?;
        let kachel = kachel.map_or_else(|| Id::new().to_string(), str::to_string);
        let lege = json!({"art": "brett_lege", "wer": "ich", "element": {
            "art": "notiz", "id": kachel, "ziel": datei.to_string(),
            "x": x, "y": y, "b": KARTE[0], "h": KARTE[1]}});
        let mut ereignisse = vec![als_ereignis(lege)];
        if let Some(von) = von {
            ereignisse.push(als_ereignis(json!({
                "art": "brett_verbinde", "wer": "ich", "id": Id::new(), "von": von, "nach": kachel,
            })));
        }
        super::anhaengen_alle(vault, &kopf.id, ereignisse, jetzt)?;
        Ok(NeueKarte { kachel, datei })
    })();
    if ergebnis.is_err() {
        // shortcut: the memory keeps the file as not on disk; fine while refusals are rare (a full board).
        let _ = crate::atomic::remove_file(&ort);
    }
    ergebnis
}

/// Saves what the learner wrote in a note tile into its file, as the page „Dateien“ does
/// (`dateien::text_schreiben`: refused if the file changed elsewhere since `vorher`), and records
/// „Notiz geändert“ (`wb_notiz_geaendert`) with the file.
pub fn notiz_schreiben(
    vault: &Vault,
    brett: &str,
    kachel: &str,
    vorher: &str,
    text: &str,
    jetzt: chrono::DateTime<chrono::FixedOffset>,
) -> KernResult<()> {
    let st = super::lesen(vault, brett)?;
    let ziel = st
        .elemente
        .iter()
        .map(|l| &l.element)
        .find(|el| text_von(el, "id") == kachel && text_von(el, "art") == "notiz")
        .map(|el| text_von(el, "ziel").to_string())
        .ok_or_else(|| {
            super::abgelehnt(format!("Auf dem Brett liegt keine Notiz-Kachel {kachel}."))
        })?;
    let Some((vid, d)) = kachel_datei(vault, &ziel)? else {
        return Err(super::abgelehnt(
            "Die Datei dieser Notiz gibt es auf diesem Gerät nicht.",
        ));
    };
    dateien::text_schreiben(vault, vid, d.kennung, vorher, text)?;
    let e = json!({"art": "wb_notiz_geaendert", "brett": st.id, "kachel": kachel, "datei": ziel});
    super::protokoll::schreibe(vault, als_ereignis(e), jetzt).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bretter::{BrettKopf, LogZeile, ABFRAGEN};

    #[test]
    fn pruefe_abfrage_daten_mirrors_all_eleven_kinds() {
        let faelle: Vec<(&str, Value, Value)> = vec![
            (
                "luecke",
                json!({"vor": "$F =$", "nach": "$\\cdot a$", "loesungen": ["m"], "warum": "2. Newton"}),
                json!({"vor": "$F =$", "loesungen": ["m"]}), // missing warum
            ),
            (
                "erinnern",
                json!({"vor": "$E =$", "loesungen": ["mc^2"], "warum": "Äquivalenz"}),
                json!({"vor": "$E =$", "loesungen": [], "warum": "leer"}), // empty loesungen
            ),
            (
                "zuordnen",
                json!({"paare": [["$E$", "Feld"], ["$V$", "Potential"]], "warum": "Zuordnung"}),
                json!({"paare": [["$E$"]], "warum": "kein Paar"}),
            ),
            (
                "beschriften",
                json!({"marken": [["A", "Kern"], ["B", "Hülle"]], "warum": "Aufbau"}),
                json!({"marken": [], "warum": "leer"}),
            ),
            (
                "reihenfolge",
                json!({"schritte": ["Ansatz", "Lösen"], "warum": "Ablauf"}),
                json!({"schritte": [1, 2], "warum": "keine Texte"}),
            ),
            (
                "einsortieren",
                json!({"gruppen": ["Vektor", "Skalar"], "dinge": [["Kraft", 0], ["Energie", 1]], "warum": "Typ"}),
                json!({"gruppen": ["Vektor"], "dinge": [["Kraft", 0.5]], "warum": "nicht ganz"}),
            ),
            (
                "fehler",
                json!({"zeilen": ["$a=b$", "$b=c$"], "falsch": 1, "richtig": "$b=a$", "warum": "Vorzeichen"}),
                json!({"zeilen": ["$a=b$"], "falsch": 1, "richtig": "$b=a$", "warum": "out of bounds"}),
            ),
            (
                "vorhersage",
                json!({"frage": "Was passiert?", "optionen": ["steigt", "fällt"], "richtig": 0, "ergebnis": "steigt", "warum": "Impuls"}),
                json!({"frage": "Was passiert?", "optionen": ["steigt"], "richtig": 2, "ergebnis": "steigt", "warum": "oob"}),
            ),
            (
                "mc",
                json!({"frage": "Welche Einheit?", "antworten": [{"text": "N", "warum": "richtig"}, {"text": "J", "warum": "Energie"}], "richtig": 0}),
                json!({"frage": "Welche Einheit?", "antworten": [{"text": "N"}], "richtig": 0}), // missing antwort.warum
            ),
            (
                "feynman",
                json!({"thema": "Gauß-Gesetz", "kernpunkte": ["Fluss", "Ladung"], "fragen": ["Warum geschlossen?"]}),
                json!({"thema": "Gauß-Gesetz", "kernpunkte": [42]}),
            ),
            (
                "kurzcheck",
                json!({"fragen": [{"art": "luecke", "vor": "$p=$", "loesungen": ["mv"], "warum": "Def."}]}),
                json!({"fragen": [{"art": "kurzcheck", "fragen": []}]}), // nested kurzcheck forbidden
            ),
        ];

        assert_eq!(faelle.len(), ABFRAGEN.len());
        for (art, gut, schlecht) in faelle {
            assert!(ABFRAGEN.contains(&art), "unbekannte Art {art}");
            assert_eq!(
                pruefe_abfrage_daten(art, gut.as_object()),
                Ok(()),
                "{art}: gültig abgelehnt"
            );
            assert!(
                pruefe_abfrage_daten(art, schlecht.as_object()).is_err(),
                "{art}: ungültig akzeptiert"
            );
            assert!(
                pruefe_abfrage_daten(art, None).is_err(),
                "{art}: ohne daten akzeptiert"
            );
        }

        // Feynman without `daten` or with wrong keys mentions `thema` and `kernpunkte`.
        let ohne = pruefe_abfrage_daten("feynman", None).unwrap_err();
        assert!(
            ohne.contains("thema") && ohne.contains("kernpunkte"),
            "{ohne}"
        );
        let falsch =
            pruefe_abfrage_daten("feynman", json!({"frage": "X"}).as_object()).unwrap_err();
        assert!(
            falsch.contains("thema") && falsch.contains("kernpunkte"),
            "{falsch}"
        );
    }

    #[test]
    fn pruefen_rejects_feynman_without_daten_while_legacy_log_stays_readable() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let id = Id::new().to_string();
        let lege = json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {
                "art": "abfrage", "id": id, "x": 0, "y": 0, "b": 56, "h": 44,
                "abfrage": "feynman", "titel": "Erklär es"
            }
        });
        let err = super::super::pruefen(&v, None, &[als_ereignis(lege)]).unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("thema") && msg.contains("kernpunkte"), "{msg}");

        // Removing `daten` via `brett_aendere` is also rejected on write.
        let id2 = Id::new().to_string();
        let lege_ok = json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {
                "art": "abfrage", "id": id2, "x": 0, "y": 0, "b": 56, "h": 44,
                "abfrage": "feynman", "titel": "Erklär es",
                "daten": {"thema": "Gauß", "kernpunkte": ["Fluss"]}
            }
        });
        let aendere_weg = json!({
            "art": "brett_aendere",
            "wer": "tutor",
            "id": id2,
            "felder": {"daten": null}
        });
        let err2 = super::super::pruefen(
            &v,
            None,
            &[als_ereignis(lege_ok), als_ereignis(aendere_weg)],
        )
        .unwrap_err();
        let msg2 = err2.to_string();
        assert!(
            msg2.contains("thema") && msg2.contains("kernpunkte"),
            "{msg2}"
        );

        // Existing saved log line without `daten` must still load cleanly via `stand` (`rechnen`).
        let alt = json!({
            "t": "2026-01-01T10:00:00Z",
            "art": "brett_lege",
            "wer": "tutor",
            "element": {
                "art": "abfrage", "id": Id::new().to_string(), "x": 0, "y": 0, "b": 56, "h": 44,
                "abfrage": "feynman", "titel": "Alt"
            }
        });
        let stand = super::super::stand(
            &BrettKopf::default(),
            &[LogZeile {
                datei: "pc.jsonl".into(),
                zeile: 1,
                text: alt.to_string(),
            }],
        );
        assert!(stand.gemeldet.is_empty(), "{:?}", stand.gemeldet);
        assert_eq!(stand.elemente.len(), 1);
    }
}
