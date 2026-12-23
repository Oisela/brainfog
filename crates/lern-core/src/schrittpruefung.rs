//! Deterministic Level-1 step checker for math/physics derivations (#2346, FL1).
//!
//! Pure Rust (no CAS, no extra crates, Android-compatible). Normalises LaTeX/text expressions,
//! checks physical dimensions using the subject Cortex's [`MatheKontext`], and verifies algebraic
//! equivalence via deterministic multi-point evaluation. Reports only the first erroneous step
//! and its error class without leaking the corrected solution.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

pub use crate::cortex::mathe::{einheit_umrechnungsfaktor, parse_einheit_si};
use crate::cortex::mathe::{einzel_einheit, einzel_einheit_faktor};
pub use crate::cortex::{Dimension, Einheitensystem, MatheKontext, SymbolBedeutung};

mod stufe2;
pub use stufe2::{pruefe_kette_stufe2, pruefe_mit_sympy, SympyUrteil};

/// Maximum AST recursion depth to guard against malicious or deeply nested input.
const MAX_TIEFE: usize = 64;
/// Maximum byte length of a single step expression.
const MAX_EINGABE_LAENGE: usize = 2048;
/// Maximum number of tokens per step so flat left-deep `Add`/`Mul` trees stay shallow.
const MAX_TOKENS: usize = 256;
/// Relative/absolute tolerance for multi-point floating-point comparisons.
const EPS: f64 = 1e-7;
/// Minimum number of finite evaluation points required to judge numeric equivalence.
const MIN_PUNKTE: usize = 4;

/// Error class reported for the first failing step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
#[serde(rename_all = "snake_case")]
pub enum Fehlerklasse {
    Einheit,
    Vorzeichen,
    Faktor,
    Aequivalenz,
    Syntax,
}

/// Finding for the first erroneous step in a derivation (never reveals the solution).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
pub struct SchrittBefund {
    /// 0-based index of the first wrong step.
    pub schritt_index: usize,
    pub fehlerklasse: Fehlerklasse,
    /// Short, factual German hint without revealing the corrected expression.
    pub hinweis: String,
}

/// Outcome of a Level-1 step check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export))]
#[serde(tag = "urteil", rename_all = "snake_case")]
pub enum PruefUrteil {
    Korrekt,
    Fehler(SchrittBefund),
    Unentscheidbar { schritt_index: usize, grund: String },
}

fn befund(schritt_index: usize, fehlerklasse: Fehlerklasse) -> PruefUrteil {
    let hinweis = match fehlerklasse {
        Fehlerklasse::Einheit => {
            "Einheiten bzw. Dimensionen passen in diesem Schritt nicht zusammen."
        }
        Fehlerklasse::Vorzeichen => "In diesem Schritt stimmt das Vorzeichen nicht.",
        Fehlerklasse::Faktor => "In diesem Schritt weicht ein konstanter Faktor ab.",
        Fehlerklasse::Aequivalenz => "Dieser Schritt ist nicht äquivalent zum vorherigen.",
        Fehlerklasse::Syntax => {
            "Der Ausdruck in diesem Schritt ist syntaktisch unvollständig oder ungültig."
        }
    };
    PruefUrteil::Fehler(SchrittBefund {
        schritt_index,
        fehlerklasse,
        hinweis: hinweis.into(),
    })
}

fn befund_einheit(schritt_index: usize, detail: &str) -> PruefUrteil {
    let hinweis = if detail.is_empty() {
        "Einheiten bzw. Dimensionen passen in diesem Schritt nicht zusammen.".to_string()
    } else {
        format!("Einheiten bzw. Dimensionen passen in diesem Schritt nicht zusammen ({detail}).")
    };
    PruefUrteil::Fehler(SchrittBefund {
        schritt_index,
        fehlerklasse: Fehlerklasse::Einheit,
        hinweis,
    })
}

/// Checks a sequence of derivation steps (equations `lhs = rhs`, expressions, or continuation
/// lines starting with `=`). Stops at the first failing or undecidable step.
pub fn pruefe_kette(schritte: &[&str], kontext: Option<&MatheKontext>) -> PruefUrteil {
    let mut vorher: Option<Schritt> = None;

    for (idx, roh) in schritte.iter().enumerate() {
        let getrimmt = roh.trim();
        if getrimmt.is_empty() {
            continue;
        }
        if getrimmt.len() > MAX_EINGABE_LAENGE {
            return PruefUrteil::Unentscheidbar {
                schritt_index: idx,
                grund: "Ausdruck überschreitet die maximale Länge für Stufe 1.".into(),
            };
        }
        if let Some(grund) = ist_unentscheidbar(getrimmt, kontext) {
            return PruefUrteil::Unentscheidbar {
                schritt_index: idx,
                grund,
            };
        }

        let fortsetzung = vorher.is_some() && getrimmt.starts_with('=');
        let inhalt = if fortsetzung {
            getrimmt.trim_start_matches('=').trim()
        } else {
            getrimmt
        };

        let schritt = match parse_schritt(inhalt, kontext) {
            Ok(s) => s,
            Err(ParseFehler::Unentscheidbar(grund)) => {
                return PruefUrteil::Unentscheidbar {
                    schritt_index: idx,
                    grund,
                };
            }
            Err(ParseFehler::Syntax) => return befund(idx, Fehlerklasse::Syntax),
        };

        // 1. Dimension check within the current step (always before numerics).
        if let Err(detail) = pruefe_schritt_dimension(&schritt, kontext) {
            return befund_einheit(idx, &detail);
        }

        // 2. If a step is a pure-numeric equation (no free variables), check it immediately.
        if let Schritt::Gleichung(ref l, ref r) = schritt {
            if freie_variablen(l, kontext).is_empty() && freie_variablen(r, kontext).is_empty() {
                match vergleiche_ausdruecke(l, r, kontext) {
                    NumerikUrteil::Gleich => {}
                    NumerikUrteil::Vorzeichen => return befund(idx, Fehlerklasse::Vorzeichen),
                    NumerikUrteil::Faktor => return befund(idx, Fehlerklasse::Faktor),
                    NumerikUrteil::Ungleich => return befund(idx, Fehlerklasse::Aequivalenz),
                    NumerikUrteil::Unentscheidbar => {
                        return PruefUrteil::Unentscheidbar {
                            schritt_index: idx,
                            grund: "Ausdruck konnte numerisch nicht stabil ausgewertet werden."
                                .into(),
                        };
                    }
                }
            }
        }

        // 3. Transition check against the previous step.
        if let Some(ref prev) = vorher {
            match pruefe_uebergang(prev, &schritt, kontext) {
                PruefUrteil::Korrekt => {}
                PruefUrteil::Fehler(mut b) => {
                    b.schritt_index = idx;
                    return PruefUrteil::Fehler(b);
                }
                PruefUrteil::Unentscheidbar { grund, .. } => {
                    return PruefUrteil::Unentscheidbar {
                        schritt_index: idx,
                        grund,
                    };
                }
            }
        }

        vorher = Some(schritt);
    }

    PruefUrteil::Korrekt
}

/// Checks whether two expressions `links` and `rechts` are dimensionally and numerically
/// equivalent under `kontext`.
pub fn pruefe_ausdruecke(links: &str, rechts: &str, kontext: Option<&MatheKontext>) -> PruefUrteil {
    pruefe_kette(&[links, rechts], kontext)
}

/// Returns `true` when `nach` is recognisably a transformation attempt of `vor` rather than a
/// separate, independent equation, a numeric substitution, or a properly rounded decimal result:
/// - for continuations starting with `=`, returns `true` only when no free variable of `vor`'s
///   compared expression dropped out (so `F = m a` -> `= 2 * 3` is `false`, while
///   `E = 1/2 m v^2` -> `= m v^2` stays `true`; unparseable continuations keep their syntax error),
///   and the continuation is not a rounded decimal literal matching `vor`'s exact value,
/// - for two equations sharing the exact same non-empty set of free variables, returns `true`
///   when there is one variable only if `nach` is solved for it as a decimal number (`x = Zahl`),
///   `vor` is not yet solved for it, and the value (within rounding tolerance) fails to satisfy
///   `vor` (e.g. `2x = 6` -> `x = 5` and `3x = 10` -> `x = 3.5` are `true`, while
///   `3x = 10` -> `x = 3.33`, `x = 3` -> `x = -3`, and non-solved transforms are `false`), or when
///   both isolate a variable and the reported error is a sign/factor slip.
pub fn ist_umformung_von(
    vor: &str,
    nach: &str,
    ist_vorzeichen_oder_faktor: bool,
    kontext: Option<&MatheKontext>,
) -> bool {
    let n = nach.trim();
    if let Some(rest) = n.strip_prefix('=') {
        let rest = rest.trim();
        let Ok(s2) = parse_schritt(rest, kontext) else {
            return true;
        };
        let Ok(s1) = parse_schritt(vor.trim(), kontext) else {
            return false;
        };
        let r_vor = match s1 {
            Schritt::Gleichung(_, r) | Schritt::Ausdruck(r) => r,
        };
        let r_nach = match s2 {
            Schritt::Gleichung(_, r) | Schritt::Ausdruck(r) => r,
        };
        let v_vor = freie_variablen(&r_vor, kontext);
        let v_nach = freie_variablen(&r_nach, kontext);
        if v_vor.is_subset(&v_nach) {
            if ist_gerundet_gleich_ausdruecke(&r_vor, &r_nach, kontext) {
                return false;
            }
            return true;
        }
        return false;
    }
    let (Ok(s1), Ok(s2)) = (
        parse_schritt(vor.trim(), kontext),
        parse_schritt(n, kontext),
    ) else {
        return false;
    };
    let (Schritt::Gleichung(l1, r1), Schritt::Gleichung(l2, r2)) = (s1, s2) else {
        return false;
    };
    let mut v1 = freie_variablen(&l1, kontext);
    v1.extend(freie_variablen(&r1, kontext));
    let mut v2 = freie_variablen(&l2, kontext);
    v2.extend(freie_variablen(&r2, kontext));
    if v1.is_empty() || v1 != v2 {
        return false;
    }
    if v1.len() == 1 {
        let Some(var) = v1.iter().next() else {
            return false;
        };
        if ist_aufgeloest_nach(&l1, &r1, var, kontext) {
            return false;
        }
        let Some((val, halb)) = aufgeloeste_zahl(&l2, &r2, n, var) else {
            return false;
        };
        return !erfuellt_mit_rundung(&l1, &r1, var, val, halb, kontext);
    }
    if ist_gerundeter_uebergang(&l1, &r1, &l2, &r2, kontext) {
        return false;
    }
    ist_vorzeichen_oder_faktor
        && hat_isolierte_variable(&l1, &r1)
        && hat_isolierte_variable(&l2, &r2)
}

/// Returns `true` when a standalone equation's two sides agree within the combined rounding
/// half-step error propagation of all decimal literals (plus a leading integer on the rounded
/// side, e.g. `\frac{10}{3} = 3.33`, `\frac{2000}{3} = 667`, `9.81 \cdot 70 = 690`).
pub fn ist_gerundete_gleichung(formel: &str, kontext: Option<&MatheKontext>) -> bool {
    let Ok(Schritt::Gleichung(l, r)) = parse_schritt(formel.trim(), kontext) else {
        return false;
    };
    ist_gerundet_gleich_ausdruecke(&l, &r, kontext)
        || (!hat_fuehrende_ganzzahl(&r) && ist_gerundet_gleich_ausdruecke(&r, &l, kontext))
}

fn ist_gerundeter_uebergang(
    l1: &Expr,
    r1: &Expr,
    l2: &Expr,
    r2: &Expr,
    kontext: Option<&MatheKontext>,
) -> bool {
    if matches!(
        vergleiche_ausdruecke(l1, l2, kontext),
        NumerikUrteil::Gleich
    ) {
        return ist_gerundet_gleich_ausdruecke(r1, r2, kontext);
    }
    if matches!(
        vergleiche_ausdruecke(r1, r2, kontext),
        NumerikUrteil::Gleich
    ) {
        return ist_gerundet_gleich_ausdruecke(l1, l2, kontext);
    }
    let pruefe_einsetzen = |seite_var: &Expr, seite_ausdruck: &Expr| {
        let Expr::Var(name) = seite_var else {
            return false;
        };
        if enthaelt_variable(seite_ausdruck, name) {
            return false;
        }
        let l_ein = ersetze_variable(l1, name, seite_ausdruck);
        let r_ein = ersetze_variable(r1, name, seite_ausdruck);
        ist_gerundet_gleich_ausdruecke(&l_ein, &r_ein, kontext)
    };
    pruefe_einsetzen(l2, r2) || pruefe_einsetzen(r2, l2)
}

/// Rounding half-step metadata attached to numeric literals during lexing.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
struct ZahlInfo {
    /// Half-step of a decimal literal (`0.0` for integers).
    dezimal_halb: f64,
    /// `(half_step, exact_integer_guard)` when this literal is the leading integer of a side
    /// (not followed by `^`, `/`, `+`, `-`). `exact_integer_guard` is `Some(val)` for single
    /// digits (`1..=9`) or integers with `>= 3` digits and trailing zeros (e.g. `690`, `1200`),
    /// so exact integer results are not excused as rounded.
    fuehrend: Option<(f64, Option<f64>)>,
}

impl ZahlInfo {
    const EXAKT: Self = Self {
        dezimal_halb: 0.0,
        fuehrend: None,
    };
}

fn lex_zahl_info(txt: &str, val: f64) -> ZahlInfo {
    if val == 0.0 || !val.is_finite() {
        return ZahlInfo::EXAKT;
    }
    if let Some((_, frac_und_exp)) = txt.split_once('.') {
        let (frac, exp) = match frac_und_exp.split_once(['e', 'E']) {
            Some((f, e)) => (f, e.parse::<i32>().unwrap_or(0)),
            None => (frac_und_exp, 0),
        };
        let halb = 0.5 * 10f64.powi(exp.saturating_sub(frac.len() as i32));
        return ZahlInfo {
            dezimal_halb: if halb.is_finite() && halb > 0.0 {
                halb
            } else {
                0.0
            },
            fuehrend: None,
        };
    }
    if val > 0.0 && txt.bytes().all(|b| b.is_ascii_digit()) {
        let len = txt.len();
        let trailing_zeros = if len >= 3 {
            txt.bytes().rev().take_while(|&b| b == b'0').count()
        } else {
            0
        };
        let halb = 0.5 * 10f64.powi(trailing_zeros as i32);
        let guard = (len == 1 || trailing_zeros > 0).then_some(val);
        if halb.is_finite() {
            return ZahlInfo {
                dezimal_halb: 0.0,
                fuehrend: Some((halb, guard)),
            };
        }
    }
    ZahlInfo::EXAKT
}

fn hat_fuehrende_ganzzahl(expr: &Expr) -> bool {
    match expr {
        Expr::Zahl(_, info) => info.fuehrend.is_some(),
        Expr::Neg(a) => hat_fuehrende_ganzzahl(a),
        Expr::Mul(a, _) => hat_fuehrende_ganzzahl(a),
        _ => false,
    }
}

fn sammle_rundungen(
    expr: &Expr,
    mit_fuehrend: bool,
    ratio: Option<f64>,
    idx: &mut usize,
    out: &mut Vec<(usize, f64)>,
) {
    match expr {
        Expr::Zahl(_, info) => {
            let mut halb = info.dezimal_halb;
            if mit_fuehrend {
                if let Some((f_halb, guard)) = info.fuehrend {
                    let gesperrt = guard.is_some_and(|k| {
                        ratio.is_none_or(|r| {
                            let exakt = r * k;
                            !exakt.is_finite()
                                || (exakt - exakt.round()).abs() <= EPS * exakt.abs().max(1.0)
                        })
                    });
                    if !gesperrt && f_halb > halb {
                        halb = f_halb;
                    }
                }
            }
            if halb > 0.0 {
                out.push((*idx, halb));
            }
            *idx += 1;
        }
        Expr::Var(_) => {}
        Expr::Neg(a) | Expr::Aufruf(_, a) => sammle_rundungen(a, mit_fuehrend, ratio, idx, out),
        Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) | Expr::Pow(a, b) => {
            sammle_rundungen(a, mit_fuehrend, ratio, idx, out);
            sammle_rundungen(b, mit_fuehrend, ratio, idx, out);
        }
    }
}

/// Propagates the half-step rounding uncertainty of every rounded literal in `expr` by shifting
/// each literal by `±halb`, re-evaluating `expr`, and summing the largest absolute deviations.
fn rundungs_fehlerschranke(
    expr: &Expr,
    basis: f64,
    env: &BTreeMap<String, f64>,
    kontext: Option<&MatheKontext>,
    mit_einheiten: bool,
    mit_fuehrend: bool,
    ratio: Option<f64>,
) -> Option<(f64, bool)> {
    let mut stellen = Vec::new();
    sammle_rundungen(expr, mit_fuehrend, ratio, &mut 0, &mut stellen);
    let mut summe = 0.0;
    for &(ziel, halb) in &stellen {
        let d_plus = eval_kern(
            expr,
            env,
            kontext,
            mit_einheiten,
            Some((ziel, halb)),
            &mut 0,
        )
        .map(|w| (w - basis).abs());
        let d_minus = eval_kern(
            expr,
            env,
            kontext,
            mit_einheiten,
            Some((ziel, -halb)),
            &mut 0,
        )
        .map(|w| (w - basis).abs());
        let delta = match (d_plus, d_minus) {
            (Some(a), Some(b)) => a.max(b),
            (Some(a), None) | (None, Some(a)) => a,
            (None, None) => return None,
        };
        if !delta.is_finite() {
            return None;
        }
        summe += delta;
    }
    Some((summe, !stellen.is_empty()))
}

fn ist_gerundet_gleich_ausdruecke(vor: &Expr, nach: &Expr, kontext: Option<&MatheKontext>) -> bool {
    let mut vars = BTreeSet::new();
    sammle_variablen(vor, kontext, &mut vars);
    sammle_variablen(nach, kontext, &mut vars);
    let mit_einheiten =
        kontext.is_none() && ist_einheiten_groesse(vor) && ist_einheiten_groesse(nach);
    let punkte = if vars.is_empty() {
        vec![BTreeMap::new()]
    } else {
        testpunkte(&vars)
    };
    let min_noetig = if vars.is_empty() { 1 } else { MIN_PUNKTE };
    let mut geprueft = 0usize;
    let mut hat_rundung = false;
    for env in &punkte {
        let (Some(va), Some(vb)) = (
            eval_mit_einheiten(vor, env, kontext, mit_einheiten),
            eval_mit_einheiten(nach, env, kontext, mit_einheiten),
        ) else {
            continue;
        };
        let ratio = (vb != 0.0).then_some(va / vb);
        let Some((tol_vor, r_vor)) =
            rundungs_fehlerschranke(vor, va, env, kontext, mit_einheiten, false, None)
        else {
            return false;
        };
        let Some((tol_nach, r_nach)) =
            rundungs_fehlerschranke(nach, vb, env, kontext, mit_einheiten, true, ratio)
        else {
            return false;
        };
        if !(r_vor || r_nach) {
            return false;
        }
        let scale = va.abs().max(vb.abs());
        if (va - vb).abs() > tol_vor + tol_nach + 1e-9 * scale {
            return false;
        }
        hat_rundung = true;
        geprueft += 1;
    }
    hat_rundung && geprueft >= min_noetig
}

fn ist_aufgeloest_nach(l: &Expr, r: &Expr, var: &str, kontext: Option<&MatheKontext>) -> bool {
    matches!(l, Expr::Var(x) if x == var && freie_variablen(r, kontext).is_empty())
        || matches!(r, Expr::Var(x) if x == var && freie_variablen(l, kontext).is_empty())
}

fn aufgeloeste_zahl(l: &Expr, r: &Expr, roh: &str, var: &str) -> Option<(f64, f64)> {
    let (raw_l, raw_r) = roh.split_once('=')?;
    let raw_zahl = if matches!(l, Expr::Var(x) if x == var) {
        raw_r
    } else if matches!(r, Expr::Var(x) if x == var) {
        raw_l
    } else {
        return None;
    };
    normalisiere(raw_zahl)
        .ok()
        .and_then(|s| parse_dezimal_rundung(&s))
}

/// Parses a plain (optionally signed) decimal literal and returns `(value, half_step)`
/// where `half_step = 0.5 * 10^(-decimals)`.
fn parse_dezimal_rundung(s: &str) -> Option<(f64, f64)> {
    let mut t = s.trim();
    let mut neg = false;
    if let Some(rest) = t.strip_prefix('-') {
        neg = true;
        t = rest.trim_start();
    } else if let Some(rest) = t.strip_prefix('+') {
        t = rest.trim_start();
    }
    if t.is_empty() || !t.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return None;
    }
    let nachkomma = match t.split_once('.') {
        Some((a, b)) if !b.contains('.') && (!a.is_empty() || !b.is_empty()) => b.len(),
        Some(_) => return None,
        None => 0,
    };
    let mut val: f64 = t.parse().ok()?;
    if neg {
        val = -val;
    }
    val.is_finite()
        .then(|| (val, 0.5 * 10f64.powi(-(nachkomma as i32))))
}

fn erfuellt_mit_rundung(
    l: &Expr,
    r: &Expr,
    var: &str,
    val: f64,
    halb: f64,
    kontext: Option<&MatheKontext>,
) -> bool {
    let diff = Expr::Sub(Box::new(l.clone()), Box::new(r.clone()));
    let env_bei = |x: f64| BTreeMap::from([(var.to_string(), x)]);
    let wert_bei = |x: f64| eval(&diff, &env_bei(x), kontext);
    let tol = halb + 1e-9 * (1.0 + val.abs());
    let (Some(dm), Some(da), Some(db)) = (wert_bei(val), wert_bei(val - tol), wert_bei(val + tol))
    else {
        return true;
    };
    if nah(dm, 0.0) || nah(da, 0.0) || nah(db, 0.0) || (da > 0.0) != (db > 0.0) {
        return true;
    }
    let env = env_bei(val);
    let (Some(vl), Some(vr)) = (eval(l, &env, kontext), eval(r, &env, kontext)) else {
        return true;
    };
    let (Some((tl, rl)), Some((tr, rr))) = (
        rundungs_fehlerschranke(l, vl, &env, kontext, false, false, None),
        rundungs_fehlerschranke(r, vr, &env, kontext, false, false, None),
    ) else {
        return true;
    };
    if !(rl || rr) {
        return false;
    }
    let extra = tl + tr + 1e-9 * vl.abs().max(vr.abs());
    dm.abs() <= extra || da.abs() <= extra || db.abs() <= extra
}

fn hat_isolierte_variable(l: &Expr, r: &Expr) -> bool {
    matches!(l, Expr::Var(x) if !enthaelt_variable(r, x))
        || matches!(r, Expr::Var(x) if !enthaelt_variable(l, x))
}

#[derive(Debug, Clone)]
enum Schritt {
    Ausdruck(Expr),
    Gleichung(Expr, Expr),
}

fn pruefe_schritt_dimension(
    schritt: &Schritt,
    kontext: Option<&MatheKontext>,
) -> Result<(), String> {
    let sys = kontext.map_or(Einheitensystem::Si, |k| k.einheitensystem);
    match schritt {
        Schritt::Ausdruck(e) => dimension_ausdruck(e, kontext, sys).map(|_| ()),
        Schritt::Gleichung(l, r) => {
            let dl = dimension_ausdruck(l, kontext, sys)?;
            let dr = dimension_ausdruck(r, kontext, sys)?;
            if kontext.is_none() {
                let links_var = freie_variablen(l, kontext)
                    .iter()
                    .any(|n| n.chars().count() == 1);
                if links_var || !(ist_einheiten_groesse(l) && ist_einheiten_groesse(r)) {
                    return Ok(());
                }
            }
            match (dl, dr) {
                (Some(a), Some(b)) if !a.aequivalent_in(b, sys) => Err(format!("{a} ≠ {b}")),
                _ => Ok(()),
            }
        }
    }
}

fn pruefe_uebergang(prev: &Schritt, curr: &Schritt, kontext: Option<&MatheKontext>) -> PruefUrteil {
    let sys = kontext.map_or(Einheitensystem::Si, |k| k.einheitensystem);
    match (prev, curr) {
        (Schritt::Ausdruck(a), Schritt::Ausdruck(b)) => vergleiche_paar(a, b, kontext, sys),
        (Schritt::Gleichung(_, rhs_a), Schritt::Ausdruck(b)) => {
            vergleiche_paar(rhs_a, b, kontext, sys)
        }
        (Schritt::Ausdruck(a), Schritt::Gleichung(_, rhs_b)) => {
            vergleiche_paar(a, rhs_b, kontext, sys)
        }
        (Schritt::Gleichung(l1, r1), Schritt::Gleichung(l2, r2)) => {
            // Same LHS -> user transformed RHS (common case; yields precise sign/factor class).
            if matches!(
                vergleiche_ausdruecke(l1, l2, kontext),
                NumerikUrteil::Gleich
            ) {
                return vergleiche_paar(r1, r2, kontext, sys);
            }
            // Same RHS -> user transformed LHS.
            if matches!(
                vergleiche_ausdruecke(r1, r2, kontext),
                NumerikUrteil::Gleich
            ) {
                return vergleiche_paar(l1, l2, kontext, sys);
            }
            // Isolated-variable check (e.g. `F = m * a` -> `a = F / m`, `2q = 3.2e-19` -> `q = 5e-19`):
            // substitute before residual subtraction so tiny constants aren't swallowed by f64.
            if let Some(u) = pruefe_isolierte_variable(l1, r1, l2, r2, kontext) {
                return u;
            }
            if let Some(u) = pruefe_isolierte_variable(l1, r1, r2, l2, kontext) {
                return u;
            }
            // General equation transformation: compare residuals D1 = l1 - r1 and D2 = l2 - r2.
            let d1 = Expr::Sub(Box::new(l1.clone()), Box::new(r1.clone()));
            let d2 = Expr::Sub(Box::new(l2.clone()), Box::new(r2.clone()));
            // Scaling/reordering both sides keeps D1/D2 constant (nonzero).
            match vergleiche_ausdruecke(&d1, &d2, kontext) {
                NumerikUrteil::Gleich | NumerikUrteil::Vorzeichen | NumerikUrteil::Faktor => {
                    return PruefUrteil::Korrekt;
                }
                NumerikUrteil::Unentscheidbar => {
                    return PruefUrteil::Unentscheidbar {
                        schritt_index: 0,
                        grund: "Ausdruck konnte numerisch nicht stabil ausgewertet werden.".into(),
                    };
                }
                NumerikUrteil::Ungleich => {}
            }
            // Cross-product check for multiplying/dividing both sides by variables
            // (e.g. `2 E = m v^2` -> `v^2 = 2 E / m` or `E = m c^2` -> `E / m = c^2`).
            if let Some(u) = pruefe_kreuzprodukt(l1, r1, l2, r2, kontext) {
                return u;
            }
            befund(0, Fehlerklasse::Aequivalenz)
        }
    }
}

fn pruefe_kreuzprodukt(
    l1: &Expr,
    r1: &Expr,
    l2: &Expr,
    r2: &Expr,
    kontext: Option<&MatheKontext>,
) -> Option<PruefUrteil> {
    if ist_identisch_null(l1, kontext)
        || ist_identisch_null(r1, kontext)
        || ist_identisch_null(l2, kontext)
        || ist_identisch_null(r2, kontext)
    {
        return None;
    }
    let direkt_a = Expr::Mul(Box::new(l1.clone()), Box::new(r2.clone()));
    let direkt_b = Expr::Mul(Box::new(r1.clone()), Box::new(l2.clone()));
    let getauscht_a = Expr::Mul(Box::new(l1.clone()), Box::new(l2.clone()));
    let getauscht_b = Expr::Mul(Box::new(r1.clone()), Box::new(r2.clone()));

    let u1 = vergleiche_ausdruecke(&direkt_a, &direkt_b, kontext);
    let u2 = vergleiche_ausdruecke(&getauscht_a, &getauscht_b, kontext);

    if matches!(u1, NumerikUrteil::Gleich) || matches!(u2, NumerikUrteil::Gleich) {
        return Some(PruefUrteil::Korrekt);
    }
    if matches!(u1, NumerikUrteil::Vorzeichen) || matches!(u2, NumerikUrteil::Vorzeichen) {
        return Some(befund(0, Fehlerklasse::Vorzeichen));
    }
    if matches!(u1, NumerikUrteil::Faktor) || matches!(u2, NumerikUrteil::Faktor) {
        return Some(befund(0, Fehlerklasse::Faktor));
    }
    None
}

fn summe_verliert_aufloesung(
    expr: &Expr,
    env: &BTreeMap<String, f64>,
    kontext: Option<&MatheKontext>,
    mit_einheiten: bool,
) -> bool {
    match expr {
        Expr::Add(l, r) | Expr::Sub(l, r) => {
            if summe_verliert_aufloesung(l, env, kontext, mit_einheiten)
                || summe_verliert_aufloesung(r, env, kontext, mit_einheiten)
            {
                return true;
            }
            if let (Some(vl), Some(vr)) = (
                eval_mit_einheiten(l, env, kontext, mit_einheiten),
                eval_mit_einheiten(r, env, kontext, mit_einheiten),
            ) {
                let hi = vl.abs().max(vr.abs());
                let lo = vl.abs().min(vr.abs());
                lo > 0.0 && lo <= EPS * hi
            } else {
                false
            }
        }
        Expr::Neg(a) | Expr::Aufruf(_, a) => {
            summe_verliert_aufloesung(a, env, kontext, mit_einheiten)
        }
        Expr::Mul(l, r) | Expr::Div(l, r) | Expr::Pow(l, r) => {
            summe_verliert_aufloesung(l, env, kontext, mit_einheiten)
                || summe_verliert_aufloesung(r, env, kontext, mit_einheiten)
        }
        Expr::Zahl(..) | Expr::Var(_) => false,
    }
}

fn pruefe_isolierte_variable(
    l1: &Expr,
    r1: &Expr,
    seite_var: &Expr,
    seite_ausdruck: &Expr,
    kontext: Option<&MatheKontext>,
) -> Option<PruefUrteil> {
    let Expr::Var(name) = seite_var else {
        return None;
    };
    if enthaelt_variable(seite_ausdruck, name) {
        return None;
    }
    let l_ein = ersetze_variable(l1, name, seite_ausdruck);
    let r_ein = ersetze_variable(r1, name, seite_ausdruck);
    match vergleiche_ausdruecke(&l_ein, &r_ein, kontext) {
        NumerikUrteil::Gleich => return Some(PruefUrteil::Korrekt),
        NumerikUrteil::Vorzeichen => return Some(befund(0, Fehlerklasse::Vorzeichen)),
        NumerikUrteil::Faktor => return Some(befund(0, Fehlerklasse::Faktor)),
        NumerikUrteil::Unentscheidbar => {
            return Some(PruefUrteil::Unentscheidbar {
                schritt_index: 0,
                grund: "Ausdruck konnte numerisch nicht stabil ausgewertet werden.".into(),
            });
        }
        NumerikUrteil::Ungleich => {}
    }
    let neg = Expr::Neg(Box::new(seite_ausdruck.clone()));
    let l_neg = ersetze_variable(l1, name, &neg);
    let r_neg = ersetze_variable(r1, name, &neg);
    if matches!(
        vergleiche_ausdruecke(&l_neg, &r_neg, kontext),
        NumerikUrteil::Gleich
    ) {
        return Some(befund(0, Fehlerklasse::Vorzeichen));
    }
    Some(befund(0, Fehlerklasse::Aequivalenz))
}

fn vergleiche_paar(
    a: &Expr,
    b: &Expr,
    kontext: Option<&MatheKontext>,
    sys: Einheitensystem,
) -> PruefUrteil {
    if kontext.is_some() || (ist_einheiten_groesse(a) && ist_einheiten_groesse(b)) {
        let da = dimension_ausdruck(a, kontext, sys).ok().flatten();
        let db = dimension_ausdruck(b, kontext, sys).ok().flatten();
        if let (Some(x), Some(y)) = (da, db) {
            if !x.aequivalent_in(y, sys) {
                return befund_einheit(0, &format!("{x} ≠ {y}"));
            }
        }
    }
    match vergleiche_ausdruecke(a, b, kontext) {
        NumerikUrteil::Gleich => PruefUrteil::Korrekt,
        NumerikUrteil::Vorzeichen => befund(0, Fehlerklasse::Vorzeichen),
        NumerikUrteil::Faktor => befund(0, Fehlerklasse::Faktor),
        NumerikUrteil::Ungleich => befund(0, Fehlerklasse::Aequivalenz),
        NumerikUrteil::Unentscheidbar => PruefUrteil::Unentscheidbar {
            schritt_index: 0,
            grund: "Ausdruck konnte numerisch nicht stabil ausgewertet werden.".into(),
        },
    }
}

// ---------------------------------------------------------------------------
// Non-Level-1 detection & LaTeX normalisation
// ---------------------------------------------------------------------------

const UNENTSCHEIDBAR_BEFEHLE: &[&str] = &[
    "\\int",
    "\\iint",
    "\\iiint",
    "\\oint",
    "\\sum",
    "\\prod",
    "\\lim",
    "\\begin",
    "\\end",
    "\\partial",
    "\\nabla",
    "\\vec",
    "\\hat",
    "\\bra",
    "\\ket",
    "\\to",
    "\\rightarrow",
    "\\Rightarrow",
    "\\iff",
    "\\leq",
    "\\le",
    "\\geq",
    "\\ge",
    "\\neq",
    "\\ne",
    "\\approx",
    "\\propto",
    "\\infty",
];

const UNENTSCHEIDBAR_ZEICHEN: &[&str] = &[
    "d/d",
    "\\frac{d}",
    "\\frac{\\mathrm{d}}",
    "<",
    ">",
    "≤",
    "≥",
    "≠",
    "≈",
    "→",
    "⇒",
    "∫",
    "∑",
    "∏",
    "∂",
    "∇",
    "∞",
    // SymPy-style calculus calls are for Level 2 (`stufe2`).
    "diff(",
    "integrate(",
    "limit(",
    "series(",
];

fn enthaelt_latex_befehl(text: &str, befehl: &str) -> bool {
    let mut start = 0;
    while let Some(pos) = text[start..].find(befehl) {
        let ende = start + pos + befehl.len();
        let danach_buchstabe = text[ende..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic());
        if !danach_buchstabe {
            return true;
        }
        start = ende;
    }
    false
}

fn ist_unentscheidbar(roh: &str, kontext: Option<&MatheKontext>) -> Option<String> {
    for cmd in UNENTSCHEIDBAR_BEFEHLE {
        if enthaelt_latex_befehl(roh, cmd) {
            return Some(format!("Konstrukt `{cmd}` gehört nicht zu Stufe 1."));
        }
    }
    for tok in UNENTSCHEIDBAR_ZEICHEN {
        if roh.contains(tok) {
            return Some(format!("Konstrukt `{tok}` gehört nicht zu Stufe 1."));
        }
    }
    if let Some(k) = kontext {
        for op in k.operatoren.keys() {
            let treffer =
                if op.starts_with('\\') && op[1..].chars().all(|c| c.is_ascii_alphabetic()) {
                    enthaelt_latex_befehl(roh, op)
                } else {
                    roh.contains(op.as_str())
                };
            if treffer {
                return Some(format!("Operator `{op}` gehört nicht zu Stufe 1."));
            }
        }
    }
    None
}

#[derive(Debug)]
enum ParseFehler {
    Syntax,
    Unentscheidbar(String),
}

fn normalisiere(roh: &str) -> Result<String, ParseFehler> {
    let mut s = roh
        .replace("$$", " ")
        .replace('$', " ")
        .replace(['−', '–'], "-")
        .replace(['·', '×', '∗'], "*")
        .replace('÷', "/")
        .replace('²', "^2")
        .replace('³', "^3");

    // Strip sizing/spacing commands using command boundaries so `\left` doesn't eat letters.
    for cmd in [
        "\\left", "\\right", "\\Bigg", "\\bigg", "\\Big", "\\big", "\\qquad", "\\quad",
    ] {
        s = entferne_befehl(&s, cmd);
    }
    for sp in ["\\,", "\\;", "\\:", "\\!", "\\ "] {
        s = s.replace(sp, " ");
    }

    // Replace binary LaTeX operators.
    s = ersetze_befehl(&s, "\\cdot", " * ");
    s = ersetze_befehl(&s, "\\times", " * ");
    s = ersetze_befehl(&s, "\\div", " / ");

    // Unwrap formatting wrappers like `\mathrm{m}`, `\text{kg}`.
    for wrapper in [
        "\\mathrm",
        "\\text",
        "\\operatorname",
        "\\mathbf",
        "\\mathit",
    ] {
        s = entpacke_ein_arg(&s, wrapper)?;
    }

    // Expand `\frac`, `\dfrac`, `\tfrac` and `\sqrt`.
    s = erweitere_brueche(&s)?;
    s = erweitere_wurzeln(&s)?;

    // Flatten simple subscripts `_{abc}` -> `_abc` before turning `{}` into `()`.
    s = glatte_indizes(&s);
    // Normalise German decimal commas (`3,6`, `3{,}6`) only between ASCII digits so
    // argument-separator commas like `f(a, b)` still stay undecidable.
    s = dezimalkomma_zu_punkt(&s);

    Ok(s.replace('{', "(").replace('}', ")"))
}

fn dezimalkomma_zu_punkt(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let prev_digit = i > 0 && chars[i - 1].is_ascii_digit();
        if prev_digit
            && i + 3 < chars.len()
            && chars[i] == '{'
            && chars[i + 1] == ','
            && chars[i + 2] == '}'
            && chars[i + 3].is_ascii_digit()
        {
            out.push('.');
            i += 3;
            continue;
        }
        if prev_digit && chars[i] == ',' && i + 1 < chars.len() && chars[i + 1].is_ascii_digit() {
            out.push('.');
            i += 1;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn entferne_befehl(text: &str, befehl: &str) -> String {
    ersetze_befehl(text, befehl, " ")
}

fn ersetze_befehl(text: &str, befehl: &str, ersatz: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        if text[i..].starts_with(befehl) {
            let ende = i + befehl.len();
            let danach_buchstabe = text[ende..]
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic());
            if !danach_buchstabe {
                out.push_str(ersatz);
                i = ende;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn lese_klammer_gruppe(s: &str, mut pos: usize) -> Result<Option<(String, usize)>, ParseFehler> {
    while s[pos..].starts_with(' ') {
        pos += 1;
    }
    if !s[pos..].starts_with('{') {
        return Ok(None);
    }
    let mut tiefe = 0usize;
    let start = pos + 1;
    let mut i = pos;
    while i < s.len() {
        let ch = s[i..].chars().next().unwrap();
        match ch {
            '{' => tiefe += 1,
            '}' => {
                tiefe -= 1;
                if tiefe == 0 {
                    return Ok(Some((s[start..i].to_string(), i + 1)));
                }
            }
            _ => {}
        }
        i += ch.len_utf8();
    }
    Err(ParseFehler::Syntax)
}

fn entpacke_ein_arg(text: &str, befehl: &str) -> Result<String, ParseFehler> {
    let mut s = text.to_string();
    let mut runden = 0;
    while let Some(pos) = finde_befehl(&s, befehl) {
        runden += 1;
        if runden > MAX_TIEFE {
            return Err(ParseFehler::Syntax);
        }
        let nach = pos + befehl.len();
        let Some((inhalt, ende)) = lese_klammer_gruppe(&s, nach)? else {
            return Err(ParseFehler::Syntax);
        };
        let mut neu = String::with_capacity(s.len());
        neu.push_str(&s[..pos]);
        neu.push(' ');
        neu.push_str(&inhalt);
        neu.push(' ');
        neu.push_str(&s[ende..]);
        s = neu;
    }
    Ok(s)
}

fn finde_befehl(text: &str, befehl: &str) -> Option<usize> {
    let mut start = 0;
    while let Some(pos) = text[start..].find(befehl) {
        let abs = start + pos;
        let ende = abs + befehl.len();
        let danach_buchstabe = text[ende..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic());
        if !danach_buchstabe {
            return Some(abs);
        }
        start = ende;
    }
    None
}

fn erweitere_brueche(text: &str) -> Result<String, ParseFehler> {
    let mut s = text.to_string();
    let mut runden = 0;
    loop {
        let treffer = ["\\frac", "\\dfrac", "\\tfrac"]
            .iter()
            .filter_map(|cmd| finde_befehl(&s, cmd).map(|p| (p, *cmd)))
            .min_by_key(|(p, _)| *p);
        let Some((pos, cmd)) = treffer else {
            break;
        };
        runden += 1;
        if runden > MAX_TIEFE {
            return Err(ParseFehler::Syntax);
        }
        let nach = pos + cmd.len();
        let Some((zaehler, nach_z)) = lese_klammer_gruppe(&s, nach)? else {
            return Err(ParseFehler::Syntax);
        };
        let Some((nenner, ende)) = lese_klammer_gruppe(&s, nach_z)? else {
            return Err(ParseFehler::Syntax);
        };
        let mut neu = String::with_capacity(s.len() + 8);
        neu.push_str(&s[..pos]);
        neu.push_str("((");
        neu.push_str(&zaehler);
        neu.push_str(")/(");
        neu.push_str(&nenner);
        neu.push_str("))");
        neu.push_str(&s[ende..]);
        s = neu;
    }
    Ok(s)
}

fn erweitere_wurzeln(text: &str) -> Result<String, ParseFehler> {
    let mut s = text.to_string();
    let mut runden = 0;
    while let Some(pos) = finde_befehl(&s, "\\sqrt") {
        runden += 1;
        if runden > MAX_TIEFE {
            return Err(ParseFehler::Syntax);
        }
        let mut nach = pos + "\\sqrt".len();
        while s[nach..].starts_with(' ') {
            nach += 1;
        }
        let mut wurzel_grad: Option<String> = None;
        if s[nach..].starts_with('[') {
            let Some(rel_ende) = s[nach + 1..].find(']') else {
                return Err(ParseFehler::Syntax);
            };
            wurzel_grad = Some(s[nach + 1..nach + 1 + rel_ende].to_string());
            nach = nach + 2 + rel_ende;
        }
        let Some((inhalt, ende)) = lese_klammer_gruppe(&s, nach)? else {
            return Err(ParseFehler::Syntax);
        };
        let mut neu = String::with_capacity(s.len() + 16);
        neu.push_str(&s[..pos]);
        if let Some(n) = wurzel_grad {
            neu.push_str("((");
            neu.push_str(&inhalt);
            neu.push_str(")^(1/(");
            neu.push_str(&n);
            neu.push_str(")))");
        } else {
            neu.push_str("sqrt(");
            neu.push_str(&inhalt);
            neu.push(')');
        }
        neu.push_str(&s[ende..]);
        s = neu;
    }
    Ok(s)
}

pub(crate) fn glatte_indizes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if i + 1 < bytes.len() && bytes[i] == b'_' && bytes[i + 1] == b'{' {
            if let Some(rel) = text[i + 2..].find('}') {
                let inner = &text[i + 2..i + 2 + rel];
                if !inner.is_empty() && inner.chars().all(|c| c.is_ascii_alphanumeric()) {
                    out.push('_');
                    out.push_str(inner);
                    i = i + 3 + rel;
                    continue;
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

// ---------------------------------------------------------------------------
// Lexer & recursive-descent parser
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Zahl(f64, ZahlInfo),
    Name(String),
    Plus,
    Minus,
    Mal,
    Durch,
    Hoch,
    Auf,
    Zu,
    Gleich,
}

fn ist_funktion(name: &str) -> bool {
    matches!(
        name,
        "sin" | "cos" | "tan" | "exp" | "ln" | "log" | "sqrt" | "abs"
    )
}

pub(crate) fn griechisch_zu_name(ch: char) -> Option<&'static str> {
    match ch {
        'π' => Some("pi"),
        'ℏ' => Some("hbar"),
        'α' => Some("alpha"),
        'β' => Some("beta"),
        'γ' => Some("gamma"),
        'δ' => Some("delta"),
        'ε' | 'ϵ' => Some("epsilon"),
        'θ' | 'ϑ' => Some("theta"),
        'λ' => Some("lambda"),
        'μ' => Some("mu"),
        'ν' => Some("nu"),
        'ρ' => Some("rho"),
        'σ' => Some("sigma"),
        'τ' => Some("tau"),
        'φ' | 'ϕ' => Some("phi"),
        'ψ' => Some("psi"),
        'ω' => Some("omega"),
        'Δ' => Some("Delta"),
        'Ω' => Some("Omega"),
        _ => None,
    }
}

fn ist_bekannter_latex_name(name: &str) -> bool {
    ist_funktion(name)
        || matches!(
            name,
            "pi" | "hbar"
                | "alpha"
                | "beta"
                | "gamma"
                | "delta"
                | "epsilon"
                | "varepsilon"
                | "theta"
                | "lambda"
                | "mu"
                | "nu"
                | "rho"
                | "sigma"
                | "tau"
                | "phi"
                | "varphi"
                | "psi"
                | "omega"
                | "Delta"
                | "Omega"
                | "Gamma"
                | "Lambda"
                | "Phi"
                | "Psi"
                | "Sigma"
                | "Theta"
        )
}

fn lies_index(chars: &[char], i: &mut usize, name: &mut String) {
    if *i < chars.len() && chars[*i] == '_' {
        name.push('_');
        *i += 1;
        while *i < chars.len() && chars[*i].is_ascii_alphanumeric() {
            name.push(chars[*i]);
            *i += 1;
        }
    }
}

/// Moves a reversed LaTeX subscript after an exponent (e.g. `\omega^2_0` -> `\omega_0^2`)
/// onto the preceding base name token when unambiguous.
fn haenge_tiefstellung_vor_hoch(roh: &mut [Token], chars: &[char], i: &mut usize) -> bool {
    let Some(last) = roh.len().checked_sub(1) else {
        return false;
    };
    let exp_start = match &roh[last] {
        Token::Zu => {
            let mut tiefe = 0usize;
            let mut j = last;
            loop {
                match roh[j] {
                    Token::Zu => tiefe += 1,
                    Token::Auf => {
                        tiefe -= 1;
                        if tiefe == 0 {
                            break j;
                        }
                    }
                    _ => {}
                }
                if j == 0 {
                    return false;
                }
                j -= 1;
            }
        }
        Token::Zahl(..) | Token::Name(_) | Token::Mal => last,
        _ => return false,
    };
    if exp_start < 2 || !matches!(roh[exp_start - 1], Token::Hoch) {
        return false;
    }
    let Token::Name(basis) = &mut roh[exp_start - 2] else {
        return false;
    };
    if basis.contains('_')
        || !chars
            .get(*i + 1)
            .is_some_and(|ch| ch.is_ascii_alphanumeric())
    {
        return false;
    }
    lies_index(chars, i, basis);
    true
}

fn tokenisiere(
    input: &str,
    kontext: Option<&MatheKontext>,
) -> Result<(Vec<Token>, bool), ParseFehler> {
    let mut roh = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '\\' {
            i += 1;
            let start = i;
            while i < chars.len() && chars[i].is_ascii_alphabetic() {
                i += 1;
            }
            if i == start {
                return Err(ParseFehler::Syntax);
            }
            let name: String = chars[start..i].iter().collect();
            let mut kanonisch = match name.as_str() {
                "varepsilon" => "epsilon".to_string(),
                "varphi" => "phi".to_string(),
                _ => name,
            };
            let basis_bekannt = ist_bekannter_latex_name(&kanonisch)
                || kontext.is_some_and(|k| k.symbole.contains_key(&kanonisch));
            lies_index(&chars, &mut i, &mut kanonisch);
            let bekannt =
                basis_bekannt || kontext.is_some_and(|k| k.symbole.contains_key(&kanonisch));
            if !bekannt {
                return Err(ParseFehler::Unentscheidbar(format!(
                    "Unbekannter LaTeX-Befehl `\\{kanonisch}`."
                )));
            }
            roh.push(Token::Name(kanonisch));
            continue;
        }
        if let Some(name) = griechisch_zu_name(c) {
            let mut name = name.to_string();
            i += 1;
            lies_index(&chars, &mut i, &mut name);
            roh.push(Token::Name(name));
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && i + 1 < chars.len() && chars[i + 1].is_ascii_digit())
        {
            let start = i;
            let mut hatte_punkt = false;
            while i < chars.len() {
                if chars[i].is_ascii_digit() {
                    i += 1;
                } else if chars[i] == '.' && !hatte_punkt {
                    hatte_punkt = true;
                    i += 1;
                } else {
                    break;
                }
            }
            // Scientific notation only when `e`/`E` is followed by optional sign + digit.
            if i < chars.len() && (chars[i] == 'e' || chars[i] == 'E') {
                let mut j = i + 1;
                if j < chars.len() && (chars[j] == '+' || chars[j] == '-') {
                    j += 1;
                }
                if j < chars.len() && chars[j].is_ascii_digit() {
                    i = j;
                    while i < chars.len() && chars[i].is_ascii_digit() {
                        i += 1;
                    }
                }
            }
            let txt: String = chars[start..i].iter().collect();
            let val: f64 = txt.parse().map_err(|_| ParseFehler::Syntax)?;
            if !val.is_finite() {
                return Err(ParseFehler::Syntax);
            }
            roh.push(Token::Zahl(val, lex_zahl_info(&txt, val)));
            continue;
        }
        if c.is_ascii_alphabetic() {
            let start = i;
            while i < chars.len() && chars[i].is_ascii_alphabetic() {
                i += 1;
            }
            let mut wort: String = chars[start..i].iter().collect();
            lies_index(&chars, &mut i, &mut wort);
            // Split juxtaposed known context symbols like `mc` -> `m`, `c` only when every single
            // letter is a known symbol and the combined word is not a function/symbol/unit itself.
            let nicht_aufteilen = wort.len() == 1
                || wort.contains('_')
                || ist_bekannter_latex_name(&wort)
                || einzel_einheit(&wort).is_some()
                || kontext.is_some_and(|k| k.symbole.contains_key(&wort));
            if !nicht_aufteilen
                && kontext.is_some_and(|k| {
                    wort.chars().all(|ch| {
                        let mut buf = [0u8; 4];
                        k.symbole.contains_key(ch.encode_utf8(&mut buf))
                    })
                })
            {
                for ch in wort.chars() {
                    roh.push(Token::Name(ch.to_string()));
                }
            } else {
                roh.push(Token::Name(wort));
            }
            continue;
        }
        match c {
            '+' => roh.push(Token::Plus),
            '-' => roh.push(Token::Minus),
            '*' => roh.push(Token::Mal),
            '/' => roh.push(Token::Durch),
            '^' => roh.push(Token::Hoch),
            '(' => roh.push(Token::Auf),
            ')' => roh.push(Token::Zu),
            '=' => roh.push(Token::Gleich),
            '_' => {
                if !haenge_tiefstellung_vor_hoch(&mut roh, &chars, &mut i) {
                    return Err(ParseFehler::Syntax);
                }
                continue;
            }
            // Non-Level-1 notation (commutators, multi-arg calls, bra-ket, derivatives) stays undecidable.
            '[' | ']' | ',' | ';' | '|' | '⟨' | '⟩' | '\'' | '′' => {
                return Err(ParseFehler::Unentscheidbar(format!(
                    "Zeichen `{c}` gehört nicht zu Stufe 1."
                )));
            }
            _ => return Err(ParseFehler::Syntax),
        }
        i += 1;
    }

    // Keep leading-integer rounding metadata only at the start of an expression/side
    // when not followed by `^`, `/`, `+`, or `-`.
    let mut am_anfang = true;
    for idx in 0..roh.len() {
        if matches!(roh[idx], Token::Gleich) {
            am_anfang = true;
        } else if am_anfang && matches!(roh[idx], Token::Plus | Token::Minus) {
            continue;
        } else if am_anfang {
            let gesperrt = matches!(
                roh.get(idx + 1),
                Some(Token::Hoch | Token::Durch | Token::Plus | Token::Minus)
            );
            if gesperrt {
                if let Token::Zahl(_, info) = &mut roh[idx] {
                    info.fuehrend = None;
                }
            }
            am_anfang = false;
        } else if let Token::Zahl(_, info) = &mut roh[idx] {
            info.fuehrend = None;
        }
    }

    // Replace `^*` / `^{*}` with a dummy exponent `^1` so broken syntax (e.g. `\psi_0^* = `)
    // still fails parsing as `Syntax` before returning `Unentscheidbar`.
    let mut bereinigt = Vec::with_capacity(roh.len());
    let mut hat_konjugation = false;
    let mut j = 0;
    while j < roh.len() {
        if matches!(roh[j..], [Token::Hoch, Token::Mal, ..]) {
            bereinigt.extend([Token::Hoch, Token::Zahl(1.0, ZahlInfo::EXAKT)]);
            hat_konjugation = true;
            j += 2;
        } else if matches!(
            roh[j..],
            [Token::Hoch, Token::Auf, Token::Mal, Token::Zu, ..]
        ) {
            bereinigt.extend([Token::Hoch, Token::Zahl(1.0, ZahlInfo::EXAKT)]);
            hat_konjugation = true;
            j += 4;
        } else {
            bereinigt.push(roh[j].clone());
            j += 1;
        }
    }

    // Insert implicit multiplication tokens (`2x`, `m v^2`, `(a+b)(c+d)`).
    let mut out = Vec::with_capacity(bereinigt.len() * 2);
    for tok in bereinigt {
        if let Some(prev) = out.last() {
            let implizit = match (prev, &tok) {
                (Token::Zahl(..) | Token::Zu, Token::Name(_) | Token::Auf | Token::Zahl(..)) => {
                    true
                }
                (Token::Name(n), Token::Name(_) | Token::Auf) => !ist_funktion(n),
                _ => false,
            };
            if implizit {
                out.push(Token::Mal);
            }
        }
        out.push(tok);
    }
    Ok((out, hat_konjugation))
}

#[derive(Debug, Clone)]
enum Expr {
    Zahl(f64, ZahlInfo),
    Var(String),
    Neg(Box<Expr>),
    Add(Box<Expr>, Box<Expr>),
    Sub(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
    Div(Box<Expr>, Box<Expr>),
    Pow(Box<Expr>, Box<Expr>),
    Aufruf(String, Box<Expr>),
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
    tiefe: usize,
}

impl<'a> Parser<'a> {
    fn neu(tokens: &'a [Token]) -> Self {
        Self {
            tokens,
            pos: 0,
            tiefe: 0,
        }
    }

    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn next(&mut self) -> Option<&Token> {
        let t = self.tokens.get(self.pos)?;
        self.pos += 1;
        Some(t)
    }

    fn rein(&mut self) -> Result<(), ParseFehler> {
        self.tiefe += 1;
        if self.tiefe > MAX_TIEFE {
            return Err(ParseFehler::Syntax);
        }
        Ok(())
    }

    fn raus(&mut self) {
        self.tiefe -= 1;
    }

    fn parse_add(&mut self) -> Result<Expr, ParseFehler> {
        self.rein()?;
        let mut links = self.parse_mul()?;
        while let Some(tok) = self.peek() {
            match tok {
                Token::Plus => {
                    self.next();
                    let rechts = self.parse_mul()?;
                    links = Expr::Add(Box::new(links), Box::new(rechts));
                }
                Token::Minus => {
                    self.next();
                    let rechts = self.parse_mul()?;
                    links = Expr::Sub(Box::new(links), Box::new(rechts));
                }
                _ => break,
            }
        }
        self.raus();
        Ok(links)
    }

    fn parse_mul(&mut self) -> Result<Expr, ParseFehler> {
        self.rein()?;
        let mut links = self.parse_unary()?;
        while let Some(tok) = self.peek() {
            match tok {
                Token::Mal => {
                    self.next();
                    let rechts = self.parse_unary()?;
                    links = Expr::Mul(Box::new(links), Box::new(rechts));
                }
                Token::Durch => {
                    self.next();
                    let rechts = self.parse_unary()?;
                    links = Expr::Div(Box::new(links), Box::new(rechts));
                }
                _ => break,
            }
        }
        self.raus();
        Ok(links)
    }

    fn parse_unary(&mut self) -> Result<Expr, ParseFehler> {
        self.rein()?;
        let erg = match self.peek() {
            Some(Token::Plus) => {
                self.next();
                self.parse_unary()?
            }
            Some(Token::Minus) => {
                self.next();
                let inner = self.parse_unary()?;
                Expr::Neg(Box::new(inner))
            }
            _ => self.parse_pow()?,
        };
        self.raus();
        Ok(erg)
    }

    fn parse_pow(&mut self) -> Result<Expr, ParseFehler> {
        self.rein()?;
        let basis = self.parse_primary()?;
        let erg = if matches!(self.peek(), Some(Token::Hoch)) {
            self.next();
            let exp = self.parse_unary()?;
            Expr::Pow(Box::new(basis), Box::new(exp))
        } else {
            basis
        };
        self.raus();
        Ok(erg)
    }

    fn parse_primary(&mut self) -> Result<Expr, ParseFehler> {
        self.rein()?;
        let erg = match self.next().cloned() {
            Some(Token::Zahl(v, info)) => Expr::Zahl(v, info),
            Some(Token::Name(name)) if ist_funktion(&name) => {
                let exp = if matches!(self.peek(), Some(Token::Hoch)) {
                    self.next();
                    let e = self.parse_unary()?;
                    if !matches!(
                        eval_konstant(&e),
                        Some(v) if v.is_finite() && v >= 1.0 && v.fract() == 0.0
                    ) {
                        self.raus();
                        return Err(ParseFehler::Unentscheidbar(format!(
                            "Exponent an `{name}` gehört nicht zu Stufe 1."
                        )));
                    }
                    if matches!(self.peek(), Some(Token::Mal)) {
                        self.next();
                    }
                    Some(e)
                } else {
                    None
                };
                let arg = if matches!(self.peek(), Some(Token::Auf)) {
                    self.next();
                    let inner = self.parse_add()?;
                    if !matches!(self.next(), Some(Token::Zu)) {
                        self.raus();
                        return Err(ParseFehler::Syntax);
                    }
                    inner
                } else {
                    self.parse_pow()?
                };
                let aufruf = Expr::Aufruf(name, Box::new(arg));
                match exp {
                    Some(e) => Expr::Pow(Box::new(aufruf), Box::new(e)),
                    None => aufruf,
                }
            }
            Some(Token::Name(name)) => Expr::Var(name),
            Some(Token::Auf) => {
                let inner = self.parse_add()?;
                if !matches!(self.next(), Some(Token::Zu)) {
                    self.raus();
                    return Err(ParseFehler::Syntax);
                }
                inner
            }
            _ => {
                self.raus();
                return Err(ParseFehler::Syntax);
            }
        };
        self.raus();
        Ok(erg)
    }
}

fn parse_ausdruck_tokens(tokens: &[Token]) -> Result<Expr, ParseFehler> {
    if tokens.is_empty() {
        return Err(ParseFehler::Syntax);
    }
    let mut p = Parser::neu(tokens);
    let expr = p.parse_add()?;
    if p.pos != tokens.len() {
        return Err(ParseFehler::Syntax);
    }
    Ok(expr)
}

fn parse_schritt(roh: &str, kontext: Option<&MatheKontext>) -> Result<Schritt, ParseFehler> {
    if roh.len() > MAX_EINGABE_LAENGE {
        return Err(ParseFehler::Unentscheidbar(
            "Ausdruck überschreitet die maximale Länge für Stufe 1.".into(),
        ));
    }
    let norm = normalisiere(roh)?;
    if norm.len() > MAX_EINGABE_LAENGE * 2 {
        return Err(ParseFehler::Unentscheidbar(
            "Normalisierter Ausdruck überschreitet die maximale Länge für Stufe 1.".into(),
        ));
    }
    let (tokens, hat_konjugation) = tokenisiere(&norm, kontext)?;
    if tokens.len() > MAX_TOKENS {
        return Err(ParseFehler::Unentscheidbar(
            "Ausdruck enthält zu viele Token für Stufe 1.".into(),
        ));
    }
    let gleich_pos: Vec<usize> = tokens
        .iter()
        .enumerate()
        .filter_map(|(i, t)| matches!(t, Token::Gleich).then_some(i))
        .collect();
    let schritt = match gleich_pos.as_slice() {
        [] => Schritt::Ausdruck(parse_ausdruck_tokens(&tokens)?),
        [pos] => {
            let l = parse_ausdruck_tokens(&tokens[..*pos])?;
            let r = parse_ausdruck_tokens(&tokens[*pos + 1..])?;
            Schritt::Gleichung(l, r)
        }
        _ => return Err(ParseFehler::Syntax),
    };
    if hat_konjugation {
        return Err(ParseFehler::Unentscheidbar(
            "Komplex-Konjugation `^*` gehört nicht zu Stufe 1.".into(),
        ));
    }
    Ok(schritt)
}

// ---------------------------------------------------------------------------
// Dimension checking
// ---------------------------------------------------------------------------

fn dimension_symbol(name: &str, kontext: Option<&MatheKontext>) -> Option<Dimension> {
    if let Some(k) = kontext {
        if let Some(d) = k.dimension_fuer(name) {
            return Some(d);
        }
    }
    if name == "pi" || name == "e" {
        return Some(Dimension::DIMENSIONSLOS);
    }
    // With a context, unknown names are variables, never same-named units (e.g. `s`, `t`, `m`).
    if kontext.is_some() {
        return None;
    }
    einzel_einheit(name)
}

fn ist_null_literal(expr: &Expr) -> bool {
    match expr {
        Expr::Zahl(v, _) => *v == 0.0,
        Expr::Neg(a) => ist_null_literal(a),
        Expr::Mul(a, b) => ist_null_literal(a) || ist_null_literal(b),
        _ => false,
    }
}

fn konstanter_exponent(expr: &Expr) -> Option<i8> {
    let val = eval_konstant(expr)?;
    let gerundet = val.round();
    if (val - gerundet).abs() < 1e-9 && (-16.0..=16.0).contains(&gerundet) {
        Some(gerundet as i8)
    } else {
        None
    }
}

fn eval_konstant(expr: &Expr) -> Option<f64> {
    match expr {
        Expr::Zahl(v, _) => Some(*v),
        Expr::Neg(a) => Some(-eval_konstant(a)?),
        Expr::Add(a, b) => Some(eval_konstant(a)? + eval_konstant(b)?),
        Expr::Sub(a, b) => Some(eval_konstant(a)? - eval_konstant(b)?),
        Expr::Mul(a, b) => Some(eval_konstant(a)? * eval_konstant(b)?),
        Expr::Div(a, b) => {
            let d = eval_konstant(b)?;
            (d.abs() > EPS).then(|| eval_konstant(a).map(|n| n / d))?
        }
        _ => None,
    }
}

fn dimension_ausdruck(
    expr: &Expr,
    kontext: Option<&MatheKontext>,
    sys: Einheitensystem,
) -> Result<Option<Dimension>, String> {
    match expr {
        // Zero is dimension-neutral (e.g. `F - m * a = 0`, `v = 0`, `F + 0`).
        Expr::Zahl(v, _) if *v == 0.0 => Ok(None),
        Expr::Zahl(..) => Ok(Some(Dimension::DIMENSIONSLOS)),
        Expr::Var(name) => Ok(dimension_symbol(name, kontext)),
        Expr::Neg(a) => dimension_ausdruck(a, kontext, sys),
        Expr::Add(a, b) | Expr::Sub(a, b) => {
            let da = dimension_ausdruck(a, kontext, sys)?;
            let db = dimension_ausdruck(b, kontext, sys)?;
            match (da, db) {
                (Some(x), Some(y)) => {
                    if x.aequivalent_in(y, sys) {
                        Ok(Some(x))
                    } else if kontext.is_none()
                        && !(ist_einheiten_groesse(a) && ist_einheiten_groesse(b))
                    {
                        Ok(None)
                    } else {
                        Err(format!("{x} ≠ {y}"))
                    }
                }
                (Some(x), None) if ist_null_literal(b) => Ok(Some(x)),
                (None, Some(y)) if ist_null_literal(a) => Ok(Some(y)),
                _ => Ok(None),
            }
        }
        Expr::Mul(a, b) => {
            let da = dimension_ausdruck(a, kontext, sys)?;
            let db = dimension_ausdruck(b, kontext, sys)?;
            if ist_null_literal(a) || ist_null_literal(b) {
                return Ok(None);
            }
            Ok(match (da, db) {
                (Some(x), Some(y)) => x.checked_mul(y),
                _ => None,
            })
        }
        Expr::Div(a, b) => {
            let da = dimension_ausdruck(a, kontext, sys)?;
            let db = dimension_ausdruck(b, kontext, sys)?;
            Ok(match (da, db) {
                (Some(x), Some(y)) => x.checked_div(y),
                _ => None,
            })
        }
        Expr::Pow(a, b) => {
            let da = dimension_ausdruck(a, kontext, sys)?;
            let db = dimension_ausdruck(b, kontext, sys)?;
            if let Some(y) = db {
                if !y.aequivalent_in(Dimension::DIMENSIONSLOS, sys) {
                    return if kontext.is_some() {
                        Err(format!("Exponent muss dimensionslos sein, nicht {y}"))
                    } else {
                        Ok(None)
                    };
                }
            }
            let Some(x) = da else {
                return Ok(None);
            };
            if x.aequivalent_in(Dimension::DIMENSIONSLOS, sys) {
                return Ok(Some(Dimension::DIMENSIONSLOS));
            }
            Ok(konstanter_exponent(b).and_then(|n| x.checked_pow(n)))
        }
        Expr::Aufruf(name, arg) => {
            let da = dimension_ausdruck(arg, kontext, sys)?;
            match name.as_str() {
                "abs" => Ok(da),
                "sqrt" => Ok(da.and_then(|d| {
                    if d.m % 2 == 0
                        && d.l % 2 == 0
                        && d.t % 2 == 0
                        && d.i % 2 == 0
                        && d.theta % 2 == 0
                    {
                        Some(Dimension::neu(
                            d.m / 2,
                            d.l / 2,
                            d.t / 2,
                            d.i / 2,
                            d.theta / 2,
                        ))
                    } else {
                        None
                    }
                })),
                _ => {
                    if let Some(d) = da {
                        if !d.aequivalent_in(Dimension::DIMENSIONSLOS, sys) && kontext.is_some() {
                            return Err(format!(
                                "Argument von {name} muss dimensionslos sein, nicht {d}"
                            ));
                        }
                    }
                    Ok(Some(Dimension::DIMENSIONSLOS))
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Deterministic multi-point numeric evaluation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NumerikUrteil {
    Gleich,
    Vorzeichen,
    Faktor,
    Ungleich,
    Unentscheidbar,
}

fn konstanten_wert(name: &str, kontext: Option<&MatheKontext>) -> Option<f64> {
    if let Some(k) = kontext {
        if let Some(sym) = k.symbole.get(name) {
            if sym.ist_konstante {
                if let Some(w) = sym.wert {
                    return Some(w);
                }
            } else {
                return None;
            }
        }
    }
    match name {
        "pi" => Some(std::f64::consts::PI),
        "e" => Some(std::f64::consts::E),
        _ => None,
    }
}

fn sammle_variablen(expr: &Expr, kontext: Option<&MatheKontext>, out: &mut BTreeSet<String>) {
    match expr {
        Expr::Zahl(..) => {}
        Expr::Var(n) => {
            if konstanten_wert(n, kontext).is_none() {
                out.insert(n.clone());
            }
        }
        Expr::Neg(a) | Expr::Aufruf(_, a) => sammle_variablen(a, kontext, out),
        Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) | Expr::Pow(a, b) => {
            sammle_variablen(a, kontext, out);
            sammle_variablen(b, kontext, out);
        }
    }
}

fn freie_variablen(expr: &Expr, kontext: Option<&MatheKontext>) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    sammle_variablen(expr, kontext, &mut out);
    out
}

fn enthaelt_variable(expr: &Expr, ziel: &str) -> bool {
    match expr {
        Expr::Zahl(..) => false,
        Expr::Var(n) => n == ziel,
        Expr::Neg(a) | Expr::Aufruf(_, a) => enthaelt_variable(a, ziel),
        Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) | Expr::Pow(a, b) => {
            enthaelt_variable(a, ziel) || enthaelt_variable(b, ziel)
        }
    }
}

fn ersetze_variable(expr: &Expr, ziel: &str, ersatz: &Expr) -> Expr {
    match expr {
        Expr::Zahl(v, info) => Expr::Zahl(*v, *info),
        Expr::Var(n) if n == ziel => ersatz.clone(),
        Expr::Var(n) => Expr::Var(n.clone()),
        Expr::Neg(a) => Expr::Neg(Box::new(ersetze_variable(a, ziel, ersatz))),
        Expr::Aufruf(f, a) => Expr::Aufruf(f.clone(), Box::new(ersetze_variable(a, ziel, ersatz))),
        Expr::Add(a, b) => Expr::Add(
            Box::new(ersetze_variable(a, ziel, ersatz)),
            Box::new(ersetze_variable(b, ziel, ersatz)),
        ),
        Expr::Sub(a, b) => Expr::Sub(
            Box::new(ersetze_variable(a, ziel, ersatz)),
            Box::new(ersetze_variable(b, ziel, ersatz)),
        ),
        Expr::Mul(a, b) => Expr::Mul(
            Box::new(ersetze_variable(a, ziel, ersatz)),
            Box::new(ersetze_variable(b, ziel, ersatz)),
        ),
        Expr::Div(a, b) => Expr::Div(
            Box::new(ersetze_variable(a, ziel, ersatz)),
            Box::new(ersetze_variable(b, ziel, ersatz)),
        ),
        Expr::Pow(a, b) => Expr::Pow(
            Box::new(ersetze_variable(a, ziel, ersatz)),
            Box::new(ersetze_variable(b, ziel, ersatz)),
        ),
    }
}

/// Internal keys for the 5 SI base dimensions in `testpunkte`, so unit conversions like
/// `1000 m == 1 km` or `3.6 km/h == 1 m/s` evaluate to the exact same value at every test point.
const SI_BASIS_KEYS: [&str; 5] = ["\0m", "\0l", "\0t", "\0i", "\0th"];

fn einheit_wert(name: &str, env: &BTreeMap<String, f64>) -> Option<f64> {
    let (dim, faktor) = einzel_einheit_faktor(name)?;
    let exps = [dim.m, dim.l, dim.t, dim.i, dim.theta];
    let mut v = faktor;
    for (key, exp) in SI_BASIS_KEYS.iter().zip(exps) {
        if exp != 0 {
            v *= env.get(*key)?.powi(i32::from(exp));
        }
    }
    v.is_finite().then_some(v)
}

/// Returns true iff `expr` is a concrete quantity-with-unit expression (e.g. `1000 m`, `3.6 km/h`,
/// `1 N * m`, `1.5 h`) rather than a symbolic physics formula (e.g. `g * t`, `m * g * h`).
fn ist_einheiten_groesse(expr: &Expr) -> bool {
    fn pruefe(
        e: &Expr,
        hat_zahl: &mut bool,
        hat_einheit: &mut bool,
        klein_einzel: &mut BTreeSet<String>,
    ) -> bool {
        match e {
            Expr::Zahl(..) => {
                *hat_zahl = true;
                true
            }
            Expr::Var(n) => {
                if einzel_einheit_faktor(n).is_none() {
                    return false;
                }
                *hat_einheit = true;
                let mut ch = n.chars();
                if matches!((ch.next(), ch.next()), (Some(c), None) if c.is_ascii_lowercase()) {
                    klein_einzel.insert(n.clone());
                }
                true
            }
            Expr::Neg(a) | Expr::Aufruf(_, a) => pruefe(a, hat_zahl, hat_einheit, klein_einzel),
            Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) => {
                pruefe(a, hat_zahl, hat_einheit, klein_einzel)
                    && pruefe(b, hat_zahl, hat_einheit, klein_einzel)
            }
            Expr::Pow(a, b) => {
                pruefe(a, hat_zahl, hat_einheit, klein_einzel) && eval_konstant(b).is_some()
            }
        }
    }
    let mut hat_zahl = false;
    let mut hat_einheit = false;
    let mut klein_einzel = BTreeSet::new();
    pruefe(expr, &mut hat_zahl, &mut hat_einheit, &mut klein_einzel)
        && hat_zahl
        && hat_einheit
        && klein_einzel.len() < 3
}

fn eval(expr: &Expr, env: &BTreeMap<String, f64>, kontext: Option<&MatheKontext>) -> Option<f64> {
    eval_mit_einheiten(expr, env, kontext, false)
}

fn eval_mit_einheiten(
    expr: &Expr,
    env: &BTreeMap<String, f64>,
    kontext: Option<&MatheKontext>,
    mit_einheiten: bool,
) -> Option<f64> {
    eval_kern(expr, env, kontext, mit_einheiten, None, &mut 0)
}

fn eval_kern(
    expr: &Expr,
    env: &BTreeMap<String, f64>,
    kontext: Option<&MatheKontext>,
    mit_einheiten: bool,
    verschiebung: Option<(usize, f64)>,
    idx: &mut usize,
) -> Option<f64> {
    let v = match expr {
        Expr::Zahl(x, _) => {
            let cur = *idx;
            *idx += 1;
            match verschiebung {
                Some((ziel, delta)) if cur == ziel => *x + delta,
                _ => *x,
            }
        }
        Expr::Var(n) => konstanten_wert(n, kontext)
            .or_else(|| {
                if mit_einheiten {
                    einheit_wert(n, env)
                } else {
                    None
                }
            })
            .or_else(|| env.get(n).copied())?,
        Expr::Neg(a) => -eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?,
        Expr::Add(a, b) => {
            eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?
                + eval_kern(b, env, kontext, mit_einheiten, verschiebung, idx)?
        }
        Expr::Sub(a, b) => {
            eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?
                - eval_kern(b, env, kontext, mit_einheiten, verschiebung, idx)?
        }
        Expr::Mul(a, b) => {
            eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?
                * eval_kern(b, env, kontext, mit_einheiten, verschiebung, idx)?
        }
        Expr::Div(a, b) => {
            // Evaluate numerator before denominator so literal indices match `sammle_rundungen`.
            let n = eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?;
            let d = eval_kern(b, env, kontext, mit_einheiten, verschiebung, idx)?;
            if d.abs() < 1e-12 {
                return None;
            }
            n / d
        }
        Expr::Pow(a, b) => eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?.powf(
            eval_kern(b, env, kontext, mit_einheiten, verschiebung, idx)?,
        ),
        Expr::Aufruf(f, a) => {
            let x = eval_kern(a, env, kontext, mit_einheiten, verschiebung, idx)?;
            match f.as_str() {
                "sin" => x.sin(),
                "cos" => x.cos(),
                "tan" => x.tan(),
                "exp" => x.exp(),
                "ln" => x.ln(),
                "log" => x.log10(),
                "sqrt" => x.sqrt(),
                "abs" => x.abs(),
                _ => return None,
            }
        }
    };
    v.is_finite().then_some(v)
}

/// Deterministic SplitMix64 PRNG so every run uses the exact same test points.
struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / ((1u64 << 53) as f64)
    }
}

fn testpunkte(vars: &BTreeSet<String>) -> Vec<BTreeMap<String, f64>> {
    let mut rng = SplitMix64(0x5EED_2346_u64);
    let mut punkte = Vec::with_capacity(16);
    for idx in 0..16 {
        let mut env = BTreeMap::new();
        for key in SI_BASIS_KEYS {
            env.insert(key.to_string(), 0.7 + 3.7 * rng.unit());
        }
        for name in vars {
            let mag = 0.6 + 4.1 * rng.unit();
            // First 8 points strictly positive (for `sqrt`/`ln`), next 8 mixed sign.
            let val = if idx < 8 || (rng.next_u64() & 1) == 0 {
                mag
            } else {
                -mag
            };
            env.insert(name.clone(), val);
        }
        punkte.push(env);
    }
    punkte
}

fn nah(a: f64, b: f64) -> bool {
    (a - b).abs() <= EPS * (1.0 + a.abs().max(b.abs()))
}

fn nah_rel(a: f64, b: f64) -> bool {
    let scale = a.abs().max(b.abs());
    scale == 0.0 || (a - b).abs() <= EPS * scale
}

fn ist_identisch_null(expr: &Expr, kontext: Option<&MatheKontext>) -> bool {
    let vars = freie_variablen(expr, kontext);
    if vars.is_empty() {
        return eval(expr, &BTreeMap::new(), kontext).is_some_and(|v| nah(v, 0.0));
    }
    let mut gueltig = 0usize;
    for env in testpunkte(&vars) {
        if let Some(v) = eval(expr, &env, kontext) {
            gueltig += 1;
            if !nah(v, 0.0) {
                return false;
            }
        }
    }
    gueltig >= MIN_PUNKTE
}

fn vergleiche_ausdruecke(a: &Expr, b: &Expr, kontext: Option<&MatheKontext>) -> NumerikUrteil {
    let mut vars = BTreeSet::new();
    sammle_variablen(a, kontext, &mut vars);
    sammle_variablen(b, kontext, &mut vars);

    let mit_einheiten = kontext.is_none() && ist_einheiten_groesse(a) && ist_einheiten_groesse(b);

    let punkte = if vars.is_empty() {
        vec![BTreeMap::new()]
    } else {
        testpunkte(&vars)
    };
    let paare: Vec<(&BTreeMap<String, f64>, f64, f64)> = punkte
        .iter()
        .filter_map(|env| {
            Some((
                env,
                eval_mit_einheiten(a, env, kontext, mit_einheiten)?,
                eval_mit_einheiten(b, env, kontext, mit_einheiten)?,
            ))
        })
        .collect();

    let min_noetig = if vars.is_empty() { 1 } else { MIN_PUNKTE };
    if paare.len() < min_noetig {
        return NumerikUrteil::Unentscheidbar;
    }

    // Any tiny nonzero summand swallowed next to a much larger one makes equality, sign,
    // and factor comparisons unreliable in f64 (e.g. `h f - 3.7e-19` vs `h f - 5e-19`).
    let instabil = || {
        paare.iter().any(|&(env, _, _)| {
            summe_verliert_aufloesung(a, env, kontext, mit_einheiten)
                || summe_verliert_aufloesung(b, env, kontext, mit_einheiten)
        })
    };

    if paare.iter().all(|&(_, va, vb)| nah_rel(va, vb)) {
        return if instabil() {
            NumerikUrteil::Unentscheidbar
        } else {
            NumerikUrteil::Gleich
        };
    }

    // Cancellation / floating-point zero (e.g. `sin(pi) = 0`, `0.1 + 0.2 - 0.3 = 0`):
    // stay undecidable instead of reporting a false error.
    if paare
        .iter()
        .any(|&(_, va, vb)| (va == 0.0 || vb == 0.0) && va.abs().max(vb.abs()) <= EPS)
    {
        return NumerikUrteil::Unentscheidbar;
    }

    if paare.iter().all(|&(_, va, vb)| nah_rel(va, -vb))
        && paare.iter().any(|&(_, va, _)| va != 0.0)
    {
        return if instabil() {
            NumerikUrteil::Unentscheidbar
        } else {
            NumerikUrteil::Vorzeichen
        };
    }

    let nicht_null: Vec<(f64, f64)> = paare
        .iter()
        .filter_map(|&(_, va, vb)| (vb.abs() > EPS).then_some((va, vb)))
        .collect();
    if nicht_null.len() >= min_noetig {
        let verhaeltnis = nicht_null[0].0 / nicht_null[0].1;
        if verhaeltnis.is_finite()
            && verhaeltnis.abs() > EPS
            && !nah(verhaeltnis, 1.0)
            && !nah(verhaeltnis, -1.0)
            && paare.iter().all(|&(_, va, vb)| nah(va, verhaeltnis * vb))
        {
            return if instabil() {
                NumerikUrteil::Unentscheidbar
            } else {
                NumerikUrteil::Faktor
            };
        }
    }

    NumerikUrteil::Ungleich
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cortex::{Angaben, Dimension, Einheitensystem, MatheKontext, SymbolBedeutung};

    #[test]
    fn correct_derivation_chain_with_latex_and_implicit_mul() {
        let ctx = MatheKontext::standard_si();
        let schritte = [
            r"E = \frac{1}{2} m v^2",
            r"E = 0.5 \cdot m \cdot v \cdot v",
            r"E = \frac{m v^2}{2}",
        ];
        assert_eq!(pruefe_kette(&schritte, Some(&ctx)), PruefUrteil::Korrekt);
    }

    #[test]
    fn sign_error_in_step_two_is_found_without_spoiler() {
        let schritte = [r"(a - b)^2", r"a^2 - 2 a b + b^2", r"-(a^2 - 2 a b + b^2)"];
        match pruefe_kette(&schritte, None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 2);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Vorzeichen);
                assert!(!b.hinweis.contains("2 a b"));
            }
            other => panic!("expected Vorzeichen error at step 2, got {other:?}"),
        }
    }

    #[test]
    fn factor_error_missing_half_in_kinetic_energy() {
        let ctx = MatheKontext::standard_si();
        let schritte = [r"E = \frac{1}{2} m v^2", r"E = m v^2"];
        match pruefe_kette(&schritte, Some(&ctx)) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 1);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Faktor);
                assert!(!b.hinweis.contains("0.5"));
                assert!(!b.hinweis.contains("1/2"));
            }
            other => panic!("expected Faktor error at step 1, got {other:?}"),
        }
    }

    #[test]
    fn unit_mismatch_in_si_detected_before_numerics() {
        let ctx = MatheKontext::standard_si();
        // F has [N] = kg*m/s^2, while m*v has [kg*m/s].
        let schritte = ["F = m * v"];
        match pruefe_kette(&schritte, Some(&ctx)) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 0);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Einheit);
            }
            other => panic!("expected Einheit error, got {other:?}"),
        }
        // Adding incompatible units directly also triggers Einheit without a context.
        for expr in ["5 m + 3 s", "5 m + 3 s = 8 m"] {
            match pruefe_kette(&[expr], None) {
                PruefUrteil::Fehler(b) => {
                    assert_eq!(b.schritt_index, 0);
                    assert_eq!(b.fehlerklasse, Fehlerklasse::Einheit);
                }
                other => panic!("expected Einheit error for {expr}, got {other:?}"),
            }
        }
    }

    #[test]
    fn natural_units_hbar_c_allows_e_equals_m() {
        let ctx = MatheKontext::natuerlich_hbar_c();
        assert_eq!(pruefe_kette(&["E = m"], Some(&ctx)), PruefUrteil::Korrekt);
        assert_eq!(pruefe_kette(&["p = E"], Some(&ctx)), PruefUrteil::Korrekt);
        // Same equation in SI must flag a unit mismatch.
        let si = MatheKontext::standard_si();
        assert!(matches!(
            pruefe_kette(&["E = m"], Some(&si)),
            PruefUrteil::Fehler(SchrittBefund {
                fehlerklasse: Fehlerklasse::Einheit,
                ..
            })
        ));
    }

    #[test]
    fn non_level1_integral_returns_unentscheidbar_without_false_alarm() {
        let urteil = pruefe_kette(&[r"\int_0^1 x^2 dx"], None);
        assert!(
            matches!(
                urteil,
                PruefUrteil::Unentscheidbar {
                    schritt_index: 0,
                    ..
                }
            ),
            "expected Unentscheidbar, got {urteil:?}"
        );
        // `\left( ... \right)` must NOT be confused with `\le`.
        assert_eq!(
            pruefe_ausdruecke(r"\left(x + 1\right)^2", r"x^2 + 2x + 1", None),
            PruefUrteil::Korrekt
        );
    }

    #[test]
    fn syntax_error_on_unclosed_parenthesis() {
        match pruefe_kette(&["2 * (x + 1"], None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 0);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Syntax);
            }
            other => panic!("expected Syntax error, got {other:?}"),
        }
    }

    #[test]
    fn solving_equation_for_variable_is_accepted() {
        let ctx = MatheKontext::standard_si();
        assert_eq!(
            pruefe_kette(&["F = m * a", "a = F / m"], Some(&ctx)),
            PruefUrteil::Korrekt
        );
    }

    #[test]
    fn cortex_angaben_serde_roundtrip_with_and_without_mathe_kontext() {
        // Legacy YAML without `mathe_kontext` loads identically.
        let alt_yaml = "art: fach\npruefer: Prof. Weber\n";
        let alt: Angaben = serde_yaml::from_str(alt_yaml).unwrap();
        assert_eq!(alt.art, "fach");
        assert_eq!(alt.pruefer.as_deref(), Some("Prof. Weber"));
        assert!(alt.mathe_kontext.is_none());
        let alt_out = serde_yaml::to_string(&alt).unwrap();
        assert!(!alt_out.contains("mathe_kontext"));

        // New `Angaben` with `mathe_kontext` round-trips cleanly via YAML and JSON.
        let mut ctx = MatheKontext::natuerlich_hbar_c();
        ctx.symbole.insert(
            "L".into(),
            SymbolBedeutung {
                name: Some("Lagrange-Dichte".into()),
                einheit: Some("GeV^4".into()),
                dimension: Some(Dimension::ENERGIE.checked_pow(4).unwrap()),
                ist_konstante: false,
                wert: None,
            },
        );
        let neu = Angaben {
            mathe_kontext: Some(ctx.clone()),
            ..Angaben::default()
        };
        let yaml = serde_yaml::to_string(&neu).unwrap();
        let geladen: Angaben = serde_yaml::from_str(&yaml).unwrap();
        assert_eq!(geladen.mathe_kontext.as_ref(), Some(&ctx));
        assert_eq!(
            geladen.mathe_kontext.as_ref().unwrap().einheitensystem,
            Einheitensystem::NatuerlichHbarC
        );
    }

    #[test]
    fn zero_literal_is_dimension_neutral() {
        let ctx = MatheKontext::standard_si();
        assert_eq!(
            pruefe_kette(&["F = m * a", "F - m * a = 0"], Some(&ctx)),
            PruefUrteil::Korrekt
        );
        assert_eq!(pruefe_kette(&["v = 0"], Some(&ctx)), PruefUrteil::Korrekt);
        assert_eq!(
            pruefe_kette(&["F + 0 = m * a"], Some(&ctx)),
            PruefUrteil::Korrekt
        );
        // `F + 0` still retains dimension `KRAFT`, so `F + 0 = m * v` must fail as `Einheit`.
        assert!(matches!(
            pruefe_kette(&["F + 0 = m * v"], Some(&ctx)),
            PruefUrteil::Fehler(SchrittBefund {
                fehlerklasse: Fehlerklasse::Einheit,
                ..
            })
        ));
    }

    #[test]
    fn long_flat_sum_returns_unentscheidbar_without_stack_overflow() {
        let sehr_lang = format!("x{}", "+x".repeat(10_000));
        assert!(matches!(
            pruefe_kette(&[&sehr_lang], None),
            PruefUrteil::Unentscheidbar {
                schritt_index: 0,
                ..
            }
        ));
        // Under byte limit (401 bytes) but over `MAX_TOKENS` (256).
        let viele_tokens = format!("x{}", "+x".repeat(200));
        assert!(matches!(
            pruefe_kette(&[&viele_tokens], None),
            PruefUrteil::Unentscheidbar {
                schritt_index: 0,
                ..
            }
        ));
    }

    #[test]
    fn kontext_dimension_overrides_builtin_e_for_elementary_charge() {
        let mut ctx = MatheKontext::standard_si();
        ctx.symbole.insert(
            "e".into(),
            SymbolBedeutung::konstante(
                "Elementarladung",
                "C",
                Dimension::LADUNG,
                1.602_176_634e-19,
            ),
        );
        ctx.symbole.insert(
            "q".into(),
            SymbolBedeutung::groesse("Ladung", "C", Dimension::LADUNG),
        );
        assert_eq!(pruefe_kette(&["q = e"], Some(&ctx)), PruefUrteil::Korrekt);
        assert!(matches!(
            pruefe_kette(&["q = m"], Some(&ctx)),
            PruefUrteil::Fehler(SchrittBefund {
                fehlerklasse: Fehlerklasse::Einheit,
                ..
            })
        ));
    }

    #[test]
    fn variable_factor_equation_derivation_and_lost_factor_detection() {
        let ctx = MatheKontext::standard_si();
        let korrekt = [
            r"E = \frac{1}{2} m v^2",
            r"2 E = m v^2",
            r"v^2 = \frac{2 E}{m}",
            r"v = \sqrt{\frac{2 E}{m}}",
        ];
        assert_eq!(pruefe_kette(&korrekt, Some(&ctx)), PruefUrteil::Korrekt);
        assert_eq!(
            pruefe_kette(&["E = m c^2", "E / m = c^2"], Some(&ctx)),
            PruefUrteil::Korrekt
        );

        let fehlerhaft = [
            r"E = \frac{1}{2} m v^2",
            r"2 E = m v^2",
            r"v^2 = \frac{E}{m}",
        ];
        match pruefe_kette(&fehlerhaft, Some(&ctx)) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 2);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Faktor);
            }
            other => panic!("expected Faktor error at step 2, got {other:?}"),
        }
    }

    #[test]
    fn factor_check_does_not_ignore_zero_points() {
        match pruefe_ausdruecke("4 * x", "abs(x) - x", None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.fehlerklasse, Fehlerklasse::Aequivalenz);
            }
            other => panic!("expected Aequivalenz error, got {other:?}"),
        }
    }

    #[test]
    fn unsupported_notation_is_unentscheidbar_never_error() {
        for expr in [
            r"[x, p] = i * hbar",
            r"f(x, y) = x + y",
            r"⟨ψ|H|ψ⟩ = E",
            r"x = a; b",
            r"\left[a + b\right] = a + b",
            r"x' = v",
            r"x′ = v",
        ] {
            let urteil = pruefe_kette(&[expr], None);
            assert!(
                matches!(urteil, PruefUrteil::Unentscheidbar { .. }),
                "{expr} must be Unentscheidbar, got {urteil:?}"
            );
        }
        // `\sqrt[n]{...}` is normalized before tokenising and must keep working.
        assert_eq!(
            pruefe_kette(&[r"\sqrt[3]{x^3}", "x"], None),
            PruefUrteil::Korrekt
        );
    }

    #[test]
    fn partial_context_does_not_interpret_unknown_variables_as_units() {
        let mut ctx = MatheKontext::default();
        ctx.symbole.insert(
            "v".into(),
            SymbolBedeutung::groesse("Geschwindigkeit", "m/s", Dimension::GESCHWINDIGKEIT),
        );
        ctx.symbole.insert(
            "t".into(),
            SymbolBedeutung::groesse("Zeit", "s", Dimension::ZEIT),
        );

        assert_eq!(pruefe_kette(&["s = v*t"], Some(&ctx)), PruefUrteil::Korrekt);
        assert_eq!(pruefe_kette(&["v = s/t"], Some(&ctx)), PruefUrteil::Korrekt);
        assert_eq!(
            pruefe_kette(&["s = v*t", "v = s/t"], Some(&ctx)),
            PruefUrteil::Korrekt
        );
        assert!(matches!(
            pruefe_kette(&["v = t"], Some(&ctx)),
            PruefUrteil::Fehler(SchrittBefund {
                fehlerklasse: Fehlerklasse::Einheit,
                ..
            })
        ));

        let mut nur_v = MatheKontext::default();
        nur_v.symbole.insert(
            "v".into(),
            SymbolBedeutung::groesse("Geschwindigkeit", "m/s", Dimension::GESCHWINDIGKEIT),
        );
        assert_eq!(
            pruefe_kette(&["v = s/t"], Some(&nur_v)),
            PruefUrteil::Korrekt
        );

        // `number * var` must not fall back to same-named single-letter units when a context is set.
        assert_eq!(
            pruefe_kette(&["s = v*t", "2 s = 2 v*t"], Some(&ctx)),
            PruefUrteil::Korrekt
        );

        let mut s_und_t = MatheKontext::default();
        s_und_t.symbole.insert(
            "s".into(),
            SymbolBedeutung::groesse("Strecke", "m", Dimension::LAENGE),
        );
        s_und_t.symbole.insert(
            "t".into(),
            SymbolBedeutung::groesse("Zeit", "s", Dimension::ZEIT),
        );
        assert_eq!(
            pruefe_kette(&["s = 0.5 g t^2"], Some(&s_und_t)),
            PruefUrteil::Korrekt
        );

        let leer = MatheKontext::default();
        assert_eq!(
            pruefe_kette(&["2 m + 4 = 10", "m = 3"], Some(&leer)),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(&["2 s + 4 = 10", "s = 3"], Some(&leer)),
            PruefUrteil::Korrekt
        );
    }

    #[test]
    fn greek_variables_with_subscripts_parse_and_chain_cleanly() {
        for expr in [
            r"$\omega_0^2 = D / m$",
            r"$\omega_0 = \sqrt{D/m}$",
            r"$\omega_{0}^2 = D / m$",
            r"$\epsilon_0 E = \sigma$",
            r"$\varepsilon_{0} E = \sigma$",
            r"$ω_0 = 5$",
            r"$ω_{0} = 5$",
        ] {
            assert_eq!(pruefe_kette(&[expr], None), PruefUrteil::Korrekt, "{expr}");
        }

        // `\arctan` is not a Level-1 function yet, so it stays `Unentscheidbar` instead of `Syntax`.
        assert!(matches!(
            pruefe_kette(&[r"$\theta_B = \arctan(n_2/n_1)$"], None),
            PruefUrteil::Unentscheidbar { .. }
        ));

        // LaTeX and Unicode Greek subscripts normalize to the same symbol name in a chain.
        assert_eq!(
            pruefe_kette(&[r"$\omega_0^2 = D / m$", r"$ω_0 = \sqrt{D / m}$"], None),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(
                &[r"$\varepsilon_0 E = \sigma$", r"$\epsilon_0 E = \sigma$"],
                None
            ),
            PruefUrteil::Korrekt
        );
        assert!(matches!(
            pruefe_kette(&[r"$\omega_0^2 = D / m$", r"$\omega_0^2 = 2 D / m$"], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Faktor,
                ..
            })
        ));
    }

    #[test]
    fn complex_conjugation_is_unentscheidbar_never_syntax_error() {
        for expr in [
            r"$\psi_0^* \psi_0 = 1$",
            r"$\psi_0^{*} \psi_0 = 1$",
            r"$\psi^*_0 \psi_0 = 1$",
            r"$\psi^*_{0} \psi_0 = 1$",
            r"$\psi^∗_0 \psi_0 = 1$",
            r"$\psi^{*} \psi = 1$",
            r"$\psi^{* } \psi = 1$",
            r"$\psi_0^∗ \psi_0 = 1$",
        ] {
            let urteil = pruefe_kette(&[expr], None);
            assert!(
                matches!(urteil, PruefUrteil::Unentscheidbar { .. }),
                "{expr} must be Unentscheidbar, got {urteil:?}"
            );
        }

        // Real syntax errors involving `^` or `*` must remain `Syntax`.
        for bad in [
            r"$\omega_0^ = 1$",
            r"$2 * * 3 = 6$",
            r"$\omega_0^(*2) = 1$",
            r"$\psi_0^* = $",
            r"$\psi_0^{*} = $",
            r"$\psi^*_0 = $",
            r"$ = \psi_0^*$",
            r"$\psi_0^* + = 1$",
            r"$(\psi_0^* = 1$",
            r"$\psi_0^* = 1 = 2$",
            r"$a \cdot ^* b = 1$",
            r"$\psi_0^{**} = 1$",
            r"$\psi^*_ = 1$",
            r"$\psi_0^*_1 = 1$",
            r"$2^*_0 = 1$",
        ] {
            assert!(
                matches!(
                    pruefe_kette(&[bad], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        fehlerklasse: Fehlerklasse::Syntax,
                        ..
                    })
                ),
                "{bad} must stay Syntax"
            );
        }
    }

    #[test]
    fn reversed_super_and_subscript_matches_standard_order() {
        for expr in [
            r"$\omega^2_0 = D / m$",
            r"$\omega^{2}_{0} = D / m$",
            r"$\omega^2_{eff} = D / m$",
            r"$ω^2_0 = D / m$",
            r"$\omega^{n+1}_0 = D / m$",
        ] {
            assert_eq!(pruefe_kette(&[expr], None), PruefUrteil::Korrekt, "{expr}");
        }

        assert_eq!(
            pruefe_kette(&[r"$\omega^2_0 = D / m$", r"$\omega_0^2 = D / m$"], None),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(&[r"$\omega^2_0 = D / m$", r"$ω_0 = \sqrt{D / m}$"], None),
            PruefUrteil::Korrekt
        );
        assert!(matches!(
            pruefe_kette(&[r"$\omega^2_0 = D / m$", r"$\omega_0^2 = 2 D / m$"], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Faktor,
                ..
            })
        ));

        for bad in [r"$2^3_0 = 8$", r"$\omega^2_ = 1$", r"$\omega_0^2_1 = 1$"] {
            assert!(
                matches!(
                    pruefe_kette(&[bad], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        fehlerklasse: Fehlerklasse::Syntax,
                        ..
                    })
                ),
                "{bad} must stay Syntax"
            );
        }
    }

    #[test]
    fn leading_equals_without_previous_step_is_syntax_error() {
        for bad in [
            r"= \psi_0^*",
            r"$ = \psi_0^*$",
            "= 5",
            "$ = 5$",
            "= x",
            "$ = x$",
        ] {
            assert!(
                matches!(
                    pruefe_kette(&[bad], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        schritt_index: 0,
                        fehlerklasse: Fehlerklasse::Syntax,
                        ..
                    })
                ),
                "{bad} without previous step must be Syntax"
            );
        }
        assert!(matches!(
            pruefe_kette(&["", "= 5"], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Syntax,
                ..
            })
        ));
        assert_eq!(pruefe_kette(&["2 + 3", "= 5"], None), PruefUrteil::Korrekt);
        assert_eq!(
            pruefe_kette(&["E = 0.5 * m * v^2", "= m * v^2 / 2"], None),
            PruefUrteil::Korrekt
        );
    }

    #[test]
    fn unclosed_brackets_return_deterministic_error_without_panic() {
        for kaputt in [
            "(a + b",
            "{a + b",
            r"\left(a + b",
            r"\left{a + b",
            r"\left(a + b\right",
            r"\left",
            r"\frac{a + b",
            r"\frac{a}{b",
            r"\sqrt{a + b",
            r"\sqrt[3{a}",
            r"\mathrm{kg",
        ] {
            assert!(
                matches!(
                    pruefe_kette(&[kaputt], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        schritt_index: 0,
                        fehlerklasse: Fehlerklasse::Syntax,
                        ..
                    })
                ),
                "{kaputt:?} must return Syntax"
            );
        }
        // Square brackets are reserved for non-Level-1 notation (e.g. commutators).
        for eckig in ["[a + b", r"\left[a + b"] {
            assert!(
                matches!(
                    pruefe_kette(&[eckig], None),
                    PruefUrteil::Unentscheidbar {
                        schritt_index: 0,
                        ..
                    }
                ),
                "{eckig:?} must return Unentscheidbar"
            );
        }
    }

    #[test]
    fn deeply_nested_expressions_hit_depth_limit_without_stack_overflow() {
        let tiefe_rund = format!("{}x{}", "(".repeat(100), ")".repeat(100));
        let tiefe_geschweift = format!("{}x{}", "{".repeat(100), "}".repeat(100));
        let tiefe_minus = format!("{}x", "-".repeat(100));
        let tiefe_potenz = format!("{}x", "x^".repeat(100));
        let tiefe_brueche = format!("{}1{}", r"\frac{".repeat(70), "}{1}".repeat(70));
        let tiefe_wurzeln = format!("{}x{}", r"\sqrt{".repeat(70), "}".repeat(70));

        for tief in [
            tiefe_rund,
            tiefe_geschweift,
            tiefe_minus,
            tiefe_potenz,
            tiefe_brueche,
            tiefe_wurzeln,
        ] {
            assert!(
                matches!(
                    pruefe_kette(&[&tief], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        schritt_index: 0,
                        fehlerklasse: Fehlerklasse::Syntax,
                        ..
                    }) | PruefUrteil::Unentscheidbar {
                        schritt_index: 0,
                        ..
                    }
                ),
                "deeply nested input must fail deterministically"
            );
        }
    }

    #[test]
    fn empty_and_unicode_whitespace_steps_are_handled_deterministically() {
        assert_eq!(pruefe_kette(&[], None), PruefUrteil::Korrekt);
        assert_eq!(
            pruefe_kette(&["", "   ", "\t\n\u{00A0}\u{2003}"], None),
            PruefUrteil::Korrekt
        );
        assert!(matches!(
            pruefe_kette(&["x", "="], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Syntax,
                ..
            })
        ));
    }

    #[test]
    fn multibyte_utf8_characters_never_panic_at_slice_boundaries() {
        // Valid Greek Unicode expressions stay Korrekt.
        assert_eq!(pruefe_kette(&["α + β = β + α"], None), PruefUrteil::Korrekt);
        assert_eq!(
            pruefe_kette(&["π * r² = r^2 · π"], None),
            PruefUrteil::Korrekt
        );

        // Umlauts, emojis, and unsupported symbols at command/slice boundaries fail cleanly.
        for eingabe in [
            "Länge = 5",
            r"\text{Länge} = 5",
            "1 + 🚀 = 2",
            r"\frac{🚀}{α}",
            r"\sqrt[α]{β",
            r"\α = 1",
            r"\🚀 = 1",
            "α + 👩‍🔬 = β",
            "a_{ä} = 1",
            "√α = 1",
        ] {
            let urteil = pruefe_kette(&[eingabe], None);
            assert!(
                matches!(
                    urteil,
                    PruefUrteil::Fehler(SchrittBefund {
                        schritt_index: 0,
                        fehlerklasse: Fehlerklasse::Syntax,
                        ..
                    }) | PruefUrteil::Unentscheidbar {
                        schritt_index: 0,
                        ..
                    }
                ),
                "{eingabe:?} must return Syntax or Unentscheidbar, got {urteil:?}"
            );
        }
    }

    #[test]
    fn unit_conversion_equivalence_and_clear_dimension_errors() {
        // SI prefix and derived unit conversions.
        for (a, b) in [
            ("1000 m", "1 km"),
            ("3.6 km/h", "1 m/s"),
            ("3,6 km/h", "1 m/s"),
            ("3{,}6 km/h", "1 m/s"),
            ("100 cm", "1 m"),
            ("1000 mm", "1 m"),
            ("100 cm", "1000 mm"),
            ("2.5 kJ", "2500 J"),
            ("500 mW", "0.5 W"),
            ("2 min", "120 s"),
            ("1.5 h", "90 min"),
            ("1.5 h", "5400 s"),
            ("1 N * m", "1 J"),
            ("1 kOhm", "1000 Ohm"),
            (r"1 kOhm", r"1000 \Omega"),
            ("1000 Pa", "1 kPa"),
            ("1000 Hz", "1 kHz"),
            ("1000 mV", "1 V"),
            ("1000 mA", "1 A"),
        ] {
            assert_eq!(
                pruefe_ausdruecke(a, b, None),
                PruefUrteil::Korrekt,
                "{a} == {b}"
            );
        }

        // Equation chains with unit conversions on the right-hand side.
        assert_eq!(
            pruefe_kette(&["v = 36 km/h", "v = 10 m/s"], None),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(&["t = 1.5 h", "t = 90 min", "t = 5400 s"], None),
            PruefUrteil::Korrekt
        );

        // Wrong conversion factor is caught as Faktor.
        match pruefe_ausdruecke("1000 m", "2 km", None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 1);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Faktor);
            }
            other => panic!("expected Faktor, got {other:?}"),
        }
        match pruefe_kette(&["v = 36 km/h", "v = 36 m/s"], None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.schritt_index, 1);
                assert_eq!(b.fehlerklasse, Fehlerklasse::Faktor);
            }
            other => panic!("expected Faktor, got {other:?}"),
        }

        // Dimension mismatches name the conflicting SI dimensions clearly.
        match pruefe_ausdruecke("1000 m", "1 s", None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.fehlerklasse, Fehlerklasse::Einheit);
                assert!(b.hinweis.contains("m ≠ s"), "{}", b.hinweis);
            }
            other => panic!("expected Einheit, got {other:?}"),
        }
        match pruefe_ausdruecke("10 m/s", "10 m/s^2", None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.fehlerklasse, Fehlerklasse::Einheit);
                assert!(
                    b.hinweis.contains("m·s^-1") && b.hinweis.contains("m·s^-2"),
                    "{}",
                    b.hinweis
                );
            }
            other => panic!("expected Einheit, got {other:?}"),
        }
        match pruefe_kette(&["5 m + 3 s"], None) {
            PruefUrteil::Fehler(b) => {
                assert_eq!(b.fehlerklasse, Fehlerklasse::Einheit);
                assert!(b.hinweis.contains("m ≠ s"), "{}", b.hinweis);
            }
            other => panic!("expected Einheit, got {other:?}"),
        }
    }

    #[test]
    fn algebraic_cancellation_factoring_and_sign_brackets() {
        assert_eq!(
            pruefe_kette(&["(x^2 - 1) / (x - 1)", "x + 1"], None),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(&["x^2 + 5*x + 6", "(x + 2) * (x + 3)"], None),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(&["-(a - b)", "b - a"], None),
            PruefUrteil::Korrekt
        );
        // Comma in function argument list must remain undecidable, not decimal-converted.
        for call in ["f(x, y)", "f(1, 2)"] {
            assert!(
                matches!(
                    pruefe_kette(&[call], None),
                    PruefUrteil::Unentscheidbar { .. } | PruefUrteil::Fehler(_)
                ),
                "{call}"
            );
        }
    }

    #[test]
    fn symbolic_formulas_without_context_do_not_misread_variables_as_si_units() {
        // Pure symbolic formulas must not treat `t` (tonne) == 10^6 `g` (gram) or `h` == 3600 `s`.
        assert!(matches!(
            pruefe_kette(&["v = g * t", "v = 1000000 * g^2"], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Aequivalenz,
                ..
            })
        ));
        assert!(matches!(
            pruefe_kette(&["E = m * g * h", "E = 3600 * m * g * s"], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Aequivalenz,
                ..
            })
        ));
        assert!(matches!(
            pruefe_kette(&["E = 0.5 * m * g * h", "E = 1800 * m * g * s"], None),
            PruefUrteil::Fehler(SchrittBefund {
                schritt_index: 1,
                fehlerklasse: Fehlerklasse::Aequivalenz,
                ..
            })
        ));

        // Symmetric single-letter LHS/RHS equations must stay Korrekt without context.
        assert_eq!(
            pruefe_kette(&["F = m * g", "m * g = F"], None),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(&["W = F * s", "F * s = W"], None),
            PruefUrteil::Korrekt
        );
    }

    #[test]
    fn single_var_non_solved_transforms_and_rounded_results_are_not_flagged() {
        for (vor, nach) in [
            (r"e^{2x} = 5", r"2x = \ln 5"),
            (r"\sqrt{x+1} = 3", r"x + 1 = 9"),
            (r"(x+1)^2 = 9", r"x + 1 = 3"),
            (r"x + 1 = 3", r"x + 1 = -3"),
            (r"(x-2)(x-3) = 0", r"x - 2 = 0"),
            (r"x - 2 = 0", r"x - 3 = 0"),
            (r"r = 2", r"r^2 = 4"),
            (r"3x = 10", r"x = 3.33"),
            (r"3x = 10", r"x = 3{,}33"),
            (r"x = \sqrt{2}", r"= 1.41"),
            (r"x = \frac{10}{3}", r"= 3.33"),
            (
                r"v = \frac{10\,\mathrm{m}}{3\,\mathrm{s}}",
                r"= 3.33\,\mathrm{m/s}",
            ),
            (
                r"v = \frac{10\,\mathrm{m}}{3\,\mathrm{s}}",
                r"v = 3.33\,\mathrm{m/s}",
            ),
            (r"v = 3.12 \cdot 10^{8} \cdot 2.17", r"= 6.77 \cdot 10^{8}"),
            (r"x = \frac{10}{3} \cdot 2", r"= 3.33 \cdot 2"),
            (r"y = \frac{2}{3} x", r"y = 0.67 x"),
            (r"s = \frac{2000}{3}\,\mathrm{m}", r"= 667\,\mathrm{m}"),
            (r"x = 9.81 \cdot 70 \cdot 10^{3}", r"= 687 \cdot 10^{3}"),
            (r"y = \frac{200}{3} x", r"y = 67 x"),
            (
                r"t = \sqrt{\frac{2 \cdot 20}{9.81}}\,\mathrm{s}",
                r"= 2\,\mathrm{s}",
            ),
            (r"F = 9.81 \cdot 0.2\,\mathrm{N}", r"= 2\,\mathrm{N}"),
            (
                r"E = 6.63 \cdot 10^{-34} \cdot 4.5 \cdot 10^{14}",
                r"= 3 \cdot 10^{-19}",
            ),
            (r"y = \frac{20}{3} x", r"y = 7 x"),
            (r"x = 3.33 \cdot 2", r"= 6.67"),
            (r"v = 9.81 \cdot 2.02", r"= 19.81"),
            (
                r"v = 9.81 \cdot 2.02\,\mathrm{m/s}",
                r"= 19.81\,\mathrm{m/s}",
            ),
            (
                r"v = 9.81\,\mathrm{m/s^2} \cdot 2.02\,\mathrm{s}",
                r"= 19.81\,\mathrm{m/s}",
            ),
            (r"E = \frac{1}{2} \cdot 3.33^2", r"= 5.56"),
            (r"x = 8.31 \cdot 293", r"= 2436"),
            (r"x = (\frac{2}{3})^2", r"= 0.67^2"),
            (r"x = \frac{10}{3} - 3", r"= 3.33 - 3"),
            (r"F = 9.81 \cdot 70\,\mathrm{N}", r"= 690\,\mathrm{N}"),
            (r"F = 9.81 \cdot 70\,\mathrm{N}", r"= 690"),
            (r"x = 1234.5", r"= 1200"),
            (r"t = \frac{20}{0.33}", r"= 60"),
            (r"t = \frac{20}{0.33}\,\mathrm{s}", r"= 60\,\mathrm{s}"),
            (r"t = \frac{1000}{3.33}", r"= 300.0"),
            (r"x = \frac{2}{0.67}", r"= 3.00"),
            (r"f = \frac{1}{0.033}", r"= 30.0"),
            (r"y = \frac{20}{0.33} x", r"y = 60 x"),
            (r"0.33 x = 20", r"x = 60"),
            (r"0.67 x = 10", r"x = 15.0"),
        ] {
            assert!(
                !ist_umformung_von(vor, nach, false, None),
                "{vor} -> {nach} must not be flagged as a failing transformation"
            );
        }

        for (vor, nach) in [
            (r"2x = 6", r"x = 5"),
            (r"x = 2 \cdot 3", r"= 7"),
            (r"x = 3.33 \cdot 2", r"= 7.5"),
            (r"x = 685", r"= 690"),
            (r"x = 1200", r"= 1250"),
            (r"3x = 10", r"x = 3.5"),
            (r"3x = 10", r"x = 3.34"),
            (r"x = \sqrt{2}", r"= 1.5"),
            (r"x = \frac{10}{3}", r"= 3.5"),
            (r"x = \frac{6.0}{2}", r"= 3.1"),
            (
                r"E = 6.63 \cdot 10^{-34} \cdot 5 \cdot 10^{14}",
                r"= 9.9 \cdot 10^{-19}",
            ),
        ] {
            assert!(
                ist_umformung_von(vor, nach, false, None),
                "{vor} -> {nach} must remain flagged as a failing transformation"
            );
        }

        assert!(ist_gerundete_gleichung(r"\frac{10}{3} = 3.33", None));
        assert!(ist_gerundete_gleichung(r"\frac{2000}{3} = 667", None));
        assert!(ist_gerundete_gleichung(r"9.81 \cdot 70 = 690", None));
        assert!(ist_gerundete_gleichung(r"690 = 9.81 \cdot 70", None));
        assert!(ist_gerundete_gleichung(r"1234.5 = 1200", None));
        assert!(!ist_gerundete_gleichung(r"\frac{10}{3} = 3.5", None));
        assert!(!ist_gerundete_gleichung(r"\frac{10}{3} = 3.34", None));
        assert!(!ist_gerundete_gleichung(r"2 \cdot 3 = 7", None));
        assert!(!ist_gerundete_gleichung(r"685 = 690", None));
        assert!(!ist_gerundete_gleichung(r"1200 = 1250", None));
    }

    #[test]
    fn small_numbers_are_compared_relatively_and_cancellation_is_undecidable() {
        for falsch in [
            &[
                r"E = 6.63 \cdot 10^{-34} \cdot 5 \cdot 10^{14}",
                r"= 9.9 \cdot 10^{-19}",
            ][..],
            &[r"E = 6.63 \cdot 10^{-34} f", r"E = 9.9 \cdot 10^{-34} f"][..],
            &[r"E = 6.63 \cdot 10^{-34} f", r"= 9.9 \cdot 10^{-34} f"][..],
            &[
                r"C = 4 \cdot 10^{-9} \cdot U",
                r"C = 7 \cdot 10^{-9} \cdot U",
            ][..],
            &[r"2 q = 3.2 \cdot 10^{-19}", r"q = 5 \cdot 10^{-19}"][..],
            &[
                r"2 q = 3.2 \cdot 10^{-19}\,\mathrm{C}",
                r"q = 5 \cdot 10^{-19}\,\mathrm{C}",
            ][..],
            &[r"2 q = 3.2 \cdot 10^{-19}", r"4 q = 9.9 \cdot 10^{-19}"][..],
            &[
                r"E = h f - 3.7 \cdot 10^{-19}",
                r"E = h f - 5 \cdot 10^{-19}",
            ][..],
            &[r"E = h f - 3.7 \cdot 10^{-19}", r"= h f - 5 \cdot 10^{-19}"][..],
            &[
                r"E = h f - 3.7 \cdot 10^{-19}\,\mathrm{J}",
                r"E = h f - 5 \cdot 10^{-19}\,\mathrm{J}",
            ][..],
            &[
                r"E = h f - 3.7 \cdot 10^{-19}\,\mathrm{J}",
                r"= h f - 5 \cdot 10^{-19}\,\mathrm{J}",
            ][..],
            &[
                r"E = h f - 3.7 \cdot 10^{-19}",
                r"E = h f + 3.7 \cdot 10^{-19}",
            ][..],
            &[
                r"E = h f - 3.7 \cdot 10^{-19}",
                r"h f = E + 5 \cdot 10^{-19}",
            ][..],
            &[
                r"E = h f - 3.7 \cdot 10^{-19}",
                r"f = \frac{E + 5 \cdot 10^{-19}}{h}",
            ][..],
            &[r"d = a + 5 \cdot 10^{-9}", r"a = d - 7 \cdot 10^{-9}"][..],
        ] {
            assert_ne!(
                pruefe_kette(falsch, None),
                PruefUrteil::Korrekt,
                "{falsch:?} must not be Korrekt"
            );
        }
        assert!(!matches!(
            pruefe_kette(
                &[
                    r"E = h f - 3.7 \cdot 10^{-19}",
                    r"f = \frac{E + 3.7 \cdot 10^{-19}}{h}",
                ],
                None
            ),
            PruefUrteil::Fehler(_)
        ));
        assert!(matches!(
            pruefe_kette(
                &[r"2 q = 3.2 \cdot 10^{-19}", r"4 q = 9.9 \cdot 10^{-19}"],
                None
            ),
            PruefUrteil::Unentscheidbar { .. }
        ));
        assert_eq!(
            pruefe_kette(
                &[
                    r"E = 6.63 \cdot 10^{-34} \cdot 5 \cdot 10^{14}",
                    r"= 3.315 \cdot 10^{-19}"
                ],
                None
            ),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(
                &[r"2 q = 3.2 \cdot 10^{-19}", r"q = 1.6 \cdot 10^{-19}"],
                None
            ),
            PruefUrteil::Korrekt
        );
        assert_eq!(
            pruefe_kette(
                &[
                    r"2 q = 3.2 \cdot 10^{-19}\,\mathrm{C}",
                    r"q = 1.6 \cdot 10^{-19}\,\mathrm{C}"
                ],
                None
            ),
            PruefUrteil::Korrekt
        );
        assert_eq!(pruefe_kette(&["0 = 0"], None), PruefUrteil::Korrekt);
        assert!(matches!(
            pruefe_kette(&["0.1 + 0.2 - 0.3 = 0"], None),
            PruefUrteil::Unentscheidbar { .. }
        ));
    }

    #[test]
    fn bare_variable_letters_without_context_do_not_trigger_unit_errors() {
        for formel in [
            r"s = \frac{1}{2} g t^2",
            r"t^2 = \frac{2 s}{g}",
            r"9.81 t^2 = 40",
            r"t^2 = 4.08",
            r"A = 4",
            r"A^2 = 16",
            r"2 t = 6",
            r"t = 3",
            r"m^2 = 4",
            r"m = 2",
            r"2 t + 1 = 7",
            r"e^{-0.1 t} = 0.5",
        ] {
            assert_eq!(
                pruefe_kette(&[formel], None),
                PruefUrteil::Korrekt,
                "{formel}"
            );
        }
        for kette in [
            &[r"s = \frac{1}{2} g t^2", r"t^2 = \frac{2 s}{g}"][..],
            &[r"2 t = 6", r"t = 3"][..],
            &[r"m^2 = 4", r"m = 2"][..],
        ] {
            assert_eq!(pruefe_kette(kette, None), PruefUrteil::Korrekt, "{kette:?}");
        }
        for (vor, nach) in [(r"9.81 t^2 = 40", r"t^2 = 4.08"), (r"A = 4", r"A^2 = 16")] {
            assert!(
                !ist_umformung_von(vor, nach, false, None),
                "{vor} -> {nach}"
            );
        }
        for expr in ["5 m + 3 s", "5 m + 3 s = 8 m"] {
            assert!(
                matches!(
                    pruefe_kette(&[expr], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        fehlerklasse: Fehlerklasse::Einheit,
                        ..
                    })
                ),
                "{expr} must remain Einheit error"
            );
        }
    }

    #[test]
    fn rearranged_equation_with_rounded_factor_is_accepted_in_both_contexts() {
        let si = MatheKontext::standard_si();
        for ctx in [None, Some(&si)] {
            for (vor, nach) in [
                (r"U = 0.33 I", r"I = 3.03 U"),
                (r"y = 3 x", r"x = 0.333 y"),
                (r"A = \pi r^2", r"r = 0.564 \sqrt{A}"),
                (r"E = \frac{1}{2} m v^2", r"v = 1.41 \sqrt{\frac{E}{m}}"),
            ] {
                assert!(
                    !ist_umformung_von(vor, nach, true, ctx),
                    "{vor} -> {nach} (ctx={:?}) must not be flagged",
                    ctx.is_some()
                );
            }
            assert!(
                ist_umformung_von(r"y = 3 x", r"x = 0.5 y", true, ctx),
                "y = 3 x -> x = 0.5 y (ctx={:?}) must remain flagged",
                ctx.is_some()
            );
        }
    }

    #[test]
    fn function_powers_parse_and_negative_exponents_are_undecidable() {
        let si = MatheKontext::standard_si();
        // Without context: `x` is a free variable; `\sin^2 x` etc. all succeed.
        for formel in [
            r"\sin^2 x + \cos^2 x = 1",
            r"\sin^2(x) + \cos^2(x) = 1",
            r"\sin^{2} x + \cos^{2} x = 1",
            r"\sin^{2}(x) + \cos^{2}(x) = 1",
            r"\sin^2 \alpha = 1 - \cos^2 \alpha",
            r"I = I_0 \cos^2 \theta",
            r"I = I_0 \cos^{2} \theta",
        ] {
            assert_eq!(
                pruefe_kette(&[formel], None),
                PruefUrteil::Korrekt,
                "{formel}"
            );
        }
        // In `standard_si`, `x` is position (`m`), so `sin(x)` is a genuine dimension error.
        assert!(matches!(
            pruefe_kette(&[r"\sin^2 x + \cos^2 x = 1"], Some(&si)),
            PruefUrteil::Fehler(SchrittBefund {
                fehlerklasse: Fehlerklasse::Einheit,
                ..
            })
        ));
        for ctx in [None, Some(&si)] {
            for formel in [
                r"\sin^2 \theta + \cos^2 \theta = 1",
                r"\sin^2(\theta) + \cos^2(\theta) = 1",
                r"\sin^{2} \theta + \cos^{2} \theta = 1",
                r"\sin^{2}(\theta) + \cos^{2}(\theta) = 1",
                r"\sin^2 \alpha = 1 - \cos^2 \alpha",
                r"I = I_0 \cos^2 \theta",
                r"I = I_0 \cos^{2} \theta",
            ] {
                assert_eq!(
                    pruefe_kette(&[formel], ctx),
                    PruefUrteil::Korrekt,
                    "{formel} (ctx={:?})",
                    ctx.is_some()
                );
            }
            for kette in [
                &[r"\sin^2 \theta + \cos^2 \theta", r"1"][..],
                &[r"\sin^2(\theta) + \cos^2(\theta)", r"1"][..],
                &[r"\sin^{2}(\theta) + \cos^{2}(\theta)", r"1"][..],
                &[r"\sin^2 \alpha", r"1 - \cos^2 \alpha"][..],
                &[r"I = I_0 \cos^2 \theta", r"\cos^2 \theta = \frac{I}{I_0}"][..],
                &[
                    r"I = I_0 \cos^{2} \theta",
                    r"\cos^{2} \theta = \frac{I}{I_0}",
                ][..],
            ] {
                assert_eq!(
                    pruefe_kette(kette, ctx),
                    PruefUrteil::Korrekt,
                    "{kette:?} (ctx={:?})",
                    ctx.is_some()
                );
            }
            // Residual comparison of two identities (0 ± eps) stays non-failing (Unentscheidbar/Korrekt).
            for kette in [
                &[
                    r"\sin^2 \theta + \cos^2 \theta = 1",
                    r"\sin^2 \theta = 1 - \cos^2 \theta",
                ][..],
                &[
                    r"\sin^2(\theta) + \cos^2(\theta) = 1",
                    r"\sin^{2}(\theta) = 1 - \cos^{2}(\theta)",
                ][..],
                &[
                    r"\sin^2 \alpha = 1 - \cos^2 \alpha",
                    r"\sin^2 \alpha + \cos^2 \alpha = 1",
                ][..],
            ] {
                assert!(
                    !matches!(pruefe_kette(kette, ctx), PruefUrteil::Fehler(_)),
                    "{kette:?} (ctx={:?}) must not be Fehler",
                    ctx.is_some()
                );
            }
            for inv in [
                r"\sin^{-1}(0.5) = 30",
                r"\sin^-1(0.5) = 30",
                r"\cos^{-1}(0.5) = 60",
            ] {
                assert!(
                    matches!(
                        pruefe_kette(&[inv], ctx),
                        PruefUrteil::Unentscheidbar { .. }
                    ),
                    "{inv} (ctx={:?}) must be Unentscheidbar",
                    ctx.is_some()
                );
            }
            assert!(matches!(
                pruefe_kette(&[r"\sin^{-1}(0.5) = 30", r"= 30"], ctx),
                PruefUrteil::Unentscheidbar { .. }
            ));
        }
    }

    #[test]
    fn bare_variable_with_coefficient_vs_unit_without_context() {
        for formel in [
            r"2 t = 6\,\mathrm{s}",
            r"5 m = 10\,\mathrm{kg}",
            r"\frac{m}{2} = 3\,\mathrm{kg}",
            r"m \cdot 9.81\,\mathrm{m/s^2} = 20\,\mathrm{N}",
            r"2 A = 8\,\mathrm{m^2}",
            r"s = 5 t",
            r"2 s = 10 t",
        ] {
            assert_eq!(
                pruefe_kette(&[formel], None),
                PruefUrteil::Korrekt,
                "{formel}"
            );
        }
        for kette in [
            &[r"2 t = 6\,\mathrm{s}", r"t = 3\,\mathrm{s}"][..],
            &[r"5 m = 10\,\mathrm{kg}", r"m = 2\,\mathrm{kg}"][..],
            &[r"\frac{m}{2} = 3\,\mathrm{kg}", r"m = 6\,\mathrm{kg}"][..],
            &[r"2 A = 8\,\mathrm{m^2}", r"A = 4\,\mathrm{m^2}"][..],
            &[r"s = 5 t", r"2 s = 10 t"][..],
        ] {
            assert_eq!(pruefe_kette(kette, None), PruefUrteil::Korrekt, "{kette:?}");
        }
        for falsch in [
            r"5\,\mathrm{m} + 3\,\mathrm{s} = 8\,\mathrm{m}",
            r"2\,\mathrm{kg} = 6\,\mathrm{s}",
        ] {
            assert!(
                matches!(
                    pruefe_kette(&[falsch], None),
                    PruefUrteil::Fehler(SchrittBefund {
                        fehlerklasse: Fehlerklasse::Einheit,
                        ..
                    })
                ),
                "{falsch} must remain Einheit error"
            );
        }
    }
}
