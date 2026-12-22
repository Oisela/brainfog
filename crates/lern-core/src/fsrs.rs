//! The FSRS-6 memory model with its published default parameters.
//!
//! Hand-written instead of a crate on purpose: `fsrs` (the trainer) pulls in a machine learning
//! stack that does not belong on Android, and the small schedulers carry a learning-step state
//! machine. This app needs only the pure step "state + elapsed days + grade → state", because the
//! state is replayed from `reviews/` on every read (FORMAT.md, rule 7). A changed target
//! retention then acts at once, without touching a single stored value.
//!
//! The expected values in the tests were computed with ts-fsrs 5.4.2 (MIT, FSRS-6) and pinned
//! here, so a change of this code cannot go unnoticed.

use std::collections::BTreeMap;

use chrono::{Days, NaiveDate};

pub mod last;
pub mod optimierer;

pub use last::{
    last_vergleich, simuliere_last, LastEingabe, LastErgebnis, MAX_TAGE,
    STANDARD_SEKUNDEN_PRO_REVIEW, STANDARD_ZIELE, ZIEL_MAX, ZIEL_MIN, ZIEL_STANDARD,
};
pub use optimierer::{
    log_loss, optimiere_parameter, optimiere_parameter_mit, KartenVerlauf, OptimierErgebnis,
    OptimierKonfig, OptimierReview, MIN_REVIEWS, PARAMETER_GRENZEN, STANDARD_REGULARISIERUNG,
    STANDARD_SCHRITTE,
};

/// FSRS-6 default parameters `w0` to `w20`.
pub const W: [f64; 21] = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835,
    0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

const S_MIN: f64 = 0.001;
const S_MAX: f64 = 36_500.0;
const D_MIN: f64 = 1.0;
const D_MAX: f64 = 10.0;
const D_STANDARD: f64 = 5.0;
const MAX_INTERVALL_TAGE: i64 = 36_500;

pub const AGAIN: u8 = 1;
pub const HARD: u8 = 2;
pub const GOOD: u8 = 3;
pub const EASY: u8 = 4;

/// Memory state of one card.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Gedaechtnis {
    /// Days until the probability of recall falls to 90 %.
    pub stabilitaet: f64,
    /// 1 (easy) to 10 (hard).
    pub schwierigkeit: f64,
}

fn bereinige_stabilitaet(s: f64) -> f64 {
    if s.is_finite() {
        s.clamp(S_MIN, S_MAX)
    } else if s.is_infinite() && s.is_sign_positive() {
        S_MAX
    } else {
        S_MIN
    }
}

fn bereinige_schwierigkeit(d: f64) -> f64 {
    if d.is_finite() {
        d.clamp(D_MIN, D_MAX)
    } else if d.is_infinite() && d.is_sign_positive() {
        D_MAX
    } else if d.is_infinite() && d.is_sign_negative() {
        D_MIN
    } else {
        D_STANDARD
    }
}

fn bereinige_gedaechtnis(g: Gedaechtnis) -> Gedaechtnis {
    Gedaechtnis {
        stabilitaet: bereinige_stabilitaet(g.stabilitaet),
        schwierigkeit: bereinige_schwierigkeit(g.schwierigkeit),
    }
}

fn bereinige_tage(tage: f64) -> f64 {
    if tage.is_finite() {
        tage.max(0.0)
    } else if tage.is_infinite() && tage.is_sign_positive() {
        f64::INFINITY
    } else {
        0.0
    }
}

fn w20_sicher(w: &[f64; 21]) -> f64 {
    if w[20].is_finite() && w[20] > 0.0 {
        w[20]
    } else {
        W[20]
    }
}

fn init_schwierigkeit_mit_w(note: u8, w: &[f64; 21]) -> f64 {
    let note = note.clamp(AGAIN, EASY);
    w[4] - (f64::from(note - 1) * w[5]).exp() + 1.0
}

/// State after the first review of a card using custom FSRS-6 parameters `w`. `note` is 1 to 4
/// (out-of-range values are clamped to `1..=4`).
pub fn erste_mit_w(note: u8, w: &[f64; 21]) -> Gedaechtnis {
    let note = note.clamp(AGAIN, EASY);
    Gedaechtnis {
        stabilitaet: bereinige_stabilitaet(w[usize::from(note - 1)]),
        schwierigkeit: bereinige_schwierigkeit(init_schwierigkeit_mit_w(note, w)),
    }
}

/// State after the first review of a card. `note` is 1 to 4.
pub fn erste(note: u8) -> Gedaechtnis {
    erste_mit_w(note, &W)
}

fn naechste_schwierigkeit_mit_w(d: f64, note: u8, w: &[f64; 21]) -> f64 {
    let d = bereinige_schwierigkeit(d);
    let note = note.clamp(AGAIN, EASY);
    let delta = -w[6] * (f64::from(note) - 3.0);
    let gedaempft = d + delta * (10.0 - d) / 9.0;
    bereinige_schwierigkeit(w[7] * init_schwierigkeit_mit_w(EASY, w) + (1.0 - w[7]) * gedaempft)
}

fn nach_erfolg_mit_w(g: Gedaechtnis, r: f64, note: u8, w: &[f64; 21]) -> f64 {
    let strafe = if note == HARD { w[15] } else { 1.0 };
    let bonus = if note == EASY { w[16] } else { 1.0 };
    let zuwachs = w[8].exp()
        * (11.0 - g.schwierigkeit)
        * g.stabilitaet.powf(-w[9])
        * (((1.0 - r) * w[10]).exp() - 1.0)
        * strafe
        * bonus;
    bereinige_stabilitaet(g.stabilitaet * (1.0 + zuwachs))
}

fn nach_vergessen_mit_w(g: Gedaechtnis, r: f64, w: &[f64; 21]) -> f64 {
    let neu = bereinige_stabilitaet(
        w[11]
            * g.schwierigkeit.powf(-w[12])
            * ((g.stabilitaet + 1.0).powf(w[13]) - 1.0)
            * ((1.0 - r) * w[14]).exp(),
    );
    let hoechstens = bereinige_stabilitaet(g.stabilitaet / (w[17] * w[18]).exp());
    hoechstens.min(neu).max(S_MIN)
}

/// A second review on the same calendar day: the long-term formulas do not hold for it.
fn am_selben_tag_mit_w(s: f64, note: u8, w: &[f64; 21]) -> f64 {
    let faktor = s.powf(-w[19]) * (w[17] * (f64::from(note) - 3.0 + w[18])).exp();
    let faktor = if note >= HARD {
        faktor.max(1.0)
    } else {
        faktor
    };
    bereinige_stabilitaet(s * faktor)
}

pub(crate) fn weiter_f64_mit_w(g: Gedaechtnis, tage: f64, note: u8, w: &[f64; 21]) -> Gedaechtnis {
    let g = bereinige_gedaechtnis(g);
    let tage = bereinige_tage(tage);
    let note = note.clamp(AGAIN, EASY);
    let r = abrufbarkeit_f64_mit_w(tage, g.stabilitaet, w);
    let stabilitaet = if tage <= 0.0 {
        am_selben_tag_mit_w(g.stabilitaet, note, w)
    } else if note == AGAIN {
        nach_vergessen_mit_w(g, r, w)
    } else {
        nach_erfolg_mit_w(g, r, note, w)
    };
    Gedaechtnis {
        stabilitaet: bereinige_stabilitaet(stabilitaet),
        schwierigkeit: naechste_schwierigkeit_mit_w(g.schwierigkeit, note, w),
    }
}

/// State after a further review, `tage` calendar days after the last one, using custom `w`.
/// `note` is 1 to 4.
pub fn weiter_mit_w(g: Gedaechtnis, tage: i64, note: u8, w: &[f64; 21]) -> Gedaechtnis {
    weiter_f64_mit_w(g, tage.max(0) as f64, note, w)
}

/// State after a further review, `tage` calendar days after the last one. `note` is 1 to 4.
pub fn weiter(g: Gedaechtnis, tage: i64, note: u8) -> Gedaechtnis {
    weiter_mit_w(g, tage, note, &W)
}

/// Factor of the forgetting curve: it makes the curve pass 90 % at `t = S`.
fn kurvenfaktor_mit_w(w: &[f64; 21]) -> f64 {
    0.9_f64.powf(-1.0 / w20_sicher(w)) - 1.0
}

pub(crate) fn abrufbarkeit_f64_mit_w(tage: f64, stabilitaet: f64, w: &[f64; 21]) -> f64 {
    let t = bereinige_tage(tage);
    if t == 0.0 {
        return 1.0;
    }
    if t.is_infinite() {
        return 0.0;
    }
    let s = bereinige_stabilitaet(stabilitaet);
    let w20 = w20_sicher(w);
    let r = (1.0 + kurvenfaktor_mit_w(w) * t / s).powf(-w20);
    if r.is_finite() {
        r.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Probability of recall `tage` days after the last review using custom FSRS-6 parameters `w`.
pub fn abrufbarkeit_mit_w(tage: i64, stabilitaet: f64, w: &[f64; 21]) -> f64 {
    abrufbarkeit_f64_mit_w(tage.max(0) as f64, stabilitaet, w)
}

/// Probability of recall `tage` days after the last review.
pub fn abrufbarkeit(tage: i64, stabilitaet: f64) -> f64 {
    abrufbarkeit_mit_w(tage, stabilitaet, &W)
}

/// Days until the probability of recall falls to `ziel` using custom `w`; at least 1, whole days.
pub fn intervall_tage_mit_w(stabilitaet: f64, ziel: f64, w: &[f64; 21]) -> i64 {
    let s = bereinige_stabilitaet(stabilitaet);
    let z = if ziel.is_finite() {
        ziel
    } else {
        ZIEL_STANDARD
    };
    if z <= 0.0 {
        return MAX_INTERVALL_TAGE;
    }
    if z >= 1.0 {
        return 1;
    }
    let w20 = w20_sicher(w);
    let tage = s / kurvenfaktor_mit_w(w) * (z.powf(-1.0 / w20) - 1.0);
    if !tage.is_finite() {
        return if tage.is_infinite() && tage.is_sign_positive() {
            MAX_INTERVALL_TAGE
        } else {
            1
        };
    }
    (tage.round() as i64).clamp(1, MAX_INTERVALL_TAGE)
}

/// Days until the probability of recall falls to `ziel`; at least 1, whole days.
pub fn intervall_tage(stabilitaet: f64, ziel: f64) -> i64 {
    intervall_tage_mit_w(stabilitaet, ziel, &W)
}

/// FSRS state of a topic or a task, replayed from its days (`docs/format/lernstand.md`, "FSRS
/// für Themen und Aufgaben"). Cards keep their own state in `karten`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stand {
    pub gedaechtnis: Gedaechtnis,
    /// Calendar day of the last review.
    pub letzter: NaiveDate,
    /// Grade of that day.
    pub note: u8,
}

impl Stand {
    /// State after the first review.
    pub fn neu(tag: NaiveDate, note: u8) -> Stand {
        let note = note.clamp(AGAIN, EASY);
        Stand {
            gedaechtnis: erste(note),
            letzter: tag,
            note,
        }
    }

    /// State after a review on `tag`; a day before the last one counts as the same day.
    pub fn weiter(self, tag: NaiveDate, note: u8) -> Stand {
        let note = note.clamp(AGAIN, EASY);
        let tage = (tag - self.letzter).num_days().max(0);
        Stand {
            gedaechtnis: weiter(self.gedaechtnis, tage, note),
            letzter: self.letzter.max(tag),
            note,
        }
    }

    /// Probability of recall on `heute`.
    pub fn abrufbarkeit(&self, heute: NaiveDate) -> f64 {
        abrufbarkeit(
            (heute - self.letzter).num_days(),
            self.gedaechtnis.stabilitaet,
        )
    }

    /// The day it is due at this target retention; after "again" the next day.
    pub fn faellig_am(&self, ziel: f64) -> NaiveDate {
        let tage = if self.note == AGAIN {
            1
        } else {
            intervall_tage(self.gedaechtnis.stabilitaet, ziel)
        };
        self.letzter
            .checked_add_days(Days::new(tage.unsigned_abs()))
            .unwrap_or(NaiveDate::MAX)
    }
}

/// One review per calendar day with the worst grade of the day, so the order of the logs and
/// ten answers in one evening do not matter.
pub fn tag_dazu(tage: &mut BTreeMap<NaiveDate, u8>, tag: NaiveDate, note: u8) {
    let note = note.clamp(AGAIN, EASY);
    let n = tage.entry(tag).or_insert(note);
    *n = (*n).min(note);
}

/// The state as of `heute` from one grade per day; later days do not count yet.
pub fn stand_aus_tagen(tage: &BTreeMap<NaiveDate, u8>, heute: NaiveDate) -> Option<Stand> {
    tage.range(..=heute).fold(None, |s, (&tag, &note)| {
        Some(match s {
            Some(s) => s.weiter(tag, note),
            None => Stand::neu(tag, note),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folge(schritte: &[(i64, u8)]) -> Vec<Gedaechtnis> {
        let mut out: Vec<Gedaechtnis> = Vec::new();
        for &(tage, note) in schritte {
            let g = match out.last() {
                Some(alt) => weiter(*alt, tage, note),
                None => erste(note),
            };
            out.push(g);
        }
        out
    }

    fn pruefe(schritte: &[(i64, u8, f64, f64)]) {
        let eingabe: Vec<_> = schritte.iter().map(|s| (s.0, s.1)).collect();
        for (g, s) in folge(&eingabe).iter().zip(schritte) {
            assert!(
                (g.stabilitaet - s.2).abs() < 1e-5,
                "{s:?}: S = {}",
                g.stabilitaet
            );
            assert!(
                (g.schwierigkeit - s.3).abs() < 1e-5,
                "{s:?}: D = {}",
                g.schwierigkeit
            );
        }
    }

    #[test]
    fn all_good_matches_the_reference() {
        pruefe(&[
            (0, 3, 2.3065, 2.11810397),
            (3, 3, 13.82690327, 2.11121424),
            (7, 3, 39.17497685, 2.1043314),
            (18, 3, 94.96347617, 2.09745544),
            (45, 3, 214.7603745, 2.09058635),
        ]);
    }

    #[test]
    fn mixed_grades_with_same_day_reviews_match_the_reference() {
        pruefe(&[
            (0, 1, 0.212, 6.4133),
            (0, 3, 0.24668919, 6.40211507),
            (1, 3, 2.02147724, 6.39094132),
            (3, 2, 5.53498925, 7.58936704),
            (5, 1, 0.97452909, 9.19286971),
            (0, 3, 1.02569742, 9.17890521),
            (2, 3, 2.58053538, 9.16495467),
            (6, 4, 9.59738528, 8.8711498),
        ]);
    }

    #[test]
    fn easy_and_hard_match_the_reference() {
        pruefe(&[
            (0, 4, 8.2956, 1.0),
            (20, 2, 41.46289325, 4.01060897),
            (40, 3, 123.27170116, 4.00182673),
        ]);
        pruefe(&[
            (0, 2, 1.2931, 5.11217071),
            (1, 2, 3.24941173, 6.74045952),
            (2, 2, 5.80614858, 7.8213935),
        ]);
    }

    #[test]
    fn forgetting_curve_matches_the_reference() {
        for (tage, s, r) in [
            (1, 1.0, 0.9),
            (10, 10.0, 0.9),
            (30, 10.0, 0.8093881),
            (3, 7.5, 0.95026375),
        ] {
            assert!((abrufbarkeit(tage, s) - r).abs() < 1e-6, "{tage} {s}");
        }
        assert_eq!(abrufbarkeit(0, 5.0), 1.0);
    }

    #[test]
    fn intervals_match_the_reference_and_shrink_with_a_higher_target() {
        for (s, bei_90, bei_92) in [
            (1.0, 1, 1),
            (3.17, 3, 2),
            (10.0, 10, 7),
            (21.84, 22, 16),
            (100.0, 100, 73),
        ] {
            assert_eq!(intervall_tage(s, 0.90), bei_90, "{s}");
            assert_eq!(intervall_tage(s, 0.92), bei_92, "{s}");
        }
    }

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn days_keep_the_worst_grade_and_replay_like_single_reviews() {
        let mut tage = BTreeMap::new();
        tag_dazu(&mut tage, d("2026-11-03"), GOOD);
        tag_dazu(&mut tage, d("2026-11-01"), GOOD);
        tag_dazu(&mut tage, d("2026-11-03"), AGAIN);
        tag_dazu(&mut tage, d("2026-11-03"), HARD);
        assert_eq!(tage[&d("2026-11-03")], AGAIN);
        let s = stand_aus_tagen(&tage, d("2026-11-10")).unwrap();
        let g = weiter(erste(GOOD), 2, AGAIN);
        assert_eq!(s.gedaechtnis, g);
        assert_eq!((s.letzter, s.note), (d("2026-11-03"), AGAIN));
        // Later days do not count yet, and without a day there is no state.
        assert_eq!(
            stand_aus_tagen(&tage, d("2026-11-02")),
            Some(Stand::neu(d("2026-11-01"), GOOD))
        );
        assert_eq!(stand_aus_tagen(&tage, d("2026-10-31")), None);
    }

    #[test]
    fn due_day_follows_the_target_and_again_comes_back_the_next_day() {
        let s = Stand::neu(d("2026-11-01"), GOOD);
        // S = 2.3065: 2 days at 0.90, 1 at 0.95 (intervall_tage rounds and keeps 1 at least).
        assert_eq!(s.faellig_am(0.90), d("2026-11-03"));
        assert_eq!(s.faellig_am(0.95), d("2026-11-02"));
        let lang = s
            .weiter(d("2026-11-04"), GOOD)
            .weiter(d("2026-11-20"), GOOD);
        assert!(lang.faellig_am(0.80) > lang.faellig_am(0.95));
        // Even a long-held topic: after "again" it is due the next day, not after a lapse interval.
        let vergessen = lang.weiter(d("2026-12-30"), AGAIN);
        assert!(vergessen.gedaechtnis.stabilitaet > 1.0);
        assert_eq!(vergessen.faellig_am(0.90), d("2026-12-31"));
    }

    #[test]
    fn recall_falls_with_time_and_a_late_clock_counts_as_the_same_day() {
        let s = Stand::neu(d("2026-11-01"), GOOD);
        assert_eq!(s.abrufbarkeit(d("2026-11-01")), 1.0);
        assert!((s.abrufbarkeit(d("2026-11-03")) - abrufbarkeit(2, 2.3065)).abs() < 1e-12);
        assert!(s.abrufbarkeit(d("2026-11-30")) < s.abrufbarkeit(d("2026-11-03")));
        let frueher = s.weiter(d("2026-10-31"), GOOD);
        assert_eq!(frueher.letzter, d("2026-11-01"));
        assert_eq!(frueher.gedaechtnis, weiter(erste(GOOD), 0, GOOD));
    }

    #[test]
    fn out_of_range_grades_in_erste_mit_w_clamp_without_panicking() {
        assert_eq!(erste_mit_w(0, &W), erste_mit_w(AGAIN, &W));
        assert_eq!(erste_mit_w(5, &W), erste_mit_w(EASY, &W));
        assert_eq!(erste_mit_w(255, &W), erste_mit_w(EASY, &W));
    }

    #[test]
    fn non_finite_and_out_of_range_inputs_never_produce_nan_or_infinity() {
        let boese_werte = [
            f64::NAN,
            f64::INFINITY,
            f64::NEG_INFINITY,
            0.0,
            -0.0,
            -10.0,
            1e300,
        ];

        for s in boese_werte {
            for t in boese_werte {
                let r = abrufbarkeit_f64_mit_w(t, s, &W);
                assert!(
                    r.is_finite() && (0.0..=1.0).contains(&r),
                    "abrufbarkeit({t}, {s}) = {r}"
                );
            }
            for z in boese_werte {
                let iv = intervall_tage(s, z);
                assert!(
                    (1..=MAX_INTERVALL_TAGE).contains(&iv),
                    "intervall_tage({s}, {z}) = {iv}"
                );
            }
            for d_val in boese_werte {
                let g = Gedaechtnis {
                    stabilitaet: s,
                    schwierigkeit: d_val,
                };
                for note in [0, AGAIN, HARD, GOOD, EASY, 5, 255] {
                    for t in boese_werte {
                        let neu = weiter_f64_mit_w(g, t, note, &W);
                        assert!(
                            neu.stabilitaet.is_finite()
                                && (S_MIN..=S_MAX).contains(&neu.stabilitaet),
                            "weiter({g:?}, {t}, {note}) -> S={}",
                            neu.stabilitaet
                        );
                        assert!(
                            neu.schwierigkeit.is_finite()
                                && (D_MIN..=D_MAX).contains(&neu.schwierigkeit),
                            "weiter({g:?}, {t}, {note}) -> D={}",
                            neu.schwierigkeit
                        );
                    }
                }
            }
        }

        // Corrupted custom parameters (including NaN / 0 / negative w[20]) stay finite.
        let mut w_kaputt = W;
        w_kaputt[0] = f64::NAN;
        w_kaputt[4] = f64::INFINITY;
        w_kaputt[5] = f64::NAN;
        w_kaputt[20] = 0.0;
        let g = erste_mit_w(AGAIN, &w_kaputt);
        assert!(g.stabilitaet.is_finite() && (S_MIN..=S_MAX).contains(&g.stabilitaet));
        assert!(g.schwierigkeit.is_finite() && (D_MIN..=D_MAX).contains(&g.schwierigkeit));
        assert!((0.0..=1.0).contains(&abrufbarkeit_mit_w(5, g.stabilitaet, &w_kaputt)));
        assert!((1..=MAX_INTERVALL_TAGE).contains(&intervall_tage_mit_w(
            g.stabilitaet,
            0.90,
            &w_kaputt
        )));
    }

    #[test]
    fn clock_skew_and_extreme_dates_never_panic_or_overflow() {
        let g = erste(GOOD);
        for neg in [-1, -30, i64::MIN] {
            assert_eq!(abrufbarkeit(neg, g.stabilitaet), 1.0);
            assert_eq!(weiter(g, neg, GOOD), weiter(g, 0, GOOD));
        }

        // Date near NaiveDate::MAX must not panic on faellig_am.
        let spaet = Stand {
            gedaechtnis: Gedaechtnis {
                stabilitaet: S_MAX,
                schwierigkeit: 1.0,
            },
            letzter: NaiveDate::MAX,
            note: GOOD,
        };
        assert_eq!(spaet.faellig_am(0.90), NaiveDate::MAX);
        assert_eq!(spaet.abrufbarkeit(d("2026-11-01")), 1.0);

        // Out-of-range grades in Stand and tag_dazu clamp cleanly.
        let mut tage = BTreeMap::new();
        tag_dazu(&mut tage, d("2026-11-01"), 0);
        tag_dazu(&mut tage, d("2026-11-02"), 99);
        assert_eq!(tage[&d("2026-11-01")], AGAIN);
        assert_eq!(tage[&d("2026-11-02")], EASY);
    }

    #[test]
    fn over_one_thousand_consecutive_reviews_stay_finite_and_bounded() {
        let mut g = erste(EASY);
        for i in 0..1_200 {
            let note = match i % 20 {
                19 => AGAIN,
                10 => HARD,
                0 => EASY,
                _ => GOOD,
            };
            let iv = intervall_tage(g.stabilitaet, 0.90);
            assert!((1..=MAX_INTERVALL_TAGE).contains(&iv));
            g = weiter(g, iv, note);
            assert!(g.stabilitaet.is_finite() && (S_MIN..=S_MAX).contains(&g.stabilitaet));
            assert!(g.schwierigkeit.is_finite() && (D_MIN..=D_MAX).contains(&g.schwierigkeit));
        }

        // 1200 pure EASY reviews cap cleanly at S_MAX without infinity or overflow.
        let mut nur_easy = erste(EASY);
        for _ in 0..1_200 {
            let iv = intervall_tage(nur_easy.stabilitaet, 0.90);
            assert!((1..=MAX_INTERVALL_TAGE).contains(&iv));
            nur_easy = weiter(nur_easy, iv, EASY);
            assert!(
                nur_easy.stabilitaet.is_finite() && (S_MIN..=S_MAX).contains(&nur_easy.stabilitaet)
            );
            assert!(
                nur_easy.schwierigkeit.is_finite()
                    && (D_MIN..=D_MAX).contains(&nur_easy.schwierigkeit)
            );
        }
        assert_eq!(nur_easy.stabilitaet, S_MAX);
        assert_eq!(
            intervall_tage(nur_easy.stabilitaet, 0.90),
            MAX_INTERVALL_TAGE
        );
    }
}
