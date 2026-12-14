use std::path::PathBuf;

use serde_json::json;

use super::*;
use crate::lektion;

/// Answers by name, so a test says what the checker would have decided.
struct Fake;

impl Bewerter for Fake {
    fn bewerte(&self, _frage: &Frage, eingabe: &str) -> Bewertung {
        match eingabe {
            "richtig" => Bewertung::Richtig,
            "fv" => Bewertung::FaktorVorzeichen,
            "einheit" => Bewertung::Einheit,
            "unlesbar" => Bewertung::Unlesbar,
            _ => Bewertung::Falsch,
        }
    }
}

type Test = Sitzung<Fake, Vec<Event>>;

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
const SITZUNG: &str = "01M61J0000000000000000000A";

const KOPF: &str = "---
id: 01M61H2CRWABBTQCJQ6750P1X2
typ: lektion
schema: 1
titel: Test
fach: 01M61H2CE45YKR6N0PCTWSMM3C
applet: test-feder
ki: geprueft
---
Einleitung.
";

fn beispiel_text() -> String {
    let pfad = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
        "../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik\
         /lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md",
    );
    std::fs::read_to_string(pfad).unwrap()
}

/// Asserts that the text is a lesson without errors and hands it on.
#[track_caller]
fn lade(text: &str) -> String {
    if let Err(befunde) = lektion::lade(text) {
        panic!("{befunde:#?}");
    }
    text.to_string()
}

fn sitzung_aus(text: String, stufe: Stufe, starts: usize) -> Test {
    let mut s = Sitzung::neu(
        &text,
        stufe,
        starts,
        SITZUNG.parse().unwrap(),
        Fake,
        Vec::new(),
    )
    .unwrap();
    s.start().unwrap();
    s
}

/// Example lesson: s-wette, s-ansatz, s-periode, s-auswahl, s-abschluss.
fn beispiel(stufe: Stufe) -> Test {
    sitzung_aus(lade(&beispiel_text()), stufe, 0)
}

fn eigene(body: &str, stufe: Stufe) -> Test {
    sitzung_aus(lade(&format!("{KOPF}{body}")), stufe, 0)
}

/// Moves on to step `n` (0-based) with `Esc`.
fn bis(s: &mut Test, n: usize) {
    for _ in 0..=n {
        s.ueberspringen().unwrap();
    }
    s.applet_nachrichten();
}

/// Moves on with `Esc` until step `id` is the current one; unlike [`bis`] it
/// does not depend on which steps a level skips.
fn bis_zu(s: &mut Test, id: &str) {
    s.ueberspringen().unwrap();
    while aktuell(s).id != id {
        s.ueberspringen().unwrap();
    }
    s.applet_nachrichten();
}

fn aktuell(s: &Test) -> SchrittAnsicht {
    s.ansicht().schritte.last().unwrap().clone()
}

fn befehle(s: &mut Test) -> Vec<Befehl> {
    s.applet_nachrichten()
        .into_iter()
        .map(|n| {
            assert_eq!(n.protokoll, 1);
            n.befehl
        })
        .collect()
}

fn arten(s: &Test) -> Vec<String> {
    s.ereignisse()
        .iter()
        .map(|e| e["art"].as_str().unwrap().to_string())
        .collect()
}

fn letztes(s: &Test) -> Value {
    Value::Object(s.ereignisse().last().unwrap().clone())
}

/// The last `versuch`; a `fehlertyp` event may follow it.
fn letzter_versuch<B: Bewerter>(s: &Sitzung<B, Vec<Event>>) -> Value {
    Value::Object(
        s.ereignisse()
            .iter()
            .rev()
            .find(|e| e["art"] == "versuch")
            .unwrap()
            .clone(),
    )
}

fn ev(v: Value) -> Event {
    v.as_object().unwrap().clone()
}

fn checks(a: &SchrittAnsicht) -> Vec<char> {
    a.checks.iter().map(|c| c.buchstabe).collect()
}

fn ausblenden(teile: &[Teil]) -> Befehl {
    Befehl::Ausblenden {
        teile: teile.to_vec(),
    }
}

// --- start, events ------------------------------------------------------------

#[test]
fn start_logs_mode_level_and_session() {
    let s = beispiel(Stufe::H);
    assert_eq!(
        letztes(&s),
        json!({"art": "start", "lektion": LEKTION, "modus": "lern",
               "sitzung": SITZUNG, "stufe": "H", "tiefe": "voll"})
    );
    let a = s.ansicht();
    assert_eq!(a.phase, Phase::Einleitung);
    assert!(a.schritte.is_empty());
    assert!(a.einleitung.starts_with("Synthetische Beispiel-Lektion"));
    assert!(a.weiter_moeglich);
}

#[test]
fn actions_before_start_and_twice_start_are_rejected() {
    let mut s = Sitzung::neu(&beispiel_text(), Stufe::C, 0, Id::new(), Fake, Vec::new()).unwrap();
    assert!(matches!(s.weiter(), Err(AblaufFehler::NichtGestartet)));
    assert!(matches!(s.hinweis(), Err(AblaufFehler::NichtGestartet)));
    assert!(s.ereignisse().is_empty());
    s.start().unwrap();
    assert!(matches!(s.start(), Err(AblaufFehler::SchonGestartet)));
    assert!(matches!(
        s.versuch("x", None),
        Err(AblaufFehler::KeinSchritt)
    ));
    assert_eq!(s.ereignisse().len(), 1);
}

#[test]
fn lessons_with_errors_are_rejected() {
    for body in ["## A {#s-a}\n\n## B {#s-a}\n", "## A\n\nText.\n"] {
        let text = format!("{KOPF}{body}");
        let r = Sitzung::neu(&text, Stufe::C, 0, Id::new(), Fake, Vec::<Event>::new());
        let Err(AblaufFehler::Lektion(befunde)) = r else {
            panic!("{body:?} accepted");
        };
        let meldung = AblaufFehler::Lektion(befunde).to_string();
        assert!(meldung.starts_with("Die Lektion hat Fehler: "), "{meldung}");
    }
}

#[test]
fn revealing_a_step_logs_it() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "schritt", "lektion": LEKTION, "schritt": "s-wette", "sitzung": SITZUNG})
    );
    assert_eq!(s.ansicht().phase, Phase::Schritt);
}

// --- mask table: explanation ----------------------------------------------------

#[test]
fn open_step_explanation_is_visible_at_every_level() {
    for stufe in Stufe::ALL {
        let mut s = eigene(
            "## Offen {#s-offen}

Die Feder zieht zurück.
",
            stufe,
        );
        s.weiter().unwrap();
        let a = aktuell(&s);
        assert_eq!(a.tor, Tor::Keins, "{stufe}");
        assert!(a.erklaerung.unwrap().contains("Feder"), "{stufe}");
    }
}

#[test]
fn hidden_step_explanation_only_after_the_gate_at_every_level() {
    for stufe in Stufe::ALL {
        // s-periode has verdeckt_ab=C, so it is hidden at every level.
        let mut s = beispiel(stufe);
        bis_zu(&mut s, "s-periode");
        let a = aktuell(&s);
        assert_eq!(a.tor, Tor::Zu);
        assert_eq!(a.erklaerung, None, "{stufe}");
        assert!(!a.erklaerung_verfuegbar);
        assert!(s.erklaerung().is_err());

        // After a wrong answer: on request.
        s.versuch("3 s", None).unwrap();
        let a = aktuell(&s);
        assert_eq!(a.erklaerung, None);
        assert!(a.erklaerung_verfuegbar);
        let vorher = s.ereignisse().len();
        s.erklaerung().unwrap();
        assert!(aktuell(&s).erklaerung.unwrap().contains("2\\pi"));
        assert_eq!(s.ereignisse().len(), vorher, "no event for the explanation");

        // After a correct answer: by itself.
        let mut s = beispiel(stufe);
        bis_zu(&mut s, "s-periode");
        s.versuch("richtig", None).unwrap();
        assert!(aktuell(&s).erklaerung.is_some(), "{stufe}");
    }
}

#[test]
fn verdeckt_ab_h_is_open_in_c_and_hidden_in_h_and_a() {
    for (stufe, offen) in [(Stufe::C, true), (Stufe::H, false), (Stufe::A, false)] {
        let mut s = beispiel(stufe);
        bis(&mut s, 1);
        assert_eq!(aktuell(&s).erklaerung.is_some(), offen, "{stufe}");
    }
}

// --- mask table: applet --------------------------------------------------------

#[test]
fn applet_in_c_is_fully_visible() {
    let mut s = beispiel(Stufe::C);
    assert_eq!(s.ansicht().applet, Some(AppletModus::Ganz));
    s.weiter().unwrap();
    assert_eq!(
        befehle(&mut s),
        [
            ausblenden(&[]),
            Befehl::Szene {
                preset: Some("grundzustand".into()),
                parameter: BTreeMap::new(),
                fest: vec!["A".into()],
                nr: 1,
            },
            Befehl::Sperre { aktiv: true },
        ]
    );
}

#[test]
fn applet_in_h_shows_the_drawing_only() {
    let mut s = beispiel(Stufe::H);
    assert_eq!(s.ansicht().applet, Some(AppletModus::NurZeichnung));
    s.weiter().unwrap();
    let b = befehle(&mut s);
    assert_eq!(b[0], ausblenden(&[Teil::Regler, Teil::Werte]));
    assert!(matches!(b[1], Befehl::Szene { nr: 1, .. }));
    assert_eq!(b[2], Befehl::Sperre { aktiv: true });

    // Stays hidden even after a correct answer; nothing new is sent.
    s.ueberspringen().unwrap();
    befehle(&mut s);
    s.versuch("richtig", None).unwrap();
    assert!(befehle(&mut s).is_empty());
}

#[test]
fn applet_in_a_is_off_and_gets_no_messages() {
    let mut s = beispiel(Stufe::A);
    assert_eq!(s.ansicht().applet, Some(AppletModus::AusDemKopf));
    for _ in 0..4 {
        s.ueberspringen().unwrap();
    }
    assert!(befehle(&mut s).is_empty());
}

#[test]
fn lesson_without_applet_has_no_applet() {
    let text = KOPF.replace("applet: test-feder\n", "");
    let mut s = sitzung_aus(
        lade(&format!(
            "{text}## A {{#s-a}}\n\n```szene\nparameter: {{m: 2}}\n```\n"
        )),
        Stufe::C,
        0,
    );
    assert_eq!(s.ansicht().applet, None);
    s.weiter().unwrap();
    assert!(befehle(&mut s).is_empty());
}

#[test]
fn live_values_stay_hidden_in_c_until_the_question_is_solved() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    befehle(&mut s);
    // Leaving the bet step masks first and unlocks afterwards; s-ansatz has
    // a question.
    s.ueberspringen().unwrap();
    assert_eq!(
        befehle(&mut s),
        [ausblenden(&[Teil::Werte]), Befehl::Sperre { aktiv: false }]
    );
    // An opened gate is not enough.
    s.versuch("falsch", None).unwrap();
    s.weiss_nicht().unwrap();
    assert!(befehle(&mut s).is_empty());
    s.versuch("richtig", None).unwrap();
    assert_eq!(befehle(&mut s), [ausblenden(&[])]);
}

#[test]
fn opened_solution_also_shows_live_values() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    assert!(befehle(&mut s).is_empty());
    s.loesung().unwrap();
    assert_eq!(befehle(&mut s), [ausblenden(&[])]);
}

#[test]
fn scene_numbers_count_up() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    s.ueberspringen().unwrap();
    s.ueberspringen().unwrap();
    let nrs: Vec<u64> = befehle(&mut s)
        .into_iter()
        .filter_map(|b| match b {
            Befehl::Szene { nr, .. } => Some(nr),
            _ => None,
        })
        .collect();
    // s-ansatz has no scene, so the applet keeps its state there.
    assert_eq!(nrs, [1, 2]);
}

#[test]
fn messages_serialize_as_protocol_v1() {
    let n = Nachricht {
        protokoll: 1,
        befehl: Befehl::Szene {
            preset: Some("grundzustand".into()),
            parameter: BTreeMap::new(),
            fest: vec!["A".into()],
            nr: 1,
        },
    };
    assert_eq!(
        serde_json::to_value(&n).unwrap(),
        json!({"protokoll": 1, "typ": "szene", "preset": "grundzustand", "fest": ["A"], "nr": 1})
    );
    let n = Nachricht {
        protokoll: 1,
        befehl: ausblenden(&[Teil::Regler, Teil::Werte]),
    };
    assert_eq!(
        serde_json::to_value(&n).unwrap(),
        json!({"protokoll": 1, "typ": "ausblenden", "teile": ["regler", "werte"]})
    );
    let n = Nachricht {
        protokoll: 1,
        befehl: Befehl::Preset {
            name: "masse-x4".into(),
            nr: 2,
        },
    };
    assert_eq!(
        serde_json::to_value(&n).unwrap(),
        json!({"protokoll": 1, "typ": "preset", "name": "masse-x4", "nr": 2})
    );
    let n = Nachricht {
        protokoll: 1,
        befehl: Befehl::Sperre { aktiv: true },
    };
    assert_eq!(
        serde_json::to_value(&n).unwrap(),
        json!({"protokoll": 1, "typ": "sperre", "aktiv": true})
    );
}

// --- mask table: bet -----------------------------------------------------------

#[test]
fn bet_is_active_in_c_and_h() {
    for stufe in [Stufe::C, Stufe::H] {
        let mut s = beispiel(stufe);
        s.weiter().unwrap();
        let a = s.ansicht();
        assert_eq!(a.schritte[0].id, "s-wette");
        assert!(a.wette_aktiv, "{stufe}");
        assert!(!a.weiter_moeglich, "{stufe}");
        let w = a.schritte[0].wette.clone().unwrap();
        assert_eq!(w.stand, WettStand::Offen);
        assert_eq!(w.optionen.len(), 4);
    }
}

#[test]
fn pure_bet_step_is_skipped_in_a() {
    // s-wette has only text, a scene and a bet: in A it would say „look at
    // the applet“ without one, so the first step shown is s-ansatz.
    let mut s = beispiel(Stufe::A);
    s.weiter().unwrap();
    let a = s.ansicht();
    assert_eq!(a.schritte.len(), 1);
    assert_eq!(a.schritte[0].id, "s-ansatz");
    assert!(!a.wette_aktiv);
    assert!(s.wetten(1).is_err());
    assert_eq!(arten(&s), ["start", "schritt"]);
    assert_eq!(letztes(&s)["schritt"], "s-ansatz");
    assert!(befehle(&mut s).is_empty());
}

#[test]
fn bet_step_with_a_question_stays_in_a_without_the_bet() {
    let mut s = eigene(
        "## Wette mit Frage {#s-wf}

Text.

```wette
frage: Wie ändert sich T?
messgroesse: T
preset: p
regel: zahl
toleranz: 10%
```

:::frage
Warum?
:::

:::loesung
Darum.
:::
",
        Stufe::A,
    );
    s.weiter().unwrap();
    let a = aktuell(&s);
    assert_eq!(a.id, "s-wf");
    assert!(a.wette.is_none());
    assert_eq!(a.tor, Tor::Zu);
}

#[test]
fn pure_bet_step_at_the_end_leads_to_the_key_statement_in_a() {
    let mut s = eigene(
        "## Offen {#s-offen}

Text.

## Wette {#s-wette-ende}

Im Applet siehst du jetzt mehr.

```wette
frage: Wie ändert sich T?
messgroesse: T
preset: p
regel: zahl
toleranz: 10%
```
",
        Stufe::A,
    );
    s.weiter().unwrap();
    s.weiter().unwrap();
    assert_eq!(s.ansicht().phase, Phase::Kernaussage);
    assert_eq!(s.ansicht().schritte.len(), 1);
    assert_eq!(arten(&s), ["start", "schritt"]);
}

#[test]
fn bet_right() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    befehle(&mut s);
    assert!(matches!(s.weiter(), Err(AblaufFehler::WetteOffen)));

    // "Sie verdoppelt sich." is option 2, range [4.4, 8.9).
    s.wetten(2).unwrap();
    assert_eq!(
        befehle(&mut s),
        [
            Befehl::Preset {
                name: "masse-x4".into(),
                nr: 2,
            },
            Befehl::Sperre { aktiv: false },
        ]
    );
    assert!(s.ansicht().wette_aktiv);
    assert!(matches!(s.weiter(), Err(AblaufFehler::WetteOffen)));
    let vorher = s.ereignisse().len();

    // Values sent before the switch, without nr, or of another quantity do not count.
    assert!(!s.messwert("T", 2.0, Some(1)).unwrap());
    assert!(!s.messwert("T", 2.0, None).unwrap());
    assert!(!s.messwert("omega", 1.0, Some(2)).unwrap());
    assert_eq!(s.ereignisse().len(), vorher);

    assert!(s.messwert("T", 6.3, Some(2)).unwrap());
    assert_eq!(
        letztes(&s),
        json!({"art": "wette", "gemessen": 6.3, "lektion": LEKTION, "richtig": true,
               "schritt": "s-wette", "sitzung": SITZUNG, "wahl": 2})
    );
    // Only the first value decides.
    assert!(!s.messwert("T", 1.0, Some(2)).unwrap());
    assert_eq!(s.ereignisse().len(), vorher + 1);

    let a = s.ansicht();
    assert!(!a.wette_aktiv);
    assert!(a.weiter_moeglich);
    assert_eq!(
        a.schritte[0].wette.as_ref().unwrap().stand,
        WettStand::Fertig {
            wahl: 2.0,
            gemessen: Some(6.3),
            richtig: Some(true)
        }
    );
    s.weiter().unwrap();
}

#[test]
fn bet_wrong() {
    let mut s = beispiel(Stufe::H);
    s.weiter().unwrap();
    s.wetten(1).unwrap();
    assert!(s.messwert("T", 6.3, Some(2)).unwrap());
    let e = letztes(&s);
    assert_eq!(e["richtig"], json!(false));
    assert_eq!(e["wahl"], json!(1));
}

#[test]
fn bet_time_limit_logs_no_measurement() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    assert!(!s.wette_zeitlimit(1).unwrap(), "no bet placed yet");
    let nr = s.wetten(0).unwrap();
    assert_eq!(nr, 2);
    assert!(!s.wette_zeitlimit(nr - 1).unwrap(), "stale timer");
    assert!(s.ansicht().wette_aktiv);
    assert!(s.wette_zeitlimit(nr).unwrap());
    let e = letztes(&s);
    assert_eq!(e["art"], "wette");
    assert_eq!(e["gemessen"], Value::Null);
    assert_eq!(e["richtig"], Value::Null);
    // A late value or a second time-out changes nothing.
    assert!(!s.messwert("T", 6.3, Some(2)).unwrap());
    assert!(!s.wette_zeitlimit(nr).unwrap());
    assert!(s.ansicht().weiter_moeglich);
}

#[test]
fn bet_with_an_invalid_choice_is_rejected() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    befehle(&mut s);
    for wahl in [WettWahl::Option(4), WettWahl::Zahl("1,5".into())] {
        assert!(s.wetten(wahl.clone()).is_err(), "{wahl:?}");
    }
    assert!(befehle(&mut s).is_empty());
    s.wetten(1).unwrap();
    assert!(s.wetten(1).is_err(), "only one bet");
}

const ZAHL_WETTE: &str = "## Schätzen {#s-schaetzen}

```wette
frage: Wie lang ist die Periode in Sekunden?
messgroesse: T
preset: masse-x4
regel: zahl
toleranz: 10%
```
";

/// [`ZAHL_WETTE`] with `T` in seconds, as in the applet's `meta.json`, at the bet.
fn zahl_wette() -> Test {
    let mut s = eigene(ZAHL_WETTE, Stufe::C);
    s.messgroessen(BTreeMap::from([(
        "T".to_string(),
        lektion::Messgroesse {
            titel: "Periodendauer".into(),
            einheit: "s".into(),
        },
    )]));
    s.weiter().unwrap();
    s
}

#[test]
fn number_bet_uses_the_tolerance_around_the_measurement() {
    for (eingabe, wahl, richtig) in [
        ("6", 6.0, true),
        ("6,9 s", 6.9, true),
        ("5.0 \\mathrm{s}", 5.0, false),
    ] {
        let mut s = zahl_wette();
        assert!(s.ansicht().schritte[0]
            .wette
            .as_ref()
            .unwrap()
            .optionen
            .is_empty());
        s.wetten(eingabe).unwrap();
        // No scene in this step, so the bet preset gets nr 1.
        assert!(s.messwert("T", 6.3, Some(1)).unwrap());
        assert_eq!(letztes(&s)["richtig"], json!(richtig), "{eingabe}");
        assert_eq!(letztes(&s)["wahl"], json!(wahl));
    }
}

#[test]
fn number_bet_converts_the_unit_into_that_of_the_quantity() {
    for (eingabe, wahl) in [("1200 ms", 1.2), ("1,2e3 ms", 1.2), ("1,2", 1.2)] {
        let mut s = zahl_wette();
        s.wetten(eingabe).unwrap();
        assert!(s.messwert("T", 1.2, Some(1)).unwrap());
        assert_eq!(letztes(&s)["richtig"], json!(true), "{eingabe}");
        let geloggt = letztes(&s)["wahl"].as_f64().unwrap();
        assert!((geloggt - wahl).abs() < 1e-12, "{eingabe}: {geloggt}");
    }
}

#[test]
fn number_bet_with_a_unit_of_another_dimension_stays_open() {
    let mut s = zahl_wette();
    befehle(&mut s);
    let err = s.wetten("6 kg").unwrap_err().to_string();
    assert_eq!(err, "„6 kg“ passt nicht zur Einheit s.");
    assert!(befehle(&mut s).is_empty());
    s.wetten("6").unwrap();
}

#[test]
fn number_bet_that_overflows_in_the_conversion_stays_open() {
    let mut s = zahl_wette();
    befehle(&mut s);
    let err = s.wetten("1e308 ks").unwrap_err().to_string();
    assert_eq!(err, "„1e308 ks“ kann ich nicht als Zahl lesen.");
    assert!(befehle(&mut s).is_empty());
    s.wetten("6").unwrap();
}

#[test]
fn number_bet_with_a_unit_but_no_known_unit_of_the_quantity_is_refused() {
    // Without the applet's `meta.json` the unit cannot be converted.
    let mut s = eigene(ZAHL_WETTE, Stufe::C);
    s.weiter().unwrap();
    let err = s.wetten("1200 ms").unwrap_err().to_string();
    assert!(
        err.contains("„1200 ms“") && err.contains("ohne Einheit"),
        "{err}"
    );
    s.wetten("1,2").unwrap();
}

#[test]
fn unreadable_number_bet_gives_a_calm_explanation() {
    let mut s = zahl_wette();
    befehle(&mut s);
    assert_eq!(
        s.wetten("").unwrap_err().to_string(),
        "Die Eingabe ist leer."
    );
    for kaputt in ["1.000,5", "0x10", "1,2 sek", "zwei", "1/2"] {
        let err = s.wetten(kaputt).unwrap_err().to_string();
        assert!(err.contains(&format!("„{kaputt}“")), "{kaputt:?}: {err}");
    }
    assert!(s.wetten(1).is_err(), "option index on a number bet");
    assert!(befehle(&mut s).is_empty());
    s.wetten("6").unwrap();
}

#[test]
fn tolerance_forms() {
    assert!((toleranz_absolut(None, 200.0) - 2.0).abs() < 1e-12);
    assert!((toleranz_absolut(Some("2%"), 50.0) - 1.0).abs() < 1e-12);
    assert!((toleranz_absolut(Some("0.5"), 50.0) - 0.5).abs() < 1e-12);
    assert!((toleranz_absolut(Some("kaputt"), 100.0) - 1.0).abs() < 1e-12);
    // Same grammar as the answer checker: space before %, comma, no negatives.
    assert!((toleranz_absolut(Some("2 %"), 50.0) - 1.0).abs() < 1e-12);
    assert!((toleranz_absolut(Some("0,5"), 50.0) - 0.5).abs() < 1e-12);
    assert!((toleranz_absolut(Some("-3"), 100.0) - 1.0).abs() < 1e-12);
}

// --- mask table: checks ------------------------------------------------------------

#[test]
fn checks_one_alternating_in_c_and_h_all_in_a_after_the_first_attempt() {
    // s-ansatz has the checks E, G, V.
    for (stufe, starts, erwartet) in [
        (Stufe::C, 0, vec!['E']),
        (Stufe::H, 1, vec!['G']),
        (Stufe::A, 1, vec!['E', 'G', 'V']),
    ] {
        let mut s = sitzung_aus(lade(&beispiel_text()), stufe, starts);
        bis_zu(&mut s, "s-ansatz");
        assert!(
            aktuell(&s).checks.is_empty(),
            "{stufe}: not before the attempt"
        );
        s.versuch("falsch", None).unwrap();
        assert_eq!(checks(&aktuell(&s)), erwartet, "{stufe}");
    }
}

#[test]
fn alternating_check_follows_the_earlier_starts() {
    for (starts, erwartet) in [(0, 'E'), (1, 'G'), (2, 'V'), (3, 'E'), (7, 'G')] {
        let mut s = sitzung_aus(lade(&beispiel_text()), Stufe::C, starts);
        bis(&mut s, 1);
        s.weiss_nicht().unwrap();
        assert_eq!(checks(&aktuell(&s)), [erwartet], "{starts}");
        assert!(!aktuell(&s).checks[0].text.is_empty());
    }
}

/// Without question and hidden only from A on: no gate in C and H.
const OHNE_TOR: &str = "## Offen {#s-offen verdeckt_ab=A}

Text.

:::hinweise
1. Eins.
2. Zwei.
3. Drei.
:::

:::loesung
Lösung.
:::

:::kontrolle
- E: Einheit.
- G: Grenzfall.
:::
";

#[test]
fn step_without_gate_shows_checks_at_once() {
    for (stufe, erwartet) in [
        (Stufe::C, vec!['G']),
        (Stufe::H, vec!['G']),
        (Stufe::A, vec!['E', 'G']),
    ] {
        let body =
            "## Offen {#s-offen}\n\nText.\n\n:::kontrolle\n- E: Einheit.\n- G: Grenzfall.\n:::\n";
        let mut s = sitzung_aus(lade(&format!("{KOPF}{body}")), stufe, 1);
        s.weiter().unwrap();
        let a = aktuell(&s);
        assert_eq!(a.tor, Tor::Keins);
        assert_eq!(checks(&a), erwartet, "{stufe}");
        assert!(a.erklaerung.is_some());
    }
}

#[test]
fn step_without_gate_gives_hints_and_solution_on_request() {
    let mut s = eigene(OHNE_TOR, Stufe::C);
    s.weiter().unwrap();
    let a = aktuell(&s);
    assert!(a.hinweis_verfuegbar && a.loesung_verfuegbar);
    assert_eq!(s.hinweis().unwrap(), 1);
    s.loesung().unwrap();
    assert_eq!(aktuell(&s).loesung.as_deref(), Some("Lösung."));
    assert!(s.versuch("x", None).is_err(), "nothing to answer");
    assert!(s.weiss_nicht().is_err());
    // No attempt, so no grade.
    assert_eq!(s.note("s-offen"), None);
    s.weiter().unwrap();

    // In A the same step is hidden and gets a gate.
    let mut s = eigene(OHNE_TOR, Stufe::A);
    s.weiter().unwrap();
    assert_eq!(aktuell(&s).tor, Tor::Zu);
    assert!(matches!(s.hinweis(), Err(AblaufFehler::TorZu)));
}

// --- gate ------------------------------------------------------------------------

#[test]
fn hint_solution_and_next_need_an_attempt_and_write_nothing() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    let vorher = s.ereignisse().len();
    let a = aktuell(&s);
    assert_eq!(a.tor, Tor::Zu);
    assert!(!a.hinweis_verfuegbar && !a.loesung_verfuegbar && !s.ansicht().weiter_moeglich);
    assert!(matches!(s.hinweis(), Err(AblaufFehler::TorZu)));
    assert!(matches!(s.loesung(), Err(AblaufFehler::TorZu)));
    assert!(matches!(s.weiter(), Err(AblaufFehler::TorZu)));
    assert_eq!(s.ereignisse().len(), vorher);
    assert!(befehle(&mut s).is_empty());
}

#[test]
fn dont_know_opens_the_gate() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "versuch", "lektion": LEKTION, "schritt": "s-ansatz",
               "sitzung": SITZUNG, "text": "", "weiss_nicht": true})
    );
    let a = aktuell(&s);
    assert_eq!(a.tor, Tor::Offen);
    assert_eq!(a.ergebnis, None);
    assert!(!a.geloest);
    assert!(a.hinweis_verfuegbar && a.loesung_verfuegbar);
    assert!(s.ansicht().weiter_moeglich);
    s.hinweis().unwrap();
    s.weiter().unwrap();
}

#[test]
fn checker_results_are_logged_and_open_the_gate() {
    for (eingabe, bewertung) in [
        ("fv", Bewertung::FaktorVorzeichen),
        ("einheit", Bewertung::Einheit),
        ("unlesbar", Bewertung::Unlesbar),
        ("2 sqrt(D/m)", Bewertung::Falsch),
    ] {
        let mut s = beispiel(Stufe::C);
        bis(&mut s, 1);
        s.versuch(eingabe, Some(60)).unwrap();
        assert_eq!(
            letzter_versuch(&s),
            json!({"art": "versuch", "ergebnis": bewertung.as_str(), "lektion": LEKTION,
                   "schritt": "s-ansatz", "sicherheit": 60, "sitzung": SITZUNG,
                   "text": eingabe})
        );
        let a = aktuell(&s);
        assert_eq!(a.tor, Tor::Offen);
        assert_eq!(a.ergebnis, Some(bewertung));
        assert!(!a.geloest && a.loesung.is_none());
    }
}

#[test]
fn invalid_inputs_are_rejected() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    assert!(s.versuch("  ", None).is_err());
    assert!(s.versuch("x", Some(101)).is_err());
    assert!(
        s.auswahl(&[0], None).is_err(),
        "not a multiple-choice question"
    );
    assert!(s.selbstvergleich(true).is_err());
    assert_eq!(aktuell(&s).tor, Tor::Zu);
}

#[test]
fn hints_come_one_level_at_a_time() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("falsch", None).unwrap();
    for stufe in 1..=3 {
        assert_eq!(s.hinweis().unwrap(), stufe);
        assert_eq!(letztes(&s)["stufe"], json!(stufe));
        assert_eq!(aktuell(&s).hinweise.len(), stufe);
    }
    let a = aktuell(&s);
    assert!(a.hinweise[0].starts_with("Leite"));
    assert!(a.hinweise[2].contains("\\omega^2"));
    assert!(!a.hinweis_verfuegbar);
    let vorher = s.ereignisse().len();
    assert!(s.hinweis().is_err());
    assert_eq!(s.ereignisse().len(), vorher);
}

#[test]
fn correct_answer_opens_the_solution_without_logging_it() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("richtig", None).unwrap();
    let a = aktuell(&s);
    assert!(a.geloest);
    assert!(a.loesung.unwrap().contains("Zweimal ableiten"));
    assert!(!arten(&s).contains(&"loesung".to_string()));
    assert!(s.loesung().is_err(), "already open");
    assert!(s.versuch("richtig", None).is_err(), "already solved");
    assert_eq!(s.note("s-ansatz"), Some(Note::Gut));
}

#[test]
fn solution_on_request_is_logged() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    s.loesung().unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "loesung", "lektion": LEKTION, "schritt": "s-ansatz", "sitzung": SITZUNG})
    );
    assert!(aktuell(&s).geloest);
    assert_eq!(s.note("s-ansatz"), Some(Note::Nochmal));
}

// --- multiple choice and self comparison -------------------------------------------

#[test]
fn multiple_choice_is_a_set_comparison() {
    let mut s = beispiel(Stufe::A);
    bis_zu(&mut s, "s-auswahl");
    let a = aktuell(&s);
    assert_eq!(a.frage.as_ref().unwrap().art, FrageArt::Auswahl);
    assert_eq!(a.frage.unwrap().optionen.len(), 3);
    assert!(s.versuch("von m", None).is_err());
    assert!(s.auswahl(&[], None).is_err());
    assert!(s.auswahl(&[3], None).is_err());

    s.auswahl(&[1, 0], None).unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "versuch", "ergebnis": "falsch", "lektion": LEKTION,
               "schritt": "s-auswahl", "sitzung": SITZUNG, "text": "", "wahl": [0, 1]})
    );
    s.auswahl(&[1], Some(90)).unwrap();
    assert_eq!(letztes(&s)["ergebnis"], "richtig");
    assert!(aktuell(&s).geloest);
    assert_eq!(s.note("s-auswahl"), Some(Note::Nochmal));
}

const SELBST: &str = "## Operator {#s-op}

:::frage
Wie wirkt $\\hat a^\\dagger$ auf $|n\\rangle$?
:::

:::loesung
$\\sqrt{n+1}\\,|n+1\\rangle$
:::
";

#[test]
fn self_comparison_shows_the_solution_without_logging_it() {
    let mut s = eigene(SELBST, Stufe::C);
    s.weiter().unwrap();
    assert_eq!(aktuell(&s).frage.unwrap().art, FrageArt::Selbstvergleich);
    s.versuch("sqrt(n+1) |n+1>", Some(70)).unwrap();
    assert_eq!(letztes(&s)["ergebnis"], "offen");
    let a = aktuell(&s);
    assert!(a.vergleich_offen);
    assert!(a.loesung.is_some());
    assert!(matches!(s.weiter(), Err(AblaufFehler::VergleichOffen)));
    assert!(matches!(
        s.versuch("noch was", None),
        Err(AblaufFehler::VergleichOffen)
    ));

    s.selbstvergleich(true).unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "selbstvergleich", "lektion": LEKTION, "richtig": true,
               "schritt": "s-op", "sitzung": SITZUNG})
    );
    assert!(!arten(&s).contains(&"loesung".to_string()));
    assert!(s.selbstvergleich(true).is_err(), "only once per answer");
    assert_eq!(s.note("s-op"), Some(Note::Gut));
    s.weiter().unwrap();
}

#[test]
fn no_new_attempt_once_the_solution_was_shown() {
    // The comparison showed the solution; another attempt would only copy it.
    let mut s = eigene(SELBST, Stufe::C);
    s.weiter().unwrap();
    s.versuch("n |n+1>", None).unwrap();
    s.selbstvergleich(false).unwrap();
    assert!(s.versuch("sqrt(n+1) |n+1>", None).is_err());
    assert!(s.weiss_nicht().is_err());
    assert_eq!(s.note("s-op"), Some(Note::Nochmal));
    s.weiter().unwrap();
}

#[test]
fn hidden_step_without_question_asks_for_recall() {
    let body = "## Weiter {#s-weiter verdeckt_ab=C}\n\nDer nächste Schritt ist $x$.\n";
    let mut s = eigene(body, Stufe::H);
    s.weiter().unwrap();
    let a = aktuell(&s);
    assert_eq!(a.tor, Tor::Zu);
    assert_eq!(a.frage, None);
    assert_eq!(a.erklaerung, None);
    s.versuch("x", None).unwrap();
    assert_eq!(letztes(&s)["ergebnis"], "offen");
    let a = aktuell(&s);
    assert!(a.vergleich_offen);
    assert!(a.erklaerung.unwrap().contains("$x$"));
    s.selbstvergleich(false).unwrap();
    assert_eq!(s.note("s-weiter"), Some(Note::Nochmal));
}

// --- Esc and the end -----------------------------------------------------------

#[test]
fn escape_moves_on_without_penalty() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    // Esc on an unbetted bet and on a closed gate: only the reveals are logged.
    s.ueberspringen().unwrap();
    s.ueberspringen().unwrap();
    assert_eq!(arten(&s), ["start", "schritt", "schritt", "schritt"]);
    assert_eq!(s.note("s-ansatz"), None);
    assert_eq!(s.note("s-wette"), None);
    assert_eq!(aktuell(&s).id, "s-periode");
}

#[test]
fn escape_during_a_measurement_keeps_the_prediction() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    s.wetten(2).unwrap();
    s.ueberspringen().unwrap();
    let e = &s.ereignisse()[s.ereignisse().len() - 2];
    assert_eq!(e["art"], "wette");
    assert_eq!(e["gemessen"], Value::Null);
    assert!(!s.messwert("T", 6.3, Some(2)).unwrap());
}

#[test]
fn end_shows_the_key_statement_only_after_the_own_sentence() {
    let mut s = beispiel(Stufe::A);
    bis_zu(&mut s, "s-auswahl");
    assert!(s.ende("zu früh").is_err());
    // Skipping s-auswahl skips the empty closing step straight to the key statement (#1719).
    s.ueberspringen().unwrap();
    let a = s.ansicht();
    assert_eq!(a.phase, Phase::Kernaussage);
    assert!(a.schritte.iter().all(|schritt| schritt.id != "s-abschluss"));
    assert_eq!(a.kernaussage, None);
    assert!(s.weiter().is_err());
    assert!(s.ende("  ").is_err());

    s.ende(" T hängt nur von m und D ab. ").unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "ende", "grund": "fertig", "kernaussage": "T hängt nur von m und D ab.",
               "lektion": LEKTION, "sitzung": SITZUNG})
    );
    let a = s.ansicht();
    assert_eq!(a.phase, Phase::Beendet);
    assert_eq!(
        a.eigene_kernaussage.as_deref(),
        Some("T hängt nur von m und D ab.")
    );
    assert!(a.kernaussage.unwrap().contains("nicht von der Amplitude"));
    assert!(matches!(s.ueberspringen(), Err(AblaufFehler::Beendet)));
    assert!(matches!(s.abbruch(), Err(AblaufFehler::Beendet)));
}

#[test]
fn closing_step_with_content_stays_visible_before_kernaussage() {
    let mut s = eigene(
        "## Schritt {#s-eins}\n\nText.\n\n## Abschluss {#s-abschluss}\n\nNoch ein Gedanke.\n\n:::kernaussage\nMerksatz.\n:::\n",
        Stufe::C,
    );
    s.weiter().unwrap();
    assert_eq!(aktuell(&s).id, "s-eins");
    s.weiter().unwrap();
    assert_eq!(aktuell(&s).id, "s-abschluss");
    s.weiter().unwrap();
    assert_eq!(s.ansicht().phase, Phase::Kernaussage);
    s.ende("Mein Satz.").unwrap();
    assert_eq!(s.ansicht().kernaussage.as_deref(), Some("Merksatz."));
}

#[test]
fn abort_logs_the_reason() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    s.abbruch().unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "ende", "grund": "abbruch", "lektion": LEKTION, "sitzung": SITZUNG})
    );
    assert_eq!(s.ansicht().kernaussage, None);
}

#[test]
fn whole_example_lesson_in_c() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    s.wetten(2).unwrap();
    s.messwert("T", 6.3, Some(2)).unwrap();
    s.weiter().unwrap();
    s.versuch("fv", Some(60)).unwrap();
    s.hinweis().unwrap();
    s.versuch("richtig", Some(80)).unwrap();
    s.hinweis().unwrap();
    s.weiter().unwrap();
    s.weiss_nicht().unwrap();
    s.hinweis().unwrap();
    s.hinweis().unwrap();
    s.versuch("richtig", None).unwrap();
    s.weiter().unwrap();
    // s-auswahl is open in C, but its question still forms a gate.
    assert_eq!(aktuell(&s).tor, Tor::Zu);
    s.auswahl(&[1], None).unwrap();
    s.weiter().unwrap();
    assert_eq!(s.ansicht().phase, Phase::Kernaussage);
    s.ende("Die Periode hängt nicht von der Amplitude ab.")
        .unwrap();

    assert_eq!(s.note("s-wette"), None);
    assert_eq!(s.note("s-ansatz"), Some(Note::Schwer));
    assert_eq!(s.note("s-periode"), Some(Note::Nochmal));
    assert_eq!(s.note("s-auswahl"), Some(Note::Gut));
    assert_eq!(s.note("s-abschluss"), None);
    for e in s.ereignisse() {
        assert_eq!(e["sitzung"], SITZUNG);
        assert_eq!(e["lektion"], LEKTION);
    }
}

// --- sinks and the vault ---------------------------------------------------------

struct Kaputt;

impl Senke for Kaputt {
    fn schreibe(&mut self, _: &Event) -> crate::Result<()> {
        Err(crate::Error::InvalidEvent("kaputt".into()))
    }
}

#[test]
fn failed_write_leaves_the_state_unchanged() {
    let mut s = Sitzung::neu(&beispiel_text(), Stufe::C, 0, Id::new(), Fake, Kaputt).unwrap();
    assert!(matches!(s.start(), Err(AblaufFehler::Kern(_))));
    assert_eq!(s.ansicht().phase, Phase::Bereit);
    assert!(s.ereignisse().is_empty());
}

#[test]
fn vault_sink_needs_a_device() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::init(dir.path()).unwrap();
    let e = VaultSenke::neu(&vault).unwrap_err();
    assert!(matches!(e, AblaufFehler::KeinGeraet));
    assert!(e.to_string().contains("Gerätename"));
}

#[test]
fn session_writes_jsonl_into_the_vault_and_counts_starts() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::init(dir.path()).unwrap();
    vault.set_device("pc").unwrap();
    let text = beispiel_text();
    let id: Id = LEKTION.parse().unwrap();
    assert_eq!(fruehere_starts(&vault, id).unwrap(), 0);

    let mut s = Sitzung::neu(
        &text,
        Stufe::C,
        0,
        SITZUNG.parse().unwrap(),
        Fake,
        VaultSenke::neu(&vault).unwrap(),
    )
    .unwrap();
    s.start().unwrap();
    s.weiter().unwrap();
    s.ueberspringen().unwrap();
    s.versuch("richtig", Some(50)).unwrap();
    s.abbruch().unwrap();

    // A start of another lesson does not count.
    log::append(
        &vault.path("sitzungen"),
        "laptop",
        ev(json!({"art": "start", "lektion": "01M61H2CE45YKR6N0PCTWSMM3C", "modus": "lern"})),
    )
    .unwrap();

    let gelesen = log::read_all(&vault.path("sitzungen")).unwrap();
    assert!(gelesen.skipped.is_empty());
    let eigene: Vec<&Event> = gelesen
        .events
        .iter()
        .filter(|e| e["geraet"] == "pc")
        .collect();
    assert_eq!(eigene.len(), 5);
    for (e, gespeichert) in s.ereignisse().iter().zip(&eigene) {
        let mut ohne = (*gespeichert).clone();
        assert!(ohne.remove("t").is_some());
        ohne.remove("geraet");
        assert_eq!(&ohne, e);
    }

    let datei = std::fs::read_dir(vault.path("sitzungen"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.file_name().unwrap().to_string_lossy().starts_with("pc-"))
        .unwrap();
    let text = std::fs::read_to_string(datei).unwrap();
    let zeilen: Vec<&str> = text.lines().collect();
    assert_eq!(zeilen.len(), 5);
    assert!(zeilen[0].starts_with(&format!(
        "{{\"art\":\"start\",\"geraet\":\"pc\",\"lektion\":\"{LEKTION}\",\"modus\":\"lern\",\"sitzung\":\"{SITZUNG}\",\"stufe\":\"C\",\"t\":\""
    )));
    assert!(zeilen[3].starts_with(&format!(
        "{{\"art\":\"versuch\",\"ergebnis\":\"richtig\",\"geraet\":\"pc\",\"lektion\":\"{LEKTION}\",\"schritt\":\"s-ansatz\",\"sicherheit\":50,\"sitzung\":\"{SITZUNG}\",\"t\":\""
    )));
    assert!(zeilen[3].ends_with("\"text\":\"richtig\"}"));

    assert_eq!(fruehere_starts(&vault, id).unwrap(), 1);
}

// --- grade from events alone -------------------------------------------------------

fn versuch(ergebnis: &str) -> Event {
    ev(json!({"art": "versuch", "schritt": "s-a", "text": "x", "ergebnis": ergebnis}))
}

fn weiss_nicht() -> Event {
    ev(json!({"art": "versuch", "schritt": "s-a", "text": "", "weiss_nicht": true}))
}

fn wahl(ergebnis: &str) -> Event {
    ev(json!({"art": "versuch", "schritt": "s-a", "text": "", "wahl": [1], "ergebnis": ergebnis}))
}

fn hinweis(stufe: u64) -> Event {
    ev(json!({"art": "hinweis", "schritt": "s-a", "stufe": stufe}))
}

fn loesung() -> Event {
    ev(json!({"art": "loesung", "schritt": "s-a"}))
}

fn vergleich(richtig: bool) -> Event {
    ev(json!({"art": "selbstvergleich", "schritt": "s-a", "richtig": richtig}))
}

#[test]
fn grade_from_events() {
    let falsch = || versuch("falsch");
    let richtig = || versuch("richtig");
    let offen = || versuch("offen");
    let faelle: Vec<(&str, Vec<Event>, Option<Note>)> = vec![
        ("no attempt", vec![], None),
        ("hint only", vec![hinweis(1)], None),
        ("right at once", vec![richtig()], Some(Note::Gut)),
        (
            "wrong attempts cost nothing",
            vec![falsch(), versuch("faktor_vorzeichen"), richtig()],
            Some(Note::Gut),
        ),
        (
            "dont know first, then right",
            vec![weiss_nicht(), richtig()],
            Some(Note::Gut),
        ),
        (
            "one hint",
            vec![falsch(), hinweis(1), richtig()],
            Some(Note::Schwer),
        ),
        (
            "same hint twice is one",
            vec![falsch(), hinweis(1), hinweis(1), richtig()],
            Some(Note::Schwer),
        ),
        (
            "two hints",
            vec![falsch(), hinweis(1), hinweis(2), richtig()],
            Some(Note::Nochmal),
        ),
        (
            "hints after the right answer are free",
            vec![richtig(), hinweis(1), hinweis(2), hinweis(3), loesung()],
            Some(Note::Gut),
        ),
        (
            "solution before right",
            vec![falsch(), loesung(), richtig()],
            Some(Note::Nochmal),
        ),
        ("never right", vec![falsch(), falsch()], Some(Note::Nochmal)),
        ("dont know only", vec![weiss_nicht()], Some(Note::Nochmal)),
        (
            "multiple choice right at once",
            vec![wahl("richtig")],
            Some(Note::Gut),
        ),
        (
            "multiple choice wrong first",
            vec![wahl("falsch"), wahl("richtig")],
            Some(Note::Nochmal),
        ),
        (
            "multiple choice dont know first",
            vec![weiss_nicht(), wahl("richtig")],
            Some(Note::Nochmal),
        ),
        (
            "self comparison right",
            vec![offen(), vergleich(true)],
            Some(Note::Gut),
        ),
        (
            "self comparison wrong",
            vec![offen(), vergleich(false)],
            Some(Note::Nochmal),
        ),
        (
            "second comparison after a wrong one has seen the solution",
            vec![offen(), vergleich(false), offen(), vergleich(true)],
            Some(Note::Nochmal),
        ),
        (
            "left unsolved with Esc",
            vec![
                falsch(),
                hinweis(1),
                ev(json!({"art": "verlassen", "schritt": "s-a"})),
            ],
            None,
        ),
        (
            "self comparison after dont know does not count",
            vec![weiss_nicht(), vergleich(true)],
            Some(Note::Nochmal),
        ),
        (
            "self comparison needs a non-empty text",
            vec![
                ev(json!({"art": "versuch", "schritt": "s-a", "text": " ", "ergebnis": "offen"})),
                vergleich(true),
            ],
            Some(Note::Nochmal),
        ),
        (
            "self comparison needs the offen attempt right before",
            vec![offen(), falsch(), vergleich(true)],
            Some(Note::Nochmal),
        ),
    ];
    for (name, ereignisse, erwartet) in faelle {
        assert_eq!(note(&ereignisse, "s-a"), erwartet, "{name}");
    }
}

#[test]
fn grade_ignores_other_steps_and_unknown_events() {
    let ereignisse = vec![
        ev(json!({"art": "hinweis", "schritt": "s-b", "stufe": 1})),
        ev(json!({"art": "hinweis", "schritt": "s-b", "stufe": 2})),
        ev(json!({"art": "loesung", "schritt": "s-b"})),
        ev(json!({"art": "tutor", "schritt": "s-a", "modell": "x"})),
        versuch("richtig"),
    ];
    assert_eq!(note(&ereignisse, "s-a"), Some(Note::Gut));
    assert_eq!(note(&ereignisse, "s-b"), None);
}

#[test]
fn grade_serializes_lowercase() {
    assert_eq!(
        serde_json::to_value(Note::Nochmal).unwrap(),
        json!("nochmal")
    );
}

// --- review findings ----------------------------------------------------------------

#[test]
fn opened_explanation_blocks_further_attempts() {
    // s-periode is hidden at every level.
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 2);
    s.versuch("falsch", None).unwrap();
    s.erklaerung().unwrap();
    assert!(s.versuch("richtig", None).is_err());
    assert!(s.weiss_nicht().is_err());
    assert_eq!(s.note("s-periode"), Some(Note::Nochmal));
    s.weiter().unwrap();

    // Same for recalling a hidden step without question.
    let body = "## Weiter {#s-weiter verdeckt_ab=C}\n\nDer nächste Schritt ist $x$.\n";
    let mut s = eigene(body, Stufe::C);
    s.weiter().unwrap();
    s.weiss_nicht().unwrap();
    s.erklaerung().unwrap();
    assert!(s.versuch("x", None).is_err());
    assert!(s.selbstvergleich(true).is_err());
    assert_eq!(s.note("s-weiter"), Some(Note::Nochmal));
}

const SELBST_HINWEISE: &str = "## Operator {#s-op}

:::frage
Wie wirkt $\\hat a^\\dagger$ auf $|n\\rangle$?
:::

:::hinweise
1. Eins.
2. Zwei.
3. Drei.
:::

:::loesung
$\\sqrt{n+1}\\,|n+1\\rangle$
:::
";

#[test]
fn hints_are_locked_while_the_comparison_is_open() {
    let mut s = eigene(SELBST_HINWEISE, Stufe::C);
    s.weiter().unwrap();
    s.versuch("n |n+1>", None).unwrap();
    let a = aktuell(&s);
    assert!(!a.hinweis_verfuegbar);
    assert!(!a.geloest, "solved only after the verdict");
    let vorher = s.ereignisse().len();
    assert!(matches!(s.hinweis(), Err(AblaufFehler::VergleichOffen)));
    assert_eq!(s.ereignisse().len(), vorher);
    s.selbstvergleich(true).unwrap();
    assert!(aktuell(&s).geloest);
    assert_eq!(s.note("s-op"), Some(Note::Gut));
}

#[test]
fn start_already_sends_the_mask() {
    for (stufe, erwartet) in [
        (Stufe::C, vec![ausblenden(&[])]),
        (Stufe::H, vec![ausblenden(&[Teil::Regler, Teil::Werte])]),
        (Stufe::A, vec![]),
    ] {
        let mut s = beispiel(stufe);
        assert_eq!(befehle(&mut s), erwartet, "{stufe}");
    }
}

#[test]
fn escape_after_an_attempt_logs_verlassen_and_leaves_no_grade() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("falsch", None).unwrap();
    s.hinweis().unwrap();
    s.ueberspringen().unwrap();
    let n = s.ereignisse().len();
    assert_eq!(
        Value::Object(s.ereignisse()[n - 2].clone()),
        json!({"art": "verlassen", "lektion": LEKTION, "schritt": "s-ansatz", "sitzung": SITZUNG})
    );
    assert_eq!(s.note("s-ansatz"), None);

    // Solved or solution seen: Esc is just moving on.
    let loesungen: [fn(&mut Test) -> Result<()>; 2] = [
        |s| s.versuch("richtig", None),
        |s| {
            s.weiss_nicht()?;
            s.loesung()
        },
    ];
    for loese in loesungen {
        let mut s = beispiel(Stufe::C);
        bis(&mut s, 1);
        loese(&mut s).unwrap();
        s.ueberspringen().unwrap();
        assert!(!arten(&s).contains(&"verlassen".to_string()));
    }

    // Abort leaves the open step open as well.
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    s.abbruch().unwrap();
    let a = arten(&s);
    assert_eq!(a[a.len() - 2..], ["verlassen", "ende"]);
    assert_eq!(s.note("s-ansatz"), None);
}

#[test]
fn missing_applet_drops_bets_and_messages() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    assert!(s.ansicht().wette_aktiv);
    s.applet_fehlt().unwrap();
    assert!(befehle(&mut s).is_empty());
    let a = s.ansicht();
    assert_eq!(a.applet, None);
    assert!(!a.wette_aktiv);
    assert!(a.schritte[0].wette.is_none());
    assert!(a.weiter_moeglich);
    assert!(s.wetten(1).is_err());
    let vorher = s.ereignisse().len();
    s.weiter().unwrap();
    s.ueberspringen().unwrap();
    s.versuch("richtig", None).unwrap();
    assert!(befehle(&mut s).is_empty());
    assert!(!arten(&s)[vorher..].contains(&"wette".to_string()));
}

#[test]
fn missing_applet_skips_later_pure_bet_steps() {
    let text = format!(
        "{KOPF}## Offen {{#s-offen}}

Text.

## Wette {{#s-wette-spaet}}

Im Applet siehst du jetzt mehr.

```wette
frage: Wie ändert sich T?
messgroesse: T
preset: p
regel: zahl
toleranz: 10%
```

## Danach {{#s-danach}}

Text.
"
    );
    // With the applet the bet step is shown, without it skipped.
    for (fehlt, erwartet) in [(false, "s-wette-spaet"), (true, "s-danach")] {
        let mut s = sitzung_aus(lade(&text), Stufe::C, 0);
        s.weiter().unwrap();
        if fehlt {
            s.applet_fehlt().unwrap();
        }
        s.weiter().unwrap();
        assert_eq!(aktuell(&s).id, erwartet, "fehlt={fehlt}");
    }
}

#[test]
fn missing_applet_in_a_keeps_sketch_from_memory() {
    let mut s = beispiel(Stufe::A);
    s.applet_fehlt().unwrap();
    assert_eq!(s.ansicht().applet, Some(AppletModus::AusDemKopf));
    assert!(befehle(&mut s).is_empty());
}

#[test]
fn missing_applet_records_a_placed_bet_without_measurement() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap();
    s.wetten(1).unwrap();
    assert!(s.ansicht().wette_aktiv);
    s.applet_fehlt().unwrap();
    // FORMAT.md: without measurement there is a `wette` with `gemessen: null`.
    assert_eq!(
        letztes(&s),
        json!({"art": "wette", "lektion": LEKTION, "schritt": "s-wette", "sitzung": SITZUNG,
               "wahl": 1, "gemessen": null, "richtig": null})
    );
    assert!(befehle(&mut s).is_empty());
    let a = s.ansicht();
    assert!(!a.wette_aktiv);
    assert!(a.weiter_moeglich);
    assert_eq!(
        a.schritte[0].wette.as_ref().map(|w| w.stand.clone()),
        Some(WettStand::Fertig {
            wahl: 1.0,
            gemessen: None,
            richtig: None
        })
    );
    // A late value changes nothing, and leaving writes no second `wette`.
    assert!(!s.messwert("T", 6.3, Some(2)).unwrap());
    s.ueberspringen().unwrap();
    let wetten = arten(&s).iter().filter(|a| *a == "wette").count();
    assert_eq!(wetten, 1);
}

#[test]
fn repeated_dont_know_is_logged_once() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    s.weiss_nicht().unwrap();
    let versuche = |s: &Test| arten(s).iter().filter(|a| *a == "versuch").count();
    assert_eq!(versuche(&s), 1);
    s.versuch("falsch", None).unwrap();
    s.weiss_nicht().unwrap();
    assert_eq!(versuche(&s), 3);
}

#[test]
fn lock_stays_between_two_bets() {
    let body = format!(
        "{ZAHL_WETTE}\n## Noch eine {{#s-zwei}}\n\n```szene\npreset: grundzustand\n```\n\n```wette\n\
         frage: Und jetzt?\nmessgroesse: T\npreset: masse-x4\nregel: zahl\n```\n"
    );
    let mut s = eigene(&body, Stufe::C);
    s.weiter().unwrap();
    befehle(&mut s);
    let nr = s.wetten("6").unwrap();
    s.messwert("T", 6.3, Some(nr)).unwrap();
    // The bet itself unlocked; the next bet locks again after its scene.
    assert_eq!(
        befehle(&mut s).last(),
        Some(&Befehl::Sperre { aktiv: false })
    );
    s.weiter().unwrap();
    let b = befehle(&mut s);
    assert!(matches!(b[0], Befehl::Szene { nr: 2, .. }), "{b:?}");
    assert_eq!(b[1], Befehl::Sperre { aktiv: true });

    // Esc before betting: the lock simply stays for the next bet.
    let mut s = eigene(&body, Stufe::C);
    s.weiter().unwrap();
    befehle(&mut s);
    s.ueberspringen().unwrap();
    let b = befehle(&mut s);
    assert_eq!(b.len(), 1, "{b:?}");
    assert!(matches!(b[0], Befehl::Szene { .. }));
}

/// Fails at the n-th write (0-based), succeeds otherwise.
struct BrichtBei(usize, usize);

impl Senke for BrichtBei {
    fn schreibe(&mut self, _: &Event) -> crate::Result<()> {
        self.1 += 1;
        if self.1 - 1 == self.0 {
            return Err(crate::Error::InvalidEvent("kaputt".into()));
        }
        Ok(())
    }
}

fn aktuell_von<S: Senke>(s: &Sitzung<Fake, S>) -> SchrittAnsicht {
    s.ansicht().schritte.last().unwrap().clone()
}

#[test]
fn failed_write_in_the_middle_changes_nothing() {
    let neu = |n| {
        let mut s = Sitzung::neu(
            &beispiel_text(),
            Stufe::C,
            0,
            Id::new(),
            Fake,
            BrichtBei(n, 0),
        )
        .unwrap();
        s.start().unwrap();
        s
    };
    // Writes: start, schritt s-wette, schritt s-ansatz, then the attempt.
    let mut s = neu(3);
    s.ueberspringen().unwrap();
    s.ueberspringen().unwrap();
    let vorher = aktuell_von(&s);
    assert!(matches!(
        s.versuch("richtig", None),
        Err(AblaufFehler::Kern(_))
    ));
    assert_eq!(aktuell_von(&s), vorher);
    assert_eq!(s.ereignisse().len(), 3);
    s.versuch("richtig", None).unwrap();
    assert!(aktuell_von(&s).geloest);

    // Writes: start, schritt, then the deciding measurement.
    let mut s = neu(2);
    s.weiter().unwrap();
    let nr = s.wetten(2).unwrap();
    assert!(s.messwert("T", 6.3, Some(nr)).is_err());
    assert!(s.ansicht().wette_aktiv);
    assert!(matches!(
        aktuell_von(&s).wette.unwrap().stand,
        WettStand::Misst { .. }
    ));
    assert!(s.messwert("T", 6.3, Some(nr)).unwrap());
}

// --- bridge to the real checker (T2b), view flags for the app -------------------

fn echt(stufe: Stufe) -> Sitzung<Pruefer, Vec<Event>> {
    let mut s = Sitzung::neu(
        &beispiel_text(),
        stufe,
        0,
        SITZUNG.parse().unwrap(),
        Pruefer,
        Vec::new(),
    )
    .unwrap();
    s.start().unwrap();
    s
}

fn letztes_echt(s: &Sitzung<Pruefer, Vec<Event>>) -> Value {
    Value::Object(s.ereignisse().last().unwrap().clone())
}

fn aktuell_echt(s: &Sitzung<Pruefer, Vec<Event>>) -> SchrittAnsicht {
    s.ansicht().schritte.last().unwrap().clone()
}

#[test]
fn real_checker_logs_the_fehlbild_and_shows_its_question_back() {
    let mut s = echt(Stufe::C);
    s.ueberspringen().unwrap(); // s-wette
    s.ueberspringen().unwrap(); // s-ansatz
    s.versuch("2 sqrt(D/m)", Some(60)).unwrap();
    let e = letzter_versuch(&s);
    assert_eq!(e["ergebnis"], "faktor_vorzeichen");
    assert_eq!(e["fehlbild"], 0);
    let typ = letztes_echt(&s);
    assert_eq!(
        (&typ["art"], &typ["typ"], &typ["quelle"]),
        (&json!("fehlertyp"), &json!("faktor"), &json!("fehlbild"))
    );
    let a = aktuell_echt(&s);
    assert_eq!(a.ergebnis, Some(Bewertung::FaktorVorzeichen));
    assert!(a.rueckfrage.unwrap().starts_with("Woher kommt die 2?"));
    assert!(a.meldung.unwrap().contains("Faktor"));

    // The next attempt replaces both; a right one carries no Fehlbild.
    s.versuch("\\sqrt{D/m}", None).unwrap();
    let e = letztes_echt(&s);
    assert_eq!(e["ergebnis"], "richtig");
    assert!(e.get("fehlbild").is_none());
    let a = aktuell_echt(&s);
    assert!(a.geloest);
    assert_eq!(a.rueckfrage, None);
    assert_eq!(a.meldung, None);
}

#[test]
fn real_checker_judges_numbers_with_units() {
    let mut s = echt(Stufe::C);
    for _ in 0..3 {
        s.ueberspringen().unwrap();
    }
    s.versuch("3,14 sek", None).unwrap();
    assert_eq!(aktuell_echt(&s).ergebnis, Some(Bewertung::Unlesbar));
    s.versuch("3142 ms", None).unwrap();
    assert!(aktuell_echt(&s).geloest);
}

#[test]
fn a_wrong_choice_logs_the_matching_fehlbild() {
    let mut s = echt(Stufe::C);
    for _ in 0..4 {
        s.ueberspringen().unwrap(); // up to s-auswahl
    }
    s.auswahl(&[2], None).unwrap();
    let e = letzter_versuch(&s);
    assert_eq!(e["ergebnis"], "falsch");
    assert_eq!(e["fehlbild"], 1);
    assert_eq!(letztes_echt(&s)["art"], "fehlertyp");
    assert!(aktuell_echt(&s)
        .rueckfrage
        .unwrap()
        .contains("unter der Wurzel"));

    // No Fehlbild for [0, 2]: the log has no `fehlbild` field.
    s.auswahl(&[0, 2], None).unwrap();
    assert!(letztes_echt(&s).get("fehlbild").is_none());
    assert_eq!(aktuell_echt(&s).rueckfrage, None);
}

#[test]
fn fake_checker_without_details_keeps_working() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("fv", None).unwrap();
    assert!(letztes(&s).get("fehlbild").is_none());
    assert_eq!(aktuell(&s).meldung, None);
}

#[test]
fn versuch_moeglich_follows_the_rules_of_the_session() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap(); // s-wette: no gate
    assert!(!aktuell(&s).versuch_moeglich);
    s.ueberspringen().unwrap(); // s-ansatz: question
    assert!(aktuell(&s).versuch_moeglich);
    s.weiss_nicht().unwrap();
    // „Weiß ich nicht“ does not close it: an own attempt may still follow.
    assert!(aktuell(&s).versuch_moeglich);
    s.loesung().unwrap();
    assert!(!aktuell(&s).versuch_moeglich, "solution in view");
    assert!(s.versuch("x", None).is_err());

    s.ueberspringen().unwrap(); // s-periode
    assert!(aktuell(&s).versuch_moeglich);
    s.versuch("richtig", None).unwrap();
    assert!(!aktuell(&s).versuch_moeglich, "solved");
    // Earlier steps never accept an attempt.
    s.ueberspringen().unwrap();
    let a = s.ansicht();
    assert!(a.schritte[..a.schritte.len() - 1]
        .iter()
        .all(|x| !x.versuch_moeglich));
}

#[test]
fn versuch_moeglich_is_false_while_comparing_oneself() {
    let mut s = eigene(
        "## Frei {#s-frei}\n\n:::frage\nWas ist ein Ket?\n:::\n\n:::loesung\nEin Vektor.\n:::\n",
        Stufe::C,
    );
    s.weiter().unwrap();
    assert!(aktuell(&s).versuch_moeglich);
    s.versuch("Ein Zustand", None).unwrap();
    assert!(aktuell(&s).vergleich_offen);
    assert!(!aktuell(&s).versuch_moeglich);
    s.selbstvergleich(true).unwrap();
    assert!(!aktuell(&s).versuch_moeglich);
}

#[test]
fn hint_levels_are_counted_before_the_gate_opens() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    let a = aktuell(&s);
    assert_eq!(a.hinweis_stufen, 3);
    assert!(a.hinweise.is_empty());
    assert!(!a.hinweis_verfuegbar);
}

#[test]
fn a_reloaded_applet_is_brought_back_to_the_current_state() {
    let mut s = beispiel(Stufe::C);
    s.weiter().unwrap(); // s-wette: scene 1, locked
    befehle(&mut s);
    let szene = Befehl::Szene {
        preset: Some("grundzustand".into()),
        parameter: BTreeMap::new(),
        fest: vec!["A".into()],
        nr: 1,
    };
    let neu: Vec<Befehl> = s
        .applet_neu_aufbauen()
        .into_iter()
        .map(|n| n.befehl)
        .collect();
    assert_eq!(
        neu,
        [
            ausblenden(&[]),
            szene.clone(),
            Befehl::Sperre { aktiv: true }
        ]
    );

    s.wetten(2).unwrap();
    s.messwert("T", 6.3, Some(2)).unwrap();
    s.ueberspringen().unwrap(); // s-ansatz: values hidden, no own scene
                                // Not yet handed out: the rebuild covers them, they do not come twice.
    let neu: Vec<Befehl> = s
        .applet_neu_aufbauen()
        .into_iter()
        .map(|n| n.befehl)
        .collect();
    let erwartet = [
        ausblenden(&[Teil::Werte]),
        szene,
        Befehl::Preset {
            name: "masse-x4".into(),
            nr: 2,
        },
    ];
    assert_eq!(neu, erwartet);
    assert!(befehle(&mut s).is_empty());
    let nochmal: Vec<Befehl> = s
        .applet_neu_aufbauen()
        .into_iter()
        .map(|n| n.befehl)
        .collect();
    assert_eq!(nochmal, erwartet, "no duplicates on a second reload");
}

#[test]
fn without_applet_there_is_nothing_to_rebuild() {
    let mut s = beispiel(Stufe::A);
    s.weiter().unwrap();
    assert!(s.applet_neu_aufbauen().is_empty());
}

// --- images -------------------------------------------------------------------

const BILDER: &str = "## Gitter {#s-gitter}

Ein Gitter mit Basis.

:::bild anhang/gitter.svg
Gitter + Basis = Kristall.
:::

:::bild anhang/zelle.svg verdeckt_ab=A
Die Elementarzelle.
:::

:::frage
Wie viele Atome hat die Basis?

```antwort
art: zahl
wert: 2
einheit: 1
toleranz: 0.1
```
:::

## Verdeckt {#s-verdeckt verdeckt_ab=H}

Erklärung.

:::bild anhang/bz.svg
Erste Brillouin-Zone.
:::
";

fn bild_pfade(a: &SchrittAnsicht) -> Vec<Option<&str>> {
    a.bilder.iter().map(|b| b.pfad.as_deref()).collect()
}

#[test]
fn images_are_open_below_c_and_h() {
    for stufe in [Stufe::C, Stufe::H] {
        let mut s = eigene(BILDER, stufe);
        bis(&mut s, 0);
        let a = aktuell(&s);
        assert_eq!(
            bild_pfade(&a),
            [Some("anhang/gitter.svg"), Some("anhang/zelle.svg")]
        );
        assert_eq!(
            a.bilder[0].text.as_deref(),
            Some("Gitter + Basis = Kristall.")
        );
    }
}

#[test]
fn a_covered_image_waits_for_the_attempt_on_a() {
    let mut s = eigene(BILDER, Stufe::A);
    bis(&mut s, 0);
    let a = aktuell(&s);
    assert_eq!(bild_pfade(&a), [Some("anhang/gitter.svg"), None]);
    // Covered means: neither the file name nor the caption is in the view.
    assert_eq!(a.bilder[1].text, None);
    s.weiss_nicht().unwrap();
    assert_eq!(
        bild_pfade(&aktuell(&s)),
        [Some("anhang/gitter.svg"), Some("anhang/zelle.svg")]
    );
}

#[test]
fn a_wrong_attempt_also_opens_the_covered_image() {
    let mut s = eigene(BILDER, Stufe::A);
    bis(&mut s, 0);
    s.versuch("falsch", None).unwrap();
    assert_eq!(bild_pfade(&aktuell(&s))[1], Some("anhang/zelle.svg"));
}

#[test]
fn images_of_a_covered_step_follow_its_explanation() {
    let mut s = eigene(BILDER, Stufe::H);
    bis(&mut s, 1);
    assert_eq!(bild_pfade(&aktuell(&s)), [None]);
    s.weiss_nicht().unwrap();
    // The gate is open, but the explanation is still covered until asked for.
    assert_eq!(bild_pfade(&aktuell(&s)), [None]);
    s.erklaerung().unwrap();
    assert_eq!(bild_pfade(&aktuell(&s)), [Some("anhang/bz.svg")]);
    // On C the step is open, and so is its image.
    let mut c = eigene(BILDER, Stufe::C);
    bis(&mut c, 1);
    assert_eq!(bild_pfade(&aktuell(&c)), [Some("anhang/bz.svg")]);
}

#[test]
fn image_view_serializes_with_null_while_covered() {
    let mut s = eigene(BILDER, Stufe::A);
    bis(&mut s, 0);
    let v = serde_json::to_value(aktuell(&s)).unwrap();
    assert_eq!(
        v["bilder"],
        json!([
            {"pfad": "anhang/gitter.svg", "text": "Gitter + Basis = Kristall."},
            {"pfad": null, "text": null}
        ])
    );
}

#[test]
fn images_of_the_introduction_are_open_on_every_level() {
    let text = KOPF.replace(
        "Einleitung.\n",
        "Einleitung.\n\n:::bild anhang/schachbrett.svg\nGitter.\n:::\n",
    );
    for stufe in Stufe::ALL {
        let s = sitzung_aus(lade(&format!("{text}## A {{#s-a}}\n\nText.\n")), stufe, 0);
        let a = s.ansicht();
        assert_eq!(a.einleitung, "Einleitung.");
        assert_eq!(
            a.einleitung_bilder,
            [BildAnsicht {
                pfad: Some("anhang/schachbrett.svg".into()),
                text: Some("Gitter.".into()),
            }]
        );
    }
}

// --- error types and mandatory checks -------------------------------------------

fn fehler_ev(typ: &str) -> Event {
    ev(json!({"art": "fehlertyp", "typ": typ, "quelle": "frage"}))
}

fn typ_ereignisse<B: Bewerter>(s: &Sitzung<B, Vec<Event>>) -> Vec<Value> {
    s.ereignisse()
        .iter()
        .filter(|e| e["art"] == "fehlertyp")
        .cloned()
        .map(Value::Object)
        .collect()
}

fn check_ereignisse(s: &Test) -> Vec<Value> {
    s.ereignisse()
        .iter()
        .filter(|e| e["art"] == "check")
        .cloned()
        .map(Value::Object)
        .collect()
}

#[test]
fn checker_type_is_remembered_once_per_step() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("fv", None).unwrap();
    s.versuch("fv", None).unwrap();
    assert_eq!(
        typ_ereignisse(&s),
        [
            json!({"art": "fehlertyp", "lektion": LEKTION, "quelle": "pruefer",
                "schritt": "s-ansatz", "sitzung": SITZUNG, "typ": "faktor"})
        ]
    );
    let a = aktuell(&s);
    assert!(!a.woran_frage, "the type is known, nothing to ask");
    assert_eq!(
        a.fehler_satz.as_deref(),
        Some("Faktor/Vorzeichen – prüf beim nächsten Mal V.")
    );
    // A unit error in the same step is a second type.
    s.versuch("einheit", None).unwrap();
    assert_eq!(typ_ereignisse(&s).len(), 2);
    assert_eq!(
        aktuell(&s).fehler_satz.as_deref(),
        Some("Einheit – prüf beim nächsten Mal E.")
    );
}

#[test]
fn a_repeated_type_says_wieder() {
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(vec![fehler_ev("faktor")]);
    bis(&mut s, 1);
    s.versuch("fv", None).unwrap();
    assert_eq!(
        aktuell(&s).fehler_satz.as_deref(),
        Some("Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V.")
    );
}

#[test]
fn unknown_wrong_answer_asks_after_the_solution() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("quatsch", None).unwrap();
    assert!(typ_ereignisse(&s).is_empty());
    assert!(!aktuell(&s).woran_frage, "not before the solution");
    assert!(s.fehlertyp(Fehlertyp::Konzept).is_err());
    s.versuch("richtig", None).unwrap();
    assert!(aktuell(&s).woran_frage);
    s.fehlertyp(Fehlertyp::Mathe).unwrap();
    assert_eq!(
        letztes(&s),
        json!({"art": "fehlertyp", "lektion": LEKTION, "quelle": "frage",
               "schritt": "s-ansatz", "sitzung": SITZUNG, "typ": "mathe"})
    );
    let a = aktuell(&s);
    assert!(!a.woran_frage);
    assert_eq!(
        a.fehler_satz.as_deref(),
        Some("Mathe – prüf beim nächsten Mal O.")
    );
    assert!(s.fehlertyp(Fehlertyp::Mathe).is_err(), "only once");
}

#[test]
fn the_question_can_be_dropped_without_a_trace() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("quatsch", None).unwrap();
    s.loesung().unwrap();
    assert!(aktuell(&s).woran_frage);
    let vorher = s.ereignisse().len();
    s.fehlertyp_weg().unwrap();
    assert!(!aktuell(&s).woran_frage);
    assert_eq!(s.ereignisse().len(), vorher);
    assert!(s.fehlertyp(Fehlertyp::Konzept).is_err());
    s.weiter().unwrap();
}

#[test]
fn no_question_without_a_wrong_answer() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    s.loesung().unwrap();
    assert!(!aktuell(&s).woran_frage);
    // An unreadable input is no wrong answer either.
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("unlesbar", None).unwrap();
    s.loesung().unwrap();
    assert!(!aktuell(&s).woran_frage);
}

#[test]
fn passt_nicht_in_a_self_comparison_asks_too() {
    let body = "## Weiter {#s-weiter verdeckt_ab=C}\n\nDer nächste Schritt ist $x$.\n";
    let mut s = eigene(body, Stufe::H);
    s.weiter().unwrap();
    s.versuch("y", None).unwrap();
    assert!(!aktuell(&s).woran_frage, "the verdict is still open");
    s.selbstvergleich(false).unwrap();
    assert!(aktuell(&s).woran_frage);
    s.fehlertyp(Fehlertyp::Lesen).unwrap();
    // No check of its own and the first time: no sentence.
    assert_eq!(aktuell(&s).fehler_satz, None);
}

#[test]
fn mandatory_check_is_shown_and_highlighted() {
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("richtig", None).unwrap();
    assert_eq!(checks(&aktuell(&s)), ['E']);
    assert!(!aktuell(&s).checks[0].pflicht);

    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(vec![fehler_ev("faktor"), fehler_ev("faktor")]);
    bis(&mut s, 1);
    assert!(
        aktuell(&s).checks.is_empty(),
        "checks still follow the attempt"
    );
    s.versuch("richtig", None).unwrap();
    let a = aktuell(&s);
    assert_eq!(checks(&a), ['E', 'V']);
    assert_eq!(
        a.checks.iter().map(|c| c.pflicht).collect::<Vec<_>>(),
        [false, true]
    );

    // In A all checks show anyway; the mandatory one is marked.
    let mut s = beispiel(Stufe::A);
    s.fehler_vorher(vec![fehler_ev("faktor"), fehler_ev("faktor")]);
    bis_zu(&mut s, "s-ansatz");
    s.versuch("richtig", None).unwrap();
    let a = aktuell(&s);
    assert_eq!(checks(&a), ['E', 'G', 'V']);
    assert!(a.checks[2].pflicht && !a.checks[0].pflicht);
}

#[test]
fn a_new_pile_up_makes_the_check_mandatory_in_the_same_session() {
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(vec![fehler_ev("faktor")]);
    bis(&mut s, 1);
    s.versuch("fv", None).unwrap();
    assert!(s
        .fehlerlage()
        .pflicht
        .contains(&lektion::CheckArt::Vorzeichen));
    assert!(aktuell(&s)
        .checks
        .iter()
        .any(|c| c.buchstabe == 'V' && c.pflicht));
}

#[test]
fn every_wrong_attempt_needs_a_type() {
    let zweimal = || vec![fehler_ev("faktor"), fehler_ev("faktor")];

    // Typed, then untyped, then right: the question comes, and dropping it writes no check.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("einheit", None).unwrap();
    s.versuch("quatsch", None).unwrap();
    s.versuch("richtig", None).unwrap();
    assert!(aktuell(&s).woran_frage);
    s.fehlertyp_weg().unwrap();
    s.weiter().unwrap();
    assert!(check_ereignisse(&s).is_empty());

    // The other order: a later typed error does not answer for the earlier one.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("quatsch", None).unwrap();
    s.versuch("einheit", None).unwrap();
    s.versuch("richtig", None).unwrap();
    assert!(aktuell(&s).woran_frage);

    // Answering with a type already named logs nothing new, and the step counts as clean.
    s.fehlertyp(Fehlertyp::Einheit).unwrap();
    assert!(!aktuell(&s).woran_frage);
    assert_eq!(
        arten(&s).iter().filter(|a| *a == "fehlertyp").count(),
        1,
        "one event per type"
    );
    s.weiter().unwrap();
    assert_eq!(check_ereignisse(&s)[0]["sauber"], true);
}

#[test]
fn leaving_a_step_reports_its_mandatory_checks() {
    let zweimal = || vec![fehler_ev("faktor"), fehler_ev("faktor")];

    // Solved alone: clean.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("richtig", None).unwrap();
    s.weiter().unwrap();
    assert_eq!(
        check_ereignisse(&s),
        [
            json!({"art": "check", "check": "V", "lektion": LEKTION, "sauber": true,
                "schritt": "s-ansatz", "sitzung": SITZUNG})
        ]
    );
    assert_eq!(arten(&s).last().unwrap(), "schritt", "before the next step");

    // An error of its type: not clean.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("fv", None).unwrap();
    s.versuch("richtig", None).unwrap();
    s.weiter().unwrap();
    assert_eq!(check_ereignisse(&s)[0]["sauber"], false);

    // An error of another type still leaves V clean.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("einheit", None).unwrap();
    s.versuch("richtig", None).unwrap();
    s.weiter().unwrap();
    assert_eq!(check_ereignisse(&s)[0]["sauber"], true);

    // Unknown error, question dropped: nothing is known, nothing is written.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("quatsch", None).unwrap();
    s.versuch("richtig", None).unwrap();
    s.fehlertyp_weg().unwrap();
    s.weiter().unwrap();
    assert!(check_ereignisse(&s).is_empty());

    // Solution only: no evidence either way.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.weiss_nicht().unwrap();
    s.loesung().unwrap();
    s.weiter().unwrap();
    assert!(check_ereignisse(&s).is_empty());

    // Aborting a solved step reports it too, once.
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(zweimal());
    bis(&mut s, 1);
    s.versuch("richtig", None).unwrap();
    s.abbruch().unwrap();
    assert_eq!(check_ereignisse(&s).len(), 1);

    // Without a mandatory check nothing is written.
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 1);
    s.versuch("richtig", None).unwrap();
    s.weiter().unwrap();
    assert!(check_ereignisse(&s).is_empty());
}

#[test]
fn three_clean_steps_release_the_check() {
    let mut vorher = vec![fehler_ev("faktor"), fehler_ev("faktor")];
    for runde in 0..3 {
        let mut s = beispiel(Stufe::C);
        s.fehler_vorher(vorher.clone());
        bis(&mut s, 1);
        s.versuch("richtig", None).unwrap();
        assert!(
            aktuell(&s)
                .checks
                .iter()
                .any(|c| c.buchstabe == 'V' && c.pflicht),
            "round {runde}"
        );
        s.weiter().unwrap();
        vorher.extend(
            s.ereignisse()
                .iter()
                .filter(|e| e["art"] == "fehlertyp" || e["art"] == "check")
                .cloned(),
        );
    }
    let mut s = beispiel(Stufe::C);
    s.fehler_vorher(vorher);
    assert!(s.fehlerlage().pflicht.is_empty());
    bis(&mut s, 1);
    s.versuch("richtig", None).unwrap();
    assert_eq!(checks(&aktuell(&s)), ['E']);
}

#[test]
fn escape_or_abort_after_opening_hidden_explanation_keeps_nochmal_grade() {
    // s-periode has verdeckt_ab=C: opening its explanation reveals the answer.
    let mut s = beispiel(Stufe::C);
    bis(&mut s, 2);
    s.versuch("falsch", None).unwrap();
    s.erklaerung().unwrap();
    s.ueberspringen().unwrap();
    assert!(
        !arten(&s).contains(&"verlassen".to_string()),
        "verlassen must not erase the grade once the hidden explanation was shown"
    );
    assert_eq!(s.note("s-periode"), Some(Note::Nochmal));

    let mut s = beispiel(Stufe::C);
    bis(&mut s, 2);
    s.weiss_nicht().unwrap();
    s.erklaerung().unwrap();
    s.abbruch().unwrap();
    assert!(!arten(&s).contains(&"verlassen".to_string()));
    assert_eq!(s.note("s-periode"), Some(Note::Nochmal));
}
