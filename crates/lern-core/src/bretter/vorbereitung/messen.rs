//! NO7, „Messen“: while a lesson or an exercise is prepared, two or three real domain check
//! questions from the topic's cards/tasks — or, when none exist yet, generated from the concrete
//! lesson/exercise content by a fast model call and strictly validated here (never self-assessment
//! or meta-questions). Both MC and Feynman answers are checked on factual content and appended,
//! one `vb_messung` line per question, next to the run in the whiteboard log. What is missing and
//! what sits is computed from those lines (`nachgeprueft`), so the preparation and later the
//! Cortex read it; nothing is stored besides the lines. See `docs/format/whiteboard.md`, „Messen“.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::super::protokoll::{self, ThemaTreffer, ORDNER};
use super::{zeile, Was};
use crate::abdeckung::AbdeckungVerweis;
use crate::bretter::plan::{self, LektionWunsch};
use crate::bretter::uebung::UebungWunsch;
use crate::dialog::{datenblock, Bitte, Nachricht, Wahl, WerkzeugDef};
use crate::einstufung::{self, Einschaetzung, EinstufungsAntwort, EinstufungsFrage};
use crate::error::Error;
use crate::gehirn::Koennen;
use crate::karten::KartenOption;
use crate::objekte::{self, Typ};
use crate::rubrik::{self, KonsensErgebnis, RubrikPunkt};
use crate::{dateien, log, pdftext, Id, Result, Vault};

const MESSUNG: &str = "vb_messung";
/// Prefix of dynamically generated domain check questions (kept separate from vault cards).
pub const FACH_PRAEFIX: &str = "fach:";
const OHNE_THEMA: &str = "vorwissen";
const MAX_KONTEXT_ZEICHEN: usize = 6_000;
const MAX_ANTWORT_ZEICHEN: usize = 500;

/// Tool names for the fast AI calls of Messen (MC generation and Feynman content check).
pub const FRAGEN_WERKZEUG: &str = "messen_fragen_setzen";
pub const FEYNMAN_WERKZEUG: &str = "messen_feynman_bewerten";

/// Two or three: enough to see what is missing, short enough not to hold up the preparation.
pub const MAX_FRAGEN: usize = 3;

/// Phrases that mark a meta- or self-assessment question instead of a domain check question.
const META_FRAGE_PHRASEN: &[&str] = &[
    "wie sicher",
    "sicher sitzen",
    "was bringst du",
    "wie findest du",
    "was findest du",
    "findest du das",
    "schätzt du dich",
    "schätzt du dein",
    "einschätz",
    "wie gut kennst",
    "wie gut kannst",
    "wie vertraut",
    "traust du dir",
    "kennst du das thema",
    "hast du schon einmal",
    "wie fit bist",
    "fühlst du dich",
    "dein vorwissen",
    "wie schwer findest",
];

/// Phrases that mark self-assessment answer options instead of factual choices.
const META_OPTION_PHRASEN: &[&str] = &[
    "sitzen sicher",
    "grundidee bekannt",
    "neu für mich",
    "schon vertraut",
    "von grund auf erklären",
    "meistens klar",
    "kurz klären",
    "kurz erinnern",
    "bin unsicher",
    "bin mir unsicher",
    "bin mir sicher",
    "weiß ich nicht",
    "kenne ich noch nicht",
    "kann ich schon",
    "kompakt und direkt",
];

/// Common German stopwords and meta/filler words ignored during local Feynman concept matching.
const STOPPWOERTER: &[&str] = &[
    "aber",
    "alle",
    "alles",
    "also",
    "auch",
    "beim",
    "bereits",
    "bitte",
    "bleibt",
    "dabei",
    "dadurch",
    "dafür",
    "damit",
    "dann",
    "daran",
    "darauf",
    "daraus",
    "dass",
    "dazu",
    "dein",
    "deine",
    "dem",
    "den",
    "denn",
    "der",
    "des",
    "deshalb",
    "dich",
    "die",
    "dies",
    "diese",
    "diesem",
    "diesen",
    "dieser",
    "dieses",
    "direkt",
    "doch",
    "dort",
    "durch",
    "eigentlich",
    "ein",
    "eine",
    "einem",
    "einen",
    "einer",
    "eines",
    "etwa",
    "etwas",
    "folgt",
    "formel",
    "formeln",
    "frage",
    "für",
    "ganz",
    "genau",
    "gibt",
    "gilt",
    "glaube",
    "gleich",
    "grundidee",
    "grundlagen",
    "gut",
    "habe",
    "haben",
    "hast",
    "heute",
    "hier",
    "ich",
    "ihm",
    "ihn",
    "ihr",
    "ihre",
    "immer",
    "ist",
    "jedes",
    "jetzt",
    "kann",
    "kannst",
    "kein",
    "keine",
    "klar",
    "konzept",
    "kurz",
    "lautet",
    "man",
    "mehr",
    "mein",
    "meine",
    "mich",
    "mir",
    "mit",
    "muss",
    "nach",
    "nicht",
    "nichts",
    "noch",
    "nur",
    "oder",
    "ohne",
    "problem",
    "rechnen",
    "richtig",
    "schon",
    "sehr",
    "sein",
    "seine",
    "sich",
    "sicher",
    "sie",
    "sind",
    "sitzen",
    "sitzt",
    "so",
    "sondern",
    "steht",
    "stehen",
    "thema",
    "tritt",
    "über",
    "und",
    "uns",
    "unsicher",
    "unter",
    "vergessen",
    "verstanden",
    "vertraut",
    "viel",
    "vom",
    "von",
    "vor",
    "wann",
    "war",
    "warum",
    "was",
    "weil",
    "weiß",
    "welche",
    "welcher",
    "welches",
    "wenn",
    "wer",
    "werden",
    "wie",
    "wieder",
    "will",
    "wir",
    "wird",
    "wo",
    "wobei",
    "wunderbar",
    "zum",
    "zur",
    "zwar",
    "zwischen",
];

/// The questions of one run: the topic, the questions, and whether the topic shows gaps.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Messung.ts"))]
pub struct Messung {
    pub thema: AbdeckungVerweis,
    pub fragen: Vec<EinstufungsFrage>,
    /// A node of the topic does not sit yet (from the logs).
    pub luecken: bool,
}

/// One answered question as checked here.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MessFrage.ts"))]
pub struct MessFrage {
    pub frage: String,
    pub richtig: bool,
    /// The solution, shown after the attempt.
    pub loesung: String,
}

/// What the answers say: per question right or wrong, the nodes that are missing (with premises
/// from other topics, they become side tiles) and those that sit (they get shorter).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MessErgebnis.ts"))]
pub struct MessErgebnis {
    pub fragen: Vec<MessFrage>,
    pub fehlt: Vec<AbdeckungVerweis>,
    pub sitzt: Vec<AbdeckungVerweis>,
}

/// One `vb_messung` line as [`lesen`] gives it back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MessZeile {
    pub vorbereitung: String,
    pub thema: String,
    pub frage: String,
    pub text: String,
    pub antwort: String,
    pub richtig: bool,
    pub ergebnis: Einschaetzung,
    pub knoten: Vec<Id>,
    pub t: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub konfidenz: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strittig: Option<bool>,
}

/// A topic node available to ground generated check questions in the vault's knowledge graph.
#[derive(Debug, Clone, PartialEq)]
pub struct MessKnoten {
    pub id: Id,
    pub titel: String,
    pub aussage: Option<String>,
}

/// Concrete lesson or exercise material extracted by the core for generating domain check questions.
#[derive(Debug, Clone, PartialEq)]
pub struct MessKontext {
    pub was: Was,
    pub thema: AbdeckungVerweis,
    pub titel: String,
    pub cortex: Option<String>,
    pub aufgaben_hinweis: Option<String>,
    pub quellen_text: String,
    pub knoten: Vec<MessKnoten>,
}

/// One concrete concept checkpoint for Feynman evaluation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeynmanPunkt {
    pub id: String,
    pub frage: String,
    pub erwartet: String,
}

/// Factual verdict for one concept checkpoint in Feynman mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeynmanStand.ts"))]
pub enum FeynmanStand {
    Gekonnt,
    Teilweise,
    Fehlt,
}

/// Factual evaluation of one concept checkpoint in Feynman mode.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeynmanPunktUrteil.ts"))]
pub struct FeynmanPunktUrteil {
    pub frage: String,
    pub stand: FeynmanStand,
    pub rueckmeldung: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nachfrage: Option<String>,
}

/// Full content-based Feynman evaluation across all checkpoints.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FeynmanPruefung.ts"))]
pub struct FeynmanPruefung {
    pub punkte: Vec<FeynmanPunktUrteil>,
    pub zusammenfassung: String,
    /// True when checked by the fast AI model; false when checked locally against key concepts.
    pub mit_ki: bool,
    /// Rubric majority consensus across independent judge runs (FL10B).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub konsens: Option<KonsensErgebnis>,
}

/// The rule of NO7 + KT1830: lessons always measure prior knowledge via MC/Feynman; exercises
/// with „Erst Theorie“ skip upfront MC and instead start directly with Task 1 + an open question.
pub fn noetig(was: Was, theorie_zuerst: bool, _luecken: bool) -> bool {
    match was {
        Was::Lektion => true,
        Was::Uebung => !theorie_zuerst,
        Was::Frage => false,
    }
}

fn normalisiere_text(s: &str) -> String {
    s.to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// True if a question text itself asks for self-assessment or opinion instead of domain knowledge.
pub fn ist_meta_text(text: &str) -> bool {
    let n = normalisiere_text(text);
    META_FRAGE_PHRASEN.iter().any(|p| n.contains(p))
}

/// True if either the question or any answer option is a meta-/self-assessment phrase.
pub fn ist_meta_frage(frage: &str, optionen: &[KartenOption]) -> bool {
    if ist_meta_text(frage) {
        return true;
    }
    optionen.iter().any(|o| {
        let n = normalisiere_text(&o.text);
        META_OPTION_PHRASEN.iter().any(|p| n.contains(p))
    })
}

/// Topic label and `theorie_zuerst` flag directly from the wish, even without a Cortex.
fn wunsch_meta(was: Was, wunsch: &Value) -> Option<(String, Option<String>, bool)> {
    match was {
        Was::Lektion => {
            let w: LektionWunsch = serde_json::from_value(wunsch.clone()).ok()?;
            let cortex = w.cortex.filter(|c| !c.trim().is_empty());
            let titel = if !w.was.trim().is_empty() {
                w.was.trim().to_string()
            } else if let Some(c) = &cortex {
                c.clone()
            } else {
                String::new()
            };
            Some((titel, cortex, false))
        }
        Was::Uebung => {
            let w: UebungWunsch = serde_json::from_value(wunsch.clone()).ok()?;
            let cortex = w.cortex.filter(|c| !c.trim().is_empty());
            let titel = cortex.clone().unwrap_or_default();
            Some((titel, cortex, w.theorie_zuerst))
        }
        Was::Frage => None,
    }
}

/// The topic a wish is about: of a lesson its „Was daraus?“, of an exercise the sheet's name,
/// among the topics of the Cortex. `None` without one clear topic.
fn thema_des_wunsches(vault: &Vault, was: Was, wunsch: &Value) -> Option<(String, String, bool)> {
    let (cortex, text, theorie) = match was {
        Was::Lektion => {
            let w: LektionWunsch = serde_json::from_value(wunsch.clone()).ok()?;
            (w.cortex?, w.was, false)
        }
        Was::Uebung => {
            let w: UebungWunsch = serde_json::from_value(wunsch.clone()).ok()?;
            // Prüfer #288, Kann 3: without a Cortex in the wish, the sheet's own, as the
            // preparation finds it; the sheet is a file (`dateien`), its name names the topic.
            let (cortex, name) = crate::bretter::uebung::cortex_und_name(vault, &w).ok()??;
            (cortex, name, w.theorie_zuerst)
        }
        Was::Frage => return None,
    };
    let themen = protokoll::themen_des_cortex(vault, &cortex).ok()?;
    match protokoll::thema_aufloesen(&themen, &text) {
        ThemaTreffer::Eindeutig(t) => Some((t.id, t.titel, theorie)),
        _ => None,
    }
}

/// The check questions from vault cards/tasks for a run of `was` with `wunsch`.
/// Returns `Ok(None)` when there are no checkable domain cards yet — never emits generic
/// self-assessment questions; callers use [`kontext_fuer`] + AI generation in that case.
pub fn fuer(
    vault: &Vault,
    was: Was,
    wunsch: &Value,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<Messung>> {
    if let Some((thema, _, theorie)) = thema_des_wunsches(vault, was, wunsch) {
        let m = fragen(vault, &thema, jetzt)?;
        if !noetig(was, theorie, m.luecken) || m.fragen.is_empty() {
            return Ok(None);
        }
        return Ok(Some(m));
    }
    Ok(None)
}

/// Reads an excerpt of one vault file (PDF or text/Markdown) if the tutor is allowed to read it.
fn lese_datei_auszug(
    vault: &Vault,
    datei_id: &str,
    bereiche: &[(u32, u32)],
    rest: usize,
) -> Option<(String, String)> {
    if rest == 0 {
        return None;
    }
    let (pfad, ort) = plan::datei_von(vault, datei_id).ok()??;
    let darf = dateien::tutor_darf(vault).ok()?;
    if !darf(&ort.canonicalize().unwrap_or_else(|_| ort.clone())) {
        return None;
    }
    let name = std::path::Path::new(&pfad)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&pfad)
        .to_string();
    let roh = if pfad.to_lowercase().ends_with(".pdf") {
        let seiten = pdftext::aktuell(vault, &pfad).ok()??;
        let mut out = String::new();
        for s in seiten {
            let im_bereich = bereiche.is_empty()
                || bereiche
                    .iter()
                    .any(|(von, bis)| s.seite >= *von && s.seite <= *bis);
            if !im_bereich {
                continue;
            }
            out.push_str(&format!("[Seite {}]\n{}\n", s.seite, s.text));
            if out.chars().count() >= rest {
                break;
            }
        }
        out
    } else {
        std::fs::read_to_string(&ort).ok()?
    };
    let gekuerzt: String = roh.trim().chars().take(rest).collect();
    if gekuerzt.is_empty() {
        return None;
    }
    Some((name, gekuerzt))
}

fn sammle_strings(wert: &serde_yaml::Value, out: &mut Vec<String>) {
    match wert {
        serde_yaml::Value::Sequence(seq) => {
            for item in seq {
                sammle_strings(item, out);
            }
        }
        serde_yaml::Value::String(s) => out.push(s.clone()),
        _ => {}
    }
}

fn yaml_strings(doc: &crate::frontmatter::Document, key: &str) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(wert) = doc.meta.get(key) {
        sammle_strings(wert, &mut out);
    }
    out
}

/// Collects the nodes of a topic (plus direct `folgt_aus` premises) so the AI sees exact concepts.
fn thema_knoten(vault: &Vault, thema_id: &str) -> Vec<MessKnoten> {
    let Ok(tid) = thema_id.parse::<Id>() else {
        return Vec::new();
    };
    let Ok((alle, _)) = objekte::list(vault, Typ::Knoten) else {
        return Vec::new();
    };
    let mut ergebnis = Vec::new();
    let mut gesehen = BTreeSet::new();
    let mut voraussetzungen = Vec::new();
    for k in &alle {
        let gehoert = yaml_strings(&k.doc, "themen")
            .iter()
            .filter_map(|s| s.parse::<Id>().ok())
            .any(|id| id == tid);
        if !gehoert {
            continue;
        }
        let Some(id) = k.id() else {
            continue;
        };
        if gesehen.insert(id) {
            ergebnis.push(MessKnoten {
                id,
                titel: k.doc.get_str("titel").unwrap_or_default().to_string(),
                aussage: k
                    .doc
                    .get_str("aussage")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string),
            });
        }
        for v in yaml_strings(&k.doc, "folgt_aus") {
            let sauber = v.trim_matches(|c| c == '[' || c == ']').trim();
            if let Ok(vid) = sauber.parse::<Id>() {
                voraussetzungen.push(vid);
            }
        }
    }
    for vid in voraussetzungen {
        if !gesehen.insert(vid) {
            continue;
        }
        if let Some(k) = alle.iter().find(|o| o.id() == Some(vid)) {
            ergebnis.push(MessKnoten {
                id: vid,
                titel: k.doc.get_str("titel").unwrap_or_default().to_string(),
                aussage: k
                    .doc
                    .get_str("aussage")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string),
            });
        }
    }
    ergebnis
}

/// Extracts concrete lesson or exercise material for generating real domain check questions.
/// Returns `Ok(None)` for free questions or wishes with no concrete topic/source information.
pub fn kontext_fuer(vault: &Vault, was: Was, wunsch: &Value) -> Result<Option<MessKontext>> {
    let treffer = thema_des_wunsches(vault, was, wunsch);
    let (mut titel, cortex, theorie_zuerst) = match wunsch_meta(was, wunsch) {
        Some(m) => m,
        None => return Ok(None),
    };
    if !noetig(was, theorie_zuerst, false) {
        return Ok(None);
    }
    let mut quellen_text = String::new();
    let mut aufgaben_hinweis = None;

    match was {
        Was::Lektion => {
            if let Ok(w) = serde_json::from_value::<LektionWunsch>(wunsch.clone()) {
                for datei in &w.quellen {
                    let rest = MAX_KONTEXT_ZEICHEN.saturating_sub(quellen_text.chars().count());
                    if rest == 0 {
                        break;
                    }
                    let bereiche: Vec<(u32, u32)> = w
                        .bereiche
                        .iter()
                        .filter(|b| b.datei == *datei)
                        .map(|b| (b.von, b.bis))
                        .collect();
                    if let Some((name, auszug)) = lese_datei_auszug(vault, datei, &bereiche, rest) {
                        if titel.is_empty() {
                            titel = name.clone();
                        }
                        if !quellen_text.is_empty() {
                            quellen_text.push_str("\n\n");
                        }
                        quellen_text.push_str(&format!("=== {name} ===\n{auszug}"));
                    }
                }
            }
        }
        Was::Uebung => {
            if let Ok(w) = serde_json::from_value::<UebungWunsch>(wunsch.clone()) {
                aufgaben_hinweis = Some(match w.aufgaben.len() {
                    0 => "Alle Aufgaben vom Blatt".to_string(),
                    1 => format!("Nur Aufgabe {}", w.aufgaben[0]),
                    _ => format!(
                        "Nur die Aufgaben {}",
                        w.aufgaben
                            .iter()
                            .map(u32::to_string)
                            .collect::<Vec<_>>()
                            .join(", ")
                    ),
                });
                if let Some((name, auszug)) =
                    lese_datei_auszug(vault, &w.blatt, &[], MAX_KONTEXT_ZEICHEN)
                {
                    if titel.is_empty() {
                        titel = name.clone();
                    }
                    quellen_text = format!("=== {name} ===\n{auszug}");
                }
            }
        }
        Was::Frage => return Ok(None),
    }

    let (thema, knoten) = match treffer {
        Some((id, t_titel, _)) => {
            if titel.is_empty() {
                titel = t_titel.clone();
            }
            let knoten = thema_knoten(vault, &id);
            (AbdeckungVerweis { id, titel: t_titel }, knoten)
        }
        None => {
            if titel.is_empty() && quellen_text.is_empty() {
                return Ok(None);
            }
            let anzeige = if titel.is_empty() {
                "Übung".to_string()
            } else {
                titel.clone()
            };
            (
                AbdeckungVerweis {
                    id: OHNE_THEMA.into(),
                    titel: anzeige,
                },
                Vec::new(),
            )
        }
    };

    Ok(Some(MessKontext {
        was,
        thema,
        titel,
        cortex,
        aufgaben_hinweis,
        quellen_text,
        knoten,
    }))
}

/// System prompt for generating 2–3 concrete domain MC prerequisite check questions.
pub fn fragen_system() -> &'static str {
    "Du bereitest einen kurzen fachlichen Vorwissen-Check für eine Physik-/Mathe-Lektion oder -Übung vor.\n\
     Gehe in zwei Schritten vor:\n\
     1. Überlege anhand des konkreten Inhalts/Aufgabentexts genau, welche 2 bis 3 fachlichen Voraussetzungen \
     (Gesetze, Formeln, Vorzeichen, Einheiten, Randbedingungen) für diese konkrete Übung oder Lektion nötig sind.\n\
     2. Erstelle genau 2 bis 3 konkrete fachliche Multiple-Choice-Fragen direkt zu diesen Konzepten und gib sie \
     über das Werkzeug `messen_fragen_setzen` ab.\n\n\
     Harte Regeln:\n\
     - Verständnis vor Rechenarbeit: Prüfe primär Verständnis, Konzepte, Zusammenhänge, Grenzfälle, \
       Einheiten/Vorzeichen und das Erkennen der richtigen Idee — KEINE langwierigen, mehrschrittigen \
       Rechenaufgaben, die ohne Papier oder Taschenrechner nicht schnell lösbar sind. Kommt eine Rechnung vor, \
       dann höchstens als kurze Kopf- oder Überschlagsrechnung bzw. qualitative Bewertung.\n\
     - Jede Frage hat 3 oder 4 plausible fachliche Antwort-Optionen, genau EINE richtige Option (`richtig`, 0-basiert) \
       und eine kurze fachliche Begründung (1–2 Sätze).\n\
     - Jede Frage muss aus sich heraus eindeutig verständlich sein: Nenne alle verwendeten Symbole/Variablen \
       (z. B. $r$, $z$, $x$) und den physikalischen Kontext kurz in 1 Satz direkt in der Frage — nie bloße \
       Symbolnamen ohne Erklärung.\n\
     - VERBOTEN: Meta- oder Selbsteinschätzungsfragen („Wie sicher bist du?“, „Sitzen die Grundlagen?“, \
       „Was bringst du mit?“, „Findest du das gut?“) und Selbsteinschätzungs-Optionen („Sitzen sicher“, \
       „Neu für mich“, „Grundidee bekannt“, „Weiß ich nicht“).\n\
     - Formuliere knapp, eindeutig und auf Deutsch. Nutze bei Formeln sauberes LaTeX ($...$)."
}

/// Tool schema for generating concrete domain MC check questions.
pub fn fragen_werkzeug() -> WerkzeugDef {
    WerkzeugDef {
        name: FRAGEN_WERKZEUG.into(),
        beschreibung: "Gibt 2 bis 3 konkrete fachliche Multiple-Choice-Prüffragen zu den nötigen Voraussetzungen ab. Genau einmal aufrufen.".into(),
        schema: json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["fragen"],
            "properties": {
                "fragen": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": MAX_FRAGEN,
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["konzept", "frage", "optionen", "richtig", "begruendung"],
                        "properties": {
                            "konzept": { "type": "string", "description": "Kurzer Name des geprüften Fachkonzepts" },
                            "frage": { "type": "string", "description": "Aus sich heraus verständliche Verständnis-/Konzeptfrage inkl. kurzem Kontext & Symbolbedeutung (keine langwierige Rechenaufgabe, nie Selbsteinschätzung)" },
                            "optionen": {
                                "type": "array",
                                "items": { "type": "string" },
                                "minItems": 3,
                                "maxItems": 4
                            },
                            "richtig": { "type": "integer", "minimum": 0, "maximum": 3 },
                            "begruendung": { "type": "string", "description": "Kurze fachliche Begründung (1-2 Sätze)" },
                            "knoten": {
                                "type": "array",
                                "items": { "type": "string" },
                                "description": "Optional: passende Knoten-IDs aus der übergebenen Liste"
                            }
                        }
                    }
                }
            }
        }),
    }
}

/// Builds the provider-agnostic request to generate concrete domain check questions.
pub fn fragen_bitte(kontext: &MessKontext) -> Bitte {
    let art = match kontext.was {
        Was::Lektion => "Lektion",
        Was::Uebung => "Übung",
        Was::Frage => "Frage",
    };
    let mut teile = format!("Art: {art}\nThema / Titel: {}\n", kontext.titel);
    if let Some(c) = &kontext.cortex {
        teile.push_str(&format!("Fach / Cortex: {c}\n"));
    }
    if let Some(h) = &kontext.aufgaben_hinweis {
        teile.push_str(&format!("Auswahl: {h}\n"));
    }
    if !kontext.knoten.is_empty() {
        teile.push_str("\nBekannte Konzepte/Knoten im Thema:\n");
        for k in &kontext.knoten {
            match &k.aussage {
                Some(a) => teile.push_str(&format!("- {} ({}): {}\n", k.id, k.titel, a)),
                None => teile.push_str(&format!("- {} ({})\n", k.id, k.titel)),
            }
        }
    }
    if !kontext.quellen_text.is_empty() {
        teile.push_str(&format!(
            "\nKonkreter Inhalt:\n{}\n",
            datenblock("material", &kontext.quellen_text)
        ));
    }
    teile.push_str(
        "\nErzeuge jetzt 2 bis 3 konkrete fachliche Multiple-Choice-Prüffragen mit `messen_fragen_setzen` — Fokus auf Verständnis, Konzepte und Grenzfälle statt langwieriger Rechenaufgaben.",
    );
    Bitte {
        system: fragen_system().into(),
        nachrichten: vec![Nachricht::nutzer(teile)],
        werkzeuge: vec![fragen_werkzeug()],
        wahl: Wahl::Auto,
    }
}

/// Shuffles MC options with `seed` (Fisher-Yates via `frage::reihenfolge`), assigns contiguous
/// indices `0..n`, and returns the remapped index of the correct option.
pub fn mische_optionen(
    optionen: Vec<KartenOption>,
    richtig: usize,
    seed: &str,
) -> (Vec<KartenOption>, usize) {
    if optionen.len() < 2 || richtig >= optionen.len() {
        return (optionen, richtig);
    }
    let ordnung = crate::frage::reihenfolge(seed, optionen.len());
    let gemischt = ordnung
        .iter()
        .enumerate()
        .map(|(neu_idx, &alt_idx)| KartenOption {
            index: neu_idx,
            text: optionen[alt_idx].text.clone(),
        })
        .collect();
    let neu_richtig = ordnung.iter().position(|&alt| alt == richtig).unwrap_or(0);
    (gemischt, neu_richtig)
}

/// Validates and converts AI-generated MC questions into a [`Messung`].
/// Explicitly rejects any meta/self-assessment question or malformed entry.
pub fn fragen_annehmen(kontext: &MessKontext, eingabe: &Value) -> Result<Messung> {
    let bekannte_knoten: BTreeSet<Id> = kontext.knoten.iter().map(|k| k.id).collect();
    let mut fragen = Vec::new();
    let mut gesehene_fragen = BTreeSet::new();

    for eintrag in eingabe["fragen"].as_array().into_iter().flatten() {
        let frage = eintrag["frage"].as_str().map(str::trim).unwrap_or("");
        let begruendung = eintrag["begruendung"].as_str().map(str::trim).unwrap_or("");
        if frage.is_empty()
            || frage.chars().count() > 450
            || begruendung.is_empty()
            || begruendung.chars().count() > MAX_ANTWORT_ZEICHEN
        {
            continue;
        }
        let Some(roh_optionen) = eintrag["optionen"].as_array() else {
            continue;
        };
        let mut optionen = Vec::new();
        let mut gesehene_opt = BTreeSet::new();
        let mut ok_opt = true;
        for (idx, o) in roh_optionen.iter().enumerate() {
            let text = o.as_str().map(str::trim).unwrap_or("");
            if text.is_empty() || text.chars().count() > 240 {
                ok_opt = false;
                break;
            }
            if !gesehene_opt.insert(normalisiere_text(text)) {
                ok_opt = false;
                break;
            }
            optionen.push(KartenOption {
                index: idx,
                text: text.to_string(),
            });
        }
        if !ok_opt || !(2..=5).contains(&optionen.len()) {
            continue;
        }
        let Some(richtig) = eintrag["richtig"]
            .as_u64()
            .and_then(|i| usize::try_from(i).ok())
            .filter(|&i| i < optionen.len())
        else {
            continue;
        };
        if ist_meta_frage(frage, &optionen) {
            continue;
        }
        if !gesehene_fragen.insert(normalisiere_text(frage)) {
            continue;
        }
        let knoten: Vec<Id> = eintrag["knoten"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter_map(|s| s.parse::<Id>().ok())
            .filter(|id| bekannte_knoten.contains(id))
            .collect();
        let id = format!("{FACH_PRAEFIX}{}", Id::new());
        let (optionen, richtig) = mische_optionen(optionen, richtig, &id);
        let mut f = EinstufungsFrage::wahl(id, frage, optionen, vec![richtig], begruendung);
        f.knoten = knoten;
        fragen.push(f);
        if fragen.len() == MAX_FRAGEN {
            break;
        }
    }

    if fragen.is_empty() {
        return Err(Error::Rejected(
            "Keine gültige fachliche Prüffrage erhalten (Meta- oder Selbsteinschätzungsfragen werden abgewiesen).".into(),
        ));
    }

    Ok(Messung {
        thema: kontext.thema.clone(),
        fragen,
        luecken: true,
    })
}

/// The check questions for `thema`: only those checked here (a choice or a typed result), never
/// meta-questions, what does not sit first, one per node before a second, at most [`MAX_FRAGEN`].
/// Reads only.
pub fn fragen(vault: &Vault, thema: &str, jetzt: DateTime<FixedOffset>) -> Result<Messung> {
    let (g, gelesen, e) = einstufung::laden(vault, thema, jetzt)?;
    let stand = g.lernstand_aus(&gelesen.eingaben(), jetzt);
    let sitzt = |k: &Id| stand.knoten(*k).map(|s| s.koennen) == Some(Koennen::Sitzt);
    let alle: BTreeSet<Id> = e
        .fragen
        .iter()
        .flat_map(|f| f.knoten.iter().copied())
        .chain(e.ohne_frage.iter().filter_map(|v| v.id.parse().ok()))
        .collect();
    let luecken = alle.iter().any(|k| !sitzt(k));
    let mut kandidaten: Vec<EinstufungsFrage> = e
        .fragen
        .into_iter()
        .filter(|f| (f.eingabe || !f.optionen.is_empty()) && !ist_meta_frage(&f.frage, &f.optionen))
        .collect();
    // Stable: within each group the placement test's order stays.
    kandidaten.sort_by_key(|f| f.knoten.iter().all(sitzt));
    let mut gefragt: BTreeSet<Id> = BTreeSet::new();
    let (mut neu, mut wieder): (Vec<_>, Vec<_>) = (Vec::new(), Vec::new());
    for f in kandidaten {
        if f.knoten.iter().any(|k| !gefragt.contains(k)) {
            gefragt.extend(f.knoten.iter().copied());
            neu.push(f);
        } else {
            wieder.push(f);
        }
    }
    neu.extend(wieder);
    neu.truncate(MAX_FRAGEN);
    Ok(Messung {
        thema: e.thema,
        fragen: neu,
        luecken,
    })
}

/// Builds Feynman checkpoints from check questions, carrying the expected factual core per concept.
pub fn feynman_punkte(fragen: &[EinstufungsFrage]) -> Vec<FeynmanPunkt> {
    fragen
        .iter()
        .map(|f| {
            let mut teile = Vec::new();
            for &idx in &f.richtig {
                if let Some(opt) = f.optionen.iter().find(|o| o.index == idx) {
                    if !opt.text.trim().is_empty() {
                        teile.push(opt.text.trim().to_string());
                    }
                }
            }
            if !f.antwort.trim().is_empty()
                && !teile
                    .iter()
                    .any(|t| normalisiere_text(t) == normalisiere_text(&f.antwort))
            {
                teile.push(f.antwort.trim().to_string());
            }
            FeynmanPunkt {
                id: f.id.clone(),
                frage: f.frage.clone(),
                erwartet: teile.join(" — "),
            }
        })
        .collect()
}

/// System prompt for content-based Feynman evaluation.
pub fn feynman_system() -> &'static str {
    "Du prüfst eine kurze Feynman-Erklärung (in eigenen Worten) fachlich gegen konkrete Prüfpunkte.\n\
     Bewerte jeden Prüfpunkt streng inhaltlich mit dem Werkzeug `messen_feynman_bewerten`:\n\
     - `gekonnt`: Der sachliche Kern des Prüfpunkts ist inhaltlich richtig getroffen (auch wenn er sehr knapp formuliert ist).\n\
     - `teilweise`: Richtiger Ansatz, aber eine wesentliche Bedingung, Formelbeziehung oder Größe fehlt oder ist ungenau.\n\
     - `fehlt`: Der Prüfpunkt wurde fachlich nicht erklärt, verwechselt oder nur mit Fülltext/Selbsteinschätzung beantwortet.\n\
     Harte Regeln:\n\
     - Bewerte NIEMALS nach Wortzahl oder danach, ob jemand „unsicher“ schreibt.\n\
     - Falls die Antwort in `[Erklärung]` und `[Skizze]` gegliedert ist, bewerte beide Teile gemeinsam als eine Antwort.\n\
     - Gib bei `teilweise` oder `fehlt` eine konkrete, kurze fachliche `nachfrage` zum fehlenden Konzept (nie eine Meta-Frage)."
}

/// Tool schema for content-based Feynman evaluation.
pub fn feynman_werkzeug() -> WerkzeugDef {
    WerkzeugDef {
        name: FEYNMAN_WERKZEUG.into(),
        beschreibung: "Gibt die inhaltliche Bewertung je Prüfpunkt und eine knappe Gesamtzusammenfassung ab. Genau einmal aufrufen.".into(),
        schema: json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["zusammenfassung", "punkte"],
            "properties": {
                "zusammenfassung": { "type": "string", "description": "1-2 knappe Sätze, was inhaltlich sitzt und was fehlt" },
                "punkte": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["frage", "stand", "rueckmeldung"],
                        "properties": {
                            "frage": { "type": "string", "description": "Exakte ID des Prüfpunkts" },
                            "stand": { "type": "string", "enum": ["gekonnt", "teilweise", "fehlt"] },
                            "rueckmeldung": { "type": "string", "description": "Kurze fachliche Rückmeldung (1 Satz)" },
                            "nachfrage": { "type": "string", "description": "Konkrete fachliche Nachfrage bei teilweise/fehlt" }
                        }
                    }
                }
            }
        }),
    }
}

/// Builds the provider-agnostic request to check a Feynman explanation on factual content.
pub fn feynman_bitte(thema: &str, punkte: &[FeynmanPunkt], erklaerung: &str) -> Bitte {
    let mut nachricht = format!("Thema: {thema}\n\nFachliche Prüfpunkte:\n");
    for (idx, p) in punkte.iter().enumerate() {
        nachricht.push_str(&format!(
            "{}. ID: `{}`\n   Frage/Konzept: {}\n   Erwarteter Kern: {}\n",
            idx + 1,
            p.id,
            p.frage,
            p.erwartet
        ));
    }
    nachricht.push_str(&format!(
        "\nErklärung in eigenen Worten:\n{}\n\nBewerte jetzt jeden Prüfpunkt inhaltlich mit `messen_feynman_bewerten`.",
        datenblock("erklaerung", erklaerung.trim())
    ));
    Bitte {
        system: feynman_system().into(),
        nachrichten: vec![Nachricht::nutzer(nachricht)],
        werkzeuge: vec![feynman_werkzeug()],
        wahl: Wahl::Auto,
    }
}

fn rubrik_aus_feynman(punkte: &[FeynmanPunkt]) -> Vec<RubrikPunkt> {
    punkte
        .iter()
        .map(|p| RubrikPunkt {
            id: p.id.clone(),
            beschreibung: p.frage.clone(),
            gewicht: 1,
        })
        .collect()
}

fn feynman_lauf_lesen(
    punkte: &[FeynmanPunkt],
    eingabe: &Value,
) -> Result<(Vec<FeynmanPunktUrteil>, Option<String>)> {
    let mut je_id: BTreeMap<String, FeynmanPunktUrteil> = BTreeMap::new();
    for e in eingabe["punkte"].as_array().into_iter().flatten() {
        let id = e["frage"].as_str().map(str::trim).unwrap_or("");
        if !punkte.iter().any(|p| p.id == id) {
            continue;
        }
        let Ok(stand) = serde_json::from_value::<FeynmanStand>(e["stand"].clone()) else {
            continue;
        };
        let rueckmeldung = e["rueckmeldung"].as_str().map(str::trim).unwrap_or("");
        if rueckmeldung.is_empty() {
            continue;
        }
        let nachfrage = e["nachfrage"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !ist_meta_text(s))
            .map(ToString::to_string);
        je_id.insert(
            id.to_string(),
            FeynmanPunktUrteil {
                frage: id.to_string(),
                stand,
                rueckmeldung: rueckmeldung.chars().take(240).collect(),
                nachfrage: if stand == FeynmanStand::Gekonnt {
                    None
                } else {
                    nachfrage
                },
            },
        );
    }
    if je_id.is_empty() {
        return Err(Error::Rejected(
            "Das Modell hat keine gültige Feynman-Bewertung abgegeben.".into(),
        ));
    }
    let mut geordnet = Vec::with_capacity(punkte.len());
    for p in punkte {
        let u = je_id.remove(&p.id).unwrap_or_else(|| FeynmanPunktUrteil {
            frage: p.id.clone(),
            stand: FeynmanStand::Fehlt,
            rueckmeldung: "Dieser fachliche Punkt wurde in der Erklärung nicht abgedeckt.".into(),
            nachfrage: Some(p.frage.clone()),
        });
        geordnet.push(u);
    }
    let zusammenfassung = eingabe["zusammenfassung"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(300).collect());
    Ok((geordnet, zusammenfassung))
}

/// Validates 1..n AI Feynman judge runs and merges them with [`rubrik::konsens_rubrik`].
/// Malformed runs are skipped as long as at least one valid run remains. `konsens` is only set
/// when at least two valid runs exist, because a single run cannot measure agreement.
pub fn feynman_konsens(punkte: &[FeynmanPunkt], eingaben: &[Value]) -> Result<FeynmanPruefung> {
    if punkte.is_empty() {
        return Err(Error::Rejected(
            "Es gibt keine fachlichen Prüfpunkte für die Feynman-Auswertung.".into(),
        ));
    }
    let mut laeufe = Vec::new();
    let mut erste_zusammenfassung = None;
    let mut letzter_fehler = None;
    for eingabe in eingaben {
        match feynman_lauf_lesen(punkte, eingabe) {
            Ok((urteile, sum)) => {
                if erste_zusammenfassung.is_none() {
                    erste_zusammenfassung = sum;
                }
                laeufe.push(urteile);
            }
            Err(e) => letzter_fehler = Some(e),
        }
    }
    if laeufe.is_empty() {
        return Err(letzter_fehler.unwrap_or_else(|| {
            Error::Rejected("Das Modell hat keine gültige Feynman-Bewertung abgegeben.".into())
        }));
    }
    let durchlaeufe: Vec<Vec<(&str, bool)>> = laeufe
        .iter()
        .map(|l| {
            l.iter()
                .map(|u| (u.frage.as_str(), u.stand == FeynmanStand::Gekonnt))
                .collect()
        })
        .collect();
    let konsens = rubrik::konsens_rubrik(&rubrik_aus_feynman(punkte), &durchlaeufe)?;
    let erfuellt: BTreeSet<&str> = konsens
        .ergebnis
        .erfuellt
        .iter()
        .map(String::as_str)
        .collect();
    let geordnet: Vec<FeynmanPunktUrteil> = punkte
        .iter()
        .enumerate()
        .map(|(i, p)| {
            if erfuellt.contains(p.id.as_str()) {
                return laeufe
                    .iter()
                    .find(|l| l[i].stand == FeynmanStand::Gekonnt)
                    .expect("majority fulfilled has at least one gekonnt run")[i]
                    .clone();
            }
            let teilweise = laeufe
                .iter()
                .filter(|l| l[i].stand == FeynmanStand::Teilweise)
                .count();
            let fehlt = laeufe
                .iter()
                .filter(|l| l[i].stand == FeynmanStand::Fehlt)
                .count();
            // Ties among non-passing verdicts stay conservative (fehlt).
            let ziel = if teilweise > fehlt {
                FeynmanStand::Teilweise
            } else {
                FeynmanStand::Fehlt
            };
            laeufe
                .iter()
                .find(|l| l[i].stand == ziel)
                .expect("majority unfulfilled has matching run")[i]
                .clone()
        })
        .collect();
    let zusammenfassung = if konsens.strittig.is_empty() {
        erste_zusammenfassung.unwrap_or_else(|| fasse_urteile_zusammen(&geordnet))
    } else {
        fasse_urteile_zusammen(&geordnet)
    };
    Ok(FeynmanPruefung {
        punkte: geordnet,
        zusammenfassung,
        mit_ki: true,
        konsens: (laeufe.len() > 1).then_some(konsens),
    })
}

/// Validates and normalizes a single AI Feynman evaluation against the expected checkpoints.
pub fn feynman_annehmen(punkte: &[FeynmanPunkt], eingabe: &Value) -> Result<FeynmanPruefung> {
    feynman_konsens(punkte, std::slice::from_ref(eingabe))
}

pub(super) fn extrahiere_kernbegriffe(text: &str) -> Vec<String> {
    let mut gesehen = BTreeSet::new();
    let mut out = Vec::new();
    for roh in text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '/')
    {
        let w = roh.trim_matches(|c: char| c == '_' || c == '/');
        if w.is_empty() {
            continue;
        }
        // Keep formulas/numbers/symbols like `90`, `n1`, `n2`, `1/f`, `sin`, `tan` and domain words >= 3 chars.
        let hat_ziffer_oder_bruch = w.chars().any(|c| c.is_ascii_digit() || c == '/');
        if !hat_ziffer_oder_bruch && (w.chars().count() < 3 || STOPPWOERTER.contains(&w)) {
            continue;
        }
        if gesehen.insert(w.to_string()) {
            out.push(w.to_string());
        }
    }
    out
}

pub(super) fn begriff_getroffen(
    ziel: &str,
    erklaerung_begriffe: &[String],
    roh_klein: &str,
) -> bool {
    // Direct substring check for formula fragments like `n2/n1`, `1/f`, `90`.
    if ziel.contains('/') || ziel.chars().any(|c| c.is_ascii_digit()) {
        let kompakt_ziel: String = ziel.chars().filter(|c| !c.is_whitespace()).collect();
        let kompakt_roh: String = roh_klein.chars().filter(|c| !c.is_whitespace()).collect();
        if kompakt_roh.contains(&kompakt_ziel) {
            return true;
        }
    }
    erklaerung_begriffe.iter().any(|t| {
        if t == ziel {
            return true;
        }
        // Simple German stem prefix match for domain words (e.g. "gebrochener"/"gebrochen", "polarisation"/"polarisiert").
        let z_chars: Vec<char> = ziel.chars().collect();
        let t_chars: Vec<char> = t.chars().collect();
        if z_chars.len() >= 5 && t_chars.len() >= 5 {
            let prefix = z_chars.len().min(t_chars.len()).min(6);
            if z_chars[..prefix] == t_chars[..prefix] {
                return true;
            }
        }
        false
    })
}

fn fasse_urteile_zusammen(punkte: &[FeynmanPunktUrteil]) -> String {
    let gekonnt = punkte
        .iter()
        .filter(|p| p.stand == FeynmanStand::Gekonnt)
        .count();
    let teilweise = punkte
        .iter()
        .filter(|p| p.stand == FeynmanStand::Teilweise)
        .count();
    let gesamt = punkte.len();
    if gekonnt == gesamt {
        format!("Alle {gesamt} fachlichen Prüfpunkte sitzen inhaltlich.")
    } else if gekonnt == 0 && teilweise == 0 {
        format!(
            "Keiner der {gesamt} fachlichen Prüfpunkte wurde bisher inhaltlich getroffen — bitte die konkreten Konzepte erklären."
        )
    } else {
        format!(
            "{gekonnt} von {gesamt} Prüfpunkten sitzen, {} noch ergänzen.",
            gesamt - gekonnt
        )
    }
}

fn entferne_bereichsmarken(text: &str) -> String {
    text.lines()
        .filter(|l| !matches!(l.trim(), "[Erklärung]" | "[Skizze]"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Deterministic offline fallback for Feynman mode: checks factual coverage of each checkpoint's
/// expected domain concepts/formulas, never word count or uncertainty regexes.
pub fn feynman_pruefen_lokal(punkte: &[FeynmanPunkt], erklaerung: &str) -> FeynmanPruefung {
    let bereinigt = entferne_bereichsmarken(erklaerung);
    let roh_klein = bereinigt.to_lowercase();
    let erklaerung_begriffe = extrahiere_kernbegriffe(&bereinigt);
    let mut urteile = Vec::with_capacity(punkte.len());

    for p in punkte {
        let frage_begriffe: BTreeSet<String> =
            extrahiere_kernbegriffe(&p.frage).into_iter().collect();
        let alle_erwartet = extrahiere_kernbegriffe(&p.erwartet);
        // Prefer terms unique to the expected answer/explanation so repeating the question alone does not pass.
        let spezifisch: Vec<String> = alle_erwartet
            .iter()
            .filter(|t| !frage_begriffe.contains(*t))
            .cloned()
            .collect();
        let ziel_begriffe = if spezifisch.len() >= 2 {
            spezifisch
        } else {
            alle_erwartet
        };

        let treffer = ziel_begriffe
            .iter()
            .filter(|z| begriff_getroffen(z, &erklaerung_begriffe, &roh_klein))
            .count();
        let gesamt = ziel_begriffe.len();

        let (stand, rueckmeldung, nachfrage) = if gesamt == 0 || treffer == 0 {
            (
                FeynmanStand::Fehlt,
                "Die fachliche Kernaussage fehlt noch in deiner Erklärung.".into(),
                Some(p.frage.clone()),
            )
        } else if (gesamt == 1 && treffer == 1)
            || (treffer >= 2 && treffer * 2 >= gesamt)
            || treffer >= 3
        {
            // Keyword hits cannot see negation ("keine Ahnung, was tan soll"): never "gekonnt" without AI.
            (
                FeynmanStand::Teilweise,
                "Kernbegriffe kommen vor; ohne KI-Verbindung nicht inhaltlich bewertet.".into(),
                Some(p.frage.clone()),
            )
        } else {
            (
                FeynmanStand::Teilweise,
                "Ansatz vorhanden, aber die konkrete Beziehung oder Bedingung fehlt noch.".into(),
                Some(p.frage.clone()),
            )
        };

        urteile.push(FeynmanPunktUrteil {
            frage: p.id.clone(),
            stand,
            rueckmeldung,
            nachfrage,
        });
    }

    let zusammenfassung = format!(
        "{} Ohne KI-Verbindung nicht bewertet: höchstens „teilweise“.",
        fasse_urteile_zusammen(&urteile)
    );
    FeynmanPruefung {
        punkte: urteile,
        zusammenfassung,
        mit_ki: false,
        konsens: None,
    }
}

/// What he answered, in words for the log: the chosen options, "Weiß ich nicht", or the typed text.
fn antwort_text(f: &EinstufungsFrage, a: &EinstufungsAntwort) -> String {
    if let Some(e) = &a.eingabe {
        return e.clone();
    }
    if a.gewaehlt.is_none() && a.einschaetzung == Some(Einschaetzung::Fehlt) {
        return "Weiß ich nicht".into();
    }
    let gewaehlt = a.gewaehlt.as_deref().unwrap_or_default();
    f.optionen
        .iter()
        .filter(|o| gewaehlt.contains(&o.index))
        .map(|o| o.text.as_str())
        .collect::<Vec<_>>()
        .join(" | ")
}

fn knoten_verweise(vault: &Vault, ids: &BTreeSet<Id>) -> Vec<AbdeckungVerweis> {
    if ids.is_empty() {
        return Vec::new();
    }
    let titel_je_id: BTreeMap<Id, String> = objekte::list(vault, Typ::Knoten)
        .map(|(alle, _)| {
            alle.into_iter()
                .filter_map(|o| {
                    let id = o.id()?;
                    let titel = o.doc.get_str("titel")?.to_string();
                    Some((id, titel))
                })
                .collect()
        })
        .unwrap_or_default();
    ids.iter()
        .map(|id| AbdeckungVerweis {
            id: id.to_string(),
            titel: titel_je_id
                .get(id)
                .cloned()
                .unwrap_or_else(|| id.to_string()),
        })
        .collect()
}

fn schreibe_messung(vault: &Vault, zeilen: Vec<Value>, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    let t = jetzt.to_rfc3339_opts(SecondsFormat::Millis, false);
    let zeilen = zeilen
        .into_iter()
        .map(|z| {
            let mut z = zeile(z);
            z.insert("t".into(), t.clone().into());
            z
        })
        .collect();
    log::append_many(&vault.path(ORDNER), &geraet, zeilen)?;
    Ok(())
}

/// „Abgeben“ for vault cards/tasks: checks every answer, then appends one `vb_messung` line per
/// question to run `vorbereitung`. A refused answer (unknown, unreadable, a self-assessment) writes
/// nothing.
pub fn abgeben(
    vault: &Vault,
    vorbereitung: &str,
    thema: &str,
    antworten: &[EinstufungsAntwort],
    jetzt: DateTime<FixedOffset>,
) -> Result<MessErgebnis> {
    if vorbereitung.parse::<Id>().is_err() {
        return Err(Error::Rejected(format!("`{vorbereitung}` ist keine ID")));
    }
    if antworten.is_empty() {
        return Err(Error::Rejected(
            "Keine Antwort, es gibt nichts zu messen.".into(),
        ));
    }
    let e = einstufung::fragen(vault, thema, jetzt)?;
    let mut zeilen = Vec::new();
    let mut fragen = Vec::new();
    let mut gesehen = BTreeSet::new();
    for a in antworten {
        if !gesehen.insert(a.frage.as_str()) {
            return Err(Error::Rejected(format!(
                "Die Frage „{}“ wurde doppelt abgegeben.",
                a.frage
            )));
        }
        let f = e.fragen.iter().find(|f| f.id == a.frage).ok_or_else(|| {
            Error::Rejected(format!(
                "Die Frage „{}“ gehört nicht zu diesem Thema.",
                a.frage
            ))
        })?;
        if ist_meta_frage(&f.frage, &f.optionen) {
            return Err(Error::Rejected(
                "Meta- oder Selbsteinschätzungsfragen werden beim Messen nicht akzeptiert.".into(),
            ));
        }
        let (u, geprueft) = einstufung::urteil(f, a)?;
        if !geprueft {
            return Err(Error::Rejected(format!(
                "„{}“ ist keine Prüffrage: Messen fragt nur, was der Kern prüft.",
                a.frage
            )));
        }
        let richtig = u == Einschaetzung::Gekonnt;
        fragen.push(MessFrage {
            frage: f.id.clone(),
            richtig,
            loesung: f.antwort.clone(),
        });
        zeilen.push(json!({
            "art": MESSUNG, "vorbereitung": vorbereitung, "thema": e.thema.id,
            "frage": f.id, "text": f.frage, "antwort": antwort_text(f, a),
            "richtig": richtig, "ergebnis": u, "knoten": f.knoten,
        }));
    }
    let r = einstufung::pruefen(vault, thema, antworten, jetzt)?;
    // One append for all: a crash midway must not leave half a measurement.
    schreibe_messung(vault, zeilen, jetzt)?;
    let verweis = |id: Id, titel: &str| AbdeckungVerweis {
        id: id.to_string(),
        titel: titel.to_string(),
    };
    let mut fehlt: Vec<AbdeckungVerweis> = r
        .knoten
        .iter()
        .filter(|k| k.ergebnis < Einschaetzung::Gekonnt)
        .map(|k| verweis(k.id, &k.titel))
        .collect();
    // Premises from other topics that do not sit: missing prior knowledge, a side tile (NO8).
    fehlt.extend(
        r.empfehlung
            .grundlagen
            .iter()
            .map(|g| verweis(g.id, &g.titel)),
    );
    let sitzt = r
        .knoten
        .iter()
        .filter(|k| k.ergebnis == Einschaetzung::Gekonnt)
        .map(|k| verweis(k.id, &k.titel))
        .collect();
    Ok(MessErgebnis {
        fragen,
        fehlt,
        sitzt,
    })
}

/// Evaluates and appends answers for dynamically generated domain MC questions (`fach:...`).
/// Rejects unknown questions, missing choices, and any meta/self-assessment question.
pub fn abgeben_fragen(
    vault: &Vault,
    vorbereitung: &str,
    thema: &str,
    vorlagen: &[EinstufungsFrage],
    antworten: &[EinstufungsAntwort],
    jetzt: DateTime<FixedOffset>,
) -> Result<MessErgebnis> {
    if vorbereitung.parse::<Id>().is_err() {
        return Err(Error::Rejected(format!("`{vorbereitung}` ist keine ID")));
    }
    if antworten.is_empty() {
        return Err(Error::Rejected(
            "Keine Antwort, es gibt nichts zu messen.".into(),
        ));
    }
    let mut zeilen = Vec::new();
    let mut fragen = Vec::new();
    let mut knoten_stand: BTreeMap<Id, bool> = BTreeMap::new();
    let mut gesehen = BTreeSet::new();
    for a in antworten {
        if !gesehen.insert(a.frage.as_str()) {
            return Err(Error::Rejected(format!(
                "Die Frage „{}“ wurde doppelt abgegeben.",
                a.frage
            )));
        }
        let f = vorlagen
            .iter()
            .find(|f| f.id == a.frage)
            .ok_or_else(|| Error::Rejected(format!("Unbekannte Prüffrage „{}“.", a.frage)))?;
        if ist_meta_frage(&f.frage, &f.optionen) {
            return Err(Error::Rejected(
                "Meta- oder Selbsteinschätzungsfragen werden beim Messen nicht akzeptiert.".into(),
            ));
        }
        let u = if a.gewaehlt.is_none() && a.einschaetzung == Some(Einschaetzung::Fehlt) {
            Einschaetzung::Fehlt
        } else {
            let gewaehlt = a.gewaehlt.as_deref().unwrap_or_default();
            if gewaehlt.is_empty() || gewaehlt.iter().any(|&i| i >= f.optionen.len()) {
                return Err(Error::Rejected(format!(
                    "Für „{}“ fehlt eine gültige Auswahl.",
                    a.frage
                )));
            }
            let gewaehlt_set: BTreeSet<usize> = gewaehlt.iter().copied().collect();
            let richtig_set: BTreeSet<usize> = f.richtig.iter().copied().collect();
            let treffer = !richtig_set.is_empty() && gewaehlt_set == richtig_set;
            if treffer {
                if a.geraten {
                    Einschaetzung::Unsicher
                } else {
                    Einschaetzung::Gekonnt
                }
            } else {
                Einschaetzung::Fehlt
            }
        };
        let richtig = u == Einschaetzung::Gekonnt;
        for &k in &f.knoten {
            let e = knoten_stand.entry(k).or_insert(true);
            *e &= richtig;
        }
        fragen.push(MessFrage {
            frage: f.id.clone(),
            richtig,
            loesung: f.antwort.clone(),
        });
        zeilen.push(json!({
            "art": MESSUNG, "vorbereitung": vorbereitung, "thema": thema,
            "frage": f.id, "text": f.frage, "antwort": antwort_text(f, a),
            "richtig": richtig, "ergebnis": u, "knoten": f.knoten,
        }));
    }
    schreibe_messung(vault, zeilen, jetzt)?;
    let fehlt_ids: BTreeSet<Id> = knoten_stand
        .iter()
        .filter(|(_, r)| !**r)
        .map(|(k, _)| *k)
        .collect();
    let sitzt_ids: BTreeSet<Id> = knoten_stand
        .iter()
        .filter(|(_, r)| **r)
        .map(|(k, _)| *k)
        .collect();
    Ok(MessErgebnis {
        fragen,
        fehlt: knoten_verweise(vault, &fehlt_ids),
        sitzt: knoten_verweise(vault, &sitzt_ids),
    })
}

/// Persists a content-evaluated Feynman check as one `vb_messung` line per concept checkpoint.
pub fn abgeben_feynman(
    vault: &Vault,
    vorbereitung: &str,
    thema: &str,
    vorlagen: &[EinstufungsFrage],
    erklaerung: &str,
    pruefung: &FeynmanPruefung,
    jetzt: DateTime<FixedOffset>,
) -> Result<MessErgebnis> {
    if vorbereitung.parse::<Id>().is_err() {
        return Err(Error::Rejected(format!("`{vorbereitung}` ist keine ID")));
    }
    let sauber: String = erklaerung
        .trim()
        .chars()
        .take(MAX_ANTWORT_ZEICHEN)
        .collect();
    if sauber.is_empty() || pruefung.punkte.is_empty() {
        return Err(Error::Rejected(
            "Ohne Erklärung und Prüfpunkte gibt es nichts zu messen.".into(),
        ));
    }
    if let Some(k) = &pruefung.konsens {
        if !k.konfidenz.is_finite() || !(0.0..=1.0).contains(&k.konfidenz) {
            return Err(Error::Rejected("Ungültige Konsens-Konfidenz.".into()));
        }
    }
    let mut zeilen = Vec::new();
    let mut fragen = Vec::new();
    let mut knoten_stand: BTreeMap<Id, bool> = BTreeMap::new();
    for u in &pruefung.punkte {
        let f = vorlagen
            .iter()
            .find(|f| f.id == u.frage)
            .ok_or_else(|| Error::Rejected(format!("Unbekannter Prüfpunkt „{}“.", u.frage)))?;
        if ist_meta_frage(&f.frage, &f.optionen) {
            return Err(Error::Rejected(
                "Meta- oder Selbsteinschätzungsfragen werden beim Messen nicht akzeptiert.".into(),
            ));
        }
        let (richtig, ergebnis) = match u.stand {
            FeynmanStand::Gekonnt if pruefung.mit_ki => (true, Einschaetzung::Gekonnt),
            // Without AI nothing may land as "sitzt" in the brain.
            FeynmanStand::Gekonnt | FeynmanStand::Teilweise => (false, Einschaetzung::Unsicher),
            FeynmanStand::Fehlt => (false, Einschaetzung::Fehlt),
        };
        for &k in &f.knoten {
            let e = knoten_stand.entry(k).or_insert(true);
            *e &= richtig;
        }
        fragen.push(MessFrage {
            frage: f.id.clone(),
            richtig,
            loesung: f.antwort.clone(),
        });
        let mut zeile = json!({
            "art": MESSUNG, "vorbereitung": vorbereitung, "thema": thema,
            "frage": f.id, "text": f.frage, "antwort": sauber,
            "richtig": richtig, "ergebnis": ergebnis, "knoten": f.knoten,
        });
        if let (true, Some(k)) = (pruefung.mit_ki, &pruefung.konsens) {
            zeile["konfidenz"] = json!(k.konfidenz);
            if k.strittig.contains(&u.frage) {
                zeile["strittig"] = json!(true);
            }
        }
        zeilen.push(zeile);
    }
    schreibe_messung(vault, zeilen, jetzt)?;
    let fehlt_ids: BTreeSet<Id> = knoten_stand
        .iter()
        .filter(|(_, r)| !**r)
        .map(|(k, _)| *k)
        .collect();
    let sitzt_ids: BTreeSet<Id> = knoten_stand
        .iter()
        .filter(|(_, r)| **r)
        .map(|(k, _)| *k)
        .collect();
    Ok(MessErgebnis {
        fragen,
        fehlt: knoten_verweise(vault, &fehlt_ids),
        sitzt: knoten_verweise(vault, &sitzt_ids),
    })
}

/// The `vb_messung` lines of every device, oldest first; with `thema` only those of the topic.
/// The read command for the Cortex.
pub fn lesen(vault: &Vault, thema: Option<&str>) -> Result<Vec<MessZeile>> {
    let alle = log::read_shared(&vault.path(ORDNER))?;
    Ok(alle
        .events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(MESSUNG))
        .filter(|e| thema.is_none_or(|t| e.get("thema").and_then(Value::as_str) == Some(t)))
        .filter_map(|e| serde_json::from_value(Value::Object(e.clone())).ok())
        .collect())
}

/// The last measurement of `thema`: the nodes missing and those that sit, by the lines of its
/// latest run. A node sits when every question about it was right.
pub fn nachgeprueft(vault: &Vault, thema: &str) -> Result<Option<(Vec<Id>, Vec<Id>)>> {
    let zeilen = lesen(vault, Some(thema))?;
    let Some(letzte) = zeilen.last().map(|z| z.vorbereitung.clone()) else {
        return Ok(None);
    };
    let mut je: BTreeMap<Id, bool> = BTreeMap::new();
    for z in zeilen.iter().filter(|z| z.vorbereitung == letzte) {
        for k in &z.knoten {
            let r = je.entry(*k).or_insert(true);
            *r &= z.richtig;
        }
    }
    let (sitzt, fehlt): (Vec<_>, Vec<_>) = je.into_iter().partition(|(_, r)| *r);
    Ok(Some((
        fehlt.into_iter().map(|(k, _)| k).collect(),
        sitzt.into_iter().map(|(k, _)| k).collect(),
    )))
}

#[cfg(test)]
mod tests;
