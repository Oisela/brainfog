//! Preparing a lesson or an exercise in the background (VH1): fixed, named steps and where a run
//! stands, from the log, so the window's list does not guess and a run outlives the window and a
//! reload. The app writes a line when a run starts, moves on, ends, and when Go took it or he put
//! it away; everything else is computed here. See `docs/format/whiteboard.md`, „Vorbereitung“.

use chrono::{DateTime, Duration, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::protokoll::ORDNER;
use crate::error::Error;
use crate::{log, Id, Result, Vault};

pub mod explain_draw;
pub mod halt;
pub mod messen;

const START: &str = "vb_start";
const SCHRITT: &str = "vb_schritt";
const ENDE: &str = "vb_ende";
const WEG: &str = "vb_weg";

/// A run without an end counts as going on for this long: the app stops one after 20 minutes.
// shortcut: a tool of the tutor does not know the app's run, so one cut off by a crash still blocks
// until then; hand `prozess` down if that ever bothers.
const HOECHSTENS_LAUFEND_MINUTEN: i64 = 20;

/// A run older than this is not brought back after a start: yesterday's plan is not today's.
const HOECHSTENS_ALT_STUNDEN: i64 = 12;

/// BG1: a tutor's round on a whiteboard that still shows nothing after this long is a bigger
/// preparation. The app then reserves a frame on the board and the tutor never starts to talk by
/// itself: the answer waits for his „Start“, so he can leave meanwhile. The app mirrors the value
/// (`app/src/brett/halten.ts`, a test there reads this line).
pub const LANG_AB_MS: u64 = 10_000;

/// Words of a free question that ask for something bigger than one tile: theory, a lesson, a
/// tile to draw, an applet, several tiles at once (BG2). Whole words, with the usual endings
/// („Tafeln“), so „Tafelwerk“ does not count; the phrases are matched as they stand.
const GROSS_WOERTE: &[&str] = &[
    "theorie",
    "lektion",
    "tafel",
    "applet",
    "simulation",
    "herleitung",
    "mindmap",
    "ausführlich",
];
const GROSS_PHRASEN: &[&str] = &["mehrere kacheln", "schritt für schritt"];

/// Object words that in a pure lookup question only name what is searched for.
const SUCH_OBJEKTE: &[&str] = &["theorie", "lektion", "tafel", "herleitung"];

/// Phrases indicating a pure vault/inventory lookup rather than a request to build new content.
const SUCH_PHRASEN: &[&str] = &[
    "hast du",
    "habe ich",
    "was steht",
    "gibt es",
    "unterlagen",
    "im vault",
    "meinem vault",
    "wo finde ich",
    "steht etwas",
];

/// Explicit build or explanation verbs that keep lookup object words and compounds active.
const BAU_WOERTER: &[&str] = &[
    "erstell",
    "erstelle",
    "erstellen",
    "bau",
    "baue",
    "bauen",
    "schreib",
    "schreibe",
    "schreiben",
    "mach",
    "mache",
    "machen",
    "zeichne",
    "zeichnen",
    "entwirf",
    "entwerfe",
    "entwerfen",
    "generier",
    "generiere",
    "generieren",
    "erzeuge",
    "erzeugen",
    "erklär",
    "erkläre",
    "erklärst",
    "erklären",
    "erklaer",
    "erklaere",
    "erklaerst",
    "erklaeren",
    "rechne",
    "berechne",
];

/// What the tutor says when he takes a bigger question into the background (BG2): the same
/// sentence for every such question, so the app writes none.
pub const HINTERGRUND_ANSAGE: &str =
    "Da brauche ich länger. Mach kurz etwas anderes, ich melde mich, sobald es fertig ist.";

/// Whether a free question asks for something bigger by its words.
pub fn gross_gefragt(frage: &str) -> bool {
    let klein = frage.to_lowercase();
    let woerter: Vec<&str> = klein
        .split(|c: char| !c.is_alphabetic())
        .filter(|w| !w.is_empty())
        .collect();
    let satz = format!(" {} ", woerter.join(" "));
    let hat_phrase = |phrasen: &[&str]| phrasen.iter().any(|p| satz.contains(&format!(" {p} ")));
    if hat_phrase(GROSS_PHRASEN) {
        return true;
    }
    let hat_bau_wort = woerter.iter().any(|w| BAU_WOERTER.contains(w));
    let reine_suchfrage = !hat_bau_wort && hat_phrase(SUCH_PHRASEN);
    klein
        .split(|c: char| !c.is_alphabetic() && c != '-')
        .any(|tok| {
            // Hyphenated compounds like "BCS-Theorie" name a topic unless paired with a build verb.
            tok.split('-')
                .filter(|p| !p.is_empty())
                .enumerate()
                .any(|(i, w)| {
                    GROSS_WOERTE.iter().any(|g| {
                        !(reine_suchfrage && SUCH_OBJEKTE.contains(g))
                            && !(i > 0 && *g == "theorie" && !hat_bau_wort)
                            && w.starts_with(g)
                            && w.len() <= g.len() + 3
                    })
                })
        })
}

/// The tutor's announcement for a free question that goes to the background, `None` for one that
/// stays in the conversation. The app only reads this answer (code before AI, BG2).
pub fn hintergrund_ansage(frage: &str) -> Option<&'static str> {
    gross_gefragt(frage).then_some(HINTERGRUND_ANSAGE)
}

/// Whether a round that ran `dauer_ms` without showing anything counts as a bigger preparation.
pub fn lang(dauer_ms: u64) -> bool {
    dauer_ms >= LANG_AB_MS
}

/// What is being prepared.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorbereitungWas.ts", rename = "VorbereitungWas")
)]
pub enum Was {
    Lektion,
    Uebung,
    /// A free question the tutor answers in the background (BG2).
    Frage,
}

/// The fixed steps, in order. An exercise has no scripts to write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "VorbereitungSchritt.ts",
        rename = "VorbereitungSchritt"
    )
)]
pub enum Schritt {
    Lesen,
    Planen,
    Schreiben,
}

impl Was {
    fn name(self) -> &'static str {
        match self {
            Was::Lektion => "Lektion",
            Was::Uebung => "Übung",
            Was::Frage => "Frage",
        }
    }

    pub fn schritte(self) -> &'static [Schritt] {
        match self {
            Was::Lektion => &[Schritt::Lesen, Schritt::Planen, Schritt::Schreiben],
            Was::Uebung => &[Schritt::Lesen, Schritt::Planen],
            Was::Frage => &[Schritt::Schreiben],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "VorbereitungSchrittStand.ts",
        rename = "VorbereitungSchrittStand"
    )
)]
pub enum SchrittStand {
    Offen,
    Laeuft,
    Fertig,
    Fehler,
}

/// One line of the window's list: the step, its words, and where it stands.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "VorbereitungZeile.ts",
        rename = "VorbereitungZeile"
    )
)]
pub struct Zeile {
    pub schritt: Schritt,
    pub text: String,
    pub stand: SchrittStand,
}

/// Where a run stands. `unterbrochen`: it began in an app that has since ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "VorbereitungArt.ts", rename = "VorbereitungArt")
)]
pub enum Art {
    Laeuft,
    Bereit,
    Fehler,
    Unterbrochen,
}

/// A run as the app shows it: the list, and for Go or another Los what he asked and what came.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Vorbereitung.ts"))]
pub struct Vorbereitung {
    pub id: String,
    pub was: Was,
    pub art: Art,
    pub zeilen: Vec<Zeile>,
    /// The wish of Los, as the app sent it (`LektionWunsch` or `UebungWunsch`).
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub wunsch: Value,
    /// What preparing gave (the app's `LektionVorbereitet`), once ready.
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub ergebnis: Option<Value>,
    pub fehler: Option<String>,
}

fn schreibe(vault: &Vault, mut e: Map<String, Value>, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    e.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Millis, false).into(),
    );
    log::append(&vault.path(ORDNER), &geraet, e).map(|_| ())
}

fn zeile(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => unreachable!("always built with json!({{…}})"),
    }
}

/// Los: run `id` (the window's, so it can follow the run before it ends) of `was` with his wish,
/// begun by the app run `prozess`.
pub fn beginne(
    vault: &Vault,
    id: &str,
    was: Was,
    wunsch: Value,
    prozess: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    if id.parse::<Id>().is_err() {
        return Err(Error::Rejected(format!("`{id}` ist keine ID")));
    }
    // #2713: the same wish twice at once only costs twice. A finished one he may order anew here.
    if was != Was::Frage
        && laeufe(vault)?.iter().any(|l| {
            l.was == was && l.wunsch == wunsch && l.prozess == prozess && !l.weg && l.ende.is_none()
        })
    {
        return Err(Error::Rejected(format!(
            "Diese {} wird schon vorbereitet. Du findest sie oben in der Kopfzeile.",
            was.name()
        )));
    }
    let e =
        json!({"art": START, "vorbereitung": id, "was": was, "wunsch": wunsch, "prozess": prozess});
    schreibe(vault, zeile(e), jetzt)
}

/// The core read a source for run `id` (its line, as the window shows it).
pub fn gelesen(vault: &Vault, id: &str, quelle: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let e = json!({"art": SCHRITT, "vorbereitung": id, "schritt": Schritt::Lesen, "zeile": quelle});
    schreibe(vault, zeile(e), jetzt)
}

/// The tutor plans now. `abschnitte` is the ID the sections are built under (0.8.9, H5): once the
/// first tile of it is asked for a probe, the run writes, and each built section counts.
pub fn planen(
    vault: &Vault,
    id: &str,
    abschnitte: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let mut e = zeile(json!({"art": SCHRITT, "vorbereitung": id, "schritt": Schritt::Planen}));
    if let Some(a) = abschnitte {
        e.insert("abschnitte".into(), a.into());
    }
    schreibe(vault, e, jetzt)
}

/// The tutor writes theory sections now (LV1976).
pub fn schreiben(vault: &Vault, id: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let e = json!({"art": SCHRITT, "vorbereitung": id, "schritt": Schritt::Schreiben});
    schreibe(vault, zeile(e), jetzt)
}

/// The run ended: with what it gave, or with the sentence why not.
pub fn ende(
    vault: &Vault,
    id: &str,
    ergebnis: std::result::Result<Value, String>,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let e = match ergebnis {
        Ok(v) => json!({"art": ENDE, "vorbereitung": id, "ergebnis": v}),
        Err(f) => json!({"art": ENDE, "vorbereitung": id, "fehler": f}),
    };
    schreibe(vault, zeile(e), jetzt)
}

/// Go took it, or he put it away: it is not brought back any more.
pub fn weg(vault: &Vault, id: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    schreibe(vault, zeile(json!({"art": WEG, "vorbereitung": id})), jetzt)
}

struct Lauf {
    id: String,
    was: Was,
    wunsch: Value,
    prozess: String,
    t: Option<DateTime<FixedOffset>>,
    erreicht: Option<Schritt>,
    abschnitte: Option<String>,
    /// The sections built so far, by `punkt`.
    gebaut: std::collections::BTreeSet<u64>,
    gelesen: Vec<String>,
    ende: Option<std::result::Result<Value, String>>,
    weg: bool,
}

fn s<'a>(e: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// The runs of this device, oldest first, as the log has them.
fn laeufe(vault: &Vault) -> Result<Vec<Lauf>> {
    let geraet = vault.device()?;
    let alle = log::read_shared(&vault.path(ORDNER))?;
    let mut laeufe: Vec<Lauf> = Vec::new();
    for e in &alle.events {
        let Some(art) = s(e, "art") else {
            continue;
        };
        // A run of another device is not this app's to take up (its chat is not here).
        if geraet.is_some() && s(e, "geraet") != geraet.as_deref() {
            continue;
        }
        // The sections of H5 are the core's own lines: writing is seen there, on every connection.
        if art == "wb_probe_bitte" || art == "wb_abschnitt" {
            let plan = s(e, "plan");
            if let Some(l) = laeufe
                .iter_mut()
                .rev()
                .find(|l| plan.is_some() && l.abschnitte.as_deref() == plan)
            {
                l.erreicht = Some(Schritt::Schreiben);
                if art == "wb_abschnitt" {
                    l.gebaut.extend(e.get("punkt").and_then(Value::as_u64));
                }
            }
            continue;
        }
        if !art.starts_with("vb_") {
            continue;
        }
        let Some(id) = s(e, "vorbereitung") else {
            continue;
        };
        if art == START {
            let Some(was) = e.get("was").and_then(|w| Was::deserialize(w).ok()) else {
                continue;
            };
            laeufe.push(Lauf {
                id: id.into(),
                was,
                wunsch: e.get("wunsch").cloned().unwrap_or(Value::Null),
                prozess: s(e, "prozess").unwrap_or_default().into(),
                t: s(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok()),
                erreicht: None,
                abschnitte: None,
                gebaut: Default::default(),
                gelesen: Vec::new(),
                ende: None,
                weg: false,
            });
            continue;
        }
        let Some(l) = laeufe.iter_mut().rev().find(|l| l.id == id) else {
            continue;
        };
        match art {
            SCHRITT => {
                let Some(sch) = e.get("schritt").and_then(|w| Schritt::deserialize(w).ok()) else {
                    continue;
                };
                if let Some(z) = s(e, "zeile") {
                    l.gelesen.push(z.into());
                }
                if let Some(a) = s(e, "abschnitte") {
                    l.abschnitte = Some(a.into());
                }
                // The list never goes back.
                l.erreicht = l.erreicht.max(Some(sch));
            }
            ENDE => {
                l.ende = Some(match (e.get("ergebnis"), s(e, "fehler")) {
                    (Some(v), _) => Ok(v.clone()),
                    (None, f) => Err(f.unwrap_or_default().into()),
                });
            }
            WEG => l.weg = true,
            _ => {}
        }
    }
    Ok(laeufe)
}

fn text(
    was: Was,
    schritt: Schritt,
    stand: SchrittStand,
    gebaut: usize,
    gelesen: &[String],
) -> String {
    let fertig = stand == SchrittStand::Fertig;
    match (schritt, was) {
        (Schritt::Lesen, _) if fertig && !gelesen.is_empty() => {
            format!("Gelesen: {}", gelesen.join(", "))
        }
        (Schritt::Lesen, Was::Lektion | Was::Frage) if fertig => "Quellen gelesen".into(),
        (Schritt::Lesen, Was::Uebung) if fertig => "Blatt gelesen".into(),
        (Schritt::Lesen, Was::Lektion | Was::Frage) if !gelesen.is_empty() => {
            format!("Quellen lesen: {} gelesen", gelesen.len())
        }
        (Schritt::Lesen, Was::Lektion | Was::Frage) => "Quellen lesen".into(),
        (Schritt::Lesen, Was::Uebung) => "Blatt lesen".into(),
        (Schritt::Planen, Was::Lektion | Was::Frage) if fertig => "Gliederung geplant".into(),
        (Schritt::Planen, Was::Uebung) if fertig => "Aufgaben geplant".into(),
        (Schritt::Planen, Was::Lektion | Was::Frage) => "Gliederung planen".into(),
        (Schritt::Planen, Was::Uebung) => "Aufgaben planen".into(),
        (Schritt::Schreiben, Was::Frage) if fertig => "Antwort fertig".into(),
        (Schritt::Schreiben, Was::Frage) => "Antwort vorbereiten".into(),
        (Schritt::Schreiben, Was::Uebung) if stand == SchrittStand::Fehler => {
            "Theorie-Kacheln fehlgeschlagen (keine Kachel gebaut)".into()
        }
        (Schritt::Schreiben, Was::Uebung) if fertig => "Theorie geschrieben".into(),
        (Schritt::Schreiben, Was::Uebung) if gebaut > 0 => {
            format!("Theorie vorbereiten: {gebaut} fertig")
        }
        (Schritt::Schreiben, Was::Uebung) => "Theorie vorbereiten".into(),
        (Schritt::Schreiben, Was::Lektion) if stand == SchrittStand::Fehler => {
            "Schritte fehlgeschlagen (kein Kapitel gebaut)".into()
        }
        (Schritt::Schreiben, _) if fertig => "Schritte geschrieben".into(),
        (Schritt::Schreiben, _) if gebaut > 0 => format!("Schritte schreiben: {gebaut} fertig"),
        (Schritt::Schreiben, _) => "Schritte schreiben".into(),
    }
}

fn stand_von(l: &Lauf, prozess: &str) -> Vorbereitung {
    let art = match &l.ende {
        Some(Ok(_)) => Art::Bereit,
        Some(Err(_)) => Art::Fehler,
        None if l.prozess == prozess => Art::Laeuft,
        None => Art::Unterbrochen,
    };
    let erreicht = l.erreicht.unwrap_or(Schritt::Lesen);
    // UE3: an exercise with „Erst Theorie“ builds theory explanation tiles during preparation.
    let schritte: &[Schritt] = if l.was == Was::Uebung
        && (l.abschnitte.is_some()
            || l.wunsch.get("theorie_zuerst").and_then(Value::as_bool) == Some(true))
    {
        &[Schritt::Lesen, Schritt::Planen, Schritt::Schreiben]
    } else {
        l.was.schritte()
    };
    let geplant_kapitel = l
        .ende
        .as_ref()
        .and_then(|e| e.as_ref().ok())
        .and_then(|v| v.get("plan"))
        .and_then(|p| p.get("schritte"))
        .and_then(Value::as_array)
        .map(Vec::len);
    let teil_hinweis = l
        .ende
        .as_ref()
        .and_then(|e| e.as_ref().ok())
        .and_then(|v| v.get("antwort"))
        .and_then(|a| a.get("warnungen"))
        .and_then(Value::as_array)
        .and_then(|w| {
            w.iter()
                .filter_map(Value::as_str)
                .find(|s| s.contains("fehlgeschlagen"))
                .map(str::to_string)
        });
    let zeilen = schritte
        .iter()
        .map(|&sch| {
            // #1852 / LV1976 / LV2014: never report „✓ Theorie geschrieben“ or „✓ Schritte geschrieben“
            // when a run with planned sections built zero sections.
            let abschnitte_fehlen = sch == Schritt::Schreiben
                && (l.was == Was::Uebung || (l.was == Was::Lektion && l.abschnitte.is_some()))
                && (art == Art::Bereit || (art == Art::Fehler && erreicht == Schritt::Schreiben))
                && l.gebaut.is_empty();
            let stand = if abschnitte_fehlen {
                SchrittStand::Fehler
            } else if art == Art::Bereit || sch < erreicht {
                SchrittStand::Fertig
            } else if sch == erreicht && art == Art::Laeuft {
                SchrittStand::Laeuft
            } else {
                SchrittStand::Offen
            };
            let teil_text = (sch == Schritt::Schreiben
                && l.was == Was::Lektion
                && l.abschnitte.is_some()
                && art == Art::Bereit
                && !l.gebaut.is_empty()
                && geplant_kapitel.is_some_and(|g| g > l.gebaut.len()))
            .then(|| {
                let g = geplant_kapitel.unwrap_or(l.gebaut.len());
                teil_hinweis.clone().unwrap_or_else(|| {
                    format!(
                        "{} von {g} bereit · {} fehlgeschlagen",
                        l.gebaut.len(),
                        g.saturating_sub(l.gebaut.len())
                    )
                })
            });
            // #2708: why no theory was built, instead of only that none was.
            let teil_text = teil_text.or_else(|| {
                (abschnitte_fehlen && l.was == Was::Uebung)
                    .then(|| teil_hinweis.clone())
                    .flatten()
            });
            Zeile {
                schritt: sch,
                text: teil_text
                    .unwrap_or_else(|| text(l.was, sch, stand, l.gebaut.len(), &l.gelesen)),
                stand,
            }
        })
        .collect();
    Vorbereitung {
        id: l.id.clone(),
        was: l.was,
        art,
        zeilen,
        wunsch: l.wunsch.clone(),
        ergebnis: l.ende.as_ref().and_then(|e| e.as_ref().ok().cloned()),
        fehler: match (&l.ende, art) {
            (Some(Err(f)), _) => Some(f.clone()),
            (_, Art::Unterbrochen) => {
                Some("Die App wurde beendet, bevor die Vorbereitung fertig war.".into())
            }
            _ => None,
        },
    }
}

/// Where run `id` stands, seen from the app run `prozess`.
pub fn stand(vault: &Vault, id: &str, prozess: &str) -> Result<Option<Vorbereitung>> {
    Ok(laeufe(vault)?
        .iter()
        .rev()
        .find(|l| l.id == id)
        .map(|l| stand_von(l, prozess)))
}

/// The runs the header brings back after a start or reload: not taken by Go nor put away, younger
/// than half a day, newest first.
pub fn offene(
    vault: &Vault,
    prozess: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<Vorbereitung>> {
    let grenze = jetzt - Duration::hours(HOECHSTENS_ALT_STUNDEN);
    Ok(laeufe(vault)?
        .iter()
        .rev()
        .filter(|l| !l.weg && l.t.is_some_and(|t| t >= grenze))
        .map(|l| stand_von(l, prozess))
        .collect())
}

/// The tutor's start from the chat (#2713): refused while a run of `was` whose wish `passt` goes on
/// or waits for his Go. He himself may still order it anew in the window.
pub fn schon_vorbereitet(
    vault: &Vault,
    was: Was,
    passt: impl Fn(&Value) -> bool,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let juenger = |l: &Lauf, d: Duration| l.t.is_some_and(|t| t >= jetzt - d);
    for l in laeufe(vault)?.iter().rev() {
        if l.weg || l.was != was || !passt(&l.wunsch) {
            continue;
        }
        let stand = match l.ende {
            Some(Ok(_)) if juenger(l, Duration::hours(HOECHSTENS_ALT_STUNDEN)) => {
                "ist schon vorbereitet und wartet auf sein „Go“"
            }
            None if juenger(l, Duration::minutes(HOECHSTENS_LAUFEND_MINUTEN)) => {
                "wird gerade schon vorbereitet"
            }
            _ => continue,
        };
        return Err(Error::Rejected(format!(
            "Diese {} {stand} (oben in der Kopfzeile der App). Bereite nichts noch einmal vor, \
             sag ihm das in einem Satz.",
            was.name()
        )));
    }
    Ok(())
}

/// What is being prepared or waits for Go, as lines for the tutor's context (#2713); empty without.
pub fn kontext_zeilen(
    vault: &Vault,
    prozess: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<String> {
    let mut t = String::new();
    for v in offene(vault, prozess, jetzt)? {
        let stand = match v.art {
            _ if v.was == Was::Frage => continue,
            Art::Laeuft => "wird gerade vorbereitet",
            Art::Bereit => "fertig vorbereitet, wartet auf „Go“ in der Kopfzeile",
            Art::Fehler | Art::Unterbrochen => continue,
        };
        let titel = v
            .ergebnis
            .as_ref()
            .and_then(|e| e["plan"]["titel"].as_str())
            .or_else(|| v.wunsch["was"].as_str())
            .map(str::to_string)
            .or_else(|| {
                let (pfad, _) =
                    super::plan::datei_von(vault, v.wunsch["blatt"].as_str()?).ok()??;
                Some(pfad)
            })
            .map_or(String::new(), |t| format!(" „{t}“"));
        let theorie = if v.wunsch["theorie_zuerst"] == true {
            " mit Theorie"
        } else {
            ""
        };
        t.push_str(&format!(
            "{}{titel}{theorie}: {stand}. Nicht noch einmal vorbereiten.\n",
            v.was.name()
        ));
    }
    Ok(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Vault;

    #[test]
    fn a_free_question_is_bigger_by_its_words() {
        for f in [
            "Erklär mir die Theorie dazu",
            "Mach mir eine Mini-Lektion",
            "Zeig das als TAFEL",
            "Bau ein Applet dazu",
            "Mach das bitte ausführlich",
            "Rechne es Schritt für Schritt vor",
            "Erstelle eine Lektion zur Quantenmechanik",
            "Baue ein Applet zum Pendel",
            "Mach eine neue Tafel zur Optik",
            "Große Tafel zum Pendel",
            "Erstelle mir eine Lektion aus meinen Unterlagen im Vault",
            "Erklär mir die Theorie zu Supraleitung",
            "Erklär mir die BCS-Theorie",
            "Erklärst du mir die BCS-Theorie?",
            "Warum ergibt es hier ein Minus? Zeig mir die Herleitung Schritt für Schritt.",
            "Warum ergibt es hier ein Minus? Herleitung bitte.",
            "Fass meine Unterlagen zur Optik ausführlich zusammen",
            "Gibt es dazu eine Simulation? Zeig sie mir als Applet.",
            "Was steht hinter dieser Theorie? Bitte ausführlich.",
            "Erklärst du mir ausführlich, was in meinen Unterlagen steht?",
        ] {
            assert!(gross_gefragt(f), "{f}");
        }
        for f in [
            "Weiter",
            "Was ist hier gemeint?",
            "Wie spät ist es?",
            "Such das im Tafelwerk",
            "Hast du zu Supraleitung und BCS-Theorie Unterlagen in meinem Vault?",
            "Habe ich Unterlagen zur Störungstheorie?",
            "Gibt es schon eine Lektion zu X?",
            "Was steht in meinem Vault zu Supraleitung und BCS-Theorie?",
            "Wo finde ich meine Tafel zum Pendel?",
            "Steht etwas zur Herleitung in meinen Unterlagen?",
            "Hast du schon eine Lektion erstellt?",
            "Was ist die BCS-Theorie?",
            "Ginzburg-Landau-Theorie",
        ] {
            assert!(!gross_gefragt(f), "{f}");
        }
        assert!(gross_gefragt("Zeig mir die Tafeln dazu"));
        assert_eq!(
            hintergrund_ansage("Erklär die Theorie"),
            Some(HINTERGRUND_ANSAGE)
        );
        assert_eq!(hintergrund_ansage("Weiter"), None);
        assert_eq!(
            hintergrund_ansage(
                "Hast du zu Supraleitung und BCS-Theorie Unterlagen in meinem Vault?"
            ),
            None
        );
    }

    #[test]
    fn a_free_question_in_the_background_has_one_step() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Frage, json!({"frage": "Erklär die Theorie"}), "p1");
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen.len(), 1);
        assert_eq!(st.zeilen[0].text, "Antwort vorbereiten");
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn um(min: i64) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-12-05T08:00:00+01:00").unwrap() + Duration::minutes(min)
    }

    fn stande(z: &[Zeile]) -> Vec<(Schritt, SchrittStand)> {
        z.iter().map(|z| (z.schritt, z.stand)).collect()
    }

    fn neu(v: &Vault, was: Was, wunsch: Value, prozess: &str) -> String {
        let id = Id::new().to_string();
        beginne(v, &id, was, wunsch, prozess, um(0)).unwrap();
        id
    }

    fn wb(v: &Vault, e: Value) {
        schreibe(v, zeile(e), um(3)).unwrap();
    }

    #[test]
    fn a_lesson_moves_through_fixed_steps_seen_in_the_cores_own_lines() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Lektion, json!({"was": "Linsen"}), "p1");
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.art, Art::Laeuft);
        use SchrittStand::*;
        assert_eq!(
            stande(&st.zeilen),
            [
                (Schritt::Lesen, Laeuft),
                (Schritt::Planen, Offen),
                (Schritt::Schreiben, Offen)
            ]
        );
        gelesen(&v, &id, "Skript.pdf", um(1)).unwrap();
        assert_eq!(
            stand(&v, &id, "p1").unwrap().unwrap().zeilen[0].text,
            "Quellen lesen: 1 gelesen"
        );
        planen(&v, &id, Some("PLAN"), um(2)).unwrap();
        // Another plan's tile says nothing about this run.
        wb(
            &v,
            json!({"art": "wb_probe_bitte", "plan": "ANDERER", "tafel": "t0"}),
        );
        assert_eq!(
            stand(&v, &id, "p1").unwrap().unwrap().zeilen[1].stand,
            Laeuft
        );
        wb(
            &v,
            json!({"art": "wb_probe_bitte", "plan": "PLAN", "tafel": "t0"}),
        );
        wb(
            &v,
            json!({"art": "wb_abschnitt", "plan": "PLAN", "punkt": 0, "tafel": "t0"}),
        );
        wb(
            &v,
            json!({"art": "wb_abschnitt", "plan": "PLAN", "punkt": 0, "tafel": "t0"}),
        );
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(
            stande(&st.zeilen),
            [
                (Schritt::Lesen, Fertig),
                (Schritt::Planen, Fertig),
                (Schritt::Schreiben, Laeuft)
            ]
        );
        assert_eq!(st.zeilen[0].text, "Gelesen: Skript.pdf");
        assert_eq!(st.zeilen[2].text, "Schritte schreiben: 1 fertig");
        // A source read late changes the list no more: it never goes back.
        gelesen(&v, &id, "Blatt.pdf", um(4)).unwrap();
        assert_eq!(
            stand(&v, &id, "p1").unwrap().unwrap().zeilen[2].stand,
            Laeuft
        );
    }

    #[test]
    fn an_exercise_has_no_writing_step_and_ids_are_checked() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Uebung, json!({}), "p1");
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen.len(), 2);
        assert_eq!(st.zeilen[0].text, "Blatt lesen");
        assert!(beginne(&v, "../x", Was::Uebung, json!({}), "p1", um(0)).is_err());
    }

    #[test]
    fn an_exercise_with_theory_first_tracks_built_theory_sections() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Uebung, json!({"theorie_zuerst": true}), "p1");
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen.len(), 3);
        assert_eq!(st.zeilen[2].text, "Theorie vorbereiten");
        planen(&v, &id, Some("PLAN_UE3"), um(1)).unwrap();
        wb(
            &v,
            json!({"art": "wb_abschnitt", "plan": "PLAN_UE3", "punkt": 0, "tafel": "t0"}),
        );
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen[2].stand, SchrittStand::Laeuft);
        assert_eq!(st.zeilen[2].text, "Theorie vorbereiten: 1 fertig");
        ende(&v, &id, Ok(json!({"plan": {"titel": "Blatt 1"}})), um(2)).unwrap();
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen[2].stand, SchrittStand::Fertig);
        assert_eq!(st.zeilen[2].text, "Theorie geschrieben");
    }

    #[test]
    fn an_exercise_with_theory_first_warns_when_no_theory_tiles_were_built() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Uebung, json!({"theorie_zuerst": true}), "p1");
        planen(&v, &id, Some("PLAN_LEER"), um(1)).unwrap();
        // No `wb_abschnitt` was written (all theory tile / drehbuch calls failed).
        ende(&v, &id, Ok(json!({"plan": {"titel": "Blatt 1"}})), um(2)).unwrap();
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen[2].schritt, Schritt::Schreiben);
        assert_eq!(st.zeilen[2].stand, SchrittStand::Fehler);
        assert_ne!(st.zeilen[2].text, "Theorie geschrieben");
        assert!(
            st.zeilen[2].text.contains("fehlgeschlagen") || st.zeilen[2].text.contains("keine"),
            "expected clear failure text, got: {}",
            st.zeilen[2].text
        );
    }

    #[test]
    fn schreiben_sets_theory_step_running_and_marks_failure_on_zero_tiles_error() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Uebung, json!({"theorie_zuerst": true}), "p1");
        planen(&v, &id, Some("PLAN_LV1976"), um(1)).unwrap();
        schreiben(&v, &id, um(2)).unwrap();
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.zeilen[1].stand, SchrittStand::Fertig);
        assert_eq!(st.zeilen[2].schritt, Schritt::Schreiben);
        assert_eq!(st.zeilen[2].stand, SchrittStand::Laeuft);
        assert_eq!(st.zeilen[2].text, "Theorie vorbereiten");

        ende(&v, &id, Err("Keine Theorie-Kacheln gebaut.".into()), um(3)).unwrap();
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.art, Art::Fehler);
        assert_eq!(st.zeilen[2].stand, SchrittStand::Fehler);
        assert!(st.zeilen[2].text.contains("keine Kachel gebaut"));
    }

    #[test]
    fn lesson_with_plan_and_zero_chapters_marks_writing_step_as_failure() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Lektion, json!({"was": "Optik"}), "p1");
        planen(&v, &id, Some("PLAN_LV2014"), um(1)).unwrap();
        schreiben(&v, &id, um(2)).unwrap();
        ende(
            &v,
            &id,
            Err("Es wurden keine Kapitel gebaut.".into()),
            um(3),
        )
        .unwrap();
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.art, Art::Fehler);
        assert_eq!(st.zeilen[2].schritt, Schritt::Schreiben);
        assert_eq!(st.zeilen[2].stand, SchrittStand::Fehler);
        assert_ne!(st.zeilen[2].text, "Schritte geschrieben");
        assert!(st.zeilen[2].text.contains("kein Kapitel gebaut"));
    }

    #[test]
    fn partial_lesson_chapters_show_failure_reason_on_schreiben_step() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Lektion, json!({"was": "Optik"}), "p1");
        planen(&v, &id, Some("PLAN_FB2367"), um(1)).unwrap();
        for punkt in 0..3 {
            crate::log::append(
                &v.path(ORDNER),
                "pc",
                zeile(json!({
                    "art": "wb_abschnitt",
                    "plan": "PLAN_FB2367",
                    "punkt": punkt,
                    "t": um(2 + punkt as i64).to_rfc3339(),
                })),
            )
            .unwrap();
        }
        ende(
            &v,
            &id,
            Ok(json!({
                "plan": {"titel": "Optik", "schritte": [{}, {}, {}, {}, {}]},
                "antwort": {"warnungen": ["3 von 5 bereit · 2 fehlgeschlagen: Zeitlimit überschritten"]}
            })),
            um(6),
        )
        .unwrap();
        let st = stand(&v, &id, "p1").unwrap().unwrap();
        assert_eq!(st.art, Art::Bereit);
        assert_eq!(st.zeilen[2].schritt, Schritt::Schreiben);
        assert_eq!(st.zeilen[2].stand, SchrittStand::Fertig);
        assert_eq!(
            st.zeilen[2].text,
            "3 von 5 bereit · 2 fehlgeschlagen: Zeitlimit überschritten"
        );
    }

    #[test]
    fn a_ready_run_comes_back_with_wish_and_result_until_go_takes_it() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Lektion, json!({"was": "Linsen"}), "p1");
        ende(&v, &id, Ok(json!({"plan": {"titel": "Linsen"}})), um(5)).unwrap();
        // The app started anew: another process, the ready run is still there.
        let o = offene(&v, "p2", um(10)).unwrap();
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].art, Art::Bereit);
        assert_eq!(o[0].wunsch, json!({"was": "Linsen"}));
        assert_eq!(o[0].ergebnis, Some(json!({"plan": {"titel": "Linsen"}})));
        assert!(o[0].zeilen.iter().all(|z| z.stand == SchrittStand::Fertig));
        weg(&v, &id, um(11)).unwrap();
        assert!(offene(&v, "p2", um(12)).unwrap().is_empty());
    }

    #[test]
    fn a_run_of_an_app_that_ended_is_interrupted_and_old_ones_stay_away() {
        let (_d, v) = vault();
        let id = neu(&v, Was::Uebung, json!({}), "p1");
        assert_eq!(offene(&v, "p1", um(1)).unwrap()[0].art, Art::Laeuft);
        let o = offene(&v, "p2", um(1)).unwrap();
        assert_eq!(o[0].art, Art::Unterbrochen);
        assert!(o[0].fehler.is_some());
        assert!(o[0].zeilen.iter().all(|z| z.stand != SchrittStand::Laeuft));
        assert!(offene(&v, "p2", um(13 * 60)).unwrap().is_empty());
        ende(&v, &id, Err("kein Netz".into()), um(2)).unwrap();
        let st = stand(&v, &id, "p2").unwrap().unwrap();
        assert_eq!(
            (st.art, st.fehler.as_deref()),
            (Art::Fehler, Some("kein Netz"))
        );
    }

    /// #2713: the same wish does not run twice at once, and the tutor's context says what is
    /// prepared.
    #[test]
    fn the_same_wish_runs_once_and_the_context_names_what_is_prepared() {
        let (_d, v) = vault();
        let w = json!({"was": "Linsen", "quellen": ["a"]});
        let id = neu(&v, Was::Lektion, w.clone(), "p1");
        let zweite = |w: &Value, p: &str| {
            let id = Id::new().to_string();
            beginne(&v, &id, Was::Lektion, w.clone(), p, um(1)).map(|()| id)
        };
        let e = zweite(&w, "p1").unwrap_err().to_string();
        assert!(e.contains("wird schon vorbereitet"), "{e}");
        let z = kontext_zeilen(&v, "p1", um(1)).unwrap();
        assert_eq!(
            z,
            "Lektion „Linsen“: wird gerade vorbereitet. Nicht noch einmal vorbereiten.\n"
        );
        ende(
            &v,
            &id,
            Ok(json!({"plan": {"titel": "Dünne Linsen"}})),
            um(2),
        )
        .unwrap();
        let z = kontext_zeilen(&v, "p1", um(3)).unwrap();
        assert!(z.contains("„Dünne Linsen“: fertig vorbereitet"), "{z}");
        // He may order a finished one anew.
        weg(&v, &zweite(&w, "p1").unwrap(), um(3)).unwrap();
        weg(&v, &id, um(4)).unwrap();
        assert_eq!(kontext_zeilen(&v, "p1", um(5)).unwrap(), "");
        // A run of an app that ended blocks nothing.
        zweite(&w, "p1").unwrap();
        zweite(&w, "p2").unwrap();
    }

    #[test]
    fn a_round_of_ten_seconds_is_a_bigger_preparation() {
        assert!(!lang(0));
        assert!(!lang(9_999));
        assert!(lang(10_000));
        assert!(lang(60_000));
    }
}
