//! Subject-specific math and physics context attached to a Cortex (#2348):
//! unit system (`SI`, `CGS`, natural `ħ = c = 1`, or dimensionless), symbol meanings
//! with optional SI base dimensions / constant values, and non-algebraic operators.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Unit system active in a subject Cortex.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
#[serde(rename_all = "snake_case")]
pub enum Einheitensystem {
    #[default]
    Si,
    Cgs,
    NatuerlichHbarC,
    Dimensionslos,
}

/// Physical dimension represented by exact SI base exponents `(M, L, T, I, Theta)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
pub struct Dimension {
    /// Mass exponent (kg).
    #[serde(default)]
    pub m: i8,
    /// Length exponent (m).
    #[serde(default)]
    pub l: i8,
    /// Time exponent (s).
    #[serde(default)]
    pub t: i8,
    /// Electric current exponent (A).
    #[serde(default)]
    pub i: i8,
    /// Thermodynamic temperature exponent (K).
    #[serde(default)]
    pub theta: i8,
}

impl Dimension {
    pub const DIMENSIONSLOS: Self = Self::neu(0, 0, 0, 0, 0);
    pub const MASSE: Self = Self::neu(1, 0, 0, 0, 0);
    pub const LAENGE: Self = Self::neu(0, 1, 0, 0, 0);
    pub const ZEIT: Self = Self::neu(0, 0, 1, 0, 0);
    pub const STROM: Self = Self::neu(0, 0, 0, 1, 0);
    pub const TEMPERATUR: Self = Self::neu(0, 0, 0, 0, 1);

    pub const GESCHWINDIGKEIT: Self = Self::neu(0, 1, -1, 0, 0);
    pub const BESCHLEUNIGUNG: Self = Self::neu(0, 1, -2, 0, 0);
    pub const IMPULS: Self = Self::neu(1, 1, -1, 0, 0);
    pub const KRAFT: Self = Self::neu(1, 1, -2, 0, 0);
    pub const ENERGIE: Self = Self::neu(1, 2, -2, 0, 0);
    pub const LEISTUNG: Self = Self::neu(1, 2, -3, 0, 0);
    pub const WIRKUNG: Self = Self::neu(1, 2, -1, 0, 0);
    pub const DRUCK: Self = Self::neu(1, -1, -2, 0, 0);
    pub const FREQUENZ: Self = Self::neu(0, 0, -1, 0, 0);
    pub const LADUNG: Self = Self::neu(0, 0, 1, 1, 0);
    pub const SPANNUNG: Self = Self::neu(1, 2, -3, -1, 0);
    pub const WIDERSTAND: Self = Self::neu(1, 2, -3, -2, 0);

    pub const fn neu(m: i8, l: i8, t: i8, i: i8, theta: i8) -> Self {
        Self { m, l, t, i, theta }
    }

    pub fn checked_mul(self, rhs: Self) -> Option<Self> {
        Some(Self {
            m: self.m.checked_add(rhs.m)?,
            l: self.l.checked_add(rhs.l)?,
            t: self.t.checked_add(rhs.t)?,
            i: self.i.checked_add(rhs.i)?,
            theta: self.theta.checked_add(rhs.theta)?,
        })
    }

    pub fn checked_div(self, rhs: Self) -> Option<Self> {
        Some(Self {
            m: self.m.checked_sub(rhs.m)?,
            l: self.l.checked_sub(rhs.l)?,
            t: self.t.checked_sub(rhs.t)?,
            i: self.i.checked_sub(rhs.i)?,
            theta: self.theta.checked_sub(rhs.theta)?,
        })
    }

    pub fn checked_pow(self, exp: i8) -> Option<Self> {
        Some(Self {
            m: self.m.checked_mul(exp)?,
            l: self.l.checked_mul(exp)?,
            t: self.t.checked_mul(exp)?,
            i: self.i.checked_mul(exp)?,
            theta: self.theta.checked_mul(exp)?,
        })
    }

    /// Returns whether two dimensions are compatible under the given unit system.
    ///
    /// Under `NatuerlichHbarC` (`ħ = c = 1`), `[L] = [T] = [M]^-1`, so mechanical dimensions
    /// collapse to effective mass dimension `M - L - T` (e.g. `E = m` and `p = E` both have `+1`).
    pub fn aequivalent_in(self, other: Self, system: Einheitensystem) -> bool {
        match system {
            Einheitensystem::Dimensionslos => true,
            Einheitensystem::Si | Einheitensystem::Cgs => self == other,
            Einheitensystem::NatuerlichHbarC => {
                let eff = |d: Self| i16::from(d.m) - i16::from(d.l) - i16::from(d.t);
                eff(self) == eff(other) && self.i == other.i && self.theta == other.theta
            }
        }
    }

    /// Parses a unit string such as `"m/s"`, `"kg*m/s^2"`, `"N"`, or `"[J]"` into its SI dimension.
    pub fn aus_einheit(einheit: &str) -> Option<Self> {
        parse_einheit_si(einheit).map(|(dim, _)| dim)
    }
}

impl std::fmt::Display for Dimension {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let teile: [(&str, i8); 5] = [
            ("kg", self.m),
            ("m", self.l),
            ("s", self.t),
            ("A", self.i),
            ("K", self.theta),
        ];
        let mut erster = true;
        for (name, exp) in teile {
            if exp == 0 {
                continue;
            }
            if !erster {
                f.write_str("·")?;
            }
            erster = false;
            if exp == 1 {
                f.write_str(name)?;
            } else {
                write!(f, "{name}^{exp}")?;
            }
        }
        if erster {
            f.write_str("1")?;
        }
        Ok(())
    }
}

/// Elementary charge in coulomb (exact since the 2019 SI), for `eV` conversion.
const EV_IN_JOULE: f64 = 1.602_176_634e-19;

/// Parses a compound unit string such as `"m/s^2"`, `"km/h"`, `"kg*m/s^2"`, or `"[kJ]"`
/// into its SI base [`Dimension`] and multiplicative factor to SI base units.
pub fn parse_einheit_si(einheit: &str) -> Option<(Dimension, f64)> {
    let sauber = einheit
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim()
        .replace('²', "^2")
        .replace('³', "^3")
        .replace('·', "*");
    if sauber.is_empty() {
        return None;
    }
    let mut teile = sauber.split('/');
    let zaehler = teile.next()?;
    let (mut gesamt, mut faktor) = parse_einheit_produkt(zaehler)?;
    for nenner in teile {
        let (d, f) = parse_einheit_produkt(nenner)?;
        gesamt = gesamt.checked_div(d)?;
        faktor /= f;
        if !faktor.is_finite() || faktor <= 0.0 {
            return None;
        }
    }
    Some((gesamt, faktor))
}

/// Checks whether two unit strings have the same SI base dimension and returns the
/// multiplicative conversion factor from `von` to `nach` (e.g. `"km"` → `"m"` yields `1000.0`,
/// `"km/h"` → `"m/s"` yields `1.0 / 3.6`). Names both dimensions clearly on mismatch.
pub fn einheit_umrechnungsfaktor(
    von: &str,
    nach: &str,
    _sys: Einheitensystem,
) -> Result<f64, String> {
    let (d_von, f_von) =
        parse_einheit_si(von).ok_or_else(|| format!("Unbekannte Einheit „{von}“."))?;
    let (d_nach, f_nach) =
        parse_einheit_si(nach).ok_or_else(|| format!("Unbekannte Einheit „{nach}“."))?;
    if d_von != d_nach {
        return Err(format!(
            "Dimensionsfehler: „{von}“ ({d_von}) passt nicht zu „{nach}“ ({d_nach})."
        ));
    }
    let verhaeltnis = f_von / f_nach;
    if !verhaeltnis.is_finite() || verhaeltnis <= 0.0 {
        return Err(format!(
            "Umrechnungsfaktor von „{von}“ nach „{nach}“ ist numerisch nicht darstellbar."
        ));
    }
    Ok(verhaeltnis)
}

fn parse_einheit_produkt(produkt: &str) -> Option<(Dimension, f64)> {
    let mut gesamt = Dimension::DIMENSIONSLOS;
    let mut faktor = 1.0f64;
    let mut hatte_faktor = false;
    for teil in produkt
        .split(['*', ' '])
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let teil = teil.trim_matches(|c| c == '(' || c == ')');
        if teil.is_empty() {
            continue;
        }
        let (basis, exp) = match teil.split_once('^') {
            Some((b, e)) => {
                let e = e.trim_matches(|c| c == '{' || c == '}' || c == '(' || c == ')');
                (b.trim(), e.parse::<i8>().ok()?)
            }
            None => (teil, 1),
        };
        let (dim, f) = einzel_einheit_faktor(basis)?;
        gesamt = gesamt.checked_mul(dim.checked_pow(exp)?)?;
        faktor *= f.powi(i32::from(exp));
        if !faktor.is_finite() || faktor <= 0.0 {
            return None;
        }
        hatte_faktor = true;
    }
    hatte_faktor.then_some((gesamt, faktor))
}

/// Maps a single SI or common physics unit token to its SI base [`Dimension`] and factor to SI.
pub fn einzel_einheit_faktor(u: &str) -> Option<(Dimension, f64)> {
    const KAPAZITAET: Dimension = Dimension::neu(-1, -2, 4, 2, 0);
    const MAGNETFELD: Dimension = Dimension::neu(1, 0, -2, -1, 0);
    const MAGNETFLUSS: Dimension = Dimension::neu(1, 2, -2, -1, 0);
    const INDUKTIVITAET: Dimension = Dimension::neu(1, 2, -2, -2, 0);
    let (dim, faktor) = match u {
        "1" | "rad" | "sr" => (Dimension::DIMENSIONSLOS, 1.0),
        "kg" => (Dimension::MASSE, 1.0),
        "g" => (Dimension::MASSE, 1e-3),
        "mg" => (Dimension::MASSE, 1e-6),
        "ug" | "µg" => (Dimension::MASSE, 1e-9),
        "t" => (Dimension::MASSE, 1e3),
        "km" => (Dimension::LAENGE, 1e3),
        "m" => (Dimension::LAENGE, 1.0),
        "dm" => (Dimension::LAENGE, 1e-1),
        "cm" => (Dimension::LAENGE, 1e-2),
        "mm" => (Dimension::LAENGE, 1e-3),
        "um" | "µm" => (Dimension::LAENGE, 1e-6),
        "nm" => (Dimension::LAENGE, 1e-9),
        "pm" => (Dimension::LAENGE, 1e-12),
        "fm" => (Dimension::LAENGE, 1e-15),
        "s" => (Dimension::ZEIT, 1.0),
        "ms" => (Dimension::ZEIT, 1e-3),
        "us" | "µs" => (Dimension::ZEIT, 1e-6),
        "ns" => (Dimension::ZEIT, 1e-9),
        "ps" => (Dimension::ZEIT, 1e-12),
        "min" => (Dimension::ZEIT, 60.0),
        "h" => (Dimension::ZEIT, 3600.0),
        "kA" => (Dimension::STROM, 1e3),
        "A" => (Dimension::STROM, 1.0),
        "mA" => (Dimension::STROM, 1e-3),
        "uA" | "µA" => (Dimension::STROM, 1e-6),
        "K" => (Dimension::TEMPERATUR, 1.0),
        "kN" => (Dimension::KRAFT, 1e3),
        "N" => (Dimension::KRAFT, 1.0),
        "mN" => (Dimension::KRAFT, 1e-3),
        "dyn" => (Dimension::KRAFT, 1e-5),
        "MJ" => (Dimension::ENERGIE, 1e6),
        "kJ" => (Dimension::ENERGIE, 1e3),
        "J" => (Dimension::ENERGIE, 1.0),
        "mJ" => (Dimension::ENERGIE, 1e-3),
        "erg" => (Dimension::ENERGIE, 1e-7),
        "eV" => (Dimension::ENERGIE, EV_IN_JOULE),
        "keV" => (Dimension::ENERGIE, 1e3 * EV_IN_JOULE),
        "MeV" => (Dimension::ENERGIE, 1e6 * EV_IN_JOULE),
        "GeV" => (Dimension::ENERGIE, 1e9 * EV_IN_JOULE),
        "TeV" => (Dimension::ENERGIE, 1e12 * EV_IN_JOULE),
        "MW" => (Dimension::LEISTUNG, 1e6),
        "kW" => (Dimension::LEISTUNG, 1e3),
        "W" => (Dimension::LEISTUNG, 1.0),
        "mW" => (Dimension::LEISTUNG, 1e-3),
        "kV" => (Dimension::SPANNUNG, 1e3),
        "V" => (Dimension::SPANNUNG, 1.0),
        "mV" => (Dimension::SPANNUNG, 1e-3),
        "GHz" => (Dimension::FREQUENZ, 1e9),
        "MHz" => (Dimension::FREQUENZ, 1e6),
        "kHz" => (Dimension::FREQUENZ, 1e3),
        "Hz" => (Dimension::FREQUENZ, 1.0),
        "MPa" => (Dimension::DRUCK, 1e6),
        "kPa" => (Dimension::DRUCK, 1e3),
        "hPa" => (Dimension::DRUCK, 1e2),
        "Pa" => (Dimension::DRUCK, 1.0),
        "bar" => (Dimension::DRUCK, 1e5),
        "C" => (Dimension::LADUNG, 1.0),
        "mC" => (Dimension::LADUNG, 1e-3),
        "uC" | "µC" => (Dimension::LADUNG, 1e-6),
        "MOhm" | "MΩ" => (Dimension::WIDERSTAND, 1e6),
        "kOhm" | "kΩ" => (Dimension::WIDERSTAND, 1e3),
        "Ohm" | "ohm" | "Ω" | "Omega" => (Dimension::WIDERSTAND, 1.0),
        "mOhm" | "mΩ" => (Dimension::WIDERSTAND, 1e-3),
        "F" => (KAPAZITAET, 1.0),
        "mF" => (KAPAZITAET, 1e-3),
        "uF" | "µF" => (KAPAZITAET, 1e-6),
        "nF" => (KAPAZITAET, 1e-9),
        "pF" => (KAPAZITAET, 1e-12),
        "T" => (MAGNETFELD, 1.0),
        "mT" => (MAGNETFELD, 1e-3),
        "Wb" => (MAGNETFLUSS, 1.0),
        "H" => (INDUKTIVITAET, 1.0),
        "mH" => (INDUKTIVITAET, 1e-3),
        "uH" | "µH" => (INDUKTIVITAET, 1e-6),
        _ => return None,
    };
    Some((dim, faktor))
}

/// Maps a single SI or common physics unit token to its SI base dimension.
pub fn einzel_einheit(u: &str) -> Option<Dimension> {
    einzel_einheit_faktor(u).map(|(d, _)| d)
}

fn ist_falsch(b: &bool) -> bool {
    !*b
}

/// Meaning, physical dimension, and optional constant value of a symbol in a subject Cortex.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
pub struct SymbolBedeutung {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub einheit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dimension: Option<Dimension>,
    #[serde(default, skip_serializing_if = "ist_falsch")]
    pub ist_konstante: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wert: Option<f64>,
}

impl SymbolBedeutung {
    /// Returns the explicit dimension or parses it from `einheit` if present.
    pub fn effektive_dimension(&self) -> Option<Dimension> {
        self.dimension
            .or_else(|| self.einheit.as_deref().and_then(Dimension::aus_einheit))
    }

    pub fn groesse(name: impl Into<String>, einheit: impl Into<String>, dim: Dimension) -> Self {
        Self {
            name: Some(name.into()),
            einheit: Some(einheit.into()),
            dimension: Some(dim),
            ist_konstante: false,
            wert: None,
        }
    }

    pub fn konstante(
        name: impl Into<String>,
        einheit: impl Into<String>,
        dim: Dimension,
        wert: f64,
    ) -> Self {
        Self {
            name: Some(name.into()),
            einheit: Some(einheit.into()),
            dimension: Some(dim),
            ist_konstante: true,
            wert: Some(wert),
        }
    }
}

/// Math/physics context stored optionally on a Cortex so step checking respects subject conventions.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
pub struct MatheKontext {
    #[serde(default)]
    pub einheitensystem: Einheitensystem,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub symbole: BTreeMap<String, SymbolBedeutung>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub operatoren: BTreeMap<String, String>,
    /// Compact notation deviations of the main script vs. standard physics notation (PC1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notations_delta: Vec<String>,
}

impl MatheKontext {
    /// Resolves the physical dimension for a symbol name from this context.
    pub fn dimension_fuer(&self, symbol: &str) -> Option<Dimension> {
        self.symbole
            .get(symbol)
            .and_then(SymbolBedeutung::effektive_dimension)
    }

    /// Standard SI physics preset (mechanics + basic constants and differential operators).
    pub fn standard_si() -> Self {
        let mut symbole = BTreeMap::new();
        symbole.insert(
            "m".into(),
            SymbolBedeutung::groesse("Masse", "kg", Dimension::MASSE),
        );
        symbole.insert(
            "x".into(),
            SymbolBedeutung::groesse("Ort", "m", Dimension::LAENGE),
        );
        symbole.insert(
            "t".into(),
            SymbolBedeutung::groesse("Zeit", "s", Dimension::ZEIT),
        );
        symbole.insert(
            "v".into(),
            SymbolBedeutung::groesse("Geschwindigkeit", "m/s", Dimension::GESCHWINDIGKEIT),
        );
        symbole.insert(
            "a".into(),
            SymbolBedeutung::groesse("Beschleunigung", "m/s^2", Dimension::BESCHLEUNIGUNG),
        );
        symbole.insert(
            "p".into(),
            SymbolBedeutung::groesse("Impuls", "kg*m/s", Dimension::IMPULS),
        );
        symbole.insert(
            "F".into(),
            SymbolBedeutung::groesse("Kraft", "N", Dimension::KRAFT),
        );
        symbole.insert(
            "E".into(),
            SymbolBedeutung::groesse("Energie", "J", Dimension::ENERGIE),
        );
        symbole.insert(
            "P".into(),
            SymbolBedeutung::groesse("Leistung", "W", Dimension::LEISTUNG),
        );
        symbole.insert(
            "g".into(),
            SymbolBedeutung::konstante(
                "Erdbeschleunigung",
                "m/s^2",
                Dimension::BESCHLEUNIGUNG,
                9.81,
            ),
        );
        symbole.insert(
            "c".into(),
            SymbolBedeutung::konstante(
                "Lichtgeschwindigkeit",
                "m/s",
                Dimension::GESCHWINDIGKEIT,
                299_792_458.0,
            ),
        );

        let mut operatoren = BTreeMap::new();
        operatoren.insert("\\nabla".into(), "Nabla-Operator".into());
        operatoren.insert("\\partial_t".into(), "Zeitableitung".into());
        operatoren.insert("d/dt".into(), "Totale Zeitableitung".into());

        Self {
            einheitensystem: Einheitensystem::Si,
            symbole,
            operatoren,
            notations_delta: Vec::new(),
        }
    }

    /// Natural units preset (`ħ = c = 1`) for theoretical physics / QFT / relativity.
    pub fn natuerlich_hbar_c() -> Self {
        let mut ctx = Self::standard_si();
        ctx.einheitensystem = Einheitensystem::NatuerlichHbarC;
        ctx.symbole.insert(
            "c".into(),
            SymbolBedeutung::konstante(
                "Lichtgeschwindigkeit",
                "1",
                Dimension::GESCHWINDIGKEIT,
                1.0,
            ),
        );
        ctx.symbole.insert(
            "hbar".into(),
            SymbolBedeutung::konstante(
                "Reduziertes Plancksches Wirkungsquantum",
                "1",
                Dimension::WIRKUNG,
                1.0,
            ),
        );
        ctx.operatoren
            .insert("\\hat{H}".into(), "Hamilton-Operator".into());
        ctx
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_compound_units_brackets_unicode_and_exponents() {
        assert_eq!(
            Dimension::aus_einheit("m/s"),
            Some(Dimension::GESCHWINDIGKEIT)
        );
        assert_eq!(Dimension::aus_einheit("kg*m/s^2"), Some(Dimension::KRAFT));
        assert_eq!(Dimension::aus_einheit("kg·m/s²"), Some(Dimension::KRAFT));
        assert_eq!(Dimension::aus_einheit("[J]"), Some(Dimension::ENERGIE));
        assert_eq!(
            Dimension::aus_einheit("kg*m^2*s^{-2}"),
            Some(Dimension::ENERGIE)
        );
        assert_eq!(
            Dimension::aus_einheit("(kg*m)/(s^2)"),
            Some(Dimension::KRAFT)
        );
        assert_eq!(
            Dimension::aus_einheit("m/s/s"),
            Some(Dimension::BESCHLEUNIGUNG)
        );
        assert_eq!(
            Dimension::aus_einheit("m³"),
            Some(Dimension::neu(0, 3, 0, 0, 0))
        );
        assert_eq!(
            Dimension::aus_einheit("rad"),
            Some(Dimension::DIMENSIONSLOS)
        );
        assert_eq!(Dimension::aus_einheit("1/s"), Some(Dimension::FREQUENZ));
        assert_eq!(Dimension::aus_einheit("N*m"), Some(Dimension::ENERGIE));

        for ungueltig in ["", "   ", "[]", "unbekannt", "m^abc", "m/", "/s", "m^200"] {
            assert_eq!(Dimension::aus_einheit(ungueltig), None, "{ungueltig}");
        }
    }

    #[test]
    fn checked_arithmetic_and_parser_guard_against_i8_overflow() {
        let max_l = Dimension::neu(0, i8::MAX, 0, 0, 0);
        let min_l = Dimension::neu(0, i8::MIN, 0, 0, 0);

        assert_eq!(max_l.checked_mul(Dimension::LAENGE), None);
        assert_eq!(min_l.checked_div(Dimension::LAENGE), None);
        assert_eq!(Dimension::ENERGIE.checked_pow(64), None);
        assert_eq!(Dimension::neu(0, 2, 0, 0, 0).checked_pow(64), None);
        assert_eq!(Dimension::neu(0, -1, 0, 0, 0).checked_pow(i8::MIN), None);

        // Overflow via unit string parsing must return None instead of wrapping or panicking.
        assert_eq!(Dimension::aus_einheit("m^127*m"), None);
        assert_eq!(Dimension::aus_einheit("m^100*m^100"), None);
        assert_eq!(Dimension::aus_einheit("J^100"), None);
        assert_eq!(Dimension::aus_einheit("m^127/m^-1"), None);
    }

    #[test]
    fn equivalence_respects_unit_system_and_non_mechanical_exponents() {
        assert!(Dimension::ENERGIE.aequivalent_in(Dimension::ENERGIE, Einheitensystem::Si));
        assert!(!Dimension::ENERGIE.aequivalent_in(Dimension::MASSE, Einheitensystem::Si));
        assert!(!Dimension::ENERGIE.aequivalent_in(Dimension::MASSE, Einheitensystem::Cgs));

        // Natural units (hbar = c = 1): [E] = [p] = [m] (effective mass dimension +1), [L] = [T] (-1).
        assert!(
            Dimension::ENERGIE.aequivalent_in(Dimension::MASSE, Einheitensystem::NatuerlichHbarC)
        );
        assert!(
            Dimension::IMPULS.aequivalent_in(Dimension::ENERGIE, Einheitensystem::NatuerlichHbarC)
        );
        assert!(Dimension::LAENGE.aequivalent_in(Dimension::ZEIT, Einheitensystem::NatuerlichHbarC));
        assert!(Dimension::GESCHWINDIGKEIT
            .aequivalent_in(Dimension::DIMENSIONSLOS, Einheitensystem::NatuerlichHbarC));
        // Electric current and temperature still must match in natural units.
        assert!(!Dimension::STROM
            .aequivalent_in(Dimension::DIMENSIONSLOS, Einheitensystem::NatuerlichHbarC));
        assert!(!Dimension::TEMPERATUR
            .aequivalent_in(Dimension::DIMENSIONSLOS, Einheitensystem::NatuerlichHbarC));

        // Dimensionless mode accepts any pair.
        assert!(Dimension::ENERGIE
            .aequivalent_in(Dimension::TEMPERATUR, Einheitensystem::Dimensionslos));
    }

    #[test]
    fn symbol_effective_dimension_prefers_explicit_and_falls_back_to_unit_string() {
        let nur_einheit = SymbolBedeutung {
            einheit: Some("kg*m/s^2".into()),
            ..SymbolBedeutung::default()
        };
        assert_eq!(nur_einheit.effektive_dimension(), Some(Dimension::KRAFT));

        let explizit = SymbolBedeutung {
            einheit: Some("m".into()),
            dimension: Some(Dimension::ZEIT),
            ..SymbolBedeutung::default()
        };
        assert_eq!(explizit.effektive_dimension(), Some(Dimension::ZEIT));

        let mut ctx = MatheKontext::standard_si();
        ctx.symbole.insert("k".into(), nur_einheit);
        assert_eq!(ctx.dimension_fuer("k"), Some(Dimension::KRAFT));
        assert_eq!(ctx.dimension_fuer("unbekannt"), None);
    }

    #[test]
    fn si_unit_factors_conversion_and_dimension_display() {
        let nah = |a: f64, b: f64| (a - b).abs() <= 1e-9 * (1.0 + a.abs().max(b.abs()));

        assert_eq!(Dimension::DIMENSIONSLOS.to_string(), "1");
        assert_eq!(Dimension::LAENGE.to_string(), "m");
        assert_eq!(Dimension::GESCHWINDIGKEIT.to_string(), "m·s^-1");
        assert_eq!(Dimension::KRAFT.to_string(), "kg·m·s^-2");

        let (d_kmh, f_kmh) = parse_einheit_si("km/h").unwrap();
        assert_eq!(d_kmh, Dimension::GESCHWINDIGKEIT);
        assert!(nah(f_kmh, 1000.0 / 3600.0));

        let (d_acc, f_acc) = parse_einheit_si("m/s^2").unwrap();
        assert_eq!(d_acc, Dimension::BESCHLEUNIGUNG);
        assert!(nah(f_acc, 1.0));

        assert!(nah(
            einheit_umrechnungsfaktor("km", "m", Einheitensystem::Si).unwrap(),
            1000.0
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("km/h", "m/s", Einheitensystem::Si).unwrap(),
            1.0 / 3.6
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("min", "s", Einheitensystem::Si).unwrap(),
            60.0
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("h", "min", Einheitensystem::Si).unwrap(),
            60.0
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("kJ", "J", Einheitensystem::Si).unwrap(),
            1000.0
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("mW", "W", Einheitensystem::Si).unwrap(),
            1e-3
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("cm", "mm", Einheitensystem::Si).unwrap(),
            10.0
        ));
        assert!(nah(
            einheit_umrechnungsfaktor("N*m", "J", Einheitensystem::Si).unwrap(),
            1.0
        ));

        let err = einheit_umrechnungsfaktor("m/s", "m/s^2", Einheitensystem::Si).unwrap_err();
        assert!(err.contains("Dimensionsfehler"), "{err}");
        assert!(err.contains("m·s^-1") && err.contains("m·s^-2"), "{err}");

        for sys in [
            Einheitensystem::Si,
            Einheitensystem::Cgs,
            Einheitensystem::NatuerlichHbarC,
            Einheitensystem::Dimensionslos,
        ] {
            let err = einheit_umrechnungsfaktor("m", "s", sys).unwrap_err();
            assert!(err.contains("Dimensionsfehler"), "{sys:?}: {err}");
        }

        assert!(einheit_umrechnungsfaktor("unbekannt", "m", Einheitensystem::Si).is_err());
    }
}
