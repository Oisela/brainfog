//! Deterministic change detector for the plan wizard (0.8.56, P2): compares the current vault
//! state against the last plan check (`plan_abgleich` in `journal/`, falling back to plan change
//! events) without AI calls. Snooze ("Später") is append-only in `journal/` and resettable.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Duration, NaiveDate};
use serde::Serialize;
use serde_json::{Map, Value};

use super::auslastung::{vergleichen, PostenAenderung};
use super::{alle, Plan, ART_PLAN_GEAENDERT, ART_VORSCHLAG_UEBERNOMMEN};
use crate::altpruefung::{self, Art};
use crate::dateien::{self, Datei};
use crate::error::Result;
use crate::log::{self, Event};
use crate::uebersicht::{self, FachZeile};
use crate::{heute, Vault};

/// `{art:"plan_abgleich", tag, termine:{fach_id:iso}, quellen:[id, ...]}` in `journal/`.
pub const ART_PLAN_ABGLEICH: &str = "plan_abgleich";
/// `{art:"plan_hinweis_snooze", bis:iso | null}` in `journal/`.
pub const ART_PLAN_HINWEIS_SNOOZE: &str = "plan_hinweis_snooze";

/// Days until an exam that trigger a calm heads-up (`tage_bis < 14`).
pub const PRUEFUNG_NAH_TAGE: i64 = 14;
/// Age of the last plan check in days before suggesting a review (`alter > 14`).
pub const PLAN_ALT_TAGE: i64 = 14;
/// Number of moved blocks since the last check that triggers a heads-up.
pub const VERSCHOBENE_SCHWELLE: usize = 2;

const QUELLEN_ARTEN: [&str; 4] = ["skript", "uebungsblatt", "altpruefung", "buch"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PlanAenderungsArt.ts"))]
pub enum PlanAenderungsArt {
    NeueQuellen,
    PruefungGeaendert,
    PruefungNah,
    PlanAlt,
    MehrereVerschoben,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PlanAenderungsGrund.ts"))]
pub struct PlanAenderungsGrund {
    pub art: PlanAenderungsArt,
    /// Wizard step index (0..=4) this reason points to.
    pub schritt: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fach: Option<String>,
    pub titel: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PlanAenderungen.ts"))]
pub struct PlanAenderungen {
    /// `true` when a plan exists, at least one change applies, and the hint is not snoozed.
    pub hinweis: bool,
    pub gruende: Vec<PlanAenderungsGrund>,
    /// Sorted unique wizard step indices (0..=4) affected by `gruende`.
    pub schritte: Vec<u8>,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub letzter_abgleich: Option<NaiveDate>,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub snooze_bis: Option<NaiveDate>,
    pub gesnoozt: bool,
}

struct Abgleich {
    index: usize,
    tag: NaiveDate,
    termine: BTreeMap<String, NaiveDate>,
    quellen: Option<BTreeSet<String>>,
}

struct Quelle {
    id: String,
    fach: Option<String>,
}

fn datum(v: Option<&Value>) -> Option<NaiveDate> {
    v.and_then(Value::as_str)
        .and_then(|s| s.parse::<NaiveDate>().ok())
}

fn event_tag(e: &Event) -> Option<NaiveDate> {
    e.get("t")
        .and_then(Value::as_str)
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(heute::lerntag)
}

fn fach_name(f: &FachZeile) -> &str {
    f.kurz.as_deref().unwrap_or(&f.titel)
}

fn match_fach<'a>(faecher: &'a [FachZeile], cortex: &str) -> Option<&'a FachZeile> {
    let ziel = cortex.trim().to_lowercase();
    if ziel.is_empty() {
        return None;
    }
    faecher.iter().find(|f| {
        f.titel.trim().to_lowercase() == ziel
            || f.kurz
                .as_deref()
                .is_some_and(|k| k.trim().to_lowercase() == ziel)
            || f.id.trim().to_lowercase() == ziel
    })
}

fn relevante_datei(d: &Datei) -> bool {
    match d.art.as_deref() {
        Some(art) => QUELLEN_ARTEN.contains(&art),
        None => d.pfad.to_lowercase().ends_with(".pdf"),
    }
}

fn sammel_quellen(vault: &Vault, faecher: &[FachZeile], nur_aktive: bool) -> Result<Vec<Quelle>> {
    let mut aus = Vec::new();
    let mut gesehen = BTreeSet::new();
    for f in faecher.iter().filter(|f| !nur_aktive || !f.pausiert) {
        let Some(dir) = uebersicht::fach_verzeichnis(vault, &f.id)? else {
            continue;
        };
        let Ok((pruefungen, _)) = altpruefung::lade_fach(&dir) else {
            continue;
        };
        for p in pruefungen {
            if p.art == Art::KiProbe {
                continue;
            }
            let id = p.id.to_string();
            if gesehen.insert(id.clone()) {
                aus.push(Quelle {
                    id,
                    fach: Some(f.id.clone()),
                });
            }
        }
    }
    if let Ok(vaults) = dateien::vaults(vault) {
        for dv in vaults {
            let Ok(liste) = dateien::bekannte_dateien(vault, dv.id) else {
                continue;
            };
            for d in liste {
                if !relevante_datei(&d) {
                    continue;
                }
                let fach = d.cortex.as_deref().and_then(|c| match_fach(faecher, c));
                if nur_aktive && fach.is_some_and(|f| f.pausiert) {
                    continue;
                }
                let id = d.kennung.to_string();
                if gesehen.insert(id.clone()) {
                    aus.push(Quelle {
                        id,
                        fach: fach.map(|f| f.id.clone()),
                    });
                }
            }
        }
    }
    Ok(aus)
}

fn lese_abgleich(events: &[Event]) -> Option<Abgleich> {
    let (index, e) = events
        .iter()
        .enumerate()
        .rev()
        .find(|(_, e)| e.get("art").and_then(Value::as_str) == Some(ART_PLAN_ABGLEICH))?;
    let tag = datum(e.get("tag")).or_else(|| event_tag(e))?;
    let termine = e
        .get("termine")
        .and_then(Value::as_object)
        .map(|m| {
            m.iter()
                .filter_map(|(k, v)| Some((k.clone(), datum(Some(v))?)))
                .collect()
        })
        .unwrap_or_default();
    let quellen = e.get("quellen").and_then(Value::as_array).map(|arr| {
        arr.iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect()
    });
    Some(Abgleich {
        index,
        tag,
        termine,
        quellen,
    })
}

fn lese_snooze(events: &[Event]) -> Option<NaiveDate> {
    let e = events
        .iter()
        .rev()
        .find(|e| e.get("art").and_then(Value::as_str) == Some(ART_PLAN_HINWEIS_SNOOZE))?;
    datum(e.get("bis"))
}

fn zaehle_verschobene(events: &[Event], ab_index: usize) -> usize {
    let mut summe = 0;
    for e in &events[ab_index..] {
        if e.get("art").and_then(Value::as_str) != Some(ART_PLAN_GEAENDERT) {
            continue;
        }
        let (Some(v), Some(n)) = (e.get("vorher"), e.get("nachher")) else {
            continue;
        };
        let (Ok(vorher), Ok(nachher)) = (
            serde_json::from_value::<Plan>(v.clone()),
            serde_json::from_value::<Plan>(n.clone()),
        ) else {
            continue;
        };
        summe += vergleichen(Some(&vorher), &nachher)
            .posten
            .into_iter()
            .filter(|a| matches!(a, PostenAenderung::Verschoben { .. }))
            .count();
    }
    summe
}

/// Records the current exam dates and source IDs as the baseline for future change detection.
pub fn abgleich_merken(vault: &Vault, tag: NaiveDate) -> Result<()> {
    let faecher = uebersicht::faecher(vault, tag)?.faecher;
    let termine: Map<String, Value> = faecher
        .iter()
        .filter_map(|f| {
            let t = f.termin?;
            Some((f.id.clone(), t.format("%Y-%m-%d").to_string().into()))
        })
        .collect();
    let quellen: Vec<Value> = sammel_quellen(vault, &faecher, false)?
        .into_iter()
        .map(|q| q.id.into())
        .collect();
    let mut e = Event::new();
    e.insert("art".into(), ART_PLAN_ABGLEICH.into());
    e.insert("tag".into(), tag.format("%Y-%m-%d").to_string().into());
    e.insert("termine".into(), Value::Object(termine));
    e.insert("quellen".into(), Value::Array(quellen));
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// Snoozes the proactive plan update hint until `bis` (exclusive); `None` resets the snooze.
pub fn snooze_setzen(vault: &Vault, bis: Option<NaiveDate>) -> Result<()> {
    let mut e = Event::new();
    e.insert("art".into(), ART_PLAN_HINWEIS_SNOOZE.into());
    e.insert(
        "bis".into(),
        bis.map_or(Value::Null, |d| d.format("%Y-%m-%d").to_string().into()),
    );
    log::append(&vault.path("journal"), &heute::ensure_device(vault)?, e)?;
    Ok(())
}

/// Checks deterministically whether the learner's plan looks out of date on `tag`.
pub fn aenderungen(vault: &Vault, tag: NaiveDate) -> Result<PlanAenderungen> {
    let events_log = log::read_shared(&vault.path("journal"))?;
    let events = &events_log.events;
    let snooze_bis = lese_snooze(events);
    let gesnoozt = snooze_bis.is_some_and(|b| b > tag);
    let hat_plan = !alle(vault)?.0.is_empty();
    let abgleich = lese_abgleich(events);
    let letzter_abgleich = abgleich.as_ref().map(|a| a.tag).or_else(|| {
        events
            .iter()
            .rev()
            .find(|e| {
                matches!(
                    e.get("art").and_then(Value::as_str),
                    Some(ART_PLAN_GEAENDERT | ART_VORSCHLAG_UEBERNOMMEN)
                )
            })
            .and_then(event_tag)
    });

    if !hat_plan {
        return Ok(PlanAenderungen {
            hinweis: false,
            gruende: Vec::new(),
            schritte: Vec::new(),
            letzter_abgleich,
            snooze_bis,
            gesnoozt,
        });
    }

    let faecher = uebersicht::faecher(vault, tag)?.faecher;
    let mut gruende = Vec::new();

    if let Some(ab) = &abgleich {
        if let Some(bekannt) = &ab.quellen {
            let mut je_fach: BTreeMap<Option<String>, usize> = BTreeMap::new();
            for q in sammel_quellen(vault, &faecher, true)? {
                if !bekannt.contains(&q.id) {
                    *je_fach.entry(q.fach).or_default() += 1;
                }
            }
            for (fach_id, anzahl) in je_fach {
                let titel = match fach_id
                    .as_deref()
                    .and_then(|id| faecher.iter().find(|f| f.id == id))
                {
                    Some(f) => format!(
                        "{anzahl} {} in {}",
                        if anzahl == 1 {
                            "neue Quelle"
                        } else {
                            "neue Quellen"
                        },
                        fach_name(f)
                    ),
                    None => format!(
                        "{anzahl} {}",
                        if anzahl == 1 {
                            "neue Quelle"
                        } else {
                            "neue Quellen"
                        }
                    ),
                };
                gruende.push(PlanAenderungsGrund {
                    art: PlanAenderungsArt::NeueQuellen,
                    schritt: 2,
                    fach: fach_id,
                    titel,
                });
            }
        }
    }

    for f in faecher.iter().filter(|f| !f.pausiert) {
        if let Some(ab) = &abgleich {
            let vorher = ab.termine.get(&f.id).copied();
            if vorher != f.termin {
                gruende.push(PlanAenderungsGrund {
                    art: PlanAenderungsArt::PruefungGeaendert,
                    schritt: 3,
                    fach: Some(f.id.clone()),
                    titel: format!("Prüfungstermin in {} geändert", fach_name(f)),
                });
            }
        }
        if let Some(tage) = f.tage_bis {
            if (0..PRUEFUNG_NAH_TAGE).contains(&tage) {
                let abgedeckt = f.termin.zip(abgleich.as_ref()).is_some_and(|(termin, ab)| {
                    ab.termine.get(&f.id).copied() == Some(termin)
                        && ab.tag >= termin - Duration::days(PRUEFUNG_NAH_TAGE - 1)
                });
                if !abgedeckt {
                    let wann = match tage {
                        0 => "heute".into(),
                        1 => "morgen".into(),
                        n => format!("in {n} Tagen"),
                    };
                    gruende.push(PlanAenderungsGrund {
                        art: PlanAenderungsArt::PruefungNah,
                        schritt: 3,
                        fach: Some(f.id.clone()),
                        titel: format!("Prüfung in {} {wann}", fach_name(f)),
                    });
                }
            }
        }
    }

    if let Some(seit) = letzter_abgleich {
        let alter = (tag - seit).num_days();
        if alter > PLAN_ALT_TAGE {
            gruende.push(PlanAenderungsGrund {
                art: PlanAenderungsArt::PlanAlt,
                schritt: 4,
                fach: None,
                titel: format!("Plan seit {alter} Tagen nicht abgeglichen"),
            });
        }
    }

    // Index-based (not timestamp): log entries only carry second resolution.
    let ab_index = abgleich.as_ref().map_or(0, |a| a.index + 1);
    let verschoben = zaehle_verschobene(events, ab_index);
    if verschoben >= VERSCHOBENE_SCHWELLE {
        gruende.push(PlanAenderungsGrund {
            art: PlanAenderungsArt::MehrereVerschoben,
            schritt: 4,
            fach: None,
            titel: format!("{verschoben} Blöcke seit dem letzten Abgleich verschoben"),
        });
    }

    let schritte: Vec<u8> = gruende
        .iter()
        .map(|g| g.schritt)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let hinweis = !gruende.is_empty() && !gesnoozt;
    Ok(PlanAenderungen {
        hinweis,
        gruende,
        schritte,
        letzter_abgleich,
        snooze_bis,
        gesnoozt,
    })
}

pub(super) fn journal_fehler(e: &Event) -> Option<String> {
    match e.get("art").and_then(Value::as_str)? {
        ART_PLAN_ABGLEICH => e
            .get("tag")
            .and_then(|_| datum(e.get("tag")))
            .is_none()
            .then(|| "`tag` fehlt oder ist kein Datum".into()),
        ART_PLAN_HINWEIS_SNOOZE => match e.get("bis") {
            None | Some(Value::Null) => None,
            Some(v) => datum(Some(v))
                .is_none()
                .then(|| "`bis` ist kein Datum".into()),
        },
        _ => None,
    }
}

#[cfg(test)]
#[path = "aenderungen_tests.rs"]
mod tests;
