//! Grade of a step, derived from the session events alone ("Note pro Schritt"
//! in `docs/FORMAT.md`). It is never stored: FSRS and the progress views
//! recompute it from the logs whenever they need it.

use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::Value;

use crate::log::Event;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Note {
    Gut,
    Schwer,
    Nochmal,
}

/// Grade of `schritt` (`s-<id>`) from the events of **one** session, in the
/// order they were written. `None` if the step has no `versuch` (not reached,
/// or a step without gate, which never gets attempts) or was left unsolved
/// with `Esc` (`verlassen`): then the task simply stays open.
///
/// Whether the step is a multiple-choice question is read from the events as
/// well: any attempt with `wahl` makes it one. That is enough, because a
/// correct multiple-choice answer always carries `wahl`.
pub fn note(ereignisse: &[Event], schritt: &str) -> Option<Note> {
    let mut versuche = 0usize;
    let mut erster_richtig = false;
    let mut auswahl = false;
    let mut richtig = false;
    let mut hinweise = BTreeSet::new();
    let mut loesung_vorher = false;
    // A self comparison only counts right after an own, non-empty answer that
    // is still waiting for it.
    let mut vergleich_moeglich = false;
    // After a failed comparison the solution has been seen.
    let mut vergleich_falsch = false;

    let im_schritt = |e: &&Event| e.get("schritt").and_then(Value::as_str) == Some(schritt);
    if ereignisse
        .iter()
        .filter(im_schritt)
        .any(|e| e.get("art").and_then(Value::as_str) == Some("verlassen"))
    {
        return None;
    }

    for e in ereignisse.iter().filter(im_schritt) {
        match e.get("art").and_then(Value::as_str) {
            Some("versuch") => {
                let ergebnis = e.get("ergebnis").and_then(Value::as_str);
                if versuche == 0 {
                    erster_richtig = ergebnis == Some("richtig");
                }
                versuche += 1;
                auswahl |= e.contains_key("wahl");
                let text = e.get("text").and_then(Value::as_str).unwrap_or("");
                vergleich_moeglich = ergebnis == Some("offen") && !text.trim().is_empty();
                if ergebnis == Some("richtig") {
                    richtig = true;
                }
            }
            Some("selbstvergleich") => {
                if vergleich_falsch {
                    loesung_vorher = true;
                }
                let urteil = e.get("richtig").and_then(Value::as_bool) == Some(true);
                if vergleich_moeglich && urteil {
                    richtig = true;
                }
                vergleich_falsch |= !urteil;
                vergleich_moeglich = false;
            }
            Some("hinweis") if !richtig => {
                if let Some(stufe) = e.get("stufe").and_then(Value::as_u64) {
                    hinweise.insert(stufe);
                }
            }
            Some("loesung") if !richtig => loesung_vorher = true,
            _ => {}
        }
        if richtig {
            // Everything after the first correct answer is free.
            break;
        }
    }

    if versuche == 0 {
        return None;
    }
    // Guessing on multiple choice must not end up as "gut": a wrong first pick
    // or "weiß ich nicht" (no ergebnis) both mean the answer was not known.
    let geraten = auswahl && !erster_richtig;
    Some(
        if !richtig || hinweise.len() >= 2 || loesung_vorher || geraten {
            Note::Nochmal
        } else if hinweise.len() == 1 {
            Note::Schwer
        } else {
            Note::Gut
        },
    )
}
