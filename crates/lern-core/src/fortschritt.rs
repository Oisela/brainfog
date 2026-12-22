//! Stages C -> H -> A?/A per method or task family, computed from the `fortschritt/` logs.
//!
//! Stages are achievements: they only ever go up. A failed stress test (Belastungsprobe)
//! is information, never a demotion. Nothing here is stored; call [`stand`] again after
//! every new event. Time comes from the events, never from the clock, so the result is
//! reproducible and independent of the order of files or devices.

use std::collections::BTreeMap;
use std::str::FromStr;

use chrono::{DateTime, Days, FixedOffset, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::vault::Vault;

type Time = DateTime<FixedOffset>;

const LOG_DIR: &str = "fortschritt";

/// Variants are ordered by rank, so `Ord` means "higher stage".
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Stufe.ts"))]
pub enum Stufe {
    C,
    H,
    #[serde(rename = "A?")]
    AVorlaeufig,
    A,
}

impl Stufe {
    pub fn as_str(self) -> &'static str {
        match self {
            Stufe::C => "C",
            Stufe::H => "H",
            Stufe::AVorlaeufig => "A?",
            Stufe::A => "A",
        }
    }
}

impl FromStr for Stufe {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self> {
        match s {
            "C" => Ok(Stufe::C),
            "H" => Ok(Stufe::H),
            "A?" => Ok(Stufe::AVorlaeufig),
            "A" => Ok(Stufe::A),
            other => Err(Error::InvalidEvent(format!("unknown stufe {other:?}"))),
        }
    }
}

/// Minimum distance in calendar days between "A?" and the stress test that may confirm it.
/// Derivations need three days; only the caller knows which object is one.
///
/// Calendar days, not 24 hours: what matters is a night's sleep in between, so "A?" at
/// 20:15 and a test at 19:00 the next day counts. DST shifts are deliberately ignored.
pub fn standard_abstand(_objekt: &str) -> u32 {
    1
}

/// 00:00 of the calendar day `tage` after the day of `t`, in the offset of `t`.
fn faellig_ab(t: Time, tage: u32) -> Time {
    let midnight = t
        .date_naive()
        .checked_add_days(Days::new(u64::from(tage)))
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .and_then(|dt| dt.and_local_timezone(*t.offset()).single());
    // Only overflows at the end of the representable date range; "never due" is fine there.
    midnight.unwrap_or(DateTime::<Utc>::MAX_UTC.fixed_offset())
}

/// Derived state of one object. Only objects with at least one `stufe` event have one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stand {
    pub stufe: Stufe,
    /// Since when the current stage holds.
    pub erreicht: Time,
    /// When "A?" was first reported; kept after confirmation. `None` if A was set
    /// directly without passing through "A?".
    pub a_vorlaeufig_seit: Option<Time>,
    pub proben_bestanden: u32,
    pub proben_nicht_bestanden: u32,
    pub letzte_probe: Option<(Time, bool)>,
    /// Earliest time a stress test can count: 00:00 of the calendar day `n` days after
    /// `a_vorlaeufig_seit` (in its offset), pushed back after every failed test to the day of
    /// that test plus `n` (in its offset). For "A": only set after a failed test, as a
    /// suggestion to try again, and cleared by the next passed test.
    pub probe_faellig_ab: Option<Time>,
}

/// A real promotion; the basis for "topic moves up to A".
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Uebergang {
    pub t: Time,
    pub objekt: String,
    /// `None` for the first stage ever reported for the object.
    pub von: Option<Stufe>,
    pub nach: Stufe,
}

/// Stage distribution over a set of objects (a topic or a subject).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Verteilung.ts"))]
pub struct Verteilung {
    pub c: usize,
    pub h: usize,
    pub a_vorlaeufig: usize,
    pub a: usize,
    /// Objects without any stage event.
    pub offen: usize,
}

impl Verteilung {
    pub fn gesamt(&self) -> usize {
        self.c
            .saturating_add(self.h)
            .saturating_add(self.a_vorlaeufig)
            .saturating_add(self.a)
            .saturating_add(self.offen)
    }
}

enum Kind {
    Stufe(Stufe),
    Probe(bool),
}

struct Item {
    t: Time,
    objekt: String,
    kind: Kind,
}

/// Broken or unrelated events are skipped, not errors. Sorted by time, because the order in
/// the slice is not meaningful. Events with equal time (timestamps have second resolution)
/// get a fixed order too, so file order never matters: stage events by rank first, then
/// failed tests, then passed ones.
fn parse(events: &[Event]) -> Vec<Item> {
    let mut items: Vec<Item> = events.iter().filter_map(parse_one).collect();
    items.sort_by_key(|i| {
        let tie = match i.kind {
            Kind::Stufe(s) => (0, s as u8),
            Kind::Probe(bestanden) => (1, u8::from(bestanden)),
        };
        (i.t, tie)
    });
    items
}

fn parse_one(event: &Event) -> Option<Item> {
    let t = DateTime::parse_from_rfc3339(event.get("t")?.as_str()?).ok()?;
    let objekt = event.get("objekt")?.as_str()?.to_string();
    if objekt.is_empty() {
        return None;
    }
    let kind = match event.get("art")?.as_str()? {
        "stufe" => Kind::Stufe(event.get("stufe")?.as_str()?.parse().ok()?),
        "belastungsprobe" => Kind::Probe(event.get("bestanden").and_then(Value::as_bool)?),
        _ => return None,
    };
    Some(Item { t, objekt, kind })
}

fn fold(
    events: &[Event],
    mindestabstand: impl Fn(&str) -> u32,
    mut on_transition: impl FnMut(Uebergang),
) -> BTreeMap<String, Stand> {
    let mut out: BTreeMap<String, Stand> = BTreeMap::new();
    for Item { t, objekt, kind } in parse(events) {
        match kind {
            Kind::Stufe(neu) => {
                let von = out.get(&objekt).map(|s| s.stufe);
                if von.is_some_and(|v| neu <= v) {
                    continue; // stages never go down, repeating one changes nothing
                }
                let abstand = mindestabstand(&objekt);
                let stand = out.entry(objekt.clone()).or_insert_with(|| Stand {
                    stufe: neu,
                    erreicht: t,
                    a_vorlaeufig_seit: None,
                    proben_bestanden: 0,
                    proben_nicht_bestanden: 0,
                    letzte_probe: None,
                    probe_faellig_ab: None,
                });
                stand.stufe = neu;
                stand.erreicht = t;
                if neu == Stufe::AVorlaeufig {
                    stand.a_vorlaeufig_seit = Some(t);
                    stand.probe_faellig_ab = Some(faellig_ab(t, abstand));
                } else if neu == Stufe::A {
                    stand.probe_faellig_ab = None;
                }
                on_transition(Uebergang {
                    t,
                    objekt,
                    von,
                    nach: neu,
                });
            }
            Kind::Probe(bestanden) => {
                // A test for an object that never reported a stage has nothing to attach to.
                let Some(stand) = out.get_mut(&objekt) else {
                    continue;
                };
                let abstand = mindestabstand(&objekt);
                stand.letzte_probe = Some((t, bestanden));
                if !bestanden {
                    stand.proben_nicht_bestanden = stand.proben_nicht_bestanden.saturating_add(1);
                    if stand.stufe >= Stufe::AVorlaeufig {
                        let neu = faellig_ab(t, abstand);
                        // Mixed offsets could otherwise move the due time backwards.
                        stand.probe_faellig_ab =
                            Some(stand.probe_faellig_ab.map_or(neu, |f| f.max(neu)));
                    }
                    continue;
                }
                stand.proben_bestanden = stand.proben_bestanden.saturating_add(1);
                match stand.stufe {
                    Stufe::AVorlaeufig => {
                        // A test before the due time (also one pushed back by a failure)
                        // is information only.
                        let reif = stand.probe_faellig_ab.is_some_and(|f| t >= f);
                        if reif {
                            stand.stufe = Stufe::A;
                            stand.erreicht = t;
                            stand.probe_faellig_ab = None;
                            on_transition(Uebergang {
                                t,
                                objekt,
                                von: Some(Stufe::AVorlaeufig),
                                nach: Stufe::A,
                            });
                        }
                    }
                    Stufe::A => stand.probe_faellig_ab = None,
                    Stufe::C | Stufe::H => {}
                }
            }
        }
    }
    out
}

/// Current stage of every object that has a `stufe` event.
/// `mindestabstand(objekt)`: calendar days after "A?" before a passed test may confirm A.
pub fn stand(events: &[Event], mindestabstand: impl Fn(&str) -> u32) -> BTreeMap<String, Stand> {
    fold(events, mindestabstand, |_| {})
}

/// All real promotions in time order. Repeated or lower `stufe` events and tests that
/// confirm nothing are not promotions.
pub fn uebergaenge(events: &[Event], mindestabstand: impl Fn(&str) -> u32) -> Vec<Uebergang> {
    let mut out = Vec::new();
    fold(events, mindestabstand, |u| out.push(u));
    out
}

/// Counts the stage of each given object; objects without a stand count as `offen`.
pub fn verteilung<'a>(
    stand: &BTreeMap<String, Stand>,
    objekte: impl IntoIterator<Item = &'a str>,
) -> Verteilung {
    let mut v = Verteilung::default();
    for objekt in objekte {
        match stand.get(objekt).map(|s| s.stufe) {
            Some(Stufe::C) => v.c += 1,
            Some(Stufe::H) => v.h += 1,
            Some(Stufe::AVorlaeufig) => v.a_vorlaeufig += 1,
            Some(Stufe::A) => v.a += 1,
            None => v.offen += 1,
        }
    }
    v
}

fn append(vault: &Vault, event: Value) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let Value::Object(event) = event else {
        unreachable!("event literals are objects");
    };
    log::append(&vault.path(LOG_DIR), &device, event)?;
    Ok(())
}

/// Appends a `stufe` event dated now.
pub fn melde_stufe(vault: &Vault, objekt: &str, stufe: Stufe, grund: &str) -> Result<()> {
    append(
        vault,
        serde_json::json!({
            "art": "stufe",
            "objekt": objekt,
            "stufe": stufe.as_str(),
            "grund": grund,
        }),
    )
}

/// Appends an `einstufung` event dated now (`docs/format/einstufung.md`).
pub fn melde_einstufung(
    vault: &Vault,
    objekt: &str,
    thema: &str,
    ergebnis: &str,
    geprueft: bool,
) -> Result<()> {
    append(
        vault,
        serde_json::json!({
            "art": "einstufung",
            "objekt": objekt,
            "thema": thema,
            "ergebnis": ergebnis,
            "geprueft": geprueft,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn t(s: &str) -> Time {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn ev(v: Value) -> Event {
        v.as_object().unwrap().clone()
    }

    fn stufe(at: &str, objekt: &str, stufe: &str) -> Event {
        ev(json!({"art": "stufe", "t": at, "objekt": objekt, "stufe": stufe, "grund": "test"}))
    }

    fn probe(at: &str, objekt: &str, bestanden: bool) -> Event {
        ev(json!({"art": "belastungsprobe", "t": at, "objekt": objekt, "bestanden": bestanden}))
    }

    const D1: &str = "2026-11-01T10:00:00+01:00";
    const D1_NIGHT: &str = "2026-11-01T23:59:00+01:00";
    const N2: &str = "2026-11-02T00:00:00+01:00";
    const N3: &str = "2026-11-03T00:00:00+01:00";
    const N4: &str = "2026-11-04T00:00:00+01:00";
    const D2: &str = "2026-11-02T10:00:00+01:00";
    const D3: &str = "2026-11-03T10:00:00+01:00";
    const D4: &str = "2026-11-04T10:00:00+01:00";
    const D5: &str = "2026-11-05T10:00:00+01:00";

    fn one(events: &[Event]) -> Stand {
        stand(events, standard_abstand).remove("m").unwrap()
    }

    #[test]
    fn stufe_order_names_and_parsing() {
        assert!(Stufe::C < Stufe::H);
        assert!(Stufe::H < Stufe::AVorlaeufig);
        assert!(Stufe::AVorlaeufig < Stufe::A);
        for s in [Stufe::C, Stufe::H, Stufe::AVorlaeufig, Stufe::A] {
            assert_eq!(s.as_str().parse::<Stufe>().unwrap(), s);
            assert_eq!(serde_json::to_value(s).unwrap(), json!(s.as_str()));
            assert_eq!(
                serde_json::from_value::<Stufe>(json!(s.as_str())).unwrap(),
                s
            );
        }
        assert!("B".parse::<Stufe>().is_err());
        assert!("a".parse::<Stufe>().is_err());
    }

    #[test]
    fn raises_c_h_a_vorlaeufig() {
        let events = [
            stufe(D1, "m", "C"),
            stufe(D2, "m", "H"),
            stufe(D3, "m", "A?"),
        ];
        let s = one(&events);
        assert_eq!(s.stufe, Stufe::AVorlaeufig);
        assert_eq!(s.erreicht, t(D3));
        assert_eq!(s.a_vorlaeufig_seit, Some(t(D3)));
        assert_eq!(s.probe_faellig_ab, Some(t(N4)));
        assert_eq!(one(&events[..2]).stufe, Stufe::H);
        assert_eq!(one(&events[..2]).probe_faellig_ab, None);
    }

    #[test]
    fn lower_or_equal_stage_changes_nothing() {
        let before = [stufe(D1, "m", "C"), stufe(D2, "m", "A?")];
        let mut after = before.to_vec();
        after.push(stufe(D3, "m", "C"));
        after.push(stufe(D4, "m", "H"));
        after.push(stufe(D5, "m", "A?"));
        assert_eq!(one(&after), one(&before));
    }

    #[test]
    fn probe_too_early_does_not_promote() {
        let events = [stufe(D1, "m", "A?"), probe(D1_NIGHT, "m", true)];
        let s = one(&events);
        assert_eq!(s.stufe, Stufe::AVorlaeufig);
        assert_eq!(s.proben_bestanden, 1);
        assert_eq!(s.letzte_probe, Some((t(D1_NIGHT), true)));
        assert_eq!(s.probe_faellig_ab, Some(t(N2)));
    }

    #[test]
    fn probe_after_one_day_promotes_to_a() {
        let events = [stufe(D1, "m", "A?"), probe(D2, "m", true)];
        let s = one(&events);
        assert_eq!(s.stufe, Stufe::A);
        assert_eq!(s.erreicht, t(D2));
        assert_eq!(s.a_vorlaeufig_seit, Some(t(D1)));
        assert_eq!(s.probe_faellig_ab, None);
    }

    #[test]
    fn closure_sets_distance_per_object() {
        let abstand = |o: &str| {
            if o == "herleitung" {
                3
            } else {
                standard_abstand(o)
            }
        };
        let events = [
            stufe(D1, "herleitung", "A?"),
            stufe(D1, "rechnen", "A?"),
            probe(D3, "herleitung", true),
            probe(D3, "rechnen", true),
        ];
        let st = stand(&events, abstand);
        assert_eq!(st["herleitung"].stufe, Stufe::AVorlaeufig);
        assert_eq!(st["herleitung"].probe_faellig_ab, Some(t(N4)));
        assert_eq!(st["rechnen"].stufe, Stufe::A);

        let mut later = events.to_vec();
        later.push(probe(D4, "herleitung", true));
        assert_eq!(stand(&later, abstand)["herleitung"].stufe, Stufe::A);
    }

    #[test]
    fn failing_at_a_vorlaeufig_keeps_stage_and_pushes_due_time() {
        let events = [stufe(D1, "m", "A?"), probe(D2, "m", false)];
        let s = one(&events);
        assert_eq!(s.stufe, Stufe::AVorlaeufig);
        assert_eq!(s.proben_nicht_bestanden, 1);
        assert_eq!(s.letzte_probe, Some((t(D2), false)));
        assert_eq!(s.probe_faellig_ab, Some(t(N3)));

        // A later pass confirms A.
        let mut more = events.to_vec();
        more.push(probe(D3, "m", true));
        let s = one(&more);
        assert_eq!(s.stufe, Stufe::A);
        assert_eq!((s.proben_bestanden, s.proben_nicht_bestanden), (1, 1));
    }

    #[test]
    fn failing_at_a_keeps_stage_and_suggests_retry() {
        let events = [
            stufe(D1, "m", "A?"),
            probe(D2, "m", true),
            probe(D3, "m", false),
        ];
        let s = one(&events);
        assert_eq!(s.stufe, Stufe::A);
        assert_eq!(s.erreicht, t(D2));
        assert_eq!(s.proben_nicht_bestanden, 1);
        assert_eq!(s.probe_faellig_ab, Some(t(N4)));

        let mut more = events.to_vec();
        more.push(probe(D5, "m", true));
        let s = one(&more);
        assert_eq!(s.stufe, Stufe::A);
        assert_eq!(s.probe_faellig_ab, None);
    }

    #[test]
    fn pass_shortly_after_a_failure_keeps_a_vorlaeufig() {
        let fail = "2026-11-02T10:00:00+01:00";
        let soon = "2026-11-02T11:00:00+01:00";
        let events = [
            stufe(D1, "m", "A?"),
            probe(fail, "m", false),
            probe(soon, "m", true),
        ];
        let s = one(&events);
        assert_eq!(s.stufe, Stufe::AVorlaeufig);
        assert_eq!(s.proben_bestanden, 1);
        assert_eq!(s.probe_faellig_ab, Some(t(N3)));
        assert!(uebergaenge(&events, standard_abstand)
            .iter()
            .all(|u| u.nach != Stufe::A));

        // Once the pushed-back day has come, a pass confirms.
        let mut later = events.to_vec();
        later.push(probe(D3, "m", true));
        assert_eq!(one(&later).stufe, Stufe::A);
    }

    #[test]
    fn distance_counts_calendar_days_not_hours() {
        // Evening to next evening is less than 24 h apart, but there was a night between.
        let a = "2026-11-01T20:15:00+01:00";
        let next_evening = "2026-11-02T19:00:00+01:00";
        let same_day = "2026-11-01T23:59:00+01:00";
        assert_eq!(
            one(&[stufe(a, "m", "A?"), probe(next_evening, "m", true)]).stufe,
            Stufe::A
        );
        let s = one(&[stufe(a, "m", "A?"), probe(same_day, "m", true)]);
        assert_eq!(s.stufe, Stufe::AVorlaeufig);
        assert_eq!(s.probe_faellig_ab, Some(t(N2)));
        // Three days: the third midnight after the day of "A?" is the earliest.
        let three = |_: &str| 3;
        let day3_late = "2026-11-03T23:59:00+01:00";
        let day4_early = "2026-11-04T00:01:00+01:00";
        assert_eq!(
            stand(&[stufe(a, "m", "A?"), probe(day3_late, "m", true)], three)["m"].stufe,
            Stufe::AVorlaeufig
        );
        assert_eq!(
            stand(&[stufe(a, "m", "A?"), probe(day4_early, "m", true)], three)["m"].stufe,
            Stufe::A
        );
    }

    #[test]
    fn mixed_offsets_compare_as_instants() {
        // Due time is midnight in the offset of "A?" (+01:00) = 2026-11-01T23:00Z.
        let a = "2026-11-01T10:00:00+01:00";
        assert_eq!(
            one(&[stufe(a, "m", "A?")]).probe_faellig_ab,
            Some(t("2026-11-01T23:00:00Z"))
        );
        for (probe_at, expect) in [
            ("2026-11-01T22:59:00Z", Stufe::AVorlaeufig),
            ("2026-11-01T23:00:00Z", Stufe::A),
            ("2026-11-02T00:59:00+02:00", Stufe::AVorlaeufig),
            ("2026-11-02T01:00:00+02:00", Stufe::A),
        ] {
            let got = one(&[stufe(a, "m", "A?"), probe(probe_at, "m", true)]).stufe;
            assert_eq!(got, expect, "{probe_at}");
        }
        // A failure in another offset pushes to midnight of the test's own day in its offset.
        let fail = "2026-11-02T10:00:00+02:00";
        let s = one(&[stufe(a, "m", "A?"), probe(fail, "m", false)]);
        assert_eq!(s.probe_faellig_ab, Some(t("2026-11-03T00:00:00+02:00")));
        // A failure whose own midnight lies earlier (22:00Z) must not pull the due time forward.
        let early_fail = "2026-11-01T23:30:00+02:00";
        let s = one(&[stufe(a, "m", "A?"), probe(early_fail, "m", false)]);
        assert_eq!(s.probe_faellig_ab, Some(t("2026-11-01T23:00:00Z")));
    }

    #[test]
    fn equal_timestamps_are_ordered_deterministically() {
        // Same second: stages first (by rank), then failed, then passed tests.
        let base = vec![
            stufe(D1, "m", "C"),
            stufe(D2, "m", "A?"),
            stufe(D2, "m", "H"),
            probe(D2, "m", true),
            probe(D2, "m", false),
        ];
        let mut reversed = base.clone();
        reversed.reverse();
        let mut rotated = base.clone();
        rotated.rotate_left(2);
        let want = stand(&base, standard_abstand);
        let want_u = uebergaenge(&base, standard_abstand);
        for other in [&reversed, &rotated] {
            assert_eq!(stand(other, standard_abstand), want);
            assert_eq!(uebergaenge(other, standard_abstand), want_u);
        }
        let nach: Vec<_> = want_u.iter().map(|u| u.nach).collect();
        assert_eq!(nach, [Stufe::C, Stufe::H, Stufe::AVorlaeufig]);
        // A test on the day of "A?" cannot confirm, whatever the file order.
        let s = &want["m"];
        assert_eq!(s.stufe, Stufe::AVorlaeufig);
        assert_eq!((s.proben_bestanden, s.proben_nicht_bestanden), (1, 1));
        assert_eq!(s.letzte_probe, Some((t(D2), true)));
    }

    #[test]
    fn failing_below_a_vorlaeufig_only_counts() {
        let s = one(&[
            stufe(D1, "m", "H"),
            probe(D2, "m", false),
            probe(D3, "m", true),
        ]);
        assert_eq!(s.stufe, Stufe::H);
        assert_eq!((s.proben_bestanden, s.proben_nicht_bestanden), (1, 1));
        assert_eq!(s.probe_faellig_ab, None);
    }

    #[test]
    fn explicit_a_confirms_manually() {
        let s = one(&[stufe(D1, "m", "A?"), stufe(D2, "m", "A")]);
        assert_eq!(s.stufe, Stufe::A);
        assert_eq!(s.probe_faellig_ab, None);
        let direct = one(&[stufe(D1, "m", "A")]);
        assert_eq!(direct.stufe, Stufe::A);
        assert_eq!(direct.a_vorlaeufig_seit, None);
    }

    #[test]
    fn probe_without_a_vorlaeufig_never_changes_stage() {
        let s = one(&[stufe(D1, "m", "C"), probe(D3, "m", true)]);
        assert_eq!(s.stufe, Stufe::C);
        assert_eq!(s.proben_bestanden, 1);
        // A test before any stage event has no stand to count on.
        assert!(stand(&[probe(D1, "m", true)], standard_abstand).is_empty());
    }

    #[test]
    fn slice_order_does_not_matter() {
        let ordered = vec![
            stufe(D1, "m", "C"),
            stufe(D2, "m", "A?"),
            probe(D3, "m", false),
            probe(D4, "m", true),
        ];
        let mut shuffled = ordered.clone();
        shuffled.reverse();
        shuffled.swap(0, 2);
        assert_eq!(
            stand(&shuffled, standard_abstand),
            stand(&ordered, standard_abstand)
        );
        assert_eq!(
            uebergaenge(&shuffled, standard_abstand),
            uebergaenge(&ordered, standard_abstand)
        );
        assert_eq!(one(&ordered).stufe, Stufe::A);
    }

    #[test]
    fn other_and_broken_events_are_ignored() {
        let valid = [stufe(D1, "m", "H")];
        let mut events = valid.to_vec();
        events.extend([
            ev(json!({"art": "review", "t": D2, "objekt": "m", "stufe": "A"})),
            ev(json!({"art": "stufe", "t": "gestern", "objekt": "m", "stufe": "A"})),
            ev(json!({"art": "stufe", "objekt": "m", "stufe": "A"})),
            ev(json!({"art": "stufe", "t": D2, "stufe": "A"})),
            ev(json!({"art": "stufe", "t": D2, "objekt": "", "stufe": "A"})),
            ev(json!({"art": "stufe", "t": D2, "objekt": 7, "stufe": "A"})),
            ev(json!({"art": "stufe", "t": D2, "objekt": "m", "stufe": "S"})),
            ev(json!({"art": "stufe", "t": D2, "objekt": "m"})),
            ev(json!({"art": "belastungsprobe", "t": D2, "objekt": "m", "bestanden": "ja"})),
            ev(json!({"art": "belastungsprobe", "t": D2, "objekt": "m"})),
            ev(json!({"t": D2, "objekt": "m", "stufe": "A"})),
        ]);
        assert_eq!(
            stand(&events, standard_abstand),
            stand(&valid, standard_abstand)
        );
        assert_eq!(uebergaenge(&events, standard_abstand).len(), 1);
    }

    #[test]
    fn transitions_contain_only_promotions() {
        let events = [
            stufe(D1, "m", "C"),
            stufe(D1, "m", "C"),
            stufe(D2, "m", "H"),
            stufe(D2, "m", "C"),
            stufe(D2, "n", "A?"),
            probe(D2, "n", true),
            probe(D3, "n", true),
            probe(D4, "n", false),
            stufe(D5, "m", "A?"),
        ];
        let got = uebergaenge(&events, standard_abstand);
        let expect = |at: &str, o: &str, von, nach| Uebergang {
            t: t(at),
            objekt: o.into(),
            von,
            nach,
        };
        assert_eq!(
            got,
            vec![
                expect(D1, "m", None, Stufe::C),
                expect(D2, "m", Some(Stufe::C), Stufe::H),
                expect(D2, "n", None, Stufe::AVorlaeufig),
                expect(D3, "n", Some(Stufe::AVorlaeufig), Stufe::A),
                expect(D5, "m", Some(Stufe::H), Stufe::AVorlaeufig),
            ]
        );
    }

    #[test]
    fn distribution_counts_open_objects() {
        let events = [
            stufe(D1, "c", "C"),
            stufe(D1, "h", "H"),
            stufe(D1, "av", "A?"),
            stufe(D1, "a", "A"),
            stufe(D1, "elsewhere", "A"),
        ];
        let st = stand(&events, standard_abstand);
        let v = verteilung(&st, ["c", "h", "av", "a", "neu", "noch-eins"]);
        assert_eq!(
            v,
            Verteilung {
                c: 1,
                h: 1,
                a_vorlaeufig: 1,
                a: 1,
                offen: 2
            }
        );
        assert_eq!(v.gesamt(), 6);
        assert_eq!(verteilung(&st, []), Verteilung::default());
    }

    #[test]
    fn roundtrip_through_vault_logs() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        assert!(matches!(
            melde_stufe(&vault, "m", Stufe::C, "x"),
            Err(Error::NoDevice)
        ));
        vault.set_device("pc").unwrap();

        melde_stufe(&vault, "m", Stufe::C, "erste Aufgabe").unwrap();
        melde_stufe(&vault, "m", Stufe::H, "mit Hinweis").unwrap();
        melde_stufe(&vault, "m", Stufe::AVorlaeufig, "ohne Hinweis").unwrap();
        append(
            &vault,
            json!({"art": "belastungsprobe", "objekt": "m", "bestanden": false}),
        )
        .unwrap();
        melde_stufe(&vault, "n", Stufe::A, "bestätigt").unwrap();

        let read = log::read_all(&vault.path("fortschritt")).unwrap();
        assert_eq!(read.events.len(), 5);
        assert!(read.skipped.is_empty());
        let st = stand(&read.events, standard_abstand);
        assert_eq!(st["m"].stufe, Stufe::AVorlaeufig);
        assert_eq!(st["m"].proben_nicht_bestanden, 1);
        assert!(st["m"].probe_faellig_ab.is_some());
        assert_eq!(st["n"].stufe, Stufe::A);
        assert_eq!(read.events[0]["grund"], "erste Aufgabe");
    }

    #[test]
    fn empty_events_and_empty_objects_return_zero_state() {
        let st = stand(&[], standard_abstand);
        assert!(st.is_empty());
        assert!(uebergaenge(&[], standard_abstand).is_empty());

        let v_leer = verteilung(&st, []);
        assert_eq!(v_leer, Verteilung::default());
        assert_eq!(v_leer.gesamt(), 0);

        let v_offen = verteilung(&st, ["a", "b"]);
        assert_eq!(v_offen.offen, 2);
        assert_eq!(v_offen.gesamt(), 2);
    }

    #[test]
    fn extreme_counts_and_due_dates_never_panic() {
        let voll = Verteilung {
            c: usize::MAX,
            h: 1,
            a_vorlaeufig: 2,
            a: 3,
            offen: 4,
        };
        assert_eq!(voll.gesamt(), usize::MAX);

        let events = [
            stufe(D1, "zero", "A?"),
            probe(D1, "zero", true),
            stufe(D1, "max", "A?"),
            probe(D5, "max", true),
        ];
        let st = stand(&events, |o| if o == "zero" { 0 } else { u32::MAX });
        assert_eq!(st["zero"].stufe, Stufe::A);
        assert_eq!(st["max"].stufe, Stufe::AVorlaeufig);
        assert_eq!(
            st["max"].probe_faellig_ab,
            Some(DateTime::<Utc>::MAX_UTC.fixed_offset())
        );

        let max_due = faellig_ab(DateTime::<Utc>::MAX_UTC.fixed_offset(), 1);
        assert_eq!(max_due, DateTime::<Utc>::MAX_UTC.fixed_offset());
    }

    #[test]
    fn mixed_broken_and_valid_events_stay_deterministic() {
        let events = [
            ev(json!({"art": "stufe", "t": "NaN", "objekt": "x", "stufe": "A"})),
            ev(json!({"art": "stufe", "t": D1, "objekt": null, "stufe": "A"})),
            ev(json!({"art": "belastungsprobe", "t": D1, "objekt": "m", "bestanden": null})),
            stufe(D1, "m", "C"),
            ev(json!({"art": "stufe", "t": D2, "objekt": "m", "stufe": 42})),
            stufe(D2, "m", "H"),
            probe(D3, "m", true),
            ev(json!({"art": "unbekannt", "t": D4, "objekt": "m"})),
        ];
        let st = stand(&events, standard_abstand);
        assert_eq!(st.len(), 1);
        assert_eq!(st["m"].stufe, Stufe::H);
        assert_eq!(st["m"].proben_bestanden, 1);
        let v = verteilung(&st, ["m", "fehlt"]);
        assert_eq!(v.h, 1);
        assert_eq!(v.offen, 1);
        assert_eq!(v.gesamt(), 2);
    }
}
