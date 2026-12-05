//! Archiving lessons (`docs/format/archiv.md`): two kinds of lines in `journal/`, never a field
//! in the lesson file, because a new import rewrites imported lessons and must not bring an
//! archived one back. The last line per lesson wins. Nothing is deleted: the file stays, only
//! `objekte::list` leaves the lesson out.

use std::collections::{BTreeMap, HashSet};

use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::objekte::{self, Typ};
use crate::{heute, Id, Vault};

/// `{art:"lektion_archiviert", lektion, quelle?}`.
pub const ART_ARCHIVIERT: &str = "lektion_archiviert";
/// `{art:"lektion_zurueckgeholt", lektion, quelle?}`.
pub const ART_ZURUECKGEHOLT: &str = "lektion_zurueckgeholt";

/// Which lessons an action covers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ziel {
    /// All lessons of a subject.
    Fach(Id),
    /// All lessons of a topic.
    Thema(Id),
    /// Single lessons.
    Lektionen(Vec<Id>),
}

/// A lesson an action changes (or, with `trocken`, would change).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Treffer {
    pub id: Id,
    pub titel: String,
}

/// An archived lesson of a subject, for the archive list in the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ArchivZeile {
    pub id: Id,
    pub titel: String,
    pub thema: Option<Id>,
    pub thema_titel: Option<String>,
}

/// The archived lessons of `fach`, by title.
pub fn liste(vault: &Vault, fach: Id) -> Result<Vec<ArchivZeile>> {
    let archiv = archivierte(vault)?;
    let themen: BTreeMap<Id, String> = objekte::list(vault, Typ::Thema)?
        .0
        .iter()
        .filter_map(|o| Some((o.id()?, o.titel().to_string())))
        .collect();
    let mut out: Vec<ArchivZeile> = objekte::list_mit_archiv(vault, Typ::Lektion)?
        .0
        .iter()
        .filter(|o| o.doc.get_str("fach") == Some(fach.to_string().as_str()))
        .filter_map(|o| {
            let id = o.id().filter(|id| archiv.contains(id))?;
            let thema: Option<Id> = o.doc.get_str("thema").and_then(|t| t.parse().ok());
            Some(ArchivZeile {
                id,
                titel: o.titel().to_string(),
                thema,
                thema_titel: thema.and_then(|t| themen.get(&t).cloned()),
            })
        })
        .collect();
    out.sort_by(|a, b| (&a.thema_titel, &a.titel).cmp(&(&b.thema_titel, &b.titel)));
    Ok(out)
}

/// IDs of the archived lessons.
pub fn archivierte(vault: &Vault) -> Result<HashSet<Id>> {
    let gelesen = log::read_shared(&vault.path("journal"))?;
    Ok(archivierte_aus(&gelesen.events))
}

/// Archived lessons from `journal/` events in log order.
pub fn archivierte_aus(events: &[Event]) -> HashSet<Id> {
    let mut aus = HashSet::new();
    for e in events {
        let an = match e.get("art").and_then(Value::as_str) {
            Some(ART_ARCHIVIERT) => true,
            Some(ART_ZURUECKGEHOLT) => false,
            _ => continue,
        };
        let Some(id) = e
            .get("lektion")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<Id>().ok())
        else {
            continue;
        };
        if an {
            aus.insert(id);
        } else {
            aus.remove(&id);
        }
    }
    aus
}

/// Archives (`an`) or restores the lessons of `ziel` and returns the ones that changed. Lessons
/// already in the wanted state are left out and write nothing. `trocken` only counts.
/// `quelle` is `tutor` or `bruecke`, `None` for the learner.
pub fn aendern(
    vault: &Vault,
    ziel: &Ziel,
    an: bool,
    quelle: Option<&str>,
    trocken: bool,
) -> Result<Vec<Treffer>> {
    let archiv = archivierte(vault)?;
    let alle = objekte::list_mit_archiv(vault, Typ::Lektion)?.0;
    let mut treffer = Vec::new();
    let mut gesucht: BTreeMap<Id, bool> = match ziel {
        Ziel::Lektionen(ids) => ids.iter().map(|i| (*i, false)).collect(),
        _ => BTreeMap::new(),
    };
    for o in alle {
        let Some(id) = o.id() else { continue };
        let drin = match ziel {
            Ziel::Fach(f) => o.doc.get_str("fach") == Some(f.to_string().as_str()),
            Ziel::Thema(t) => o.doc.get_str("thema") == Some(t.to_string().as_str()),
            Ziel::Lektionen(_) => match gesucht.get_mut(&id) {
                Some(g) => {
                    *g = true;
                    true
                }
                None => false,
            },
        };
        if drin && archiv.contains(&id) != an {
            treffer.push(Treffer {
                id,
                titel: o.titel().to_string(),
            });
        }
    }
    if let Some((id, _)) = gesucht.iter().find(|(_, gefunden)| !**gefunden) {
        return Err(Error::Rejected(format!("Keine Lektion mit der ID {id}.")));
    }
    if matches!(ziel, Ziel::Fach(_) | Ziel::Thema(_)) && treffer.is_empty() && !trocken {
        // Nothing to do is fine; an unknown subject or topic is not.
        let (typ, id) = match ziel {
            Ziel::Fach(f) => (Typ::Fach, *f),
            Ziel::Thema(t) => (Typ::Thema, *t),
            Ziel::Lektionen(_) => unreachable!(),
        };
        if !objekte::find(vault, id)?.is_some_and(|o| o.doc.get_str("typ") == Some(typ.as_str())) {
            return Err(Error::Rejected(format!("Das gibt es nicht: {id}.")));
        }
    }
    if !trocken && !treffer.is_empty() {
        let art = if an {
            ART_ARCHIVIERT
        } else {
            ART_ZURUECKGEHOLT
        };
        let events = treffer
            .iter()
            .map(|t| {
                let mut e = Event::new();
                e.insert("art".into(), art.into());
                e.insert("lektion".into(), t.id.to_string().into());
                if let Some(q) = quelle {
                    e.insert("quelle".into(), q.into());
                }
                e
            })
            .collect();
        log::append_many(
            &vault.path("journal"),
            &heute::ensure_device(vault)?,
            events,
        )?;
    }
    Ok(treffer)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct W {
        _d: tempfile::TempDir,
        v: Vault,
        fach: Id,
        thema: Id,
        l1: Id,
        l2: Id,
        l3: Id,
    }

    fn welt() -> W {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None)
            .unwrap()
            .id()
            .unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(fach))
            .unwrap()
            .id()
            .unwrap();
        let neu = |titel: &str, mit_thema: bool| {
            let mut o = objekte::create(&v, Typ::Lektion, titel, Some(fach)).unwrap();
            if mit_thema {
                o.doc.set("thema", thema.to_string());
                crate::frontmatter::write(&o.path, &o.doc).unwrap();
            }
            o.id().unwrap()
        };
        let (l1, l2, l3) = (neu("Eins", true), neu("Zwei", true), neu("Drei", false));
        W {
            _d: d,
            v,
            fach,
            thema,
            l1,
            l2,
            l3,
        }
    }

    fn sichtbar(w: &W) -> Vec<Id> {
        objekte::list(&w.v, Typ::Lektion)
            .unwrap()
            .0
            .iter()
            .filter_map(|o| o.id())
            .collect()
    }

    #[test]
    fn archived_lessons_leave_the_list_and_come_back() {
        let w = welt();
        // Dry run changes nothing.
        let t = aendern(&w.v, &Ziel::Thema(w.thema), true, None, true).unwrap();
        assert_eq!(t.len(), 2);
        assert_eq!(sichtbar(&w).len(), 3);

        aendern(&w.v, &Ziel::Thema(w.thema), true, Some("bruecke"), false).unwrap();
        assert_eq!(sichtbar(&w), vec![w.l3]);
        // The file stays and a direct lookup still finds it.
        assert!(objekte::find(&w.v, w.l1).unwrap().is_some());
        assert_eq!(
            objekte::list_mit_archiv(&w.v, Typ::Lektion)
                .unwrap()
                .0
                .len(),
            3
        );

        // Again: nothing to do, nothing written.
        let n = log::read_all(&w.v.path("journal")).unwrap().events.len();
        assert!(aendern(&w.v, &Ziel::Thema(w.thema), true, None, false)
            .unwrap()
            .is_empty());
        assert_eq!(log::read_all(&w.v.path("journal")).unwrap().events.len(), n);

        let zurueck = aendern(&w.v, &Ziel::Lektionen(vec![w.l2]), false, None, false).unwrap();
        assert_eq!(zurueck[0].titel, "Zwei");
        assert_eq!(sichtbar(&w).len(), 2);
        aendern(&w.v, &Ziel::Fach(w.fach), true, None, false).unwrap();
        assert!(sichtbar(&w).is_empty());
        aendern(&w.v, &Ziel::Fach(w.fach), false, None, false).unwrap();
        assert_eq!(sichtbar(&w).len(), 3);
        let _ = w.l1;
    }

    #[test]
    fn unknown_targets_are_refused() {
        let w = welt();
        assert!(aendern(&w.v, &Ziel::Lektionen(vec![Id::new()]), true, None, false).is_err());
        assert!(aendern(&w.v, &Ziel::Fach(Id::new()), true, None, false).is_err());
        assert!(aendern(&w.v, &Ziel::Thema(w.fach), true, None, false).is_err());
    }

    #[test]
    fn rewriting_the_file_does_not_bring_it_back() {
        let w = welt();
        aendern(&w.v, &Ziel::Lektionen(vec![w.l3]), true, None, false).unwrap();
        let mut o = objekte::find(&w.v, w.l3).unwrap().unwrap();
        o.doc.body = "Neu importiert".into();
        crate::frontmatter::write(&o.path, &o.doc).unwrap();
        assert!(!sichtbar(&w).contains(&w.l3));
    }

    #[test]
    fn the_list_names_archived_lessons_of_one_subject() {
        let w = welt();
        assert!(liste(&w.v, w.fach).unwrap().is_empty());
        aendern(&w.v, &Ziel::Thema(w.thema), true, None, false).unwrap();
        let z = liste(&w.v, w.fach).unwrap();
        assert_eq!(z.len(), 2);
        assert_eq!(z[0].thema_titel.as_deref(), Some("Linsen"));
        assert!(liste(&w.v, Id::new()).unwrap().is_empty());
    }

    /// Mastery of a node runs through its lessons, so archiving must not take them out of the
    /// brain: the learner's state stays.
    #[test]
    fn the_brain_keeps_archived_lessons() {
        let w = welt();
        aendern(&w.v, &Ziel::Fach(w.fach), true, None, false).unwrap();
        let g = crate::gehirn::Gehirn::laden(&w.v).unwrap();
        assert!(g.lektionen.contains_key(&w.l1));
        assert!(g.lektionen.contains_key(&w.l2));
        assert!(g.lektionen.contains_key(&w.l3));
    }
}
