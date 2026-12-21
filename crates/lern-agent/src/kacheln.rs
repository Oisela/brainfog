//! Tile routing for the tutor context (#2128, FL8A): all 21 tile templates of the Cortex
//! workshop are candidates, and `lern_core::gehirn::kachel_routing` picks the Top 3 for the
//! context `art × können × hakt` (2× exploitation + 1× exploration, G1-blocked tiles out). The
//! block goes at the end of the system text, so the cached part before it stays the same.

use lern_core::decision_router::NEUTRAL_ID;
use lern_core::gehirn::{
    g1_pruefen, waehle_top3, BetaPosterior, G1Urteil, KachelStatistik, KontextRaster,
    RoutingAuswahl, RoutingGrund, RoutingStand, GEWICHT_AB, GEWICHT_RETENTION_7T, GEWICHT_TRANSFER,
};

/// The 21 templates: `key`, title and when to use it, as in
/// `app/src/gehirn/werkstatt/daten.ts` (`VORLAGEN_KATALOG`; a test keeps both in step).
pub const VORLAGEN: [(&str, &str, &str); 21] = [
    ("funktion-regler", "Funktion mit Reglern", "Abhängigkeiten, Skalierung, Parameter-Einfluss auf Kurven f(x)"),
    ("ableitung-integral", "Ableitung & Integral gekoppelt", "Tangente/Steigung oder orientierte Fläche unter einer Kurve visuell koppeln"),
    ("verteilung-grenzwert", "Verteilung & Grenzwert", "Wahrscheinlichkeitsdichten, Statistik, Konvergenz von Reihen oder N → ∞"),
    ("vektoren-ebene", "Vektoren & Zerlegung (2D)", "Kräftezerlegung, Vektoraddition, Projektion, Skalar- und Kreuzprodukt"),
    ("feldlinien-2d", "Feldlinien & Äquipotentiale", "Elektrische/magnetische Felder, Dipol, Quellen/Senken, Divergenz/Rotation"),
    ("3d-feld", "3D-Raum & Flussfläche", "Drehbare 3D-Geometrie: Gauß-Zylinder, Kugel, Kreuzprodukt, Drehimpuls"),
    ("koordinaten-element", "Koordinaten- & Volumenelement", "Zylinder-/Kugelkoordinaten, Jakobideterminante, dV = r² sin(θ) dr dθ dφ"),
    ("welle-phase", "Welle, Phase & Überlagerung", "Interferenz, Gangunterschied, stehende Wellen, Gruppengeschwindigkeit"),
    ("phasor-komplex", "Phasor ↔ Zeitverlauf gekoppelt", "Komplexe Darstellung z = r·e^(iφ), Zeigeraddition ↔ reale Schwingung"),
    ("komplexe-ebene", "Komplexe Ebene & Konturintegral", "Polstellen, Residuensatz, Integrationswege, konforme Abbildungen"),
    ("strahlengang", "Strahlengang & Optik-System", "Linsen, Spiegel, Brennpunkte, Abbildungsgleichung, Fernrohr/Mikroskop"),
    ("geometrie-schnitt", "Grenzfläche & Winkel-Skizze", "Snellius, Brewster-Winkel, Totalreflexion, Randbedingungen an einer Fläche"),
    ("herleitung-fluss", "Herleitung mit Term-Übergängen", "Mehrstufige Gleichungsumformungen, Beweise, Zielformel-Anker"),
    ("vergleich-zwei-faelle", "2-Spalten-Vergleich / Grenzfälle", "Gegenüberstellung zweier Konzepte (z. B. p vs. s, klassisch vs. quanten, offen vs. geschlossen)"),
    ("prozess-system", "Prozess-, Block- & Kausalbild", "Methoden-Entscheidungsbaum, Regelkreis, Experimentaufbau, Ursache → Wirkung"),
    ("potential-niveaus", "Potentialtopf & Energieniveaus", "Quantenmechanik V(x), Eigenzustände ψ_n(x), Tunneleffekt, Bandstruktur"),
    ("matrix-abbildung", "Matrix-Abbildung & Eigenvektoren", "Lineare Abbildungen, Eigenwerte, Basistransformation, Determinante als Fläche"),
    ("bloch-poincare-3d", "3D Bloch- & Poincaré-Kugel", "Zweizustandssysteme in 3D: Qubit-Superposition, Spin-Präzession, Polarisationszustände (H/V/D/R/L)"),
    ("abfrage-sortieren", "Abfrage · Schritte sortieren (Parsons)", "Überprüfen von Beweis-, Rechen- oder Prozess-Reihenfolgen ohne passives Auswendiglernen"),
    ("abfrage-regler-abgleich", "Abfrage · Wellen-/Regler-Abgleich", "Aktives Abprüfen physikalischer Intuition: Parameter so einstellen, dass das System das Zielverhalten trifft"),
    ("abfrage-fehler-finden", "Abfrage · Fehler in Herleitung finden", "Fehlkonzepte direkt aufdecken: 1 gezielt eingebauter Fehler in einer kurzen Rechnung muss angetippt werden"),
];

/// Heading of the Top-3 routing block appended to the stable system prompt.
pub const KACHEL_KOPF: &str = "# Kachel-Routing";
/// Default G1 objective baseline when no caller supplies one.
pub const STANDARD_BASELINE: f64 = 0.5;
/// Hard character cap for the `# Kachel-Routing` block (~240 tokens).
pub const MAX_KACHEL_BLOCK_ZEICHEN: usize = 950;

/// Deterministic 64-bit seed per session so Top-3 routing stays byte-identical across turns
/// (keeping prompt caches warm) while exploring all 21 templates across sessions.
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

/// Top 3 of all 21 templates for `kontext` (see [`waehle_top3`]).
pub fn waehle(
    stand: &RoutingStand,
    kontext: KontextRaster,
    baseline: f64,
    seed: u64,
) -> Vec<RoutingAuswahl> {
    let keys: Vec<&str> = VORLAGEN.iter().map(|v| v.0).collect();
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
/// Decision-Model Router choice at slot 1 before the deterministic Top-3 candidates (#2636).
pub fn system_mit_kacheln_und_vorwahl(
    system: &str,
    stand: &RoutingStand,
    kontext: KontextRaster,
    baseline: f64,
    seed: u64,
    vorwahl: Option<&str>,
) -> String {
    if hat_abschnitt(system, KACHEL_KOPF) {
        return system.to_string();
    }
    let mut auswahl = waehle(stand, kontext, baseline, seed);
    if let Some(key) = vorwahl
        .map(str::trim)
        .filter(|k| !k.is_empty() && *k != NEUTRAL_ID && VORLAGEN.iter().any(|v| v.0 == *k))
    {
        let g1_urteil = g1_pruefen(
            stand
                .statistik(kontext, key)
                .and_then(KachelStatistik::g1_mittel),
            baseline,
        );
        if g1_urteil != G1Urteil::Blockiert {
            auswahl.retain(|a| a.kachel_id != key);
            auswahl.insert(
                0,
                RoutingAuswahl {
                    kachel_id: key.to_string(),
                    grund: RoutingGrund::Exploitation,
                    g1_urteil,
                    sample: 1.0,
                },
            );
            auswahl.truncate(3);
        }
    }
    if auswahl.is_empty() {
        return system.to_string();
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
    for a in &auswahl {
        let (titel, wann) = VORLAGEN
            .iter()
            .find(|v| v.0 == a.kachel_id)
            .map(|v| (v.1, v.2))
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
        let grund = match a.grund {
            RoutingGrund::Exploitation if g1_mittel.is_some() => "bewährt",
            _ => "ausprobieren",
        };
        let zeile = format!(
            "- `{}` {titel} ({grund}; Wirkung {:.0} %, {g1}): {wann}\n",
            a.kachel_id,
            mittel * 100.0
        );
        if block.chars().count() + zeile.chars().count() > MAX_KACHEL_BLOCK_ZEICHEN {
            break;
        }
        block.push_str(&zeile);
        zeilen += 1;
    }
    if zeilen == 0 {
        return system.to_string();
    }
    if system.is_empty() {
        block
    } else {
        format!("{system}\n\n{block}")
    }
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

    /// The catalogue is the workshop's: same 21 keys in the same order, none twice.
    #[test]
    fn catalogue_has_the_21_templates_of_the_workshop() {
        let ts = include_str!("../../../app/src/gehirn/werkstatt/daten.ts");
        let start = ts.find("export const VORLAGEN_KATALOG").unwrap();
        let ende = start + ts[start..].find("\n];").unwrap();
        let keys: Vec<&str> = ts[start..ende]
            .lines()
            .filter_map(|l| l.strip_prefix("    key: \"")?.strip_suffix("\","))
            .collect();
        assert_eq!(keys.len(), 21);
        assert_eq!(keys, VORLAGEN.map(|v| v.0).to_vec());
        let core_keys: Vec<&str> = lern_core::decision_router::katalog_vorlagen()
            .map(|e| e.id)
            .collect();
        assert_eq!(
            core_keys, keys,
            "lern_core::decision_router::KATALOG must match VORLAGEN_KATALOG"
        );
        assert_eq!(
            VORLAGEN.iter().map(|v| v.0).collect::<BTreeSet<_>>().len(),
            21
        );
    }

    /// Without data every template may be picked; over seeds the routing reaches all 21, and
    /// every pick has 2 exploitation slots plus 1 exploration slot.
    #[test]
    fn routing_draws_from_all_21_with_an_exploration_slot() {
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
        assert_eq!(gesehen.len(), 21);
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
