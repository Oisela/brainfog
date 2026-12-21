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

fn init_schwierigkeit_mit_w(note: u8, w: &[f64; 21]) -> f64 {
    let note = note.clamp(AGAIN, EASY);
    w[4] - (f64::from(note - 1) * w[5]).exp() + 1.0
}

/// State after the first review of a card using custom FSRS-6 parameters `w`. `note` is 1 to 4
/// (out-of-range values are clamped to `1..=4`).
pub fn erste_mit_w(note: u8, w: &[f64; 21]) -> Gedaechtnis {
    let note = note.clamp(AGAIN, EASY);
    Gedaechtnis {
        stabilitaet: w[usize::from(note - 1)].clamp(S_MIN, S_MAX),
        schwierigkeit: init_schwierigkeit_mit_w(note, w).clamp(1.0, 10.0),
    }
}

/// State after the first review of a card. `note` is 1 to 4.
pub fn erste(note: u8) -> Gedaechtnis {
    erste_mit_w(note, &W)
}

fn naechste_schwierigkeit_mit_w(d: f64, note: u8, w: &[f64; 21]) -> f64 {
    let delta = -w[6] * (f64::from(note) - 3.0);
    let gedaempft = d + delta * (10.0 - d) / 9.0;
    (w[7] * init_schwierigkeit_mit_w(EASY, w) + (1.0 - w[7]) * gedaempft).clamp(1.0, 10.0)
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
    (g.stabilitaet * (1.0 + zuwachs)).clamp(S_MIN, S_MAX)
}

fn nach_vergessen_mit_w(g: Gedaechtnis, r: f64, w: &[f64; 21]) -> f64 {
    let neu = w[11]
        * g.schwierigkeit.powf(-w[12])
        * ((g.stabilitaet + 1.0).powf(w[13]) - 1.0)
        * ((1.0 - r) * w[14]).exp();
    let hoechstens = g.stabilitaet / (w[17] * w[18]).exp();
    hoechstens.min(neu.clamp(S_MIN, S_MAX)).max(S_MIN)
}

/// A second review on the same calendar day: the long-term formulas do not hold for it.
fn am_selben_tag_mit_w(s: f64, note: u8, w: &[f64; 21]) -> f64 {
    let faktor = s.powf(-w[19]) * (w[17] * (f64::from(note) - 3.0 + w[18])).exp();
    let faktor = if note >= HARD {
        faktor.max(1.0)
    } else {
        faktor
    };
    (s * faktor).clamp(S_MIN, S_MAX)
}

pub(crate) fn weiter_f64_mit_w(g: Gedaechtnis, tage: f64, note: u8, w: &[f64; 21]) -> Gedaechtnis {
    let r = abrufbarkeit_f64_mit_w(tage, g.stabilitaet, w);
    let stabilitaet = if tage <= 0.0 {
        am_selben_tag_mit_w(g.stabilitaet, note, w)
    } else if note == AGAIN {
        nach_vergessen_mit_w(g, r, w)
    } else {
        nach_erfolg_mit_w(g, r, note, w)
    };
    Gedaechtnis {
        stabilitaet,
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
    0.9_f64.powf(-1.0 / w[20]) - 1.0
}

pub(crate) fn abrufbarkeit_f64_mit_w(tage: f64, stabilitaet: f64, w: &[f64; 21]) -> f64 {
    let t = tage.max(0.0);
    (1.0 + kurvenfaktor_mit_w(w) * t / stabilitaet).powf(-w[20])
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
    let tage = stabilitaet / kurvenfaktor_mit_w(w) * (ziel.powf(-1.0 / w[20]) - 1.0);
    (tage.round() as i64).clamp(1, 36_500)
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
        Stand {
            gedaechtnis: erste(note),
            letzter: tag,
            note,
        }
    }

    /// State after a review on `tag`; a day before the last one counts as the same day.
    pub fn weiter(self, tag: NaiveDate, note: u8) -> Stand {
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
            .unwrap_or(self.letzter)
    }
}

/// One review per calendar day with the worst grade of the day, so the order of the logs and
/// ten answers in one evening do not matter.
pub fn tag_dazu(tage: &mut BTreeMap<NaiveDate, u8>, tag: NaiveDate, note: u8) {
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
}
