//! Guided sessions against a scripted model: no network, no key. What is checked
//! here is what the app promises around a call: the rules of the core hold, the
//! money is accounted and nothing typed gets lost.

use std::collections::VecDeque;
use std::future::Future;
use std::path::Path;
use std::sync::Mutex;

use lern_core::dialog::{Bitte, Stop, WerkzeugAufruf, Zug};
use lern_core::gefuehrt::{Start, TutorAktion, TutorModus, TutorPhase, TutorSitzung, Zugart};
use lern_core::ki::{self, Verbrauch};
use lern_core::Vault;
use lern_ki_http::{
    gefuehrter_zug, wahl_gueltig, Anbieter, Anfrage, Antwort, Client, HttpFehler, Konfig, Sammler,
    StopGrund, Transport, TutorFehler, TutorPanel, Werkzeugaufruf, GEMINI_MODELLE, LEHR_MODELL,
    MODELLE, OPENAI_MODELLE,
};
use serde_json::{json, Value};

/// Answers from a script and keeps every request. An empty script is a failed test:
/// a call nobody planned must not go unnoticed.
struct Fake {
    antworten: Mutex<VecDeque<Result<Antwort, HttpFehler>>>,
    anfragen: Mutex<Vec<Anfrage>>,
    /// A subscription: no cost per call.
    gratis: bool,
}

impl Fake {
    fn neu(antworten: Vec<Result<Antwort, HttpFehler>>) -> Self {
        Fake {
            antworten: Mutex::new(antworten.into()),
            anfragen: Mutex::new(Vec::new()),
            gratis: false,
        }
    }

    fn zahl(&self) -> usize {
        self.anfragen.lock().unwrap().len()
    }

    fn anfrage(&self, i: usize) -> Anfrage {
        self.anfragen.lock().unwrap()[i].clone()
    }
}

impl Transport for Fake {
    fn modell(&self) -> &str {
        "claude-haiku-5-5"
    }

    fn max_tokens(&self) -> u32 {
        100
    }

    fn kostet(&self) -> bool {
        !self.gratis
    }

    fn sende(
        &self,
        anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        self.anfragen.lock().unwrap().push(anfrage.clone());
        let a = self
            .antworten
            .lock()
            .unwrap()
            .pop_front()
            .expect("an unplanned call to the model");
        if let Ok(a) = &a {
            for wort in a.text.split_inclusive(' ') {
                text(wort);
            }
        }
        async move { a }
    }
}

fn verbrauch() -> Verbrauch {
    Verbrauch {
        tokens_ein: 1000,
        tokens_aus: 100,
        ..Verbrauch::default()
    }
}

fn text(t: &str) -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: "claude-haiku-5-5".into(),
        text: t.into(),
        inhalt: vec![json!({"type": "text", "text": t})],
        werkzeug: None,
        stop: StopGrund::EndTurn,
        verbrauch: verbrauch(),
    })
}

fn werkzeug(vorher: &str, name: &str, eingabe: Value) -> Result<Antwort, HttpFehler> {
    let mut inhalt = vec![json!({"type": "thinking", "thinking": "", "signature": "sig-1"})];
    if !vorher.is_empty() {
        inhalt.push(json!({"type": "text", "text": vorher}));
    }
    inhalt.push(json!({"type": "tool_use", "id": "toolu_1", "name": name, "input": eingabe}));
    Ok(Antwort {
        modell: "claude-haiku-5-5".into(),
        text: vorher.into(),
        inhalt,
        werkzeug: Some(Werkzeugaufruf {
            id: "toolu_1".into(),
            name: name.into(),
            eingabe,
        }),
        stop: StopGrund::ToolUse,
        verbrauch: verbrauch(),
    })
}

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

fn sitzung(v: &Vault, modus: TutorModus) -> TutorSitzung {
    TutorSitzung::starte(
        v,
        Start {
            quelle: None,
            thema: "Federpendel".into(),
            modus,
            verbindung: None,
            modell: "claude-haiku-5-5".into(),
            aufwand: "low".into(),
            lektionen: vec![],
        },
    )
    .unwrap()
}

fn eingabe(t: &str) -> TutorAktion {
    TutorAktion::Eingabe {
        text: t.into(),
        sicherheit: None,
        weiss_nicht: false,
    }
}

fn plan() -> Value {
    json!({"stand": "Hakt bei Schwingungen.", "schritte": [
        {"titel": "Kraft", "ziel": "Benennt sie."},
        {"titel": "Gleichung", "ziel": "Stellt sie auf."},
    ]})
}

async fn zug(f: &Fake, s: &mut TutorSitzung, art: Zugart) -> (Result<String, TutorFehler>, String) {
    let mut live = String::new();
    let mut sammle = |t: &str| live.push_str(t);
    let r = gefuehrter_zug(f, s, art, &mut sammle).await;
    (r.map(|a| a.text), live)
}

#[tokio::test]
async fn a_turn_streams_a_short_answer_and_is_accounted() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![text("Die Feder zieht zurück.")]);
    let (a, live) = zug(&f, &mut s, Zugart::Weiter).await;
    let a = a.unwrap();
    // No question of the app's own (feedback of 6. 11.): the prompt asks for one about the matter.
    assert_eq!(a, "Die Feder zieht zurück.");
    assert_eq!(live, a, "the stream shows exactly the final text");

    let sent = f.anfrage(0);
    assert!(sent.system.contains("Jetzt misst du"));
    assert!(!sent.system.contains("Was der Lernende gerade sieht"));
    assert_eq!(
        sent.messages[0]["content"][0]["text"],
        "Mein Thema: Federpendel"
    );
    assert!(
        sent.messages[0]
            .to_string()
            .contains("Was der Lernende gerade sieht"),
        "volatile context must be attached to the user message"
    );
    assert_eq!(sent.tools.unwrap()[0]["name"], "plan_setzen");

    let neu = TutorSitzung::lade(&v, s.id()).unwrap().ansicht().unwrap();
    assert_eq!(neu.nachrichten.last().unwrap().text, a);
    assert!(neu.kosten_usd > 0.0);
    assert!(ki::ausgegeben_usd(&v).unwrap() > 0.0);
    assert!(!neu.zug_offen);
}

#[tokio::test]
async fn the_length_limit_holds_per_part() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let lang = "Ein Satz. ".repeat(20);
    let f = Fake::neu(vec![text(&lang)]);
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    let a = a.unwrap();
    assert!(a.matches("Ein Satz.").count() <= 3, "{a}");
}

#[tokio::test]
async fn the_plan_comes_through_a_tool_and_a_second_round_hands_the_reasoning_back() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![
        werkzeug("", "plan_setzen", plan()),
        text("Wir bauen von der Kraft aus auf. Passt das?"),
    ]);
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    assert_eq!(a.unwrap(), "Wir bauen von der Kraft aus auf. Passt das?");
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Plan);
    assert_eq!(f.zahl(), 2);

    let zweite = f.anfrage(1);
    assert_eq!(zweite.tool_choice, Some(json!({"type": "none"})));
    let n = zweite.messages.len();
    assert_eq!(zweite.messages[n - 2]["content"][0]["signature"], "sig-1");
    assert_eq!(
        zweite.messages[n - 1]["content"][0]["tool_use_id"],
        "toolu_1"
    );
    // The prefix of the first round stays byte for byte.
    assert_eq!(zweite.system, f.anfrage(0).system);
    assert_eq!(zweite.tools, f.anfrage(0).tools);
}

#[tokio::test]
async fn text_before_the_plan_saves_the_second_call() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![werkzeug(
        "So gehe ich vor. Passt das?",
        "plan_setzen",
        plan(),
    )]);
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    assert_eq!(a.unwrap(), "So gehe ich vor. Passt das?");
    assert_eq!(f.zahl(), 1);
}

#[tokio::test]
async fn a_finished_step_leads_to_the_next_prediction_in_the_same_turn() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![
        werkzeug("So gehe ich vor. Passt das?", "plan_setzen", plan()),
        text("Was passiert bei doppelter Masse?"),
        text("Erklärung. Was folgt daraus?"),
        werkzeug("Genau.", "schritt_fertig", json!({})),
        text("Was schätzt du für die Gleichung?"),
    ]);
    zug(&f, &mut s, Zugart::Weiter).await.0.unwrap();
    s.aktion(TutorAktion::PlanOk).unwrap();
    zug(&f, &mut s, Zugart::Weiter).await.0.unwrap();
    let nach_plan_ok = f.anfrage(1);
    let letzte = nach_plan_ok.messages.last().unwrap();
    assert_eq!(letzte["role"], "user");
    assert!(
        letzte.to_string().contains("Was der Lernende gerade sieht")
            && letzte.to_string().contains("Kraft"),
        "plan.kontext must reach the last user message after PlanOk: {letzte}"
    );
    s.aktion(eingabe("Langsamer")).unwrap();
    zug(&f, &mut s, Zugart::Weiter).await.0.unwrap();
    s.aktion(eingabe("Die Periode wächst")).unwrap();
    let (a, live) = zug(&f, &mut s, Zugart::Weiter).await;
    let a = a.unwrap();
    assert_eq!(a, "Genau.\n\nWas schätzt du für die Gleichung?");
    assert_eq!(live, a);
    assert_eq!(s.ansicht().unwrap().plan[1].titel, "Gleichung");
    assert!(!s.zug_offen());
}

#[tokio::test]
async fn a_new_task_never_shows_what_the_model_wrote_around_it() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Ueben);
    let aufgabe = json!({"aufgabe": "Wie groß ist $\\omega$?", "loesung": "GEHEIM",
                         "hinweise": ["a", "b", "c"]});
    let f = Fake::neu(vec![werkzeug(
        "Die Lösung ist GEHEIM.",
        "aufgabe_stellen",
        aufgabe,
    )]);
    let (a, live) = zug(&f, &mut s, Zugart::NeueAufgabe).await;
    let a = a.unwrap();
    assert!(a.contains("ungeprüft") && !a.contains("GEHEIM"), "{a}");
    assert_eq!(live, a, "the stream never shows what the model wrote");
    assert_eq!(f.zahl(), 1, "no second round next to the solution");
    let ansicht = s.ansicht().unwrap();
    assert!(!ansicht.aufgabe.unwrap().geprueft);
    assert!(!ansicht
        .nachrichten
        .iter()
        .any(|n| n.text.contains("GEHEIM")));
}

/// Three answers in the probe; the model keeps to the rules until the limit.
async fn probe_ausgeschoepft(s: &mut TutorSitzung) {
    let f = Fake::neu(vec![
        text("Was weißt du schon?"),
        text("Und die Kraft?"),
        text("Und die Periode?"),
    ]);
    for antwort in ["Etwas", "Hooke", "Zwei Pi"] {
        zug(&f, s, Zugart::Weiter).await.0.unwrap();
        s.aktion(eingabe(antwort)).unwrap();
    }
}

#[tokio::test]
async fn a_used_up_probe_ends_with_a_plan_even_if_the_model_keeps_asking() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    probe_ausgeschoepft(&mut s).await;
    let f = Fake::neu(vec![text("Noch eine vierte Frage: GEHEIM?")]);
    let (a, live) = zug(&f, &mut s, Zugart::Weiter).await;
    let a = a.unwrap();
    assert_eq!(live, a, "the fourth question never shows");
    assert!(!a.contains("GEHEIM"), "{a}");
    assert_eq!(f.zahl(), 1);
    let ansicht = s.ansicht().unwrap();
    assert_eq!(ansicht.phase, TutorPhase::Plan);
    assert_eq!(ansicht.plan.len(), 2);
    assert!(!ansicht.zug_offen);
    s.aktion(TutorAktion::PlanOk).unwrap();
}

#[tokio::test]
async fn a_broken_plan_at_the_limit_costs_no_second_round() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    probe_ausgeschoepft(&mut s).await;
    let f = Fake::neu(vec![werkzeug(
        "",
        "plan_setzen",
        json!({"stand": "?", "schritte": []}),
    )]);
    zug(&f, &mut s, Zugart::Weiter).await.0.unwrap();
    assert_eq!(f.zahl(), 1);
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Plan);
}

#[tokio::test]
async fn the_models_own_plan_at_the_limit_stands() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    probe_ausgeschoepft(&mut s).await;
    let f = Fake::neu(vec![werkzeug("Passt das?", "plan_setzen", plan())]);
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    assert_eq!(a.unwrap(), "Passt das?");
    assert_eq!(s.ansicht().unwrap().plan[0].titel, "Kraft");
}

#[tokio::test]
async fn an_attempt_is_judged_with_the_solution_in_the_context() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Ueben);
    let aufgabe = json!({"aufgabe": "Aufgabe", "loesung": "GEHEIM", "hinweise": ["a"]});
    let f = Fake::neu(vec![
        werkzeug("", "aufgabe_stellen", aufgabe),
        werkzeug("", "versuch_bewerten", json!({"ergebnis": "falsch"})),
        text("Der Ansatz bricht beim Vorzeichen. Woher kommt es?"),
    ]);
    zug(&f, &mut s, Zugart::NeueAufgabe).await.0.unwrap();
    assert!(!f.anfrage(0).system.contains("GEHEIM"));
    s.aktion(TutorAktion::Versuch {
        text: "Mein Ansatz".into(),
        sicherheit: Some(80),
        weiss_nicht: false,
    })
    .unwrap();
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    assert!(a.unwrap().ends_with('?'));
    let sent = f.anfrage(1);
    assert!(!sent.system.contains("GEHEIM"));
    let letzte = sent.messages.last().unwrap();
    assert!(letzte.to_string().contains("GEHEIM"));
    assert!(letzte["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Sicherheit: 80 %"));
    assert_eq!(
        s.ansicht().unwrap().aufgabe.unwrap().bewertung.as_deref(),
        Some("falsch")
    );
}

#[tokio::test]
async fn proposals_at_the_end_need_one_call_and_land_in_the_inbox() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    s.aktion(TutorAktion::Beenden {
        kernaussage: "Die Feder zieht zurück.".into(),
    })
    .unwrap();
    let knoten = json!({"knoten": [
        {"titel": "Rückstellkraft", "aussage": "Die Kraft zeigt zur Ruhelage.", "art": "aussage"},
    ]});
    let f = Fake::neu(vec![werkzeug("", "knoten_vorschlagen", knoten)]);
    let (a, _) = zug(&f, &mut s, Zugart::Vorschlaege).await;
    assert!(a.unwrap().contains("Eingang"));
    assert_eq!(f.zahl(), 1);
    let ansicht = s.ansicht().unwrap();
    assert_eq!(ansicht.vorschlaege.len(), 1);
    assert!(v.root().join(&ansicht.vorschlaege[0].pfad).exists());
}

#[tokio::test]
async fn the_budget_stops_before_the_call_and_the_session_survives() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    s.antwort("Erste Frage?").unwrap();
    s.aktion(eingabe("Meine Antwort")).unwrap();
    ki::setze_budget(&v, 0.0).unwrap();
    let f = Fake::neu(vec![]);
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    let fehler = a.unwrap_err();
    assert!(
        matches!(fehler, TutorFehler::BudgetStopp { .. }),
        "{fehler}"
    );
    assert!(fehler.to_string().contains("Budget-Stopp"));
    assert_eq!(f.zahl(), 0, "nothing goes out");
    assert_eq!(ki::ausgegeben_usd(&v).unwrap(), 0.0);

    // With budget back, the same click answers the same input.
    ki::setze_budget(&v, 1.0).unwrap();
    let mut neu = TutorSitzung::lade(&v, s.id()).unwrap();
    assert!(neu.zug_offen());
    let f = Fake::neu(vec![text("Gut. Und weiter?")]);
    assert_eq!(
        zug(&f, &mut neu, Zugart::Weiter).await.0.unwrap(),
        "Gut. Und weiter?"
    );
}

#[tokio::test]
async fn a_subscription_runs_without_budget_and_writes_no_expense() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    s.antwort("Erste Frage?").unwrap();
    s.aktion(eingabe("Meine Antwort")).unwrap();
    ki::setze_budget(&v, 0.0).unwrap();
    let f = Fake {
        gratis: true,
        ..Fake::neu(vec![text("Gut. Und weiter?")])
    };
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    assert_eq!(a.unwrap(), "Gut. Und weiter?");
    assert_eq!(ki::ausgegeben_usd(&v).unwrap(), 0.0);
    assert!(!v.root().join("ausgaben").exists());
}

#[tokio::test]
async fn a_lost_connection_keeps_the_input_for_the_next_click() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![Err(HttpFehler::KeineVerbindung("offline".into()))]);
    assert!(zug(&f, &mut s, Zugart::Weiter).await.0.is_err());
    assert!(s.zug_offen());
    assert!(s.ansicht().unwrap().nachrichten.is_empty());
    assert_eq!(
        ki::ausgegeben_usd(&v).unwrap(),
        0.0,
        "never sent, never billed"
    );
}

#[tokio::test]
async fn a_refusal_adds_nothing_to_the_session() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let mut abgelehnt = text("").unwrap();
    abgelehnt.stop = StopGrund::Refusal;
    let f = Fake::neu(vec![Ok(abgelehnt)]);
    let mut leer = |_: &str| {};
    let a = gefuehrter_zug(&f, &mut s, Zugart::Weiter, &mut leer)
        .await
        .unwrap();
    assert!(a.abgelehnt);
    assert!(s.ansicht().unwrap().nachrichten.is_empty());
    assert!(s.zug_offen());
}

#[tokio::test]
async fn a_failed_second_round_keeps_the_effect_of_the_tool() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![
        werkzeug("", "plan_setzen", plan()),
        Err(HttpFehler::Server { status: 529 }),
    ]);
    let mut leer = |_: &str| {};
    let a = gefuehrter_zug(&f, &mut s, Zugart::Weiter, &mut leer)
        .await
        .unwrap();
    assert_eq!(a.warnungen.len(), 1);
    assert_eq!(a.text, "");
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Plan);
}

#[tokio::test]
async fn no_turn_is_due_no_call_goes_out() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    s.antwort("Erste Frage?").unwrap();
    let f = Fake::neu(vec![]);
    assert!(zug(&f, &mut s, Zugart::Weiter).await.0.is_err());
    assert_eq!(f.zahl(), 0);
}

#[test]
fn one_turn_at_a_time_across_panel_and_session() {
    let panel = TutorPanel::neu();
    let eins = panel.belege().unwrap();
    assert!(matches!(panel.belege(), Err(TutorFehler::Beschaeftigt)));
    drop(eins);
    assert!(panel.belege().is_ok());
}

#[test]
fn only_offered_models_and_efforts_pass() {
    assert!(wahl_gueltig(LEHR_MODELL, "medium"));
    for liste in [MODELLE, OPENAI_MODELLE, GEMINI_MODELLE] {
        assert!(liste.iter().all(|m| wahl_gueltig(m.id, "low")));
    }
    assert!(MODELLE
        .iter()
        .all(|m| ki::preis(m.id) != ki::preis("unbekannt") || m.id == LEHR_MODELL));
    assert!(!wahl_gueltig("gpt", "low"));
    assert!(!wahl_gueltig(LEHR_MODELL, "max"));
}

struct FakeAnbieter {
    modell: &'static str,
    zuege: Mutex<VecDeque<Result<Zug, HttpFehler>>>,
    bitten: Mutex<Vec<Bitte>>,
}

impl Anbieter for FakeAnbieter {
    fn modell_name(&self) -> &str {
        self.modell
    }

    fn antwort_grenze(&self) -> u32 {
        100
    }

    fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
        50
    }

    fn sende_bitte(
        &self,
        bitte: &Bitte,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        self.bitten.lock().unwrap().push(bitte.clone());
        let z = self
            .zuege
            .lock()
            .unwrap()
            .pop_front()
            .expect("unplanned call");
        if let Ok(z) = &z {
            text(&z.text);
        }
        async move { z }
    }
}

#[tokio::test]
async fn guided_turn_runs_over_anbieter_with_tool_round() {
    let (_d, v) = vault();
    let mut s = TutorSitzung::starte(
        &v,
        Start {
            thema: "Federpendel".into(),
            modus: TutorModus::Lehren,
            verbindung: None,
            modell: "gemini-4-argon".into(),
            aufwand: "medium".into(),
            lektionen: vec![],
            quelle: None,
        },
    )
    .unwrap();
    let anbieter = FakeAnbieter {
        modell: "gemini-4-argon",
        zuege: Mutex::new(VecDeque::from([
            Ok(Zug {
                modell: "gemini-4-argon".into(),
                text: String::new(),
                aufrufe: vec![WerkzeugAufruf {
                    id: "call-1".into(),
                    name: "plan_setzen".into(),
                    eingabe: plan(),
                }],
                stop: Stop::Werkzeug,
                verbrauch: verbrauch(),
                roh: Some(json!([{"functionCall": {"name": "plan_setzen"}}])),
            }),
            Ok(Zug {
                modell: "gemini-4-argon".into(),
                text: "Wir starten bei der Rückstellkraft. Passt das?".into(),
                aufrufe: vec![],
                stop: Stop::Ende,
                verbrauch: verbrauch(),
                roh: None,
            }),
        ])),
        bitten: Mutex::new(Vec::new()),
    };
    let mut live = String::new();
    let antwort = gefuehrter_zug(&anbieter, &mut s, Zugart::Weiter, &mut |t| live.push_str(t))
        .await
        .unwrap();
    assert_eq!(
        antwort.text,
        "Wir starten bei der Rückstellkraft. Passt das?"
    );
    assert_eq!(live, antwort.text);
    assert_eq!(s.ansicht().unwrap().phase, TutorPhase::Plan);
    assert_eq!(anbieter.bitten.lock().unwrap().len(), 2);
}

#[test]
fn model_and_effort_reach_the_request() {
    let c = Client::neu(
        "sk-test",
        Konfig {
            modell: LEHR_MODELL.into(),
            aufwand: "high".into(),
            ..Konfig::default()
        },
    )
    .unwrap();
    let body = c.body(&Anfrage {
        system: "s".into(),
        messages: vec![],
        tools: None,
        tool_choice: None,
    });
    assert_eq!(body["model"], LEHR_MODELL);
    assert_eq!(body["output_config"]["effort"], "high");
}

#[test]
fn per_request_effort_overrides_output_config_effort() {
    let c = Client::neu(
        "sk-test",
        Konfig {
            modell: LEHR_MODELL.into(),
            aufwand: "medium".into(),
            ..Konfig::default()
        },
    )
    .unwrap();
    let anfrage = Anfrage {
        system: "s".into(),
        messages: vec![],
        tools: None,
        tool_choice: None,
    };
    assert_eq!(
        c.body_mit_aufwand(&anfrage, Some("low"))["output_config"]["effort"],
        "low"
    );
    assert_eq!(
        c.body_mit_aufwand(&anfrage, Some("high"))["output_config"]["effort"],
        "high"
    );
    assert_eq!(
        c.body_mit_aufwand(&anfrage, Some("invalid"))["output_config"]["effort"],
        "medium"
    );
    assert_eq!(
        c.body_mit_aufwand(&anfrage, None)["output_config"]["effort"],
        "medium"
    );
}

/// Decided 15. 11.: every call of a free question sends the fixed part (tools and rules) and the
/// conversation so far with prompt caching; where the learner is changes with every question and
/// sits behind the mark on `system`.
#[test]
fn a_call_with_tools_marks_the_fixed_part_and_the_conversation_for_the_cache() {
    use lern_core::skills;
    let c = Client::neu("sk-test", Konfig::default()).unwrap();
    let wahl = skills::waehle(skills::FREI);
    let system = |ansicht: &str| skills::system_text_mit(&wahl, ansicht, &["Kurven rot".into()]);
    let body = |ansicht: &str| {
        c.body(&Anfrage {
            system: system(ansicht),
            messages: vec![json!({"role": "user", "content": "Was ist ein Fluss?"})],
            tools: Some(json!([{"name": "lies", "description": "liest", "input_schema": {"type": "object"}}])),
            tool_choice: Some(json!({"type": "auto"})),
        })
    };
    let (a, b) = (
        body("Offenes Brett: Gauß, gesehen bis Schritt 2"),
        body("Offenes Brett: Gauß, gesehen bis Schritt 5"),
    );
    let ephemeral = json!({"type": "ephemeral"});
    assert_eq!(a["cache_control"], ephemeral, "the conversation so far");
    assert_eq!(a["system"][0]["cache_control"], ephemeral);
    assert!(a["system"][1].get("cache_control").is_none());
    // Byte for byte the same in front of the mark, whatever he looks at.
    assert_eq!(a["system"][0], b["system"][0]);
    assert_eq!(a["tools"], b["tools"]);
    assert_ne!(a["system"][1], b["system"][1]);
    let fest = a["system"][0]["text"].as_str().unwrap();
    assert!(fest.contains("Kurven rot") && !fest.contains("Schritt 2"));
    // Nothing of the text is lost by the split.
    let ganz = format!("{fest}{}", a["system"][1]["text"].as_str().unwrap());
    assert_eq!(ganz, system("Offenes Brett: Gauß, gesehen bis Schritt 2"));
    // Without a view the whole text is fixed.
    assert_eq!(body("")["system"].as_array().unwrap().len(), 1);

    // A call without tools is one of a kind: nothing to read back, so nothing is written.
    let einmal = c.body(&Anfrage {
        system: "s".into(),
        messages: vec![],
        tools: None,
        tool_choice: None,
    });
    assert_eq!(einmal["system"], "s");
    assert!(einmal.get("cache_control").is_none());
}

#[test]
fn signed_reasoning_comes_back_with_the_tool_call() {
    let mut s = Sammler::neu("claude-opus-5-5", 100);
    let mut body = String::new();
    for e in [
        json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 5}}}),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "abc"}}),
        json!({"type": "content_block_start", "index": 1, "content_block": {"type": "redacted_thinking", "data": "xyz"}}),
        json!({"type": "content_block_start", "index": 2, "content_block": {"type": "tool_use", "id": "t", "name": "w", "input": {}}}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 2}}),
        json!({"type": "message_stop"}),
    ] {
        body.push_str(&format!(
            "event: {}\ndata: {e}\n\n",
            e["type"].as_str().unwrap()
        ));
    }
    let mut gezeigt = String::new();
    let mut sammle = |t: &str| gezeigt.push_str(t);
    s.stueck(body.as_bytes(), &mut sammle).unwrap();
    let a = s.ende().unwrap();
    assert_eq!(gezeigt, "", "reasoning is never shown");
    assert_eq!(
        a.inhalt[0],
        json!({"type": "thinking", "thinking": "", "signature": "abc"})
    );
    assert_eq!(
        a.inhalt[1],
        json!({"type": "redacted_thinking", "data": "xyz"})
    );
    assert_eq!(a.inhalt[2]["type"], "tool_use");
}

#[tokio::test]
async fn a_rung_of_the_tutor_goes_into_the_ladder_not_into_the_conversation() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Begleiten);
    s.aktion(TutorAktion::EigeneAufgabe {
        text: "Blatt 3".into(),
        loesung: None,
    })
    .unwrap();
    s.aktion(TutorAktion::Versuch {
        text: "Mein Ansatz".into(),
        sicherheit: None,
        weiss_nicht: false,
    })
    .unwrap();
    let f = Fake::neu(vec![
        text("Schau auf die Einheit."),
        text("Denk an die Energie."),
    ]);
    let (a, _) = zug(&f, &mut s, Zugart::Weiter).await;
    assert!(a.is_ok());
    let vorher = s.ansicht().unwrap().nachrichten.len();
    let (a, live) = zug(&f, &mut s, Zugart::Hinweis).await;
    assert_eq!(a.unwrap(), "Denk an die Energie.");
    assert_eq!(
        live, "Denk an die Energie.",
        "no question is added to a hint"
    );
    let neu = s.ansicht().unwrap();
    assert_eq!(neu.nachrichten.len(), vorher);
    assert_eq!(neu.aufgabe.unwrap().hinweise, ["Denk an die Energie."]);
    assert!(f.anfrage(1).tools.is_none());
}

#[tokio::test]
async fn the_page_comes_through_a_tool_and_the_model_gets_no_second_round() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    s.aktion(TutorAktion::Beenden {
        kernaussage: "Die Feder zieht.".into(),
    })
    .unwrap();
    let f = Fake::neu(vec![werkzeug(
        "",
        "seite_abgeben",
        json!({"text": "## Kraft\n\n$F=-Dx$"}),
    )]);
    let (a, _) = zug(&f, &mut s, Zugart::Seite).await;
    assert!(a.unwrap().contains("Notizen"));
    assert_eq!(f.zahl(), 1);
    assert_eq!(f.anfrage(0).tool_choice.unwrap()["type"], "auto");
    assert!(s.ansicht().unwrap().seite.is_some());
    assert!(!s.ansicht().unwrap().seite_moeglich);
}

#[tokio::test]
async fn no_guided_turn_forces_a_tool() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Lehren);
    let f = Fake::neu(vec![text("Was zieht zurück?")]);
    let _ = zug(&f, &mut s, Zugart::Weiter).await;
    let wahl = f.anfrage(0).tool_choice.unwrap();
    assert_eq!(wahl["type"], "auto");
}

#[tokio::test]
async fn canary_bf_t01_gefuehrter_zug_system_stays_byte_identical_across_changing_context() {
    let (_d, v) = vault();
    let mut s = sitzung(&v, TutorModus::Ueben);
    let aufgabe = json!({"aufgabe": "Aufgabe", "loesung": "GEHEIM", "hinweise": ["a"]});
    let f = Fake::neu(vec![
        werkzeug("", "aufgabe_stellen", aufgabe),
        werkzeug("", "versuch_bewerten", json!({"ergebnis": "falsch"})),
        text("Der Ansatz bricht beim Vorzeichen. Woher kommt es?"),
        werkzeug("", "versuch_bewerten", json!({"ergebnis": "richtig"})),
        text("Genau, das Vorzeichen stimmt jetzt. Was folgt für die Kraft?"),
    ]);
    zug(&f, &mut s, Zugart::NeueAufgabe).await.0.unwrap();
    s.aktion(TutorAktion::Versuch {
        text: "Mein erster Ansatz".into(),
        sicherheit: Some(40),
        weiss_nicht: false,
    })
    .unwrap();
    zug(&f, &mut s, Zugart::Weiter).await.0.unwrap();

    s.aktion(TutorAktion::Versuch {
        text: "Mein korrigierter Ansatz".into(),
        sicherheit: Some(90),
        weiss_nicht: false,
    })
    .unwrap();
    zug(&f, &mut s, Zugart::Weiter).await.0.unwrap();

    // Requests 1 & 2 are Turn 1 (Versuch 1 + tool round); requests 3 & 4 are Turn 2 (Versuch 2).
    let req1 = f.anfrage(1);
    let req2 = f.anfrage(3);
    assert_eq!(req1.system, req2.system, "system must be byte-identical");
    assert!(!req1.system.contains("GEHEIM"));
    assert!(!req2.system.contains("GEHEIM"));
    assert!(!req1.system.contains("kleinen Witz"));
    assert!(
        req1.messages.last().unwrap().to_string().contains("GEHEIM"),
        "volatile step context must be attached to the last user message"
    );
    assert!(
        req2.messages.last().unwrap().to_string().contains("GEHEIM"),
        "volatile step context must be attached to the last user message"
    );
}
