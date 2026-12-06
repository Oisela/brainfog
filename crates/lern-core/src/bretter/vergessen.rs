//! Bringing back the forgotten in the evening (KW14): per subject at most three topics that came up
//! often in past exams and have not been on a whiteboard for a while, each with the best old tile
//! (KW9, [`super::wirkt`]). The tutor shows the tiles (`kachel_hole` with `runde`) and asks one
//! question each; his answer (`frage_bewerten` with `thema`) counts as a review of the topic, and
//! the app keeps computing the levels from the logs. Nothing here is stored.

use std::collections::HashMap;

use chrono::{DateTime, NaiveDate};
use serde::Serialize;
use serde_json::Value;

use super::{protokoll, wirkt};
use crate::error::Result;
use crate::gehirn::lernstand::{lernstand, Lernstand, ThemaStand};
use crate::{Id, Vault};

/// At most this many topics per subject: a round of five minutes.
pub const MAX_THEMEN: usize = 3;
/// A topic is "lange nicht dran" after two weeks without a whiteboard.
pub const LANGE_TAGE: i64 = 14;

/// A topic to bring back, with the tile to fetch.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vergessen {
    pub thema: String,
    pub titel: String,
    /// Days since it was last on a whiteboard.
    pub tage: i64,
    pub von_brett: String,
    pub kachel: String,
    /// What the tile shows, a few words.
    pub inhalt: String,
}

/// A topic of the subject as the choice sees it.
#[derive(Debug, Clone)]
pub(crate) struct Kandidat {
    pub thema: String,
    pub titel: String,
    pub pruefungsrelevant: bool,
    pub zuletzt: Option<NaiveDate>,
    pub holen: Option<wirkt::Holen>,
}

/// The choice: relevant for the exam, last seen at least [`LANGE_TAGE`] ago, with a tile; the
/// longest ago first, at most [`MAX_THEMEN`]. A topic never on a board has no tile either.
pub(crate) fn waehle(kandidaten: Vec<Kandidat>, heute: NaiveDate) -> Vec<Vergessen> {
    let mut aus: Vec<Vergessen> = kandidaten
        .into_iter()
        .filter(|k| k.pruefungsrelevant)
        .filter_map(|k| {
            let tage = (heute - k.zuletzt?).num_days();
            let h = k.holen?;
            (tage >= LANGE_TAGE).then_some(Vergessen {
                thema: k.thema,
                titel: k.titel,
                tage,
                von_brett: h.brett,
                kachel: h.kachel,
                inhalt: h.inhalt,
            })
        })
        .collect();
    aus.sort_by(|a, b| b.tage.cmp(&a.tage).then_with(|| a.thema.cmp(&b.thema)));
    aus.truncate(MAX_THEMEN);
    aus
}

/// Per topic the last day anything happened on a whiteboard of it: on a board whose latest
/// `wb_plan` names it, or a judged answer (`wb_frage_bewertet`) that names it itself.
pub(crate) fn zuletzt(vault: &Vault) -> Result<HashMap<String, NaiveDate>> {
    let mut thema_von: HashMap<String, String> = HashMap::new();
    let mut aus: HashMap<String, NaiveDate> = HashMap::new();
    for e in protokoll::lesen(vault, None)? {
        let Some(tag) = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .map(|t| t.date_naive())
        else {
            continue;
        };
        let text = |k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
        if text("art").as_deref() == Some("wb_plan") {
            if let (Some(b), Some(t)) = (text("brett"), text("thema")) {
                thema_von.insert(b, t);
            }
        }
        let thema = text("thema")
            .filter(|_| text("art").as_deref() == Some("wb_frage_bewertet"))
            .or_else(|| text("brett").and_then(|b| thema_von.get(&b).cloned()));
        if let Some(t) = thema {
            let d = aus.entry(t).or_insert(tag);
            *d = (*d).max(tag);
        }
    }
    Ok(aus)
}

/// The last day a topic was practised anywhere but on a whiteboard: a card review, a worked
/// exercise, a starting approach (FX1, B5). A topic he drilled with cards yesterday is not forgotten.
fn letzter_lernort(st: &ThemaStand) -> Option<NaiveDate> {
    [
        st.wiederholung.as_ref().map(|w| w.letzter),
        st.anfang.zuletzt,
        st.durchgerechnet.zuletzt,
    ]
    .into_iter()
    .flatten()
    .max()
}

/// The newer of the two days.
fn juenger(a: Option<NaiveDate>, b: Option<NaiveDate>) -> Option<NaiveDate> {
    a.into_iter().chain(b).max()
}

/// The state of the brain as of the end of `heute`, for [`liste_mit`].
fn stand_von(vault: &Vault, heute: NaiveDate) -> Result<Lernstand> {
    let ende = heute
        .and_hms_opt(23, 59, 59)
        .map(|t| t.and_utc().fixed_offset())
        .unwrap_or_default();
    lernstand(vault, ende)
}

/// The topics of `fach` to bring back today (see [`waehle`]).
pub fn liste(vault: &Vault, fach: &str, heute: NaiveDate) -> Result<Vec<Vergessen>> {
    liste_mit(vault, fach, heute, &stand_von(vault, heute)?)
}

fn liste_mit(
    vault: &Vault,
    fach: &str,
    heute: NaiveDate,
    stand: &Lernstand,
) -> Result<Vec<Vergessen>> {
    let fach_id: Option<Id> = fach.parse().ok();
    let zuletzt = zuletzt(vault)?;
    let mut kandidaten = Vec::new();
    for t in crate::stufen::themen(vault, heute, fach)? {
        let relevant = fach_id
            .and_then(|f| crate::lehrhinweise::relevanz(vault, f, &t.thema, &t.titel))
            .is_some_and(|r| r.pruefungsrelevant());
        // The newest day of any learning place: boards, cards, exercises.
        let zuletzt = juenger(
            zuletzt.get(&t.thema).copied(),
            t.thema
                .parse::<Id>()
                .ok()
                .and_then(|i| stand.themen.get(&i))
                .and_then(letzter_lernort),
        );
        // Only what can be chosen costs a pass over the logs for its tiles.
        let lange = zuletzt.is_some_and(|d| (heute - d).num_days() >= LANGE_TAGE);
        let holen = if relevant && lange {
            wirkt::kacheln(vault, &t.thema)?.into_iter().next()
        } else {
            None
        };
        kandidaten.push(Kandidat {
            zuletzt,
            thema: t.thema,
            titel: t.titel,
            pruefungsrelevant: relevant,
            holen,
        });
    }
    Ok(waehle(kandidaten, heute))
}

/// KW14c, the choice of the subject: the one with the most topics to bring back; on a tie the
/// one whose exam comes first (a subject without a date after one with a date), then by ID. A
/// subject with nothing to bring back is out. `None` if no subject has anything.
pub(crate) fn waehle_fach(
    kandidaten: Vec<(String, Vec<Vergessen>, Option<NaiveDate>)>,
) -> Option<(String, Vec<Vergessen>)> {
    kandidaten
        .into_iter()
        .filter(|(_, v, _)| !v.is_empty())
        .min_by(|(fa, va, da), (fb, vb, db)| {
            vb.len()
                .cmp(&va.len())
                .then_with(|| match (da, db) {
                    (Some(a), Some(b)) => a.cmp(b),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                })
                .then_with(|| fa.cmp(fb))
        })
        .map(|(f, v, _)| (f, v))
}

/// The subject to bring back today and its topics, chosen by the core so the tutor does not
/// (KW14c): every subject that is not paused is counted by [`liste`], then [`waehle_fach`].
pub fn fach_waehlen(vault: &Vault, heute: NaiveDate) -> Result<Option<(String, Vec<Vergessen>)>> {
    let pausen = crate::pause::pausen(vault)?;
    let stand = stand_von(vault, heute)?;
    let mut kandidaten = Vec::new();
    for f in crate::uebersicht::faecher(vault, heute)?.faecher {
        if f.id
            .parse::<Id>()
            .is_ok_and(|id| crate::pause::pausiert(&pausen, id, heute))
        {
            continue;
        }
        let termin = f.termin.filter(|d| *d >= heute);
        kandidaten.push((
            f.id.clone(),
            liste_mit(vault, &f.id, heute, &stand)?,
            termin,
        ));
    }
    Ok(waehle_fach(kandidaten))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn k(thema: &str, relevant: bool, zuletzt: Option<&str>, mit_kachel: bool) -> Kandidat {
        Kandidat {
            thema: thema.into(),
            titel: format!("Titel {thema}"),
            pruefungsrelevant: relevant,
            zuletzt: zuletzt.map(tag),
            holen: mit_kachel.then(|| wirkt::Holen {
                brett: format!("B{thema}"),
                kachel: format!("K{thema}"),
                grund: "frage",
                tag: "1. 11.".into(),
                inhalt: "text „Dreieck“".into(),
            }),
        }
    }

    #[test]
    fn at_most_three_relevant_topics_long_unseen_with_a_tile_the_oldest_first() {
        let heute = tag("2026-12-05");
        let w = waehle(
            vec![
                k("A", true, Some("2026-11-01"), true),
                k("B", true, Some("2026-11-25"), true),
                k("C", false, Some("2026-10-01"), true),
                k("D", true, Some("2026-12-01"), true),
                k("E", true, Some("2026-10-01"), false),
                k("F", true, None, true),
                k("G", true, Some("2026-10-15"), true),
                k("H", true, Some("2026-11-20"), true),
                k("I", true, Some("2026-11-21"), true),
            ],
            heute,
        );
        let themen: Vec<&str> = w.iter().map(|v| v.thema.as_str()).collect();
        // Not relevant (C), seen lately (D), without a tile (E), never seen (F): out.
        assert_eq!(themen, ["G", "A", "H"]);
        assert_eq!(w[0].tage, 51);
        assert_eq!(
            (w[0].von_brett.as_str(), w[0].kachel.as_str()),
            ("BG", "KG")
        );
        // Exactly two weeks counts.
        assert_eq!(
            waehle(vec![k("B", true, Some("2026-11-21"), true)], heute).len(),
            1
        );
    }

    #[test]
    fn the_core_picks_the_subject_with_most_topics_then_the_nearest_exam() {
        let v = |n: usize| -> Vec<Vergessen> {
            waehle(
                (0..n)
                    .map(|i| k(&format!("T{i}"), true, Some("2026-10-01"), true))
                    .collect(),
                tag("2026-12-05"),
            )
        };
        let d = |s: &str| Some(tag(s));
        // The most topics win, whatever the exam.
        let (f, l) = waehle_fach(vec![
            ("A".into(), v(1), d("2026-12-10")),
            ("B".into(), v(3), d("2027-02-01")),
            ("C".into(), v(2), d("2026-12-08")),
        ])
        .unwrap();
        assert_eq!((f.as_str(), l.len()), ("B", 3));
        // A tie: the nearer exam; a subject without a date comes after one with a date.
        let (f, _) = waehle_fach(vec![
            ("A".into(), v(2), None),
            ("B".into(), v(2), d("2027-02-01")),
            ("C".into(), v(2), d("2026-12-20")),
        ])
        .unwrap();
        assert_eq!(f, "C");
        // Same count, no dates: by ID, always the same. Nothing to bring back: none.
        let (f, _) = waehle_fach(vec![("B".into(), v(1), None), ("A".into(), v(1), None)]).unwrap();
        assert_eq!(f, "A");
        assert_eq!(waehle_fach(vec![("A".into(), v(0), d("2026-12-20"))]), None);
        assert_eq!(waehle_fach(vec![]), None);
    }

    #[test]
    fn a_topic_drilled_with_cards_lately_is_not_forgotten() {
        use crate::gehirn::lernstand::{ThemaStand, ThemaWert};
        let stand = |wiederholung: Option<&str>, anfang: Option<&str>| ThemaStand {
            thema: Id::new(),
            staerke: 0.0,
            vertrauen: 0.0,
            knoten: 0,
            kaum: 0,
            wackelig: 0,
            sitzt: 0,
            schwaechste: Vec::new(),
            anfang: ThemaWert {
                zuletzt: anfang.map(tag),
                ..ThemaWert::default()
            },
            durchgerechnet: ThemaWert::default(),
            wirkt: Default::default(),
            wiederholung: wiederholung.map(|d| crate::fsrs::Stand::neu(tag(d), 3)),
        };
        assert_eq!(letzter_lernort(&stand(None, None)), None);
        assert_eq!(
            letzter_lernort(&stand(Some("2026-12-04"), Some("2026-11-01"))),
            Some(tag("2026-12-04"))
        );
        assert_eq!(
            letzter_lernort(&stand(None, Some("2026-11-01"))),
            Some(tag("2026-11-01"))
        );
        // The newer of board and learning place decides.
        assert_eq!(
            juenger(Some(tag("2026-11-03")), Some(tag("2026-12-04"))),
            Some(tag("2026-12-04"))
        );
        assert_eq!(
            juenger(None, Some(tag("2026-12-04"))),
            Some(tag("2026-12-04"))
        );
        assert_eq!(
            juenger(Some(tag("2026-11-03")), None),
            Some(tag("2026-11-03"))
        );
    }

    #[test]
    fn the_last_day_comes_from_the_boards_of_the_topic_and_from_judged_answers() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let log = |e: serde_json::Value| {
            let Value::Object(m) = e else { panic!() };
            crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
        };
        log(
            json!({"art": "wb_plan", "brett": "B1", "thema": "T1", "t": "2026-11-01T10:00:00+01:00"}),
        );
        log(json!({"art": "wb_schritt", "brett": "B1", "t": "2026-11-03T10:00:00+01:00"}));
        log(
            json!({"art": "wb_plan", "brett": "B2", "thema": "T2", "t": "2026-11-02T10:00:00+01:00"}),
        );
        // The evening round on a board of another topic still counts for the topic it names.
        log(
            json!({"art": "wb_frage_bewertet", "brett": "B1", "thema": "T2", "t": "2026-12-04T21:00:00+01:00"}),
        );
        let z = zuletzt(&v).unwrap();
        assert_eq!(z["T1"], tag("2026-11-03"));
        assert_eq!(z["T2"], tag("2026-12-04"));
    }
}
