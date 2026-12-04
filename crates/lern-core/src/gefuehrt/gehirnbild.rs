//! What the brain says about a session, worked out by the code: which topics and nodes it
//! concerns, what sits, what is shaky, what is missing, what stumbles and which applets and
//! images of the vault fit. The model gets this as finished data and only talks about it.
//!
//! Everything comes from `gehirn::lernstand` and `steuerung`, read fresh and never stored
//! (FORMAT.md, rule 7). A session on something outside of any subject simply finds nothing,
//! and neither an exam nor a date is needed anywhere here.

use std::collections::BTreeSet;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;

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
const MAX_APPLETS: usize = 4;
const MAX_BILDER: usize = 6;
/// A title fits when half of the words of the wish are found in it.
const MIN_ANTEIL_THEMA: f64 = 0.5;
/// A node is one sentence, so more of the wish has to be in it.
const MIN_ANTEIL_KNOTEN: f64 = 0.6;
/// The section as a whole. The weakest stand first in every list, so a cut costs what sits best.
const MAX_ZEICHEN: usize = 3000;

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
    /// Errors that keep coming back, with the advice that fits.
    pub muster: Vec<String>,
    pub uebungen: Vec<TutorUebungZeile>,
    pub material: Vec<TutorMaterial>,
}

fn thema_von(o: &Objekt) -> Option<Id> {
    o.doc.get_str("thema").and_then(|t| t.trim().parse().ok())
}

fn fach_von(o: &Objekt) -> Option<Id> {
    o.doc.get_str("fach").and_then(|f| f.trim().parse().ok())
}

/// The topics of the lessons first, then those whose title fits the wish.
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
    let mut treffer: Vec<(f64, Id)> = alle
        .iter()
        .filter_map(|o| {
            let punkte = inhalte::anteil(wunsch, o.titel());
            (punkte >= MIN_ANTEIL_THEMA).then_some((punkte, o.id()?))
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

/// The nodes of the topics and lessons, and those the wish names itself. Tasks are no statements
/// about the world, they stay out as in the brain.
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
    for k in gehirn.knoten.values() {
        let text = format!("{} {}", k.titel, k.aliase.join(" "));
        if k.themen.iter().any(|t| themen.contains(t))
            || inhalte::anteil(wunsch, &text) >= MIN_ANTEIL_KNOTEN
        {
            ids.insert(k.id);
        }
    }
    ids.retain(|id| {
        gehirn
            .knoten
            .get(id)
            .is_some_and(|k| k.art.as_deref() != Some("aufgabe"))
    });
    ids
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
    einordnen(
        &mut bild,
        &gehirn,
        &gehirn.lernstand_laden(vault, jetzt)?,
        &knoten,
    );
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

/// The section of the context. Empty if the brain knows nothing about this, so a session on
/// something new starts as it always did.
pub(super) fn als_text(b: &TutorGehirnbild) -> String {
    let mut t = String::new();
    t.push_str(&liste_text("Wackelt", &b.wackelig));
    t.push_str(&liste_text("Fehlt noch", &b.fehlt));
    t.push_str(&liste_text(
        "Voraussetzungen, die nicht sitzen",
        &b.voraussetzungen,
    ));
    t.push_str(&liste_text("Sitzt", &b.sitzt));
    if !b.hakt.is_empty() {
        t.push_str("Hakt:\n");
        for h in &b.hakt {
            let art = match h.art {
                Hakt::Verstaendnis => "Verständnis",
                Hakt::Fluechtigkeit => "Flüchtigkeit",
                Hakt::Offen => "unklar",
            };
            t.push_str(&format!("- {} ({art}): {}\n", h.titel, h.gruende.join(" ")));
        }
    }
    if !b.muster.is_empty() {
        t.push_str(&format!("Fehlermuster:\n- {}\n", b.muster.join("\n- ")));
    }
    if !b.uebungen.is_empty() {
        t.push_str("Aufgaben, die jetzt dran sind:\n");
        for u in &b.uebungen {
            match &u.warum {
                Some(w) => t.push_str(&format!("- {} ({w})\n", u.titel)),
                None => t.push_str(&format!("- {}\n", u.titel)),
            }
        }
    }
    if t.is_empty() {
        return t;
    }
    if let Some((bis, _)) = t.char_indices().nth(MAX_ZEICHEN) {
        t.truncate(bis);
    }
    format!("## Sein Stand aus dem Gehirn (vom Programm berechnet)\n\n{t}")
}
