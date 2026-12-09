//! NO7, „Messen“: while a lesson (always) or an exercise (only with „Erst die Theorie“ or when
//! the topic has gaps) is prepared, two or three real check questions from the topic's cards and
//! tasks, never a self-assessment. The answers are checked here (code before AI) and appended,
//! one `vb_messung` line per question, next to the run in the whiteboard log. What is missing and
//! what sits is computed from those lines (`nachgeprueft`), so the preparation and later the
//! Cortex read it; nothing is stored besides the lines. See `docs/format/whiteboard.md`, „Messen“.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::super::protokoll::{self, ThemaTreffer, ORDNER};
use super::{zeile, Was};
use crate::abdeckung::AbdeckungVerweis;
use crate::bretter::plan::LektionWunsch;
use crate::bretter::uebung::UebungWunsch;
use crate::einstufung::{self, Einschaetzung, EinstufungsAntwort, EinstufungsFrage};
use crate::error::Error;
use crate::gehirn::Koennen;
use crate::{log, objekte, Id, Result, Vault};

const MESSUNG: &str = "vb_messung";

/// Two or three: enough to see what is missing, short enough not to hold up the preparation.
pub const MAX_FRAGEN: usize = 3;

/// The questions of one run: the topic, the questions, and whether the topic shows gaps.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Messung.ts"))]
pub struct Messung {
    pub thema: AbdeckungVerweis,
    pub fragen: Vec<EinstufungsFrage>,
    /// A node of the topic does not sit yet (from the logs).
    pub luecken: bool,
}

/// One answered question as checked here.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MessFrage.ts"))]
pub struct MessFrage {
    pub frage: String,
    pub richtig: bool,
    /// The solution, shown after the attempt.
    pub loesung: String,
}

/// What the answers say: per question right or wrong, the nodes that are missing (with premises
/// from other topics, they become side tiles) and those that sit (they get shorter).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "MessErgebnis.ts"))]
pub struct MessErgebnis {
    pub fragen: Vec<MessFrage>,
    pub fehlt: Vec<AbdeckungVerweis>,
    pub sitzt: Vec<AbdeckungVerweis>,
}

/// One `vb_messung` line as [`lesen`] gives it back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MessZeile {
    pub vorbereitung: String,
    pub thema: String,
    pub frage: String,
    pub text: String,
    pub antwort: String,
    pub richtig: bool,
    pub ergebnis: Einschaetzung,
    pub knoten: Vec<Id>,
    pub t: String,
}

/// The rule of NO7: a lesson always measures first; an exercise only when he chose the theory
/// first or the topic has gaps.
pub fn noetig(was: Was, theorie_zuerst: bool, luecken: bool) -> bool {
    match was {
        Was::Lektion => true,
        Was::Uebung => theorie_zuerst || luecken,
        Was::Frage => false,
    }
}

/// The topic a wish is about: of a lesson its „Was daraus?“, of an exercise the sheet's `thema`
/// or its title, among the topics of the Cortex. `None` without one clear topic.
fn thema_des_wunsches(vault: &Vault, was: Was, wunsch: &Value) -> Option<(String, bool)> {
    let (cortex, text, theorie) = match was {
        Was::Lektion => {
            let w: LektionWunsch = serde_json::from_value(wunsch.clone()).ok()?;
            (w.cortex?, w.was, false)
        }
        Was::Uebung => {
            let w: UebungWunsch = serde_json::from_value(wunsch.clone()).ok()?;
            let blatt = objekte::find(vault, w.blatt.parse().ok()?).ok()??;
            let text = blatt
                .doc
                .get_str("thema")
                .map(str::to_string)
                .unwrap_or_else(|| blatt.titel().to_string());
            (w.cortex?, text, w.theorie_zuerst)
        }
        Was::Frage => return None,
    };
    let themen = protokoll::themen_des_cortex(vault, &cortex).ok()?;
    match protokoll::thema_aufloesen(&themen, &text) {
        ThemaTreffer::Eindeutig(t) => Some((t.id, theorie)),
        _ => None,
    }
}

/// The questions for a run of `was` with `wunsch`, or `None` when nothing is measured: no clear
/// topic, no question the core can check, or an exercise without theory and without gaps.
pub fn fuer(
    vault: &Vault,
    was: Was,
    wunsch: &Value,
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<Messung>> {
    let Some((thema, theorie)) = thema_des_wunsches(vault, was, wunsch) else {
        return Ok(None);
    };
    let m = fragen(vault, &thema, jetzt)?;
    Ok((noetig(was, theorie, m.luecken) && !m.fragen.is_empty()).then_some(m))
}

/// The check questions for `thema`: only those checked here (a choice or a typed result), what
/// does not sit first, one per node before a second, at most [`MAX_FRAGEN`]. Reads only.
pub fn fragen(vault: &Vault, thema: &str, jetzt: DateTime<FixedOffset>) -> Result<Messung> {
    let (g, gelesen, e) = einstufung::laden(vault, thema, jetzt)?;
    let stand = g.lernstand_aus(&gelesen.eingaben(), jetzt);
    let sitzt = |k: &Id| stand.knoten(*k).map(|s| s.koennen) == Some(Koennen::Sitzt);
    let alle: BTreeSet<Id> = e
        .fragen
        .iter()
        .flat_map(|f| f.knoten.iter().copied())
        .chain(e.ohne_frage.iter().filter_map(|v| v.id.parse().ok()))
        .collect();
    let luecken = alle.iter().any(|k| !sitzt(k));
    let mut kandidaten: Vec<EinstufungsFrage> = e
        .fragen
        .into_iter()
        .filter(|f| f.eingabe || !f.optionen.is_empty())
        .collect();
    // Stable: within each group the placement test's order stays.
    kandidaten.sort_by_key(|f| f.knoten.iter().all(sitzt));
    let mut gefragt: BTreeSet<Id> = BTreeSet::new();
    let (mut neu, mut wieder): (Vec<_>, Vec<_>) = (Vec::new(), Vec::new());
    for f in kandidaten {
        if f.knoten.iter().any(|k| !gefragt.contains(k)) {
            gefragt.extend(f.knoten.iter().copied());
            neu.push(f);
        } else {
            wieder.push(f);
        }
    }
    neu.extend(wieder);
    neu.truncate(MAX_FRAGEN);
    Ok(Messung {
        thema: e.thema,
        fragen: neu,
        luecken,
    })
}

/// What he answered, in words for the log: the chosen options or the typed text.
fn antwort_text(f: &EinstufungsFrage, a: &EinstufungsAntwort) -> String {
    if let Some(e) = &a.eingabe {
        return e.clone();
    }
    let gewaehlt = a.gewaehlt.as_deref().unwrap_or_default();
    f.optionen
        .iter()
        .filter(|o| gewaehlt.contains(&o.index))
        .map(|o| o.text.as_str())
        .collect::<Vec<_>>()
        .join(" | ")
}

/// „Abgeben“: checks every answer, then appends one `vb_messung` line per question to run
/// `vorbereitung`. A refused answer (unknown, unreadable, a self-assessment) writes nothing.
pub fn abgeben(
    vault: &Vault,
    vorbereitung: &str,
    thema: &str,
    antworten: &[EinstufungsAntwort],
    jetzt: DateTime<FixedOffset>,
) -> Result<MessErgebnis> {
    if vorbereitung.parse::<Id>().is_err() {
        return Err(Error::Rejected(format!("`{vorbereitung}` ist keine ID")));
    }
    let e = einstufung::fragen(vault, thema, jetzt)?;
    let mut zeilen = Vec::new();
    let mut fragen = Vec::new();
    for a in antworten {
        let f = e.fragen.iter().find(|f| f.id == a.frage).ok_or_else(|| {
            Error::Rejected(format!(
                "Die Frage „{}“ gehört nicht zu diesem Thema.",
                a.frage
            ))
        })?;
        let (u, geprueft) = einstufung::urteil(f, a)?;
        if !geprueft {
            return Err(Error::Rejected(format!(
                "„{}“ ist keine Prüffrage: Messen fragt nur, was der Kern prüft.",
                a.frage
            )));
        }
        let richtig = u == Einschaetzung::Gekonnt;
        fragen.push(MessFrage {
            frage: f.id.clone(),
            richtig,
            loesung: f.antwort.clone(),
        });
        zeilen.push(json!({
            "art": MESSUNG, "vorbereitung": vorbereitung, "thema": e.thema.id,
            "frage": f.id, "text": f.frage, "antwort": antwort_text(f, a),
            "richtig": richtig, "ergebnis": u, "knoten": f.knoten,
        }));
    }
    if zeilen.is_empty() {
        return Err(Error::Rejected(
            "Keine Antwort, es gibt nichts zu messen.".into(),
        ));
    }
    let r = einstufung::pruefen(vault, thema, antworten, jetzt)?;
    // One append for all: a crash midway must not leave half a measurement.
    let geraet = vault.device()?.ok_or(Error::NoDevice)?;
    let t = jetzt.to_rfc3339_opts(SecondsFormat::Millis, false);
    let zeilen = zeilen
        .into_iter()
        .map(|z| {
            let mut z = zeile(z);
            z.insert("t".into(), t.clone().into());
            z
        })
        .collect();
    log::append_many(&vault.path(ORDNER), &geraet, zeilen)?;
    let verweis = |id: Id, titel: &str| AbdeckungVerweis {
        id: id.to_string(),
        titel: titel.to_string(),
    };
    let mut fehlt: Vec<AbdeckungVerweis> = r
        .knoten
        .iter()
        .filter(|k| k.ergebnis < Einschaetzung::Gekonnt)
        .map(|k| verweis(k.id, &k.titel))
        .collect();
    // Premises from other topics that do not sit: missing prior knowledge, a side tile (NO8).
    fehlt.extend(
        r.empfehlung
            .grundlagen
            .iter()
            .map(|g| verweis(g.id, &g.titel)),
    );
    let sitzt = r
        .knoten
        .iter()
        .filter(|k| k.ergebnis == Einschaetzung::Gekonnt)
        .map(|k| verweis(k.id, &k.titel))
        .collect();
    Ok(MessErgebnis {
        fragen,
        fehlt,
        sitzt,
    })
}

/// The `vb_messung` lines of every device, oldest first; with `thema` only those of the topic.
/// The read command for the Cortex.
pub fn lesen(vault: &Vault, thema: Option<&str>) -> Result<Vec<MessZeile>> {
    let alle = log::read_shared(&vault.path(ORDNER))?;
    Ok(alle
        .events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some(MESSUNG))
        .filter(|e| thema.is_none_or(|t| e.get("thema").and_then(Value::as_str) == Some(t)))
        .filter_map(|e| serde_json::from_value(Value::Object(e.clone())).ok())
        .collect())
}

/// The last measurement of `thema`: the nodes missing and those that sit, by the lines of its
/// latest run. A node sits when every question about it was right.
pub fn nachgeprueft(vault: &Vault, thema: &str) -> Result<Option<(Vec<Id>, Vec<Id>)>> {
    let zeilen = lesen(vault, Some(thema))?;
    let Some(letzte) = zeilen.last().map(|z| z.vorbereitung.clone()) else {
        return Ok(None);
    };
    let mut je: BTreeMap<Id, bool> = BTreeMap::new();
    for z in zeilen.iter().filter(|z| z.vorbereitung == letzte) {
        for k in &z.knoten {
            let r = je.entry(*k).or_insert(true);
            *r &= z.richtig;
        }
    }
    let (sitzt, fehlt): (Vec<_>, Vec<_>) = je.into_iter().partition(|(_, r)| *r);
    Ok(Some((
        fehlt.into_iter().map(|(k, _)| k).collect(),
        sitzt.into_iter().map(|(k, _)| k).collect(),
    )))
}

#[cfg(test)]
mod tests;
