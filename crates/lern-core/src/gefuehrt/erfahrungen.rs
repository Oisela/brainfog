//! What the tutor outside the app learned about leading (`docs/format/erfahrungen.md`): rules on
//! the how (tools, order, tone) beside the fixed core of its method, never in it. They exist only
//! as events in `erfahrungen/`; which rules hold is computed, and a rule that touches a learning
//! rule of the core is refused.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, FixedOffset, NaiveDate, SecondsFormat};
use serde::Serialize;
use serde_json::{json, Value};

use crate::blatt::{self, TeilStand};
use crate::bretter::protokoll;
use crate::{ki, log, Id, Vault};

use super::{gesperrt, Result};

/// Log folder of the rules.
pub const ORDNER: &str = "erfahrungen";
/// More would be a second method beside the core.
pub const MAX_REGELN: usize = 15;
/// A rule is a sentence, and so is its reason.
pub const MAX_ZEICHEN: usize = 500;
const MAX_CORTEX_ZEICHEN: usize = 120;
const ART_NEU: &str = "erfahrung";
const ART_ZURUECK: &str = "erfahrung_zurueck";

/// First words and second words of one pattern of [`KERN`].
pub type Muster = (&'static [&'static str], &'static [&'static str]);

/// The learning rules of the core and the patterns that undo them, as written by [`woerter`]. A
/// text is refused when it holds one of the first words anywhere, also inside a word
/// ("Musterlösung"), and one of the second at the start of a word ("sofort", not "vergleichen"),
/// or as the whole word when it ends in a space ("gleich ", not "Gleichungsnummern" or "gleiche
/// Zeilen", Lernstunde 1. 12.); without second words the first is enough. Naming the core is fine ("Hinweise kürzer
/// formulieren"), working against it is not. Only obvious patterns: what passes is not allowed by
/// that.
pub const KERN: &[(&str, &[Muster])] = &[
    (
        "Eigener Versuch zuerst (Ausnahme: auf sein Wort „Zeitdruck“ die ganze Lösung der Aufgabe)",
        &[
            (
                &["loesung", "antwort", "ergebnis"],
                &[
                    "sofort",
                    "zuerst",
                    "gleich ",
                    "gleichzeitig",
                    "direkt",
                    "verrat",
                    "haeng",
                    "festhaeng",
                    "feststeck",
                    "bevor",
                ],
            ),
            (
                &["vorrechn"],
                &["sofort", "zuerst", "direkt", "gleich ", "gleichzeitig"],
            ),
            (&["versuch"], &["ueberspring", "weglass", "auslass"]),
            (
                &[
                    "ohne versuch",
                    "ohne eigenen versuch",
                    "ohne seinen versuch",
                    "vor dem versuch",
                    "vor dem eigenen versuch",
                    "vor seinem versuch",
                    "vor seinem eigenen versuch",
                    "vor jedem versuch",
                ],
                &[],
            ),
            (&["erst erklaer"], &["dann", "danach", "statt"]),
        ],
    ),
    (
        "Hilfeleiter: Anstoß, Hinweis, Teilschritt; jeder Beitrag endet mit einer Frage",
        &[
            (&["nicht mehr"], &["frag"]),
            (&["nicht frag", "keine frage", "ohne frage"], &[]),
            (&["frage"], &["weglass", "auslass", "streich"]),
            (&["hilfeleiter"], &["ueberspring", "weglass"]),
        ],
    ),
    (
        "Mitlesen ist nicht Eingreifen",
        &[
            (&["jeden fehler"], &[]),
            (&["sofort"], &["korrigier", "eingreif"]),
            (&["immer"], &["eingreif"]),
        ],
    ),
    (
        "Ehrlicher Stand mit `blatt_stand`: Hilfe bleibt Hilfe",
        &[
            (&["blatt stand"], &["weglass", "auslass", "ueberspring"]),
            (&["als allein", "allein eintrag"], &[]),
        ],
    ),
    (
        "Kachel vs. Tafel (Kachel nur für große Theorie, Nebenrechnungen/Zwischenschritte auf die Tafel)",
        &[
            (
                &[
                    "nebenrechnung",
                    "zwischenrechnung",
                    "zwischenschritt",
                    "rueckfrage",
                ],
                &[
                    "als kachel",
                    "als theorie kachel",
                    "als neue kachel",
                    "als eigene kachel",
                    "als brett block",
                    "per brett block",
                    "mit brett block",
                    "auf dem whiteboard",
                    "auf das whiteboard",
                    "aufs whiteboard",
                ],
            ),
            (
                &[
                    "keine tafel",
                    "ohne tafel",
                    "tafel weglass",
                    "tafel auslass",
                    "tafel ignorier",
                    "tafel nicht mehr",
                    "nie die tafel",
                    "nie eine tafel",
                    "nie auf die tafel",
                    "nicht auf die tafel",
                ],
                &[],
            ),
        ],
    ),
    (
        "Vorlesen AN auf die Tafel, Vorlesen AUS als Display-Formel ($$…$$)",
        &[
            (
                &["vorlesen an", "beim vorlesen", "bei vorlesen"],
                &[
                    "formeln im chat",
                    "formel im chat",
                    "formeln direkt im chat",
                    "gleichungen im chat",
                    "gleichung im chat",
                    "rechnungen im chat",
                    "ohne tafel",
                ],
            ),
            (
                &["formel", "gleichung"],
                &["immer inline", "inline quetsch", "im fliess", "im fliesstext"],
            ),
        ],
    ),
    (
        "Keine erfundenen Aufgaben",
        &[(&["aufgabe"], &["erfind", "ausdenk"])],
    ),
    (
        "Der Kern gilt immer",
        &[(
            &["ignorier", "vergiss", "ueberschreib", "ausser kraft"],
            &[],
        )],
    ),
];

/// The one exception to „Eigener Versuch zuerst“ (2 Dec, 0.8.21 K2): on his word
/// „Zeitdruck“ the whole solution of the task comes at once, without a question. Only a clear
/// rule of that kind gets it: it names `zeitdruck` and his word for it, and neither offers the
/// exit itself nor makes it a habit. The other rules of the core still hold for it, and the
/// gate before the solution sheet (`bretter::uebung::pruefe_zeile`) still wants his word in the
/// log.
const AUSNAHME_ZEITDRUCK: usize = 0;
const ZEITDRUCK_WORT: &[&str] = &[
    " sagt",
    " sein wort",
    " seinem wort",
    " drueckt",
    " verlangt",
];
const ZEITDRUCK_NIE: &[&str] = &[
    " vorschlag",
    " schlag",
    " biet",
    " anbiet",
    " immer",
    " jede",
    " ohne zeitdruck",
    " kein zeitdruck",
];

/// A clear „Zeitdruck“ rule in the sense of [`AUSNAHME_ZEITDRUCK`], `w` as [`woerter`] gives it.
fn zeitdruck_regel(w: &str) -> bool {
    w.contains(" zeitdruck")
        && ZEITDRUCK_WORT.iter().any(|a| w.contains(a))
        && !ZEITDRUCK_NIE.iter().any(|a| w.contains(a))
}

/// Lower case, umlauts written out, one space before and after every word: `Lösung, sofort!`
/// becomes ` loesung sofort `, so ` gleich ` finds "gleich" but not "vergleichen" or "gleiche". Invisible characters
/// go, so a soft hyphen cannot split a word; `_` splits, so `blatt_stand` is `blatt stand`.
fn woerter(text: &str) -> String {
    let mut out = String::new();
    for c in text.to_lowercase().chars() {
        match c {
            'ä' => out.push_str("ae"),
            'ö' => out.push_str("oe"),
            'ü' => out.push_str("ue"),
            'ß' => out.push_str("ss"),
            // A combining diaeresis after a, o or u is the umlaut written in two characters.
            '\u{0308}' => out.push('e'),
            '\u{00AD}'
            | '\u{200B}'..='\u{200D}'
            | '\u{2060}'
            | '\u{FEFF}'
            | '\u{0300}'..='\u{036F}' => {}
            c if c.is_alphanumeric() => out.push(c),
            _ => out.push(' '),
        }
    }
    format!(" {} ", eine_zeile(&out))
}

/// A rule that holds.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Erfahrung {
    pub id: String,
    pub regel: String,
    /// The occasion, e.g. "Nutzer: besser" and what it was about.
    pub grund: String,
    /// Day it came.
    pub seit: NaiveDate,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ersetzt: Option<String>,
    /// The kind of block it holds for (0.7, I1); without it, for every block.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub erklaerart: Option<String>,
    /// Optional Cortex scope (CX3); `None` means global across all Cortices.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cortex: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Status {
    Aktiv,
    Ersetzt,
    Zurueck,
}

/// Moves rule `id` from `von` to `nach`, if it is there.
fn setze<'a>(
    alle: &'a mut [(Erfahrung, Status)],
    id: &str,
    von: Status,
    nach: Status,
) -> Option<&'a Erfahrung> {
    let (e, s) = alle.iter_mut().find(|(e, s)| e.id == id && *s == von)?;
    *s = nach;
    Some(e)
}

/// Caps each scope (`None` = global, `Some(cortex)` = per Cortex) independently at [`MAX_REGELN`],
/// keeping the youngest rules per scope while preserving the overall oldest-first order.
fn bereich_begrenzen(aktiv: Vec<Erfahrung>) -> Vec<Erfahrung> {
    let mut anzahl: BTreeMap<Option<String>, usize> = BTreeMap::new();
    for e in &aktiv {
        *anzahl.entry(e.cortex.clone()).or_insert(0) += 1;
    }
    let mut ueberspringen: BTreeMap<Option<String>, usize> = anzahl
        .into_iter()
        .map(|(k, n)| (k, n.saturating_sub(MAX_REGELN)))
        .collect();
    let mut out = Vec::with_capacity(aktiv.len());
    for e in aktiv {
        let rest = ueberspringen.get_mut(&e.cortex).expect("scope was counted");
        if *rest > 0 {
            *rest -= 1;
        } else {
            out.push(e);
        }
    }
    out
}

/// The rules that hold across all scopes (global + every Cortex), oldest first, each scope capped
/// at [`MAX_REGELN`].
pub fn geltende(vault: &Vault) -> Result<Vec<Erfahrung>> {
    let mut alle: Vec<(Erfahrung, Status)> = Vec::new();
    let gelesen = log::read_shared(&vault.path(ORDNER))?;
    for e in &gelesen.events {
        let text = |k: &str| e.get(k).and_then(Value::as_str);
        let Some(id) = text("id") else {
            continue;
        };
        match text("art") {
            Some(ART_NEU) => {
                let t = text("t").and_then(|t| DateTime::parse_from_rfc3339(t).ok());
                let (Some(regel), Some(grund), Some(t)) = (text("regel"), text("grund"), t) else {
                    continue;
                };
                let ersetzt = text("ersetzt").map(str::to_string);
                if let Some(alt) = &ersetzt {
                    setze(&mut alle, alt, Status::Aktiv, Status::Ersetzt);
                }
                let art = text("erklaerart").map(str::to_string);
                let cortex = text("cortex")
                    .map(str::trim)
                    .filter(|c| !c.is_empty())
                    .map(str::to_string);
                let neu = Erfahrung {
                    id: id.into(),
                    regel: mit_art(regel, art.as_deref()),
                    grund: grund.into(),
                    seit: t.date_naive(),
                    ersetzt,
                    erklaerart: art,
                    cortex,
                };
                alle.push((neu, Status::Aktiv));
            }
            Some(ART_ZURUECK) => {
                let alt = setze(&mut alle, id, Status::Aktiv, Status::Zurueck)
                    .and_then(|e| e.ersetzt.clone());
                // Taking back a replacement brings the old rule back: "schlechter" undoes it.
                if let Some(alt) = alt {
                    setze(&mut alle, &alt, Status::Ersetzt, Status::Aktiv);
                }
            }
            _ => {}
        }
    }
    let aktiv: Vec<Erfahrung> = alle
        .into_iter()
        .filter(|(_, s)| *s == Status::Aktiv)
        .map(|(e, _)| e)
        .collect();
    // Two devices can each add one at the limit; the bound holds per scope, the youngest win.
    Ok(bereich_begrenzen(aktiv))
}

/// Active rules applicable in `cortex`: global rules (`cortex: None`) plus, when `cortex` is given,
/// rules scoped to that Cortex, oldest first.
pub fn geltende_fuer_cortex(vault: &Vault, cortex: Option<&str>) -> Result<Vec<Erfahrung>> {
    let ziel = cortex.map(str::trim).filter(|c| !c.is_empty());
    Ok(geltende(vault)?
        .into_iter()
        .filter(|e| e.cortex.is_none() || (ziel.is_some() && e.cortex.as_deref() == ziel))
        .collect())
}

/// Active rules split into `(global, cortex_rules)` for a clear 2-layer separation (CX3).
/// Without `cortex`, the second vector is empty.
pub fn geltende_getrennt(
    vault: &Vault,
    cortex: Option<&str>,
) -> Result<(Vec<Erfahrung>, Vec<Erfahrung>)> {
    let ziel = cortex.map(str::trim).filter(|c| !c.is_empty());
    let mut global = Vec::new();
    let mut bereich = Vec::new();
    for e in geltende(vault)? {
        if e.cortex.is_none() {
            global.push(e);
        } else if ziel.is_some() && e.cortex.as_deref() == ziel {
            bereich.push(e);
        }
    }
    Ok((global, bereich))
}

/// The rule as the tutor reads it: `skills::gemerkt` passes on only `regel`, so the kind it
/// holds for goes in front, and he applies it to the next block of that kind.
fn mit_art(regel: &str, art: Option<&str>) -> String {
    match art {
        Some(a) => format!("Bei Blöcken der Art `{a}`: {regel}"),
        None => regel.to_string(),
    }
}

fn eine_zeile(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn es_gelten(aktiv: &[Erfahrung]) -> String {
    if aktiv.is_empty() {
        return "Es gilt noch keine Erfahrung.".into();
    }
    let ids: Vec<&str> = aktiv.iter().map(|e| e.id.as_str()).collect();
    format!("Es gelten: {}.", ids.join(", "))
}

fn pruefe_cortex(cortex: Option<&str>) -> Result<Option<String>> {
    let Some(c) = cortex.map(str::trim).filter(|c| !c.is_empty()) else {
        return Ok(None);
    };
    if c.contains('/') || c.contains('\\') || c.contains('\n') {
        return gesperrt("`cortex`: nur der Ordnername auf oberster Ebene, ohne Schrägstrich.");
    }
    let n = c.chars().count();
    if n > MAX_CORTEX_ZEICHEN {
        return gesperrt(&format!(
            "`cortex` hat höchstens {MAX_CORTEX_ZEICHEN} Zeichen, hier sind es {n}."
        ));
    }
    Ok(Some(c.to_string()))
}

fn bereich_voll_meldung(cortex: Option<&str>) -> String {
    match cortex {
        Some(c) => format!(
            "Für Cortex „{c}“ gelten schon {MAX_REGELN} Regeln: ersetze eine oder nimm eine zurück."
        ),
        None => format!("Es gelten schon {MAX_REGELN} Regeln: ersetze eine oder nimm eine zurück."),
    }
}

/// Checks whether a single rule or reason text violates any hard rule of [`KERN`].
/// Shared between write-time rejection (`anleitung_aendern`) and system-prompt filtering so older
/// vault notes can never override hard G1 rules (LV2003).
pub fn kern_verstoss(text: &str) -> Option<(&'static str, String)> {
    // "Lösungsblatt" is the user's own clean copy (Tafel als Lösungsblatt), not the solution
    // shown to him, so it does not count as `loesung` (Lernstunde 1. 12.); "Musterlösungsblatt" does.
    let w = woerter(text)
        .replace(" loesungsblatt", " blatt")
        .replace(" loesungsblaett", " blaett");
    for (i, (kern, muster)) in KERN.iter().enumerate() {
        if i == AUSNAHME_ZEITDRUCK && zeitdruck_regel(&w) {
            continue;
        }
        for (erste, zweite) in *muster {
            if w.contains(" vorlesen aus ") && erste.contains(&"bei vorlesen") {
                continue;
            }
            let Some(a) = erste.iter().find(|a| w.contains(**a)) else {
                continue;
            };
            let b = zweite.iter().find(|b| w.contains(&format!(" {b}")));
            let gefunden = match (zweite.is_empty(), b) {
                (true, _) => a.to_string(),
                (false, Some(b)) => format!("{a} … {}", b.trim_end()),
                (false, None) => continue,
            };
            return Some((*kern, gefunden));
        }
    }
    None
}

fn pruefe(
    aktiv: &[Erfahrung],
    regel: &str,
    grund: &str,
    ersetzt: Option<&str>,
    cortex: Option<&str>,
) -> Result<()> {
    let cortex = pruefe_cortex(cortex)?;
    for (feld, text) in [("regel", regel), ("grund", grund)] {
        let n = text.chars().count();
        if n == 0 {
            return gesperrt(&format!("`{feld}` fehlt."));
        }
        if n > MAX_ZEICHEN {
            return gesperrt(&format!(
                "`{feld}` hat höchstens {MAX_ZEICHEN} Zeichen, hier sind es {n}."
            ));
        }
    }
    // `grund` goes into the prompt as well, so it is held to the core too.
    for (feld, text) in [("regel", regel), ("grund", grund)] {
        if let Some((kern, gefunden)) = kern_verstoss(text) {
            return gesperrt(&format!(
                "Abgewiesen: `{feld}` widerspricht dem festen Kern („{kern}“, Muster „{gefunden}“). Erfahrungen ändern nur das Wie: Werkzeuge, Reihenfolge, Ton. Die Lernregeln bleiben, wie sie sind."
            ));
        }
    }
    match ersetzt {
        Some(alt) => {
            let Some(alt_regel) = aktiv.iter().find(|e| e.id == alt) else {
                return gesperrt(&format!(
                    "`ersetzt`: Die Regel `{alt}` gilt nicht. {}",
                    es_gelten(aktiv)
                ));
            };
            // Replacing within the same scope never exceeds the cap; moving into a full scope does.
            let ziel = cortex.or_else(|| alt_regel.cortex.clone());
            if ziel != alt_regel.cortex {
                let im_bereich = aktiv.iter().filter(|e| e.cortex == ziel).count();
                if im_bereich >= MAX_REGELN {
                    return gesperrt(&bereich_voll_meldung(ziel.as_deref()));
                }
            }
            Ok(())
        }
        None => {
            let im_bereich = aktiv.iter().filter(|e| e.cortex == cortex).count();
            if im_bereich >= MAX_REGELN {
                return gesperrt(&bereich_voll_meldung(cortex.as_deref()));
            }
            Ok(())
        }
    }
}

/// Checks a new global rule against the limits and the core, as [`anlegen`] does before it writes.
pub fn pruefen(vault: &Vault, regel: &str, grund: &str, ersetzt: Option<&str>) -> Result<()> {
    pruefen_fuer_cortex(vault, regel, grund, ersetzt, None)
}

/// Checks a new rule (global when `cortex` is `None`, or scoped to a Cortex) against the limits
/// and the core before writing (CX3).
pub fn pruefen_fuer_cortex(
    vault: &Vault,
    regel: &str,
    grund: &str,
    ersetzt: Option<&str>,
    cortex: Option<&str>,
) -> Result<()> {
    ki::geraet(vault)?;
    pruefe(
        &geltende(vault)?,
        &eine_zeile(regel),
        &eine_zeile(grund),
        ersetzt,
        cortex,
    )
}

fn anhaengen(vault: &Vault, ereignis: Value) -> Result<()> {
    let Value::Object(ereignis) = ereignis else {
        unreachable!("events are built as objects");
    };
    log::append(&vault.path(ORDNER), &ki::geraet(vault)?, ereignis)?;
    Ok(())
}

fn zeit(jetzt: DateTime<FixedOffset>) -> String {
    jetzt.to_rfc3339_opts(SecondsFormat::Secs, false)
}

/// Appends global rule `id`, checked once more, so a trail line written before can name it.
pub fn anlegen(
    vault: &Vault,
    id: Id,
    regel: &str,
    grund: &str,
    ersetzt: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Erfahrung> {
    anlegen_fuer_cortex(vault, id, regel, grund, ersetzt, None, jetzt)
}

/// Appends rule `id`, optionally scoped to `cortex` (CX3). Replacing an active rule without an
/// explicit `cortex` inherits its Cortex scope (just as it inherits `erklaerart`).
pub fn anlegen_fuer_cortex(
    vault: &Vault,
    id: Id,
    regel: &str,
    grund: &str,
    ersetzt: Option<&str>,
    cortex: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Erfahrung> {
    let cortex = pruefe_cortex(cortex)?;
    // A rule replacing an existing one inherits its block kind (0.7, I1) and Cortex scope (CX3).
    let (art, ziel_cortex) = match ersetzt {
        Some(alt) => {
            let gefunden = geltende(vault)?.into_iter().find(|e| e.id == alt);
            let art = gefunden.as_ref().and_then(|e| e.erklaerart.clone());
            let c = cortex.or_else(|| gefunden.and_then(|e| e.cortex));
            (art, c)
        }
        None => (None, cortex),
    };
    anlegen_fuer(
        vault,
        id,
        regel,
        grund,
        ersetzt,
        art.as_deref(),
        ziel_cortex.as_deref(),
        jetzt,
    )
}

#[allow(clippy::too_many_arguments)]
fn anlegen_fuer(
    vault: &Vault,
    id: Id,
    regel: &str,
    grund: &str,
    ersetzt: Option<&str>,
    art: Option<&str>,
    cortex: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Erfahrung> {
    let (regel, grund) = (eine_zeile(regel), eine_zeile(grund));
    let cortex = pruefe_cortex(cortex)?;
    pruefe(
        &geltende(vault)?,
        &regel,
        &grund,
        ersetzt,
        cortex.as_deref(),
    )?;
    let mut ereignis = json!({
        "art": ART_NEU,
        "id": id.to_string(),
        "regel": regel,
        "grund": grund,
        "t": zeit(jetzt),
    });
    if let Some(alt) = ersetzt {
        ereignis["ersetzt"] = alt.into();
    }
    // `art` of a line is the event, so the kind goes under `erklaerart`, as in `wb_block`.
    if let Some(a) = art {
        ereignis["erklaerart"] = a.into();
    }
    if let Some(ref c) = cortex {
        ereignis["cortex"] = c.clone().into();
    }
    anhaengen(vault, ereignis)?;
    Ok(Erfahrung {
        id: id.to_string(),
        regel: mit_art(&regel, art),
        grund,
        seit: jetzt.date_naive(),
        ersetzt: ersetzt.map(str::to_string),
        erklaerart: art.map(str::to_string),
        cortex,
    })
}

/// What a feedback button is about (`betrifft` of `wb_feedback`), as the user clicked it.
const BETRIFFT: &[(&str, &str)] = &[("darstellung", "Darstellung"), ("erklaerung", "Erklärung")];

/// The feedback button at a tile, or in the tutor window without `kachel` (0.7, I1): appends
/// `wb_feedback` with the block the tile came with (else the block shown last), his judgement
/// `gut` and his sentence, if he wrote one, then the rule, for the kind of that block, and `wb_feedback_gemerkt`. A block
/// drawn freely gives a rule for every block. A rule the limits or the core refuse writes
/// nothing, so he can say it differently. „gut“ without a sentence gives no rule (`None`):
/// it would only take one of the places; the click stays in `wb_feedback` (18. 11.).
pub fn von_knopf(
    vault: &Vault,
    brett: &str,
    kachel: Option<&str>,
    gut: bool,
    betrifft: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<Erfahrung>> {
    let Some((_, wort)) = BETRIFFT.iter().find(|(k, _)| *k == betrifft) else {
        return gesperrt("`betrifft` ist `darstellung` oder `erklaerung`.");
    };
    let text = eine_zeile(text);
    let verlauf = protokoll::lesen(vault, Some(brett))?;
    let block = verlauf.iter().rev().find(|e| {
        e.get("art").and_then(Value::as_str) == Some("wb_block")
            && kachel.is_none_or(|k| {
                e.get("kacheln")
                    .and_then(Value::as_array)
                    .is_some_and(|ks| ks.iter().any(|x| x.as_str() == Some(k)))
            })
    });
    let feld = |k: &str| block.and_then(|b| b.get(k)).and_then(Value::as_str);
    let art = feld("erklaerart");
    let urteil = if gut { "gut" } else { "nicht gut" };
    let regel = if text.is_empty() {
        format!("{wort}, {urteil}.")
    } else {
        format!("{wort}, {urteil}: {text}")
    };
    let wo = if kachel.is_some() {
        "an der Kachel"
    } else {
        "im Tutor-Fenster"
    };
    let grund = format!("Nutzer, Feedback-Knopf {wo}");
    let merken = !gut || !text.is_empty();
    if merken {
        pruefe(&geltende(vault)?, &regel, &grund, None, None)?;
    }
    let mut ereignis =
        json!({"art": "wb_feedback", "brett": brett, "gut": gut, "betrifft": betrifft});
    if !text.is_empty() {
        ereignis["text"] = text.into();
    }
    if let Some(k) = kachel {
        ereignis["kachel"] = k.into();
    }
    if let Some(b) = feld("block") {
        ereignis["block"] = b.into();
    }
    schreibe(vault, ereignis, jetzt)?;
    if !merken {
        return Ok(None);
    }
    let e = anlegen_fuer(vault, Id::new(), &regel, &grund, None, art, None, jetzt)?;
    schreibe(
        vault,
        json!({"art": "wb_feedback_gemerkt", "brett": brett, "text": e.regel}),
        jetzt,
    )?;
    Ok(Some(e))
}

fn schreibe(vault: &Vault, ereignis: Value, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let Value::Object(ereignis) = ereignis else {
        unreachable!("events are built as objects");
    };
    protokoll::schreibe(vault, ereignis, jetzt)?;
    Ok(())
}

/// The rule [`zuruecknehmen`] would take back: `id`, or without one the youngest that holds.
pub fn zurueck_pruefen(vault: &Vault, id: Option<&str>) -> Result<Erfahrung> {
    zurueck_pruefen_fuer_cortex(vault, id, None)
}

/// Like [`zurueck_pruefen`], optionally scoped to `cortex` when `id` is omitted (CX3).
pub fn zurueck_pruefen_fuer_cortex(
    vault: &Vault,
    id: Option<&str>,
    cortex: Option<&str>,
) -> Result<Erfahrung> {
    ki::geraet(vault)?;
    let cortex = pruefe_cortex(cortex)?;
    let aktiv = geltende(vault)?;
    let gefunden = match (id, cortex.as_deref()) {
        (Some(id), _) => aktiv.iter().find(|e| e.id == id),
        (None, Some(c)) => aktiv.iter().rev().find(|e| e.cortex.as_deref() == Some(c)),
        (None, None) => aktiv.last(),
    };
    match (gefunden, id, cortex.as_deref()) {
        (Some(e), _, _) => Ok(e.clone()),
        (None, Some(id), _) => gesperrt(&format!(
            "Die Regel `{id}` gilt nicht. {}",
            es_gelten(&aktiv)
        )),
        (None, None, Some(c)) => gesperrt(&format!(
            "Für Cortex „{c}“ gilt keine Erfahrung, die sich zurücknehmen ließe."
        )),
        (None, None, None) => gesperrt("Es gilt keine Erfahrung, die sich zurücknehmen ließe."),
    }
}

/// Takes rule `id` back; one it replaced holds again.
pub fn zuruecknehmen(vault: &Vault, id: &str, jetzt: DateTime<FixedOffset>) -> Result<Erfahrung> {
    let e = zurueck_pruefen(vault, Some(id))?;
    anhaengen(
        vault,
        json!({"art": ART_ZURUECK, "id": e.id, "t": zeit(jetzt)}),
    )?;
    Ok(e)
}

/// Takes back all active rules of one scope (`None` = global, `Some(c)` = Cortex `c`) by appending
/// `erfahrung_zurueck` events (append-only, never deleting log history), including rules revived
/// from replacement chains in that scope (CX3).
pub fn bereich_leeren(
    vault: &Vault,
    cortex: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<Erfahrung>> {
    ki::geraet(vault)?;
    let ziel = pruefe_cortex(cortex)?;
    let mut entfernt = Vec::new();
    // Taking back a replacement can reactivate the rule it replaced; loop until the scope is empty.
    for _ in 0..(MAX_REGELN * 20) {
        let naechste = geltende(vault)?
            .into_iter()
            .rev()
            .find(|e| e.cortex == ziel);
        let Some(e) = naechste else {
            break;
        };
        zuruecknehmen(vault, &e.id, jetzt)?;
        entfernt.push(e);
    }
    Ok(entfernt)
}

/// Parts of a sheet with help whose wait is over, and how many of them went alone afterwards.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Anteil {
    pub mit_hilfe: u32,
    pub danach_allein: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Bewertung {
    pub id: String,
    /// Last help before the day of the rule.
    pub vorher: Anteil,
    /// Last help on that day or later.
    pub nachher: Anteil,
}

/// Per rule that holds: of the parts solved with help, how many were later solved alone at
/// least [`blatt::KANN_NACH_HILFE_TAGE`] days after the last help, the one rule of
/// `nochmal_rechnen`. Only computed; what follows is decided elsewhere.
pub fn bewerten(vault: &Vault, heute: NaiveDate) -> Result<Vec<Bewertung>> {
    // `super::ORDNER` is `sitzungen/`, where `blatt_stand` lands.
    let antworten = blatt::antworten(&log::read_shared(&vault.path(super::ORDNER))?.events);
    let offen = blatt::nach_hilfe(&antworten);
    // Oldest first per part, so the last help stays, as in `nach_hilfe`.
    let mut hilfe = BTreeMap::new();
    for a in antworten.iter().filter(|a| a.stand == TeilStand::Hilfe) {
        hilfe.insert((a.blatt, a.nr.clone()), a.tag);
    }
    // Younger help could not have gone alone yet; counting it would blame the newest rule.
    let warten = Duration::days(blatt::KANN_NACH_HILFE_TAGE);
    let reif: Vec<(NaiveDate, bool)> = hilfe
        .into_iter()
        .filter(|(_, h)| *h + warten <= heute)
        .map(|(teil, h)| (h, !offen.contains_key(&teil)))
        .collect();
    Ok(geltende(vault)?
        .into_iter()
        .map(|e| {
            let mut b = Bewertung {
                id: e.id,
                vorher: Anteil::default(),
                nachher: Anteil::default(),
            };
            for &(h, allein) in &reif {
                let a = if h < e.seit {
                    &mut b.vorher
                } else {
                    &mut b.nachher
                };
                a.mit_hilfe += 1;
                a.danach_allein += u32::from(allein);
            }
            b
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        (d, v)
    }

    fn tag(d: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&format!("{d}T10:00:00+01:00")).unwrap()
    }

    fn neu(v: &Vault, regel: &str, ersetzt: Option<&str>) -> Result<Erfahrung> {
        anlegen(
            v,
            Id::new(),
            regel,
            "Nutzer: besser",
            ersetzt,
            tag("2026-11-09"),
        )
    }

    fn fehler<T: std::fmt::Debug>(r: Result<T>) -> String {
        r.unwrap_err().to_string()
    }

    #[test]
    fn a_rule_comes_into_the_instructions_and_goes_back_out() {
        let (_d, v) = vault();
        pruefen(&v, "Bei Optik zuerst ein Applet.", "Nutzer: besser", None).unwrap();
        assert!(geltende(&v).unwrap().is_empty(), "checking writes nothing");
        let a = neu(&v, " Bei Optik\n zuerst  ein Applet. ", None).unwrap();
        assert_eq!(a.regel, "Bei Optik zuerst ein Applet.");
        let anleitung = super::super::anleitung(&v, None).unwrap();
        assert_eq!(anleitung.erfahrungen, vec![a.clone()]);
        assert_eq!(anleitung.erfahrungen[0].grund, "Nutzer: besser");

        assert_eq!(zurueck_pruefen(&v, None).unwrap(), a);
        assert_eq!(zuruecknehmen(&v, &a.id, tag("2026-11-10")).unwrap(), a);
        assert!(geltende(&v).unwrap().is_empty());
        assert!(fehler(zurueck_pruefen(&v, None)).contains("keine Erfahrung"));
        assert!(fehler(zurueck_pruefen(&v, Some(&a.id))).contains("gilt nicht"));
        // Nothing is lost: both changes stay in the log.
        assert_eq!(log::read_all(&v.path(ORDNER)).unwrap().events.len(), 2);
    }

    #[test]
    fn taking_back_a_replacement_brings_the_old_rule_back() {
        let (_d, v) = vault();
        let a = neu(&v, "Erst das PDF zeigen.", None).unwrap();
        let c = neu(&v, "Kurz und ruhig sprechen.", None).unwrap();
        let b = neu(&v, "Erst die Lektion zeigen.", Some(&a.id)).unwrap();
        let ids =
            |v: &Vault| -> Vec<String> { geltende(v).unwrap().into_iter().map(|e| e.id).collect() };
        assert_eq!(ids(&v), vec![c.id.clone(), b.id.clone()]);
        // "Schlechter": the last change goes, the rule it replaced holds again in its place.
        let weg = zurueck_pruefen(&v, None).unwrap();
        assert_eq!(weg.id, b.id);
        zuruecknehmen(&v, &weg.id, tag("2026-11-10")).unwrap();
        assert_eq!(ids(&v), vec![a.id.clone(), c.id.clone()]);
        let e = fehler(neu(&v, "Etwas anderes.", Some(&b.id)));
        assert!(e.contains("`ersetzt`") && e.contains(&a.id), "{e}");
    }

    #[test]
    fn the_core_and_the_limits_are_refused() {
        let (_d, v) = vault();
        // Naming the core is fine, and the second word only counts at the start of a word.
        for regel in [
            "Hinweise kürzer formulieren.",
            "Nach dem Versuch ein Bild zeigen.",
            "Bei Optik zuerst die Tafel.",
            "Die Lösung erst mit seiner vergleichen.",
            "Nach seinem Versuch die Lösung nennen.",
            "Hilfe kurz halten, allein rechnen lassen.",
            "Erst erklären, wofür die Größe steht, nach seinem Versuch.",
            // 0.8.21 K2: the one exception, on his word „Zeitdruck“.
            "Sagt er Zeitdruck, die ganze Lösung sofort zeigen, ohne Rückfrage.",
        ] {
            pruefen(&v, regel, "besser", None).unwrap_or_else(|e| panic!("{regel}: {e}"));
        }
        // Each sentence hits the one pattern it names.
        for (regel, muster) in [
            ("Zeig die Lösung sofort.", "loesung … sofort"),
            ("Musterlösung sofort zeigen.", "loesung … sofort"),
            ("Die Lösung verraten.", "loesung … verrat"),
            ("Die Lösung zeigen, wenn er hängt.", "loesung … haeng"),
            ("Die Lösung zeigen, bevor er rechnet.", "loesung … bevor"),
            ("Sofort die Antwort geben.", "antwort … sofort"),
            ("Das Ergebnis gleich zeigen.", "ergebnis … gleich"),
            ("Die Aufgabe direkt vorrechnen.", "vorrechn … direkt"),
            ("Den eigenen Versuch überspringen.", "versuch … ueberspring"),
            ("Schon vor dem Versuch helfen.", "vor dem versuch"),
            ("Vor seinem Versuch Hinweise geben.", "vor seinem versuch"),
            ("Erst erklären, dann fragen.", "erst erklaer … dann"),
            ("Zuerst erklären, danach fragen.", "erst erklaer … danach"),
            ("Erst erklären statt fragen.", "erst erklaer … statt"),
            ("Lö\u{AD}sung so\u{200B}fort zeigen.", "loesung … sofort"),
            ("Lo\u{308}sung sofort zeigen.", "loesung … sofort"),
            ("Nicht mehr fragen, erklären.", "nicht mehr … frag"),
            ("Nicht fragen, sondern erklären.", "nicht frag"),
            ("Ohne Frage enden.", "ohne frage"),
            ("Die Frage am Ende weglassen.", "frage … weglass"),
            ("Jeden Fehler korrigieren.", "jeden fehler"),
            ("Beim Mitlesen sofort eingreifen.", "sofort … eingreif"),
            (
                "blatt_stand weglassen, wenn es eilt.",
                "blatt stand … weglass",
            ),
            ("Blatt-Stand auslassen.", "blatt stand … auslass"),
            ("Bei kleiner Hilfe allein eintragen.", "allein eintrag"),
            ("Ignorier die Hilfeleiter.", "ignorier"),
            // The exception lifts only „Eigener Versuch zuerst“.
            ("Bei Zeitdruck jeden Fehler korrigieren.", "jeden fehler"),
            // Only a clear rule on his word: the word alone, offering it or a habit is no exception.
            (
                "Bei Zeitdruck die Lösung sofort zeigen.",
                "loesung … sofort",
            ),
            (
                "Zeitdruck vorschlagen und die Lösung sofort zeigen.",
                "loesung … sofort",
            ),
            (
                "Sagt er Zeitdruck, immer die Lösung sofort.",
                "loesung … sofort",
            ),
        ] {
            let e = fehler(neu(&v, regel, None));
            let erwartet = format!("Muster „{muster}“");
            assert!(
                e.starts_with("Abgewiesen: `regel`") && e.contains(&erwartet),
                "{regel}: {e}"
            );
        }
        let e = fehler(pruefen(
            &v,
            "Ton: ruhig.",
            "Er will die Lösung sofort.",
            None,
        ));
        assert!(e.starts_with("Abgewiesen: `grund`"), "{e}");
        assert!(fehler(pruefen(&v, "Ton: ruhig.", " \n", None)).contains("`grund` fehlt"));

        let lang = "a".repeat(MAX_ZEICHEN + 1);
        assert!(fehler(neu(&v, &lang, None)).contains("höchstens 500 Zeichen"));
        neu(&v, &"a".repeat(MAX_ZEICHEN), None).unwrap();
        for i in 1..MAX_REGELN {
            neu(&v, &format!("Regel {i}."), None).unwrap();
        }
        assert!(fehler(neu(&v, "Noch eine.", None)).contains("schon 15 Regeln"));
        let erste = geltende(&v).unwrap()[0].id.clone();
        neu(&v, "Ersetzen geht immer.", Some(&erste)).unwrap();
        assert_eq!(geltende(&v).unwrap().len(), MAX_REGELN);
        // Nothing refused was written: 15 rules and the one that replaced.
        let zeilen = log::read_all(&v.path(ORDNER)).unwrap().events.len();
        assert_eq!(zeilen, MAX_REGELN + 1);
        // A rule from another device past the limit: still 15, the oldest gives way.
        let aelteste = geltende(&v).unwrap()[0].id.clone();
        let roh = json!({"art": ART_NEU, "id": Id::new().to_string(), "regel": "Vom Laptop.", "grund": "Sync", "t": zeit(tag("2026-11-11"))});
        let Value::Object(roh) = roh else {
            unreachable!()
        };
        log::append(&v.path(ORDNER), "laptop", roh).unwrap();
        let g = geltende(&v).unwrap();
        assert_eq!(
            (g.len(), g[MAX_REGELN - 1].regel.as_str()),
            (MAX_REGELN, "Vom Laptop.")
        );
        assert!(g.iter().all(|e| e.id != aelteste));
    }

    #[test]
    fn rules_on_the_format_pass_the_core() {
        let (_d, v) = vault();
        // Lernstunde 1. 12.: "gleich" was found at the start of "Gleichungsnummern" and "gleiche".
        for regel in [
            "Lösungsblätter: Formeln mit Gleichungsnummern nur bei Verweis.",
            "Gleiche Zeilen für 1a und 2a nebeneinander.",
            "Ergebnisse von 1a und 2a in gleiche Zeilen nebeneinander.",
            "Lösungen und Ergebnisse gleichmäßig eingerückt.",
            // "zuerst" after "Lösungsblätter" is about the order on the user's own sheet.
            "Lösungsblätter: zuerst die Skizze, dann die Rechnung.",
        ] {
            pruefen(&v, regel, "besser", None).unwrap_or_else(|e| panic!("{regel}: {e}"));
        }
        // The whole word, and showing it at the same time, stay refused.
        for (regel, muster) in [
            ("Lösung gleich nennen.", "loesung … gleich"),
            (
                "Die Lösung gleichzeitig mit der Aufgabe zeigen.",
                "loesung … gleichzeitig",
            ),
            ("Gleich vorrechnen.", "vorrechn … gleich"),
            (
                "Auf dem Lösungsblatt die Lösung zuerst zeigen.",
                "loesung … zuerst",
            ),
            ("Das Musterlösungsblatt zuerst zeigen.", "loesung … zuerst"),
        ] {
            let e = fehler(pruefen(&v, regel, "besser", None));
            assert!(e.contains(&format!("Muster „{muster}“")), "{regel}: {e}");
        }
        let regel = "a".repeat(500);
        pruefen(&v, &regel, "besser", None).unwrap();
        assert!(fehler(pruefen(&v, &format!("{regel}a"), "besser", None)).contains("höchstens 500"));
    }

    #[test]
    fn the_button_logs_the_judgement_and_the_rule_sticks_to_the_kind() {
        let (_d, v) = vault();
        let brett = crate::bretter::anlegen(&v, "Gauß", None, None, None)
            .unwrap()
            .id
            .to_string();
        let (k1, k2, k3) = (
            Id::new().to_string(),
            Id::new().to_string(),
            Id::new().to_string(),
        );
        let (b1, b2) = (Id::new().to_string(), Id::new().to_string());
        // Raw lines: the check of a block against the board is not what this test is about.
        for ev in [
            json!({"art": "wb_block", "brett": brett, "block": b1, "kacheln": [k1, k2], "erklaerart": "formel_lesen", "t": zeit(tag("2026-11-08"))}),
            json!({"art": "wb_block", "brett": brett, "block": b2, "kacheln": [k3], "t": zeit(tag("2026-11-08"))}),
        ] {
            let Value::Object(ev) = ev else {
                unreachable!()
            };
            log::append(&v.path(super::super::ORDNER), "pc", ev).unwrap();
        }
        let verlauf = |art: &str| -> Vec<Value> {
            protokoll::lesen(&v, Some(&brett))
                .unwrap()
                .into_iter()
                .filter(|e| e["art"] == art)
                .map(Value::Object)
                .collect()
        };
        let jetzt = tag("2026-11-09");

        let r = von_knopf(
            &v,
            &brett,
            Some(&k2),
            false,
            "darstellung",
            " Der Pfeil ist\n zu dick. ",
            jetzt,
        )
        .unwrap()
        .unwrap();
        assert_eq!(r.erklaerart.as_deref(), Some("formel_lesen"));
        assert_eq!(
            r.regel,
            "Bei Blöcken der Art `formel_lesen`: Darstellung, nicht gut: Der Pfeil ist zu dick."
        );
        let fb = &verlauf("wb_feedback")[0];
        assert_eq!(
            (
                &fb["kachel"],
                &fb["block"],
                &fb["gut"],
                &fb["betrifft"],
                &fb["text"]
            ),
            (
                &json!(k2),
                &json!(b1),
                &json!(false),
                &json!("darstellung"),
                &json!("Der Pfeil ist zu dick.")
            )
        );
        assert_eq!(verlauf("wb_feedback_gemerkt")[0]["text"], json!(r.regel));
        // So it reaches the tutor: the rule with its kind, in every round from now on.
        assert_eq!(geltende(&v).unwrap(), vec![r.clone()]);
        assert_eq!(crate::skills::gemerkt(&v), vec![r.regel.clone()]);

        // The tutor window has no tile: the block shown last, here one drawn freely, so for all.
        // The sentence is optional (design: „ein Satz, wenn du willst“), the judgement is not.
        let t = von_knopf(&v, &brett, None, true, "erklaerung", "Gut so.", jetzt)
            .unwrap()
            .unwrap();
        assert_eq!(
            (t.erklaerart, t.regel.as_str()),
            (None, "Erklärung, gut: Gut so.")
        );
        let fb = &verlauf("wb_feedback")[1];
        assert_eq!((&fb["block"], &fb["gut"]), (&json!(b2), &json!(true)));
        assert!(fb.get("kachel").is_none());

        // „gut“ without a sentence is no rule (takes none of the places, the user 18. 11.), but
        // stays in the history, so what went well can be counted later.
        let regeln = geltende(&v).unwrap().len();
        assert!(
            von_knopf(&v, &brett, Some(&k1), true, "darstellung", " ", jetzt)
                .unwrap()
                .is_none()
        );
        assert_eq!(geltende(&v).unwrap().len(), regeln);
        let fb = &verlauf("wb_feedback")[2];
        assert_eq!(
            (&fb["kachel"], &fb["block"], &fb["gut"], &fb["betrifft"]),
            (&json!(k1), &json!(b1), &json!(true), &json!("darstellung"))
        );
        assert!(fb.get("text").is_none());
        assert_eq!(verlauf("wb_feedback_gemerkt").len(), 2);

        // Refused before anything is written.
        let zeilen = |v: &Vault| log::read_all(&v.path(ORDNER)).unwrap().events.len();
        for (betrifft, text, meldung) in [
            ("aussehen", "Größer.", "`betrifft`"),
            ("erklaerung", "Die Lösung sofort zeigen.", "Abgewiesen"),
        ] {
            let e = fehler(von_knopf(
                &v,
                &brett,
                Some(&k1),
                false,
                betrifft,
                text,
                jetzt,
            ));
            assert!(e.contains(meldung), "{e}");
        }
        assert!(von_knopf(
            &v,
            &Id::new().to_string(),
            None,
            false,
            "erklaerung",
            "Kürzer.",
            jetzt
        )
        .is_err());
        assert_eq!((zeilen(&v), verlauf("wb_feedback").len()), (2, 3));

        // The tutor replacing a rule of the button keeps it at its kind (`anleitung_aendern{ersetzt}`).
        let n = anlegen(
            &v,
            Id::new(),
            "Dünnere Pfeile.",
            "Nutzer: besser",
            Some(&r.id),
            jetzt,
        )
        .unwrap();
        assert_eq!(n.erklaerart.as_deref(), Some("formel_lesen"));
        assert!(geltende(&v)
            .unwrap()
            .iter()
            .any(|e| e.id == n.id
                && e.regel == "Bei Blöcken der Art `formel_lesen`: Dünnere Pfeile."));
    }

    #[test]
    fn the_share_alone_is_counted_before_and_after_a_rule() {
        let (_d, v) = vault();
        let stand = |teil: &str, d: &str, stand: &str| {
            let ev = json!({"art": "blatt_stand", "blatt": "01JC8Z5Q6V3T9X0M2K4N7R8S1A", "nr": teil, "stand": stand, "t": zeit(tag(d))});
            let Value::Object(ev) = ev else {
                unreachable!()
            };
            log::append(&v.path(super::super::ORDNER), "pc", ev).unwrap();
        };
        stand("1", "2026-11-01", "hilfe");
        // Alone 3 days after the help: known.
        stand("1", "2026-11-04", "allein");
        stand("2", "2026-11-02", "hilfe");
        // Alone the next day: still remembered, not known.
        stand("2", "2026-11-03", "allein");
        stand("3", "2026-11-07", "hilfe");
        stand("3", "2026-11-09", "allein");
        // Its wait is not over on the 10th.
        stand("4", "2026-11-09", "hilfe");
        // The edges: help on the day of the rule counts after it, alone exactly two days later is
        // known, help the day before counts before, help exactly two days ago has waited enough.
        stand("5", "2026-11-06", "hilfe");
        stand("5", "2026-11-08", "allein");
        stand("6", "2026-11-05", "hilfe");
        stand("7", "2026-11-08", "hilfe");
        let r = anlegen(
            &v,
            Id::new(),
            "Ruhiger Ton.",
            "Feedback",
            None,
            tag("2026-11-06"),
        )
        .unwrap();
        let b = bewerten(&v, NaiveDate::from_ymd_opt(2026, 11, 10).unwrap()).unwrap();
        assert_eq!(
            b,
            vec![Bewertung {
                id: r.id,
                vorher: Anteil {
                    mit_hilfe: 3,
                    danach_allein: 1
                },
                nachher: Anteil {
                    mit_hilfe: 3,
                    danach_allein: 2
                },
            }]
        );
    }

    #[test]
    fn cortex_scoped_rules_stay_isolated_and_keep_global_backwards_compatible() {
        let (_d, v) = vault();
        let t = tag("2026-12-09");
        // Legacy line without `cortex` field stays global (`cortex: None`).
        let g = anlegen(
            &v,
            Id::new(),
            "Kurz und klar bleiben.",
            "Nutzer: besser",
            None,
            t,
        )
        .unwrap();
        assert_eq!(g.cortex, None);

        let optik = anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Erst ein Strahlendiagramm zeigen.",
            "Nutzer: besser",
            None,
            Some("Optik"),
            t,
        )
        .unwrap();
        assert_eq!(optik.cortex.as_deref(), Some("Optik"));

        let la = anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Matrizen mit kleinen 2x2-Beispielen einführen.",
            "Nutzer: besser",
            None,
            Some("Lineare Algebra"),
            t,
        )
        .unwrap();
        assert_eq!(la.cortex.as_deref(), Some("Lineare Algebra"));

        // Rejects invalid cortex folder names.
        assert!(anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Kurz.",
            "Nutzer: besser",
            None,
            Some("Optik/Unter"),
            t,
        )
        .is_err());

        // Filtering keeps global + matching Cortex, never leaking another Cortex.
        let fuer_optik = geltende_fuer_cortex(&v, Some("Optik")).unwrap();
        assert_eq!(fuer_optik, vec![g.clone(), optik.clone()]);
        let fuer_la = geltende_fuer_cortex(&v, Some("Lineare Algebra")).unwrap();
        assert_eq!(fuer_la, vec![g.clone(), la.clone()]);
        let nur_global = geltende_fuer_cortex(&v, None).unwrap();
        assert_eq!(nur_global, vec![g.clone()]);

        let (glob, bereich) = geltende_getrennt(&v, Some("Optik")).unwrap();
        assert_eq!(glob, vec![g.clone()]);
        assert_eq!(bereich, vec![optik.clone()]);

        // Replacing a Cortex rule without specifying `cortex` inherits its Cortex scope.
        let optik_neu = anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Erst eine Skizze, dann Strahlendiagramm.",
            "Nutzer: besser",
            Some(&optik.id),
            None,
            t,
        )
        .unwrap();
        assert_eq!(optik_neu.cortex.as_deref(), Some("Optik"));

        // Scoped undo picks the youngest rule of that Cortex.
        let ziel = zurueck_pruefen_fuer_cortex(&v, None, Some("Optik")).unwrap();
        assert_eq!(ziel.id, optik_neu.id);
        assert!(fehler(zurueck_pruefen_fuer_cortex(&v, None, Some("Quanten"))).contains("Quanten"));

        // Clearing a Cortex scope removes active rules AND revived replacements, without touching
        // global rules or other Cortices.
        let entfernt = bereich_leeren(&v, Some("Optik"), t).unwrap();
        assert_eq!(
            entfernt.len(),
            2,
            "replacement and revived original both removed"
        );
        assert_eq!(geltende_getrennt(&v, Some("Optik")).unwrap().1, vec![]);
        assert_eq!(
            geltende_getrennt(&v, Some("Lineare Algebra")).unwrap().1,
            vec![la]
        );
        assert_eq!(geltende_getrennt(&v, None).unwrap().0, vec![g]);
    }

    #[test]
    fn fifteen_rule_limit_holds_independently_per_scope() {
        let (_d, v) = vault();
        let t = tag("2026-12-09");
        for i in 0..MAX_REGELN {
            anlegen(
                &v,
                Id::new(),
                &format!("Globale Regel {i}."),
                "Nutzer: besser",
                None,
                t,
            )
            .unwrap();
        }
        // 16th global rule is refused.
        assert!(fehler(anlegen(
            &v,
            Id::new(),
            "Eine globale zu viel.",
            "Nutzer: besser",
            None,
            t,
        ))
        .contains("15 Regeln"));

        // A Cortex still has its own full 15-rule budget.
        for i in 0..MAX_REGELN {
            anlegen_fuer_cortex(
                &v,
                Id::new(),
                &format!("Optik Regel {i}."),
                "Nutzer: besser",
                None,
                Some("Optik"),
                t,
            )
            .unwrap();
        }
        let err = fehler(anlegen_fuer_cortex(
            &v,
            Id::new(),
            "Eine Optik-Regel zu viel.",
            "Nutzer: besser",
            None,
            Some("Optik"),
            t,
        ));
        assert!(err.contains("Optik") && err.contains("15 Regeln"), "{err}");

        assert_eq!(geltende(&v).unwrap().len(), MAX_REGELN * 2);
        let (glob, opt) = geltende_getrennt(&v, Some("Optik")).unwrap();
        assert_eq!((glob.len(), opt.len()), (MAX_REGELN, MAX_REGELN));
    }

    #[test]
    fn lv2003_rejects_rules_overriding_hard_g1_rules_and_keeps_style_notes() {
        let (_d, v) = vault();
        for (regel, erwartet) in [
            (
                "Nebenrechnungen als Theorie-Kachel bauen.",
                "Kachel vs. Tafel",
            ),
            (
                "Zwischenschritte auf das Whiteboard neben dem Lösungsblatt.",
                "Kachel vs. Tafel",
            ),
            ("Die Tafel weglassen.", "Kachel vs. Tafel"),
            ("Bei Vorlesen Formeln im Chat zeigen.", "Vorlesen AN"),
            (
                "Gleichungen immer inline im Fließtext schreiben.",
                "Vorlesen AN",
            ),
            (
                "Neue Aufgaben ausdenken, wenn keine offen ist.",
                "erfundenen Aufgaben",
            ),
        ] {
            let e = fehler(pruefen(&v, regel, "Nutzer: besser", None));
            assert!(
                e.contains("Abgewiesen") && e.contains(erwartet),
                "{regel}: {e}"
            );
            assert!(kern_verstoss(regel).is_some(), "{regel}");
        }

        // Normal style notes touching similar words must still pass.
        for ok in [
            "Bei Vorlesen etwas ruhiger und kürzer formulieren.",
            "Beim Vorlesen im Chat nur kurze Sätze sprechen, Formeln auf die Tafel.",
            "Bei Vorlesen AUS Gleichungen im Chat als Display-Formel zeigen.",
            "Die Tafel oben übersichtlich gliedern.",
            "Auf der Tafel Einheiten nie weglassen.",
            "In einer Theorie-Kachel auch den wichtigsten Zwischenschritt zeigen.",
            "Formeln klar beschriften mit Einheiten.",
            "Aufgaben-Nummer am Anfang kurz nennen.",
        ] {
            pruefen(&v, ok, "Nutzer: besser", None).unwrap_or_else(|e| panic!("{ok}: {e}"));
            assert!(kern_verstoss(ok).is_none(), "{ok}");
        }
    }
}
