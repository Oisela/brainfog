//! Question objects of the teaching engine (see `docs/PLAN.md`, `docs/FORMAT.md`).
//!
//! A question is fixed (including its explanation) *before* it is asked and is
//! logged as `frage_gestellt`; the answer is logged as `frage_beantwortet`.
//! Correctness is derived from these two events, never stored separately.
//!
//! `bewertung` and `richtig_indizes_angezeigt` in `frage_beantwortet` are a
//! snapshot taken at answer time (kept for readers that only look at one line).
//! The authoritative result is the recomputation from `frage_gestellt` plus the
//! answer. A free-text answer logged as `ausstehend` is settled by a later
//! `frage_bewertet` event, see [`geltende_bewertung`].

use std::collections::BTreeSet;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::Vault;

/// Event kinds in `sitzungen/`. Prefixed so they cannot clash with the session
/// events (`start`, `schritt`, ...) that share the folder.
pub const ART_GESTELLT: &str = "frage_gestellt";
pub const ART_BEANTWORTET: &str = "frage_beantwortet";
/// Follow-up grading of a pending (free-text) answer, appended by the model step.
pub const ART_BEWERTET: &str = "frage_bewertet";

/// From this confidence on an answer counts as "sure" in [`signal`].
pub const SICHER_AB: u8 = 70;

fn invalid(msg: impl Into<String>) -> Error {
    Error::InvalidQuestion(msg.into())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rolle {
    Vorhersage,
    Kontrolle,
}

/// Shown text plus the value that is stored with an answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Auswahloption {
    pub text: String,
    pub wert: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "lowercase")]
pub enum Inhalt {
    /// Graded deterministically on the device.
    Auswahl {
        optionen: Vec<Auswahloption>,
        /// Indices in the original order (not the shuffled one).
        richtig: Vec<usize>,
        #[serde(default)]
        mehrfach: bool,
    },
    /// Fixed answer; graded by the model against it. Its reasoning is the
    /// question's `erklaerung`.
    Freitext { antwort: String },
    /// No grading. Recommended options first, "Andere" is always possible.
    Offen { optionen: Vec<Auswahloption> },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Frage {
    pub id: String,
    pub text: String,
    pub inhalt: Inhalt,
    /// Written before the question is asked. Offene Fragen have none.
    #[serde(default)]
    pub erklaerung: String,
    /// Plan node; absent in the probe.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub knoten: Option<String>,
    /// Absent in the probe. Deliberately not tied to `knoten`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rolle: Option<Rolle>,
}

impl Frage {
    pub fn pruefe(&self) -> Result<()> {
        if self.id.trim().is_empty() {
            return Err(invalid("question needs an id"));
        }
        if self.text.trim().is_empty() {
            return Err(invalid("question needs a text"));
        }
        match &self.inhalt {
            Inhalt::Auswahl {
                optionen,
                richtig,
                mehrfach,
            } => {
                self.braucht_erklaerung()?;
                if optionen.len() < 2 {
                    return Err(invalid("choice question needs at least 2 options"));
                }
                if optionen.iter().any(|o| o.text.trim().is_empty()) {
                    return Err(invalid("option text must not be empty"));
                }
                if richtig.is_empty() {
                    return Err(invalid("choice question needs a correct option"));
                }
                if richtig.iter().any(|&i| i >= optionen.len()) {
                    return Err(invalid("correct index out of range"));
                }
                if richtig.iter().collect::<BTreeSet<_>>().len() != richtig.len() {
                    return Err(invalid("duplicate correct index"));
                }
                if !mehrfach && richtig.len() != 1 {
                    return Err(invalid(
                        "single-choice question needs exactly one correct option",
                    ));
                }
            }
            Inhalt::Freitext { antwort, .. } => {
                self.braucht_erklaerung()?;
                if antwort.trim().is_empty() {
                    return Err(invalid("free-text question needs a fixed answer"));
                }
            }
            Inhalt::Offen { .. } => {}
        }
        Ok(())
    }

    fn braucht_erklaerung(&self) -> Result<()> {
        if self.erklaerung.trim().is_empty() {
            return Err(invalid("explanation must be written before asking"));
        }
        Ok(())
    }

    fn optionen(&self) -> &[Auswahloption] {
        match &self.inhalt {
            Inhalt::Auswahl { optionen, .. } | Inhalt::Offen { optionen } => optionen,
            Inhalt::Freitext { .. } => &[],
        }
    }
}

/// Deterministic shuffle: `result[position shown] = original index`.
///
/// Hand-rolled (FNV-1a seed, splitmix64, Fisher-Yates) instead of a crate so the
/// order stays identical across platforms and versions: server and UI must show
/// the same order, and logged answers are interpreted with it years later.
pub fn reihenfolge(seed: &str, n: usize) -> Vec<usize> {
    let mut state: u64 = 0xcbf2_9ce4_8422_2325;
    for b in seed.bytes() {
        state ^= u64::from(b);
        state = state.wrapping_mul(0x0100_0000_01b3);
    }
    let mut next = || {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    };
    let mut order: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() {
        let j = (next() % (i as u64 + 1)) as usize;
        order.swap(i, j);
    }
    order
}

fn seed(sitzung: &str, frage_id: &str) -> String {
    format!("{sitzung}:{frage_id}")
}

/// Order in which a fresh question is shown. Open questions keep their order
/// (recommended options first).
fn anzeige_reihenfolge(sitzung: &str, frage: &Frage) -> Vec<usize> {
    match &frage.inhalt {
        Inhalt::Auswahl { optionen, .. } => reihenfolge(&seed(sitzung, &frage.id), optionen.len()),
        Inhalt::Offen { optionen } => (0..optionen.len()).collect(),
        Inhalt::Freitext { .. } => Vec::new(),
    }
}

/// Confidence that the chosen answer is right, in six steps.
///
/// 50 is the default of the slider. Whether it was chosen deliberately or just
/// left alone cannot be told apart; this is intentional. With n options,
/// confidence <= 1/n is honest distrust in one's own choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "u8", into = "u8")]
pub struct Sicherheit(u8);

impl Sicherheit {
    pub const STUFEN: [u8; 6] = [0, 30, 50, 70, 90, 100];

    pub fn wert(self) -> u8 {
        self.0
    }

    pub fn ist_sicher(self) -> bool {
        self.0 >= SICHER_AB
    }

    /// Snaps a raw slider value to the nearest step (ties go up, values above
    /// 100 become 100).
    pub fn naechste_stufe(wert: u8) -> Self {
        let best = Self::STUFEN
            .iter()
            .copied()
            .min_by_key(|&s| (s.abs_diff(wert), std::cmp::Reverse(s)))
            .unwrap_or(50);
        Sicherheit(best)
    }
}

impl Sicherheit {
    /// Reads a logged confidence. Other events (e.g. `versuch`) allow any value
    /// 0-100, so a foreign value is rounded to the nearest step; ties go down
    /// (cautious reading), values above 100 become 100. Writing still accepts
    /// only the six steps, see `TryFrom<u8>`.
    pub fn aus_log(wert: u8) -> Self {
        let best = Self::STUFEN
            .iter()
            .copied()
            .min_by_key(|&s| (s.abs_diff(wert), s))
            .unwrap_or(50);
        Sicherheit(best)
    }
}

impl Default for Sicherheit {
    fn default() -> Self {
        Sicherheit(50)
    }
}

impl TryFrom<u8> for Sicherheit {
    type Error = Error;
    fn try_from(wert: u8) -> Result<Self> {
        if Self::STUFEN.contains(&wert) {
            Ok(Sicherheit(wert))
        } else {
            Err(invalid(format!(
                "confidence {wert} is not one of 0/30/50/70/90/100"
            )))
        }
    }
}

impl From<Sicherheit> for u8 {
    fn from(s: Sicherheit) -> u8 {
        s.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Antwortart {
    /// Indices into the *shown* order.
    Gewaehlt {
        angezeigt: Vec<usize>,
    },
    Freitext {
        text: String,
    },
    /// "Andere" of an open question.
    Andere {
        text: String,
    },
    WeissNicht,
    Uebersprungen,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Antwort {
    pub art: Antwortart,
    /// Reasoning for the answer.
    pub denkfeld: String,
    /// Thoughts while reading; only allowed for controls.
    pub lesedenkfeld: String,
    /// Required for chosen/free-text answers on graded questions, forbidden otherwise.
    pub sicherheit: Option<Sicherheit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bewertung {
    Richtig,
    Falsch,
    /// "I don't know": a real gap, not a mistake.
    Luecke,
    /// Free text: waits for the model (or a later grading step).
    Ausstehend,
    /// Open question: never graded.
    Unbewertet,
    Uebersprungen,
}

impl Bewertung {
    pub fn as_str(self) -> &'static str {
        match self {
            Bewertung::Richtig => "richtig",
            Bewertung::Falsch => "falsch",
            Bewertung::Luecke => "luecke",
            Bewertung::Ausstehend => "ausstehend",
            Bewertung::Unbewertet => "unbewertet",
            Bewertung::Uebersprungen => "uebersprungen",
        }
    }

    pub fn from_str_opt(s: &str) -> Option<Self> {
        Some(match s {
            "richtig" => Bewertung::Richtig,
            "falsch" => Bewertung::Falsch,
            "luecke" => Bewertung::Luecke,
            "ausstehend" => Bewertung::Ausstehend,
            "unbewertet" => Bewertung::Unbewertet,
            "uebersprungen" => Bewertung::Uebersprungen,
            _ => return None,
        })
    }
}

/// True if `order` contains each of `0..n` exactly once. Guards every indexing
/// with a shown order, since logged orders are data and may be inconsistent.
fn ist_permutation(order: &[usize], n: usize) -> bool {
    let mut sorted = order.to_vec();
    sorted.sort_unstable();
    sorted.iter().copied().eq(0..n)
}

/// Checks that `antwort` fits the question and the shown order.
fn pruefe_antwort(frage: &Frage, reihenfolge: &[usize], antwort: &Antwort) -> Result<()> {
    if matches!(frage.inhalt, Inhalt::Auswahl { .. } | Inhalt::Offen { .. })
        && !ist_permutation(reihenfolge, frage.optionen().len())
    {
        return Err(invalid("shown order is not a permutation of the options"));
    }
    if !antwort.lesedenkfeld.trim().is_empty() && frage.rolle != Some(Rolle::Kontrolle) {
        return Err(invalid("reading think field is only allowed for controls"));
    }
    let graded = !matches!(frage.inhalt, Inhalt::Offen { .. });
    let needs_confidence = matches!(
        antwort.art,
        Antwortart::Gewaehlt { .. } | Antwortart::Freitext { .. }
    ) && graded;
    match (needs_confidence, antwort.sicherheit) {
        (true, None) => return Err(invalid("confidence is required for this answer")),
        (false, Some(_)) => return Err(invalid("confidence is not allowed for this answer")),
        _ => {}
    }
    match (&antwort.art, &frage.inhalt) {
        (Antwortart::WeissNicht | Antwortart::Uebersprungen, _) => {}
        // Blank text means "no answer"; the UI sends WeissNicht/Uebersprungen then.
        (Antwortart::Freitext { text }, Inhalt::Freitext { .. })
        | (Antwortart::Andere { text }, Inhalt::Offen { .. }) => {
            if text.trim().is_empty() {
                return Err(invalid("answer text must not be blank"));
            }
        }
        (Antwortart::Gewaehlt { angezeigt }, Inhalt::Auswahl { mehrfach, .. }) => {
            check_gewaehlt(angezeigt, frage.optionen().len(), *mehrfach)?;
        }
        (Antwortart::Gewaehlt { angezeigt }, Inhalt::Offen { .. }) => {
            check_gewaehlt(angezeigt, frage.optionen().len(), true)?;
        }
        _ => return Err(invalid("answer kind does not fit the question kind")),
    }
    Ok(())
}

fn check_gewaehlt(angezeigt: &[usize], n: usize, mehrfach: bool) -> Result<()> {
    if angezeigt.is_empty() {
        return Err(invalid("no option chosen"));
    }
    if angezeigt.iter().any(|&i| i >= n) {
        return Err(invalid("chosen index out of range"));
    }
    if angezeigt.iter().collect::<BTreeSet<_>>().len() != angezeigt.len() {
        return Err(invalid("duplicate chosen index"));
    }
    if !mehrfach && angezeigt.len() != 1 {
        return Err(invalid("exactly one option must be chosen"));
    }
    Ok(())
}

/// Grades an answer. `reihenfolge` maps shown position to original index, as
/// returned by [`stelle`].
pub fn bewerte(frage: &Frage, reihenfolge: &[usize], antwort: &Antwort) -> Result<Bewertung> {
    pruefe_antwort(frage, reihenfolge, antwort)?;
    Ok(match (&antwort.art, &frage.inhalt) {
        (Antwortart::Uebersprungen, _) => Bewertung::Uebersprungen,
        (Antwortart::WeissNicht, Inhalt::Offen { .. }) => Bewertung::Unbewertet,
        (Antwortart::WeissNicht, _) => Bewertung::Luecke,
        (_, Inhalt::Offen { .. }) => Bewertung::Unbewertet,
        (_, Inhalt::Freitext { .. }) => Bewertung::Ausstehend,
        (Antwortart::Gewaehlt { angezeigt }, Inhalt::Auswahl { richtig, .. }) => {
            let gewaehlt: BTreeSet<usize> = angezeigt.iter().map(|&i| reihenfolge[i]).collect();
            if gewaehlt == richtig.iter().copied().collect() {
                Bewertung::Richtig
            } else {
                Bewertung::Falsch
            }
        }
        _ => unreachable!("rejected by pruefe_antwort"),
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signal {
    /// Right and sure.
    Weiter,
    /// Right but unsure: repeat once.
    Festigen,
    /// Wrong and sure: the strongest signal.
    Fehlvorstellung,
    /// Wrong and unsure.
    KleineKorrektur,
    /// "Don't know": teach it, but it is no misconception.
    Luecke,
}

/// What confidence and result mean together. `None` when nothing can be derived
/// (pending, ungraded, skipped, or graded without confidence).
pub fn signal(bewertung: Bewertung, sicherheit: Option<Sicherheit>) -> Option<Signal> {
    match (bewertung, sicherheit) {
        (Bewertung::Richtig, Some(s)) if s.ist_sicher() => Some(Signal::Weiter),
        (Bewertung::Richtig, Some(_)) => Some(Signal::Festigen),
        (Bewertung::Falsch, Some(s)) if s.ist_sicher() => Some(Signal::Fehlvorstellung),
        (Bewertung::Falsch, Some(_)) => Some(Signal::KleineKorrektur),
        (Bewertung::Luecke, _) => Some(Signal::Luecke),
        _ => None,
    }
}

/// A question that was asked, with the order in which it was shown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GestellteFrage {
    pub frage: Frage,
    pub angezeigt: Vec<usize>,
}

fn is_art(e: &Event, art: &str, sitzung: &str) -> bool {
    e.get("art").and_then(Value::as_str) == Some(art)
        && e.get("sitzung").and_then(Value::as_str) == Some(sitzung)
}

fn parse_gestellt(e: &Event) -> Option<GestellteFrage> {
    let frage: Frage = serde_json::from_value(e.get("frage")?.clone()).ok()?;
    let angezeigt: Vec<usize> = serde_json::from_value(e.get("angezeigt")?.clone()).ok()?;
    // Inconsistent lines are skipped: later code indexes with `angezeigt`.
    frage.pruefe().ok()?;
    let n = match &frage.inhalt {
        Inhalt::Freitext { .. } => 0,
        _ => frage.optionen().len(),
    };
    if !ist_permutation(&angezeigt, n) {
        return None;
    }
    Some(GestellteFrage { frage, angezeigt })
}

/// The first `frage_gestellt` of this question in the session. The first wins so
/// that the explanation and order cannot change after the fact.
pub fn gestellt(events: &[Event], sitzung: &str, frage_id: &str) -> Option<GestellteFrage> {
    events
        .iter()
        .filter(|e| is_art(e, ART_GESTELLT, sitzung))
        .filter_map(parse_gestellt)
        .find(|g| g.frage.id == frage_id)
}

fn beantwortete_ids<'a>(events: &'a [Event], sitzung: &str) -> BTreeSet<&'a str> {
    events
        .iter()
        .filter(|e| is_art(e, ART_BEANTWORTET, sitzung))
        .filter_map(|e| e.get("frage_id").and_then(Value::as_str))
        .collect()
}

pub fn ist_beantwortet(events: &[Event], sitzung: &str, frage_id: &str) -> bool {
    beantwortete_ids(events, sitzung).contains(frage_id)
}

/// The first `frage_beantwortet` line of this question in the session.
fn antwortzeile<'a>(events: &'a [Event], sitzung: &str, frage_id: &str) -> Option<&'a Event> {
    events
        .iter()
        .filter(|e| is_art(e, ART_BEANTWORTET, sitzung))
        .find(|e| e.get("frage_id").and_then(Value::as_str) == Some(frage_id))
}

/// Rebuilds the [`Antwort`] from a logged answer line. `None` if the line lacks
/// what its kind needs.
fn antwort_aus_zeile(e: &Event) -> Option<Antwort> {
    let text = |key: &str| e.get(key).and_then(Value::as_str).map(str::to_owned);
    let art = match e.get("antwort")?.as_str()? {
        "gewaehlt" => Antwortart::Gewaehlt {
            angezeigt: e
                .get("gewaehlt")?
                .as_array()?
                .iter()
                .map(|g| g.get("index_angezeigt")?.as_u64()?.try_into().ok())
                .collect::<Option<Vec<usize>>>()?,
        },
        "freitext" => Antwortart::Freitext {
            text: text("freitext")?,
        },
        "andere" => Antwortart::Andere {
            text: text("andere")?,
        },
        "weiss_nicht" => Antwortart::WeissNicht,
        "uebersprungen" => Antwortart::Uebersprungen,
        _ => return None,
    };
    Some(Antwort {
        art,
        denkfeld: text("denkfeld").unwrap_or_default(),
        lesedenkfeld: text("lesedenkfeld").unwrap_or_default(),
        sicherheit: e
            .get("sicherheit")
            .and_then(Value::as_u64)
            .map(|w| Sicherheit::aus_log(w.min(100) as u8)),
    })
}

/// Grades an answered question again from `frage_gestellt` and the logged
/// answer, ignoring the stored `bewertung` string (a snapshot only). `None` if
/// the question was not asked or answered in this session, or a line is unusable.
fn neu_bewertet(events: &[Event], sitzung: &str, frage_id: &str) -> Option<Bewertung> {
    let asked = gestellt(events, sitzung, frage_id)?;
    let antwort = antwort_aus_zeile(antwortzeile(events, sitzung, frage_id)?)?;
    bewerte(&asked.frage, &asked.angezeigt, &antwort).ok()
}

/// The grade that counts for an answered question: the recomputation from
/// `frage_gestellt` and the answer. Only if that is `ausstehend` (free text) is
/// it superseded by the most recent valid `frage_bewertet`; events are
/// time-ordered by `log::read_all`, so the last one wins (ties: device name,
/// then line). `None` if the question was not asked or answered in this session.
pub fn geltende_bewertung(events: &[Event], sitzung: &str, frage_id: &str) -> Option<Bewertung> {
    let neu = neu_bewertet(events, sitzung, frage_id)?;
    if neu != Bewertung::Ausstehend {
        return Some(neu);
    }
    let settled = events
        .iter()
        .filter(|e| is_art(e, ART_BEWERTET, sitzung))
        .filter(|e| e.get("frage_id").and_then(Value::as_str) == Some(frage_id))
        .filter_map(|e| e.get("bewertung").and_then(Value::as_str))
        .filter_map(Bewertung::from_str_opt)
        // A follow-up must settle the question; anything else is ignored.
        .rfind(|b| matches!(b, Bewertung::Richtig | Bewertung::Falsch));
    Some(settled.unwrap_or(Bewertung::Ausstehend))
}

/// Asked but not yet answered, in log order. They show up again after a restart.
pub fn offene_fragen(events: &[Event], sitzung: &str) -> Vec<GestellteFrage> {
    let answered = beantwortete_ids(events, sitzung);
    let mut seen = BTreeSet::new();
    events
        .iter()
        .filter(|e| is_art(e, ART_GESTELLT, sitzung))
        .filter_map(parse_gestellt)
        .filter(|g| seen.insert(g.frage.id.clone()))
        .filter(|g| !answered.contains(g.frage.id.as_str()))
        .collect()
}

fn sitzungen_dir_and_device(vault: &Vault) -> Result<(PathBuf, String)> {
    // Without a device name there is no log file to write to.
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    Ok((vault.path("sitzungen"), device))
}

fn to_event(v: Value) -> Event {
    match v {
        Value::Object(m) => m,
        _ => unreachable!("event literals are objects"),
    }
}

fn gestellt_event(sitzung: &str, frage: &Frage, angezeigt: &[usize]) -> Result<Event> {
    Ok(to_event(json!({
        "art": ART_GESTELLT,
        "sitzung": sitzung,
        "frage": serde_json::to_value(frage)?,
        "angezeigt": angezeigt,
    })))
}

/// Validates, shuffles and logs a question. Returns the shown order
/// (position shown -> original index). The explanation is part of the logged
/// question, so it is fixed before anyone can answer.
pub fn stelle(vault: &Vault, sitzung: &str, frage: &Frage) -> Result<Vec<usize>> {
    frage.pruefe()?;
    let (dir, device) = sitzungen_dir_and_device(vault)?;
    let events_log = log::read_shared(&dir)?;
    let events = &events_log.events;
    if gestellt(events, sitzung, &frage.id).is_some() {
        return Err(invalid(format!(
            "question {} was already asked in this session",
            frage.id
        )));
    }
    let angezeigt = anzeige_reihenfolge(sitzung, frage);
    log::append(&dir, &device, gestellt_event(sitzung, frage, &angezeigt)?)?;
    Ok(angezeigt)
}

fn beantwortet_event(
    sitzung: &str,
    frage: &Frage,
    reihenfolge: &[usize],
    antwort: &Antwort,
    bewertung: Bewertung,
) -> Result<Event> {
    let optionen = frage.optionen();
    let mut e = to_event(json!({
        "art": ART_BEANTWORTET,
        "sitzung": sitzung,
        "frage_id": frage.id,
        "bewertung": bewertung.as_str(),
        "denkfeld": antwort.denkfeld,
        "lesedenkfeld": antwort.lesedenkfeld,
    }));
    if let Some(s) = antwort.sicherheit {
        e.insert("sicherheit".into(), s.wert().into());
    }
    if let Some(k) = &frage.knoten {
        e.insert("knoten".into(), k.clone().into());
    }
    if let Some(r) = frage.rolle {
        e.insert("rolle".into(), serde_json::to_value(r)?);
    }
    match &antwort.art {
        Antwortart::Gewaehlt { angezeigt } => {
            e.insert("antwort".into(), "gewaehlt".into());
            // Text and value are stored, never just the index: the option list
            // may be reinterpreted later.
            let gewaehlt: Vec<Value> = angezeigt
                .iter()
                .map(|&i| {
                    let o = &optionen[reihenfolge[i]];
                    json!({"index_angezeigt": i, "text": o.text, "wert": o.wert})
                })
                .collect();
            e.insert("gewaehlt".into(), gewaehlt.into());
        }
        Antwortart::Freitext { text } => {
            e.insert("antwort".into(), "freitext".into());
            e.insert("freitext".into(), text.clone().into());
        }
        Antwortart::Andere { text } => {
            e.insert("antwort".into(), "andere".into());
            e.insert("andere".into(), text.clone().into());
        }
        Antwortart::WeissNicht => {
            e.insert("antwort".into(), "weiss_nicht".into());
        }
        Antwortart::Uebersprungen => {
            e.insert("antwort".into(), "uebersprungen".into());
        }
    }
    if let Inhalt::Auswahl { richtig, .. } = &frage.inhalt {
        let mut shown: Vec<usize> = richtig
            .iter()
            .filter_map(|r| reihenfolge.iter().position(|o| o == r))
            .collect();
        shown.sort_unstable();
        e.insert("richtig_indizes_angezeigt".into(), json!(shown));
    }
    Ok(e)
}

/// Grades and logs an answer. Refuses if the question was not asked in this
/// session, was changed since, or is already answered.
pub fn beantworte(
    vault: &Vault,
    sitzung: &str,
    frage: &Frage,
    antwort: &Antwort,
) -> Result<Bewertung> {
    let (dir, device) = sitzungen_dir_and_device(vault)?;
    let events_log = log::read_shared(&dir)?;
    let events = &events_log.events;
    let asked = gestellt(events, sitzung, &frage.id).ok_or_else(|| {
        invalid(format!(
            "question {} was not asked in this session",
            frage.id
        ))
    })?;
    if &asked.frage != frage {
        return Err(invalid(format!(
            "question {} differs from the one that was asked",
            frage.id
        )));
    }
    if ist_beantwortet(events, sitzung, &frage.id) {
        return Err(invalid(format!(
            "question {} is already answered",
            frage.id
        )));
    }
    // The logged order is authoritative, not a recomputed one.
    let bewertung = bewerte(&asked.frage, &asked.angezeigt, antwort)?;
    let event = beantwortet_event(sitzung, &asked.frage, &asked.angezeigt, antwort, bewertung)?;
    log::append(&dir, &device, event)?;
    Ok(bewertung)
}

/// Logs the model's grade for an answer that was left `ausstehend`. Only
/// `richtig` or `falsch` settle a question; a later call corrects an earlier one.
pub fn bewerte_nachtraeglich(
    vault: &Vault,
    sitzung: &str,
    frage_id: &str,
    bewertung: Bewertung,
) -> Result<()> {
    if !matches!(bewertung, Bewertung::Richtig | Bewertung::Falsch) {
        return Err(invalid("a follow-up grade must be richtig or falsch"));
    }
    let (dir, device) = sitzungen_dir_and_device(vault)?;
    let events_log = log::read_shared(&dir)?;
    let events = &events_log.events;
    // The pending state is read from the log, so a settled answer of another
    // kind (e.g. a multiple-choice one) cannot be regraded by mistake.
    if !is_pending(events, sitzung, frage_id) {
        return Err(invalid(format!(
            "question {frage_id} has no pending answer in this session"
        )));
    }
    let event = to_event(json!({
        "art": ART_BEWERTET,
        "sitzung": sitzung,
        "frage_id": frage_id,
        "bewertung": bewertung.as_str(),
    }));
    log::append(&dir, &device, event)?;
    Ok(())
}

fn is_pending(events: &[Event], sitzung: &str, frage_id: &str) -> bool {
    neu_bewertet(events, sitzung, frage_id) == Some(Bewertung::Ausstehend)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opt(t: &str) -> Auswahloption {
        Auswahloption {
            text: t.into(),
            wert: t.to_lowercase(),
        }
    }

    fn auswahl(richtig: Vec<usize>, mehrfach: bool) -> Frage {
        Frage {
            id: "f1".into(),
            text: "Which?".into(),
            inhalt: Inhalt::Auswahl {
                optionen: vec![opt("A"), opt("B"), opt("C"), opt("D"), opt("E")],
                richtig,
                mehrfach,
            },
            erklaerung: "Because.".into(),
            knoten: Some("k1".into()),
            rolle: Some(Rolle::Kontrolle),
        }
    }

    fn freitext() -> Frage {
        Frage {
            id: "f2".into(),
            text: "Explain".into(),
            inhalt: Inhalt::Freitext {
                antwort: "42".into(),
            },
            erklaerung: "Because.".into(),
            knoten: None,
            rolle: None,
        }
    }

    fn offen() -> Frage {
        Frage {
            id: "f3".into(),
            text: "What now?".into(),
            inhalt: Inhalt::Offen {
                optionen: vec![opt("X"), opt("Y")],
            },
            erklaerung: String::new(),
            knoten: None,
            rolle: None,
        }
    }

    fn gewaehlt(angezeigt: Vec<usize>, s: u8) -> Antwort {
        Antwort {
            art: Antwortart::Gewaehlt { angezeigt },
            denkfeld: String::new(),
            lesedenkfeld: String::new(),
            sicherheit: Some(Sicherheit::try_from(s).unwrap()),
        }
    }

    fn ohne_wahl(art: Antwortart) -> Antwort {
        Antwort {
            art,
            denkfeld: String::new(),
            lesedenkfeld: String::new(),
            sicherheit: None,
        }
    }

    #[test]
    fn pruefe_rejects_broken_questions() {
        assert!(auswahl(vec![1], false).pruefe().is_ok());
        assert!(auswahl(vec![1, 3], true).pruefe().is_ok());

        let mut f = auswahl(vec![1], false);
        f.erklaerung = "  ".into();
        assert!(f.pruefe().is_err(), "empty explanation");
        let mut f = freitext();
        f.erklaerung.clear();
        assert!(f.pruefe().is_err(), "empty explanation, free text");

        assert!(auswahl(vec![5], false).pruefe().is_err(), "index too big");
        assert!(auswahl(vec![], false).pruefe().is_err(), "no correct");
        assert!(auswahl(vec![1, 1], true).pruefe().is_err(), "duplicate");
        assert!(auswahl(vec![1, 2], false).pruefe().is_err(), "two correct");

        let mut f = auswahl(vec![0], false);
        if let Inhalt::Auswahl { optionen, .. } = &mut f.inhalt {
            optionen.truncate(1);
        }
        assert!(f.pruefe().is_err(), "one option");
        let mut f = auswahl(vec![0], false);
        f.id.clear();
        assert!(f.pruefe().is_err(), "no id");
    }

    #[test]
    fn open_question_needs_no_explanation_and_no_node_for_roles() {
        assert!(offen().pruefe().is_ok());
        let mut f = auswahl(vec![0], false);
        f.knoten = None; // probe: no node, role stays allowed
        assert!(f.pruefe().is_ok());
    }

    #[test]
    fn shuffle_is_fixed_for_a_seed() {
        // Pinned on purpose: changing the algorithm would reinterpret old logs.
        assert_eq!(reihenfolge("s1:f1", 5), [2, 4, 1, 3, 0]);
        assert_eq!(reihenfolge("s1:f2", 5), [3, 1, 4, 2, 0]);
        assert_eq!(reihenfolge("s1:f1", 8), [0, 5, 1, 2, 7, 4, 6, 3]);
    }

    #[test]
    fn shuffle_is_a_permutation_and_varies_with_seed() {
        for n in 0..12 {
            let mut o = reihenfolge("x", n);
            o.sort_unstable();
            assert_eq!(o, (0..n).collect::<Vec<_>>());
        }
        assert_eq!(reihenfolge("x", 6), reihenfolge("x", 6));
        let distinct: BTreeSet<_> = (0..20)
            .map(|i| reihenfolge(&format!("seed{i}"), 6))
            .collect();
        assert!(distinct.len() > 10);
    }

    #[test]
    fn confidence_accepts_only_the_six_steps() {
        for s in Sicherheit::STUFEN {
            assert_eq!(Sicherheit::try_from(s).unwrap().wert(), s);
        }
        for s in [1u8, 29, 51, 99, 101, 255] {
            assert!(Sicherheit::try_from(s).is_err(), "{s}");
        }
        assert_eq!(Sicherheit::default().wert(), 50);
        assert!(serde_json::from_str::<Sicherheit>("60").is_err());
        assert_eq!(serde_json::to_string(&Sicherheit::default()).unwrap(), "50");
    }

    #[test]
    fn slider_snaps_to_nearest_step() {
        let snap = |v| Sicherheit::naechste_stufe(v).wert();
        assert_eq!(snap(0), 0);
        assert_eq!(snap(14), 0);
        assert_eq!(snap(15), 30); // tie goes up
        assert_eq!(snap(41), 50);
        assert_eq!(snap(60), 70);
        assert_eq!(snap(94), 90);
        assert_eq!(snap(99), 100);
        assert_eq!(snap(200), 100);
    }

    #[test]
    fn logged_confidence_is_rounded_ties_down() {
        let read = |v| Sicherheit::aus_log(v).wert();
        for step in Sicherheit::STUFEN {
            assert_eq!(read(step), step, "steps stay");
        }
        assert_eq!(read(14), 0);
        assert_eq!(read(15), 0); // tie goes down, unlike the slider
        assert_eq!(read(16), 30);
        assert_eq!(read(40), 30);
        assert_eq!(read(60), 50); // the value from the L0 example
        assert_eq!(read(80), 70);
        assert_eq!(read(95), 90);
        assert_eq!(read(96), 100);
        assert_eq!(read(255), 100);
        // Writing stays strict.
        assert!(Sicherheit::try_from(60).is_err());
    }

    #[test]
    fn grades_through_the_shuffled_order() {
        let f = auswahl(vec![1], false); // original option B
        let order = reihenfolge("s1:f1", 5); // [2, 4, 1, 3, 0]: B is shown at position 2
        assert_eq!(
            bewerte(&f, &order, &gewaehlt(vec![2], 90)).unwrap(),
            Bewertung::Richtig
        );
        // Position 1 shows E; the same index without the shuffle would be B.
        assert_eq!(
            bewerte(&f, &order, &gewaehlt(vec![1], 90)).unwrap(),
            Bewertung::Falsch
        );
    }

    #[test]
    fn multiple_choice_needs_exactly_the_right_set() {
        let f = auswahl(vec![0, 3], true);
        let id: Vec<usize> = (0..5).collect();
        let g = |v: Vec<usize>| bewerte(&f, &id, &gewaehlt(v, 70)).unwrap();
        assert_eq!(g(vec![3, 0]), Bewertung::Richtig);
        assert_eq!(g(vec![0]), Bewertung::Falsch);
        assert_eq!(g(vec![0, 3, 4]), Bewertung::Falsch);
    }

    #[test]
    fn malformed_answers_are_errors() {
        let f = auswahl(vec![1], false);
        let id: Vec<usize> = (0..5).collect();
        assert!(bewerte(&f, &id, &gewaehlt(vec![], 50)).is_err());
        assert!(bewerte(&f, &id, &gewaehlt(vec![9], 50)).is_err());
        assert!(
            bewerte(&f, &id, &gewaehlt(vec![0, 1], 50)).is_err(),
            "single"
        );
        assert!(
            bewerte(&f, &[0, 1], &gewaehlt(vec![0], 50)).is_err(),
            "order"
        );
        assert!(bewerte(&f, &[0, 0, 1, 2, 3], &gewaehlt(vec![0], 50)).is_err());
        // Out of range or too short must be an error, never an indexing panic.
        assert!(bewerte(&f, &[0, 1, 7, 3, 4], &gewaehlt(vec![2], 50)).is_err());
        assert!(bewerte(&f, &[0, 1], &gewaehlt(vec![1], 50)).is_err());
        let o = offen();
        let pick = ohne_wahl(Antwortart::Gewaehlt { angezeigt: vec![1] });
        assert!(bewerte(&o, &[0, 1, 7], &pick).is_err());
        assert!(bewerte(&o, &[0], &pick).is_err());
        assert!(bewerte(&o, &[1, 1], &pick).is_err());
        let skip = ohne_wahl(Antwortart::Uebersprungen);
        assert!(bewerte(&o, &[0], &skip).is_err());
        let mut a = gewaehlt(vec![0], 50);
        a.sicherheit = None;
        assert!(bewerte(&f, &id, &a).is_err(), "confidence required");
        let free = ohne_wahl(Antwortart::Freitext { text: "x".into() });
        assert!(bewerte(&f, &id, &free).is_err(), "kind mismatch");
    }

    #[test]
    fn dont_know_is_a_gap_and_carries_no_confidence() {
        let f = auswahl(vec![1], false);
        let id: Vec<usize> = (0..5).collect();
        let a = ohne_wahl(Antwortart::WeissNicht);
        assert_eq!(bewerte(&f, &id, &a).unwrap(), Bewertung::Luecke);
        let mut with = a.clone();
        with.sicherheit = Some(Sicherheit::default());
        assert!(bewerte(&f, &id, &with).is_err());
        let skip = ohne_wahl(Antwortart::Uebersprungen);
        assert_eq!(bewerte(&f, &id, &skip).unwrap(), Bewertung::Uebersprungen);
        let mut with = skip;
        with.sicherheit = Some(Sicherheit::default());
        assert!(bewerte(&f, &id, &with).is_err());
    }

    #[test]
    fn reading_field_only_for_controls() {
        let id: Vec<usize> = (0..5).collect();
        let mut a = gewaehlt(vec![1], 50);
        a.lesedenkfeld = "while reading I thought".into();

        let mut f = auswahl(vec![1], false);
        assert!(bewerte(&f, &id, &a).is_ok());
        f.rolle = Some(Rolle::Vorhersage);
        assert!(bewerte(&f, &id, &a).is_err());
        f.rolle = None;
        assert!(bewerte(&f, &id, &a).is_err());
        a.lesedenkfeld = "  ".into();
        assert!(bewerte(&f, &id, &a).is_ok(), "blank counts as empty");
    }

    #[test]
    fn free_text_is_pending_and_open_is_ungraded() {
        let a = Antwort {
            art: Antwortart::Freitext { text: "42".into() },
            denkfeld: String::new(),
            lesedenkfeld: String::new(),
            sicherheit: Some(Sicherheit::default()),
        };
        assert_eq!(
            bewerte(&freitext(), &[], &a).unwrap(),
            Bewertung::Ausstehend
        );

        let o = offen();
        let id = [0, 1];
        assert_eq!(
            bewerte(&o, &id, &ohne_wahl(Antwortart::Andere { text: "z".into() })).unwrap(),
            Bewertung::Unbewertet
        );
        let mut pick = ohne_wahl(Antwortart::Gewaehlt { angezeigt: vec![0] });
        assert_eq!(bewerte(&o, &id, &pick).unwrap(), Bewertung::Unbewertet);
        pick.sicherheit = Some(Sicherheit::default());
        assert!(bewerte(&o, &id, &pick).is_err(), "no confidence on open");
        let mut other = ohne_wahl(Antwortart::Andere { text: "z".into() });
        assert!(bewerte(&auswahl(vec![0], false), &[0, 1, 2, 3, 4], &other).is_err());
        other.art = Antwortart::WeissNicht;
        assert_eq!(bewerte(&o, &id, &other).unwrap(), Bewertung::Unbewertet);
    }

    #[test]
    fn blank_texts_are_errors() {
        let blank = |text: &str| Antwort {
            art: Antwortart::Freitext { text: text.into() },
            denkfeld: String::new(),
            lesedenkfeld: String::new(),
            sicherheit: Some(Sicherheit::default()),
        };
        assert!(bewerte(&freitext(), &[], &blank("")).is_err());
        assert!(bewerte(&freitext(), &[], &blank(" \n\t")).is_err());
        assert!(bewerte(&freitext(), &[], &blank("x")).is_ok());
        for t in ["", "  "] {
            let a = ohne_wahl(Antwortart::Andere { text: t.into() });
            assert!(bewerte(&offen(), &[0, 1], &a).is_err());
        }
    }

    #[test]
    fn signal_table() {
        let s = |v: u8| Some(Sicherheit::try_from(v).unwrap());
        use Bewertung::*;
        assert_eq!(signal(Richtig, s(90)), Some(Signal::Weiter));
        assert_eq!(signal(Richtig, s(70)), Some(Signal::Weiter));
        assert_eq!(signal(Richtig, s(50)), Some(Signal::Festigen));
        assert_eq!(signal(Richtig, s(0)), Some(Signal::Festigen));
        assert_eq!(signal(Falsch, s(100)), Some(Signal::Fehlvorstellung));
        assert_eq!(signal(Falsch, s(70)), Some(Signal::Fehlvorstellung));
        assert_eq!(signal(Falsch, s(50)), Some(Signal::KleineKorrektur));
        assert_eq!(signal(Falsch, s(0)), Some(Signal::KleineKorrektur));
        assert_eq!(signal(Luecke, None), Some(Signal::Luecke));
        assert_eq!(signal(Richtig, None), None);
        for b in [Ausstehend, Unbewertet, Uebersprungen] {
            assert_eq!(signal(b, s(90)), None);
        }
    }

    #[test]
    fn question_survives_json_round_trip() {
        for f in [auswahl(vec![1], false), freitext(), offen()] {
            let json = serde_json::to_string(&f).unwrap();
            assert_eq!(serde_json::from_str::<Frage>(&json).unwrap(), f);
        }
        let json = serde_json::to_value(auswahl(vec![1], false)).unwrap();
        assert_eq!(json["inhalt"]["art"], "auswahl");
        assert_eq!(json["rolle"], "kontrolle");
        let json = serde_json::to_value(freitext()).unwrap();
        assert!(json.get("rolle").is_none() && json.get("knoten").is_none());
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn events(v: &Vault) -> Vec<Event> {
        log::read_all(&v.path("sitzungen")).unwrap().events
    }

    #[test]
    fn round_trip_through_the_vault() {
        let (_d, v) = vault();
        let f = auswahl(vec![1], false);
        let order = stelle(&v, "s1", &f).unwrap();
        assert_eq!(order, reihenfolge("s1:f1", 5));

        // Open after asking, also after a "restart" (re-reading the log).
        let open = offene_fragen(&events(&v), "s1");
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].frage, f);
        assert_eq!(open[0].angezeigt, order);
        assert!(offene_fragen(&events(&v), "other").is_empty());

        let pos = order.iter().position(|&o| o == 1).unwrap();
        let mut a = gewaehlt(vec![pos], 90);
        a.denkfeld = "because".into();
        assert_eq!(beantworte(&v, "s1", &f, &a).unwrap(), Bewertung::Richtig);
        assert!(offene_fragen(&events(&v), "s1").is_empty());

        let evs = events(&v);
        let e = evs.iter().find(|e| e["art"] == ART_BEANTWORTET).unwrap();
        assert_eq!(e["gewaehlt"][0]["text"], "B");
        assert_eq!(e["gewaehlt"][0]["wert"], "b");
        assert_eq!(e["gewaehlt"][0]["index_angezeigt"], pos);
        assert_eq!(e["richtig_indizes_angezeigt"], json!([pos]));
        assert_eq!(e["bewertung"], "richtig");
        assert_eq!(e["sicherheit"], 90);
        assert_eq!(e["denkfeld"], "because");
        assert_eq!(e["knoten"], "k1");
        assert_eq!(e["rolle"], "kontrolle");
        let g = evs.iter().find(|e| e["art"] == ART_GESTELLT).unwrap();
        assert_eq!(g["frage"]["erklaerung"], "Because.");
        assert_eq!(g["frage"]["inhalt"]["richtig"], json!([1]));

        // The log file sits in sitzungen/ under the device name.
        let names: Vec<_> = std::fs::read_dir(v.path("sitzungen"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".jsonl"))
            .collect();
        assert_eq!(names.len(), 1);
        assert!(names[0].starts_with("pc-"));
    }

    #[test]
    fn refuses_double_answer_unasked_and_changed_questions() {
        let (_d, v) = vault();
        let f = auswahl(vec![1], false);
        let a = ohne_wahl(Antwortart::WeissNicht);

        assert!(beantworte(&v, "s1", &f, &a).is_err(), "not asked yet");
        stelle(&v, "s1", &f).unwrap();
        assert!(stelle(&v, "s1", &f).is_err(), "asked twice");
        assert!(beantworte(&v, "s2", &f, &a).is_err(), "other session");

        let mut changed = f.clone();
        changed.erklaerung = "different".into();
        assert!(beantworte(&v, "s1", &changed, &a).is_err(), "changed");

        assert_eq!(beantworte(&v, "s1", &f, &a).unwrap(), Bewertung::Luecke);
        assert!(beantworte(&v, "s1", &f, &a).is_err(), "answered twice");
        assert_eq!(events(&v).len(), 2);
    }

    #[test]
    fn invalid_question_is_not_logged_and_device_is_needed() {
        let (_d, v) = vault();
        let mut f = auswahl(vec![1], false);
        f.erklaerung.clear();
        assert!(stelle(&v, "s1", &f).is_err());
        assert!(events(&v).is_empty());

        let dir = tempfile::tempdir().unwrap();
        let nodevice = Vault::init(dir.path()).unwrap();
        assert!(stelle(&nodevice, "s1", &auswahl(vec![1], false)).is_err());
    }

    #[test]
    fn open_and_free_text_questions_in_the_log() {
        let (_d, v) = vault();
        assert_eq!(
            stelle(&v, "s1", &offen()).unwrap(),
            vec![0, 1],
            "not shuffled"
        );
        assert!(stelle(&v, "s1", &freitext()).unwrap().is_empty());
        assert_eq!(offene_fragen(&events(&v), "s1").len(), 2);

        let a = Antwort {
            art: Antwortart::Freitext { text: "41".into() },
            denkfeld: "hm".into(),
            lesedenkfeld: String::new(),
            sicherheit: Some(Sicherheit::try_from(30).unwrap()),
        };
        assert_eq!(
            beantworte(&v, "s1", &freitext(), &a).unwrap(),
            Bewertung::Ausstehend
        );
        let rest = offene_fragen(&events(&v), "s1");
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].frage.id, "f3");
    }

    #[test]
    fn open_question_logs_text_and_value_of_the_choice() {
        let (_d, v) = vault();
        let f = offen();
        stelle(&v, "s1", &f).unwrap();
        let a = ohne_wahl(Antwortart::Gewaehlt { angezeigt: vec![1] });
        assert_eq!(beantworte(&v, "s1", &f, &a).unwrap(), Bewertung::Unbewertet);
        let evs = events(&v);
        let e = evs.iter().find(|e| e["art"] == ART_BEANTWORTET).unwrap();
        assert_eq!(e["gewaehlt"][0]["text"], "Y");
        assert_eq!(e["gewaehlt"][0]["wert"], "y");
        assert_eq!(e["gewaehlt"][0]["index_angezeigt"], 1);
        assert!(e.get("sicherheit").is_none());
        assert!(e.get("richtig_indizes_angezeigt").is_none());
    }

    #[test]
    fn open_questions_skip_inconsistent_lines() {
        let (_d, v) = vault();
        let dir = v.path("sitzungen");
        let line = |frage: &Frage, angezeigt: Value| {
            to_event(json!({
                "art": ART_GESTELLT,
                "sitzung": "s1",
                "frage": serde_json::to_value(frage).unwrap(),
                "angezeigt": angezeigt,
            }))
        };
        let mut bad_id = auswahl(vec![1], false);
        bad_id.id = "g1".into();
        let mut o = offen();
        o.id = "g2".into();
        let mut no_expl = auswahl(vec![1], false);
        no_expl.id = "g3".into();
        no_expl.erklaerung.clear();
        let mut fine = auswahl(vec![1], false);
        fine.id = "ok".into();
        for e in [
            line(&bad_id, json!([0, 1, 7, 3, 4])),  // out of range
            line(&bad_id, json!([0, 1])),           // too short
            line(&o, json!([0, 1, 7])),             // open, out of range
            line(&o, json!([1])),                   // open, too short
            line(&no_expl, json!([0, 1, 2, 3, 4])), // fails pruefe
            line(&fine, json!([4, 3, 2, 1, 0])),
        ] {
            log::append(&dir, "pc", e).unwrap();
        }
        let open = offene_fragen(&events(&v), "s1");
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].frage.id, "ok");
        // An inconsistent line cannot be answered either.
        let a = ohne_wahl(Antwortart::WeissNicht);
        assert!(beantworte(&v, "s1", &bad_id, &a).is_err());
    }

    #[test]
    fn open_questions_skip_broken_events() {
        let (_d, v) = vault();
        let junk = to_event(json!({"art": ART_GESTELLT, "sitzung": "s1", "frage": 3}));
        log::append(&v.path("sitzungen"), "pc", junk).unwrap();
        assert!(offene_fragen(&events(&v), "s1").is_empty());
    }

    #[test]
    fn follow_up_grade_settles_a_pending_free_text_answer() {
        let (_d, v) = vault();
        stelle(&v, "s1", &freitext()).unwrap();
        let a = Antwort {
            art: Antwortart::Freitext { text: "41".into() },
            denkfeld: String::new(),
            lesedenkfeld: String::new(),
            sicherheit: Some(Sicherheit::try_from(70).unwrap()),
        };
        // Not answered yet: nothing to settle.
        assert!(bewerte_nachtraeglich(&v, "s1", "f2", Bewertung::Falsch).is_err());
        assert_eq!(geltende_bewertung(&events(&v), "s1", "f2"), None);

        beantworte(&v, "s1", &freitext(), &a).unwrap();
        assert_eq!(
            geltende_bewertung(&events(&v), "s1", "f2"),
            Some(Bewertung::Ausstehend)
        );

        // Only a final grade is accepted, and only for this session.
        assert!(bewerte_nachtraeglich(&v, "s1", "f2", Bewertung::Luecke).is_err());
        assert!(bewerte_nachtraeglich(&v, "s2", "f2", Bewertung::Falsch).is_err());

        bewerte_nachtraeglich(&v, "s1", "f2", Bewertung::Falsch).unwrap();
        assert_eq!(
            geltende_bewertung(&events(&v), "s1", "f2"),
            Some(Bewertung::Falsch)
        );
        // The most recent grade wins; the answer line itself is untouched.
        bewerte_nachtraeglich(&v, "s1", "f2", Bewertung::Richtig).unwrap();
        let evs = events(&v);
        assert_eq!(
            geltende_bewertung(&evs, "s1", "f2"),
            Some(Bewertung::Richtig)
        );
        let answer = evs.iter().find(|e| e["art"] == ART_BEANTWORTET).unwrap();
        assert_eq!(answer["bewertung"], "ausstehend");
    }

    #[test]
    fn follow_up_grade_never_overrides_a_settled_answer() {
        let (_d, v) = vault();
        let f = auswahl(vec![1], false);
        let order = stelle(&v, "s1", &f).unwrap();
        let pos = order.iter().position(|&o| o == 1).unwrap();
        beantworte(&v, "s1", &f, &gewaehlt(vec![pos], 90)).unwrap();
        assert!(bewerte_nachtraeglich(&v, "s1", "f1", Bewertung::Falsch).is_err());

        // A stray follow-up for a graded answer is ignored: the grade is
        // recomputed from the question and the answer, not read from the follow-up.
        let stray = to_event(json!({
            "art": ART_BEWERTET, "sitzung": "s1", "frage_id": "f1", "bewertung": "falsch",
        }));
        log::append(&v.path("sitzungen"), "pc", stray).unwrap();
        assert_eq!(
            geltende_bewertung(&events(&v), "s1", "f1"),
            Some(Bewertung::Richtig)
        );
    }

    #[test]
    fn follow_up_ignores_unusable_grades() {
        let (_d, v) = vault();
        stelle(&v, "s1", &freitext()).unwrap();
        let a = Antwort {
            art: Antwortart::Freitext { text: "42".into() },
            denkfeld: String::new(),
            lesedenkfeld: String::new(),
            sicherheit: Some(Sicherheit::try_from(50).unwrap()),
        };
        beantworte(&v, "s1", &freitext(), &a).unwrap();
        for b in ["nonsense", "luecke"] {
            let e = to_event(json!({
                "art": ART_BEWERTET, "sitzung": "s1", "frage_id": "f2", "bewertung": b,
            }));
            log::append(&v.path("sitzungen"), "pc", e).unwrap();
        }
        assert_eq!(
            geltende_bewertung(&events(&v), "s1", "f2"),
            Some(Bewertung::Ausstehend)
        );
    }

    #[test]
    fn grade_is_recomputed_not_read_from_the_stored_string() {
        let (_d, v) = vault();
        let f = auswahl(vec![1], false);
        let order = stelle(&v, "s1", &f).unwrap();
        let right = order.iter().position(|&o| o == 1).unwrap();
        let wrong = order.iter().position(|&o| o == 3).unwrap();
        // The line claims "richtig" but the choice is wrong. A foreign
        // confidence (60) is read by rounding.
        let line = |pos: usize| {
            to_event(json!({
                "art": ART_BEANTWORTET, "sitzung": "s1", "frage_id": "f1",
                "antwort": "gewaehlt", "bewertung": "richtig", "sicherheit": 60,
                "gewaehlt": [{"index_angezeigt": pos, "text": "x", "wert": "x"}],
                "denkfeld": "", "lesedenkfeld": "",
            }))
        };
        log::append(&v.path("sitzungen"), "pc", line(wrong)).unwrap();
        assert_eq!(
            geltende_bewertung(&events(&v), "s1", "f1"),
            Some(Bewertung::Falsch)
        );

        // And the other way round: a stored "falsch" does not count either.
        let (_d2, v2) = vault();
        stelle(&v2, "s1", &f).unwrap();
        let mut e = line(right);
        e.insert("bewertung".into(), "falsch".into());
        log::append(&v2.path("sitzungen"), "pc", e).unwrap();
        assert_eq!(
            geltende_bewertung(&events(&v2), "s1", "f1"),
            Some(Bewertung::Richtig)
        );

        // An unusable line (index out of range) yields no grade.
        let (_d3, v3) = vault();
        stelle(&v3, "s1", &f).unwrap();
        log::append(&v3.path("sitzungen"), "pc", line(9)).unwrap();
        assert_eq!(geltende_bewertung(&events(&v3), "s1", "f1"), None);
        // A question that was never asked has no grade either.
        assert_eq!(geltende_bewertung(&events(&v3), "s1", "nope"), None);
    }
}
