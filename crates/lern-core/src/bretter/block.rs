//! The block (0.6, F1): what the tutor prepares as a whole and the app plays at the chosen
//! tempo. Its tiles lie on the board like every element; the block only says in which steps they
//! appear, what the tutor says to each step and where he points. Checked here before anything
//! shows (code before AI). See `docs/format/whiteboard.md`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::arten::{self, ErklaerArt, Genauigkeit};
use super::kacheln::{self, zeilen_von, ZEICHEN};
use super::{laenge, name_zeichen, BrettStand, Farbe, MAX_SATZ, MAX_TITEL};
use crate::Id;

pub const MAX_SCHRITTE: usize = 50;
/// Pointers of one step.
pub const MAX_ZEIGER: usize = 5;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Block.ts"))]
pub struct Block {
    pub id: String,
    /// Topic of the block (one line; free text in 0.7, switched to a fixed Cortex topic ID or
    /// `"neu"` once 0.8 tutor tools pass IDs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub thema: Option<String>,
    /// The tiles this block shows, new or changed; all of them lie on the board.
    pub kacheln: Vec<String>,
    pub schritte: Vec<BlockSchritt>,
    /// The kind of explaining (0.7); with it every step names its `teil`, in the fixed order of
    /// [`arten::KATALOG`]. Without it the block is drawn freely, as before 0.7.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub art: Option<ErklaerArt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub genauigkeit: Option<Genauigkeit>,
    /// Where the content comes from: the file and the place in it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub quelle: Option<Quelle>,
    /// He turned the talk away ("nein, zeig mir …") while a block played: this block replaces
    /// the one cut off, which then never plays on. Without it the answer is a question in
    /// between, and the cut block goes on after it (K3, test finding 4).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub ersetzt: bool,
}

/// Where something comes from (0.7): a file and a place in it. With the cortex it is what the
/// brain (0.8) joins lesson, exercise and questions on the same topic by.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Quelle.ts"))]
pub struct Quelle {
    /// The fixed ID of the file (`dateien`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub datei: Option<String>,
    /// A PDF without a fixed ID, named as an `ausschnitt` names it: the ID of a source or a path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub pdf: Option<String>,
    /// A page, from 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub seite: Option<u32>,
    /// The place in words, one line: „Kapitel 2, Gaußsches Gesetz“.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abschnitt: Option<String>,
    /// The exact rectangle on `seite` (0.9, WBB3), as fractions of the page, so a formula leads
    /// back to its place also in a scan without a text layer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bereich: Option<crate::buehne::Bereich>,
}

/// How the learner should handle a formula (0.8, G1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FormelMarke.ts"))]
pub enum FormelMarke {
    Auswendig,
    Formelblatt,
    Hergeleitet,
}

/// Marker word `"hergeleitet"` for [`FormelHerkunft`], so serde rejects any other bare string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Hergeleitet {
    Hergeleitet,
}

/// Where a formula comes from (0.8, G1): a place in the script ([`Quelle`]) or `"hergeleitet"`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FormelHerkunft.ts"))]
pub enum FormelHerkunft {
    Quelle(Quelle),
    #[cfg_attr(feature = "ts", ts(inline))]
    Hergeleitet(Hergeleitet),
}

/// Checks a [`FormelHerkunft`]: a script place must pass [`pruefe_quelle`].
pub fn pruefe_herkunft(feld: &str, h: &FormelHerkunft) -> Result<(), String> {
    match h {
        FormelHerkunft::Quelle(q) => pruefe_quelle(feld, q),
        FormelHerkunft::Hergeleitet(_) => Ok(()),
    }
}

/// The line `wb_block` in `sitzungen/` as the app reads it: the block under `block` instead of
/// `id`, with what [`super::protokoll::schreibe`] sets. Only a form for TypeScript; the line is
/// written from the [`Block`] itself.
#[cfg(feature = "ts")]
#[allow(dead_code)]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "WbBlock.ts")]
struct WbBlock {
    #[ts(type = "\"wb_block\"")]
    art: String,
    block: String,
    brett: String,
    #[ts(optional)]
    cortex: Option<String>,
    #[ts(optional)]
    datei: Option<String>,
    /// Model that produced this answer (0.8, G1/S1).
    #[ts(optional)]
    modell: Option<String>,
    /// Thinking effort of this answer (0.8, G1/S1).
    #[ts(optional)]
    aufwand: Option<String>,
    /// Milliseconds from his question to this block.
    #[ts(optional)]
    dauer_ms: Option<u32>,
    /// Milliseconds until the first token of the answer (0.8, G1/S1).
    #[ts(optional)]
    erstes_wort_ms: Option<u32>,
    /// Number of tool rounds in this answer (0.8, G1/S1).
    #[ts(optional)]
    werkzeug_runden: Option<u32>,
    geraet: String,
    t: String,
    #[ts(optional)]
    thema: Option<String>,
    kacheln: Vec<String>,
    schritte: Vec<BlockSchritt>,
    /// [`Block::art`]; `art` of a line is the event.
    #[ts(optional)]
    erklaerart: Option<ErklaerArt>,
    #[ts(optional)]
    genauigkeit: Option<Genauigkeit>,
    #[ts(optional)]
    quelle: Option<Quelle>,
    /// [`Block::ersetzt`].
    #[ts(optional)]
    ersetzt: Option<bool>,
}

/// One step: a tile appears, or with `zeile` one line of a `rechnung` or row of a `tabelle`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlockSchritt.ts"))]
pub struct BlockSchritt {
    pub kachel: String,
    /// Counted from 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub zeile: Option<usize>,
    /// What the tutor says to this step: speakable text, no LaTeX (0.6.5 speaks it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub satz: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<Zeiger>>", optional))]
    pub zeiger: Vec<Zeiger>,
    /// Which part of the block's `art` this step is, a key of [`arten::KATALOG`]; only with `art`
    /// and required there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub teil: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum ZeigerArt {
    Kreis,
    Pfeil,
    Farbe,
    /// Struck through (cancelling a term, 0.7). The one sign that stays: the app draws it from
    /// the blocks in the log for as long as the tile lies.
    Streichen,
    /// The board's pointer goes there and the place lights up; a term `t-<name>` lights up the
    /// slider `<name>` of every graph too (0.8.34, E3).
    Zeigen,
    /// The pointer takes the slider `regler` of the graph `stelle.kachel` and moves it to `wert`;
    /// the graph keeps the curve from before (0.8.34, E4).
    Regler,
}

/// A fleeting sign that fades by itself (only `streichen` stays); a lasting arrow is a
/// connection (`brett_verbinde`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Zeiger.ts"))]
pub struct Zeiger {
    #[cfg_attr(feature = "ts", ts(inline))]
    pub art: ZeigerArt,
    pub stelle: Stelle,
    /// Where a `pfeil` ends; only there and required there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nach: Option<Stelle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub farbe: Option<Farbe>,
    /// The slider a `regler` moves: its `name` in the graph; only there and required there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub regler: Option<String>,
    /// Where a `regler` moves its slider to, inside its range; only there and required there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub wert: Option<f64>,
}

/// A place on a tile. Without `zeile`, `marke` and `punkt` it is the whole tile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Stelle.ts"))]
pub struct Stelle {
    pub kachel: String,
    /// A line of a `rechnung` or a row of a `tabelle`, from 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub zeile: Option<usize>,
    /// A term mark `t-<name>` of a `rechnung` or a `zeile`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub marke: Option<String>,
    /// `[x, y]` in the axes of a `graph`, `[x, y, z]` in the model of a `dreid`, on every other
    /// tile `[x, y]` as shares of the tile from its top left (0 to 1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub punkt: Option<Vec<f64>>,
}

/// What the tutor says must be speakable: one line and none of `$ \ ^ _ { }`. The formulas stand
/// on the tile.
pub fn sprechbar(feld: &str, s: &str) -> Result<(), String> {
    laenge(feld, s, 1, MAX_SATZ)?;
    if s.contains(['\n', '\r']) {
        return Err(format!("`{feld}` ist eine Zeile."));
    }
    match s.chars().find(|c| "$\\^_{}".contains(*c)) {
        Some(c) => Err(format!(
            "`{feld}` enthält „{c}“: Der Satz wird gesprochen, also ohne LaTeX und Formelzeichen. Die Formel steht auf der Kachel."
        )),
        None => Ok(()),
    }
}

/// A Greek letter command spoken in German, for formulas in [`sprechtext`].
pub(super) fn griechisch(name: &str) -> Option<&'static str> {
    Some(match name {
        "alpha" => "Alpha",
        "beta" => "Beta",
        "gamma" => "Gamma",
        "Gamma" => "Gamma",
        "delta" | "Delta" => "Delta",
        "epsilon" | "varepsilon" => "Epsilon",
        "zeta" => "Zeta",
        "eta" => "Eta",
        "theta" | "vartheta" | "Theta" => "Theta",
        "kappa" => "Kappa",
        "lambda" | "Lambda" => "Lambda",
        "mu" => "My",
        "nu" => "Ny",
        "xi" | "Xi" => "Xi",
        "pi" | "Pi" => "Pi",
        "rho" | "varrho" => "Rho",
        "sigma" | "Sigma" => "Sigma",
        "tau" => "Tau",
        "phi" | "varphi" | "Phi" => "Phi",
        "chi" => "Chi",
        "psi" | "Psi" => "Psi",
        "omega" | "Omega" => "Omega",
        _ => return None,
    })
}

/// One simple symbol (a single letter or a Greek command) as spoken text.
fn einzel_symbol(s: &str) -> Option<String> {
    let t = s.trim();
    if t.len() == 1 && t.chars().all(|c| c.is_ascii_alphabetic()) {
        return Some(t.to_string());
    }
    t.strip_prefix('\\').and_then(griechisch).map(String::from)
}

/// Removes stray LaTeX commands outside `$…$` so no backslash command reaches TTS.
fn ohne_befehle(s: &str) -> String {
    let mut aus = String::with_capacity(s.len());
    let z: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < z.len() {
        if z[i] == '\\' {
            let start = i + 1;
            let mut ende = start;
            while ende < z.len() && z[ende].is_ascii_alphabetic() {
                ende += 1;
            }
            let name: String = z[start..ende].iter().collect();
            if name == "vec" {
                let mut k = ende;
                while k < z.len() && z[k] == ' ' {
                    k += 1;
                }
                let (sym_start, sym_end, danach) = if z.get(k) == Some(&'{') {
                    let close = z[k + 1..].iter().position(|c| *c == '}').map(|p| k + 1 + p);
                    match close {
                        Some(c) => (k + 1, c, c + 1),
                        None => (k, k, ende),
                    }
                } else if z.get(k).is_some_and(|c| c.is_ascii_alphabetic()) {
                    (k, k + 1, k + 1)
                } else {
                    (k, k, ende)
                };
                let ziel: String = z[sym_start..sym_end].iter().collect();
                if let Some(sym) = einzel_symbol(&ziel) {
                    aus.push_str(&format!("Vektor {sym}"));
                    i = danach;
                    continue;
                }
            }
            if let Some(g) = griechisch(&name) {
                aus.push_str(g);
            }
            i = ende;
            continue;
        }
        aus.push(z[i]);
        i += 1;
    }
    aus
}

/// A text as the voice says it (0.6.5), for every sentence sent to TTS (blocks, chat answers,
/// voice probes). Formulas `$…$` / `$$…$$` / `\[…\]` are said in German words
/// ([`super::sprechen`]); a sentence whose formula cannot be said is left out, never „Formel“
/// (FS2). Stray LaTeX commands and formula signs go. What is shown keeps its LaTeX.
pub fn sprechtext(s: &str) -> String {
    let s = &aussprache(s);
    let norm = s.replace("\\[", "$").replace("\\]", "$").replace("$$", "$");
    let aus = ohne_befehle(&super::sprechen::formeln_in_worten(&norm));
    let aus: String = aus.chars().filter(|c| !"$\\^_{}".contains(*c)).collect();
    aus.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Said for a list number `1.` … `10.` at the start of a line. „Erstens“ itself the voice says
/// as „enstens“ (#1334), so the first one goes round it.
const ORDNUNGSZAHLEN: [&str; 10] = [
    "Als Erstes",
    "Zweitens",
    "Drittens",
    "Viertens",
    "Fünftens",
    "Sechstens",
    "Siebtens",
    "Achtens",
    "Neuntens",
    "Zehntens",
];

/// Whole words the voice says wrong, and what it says right instead (#1334).
const FEHLWOERTER: &[(&str, &str)] = &[("Erstens", "Als Erstes"), ("erstens", "als Erstes")];

/// Fixed pronunciation fixes before the voice (Code vor KI): list numbers at the start of a line
/// become ordinal words, and words from [`FEHLWOERTER`] are swapped. Only for what is spoken.
fn aussprache(s: &str) -> String {
    let zeilen: Vec<String> = s
        .split('\n')
        .map(|zeile| {
            let ohne = zeile.trim_start();
            let ziffern = ohne.chars().take_while(char::is_ascii_digit).count();
            let rest = &ohne[ziffern..];
            match (ohne[..ziffern].parse::<usize>(), rest.strip_prefix('.')) {
                (Ok(n @ 1..=10), Some(r)) if r.starts_with(char::is_whitespace) => {
                    format!("{}, {}", ORDNUNGSZAHLEN[n - 1], r.trim_start())
                }
                _ => zeile.to_string(),
            }
        })
        .collect();
    let mut aus = zeilen.join("\n");
    for (falsch, richtig) in FEHLWOERTER {
        aus = ersetze_wort(&aus, falsch, richtig);
    }
    aus
}

/// `wort` replaced only where it stands as a whole word, not inside „Erstensfall“.
fn ersetze_wort(s: &str, wort: &str, neu: &str) -> String {
    let mut aus = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(wort) {
        let davor = rest[..i].chars().next_back();
        let danach = rest[i + wort.len()..].chars().next();
        aus.push_str(&rest[..i]);
        if davor.is_some_and(char::is_alphanumeric) || danach.is_some_and(char::is_alphanumeric) {
            aus.push_str(wort);
        } else {
            aus.push_str(neu);
        }
        rest = &rest[i + wort.len()..];
    }
    aus.push_str(rest);
    aus
}

/// Every newly laid root sketch (`pfad` without `an`) must carry at least one `text` label
/// attached via `an` (Z5-K: sketches without any labels are refused).
pub fn pruefe_skizze(elemente: &[&Map<String, Value>]) -> Result<(), String> {
    for el in elemente {
        let ist_pfad = el.get("art").and_then(Value::as_str) == Some("pfad");
        let wurzel = el.get("an").is_none_or(Value::is_null);
        if !ist_pfad || !wurzel {
            continue;
        }
        let id = el.get("id");
        let hat_text = elemente
            .iter()
            .any(|t| t.get("art").and_then(Value::as_str) == Some("text") && t.get("an") == id);
        if !hat_text {
            return Err(
                "Eine Skizze (`pfad`) braucht Beschriftungen: Leg mindestens ein `text`-Element mit `an` an die Skizze, das Teile oder Achsen benennt."
                    .into(),
            );
        }
    }
    Ok(())
}

/// What KaTeX refuses for sure, checked before anything shows (K2): a `{` or `\left` or
/// `\begin{…}` not closed in order, a `^` or `_` with nothing after it, a `\` at the end. The
/// formula engine of the app (A3) sets it with KaTeX and catches the rest.
pub fn setzbar(feld: &str, formel: &str) -> Result<(), String> {
    let innen = formel
        .strip_prefix('$')
        .and_then(|r| r.strip_suffix('$'))
        .unwrap_or(formel);
    let nein = |grund: String| {
        Err(format!(
            "`{feld}` („{formel}“) lässt sich nicht setzen: {grund}. Nichts davon erscheint; schick die Formel berichtigt."
        ))
    };
    let offen_ohne = |o: &str| match o {
        "{" => "`{` ohne `}`".to_string(),
        "\\left" => "`\\left` ohne `\\right`".to_string(),
        u => format!("`\\begin{{{u}}}` ohne `\\end{{{u}}}`"),
    };
    let z: Vec<char> = innen.chars().collect();
    let mut offen: Vec<String> = Vec::new();
    let mut i = 0;
    while i < z.len() {
        let c = z[i];
        i += 1;
        match c {
            '\\' => {
                let start = i;
                while i < z.len() && z[i].is_ascii_alphabetic() {
                    i += 1;
                }
                if i == start {
                    // `\{`, `\\`, `\,` and the like: one character, escaped.
                    if i == z.len() {
                        return nein("`\\` am Ende".into());
                    }
                    i += 1;
                    continue;
                }
                let name: String = z[start..i].iter().collect();
                match name.as_str() {
                    "left" => offen.push("\\left".into()),
                    "right" => match offen.pop() {
                        Some(o) if o == "\\left" => {}
                        Some(o) => return nein(offen_ohne(&o)),
                        None => return nein("`\\right` ohne `\\left`".into()),
                    },
                    "begin" | "end" => {
                        while i < z.len() && z[i] == ' ' {
                            i += 1;
                        }
                        let ende = z[i.min(z.len())..].iter().position(|c| *c == '}');
                        let umgebung = match (z.get(i), ende) {
                            (Some('{'), Some(e)) if e > 1 => {
                                let u: String = z[i + 1..i + e].iter().collect();
                                i += e + 1;
                                u
                            }
                            _ => return nein(format!("`\\{name}` ohne `{{Umgebung}}`")),
                        };
                        if name == "begin" {
                            offen.push(umgebung);
                        } else {
                            match offen.pop() {
                                Some(o) if o == umgebung => {}
                                Some(o) => return nein(offen_ohne(&o)),
                                None => {
                                    return nein(format!(
                                        "`\\end{{{umgebung}}}` ohne `\\begin{{{umgebung}}}`"
                                    ))
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            '{' => offen.push("{".into()),
            '}' => match offen.pop() {
                Some(o) if o == "{" => {}
                Some(o) => return nein(offen_ohne(&o)),
                None => return nein("`}` ohne `{`".into()),
            },
            '^' | '_'
                if z[i..]
                    .iter()
                    .find(|c| !c.is_whitespace())
                    .is_none_or(|n| "}^_&".contains(*n)) =>
            {
                return nein(format!("`{c}` ohne etwas dahinter"));
            }
            _ => {}
        }
    }
    match offen.last() {
        Some(o) => nein(offen_ohne(o)),
        None => Ok(()),
    }
}

/// Leading relation sign in `rechts` (e.g. `"$= 4$"` -> `("=", "$4$")`), ignoring `\left` etc.
fn fuehrendes_zeichen(rechts: &str) -> Option<(&'static str, String)> {
    let trim = rechts.trim();
    let (war_dollar, ohne) = match trim.strip_prefix('$').and_then(|r| r.strip_suffix('$')) {
        Some(i) => (true, i.trim_start()),
        None => (false, trim.trim_start_matches('$').trim_start()),
    };
    let z = ZEICHEN.iter().find(|z| {
        ohne.strip_prefix(**z).is_some_and(|rest| {
            // `\le` is not the start of `\left`.
            !z.starts_with('\\') || !rest.starts_with(|c: char| c.is_ascii_alphabetic())
        })
    })?;
    let rest = ohne.strip_prefix(*z)?.trim();
    let neu_rechts = if war_dollar {
        format!("${rest}$")
    } else {
        rest.to_string()
    };
    Some((*z, neu_rechts))
}

/// `rechts` that starts with a sign shows two signs („F = ≈ 2,3“): the sign is `zeichen`.
/// Checked only in a block, so a tile already written still reads.
fn zeichen_vorn(feld: &str, rechts: &str) -> Result<(), String> {
    match fuehrendes_zeichen(rechts) {
        Some((z, _)) => Err(format!(
            "`{feld}` beginnt mit „{z}“: Das Zeichen zwischen den Seiten steht in `zeichen` (ohne: `=`), nicht in `rechts`."
        )),
        None => Ok(()),
    }
}

/// The block of `brett_block` from its JSON; a refusal names the step and the field.
pub fn aus_json(b: &Map<String, Value>) -> Result<Block, String> {
    let felder = [
        "id",
        "thema",
        "kacheln",
        "schritte",
        "art",
        "genauigkeit",
        "quelle",
    ];
    let fehler = match kacheln::mit_feld::<Block>(b, &felder) {
        Ok(block) => return Ok(block),
        Err(f) => f,
    };
    let schritte = b.get("schritte").and_then(Value::as_array);
    for (i, s) in schritte.into_iter().flatten().enumerate() {
        if let Some(Err(f)) = s.as_object().map(|s| {
            let felder = ["kachel", "zeile", "satz", "zeiger", "teil"];
            kacheln::mit_feld::<BlockSchritt>(s, &felder)
        }) {
            return Err(match f.strip_prefix('`') {
                Some(r) => format!("`schritte[{i}].{r}"),
                None => format!("`schritte[{i}]`: {f}"),
            });
        }
    }
    Err(fehler)
}

/// A right call of `brett_block`, for its schema and the message when `block.art` is missing.
pub const BEISPIEL: &str = r#"{"block": {"thema": "Gauß für eine Punktladung", "art": "rechnen", "schritte": [{"kachel": 1, "zeile": 0, "teil": "start", "satz": "Wir starten beim Gesetz von Gauß."}]}, "elemente": [{"art": "rechnung", "zeilen": [{"links": "$\\oint \\vec E\\cdot d\\vec A$", "rechts": "$\\dfrac{Q}{\\varepsilon_0}$", "herkunft": {"pdf": "Skript.pdf", "seite": 12, "abschnitt": "Gaußsches Gesetz"}}, {"links": "$\\htmlClass{t-e}{E}\\cdot 4\\pi r^2$", "rechts": "$\\dfrac{Q}{\\varepsilon_0}$", "warum": "Kugelfläche", "herkunft": "hergeleitet"}]}], "weitere_schritte": [{"kachel": 1, "zeile": 1, "teil": "ergebnis", "satz": "Auf der Kugel ist E überall gleich groß.", "zeiger": [{"art": "kreis", "stelle": {"kachel": 1, "zeile": 1, "marke": "t-e"}}]}]}"#;

/// Fields of the block that have no meaning outside it in a call of `brett_block`.
pub const BLOCK_FELDER: &[&str] = &["art", "genauigkeit", "quelle", "schritte"];

/// What `block.art` says when no kind fits; the block is then stored without one.
pub const FREI: &str = "frei";

/// Joins the two lists before resolving tile numbers and checking the whole block.
pub(super) fn weitere_schritte_anhaengen(aufruf: &mut Map<String, Value>) -> Result<(), String> {
    let Some(weitere) = aufruf.remove("weitere_schritte") else {
        return Ok(());
    };
    let Value::Array(weitere) = weitere else {
        return Err("`weitere_schritte` muss eine Liste sein.".into());
    };
    let schritte = aufruf
        .get_mut("block")
        .and_then(|b| b.get_mut("schritte"))
        .and_then(Value::as_array_mut)
        .ok_or("`block.schritte` muss eine Liste mit dem ersten Schritt sein.")?;
    schritte.extend(weitere);
    Ok(())
}

/// Sets a call of `brett_block` right where its meaning is clear, before anything is checked (code
/// before AI, Z1: 61 of 114 calls were refused, each costing a round). A new block needs
/// `block.art`: the kind is the tutor's to name, `frei` when none fits.
pub fn richte_aufruf(aufruf: &mut Map<String, Value>) -> Result<(), String> {
    // The block's own fields written outside it (0.8, S5); what the block has itself stays.
    for k in BLOCK_FELDER {
        if let Some(v) = aufruf.remove(*k) {
            let b = aufruf
                .entry("block")
                .or_insert_with(|| Value::Object(Map::new()));
            if let Value::Object(b) = b {
                b.entry(*k).or_insert(v);
            }
        }
    }
    weitere_schritte_anhaengen(aufruf)?;
    // The topic of the block written outside, where only an ID of the vault belongs.
    if let Some(Value::String(t)) = aufruf.get("thema") {
        if t.trim().parse::<Id>().is_err() {
            let t = t.clone();
            aufruf.remove("thema");
            if let Some(Value::Object(b)) = aufruf.get_mut("block") {
                b.entry("thema").or_insert(t.into());
            }
        }
    }
    // FW1: a line he talks about is shown in orange; `farbe` without a colour takes it.
    if let Some(schritte) = aufruf
        .get_mut("block")
        .and_then(|b| b.get_mut("schritte"))
        .and_then(Value::as_array_mut)
    {
        for z in schritte
            .iter_mut()
            .filter_map(|s| s.get_mut("zeiger").and_then(Value::as_array_mut))
            .flatten()
            .filter_map(Value::as_object_mut)
        {
            if z.get("art").and_then(Value::as_str) == Some("farbe") {
                z.entry("farbe").or_insert("orange".into());
            }
        }
    }
    let neu = aufruf
        .get("elemente")
        .and_then(Value::as_array)
        .is_some_and(|e| !e.is_empty());
    if let Some(Value::Object(b)) = aufruf.get_mut("block") {
        match b.get("art") {
            Some(Value::String(a)) if a == FREI => {
                b.remove("art");
            }
            None | Some(Value::Null) if neu => {
                return Err(format!(
                    "`block.art` fehlt: Ein neuer Block nennt seine Erklär-Art aus dem Katalog, `{FREI}`, wenn keine passt. Richtig ist etwa: {BEISPIEL}"
                ));
            }
            _ => {}
        }
    }
    // 0.8.9, R2: the sketches drawn from `skizze` overlapped; the HTML tile ran smoothly.
    let elemente = aufruf.get("elemente").and_then(Value::as_array);
    if let Some(i) = elemente
        .into_iter()
        .flatten()
        .position(|el| el.get("art").and_then(Value::as_str) == Some("skizze"))
    {
        return Err(format!(
            "`elemente[{i}]`: Das Element `skizze` gibt es nicht mehr. Eine Skizze ist eine HTML-Kachel: eine Kachel-Vorlage oder `kachel_bauen` (SVG, Beschriftungen frei, Formeln in KaTeX)."
        ));
    }
    let elemente = aufruf.get_mut("elemente").and_then(Value::as_array_mut);
    for el in elemente
        .into_iter()
        .flatten()
        .filter_map(Value::as_object_mut)
    {
        let art = el.get("art").and_then(Value::as_str).unwrap_or_default();
        if art == "rechnung" {
            if let Some(zeilen) = el.get_mut("zeilen").and_then(Value::as_array_mut) {
                for z in zeilen.iter_mut().filter_map(Value::as_object_mut) {
                    if z.get("zeichen").is_some_and(|v| !v.is_null()) {
                        continue;
                    }
                    let Some(r) = z.get("rechts").and_then(Value::as_str) else {
                        continue;
                    };
                    if let Some((op, rest)) = fuehrendes_zeichen(r) {
                        if !rest.trim_matches('$').trim().is_empty() {
                            z.insert("zeichen".into(), op.into());
                            z.insert("rechts".into(), rest.into());
                        }
                    }
                }
            }
            continue;
        }
        if !matches!(art, "formel" | "zeile") {
            continue;
        }
        let Some(f) = el.get("formel").and_then(Value::as_str) else {
            continue;
        };
        let f = als_eine_formel(f);
        // Marks stand only in a line: the app sets a `formel` with nothing trusted.
        if art == "formel" && f.contains("\\htmlClass{t-") {
            let kuerzel = format!("f-{}", Id::new().to_string().to_ascii_lowercase());
            el.insert("art".into(), "zeile".into());
            el.insert("rechnung".into(), kuerzel.into());
        }
        el.insert("formel".into(), f.into());
    }
    let aendere = aufruf.get_mut("aendere").and_then(Value::as_array_mut);
    for a in aendere.into_iter().flatten() {
        if let Some(Value::String(f)) = a.pointer_mut("/felder/formel") {
            *f = als_eine_formel(f);
        }
    }
    // After the marks: a formula with marks became a `zeile` above and stays single.
    super::sammeln::formeln_sammeln(aufruf);
    Ok(())
}

/// One formula `$…$` from what clearly means one: `$$…$$`, `\[…\]`, a bare formula, several
/// `$…$` with only a space, a comma or a `\quad` between (set side by side). Anything else comes
/// back as it was, for the check to refuse with the right way.
pub fn als_eine_formel(s: &str) -> String {
    let t = s.trim();
    let t = match t.strip_prefix("\\[").and_then(|r| r.strip_suffix("\\]")) {
        Some(innen) => format!("${}$", innen.trim()),
        None if !t.contains('$') => format!("${t}$"),
        // `\$` is a dollar sign in the formula, `$$` would then be cut wrongly.
        None if !t.contains("\\$") => t.replace("$$", "$"),
        None => return s.to_string(),
    };
    let teile: Vec<&str> = t.split('$').collect();
    // Even parts are between the formulas; the first and last must be empty.
    let zwischen: Vec<&str> = teile.iter().step_by(2).map(|z| z.trim()).collect();
    let formeln: Vec<&str> = teile.iter().skip(1).step_by(2).map(|f| f.trim()).collect();
    let klar = teile.len() >= 3
        && teile.len() % 2 == 1
        && zwischen[0].is_empty()
        && zwischen[zwischen.len() - 1].is_empty()
        && zwischen
            .iter()
            .all(|z| matches!(*z, "" | "," | ";" | "\\quad" | "\\qquad"));
    if !klar {
        return s.to_string();
    }
    let mut aus = formeln[0].to_string();
    for (z, f) in zwischen[1..].iter().zip(&formeln[1..]) {
        let z = if z.starts_with('\\') {
            (*z).to_string()
        } else {
            format!("{z}\\quad")
        };
        aus.push_str(&format!("{z} {f}"));
    }
    format!("${aus}$")
}

/// The formulas of a tile, by field: what [`setzbar`] checks.
fn formeln(el: &Map<String, Value>) -> Vec<(String, &str)> {
    match el.get("art").and_then(Value::as_str) {
        Some("formel" | "zeile") if el.get("zeilen").is_none() => el
            .get("formel")
            .and_then(Value::as_str)
            .map(|f| ("formel".to_string(), f))
            .into_iter()
            .collect(),
        // The rows of a `formel` (FG1).
        Some("formel") => el
            .get("zeilen")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
            .filter_map(|(i, z)| {
                z.get("formel")
                    .and_then(Value::as_str)
                    .map(|f| (format!("zeilen[{i}].formel"), f))
            })
            .collect(),
        Some("rechnung") => el
            .get("zeilen")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
            .flat_map(|(i, z)| {
                ["links", "rechts"].into_iter().filter_map(move |s| {
                    z.get(s)
                        .and_then(Value::as_str)
                        .map(|f| (format!("zeilen[{i}].{s}"), f))
                })
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// Checks a place against what lies on the board.
/// A `regler` names a slider of its graph and a value inside its range; no other sign has either.
fn pruefe_regler(stand: &BrettStand, feld: &str, z: &Zeiger) -> Result<(), String> {
    if z.art != ZeigerArt::Regler {
        if z.regler.is_some() || z.wert.is_some() {
            return Err(format!(
                "`{feld}`: `regler` und `wert` gibt es nur bei der Art `regler`."
            ));
        }
        return Ok(());
    }
    let (Some(name), Some(wert)) = (&z.regler, z.wert) else {
        return Err(format!(
            "`{feld}`: Ein `regler` braucht `regler` (Name des Reglers) und `wert`."
        ));
    };
    let el = liegt(stand, feld, &z.stelle.kachel)?;
    let r = el
        .get("regler")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|r| r["name"].as_str() == Some(name.as_str()));
    let Some(r) = r.filter(|_| el.get("art").and_then(Value::as_str) == Some("graph")) else {
        return Err(format!(
            "`{feld}`: Die Kachel {} ist kein `graph` mit dem Regler `{name}`.",
            z.stelle.kachel
        ));
    };
    let (von, bis) = (
        r["von"].as_f64().unwrap_or(f64::NAN),
        r["bis"].as_f64().unwrap_or(f64::NAN),
    );
    if !(wert.is_finite() && wert >= von && wert <= bis) {
        return Err(format!(
            "`{feld}.wert` liegt zwischen {von} und {bis} (Regler `{name}`)."
        ));
    }
    Ok(())
}

pub fn pruefe_stelle(stand: &BrettStand, feld: &str, s: &Stelle) -> Result<(), String> {
    let el = liegt(stand, feld, &s.kachel)?;
    let art = el["art"].as_str().unwrap_or_default();
    // T6n: the lines of a solution sheet live in its own file; the core counts them for the order
    // (`uebung::zeitdruck_weg`), and the app finds line n top to bottom.
    if let Some(z) = s.zeile.filter(|_| art != "loesungsblatt") {
        match zeilen_von(el) {
            Some(n) if z < n => {}
            Some(n) => {
                return Err(format!(
                    "`{feld}.zeile` ist {z}, die Kachel hat {n} Zeilen (gezählt ab 0)."
                ))
            }
            None => {
                return Err(format!(
                    "`{feld}.zeile` gibt es nur bei `rechnung`, `tabelle` und `formel` mit `zeilen`, nicht bei `{art}`. Lass `zeile` weg, dann gilt die ganze Kachel."
                ))
            }
        }
    }
    if let Some(m) = &s.marke {
        if !matches!(art, "rechnung" | "zeile") || !m.strip_prefix("t-").is_some_and(name_zeichen) {
            return Err(format!(
                "`{feld}.marke` ist `t-<name>` (a-z, 0-9, -) und nennt einen Term einer `rechnung` oder `zeile`."
            ));
        }
        // A mark that is not there draws the circle around the whole line (Gesamtblick 0.6, 3 f).
        let zeile = s.zeile.map(|z| format!("zeilen[{z}]."));
        let marken: Vec<&str> = formeln(el)
            .into_iter()
            .filter(|(f, _)| zeile.as_ref().is_none_or(|z| f.starts_with(z)))
            .flat_map(|(_, f)| f.split("\\htmlClass{").skip(1))
            .filter_map(|r| r.split('}').next())
            .filter(|n| n.starts_with("t-"))
            .collect();
        if !marken.contains(&m.as_str()) {
            let wo = s
                .zeile
                .map_or("der Kachel".into(), |z| format!("Zeile {z}"));
            let da = match marken.is_empty() {
                true => "keine".to_string(),
                false => marken.join(", "),
            };
            return Err(format!(
                "`{feld}.marke` {m} steht nicht in {wo} (dort: {da}). Setz sie in der Formel mit `\\htmlClass{{{m}}}{{…}}`."
            ));
        }
    }
    if let Some(p) = &s.punkt {
        let n = if art == "dreid" { 3 } else { 2 };
        if p.len() != n || p.iter().any(|v| !v.is_finite()) {
            return Err(format!("`{feld}.punkt` hat bei `{art}` genau {n} Zahlen."));
        }
    }
    Ok(())
}

fn liegt<'a>(
    stand: &'a BrettStand,
    feld: &str,
    id: &str,
) -> Result<&'a Map<String, Value>, String> {
    stand
        .elemente
        .iter()
        .map(|l| &l.element)
        .find(|e| e.get("id").and_then(Value::as_str) == Some(id))
        .ok_or_else(|| format!("`{feld}`: Die Kachel {id} liegt nicht auf dem Whiteboard. Nimm eine ID aus `brett_lesen` oder der Antwort, die sie gelegt hat."))
}

/// The form of a [`Quelle`]: it names a file, by `datei` or `pdf`.
pub fn pruefe_quelle(feld: &str, q: &Quelle) -> Result<(), String> {
    if q.datei.is_none() && q.pdf.is_none() {
        return Err(format!(
            "`{feld}` nennt die Datei: `datei` (feste Kennung) oder `pdf` (ID einer Quelle oder Pfad)."
        ));
    }
    if q.datei.as_ref().is_some_and(|d| d.parse::<Id>().is_err()) {
        return Err(format!("`{feld}.datei` ist eine ID (ULID)."));
    }
    if let Some(p) = &q.pdf {
        if p.parse::<Id>().is_err() && !crate::pdf::gueltige_quelle(p) {
            return Err(format!(
                "`{feld}.pdf` ist die ID einer Quelle oder ein PDF-Pfad wie `Optik/Skript.pdf`."
            ));
        }
    }
    if q.seite == Some(0) {
        return Err(format!("`{feld}.seite` ist eine ganze Zahl ab 1."));
    }
    if let Some(a) = &q.abschnitt {
        laenge(&format!("{feld}.abschnitt"), a, 1, MAX_TITEL)?;
        if a.contains(['\n', '\r']) {
            return Err(format!("`{feld}.abschnitt` ist eine Zeile."));
        }
    }
    if let Some(b) = &q.bereich {
        if q.seite.is_none() {
            return Err(format!("`{feld}.bereich` braucht die `seite` dazu."));
        }
        if !b.auf_seite() {
            return Err(format!(
                "`{feld}.bereich` liegt auf der Seite: `x`, `y`, `b`, `h` als Anteile von 0 bis 1."
            ));
        }
    }
    Ok(())
}

/// Kinds of tile that run by themselves: the `animation` of a `bewegung` is one of them.
const LAEUFT: &[&str] = &["applet", "tafel"];
/// Kinds of tile that show an interactive 3D view (`was_ist_das` step `dreid`).
const DREID_ARTEN: &[&str] = &["dreid", "tafel", "applet"];

/// Checks a block against the board its tiles lie on; the message names the step and the field,
/// so the tutor can correct exactly that.
pub fn pruefe(stand: &BrettStand, block: &Block) -> Result<(), String> {
    if block.id.parse::<Id>().is_err() {
        return Err(format!("`id` „{}“ ist keine ULID.", block.id));
    }
    if let Some(t) = &block.thema {
        laenge("thema", t, 1, MAX_TITEL)?;
        if t.contains(['\n', '\r']) {
            return Err("`thema` ist eine Zeile.".into());
        }
    }
    for (i, k) in block.kacheln.iter().enumerate() {
        let el = liegt(stand, "kacheln", k)?;
        if block.kacheln[..i].contains(k) {
            return Err(format!("`kacheln` nennt {k} zweimal."));
        }
        for (feld, f) in formeln(el) {
            setzbar(&format!("{k}.{feld}"), f)?;
            if feld.ends_with(".rechts") {
                zeichen_vorn(&format!("{k}.{feld}"), f)?;
            }
        }
        super::kacheln::namen(k, el)?;
        super::formel::pruefe(k, el)?;
    }
    if !(1..=MAX_SCHRITTE).contains(&block.schritte.len()) {
        return Err(format!(
            "`schritte` hat {} Schritte, erlaubt sind 1 bis {MAX_SCHRITTE}.",
            block.schritte.len()
        ));
    }
    let teile: Vec<Option<&str>> = block.schritte.iter().map(|s| s.teil.as_deref()).collect();
    match block.art {
        Some(art) => arten::pruefe_teile(art, block.genauigkeit, &teile)?,
        None => {
            if let Some(i) = teile.iter().position(Option::is_some) {
                return Err(format!(
                    "`schritte[{i}].teil` gibt es nur in einem Block mit `art`."
                ));
            }
            arten::pruefe_kurz(block.genauigkeit, teile.len(), arten::MAX_KURZ)?;
        }
    }
    // What moves runs by itself (Z1d, point 23: the subscription showed a standing wave as a graph
    // with a slider `t`, and nothing moved).
    if block.art == Some(ErklaerArt::Bewegung) {
        for (i, s) in block.schritte.iter().enumerate() {
            let el = liegt(stand, &format!("schritte[{i}].kachel"), &s.kachel)?;
            let art = el.get("art").and_then(Value::as_str).unwrap_or_default();
            if s.teil.as_deref() == Some("animation") && !LAEUFT.contains(&art) {
                return Err(format!(
                    "`schritte[{i}]`: Die `animation` läuft von selbst, auf einem {}; ein {art} bewegt sich nicht.",
                    LAEUFT.join(" oder ")
                ));
            }
        }
    }
    // Z3-K, test points 15 & 23: `was_ist_das` step `dreid` must actually show a 3D tile.
    if block.art == Some(ErklaerArt::WasIstDas) {
        for (i, s) in block.schritte.iter().enumerate() {
            let el = liegt(stand, &format!("schritte[{i}].kachel"), &s.kachel)?;
            let art = el.get("art").and_then(Value::as_str).unwrap_or_default();
            if s.teil.as_deref() == Some("dreid") && !DREID_ARTEN.contains(&art) {
                return Err(format!(
                    "`schritte[{i}]`: Der Teil `dreid` braucht eine `dreid`-Kachel (oder `tafel`/`applet`), nicht `{art}`."
                ));
            }
        }
    }
    // Z3-K, test point 17: `zusammenhang` needs lasting arrows (`verbinde`), not only fleeting pointers.
    if block.art == Some(ErklaerArt::Zusammenhang) {
        let im_block = |id: &String| {
            block.kacheln.contains(id) || block.schritte.iter().any(|s| &s.kachel == id)
        };
        let hat_verbindung = stand
            .verbindungen
            .iter()
            .any(|v| im_block(&v.von) || im_block(&v.nach));
        if !hat_verbindung {
            return Err(
                "Bei `zusammenhang` braucht jede Verbindung einen bleibenden Pfeil in `verbinde` \
                 (mit `von`, `nach` und `text`); ein `zeiger` vom Typ `pfeil` verschwindet nach dem Abspielen wieder."
                    .into(),
            );
        }
    }
    if let Some(q) = &block.quelle {
        pruefe_quelle("quelle", q)?;
    }
    for (i, s) in block.schritte.iter().enumerate() {
        let feld = format!("schritte[{i}]");
        let ort = Stelle {
            kachel: s.kachel.clone(),
            zeile: s.zeile,
            marke: None,
            punkt: None,
        };
        pruefe_stelle(stand, &feld, &ort)?;
        if let Some(satz) = &s.satz {
            sprechbar(&format!("{feld}.satz"), satz)?;
            if s.zeiger.iter().any(|z| z.art == ZeigerArt::Regler)
                && crate::erklaer::satz_fordert_regler_auf(satz)
            {
                return Err(format!(
                    "`{feld}`: Der Satz fordert den Nutzer zum Verstellen auf, setzt aber im selben Schritt einen `regler`-Zeiger. Trenne beides: ohne `regler` warten oder in der Ich-Form ankündigen („Ich stelle den Regler jetzt auf …“)."
                ));
            }
        }
        if s.zeiger.len() > MAX_ZEIGER {
            return Err(format!(
                "`{feld}.zeiger` hat {} Zeiger, erlaubt sind höchstens {MAX_ZEIGER}.",
                s.zeiger.len()
            ));
        }
        // FW1: he circled everything over everything. A circle names one place inside a tile, one
        // per step; a line he talks about is shown with `farbe` (orange), not ringed.
        if s.zeiger
            .iter()
            .filter(|z| z.art == ZeigerArt::Kreis)
            .count()
            > 1
        {
            return Err(format!(
                "`{feld}.zeiger`: Höchstens ein `kreis` je Schritt. Zeig eine Zeile mit `farbe` und `zeile`; \
                 den Rest zeigst du im nächsten Schritt."
            ));
        }
        for (j, z) in s.zeiger.iter().enumerate() {
            let feld = format!("{feld}.zeiger[{j}]");
            if z.art == ZeigerArt::Kreis
                && z.stelle.zeile.is_none()
                && z.stelle.marke.is_none()
                && z.stelle.punkt.is_none()
            {
                return Err(format!(
                    "`{feld}`: Ein `kreis` braucht `zeile`, `marke` oder `punkt`, nie die ganze Kachel. \
                     Für eine Zeile nimm `farbe` mit `zeile`."
                ));
            }
            pruefe_stelle(stand, &format!("{feld}.stelle"), &z.stelle)?;
            match (&z.nach, z.art) {
                (Some(n), ZeigerArt::Pfeil) => pruefe_stelle(stand, &format!("{feld}.nach"), n)?,
                (None, ZeigerArt::Pfeil) => {
                    return Err(format!("`{feld}`: Ein `pfeil` braucht `nach`."))
                }
                (Some(_), _) => return Err(format!("`{feld}.nach` gibt es nur bei `pfeil`.")),
                (None, _) => {}
            }
            pruefe_regler(stand, &feld, z)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::{stand, BrettKopf, LogZeile};
    use super::*;

    const RECHNUNG: &str = "01M75B3A1RF5KZNWJ47TAN9ZT2";
    const GRAPH: &str = "01M75B3B104MNPZX45HY43KWJR";
    const BLOCK: &str = "01M75B3C08P1XPA7Z3DJ8FSSZ5";

    fn brett() -> BrettStand {
        let kacheln = [
            json!({"art": "rechnung", "id": RECHNUNG, "x": 0, "y": 0, "zeilen": [
                {"herkunft": "hergeleitet", "links": "$\\oint \\vec E\\cdot d\\vec A$", "rechts": "$\\frac{Q}{\\varepsilon_0}$"},
                {"herkunft": "hergeleitet", "links": "$\\htmlClass{t-e}{E}\\cdot 4\\pi r^2$", "rechts": "$\\frac{Q}{\\varepsilon_0}$", "warum": "Kugelfläche"},
            ]}),
            json!({"art": "graph", "id": GRAPH, "x": 50, "y": 0, "b": 40, "h": 30,
                "funktionen": [{"ausdruck": "Q/r^2"}], "variable": "r",
                "regler": [{"name": "Q", "von": 1, "bis": 3, "wert": 1}],
                "x_achse": {"von": 0, "bis": 4, "name": "r", "einheit": "m"},
                "y_achse": {"von": 0, "bis": 4, "name": "E"}}),
        ];
        let zeilen: Vec<LogZeile> = kacheln
            .iter()
            .enumerate()
            .map(|(i, el)| LogZeile {
                datei: "pc-2026-11.jsonl".into(),
                zeile: i + 1,
                text: json!({"art": "brett_lege", "element": el, "wer": "tutor",
                    "t": format!("2026-11-14T10:00:0{i}+01:00")})
                .to_string(),
            })
            .collect();
        let st = stand(
            &BrettKopf {
                id: Id::new().to_string(),
                titel: "Gauß".into(),
                fach: None,
                thema: None,
                lektion: None,
                cortex: None,
                begleit: None,
                ordner: String::new(),
            },
            &zeilen,
        );
        assert_eq!(st.gemeldet, vec![], "both tiles pass the rules");
        st
    }

    #[test]
    fn the_animation_of_a_motion_runs_by_itself() {
        let applet = Id::new().to_string();
        let mut st = brett();
        let el = json!({"art": "applet", "id": applet, "x": 0, "y": 40, "b": 40, "h": 30, "ziel": "welle"});
        st.elemente.push(super::super::Liegend {
            element: el.as_object().unwrap().clone(),
            ..st.elemente[0].clone()
        });
        let welle = |kachel: &str| -> Block {
            serde_json::from_value(json!({
                "id": BLOCK, "kacheln": [GRAPH, applet], "art": "bewegung",
                "schritte": [{"kachel": GRAPH, "teil": "standbild"}, {"kachel": kachel, "teil": "animation"}],
            }))
            .unwrap()
        };
        let f = pruefe(&st, &welle(GRAPH)).unwrap_err();
        assert!(f.contains("schritte[1]") && f.contains("applet"), "{f}");
        assert_eq!(pruefe(&st, &welle(&applet)), Ok(()));
        // The standing wave of the subscription: a graph with a slider, no `animation` at all.
        let abo: Block = serde_json::from_value(json!({
            "id": BLOCK, "kacheln": [GRAPH], "art": "bewegung",
            "schritte": [{"kachel": GRAPH, "teil": "standbild"}, {"kachel": GRAPH, "teil": "regler"}],
        }))
        .unwrap();
        let f = pruefe(&st, &abo).unwrap_err();
        assert!(f.contains("`animation`"), "{f}");
    }

    #[test]
    fn was_ist_das_dreid_step_needs_a_3d_tile_and_zusammenhang_needs_lasting_arrows() {
        let mut st = brett();
        let klein = Id::new().to_string();
        let gross = Id::new().to_string();
        for (id, b, h) in [(&klein, 16, 16), (&gross, 36, 36)] {
            let el = json!({"art": "dreid", "id": id, "x": 0, "y": 40, "b": b, "h": h,
                "koerper": [{"form": "kugel", "ort": [0, 0, 0], "mass": [1, 1, 1]}]});
            st.elemente.push(super::super::Liegend {
                element: el.as_object().unwrap().clone(),
                ..st.elemente[0].clone()
            });
        }
        let wid = |kachel: &str| -> Block {
            serde_json::from_value(json!({
                "id": BLOCK, "kacheln": [GRAPH, kachel], "art": "was_ist_das",
                "schritte": [
                    {"kachel": GRAPH, "teil": "skizze"},
                    {"kachel": kachel, "teil": "dreid"},
                    {"kachel": kachel, "teil": "veraendern"},
                ],
            }))
            .unwrap()
        };
        // Older 3D tiles already lying on a 0.6 board may still be pointed to (size is checked on lay).
        assert_eq!(pruefe(&st, &wid(&klein)), Ok(()));
        assert!(pruefe(&st, &wid(RECHNUNG))
            .unwrap_err()
            .contains("braucht eine `dreid`-Kachel"));
        assert_eq!(pruefe(&st, &wid(&gross)), Ok(()));

        // Zusammenhang without lasting `verbinde` connection is refused (Z3-K, point 17).
        let zus: Block = serde_json::from_value(json!({
            "id": BLOCK, "kacheln": [RECHNUNG, GRAPH], "art": "zusammenhang",
            "schritte": [
                {"kachel": RECHNUNG, "teil": "kachel"},
                {"kachel": GRAPH, "teil": "pfeil"},
                {"kachel": GRAPH, "teil": "muster"},
            ],
        }))
        .unwrap();
        assert!(pruefe(&st, &zus).unwrap_err().contains("`verbinde`"));
        // Also when connecting two already-placed tiles without any new elements (`kacheln: []`).
        let zus_alt: Block = serde_json::from_value(json!({
            "id": BLOCK, "kacheln": [], "art": "zusammenhang",
            "schritte": [
                {"kachel": RECHNUNG, "teil": "kachel"},
                {"kachel": GRAPH, "teil": "pfeil"},
                {"kachel": GRAPH, "teil": "muster"},
            ],
        }))
        .unwrap();
        assert!(pruefe(&st, &zus_alt).unwrap_err().contains("`verbinde`"));
        st.verbindungen.push(super::super::Verbindung {
            id: Id::new().to_string(),
            von: RECHNUNG.into(),
            nach: GRAPH.into(),
            text: Some("S -> T".into()),
            richtung: None,
            seite: None,
            von_seite: None,
            farbe: None,
            wer: super::super::Wer::Tutor,
        });
        assert_eq!(pruefe(&st, &zus), Ok(()));
        assert_eq!(pruefe(&st, &zus_alt), Ok(()));
        // Connecting a new tile (`kacheln: [GRAPH]`) to an existing one (`RECHNUNG`) passes too.
        let zus_gemischt: Block = serde_json::from_value(json!({
            "id": BLOCK, "kacheln": [GRAPH], "art": "zusammenhang",
            "schritte": [
                {"kachel": GRAPH, "teil": "kachel"},
                {"kachel": GRAPH, "teil": "pfeil"},
                {"kachel": GRAPH, "teil": "muster"},
            ],
        }))
        .unwrap();
        assert_eq!(pruefe(&st, &zus_gemischt), Ok(()));
    }

    fn block(schritte: Value) -> Block {
        serde_json::from_value(json!({
            "id": BLOCK, "thema": "Gauß für eine Punktladung",
            "kacheln": [RECHNUNG, GRAPH], "schritte": schritte,
        }))
        .unwrap()
    }

    #[test]
    fn a_block_with_a_sentence_per_step_and_pointers_passes() {
        let b = block(json!([
            {"kachel": RECHNUNG, "zeile": 0, "satz": "Wir starten beim Gesetz von Gauß."},
            {"kachel": RECHNUNG, "zeile": 1, "satz": "Auf der Kugel ist E überall gleich groß.",
             "zeiger": [{"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 1, "marke": "t-e"}}]},
            {"kachel": GRAPH, "zeiger": [
                {"art": "pfeil", "stelle": {"kachel": RECHNUNG, "zeile": 1},
                 "nach": {"kachel": GRAPH, "punkt": [1, 1]}, "farbe": "orange"}]},
        ]));
        assert_eq!(pruefe(&brett(), &b), Ok(()));
        // Written back as it came: sorted keys, nothing empty.
        assert_eq!(
            serde_json::to_value(&b).unwrap()["schritte"][0],
            json!({"kachel": RECHNUNG, "satz": "Wir starten beim Gesetz von Gauß.", "zeile": 0})
        );
    }

    #[test]
    fn a_sentence_with_latex_is_refused_with_step_and_field() {
        for satz in [
            "Hier ist $E$.",
            "Also \\frac{Q}{r}.",
            "r^2 wächst",
            "E_0 bleibt",
            "a\nb",
            "",
        ] {
            let f = pruefe(
                &brett(),
                &block(json!([{"kachel": RECHNUNG, "satz": satz}])),
            );
            assert!(f.unwrap_err().contains("schritte[0].satz"), "{satz}");
        }
        assert!(sprechbar("satz", "Die Fläche ist vier Pi r Quadrat, also 12,5 m².").is_ok());
    }

    #[test]
    fn list_numbers_and_known_bad_words_are_said_right() {
        // #1334: the voice said „enstens“; list numbers reached it raw.
        assert_eq!(
            sprechtext("1. Die Kraft wirkt.\n 2. Sie zeigt nach außen."),
            "Als Erstes, Die Kraft wirkt. Zweitens, Sie zeigt nach außen."
        );
        assert_eq!(
            sprechtext("Erstens das Feld, erstens wichtig."),
            "Als Erstes das Feld, als Erstes wichtig."
        );
        // Only whole words, only at the start of a line, only 1 to 10.
        assert_eq!(sprechtext("Am 3. Dezember."), "Am 3. Dezember.");
        assert_eq!(sprechtext("11. Punkt"), "11. Punkt");
        assert_eq!(sprechtext("3.5 Meter"), "3.5 Meter");
        assert_eq!(sprechtext("Erstensfall"), "Erstensfall");
    }

    #[test]
    fn a_chat_answer_is_said_without_formula_signs() {
        let gesagt = sprechtext("Also gilt $E = \\frac{Q}{4\\pi r^2}$,\n und $$ $$ E_0 bleibt.");
        assert_eq!(
            gesagt,
            "Also gilt E gleich Q durch 4 Pi r hoch 2, und E0 bleibt."
        );
        assert_eq!(sprechbar("satz", &gesagt), Ok(()));
        assert_eq!(sprechtext("Nur Text."), "Nur Text.");
        assert_eq!(
            sprechtext("Also gilt $$\\frac{Q}{\\varepsilon_0}$$ für alle r."),
            "Also gilt Q durch Epsilon 0 für alle r."
        );
        // Simple formulas are spoken naturally, never with dollars or backslash commands.
        assert_eq!(
            sprechtext("Hier zeigt $\\vec E$ nach außen."),
            "Hier zeigt Vektor E nach außen."
        );
        assert_eq!(
            sprechtext("Das Feld $\\vec{B}$ steht senkrecht."),
            "Das Feld Vektor B steht senkrecht."
        );
        assert_eq!(
            sprechtext("Wellenlänge $\\lambda$ und $r$."),
            "Wellenlänge Lambda und r."
        );
        assert_eq!(
            sprechtext("Im Raum \\[E = m c^2\\] gilt das."),
            "Im Raum E gleich m c hoch 2 gilt das."
        );
        let roh = sprechtext("Ohne Dollar \\vec E und \\frac{a}{b}.");
        assert!(
            !roh.contains('$') && !roh.contains('\\') && !roh.contains("frac"),
            "{roh}"
        );
        assert!(roh.contains("Vektor E"), "{roh}");
    }

    #[test]
    fn a_sketch_without_any_text_label_is_refused() {
        let pfad = json!({"id": "p1", "art": "pfad", "b": 20, "h": 15, "d": "M0,0 L100,100"});
        let strich =
            json!({"id": "p2", "art": "pfad", "b": 20, "h": 15, "d": "M0,50 L100,50", "an": "p1"});
        let text =
            json!({"id": "t1", "art": "text", "text": "Spalt", "an": "p1", "punkt": [50, 20]});
        let p = pfad.as_object().unwrap();
        let s = strich.as_object().unwrap();
        let t = text.as_object().unwrap();
        assert!(pruefe_skizze(&[p, s])
            .unwrap_err()
            .contains("Beschriftungen"));
        assert_eq!(pruefe_skizze(&[p, s, t]), Ok(()));
        // A path attached to another element (not a root sketch) needs no own label.
        assert_eq!(pruefe_skizze(&[s]), Ok(()));
    }

    #[test]
    fn a_block_of_a_kind_names_the_part_of_every_step_in_the_fixed_order() {
        let mit = |art: Value, genau: Value, teile: &[Option<&str>]| {
            let schritte: Vec<Value> = teile
                .iter()
                .map(|t| json!({"kachel": RECHNUNG, "teil": t}))
                .collect();
            let b: Block = serde_json::from_value(json!({
                "id": BLOCK, "kacheln": [RECHNUNG], "schritte": schritte,
                "art": art, "genauigkeit": genau,
            }))
            .unwrap();
            pruefe(&brett(), &b)
        };
        let rechnen = json!("rechnen");
        let gut = [Some("start"), Some("kuerzen"), Some("ergebnis")];
        assert_eq!(mit(rechnen.clone(), json!("kurz"), &gut), Ok(()));
        let f = mit(
            rechnen.clone(),
            Value::Null,
            &[Some("ergebnis"), Some("start")],
        );
        assert!(f.unwrap_err().contains("schritte[1].teil"));
        let f = mit(rechnen, Value::Null, &[Some("start"), None]);
        assert!(f.unwrap_err().contains("schritte[1].teil` fehlt"));
        // A part without a kind would be played by nobody.
        let f = mit(Value::Null, Value::Null, &[Some("start")]);
        assert!(f.unwrap_err().contains("nur in einem Block mit `art`"));
        let f = mit(json!("formel_lesen"), json!("streng"), &[Some("formel")]);
        assert!(f.unwrap_err().contains("`gilt`"));
        // „kurz“ is short without a kind too (Z1d-K, test point 25).
        let f = mit(Value::Null, json!("kurz"), &[None; arten::MAX_KURZ + 1]);
        assert!(f.unwrap_err().contains("höchstens"));
        assert_eq!(
            mit(Value::Null, json!("kurz"), &[None; arten::MAX_KURZ]),
            Ok(())
        );
    }

    #[test]
    fn a_source_names_a_file_and_a_place_in_it() {
        let mit = |quelle: Value| {
            let mut b = block(json!([{"kachel": RECHNUNG}]));
            b.quelle = Some(serde_json::from_value(quelle).unwrap());
            pruefe(&brett(), &b)
        };
        let ganz = json!({"datei": BLOCK, "seite": 12, "abschnitt": "2.3 Gauß"});
        assert_eq!(mit(ganz), Ok(()));
        assert_eq!(mit(json!({"pdf": "Optik/Skript.pdf"})), Ok(()));
        for (quelle, feld) in [
            (json!({"seite": 3}), "`quelle` nennt die Datei"),
            (json!({"datei": "skript"}), "quelle.datei"),
            (json!({"pdf": "../x.pdf"}), "quelle.pdf"),
            (json!({"datei": BLOCK, "seite": 0}), "quelle.seite"),
            (
                json!({"datei": BLOCK, "abschnitt": "a\nb"}),
                "quelle.abschnitt",
            ),
        ] {
            assert!(mit(quelle).unwrap_err().contains(feld), "{feld}");
        }
        // A line written before 0.7 still reads, and a new block writes nothing empty.
        let alt = block(json!([{"kachel": RECHNUNG}]));
        assert_eq!((alt.art, alt.genauigkeit, &alt.quelle), (None, None, &None));
        assert!(serde_json::to_value(&alt).unwrap().get("art").is_none());
    }

    #[test]
    fn a_formula_katex_cannot_set_is_refused_before_it_shows() {
        for f in [
            "$\\frac{Q}{\\varepsilon_0$",
            "$Q}$",
            "$\\left( x$",
            "$x \\right)$",
            "$\\begin{pmatrix} a \\end{matrix}$",
            "$\\begin{pmatrix} a$",
            "$r^$",
            "$E_{}^{2}_$",
            "$x^ }$",
            "$a \\$",
            "${\\left( }\\right)$",
        ] {
            assert!(setzbar("formel", f).is_err(), "{f}");
        }
        for f in [
            "$\\oint \\vec E\\cdot d\\vec A$",
            "$\\left\\{ \\frac{a}{b} \\right.$",
            "$\\begin{pmatrix} a \\\\ b \\end{pmatrix}$",
            "$\\htmlClass{t-e}{E}\\cdot 4\\pi r^2$",
            "$x^{2}_i \\{ \\} \\$$",
        ] {
            assert_eq!(setzbar("formel", f), Ok(()), "{f}");
        }
        // A broken line of a tile in the block: the message names tile, field and formula.
        let mut st = brett();
        st.elemente[0].element["zeilen"][1]["rechts"] = json!("$\\frac{Q}{\\varepsilon_0$");
        let f = pruefe(&st, &block(json!([{"kachel": RECHNUNG, "zeile": 1}]))).unwrap_err();
        assert!(
            f.contains(RECHNUNG) && f.contains("zeilen[1].rechts") && f.contains("`{` ohne `}`"),
            "{f}"
        );
    }

    /// Gesamtblick 0.6, 4: „F = ≈ 2,3“ came from a sign in `rechts`.
    #[test]
    fn a_sign_at_the_start_of_the_right_side_is_refused_with_zeichen() {
        let schritte = json!([{"kachel": RECHNUNG, "zeile": 1}]);
        for (rechts, z) in [
            ("$\\approx 2{,}3\\,\\mathrm{N}$", "\\approx"),
            ("$ = 4$", "="),
            ("$<1$", "<"),
            ("$\\le 1$", "\\le"),
        ] {
            let mut st = brett();
            st.elemente[0].element["zeilen"][1]["rechts"] = json!(rechts);
            let f = pruefe(&st, &block(schritte.clone())).unwrap_err();
            assert!(
                f.contains("zeilen[1].rechts")
                    && f.contains(&format!("„{z}“"))
                    && f.contains("`zeichen`"),
                "{f}"
            );
        }
        for rechts in ["$\\left( a \\right)$", "$-1$", "$\\lambda$"] {
            let mut st = brett();
            st.elemente[0].element["zeilen"][1]["rechts"] = json!(rechts);
            assert_eq!(pruefe(&st, &block(schritte.clone())), Ok(()), "{rechts}");
        }
    }

    /// Gesamtblick 0.6, 8 a: „invalid type: integer `1`, expected string or map“ named no field.
    #[test]
    fn a_value_of_the_wrong_type_is_refused_with_its_field() {
        let el = |e: Value| {
            let mut m = e.as_object().unwrap().clone();
            m.insert("id".into(), json!(GRAPH));
            super::super::pruefe_element(&m).unwrap_err()
        };
        let f = el(json!({"art": "text", "x": 0, "y": 0, "text": "a", "groesse": 1}));
        assert!(f.contains("`groesse`: invalid type: integer `1`"), "{f}");
        let f = el(json!({"art": "text", "x": 0, "y": "oben", "text": "a"}));
        assert!(f.contains("`y`: "), "{f}");
        let f = el(json!({"art": "kasten", "x": 0, "y": 0, "b": 5, "h": 5, "titel": 3}));
        assert!(f.contains("`titel`: "), "{f}");
        let f = el(json!({"art": "rechnung", "x": 0, "y": 0, "zeilen": [{"links": "$a$"}]}));
        assert!(f.contains("`zeilen`: "), "{f}");

        let roh = |schritte: Value| {
            json!({"id": BLOCK, "kacheln": [RECHNUNG], "schritte": schritte})
                .as_object()
                .unwrap()
                .clone()
        };
        let f = aus_json(&roh(json!([{"kachel": RECHNUNG}, {"kachel": RECHNUNG,
            "zeiger": [{"art": "kreisel", "stelle": {"kachel": RECHNUNG}}]}])))
        .unwrap_err();
        assert!(
            f.starts_with("`schritte[1].zeiger`: unknown variant `kreisel`"),
            "{f}"
        );
        let f = aus_json(&roh(json!([{"kachel": RECHNUNG, "zeile": "1"}]))).unwrap_err();
        assert!(f.starts_with("`schritte[0].zeile`: "), "{f}");
        let f = aus_json(&roh(json!("alles"))).unwrap_err();
        assert!(f.starts_with("`schritte`: "), "{f}");
        assert!(aus_json(&roh(json!([{"kachel": RECHNUNG, "zeile": 1}]))).is_ok());
    }

    /// Test report 0.6, finding 8: „mach die Kurve rot“ with a guessed slider name was taken,
    /// and the tile showed „Unbekannter Name „omega““.
    #[test]
    fn a_curve_that_names_no_slider_of_its_tile_is_refused() {
        let schritte = json!([{"kachel": GRAPH}]);
        let mut st = brett();
        assert_eq!(pruefe(&st, &block(schritte.clone())), Ok(()));
        st.elemente[1].element["funktionen"] =
            json!([{"ausdruck": "2omega*sin(r) + pi*Q", "farbe": "rot"}]);
        let f = pruefe(&st, &block(schritte.clone())).unwrap_err();
        assert!(
            f.contains(GRAPH) && f.contains("funktionen[0].ausdruck") && f.contains("„omega“"),
            "{f}"
        );
        assert!(f.contains("Bekannt sind r, Q"), "{f}");
        // Exponent notation is a number, as the app reads it (review PR #625); a slider `e3` wins.
        st.elemente[1].element["funktionen"] = json!([{"ausdruck": "1e3*r + 2.5E-3*Q + 1e-3"}]);
        assert_eq!(pruefe(&st, &block(schritte.clone())), Ok(()));
        st.elemente[1].element["funktionen"] = json!([{"ausdruck": "2e3*r"}]);
        st.elemente[1].element["regler"][0]["name"] = json!("e3");
        assert_eq!(pruefe(&st, &block(schritte.clone())), Ok(()));
        st.elemente[1].element["funktionen"] = json!([{"ausdruck": "2E3*r"}]);
        assert_eq!(pruefe(&st, &block(schritte.clone())), Ok(()));
        // A slider `e` keeps `2e3` from being a number, so it names the unknown `e3`.
        st.elemente[1].element["funktionen"] = json!([{"ausdruck": "2e3*r"}]);
        st.elemente[1].element["regler"][0]["name"] = json!("e");
        let f = pruefe(&st, &block(schritte.clone())).unwrap_err();
        assert!(f.contains("„e3“"), "{f}");
        // A 3D field knows x, y, z and its sliders.
        let dreid = |feld: &str| {
            json!({"art": "dreid", "id": GRAPH, "x": 0, "y": 0, "b": 30, "h": 30,
                "feld": {"x": feld, "y": "y", "z": "0"},
                "regler": [{"name": "Q", "von": 0, "bis": 1, "wert": 1}]})
            .as_object()
            .unwrap()
            .clone()
        };
        st.elemente[1].element = dreid("Q*x/sqrt(x^2+y^2+z^2)");
        assert_eq!(pruefe(&st, &block(schritte.clone())), Ok(()));
        st.elemente[1].element = dreid("q*x");
        let f = pruefe(&st, &block(schritte)).unwrap_err();
        assert!(f.contains("feld.x") && f.contains("„q“"), "{f}");
    }

    #[test]
    fn steps_and_pointers_name_only_what_lies() {
        let nein = |schritte: Value, wort: &str| {
            let f = pruefe(&brett(), &block(schritte)).unwrap_err();
            assert!(f.contains(wort), "{f}");
        };
        nein(json!([]), "1 bis 50");
        nein(json!([{"kachel": BLOCK}]), "liegt nicht");
        // 0.8.9, N3: the refusal says where a lying ID comes from and how to mend a `zeile`.
        nein(json!([{"kachel": BLOCK}]), "`brett_lesen`");
        nein(json!([{"kachel": RECHNUNG, "zeile": 2}]), "2 Zeilen");
        nein(json!([{"kachel": GRAPH, "zeile": 0}]), "nur bei `rechnung`");
        nein(json!([{"kachel": GRAPH, "zeile": 0}]), "Lass `zeile` weg");
        let zeiger = |z: Value| json!([{"kachel": RECHNUNG, "zeiger": [z]}]);
        nein(
            zeiger(json!({"art": "pfeil", "stelle": {"kachel": RECHNUNG}})),
            "braucht `nach`",
        );
        // E4: a slider move names a slider of a graph and a value inside its range.
        let regler = |z: Value| pruefe(&brett(), &block(zeiger(z)));
        assert!(regler(
            json!({"art": "regler", "stelle": {"kachel": GRAPH}, "regler": "Q", "wert": 2.5})
        )
        .is_ok());
        assert!(
            regler(json!({"art": "zeigen", "stelle": {"kachel": RECHNUNG, "marke": "t-e"}}))
                .is_ok()
        );
        nein(
            zeiger(json!({"art": "regler", "stelle": {"kachel": GRAPH}, "regler": "Q"})),
            "braucht `regler`",
        );
        nein(
            zeiger(json!({"art": "regler", "stelle": {"kachel": GRAPH}, "regler": "k", "wert": 2})),
            "mit dem Regler `k`",
        );
        nein(
            zeiger(
                json!({"art": "regler", "stelle": {"kachel": RECHNUNG}, "regler": "Q", "wert": 2}),
            ),
            "kein `graph`",
        );
        nein(
            zeiger(json!({"art": "regler", "stelle": {"kachel": GRAPH}, "regler": "Q", "wert": 4})),
            "zwischen 1 und 3",
        );
        nein(
            zeiger(json!({"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 0}, "wert": 2})),
            "nur bei der Art `regler`",
        );
        // PRIO1-APPLET-REGIE (#3045): asking the learner to move the slider and moving it in the
        // same step is rejected; demonstrating in first person or waiting without `regler` passes.
        nein(
            json!([{"kachel": GRAPH, "satz": "Stell mal auf 2 oder 3.",
                "zeiger": [{"art": "regler", "stelle": {"kachel": GRAPH}, "regler": "Q", "wert": 2}]}]),
            "Ich-Form",
        );
        assert!(pruefe(
            &brett(),
            &block(json!([{"kachel": GRAPH,
                "satz": "Ich stelle den Regler jetzt auf 2 — siehst du, was passiert?",
                "zeiger": [{"art": "regler", "stelle": {"kachel": GRAPH}, "regler": "Q", "wert": 2}]}]))
        )
        .is_ok());
        assert!(pruefe(
            &brett(),
            &block(json!([{"kachel": GRAPH, "satz": "Stell mal auf 2 oder 3."}]))
        )
        .is_ok());
        nein(
            zeiger(
                json!({"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 0}, "nach": {"kachel": GRAPH}}),
            ),
            "nur bei `pfeil`",
        );
        nein(
            zeiger(json!({"art": "kreis", "stelle": {"kachel": GRAPH, "marke": "t-e"}})),
            "marke",
        );
        nein(
            zeiger(json!({"art": "kreis", "stelle": {"kachel": RECHNUNG, "marke": "E"}})),
            "marke",
        );
        nein(
            zeiger(json!({"art": "farbe", "stelle": {"kachel": GRAPH, "punkt": [1, 2, 3]}})),
            "genau 2",
        );
        // Gesamtblick 0.6, 3 f: a mark that is not in the line drew the circle around all of it.
        nein(
            zeiger(
                json!({"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 0, "marke": "t-e"}}),
            ),
            "steht nicht in Zeile 0 (dort: keine)",
        );
        nein(
            zeiger(json!({"art": "kreis", "stelle": {"kachel": RECHNUNG, "marke": "t-q"}})),
            "steht nicht in der Kachel (dort: t-e)",
        );
        // FW1: one circle per step, on a place inside a tile, never round the whole tile.
        nein(
            zeiger(json!({"art": "kreis", "stelle": {"kachel": RECHNUNG}})),
            "nie die ganze Kachel",
        );
        nein(
            json!([{"kachel": RECHNUNG, "zeiger": [
                {"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 0}},
                {"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 1}}]}]),
            "Höchstens ein `kreis`",
        );
        assert_eq!(
            pruefe(
                &brett(),
                &block(json!([{"kachel": RECHNUNG, "zeiger": [
                {"art": "kreis", "stelle": {"kachel": RECHNUNG, "zeile": 1, "marke": "t-e"}},
                {"art": "farbe", "stelle": {"kachel": RECHNUNG, "zeile": 0}, "farbe": "orange"}]}]))
            ),
            Ok(())
        );
        let mut b = block(json!([{"kachel": RECHNUNG}]));
        b.kacheln.push(RECHNUNG.into());
        assert!(pruefe(&brett(), &b).unwrap_err().contains("zweimal"));
        // An unknown field is a mistake of the writer, not something to pass on.
        assert!(serde_json::from_value::<Block>(
            json!({"id": BLOCK, "kacheln": [], "schritte": [], "tempo": 2})
        )
        .is_err());
    }

    fn gerichtet(aufruf: Value) -> Result<Value, String> {
        let mut m = aufruf.as_object().unwrap().clone();
        richte_aufruf(&mut m).map(|()| Value::Object(m))
    }

    /// Z1 (ergänzt, 1): Sonnet left `art` out in 7 of 10 blocks, Opus in 4, since it was free.
    #[test]
    fn a_block_with_new_tiles_names_its_kind_or_frei() {
        let neu = json!([{"art": "formel", "formel": "$E$"}]);
        let f = gerichtet(json!({"elemente": neu, "block": {"schritte": [{"kachel": 1}]}}));
        let f = f.unwrap_err();
        assert!(
            f.contains("`block.art` fehlt") && f.contains("`frei`"),
            "{f}"
        );
        assert!(f.contains("\"art\": \"rechnen\""), "an example: {f}");
        // `frei` is what the tutor says; the block is stored without a kind, as before.
        let a = gerichtet(json!({"elemente": neu, "block": {"art": "frei", "schritte": []}}));
        assert!(a.unwrap()["block"].get("art").is_none());
        let a = gerichtet(json!({"elemente": neu, "block": {"art": "rechnen", "schritte": []}}));
        assert_eq!(a.unwrap()["block"]["art"], "rechnen");
        // Changing a tile on „mach das anders“ needs no kind.
        let aendere = json!([{"id": RECHNUNG, "felder": {"titel": "Gauß"}}]);
        assert!(gerichtet(json!({"aendere": aendere, "block": {"schritte": []}})).is_ok());
    }

    /// FW1: a line shown with `farbe` is orange unless the tutor names a colour.
    #[test]
    fn a_line_shown_in_colour_is_orange_by_default() {
        let a = gerichtet(json!({"block": {"schritte": [{"kachel": 1, "zeiger": [
            {"art": "farbe", "stelle": {"kachel": 1, "zeile": 0}},
            {"art": "farbe", "stelle": {"kachel": 1, "zeile": 1}, "farbe": "gruen"},
            {"art": "kreis", "stelle": {"kachel": 1, "zeile": 2}}]}]}}))
        .unwrap();
        let z = &a["block"]["schritte"][0]["zeiger"];
        assert_eq!(
            (&z[0]["farbe"], &z[1]["farbe"]),
            (&json!("orange"), &json!("gruen"))
        );
        assert!(z[2].get("farbe").is_none());
    }

    /// Z1 (ergänzt, 2): Abo 9× „`thema` … gibt es im Vault nicht“, the topic of the block outside.
    #[test]
    fn an_outer_topic_that_is_no_id_becomes_the_topic_of_the_block() {
        let a = gerichtet(json!({"thema": "Gauß für eine Punktladung", "block": {}})).unwrap();
        assert!(a.get("thema").is_none());
        assert_eq!(a["block"]["thema"], "Gauß für eine Punktladung");
        // The block's own topic stays; an ID stays outside, for the core to look up.
        let a = gerichtet(json!({"thema": "Gauß", "block": {"thema": "Punktladung"}})).unwrap();
        assert_eq!(a["block"]["thema"], "Punktladung");
        assert!(a.get("thema").is_none());
        let a = gerichtet(json!({"thema": BLOCK, "block": {}})).unwrap();
        assert_eq!(a["thema"], BLOCK);
    }

    /// 0.8, S5: 5 of 58 refusals were the block's own fields written outside it.
    #[test]
    fn fields_of_the_block_written_outside_go_into_it() {
        let a = gerichtet(json!({"art": "rechnen", "genauigkeit": "kurz",
            "quelle": {"pdf": "Skript.pdf", "seite": 3},
            "block": {"schritte": [], "genauigkeit": "streng"}}))
        .unwrap();
        assert_eq!(
            a,
            json!({"block": {"art": "rechnen", "genauigkeit": "streng", "schritte": [],
                "quelle": {"pdf": "Skript.pdf", "seite": 3}}})
        );
        // Without a block, steps written outside make it.
        let a = gerichtet(json!({"schritte": [{"kachel": 1}], "art": "frei"})).unwrap();
        assert_eq!(a, json!({"block": {"schritte": [{"kachel": 1}]}}));
    }

    /// Z1 (ergänzt, 2): API 15× „`formel` ist genau eine Formel“.
    #[test]
    fn a_formula_field_takes_one_formula_in_every_clear_form() {
        for (roh, eine) in [
            ("$E = mc^2$", "$E = mc^2$"),
            ("$$E = mc^2$$", "$E = mc^2$"),
            ("\\[E = mc^2\\]", "$E = mc^2$"),
            (" E = mc^2 ", "$E = mc^2$"),
            (
                "$p V = n R T$, $U = \\tfrac32 n R T$",
                "$p V = n R T,\\quad U = \\tfrac32 n R T$",
            ),
            ("$$a$$ $$b$$", "$a\\quad b$"),
            ("$a$ \\quad $b$", "$a\\quad b$"),
        ] {
            assert_eq!(als_eine_formel(roh), eine, "{roh}");
            assert_eq!(super::super::eine_formel(eine), Ok(()), "{eine}");
        }
        // Words between two formulas are not one formula: refused, with the right way.
        let roh = "Gas: $p V = n R T$";
        assert_eq!(als_eine_formel(roh), roh);
        let f = super::super::eine_formel(roh).unwrap_err();
        assert!(f.contains("`text`") && f.contains("zweites Element"), "{f}");
        let a = gerichtet(json!({"elemente": [{"art": "formel", "formel": "$$a$$"}],
            "aendere": [{"id": GRAPH, "felder": {"formel": "a"}}], "block": {"art": "frei"}}));
        let a = a.unwrap();
        assert_eq!(a["elemente"][0]["formel"], "$a$");
        assert_eq!(a["aendere"][0]["felder"]["formel"], "$a$");
    }

    /// Z1 (ergänzt, 2): API 13× „\htmlClass in `formel` nicht erlaubt“. Marks may stand in a
    /// line only (the app sets a `formel` with nothing trusted), so a formula with marks is one.
    #[test]
    fn a_formula_with_marks_becomes_a_line_that_may_carry_them() {
        let f = "$\\htmlClass{t-p}{p}\\,V = n R T$";
        let a = gerichtet(
            json!({"elemente": [{"art": "formel", "formel": f, "neben": 1}],
            "block": {"art": "formel_lesen"}}),
        )
        .unwrap();
        let el = a["elemente"][0].as_object().unwrap().clone();
        assert_eq!(el["art"], "zeile");
        assert_eq!(el["formel"], f);
        assert_eq!(el["neben"], 1);
        let r = el["rechnung"].as_str().unwrap();
        assert!(
            name_zeichen(r) && r.len() <= super::super::MAX_RECHNUNG,
            "{r}"
        );
        let mut el = el;
        el.insert("id".into(), json!(BLOCK));
        el.insert("x".into(), json!(0));
        el.insert("y".into(), json!(0));
        el.remove("neben");
        assert_eq!(super::super::pruefe_element(&el), Ok(()));
        // Without a mark it stays a formula.
        let a = gerichtet(json!({"elemente": [{"art": "formel", "formel": "$pV$"}],
            "block": {"art": "frei"}}));
        assert_eq!(a.unwrap()["elemente"][0]["art"], "formel");
    }

    /// Z1-K3 (18. 11.): an arrow says „from here to there“; without `nach` it is refused
    /// by `pruefe`, never turned into a circle behind the tutor's back.
    #[test]
    fn an_arrow_without_an_end_stays_an_arrow_for_the_check_to_refuse() {
        let a = gerichtet(json!({"block": {"schritte": [{"kachel": 1, "zeiger": [
            {"art": "pfeil", "stelle": {"kachel": 1, "zeile": 0}}]}]}}))
        .unwrap();
        assert_eq!(a["block"]["schritte"][0]["zeiger"][0]["art"], "pfeil");
    }

    #[test]
    fn the_example_of_the_schema_only_needs_its_step_lists_joined() {
        let mut erwartet: Value = serde_json::from_str(BEISPIEL).unwrap();
        let a = gerichtet(erwartet.clone()).unwrap();
        let weitere = erwartet
            .as_object_mut()
            .unwrap()
            .remove("weitere_schritte")
            .unwrap();
        assert_eq!(erwartet["block"]["schritte"].as_array().unwrap().len(), 1);
        erwartet["block"]["schritte"]
            .as_array_mut()
            .unwrap()
            .push(weitere[0].clone());
        assert_eq!(a, erwartet);
        assert!(a["block"]["art"].is_string() && a.get("thema").is_none());
    }
    /// 0.8.9, R2 (the user's test of 29. 11.): the sketches the program drew from `skizze`
    /// overlapped and said the wrong thing; the HTML tile ran smoothly. A new `skizze` is refused
    /// with the way to go; old boards keep theirs, it was stored as `pfad` and `text`.
    #[test]
    fn a_new_sketch_element_is_refused_with_the_html_tile_as_the_way() {
        let f = gerichtet(json!({"elemente": [
            {"art": "formel", "formel": "$E = 0$"},
            {"art": "skizze", "teile": [{"form": "kreis", "r": 30, "name": "Kugel"}]},
        ], "block": {"art": "frei", "schritte": [{"kachel": 1}]}}))
        .unwrap_err();
        assert!(
            f.starts_with("`elemente[1]`") && f.contains("`kachel_bauen`"),
            "{f}"
        );
    }

    #[test]
    fn richte_aufruf_moves_leading_relation_sign_into_zeichen() {
        let a = gerichtet(json!({
            "elemente": [{
                "art": "rechnung",
                "zeilen": [
                    {"links": "$F$", "rechts": "$\\approx 2{,}3\\,\\mathrm{N}$"},
                    {"links": "$a$", "rechts": "$= 4$"},
                    {"links": "$x$", "rechts": "$\\left( a \\right)$"},
                    {"links": "$y$", "rechts": "$-1$"},
                    {"links": "$z$", "rechts": "$\\le 1$", "zeichen": "<"},
                    {"links": "$w$", "rechts": "$=$"}
                ]
            }],
            "block": {"art": "frei", "schritte": [{"kachel": 1, "zeile": 0}]}
        }))
        .unwrap();
        let z = a["elemente"][0]["zeilen"].as_array().unwrap();
        assert_eq!(
            (z[0]["zeichen"].as_str(), z[0]["rechts"].as_str()),
            (Some("\\approx"), Some("$2{,}3\\,\\mathrm{N}$"))
        );
        assert_eq!(
            (z[1]["zeichen"].as_str(), z[1]["rechts"].as_str()),
            (Some("="), Some("$4$"))
        );
        assert_eq!(
            (z[2].get("zeichen"), z[2]["rechts"].as_str()),
            (None, Some("$\\left( a \\right)$"))
        );
        assert_eq!(
            (z[3].get("zeichen"), z[3]["rechts"].as_str()),
            (None, Some("$-1$"))
        );
        // Explicit `zeichen` or empty RHS is left untouched for `pruefe`.
        assert_eq!(
            (z[4]["zeichen"].as_str(), z[4]["rechts"].as_str()),
            (Some("<"), Some("$\\le 1$"))
        );
        assert_eq!(
            (z[5].get("zeichen"), z[5]["rechts"].as_str()),
            (None, Some("$=$"))
        );
    }
}
