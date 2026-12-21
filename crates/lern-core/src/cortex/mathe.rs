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
        let mut gesamt = parse_einheit_produkt(zaehler)?;
        for nenner in teile {
            let d = parse_einheit_produkt(nenner)?;
            gesamt = gesamt.checked_div(d)?;
        }
        Some(gesamt)
    }
}

fn parse_einheit_produkt(produkt: &str) -> Option<Dimension> {
    let mut gesamt = Dimension::DIMENSIONSLOS;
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
        let dim = einzel_einheit(basis)?;
        gesamt = gesamt.checked_mul(dim.checked_pow(exp)?)?;
        hatte_faktor = true;
    }
    hatte_faktor.then_some(gesamt)
}

/// Maps a single SI or common physics unit token to its SI base dimension.
pub fn einzel_einheit(u: &str) -> Option<Dimension> {
    match u {
        "1" | "rad" | "sr" => Some(Dimension::DIMENSIONSLOS),
        "kg" | "g" | "mg" | "ug" | "µg" | "t" => Some(Dimension::MASSE),
        "m" | "cm" | "mm" | "um" | "µm" | "nm" | "pm" | "fm" | "km" => Some(Dimension::LAENGE),
        "s" | "ms" | "us" | "µs" | "ns" | "ps" | "min" | "h" => Some(Dimension::ZEIT),
        "A" | "mA" | "uA" | "µA" | "kA" => Some(Dimension::STROM),
        "K" => Some(Dimension::TEMPERATUR),
        "N" | "kN" | "mN" | "dyn" => Some(Dimension::KRAFT),
        "J" | "kJ" | "MJ" | "mJ" | "erg" | "eV" | "keV" | "MeV" | "GeV" | "TeV" => {
            Some(Dimension::ENERGIE)
        }
        "W" | "kW" | "MW" | "mW" => Some(Dimension::LEISTUNG),
        "V" | "kV" | "mV" => Some(Dimension::SPANNUNG),
        "Hz" | "kHz" | "MHz" | "GHz" => Some(Dimension::FREQUENZ),
        "Pa" | "kPa" | "MPa" | "hPa" | "bar" => Some(Dimension::DRUCK),
        "C" | "mC" | "uC" | "µC" => Some(Dimension::LADUNG),
        "Ohm" | "ohm" | "Ω" | "kOhm" | "MOhm" => Some(Dimension::WIDERSTAND),
        "T" | "mT" => Some(Dimension::neu(1, 0, -2, -1, 0)),
        "Wb" => Some(Dimension::neu(1, 2, -2, -1, 0)),
        _ => None,
    }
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
}
