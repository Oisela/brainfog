//! The next goal on "Heute": a time scale from the learning start to the date of a subject and
//! whether the work keeps up with it.
//!
//! The rule comes from the old Lernzentrale: from the learning start the material is spread
//! evenly over the learning days (Saturday half, Sunday free) up to one week before the date.
//! On purpose only a word comes out of here, never a number of days behind (PLAN, "Heute").
//! Without a date there is no goal, without a start and without material no statement about the
//! plan: the app shows what it knows and nothing else.

use std::collections::BTreeSet;

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate};
use serde::Serialize;
use serde_json::Value;

use crate::error::Result;
use crate::ki::{self, Budgetstand};
use crate::{lernen, log, uebersicht, Vault};

/// The plan is done this long before the date; the last week belongs to repeating.
const PUFFER_TAGE: i64 = 7;
/// Up to this many learning days behind still count as in plan.
const TOLERANZ_LERNTAGE: f64 = 1.0;
/// A plan shorter than this cannot be behind by more than rounding.
const KUERZESTER_PLAN: f64 = 0.5;

/// Where the learner stands against the plan. There is no third, stronger word on purpose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Planlage.ts"))]
pub enum Planlage {
    /// The learning start is still ahead.
    Startet,
    ImPlan,
    Hinten,
    /// Every learning path was worked on.
    Fertig,
}

/// The subject with the next date.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "NaechstesZiel.ts"))]
pub struct NaechstesZiel {
    pub fach: String,
    pub titel: String,
    pub kurz: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub datum: NaiveDate,
    /// `start` of the subject, else the day of its first learning session.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub start: Option<NaiveDate>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub tage_bis: i64,
    /// Share of the calendar time from start to date that has passed, 0 to 1.
    pub anteil: Option<f64>,
    pub lage: Option<Planlage>,
}

/// What "Heute" shows besides the main button.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "HeuteLage.ts"))]
pub struct HeuteLage {
    pub ziel: Option<NaechstesZiel>,
    pub guthaben: Option<Budgetstand>,
}

/// Learning days in `[von, bis)`.
fn lerntage(von: NaiveDate, bis: NaiveDate) -> f64 {
    let tage = (bis - von).num_days();
    if tage <= 0 {
        return 0.0;
    }
    let wochen = tage / 7;
    let rest = (tage % 7) as u32;
    let start_tag = von.weekday().num_days_from_monday();
    let mut summe = wochen as f64 * 5.5;
    for versatz in 0..rest {
        summe += match (start_tag + versatz) % 7 {
            6 => 0.0,
            5 => 0.5,
            _ => 1.0,
        };
    }
    summe
}

/// Pure rule of the plan. `None` if there is nothing to compare: no material, or a date not
/// after the start.
pub fn planlage(
    start: NaiveDate,
    datum: NaiveDate,
    heute: NaiveDate,
    abgeschlossen: usize,
    pfade: usize,
) -> Option<Planlage> {
    if pfade == 0 || start >= datum {
        return None;
    }
    if abgeschlossen >= pfade {
        return Some(Planlage::Fertig);
    }
    if heute < start {
        return Some(Planlage::Startet);
    }
    // Started in the last week: the buffer would be gone before the first day.
    let ende = datum
        .checked_sub_signed(Duration::days(PUFFER_TAGE))
        .filter(|e| *e > start)
        .unwrap_or(datum);
    let spanne = lerntage(start, ende).max(KUERZESTER_PLAN);
    let vorbei = lerntage(start, heute.min(ende)).min(spanne);
    let soll = vorbei / spanne;
    let ist = abgeschlossen as f64 / pfade as f64;
    if ((ist - soll) * spanne).round() >= -TOLERANZ_LERNTAGE {
        Some(Planlage::ImPlan)
    } else {
        Some(Planlage::Hinten)
    }
}

/// Day of the first learning session of one of these lessons, in the offset it was written in.
fn erste_sitzung(sitzungen: &[log::Event], lektionen: &BTreeSet<&str>) -> Option<NaiveDate> {
    sitzungen
        .iter()
        .filter(|e| {
            let text = |k: &str| e.get(k).and_then(Value::as_str);
            text("art") == Some("start")
                && text("modus") == Some("lern")
                && text("lektion").is_some_and(|l| lektionen.contains(l))
        })
        .filter_map(|e| e.get("t")?.as_str())
        .filter_map(|t| DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.date_naive())
        .min()
}

/// The subject with the next date that has not passed; among equal dates the first of the
/// overview. Subjects without a date are no goal, and without one there simply is none.
pub fn naechstes_ziel(vault: &Vault, heute: NaiveDate) -> Result<Option<NaechstesZiel>> {
    Ok(alle_ziele(vault, heute, Some(1))?.into_iter().next())
}

/// Every exam still to come, the nearest first: one per subject that is not paused (its next date
/// that has not passed), as `naechstes_ziel` builds it. `hoechstens` cuts the list short.
pub fn alle_ziele(
    vault: &Vault,
    heute: NaiveDate,
    hoechstens: Option<usize>,
) -> Result<Vec<NaechstesZiel>> {
    Ok(alle_ziele_mit_hinweis(vault, heute, hoechstens)?.0)
}

/// [`alle_ziele`] plus a German note when the session log could not be read. The log only feeds
/// the plan position (start day), so an unreadable one must not fail the goals: the dates stay
/// right and the caller says what is missing.
pub fn alle_ziele_mit_hinweis(
    vault: &Vault,
    heute: NaiveDate,
    hoechstens: Option<usize>,
) -> Result<(Vec<NaechstesZiel>, Option<String>)> {
    let uebersicht = uebersicht::faecher(vault, heute)?;
    let pausen = crate::pause::pausen(vault)?;
    // Stable sort: among equal dates the order of the overview stays.
    let mut kandidaten: Vec<_> = uebersicht
        .faecher
        .iter()
        .filter(|f| {
            !f.id
                .parse::<crate::Id>()
                .is_ok_and(|id| crate::pause::pausiert(&pausen, id, heute))
        })
        .filter_map(|f| Some((f, f.termin?)))
        .filter(|(_, d)| *d >= heute)
        .collect();
    kandidaten.sort_by_key(|(_, d)| *d);
    kandidaten.truncate(hoechstens.unwrap_or(usize::MAX));
    if kandidaten.is_empty() {
        return Ok((Vec::new(), None));
    }
    // Without the lessons the date and the days stay right, only the plan has nothing to say.
    let lektionen = lernen::lektionen(vault).unwrap_or_default();
    let (sitzungen, hinweis) = match log::read_shared(&vault.path("sitzungen")) {
        Ok(gelesen) => (gelesen, None),
        Err(e) => (
            std::sync::Arc::new(log::LogRead::default()),
            Some(format!(
                "Das Sitzungs-Log war nicht lesbar ({e}); Beginn und Plan-Stand fehlen, Datum und Tage stimmen."
            )),
        ),
    };
    let ziele = kandidaten
        .into_iter()
        .map(|(fach, datum)| ziel_von(vault, fach, datum, heute, &lektionen, &sitzungen.events))
        .collect::<Result<Vec<_>>>()?;
    Ok((ziele, hinweis))
}

fn ziel_von(
    vault: &Vault,
    fach: &uebersicht::FachZeile,
    datum: NaiveDate,
    heute: NaiveDate,
    lektionen: &[lernen::LektionKurz],
    sitzungen: &[log::Event],
) -> Result<NaechstesZiel> {
    let themen: BTreeSet<&str> = fach.themen.iter().map(|t| t.id.as_str()).collect();
    // The same count as the bar on "Heute": lessons of a topic that are no single tasks.
    let pfade: Vec<&lernen::LektionKurz> = lektionen
        .iter()
        .filter(|l| l.rolle.is_none())
        .filter(|l| l.thema.as_deref().is_some_and(|t| themen.contains(t)))
        .collect();
    // Finished, not touched: a started path is no material done (MCP audit, 6. 11.).
    let abgeschlossen = pfade.iter().filter(|l| l.abgeschlossen).count();

    let start = match uebersicht::lernbeginn(vault, &fach.id)? {
        Some(s) => Some(s),
        None => {
            let eigene: BTreeSet<&str> = lektionen
                .iter()
                .filter(|l| {
                    l.fach.as_deref() == Some(fach.id.as_str())
                        || l.thema.as_deref().is_some_and(|t| themen.contains(t))
                })
                .map(|l| l.id.as_str())
                .collect();
            erste_sitzung(sitzungen, &eigene)
        }
    };
    let gesamt = start.map(|s| (datum - s).num_days()).filter(|n| *n > 0);
    Ok(NaechstesZiel {
        fach: fach.id.clone(),
        titel: fach.titel.clone(),
        kurz: fach.kurz.clone(),
        datum,
        start,
        tage_bis: (datum - heute).num_days(),
        anteil: start
            .zip(gesamt)
            .map(|(s, g)| ((heute - s).num_days() as f64 / g as f64).clamp(0.0, 1.0)),
        lage: start.and_then(|s| planlage(s, datum, heute, abgeschlossen, pfade.len())),
    })
}

/// Goal and credit for the info field. Credit without a key and without any spending would be a
/// number about nothing; if it cannot be read, its line stays empty and the rest still shows.
pub fn heute_lage(vault: &Vault, jetzt: DateTime<FixedOffset>, key_da: bool) -> Result<HeuteLage> {
    Ok(HeuteLage {
        ziel: naechstes_ziel(vault, jetzt.date_naive())?,
        guthaben: ki::budgetstand(vault)
            .ok()
            .filter(|b| key_da || b.ausgegeben_usd > 0.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        (dir, v)
    }

    fn fach(v: &Vault, id: &str, felder: &str) {
        let d = v.path("faecher").join(format!("{id}-x"));
        fs::create_dir_all(d.join("themen")).unwrap();
        fs::create_dir_all(d.join("lektionen")).unwrap();
        fs::write(
            d.join("fach.md"),
            format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: Fach {id}\n{felder}---\n"),
        )
        .unwrap();
    }

    fn thema(v: &Vault, fach: &str, id: &str) {
        let d = v.path("faecher").join(format!("{fach}-x/themen"));
        fs::write(
            d.join(format!("{id}-t.md")),
            format!("---\nid: {id}\ntyp: thema\nschema: 1\ntitel: Thema {id}\nfach: {fach}\n---\n"),
        )
        .unwrap();
    }

    /// Lesson files are only read with a real ULID.
    fn ulid(name: &str) -> String {
        format!("01M61H2CRWABBTQCJQ6750P{}0", name.replace('L', "1"))
    }

    fn lektion(v: &Vault, fach: &str, thema: &str, name: &str, extra: &str) {
        let id = ulid(name);
        let d = v.path("faecher").join(format!("{fach}-x/lektionen"));
        fs::write(
            d.join(format!("{id}-l.md")),
            format!(
                "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: Lektion {id}\nfach: {fach}\nthema: {thema}\n{extra}---\n"
            ),
        )
        .unwrap();
    }

    fn lerne(v: &Vault, lektion: &str, t: &str) {
        let lektion = ulid(lektion);
        let e = json!({"art":"start","modus":"lern","sitzung":format!("S{lektion}{t}"),"lektion":lektion,"t":t});
        log::append(&v.path("sitzungen"), "pc", e.as_object().unwrap().clone()).unwrap();
    }

    /// The session [`lerne`] opened with the same arguments reaches the end of the lesson.
    fn beende(v: &Vault, lektion: &str, t: &str) {
        let sitzung = format!("S{}{t}", ulid(lektion));
        let e = json!({"art":"ende","grund":"fertig","sitzung":sitzung,"t":t});
        log::append(&v.path("sitzungen"), "pc", e.as_object().unwrap().clone()).unwrap();
    }

    #[test]
    fn saturday_counts_half_and_sunday_not_at_all() {
        // Monday 2. 11. up to the next Monday
        assert_eq!(lerntage(tag("2026-11-02"), tag("2026-11-09")), 5.5);
        assert_eq!(lerntage(tag("2026-11-08"), tag("2026-11-09")), 0.0);
        assert_eq!(lerntage(tag("2026-11-09"), tag("2026-11-02")), 0.0);
    }

    #[test]
    fn plan_compares_the_share_of_work_with_the_share_of_learning_days() {
        let (start, datum) = (tag("2026-10-05"), tag("2026-11-30"));
        // 40 paths; the plan ends on Monday 23. 11.: 7 weeks of 5.5 learning days
        let lage = |heute, fertig| planlage(start, datum, tag(heute), fertig, 40);
        assert_eq!(lage("2026-10-29", 20), Some(Planlage::ImPlan));
        assert_eq!(lage("2026-11-16", 34), Some(Planlage::ImPlan));
        assert_eq!(lage("2026-11-16", 20), Some(Planlage::Hinten));
        // one learning day of tolerance: the first days never count as behind
        assert_eq!(lage("2026-10-06", 0), Some(Planlage::ImPlan));
        assert_eq!(lage("2026-10-12", 0), Some(Planlage::Hinten));
        assert_eq!(lage("2026-11-29", 40), Some(Planlage::Fertig));
        assert_eq!(lage("2026-11-29", 39), Some(Planlage::ImPlan));
        assert_eq!(lage("2026-11-29", 30), Some(Planlage::Hinten));
    }

    #[test]
    fn plan_says_nothing_without_material_or_with_a_date_before_the_start() {
        let (start, datum) = (tag("2026-10-05"), tag("2026-11-30"));
        assert_eq!(planlage(start, datum, tag("2026-11-01"), 0, 0), None);
        assert_eq!(planlage(datum, start, tag("2026-11-01"), 1, 2), None);
        assert_eq!(planlage(start, start, tag("2026-10-05"), 1, 2), None);
        assert_eq!(
            planlage(start, datum, tag("2026-10-01"), 0, 3),
            Some(Planlage::Startet)
        );
    }

    #[test]
    fn a_start_in_the_last_week_plans_up_to_the_date() {
        let (start, datum) = (tag("2026-11-23"), tag("2026-11-27"));
        assert_eq!(
            planlage(start, datum, tag("2026-11-23"), 0, 4),
            Some(Planlage::ImPlan)
        );
        assert_eq!(
            planlage(start, datum, tag("2026-11-25"), 2, 4),
            Some(Planlage::ImPlan)
        );
    }

    #[test]
    fn without_subjects_or_dates_there_is_no_goal() {
        let (_d, v) = vault();
        assert_eq!(naechstes_ziel(&v, tag("2026-11-01")).unwrap(), None);
        fach(&v, "F1", "");
        thema(&v, "F1", "T1");
        lektion(&v, "F1", "T1", "L1", "");
        assert_eq!(naechstes_ziel(&v, tag("2026-11-01")).unwrap(), None);
        // A past date is no goal either.
        fach(&v, "F2", "datum: 2026-10-01\n");
        assert_eq!(naechstes_ziel(&v, tag("2026-11-01")).unwrap(), None);
    }

    #[test]
    fn a_date_without_start_and_without_sessions_gives_only_the_days() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-11-13\nkurz: E4\n");
        let z = naechstes_ziel(&v, tag("2026-11-01")).unwrap().unwrap();
        assert_eq!(z.fach, "F1");
        assert_eq!(z.kurz.as_deref(), Some("E4"));
        assert_eq!(z.tage_bis, 12);
        assert_eq!((z.start, z.anteil, z.lage), (None, None, None));
    }

    #[test]
    fn the_next_date_wins_and_today_still_counts() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-12-01\n");
        fach(&v, "F2", "datum: 2026-11-01\n");
        fach(&v, "F3", "datum: 2026-10-30\n");
        let z = naechstes_ziel(&v, tag("2026-11-01")).unwrap().unwrap();
        assert_eq!((z.fach.as_str(), z.tage_bis), ("F2", 0));
    }

    #[test]
    fn an_unreadable_session_log_keeps_the_goals_and_says_so() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-11-13\n");
        let (ziele, hinweis) = alle_ziele_mit_hinweis(&v, tag("2026-11-01"), None).unwrap();
        assert_eq!((ziele.len(), hinweis), (1, None));
        // A file where the log folder belongs: reading fails with an error other than "missing".
        let pfad = v.path("sitzungen");
        let _ = crate::atomic::remove_dir_all(&pfad);
        std::fs::write(&pfad, "x").unwrap();
        let (ziele, hinweis) = alle_ziele_mit_hinweis(&v, tag("2026-11-01"), None).unwrap();
        assert_eq!(ziele.len(), 1);
        assert_eq!(ziele[0].tage_bis, 12);
        assert!(hinweis.unwrap().contains("Sitzungs-Log"));
        assert_eq!(alle_ziele(&v, tag("2026-11-01"), None).unwrap().len(), 1);
    }

    #[test]
    fn every_exam_to_come_is_listed_nearest_first() {
        let (_d, v) = vault();
        assert!(alle_ziele(&v, tag("2026-11-01"), None).unwrap().is_empty());
        fach(&v, "F1", "datum: 2027-01-27\n");
        fach(&v, "F2", "datum: 2027-01-29\n");
        // Two dates: the one that is past gives way to the next, so the subject stands once.
        fach(&v, "F3", "datum: 2026-10-01\ntermine: [2027-01-28]\n");
        fach(&v, "F4", "");
        let alle = alle_ziele(&v, tag("2026-11-01"), None).unwrap();
        let namen: Vec<_> = alle.iter().map(|z| (z.fach.as_str(), z.tage_bis)).collect();
        assert_eq!(namen, [("F1", 87), ("F3", 88), ("F2", 89)]);
        // The first of the list is the goal, and a cut-off keeps the nearest.
        assert_eq!(
            naechstes_ziel(&v, tag("2026-11-01")).unwrap().as_ref(),
            alle.first()
        );
        assert_eq!(
            alle_ziele(&v, tag("2026-11-01"), Some(2)).unwrap(),
            alle[..2]
        );
    }

    #[test]
    fn a_past_first_date_gives_way_to_the_next_further_one() {
        let (_d, v) = vault();
        fach(
            &v,
            "F1",
            "datum: 2026-11-20\ntermine: [2026-12-11, 2027-01-30]\n",
        );
        let z = naechstes_ziel(&v, tag("2026-11-30")).unwrap().unwrap();
        assert_eq!(
            (z.fach.as_str(), z.datum, z.tage_bis),
            ("F1", tag("2026-12-11"), 11)
        );
    }

    #[test]
    fn start_gives_the_scale_and_only_learning_paths_count() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-11-30\nstart: 2026-10-05\n");
        fach(&v, "F2", "");
        thema(&v, "F1", "T1");
        thema(&v, "F1", "T2");
        thema(&v, "F2", "T3");
        lektion(&v, "F1", "T1", "L1", "");
        lektion(&v, "F1", "T2", "L2", "");
        lektion(&v, "F1", "T2", "A1", "rolle: uebung\n");
        lektion(&v, "F2", "T3", "L3", "");
        lerne(&v, "L9", "2026-10-06T10:00:00+02:00");
        lerne(&v, "L3", "2026-10-06T10:00:00+02:00");
        lerne(&v, "L1", "2026-10-06T10:00:00+02:00");
        beende(&v, "L1", "2026-10-06T10:00:00+02:00");
        let z = naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap();
        assert_eq!(z.start, Some(tag("2026-10-05")));
        assert_eq!(z.anteil, Some(0.5));
        // One of two paths: the task and the other subject do not count. Seen on Monday 26. 10.
        // that is ahead of the plan, a week later it is three learning days behind.
        let vorher = naechstes_ziel(&v, tag("2026-10-26")).unwrap().unwrap();
        assert_eq!(vorher.lage, Some(Planlage::ImPlan));
        assert_eq!(z.lage, Some(Planlage::Hinten));
        // Started is not done: "Heute" must not say "fertig" for a path left at step 2.
        lerne(&v, "L2", "2026-10-07T10:00:00+02:00");
        let z = naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap();
        assert_eq!(z.lage, Some(Planlage::Hinten));
        beende(&v, "L2", "2026-10-07T10:00:00+02:00");
        let z = naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap();
        assert_eq!(z.lage, Some(Planlage::Fertig));
    }

    #[test]
    fn without_start_the_first_session_of_the_subject_is_the_learning_start() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-11-30\n");
        fach(&v, "F2", "");
        thema(&v, "F1", "T1");
        thema(&v, "F2", "T2");
        lektion(&v, "F1", "T1", "L1", "");
        lektion(&v, "F2", "T2", "L2", "");
        // Another subject and a build session do not start this one.
        lerne(&v, "L2", "2026-09-01T10:00:00+02:00");
        let bau = json!({"art":"start","modus":"bau","sitzung":"B","lektion":ulid("L1"),"t":"2026-09-02T10:00:00+02:00"});
        log::append(&v.path("sitzungen"), "pc", bau.as_object().unwrap().clone()).unwrap();
        assert_eq!(
            naechstes_ziel(&v, tag("2026-11-02"))
                .unwrap()
                .unwrap()
                .start,
            None
        );
        lerne(&v, "L1", "2026-10-26T10:00:00+01:00");
        lerne(&v, "L1", "2026-10-19T10:00:00+02:00");
        beende(&v, "L1", "2026-10-19T10:00:00+02:00");
        let z = naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap();
        assert_eq!(z.start, Some(tag("2026-10-19")));
        assert_eq!(z.lage, Some(Planlage::Fertig));
    }

    #[test]
    fn a_broken_start_counts_as_missing_and_hides_nothing_else() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-11-30\nstart: irgendwann\n");
        let z = naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap();
        assert_eq!((z.start, z.tage_bis), (None, 28));
    }

    #[test]
    fn a_start_after_the_date_gives_no_scale_and_no_plan() {
        let (_d, v) = vault();
        fach(&v, "F1", "datum: 2026-11-30\nstart: 2026-12-05\n");
        thema(&v, "F1", "T1");
        lektion(&v, "F1", "T1", "L1", "");
        let z = naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap();
        assert_eq!((z.anteil, z.lage), (None, None));
    }

    #[test]
    fn credit_shows_with_a_key_or_with_spending_and_never_without_both() {
        let (_d, v) = vault();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-02T10:00:00+01:00").unwrap();
        assert_eq!(heute_lage(&v, jetzt, false).unwrap().guthaben, None);
        let mit = heute_lage(&v, jetzt, true).unwrap().guthaben.unwrap();
        assert_eq!(mit.rest_usd, ki::STANDARD_BUDGET_USD);
        ki::setze_budget(&v, 2.5).unwrap();
        let mit = heute_lage(&v, jetzt, true).unwrap().guthaben.unwrap();
        assert_eq!((mit.budget_usd, mit.rest_usd), (2.5, 2.5));
    }

    #[test]
    fn paused_subject_is_skipped_as_next_goal_until_resumed() {
        let (_d, v) = vault();
        v.set_device("pc").unwrap();
        let e4 = crate::Id::new();
        let t3 = crate::Id::new();
        fach(&v, &e4.to_string(), "datum: 2026-11-10\nkurz: E4\n");
        fach(&v, &t3.to_string(), "datum: 2026-12-01\nkurz: T3\n");
        assert_eq!(
            naechstes_ziel(&v, tag("2026-11-01")).unwrap().unwrap().fach,
            e4.to_string()
        );
        crate::pause::pausieren(&v, e4, tag("2026-11-01"), None).unwrap();
        assert_eq!(
            naechstes_ziel(&v, tag("2026-11-01")).unwrap().unwrap().fach,
            t3.to_string()
        );
        crate::pause::fortsetzen(&v, e4, tag("2026-11-02"), None).unwrap();
        assert_eq!(
            naechstes_ziel(&v, tag("2026-11-02")).unwrap().unwrap().fach,
            e4.to_string()
        );
    }

    #[test]
    fn lerntage_across_leap_years_month_year_boundaries_and_extreme_dates() {
        // 2024 is a leap year: Wed 28.02, Thu 29.02, Fri 01.03 = 3.0
        assert_eq!(lerntage(tag("2024-02-28"), tag("2024-03-02")), 3.0);
        // 2025 is not: Fri 28.02 (1.0) + Sat 01.03 (0.5) = 1.5
        assert_eq!(lerntage(tag("2025-02-28"), tag("2025-03-02")), 1.5);
        // Century rule: 2000 has Feb 29 (Mon + Tue = 2.0), 1900 does not (Wed = 1.0)
        assert_eq!(lerntage(tag("2000-02-28"), tag("2000-03-01")), 2.0);
        assert_eq!(lerntage(tag("1900-02-28"), tag("1900-03-01")), 1.0);
        // Year transition: Wed 30.12, Thu 31.12, Fri 01.01, Sat 02.01 = 3.5
        assert_eq!(lerntage(tag("2026-12-30"), tag("2027-01-03")), 3.5);
        assert_eq!(lerntage(tag("2026-12-31"), tag("2026-12-31")), 0.0);

        let riesig = lerntage(NaiveDate::MIN, NaiveDate::MAX);
        assert!(riesig.is_finite() && riesig > 0.0);
        assert_eq!(lerntage(NaiveDate::MAX, NaiveDate::MIN), 0.0);
    }

    #[test]
    fn planlage_handles_zero_days_left_past_dates_and_extreme_bounds() {
        let (start, datum) = (tag("2024-02-01"), tag("2024-02-29"));
        // 0 days remaining (datum == heute)
        assert_eq!(planlage(start, datum, datum, 0, 10), Some(Planlage::Hinten));
        assert_eq!(
            planlage(start, datum, datum, 10, 10),
            Some(Planlage::Fertig)
        );
        // Past exam date (heute > datum)
        assert_eq!(
            planlage(start, datum, tag("2024-03-10"), 0, 10),
            Some(Planlage::Hinten)
        );
        assert_eq!(
            planlage(start, datum, tag("2024-03-10"), 10, 10),
            Some(Planlage::Fertig)
        );
        // Near NaiveDate::MIN: subtracting PUFFER_TAGE must not underflow/panic
        let min_plus_1 = NaiveDate::MIN + Duration::days(1);
        assert_eq!(
            planlage(NaiveDate::MIN, min_plus_1, NaiveDate::MIN, 0, 5),
            Some(Planlage::ImPlan)
        );
        // Extreme span and extreme counts
        assert_eq!(
            planlage(
                NaiveDate::MIN,
                NaiveDate::MAX,
                NaiveDate::MAX,
                0,
                usize::MAX
            ),
            Some(Planlage::Hinten)
        );
        assert_eq!(
            planlage(
                NaiveDate::MIN,
                NaiveDate::MAX,
                NaiveDate::MIN,
                usize::MAX,
                usize::MAX
            ),
            Some(Planlage::Fertig)
        );
        assert_eq!(
            planlage(start, datum, datum, usize::MAX - 1, usize::MAX),
            Some(Planlage::ImPlan)
        );
    }

    #[test]
    fn goals_across_leap_days_year_boundaries_and_zero_limit() {
        let (_d, v) = vault();
        assert!(alle_ziele(&v, tag("2024-02-29"), Some(0))
            .unwrap()
            .is_empty());

        fach(&v, "F1", "datum: 2024-02-29\nstart: 2024-02-01\n");
        fach(&v, "F2", "datum: 2025-02-29\n");
        fach(&v, "F3", "datum: 2027-01-02\n");
        let z = naechstes_ziel(&v, tag("2024-02-29")).unwrap().unwrap();
        assert_eq!(
            (z.fach.as_str(), z.tage_bis, z.anteil),
            ("F1", 0, Some(1.0))
        );

        // Invalid leap date F2 is ignored; year boundary to F3 is exact.
        let jahreswechsel = alle_ziele(&v, tag("2026-12-31"), None).unwrap();
        assert_eq!(jahreswechsel.len(), 1);
        assert_eq!(
            (jahreswechsel[0].fach.as_str(), jahreswechsel[0].tage_bis),
            ("F3", 2)
        );
        assert!(alle_ziele(&v, tag("2026-12-31"), Some(0))
            .unwrap()
            .is_empty());
    }
}
