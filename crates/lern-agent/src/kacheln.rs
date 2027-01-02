//! Tile routing for the tutor context (#2128, FL8A): all 21 tile templates of the Cortex
//! workshop are candidates, and `lern_core::gehirn::kachel_routing` picks the Top 3 for the
//! context `art × können × hakt` (2× exploitation + 1× exploration, G1-blocked tiles out). The
//! block goes at the end of the system text, so the cached part before it stays the same.

use lern_core::assembler_abgleich::{
    schaetze_prompt_tokens, Ablehnungsgrund, GedaechtnisId, KandidatEintrag, KandidatStatus,
    SteuerungsAktion, SteuerungsQuelle, SteuerungsVerdict,
};
use lern_core::decision_router::{finde_eintrag, katalog_vorlagen, KATALOG, NEUTRAL_ID};
use lern_core::gehirn::{
    g1_pruefen, waehle_top3, BetaPosterior, G1Urteil, KachelStatistik, KontextRaster,
    RoutingAuswahl, RoutingGrund, RoutingStand, GEWICHT_AB, GEWICHT_RETENTION_7T, GEWICHT_TRANSFER,
};

/// The 25 templates: `key`, title and when to use it, derived directly from
/// `lern_core::decision_router::KATALOG` (kept in full sync with `VORLAGEN_KATALOG` by test).
pub const VORLAGEN: [(&str, &str, &str); 25] = {
    let mut out = [("", "", ""); 25];
    let mut i = 0;
    while i < 25 {
        let e = KATALOG[i];
        out[i] = (e.id, e.titel, e.wann);
        i += 1;
    }
    out
};

/// Heading of the Top-3 routing block appended to the stable system prompt.
pub const KACHEL_KOPF: &str = "# Kachel-Routing";
/// Default G1 objective baseline when no caller supplies one.
pub const STANDARD_BASELINE: f64 = 0.5;
/// Hard character cap for the `# Kachel-Routing` block (~240 tokens).
pub const MAX_KACHEL_BLOCK_ZEICHEN: usize = 950;

/// Deterministic 64-bit seed per session so Top-3 routing stays byte-identical across turns
/// (keeping prompt caches warm) while exploring all 25 templates across sessions.
pub fn sitzungs_seed(sitzung: lern_core::Id) -> u64 {
    const OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0100_0000_01b3;
    sitzung
        .to_string()
        .bytes()
        .fold(OFFSET, |h, b| (h ^ u64::from(b)).wrapping_mul(PRIME))
}

/// Checks whether `system` already contains a standalone Markdown heading equal to `kopf`.
pub(crate) fn hat_abschnitt(system: &str, kopf: &str) -> bool {
    system.lines().any(|z| z.trim_end() == kopf)
}

/// Top 3 of all 25 templates for `kontext` (see [`waehle_top3`]).
pub fn waehle(
    stand: &RoutingStand,
    kontext: KontextRaster,
    baseline: f64,
    seed: u64,
) -> Vec<RoutingAuswahl> {
    let keys: Vec<&str> = katalog_vorlagen().map(|e| e.id).collect();
    waehle_top3(stand, kontext, &keys, baseline, seed)
}

/// `system` with the block of the Top 3 for `kontext` at its end: per tile why it was picked and
/// its measured effect (posterior mean of the weighted signal, objective G1 mean if measured).
/// Skips appending when `system` already contains [`KACHEL_KOPF`].
pub fn system_mit_kacheln(
    system: &str,
    stand: &RoutingStand,
    kontext: KontextRaster,
    baseline: f64,
    seed: u64,
) -> String {
    system_mit_kacheln_und_vorwahl(system, stand, kontext, baseline, seed, None)
}

/// Like [`system_mit_kacheln`], optionally placing a valid, non-`neutral`, non-G1-blocked
/// Decision-Model Router choice at slot 1 without displacing the Exploration slot (#2636).
pub fn system_mit_kacheln_und_vorwahl(
    system: &str,
    stand: &RoutingStand,
    kontext: KontextRaster,
    baseline: f64,
    seed: u64,
    vorwahl: Option<&str>,
) -> String {
    system_mit_kacheln_mit_bericht(system, stand, kontext, baseline, seed, vorwahl).0
}

/// Productive single-source-of-truth implementation of [`system_mit_kacheln_und_vorwahl`]:
/// returns the updated system prompt together with exact G2 template candidates (loaded and
/// rejected by `Score`, `Budget`, or `Duplikat`) and any G1 guardrail block verdict.
pub fn system_mit_kacheln_mit_bericht(
    system: &str,
    stand: &RoutingStand,
    kontext: KontextRaster,
    baseline: f64,
    seed: u64,
    vorwahl: Option<&str>,
) -> (String, Vec<KandidatEintrag>, Vec<SteuerungsVerdict>) {
    let mut kandidaten = Vec::new();
    let mut verdicts = Vec::new();
    if hat_abschnitt(system, KACHEL_KOPF) {
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G2,
            quelle: "kachel-routing".into(),
            titel: KACHEL_KOPF.into(),
            status: KandidatStatus::Verworfen,
            tokens: schaetze_prompt_tokens(MAX_KACHEL_BLOCK_ZEICHEN),
            grund: Some(Ablehnungsgrund::Duplikat),
            detail: Some("Abschnitt bereits im System-Prompt".into()),
        });
        return (system.to_string(), kandidaten, verdicts);
    }
    let mut auswahl = waehle(stand, kontext, baseline, seed);
    let mut router_vorwahl: Option<&str> = None;
    let mut g1_blockierte_vorwahl: Option<String> = None;
    if let Some(key) = vorwahl
        .map(str::trim)
        .filter(|k| !k.is_empty() && *k != NEUTRAL_ID && finde_eintrag(k).is_some())
    {
        let g1_urteil = g1_pruefen(
            stand
                .statistik(kontext, key)
                .and_then(KachelStatistik::g1_mittel),
            baseline,
        );
        if g1_urteil != G1Urteil::Blockiert {
            if let Some(pos) = auswahl.iter().position(|a| a.kachel_id == key) {
                let eintrag = auswahl.remove(pos);
                auswahl.insert(0, eintrag);
            } else {
                // Evict an Exploitation slot (never the Exploration slot at the end) to keep exploration alive.
                if auswahl.len() >= 3 {
                    let drop_idx = auswahl
                        .iter()
                        .rposition(|a| a.grund == RoutingGrund::Exploitation)
                        .unwrap_or(auswahl.len() - 1);
                    auswahl.remove(drop_idx);
                }
                auswahl.insert(
                    0,
                    RoutingAuswahl {
                        kachel_id: key.to_string(),
                        grund: RoutingGrund::Exploitation,
                        g1_urteil,
                        sample: 1.0,
                    },
                );
            }
            router_vorwahl = Some(key);
        } else {
            g1_blockierte_vorwahl = Some(key.to_string());
            verdicts.push(SteuerungsVerdict {
                quelle: SteuerungsQuelle::Router,
                aktion: SteuerungsAktion::Block,
                regel: "kachel_routing:g1_guardrail".into(),
                begruendung: format!(
                    "Router-Vorwahl `{key}` durch objektives G1-Guardrail (< {:.0} %) blockiert.",
                    baseline * 100.0
                ),
                ziel: Some(key.to_string()),
                vorher: None,
                nachher: None,
            });
        }
    }
    if auswahl.is_empty() {
        for e in katalog_vorlagen() {
            kandidaten.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: "kachel-routing".into(),
                titel: e.id.into(),
                status: KandidatStatus::Verworfen,
                tokens: schaetze_prompt_tokens(e.id.len() + e.titel.len() + e.wann.len() + 32),
                grund: Some(Ablehnungsgrund::Score),
                detail: Some("Alle Vorlagen durch G1-Guardrail blockiert".into()),
            });
        }
        return (system.to_string(), kandidaten, verdicts);
    }
    let mut block = format!(
        "{KACHEL_KOPF}\nKontext: {} · {} · hakt {}. Wirkung = {:.0} % Retention (7 Tage) + {:.0} % Transfer ohne Hinweis + höchstens {:.0} % A/B-Klick. Nimm für eine Kachel zuerst eine dieser Vorlagen:\n",
        name(&kontext.art),
        name(&kontext.koennen),
        name(&kontext.hakt),
        GEWICHT_RETENTION_7T * 100.0,
        GEWICHT_TRANSFER * 100.0,
        GEWICHT_AB * 100.0,
    );
    let mut zeilen = 0usize;
    let mut budget_voll = false;
    for a in &auswahl {
        let (titel, wann) = finde_eintrag(&a.kachel_id)
            .map(|e| (e.titel, e.wann))
            .unwrap_or_default();
        let stat = stand.statistik(kontext, &a.kachel_id);
        let mittel = stat
            .map_or_else(BetaPosterior::prior, |s| s.posterior)
            .mittelwert();
        let g1_mittel = stat.and_then(KachelStatistik::g1_mittel);
        let g1 = match g1_mittel {
            Some(g) => format!("G1 {:.0} %", g * 100.0),
            None => "G1 noch ungemessen".into(),
        };
        let grund = if router_vorwahl == Some(a.kachel_id.as_str()) {
            "Router-Vorwahl"
        } else {
            match a.grund {
                RoutingGrund::Exploitation if g1_mittel.is_some() => "bewährt",
                _ => "ausprobieren",
            }
        };
        let zeile = format!(
            "- `{}` {titel} ({grund}; Wirkung {:.0} %, {g1}): {wann}\n",
            a.kachel_id,
            mittel * 100.0
        );
        if budget_voll || block.chars().count() + zeile.chars().count() > MAX_KACHEL_BLOCK_ZEICHEN {
            budget_voll = true;
            kandidaten.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G2,
                quelle: "kachel-routing".into(),
                titel: a.kachel_id.clone(),
                status: KandidatStatus::Verworfen,
                tokens: schaetze_prompt_tokens(zeile.len()),
                grund: Some(Ablehnungsgrund::Budget),
                detail: Some("MAX_KACHEL_BLOCK_ZEICHEN überschritten".into()),
            });
            continue;
        }
        block.push_str(&zeile);
        zeilen += 1;
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G2,
            quelle: "kachel-routing".into(),
            titel: a.kachel_id.clone(),
            status: KandidatStatus::Geladen,
            tokens: schaetze_prompt_tokens(zeile.len()),
            grund: None,
            detail: Some(grund.into()),
        });
    }
    for e in katalog_vorlagen() {
        if auswahl.iter().any(|a| a.kachel_id == e.id) {
            continue;
        }
        let g1_urteil = g1_pruefen(
            stand
                .statistik(kontext, e.id)
                .and_then(KachelStatistik::g1_mittel),
            baseline,
        );
        let detail =
            if g1_blockierte_vorwahl.as_deref() == Some(e.id) || g1_urteil == G1Urteil::Blockiert {
                "G1-Guardrail blockiert"
            } else {
                "Nicht in Top-3"
            };
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G2,
            quelle: "kachel-routing".into(),
            titel: e.id.into(),
            status: KandidatStatus::Verworfen,
            tokens: schaetze_prompt_tokens(e.id.len() + e.titel.len() + e.wann.len() + 32),
            grund: Some(Ablehnungsgrund::Score),
            detail: Some(detail.into()),
        });
    }
    if zeilen == 0 {
        return (system.to_string(), kandidaten, verdicts);
    }
    let out = if system.is_empty() {
        block
    } else {
        format!("{system}\n\n{block}")
    };
    (out, kandidaten, verdicts)
}

/// The snake_case name serde gives a context value.
fn name<T: serde::Serialize>(v: &T) -> String {
    serde_json::to_value(v)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::gehirn::{
        verarbeite_logs, G1Urteil, HaktArt, KoennenStufe, LernArt, RoutingLogEintrag,
    };
    use std::collections::BTreeSet;

    const KONTEXT: KontextRaster = KontextRaster {
        art: LernArt::Uebung,
        koennen: KoennenStufe::Mittel,
        hakt: HaktArt::Verstaendnis,
    };

    fn einsatz(n: usize, kachel: &str, retention: f64) -> Vec<RoutingLogEintrag> {
        (0..n)
            .flat_map(|i| {
                let id = format!("{kachel}-{i}");
                [
                    RoutingLogEintrag::Einsatz {
                        ereignis_id: id.clone(),
                        kachel_id: kachel.into(),
                        kontext: KONTEXT,
                        ab_praeferenz: Some(1.0),
                    },
                    RoutingLogEintrag::Wirkung {
                        ereignis_id: id,
                        retention_7t: Some(retention),
                        transfer: Some(retention),
                    },
                ]
            })
            .collect()
    }

    /// Parses `VORLAGEN_KATALOG` entries and `FACHNEUTRALE_FALLBACKS` from `daten.ts` so every
    /// field (`key`, `titel`, `wann`, `stichwoerter`, `fachneutral`, `qualitaet`) stays in sync.
    #[test]
    fn catalogue_has_the_25_templates_of_the_workshop() {
        let ts = include_str!("../../../app/src/gehirn/werkstatt/daten.ts");

        let fn_start = ts.find("const FACHNEUTRALE_FALLBACKS = new Set([").unwrap();
        let fn_ende = fn_start + ts[fn_start..].find("]);").unwrap();
        let fachneutral_ts: BTreeSet<&str> = ts[fn_start..fn_ende]
            .lines()
            .filter_map(|l| l.trim().strip_prefix('"')?.strip_suffix("\","))
            .collect();

        let start = ts.find("export const VORLAGEN_KATALOG").unwrap();
        let ende = start + ts[start..].find("\n];").unwrap();
        let mut ts_eintraege = Vec::new();
        for block in ts[start..ende].split("\n  {\n").skip(1) {
            let feld = |prefix: &str| -> String {
                block
                    .lines()
                    .find_map(|l| l.trim().strip_prefix(prefix)?.strip_suffix("\","))
                    .expect(prefix)
                    .to_string()
            };
            let zahl = |prefix: &str| -> i32 {
                block
                    .lines()
                    .find_map(|l| l.trim().strip_prefix(prefix)?.strip_suffix(','))
                    .expect(prefix)
                    .parse()
                    .unwrap()
            };
            let key = feld("key: \"");
            let titel = feld("titel: \"");
            let wann = feld("wann: \"");
            let sw_start = block.find("stichwoerter: [").unwrap();
            let sw_ende = sw_start + block[sw_start..].find("],").unwrap();
            let stichwoerter: Vec<String> = block[sw_start..sw_ende]
                .split('"')
                .skip(1)
                .step_by(2)
                .map(str::to_string)
                .collect();
            let probe = zahl("probeQuote: ");
            let gut = zahl("feedbackGut: ");
            let admin = block.lines().any(|l| l.trim() == "adminKalibriert: true,");
            let qualitaet =
                ((probe + gut) as f64 / 25.0).round() as i32 + if admin { 3 } else { 0 };
            ts_eintraege.push((key, titel, wann, stichwoerter, qualitaet));
        }

        assert_eq!(ts_eintraege.len(), 25);
        let core: Vec<_> = katalog_vorlagen().collect();
        assert_eq!(core.len(), 25);

        for (i, ((key, titel, wann, sw, qual), c)) in ts_eintraege.iter().zip(&core).enumerate() {
            assert_eq!(c.id, key.as_str(), "id mismatch at index {i}");
            assert_eq!(c.titel, titel.as_str(), "titel mismatch for {key}");
            assert_eq!(c.wann, wann.as_str(), "wann mismatch for {key}");
            let core_sw: Vec<&str> = c.stichwoerter.to_vec();
            let ts_sw: Vec<&str> = sw.iter().map(String::as_str).collect();
            assert_eq!(core_sw, ts_sw, "stichwoerter mismatch for {key}");
            assert_eq!(
                c.fachneutral,
                fachneutral_ts.contains(key.as_str()),
                "fachneutral mismatch for {key}"
            );
            assert_eq!(c.qualitaet, *qual, "qualitaet mismatch for {key}");
            assert_eq!(VORLAGEN[i], (c.id, c.titel, c.wann));
        }
        assert_eq!(
            VORLAGEN.iter().map(|v| v.0).collect::<BTreeSet<_>>().len(),
            25
        );
    }

    /// Without data every template may be picked; over seeds the routing reaches all 25, and
    /// every pick has 2 exploitation slots plus 1 exploration slot.
    #[test]
    fn routing_draws_from_all_25_with_an_exploration_slot() {
        let stand = RoutingStand::default();
        let mut gesehen = BTreeSet::new();
        for seed in 0..400 {
            let a = waehle(&stand, KONTEXT, 0.5, seed);
            assert_eq!(a.len(), 3);
            assert_eq!(
                a.iter().map(|x| x.grund).collect::<Vec<_>>(),
                [
                    RoutingGrund::Exploitation,
                    RoutingGrund::Exploitation,
                    RoutingGrund::Exploration
                ]
            );
            gesehen.extend(a.into_iter().map(|x| x.kachel_id));
        }
        assert_eq!(gesehen.len(), 25);
    }

    /// A tile that works is exploited; one below the G1 baseline never shows, whatever its A/B
    /// clicks; the system text carries the block at its end with the weights.
    #[test]
    fn context_block_exploits_what_works_and_hides_g1_blocked_tiles() {
        let mut logs = einsatz(100, "strahlengang", 0.95);
        logs.extend(einsatz(30, "welle-phase", 0.1));
        let stand = verarbeite_logs(&logs);
        let mut genutzt = 0;
        for seed in 0..100 {
            let a = waehle(&stand, KONTEXT, 0.5, seed);
            assert!(a.iter().all(|x| x.kachel_id != "welle-phase"));
            if let Some(x) = a[..2].iter().find(|x| x.kachel_id == "strahlengang") {
                assert_eq!(x.g1_urteil, G1Urteil::Freigegeben);
                genutzt += 1;
            }
        }
        // Thompson Sampling still lets an unmeasured tile win a draw now and then.
        assert!(genutzt >= 90, "{genutzt}");
        let t = system_mit_kacheln("SYSTEM", &stand, KONTEXT, 0.5, 7);
        assert!(t.starts_with("SYSTEM\n\n# Kachel-Routing\n"), "{t}");
        assert!(t.contains("uebung · mittel · hakt verstaendnis"), "{t}");
        assert!(
            t.contains("45 % Retention") && t.contains("35 % Transfer"),
            "{t}"
        );
        assert!(t.contains("höchstens 20 % A/B-Klick"), "{t}");
        assert!(
            t.contains("- `strahlengang` Strahlengang & Optik-System (bewährt;"),
            "{t}"
        );
        assert!(t.contains("(ausprobieren;"), "{t}");
        assert!(!t.contains("welle-phase"), "{t}");
        assert_eq!(t.matches("\n- `").count(), 3);
    }

    /// Router pre-selection replaces an Exploitation slot instead of the Exploration slot and is
    /// labeled separately from `bewährt` even when G1 data exists (#2636).
    #[test]
    fn router_vorwahl_preserves_exploration_slot_and_labels_separately() {
        let mut logs = einsatz(100, "strahlengang", 0.95);
        logs.extend(einsatz(100, "herleitung-fluss", 0.92));
        logs.extend(einsatz(30, "matrix-abbildung", 0.55));
        let stand = verarbeite_logs(&logs);

        let basis = waehle(&stand, KONTEXT, 0.5, 7);
        assert_eq!(basis.len(), 3);
        let exploration_id = basis[2].kachel_id.clone();
        assert_eq!(basis[2].grund, RoutingGrund::Exploration);
        assert!(basis.iter().all(|x| x.kachel_id != "matrix-abbildung"));

        let text = system_mit_kacheln_und_vorwahl(
            "SYSTEM",
            &stand,
            KONTEXT,
            0.5,
            7,
            Some("matrix-abbildung"),
        );
        let zeilen: Vec<&str> = text.lines().filter(|l| l.starts_with("- `")).collect();
        assert_eq!(zeilen.len(), 3, "{text}");
        assert!(
            zeilen[0].contains("`matrix-abbildung`") && zeilen[0].contains("(Router-Vorwahl;"),
            "slot 0 must be labeled Router-Vorwahl, not bewährt: {}",
            zeilen[0]
        );
        assert!(!zeilen[0].contains("(bewährt;"));
        assert!(
            zeilen[2].contains(&format!("`{exploration_id}`"))
                && zeilen[2].contains("(ausprobieren;"),
            "slot 2 must keep the Exploration slot `{exploration_id}`: {}",
            zeilen[2]
        );
    }

    #[test]
    fn sitzungs_seed_is_deterministic_and_varies_across_sessions() {
        let a = lern_core::Id::new();
        let b = lern_core::Id::new();
        assert_eq!(sitzungs_seed(a), sitzungs_seed(a));
        assert_ne!(sitzungs_seed(a), sitzungs_seed(b));
    }

    #[test]
    fn system_mit_kacheln_skips_duplicate_block_and_stays_within_budget() {
        let stand = RoutingStand::default();
        let einmal = system_mit_kacheln("SYSTEM", &stand, KONTEXT, STANDARD_BASELINE, 11);
        let zweimal = system_mit_kacheln(&einmal, &stand, KONTEXT, STANDARD_BASELINE, 99);
        assert_eq!(einmal, zweimal, "must not append a second routing block");
        assert_eq!(zweimal.matches(KACHEL_KOPF).count(), 1);
        assert!(!einmal.contains("(bewährt;"), "{einmal}");
        assert_eq!(einmal.matches("(ausprobieren;").count(), 3, "{einmal}");
        for seed in 0..200 {
            let text = system_mit_kacheln("", &stand, KONTEXT, STANDARD_BASELINE, seed);
            assert!(
                text.chars().count() <= MAX_KACHEL_BLOCK_ZEICHEN,
                "seed {seed} exceeded budget: {} chars",
                text.chars().count()
            );
        }
    }
}
