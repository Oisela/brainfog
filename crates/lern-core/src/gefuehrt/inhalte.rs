//! What the vault already holds on a topic: finding learning paths, the text the
//! tutor may use as context and the tasks for practice. Everything here only reads;
//! the lessons stay as they are.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::lektion::{self, Lektion};
use crate::objekte::{self, Typ};
use crate::{steuerung, Id, Result, Vault};

use super::{TutorQuelle, MAX_HINWEISE};

pub const MAX_TREFFER: usize = 8;
/// Vault text per call. The context is sent with every turn, so its size is money.
pub const MAX_KONTEXT_ZEICHEN: usize = 8000;
/// Half of the words of the question must be found.
pub(crate) const MIN_ANTEIL: f64 = 0.5;

const FUELLWOERTER: &[&str] = &[
    "aber",
    "alles",
    "auch",
    "bitte",
    "das",
    "dem",
    "den",
    "der",
    "des",
    "die",
    "ein",
    "eine",
    "einem",
    "einen",
    "einer",
    "fuer",
    "ich",
    "lernen",
    "mal",
    "mehr",
    "mir",
    "mit",
    "noch",
    "oder",
    "ueber",
    "und",
    "verstehen",
    "von",
    "was",
    "wie",
    "will",
    "wissen",
    "zum",
    "zur",
];

/// A lesson that fits a question.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorTreffer.ts"))]
pub struct TutorTreffer {
    pub lektion: String,
    pub titel: String,
    pub thema: Option<String>,
    pub thema_titel: Option<String>,
    /// `uebung` or `altaufgabe` for a single task; empty for a learning path.
    pub rolle: Option<String>,
    /// Steps of the lesson that can be practiced.
    pub aufgaben: u32,
}

/// Lowercase words without umlauts, so `Fächer` finds `Faecher`.
pub(crate) fn woerter(text: &str) -> Vec<String> {
    let klein = text
        .to_lowercase()
        .replace('ä', "ae")
        .replace('ö', "oe")
        .replace('ü', "ue")
        .replace('ß', "ss");
    klein
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3 && !FUELLWOERTER.contains(w))
        .map(str::to_string)
        .collect()
}

/// A word of the question fits, also inside a compound (`Pendel` in `Federpendel`)
/// or with an ending (`Federpendeln` for `Federpendel`).
pub(crate) fn passt(frage: &str, wort: &str) -> bool {
    frage == wort
        || (frage.chars().count() >= 4 && wort.contains(frage))
        || (wort.chars().count() >= 5 && frage.contains(wort))
}

pub(crate) fn anteil(frage: &[String], text: &str) -> f64 {
    if frage.is_empty() {
        return 0.0;
    }
    let inhalt = woerter(text);
    let gefunden = frage
        .iter()
        .filter(|f| inhalt.iter().any(|w| passt(f, w)))
        .count();
    gefunden as f64 / frage.len() as f64
}

fn lade(pfad: &std::path::Path) -> Option<Lektion> {
    lektion::lade(&std::fs::read_to_string(pfad).ok()?).ok()
}

fn lade_id(vault: &Vault, id: Id) -> Option<(String, Lektion)> {
    let o = objekte::find(vault, id).ok()??;
    if o.doc.get_str("typ") != Some(Typ::Lektion.as_str()) {
        return None;
    }
    Some((o.titel().to_string(), lade(&o.path)?))
}

fn ist_aufgabe(s: &lektion::Schritt) -> bool {
    s.frage.is_some() && s.loesung.as_deref().is_some_and(|l| !l.trim().is_empty())
}

/// Lessons that fit `text`, best first, learning paths before single tasks. Searches
/// the titles of topics, lessons and their steps; costs no call.
pub fn finde(vault: &Vault, text: &str) -> Result<Vec<TutorTreffer>> {
    let frage = woerter(text);
    if frage.is_empty() {
        return Ok(Vec::new());
    }
    let (themen, _) = objekte::list(vault, Typ::Thema)?;
    let themen: BTreeMap<String, String> = themen
        .iter()
        .filter_map(|o| Some((o.id()?.to_string(), o.titel().to_string())))
        .collect();
    let (lektionen, _) = objekte::list(vault, Typ::Lektion)?;
    let verborgen = steuerung::zurueckgehaltene_lektionen(vault)?;
    let mut gefunden: Vec<(f64, TutorTreffer)> = Vec::new();
    for o in &lektionen {
        let Some(id) = o.id().filter(|id| !verborgen.contains(id)) else {
            continue;
        };
        let thema = o.doc.get_str("thema").map(str::to_string);
        let thema_titel = thema.as_ref().and_then(|t| themen.get(t)).cloned();
        let gelesen = lade(&o.path);
        let mut suchtext = format!("{} {}", o.titel(), thema_titel.clone().unwrap_or_default());
        if let Some(l) = &gelesen {
            for s in &l.schritte {
                suchtext.push(' ');
                suchtext.push_str(&s.titel);
            }
        }
        let punkte = anteil(&frage, &suchtext);
        if punkte < MIN_ANTEIL {
            continue;
        }
        let rolle = o
            .doc
            .get_str("rolle")
            .map(str::trim)
            .filter(|r| !r.is_empty())
            .map(str::to_string);
        gefunden.push((
            punkte,
            TutorTreffer {
                lektion: id.to_string(),
                titel: o.titel().to_string(),
                thema,
                thema_titel,
                rolle,
                aufgaben: gelesen
                    .map_or(0, |l| l.schritte.iter().filter(|s| ist_aufgabe(s)).count())
                    as u32,
            },
        ));
    }
    gefunden.sort_by(|(pa, a), (pb, b)| {
        pb.total_cmp(pa)
            .then_with(|| a.rolle.is_some().cmp(&b.rolle.is_some()))
            .then_with(|| a.titel.cmp(&b.titel))
    });
    gefunden.truncate(MAX_TREFFER);
    Ok(gefunden.into_iter().map(|(_, t)| t).collect())
}

/// Titles of lessons, for the view. A lesson that vanished is left out.
pub(super) fn titel(vault: &Vault, ids: &[Id]) -> Vec<TutorQuelle> {
    ids.iter()
        .filter_map(|id| {
            let o = objekte::find(vault, *id).ok()??;
            Some(TutorQuelle {
                id: id.to_string(),
                titel: o.titel().to_string(),
            })
        })
        .collect()
}

/// What the lessons teach, for the model. Questions, expected answers, hints and
/// solutions stay out: they are for the learner to work out, and a task from the
/// same lesson may come up in practice.
pub(super) fn kontext(vault: &Vault, ids: &[Id]) -> String {
    let mut t = String::new();
    for id in ids {
        let Some((titel, l)) = lade_id(vault, *id) else {
            continue;
        };
        t.push_str(&format!("## {titel}\n\n"));
        if !l.einleitung.trim().is_empty() {
            t.push_str(l.einleitung.trim());
            t.push_str("\n\n");
        }
        for s in &l.schritte {
            t.push_str(&format!("### {}\n\n", s.titel));
            if !s.erklaerung.trim().is_empty() {
                t.push_str(s.erklaerung.trim());
                t.push_str("\n\n");
            }
        }
    }
    match t.char_indices().nth(MAX_KONTEXT_ZEICHEN) {
        Some((bis, _)) => t[..bis].to_string(),
        None => t,
    }
}

/// A step of a lesson that can be practiced on its own.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Kandidat {
    pub lektion: Id,
    pub schritt: String,
    pub text: String,
    pub loesung: String,
    pub hinweise: Vec<String>,
}

/// Tasks of the given lessons in their order. Only steps with a question and a
/// written solution: without one there is nothing to open after the attempt.
pub(super) fn kandidaten(vault: &Vault, ids: &[Id]) -> Vec<Kandidat> {
    let mut out = Vec::new();
    for id in ids {
        let Some((_, l)) = lade_id(vault, *id) else {
            continue;
        };
        for s in l.schritte.iter().filter(|s| ist_aufgabe(s)) {
            let (Some(frage), Some(loesung)) = (&s.frage, &s.loesung) else {
                continue;
            };
            out.push(Kandidat {
                lektion: *id,
                schritt: s.id.clone(),
                text: frage.text.trim().to_string(),
                loesung: loesung.trim().to_string(),
                hinweise: s
                    .hinweise
                    .iter()
                    .flatten()
                    .take(MAX_HINWEISE)
                    .cloned()
                    .collect(),
            });
        }
    }
    out
}
