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
/// A title fits when half of the words of the wish are found in it.
const MIN_ANTEIL_THEMA: f64 = 0.5;
/// A node is one sentence, so more of the wish has to be in it.
const MIN_ANTEIL_KNOTEN: f64 = 0.6;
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
}
