//! What the brain says about a session, worked out by the code: which topics and nodes it
//! concerns, what sits, what is shaky, what is missing, what stumbles and which applets and
//! images of the vault fit. The model gets this as finished data and only talks about it.
//!
//! Everything comes from `gehirn::lernstand` and `steuerung`, read fresh and never stored
//! (FORMAT.md, rule 7). A session on something outside of any subject simply finds nothing,
//! and neither an exam nor a date is needed anywhere here.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset};
use serde::Serialize;

use crate::buehne;
use crate::gehirn::wissen::KantenArt;
use crate::gehirn::{Gehirn, Koennen, Lernstand};
use crate::ki;
use crate::lektion::{self, Bild};
use crate::lernen;
use crate::objekte::{self, Objekt, Typ};
use crate::steuerung::{self, Hakt};
use crate::{Id, Result, Vault};

use super::inhalte;

const MAX_THEMEN: usize = 3;
/// Per list. The context goes out with every turn, so its size is money.
const MAX_LISTE: usize = 6;
const MAX_HAKEN: usize = 3;
const MAX_UEBUNGEN: usize = 3;
const MAX_VERWECHSLUNGEN: usize = 4;
const MAX_APPLETS: usize = 4;
const MAX_BILDER: usize = 6;
const MAX_SUCH_KNOTEN: usize = 6;
const MAX_BUEHNE_DELTAS: usize = 5;
/// A title fits when half of the words of the wish are found in it.
const MIN_ANTEIL_THEMA: f64 = 0.5;
/// A node is one sentence, so more of the wish has to be in it.
const MIN_ANTEIL_KNOTEN: f64 = 0.6;
/// Minimum Dice trigram similarity for fuzzy token matches (typos, inflections).
const MIN_TRIGRAMM: f64 = 0.55;
/// The section as a whole. Priority slots P0..=P6 sum to this cap with one-way overflow downward.
const MAX_ZEICHEN: usize = 3000;
const SLOT_BUDGETS: [usize; 7] = [
    600, // P0: Hakt
    450, // P1: Fehlermuster
    400, // P2: Aufgaben, die jetzt dran sind
    350, // P3: Verwechslungsgefahr
    450, // P4: Voraussetzungen, die nicht sitzen
    550, // P5: Wackelt & Fehlt noch
    200, // P6: Sitzt (kompakte Titelliste)
];
const _: () = assert!(
    SLOT_BUDGETS[0]
        + SLOT_BUDGETS[1]
        + SLOT_BUDGETS[2]
        + SLOT_BUDGETS[3]
        + SLOT_BUDGETS[4]
        + SLOT_BUDGETS[5]
        + SLOT_BUDGETS[6]
        == MAX_ZEICHEN
);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorThemaZeile.ts"))]
pub struct TutorThemaZeile {
    pub id: String,
    pub titel: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorKnotenZeile.ts"))]
pub struct TutorKnotenZeile {
    pub id: String,
    pub titel: String,
    pub aussage: Option<String>,
}

/// A topic that stumbles, with the facts from the logs.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorHaken.ts"))]
pub struct TutorHaken {
    pub titel: String,
    pub art: Hakt,
    pub gruende: Vec<String>,
}

/// A task that is due because of a result.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorUebungZeile.ts"))]
pub struct TutorUebungZeile {
    pub lektion: String,
    pub titel: String,
    pub warum: Option<String>,
}

/// An applet or image of the vault that fits the session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorMaterial.ts"))]
pub struct TutorMaterial {
    /// `applet` or `bild`.
    pub art: String,
    /// `applet:<key>` or `bild:<pfad>`: what the model names, unique over both kinds.
    pub ziel: String,
    pub titel: String,
}

/// The brain as far as it concerns one session. The view shows it too, so the learner can see
/// what the tutor was told.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorGehirnbild.ts"))]
pub struct TutorGehirnbild {
    pub fach: Option<String>,
    pub themen: Vec<TutorThemaZeile>,
    /// Every node the session concerns; what a page of the session links to.
    pub knoten: Vec<TutorKnotenZeile>,
    pub sitzt: Vec<TutorKnotenZeile>,
    pub wackelig: Vec<TutorKnotenZeile>,
    /// No or hardly any evidence yet.
    pub fehlt: Vec<TutorKnotenZeile>,
    /// Prerequisites the lessons name and premises from outside the topic, that do not sit.
    pub voraussetzungen: Vec<TutorKnotenZeile>,
    pub hakt: Vec<TutorHaken>,
    /// Suspected root-cause premise (1-2 hops back via `folgt_aus`) on repeated understanding gaps.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub wurzelluecke: Option<TutorKnotenZeile>,
    /// Compact recent experimentation deltas from the live stage (`buehne::zustand_frisch`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub buehne_deltas: Vec<String>,
    /// Errors that keep coming back, with the advice that fits.
    pub muster: Vec<String>,
    pub uebungen: Vec<TutorUebungZeile>,
    /// Confusable pairs from `wissen::KantenArt::Verwechselbar` where both sides are shaky or new.
    #[serde(default)]
    pub verwechslungen: Vec<String>,
    pub material: Vec<TutorMaterial>,
}

fn thema_von(o: &Objekt) -> Option<Id> {
    o.doc.get_str("thema").and_then(|t| t.trim().parse().ok())
}

fn fach_von(o: &Objekt) -> Option<Id> {
    o.doc.get_str("fach").and_then(|f| f.trim().parse().ok())
}

fn trigramme(wort: &str) -> BTreeSet<String> {
    let zeichen: Vec<char> = wort.chars().collect();
    if zeichen.len() < 3 {
        return BTreeSet::new();
    }
    zeichen
        .windows(3)
        .map(|w| w.iter().collect::<String>())
        .collect()
}

fn trigramm_aehnlichkeit(a: &str, b: &str) -> f64 {
    let ta = trigramme(a);
    let tb = trigramme(b);
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    let gemeinsam = ta.intersection(&tb).count();
    (2 * gemeinsam) as f64 / (ta.len() + tb.len()) as f64
}

fn wort_treffer(frage: &str, wort: &str) -> f64 {
    if inhalte::passt(frage, wort) {
        1.0
    } else {
        let s = trigramm_aehnlichkeit(frage, wort);
        if s >= MIN_TRIGRAMM {
            s
        } else {
            0.0
        }
    }
}

fn fuzzy_anteil(wunsch: &[String], doc: &[String]) -> f64 {
    if wunsch.is_empty() || doc.is_empty() {
        return 0.0;
    }
    let getroffen = wunsch
        .iter()
        .filter(|q| doc.iter().any(|w| wort_treffer(q, w) > 0.0))
        .count();
    getroffen as f64 / wunsch.len() as f64
}

/// BM25 with trigram-backed token matching so typos and inflections still score cleanly.
fn bm25_scores(wunsch: &[String], docs: &[Vec<String>]) -> Vec<f64> {
    if wunsch.is_empty() || docs.is_empty() {
        return vec![0.0; docs.len()];
    }
    let n = docs.len() as f64;
    let avgdl = (docs.iter().map(Vec::len).sum::<usize>() as f64 / n).max(1.0);
    let (k1, b) = (1.2, 0.75);
    let idfs: Vec<f64> = wunsch
        .iter()
        .map(|q| {
            let df = docs
                .iter()
                .filter(|d| d.iter().any(|w| wort_treffer(q, w) > 0.0))
                .count() as f64;
            ((n - df + 0.5) / (df + 0.5) + 1.0).ln()
        })
        .collect();
    docs.iter()
        .map(|doc| {
            if doc.is_empty() {
                return 0.0;
            }
            let dl = doc.len() as f64;
            wunsch
                .iter()
                .zip(&idfs)
                .map(|(q, &idf)| {
                    let tf: f64 = doc.iter().map(|w| wort_treffer(q, w)).sum();
                    if tf <= 0.0 {
                        0.0
                    } else {
                        idf * (tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * dl / avgdl))
                    }
                })
                .sum()
        })
        .collect()
}

/// The topics of the lessons first, then those whose title fits the wish (lexical + BM25/trigram).
fn themen_finden(
    alle: &[Objekt],
    lektionen: &[Objekt],
    gewaehlt: &[Id],
    wunsch: &[String],
) -> Vec<TutorThemaZeile> {
    let mut ids: Vec<Id> = Vec::new();
    for l in lektionen
        .iter()
        .filter(|l| l.id().is_some_and(|i| gewaehlt.contains(&i)))
    {
        if let Some(t) = thema_von(l).filter(|t| !ids.contains(t)) {
            ids.push(t);
        }
    }
    let docs: Vec<Vec<String>> = alle.iter().map(|o| inhalte::woerter(o.titel())).collect();
    let scores = bm25_scores(wunsch, &docs);
    let mut treffer: Vec<(f64, Id)> = alle
        .iter()
        .zip(&docs)
        .zip(scores)
        .filter_map(|((o, doc), bm25)| {
            let anteil = inhalte::anteil(wunsch, o.titel()).max(fuzzy_anteil(wunsch, doc));
            if anteil < MIN_ANTEIL_THEMA {
                return None;
            }
            Some((anteil + bm25, o.id()?))
        })
        .collect();
    treffer.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    for (_, id) in treffer {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids.into_iter()
        .take(MAX_THEMEN)
        .filter_map(|id| {
            let o = alle.iter().find(|o| o.id() == Some(id))?;
            Some(TutorThemaZeile {
                id: id.to_string(),
                titel: o.titel().to_string(),
            })
        })
        .collect()
}

/// The nodes of the topics and lessons, plus direct hits (BM25/trigram + aliases) expanded 1-2 hops
/// backwards along `folgt_aus` premises. Tasks are no statements about the world, they stay out as in the brain.
fn knoten_finden(
    gehirn: &Gehirn,
    themen: &BTreeSet<Id>,
    gewaehlt: &[Id],
    wunsch: &[String],
) -> BTreeSet<Id> {
    let mut ids: BTreeSet<Id> = gewaehlt
        .iter()
        .filter_map(|l| gehirn.lektionen.get(l))
        .flat_map(|l| l.alle_knoten())
        .collect();
    let wissen_knoten: Vec<&crate::gehirn::Knoten> = gehirn
        .knoten
        .values()
        .filter(|k| k.art.as_deref() != Some("aufgabe"))
        .collect();
    let mut direkt: BTreeSet<Id> = BTreeSet::new();
    for k in &wissen_knoten {
        if k.themen.iter().any(|t| themen.contains(t)) {
            ids.insert(k.id);
        }
        let text = format!("{} {}", k.titel, k.aliase.join(" "));
        let alias_treffer = k
            .aliase
            .iter()
            .any(|a| inhalte::anteil(wunsch, a) >= MIN_ANTEIL_THEMA);
        if inhalte::anteil(wunsch, &text) >= MIN_ANTEIL_KNOTEN || alias_treffer {
            direkt.insert(k.id);
        }
    }
    if !wunsch.is_empty() {
        let docs: Vec<Vec<String>> = wissen_knoten
            .iter()
            .map(|k| {
                let text = format!(
                    "{} {} {}",
                    k.titel,
                    k.aliase.join(" "),
                    k.aussage.as_deref().unwrap_or("")
                );
                inhalte::woerter(&text)
            })
            .collect();
        let mut bewertet: Vec<(f64, Id)> = wissen_knoten
            .iter()
            .zip(&docs)
            .zip(bm25_scores(wunsch, &docs))
            .filter(|((_, doc), s)| *s > 0.0 && fuzzy_anteil(wunsch, doc) >= MIN_ANTEIL_KNOTEN)
            .map(|((k, _), s)| (s, k.id))
            .collect();
        bewertet.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        for (_, id) in bewertet.into_iter().take(MAX_SUCH_KNOTEN) {
            direkt.insert(id);
        }
    }
    // 1-2 hop backward expansion along `folgt_aus` premises from directly matched seed nodes,
    // capped so neighbors never crowd out the direct hits.
    if !direkt.is_empty() {
        let mut praemissen: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
        for (von, nach, art) in gehirn.wissen().kanten {
            if art == KantenArt::Folgt {
                praemissen.entry(nach).or_default().push(von);
            }
        }
        let mut hop1: BTreeSet<Id> = BTreeSet::new();
        for id in &direkt {
            if let Some(ps) = praemissen.get(id) {
                hop1.extend(ps.iter().copied().filter(|p| !direkt.contains(p)));
            }
        }
        let mut hop2: BTreeSet<Id> = BTreeSet::new();
        for id in &hop1 {
            if let Some(ps) = praemissen.get(id) {
                hop2.extend(
                    ps.iter()
                        .copied()
                        .filter(|p| !direkt.contains(p) && !hop1.contains(p)),
                );
            }
        }
        ids.extend(direkt);
        ids.extend(hop1.into_iter().chain(hop2).take(MAX_SUCH_KNOTEN));
    }
    ids.retain(|id| {
        gehirn
            .knoten
            .get(id)
            .is_some_and(|k| k.art.as_deref() != Some("aufgabe"))
    });
    ids
}

/// On repeated `Hakt::Verstaendnis`, walks 1-2 hops back along `folgt_aus` from non-sitting session
/// nodes and returns the weakest common non-sitting premise as suspected root-cause gap.
fn wurzelluecke_finden(
    gehirn: &Gehirn,
    stand: &Lernstand,
    ids: &BTreeSet<Id>,
    hakt: &[TutorHaken],
) -> Option<TutorKnotenZeile> {
    let verstaendnis: Vec<&TutorHaken> = hakt
        .iter()
        .filter(|h| h.art == Hakt::Verstaendnis)
        .collect();
    let wiederholt = verstaendnis.len() >= 2 || verstaendnis.iter().any(|h| h.gruende.len() >= 2);
    if !wiederholt {
        return None;
    }
    let unsicher = |id: Id| stand.knoten(id).map_or(Koennen::Kaum, |k| k.koennen) != Koennen::Sitzt;
    let start: Vec<Id> = ids.iter().copied().filter(|id| unsicher(*id)).collect();
    let mut abdeckung: BTreeMap<Id, usize> = BTreeMap::new();
    for s in start {
        let mut erreichbar: BTreeSet<Id> = BTreeSet::new();
        let hop1: Vec<Id> = gehirn
            .knoten
            .get(&s)
            .into_iter()
            .flat_map(|k| k.folgt_aus.iter().flatten().copied())
            .collect();
        for p1 in hop1 {
            if p1 != s && unsicher(p1) {
                erreichbar.insert(p1);
            }
            if let Some(k1) = gehirn.knoten.get(&p1) {
                for p2 in k1.folgt_aus.iter().flatten().copied() {
                    if p2 != s && unsicher(p2) {
                        erreichbar.insert(p2);
                    }
                }
            }
        }
        for p in erreichbar {
            *abdeckung.entry(p).or_default() += 1;
        }
    }
    let staerke = |id: Id| stand.knoten(id).map_or(0.0, |k| k.staerke);
    let (beste, _) = abdeckung.into_iter().max_by(|(a, ca), (b, cb)| {
        ca.cmp(cb)
            .then_with(|| staerke(*b).total_cmp(&staerke(*a)))
            .then_with(|| b.cmp(a))
    })?;
    zeile(gehirn, beste)
}

fn zahl_kurz(x: f64) -> String {
    let r = (x * 1000.0).round() / 1000.0;
    if (r - r.trunc()).abs() < 1e-9 {
        format!("{}", r as i64)
    } else {
        format!("{r}")
    }
}

fn buehne_deltas_lesen(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<Vec<String>> {
    let Some(mut z) = buehne::zustand_frisch(vault, jetzt) else {
        return Ok(Vec::new());
    };
    buehne::verdecke_zurueckgehaltene_lektion(vault, &mut z)?;
    let applets = z.applet.into_iter().chain(z.links.and_then(|l| l.applet));
    let mut out = Vec::new();
    for a in applets {
        if a.deltas.is_empty() {
            continue;
        }
        let teile: Vec<String> = a
            .deltas
            .iter()
            .take(MAX_BUEHNE_DELTAS)
            .map(|d| format!("{} {} → {}", d.name, zahl_kurz(d.von), zahl_kurz(d.nach)))
            .collect();
        out.push(format!("{}: {}", a.key, teile.join(", ")));
    }
    Ok(out)
}

fn zeile(gehirn: &Gehirn, id: Id) -> Option<TutorKnotenZeile> {
    let k = gehirn.knoten.get(&id)?;
    Some(TutorKnotenZeile {
        id: id.to_string(),
        titel: k.titel.clone(),
        aussage: k.aussage.clone(),
    })
}

fn einordnen(bild: &mut TutorGehirnbild, gehirn: &Gehirn, stand: &Lernstand, ids: &BTreeSet<Id>) {
    // Weakest first; "sitzt" stands in the same order, what barely sits is the first to go.
    for id in stand.schwaechste(ids.iter().copied(), usize::MAX) {
        let Some(z) = zeile(gehirn, id) else { continue };
        bild.knoten.push(z.clone());
        let liste = match stand.knoten(id).map_or(Koennen::Kaum, |k| k.koennen) {
            Koennen::Sitzt => &mut bild.sitzt,
            Koennen::Wackelig => &mut bild.wackelig,
            Koennen::Kaum => &mut bild.fehlt,
        };
        if liste.len() < MAX_LISTE {
            liste.push(z);
        }
    }
    let praemissen: BTreeSet<Id> = ids
        .iter()
        .filter_map(|id| gehirn.knoten.get(id))
        .flat_map(|k| k.folgt_aus.iter().flatten().copied())
        .filter(|p| !ids.contains(p))
        .filter(|p| {
            stand
                .knoten(*p)
                .is_some_and(|k| k.koennen != Koennen::Sitzt)
        })
        .collect();
    bild.voraussetzungen = stand
        .schwaechste(praemissen, MAX_LISTE)
        .into_iter()
        .filter_map(|id| zeile(gehirn, id))
        .collect();
    let unsicher = |id: Id| stand.knoten(id).map_or(Koennen::Kaum, |k| k.koennen) != Koennen::Sitzt;
    bild.verwechslungen = gehirn
        .wissen()
        .kanten
        .into_iter()
        .filter(|(a, b, art)| {
            *art == KantenArt::Verwechselbar
                && (ids.contains(a) || ids.contains(b))
                && unsicher(*a)
                && unsicher(*b)
        })
        .filter_map(|(a, b, _)| {
            let ka = gehirn.knoten.get(&a)?;
            let kb = gehirn.knoten.get(&b)?;
            Some(format!("{} ↔ {} (beide noch unsicher)", ka.titel, kb.titel))
        })
        .take(MAX_VERWECHSLUNGEN)
        .collect();
}

fn steuerung_lesen(
    bild: &mut TutorGehirnbild,
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    themen: &BTreeSet<Id>,
) -> Result<()> {
    let lage = steuerung::lage(vault, jetzt, bild.fach.as_deref())?;
    bild.hakt = lage
        .schwaechen
        .iter()
        .filter(|s| themen.contains(&s.thema))
        .take(MAX_HAKEN)
        .map(|s| TutorHaken {
            titel: s.titel.clone(),
            art: s.hakt,
            gruende: s.gruende.clone(),
        })
        .collect();
    // Errors are a habit of the learner, not of a topic. Without a subject they say nothing.
    if bild.fach.is_some() {
        bild.muster = lage.muster.iter().map(|m| m.text.clone()).collect();
    }
    bild.uebungen = lage
        .uebungen
        .iter()
        .filter(|u| u.vorn && u.thema.is_some_and(|t| themen.contains(&t)))
        .take(MAX_UEBUNGEN)
        .map(|u| TutorUebungZeile {
            lektion: u.lektion.to_string(),
            titel: u.titel.clone(),
            warum: u.warum.clone(),
        })
        .collect();
    Ok(())
}

fn bild_titel(b: &Bild, lektion: &str) -> String {
    let text = b.text.trim();
    if text.is_empty() {
        format!("Bild aus {lektion}")
    } else {
        text.lines().next().unwrap_or(text).to_string()
    }
}

/// Applets and images of the learning paths of the session. Tasks stay out, and so does an
/// image that waits for an attempt: it may show the answer.
fn material_finden(
    vault: &Vault,
    alle_themen: &[Objekt],
    lektionen: &[Objekt],
    gewaehlt: &[Id],
    themen: &BTreeSet<Id>,
) -> Vec<TutorMaterial> {
    let katalog = ki::applet_katalog(vault).unwrap_or_default();
    let mut applets: Vec<String> = alle_themen
        .iter()
        .filter(|o| o.id().is_some_and(|i| themen.contains(&i)))
        .filter_map(|o| o.doc.get_str("applet").map(str::to_string))
        .collect();
    let mut bilder = Vec::new();
    for l in lektionen {
        let passt = l.id().is_some_and(|i| gewaehlt.contains(&i))
            || thema_von(l).is_some_and(|t| themen.contains(&t));
        if !passt || l.doc.get_str("rolle").is_some_and(|r| !r.trim().is_empty()) {
            continue;
        }
        applets.extend(l.doc.get_str("applet").map(str::to_string));
        let Some(gelesen) = std::fs::read_to_string(&l.path)
            .ok()
            .and_then(|t| lektion::lade(&t).ok())
        else {
            continue;
        };
        let offen = gelesen
            .einleitung_bilder
            .iter()
            .chain(gelesen.schritte.iter().flat_map(|s| &s.bilder))
            .filter(|b| b.verdeckt_ab.is_none());
        for b in offen {
            bilder.push(TutorMaterial {
                art: "bild".into(),
                ziel: format!("bild:{}", b.pfad),
                titel: bild_titel(b, l.titel()),
            });
        }
    }
    let mut out: Vec<TutorMaterial> = Vec::new();
    for key in applets {
        if let Some(a) = katalog.iter().find(|a| a.key == key) {
            let ziel = format!("applet:{}", a.key);
            if out.len() < MAX_APPLETS && !out.iter().any(|m| m.ziel == ziel) {
                out.push(TutorMaterial {
                    art: "applet".into(),
                    ziel,
                    titel: a.titel.clone(),
                });
            }
        }
    }
    let mut gesehen = 0;
    for b in bilder {
        if gesehen < MAX_BILDER && !out.iter().any(|m| m.ziel == b.ziel) {
            gesehen += 1;
            out.push(b);
        }
    }
    out
}

/// Everything the brain says about a session on `thema` with these lessons.
pub fn gehirnbild(
    vault: &Vault,
    thema: &str,
    gewaehlt: &[Id],
    jetzt: DateTime<FixedOffset>,
) -> Result<TutorGehirnbild> {
    let wunsch = inhalte::woerter(thema);
    let (alle_themen, _) = objekte::list(vault, Typ::Thema)?;
    let (lektionen, _) = objekte::list(vault, Typ::Lektion)?;
    let gehirn = Gehirn::laden(vault)?;
    let mut bild = TutorGehirnbild {
        themen: themen_finden(&alle_themen, &lektionen, gewaehlt, &wunsch),
        ..TutorGehirnbild::default()
    };
    let themen: BTreeSet<Id> = bild
        .themen
        .iter()
        .filter_map(|t| t.id.parse().ok())
        .collect();
    let knoten = knoten_finden(&gehirn, &themen, gewaehlt, &wunsch);
    bild.fach = alle_themen
        .iter()
        .filter(|o| o.id().is_some_and(|i| themen.contains(&i)))
        .find_map(fach_von)
        .or_else(|| knoten.iter().find_map(|k| gehirn.knoten.get(k)?.fach))
        .map(|f| f.to_string());
    let stand = gehirn.lernstand_laden(vault, jetzt)?;
    einordnen(&mut bild, &gehirn, &stand, &knoten);
    // What a lesson names as prerequisite first, by the same rule as before its start, so the
    // start and the tutor show the same list under the same name.
    let mut voraus = Vec::new();
    for l in gewaehlt {
        for v in lernen::unsichere_voraussetzungen(vault, *l, jetzt)? {
            voraus.push(TutorKnotenZeile {
                id: v.knoten,
                titel: v.titel,
                aussage: v.aussage,
            });
        }
    }
    voraus.extend(std::mem::take(&mut bild.voraussetzungen));
    let mut gesehen = BTreeSet::new();
    voraus.retain(|z| gesehen.insert(z.id.clone()));
    voraus.truncate(MAX_LISTE);
    bild.voraussetzungen = voraus;
    steuerung_lesen(&mut bild, vault, jetzt, &themen)?;
    bild.wurzelluecke = wurzelluecke_finden(&gehirn, &stand, &knoten, &bild.hakt);
    bild.buehne_deltas = buehne_deltas_lesen(vault, jetzt)?;
    bild.material = material_finden(vault, &alle_themen, &lektionen, gewaehlt, &themen);
    Ok(bild)
}

fn liste_text(titel: &str, liste: &[TutorKnotenZeile]) -> String {
    if liste.is_empty() {
        return String::new();
    }
    let zeilen: Vec<String> = liste
        .iter()
        .map(|k| match &k.aussage {
            Some(a) if !a.trim().is_empty() => format!("- {}: {}", k.titel, a.trim()),
            _ => format!("- {}", k.titel),
        })
        .collect();
    format!("{titel}:\n{}\n", zeilen.join("\n"))
}

fn sitzt_text(liste: &[TutorKnotenZeile]) -> String {
    if liste.is_empty() {
        return String::new();
    }
    let titel: Vec<&str> = liste.iter().map(|k| k.titel.as_str()).collect();
    format!("Sitzt: {}\n", titel.join(", "))
}

fn kuerze_slot(text: &str, max: usize) -> String {
    if max == 0 || text.is_empty() {
        return String::new();
    }
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut aus = String::new();
    let mut zeichen = 0usize;
    for zeile in text.lines() {
        let n = zeile.chars().count() + 1;
        if zeichen + n > max {
            break;
        }
        aus.push_str(zeile);
        aus.push('\n');
        zeichen += n;
    }
    if !aus.is_empty() {
        return aus;
    }
    // Single line longer than the slot (e.g. compact `Sitzt:` list): cut at char boundary.
    if max >= 2 {
        let mut s: String = text.chars().take(max - 2).collect();
        s.push('…');
        s.push('\n');
        s
    } else {
        text.chars().take(max).collect()
    }
}

/// The section of the context. Empty if the brain knows nothing about this, so a session on
/// something new starts as it always did.
pub(super) fn als_text(b: &TutorGehirnbild) -> String {
    let mut hakt = String::new();
    if !b.hakt.is_empty() {
        hakt.push_str("Hakt:\n");
        for h in &b.hakt {
            let art = match h.art {
                Hakt::Verstaendnis => "Verständnis",
                Hakt::Fluechtigkeit => "Flüchtigkeit",
                Hakt::Offen => "unklar",
            };
            hakt.push_str(&format!("- {} ({art}): {}\n", h.titel, h.gruende.join(" ")));
        }
    }
    if let Some(w) = &b.wurzelluecke {
        match &w.aussage {
            Some(a) if !a.trim().is_empty() => {
                hakt.push_str(&format!(
                    "Vermutete Wurzellücke: {}: {}\n",
                    w.titel,
                    a.trim()
                ));
            }
            _ => hakt.push_str(&format!("Vermutete Wurzellücke: {}\n", w.titel)),
        }
    }
    if !b.buehne_deltas.is_empty() {
        hakt.push_str(&format!(
            "Live-Bühne (jüngste Experimente):\n- {}\n",
            b.buehne_deltas.join("\n- ")
        ));
    }
    let muster = if b.muster.is_empty() {
        String::new()
    } else {
        format!("Fehlermuster:\n- {}\n", b.muster.join("\n- "))
    };
    let mut uebungen = String::new();
    if !b.uebungen.is_empty() {
        uebungen.push_str("Aufgaben, die jetzt dran sind:\n");
        for u in &b.uebungen {
            match &u.warum {
                Some(w) => uebungen.push_str(&format!("- {} ({w})\n", u.titel)),
                None => uebungen.push_str(&format!("- {}\n", u.titel)),
            }
        }
    }
    let verwechslungen = if b.verwechslungen.is_empty() {
        String::new()
    } else {
        format!(
            "Verwechslungsgefahr:\n- {}\n",
            b.verwechslungen.join("\n- ")
        )
    };
    let voraussetzungen = liste_text("Voraussetzungen, die nicht sitzen", &b.voraussetzungen);
    let unsicher = format!(
        "{}{}",
        liste_text("Wackelt", &b.wackelig),
        liste_text("Fehlt noch", &b.fehlt)
    );
    let sitzt = sitzt_text(&b.sitzt);

    let slots = [
        hakt,
        muster,
        uebungen,
        verwechslungen,
        voraussetzungen,
        unsicher,
        sitzt,
    ];
    let mut t = String::new();
    let mut ueberlauf = 0usize;
    for (basis, abschnitt) in SLOT_BUDGETS.into_iter().zip(slots) {
        let verfuegbar = basis + ueberlauf;
        if abschnitt.is_empty() {
            ueberlauf = verfuegbar;
            continue;
        }
        let gepasst = kuerze_slot(&abschnitt, verfuegbar);
        let genutzt = gepasst.chars().count();
        t.push_str(&gepasst);
        ueberlauf = verfuegbar.saturating_sub(genutzt);
    }
    if t.is_empty() {
        return t;
    }
    format!("## Sein Stand aus dem Gehirn (vom Programm berechnet)\n\n{t}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;
    use std::path::PathBuf;

    fn knoten_zeile(nr: usize, lang: &str) -> TutorKnotenZeile {
        TutorKnotenZeile {
            id: format!("K{nr}"),
            titel: format!("Knoten {nr}"),
            aussage: Some(lang.to_string()),
        }
    }

    #[test]
    fn full_gehirnbild_keeps_hakt_muster_uebungen_verwechslungen_and_compacts_sitzt() {
        let lang = "Sehr ausführliche Volltext-Aussage ".repeat(14);
        let bild = TutorGehirnbild {
            wackelig: (1..=6).map(|i| knoten_zeile(i, &lang)).collect(),
            fehlt: (7..=12).map(|i| knoten_zeile(i, &lang)).collect(),
            voraussetzungen: (13..=18).map(|i| knoten_zeile(i, &lang)).collect(),
            sitzt: (19..=24)
                .map(|i| TutorKnotenZeile {
                    id: format!("S{i}"),
                    titel: format!("Sicherer Knoten {i}"),
                    aussage: Some(format!("VOLLTEXT_SITZT_{i} {lang}")),
                })
                .collect(),
            hakt: vec![TutorHaken {
                titel: "Gauß-Satz".into(),
                art: Hakt::Verstaendnis,
                gruende: vec!["Flächennormalenrichtung unklar.".into()],
            }],
            muster: vec!["Vorzeichenfehler bei der Integration.".into()],
            uebungen: vec![TutorUebungZeile {
                lektion: "L1".into(),
                titel: "Blatt 3 Aufgabe 2".into(),
                warum: Some("gestern mit Hilfe".into()),
            }],
            verwechslungen: vec!["Federpendel ↔ Fadenpendel (beide noch unsicher)".into()],
            ..TutorGehirnbild::default()
        };

        let text = als_text(&bild);
        let body = text
            .strip_prefix("## Sein Stand aus dem Gehirn (vom Programm berechnet)\n\n")
            .expect("heading");
        assert!(
            body.chars().count() <= MAX_ZEICHEN,
            "body exceeded MAX_ZEICHEN: {}",
            body.chars().count()
        );

        let pos_hakt = body.find("Hakt:").expect("Hakt must survive");
        let pos_muster = body
            .find("Fehlermuster:")
            .expect("Fehlermuster must survive");
        let pos_aufgaben = body
            .find("Aufgaben, die jetzt dran sind:")
            .expect("Aufgaben must survive");
        let pos_verw = body
            .find("Verwechslungsgefahr:")
            .expect("Verwechslungsgefahr must survive");
        assert!(body.contains("Gauß-Satz"));
        assert!(body.contains("Vorzeichenfehler bei der Integration."));
        assert!(body.contains("Blatt 3 Aufgabe 2"));
        assert!(body.contains("Federpendel ↔ Fadenpendel"));
        assert!(pos_hakt < pos_muster && pos_muster < pos_aufgaben && pos_aufgaben < pos_verw);
        // Sitzt must never carry full-text statements and comes after higher priorities.
        assert!(!body.contains("VOLLTEXT_SITZT_"), "{body}");
        if let Some(pos_sitzt) = body.find("Sitzt:") {
            assert!(pos_verw < pos_sitzt, "Sitzt must come after P0-P5");
        }
    }

    #[test]
    fn verwechselbar_mit_emits_contrast_warning_only_when_both_sides_are_unsure() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id_a: Id = "01M61H2D000000000000000K01".parse().unwrap();
        let id_b: Id = "01M61H2D000000000000000K02".parse().unwrap();
        let id_c: Id = "01M61H2D000000000000000K03".parse().unwrap();
        let objekt = |id: Id, titel: &str, extra: &str| Objekt {
            path: PathBuf::from(format!("{id}.md")),
            doc: frontmatter::parse(&format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\n{extra}\n---\n"
            ))
            .unwrap(),
        };
        let g = Gehirn::aus_objekten(
            &[
                objekt(
                    id_a,
                    "Federpendel",
                    &format!("verwechselbar_mit: [{id_b}, {id_c}]"),
                ),
                objekt(id_b, "Fadenpendel", ""),
                objekt(id_c, "Harmonischer Oszillator", ""),
            ],
            &[],
        );
        // Give id_c enough strong independent evidence so it sits; id_a and id_b remain new/unsure.
        let jetzt = DateTime::parse_from_rfc3339("2026-12-15T12:00:00+01:00").unwrap();
        for tag in 1..=12u32 {
            let mut ev = crate::log::Event::new();
            ev.insert("art".into(), "tutor_beleg".into());
            ev.insert(
                "id".into(),
                format!("01M61H2D00000000000000B{tag:03}").into(),
            );
            ev.insert(
                "sitzung".into(),
                format!("01M61H2D00000000000000S{tag:03}").into(),
            );
            ev.insert(
                "t".into(),
                format!("2026-12-{tag:02}T10:00:00+01:00").into(),
            );
            ev.insert("knoten".into(), serde_json::json!([id_c.to_string()]));
            ev.insert("ergebnis".into(), "richtig".into());
            crate::log::append(&v.path("sitzungen"), "pc", ev).unwrap();
        }
        let stand = g.lernstand_laden(&v, jetzt).unwrap();
        assert_eq!(
            stand.knoten(id_c).map(|k| k.koennen),
            Some(Koennen::Sitzt),
            "id_c should sit"
        );
        let mut bild = TutorGehirnbild::default();
        let ids: BTreeSet<Id> = [id_a].into_iter().collect();
        einordnen(&mut bild, &g, &stand, &ids);

        assert_eq!(bild.verwechslungen.len(), 1, "{:?}", bild.verwechslungen);
        assert!(bild.verwechslungen[0].contains("Federpendel"));
        assert!(bild.verwechslungen[0].contains("Fadenpendel"));
        assert!(!bild.verwechslungen[0].contains("Harmonischer Oszillator"));
        let text = als_text(&bild);
        assert!(text.contains("Verwechslungsgefahr:"), "{text}");
        assert!(text.contains("Federpendel") && text.contains("Fadenpendel"));
    }

    #[test]
    fn backtracking_over_folgt_aus_finds_weakest_common_premise_on_repeated_verstaendnis() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id_w_stark: Id = "01M61H2D000000000000000W01".parse().unwrap();
        let id_w_schwach: Id = "01M61H2D000000000000000W02".parse().unwrap();
        let id_mid: Id = "01M61H2D000000000000000M01".parse().unwrap();
        let id_a: Id = "01M61H2D000000000000000A01".parse().unwrap();
        let id_b: Id = "01M61H2D000000000000000B01".parse().unwrap();
        let id_einzel: Id = "01M61H2D000000000000000E01".parse().unwrap();
        let objekt = |id: Id, titel: &str, extra: &str| Objekt {
            path: PathBuf::from(format!("{id}.md")),
            doc: frontmatter::parse(&format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\n{extra}\n---\n"
            ))
            .unwrap(),
        };
        // A -> [id_mid, id_einzel]; id_mid -> [id_w_schwach, id_w_stark] (2 hops from A)
        // B -> [id_w_schwach, id_w_stark] (1 hop from B)
        // Both A and B reach id_w_schwach and id_w_stark; id_w_schwach is weaker than id_w_stark.
        let g = Gehirn::aus_objekten(
            &[
                objekt(
                    id_w_stark,
                    "Vektoraddition",
                    "aussage: Komponentenweise addieren.",
                ),
                objekt(
                    id_w_schwach,
                    "Skalarprodukt",
                    "aussage: Projektion zweier Vektoren.",
                ),
                objekt(
                    id_mid,
                    "Flächenintegral",
                    &format!("folgt_aus: [[{id_w_schwach}, {id_w_stark}]]"),
                ),
                objekt(id_einzel, "Randkurve", ""),
                objekt(
                    id_a,
                    "Gauß-Satz",
                    &format!("folgt_aus: [[{id_mid}, {id_einzel}]]"),
                ),
                objekt(
                    id_b,
                    "Elektrischer Fluss",
                    &format!("folgt_aus: [[{id_w_schwach}, {id_w_stark}]]"),
                ),
            ],
            &[],
        );
        // Give id_w_stark some partial evidence (still not Sitzt, but stronger than id_w_schwach).
        let jetzt = DateTime::parse_from_rfc3339("2026-12-15T12:00:00+01:00").unwrap();
        let mut ev = crate::log::Event::new();
        ev.insert("art".into(), "tutor_beleg".into());
        ev.insert("id".into(), "01M61H2D00000000000000B099".into());
        ev.insert("sitzung".into(), "01M61H2D00000000000000S099".into());
        ev.insert("t".into(), "2026-12-14T10:00:00+01:00".into());
        ev.insert("knoten".into(), serde_json::json!([id_w_stark.to_string()]));
        ev.insert("ergebnis".into(), "richtig".into());
        crate::log::append(&v.path("sitzungen"), "pc", ev).unwrap();
        let stand = g.lernstand_laden(&v, jetzt).unwrap();

        let ids: BTreeSet<Id> = [id_a, id_b].into_iter().collect();
        let hakt_fluechtig = vec![TutorHaken {
            titel: "Elektrostatik".into(),
            art: Hakt::Fluechtigkeit,
            gruende: vec!["Vorzeichen".into(), "Einheit".into()],
        }];
        assert_eq!(wurzelluecke_finden(&g, &stand, &ids, &hakt_fluechtig), None);

        let hakt_verstaendnis = vec![TutorHaken {
            titel: "Elektrostatik".into(),
            art: Hakt::Verstaendnis,
            gruende: vec!["Modellfehler 1".into(), "Konzeptfehler 2".into()],
        }];
        let wurzel = wurzelluecke_finden(&g, &stand, &ids, &hakt_verstaendnis)
            .expect("must find weakest common premise");
        assert_eq!(wurzel.titel, "Skalarprodukt");

        let bild = TutorGehirnbild {
            hakt: hakt_verstaendnis.clone(),
            wurzelluecke: Some(wurzel),
            ..TutorGehirnbild::default()
        };
        let text = als_text(&bild);
        assert!(
            text.contains("Vermutete Wurzellücke: Skalarprodukt"),
            "{text}"
        );

        // Realistic flow: ids come from `knoten_finden`, which already includes 1-2 hop premises.
        let leer = BTreeSet::new();
        let wunsch = inhalte::woerter("Gauss-Satz");
        let gefunden = knoten_finden(&g, &leer, &[], &wunsch);
        assert!(
            gefunden.contains(&id_a) && gefunden.contains(&id_mid),
            "knoten_finden must include seed and premise: {gefunden:?}"
        );
        let wurzel_echt = wurzelluecke_finden(&g, &stand, &gefunden, &hakt_verstaendnis)
            .expect("must still find root gap when premises are already in ids");
        assert_eq!(wurzel_echt.titel, "Skalarprodukt");
    }

    #[test]
    fn knoten_search_hits_by_alias_trigram_and_graph_expansion() {
        let id_ursprung: Id = "01M61H2D000000000000000C00".parse().unwrap();
        let id_coulomb: Id = "01M61H2D000000000000000C01".parse().unwrap();
        let id_feld: Id = "01M61H2D000000000000000C02".parse().unwrap();
        let id_pot: Id = "01M61H2D000000000000000C03".parse().unwrap();
        let id_folge: Id = "01M61H2D000000000000000C04".parse().unwrap();
        let id_hooke: Id = "01M61H2D000000000000000C05".parse().unwrap();
        let id_verw: Id = "01M61H2D000000000000000C06".parse().unwrap();
        let objekt = |id: Id, titel: &str, extra: &str| Objekt {
            path: PathBuf::from(format!("{id}.md")),
            doc: frontmatter::parse(&format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\n{extra}\n---\n"
            ))
            .unwrap(),
        };
        let g = Gehirn::aus_objekten(
            &[
                objekt(id_ursprung, "Punktladung", "aussage: Grundbegriff."),
                objekt(
                    id_coulomb,
                    "Coulomb-Gesetz",
                    &format!(
                        "aussage: Kraft zwischen Punktladungen.\nfolgt_aus: [[{id_ursprung}]]"
                    ),
                ),
                objekt(
                    id_feld,
                    "Elektrisches Feld",
                    &format!("folgt_aus: [[{id_coulomb}]]"),
                ),
                objekt(
                    id_pot,
                    "Elektrisches Potential",
                    &format!("folgt_aus: [[{id_feld}]]\nverwechselbar: [{id_verw}]"),
                ),
                objekt(id_folge, "Kapazität", &format!("folgt_aus: [[{id_pot}]]")),
                objekt(
                    id_hooke,
                    "Rückstellkraft einer Feder",
                    "aliase: [Hookesches Gesetz, Federgesetz]",
                ),
                objekt(id_verw, "Elektrische Spannung", ""),
            ],
            &[],
        );
        let leer = BTreeSet::new();

        // 1. Alias match without any word from the title
        let alias_wunsch = inhalte::woerter("Hookesches Gesetz");
        let alias_ids = knoten_finden(&g, &leer, &[], &alias_wunsch);
        assert!(
            alias_ids.contains(&id_hooke),
            "alias must hit: {alias_ids:?}"
        );

        // 2. Trigram match (typo "Potenzial") + 1-2 hop backward Folgt expansion (id_feld, id_coulomb),
        //    not 3-hop (id_ursprung), not forward consequence (id_folge), not Verwechselbar (id_verw).
        let typo_wunsch = inhalte::woerter("Potenzial");
        let typo_ids = knoten_finden(&g, &leer, &[], &typo_wunsch);
        assert!(typo_ids.contains(&id_pot), "trigram must hit: {typo_ids:?}");
        assert!(
            typo_ids.contains(&id_feld),
            "1-hop premise must expand: {typo_ids:?}"
        );
        assert!(
            typo_ids.contains(&id_coulomb),
            "2-hop premise must expand: {typo_ids:?}"
        );
        assert!(
            !typo_ids.contains(&id_ursprung),
            "3-hop premise must stay out: {typo_ids:?}"
        );
        assert!(
            !typo_ids.contains(&id_folge),
            "forward consequence must stay out: {typo_ids:?}"
        );
        assert!(
            !typo_ids.contains(&id_verw),
            "verwechselbar neighbor must stay out: {typo_ids:?}"
        );

        // 3. Neighbor expansion is capped at MAX_SUCH_KNOTEN so it never crowds out direct hits.
        let mut viele = Vec::new();
        let mut p_ids = Vec::new();
        for i in 0..10 {
            let pid: Id = format!("01M61H2D000000000000000P{i:02}").parse().unwrap();
            p_ids.push(pid.to_string());
            viele.push(objekt(pid, &format!("Voraussetzung {i}"), ""));
        }
        let id_ziel: Id = "01M61H2D000000000000000Z01".parse().unwrap();
        viele.push(objekt(
            id_ziel,
            "Hauptgesetz",
            &format!("folgt_aus: [[{}]]", p_ids.join(", ")),
        ));
        let g_viel = Gehirn::aus_objekten(&viele, &[]);
        let wunsch_ziel = inhalte::woerter("Hauptgesetz");
        let ziel_ids = knoten_finden(&g_viel, &leer, &[], &wunsch_ziel);
        assert!(ziel_ids.contains(&id_ziel));
        assert!(
            ziel_ids.len() <= 1 + MAX_SUCH_KNOTEN,
            "neighbor expansion must be capped: {}",
            ziel_ids.len()
        );
    }

    #[test]
    fn live_buehne_deltas_appear_in_p0_of_gehirnbild() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-15T12:00:00+01:00").unwrap();
        let mut werte = std::collections::BTreeMap::new();
        werte.insert("m".to_string(), 4.0);
        let z = crate::buehne::Zustand {
            ansicht: "lernen".into(),
            applet: Some(crate::buehne::AppletStand {
                key: "test-feder".into(),
                preset: None,
                werte,
                messwerte: std::collections::BTreeMap::new(),
                deltas: vec![
                    crate::buehne::AppletDelta {
                        name: "m".into(),
                        von: 1.0,
                        nach: 4.0,
                        messung: false,
                    },
                    crate::buehne::AppletDelta {
                        name: "T".into(),
                        von: 2.5,
                        nach: 5.0,
                        messung: true,
                    },
                ],
                t: Some(jetzt.to_rfc3339()),
            }),
            ..crate::buehne::Zustand::default()
        };
        crate::buehne::zustand_schreiben(&v, &z, jetzt).unwrap();

        let bild = gehirnbild(&v, "Federpendel", &[], jetzt).unwrap();
        assert!(!bild.buehne_deltas.is_empty(), "{:?}", bild.buehne_deltas);
        assert!(bild.buehne_deltas[0].contains("test-feder"));
        assert!(bild.buehne_deltas[0].contains("m 1 → 4"));
        let text = als_text(&bild);
        assert!(text.contains("Live-Bühne"), "{text}");
        assert!(text.contains("m 1 → 4"), "{text}");

        // When the open lesson is held back for an untouched exam, deltas must stay hidden.
        let fach_id: Id = "01M61H2CE45YKR6N0PCTWSMM3C".parse().unwrap();
        let lektion_id: Id = "01M61H2CE45YKR6N0PCTWSMM3D".parse().unwrap();
        let pruefung_id: Id = "01M61H2CE45YKR6N0PCTWSMM3E".parse().unwrap();
        let fach_dir = dir.path().join("faecher").join("physik");
        let pruefung_dir = fach_dir.join("pruefungen");
        std::fs::create_dir_all(&pruefung_dir).unwrap();
        std::fs::write(
            fach_dir.join("fach.md"),
            format!("---\nid: {fach_id}\ntyp: fach\nschema: 1\ntitel: Physik\n---\n"),
        )
        .unwrap();
        std::fs::write(
            pruefung_dir.join("p.md"),
            format!(
                "---\nid: {pruefung_id}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{lektion_id}']\n---\n"
            ),
        )
        .unwrap();
        let z_verdeckt = crate::buehne::Zustand {
            lektion: Some(crate::buehne::LektionStelle {
                id: lektion_id.to_string(),
                schritt: Some("s-1".into()),
            }),
            ..z
        };
        crate::buehne::zustand_schreiben(&v, &z_verdeckt, jetzt).unwrap();
        let bild_verdeckt = gehirnbild(&v, "Federpendel", &[], jetzt).unwrap();
        assert!(
            bild_verdeckt.buehne_deltas.is_empty(),
            "held-back lesson must hide live deltas: {:?}",
            bild_verdeckt.buehne_deltas
        );
        assert!(!als_text(&bild_verdeckt).contains("m 1 → 4"));
    }

    #[test]
    fn single_shared_word_does_not_match_unrelated_topic_or_node() {
        let id_t_fehler: Id = "01M61H2D000000000000000T01".parse().unwrap();
        let id_t_pendel: Id = "01M61H2D000000000000000T02".parse().unwrap();
        let id_k_fehler: Id = "01M61H2D000000000000000K01".parse().unwrap();
        let id_k_pendel: Id = "01M61H2D000000000000000K02".parse().unwrap();
        let objekt = |id: Id, typ: &str, titel: &str| Objekt {
            path: PathBuf::from(format!("{id}.md")),
            doc: frontmatter::parse(&format!(
                "---\nid: {id}\ntyp: {typ}\nschema: 1\ntitel: {titel}\n---\n"
            ))
            .unwrap(),
        };
        let themen_alle = vec![
            objekt(id_t_fehler, "thema", "Fehlerrechnung"),
            objekt(id_t_pendel, "thema", "Fadenpendel Herleitung"),
        ];
        let wunsch = inhalte::woerter("Fehler in der Fadenpendel-Herleitung");
        let treffer = themen_finden(&themen_alle, &[], &[], &wunsch);
        assert!(
            treffer.iter().any(|t| t.id == id_t_pendel.to_string()),
            "matching topic must hit: {treffer:?}"
        );
        assert!(
            !treffer.iter().any(|t| t.id == id_t_fehler.to_string()),
            "topic with only 1/3 shared word must stay out: {treffer:?}"
        );

        let g = Gehirn::aus_objekten(
            &[
                objekt(id_k_fehler, "knoten", "Fehlerrechnung Grundlagen"),
                objekt(id_k_pendel, "knoten", "Fadenpendel Herleitung"),
            ],
            &[],
        );
        let leer = BTreeSet::new();
        let k_ids = knoten_finden(&g, &leer, &[], &wunsch);
        assert!(k_ids.contains(&id_k_pendel), "{k_ids:?}");
        assert!(
            !k_ids.contains(&id_k_fehler),
            "node with only 1/3 shared word must stay out: {k_ids:?}"
        );
    }
}
