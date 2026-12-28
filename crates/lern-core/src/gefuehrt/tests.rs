use std::path::Path;

use serde_json::json;

use super::zug::{
    WERKZEUG_AUFGABE, WERKZEUG_BEWERTUNG, WERKZEUG_KNOTEN, WERKZEUG_PLAN, WERKZEUG_SCHRITT,
};
use super::*;
use crate::fortschritt;
use crate::log;

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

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

fn start(modus: TutorModus, lektionen: Vec<Id>) -> Start {
    Start {
        quelle: None,
        thema: "Federpendel".into(),
        modus,
        verbindung: None,
        modell: "claude-haiku-5-5".into(),
        aufwand: "low".into(),
        lektionen,
    }
}

fn lehren(v: &Vault) -> TutorSitzung {
    TutorSitzung::starte(v, start(TutorModus::Lehren, vec![])).unwrap()
}

fn ueben(v: &Vault) -> TutorSitzung {
    let lektion = LEKTION.parse().unwrap();
    TutorSitzung::starte(v, start(TutorModus::Ueben, vec![lektion])).unwrap()
}

fn eingabe(text: &str) -> TutorAktion {
    TutorAktion::Eingabe {
        text: text.into(),
        sicherheit: Some(70),
        weiss_nicht: false,
    }
}

fn versuch(text: &str) -> TutorAktion {
    TutorAktion::Versuch {
        text: text.into(),
        sicherheit: None,
        weiss_nicht: false,
    }
}

fn plan() -> Value {
    json!({"stand": "Kann Kräfte, hakt bei Schwingungen.", "schritte": [
        {"titel": "Rückstellkraft", "ziel": "Sie benennt die Kraft."},
        {"titel": "Bewegungsgleichung", "ziel": "Er stellt sie auf."},
    ]})
}

fn bis_zum_plan(s: &mut TutorSitzung) {
    s.antwort("Was zieht die Masse zurück?").unwrap();
    s.aktion(eingabe("Die Feder.")).unwrap();
    s.werkzeug(WERKZEUG_PLAN, &plan()).unwrap();
    s.antwort("So gehe ich vor. Passt das?").unwrap();
}

fn tutor_aufgabe(s: &mut TutorSitzung) {
    let w = s
        .werkzeug(
            WERKZEUG_AUFGABE,
            &json!({"aufgabe": "Wie groß ist $\\omega$?", "loesung": "GEHEIME-LOESUNG",
                    "hinweise": ["GEHEIM-1", "GEHEIM-2", "GEHEIM-3"]}),
        )
        .unwrap();
    assert_eq!(w.runde2, Runde2::Nie);
    s.antwort(w.fest.as_deref().unwrap()).unwrap();
}

fn html(s: &TutorSitzung) -> String {
    serde_json::to_string(&s.ansicht().unwrap()).unwrap()
}

#[test]
fn teaching_runs_probe_plan_and_the_three_parts_of_each_step() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Probe);
    // The first question is due, but only the learner's click fetches it.
    assert!(s.zug_offen());
    assert!(s.aktion(eingabe("zu früh")).is_err());

    bis_zum_plan(&mut s);
    let a = s.ansicht().unwrap();
    assert_eq!(a.phase, TutorPhase::Plan);
    assert_eq!(a.plan.len(), 2);
    assert!(!a.zug_offen, "the plan waits for the learner");

    s.aktion(TutorAktion::PlanOk).unwrap();
    let a = s.ansicht().unwrap();
    assert_eq!(
        (a.phase, a.teil),
        (TutorPhase::Schritt, Some(TutorTeil::Vorhersagen))
    );
    assert_eq!(a.plan[0].stand, TutorPlanStand::Aktuell);
    assert!(a.zug_offen);

    s.antwort("Was passiert bei doppelter Masse?").unwrap();
    s.aktion(eingabe("Langsamer.")).unwrap();
    assert_eq!(s.ansicht().unwrap().teil, Some(TutorTeil::Erklaeren));
    s.antwort("Stimmt, denn. Was folgt für die Periode?")
        .unwrap();
    assert_eq!(s.ansicht().unwrap().teil, Some(TutorTeil::Pruefen));

    // The step only ends through a tool call after the answer to the check.
    let w = s.werkzeug(WERKZEUG_SCHRITT, &json!({})).unwrap();
    assert!(w.fehler);
    s.aktion(eingabe("Wurzel zwei mal länger.")).unwrap();
    let w = s.werkzeug(WERKZEUG_SCHRITT, &json!({})).unwrap();
    assert_eq!((w.fehler, w.runde2), (false, Runde2::Immer));
    let a = s.ansicht().unwrap();
    assert_eq!(a.teil, Some(TutorTeil::Vorhersagen));
    assert_eq!(a.plan[0].stand, TutorPlanStand::Besucht);
    assert_eq!(a.plan[1].stand, TutorPlanStand::Aktuell);

    s.antwort("Und jetzt?").unwrap();
    s.aktion(eingabe("Vermutung.")).unwrap();
    s.antwort("Erklärung. Frage?").unwrap();
    s.aktion(eingabe("Antwort.")).unwrap();
    let w = s.werkzeug(WERKZEUG_SCHRITT, &json!({})).unwrap();
    assert_eq!(w.runde2, Runde2::WennLeer);
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Rueckblick);
}

#[test]
fn a_plan_can_only_be_replaced_before_it_is_accepted() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    bis_zum_plan(&mut s);
    s.aktion(eingabe("Lieber ohne den ersten Schritt."))
        .unwrap();
    assert!(!s.werkzeug(WERKZEUG_PLAN, &plan()).unwrap().fehler);
    s.antwort("Jetzt besser?").unwrap();
    s.aktion(TutorAktion::PlanOk).unwrap();
    assert!(s.werkzeug(WERKZEUG_PLAN, &plan()).unwrap().fehler);
}

#[test]
fn a_plan_outside_the_limits_is_refused() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    let eins = json!({"stand": "x", "schritte": [{"titel": "a", "ziel": "b"}]});
    assert!(s.werkzeug(WERKZEUG_PLAN, &eins).unwrap().fehler);
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Probe);
}

#[test]
fn no_turn_without_a_reason() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    s.antwort("Erste Frage?").unwrap();
    assert!(s.zugplan(Zugart::Weiter).is_err(), "the learner is on turn");
    s.aktion(eingabe("Antwort")).unwrap();
    assert!(s.zugplan(Zugart::Weiter).is_ok());
    assert!(s.zugplan(Zugart::NeueAufgabe).is_err());
    assert!(s.zugplan(Zugart::Vorschlaege).is_err());
}

#[test]
fn hint_and_solution_stay_shut_before_an_attempt() {
    let (_d, v) = vault();
    let mut s = ueben(&v);
    tutor_aufgabe(&mut s);
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert!(!a.geprueft, "a generated task is marked");
    assert_eq!(a.hinweise_gesamt, 3);
    assert!(!a.hinweis_moeglich && !a.loesung_moeglich);
    assert!(s.aktion(TutorAktion::Hinweis).is_err());
    assert!(s.aktion(TutorAktion::Loesung).is_err());
    // Neither the view nor the model's context holds them yet.
    assert!(!html(&s).contains("GEHEIM"));
    assert!(!s.stand_text().contains("GEHEIM"));

    s.aktion(versuch("Mein Ansatz")).unwrap();
    assert!(s
        .zugplan(Zugart::Weiter)
        .unwrap()
        .kontext
        .contains("GEHEIME-LOESUNG"));
    assert!(
        !html(&s).contains("GEHEIM"),
        "the view opens only on a click"
    );
    s.antwort("Wo bricht es?").unwrap();

    s.aktion(TutorAktion::Hinweis).unwrap();
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert_eq!(a.hinweise, ["GEHEIM-1"], "one rung per click");
    assert!(!html(&s).contains("GEHEIM-2"));
    s.aktion(TutorAktion::Hinweis).unwrap();
    s.aktion(TutorAktion::Hinweis).unwrap();
    assert!(s.aktion(TutorAktion::Hinweis).is_err());

    s.aktion(TutorAktion::Loesung).unwrap();
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert_eq!(a.loesung.as_deref(), Some("GEHEIME-LOESUNG"));
    assert!(a.abgeschlossen);
    assert!(s.aktion(versuch("Zu spät")).is_err());
}

#[test]
fn dont_know_counts_as_an_attempt_and_costs_no_call() {
    let (_d, v) = vault();
    let mut s = ueben(&v);
    tutor_aufgabe(&mut s);
    s.aktion(TutorAktion::Versuch {
        text: String::new(),
        sicherheit: Some(90),
        weiss_nicht: true,
    })
    .unwrap();
    assert!(!s.zug_offen());
    assert!(s.ansicht().unwrap().aufgabe.unwrap().loesung_moeglich);
}

#[test]
fn only_one_task_at_a_time() {
    let (_d, v) = vault();
    let mut s = ueben(&v);
    tutor_aufgabe(&mut s);
    assert!(s.zugplan(Zugart::NeueAufgabe).is_err());
    assert!(s.aktion(TutorAktion::VaultAufgabe).is_err());
    s.aktion(versuch("Ansatz")).unwrap();
    let w = s
        .werkzeug(WERKZEUG_BEWERTUNG, &json!({"ergebnis": "richtig"}))
        .unwrap();
    assert!(!w.fehler);
    s.antwort("Sitzt. Was trägt?").unwrap();
    assert!(s.ansicht().unwrap().aufgabe.unwrap().abgeschlossen);
    assert!(s.zugplan(Zugart::NeueAufgabe).is_ok());
}

#[test]
fn vault_tasks_come_with_their_hints_and_are_not_repeated() {
    let (_d, v) = vault();
    let mut s = ueben(&v);
    let vorher = s.ansicht().unwrap().vault_aufgaben;
    assert!(vorher > 0, "the example lesson has a task");
    s.aktion(TutorAktion::VaultAufgabe).unwrap();
    let a = s.ansicht().unwrap();
    let aufgabe = a.aufgabe.unwrap();
    assert!(aufgabe.geprueft);
    assert_eq!(aufgabe.quelle, "vault");
    assert_eq!(a.vault_aufgaben, vorher - 1);
    assert!(aufgabe.loesung.is_none());
}

#[test]
fn a_broken_task_from_the_model_changes_nothing() {
    let (_d, v) = vault();
    let mut s = ueben(&v);
    let w = s
        .werkzeug(WERKZEUG_AUFGABE, &json!({"aufgabe": "Ohne Lösung"}))
        .unwrap();
    assert!(w.fehler && w.fest.is_some());
    assert!(s.ansicht().unwrap().aufgabe.is_none());
}

#[test]
fn a_session_comes_back_from_the_log_as_it_was_left() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    bis_zum_plan(&mut s);
    s.aktion(TutorAktion::PlanOk).unwrap();
    s.antwort("Vorhersage?").unwrap();
    s.aktion(eingabe("Vermutung")).unwrap();
    let neu = TutorSitzung::lade(&v, s.id()).unwrap();
    assert_eq!(neu.ansicht().unwrap(), s.ansicht().unwrap());
    assert_eq!(neu.ansicht().unwrap().teil, Some(TutorTeil::Erklaeren));
    assert!(neu.zug_offen(), "the unanswered input is not lost");
    assert!(matches!(
        TutorSitzung::lade(&v, Id::new()),
        Err(GefuehrtFehler::Unbekannt)
    ));
}

#[test]
fn lade_blocks_session_when_lesson_becomes_held_back() {
    let (_d, v) = vault();
    let s = ueben(&v);
    assert!(TutorSitzung::lade(&v, s.id()).is_ok());

    let fach = crate::objekte::list(&v, crate::objekte::Typ::Fach)
        .unwrap()
        .0
        .into_iter()
        .next()
        .unwrap();
    let fach_id = fach.id().unwrap();
    let p_dir = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&p_dir).unwrap();
    let pruefung = Id::new();
    std::fs::write(
        p_dir.join(format!("{pruefung}-geheim.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: [{LEKTION}]\n---\n"
        ),
    )
    .unwrap();

    assert!(matches!(
        TutorSitzung::lade(&v, s.id()),
        Err(GefuehrtFehler::Gesperrt(_))
    ));
}

#[test]
fn the_end_needs_own_words_and_proposals_land_in_the_inbox_only() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    assert!(s
        .aktion(TutorAktion::Beenden {
            kernaussage: "  ".into()
        })
        .is_err());
    s.aktion(TutorAktion::Beenden {
        kernaussage: "Die Feder zieht zurück.".into(),
    })
    .unwrap();
    let a = s.ansicht().unwrap();
    assert_eq!(a.phase, TutorPhase::Ende);
    assert!(a.vorschlaege_moeglich && !a.eingabe_moeglich && !a.zug_offen);
    assert!(s
        .zugplan(Zugart::Vorschlaege)
        .unwrap()
        .kontext
        .contains("Die Feder zieht zurück."));

    let knoten_vorher = std::fs::read_dir(v.path("knoten")).unwrap().count();
    let viele: Vec<Value> = (0..12)
        .map(|i| json!({"titel": format!("Aussage {i}"), "aussage": format!("Satz {i}."), "art": "quatsch"}))
        .chain([json!({"titel": "Aussage 0", "aussage": "Doppelt.", "art": "formel"})])
        .collect();
    let w = s
        .werkzeug(WERKZEUG_KNOTEN, &json!({"knoten": viele}))
        .unwrap();
    assert_eq!(w.runde2, Runde2::Nie);
    assert!(w.fest.unwrap().contains('7'));
    assert_eq!(
        std::fs::read_dir(v.path("knoten")).unwrap().count(),
        knoten_vorher
    );

    let a = s.ansicht().unwrap();
    assert_eq!(a.vorschlaege.len(), MAX_VORSCHLAEGE);
    assert!(a
        .vorschlaege
        .iter()
        .all(|k| k.pfad.starts_with("eingang/knoten/")));
    let doc = crate::frontmatter::read(&v.root().join(&a.vorschlaege[0].pfad)).unwrap();
    assert_eq!(doc.get_str("typ"), Some("knoten"));
    assert_eq!(
        doc.get_str("art"),
        Some("aussage"),
        "an unknown kind falls back"
    );
    assert_eq!(doc.get_str("aussage"), Some("Satz 0."));
    let quellen = doc.meta.get("quellen").unwrap().as_sequence().unwrap();
    assert_eq!(
        quellen[0].as_str(),
        Some(format!("sitzung:{}", s.id()).as_str())
    );

    // Once per session, also after loading it again.
    let mut neu = TutorSitzung::lade(&v, s.id()).unwrap();
    assert!(neu.zugplan(Zugart::Vorschlaege).is_err());
    assert!(
        neu.werkzeug(WERKZEUG_KNOTEN, &json!({"knoten": []}))
            .unwrap()
            .fehler
    );
}

#[test]
fn the_tutors_count_is_separate_from_the_levels() {
    let (_d, v) = vault();
    let stufen = || {
        let e = log::read_all(&v.path("fortschritt")).unwrap().events;
        format!(
            "{:?}",
            fortschritt::stand(&e, fortschritt::standard_abstand)
        )
    };
    let vorher = stufen();
    let mut s = lehren(&v);
    bis_zum_plan(&mut s);
    s.aktion(TutorAktion::PlanOk).unwrap();
    s.antwort("Vorhersage?").unwrap();
    s.aktion(eingabe("Vermutung")).unwrap();
    s.antwort("Erklärung. Frage?").unwrap();
    s.aktion(eingabe("Antwort")).unwrap();
    s.werkzeug(WERKZEUG_SCHRITT, &json!({})).unwrap();
    s.aktion(TutorAktion::Beenden {
        kernaussage: "Satz.".into(),
    })
    .ok();
    let mut u = ueben(&v);
    tutor_aufgabe(&mut u);
    u.aktion(versuch("Ansatz")).unwrap();
    u.werkzeug(WERKZEUG_BEWERTUNG, &json!({"ergebnis": "richtig"}))
        .unwrap();

    assert_eq!(stufen(), vorher);
    // Nor does a lesson count as worked on.
    assert!(crate::lernen::lektionen(&v)
        .unwrap()
        .iter()
        .all(|l| !l.begonnen));
    assert_eq!(
        super::fortschritt(&v).unwrap(),
        TutorFortschritt {
            sitzungen: 2,
            beendet: 1,
            schritte_verstanden: 1,
            aufgaben: 1,
            aufgaben_richtig: 1,
        }
    );
}

#[test]
fn the_list_shows_sessions_with_their_cost_and_ignores_lessons() {
    let (_d, v) = vault();
    let s = lehren(&v);
    let mut lektion = log::Event::new();
    lektion.insert("art".into(), "tutor".into());
    lektion.insert("sitzung".into(), Id::new().to_string().into());
    log::append(&v.path("sitzungen"), "test", lektion).unwrap();
    let id = ki::reserviere(
        &v,
        "gefuehrt",
        "claude-haiku-5-5",
        1,
        10,
        100,
        Some(s.id()),
        None,
    )
    .unwrap();
    let aufruf = Aufruf {
        zweck: "gefuehrt".into(),
        modell: "claude-haiku-5-5".into(),
        prompt_version: 1,
        verbrauch: ki::Verbrauch {
            tokens_ein: 1000,
            tokens_aus: 1000,
            ..Default::default()
        },
        sitzung: Some(s.id()),
        verbindung: None,
    };
    ki::schreibe_ausgabe(&v, id, &aufruf).unwrap();
    let l = liste(&v).unwrap();
    assert_eq!(l.len(), 1);
    assert_eq!(l[0].id, s.id().to_string());
    assert!((l[0].kosten_usd - aufruf.kosten_usd()).abs() < 1e-9);
    assert_eq!(s.ansicht().unwrap().kosten_usd, l[0].kosten_usd);
}

#[test]
fn prompts_ship_valid_and_a_vault_file_overrides_them() {
    let (_d, v) = vault();
    let s = lehren(&v);
    let plan = s.zugplan(Zugart::Weiter).unwrap();
    assert!(plan.prompt.text.contains("Jetzt misst du"));
    assert_eq!(
        plan.nachrichten,
        vec![(true, "Mein Thema: Federpendel".to_string())]
    );
    let ordner = v.path("prompts").join("tutor");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join("gefuehrt-probe.md"),
        "---\nid: 01M62K1T0RPR0MPT00000000B1\ntyp: prompt\nschema: 1\ntitel: Eigen\nversion: 7\n---\nEigener Text.\n",
    )
    .unwrap();
    let plan = s.zugplan(Zugart::Weiter).unwrap();
    assert!(plan.prompt.text.contains("Eigener Text."));
    assert_eq!(plan.prompt.version, 7);
}

#[test]
fn search_finds_lessons_by_topic_words_and_ignores_filler() {
    let (_d, v) = vault();
    let t = finde(&v, "Ich will Federpendeln verstehen").unwrap();
    assert_eq!(t.first().map(|t| t.lektion.as_str()), Some(LEKTION));
    assert!(finde(&v, "Quantenchromodynamik").unwrap().is_empty());
    assert!(finde(&v, "was und wie").unwrap().is_empty());
}

#[test]
fn context_from_lessons_holds_no_answers() {
    let (_d, v) = vault();
    let t = inhalte::kontext(&v, &[LEKTION.parse().unwrap()]);
    assert!(t.contains("Bewegungsgleichung"), "{t}");
    for verborgen in ["sqrt(D/m)", "Woher kommt die 2", "Zweimal ableiten ergibt"] {
        assert!(!t.contains(verborgen), "{verborgen} in {t}");
    }
}

fn begleiten(v: &Vault) -> TutorSitzung {
    TutorSitzung::starte(v, start(TutorModus::Begleiten, vec![])).unwrap()
}

fn eigene(s: &mut TutorSitzung, loesung: Option<&str>) {
    s.aktion(TutorAktion::EigeneAufgabe {
        text: "Blatt 3, Aufgabe 2".into(),
        loesung: loesung.map(str::to_string),
    })
    .unwrap();
}

#[test]
fn a_brought_task_opens_nothing_before_the_attempt() {
    let (_d, v) = vault();
    let mut s = begleiten(&v);
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Ueben);
    assert!(s.zugplan(Zugart::NeueAufgabe).is_err());
    eigene(&mut s, Some("Die Lösung"));
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert_eq!(a.quelle, "eigen");
    assert_eq!(a.hinweise_gesamt, 3);
    assert!(!a.hinweis_live && !a.loesung_moeglich);
    assert!(s.zugplan(Zugart::Hinweis).is_err());
    assert!(s.aktion(TutorAktion::Loesung).is_err());
    // The solution the learner brought is not in the context yet.
    assert!(!s.stand_text().contains("Die Lösung"));

    s.aktion(versuch("Mein Ansatz")).unwrap();
    assert!(s.stand_text().contains("Die Lösung"));
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert!(a.hinweis_live);
    assert!(a.loesung_moeglich);
    // A solution exists, so asking for it costs nothing and nobody writes one.
    assert!(!a.loesung_live);
    s.aktion(TutorAktion::Loesung).unwrap();
    assert_eq!(
        s.ansicht().unwrap().aufgabe.unwrap().loesung.as_deref(),
        Some("Die Lösung")
    );
}

#[test]
fn live_rungs_climb_one_at_a_time_and_stop_at_three() {
    let (_d, v) = vault();
    let mut s = begleiten(&v);
    eigene(&mut s, None);
    s.aktion(versuch("Mein Ansatz")).unwrap();
    s.antwort("Wo bricht es?").unwrap();
    for stufe in 1..=3 {
        let plan = s.zugplan(Zugart::Hinweis).unwrap();
        assert_eq!(plan.ablage, Ablage::Hinweis);
        assert!(plan
            .kontext
            .contains(&format!("Hinweisleiter: {stufe} von 3")));
        s.ablegen(plan.ablage, &format!("Stufe {stufe}")).unwrap();
    }
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert_eq!(a.hinweise, ["Stufe 1", "Stufe 2", "Stufe 3"]);
    assert!(!a.hinweis_live);
    assert!(s.zugplan(Zugart::Hinweis).is_err());

    // Rebuilt from the log it is the same session.
    let neu = TutorSitzung::lade(&v, s.id()).unwrap();
    assert_eq!(neu.ansicht().unwrap().aufgabe.unwrap().hinweise.len(), 3);
}

#[test]
fn a_solution_from_the_tutor_says_so() {
    let (_d, v) = vault();
    let mut s = begleiten(&v);
    eigene(&mut s, None);
    assert!(s.zugplan(Zugart::Loesung).is_err());
    s.aktion(versuch("Mein Ansatz")).unwrap();
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert!(a.loesung_live);
    let plan = s.zugplan(Zugart::Loesung).unwrap();
    s.ablegen(plan.ablage, "So geht es.").unwrap();
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    assert_eq!(a.loesung.as_deref(), Some("So geht es."));
    assert!(a.loesung_vom_tutor);
    assert!(a.abgeschlossen);
}

#[test]
fn prepared_rungs_go_first_and_the_tutor_only_fills_the_rest() {
    let (_d, v) = vault();
    let lektion = LEKTION.parse().unwrap();
    let mut s = TutorSitzung::starte(&v, start(TutorModus::Begleiten, vec![lektion])).unwrap();
    assert!(s.ansicht().unwrap().vault_aufgaben > 0);
    s.aktion(TutorAktion::VaultAufgabe).unwrap();
    s.aktion(versuch("Mein Ansatz")).unwrap();
    s.antwort("Wo bricht es?").unwrap();
    let a = s.ansicht().unwrap().aufgabe.unwrap();
    if a.hinweis_moeglich {
        assert!(!a.hinweis_live, "the prepared rung comes first");
        assert!(s.zugplan(Zugart::Hinweis).is_err());
    }
}

fn mit_quelle(v: &Vault) -> Id {
    let seiten = [
        crate::quelltext::SeitenText {
            seite: 7,
            text: "Das Federpendel schwingt harmonisch.".into(),
        },
        crate::quelltext::SeitenText {
            seite: 8,
            text: "Kristallgitter und Phononen.".into(),
        },
    ];
    let q = crate::quelltext::ablegen(v, "skript.pdf", &seiten, None).unwrap();
    q.id.unwrap().parse().unwrap()
}

fn fragen(v: &Vault, quelle: Option<Id>) -> Result<TutorSitzung> {
    TutorSitzung::starte(
        v,
        Start {
            quelle,
            ..start(TutorModus::Quelle, vec![])
        },
    )
}

#[test]
fn a_question_on_a_source_needs_one_with_text() {
    let (_d, v) = vault();
    assert!(fragen(&v, None).is_err());
    assert!(fragen(&v, Some(Id::new())).is_err());
    assert!(fragen(&v, Some(mit_quelle(&v))).is_ok());
}

#[test]
fn the_code_picks_the_pages_and_checks_the_reference() {
    let (_d, v) = vault();
    let mut s = fragen(&v, Some(mit_quelle(&v))).unwrap();
    assert_eq!(s.ansicht().unwrap().pdf.unwrap().datei, "skript.pdf");
    s.aktion(eingabe("Wie schwingt das Federpendel?")).unwrap();
    let plan = s.zugplan(Zugart::Weiter).unwrap();
    assert!(plan.kontext.contains("### Seite 7"));
    assert!(!plan.kontext.contains("Phononen"));

    s.antwort("Harmonisch (Seite 7), nicht wie auf Seite 99.")
        .unwrap();
    let n = s.ansicht().unwrap().nachrichten.pop().unwrap();
    assert_eq!(n.seiten, [7]);
    assert!(s.ansicht().unwrap().eingabe_moeglich);
}

#[test]
fn a_question_the_source_has_nothing_on_costs_nothing_and_stays_with_the_learner() {
    let (_d, v) = vault();
    let q = mit_quelle(&v);
    let mut s = TutorSitzung::starte(
        &v,
        Start {
            quelle: Some(q),
            thema: "Quantenchromodynamik".into(),
            ..start(TutorModus::Quelle, vec![])
        },
    )
    .unwrap();
    assert!(s.aktion(eingabe("Was ist ein Gluon?")).is_err());
    assert!(s.ansicht().unwrap().nachrichten.is_empty());
    assert!(!s.zug_offen());
}

#[test]
fn the_brain_goes_into_the_context_as_finished_data() {
    let (_d, v) = vault();
    let lektion = LEKTION.parse().unwrap();
    let s = TutorSitzung::starte(&v, start(TutorModus::Lehren, vec![lektion])).unwrap();
    let b = s.gehirnbild().unwrap();
    assert!(!b.themen.is_empty(), "the lesson names its topic");
    assert!(!b.knoten.is_empty());
    assert!(
        !b.fehlt.is_empty(),
        "nothing done yet, so it is all still missing"
    );
    assert!(b.sitzt.is_empty());
    assert!(b.fach.is_some());
    let kontext = s.stand_text();
    assert!(kontext.contains("Sein Stand aus dem Gehirn"), "{kontext}");
    assert!(kontext.contains("Fehlt noch"));
}

/// The prerequisites a lesson names show up as at its start, not only premises from `folgt_aus`.
#[test]
fn the_prerequisites_of_a_lesson_go_into_the_brain() {
    const OFFEN: &str = "01M61H2D2M8Z9H78PY1GW8TQPM";
    let (_d, v) = vault();
    let lektion: Id = LEKTION.parse().unwrap();
    let pfad = crate::objekte::find(&v, lektion).unwrap().unwrap().path;
    let text = std::fs::read_to_string(&pfad).unwrap().replacen(
        "ki: geprueft",
        &format!("ki: geprueft\nvoraussetzungen: [{OFFEN}]"),
        1,
    );
    std::fs::write(&pfad, text).unwrap();
    let s = TutorSitzung::starte(&v, start(TutorModus::Lehren, vec![lektion])).unwrap();
    let b = s.gehirnbild().unwrap();
    assert_eq!(
        b.voraussetzungen.first().map(|z| z.id.as_str()),
        Some(OFFEN)
    );
}

#[test]
fn a_topic_the_brain_does_not_know_changes_nothing() {
    let (_d, v) = vault();
    let s = TutorSitzung::starte(
        &v,
        Start {
            thema: "Sauerteig backen".into(),
            ..start(TutorModus::Lehren, vec![])
        },
    )
    .unwrap();
    let b = s.gehirnbild().unwrap();
    assert!(b.fach.is_none() && b.knoten.is_empty() && b.material.is_empty());
    assert!(!s.stand_text().contains("Gehirn"));
}

#[test]
fn only_material_of_the_session_can_be_offered_and_only_at_the_right_time() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    let e = json!({"ziel": "applet:erfunden"});
    assert!(s.werkzeug(zug::WERKZEUG_MATERIAL, &e).unwrap().fehler);
    assert!(s.ansicht().unwrap().angebote.is_empty());
}

fn beendet(v: &Vault) -> TutorSitzung {
    let lektion = LEKTION.parse().unwrap();
    let mut s = TutorSitzung::starte(v, start(TutorModus::Lehren, vec![lektion])).unwrap();
    s.aktion(TutorAktion::Beenden {
        kernaussage: "Die Feder zieht zurück.".into(),
    })
    .unwrap();
    s
}

#[test]
fn the_page_keeps_the_core_statement_and_belongs_to_the_brain() {
    let (_d, v) = vault();
    let mut s = lehren(&v);
    assert!(s.zugplan(Zugart::Seite).is_err(), "only at the end");
    let mut s2 = beendet(&v);
    assert!(s2.ansicht().unwrap().seite_moeglich);
    assert!(s2.zugplan(Zugart::Seite).is_ok());
    let text = "## Was trägt\n\nEs gilt $F=-Dx$, siehe [[01M61H2CRWABBTQCJQ6750P1X2|erfunden]].";
    let w = s2
        .werkzeug(zug::WERKZEUG_SEITE, &json!({"text": text}))
        .unwrap();
    assert!(w.fest.is_some());

    let a = s2.ansicht().unwrap();
    let id: Id = a.seite.clone().unwrap().id.parse().unwrap();
    assert!(!a.seite_moeglich);
    let n = crate::notizen::lesen(&v, id).unwrap();
    assert!(n.text.contains("> Die Feder zieht zurück."));
    assert!(n.text.contains("$F=-Dx$"));
    // A lesson is no node of this page, so the link is taken back to its text.
    assert!(!n.text.contains("[["));
    assert!(n.text.contains("erfunden"));
    assert!(!n.themen.is_empty() && !n.knoten.is_empty() && n.fach.is_some());
    // It is a page of its own, the note of the topic stays free for the learner.
    assert_eq!(crate::notiz::notiz_lesen(&v, n.themen[0]).unwrap(), None);

    assert!(s2.zugplan(Zugart::Seite).is_err());
    assert!(
        s2.werkzeug(zug::WERKZEUG_SEITE, &json!({"text": "x"}))
            .unwrap()
            .fehler
    );
    let _ = &mut s;
}

#[test]
fn a_session_outside_of_any_subject_leaves_a_free_page() {
    let (_d, v) = vault();
    let mut s = TutorSitzung::starte(
        &v,
        Start {
            thema: "Sauerteig backen".into(),
            ..start(TutorModus::Lehren, vec![])
        },
    )
    .unwrap();
    s.aktion(TutorAktion::Beenden {
        kernaussage: "Mehl und Zeit.".into(),
    })
    .unwrap();
    s.werkzeug(
        zug::WERKZEUG_SEITE,
        &json!({"text": "Geht auch ohne Fach."}),
    )
    .unwrap();
    let id: Id = s.ansicht().unwrap().seite.unwrap().id.parse().unwrap();
    let n = crate::notizen::lesen(&v, id).unwrap();
    assert!(n.fach.is_none() && n.themen.is_empty() && n.knoten.is_empty());
}

#[test]
fn proposals_name_the_extra_repetition_in_minutes() {
    assert_eq!(last_min(0), 0);
    assert!(last_min(1) >= 3);
    assert!(last_min(MAX_VORSCHLAEGE) >= 7 * last_min(1) - 7);
}

#[test]
fn a_session_of_a_new_kind_reads_like_any_other_in_the_list() {
    let (_d, v) = vault();
    begleiten(&v);
    let z = liste(&v).unwrap();
    assert_eq!(z[0].modus, TutorModus::Begleiten);
}

/// 0.8, G1: `tutor_nachricht` reads optional response metrics (`modell`, `aufwand`, `dauer_ms`,
/// `erstes_wort_ms`, `werkzeug_runden`), while old lines without them keep `None`.
#[test]
fn tutor_message_reads_optional_metrics_and_old_lines_without_them() {
    let (_d, v) = vault();
    let id = Id::new();
    let mut s = TutorSitzung::leer(&v, id);
    s.schreibe(
        "tutor_start",
        json!({"thema": "Optik", "modus": "frei", "modell": "m", "aufwand": "low", "lektionen": []}),
    )
    .unwrap();
    s.schreibe(
        "tutor_nachricht",
        json!({"rolle": "tutor", "text": "Alte Antwort."}),
    )
    .unwrap();
    s.schreibe(
        "tutor_nachricht",
        json!({
            "rolle": "tutor",
            "text": "Neue Antwort.",
            "modell": "claude-haiku-4-5",
            "aufwand": "low",
            "dauer_ms": 1850,
            "erstes_wort_ms": 420,
            "werkzeug_runden": 1,
        }),
    )
    .unwrap();

    let geladen = TutorSitzung::lies(&v, id).unwrap();
    assert_eq!(geladen.nachrichten.len(), 2);
    let alt = &geladen.nachrichten[0];
    assert_eq!(alt.modell, None);
    assert_eq!(alt.aufwand, None);
    assert_eq!(alt.dauer_ms, None);
    assert_eq!(alt.erstes_wort_ms, None);
    assert_eq!(alt.werkzeug_runden, None);

    let neu = &geladen.nachrichten[1];
    assert_eq!(neu.modell.as_deref(), Some("claude-haiku-4-5"));
    assert_eq!(neu.aufwand.as_deref(), Some("low"));
    assert_eq!(neu.dauer_ms, Some(1850));
    assert_eq!(neu.erstes_wort_ms, Some(420));
    assert_eq!(neu.werkzeug_runden, Some(1));
}

#[test]
fn starte_blocks_withheld_exam_lessons_and_pdfs() {
    let (_d, v) = vault();
    let fach = Id::new();
    let lektion = Id::new();
    let pruefung = Id::new();
    let quelle = Id::new();
    let pfad_l = v
        .path("faecher/test/lektionen")
        .join(format!("{lektion}-l.md"));
    std::fs::create_dir_all(pfad_l.parent().unwrap()).unwrap();
    std::fs::write(
        &pfad_l,
        format!("---\nid: {lektion}\ntyp: lektion\nschema: 1\ntitel: Teil 1\nfach: {fach}\n---\n## A {{#s-a}}\nText\n"),
    )
    .unwrap();
    let pfad_q = v.path("quellen").join(format!("{quelle}-q.md"));
    std::fs::create_dir_all(pfad_q.parent().unwrap()).unwrap();
    std::fs::write(
        &pfad_q,
        format!(
            "---\nid: {quelle}\ntyp: quelle\nschema: 1\ntitel: Klausur\ndatei: Klausur.pdf\n---\n"
        ),
    )
    .unwrap();
    let pfad_p = v
        .path("faecher/test/pruefungen")
        .join(format!("{pruefung}-p.md"));
    std::fs::create_dir_all(pfad_p.parent().unwrap()).unwrap();
    std::fs::write(
        v.path("faecher/test/fach.md"),
        format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Test\n---\n"),
    )
    .unwrap();
    std::fs::write(
        &pfad_p,
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: Klausur.pdf\nteilaufgaben:\n  - nr: \"1\"\n    punkte: 10\n    lektionen:\n      - {lektion}\n---\n"
        ),
    )
    .unwrap();

    let err_l = TutorSitzung::starte(&v, start(TutorModus::Ueben, vec![lektion])).unwrap_err();
    assert!(err_l.to_string().contains("zurückgehaltenen Prüfung"));

    let mut q_start = start(TutorModus::Lehren, vec![]);
    q_start.quelle = Some(quelle);
    let err_q = TutorSitzung::starte(&v, q_start).unwrap_err();
    assert!(err_q.to_string().contains("zurückgehaltenen Prüfung"));
}

#[test]
fn aufgabe_stellen_requires_ueben_phase_mode_and_no_open_task() {
    let (_d, v) = vault();
    let payload = json!({
        "aufgabe": "Berechne F.",
        "loesung": "F = m a",
        "hinweise": ["Newton 2"]
    });

    // Wrong phase/mode (Lehren / Probe): rejected.
    let mut lehren = TutorSitzung::starte(&v, start(TutorModus::Lehren, vec![])).unwrap();
    let w = lehren.werkzeug("aufgabe_stellen", &payload).unwrap();
    assert!(w.fehler);
    assert!(w.text.contains("Üben"));

    // Begleiten mode (even in Ueben phase): rejected.
    let mut begleiten = TutorSitzung::starte(&v, start(TutorModus::Begleiten, vec![])).unwrap();
    let w = begleiten.werkzeug("aufgabe_stellen", &payload).unwrap();
    assert!(w.fehler);
    assert!(w.text.contains("Üben"));

    // Ueben mode & phase: accepted once, then rejected while open.
    let mut ueben = TutorSitzung::starte(&v, start(TutorModus::Ueben, vec![])).unwrap();
    let w1 = ueben.werkzeug("aufgabe_stellen", &payload).unwrap();
    assert!(!w1.fehler);
    let w2 = ueben.werkzeug("aufgabe_stellen", &payload).unwrap();
    assert!(w2.fehler);
    assert!(w2.text.contains("noch eine Aufgabe offen"));
}

#[test]
fn session_roundtrips_optional_verbindung_and_defaults_old_events_to_none() {
    let (_d, v) = vault();
    let s = TutorSitzung::starte(
        &v,
        Start {
            verbindung: Some("abo".into()),
            ..start(TutorModus::Lehren, vec![])
        },
    )
    .unwrap();
    assert_eq!(s.verbindung(), Some("abo"));
    let geladen = TutorSitzung::lade(&v, s.id()).unwrap();
    assert_eq!(geladen.verbindung(), Some("abo"));
    assert_eq!(
        geladen.ansicht().unwrap().verbindung.as_deref(),
        Some("abo")
    );

    let alt = TutorSitzung::starte(&v, start(TutorModus::Lehren, vec![])).unwrap();
    assert_eq!(alt.verbindung(), None);
    let alt_geladen = TutorSitzung::lade(&v, alt.id()).unwrap();
    assert_eq!(alt_geladen.verbindung(), None);
    assert_eq!(alt_geladen.ansicht().unwrap().verbindung, None);
}
