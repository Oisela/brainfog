//! The rule that picks what shows on "Heute", and the word comparison with the brain. No model:
//! the same feeds and the same brain give the same lines.

use std::collections::HashSet;

use chrono::{DateTime, Duration, FixedOffset};
use serde::Serialize;

use super::feed::Eintrag;

/// Words that say nothing about a subject, on either side of the comparison.
const LEER: &[&str] = &[
    "aber",
    "alle",
    "als",
    "and",
    "auch",
    "auf",
    "aus",
    "bei",
    "beim",
    "das",
    "dem",
    "den",
    "der",
    "des",
    "die",
    "durch",
    "ein",
    "eine",
    "einem",
    "einen",
    "einer",
    "eines",
    "for",
    "from",
    "fur",
    "grundlagen",
    "ihre",
    "ins",
    "into",
    "ist",
    "kapitel",
    "mit",
    "nach",
    "neue",
    "neuer",
    "neues",
    "new",
    "nicht",
    "not",
    "oder",
    "ohne",
    "sich",
    "sind",
    "that",
    "the",
    "their",
    "this",
    "uber",
    "und",
    "unter",
    "use",
    "using",
    "vom",
    "von",
    "vor",
    "was",
    "wie",
    "wird",
    "with",
    "zum",
    "zur",
    "zwischen",
];
const MIN_ZEICHEN: usize = 3;
/// From this common beginning on, two words can be forms of one word (Supraleitung, Supraleiter).
const MIN_GEMEINSAM: usize = 4;
/// An entry dated further ahead counts as undated: a wrong clock must not stay on top for good.
const ZUKUNFT_TAGE: i64 = 1;

/// One line on "Heute". All of it is plain text, the link is https (see [`super::feed`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NachrichtenMeldung.ts"))]
pub struct NachrichtenMeldung {
    pub titel: String,
    pub link: String,
    /// "passt zu <Titel>" or the name of the source.
    pub grund: String,
}

/// An entry of a source whose topic is switched on.
#[derive(Debug, Clone, Copy)]
pub struct Kandidat<'a> {
    pub eintrag: &'a Eintrag,
    pub quelle: &'a str,
}

/// Titles of nodes and topics, the most specific first: more words, then longer, then by name,
/// so that a tie always ends the same way.
pub struct Brain(Vec<(String, Vec<String>)>);

impl Brain {
    pub fn neu(titel: impl IntoIterator<Item = String>) -> Self {
        let mut gesehen = HashSet::new();
        let mut liste: Vec<(String, Vec<String>)> = titel
            .into_iter()
            .filter(|t| gesehen.insert(t.to_lowercase()))
            .map(|t| {
                let w = woerter(&t);
                (t, w)
            })
            .filter(|(_, w)| !w.is_empty())
            .collect();
        liste.sort_by(|a, b| {
            (b.1.len(), b.0.chars().count(), &a.0).cmp(&(a.1.len(), a.0.chars().count(), &b.0))
        });
        Brain(liste)
    }

    /// The title all of whose words stand in `text`. All of them: "Schwarze Löcher" is no match
    /// for a black dress, and a long title only counts as a whole.
    pub fn bezug(&self, text: &str) -> Option<&str> {
        let im_text = woerter(text);
        self.0
            .iter()
            .find(|(_, w)| {
                w.iter()
                    .all(|wort| im_text.iter().any(|t| aehnlich(wort, t)))
            })
            .map(|(titel, _)| titel.as_str())
    }
}

/// Lower case, umlauts folded, without numbers, short words and the ones in [`LEER`].
fn woerter(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().any(char::is_alphabetic))
        .map(falte)
        .filter(|w| w.chars().count() >= MIN_ZEICHEN && !LEER.contains(&w.as_str()))
        .collect()
}

fn falte(wort: &str) -> String {
    wort.to_lowercase()
        .chars()
        .flat_map(|c| match c {
            'ä' | 'á' | 'à' | 'â' => vec!['a'],
            'ö' | 'ó' | 'ô' => vec!['o'],
            'ü' | 'ú' | 'û' => vec!['u'],
            'é' | 'è' | 'ê' => vec!['e'],
            'ß' => vec!['s', 's'],
            c => vec![c],
        })
        .collect()
}

/// The same word or, with a long enough common beginning, a form of it. German bends at the end
/// (Feld, Felder), and this needs no word list; "Form" and "Formel" are the price.
fn aehnlich(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let gemeinsam = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count();
    let laenger = a.chars().count().max(b.chars().count());
    gemeinsam >= MIN_GEMEINSAM && gemeinsam * 3 >= laenger * 2
}

/// The one address of an article, whatever a feed adds to it.
fn link_schluessel(link: &str) -> String {
    let ohne_anker = link.split('#').next().unwrap_or(link);
    ohne_anker.trim_end_matches('/').to_lowercase()
}

fn titel_schluessel(titel: &str) -> String {
    falte(titel)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// The date that counts for sorting; RFC 3339 in UTC, so the text sorts like the time.
fn gueltiges_datum(e: &Eintrag, jetzt: DateTime<FixedOffset>) -> Option<&str> {
    let datum = e.datum.as_deref()?;
    let zeit = DateTime::parse_from_rfc3339(datum).ok()?;
    (zeit <= jetzt + Duration::days(ZUKUNFT_TAGE)).then_some(datum)
}

/// Newest first, at most `anzahl`, the same article once. Entries without a date come last.
/// Among entries of one moment, and arXiv dates a whole day alike, those that fit the brain
/// come first, then by title. One source shows once before any shows twice, otherwise a feed
/// that dates everything alike would fill the lines.
pub fn auswaehlen(
    kandidaten: &[Kandidat<'_>],
    brain: &Brain,
    jetzt: DateTime<FixedOffset>,
    anzahl: usize,
) -> Vec<NachrichtenMeldung> {
    let mut liste: Vec<(Option<&str>, &Kandidat)> = kandidaten
        .iter()
        .map(|k| (gueltiges_datum(k.eintrag, jetzt), k))
        .collect();
    liste.sort_by(|a, b| b.0.cmp(&a.0));

    let mut links = HashSet::new();
    let mut titel = HashSet::new();
    liste.retain(|(_, k)| {
        let neuer_link = links.insert(link_schluessel(&k.eintrag.link));
        let neuer_titel = titel.insert(titel_schluessel(&k.eintrag.titel));
        neuer_link && neuer_titel
    });

    let mut reihe = Vec::with_capacity(liste.len());
    for gruppe in liste.chunk_by(|a, b| a.0 == b.0) {
        let mut mit_bezug: Vec<(Option<&str>, &Kandidat)> = gruppe
            .iter()
            .map(|(_, k)| (brain.bezug(&k.eintrag.titel), *k))
            .collect();
        mit_bezug.sort_by(|a, b| {
            (a.0.is_none(), &a.1.eintrag.titel).cmp(&(b.0.is_none(), &b.1.eintrag.titel))
        });
        reihe.extend(mit_bezug.into_iter().map(|(bezug, k)| {
            let meldung = NachrichtenMeldung {
                titel: k.eintrag.titel.clone(),
                link: k.eintrag.link.clone(),
                grund: bezug.map_or_else(|| k.quelle.to_string(), |b| format!("passt zu {b}")),
            };
            (k.quelle, meldung)
        }));
    }
    let mut quellen = HashSet::new();
    let (erste, weitere): (Vec<_>, Vec<_>) =
        reihe.into_iter().partition(|(q, _)| quellen.insert(*q));
    erste
        .into_iter()
        .chain(weitere)
        .take(anzahl)
        .map(|(_, m)| m)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-02T09:00:00+01:00").unwrap()
    }

    fn eintrag(titel: &str, datum: Option<&str>) -> Eintrag {
        Eintrag {
            titel: titel.into(),
            link: format!("https://a.example/{}", titel_schluessel(titel)),
            datum: datum.map(str::to_string),
        }
    }

    fn brain(titel: &[&str]) -> Brain {
        Brain::neu(titel.iter().map(|t| t.to_string()))
    }

    fn titel(eintraege: &[Eintrag], b: &Brain) -> Vec<String> {
        let k: Vec<Kandidat> = eintraege
            .iter()
            .map(|eintrag| Kandidat {
                eintrag,
                quelle: "Q",
            })
            .collect();
        auswaehlen(&k, b, jetzt(), 3)
            .into_iter()
            .map(|m| m.titel)
            .collect()
    }

    #[test]
    fn newest_first_at_most_three_undated_last() {
        let e = [
            eintrag("ohne Datum", None),
            eintrag("alt", Some("2026-10-01T00:00:00+00:00")),
            eintrag("neu", Some("2026-11-01T00:00:00+00:00")),
            eintrag("mitte", Some("2026-10-15T00:00:00+00:00")),
        ];
        assert_eq!(titel(&e, &brain(&[])), ["neu", "mitte", "alt"]);
        assert_eq!(titel(&e[..2], &brain(&[])), ["alt", "ohne Datum"]);
        assert!(titel(&[], &brain(&[])).is_empty());
    }

    #[test]
    fn the_same_article_comes_once() {
        let mut gleich = eintrag("Erste Fassung", Some("2026-11-01T00:00:00+00:00"));
        gleich.link = "https://a.example/artikel/".into();
        let mut quer = eintrag("Zweite Fassung", Some("2026-10-30T00:00:00+00:00"));
        quer.link = "https://A.example/artikel#oben".into();
        let mut kopie = eintrag("erste  fassung!", Some("2026-10-29T00:00:00+00:00"));
        kopie.link = "https://b.example/andere".into();
        assert_eq!(
            titel(&[gleich, quer, kopie], &brain(&[])),
            ["Erste Fassung"]
        );
    }

    #[test]
    fn a_date_far_ahead_does_not_stay_on_top() {
        let e = [
            eintrag("Zukunft", Some("2030-01-01T00:00:00+00:00")),
            eintrag("heute", Some("2026-11-02T07:00:00+00:00")),
        ];
        assert_eq!(titel(&e, &brain(&[])), ["heute", "Zukunft"]);
    }

    #[test]
    fn among_entries_of_one_moment_the_brain_comes_first() {
        let d = Some("2026-11-02T05:00:00+00:00");
        let e = [
            eintrag("Alpha dynamics", d),
            eintrag("Beta dynamics", d),
            eintrag("Gamma dynamics", d),
            eintrag("Phonon drag in films", d),
        ];
        assert_eq!(
            titel(&e, &brain(&["Phononen"])),
            ["Phonon drag in films", "Alpha dynamics", "Beta dynamics"]
        );
    }

    #[test]
    fn the_reason_names_the_brain_or_the_source() {
        let e = eintrag(
            "Beispiel: Supraleiter bei höherem Druck",
            Some("2026-11-01T00:00:00+00:00"),
        );
        let k = [Kandidat {
            eintrag: &e,
            quelle: "Welt der Physik",
        }];
        let m = auswaehlen(&k, &brain(&["Supraleitung"]), jetzt(), 3);
        assert_eq!(m[0].grund, "passt zu Supraleitung");
        let m = auswaehlen(&k, &brain(&["Optik"]), jetzt(), 3);
        assert_eq!(m[0].grund, "Welt der Physik");
    }

    #[test]
    fn word_comparison_finds_forms_and_needs_every_word() {
        let b = brain(&["Schwarze Löcher", "Feld", "Kräfte"]);
        for (text, passt) in [
            (
                "Aufnahmen vom Rand eines Schwarzen Lochs",
                Some("Schwarze Löcher"),
            ),
            ("Neue Felder im All", Some("Feld")),
            ("Starke Kraft gemessen", Some("Kräfte")),
            ("Ein schwarzes Kleid", None),
            ("Welt und Wetter", None),
        ] {
            assert_eq!(b.bezug(text), passt, "{text}");
        }
    }

    #[test]
    fn the_most_specific_title_wins_and_filler_never_counts() {
        let b = brain(&[
            "Phasen",
            "Phasen des Wassers",
            "Die und",
            "2026",
            "Kapitel 3",
        ]);
        assert_eq!(
            b.bezug("Neue Phasen von Wasser"),
            Some("Phasen des Wassers")
        );
        assert_eq!(b.bezug("Phasen im Eis"), Some("Phasen"));
        assert_eq!(b.bezug("Die und das 2026, Kapitel 3"), None);
    }

    #[test]
    fn short_words_only_match_as_a_whole() {
        let b = brain(&["Gas"]);
        assert_eq!(b.bezug("Ein ideales Gas"), Some("Gas"));
        assert_eq!(b.bezug("Der Gast"), None);
    }

    #[test]
    fn a_tie_ends_the_same_way_in_any_order() {
        let vor = brain(&["Masse", "Kerne"]);
        let rueck = brain(&["Kerne", "Masse"]);
        let text = "Masse schwerer Kerne";
        assert_eq!(vor.bezug(text), rueck.bezug(text));
    }
}
