//! Weekly load and before/after comparison of a written plan (`docs/versionen/v0.8.20.md`, K1).
//! Pure computation on [`Plan`] values: no I/O, no logs, used by proposals, tutor, bridge and UI.

use std::collections::{BTreeSet, HashMap, HashSet};

use chrono::{Duration, NaiveDate};
use serde::Serialize;

use super::{FachWoche, Plan, Posten, Tagesart, Woche};
use crate::Id;

/// How full a week is relative to its available learning days.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuslastungsLage {
    /// No available learning days and nothing planned (e.g. a holiday week).
    Frei,
    /// Planned learning days are strictly less than available learning days.
    Puffer,
    /// Planned learning days equal available learning days (> 0): full, no buffer.
    Voll,
    /// Planned learning days exceed available learning days.
    Ueberbucht,
}

/// Planned learning days and posten of one subject (in a week or across the whole plan).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FachAnteil {
    pub fach: Id,
    pub lerntage: f64,
    pub posten: usize,
}

/// Capacity vs. planned learning days of one week.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WochenAuslastung {
    pub ab: NaiveDate,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    /// Available learning days from the week's `tage`.
    pub verfuegbar: f64,
    /// Sum of planned `lerntage` across all subjects in this week.
    pub verplant: f64,
    /// Free learning days left (`(verfuegbar - verplant).max(0.0)`).
    pub puffer: f64,
    /// Learning days over capacity (`(verplant - verfuegbar).max(0.0)`).
    pub zu_viel: f64,
    pub lage: AuslastungsLage,
    pub faecher: Vec<FachAnteil>,
}

/// Weekly load and totals of a whole plan.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlanAuslastung {
    pub wochen: Vec<WochenAuslastung>,
    pub verfuegbar: f64,
    pub verplant: f64,
    pub puffer: f64,
    pub zu_viel: f64,
    pub ueberbuchte_wochen: usize,
    pub je_fach: Vec<FachAnteil>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WochenAenderung {
    Neu,
    Geaendert,
    Entfernt,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TagAenderung {
    pub tag: NaiveDate,
    pub vorher: Tagesart,
    pub nachher: Tagesart,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FachDelta {
    pub fach: Id,
    pub vorher: f64,
    pub nachher: f64,
    pub delta: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WochenVergleich {
    pub ab: NaiveDate,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    pub art: WochenAenderung,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vorher: Option<WochenAuslastung>,
    /// Present when both `vorher` and `nachher` have this week and available learning days
    /// changed: the old subject quotas against the new available days ("ohne Änderung").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ohne_aenderung: Option<WochenAuslastung>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nachher: Option<WochenAuslastung>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tage_geaendert: Vec<TagAenderung>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub faecher_delta: Vec<FachDelta>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum PostenAenderung {
    Hinzugefuegt {
        woche: NaiveDate,
        fach: Id,
        posten: Posten,
    },
    Entfernt {
        woche: NaiveDate,
        fach: Id,
        posten: Posten,
    },
    Verschoben {
        von_woche: NaiveDate,
        von_fach: Id,
        nach_woche: NaiveDate,
        nach_fach: Id,
        posten: Posten,
        inhalt_geaendert: bool,
    },
    Geaendert {
        woche: NaiveDate,
        fach: Id,
        vorher: Box<Posten>,
        nachher: Box<Posten>,
    },
}

/// Before-and-after view of a plan change (or a brand-new plan when `vorher` is `None`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlanVergleich {
    pub neu: bool,
    pub titel_geaendert: bool,
    pub meilensteine_geaendert: bool,
    pub streichen_geaendert: bool,
    pub hintergrund_geaendert: bool,
    pub text_geaendert: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auslastung_vorher: Option<PlanAuslastung>,
    pub auslastung_nachher: PlanAuslastung,
    /// Only weeks that were added, changed, or removed, sorted by `ab`.
    pub wochen: Vec<WochenVergleich>,
    pub posten: Vec<PostenAenderung>,
}

/// Weekly load of one week: available vs. planned learning days, buffer/overload and subjects.
pub fn wochen_auslastung(woche: &Woche) -> WochenAuslastung {
    wochen_auslastung_mit(
        woche.ab,
        woche.titel.clone(),
        woche.lerntage(),
        &woche.faecher,
    )
}

fn wochen_auslastung_mit(
    ab: NaiveDate,
    titel: Option<String>,
    verfuegbar: f64,
    faecher_roh: &[FachWoche],
) -> WochenAuslastung {
    let faecher: Vec<FachAnteil> = faecher_roh
        .iter()
        .map(|f| FachAnteil {
            fach: f.fach,
            lerntage: f.lerntage,
            posten: f.posten.len(),
        })
        .collect();
    let verplant: f64 = faecher.iter().map(|f| f.lerntage).sum();
    let puffer = (verfuegbar - verplant).max(0.0);
    let zu_viel = (verplant - verfuegbar).max(0.0);
    let lage = if verplant > verfuegbar {
        AuslastungsLage::Ueberbucht
    } else if verfuegbar == 0.0 {
        AuslastungsLage::Frei
    } else if verplant < verfuegbar {
        AuslastungsLage::Puffer
    } else {
        AuslastungsLage::Voll
    };
    WochenAuslastung {
        ab,
        titel,
        verfuegbar,
        verplant,
        puffer,
        zu_viel,
        lage,
        faecher,
    }
}

/// Weekly load and subject totals across a whole plan.
pub fn auslastung(plan: &Plan) -> PlanAuslastung {
    let wochen: Vec<WochenAuslastung> = plan.wochen.iter().map(wochen_auslastung).collect();
    let verfuegbar: f64 = wochen.iter().map(|w| w.verfuegbar).sum();
    let verplant: f64 = wochen.iter().map(|w| w.verplant).sum();
    let puffer = (verfuegbar - verplant).max(0.0);
    let zu_viel = (verplant - verfuegbar).max(0.0);
    let ueberbuchte_wochen = wochen
        .iter()
        .filter(|w| w.lage == AuslastungsLage::Ueberbucht)
        .count();

    let mut je_fach: Vec<FachAnteil> = Vec::new();
    for w in &plan.wochen {
        for f in &w.faecher {
            match je_fach.iter_mut().find(|s| s.fach == f.fach) {
                Some(s) => {
                    s.lerntage += f.lerntage;
                    s.posten += f.posten.len();
                }
                None => je_fach.push(FachAnteil {
                    fach: f.fach,
                    lerntage: f.lerntage,
                    posten: f.posten.len(),
                }),
            }
        }
    }

    PlanAuslastung {
        wochen,
        verfuegbar,
        verplant,
        puffer,
        zu_viel,
        ueberbuchte_wochen,
        je_fach,
    }
}

/// Compares `vorher` (or `None` for a new plan) against `nachher`: total and per-week load
/// (including "ohne Änderung" when a week's available days changed), day changes, subject quota
/// deltas, and added/removed/moved/edited posten.
pub fn vergleichen(vorher: Option<&Plan>, nachher: &Plan) -> PlanVergleich {
    let auslastung_vorher = vorher.map(auslastung);
    let auslastung_nachher = auslastung(nachher);

    let vor_wochen: HashMap<NaiveDate, &Woche> = vorher
        .map(|p| p.wochen.iter().map(|w| (w.ab, w)).collect())
        .unwrap_or_default();
    let nach_wochen: HashMap<NaiveDate, &Woche> =
        nachher.wochen.iter().map(|w| (w.ab, w)).collect();
    let alle_ab: BTreeSet<NaiveDate> = vor_wochen
        .keys()
        .chain(nach_wochen.keys())
        .copied()
        .collect();

    let mut wochen = Vec::new();
    for ab in alle_ab {
        match (vor_wochen.get(&ab).copied(), nach_wochen.get(&ab).copied()) {
            (None, Some(n)) => wochen.push(WochenVergleich {
                ab,
                titel: n.titel.clone(),
                art: WochenAenderung::Neu,
                vorher: None,
                ohne_aenderung: None,
                nachher: Some(wochen_auslastung(n)),
                tage_geaendert: Vec::new(),
                faecher_delta: Vec::new(),
            }),
            (Some(v), None) => wochen.push(WochenVergleich {
                ab,
                titel: v.titel.clone(),
                art: WochenAenderung::Entfernt,
                vorher: Some(wochen_auslastung(v)),
                ohne_aenderung: None,
                nachher: None,
                tage_geaendert: Vec::new(),
                faecher_delta: Vec::new(),
            }),
            (Some(v), Some(n)) if v != n => {
                let vor = wochen_auslastung(v);
                let nach = wochen_auslastung(n);
                let ohne_aenderung = (vor.verfuegbar != nach.verfuegbar).then(|| {
                    wochen_auslastung_mit(ab, v.titel.clone(), nach.verfuegbar, &v.faecher)
                });
                let tage_geaendert = (0..7)
                    .filter_map(|i| {
                        let tag = ab + Duration::days(i);
                        let vt = v.tage.get(&tag).copied().unwrap_or(Tagesart::Frei);
                        let nt = n.tage.get(&tag).copied().unwrap_or(Tagesart::Frei);
                        (vt != nt).then_some(TagAenderung {
                            tag,
                            vorher: vt,
                            nachher: nt,
                        })
                    })
                    .collect();
                let faecher_delta = faecher_deltas(&v.faecher, &n.faecher);
                wochen.push(WochenVergleich {
                    ab,
                    titel: n.titel.clone().or_else(|| v.titel.clone()),
                    art: WochenAenderung::Geaendert,
                    vorher: Some(vor),
                    ohne_aenderung,
                    nachher: Some(nach),
                    tage_geaendert,
                    faecher_delta,
                });
            }
            _ => {}
        }
    }

    let posten = posten_aenderungen(vorher, nachher);

    PlanVergleich {
        neu: vorher.is_none(),
        titel_geaendert: vorher.is_some_and(|v| v.titel != nachher.titel),
        meilensteine_geaendert: vorher.is_some_and(|v| v.meilensteine != nachher.meilensteine),
        streichen_geaendert: vorher.is_some_and(|v| v.streichen != nachher.streichen),
        hintergrund_geaendert: vorher.is_some_and(|v| v.hintergrund != nachher.hintergrund),
        text_geaendert: vorher.is_some_and(|v| v.text != nachher.text),
        auslastung_vorher,
        auslastung_nachher,
        wochen,
        posten,
    }
}

fn faecher_deltas(vorher: &[FachWoche], nachher: &[FachWoche]) -> Vec<FachDelta> {
    let mut reihenfolge: Vec<Id> = vorher.iter().map(|f| f.fach).collect();
    for f in nachher {
        if !reihenfolge.contains(&f.fach) {
            reihenfolge.push(f.fach);
        }
    }
    let vor_map: HashMap<Id, f64> = vorher.iter().map(|f| (f.fach, f.lerntage)).collect();
    let nach_map: HashMap<Id, f64> = nachher.iter().map(|f| (f.fach, f.lerntage)).collect();
    reihenfolge
        .into_iter()
        .filter_map(|fach| {
            let v = vor_map.get(&fach).copied().unwrap_or(0.0);
            let n = nach_map.get(&fach).copied().unwrap_or(0.0);
            (v != n).then_some(FachDelta {
                fach,
                vorher: v,
                nachher: n,
                delta: n - v,
            })
        })
        .collect()
}

fn posten_aenderungen(vorher: Option<&Plan>, nachher: &Plan) -> Vec<PostenAenderung> {
    let mut vor_map: HashMap<Id, (NaiveDate, Id, &Posten)> = HashMap::new();
    if let Some(v) = vorher {
        for w in &v.wochen {
            for f in &w.faecher {
                for p in &f.posten {
                    vor_map.insert(p.id, (w.ab, f.fach, p));
                }
            }
        }
    }

    let mut nach_ids = HashSet::new();
    let mut aus = Vec::new();
    for w in &nachher.wochen {
        for f in &w.faecher {
            for p in &f.posten {
                nach_ids.insert(p.id);
                match vor_map.get(&p.id) {
                    None => aus.push(PostenAenderung::Hinzugefuegt {
                        woche: w.ab,
                        fach: f.fach,
                        posten: p.clone(),
                    }),
                    Some(&(von_woche, von_fach, alt))
                        if von_woche != w.ab || von_fach != f.fach =>
                    {
                        aus.push(PostenAenderung::Verschoben {
                            von_woche,
                            von_fach,
                            nach_woche: w.ab,
                            nach_fach: f.fach,
                            posten: p.clone(),
                            inhalt_geaendert: alt != p,
                        });
                    }
                    Some(&(_, _, alt)) if alt != p => aus.push(PostenAenderung::Geaendert {
                        woche: w.ab,
                        fach: f.fach,
                        vorher: Box::new(alt.clone()),
                        nachher: Box::new(p.clone()),
                    }),
                    _ => {}
                }
            }
        }
    }

    if let Some(v) = vorher {
        for w in &v.wochen {
            for f in &w.faecher {
                for p in &f.posten {
                    if !nach_ids.contains(&p.id) {
                        aus.push(PostenAenderung::Entfernt {
                            woche: w.ab,
                            fach: f.fach,
                            posten: p.clone(),
                        });
                    }
                }
            }
        }
    }
    aus
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan::{FachWoche, Hintergrund, Meilenstein, Streichschritt, Weitere};

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn posten(text: &str) -> Posten {
        Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: Some(text.into()),
            tag: None,
            farbe: None,
            zeichen: None,
            weitere: Weitere::new(),
        }
    }

    fn woche(
        ab: &str,
        titel: Option<&str>,
        tage: &[(&str, Tagesart)],
        faecher: Vec<FachWoche>,
    ) -> Woche {
        Woche {
            ab: tag(ab),
            titel: titel.map(Into::into),
            tage: tage.iter().map(|(d, a)| (tag(d), *a)).collect(),
            faecher,
            weitere: Weitere::new(),
        }
    }

    fn fw(fach: Id, lerntage: f64, posten: Vec<Posten>) -> FachWoche {
        FachWoche {
            fach,
            lerntage,
            posten,
            weitere: Weitere::new(),
        }
    }

    fn plan(wochen: Vec<Woche>) -> Plan {
        Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen,
            meilensteine: vec![],
            streichen: vec![],
            hintergrund: Hintergrund::default(),
            text: String::new(),
        }
    }

    #[test]
    fn wochen_auslastung_classifies_free_buffer_full_and_overbooked() {
        let t3 = Id::new();
        let t4 = Id::new();

        let frei = wochen_auslastung(&woche("2026-12-21", Some("Weihnachten"), &[], vec![]));
        assert_eq!(frei.lage, AuslastungsLage::Frei);
        assert_eq!(
            (frei.verfuegbar, frei.verplant, frei.puffer, frei.zu_viel),
            (0.0, 0.0, 0.0, 0.0)
        );

        let frei_aber_belegt = wochen_auslastung(&woche(
            "2026-12-21",
            None,
            &[],
            vec![fw(t3, 0.5, vec![posten("Kap 1")])],
        ));
        assert_eq!(frei_aber_belegt.lage, AuslastungsLage::Ueberbucht);
        assert_eq!(
            (frei_aber_belegt.puffer, frei_aber_belegt.zu_viel),
            (0.0, 0.5)
        );

        let puffer = wochen_auslastung(&woche(
            "2026-12-07",
            None,
            &[
                ("2026-12-07", Tagesart::Ganz),
                ("2026-12-08", Tagesart::Ganz),
                ("2026-12-09", Tagesart::Ganz),
                ("2026-12-10", Tagesart::Ganz),
            ],
            vec![
                fw(t3, 1.5, vec![posten("A"), posten("B")]),
                fw(t4, 1.0, vec![posten("C")]),
            ],
        ));
        assert_eq!(puffer.lage, AuslastungsLage::Puffer);
        assert_eq!(
            (
                puffer.verfuegbar,
                puffer.verplant,
                puffer.puffer,
                puffer.zu_viel
            ),
            (4.0, 2.5, 1.5, 0.0)
        );
        assert_eq!(
            puffer.faecher,
            vec![
                FachAnteil {
                    fach: t3,
                    lerntage: 1.5,
                    posten: 2
                },
                FachAnteil {
                    fach: t4,
                    lerntage: 1.0,
                    posten: 1
                },
            ]
        );

        let voll = wochen_auslastung(&woche(
            "2026-12-14",
            None,
            &[
                ("2026-12-14", Tagesart::Ganz),
                ("2026-12-15", Tagesart::Ganz),
                ("2026-12-16", Tagesart::Ganz),
                ("2026-12-17", Tagesart::Halb),
                ("2026-12-18", Tagesart::Reise),
            ],
            vec![fw(t3, 2.5, vec![]), fw(t4, 1.0, vec![])],
        ));
        assert_eq!(voll.lage, AuslastungsLage::Voll);
        assert_eq!(
            (voll.verfuegbar, voll.verplant, voll.puffer, voll.zu_viel),
            (3.5, 3.5, 0.0, 0.0)
        );

        let ueber = wochen_auslastung(&woche(
            "2026-12-14",
            None,
            &[
                ("2026-12-14", Tagesart::Ganz),
                ("2026-12-15", Tagesart::Ganz),
                ("2026-12-16", Tagesart::Halb),
            ],
            vec![fw(t3, 2.5, vec![]), fw(t4, 1.0, vec![])],
        ));
        assert_eq!(ueber.lage, AuslastungsLage::Ueberbucht);
        assert_eq!(
            (
                ueber.verfuegbar,
                ueber.verplant,
                ueber.puffer,
                ueber.zu_viel
            ),
            (2.5, 3.5, 0.0, 1.0)
        );
    }

    #[test]
    fn plan_auslastung_sums_weeks_and_subjects_in_plan_order() {
        let t3 = Id::new();
        let t4 = Id::new();
        let optik = Id::new();
        let p = plan(vec![
            woche(
                "2026-12-07",
                None,
                &[
                    ("2026-12-07", Tagesart::Ganz),
                    ("2026-12-08", Tagesart::Ganz),
                    ("2026-12-09", Tagesart::Halb),
                ],
                vec![
                    fw(t3, 2.0, vec![posten("T3-1"), posten("T3-2")]),
                    fw(t4, 1.0, vec![posten("T4-1")]),
                ],
            ),
            woche(
                "2026-12-14",
                None,
                &[
                    ("2026-12-14", Tagesart::Ganz),
                    ("2026-12-15", Tagesart::Ganz),
                    ("2026-12-16", Tagesart::Ganz),
                    ("2026-12-17", Tagesart::Ganz),
                ],
                vec![
                    fw(optik, 1.0, vec![posten("Optik-1")]),
                    fw(t3, 1.5, vec![posten("T3-3")]),
                ],
            ),
        ]);

        let a = auslastung(&p);
        assert_eq!(a.wochen.len(), 2);
        assert_eq!(a.verfuegbar, 6.5);
        assert_eq!(a.verplant, 5.5);
        assert_eq!(a.puffer, 1.0);
        assert_eq!(a.zu_viel, 0.0);
        // Week 1 is overbooked (3.0 > 2.5) even though the total plan has 1.0 buffer!
        assert_eq!(a.ueberbuchte_wochen, 1);
        assert_eq!(
            a.je_fach,
            vec![
                FachAnteil {
                    fach: t3,
                    lerntage: 3.5,
                    posten: 3
                },
                FachAnteil {
                    fach: t4,
                    lerntage: 1.0,
                    posten: 1
                },
                FachAnteil {
                    fach: optik,
                    lerntage: 1.0,
                    posten: 1
                },
            ]
        );
    }

    #[test]
    fn vergleichen_new_plan_marks_all_weeks_and_posten_added() {
        let t3 = Id::new();
        let p1 = posten("Kap 1");
        let p = plan(vec![woche(
            "2026-12-07",
            Some("Start"),
            &[("2026-12-07", Tagesart::Ganz)],
            vec![fw(t3, 1.0, vec![p1.clone()])],
        )]);

        let v = vergleichen(None, &p);
        assert!(v.neu);
        assert!(v.auslastung_vorher.is_none());
        assert_eq!(v.auslastung_nachher.verplant, 1.0);
        assert_eq!(v.wochen.len(), 1);
        assert_eq!(v.wochen[0].art, WochenAenderung::Neu);
        assert!(v.wochen[0].vorher.is_none());
        assert!(v.wochen[0].ohne_aenderung.is_none());
        assert!(v.wochen[0].nachher.is_some());
        assert_eq!(
            v.posten,
            vec![PostenAenderung::Hinzugefuegt {
                woche: tag("2026-12-07"),
                fach: t3,
                posten: p1,
            }]
        );
    }

    /// Testpunkt 12 & mockup "Mit dem Tutor planen": Friday becomes travel day, T4 shifts to Jan.
    #[test]
    fn vergleichen_moved_day_computes_ohne_aenderung_and_moved_posten() {
        let t3 = Id::new();
        let t4 = Id::new();
        let optik = Id::new();
        let t3_p = posten("T3 Kap 3 und 5");
        let gas = posten("Gas im Potential");
        let temp = posten("Temperaturausgleich");

        let vorher = plan(vec![
            woche(
                "2026-12-14",
                Some("Vor Weihnachten"),
                &[
                    ("2026-12-14", Tagesart::Ganz),
                    ("2026-12-15", Tagesart::Ganz),
                    ("2026-12-16", Tagesart::Halb),
                    ("2026-12-18", Tagesart::Ganz),
                ],
                vec![
                    fw(t3, 2.5, vec![t3_p.clone()]),
                    fw(t4, 1.0, vec![gas.clone(), temp.clone()]),
                ],
            ),
            woche(
                "2027-01-04",
                Some("Erste Jännerwoche"),
                &[
                    ("2027-01-04", Tagesart::Ganz),
                    ("2027-01-05", Tagesart::Ganz),
                    ("2027-01-06", Tagesart::Ganz),
                    ("2027-01-07", Tagesart::Ganz),
                    ("2027-01-08", Tagesart::Ganz),
                ],
                vec![
                    fw(t3, 1.5, vec![]),
                    fw(t4, 2.0, vec![]),
                    fw(optik, 0.5, vec![]),
                ],
            ),
            woche(
                "2027-01-11",
                Some("Unverändert"),
                &[("2027-01-11", Tagesart::Ganz)],
                vec![fw(t3, 1.0, vec![])],
            ),
        ]);

        let mut nachher = vorher.clone();
        nachher.wochen[0]
            .tage
            .insert(tag("2026-12-18"), Tagesart::Reise);
        nachher.wochen[0].faecher.retain(|f| f.fach != t4);
        nachher.wochen[1].faecher[1].lerntage = 3.0;
        nachher.wochen[1].faecher[1].posten.push(gas.clone());
        nachher.wochen[1].faecher[1].posten.push(temp.clone());

        let v = vergleichen(Some(&vorher), &nachher);
        assert!(!v.neu);
        // Unchanged week 2027-01-11 is omitted from diff.
        assert_eq!(v.wochen.len(), 2);

        let w1 = &v.wochen[0];
        assert_eq!(w1.ab, tag("2026-12-14"));
        assert_eq!(w1.art, WochenAenderung::Geaendert);
        let w1_vor = w1.vorher.as_ref().unwrap();
        assert_eq!(
            (w1_vor.verfuegbar, w1_vor.verplant, w1_vor.lage),
            (3.5, 3.5, AuslastungsLage::Voll)
        );
        let w1_ohne = w1.ohne_aenderung.as_ref().unwrap();
        assert_eq!(
            (
                w1_ohne.verfuegbar,
                w1_ohne.verplant,
                w1_ohne.zu_viel,
                w1_ohne.lage
            ),
            (2.5, 3.5, 1.0, AuslastungsLage::Ueberbucht)
        );
        let w1_nach = w1.nachher.as_ref().unwrap();
        assert_eq!(
            (w1_nach.verfuegbar, w1_nach.verplant, w1_nach.lage),
            (2.5, 2.5, AuslastungsLage::Voll)
        );
        assert_eq!(
            w1.tage_geaendert,
            vec![TagAenderung {
                tag: tag("2026-12-18"),
                vorher: Tagesart::Ganz,
                nachher: Tagesart::Reise,
            }]
        );
        assert_eq!(
            w1.faecher_delta,
            vec![FachDelta {
                fach: t4,
                vorher: 1.0,
                nachher: 0.0,
                delta: -1.0
            }]
        );

        let w2 = &v.wochen[1];
        assert_eq!(w2.ab, tag("2027-01-04"));
        assert!(w2.ohne_aenderung.is_none());
        assert_eq!(w2.vorher.as_ref().unwrap().verplant, 4.0);
        assert_eq!(w2.nachher.as_ref().unwrap().verplant, 5.0);
        assert_eq!(w2.nachher.as_ref().unwrap().lage, AuslastungsLage::Voll);
        assert_eq!(
            w2.faecher_delta,
            vec![FachDelta {
                fach: t4,
                vorher: 2.0,
                nachher: 3.0,
                delta: 1.0
            }]
        );

        assert_eq!(
            v.posten,
            vec![
                PostenAenderung::Verschoben {
                    von_woche: tag("2026-12-14"),
                    von_fach: t4,
                    nach_woche: tag("2027-01-04"),
                    nach_fach: t4,
                    posten: gas,
                    inhalt_geaendert: false,
                },
                PostenAenderung::Verschoben {
                    von_woche: tag("2026-12-14"),
                    von_fach: t4,
                    nach_woche: tag("2027-01-04"),
                    nach_fach: t4,
                    posten: temp,
                    inhalt_geaendert: false,
                },
            ]
        );
    }

    #[test]
    fn vergleichen_tracks_missing_day_as_free_and_all_change_kinds() {
        let t3 = Id::new();
        let edit_p = posten("Alt");
        let drop_p = posten("Weg");
        let add_p = posten("Neu");

        let vorher = plan(vec![
            woche(
                "2026-12-07",
                None,
                &[
                    ("2026-12-07", Tagesart::Ganz),
                    ("2026-12-13", Tagesart::Frei),
                ],
                vec![fw(t3, 1.0, vec![edit_p.clone(), drop_p.clone()])],
            ),
            woche("2026-12-14", None, &[], vec![]),
        ]);

        let mut edit_p_neu = edit_p.clone();
        edit_p_neu.text = Some("Geändert".into());
        let mut nachher = vorher.clone();
        nachher.titel = "Neuer Titel".into();
        nachher.text = "Neue Notiz\n".into();
        nachher.meilensteine.push(Meilenstein {
            tag: tag("2026-12-23"),
            titel: "Check".into(),
            bedingung: None,
            weitere: Weitere::new(),
        });
        nachher.streichen.push(Streichschritt {
            text: "Rest".into(),
            posten: vec![],
            weitere: Weitere::new(),
        });
        nachher.hintergrund.regeln.push("T3 zuerst".into());
        // Removing an explicit Frei is not a day change; adding Halb on a missing day IS Frei -> Halb.
        nachher.wochen[0].tage.remove(&tag("2026-12-13"));
        nachher.wochen[0]
            .tage
            .insert(tag("2026-12-12"), Tagesart::Halb);
        nachher.wochen[0].faecher[0].posten = vec![edit_p_neu.clone(), add_p.clone()];
        nachher.wochen.remove(1);
        nachher.wochen.push(woche("2026-12-21", None, &[], vec![]));

        let v = vergleichen(Some(&vorher), &nachher);
        assert!(v.titel_geaendert);
        assert!(v.meilensteine_geaendert);
        assert!(v.streichen_geaendert);
        assert!(v.hintergrund_geaendert);
        assert!(v.text_geaendert);
        assert_eq!(
            v.wochen[0].tage_geaendert,
            vec![TagAenderung {
                tag: tag("2026-12-12"),
                vorher: Tagesart::Frei,
                nachher: Tagesart::Halb,
            }]
        );
        assert_eq!(v.wochen[1].art, WochenAenderung::Entfernt);
        assert_eq!(v.wochen[2].art, WochenAenderung::Neu);
        assert_eq!(
            v.posten,
            vec![
                PostenAenderung::Geaendert {
                    woche: tag("2026-12-07"),
                    fach: t3,
                    vorher: Box::new(edit_p),
                    nachher: Box::new(edit_p_neu),
                },
                PostenAenderung::Hinzugefuegt {
                    woche: tag("2026-12-07"),
                    fach: t3,
                    posten: add_p,
                },
                PostenAenderung::Entfernt {
                    woche: tag("2026-12-07"),
                    fach: t3,
                    posten: drop_p,
                },
            ]
        );
    }
}
