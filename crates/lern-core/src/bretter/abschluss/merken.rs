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

/// The newest suggestion of the lesson on a board, for the app.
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
}

/// The plan of the lesson on `brett`, once it is over: before, nothing is suggested (test point 10).
fn beendet(vault: &Vault, brett: &str) -> Result<String> {
    match plan::lauf(vault, brett)?.filter(|l| l.ablauf == "lektion") {
        Some(l) if l.fertig => Ok(l.plan),
        Some(_) => Err(abgelehnt(
            "Merken, Karten und Formeln schlägst du erst am Ende der Lektion vor.",
        )),
        None => Err(abgelehnt(
            "Einen Abschluss mit Vorschlag gibt es nur nach einer Lektion auf diesem Whiteboard.",
        )),
    }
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

/// The tutor's suggestion at the close of a prepared lesson (`abschluss_vorschlagen`): every
/// formula of the sections once, with its origin; the core sets the mark. Writes
/// `wb_abschluss_vorschlag`, no card and no mark.
pub fn vorschlagen(
    vault: &Vault,
    brett: &str,
    merken: Vec<String>,
    karten: Vec<KarteVorschlag>,
    angaben: Vec<FormelAngabe>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vorschlag> {
    let plan = beendet(vault, brett)?;
    if !vorbereitet(vault, &plan)? {
        return Err(abgelehnt(
            "Einen Abschluss mit Vorschlag gibt es nur nach einer vorbereiteten Lektion; hier legst \
             du Karten mit `karte_anlegen` an.",
        ));
    }
    if vorschlag(vault, brett)?.is_some_and(|v| v.entschieden) {
        return Err(abgelehnt("Diesen Abschluss hast du schon entschieden."));
    }
    let alle = formeln(vault, &plan)?;
    let mut formeln: Vec<FormelVorschlag> = Vec::new();
    let kopf = super::super::finde(vault, brett)?.1;
    let sammlung = formel::formelsammlung(vault, &Wahl::Da(kopf))?;
    for (i, a) in angaben.into_iter().enumerate() {
        let f = a.formel.trim().to_string();
        if !alle.contains(&f) || formeln.iter().any(|v| v.formel == f) {
            return Err(abgelehnt(format!(
                "`formeln[{i}]` „{f}“ steht in keinem Abschnitt oder doppelt. Die Formeln der \
                 Lektion: {}",
                alle.join(" · ")
            )));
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
    let da: Vec<&str> = formeln.iter().map(|f| f.formel.as_str()).collect();
    let fehlt = fehlen(&alle, &da);
    if !fehlt.is_empty() {
        return Err(abgelehnt(format!(
            "Zu jeder Formel der Abschnitte gehört `herkunft` und `warum`. Es fehlen: {}",
            fehlt.join(" · ")
        )));
    }
    pruefe_karten(vault, &karten, true, &plan)?;
    let e = json!({"art": "wb_abschluss_vorschlag", "brett": brett, "plan": plan,
                   "merken": merken, "karten": karten, "formeln": formeln});
    protokoll::schreibe(vault, ereignis(e), jetzt)?;
    Ok(Vorschlag {
        plan,
        merken,
        karten,
        formeln,
        entschieden: false,
    })
}

fn ereignis(v: Value) -> Event {
    match v {
        Value::Object(m) => m,
        _ => Event::new(),
    }
}

/// The newest suggestion of the lesson on `brett`, or none.
pub fn vorschlag(vault: &Vault, brett: &str) -> Result<Option<Vorschlag>> {
    let Some(l) = plan::lauf(vault, brett)? else {
        return Ok(None);
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    let von = |art: &str| {
        log.iter()
            .rev()
            .find(|e| e["art"] == art && e.get("plan") == Some(&json!(l.plan)))
    };
    let Some(e) = von("wb_abschluss_vorschlag") else {
        return Ok(None);
    };
    let lies = |k: &str| e.get(k).cloned().unwrap_or(Value::Null);
    // The log checked these on writing.
    Ok(Some(Vorschlag {
        plan: l.plan.clone(),
        merken: serde_json::from_value(lies("merken")).unwrap_or_default(),
        karten: serde_json::from_value(lies("karten")).unwrap_or_default(),
        formeln: serde_json::from_value(lies("formeln")).unwrap_or_default(),
        entschieden: von("wb_abschluss_entschieden").is_some(),
    }))
}

/// The learner decides each point (test point 10): only now the cards are written (with the plan,
/// active at once) and the marks set. Writes `wb_abschluss_entschieden` with the cards' IDs and
/// his marks; once per lesson.
pub fn entscheiden(
    vault: &Vault,
    brett: &str,
    e: &Entscheidung,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<String>> {
    let _sperre = protokoll::sperre(vault)?;
    let Some(v) = vorschlag(vault, brett)? else {
        return Err(abgelehnt(
            "Zu dieser Lektion gibt es noch keinen Vorschlag.",
        ));
    };
    if v.entschieden {
        return Err(abgelehnt("Diesen Abschluss hast du schon entschieden."));
    }
    let alle: Vec<String> = v.formeln.iter().map(|f| f.formel.clone()).collect();
    let da: Vec<&str> = e.formeln.iter().map(|f| f.formel.as_str()).collect();
    let fehlt = fehlen(&alle, &da);
    let doppelt: Vec<&str> = da
        .iter()
        .enumerate()
        .filter(|(i, f)| da[..*i].contains(f))
        .map(|(_, f)| *f)
        .collect();
    if !fehlt.is_empty() || da.len() != alle.len() {
        let was = match fehlt.is_empty() {
            true => format!("Diese stehen doppelt: {}", doppelt.join(" · ")),
            false => format!("Es fehlen: {}", fehlt.join(" · ")),
        };
        return Err(abgelehnt(format!(
            "Jede Formel des Vorschlags bekommt genau eine Marke. {was}"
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
