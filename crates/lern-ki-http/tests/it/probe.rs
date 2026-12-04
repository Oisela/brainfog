//! Generated exams against a scripted model: no network, no key. What is checked here is what
//! the app promises around the call: the cost is known before, the budget holds, the request has
//! no forced tool, and only a valid answer reaches the vault.

use std::collections::VecDeque;
use std::future::Future;
use std::sync::Mutex;

use lern_core::altpruefung::{self, Art, KiStand};
use lern_core::ki::{self, Verbrauch};
use lern_core::kiprobe::{self, Auftrag};
use lern_core::objekte::{self, Typ};
use lern_core::Vault;
use lern_ki_http::{
    probe_anfrage, probe_erzeugen, probe_hoechstkosten, Anfrage, Antwort, HttpFehler, StopGrund,
    Transport, TutorFehler, Werkzeugaufruf, LEHR_MODELL, PROBE_MAX_TOKENS,
};
use serde_json::{json, Value};

struct Fake {
    antworten: Mutex<VecDeque<Result<Antwort, HttpFehler>>>,
    anfragen: Mutex<Vec<Anfrage>>,
}

impl Fake {
    fn neu(antworten: Vec<Result<Antwort, HttpFehler>>) -> Self {
        Fake {
            antworten: Mutex::new(antworten.into()),
            anfragen: Mutex::new(Vec::new()),
        }
    }
}

impl Transport for Fake {
    fn modell(&self) -> &str {
        LEHR_MODELL
    }

    fn max_tokens(&self) -> u32 {
        PROBE_MAX_TOKENS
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
        tokens_ein: 10_000,
        tokens_aus: 5_000,
        ..Verbrauch::default()
    }
}

fn abgabe(eingabe: Value) -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: LEHR_MODELL.into(),
        text: String::new(),
        inhalt: vec![],
        werkzeug: Some(Werkzeugaufruf {
            id: "toolu_1".into(),
            name: kiprobe::WERKZEUG.into(),
            eingabe,
        }),
        stop: StopGrund::ToolUse,
        verbrauch: verbrauch(),
    })
}

fn text(stop: StopGrund) -> Result<Antwort, HttpFehler> {
    Ok(Antwort {
        modell: LEHR_MODELL.into(),
        text: "Hier ist die Prüfung.".into(),
        inhalt: vec![],
        werkzeug: None,
        stop,
        verbrauch: verbrauch(),
    })
}

struct Aufbau {
    _dir: tempfile::TempDir,
    vault: Vault,
    fach: String,
    ordner: std::path::PathBuf,
}

fn aufbau() -> Aufbau {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::init(dir.path()).unwrap();
    vault.set_device("pc").unwrap();
    let fach = objekte::create(&vault, Typ::Fach, "Festkörper", None).unwrap();
    for t in ["Fermigas", "Phononen", "Bloch"] {
        objekte::create(&vault, Typ::Thema, t, fach.id()).unwrap();
    }
    Aufbau {
        fach: fach.id().unwrap().to_string(),
        ordner: fach.path.parent().unwrap().to_path_buf(),
        _dir: dir,
        vault,
    }
}

fn auftrag(a: &Aufbau) -> Auftrag {
    kiprobe::auftrag(&a.vault, &a.fach, "2026-10-31".parse().unwrap(), None).unwrap()
}

fn gute_eingabe(auftrag: &Auftrag) -> Value {
    let teile: Vec<Value> = auftrag
        .plan
        .themen
        .iter()
        .enumerate()
        .map(|(i, t)| {
            json!({
                "nr": (i + 1).to_string(),
                "titel": format!("Zu {}", t.titel),
                "punkte": t.punkte,
                "thema": t.thema,
                "aufgabe": "Berechne $E_F$.",
                "loesung": "Es folgt $E_F = 1\\,\\mathrm{eV}$.",
            })
        })
        .collect();
    json!({ "teilaufgaben": teile })
}

fn dateien(a: &Aufbau) -> usize {
    altpruefung::lade_fach(&a.ordner).unwrap().0.len()
}

#[tokio::test]
async fn a_valid_answer_becomes_an_unchecked_exam_and_is_paid_for() {
    let a = aufbau();
    let auftrag = auftrag(&a);
    let fake = Fake::neu(vec![abgabe(gute_eingabe(&auftrag))]);
    let fertig = probe_erzeugen(&fake, &a.vault, &auftrag).await.unwrap();
    assert_eq!(fertig.angelegt.titel, "KI-Probeprüfung 1");
    assert!(fertig.kosten_usd > 0.0);
    assert!(fertig.warnungen.is_empty());

    let (p, kaputt) = altpruefung::lade_fach(&a.ordner).unwrap();
    assert!(kaputt.is_empty());
    assert_eq!(p[0].art, Art::KiProbe);
    assert_eq!(p[0].ki, Some(KiStand::Ungeprueft));
    assert!(p[0].quelle.as_deref().unwrap().contains(LEHR_MODELL));
    assert!((ki::ausgegeben_usd(&a.vault).unwrap() - fertig.kosten_usd).abs() < 1e-9);
}

#[tokio::test]
async fn the_request_uses_no_forced_tool_and_carries_the_plan() {
    let a = aufbau();
    let auftrag = auftrag(&a);
    let fake = Fake::neu(vec![abgabe(gute_eingabe(&auftrag))]);
    probe_erzeugen(&fake, &a.vault, &auftrag).await.unwrap();
    let anfrage = fake.anfragen.lock().unwrap()[0].clone();
    // Opus and Sonnet answer a forced tool with a 400.
    assert_eq!(anfrage.tool_choice.unwrap()["type"], "auto");
    assert_eq!(anfrage.tools.unwrap()[0]["name"], kiprobe::WERKZEUG);
    assert!(anfrage.system.contains(&auftrag.plan.themen[0].thema));
    assert!(anfrage.system.contains("Höchstpunktzahl"));
    assert_eq!(probe_anfrage(&auftrag).messages.len(), 1);
}

#[tokio::test]
async fn an_answer_without_the_exam_writes_nothing_and_names_the_cost() {
    let a = aufbau();
    let auftrag = auftrag(&a);
    for (antwort, wort) in [
        (text(StopGrund::EndTurn), "keine Prüfung"),
        (text(StopGrund::Refusal), "abgelehnt"),
        (text(StopGrund::MaxTokens), "zu lang"),
        (abgabe(json!({"teilaufgaben": []})), "nichts gespeichert"),
    ] {
        let fake = Fake::neu(vec![antwort]);
        let e = probe_erzeugen(&fake, &a.vault, &auftrag).await.unwrap_err();
        let meldung = e.to_string();
        assert!(meldung.contains(wort), "{meldung}");
        assert!(meldung.contains('$'), "{meldung}");
        assert_eq!(dateien(&a), 0);
    }
}

#[tokio::test]
async fn another_tool_is_no_exam() {
    let a = aufbau();
    let auftrag = auftrag(&a);
    let mut antwort = abgabe(gute_eingabe(&auftrag)).unwrap();
    antwort.werkzeug.as_mut().unwrap().name = "etwas_anderes".into();
    let e = probe_erzeugen(&Fake::neu(vec![Ok(antwort)]), &a.vault, &auftrag)
        .await
        .unwrap_err();
    assert!(e.to_string().contains("keine Prüfung"), "{e}");
    assert_eq!(dateien(&a), 0);
}

#[tokio::test]
async fn the_budget_stops_the_call_before_anything_is_sent() {
    let a = aufbau();
    ki::setze_budget(&a.vault, 0.01).unwrap();
    let auftrag = auftrag(&a);
    assert!(probe_hoechstkosten(&auftrag, LEHR_MODELL) > 0.01);
    let fake = Fake::neu(vec![]);
    let e = probe_erzeugen(&fake, &a.vault, &auftrag).await.unwrap_err();
    assert!(matches!(e, TutorFehler::BudgetStopp { .. }), "{e}");
    assert!(fake.anfragen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn without_a_device_nothing_is_paid() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::init(dir.path()).unwrap();
    let fach = objekte::create(&vault, Typ::Fach, "F", None).unwrap();
    objekte::create(&vault, Typ::Thema, "T", fach.id()).unwrap();
    let id = fach.id().unwrap().to_string();
    let auftrag = kiprobe::auftrag(&vault, &id, "2026-10-31".parse().unwrap(), None).unwrap();
    let fake = Fake::neu(vec![]);
    assert!(probe_erzeugen(&fake, &vault, &auftrag).await.is_err());
    assert!(fake.anfragen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn the_cost_named_before_is_the_worst_case_of_what_is_charged() {
    let a = aufbau();
    let auftrag = auftrag(&a);
    let hoechstens = probe_hoechstkosten(&auftrag, LEHR_MODELL);
    let fake = Fake::neu(vec![abgabe(gute_eingabe(&auftrag))]);
    let fertig = probe_erzeugen(&fake, &a.vault, &auftrag).await.unwrap();
    assert!(fertig.kosten_usd <= hoechstens);
}
