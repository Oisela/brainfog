//! A part of a mock exam sent to the tutor, against a scripted model: no network, no key. What
//! is checked is what the app promises around the call: the cost is known before, the points stay
//! in their bounds and nothing is corrected without the learner.

use std::collections::VecDeque;
use std::future::Future;
use std::sync::Mutex;

use lern_core::altpruefung::{Altaufgabe, Art, Pruefung, Teilaufgabe};
use lern_core::ki::{self, Verbrauch};
use lern_core::korrektur::{self, Foto};
use lern_core::log;
use lern_core::{probepruefung, Id, Vault};
use lern_ki_http::{
    korrektur_anfrage, korrektur_hoechstkosten, korrektur_vorschlagen, Anfrage, Antwort,
    HttpFehler, StopGrund, Transport, TutorFehler, Werkzeugaufruf, LEHR_MODELL,
};
use serde_json::{json, Value};

struct Fake {
    antworten: Mutex<VecDeque<Result<Antwort, HttpFehler>>>,
    anfragen: Mutex<Vec<Anfrage>>,
    verbindung: Option<&'static str>,
}

impl Fake {
    fn neu(a: Vec<Result<Antwort, HttpFehler>>) -> Self {
        Fake {
            antworten: Mutex::new(a.into()),
            anfragen: Mutex::new(Vec::new()),
            verbindung: None,
        }
    }
}

impl Transport for Fake {
    fn modell(&self) -> &str {
        "claude-haiku-5-5"
    }

    fn max_tokens(&self) -> u32 {
        100
    }

    fn verbindung(&self) -> Option<&str> {
        self.verbindung
    }

    fn sende(
        &self,
        anfrage: &Anfrage,
        _text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        self.anfragen.lock().unwrap().push(anfrage.clone());
        let a = self
            .antworten
            .lock()
            .unwrap()
            .pop_front()
            .expect("an unplanned call to the model");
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

fn vorschlag(eingabe: Value) -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: "claude-haiku-5-5".into(),
        text: String::new(),
        inhalt: vec![
            json!({"type": "tool_use", "id": "t1", "name": korrektur::WERKZEUG, "input": eingabe}),
        ],
        werkzeug: Some(Werkzeugaufruf {
            id: "t1".into(),
            name: korrektur::WERKZEUG.into(),
            eingabe,
        }),
        stop: StopGrund::ToolUse,
        verbrauch: verbrauch(),
    })
}

fn nur_text() -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: "claude-haiku-5-5".into(),
        text: "Sieht gut aus.".into(),
        inhalt: vec![json!({"type": "text", "text": "Sieht gut aus."})],
        werkzeug: None,
        stop: StopGrund::EndTurn,
        verbrauch: verbrauch(),
    })
}

fn pruefung() -> Pruefung {
    Pruefung {
        id: Id::new(),
        titel: "Klausur".into(),
        fach: None,
        datum: None,
        art: Art::Pruefung,
        dauer_min: Some(60),
        max: None,
        unberuehrt: false,
        teilaufgaben: vec![Teilaufgabe {
            nr: "1".into(),
            punkte: 6.0,
            typ: None,
            familie: None,
            hauptknoten: None,
            themen: vec![],
            titel: None,
            quelle: None,
            link: None,
            ausschnitt: None,
            kapitel: vec![],
            lektionen: vec![],
            altaufgaben: vec![Altaufgabe {
                lektion: "L".into(),
                titel: "Teil".into(),
                aufgabe: "Rechne das.".into(),
                loesung: Some("So geht das.".into()),
                bilder: vec![],
            }],
        }],
        prof: Some("Prof. Muster".into()),
        quelle: None,
        link: None,
        notenschluessel: None,
        hilfsmittel: None,
        ki: None,
        ki_bestaetigt: None,
    }
}

fn fixture(p: &Pruefung) -> (tempfile::TempDir, Vault, Id) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("test").unwrap();
    let probe = probepruefung::starte(&v, p, None).unwrap();
    probepruefung::gib_ab(&v, probe).unwrap();
    (dir, v, probe)
}

fn korrekturen(v: &Vault) -> usize {
    log::read_all(&v.path("sitzungen"))
        .unwrap()
        .events
        .iter()
        .filter(|e| e.get("art").and_then(Value::as_str) == Some("probe_korrektur"))
        .count()
}

#[tokio::test]
async fn a_proposal_changes_no_points_and_the_cost_is_accounted() {
    let p = pruefung();
    let (_d, v, probe) = fixture(&p);
    let a = korrektur::auftrag(&v, probe, &p, "1", Some("Meine Rechnung"), None).unwrap();
    assert!(korrektur_hoechstkosten(&a, LEHR_MODELL) > 0.0);
    let f = Fake::neu(vec![vorschlag(
        json!({"punkte": 40, "ungewiss": false, "begruendung": "Alles richtig."}),
    )]);
    let e = korrektur_vorschlagen(&f, &v, &a).await.unwrap();
    assert_eq!(e.vorschlag.punkte, Some(6.0), "limited to the maximum");
    assert!(e.vorschlag.begrenzt);
    assert!(e.kosten_usd > 0.0);
    assert_eq!(korrekturen(&v), 0, "nothing is taken over by itself");
    assert_eq!(korrektur::vorschlaege(&v, probe).unwrap().len(), 1);
    assert!(ki::ausgegeben_usd(&v).unwrap() > 0.0);

    let sent = &f.anfragen.lock().unwrap()[0];
    assert_eq!(sent.tool_choice.as_ref().unwrap()["type"], "auto");
    assert!(sent.system.contains("Prof. Muster"));
    assert!(sent.system.contains("So geht das."));
}

#[tokio::test]
async fn a_model_that_calls_no_tool_writes_nothing_and_names_the_cost() {
    let p = pruefung();
    let (_d, v, probe) = fixture(&p);
    let a = korrektur::auftrag(&v, probe, &p, "1", Some("Meine Rechnung"), None).unwrap();
    let f = Fake::neu(vec![nur_text()]);
    let e = korrektur_vorschlagen(&f, &v, &a).await.unwrap_err();
    assert!(matches!(e, TutorFehler::ProbeUngueltig { .. }), "{e}");
    assert!(e.to_string().contains("gekostet"));
    assert!(korrektur::vorschlaege(&v, probe).unwrap().is_empty());
    // What was typed is kept for the next try.
    let lage = korrektur::lage(&v, probe, &p, "1").unwrap();
    assert_eq!(lage.antwort.as_deref(), Some("Meine Rechnung"));
}

#[tokio::test]
async fn the_budget_stops_a_call_before_it_is_paid() {
    let p = pruefung();
    let (_d, v, probe) = fixture(&p);
    ki::setze_budget(&v, 0.0).unwrap();
    let a = korrektur::auftrag(&v, probe, &p, "1", Some("Meine Rechnung"), None).unwrap();
    let f = Fake::neu(vec![]);
    let e = korrektur_vorschlagen(&f, &v, &a).await.unwrap_err();
    assert!(e.to_string().starts_with("Budget-Stopp"), "{e}");
    assert!(f.anfragen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_photo_goes_along_and_is_counted_by_what_it_costs() {
    let p = pruefung();
    let (_d, v, probe) = fixture(&p);
    // A photo of a megabyte is not half a million tokens.
    let foto = Foto {
        medientyp: "image/jpeg".into(),
        daten: "A".repeat(1_000_000),
    };
    let a = korrektur::auftrag(&v, probe, &p, "1", None, Some(foto)).unwrap();
    let k = korrektur_hoechstkosten(&a, "claude-haiku-5-5");
    assert!(k < 0.05, "{k}");
    let inhalt = korrektur_anfrage(&a).messages[0]["content"].clone();
    assert_eq!(inhalt[0]["type"], "image");
    assert_eq!(inhalt[0]["source"]["media_type"], "image/jpeg");

    let f = Fake::neu(vec![vorschlag(
        json!({"punkte": 2, "ungewiss": true, "begruendung": "Schwer zu lesen."}),
    )]);
    let e = korrektur_vorschlagen(&f, &v, &a).await.unwrap();
    assert!(e.vorschlag.ungewiss);
    // The log only notes that there was one.
    let roh = log::read_all(&v.path("sitzungen")).unwrap();
    let antwort = roh
        .events
        .iter()
        .find(|e| e.get("art").and_then(Value::as_str) == Some("probe_antwort"))
        .unwrap();
    assert_eq!(antwort["foto"], json!(true));
    assert!(!Value::Object(antwort.clone())
        .to_string()
        .contains(&"A".repeat(32)));
}

#[tokio::test]
async fn the_connection_goes_into_both_lines_and_its_own_limit_stops_the_call() {
    let p = pruefung();
    let (_d, v, probe) = fixture(&p);
    let a = korrektur::auftrag(&v, probe, &p, "1", Some("Meine Rechnung"), None).unwrap();
    ki::setze_budget_verbindung(&v, "api", Some(0.0)).unwrap();
    let mut f = Fake::neu(vec![vorschlag(
        json!({"punkte": 3, "ungewiss": false, "begruendung": "Halb."}),
    )]);
    f.verbindung = Some("api");
    let e = korrektur_vorschlagen(&f, &v, &a).await.unwrap_err();
    assert!(e.to_string().contains("Grenze dieser Verbindung"), "{e}");
    assert!(f.anfragen.lock().unwrap().is_empty());

    ki::setze_budget_verbindung(&v, "api", None).unwrap();
    korrektur_vorschlagen(&f, &v, &a).await.unwrap();
    let zeilen = log::read_all(&v.path("ausgaben")).unwrap().events;
    assert_eq!(zeilen.len(), 2);
    assert!(
        zeilen.iter().all(|e| e["verbindung"] == "api"),
        "{zeilen:?}"
    );
    assert!(ki::budgetstand(&v).unwrap().ausgegeben_je_verbindung["api"] > 0.0);
}
