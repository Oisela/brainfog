//! Pre-lesson table for the tutor (`docs/versionen/v0.8.md`, "Tabelle für den Tutor").
//!
//! Given a topic the learner wants to study, returns at most [`MAX_TABELLE`] (8) rows classified
//! as `kann_er` / `nachfragen` / `weiss_er_nicht` using [`super::handlung::handlung`], together
//! with "Anfang allein x von y" and the one-line "Was bei dir wirkt" hint. Pure calculation from
//! the brain and logs; the tutor reads no logs and no files for it.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;

use super::handlung::{self, Handlung};
use super::lernstand::{Gewissheit, KnotenStand, Lernstand};
use super::Gehirn;
use crate::error::Result;
use crate::steuerung::{self, Hakt};
use crate::{Id, Vault};

/// At most this many rows in the tutor's pre-lesson table.
pub const MAX_TABELLE: usize = 8;

/// What the tutor does with one statement before starting a lesson.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorUrteil.ts"))]
pub enum TutorUrteil {
    KannEr,
    Nachfragen,
    WeissErNicht,
}

/// One row of the tutor's pre-lesson table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorZeile.ts"))]
pub struct TutorZeile {
    pub knoten: Id,
    pub titel: String,
    /// `kann_er`, `nachfragen`, or `weiss_er_nicht`.
    pub status: TutorUrteil,
    /// `true` if this statement is a prerequisite (`folgt_aus`) from outside the topic.
    pub voraussetzung: bool,
    /// Short German reason, e.g. `"sitzt (3 Belege)"`, `"zuletzt vor 21 Tagen"`, `"noch kein Beleg"`.
    pub grund: String,
}

/// The pre-lesson summary for one topic: up to 8 rows, "Anfang allein x von y", and "Was bei dir wirkt".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "TutorTabelle.ts"))]
pub struct TutorTabelle {
    pub thema: Id,
    pub thema_titel: Option<String>,
    /// At most [`MAX_TABELLE`] rows, foundations and prerequisites before conclusions.
    pub zeilen: Vec<TutorZeile>,
    /// Total candidate statements before capping at [`MAX_TABELLE`].
    pub gesamt_knoten: u32,
    pub anfang_allein: u32,
    pub anfang_gesamt: u32,
    /// Formatted `"Anfang allein x von y"`.
    pub anfang_text: String,
    /// One-line hint on which `erklaerart` worked (topic first, else overall). A hint, not proof.
    pub was_wirkt: Option<String>,
    /// KW8: where it caught before on this topic (his questions on side tiles, redrawn tiles),
    /// from the logs of the whiteboards, at most three, newest first. Set by [`tabelle`], not by
    /// [`tabelle_aus`], which has no vault.
    pub hakte: Option<String>,
    /// KW9: tiles of earlier lessons on this topic that solved something (a check question about
    /// them answered right, a good feedback), from the logs of the whiteboards. Set by [`tabelle`].
    pub wirkt_kacheln: Option<String>,
    /// KW9: up to three of them as the call of `kachel_hole` that lays one beside the current tile.
    pub holen: Option<String>,
    /// KW13: when the topic caught (`hakte`), the earliest statement along `folgt_aus` that does
    /// not sit yet, with the tile to fetch for its topic if one solved something. Set by
    /// [`tabelle`]. No chain, no line.
    pub ursache: Option<String>,
}

fn urteil(k: &KnotenStand, verstaendnis: bool) -> TutorUrteil {
    match handlung::handlung(k, true, verstaendnis, false) {
        Handlung::InRuhe => TutorUrteil::KannEr,
        Handlung::Nachpruefen | Handlung::Ueben => TutorUrteil::Nachfragen,
        Handlung::Erklaeren => TutorUrteil::WeissErNicht,
    }
}

fn grund_text(status: TutorUrteil, k: &KnotenStand, heute: NaiveDate) -> String {
    let belege_wort = |n: u32| {
        if n == 1 {
            "1 Beleg".to_string()
        } else {
            format!("{n} Belege")
        }
    };
    match status {
        TutorUrteil::KannEr => format!("sitzt ({})", belege_wort(k.belege)),
        TutorUrteil::Nachfragen => {
            if let Some(tag) = k.zuletzt {
                let tage = (heute - tag).num_days();
                if tage >= 14 || k.gewissheit == Gewissheit::Unbekannt {
                    return format!("zuletzt vor {tage} Tagen");
                }
            }
            if k.belege > 0 {
                format!("unsicher ({})", belege_wort(k.belege))
            } else {
                "unsicher".to_string()
            }
        }
        TutorUrteil::WeissErNicht => {
            if !k.echt || k.belege == 0 {
                "noch kein Beleg".to_string()
            } else {
                format!("bisher nicht sicher ({})", belege_wort(k.belege))
            }
        }
    }
}

/// The status of a statement for the tutor, from the state and the topics he does not understand.
fn status_fn<'a>(
    gehirn: &'a Gehirn,
    stand: &'a Lernstand,
    verstaendnis: &'a BTreeSet<Id>,
) -> impl Fn(Id) -> TutorUrteil + 'a {
    move |id| {
        let Some(ks) = stand.knoten(id) else {
            return TutorUrteil::WeissErNicht;
        };
        let verst = gehirn
            .knoten
            .get(&id)
            .is_some_and(|k| k.themen.iter().any(|t| verstaendnis.contains(t)));
        urteil(ks, verst)
    }
}

/// The statements of `thema` (`false`) and their premises (`true`), transitively through every
/// premise that does not sit yet (mirrors `handlung::nachpruefen_aus`).
fn kandidaten(
    gehirn: &Gehirn,
    status_von: &impl Fn(Id) -> TutorUrteil,
    thema: Id,
) -> BTreeMap<Id, bool> {
    let mut kandidaten: BTreeMap<Id, bool> = BTreeMap::new();
    for k in gehirn.knoten.values() {
        if k.ist_wissen() && k.themen.contains(&thema) {
            kandidaten.insert(k.id, false);
        }
    }
    let mut offen: Vec<Id> = kandidaten.keys().copied().collect();
    while let Some(id) = offen.pop() {
        let Some(k) = gehirn.knoten.get(&id) else {
            continue;
        };
        let ist_direkt = kandidaten.get(&id) == Some(&false);
        if !ist_direkt && status_von(id) == TutorUrteil::KannEr {
            continue;
        }
        for p in k.folgt_aus.iter().flatten().copied() {
            if gehirn.knoten.get(&p).is_some_and(|n| n.ist_wissen()) && !kandidaten.contains_key(&p)
            {
                kandidaten.insert(p, true);
                offen.push(p);
            }
        }
    }
    kandidaten
}

/// KW13: the earliest premise of `thema` along `folgt_aus` that does not sit (lowest depth, then
/// the weaker, then by id), as its id, title, reason and topics. `None` without such a chain.
pub fn ursache_aus(
    gehirn: &Gehirn,
    stand: &Lernstand,
    verstaendnis: &BTreeSet<Id>,
    heute: NaiveDate,
    thema: Id,
) -> Option<(String, String, Vec<Id>)> {
    let status_von = status_fn(gehirn, stand, verstaendnis);
    let leer = KnotenStand::default();
    let (id, status) = kandidaten(gehirn, &status_von, thema)
        .into_iter()
        .filter(|(_, vor)| *vor)
        .map(|(id, _)| (id, status_von(id)))
        .filter(|(_, u)| *u != TutorUrteil::KannEr)
        .min_by(|(a, _), (b, _)| {
            let tiefe = |i: &Id| gehirn.tiefe.get(i).copied().unwrap_or(0);
            let staerke = |i: &Id| stand.knoten(*i).map_or(0.0, |k| k.staerke);
            tiefe(a)
                .cmp(&tiefe(b))
                .then_with(|| staerke(a).total_cmp(&staerke(b)))
                .then_with(|| a.cmp(b))
        })?;
    let k = gehirn.knoten.get(&id)?;
    let grund = grund_text(status, stand.knoten(id).unwrap_or(&leer), heute);
    Some((k.titel.clone(), grund, k.themen.to_vec()))
}

/// Computes the pre-lesson table for `thema` from an already loaded brain and state. Pure.
pub fn tabelle_aus(
    gehirn: &Gehirn,
    stand: &Lernstand,
    verstaendnis: &BTreeSet<Id>,
    heute: NaiveDate,
    thema: Id,
    thema_titel: Option<String>,
) -> TutorTabelle {
    let status_von = status_fn(gehirn, stand, verstaendnis);
    let kandidaten = kandidaten(gehirn, &status_von, thema);

    let gesamt_knoten = u32::try_from(kandidaten.len()).unwrap_or(u32::MAX);
    let leer = KnotenStand::default();
    let mut gewaehlt: Vec<(Id, bool, TutorUrteil, f64)> = kandidaten
        .into_iter()
        .map(|(id, vor)| {
            let ks = stand.knoten(id).unwrap_or(&leer);
            (id, vor, status_von(id), ks.staerke)
        })
        .collect();

    if gewaehlt.len() > MAX_TABELLE {
        let rang = |u: TutorUrteil| match u {
            TutorUrteil::Nachfragen => 0u8,
            TutorUrteil::WeissErNicht => 1u8,
            TutorUrteil::KannEr => 2u8,
        };
        gewaehlt.sort_by(|a, b| {
            rang(a.2)
                .cmp(&rang(b.2))
                .then_with(|| match a.2 {
                    // Shaky or missing prerequisites are most urgent; among known ones, topic nodes first.
                    TutorUrteil::KannEr => a.1.cmp(&b.1),
                    _ => b.1.cmp(&a.1),
                })
                .then_with(|| a.3.total_cmp(&b.3))
                .then_with(|| a.0.cmp(&b.0))
        });
        gewaehlt.truncate(MAX_TABELLE);
    }

    // Display order: foundations and prerequisites before conclusions.
    gewaehlt.sort_by_key(|(id, vor, _, _)| (gehirn.tiefe.get(id).copied().unwrap_or(0), !vor, *id));

    let zeilen = gewaehlt
        .into_iter()
        .map(|(id, voraussetzung, status, _)| {
            let ks = stand.knoten(id).unwrap_or(&leer);
            let titel = gehirn
                .knoten
                .get(&id)
                .map(|k| k.titel.clone())
                .unwrap_or_default();
            TutorZeile {
                knoten: id,
                titel,
                status,
                voraussetzung,
                grund: grund_text(status, ks, heute),
            }
        })
        .collect();

    let thema_stand = stand.thema(thema);
    let (anfang_allein, anfang_gesamt) = thema_stand
        .map(|t| (t.anfang.allein, t.anfang.gesamt))
        .unwrap_or((0, 0));
    let anfang_text = format!("Anfang allein {anfang_allein} von {anfang_gesamt}");
    let was_wirkt = thema_stand
        .and_then(|t| t.wirkt.zeile.clone())
        .or_else(|| stand.wirkt_gesamt.zeile_gesamt());

    TutorTabelle {
        thema,
        thema_titel,
        zeilen,
        gesamt_knoten,
        anfang_allein,
        anfang_gesamt,
        anfang_text,
        was_wirkt,
        hakte: None,
        wirkt_kacheln: None,
        holen: None,
        ursache: None,
    }
}

/// Loads brain, state, and steering once and computes [`tabelle_aus`] for `thema`.
pub fn tabelle(
    vault: &Vault,
    jetzt: DateTime<FixedOffset>,
    thema: Id,
    thema_titel: Option<String>,
) -> Result<TutorTabelle> {
    let g = Gehirn::laden(vault)?;
    let stand = g.lernstand_laden(vault, jetzt)?;
    let verstaendnis: BTreeSet<Id> = steuerung::lage(vault, jetzt, None)?
        .schwaechen
        .into_iter()
        .filter(|s| s.hakt == Hakt::Verstaendnis)
        .map(|s| s.thema)
        .collect();
    let mut tab = tabelle_aus(
        &g,
        &stand,
        &verstaendnis,
        jetzt.date_naive(),
        thema,
        thema_titel,
    );
    tab.hakte = crate::lehrhinweise::hakte_zeile(vault, &thema.to_string());
    // KW13: only where it caught, the earliest weak premise is the likely cause.
    if tab.hakte.is_some() {
        tab.ursache = ursache_aus(&g, &stand, &verstaendnis, jetzt.date_naive(), thema).map(
            |(titel, grund, themen)| {
                let holen = themen.iter().find_map(|t| {
                    let (_, h) = crate::bretter::wirkt::zeilen(vault, &t.to_string())?;
                    h.split("; ").next().map(str::to_string)
                });
                match holen {
                    Some(h) => format!("{titel} ({grund}). Kachel zum Holen: {h}"),
                    None => format!("{titel} ({grund})"),
                }
            },
        );
    }
    if let Some((wirkt, holen)) = crate::bretter::wirkt::zeilen(vault, &thema.to_string()) {
        tab.wirkt_kacheln = Some(wirkt);
        tab.holen = Some(holen);
    }
    Ok(tab)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;
    use crate::gehirn::lernstand::{Eingaben, KarteKurz};
    use crate::objekte::Objekt;
    use serde_json::{json, Value};
    use std::path::PathBuf;

    const T_VOR: &str = "01M61H2D000000000000000T01";
    const T_NEU: &str = "01M61H2D000000000000000T02";
    const T_SOLO: &str = "01M61H2D000000000000000T03";

    fn kid(n: u8) -> Id {
        format!("01M61H2D00000000000000K{n:03}").parse().unwrap()
    }

    fn knoten_obj(id: Id, titel: &str, thema: &str, folgt_aus: &[Id]) -> Objekt {
        let mut yaml = format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: begriff\nthemen: [{thema}]\n");
        if !folgt_aus.is_empty() {
            let liste: Vec<String> = folgt_aus.iter().map(Id::to_string).collect();
            yaml.push_str(&format!("folgt_aus: [[{}]]\n", liste.join(", ")));
        }
        yaml.push_str("---\n");
        Objekt {
            path: PathBuf::from(format!("knoten/{id}.md")),
            doc: frontmatter::parse(&yaml).unwrap(),
        }
    }

    fn ev(v: Value) -> crate::log::Event {
        match v {
            Value::Object(m) => m,
            _ => panic!("expected object"),
        }
    }

    fn jetzt(d: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&format!("{d}T12:00:00+01:00")).unwrap()
    }

    #[test]
    fn classifies_prerequisites_and_topic_nodes_with_anfang_and_wirkt() {
        let k_brech = kid(1);
        let k_brenn = kid(2);
        let k_linse = kid(3);
        let g = Gehirn::aus_objekten(
            &[
                knoten_obj(k_brech, "Brechungsgesetz", T_VOR, &[]),
                knoten_obj(k_brenn, "Brennweite", T_VOR, &[]),
                knoten_obj(k_linse, "Linsengleichung", T_NEU, &[k_brech, k_brenn]),
            ],
            &[],
        );
        // k_brech: 3 fresh clean days -> Belegt + Hoch -> KannEr
        // k_brenn: 1 clean day 21 days ago -> Unsicher + Hoch -> Nachfragen
        // k_linse: no evidence -> WeissErNicht
        let reviews = vec![
            ev(
                json!({"art": "review", "karte": k_brech.to_string(), "note": 4, "t": "2026-11-18T10:00:00+01:00"}),
            ),
            ev(
                json!({"art": "review", "karte": k_brech.to_string(), "note": 4, "t": "2026-11-19T10:00:00+01:00"}),
            ),
            ev(
                json!({"art": "review", "karte": k_brech.to_string(), "note": 4, "t": "2026-11-20T10:00:00+01:00"}),
            ),
            ev(
                json!({"art": "review", "karte": k_brenn.to_string(), "note": 4, "t": "2026-10-30T10:00:00+01:00"}),
            ),
        ];
        // wb_ansatz for T_NEU: 2 alone, 1 with help -> "Anfang allein 2 von 3"
        // wb_block + kontrollfrage + thumb for T_NEU -> "Rechnen" works
        let sitzungen = vec![
            ev(
                json!({"art": "wb_ansatz", "brett": "B1", "plan": "P1", "schritt": 0, "urteil": "allein", "hilfe": 0, "thema": T_NEU, "t": "2026-11-19T10:00:00+01:00"}),
            ),
            ev(
                json!({"art": "wb_ansatz", "brett": "B1", "plan": "P1", "schritt": 1, "urteil": "allein", "hilfe": 0, "thema": T_NEU, "t": "2026-11-19T10:05:00+01:00"}),
            ),
            ev(
                json!({"art": "wb_ansatz", "brett": "B1", "plan": "P1", "schritt": 2, "urteil": "nach_hilfe", "hilfe": 1, "thema": T_NEU, "t": "2026-11-19T10:10:00+01:00"}),
            ),
            ev(
                json!({"art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"], "erklaerart": "rechnen", "thema": T_NEU, "t": "2026-11-19T10:11:00+01:00"}),
            ),
            ev(
                json!({"art": "wb_frage", "brett": "B1", "frage": "F1", "form": "kontrollfrage", "t": "2026-11-19T10:12:00+01:00"}),
            ),
            ev(
                json!({"art": "wb_frage_beantwortet", "brett": "B1", "frage": "F1", "richtig": true, "t": "2026-11-19T10:13:00+01:00"}),
            ),
        ];
        let karten: BTreeMap<Id, KarteKurz> = BTreeMap::new();
        let bestaetigt = BTreeMap::new();
        let eingaben = Eingaben {
            reviews: &reviews,
            sitzungen: &sitzungen,
            fortschritt: &[],
            pruefungen: &[],
            karten: &karten,
            bestaetigt: &bestaetigt,
        };
        let heute = jetzt("2026-11-20");
        let stand = g.lernstand_aus(&eingaben, heute);
        let tab = tabelle_aus(
            &g,
            &stand,
            &BTreeSet::new(),
            heute.date_naive(),
            T_NEU.parse().unwrap(),
            Some("Abbildung durch Linsen".into()),
        );

        assert_eq!(tab.zeilen.len(), 3);
        assert_eq!(tab.gesamt_knoten, 3);
        // Prerequisites (depth 0) come before the topic statement (depth 1).
        assert_eq!(tab.zeilen[0].titel, "Brechungsgesetz");
        assert_eq!(tab.zeilen[0].status, TutorUrteil::KannEr);
        assert!(tab.zeilen[0].voraussetzung);
        assert_eq!(tab.zeilen[1].titel, "Brennweite");
        assert_eq!(tab.zeilen[1].status, TutorUrteil::Nachfragen);
        assert!(tab.zeilen[1].voraussetzung);
        assert!(
            tab.zeilen[1].grund.contains("21 Tagen"),
            "{}",
            tab.zeilen[1].grund
        );
        assert_eq!(tab.zeilen[2].titel, "Linsengleichung");
        assert_eq!(tab.zeilen[2].status, TutorUrteil::WeissErNicht);
        assert!(!tab.zeilen[2].voraussetzung);
        assert_eq!(tab.anfang_allein, 2);
        assert_eq!(tab.anfang_gesamt, 3);
        assert_eq!(tab.anfang_text, "Anfang allein 2 von 3");
        assert!(tab
            .was_wirkt
            .as_deref()
            .unwrap()
            .contains("Rechnen (1/1 allein)"));
    }

    /// KW13: along `folgt_aus` of three statements the earliest one that does not sit is the
    /// likely cause; when it sits the next one up is; without a chain there is none.
    #[test]
    fn the_likely_cause_is_the_earliest_premise_that_does_not_sit() {
        let (a, b, c, solo) = (kid(1), kid(2), kid(3), kid(4));
        let g = Gehirn::aus_objekten(
            &[
                knoten_obj(a, "Grundgesetz", T_VOR, &[]),
                knoten_obj(b, "Zwischenschritt", T_VOR, &[a]),
                knoten_obj(c, "Folgerung", T_NEU, &[b]),
                knoten_obj(solo, "Einzelaussage", T_SOLO, &[]),
            ],
            &[],
        );
        let sitzt = |k: Id| {
            ["2026-11-18", "2026-11-19", "2026-11-20"].map(|d| {
                ev(json!({"art": "review", "karte": k.to_string(), "note": 4,
                    "t": format!("{d}T10:00:00+01:00")}))
            })
        };
        let ursache = |reviews: &[crate::log::Event], thema: &str| {
            let karten: BTreeMap<Id, KarteKurz> = BTreeMap::new();
            let bestaetigt = BTreeMap::new();
            let eingaben = Eingaben {
                reviews,
                sitzungen: &[],
                fortschritt: &[],
                pruefungen: &[],
                karten: &karten,
                bestaetigt: &bestaetigt,
            };
            let heute = jetzt("2026-11-20");
            let stand = g.lernstand_aus(&eingaben, heute);
            ursache_aus(
                &g,
                &stand,
                &BTreeSet::new(),
                heute.date_naive(),
                thema.parse().unwrap(),
            )
        };
        // Nothing sits: the foundation, two steps back.
        let u = ursache(&[], T_NEU).unwrap();
        assert_eq!(
            (u.0.as_str(), u.1.as_str()),
            ("Grundgesetz", "noch kein Beleg")
        );
        // The foundation sits: the step between is the cause.
        let r: Vec<_> = sitzt(a).into();
        assert_eq!(ursache(&r, T_NEU).unwrap().0, "Zwischenschritt");
        // Both sit: no premise is open, so no line.
        let r: Vec<_> = sitzt(a).into_iter().chain(sitzt(b)).collect();
        assert_eq!(ursache(&r, T_NEU), None);
        // A topic without premises has no chain.
        assert_eq!(ursache(&[], T_SOLO), None);
    }

    #[test]
    fn caps_at_eight_rows_and_keeps_urgent_ones() {
        let mut objs = Vec::new();
        let mut reviews = Vec::new();
        // 10 nodes in T_NEU: 6 known (KannEr), 2 shaky (Nachfragen), 2 unknown (WeissErNicht).
        for i in 1..=10u8 {
            let id = kid(i);
            objs.push(knoten_obj(id, &format!("K{i}"), T_NEU, &[]));
            if i <= 6 {
                for d in ["2026-11-18", "2026-11-19", "2026-11-20"] {
                    reviews.push(ev(json!({"art": "review", "karte": id.to_string(), "note": 4, "t": format!("{d}T10:00:00+01:00")})));
                }
            } else if i <= 8 {
                reviews.push(ev(json!({"art": "review", "karte": id.to_string(), "note": 4, "t": "2026-10-30T10:00:00+01:00"})));
            }
        }
        let g = Gehirn::aus_objekten(&objs, &[]);
        let karten = BTreeMap::new();
        let bestaetigt = BTreeMap::new();
        let eingaben = Eingaben {
            reviews: &reviews,
            sitzungen: &[],
            fortschritt: &[],
            pruefungen: &[],
            karten: &karten,
            bestaetigt: &bestaetigt,
        };
        let heute = jetzt("2026-11-20");
        let stand = g.lernstand_aus(&eingaben, heute);
        let tab = tabelle_aus(
            &g,
            &stand,
            &BTreeSet::new(),
            heute.date_naive(),
            T_NEU.parse().unwrap(),
            None,
        );

        assert_eq!(tab.gesamt_knoten, 10);
        assert_eq!(tab.zeilen.len(), MAX_TABELLE);
        // All 2 Nachfragen and all 2 WeissErNicht must survive the cap; 4 of the 6 KannEr fill the rest.
        assert_eq!(
            tab.zeilen
                .iter()
                .filter(|z| z.status == TutorUrteil::Nachfragen)
                .count(),
            2
        );
        assert_eq!(
            tab.zeilen
                .iter()
                .filter(|z| z.status == TutorUrteil::WeissErNicht)
                .count(),
            2
        );
        assert_eq!(
            tab.zeilen
                .iter()
                .filter(|z| z.status == TutorUrteil::KannEr)
                .count(),
            4
        );
    }
}
