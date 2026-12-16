//! "Ordner einordnen lassen" against a scripted model: no network, no key. Checked: the model sees
//! the one folder, only checked proposals come back, and the call alone files nothing.

use std::future::Future;
use std::sync::Mutex;

use lern_core::dateien;
use lern_core::dialog::{Bitte, Stop, WerkzeugAufruf, Zug};
use lern_core::einordnen::{self, WERKZEUG};
use lern_core::ki::Verbrauch;
use lern_core::Vault;
use lern_ki_http::{
    einordnen_vorschlagen, Anbieter, Anfrage, Antwort, HttpFehler, StopGrund, Transport,
    Werkzeugaufruf, EINORDNEN_MAX_TOKENS,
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
        EINORDNEN_MAX_TOKENS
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
                name: WERKZEUG.into(),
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

#[tokio::test]
async fn one_folder_goes_out_and_only_checked_proposals_come_back() {
    let g = tempfile::tempdir().unwrap();
    let v = Vault::init(g.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    for rel in ["T3/Skript.pdf", "Optik/Klausur.pdf"] {
        let p = drive.path().join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, rel).unwrap();
    }
    let id = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, id).unwrap();
    let auftrag = einordnen::auftrag(&v, id, "T3").unwrap();

    let f = fake(Some(json!({"dateien": [
        {"pfad": "T3/Skript.pdf", "art": "skript", "herkunft": "Prof. Huber"},
        {"pfad": "Optik/Klausur.pdf", "art": "altpruefung"},
    ]})));
    let e = einordnen_vorschlagen(&f, &v, &auftrag).await.unwrap();
    assert_eq!(e.vorschlaege.len(), 1);
    assert_eq!(e.vorschlaege[0].herkunft.as_deref(), Some("Prof. Huber"));
    assert!(e.kosten_usd > 0.0);
    let anfrage = f.anfragen.lock().unwrap()[0].clone();
    assert!(anfrage.system.contains("T3/Skript.pdf") && !anfrage.system.contains("Optik"));
    assert_eq!(anfrage.tool_choice.unwrap()["type"], "auto");
    assert!(
        dateien::dateien(&v, id)
            .unwrap()
            .iter()
            .all(|d| d.art.is_none()),
        "the proposal alone files nothing"
    );

    let leer = einordnen_vorschlagen(&fake(None), &v, &auftrag)
        .await
        .unwrap_err()
        .to_string();
    assert!(
        leer.contains("keine Vorschläge") && leer.contains('$'),
        "{leer}"
    );
}

#[tokio::test]
async fn folder_sorting_runs_over_anbieter() {
    struct DirectAnbieter {
        modell: &'static str,
        eingabe: Value,
    }

    impl Anbieter for DirectAnbieter {
        fn modell_name(&self) -> &str {
            self.modell
        }

        fn antwort_grenze(&self) -> u32 {
            EINORDNEN_MAX_TOKENS
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            100
        }

        fn sende_bitte(
            &self,
            bitte: &Bitte,
            _text: &mut (dyn FnMut(&str) + Send),
        ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
            assert_eq!(bitte.werkzeuge.len(), 1);
            assert_eq!(bitte.werkzeuge[0].name, WERKZEUG);
            let eingabe = self.eingabe.clone();
            let modell = self.modell.to_string();
            async move {
                Ok(Zug {
                    modell,
                    text: String::new(),
                    aufrufe: vec![WerkzeugAufruf {
                        id: "call-1".into(),
                        name: WERKZEUG.into(),
                        eingabe,
                    }],
                    stop: Stop::Werkzeug,
                    verbrauch: Verbrauch {
                        tokens_ein: 500,
                        tokens_aus: 200,
                        ..Verbrauch::default()
                    },
                    roh: None,
                })
            }
        }
    }

    let g = tempfile::tempdir().unwrap();
    let v = Vault::init(g.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    let p = drive.path().join("T3/Skript.pdf");
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, "Skript").unwrap();
    let id = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, id).unwrap();
    let auftrag = einordnen::auftrag(&v, id, "T3").unwrap();

    let anbieter = DirectAnbieter {
        modell: "gemini-3.5-flash",
        eingabe: json!({"dateien": [
            {"pfad": "T3/Skript.pdf", "art": "skript", "herkunft": "Prof. Huber"},
        ]}),
    };
    let e = einordnen_vorschlagen(&anbieter, &v, &auftrag)
        .await
        .unwrap();
    assert_eq!(e.vorschlaege.len(), 1);
    assert_eq!(e.vorschlaege[0].herkunft.as_deref(), Some("Prof. Huber"));
    assert!(e.kosten_usd > 0.0);
}
