//! Reset the learning state (0.8.22, `docs/format/zuruecksetzen.md`): forget everything before a
//! point in time, for one subject or all. Logs are never changed (rule 6), so forgetting means the
//! readers leave events out; card files before that time go to the bin and come back on undo.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::Arc;

use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat, TimeZone};
use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::id::Id;
use crate::log::{self, Event, LogRead};
use crate::objekte::{self, Objekt};
use crate::vault::Vault;
use crate::{atomic, bretter, dateien, frontmatter, heute, notiz};

pub const ART: &str = "zurueckgesetzt";
pub const ART_AUFGEHOBEN: &str = "zuruecksetzen_aufgehoben";
pub const ART_VORSCHLAG: &str = "zuruecksetzen_vorschlag";
pub const ART_UEBERNOMMEN: &str = "zuruecksetzen_vorschlag_uebernommen";
pub const ART_GELASSEN: &str = "zuruecksetzen_vorschlag_gelassen";
/// Longest reason of a proposal, in characters.
pub const MAX_GRUND: usize = 500;
const JOURNAL: &str = "journal";
const PAPIERKORB: &str = "papierkorb/karten";
/// The folders whose events say something about the learning state.
const ORDNER: [&str; 3] = ["reviews", "fortschritt", "sitzungen"];
/// Events of one group belong together: a lesson step names only its session.
const GRUPPEN: [&str; 4] = ["sitzung", "probe", "brett", "plan"];

/// Which resets a reader respects.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sicht {
    /// FSRS, stages, brain: every reset that is not undone.
    Lernstand,
    /// History and learning time: only resets with `verlauf`.
    Verlauf,
    /// Nothing left out: what happened, such as which exams were handed in.
    Alles,
}

/// What the form asks for.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Auswahl {
    /// `None` is all subjects.
    pub fach: Option<Id>,
    /// Forget before 00:00 of this day; `None` is everything up to now.
    pub vor: Option<NaiveDate>,
    pub verlauf: bool,
}

/// One reset as the list „Bisher zurückgesetzt“ shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Zurueckgesetzt.ts"))]
pub struct Zurueckgesetzt {
    pub id: Id,
    /// When it was done (ISO).
    pub t: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fach: Option<Id>,
    /// Title of the subject, if it still exists.
    #[cfg_attr(feature = "ts", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fach_titel: Option<String>,
    /// Forgotten is what lies before this (ISO).
    pub bis: String,
    pub verlauf: bool,
    pub karten: usize,
    pub aufgehoben: bool,
}

/// The numbers for the confirmation, computed before anything happens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ZuruecksetzenVorschau.ts",
        rename = "ZuruecksetzenVorschau"
    )
)]
pub struct Vorschau {
    /// Card files that go to the bin.
    pub karten: usize,
    /// Reviews that no longer count.
    pub wiederholungen: usize,
    /// Other events of the brain (stages, tests, evidence) that no longer count.
    pub belege: usize,
}

#[derive(Debug, Clone)]
struct Reset {
    id: Id,
    t: String,
    fach: Option<Id>,
    bis: DateTime<FixedOffset>,
    verlauf: bool,
    karten: Vec<String>,
}

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

fn zeit(e: &Event) -> Option<DateTime<FixedOffset>> {
    text(e, "t").and_then(|t| DateTime::parse_from_rfc3339(t).ok())
}

/// All resets in the journal with whether they were undone, oldest first. Broken lines are
/// skipped: one hand-edited line must not stop every reader.
fn resets(journal: &[Event]) -> Vec<(Reset, bool)> {
    let aufgehoben: BTreeSet<&str> = journal
        .iter()
        .filter(|e| text(e, "art") == Some(ART_AUFGEHOBEN))
        .filter_map(|e| text(e, "id"))
        .collect();
    journal
        .iter()
        .filter(|e| text(e, "art") == Some(ART))
        .filter_map(|e| {
            let id: Id = text(e, "id")?.parse().ok()?;
            let r = Reset {
                id,
                t: text(e, "t").unwrap_or_default().to_string(),
                fach: text(e, "fach").and_then(|f| f.parse().ok()),
                bis: DateTime::parse_from_rfc3339(text(e, "bis")?).ok()?,
                verlauf: e.get("verlauf").and_then(Value::as_bool).unwrap_or(false),
                karten: e
                    .get("karten")
                    .and_then(Value::as_array)
                    .map(|l| {
                        l.iter()
                            .filter_map(|p| p.as_str().map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default(),
            };
            let weg = aufgehoben.contains(id.to_string().as_str());
            Some((r, weg))
        })
        .collect()
}

fn aktive(vault: &Vault, sicht: Sicht) -> Result<Vec<Reset>> {
    let journal = log::read_shared(&vault.path(JOURNAL))?;
    Ok(resets(&journal.events)
        .into_iter()
        .filter(|(r, weg)| match sicht {
            Sicht::Lernstand => !weg,
            Sicht::Verlauf => !weg && r.verlauf,
            Sicht::Alles => false,
        })
        .map(|(r, _)| r)
        .collect())
}

/// Which subject an object or a name belongs to.
#[derive(Debug, Default)]
struct Zuordnung {
    je_id: HashMap<String, Id>,
    je_cortex: HashMap<String, Id>,
}

impl Zuordnung {
    fn laden(vault: &Vault) -> Result<Self> {
        let alle = objekte::alle(vault)?;
        let feld = |o: &Objekt, k: &str| frontmatter::text(&o.doc, k).and_then(|f| f.parse().ok());
        let mut z = Zuordnung::default();
        let mut faecher: Vec<&Objekt> = Vec::new();
        for o in &alle {
            let Some(id) = o.id() else { continue };
            match o.doc.get_str("typ") {
                Some("fach") => {
                    z.je_id.insert(id.to_string(), id);
                    faecher.push(o);
                }
                _ => {
                    if let Some(f) = feld(o, "fach") {
                        z.je_id.insert(id.to_string(), f);
                    }
                }
            }
        }
        // Cards a reset put in the bin keep their subject: their reviews still belong to it.
        for pfad in md_dateien(&vault.root().join(PAPIERKORB)) {
            let Ok(doc) = frontmatter::read(&pfad) else {
                continue;
            };
            if let (Some(id), Some(f)) = (
                frontmatter::text(&doc, "id"),
                frontmatter::text(&doc, "fach").and_then(|f| f.parse().ok()),
            ) {
                z.je_id.entry(id).or_insert(f);
            }
        }
        // A node without a subject gets the one of its first topic, once topics are known.
        for o in &alle {
            let Some(id) = o.id() else { continue };
            if o.doc.get_str("typ") != Some("knoten") || z.je_id.contains_key(&id.to_string()) {
                continue;
            }
            let themen = frontmatter::text_liste(o.doc.meta.get("themen"));
            if let Some(f) = themen.iter().find_map(|t| z.je_id.get(t.trim()).copied()) {
                z.je_id.insert(id.to_string(), f);
            }
        }
        for ordner in bretter::ordner_liste(vault)? {
            let Ok(doc) = frontmatter::read(&ordner.join("brett.md")) else {
                continue;
            };
            let Some(id) = frontmatter::text(&doc, "id") else {
                continue;
            };
            let fach = frontmatter::text(&doc, "fach")
                .and_then(|f| f.parse().ok())
                .or_else(|| {
                    frontmatter::text(&doc, "thema").and_then(|t| z.je_id.get(t.trim()).copied())
                });
            if let Some(f) = fach {
                z.je_id.insert(id, f);
            }
        }
        for f in faecher {
            let Some(id) = f.id() else { continue };
            if let Some(fach_dir) = f.path.parent() {
                for pfad in md_dateien(&fach_dir.join(crate::vorlesung::ORDNER)) {
                    if let Ok(doc) = frontmatter::read(&pfad) {
                        if let Some(vid) = frontmatter::text(&doc, "id") {
                            z.je_id.entry(vid).or_insert(id);
                        }
                    }
                }
                if let Some(ordner) = fach_dir.file_name() {
                    let n = ordner.to_string_lossy();
                    let ohne_id = if n.len() > 27 && n.as_bytes()[26] == b'-' {
                        &n[27..]
                    } else {
                        &n[..]
                    };
                    z.je_cortex.insert(dateien::gefaltet(ohne_id), id);
                }
            }
            z.je_cortex.insert(dateien::gefaltet(f.titel()), id);
        }
        Ok(z)
    }

    fn id(&self, s: &str) -> Option<Id> {
        self.je_id.get(s.trim()).copied()
    }

    fn karte(&self, k: &str) -> Option<Id> {
        // A confusion pair `v-<a>-<b>` belongs to its first node.
        let k = k.strip_prefix("v-").and_then(|r| r.get(..26)).unwrap_or(k);
        self.id(k)
    }

    fn cortex(&self, c: &str) -> Option<Id> {
        let ohne_nummer = c
            .trim_start_matches(|z: char| z.is_ascii_digit())
            .trim_start_matches(['-', '_', ' ']);
        [c, ohne_nummer]
            .into_iter()
            .find_map(|n| self.je_cortex.get(&dateien::gefaltet(n)).copied())
    }

    /// The subject an event names itself, without its group.
    fn direkt(&self, e: &Event) -> Option<Id> {
        if let Some(f) = text(e, "karte").and_then(|k| self.karte(k)) {
            return Some(f);
        }
        for k in [
            "objekt",
            "lektion",
            "thema",
            "pruefung",
            "blatt",
            "vorlesung",
            "fach",
            "brett",
        ] {
            if let Some(f) = text(e, k).and_then(|v| self.id(v)) {
                return Some(f);
            }
        }
        match e.get("knoten") {
            Some(Value::String(k)) => {
                if let Some(f) = self.id(k) {
                    return Some(f);
                }
            }
            Some(Value::Array(l)) => {
                if let Some(f) = l.iter().filter_map(Value::as_str).find_map(|k| self.id(k)) {
                    return Some(f);
                }
            }
            _ => {}
        }
        text(e, "cortex").and_then(|c| self.cortex(c))
    }

    /// The subject of every event, by index; groups pass theirs on to events that name none.
    fn faecher(&self, events: &[Event]) -> Vec<Option<Id>> {
        let direkt: Vec<Option<Id>> = events.iter().map(|e| self.direkt(e)).collect();
        let mut gruppe: HashMap<(&str, &str), Id> = HashMap::new();
        for (e, f) in events.iter().zip(&direkt) {
            let Some(f) = f else { continue };
            for g in GRUPPEN {
                if let Some(v) = text(e, g) {
                    gruppe.entry((g, v)).or_insert(*f);
                }
            }
        }
        events
            .iter()
            .zip(direkt)
            .map(|(e, f)| {
                f.or_else(|| {
                    GRUPPEN
                        .iter()
                        .find_map(|g| text(e, g).and_then(|v| gruppe.get(&(*g, v)).copied()))
                })
            })
            .collect()
    }
}

/// Every `.md` below `ordner`, without following links.
fn md_dateien(ordner: &Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let Ok(eintraege) = std::fs::read_dir(ordner) else {
        return out;
    };
    for e in eintraege.flatten() {
        let p = e.path();
        match e.file_type() {
            Ok(t) if t.is_dir() => out.extend(md_dateien(&p)),
            Ok(t) if t.is_file() && p.extension().is_some_and(|x| x == "md") => out.push(p),
            _ => {}
        }
    }
    out
}

/// Whether an event with this subject and time is forgotten by one of the resets.
fn vergessen(resets: &[Reset], fach: Option<Id>, t: Option<DateTime<FixedOffset>>) -> bool {
    let Some(t) = t else { return false };
    resets
        .iter()
        .any(|r| t < r.bis && (r.fach.is_none() || r.fach == fach))
}

fn filtern(events: &[Event], resets: &[Reset], z: &Zuordnung) -> Vec<bool> {
    z.faecher(events)
        .into_iter()
        .zip(events)
        .map(|(f, e)| vergessen(resets, f, zeit(e)))
        .collect()
}

/// The events of `ordner` without what a reset forgets. With no reset this is exactly
/// [`log::read_shared`], so readers pay nothing until one exists.
pub fn lesen(vault: &Vault, ordner: &str, sicht: Sicht) -> Result<Arc<LogRead>> {
    Leser::neu(vault, sicht)?.lesen(vault, ordner)
}

/// [`lesen`] for several folders: the resets and the subject of every object are read once.
pub struct Leser {
    resets: Vec<Reset>,
    zuordnung: Option<Zuordnung>,
}

impl Leser {
    pub fn neu(vault: &Vault, sicht: Sicht) -> Result<Leser> {
        let resets = aktive(vault, sicht)?;
        let zuordnung = if resets.is_empty() {
            None
        } else {
            Some(Zuordnung::laden(vault)?)
        };
        Ok(Leser { resets, zuordnung })
    }

    pub fn lesen(&self, vault: &Vault, ordner: &str) -> Result<Arc<LogRead>> {
        let gelesen = log::read_shared(&vault.path(ordner))?;
        match &self.zuordnung {
            Some(z) if ORDNER.contains(&ordner) => Ok(weglassen(&gelesen, &self.resets, z)),
            _ => Ok(gelesen),
        }
    }
}

fn weglassen(gelesen: &LogRead, resets: &[Reset], z: &Zuordnung) -> Arc<LogRead> {
    let weg = filtern(&gelesen.events, resets, z);
    Arc::new(LogRead {
        events: gelesen
            .events
            .iter()
            .zip(weg)
            .filter(|(_, w)| !w)
            .map(|(e, _)| e.clone())
            .collect(),
        skipped: gelesen.skipped.clone(),
    })
}

/// A day in the future gives now: what is learnt after the reset must count (test list 7).
fn bis_von(a: &Auswahl, jetzt: DateTime<FixedOffset>) -> Result<DateTime<FixedOffset>> {
    match a.vor {
        None => Ok(jetzt),
        Some(tag) => Ok(jetzt
            .offset()
            .from_local_datetime(&tag.and_hms_opt(0, 0, 0).unwrap_or_default())
            .single()
            .ok_or_else(|| Error::Rejected("Dieses Datum gibt es nicht.".into()))?
            .min(jetzt)),
    }
}

fn pruefe_fach(vault: &Vault, fach: Option<Id>) -> Result<()> {
    if let Some(f) = fach {
        let ist_fach =
            objekte::find(vault, f)?.is_some_and(|o| o.doc.get_str("typ") == Some("fach"));
        if !ist_fach {
            return Err(Error::Rejected("Dieses Fach gibt es nicht.".into()));
        }
    }
    Ok(())
}

/// Card files in the range made before `bis`, as paths relative to the vault.
fn karten_davor(
    vault: &Vault,
    fach: Option<Id>,
    bis: DateTime<FixedOffset>,
) -> Result<Vec<String>> {
    let grenze = bis.timestamp_millis().max(0) as u64;
    Ok(objekte::list(vault, objekte::Typ::Karte)?
        .0
        .into_iter()
        .filter(|o| o.id().is_some_and(|id| id.ms() < grenze))
        .filter(|o| {
            fach.is_none()
                || frontmatter::text(&o.doc, "fach").and_then(|f| f.parse::<Id>().ok()) == fach
        })
        .map(|o| notiz::relativ(vault, &o.path))
        .collect())
}

fn als_reset(a: &Auswahl, bis: DateTime<FixedOffset>) -> Reset {
    Reset {
        id: Id::new(),
        t: String::new(),
        fach: a.fach,
        bis,
        verlauf: a.verlauf,
        karten: Vec::new(),
    }
}

/// How many events of `ordner` the new reset forgets on top of the ones in force.
fn neu_vergessen(
    vault: &Vault,
    ordner: &str,
    alt: &[Reset],
    neu: &Reset,
    z: &Zuordnung,
    zaehlt: impl Fn(&Event) -> bool,
) -> Result<usize> {
    let events = &log::read_shared(&vault.path(ordner))?.events;
    let faecher = z.faecher(events);
    Ok(events
        .iter()
        .zip(faecher)
        .filter(|(e, f)| {
            let t = zeit(e);
            zaehlt(e) && !vergessen(alt, *f, t) && vergessen(std::slice::from_ref(neu), *f, t)
        })
        .count())
}

/// The numbers for the confirmation window. Writes nothing.
pub fn vorschau(vault: &Vault, a: &Auswahl, jetzt: DateTime<FixedOffset>) -> Result<Vorschau> {
    pruefe_fach(vault, a.fach)?;
    let bis = bis_von(a, jetzt)?;
    let alt = aktive(vault, Sicht::Lernstand)?;
    let neu = als_reset(a, bis);
    let z = Zuordnung::laden(vault)?;
    let review = |e: &Event| text(e, "art") == Some("review");
    let mut belege = 0;
    for o in ["fortschritt", "sitzungen"] {
        belege += neu_vergessen(vault, o, &alt, &neu, &z, |_| true)?;
    }
    belege += neu_vergessen(vault, "reviews", &alt, &neu, &z, |e| !review(e))?;
    Ok(Vorschau {
        karten: karten_davor(vault, a.fach, bis)?.len(),
        wiederholungen: neu_vergessen(vault, "reviews", &alt, &neu, &z, review)?,
        belege,
    })
}

/// Forgets the learning state of the choice: appends the event first, then moves the cards, so
/// an undo finds every card even if the move stopped halfway. Returns the ID of the reset.
pub fn zuruecksetzen(vault: &Vault, a: &Auswahl, jetzt: DateTime<FixedOffset>) -> Result<Id> {
    pruefe_fach(vault, a.fach)?;
    let bis = bis_von(a, jetzt)?;
    let karten = karten_davor(vault, a.fach, bis)?;
    let id = Id::new();
    let mut e = Event::new();
    e.insert("art".into(), ART.into());
    e.insert("id".into(), id.to_string().into());
    e.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    if let Some(f) = a.fach {
        e.insert("fach".into(), f.to_string().into());
    }
    e.insert(
        "bis".into(),
        bis.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    e.insert("verlauf".into(), a.verlauf.into());
    e.insert("karten".into(), karten.clone().into());
    log::append(&vault.path(JOURNAL), &heute::ensure_device(vault)?, e)?;
    for k in &karten {
        verschiebe_karte(vault, k, true)?;
    }
    Ok(id)
}

/// Validates a card's relative vault path and checks neither the vault path nor its trash copy
/// traverses a symlink before moving it.
fn verschiebe_karte(vault: &Vault, rel: &str, in_papierkorb: bool) -> Result<()> {
    let norm = crate::sync_v2::manifest::pfad_pruefen(rel)?;
    let vault_pfad = crate::sync_v2::manifest::lokalen_pfad_pruefen(vault.root(), &norm)?;
    let korb_wurzel = vault.root().join(PAPIERKORB);
    // Reject symlinks on `.lern` and `.lern/papierkorb` before descending into the trash path.
    let mut aktuell = vault.root().to_path_buf();
    for seg in PAPIERKORB.split('/') {
        aktuell.push(seg);
        if let Ok(meta) = std::fs::symlink_metadata(&aktuell) {
            if meta.file_type().is_symlink() {
                return Err(Error::Rejected(format!(
                    "Symlink im Papierkorb-Pfad nicht erlaubt: {PAPIERKORB}"
                )));
            }
        }
    }
    let korb_pfad = crate::sync_v2::manifest::lokalen_pfad_pruefen(&korb_wurzel, &norm)?;
    if in_papierkorb {
        verschiebe(&vault_pfad, &korb_pfad)
    } else {
        verschiebe(&korb_pfad, &vault_pfad)
    }
}

fn verschiebe(von: &Path, nach: &Path) -> Result<()> {
    let Ok(meta) = std::fs::symlink_metadata(von) else {
        return Ok(());
    };
    if !meta.file_type().is_file() || std::fs::symlink_metadata(nach).is_ok() {
        return Ok(());
    }
    if let Some(p) = nach.parent() {
        std::fs::create_dir_all(p).map_err(crate::error::io(p))?;
    }
    atomic::rename(von, nach)
}

/// Undoes a reset: the old reviews and evidence count again and its cards come back from the bin
/// where their place is free. An unknown or already undone reset is refused.
pub fn aufheben(vault: &Vault, id: Id, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let journal = log::read_shared(&vault.path(JOURNAL))?;
    let Some((r, weg)) = resets(&journal.events)
        .into_iter()
        .find(|(r, _)| r.id == id)
    else {
        return Err(Error::Rejected("Dieses Zurücksetzen gibt es nicht.".into()));
    };
    if weg {
        return Err(Error::Rejected("Das ist schon rückgängig gemacht.".into()));
    }
    for k in &r.karten {
        crate::sync_v2::manifest::pfad_pruefen(k)?;
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_AUFGEHOBEN.into());
    e.insert("id".into(), id.to_string().into());
    e.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(JOURNAL), &heute::ensure_device(vault)?, e)?;
    for k in &r.karten {
        verschiebe_karte(vault, k, false)?;
    }
    Ok(())
}

/// „Bisher zurückgesetzt“, newest first.
pub fn liste(vault: &Vault) -> Result<Vec<Zurueckgesetzt>> {
    let journal = log::read_shared(&vault.path(JOURNAL))?;
    let titel: BTreeMap<Id, String> = objekte::list(vault, objekte::Typ::Fach)?
        .0
        .iter()
        .filter_map(|o| Some((o.id()?, o.titel().to_string())))
        .collect();
    let mut out: Vec<Zurueckgesetzt> = resets(&journal.events)
        .into_iter()
        .map(|(r, weg)| Zurueckgesetzt {
            id: r.id,
            t: r.t,
            fach: r.fach,
            fach_titel: r.fach.and_then(|f| titel.get(&f).cloned()),
            bis: r.bis.to_rfc3339_opts(SecondsFormat::Secs, false),
            verlauf: r.verlauf,
            karten: r.karten.len(),
            aufgehoben: weg,
        })
        .collect();
    out.reverse();
    Ok(out)
}

/// A proposal of the tutor that still waits for the learner (0.8.22, T1).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "ZuruecksetzenVorschlag.ts",
        rename = "ZuruecksetzenVorschlag"
    )
)]
pub struct Vorschlag {
    pub vorschlag: Id,
    /// When it was made (ISO).
    pub t: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fach: Option<Id>,
    #[cfg_attr(feature = "ts", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fach_titel: Option<String>,
    /// Forget before 00:00 of this day (`YYYY-MM-DD`); none is everything up to now.
    #[cfg_attr(feature = "ts", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vor: Option<String>,
    pub verlauf: bool,
    pub grund: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quelle: Option<String>,
}

fn grund_pruefen(grund: &str) -> Result<String> {
    let g = grund.trim();
    if g.is_empty() {
        return Err(Error::Rejected("Der Vorschlag braucht einen Grund.".into()));
    }
    if g.chars().count() > MAX_GRUND {
        return Err(Error::Rejected(format!(
            "Der Grund hat höchstens {MAX_GRUND} Zeichen."
        )));
    }
    Ok(g.to_string())
}

/// Checks a proposal without writing: the subject exists, the day is a day, the reason fits.
pub fn vorschlag_pruefen(vault: &Vault, a: &Auswahl, grund: &str) -> Result<String> {
    pruefe_fach(vault, a.fach)?;
    grund_pruefen(grund)
}

/// The tutor or the bridge proposes a reset. It forgets nothing: only the learner's click on
/// „Zurücksetzen“ in the window does. Returns the ID of the proposal.
pub fn vorschlagen(
    vault: &Vault,
    a: &Auswahl,
    grund: &str,
    quelle: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Id> {
    let grund = vorschlag_pruefen(vault, a, grund)?;
    let id = Id::new();
    let mut e = Event::new();
    e.insert("art".into(), ART_VORSCHLAG.into());
    e.insert("vorschlag".into(), id.to_string().into());
    e.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    if let Some(f) = a.fach {
        e.insert("fach".into(), f.to_string().into());
    }
    if let Some(v) = a.vor {
        e.insert("vor".into(), v.to_string().into());
    }
    e.insert("verlauf".into(), a.verlauf.into());
    e.insert("grund".into(), grund.into());
    if let Some(q) = quelle {
        e.insert("quelle".into(), q.into());
    }
    log::append(&vault.path(JOURNAL), &heute::ensure_device(vault)?, e)?;
    Ok(id)
}

/// Proposals without a decision, oldest first.
pub fn vorschlaege(vault: &Vault) -> Result<Vec<Vorschlag>> {
    let journal = log::read_shared(&vault.path(JOURNAL))?;
    let entschieden: BTreeSet<&str> = journal
        .events
        .iter()
        .filter(|e| matches!(text(e, "art"), Some(ART_UEBERNOMMEN | ART_GELASSEN)))
        .filter_map(|e| text(e, "vorschlag"))
        .collect();
    let titel: BTreeMap<Id, String> = objekte::list(vault, objekte::Typ::Fach)?
        .0
        .iter()
        .filter_map(|o| Some((o.id()?, o.titel().to_string())))
        .collect();
    Ok(journal
        .events
        .iter()
        .filter(|e| text(e, "art") == Some(ART_VORSCHLAG))
        .filter(|e| text(e, "vorschlag").is_some_and(|v| !entschieden.contains(v)))
        .filter_map(|e| {
            let fach = text(e, "fach").and_then(|f| f.parse().ok());
            Some(Vorschlag {
                vorschlag: text(e, "vorschlag")?.parse().ok()?,
                t: text(e, "t").unwrap_or_default().to_string(),
                fach,
                fach_titel: fach.and_then(|f| titel.get(&f).cloned()),
                vor: text(e, "vor")
                    .filter(|v| NaiveDate::parse_from_str(v, "%Y-%m-%d").is_ok())
                    .map(str::to_string),
                verlauf: e.get("verlauf").and_then(Value::as_bool).unwrap_or(false),
                grund: text(e, "grund").unwrap_or_default().to_string(),
                quelle: text(e, "quelle").map(str::to_string),
            })
        })
        .collect())
}

fn entscheiden(vault: &Vault, vorschlag: Id, art: &str, reset: Option<Id>) -> Result<()> {
    if !vorschlaege(vault)?.iter().any(|v| v.vorschlag == vorschlag) {
        return Err(Error::Rejected(
            "Diesen offenen Vorschlag gibt es nicht.".into(),
        ));
    }
    let mut e = Event::new();
    e.insert("art".into(), art.into());
    e.insert("vorschlag".into(), vorschlag.to_string().into());
    if let Some(r) = reset {
        e.insert("id".into(), r.to_string().into());
    }
    log::append(&vault.path(JOURNAL), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// The learner resets as the proposal said (after seeing the numbers) and the proposal is done.
pub fn vorschlag_uebernehmen(
    vault: &Vault,
    vorschlag: Id,
    a: &Auswahl,
    jetzt: DateTime<FixedOffset>,
) -> Result<Id> {
    if !vorschlaege(vault)?.iter().any(|v| v.vorschlag == vorschlag) {
        return Err(Error::Rejected(
            "Diesen offenen Vorschlag gibt es nicht.".into(),
        ));
    }
    let id = zuruecksetzen(vault, a, jetzt)?;
    entscheiden(vault, vorschlag, ART_UEBERNOMMEN, Some(id))?;
    Ok(id)
}

/// „Lassen“: the proposal goes away and nothing else changes.
pub fn vorschlag_lassen(vault: &Vault, vorschlag: Id) -> Result<()> {
    entscheiden(vault, vorschlag, ART_GELASSEN, None)
}

#[cfg(test)]
mod tests;
