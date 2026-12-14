//! Direct edits to weekly points, point notes, and week status/notes (`docs/format/plan.md`, WP1).
//! Structural point changes go through `plan::schreiben` so `plaene/` and `heute::fristen` share
//! the same source of truth; notes and manual week status append only to `journal/`.

use std::collections::HashMap;

use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Deserializer};
use serde_json::Value;

use super::fortschritt::{self, WocheFortschritt, WochenStatus};
use super::{alle, id_feld, pruefe_unlesbar, FachWoche, Plan, Posten};
use crate::error::{Error, Result};
use crate::felder::farbe_ok;
use crate::log::{self, Event};
use crate::{heute, Id, Vault};

/// `{art:"posten_notiz", plan, posten, text}` in `journal/`.
pub const ART_POSTEN_NOTIZ: &str = "posten_notiz";
/// `{art:"woche_erledigt", plan, woche}` in `journal/`.
pub const ART_WOCHE_ERLEDIGT: &str = "woche_erledigt";
/// `{art:"woche_offen", plan, woche}` in `journal/`.
pub const ART_WOCHE_OFFEN: &str = "woche_offen";
/// `{art:"woche_notiz", plan, woche, text}` in `journal/`.
pub const ART_WOCHE_NOTIZ: &str = "woche_notiz";

pub const MAX_ZEICHEN_LAENGE: usize = 32;
pub const MAX_NOTIZ_ZEICHEN: usize = 2000;
pub const MAX_WOCHE_NOTIZ_ZEICHEN: usize = 500;

fn double_option<'de, T, D>(deserializer: D) -> std::result::Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

/// Patch for an existing plan point: omitted fields stay as they are, `Some(None)` clears them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct PunktAenderung {
    #[serde(default)]
    pub plan: Option<Id>,
    pub posten: Id,
    #[serde(default, alias = "text", deserialize_with = "double_option")]
    pub titel: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub tag: Option<Option<NaiveDate>>,
    #[serde(default)]
    pub woche: Option<NaiveDate>,
    #[serde(default)]
    pub fach: Option<Id>,
    #[serde(default)]
    pub stelle: Option<usize>,
    #[serde(default, deserialize_with = "double_option")]
    pub farbe: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub zeichen: Option<Option<String>>,
}

/// Input to insert a new point into a week (`+` between points or onto a calendar date).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct PunktEinfuegen {
    #[serde(default)]
    pub plan: Option<Id>,
    #[serde(default)]
    pub woche: Option<NaiveDate>,
    #[serde(default)]
    pub tag: Option<NaiveDate>,
    #[serde(default)]
    pub fach: Option<Id>,
    #[serde(default)]
    pub stelle: Option<usize>,
    #[serde(default, alias = "text")]
    pub titel: Option<String>,
    #[serde(default)]
    pub thema: Option<Id>,
    #[serde(default)]
    pub lektion: Option<Id>,
    #[serde(default)]
    pub pruefung: Option<Id>,
    #[serde(default)]
    pub nr: Option<String>,
    #[serde(default)]
    pub datei: Option<Id>,
    #[serde(default)]
    pub seite: Option<u32>,
    #[serde(default)]
    pub farbe: Option<String>,
    #[serde(default)]
    pub zeichen: Option<String>,
}

fn norm_farbe(f: &str) -> Result<Option<String>> {
    let low = f.trim().to_lowercase();
    if low.is_empty() {
        return Ok(None);
    }
    if !farbe_ok(&low) {
        return Err(Error::Rejected(
            "`farbe` ist eine Farbe `#rrggbb`, z. B. `#3a6ea5`.".into(),
        ));
    }
    Ok(Some(low))
}

pub(crate) fn zeichen_fehler(z: &str) -> Option<String> {
    let t = z.trim();
    if t.is_empty() {
        Some("`zeichen` darf nicht leer sein.".into())
    } else if t.contains(['\n', '\r']) {
        Some("`zeichen` ist einzeilig.".into())
    } else if t.chars().count() > MAX_ZEICHEN_LAENGE {
        Some(format!(
            "`zeichen` hat höchstens {MAX_ZEICHEN_LAENGE} Zeichen."
        ))
    } else {
        None
    }
}

fn norm_zeichen(z: &str) -> Result<Option<String>> {
    let t = z.trim();
    if t.is_empty() {
        return Ok(None);
    }
    if let Some(msg) = zeichen_fehler(t) {
        return Err(Error::Rejected(msg));
    }
    Ok(Some(t.to_string()))
}

fn finde_plan_fuer_posten(vault: &Vault, plan: Option<Id>, posten: Id) -> Result<Plan> {
    let (plaene, kaputt) = alle(vault)?;
    if let Some(pid) = plan {
        pruefe_unlesbar(&kaputt, pid)?;
        let Some((_, p)) = plaene.into_iter().find(|(_, p)| p.id == pid) else {
            return Err(Error::Rejected("Diesen Plan gibt es nicht.".into()));
        };
        if !p.posten().any(|x| x.id == posten) {
            return Err(Error::Rejected(
                "Diesen Posten gibt es im Plan nicht.".into(),
            ));
        }
        return Ok(p);
    }
    plaene
        .into_iter()
        .rev()
        .map(|(_, p)| p)
        .find(|p| p.posten().any(|x| x.id == posten))
        .ok_or_else(|| Error::Rejected("Diesen Posten gibt es in keinem Plan.".into()))
}

fn finde_plan_und_woche(
    vault: &Vault,
    plan: Option<Id>,
    tag_oder_woche: NaiveDate,
) -> Result<(Plan, NaiveDate)> {
    let (plaene, kaputt) = alle(vault)?;
    if let Some(pid) = plan {
        pruefe_unlesbar(&kaputt, pid)?;
        let Some((_, p)) = plaene.into_iter().find(|(_, p)| p.id == pid) else {
            return Err(Error::Rejected("Diesen Plan gibt es nicht.".into()));
        };
        let Some(ab) = p.woche(tag_oder_woche).map(|w| w.ab) else {
            return Err(Error::Rejected("Diese Woche gibt es im Plan nicht.".into()));
        };
        return Ok((p, ab));
    }
    plaene
        .into_iter()
        .rev()
        .find_map(|(_, p)| p.woche(tag_oder_woche).map(|w| (p.clone(), w.ab)))
        .ok_or_else(|| Error::Rejected("Für dieses Datum gibt es keinen Plan.".into()))
}

fn stelle_einfuegen(
    faecher: &mut Vec<FachWoche>,
    ziel_fach: Id,
    stelle: Option<usize>,
    posten: Posten,
) {
    if let Some(ziel_fi) = faecher.iter().position(|f| f.fach == ziel_fach) {
        match stelle {
            Some(flat) => {
                let prefix: usize = faecher[..ziel_fi].iter().map(|f| f.posten.len()).sum();
                let idx = flat
                    .saturating_sub(prefix)
                    .min(faecher[ziel_fi].posten.len());
                faecher[ziel_fi].posten.insert(idx, posten);
            }
            None => faecher[ziel_fi].posten.push(posten),
        }
        return;
    }
    let fw = FachWoche {
        fach: ziel_fach,
        lerntage: 0.0,
        posten: vec![posten],
        weitere: Default::default(),
    };
    if stelle == Some(0) {
        faecher.insert(0, fw);
    } else {
        faecher.push(fw);
    }
}

/// Edits title, date, position/week, subject, color, or symbol of an existing plan point.
/// Writes once via `plan::schreiben` so weekly plan and calendar (`heute::fristen`) stay in sync.
pub fn punkt_aendern(vault: &Vault, a: &PunktAenderung) -> Result<Posten> {
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    let mut plan = finde_plan_fuer_posten(vault, a.plan, a.posten)?;
    let (wi, fi, pi) = plan
        .wochen
        .iter()
        .enumerate()
        .find_map(|(wi, w)| {
            w.faecher.iter().enumerate().find_map(|(fi, f)| {
                f.posten
                    .iter()
                    .position(|p| p.id == a.posten)
                    .map(|pi| (wi, fi, pi))
            })
        })
        .ok_or_else(|| Error::Rejected("Diesen Posten gibt es im Plan nicht.".into()))?;

    let quell_ab = plan.wochen[wi].ab;
    let quell_fach = plan.wochen[wi].faecher[fi].fach;
    let ziel_fach = a.fach.unwrap_or(quell_fach);

    let ziel_wi = match (a.woche, a.tag) {
        (Some(w_tag), Some(Some(d))) => {
            let zwi = plan
                .wochen
                .iter()
                .position(|w| (w.ab..w.ab + Duration::days(7)).contains(&w_tag))
                .ok_or_else(|| Error::Rejected("Diese Woche gibt es im Plan nicht.".into()))?;
            let zab = plan.wochen[zwi].ab;
            if !(zab..zab + Duration::days(7)).contains(&d) {
                return Err(Error::Rejected(format!(
                    "Datum {d} liegt nicht in der Woche ab {zab}."
                )));
            }
            zwi
        }
        (None, Some(Some(d))) => plan
            .wochen
            .iter()
            .position(|w| (w.ab..w.ab + Duration::days(7)).contains(&d))
            .ok_or_else(|| {
                Error::Rejected(format!("Datum {d} liegt in keiner Woche dieses Plans."))
            })?,
        (Some(w_tag), _) => plan
            .wochen
            .iter()
            .position(|w| (w.ab..w.ab + Duration::days(7)).contains(&w_tag))
            .ok_or_else(|| Error::Rejected("Diese Woche gibt es im Plan nicht.".into()))?,
        (None, Some(None)) | (None, None) => wi,
    };

    let mut p = plan.wochen[wi].faecher[fi].posten.remove(pi);

    if let Some(titel_patch) = &a.titel {
        p.text = titel_patch
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string);
    }
    match a.tag {
        Some(Some(d)) => p.tag = Some(d),
        Some(None) => p.tag = None,
        None if ziel_wi != wi => {
            // Shifting across weeks keeps the date inside the new week instead of violating pruefe_plan.
            if let Some(old_d) = p.tag {
                let offset = old_d.signed_duration_since(quell_ab).num_days().clamp(0, 6);
                p.tag = Some(plan.wochen[ziel_wi].ab + Duration::days(offset));
            }
        }
        None => {}
    }
    if let Some(farbe_patch) = &a.farbe {
        p.farbe = match farbe_patch {
            Some(f) => norm_farbe(f)?,
            None => None,
        };
    }
    if let Some(zeichen_patch) = &a.zeichen {
        p.zeichen = match zeichen_patch {
            Some(z) => norm_zeichen(z)?,
            None => None,
        };
    }

    let aktuell = p.clone();
    if let Some(flat) = a.stelle {
        stelle_einfuegen(&mut plan.wochen[ziel_wi].faecher, ziel_fach, Some(flat), p);
    } else if ziel_wi == wi && ziel_fach == quell_fach {
        plan.wochen[ziel_wi].faecher[fi].posten.insert(pi, p);
    } else {
        stelle_einfuegen(&mut plan.wochen[ziel_wi].faecher, ziel_fach, None, p);
    }

    super::schreiben_gesperrt(vault, &plan, None)?;
    Ok(aktuell)
}

/// Inserts a new point at position/date into the weekly plan (and thereby into the calendar).
pub fn punkt_einfuegen(vault: &Vault, ein: &PunktEinfuegen) -> Result<Posten> {
    let _sperre = crate::bruecke::sperre_nehmen(vault)?;
    let (mut plan, ab) = match (ein.woche, ein.tag) {
        (Some(w_tag), Some(d)) => {
            let (p, ab) = finde_plan_und_woche(vault, ein.plan, w_tag)?;
            if !(ab..ab + Duration::days(7)).contains(&d) {
                return Err(Error::Rejected(format!(
                    "Datum {d} liegt nicht in der Woche ab {ab}."
                )));
            }
            (p, ab)
        }
        (None, Some(d)) => finde_plan_und_woche(vault, ein.plan, d)?,
        (Some(w_tag), None) => finde_plan_und_woche(vault, ein.plan, w_tag)?,
        (None, None) => {
            return Err(Error::Rejected(
                "Bitte eine Woche oder ein Datum angeben.".into(),
            ));
        }
    };
    let wi = plan
        .wochen
        .iter()
        .position(|w| w.ab == ab)
        .ok_or_else(|| Error::Rejected("Diese Woche gibt es im Plan nicht.".into()))?;

    let w = &plan.wochen[wi];
    let ziel_fach = match ein.fach {
        Some(f) => f,
        None => {
            let nach_stelle = ein.stelle.and_then(|pos| {
                w.faecher
                    .iter()
                    .flat_map(|f| std::iter::repeat_n(f.fach, f.posten.len()))
                    .nth(pos)
                    .or_else(|| {
                        w.faecher
                            .iter()
                            .rev()
                            .find(|f| !f.posten.is_empty())
                            .map(|f| f.fach)
                    })
            });
            nach_stelle
                .or_else(|| w.faecher.first().map(|f| f.fach))
                .ok_or_else(|| Error::Rejected("Bitte ein Fach angeben.".into()))?
        }
    };

    let text = ein
        .titel
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string);
    let farbe = match &ein.farbe {
        Some(f) => norm_farbe(f)?,
        None => None,
    };
    let zeichen = match &ein.zeichen {
        Some(z) => norm_zeichen(z)?,
        None => None,
    };
    let posten = Posten {
        id: Id::new(),
        thema: ein.thema,
        lektion: ein.lektion,
        pruefung: ein.pruefung,
        nr: ein
            .nr
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .map(str::to_string),
        datei: ein.datei,
        seite: ein.seite,
        text,
        tag: ein.tag,
        farbe,
        zeichen,
        weitere: Default::default(),
    };

    let aktuell = posten.clone();
    stelle_einfuegen(&mut plan.wochen[wi].faecher, ziel_fach, ein.stelle, posten);
    super::schreiben_gesperrt(vault, &plan, None)?;
    Ok(aktuell)
}

/// Latest note per `(plan, posten)` from `journal/` events; cleared notes are absent.
pub fn posten_notizen_aus(events: &[Event]) -> HashMap<(Id, Id), String> {
    let mut out = HashMap::new();
    for e in events {
        if e.get("art").and_then(Value::as_str) != Some(ART_POSTEN_NOTIZ) {
            continue;
        }
        let Some(plan) = id_feld(e, "plan") else {
            continue;
        };
        let Some(posten) = id_feld(e, "posten") else {
            continue;
        };
        let Some(text) = e.get("text").and_then(Value::as_str) else {
            continue;
        };
        let text = text.trim();
        if text.chars().count() > MAX_NOTIZ_ZEICHEN {
            continue;
        }
        if text.is_empty() {
            out.remove(&(plan, posten));
        } else {
            out.insert((plan, posten), text.to_string());
        }
    }
    out
}

pub fn posten_notiz_lesen(vault: &Vault, plan: Option<Id>, posten: Id) -> Result<Option<String>> {
    let p = finde_plan_fuer_posten(vault, plan, posten)?;
    let events_log = log::read_shared(&vault.path("journal"))?;
    Ok(posten_notizen_aus(&events_log.events).remove(&(p.id, posten)))
}

/// Writes or clears (`None` or empty text) a point's own note in `journal/`.
pub fn posten_notiz_schreiben(
    vault: &Vault,
    plan: Option<Id>,
    posten: Id,
    text: Option<&str>,
) -> Result<Option<String>> {
    let p = finde_plan_fuer_posten(vault, plan, posten)?;
    let text = text.map(str::trim).unwrap_or_default();
    if text.chars().count() > MAX_NOTIZ_ZEICHEN {
        return Err(Error::Rejected(format!(
            "Notiz hat höchstens {MAX_NOTIZ_ZEICHEN} Zeichen."
        )));
    }
    let neu = (!text.is_empty()).then(|| text.to_string());
    let events_log = log::read_shared(&vault.path("journal"))?;
    if posten_notizen_aus(&events_log.events).get(&(p.id, posten)) == neu.as_ref() {
        return Ok(neu);
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_POSTEN_NOTIZ.into());
    e.insert("plan".into(), p.id.to_string().into());
    e.insert("posten".into(), posten.to_string().into());
    e.insert("text".into(), text.into());
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(neu)
}

fn datum_feld(e: &Event, k: &str) -> Option<NaiveDate> {
    e.get(k).and_then(Value::as_str)?.trim().parse().ok()
}

/// Manual week status overrides from `journal/` (`Some(true)` = done, `Some(false)` = open).
pub fn wochen_status_aus(events: &[Event]) -> HashMap<(Id, NaiveDate), bool> {
    let mut out = HashMap::new();
    for e in events {
        let wert = match e.get("art").and_then(Value::as_str) {
            Some(ART_WOCHE_ERLEDIGT) => true,
            Some(ART_WOCHE_OFFEN) => false,
            _ => continue,
        };
        let Some(plan) = id_feld(e, "plan") else {
            continue;
        };
        let Some(woche) = datum_feld(e, "woche") else {
            continue;
        };
        out.insert((plan, woche), wert);
    }
    out
}

/// Marks a calendar week done (`erledigt: true`) or sets it back to open (`erledigt: false`)
/// as of reference day `tag`, returning the updated week progress.
pub fn woche_status_setzen_am(
    vault: &Vault,
    tag: NaiveDate,
    plan: Option<Id>,
    woche: NaiveDate,
    erledigt: bool,
) -> Result<WocheFortschritt> {
    let (p, ab) = finde_plan_und_woche(vault, plan, woche)?;
    let events_log = log::read_shared(&vault.path("journal"))?;
    let manuell = wochen_status_aus(&events_log.events)
        .get(&(p.id, ab))
        .copied();
    let steht = fortschritt::fortschritt(vault, &p, tag)?;
    let aktuell = steht
        .wochen
        .into_iter()
        .find(|w| w.ab == ab)
        .ok_or_else(|| Error::Rejected("Diese Woche gibt es im Plan nicht.".into()))?;
    let aktuell_geschafft = aktuell.status == WochenStatus::Geschafft;

    let art = match (erledigt, manuell) {
        (true, Some(true)) => return Ok(aktuell),
        (true, _) => ART_WOCHE_ERLEDIGT,
        (false, Some(false)) => return Ok(aktuell),
        (false, None) if !aktuell_geschafft => return Ok(aktuell),
        (false, _) => ART_WOCHE_OFFEN,
    };
    let mut e = Event::new();
    e.insert("art".into(), art.into());
    e.insert("plan".into(), p.id.to_string().into());
    e.insert("woche".into(), ab.to_string().into());
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    fortschritt::fortschritt(vault, &p, tag)?
        .wochen
        .into_iter()
        .find(|w| w.ab == ab)
        .ok_or_else(|| Error::Rejected("Diese Woche gibt es im Plan nicht.".into()))
}

/// Marks a calendar week done (`erledigt: true`) or sets it back to open (`erledigt: false`)
/// as of today's learning day.
pub fn woche_status_setzen(
    vault: &Vault,
    plan: Option<Id>,
    woche: NaiveDate,
    erledigt: bool,
) -> Result<WocheFortschritt> {
    woche_status_setzen_am(
        vault,
        heute::lerntag(chrono::Local::now().fixed_offset()),
        plan,
        woche,
        erledigt,
    )
}

/// Latest short note per `(plan, woche)` from `journal/`.
pub fn wochen_notizen_aus(events: &[Event]) -> HashMap<(Id, NaiveDate), String> {
    let mut out = HashMap::new();
    for e in events {
        if e.get("art").and_then(Value::as_str) != Some(ART_WOCHE_NOTIZ) {
            continue;
        }
        let Some(plan) = id_feld(e, "plan") else {
            continue;
        };
        let Some(woche) = datum_feld(e, "woche") else {
            continue;
        };
        let Some(text) = e.get("text").and_then(Value::as_str) else {
            continue;
        };
        let t = text.trim();
        if t.contains(['\n', '\r']) || t.chars().count() > MAX_WOCHE_NOTIZ_ZEICHEN {
            continue;
        }
        if t.is_empty() {
            out.remove(&(plan, woche));
        } else {
            out.insert((plan, woche), t.to_string());
        }
    }
    out
}

pub fn woche_notiz_lesen(
    vault: &Vault,
    plan: Option<Id>,
    woche: NaiveDate,
) -> Result<Option<String>> {
    let (p, ab) = finde_plan_und_woche(vault, plan, woche)?;
    let events_log = log::read_shared(&vault.path("journal"))?;
    Ok(wochen_notizen_aus(&events_log.events).remove(&(p.id, ab)))
}

/// Writes or clears (`None` or empty text) the short summary/note of a calendar week.
pub fn woche_notiz_schreiben(
    vault: &Vault,
    plan: Option<Id>,
    woche: NaiveDate,
    text: Option<&str>,
) -> Result<Option<String>> {
    let (p, ab) = finde_plan_und_woche(vault, plan, woche)?;
    let t = text.map(str::trim).unwrap_or_default();
    if t.contains(['\n', '\r']) {
        return Err(Error::Rejected("Wochen-Notiz ist einzeilig.".into()));
    }
    if t.chars().count() > MAX_WOCHE_NOTIZ_ZEICHEN {
        return Err(Error::Rejected(format!(
            "Wochen-Notiz hat höchstens {MAX_WOCHE_NOTIZ_ZEICHEN} Zeichen."
        )));
    }
    let neu = (!t.is_empty()).then(|| t.to_string());
    let events_log = log::read_shared(&vault.path("journal"))?;
    if wochen_notizen_aus(&events_log.events).get(&(p.id, ab)) == neu.as_ref() {
        return Ok(neu);
    }
    let mut e = Event::new();
    e.insert("art".into(), ART_WOCHE_NOTIZ.into());
    e.insert("plan".into(), p.id.to_string().into());
    e.insert("woche".into(), ab.to_string().into());
    e.insert("text".into(), t.into());
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(neu)
}

/// Validation helper for `plan::pruefe` / `lern pruefe`.
pub(super) fn journal_fehler(e: &Event) -> Option<String> {
    let art = e.get("art").and_then(Value::as_str)?;
    let ohne_id = |k: &str| {
        id_feld(e, k)
            .is_none()
            .then(|| format!("`{k}` ist keine ID"))
    };
    let ohne_tag = |k: &str| {
        datum_feld(e, k)
            .is_none()
            .then(|| format!("`{k}` ist kein Datum JJJJ-MM-TT"))
    };
    match art {
        ART_POSTEN_NOTIZ => ohne_id("plan").or_else(|| ohne_id("posten")).or_else(|| {
            match e.get("text").and_then(Value::as_str) {
                None => Some("`text` fehlt".into()),
                Some(t) if t.trim().chars().count() > MAX_NOTIZ_ZEICHEN => {
                    Some(format!("`text` hat höchstens {MAX_NOTIZ_ZEICHEN} Zeichen"))
                }
                Some(_) => None,
            }
        }),
        ART_WOCHE_ERLEDIGT | ART_WOCHE_OFFEN => ohne_id("plan").or_else(|| ohne_tag("woche")),
        ART_WOCHE_NOTIZ => ohne_id("plan").or_else(|| ohne_tag("woche")).or_else(|| {
            match e.get("text").and_then(Value::as_str) {
                None => Some("`text` fehlt".into()),
                Some(t) if t.trim().contains(['\n', '\r']) => {
                    Some("`text` muss einzeilig sein".into())
                }
                Some(t) if t.trim().chars().count() > MAX_WOCHE_NOTIZ_ZEICHEN => Some(format!(
                    "`text` hat höchstens {MAX_WOCHE_NOTIZ_ZEICHEN} Zeichen"
                )),
                Some(_) => None,
            }
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::json;

    use super::*;
    use crate::frontmatter::{self, Document};
    use crate::heute::{fristen, FristArt};
    use crate::lektion::Schwere;
    use crate::plan::{lesen, pruefe, schreiben, Tagesart, Woche};

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn fach(v: &Vault, name: &str) -> Id {
        let id = Id::new();
        let dir = v.path("faecher").join(format!("{id}-{name}"));
        std::fs::create_dir_all(&dir).unwrap();
        frontmatter::write(&dir.join("fach.md"), &Document::new(id, "fach", name)).unwrap();
        id
    }

    fn posten(text: &str, d: Option<NaiveDate>) -> Posten {
        Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: Some(text.into()),
            tag: d,
            farbe: None,
            zeichen: None,
            weitere: Default::default(),
        }
    }

    fn aufbau() -> (tempfile::TempDir, Vault, Id, Id, Plan, Id, Id, Id) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let f1 = fach(&v, "Optik");
        let f2 = fach(&v, "Mechanik");
        let p1 = posten("Wellenoptik", Some(tag("2026-12-09")));
        let p2 = posten("Beugung", None);
        let p3 = posten("Lagrange", Some(tag("2026-12-10")));
        let (p1_id, p2_id, p3_id) = (p1.id, p2.id, p3.id);
        let w1 = Woche {
            ab: tag("2026-12-07"),
            titel: Some("Woche 1".into()),
            tage: BTreeMap::from([(tag("2026-12-09"), Tagesart::Ganz)]),
            faecher: vec![
                FachWoche {
                    fach: f1,
                    lerntage: 1.0,
                    posten: vec![p1, p2],
                    weitere: Default::default(),
                },
                FachWoche {
                    fach: f2,
                    lerntage: 1.0,
                    posten: vec![p3],
                    weitere: Default::default(),
                },
            ],
            weitere: Default::default(),
        };
        let w2 = Woche {
            ab: tag("2026-12-14"),
            titel: Some("Woche 2".into()),
            tage: BTreeMap::from([(tag("2026-12-16"), Tagesart::Ganz)]),
            faecher: Vec::new(),
            weitere: Default::default(),
        };
        let plan = Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen: vec![w1, w2],
            meilensteine: Vec::new(),
            streichen: Vec::new(),
            hintergrund: Default::default(),
            text: String::new(),
        };
        schreiben(&v, &plan, None).unwrap();
        (dir, v, f1, f2, plan, p1_id, p2_id, p3_id)
    }

    #[test]
    fn punkt_aendern_updates_title_date_color_symbol_and_syncs_calendar() {
        let (_dir, v, _f1, _f2, plan, p1_id, _p2_id, _p3_id) = aufbau();
        // Change via JSON patch deserialization (like Tauri invoke): omitted keys stay, null clears.
        let a: PunktAenderung = serde_json::from_value(json!({
            "plan": plan.id,
            "posten": p1_id,
            "titel": "Interferenz vertiefen",
            "tag": "2026-12-11",
            "farbe": " #3A6EA5 ",
            "zeichen": " stern "
        }))
        .unwrap();
        let neu = punkt_aendern(&v, &a).unwrap();
        assert_eq!(neu.text.as_deref(), Some("Interferenz vertiefen"));
        assert_eq!(neu.tag, Some(tag("2026-12-11")));
        assert_eq!(neu.farbe.as_deref(), Some("#3a6ea5"));
        assert_eq!(neu.zeichen.as_deref(), Some("stern"));

        // Calendar (heute::fristen) reflects exact title & new date from the same source.
        let kal = fristen(&v, tag("2026-12-07"), None).unwrap();
        assert!(kal.iter().any(|f| f.id == Some(p1_id)
            && f.art == FristArt::Posten
            && f.titel == "Interferenz vertiefen"
            && f.tag == tag("2026-12-11")));
        assert!(!kal.iter().any(|f| f.tag == tag("2026-12-09")));

        // Clearing fields via explicit JSON null works while leaving unrelated fields intact.
        let clear: PunktAenderung = serde_json::from_value(json!({
            "posten": p1_id,
            "tag": null,
            "farbe": null,
            "zeichen": null
        }))
        .unwrap();
        let geleert = punkt_aendern(&v, &clear).unwrap();
        assert_eq!(geleert.text.as_deref(), Some("Interferenz vertiefen"));
        assert_eq!(geleert.tag, None);
        assert_eq!(geleert.farbe, None);
        assert_eq!(geleert.zeichen, None);
        let kal2 = fristen(&v, tag("2026-12-07"), None).unwrap();
        assert!(!kal2.iter().any(|f| f.id == Some(p1_id)));

        // Validation rejects bad colors, multiline symbols, empty free titles, out-of-plan dates.
        for bad_farbe in ["rot", "#123", "#zzzzzz"] {
            assert!(punkt_aendern(
                &v,
                &PunktAenderung {
                    posten: p1_id,
                    farbe: Some(Some(bad_farbe.into())),
                    ..Default::default()
                }
            )
            .is_err());
        }
        assert!(punkt_aendern(
            &v,
            &PunktAenderung {
                posten: p1_id,
                zeichen: Some(Some("a\nb".into())),
                ..Default::default()
            }
        )
        .is_err());
        assert!(punkt_aendern(
            &v,
            &PunktAenderung {
                posten: p1_id,
                titel: Some(None),
                ..Default::default()
            }
        )
        .is_err());
        assert!(punkt_aendern(
            &v,
            &PunktAenderung {
                posten: p1_id,
                tag: Some(Some(tag("2027-02-01"))),
                ..Default::default()
            }
        )
        .is_err());
        assert!(pruefe(&v)
            .unwrap()
            .1
            .iter()
            .all(|(_, b)| b.schwere != Schwere::Fehler));
    }

    #[test]
    fn punkt_aendern_moves_within_week_and_across_week_boundary() {
        let (_dir, v, f1, _f2, plan, p1_id, p2_id, p3_id) = aufbau();
        // Move p2 before p1 on week 1 line (`stelle = 0`).
        punkt_aendern(
            &v,
            &PunktAenderung {
                plan: Some(plan.id),
                posten: p2_id,
                stelle: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        let p = lesen(&v, plan.id).unwrap().unwrap();
        let f1_ids: Vec<Id> = p.wochen[0].faecher[0].posten.iter().map(|x| x.id).collect();
        assert_eq!(f1_ids, vec![p2_id, p1_id]);

        // Move p1 across the week boundary into week 2 on 2026-12-17 (f1 not yet in week 2).
        punkt_aendern(
            &v,
            &PunktAenderung {
                plan: Some(plan.id),
                posten: p1_id,
                tag: Some(Some(tag("2026-12-17"))),
                ..Default::default()
            },
        )
        .unwrap();
        let p = lesen(&v, plan.id).unwrap().unwrap();
        assert_eq!(
            p.wochen[0].faecher[0]
                .posten
                .iter()
                .map(|x| x.id)
                .collect::<Vec<_>>(),
            vec![p2_id]
        );
        assert_eq!(p.wochen[1].faecher.len(), 1);
        assert_eq!(p.wochen[1].faecher[0].fach, f1);
        assert_eq!(p.wochen[1].faecher[0].posten[0].id, p1_id);
        assert_eq!(
            p.wochen[1].faecher[0].posten[0].tag,
            Some(tag("2026-12-17"))
        );

        // Calendar and plan stay identical across the boundary.
        let kal = fristen(&v, tag("2026-12-07"), None).unwrap();
        let p1_kal: Vec<_> = kal.iter().filter(|f| f.id == Some(p1_id)).collect();
        assert_eq!(p1_kal.len(), 1);
        assert_eq!(p1_kal[0].tag, tag("2026-12-17"));
        assert!(!kal
            .iter()
            .any(|f| f.id == Some(p1_id) && f.tag == tag("2026-12-09")));
        // Untouched point p3 keeps its date.
        assert!(kal
            .iter()
            .any(|f| f.id == Some(p3_id) && f.tag == tag("2026-12-10")));

        // Moving p3 by week (`woche`) shifts its date from Thu 2026-12-10 to Thu 2026-12-17 cleanly.
        let moved = punkt_aendern(
            &v,
            &PunktAenderung {
                posten: p3_id,
                woche: Some(tag("2026-12-14")),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(moved.tag, Some(tag("2026-12-17")));
        let kal2 = fristen(&v, tag("2026-12-07"), None).unwrap();
        assert!(kal2
            .iter()
            .any(|f| f.id == Some(p3_id) && f.tag == tag("2026-12-17")));
        assert!(!kal2.iter().any(|f| f.tag == tag("2026-12-10")));

        // Conflicting week + date in another week is refused.
        assert!(punkt_aendern(
            &v,
            &PunktAenderung {
                posten: p2_id,
                woche: Some(tag("2026-12-07")),
                tag: Some(Some(tag("2026-12-17"))),
                ..Default::default()
            }
        )
        .is_err());
    }

    #[test]
    fn punkt_einfuegen_places_at_position_and_syncs_calendar() {
        let (_dir, v, f1, _f2, plan, p1_id, p2_id, p3_id) = aufbau();
        // `+` between p1 (0) and p2 (1) without explicit subject: inherits Optics (f1).
        let neu = punkt_einfuegen(
            &v,
            &PunktEinfuegen {
                plan: Some(plan.id),
                woche: Some(tag("2026-12-07")),
                tag: Some(tag("2026-12-08")),
                stelle: Some(1),
                titel: Some("Formelblatt lesen".into()),
                farbe: Some("#2b8a3e".into()),
                zeichen: Some("buch".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(neu.text.as_deref(), Some("Formelblatt lesen"));
        assert_eq!(neu.tag, Some(tag("2026-12-08")));
        assert_eq!(neu.farbe.as_deref(), Some("#2b8a3e"));
        assert_eq!(neu.zeichen.as_deref(), Some("buch"));

        let p = lesen(&v, plan.id).unwrap().unwrap();
        let w1_flat: Vec<Id> = p.wochen[0]
            .faecher
            .iter()
            .flat_map(|f| f.posten.iter().map(|x| x.id))
            .collect();
        assert_eq!(w1_flat, vec![p1_id, neu.id, p2_id, p3_id]);

        // Calendar shows the inserted point on 2026-12-08.
        let kal = fristen(&v, tag("2026-12-07"), None).unwrap();
        assert!(kal.iter().any(|f| f.id == Some(neu.id)
            && f.art == FristArt::Posten
            && f.tag == tag("2026-12-08")
            && f.fach == Some(f1)));

        // Week 2 initially has no subjects -> omitting `fach` fails cleanly, passing `fach` works.
        assert!(punkt_einfuegen(
            &v,
            &PunktEinfuegen {
                tag: Some(tag("2026-12-15")),
                titel: Some("Ohne Fach".into()),
                ..Default::default()
            }
        )
        .is_err());
        let w2_neu = punkt_einfuegen(
            &v,
            &PunktEinfuegen {
                tag: Some(tag("2026-12-15")),
                fach: Some(f1),
                titel: Some("Wiederholen".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let kal2 = fristen(&v, tag("2026-12-07"), None).unwrap();
        assert!(kal2
            .iter()
            .any(|f| f.id == Some(w2_neu.id) && f.tag == tag("2026-12-15")));
    }

    #[test]
    fn posten_notiz_read_write_clear_leaves_plan_file_untouched() {
        let (_dir, v, _f1, _f2, plan, p1_id, _p2_id, _p3_id) = aufbau();
        assert_eq!(posten_notiz_lesen(&v, Some(plan.id), p1_id).unwrap(), None);

        let geschr = posten_notiz_schreiben(
            &v,
            None,
            p1_id,
            Some("  Herleitung nochmal prüfen\nKapitel 3.2  "),
        )
        .unwrap();
        assert_eq!(
            geschr.as_deref(),
            Some("Herleitung nochmal prüfen\nKapitel 3.2")
        );
        assert_eq!(
            posten_notiz_lesen(&v, None, p1_id).unwrap().as_deref(),
            Some("Herleitung nochmal prüfen\nKapitel 3.2")
        );

        let fort = fortschritt::fortschritt(&v, &plan, tag("2026-12-09")).unwrap();
        let p1_stand = fort.wochen[0].faecher[0]
            .posten
            .iter()
            .find(|p| p.id == p1_id)
            .unwrap();
        assert_eq!(
            p1_stand.notiz.as_deref(),
            Some("Herleitung nochmal prüfen\nKapitel 3.2")
        );

        // Clearing removes note again, and plan file remains unchanged.
        assert_eq!(
            posten_notiz_schreiben(&v, Some(plan.id), p1_id, None).unwrap(),
            None
        );
        assert_eq!(posten_notiz_lesen(&v, Some(plan.id), p1_id).unwrap(), None);
        assert_eq!(lesen(&v, plan.id).unwrap().unwrap(), plan);

        // Error on unknown posten or oversize note.
        assert!(posten_notiz_schreiben(&v, Some(plan.id), Id::new(), Some("hi")).is_err());
        assert!(posten_notiz_schreiben(
            &v,
            Some(plan.id),
            p1_id,
            Some(&"a".repeat(MAX_NOTIZ_ZEICHEN + 1))
        )
        .is_err());
        assert!(pruefe(&v)
            .unwrap()
            .1
            .iter()
            .all(|(_, b)| b.schwere != Schwere::Fehler));
    }

    #[test]
    fn woche_status_tick_untick_and_notiz() {
        let (_dir, v, _f1, _f2, plan, p1_id, p2_id, p3_id) = aufbau();
        let w1 = tag("2026-12-07");

        // Tick KW 1 manually -> Geschafft + abgehakt.
        woche_status_setzen(&v, Some(plan.id), w1, true).unwrap();
        let f = fortschritt::fortschritt(&v, &plan, w1).unwrap();
        assert!(f.wochen[0].abgehakt);
        assert_eq!(f.wochen[0].status, WochenStatus::Geschafft);

        // Set back to open -> Laeuft + !abgehakt.
        woche_status_setzen(&v, None, w1, false).unwrap();
        let f = fortschritt::fortschritt(&v, &plan, w1).unwrap();
        assert!(!f.wochen[0].abgehakt);
        assert_eq!(f.wochen[0].status, WochenStatus::Laeuft);

        // Even if all posten in KW 1 are done, setting KW back to open marks it open.
        for id in [p1_id, p2_id, p3_id] {
            crate::plan::posten_abhaken(&v, plan.id, id).unwrap();
        }
        woche_status_setzen(&v, Some(plan.id), w1, false).unwrap();
        let f = fortschritt::fortschritt(&v, &plan, w1).unwrap();
        assert!(!f.wochen[0].abgehakt);
        assert_eq!(f.wochen[0].status, WochenStatus::Laeuft);

        // Week summary / short note: write, read, clear.
        assert_eq!(woche_notiz_lesen(&v, Some(plan.id), w1).unwrap(), None);
        let satz =
            woche_notiz_schreiben(&v, Some(plan.id), w1, Some(" Fokus auf Optik. ")).unwrap();
        assert_eq!(satz.as_deref(), Some("Fokus auf Optik."));
        assert_eq!(
            woche_notiz_lesen(&v, None, w1).unwrap().as_deref(),
            Some("Fokus auf Optik.")
        );
        let f = fortschritt::fortschritt(&v, &plan, w1).unwrap();
        assert_eq!(f.wochen[0].notiz.as_deref(), Some("Fokus auf Optik."));

        // Multiline or >500 chars is rejected; empty clears it.
        assert!(woche_notiz_schreiben(&v, Some(plan.id), w1, Some("a\nb")).is_err());
        assert!(woche_notiz_schreiben(&v, Some(plan.id), w1, Some(""))
            .unwrap()
            .is_none());
        assert_eq!(woche_notiz_lesen(&v, Some(plan.id), w1).unwrap(), None);
        assert!(pruefe(&v)
            .unwrap()
            .1
            .iter()
            .all(|(_, b)| b.schwere != Schwere::Fehler));
    }

    #[test]
    fn woche_status_setzen_am_reopens_empty_past_week_and_midweek_paused_subject() {
        let (_dir, v, _f1, f2, mut plan, p1, p2, _p3) = aufbau();
        // Make KW 2 empty so it becomes automatically Geschafft once past its end.
        plan.wochen[1].faecher.clear();
        schreiben(&v, &plan, None).unwrap();

        let w1 = tag("2026-12-07");
        let w2 = tag("2026-12-14");
        let nach_w2 = tag("2026-12-22");

        // (a) Empty past week: auto-Geschafft on nach_w2, but reopening on nach_w2 writes woche_offen.
        let vor = fortschritt::fortschritt(&v, &plan, nach_w2).unwrap();
        assert_eq!(vor.wochen[1].status, WochenStatus::Geschafft);
        let nach = woche_status_setzen_am(&v, nach_w2, Some(plan.id), w2, false).unwrap();
        assert!(!nach.abgehakt);
        assert_eq!(nach.status, WochenStatus::Laeuft);

        // (b) f1 done, f2 paused after Monday w1 -> open on w1, auto-Geschafft on donnerstag;
        // reopening on donnerstag must write woche_offen.
        crate::plan::posten_abhaken(&v, plan.id, p1).unwrap();
        crate::plan::posten_abhaken(&v, plan.id, p2).unwrap();
        let mittwoch = tag("2026-12-09");
        let donnerstag = tag("2026-12-10");
        crate::pause::pausieren(&v, f2, mittwoch, None).unwrap();
        let am_montag = fortschritt::fortschritt(&v, &plan, w1).unwrap();
        assert_eq!(am_montag.wochen[0].status, WochenStatus::Laeuft);
        let am_donnerstag = fortschritt::fortschritt(&v, &plan, donnerstag).unwrap();
        assert_eq!(am_donnerstag.wochen[0].status, WochenStatus::Geschafft);
        let nach_w1 = woche_status_setzen_am(&v, donnerstag, Some(plan.id), w1, false).unwrap();
        assert!(!nach_w1.abgehakt);
        assert_eq!(nach_w1.status, WochenStatus::Laeuft);
    }
}
