//! Calculator for the tutor (0.8.21, "Rechenwerkzeug"): put numbers with units
//! into an expression, or integrate one numerically. The AI only calls this; the
//! number and its unit come from the code. No symbolic algebra (no rearranging,
//! no derivatives).
//!
//! Values are given as text like `9.81 m/s^2` and computed in SI. The result is
//! in SI base units, or in the unit asked for (`kJ`), which must fit.
//!
//! [`schritte`] checks a chain of rearrangements step by step (#2269), so the tutor
//! shows how A becomes B with every step checked by the code.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use super::ausdruck::{self, DimModus, Expr, Lesart};
use super::dim::Dim;
use super::einheit::{parse_einheit, Einheit};
use super::{zahl, Ausdruck, Bewertung, MAX_EINGABE, MEHRDEUTIG};

/// A computed value with its unit.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Wert {
    /// Value in `einheit`.
    pub wert: f64,
    /// The unit asked for, or SI base units (`kg m s^-2`, `1` for none).
    pub einheit: String,
}

/// Puts `werte` (symbol → number with unit) into `ausdruck`.
pub fn einsetzen(
    ausdruck: &str,
    werte: &BTreeMap<String, String>,
    ziel: Option<&str>,
) -> Result<Wert, String> {
    let g = Groessen::lies(werte)?;
    let (expr, dim) = g.parse(ausdruck, &BTreeMap::new())?;
    ausgabe(expr.eval(&g.vals), dim, ziel)
}

/// Integrates `ausdruck` over `variable` from `von` to `bis`. A bound is a
/// number with unit (`2 m`) or an expression in `werte` (`pi`, `L/2`); a bare
/// `0` takes the unit of the other bound. The result's unit is that of the
/// integrand times that of the variable.
pub fn integral(
    ausdruck: &str,
    variable: &str,
    von: &str,
    bis: &str,
    werte: &BTreeMap<String, String>,
    ziel: Option<&str>,
) -> Result<Wert, String> {
    ausdruck::pruefe_symbolname(variable)?;
    if werte.contains_key(variable) {
        return Err(format!(
            "„{variable}“ ist die Integrationsvariable und darf keinen Wert haben."
        ));
    }
    let g = Groessen::lies(werte)?;
    let (a, da) = g.grenze(von)?;
    let (b, db) = g.grenze(bis)?;
    let dx = match (da, db) {
        (Some(x), Some(y)) if x != y => {
            return Err(format!(
                "Die Grenzen haben verschiedene Einheiten: {x} und {y}."
            ))
        }
        (Some(x), _) | (_, Some(x)) => x,
        (None, None) => Dim::EINS,
    };
    let (expr, df) = g.parse(ausdruck, &BTreeMap::from([(variable.to_string(), dx)]))?;
    let mut vals = g.vals.clone();
    let mut f = |x: f64| {
        vals.insert(variable.to_string(), x);
        expr.eval(&vals)
    };
    let wert = simpson(&mut f, a, b)?;
    let dim = df
        .mul(&dx)
        .ok_or("Die Einheit des Integrals ist zu verschachtelt.")?;
    ausgabe(wert, dim, ziel)
}

/// Checks a chain of rearrangements (#2269, #2754): every step against the one before.
/// Entry `i` judges `schritte[i]` → `schritte[i + 1]`. Supports both symbolic expressions,
/// rearranged equations (`F = m * a` → `a = F / m`), and unit conversions (`3.6 km/h` → `1 m/s`).
pub fn schritte(schritte: &[String], symbole: &[String]) -> Result<Vec<Bewertung>, String> {
    if schritte.len() < 2 || schritte.len() > 50 {
        return Err("`schritte` sind 2 bis 50 Ausdrücke, von A bis B.".into());
    }
    if schritte.iter().any(|s| s.chars().count() > MAX_EINGABE) {
        return Err("Ein Schritt ist zu lang.".into());
    }
    let einheiten: BTreeMap<String, String> = symbole
        .iter()
        .map(|s| (s.clone(), "1".to_string()))
        .collect();
    let kontext = (!symbole.is_empty()).then(|| {
        use crate::cortex::{Einheitensystem, MatheKontext, SymbolBedeutung};
        MatheKontext {
            einheitensystem: Einheitensystem::Dimensionslos,
            symbole: symbole
                .iter()
                .map(|s| (s.clone(), SymbolBedeutung::default()))
                .collect(),
            ..MatheKontext::default()
        }
    });
    let via_pruefkern = |a: &str, b: &str| -> Bewertung {
        use crate::schrittpruefung::{pruefe_ausdruecke, Fehlerklasse, PruefUrteil};
        match pruefe_ausdruecke(a, b, kontext.as_ref()) {
            PruefUrteil::Korrekt => Bewertung::richtig(),
            PruefUrteil::Fehler(f) => match f.fehlerklasse {
                Fehlerklasse::Einheit => Bewertung::einheit(f.hinweis),
                Fehlerklasse::Vorzeichen => Bewertung::faktor(-1.0),
                Fehlerklasse::Faktor | Fehlerklasse::Aequivalenz => {
                    Bewertung::falsch(Some(f.hinweis))
                }
                Fehlerklasse::Syntax => Bewertung::unlesbar(f.hinweis),
            },
            PruefUrteil::Unentscheidbar { grund, .. } => Bewertung::unlesbar(grund),
        }
    };
    let beide_gleichungen_verschiedene_links = |a: &str, b: &str| -> bool {
        match (a.split_once('='), b.split_once('=')) {
            (Some((la, _)), Some((lb, _))) => la.trim() != lb.trim(),
            _ => false,
        }
    };
    let paar = |a: &str, b: &str| -> Bewertung {
        if einheiten.is_empty() || beide_gleichungen_verschiedene_links(a, b) {
            return via_pruefkern(a, b);
        }
        let ausdruck_res = super::rechte_seite(a).and_then(|rhs| {
            let ziel = Ausdruck::vorbereiten(&rhs, &einheiten, None, ausdruck::DimModus::Eingabe)?;
            Ok(super::vergleiche_ausdruck(&ziel, b))
        });
        match ausdruck_res {
            Ok(b_res) if b_res.ergebnis != super::Ergebnis::Unlesbar => b_res,
            _ => via_pruefkern(a, b),
        }
    };
    Ok(schritte.windows(2).map(|p| paar(&p[0], &p[1])).collect())
}

/// The given symbols as SI values and dimensions.
struct Groessen {
    vals: BTreeMap<String, f64>,
    dims: BTreeMap<String, Dim>,
}

impl Groessen {
    fn lies(werte: &BTreeMap<String, String>) -> Result<Self, String> {
        let mut g = Groessen {
            vals: BTreeMap::new(),
            dims: BTreeMap::new(),
        };
        for (name, text) in werte {
            ausdruck::pruefe_symbolname(name)?;
            if text.chars().count() > MAX_EINGABE {
                return Err(format!("Der Wert von „{name}“ ist zu lang."));
            }
            let (v, e) = zahl::lies_zahl(text).map_err(|f| format!("„{name}“: {f}"))?;
            let e = e.unwrap_or(Einheit::EINS);
            let si = v * e.faktor;
            if !si.is_finite() {
                return Err(format!("Der Wert von „{name}“ ist zu groß."));
            }
            g.vals.insert(name.clone(), si);
            g.dims.insert(name.clone(), e.dim);
        }
        Ok(g)
    }

    /// Parses `text` with the given symbols plus `extra` (the integration
    /// variable) and checks its dimension strictly, so `ln(2 m)` is refused
    /// instead of giving a number that depends on the unit.
    fn parse(&self, text: &str, extra: &BTreeMap<String, Dim>) -> Result<(Expr, Dim), String> {
        if text.chars().count() > MAX_EINGABE {
            return Err("Der Ausdruck ist zu lang.".into());
        }
        let mut dims = self.dims.clone();
        dims.extend(extra.iter().map(|(k, v)| (k.clone(), *v)));
        let namen: BTreeSet<String> = dims.keys().cloned().collect();
        let mut normal = BTreeMap::new();
        for name in &namen {
            if let Some(alt) = normal.insert(ausdruck::normalisiere_symbol(name), name) {
                return Err(format!(
                    "Die Symbole „{alt}“ und „{name}“ sind nicht unterscheidbar."
                ));
            }
        }
        let g = ausdruck::parse_lesart(text, &namen, Lesart::Standard)?;
        if g.mehrdeutig_eng {
            return Err(MEHRDEUTIG.into());
        }
        let dim = g.expr.dim(&dims, DimModus::Streng)?;
        Ok((g.expr, dim))
    }

    /// A bound in SI; its dimension is `None` for a bare `0`.
    fn grenze(&self, text: &str) -> Result<(f64, Option<Dim>), String> {
        let (v, dim) = match zahl::lies_zahl(text) {
            Ok((v, Some(e))) => (v * e.faktor, e.dim),
            Ok((v, None)) => (v, Dim::EINS),
            Err(_) => {
                let (expr, dim) = self.parse(text, &BTreeMap::new())?;
                (expr.eval(&self.vals), dim)
            }
        };
        if !v.is_finite() {
            return Err(format!(
                "Die Grenze „{}“ ist keine endliche Zahl.",
                text.trim()
            ));
        }
        let ohne_einheit = dim.is_eins() && zahl::lies_zahl(text).is_ok_and(|(_, e)| e.is_none());
        Ok((v, (!(v == 0.0 && ohne_einheit)).then_some(dim)))
    }
}

/// Converts the SI value into `ziel`, or names the SI base units.
fn ausgabe(wert: f64, dim: Dim, ziel: Option<&str>) -> Result<Wert, String> {
    if !wert.is_finite() {
        return Err(
            "Der Ausdruck ist bei diesen Werten nicht definiert (z. B. durch 0 geteilt).".into(),
        );
    }
    let Some(text) = ziel else {
        return Ok(Wert {
            wert,
            einheit: dim.to_string(),
        });
    };
    let z = parse_einheit(text).map_err(|f| format!("Einheit „{text}“: {f}"))?;
    if z.dim != dim {
        return Err(format!(
            "Das Ergebnis hat die Einheit {dim}, das passt nicht zu {text}."
        ));
    }
    let umgerechnet = wert / z.faktor;
    if !umgerechnet.is_finite() {
        return Err(format!("Das Ergebnis ist in der Einheit {text} zu groß."));
    }
    Ok(Wert {
        wert: umgerechnet,
        einheit: text.trim().to_string(),
    })
}

/// Pieces of the first pass: enough that a smooth integrand over a few periods
/// is resolved before the error estimate is trusted.
const STUECKE: usize = 16;
/// Relative accuracy; far below what a learner writes down.
const GENAU: f64 = 1e-10;
const TIEFE: u32 = 40;
const MAX_AUSWERTUNGEN: usize = 200_000;

/// Adaptive Simpson rule on `STUECKE` equal pieces. Gives up with a message
/// instead of a wrong number if the integrand is undefined or will not settle
/// (a pole at a bound, `1/x` over 0).
fn simpson(f: &mut dyn FnMut(f64) -> f64, a: f64, b: f64) -> Result<f64, String> {
    if a == b {
        return Ok(0.0);
    }
    let h = (b - a) / STUECKE as f64;
    if !h.is_finite() {
        return Err("Der Integrationsbereich ist zu groß.".into());
    }
    let mut s = Simpson {
        f,
        rest: MAX_AUSWERTUNGEN,
    };
    let mut teile = Vec::with_capacity(STUECKE);
    let mut groesse = 0.0;
    for i in 0..STUECKE {
        let (x0, x1) = (a + h * i as f64, a + h * (i + 1) as f64);
        let (f0, fm, f1) = (s.f(x0)?, s.f((x0 + x1) / 2.0)?, s.f(x1)?);
        groesse += (h / 6.0 * (f0.abs() + 4.0 * fm.abs() + f1.abs())).abs();
        if !groesse.is_finite() {
            return Err("Das Integral ist zu groß.".into());
        }
        teile.push((x0, x1, f0, fm, f1));
    }
    // Absolute tolerance from the size of |f|, so an integral that is 0 by
    // symmetry (sin over a period) still ends.
    let eps = (GENAU * groesse).max(f64::MIN_POSITIVE) / STUECKE as f64;
    let mut summe = 0.0;
    for (x0, x1, f0, fm, f1) in teile {
        let ganz = (x1 - x0) / 6.0 * (f0 + 4.0 * fm + f1);
        summe += s.schritt(x0, x1, f0, fm, f1, ganz, eps, TIEFE)?;
    }
    if !summe.is_finite() {
        return Err("Das Integral ist zu groß.".into());
    }
    Ok(summe)
}

struct Simpson<'a> {
    f: &'a mut dyn FnMut(f64) -> f64,
    rest: usize,
}

impl Simpson<'_> {
    fn f(&mut self, x: f64) -> Result<f64, String> {
        self.rest = self
            .rest
            .checked_sub(1)
            .ok_or("Das Integral konvergiert nicht (zu viele Schritte).")?;
        let y = (self.f)(x);
        if y.is_finite() {
            Ok(y)
        } else {
            Err(format!("Der Integrand ist bei {x} nicht definiert."))
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn schritt(
        &mut self,
        a: f64,
        b: f64,
        fa: f64,
        fm: f64,
        fb: f64,
        ganz: f64,
        eps: f64,
        tiefe: u32,
    ) -> Result<f64, String> {
        let m = (a + b) / 2.0;
        let (flm, frm) = (self.f((a + m) / 2.0)?, self.f((m + b) / 2.0)?);
        let links = (m - a) / 6.0 * (fa + 4.0 * flm + fm);
        let rechts = (b - m) / 6.0 * (fm + 4.0 * frm + fb);
        let delta = links + rechts - ganz;
        if delta.abs() <= 15.0 * eps {
            return Ok(links + rechts + delta / 15.0);
        }
        if tiefe == 0 {
            return Err("Das Integral konvergiert nicht (Pol oder Sprung im Bereich?).".into());
        }
        Ok(
            self.schritt(a, m, fa, flm, fm, links, eps / 2.0, tiefe - 1)?
                + self.schritt(m, b, fm, frm, fb, rechts, eps / 2.0, tiefe - 1)?,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pruefen::Ergebnis;

    fn w(paare: &[(&str, &str)]) -> BTreeMap<String, String> {
        paare
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn nah(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-8 * b.abs().max(1.0)
    }

    #[test]
    fn einsetzen_rechnet_in_si() {
        let r = einsetzen(
            "m g h",
            &w(&[("m", "2 kg"), ("g", "9.81 m/s^2"), ("h", "50 cm")]),
            None,
        )
        .unwrap();
        assert!(nah(r.wert, 9.81), "{r:?}");
        assert_eq!(r.einheit, "m^2 kg s^-2");
    }

    #[test]
    fn einsetzen_in_gewuenschte_einheit() {
        let r = einsetzen(
            "1/2 m v^2",
            &w(&[("m", "1 t"), ("v", "10 m/s")]),
            Some("kJ"),
        );
        // `t` is no unit of the format: the message must say which value failed.
        assert!(r.unwrap_err().contains("„m“"));
        let r = einsetzen(
            "1/2 m v^2",
            &w(&[("m", "1000 kg"), ("v", "0.01 km/s")]),
            Some("kJ"),
        )
        .unwrap();
        assert!(nah(r.wert, 50.0), "{r:?}");
        assert_eq!(r.einheit, "kJ");
    }

    #[test]
    fn falsche_einheit_wird_abgelehnt() {
        let werte = w(&[("m", "2 kg"), ("v", "3 m/s")]);
        assert!(einsetzen("m v", &werte, Some("J"))
            .unwrap_err()
            .contains("passt nicht"));
        assert!(einsetzen("m + v", &werte, None)
            .unwrap_err()
            .contains("dieselbe Einheit"));
        assert!(einsetzen("ln(m)", &werte, None).is_err());
    }

    #[test]
    fn fehlendes_symbol_und_division_durch_null() {
        assert!(einsetzen("x y", &w(&[("x", "1")]), None).is_err());
        assert!(einsetzen("1/x", &w(&[("x", "0")]), None)
            .unwrap_err()
            .contains("nicht definiert"));
    }

    #[test]
    fn integral_dimensionslos() {
        let r = integral("sin(x)", "x", "0", "pi", &BTreeMap::new(), None).unwrap();
        assert!(nah(r.wert, 2.0), "{r:?}");
        assert_eq!(r.einheit, "1");
        let r = integral("exp(-x^2)", "x", "-10", "10", &BTreeMap::new(), None).unwrap();
        assert!(nah(r.wert, std::f64::consts::PI.sqrt()), "{r:?}");
        // Zero by symmetry must end, not run into the depth limit.
        let r = integral("sin(x)", "x", "0", "2 pi", &BTreeMap::new(), None).unwrap();
        assert!(r.wert.abs() < 1e-9, "{r:?}");
    }

    #[test]
    fn integral_mit_einheiten() {
        // Work of a spring: ∫ k x dx from 0 to 10 cm = k/2 · 0.01 m² = 0.5 J.
        let r = integral("k x", "x", "0", "10 cm", &w(&[("k", "100 N/m")]), Some("J")).unwrap();
        assert!(nah(r.wert, 0.5), "{r:?}");
        // Bound as an expression in the given values.
        let r = integral(
            "k x",
            "x",
            "0",
            "L/2",
            &w(&[("k", "100 N/m"), ("L", "20 cm")]),
            None,
        )
        .unwrap();
        assert!(nah(r.wert, 0.5), "{r:?}");
        assert_eq!(r.einheit, "m^2 kg s^-2");
    }

    #[test]
    fn integral_lehnt_unsinn_ab() {
        let leer = BTreeMap::new();
        assert!(integral("x", "x", "1 m", "2 s", &leer, None)
            .unwrap_err()
            .contains("verschiedene Einheiten"));
        assert!(integral("1/x", "x", "-1", "1", &leer, None).is_err());
        assert!(integral("x", "x", "0", "1", &w(&[("x", "1")]), None).is_err());
        assert!(integral("x", "pi", "0", "1", &leer, None).is_err());
        assert!(einsetzen("x", &w(&[("x", "1e300 m")]), Some("fm")).is_err());
    }

    #[test]
    fn schritte_prueft_jede_umformung() {
        let sym = |n: &[&str]| n.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let k = |t: &[&str]| t.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // A → B in three steps; the second drops a factor 2, the third is right again from there.
        let r = schritte(
            &k(&["(x+1)^2", "x^2 + 2x + 1", "x^2 + x + 1", "x^2+x+1"]),
            &sym(&["x"]),
        )
        .unwrap();
        let e: Vec<Ergebnis> = r.iter().map(|b| b.ergebnis).collect();
        assert_eq!(e, [Ergebnis::Richtig, Ergebnis::Falsch, Ergebnis::Richtig]);
        // `x = …` on the left is cut off; a sign slip is named as such.
        let r = schritte(
            &k(&["E = m v^2/2", "-\\frac{1}{2} m v^2"]),
            &sym(&["m", "v"]),
        )
        .unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::FaktorVorzeichen);
        // An unreadable step is unreadable, not an error of the whole chain.
        let r = schritte(&k(&["a b", "a +* b"]), &sym(&["a", "b"])).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Unlesbar);
        assert!(schritte(&k(&["x"]), &sym(&["x"])).is_err());

        // #2754: rearranged equations and SI unit conversions work through `rechnen::schritte`.
        let r = schritte(&k(&["F = m * a", "a = F / m"]), &sym(&["F", "m", "a"])).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Richtig, "{r:?}");

        let r = schritte(&k(&["1000 m", "1 km"]), &[]).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Richtig, "{r:?}");

        let r = schritte(&k(&["3.6 km/h", "1 m/s"]), &[]).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Richtig, "{r:?}");

        let r = schritte(&k(&["1000 m", "1 s"]), &[]).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Einheit, "{r:?}");
        assert!(
            r[0].meldung.as_deref().is_some_and(|m| m.contains("m ≠ s")),
            "{r:?}"
        );

        // Regression tests: declared symbols stay algebraic variables, never SI units.
        let r = schritte(&k(&["F = m * g", "m * g = F"]), &sym(&["F", "m", "g"])).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Richtig, "{r:?}");

        let r = schritte(&k(&["m + t = s", "t = s - m"]), &sym(&["m", "t", "s"])).unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Richtig, "{r:?}");

        let r = schritte(
            &k(&["g * t = v", "1000000 * g^2 = v"]),
            &sym(&["v", "g", "t"]),
        )
        .unwrap();
        assert_eq!(r[0].ergebnis, Ergebnis::Falsch, "{r:?}");
    }
}
