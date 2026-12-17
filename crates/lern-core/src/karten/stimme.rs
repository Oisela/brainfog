//! Cards by voice, hands free (idea "Karten freihändig mit Stimme"): the tutor reads the due cards
//! aloud, the learner answers aloud, the tutor grades it. The grade is the normal review of
//! `karten::bewerten`, so FSRS and the daily limit work as on the screen. What the core decides
//! here, not the tutor: which cards can be said at all, which one comes next, and that only a
//! card of today's round can be graded.

use std::collections::BTreeSet;

use serde::Serialize;

use super::*;

/// One card for the ear: the question, the task line and the answer the tutor judges against.
/// The answer is for the tutor: it is said only after the learner's own attempt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StimmeKarte {
    pub id: String,
    pub thema_titel: Option<String>,
    pub frage: String,
    pub auftrag: String,
    pub antwort: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StimmeRunde {
    /// The round of this talk; `None` while no round was opened (nothing to say yet).
    pub sitzung: Option<String>,
    /// The next card, or `None`: all said that can be said.
    pub karte: Option<StimmeKarte>,
    /// Cards of today's round still to say aloud, this one not counted.
    pub uebrig: usize,
    /// Cards of today's round that need the screen (formulas, multiple choice, cloze): they wait.
    pub am_bildschirm: usize,
    /// Set when the round was closed by this call: "hält jetzt 3 Wochen", never "gelernt".
    pub wirkung: Option<SitzungsWirkung>,
}

/// A card that sounds right when said: plain words, no formula, no options to choose from, no
/// gap to fill in, no picture to look at. Formula cards stay for the screen (idea: "nur, wenn sie sich gut sprechen lassen").
pub fn sprechbar(k: &Karte) -> bool {
    k.luecke.is_none()
        && k.optionen.is_empty()
        && k.bild_verdeckung.is_none()
        && [&k.frage, &k.auftrag, &k.antwort]
            .iter()
            .all(|t| !t.contains(['$', '\\', '^']))
}

fn gesagt(vault: &Vault, sitzung: &str) -> Result<BTreeSet<String>> {
    Ok(reviews(vault)?
        .events
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("review")
                && e.get("sitzung").and_then(Value::as_str) == Some(sitzung)
        })
        .filter_map(|e| e.get("karte").and_then(Value::as_str))
        .map(String::from)
        .collect())
}

/// Whether the round is still open: no `wiederholen_ende` for it yet.
fn offen(vault: &Vault, sitzung: &str) -> Result<bool> {
    Ok(!reviews(vault)?.events.iter().any(|e| {
        e.get("art").and_then(Value::as_str) == Some("wiederholen_ende")
            && e.get("sitzung").and_then(Value::as_str) == Some(sitzung)
    }))
}

fn offen_oder_fehler(vault: &Vault, sitzung: &str) -> Result<()> {
    if offen(vault, sitzung)? {
        Ok(())
    } else {
        Err(Error::Rejected(format!(
            "round {sitzung} is already closed"
        )))
    }
}

/// What a call asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aktion {
    /// The next card; without a round one is opened, but only if there is a card to say.
    Naechste,
    /// The same, but nothing is opened or written (a dry run).
    Vorschau,
    /// The round is closed and its effect returned instead of a card.
    Beenden,
}

/// The next card to say. Cards already graded in this round do not come again, also not after
/// "Again".
pub fn naechste(
    vault: &Vault,
    sitzung: Option<&str>,
    aktion: Aktion,
    jetzt: DateTime<FixedOffset>,
) -> Result<StimmeRunde> {
    if aktion == Aktion::Beenden {
        let Some(s) = sitzung.filter(|s| !s.trim().is_empty()) else {
            return Err(Error::Rejected(
                "closing a round needs its `sitzung`".into(),
            ));
        };
        return Ok(StimmeRunde {
            sitzung: Some(s.to_string()),
            karte: None,
            uebrig: 0,
            am_bildschirm: 0,
            wirkung: sitzung_beenden(vault, s, jetzt)?,
        });
    }
    if let Some(s) = sitzung {
        offen_oder_fehler(vault, s)?;
    }
    let schon = match sitzung {
        Some(s) => gesagt(vault, s)?,
        None => BTreeSet::new(),
    };
    let (mut hoerbar, schirm): (Vec<Karte>, Vec<Karte>) = wiederholen_heute(vault, jetzt)?
        .karten
        .into_iter()
        .filter(|k| !schon.contains(&k.id))
        .partition(sprechbar);
    let am_bildschirm = schirm.len();
    if hoerbar.is_empty() {
        return Ok(StimmeRunde {
            sitzung: sitzung.map(String::from),
            karte: None,
            uebrig: 0,
            am_bildschirm,
            wirkung: None,
        });
    }
    let k = hoerbar.remove(0);
    let sitzung = match (sitzung, aktion) {
        (Some(s), _) => Some(s.to_string()),
        (None, Aktion::Vorschau) => None,
        (None, _) => Some(sitzung_starten(vault, jetzt)?),
    };
    Ok(StimmeRunde {
        sitzung,
        uebrig: hoerbar.len(),
        am_bildschirm,
        karte: Some(StimmeKarte {
            id: k.id,
            thema_titel: k.thema_titel,
            frage: k.frage,
            auftrag: k.auftrag,
            antwort: k.antwort,
        }),
        wirkung: None,
    })
}

/// Every check of a grade, writing nothing: the round is open, the card is a speakable one of
/// today's round, and it was not graded in this round yet. The bridge calls this before its trail
/// line, so a refused grade leaves no line.
pub fn pruefe_bewerten(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    note: u8,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    if sitzung.trim().is_empty() {
        return Err(Error::Rejected("a review needs its `sitzung`".into()));
    }
    if !(1..=4).contains(&note) {
        return Err(Error::Rejected(format!("note must be 1 to 4, got {note}")));
    }
    offen_oder_fehler(vault, sitzung)?;
    if gesagt(vault, sitzung)?.contains(karte) {
        return Err(Error::Rejected(format!(
            "{karte} was already graded in this round"
        )));
    }
    let heute = wiederholen_heute(vault, jetzt)?;
    if !heute.karten.iter().any(|k| k.id == karte && sprechbar(k)) {
        return Err(Error::Rejected(format!(
            "{karte} is not a card of today's round that can be said aloud"
        )));
    }
    Ok(())
}

/// Grades a card said aloud, 1 to 4 (Again, Hard, Good, Easy), after [`pruefe_bewerten`].
pub fn bewerten_stimme(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    note: u8,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    pruefe_bewerten(vault, sitzung, karte, note, jetzt)?;
    bewerten(vault, sitzung, karte, note, jetzt)?;
    Ok(())
}

/// What he said after hearing the card's answer: a grade, the wish to stop, or nothing the
/// rules can read. Said words are read by rules (code before AI), so the same sentence always
/// gives the same grade and a round by voice needs no model for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum Wort {
    /// 1 again, 2 hard, 3 good, 4 easy: the four buttons of the screen.
    Note {
        note: u8,
    },
    Ende,
    Unklar,
}

/// Words of a call to stop at most.
const MAX_ENDE_WOERTER: usize = 4;
const ENDE: [&str; 6] = ["stopp", "stop", "ende", "schluss", "aufhören", "beenden"];
/// Words that soften a „nicht“: „nicht so gut“ is not a miss, only no clear hit.
const ABSCHWAECHER: [&str; 6] = ["so", "ganz", "sehr", "wirklich", "besonders", "immer"];

/// Reads one grade word at `i`, with its negation, or `None` for a word that is no grade.
fn note_am_wort(woerter: &[&str], i: usize) -> Option<u8> {
    let wort = woerter[i];
    // „nicht“ or „kein“ before the word, with at most softeners in between.
    let mut j = i;
    let mut abgeschwaecht = false;
    while j > 0 && ABSCHWAECHER.contains(&woerter[j - 1]) {
        j -= 1;
        abgeschwaecht = true;
    }
    let verneint = j > 0
        && matches!(
            woerter[j - 1],
            "nicht" | "kein" | "keine" | "nie" | "nichts"
        );
    let (positiv, note) = match wort {
        "nochmal" | "wiederholen" => return (!verneint).then_some(1),
        "falsch" => (false, 1),
        "schwer" | "mühsam" | "mühe" | "knapp" | "unsicher" | "schwierig" => (false, 2),
        "leicht" | "einfach" | "locker" | "sicher" | "mühelos" => (true, 4),
        "gut" | "richtig" | "gewusst" | "stimmt" | "sofort" => (true, 3),
        _ => return None,
    };
    Some(match (verneint, positiv) {
        // „nicht schwer“ is simply good.
        (true, false) => 3,
        // „nicht so gut“ and „nicht leicht“ are hard, a bare „nicht gut“ or „nicht gewusst“ a miss.
        (true, true) if abgeschwaecht || note == 4 => 2,
        (true, true) => 1,
        (false, _) => note,
    })
}

/// Words that may stand around a „stop“ in a call that ends the round.
const ENDE_FUELLER: [&str; 8] = [
    "bitte", "jetzt", "das", "reicht", "mir", "für", "heute", "genug",
];

/// Whether what he said as his ANSWER is nothing but a call to stop. While answering, any other
/// word is part of the answer: „am Ende null“ must not end the round.
pub fn nur_ende_gesagt(text: &str) -> bool {
    let klein = text.to_lowercase();
    let woerter: Vec<&str> = klein
        .split(|c: char| !(c.is_alphanumeric() || c == 'ß'))
        .filter(|w| !w.is_empty())
        .collect();
    woerter.iter().any(|w| ENDE.contains(w))
        && woerter
            .iter()
            .all(|w| ENDE.contains(w) || ENDE_FUELLER.contains(w))
}

/// The grade he said, the wish to stop, or `Unklar`. Words that disagree („leicht, aber schwer“)
/// are unclear too: better asked once more than a wrong review.
pub fn wort_lesen(text: &str) -> Wort {
    let klein = text.to_lowercase();
    let woerter: Vec<&str> = klein
        .split(|c: char| !(c.is_alphanumeric() || c == 'ß'))
        .filter(|w| !w.is_empty())
        .collect();
    // Only a short call ends the round: „am Ende gilt die Erhaltung“ is part of an answer.
    if woerter.len() <= MAX_ENDE_WOERTER && woerter.iter().any(|w| ENDE.contains(w)) {
        return Wort::Ende;
    }
    let mut noten: Vec<u8> = (0..woerter.len())
        .filter_map(|i| note_am_wort(&woerter, i))
        .collect();
    // Phrases of more than one word.
    let satz = woerter.join(" ");
    if satz.contains("noch mal") {
        noten.push(1);
    }
    if satz.contains("keine ahnung")
        || satz.contains("weiß nicht")
        || satz.contains("wusste ich nicht")
    {
        noten.push(1);
    }
    noten.dedup();
    match noten.as_slice() {
        [n] => Wort::Note { note: *n },
        [n, rest @ ..] if rest.iter().all(|r| r == n) => Wort::Note { note: *n },
        _ => Wort::Unklar,
    }
}

#[cfg(test)]
mod stimme_negation_tests {
    use super::*;

    #[test]
    fn nicht_falsch_is_good_not_again() {
        assert_eq!(wort_lesen("nicht falsch"), Wort::Note { note: 3 });
        assert_eq!(wort_lesen("falsch"), Wort::Note { note: 1 });
        assert_eq!(wort_lesen("nicht nochmal"), Wort::Unklar);
        assert_eq!(wort_lesen("nochmal"), Wort::Note { note: 1 });
    }
}
