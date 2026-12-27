//! Erklärkachel (0.8.9, H1): a tafel on the fixed frame `Erklaer` with steps, named parts and
//! sliders that takes short commands from outside. Here: the beat in every loop of `tafel.js`
//! and its forbidden names, the script of a section and its check against the probe, and the
//! state of a lesson's preparation, computed from the log. See `docs/format/erklaerkachel.md`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::bretter::protokoll;
use crate::bretter::{MAX_FORMEL, MAX_SATZ};
use crate::error::{Error, Result};
use crate::{tafeln, Vault};

pub mod befehl;
pub mod bibliothek;
mod js;
pub mod vorlagen;
use js::Art;

/// The frame version in the frontmatter (`geruest: 1`).
pub const GERUEST: u64 = 1;
pub const TAKT_NAME: &str = "__erklaerTakt";
/// What the core puts right after the `{` of every loop body.
pub const TAKT: &str = "__erklaerTakt();";
pub const MAX_NAME: usize = 40;
pub const MAX_DREHBUCH: usize = 50;
pub const MAX_BEFEHLE: usize = 10;
pub const MAX_FRAGEN: usize = 10;
pub const MAX_FORMELN: usize = 50;
const MAX_TEILE: usize = 200;
const MAX_REGLER: usize = 10;
const MAX_BEFUNDE: usize = 100;

/// One step of the lesson: the sentence the tutor says and the commands to the tile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerDrehbuchSchritt.ts",
        rename = "ErklaerDrehbuchSchritt"
    )
)]
pub struct DrehbuchSchritt {
    pub satz: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<Befehl>>", optional))]
    pub befehle: Vec<Befehl>,
}

/// A command to the tile, as the message `befehl` carries it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerBefehl.ts", rename = "ErklaerBefehl")
)]
pub enum Befehl {
    Schritt(u32),
    Zeige(Zeige),
    Regler(ReglerWert),
    /// Only `true`: every mark of the pointer layer goes.
    Weg(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerZeige.ts", rename = "ErklaerZeige")
)]
pub struct Zeige {
    pub art: ZeigeArt,
    pub teil: String,
    /// The second part of a `pfeil`, and only there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nach: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerZeigeArt.ts", rename = "ErklaerZeigeArt")
)]
pub enum ZeigeArt {
    Zeiger,
    Kreis,
    Pfeil,
    Farbe,
    Streichen,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerReglerWert.ts",
        rename = "ErklaerReglerWert"
    )
)]
pub struct ReglerWert {
    pub name: String,
    pub wert: f64,
}

/// What a probe found out about a tile (`wb_probe`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerProbe.ts", rename = "ErklaerProbe")
)]
pub struct Probe {
    pub schritte: u32,
    pub teile: Vec<ProbeTeil>,
    pub regler: Vec<ProbeRegler>,
    pub befunde: Vec<ProbeBefund>,
}

/// A part and the first step it is seen in (0: before step 1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerProbeTeil.ts", rename = "ErklaerProbeTeil")
)]
pub struct ProbeTeil {
    pub name: String,
    pub ab: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerProbeRegler.ts",
        rename = "ErklaerProbeRegler"
    )
)]
pub struct ProbeRegler {
    pub name: String,
    pub von: f64,
    pub bis: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerProbeBefund.ts",
        rename = "ErklaerProbeBefund"
    )
)]
pub struct ProbeBefund {
    pub schritt: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub teil: Option<String>,
    pub text: String,
}

/// A question of a section, in the form of `wb_frage`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerFrage.ts", rename = "ErklaerFrage")
)]
pub struct Frage {
    pub text: String,
    pub optionen: Vec<FrageOption>,
    pub richtig: Vec<usize>,
    /// NO8: the follow-up after a right answer („Bist du sicher? Was wäre, wenn …“).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nachhaken: Option<String>,
    /// NO8: the smaller question for „Weiß ich nicht“; it has no smaller one itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub kleiner: Option<Box<Frage>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerOption.ts", rename = "ErklaerOption")
)]
pub struct FrageOption {
    pub text: String,
    /// The feedback on this answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub erklaerung: Option<String>,
}

/// What preparing built for one point of the plan (`wb_abschnitt`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "ErklaerAbschnitt.ts", rename = "ErklaerAbschnitt")
)]
pub struct Abschnitt {
    pub punkt: usize,
    pub tafel: String,
    pub drehbuch: Vec<DrehbuchSchritt>,
    #[serde(default)]
    pub fragen: Vec<Frage>,
    #[serde(default)]
    pub formeln: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerProbeStand.ts",
        rename = "ErklaerProbeStand"
    )
)]
pub enum ProbeStand {
    Keine,
    Gebeten,
    Bestanden,
    Befunde,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerAbschnittStand.ts",
        rename = "ErklaerAbschnittStand"
    )
)]
pub struct AbschnittStand {
    pub punkt: usize,
    pub tafel: String,
    pub fragen: usize,
    pub probe: ProbeStand,
    /// Of the newest probe, word for word.
    pub befunde: Vec<ProbeBefund>,
    /// What is wrong with the script against the newest probe; empty without one.
    pub drehbuch: Vec<String>,
    pub bereit: bool,
    /// Built through and fits its probe, only the probe still has findings (an overlap, say). After
    /// the start it plays all the same: a small flaw costs less than the model building the tile
    /// anew while he waits (test 6. 12., T6g). The bar still counts only `bereit`.
    pub spielbar: bool,
}

/// How far the preparation of a lesson is, from the log.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ErklaerVorbereitung.ts",
        rename = "ErklaerVorbereitung"
    )
)]
pub struct Vorbereitung {
    pub plan: String,
    pub geplant: usize,
    pub bereit: usize,
    pub abschnitte: Vec<AbschnittStand>,
}

// --- The script `tafel.js` --------------------------------------------------------------------

/// The script as the tutor sent it with the beat in every loop, or every reason it cannot be.
pub fn takt_setzen(js: &str) -> std::result::Result<String, Vec<String>> {
    let toks = js::lies(js).map_err(|f| vec![f])?;
    let eigene: Vec<String> = toks
        .iter()
        .filter(|t| t.art == Art::Name(TAKT_NAME))
        .map(|t| {
            format!(
                "Zeile {}: `{TAKT_NAME}` setzt der Kern selbst in jede Schleife, im Skript steht es nicht.",
                t.zeile
            )
        })
        .collect();
    if !eigene.is_empty() {
        return Err(eigene);
    }
    einsetzen(js)
}

/// The beat into every loop that lacks it; a loop that already has it stays as it is.
fn einsetzen(js: &str) -> std::result::Result<String, Vec<String>> {
    let toks = js::lies(js).map_err(|f| vec![f])?;
    let (luecken, fehler) = schleifen(&toks);
    if !fehler.is_empty() {
        return Err(fehler);
    }
    let mut aus = String::with_capacity(js.len() + luecken.len() * TAKT.len());
    let mut ab = 0;
    for (pos, ..) in luecken {
        aus.push_str(&js[ab..pos]);
        aus.push_str(TAKT);
        ab = pos;
    }
    aus.push_str(&js[ab..]);
    Ok(aus)
}

/// For a saved script: every loop without its beat, and whatever cannot be read.
pub fn takt_fehlt(js: &str) -> Vec<String> {
    let toks = match js::lies(js) {
        Ok(t) => t,
        Err(f) => return vec![f],
    };
    let (luecken, mut fehler) = schleifen(&toks);
    fehler.extend(luecken.into_iter().map(|(_, zeile, wort)| {
        format!("Zeile {zeile}: Der Schleife `{wort}` fehlt der Takt `{TAKT}`; eine Erklärkachel neu schreiben lassen.")
    }));
    fehler
}

/// The loops of `toks`: where a beat is missing (byte after the `{`, line, keyword), and the
/// loops that have no body in braces.
fn schleifen<'a>(toks: &[js::Tok<'a>]) -> (Vec<(usize, usize, &'a str)>, Vec<String>) {
    let art = |i: usize| toks.get(i).map(|t| t.art);
    let (mut luecken, mut fehler, mut do_while) = (Vec::new(), Vec::new(), Vec::new());
    for (i, t) in toks.iter().enumerate() {
        let Art::Name(wort @ ("for" | "while" | "do")) = t.art else {
            continue;
        };
        // A property (`x.for`), a key (`{do: 1}`) or the `while` closing a `do` is no loop.
        if (i > 0 && art(i - 1) == Some(Art::Zeichen(b'.')))
            || art(i + 1) == Some(Art::Zeichen(b':'))
            || do_while.contains(&i)
        {
            continue;
        }
        let z = t.zeile;
        let rumpf = if wort == "do" {
            i + 1
        } else {
            let auf = i + 1 + usize::from(wort == "for" && art(i + 1) == Some(Art::Name("await")));
            if art(auf) != Some(Art::Zeichen(b'(')) {
                fehler.push(format!("Zeile {z}: Nach `{wort}` fehlt `(`."));
                continue;
            }
            match js::passend(toks, auf) {
                Some(zu) => zu + 1,
                None => {
                    fehler.push(format!(
                        "Zeile {z}: Die Klammer nach `{wort}` ist nicht geschlossen."
                    ));
                    continue;
                }
            }
        };
        if art(rumpf) != Some(Art::Zeichen(b'{')) {
            fehler.push(format!(
                "Zeile {z}: Die Schleife `{wort}` hat keinen Rumpf in `{{ }}`. Schreib ihn in geschweifte Klammern, damit der Kern den Takt einsetzen kann."
            ));
            continue;
        }
        if wort == "do" {
            if let Some(zu) = js::passend(toks, rumpf) {
                if art(zu + 1) == Some(Art::Name("while")) {
                    do_while.push(zu + 1);
                }
            }
        }
        let takt = [
            Art::Name(TAKT_NAME),
            Art::Zeichen(b'('),
            Art::Zeichen(b')'),
            Art::Zeichen(b';'),
        ];
        let hat = (0..4).all(|k| art(rumpf + 1 + k) == Some(takt[k]));
        if !hat {
            luecken.push((toks[rumpf].pos + 1, z, wort));
        }
    }
    (luecken, fehler)
}

/// Names an Erklärkachel may not use, as a global: the name and what it is.
const GESPERRT: &[(&str, &str)] = &[
    ("fetch", "Netz"),
    ("XMLHttpRequest", "Netz"),
    ("WebSocket", "Netz"),
    ("EventSource", "Netz"),
    ("eval", "eval"),
    ("Function", "eval"),
    ("importScripts", "Nachladen"),
    ("Worker", "Worker"),
    ("SharedWorker", "Worker"),
    ("localStorage", "Speicher"),
    ("sessionStorage", "Speicher"),
    ("indexedDB", "Speicher"),
    ("parent", "andere Fenster"),
    ("top", "andere Fenster"),
    ("opener", "andere Fenster"),
];
/// Objects through which a property is a global again (`window.top`).
const GLOBAL: &[&str] = &["window", "self", "globalThis", "frames"];

/// Every forbidden name in the code of `js` (not in its text), each with line. A script that
/// cannot be read gives nothing here: [`takt_setzen`] and [`takt_fehlt`] say why.
// shortcut: `const { top } = rect` is refused like a use of `top`; `r.top` is the way out.
pub fn gesperrt(js: &str) -> Vec<String> {
    let Ok(toks) = js::lies(js) else {
        return Vec::new();
    };
    let art = |i: Option<usize>| i.and_then(|i| toks.get(i)).map(|t| t.art);
    let mut aus = Vec::new();
    for (i, t) in toks.iter().enumerate() {
        let Art::Name(name) = t.art else { continue };
        let davor = art(i.checked_sub(1));
        let objekt = match (davor, art(i.checked_sub(2))) {
            (Some(Art::Zeichen(b'.')), Some(Art::Name(o))) => Some(o),
            (Some(Art::Zeichen(b'.')), _) => Some(""),
            _ => None,
        };
        let global = objekt.is_none_or(|o| GLOBAL.contains(&o));
        let schluessel = matches!(davor, Some(Art::Zeichen(b'{' | b',')))
            && art(Some(i + 1)) == Some(Art::Zeichen(b':'));
        let treffer = match name {
            "import" if art(Some(i + 1)) == Some(Art::Zeichen(b'(')) => {
                Some(("import(", "Nachladen"))
            }
            "sendBeacon" => Some(("sendBeacon", "Netz")),
            "cookie" if objekt == Some("document") => Some(("document.cookie", "Speicher")),
            "open" if objekt.is_some_and(|o| GLOBAL.contains(&o)) => {
                Some(("window.open", "andere Fenster"))
            }
            _ if global && !schluessel => GESPERRT.iter().find(|(n, _)| *n == name).copied(),
            _ => None,
        };
        if let Some((n, was)) = treffer {
            let mut f = format!(
                "`{n}` ({was}) ist in einer Erklärkachel gesperrt (Skript, Zeile {}).",
                t.zeile
            );
            if was == "andere Fenster" {
                f.push_str(" Die Kachel spricht nur mit `Erklaer`; als Eigenschaft (`r.top`) ist das Wort erlaubt.");
            }
            aus.push(f);
        }
    }
    aus
}

// --- Script and probe -------------------------------------------------------------------------

fn name_ok(n: &str) -> bool {
    (1..=MAX_NAME).contains(&n.len())
        && n.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn name_fehler(n: &str) -> Option<String> {
    (!name_ok(n)).then(|| {
        format!("Der Name „{n}“ besteht aus `a-z`, `0-9` und `-`, 1 bis {MAX_NAME} Zeichen.")
    })
}

fn zeile(feld: &str, s: &str, max: usize) -> Option<String> {
    let n = s.chars().count();
    if !(1..=max).contains(&n) {
        Some(format!(
            "`{feld}` hat {n} Zeichen, erlaubt sind 1 bis {max}."
        ))
    } else if s.contains(['\n', '\r']) {
        Some(format!("`{feld}` ist eine Zeile."))
    } else {
        None
    }
}

fn liste(namen: impl IntoIterator<Item = String>) -> String {
    let mut n: Vec<String> = namen.into_iter().collect();
    n.sort();
    match n.is_empty() {
        true => "keinen".into(),
        false => n.join(", "),
    }
}

/// Whether a spoken/written sentence tells the learner to move or try a slider themselves
/// (Du-imperative or `du kannst/darfst/...` + slider infinitive) rather than announcing a tutor
/// action in Ich-Form or using an idiom like „Stell dir vor“.
pub(crate) fn satz_fordert_regler_auf(satz: &str) -> bool {
    const FUELLER: &[&str] = &[
        "und", "dann", "jetzt", "bitte", "mal", "erst", "aber", "oder", "so", "nun", "doch",
    ];
    const WERT_FUELLER: &[&str] = &[
        "etwa",
        "ungefähr",
        "ungefaehr",
        "rund",
        "ca",
        "knapp",
        "gut",
        "fast",
        "genau",
        "mindestens",
        "höchstens",
        "hoechstens",
        "über",
        "ueber",
        "unter",
        "minus",
        "plus",
    ];
    const ZAHLWOERTER: &[&str] = &[
        "null",
        "eins",
        "zwei",
        "drei",
        "vier",
        "fünf",
        "fuenf",
        "sechs",
        "sieben",
        "acht",
        "neun",
        "zehn",
        "elf",
        "zwölf",
        "zwoelf",
        "dreizehn",
        "vierzehn",
        "fünfzehn",
        "fuenfzehn",
        "sechzehn",
        "siebzehn",
        "achtzehn",
        "neunzehn",
        "zwanzig",
        "dreißig",
        "dreissig",
        "vierzig",
        "fünfzig",
        "fuenfzig",
        "sechzig",
        "siebzig",
        "achtzig",
        "neunzig",
        "hundert",
        "tausend",
        "halb",
        "wert",
    ];
    const MODALE: &[&str] = &["kannst", "darfst", "sollst", "solltest", "magst", "musst"];
    const INFINITIVE: &[&str] = &[
        "stellen",
        "setzen",
        "schieben",
        "ziehen",
        "drehen",
        "verstellen",
    ];
    let ist_wert = |w: &str| {
        let ohne_vorzeichen = w.strip_prefix(['-', '−']).unwrap_or(w);
        ohne_vorzeichen.starts_with(|c: char| c.is_ascii_digit()) || ZAHLWOERTER.contains(&w)
    };
    let hat_regler_ziel = |woerter: &[String], mit_ein: bool| {
        let hat_regler = woerter.iter().any(|w| w.contains("regler"));
        let hat_auf_wert = woerter.iter().enumerate().any(|(idx, w)| {
            if w != "auf" {
                return false;
            }
            let mut j = idx + 1;
            while j < woerter.len() && WERT_FUELLER.contains(&woerter[j].as_str()) {
                j += 1;
            }
            woerter.get(j).is_some_and(|n| ist_wert(n))
        });
        let hat_ein_wert = mit_ein
            && woerter.iter().enumerate().any(|(idx, w)| {
                w == "ein"
                    && (idx + 1 == woerter.len()
                        || matches!(woerter[idx + 1].as_str(), "und" | "dann" | "so"))
            })
            && woerter.iter().any(|w| ist_wert(w));
        hat_regler || hat_auf_wert || hat_ein_wert
    };
    for klausel in satz.split(['.', '!', '?', ':', ';', '—', '–', ',']) {
        let woerter: Vec<String> = klausel
            .split_whitespace()
            .map(|w| {
                w.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '−')
                    .to_lowercase()
            })
            .filter(|w| !w.is_empty())
            .collect();
        let hat_du_modal = woerter.windows(2).any(|p| {
            (p[0] == "du" && MODALE.contains(&p[1].as_str()))
                || (MODALE.contains(&p[0].as_str()) && p[1] == "du")
        });
        if hat_du_modal {
            if let Some(inf) = woerter.iter().find(|w| INFINITIVE.contains(&w.as_str())) {
                if hat_regler_ziel(&woerter, inf == "stellen") {
                    return true;
                }
            }
        }
        let mut i = 0;
        while i < woerter.len() && FUELLER.contains(&woerter[i].as_str()) {
            i += 1;
        }
        let Some(verb) = woerter.get(i).map(String::as_str) else {
            continue;
        };
        let rest = &woerter[i + 1..];
        let naechstes = rest.first().map(String::as_str).unwrap_or_default();
        if matches!(naechstes, "ich" | "wir" | "man" | "sich") {
            continue;
        }
        match verb {
            "stell" | "stelle" => {
                if naechstes != "dir" && hat_regler_ziel(rest, true) {
                    return true;
                }
            }
            "setz" | "setze" | "schieb" | "schiebe" | "zieh" | "ziehe" | "dreh" | "drehe"
            | "verstell" | "verstelle" => {
                if naechstes != "dir" && hat_regler_ziel(rest, false) {
                    return true;
                }
            }
            "probier" | "probiere" => {
                let hat_ziel = rest.iter().any(|w| {
                    w.contains("regler")
                        || ist_wert(w)
                        || matches!(w.as_str(), "selbst" | "aus" | "mal")
                });
                if hat_ziel {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

/// Everything wrong with a script: its form, and with a probe whether every command names a
/// step, part or slider the tile has (a part seen by then, a value in the slider's range).
pub fn pruefe_drehbuch(drehbuch: &[DrehbuchSchritt], probe: Option<&Probe>) -> Vec<String> {
    pruefe_drehbuch_kern(drehbuch, probe, true)
}

/// Shared script check; `stand()` passes `mit_regie = false` so sections saved before 0.8.86
/// stay playable.
fn pruefe_drehbuch_kern(
    drehbuch: &[DrehbuchSchritt],
    probe: Option<&Probe>,
    mit_regie: bool,
) -> Vec<String> {
    let mut aus = Vec::new();
    if !(1..=MAX_DREHBUCH).contains(&drehbuch.len()) {
        aus.push(format!(
            "Das Drehbuch hat 1 bis {MAX_DREHBUCH} Schritte, nicht {}.",
            drehbuch.len()
        ));
    }
    let mut schritt = 0;
    for (i, s) in drehbuch.iter().enumerate() {
        aus.extend(zeile(&format!("drehbuch[{i}].satz"), &s.satz, MAX_SATZ));
        if s.befehle.len() > MAX_BEFEHLE {
            aus.push(format!(
                "`drehbuch[{i}].befehle`: höchstens {MAX_BEFEHLE} Befehle je Schritt."
            ));
        }
        if mit_regie
            && s.befehle.iter().any(|b| matches!(b, Befehl::Regler(_)))
            && satz_fordert_regler_auf(&s.satz)
        {
            aus.push(format!(
                "`drehbuch[{i}]`: Der Satz fordert den Nutzer zum Verstellen auf, setzt aber im selben Schritt einen `regler`-Befehl. Trenne beides: ohne `regler`-Befehl warten oder in der Ich-Form ankündigen („Ich stelle den Regler jetzt auf …“)."
            ));
        }
        for (j, b) in s.befehle.iter().enumerate() {
            let fehler = befehl_fehler(b, probe, &mut schritt);
            aus.extend(fehler.map(|f| format!("`drehbuch[{i}].befehle[{j}]`: {f}")));
        }
    }
    // A tile starts at step 0, where every `data-schritt` is hidden: a first sentence without a
    // step leaves only the title and the sliders on the board (LK1, 0.8.14).
    let erster = drehbuch
        .first()
        .map(|s| s.befehle.as_slice())
        .unwrap_or_default();
    if probe.is_some_and(|p| p.schritte > 0)
        && !erster
            .iter()
            .any(|b| matches!(b, Befehl::Schritt(n) if *n > 0))
    {
        aus.push(
            "`drehbuch[0].befehle`: Beim ersten Satz steht die Kachel noch auf Schritt 0 und zeigt \
             nur, was ohne `data-schritt` steht, meist nur Titel und Regler. Beginne mit \
             `{\"schritt\": 1}`."
                .into(),
        );
    }
    aus
}

/// What is wrong with one command; `schritt` is where the script stands and follows it.
fn befehl_fehler(b: &Befehl, probe: Option<&Probe>, schritt: &mut u32) -> Option<String> {
    let teil = |name: &str, schritt: u32| -> Option<String> {
        if let Some(f) = name_fehler(name) {
            return Some(f);
        }
        let p = probe?;
        match p.teile.iter().find(|t| t.name == name) {
            None => Some(format!(
                "Teil „{name}“ gibt es nicht; es gibt: {}.",
                liste(p.teile.iter().map(|t| t.name.clone()))
            )),
            Some(t) if t.ab > schritt => Some(format!(
                "Teil „{name}“ ist erst ab Schritt {} zu sehen, das Drehbuch steht hier auf Schritt {schritt}.",
                t.ab
            )),
            Some(_) => None,
        }
    };
    match b {
        Befehl::Schritt(n) => {
            if let Some(p) = probe.filter(|p| *n > p.schritte) {
                return Some(format!(
                    "Schritt {n} gibt es nicht; die Kachel hat {} Schritte.",
                    p.schritte
                ));
            }
            *schritt = *n;
            None
        }
        Befehl::Zeige(z) => match (&z.art, &z.nach) {
            (ZeigeArt::Pfeil, None) => {
                Some("Ein `pfeil` braucht `nach`, den Teil, auf den er zeigt.".into())
            }
            (ZeigeArt::Pfeil, Some(nach)) => {
                teil(&z.teil, *schritt).or_else(|| teil(nach, *schritt))
            }
            (_, Some(_)) => Some("`nach` gibt es nur beim `pfeil`.".into()),
            (_, None) => teil(&z.teil, *schritt),
        },
        Befehl::Regler(r) => {
            if let Some(f) = name_fehler(&r.name) {
                return Some(f);
            }
            if !r.wert.is_finite() {
                return Some("`wert` ist eine endliche Zahl.".into());
            }
            let p = probe?;
            match p.regler.iter().find(|x| x.name == r.name) {
                None => Some(format!(
                    "Regler „{}“ gibt es nicht; es gibt: {}.",
                    r.name,
                    liste(p.regler.iter().map(|x| x.name.clone()))
                )),
                Some(x) if !(x.von..=x.bis).contains(&r.wert) => Some(format!(
                    "Regler „{}“ geht von {} bis {}, nicht {}.",
                    r.name, x.von, x.bis, r.wert
                )),
                Some(_) => None,
            }
        }
        Befehl::Weg(true) => None,
        Befehl::Weg(false) => Some("`weg` ist nur `true`.".into()),
    }
}

// --- Events -----------------------------------------------------------------------------------

fn feld<T: serde::de::DeserializeOwned>(
    e: &crate::log::Event,
    k: &str,
) -> std::result::Result<T, String> {
    serde_json::from_value(e.get(k).cloned().unwrap_or(Value::Null))
        .map_err(|f| format!("`{k}`: {f}"))
}

/// The form of the fields of `wb_abschnitt` and `wb_probe` the table of the log leaves to them.
pub(crate) fn pruefe_form(art: &str, e: &crate::log::Event) -> std::result::Result<(), String> {
    let erste = |f: Vec<String>| match f.into_iter().next() {
        Some(f) => Err(f),
        None => Ok(()),
    };
    match art {
        "wb_abschnitt" => {
            let d: Vec<DrehbuchSchritt> = feld(e, "drehbuch")?;
            erste(pruefe_drehbuch(&d, None))?;
            if e.contains_key("fragen") {
                let f: Vec<Frage> = feld(e, "fragen")?;
                if f.len() > MAX_FRAGEN {
                    return Err(format!("`fragen`: höchstens {MAX_FRAGEN} Fragen."));
                }
                for (i, q) in f.iter().enumerate() {
                    if q.nachhaken
                        .as_ref()
                        .is_some_and(|t| t.chars().count() > MAX_SATZ)
                    {
                        return Err(format!(
                            "`fragen[{i}].nachhaken`: höchstens {MAX_SATZ} Zeichen."
                        ));
                    }
                    if q.kleiner.as_ref().is_some_and(|k| k.kleiner.is_some()) {
                        return Err(format!(
                            "`fragen[{i}].kleiner` hat selbst keine kleinere Frage."
                        ));
                    }
                }
            }
            if e.contains_key("formeln") {
                let f: Vec<String> = feld(e, "formeln")?;
                if f.len() > MAX_FORMELN {
                    return Err(format!("`formeln`: höchstens {MAX_FORMELN} Formeln."));
                }
                for (i, s) in f.iter().enumerate() {
                    let t = s.trim();
                    let ganz = t.len() > 2 && t.starts_with('$') && t.ends_with('$');
                    if !ganz || zeile("formeln", t, MAX_FORMEL).is_some() {
                        return Err(format!(
                            "`formeln[{i}]` ist eine Zeile ganz in `$…$`, etwa `$E = mc^2$`, höchstens {MAX_FORMEL} Zeichen."
                        ));
                    }
                }
            }
            Ok(())
        }
        "wb_probe" => {
            let schritte: u32 = feld(e, "schritte")?;
            let teile: Vec<ProbeTeil> = feld(e, "teile")?;
            let regler: Vec<ProbeRegler> = feld(e, "regler")?;
            let befunde: Vec<ProbeBefund> = feld(e, "befunde")?;
            if teile.len() > MAX_TEILE || regler.len() > MAX_REGLER || befunde.len() > MAX_BEFUNDE {
                return Err(format!("Höchstens {MAX_TEILE} `teile`, {MAX_REGLER} `regler` und {MAX_BEFUNDE} `befunde`."));
            }
            for t in &teile {
                erste(name_fehler(&t.name).into_iter().collect())?;
                if t.ab > schritte {
                    return Err(format!(
                        "`ab` von „{}“ ist {}, die Kachel hat {schritte} Schritte.",
                        t.name, t.ab
                    ));
                }
            }
            for r in &regler {
                erste(name_fehler(&r.name).into_iter().collect())?;
                if !(r.von.is_finite() && r.bis.is_finite() && r.von < r.bis) {
                    return Err(format!(
                        "`von` ist kleiner als `bis` (Regler „{}“).",
                        r.name
                    ));
                }
            }
            for (i, b) in befunde.iter().enumerate() {
                erste(
                    zeile(&format!("befunde[{i}].text"), &b.text, MAX_SATZ)
                        .into_iter()
                        .collect(),
                )?;
                erste(
                    b.teil
                        .as_deref()
                        .and_then(name_fehler)
                        .into_iter()
                        .collect(),
                )?;
                if b.schritt > schritte {
                    return Err(format!(
                        "`befunde[{i}].schritt` ist {}, die Kachel hat {schritte} Schritte.",
                        b.schritt
                    ));
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

/// What the log needs from the vault: the tafel is an Erklärkachel that passes its check, and
/// the script of a section fits the newest probe of its tile, if there is one.
pub(crate) fn pruefe_im_vault(
    vault: &Vault,
    e: &crate::log::Event,
) -> Result<std::result::Result<(), String>> {
    let id = e.get("tafel").and_then(Value::as_str).unwrap_or_default();
    let inhalt = match tafeln::lesen(vault, id) {
        Ok(i) => i,
        Err(Error::Rejected(t)) => return Ok(Err(t)),
        Err(f) => return Err(f),
    };
    if inhalt.tafel.geruest != Some(GERUEST) {
        return Ok(Err(format!(
            "Die Tafel {id} ist keine Erklärkachel (`geruest: 1`). Mit `Quelle::Geruest` neu schreiben."
        )));
    }
    if e.get("art").and_then(Value::as_str) == Some("wb_abschnitt") {
        if let Some(p) = probe_von(vault, id)? {
            let d: Vec<DrehbuchSchritt> = feld(e, "drehbuch").unwrap_or_default();
            let f = pruefe_drehbuch(&d, Some(&p));
            if !f.is_empty() {
                return Ok(Err(f.join(" ")));
            }
        }
    }
    Ok(Ok(()))
}

// --- State of the preparation -----------------------------------------------------------------

fn ist(e: &crate::log::Event, art: &str, k: &str, v: &str) -> bool {
    e.get("art").and_then(Value::as_str) == Some(art) && e.get(k).and_then(Value::as_str) == Some(v)
}

/// Splits `symbole::pruefe_physik_kachel` findings into blocking probe findings and
/// non-blocking hints (`fachhinweise`) (#2785, #1931, #1926).
pub fn symbole_pruefen(html: &str) -> (Vec<ProbeBefund>, Vec<String>) {
    let mut befunde = Vec::new();
    let mut hinweise = Vec::new();
    for h in crate::pruefen::symbole::pruefe_physik_kachel(html) {
        if h.blockierend {
            befunde.push(ProbeBefund {
                schritt: 0,
                teil: None,
                text: h.meldung,
            });
        } else {
            hinweise.push(h.meldung);
        }
    }
    (befunde, hinweise)
}

/// Didactic findings computed from a saved tile's body and extracted inline script.
fn fach_befunde(vault: &Vault, tafel: &str) -> Vec<ProbeBefund> {
    let Ok(inhalt) = tafeln::lesen(vault, tafel) else {
        return Vec::new();
    };
    let mut html = inhalt.html;
    if let Some(pfad) = inhalt.skript {
        if let Ok(js) = std::fs::read_to_string(pfad) {
            html.push_str("\n<script>");
            html.push_str(&js);
            html.push_str("</script>");
        }
    }
    symbole_pruefen(&html).0
}

fn probe_mit_fach(vault: &Vault, tafel: &str, mut p: Probe) -> Probe {
    p.befunde.extend(fach_befunde(vault, tafel));
    p
}

/// The newest probe of a tile, merged with blocking didactic findings from its HTML.
pub fn probe_von(vault: &Vault, tafel: &str) -> Result<Option<Probe>> {
    Ok(protokoll::lesen(vault, None)?
        .iter()
        .rev()
        .find(|e| ist(e, "wb_probe", "tafel", tafel))
        .and_then(|e| serde_json::from_value(Value::Object(e.clone())).ok())
        .map(|p| probe_mit_fach(vault, tafel, p)))
}

/// The newest section of each point of a plan, by point.
pub fn abschnitte(vault: &Vault, plan: &str) -> Result<Vec<Abschnitt>> {
    let mut je = BTreeMap::new();
    for e in protokoll::lesen(vault, None)? {
        if ist(&e, "wb_abschnitt", "plan", plan) {
            if let Ok(a) = serde_json::from_value::<Abschnitt>(Value::Object(e)) {
                je.insert(a.punkt, a);
            }
        }
    }
    Ok(je.into_values().collect())
}

/// How far preparing the plan `plan` with `geplant` points is: per built section its probe and
/// script, and how many are ready.
pub fn stand(vault: &Vault, plan: &str, geplant: usize) -> Result<Vorbereitung> {
    let log = protokoll::lesen(vault, None)?;
    let zuletzt = |art: &str, tafel: &str| log.iter().rposition(|e| ist(e, art, "tafel", tafel));
    let abschnitte: Vec<AbschnittStand> = abschnitte(vault, plan)?
        .into_iter()
        .filter(|a| a.punkt < geplant)
        .map(|a| {
            let probe = zuletzt("wb_probe", &a.tafel).and_then(|i| {
                serde_json::from_value::<Probe>(Value::Object(log[i].clone()))
                    .ok()
                    .map(|p| (i, p))
            });
            let gebeten = zuletzt("wb_probe_bitte", &a.tafel);
            let (stand, befunde, drehbuch) = match &probe {
                _ if gebeten > probe.as_ref().map(|(i, _)| *i) => {
                    (ProbeStand::Gebeten, Vec::new(), Vec::new())
                }
                None => (ProbeStand::Keine, Vec::new(), Vec::new()),
                Some((_, p)) => {
                    let p = probe_mit_fach(vault, &a.tafel, p.clone());
                    let drehbuch = pruefe_drehbuch_kern(&a.drehbuch, Some(&p), false);
                    (
                        match p.befunde.is_empty() {
                            true => ProbeStand::Bestanden,
                            false => ProbeStand::Befunde,
                        },
                        p.befunde,
                        drehbuch,
                    )
                }
            };
            let gebaut = drehbuch.is_empty() && !a.fragen.is_empty();
            // A tile that rendered nothing (no step) is no flaw to live with.
            let zeigt = probe.as_ref().is_some_and(|(_, p)| p.schritte > 0);
            AbschnittStand {
                bereit: stand == ProbeStand::Bestanden && gebaut,
                spielbar: matches!(stand, ProbeStand::Bestanden | ProbeStand::Befunde)
                    && gebaut
                    && zeigt,
                punkt: a.punkt,
                tafel: a.tafel,
                fragen: a.fragen.len(),
                probe: stand,
                befunde,
                drehbuch,
            }
        })
        .collect();
    Ok(Vorbereitung {
        plan: plan.to_string(),
        geplant,
        bereit: abschnitte.iter().filter(|a| a.bereit).count(),
        abschnitte,
    })
}

#[cfg(test)]
mod tests;
