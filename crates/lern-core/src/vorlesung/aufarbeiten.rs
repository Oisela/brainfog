//! VL11: working a lecture through with the tutor. Code holds what must not depend on the model:
//! the plan (the whole lecture, one big tile per section), where he stands (read from the log, so
//! a second day goes on where the first stopped), and the cards: at most [`MAX_KARTEN_TAG`] new
//! ones a day, [`MAX_KARTEN_MARKER`] for each marker, and none that exist already. The tutor only
//! hears "noch N heute".

use std::collections::HashMap;

use chrono::NaiveDate;
use serde::Serialize;
use serde_json::json;

use super::abschnitte::KandidatArt;
use super::{abgelehnt, marker, zeit, Kandidat, Marker, Vorlesung, Was, LOG_DIR};
use crate::bretter::plan::{plan_aus, LektionPlan};
use crate::karten::{self, NeueKarte};
use crate::log::{self, Event};
use crate::{Error, Id, Result, Vault};

/// New cards from lectures per day, over all lectures (Alessio, 6. 12.).
pub const MAX_KARTEN_TAG: u32 = 5;
pub const MAX_KARTEN_MARKER: u32 = 2;
const ART_KARTE: &str = "vo_karte";

/// The text of the plan: one step per section, named after it. A section without a title is
/// named by its place in the lecture.
pub fn plan_text(v: &Vorlesung) -> String {
    let mut t = format!("Titel: {} aufarbeiten\n", v.titel);
    if v.abschnitte.is_empty() {
        t.push_str("1. Die ganze Vorlesung\n");
    }
    for (i, a) in v.abschnitte.iter().enumerate() {
        let name = a
            .titel
            .clone()
            .unwrap_or_else(|| format!("Abschnitt {} ab {}", i + 1, zeit(a.sekunde)));
        t.push_str(&format!("{}. {}\n", i + 1, name.replace('\n', " ")));
    }
    t
}

/// The plan of the lesson that works a lecture through: its sections are the big tiles on the
/// way, the coming ones dashed; what he asks and what goes deeper lies beside them.
pub fn plan(v: &Vorlesung) -> Result<LektionPlan> {
    plan_aus(&plan_text(v))
}

/// The section a second falls into: the last one that has started.
pub fn abschnitt_von(v: &Vorlesung, sekunde: u32) -> usize {
    v.abschnitte
        .iter()
        .rposition(|a| a.sekunde <= sekunde)
        .unwrap_or(0)
}

/// An open marker with its section and the cards it has had.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OffenerMarker {
    pub marker: Marker,
    /// From 0, the section whose tile the marker hangs in.
    pub abschnitt: usize,
    pub karten: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Stand {
    /// New cards still allowed today, over all lectures.
    pub noch_heute: u32,
    /// Open markers in the order of the lecture; the first is where to go on.
    pub offen: Vec<OffenerMarker>,
    pub erledigt: usize,
}

fn karten_zeilen(events: &[Event]) -> impl Iterator<Item = &Event> {
    events
        .iter()
        .filter(|e| e.get("art").and_then(|a| a.as_str()) == Some(ART_KARTE))
}

fn zaehle(events: &[Event], vorlesung: Id, tag: NaiveDate) -> (u32, HashMap<String, u32>) {
    let (mut heute, mut je) = (0, HashMap::new());
    for e in karten_zeilen(events) {
        let feld = |k: &str| e.get(k).and_then(|v| v.as_str());
        if feld("tag") == Some(tag.to_string().as_str()) {
            heute += 1;
        }
        if feld("vorlesung") == Some(vorlesung.to_string().as_str()) {
            *je.entry(feld("marker").unwrap_or_default().to_string())
                .or_default() += 1;
        }
    }
    (heute, je)
}

/// Where he stands in the lecture, from its markers and the log. Nothing is stored: a day later
/// the same call says where to go on.
pub fn stand(vault: &Vault, v: &Vorlesung, tag: NaiveDate) -> Result<Stand> {
    let gelesen = log::read_shared(&vault.path(LOG_DIR))?;
    let (heute, je) = zaehle(&gelesen.events, v.id, tag);
    let alle = marker(vault, v.id)?;
    let erledigt = alle.iter().filter(|m| m.erledigt).count();
    let offen = alle
        .into_iter()
        .filter(|m| !m.erledigt)
        .map(|m| OffenerMarker {
            abschnitt: abschnitt_von(v, m.sekunde),
            karten: je.get(&m.id.to_string()).copied().unwrap_or(0),
            marker: m,
        })
        .collect();
    Ok(Stand {
        noch_heute: MAX_KARTEN_TAG.saturating_sub(heute),
        offen,
        erledigt,
    })
}

/// What the start tile says: the head of the lecture, its sections and what he set or the model
/// found. The code reckons it; the tutor only lays it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Startkachel {
    pub nummer: u32,
    pub titel: String,
    pub datum: NaiveDate,
    /// `h:mm:ss`.
    pub dauer: String,
    /// Section titles in order; one without a title is named by its place.
    pub abschnitte: Vec<String>,
    /// Open markers that are neither a to-do nor an idea.
    pub marker: Vec<Marker>,
    pub todos: Vec<Marker>,
    pub ideen: Vec<Marker>,
    /// What the lecturer said about the exam (candidates of VL9; he confirms them).
    pub pruefungsinfos: Vec<Kandidat>,
    /// To-dos the model heard in the text, beside his own markers.
    pub todo_kandidaten: Vec<Kandidat>,
}

/// The content of the start tile, the first tile of the lesson.
pub fn startkachel(vault: &Vault, v: &Vorlesung) -> Result<Startkachel> {
    let offen: Vec<Marker> = marker(vault, v.id)?
        .into_iter()
        .filter(|m| !m.erledigt)
        .collect();
    let art = |m: &Marker, was: Was| m.was == was;
    let kandidaten = |art: KandidatArt| -> Vec<Kandidat> {
        v.kandidaten
            .iter()
            .filter(|k| k.art == art)
            .cloned()
            .collect()
    };
    Ok(Startkachel {
        nummer: v.nummer,
        titel: v.titel.clone(),
        datum: v.datum,
        dauer: zeit(v.dauer),
        abschnitte: v
            .abschnitte
            .iter()
            .enumerate()
            .map(|(i, a)| {
                a.titel
                    .clone()
                    .unwrap_or_else(|| format!("Abschnitt {} ab {}", i + 1, zeit(a.sekunde)))
            })
            .collect(),
        todos: offen
            .iter()
            .filter(|m| art(m, Was::Todo))
            .cloned()
            .collect(),
        ideen: offen
            .iter()
            .filter(|m| art(m, Was::Idee))
            .cloned()
            .collect(),
        marker: offen
            .into_iter()
            .filter(|m| !matches!(m.was, Was::Todo | Was::Idee))
            .collect(),
        pruefungsinfos: kandidaten(KandidatArt::Pruefungsinfo),
        todo_kandidaten: kandidaten(KandidatArt::Todo),
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Angelegt {
    pub karte: Id,
    pub noch_heute: u32,
    /// Cards this marker may still get.
    pub noch_am_marker: u32,
}

/// Writes a card for an open marker of the lecture, unless the day or the marker is full or the
/// card exists already. Each refusal says why, in words the tutor can pass on.
pub fn karte_anlegen(
    vault: &Vault,
    v: &Vorlesung,
    marker_id: Id,
    neu: &NeueKarte,
    tag: NaiveDate,
) -> Result<Angelegt> {
    let st = stand(vault, v, tag)?;
    let Some(m) = st.offen.iter().find(|o| o.marker.id == marker_id) else {
        return Err(abgelehnt(
            "Dieser Marker ist schon abgehakt oder gehört nicht zu dieser Vorlesung.",
        ));
    };
    if m.karten >= MAX_KARTEN_MARKER {
        return Err(abgelehnt(format!(
            "Dieser Marker hat schon {MAX_KARTEN_MARKER} Karten. Mehr gibt es nicht."
        )));
    }
    if st.noch_heute == 0 {
        return Err(abgelehnt(format!(
            "Heute sind schon {MAX_KARTEN_TAG} neue Karten angelegt. Mehr morgen: Der Marker bleibt offen."
        )));
    }
    if let Some(titel) = karten::aehnliche_karte(vault, &neu.thema, &neu.frage)? {
        return Err(abgelehnt(format!(
            "Die Karte gibt es schon: „{titel}“. Nimm sie, statt eine zweite anzulegen."
        )));
    }
    let karte = karten::anlegen(vault, neu, None)?;
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let Some(e) = json!({
        "art": ART_KARTE,
        "vorlesung": v.id.to_string(),
        "marker": marker_id.to_string(),
        "karte": karte.to_string(),
        "tag": tag.to_string(),
    })
    .as_object()
    .cloned() else {
        unreachable!("a json object");
    };
    log::append(&vault.path(LOG_DIR), &device, e)?;
    Ok(Angelegt {
        karte,
        noch_heute: st.noch_heute - 1,
        noch_am_marker: MAX_KARTEN_MARKER - m.karten - 1,
    })
}

#[cfg(test)]
mod tests;
