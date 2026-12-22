//! Deterministic FSRS-6 parameter optimizer from a user's own review logs.
//!
//! Minimizes L2-regularized binary cross-entropy (log-loss) over card review histories using
//! projected Adam with bounded finite-difference gradients. Pure Rust without external ML crates
//! so `lern-core` stays small and Android-ready.

use serde::{Deserialize, Serialize};

use super::{abrufbarkeit_f64_mit_w, erste_mit_w, weiter_f64_mit_w, AGAIN, EASY, W};

/// Default minimum number of scorable reviews (`abstand_tage > 0` after the first review of a card)
/// required before deviating from the published FSRS-6 defaults [`W`].
pub const MIN_REVIEWS: usize = 32;

/// Default L2 regularization weight pulling parameters toward [`W`] to prevent overfitting on small logs.
pub const STANDARD_REGULARISIERUNG: f64 = 1e-3;

/// Default number of projected Adam iterations.
pub const STANDARD_SCHRITTE: usize = 60;

/// Valid FSRS-6 parameter bounds `[min, max]` for `w[0]` through `w[20]`.
pub const PARAMETER_GRENZEN: [(f64, f64); 21] = [
    (0.001, 100.0), // w0: initial stability (Again)
    (0.001, 100.0), // w1: initial stability (Hard)
    (0.001, 100.0), // w2: initial stability (Good)
    (0.001, 100.0), // w3: initial stability (Easy)
    (1.0, 10.0),    // w4: initial difficulty anchor
    (0.001, 4.0),   // w5: initial difficulty slope
    (0.001, 4.0),   // w6: difficulty delta per grade
    (0.001, 0.75),  // w7: difficulty mean reversion weight
    (0.0, 4.5),     // w8: recall stability factor (exp)
    (0.0, 0.8),     // w9: stability damping exponent
    (0.001, 3.5),   // w10: retrievability gain factor
    (0.001, 5.0),   // w11: lapse stability multiplier
    (0.001, 0.25),  // w12: lapse difficulty exponent
    (0.001, 0.9),   // w13: lapse stability exponent
    (0.0, 4.0),     // w14: lapse retrievability factor
    (0.0, 1.0),     // w15: Hard penalty
    (1.0, 6.0),     // w16: Easy bonus
    (0.0, 2.0),     // w17: same-day stability factor
    (0.0, 2.0),     // w18: same-day grade offset
    (0.0, 0.8),     // w19: same-day stability exponent
    (0.1, 0.8),     // w20: forgetting curve decay
];

const PROB_EPS: f64 = 1e-7;
const ADAM_LR_START: f64 = 0.03;
const ADAM_LR_END: f64 = 0.003;
const ADAM_BETA1: f64 = 0.9;
const ADAM_BETA2: f64 = 0.999;
const ADAM_EPS: f64 = 1e-8;

/// One recorded review step of a card.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct OptimierReview {
    /// Elapsed days since the previous review of the same card (ignored on the first review).
    pub abstand_tage: f64,
    /// FSRS grade: [`AGAIN`] (1) to [`EASY`] (4).
    pub note: u8,
}

/// Chronological review history of a single card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KartenVerlauf {
    pub reviews: Vec<OptimierReview>,
}

/// Configuration for deterministic FSRS-6 parameter optimization.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct OptimierKonfig {
    /// Minimum number of scorable reviews required to optimize.
    pub min_reviews: usize,
    /// L2 regularization strength toward default [`W`].
    pub regularisierung: f64,
    /// Maximum number of optimization iterations.
    pub max_schritte: usize,
}

impl Default for OptimierKonfig {
    fn default() -> Self {
        Self {
            min_reviews: MIN_REVIEWS,
            regularisierung: STANDARD_REGULARISIERUNG,
            max_schritte: STANDARD_SCHRITTE,
        }
    }
}

/// Result of optimizing FSRS-6 parameters against card review histories.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct OptimierErgebnis {
    /// Optimized parameters, or default [`W`] if optimization was skipped or did not improve.
    pub w: [f64; 21],
    /// `true` if parameters were updated and strictly improved both objective and log-loss.
    pub optimiert: bool,
    /// Number of scorable reviews (`abstand_tage > 0` after the first review of each card).
    pub reviews_genutzt: usize,
    /// Mean binary cross-entropy with default [`W`] (0.0 when no scorable reviews exist).
    pub verlust_vorher: f64,
    /// Mean binary cross-entropy with the returned `w` (0.0 when no scorable reviews exist).
    pub verlust_nachher: f64,
}

/// Optimizes FSRS-6 parameters with default settings ([`OptimierKonfig::default`]).
pub fn optimiere_parameter(verlaeufe: &[KartenVerlauf]) -> OptimierErgebnis {
    optimiere_parameter_mit(verlaeufe, &OptimierKonfig::default())
}

/// Optimizes FSRS-6 parameters deterministically with explicit configuration.
pub fn optimiere_parameter_mit(
    verlaeufe: &[KartenVerlauf],
    konfig: &OptimierKonfig,
) -> OptimierErgebnis {
    let sauber = bereinige_verlaeufe(verlaeufe);
    let Some((verlust_vorher, reviews_genutzt)) = log_loss_bereinigt(&sauber, &W) else {
        return fallback_ergebnis(0, 0.0);
    };

    if reviews_genutzt < konfig.min_reviews || konfig.max_schritte == 0 {
        return fallback_ergebnis(reviews_genutzt, verlust_vorher);
    }

    let lambda = if konfig.regularisierung.is_finite() {
        konfig.regularisierung.max(0.0)
    } else {
        STANDARD_REGULARISIERUNG
    };

    let start_obj = verlust_vorher; // Regularization term is 0 at W.
    let mut w = W;
    let mut best_w = W;
    let mut best_obj = start_obj;
    let mut best_bce = verlust_vorher;

    let mut m = [0.0_f64; 21];
    let mut v = [0.0_f64; 21];
    let mut grad = [0.0_f64; 21];

    for schritt in 1..=konfig.max_schritte {
        let mut grad_ok = true;
        for i in 0..21 {
            let (lo, hi) = PARAMETER_GRENZEN[i];
            let span = hi - lo;
            let h = (span * 1e-4).max(1e-6);
            let x_plus = (w[i] + h).min(hi);
            let x_minus = (w[i] - h).max(lo);
            let dx = x_plus - x_minus;
            if dx <= 0.0 {
                grad[i] = 0.0;
                continue;
            }

            let orig = w[i];
            w[i] = x_plus;
            let f_plus = zielwert(&sauber, &w, lambda);
            w[i] = x_minus;
            let f_minus = zielwert(&sauber, &w, lambda);
            w[i] = orig;

            match (f_plus, f_minus) {
                (Some((obj_p, _)), Some((obj_m, _))) => {
                    let g = (obj_p - obj_m) / dx;
                    if g.is_finite() {
                        grad[i] = g;
                    } else {
                        grad_ok = false;
                        break;
                    }
                }
                _ => {
                    grad_ok = false;
                    break;
                }
            }
        }

        if !grad_ok {
            break;
        }

        // Geometric learning-rate decay in normalized parameter space.
        let fortschritt = if konfig.max_schritte > 1 {
            (schritt - 1) as f64 / (konfig.max_schritte - 1) as f64
        } else {
            0.0
        };
        let lr = ADAM_LR_START * (ADAM_LR_END / ADAM_LR_START).powf(fortschritt);
        let exp = schritt.min(i32::MAX as usize) as i32;
        let b1_korr = 1.0 - ADAM_BETA1.powi(exp);
        let b2_korr = 1.0 - ADAM_BETA2.powi(exp);

        for i in 0..21 {
            let (lo, hi) = PARAMETER_GRENZEN[i];
            let span = hi - lo;
            // Scale gradient into normalized [0, 1] parameter coordinates so Adam steps uniformly.
            let g_norm = grad[i] * span;
            m[i] = ADAM_BETA1 * m[i] + (1.0 - ADAM_BETA1) * g_norm;
            v[i] = ADAM_BETA2 * v[i] + (1.0 - ADAM_BETA2) * g_norm * g_norm;
            let m_hat = m[i] / b1_korr;
            let v_hat = v[i] / b2_korr;
            let delta = lr * m_hat / (v_hat.sqrt() + ADAM_EPS);
            w[i] = (w[i] - delta * span).clamp(lo, hi);
        }

        projiziere(&mut w);

        let Some((obj, bce)) = zielwert(&sauber, &w, lambda) else {
            break;
        };
        if obj < best_obj {
            best_obj = obj;
            best_bce = bce;
            best_w = w;
        }
    }

    if ist_gueltig(&best_w) && best_obj < start_obj && best_bce < verlust_vorher {
        OptimierErgebnis {
            w: best_w,
            optimiert: true,
            reviews_genutzt,
            verlust_vorher,
            verlust_nachher: best_bce,
        }
    } else {
        fallback_ergebnis(reviews_genutzt, verlust_vorher)
    }
}

/// Computes the mean binary cross-entropy and count of scorable reviews for given parameters `w`.
/// Returns `None` if there are no scorable reviews or if evaluation produces a non-finite value.
pub fn log_loss(verlaeufe: &[KartenVerlauf], w: &[f64; 21]) -> Option<(f64, usize)> {
    let sauber = bereinige_verlaeufe(verlaeufe);
    log_loss_bereinigt(&sauber, w)
}

fn fallback_ergebnis(reviews_genutzt: usize, verlust_vorher: f64) -> OptimierErgebnis {
    OptimierErgebnis {
        w: W,
        optimiert: false,
        reviews_genutzt,
        verlust_vorher,
        verlust_nachher: verlust_vorher,
    }
}

fn ist_note_gueltig(note: u8) -> bool {
    (AGAIN..=EASY).contains(&note)
}

/// Keeps only valid reviews per card and drops cards that contribute zero scorable reviews.
fn bereinige_verlaeufe(verlaeufe: &[KartenVerlauf]) -> Vec<Vec<(f64, u8)>> {
    let mut sauber = Vec::new();
    for verlauf in verlaeufe {
        let mut schritte: Vec<(f64, u8)> = Vec::new();
        let mut zaehlbar = false;
        for r in &verlauf.reviews {
            if !ist_note_gueltig(r.note) {
                continue;
            }
            if schritte.is_empty() {
                schritte.push((0.0, r.note));
            } else if r.abstand_tage.is_finite() && r.abstand_tage >= 0.0 {
                if r.abstand_tage > 0.0 {
                    zaehlbar = true;
                }
                schritte.push((r.abstand_tage, r.note));
            }
        }
        if zaehlbar {
            sauber.push(schritte);
        }
    }
    sauber
}

fn log_loss_bereinigt(sauber: &[Vec<(f64, u8)>], w: &[f64; 21]) -> Option<(f64, usize)> {
    if !w.iter().all(|v| v.is_finite()) {
        return None;
    }
    let mut summe = 0.0_f64;
    let mut anzahl = 0_usize;

    for schritte in sauber {
        let mut iter = schritte.iter();
        let Some(&(_, erste_note)) = iter.next() else {
            continue;
        };
        let mut g = erste_mit_w(erste_note, w);
        if !g.stabilitaet.is_finite() || !g.schwierigkeit.is_finite() {
            return None;
        }

        for &(tage, note) in iter {
            if tage > 0.0 {
                let r = abrufbarkeit_f64_mit_w(tage, g.stabilitaet, w);
                if !r.is_finite() {
                    return None;
                }
                let p = r.clamp(PROB_EPS, 1.0 - PROB_EPS);
                let y = if note == AGAIN { 0.0 } else { 1.0 };
                summe += -(y * p.ln() + (1.0 - y) * (1.0 - p).ln());
                anzahl = anzahl.saturating_add(1);
            }
            g = weiter_f64_mit_w(g, tage, note, w);
            if !g.stabilitaet.is_finite() || !g.schwierigkeit.is_finite() {
                return None;
            }
        }
    }

    if anzahl == 0 || !summe.is_finite() {
        return None;
    }
    Some((summe / anzahl as f64, anzahl))
}

fn zielwert(sauber: &[Vec<(f64, u8)>], w: &[f64; 21], lambda: f64) -> Option<(f64, f64)> {
    let (bce, _) = log_loss_bereinigt(sauber, w)?;
    let mut reg = 0.0_f64;
    for i in 0..21 {
        let span = PARAMETER_GRENZEN[i].1 - PARAMETER_GRENZEN[i].0;
        let diff = (w[i] - W[i]) / span;
        reg += diff * diff;
    }
    let obj = bce + lambda * reg;
    if obj.is_finite() {
        Some((obj, bce))
    } else {
        None
    }
}

fn projiziere(w: &mut [f64; 21]) {
    for i in 0..21 {
        let (lo, hi) = PARAMETER_GRENZEN[i];
        w[i] = w[i].clamp(lo, hi);
    }
    // Initial stabilities should remain non-decreasing from AGAIN to EASY.
    w[1] = w[1].max(w[0]);
    w[2] = w[2].max(w[1]);
    w[3] = w[3].max(w[2]);
}

fn ist_gueltig(w: &[f64; 21]) -> bool {
    w.iter()
        .zip(PARAMETER_GRENZEN)
        .all(|(&val, (lo, hi))| val.is_finite() && (lo..=hi).contains(&val))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsrs::{GOOD, HARD};

    /// Deterministic PRNG for generating synthetic review histories in tests.
    struct SplitMix64(u64);

    impl SplitMix64 {
        fn neu(seed: u64) -> Self {
            Self(seed)
        }

        fn next_u64(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^ (z >> 31)
        }

        fn einheits_f64(&mut self) -> f64 {
            (self.next_u64() >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
        }
    }

    fn generiere_logs(
        wahre_w: &[f64; 21],
        karten: usize,
        schritte_pro_karte: usize,
        seed: u64,
    ) -> Vec<KartenVerlauf> {
        let mut rng = SplitMix64::neu(seed);
        let abstaende = [1.0, 2.0, 4.0, 7.0, 14.0, 30.0, 60.0];
        let mut out = Vec::with_capacity(karten);

        for k in 0..karten {
            let start_note = match k % 4 {
                0 => AGAIN,
                1 => HARD,
                2 => GOOD,
                _ => EASY,
            };
            let mut g = erste_mit_w(start_note, wahre_w);
            let mut reviews = vec![OptimierReview {
                abstand_tage: 0.0,
                note: start_note,
            }];

            for s in 0..schritte_pro_karte {
                let abstand = abstaende[(k + s) % abstaende.len()];
                let r = abrufbarkeit_f64_mit_w(abstand, g.stabilitaet, wahre_w);
                let note = if rng.einheits_f64() < r {
                    if s % 5 == 0 {
                        HARD
                    } else if s % 7 == 0 {
                        EASY
                    } else {
                        GOOD
                    }
                } else {
                    AGAIN
                };
                g = weiter_f64_mit_w(g, abstand, note, wahre_w);
                reviews.push(OptimierReview {
                    abstand_tage: abstand,
                    note,
                });
            }
            out.push(KartenVerlauf { reviews });
        }
        out
    }

    #[test]
    fn default_parameters_lie_within_bounds() {
        assert!(ist_gueltig(&W));
    }

    #[test]
    fn too_few_reviews_fall_back_to_default_parameters() {
        let verlaeufe: Vec<KartenVerlauf> = (0..10)
            .map(|_| KartenVerlauf {
                reviews: vec![
                    OptimierReview {
                        abstand_tage: 0.0,
                        note: GOOD,
                    },
                    OptimierReview {
                        abstand_tage: 5.0,
                        note: AGAIN,
                    },
                    OptimierReview {
                        abstand_tage: 10.0,
                        note: AGAIN,
                    },
                ],
            })
            .collect();

        let erg = optimiere_parameter(&verlaeufe);
        assert!(!erg.optimiert);
        assert_eq!(erg.reviews_genutzt, 20);
        assert_eq!(erg.w, W);
        assert_eq!(erg.verlust_nachher, erg.verlust_vorher);
        assert!(erg.verlust_vorher > 0.0);
    }

    #[test]
    fn stronger_memory_logs_reduce_log_loss_and_stay_within_bounds() {
        let mut stark_w = W;
        // Much higher initial stabilities and faster stability growth.
        stark_w[0] = 1.5;
        stark_w[1] = 4.0;
        stark_w[2] = 10.0;
        stark_w[3] = 25.0;
        stark_w[8] = 3.0;
        stark_w[20] = 0.12;

        let logs = generiere_logs(&stark_w, 40, 5, 0x1234_5678);
        let erg = optimiere_parameter(&logs);

        assert!(
            erg.optimiert,
            "expected optimizer to improve on strong-memory logs"
        );
        assert_eq!(erg.reviews_genutzt, 200);
        assert!(
            erg.verlust_nachher < erg.verlust_vorher * 0.95,
            "expected meaningful loss reduction: before={} after={}",
            erg.verlust_vorher,
            erg.verlust_nachher
        );
        assert!(ist_gueltig(&erg.w));
        assert!(erg.w[0] <= erg.w[1] && erg.w[1] <= erg.w[2] && erg.w[2] <= erg.w[3]);
    }

    #[test]
    fn weaker_memory_logs_reduce_log_loss_and_stay_within_bounds() {
        let mut schwach_w = W;
        // Much shorter initial stabilities and steeper forgetting curve.
        schwach_w[0] = 0.05;
        schwach_w[1] = 0.25;
        schwach_w[2] = 0.5;
        schwach_w[3] = 1.5;
        schwach_w[8] = 0.6;
        schwach_w[20] = 0.55;

        let logs = generiere_logs(&schwach_w, 40, 5, 0x9abc_def0);
        let erg = optimiere_parameter(&logs);

        assert!(
            erg.optimiert,
            "expected optimizer to improve on weak-memory logs"
        );
        assert_eq!(erg.reviews_genutzt, 200);
        assert!(
            erg.verlust_nachher < erg.verlust_vorher * 0.90,
            "expected meaningful loss reduction: before={} after={}",
            erg.verlust_vorher,
            erg.verlust_nachher
        );
        assert!(ist_gueltig(&erg.w));
        assert!(erg.w[0] <= erg.w[1] && erg.w[1] <= erg.w[2] && erg.w[2] <= erg.w[3]);
    }

    #[test]
    fn optimization_is_bit_identical_across_repeated_runs() {
        let mut ziel_w = W;
        ziel_w[2] = 0.6;
        ziel_w[8] = 0.8;
        let logs = generiere_logs(&ziel_w, 30, 4, 0xdead_beef);

        let a = optimiere_parameter(&logs);
        let b = optimiere_parameter(&logs);
        assert!(a.optimiert);
        assert_eq!(a, b);
        for (wa, wb) in a.w.iter().zip(b.w.iter()) {
            assert_eq!(wa.to_bits(), wb.to_bits());
        }
    }

    #[test]
    fn edge_cases_empty_invalid_and_same_day_reviews_do_not_panic() {
        // Empty input.
        let leer = optimiere_parameter(&[]);
        assert!(!leer.optimiert);
        assert_eq!(leer.reviews_genutzt, 0);
        assert_eq!(leer.w, W);
        assert_eq!(leer.verlust_vorher, 0.0);
        assert_eq!(leer.verlust_nachher, 0.0);
        assert_eq!(log_loss(&[], &W), None);

        // Single review per card, invalid grades, zero/negative/NaN/infinite elapsed days.
        let kaputt = vec![
            KartenVerlauf {
                reviews: vec![OptimierReview {
                    abstand_tage: 5.0,
                    note: GOOD,
                }],
            },
            KartenVerlauf {
                reviews: vec![
                    OptimierReview {
                        abstand_tage: 0.0,
                        note: 0,
                    },
                    OptimierReview {
                        abstand_tage: 3.0,
                        note: 5,
                    },
                    OptimierReview {
                        abstand_tage: 4.0,
                        note: 255,
                    },
                ],
            },
            KartenVerlauf {
                reviews: vec![
                    OptimierReview {
                        abstand_tage: f64::NAN,
                        note: GOOD,
                    },
                    OptimierReview {
                        abstand_tage: 0.0,
                        note: GOOD,
                    },
                    OptimierReview {
                        abstand_tage: -2.0,
                        note: AGAIN,
                    },
                    OptimierReview {
                        abstand_tage: f64::NAN,
                        note: GOOD,
                    },
                    OptimierReview {
                        abstand_tage: f64::INFINITY,
                        note: GOOD,
                    },
                    OptimierReview {
                        abstand_tage: f64::NEG_INFINITY,
                        note: HARD,
                    },
                ],
            },
        ];
        let erg = optimiere_parameter(&kaputt);
        assert!(!erg.optimiert);
        assert_eq!(erg.reviews_genutzt, 0);
        assert_eq!(erg.w, W);

        // Same-day reviews are replayed for state without being counted as scorable reviews.
        let gemischt = vec![KartenVerlauf {
            reviews: vec![
                OptimierReview {
                    abstand_tage: 0.0,
                    note: AGAIN,
                },
                OptimierReview {
                    abstand_tage: 0.0,
                    note: GOOD,
                },
                OptimierReview {
                    abstand_tage: 2.0,
                    note: GOOD,
                },
            ],
        }];
        let (verlust, anzahl) = log_loss(&gemischt, &W).unwrap();
        assert_eq!(anzahl, 1);
        assert!(verlust.is_finite() && verlust > 0.0);

        // Zero max_schritte and non-finite regularization fall back cleanly.
        let konfig_null = OptimierKonfig {
            min_reviews: 1,
            regularisierung: f64::NAN,
            max_schritte: 0,
        };
        let erg_null = optimiere_parameter_mit(&gemischt, &konfig_null);
        assert!(!erg_null.optimiert);
        assert_eq!(erg_null.w, W);

        // Non-finite parameter vector returns None from log_loss.
        let mut w_nan = W;
        w_nan[0] = f64::NAN;
        assert_eq!(log_loss(&gemischt, &w_nan), None);
    }
}
