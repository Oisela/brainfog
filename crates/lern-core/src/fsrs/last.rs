//! Deterministic FSRS-6 daily workload simulator ("Help Me Decide").
//!
//! Answers how many daily reviews and minutes a given target retention costs for an existing
//! card/node stock plus a daily stream of new cards. Pure core logic using the existing FSRS-6
//! model in [`super`], without external RNG dependencies or format changes.

use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};

use super::{intervall_tage, Stand, AGAIN, GOOD};

/// Default average duration of one review in seconds.
pub const STANDARD_SEKUNDEN_PRO_REVIEW: f64 = 15.0;
/// Lower bound for clamped target retention.
pub const ZIEL_MIN: f64 = 0.50;
/// Upper bound for clamped target retention.
pub const ZIEL_MAX: f64 = 0.99;
/// Fallback target retention when a non-finite value is passed.
pub const ZIEL_STANDARD: f64 = 0.90;
/// Upper bound for simulated days to prevent runaway loops.
pub const MAX_TAGE: usize = 3_650;
/// Typical target retentions for workload comparison.
pub const STANDARD_ZIELE: &[f64] = &[0.80, 0.85, 0.90, 0.95];

/// Input for simulating daily FSRS-6 review workload.
#[derive(Debug, Clone, PartialEq)]
pub struct LastEingabe {
    /// Existing cards or knowledge nodes with their last FSRS state.
    pub bestand: Vec<Stand>,
    /// Start date of the simulation (day 0).
    pub heute: NaiveDate,
    /// Number of new cards introduced per day.
    pub neue_pro_tag: usize,
    /// Simulation horizon in days, clamped to [`MAX_TAGE`].
    pub tage: usize,
    /// Target recall probability, clamped to [`ZIEL_MIN`]..=[`ZIEL_MAX`].
    pub ziel: f64,
    /// Average time per review in seconds (non-finite defaults to [`STANDARD_SEKUNDEN_PRO_REVIEW`]).
    pub sekunden_pro_review: f64,
}

/// Simulated daily review workload for one target retention.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct LastErgebnis {
    /// Effective (clamped) target recall probability.
    pub ziel: f64,
    /// Mean reviews per day over the simulated horizon.
    pub reviews_pro_tag_schnitt: f64,
    /// Peak reviews on a single simulated day.
    pub reviews_pro_tag_max: usize,
    /// Total reviews across all simulated days.
    pub reviews_gesamt: usize,
    /// Mean review time in minutes per day.
    pub minuten_pro_tag_schnitt: f64,
    /// Mean recall probability across due reviews in the simulated horizon.
    pub erwartete_abrufbarkeit: f64,
}

/// Simulates the daily FSRS-6 review workload deterministically for `eingabe.ziel`.
pub fn simuliere_last(eingabe: &LastEingabe) -> LastErgebnis {
    simuliere_mit_ziel(eingabe, eingabe.ziel)
}

/// Compares simulated daily review workload across multiple target retentions.
pub fn last_vergleich(eingabe: &LastEingabe, ziele: &[f64]) -> Vec<LastErgebnis> {
    ziele
        .iter()
        .map(|&ziel| simuliere_mit_ziel(eingabe, ziel))
        .collect()
}

fn klemme_ziel(ziel: f64) -> f64 {
    if ziel.is_finite() {
        ziel.clamp(ZIEL_MIN, ZIEL_MAX)
    } else {
        ZIEL_STANDARD
    }
}

fn klemme_sekunden(sekunden: f64) -> f64 {
    if sekunden.is_finite() {
        sekunden.max(0.0)
    } else {
        STANDARD_SEKUNDEN_PRO_REVIEW
    }
}

/// Fixed-seed SplitMix64 PRNG so simulations are reproducible without external crates.
struct SplitMix64(u64);

impl SplitMix64 {
    const SEED: u64 = 0x517c_c1b7_2722_0a95;

    fn neu() -> Self {
        Self(Self::SEED)
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Uniform value in `[0.0, 1.0)`.
    fn einheits_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }
}

struct SimKarte {
    stand: Stand,
    faellig_tag: usize,
}

fn naechstes_intervall(stand: &Stand, ziel: f64) -> usize {
    if stand.note == AGAIN {
        1
    } else {
        intervall_tage(stand.gedaechtnis.stabilitaet, ziel).max(1) as usize
    }
}

fn simuliere_mit_ziel(eingabe: &LastEingabe, roh_ziel: f64) -> LastErgebnis {
    let ziel = klemme_ziel(roh_ziel);
    let sekunden = klemme_sekunden(eingabe.sekunden_pro_review);
    let tage = eingabe.tage.min(MAX_TAGE);
    if tage == 0 {
        return LastErgebnis {
            ziel,
            reviews_pro_tag_schnitt: 0.0,
            reviews_pro_tag_max: 0,
            reviews_gesamt: 0,
            minuten_pro_tag_schnitt: 0.0,
            erwartete_abrufbarkeit: 0.0,
        };
    }

    let mut karten: Vec<SimKarte> = eingabe
        .bestand
        .iter()
        .copied()
        .map(|stand| {
            let delta = (stand.faellig_am(ziel) - eingabe.heute).num_days();
            SimKarte {
                stand,
                faellig_tag: delta.max(0) as usize,
            }
        })
        .collect();

    let mut rng = SplitMix64::neu();
    let mut reviews_gesamt: usize = 0;
    let mut reviews_pro_tag_max: usize = 0;
    let mut abrufbarkeit_summe: f64 = 0.0;
    let mut abrufbarkeit_anzahl: usize = 0;

    for tag in 0..tage {
        let datum = eingabe
            .heute
            .checked_add_days(Days::new(tag as u64))
            .unwrap_or(NaiveDate::MAX);
        let mut heute_reviews: usize = 0;

        for karte in &mut karten {
            if karte.faellig_tag > tag {
                continue;
            }
            let r = karte.stand.abrufbarkeit(datum);
            abrufbarkeit_summe += r;
            abrufbarkeit_anzahl = abrufbarkeit_anzahl.saturating_add(1);

            let note = if rng.einheits_f64() < r { GOOD } else { AGAIN };
            karte.stand = karte.stand.weiter(datum, note);
            karte.faellig_tag = tag.saturating_add(naechstes_intervall(&karte.stand, ziel));
            heute_reviews = heute_reviews.saturating_add(1);
        }

        for _ in 0..eingabe.neue_pro_tag {
            let stand = Stand::neu(datum, GOOD);
            let faellig_tag = tag.saturating_add(naechstes_intervall(&stand, ziel));
            karten.push(SimKarte { stand, faellig_tag });
            heute_reviews = heute_reviews.saturating_add(1);
        }

        reviews_gesamt = reviews_gesamt.saturating_add(heute_reviews);
        reviews_pro_tag_max = reviews_pro_tag_max.max(heute_reviews);
    }

    let reviews_pro_tag_schnitt = reviews_gesamt as f64 / tage as f64;
    let minuten_pro_tag_schnitt = reviews_pro_tag_schnitt * sekunden / 60.0;
    let erwartete_abrufbarkeit = if abrufbarkeit_anzahl > 0 {
        abrufbarkeit_summe / abrufbarkeit_anzahl as f64
    } else {
        0.0
    };

    LastErgebnis {
        ziel,
        reviews_pro_tag_schnitt,
        reviews_pro_tag_max,
        reviews_gesamt,
        minuten_pro_tag_schnitt,
        erwartete_abrufbarkeit,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn beispiel_eingabe(heute: NaiveDate) -> LastEingabe {
        LastEingabe {
            bestand: Vec::new(),
            heute,
            neue_pro_tag: 10,
            tage: 90,
            ziel: ZIEL_STANDARD,
            sekunden_pro_review: STANDARD_SEKUNDEN_PRO_REVIEW,
        }
    }

    #[test]
    fn empty_stock_and_zero_new_cards_produce_zero_reviews() {
        let eingabe = LastEingabe {
            bestand: Vec::new(),
            heute: d("2026-12-01"),
            neue_pro_tag: 0,
            tage: 60,
            ziel: 0.90,
            sekunden_pro_review: 15.0,
        };
        let erg = simuliere_last(&eingabe);
        assert_eq!(erg.ziel, 0.90);
        assert_eq!(erg.reviews_gesamt, 0);
        assert_eq!(erg.reviews_pro_tag_max, 0);
        assert_eq!(erg.reviews_pro_tag_schnitt, 0.0);
        assert_eq!(erg.minuten_pro_tag_schnitt, 0.0);
        assert_eq!(erg.erwartete_abrufbarkeit, 0.0);
    }

    #[test]
    fn higher_target_retention_increases_daily_workload_monotonically() {
        let heute = d("2026-12-01");
        let mut eingabe = beispiel_eingabe(heute);
        // Add existing cards at varying ages so both backlog and new cards are exercised.
        eingabe.bestand = (0..20)
            .map(|i| {
                let tag = heute
                    .checked_sub_days(Days::new((i % 10) + 1))
                    .unwrap_or(heute);
                Stand::neu(tag, GOOD)
            })
            .collect();

        let ergebnisse = last_vergleich(&eingabe, STANDARD_ZIELE);
        assert_eq!(ergebnisse.len(), STANDARD_ZIELE.len());

        for (erg, &ziel) in ergebnisse.iter().zip(STANDARD_ZIELE) {
            assert!((erg.ziel - ziel).abs() < 1e-12);
            assert!(erg.reviews_gesamt > 0);
            assert!(erg.erwartete_abrufbarkeit > 0.5 && erg.erwartete_abrufbarkeit <= 1.0);
        }

        for paar in ergebnisse.windows(2) {
            assert!(
                paar[1].reviews_pro_tag_schnitt >= paar[0].reviews_pro_tag_schnitt,
                "ziel {} ({:.2}/d) should be >= ziel {} ({:.2}/d)",
                paar[1].ziel,
                paar[1].reviews_pro_tag_schnitt,
                paar[0].ziel,
                paar[0].reviews_pro_tag_schnitt,
            );
            assert!(
                paar[1].reviews_gesamt >= paar[0].reviews_gesamt,
                "ziel {} ({}) should be >= ziel {} ({})",
                paar[1].ziel,
                paar[1].reviews_gesamt,
                paar[0].ziel,
                paar[0].reviews_gesamt,
            );
        }

        // 0.95 must be noticeably more work than 0.80, not just equal.
        assert!(
            ergebnisse.last().unwrap().reviews_pro_tag_schnitt
                > ergebnisse.first().unwrap().reviews_pro_tag_schnitt
        );
    }

    #[test]
    fn existing_due_stock_and_new_cards_are_deterministic_and_plausible() {
        let heute = d("2026-12-01");
        let bestand = vec![
            // Overdue card (reviewed 10 days ago with GOOD, S ~ 2.31d).
            Stand::neu(d("2026-11-21"), GOOD),
            // Card due tomorrow after AGAIN today-minus-0.
            Stand::neu(d("2026-11-30"), AGAIN),
            // Mature card not yet due for a while.
            Stand::neu(d("2026-11-01"), GOOD)
                .weiter(d("2026-11-04"), GOOD)
                .weiter(d("2026-11-18"), GOOD),
        ];
        let eingabe = LastEingabe {
            bestand,
            heute,
            neue_pro_tag: 5,
            tage: 30,
            ziel: 0.90,
            sekunden_pro_review: 20.0,
        };

        let a = simuliere_last(&eingabe);
        let b = simuliere_last(&eingabe);
        assert_eq!(a, b, "simulation must be 100% deterministic");

        // At least 30 * 5 = 150 new-card introductions plus due/re-reviews.
        assert!(a.reviews_gesamt > 150, "got {}", a.reviews_gesamt);
        assert!(a.reviews_pro_tag_max as f64 >= a.reviews_pro_tag_schnitt);
        assert!((a.reviews_pro_tag_schnitt - a.reviews_gesamt as f64 / 30.0).abs() < 1e-12);
        assert!(
            (a.minuten_pro_tag_schnitt - a.reviews_pro_tag_schnitt * 20.0 / 60.0).abs() < 1e-12
        );
        assert!(
            (0.75..=0.98).contains(&a.erwartete_abrufbarkeit),
            "expected recall near target, got {}",
            a.erwartete_abrufbarkeit
        );
    }

    #[test]
    fn edge_cases_zero_days_and_out_of_range_targets_do_not_panic() {
        let heute = d("2026-12-01");

        // tage == 0 -> all counters zero, target still clamped.
        let mut null_tage = beispiel_eingabe(heute);
        null_tage.tage = 0;
        null_tage.ziel = 1.5;
        let erg_null = simuliere_last(&null_tage);
        assert_eq!(erg_null.ziel, ZIEL_MAX);
        assert_eq!(erg_null.reviews_gesamt, 0);
        assert_eq!(erg_null.reviews_pro_tag_schnitt, 0.0);
        assert_eq!(erg_null.minuten_pro_tag_schnitt, 0.0);
        assert_eq!(erg_null.erwartete_abrufbarkeit, 0.0);

        // Extreme and non-finite target values clamp cleanly into (0, 1).
        for (roh, erwartet) in [
            (-1.0, ZIEL_MIN),
            (0.0, ZIEL_MIN),
            (0.1, ZIEL_MIN),
            (1.0, ZIEL_MAX),
            (2.5, ZIEL_MAX),
            (f64::NAN, ZIEL_STANDARD),
            (f64::INFINITY, ZIEL_STANDARD),
            (f64::NEG_INFINITY, ZIEL_STANDARD),
        ] {
            let mut e = beispiel_eingabe(heute);
            e.tage = 14;
            e.ziel = roh;
            let erg = simuliere_last(&e);
            assert_eq!(erg.ziel, erwartet, "raw target {roh}");
            assert!(erg.reviews_pro_tag_schnitt.is_finite());
            assert!(erg.minuten_pro_tag_schnitt.is_finite());
            assert!(erg.erwartete_abrufbarkeit.is_finite());
        }

        // Negative or non-finite seconds per review do not produce NaN or negative minutes.
        let mut neg_sek = beispiel_eingabe(heute);
        neg_sek.tage = 10;
        neg_sek.sekunden_pro_review = -5.0;
        assert_eq!(simuliere_last(&neg_sek).minuten_pro_tag_schnitt, 0.0);

        neg_sek.sekunden_pro_review = f64::NAN;
        assert!(simuliere_last(&neg_sek).minuten_pro_tag_schnitt > 0.0);

        // Very large horizon is clamped to MAX_TAGE without panicking.
        let mut lang = beispiel_eingabe(heute);
        lang.neue_pro_tag = 0;
        lang.bestand = vec![Stand::neu(heute, GOOD)];
        lang.tage = usize::MAX;
        let erg_lang = simuliere_last(&lang);
        assert!(erg_lang.reviews_gesamt > 0);
        assert!(erg_lang.reviews_pro_tag_schnitt.is_finite());

        // Corrupted stock (NaN/Infinity stability, future date) never produces NaN/Inf.
        let mut kaputt = beispiel_eingabe(heute);
        kaputt.neue_pro_tag = 0;
        kaputt.tage = 30;
        kaputt.bestand = vec![
            Stand {
                gedaechtnis: super::super::Gedaechtnis {
                    stabilitaet: f64::NAN,
                    schwierigkeit: f64::INFINITY,
                },
                letzter: d("2026-11-20"),
                note: GOOD,
            },
            Stand {
                gedaechtnis: super::super::Gedaechtnis {
                    stabilitaet: -5.0,
                    schwierigkeit: f64::NAN,
                },
                letzter: d("2026-12-10"),
                note: AGAIN,
            },
        ];
        let erg_kaputt = simuliere_last(&kaputt);
        assert!(erg_kaputt.reviews_pro_tag_schnitt.is_finite());
        assert!(erg_kaputt.minuten_pro_tag_schnitt.is_finite());
        assert!(
            erg_kaputt.erwartete_abrufbarkeit.is_finite()
                && (0.0..=1.0).contains(&erg_kaputt.erwartete_abrufbarkeit)
        );
    }
}
