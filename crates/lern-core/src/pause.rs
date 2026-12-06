//! Pausing a subject (`docs/format/plan.md`, "Fach pausieren"): two kinds of lines in
//! `journal/`, never a field, because resuming needs the days of the pause.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::objekte::{self, Typ};
use crate::{heute, Id, Vault};

/// `{art:"fach_pausiert", fach, tag, quelle?}`.
pub const ART_PAUSIERT: &str = "fach_pausiert";
/// `{art:"fach_fortgesetzt", fach, tag, quelle?}`.
pub const ART_FORTGESETZT: &str = "fach_fortgesetzt";

/// One pause of a subject. `bis` is the day it was resumed; open while `None`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pause {
    pub von: NaiveDate,
    pub bis: Option<NaiveDate>,
}

/// Pauses a subject from `tag` on. Already paused writes nothing; an unknown subject is refused.
/// `quelle` is `tutor` or `bruecke`, `None` for the learner.
pub fn pausieren(vault: &Vault, fach: Id, tag: NaiveDate, quelle: Option<&str>) -> Result<()> {
    schreiben(vault, fach, tag, quelle, true)
}

/// Resumes a paused subject on `tag`. Not paused writes nothing.
pub fn fortsetzen(vault: &Vault, fach: Id, tag: NaiveDate, quelle: Option<&str>) -> Result<()> {
    schreiben(vault, fach, tag, quelle, false)
}

fn schreiben(
    vault: &Vault,
    fach: Id,
    tag: NaiveDate,
    quelle: Option<&str>,
    an: bool,
) -> Result<()> {
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    if !faecher.iter().any(|o| o.id() == Some(fach)) {
        return Err(Error::Rejected("Dieses Fach gibt es nicht.".into()));
    }
    let offen = pausen(vault)?
        .get(&fach)
        .and_then(|p| p.last())
        .is_some_and(|p| p.bis.is_none());
    if offen == an {
        return Ok(());
    }
    let mut e = Event::new();
    let art = if an { ART_PAUSIERT } else { ART_FORTGESETZT };
    e.insert("art".into(), art.into());
    e.insert("fach".into(), fach.to_string().into());
    e.insert("tag".into(), tag.to_string().into());
    if let Some(q) = quelle {
        e.insert("quelle".into(), q.into());
    }
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// Every pause per subject, oldest first.
pub fn pausen(vault: &Vault) -> Result<BTreeMap<Id, Vec<Pause>>> {
    Ok(pausen_aus(
        &log::read_shared(&vault.path("journal"))?.events,
    ))
}

/// Is `fach` paused on `tag`? The day of resuming counts as not paused.
pub fn pausiert(pausen: &BTreeMap<Id, Vec<Pause>>, fach: Id, tag: NaiveDate) -> bool {
    pausen.get(&fach).is_some_and(|ps| {
        ps.iter()
            .any(|p| p.von <= tag && p.bis.is_none_or(|b| tag < b))
    })
}

/// Pauses from `journal/` events in log order. A pause while paused and a resume while not
/// paused change nothing.
pub fn pausen_aus(events: &[Event]) -> BTreeMap<Id, Vec<Pause>> {
    let mut aus: BTreeMap<Id, Vec<Pause>> = BTreeMap::new();
    for e in events {
        let Some((an, fach, tag)) = zeile_lesen(e) else {
            continue;
        };
        let ps = aus.entry(fach).or_default();
        match ps.last_mut() {
            Some(p) if p.bis.is_none() => {
                if !an {
                    p.bis = Some(tag.max(p.von));
                }
            }
            _ if an => ps.push(Pause {
                von: tag,
                bis: None,
            }),
            _ => {}
        }
    }
    aus.retain(|_, ps| !ps.is_empty());
    aus
}

/// `(paused?, fach, tag)` of a pause line, `None` for other or unreadable lines.
pub(crate) fn zeile_lesen(e: &Event) -> Option<(bool, Id, NaiveDate)> {
    let an = match e.get("art").and_then(Value::as_str)? {
        ART_PAUSIERT => true,
        ART_FORTGESETZT => false,
        _ => return None,
    };
    let fach = e.get("fach").and_then(Value::as_str)?.parse().ok()?;
    let tag = e.get("tag").and_then(Value::as_str)?.parse().ok()?;
    Some((an, fach, tag))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter::{self, Document};

    fn vault_mit_fach() -> (tempfile::TempDir, Vault, Id) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = Id::new();
        let d = v.path("faecher").join(format!("{id}-e4"));
        std::fs::create_dir_all(&d).unwrap();
        frontmatter::write(&d.join("fach.md"), &Document::new(id, "fach", "E4")).unwrap();
        (dir, v, id)
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    /// Testpunkte 18, 19: paused with its day, resumed with its day, both known afterwards.
    #[test]
    fn pause_and_resume_keep_their_days() {
        let (_d, v, e4) = vault_mit_fach();
        pausieren(&v, e4, tag("2026-12-01"), Some("bruecke")).unwrap();
        pausieren(&v, e4, tag("2026-12-02"), None).unwrap();
        let p = pausen(&v).unwrap();
        assert_eq!(
            p[&e4],
            vec![Pause {
                von: tag("2026-12-01"),
                bis: None
            }]
        );
        assert!(pausiert(&p, e4, tag("2026-12-20")));
        assert!(!pausiert(&p, e4, tag("2026-11-30")));

        fortsetzen(&v, e4, tag("2027-01-05"), None).unwrap();
        fortsetzen(&v, e4, tag("2027-01-06"), None).unwrap();
        let p = pausen(&v).unwrap();
        assert_eq!(
            p[&e4],
            vec![Pause {
                von: tag("2026-12-01"),
                bis: Some(tag("2027-01-05"))
            }]
        );
        assert!(!pausiert(&p, e4, tag("2027-01-05")));
        let ev = log::read_all(&v.path("journal")).unwrap().events;
        assert_eq!(ev.len(), 2);
        assert_eq!(ev[0]["quelle"], "bruecke");
        assert_eq!(ev[1]["art"], ART_FORTGESETZT);
    }

    #[test]
    fn unknown_subject_is_refused_and_bad_lines_skipped() {
        let (_d, v, e4) = vault_mit_fach();
        assert!(pausieren(&v, Id::new(), tag("2026-12-01"), None).is_err());
        let mut e = Event::new();
        e.insert("art".into(), ART_PAUSIERT.into());
        e.insert("fach".into(), e4.to_string().into());
        log::append(&v.path("journal"), "pc", e).unwrap();
        assert!(pausen(&v).unwrap().is_empty());
    }
}
