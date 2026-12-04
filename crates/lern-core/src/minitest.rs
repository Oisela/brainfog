//! Mini-tests: multiple choice as a step before the big exams (`docs/format/ki-probe.md`).
//!
//! The questions are the existing multiple choice cards, and an answer is an ordinary review in
//! `reviews/`, so FSRS, the learning state and the control see it without knowing about tests.
//! A test needs neither an exam nor a date.
//!
//! Hard rule: multiple choice is only free for topics at stage A. The lock sits here, in
//! `starten` and again in `antworten`, so no front end can get around it.

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;
use serde_json::{json, Value};

use crate::error::{Error, Result};
use crate::fsrs::GOOD;
use crate::karten::{self, KartenOption, McAntwort, McKarte};
use crate::log::Event;
use crate::{frage, uebersicht, Id, Vault};

/// Questions of one test. Enough to mean something, few enough for a break.
pub const FRAGEN_JE_TEST: usize = 10;

/// A topic with its multiple choice questions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MiniThema.ts"))]
pub struct MiniThema {
    pub thema: String,
    pub titel: String,
    pub fragen: u32,
}

/// One question. Carries nothing that gives the answer away; that comes with [`MiniRueckmeldung`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MiniFrage.ts"))]
pub struct MiniFrage {
    pub karte: String,
    pub frage: String,
    pub optionen: Vec<KartenOption>,
    /// More than one option is right, and all of them have to be picked.
    pub mehrfach: bool,
    pub thema_titel: Option<String>,
}

/// A running test.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MiniTest.ts"))]
pub struct MiniTest {
    pub sitzung: String,
    pub fragen: Vec<MiniFrage>,
}

/// What an answer brings back.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MiniRueckmeldung.ts"))]
pub struct MiniRueckmeldung {
    pub richtig: bool,
    /// Places in the file, as `KartenOption::index`.
    pub richtige: Vec<usize>,
    pub erklaerung: String,
}

/// The result of a test by topic, computed from `reviews/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MiniErgebnis.ts"))]
pub struct MiniErgebnis {
    pub fragen: u32,
    pub richtig: u32,
    /// Date of the test.
    pub am: Option<String>,
    /// Topics with a wrong answer, the most to look at first.
    pub haken: Vec<String>,
}

/// What the exam area shows about the tests of a subject.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MiniStand.ts"))]
pub struct MiniStand {
    /// Topics at stage A with questions.
    pub frei: Vec<MiniThema>,
    /// Topics with questions that wait for stage A.
    pub warten: Vec<MiniThema>,
    pub zuletzt: Option<MiniErgebnis>,
}

fn themen_des_fachs(
    vault: &Vault,
    fach: &str,
    heute: NaiveDate,
) -> Result<BTreeMap<String, String>> {
    let zeile = uebersicht::faecher(vault, heute)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach)
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    Ok(zeile.themen.into_iter().map(|t| (t.id, t.titel)).collect())
}

fn gruppe(karten: &[McKarte], titel: &BTreeMap<String, String>, gesperrt: bool) -> Vec<MiniThema> {
    let mut je: BTreeMap<&String, u32> = BTreeMap::new();
    for k in karten.iter().filter(|k| k.gesperrt == gesperrt) {
        if let Some(t) = k.thema.as_ref().filter(|t| titel.contains_key(*t)) {
            *je.entry(t).or_default() += 1;
        }
    }
    let mut out: Vec<MiniThema> = je
        .into_iter()
        .map(|(thema, fragen)| MiniThema {
            thema: thema.clone(),
            titel: titel[thema].clone(),
            fragen,
        })
        .collect();
    out.sort_by(|a, b| a.titel.cmp(&b.titel));
    out
}

fn art(e: &Event) -> Option<&str> {
    e.get("art").and_then(Value::as_str)
}

fn feld<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

fn ist_start(e: &Event) -> bool {
    art(e) == Some("wiederholen_start") && e.get("minitest").and_then(Value::as_bool) == Some(true)
}

/// A wrong topic needs its title; a card gone from the vault still counts in the result.
fn ergebnis(
    events: &[Event],
    sitzung: &str,
    titel: &BTreeMap<String, String>,
) -> Option<MiniErgebnis> {
    let mut fragen = 0;
    let mut richtig = 0;
    let mut haken: BTreeMap<&str, u32> = BTreeMap::new();
    let mut am = None;
    for e in events {
        if art(e) != Some("review") || feld(e, "sitzung") != Some(sitzung) {
            continue;
        }
        fragen += 1;
        am = feld(e, "t").and_then(|t| t.get(..10)).map(str::to_string);
        if e.get("note").and_then(Value::as_u64) >= Some(u64::from(GOOD)) {
            richtig += 1;
        } else if let Some(t) = feld(e, "karte").and_then(|k| titel.get(k)) {
            *haken.entry(t).or_default() += 1;
        }
    }
    let mut liste: Vec<(&str, u32)> = haken.into_iter().collect();
    liste.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
    (fragen > 0).then(|| MiniErgebnis {
        fragen,
        richtig,
        am,
        haken: liste.into_iter().map(|(t, _)| t.to_string()).collect(),
    })
}

fn karten_titel(karten: &[McKarte]) -> BTreeMap<String, String> {
    karten
        .iter()
        .filter_map(|k| Some((k.karte.id.clone(), k.karte.thema_titel.clone()?)))
        .collect()
}

/// The topics of a subject as tests see them. Reads only.
pub fn stand(vault: &Vault, fach: &str, heute: NaiveDate) -> Result<MiniStand> {
    let titel = themen_des_fachs(vault, fach, heute)?;
    let karten = karten::mc_karten(vault, heute)?;
    let events = karten::reviews(vault)?;
    let zuletzt = events
        .events
        .iter()
        .rev()
        .filter(|e| ist_start(e) && feld(e, "fach") == Some(fach))
        .filter_map(|e| feld(e, "sitzung"))
        .find_map(|s| ergebnis(&events.events, s, &karten_titel(&karten)));
    Ok(MiniStand {
        frei: gruppe(&karten, &titel, false),
        warten: gruppe(&karten, &titel, true),
        zuletzt,
    })
}

/// Starts a test over the free topics of a subject, or over one of them. Weak topics first,
/// otherwise a new order each time, so a test is no list to remember.
pub fn starten(
    vault: &Vault,
    fach: &str,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<MiniTest> {
    let heute = jetzt.date_naive();
    let titel = themen_des_fachs(vault, fach, heute)?;
    let alle = karten::mc_karten(vault, heute)?;
    let im_umfang = |k: &&McKarte| {
        k.thema.as_ref().is_some_and(|t| {
            titel.contains_key(t) && thema.is_none_or(|gewuenscht| t == gewuenscht)
        })
    };
    let (frei, gesperrt): (Vec<&McKarte>, Vec<&McKarte>) =
        alle.iter().filter(im_umfang).partition(|k| !k.gesperrt);
    if frei.is_empty() {
        return Err(Error::Rejected(if gesperrt.is_empty() {
            "Dazu gibt es noch keine Fragen.".into()
        } else {
            "Multiple Choice gibt es nur zu einem bekannten Thema.".into()
        }));
    }
    let sitzung = Id::new().to_string();
    let reihe = frage::reihenfolge(&format!("{sitzung}:{fach}"), frei.len());
    let mut gemischt: Vec<&McKarte> = reihe.into_iter().map(|i| frei[i]).collect();
    gemischt.sort_by_key(|k| !k.schwach);
    gemischt.truncate(FRAGEN_JE_TEST);
    let mut start =
        json!({"art": "wiederholen_start", "sitzung": sitzung, "minitest": true, "fach": fach});
    if let Some(t) = thema {
        start["thema"] = t.into();
    }
    karten::anhaengen(vault, jetzt, start)?;
    Ok(MiniTest {
        fragen: gemischt
            .into_iter()
            .map(|k| MiniFrage {
                karte: k.karte.id.clone(),
                frage: k.karte.frage.clone(),
                optionen: k.karte.optionen.clone(),
                mehrfach: k.karte.richtig.len() > 1,
                thema_titel: k.karte.thema_titel.clone(),
            })
            .collect(),
        sitzung,
    })
}

/// Takes one answer. The lock is checked again here: a topic can fall back between two questions,
/// and a call does not have to come from `starten`. An answer counts once.
pub fn antworten(
    vault: &Vault,
    sitzung: &str,
    karte: &str,
    antwort: &McAntwort,
    jetzt: DateTime<FixedOffset>,
) -> Result<MiniRueckmeldung> {
    let events = karten::reviews(vault)?;
    if !events
        .events
        .iter()
        .any(|e| ist_start(e) && feld(e, "sitzung") == Some(sitzung))
    {
        return Err(Error::Rejected("Dieser Mini-Test läuft nicht.".into()));
    }
    let doppelt = |e: &Event| {
        art(e) == Some("review")
            && feld(e, "sitzung") == Some(sitzung)
            && feld(e, "karte") == Some(karte)
    };
    if events.events.iter().any(doppelt) {
        return Err(Error::Rejected("Diese Frage ist schon beantwortet.".into()));
    }
    let alle = karten::mc_karten(vault, jetzt.date_naive())?;
    let k = alle
        .iter()
        .find(|k| k.karte.id == karte)
        .ok_or_else(|| Error::Rejected("Diese Frage gibt es nicht mehr.".into()))?;
    if k.gesperrt {
        return Err(Error::Rejected(
            "Multiple Choice gibt es nur zu einem bekannten Thema.".into(),
        ));
    }
    let e = karten::mc_eintragen(vault, sitzung, karte, antwort, jetzt, true)?;
    Ok(MiniRueckmeldung {
        richtig: e.richtig,
        richtige: k.karte.richtig.clone(),
        erklaerung: k.karte.antwort.clone(),
    })
}

/// Ends a test. `None` if no question was answered.
pub fn beenden(
    vault: &Vault,
    sitzung: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<MiniErgebnis>> {
    karten::anhaengen(
        vault,
        jetzt,
        json!({"art": "wiederholen_ende", "sitzung": sitzung, "minitest": true}),
    )?;
    let karten = karten::mc_karten(vault, jetzt.date_naive())?;
    Ok(ergebnis(
        &karten::reviews(vault)?.events,
        sitzung,
        &karten_titel(&karten),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fortschritt::{self, Stufe};
    use crate::frontmatter;
    use crate::log;
    use crate::objekte::{self, Typ};
    use std::collections::BTreeSet;

    fn gefragt(events: &[Event], sitzung: &str) -> BTreeSet<String> {
        events
            .iter()
            .filter(|e| feld(e, "sitzung") == Some(sitzung))
            .filter_map(|e| feld(e, "karte").map(str::to_string))
            .collect()
    }

    fn t(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn jetzt() -> DateTime<FixedOffset> {
        t("2026-10-31T10:00:00+01:00")
    }

    struct Aufbau {
        _dir: tempfile::TempDir,
        vault: Vault,
        fach: String,
    }

    impl Aufbau {
        /// A topic with a method node (which carries the stage) and `n` MC cards.
        fn thema(&self, titel: &str, n: usize, a: bool) -> (String, Vec<String>) {
            let fach: Id = self.fach.parse().unwrap();
            let o = objekte::create(&self.vault, Typ::Thema, titel, Some(fach)).unwrap();
            let id = o.id().unwrap().to_string();
            let mut m =
                objekte::create(&self.vault, Typ::Knoten, &format!("M {titel}"), None).unwrap();
            m.doc.set("art", "methode");
            m.doc.set("themen", vec![id.clone()]);
            frontmatter::write(&m.path, &m.doc).unwrap();
            if a {
                fortschritt::melde_stufe(&self.vault, &m.id().unwrap().to_string(), Stufe::A, "t")
                    .unwrap();
            }
            let mut karten = Vec::new();
            for i in 0..n {
                let mut k = objekte::create(
                    &self.vault,
                    Typ::Karte,
                    &format!("{titel} {i}?"),
                    Some(fach),
                )
                .unwrap();
                k.doc.set("art", "mc");
                k.doc.set("fach", self.fach.as_str());
                k.doc.set("thema", id.as_str());
                k.doc.body = ":::frage\nWas gilt?\n\n- [ ] falsch\n- [x] richtig\n:::\n\n:::loesung\nWeil es so ist.\n:::\n".into();
                frontmatter::write(&k.path, &k.doc).unwrap();
                karten.push(k.id().unwrap().to_string());
            }
            (id, karten)
        }
    }

    fn aufbau() -> Aufbau {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let fach = objekte::create(&vault, Typ::Fach, "Yoga", None).unwrap();
        Aufbau {
            fach: fach.id().unwrap().to_string(),
            _dir: dir,
            vault,
        }
    }

    fn antwort(richtig: bool) -> McAntwort {
        McAntwort {
            stichworte: String::new(),
            weiss_nicht: false,
            gewaehlt: vec![usize::from(richtig)],
        }
    }

    /// Decided 24. 11.: cards come at every stage, a mini test asks them as well.
    #[test]
    fn multiple_choice_is_free_at_any_stage() {
        let a = aufbau();
        let (a_thema, _) = a.thema("Auf A", 2, true);
        let (ohne, _) = a.thema("Ohne Stufe", 2, false);

        let s = stand(&a.vault, &a.fach, jetzt().date_naive()).unwrap();
        assert_eq!(s.frei.len(), 2);
        assert!(s.warten.is_empty());
        for thema in [a_thema, ohne] {
            let test = starten(&a.vault, &a.fach, Some(&thema), jetzt()).unwrap();
            assert_eq!(test.fragen.len(), 2);
        }
    }

    #[test]
    fn answers_are_reviews_that_fsrs_and_the_log_see() {
        let a = aufbau();
        let (_, karten) = a.thema("Frei", 2, true);
        let test = starten(&a.vault, &a.fach, None, jetzt()).unwrap();
        let eins = &test.fragen[0];
        assert_eq!(eins.optionen.len(), 2);
        assert!(!eins.mehrfach);

        let r = antworten(
            &a.vault,
            &test.sitzung,
            &eins.karte,
            &antwort(true),
            jetzt(),
        )
        .unwrap();
        assert!(r.richtig);
        assert_eq!(r.richtige, vec![1]);
        assert_eq!(r.erklaerung, "Weil es so ist.");
        let e = antworten(
            &a.vault,
            &test.sitzung,
            &eins.karte,
            &antwort(true),
            jetzt(),
        )
        .unwrap_err();
        assert!(e.to_string().contains("schon"), "{e}");
        let zwei = &test.fragen[1];
        assert!(
            !antworten(
                &a.vault,
                &test.sitzung,
                &zwei.karte,
                &antwort(false),
                jetzt()
            )
            .unwrap()
            .richtig
        );

        let ende = beenden(&a.vault, &test.sitzung, jetzt()).unwrap().unwrap();
        assert_eq!((ende.fragen, ende.richtig), (2, 1));
        assert_eq!(ende.haken, vec!["Frei".to_string()]);
        assert_eq!(ende.am.as_deref(), Some("2026-10-31"));

        // The same state a round of cards would leave.
        let stand_karten = karten::stand(&a.vault).unwrap();
        assert_eq!(stand_karten.len(), 2);
        assert!(karten.iter().all(|k| stand_karten.contains_key(k)));
        let events = log::read_all(&a.vault.path("reviews")).unwrap().events;
        assert_eq!(gefragt(&events, &test.sitzung).len(), 2);
        assert!(
            events
                .iter()
                .filter(|e| art(e) == Some("review"))
                .all(|e| e.get("minitest") == Some(&json!(true))
                    && feld(e, "quelle") == Some("karte"))
        );

        let s = stand(&a.vault, &a.fach, jetzt().date_naive()).unwrap();
        assert_eq!(s.zuletzt.unwrap().richtig, 1);
    }

    #[test]
    fn a_test_needs_no_exam_no_date_and_only_free_topics() {
        let a = aufbau();
        assert!(starten(&a.vault, &a.fach, None, jetzt())
            .unwrap_err()
            .to_string()
            .contains("noch keine Fragen"));
        a.thema("Frei", 15, true);
        let test = starten(&a.vault, &a.fach, None, jetzt()).unwrap();
        assert_eq!(test.fragen.len(), FRAGEN_JE_TEST);
        assert!(beenden(&a.vault, &test.sitzung, jetzt()).unwrap().is_none());
        let s = stand(&a.vault, &a.fach, jetzt().date_naive()).unwrap();
        assert_eq!(s.zuletzt, None);
    }

    #[test]
    fn an_answer_needs_a_running_test() {
        let a = aufbau();
        let (_, karten) = a.thema("Frei", 1, true);
        let round = karten::sitzung_starten(&a.vault, jetzt()).unwrap();
        assert!(antworten(&a.vault, &round, &karten[0], &antwort(true), jetzt()).is_err());
    }

    #[test]
    fn a_card_that_left_multiple_choice_is_not_asked_again() {
        let a = aufbau();
        let (_, karten) = a.thema("Frei", 2, true);
        let mut k = objekte::find(&a.vault, karten[0].parse().unwrap())
            .unwrap()
            .unwrap();
        k.doc.set("tiefe", "koennen");
        frontmatter::write(&k.path, &k.doc).unwrap();
        for tag in ["2026-10-01T10:00:00+01:00", "2026-10-02T10:00:00+01:00"] {
            let s = karten::sitzung_starten(&a.vault, t(tag)).unwrap();
            karten::mc_bewerten(&a.vault, &s, &karten[0], &antwort(true), t(tag)).unwrap();
        }
        let test = starten(&a.vault, &a.fach, None, jetzt()).unwrap();
        assert_eq!(test.fragen.len(), 1);
        assert_eq!(test.fragen[0].karte, karten[1]);
    }
}
