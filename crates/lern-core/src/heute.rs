//! "Heute": where to continue. Computed from the logs on every call, nothing is stored
//! (FORMAT.md: progress is derived). No counters or backlog on purpose, see PLAN §4.

use std::collections::{BTreeMap, BTreeSet};
#[cfg(test)]
use std::path::Path;

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate, SecondsFormat};
use serde::Serialize;
use serde_json::Value;

use crate::ablauf::{self, Note};
use crate::bretter::whiteboards::{self, Whiteboard};
use crate::checkin;
use crate::error::{Error, Result};
use crate::gehirn::lernstand;
use crate::log::{self, Event};
use crate::objekte::{self, Typ};
use crate::steuerung;
use crate::todo::{self, Todo};
use crate::zuruecksetzen::{self, Sicht};
use crate::{lektion, Id, Vault};

mod tag;
pub use tag::{
    checkin_abschliessen, checkin_faellig, checkin_vorschau, checkout_abschliessen,
    checkout_vorschau, dein_tag, fristen, punkt_abhaken, punkt_abhaken_am, CheckinVorschau,
    CheckoutVorschau, Frist, FristArt, PunktArt, TagesPunkt,
};

/// From this many days without a learning session the coach starts at stage 2.
const SICHERER_EINSTIEG_TAGE: i64 = 2;

/// A learning day starts at this hour, not at midnight (`docs/format/heute.md`, "Lerntag").
pub const TAGWECHSEL_STUNDE: i64 = 4;
/// `art` of the evening check-out in `journal/`: `{art:"checkout", satz?}`.
pub const ART_CHECKOUT: &str = "checkout";
/// Longer answers to "Was war verwirrend?" are rejected when written, never cut.
pub const MAX_SATZ_ZEICHEN: usize = 500;

/// The learning day of a moment: its calendar date four hours earlier, in its own offset, so
/// learning past midnight still belongs to the evening before.
pub fn lerntag(t: DateTime<FixedOffset>) -> NaiveDate {
    (t - Duration::hours(TAGWECHSEL_STUNDE)).date_naive()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fortsetzung {
    pub text: String,
    /// Event time, so callers can tell which of continuation and session is younger.
    pub zeitpunkt: String,
    pub lektion: Option<String>,
    pub schritt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LetzteSitzung {
    pub lektion: String,
    /// Title of the lesson file, if it can be found in the vault.
    pub titel: Option<String>,
    /// Number of distinct steps revealed in that session.
    pub schritte_erreicht: usize,
    pub zeitpunkt: String,
    /// The step the session was at last; `None` if it never left the intro.
    pub letzter_schritt: Option<String>,
    /// The session reached the end of the lesson (`ende{grund: fertig}`).
    pub fertig: bool,
    /// The learner's own key statement from that end, if any.
    pub kernaussage: Option<String>,
}

/// Where the main button of "Heute" opens the lesson.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Einstieg.ts"))]
pub struct Einstieg {
    pub lektion: String,
    pub titel: String,
    /// Step to open; `None`: from the beginning of the lesson.
    pub schritt: Option<String>,
    /// 1-based position of that step for "Schritt n/m" (1 from the beginning).
    pub nummer: usize,
    pub schritte: usize,
    /// Coach stage 2: the last learning session is at least two days ago, so
    /// the lesson reopens at a step the learner has already mastered.
    pub sicher: bool,
}

/// Pre-filled check-out: the key statement after a finished lesson, else
/// where to go on. Lesson and step are stored with the continuation mark.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Checkout {
    pub vorschlag: String,
    pub lektion: Option<String>,
    pub schritt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Heute {
    pub fortsetzung: Option<Fortsetzung>,
    pub letzte_sitzung: Option<LetzteSitzung>,
    pub tage_seit_letzter_lernsitzung: Option<i64>,
    pub sicherer_einstieg: bool,
    /// `None`: nothing to continue (or the lesson is gone or broken), so the
    /// learner picks a lesson.
    pub weiter: Option<Einstieg>,
    pub checkout: Checkout,
    /// The learning day of `jetzt` ([`lerntag`]): Home changes day at the first call after 4 am.
    pub lerntag: NaiveDate,
    /// The whiteboard used last, only if that is younger than the last lesson session and a
    /// continuation mark with a lesson: then going on means this whiteboard, not `weiter`.
    pub whiteboard: Option<Whiteboard>,
    /// The open to-dos in the order Home shows them ([`todo::offene`]), without paused subjects.
    pub todos: Vec<Todo>,
    /// A check-out was written in the learning day of `jetzt`: Home offers nothing due until the
    /// next learning day (learning stays possible).
    pub ruhe: bool,
    /// The confusion sentence of the youngest check-out of an earlier learning day, for the
    /// tutor's opening question. `None` if that check-out had none; older ones do not fill in.
    pub startfrage: Option<String>,
    /// True until a check-in or check-out has been recorded for `lerntag` (0.8.20, D1).
    pub checkin_faellig: bool,
    /// Points chosen in today's check-in ("Dein Tag", 0.8.20, D1).
    pub dein_tag: Vec<TagesPunkt>,
    /// Deadlines collected from sheets, open to-dos with `bis`, and upcoming exam dates (0.8.20, D1).
    pub fristen: Vec<Frist>,
}

/// What the learner accomplished on this learning day, for the evening check-out.
/// Only accomplishments: no undone items, no minutes, no points, no streaks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Dazugekommen.ts"))]
pub struct Dazugekommen {
    /// Whiteboard approaches solved alone (`wb_ansatz`, `urteil: "allein"`, `hilfe: 0`).
    pub anfaenge_allein: u32,
    /// Whiteboard exercise parts worked through alone (`wb_teilaufgabe`).
    pub durchgerechnet_allein: u32,
    /// Cards reviewed (`review`, excluding rated tasks).
    pub karten: u32,
    /// Topics that received their first whiteboard evidence on this learning day.
    pub themen_neu: u32,
    /// Learning lessons finished on this learning day (`ende{grund: fertig}`), without kept-back
    /// exam lessons.
    pub lektionen_fertig: u32,
}

/// Evening check-out ("Schluss für heute"): what was added today. Computed on every call, never
/// stored.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbendCheckout.ts"))]
pub struct AbendCheckout {
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub lerntag: NaiveDate,
    pub dazugekommen: Dazugekommen,
}

fn zeit(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(e.get("t")?.as_str()?).ok()
}

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

pub fn heute(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Heute> {
    // Events are sorted by time, so "last" means youngest.
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    let heute_tag = lerntag(jetzt);
    let (ruhe, startfrage) = checkout_stand(journal, heute_tag);
    let fortsetzung = journal
        .iter()
        .rev()
        .find(|e| {
            // A mark without text (written by an older or foreign client) must not hide
            // the real one.
            text(e, "art") == Some("fortsetzung")
                && text(e, "text").is_some_and(|t| !t.trim().is_empty())
        })
        .map(|e| Fortsetzung {
            text: text(e, "text").unwrap_or_default().to_string(),
            zeitpunkt: text(e, "t").unwrap_or_default().to_string(),
            lektion: text(e, "lektion")
                .filter(|l| !l.is_empty())
                .map(str::to_string),
            schritt: text(e, "schritt")
                .filter(|l| !l.is_empty())
                .map(str::to_string),
        });

    let sitzungen_log = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
    let sitzungen = &sitzungen_log.events;
    let letzter_start = letzter_lernstart(sitzungen, None);
    let mut zuletzt_aktiv = None;
    let (letzte_sitzung, tage) = match letzter_start {
        Some(start) => {
            let lektion = text(start, "lektion").unwrap_or_default().to_string();
            let Lauf {
                eigene,
                schritte,
                ende,
            } = lauf(sitzungen, start);
            let erreicht: BTreeSet<&str> = schritte.iter().copied().collect();
            let t = zeit(start).expect("filtered above");
            zuletzt_aktiv = eigene.iter().filter_map(|e| zeit(e)).max().or(Some(t));
            let tage = lerntag(jetzt)
                .signed_duration_since(lerntag(t))
                .num_days()
                .max(0);
            let sitzung = LetzteSitzung {
                titel: lektions_titel(vault, &lektion),
                lektion,
                schritte_erreicht: erreicht.len(),
                zeitpunkt: text(start, "t").unwrap_or_default().to_string(),
                letzter_schritt: schritte.last().map(|s| s.to_string()),
                fertig: ende.is_some(),
                kernaussage: ende
                    .and_then(|e| text(e, "kernaussage"))
                    .map(str::trim)
                    .filter(|k| !k.is_empty())
                    .map(str::to_string),
            };
            (Some(sitzung), Some(tage))
        }
        None => (None, None),
    };
    let sicherer_einstieg = tage.is_some_and(|t| t >= SICHERER_EINSTIEG_TAGE);

    // The younger of check-out and session says where to go on: a check-out
    // written after learning wins, learning after a check-out overrides it.
    let fortsetzung_juenger = match (&fortsetzung, zuletzt_aktiv) {
        (Some(f), Some(aktiv)) => {
            DateTime::parse_from_rfc3339(&f.zeitpunkt).is_ok_and(|t| t >= aktiv)
        }
        (Some(_), None) => true,
        (None, _) => false,
    };
    let mit_lektion = fortsetzung.as_ref().is_some_and(|f| f.lektion.is_some());
    let ziel: Option<(String, Option<String>)> = if fortsetzung_juenger && mit_lektion {
        fortsetzung
            .as_ref()
            .and_then(|f| Some((f.lektion.clone()?, f.schritt.clone())))
    } else {
        letzte_sitzung.as_ref().map(|s| {
            // A finished lesson starts over from the beginning.
            let schritt = (!s.fertig).then(|| s.letzter_schritt.clone()).flatten();
            (s.lektion.clone(), schritt)
        })
    };

    let mut weiter = None;
    let mut fortsetzen_bei = None;
    if let Some((lektion, schritt)) = &ziel {
        if let Some((titel, ids)) = lektion_laden(vault, lektion) {
            let k = position(&ids, schritt.as_deref());
            fortsetzen_bei = Some((titel.clone(), nummer(k), ids.len()));
            let start = match k {
                Some(k) if sicherer_einstieg => Some(sicherer_schritt(sitzungen, lektion, &ids, k)),
                k => k,
            };
            weiter = Some(Einstieg {
                lektion: lektion.clone(),
                titel,
                schritt: start.map(|i| ids[i].clone()),
                nummer: start.map_or(1, |i| i + 1),
                schritte: ids.len(),
                sicher: sicherer_einstieg && start.is_some(),
            });
        }
    }

    let checkout = match (&fortsetzung, &letzte_sitzung) {
        (Some(f), _) if fortsetzung_juenger => Checkout {
            vorschlag: f.text.clone(),
            lektion: f.lektion.clone(),
            schritt: f.schritt.clone(),
        },
        (_, Some(s)) => {
            let (lektion, schritt) = ziel.clone().unwrap_or((s.lektion.clone(), None));
            let vorschlag = match (&s.kernaussage, &fortsetzen_bei) {
                (Some(k), _) if s.fertig => k.clone(),
                (_, Some((titel, n, m))) if !s.fertig => {
                    format!("Weiter bei „{titel}“, Schritt {n}/{m}.")
                }
                _ => fortsetzung
                    .as_ref()
                    .map(|f| f.text.clone())
                    .unwrap_or_default(),
            };
            Checkout {
                vorschlag,
                lektion: Some(lektion),
                schritt,
            }
        }
        _ => Checkout {
            vorschlag: String::new(),
            lektion: None,
            schritt: None,
        },
    };

    // A lesson kept back for the mock exam is left out, title included: app and MCP show this.
    let zurueck = |l: Option<&str>| match l.and_then(|l| l.parse::<Id>().ok()) {
        Some(id) => crate::steuerung::ist_zurueckgehalten(vault, id),
        None => Ok(false),
    };
    let mut fortsetzung = fortsetzung;
    if zurueck(fortsetzung.as_ref().and_then(|f| f.lektion.as_deref()))? {
        fortsetzung = None;
    }
    let mut letzte_sitzung = letzte_sitzung;
    if zurueck(letzte_sitzung.as_ref().map(|s| s.lektion.as_str()))? {
        letzte_sitzung = None;
    }
    if zurueck(weiter.as_ref().map(|w| w.lektion.as_str()))? {
        weiter = None;
    }
    let mut checkout = checkout;
    if zurueck(checkout.lektion.as_deref())? {
        checkout = Checkout {
            vorschlag: String::new(),
            lektion: None,
            schritt: None,
        };
    }

    // Whiteboard events carry no `sitzung`, so the lesson logic above never sees them.
    let lektion_zuletzt = zuletzt_aktiv.max(
        fortsetzung
            .as_ref()
            .filter(|f| f.lektion.is_some())
            .and_then(|f| DateTime::parse_from_rfc3339(&f.zeitpunkt).ok()),
    );
    let whiteboard = whiteboards::liste(vault)?.into_iter().next().filter(|w| {
        DateTime::parse_from_rfc3339(&w.zuletzt)
            .is_ok_and(|t| lektion_zuletzt.is_none_or(|l| t > l))
    });

    Ok(Heute {
        fortsetzung,
        letzte_sitzung,
        sicherer_einstieg,
        tage_seit_letzter_lernsitzung: tage,
        weiter,
        checkout,
        lerntag: heute_tag,
        whiteboard,
        todos: {
            let pausen = crate::pause::pausen_aus(journal);
            todo::offene(vault)?
                .into_iter()
                .filter(|t| {
                    !t.fach
                        .is_some_and(|f| crate::pause::pausiert(&pausen, f, heute_tag))
                })
                .collect()
        },
        ruhe,
        startfrage,
        checkin_faellig: tag::checkin_faellig_aus(journal, heute_tag),
        dein_tag: tag::dein_tag_aus(vault, journal, heute_tag)?,
        fristen: tag::fristen_aus(vault, journal, heute_tag, None)?,
    })
}

/// Whether a check-out was written in `heute_tag`, and the confusion sentence of the youngest
/// check-out of an earlier learning day (if that check-out had one; older ones do not fill in).
fn checkout_stand(journal: &[Event], heute_tag: NaiveDate) -> (bool, Option<String>) {
    let checkouts: Vec<checkin::Checkout> =
        journal.iter().filter_map(checkin::checkout_lesen).collect();
    let ruhe = checkouts.iter().any(|c| c.tag == heute_tag);
    // Youngest check-out of an earlier learning day: largest tag, then last in log order.
    let startfrage = checkouts
        .iter()
        .enumerate()
        .filter(|(_, c)| c.tag < heute_tag)
        .max_by_key(|(i, c)| (c.tag, *i))
        .and_then(|(_, c)| c.satz.clone());
    (ruhe, startfrage)
}

/// The youngest learning start (`start` with `modus: "lern"`), of one lesson if given.
pub(crate) fn letzter_lernstart<'a>(
    sitzungen: &'a [Event],
    lektion: Option<&str>,
) -> Option<&'a Event> {
    sitzungen.iter().rev().find(|e| {
        text(e, "art") == Some("start")
            && text(e, "modus") == Some("lern")
            && text(e, "lektion").is_some_and(|l| !l.is_empty() && lektion.is_none_or(|x| x == l))
            && zeit(e).is_some()
    })
}

/// A learning session reached the end of its lesson. The one rule for "Heute", the lesson
/// list, the plan and the MCP bridge.
fn ist_fertig(e: &Event) -> bool {
    text(e, "art") == Some("ende") && text(e, "grund") == Some("fertig")
}

/// The events of the session that `start` opened, its steps in order and its end, if finished.
pub(crate) struct Lauf<'a> {
    pub(crate) eigene: Vec<&'a Event>,
    pub(crate) schritte: Vec<&'a str>,
    ende: Option<&'a Event>,
}

pub(crate) fn lauf<'a>(sitzungen: &'a [Event], start: &Event) -> Lauf<'a> {
    // Without a session id, steps cannot be assigned to this session.
    let eigene: Vec<&Event> = match text(start, "sitzung").filter(|i| !i.is_empty()) {
        Some(id) => sitzungen
            .iter()
            .filter(|e| text(e, "sitzung") == Some(id))
            .collect(),
        None => Vec::new(),
    };
    let schritte = eigene
        .iter()
        .filter(|e| text(e, "art") == Some("schritt"))
        .filter_map(|e| text(e, "schritt"))
        .collect();
    let ende = eigene.iter().copied().find(|e| ist_fertig(e));
    Lauf {
        eigene,
        schritte,
        ende,
    }
}

fn position(ids: &[String], schritt: Option<&str>) -> Option<usize> {
    schritt.and_then(|s| ids.iter().position(|i| i == s))
}

/// 1-based number for "Schritt n/m"; 1 from the beginning.
fn nummer(k: Option<usize>) -> usize {
    k.map_or(1, |k| k + 1)
}

/// Lessons (IDs) with at least one learning session that reached the end (`ende{grund: fertig}`).
pub fn abgeschlossene(sitzungen: &[Event]) -> BTreeSet<String> {
    let lektion_von: std::collections::BTreeMap<&str, &str> = sitzungen
        .iter()
        .filter(|e| text(e, "art") == Some("start") && text(e, "modus") == Some("lern"))
        .filter_map(|e| Some((text(e, "sitzung")?, text(e, "lektion")?)))
        .collect();
    sitzungen
        .iter()
        .filter(|e| ist_fertig(e))
        .filter_map(|e| lektion_von.get(text(e, "sitzung")?))
        .map(|l| l.to_string())
        .collect()
}

/// Where the youngest learning session of `lektion` stopped, as (step, steps): the same numbers
/// as "Weiter bei …, Schritt n/m". `None` without a session, after a finished one, or if the
/// lesson does not load.
pub fn bei_schritt(vault: &Vault, sitzungen: &[Event], lektion: &str) -> Option<(usize, usize)> {
    let l = lauf(sitzungen, letzter_lernstart(sitzungen, Some(lektion))?);
    if l.ende.is_some() {
        return None;
    }
    let (_, ids) = lektion_laden(vault, lektion)?;
    Some((
        nummer(position(&ids, l.schritte.last().copied())),
        ids.len(),
    ))
}

/// The latest step up to `k` whose most recent grade is "gut": after a break
/// the learner starts with something that worked, then meets the open step
/// again. Without such a step it goes one step back (already seen).
fn sicherer_schritt(sitzungen: &[Event], lektion: &str, ids: &[String], k: usize) -> usize {
    // Events per session of this lesson, oldest session first (events are sorted by time).
    let mut reihen: Vec<(&str, Vec<Event>)> = Vec::new();
    for e in sitzungen
        .iter()
        .filter(|e| text(e, "lektion") == Some(lektion))
    {
        let Some(id) = text(e, "sitzung") else {
            continue;
        };
        match reihen.iter_mut().find(|(s, _)| *s == id) {
            Some((_, v)) => v.push(e.clone()),
            None => reihen.push((id, vec![e.clone()])),
        }
    }
    let zuletzt_gut = |schritt: &str| {
        reihen
            .iter()
            .rev()
            .find_map(|(_, ev)| ablauf::note(ev, schritt))
            == Some(Note::Gut)
    };
    (0..=k)
        .rev()
        .find(|&i| zuletzt_gut(&ids[i]))
        .unwrap_or(k.saturating_sub(1))
}

/// Title and step IDs of a lesson that loads without errors.
fn lektion_laden(vault: &Vault, id: &str) -> Option<(String, Vec<String>)> {
    let objekt = objekte::find(vault, id.parse::<Id>().ok()?).ok()??;
    if objekt.doc.get_str("typ") != Some(Typ::Lektion.as_str()) {
        return None;
    }
    let text = std::fs::read_to_string(&objekt.path).ok()?;
    let lektion = lektion::lade(&text).ok()?;
    Some((
        objekt.titel().to_string(),
        lektion.schritte.into_iter().map(|s| s.id).collect(),
    ))
}

/// Title even of a lesson with errors, so "Heute" can still name it.
fn lektions_titel(vault: &Vault, id: &str) -> Option<String> {
    let objekt = objekte::find(vault, id.parse::<Id>().ok()?).ok()??;
    Some(objekt.titel().to_string())
}

/// Returns the device name, creating and storing a random one the first time. Every device
/// needs its own name so that log files stay one per device (FORMAT.md, rule 6).
pub fn ensure_device(vault: &Vault) -> Result<String> {
    if let Some(name) = vault.device()? {
        return Ok(name);
    }
    let ulid = ulid::Ulid::new().to_string().to_lowercase();
    let name = format!("geraet-{}", &ulid[ulid.len() - 6..]);
    vault.set_device(&name)?;
    Ok(name)
}

/// Appends a `fortsetzung` event to the journal.
pub fn checkout(
    vault: &Vault,
    text: &str,
    lektion: Option<&str>,
    schritt: Option<&str>,
) -> Result<()> {
    let text = text.trim();
    if text.is_empty() {
        return Err(Error::InvalidEvent(
            "continuation mark needs a text".to_string(),
        ));
    }
    let mut e = Event::new();
    e.insert("art".into(), "fortsetzung".into());
    e.insert("text".into(), text.into());
    if let Some(l) = lektion {
        e.insert("lektion".into(), l.into());
    }
    if let Some(s) = schritt {
        e.insert("schritt".into(), s.into());
    }
    let device = ensure_device(vault)?;
    log::append(&vault.path("journal"), &device, e)?;
    Ok(())
}

/// Learning days in the week of `jetzt` (Monday through `lerntag(jetzt)`) on which the learner
/// completed at least one piece of evidence alone (without help). Sorted ascending.
pub fn woche_geschafft(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<NaiveDate>> {
    let heute_tag = lerntag(jetzt);
    let montag = heute_tag - Duration::days(i64::from(heute_tag.weekday().num_days_from_monday()));
    let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Verlauf)?;
    let reviews = zuruecksetzen::lesen(vault, "reviews", Sicht::Verlauf)?;
    let fortschritt = zuruecksetzen::lesen(vault, "fortschritt", Sicht::Verlauf)?;
    let mut tage = BTreeSet::new();
    for t in crate::gehirn::lernstand::allein_zeiten(
        &sitzungen.events,
        &reviews.events,
        &fortschritt.events,
    ) {
        if t <= jetzt {
            let d = lerntag(t);
            if d >= montag && d <= heute_tag {
                tage.insert(d);
            }
        }
    }
    Ok(tage.into_iter().collect())
}

/// Accomplishments of the learning day of `jetzt` up to `jetzt` (only what was done, never
/// undone items, minutes, points or streaks).
fn dazugekommen(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Dazugekommen> {
    let heute_tag = lerntag(jetzt);
    let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Verlauf)?;
    let reviews = zuruecksetzen::lesen(vault, "reviews", Sicht::Verlauf)?;
    let wb = lernstand::wb_tag(&sitzungen.events, jetzt);

    let karten = reviews
        .events
        .iter()
        .filter(|e| text(e, "art") == Some("review") && text(e, "quelle") != Some("aufgabe"))
        .filter(|e| zeit(e).is_some_and(|t| lerntag(t) == heute_tag && t <= jetzt))
        .count() as u32;

    let zurueck = steuerung::zurueckgehaltene_lektionen(vault)?;
    let lektion_von: BTreeMap<&str, &str> = sitzungen
        .events
        .iter()
        .filter(|e| text(e, "art") == Some("start") && text(e, "modus") == Some("lern"))
        .filter_map(|e| Some((text(e, "sitzung")?, text(e, "lektion")?)))
        .collect();
    let lektionen_fertig: BTreeSet<&str> = sitzungen
        .events
        .iter()
        .filter(|e| ist_fertig(e))
        .filter(|e| zeit(e).is_some_and(|t| lerntag(t) == heute_tag && t <= jetzt))
        .filter_map(|e| lektion_von.get(text(e, "sitzung")?).copied())
        .filter(|l| !l.parse::<Id>().is_ok_and(|id| zurueck.contains(&id)))
        .collect();

    Ok(Dazugekommen {
        anfaenge_allein: wb.anfaenge_allein,
        durchgerechnet_allein: wb.durchgerechnet_allein,
        karten,
        themen_neu: wb.themen_neu,
        lektionen_fertig: lektionen_fertig.len() as u32,
    })
}

/// Preview of the evening check-out: what was added on the learning day of `jetzt`. Reads only.
pub fn abend_vorschau(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<AbendCheckout> {
    Ok(AbendCheckout {
        lerntag: lerntag(jetzt),
        dazugekommen: dazugekommen(vault, jetzt)?,
    })
}

/// Closes the evening ("Schluss für heute"): appends `{art:"checkout", satz?}` to `journal/` and
/// returns what was added today. A `satz` over
/// [`MAX_SATZ_ZEICHEN`] characters is rejected without writing; an empty or missing `satz` omits
/// the field.
pub fn abend_abschliessen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    satz: Option<&str>,
) -> Result<AbendCheckout> {
    let satz = satz.map(str::trim).filter(|s| !s.is_empty());
    if satz.is_some_and(|s| s.chars().count() > MAX_SATZ_ZEICHEN) {
        return Err(Error::Rejected(format!(
            "Ein Satz hat höchstens {MAX_SATZ_ZEICHEN} Zeichen."
        )));
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_CHECKOUT.into());
    e.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    if let Some(s) = satz {
        e.insert("satz".into(), s.into());
    }
    log::append(&vault.path("journal"), &ensure_device(vault)?, e)?;
    abend_vorschau(vault, jetzt)
}

#[cfg(test)]
mod abend_tests;
#[cfg(test)]
mod tag_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn jetzt(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn logge(v: &Vault, ordner: &str, e: Value) {
        let Value::Object(m) = e else { panic!() };
        log::append(&v.path(ordner), "pc", m).unwrap();
    }

    #[test]
    fn empty_vault_has_nothing_to_continue() {
        let (_d, v) = vault();
        let h = heute(&v, jetzt("2026-11-02T10:00:00+01:00")).unwrap();
        assert_eq!(h.fortsetzung, None);
        assert_eq!(h.letzte_sitzung, None);
        assert_eq!(h.tage_seit_letzter_lernsitzung, None);
        assert!(!h.sicherer_einstieg);
    }

    #[test]
    fn youngest_continuation_wins() {
        let (_d, v) = vault();
        let t = |t: &str, x: &str| json!({"art":"fortsetzung","text":x,"lektion":"L1","schritt":"s-a","t":t});
        logge(&v, "journal", t("2026-11-02T20:00:00+01:00", "neu"));
        logge(&v, "journal", t("2026-11-01T20:00:00+01:00", "alt"));
        let h = heute(&v, jetzt("2026-11-03T10:00:00+01:00")).unwrap();
        let f = h.fortsetzung.unwrap();
        assert_eq!(f.text, "neu");
        assert_eq!(f.lektion.as_deref(), Some("L1"));
        assert_eq!(f.schritt.as_deref(), Some("s-a"));
    }

    #[test]
    fn two_day_rule_and_step_count() {
        let (_d, v) = vault();
        let base = |art: &str, t: &str| json!({"art":art,"lektion":"L1","modus":"lern","sitzung":"S1","t":t});
        logge(&v, "sitzungen", base("start", "2026-11-01T18:00:00+01:00"));
        for (s, t) in [("s-a", "18:01"), ("s-b", "18:05"), ("s-a", "18:06")] {
            let mut e = base("schritt", &format!("2026-11-01T{t}:00+01:00"));
            e["schritt"] = s.into();
            logge(&v, "sitzungen", e);
        }
        // A build session must not count as learning.
        logge(
            &v,
            "sitzungen",
            json!({"art":"start","modus":"bau","lektion":"L2","sitzung":"S2","t":"2026-11-02T12:00:00+01:00"}),
        );
        let h = heute(&v, jetzt("2026-11-02T09:00:00+01:00")).unwrap();
        assert_eq!(h.tage_seit_letzter_lernsitzung, Some(1));
        assert!(!h.sicherer_einstieg);
        let s = h.letzte_sitzung.unwrap();
        assert_eq!((s.lektion.as_str(), s.schritte_erreicht), ("L1", 2));

        let h = heute(&v, jetzt("2026-11-03T09:00:00+01:00")).unwrap();
        assert_eq!(h.tage_seit_letzter_lernsitzung, Some(2));
        assert!(h.sicherer_einstieg);
    }

    #[test]
    fn broken_line_is_skipped() {
        let (_d, v) = vault();
        checkout(&v, "Weiter bei Energie", Some("L1"), None).unwrap();
        let dir = v.path("journal");
        let datei = std::fs::read_dir(&dir)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let mut s = std::fs::read_to_string(&datei).unwrap();
        s.push_str("{kaputt\n");
        std::fs::write(&datei, s).unwrap();
        let h = heute(&v, jetzt("2026-11-03T09:00:00+01:00")).unwrap();
        assert_eq!(h.fortsetzung.unwrap().text, "Weiter bei Energie");
    }

    #[test]
    fn checkout_rejects_empty_text() {
        let (_d, v) = vault();
        for t in [
            "", "  ", "
	",
        ] {
            assert!(matches!(
                checkout(&v, t, Some("L1"), None),
                Err(Error::InvalidEvent(_))
            ));
        }
        // Nothing was written, not even a device file.
        assert_eq!(
            heute(&v, jetzt("2026-11-03T09:00:00+01:00"))
                .unwrap()
                .fortsetzung,
            None
        );
    }

    #[test]
    fn empty_continuation_in_log_is_ignored() {
        let (_d, v) = vault();
        checkout(&v, "Echt", Some("L1"), Some("s-a")).unwrap();
        // Written by hand, as another client might: younger, but without text.
        logge(
            &v,
            "journal",
            json!({"art":"fortsetzung","text":"  ","lektion":"L2","t":"2999-01-01T00:00:00+01:00"}),
        );
        let h = heute(&v, jetzt("2026-11-03T09:00:00+01:00")).unwrap();
        let f = h.fortsetzung.unwrap();
        assert_eq!(f.text, "Echt");
        assert_eq!(f.lektion.as_deref(), Some("L1"));
    }

    #[test]
    fn learning_day_changes_at_four_in_the_moments_own_offset() {
        let tag = |s: &str| lerntag(jetzt(s)).to_string();
        assert_eq!(tag("2026-11-26T23:59:00+01:00"), "2026-11-26");
        assert_eq!(tag("2026-11-27T01:30:00+01:00"), "2026-11-26");
        assert_eq!(tag("2026-11-27T03:59:59+01:00"), "2026-11-26");
        assert_eq!(tag("2026-11-27T04:00:00+01:00"), "2026-11-27");
        // The same instant in UTC is still 02:30, so it belongs to the day before there too.
        assert_eq!(tag("2026-11-27T02:30:00+00:00"), "2026-11-26");
        assert_eq!(ART_CHECKOUT, "checkout");
    }

    #[test]
    fn days_since_count_learning_days() {
        let (_d, v) = vault();
        logge(
            &v,
            "sitzungen",
            json!({"art":"start","lektion":"L1","modus":"lern","sitzung":"S1","t":"2026-11-01T23:30:00+01:00"}),
        );
        // Learning till after midnight is still the evening before; the new day comes at 4.
        let tage = |s: &str| {
            let h = heute(&v, jetzt(s)).unwrap();
            (h.tage_seit_letzter_lernsitzung, h.lerntag.to_string())
        };
        assert_eq!(
            tage("2026-11-02T01:00:00+01:00"),
            (Some(0), "2026-11-01".into())
        );
        assert_eq!(
            tage("2026-11-02T04:00:00+01:00"),
            (Some(1), "2026-11-02".into())
        );
        assert_eq!(
            tage("2026-11-03T03:59:00+01:00"),
            (Some(1), "2026-11-02".into())
        );
        assert_eq!(
            tage("2026-11-03T04:00:00+01:00"),
            (Some(2), "2026-11-03".into())
        );
    }

    #[test]
    fn whiteboard_used_after_the_lesson_is_where_to_go_on() {
        let (_d, v) = vault();
        let h = heute(&v, jetzt("2026-11-02T10:00:00+01:00")).unwrap();
        assert_eq!((h.whiteboard, h.todos), (None, vec![]));

        logge(
            &v,
            "sitzungen",
            json!({"art":"start","lektion":"L1","modus":"lern","sitzung":"S1","t":"2026-11-01T18:00:00+01:00"}),
        );
        let wb = whiteboards::anlegen_frei(&v, "Gauß", None, jetzt("2026-11-01T19:00:00+01:00"))
            .unwrap();
        let h = heute(&v, jetzt("2026-11-02T10:00:00+01:00")).unwrap();
        let w = h.whiteboard.unwrap();
        assert_eq!((w.id, w.titel.as_str()), (wb.id.clone(), "Gauß"));
        assert_eq!(w.zuletzt, "2026-11-01T19:00:00+01:00");

        // Back in the lesson afterwards: the lesson is where to go on again.
        logge(
            &v,
            "sitzungen",
            json!({"art":"schritt","lektion":"L1","schritt":"s-a","sitzung":"S1","t":"2026-11-01T20:00:00+01:00"}),
        );
        assert_eq!(
            heute(&v, jetzt("2026-11-02T10:00:00+01:00"))
                .unwrap()
                .whiteboard,
            None
        );

        // So is a younger continuation mark naming a lesson, but not one with only a text.
        whiteboards::oeffnen(&v, &wb.id, jetzt("2026-11-01T21:00:00+01:00")).unwrap();
        logge(
            &v,
            "journal",
            json!({"art":"fortsetzung","text":"Nur Text","t":"2026-11-01T22:00:00+01:00"}),
        );
        assert!(heute(&v, jetzt("2026-11-02T10:00:00+01:00"))
            .unwrap()
            .whiteboard
            .is_some());
        logge(
            &v,
            "journal",
            json!({"art":"fortsetzung","text":"Weiter","lektion":"L1","t":"2026-11-01T22:30:00+01:00"}),
        );
        assert_eq!(
            heute(&v, jetzt("2026-11-02T10:00:00+01:00"))
                .unwrap()
                .whiteboard,
            None
        );
    }

    #[test]
    fn open_todos_are_part_of_heute() {
        let (_d, v) = vault();
        let t = todo::anlegen(&v, "Blatt 6 abgeben", "2026-11-27".parse().ok(), false).unwrap();
        let h = heute(&v, jetzt("2026-11-26T10:00:00+01:00")).unwrap();
        assert_eq!(h.todos, vec![t.clone()]);
        let json = serde_json::to_value(&h).unwrap();
        assert_eq!(json["todos"][0]["bis"], json!("2026-11-27"));
        assert_eq!(json["lerntag"], json!("2026-11-26"));
        todo::abhaken(&v, t.id).unwrap();
        assert_eq!(
            heute(&v, jetzt("2026-11-26T10:00:00+01:00")).unwrap().todos,
            vec![]
        );
    }

    #[test]
    fn checkout_works_without_device_name() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        checkout(&v, "  Impuls  ", None, None).unwrap();
        let name = v.device().unwrap().unwrap();
        assert!(name.starts_with("geraet-") && name.len() == 13, "{name}");
        assert_eq!(ensure_device(&v).unwrap(), name);
        let h = heute(&v, chrono::Local::now().fixed_offset()).unwrap();
        assert_eq!(h.fortsetzung.unwrap().text, "Impuls");
    }

    #[test]
    fn empty_lesson_and_missing_session_id_are_ignored() {
        let (_d, v) = vault();
        logge(
            &v,
            "sitzungen",
            json!({"art":"start","modus":"lern","lektion":"","sitzung":"S1","t":"2026-11-01T18:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"start","modus":"lern","lektion":"L1","t":"2026-11-01T19:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"schritt","lektion":"L1","schritt":"s-a","t":"2026-11-01T19:01:00+01:00"}),
        );
        let h = heute(&v, jetzt("2026-11-01T20:00:00+01:00")).unwrap();
        let s = h.letzte_sitzung.unwrap();
        assert_eq!((s.lektion.as_str(), s.schritte_erreicht), ("L1", 0));
    }

    const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
    const TITEL: &str = "Federpendel (Beispiel)";

    /// Copy of the example vault: steps s-wette, s-ansatz, s-periode, s-auswahl, s-abschluss.
    fn beispiel() -> (tempfile::TempDir, Vault) {
        fn kopiere(von: &Path, nach: &Path) {
            std::fs::create_dir_all(nach).unwrap();
            for e in std::fs::read_dir(von).unwrap() {
                let e = e.unwrap();
                let ziel = nach.join(e.file_name());
                if e.file_type().unwrap().is_dir() {
                    kopiere(&e.path(), &ziel);
                } else {
                    std::fs::copy(e.path(), ziel).unwrap();
                }
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let von = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        kopiere(&von, dir.path());
        let v = Vault::open(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    /// One session of the example lesson on 1 Nov: each entry is (art, schritt, extra fields).
    fn sitzung(v: &Vault, id: &str, tag: &str, ereignisse: &[(&str, &str, Value)]) {
        let t = |m: usize| format!("2026-11-{tag}T18:{m:02}:00+01:00");
        logge(
            v,
            "sitzungen",
            json!({"art":"start","modus":"lern","lektion":LEKTION,"sitzung":id,"t":t(0)}),
        );
        for (i, (art, schritt, extra)) in ereignisse.iter().enumerate() {
            let mut e = json!({"art":art,"lektion":LEKTION,"sitzung":id,"t":t(i + 1)});
            if !schritt.is_empty() {
                e["schritt"] = (*schritt).into();
            }
            if let Value::Object(m) = extra {
                for (k, w) in m {
                    e[k] = w.clone();
                }
            }
            logge(v, "sitzungen", e);
        }
    }

    fn richtig() -> Value {
        json!({"text":"x","ergebnis":"richtig"})
    }

    fn bis_auswahl(v: &Vault) {
        sitzung(
            v,
            "S1",
            "01",
            &[
                ("schritt", "s-wette", json!({})),
                ("schritt", "s-ansatz", json!({})),
                ("versuch", "s-ansatz", richtig()),
                ("schritt", "s-periode", json!({})),
                (
                    "versuch",
                    "s-periode",
                    json!({"text":"y","ergebnis":"falsch"}),
                ),
                ("schritt", "s-auswahl", json!({})),
            ],
        );
    }

    #[test]
    fn a_lesson_kept_back_stays_out_of_heute() {
        for (wert, zu) in [("ja", true), ("true", true), ("false", false)] {
            let (d, v) = beispiel();
            let ordner = d
                .path()
                .join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
            std::fs::create_dir_all(&ordner).unwrap();
            std::fs::write(
                ordner.join("01M61H2E0000000000000000P2-wise.md"),
                format!("---\nid: 01M61H2E0000000000000000P2\ntyp: pruefung\nschema: 1\ntitel: WiSe\nart: pruefung\nunberuehrt: {wert}\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: [{LEKTION}]\n---\n"),
            )
            .unwrap();
            bis_auswahl(&v);
            let h = heute(&v, jetzt("2026-11-02T09:00:00+01:00")).unwrap();
            assert_eq!(h.weiter.is_none(), zu, "{wert}");
            assert_eq!(h.letzte_sitzung.is_none(), zu, "{wert}");
            assert_eq!(h.checkout.lektion.is_none(), zu, "{wert}");
        }
    }

    #[test]
    fn continues_at_the_step_of_the_last_session() {
        let (_d, v) = beispiel();
        bis_auswahl(&v);
        let h = heute(&v, jetzt("2026-11-02T09:00:00+01:00")).unwrap();
        let w = h.weiter.unwrap();
        assert_eq!(w.titel, TITEL);
        assert_eq!(w.schritt.as_deref(), Some("s-auswahl"));
        assert_eq!((w.nummer, w.schritte, w.sicher), (4, 5, false));
        assert_eq!(
            h.checkout,
            Checkout {
                vorschlag: format!("Weiter bei „{TITEL}“, Schritt 4/5."),
                lektion: Some(LEKTION.into()),
                schritt: Some("s-auswahl".into()),
            }
        );
    }

    #[test]
    fn after_two_days_it_starts_with_the_last_step_graded_gut() {
        let (_d, v) = beispiel();
        bis_auswahl(&v);
        let h = heute(&v, jetzt("2026-11-03T09:00:00+01:00")).unwrap();
        let w = h.weiter.unwrap();
        assert_eq!(w.schritt.as_deref(), Some("s-ansatz"));
        assert_eq!((w.nummer, w.sicher), (2, true));
        // The check-out still remembers where the learner really was.
        assert_eq!(h.checkout.schritt.as_deref(), Some("s-auswahl"));
    }

    #[test]
    fn without_a_gut_step_the_safe_start_is_one_step_back() {
        let (_d, v) = beispiel();
        // Correct, but only after two hints: "nochmal", not safe.
        sitzung(
            &v,
            "S1",
            "01",
            &[
                ("schritt", "s-wette", json!({})),
                ("schritt", "s-ansatz", json!({})),
                ("hinweis", "s-ansatz", json!({"stufe":1})),
                ("hinweis", "s-ansatz", json!({"stufe":2})),
                ("versuch", "s-ansatz", richtig()),
                ("schritt", "s-periode", json!({})),
            ],
        );
        let w = heute(&v, jetzt("2026-11-04T09:00:00+01:00"))
            .unwrap()
            .weiter
            .unwrap();
        assert_eq!(w.schritt.as_deref(), Some("s-ansatz"));
        assert_eq!((w.nummer, w.sicher), (2, true));
    }

    #[test]
    fn the_latest_grade_of_a_step_counts() {
        let (_d, v) = beispiel();
        bis_auswahl(&v);
        // Later session: s-ansatz needed the solution this time.
        sitzung(
            &v,
            "S2",
            "02",
            &[
                ("schritt", "s-wette", json!({})),
                ("schritt", "s-ansatz", json!({})),
                ("loesung", "s-ansatz", json!({})),
                ("versuch", "s-ansatz", richtig()),
                ("schritt", "s-periode", json!({})),
                ("schritt", "s-auswahl", json!({})),
            ],
        );
        let w = heute(&v, jetzt("2026-11-05T09:00:00+01:00"))
            .unwrap()
            .weiter
            .unwrap();
        assert_eq!(w.schritt.as_deref(), Some("s-periode"));
    }

    #[test]
    fn a_finished_lesson_suggests_its_key_statement() {
        let (_d, v) = beispiel();
        sitzung(
            &v,
            "S1",
            "01",
            &[
                ("schritt", "s-wette", json!({})),
                (
                    "ende",
                    "",
                    json!({"grund":"fertig","kernaussage":" T wächst mit √m. "}),
                ),
            ],
        );
        let h = heute(&v, jetzt("2026-11-01T20:00:00+01:00")).unwrap();
        let w = h.weiter.unwrap();
        assert_eq!((w.schritt, w.nummer), (None, 1));
        assert_eq!(h.checkout.vorschlag, "T wächst mit √m.");
        assert_eq!(h.checkout.schritt, None);
    }

    #[test]
    fn a_younger_check_out_decides_where_to_go_on() {
        let (_d, v) = beispiel();
        bis_auswahl(&v);
        logge(
            &v,
            "journal",
            json!({"art":"fortsetzung","text":"Periode nochmal","lektion":LEKTION,
                   "schritt":"s-periode","t":"2026-11-01T21:00:00+01:00"}),
        );
        let h = heute(&v, jetzt("2026-11-02T09:00:00+01:00")).unwrap();
        assert_eq!(h.weiter.unwrap().schritt.as_deref(), Some("s-periode"));
        assert_eq!(h.checkout.vorschlag, "Periode nochmal");

        // Learning after the check-out overrides it again.
        sitzung(&v, "S2", "02", &[("schritt", "s-wette", json!({}))]);
        let h = heute(&v, jetzt("2026-11-02T20:00:00+01:00")).unwrap();
        assert_eq!(h.weiter.unwrap().schritt.as_deref(), Some("s-wette"));
    }

    #[test]
    fn a_missing_lesson_cannot_be_continued() {
        let (_d, v) = vault();
        checkout(&v, "Weiter", Some(LEKTION), Some("s-a")).unwrap();
        let h = heute(&v, chrono::Local::now().fixed_offset()).unwrap();
        assert_eq!(h.weiter, None);
        assert_eq!(h.checkout.vorschlag, "Weiter");
    }

    #[test]
    fn woche_geschafft_keeps_every_day_of_the_week_with_alone_evidence() {
        let (_d, v) = vault();
        // Monday (2026-11-23): whiteboard approach solved alone on Blatt 5.
        logge(
            &v,
            "sitzungen",
            json!({"art":"wb_ansatz","plan":"P5","urteil":"allein","hilfe":0,"t":"2026-11-23T15:00:00+01:00"}),
        );
        // Tuesday (2026-11-24): whiteboard task solved alone on Blatt 6.
        logge(
            &v,
            "sitzungen",
            json!({"art":"wb_teilaufgabe","plan":"P6","hilfe":0,"theorie":false,"t":"2026-11-24T16:00:00+01:00"}),
        );
        // Previous Sunday (2026-11-22): outside this week.
        logge(
            &v,
            "sitzungen",
            json!({"art":"wb_ansatz","plan":"P4","urteil":"allein","hilfe":0,"t":"2026-11-22T15:00:00+01:00"}),
        );
        // Wednesday (2026-11-25): Monday must still be filled alongside Tuesday.
        let tage = woche_geschafft(&v, jetzt("2026-11-25T10:00:00+01:00")).unwrap();
        assert_eq!(
            tage,
            vec![
                NaiveDate::from_ymd_opt(2026, 11, 23).unwrap(),
                NaiveDate::from_ymd_opt(2026, 11, 24).unwrap(),
            ]
        );
    }

    #[test]
    fn woche_geschafft_ignores_touched_or_helped_work_and_counts_alone_sources() {
        let (_d, v) = vault();
        // Monday: only touched / with help -> must NOT count.
        logge(
            &v,
            "sitzungen",
            json!({"art":"wb_plan","plan":"P1","titel":"Blatt 5","selbst":true,"t":"2026-11-23T10:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"wb_ansatz","plan":"P1","urteil":"allein","hilfe":1,"t":"2026-11-23T10:05:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"blatt_stand","blatt":"B1","nr":"1","stand":"hilfe","t":"2026-11-23T11:00:00+01:00"}),
        );
        logge(
            &v,
            "reviews",
            json!({"art":"review","karte":"K1","note":2,"t":"2026-11-23T12:00:00+01:00"}),
        );
        // Tuesday: sheet part solved alone -> counts.
        logge(
            &v,
            "sitzungen",
            json!({"art":"blatt_stand","blatt":"B1","nr":"2","stand":"allein","t":"2026-11-24T11:00:00+01:00"}),
        );
        // Wednesday: card recalled well (note 3) -> counts.
        logge(
            &v,
            "reviews",
            json!({"art":"review","karte":"K1","note":3,"t":"2026-11-25T12:00:00+01:00"}),
        );
        // Thursday: lesson step solved cleanly without help -> counts.
        logge(
            &v,
            "sitzungen",
            json!({"art":"start","modus":"lern","lektion":"L1","sitzung":"S1","t":"2026-11-26T09:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"schritt","lektion":"L1","sitzung":"S1","schritt":"s-1","t":"2026-11-26T09:01:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"versuch","lektion":"L1","sitzung":"S1","schritt":"s-1","ergebnis":"richtig","t":"2026-11-26T09:02:00+01:00"}),
        );

        let tage = woche_geschafft(&v, jetzt("2026-11-26T18:00:00+01:00")).unwrap();
        assert_eq!(
            tage,
            vec![
                NaiveDate::from_ymd_opt(2026, 11, 24).unwrap(),
                NaiveDate::from_ymd_opt(2026, 11, 25).unwrap(),
                NaiveDate::from_ymd_opt(2026, 11, 26).unwrap(),
            ]
        );
    }

    #[test]
    fn woche_geschafft_respects_four_am_learning_day() {
        let (_d, v) = vault();
        // Wednesday 01:00 belongs to Tuesday's learning day (2026-11-24), not Wednesday.
        logge(
            &v,
            "sitzungen",
            json!({"art":"wb_ansatz","plan":"P1","urteil":"allein","hilfe":0,"t":"2026-11-25T01:00:00+01:00"}),
        );
        let tage = woche_geschafft(&v, jetzt("2026-11-25T10:00:00+01:00")).unwrap();
        assert_eq!(tage, vec![NaiveDate::from_ymd_opt(2026, 11, 24).unwrap()]);
    }

    #[test]
    fn woche_geschafft_counts_alone_tutor_beleg_and_skips_withdrawn() {
        use crate::gefuehrt::{beleg_melden, beleg_zurueck, Beleg};

        const KNOTEN: &str = "01JC8Z5Q6V3T9X0M2K4N7R8S1A";
        let (_d, v) = vault();
        let k = v.path("knoten");
        std::fs::create_dir_all(&k).unwrap();
        std::fs::write(
            k.join(format!("{KNOTEN}-energie.md")),
            format!("---\nid: {KNOTEN}\ntyp: knoten\nschema: 1\ntitel: Energieerhaltung\naussage: x\n---\n"),
        )
        .unwrap();

        let melde = |ergebnis: &str, hilfe: Option<Value>| {
            beleg_melden(
                &v,
                &Beleg {
                    knoten: vec![KNOTEN.into()],
                    ergebnis: ergebnis.into(),
                    hilfe,
                    ..Beleg::default()
                },
            )
            .unwrap()
            .1
        };

        // Helped, worked-out, or partial tutor evidence must not fill the day.
        melde("richtig", Some(json!(1)));
        melde("richtig", Some(json!("vorgerechnet")));
        melde("teilweise", None);
        let now = chrono::Local::now().fixed_offset() + Duration::seconds(5);
        assert_eq!(woche_geschafft(&v, now).unwrap(), vec![]);

        // Clean alone tutor evidence fills today's learning day.
        let id = melde("richtig", None);
        let now = chrono::Local::now().fixed_offset() + Duration::seconds(5);
        assert_eq!(woche_geschafft(&v, now).unwrap(), vec![lerntag(now)]);

        // Withdrawing that evidence empties the day again.
        beleg_zurueck(&v, &id.to_string()).unwrap();
        assert_eq!(woche_geschafft(&v, now).unwrap(), vec![]);
    }

    #[test]
    fn heute_respects_learning_state_reset() {
        let (_d, v) = vault();
        let lektion = Id::new().to_string();
        let sitzung = Id::new().to_string();
        logge(
            &v,
            "sitzungen",
            json!({
                "art": "start",
                "modus": "lern",
                "sitzung": sitzung,
                "lektion": lektion,
                "t": "2026-11-20T10:00:00+01:00"
            }),
        );
        let vorher = heute(&v, jetzt("2026-11-21T10:00:00+01:00")).unwrap();
        assert!(vorher.letzte_sitzung.is_some());

        zuruecksetzen::zuruecksetzen(
            &v,
            &zuruecksetzen::Auswahl::default(),
            jetzt("2026-11-21T12:00:00+01:00"),
        )
        .unwrap();
        let nachher = heute(&v, jetzt("2026-11-21T13:00:00+01:00")).unwrap();
        assert!(nachher.letzte_sitzung.is_none());
        assert!(nachher.weiter.is_none());
    }
}
