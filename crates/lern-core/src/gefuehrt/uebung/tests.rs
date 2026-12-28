use std::path::Path;

use serde_json::json;

use super::*;
use crate::gefuehrt::{beleg_melden, Beleg};

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
const KNOTEN: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";
const FACH_ORDNER: &str = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";
const FREMD: &str = "01M61H2CRWABBTQCJQ6750P1XX";

fn vault() -> (tempfile::TempDir, Vault) {
    fn kopiere(von: &Path, nach: &Path) {
        std::fs::create_dir_all(nach).unwrap();
        for e in std::fs::read_dir(von).unwrap() {
            let e = e.unwrap();
            let ziel = nach.join(e.file_name());
            if e.file_type().unwrap().is_dir() {
                kopiere(&e.path(), &ziel);
            } else {
                std::fs::copy(e.path(), ziel).unwrap();
            }
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let beispiel = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let v = Vault::open(dir.path()).unwrap();
    v.set_device("test").unwrap();
    (dir, v)
}

fn zeilen(v: &Vault) -> Vec<log::Event> {
    log::read_all(&v.path(ORDNER)).unwrap().events
}

fn arten(v: &Vault) -> Vec<String> {
    zeilen(v)
        .iter()
        .map(|e| e["art"].as_str().unwrap().to_string())
        .collect()
}

fn aus_lektion(schritt: &str) -> Stellen {
    Stellen {
        lektion: Some(LEKTION.into()),
        schritt: Some(schritt.into()),
        client: "tutor".into(),
        ..Stellen::default()
    }
}

fn hilfe(aufgabe: &str, art: HilfeArt) -> Helfen {
    Helfen {
        aufgabe: aufgabe.into(),
        art,
        stufe: None,
        versuch: None,
        weiss_nicht: false,
        text: None,
    }
}

fn abgelehnt<T: std::fmt::Debug>(r: Result<T>) -> String {
    match r {
        Err(GefuehrtFehler::Gesperrt(m)) => m,
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_task_of_a_lesson_comes_without_solution_and_hints() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    assert!(g.aufgabe.text.contains("Für welches"));
    assert_eq!(g.aufgabe.loesung, None);
    assert!(g.aufgabe.hinweise.is_empty());
    assert_eq!(g.aufgabe.hinweise_gesamt, 3);
    assert_eq!(arten(&v), ["tutor_start", "tutor_aufgabe"]);
    let z = zeilen(&v);
    assert_eq!(z[0]["modus"], "begleiten");
    assert_eq!(z[0]["modell"], "tutor");
    assert_eq!(
        z[0]["lektionen"],
        json!([]),
        "the task names its lesson, the session does not"
    );
    assert_eq!(z[1]["schritt"], "s-ansatz");
    // The session is one of the app: it opens there like any other.
    let s = TutorSitzung::lade(&v, g.sitzung.parse().unwrap()).unwrap();
    assert_eq!(s.aktuelle_aufgabe().unwrap().id, g.aufgabe.id);
}

#[test]
fn a_dry_run_checks_everything_and_writes_nothing() {
    let (_d, v) = vault();
    stellen(&v, &aus_lektion("s-ansatz"), true).unwrap();
    assert!(zeilen(&v).is_empty());
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    let mut h = hilfe(&g.aufgabe.id, HilfeArt::Loesung);
    h.versuch = Some("omega = D/m".into());
    let probe = helfen(&v, &h, true).unwrap();
    assert!(probe.text.contains("Zweimal ableiten"));
    assert_eq!(zeilen(&v).len(), 2, "a dry run appends nothing");
}

#[test]
fn an_unknown_or_held_back_task_is_refused() {
    let (d, v) = vault();
    for s in [
        aus_lektion("s-gibt-es-nicht"),
        // A step without a task.
        aus_lektion("s-wette"),
        Stellen {
            lektion: Some(FREMD.into()),
            ..Stellen::default()
        },
        Stellen {
            lektion: Some("keine-id".into()),
            ..Stellen::default()
        },
    ] {
        assert!(abgelehnt(stellen(&v, &s, false)).contains("gibt es nicht"));
    }
    assert!(abgelehnt(stellen(&v, &Stellen::default(), false)).contains("`text`"));
    let unbekannt = helfen(&v, &hilfe(FREMD, HilfeArt::Hinweis), false);
    assert!(abgelehnt(unbekannt).contains("gibt es nicht"));
    assert!(zeilen(&v).is_empty());

    // Set before the exam was held back: from then on nothing of it opens.
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    let ordner = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join("01M61H2E0000000000000000P2-wise.md"),
        format!("---\nid: 01M61H2E0000000000000000P2\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: ['{LEKTION}']\n---\nGeheim.\n"),
    )
    .unwrap();
    let vorher = zeilen(&v).len();
    assert!(abgelehnt(stellen(&v, &aus_lektion("s-periode"), false)).contains("zurückgehalten"));
    for art in [HilfeArt::Hinweis, HilfeArt::Vorrechnen, HilfeArt::Loesung] {
        let mut h = hilfe(&g.aufgabe.id, art);
        h.weiss_nicht = true;
        h.text = Some("x".into());
        assert!(abgelehnt(helfen(&v, &h, false)).contains("zurückgehalten"));
    }
    assert_eq!(zeilen(&v).len(), vorher, "not even the attempt");
}

#[test]
fn no_help_before_an_attempt() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    for (art, wort) in [
        (HilfeArt::Hinweis, "Hinweise"),
        (HilfeArt::Vorrechnen, "Vorrechnen"),
        (HilfeArt::Loesung, "Lösung"),
    ] {
        let mut h = hilfe(&g.aufgabe.id, art);
        h.text = Some("Schritt".into());
        let m = abgelehnt(helfen(&v, &h, false));
        assert!(m.contains(wort) && m.contains("Versuch"), "{m}");
    }
    assert_eq!(arten(&v), ["tutor_start", "tutor_aufgabe"]);
}

#[test]
fn hints_come_one_rung_after_the_other_and_end_at_three() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    let mut h = hilfe(&g.aufgabe.id, HilfeArt::Hinweis);
    h.weiss_nicht = true;
    h.stufe = Some(2);
    let m = abgelehnt(helfen(&v, &h, false));
    assert!(m.contains("Stufe 1"), "{m}");
    assert_eq!(
        zeilen(&v).len(),
        2,
        "a refused rung writes not even the attempt"
    );

    let mut texte = Vec::new();
    for stufe in 1..=3 {
        let mut h = hilfe(&g.aufgabe.id, HilfeArt::Hinweis);
        h.stufe = Some(stufe);
        h.versuch = (stufe == 1).then(|| "Ich setze ein.".to_string());
        // A text of the tutor is not used where the lesson has its rung.
        h.text = Some("eigener Hinweis".into());
        let r = helfen(&v, &h, false).unwrap();
        assert_eq!(r.aufgabe.hinweise.len() as u64, stufe);
        assert_eq!(r.hilfe, json!(stufe));
        texte.push(r.text);
    }
    assert!(
        texte[0].contains("zweimal") && texte[2].starts_with("Es muss"),
        "{texte:?}"
    );
    let vierter = abgelehnt(helfen(&v, &hilfe(&g.aufgabe.id, HilfeArt::Hinweis), false));
    assert!(vierter.contains("keinen weiteren"), "{vierter}");
    let z = zeilen(&v);
    let hinweise: Vec<_> = z.iter().filter(|e| e["art"] == "tutor_hinweis").collect();
    assert_eq!(hinweise.len(), 3);
    assert_eq!(hinweise[2]["stufe"], 3);
    assert!(hinweise.iter().all(|e| e.get("text").is_none()));
}

#[test]
fn a_brought_task_gets_its_rungs_and_solution_from_the_tutor() {
    let (_d, v) = vault();
    let g = stellen(
        &v,
        &Stellen {
            text: Some("Ein Stein fällt 20 m. Wie lange?".into()),
            client: "tutor".into(),
            ..Stellen::default()
        },
        false,
    )
    .unwrap();
    assert_eq!(g.aufgabe.quelle, "eigen");
    let mut h = hilfe(&g.aufgabe.id, HilfeArt::Hinweis);
    h.weiss_nicht = true;
    assert!(abgelehnt(helfen(&v, &h, false)).contains("`text`"));
    h.text = Some("Welche Bewegung ist das?".into());
    assert_eq!(
        helfen(&v, &h, false).unwrap().text,
        "Welche Bewegung ist das?"
    );

    let mut vor = hilfe(&g.aufgabe.id, HilfeArt::Vorrechnen);
    vor.text = Some("$s = \\frac{1}{2} g t^2$".into());
    let r = helfen(&v, &vor, false).unwrap();
    assert_eq!(
        r.hilfe,
        json!(3),
        "a step done for him weighs like the last rung"
    );

    let mut l = hilfe(&g.aufgabe.id, HilfeArt::Loesung);
    assert!(abgelehnt(helfen(&v, &l, false)).contains("`text`"));
    l.text = Some("$t = 2\\,\\mathrm{s}$".into());
    let r = helfen(&v, &l, false).unwrap();
    assert_eq!(r.aufgabe.loesung.as_deref(), Some("$t = 2\\,\\mathrm{s}$"));
    assert!(r.aufgabe.loesung_vom_tutor);
    assert_eq!(r.hilfe, json!("vorgerechnet"));
    // Nothing to do for him once the solution is open.
    assert!(abgelehnt(helfen(&v, &vor, false)).contains("schon offen"));
    assert_eq!(
        arten(&v),
        [
            "tutor_start",
            "tutor_aufgabe",
            "tutor_versuch",
            "tutor_hinweis",
            "tutor_vorgerechnet",
            "tutor_loesung"
        ]
    );
}

#[test]
fn a_task_made_up_by_the_tutor_says_so() {
    let (_d, v) = vault();
    let g = stellen(
        &v,
        &Stellen {
            text: Some("Wie lang ist die Periode bei D = 9 N/m?".into()),
            loesung: Some("T = 2π/3 s".into()),
            vom_tutor: true,
            ..Stellen::default()
        },
        false,
    )
    .unwrap();
    assert_eq!(
        (g.aufgabe.quelle.as_str(), g.aufgabe.geprueft),
        ("tutor", false)
    );
    assert_eq!(
        g.aufgabe.loesung, None,
        "its own solution waits for the attempt too"
    );
    let mut l = hilfe(&g.aufgabe.id, HilfeArt::Loesung);
    l.weiss_nicht = true;
    assert_eq!(helfen(&v, &l, false).unwrap().text, "T = 2π/3 s");
}

#[test]
fn a_session_takes_the_next_task_only_after_the_last_one_is_through() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    let weiter = Stellen {
        sitzung: Some(g.sitzung.clone()),
        ..aus_lektion("s-periode")
    };
    assert!(abgelehnt(stellen(&v, &weiter, false)).contains("noch eine Aufgabe offen"));
    let mut l = hilfe(&g.aufgabe.id, HilfeArt::Loesung);
    l.weiss_nicht = true;
    helfen(&v, &l, false).unwrap();
    let zweite = stellen(&v, &weiter, false).unwrap();
    assert_eq!(zweite.sitzung, g.sitzung);
    // The first task is no longer the one being worked on.
    let alt = abgelehnt(helfen(&v, &hilfe(&g.aufgabe.id, HilfeArt::Loesung), false));
    assert!(alt.contains("nicht mehr dran"), "{alt}");
    // Without `schritt` the next task of the lesson this session has not used.
    let mut l = hilfe(&zweite.aufgabe.id, HilfeArt::Loesung);
    l.weiss_nicht = true;
    helfen(&v, &l, false).unwrap();
    let dritte = stellen(
        &v,
        &Stellen {
            sitzung: Some(g.sitzung.clone()),
            lektion: Some(LEKTION.into()),
            ..Stellen::default()
        },
        false,
    )
    .unwrap();
    assert!(
        dritte.aufgabe.text.contains("Wovon hängt"),
        "{}",
        dritte.aufgabe.text
    );
}

#[test]
fn evidence_on_a_task_carries_at_least_the_help_it_got() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    let mut h = hilfe(&g.aufgabe.id, HilfeArt::Hinweis);
    h.versuch = Some("omega = D/m".into());
    helfen(&v, &h, false).unwrap();
    let b = |hilfe: serde_json::Value| Beleg {
        knoten: vec![KNOTEN.into()],
        ergebnis: "richtig".into(),
        hilfe: Some(hilfe),
        form: Some("schritt".into()),
        aufgabe: Some(g.aufgabe.id.clone()),
        ..Beleg::default()
    };
    // The model forgot the hint: the core does not.
    let (sitzung, _) = beleg_melden(&v, &b(json!(0))).unwrap();
    assert_eq!(sitzung.to_string(), g.sitzung);
    beleg_melden(&v, &b(json!("vorgerechnet"))).unwrap();
    let z = zeilen(&v);
    let belege: Vec<_> = z.iter().filter(|e| e["art"] == "tutor_beleg").collect();
    assert_eq!(belege[0]["hilfe"], 1);
    assert_eq!(belege[0]["aufgabe"], g.aufgabe.id.as_str());
    assert_eq!(belege[1]["hilfe"], "vorgerechnet", "more help stays");

    let fremde_sitzung = Beleg {
        sitzung: Some(Id::new().to_string()),
        ..b(json!(0))
    };
    assert!(abgelehnt(beleg_melden(&v, &fremde_sitzung)).contains("passt nicht"));
    let unbekannt = Beleg {
        aufgabe: Some(FREMD.into()),
        ..b(json!(0))
    };
    assert!(abgelehnt(beleg_melden(&v, &unbekannt)).contains("gibt es nicht"));
    assert_eq!(
        zeilen(&v).len(),
        z.len(),
        "a refused piece of evidence writes nothing"
    );
}

#[test]
fn a_guided_session_of_the_app_is_out_of_reach() {
    let (_d, v) = vault();
    let start = |modus| Start {
        thema: "Federpendel".into(),
        modus,
        verbindung: None,
        modell: "m".into(),
        aufwand: "low".into(),
        lektionen: vec![LEKTION.parse().unwrap()],
        quelle: None,
    };
    let mut ueben = TutorSitzung::starte(&v, start(TutorModus::Ueben)).unwrap();
    let lehren = TutorSitzung::starte(&v, start(TutorModus::Lehren)).unwrap();
    // "Aufgabe begleiten" of the app: also `begleiten`, but its tutor answers in the app.
    let begleiten = TutorSitzung::starte(&v, start(TutorModus::Begleiten)).unwrap();
    for id in [ueben.id, lehren.id, begleiten.id] {
        let s = Stellen {
            sitzung: Some(id.to_string()),
            ..aus_lektion("s-ansatz")
        };
        assert!(abgelehnt(stellen(&v, &s, false)).contains("führt die App"));
    }
    // A task set by the app's button: its help stays with the app's buttons.
    ueben
        .aktion(crate::gefuehrt::TutorAktion::VaultAufgabe)
        .unwrap();
    let a = ueben.aktuelle_aufgabe().unwrap().id.clone();
    let vorher = zeilen(&v).len();
    for art in [HilfeArt::Hinweis, HilfeArt::Vorrechnen, HilfeArt::Loesung] {
        let mut h = hilfe(&a, art);
        h.weiss_nicht = true;
        h.text = Some("x".into());
        assert!(abgelehnt(helfen(&v, &h, false)).contains("führt die App"));
    }
    assert_eq!(zeilen(&v).len(), vorher);
}

#[test]
fn after_help_with_an_attempt_the_app_does_not_wait_for_a_tutor_turn() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    assert_eq!(zeilen(&v)[0]["von"], "werkzeug");
    let id = g.sitzung.parse().unwrap();
    for art in [HilfeArt::Hinweis, HilfeArt::Vorrechnen, HilfeArt::Loesung] {
        let mut h = hilfe(&g.aufgabe.id, art);
        h.versuch = Some("omega = D/m".into());
        h.text = Some("Schritt".into());
        helfen(&v, &h, false).unwrap();
        // The tutor answered in the conversation; the app must not show "the tutor's turn".
        assert!(!TutorSitzung::lade(&v, id).unwrap().zug_offen(), "{art:?}");
    }
}

#[test]
fn setting_tasks_again_and_again_adds_nothing_to_the_learning_state() {
    let (_d, v) = vault();
    let jetzt = chrono::Local::now().fixed_offset();
    let knoten: Id = KNOTEN.parse().unwrap();
    let vorher = crate::gehirn::lernstand(&v, jetzt).unwrap();
    for _ in 0..3 {
        stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    }
    let nachher = crate::gehirn::lernstand(&v, jetzt).unwrap();
    assert_eq!(nachher.knoten(knoten), vorher.knoten(knoten));
}

#[test]
fn a_step_done_for_him_is_one_step_not_the_way() {
    let (_d, v) = vault();
    let g = stellen(&v, &aus_lektion("s-ansatz"), false).unwrap();
    let mut h = hilfe(&g.aufgabe.id, HilfeArt::Vorrechnen);
    h.weiss_nicht = true;
    h.text = Some("x".repeat(MAX_SCHRITT_ZEICHEN + 1));
    assert!(abgelehnt(helfen(&v, &h, false)).contains(&MAX_SCHRITT_ZEICHEN.to_string()));
    assert_eq!(zeilen(&v).len(), 2, "neither the step nor the attempt");
    h.text = Some("x".repeat(MAX_SCHRITT_ZEICHEN));
    assert!(helfen(&v, &h, false).is_ok());
}
