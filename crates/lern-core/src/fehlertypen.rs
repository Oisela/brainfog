//! Error types remembered from the session logs, and the checks they make
//! mandatory (`docs/PLAN.md` §4, "Passt sich an").
//!
//! A lesson session writes a `fehlertyp` event whenever a wrong answer has a
//! known type (from a Fehlbild, from the checker, or from the learner's one-click
//! answer to „Woran lag's?“), and a `check` event when a step with a mandatory
//! check is finished (`docs/FORMAT.md`, "Sitzungs-Ereignisse"). This module only
//! reads those events: nothing derived is ever stored.
//!
//! The rule: a check of the check bar E/G/V/O becomes mandatory once its error
//! type piles up ([`SCHWELLE`] times within the last [`FENSTER_TAGE`] days) and
//! stays so until it was clean [`SAUBER_NOETIG`] times. There are no statistics
//! views here on purpose; those belong in the weekly review.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Duration, FixedOffset};
use serde_json::Value;

use crate::lektion::{CheckArt, Fehlertyp};
use crate::log::{self, Event};
use crate::Vault;

/// Only events of the last this many days count.
pub const FENSTER_TAGE: i64 = 14;
/// This many errors of a type make its check mandatory.
pub const SCHWELLE: usize = 2;
/// A mandatory check is released after this many clean steps.
pub const SAUBER_NOETIG: usize = 3;

/// The check that catches an error type, if there is one. Faktor/Vorzeichen is
/// caught by V, a unit error by E, a violated range of validity by G (limit
/// cases) and a slip in the maths by O (order of magnitude). Model, concept,
/// reading and time errors have no check of their own.
pub fn check_fuer(typ: Fehlertyp) -> Option<CheckArt> {
    match typ {
        Fehlertyp::Einheit => Some(CheckArt::Einheit),
        Fehlertyp::Gueltigkeit => Some(CheckArt::Grenzfall),
        Fehlertyp::Faktor => Some(CheckArt::Vorzeichen),
        Fehlertyp::Mathe => Some(CheckArt::Groessenordnung),
        Fehlertyp::Modell | Fehlertyp::Konzept | Fehlertyp::Lesen | Fehlertyp::Zeit => None,
    }
}

/// The error type a check watches over (inverse of [`check_fuer`]).
pub fn typ_fuer(check: CheckArt) -> Fehlertyp {
    match check {
        CheckArt::Einheit => Fehlertyp::Einheit,
        CheckArt::Grenzfall => Fehlertyp::Gueltigkeit,
        CheckArt::Vorzeichen => Fehlertyp::Faktor,
        CheckArt::Groessenordnung => Fehlertyp::Mathe,
    }
}

/// German name as the learner reads it (`docs/PLAN.md` §4).
pub fn name(typ: Fehlertyp) -> &'static str {
    match typ {
        Fehlertyp::Modell => "Modell",
        Fehlertyp::Gueltigkeit => "Gültigkeit",
        Fehlertyp::Konzept => "Konzept",
        Fehlertyp::Faktor => "Faktor/Vorzeichen",
        Fehlertyp::Einheit => "Einheit",
        Fehlertyp::Mathe => "Mathe",
        Fehlertyp::Lesen => "Lesen",
        Fehlertyp::Zeit => "Zeit",
    }
}

/// What the logs say right now.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Lage {
    /// `fehlertyp` events per type. Types without events are missing.
    pub anzahl: BTreeMap<Fehlertyp, usize>,
    /// Checks that are mandatory now.
    pub pflicht: BTreeSet<CheckArt>,
}

impl Lage {
    pub fn anzahl(&self, typ: Fehlertyp) -> usize {
        self.anzahl.get(&typ).copied().unwrap_or(0)
    }
}

/// Mandatory state of one check while the events are replayed.
#[derive(Debug, Default, Clone, Copy)]
struct Verlauf {
    fehler: usize,
    pflicht: bool,
    sauber: usize,
}

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// The `typ` of a `fehlertyp` event; `None` for any other event or an unknown type.
pub fn typ_von(e: &Event) -> Option<Fehlertyp> {
    if text(e, "art") != Some("fehlertyp") {
        return None;
    }
    text(e, "typ")?.parse().ok()
}

/// `(check, sauber)` of a `check` event.
fn check_von(e: &Event) -> Option<(CheckArt, bool)> {
    if text(e, "art") != Some("check") {
        return None;
    }
    let art = match text(e, "check")? {
        "E" => CheckArt::Einheit,
        "G" => CheckArt::Grenzfall,
        "V" => CheckArt::Vorzeichen,
        "O" => CheckArt::Groessenordnung,
        _ => return None,
    };
    Some((art, e.get("sauber")?.as_bool()?))
}

/// Counts the error types and replays the mandatory rule over `events` in the
/// given order (oldest first). The caller picks the time window, see
/// [`im_fenster`]; events without `t` (the running session) simply count.
///
/// Per check: every error of its type counts and resets the clean count; at
/// [`SCHWELLE`] errors the check becomes mandatory. While it is mandatory, a
/// clean `check` event counts up, an unclean one starts over; after
/// [`SAUBER_NOETIG`] clean ones it is released and its errors count from zero.
pub fn lage<'a>(events: impl IntoIterator<Item = &'a Event>) -> Lage {
    let mut anzahl: BTreeMap<Fehlertyp, usize> = BTreeMap::new();
    let mut verlauf: BTreeMap<CheckArt, Verlauf> = BTreeMap::new();
    for e in events {
        if let Some(typ) = typ_von(e) {
            *anzahl.entry(typ).or_default() += 1;
            if let Some(check) = check_fuer(typ) {
                let v = verlauf.entry(check).or_default();
                v.fehler += 1;
                v.sauber = 0;
                if v.fehler >= SCHWELLE {
                    v.pflicht = true;
                }
            }
        } else if let Some((check, sauber)) = check_von(e) {
            let v = verlauf.entry(check).or_default();
            if !v.pflicht {
                continue;
            }
            if !sauber {
                v.sauber = 0;
                continue;
            }
            v.sauber += 1;
            if v.sauber >= SAUBER_NOETIG {
                *v = Verlauf::default();
            }
        }
    }
    Lage {
        anzahl,
        pflicht: verlauf
            .into_iter()
            .filter(|(_, v)| v.pflicht)
            .map(|(c, _)| c)
            .collect(),
    }
}

/// The `fehlertyp` and `check` events of the last `tage` days before `jetzt`,
/// in log order. Events without a readable `t` are left out.
pub fn im_fenster(events: &[Event], jetzt: DateTime<FixedOffset>, tage: i64) -> Vec<Event> {
    let ab = jetzt - Duration::days(tage);
    events
        .iter()
        .filter(|e| matches!(text(e, "art"), Some("fehlertyp" | "check")))
        .filter(|e| {
            text(e, "t")
                .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
                .is_some_and(|t| t >= ab)
        })
        .cloned()
        .collect()
}

/// The relevant events of `sitzungen/` in the window of [`FENSTER_TAGE`] days.
pub fn fenster_im_vault(vault: &Vault, jetzt: DateTime<FixedOffset>) -> crate::Result<Vec<Event>> {
    let gelesen = log::read_shared(&vault.path("sitzungen"))?;
    Ok(im_fenster(&gelesen.events, jetzt, FENSTER_TAGE))
}

/// Counts and mandatory checks from the vault's session logs (last
/// [`FENSTER_TAGE`] days).
pub fn lage_im_vault(vault: &Vault, jetzt: DateTime<FixedOffset>) -> crate::Result<Lage> {
    Ok(lage(&fenster_im_vault(vault, jetzt)?))
}

/// The short sentence after an error of a known type, e.g. „Wieder
/// Faktor/Vorzeichen – prüf beim nächsten Mal V.“. `anzahl` counts this error
/// too. A first error without a check of its own needs no sentence: the
/// Fehlbild's question back (if any) says more.
pub fn satz(typ: Fehlertyp, anzahl: usize) -> Option<String> {
    let wieder = anzahl >= 2;
    let check = check_fuer(typ);
    match (wieder, check) {
        (true, Some(c)) => Some(format!(
            "Wieder {} – prüf beim nächsten Mal {}.",
            name(typ),
            c.buchstabe()
        )),
        (false, Some(c)) => Some(format!(
            "{} – prüf beim nächsten Mal {}.",
            name(typ),
            c.buchstabe()
        )),
        (true, None) => Some(format!("Wieder {}.", name(typ))),
        (false, None) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(v: Value) -> Event {
        v.as_object().unwrap().clone()
    }

    fn fehler(typ: &str) -> Event {
        ev(json!({"art": "fehlertyp", "typ": typ, "quelle": "frage"}))
    }

    fn check(c: &str, sauber: bool) -> Event {
        ev(json!({"art": "check", "check": c, "sauber": sauber}))
    }

    #[test]
    fn counts_per_type_and_ignores_other_events() {
        let events = [
            fehler("faktor"),
            fehler("konzept"),
            ev(json!({"art": "versuch", "ergebnis": "falsch"})),
            fehler("faktor"),
            fehler("unbekannt"),
        ];
        let l = lage(&events);
        assert_eq!(l.anzahl(Fehlertyp::Faktor), 2);
        assert_eq!(l.anzahl(Fehlertyp::Konzept), 1);
        assert_eq!(l.anzahl(Fehlertyp::Einheit), 0);
        assert_eq!(l.anzahl.len(), 2);
    }

    #[test]
    fn check_becomes_mandatory_at_the_threshold() {
        assert!(lage(&[fehler("faktor")]).pflicht.is_empty());
        let l = lage(&[fehler("faktor"), fehler("faktor")]);
        assert_eq!(l.pflicht, BTreeSet::from([CheckArt::Vorzeichen]));
        // Types without a check never make one mandatory.
        assert!(
            lage(&[fehler("konzept"), fehler("konzept"), fehler("konzept")])
                .pflicht
                .is_empty()
        );
    }

    #[test]
    fn mandatory_until_three_clean_in_a_row() {
        let mut events = vec![fehler("einheit"), fehler("einheit")];
        events.push(check("E", true));
        events.push(check("E", true));
        assert!(lage(&events).pflicht.contains(&CheckArt::Einheit));
        // An unclean one starts the count over.
        events.push(check("E", false));
        events.push(check("E", true));
        events.push(check("E", true));
        assert!(lage(&events).pflicht.contains(&CheckArt::Einheit));
        events.push(check("E", true));
        assert!(lage(&events).pflicht.is_empty());
        // After the release one error is not enough again.
        events.push(fehler("einheit"));
        assert!(lage(&events).pflicht.is_empty());
        events.push(fehler("einheit"));
        assert!(lage(&events).pflicht.contains(&CheckArt::Einheit));
    }

    #[test]
    fn clean_checks_before_the_obligation_do_not_count() {
        let events = [
            check("V", true),
            check("V", true),
            check("V", true),
            fehler("faktor"),
            fehler("faktor"),
            check("V", true),
        ];
        assert!(lage(&events).pflicht.contains(&CheckArt::Vorzeichen));
    }

    #[test]
    fn a_new_error_resets_the_clean_count() {
        let events = [
            fehler("mathe"),
            fehler("mathe"),
            check("O", true),
            check("O", true),
            fehler("mathe"),
            check("O", true),
        ];
        assert!(lage(&events).pflicht.contains(&CheckArt::Groessenordnung));
    }

    #[test]
    fn window_keeps_recent_relevant_events() {
        let jetzt = DateTime::parse_from_rfc3339("2026-11-20T12:00:00+01:00").unwrap();
        let mit_t = |mut e: Event, t: &str| {
            e.insert("t".into(), t.into());
            e
        };
        let events = [
            mit_t(fehler("faktor"), "2026-11-01T12:00:00+01:00"),
            mit_t(fehler("faktor"), "2026-11-10T12:00:00+01:00"),
            mit_t(
                ev(json!({"art": "versuch", "ergebnis": "falsch"})),
                "2026-11-19T12:00:00+01:00",
            ),
            mit_t(check("V", true), "2026-11-19T13:00:00+01:00"),
            fehler("faktor"),
        ];
        let f = im_fenster(&events, jetzt, FENSTER_TAGE);
        assert_eq!(f.len(), 2);
        assert_eq!(lage(&f).anzahl(Fehlertyp::Faktor), 1);
    }

    #[test]
    fn sentence_names_the_type_and_its_check() {
        assert_eq!(
            satz(Fehlertyp::Faktor, 2).as_deref(),
            Some("Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V.")
        );
        assert_eq!(
            satz(Fehlertyp::Einheit, 1).as_deref(),
            Some("Einheit – prüf beim nächsten Mal E.")
        );
        assert_eq!(
            satz(Fehlertyp::Konzept, 3).as_deref(),
            Some("Wieder Konzept.")
        );
        assert_eq!(satz(Fehlertyp::Konzept, 1), None);
    }

    #[test]
    fn checks_and_types_map_both_ways() {
        for c in [
            CheckArt::Einheit,
            CheckArt::Grenzfall,
            CheckArt::Vorzeichen,
            CheckArt::Groessenordnung,
        ] {
            assert_eq!(check_fuer(typ_fuer(c)), Some(c));
        }
    }
}
