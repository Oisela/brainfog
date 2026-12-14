//! What could come in the exam, topic by topic (`docs/format/ki-probe.md`).
//!
//! Computed from the past exams and exercises of a subject, never stored, and without a model:
//! how often a topic came up and with how many points, weighted by examiner and age through
//! `angaben`. With little material the numbers would pretend a precision they do not have, so the
//! result only says what happened and that it is uncertain. Without any exam material a subject
//! has no outlook at all, which is the normal case outside university.
//!
//! An exam kept back (`unberuehrt`) and a generated exam are no evidence: the first would give
//! away what it asks, the second would feed an AI's guess back into itself.

use std::collections::{BTreeMap, BTreeSet};

use chrono::NaiveDate;
use serde::Serialize;
use serde_yaml::Value;

use crate::altpruefung::{self, Art, Pruefung, Teilaufgabe};
use crate::angaben::Massstab;
use crate::error::{Error, Result};
use crate::objekte::{self, Typ};
use crate::uebersicht::{self, ThemaZeile};
use crate::{frontmatter, lernen, Id, Vault};

/// From this many sittings on the shares carry a statement; below that only the facts are shown.
pub const MIN_SITZUNGEN: usize = altpruefung::MIN_ANTRITTE;
/// Sum of the weights of the sittings needed on top: old exams of other examiners say little,
/// however many there are.
const MIN_GEWICHT: f64 = 1.5;
/// Share of the weighted sittings from which a topic counts as frequent, or as occasional.
const OFT: f64 = 0.6;
const MANCHMAL: f64 = 0.25;
/// Exercises together weigh at most this share of the exams: there are many of them, and what was
/// practised is not what gets asked.
const UEBUNG_DECKEL: f64 = 0.5;

/// Used when no real exam gives a duration.
const STANDARD_DAUER: u32 = 90;
/// One part per so many minutes of a generated exam, within the limits below.
const MINUTEN_JE_TEIL: u32 = 15;
const MIN_TEILE: usize = 3;
const MAX_TEILE: usize = 8;

/// How a topic stands. The first three need enough material; `Kam` is all that can be said
/// otherwise.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Einordnung.ts"))]
pub enum Einordnung {
    Oft,
    Manchmal,
    Selten,
    Kam,
    NurUebung,
    Nie,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "AusblickThema.ts"))]
pub struct AusblickThema {
    pub thema: String,
    pub titel: String,
    pub einordnung: Einordnung,
    /// Sittings the topic appeared in.
    pub pruefungen: u32,
    /// Points in those sittings; a part with several topics splits its points evenly.
    pub punkte: f64,
    /// Exercise sheets, collections of questions and exercise tasks.
    pub uebungen: u32,
    #[cfg_attr(feature = "ts", ts(type = "string | null"))]
    pub zuletzt: Option<NaiveDate>,
    /// Only for the mix of a generated exam. Left out of everything shown: as a number it would
    /// claim more than the material can say.
    #[serde(skip)]
    #[cfg_attr(feature = "ts", ts(skip))]
    pub gewicht: f64,
}

/// The outlook of one subject, topics in order of weight.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Ausblick.ts"))]
pub struct Ausblick {
    /// Too little material for shares; the app says so.
    pub unsicher: bool,
    /// One sentence on what this rests on.
    pub hinweis: String,
    pub pruefungen: u32,
    pub uebungen: u32,
    /// Parts that name no known topic and so could not be counted.
    pub ohne_thema: u32,
    pub themen: Vec<AusblickThema>,
}

/// Everything the calculation needs, so it can be tested without a vault.
pub struct Eingabe<'a> {
    pub pruefungen: &'a [Pruefung],
    pub massstab: &'a Massstab,
    pub themen: &'a [ThemaZeile],
    /// The topic of each exercise task (`rolle: uebung`) of the subject.
    pub uebungen: &'a [String],
    /// Lesson ID → topic ID.
    pub lektion_thema: &'a BTreeMap<String, String>,
    /// Node ID → its topic IDs.
    pub knoten_themen: &'a BTreeMap<String, Vec<String>>,
    /// The subject states an exam. Exercises alone only count then: a subject outside university
    /// has exercises too, and no exam they could predict.
    pub hat_termin: bool,
}

/// The real, visible exam material of a subject.
pub fn belege(pruefungen: &[Pruefung]) -> impl Iterator<Item = &Pruefung> {
    pruefungen
        .iter()
        .filter(|p| p.art.ist_echt() && !p.unberuehrt)
}

/// The topics of a part: named by ID or title, else through its lessons, else its main node.
/// Indices into `themen`; `abdeckung` maps parts the same way.
pub(crate) fn themen_des_teils(
    t: &Teilaufgabe,
    themen: &[ThemaZeile],
    lektion_thema: &BTreeMap<String, String>,
    knoten_themen: &BTreeMap<String, Vec<String>>,
) -> Vec<usize> {
    let platz = |id: &str| themen.iter().position(|x| x.id == id);
    let mut out: Vec<usize> = t
        .themen
        .iter()
        .filter_map(|n| {
            let n = n.trim();
            platz(n).or_else(|| themen.iter().position(|x| x.titel.eq_ignore_ascii_case(n)))
        })
        .collect();
    if out.is_empty() {
        out = t
            .lektionen
            .iter()
            .filter_map(|l| platz(lektion_thema.get(l)?))
            .collect();
    }
    if out.is_empty() {
        out = t
            .hauptknoten
            .iter()
            .filter_map(|k| knoten_themen.get(k.trim()))
            .flatten()
            .filter_map(|id| platz(id))
            .collect();
    }
    out.sort_unstable();
    out.dedup();
    out
}

#[derive(Default)]
struct Summe {
    /// Sittings with their weight.
    sitzungen: BTreeMap<Id, f64>,
    uebungen: BTreeSet<Id>,
    aufgaben: u32,
    punkte: f64,
    zuletzt: Option<NaiveDate>,
    gewicht: f64,
    /// From exercises, kept apart until the cap of [`UEBUNG_DECKEL`] is known.
    gewicht_uebung: f64,
}

fn hinweis(sitzungen: usize, annahmen: usize, unsicher: bool) -> String {
    let basis = match (sitzungen, unsicher) {
        (0, _) => {
            "Noch keine echte Prüfung, nur Übungen. Das zeigt, was geübt wurde, nicht was kommt."
                .to_string()
        }
        (1, _) => "Nur eine Prüfung: Das ist ein Hinweis, keine Vorhersage.".to_string(),
        (n, true) if n < MIN_SITZUNGEN => {
            format!("Nur {n} Prüfungen: Das ist ein Hinweis, keine Vorhersage.")
        }
        (_, true) => {
            "Die Prüfungen sind alt oder von anderen Profs: Das ist ein Hinweis, keine Vorhersage."
                .to_string()
        }
        (n, false) => {
            format!("Aus {n} Prüfungen, neuere und die des aktuellen Profs zählen mehr. Sicher ist das nie.")
        }
    };
    match annahmen {
        0 => basis,
        1 => format!("{basis} Bei einer fehlen Datum oder Prof, sie zählt vorsichtig."),
        n => format!("{basis} Bei {n} fehlen Datum oder Prof, sie zählen vorsichtig."),
    }
}

/// The outlook, or `None` when there is nothing to base one on.
pub fn rechnen(e: &Eingabe) -> Option<Ausblick> {
    let quellen: Vec<&Pruefung> = belege(e.pruefungen).collect();
    if quellen.is_empty() && !(e.hat_termin && !e.uebungen.is_empty()) {
        return None;
    }
    let mut summen: Vec<Summe> = e.themen.iter().map(|_| Summe::default()).collect();
    let (mut sitzungen, mut blaetter, mut annahmen, mut ohne_thema) = (0, 0, 0, 0);
    let (mut gesamt, mut belastbar) = (0.0, 0.0);

    for p in quellen {
        let (g, annahme) = e.massstab.gewicht_mit_annahme(p);
        let antritt = p.art.ist_antritt();
        if antritt {
            sitzungen += 1;
            gesamt += g;
            if annahme {
                annahmen += 1;
            } else {
                belastbar += g;
            }
        } else {
            blaetter += 1;
        }
        let punkte: f64 = p.teilaufgaben.iter().map(|t| t.punkte).sum();
        for t in &p.teilaufgaben {
            // By share, so a 100-point exam does not outweigh a 40-point one.
            let anteil = if punkte > 0.0 {
                t.punkte / punkte
            } else {
                1.0 / p.teilaufgaben.len() as f64
            };
            let themen = themen_des_teils(t, e.themen, e.lektion_thema, e.knoten_themen);
            if themen.is_empty() {
                ohne_thema += 1;
                continue;
            }
            let n = themen.len() as f64;
            for i in themen {
                let s = &mut summen[i];
                if antritt {
                    s.gewicht += g * anteil / n;
                    s.sitzungen.insert(p.id, g);
                    s.punkte += t.punkte / n;
                    s.zuletzt = s.zuletzt.max(p.datum);
                } else {
                    s.gewicht_uebung += g * anteil / n;
                    s.uebungen.insert(p.id);
                }
            }
        }
    }
    // All exercise tasks together count like one sheet.
    let je_aufgabe = e.massstab.gewichtung.uebung / e.uebungen.len().max(1) as f64;
    for thema in e.uebungen {
        if let Some(i) = e.themen.iter().position(|t| &t.id == thema) {
            summen[i].aufgaben += 1;
            summen[i].gewicht_uebung += je_aufgabe;
        }
    }
    let uebung_gesamt: f64 = summen.iter().map(|s| s.gewicht_uebung).sum();
    let faktor = if gesamt > 0.0 && uebung_gesamt > 0.0 {
        f64::min(1.0, gesamt * UEBUNG_DECKEL / uebung_gesamt)
    } else {
        1.0
    };

    let unsicher = sitzungen < MIN_SITZUNGEN || belastbar < MIN_GEWICHT;
    let mut themen: Vec<AusblickThema> = e
        .themen
        .iter()
        .zip(summen)
        .map(|(t, s)| {
            let anteil = s.sitzungen.values().sum::<f64>() / f64::max(gesamt, f64::MIN_POSITIVE);
            let uebungen = s.uebungen.len() as u32 + s.aufgaben;
            let einordnung = match (s.sitzungen.is_empty(), uebungen > 0) {
                (true, true) => Einordnung::NurUebung,
                (true, false) => Einordnung::Nie,
                (false, _) if unsicher => Einordnung::Kam,
                _ if anteil >= OFT => Einordnung::Oft,
                _ if anteil >= MANCHMAL => Einordnung::Manchmal,
                _ => Einordnung::Selten,
            };
            AusblickThema {
                thema: t.id.clone(),
                titel: t.titel.clone(),
                einordnung,
                pruefungen: s.sitzungen.len() as u32,
                punkte: s.punkte,
                uebungen,
                zuletzt: s.zuletzt,
                gewicht: s.gewicht + s.gewicht_uebung * faktor,
            }
        })
        .collect();
    // Stable: equal weights stay in the order of the topics.
    themen.sort_by(|a, b| b.gewicht.total_cmp(&a.gewicht));
    Some(Ausblick {
        unsicher,
        hinweis: hinweis(sitzungen, annahmen, unsicher),
        pruefungen: sitzungen as u32,
        uebungen: blaetter + e.uebungen.len() as u32,
        ohne_thema,
        themen,
    })
}

/// A topic of a generated exam with its share of the points.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "PlanThema.ts"))]
pub struct PlanThema {
    pub thema: String,
    pub titel: String,
    pub punkte: u32,
    /// Why it is in, in a few words.
    pub grund: String,
}

/// The mix of a generated exam, as it follows from the outlook.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ProbePlan.ts"))]
pub struct ProbePlan {
    pub dauer_min: u32,
    pub max: u32,
    pub themen: Vec<PlanThema>,
}

fn median(mut werte: Vec<f64>) -> Option<f64> {
    werte.sort_by(f64::total_cmp);
    werte.get(werte.len() / 2).copied()
}

/// Duration and points of a generated exam: those of the real ones, else one point a minute.
pub fn vorgabe(pruefungen: &[Pruefung]) -> (u32, u32) {
    let echte: Vec<&Pruefung> = belege(pruefungen)
        .filter(|p| p.art != Art::Uebung && p.art != Art::Altfragen)
        .collect();
    let dauer = median(
        echte
            .iter()
            .filter_map(|p| p.dauer_min)
            .filter(|d| *d > 0)
            .map(f64::from)
            .collect(),
    )
    .map_or(STANDARD_DAUER, |d| d.round() as u32);
    let max = median(
        echte
            .iter()
            .map(|p| p.max_punkte())
            .filter(|m| *m > 0.0)
            .collect(),
    )
    .map_or(dauer, |m| m.round() as u32);
    (dauer, max.max(1))
}

fn grund(t: Option<&AusblickThema>, von: u32) -> String {
    match t {
        None => "keine Altprüfung als Grundlage".to_string(),
        Some(t) if t.pruefungen > 0 => format!("kam in {} von {von} Prüfungen", t.pruefungen),
        Some(t) if t.uebungen > 0 => "nur in Übungen".to_string(),
        Some(_) => "bisher nicht gefragt, kann trotzdem kommen".to_string(),
    }
}

/// Points of each topic: integers that add up to `max`, each at least 1, by largest remainder.
fn verteilen(anteile: &[f64], max: u32) -> Vec<u32> {
    if anteile.is_empty() {
        return Vec::new();
    }
    let summe: f64 = anteile.iter().sum();
    let genau: Vec<f64> = if summe > 0.0 {
        anteile.iter().map(|a| a / summe * f64::from(max)).collect()
    } else {
        vec![f64::from(max) / anteile.len() as f64; anteile.len()]
    };
    let mut punkte: Vec<u32> = genau.iter().map(|g| (g.floor() as u32).max(1)).collect();
    let mut plaetze: Vec<usize> = (0..punkte.len()).collect();
    plaetze.sort_by(|a, b| {
        (genau[*b] - genau[*b].floor()).total_cmp(&(genau[*a] - genau[*a].floor()))
    });
    let mut i = 0;
    while punkte.iter().sum::<u32>() < max {
        punkte[plaetze[i % plaetze.len()]] += 1;
        i += 1;
    }
    while punkte.iter().sum::<u32>() > max {
        let Some(groesster) = (0..punkte.len()).max_by_key(|i| punkte[*i]) else {
            break;
        };
        punkte[groesster] -= 1;
    }
    punkte
}

/// The mix of a generated exam. Most of it follows the outlook; one place goes round the topics
/// that are left, and with little material the shares lean towards an even spread, because two
/// exams do not rule anything out. `ziehung` counts the generated exams so far, so each one
/// covers something else. Deterministic: the app can show the plan before anything is paid.
pub fn plan(
    ausblick: Option<&Ausblick>,
    themen: &[ThemaZeile],
    dauer_min: u32,
    max: u32,
    ziehung: usize,
) -> Option<ProbePlan> {
    let teile = ((dauer_min / MINUTEN_JE_TEIL) as usize)
        .clamp(MIN_TEILE, MAX_TEILE)
        .min(themen.len())
        .min(max as usize);
    if teile == 0 {
        return None;
    }
    let gewaehlt: Vec<(String, String, f64, String)> =
        match ausblick.filter(|a| !a.themen.is_empty()) {
            Some(a) => {
                let teile = teile.min(a.themen.len());
                let gewichtet = a.themen.iter().filter(|t| t.gewicht > 0.0).count();
                let vorn = gewichtet.min(teile - 1);
                let rest = &a.themen[vorn..];
                let mut wahl: Vec<&AusblickThema> = a.themen[..vorn].iter().collect();
                wahl.extend(
                    rest.iter()
                        .cycle()
                        .skip(ziehung % rest.len().max(1))
                        .take(teile - vorn),
                );
                let summe: f64 = wahl.iter().map(|t| t.gewicht).sum();
                let gleich = if a.unsicher { 0.4 } else { 0.15 };
                let n = teile as f64;
                wahl.into_iter()
                    .map(|t| {
                        let anteil = if summe > 0.0 { t.gewicht / summe } else { 0.0 };
                        (
                            t.thema.clone(),
                            t.titel.clone(),
                            (1.0 - gleich) * anteil + gleich / n,
                            grund(Some(t), a.pruefungen),
                        )
                    })
                    .collect()
            }
            None => themen
                .iter()
                .cycle()
                .skip(ziehung * teile % themen.len())
                .take(teile)
                .map(|t| (t.id.clone(), t.titel.clone(), 1.0, grund(None, 0)))
                .collect(),
        };
    let anteile: Vec<f64> = gewaehlt.iter().map(|g| g.2).collect();
    let punkte = verteilen(&anteile, max);
    Some(ProbePlan {
        dauer_min,
        max,
        themen: gewaehlt
            .into_iter()
            .zip(punkte)
            .map(|((thema, titel, _, grund), punkte)| PlanThema {
                thema,
                titel,
                punkte,
                grund,
            })
            .collect(),
    })
}

/// The outlook of a subject and the plan of the next generated exam.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Lage {
    pub ausblick: Option<Ausblick>,
    /// `None` without topics.
    pub plan: Option<ProbePlan>,
}

fn liste(wert: Option<&Value>) -> Vec<String> {
    wert.and_then(Value::as_sequence)
        .map(|l| {
            l.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// Reads what the calculation needs from the vault. `dauer_min` overrides the duration of the
/// next generated exam; the points follow it.
pub fn lage(
    vault: &Vault,
    fach_id: &str,
    heute: NaiveDate,
    dauer_min: Option<u32>,
) -> Result<Lage> {
    let lektionen = lernen::lektionen(vault).map_err(|e| Error::Rejected(e.to_string()))?;
    lage_mit(vault, fach_id, heute, dauer_min, &lektionen)
}

/// [`lage`] for a caller that has the lessons already: those of all subjects are the same, and
/// reading them is most of what a subject costs (PA8).
pub fn lage_mit(
    vault: &Vault,
    fach_id: &str,
    heute: NaiveDate,
    dauer_min: Option<u32>,
    lektionen: &[lernen::LektionKurz],
) -> Result<Lage> {
    let dir = uebersicht::fach_verzeichnis(vault, fach_id)?
        .ok_or_else(|| Error::Rejected("Dieses Fach gibt es nicht.".into()))?;
    let (mut pruefungen, _) = altpruefung::lade_fach(&dir)?;
    if pruefungen.iter().any(|p| p.unberuehrt) {
        let zurueck = crate::steuerung::zurueckgehaltene_pruefungen(vault)?;
        for p in &mut pruefungen {
            p.unberuehrt = zurueck.contains(&p.id);
        }
    }
    let doc = frontmatter::read(&dir.join("fach.md"))?;
    let massstab = Massstab::aus_fach(&doc, heute);
    let themen = uebersicht::faecher(vault, heute)?
        .faecher
        .into_iter()
        .find(|f| f.id == fach_id)
        .map(|f| f.themen)
        .unwrap_or_default();

    // A lesson an exam links to speaks through that exam, or not at all if it is kept back.
    let verlinkt: BTreeSet<&String> = pruefungen
        .iter()
        .flat_map(|p| &p.teilaufgaben)
        .flat_map(|t| &t.lektionen)
        .collect();
    let lektion_thema: BTreeMap<String, String> = lektionen
        .iter()
        .filter_map(|l| Some((l.id.clone(), l.thema.clone()?)))
        .collect();
    let uebungen: Vec<String> = lektionen
        .iter()
        .filter(|l| l.rolle.as_deref() == Some("uebung") && !verlinkt.contains(&l.id))
        .filter_map(|l| l.thema.clone())
        .filter(|t| themen.iter().any(|x| &x.id == t))
        .collect();
    let (knoten, _) = objekte::list(vault, Typ::Knoten)?;
    let knoten_themen: BTreeMap<String, Vec<String>> = knoten
        .iter()
        .filter_map(|k| Some((k.id()?.to_string(), liste(k.doc.meta.get("themen")))))
        .collect();

    let ausblick = rechnen(&Eingabe {
        pruefungen: &pruefungen,
        massstab: &massstab,
        themen: &themen,
        uebungen: &uebungen,
        lektion_thema: &lektion_thema,
        knoten_themen: &knoten_themen,
        hat_termin: doc.meta.contains_key("datum") || doc.meta.contains_key("termine"),
    });
    let (dauer, max) = vorgabe(&pruefungen);
    let (dauer, max) = match dauer_min {
        Some(d) if d > 0 => (
            d,
            (f64::from(max) * f64::from(d) / f64::from(dauer)).round() as u32,
        ),
        _ => (dauer, max),
    };
    let ziehung = pruefungen.iter().filter(|p| !p.art.ist_echt()).count();
    Ok(Lage {
        plan: plan(ausblick.as_ref(), &themen, dauer, max.max(1), ziehung),
        ausblick,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;

    fn thema(id: &str) -> ThemaZeile {
        ThemaZeile {
            id: id.into(),
            titel: format!("Thema {id}"),
            kapitel: None,
            kapitel_titel: None,
            nr: None,
            verteilung: Default::default(),
            stufe: None,
        }
    }

    fn pruefung(
        art: &str,
        datum: Option<&str>,
        teile: &[(&str, f64)],
        unberuehrt: bool,
    ) -> Pruefung {
        let mut text = format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: P\nart: {art}\nprof: Beispiel\nunberuehrt: {unberuehrt}\n",
            Id::new()
        );
        if let Some(d) = datum {
            text.push_str(&format!("datum: {d}\n"));
        }
        text.push_str("teilaufgaben:\n");
        for (i, (t, p)) in teile.iter().enumerate() {
            text.push_str(&format!(
                "- nr: '{}'\n  punkte: {p}\n  themen: [{t}]\n",
                i + 1
            ));
        }
        text.push_str("---\n");
        Pruefung::from_document(&frontmatter::parse(&text).unwrap()).unwrap()
    }

    fn massstab() -> Massstab {
        let doc = frontmatter::parse(
            "---\nid: F\ntyp: fach\ntitel: X\nprof: Beispiel\ndatum: 2026-11-13\n---\n",
        )
        .unwrap();
        Massstab::aus_fach(&doc, "2026-01-01".parse().unwrap())
    }

    struct Rechnung {
        themen: Vec<ThemaZeile>,
        leer: BTreeMap<String, String>,
        knoten: BTreeMap<String, Vec<String>>,
        m: Massstab,
    }

    impl Rechnung {
        fn neu() -> Self {
            Rechnung {
                themen: vec![thema("A"), thema("B"), thema("C")],
                leer: BTreeMap::new(),
                knoten: BTreeMap::new(),
                m: massstab(),
            }
        }

        fn mit(&self, p: &[Pruefung], uebungen: &[String], hat_termin: bool) -> Option<Ausblick> {
            rechnen(&Eingabe {
                pruefungen: p,
                massstab: &self.m,
                themen: &self.themen,
                uebungen,
                lektion_thema: &self.leer,
                knoten_themen: &self.knoten,
                hat_termin,
            })
        }
    }

    #[test]
    fn a_subject_without_exam_material_has_no_outlook() {
        let r = Rechnung::neu();
        assert_eq!(r.mit(&[], &[], false), None);
        // Exercises alone predict nothing where no exam is in sight.
        assert_eq!(r.mit(&[], &["A".to_string()], false), None);
        let a = r.mit(&[], &["A".to_string()], true).unwrap();
        assert!(a.unsicher);
        assert_eq!(a.themen[0].einordnung, Einordnung::NurUebung);
    }

    #[test]
    fn two_exams_only_say_what_happened() {
        let r = Rechnung::neu();
        let p = [
            pruefung(
                "pruefung",
                Some("2025-03-07"),
                &[("A", 60.0), ("B", 40.0)],
                false,
            ),
            pruefung("pruefung", None, &[("A", 100.0)], false),
        ];
        let a = r.mit(&p, &[], true).unwrap();
        assert!(a.unsicher);
        assert_eq!(a.pruefungen, 2);
        assert!(a.hinweis.contains("keine Vorhersage"), "{}", a.hinweis);
        assert!(
            a.hinweis.contains("fehlen Datum oder Prof"),
            "{}",
            a.hinweis
        );
        assert_eq!(a.themen[0].thema, "A");
        assert_eq!(a.themen[0].einordnung, Einordnung::Kam);
        assert_eq!(a.themen[0].pruefungen, 2);
        assert_eq!(a.themen[0].punkte, 160.0);
        assert_eq!(a.themen[1].einordnung, Einordnung::Kam);
        assert_eq!(a.themen[2].einordnung, Einordnung::Nie);
        // The weight drives the mix, but no number of it goes out.
        let json = serde_json::to_string(&a).unwrap();
        assert!(!json.contains("gewicht"), "{json}");
    }

    #[test]
    fn enough_recent_exams_allow_words_for_how_often() {
        let r = Rechnung::neu();
        let p: Vec<Pruefung> = ["2026-10-01", "2026-06-01", "2026-03-01", "2025-11-01"]
            .iter()
            .enumerate()
            .map(|(i, d)| {
                let teile: &[(&str, f64)] = match i {
                    0 => &[("A", 50.0), ("B", 50.0)],
                    1 | 2 => &[("A", 100.0)],
                    _ => &[("A", 90.0), ("C", 10.0)],
                };
                pruefung("pruefung", Some(d), teile, false)
            })
            .collect();
        let a = r.mit(&p, &[], true).unwrap();
        assert!(!a.unsicher, "{}", a.hinweis);
        let wie = |id: &str| a.themen.iter().find(|t| t.thema == id).unwrap().einordnung;
        assert_eq!(wie("A"), Einordnung::Oft);
        assert_eq!(wie("B"), Einordnung::Manchmal);
        assert_eq!(wie("C"), Einordnung::Selten);
    }

    #[test]
    fn old_exams_of_any_number_stay_uncertain() {
        let r = Rechnung::neu();
        let p: Vec<Pruefung> = [
            "2010-01-01",
            "2011-01-01",
            "2012-01-01",
            "2013-01-01",
            "2014-01-01",
        ]
        .iter()
        .map(|d| pruefung("pruefung", Some(d), &[("A", 10.0)], false))
        .collect();
        let a = r.mit(&p, &[], true).unwrap();
        assert!(a.unsicher);
        assert!(a.hinweis.contains("alt"), "{}", a.hinweis);
    }

    #[test]
    fn kept_back_and_generated_exams_are_no_evidence() {
        let r = Rechnung::neu();
        let verdeckt = pruefung("pruefung", Some("2026-01-01"), &[("C", 100.0)], true);
        let ki = pruefung("ki_probe", None, &[("C", 100.0)], false);
        assert_eq!(r.mit(&[verdeckt.clone(), ki.clone()], &[], true), None);

        let echt = pruefung("pruefung", Some("2026-01-01"), &[("A", 10.0)], false);
        let a = r.mit(&[echt, verdeckt, ki], &[], true).unwrap();
        assert_eq!(a.pruefungen, 1);
        let c = a.themen.iter().find(|t| t.thema == "C").unwrap();
        assert_eq!((c.einordnung, c.pruefungen), (Einordnung::Nie, 0));
        assert_eq!(c.gewicht, 0.0);
    }

    #[test]
    fn exercise_sheets_count_as_exercises_and_several_topics_split_points() {
        let r = Rechnung::neu();
        let blatt = pruefung("uebung", None, &[("B", 5.0)], false);
        let mut p = pruefung("pruefung", Some("2026-01-01"), &[("A", 10.0)], false);
        p.teilaufgaben[0].themen.push("Thema C".into());
        let a = r.mit(&[blatt, p], &["B".to_string()], true).unwrap();
        assert_eq!(a.uebungen, 2);
        let t = |id: &str| a.themen.iter().find(|t| t.thema == id).unwrap().clone();
        assert_eq!(t("A").punkte, 5.0);
        assert_eq!(t("C").punkte, 5.0, "the title finds the topic as well");
        assert_eq!(
            (t("B").einordnung, t("B").uebungen),
            (Einordnung::NurUebung, 2)
        );
    }

    #[test]
    fn many_exercises_never_outweigh_the_exams() {
        let r = Rechnung::neu();
        let p = pruefung("pruefung", None, &[("A", 10.0)], false);
        let uebungen = vec!["B".to_string(); 50];
        let a = r.mit(&[p], &uebungen, true).unwrap();
        assert_eq!(a.themen[0].thema, "A");
        assert!(a.themen[0].gewicht >= 2.0 * a.themen[1].gewicht);
        assert_eq!(a.themen[1].uebungen, 50, "the count stays what it is");
    }

    #[test]
    fn parts_without_a_topic_are_reported_and_found_through_lessons_and_nodes() {
        let mut r = Rechnung::neu();
        r.leer.insert("L1".into(), "B".into());
        r.knoten.insert("K1".into(), vec!["C".into()]);
        let mut p = pruefung(
            "pruefung",
            Some("2026-01-01"),
            &[("X", 1.0), ("X", 1.0), ("X", 1.0)],
            false,
        );
        p.teilaufgaben[0].lektionen = vec!["L1".into()];
        p.teilaufgaben[1].hauptknoten = Some("K1".into());
        let a = r.mit(&[p], &[], true).unwrap();
        assert_eq!(a.ohne_thema, 1);
        assert!(a.themen.iter().all(|t| t.thema == "A" || t.pruefungen == 1));
    }

    #[test]
    fn the_plan_follows_the_outlook_and_adds_up() {
        let r = Rechnung::neu();
        let themen: Vec<ThemaZeile> = ["A", "B", "C", "D", "E", "F", "G"].map(thema).to_vec();
        let r = Rechnung { themen, ..r };
        let p = [pruefung(
            "pruefung",
            Some("2026-01-01"),
            &[("A", 80.0), ("B", 20.0)],
            false,
        )];
        let a = r.mit(&p, &[], true).unwrap();
        let plan1 = plan(Some(&a), &r.themen, 60, 100, 0).unwrap();
        assert_eq!(plan1.themen.len(), 4);
        assert_eq!(plan1.themen.iter().map(|t| t.punkte).sum::<u32>(), 100);
        assert_eq!(plan1.themen[0].thema, "A");
        assert!(plan1.themen[0].punkte > plan1.themen[1].punkte);
        assert!(plan1.themen[0].grund.contains("1 von 1"));
        assert!(plan1.themen[2].grund.contains("nicht gefragt"));
        // Two exams rule nothing out: what never came gets a share, and it goes round.
        assert!(plan1.themen[3].punkte >= 5);
        let plan2 = plan(Some(&a), &r.themen, 60, 100, 1).unwrap();
        assert_ne!(plan1.themen[3].thema, plan2.themen[3].thema);
    }

    #[test]
    fn without_any_outlook_the_plan_spreads_evenly() {
        let themen: Vec<ThemaZeile> = ["A", "B", "C", "D"].map(thema).to_vec();
        let p = plan(None, &themen, 90, 90, 0).unwrap();
        assert_eq!(p.themen.len(), 4);
        assert!(p.themen.iter().all(|t| t.punkte >= 22));
        assert!(p.themen[0].grund.contains("keine Altprüfung"));
        assert_eq!(plan(None, &[], 90, 90, 0), None);
        let wenig = plan(None, &themen, 90, 2, 0).unwrap();
        assert_eq!(wenig.themen.iter().map(|t| t.punkte).sum::<u32>(), 2);
    }

    #[test]
    fn duration_and_points_follow_the_real_exams() {
        assert_eq!(vorgabe(&[]), (90, 90));
        let mut p = pruefung("pruefung", None, &[("A", 40.0)], false);
        p.dauer_min = Some(120);
        let ki = pruefung("ki_probe", None, &[("A", 500.0)], false);
        assert_eq!(vorgabe(&[p, ki]), (120, 40));
    }

    #[test]
    fn handed_in_mock_exam_unlocks_ausblick_and_abdeckung() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
        let fach_id = fach.id().unwrap();
        let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(fach_id))
            .unwrap()
            .id()
            .unwrap();
        let pruef_dir = fach.path.parent().unwrap().join("pruefungen");
        std::fs::create_dir_all(&pruef_dir).unwrap();
        let p_id = Id::new();
        std::fs::write(
            pruef_dir.join(format!("{p_id}-klausur.md")),
            format!(
                "---\nid: {p_id}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fach_id}\nart: pruefung\ndatum: 2025-06-01\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  themen: [{thema}]\n---\n"
            ),
        )
        .unwrap();
        let heute = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
        assert!(lage(&v, &fach_id.to_string(), heute, None)
            .unwrap()
            .ausblick
            .is_none());
        assert_eq!(
            crate::abdeckung::abdeckung(&v, &fach_id.to_string(), heute)
                .unwrap()
                .pruefungen,
            0
        );

        let probe = Id::new().to_string();
        for ev in [
            serde_json::json!({"art": "probe_start", "probe": probe, "pruefung": p_id.to_string(), "limit_min": 60, "t": "2026-01-01T10:00:00+01:00"}),
            serde_json::json!({"art": "probe_abgabe", "probe": probe, "t": "2026-01-01T11:00:00+01:00"}),
        ] {
            crate::log::append(&v.path("sitzungen"), "pc", ev.as_object().cloned().unwrap())
                .unwrap();
        }
        let danach = lage(&v, &fach_id.to_string(), heute, None)
            .unwrap()
            .ausblick
            .unwrap();
        assert_eq!(danach.pruefungen, 1);
        assert_eq!(
            crate::abdeckung::abdeckung(&v, &fach_id.to_string(), heute)
                .unwrap()
                .pruefungen,
            1
        );
    }

    #[test]
    fn plan_handles_ausblick_with_empty_topics_without_panicking() {
        let themen = vec![thema("A"), thema("B"), thema("C")];
        let leer = Ausblick {
            unsicher: true,
            hinweis: String::new(),
            pruefungen: 0,
            uebungen: 0,
            ohne_thema: 0,
            themen: Vec::new(),
        };
        let p = plan(Some(&leer), &themen, 90, 90, 0).unwrap();
        assert_eq!(p.themen.iter().map(|t| t.punkte).sum::<u32>(), 90);
    }
}
