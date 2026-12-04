//! Comparing two expressions at random points (`docs/FORMAT.md`, "Zufallspunkte"):
//! every symbol uniform in [0.5, 3], fixed seed, relative tolerance 1e-6. A point
//! is valid where the *expected* expression is defined; if the input is undefined
//! at a valid point, it is wrong (it misses part of the domain).

use std::collections::BTreeMap;

use super::ausdruck::Expr;

/// Fixed seed: the same input must always get the same verdict.
const SEED: u64 = 0x4c45_524e_5052_5546;
const LO: f64 = 0.5;
const HI: f64 = 3.0;
/// More than the minimum when available, so an accidental match is practically
/// impossible.
const ZIEL_PUNKTE: usize = 20;
/// FORMAT.md: 5 valid points within at most 100 draws.
const MIN_PUNKTE: usize = 5;
const MAX_VERSUCHE: usize = 100;
const REL_TOL: f64 = 1e-6;
/// Values below this fraction of the largest expected value count as zero
/// (cancellation leaves ~1e-16, not 0). Relative to the scale, because answers
/// like `1.6e-19*U` are tiny in SI and a fixed bound would accept `0`.
const NULL_REL: f64 = 1e-12;
/// A value counts as "almost 0" for `pruefe_punkte` if it is this small compared
/// with the size of its own terms (`x - x`, `ln(x/x)`).
const AUSLOESCHUNG: f64 = 1e-9;

/// SplitMix64: tiny, well-distributed, and no dependency.
struct Zufall(u64);

impl Zufall {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in [0, 1).
    fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// Deterministic sequence of points over `symbole` (in the given order).
fn punkte(symbole: &[String]) -> impl Iterator<Item = BTreeMap<String, f64>> + '_ {
    let mut rng = Zufall(SEED);
    (0..MAX_VERSUCHE).map(move |_| {
        symbole
            .iter()
            .map(|s| (s.clone(), LO + (HI - LO) * rng.next_f64()))
            .collect()
    })
}

fn close(a: f64, b: f64, abs_tol: f64) -> bool {
    (a - b).abs() <= REL_TOL * a.abs().max(b.abs()) + abs_tol
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Vergleich {
    Gleich,
    /// input = faktor × expected at every point.
    Faktor(f64),
    Verschieden,
    /// The input is undefined where the expected expression is defined.
    NichtDefiniert,
    /// The expected expression has fewer than [`MIN_PUNKTE`] valid points.
    ZuWenigPunkte,
    /// The expected expression is 0 at every point; no comparison is possible.
    ErwartetNull,
}

/// For `pruefe_erwartet`: the expected expression has at least [`MIN_PUNKTE`]
/// valid points and is not (almost) 0 at all of them.
pub fn pruefe_punkte(e: &Expr, symbole: &[String]) -> Result<(), String> {
    let gueltig: Vec<_> = punkte(symbole)
        .filter(|p| e.eval(p).is_finite())
        .take(ZIEL_PUNKTE)
        .collect();
    if gueltig.len() < MIN_PUNKTE {
        return Err(format!(
            "Der Ausdruck ist an weniger als {MIN_PUNKTE} von {MAX_VERSUCHE} Zufallspunkten definiert (Symbole in [0,5; 3])."
        ));
    }
    let null = gueltig
        .iter()
        .all(|p| e.eval(p).abs() <= AUSLOESCHUNG * e.groesse(p));
    if null {
        return Err("Der Ausdruck ist an allen Zufallspunkten 0.".into());
    }
    Ok(())
}

pub fn vergleiche(erwartet: &Expr, eingabe: &Expr, symbole: &[String]) -> Vergleich {
    let paare: Vec<(f64, f64)> = punkte(symbole)
        .map(|p| (erwartet.eval(&p), eingabe.eval(&p)))
        .filter(|(a, _)| a.is_finite())
        .take(ZIEL_PUNKTE)
        .collect();
    if paare.len() < MIN_PUNKTE {
        return Vergleich::ZuWenigPunkte;
    }
    if paare.iter().any(|(_, b)| !b.is_finite()) {
        return Vergleich::NichtDefiniert;
    }
    let skala = paare.iter().map(|(a, _)| a.abs()).fold(0.0, f64::max);
    if skala == 0.0 {
        return Vergleich::ErwartetNull;
    }
    let abs_tol = NULL_REL * skala;
    let close = |a: f64, b: f64| close(a, b, abs_tol);
    if paare.iter().all(|&(a, b)| close(a, b)) {
        return Vergleich::Gleich;
    }
    // A constant quotient input/expected ≠ 1 is a factor or sign error.
    let mut faktor: Option<f64> = None;
    for &(a, b) in &paare {
        if a.abs() <= abs_tol {
            if b.abs() <= abs_tol {
                continue;
            }
            return Vergleich::Verschieden;
        }
        let q = b / a;
        match faktor {
            None => faktor = Some(q),
            Some(f) if close(f, q) => {}
            Some(_) => return Vergleich::Verschieden,
        }
    }
    match faktor {
        Some(f) if f != 0.0 && f.is_finite() => Vergleich::Faktor(f),
        _ => Vergleich::Verschieden,
    }
}

#[cfg(test)]
// 3.14 and 3.1416 are learner approximations of π on purpose.
#[allow(clippy::approx_constant)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn expr(text: &str, symbole: &[&str]) -> Expr {
        let s: BTreeSet<String> = symbole.iter().map(|s| s.to_string()).collect();
        super::super::ausdruck::parse(text, &s).unwrap()
    }

    fn genug_definiert(e: &Expr, symbole: &[String]) -> bool {
        pruefe_punkte(e, symbole).is_ok()
    }

    fn vergleich(a: &str, b: &str, symbole: &[&str]) -> Vergleich {
        let list: Vec<String> = symbole.iter().map(|s| s.to_string()).collect();
        vergleiche(&expr(a, symbole), &expr(b, symbole), &list)
    }

    #[test]
    fn random_numbers_are_deterministic_and_in_range() {
        let s = vec!["x".to_string(), "y".to_string()];
        let a: Vec<_> = punkte(&s).take(50).collect();
        let b: Vec<_> = punkte(&s).take(50).collect();
        assert_eq!(a, b);
        assert!(a
            .iter()
            .flat_map(|p| p.values())
            .all(|v| (LO..HI).contains(v)));
        // Not all equal.
        assert_ne!(a[0]["x"], a[1]["x"]);
    }

    #[test]
    fn equal_factor_different() {
        assert_eq!(vergleich("x*y", "y*x", &["x", "y"]), Vergleich::Gleich);
        assert_eq!(vergleich("x", "-x", &["x"]), Vergleich::Faktor(-1.0));
        match vergleich("x", "3.14 x", &["x"]) {
            Vergleich::Faktor(f) => assert!((f - 3.14).abs() < 1e-12),
            v => panic!("{v:?}"),
        }
        assert_eq!(vergleich("x", "x + 1", &["x"]), Vergleich::Verschieden);
        assert_eq!(vergleich("x", "0", &["x"]), Vergleich::Verschieden);
        assert_eq!(vergleich("x", "x^2", &["x"]), Vergleich::Verschieden);
    }

    #[test]
    fn pi_versus_its_approximation_is_a_factor() {
        match vergleich("pi x", "3.14 x", &["x"]) {
            Vergleich::Faktor(f) => assert!((f - 3.14 / std::f64::consts::PI).abs() < 1e-12),
            v => panic!("{v:?}"),
        }
    }

    #[test]
    fn undefined_points_are_discarded() {
        // ln(x - 2) only exists for x > 2: a fifth of the range.
        assert_eq!(vergleich("ln(x-2)", "ln(x-2)", &["x"]), Vergleich::Gleich);
        assert_eq!(
            vergleich("sqrt(1-x)", "sqrt(1-x)", &["x"]),
            Vergleich::Gleich
        );
        assert_eq!(
            vergleich("acos(x)", "pi/2 - asin(x)", &["x"]),
            Vergleich::Gleich
        );
        assert_eq!(
            vergleich("sqrt(x-2)", "sqrt(1-x)", &["x"]),
            Vergleich::NichtDefiniert
        );
        // The input may not lose part of the expected domain …
        assert_eq!(
            vergleich("abs(x-1)", "sqrt(x-1)^2", &["x"]),
            Vergleich::NichtDefiniert
        );
        // … but may be defined on more of it.
        assert_eq!(vergleich("sqrt(x-1)^2", "x-1", &["x"]), Vergleich::Gleich);
        assert_eq!(
            vergleich("ln(-x)", "ln(-x)", &["x"]),
            Vergleich::ZuWenigPunkte
        );
        assert!(!genug_definiert(
            &expr("ln(-x)", &["x"]),
            &["x".to_string()]
        ));
        // Defined on only ~1 % of the range: fewer than 5 valid points in 100 draws.
        assert!(!genug_definiert(
            &expr("sqrt(0.525-x)", &["x"]),
            &["x".to_string()]
        ));
        assert!(genug_definiert(
            &expr("1/(x-1)", &["x"]),
            &["x".to_string()]
        ));
    }

    #[test]
    fn tiny_expected_values_are_not_zero() {
        let s = ["e0", "U"];
        // A fixed absolute bound of 1e-12 accepted both of these as right.
        assert_eq!(vergleich("1.6e-19*U", "0", &s), Vergleich::Verschieden);
        assert_eq!(
            vergleich("1.6e-19*U", "2*1.6e-19*U", &s),
            Vergleich::Faktor(2.0)
        );
        assert_eq!(vergleich("1.6e-19*U", "U*1.6e-19", &s), Vergleich::Gleich);
        assert_eq!(
            vergleich("1.6e-19*U", "1.6e-19*U + 1e-21", &s),
            Vergleich::Verschieden
        );
    }

    #[test]
    fn expected_zero_everywhere_is_rejected() {
        let x = ["x".to_string()];
        for null in [
            "x - x",
            "0*x",
            "ln(x/x)",
            "(x+1)^2 - x^2 - 2x - 1",
            "sin(x - x)",
        ] {
            assert!(pruefe_punkte(&expr(null, &["x"]), &x).is_err(), "{null}");
        }
        assert!(pruefe_punkte(&expr("1e-30*x", &["x"]), &x).is_ok());
        assert_eq!(vergleich("x - x", "0", &["x"]), Vergleich::ErwartetNull);
    }

    #[test]
    fn zero_values_compare_without_division() {
        assert_eq!(vergleich("x - 1", "x - 1", &["x"]), Vergleich::Gleich);
        // Where the expected value is 0 the quotient is undefined; the
        // difference decides instead.
        assert_eq!(vergleich("x - 1", "x", &["x"]), Vergleich::Verschieden);
        assert_eq!(vergleich("x - 1", "1 - x", &["x"]), Vergleich::Faktor(-1.0));
    }

    #[test]
    fn no_symbols_is_a_single_constant() {
        assert_eq!(vergleich("2", "4/2", &[]), Vergleich::Gleich);
        assert_eq!(vergleich("2", "4", &[]), Vergleich::Faktor(2.0));
    }
}
