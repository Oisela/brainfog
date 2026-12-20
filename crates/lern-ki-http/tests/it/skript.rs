//! Script preprocessing through a scripted cheap model (PC1): no network, no key.

use std::future::Future;

use lern_core::dialog::{Bitte, Stop, WerkzeugAufruf, Zug};
use lern_core::ki::Verbrauch;
use lern_core::pdf;
use lern_core::pdftext;
use lern_core::quelltext::SeitenText;
use lern_core::skript_cache::{self, CacheStatus, WERKZEUG};
use lern_core::Vault;
use lern_ki_http::{
    skript_vorverarbeiten, Anbieter, HttpFehler, SKRIPT_VORVERARBEITUNG_MAX_TOKENS,
};
use serde_json::{json, Value};

struct DirectAnbieter {
    eingabe: Value,
}

impl Anbieter for DirectAnbieter {
    fn modell_name(&self) -> &str {
        "gpt-6-luna"
    }

    fn antwort_grenze(&self) -> u32 {
        SKRIPT_VORVERARBEITUNG_MAX_TOKENS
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
        async move {
            Ok(Zug {
                modell: "gpt-6-luna".into(),
                text: String::new(),
                aufrufe: vec![WerkzeugAufruf {
                    id: "call-1".into(),
                    name: WERKZEUG.into(),
                    eingabe,
                }],
                stop: Stop::Werkzeug,
                verbrauch: Verbrauch {
                    tokens_ein: 400,
                    tokens_aus: 150,
                    ..Verbrauch::default()
                },
                roh: None,
            })
        }
    }
}

#[tokio::test]
async fn script_preprocessing_stores_cache_and_reports_invalid_output() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    std::fs::write(
        uni.join("Optik/Skript.pdf"),
        lern_core::testvault::pdf("Skript", 8),
    )
    .unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    let seiten: Vec<SeitenText> = (1..=8)
        .map(|p| SeitenText {
            seite: p,
            text: format!("Seite {p}\nSatz 1.1: Prinzip\nE = h f (1.1)"),
        })
        .collect();
    pdftext::ablegen(&v, "Optik/Skript.pdf", &seiten).unwrap();

    let auftrag = skript_cache::auftrag(&v, "Optik/Skript.pdf").unwrap();
    let ok = skript_vorverarbeiten(
        &DirectAnbieter {
            eingabe: json!({
                "notations_delta": ["Gauß-Einheiten", "Fourier: exp(+i k x)"],
                "toc": [
                    {"titel": "1 Grundlagen", "ebene": 1, "seite": 1},
                    {"titel": "2 Anwendungen", "ebene": 1, "seite": 5},
                ],
                "formeln": [
                    {"art": "formel", "nummer": "1.1", "titel": "Planck-Einstein", "seite": 1, "kurz": "E = h f"},
                ],
            }),
        },
        &v,
        &auftrag,
    )
    .await
    .unwrap();
    assert!(ok.kosten_usd > 0.0);
    assert_eq!(ok.cache.notations_delta.len(), 2);
    assert_eq!(ok.cache.toc.len(), 2);
    // 8 pages * 2 deterministic candidates; model entry (formel, 1.1, p.1) shares an existing key.
    assert_eq!(ok.cache.formeln.len(), 16);
    assert_eq!(
        skript_cache::status(&v, "Optik/Skript.pdf").unwrap().status,
        CacheStatus::Aktuell
    );

    let fehl = skript_vorverarbeiten(
        &DirectAnbieter {
            eingabe: json!("kaputt"),
        },
        &v,
        &auftrag,
    )
    .await;
    // Direct invalid value fails cleanly with paid-call notice.
    let err = fehl.unwrap_err().to_string();
    assert!(err.contains('$'), "{err}");
}
