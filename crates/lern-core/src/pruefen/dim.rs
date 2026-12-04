//! Physical dimensions as rational exponents of the seven SI base units.
//!
//! Exponents are rational because `sqrt` halves them: `sqrt(D/m)` passes through
//! `(kg s^-2 / kg)^(1/2)`, and `sqrt(kg)` is a legal intermediate result. All
//! arithmetic is checked, so hostile input (`sqrt(sqrt(sqrt(…)))`) yields an error
//! instead of an overflow panic.

use std::fmt;

/// Names of the SI base units in the order of [`Dim`]'s exponents.
pub const BASIS: [&str; 7] = ["m", "kg", "s", "A", "K", "mol", "cd"];

/// A reduced fraction with positive denominator.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rat {
    num: i64,
    den: i64,
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

impl Rat {
    pub const ZERO: Rat = Rat { num: 0, den: 1 };

    pub fn int(n: i64) -> Rat {
        Rat { num: n, den: 1 }
    }

    pub fn new(num: i64, den: i64) -> Option<Rat> {
        if den == 0 {
            return None;
        }
        // den != 0, so g >= 1.
        let g = i64::try_from(gcd(num.unsigned_abs(), den.unsigned_abs())).ok()?;
        let (mut num, mut den) = (num / g, den / g);
        if den < 0 {
            num = num.checked_neg()?;
            den = den.checked_neg()?;
        }
        Some(Rat { num, den })
    }

    pub fn is_zero(self) -> bool {
        self.num == 0
    }

    pub fn add(self, o: Rat) -> Option<Rat> {
        let num = self
            .num
            .checked_mul(o.den)?
            .checked_add(o.num.checked_mul(self.den)?)?;
        Rat::new(num, self.den.checked_mul(o.den)?)
    }

    pub fn mul(self, o: Rat) -> Option<Rat> {
        Rat::new(self.num.checked_mul(o.num)?, self.den.checked_mul(o.den)?)
    }

    pub fn neg(self) -> Option<Rat> {
        Some(Rat {
            num: self.num.checked_neg()?,
            den: self.den,
        })
    }

    /// Recognizes the simple fraction a float exponent stands for (`0.5` → 1/2,
    /// `0.333…` → 1/3). Denominators up to 24 cover every root a physics answer uses.
    pub fn from_f64(x: f64) -> Option<Rat> {
        if !x.is_finite() || x.abs() > 1e6 {
            return None;
        }
        for den in 1..=24i64 {
            let num = (x * den as f64).round();
            if (num / den as f64 - x).abs() <= 1e-9 * x.abs().max(1.0) {
                return Rat::new(num as i64, den);
            }
        }
        None
    }
}

impl fmt::Display for Rat {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.den == 1 {
            write!(f, "{}", self.num)
        } else {
            write!(f, "({}/{})", self.num, self.den)
        }
    }
}

/// Exponents of `m kg s A K mol cd`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Dim(pub [Rat; 7]);

impl Dim {
    /// Dimensionless.
    pub const EINS: Dim = Dim([Rat::ZERO; 7]);

    pub fn from_ints(e: [i64; 7]) -> Dim {
        Dim(e.map(Rat::int))
    }

    pub fn is_eins(&self) -> bool {
        self.0.iter().all(|r| r.is_zero())
    }

    fn zip(&self, o: &Dim, op: impl Fn(Rat, Rat) -> Option<Rat>) -> Option<Dim> {
        let mut out = Dim::EINS;
        for i in 0..7 {
            out.0[i] = op(self.0[i], o.0[i])?;
        }
        Some(out)
    }

    pub fn mul(&self, o: &Dim) -> Option<Dim> {
        self.zip(o, Rat::add)
    }

    pub fn div(&self, o: &Dim) -> Option<Dim> {
        self.zip(o, |a, b| a.add(b.neg()?))
    }

    pub fn pow(&self, r: Rat) -> Option<Dim> {
        self.zip(&Dim::EINS, |a, _| a.mul(r))
    }
}

impl fmt::Display for Dim {
    /// SI base units, e.g. `kg m s^-2`; `1` for dimensionless.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.is_eins() {
            return f.write_str("1");
        }
        let mut first = true;
        for (name, exp) in BASIS.iter().zip(self.0) {
            if exp.is_zero() {
                continue;
            }
            if !first {
                f.write_str(" ")?;
            }
            first = false;
            if exp == Rat::int(1) {
                f.write_str(name)?;
            } else {
                write!(f, "{name}^{exp}")?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rationals_reduce_and_add() {
        assert_eq!(Rat::new(2, 4), Rat::new(1, 2));
        assert_eq!(Rat::new(1, -2), Rat::new(-1, 2));
        assert_eq!(Rat::new(1, 0), None);
        let half = Rat::new(1, 2).unwrap();
        assert_eq!(half.add(half), Some(Rat::int(1)));
        assert_eq!(half.mul(Rat::int(-4)), Some(Rat::int(-2)));
    }

    #[test]
    fn float_exponents_become_fractions() {
        assert_eq!(Rat::from_f64(0.5), Rat::new(1, 2));
        assert_eq!(Rat::from_f64(1.0 / 3.0), Rat::new(1, 3));
        assert_eq!(Rat::from_f64(-2.0), Some(Rat::int(-2)));
        assert_eq!(Rat::from_f64(std::f64::consts::PI), None);
        assert_eq!(Rat::from_f64(f64::NAN), None);
    }

    #[test]
    fn overflow_is_an_error_not_a_panic() {
        let tiny = Rat::new(1, i64::MAX).unwrap();
        assert_eq!(tiny.add(Rat::new(1, i64::MAX - 1).unwrap()), None);
        assert_eq!(Rat::new(i64::MIN, -1), None);
    }

    #[test]
    fn dimensions_multiply_and_display() {
        let newton = Dim::from_ints([1, 1, -2, 0, 0, 0, 0]);
        let metre = Dim::from_ints([1, 0, 0, 0, 0, 0, 0]);
        assert_eq!(newton.to_string(), "m kg s^-2");
        assert_eq!(newton.mul(&metre).unwrap().to_string(), "m^2 kg s^-2");
        assert_eq!(newton.div(&newton).unwrap(), Dim::EINS);
        assert_eq!(Dim::EINS.to_string(), "1");
        let root = metre.pow(Rat::new(1, 2).unwrap()).unwrap();
        assert_eq!(root.to_string(), "m^(1/2)");
    }
}
