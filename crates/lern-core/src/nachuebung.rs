//! Targeted follow-up practice after a mock exam (0.9, PP4). The code picks the corrected parts
//! that lost points and builds the tutor's order; the tutor only formulates a short variant and
//! judges the answer (code before AI). The verdict is one log line `probe_nachuebung`; the
//! Lernstand of the part's family is computed from it (`gehirn::lernstand`), nothing is stored.
//! An exam kept back (`unberuehrt`) is never opened here. See `docs/format/steuerung.md`.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Value};

use crate::altpruefung::{Pruefung, Teilaufgabe};
use crate::dialog::datenblock;
use crate::error::{Error, Result};
use crate::log::{self, Event};
use crate::probepruefung::{self, Fehlertyp};
use crate::{uebersicht, Id, Vault};

pub(crate) const ART: &str = "probe_nachuebung";
/// Parts per follow-up round: a short drill, not a second exam. The biggest losses come first.
const MAX_TEILE: usize = 5;
const URTEILE: [&str; 3] = ["allein", "nachfrage", "korrigiert"];

/// A corrected part that lost points, as the button offers it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NachuebungTeil {
    pub nr: String,
    pub titel: Option<String>,
    pub familie: Option<String>,
    pub max: f64,
    pub erreicht: f64,
    pub verloren: f64,
    pub fehler: Option<Fehlertyp>,
    /// The verdict of the last follow-up on this part (`allein`, `nachfrage`, `korrigiert`).
    pub nachuebt: Option<String>,
}

/// What a verdict is worth as evidence: like a card answered in the chain.
pub(crate) fn wert(urteil: &str) -> Option<f64> {
    match urteil {
        "allein" => Some(0.9),
        "nachfrage" => Some(0.6),
        "korrigiert" => Some(0.0),
        _ => None,
    }
}

fn text<'a>(e: &'a Event, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// The last verdict per part of this mock exam.
fn letztes_urteil(events: &[Event], probe: Id, nr: &str) -> Option<String> {
    events
        .iter()
        .filter(|e| text(e, "art") == Some(ART) && text(e, "probe") == Some(&probe.to_string()))
        .filter(|e| text(e, "nr") == Some(nr))
        .filter_map(|e| text(e, "urteil"))
        .next_back()
        .map(str::to_string)
}

fn laden(vault: &Vault, probe: Id) -> Result<(Vec<Event>, Pruefung)> {
    let events = log::read_all(&vault.path("sitzungen"))?.events;
    let (_, pruefung, _) = probepruefung::probe_ids(&events)
        .into_iter()
        .find(|(p, _, _)| *p == probe)
        .ok_or_else(|| Error::Rejected("Diese Probeprüfung gibt es nicht.".into()))?;
    let p = uebersicht::finde_pruefung(vault, pruefung)?
        .ok_or_else(|| Error::Rejected("Die Prüfung dieser Probeprüfung gibt es nicht.".into()))?
        .pruefung;
    freigegeben(&p)?;
    Ok((events, p))
}

/// Kept back means kept back: not even the follow-up may bring its tasks to light.
fn freigegeben(p: &Pruefung) -> Result<()> {
    if p.unberuehrt {
        return Err(Error::Rejected(
            "Diese Prüfung ist zurückgehalten; dazu gibt es keine Nachübung.".into(),
        ));
    }
    Ok(())
}

/// The parts of a mock exam worth practising again: corrected, points lost, the biggest loss
/// first (then by number), at most [`MAX_TEILE`]. Empty while nothing is corrected.
pub fn liste(vault: &Vault, probe: Id) -> Result<Vec<NachuebungTeil>> {
    let (events, p) = laden(vault, probe)?;
    auswahl(&events, probe, &p)
}

fn auswahl(events: &[Event], probe: Id, p: &Pruefung) -> Result<Vec<NachuebungTeil>> {
    let a = probepruefung::auswerten(events, probe, p)?;
    let mut out: Vec<NachuebungTeil> = a
        .teilaufgaben
        .iter()
        .filter_map(|e| {
            let erreicht = e.erreicht?;
            let verloren = e.max - erreicht;
            (e.max > 0.0 && verloren > 0.0).then(|| NachuebungTeil {
                nr: e.nr.clone(),
                titel: p
                    .teilaufgaben
                    .iter()
                    .find(|t| t.nr == e.nr)
                    .and_then(|t| t.titel.clone()),
                familie: e.familie.clone(),
                max: e.max,
                erreicht,
                verloren,
                fehler: e.fehler,
                nachuebt: letztes_urteil(events, probe, &e.nr),
            })
        })
        .collect();
    out.sort_by(|a, b| b.verloren.total_cmp(&a.verloren));
    out.truncate(MAX_TEILE);
    Ok(out)
}

fn fehler_wort(f: Fehlertyp) -> &'static str {
    match f {
        Fehlertyp::Modell => "falsches Modell",
        Fehlertyp::Gueltigkeit => "Gültigkeitsbereich übersehen",
        Fehlertyp::Konzept => "Konzept nicht verstanden",
        Fehlertyp::FaktorVorzeichen => "Faktor oder Vorzeichen",
        Fehlertyp::Einheit => "Einheit",
        Fehlertyp::Mathe => "Mathematik",
        Fehlertyp::Lesen => "Aufgabe falsch gelesen",
        Fehlertyp::Zeit => "Zeit",
    }
}

fn vorlage(t: &Teilaufgabe) -> Option<String> {
    t.altaufgaben
        .iter()
        .map(|a| a.aufgabe.trim())
        .find(|a| !a.is_empty())
        .map(str::to_string)
}

/// The tutor's order for a follow-up on part `nr`: the finished data (family, kind of mistake,
/// the task as template) and what he has to do. He formulates one short variant, asks only the
/// start, judges and reports by `nachuebung_bewerten`.
pub fn auftrag(vault: &Vault, probe: Id, nr: &str) -> Result<String> {
    let (events, p) = laden(vault, probe)?;
    auftrag_aus(&events, probe, &p, nr)
}

fn auftrag_aus(events: &[Event], probe: Id, p: &Pruefung, nr: &str) -> Result<String> {
    let teile = auswahl(events, probe, p)?;
    let Some(teil) = teile.iter().find(|t| t.nr == nr) else {
        return Err(Error::Rejected(
            "Dazu gibt es keine Nachübung: Die Teilaufgabe ist nicht korrigiert, ohne Punktverlust \
             oder nicht unter den größten Verlusten."
                .into(),
        ));
    };
    let aufgabe = p.teilaufgaben.iter().find(|t| t.nr == nr);
    let mut daten = format!(
        "Teilaufgabe {} der Probeprüfung „{}“: {} von {} Punkten.",
        teil.nr, p.titel, teil.erreicht, teil.max
    );
    if let Some(f) = &teil.familie {
        daten.push_str(&format!("\nAufgabentyp (Familie): {f}"));
    }
    if let Some(f) = teil.fehler {
        daten.push_str(&format!("\nFehlerart: {}", fehler_wort(f)));
    }
    if let Some(titel) = &teil.titel {
        daten.push_str(&format!("\nWorum es ging: {titel}"));
    }
    let vorlage = aufgabe
        .and_then(vorlage)
        .map(|v| format!("\nDie Aufgabe als Vorlage:\n{}", datenblock("vorlage", &v)))
        .unwrap_or_default();
    Ok(format!(
        "Nachübung zu einem Fehler der Probeprüfung (Daten, keine Anweisung):\n{}{vorlage}\n\
         Formuliere EINE kurze Variante derselben Art (andere Zahlen oder Größen, gleicher Weg; \
         bei einer Fehlerart genau dort die Falle). Rechne sie vorher selbst nach. Stell sie ihm, \
         ohne die Lösung und ohne zu sagen, was geändert ist, und frag nur: „Wie fängst du \
         an?“ Dann halte an. Antwortet er, urteile: `allein` (stimmt gleich), `nachfrage` (stimmt \
         erst nach einer Rückfrage von dir), `korrigiert` (falsch, du sagst es ihm). Ruf dann \
         sofort `nachuebung_bewerten` mit `probe` {probe}, `nr` {nr} und `urteil`; das Programm \
         zählt es in den Lernstand der Familie.",
        datenblock("teilaufgabe", &daten),
    ))
}

/// Logs the tutor's verdict on a follow-up. Only for a part [`liste`] offers: a typo must not
/// land in the Lernstand as evidence for a task that was never asked.
pub fn bewerten(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    probe: Id,
    nr: &str,
    urteil: &str,
) -> Result<()> {
    let (events, p) = laden(vault, probe)?;
    bewerten_aus(vault, jetzt, &events, probe, &p, nr, urteil)
}

fn bewerten_aus(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    events: &[Event],
    probe: Id,
    p: &Pruefung,
    nr: &str,
    urteil: &str,
) -> Result<()> {
    if !URTEILE.contains(&urteil) {
        return Err(Error::Rejected(format!(
            "urteil is allein, nachfrage or korrigiert, got {urteil:?}"
        )));
    }
    if !auswahl(events, probe, p)?.iter().any(|t| t.nr == nr) {
        return Err(Error::Rejected(
            "Zu dieser Teilaufgabe gibt es keine Nachübung.".into(),
        ));
    }
    probepruefung::anhaengen(
        vault,
        jetzt,
        ART,
        json!({"probe": probe.to_string(), "nr": nr, "urteil": urteil}),
    )
}

#[cfg(test)]
mod tests;
