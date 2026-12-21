//! Diagnostic tutor feedback, 60s transfer checks, and 2s fit checks stored as
//! append-only `df_*` events in `sitzungen/`. Derived state (latest revision per
//! message, consumed steering signals, adopted Cortex rule candidates) is always
//! recomputed from the log, never rewritten in place.

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{Error, Result};
use crate::{lehrhinweise, log, Id, Vault};

pub const ORDNER: &str = "sitzungen";
pub const MAX_REGEL_ZEICHEN: usize = lehrhinweise::MAX_REGEL_ZEICHEN;
pub const MAX_FREITEXT_ZEICHEN: usize = 200;
pub const MAX_AUSZUG_ZEICHEN: usize = 160;
pub const MAX_TITEL_ZEICHEN: usize = 120;
pub const MAX_FRAGE_ZEICHEN: usize = 220;
pub const MAX_ANTWORT_ZEICHEN: usize = 400;
pub const MAX_STEUERSIGNAL_ZEICHEN: usize = 240;

const ART_DIAGNOSE: &str = "df_diagnose";
const ART_ABSCHLUSS: &str = "df_abschluss";
const ART_VERBRAUCHT: &str = "df_verbraucht";
const ART_REGEL_UEBERNOMMEN: &str = "df_regel_uebernommen";
const MODUS_FREI: &str = "frei";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DiagnoseArt.ts"))]
pub enum DiagnoseArt {
    SchrittZuGross,
    SchonBekannt,
    WhiteboardUnklar,
    FachlichZweifelhaft,
}

impl DiagnoseArt {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SchrittZuGross => "schritt_zu_gross",
            Self::SchonBekannt => "schon_bekannt",
            Self::WhiteboardUnklar => "whiteboard_unklar",
            Self::FachlichZweifelhaft => "fachlich_zweifelhaft",
        }
    }

    pub fn parse(wert: &str) -> Option<Self> {
        match wert {
            "schritt_zu_gross" => Some(Self::SchrittZuGross),
            "schon_bekannt" => Some(Self::SchonBekannt),
            "whiteboard_unklar" => Some(Self::WhiteboardUnklar),
            "fachlich_zweifelhaft" => Some(Self::FachlichZweifelhaft),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::SchrittZuGross => "Schritt zu groß",
            Self::SchonBekannt => "Schon bekannt",
            Self::WhiteboardUnklar => "Whiteboard unklar",
            Self::FachlichZweifelhaft => "Fachlich zweifelhaft",
        }
    }

    pub fn steuersignal(self) -> &'static str {
        match self {
            Self::SchrittZuGross => "Schrittweite verkleinern, stärkeres Fading nutzen.",
            Self::SchonBekannt => "Tempo straffen, Bekanntes kurz fassen und weitergehen.",
            Self::WhiteboardUnklar => {
                "Whiteboard-Skizze klären, beschriften und gezielt hervorheben."
            }
            Self::FachlichZweifelhaft => {
                "Aussage fachlich gegenprüfen, Quelle und Annahmen nennen."
            }
        }
    }

    pub fn regel_kandidat(self) -> &'static str {
        match self {
            Self::SchrittZuGross => {
                "Schritte kleiner teilen und Zwischenschritte vormachen, bevor gefragt wird."
            }
            Self::SchonBekannt => {
                "Bekannte Grundlagen straffen und rascher zu neuen Fällen übergehen."
            }
            Self::WhiteboardUnklar => {
                "Whiteboard-Skizzen klar beschriften und Kernbezüge gezielt hervorheben."
            }
            Self::FachlichZweifelhaft => {
                "Bei zweifelhaften Aussagen Herleitung, Annahmen und Quellen offenlegen."
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TempoPassung.ts"))]
pub enum TempoPassung {
    ZuLeicht,
    GenauRichtig,
    ZuSchwer,
}

impl TempoPassung {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ZuLeicht => "zu_leicht",
            Self::GenauRichtig => "genau_richtig",
            Self::ZuSchwer => "zu_schwer",
        }
    }

    pub fn parse(wert: &str) -> Option<Self> {
        match wert {
            "zu_leicht" => Some(Self::ZuLeicht),
            "genau_richtig" => Some(Self::GenauRichtig),
            "zu_schwer" => Some(Self::ZuSchwer),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::ZuLeicht => "zu leicht",
            Self::GenauRichtig => "genau richtig",
            Self::ZuSchwer => "zu schwer",
        }
    }

    pub fn steuersignal(self) -> &'static str {
        match self {
            Self::ZuLeicht => {
                "Nächstes Mal schneller einsteigen und weniger Grundlagenschritte zeigen."
            }
            Self::GenauRichtig => "Nächstes Mal Tempo und Schrittweite beibehalten.",
            Self::ZuSchwer => "Nächstes Mal kleineres Fading und mehr Zwischenschritte einplanen.",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussModus.ts"))]
pub enum AbschlussModus {
    Lektion,
    Uebung,
    Sitzung,
    Frei,
}

impl AbschlussModus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Lektion => "lektion",
            Self::Uebung => "uebung",
            Self::Sitzung => "sitzung",
            Self::Frei => "frei",
        }
    }

    pub fn parse(wert: &str) -> Option<Self> {
        match wert {
            "lektion" => Some(Self::Lektion),
            "uebung" => Some(Self::Uebung),
            "sitzung" => Some(Self::Sitzung),
            "frei" => Some(Self::Frei),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "DiagnoseEintrag.ts"))]
pub struct DiagnoseEintrag {
    pub id: Id,
    pub rev: u32,
    pub zeit: String,
    pub art: DiagnoseArt,
    pub label: String,
    pub freitext: Option<String>,
    pub nachricht_id: String,
    pub nachricht_auszug: String,
    pub phase: Option<String>,
    pub modus: Option<String>,
    pub brett_id: Option<String>,
    pub cortex: Option<String>,
    /// Populated only for `modus == "frei"` so guided/panel feedback never leaks into free chat.
    pub steuersignal: Option<String>,
    pub regel_kandidat: String,
    pub als_regel_uebernommen: bool,
    pub steuersignal_verbraucht: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussSignal.ts"))]
pub struct AbschlussSignal {
    pub id: Id,
    pub rev: u32,
    pub zeit: String,
    pub brett_id: Option<String>,
    pub titel: String,
    pub cortex: Option<String>,
    pub modus: AbschlussModus,
    pub transfer_frage: String,
    pub transfer_antwort: String,
    pub dauer_sek: u8,
    pub passung: Option<TempoPassung>,
    pub erklaer_zutrauen: Option<u8>,
    /// Populated only for `modus == AbschlussModus::Frei` with a chosen `passung`.
    pub steuersignal: Option<String>,
    pub steuersignal_verbraucht: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "SteuersignalQuelle.ts"))]
pub struct SteuersignalQuelle {
    pub id: Id,
    pub rev: u32,
    pub art: String,
    pub zeit: String,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DiagnoseEingabe {
    pub art: DiagnoseArt,
    pub freitext: Option<String>,
    pub nachricht_id: String,
    pub nachricht_text: String,
    pub phase: Option<String>,
    pub modus: Option<String>,
    pub brett_id: Option<String>,
    pub cortex: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AbschlussEingabe {
    pub brett_id: Option<String>,
    pub titel: String,
    pub cortex: Option<String>,
    pub modus: AbschlussModus,
    pub transfer_frage: String,
    pub transfer_antwort: String,
    pub dauer_sek: u32,
    pub passung: Option<TempoPassung>,
    pub erklaer_zutrauen: Option<u8>,
}

struct Replay {
    diagnosen: Vec<DiagnoseEintrag>,
    abschluesse: Vec<AbschlussSignal>,
    pos: HashMap<Id, usize>,
    rev_pos: HashMap<(Id, u32), usize>,
}

fn einzeilig(text: &str, max: usize) -> String {
    let sauber = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if sauber.chars().count() <= max {
        return sauber;
    }
    let prefix: String = sauber.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", prefix.trim_end())
}

fn optional_einzeilig(text: Option<&str>, max: usize) -> Option<String> {
    let s = einzeilig(text?, max);
    (!s.is_empty()).then_some(s)
}

fn format_diagnose_signal(art: DiagnoseArt, freitext: Option<&str>) -> String {
    let basis = format!("Lern-Feedback „{}“: {}", art.label(), art.steuersignal());
    match freitext {
        Some(note) => einzeilig(
            &format!("{basis} (Hinweis: {note})"),
            MAX_STEUERSIGNAL_ZEICHEN,
        ),
        None => einzeilig(&basis, MAX_STEUERSIGNAL_ZEICHEN),
    }
}

fn format_abschluss_signal(passung: TempoPassung) -> String {
    einzeilig(
        &format!("Passung „{}“: {}", passung.label(), passung.steuersignal()),
        MAX_STEUERSIGNAL_ZEICHEN,
    )
}

fn replay(vault: &Vault) -> Result<Replay> {
    let gelesen = log::read_shared(&vault.path(ORDNER))?;
    let mut diagnosen: Vec<DiagnoseEintrag> = Vec::new();
    let mut abschluesse: Vec<AbschlussSignal> = Vec::new();
    let mut diag_by_id: HashMap<Id, usize> = HashMap::new();
    let mut diag_by_msg: HashMap<String, Id> = HashMap::new();
    let mut pos: HashMap<Id, usize> = HashMap::new();
    let mut rev_pos: HashMap<(Id, u32), usize> = HashMap::new();
    let mut verbraucht: Vec<(Id, u32)> = Vec::new();

    for (idx, e) in gelesen.events.iter().enumerate() {
        let s = |k: &str| e.get(k).and_then(Value::as_str);
        match s("art") {
            Some(ART_DIAGNOSE) => {
                let (Some(id), Some(diag_art), Some(nachricht_id), Some(t)) = (
                    s("id").and_then(|v| v.parse::<Id>().ok()),
                    s("diagnose_art").and_then(DiagnoseArt::parse),
                    s("nachricht_id").map(str::trim).filter(|v| !v.is_empty()),
                    s("t"),
                ) else {
                    continue;
                };
                let rev = e
                    .get("rev")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|&n| n >= 1)
                    .unwrap_or(1);
                let freitext = optional_einzeilig(s("freitext"), MAX_FREITEXT_ZEICHEN);
                let modus = optional_einzeilig(s("modus"), 40);
                let steuersignal = (modus.as_deref() == Some(MODUS_FREI))
                    .then(|| format_diagnose_signal(diag_art, freitext.as_deref()));

                // Keep one logical entry per message if two devices wrote different IDs.
                let target_idx = diag_by_id.get(&id).copied().or_else(|| {
                    diag_by_msg
                        .get(nachricht_id)
                        .and_then(|old_id| diag_by_id.get(old_id).copied())
                });
                let eintrag_id = target_idx.map_or(id, |i| diagnosen[i].id);
                let als_regel_uebernommen = target_idx.is_some_and(|i| {
                    diagnosen[i].art == diag_art && diagnosen[i].als_regel_uebernommen
                });

                let eintrag = DiagnoseEintrag {
                    id: eintrag_id,
                    rev,
                    zeit: t.to_string(),
                    art: diag_art,
                    label: diag_art.label().to_string(),
                    freitext,
                    nachricht_id: nachricht_id.to_string(),
                    nachricht_auszug: einzeilig(
                        s("nachricht_auszug").unwrap_or(""),
                        MAX_AUSZUG_ZEICHEN,
                    ),
                    phase: optional_einzeilig(s("phase"), 60),
                    modus,
                    brett_id: optional_einzeilig(s("brett_id"), 80),
                    cortex: optional_einzeilig(s("cortex"), 120),
                    steuersignal,
                    regel_kandidat: einzeilig(diag_art.regel_kandidat(), MAX_REGEL_ZEICHEN),
                    als_regel_uebernommen,
                    steuersignal_verbraucht: false,
                };
                if let Some(i) = target_idx {
                    diagnosen[i] = eintrag;
                } else {
                    diag_by_id.insert(eintrag_id, diagnosen.len());
                    diagnosen.push(eintrag);
                }
                diag_by_id.insert(id, diag_by_id[&eintrag_id]);
                diag_by_msg.insert(nachricht_id.to_string(), eintrag_id);
                pos.insert(eintrag_id, idx);
                rev_pos.insert((eintrag_id, rev), idx);
                rev_pos.insert((id, rev), idx);
            }
            Some(ART_ABSCHLUSS) => {
                let (Some(id), Some(modus), Some(t)) = (
                    s("id").and_then(|v| v.parse::<Id>().ok()),
                    s("modus").and_then(AbschlussModus::parse),
                    s("t"),
                ) else {
                    continue;
                };
                let rev = e
                    .get("rev")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|&n| n >= 1)
                    .unwrap_or(1);
                let passung = s("passung").and_then(TempoPassung::parse);
                let steuersignal = if modus == AbschlussModus::Frei {
                    passung.map(format_abschluss_signal)
                } else {
                    None
                };
                let erklaer_zutrauen = e
                    .get("erklaer_zutrauen")
                    .and_then(Value::as_u64)
                    .and_then(|n| u8::try_from(n).ok())
                    .map(|n| n.clamp(1, 5));
                let dauer_sek = e
                    .get("dauer_sek")
                    .and_then(Value::as_u64)
                    .map_or(0, |n| n.min(60) as u8);
                let signal = AbschlussSignal {
                    id,
                    rev,
                    zeit: t.to_string(),
                    brett_id: optional_einzeilig(s("brett_id"), 80),
                    titel: einzeilig(s("titel").unwrap_or(""), MAX_TITEL_ZEICHEN),
                    cortex: optional_einzeilig(s("cortex"), 120),
                    modus,
                    transfer_frage: einzeilig(s("transfer_frage").unwrap_or(""), MAX_FRAGE_ZEICHEN),
                    transfer_antwort: einzeilig(
                        s("transfer_antwort").unwrap_or(""),
                        MAX_ANTWORT_ZEICHEN,
                    ),
                    dauer_sek,
                    passung,
                    erklaer_zutrauen,
                    steuersignal,
                    steuersignal_verbraucht: false,
                };
                pos.insert(id, idx);
                rev_pos.insert((id, rev), idx);
                abschluesse.push(signal);
            }
            Some(ART_VERBRAUCHT) => {
                if let Some(id) = s("id").and_then(|v| v.parse::<Id>().ok()) {
                    let rev = e
                        .get("rev")
                        .and_then(Value::as_u64)
                        .and_then(|n| u32::try_from(n).ok())
                        .filter(|&n| n >= 1)
                        .unwrap_or(1);
                    verbraucht.push((id, rev));
                }
            }
            Some(ART_REGEL_UEBERNOMMEN) => {
                if let (Some(id), Some(diag_art)) = (
                    s("id").and_then(|v| v.parse::<Id>().ok()),
                    s("diagnose_art").and_then(DiagnoseArt::parse),
                ) {
                    if let Some(&i) = diag_by_id.get(&id) {
                        if diagnosen[i].art == diag_art {
                            diagnosen[i].als_regel_uebernommen = true;
                        }
                    }
                }
            }
            _ => {}
        }
    }

    // Second pass: resolve consumed cutoffs by (id, rev) so slight cross-device clock skew
    // never drops a consumption event, while updates written after the sent revision stay open.
    let cutoff = verbraucht
        .iter()
        .filter_map(|k| rev_pos.get(k).copied())
        .max();
    if let Some(c) = cutoff {
        for e in &mut diagnosen {
            if e.steuersignal.is_some() && pos.get(&e.id).is_some_and(|&p| p <= c) {
                e.steuersignal_verbraucht = true;
            }
        }
        for e in &mut abschluesse {
            if e.steuersignal.is_some() && pos.get(&e.id).is_some_and(|&p| p <= c) {
                e.steuersignal_verbraucht = true;
            }
        }
    }

    Ok(Replay {
        diagnosen,
        abschluesse,
        pos,
        rev_pos,
    })
}

fn append_diagnose_event(
    vault: &Vault,
    id: Id,
    rev: u32,
    eingabe: &DiagnoseEingabe,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let nachricht_id = eingabe.nachricht_id.trim();
    if nachricht_id.is_empty() {
        return Err(Error::Rejected(
            "Diagnose-Feedback braucht eine Nachrichten-ID.".into(),
        ));
    }
    let mut ev = log::Event::new();
    ev.insert("art".into(), ART_DIAGNOSE.into());
    ev.insert("id".into(), id.to_string().into());
    ev.insert("rev".into(), rev.into());
    ev.insert("diagnose_art".into(), eingabe.art.as_str().into());
    ev.insert("nachricht_id".into(), nachricht_id.into());
    ev.insert(
        "nachricht_auszug".into(),
        einzeilig(&eingabe.nachricht_text, MAX_AUSZUG_ZEICHEN).into(),
    );
    if let Some(f) = optional_einzeilig(eingabe.freitext.as_deref(), MAX_FREITEXT_ZEICHEN) {
        ev.insert("freitext".into(), f.into());
    }
    if let Some(p) = optional_einzeilig(eingabe.phase.as_deref(), 60) {
        ev.insert("phase".into(), p.into());
    }
    if let Some(m) = optional_einzeilig(eingabe.modus.as_deref(), 40) {
        ev.insert("modus".into(), m.into());
    }
    if let Some(b) = optional_einzeilig(eingabe.brett_id.as_deref(), 80) {
        ev.insert("brett_id".into(), b.into());
    }
    if let Some(c) = optional_einzeilig(eingabe.cortex.as_deref(), 120) {
        ev.insert("cortex".into(), c.into());
    }
    ev.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(ORDNER), &device, ev)?;
    Ok(())
}

pub fn diagnosen_laden(vault: &Vault) -> Result<Vec<DiagnoseEintrag>> {
    Ok(replay(vault)?.diagnosen)
}

pub fn abschluesse_laden(vault: &Vault) -> Result<Vec<AbschlussSignal>> {
    Ok(replay(vault)?.abschluesse)
}

/// Appends diagnostic feedback for a message. Clicking again on the same `nachricht_id`
/// updates that entry's existing `id` with `rev + 1` instead of creating a stale duplicate.
pub fn diagnose_speichern(
    vault: &Vault,
    eingabe: DiagnoseEingabe,
    jetzt: DateTime<FixedOffset>,
) -> Result<DiagnoseEintrag> {
    let nachricht_id = eingabe.nachricht_id.trim();
    if nachricht_id.is_empty() {
        return Err(Error::Rejected(
            "Diagnose-Feedback braucht eine Nachrichten-ID.".into(),
        ));
    }
    let state = replay(vault)?;
    let (id, rev) = match state
        .diagnosen
        .iter()
        .find(|e| e.nachricht_id == nachricht_id)
    {
        Some(alt) => (alt.id, alt.rev.saturating_add(1)),
        None => (Id::new(), 1),
    };
    append_diagnose_event(vault, id, rev, &eingabe, jetzt)?;
    replay(vault)?
        .diagnosen
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| Error::Rejected("Diagnose-Feedback konnte nicht gelesen werden.".into()))
}

pub fn diagnose_freitext_setzen(
    vault: &Vault,
    id: Id,
    freitext: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<DiagnoseEintrag> {
    let state = replay(vault)?;
    let alt = state
        .diagnosen
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| Error::Rejected(format!("Kein Diagnose-Eintrag mit der ID `{id}`.")))?;
    // Avoid bumping rev and reopening a consumed steering signal when the note did not change.
    if optional_einzeilig(Some(freitext), MAX_FREITEXT_ZEICHEN) == alt.freitext {
        return Ok(alt);
    }
    let eingabe = DiagnoseEingabe {
        art: alt.art,
        freitext: Some(freitext.to_string()),
        nachricht_id: alt.nachricht_id,
        nachricht_text: alt.nachricht_auszug,
        phase: alt.phase,
        modus: alt.modus,
        brett_id: alt.brett_id,
        cortex: alt.cortex,
    };
    append_diagnose_event(vault, alt.id, alt.rev.saturating_add(1), &eingabe, jetzt)?;
    replay(vault)?
        .diagnosen
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| Error::Rejected("Diagnose-Feedback konnte nicht gelesen werden.".into()))
}

/// Saves the entry's rule candidate into Cortex learning rules and records the adoption in the log.
pub fn regel_uebernehmen(
    vault: &Vault,
    id: Id,
    jetzt: DateTime<FixedOffset>,
) -> Result<DiagnoseEintrag> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let state = replay(vault)?;
    let eintrag = state
        .diagnosen
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| Error::Rejected(format!("Kein Diagnose-Eintrag mit der ID `{id}`.")))?;
    let cortex = eintrag
        .cortex
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .ok_or_else(|| Error::Rejected("Kein Cortex zugeordnet.".into()))?;
    if !eintrag.als_regel_uebernommen {
        let schon_da = lehrhinweise::regeln_laden(vault, cortex)?
            .iter()
            .any(|r| r.text.eq_ignore_ascii_case(&eintrag.regel_kandidat));
        if !schon_da {
            lehrhinweise::regel_speichern(
                vault,
                cortex,
                &eintrag.regel_kandidat,
                Some("diagnose-feedback"),
                jetzt,
            )?;
        }
        let mut ev = log::Event::new();
        ev.insert("art".into(), ART_REGEL_UEBERNOMMEN.into());
        ev.insert("id".into(), id.to_string().into());
        ev.insert("diagnose_art".into(), eintrag.art.as_str().into());
        ev.insert(
            "t".into(),
            jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
        );
        log::append(&vault.path(ORDNER), &device, ev)?;
    }
    replay(vault)?
        .diagnosen
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| Error::Rejected("Diagnose-Feedback konnte nicht gelesen werden.".into()))
}

pub fn abschluss_speichern(
    vault: &Vault,
    eingabe: AbschlussEingabe,
    jetzt: DateTime<FixedOffset>,
) -> Result<AbschlussSignal> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let id = Id::new();
    let mut ev = log::Event::new();
    ev.insert("art".into(), ART_ABSCHLUSS.into());
    ev.insert("id".into(), id.to_string().into());
    ev.insert("rev".into(), 1.into());
    ev.insert("modus".into(), eingabe.modus.as_str().into());
    ev.insert(
        "titel".into(),
        einzeilig(&eingabe.titel, MAX_TITEL_ZEICHEN).into(),
    );
    ev.insert(
        "transfer_frage".into(),
        einzeilig(&eingabe.transfer_frage, MAX_FRAGE_ZEICHEN).into(),
    );
    ev.insert(
        "transfer_antwort".into(),
        einzeilig(&eingabe.transfer_antwort, MAX_ANTWORT_ZEICHEN).into(),
    );
    ev.insert("dauer_sek".into(), eingabe.dauer_sek.min(60).into());
    if let Some(b) = optional_einzeilig(eingabe.brett_id.as_deref(), 80) {
        ev.insert("brett_id".into(), b.into());
    }
    if let Some(c) = optional_einzeilig(eingabe.cortex.as_deref(), 120) {
        ev.insert("cortex".into(), c.into());
    }
    if let Some(p) = eingabe.passung {
        ev.insert("passung".into(), p.as_str().into());
    }
    if let Some(z) = eingabe.erklaer_zutrauen {
        ev.insert("erklaer_zutrauen".into(), z.clamp(1, 5).into());
    }
    ev.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(ORDNER), &device, ev)?;
    replay(vault)?
        .abschluesse
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| Error::Rejected("Abschluss-Check konnte nicht gelesen werden.".into()))
}

/// Returns the newest unconsumed steering signal (only `modus == "frei"` entries qualify).
pub fn aktives_steuersignal(vault: &Vault) -> Result<Option<SteuersignalQuelle>> {
    let state = replay(vault)?;
    let mut best: Option<(usize, SteuersignalQuelle)> = None;

    for e in &state.diagnosen {
        if e.steuersignal_verbraucht {
            continue;
        }
        let Some(text) = &e.steuersignal else {
            continue;
        };
        let p = state.pos.get(&e.id).copied().unwrap_or(0);
        if best.as_ref().is_none_or(|(bp, _)| p >= *bp) {
            best = Some((
                p,
                SteuersignalQuelle {
                    id: e.id,
                    rev: e.rev,
                    art: "diagnose".into(),
                    zeit: e.zeit.clone(),
                    text: text.clone(),
                },
            ));
        }
    }

    for e in &state.abschluesse {
        if e.steuersignal_verbraucht {
            continue;
        }
        let Some(text) = &e.steuersignal else {
            continue;
        };
        let p = state.pos.get(&e.id).copied().unwrap_or(0);
        if best.as_ref().is_none_or(|(bp, _)| p >= *bp) {
            best = Some((
                p,
                SteuersignalQuelle {
                    id: e.id,
                    rev: e.rev,
                    art: "abschluss".into(),
                    zeit: e.zeit.clone(),
                    text: text.clone(),
                },
            ));
        }
    }

    Ok(best.map(|(_, q)| q))
}

/// Marks all steering signals up to and including `(id, rev)` as consumed via an append-only event.
pub fn steuersignal_verbrauchen(
    vault: &Vault,
    id: Id,
    rev: u32,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let device = vault.device()?.ok_or(Error::NoDevice)?;
    let state = replay(vault)?;
    let hat_signal = state
        .diagnosen
        .iter()
        .any(|e| e.id == id && e.steuersignal.is_some())
        || state
            .abschluesse
            .iter()
            .any(|e| e.id == id && e.steuersignal.is_some());
    if !hat_signal || !state.rev_pos.contains_key(&(id, rev)) {
        return Err(Error::Rejected(format!(
            "Unbekanntes Steuersignal `{id}` (Revision {rev})."
        )));
    }
    let mut ev = log::Event::new();
    ev.insert("art".into(), ART_VERBRAUCHT.into());
    ev.insert("id".into(), id.to_string().into());
    ev.insert("rev".into(), rev.into());
    ev.insert(
        "t".into(),
        jetzt.to_rfc3339_opts(SecondsFormat::Secs, false).into(),
    );
    log::append(&vault.path(ORDNER), &device, ev)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    fn zeit(sek: i64) -> DateTime<FixedOffset> {
        let base = DateTime::parse_from_rfc3339("2026-12-20T18:00:00+01:00").unwrap();
        base + chrono::Duration::seconds(sek)
    }

    fn diag(
        art: DiagnoseArt,
        msg_id: &str,
        modus: Option<&str>,
        cortex: Option<&str>,
    ) -> DiagnoseEingabe {
        DiagnoseEingabe {
            art,
            freitext: None,
            nachricht_id: msg_id.into(),
            nachricht_text: "Erklärung.\nZweite Zeile.".into(),
            phase: Some("frei".into()),
            modus: modus.map(str::to_string),
            brett_id: Some("b-1".into()),
            cortex: cortex.map(str::to_string),
        }
    }

    #[test]
    fn reclicking_same_message_updates_existing_entry_and_replaces_signal() {
        let (_d, v) = vault();
        let erster = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::SchonBekannt,
                "msg-1",
                Some("frei"),
                Some("Optik"),
            ),
            zeit(0),
        )
        .unwrap();
        let zweiter = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::SchrittZuGross,
                "msg-1",
                Some("frei"),
                Some("Optik"),
            ),
            zeit(1),
        )
        .unwrap();

        let liste = diagnosen_laden(&v).unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(zweiter.id, erster.id);
        assert_eq!(zweiter.rev, 2);
        assert_eq!(zweiter.art, DiagnoseArt::SchrittZuGross);
        assert!(!zweiter.nachricht_auszug.contains('\n'));

        let aktiv = aktives_steuersignal(&v).unwrap().unwrap();
        assert_eq!(aktiv.id, erster.id);
        assert_eq!(aktiv.rev, 2);
        assert!(aktiv.text.contains("Schritt zu groß"));
        assert!(!aktiv.text.contains("Schon bekannt"));

        steuersignal_verbrauchen(&v, aktiv.id, aktiv.rev, zeit(2)).unwrap();
        assert!(aktives_steuersignal(&v).unwrap().is_none());
    }

    #[test]
    fn consuming_newest_signal_consumes_all_older_open_signals() {
        let (_d, v) = vault();
        let a = diagnose_speichern(
            &v,
            diag(DiagnoseArt::SchonBekannt, "msg-a", Some("frei"), None),
            zeit(0),
        )
        .unwrap();
        let b = diagnose_speichern(
            &v,
            diag(DiagnoseArt::SchrittZuGross, "msg-b", Some("frei"), None),
            zeit(1),
        )
        .unwrap();
        assert_ne!(a.id, b.id);

        let aktiv = aktives_steuersignal(&v).unwrap().unwrap();
        assert_eq!(aktiv.id, b.id);

        steuersignal_verbrauchen(&v, aktiv.id, aktiv.rev, zeit(2)).unwrap();
        assert!(aktives_steuersignal(&v).unwrap().is_none());
        let liste = diagnosen_laden(&v).unwrap();
        assert!(liste.iter().all(|e| e.steuersignal_verbraucht));
    }

    #[test]
    fn newer_signal_added_during_inflight_turn_stays_open() {
        let (_d, v) = vault();
        let a = diagnose_speichern(
            &v,
            diag(DiagnoseArt::SchonBekannt, "msg-a", Some("frei"), None),
            zeit(0),
        )
        .unwrap();
        // B arrives after A was fetched for the in-flight turn.
        let b = diagnose_speichern(
            &v,
            diag(DiagnoseArt::WhiteboardUnklar, "msg-b", Some("frei"), None),
            zeit(1),
        )
        .unwrap();
        steuersignal_verbrauchen(&v, a.id, a.rev, zeit(2)).unwrap();

        let aktiv = aktives_steuersignal(&v).unwrap().unwrap();
        assert_eq!(aktiv.id, b.id);
        assert!(aktiv.text.contains("Whiteboard unklar"));
    }

    #[test]
    fn non_free_modes_persist_without_emitting_steering_signals() {
        let (_d, v) = vault();
        let diag_lektion = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::SchrittZuGross,
                "panel-1",
                Some("lektion"),
                Some("Optik"),
            ),
            zeit(0),
        )
        .unwrap();
        assert!(diag_lektion.steuersignal.is_none());

        let diag_sitzung = diagnose_speichern(
            &v,
            diag(DiagnoseArt::SchonBekannt, "sitzung-1", Some("lehren"), None),
            zeit(1),
        )
        .unwrap();
        assert!(diag_sitzung.steuersignal.is_none());

        let abschluss_sitzung = abschluss_speichern(
            &v,
            AbschlussEingabe {
                brett_id: Some("s-1".into()),
                titel: "Schwingungen".into(),
                cortex: Some("Mechanik".into()),
                modus: AbschlussModus::Sitzung,
                transfer_frage: "Grenzfall?".into(),
                transfer_antwort: "Reibung bricht die Annahme.".into(),
                dauer_sek: 75,
                passung: Some(TempoPassung::ZuSchwer),
                erklaer_zutrauen: Some(9),
            },
            zeit(2),
        )
        .unwrap();
        assert!(abschluss_sitzung.steuersignal.is_none());
        assert_eq!(abschluss_sitzung.dauer_sek, 60);
        assert_eq!(abschluss_sitzung.erklaer_zutrauen, Some(5));
        assert!(aktives_steuersignal(&v).unwrap().is_none());

        // Free-mode completion fit check DOES emit a steering signal.
        let abschluss_frei = abschluss_speichern(
            &v,
            AbschlussEingabe {
                brett_id: None,
                titel: "Optik".into(),
                cortex: None,
                modus: AbschlussModus::Frei,
                transfer_frage: "Grenzfall?".into(),
                transfer_antwort: "Antwort".into(),
                dauer_sek: 20,
                passung: Some(TempoPassung::ZuLeicht),
                erklaer_zutrauen: Some(4),
            },
            zeit(3),
        )
        .unwrap();
        assert!(abschluss_frei
            .steuersignal
            .as_deref()
            .is_some_and(|s| s.contains("schneller einsteigen")));
        assert_eq!(
            aktives_steuersignal(&v).unwrap().unwrap().id,
            abschluss_frei.id
        );
    }

    #[test]
    fn freitext_update_reopens_free_signal_and_keeps_rule_adoption_only_for_same_art() {
        let (_d, v) = vault();
        let e = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::WhiteboardUnklar,
                "m-1",
                Some("frei"),
                Some("Optik"),
            ),
            zeit(0),
        )
        .unwrap();
        let uebernommen = regel_uebernehmen(&v, e.id, zeit(1)).unwrap();
        assert!(uebernommen.als_regel_uebernommen);
        assert_eq!(lehrhinweise::regeln_laden(&v, "Optik").unwrap().len(), 1);

        steuersignal_verbrauchen(&v, e.id, e.rev, zeit(2)).unwrap();
        assert!(aktives_steuersignal(&v).unwrap().is_none());

        let mit_note =
            diagnose_freitext_setzen(&v, e.id, "Pfeilbeschriftung fehlt", zeit(3)).unwrap();
        assert!(mit_note.als_regel_uebernommen);
        let aktiv = aktives_steuersignal(&v).unwrap().unwrap();
        assert!(aktiv.text.contains("Pfeilbeschriftung fehlt"));

        let gewechselt = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::FachlichZweifelhaft,
                "m-1",
                Some("frei"),
                Some("Optik"),
            ),
            zeit(4),
        )
        .unwrap();
        assert_eq!(gewechselt.id, e.id);
        assert!(!gewechselt.als_regel_uebernommen);
    }

    #[test]
    fn same_second_events_keep_append_order_and_never_truncate() {
        let (_d, v) = vault();
        let t = zeit(0);
        for i in 0..210 {
            diagnose_speichern(
                &v,
                diag(
                    DiagnoseArt::SchonBekannt,
                    &format!("m-{i}"),
                    Some("frei"),
                    None,
                ),
                t,
            )
            .unwrap();
        }
        let liste = diagnosen_laden(&v).unwrap();
        assert_eq!(liste.len(), 210);
        let aktiv = aktives_steuersignal(&v).unwrap().unwrap();
        assert_eq!(aktiv.id, liste[209].id);

        steuersignal_verbrauchen(&v, aktiv.id, aktiv.rev, t).unwrap();
        assert!(aktives_steuersignal(&v).unwrap().is_none());
    }

    #[test]
    fn regel_uebernehmen_rejects_entry_without_cortex() {
        let (_d, v) = vault();
        let e = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::SchrittZuGross,
                "m-no-cortex",
                Some("frei"),
                None,
            ),
            zeit(0),
        )
        .unwrap();
        let err = regel_uebernehmen(&v, e.id, zeit(1)).unwrap_err();
        assert!(err.to_string().contains("Kein Cortex"));
    }

    #[test]
    fn unchanged_or_empty_freitext_does_not_reopen_consumed_signal() {
        let (_d, v) = vault();
        let e = diagnose_speichern(
            &v,
            diag(DiagnoseArt::SchonBekannt, "m-noop", Some("frei"), None),
            zeit(0),
        )
        .unwrap();
        steuersignal_verbrauchen(&v, e.id, e.rev, zeit(1)).unwrap();

        let leer = diagnose_freitext_setzen(&v, e.id, "   ", zeit(2)).unwrap();
        assert_eq!(leer.rev, 1);
        assert!(leer.steuersignal_verbraucht);
        assert!(aktives_steuersignal(&v).unwrap().is_none());

        let mit_note = diagnose_freitext_setzen(&v, e.id, "Kurzer Hinweis", zeit(3)).unwrap();
        assert_eq!(mit_note.rev, 2);
        steuersignal_verbrauchen(&v, mit_note.id, mit_note.rev, zeit(4)).unwrap();

        let gleich = diagnose_freitext_setzen(&v, e.id, "  Kurzer Hinweis  ", zeit(5)).unwrap();
        assert_eq!(gleich.rev, 2);
        assert!(gleich.steuersignal_verbraucht);
        assert!(aktives_steuersignal(&v).unwrap().is_none());
    }

    #[test]
    fn regel_uebernehmen_marks_entry_adopted_when_same_rule_exists_in_cortex() {
        let (_d, v) = vault();
        let a = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::SchrittZuGross,
                "chat-a-0",
                Some("frei"),
                Some("Optik"),
            ),
            zeit(0),
        )
        .unwrap();
        let b = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::SchrittZuGross,
                "chat-b-0",
                Some("frei"),
                Some("Optik"),
            ),
            zeit(1),
        )
        .unwrap();
        assert_ne!(a.id, b.id);

        let a_done = regel_uebernehmen(&v, a.id, zeit(2)).unwrap();
        assert!(a_done.als_regel_uebernommen);
        let b_done = regel_uebernehmen(&v, b.id, zeit(3)).unwrap();
        assert!(b_done.als_regel_uebernommen);
        assert_eq!(lehrhinweise::regeln_laden(&v, "Optik").unwrap().len(), 1);
    }

    #[test]
    fn multi_device_merge_consolidates_same_message_and_handles_clock_skew() {
        let (_d, v) = vault();

        // Device 1 ("pc") writes diagnostic feedback at t = +10s.
        let id_pc = Id::new();
        let mut ev_pc = log::Event::new();
        ev_pc.insert("art".into(), ART_DIAGNOSE.into());
        ev_pc.insert("id".into(), id_pc.to_string().into());
        ev_pc.insert("rev".into(), 1.into());
        ev_pc.insert("diagnose_art".into(), "schon_bekannt".into());
        ev_pc.insert("nachricht_id".into(), "msg-shared".into());
        ev_pc.insert("nachricht_auszug".into(), "Erste Fassung".into());
        ev_pc.insert("modus".into(), "frei".into());
        ev_pc.insert(
            "t".into(),
            zeit(10).to_rfc3339_opts(SecondsFormat::Secs, false).into(),
        );
        log::append(&v.path(ORDNER), "pc", ev_pc).unwrap();

        // Device 2 ("laptop") writes a newer revision for the SAME message with a distinct ID.
        let id_laptop = Id::new();
        let mut ev_laptop = log::Event::new();
        ev_laptop.insert("art".into(), ART_DIAGNOSE.into());
        ev_laptop.insert("id".into(), id_laptop.to_string().into());
        ev_laptop.insert("rev".into(), 1.into());
        ev_laptop.insert("diagnose_art".into(), "schritt_zu_gross".into());
        ev_laptop.insert("nachricht_id".into(), "msg-shared".into());
        ev_laptop.insert("nachricht_auszug".into(), "Zweite Fassung".into());
        ev_laptop.insert("modus".into(), "frei".into());
        ev_laptop.insert(
            "t".into(),
            zeit(20).to_rfc3339_opts(SecondsFormat::Secs, false).into(),
        );
        log::append(&v.path(ORDNER), "laptop", ev_laptop).unwrap();

        // Replay must consolidate both device events into one logical entry using the first ID.
        let liste = diagnosen_laden(&v).unwrap();
        assert_eq!(liste.len(), 1);
        assert_eq!(liste[0].id, id_pc);
        assert_eq!(liste[0].art, DiagnoseArt::SchrittZuGross);

        // Device 2 consumes the signal with a skewed clock BEFORE t = +10s, referencing its own ID.
        let mut ev_verbraucht = log::Event::new();
        ev_verbraucht.insert("art".into(), ART_VERBRAUCHT.into());
        ev_verbraucht.insert("id".into(), id_laptop.to_string().into());
        ev_verbraucht.insert("rev".into(), 1.into());
        ev_verbraucht.insert(
            "t".into(),
            zeit(1).to_rfc3339_opts(SecondsFormat::Secs, false).into(),
        );
        log::append(&v.path(ORDNER), "laptop", ev_verbraucht).unwrap();

        // Second-pass cutoff by (id, rev) must still mark the signal consumed despite clock skew.
        assert!(aktives_steuersignal(&v).unwrap().is_none());
        let liste_danach = diagnosen_laden(&v).unwrap();
        assert!(liste_danach[0].steuersignal_verbraucht);

        // A later update (rev + 1) written after consumption stays open.
        let neu = diagnose_speichern(
            &v,
            diag(
                DiagnoseArt::WhiteboardUnklar,
                "msg-shared",
                Some("frei"),
                None,
            ),
            zeit(30),
        )
        .unwrap();
        assert_eq!(neu.id, id_pc);
        assert!(!neu.steuersignal_verbraucht);
        let aktiv = aktives_steuersignal(&v).unwrap().unwrap();
        assert_eq!(aktiv.id, id_pc);
        assert!(aktiv.text.contains("Whiteboard unklar"));
    }
}
