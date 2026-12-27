//! Closing a prepared lesson (0.8.9, H7): the tutor suggests what to remember, which cards and,
//! for each formula of the sections (`wb_abschnitt`), „auswendig“, „Formelblatt“ or
//! „hergeleitet“. The core collects the formulas and sets the mark from the origin and the
//! subject (`formel::vorschlag`); the tutor only says why. Cards and marks come only from the
//! learner's decision. See `docs/format/whiteboard.md`, "Abschließen".

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::super::block::{FormelHerkunft, FormelMarke};
use super::super::{formel, plan, protokoll, Wahl, MAX_FORMEL, MAX_SATZ};
use super::{abgelehnt, MAX_KARTEN_JE_LEKTION};
use crate::error::Result;
use crate::log::Event;
use crate::objekte::{self, Typ};
use crate::{erklaer, karten, Id, Vault};

/// What to remember: as many points as `wb_abschluss` takes.
const MAX_MERKEN: usize = super::super::block::MAX_SCHRITTE;

/// A formula of the sections as the tutor gives it: where it comes from and why it is held so.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FormelAngabe {
    pub formel: String,
    pub herkunft: FormelHerkunft,
    pub warum: String,
}

/// A formula with the mark the core suggests.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussFormel.ts"))]
pub struct FormelVorschlag {
    pub formel: String,
    pub herkunft: FormelHerkunft,
    pub marke: FormelMarke,
    pub warum: String,
}

/// A card the tutor suggests, or the learner keeps (then `warum` may be empty).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussKarte.ts"))]
pub struct KarteVorschlag {
    /// `formel` or `mc`.
    pub art: String,
    pub thema: String,
    pub frage: String,
    pub loesung: String,
    #[serde(default)]
    pub warum: String,
}

/// The learner's mark for one formula.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussMarke.ts"))]
pub struct FormelWahl {
    pub formel: String,
    pub marke: FormelMarke,
}

/// What the learner decided, point by point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussEntscheidung.ts"))]
pub struct Entscheidung {
    pub merken: Vec<String>,
    pub karten: Vec<KarteVorschlag>,
    pub formeln: Vec<FormelWahl>,
}

/// The newest suggestion of a lesson, exercise or free whiteboard, for the app.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AbschlussVorschlag.ts"))]
pub struct Vorschlag {
    pub plan: String,
    pub merken: Vec<String>,
    pub karten: Vec<KarteVorschlag>,
    pub formeln: Vec<FormelVorschlag>,
    /// He decided (`wb_abschluss_entschieden`): the cards exist.
    pub entschieden: bool,
    /// Real Cortex/subject/topic/lesson titles linked by this closing.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub verknuepft: Vec<String>,
    /// Earliest scheduled review date (`YYYY-MM-DD`) of cards created by this closing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub naechste_wiederholung: Option<String>,
}

/// Resolves `(plan_id, prepared_lesson, is_free_board)` for a closing suggestion.
fn ziel_plan(vault: &Vault, brett: &str) -> Result<(String, bool, bool)> {
    match plan::lauf(vault, brett)? {
        Some(l) if l.ablauf == "lektion" => {
            if !l.fertig {
                return Err(abgelehnt(
                    "Merken, Karten und Formeln schlägst du erst am Ende der Lektion vor.",
                ));
            }
            let vorb = vorbereitet(vault, &l.plan)?;
            Ok((l.plan, vorb, false))
        }
        Some(l) if l.ablauf == "uebung" => {
            if !l.fertig {
                return Err(abgelehnt(
                    "Merken, Karten und Formeln schlägst du erst am Ende der Übung vor.",
                ));
            }
            Ok((l.plan, false, false))
        }
        // Free whiteboards (with or without `ablauf: "frei"`) start their own closing round.
        Some(_) | None => Ok((Id::new().to_string(), false, true)),
    }
}

/// Only script-sourced formulas without a formula sheet (`auswendig`) must stay on decision.
fn muss_bleiben(f: &FormelVorschlag) -> bool {
    matches!(f.herkunft, FormelHerkunft::Quelle(_)) && f.marke == FormelMarke::Auswendig
}

fn verknuepfte_titel(
    vault: &Vault,
    kopf: &super::super::BrettKopf,
    themen_ids: &[String],
) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    let mut merke = |s: &str| {
        let s = s.trim();
        if !s.is_empty() && !out.iter().any(|x| x == s) {
            out.push(s.to_string());
        }
    };
    let titel_von = |id: &str| -> Result<Option<String>> {
        let Ok(parsed) = id.trim().parse::<Id>() else {
            return Ok(None);
        };
        Ok(objekte::find(vault, parsed)?.and_then(|o| o.doc.get_str("titel").map(str::to_string)))
    };
    if let Some(c) = kopf.cortex.as_deref() {
        merke(c);
    }
    for id in [&kopf.fach, &kopf.thema, &kopf.lektion]
        .into_iter()
        .flatten()
    {
        if let Some(t) = titel_von(id)? {
            merke(&t);
        }
    }
    for thema_id in themen_ids {
        if let Some(t) = titel_von(thema_id)? {
            merke(&t);
        }
    }
    Ok(out)
}

fn naechste_wiederholung(vault: &Vault, entschieden: &Event) -> Option<String> {
    let ids: Vec<String> = entschieden
        .get("karten")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    if ids.is_empty() {
        return None;
    }
    let stand = karten::stand(vault).unwrap_or_default();
    let basis = entschieden
        .get("t")
        .and_then(Value::as_str)
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
        .map(|dt| dt.date_naive())
        .unwrap_or_else(|| chrono::Local::now().date_naive());
    ids.iter()
        .map(|id| match stand.get(id) {
            Some(s) => s.faellig_am(karten::ZIEL_STANDARD),
            None => basis,
        })
        .min()
        .map(|d| d.format("%Y-%m-%d").to_string())
}

/// The formulas of the sections of `plan`, in the order of the plan, each once.
pub fn formeln(vault: &Vault, plan: &str) -> Result<Vec<String>> {
    let mut alle: Vec<String> = Vec::new();
    for f in erklaer::abschnitte(vault, plan)?
        .into_iter()
        .flat_map(|a| a.formeln)
    {
        let f = f.trim().to_string();
        if !alle.contains(&f) {
            alle.push(f);
        }
    }
    Ok(alle)
}

/// A prepared lesson (with sections) makes cards only through the learner's decision.
pub fn vorbereitet(vault: &Vault, plan: &str) -> Result<bool> {
    Ok(!erklaer::abschnitte(vault, plan)?.is_empty())
}

fn satz(feld: &str, s: &str, leer: bool) -> std::result::Result<(), String> {
    let n = s.trim().chars().count();
    if (n == 0 && !leer) || n > MAX_SATZ || s.contains('\n') {
        return Err(format!(
            "`{feld}` ist eine Zeile von 1 bis {MAX_SATZ} Zeichen."
        ));
    }
    Ok(())
}

/// Every card checked like `karten::anlegen` does, none written: a refused card leaves no other
/// behind, else a second try would write the first ones twice.
fn pruefe_karten(
    vault: &Vault,
    k: &[KarteVorschlag],
    warum: bool,
    plan: &str,
) -> Result<Vec<(Id, std::path::PathBuf, crate::frontmatter::Document)>> {
    if k.len() > MAX_KARTEN_JE_LEKTION {
        return Err(abgelehnt(format!(
            "Höchstens {MAX_KARTEN_JE_LEKTION} Karten je Lektion."
        )));
    }
    let mut gebaut = Vec::new();
    for (i, k) in k.iter().enumerate() {
        if !matches!(k.art.as_str(), karten::ART_FORMEL | karten::ART_MC) {
            return Err(abgelehnt(format!(
                "`karten[{i}].art` ist `formel` oder `mc`."
            )));
        }
        satz(&format!("karten[{i}].warum"), &k.warum, !warum)
            .and_then(
                |_| match k.frage.trim().is_empty() || k.loesung.trim().is_empty() {
                    true => Err(format!("`karten[{i}]` braucht `frage` und `loesung`.")),
                    false => Ok(()),
                },
            )
            .map_err(abgelehnt)?;
        let neu = karten::NeueKarte {
            art: k.art.clone(),
            thema: k.thema.clone(),
            frage: k.frage.clone(),
            loesung: Some(k.loesung.clone()),
            ..karten::NeueKarte::default()
        };
        gebaut.push(karten::bauen(vault, &neu, Some(plan)).map_err(|f| match f {
            crate::error::Error::Rejected(t) => abgelehnt(format!("`karten[{i}]`: {t}")),
            f => f,
        })?);
    }
    Ok(gebaut)
}

fn fehlen(alle: &[String], da: &[&str]) -> Vec<String> {
    alle.iter()
        .filter(|f| !da.contains(&f.as_str()))
        .cloned()
        .collect()
}

/// The tutor's suggestion at the close of a lesson, exercise or free whiteboard
/// (`abschluss_vorschlagen`): in a prepared lesson every section formula once with its origin;
/// on exercises, unprepared lessons and free boards any valid formulas. Writes
/// `wb_abschluss_vorschlag`, no card and no mark.
pub fn vorschlagen(
    vault: &Vault,
    brett: &str,
    merken: Vec<String>,
    karten: Vec<KarteVorschlag>,
    angaben: Vec<FormelAngabe>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vorschlag> {
    let (plan, ist_vorbereitet, ist_frei) = ziel_plan(vault, brett)?;
    if !ist_frei && vorschlag(vault, brett)?.is_some_and(|v| v.entschieden) {
        return Err(abgelehnt("Diesen Abschluss hast du schon entschieden."));
    }
    let alle = if ist_vorbereitet {
        Some(formeln(vault, &plan)?)
    } else {
        None
    };
    let mut formeln: Vec<FormelVorschlag> = Vec::new();
    let kopf = super::super::finde(vault, brett)?.1;
    let sammlung = formel::formelsammlung(vault, &Wahl::Da(kopf.clone()))?;
    for (i, a) in angaben.into_iter().enumerate() {
        let f = a.formel.trim().to_string();
        if let Some(alle) = &alle {
            if !alle.contains(&f) || formeln.iter().any(|v| v.formel == f) {
                return Err(abgelehnt(format!(
                    "`formeln[{i}]` „{f}“ steht in keinem Abschnitt oder doppelt. Die Formeln der \
                     Lektion: {}",
                    alle.join(" · ")
                )));
            }
        } else if f.is_empty() || f.chars().count() > MAX_FORMEL || f.contains('\n') {
            return Err(abgelehnt(format!(
                "`formeln[{i}].formel` ist eine Zeile von 1 bis {MAX_FORMEL} Zeichen."
            )));
        } else if formeln.iter().any(|v| v.formel == f) {
            return Err(abgelehnt(format!("`formeln[{i}]` „{f}“ steht doppelt.")));
        }
        super::super::block::pruefe_herkunft(&format!("formeln[{i}].herkunft"), &a.herkunft)
            .and_then(|_| satz(&format!("formeln[{i}].warum"), &a.warum, false))
            .map_err(abgelehnt)?;
        formeln.push(FormelVorschlag {
            marke: formel::vorschlag(sammlung.as_deref(), &a.herkunft),
            formel: f,
            herkunft: a.herkunft,
            warum: a.warum,
        });
    }
    if let Some(alle) = &alle {
        let da: Vec<&str> = formeln.iter().map(|f| f.formel.as_str()).collect();
        let fehlt = fehlen(alle, &da);
        if !fehlt.is_empty() {
            return Err(abgelehnt(format!(
                "Zu jeder Formel der Abschnitte gehört `herkunft` und `warum`. Es fehlen: {}",
                fehlt.join(" · ")
            )));
        }
    }
    pruefe_karten(vault, &karten, true, &plan)?;
    let themen_ids: Vec<String> = karten.iter().map(|k| k.thema.clone()).collect();
    let verknuepft = verknuepfte_titel(vault, &kopf, &themen_ids)?;
    let e = json!({"art": "wb_abschluss_vorschlag", "brett": brett, "plan": plan,
                   "merken": merken, "karten": karten, "formeln": formeln});
    protokoll::schreibe(vault, ereignis(e), jetzt)?;
    Ok(Vorschlag {
        plan,
        merken,
        karten,
        formeln,
        entschieden: false,
        verknuepft,
        naechste_wiederholung: None,
    })
}

fn ereignis(v: Value) -> Event {
    match v {
        Value::Object(m) => m,
        _ => Event::new(),
    }
}

/// The newest suggestion on `brett` (current lesson/exercise plan, or latest free closing), or none.
pub fn vorschlag(vault: &Vault, brett: &str) -> Result<Option<Vorschlag>> {
    let lauf = plan::lauf(vault, brett)?;
    let log = protokoll::lesen(vault, Some(brett))?;
    let (e, plan_id) = match lauf {
        Some(l) if l.ablauf != "frei" => {
            let Some(e) = log.iter().rev().find(|e| {
                e["art"] == "wb_abschluss_vorschlag" && e.get("plan") == Some(&json!(l.plan))
            }) else {
                return Ok(None);
            };
            (e, l.plan)
        }
        frei => {
            let start = frei
                .and_then(|l| {
                    log.iter().rposition(|e| {
                        e["art"] == "wb_plan" && e.get("plan") == Some(&json!(l.plan))
                    })
                })
                .unwrap_or(0);
            let Some(e) = log[start..]
                .iter()
                .rev()
                .find(|e| e["art"] == "wb_abschluss_vorschlag")
            else {
                return Ok(None);
            };
            let Some(pid) = e.get("plan").and_then(Value::as_str).map(str::to_string) else {
                return Ok(None);
            };
            (e, pid)
        }
    };
    let entschieden_ev = log
        .iter()
        .rev()
        .find(|z| z["art"] == "wb_abschluss_entschieden" && z.get("plan") == Some(&json!(plan_id)));
    let lies = |k: &str| e.get(k).cloned().unwrap_or(Value::Null);
    let merken: Vec<String> = serde_json::from_value(lies("merken")).unwrap_or_default();
    let karten: Vec<KarteVorschlag> = serde_json::from_value(lies("karten")).unwrap_or_default();
    let formeln: Vec<FormelVorschlag> = serde_json::from_value(lies("formeln")).unwrap_or_default();
    let kopf = super::super::finde(vault, brett)?.1;
    // After a decision, only list topics of the cards actually created.
    let themen_ids: Vec<String> = match entschieden_ev {
        Some(ev) => {
            let ids: Vec<String> = ev
                .get("karten")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default();
            ids.iter()
                .filter_map(|id| {
                    let parsed = id.trim().parse::<Id>().ok()?;
                    objekte::find(vault, parsed)
                        .ok()?
                        .and_then(|o| o.doc.get_str("thema").map(str::to_string))
                })
                .collect()
        }
        None => karten.iter().map(|k| k.thema.clone()).collect(),
    };
    let verknuepft = verknuepfte_titel(vault, &kopf, &themen_ids)?;
    let naechste = entschieden_ev.and_then(|ev| naechste_wiederholung(vault, ev));
    // The log checked these on writing.
    Ok(Some(Vorschlag {
        plan: plan_id,
        merken,
        karten,
        formeln,
        entschieden: entschieden_ev.is_some(),
        verknuepft,
        naechste_wiederholung: naechste,
    }))
}

/// The learner decides each point (test point 10): only now the cards are written (with the plan,
/// active at once) and the marks set. Writes `wb_abschluss_entschieden` with the cards' IDs and
/// his marks; once per closing.
pub fn entscheiden(
    vault: &Vault,
    brett: &str,
    e: &Entscheidung,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<String>> {
    let _sperre = protokoll::sperre(vault)?;
    let Some(v) = vorschlag(vault, brett)? else {
        return Err(abgelehnt(
            "Zu diesem Whiteboard gibt es noch keinen Vorschlag.",
        ));
    };
    if v.entschieden {
        return Err(abgelehnt("Diesen Abschluss hast du schon entschieden."));
    }
    if e.merken.is_empty() && e.karten.is_empty() && e.formeln.is_empty() {
        return Err(abgelehnt(
            "Wähle mindestens einen Punkt zum Behalten oder Einstufen aus.",
        ));
    }
    let alle: Vec<String> = v.formeln.iter().map(|f| f.formel.clone()).collect();
    let da: Vec<&str> = e.formeln.iter().map(|f| f.formel.as_str()).collect();
    let unbekannt: Vec<&str> = da
        .iter()
        .copied()
        .filter(|f| !alle.iter().any(|a| a == f))
        .collect();
    if !unbekannt.is_empty() {
        return Err(abgelehnt(format!(
            "Diese Formel steht nicht im Vorschlag: {}",
            unbekannt.join(" · ")
        )));
    }
    let doppelt: Vec<&str> = da
        .iter()
        .enumerate()
        .filter(|(i, f)| da[..*i].contains(f))
        .map(|(_, f)| *f)
        .collect();
    if !doppelt.is_empty() {
        return Err(abgelehnt(format!(
            "Jede Formel des Vorschlags bekommt höchstens eine Marke. Diese stehen doppelt: {}",
            doppelt.join(" · ")
        )));
    }
    let pflicht_fehlt: Vec<&str> = v
        .formeln
        .iter()
        .filter(|f| muss_bleiben(f) && !da.contains(&f.formel.as_str()))
        .map(|f| f.formel.as_str())
        .collect();
    if !pflicht_fehlt.is_empty() {
        return Err(abgelehnt(format!(
            "Pflichtformeln aus dem Skriptum ohne Formelblatt dürfen nicht weggelassen werden: {}",
            pflicht_fehlt.join(" · ")
        )));
    }
    let kopf = super::super::finde(vault, brett)?.1;
    if formel::formelsammlung(vault, &Wahl::Da(kopf))?.as_deref() == Some("keine")
        && e.formeln
            .iter()
            .any(|f| f.marke == FormelMarke::Formelblatt)
    {
        return Err(abgelehnt(
            "„Formelblatt“ geht hier nicht: In diesem Fach ist kein Formelblatt erlaubt.",
        ));
    }
    if e.merken.len() > MAX_MERKEN {
        return Err(abgelehnt(format!(
            "Höchstens {MAX_MERKEN} Punkte zum Merken."
        )));
    }
    for (i, m) in e.merken.iter().enumerate() {
        satz(&format!("merken[{i}]"), m, false).map_err(abgelehnt)?;
    }
    let gebaut = pruefe_karten(vault, &e.karten, false, &v.plan)?;
    // Checked before any card is written, so a refused decision leaves no card behind.
    let (schon, _) = objekte::list(vault, Typ::Karte)?;
    let schon = schon
        .iter()
        .filter(|o| o.doc.get_str("plan") == Some(v.plan.as_str()))
        .count();
    if schon + e.karten.len() > MAX_KARTEN_JE_LEKTION {
        return Err(abgelehnt(format!(
            "Diese Lektion hat schon {schon} Karten; mehr als {MAX_KARTEN_JE_LEKTION} gibt es nicht."
        )));
    }
    let mut ids = Vec::new();
    let mut geschrieben: Vec<std::path::PathBuf> = Vec::new();
    for (id, pfad, doc) in gebaut {
        if let Err(err) = crate::frontmatter::write(&pfad, &doc) {
            for p in &geschrieben {
                let _ = crate::atomic::remove_file(p);
            }
            return Err(err);
        }
        geschrieben.push(pfad);
        ids.push(id.to_string());
    }
    let z = json!({"art": "wb_abschluss_entschieden", "brett": brett, "plan": v.plan,
                   "merken": e.merken, "karten": ids, "formeln": e.formeln});
    if let Err(err) = protokoll::schreibe_gesperrt(vault, ereignis(z), jetzt) {
        for p in &geschrieben {
            let _ = crate::atomic::remove_file(p);
        }
        return Err(err);
    }
    Ok(ids)
}

/// The form of `karten` and `formeln` the table of the log leaves to these two arts.
pub(crate) fn pruefe_form(art: &str, e: &Event) -> std::result::Result<(), String> {
    let feld = |k: &str| e.get(k).cloned().unwrap_or(Value::Null);
    let zu_lang = |f: &str| f.trim().chars().count() > MAX_FORMEL;
    match art {
        "wb_abschluss_vorschlag" => {
            let k: Vec<KarteVorschlag> =
                serde_json::from_value(feld("karten")).map_err(|f| format!("`karten`: {f}"))?;
            let f: Vec<FormelVorschlag> =
                serde_json::from_value(feld("formeln")).map_err(|f| format!("`formeln`: {f}"))?;
            if k.len() > MAX_KARTEN_JE_LEKTION || f.iter().any(|f| zu_lang(&f.formel)) {
                return Err(format!(
                    "Höchstens {MAX_KARTEN_JE_LEKTION} `karten`, jede Formel bis {MAX_FORMEL} Zeichen."
                ));
            }
        }
        "wb_abschluss_entschieden" => {
            let k: Vec<Id> =
                serde_json::from_value(feld("karten")).map_err(|f| format!("`karten`: {f}"))?;
            let f: Vec<FormelWahl> =
                serde_json::from_value(feld("formeln")).map_err(|f| format!("`formeln`: {f}"))?;
            if k.len() > MAX_KARTEN_JE_LEKTION || f.iter().any(|f| zu_lang(&f.formel)) {
                return Err(format!(
                    "Höchstens {MAX_KARTEN_JE_LEKTION} `karten`, jede Formel bis {MAX_FORMEL} Zeichen."
                ));
            }
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests;
