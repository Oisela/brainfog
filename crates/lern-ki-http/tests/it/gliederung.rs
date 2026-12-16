//! The outline of a PDF through a scripted model (QE2): no network, no key. Checked: the model
//! sees the first pages, the checked outline is kept, and a call without one is paid and says so.

use std::future::Future;
use std::sync::Mutex;

use lern_core::bretter::plan::gliederung_modell::{self as modell, WERKZEUG};
use lern_core::bretter::plan::{pdf_gliederung, GliederungHerkunft};
use lern_core::dateien;
use lern_core::dialog::{Bitte, Stop, WerkzeugAufruf, Zug};
use lern_core::ki::Verbrauch;
use lern_core::pdftext;
use lern_core::quelltext::SeitenText;
use lern_core::Vault;
use lern_ki_http::{
    gliederung_erkennen, Anbieter, Anfrage, Antwort, HttpFehler, StopGrund, Transport,
    Werkzeugaufruf, GLIEDERUNG_MAX_TOKENS,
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
        GLIEDERUNG_MAX_TOKENS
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
async fn the_first_pages_go_out_and_the_checked_outline_is_kept() {
    let g = tempfile::tempdir().unwrap();
    let v = Vault::init(g.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(drive.path().join("T3")).unwrap();
    std::fs::write(
        drive.path().join("T3/Skript.pdf"),
        lern_core::testvault::pdf("Skript", 20),
    )
    .unwrap();
    let id = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, id).unwrap();
    let datei = dateien::dateien(&v, id).unwrap()[0].kennung.to_string();
    let seiten: Vec<SeitenText> = (1..=20)
        .map(|p| SeitenText {
            seite: p,
            text: format!("Text von Seite {p}"),
        })
        .collect();
    pdftext::ablegen(&v, "T3/Skript.pdf", &seiten).unwrap();
    assert_eq!(
        pdf_gliederung(&v, &datei).unwrap().unwrap().herkunft,
        GliederungHerkunft::Keine
    );

    let auftrag = modell::auftrag(&v, &datei).unwrap();
    let f = fake(Some(json!({"kapitel": [
        {"titel": "1 Coulomb", "ebene": 1, "seite": 3},
        {"titel": "2 Gauß", "ebene": 1, "seite": 9},
        {"titel": "3 Potential", "ebene": 1, "seite": 15},
    ]})));
    let e = gliederung_erkennen(&f, &v, &auftrag).await.unwrap();
    assert_eq!(e.gliederung.kapitel.len(), 3);
    assert!(e.kosten_usd > 0.0);
    let anfrage = f.anfragen.lock().unwrap()[0].clone();
    assert!(
        anfrage.system.contains("=== PDF-Seite 15 ===") && !anfrage.system.contains("PDF-Seite 16"),
        "only the first pages"
    );
    let jetzt = pdf_gliederung(&v, &datei).unwrap().unwrap();
    assert_eq!(jetzt.herkunft, GliederungHerkunft::Modell);

    let leer = gliederung_erkennen(&fake(Some(json!({"kapitel": []}))), &v, &auftrag)
        .await
        .unwrap_err()
        .to_string();
    assert!(
        leer.contains("keine Gliederung") && leer.contains('$'),
        "{leer}"
    );
}

#[tokio::test]
async fn outline_recognition_runs_over_anbieter() {
    struct DirectAnbieter {
        modell: &'static str,
        eingabe: Value,
    }

    impl Anbieter for DirectAnbieter {
        fn modell_name(&self) -> &str {
            self.modell
        }

        fn antwort_grenze(&self) -> u32 {
            GLIEDERUNG_MAX_TOKENS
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
    std::fs::create_dir_all(drive.path().join("T3")).unwrap();
    std::fs::write(
        drive.path().join("T3/Skript.pdf"),
        lern_core::testvault::pdf("Skript", 6),
    )
    .unwrap();
    let id = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, id).unwrap();
    let datei = dateien::dateien(&v, id).unwrap()[0].kennung.to_string();
    let seiten: Vec<SeitenText> = (1..=6)
        .map(|p| SeitenText {
            seite: p,
            text: format!("Seite {p}"),
        })
        .collect();
    pdftext::ablegen(&v, "T3/Skript.pdf", &seiten).unwrap();

    let auftrag = modell::auftrag(&v, &datei).unwrap();
    let anbieter = DirectAnbieter {
        modell: "gpt-6-luna",
        eingabe: json!({"kapitel": [
            {"titel": "1 Mechanik", "ebene": 1, "seite": 1},
            {"titel": "2 Optik", "ebene": 1, "seite": 3},
            {"titel": "3 Wellen", "ebene": 1, "seite": 5},
        ]}),
    };
    let erkannt = gliederung_erkennen(&anbieter, &v, &auftrag).await.unwrap();
    assert_eq!(erkannt.gliederung.kapitel.len(), 3);
    assert!(erkannt.kosten_usd > 0.0);
}
