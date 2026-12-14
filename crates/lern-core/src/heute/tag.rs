//! Daily flow (0.8.20, D1, D2): check-in once per learning day, new check-out (accomplishments,
//! note for tomorrow, tomorrow's plan with K2's suggestion), deadlines collected from sheets,
//! to-dos and the next open exam date per subject, and ticking points off by hand. A paused
//! subject (`pause`) is left out of all of it.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, FixedOffset, NaiveDate};
use serde::Serialize;

use crate::angaben;
use crate::blatt::{self, Blatt, TeilStand};
use crate::checkin::{self, Checkin, Checkout};
use crate::error::{Error, Result};
use crate::heute::{dazugekommen, lerntag, text, zeit, Dazugekommen};
use crate::log::{self, Event};
use crate::objekte::{self, Objekt, Typ};
use crate::pause::{self, Pause};
use crate::plan::{self, Plan, Posten};
use crate::todo::{self, Todo};
use crate::{Id, Vault};

/// Where a deadline comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FristArt.ts"))]
pub enum FristArt {
    Blatt,
    Todo,
    Termin,
    Posten,
}

/// One deadline collected from exercise sheets, to-dos with `bis`, or subject exam dates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Frist.ts"))]
pub struct Frist {
    /// ID of the sheet (`pruefung`) or to-do; `None` for an exam date on `fach.md`.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub id: Option<Id>,
    pub art: FristArt,
    pub titel: String,
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub tag: NaiveDate,
    /// Calendar days from the reference day; negative for overdue open to-dos.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub tage: i64,
    /// Raw ISO deadline string when a sheet specifies a time (e.g. `2026-12-15T15:00`).
    pub bis: Option<String>,
    /// Start of a submission window, if the sheet has `abgabe_ab`.
    pub ab: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub fach: Option<Id>,
    pub fach_titel: Option<String>,
    /// For sheets with tasks: solved alone vs total ("2 von 4 Aufgaben fertig").
    pub fertig: Option<u32>,
    pub gesamt: Option<u32>,
    /// Only to-dos (deadlines without a log) can be ticked off by hand.
    pub abhakbar: bool,
}

/// Kind of a point in "Dein Tag", check-in, or check-out (`docs/format/checkin.md`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PunktArt.ts"))]
pub enum PunktArt {
    Posten,
    Todo,
    Blatt,
}

/// One point of the day: a plan posten, a to-do/deadline, or a sheet with a deadline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TagesPunkt.ts"))]
pub struct TagesPunkt {
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub id: Id,
    pub art: PunktArt,
    pub titel: String,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub fach: Option<Id>,
    pub fach_titel: Option<String>,
    /// Plan ID for `Posten`, `None` otherwise.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub plan: Option<Id>,
    /// Deadline date for to-dos with `bis` or sheets with `abgabe`.
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub bis: Option<NaiveDate>,
    pub erledigt: bool,
    pub abhakbar: bool,
}

/// Data for the morning check-in ("Guten Morgen"): once per learning day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "CheckinVorschau.ts"))]
pub struct CheckinVorschau {
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub lerntag: NaiveDate,
    /// True when a check-in or check-out already took place on `lerntag` (no check-in after
    /// restart or during calm).
    pub erledigt: bool,
    /// Note from the youngest check-out of an earlier learning day ("Gestern vorgemerkt").
    pub notiz: Option<String>,
    /// Points planned for today in the youngest check-out of an earlier learning day.
    #[cfg_attr(feature = "ts", ts(type = "Array<string>"))]
    pub vorgewaehlt: Vec<Id>,
    /// Selectable points for today: this week's posten, open to-dos, open sheets with deadline,
    /// plus any `vorgewaehlt` points not already in that list.
    pub auswahl: Vec<TagesPunkt>,
    /// Deadlines collected from sheets, to-dos and exam dates.
    pub fristen: Vec<Frist>,
}

/// Data for the evening check-out ("Schluss für heute"): accomplishments, note, tomorrow's plan.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "CheckoutVorschau.ts"))]
pub struct CheckoutVorschau {
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub lerntag: NaiveDate,
    /// Points accomplished today (from "Dein Tag" and ticked off today). Only accomplishments.
    pub geschafft: Vec<TagesPunkt>,
    /// Counts of what was added today (whiteboard, cards, finished lessons).
    pub dazugekommen: Dazugekommen,
    #[cfg_attr(feature = "ts", ts(type = "string"))]
    pub morgen_tag: NaiveDate,
    /// Open points available to plan for tomorrow.
    pub morgen_auswahl: Vec<TagesPunkt>,
    /// Suggested points for tomorrow by K2's rules (`plan::tagesvorschlag`), each in
    /// `morgen_auswahl`.
    #[cfg_attr(feature = "ts", ts(type = "Array<string>"))]
    pub morgen_vorschlag: Vec<Id>,
}

/// Collects deadlines from exercise sheets, open to-dos with `bis`, and the next open exam date
/// per subject (`datum` and `termine` on `fach.md`), sorted by date ascending, without paused
/// subjects. Pass `fach` to filter to one subject (then shown even while paused).
pub fn fristen(vault: &Vault, heute_tag: NaiveDate, fach: Option<Id>) -> Result<Vec<Frist>> {
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    fristen_aus(vault, journal, heute_tag, fach)
}

pub(crate) fn fristen_aus(
    vault: &Vault,
    journal: &[Event],
    heute_tag: NaiveDate,
    fach: Option<Id>,
) -> Result<Vec<Frist>> {
    let (faecher, _) = objekte::list(vault, Typ::Fach)?;
    let fach_namen: HashMap<Id, String> = faecher
        .iter()
        .filter_map(|o| Some((o.id()?, o.titel().to_string())))
        .collect();

    // Asked for one subject (its own page), a paused one still shows its deadlines.
    let pausen = pause::pausen_aus(journal);
    let ruht =
        |f: Option<Id>| fach.is_none() && f.is_some_and(|f| pause::pausiert(&pausen, f, heute_tag));
    let mut out = Vec::new();

    // 1. Sheet deadlines (only open sheets with a deadline that has not passed).
    for (fach_titel, b) in blatt::alle_blaetter(vault, heute_tag)? {
        let Some(f) = &b.frist else { continue };
        if f.tage < 0 {
            continue;
        }
        let b_fach: Option<Id> = b.fach.parse().ok();
        if (fach.is_some() && b_fach != fach) || ruht(b_fach) {
            continue;
        }
        let gesamt = (!b.teile.is_empty()).then_some(b.teile.len() as u32);
        let fertig = gesamt.map(|_| b.allein);
        out.push(Frist {
            id: b.id.parse().ok(),
            art: FristArt::Blatt,
            titel: b.titel,
            tag: heute_tag + Duration::days(f.tage),
            tage: f.tage,
            bis: Some(f.bis.clone()),
            ab: f.ab.clone(),
            fach: b_fach,
            fach_titel: Some(fach_titel),
            fertig,
            gesamt,
            abhakbar: false,
        });
    }

    // 2. Open to-dos with `bis` (overdue stays, per docs/format/todos.md).
    let (alle_todos, erledigte_todos) = todo::lesen(journal);
    for t in alle_todos
        .into_iter()
        .filter(|t| !erledigte_todos.contains(&t.id))
    {
        let Some(bis) = t.bis else { continue };
        if (fach.is_some() && t.fach != fach) || ruht(t.fach) {
            continue;
        }
        let fach_titel = t.fach.and_then(|id| fach_namen.get(&id).cloned());
        out.push(Frist {
            id: Some(t.id),
            art: FristArt::Todo,
            titel: t.text,
            tag: bis,
            tage: (bis - heute_tag).num_days(),
            bis: None,
            ab: None,
            fach: t.fach,
            fach_titel,
            fertig: None,
            gesamt: None,
            abhakbar: true,
        });
    }

    // 3. The next open exam date per subject (`datum` and `termine`), Testpunkt 8.
    for o in &faecher {
        let Some(fid) = o.id() else { continue };
        if (fach.is_some() && Some(fid) != fach) || ruht(Some(fid)) {
            continue;
        }
        let mut termine: Vec<(NaiveDate, String)> = angaben::lies(&o.doc)
            .map(|a| a.termine)
            .unwrap_or_default()
            .into_iter()
            .map(|t| (t.datum, t.text.unwrap_or_else(|| "Prüfung".into())))
            .collect();
        termine.extend(angaben::tag(o.doc.meta.get("datum")).map(|d| (d, "Prüfung".into())));
        // `min_by_key` keeps the first of a tie, so a named date beats a bare `datum` that day.
        let Some((d, titel)) = termine
            .into_iter()
            .filter(|(d, _)| *d >= heute_tag)
            .min_by_key(|(d, _)| *d)
        else {
            continue;
        };
        out.push(Frist {
            id: None,
            art: FristArt::Termin,
            titel,
            tag: d,
            tage: (d - heute_tag).num_days(),
            bis: None,
            ab: None,
            fach: Some(fid),
            fach_titel: Some(o.titel().to_string()),
            fertig: None,
            gesamt: None,
            abhakbar: false,
        });
    }

    // 4. Dated posten of the active plans (`plaene/` as single source of truth).
    let (plaene, _) = plan::alle(vault)?;
    let hat_datierte_posten = plaene.iter().any(|(_, p)| {
        p.wochen.iter().any(|w| {
            w.faecher
                .iter()
                .any(|fw| fw.posten.iter().any(|po| po.tag.is_some()))
        })
    });
    if hat_datierte_posten {
        let refs: Vec<&Plan> = plaene.iter().map(|(_, p)| p).collect();
        let posten_titel = plan::posten_titel_von(vault, &refs)?;
        let belege = plan::fortschritt::Belege::laden(vault)?;
        let mut abgedeckt: Vec<std::ops::Range<NaiveDate>> = Vec::new();
        for (_, plan) in plaene.iter().rev() {
            let mut wochen_bereiche = Vec::new();
            for w in &plan.wochen {
                let ende = w.ab + Duration::days(7);
                wochen_bereiche.push(w.ab..ende);
                for fw in &w.faecher {
                    if (fach.is_some() && Some(fw.fach) != fach) || ruht(Some(fw.fach)) {
                        continue;
                    }
                    for p in &fw.posten {
                        let Some(d) = p.tag else { continue };
                        if abgedeckt.iter().any(|r| r.contains(&d))
                            || belege.posten_stand(p) == plan::PostenStand::Allein
                        {
                            continue;
                        }
                        let titel = posten_titel
                            .get(&p.id)
                            .cloned()
                            .unwrap_or_else(|| p.id.to_string());
                        out.push(Frist {
                            id: Some(p.id),
                            art: FristArt::Posten,
                            titel,
                            tag: d,
                            tage: (d - heute_tag).num_days(),
                            bis: None,
                            ab: None,
                            fach: Some(fw.fach),
                            fach_titel: fach_namen.get(&fw.fach).cloned(),
                            fertig: None,
                            gesamt: None,
                            abhakbar: true,
                        });
                    }
                }
            }
            abgedeckt.extend(wochen_bereiche);
        }
    }

    out.sort_by(|a, b| {
        a.tag
            .cmp(&b.tag)
            .then_with(|| a.art.cmp(&b.art))
            .then_with(|| a.titel.to_lowercase().cmp(&b.titel.to_lowercase()))
    });
    Ok(out)
}

/// Whether the morning check-in is due on the learning day of `jetzt`: true until either a
/// check-in or a check-out has been recorded for this learning day.
pub fn checkin_faellig(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<bool> {
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    Ok(checkin_faellig_aus(journal, lerntag(jetzt)))
}

pub(crate) fn checkin_faellig_aus(journal: &[Event], heute_tag: NaiveDate) -> bool {
    let (checkins, checkouts) = checkin::lesen(journal);
    !checkins.iter().any(|c| c.tag == heute_tag) && !checkouts.iter().any(|c| c.tag == heute_tag)
}

/// The points chosen for "Dein Tag" on the learning day of `jetzt` (youngest check-in wins).
pub fn dein_tag(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<TagesPunkt>> {
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    dein_tag_aus(vault, journal, lerntag(jetzt))
}

pub(crate) fn dein_tag_aus(
    vault: &Vault,
    journal: &[Event],
    heute_tag: NaiveDate,
) -> Result<Vec<TagesPunkt>> {
    let (checkins, _) = checkin::lesen(journal);
    let Some(c) = checkins.iter().rev().find(|c| c.tag == heute_tag) else {
        return Ok(Vec::new());
    };
    let k = Kontext::laden(vault, journal, heute_tag)?;
    Ok(c.punkte
        .iter()
        .filter_map(|&id| k.punkt(id))
        .filter(|p| !k.ruht(p.fach))
        .collect())
}

/// Preview of the morning check-in: note and pre-selected points from the youngest earlier
/// check-out, selectable points of this week, and deadlines. Reads only.
pub fn checkin_vorschau(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<CheckinVorschau> {
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    let heute_tag = lerntag(jetzt);
    let erledigt = !checkin_faellig_aus(journal, heute_tag);
    let (_, checkouts) = checkin::lesen(journal);
    let letzter = juengster_checkout_vor(&checkouts, heute_tag);
    let notiz = letzter.and_then(|c| c.notiz.clone());
    let vorgewaehlt = letzter.map(|c| c.morgen.clone()).unwrap_or_default();

    let k = Kontext::laden(vault, journal, heute_tag)?;
    let mut auswahl = k.auswahl_fuer_tag(heute_tag);
    let mut gesehen: HashSet<Id> = auswahl.iter().map(|p| p.id).collect();
    for &id in &vorgewaehlt {
        if gesehen.insert(id) {
            if let Some(p) = k.punkt(id).filter(|p| !k.ruht(p.fach)) {
                auswahl.push(p);
            }
        }
    }

    Ok(CheckinVorschau {
        lerntag: heute_tag,
        erledigt,
        notiz,
        vorgewaehlt,
        auswahl,
        fristen: fristen_aus(vault, journal, heute_tag, None)?,
    })
}

/// Saves the morning check-in (`{art:"checkin", tag, punkte}`) and returns "Dein Tag".
pub fn checkin_abschliessen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    punkte: &[Id],
) -> Result<Vec<TagesPunkt>> {
    let tag = lerntag(jetzt);
    checkin::checkin_schreiben_am(
        vault,
        &Checkin {
            tag,
            punkte: punkte.to_vec(),
        },
        Some(jetzt),
    )?;
    dein_tag(vault, jetzt)
}

/// Preview of the evening check-out (0.8.20): points accomplished today, counts added today,
/// and open points available for tomorrow with K2's suggestion for it. Reads only.
pub fn checkout_vorschau(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<CheckoutVorschau> {
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    let heute_tag = lerntag(jetzt);
    let morgen_tag = heute_tag + Duration::days(1);
    let k = Kontext::laden(vault, journal, heute_tag)?;

    let vorher = VorherStand::laden(vault, journal, heute_tag)?;
    // Accomplishments: only points finished on this learning day, not already done earlier.
    let mut geschafft = Vec::new();
    let mut gesehen = HashSet::new();
    let (checkins, _) = checkin::lesen(journal);
    if let Some(c) = checkins.iter().rev().find(|c| c.tag == heute_tag) {
        for &id in &c.punkte {
            if vorher.ist_erledigt(&k, id) {
                continue;
            }
            if let Some(p) = k.punkt(id) {
                if p.erledigt && gesehen.insert(p.id) {
                    geschafft.push(p);
                }
            }
        }
    }
    for e in journal {
        if !zeit(e).is_some_and(|t| lerntag(t) == heute_tag && t <= jetzt) {
            continue;
        }
        let id = match text(e, "art") {
            Some(plan::ART_POSTEN_ERLEDIGT) => text(e, "posten").and_then(|s| s.parse().ok()),
            Some(todo::ART_TODO_ERLEDIGT) => text(e, "todo").and_then(|s| s.parse().ok()),
            _ => None,
        };
        if let Some(id) = id {
            if !vorher.ist_erledigt(&k, id) && gesehen.insert(id) {
                if let Some(p) = k.punkt(id) {
                    geschafft.push(p);
                }
            }
        }
    }

    let k_morgen = Kontext::laden(vault, journal, morgen_tag)?;
    let mut morgen_auswahl = k_morgen.auswahl_fuer_tag(morgen_tag);
    let plan_morgen = plan::gilt_am(vault, morgen_tag)?;
    let mut morgen_vorschlag = Vec::new();
    for id in plan::regeln::tagesvorschlag(vault, plan_morgen.as_ref(), morgen_tag)?.ids() {
        // A rule may pick a sheet without a deadline, which the selection does not list.
        if !morgen_auswahl.iter().any(|p| p.id == id) {
            let Some(p) = k_morgen.punkt(id) else {
                continue;
            };
            morgen_auswahl.push(p);
        }
        morgen_vorschlag.push(id);
    }

    Ok(CheckoutVorschau {
        lerntag: heute_tag,
        geschafft,
        dazugekommen: dazugekommen(vault, jetzt)?,
        morgen_tag,
        morgen_auswahl,
        morgen_vorschlag,
    })
}

/// Closes the evening (0.8.20): writes `{art:"checkout", tag, notiz?, geschafft, morgen}` and
/// returns the check-out preview. Rejects notes over [`crate::heute::MAX_SATZ_ZEICHEN`] without
/// writing. Activates calm until 4 am the next morning.
pub fn checkout_abschliessen(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    notiz: Option<&str>,
    morgen: &[Id],
) -> Result<CheckoutVorschau> {
    let vorschau = checkout_vorschau(vault, jetzt)?;
    let geschafft: Vec<Id> = vorschau.geschafft.iter().map(|p| p.id).collect();
    checkin::checkout_schreiben_am(
        vault,
        &Checkout {
            tag: vorschau.lerntag,
            notiz: notiz.map(str::to_string),
            geschafft,
            morgen: morgen.to_vec(),
            satz: None,
        },
        Some(jetzt),
    )?;
    Ok(vorschau)
}

/// Ticks a point of "Dein Tag" off by hand: searches plan posten first, then to-dos
/// (`docs/format/checkin.md`). Idempotent; rejects unknown IDs and sheets.
/// When a plan posten points to an exercise sheet or one of its parts, marks open parts `allein`
/// in `sitzungen/` too so the sheet and deadline counts stay in sync.
pub fn punkt_abhaken(vault: &Vault, id: Id) -> Result<()> {
    punkt_abhaken_am(vault, id, chrono::Local::now().fixed_offset())
}

pub fn punkt_abhaken_am(vault: &Vault, id: Id, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let (plaene, _) = plan::alle(vault)?;
    if let Some((_, p)) = plaene
        .iter()
        .rev()
        .find(|(_, p)| p.posten().any(|x| x.id == id))
    {
        if let Some(pid) = p.posten().find(|x| x.id == id).and_then(|pos| pos.pruefung) {
            if let Some(g) = crate::uebersicht::finde_pruefung(vault, pid)?
                .filter(|g| g.pruefung.art == crate::altpruefung::Art::Uebung)
            {
                let pos = p.posten().find(|x| x.id == id);
                let nr_filter = pos.and_then(|x| x.nr.as_deref());
                let sitzungen_log = crate::zuruecksetzen::lesen(
                    vault,
                    "sitzungen",
                    crate::zuruecksetzen::Sicht::Lernstand,
                )?;
                let stand_map: HashMap<String, TeilStand> = blatt::antworten(&sitzungen_log.events)
                    .into_iter()
                    .filter(|a| a.blatt == pid)
                    .map(|a| (a.nr, a.stand))
                    .collect();
                let pid_str = pid.to_string();
                let teile: Vec<&str> = g
                    .pruefung
                    .teilaufgaben
                    .iter()
                    .filter(|t| nr_filter.is_none_or(|nr| t.nr == nr))
                    .map(|t| t.nr.as_str())
                    .filter(|nr| stand_map.get(*nr) != Some(&TeilStand::Allein))
                    .collect();
                if !teile.is_empty() {
                    crate::heute::ensure_device(vault)?;
                    for nr in teile {
                        blatt::stand_setzen(vault, &pid_str, nr, TeilStand::Allein, jetzt)?;
                    }
                }
            }
        }
        return plan::posten_abhaken(vault, p.id, id);
    }
    let journal_log = log::read_shared(&vault.path("journal"))?;
    let journal = &journal_log.events;
    if todo::lesen(journal).0.iter().any(|t| t.id == id) {
        return todo::abhaken(vault, id);
    }
    Err(Error::Rejected(
        "Diesen Punkt gibt es nicht oder er lässt sich nicht von Hand abhaken.".into(),
    ))
}

fn juengster_checkout_vor(checkouts: &[Checkout], heute_tag: NaiveDate) -> Option<&Checkout> {
    checkouts
        .iter()
        .enumerate()
        .filter(|(_, c)| c.tag < heute_tag)
        .max_by_key(|(i, c)| (c.tag, *i))
        .map(|(_, c)| c)
}

/// Cached vault state for resolving point IDs in order: plan posten -> to-do -> sheet.
struct Kontext<'a> {
    vault: &'a Vault,
    heute_tag: NaiveDate,
    plaene: Vec<Plan>,
    abgehakt_posten: HashSet<Id>,
    todos: Vec<Todo>,
    erledigt_todos: HashSet<Id>,
    blaetter: Vec<(String, Blatt)>,
    fach_namen: HashMap<Id, String>,
    pausen: std::collections::BTreeMap<Id, Vec<Pause>>,
}

impl<'a> Kontext<'a> {
    fn laden(vault: &'a Vault, journal: &[Event], heute_tag: NaiveDate) -> Result<Self> {
        let plaene = plan::alle(vault)?.0.into_iter().map(|(_, p)| p).collect();
        let abgehakt_posten = plan::abgehakte_posten(journal);
        let (todos, erledigt_todos) = todo::lesen(journal);
        let blaetter = blatt::alle_blaetter(vault, heute_tag)?;
        let fach_namen = objekte::list(vault, Typ::Fach)?
            .0
            .into_iter()
            .filter_map(|o: Objekt| Some((o.id()?, o.titel().to_string())))
            .collect();
        Ok(Self {
            vault,
            heute_tag,
            plaene,
            abgehakt_posten,
            todos,
            erledigt_todos,
            blaetter,
            fach_namen,
            pausen: pause::pausen_aus(journal),
        })
    }

    /// The subject is paused on this day: its points stay out of the day (D2).
    fn ruht(&self, fach: Option<Id>) -> bool {
        fach.is_some_and(|f| pause::pausiert(&self.pausen, f, self.heute_tag))
    }

    /// Resolves one point ID in the format's order: plan posten -> to-do -> sheet.
    fn punkt(&self, id: Id) -> Option<TagesPunkt> {
        // 1. Plan posten (active plan first, then youngest to oldest).
        for p in self.plaene.iter().rev() {
            for w in &p.wochen {
                for fw in &w.faecher {
                    if let Some(pos) = fw.posten.iter().find(|x| x.id == id) {
                        return Some(self.aus_posten(p.id, fw.fach, pos));
                    }
                }
            }
        }
        // 2. To-do (including ticked-off ones so they stay visible as done in "Dein Tag").
        if let Some(t) = self.todos.iter().find(|t| t.id == id) {
            return Some(self.aus_todo(t));
        }
        // 3. Sheet.
        let id_str = id.to_string();
        if let Some((fach_titel, b)) = self.blaetter.iter().find(|(_, b)| b.id == id_str) {
            return self.aus_blatt(fach_titel, b);
        }
        None
    }

    /// Open selectable points for a day: open posten of its week, open to-dos, open sheets with
    /// deadline.
    fn auswahl_fuer_tag(&self, tag: NaiveDate) -> Vec<TagesPunkt> {
        let mut out = Vec::new();
        let mut gesehen = HashSet::new();

        if let Some(plan) = self.plaene.iter().rfind(|p| p.woche(tag).is_some()) {
            if let Some(w) = plan.woche(tag) {
                for fw in w.faecher.iter().filter(|fw| !self.ruht(Some(fw.fach))) {
                    for pos in &fw.posten {
                        let p = self.aus_posten(plan.id, fw.fach, pos);
                        if !p.erledigt && gesehen.insert(p.id) {
                            out.push(p);
                        }
                    }
                }
            }
        }
        for t in &self.todos {
            if !self.erledigt_todos.contains(&t.id) && !self.ruht(t.fach) && gesehen.insert(t.id) {
                out.push(self.aus_todo(t));
            }
        }
        for (fach_titel, b) in &self.blaetter {
            if b.frist.as_ref().is_some_and(|f| f.tage >= 0) && !self.ruht(b.fach.parse().ok()) {
                if let Some(p) = self.aus_blatt(fach_titel, b) {
                    if !p.erledigt && gesehen.insert(p.id) {
                        out.push(p);
                    }
                }
            }
        }
        out
    }

    fn aus_posten(&self, plan_id: Id, fach: Id, pos: &Posten) -> TagesPunkt {
        let mut erledigt = self.abgehakt_posten.contains(&pos.id);
        if !erledigt {
            if let Some(pid) = pos.pruefung {
                let pid_str = pid.to_string();
                if let Some((_, b)) = self.blaetter.iter().find(|(_, b)| b.id == pid_str) {
                    erledigt = match &pos.nr {
                        Some(nr) => b
                            .teile
                            .iter()
                            .find(|t| t.nr == *nr)
                            .is_some_and(|t| t.stand == TeilStand::Allein),
                        None => blatt_fertig(b),
                    };
                }
            }
        }
        TagesPunkt {
            id: pos.id,
            art: PunktArt::Posten,
            titel: self.posten_titel(pos),
            fach: Some(fach),
            fach_titel: self.fach_namen.get(&fach).cloned(),
            plan: Some(plan_id),
            bis: None,
            erledigt,
            abhakbar: true,
        }
    }

    fn posten_titel(&self, pos: &Posten) -> String {
        if let Some(t) = pos.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
            return t.to_string();
        }
        let objekt_titel = |id: Id| {
            objekte::find(self.vault, id)
                .ok()
                .flatten()
                .map(|o| o.titel().to_string())
                .unwrap_or_else(|| id.to_string())
        };
        if let Some(id) = pos.thema {
            return objekt_titel(id);
        }
        if let Some(id) = pos.lektion {
            return objekt_titel(id);
        }
        if let Some(id) = pos.pruefung {
            let titel = objekt_titel(id);
            return match &pos.nr {
                Some(nr) => format!("{titel} · {nr}"),
                None => titel,
            };
        }
        if let Some(seite) = pos.seite {
            return format!("Seite {seite}");
        }
        pos.id.to_string()
    }

    fn aus_todo(&self, t: &Todo) -> TagesPunkt {
        TagesPunkt {
            id: t.id,
            art: PunktArt::Todo,
            titel: t.text.clone(),
            fach: t.fach,
            fach_titel: t.fach.and_then(|id| self.fach_namen.get(&id).cloned()),
            plan: None,
            bis: t.bis,
            erledigt: self.erledigt_todos.contains(&t.id),
            abhakbar: true,
        }
    }

    fn aus_blatt(&self, fach_titel: &str, b: &Blatt) -> Option<TagesPunkt> {
        let id = b.id.parse().ok()?;
        let bis = b
            .frist
            .as_ref()
            .map(|f| self.heute_tag + Duration::days(f.tage));
        Some(TagesPunkt {
            id,
            art: PunktArt::Blatt,
            titel: b.titel.clone(),
            fach: b.fach.parse().ok(),
            fach_titel: Some(fach_titel.to_string()),
            plan: None,
            bis,
            erledigt: blatt_fertig(b),
            abhakbar: false,
        })
    }
}

fn blatt_fertig(b: &Blatt) -> bool {
    !b.teile.is_empty() && b.offen == 0 && b.hilfe == 0
}

/// Done-state strictly before `heute_tag` across `journal/` and `sitzungen/`, so check-out only
/// counts what was actually finished on this learning day.
struct VorherStand {
    posten: HashSet<Id>,
    todos: HashSet<Id>,
    blatt_teile: HashMap<(Id, String), TeilStand>,
}

impl VorherStand {
    fn laden(vault: &Vault, journal: &[Event], heute_tag: NaiveDate) -> Result<Self> {
        let vor_heute = |e: &&Event| zeit(e).is_some_and(|t| lerntag(t) < heute_tag);
        let j_vorher: Vec<Event> = journal.iter().filter(vor_heute).cloned().collect();
        let posten = plan::abgehakte_posten(&j_vorher);
        let (_, todos) = todo::lesen(&j_vorher);

        let sitzungen_log = log::read_shared(&vault.path("sitzungen"))?;
        let sitzungen = &sitzungen_log.events;
        let s_vorher: Vec<Event> = sitzungen.iter().filter(vor_heute).cloned().collect();
        let blatt_teile = blatt::antworten(&s_vorher)
            .into_iter()
            .map(|a| ((a.blatt, a.nr), a.stand))
            .collect();

        Ok(Self {
            posten,
            todos,
            blatt_teile,
        })
    }

    fn blatt_fertig(&self, pid: Id, b: &Blatt) -> bool {
        !b.teile.is_empty()
            && b.teile
                .iter()
                .all(|t| self.blatt_teile.get(&(pid, t.nr.clone())) == Some(&TeilStand::Allein))
    }

    fn ist_erledigt(&self, k: &Kontext<'_>, id: Id) -> bool {
        // Same resolution order as `Kontext::punkt`: plan posten -> to-do -> sheet.
        for p in k.plaene.iter().rev() {
            if let Some(pos) = p.posten().find(|x| x.id == id) {
                if self.posten.contains(&id) {
                    return true;
                }
                if let Some(pid) = pos.pruefung {
                    return match &pos.nr {
                        Some(nr) => {
                            self.blatt_teile.get(&(pid, nr.clone())) == Some(&TeilStand::Allein)
                        }
                        None => k
                            .blaetter
                            .iter()
                            .find(|(_, b)| b.id == pid.to_string())
                            .is_some_and(|(_, b)| self.blatt_fertig(pid, b)),
                    };
                }
                return false;
            }
        }
        if k.todos.iter().any(|t| t.id == id) {
            return self.todos.contains(&id);
        }
        let id_str = id.to_string();
        if let Some((_, b)) = k.blaetter.iter().find(|(_, b)| b.id == id_str) {
            return self.blatt_fertig(id, b);
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aus_blatt_skips_non_ulid_sheet_id_without_panicking() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let heute_tag: NaiveDate = "2026-12-11".parse().unwrap();
        let k = Kontext {
            vault: &v,
            heute_tag,
            plaene: Vec::new(),
            abgehakt_posten: HashSet::new(),
            todos: Vec::new(),
            erledigt_todos: HashSet::new(),
            blaetter: vec![(
                "Optik".into(),
                Blatt {
                    id: "keine-ulid".into(),
                    titel: "Kaputtes Blatt".into(),
                    fach: String::new(),
                    frist: Some(crate::blatt::BlattFrist {
                        bis: "2026-12-13".into(),
                        ab: None,
                        tage: 2,
                    }),
                    teile: Vec::new(),
                    allein: 0,
                    hilfe: 0,
                    offen: 1,
                    abgabe: None,
                    abgabe_ab: None,
                    link: None,
                    zweck: crate::fachformat::Zweck::Koennen,
                    begonnen: false,
                    weiter: None,
                },
            )],
            fach_namen: HashMap::new(),
            pausen: Default::default(),
        };
        assert_eq!(k.aus_blatt("Optik", &k.blaetter[0].1), None);
        assert!(k.auswahl_fuer_tag(heute_tag).is_empty());
    }
}
