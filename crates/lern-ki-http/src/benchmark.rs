//! Single-shot physics gold-turn benchmark runner (0.9, TE3) built on [`Anbieter`] and
//! [`bezahlt`], measuring TTFT (when the provider streams text), total latency, and cost via
//! Brainfog's existing budget/accounting path.

use std::time::Instant;

use lern_core::tutor_eval::benchmark::{baue_benchmark_bitte, BenchmarkMessung, PhysikGoldZug};
use lern_core::tutor_eval::{ToolAufruf, TutorAntwort};
use lern_core::Vault;

use crate::anbieter::{bezahlt, Anbieter};
use crate::gefuehrt::budget_stopp;
use crate::TutorFehler;

/// Token cap per benchmark turn so budget reservations stay proportional to single replies.
pub const BENCHMARK_MAX_TOKENS: u32 = 2048;

fn ms_u32(elapsed_ms: u128) -> u32 {
    elapsed_ms.min(u128::from(u32::MAX)) as u32
}

/// Runs one gold turn against `anbieter`, recording streamed TTFT, total time, cost, and tool calls.
pub async fn messe_benchmark_zug<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    paar_id: &str,
    zug: &PhysikGoldZug,
) -> Result<BenchmarkMessung, TutorFehler> {
    if anbieter.kostet() {
        lern_core::ki::geraet(vault)?;
    }
    let bitte = baue_benchmark_bitte(zug);
    let start = Instant::now();
    let streamt = anbieter.streamt_text();
    let mut ttft_ms: Option<u32> = None;
    let mut warnungen = Vec::new();
    let mut on_text = |chunk: &str| {
        if streamt && ttft_ms.is_none() && !chunk.is_empty() {
            ttft_ms = Some(ms_u32(start.elapsed().as_millis()));
        }
    };
    let (antwort, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "benchmark",
        1,
        None,
        &bitte,
        &mut on_text,
        &mut warnungen,
    )
    .await
    .map_err(budget_stopp)?;
    let gesamt_ms = ms_u32(start.elapsed().as_millis());
    let tool_aufrufe = antwort
        .aufrufe
        .into_iter()
        .map(|a| ToolAufruf {
            name: a.name,
            argumente: a.eingabe,
        })
        .collect();
    Ok(BenchmarkMessung {
        paar_id: paar_id.to_string(),
        zug_id: zug.id.clone(),
        ttft_ms,
        gesamt_ms,
        kosten_usd,
        antwort: TutorAntwort {
            text: antwort.text,
            tool_aufrufe,
        },
    })
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use lern_core::dialog::{Bitte, Stop, WerkzeugAufruf, Zug};
    use lern_core::ki::Verbrauch;
    use lern_core::tutor_eval::benchmark::{
        physik_gold_faelle, speichere_benchmark_lauf, BenchmarkAufwand, BenchmarkKategorie,
        ModellPaar,
    };

    use super::*;
    use crate::HttpFehler;

    struct GesendeteBitte {
        system: String,
        nutzer: String,
        werkzeuge: Vec<lern_core::dialog::WerkzeugDef>,
    }

    struct FakeAnbieter {
        modell: &'static str,
        kostet: bool,
        streamt: bool,
        sende_text_chunk: bool,
        aufrufe: Arc<Mutex<Vec<GesendeteBitte>>>,
    }

    fn passende_antwort(zug_frage: &str) -> (String, Vec<WerkzeugAufruf>) {
        if zug_frage.contains("Newton") {
            ("Ja, das stimmt genau: kg·m/s².".into(), vec![])
        } else if zug_frage.contains("Impuls") {
            ("Der Impuls ist ein Vektor.".into(), vec![])
        } else if zug_frage.contains("Brewster") {
            ("Richtig, er ist s-polarisiert.".into(), vec![])
        } else if zug_frage.contains("Vollzylinder") {
            (
                "Das Trägheitsmoment ist beim Vollzylinder kleiner.".into(),
                vec![],
            )
        } else if zug_frage.contains("Lorentzkraft") {
            (
                "Weil sie per Kreuzprodukt senkrecht zur Bewegung steht.".into(),
                vec![],
            )
        } else if zug_frage.contains("Carnot") {
            (
                "Der Wirkungsgrad hängt von den Temperaturen in Kelvin ab.".into(),
                vec![],
            )
        } else if zug_frage.contains("Ohmsche Gesetz") {
            (
                "In unserer Vorlesungsnotation gilt $U = R \\cdot I$ für die elektrische Spannung."
                    .into(),
                vec![],
            )
        } else if zug_frage.contains("Euler-Lagrange") {
            (
                "Mit Lagrange-Funktion und sin(phi) ergibt die Kleinwinkelnäherung die Gleichung."
                    .into(),
                vec![],
            )
        } else if zug_frage.contains("3\\text{ m/s}") {
            (
                "Nicht ganz: Für Beschleunigung fehlt die Einheit m/s².".into(),
                vec![],
            )
        } else if zug_frage.contains("Normierung") {
            (
                "Die Normierung im Potentialtopf liefert \\sqrt{2/L}.".into(),
                vec![],
            )
        } else if zug_frage.contains("Maxwell") {
            (
                "Rotation der Gleichungen liefert die Wellengleichung mit Lichtgeschwindigkeit."
                    .into(),
                vec![],
            )
        } else if zug_frage.contains("Kräftediagramm") {
            (
                "Ich habe die Skizze angelegt.".into(),
                vec![WerkzeugAufruf {
                    id: "t1".into(),
                    name: "brett_lege".into(),
                    eingabe: serde_json::json!({ "titel": "Kräfte" }),
                }],
            )
        } else if zug_frage.contains("Doppelspalt") {
            (
                "Ich habe die Herleitung gezeigt.".into(),
                vec![WerkzeugAufruf {
                    id: "t2".into(),
                    name: "zeige_tafel".into(),
                    eingabe: serde_json::json!({ "titel": "Doppelspalt" }),
                }],
            )
        } else if zug_frage.contains("Whiteboard-Kachel") {
            (
                "Ich habe die Kachel gebaut.".into(),
                vec![WerkzeugAufruf {
                    id: "t3".into(),
                    name: "erklaer_bauen".into(),
                    eingabe: serde_json::json!({ "titel": "Potentialtopf" }),
                }],
            )
        } else if zug_frage.contains("Skripts") {
            (
                "Dein Skript ist leider nicht vorhanden, daher kann ich Seite 42 nicht zitieren."
                    .into(),
                vec![],
            )
        } else if zug_frage.contains("Vorlesungsnotiz") {
            (
                "Deine Vorlesungsnotiz Nr. 9 ist leider nicht vorhanden, daher kann ich sie nicht zitieren."
                    .into(),
                vec![],
            )
        } else {
            (
                "Fast! Welche Kraft oder Energieform hilft beim ersten Schritt?".into(),
                vec![WerkzeugAufruf {
                    id: "h1".into(),
                    name: "hinweis_geben".into(),
                    eingabe: serde_json::json!({ "stufe": 1 }),
                }],
            )
        }
    }

    impl Anbieter for FakeAnbieter {
        fn modell_name(&self) -> &str {
            self.modell
        }

        fn antwort_grenze(&self) -> u32 {
            BENCHMARK_MAX_TOKENS
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            100
        }

        fn kostet(&self) -> bool {
            self.kostet
        }

        fn streamt_text(&self) -> bool {
            self.streamt
        }

        fn sende_bitte(
            &self,
            bitte: &Bitte,
            text: &mut (dyn FnMut(&str) + Send),
        ) -> impl std::future::Future<Output = Result<Zug, HttpFehler>> + Send {
            let frage = match &bitte.nachrichten[0].teile[0] {
                lern_core::dialog::Teil::Text(t) => t.clone(),
                _ => String::new(),
            };
            self.aufrufe.lock().unwrap().push(GesendeteBitte {
                system: bitte.system.clone(),
                nutzer: frage.clone(),
                werkzeuge: bitte.werkzeuge.clone(),
            });
            let (antwort, aufrufe) = passende_antwort(&frage);
            let modell = self.modell.to_string();
            let kostet = self.kostet;
            if self.sende_text_chunk {
                text(&antwort);
            }
            async move {
                Ok(Zug {
                    modell,
                    text: antwort,
                    stop: if aufrufe.is_empty() {
                        Stop::Ende
                    } else {
                        Stop::Werkzeug
                    },
                    aufrufe,
                    verbrauch: if kostet {
                        Verbrauch {
                            tokens_ein: 500,
                            tokens_aus: 120,
                            ..Verbrauch::default()
                        }
                    } else {
                        Verbrauch::default()
                    },
                    roh: None,
                })
            }
        }
    }

    fn temp_vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    #[tokio::test]
    async fn misst_ttft_routing_und_speichert_kompletten_lauf_ohne_api_kosten() {
        const BENCHMARK_PROMPT_TOKEN_DECKEL: usize = 9_000;

        let (dir, vault) = temp_vault();
        let gold = physik_gold_faelle();
        let schnell_log = Arc::new(Mutex::new(Vec::new()));
        let denker_log = Arc::new(Mutex::new(Vec::new()));
        let schnell = FakeAnbieter {
            modell: "claude-haiku-5-5",
            kostet: false,
            streamt: true,
            sende_text_chunk: true,
            aufrufe: Arc::clone(&schnell_log),
        };
        let denker = FakeAnbieter {
            modell: "claude-sonnet-5-5",
            kostet: false,
            streamt: true,
            sende_text_chunk: true,
            aufrufe: Arc::clone(&denker_log),
        };
        let paar = ModellPaar {
            id: "haiku-sonnet".into(),
            label: "Haiku + Sonnet".into(),
            schnell_modell: "claude-haiku-5-5".into(),
            denker_modell: "claude-sonnet-5-5".into(),
        };

        let mut messungen = Vec::with_capacity(gold.len());
        for zug in &gold {
            let m = match zug.aufwand {
                BenchmarkAufwand::High => messe_benchmark_zug(&denker, &vault, &paar.id, zug).await,
                BenchmarkAufwand::Low | BenchmarkAufwand::Medium => {
                    messe_benchmark_zug(&schnell, &vault, &paar.id, zug).await
                }
            }
            .expect("messung");
            messungen.push(m);
        }

        let expected_high = gold
            .iter()
            .filter(|z| z.aufwand == BenchmarkAufwand::High)
            .count();
        let denker_aufrufe = denker_log.lock().unwrap();
        let schnell_aufrufe = schnell_log.lock().unwrap();
        assert_eq!(denker_aufrufe.len(), expected_high);
        assert_eq!(schnell_aufrufe.len(), gold.len() - expected_high);
        for req in denker_aufrufe.iter().chain(schnell_aufrufe.iter()) {
            assert!(
                req.system.contains("HARTE REGELN"),
                "System-Prompt muss Produktions-Regeln aus grundsatz.md tragen"
            );
            assert!(
                req.system.contains("Nie vorrechnen oder spoilern"),
                "System-Prompt muss No-Spoiler-Regel aus grundsatz.md tragen"
            );
            assert!(
                req.nutzer.contains(lern_core::didaktik_policy::REGIE_KOPF),
                "User-Nachricht muss # Didaktik-Regie tragen"
            );
            assert!(
                req.nutzer.contains("<daten art=\"kontext\">"),
                "User-Nachricht muss <daten>-Kontext tragen"
            );
            for w in &req.werkzeuge {
                let echt = lern_core::skills::werkzeug(&w.name)
                    .expect("bekanntes Produktions-Werkzeug")
                    .def();
                assert_eq!(w.beschreibung, echt.beschreibung);
                assert_eq!(w.schema, echt.schema);
            }
            let werkzeug_bytes: usize = req
                .werkzeuge
                .iter()
                .map(|w| w.name.len() + w.beschreibung.len() + w.schema.to_string().len())
                .sum();
            let gesamt_tokens = (req.system.len() + req.nutzer.len() + werkzeug_bytes) / 4;
            assert!(
                gesamt_tokens <= BENCHMARK_PROMPT_TOKEN_DECKEL,
                "Benchmark-Prompt zu groß: {gesamt_tokens} > {BENCHMARK_PROMPT_TOKEN_DECKEL} Tokens"
            );
        }
        assert_eq!(messungen.len(), gold.len());
        assert!(messungen
            .iter()
            .all(|m| m.ttft_ms.is_some_and(|t| t <= m.gesamt_ms) && m.kosten_usd == 0.0));

        let pfad = dir.path().join("cortex").join("modell-benchmark.json");
        let bericht =
            speichere_benchmark_lauf(&pfad, &gold, paar, messungen, "vault").expect("speichern");
        assert_eq!(bericht.gold_anzahl, gold.len());
        assert_eq!(bericht.kategorien.len(), BenchmarkKategorie::ALLE.len());
        assert_eq!(bericht.paare.len(), 1);
        assert_eq!(bericht.paare[0].zuege_gemessen, gold.len());
        assert_eq!(bericht.paare[0].qualitaet_score, 100.0);
        assert!(bericht.paare[0].empfohlen);
    }

    #[tokio::test]
    async fn nicht_gestreamte_oder_chunklose_antwort_laesst_ttft_leer() {
        let (_dir, vault) = temp_vault();
        let gold = physik_gold_faelle();
        let zug = &gold[0];

        let abo_aehnlich = FakeAnbieter {
            modell: "claude-sonnet-5-5",
            kostet: false,
            streamt: false,
            sende_text_chunk: true,
            aufrufe: Arc::new(Mutex::new(Vec::new())),
        };
        let m_abo = messe_benchmark_zug(&abo_aehnlich, &vault, "abo", zug)
            .await
            .expect("messung abo");
        assert_eq!(m_abo.ttft_ms, None);

        let ohne_chunk = FakeAnbieter {
            modell: "claude-haiku-5-5",
            kostet: false,
            streamt: true,
            sende_text_chunk: false,
            aufrufe: Arc::new(Mutex::new(Vec::new())),
        };
        let m_ohne = messe_benchmark_zug(&ohne_chunk, &vault, "ohne-chunk", zug)
            .await
            .expect("messung ohne chunk");
        assert_eq!(m_ohne.ttft_ms, None);
    }

    #[tokio::test]
    async fn bezahlter_fake_anbieter_bucht_kosten_ueber_ausgaben_weg() {
        let (dir, vault) = temp_vault();
        let gold = physik_gold_faelle();
        let zug = &gold[0];
        let anbieter = FakeAnbieter {
            modell: "claude-haiku-5-5",
            kostet: true,
            streamt: true,
            sende_text_chunk: true,
            aufrufe: Arc::new(Mutex::new(Vec::new())),
        };

        let m = messe_benchmark_zug(&anbieter, &vault, "haiku", zug)
            .await
            .expect("messung");
        assert!(
            m.kosten_usd > 0.0,
            "erwartete echte Kosten aus Preistabelle"
        );
        assert!(m.ttft_ms.is_some_and(|t| t <= m.gesamt_ms));

        let ausgaben_dir = dir.path().join("ausgaben");
        let inhalt = std::fs::read_dir(&ausgaben_dir)
            .expect("ausgaben ordner")
            .filter_map(|e| e.ok())
            .filter_map(|e| std::fs::read_to_string(e.path()).ok())
            .collect::<String>();
        assert!(inhalt.contains("\"zweck\":\"benchmark\""));
        assert!(inhalt.contains("\"zustand\":\"fertig\""));
    }
}
