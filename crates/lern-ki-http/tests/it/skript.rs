//! Script preprocessing through a scripted cheap model (PC1): no network, no key.

use std::future::Future;
use std::sync::Mutex;

use chrono::DateTime;
use lern_core::cortex::{self, Angaben};
use lern_core::dateien::{self, Schalter};
use lern_core::dialog::{Bitte, Stop, Teil, WerkzeugAufruf, Zug};
use lern_core::ki::Verbrauch;
use lern_core::objekte::{self, Typ};
use lern_core::pdf;
use lern_core::pdftext;
use lern_core::quelltext::SeitenText;
use lern_core::skills::{self, FREI};
use lern_core::skript_cache::{self, CacheStatus, WERKZEUG};
use lern_core::Vault;
use lern_core::{aufgaben_cache, kapitel_graph, sitzung_steckbrief};
use lern_ki_http::{
    aufgaben_vorverarbeiten, frei_zug_mit_optionen, kapitel_graph_verfeinern,
    sitzung_steckbrief_erstellen, skript_vorverarbeiten, Anbieter, FreiOptionen, HttpFehler,
    SKRIPT_VORVERARBEITUNG_MAX_TOKENS,
};
use lern_mcp::tutor::TutorKasten;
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

/// Scripted tutor model for Canary (b): parses page X from the TOC inside `bitte.system`, calls
/// `pdf_seiten(quelle, X, X)`, and verifies only page X came back.
struct TocPdfAnbieter {
    step: Mutex<usize>,
    geladene_seite: Mutex<Option<u32>>,
}

impl Anbieter for TocPdfAnbieter {
    fn modell_name(&self) -> &str {
        "gemini-helium"
    }

    fn antwort_grenze(&self) -> u32 {
        1024
    }

    fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
        100
    }

    fn sende_bitte(
        &self,
        bitte: &Bitte,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Zug, HttpFehler>> + Send {
        let mut step = self.step.lock().unwrap();
        let nr = *step;
        *step += 1;
        drop(step);

        let zug = if nr == 0 {
            assert!(bitte.werkzeuge.iter().any(|w| w.name == "pdf_seiten"));
            assert!(bitte.system.contains("U statt V"), "{}", bitte.system);
            assert!(
                !bitte.system.contains("FAKT_AUS_SEITE_4_FERMAT_42"),
                "{}",
                bitte.system
            );
            let zeile = bitte
                .system
                .lines()
                .find(|l| l.contains("2 Fermat-Prinzip"))
                .expect("TOC entry missing from tutor system prompt");
            let seite: u32 = zeile
                .split("(S. ")
                .nth(1)
                .and_then(|rest| rest.split(['-', ')']).next())
                .and_then(|s| s.parse().ok())
                .expect("page number missing from TOC line");
            *self.geladene_seite.lock().unwrap() = Some(seite);
            Zug {
                modell: "gemini-helium".into(),
                text: String::new(),
                aufrufe: vec![WerkzeugAufruf {
                    id: "p1".into(),
                    name: "pdf_seiten".into(),
                    eingabe: json!({"quelle": "T3/Skript.pdf", "von": seite, "bis": seite}),
                }],
                stop: Stop::Werkzeug,
                verbrauch: Verbrauch {
                    tokens_ein: 200,
                    tokens_aus: 40,
                    ..Verbrauch::default()
                },
                roh: None,
            }
        } else {
            let ergebnis = bitte
                .nachrichten
                .last()
                .and_then(|n| {
                    n.teile.iter().find_map(|t| match t {
                        Teil::Ergebnis {
                            id,
                            text,
                            fehler: false,
                        } if id == "p1" => Some(text.as_str()),
                        _ => None,
                    })
                })
                .expect("pdf_seiten tool result missing");
            assert!(
                ergebnis.contains("FAKT_AUS_SEITE_4_FERMAT_42"),
                "{ergebnis}"
            );
            assert!(!ergebnis.contains("TEXT_SEITE_1"), "{ergebnis}");
            assert!(!ergebnis.contains("TEXT_SEITE_5"), "{ergebnis}");
            let out = "Fakt auf Seite 4 gefunden.".to_string();
            text(&out);
            Zug {
                modell: "gemini-helium".into(),
                text: out,
                aufrufe: Vec::new(),
                stop: Stop::Ende,
                verbrauch: Verbrauch {
                    tokens_ein: 250,
                    tokens_aus: 20,
                    ..Verbrauch::default()
                },
                roh: None,
            }
        };
        async move { Ok(zug) }
    }
}

/// Canary (b) for PC1: scripted model receives the compact TOC (from `fach.md`'s Prio-1 script),
/// reads page X from that TOC, invokes `pdf_seiten(X, X)`, and receives only page X.
#[tokio::test]
async fn canary_b_scripted_model_reads_toc_and_loads_exact_page_via_pdf_seiten() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("T3")).unwrap();
    std::fs::write(
        uni.join("T3/Skript.pdf"),
        lern_core::testvault::pdf("Skript", 6),
    )
    .unwrap();
    let vid = dateien::einrichten(&v, &uni).unwrap().id;
    dateien::schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
    dateien::einlesen(&v, vid).unwrap();
    cortex::einrichten(&v, vid, "T3", Angaben::default()).unwrap();

    let fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap();
    let fach_text = std::fs::read_to_string(&fach.path).unwrap();
    std::fs::write(
        &fach.path,
        fach_text.replacen("\n---\n", "\nhauptskriptum: T3/Skript.pdf\n---\n", 1),
    )
    .unwrap();

    let seiten: Vec<SeitenText> = (1..=6)
        .map(|p| SeitenText {
            seite: p,
            text: if p == 4 {
                "FAKT_AUS_SEITE_4_FERMAT_42".into()
            } else {
                format!("TEXT_SEITE_{p}")
            },
        })
        .collect();
    pdftext::ablegen(&v, "T3/Skript.pdf", &seiten).unwrap();

    let auftrag = skript_cache::auftrag(&v, "T3/Skript.pdf").unwrap();
    skript_vorverarbeiten(
        &DirectAnbieter {
            eingabe: json!({
                "notations_delta": ["U statt V"],
                "toc": [
                    {"titel": "1 Grundlagen", "ebene": 1, "seite": 1},
                    {"titel": "2 Fermat-Prinzip", "ebene": 1, "seite": 4},
                ],
            }),
        },
        &v,
        &auftrag,
    )
    .await
    .unwrap();

    let cortex_text = cortex::fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    let system_zusatz = format!("\n\n{cortex_text}");
    let wahl = skills::waehle(FREI);
    let jetzt = DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap();
    let mut k = TutorKasten::neu(v.clone(), &wahl, jetzt).unwrap();
    let modell = TocPdfAnbieter {
        step: Mutex::new(0),
        geladene_seite: Mutex::new(None),
    };

    let r = frei_zug_mit_optionen(
        &modell,
        &v,
        &mut k,
        &wahl,
        "",
        &[],
        "Was sagt das Fermat-Prinzip im Skript?",
        &[],
        FreiOptionen {
            aufwand: None,
            system_zusatz: &system_zusatz,
            zusatz_werkzeug: None,
            didaktik: None,
            ..FreiOptionen::default()
        },
        &mut |_| {},
    )
    .await
    .unwrap();

    assert_eq!(*modell.geladene_seite.lock().unwrap(), Some(4));
    assert_eq!(r.runden.len(), 2);
    assert_eq!(r.runden[0].werkzeuge[0].werkzeug, "pdf_seiten");
    assert!(!r.runden[0].werkzeuge[0].abgelehnt);
    assert_eq!(r.text, "Fakt auf Seite 4 gefunden.");
}

struct ToolAnbieter {
    name: &'static str,
    eingabe: Value,
}

impl Anbieter for ToolAnbieter {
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
        assert_eq!(bitte.werkzeuge[0].name, self.name);
        let name = self.name;
        let eingabe = self.eingabe.clone();
        async move {
            Ok(Zug {
                modell: "gpt-6-luna".into(),
                text: String::new(),
                aufrufe: vec![WerkzeugAufruf {
                    id: "call-1".into(),
                    name: name.into(),
                    eingabe,
                }],
                stop: Stop::Werkzeug,
                verbrauch: Verbrauch {
                    tokens_ein: 50,
                    tokens_aus: 40,
                    ..Verbrauch::default()
                },
                roh: None,
            })
        }
    }
}

#[tokio::test]
async fn pc2_cheap_calls_populate_all_three_caches() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    std::fs::write(
        uni.join("Optik/Blatt1.pdf"),
        lern_core::testvault::pdf("Blatt 1", 4),
    )
    .unwrap();
    std::fs::write(
        uni.join("Optik/Skript.pdf"),
        lern_core::testvault::pdf("Skript", 6),
    )
    .unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();

    pdftext::ablegen(
        &v,
        "Optik/Blatt1.pdf",
        &[SeitenText {
            seite: 1,
            text: "Aufgabe 1: Brechung (8 P.)\nNutzen Sie Snellius.".into(),
        }],
    )
    .unwrap();
    let a_auf = aufgaben_cache::auftrag(
        &v,
        "Optik/Blatt1.pdf",
        aufgaben_cache::QuellenArt::Uebungsblatt,
        &["Brechung".into()],
    )
    .unwrap();
    let a_res = aufgaben_vorverarbeiten(
        &ToolAnbieter {
            name: aufgaben_cache::WERKZEUG,
            eingabe: json!({
                "aufgaben": [{
                    "nr": "1",
                    "seite": 1,
                    "themen": ["Brechung"],
                    "mentale_modelle": ["Fermat-Prinzip"],
                    "mathe_werkzeuge": ["Trigonometrie"],
                }]
            }),
        },
        &v,
        &a_auf,
    )
    .await
    .unwrap();
    assert_eq!(
        a_res.cache.aufgaben[0].mentale_modelle,
        vec!["Fermat-Prinzip"]
    );

    pdftext::ablegen(
        &v,
        "Optik/Skript.pdf",
        &[SeitenText {
            seite: 1,
            text: "Optik Skript".into(),
        }],
    )
    .unwrap();
    let s_auf = skript_cache::auftrag(&v, "Optik/Skript.pdf").unwrap();
    skript_vorverarbeiten(
        &DirectAnbieter {
            eingabe: json!({
                "notations_delta": [],
                "toc": [
                    {"titel": "1 Strahlenoptik", "ebene": 1, "seite": 1},
                    {"titel": "2 Wellenoptik", "ebene": 1, "seite": 4},
                ],
            }),
        },
        &v,
        &s_auf,
    )
    .await
    .unwrap();
    let g_auf = kapitel_graph::auftrag(&v, "Optik/Skript.pdf").unwrap();
    let g_res = kapitel_graph_verfeinern(
        &ToolAnbieter {
            name: kapitel_graph::WERKZEUG,
            eingabe: json!({
                "kanten": [{"von": "k1", "nach": "k2", "grund": "Basis fuer Interferenz"}]
            }),
        },
        &v,
        &g_auf,
    )
    .await
    .unwrap();
    assert_eq!(g_res.graph.herkunft, kapitel_graph::GraphHerkunft::Modell);
    assert_eq!(g_res.graph.kanten.len(), 1);

    let jetzt = DateTime::parse_from_rfc3339("2026-12-21T10:00:00+01:00").unwrap();
    let b_auf = sitzung_steckbrief::auftrag(&v, Some("Optik"), "b1", jetzt).unwrap();
    let b_res = sitzung_steckbrief_erstellen(
        &ToolAnbieter {
            name: sitzung_steckbrief::WERKZEUG,
            eingabe: json!({
                "staerken": ["Snellius sicher"],
                "luecken": ["Interferenzbedingungen"],
                "fehler": ["Grenzfall vergessen"],
            }),
        },
        &v,
        &b_auf,
    )
    .await
    .unwrap();
    assert!(b_res.steckbrief.klartext.contains("Snellius sicher"));
    assert!(b_res.steckbrief.klartext.contains("Grenzfall vergessen"));
}
