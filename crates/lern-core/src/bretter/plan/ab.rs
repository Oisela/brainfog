//! KW3: „Von hier weiter“ at any big tile of a lesson, at any time, also once it ended or days
//! later, and the same said or typed: „von der Zwei weiter“, „mach die Drei nochmal“. The core
//! recognises the words and moves the plan (one more `wb_schritt`); the model never decides it.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::json;

use super::super::{abgelehnt, protokoll};
use super::lauf;
use crate::{dateien, Result, Vault};

/// What a tile's menu or his words asked for, by the number of the tile (from 1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WegBefehl.ts"))]
pub struct WegBefehl {
    pub nummer: usize,
    /// „nochmal“: this tile again; else „von hier weiter“: on after it.
    pub nochmal: bool,
    /// In a lesson on chapters the section of the chapter `nummer` (from 1, „2.1“ is chapter 2,
    /// section 1): the lesson goes on after that section, not from the start of the chapter.
    #[serde(default)]
    pub abschnitt: Option<usize>,
}

/// Moves the lesson on `brett` to tile `nummer` (from 1), running or ended. `nochmal`: at its
/// start, so the order of this dot comes again (`plan::nochmal`); else at its end, so the next
/// „Weiter“ goes on after it.
pub fn ab_punkt(
    vault: &Vault,
    brett: &str,
    b: WegBefehl,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let Some(l) = lauf(vault, brett)?.filter(|l| l.ablauf == "lektion" || l.ablauf == "uebung")
    else {
        return Err(abgelehnt(
            "Auf diesem Whiteboard läuft keine Lektion und keine Übung.",
        ));
    };
    let Some(s) = b.nummer.checked_sub(1).and_then(|i| l.schritte.get(i)) else {
        return Err(abgelehnt(format!(
            "Die Lektion hat {} Kacheln, eine {} gibt es nicht.",
            l.schritte.len(),
            b.nummer
        )));
    };
    let mut e =
        json!({"art": "wb_schritt", "brett": brett, "plan": l.plan, "schritt": b.nummer - 1});
    let teil =
        match (b.abschnitt, b.nochmal) {
            // KW5c: the section itself; the next „Weiter“ is the one after it, „nochmal“ gives its
            // own order again.
            (Some(a), _) => Some(a.checked_sub(1).filter(|t| *t < s.teile.len()).ok_or_else(
                || {
                    abgelehnt(format!(
                        "Die Kachel {} hat {} Abschnitte, einen {a} gibt es nicht.",
                        b.nummer,
                        s.teile.len()
                    ))
                },
            )?),
            (None, true) => super::erster_teil(&l, b.nummer - 1),
            (None, false) => s.teile.len().checked_sub(1),
        };
    if let Some(t) = teil {
        e["teil"] = t.into();
    }
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(())
}

const ZAHLEN: &[(&str, usize)] = &[
    ("eins", 1),
    ("ein", 1),
    ("erste", 1),
    ("ersten", 1),
    ("zwei", 2),
    ("zweite", 2),
    ("zweiten", 2),
    ("drei", 3),
    ("dritte", 3),
    ("dritten", 3),
    ("vier", 4),
    ("vierte", 4),
    ("vierten", 4),
    ("fuenf", 5),
    ("fuenfte", 5),
    ("fuenften", 5),
    ("sechs", 6),
    ("sechste", 6),
    ("sechsten", 6),
    ("sieben", 7),
    ("siebte", 7),
    ("siebten", 7),
    ("acht", 8),
    ("achte", 8),
    ("achten", 8),
    ("neun", 9),
    ("neunte", 9),
    ("neunten", 9),
    ("zehn", 10),
    ("zehnte", 10),
    ("zehnten", 10),
];

/// At most this many words: a longer sentence is a question about the tile, not a command.
const MAX_WOERTER: usize = 8;

/// The only other words a command may have. „Mach die Zwei nochmal mit Skizze“ is a wish for the
/// tutor (redraw it so), not a command: it goes to him as before.
const FUELLWOERTER: &[&str] = &[
    "von",
    "der",
    "die",
    "das",
    "den",
    "dem",
    "ab",
    "bei",
    "kachel",
    "punkt",
    "schritt",
    "nummer",
    "mach",
    "mache",
    "zeig",
    "zeige",
    "spiel",
    "spiele",
    "geh",
    "gehe",
    "nochmal",
    "noch",
    "mal",
    "einmal",
    "wiederhole",
    "weiter",
    "bitte",
    "jetzt",
];

/// His words as a command on the way: „von der Zwei weiter“, „ab Kachel 3 weiter“, „mach die
/// Drei nochmal“, „Schritt 2 noch mal“. `None` for anything else.
pub fn erkenne(text: &str) -> Option<WegBefehl> {
    // A dot stays inside a number („2.1“, chapter 2 section 1) and goes at the end of a sentence.
    let woerter: Vec<String> = dateien::gefaltet(text)
        .split(|c: char| !c.is_alphanumeric() && c != '.')
        .map(|w| w.trim_matches('.').to_string())
        .filter(|w| !w.is_empty())
        .collect();
    if woerter.is_empty() || woerter.len() > MAX_WOERTER {
        return None;
    }
    // The number of a tile and, in a chapter, of its section: „2“, „zwei“, „2.1“.
    let zahl = |w: &str| -> Option<(usize, Option<usize>)> {
        let (kopf, abschnitt) = match w.split_once('.') {
            Some((k, a)) => (k, Some(a.parse::<usize>().ok().filter(|n| *n > 0)?)),
            None => (w, None),
        };
        let n = kopf
            .parse::<usize>()
            .ok()
            .filter(|n| *n > 0)
            .or_else(|| ZAHLEN.iter().find(|(z, _)| *z == kopf).map(|(_, n)| *n))?;
        Some((n, abschnitt))
    };
    if woerter
        .iter()
        .any(|w| zahl(w).is_none() && !FUELLWOERTER.contains(&w.as_str()))
    {
        return None;
    }
    let mut zahlen = woerter.iter().filter_map(|w| zahl(w));
    let (nummer, abschnitt) = zahlen.next()?;
    if zahlen.next().is_some() {
        return None;
    }
    let hat = |w: &str| woerter.iter().any(|x| x == w);
    let nochmal = hat("nochmal")
        || hat("wiederhole")
        || woerter
            .windows(2)
            .any(|p| p[0] == "noch" && matches!(p[1].as_str(), "mal" | "einmal"));
    let weiter = hat("weiter") && (hat("von") || hat("ab"));
    match (nochmal, weiter) {
        (true, false) => Some(WegBefehl {
            nummer,
            nochmal: true,
            abschnitt,
        }),
        // „Von der Zwei weiter“ starts AT tile two, as the menu „Von hier weiter“ does (KW3b):
        // he names the tile he wants to be at, not the one he is done with.
        (false, true) => Some(WegBefehl {
            nummer,
            nochmal: true,
            abschnitt,
        }),
        _ => None,
    }
}

/// His words on a board with a lesson: a command on the way moves it ([`ab_punkt`]) and comes
/// back for the app to go on; anything else is `None` and goes to the tutor as before.
pub fn befehl(
    vault: &Vault,
    brett: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<WegBefehl>> {
    let Some(b) = erkenne(text) else {
        return Ok(None);
    };
    if !lauf(vault, brett)?.is_some_and(|l| l.ablauf == "lektion") {
        return Ok(None);
    }
    ab_punkt(vault, brett, b, jetzt)?;
    Ok(Some(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn his_words_become_a_command_on_the_way_only_when_short_and_clear() {
        let b = |nummer, nochmal| {
            Some(WegBefehl {
                nummer,
                nochmal,
                abschnitt: None,
            })
        };
        assert_eq!(erkenne("von der Zwei weiter"), b(2, true));
        assert_eq!(erkenne("Ab Kachel 3 weiter, bitte."), b(3, true));
        assert_eq!(erkenne("Mach die Drei nochmal"), b(3, true));
        assert_eq!(erkenne("Schritt 2 noch mal"), b(2, true));
        assert_eq!(erkenne("die erste noch einmal"), b(1, true));
        // KW3b: a section of a chapter, „2.2“ is chapter 2, section 2.
        let a = |nummer, abschnitt| {
            Some(WegBefehl {
                nummer,
                nochmal: true,
                abschnitt: Some(abschnitt),
            })
        };
        assert_eq!(erkenne("von 2.2 weiter"), a(2, 2));
        assert_eq!(erkenne("Ab Kachel 2.1 weiter."), a(2, 1));
        assert_eq!(erkenne("von 2.0 weiter"), None);
        assert_eq!(erkenne("von 2.1 und 3 weiter"), None);
        assert_eq!(erkenne("weiter"), None);
        assert_eq!(erkenne("mach weiter"), None);
        assert_eq!(erkenne("2 und 3 nochmal"), None);
        assert_eq!(erkenne("von 2 weiter und dann 3 nochmal"), None);
        assert_eq!(
            erkenne("Kannst du mir in der Zwei nochmal erklären, warum da der Sinus steht?"),
            None
        );
        assert_eq!(erkenne("Warum steht da der Sinus?"), None);
        // A wish how to do it again is the tutor's (redraw), not a command.
        assert_eq!(erkenne("Mach die Zwei nochmal mit Skizze"), None);
    }
}
