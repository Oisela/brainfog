//! Delayed, weighted A/B effectiveness signal, pending queue, Top-3 tile routing via
//! deterministic Beta(2, 2) Thompson Sampling over a small context grid, and G1 guardrail.
//!
//! Everything here is derived deterministically from log observations — no derived state is
//! stored (Rule 7 of `docs/FORMAT.md`). A/B preference is hard-capped at 20 % of the signal
//! and can never promote a tile on its own or override an objective G1 score below baseline.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use super::lernstand::Koennen;
use crate::steuerung::Hakt;

/// Weight of 7-day retention in the effectiveness signal (45 %).
pub const GEWICHT_RETENTION_7T: f64 = 0.45;
/// Weight of hint-free transfer in the effectiveness signal (35 %).
pub const GEWICHT_TRANSFER: f64 = 0.35;
/// Maximum weight of A/B preference in the effectiveness signal (20 %, hard cap).
pub const GEWICHT_AB: f64 = 0.20;

/// Conservative prior `Beta(2, 2)` for Thompson Sampling.
pub const BETA_PRIOR_ALPHA: f64 = 2.0;
pub const BETA_PRIOR_BETA: f64 = 2.0;

/// Maximum number of tiles returned by Top-3 routing (2x exploitation + 1x exploration).
pub const TOP_KACHELN: usize = 3;
const EXPLOITATION_PLAETZE: usize = 2;

/// Coarse learning activity kind in the context grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LernArt {
    #[default]
    Theorie,
    Uebung,
    Wiederholung,
}

/// Coarse mastery level in the context grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum KoennenStufe {
    #[default]
    Neu,
    Mittel,
    Sicher,
}

impl From<Koennen> for KoennenStufe {
    fn from(k: Koennen) -> Self {
        match k {
            Koennen::Kaum => Self::Neu,
            Koennen::Wackelig => Self::Mittel,
            Koennen::Sitzt => Self::Sicher,
        }
    }
}

/// Coarse error/trouble category in the context grid, matching [`Hakt`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HaktArt {
    #[default]
    Keins,
    Fluechtigkeit,
    Verstaendnis,
}

impl From<Hakt> for HaktArt {
    fn from(h: Hakt) -> Self {
        match h {
            Hakt::Verstaendnis => Self::Verstaendnis,
            Hakt::Fluechtigkeit => Self::Fluechtigkeit,
            Hakt::Offen => Self::Keins,
        }
    }
}

impl From<Option<Hakt>> for HaktArt {
    fn from(h: Option<Hakt>) -> Self {
        h.map_or(Self::Keins, Self::from)
    }
}

/// Small discrete context grid `(art, koennen, hakt)` (3 x 3 x 3 = 27 cells).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
pub struct KontextRaster {
    pub art: LernArt,
    pub koennen: KoennenStufe,
    pub hakt: HaktArt,
}

/// Raw components of one tile effectiveness signal.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
pub struct WirkungsSignal {
    /// 7-day retention in `[0.0, 1.0]`, if measured.
    pub retention_7t: Option<f64>,
    /// Hint-free transfer in `[0.0, 1.0]`, if measured.
    pub transfer: Option<f64>,
    /// Optional immediate A/B preference in `[0.0, 1.0]` (never exceeds 20 % weight).
    pub ab_praeferenz: Option<f64>,
}

/// Clamps finite values into `[0.0, 1.0]`; `NaN` and `Inf` are discarded as `None`.
fn bereinige_anteil(wert: Option<f64>) -> Option<f64> {
    wert.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0))
}

/// Pure objective G1 score from 7-day retention (45/80) and hint-free transfer (35/80).
/// Returns `None` when neither objective metric is present and finite.
pub fn berechne_objektiv(signal: &WirkungsSignal) -> Option<f64> {
    let r = bereinige_anteil(signal.retention_7t);
    let t = bereinige_anteil(signal.transfer);
    match (r, t) {
        (Some(r), Some(t)) => {
            Some((GEWICHT_RETENTION_7T * r + GEWICHT_TRANSFER * t) / (1.0 - GEWICHT_AB))
        }
        (Some(r), None) => Some(r),
        (None, Some(t)) => Some(t),
        (None, None) => None,
    }
}

/// Weighted effectiveness score in `[0.0, 1.0]`.
///
/// Returns `None` if no delayed objective feedback (`retention_7t` or `transfer`) is present,
/// so pure A/B clicks never update the posterior. When both objective metrics and A/B are
/// present, this equals `0.45 * retention_7t + 0.35 * transfer + 0.20 * ab_praeferenz`.
/// When only one objective metric is present, A/B still stays hard-capped at `GEWICHT_AB` (20 %).
pub fn berechne_wirkung(signal: &WirkungsSignal) -> Option<f64> {
    let objektiv = berechne_objektiv(signal)?;
    let ergebnis = match bereinige_anteil(signal.ab_praeferenz) {
        Some(ab) => (1.0 - GEWICHT_AB) * objektiv + GEWICHT_AB * ab,
        None => objektiv,
    };
    Some(ergebnis.clamp(0.0, 1.0))
}

/// One log observation replayed in chronological order to build [`RoutingStand`].
#[derive(Debug, Clone, PartialEq, Serialize)]
pub enum RoutingLogEintrag {
    /// A tile was shown in a context, optionally with an immediate A/B preference click.
    /// Remains in `pending` until delayed objective feedback arrives for `ereignis_id`.
    Einsatz {
        ereignis_id: String,
        kachel_id: String,
        kontext: KontextRaster,
        ab_praeferenz: Option<f64>,
    },
    /// Delayed objective feedback (7-day retention and/or hint-free transfer) for `ereignis_id`.
    Wirkung {
        ereignis_id: String,
        retention_7t: Option<f64>,
        transfer: Option<f64>,
    },
}

/// A tile usage waiting in the pending queue for delayed retention/transfer feedback.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PendingEintrag {
    pub ereignis_id: String,
    pub kachel_id: String,
    pub kontext: KontextRaster,
    pub ab_praeferenz: Option<f64>,
}

/// Conjugate Beta posterior for one `(KontextRaster, kachel_id)` pair.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct BetaPosterior {
    pub alpha: f64,
    pub beta: f64,
}

impl Default for BetaPosterior {
    fn default() -> Self {
        Self::prior()
    }
}

impl BetaPosterior {
    /// Conservative `Beta(2, 2)` prior.
    pub fn prior() -> Self {
        Self {
            alpha: BETA_PRIOR_ALPHA,
            beta: BETA_PRIOR_BETA,
        }
    }

    /// Posterior mean `alpha / (alpha + beta)`.
    pub fn mittelwert(&self) -> f64 {
        let summe = self.alpha + self.beta;
        if !summe.is_finite() || summe <= 0.0 {
            return 0.5;
        }
        (self.alpha / summe).clamp(0.0, 1.0)
    }

    /// Fractional Beta-Bernoulli update for a bounded score in `[0.0, 1.0]`.
    pub fn aktualisiere(&mut self, wirkung: f64) {
        let Some(w) = bereinige_anteil(Some(wirkung)) else {
            return;
        };
        self.alpha += w;
        self.beta += 1.0 - w;
    }
}

/// Derived statistics for one `(KontextRaster, kachel_id)` cell.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
pub struct KachelStatistik {
    pub posterior: BetaPosterior,
    /// Sum of pure objective G1 scores (7-day retention / transfer without A/B).
    pub g1_summe: f64,
    /// Number of resolved delayed-feedback observations.
    pub g1_anzahl: u32,
}

impl KachelStatistik {
    /// Mean objective G1 score across resolved observations, or `None` if none exist yet.
    pub fn g1_mittel(&self) -> Option<f64> {
        if self.g1_anzahl == 0 || !self.g1_summe.is_finite() {
            return None;
        }
        Some((self.g1_summe / f64::from(self.g1_anzahl)).clamp(0.0, 1.0))
    }
}

/// Full routing state deterministically derived from logs (never persisted).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct RoutingStand {
    /// Tile usages still waiting for delayed retention/transfer feedback, keyed by `ereignis_id`.
    pub pending: BTreeMap<String, PendingEintrag>,
    /// Per `(kontext, kachel_id)` posterior and G1 statistics.
    pub statistiken: BTreeMap<(KontextRaster, String), KachelStatistik>,
}

impl RoutingStand {
    /// Looks up derived statistics for `(kontext, kachel_id)`.
    pub fn statistik(&self, kontext: KontextRaster, kachel_id: &str) -> Option<&KachelStatistik> {
        // BTreeMap lookup without cloning `kachel_id` requires owned key; small strings keep
        // this trivial and clear.
        self.statistiken.get(&(kontext, kachel_id.to_string()))
    }
}

/// Replays log observations deterministically into pending queue and Beta posteriors.
pub fn verarbeite_logs(logs: &[RoutingLogEintrag]) -> RoutingStand {
    let mut stand = RoutingStand::default();
    for eintrag in logs {
        match eintrag {
            RoutingLogEintrag::Einsatz {
                ereignis_id,
                kachel_id,
                kontext,
                ab_praeferenz,
            } => {
                if ereignis_id.is_empty() || kachel_id.is_empty() {
                    continue;
                }
                let ab = bereinige_anteil(*ab_praeferenz);
                stand
                    .pending
                    .entry(ereignis_id.clone())
                    .and_modify(|p| {
                        if ab.is_some() {
                            p.ab_praeferenz = ab;
                        }
                    })
                    .or_insert_with(|| PendingEintrag {
                        ereignis_id: ereignis_id.clone(),
                        kachel_id: kachel_id.clone(),
                        kontext: *kontext,
                        ab_praeferenz: ab,
                    });
            }
            RoutingLogEintrag::Wirkung {
                ereignis_id,
                retention_7t,
                transfer,
            } => {
                let Some(wartend) = stand.pending.get(ereignis_id) else {
                    continue;
                };
                let signal = WirkungsSignal {
                    retention_7t: *retention_7t,
                    transfer: *transfer,
                    ab_praeferenz: wartend.ab_praeferenz,
                };
                let (Some(objektiv), Some(wirkung)) =
                    (berechne_objektiv(&signal), berechne_wirkung(&signal))
                else {
                    continue;
                };
                let erledigt = stand.pending.remove(ereignis_id).expect("checked above");
                let stat = stand
                    .statistiken
                    .entry((erledigt.kontext, erledigt.kachel_id))
                    .or_default();
                stat.posterior.aktualisiere(wirkung);
                stat.g1_summe += objektiv;
                stat.g1_anzahl = stat.g1_anzahl.saturating_add(1);
            }
        }
    }
    stand
}

/// Outcome of the G1 guardrail check.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum G1Urteil {
    /// No delayed objective measurement yet (prior only: may explore, must not promote).
    KeineDaten,
    /// Measured objective G1 score meets or exceeds baseline.
    Freigegeben,
    /// Measured objective G1 score is below baseline: blocked from promotion.
    Blockiert,
}

/// Evaluates the G1 guardrail: a tile with measured objective score below `baseline` is
/// blocked regardless of A/B preference. Non-finite `baseline` fails closed (`Blockiert`).
pub fn g1_pruefen(g1_wert: Option<f64>, baseline: f64) -> G1Urteil {
    if !baseline.is_finite() {
        return G1Urteil::Blockiert;
    }
    let Some(wert) = bereinige_anteil(g1_wert) else {
        return G1Urteil::KeineDaten;
    };
    if wert >= baseline.clamp(0.0, 1.0) {
        G1Urteil::Freigegeben
    } else {
        G1Urteil::Blockiert
    }
}

/// Returns `true` only if the tile has measured objective G1 >= `baseline`.
pub fn darf_befoerdern(stat: Option<&KachelStatistik>, baseline: f64) -> bool {
    matches!(
        g1_pruefen(stat.and_then(KachelStatistik::g1_mittel), baseline),
        G1Urteil::Freigegeben
    )
}

/// Why a tile was picked in Top-3 routing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RoutingGrund {
    Exploitation,
    Exploration,
}

/// One selected tile in the Top-3 routing output.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RoutingAuswahl {
    pub kachel_id: String,
    pub grund: RoutingGrund,
    pub sample: f64,
    pub g1_urteil: G1Urteil,
}

/// Selects up to 3 unique tiles for `kontext` using deterministic `Beta(2, 2)` Thompson
/// Sampling: 2x Exploitation (highest Beta samples among G1-eligible tiles) + 1x Exploration
/// (uniform deterministic pick among the remaining G1-eligible tiles).
///
/// Tiles blocked by the G1 guardrail (`g1_mittel < baseline`) are excluded so they can never
/// be promoted or beat an eligible tile.
pub fn waehle_top3(
    stand: &RoutingStand,
    kontext: KontextRaster,
    kandidaten: &[&str],
    baseline: f64,
    seed: u64,
) -> Vec<RoutingAuswahl> {
    let mut gesehen = BTreeSet::new();
    let mut eindeutig: Vec<&str> = Vec::new();
    for &id in kandidaten {
        if !id.is_empty() && gesehen.insert(id) {
            eindeutig.push(id);
        }
    }
    if eindeutig.is_empty() {
        return Vec::new();
    }

    let mut rng = SplitMix64(seed);
    let mut erlaubt: Vec<(&str, f64, G1Urteil)> = Vec::new();
    for id in eindeutig {
        let stat = stand.statistik(kontext, id);
        let urteil = g1_pruefen(stat.and_then(KachelStatistik::g1_mittel), baseline);
        if urteil == G1Urteil::Blockiert {
            continue;
        }
        let posterior = stat.map_or_else(BetaPosterior::prior, |s| s.posterior);
        let sample = beta_sample(&mut rng, posterior.alpha, posterior.beta);
        erlaubt.push((id, sample, urteil));
    }
    if erlaubt.is_empty() {
        return Vec::new();
    }

    // Sort descending by sampled Beta score, deterministic tie-break by `kachel_id`.
    erlaubt.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(b.0)));

    let mut auswahl = Vec::with_capacity(TOP_KACHELN.min(erlaubt.len()));
    let exploit_anzahl = EXPLOITATION_PLAETZE.min(erlaubt.len());
    for &(id, sample, urteil) in &erlaubt[..exploit_anzahl] {
        auswahl.push(RoutingAuswahl {
            kachel_id: id.to_string(),
            grund: RoutingGrund::Exploitation,
            sample,
            g1_urteil: urteil,
        });
    }

    let rest = &erlaubt[exploit_anzahl..];
    if !rest.is_empty() && auswahl.len() < TOP_KACHELN {
        let idx = (rng.next_u64() as usize) % rest.len();
        let (id, sample, urteil) = rest[idx];
        auswahl.push(RoutingAuswahl {
            kachel_id: id.to_string(),
            grund: RoutingGrund::Exploration,
            sample,
            g1_urteil: urteil,
        });
    }

    auswahl
}

/// Small deterministic PRNG (SplitMix64) so Thompson Sampling needs no external `rand` crate.
struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Uniform value strictly inside `(0.0, 1.0)` (safe for `ln()`).
    fn next_open01(&mut self) -> f64 {
        let bits = self.next_u64() >> 11;
        ((bits as f64) + 0.5) / ((1u64 << 53) as f64)
    }

    /// Standard normal `N(0, 1)` via Box-Muller transform.
    fn next_normal(&mut self) -> f64 {
        let u1 = self.next_open01();
        let u2 = self.next_open01();
        (-2.0 * u1.ln()).sqrt() * (std::f64::consts::TAU * u2).cos()
    }
}

/// Marsaglia-Tsang Gamma(shape, 1) sampler, bounded and NaN/Inf-safe.
fn gamma_sample(rng: &mut SplitMix64, shape: f64) -> f64 {
    if !shape.is_finite() || shape <= 0.0 {
        return 0.0;
    }
    if shape < 1.0 {
        return gamma_sample(rng, shape + 1.0) * rng.next_open01().powf(1.0 / shape);
    }
    let d = shape - 1.0 / 3.0;
    let c = 1.0 / (9.0 * d).sqrt();
    for _ in 0..1024 {
        let x = rng.next_normal();
        let v = 1.0 + c * x;
        if v <= 0.0 {
            continue;
        }
        let v3 = v * v * v;
        let u = rng.next_open01();
        if u < 1.0 - 0.0331 * x.powi(4) || u.ln() < 0.5 * x * x + d * (1.0 - v3 + v3.ln()) {
            return d * v3;
        }
    }
    shape
}

/// Draws a deterministic sample from `Beta(alpha, beta)` in `[0.0, 1.0]`.
fn beta_sample(rng: &mut SplitMix64, alpha: f64, beta: f64) -> f64 {
    if !alpha.is_finite() || !beta.is_finite() || alpha <= 0.0 || beta <= 0.0 {
        return 0.5;
    }
    let x = gamma_sample(rng, alpha);
    let y = gamma_sample(rng, beta);
    let summe = x + y;
    if !summe.is_finite() || summe <= 0.0 {
        return (alpha / (alpha + beta)).clamp(0.0, 1.0);
    }
    (x / summe).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kontext_theorie_neu() -> KontextRaster {
        KontextRaster {
            art: LernArt::Theorie,
            koennen: KoennenStufe::Neu,
            hakt: HaktArt::Verstaendnis,
        }
    }

    #[test]
    fn gewichte_und_ab_deckel_hoechstens_20_prozent() {
        let voll = WirkungsSignal {
            retention_7t: Some(0.8),
            transfer: Some(0.6),
            ab_praeferenz: Some(1.0),
        };
        let erwartet = 0.45 * 0.8 + 0.35 * 0.6 + 0.20 * 1.0;
        let w = berechne_wirkung(&voll).unwrap();
        assert!((w - erwartet).abs() < 1e-12);

        // Pure A/B click without delayed objective feedback must return None.
        let nur_ab = WirkungsSignal {
            retention_7t: None,
            transfer: None,
            ab_praeferenz: Some(1.0),
        };
        assert_eq!(berechne_wirkung(&nur_ab), None);
        assert_eq!(berechne_objektiv(&nur_ab), None);

        // With only one objective metric at 0.0 and A/B at 1.0, A/B is still capped at <= 20 %.
        let nur_ret_und_ab = WirkungsSignal {
            retention_7t: Some(0.0),
            transfer: None,
            ab_praeferenz: Some(1.0),
        };
        let teil = berechne_wirkung(&nur_ret_und_ab).unwrap();
        assert!((teil - GEWICHT_AB).abs() < 1e-12);
        assert!(teil <= GEWICHT_AB + 1e-12);
    }

    #[test]
    fn pending_queue_verzoegertes_feedback() {
        let ctx = kontext_theorie_neu();
        let nur_einsatz = vec![RoutingLogEintrag::Einsatz {
            ereignis_id: "ev-1".into(),
            kachel_id: "kachel-a".into(),
            kontext: ctx,
            ab_praeferenz: Some(1.0),
        }];

        let stand1 = verarbeite_logs(&nur_einsatz);
        assert_eq!(stand1.pending.len(), 1);
        assert!(stand1.pending.contains_key("ev-1"));
        // Posterior must not exist / remain at Beta(2, 2) prior.
        assert!(stand1.statistik(ctx, "kachel-a").is_none());
        assert!(!darf_befoerdern(stand1.statistik(ctx, "kachel-a"), 0.5));

        let mut mit_wirkung = nur_einsatz;
        mit_wirkung.push(RoutingLogEintrag::Wirkung {
            ereignis_id: "ev-1".into(),
            retention_7t: Some(0.8),
            transfer: Some(0.6),
        });

        let stand2 = verarbeite_logs(&mit_wirkung);
        assert!(stand2.pending.is_empty());
        let stat = stand2.statistik(ctx, "kachel-a").unwrap();
        let erwartet_w = 0.45 * 0.8 + 0.35 * 0.6 + 0.20 * 1.0;
        assert!((stat.posterior.alpha - (BETA_PRIOR_ALPHA + erwartet_w)).abs() < 1e-12);
        assert!((stat.posterior.beta - (BETA_PRIOR_BETA + (1.0 - erwartet_w))).abs() < 1e-12);
        assert_eq!(stat.g1_anzahl, 1);
        assert!(darf_befoerdern(Some(stat), 0.5));
    }

    #[test]
    fn wohlfuehl_falle_g1_blockiert_ab_liebling() {
        let ctx = kontext_theorie_neu();
        let mut logs = Vec::new();
        for i in 0..10 {
            // Template A: 100 % A/B preference, but poor 7-day retention & transfer (< 0.5 baseline).
            logs.push(RoutingLogEintrag::Einsatz {
                ereignis_id: format!("a-{i}"),
                kachel_id: "vorlage-a".into(),
                kontext: ctx,
                ab_praeferenz: Some(1.0),
            });
            logs.push(RoutingLogEintrag::Wirkung {
                ereignis_id: format!("a-{i}"),
                retention_7t: Some(0.2),
                transfer: Some(0.2),
            });

            // Template B: 0 % A/B preference, but strong 7-day retention & transfer (>= 0.5 baseline).
            logs.push(RoutingLogEintrag::Einsatz {
                ereignis_id: format!("b-{i}"),
                kachel_id: "vorlage-b".into(),
                kontext: ctx,
                ab_praeferenz: Some(0.0),
            });
            logs.push(RoutingLogEintrag::Wirkung {
                ereignis_id: format!("b-{i}"),
                retention_7t: Some(0.9),
                transfer: Some(0.85),
            });
        }

        let stand = verarbeite_logs(&logs);
        let baseline = 0.5;
        let stat_a = stand.statistik(ctx, "vorlage-a");
        let stat_b = stand.statistik(ctx, "vorlage-b");

        assert_eq!(
            g1_pruefen(stat_a.and_then(KachelStatistik::g1_mittel), baseline),
            G1Urteil::Blockiert
        );
        assert_eq!(
            g1_pruefen(stat_b.and_then(KachelStatistik::g1_mittel), baseline),
            G1Urteil::Freigegeben
        );
        assert!(!darf_befoerdern(stat_a, baseline));
        assert!(darf_befoerdern(stat_b, baseline));

        // Across many seeds, blocked template A must never appear or beat B.
        for seed in 0..50u64 {
            let top = waehle_top3(
                &stand,
                ctx,
                &["vorlage-a", "vorlage-b", "vorlage-c", "vorlage-d"],
                baseline,
                seed,
            );
            assert_eq!(top.len(), 3);
            assert!(
                top.iter().all(|a| a.kachel_id != "vorlage-a"),
                "blocked template A must never be selected"
            );
            assert!(
                top.iter().any(|a| a.kachel_id == "vorlage-b"),
                "high-retention template B should be selected"
            );
        }

        // Even with only A and B as candidates, A is blocked and never beats B.
        let nur_ab = waehle_top3(&stand, ctx, &["vorlage-a", "vorlage-b"], baseline, 42);
        assert_eq!(nur_ab.len(), 1);
        assert_eq!(nur_ab[0].kachel_id, "vorlage-b");
    }

    #[test]
    fn top3_routing_deterministisch_eindeutig_und_kontextsensitiv() {
        let ctx1 = kontext_theorie_neu();
        let ctx2 = KontextRaster {
            art: LernArt::Uebung,
            koennen: KoennenStufe::Sicher,
            hakt: HaktArt::Fluechtigkeit,
        };
        let mut logs = Vec::new();
        for i in 0..15 {
            logs.push(RoutingLogEintrag::Einsatz {
                ereignis_id: format!("c1-{i}"),
                kachel_id: "k1".into(),
                kontext: ctx1,
                ab_praeferenz: Some(0.8),
            });
            logs.push(RoutingLogEintrag::Wirkung {
                ereignis_id: format!("c1-{i}"),
                retention_7t: Some(0.95),
                transfer: Some(0.9),
            });
        }
        let stand = verarbeite_logs(&logs);
        let kandidaten = ["k1", "k2", "k3", "k4", "k5", "k1"];

        let lauf1 = waehle_top3(&stand, ctx1, &kandidaten, 0.5, 1337);
        let lauf2 = waehle_top3(&stand, ctx1, &kandidaten, 0.5, 1337);
        assert_eq!(lauf1, lauf2, "same seed must be 100 % deterministic");
        assert_eq!(lauf1.len(), 3);

        let eindeutige_ids: BTreeSet<&str> = lauf1.iter().map(|a| a.kachel_id.as_str()).collect();
        assert_eq!(eindeutige_ids.len(), 3);
        assert_eq!(lauf1[0].grund, RoutingGrund::Exploitation);
        assert_eq!(lauf1[1].grund, RoutingGrund::Exploitation);
        assert_eq!(lauf1[2].grund, RoutingGrund::Exploration);

        // Context isolation: ctx2 has no observations for k1 yet, so it stays at Beta(2, 2).
        assert!(stand.statistik(ctx2, "k1").is_none());
        let lauf_ctx2 = waehle_top3(&stand, ctx2, &kandidaten, 0.5, 1337);
        assert_eq!(lauf_ctx2.len(), 3);
        assert!(lauf_ctx2
            .iter()
            .all(|a| a.g1_urteil == G1Urteil::KeineDaten));
    }

    #[test]
    fn randfaelle_leer_wenige_und_nan_inf() {
        let ctx = kontext_theorie_neu();
        let leer = verarbeite_logs(&[]);
        assert!(leer.pending.is_empty());
        assert!(leer.statistiken.is_empty());
        assert!(waehle_top3(&leer, ctx, &[], 0.5, 1).is_empty());

        let eins = waehle_top3(&leer, ctx, &["k1"], 0.5, 1);
        assert_eq!(eins.len(), 1);
        assert_eq!(eins[0].grund, RoutingGrund::Exploitation);

        let zwei = waehle_top3(&leer, ctx, &["k1", "k2"], 0.5, 1);
        assert_eq!(zwei.len(), 2);
        assert_eq!(zwei[0].grund, RoutingGrund::Exploitation);
        assert_eq!(zwei[1].grund, RoutingGrund::Exploitation);

        // NaN / Inf / out-of-range inputs are safely ignored or clamped.
        let logs = vec![
            RoutingLogEintrag::Einsatz {
                ereignis_id: "nan-1".into(),
                kachel_id: "k-nan".into(),
                kontext: ctx,
                ab_praeferenz: Some(f64::NAN),
            },
            RoutingLogEintrag::Wirkung {
                ereignis_id: "nan-1".into(),
                retention_7t: Some(f64::INFINITY),
                transfer: Some(f64::NAN),
            },
            RoutingLogEintrag::Einsatz {
                ereignis_id: "clamp-1".into(),
                kachel_id: "k-clamp".into(),
                kontext: ctx,
                ab_praeferenz: Some(5.0),
            },
            RoutingLogEintrag::Wirkung {
                ereignis_id: "clamp-1".into(),
                retention_7t: Some(-2.0),
                transfer: Some(3.0),
            },
        ];
        let stand = verarbeite_logs(&logs);
        // Invalid Wirkung keeps nan-1 pending without corrupting posteriors.
        assert!(stand.pending.contains_key("nan-1"));
        assert!(stand.statistik(ctx, "k-nan").is_none());

        // Clamped values resolve cleanly to finite numbers in [0, 1].
        let stat = stand.statistik(ctx, "k-clamp").unwrap();
        assert!(stat.posterior.alpha.is_finite());
        assert!(stat.posterior.beta.is_finite());
        let erwartet_w = 0.45 * 0.0 + 0.35 * 1.0 + 0.20 * 1.0;
        assert!((stat.posterior.alpha - (BETA_PRIOR_ALPHA + erwartet_w)).abs() < 1e-12);
        assert!((stat.posterior.beta - (BETA_PRIOR_BETA + (1.0 - erwartet_w))).abs() < 1e-12);

        // Non-finite baseline fails closed.
        assert_eq!(g1_pruefen(Some(1.0), f64::NAN), G1Urteil::Blockiert);
        assert!(!darf_befoerdern(Some(stat), f64::INFINITY));
    }

    #[test]
    fn from_koennen_und_hakt_mapping() {
        assert_eq!(KoennenStufe::from(Koennen::Kaum), KoennenStufe::Neu);
        assert_eq!(KoennenStufe::from(Koennen::Wackelig), KoennenStufe::Mittel);
        assert_eq!(KoennenStufe::from(Koennen::Sitzt), KoennenStufe::Sicher);

        assert_eq!(HaktArt::from(Hakt::Offen), HaktArt::Keins);
        assert_eq!(HaktArt::from(Hakt::Fluechtigkeit), HaktArt::Fluechtigkeit);
        assert_eq!(HaktArt::from(Hakt::Verstaendnis), HaktArt::Verstaendnis);
        assert_eq!(HaktArt::from(None), HaktArt::Keins);
    }
}
