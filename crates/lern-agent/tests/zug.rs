//! Integration checks for `lern-agent` helpers that do not depend on the removed turn loop.
//! The live HTTP turn loop lives solely in `lern-ki-http::frei`.

use std::sync::Arc;

use lern_agent::{frage_denker, DenkerWache, DENKER_REKURSION_BLOCKIERT, DENKER_WERKZEUG};
use lern_core::dialog::Stop;
use lern_core::{Id, Vault};
use lern_ki_http::HttpFehler;
use serde_json::json;

const DENKER_MODELL: &str = "claude-opus-5-5";

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

#[tokio::test]
async fn denker_fragen_blocks_recursion_and_nested_tool_calls() {
    let (_d, v) = vault();
    let id = Id::new();
    let wache = DenkerWache::default();
    let notify = Arc::new(tokio::sync::Notify::new());
    let release = Arc::new(tokio::sync::Notify::new());
    let n1 = Arc::clone(&notify);
    let r1 = Arc::clone(&release);

    struct BlockingAnbieter {
        started: Arc<tokio::sync::Notify>,
        release: Arc<tokio::sync::Notify>,
    }
    impl lern_ki_http::Anbieter for BlockingAnbieter {
        fn modell_name(&self) -> &str {
            DENKER_MODELL
        }
        fn antwort_grenze(&self) -> u32 {
            1024
        }
        fn schaetze_bitte(&self, _: &lern_core::dialog::Bitte) -> u64 {
            50
        }
        async fn sende_bitte(
            &self,
            bitte: &lern_core::dialog::Bitte,
            _: &mut (dyn FnMut(&str) + Send),
        ) -> Result<lern_core::dialog::Zug, HttpFehler> {
            assert!(bitte.werkzeuge.is_empty());
            assert_eq!(bitte.wahl, lern_core::dialog::Wahl::Keine);
            self.started.notify_one();
            self.release.notified().await;
            // Misbehaving provider tries to call a tool anyway: must be blocked/ignored.
            Ok(lern_core::dialog::Zug {
                text: String::new(),
                aufrufe: vec![lern_core::dialog::WerkzeugAufruf {
                    id: "nested_1".into(),
                    name: DENKER_WERKZEUG.into(),
                    eingabe: json!({"problemstellung": "rekursiv"}),
                }],
                stop: Stop::Werkzeug,
                verbrauch: lern_core::ki::Verbrauch::default(),
                modell: DENKER_MODELL.into(),
                roh: None,
            })
        }
    }

    let mut w1 = Vec::new();
    let mut w2 = Vec::new();
    let mut bau1 = Some(|_: &str| {
        Ok(BlockingAnbieter {
            started: n1,
            release: r1,
        })
    });
    let mut bau2 = Some(|_: &str| -> Result<BlockingAnbieter, HttpFehler> {
        panic!("re-entrant call must be blocked before constructing provider");
    });
    let eingabe1 = json!({"problemstellung": "Erstfrage"});
    let erster = frage_denker(
        &v,
        Some(id),
        1,
        &eingabe1,
        Some(DENKER_MODELL),
        &wache,
        &mut bau1,
        &mut w1,
    );
    let zweiter = async {
        notify.notified().await;
        let out = frage_denker(
            &v,
            Some(id),
            1,
            &json!({"problemstellung": "Verschachtelt"}),
            Some(DENKER_MODELL),
            &wache,
            &mut bau2,
            &mut w2,
        )
        .await;
        release.notify_one();
        out
    };
    let ((e1, _), (e2, k2)) = tokio::join!(erster, zweiter);
    assert!(e1.fehler && e1.text == DENKER_REKURSION_BLOCKIERT, "{e1:?}");
    assert!(e2.fehler && e2.text == DENKER_REKURSION_BLOCKIERT, "{e2:?}");
    assert_eq!(k2, 0.0);
}
