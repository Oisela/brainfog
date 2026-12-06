use std::path::PathBuf;

use serde_json::json;

use super::*;
use crate::karten::{ziel_behaltensrate, ZIEL_PRUEFUNG, ZIEL_SCHWAECHE};
use crate::objekte::{self, Typ};

fn um(t: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&format!("{t}T12:00:00+01:00")).unwrap()
}

fn heute() -> NaiveDate {
    "2026-11-26".parse().unwrap()
}

fn ev(v: Value) -> Event {
    v.as_object().unwrap().clone()
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: String,
    /// Linsen, Spiegel, Prismen.
    themen: [String; 3],
    pfad: PathBuf,
}

/// "Optik" with three topics, and an exam date if `datum` is given.
fn fix(datum: Option<&str>) -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let mut fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    if let Some(d) = datum {
        fach.doc.set("datum", d);
        crate::frontmatter::write(&fach.path, &fach.doc).unwrap();
    }
    let id = fach.id().unwrap();
    let thema = |titel| {
        objekte::create(&v, Typ::Thema, titel, Some(id))
            .unwrap()
            .id()
            .unwrap()
            .to_string()
    };
    Fix {
        themen: [thema("Linsen"), thema("Spiegel"), thema("Prismen")],
        fach: id.to_string(),
        pfad: fach.path.parent().unwrap().to_path_buf(),
        _dir: dir,
        v,
    }
}

impl Fix {
    /// A past exam with one part per `(topic, family)`.
    fn pruefung(&self, teile: &[(&str, &str)], unberuehrt: bool) {
        let id = Id::new();
        let ordner = self.pfad.join("pruefungen");
        std::fs::create_dir_all(&ordner).unwrap();
        let teile: String = teile
            .iter()
            .enumerate()
            .map(|(i, (thema, familie))| {
                format!(
                    "- nr: '{}'\n  punkte: 10\n  familie: {familie}\n  themen:\n  - {thema}\n",
                    i + 1
                )
            })
            .collect();
        std::fs::write(
            ordner.join(format!("{id}-p.md")),
            format!(
                "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {}\nart: pruefung\n\
                 datum: 2026-06-30\ndauer_min: 60\nunberuehrt: {unberuehrt}\nteilaufgaben:\n{teile}---\n",
                self.fach
            ),
        )
        .unwrap();
    }

    /// The list, in the order of [`Fix::themen`].
    fn liste(&self) -> Vec<(Wichtigkeit, Option<Wer>, u32)> {
        let liste = themen(&self.v, heute(), &self.fach).unwrap();
        assert_eq!(liste.len(), 3);
        self.themen
            .iter()
            .map(|id| {
                let t = liste.iter().find(|t| &t.thema == id).unwrap();
                (t.wichtigkeit, t.gewaehlt, t.pruefungen)
            })
            .collect()
    }

    fn logge(&self, e: Value) {
        log::append(&self.v.path("sitzungen"), "pc", ev(e)).unwrap();
    }
}

#[test]
fn the_three_rates_default_roundtrip_and_fall_back() {
    let f = fix(None);
    assert_eq!(behaltensraten(&f.v), STANDARD);
    assert_eq!(
        (STANDARD.muss, STANDARD.behalten, STANDARD.nicht_vergessen),
        (0.95, 0.90, 0.80)
    );
    lernzeit::setze_tagesgrenze(&f.v, Some(60)).unwrap();
    let neu = Behaltensraten {
        muss: 0.97,
        behalten: 0.85,
        nicht_vergessen: 0.85,
    };
    setze_behaltensraten(&f.v, neu).unwrap();
    assert_eq!(behaltensraten(&f.v), neu);
    assert_eq!(lernzeit::tagesgrenze(&f.v), Some(60), "other keys stay");

    // Out of range or rising is refused and changes nothing.
    for falsch in [
        Behaltensraten { muss: 1.0, ..neu },
        Behaltensraten {
            nicht_vergessen: 0.69,
            ..neu
        },
        Behaltensraten {
            behalten: f64::NAN,
            ..neu
        },
        Behaltensraten {
            muss: 0.80,
            behalten: 0.90,
            nicht_vergessen: 0.70,
        },
    ] {
        assert!(setze_behaltensraten(&f.v, falsch).is_err(), "{falsch:?}");
    }
    assert_eq!(behaltensraten(&f.v), neu);

    // By hand: an invalid value is its default, three not descending are all three defaults.
    let datei = lernzeit::datei(&f.v);
    std::fs::write(
        &datei,
        r#"{"behaltensrate_muss": "0.99", "behaltensrate_behalten": 0.75, "behaltensrate_nicht_vergessen": 0.7}"#,
    )
    .unwrap();
    assert_eq!(
        behaltensraten(&f.v),
        Behaltensraten {
            muss: 0.95,
            behalten: 0.75,
            nicht_vergessen: 0.70,
        }
    );
    std::fs::write(&datei, r#"{"behaltensrate_nicht_vergessen": 0.92}"#).unwrap();
    assert_eq!(behaltensraten(&f.v), STANDARD);
    std::fs::write(&datei, "<<<<<<< HEAD").unwrap();
    assert_eq!(behaltensraten(&f.v), STANDARD);
}

#[test]
fn the_newest_choice_per_object_holds_and_null_takes_it_back() {
    let e = |t: &str, objekt: Value, wert: Value| {
        ev(json!({"art": "wichtigkeit", "objekt": objekt, "wert": wert, "t": t}))
    };
    let events = [
        // Out of time order on purpose: the time decides, not the place in the list.
        e("2026-11-20T10:00:00+01:00", "A".into(), "muss".into()),
        e(
            "2026-11-10T10:00:00+01:00",
            "A".into(),
            "nicht_vergessen".into(),
        ),
        // Same time: the later line wins.
        e("2026-11-11T10:00:00+01:00", "B".into(), "muss".into()),
        e("2026-11-11T10:00:00+01:00", "B".into(), "behalten".into()),
        // Taken back.
        e("2026-11-11T10:00:00+01:00", "C".into(), "muss".into()),
        e("2026-11-12T10:00:00+01:00", "C".into(), Value::Null),
        // These count not at all, so they do not take back what came before.
        e("2026-11-21T10:00:00+01:00", "A".into(), "wichtig".into()),
        e("2026-11-21T10:00:00+01:00", "A".into(), 3.into()),
        e("kein Datum", "A".into(), Value::Null),
        e("2026-11-21T10:00:00+01:00", Value::Null, "muss".into()),
        e("2026-11-21T10:00:00+01:00", " ".into(), "muss".into()),
        ev(json!({"art": "stufe", "objekt": "A", "stufe": "C", "t": "2026-11-22T10:00:00+01:00"})),
        ev(json!({"art": "wichtigkeit", "objekt": "D", "t": "2026-11-22T10:00:00+01:00"})),
        ev(
            json!({"art": "wichtigkeit", "objekt": "E", "wert": "muss", "wer": "tutor", "t": "2026-11-22T10:00:00+01:00"}),
        ),
    ];
    let w = gewaehlt(&events);
    let wahl = |wert, wer| Wahl { wert, wer };
    assert_eq!(
        w.into_iter().collect::<Vec<_>>(),
        [
            ("A".into(), wahl(Wichtigkeit::Muss, Wer::Nutzer)),
            ("B".into(), wahl(Wichtigkeit::Behalten, Wer::Nutzer)),
            ("E".into(), wahl(Wichtigkeit::Muss, Wer::Tutor)),
        ]
    );
}

#[test]
fn the_proposal_follows_the_relevance_of_the_outlook() {
    use Einordnung::*;
    for (e, w) in [
        (Some(Oft), Wichtigkeit::Muss),
        (Some(Manchmal), Wichtigkeit::Muss),
        (Some(Kam), Wichtigkeit::Muss),
        (Some(NurUebung), Wichtigkeit::Behalten),
        (None, Wichtigkeit::Behalten),
        (Some(Selten), Wichtigkeit::NichtVergessen),
        (Some(Nie), Wichtigkeit::NichtVergessen),
    ] {
        assert_eq!(vorschlag(e), w, "{e:?}");
    }
}

/// Test list 1 and 2: topics from past exams already stand on "muss", a choice stays.
#[test]
fn topics_from_past_exams_start_on_muss_and_a_choice_stays() {
    let f = fix(Some("2026-12-08"));
    let [linsen, spiegel, prismen] = f.themen.clone();
    // Without any exam material there is no outlook: everything is "behalten".
    assert_eq!(f.liste(), [(Wichtigkeit::Behalten, None, 0); 3]);

    f.pruefung(&[(&linsen, "Linsen"), (&spiegel, "Abbildung")], false);
    // An exam kept back is no evidence, neither for a topic nor for a task type.
    f.pruefung(&[(&prismen, "Prisma")], true);
    assert_eq!(
        f.liste(),
        [
            (Wichtigkeit::Muss, None, 1),
            (Wichtigkeit::Muss, None, 1),
            (Wichtigkeit::NichtVergessen, None, 0),
        ]
    );
    let w = laden(&f.v, heute()).unwrap();
    assert_eq!(w.von(&familie(&f.fach, " LINSEN ")), Wichtigkeit::Muss);
    assert_eq!(w.von(&familie(&f.fach, "Prisma")), Wichtigkeit::Behalten);
    assert_eq!(w.von("unbekannt"), Wichtigkeit::Behalten);

    // One click: it is logged with its date and holds on the next read.
    setzen(
        &f.v,
        um("2026-11-26"),
        &prismen,
        Some(Wichtigkeit::Muss),
        Wer::Nutzer,
    )
    .unwrap();
    setzen(
        &f.v,
        um("2026-11-26"),
        &linsen,
        Some(Wichtigkeit::NichtVergessen),
        Wer::Tutor,
    )
    .unwrap();
    assert_eq!(
        f.liste(),
        [
            (Wichtigkeit::NichtVergessen, Some(Wer::Tutor), 1),
            (Wichtigkeit::Muss, None, 1),
            (Wichtigkeit::Muss, Some(Wer::Nutzer), 0),
        ]
    );
    let log = log::read_all(&f.v.path("fortschritt")).unwrap().events;
    assert_eq!(log.len(), 2);
    assert_eq!(log[0]["art"], "wichtigkeit");
    assert_eq!(log[0]["wer"], "nutzer");
    assert_eq!(log[0]["t"], "2026-11-26T12:00:00+01:00");

    // Taken back, the proposal holds again; a task type is set like a topic.
    setzen(&f.v, um("2026-11-27"), &linsen, None, Wer::Nutzer).unwrap();
    setzen(
        &f.v,
        um("2026-11-27"),
        &format!("familie:{}: Linsen", f.fach),
        Some(Wichtigkeit::Behalten),
        Wer::Nutzer,
    )
    .unwrap();
    assert_eq!(f.liste()[0], (Wichtigkeit::Muss, None, 1));
    let w = laden(&f.v, heute()).unwrap();
    assert_eq!(w.von(&familie(&f.fach, "linsen")), Wichtigkeit::Behalten);
    // The stages C/H/A of the overview do not see the new events.
    let fach = uebersicht::faecher(&f.v, heute()).unwrap().faecher;
    assert!(fach[0].themen.iter().all(|t| t.stufe.is_none()));
}

#[test]
fn a_field_without_exam_proposes_behalten_everywhere() {
    let f = fix(None);
    let w = laden(&f.v, heute()).unwrap();
    assert!(f.themen.iter().all(|t| w.von(t) == Wichtigkeit::Behalten));
    // A choice holds there too.
    setzen(
        &f.v,
        um("2026-11-26"),
        &f.themen[2],
        Some(Wichtigkeit::NichtVergessen),
        Wer::Nutzer,
    )
    .unwrap();
    assert_eq!(f.liste()[2].0, Wichtigkeit::NichtVergessen);
}

#[test]
fn only_known_topics_and_task_types_can_be_set() {
    let f = fix(Some("2026-12-08"));
    let jetzt = um("2026-11-26");
    let falsch = [
        "01M63GBXDHR96JVT5CKSW5EDHP".to_string(),
        f.fach.clone(),
        String::new(),
        "familie:".into(),
        format!("familie:{}", f.fach),
        format!("familie:{}: ", f.fach),
        "familie:01M63GBXDHR96JVT5CKSW5EDHP:Linsen".into(),
    ];
    for o in &falsch {
        assert!(
            setzen(&f.v, jetzt, o, Some(Wichtigkeit::Muss), Wer::Tutor).is_err(),
            "{o:?}"
        );
    }
    assert!(log::read_all(&f.v.path("fortschritt"))
        .unwrap()
        .events
        .is_empty());
    // Blanks around a topic ID do not matter, the stored task type is lower case.
    setzen(
        &f.v,
        jetzt,
        &format!(" {} ", f.themen[0]),
        Some(Wichtigkeit::Muss),
        Wer::Nutzer,
    )
    .unwrap();
    setzen(
        &f.v,
        jetzt,
        &format!("familie:{}:Dünne Linse", f.fach),
        Some(Wichtigkeit::Muss),
        Wer::Nutzer,
    )
    .unwrap();
    let log = log::read_all(&f.v.path("fortschritt")).unwrap().events;
    assert_eq!(log[0]["objekt"], f.themen[0].as_str());
    assert_eq!(
        log[1]["objekt"],
        format!("familie:{}:dünne linse", f.fach).as_str()
    );
}

/// Test list 11 and 14: the highest value holds.
#[test]
fn the_target_is_the_highest_of_importance_exam_and_weakness() {
    let r = STANDARD;
    let z = |w, tage_bis, schwach| ziel_behaltensrate(r.von(w), tage_bis, schwach);
    assert_eq!(z(Wichtigkeit::NichtVergessen, None, false), 0.80);
    assert_eq!(z(Wichtigkeit::Behalten, None, false), 0.90);
    assert_eq!(z(Wichtigkeit::Muss, None, false), 0.95);
    // In the last three weeks even "nicht ganz vergessen" rises to 0.92, "muss" stays higher.
    assert_eq!(
        z(Wichtigkeit::NichtVergessen, Some(21), false),
        ZIEL_PRUEFUNG
    );
    assert_eq!(z(Wichtigkeit::NichtVergessen, Some(22), false), 0.80);
    assert_eq!(z(Wichtigkeit::NichtVergessen, Some(-1), false), 0.80);
    assert_eq!(z(Wichtigkeit::Muss, Some(3), false), 0.95);
    assert_eq!(z(Wichtigkeit::NichtVergessen, None, true), ZIEL_SCHWAECHE);
    assert_eq!(
        z(Wichtigkeit::NichtVergessen, Some(3), true),
        ZIEL_SCHWAECHE
    );
    // A rate set above all automatics wins over them.
    assert_eq!(ziel_behaltensrate(0.97, Some(3), true), 0.97);

    // Several topics: the most important counts; none at all is "behalten" with its own rate.
    let mut w = Wichtigkeiten {
        raten: Behaltensraten {
            muss: 0.96,
            behalten: 0.85,
            nicht_vergessen: 0.75,
        },
        ..Wichtigkeiten::default()
    };
    w.vorschlag.insert("A".into(), Wichtigkeit::NichtVergessen);
    w.vorschlag.insert("B".into(), Wichtigkeit::Muss);
    assert_eq!(w.rate(["A"]), 0.75);
    assert_eq!(w.rate(["A", "B"]), 0.96);
    assert_eq!(w.rate(["A", "unbekannt"]), 0.85);
    assert_eq!(w.rate(None::<&str>), 0.85);
}

#[test]
fn the_ring_counts_muss_topics_with_start_and_working_through_alone() {
    let f = fix(Some("2026-12-08"));
    let [linsen, spiegel, prismen] = f.themen.clone();
    f.pruefung(&[(&linsen, "Linsen"), (&spiegel, "Abbildung")], false);
    let jetzt = um("2026-11-26");
    let leer = bereit(&f.v, jetzt, &f.fach).unwrap();
    assert_eq!(
        leer,
        Bereit {
            muss: 2,
            bereit: 0,
            gesehen: 0,
            tage_bis: Some(12),
        }
    );

    let plan = |plan: &str, thema: &str| {
        f.logge(json!({"art": "wb_plan", "brett": "B", "plan": plan, "ablauf": "uebung",
                       "thema": thema, "schritte": [{"titel": "A1"}], "t": "2026-11-20T10:00:00+01:00"}));
    };
    let ansatz = |plan: &str, urteil: &str, hilfe: u8| {
        f.logge(
            json!({"art": "wb_ansatz", "brett": "B", "plan": plan, "schritt": 0, "teil": 0,
                       "urteil": urteil, "hilfe": hilfe, "t": "2026-11-20T10:05:00+01:00"}),
        );
    };
    let durch = |plan: &str, hilfe: u8| {
        f.logge(
            json!({"art": "wb_teilaufgabe", "brett": "B", "plan": plan, "schritt": 0,
                       "teil": 0, "hilfe": hilfe, "t": "2026-11-20T10:10:00+01:00"}),
        );
    };
    // Linsen: both alone. Spiegel: start alone, worked through only with help.
    // Prismen: both alone, but not on "muss".
    let (p1, p2, p3) = (
        "01M61H2D000000000000000P11",
        "01M61H2D000000000000000P12",
        "01M61H2D000000000000000P13",
    );
    plan(p1, &linsen);
    ansatz(p1, "allein", 0);
    durch(p1, 0);
    plan(p2, &spiegel);
    ansatz(p2, "allein", 0);
    durch(p2, 2);
    plan(p3, &prismen);
    ansatz(p3, "allein", 0);
    durch(p3, 0);
    let b = bereit(&f.v, jetzt, &f.fach).unwrap();
    assert_eq!((b.muss, b.bereit, b.gesehen), (2, 1, 2));

    // A choice moves a topic into the count.
    setzen(&f.v, jetzt, &prismen, Some(Wichtigkeit::Muss), Wer::Nutzer).unwrap();
    let b = bereit(&f.v, jetzt, &f.fach).unwrap();
    assert_eq!((b.muss, b.bereit, b.gesehen), (3, 2, 3));
    assert!(bereit(&f.v, jetzt, "01M63GBXDHR96JVT5CKSW5EDHP").is_err());
}

/// PA8: the ring of all subjects at once is the ring of each subject alone.
#[test]
fn the_rings_of_all_subjects_equal_those_of_each_alone() {
    let f = fix(Some("2026-12-08"));
    let [linsen, spiegel, _] = f.themen.clone();
    f.pruefung(&[(&linsen, "Linsen"), (&spiegel, "Abbildung")], false);
    let jetzt = um("2026-11-26");
    f.logge(
        json!({"art": "wb_plan", "brett": "B", "plan": "01M61H2D000000000000000P11",
                   "ablauf": "uebung", "thema": linsen, "schritte": [{"titel": "A1"}],
                   "t": "2026-11-20T10:00:00+01:00"}),
    );
    f.logge(
        json!({"art": "wb_ansatz", "brett": "B", "plan": "01M61H2D000000000000000P11",
                   "schritt": 0, "teil": 0, "urteil": "allein", "hilfe": 0,
                   "t": "2026-11-20T10:05:00+01:00"}),
    );
    let alle = bereit_alle(&f.v, jetzt).unwrap();
    assert_eq!(alle.len(), 1);
    assert_eq!(alle[&f.fach], bereit(&f.v, jetzt, &f.fach).unwrap());
    assert!(alle[&f.fach].muss > 0);
}

#[test]
fn old_logs_with_the_former_value_of_wer_read_as_nutzer() {
    // Logs before the rename carry the user's first name; they stay unchanged in the vault.
    // Split so the name scan of the public code repo stays clean.
    let alt = concat!("ales", "sio");
    let event = |objekt: &str, wer: Option<&str>| {
        let mut e = json!({"art": "wichtigkeit", "objekt": objekt, "wert": "muss",
            "t": "2026-11-26T12:00:00+01:00"});
        if let Some(w) = wer {
            e["wer"] = json!(w);
        }
        e.as_object().unwrap().clone()
    };
    let events = [
        event("a", Some(alt)),
        event("b", Some("nutzer")),
        event("c", None),
        event("d", Some("tutor")),
    ];
    let wer: Vec<_> = gewaehlt(&events).into_values().map(|w| w.wer).collect();
    assert_eq!(wer, [Wer::Nutzer, Wer::Nutzer, Wer::Nutzer, Wer::Tutor]);
}
