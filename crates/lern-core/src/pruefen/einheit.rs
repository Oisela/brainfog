//! Parser for the unit grammar of `docs/FORMAT.md` ("Antworten: Einheiten"):
//! factors separated by spaces, `*` or `·`, each with an optional integer exponent
//! `^n`, and at most one `/` after which everything is in the denominator. The
//! denominator may be one bracket group: `J/(mol K)` = `J/mol K`.

use super::dim::{Dim, Rat};
use super::zeichen::{normalisiere, Cursor};

/// A unit as a factor to SI and a dimension: `cm` is `{0.01, m}`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Einheit {
    pub faktor: f64,
    pub dim: Dim,
}

impl Einheit {
    pub const EINS: Einheit = Einheit {
        faktor: 1.0,
        dim: Dim::EINS,
    };
}

/// Elementary charge in coulomb (exact since the 2019 SI).
const EV: f64 = 1.602_176_634e-19;

/// Full unit names with factor to SI and exponents of `m kg s A K mol cd`.
const UNITS: &[(&str, f64, [i64; 7])] = &[
    ("m", 1.0, [1, 0, 0, 0, 0, 0, 0]),
    ("kg", 1.0, [0, 1, 0, 0, 0, 0, 0]),
    ("g", 1e-3, [0, 1, 0, 0, 0, 0, 0]),
    ("s", 1.0, [0, 0, 1, 0, 0, 0, 0]),
    ("A", 1.0, [0, 0, 0, 1, 0, 0, 0]),
    ("K", 1.0, [0, 0, 0, 0, 1, 0, 0]),
    ("mol", 1.0, [0, 0, 0, 0, 0, 1, 0]),
    ("cd", 1.0, [0, 0, 0, 0, 0, 0, 1]),
    ("N", 1.0, [1, 1, -2, 0, 0, 0, 0]),
    ("J", 1.0, [2, 1, -2, 0, 0, 0, 0]),
    ("W", 1.0, [2, 1, -3, 0, 0, 0, 0]),
    ("Pa", 1.0, [-1, 1, -2, 0, 0, 0, 0]),
    ("Hz", 1.0, [0, 0, -1, 0, 0, 0, 0]),
    ("C", 1.0, [0, 0, 1, 1, 0, 0, 0]),
    ("V", 1.0, [2, 1, -3, -1, 0, 0, 0]),
    ("Ohm", 1.0, [2, 1, -3, -2, 0, 0, 0]),
    ("Ω", 1.0, [2, 1, -3, -2, 0, 0, 0]),
    ("F", 1.0, [-2, -1, 4, 2, 0, 0, 0]),
    ("T", 1.0, [0, 1, -2, -1, 0, 0, 0]),
    ("Wb", 1.0, [2, 1, -2, -1, 0, 0, 0]),
    ("H", 1.0, [2, 1, -2, -2, 0, 0, 0]),
    ("eV", EV, [2, 1, -2, 0, 0, 0, 0]),
    ("rad", 1.0, [0, 0, 0, 0, 0, 0, 0]),
    ("sr", 1.0, [0, 0, 0, 0, 0, 0, 0]),
    // `Å` (U+00C5); the Ångström sign U+212B and `A` + ring arrive as U+00C5.
    ("Å", 1e-10, [1, 0, 0, 0, 0, 0, 0]),
    ("Angstrom", 1e-10, [1, 0, 0, 0, 0, 0, 0]),
];

/// `μ` (Greek mu) arrives as `µ` (micro sign) from [`normalisiere`].
const PREFIXES: &[(&str, f64)] = &[
    ("f", 1e-15),
    ("p", 1e-12),
    ("n", 1e-9),
    ("u", 1e-6),
    ("µ", 1e-6),
    ("m", 1e-3),
    ("c", 1e-2),
    ("d", 1e-1),
    ("k", 1e3),
    ("M", 1e6),
    ("G", 1e9),
    // `T` alone is tesla (full name first), `THz` is terahertz.
    ("T", 1e12),
];

fn full_unit(name: &str) -> Option<Einheit> {
    UNITS
        .iter()
        .find(|(n, _, _)| *n == name)
        .map(|&(_, faktor, e)| Einheit {
            faktor,
            dim: Dim::from_ints(e),
        })
}

/// A full unit name wins over a prefix reading, so `m` is metre, `cd` candela and
/// `Pa` pascal; only then is the first character tried as a prefix (`mm`, `kPa`).
/// `min` is neither, because `in` is no unit.
fn lookup(name: &str) -> Result<Einheit, String> {
    if let Some(u) = full_unit(name) {
        return Ok(u);
    }
    for &(p, f) in PREFIXES {
        if let Some(rest) = name.strip_prefix(p) {
            // `kg` already carries a prefix; `mkg` is not a unit.
            if rest == "kg" {
                continue;
            }
            if let Some(u) = full_unit(rest) {
                return Ok(Einheit {
                    faktor: f * u.faktor,
                    dim: u.dim,
                });
            }
        }
    }
    Err(format!("Die Einheit „{name}“ kenne ich nicht."))
}

/// Exponent after a unit name: `^2`, `^-1`, `^ (-1)`. Absent means 1.
/// Superscripts (`²`, `⁻¹`) arrive as `^2`, `^-1` from [`normalisiere`].
fn exponent(cur: &mut Cursor, unit: &str) -> Result<i64, String> {
    let save = cur.pos;
    cur.skip_ws();
    if cur.peek() != Some('^') {
        cur.pos = save;
        return Ok(1);
    }
    cur.pos += 1;
    cur.int_exponent()
        .ok_or_else(|| format!("Nach „{unit}^“ fehlt eine ganze Zahl."))
}

/// Parses a unit such as `kg m/s^2`, `kOhm`, `µF`, `m/s²`, `J/(mol K)` or `1`.
pub fn parse_einheit(text: &str) -> Result<Einheit, String> {
    let mut cur = Cursor::new(&normalisiere(text)?);
    let mut result = Einheit::EINS;
    let mut in_denominator = false;
    let mut numerator_factors = 0;
    let mut denominator_factors = 0;
    // The one bracket group right after `/`: opened, then closed.
    let mut klammer_auf = false;
    let mut klammer_zu = false;
    while let Some(c) = cur.peek() {
        if c.is_whitespace() || c == '*' {
            cur.pos += 1;
            continue;
        }
        if klammer_zu {
            return Err("Nach der „)“ darf in der Einheit nichts mehr folgen.".into());
        }
        if c == '(' {
            if !in_denominator || denominator_factors > 0 || klammer_auf {
                return Err(
                    "Eine Klammer ist in einer Einheit nur direkt nach dem „/“ erlaubt, z. B. „J/(mol K)“."
                        .into(),
                );
            }
            klammer_auf = true;
            cur.pos += 1;
            continue;
        }
        if c == ')' {
            if !klammer_auf {
                return Err("Zu dieser „)“ fehlt die „(“.".into());
            }
            if denominator_factors == 0 {
                return Err("Nach dem „/“ fehlt der Nenner.".into());
            }
            klammer_zu = true;
            cur.pos += 1;
            continue;
        }
        if c == '/' {
            if in_denominator {
                return Err("In einer Einheit ist höchstens ein „/“ erlaubt.".into());
            }
            if numerator_factors == 0 {
                return Err("Vor dem „/“ fehlt der Zähler, z. B. „1/s“.".into());
            }
            in_denominator = true;
            cur.pos += 1;
            continue;
        }
        let (unit, exp) = if c.is_ascii_digit() {
            let start = cur.pos;
            while cur.peek().is_some_and(|c| c.is_ascii_digit()) {
                cur.pos += 1;
            }
            let digits: String = cur.chars[start..cur.pos].iter().collect();
            if digits != "1" {
                return Err(format!(
                    "Die Zahl „{digits}“ gehört nicht in die Einheit, nur „1“ ist erlaubt."
                ));
            }
            (Einheit::EINS, 1)
        } else if c.is_alphabetic() {
            let start = cur.pos;
            while cur.peek().is_some_and(char::is_alphabetic) {
                cur.pos += 1;
            }
            let name: String = cur.chars[start..cur.pos].iter().collect();
            let unit = lookup(&name)?;
            (unit, exponent(&mut cur, &name)?)
        } else {
            return Err(format!("Das Zeichen „{c}“ gehört nicht in eine Einheit."));
        };
        let exp = if in_denominator {
            exp.checked_neg().ok_or("Der Exponent ist zu groß.")?
        } else {
            exp
        };
        let exp32 = i32::try_from(exp).map_err(|_| "Der Exponent ist zu groß.".to_string())?;
        result.faktor *= unit.faktor.powi(exp32);
        if !result.faktor.is_finite() || result.faktor == 0.0 {
            return Err("Der Exponent ist zu groß.".into());
        }
        result.dim = unit
            .dim
            .pow(Rat::int(exp))
            .and_then(|d| result.dim.mul(&d))
            .ok_or("Der Exponent ist zu groß.")?;
        if in_denominator {
            denominator_factors += 1;
        } else {
            numerator_factors += 1;
        }
    }
    if numerator_factors == 0 {
        return Err("Die Einheit ist leer. Für dimensionslos steht „1“.".into());
    }
    if in_denominator && denominator_factors == 0 {
        return Err("Nach dem „/“ fehlt der Nenner.".into());
    }
    if klammer_auf && !klammer_zu {
        return Err("Die „(“ wird in der Einheit nicht geschlossen.".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dim(text: &str) -> String {
        parse_einheit(text).unwrap().dim.to_string()
    }

    fn faktor(text: &str) -> f64 {
        parse_einheit(text).unwrap().faktor
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-12 * b.abs()
    }

    #[test]
    fn base_and_derived_units() {
        assert_eq!(dim("m"), "m");
        assert_eq!(dim("kg"), "kg");
        assert_eq!(dim("N"), "m kg s^-2");
        assert_eq!(dim("J"), "m^2 kg s^-2");
        assert_eq!(dim("Pa"), "m^-1 kg s^-2");
        assert_eq!(dim("Ohm"), dim("Ω"));
        assert_eq!(dim("V"), "m^2 kg s^-3 A^-1");
        assert_eq!(dim("F"), "m^-2 kg^-1 s^4 A^2");
        assert_eq!(dim("T"), "kg s^-2 A^-1");
        assert_eq!(dim("Wb"), "m^2 kg s^-2 A^-1");
        assert_eq!(dim("H"), "m^2 kg s^-2 A^-2");
        assert_eq!(dim("mol"), "mol");
        assert_eq!(dim("cd"), "cd");
        assert_eq!(dim("K"), "K");
    }

    #[test]
    fn dimensionless_units() {
        assert_eq!(dim("1"), "1");
        assert_eq!(dim("rad"), "1");
        assert_eq!(dim("sr"), "1");
        assert_eq!(dim("1/s"), "s^-1");
    }

    #[test]
    fn prefixes() {
        assert!(close(faktor("mm"), 1e-3));
        assert!(close(faktor("cm"), 1e-2));
        assert!(close(faktor("dm"), 1e-1));
        assert!(close(faktor("km"), 1e3));
        assert!(close(faktor("nm"), 1e-9));
        assert!(close(faktor("pF"), 1e-12));
        assert!(close(faktor("uF"), 1e-6));
        assert!(close(faktor("µF"), 1e-6));
        assert!(close(faktor("μF"), 1e-6));
        assert!(close(faktor("MHz"), 1e6));
        assert!(close(faktor("GPa"), 1e9));
        assert!(close(faktor("kOhm"), 1e3));
        assert!(close(faktor("MΩ"), 1e6));
        assert!(close(faktor("g"), 1e-3));
        assert!(close(faktor("mg"), 1e-6));
        assert!(close(faktor("keV"), 1e3 * EV));
        assert!(close(faktor("ms"), 1e-3));
        assert_eq!(dim("ms"), "s");
    }

    #[test]
    fn full_name_beats_prefix() {
        // `m` alone is metre, not milli-nothing; `mm` is millimetre.
        assert_eq!(parse_einheit("m").unwrap().faktor, 1.0);
        // `cd` is candela, not centi-d; `Pa` is pascal; `mol` is mole.
        assert_eq!(dim("cd"), "cd");
        assert_eq!(dim("Pa"), "m^-1 kg s^-2");
        assert_eq!(dim("mol"), "mol");
        // `min` is neither a unit nor milli-`in`.
        assert!(parse_einheit("min").is_err());
        // A prefix on `kg` is not allowed.
        assert!(parse_einheit("mkg").is_err());
        // `T` is tesla and `mT` millitesla.
        assert!(close(faktor("mT"), 1e-3));
    }

    #[test]
    fn exponents_and_separators() {
        assert_eq!(dim("kg m/s^2"), "m kg s^-2");
        assert_eq!(dim("kg m s^-2"), dim("kg*m*s^-2"));
        assert_eq!(dim("kg·m·s^-2"), "m kg s^-2");
        assert_eq!(dim("m s^(-1)"), "m s^-1");
        assert_eq!(dim("m²"), "m^2");
        assert_eq!(dim("s⁻¹"), "s^-1");
        assert_eq!(dim("kg s^-2"), dim("N/m"));
        assert!(close(faktor("cm^2"), 1e-4));
        assert!(close(faktor("1/ms"), 1e3));
        // Everything after the slash is in the denominator.
        assert_eq!(dim("J/kg K"), "m^2 s^-2 K^-1");
    }

    #[test]
    fn equivalent_characters() {
        // µ U+00B5 and μ U+03BC
        assert_eq!(parse_einheit("\u{b5}m"), parse_einheit("\u{3bc}m"));
        // Ω U+03A9 and Ω U+2126
        assert_eq!(parse_einheit("k\u{3a9}"), parse_einheit("k\u{2126}"));
        assert_eq!(dim("\u{2126}"), dim("Ohm"));
        // · U+00B7, ⋅ U+22C5, × and *
        assert_eq!(parse_einheit("N\u{b7}m"), parse_einheit("N\u{22c5}m"));
        assert_eq!(parse_einheit("N×m"), parse_einheit("N*m"));
        // − U+2212 and -
        assert_eq!(parse_einheit("s^\u{2212}1"), parse_einheit("s^-1"));
        // ² and ^2, ³ and ^3
        assert_eq!(parse_einheit("m/s²"), parse_einheit("m/s^2"));
        assert_eq!(parse_einheit("m³"), parse_einheit("m^3"));
        assert_eq!(dim("N\u{22c5}m"), "m^2 kg s^-2");
    }

    #[test]
    fn angstroem() {
        assert!(close(faktor("Å"), 1e-10));
        assert!(close(faktor("Angstrom"), 1e-10));
        assert_eq!(dim("Å"), "m");
        // Ångström sign U+212B, `A` with combining ring U+030A, LaTeX `\AA`.
        assert_eq!(parse_einheit("\u{212b}"), parse_einheit("Å"));
        assert_eq!(parse_einheit("A\u{30a}"), parse_einheit("Å"));
        assert_eq!(parse_einheit(r"\AA"), parse_einheit("Å"));
        assert!(close(faktor("1/Å"), 1e10));
        assert!(close(faktor("Å^-1"), 1e10));
        // `A` alone stays ampere.
        assert_eq!(dim("A"), "A");
    }

    #[test]
    fn tera_and_femto() {
        assert!(close(faktor("THz"), 1e12));
        assert!(close(faktor("fs"), 1e-15));
        assert!(close(faktor("TW"), 1e12));
        // `T` alone is tesla, `F` farad.
        assert_eq!(faktor("T"), 1.0);
        assert_eq!(dim("T"), "kg s^-2 A^-1");
        assert!(close(faktor("fF"), 1e-15));
    }

    #[test]
    fn bracket_group_in_the_denominator() {
        assert_eq!(parse_einheit("J/(mol K)"), parse_einheit("J/mol K"));
        assert_eq!(parse_einheit("J/(mol*K)"), parse_einheit("J mol^-1 K^-1"));
        assert_eq!(parse_einheit("J/(K·mol)"), parse_einheit("J/mol K"));
        assert_eq!(parse_einheit("m^2/(V s)"), parse_einheit("m^2/V s"));
        assert_eq!(parse_einheit("m^2/( V s )"), parse_einheit("m^2/V s"));
        assert_eq!(parse_einheit("1/(m s)"), parse_einheit("m^-1 s^-1"));
        assert_eq!(dim(r"J/(mol\,K)"), "m^2 kg s^-2 K^-1 mol^-1");
        // Exponents inside the bracket still work.
        assert_eq!(dim("kg/(m s^2)"), dim("Pa"));
        for kaputt in [
            "(J)/mol",
            "J (mol)",
            "J/mol (K)",
            "J/(mol K",
            "J/mol K)",
            "J/()",
            "J/(mol) K",
            "J/(mol)^2",
            "J/((mol))",
            "J/(mol/K)",
        ] {
            assert!(parse_einheit(kaputt).is_err(), "{kaputt}");
        }
    }

    #[test]
    fn errors() {
        assert!(parse_einheit("").is_err());
        assert!(parse_einheit("m/s/s").is_err());
        assert!(parse_einheit("/s").is_err());
        assert!(parse_einheit("m/").is_err());
        assert!(parse_einheit("2 m").is_err());
        assert!(parse_einheit("m^").is_err());
        assert!(parse_einheit("m^x").is_err());
        assert!(parse_einheit("sek").is_err());
        assert!(parse_einheit("m^99999999999999999999").is_err());
        assert!(parse_einheit("eV^1000").is_err());
        assert!(parse_einheit("Tm^1000").is_err());
        assert!(parse_einheit("m + s").is_err());
        let msg = parse_einheit("sek").unwrap_err();
        assert!(msg.contains("sek"), "{msg}");
    }
}
