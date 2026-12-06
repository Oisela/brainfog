//! To-dos and deadlines on Home (`docs/format/todos.md`): lines in `journal/`, the list is
//! computed from them on every call, nothing else is stored. A deadline is a to-do with `bis`.

use std::collections::HashSet;

use chrono::NaiveDate;
use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::objekte::{self, Typ};
use crate::{heute, Id, Vault};

/// `art` of a new to-do: `{art:"todo", todo, text, bis?, quelle?}`.
pub const ART_TODO: &str = "todo";
/// `art` of a ticked-off to-do: `{art:"todo_erledigt", todo}`.
pub const ART_TODO_ERLEDIGT: &str = "todo_erledigt";
/// `art` of a changed to-do: `{art:"todo_geaendert", todo, text?, bis?, fach?}` (0.8.20).
pub const ART_TODO_GEAENDERT: &str = "todo_geaendert";
/// `quelle` of a to-do the tutor wrote; without it the learner wrote it himself.
pub const QUELLE_TUTOR: &str = "tutor";
/// Longer texts are rejected when written, never cut.
pub const MAX_TEXT_ZEICHEN: usize = 200;

/// One open to-do as Home and the tutor get it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Todo.ts"))]
pub struct Todo {
    pub id: Id,
    pub text: String,
    /// Only when the learner named a date.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub bis: Option<NaiveDate>,
    pub vom_tutor: bool,
    /// The subject of a deadline (0.8.20); optional, so older readers keep working.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "string"))]
    pub fach: Option<Id>,
}

/// A change to a to-do: only what is `Some` changes; `Some(None)` removes `bis` or `fach`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Aenderung {
    pub text: Option<String>,
    pub bis: Option<Option<NaiveDate>>,
    pub fach: Option<Option<Id>>,
}

/// Writes a new to-do and returns it. `bis` only when the learner named a date; turning
/// "Freitag" into a date is the writer's job.
pub fn anlegen(vault: &Vault, text: &str, bis: Option<NaiveDate>, vom_tutor: bool) -> Result<Todo> {
    frist_anlegen(vault, text, bis, None, vom_tutor)
}

/// [`anlegen`] with the subject of a deadline; an unknown subject is refused.
pub fn frist_anlegen(
    vault: &Vault,
    text: &str,
    bis: Option<NaiveDate>,
    fach: Option<Id>,
    vom_tutor: bool,
) -> Result<Todo> {
    let text = text_pruefen(text)?;
    if let Some(f) = fach {
        fach_pruefen(vault, f)?;
    }
    let todo = Todo {
        id: Id::new(),
        text,
        bis,
        vom_tutor,
        fach,
    };
    let mut e = Event::new();
    e.insert("art".into(), ART_TODO.into());
    e.insert("todo".into(), todo.id.to_string().into());
    e.insert("text".into(), todo.text.clone().into());
    if let Some(b) = bis {
        e.insert("bis".into(), b.to_string().into());
    }
    if let Some(f) = fach {
        e.insert("fach".into(), f.to_string().into());
    }
    if vom_tutor {
        e.insert("quelle".into(), QUELLE_TUTOR.into());
    }
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(todo)
}

/// Changes text, day or subject of a to-do. An unknown to-do, an empty change, an empty or too
/// long text and an unknown subject are refused.
pub fn aendern(vault: &Vault, id: Id, a: &Aenderung) -> Result<()> {
    if !stand(vault)?.0.iter().any(|t| t.id == id) {
        return Err(Error::Rejected("Dieses To-do gibt es nicht.".into()));
    }
    if *a == Aenderung::default() {
        return Err(Error::Rejected("Es gibt nichts zu ändern.".into()));
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_TODO_GEAENDERT.into());
    e.insert("todo".into(), id.to_string().into());
    if let Some(t) = &a.text {
        e.insert("text".into(), text_pruefen(t)?.into());
    }
    if let Some(b) = a.bis {
        e.insert("bis".into(), b.map(|b| b.to_string()).into());
    }
    if let Some(f) = a.fach {
        if let Some(f) = f {
            fach_pruefen(vault, f)?;
        }
        e.insert("fach".into(), f.map(|f| f.to_string()).into());
    }
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

fn text_pruefen(text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() {
        return Err(Error::Rejected("Das To-do ist leer.".into()));
    }
    if text.chars().count() > MAX_TEXT_ZEICHEN {
        return Err(Error::Rejected(format!(
            "Ein To-do hat höchstens {MAX_TEXT_ZEICHEN} Zeichen."
        )));
    }
    Ok(text.to_string())
}

fn fach_pruefen(vault: &Vault, fach: Id) -> Result<()> {
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    if faecher.iter().any(|o| o.id() == Some(fach)) {
        Ok(())
    } else {
        Err(Error::Rejected("Dieses Fach gibt es nicht.".into()))
    }
}

/// Ticks a to-do off. Ticking one off twice writes nothing more; an unknown one is refused.
pub fn abhaken(vault: &Vault, id: Id) -> Result<()> {
    let (alle, erledigt) = stand(vault)?;
    if !alle.iter().any(|t| t.id == id) {
        return Err(Error::Rejected("Dieses To-do gibt es nicht.".into()));
    }
    if erledigt.contains(&id) {
        return Ok(());
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_TODO_ERLEDIGT.into());
    e.insert("todo".into(), id.to_string().into());
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// The open to-dos as Home shows them: those with `bis` first, earliest first, then the others,
/// oldest first.
pub fn offene(vault: &Vault) -> Result<Vec<Todo>> {
    let (alle, erledigt) = stand(vault)?;
    let mut offen: Vec<Todo> = alle
        .into_iter()
        .filter(|t| !erledigt.contains(&t.id))
        .collect();
    // Stable sort: same `bis` (or none) keeps the order of writing.
    offen.sort_by_key(|t| (t.bis.is_none(), t.bis));
    Ok(offen)
}

/// A readable change line: the to-do and what changes. Unreadable as a whole when one given
/// field is unreadable.
pub(crate) fn aenderung_lesen(e: &Event) -> Option<(Id, Aenderung)> {
    if e.get("art").and_then(Value::as_str) != Some(ART_TODO_GEAENDERT) {
        return None;
    }
    let id = e.get("todo").and_then(Value::as_str)?.parse().ok()?;
    let mut a = Aenderung::default();
    if let Some(t) = e.get("text") {
        let t = t.as_str()?.trim();
        if t.is_empty() || t.chars().count() > MAX_TEXT_ZEICHEN {
            return None;
        }
        a.text = Some(t.to_string());
    }
    if let Some(b) = e.get("bis") {
        a.bis = Some(match b {
            Value::Null => None,
            b => Some(b.as_str()?.parse().ok()?),
        });
    }
    if let Some(f) = e.get("fach") {
        a.fach = Some(match f {
            Value::Null => None,
            f => Some(f.as_str()?.parse().ok()?),
        });
    }
    Some((id, a))
}

/// Every readable to-do in log order (first line per ID wins) with its changes applied, and the
/// IDs ticked off.
pub(crate) fn lesen(events: &[Event]) -> (Vec<Todo>, HashSet<Id>) {
    let mut s = Stand::default();
    events.iter().for_each(|e| s.ein(e));
    (s.alle, s.erledigt)
}

/// [`lesen`] over the journal of the vault, folded again only for the events that came since the
/// last call (PA8, see [`log::Faltung`]).
pub(crate) fn stand(vault: &Vault) -> Result<(Vec<Todo>, HashSet<Id>)> {
    static FALTUNG: log::Faltung<Stand> = log::Faltung::new();
    let dir = vault.path("journal");
    let read = log::read_shared(&dir)?;
    Ok(FALTUNG.mit(&dir, &read, Stand::default, Stand::ein, |s| {
        (s.alle.clone(), s.erledigt.clone())
    }))
}

#[derive(Default)]
struct Stand {
    alle: Vec<Todo>,
    erledigt: HashSet<Id>,
}

impl Stand {
    /// One event, in log order; it depends on nothing but the state and the event.
    fn ein(&mut self, e: &Event) {
        let text = |e: &Event, k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
        let id = |e: &Event| text(e, "todo").and_then(|s| s.parse::<Id>().ok());
        match e.get("art").and_then(Value::as_str) {
            Some(ART_TODO_ERLEDIGT) => self.erledigt.extend(id(e)),
            Some(ART_TODO) => {
                let Some(id) = id(e) else { return };
                let Some(t) = text(e, "text").map(|t| t.trim().to_string()) else {
                    return;
                };
                let bis = match e.get("bis") {
                    None | Some(Value::Null) => None,
                    Some(b) => match b.as_str().and_then(|b| b.parse::<NaiveDate>().ok()) {
                        Some(d) => Some(d),
                        None => return,
                    },
                };
                if t.is_empty()
                    || t.chars().count() > MAX_TEXT_ZEICHEN
                    || self.alle.iter().any(|x| x.id == id)
                {
                    return;
                }
                // An unreadable subject drops only the subject, not the deadline.
                let fach = text(e, "fach").and_then(|f| f.parse().ok());
                self.alle.push(Todo {
                    id,
                    text: t,
                    bis,
                    vom_tutor: text(e, "quelle").as_deref() == Some(QUELLE_TUTOR),
                    fach,
                });
            }
            Some(ART_TODO_GEAENDERT) => {
                // Changes count in log order; one before its to-do (another clock) is lost.
                let Some((id, a)) = aenderung_lesen(e) else {
                    return;
                };
                let Some(t) = self.alle.iter_mut().find(|t| t.id == id) else {
                    return;
                };
                if let Some(text) = a.text {
                    t.text = text;
                }
                if let Some(b) = a.bis {
                    t.bis = b;
                }
                if let Some(f) = a.fach {
                    t.fach = f;
                }
            }
            _ => {}
        }
    }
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

    fn logge(v: &Vault, e: Value) {
        let Value::Object(m) = e else { panic!() };
        log::append(&v.path("journal"), "pc", m).unwrap();
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    /// PA8: the buffered state is what folding all events gives, after every kind of change.
    #[test]
    fn buffered_state_equals_a_fresh_fold() {
        let (_d, v) = vault();
        let frisch = |v: &Vault| {
            let alle = log::read_all(&v.path("journal")).unwrap().events;
            let (t, e) = lesen(&alle);
            (format!("{t:?}"), e)
        };
        let gepuffert = |v: &Vault| {
            let (t, e) = stand(v).unwrap();
            (format!("{t:?}"), e)
        };
        assert_eq!(gepuffert(&v), frisch(&v));
        let a = anlegen(&v, "Blatt", Some(tag("2026-11-27")), false).unwrap();
        assert_eq!(gepuffert(&v), frisch(&v));
        let b = anlegen(&v, "Zweites", None, true).unwrap();
        assert_eq!(gepuffert(&v), frisch(&v));
        aendern(
            &v,
            a.id,
            &Aenderung {
                text: Some("Blatt 7".into()),
                ..Aenderung::default()
            },
        )
        .unwrap();
        assert_eq!(gepuffert(&v), frisch(&v));
        abhaken(&v, b.id).unwrap();
        assert_eq!(gepuffert(&v), frisch(&v));
        // An event of a later device that sorts before the others: the buffer folds again.
        let Value::Object(m) = json!({"art": ART_TODO, "todo": Id::new().to_string(),
            "text": "Früh", "t": "2000-01-01T00:00:00+01:00"})
        else {
            panic!()
        };
        log::append(&v.path("journal"), "laptop", m).unwrap();
        assert_eq!(gepuffert(&v), frisch(&v));
        assert_eq!(gepuffert(&v).0.matches("Früh").count(), 1);
    }

    /// PA8: the list of open to-dos after one more event in a journal of 100 000 events (20 000
    /// in a debug build, which says nothing about time) takes the new event only, not all of them.
    /// Before: 108 ms at 100 000 events (PA7), of which the fold was most.
    #[test]
    fn open_todos_after_an_append_do_not_fold_everything_again() {
        let release = !cfg!(debug_assertions);
        let n = if release { 100_000_usize } else { 20_000 };
        let (_d, v) = vault();
        let evs: Vec<Event> = (0..n)
            .map(|i| {
                let Value::Object(m) = json!({"art": "review", "karte": format!("K{i}"),
                    "t": format!("2026-11-{:02}T{:02}:{:02}:{:02}+01:00",
                        1 + i / 3000 % 28, i / 120 % 24, i / 2 % 60, i % 60)})
                else {
                    panic!()
                };
                m
            })
            .collect();
        log::append_many(&v.path("journal"), "pc", evs).unwrap();
        anlegen(&v, "Blatt", None, false).unwrap();
        offene(&v).unwrap();
        let mut summe = std::time::Duration::ZERO;
        for i in 0..20 {
            logge(
                &v,
                json!({"art": "x", "t": format!("2099-01-01T10:00:{i:02}+01:00")}),
            );
            let t = std::time::Instant::now();
            assert_eq!(offene(&v).unwrap().len(), 1);
            summe += t.elapsed();
        }
        let mittel = summe / 20;
        println!("{n} events: offene after an append {mittel:?}");
        if release {
            assert!(mittel < std::time::Duration::from_millis(30), "{mittel:?}");
        }
    }

    /// Testpunkt 4: "Blatt 6 abgeben bis Freitag" stands with its date, and is gone once ticked.
    #[test]
    fn dictated_todo_with_date_stands_until_ticked_off() {
        let (_d, v) = vault();
        let t = anlegen(&v, "  Blatt 6 abgeben ", Some(tag("2026-11-27")), false).unwrap();
        assert_eq!(t.text, "Blatt 6 abgeben");
        assert_eq!(offene(&v).unwrap(), vec![t.clone()]);
        let zeile = &log::read_all(&v.path("journal")).unwrap().events[0];
        assert_eq!(zeile["bis"], json!("2026-11-27"));
        assert_eq!(zeile.get("quelle"), None);

        abhaken(&v, t.id).unwrap();
        assert_eq!(offene(&v).unwrap(), vec![]);
        // Twice writes nothing more.
        abhaken(&v, t.id).unwrap();
        assert_eq!(log::read_all(&v.path("journal")).unwrap().events.len(), 2);
    }

    #[test]
    fn tutor_todo_without_date_is_marked() {
        let (_d, v) = vault();
        let t = anlegen(&v, "Altprüfung 2024 hochladen", None, true).unwrap();
        assert!(t.vom_tutor && t.bis.is_none());
        let zeile = &log::read_all(&v.path("journal")).unwrap().events[0];
        assert_eq!(
            (zeile["quelle"].clone(), zeile.get("bis")),
            (json!("tutor"), None)
        );
        assert_eq!(offene(&v).unwrap(), vec![t]);
    }

    #[test]
    fn empty_too_long_and_unknown_are_refused_and_write_nothing() {
        let (_d, v) = vault();
        assert!(anlegen(&v, " \n\t", None, false).is_err());
        assert!(anlegen(&v, &"ä".repeat(MAX_TEXT_ZEICHEN + 1), None, false).is_err());
        assert!(anlegen(&v, &"ä".repeat(MAX_TEXT_ZEICHEN), None, false).is_ok());
        assert!(abhaken(&v, Id::new()).is_err());
        assert_eq!(log::read_all(&v.path("journal")).unwrap().events.len(), 1);
    }

    #[test]
    fn list_order_dates_first_then_oldest() {
        let (_d, v) = vault();
        let z = |t: &str, id: &str, text: &str, bis: Option<&str>| {
            let mut e = json!({"art":"todo","t":t,"todo":id,"text":text});
            if let Some(b) = bis {
                e["bis"] = b.into();
            }
            e
        };
        logge(
            &v,
            z(
                "2026-11-24T09:00:00+01:00",
                "01KB6X6K0M4R0B9D6N2Q3S5T71",
                "ohne alt",
                None,
            ),
        );
        logge(
            &v,
            z(
                "2026-11-24T10:00:00+01:00",
                "01KB6X6K0M4R0B9D6N2Q3S5T72",
                "spät",
                Some("2026-12-01"),
            ),
        );
        logge(
            &v,
            z(
                "2026-11-24T11:00:00+01:00",
                "01KB6X6K0M4R0B9D6N2Q3S5T73",
                "ohne neu",
                None,
            ),
        );
        // Overdue stays.
        logge(
            &v,
            z(
                "2026-11-24T12:00:00+01:00",
                "01KB6X6K0M4R0B9D6N2Q3S5T74",
                "früh",
                Some("2026-11-20"),
            ),
        );
        let texte: Vec<String> = offene(&v).unwrap().into_iter().map(|t| t.text).collect();
        assert_eq!(texte, ["früh", "spät", "ohne alt", "ohne neu"]);
    }

    #[test]
    fn unreadable_lines_are_skipped_first_id_wins_early_tick_counts() {
        let (_d, v) = vault();
        let a = "01KB6X6K0M4R0B9D6N2Q3S5T71";
        let b = "01KB6X6K0M4R0B9D6N2Q3S5T72";
        // Ticked off before it was written (another device's clock): still counts.
        logge(
            &v,
            json!({"art":"todo_erledigt","t":"2026-11-24T08:00:00+01:00","todo":b}),
        );
        logge(
            &v,
            json!({"art":"todo","t":"2026-11-24T09:00:00+01:00","todo":a,"text":"erste"}),
        );
        logge(
            &v,
            json!({"art":"todo","t":"2026-11-24T09:30:00+01:00","todo":a,"text":"zweite"}),
        );
        logge(
            &v,
            json!({"art":"todo","t":"2026-11-24T10:00:00+01:00","todo":b,"text":"erledigt"}),
        );
        for kaputt in [
            json!({"art":"todo","todo":"keine-ulid","text":"x"}),
            json!({"art":"todo","todo":"01KB6X6K0M4R0B9D6N2Q3S5T75","text":"  "}),
            json!({"art":"todo","todo":"01KB6X6K0M4R0B9D6N2Q3S5T76","text":"x".repeat(201)}),
            json!({"art":"todo","todo":"01KB6X6K0M4R0B9D6N2Q3S5T77","text":"x","bis":"Freitag"}),
            json!({"art":"todo","todo":"01KB6X6K0M4R0B9D6N2Q3S5T78"}),
            json!({"art":"todo_erledigt","todo":"01KB6X6K0M4R0B9D6N2Q3S5T79"}),
        ] {
            logge(&v, kaputt);
        }
        let offen = offene(&v).unwrap();
        assert_eq!(offen.len(), 1);
        assert_eq!(offen[0].text, "erste");
        assert!(!offen[0].vom_tutor);
    }

    fn fach(v: &Vault) -> Id {
        let id = Id::new();
        let d = v.path("faecher").join(format!("{id}-optik"));
        std::fs::create_dir_all(&d).unwrap();
        crate::frontmatter::write(
            &d.join("fach.md"),
            &crate::frontmatter::Document::new(id, "fach", "Optik"),
        )
        .unwrap();
        id
    }

    /// Testpunkt 9: a deadline with day and subject, changed and ticked off like any to-do.
    #[test]
    fn deadline_with_subject_can_be_changed() {
        let (_d, v) = vault();
        let optik = fach(&v);
        let f = frist_anlegen(&v, "Blatt 10", Some(tag("2027-01-12")), Some(optik), false).unwrap();
        assert_eq!(offene(&v).unwrap(), vec![f.clone()]);
        assert_eq!(
            serde_json::to_value(&f).unwrap()["fach"],
            json!(optik.to_string())
        );
        assert!(frist_anlegen(&v, "x", None, Some(Id::new()), false).is_err());

        let neu = Aenderung {
            text: Some(" Blatt 10 abgeben ".into()),
            bis: Some(Some(tag("2027-01-13"))),
            ..Default::default()
        };
        aendern(&v, f.id, &neu).unwrap();
        let t = &offene(&v).unwrap()[0];
        assert_eq!(
            (t.text.as_str(), t.bis, t.fach),
            ("Blatt 10 abgeben", Some(tag("2027-01-13")), Some(optik))
        );

        aendern(
            &v,
            f.id,
            &Aenderung {
                bis: Some(None),
                fach: Some(None),
                ..Default::default()
            },
        )
        .unwrap();
        let t = &offene(&v).unwrap()[0];
        assert_eq!((t.bis, t.fach), (None, None));
        let zeile = log::read_all(&v.path("journal"))
            .unwrap()
            .events
            .pop()
            .unwrap();
        assert_eq!(
            (zeile["bis"].clone(), zeile["fach"].clone()),
            (json!(null), json!(null))
        );

        for falsch in [
            Aenderung::default(),
            Aenderung {
                text: Some("  ".into()),
                ..Default::default()
            },
            Aenderung {
                fach: Some(Some(Id::new())),
                ..Default::default()
            },
        ] {
            assert!(aendern(&v, f.id, &falsch).is_err());
        }
        assert!(aendern(&v, Id::new(), &neu).is_err());
        assert_eq!(log::read_all(&v.path("journal")).unwrap().events.len(), 3);
    }

    /// Old lines (0.8.7) and unreadable changes: the to-do stays as it was.
    #[test]
    fn bad_change_lines_are_skipped() {
        let (_d, v) = vault();
        let a = "01KB6X6K0M4R0B9D6N2Q3S5T71";
        logge(
            &v,
            json!({"art":"todo","t":"2026-11-24T09:00:00+01:00","todo":a,"text":"alt","bis":"2026-11-27"}),
        );
        logge(
            &v,
            json!({"art":"todo_geaendert","t":"2026-11-24T10:00:00+01:00","todo":a,"text":"neu","bis":"Freitag"}),
        );
        logge(
            &v,
            json!({"art":"todo_geaendert","t":"2026-11-24T11:00:00+01:00","todo":a,"fach":"kein-fach"}),
        );
        let t = &offene(&v).unwrap()[0];
        assert_eq!(
            (t.text.as_str(), t.bis, t.fach),
            ("alt", Some(tag("2026-11-27")), None)
        );
    }

    /// The shape stays as `docs/format/todos.md` names it.
    #[test]
    fn todo_serializes_as_the_format_names_it() {
        let id: Id = "01KB6X6K0M4R0B9D6N2Q3S5T7V".parse().unwrap();
        let todo = Todo {
            id,
            text: "Blatt 6 abgeben".into(),
            bis: NaiveDate::from_ymd_opt(2026, 11, 27),
            vom_tutor: false,
            fach: None,
        };
        assert_eq!(
            serde_json::to_value(&todo).unwrap(),
            json!({"id": "01KB6X6K0M4R0B9D6N2Q3S5T7V", "text": "Blatt 6 abgeben", "bis": "2026-11-27", "vom_tutor": false})
        );
        let ohne = Todo { bis: None, ..todo };
        assert_eq!(serde_json::to_value(&ohne).unwrap()["bis"], json!(null));
        assert_eq!(
            (ART_TODO, ART_TODO_ERLEDIGT, QUELLE_TUTOR),
            ("todo", "todo_erledigt", "tutor")
        );
    }
}
