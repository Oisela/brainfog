//! Check-in and check-out lines in `journal/` (`docs/format/checkin.md`). The rules for when they
//! come and what they offer live in `heute`; here are only the lines.

use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat};
use serde_json::Value;

use crate::error::{Error, Result};
use crate::heute::{self, ART_CHECKOUT, MAX_SATZ_ZEICHEN};
use crate::log::{self, Event};
use crate::{Id, Vault};

/// `{art:"checkin", tag, punkte}`.
pub const ART_CHECKIN: &str = "checkin";

/// The morning check-in: the learning day and the points chosen for it (IDs of plan posten,
/// to-dos or sheets), in the chosen order.
#[derive(Debug, Clone, PartialEq)]
pub struct Checkin {
    pub tag: NaiveDate,
    pub punkte: Vec<Id>,
}

/// The evening check-out. Lines from 0.8.7 have only `satz` (answer to "Was war verwirrend?");
/// their day is the learning day of `t`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Checkout {
    pub tag: NaiveDate,
    /// "Willst du dir etwas vormerken?"
    pub notiz: Option<String>,
    /// Points done that day, as the check-out showed them.
    pub geschafft: Vec<Id>,
    /// Points planned for the next learning day.
    pub morgen: Vec<Id>,
    /// Only in lines from 0.8.7.
    pub satz: Option<String>,
}

pub fn checkin_schreiben(vault: &Vault, c: &Checkin) -> Result<()> {
    checkin_schreiben_am(vault, c, None)
}

pub(crate) fn checkin_schreiben_am(
    vault: &Vault,
    c: &Checkin,
    jetzt: Option<DateTime<FixedOffset>>,
) -> Result<()> {
    let mut e = Event::new();
    e.insert("art".into(), ART_CHECKIN.into());
    if let Some(t) = jetzt {
        e.insert(
            "t".into(),
            t.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
        );
    }
    e.insert("tag".into(), c.tag.to_string().into());
    e.insert("punkte".into(), ids(&c.punkte));
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// Writes a check-out of the 0.8.20 form. `satz` is not written any more.
pub fn checkout_schreiben(vault: &Vault, c: &Checkout) -> Result<()> {
    checkout_schreiben_am(vault, c, None)
}

pub(crate) fn checkout_schreiben_am(
    vault: &Vault,
    c: &Checkout,
    jetzt: Option<DateTime<FixedOffset>>,
) -> Result<()> {
    let notiz = c.notiz.as_deref().map(str::trim).filter(|n| !n.is_empty());
    if notiz.is_some_and(|n| n.chars().count() > MAX_SATZ_ZEICHEN) {
        return Err(Error::Rejected(format!(
            "Eine Notiz hat höchstens {MAX_SATZ_ZEICHEN} Zeichen."
        )));
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_CHECKOUT.into());
    if let Some(t) = jetzt {
        e.insert(
            "t".into(),
            t.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
        );
    }
    e.insert("tag".into(), c.tag.to_string().into());
    if let Some(n) = notiz {
        e.insert("notiz".into(), n.into());
    }
    e.insert("geschafft".into(), ids(&c.geschafft));
    e.insert("morgen".into(), ids(&c.morgen));
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// Every readable check-in and check-out of `journal/` events, in log order.
pub fn lesen(events: &[Event]) -> (Vec<Checkin>, Vec<Checkout>) {
    (
        events.iter().filter_map(checkin_lesen).collect(),
        events.iter().filter_map(checkout_lesen).collect(),
    )
}

/// Duplicate IDs are dropped, the first one keeps its place.
fn ids(punkte: &[Id]) -> Value {
    let mut gesehen = Vec::new();
    for p in punkte {
        if !gesehen.contains(p) {
            gesehen.push(*p);
        }
    }
    gesehen.iter().map(|p| Value::from(p.to_string())).collect()
}

fn art(e: &Event) -> Option<&str> {
    e.get("art").and_then(Value::as_str)
}

fn tag(e: &Event) -> Option<NaiveDate> {
    e.get("tag").and_then(Value::as_str)?.parse().ok()
}

/// A missing list is empty; a list with something that is no ID makes the line unreadable.
fn liste(e: &Event, k: &str) -> Option<Vec<Id>> {
    match e.get(k) {
        None => Some(Vec::new()),
        Some(Value::Array(a)) => a.iter().map(|v| v.as_str()?.parse().ok()).collect(),
        Some(_) => None,
    }
}

fn text(e: &Event, k: &str) -> Option<String> {
    e.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub(crate) fn checkin_lesen(e: &Event) -> Option<Checkin> {
    if art(e)? != ART_CHECKIN {
        return None;
    }
    Some(Checkin {
        tag: tag(e)?,
        punkte: liste(e, "punkte")?,
    })
}

pub(crate) fn checkout_lesen(e: &Event) -> Option<Checkout> {
    if art(e)? != ART_CHECKOUT {
        return None;
    }
    let tag = match e.get("tag") {
        Some(_) => tag(e)?,
        // 0.8.7 lines carry no day.
        None => heute::lerntag(DateTime::parse_from_rfc3339(e.get("t")?.as_str()?).ok()?),
    };
    Some(Checkout {
        tag,
        notiz: text(e, "notiz"),
        geschafft: liste(e, "geschafft")?,
        morgen: liste(e, "morgen")?,
        satz: text(e, "satz"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn checkin_and_checkout_round_trip() {
        let (_d, v) = vault();
        let (a, b) = (Id::new(), Id::new());
        checkin_schreiben(
            &v,
            &Checkin {
                tag: tag("2026-12-09"),
                punkte: vec![a, b, a],
            },
        )
        .unwrap();
        let aus = Checkout {
            tag: tag("2026-12-09"),
            notiz: Some(" Kapitel 3 nochmal ".into()),
            geschafft: vec![a],
            morgen: vec![b],
            satz: None,
        };
        checkout_schreiben(&v, &aus).unwrap();
        let ev = log::read_all(&v.path("journal")).unwrap().events;
        let (ins, outs) = lesen(&ev);
        assert_eq!(
            ins,
            vec![Checkin {
                tag: tag("2026-12-09"),
                punkte: vec![a, b]
            }]
        );
        assert_eq!(
            outs,
            vec![Checkout {
                notiz: Some("Kapitel 3 nochmal".into()),
                ..aus
            }]
        );
        assert!(checkout_schreiben(
            &v,
            &Checkout {
                notiz: Some("x".repeat(MAX_SATZ_ZEICHEN + 1)),
                ..Default::default()
            }
        )
        .is_err());
    }

    /// Lines from 0.8.7 stay readable: their day comes from `t`, their `satz` stays.
    #[test]
    fn old_checkout_lines_stay_readable() {
        let alt = json!({"art":"checkout","geraet":"pc","satz":"Warum die Phase springt.","t":"2026-11-27T01:40:00+01:00"});
        let Value::Object(e) = alt else { panic!() };
        let c = checkout_lesen(&e).unwrap();
        assert_eq!(c.tag, tag("2026-11-26"));
        assert_eq!(c.satz.as_deref(), Some("Warum die Phase springt."));
        assert!(c.morgen.is_empty() && c.notiz.is_none());
        let Value::Object(kaputt) = json!({"art":"checkin","tag":"2026-12-09","punkte":["x"]})
        else {
            panic!()
        };
        assert_eq!(checkin_lesen(&kaputt), None);
    }
}
