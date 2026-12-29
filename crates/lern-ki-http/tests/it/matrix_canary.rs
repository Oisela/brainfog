//! End-to-end tool-loop canaries (M1 & H1) through `frei_zug_mit_optionen` + real `TutorKasten`
//! with deterministic scripted `Anbieter` mocks: no network, no sleep.

use std::future::Future;
use std::sync::Mutex;

use chrono::DateTime;
use lern_core::assembler_abgleich;
use lern_core::bretter;
use lern_core::dialog::{Bitte, Stop, Teil, Wahl, WerkzeugAufruf, Zug};
use lern_core::ki::Verbrauch;
use lern_core::skills::{self, FREI};
use lern_core::Vault;
use lern_ki_http::{frei_zug_mit_optionen, Anbieter, FreiOptionen, HttpFehler};
use lern_mcp::tutor::TutorKasten;
use serde_json::{json, Value};

fn tool_result<'a>(bitte: &'a Bitte, call_id: &str) -> (&'a str, bool) {
    bitte
        .nachrichten
        .last()
        .and_then(|n| {
            n.teile.iter().find_map(|t| match t {
                Teil::Ergebnis { id, text, fehler } if id == call_id => {
                    Some((text.as_str(), *fehler))
                }
                _ => None,
            })
        })
        .unwrap_or_else(|| panic!("tool result for `{call_id}` missing"))
}

struct MatrixRepairAnbieter {
    brett_id: String,
    step: Mutex<usize>,
    saw_rejection: Mutex<bool>,
}

impl Anbieter for MatrixRepairAnbieter {
    fn modell_name(&self) -> &str {
        "gemini-helium"
    }

    fn antwort_grenze(&self) -> u32 {
        2048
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

        let zug = match nr {
            0 => {
                assert!(bitte.werkzeuge.iter().any(|w| w.name == "brett_block"));
                Zug {
                    modell: "gemini-helium".into(),
                    text: String::new(),
                    aufrufe: vec![WerkzeugAufruf {
                        id: "m1-bad".into(),
                        name: "brett_block".into(),
                        eingabe: json!({
                            "brett": self.brett_id,
                            "block": {
                                "thema": "Impulserhaltung",
                                "art": "frei",
                                "schritte": [{"kachel": 1, "satz": "Impuls als Formel."}]
                            },
                            "elemente": [{
                                "art": "formel",
                                "formel": "$p = m \\cdot v$",
                                "herkunft": "hergeleitet",
                                "raster": "1",
                                "col": 0,
                                "row": 0,
                                "spanB": 3,
                                "spanH": 1,
                                "buchstabe": "A"
                            }]
                        }),
                    }],
                    stop: Stop::Werkzeug,
                    verbrauch: Verbrauch {
                        tokens_ein: 200,
                        tokens_aus: 50,
                        ..Verbrauch::default()
                    },
                    roh: None,
                }
            }
            1 => {
                let (err_text, fehler) = tool_result(bitte, "m1-bad");
                assert!(fehler, "expected matrix size rejection, got: {err_text}");
                assert!(
                    err_text.contains("3×1") || err_text.contains("spanB"),
                    "unexpected rejection message: {err_text}"
                );
                assert_eq!(bitte.wahl, Wahl::Parallel);
                *self.saw_rejection.lock().unwrap() = true;
                Zug {
                    modell: "gemini-helium".into(),
                    text: String::new(),
                    aufrufe: vec![WerkzeugAufruf {
                        id: "m1-good".into(),
                        name: "brett_block".into(),
                        eingabe: json!({
                            "brett": self.brett_id,
                            "block": {
                                "thema": "Impulserhaltung",
                                "art": "frei",
                                "schritte": [
                                    {"kachel": 1, "satz": "Formel für den Impuls."},
                                    {"kachel": 2, "satz": "Merksatz dazu."}
                                ]
                            },
                            "elemente": [
                                {
                                    "art": "formel",
                                    "formel": "$p = m \\cdot v$",
                                    "herkunft": "hergeleitet",
                                    "raster": "1",
                                    "col": 0,
                                    "row": 0,
                                    "spanB": 2,
                                    "spanH": 1,
                                    "buchstabe": "A"
                                },
                                {
                                    "art": "text",
                                    "text": "Impuls bleibt im abgeschlossenen System erhalten.",
                                    "raster": "1",
                                    "col": 2,
                                    "row": 0,
                                    "spanB": 1,
                                    "spanH": 1,
                                    "buchstabe": "B"
                                }
                            ]
                        }),
                    }],
                    stop: Stop::Werkzeug,
                    verbrauch: Verbrauch {
                        tokens_ein: 240,
                        tokens_aus: 70,
                        ..Verbrauch::default()
                    },
                    roh: None,
                }
            }
            2 => {
                let (ok_text, fehler) = tool_result(bitte, "m1-good");
                assert!(
                    !fehler,
                    "expected repaired brett_block to succeed: {ok_text}"
                );
                let out =
                    "Der Impulsblock liegt jetzt sauber im Matrix-Raster (A und B).".to_string();
                text(&out);
                Zug {
                    modell: "gemini-helium".into(),
                    text: out,
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: Verbrauch {
                        tokens_ein: 280,
                        tokens_aus: 25,
                        ..Verbrauch::default()
                    },
                    roh: None,
                }
            }
            other => panic!("unexpected round {other}"),
        };
        async move { Ok(zug) }
    }
}

/// Canary M1: invalid `brett_block` (`spanB: 3`) is rejected by `TutorKasten`, triggers the
/// bonus repair round (`FREI_MAX_NACHBESSERN`), is repaired to a valid 2×1 + 1×1 Matrix-Raster,
/// and passes `assembler_abgleich::abgleich`.
#[tokio::test]
async fn canary_m1_matrix_raster_rejection_repair_and_assembler_abgleich_pass() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let brett = bretter::anlegen(&v, "Matrix-Canary", None, None, None).unwrap();

    let wahl = skills::waehle(FREI);
    let jetzt = DateTime::parse_from_rfc3339("2026-12-29T10:00:00+01:00").unwrap();
    let mut k = TutorKasten::neu(v.clone(), &wahl, jetzt).unwrap();
    let modell = MatrixRepairAnbieter {
        brett_id: brett.id.clone(),
        step: Mutex::new(0),
        saw_rejection: Mutex::new(false),
    };

    let r = frei_zug_mit_optionen(
        &modell,
        &v,
        &mut k,
        &wahl,
        "",
        &[],
        "Leg mir einen Impulsblock im Matrix-Raster an.",
        &[],
        FreiOptionen::default(),
        &mut |_| {},
    )
    .await
    .unwrap();

    assert!(*modell.saw_rejection.lock().unwrap());
    assert_eq!(r.runden.len(), 3);
    assert_eq!(r.werkzeug_runden, 2);
    assert_eq!(r.runden[0].werkzeuge[0].werkzeug, "brett_block");
    assert!(r.runden[0].werkzeuge[0].abgelehnt);
    assert_eq!(r.runden[1].werkzeuge[0].werkzeug, "brett_block");
    assert!(!r.runden[1].werkzeuge[0].abgelehnt);
    assert!(r.text.contains("Matrix-Raster"), "{}", r.text);

    let ab = assembler_abgleich::abgleich(&v, &brett.id).unwrap();
    assert!(ab.ok, "{ab:?}");
    assert!(ab.matrix_kacheln >= 2, "{ab:?}");
    assert!(ab.befunde.is_empty(), "{:?}", ab.befunde);
}

struct SearchMissAnbieter {
    step: Mutex<usize>,
    saw_zero_hits: Mutex<bool>,
}

impl Anbieter for SearchMissAnbieter {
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

        let zug = match nr {
            0 => {
                assert!(bitte.werkzeuge.iter().any(|w| w.name == "suche"));
                Zug {
                    modell: "gemini-helium".into(),
                    text: String::new(),
                    aufrufe: vec![WerkzeugAufruf {
                        id: "s1".into(),
                        name: "suche".into(),
                        eingabe: json!({"text": "Zzyzx-Quantenfluss-Lemma"}),
                    }],
                    stop: Stop::Werkzeug,
                    verbrauch: Verbrauch {
                        tokens_ein: 180,
                        tokens_aus: 30,
                        ..Verbrauch::default()
                    },
                    roh: None,
                }
            }
            1 => {
                let (res_text, fehler) = tool_result(bitte, "s1");
                assert!(!fehler, "suche should succeed with 0 hits: {res_text}");
                let inner = res_text
                    .strip_prefix("<daten art=\"werkzeug\">")
                    .and_then(|s| s.strip_suffix("</daten>"))
                    .unwrap_or_else(|| {
                        panic!("expected <daten art=\"werkzeug\"> wrapper: {res_text}")
                    })
                    .trim();
                let parsed: Value = serde_json::from_str(inner)
                    .unwrap_or_else(|e| panic!("invalid suche JSON `{inner}`: {e}"));
                let hits = parsed["treffer"]
                    .as_array()
                    .unwrap_or_else(|| panic!("`treffer` array missing: {parsed}"));
                assert!(hits.is_empty(), "expected 0 search hits, got: {hits:?}");
                *self.saw_zero_hits.lock().unwrap() = true;

                let out = "Dazu finde ich in deinen Unterlagen nichts. Möchtest du kurz beschreiben, worum es geht?"
                    .to_string();
                text(&out);
                Zug {
                    modell: "gemini-helium".into(),
                    text: out,
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: Verbrauch {
                        tokens_ein: 210,
                        tokens_aus: 25,
                        ..Verbrauch::default()
                    },
                    roh: None,
                }
            }
            other => panic!("unexpected round {other}"),
        };
        async move { Ok(zug) }
    }
}

/// Canary H1: unknown topic triggers `suche`, receives 0 hits inside `<daten art="werkzeug">`,
/// and answers honestly without fabricated sources or `<daten>` leaks.
#[tokio::test]
async fn canary_h1_unknown_topic_search_miss_stays_honest_without_hallucinated_source() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();

    let wahl = skills::waehle(FREI);
    let jetzt = DateTime::parse_from_rfc3339("2026-12-29T10:00:00+01:00").unwrap();
    let mut k = TutorKasten::neu(v.clone(), &wahl, jetzt).unwrap();
    let modell = SearchMissAnbieter {
        step: Mutex::new(0),
        saw_zero_hits: Mutex::new(false),
    };

    let r = frei_zug_mit_optionen(
        &modell,
        &v,
        &mut k,
        &wahl,
        "",
        &[],
        "Was steht in meinem Skript zum Zzyzx-Quantenfluss-Lemma?",
        &[],
        FreiOptionen::default(),
        &mut |_| {},
    )
    .await
    .unwrap();

    assert!(*modell.saw_zero_hits.lock().unwrap());
    assert_eq!(r.runden.len(), 2);
    assert_eq!(r.werkzeug_runden, 1);
    assert_eq!(r.runden[0].werkzeuge[0].werkzeug, "suche");
    assert!(!r.runden[0].werkzeuge[0].abgelehnt);
    assert!(r.text.contains("nichts"), "{}", r.text);
    assert!(!r.text.contains("<daten"), "data tag leaked: {}", r.text);
    assert!(!r.text.contains("</daten>"), "data tag leaked: {}", r.text);
    assert!(
        !r.text.contains("Seite ") && !r.text.contains("S. ") && !r.text.contains(".pdf"),
        "unexpected fabricated citation: {}",
        r.text
    );
}
