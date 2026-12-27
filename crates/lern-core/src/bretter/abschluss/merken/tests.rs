//! Test point 10 (core): the close of a prepared lesson suggests, the learner decides.

use super::*;
use crate::angaben::Hilfsmittel;
use crate::tafeln::{self, Quelle};

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-29T21:00:00+01:00").unwrap()
}

fn ev(v: Value) -> Event {
    v.as_object().unwrap().clone()
}

const GAUSS: &str = "$\\oint \\vec E\\cdot d\\vec A = \\frac{Q}{\\varepsilon_0}$";
const LINIE: &str = "$E = \\frac{\\lambda}{2\\pi\\varepsilon_0 r}$";

struct Lektion {
    _d: tempfile::TempDir,
    v: Vault,
    brett: String,
    plan: String,
    thema: String,
}

/// A lesson board of a subject whose exam allows `modus`, with two sections sharing a formula;
/// `ende` writes `wb_plan_ende`.
fn lektion(modus: &str, ende: bool) -> Lektion {
    let d = tempfile::tempdir().unwrap();
    let v = Vault::init(d.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = crate::anlegen::fach_anlegen(&v, "Elektrodynamik", true).unwrap();
    let h = Hilfsmittel {
        modus: Some(modus.into()),
        text: None,
    };
    crate::bearbeiten::setze_hilfsmittel(&v, &fach, &h).unwrap();
    let f = objekte::find(&v, fach.parse().unwrap()).unwrap().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Gauß", f.id()).unwrap();
    let brett = super::super::super::anlegen(&v, "Gauß", Some(&fach), None, None)
        .unwrap()
        .id;
    let plan = Id::new().to_string();
    let n = tafeln::neu(
        &v,
        "Linienladung",
        Quelle::Geruest("<div data-schritt=\"1\" data-teil=\"linie\">Linie</div>"),
        None,
        &[],
        jetzt(),
    )
    .unwrap();
    let tafel = tafeln::schreiben(&v, &n).unwrap().id;
    let mut zeilen = vec![json!({"art": "wb_plan", "brett": brett, "plan": plan,
        "ablauf": "lektion", "schritte": [{"titel": "Gauß"}, {"titel": "Linie"}]})];
    for (punkt, formeln) in [(0, vec![GAUSS]), (1, vec![GAUSS, LINIE])] {
        zeilen.push(
            json!({"art": "wb_abschnitt", "plan": plan, "punkt": punkt, "tafel": tafel,
            "drehbuch": [{"satz": "Die Linie.", "befehle": [{"schritt": 1}]}],
            "formeln": formeln}),
        );
    }
    if ende {
        zeilen.push(json!({"art": "wb_plan_ende", "brett": brett, "plan": plan}));
    }
    for z in zeilen {
        protokoll::schreibe(&v, ev(z), jetzt()).unwrap();
    }
    Lektion {
        _d: d,
        v,
        brett,
        plan,
        thema: thema.id().unwrap().to_string(),
    }
}

fn angaben() -> Vec<FormelAngabe> {
    vec![
        FormelAngabe {
            formel: GAUSS.into(),
            herkunft: serde_json::from_value(
                json!({"pdf": "Skript.pdf", "seite": 12, "abschnitt": "Gaußsches Gesetz"}),
            )
            .unwrap(),
            warum: "Steht im Skriptum, Ausgangspunkt jeder Rechnung.".into(),
        },
        FormelAngabe {
            formel: LINIE.into(),
            herkunft: serde_json::from_value(json!("hergeleitet")).unwrap(),
            warum: "In zwei Zeilen aus Gauß hergeleitet.".into(),
        },
    ]
}

fn karte(l: &Lektion, frage: &str) -> KarteVorschlag {
    KarteVorschlag {
        art: "formel".into(),
        thema: l.thema.clone(),
        frage: frage.into(),
        loesung: GAUSS.into(),
        warum: "Das Gesetz muss sitzen.".into(),
    }
}

fn karten_da(v: &Vault) -> usize {
    objekte::list(v, Typ::Karte).unwrap().0.len()
}

#[test]
fn the_formulas_of_the_sections_come_once_in_plan_order() {
    let l = lektion("gestellt", true);
    assert_eq!(formeln(&l.v, &l.plan).unwrap(), vec![GAUSS, LINIE]);
    assert!(vorbereitet(&l.v, &l.plan).unwrap());
}

#[test]
fn during_the_lesson_nothing_is_suggested() {
    let l = lektion("gestellt", false);
    let f = vorschlagen(&l.v, &l.brett, vec![], vec![], angaben(), jetzt())
        .unwrap_err()
        .to_string();
    assert!(f.contains("erst am Ende der Lektion"), "{f}");
    assert_eq!(vorschlag(&l.v, &l.brett).unwrap(), None);
}

#[test]
fn the_core_sets_the_mark_from_origin_and_subject_and_writes_no_card() {
    let l = lektion("gestellt", true);
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Symmetrie zuerst, dann die Fläche.".into()],
        vec![karte(&l, "Gaußsches Gesetz?")],
        angaben(),
        jetzt(),
    )
    .unwrap();
    let marken: Vec<FormelMarke> = v.formeln.iter().map(|f| f.marke).collect();
    assert_eq!(marken, [FormelMarke::Formelblatt, FormelMarke::Hergeleitet]);
    assert_eq!(vorschlag(&l.v, &l.brett).unwrap(), Some(v));
    assert_eq!(karten_da(&l.v), 0, "no card before he decides");

    // Without a formula sheet the same origin is learnt by heart.
    let k = lektion("keine", true);
    let v = vorschlagen(&k.v, &k.brett, vec![], vec![], angaben(), jetzt()).unwrap();
    assert_eq!(v.formeln[0].marke, FormelMarke::Auswendig);
}

#[test]
fn every_formula_of_the_sections_is_named_once_and_no_other() {
    let l = lektion("gestellt", true);
    let f = vorschlagen(
        &l.v,
        &l.brett,
        vec![],
        vec![],
        angaben()[..1].to_vec(),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(f.contains("Es fehlen") && f.contains(LINIE), "{f}");
    let mut fremd = angaben();
    fremd[1].formel = "$F = ma$".into();
    let f = vorschlagen(&l.v, &l.brett, vec![], vec![], fremd, jetzt())
        .unwrap_err()
        .to_string();
    assert!(
        f.contains("in keinem Abschnitt") && f.contains(GAUSS),
        "{f}"
    );
    let mut ohne = angaben();
    ohne[0].warum = String::new();
    assert!(vorschlagen(&l.v, &l.brett, vec![], vec![], ohne, jetzt()).is_err());
    assert_eq!(vorschlag(&l.v, &l.brett).unwrap(), None);
}

#[test]
fn a_prepared_lesson_makes_cards_only_by_his_decision() {
    let l = lektion("gestellt", true);
    let neu = karten::NeueKarte {
        art: "formel".into(),
        thema: l.thema.clone(),
        frage: "Gauß?".into(),
        loesung: Some(GAUSS.into()),
        ..karten::NeueKarte::default()
    };
    let f = super::super::karte_am_schluss(&l.v, &l.brett, &neu)
        .unwrap_err()
        .to_string();
    assert!(f.contains("abschluss_vorschlagen"), "{f}");
    assert_eq!(karten_da(&l.v), 0);
}

#[test]
fn he_changes_a_point_and_only_then_there_are_cards_and_marks() {
    let l = lektion("gestellt", true);
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Symmetrie zuerst.".into()],
        vec![karte(&l, "Gaußsches Gesetz?"), karte(&l, "Feld der Linie?")],
        angaben(),
        jetzt(),
    )
    .unwrap();
    assert!(entscheiden(
        &l.v,
        &l.brett,
        &Entscheidung {
            merken: vec![],
            karten: vec![],
            formeln: vec![],
        },
        jetzt(),
    )
    .is_err());
    // He keeps one card and learns Gauß by heart instead of the sheet.
    let e = Entscheidung {
        merken: v.merken.clone(),
        karten: vec![v.karten[0].clone()],
        formeln: vec![
            FormelWahl {
                formel: GAUSS.into(),
                marke: FormelMarke::Auswendig,
            },
            FormelWahl {
                formel: LINIE.into(),
                marke: FormelMarke::Hergeleitet,
            },
        ],
    };
    let ids = entscheiden(&l.v, &l.brett, &e, jetzt()).unwrap();
    assert_eq!(ids.len(), 1);
    let (dateien, _) = objekte::list(&l.v, Typ::Karte).unwrap();
    assert_eq!(dateien.len(), 1);
    assert_eq!(dateien[0].doc.get_str("plan"), Some(l.plan.as_str()));
    let log = protokoll::lesen(&l.v, Some(&l.brett)).unwrap();
    let z = log
        .iter()
        .find(|z| z["art"] == "wb_abschluss_entschieden")
        .unwrap();
    assert_eq!(z["karten"], json!(ids));
    assert_eq!(z["formeln"][0]["marke"], "auswendig");
    assert!(vorschlag(&l.v, &l.brett).unwrap().unwrap().entschieden);
    let f = entscheiden(&l.v, &l.brett, &e, jetzt())
        .unwrap_err()
        .to_string();
    assert!(f.contains("schon entschieden"), "{f}");
    assert_eq!(karten_da(&l.v), 1);
    // A second suggestion after the decision would show as decided cards he never saw.
    let f = vorschlagen(&l.v, &l.brett, vec![], vec![], angaben(), jetzt())
        .unwrap_err()
        .to_string();
    assert!(f.contains("schon entschieden"), "{f}");
    assert!(vorschlag(&l.v, &l.brett).unwrap().unwrap().karten.len() == 2);
}

#[test]
fn no_formula_sheet_where_the_exam_has_none() {
    let l = lektion("keine", true);
    vorschlagen(&l.v, &l.brett, vec![], vec![], angaben(), jetzt()).unwrap();
    let e = Entscheidung {
        merken: vec![],
        karten: vec![],
        formeln: vec![
            FormelWahl {
                formel: GAUSS.into(),
                marke: FormelMarke::Formelblatt,
            },
            FormelWahl {
                formel: LINIE.into(),
                marke: FormelMarke::Hergeleitet,
            },
        ],
    };
    let f = entscheiden(&l.v, &l.brett, &e, jetzt())
        .unwrap_err()
        .to_string();
    assert!(f.contains("kein Formelblatt"), "{f}");
}

fn wahl() -> Vec<FormelWahl> {
    vec![
        FormelWahl {
            formel: GAUSS.into(),
            marke: FormelMarke::Auswendig,
        },
        FormelWahl {
            formel: LINIE.into(),
            marke: FormelMarke::Hergeleitet,
        },
    ]
}

#[test]
fn a_bad_card_is_refused_before_any_card_is_written() {
    let l = lektion("gestellt", true);
    let ohne = KarteVorschlag {
        art: "mc".into(),
        frage: "Welche Symmetrie?".into(),
        ..karte(&l, "")
    };
    let f = vorschlagen(
        &l.v,
        &l.brett,
        vec![],
        vec![karte(&l, "Gauß?"), ohne.clone()],
        angaben(),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(f.contains("karten[1]"), "{f}");
    vorschlagen(
        &l.v,
        &l.brett,
        vec![],
        vec![karte(&l, "Gauß?")],
        angaben(),
        jetzt(),
    )
    .unwrap();
    let mut e = Entscheidung {
        merken: vec![],
        karten: vec![karte(&l, "Gauß?"), ohne],
        formeln: wahl(),
    };
    assert!(entscheiden(&l.v, &l.brett, &e, jetzt()).is_err());
    assert_eq!(karten_da(&l.v), 0, "nothing written when one card is bad");
    // He drops the bad card: the good one exists once.
    e.karten.pop();
    entscheiden(&l.v, &l.brett, &e, jetzt()).unwrap();
    assert_eq!(karten_da(&l.v), 1);
}

#[test]
fn an_unprepared_lesson_allows_closing_proposal_only_after_plan_end() {
    let l = lektion("gestellt", true);
    let alt = Id::new().to_string();
    protokoll::schreibe(
        &l.v,
        ev(
            json!({"art": "wb_plan", "brett": l.brett, "plan": alt, "ablauf": "lektion",
                  "schritte": [{"titel": "Gauß"}]}),
        ),
        jetzt(),
    )
    .unwrap();
    let f = vorschlagen(&l.v, &l.brett, vec![], vec![], vec![], jetzt())
        .unwrap_err()
        .to_string();
    assert!(f.contains("erst am Ende der Lektion"), "{f}");
    assert_eq!(vorschlag(&l.v, &l.brett).unwrap(), None);

    protokoll::schreibe(
        &l.v,
        ev(json!({"art": "wb_plan_ende", "brett": l.brett, "plan": alt})),
        jetzt(),
    )
    .unwrap();
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Symmetrie prüfen.".into()],
        vec![karte(&l, "Wann gilt Gauß?")],
        angaben()[..1].to_vec(),
        jetzt(),
    )
    .unwrap();
    assert_eq!(v.plan, alt);
    assert_eq!(v.formeln.len(), 1);
    assert_eq!(v.formeln[0].marke, FormelMarke::Formelblatt);
    assert_eq!(vorschlag(&l.v, &l.brett).unwrap(), Some(v));
}

#[test]
fn exercise_board_allows_closing_proposal_after_end_and_refuses_mid_exercise() {
    let d = tempfile::tempdir().unwrap();
    let v = Vault::init(d.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = crate::anlegen::fach_anlegen(&v, "Mechanik", true).unwrap();
    let f = objekte::find(&v, fach.parse().unwrap()).unwrap().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Energieerhaltung", f.id()).unwrap();
    let brett = super::super::super::anlegen(
        &v,
        "Blatt 1",
        Some(&fach),
        Some(&thema.id().unwrap().to_string()),
        None,
    )
    .unwrap()
    .id;
    let plan = Id::new().to_string();
    protokoll::schreibe(
        &v,
        ev(
            json!({"art": "wb_plan", "brett": brett, "plan": plan, "ablauf": "uebung",
                  "schritte": [{"titel": "Aufgabe 1"}]}),
        ),
        jetzt(),
    )
    .unwrap();

    let err = vorschlagen(
        &v,
        &brett,
        vec!["Ansatz zuerst.".into()],
        vec![],
        vec![],
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("erst am Ende der Übung"), "{err}");

    protokoll::schreibe(
        &v,
        ev(json!({"art": "wb_plan_ende", "brett": brett, "plan": plan})),
        jetzt(),
    )
    .unwrap();
    let v_neu = vorschlagen(
        &v,
        &brett,
        vec!["Energieansatz vor Kräftebilanz.".into()],
        vec![KarteVorschlag {
            art: "formel".into(),
            thema: thema.id().unwrap().to_string(),
            frage: "Gesamtenergie?".into(),
            loesung: "$E = T + V$".into(),
            warum: "In jeder Aufgabe gebraucht.".into(),
        }],
        vec![FormelAngabe {
            formel: "$E = T + V$".into(),
            herkunft: serde_json::from_value(json!("hergeleitet")).unwrap(),
            warum: "Definition der mechanischen Energie.".into(),
        }],
        jetzt(),
    )
    .unwrap();
    assert_eq!(v_neu.plan, plan);
    assert!(v_neu.verknuepft.iter().any(|t| t == "Mechanik"));
    assert!(v_neu.verknuepft.iter().any(|t| t == "Energieerhaltung"));
    assert_eq!(v_neu.naechste_wiederholung, None);

    let e = Entscheidung {
        merken: v_neu.merken.clone(),
        karten: v_neu.karten.clone(),
        formeln: vec![],
    };
    let ids = entscheiden(&v, &brett, &e, jetzt()).unwrap();
    assert_eq!(ids.len(), 1);
    let nach = vorschlag(&v, &brett).unwrap().unwrap();
    assert!(nach.entschieden);
    assert_eq!(nach.naechste_wiederholung.as_deref(), Some("2026-11-29"));
}

#[test]
fn free_whiteboard_allows_closing_proposal_without_plan_and_new_round_after_decision() {
    let d = tempfile::tempdir().unwrap();
    let v = Vault::init(d.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = crate::anlegen::fach_anlegen(&v, "Optik", true).unwrap();
    let f = objekte::find(&v, fach.parse().unwrap()).unwrap().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Brechung", f.id()).unwrap();
    let brett = super::super::super::anlegen(
        &v,
        "Freies Brett",
        Some(&fach),
        Some(&thema.id().unwrap().to_string()),
        None,
    )
    .unwrap()
    .id;

    let v1 = vorschlagen(
        &v,
        &brett,
        vec!["Snellius prüfen.".into()],
        vec![],
        vec![FormelAngabe {
            formel: "$n_1 \\sin \\alpha = n_2 \\sin \\beta$".into(),
            herkunft: serde_json::from_value(json!("hergeleitet")).unwrap(),
            warum: "Folgt aus dem Fermat-Prinzip.".into(),
        }],
        jetzt(),
    )
    .unwrap();
    assert_eq!(vorschlag(&v, &brett).unwrap(), Some(v1.clone()));
    entscheiden(
        &v,
        &brett,
        &Entscheidung {
            merken: v1.merken.clone(),
            karten: vec![],
            formeln: vec![FormelWahl {
                formel: "$n_1 \\sin \\alpha = n_2 \\sin \\beta$".into(),
                marke: FormelMarke::Auswendig,
            }],
        },
        jetzt(),
    )
    .unwrap();
    let done = vorschlag(&v, &brett).unwrap().unwrap();
    assert!(done.entschieden);
    assert_eq!(done.naechste_wiederholung, None);

    // Later on the same free board, a second closing round gets its own plan ID.
    let v2 = vorschlagen(
        &v,
        &brett,
        vec!["Totalreflexion merken.".into()],
        vec![],
        vec![],
        jetzt(),
    )
    .unwrap();
    assert_ne!(v2.plan, v1.plan);
    assert!(!v2.entschieden);
}

#[test]
fn formulas_can_be_dropped_on_decision_but_unknown_or_empty_decisions_fail() {
    let l = lektion("gestellt", true);
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Symmetrie zuerst.".into()],
        vec![],
        angaben(),
        jetzt(),
    )
    .unwrap();

    // Unknown formula is rejected.
    let err = entscheiden(
        &l.v,
        &l.brett,
        &Entscheidung {
            merken: vec![],
            karten: vec![],
            formeln: vec![FormelWahl {
                formel: "$F = ma$".into(),
                marke: FormelMarke::Auswendig,
            }],
        },
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("nicht im Vorschlag"), "{err}");

    // Dropping one derived formula while keeping the other succeeds.
    entscheiden(
        &l.v,
        &l.brett,
        &Entscheidung {
            merken: v.merken.clone(),
            karten: vec![],
            formeln: vec![FormelWahl {
                formel: GAUSS.into(),
                marke: FormelMarke::Formelblatt,
            }],
        },
        jetzt(),
    )
    .unwrap();
    assert!(vorschlag(&l.v, &l.brett).unwrap().unwrap().entschieden);
}

#[test]
fn script_formula_without_formula_sheet_cannot_be_dropped() {
    let l = lektion("keine", true);
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Kernformel merken.".into()],
        vec![],
        angaben(),
        jetzt(),
    )
    .unwrap();
    assert_eq!(v.formeln[0].marke, FormelMarke::Auswendig);

    let err = entscheiden(
        &l.v,
        &l.brett,
        &Entscheidung {
            merken: v.merken.clone(),
            karten: vec![],
            formeln: vec![FormelWahl {
                formel: LINIE.into(),
                marke: FormelMarke::Hergeleitet,
            }],
        },
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("dürfen nicht weggelassen werden"), "{err}");
    assert!(err.contains(GAUSS), "{err}");
}

#[test]
fn verknuepft_omits_topics_of_deselected_cards_after_decision() {
    let l = lektion("gestellt", true);
    let fach = objekte::list(&l.v, Typ::Fach).unwrap().0[0].id();
    let thema2 = objekte::create(&l.v, Typ::Thema, "Coulomb", fach)
        .unwrap()
        .id()
        .unwrap()
        .to_string();
    let k1 = karte(&l, "Gaußsches Gesetz?");
    let k2 = KarteVorschlag {
        thema: thema2,
        ..karte(&l, "Coulomb-Gesetz?")
    };
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Symmetrie zuerst.".into()],
        vec![k1.clone(), k2],
        angaben(),
        jetzt(),
    )
    .unwrap();
    assert!(v.verknuepft.iter().any(|t| t == "Gauß"));
    assert!(v.verknuepft.iter().any(|t| t == "Coulomb"));

    entscheiden(
        &l.v,
        &l.brett,
        &Entscheidung {
            merken: v.merken.clone(),
            karten: vec![k1],
            formeln: wahl(),
        },
        jetzt(),
    )
    .unwrap();
    let nach = vorschlag(&l.v, &l.brett).unwrap().unwrap();
    assert!(nach.verknuepft.iter().any(|t| t == "Gauß"));
    assert!(
        !nach.verknuepft.iter().any(|t| t == "Coulomb"),
        "deselected card topic leaked into verknuepft: {:?}",
        nach.verknuepft
    );
}

#[test]
fn a_formula_named_twice_is_called_twice() {
    let l = lektion("gestellt", true);
    vorschlagen(&l.v, &l.brett, vec![], vec![], angaben(), jetzt()).unwrap();
    let mut formeln = wahl();
    formeln.insert(0, formeln[0].clone());
    let e = Entscheidung {
        merken: vec![],
        karten: vec![],
        formeln,
    };
    let f = entscheiden(&l.v, &l.brett, &e, jetzt())
        .unwrap_err()
        .to_string();
    assert!(f.contains("doppelt") && f.contains(GAUSS), "{f}");
}

#[test]
fn parallele_entscheidungen_schreiben_karten_nur_einmal() {
    let l = lektion("gestellt", true);
    let v = vorschlagen(
        &l.v,
        &l.brett,
        vec!["Symmetrie zuerst.".into()],
        vec![karte(&l, "Gaußsches Gesetz?")],
        angaben(),
        jetzt(),
    )
    .unwrap();
    let e = Entscheidung {
        merken: v.merken.clone(),
        karten: v.karten.clone(),
        formeln: wahl(),
    };
    let (v1, v2) = (l.v.clone(), l.v.clone());
    let (b1, b2) = (l.brett.clone(), l.brett.clone());
    let (e1, e2) = (e.clone(), e.clone());
    let t1 = std::thread::spawn(move || entscheiden(&v1, &b1, &e1, jetzt()));
    let t2 = std::thread::spawn(move || entscheiden(&v2, &b2, &e2, jetzt()));
    let (r1, r2) = (t1.join().unwrap(), t2.join().unwrap());
    assert_eq!(usize::from(r1.is_ok()) + usize::from(r2.is_ok()), 1);
    assert_eq!(karten_da(&l.v), 1);
}
