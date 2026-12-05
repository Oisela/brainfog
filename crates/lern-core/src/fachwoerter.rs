//! Subject words as a hint to speech recognition (0.8.14, ST1): the titles of the topics and
//! lessons of the subject he is in, so Scribe hears „Gaußsches Gesetz“ and not „Gauß es Gesetz“.
//! And the word error rate, to measure whether the hint helps.

use chrono::{DateTime, FixedOffset};

use crate::objekte::{self, Typ};
use crate::{wobinich, Result, Vault};

/// Scribe takes at most 100 key terms of together at most 1000 characters.
pub const MAX_WOERTER: usize = 100;
pub const MAX_ZEICHEN: usize = 1000;

/// The subject of the lesson open now, if any.
pub fn aktives_fach(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Option<String> {
    wobinich::laufend(vault, jetzt)
        .ok()
        .flatten()
        .and_then(|l| l.fach)
        .map(|f| f.id)
}

/// Topic titles first, then lesson titles, each once, within Scribe's limits. Without a
/// subject every subject's: a hint too broad still beats none.
pub fn fachwoerter(vault: &Vault, fach: Option<&str>) -> Result<Vec<String>> {
    let mut woerter: Vec<String> = Vec::new();
    let mut zeichen = 0;
    for typ in [Typ::Thema, Typ::Lektion] {
        let (liste, _) = objekte::list(vault, typ)?;
        for o in liste {
            if fach.is_some_and(|f| o.doc.get_str("fach") != Some(f)) {
                continue;
            }
            let wort = o.titel().trim();
            let laenge = wort.chars().count();
            if wort.is_empty() || woerter.iter().any(|w| w.eq_ignore_ascii_case(wort)) {
                continue;
            }
            if woerter.len() == MAX_WOERTER || zeichen + laenge > MAX_ZEICHEN {
                return Ok(woerter);
            }
            zeichen += laenge;
            woerter.push(wort.to_string());
        }
    }
    Ok(woerter)
}

/// Word error rate: word edits (swap, drop, add) from `referenz` to `erkannt`, per word of
/// `referenz`. Case and punctuation do not count.
pub fn wortfehlerrate(referenz: &str, erkannt: &str) -> f64 {
    let woerter = |s: &str| -> Vec<String> {
        s.split_whitespace()
            .map(|w| {
                w.chars()
                    .filter(|c| c.is_alphanumeric())
                    .flat_map(char::to_lowercase)
                    .collect::<String>()
            })
            .filter(|w| !w.is_empty())
            .collect()
    };
    let (r, e) = (woerter(referenz), woerter(erkannt));
    if r.is_empty() {
        return if e.is_empty() { 0.0 } else { 1.0 };
    }
    let mut zeile: Vec<usize> = (0..=e.len()).collect();
    for (i, rw) in r.iter().enumerate() {
        let mut vorher = zeile[0];
        zeile[0] = i + 1;
        for (j, ew) in e.iter().enumerate() {
            let neu = (vorher + usize::from(rw != ew))
                .min(zeile[j] + 1)
                .min(zeile[j + 1] + 1);
            vorher = zeile[j + 1];
            zeile[j + 1] = neu;
        }
    }
    zeile[e.len()] as f64 / r.len() as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_words_of_his_subject_come_topics_first_and_once() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let t3 = objekte::create(&v, Typ::Fach, "Theoretische Physik 3", None).unwrap();
        let optik = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let t3_id = t3.id();
        objekte::create(&v, Typ::Lektion, "Gaußsches Gesetz", t3_id).unwrap();
        objekte::create(&v, Typ::Thema, "Gaußsches Gesetz", t3_id).unwrap();
        objekte::create(&v, Typ::Thema, "Maxwell-Gleichungen", t3_id).unwrap();
        objekte::create(&v, Typ::Thema, "Brechungsindex", optik.id()).unwrap();

        let f = t3_id.unwrap().to_string();
        let mut w = fachwoerter(&v, Some(&f)).unwrap();
        assert_eq!(w.len(), 2, "{w:?}");
        w.sort();
        assert_eq!(w, ["Gaußsches Gesetz", "Maxwell-Gleichungen"]);
        assert_eq!(fachwoerter(&v, None).unwrap().len(), 3);
    }

    #[test]
    fn the_list_keeps_to_scribes_limits() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap().id();
        for i in 0..120 {
            objekte::create(&v, Typ::Thema, &format!("Thema {i:03}"), fach).unwrap();
        }
        let w = fachwoerter(&v, None).unwrap();
        assert_eq!(w.len(), MAX_WOERTER);
        let lang = "x".repeat(60);
        for i in 0..20 {
            objekte::create(&v, Typ::Thema, &format!("{lang}{i}"), fach).unwrap();
        }
        let w = fachwoerter(&v, None).unwrap();
        assert!(w.iter().map(|s| s.chars().count()).sum::<usize>() <= MAX_ZEICHEN);
    }

    #[test]
    fn word_error_rate_counts_edits_per_spoken_word() {
        // The sample of the card (2. 12.): what he said and what the transcript made of it.
        let gesagt = "Das Gaußsche Gesetz sagt, der Fluss ist die Ladung durch Epsilon null.";
        let brei = "In drei Debit, der war, Fluss ist die Ladung durch Epsilon null.";
        let mit_fachwort = "Das Gaußsche Gesetz sagt der Fluss ist die Ladung durch Epsilon Null";
        assert_eq!(wortfehlerrate(gesagt, gesagt), 0.0);
        assert_eq!(wortfehlerrate(gesagt, mit_fachwort), 0.0);
        let vorher = wortfehlerrate(gesagt, brei);
        assert!((vorher - 5.0 / 12.0).abs() < 1e-9, "{vorher}");
        assert_eq!(wortfehlerrate("", ""), 0.0);
        assert_eq!(wortfehlerrate("", "etwas"), 1.0);
        assert_eq!(wortfehlerrate("eins zwei", ""), 1.0);
    }
}
