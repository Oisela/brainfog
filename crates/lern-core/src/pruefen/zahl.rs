//! Number answers: `3,14 s`, `3142 ms`, `2,5 \cdot 10^{3}\,\mathrm{m}`, `3·10³ m` …
//! compared in SI within the tolerance of the lesson.

use std::collections::{BTreeMap, BTreeSet};

use super::ausdruck::{parse_lesart, Lesart};
use super::einheit::{parse_einheit, Einheit};
use super::zeichen::{normalisiere, Cursor};
use super::{benannte_faktoren, rechte_seite, Bewertung};

/// Floating-point slack that is always allowed on top of the lesson's tolerance,
/// so `70 cm` equals `0.7 m` even with `toleranz: 0`.
const REL_RUNDUNG: f64 = 1e-12;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Toleranz {
    Relativ(f64),
    /// In the unit of `wert`.
    Absolut(f64),
}

fn parse_toleranz(t: Option<&str>) -> Result<Toleranz, String> {
    let Some(t) = t.map(str::trim) else {
        return Ok(Toleranz::Relativ(0.01));
    };
    let (zahl, relativ) = match t.strip_suffix('%') {
        Some(z) => (z.trim(), true),
        None => (t, false),
    };
    let v: f64 = zahl
        .replace(',', ".")
        .parse()
        .map_err(|_| format!("Toleranz „{t}“ ist weder „2%“ noch eine Zahl."))?;
    if !v.is_finite() || v < 0.0 {
        return Err(format!("Toleranz „{t}“ muss positiv sein."));
    }
    Ok(if relativ {
        Toleranz::Relativ(v / 100.0)
    } else {
        Toleranz::Absolut(v)
    })
}

/// Allowed deviation around `bezug`, in the unit of `bezug`.
pub(super) fn abweichung(toleranz: Option<&str>, bezug: f64) -> Result<f64, String> {
    Ok(match parse_toleranz(toleranz)? {
        Toleranz::Relativ(r) => r * bezug.abs(),
        Toleranz::Absolut(a) => a,
    })
}

pub(super) struct Ziel {
    si: f64,
    einheit: Einheit,
    /// Allowed deviation in SI.
    toleranz: f64,
}

fn ziel(wert: f64, einheit: &str, toleranz: Option<&str>) -> Result<Ziel, String> {
    if !wert.is_finite() {
        return Err("Der erwartete Wert ist keine endliche Zahl.".into());
    }
    let einheit = parse_einheit(einheit).map_err(|e| format!("Einheit „{einheit}“: {e}"))?;
    let si = wert * einheit.faktor;
    let toleranz = match parse_toleranz(toleranz)? {
        Toleranz::Relativ(r) => r * si.abs(),
        Toleranz::Absolut(a) => a * einheit.faktor,
    } + REL_RUNDUNG * si.abs();
    if !si.is_finite() || !toleranz.is_finite() {
        return Err("Der erwartete Wert ist zu groß.".into());
    }
    Ok(Ziel {
        si,
        einheit,
        toleranz,
    })
}

pub(super) fn pruefe_erwartet_zahl(
    wert: f64,
    einheit: &str,
    toleranz: Option<&str>,
) -> Result<(), String> {
    let z = ziel(wert, einheit, toleranz)?;
    if z.toleranz == 0.0 && z.si == 0.0 {
        return Err(
            "Bei „wert: 0“ braucht es eine absolute Toleranz, sonst zählt nur exakt 0.".into(),
        );
    }
    if z.si != 0.0 && z.toleranz >= z.si.abs() {
        return Err(
            "Toleranz so groß wie der Wert, dann zählt auch 0 als richtig. Gemeint vielleicht „1%“?"
                .into(),
        );
    }
    Ok(())
}

pub(super) fn pruefe_zahl(
    wert: f64,
    einheit: &str,
    toleranz: Option<&str>,
    eingabe: &str,
) -> Bewertung {
    match ziel(wert, einheit, toleranz) {
        Ok(z) => vergleiche(&z, eingabe),
        Err(e) => Bewertung::fehler_in_lektion(&e),
    }
}

/// The wrong number of a Fehlbild as a target, compared with the tolerance of the
/// real answer. A relative tolerance scales with the wrong value. An absolute one
/// keeps its SI size; only for a Fehlbild of another dimension (`3,14 Hz` instead
/// of seconds) is the number taken in the Fehlbild's own unit.
pub(super) fn fehlbild_ziel(
    wert: f64,
    einheit: &str,
    toleranz: Option<&str>,
    fehlbild: &str,
) -> Result<Ziel, String> {
    let echt = ziel(wert, einheit, toleranz)?;
    let (zahl, einheit) = lies_zahl(fehlbild)?;
    let einheit = einheit.unwrap_or(Einheit::EINS);
    let si = zahl * einheit.faktor;
    let toleranz = match parse_toleranz(toleranz)? {
        Toleranz::Relativ(r) => r * si.abs(),
        Toleranz::Absolut(_) if einheit.dim == echt.einheit.dim => echt.toleranz,
        Toleranz::Absolut(a) => a * einheit.faktor,
    } + REL_RUNDUNG * si.abs();
    if !si.is_finite() || !toleranz.is_finite() {
        return Err("Der erwartete Wert ist zu groß.".into());
    }
    Ok(Ziel {
        si,
        einheit,
        toleranz,
    })
}

pub(super) fn vergleiche(z: &Ziel, eingabe: &str) -> Bewertung {
    let (zahl, einheit) = match lies_zahl(eingabe) {
        Ok(x) => x,
        // A dimensionless answer may be written as a calculation: `1/2`,
        // `\frac35`, `1-1/e`, `2/sqrt(14)`, `2^6`.
        Err(e) => match z.einheit.dim.is_eins().then(|| rechnung(eingabe)).flatten() {
            Some(wert) => (wert, None),
            None => return Bewertung::unlesbar(e),
        },
    };
    let einheit = match einheit {
        Some(e) => e,
        None if z.einheit.dim.is_eins() => Einheit::EINS,
        None => return Bewertung::einheit("Die Einheit fehlt."),
    };
    if einheit.dim != z.einheit.dim {
        return Bewertung::einheit(format!(
            "Die Einheit passt nicht: deine Eingabe hat die Einheit {}.",
            einheit.dim
        ));
    }
    let si = zahl * einheit.faktor;
    if !si.is_finite() {
        return Bewertung::falsch(None);
    }
    if (si - z.si).abs() <= z.toleranz {
        return Bewertung::richtig();
    }
    // If 0 lies within the tolerance (`wert: 0`), every multiple of the expected
    // value would match a factor too; there is no factor error then.
    if z.si.abs() > z.toleranz {
        // input = f × expected, within the tolerance scaled by the same factor.
        for (f, _) in benannte_faktoren() {
            if (si - f * z.si).abs() <= f.abs() * z.toleranz {
                return Bewertung::faktor(f);
            }
        }
    }
    Bewertung::falsch(None)
}

/// Value of a calculation without symbols, read by the expression parser. `None`
/// if it is no such calculation, or if it is ambiguous (`1/2π`).
fn rechnung(eingabe: &str) -> Option<f64> {
    let text = rechte_seite(eingabe).ok()?;
    let geparst = parse_lesart(&text, &BTreeSet::new(), Lesart::Standard).ok()?;
    if geparst.mehrdeutig {
        return None;
    }
    let wert = geparst.expr.eval(&BTreeMap::new());
    wert.is_finite().then_some(wert)
}

const MAX_LATEX_TIEFE: usize = 32;

/// Turns what [`normalisiere`] leaves into the plain unit grammar:
/// `\frac{m}{s^2}` → ` m / s^2 `, `s^{-2}` → `s^ -2 `.
fn ohne_latex(text: &str) -> Result<String, String> {
    ohne_latex_tiefe(text, 0)
}

fn ohne_latex_tiefe(text: &str, tiefe: usize) -> Result<String, String> {
    if tiefe > MAX_LATEX_TIEFE {
        return Err("Der Ausdruck ist zu tief verschachtelt.".into());
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '{' | '}' => out.push(' '),
            '\\' => {
                let start = i + 1;
                let mut end = start;
                while end < chars.len() && chars[end].is_ascii_alphabetic() {
                    end += 1;
                }
                let name: String = chars[start..end].iter().collect();
                if name != "frac" {
                    return Err(format!(
                        "Den LaTeX-Befehl „\\{name}“ kenne ich in einer Zahl nicht."
                    ));
                }
                let (zaehler, weiter) = gruppe(&chars, end)?;
                let (nenner, weiter) = gruppe(&chars, weiter)?;
                out.push(' ');
                out.push_str(&ohne_latex_tiefe(&zaehler, tiefe + 1)?);
                out.push_str(" / ");
                out.push_str(&ohne_latex_tiefe(&nenner, tiefe + 1)?);
                out.push(' ');
                i = weiter;
                continue;
            }
            c => out.push(c),
        }
        i += 1;
    }
    Ok(out)
}

/// Content of the `{…}` group starting at `i` (after whitespace) and the index
/// after it.
fn gruppe(chars: &[char], mut i: usize) -> Result<(String, usize), String> {
    while i < chars.len() && chars[i].is_whitespace() {
        i += 1;
    }
    if chars.get(i) != Some(&'{') {
        return Err("Nach „\\frac“ fehlt „{“.".into());
    }
    let mut depth = 0;
    for (j, &c) in chars.iter().enumerate().skip(i) {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok((chars[i + 1..j].iter().collect(), j + 1));
                }
            }
            _ => {}
        }
    }
    Err("Eine „{“ wird nicht geschlossen.".into())
}

/// Reads a number with optional unit. A missing unit is `None`. Point and comma
/// are decimal separators; there are no thousands separators.
pub(super) fn lies_zahl(eingabe: &str) -> Result<(f64, Option<Einheit>), String> {
    let unlesbar = || format!("„{}“ kann ich nicht als Zahl lesen.", eingabe.trim());
    let text = ohne_latex(&normalisiere(&rechte_seite(eingabe)?)?)?;
    let mut cur = Cursor::new(&text);
    cur.skip_ws();
    let mut num = String::new();
    match cur.peek() {
        Some('-') => {
            num.push('-');
            cur.pos += 1;
        }
        Some('+') => cur.pos += 1,
        _ => {}
    }
    cur.skip_ws();
    let mantissa_start = num.len();
    cur.digits(&mut num);
    if matches!(cur.peek(), Some('.' | ',')) && cur.peek_at(1).is_some_and(|c| c.is_ascii_digit()) {
        num.push('.');
        cur.pos += 1;
        cur.digits(&mut num);
    }
    if num.len() == mantissa_start {
        return Err(unlesbar());
    }
    let mantissa_is_ten = &num[mantissa_start..] == "10";
    // `2.5e3`, but not the `e` of `eV`.
    if matches!(cur.peek(), Some('e' | 'E')) {
        let digit_at = |k| cur.peek_at(k).is_some_and(|c: char| c.is_ascii_digit());
        let sign = matches!(cur.peek_at(1), Some('+' | '-'));
        if digit_at(1) || (sign && digit_at(2)) {
            num.push('e');
            cur.pos += 1;
            if let Some(c @ ('+' | '-')) = cur.peek() {
                num.push(c);
                cur.pos += 1;
            }
            cur.digits(&mut num);
        }
    }
    let mut value: f64 = num.parse().map_err(|_| unlesbar())?;
    let save = cur.pos;
    cur.skip_ws();
    if mantissa_is_ten && cur.peek() == Some('^') {
        // `10^3 m`: the number is a bare power of ten.
        cur.pos += 1;
        let k = cur.int_exponent().ok_or_else(unlesbar)?;
        value = value.signum() * 10f64.powf(k as f64);
    } else if cur.peek() == Some('*') {
        cur.pos += 1;
        cur.skip_ws();
        let ten = cur.peek() == Some('1')
            && cur.peek_at(1) == Some('0')
            && !cur.peek_at(2).is_some_and(|c| c.is_ascii_digit());
        if ten {
            cur.pos += 2;
            cur.skip_ws();
            if cur.peek() != Some('^') {
                return Err(unlesbar());
            }
            cur.pos += 1;
            let k = cur.int_exponent().ok_or_else(unlesbar)?;
            value *= 10f64.powf(k as f64);
        } else {
            // A `*` before the unit (`3 * s`) is just a separator.
            cur.pos = save;
        }
    } else {
        cur.pos = save;
    }
    if !value.is_finite() {
        return Err(unlesbar());
    }
    let rest = cur.rest();
    let rest = rest.trim();
    if rest.is_empty() {
        return Ok((value, None));
    }
    // `1/2`, `2^6`, `1-1/e`: a calculation, not a unit. A unit after the number
    // starts with a letter or `1` (`1/s`), never with an operator.
    let mut zeichen = rest.chars();
    let erstes = zeichen.next();
    let danach = zeichen.as_str().trim_start().chars().next();
    let rechenzeichen = matches!(erstes, Some('^' | '+' | '-'))
        || (erstes == Some('/') && danach.is_some_and(|c| c.is_ascii_digit() || c == '('));
    if rechenzeichen {
        return Err(format!(
            "„{}“ kann ich nicht als Zahl lesen. Rechne Brüche und Potenzen bitte aus und gib den Wert als Dezimalzahl ein, z. B. „0,5“ statt „1/2“.",
            eingabe.trim().trim_matches('$')
        ));
    }
    let einheit = parse_einheit(rest).map_err(|e| {
        format!(
            "„{}“ kann ich nicht lesen. {e}",
            eingabe.trim().trim_matches('$')
        )
    })?;
    Ok((value, Some(einheit)))
}

#[cfg(test)]
// 3.14 and 3.1416 are learner approximations of π on purpose.
#[allow(clippy::approx_constant)]
mod tests {
    use std::f64::consts::PI;

    use super::super::Ergebnis;
    use super::*;

    #[test]
    fn zero_expected_has_no_factor_errors() {
        // With `wert: 0` every multiple of 0 is 0; a wrong number is just wrong.
        let b = pruefe_zahl(0.0, "m", Some("0.01"), "5 m");
        assert_eq!(b.ergebnis, Ergebnis::Falsch);
        assert_eq!(
            ergebnis(0.0, "m", Some("0.01"), "-0.005 m"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(0.0, "m", Some("0.01"), "0.5 m"), Ergebnis::Falsch);
    }

    #[test]
    fn zero_tolerance_still_allows_rounding() {
        assert_eq!(ergebnis(0.7, "m", Some("0"), "70 cm"), Ergebnis::Richtig);
        assert_eq!(ergebnis(0.7, "m", Some("0%"), "700 mm"), Ergebnis::Richtig);
        assert_eq!(ergebnis(0.7, "m", Some("0"), "0.7001 m"), Ergebnis::Falsch);
    }

    #[test]
    fn superscript_powers_of_ten() {
        assert_eq!(lies("3·10³ m").0, 3000.0);
        assert_eq!(lies("3×10⁻³ m").0, 0.003);
        assert_eq!(lies("10⁻³ m").0, 0.001);
        assert_eq!(lies("2,5 \\cdot 10^{-3} m").0, 0.0025);
        assert_eq!(ergebnis(3000.0, "m", None, "3·10³ m"), Ergebnis::Richtig);
    }

    /// Value and unit (as `faktor dim`) of a learner input.
    fn lies(text: &str) -> (f64, Option<String>) {
        let (v, e) = lies_zahl(text).unwrap();
        (v, e.map(|e| format!("{} {}", e.faktor, e.dim)))
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-12 * b.abs()
    }

    fn ergebnis(wert: f64, einheit: &str, toleranz: Option<&str>, eingabe: &str) -> Ergebnis {
        pruefe_zahl(wert, einheit, toleranz, eingabe).ergebnis
    }

    #[test]
    fn reads_comma_point_and_sign() {
        assert_eq!(lies("3,14 s"), (3.14, Some("1 s".into())));
        assert_eq!(lies("3.14s"), (3.14, Some("1 s".into())));
        assert_eq!(lies("-2,5"), (-2.5, None));
        assert_eq!(lies("−2,5"), (-2.5, None));
        assert_eq!(lies(".5"), (0.5, None));
        assert_eq!(lies("+7"), (7.0, None));
    }

    #[test]
    fn reads_scientific_notation() {
        assert_eq!(lies("2.5e3 m").0, 2500.0);
        assert_eq!(lies("2.5E-3 m").0, 0.0025);
        assert_eq!(lies("2,5 \\cdot 10^{3}\\,\\mathrm{m}").0, 2500.0);
        assert_eq!(lies("2,5 * 10^-3 m").0, 0.0025);
        assert_eq!(lies("2,5·10^(-3) m").0, 0.0025);
        assert_eq!(lies("1.2 \\times 10^{-3} kg").0, 0.0012);
        assert_eq!(lies("10^3 m").0, 1000.0);
        // The `e` of `eV` is not an exponent.
        let (v, e) = lies("2.5eV");
        assert_eq!(v, 2.5);
        assert!(e.unwrap().ends_with("m^2 kg s^-2"));
    }

    #[test]
    fn reads_latex_units() {
        assert_eq!(lies("3.1 \\mathrm{s}"), (3.1, Some("1 s".into())));
        assert_eq!(lies("$3.1\\,\\mathrm{s}$"), (3.1, Some("1 s".into())));
        assert_eq!(lies("$3{,}1\\,\\text{s}$"), (3.1, Some("1 s".into())));
        assert_eq!(lies("9.81 \\frac{m}{s^2}").1, Some("1 m s^-2".into()));
        assert_eq!(lies("9.81 \\mathrm{m\\,s^{-2}}").1, Some("1 m s^-2".into()));
        assert_eq!(lies("5 \\mathrm{k\\Omega}").1, lies("5 kOhm").1);
        assert_eq!(lies("5 \\mu F").1, lies("5 uF").1);
        assert_eq!(lies("3 * s").1, Some("1 s".into()));
        assert_eq!(lies("T = 3,14 s").0, 3.14);
    }

    #[test]
    fn unreadable_numbers() {
        for kaputt in [
            "",
            "s",
            "drei",
            "3,14 sek",
            "3.14 s s/m/m",
            "1 000 m",
            "\\pi s",
            "3,14 \\hat{s}",
        ] {
            assert!(lies_zahl(kaputt).is_err(), "{kaputt:?}");
        }
    }

    #[test]
    fn tolerance_forms() {
        assert_eq!(parse_toleranz(None), Ok(Toleranz::Relativ(0.01)));
        assert_eq!(parse_toleranz(Some("2%")), Ok(Toleranz::Relativ(0.02)));
        assert_eq!(parse_toleranz(Some("2 %")), Ok(Toleranz::Relativ(0.02)));
        assert_eq!(parse_toleranz(Some("0.05")), Ok(Toleranz::Absolut(0.05)));
        assert_eq!(parse_toleranz(Some("0,05")), Ok(Toleranz::Absolut(0.05)));
        assert!(parse_toleranz(Some("-1%")).is_err());
        assert!(parse_toleranz(Some("viel")).is_err());
    }

    #[test]
    fn compares_in_si_with_prefixes() {
        assert_eq!(ergebnis(3.1416, "s", None, "3142 ms"), Ergebnis::Richtig);
        assert_eq!(ergebnis(3.1416, "s", None, "314 cm"), Ergebnis::Einheit);
        assert_eq!(ergebnis(1.5, "m", None, "150 cm"), Ergebnis::Richtig);
        assert_eq!(ergebnis(1.5, "m", None, "1500 mm"), Ergebnis::Richtig);
        assert_eq!(ergebnis(1.5, "m", None, "0,0015 km"), Ergebnis::Richtig);
        assert_eq!(ergebnis(2.0, "kN", None, "2000 N"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(2.0, "kN", None, "2000 kg m/s^2"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(9.81, "m/s^2", None, "9,81 m s^-2"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(1.0, "eV", None, "1.602e-19 J"), Ergebnis::Richtig);
        assert_eq!(ergebnis(5.0, "kOhm", None, "5000 Ω"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(5.0, "kOhm", None, "5 k\u{2126}"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(3.0, "µF", None, "3 \u{3bc}F"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(3.0, "N m", None, "3 N\u{22c5}m"),
            Ergebnis::Richtig
        );
    }

    #[test]
    fn equivalent_characters_in_input_and_unit() {
        let g = |einheit: &str, eingabe: &str| ergebnis(9.81, einheit, None, eingabe);
        assert_eq!(g("m/s^2", "9,81 m/s²"), Ergebnis::Richtig);
        assert_eq!(g("m/s²", "9,81 m/s^2"), Ergebnis::Richtig);
        assert_eq!(g("m s^-2", "9,81 m s^\u{2212}2"), Ergebnis::Richtig);
        assert_eq!(g("m s^-2", "9,81 m\u{22c5}s^-2"), Ergebnis::Richtig);
        assert_eq!(g("m s^-2", "9,81 m\u{b7}s^-2"), Ergebnis::Richtig);
        assert_eq!(g("m s^-2", "9,81 m×s^-2"), Ergebnis::Richtig);
        assert_eq!(g("m s^-2", "9,81 m*s^-2"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(-2.0, "m³", None, "\u{2212}2 m^3"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(-2.0, "m^3", None, "-2 m³"), Ergebnis::Richtig);
        assert_eq!(ergebnis(2.0, "kΩ", None, "2 k\u{2126}"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(2.0, "\u{b5}s", None, "2 \u{3bc}s"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(2.5e3, "m", None, "2,5 × 10^3 m"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(2.5e3, "m", None, "2,5 \u{22c5} 10^3 m"),
            Ergebnis::Richtig
        );
    }

    #[test]
    fn unknown_unit_is_unreadable() {
        let b = pruefe_zahl(3.1416, "s", None, "3,14 sek");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.unwrap().contains("sek"));
    }

    #[test]
    fn relative_and_absolute_tolerance() {
        // Default 1 %.
        assert_eq!(ergebnis(100.0, "m", None, "100.9 m"), Ergebnis::Richtig);
        assert_eq!(ergebnis(100.0, "m", None, "101.1 m"), Ergebnis::Falsch);
        assert_eq!(
            ergebnis(100.0, "m", Some("2%"), "101.9 m"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(100.0, "m", Some("2%"), "97 m"), Ergebnis::Falsch);
        // Absolute in the unit of `wert`, also when the input uses another prefix.
        assert_eq!(
            ergebnis(10.0, "cm", Some("0.5"), "10.4 cm"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(10.0, "cm", Some("0.5"), "104 mm"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(10.0, "cm", Some("0.5"), "10.6 cm"),
            Ergebnis::Falsch
        );
        assert_eq!(
            ergebnis(0.0, "m", Some("0.01"), "0.005 m"),
            Ergebnis::Richtig
        );
    }

    #[test]
    fn unit_errors() {
        assert_eq!(ergebnis(3.0, "s", None, "3"), Ergebnis::Einheit);
        assert_eq!(ergebnis(3.0, "s", None, "3 m"), Ergebnis::Einheit);
        assert_eq!(ergebnis(3.0, "N", None, "3 kg m/s"), Ergebnis::Einheit);
        let b = pruefe_zahl(3.0, "s", None, "3");
        assert_eq!(b.meldung.as_deref(), Some("Die Einheit fehlt."));
        // Dimensionless: no unit needed, `rad` and `1` are fine.
        assert_eq!(ergebnis(0.5, "1", None, "0,5"), Ergebnis::Richtig);
        assert_eq!(ergebnis(0.5, "rad", None, "0,5"), Ergebnis::Richtig);
        assert_eq!(ergebnis(0.5, "1", None, "0,5 rad"), Ergebnis::Richtig);
        assert_eq!(ergebnis(0.5, "1", None, "0,5 m"), Ergebnis::Einheit);
    }

    #[test]
    fn factor_and_sign_errors() {
        let b = pruefe_zahl(2.0, "m", None, "-2 m");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        assert_eq!(b.faktor, Some(-1.0));
        let faktor = |e: &str| pruefe_zahl(2.0, "m", None, e).faktor.unwrap();
        assert_eq!(faktor("4 m"), 2.0);
        assert_eq!(faktor("1 m"), 0.5);
        assert!(close(faktor("6.2832 m"), PI));
        assert!(close(faktor("0.6366 m"), 1.0 / PI));
        assert!(close(faktor("12.566 m"), 2.0 * PI));
        assert!(close(faktor("0.3183 m"), 1.0 / (2.0 * PI)));
        assert_eq!(faktor("2000 m"), 1e3);
        assert_eq!(faktor("2 mm"), 1e-3);
        assert_eq!(faktor("2 km"), 1e3);
        assert_eq!(ergebnis(2.0, "m", None, "3 m"), Ergebnis::Falsch);
        assert_eq!(ergebnis(2.0, "m", None, "-4 m"), Ergebnis::Falsch);
    }

    #[test]
    fn broken_expectation() {
        let b = pruefe_zahl(2.0, "sek", None, "2 s");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.unwrap().contains("Lektion"));
        assert!(pruefe_erwartet_zahl(2.0, "s", Some("1%")).is_ok());
        assert!(pruefe_erwartet_zahl(2.0, "s", Some("x")).is_err());
        assert!(pruefe_erwartet_zahl(f64::NAN, "s", None).is_err());
        assert!(pruefe_erwartet_zahl(0.0, "s", None).is_err());
        assert!(pruefe_erwartet_zahl(0.0, "s", Some("0.1")).is_ok());
        // An absolute tolerance as large as the value accepts 0 as right.
        let e = pruefe_erwartet_zahl(1.6e-19, "C", Some("0.01")).unwrap_err();
        assert!(e.contains("1%"), "{e}");
        assert!(pruefe_erwartet_zahl(2.0, "m", Some("2")).is_err());
        assert!(pruefe_erwartet_zahl(2.0, "m", Some("100%")).is_err());
        assert!(pruefe_erwartet_zahl(2.0, "m", Some("1.9")).is_ok());
        let tief = "\\frac{".repeat(64) + "1" + "}{1}".repeat(64).as_str();
        assert!(ohne_latex(&tief).is_err());
    }
}
