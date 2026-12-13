//! Placement test per topic (`docs/format/einstufung.md`): a few questions per node from the
//! cards and tasks that already exist, evaluated here, the result appended to `fortschritt/`.
//!
//! Nothing is written but the log lines and no model runs: the app and the MCP tools get the
//! questions and the recommendation from the same functions.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use crate::abdeckung::AbdeckungVerweis;
use crate::error::{Error, Result};
use crate::gehirn::lernstand::Gelesen;
use crate::gehirn::{Gehirn, Koennen, Lernstand};
use crate::karten::{self, KartenOption};
use crate::lektion::Antwort;
use crate::objekte::{self, Typ};
use crate::pruefen::{self, Ergebnis, Erwartet};
use crate::{fortschritt, lektion, Id, Vault};

/// Questions per node: enough to tell guessing from knowing, few enough for a short test.
pub const FRAGEN_JE_KNOTEN: usize = 2;

/// How a question or a node went. `Ord` means "better".
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "EinstufungsUrteil.ts",
        rename = "EinstufungsUrteil"
    )
)]
pub enum Einschaetzung {
    Fehlt,
    Unsicher,
    Gekonnt,
}

impl Einschaetzung {
    pub fn as_str(self) -> &'static str {
        match self {
            Einschaetzung::Fehlt => "fehlt",
            Einschaetzung::Unsicher => "unsicher",
            Einschaetzung::Gekonnt => "gekonnt",
        }
    }
}

/// One question, taken from a card or a task as it stands.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinstufungsFrage.ts"))]
pub struct EinstufungsFrage {
    /// `karte:<id>` or `aufgabe:<lektion>#<schritt>`, the same on every device.
    pub id: String,
    /// The nodes of the topic it asks about.
    pub knoten: Vec<Id>,
    pub frage: String,
    /// Multiple choice only; `index` is the place in the file.
    pub optionen: Vec<KartenOption>,
    pub richtig: Vec<usize>,
    /// A number or formula to type, checked by the core's answer checker.
    pub eingabe: bool,
    /// Shown after the attempt.
    pub antwort: String,
    /// What the checker expects; kept here, never sent, the question must not give it away.
    #[serde(skip)]
    #[cfg_attr(feature = "ts", ts(skip))]
    erwartet: Option<Erwartet>,
}

impl EinstufungsFrage {
    /// A crate-internal multiple-choice question without a card or node (e.g. NO7 fallback).
    pub(crate) fn wahl(
        id: impl Into<String>,
        frage: impl Into<String>,
        optionen: Vec<KartenOption>,
        richtig: Vec<usize>,
        antwort: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            knoten: Vec::new(),
            frage: frage.into(),
            optionen,
            richtig,
            eingabe: false,
            antwort: antwort.into(),
            erwartet: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Einstufung.ts"))]
pub struct Einstufung {
    pub thema: AbdeckungVerweis,
    pub fragen: Vec<EinstufungsFrage>,
    /// Nodes of the topic without a card or task to ask with.
    pub ohne_frage: Vec<AbdeckungVerweis>,
}

/// An answer: `gewaehlt` for multiple choice and `eingabe` for a number or formula (both checked
/// here), else the learner's own judgement.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinstufungsAntwort.ts"))]
pub struct EinstufungsAntwort {
    pub frage: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub einschaetzung: Option<Einschaetzung>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub gewaehlt: Option<Vec<usize>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub eingabe: Option<String>,
    /// Learner flagged a right choice as guessed/uncertain: downgrades `gekonnt` to `unsicher`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub geraten: bool,
}

/// One typed answer as the checker saw it: `ergebnis` is `None` when it could not be read.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EingabeGeprueft.ts"))]
pub struct EingabeGeprueft {
    pub ergebnis: Option<Einschaetzung>,
    pub meldung: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KnotenEinstufung.ts"))]
pub struct KnotenEinstufung {
    pub id: Id,
    pub titel: String,
    pub ergebnis: Einschaetzung,
    /// Every answer for the node was checked here (choice or input), none self-assessed.
    pub geprueft: bool,
}

/// A premise to learn first, with the paths that teach it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Grundlage.ts"))]
pub struct Grundlage {
    pub id: Id,
    pub titel: String,
    pub lernpfade: Vec<AbdeckungVerweis>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "EinstufungsEmpfehlung.ts",
        rename = "EinstufungsEmpfehlung"
    )
)]
pub struct Empfehlung {
    pub lernpfade: Vec<AbdeckungVerweis>,
    pub ueberspringen: Vec<AbdeckungVerweis>,
    pub grundlagen: Vec<Grundlage>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "EinstufungsErgebnis.ts"))]
pub struct EinstufungsErgebnis {
    pub thema: Id,
    pub knoten: Vec<KnotenEinstufung>,
    pub empfehlung: Empfehlung,
}

fn verweis(id: Id, titel: &str) -> AbdeckungVerweis {
    AbdeckungVerweis {
        id: id.to_string(),
        titel: titel.to_string(),
    }
}

/// Nodes of the topic; tasks as nodes are exercises, not statements to know.
fn knoten_des_themas(g: &Gehirn, thema: Id) -> BTreeSet<Id> {
    g.knoten
        .values()
        .filter(|k| k.themen.contains(&thema) && k.art.as_deref() != Some("aufgabe"))
        .map(|k| k.id)
        .collect()
}

/// `v-<id>-<id>` names both nodes of a pair, any other card ID is the node itself (or a file).
fn knoten_der_karte(id: &str) -> Vec<Id> {
    match id.strip_prefix("v-").and_then(|r| r.split_once('-')) {
        Some((a, b)) => [a, b].iter().filter_map(|s| s.parse().ok()).collect(),
        None => id.parse().into_iter().collect(),
    }
}

/// Every card and task that asks about a node of the topic, cards first.
fn kandidaten(
    vault: &Vault,
    g: &Gehirn,
    gelesen: &Gelesen,
    im_thema: &BTreeSet<Id>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<EinstufungsFrage>> {
    let mut out = Vec::new();
    for k in karten::alle_karten(vault, jetzt.date_naive())? {
        let knoten: Vec<Id> = knoten_der_karte(&k.id)
            .into_iter()
            .filter(|i| im_thema.contains(i))
            .collect();
        if knoten.is_empty() {
            continue;
        }
        out.push(EinstufungsFrage {
            id: format!("karte:{}", k.id),
            knoten,
            frage: k.frage,
            optionen: k.optionen,
            richtig: k.richtig,
            eingabe: false,
            antwort: k.antwort,
            erwartet: None,
        });
    }
    // Asking a task of an exam kept back would give the exam away; a handed-in mock exam does
    // not release it here, the placement comes before any such exam.
    let verdeckt = crate::steuerung::zurueckgehalten(&gelesen.pruefungen, &BTreeSet::new());
    for o in objekte::list(vault, Typ::Lektion)?.0 {
        let Some(l) = o.id().and_then(|id| g.lektionen.get(&id)) else {
            continue;
        };
        if l.rolle.is_none() || verdeckt.contains(&l.id) {
            continue;
        }
        let alle: Vec<Id> = l.alle_knoten().intersection(im_thema).copied().collect();
        if alle.is_empty() {
            continue;
        }
        // A broken task is reported by `lern pruefe`; it must not cost the others.
        let Ok(text) = std::fs::read_to_string(&o.path) else {
            continue;
        };
        let Ok(aufgabe) = lektion::lade(&text) else {
            continue;
        };
        let mit_frage = || aufgabe.schritte.iter().filter(|s| s.frage.is_some());
        let lehrt = |s: &lektion::Schritt| -> Vec<Id> {
            s.lehrt
                .iter()
                .filter(|k| im_thema.contains(k))
                .copied()
                .collect()
        };
        let Some(schritt) = mit_frage()
            .find(|s| !lehrt(s).is_empty())
            .or_else(|| mit_frage().next())
        else {
            continue;
        };
        let Some(frage) = &schritt.frage else {
            continue;
        };
        let knoten = match lehrt(schritt) {
            k if k.is_empty() => alle,
            k => k,
        };
        let (optionen, richtig) = match &frage.antwort {
            Antwort::Auswahl(o) => (
                // Daily shuffle like `karten.rs`, preserving file `index` for grading.
                crate::frage::reihenfolge(
                    &format!("aufgabe:{}#{}:{}", l.id, schritt.id, jetzt.date_naive()),
                    o.len(),
                )
                .into_iter()
                .map(|index| KartenOption {
                    index,
                    text: o[index].text.clone(),
                })
                .collect(),
                (0..o.len()).filter(|&i| o[i].richtig).collect(),
            ),
            _ => (Vec::new(), Vec::new()),
        };
        // Choices are checked by their places, a Selbstvergleich stays the learner's own word.
        let erwartet = match &frage.antwort {
            Antwort::Zahl { .. } | Antwort::Ausdruck { .. } => frage.antwort.erwartet(),
            _ => None,
        };
        out.push(EinstufungsFrage {
            id: format!("aufgabe:{}#{}", l.id, schritt.id),
            knoten,
            frage: frage.text.clone(),
            optionen,
            richtig,
            eingabe: erwartet.is_some(),
            antwort: schritt.loesung.clone().unwrap_or_default(),
            erwartet,
        });
    }
    Ok(out)
}

/// At most [`FRAGEN_JE_KNOTEN`] per node, a question counting for every node it asks about.
fn auswahl(reihenfolge: &[Id], kandidaten: Vec<EinstufungsFrage>) -> Vec<EinstufungsFrage> {
    let mut zahl: BTreeMap<Id, usize> = BTreeMap::new();
    let mut genommen = vec![false; kandidaten.len()];
    for k in reihenfolge {
        for (i, f) in kandidaten.iter().enumerate() {
            if zahl.get(k).copied().unwrap_or(0) >= FRAGEN_JE_KNOTEN {
                break;
            }
            if !genommen[i] && f.knoten.contains(k) {
                genommen[i] = true;
                for x in &f.knoten {
                    *zahl.entry(*x).or_default() += 1;
                }
            }
        }
    }
    kandidaten
        .into_iter()
        .zip(genommen)
        .filter_map(|(f, g)| g.then_some(f))
        .collect()
}

pub(crate) fn laden(
    vault: &Vault,
    thema: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Gehirn, Gelesen, Einstufung)> {
    let unbekannt = || Error::Rejected("Dieses Thema gibt es nicht.".into());
    let id: Id = thema.trim().parse().map_err(|_| unbekannt())?;
    let o = objekte::find(vault, id)?
        .filter(|o| o.doc.get_str("typ") == Some(Typ::Thema.as_str()))
        .ok_or_else(unbekannt)?;
    let g = Gehirn::laden(vault)?;
    let gelesen = Gelesen::laden(vault)?;
    let im_thema = knoten_des_themas(&g, id);
    let mut reihenfolge: Vec<Id> = im_thema.iter().copied().collect();
    reihenfolge.sort_by(|a, b| g.knoten[a].titel.cmp(&g.knoten[b].titel));
    let fragen = auswahl(
        &reihenfolge,
        kandidaten(vault, &g, &gelesen, &im_thema, jetzt)?,
    );
    let gefragt: BTreeSet<Id> = fragen.iter().flat_map(|f| f.knoten.clone()).collect();
    let ohne_frage = reihenfolge
        .iter()
        .filter(|k| !gefragt.contains(k))
        .map(|k| verweis(*k, &g.knoten[k].titel))
        .collect();
    let e = Einstufung {
        thema: verweis(id, o.titel()),
        fragen,
        ohne_frage,
    };
    Ok((g, gelesen, e))
}

/// The questions of a placement test for `thema`. Reads only.
pub fn fragen(vault: &Vault, thema: &str, jetzt: DateTime<FixedOffset>) -> Result<Einstufung> {
    Ok(laden(vault, thema, jetzt)?.2)
}

/// Checks one typed answer right away, so the app can say what the checker found. Reads only;
/// [`auswerten`] checks it again.
pub fn eingabe_pruefen(
    vault: &Vault,
    thema: &str,
    frage: &str,
    eingabe: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<EingabeGeprueft> {
    let e = fragen(vault, thema, jetzt)?;
    let f = e
        .fragen
        .iter()
        .find(|f| f.id == frage)
        .ok_or_else(|| fremde_frage(frage))?;
    let erwartet = f
        .erwartet
        .as_ref()
        .ok_or_else(|| Error::Rejected(format!("„{frage}“ ist keine Frage mit Eingabe.")))?;
    Ok(geprueft(erwartet, eingabe))
}

fn fremde_frage(frage: &str) -> Error {
    Error::Rejected(format!(
        "Die Frage „{frage}“ gehört nicht zu dieser Einstufung."
    ))
}

/// The core's answer checker, the same as in the player. Nearly right (a factor, the sign) is
/// "unsicher": the idea is there, the result is not. A missing or wrong unit asks the learner to
/// type again, like unreadable input.
fn geprueft(erwartet: &Erwartet, eingabe: &str) -> EingabeGeprueft {
    let b = pruefen::pruefe(erwartet, eingabe);
    let ergebnis = match b.ergebnis {
        Ergebnis::Richtig => Some(Einschaetzung::Gekonnt),
        Ergebnis::FaktorVorzeichen => Some(Einschaetzung::Unsicher),
        Ergebnis::Einheit | Ergebnis::Unlesbar => None,
        Ergebnis::Falsch => Some(Einschaetzung::Fehlt),
    };
    EingabeGeprueft {
        ergebnis,
        meldung: b.meldung,
    }
}

/// Evaluates the answers without writing: what [`auswerten`] would append and recommend.
pub fn pruefen(
    vault: &Vault,
    thema: &str,
    antworten: &[EinstufungsAntwort],
    jetzt: DateTime<FixedOffset>,
) -> Result<EinstufungsErgebnis> {
    let (g, gelesen, e) = laden(vault, thema, jetzt)?;
    let stand = g.lernstand_aus(&gelesen.eingaben(), jetzt);
    let ergebnis = bewerte(&g, &stand, &e, antworten)?;
    if ergebnis.knoten.is_empty() {
        return Err(Error::Rejected(
            "Keine Antwort, es gibt nichts einzustufen.".into(),
        ));
    }
    Ok(ergebnis)
}

/// Evaluates the answers and appends one `einstufung` line per node. Everything is checked
/// before the first line: a refused answer writes nothing.
pub fn auswerten(
    vault: &Vault,
    thema: &str,
    antworten: &[EinstufungsAntwort],
    jetzt: DateTime<FixedOffset>,
) -> Result<EinstufungsErgebnis> {
    let ergebnis = pruefen(vault, thema, antworten, jetzt)?;
    eintragen(vault, &ergebnis)?;
    Ok(ergebnis)
}

/// Appends the lines of a result from [`pruefen`], for callers that check under their own lock.
pub fn eintragen(vault: &Vault, ergebnis: &EinstufungsErgebnis) -> Result<()> {
    vault.device()?.ok_or(Error::NoDevice)?;
    let thema = ergebnis.thema.to_string();
    for k in &ergebnis.knoten {
        fortschritt::melde_einstufung(
            vault,
            &k.id.to_string(),
            &thema,
            k.ergebnis.as_str(),
            k.geprueft,
        )?;
    }
    Ok(())
}

/// The evaluation itself, without file access.
pub fn bewerte(
    g: &Gehirn,
    stand: &Lernstand,
    e: &Einstufung,
    antworten: &[EinstufungsAntwort],
) -> Result<EinstufungsErgebnis> {
    let fragen: BTreeMap<&str, &EinstufungsFrage> =
        e.fragen.iter().map(|f| (f.id.as_str(), f)).collect();
    // Per node: each answer's result and whether it was checked here.
    let mut je: BTreeMap<Id, Vec<(Einschaetzung, bool)>> = BTreeMap::new();
    for a in antworten {
        let f = fragen
            .get(a.frage.as_str())
            .ok_or_else(|| fremde_frage(&a.frage))?;
        let urteil = urteil(f, a)?;
        for k in &f.knoten {
            je.entry(*k).or_default().push(urteil);
        }
    }
    let knoten: Vec<KnotenEinstufung> = je
        .iter()
        .map(|(id, u)| {
            let ergebnis = if u.iter().all(|x| x.0 == Einschaetzung::Gekonnt) {
                Einschaetzung::Gekonnt
            } else if u.iter().all(|x| x.0 == Einschaetzung::Fehlt) {
                Einschaetzung::Fehlt
            } else {
                Einschaetzung::Unsicher
            };
            KnotenEinstufung {
                id: *id,
                titel: g
                    .knoten
                    .get(id)
                    .map(|k| k.titel.clone())
                    .unwrap_or_default(),
                ergebnis,
                geprueft: u.iter().all(|x| x.1),
            }
        })
        .collect();
    let thema: Id = e
        .thema
        .id
        .parse()
        .map_err(|_| Error::Rejected("Dieses Thema gibt es nicht.".into()))?;
    Ok(EinstufungsErgebnis {
        thema,
        empfehlung: empfehlung(g, stand, thema, &knoten),
        knoten,
    })
}

/// One answer's result and whether it was checked here (choice or input), not self-assessed.
pub(crate) fn urteil(
    f: &EinstufungsFrage,
    a: &EinstufungsAntwort,
) -> Result<(Einschaetzung, bool)> {
    // Code before AI: a choice or a typed result is checked here, never taken from the
    // learner's word.
    Ok(if let Some(erwartet) = &f.erwartet {
        let eingabe = a.eingabe.as_deref().ok_or_else(|| {
            Error::Rejected(format!("Zu „{}“ fehlt die Eingabe (`eingabe`).", a.frage))
        })?;
        let g = geprueft(erwartet, eingabe);
        let e = g.ergebnis.ok_or_else(|| {
            Error::Rejected(format!(
                "Die Eingabe zu „{}“ ist nicht lesbar: {}",
                a.frage,
                g.meldung.unwrap_or_default()
            ))
        })?;
        (e, true)
    } else if f.optionen.is_empty() {
        let e = a
            .einschaetzung
            .ok_or_else(|| Error::Rejected(format!("Zu „{}“ fehlt die Einschätzung.", a.frage)))?;
        (e, false)
    } else if a.gewaehlt.is_none() && a.einschaetzung == Some(Einschaetzung::Fehlt) {
        // Honest "Weiß ich nicht": never grants `gekonnt`, avoids forcing a blind guess.
        (Einschaetzung::Fehlt, true)
    } else {
        let gewaehlt: BTreeSet<usize> = a
            .gewaehlt
            .as_ref()
            .ok_or_else(|| {
                Error::Rejected(format!("Zu „{}“ fehlt die Auswahl (`gewaehlt`).", a.frage))
            })?
            .iter()
            .copied()
            .collect();
        let richtig: BTreeSet<usize> = f.richtig.iter().copied().collect();
        let e = if gewaehlt == richtig {
            if a.geraten {
                Einschaetzung::Unsicher
            } else {
                Einschaetzung::Gekonnt
            }
        } else {
            Einschaetzung::Fehlt
        };
        (e, true)
    })
}

fn empfehlung(g: &Gehirn, stand: &Lernstand, thema: Id, knoten: &[KnotenEinstufung]) -> Empfehlung {
    let urteil: BTreeMap<Id, Einschaetzung> = knoten.iter().map(|k| (k.id, k.ergebnis)).collect();
    let mut pfade: Vec<_> = g.lektionen.values().filter(|l| l.rolle.is_none()).collect();
    pfade.sort_by(|a, b| a.titel.cmp(&b.titel));
    let mut out = Empfehlung::default();
    for l in &pfade {
        // `urteil` holds only nodes of the topic, so `None` is "not placed or another topic".
        let je: Vec<Option<Einschaetzung>> = l
            .alle_knoten()
            .iter()
            .map(|k| urteil.get(k).copied())
            .collect();
        if je.iter().flatten().any(|u| *u < Einschaetzung::Gekonnt) {
            out.lernpfade.push(verweis(l.id, &l.titel));
        } else if !je.is_empty() && je.iter().all(|u| *u == Some(Einschaetzung::Gekonnt)) {
            out.ueberspringen.push(verweis(l.id, &l.titel));
        }
    }
    let im_thema = knoten_des_themas(g, thema);
    let grundlagen: BTreeSet<Id> = knoten
        .iter()
        .filter(|k| k.ergebnis < Einschaetzung::Gekonnt)
        .filter_map(|k| g.knoten.get(&k.id))
        .flat_map(|k| k.folgt_aus.iter().flatten().copied())
        .filter(|p| !im_thema.contains(p))
        .filter(|p| stand.knoten(*p).map(|s| s.koennen) != Some(Koennen::Sitzt))
        .collect();
    out.grundlagen = grundlagen
        .into_iter()
        .filter_map(|p| {
            Some(Grundlage {
                id: p,
                titel: g.knoten.get(&p)?.titel.clone(),
                lernpfade: pfade
                    .iter()
                    .filter(|l| l.alle_knoten().contains(&p))
                    .map(|l| verweis(l.id, &l.titel))
                    .collect(),
            })
        })
        .collect();
    out.grundlagen.sort_by(|a, b| a.titel.cmp(&b.titel));
    out
}

#[cfg(test)]
mod tests;
