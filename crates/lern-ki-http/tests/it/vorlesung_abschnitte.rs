//! VL9 against a scripted model and a made-up lecture text: no network, no key. Checked: the
//! model sees topics and text, a good answer lands in the file, a bad one gives ten-minute
//! sections and says why.

use std::future::Future;
use std::sync::Mutex;

use lern_core::ki::Verbrauch;
use lern_core::objekte::{self, Typ};
use lern_core::vorlesung::{self, abschnitte, Quelle, Stueck, Vorlesung};
use lern_core::Id;
use lern_core::Vault;
use lern_ki_http::{
    abschnitte_erstellen, Anfrage, Antwort, HttpFehler, StopGrund, Transport, Werkzeugaufruf,
    ABSCHNITTE_MAX_TOKENS,
};
use serde_json::{json, Value};

const MODELL: &str = "claude-sonnet-5";

struct Fake {
    antwort: Mutex<Option<Result<Antwort, HttpFehler>>>,
    anfragen: Mutex<Vec<Anfrage>>,
}

impl Transport for Fake {
    fn modell(&self) -> &str {
        MODELL
    }

    fn max_tokens(&self) -> u32 {
        ABSCHNITTE_MAX_TOKENS
    }

    fn sende(
        &self,
        anfrage: &Anfrage,
        _text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Antwort, HttpFehler>> + Send {
        self.anfragen.lock().unwrap().push(anfrage.clone());
        let a = self.antwort.lock().unwrap().take().expect("one call only");
        async move { a }
    }
}

fn fake(werkzeug: Option<Value>) -> Fake {
    Fake {
        antwort: Mutex::new(Some(Ok(Antwort {
            modell: MODELL.into(),
            text: String::new(),
            inhalt: vec![],
            werkzeug: werkzeug.map(|eingabe| Werkzeugaufruf {
                id: "toolu_1".into(),
                name: abschnitte::WERKZEUG.into(),
                eingabe,
            }),
            stop: StopGrund::ToolUse,
            verbrauch: Verbrauch {
                tokens_ein: 1_000,
                tokens_aus: 500,
                ..Verbrauch::default()
            },
        }))),
        anfragen: Mutex::new(Vec::new()),
    }
}

fn aufbau() -> (tempfile::TempDir, Vault, Id, String) {
    let g = tempfile::tempdir().unwrap();
    let v = Vault::init(g.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fid = fach.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(fid)).unwrap();
    let id = Id::new();
    let vo = Vorlesung {
        id,
        fach: fid.to_string(),
        titel: "VO 01 · 14.10.".into(),
        nummer: 1,
        datum: "2026-10-14".parse().unwrap(),
        dauer: 5400,
        quelle: Quelle::Datei,
        modell: Some("test".into()),
        stuecke: vec![
            Stueck {
                sekunde: 0,
                text: "Heute dünne Linsen.".into(),
            },
            Stueck {
                sekunde: 3000,
                text: "Zur Prüfung: Linsengleichung.".into(),
            },
        ],
        abschnitte: Vec::new(),
        kandidaten: Vec::new(),
        text_bis: None,
    };
    vorlesung::schreiben(&v, &vo).unwrap();
    (g, v, id, thema.id().unwrap().to_string())
}

#[tokio::test]
async fn a_good_answer_lands_in_the_file() {
    let (_g, v, id, thema) = aufbau();
    let auftrag = abschnitte::auftrag(&v, id, "2026-12-06".parse().unwrap()).unwrap();
    let f = fake(Some(json!({
        "abschnitte": [
            {"titel": "Einstieg", "sekunde": 0, "themen": [thema]},
            {"titel": "Prüfung", "sekunde": 3000},
        ],
        "kandidaten": [{"art": "pruefungsinfo", "sekunde": 3000, "text": "Linsengleichung."}],
    })));
    let g = abschnitte_erstellen(&f, &v, &auftrag).await.unwrap();
    assert!(g.ausweichen.is_none() && g.kosten_usd > 0.0);
    let anfrage = f.anfragen.lock().unwrap()[0].clone();
    assert!(anfrage.system.contains("Linsen") && anfrage.system.contains("[0:50:00]"));
    let gelesen = abschnitte::lesen(&v, id).unwrap();
    assert_eq!(gelesen.abschnitte.len(), 2);
    assert_eq!(gelesen.kandidaten.len(), 1);
}

#[tokio::test]
async fn a_useless_answer_gives_ten_minute_sections_and_the_reason() {
    let (_g, v, id, _) = aufbau();
    let auftrag = abschnitte::auftrag(&v, id, "2026-12-06".parse().unwrap()).unwrap();
    let g = abschnitte_erstellen(&fake(None), &v, &auftrag)
        .await
        .unwrap();
    assert!(g
        .ausweichen
        .as_deref()
        .is_some_and(|r| r.contains("keine Abschnitte")));
    assert!(g.kosten_usd > 0.0, "the call was paid");
    let gelesen = abschnitte::lesen(&v, id).unwrap();
    assert_eq!(gelesen.abschnitte.len(), 9);
    assert!(gelesen.abschnitte.iter().all(|a| a.titel.is_none()));
}
