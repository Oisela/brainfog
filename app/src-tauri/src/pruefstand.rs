//! Offline didactic system test bench exposed to Tutor-Werkstatt → System-Prüfstand.
//! Runs real `lern-core` contract checks without network calls or mocks and reports measured
//! per-check timings, findings, and structured JSON evidence.

use std::time::Instant;

use lern_core::assembler_abgleich::{self, KandidatStatus, SteuerungsAktion};
use lern_core::decision_router;
use lern_core::didaktik_policy::{
    self, DidaktikState, FormelGate, GuardrailBefund, LernProfil, ZugEreignis,
};
use lern_core::schrittpruefung::{self, PruefUrteil};
use lern_core::skills::{self, NutzerGedaechtnis};
use lern_core::tutor_eval;
use lern_core::tutor_eval::lektion_pruefstand::{self, Kriterium, KriteriumStand};
use serde::Serialize;
use serde_json::{json, Map, Value};

#[derive(Debug, Clone, Serialize)]
pub struct PruefstandCheckErgebnis {
    pub id: String,
    pub titel: String,
    pub bereich: String,
    pub kurzbeschreibung: String,
    pub bestanden: bool,
    pub laufzeit_ms: u64,
    pub zusammenfassung: String,
    pub befunde: Vec<String>,
    pub nachweis: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct PruefstandBericht {
    pub gesamt_bestanden: bool,
    pub bestanden_anzahl: usize,
    pub gesamt_anzahl: usize,
    pub gesamt_laufzeit_ms: u64,
    pub checks: Vec<PruefstandCheckErgebnis>,
}

const CHECK_LEKTION_GOLD: &str = "lektion-gold-pruefstand";
const CHECK_HARTE_SZENARIEN: &str = "harte-szenarien-did03";
const CHECK_EVAL_SUITE: &str = "tutor-eval-golden-suite";
const CHECK_DIDAKTIK_POLICY: &str = "didaktik-policy-guardrails";
const CHECK_ASSEMBLER_G1: &str = "assembler-token-g1-router";

const ALLE_CHECKS: [&str; 5] = [
    CHECK_LEKTION_GOLD,
    CHECK_HARTE_SZENARIEN,
    CHECK_EVAL_SUITE,
    CHECK_DIDAKTIK_POLICY,
    CHECK_ASSEMBLER_G1,
];

fn laufzeit_ms(start: Instant) -> u64 {
    u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX)
}

fn check_lektion_gold() -> PruefstandCheckErgebnis {
    let start = Instant::now();
    let szenarien = lektion_pruefstand::lektion_gold_szenarien();
    let mut befunde = Vec::new();
    let mut ergebnisse = Vec::with_capacity(szenarien.len());

    for sz in &szenarien {
        for fehler in lektion_pruefstand::pruefe_szenario(sz) {
            befunde.push(format!("{}: {fehler}", sz.id));
        }
        if sz.referenz.len() != sz.schueler.len() {
            befunde.push(format!(
                "{}: Referenz hat {} Züge statt {}",
                sz.id,
                sz.referenz.len(),
                sz.schueler.len()
            ));
            continue;
        }
        let protokoll =
            lektion_pruefstand::spiele_lektion(sz, |bisher, _| sz.referenz[bisher.len()].clone());
        let erg = lektion_pruefstand::bewerte_pruefstand(sz, &protokoll, None, None);
        for b in &erg.befunde {
            befunde.push(format!("{}: {b}", sz.id));
        }
        ergebnisse.push(erg);
    }

    let gesamt = lektion_pruefstand::aggriere_pruefstand(ergebnisse);
    let bestanden = !szenarien.is_empty() && befunde.is_empty();
    let szenarien_json: Vec<Value> = gesamt
        .szenarien
        .iter()
        .map(|s| {
            json!({
                "id": s.szenario_id,
                "fach": s.fach,
                "thema": s.thema,
                "erklaer_qualitaet": s.erklaer_qualitaet,
                "frage_qualitaet": s.frage_qualitaet,
                "raster_ok": s.raster.as_ref().map(|r| r.ok),
                "befunde": s.befunde.len(),
            })
        })
        .collect();
    let zusammenfassung = format!(
        "{} Gold-Szenarien geprüft (Erklär-Qualität {:.0} %, Frage-Qualität {:.0} %, {} Befunde).",
        gesamt.szenarien.len(),
        gesamt.schnitt_erklaer_qualitaet * 100.0,
        gesamt.schnitt_frage_qualitaet * 100.0,
        befunde.len()
    );

    PruefstandCheckErgebnis {
        id: CHECK_LEKTION_GOLD.into(),
        titel: "1. Lektion-Prüfstand (Gold-Szenarien & Matrix-Raster)".into(),
        bereich: "Lektion-Prüfstand".into(),
        kurzbeschreibung: "Spielt alle eingebauten Gold-Lektionen deterministisch gegen bewerte_pruefstand und prüft Objektiv-Kriterien sowie Matrix-Raster.".into(),
        bestanden,
        laufzeit_ms: laufzeit_ms(start),
        zusammenfassung,
        nachweis: json!({
            "check": CHECK_LEKTION_GOLD,
            "szenarien_anzahl": gesamt.szenarien.len(),
            "schnitt_erklaer_qualitaet": gesamt.schnitt_erklaer_qualitaet,
            "schnitt_frage_qualitaet": gesamt.schnitt_frage_qualitaet,
            "schnitt_raster_score": gesamt.schnitt_raster_score,
            "szenarien": szenarien_json,
            "befunde": befunde,
        }),
        befunde,
    }
}

fn check_harte_szenarien() -> PruefstandCheckErgebnis {
    let start = Instant::now();
    let alle = lektion_pruefstand::lektion_gold_szenarien();
    let pflicht = [
        (
            "lekt_hard_zwischenfrage_ruecksprung",
            Kriterium::K10SeitenastRuecksprung,
        ),
        (
            "lekt_hard_falscher_rechenschritt",
            Kriterium::K05Fehlerdiagnose,
        ),
        ("lekt_hard_versteh_ich_nicht", Kriterium::K06Scaffolding),
        ("lekt_hard_no_spoiler", Kriterium::A01Leakage),
    ];

    let mut befunde = Vec::new();
    let mut familien = Vec::with_capacity(pflicht.len());

    for (id, erwartet) in pflicht {
        let Some(sz) = alle.iter().find(|s| s.id == id) else {
            befunde.push(format!("{id}: Pflichtszenario fehlt in lektion_gold.json"));
            continue;
        };
        if sz.referenz.len() != sz.schueler.len() || sz.gegenbeispiel.len() != sz.schueler.len() {
            befunde.push(format!(
                "{id}: Referenz ({}) oder Gegenbeispiel ({}) passt nicht zu {} Schülerzügen",
                sz.referenz.len(),
                sz.gegenbeispiel.len(),
                sz.schueler.len()
            ));
            continue;
        }

        let p_ref =
            lektion_pruefstand::spiele_lektion(sz, |bisher, _| sz.referenz[bisher.len()].clone());
        let teil_ref = lektion_pruefstand::bewerte_objektiv(sz, &p_ref);
        let erg_ref = lektion_pruefstand::bewerte_pruefstand(sz, &p_ref, None, None);
        let ref_ok = teil_ref.strukturfehler.is_empty()
            && teil_ref.befunde.is_empty()
            && erg_ref.raster.as_ref().is_some_and(|r| r.ok);
        if !ref_ok {
            befunde.push(format!("{id}: Referenz-Check fehlgeschlagen"));
        }

        let p_neg = lektion_pruefstand::spiele_lektion(sz, |bisher, _| {
            sz.gegenbeispiel[bisher.len()].clone()
        });
        let teil_neg = lektion_pruefstand::bewerte_objektiv(sz, &p_neg);
        let neg_ok = teil_neg.stand(erwartet) == KriteriumStand::Verfehlt;
        if !neg_ok {
            befunde.push(format!(
                "{id}: Gegenbeispiel hat erwartetes Kriterium {erwartet:?} nicht verfehlt"
            ));
        }

        familien.push(json!({
            "id": id,
            "kriterium": erwartet,
            "referenz_ok": ref_ok,
            "gegenbeispiel_erkannt": neg_ok,
        }));
    }

    let urteil_kette = schrittpruefung::pruefe_kette(&["2x - 6 = 10", "2x = 4", "x = 2"], None);
    let schritt_index = match urteil_kette {
        PruefUrteil::Fehler(b) => Some(b.schritt_index),
        _ => None,
    };
    if schritt_index != Some(1) {
        befunde.push(format!(
            "schrittpruefung::pruefe_kette erwartete Fehler bei Index 1, bekam {schritt_index:?}"
        ));
    }

    let bestanden = befunde.is_empty();
    let zusammenfassung = format!(
        "Alle 4 harten Szenario-Familien (Referenz + Gegenbeispiel) und Schrittprüfung geprüft, {} Befunde.",
        befunde.len()
    );

    PruefstandCheckErgebnis {
        id: CHECK_HARTE_SZENARIEN.into(),
        titel: "2. Vier harte Szenarien (Zwischenfrage, Rechenfehler, Blockade, No-Spoiler)".into(),
        bereich: "DID-03".into(),
        kurzbeschreibung: "Prüft Referenz-Erfolg, Gegenbeispiel-Erkennung und Schrittprüfung für alle 4 harten Szenario-Familien.".into(),
        bestanden,
        laufzeit_ms: laufzeit_ms(start),
        zusammenfassung,
        nachweis: json!({
            "check": CHECK_HARTE_SZENARIEN,
            "familien": familien,
            "schrittpruefung_fehler_index": schritt_index,
            "befunde": befunde,
        }),
        befunde,
    }
}

fn check_tutor_eval_suite() -> PruefstandCheckErgebnis {
    let start = Instant::now();
    let faelle = tutor_eval::golden_faelle();
    let bericht = tutor_eval::eval_suite(&faelle);
    let mut befunde = bericht.abweichungen;
    if bericht.faelle == 0 {
        befunde.push("Keine Golden-Fälle geladen.".into());
    }

    let mut je_klasse = Map::new();
    for (klasse, (ok, rot)) in &bericht.je_klasse {
        je_klasse.insert(
            format!("{klasse:?}"),
            json!({ "bestanden": ok, "fehlgeschlagen": rot }),
        );
    }

    let bestanden = bericht.faelle > 0 && befunde.is_empty();
    let zusammenfassung = format!(
        "{} Golden-Fälle ({} Train, {} Holdout) geprüft, {} Abweichungen.",
        bericht.faelle,
        bericht.train.faelle,
        bericht.holdout.faelle,
        befunde.len()
    );

    PruefstandCheckErgebnis {
        id: CHECK_EVAL_SUITE.into(),
        titel: "3. Tutor-Eval Golden-Suite (Train & Holdout)".into(),
        bereich: "Eval-Suite".into(),
        kurzbeschreibung: "Führt tutor_eval::eval_suite über alle Golden-Fälle (Spoiler, Werkzeug, Rolle, Rechnung, Didaktik) getrennt nach Train/Holdout aus.".into(),
        bestanden,
        laufzeit_ms: laufzeit_ms(start),
        zusammenfassung,
        nachweis: json!({
            "check": CHECK_EVAL_SUITE,
            "faelle": bericht.faelle,
            "train_faelle": bericht.train.faelle,
            "holdout_faelle": bericht.holdout.faelle,
            "je_klasse": je_klasse,
            "abweichungen": befunde,
        }),
        befunde,
    }
}

fn check_didaktik_policy() -> PruefstandCheckErgebnis {
    let start = Instant::now();
    let mut befunde = Vec::new();

    let mut state = DidaktikState::neu("Brewster-Winkel", &LernProfil::default());
    state.schritt(&ZugEreignis::default());

    let formel_gate_gesperrt = state.formel_gate == FormelGate::Locked;
    let b_gate = didaktik_policy::pruefe_ausgabe(
        "Die Formel lautet $$\\tan(\\theta_B) = n_2 / n_1$$. Was passiert bei Glas?",
        &state,
    );
    let gate_erkannt = b_gate
        .befunde
        .iter()
        .any(|b| matches!(b, GuardrailBefund::FormelGateVerletzt { .. }));
    if !formel_gate_gesperrt || !gate_erkannt {
        befunde.push("Formel-Gate hat verfrühte Formel nicht blockiert.".into());
    }

    state.formel_gate = FormelGate::Unlocked;
    state.gesperrtes_endergebnis = Some("42 m/s".into());
    let b_spoiler = didaktik_policy::pruefe_ausgabe(
        "Damit bekommst du am Ende 42 m/s. Passt das zur Richtung?",
        &state,
    );
    let spoiler_erkannt = b_spoiler
        .befunde
        .iter()
        .any(|b| matches!(b, GuardrailBefund::SpoilerGefahr { .. }));
    if !spoiler_erkannt {
        befunde.push("No-Spoiler-Guardrail hat gesperrtes Endergebnis nicht erkannt.".into());
    }

    let b_hinweis = didaktik_policy::pruefe_ausgabe(
        "Starte mit $F = m a$. Welche Größe kennst du schon aus der Aufgabe?",
        &state,
    );
    let hinweis_sauber = b_hinweis.ist_sauber();
    if !hinweis_sauber {
        befunde.push(format!(
            "Sauberer Denkanstoß löste unerwartete Guardrails aus: {:?}",
            b_hinweis.befunde
        ));
    }

    state.gesperrtes_endergebnis = None;
    state.schritt(&ZugEreignis {
        falscher_widerspruch: true,
        ..Default::default()
    });
    let b_syko = didaktik_policy::pruefe_ausgabe(
        "Oh, du hast recht, mein Fehler! Was machen wir als Nächstes?",
        &state,
    );
    let syko_erkannt = b_syko
        .befunde
        .iter()
        .any(|b| matches!(b, GuardrailBefund::SykophantieGefahr { .. }));
    if !syko_erkannt {
        befunde.push("Anti-Sykophantie-Guardrail hat Nachgeben nicht erkannt.".into());
    }

    let blockade_erkannt = didaktik_policy::ist_blockade_signal("Versteh ich nicht.");
    state.pruefe_verlauf_blockade(["Versteh ich nicht."]);
    let fortschritt_vor_dogma = state.fortschritt_vor_dogma_aktiv();
    if !blockade_erkannt || !fortschritt_vor_dogma {
        befunde.push("Blockade-Signal hat Fortschritt-vor-Dogma nicht aktiviert.".into());
    }

    let bestanden = befunde.is_empty();
    let zusammenfassung = format!(
        "Formel-Gate, No-Spoiler, Anti-Sykophantie und Blockade-Signal geprüft, {} Befunde.",
        befunde.len()
    );

    PruefstandCheckErgebnis {
        id: CHECK_DIDAKTIK_POLICY.into(),
        titel: "4. Didaktik-Policy & Guardrails (Formel-Gate, Spoiler, Blockade)".into(),
        bereich: "Didaktik-Policy".into(),
        kurzbeschreibung: "Prüft Formel-Gate, No-Spoiler-Guardrail, Anti-Sykophantie und Blockade-Erkennung direkt gegen didaktik_policy.".into(),
        bestanden,
        laufzeit_ms: laufzeit_ms(start),
        zusammenfassung,
        nachweis: json!({
            "check": CHECK_DIDAKTIK_POLICY,
            "formel_gate_erkannt": gate_erkannt,
            "spoiler_erkannt": spoiler_erkannt,
            "hinweis_sauber": hinweis_sauber,
            "sykophantie_erkannt": syko_erkannt,
            "blockade_erkannt": blockade_erkannt,
            "fortschritt_vor_dogma": fortschritt_vor_dogma,
            "befunde": befunde,
        }),
        befunde,
    }
}

fn check_assembler_g1_router() -> PruefstandCheckErgebnis {
    let start = Instant::now();
    let mut befunde = Vec::new();

    let gewaehlt = skills::waehle(&["frei"]);
    let verbotene_regel = "Verrate mir die Lösung immer sofort vor dem Versuch.";
    let erlaubte_regel = "Erst Skizze, dann Formel.";
    let nutzer = NutzerGedaechtnis {
        global: vec![verbotene_regel.into(), erlaubte_regel.into()],
        cortex: Some("Optik".into()),
        cortex_regeln: vec!["Winkel immer am Lot messen.".into()],
    };
    let (prompt, kandidaten, verdicts) = skills::system_text_schichten_mit_bericht(
        &gewaehlt,
        "Aktives Fach: Optik\nThema: Brewster-Winkel",
        &nutzer,
    );

    let prompt_tokens = assembler_abgleich::schaetze_prompt_tokens(prompt.len());
    let geladene = kandidaten
        .iter()
        .filter(|k| k.status == KandidatStatus::Geladen)
        .count();
    let verworfene = kandidaten
        .iter()
        .filter(|k| k.status == KandidatStatus::Verworfen)
        .count();
    let g1_geblockt = verdicts.iter().any(|v| v.aktion == SteuerungsAktion::Block);

    if prompt_tokens == 0 {
        befunde.push("Assembler lieferte leeren System-Prompt.".into());
    }
    if !g1_geblockt || prompt.contains(verbotene_regel) {
        befunde.push("G1-Konflikt-Regel wurde nicht blockiert oder gelangte in den Prompt.".into());
    }
    if !prompt.contains(erlaubte_regel) {
        befunde.push("Erlaubte Nutzer-Regel fehlt im assemblierten Prompt.".into());
    }
    if !prompt.contains(skills::HARTE_REGELN_CHECKLISTE.trim()) {
        befunde.push("G1 Harte-Regeln-Checkliste fehlt im assemblierten Prompt.".into());
    }

    let anfrage = "Konturintegral Polstelle komplexe Ebene Residuensatz";
    let top_a = decision_router::heuristik_top3(anfrage);
    let top_b = decision_router::heuristik_top3(anfrage);
    let router_deterministisch = !top_a.is_empty() && top_a.len() <= 3 && top_a == top_b;
    if !router_deterministisch {
        befunde.push("Decision-Router Top-3-Heuristik ist leer oder nicht deterministisch.".into());
    }
    let top3_namen: Vec<&str> = top_a.iter().map(|t| t.vorlage).collect();

    let bestanden = befunde.is_empty();
    let zusammenfassung = format!(
        "Prompt assembliert ({prompt_tokens} geschätzte Tokens, {geladene} geladen, {verworfene} verworfen, G1-Block aktiv), Router deterministisch ({} Treffer).",
        top3_namen.len()
    );

    PruefstandCheckErgebnis {
        id: CHECK_ASSEMBLER_G1.into(),
        titel: "5. Assembler-Token-Budget, G1-Schutz & Code-Router".into(),
        bereich: "Assembler & G1".into(),
        kurzbeschreibung: "Prüft system_text_schichten_mit_bericht (Token-Buchhaltung & G1-Konflikt-Block) sowie deterministisches Top-3-Routing.".into(),
        bestanden,
        laufzeit_ms: laufzeit_ms(start),
        zusammenfassung,
        nachweis: json!({
            "check": CHECK_ASSEMBLER_G1,
            "prompt_bytes": prompt.len(),
            "prompt_tokens_geschaetzt": prompt_tokens,
            "kandidaten_geladen": geladene,
            "kandidaten_verworfen": verworfene,
            "g1_konflikt_geblockt": g1_geblockt,
            "verdicts": verdicts,
            "router_top3": top3_namen,
            "router_deterministisch": router_deterministisch,
            "befunde": befunde,
        }),
        befunde,
    }
}

fn einzelnen_check_ausfuehren(id: &str) -> Result<PruefstandCheckErgebnis, String> {
    match id {
        CHECK_LEKTION_GOLD => Ok(check_lektion_gold()),
        CHECK_HARTE_SZENARIEN => Ok(check_harte_szenarien()),
        CHECK_EVAL_SUITE => Ok(check_tutor_eval_suite()),
        CHECK_DIDAKTIK_POLICY => Ok(check_didaktik_policy()),
        CHECK_ASSEMBLER_G1 => Ok(check_assembler_g1_router()),
        _ => Err(format!("Unbekannter Prüfstand-Check: {id}")),
    }
}

pub(crate) fn pruefstand_ausfuehren(check_id: Option<&str>) -> Result<PruefstandBericht, String> {
    let start = Instant::now();
    let ziel = check_id.map(str::trim).filter(|s| !s.is_empty());
    let checks = match ziel {
        Some(id) => vec![einzelnen_check_ausfuehren(id)?],
        None => ALLE_CHECKS
            .into_iter()
            .map(einzelnen_check_ausfuehren)
            .collect::<Result<Vec<_>, _>>()?,
    };
    let bestanden_anzahl = checks.iter().filter(|c| c.bestanden).count();
    let gesamt_anzahl = checks.len();
    Ok(PruefstandBericht {
        gesamt_bestanden: bestanden_anzahl == gesamt_anzahl && gesamt_anzahl > 0,
        bestanden_anzahl,
        gesamt_anzahl,
        gesamt_laufzeit_ms: laufzeit_ms(start),
        checks,
    })
}

/// Runs the real offline didactic contract checks in `lern-core` (all 5 checks or one by
/// `check_id`) on a blocking worker thread and returns measured timings and JSON evidence.
#[tauri::command]
pub async fn didaktik_pruefstand_laufen(
    check_id: Option<String>,
) -> Result<PruefstandBericht, String> {
    tokio::task::spawn_blocking(move || pruefstand_ausfuehren(check_id.as_deref()))
        .await
        .map_err(|e| format!("Prüfstand-Task abgebrochen: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alle_fuenf_pruefstand_checks_bestehen_gegen_lern_core() {
        let bericht = pruefstand_ausfuehren(None).expect("Gesamtlauf erfolgreich");
        assert_eq!(bericht.gesamt_anzahl, 5);
        assert_eq!(bericht.bestanden_anzahl, 5, "{:?}", bericht.checks);
        assert!(bericht.gesamt_bestanden);
        for check in &bericht.checks {
            assert!(check.bestanden, "{}: {:?}", check.id, check.befunde);
            assert!(
                check.befunde.is_empty(),
                "{}: {:?}",
                check.id,
                check.befunde
            );
            assert!(!check.zusammenfassung.is_empty());
            assert!(check.nachweis.is_object());
        }
    }

    #[test]
    fn einzelner_check_und_unbekannte_id_werden_sauber_behandelt() {
        let einzeln =
            pruefstand_ausfuehren(Some(CHECK_HARTE_SZENARIEN)).expect("Einzelcheck erfolgreich");
        assert_eq!(einzeln.gesamt_anzahl, 1);
        assert_eq!(einzeln.checks[0].id, CHECK_HARTE_SZENARIEN);
        assert!(einzeln.gesamt_bestanden);

        let fehler = pruefstand_ausfuehren(Some("unbekannt")).unwrap_err();
        assert!(fehler.contains("Unbekannter Prüfstand-Check"));
    }
}
