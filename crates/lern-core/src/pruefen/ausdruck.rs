//! Expressions: one lexer and recursive-descent parser for both the expected
//! `ausdruck` and the learner's input, plain text (`2*sqrt(D/m)`) or the LaTeX
//! subset of `docs/FORMAT.md` (`2\sqrt{\frac{D}{m}}`).
//!
//! Conventions worth knowing:
//! - Implicit multiplication binds like `*` and `/`, left to right: `1/2 m` is `m/2`.
//! - A function without parentheses takes the following product: `\sin 2x` is
//!   `sin(2x)`, `\sin x \cos x` is `sin(x)·cos(x)`.
//! - An unknown name is split into known ones if possible (`kx` → `k·x`,
//!   `omega_0t` → `omega_0·t`); a known symbol always wins (`ab` if `ab` exists).
//! - `2e3` is scientific notation unless `e` is a symbol.

use std::collections::{BTreeMap, BTreeSet};
use std::f64::consts::{E, PI};
use std::fmt;

use super::dim::{Dim, Rat};
use super::zeichen::normalisiere;

/// Parser recursion limit; deeper input is rejected instead of overflowing the stack.
const MAX_DEPTH: usize = 150;
/// Node limit of the syntax tree. `eval`, `dim` and `Drop` recurse over the
/// tree, and a flat `x+x+…` builds a deep left spine; Windows and Android
/// threads may have only 1 MB of stack.
const MAX_KNOTEN: usize = 300;

const OPERATOR_HINWEIS: &str =
    "Operatoren, Kets, Ableitungen und Integrale prüft der Antwortprüfer nicht automatisch.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Func {
    Sqrt,
    Abs,
    Exp,
    Ln,
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
    Sinh,
    Cosh,
    Tanh,
}

impl Func {
    fn from_name(name: &str) -> Option<Func> {
        Some(match name {
            "sqrt" => Func::Sqrt,
            "abs" => Func::Abs,
            "exp" => Func::Exp,
            "ln" | "log" => Func::Ln,
            "sin" => Func::Sin,
            "cos" => Func::Cos,
            "tan" => Func::Tan,
            "asin" | "arcsin" => Func::Asin,
            "acos" | "arccos" => Func::Acos,
            "atan" | "arctan" => Func::Atan,
            "sinh" => Func::Sinh,
            "cosh" => Func::Cosh,
            "tanh" => Func::Tanh,
            _ => return None,
        })
    }

    fn apply(self, x: f64) -> f64 {
        match self {
            Func::Sqrt => x.sqrt(),
            Func::Abs => x.abs(),
            Func::Exp => x.exp(),
            Func::Ln => x.ln(),
            Func::Sin => x.sin(),
            Func::Cos => x.cos(),
            Func::Tan => x.tan(),
            Func::Asin => x.asin(),
            Func::Acos => x.acos(),
            Func::Atan => x.atan(),
            Func::Sinh => x.sinh(),
            Func::Cosh => x.cosh(),
            Func::Tanh => x.tanh(),
        }
    }
}

impl fmt::Display for Func {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Func::Sqrt => "sqrt",
            Func::Abs => "abs",
            Func::Exp => "exp",
            Func::Ln => "ln",
            Func::Sin => "sin",
            Func::Cos => "cos",
            Func::Tan => "tan",
            Func::Asin => "asin",
            Func::Acos => "acos",
            Func::Atan => "atan",
            Func::Sinh => "sinh",
            Func::Cosh => "cosh",
            Func::Tanh => "tanh",
        };
        f.write_str(s)
    }
}

/// Greek letters by LaTeX name; the `var` forms map to the plain letter so that
/// `\varepsilon_0` matches a symbol `epsilon_0`.
pub fn ist_griechisch(latex_name: &str) -> bool {
    greek_latex(latex_name).is_some()
}

pub fn ist_griechisch_zeichen(c: char) -> bool {
    greek_char(c).is_some()
}

fn greek_latex(name: &str) -> Option<&'static str> {
    Some(match name {
        "alpha" => "alpha",
        "beta" => "beta",
        "gamma" => "gamma",
        "delta" => "delta",
        "epsilon" | "varepsilon" => "epsilon",
        "zeta" => "zeta",
        "eta" => "eta",
        "theta" | "vartheta" => "theta",
        "iota" => "iota",
        "kappa" => "kappa",
        "lambda" => "lambda",
        "mu" => "mu",
        "nu" => "nu",
        "xi" => "xi",
        "pi" => "pi",
        "rho" | "varrho" => "rho",
        "sigma" | "varsigma" => "sigma",
        "tau" => "tau",
        "upsilon" => "upsilon",
        "phi" | "varphi" => "phi",
        "chi" => "chi",
        "psi" => "psi",
        "omega" => "omega",
        "Gamma" => "Gamma",
        "Delta" => "Delta",
        "Theta" => "Theta",
        "Lambda" => "Lambda",
        "Xi" => "Xi",
        "Pi" => "Pi",
        "Sigma" => "Sigma",
        "Upsilon" => "Upsilon",
        "Phi" => "Phi",
        "Psi" => "Psi",
        "Omega" => "Omega",
        "hbar" => "hbar",
        "ell" => "ell",
        _ => return None,
    })
}

/// Greek letters typed directly (Android keyboards offer them).
fn greek_char(c: char) -> Option<&'static str> {
    Some(match c {
        'α' => "alpha",
        'β' => "beta",
        'γ' => "gamma",
        'δ' => "delta",
        'ε' | 'ϵ' => "epsilon",
        'ζ' => "zeta",
        'η' => "eta",
        'θ' | 'ϑ' => "theta",
        'ι' => "iota",
        'κ' => "kappa",
        'λ' => "lambda",
        'μ' | 'µ' => "mu",
        'ν' => "nu",
        'ξ' => "xi",
        'π' => "pi",
        'ρ' => "rho",
        'σ' => "sigma",
        'τ' => "tau",
        'υ' => "upsilon",
        'φ' | 'ϕ' => "phi",
        'χ' => "chi",
        'ψ' => "psi",
        'ω' => "omega",
        'Γ' => "Gamma",
        'Δ' => "Delta",
        'Θ' => "Theta",
        'Λ' => "Lambda",
        'Ξ' => "Xi",
        'Π' => "Pi",
        'Σ' => "Sigma",
        'Φ' => "Phi",
        'Ψ' => "Psi",
        'Ω' | '\u{2126}' => "Omega",
        'ħ' => "hbar",
        _ => return None,
    })
}

/// LaTeX commands for things the checker cannot evaluate.
fn is_operator_command(name: &str) -> bool {
    matches!(
        name,
        "hat"
            | "ket"
            | "bra"
            | "braket"
            | "ketbra"
            | "expval"
            | "mel"
            | "op"
            | "comm"
            | "langle"
            | "rangle"
            | "dagger"
            | "vec"
            | "vb"
            | "partial"
            | "nabla"
            | "dv"
            | "pdv"
            | "int"
            | "iint"
            | "oint"
            | "sum"
            | "prod"
            | "otimes"
            | "lim"
    )
}

fn operator_fehler(was: &str) -> String {
    format!("{OPERATOR_HINWEIS} (gefunden: „{was}“)")
}

/// Phone keyboards make `v_0` awkward, so `v0` must name the same symbol.
pub fn normalisiere_symbol(name: &str) -> String {
    name.chars()
        .filter(|c| !matches!(c, '_' | '{' | '}'))
        .collect()
}

/// Symbol names must follow `[A-Za-z][A-Za-z0-9_]*` and may not shadow a function
/// or `pi`. `e` is allowed and then is the symbol, not Euler's number.
pub fn pruefe_symbolname(name: &str) -> Result<(), String> {
    let mut chars = name.chars();
    let ok = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_');
    if !ok {
        return Err(format!(
            "Der Symbolname „{name}“ ist ungültig (erlaubt: Buchstabe, dann Buchstaben, Ziffern, „_“)."
        ));
    }
    // Typed without underscores, `p_i` or `l_n` would be read as `pi` or `ln`,
    // so the symbol could never be entered the way `v0` is.
    let normal = normalisiere_symbol(name);
    if Func::from_name(&normal).is_some() || normal == "pi" {
        return Err(format!(
            "Der Symbolname „{name}“ ist schon eine Funktion oder Konstante."
        ));
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq)]
enum Tok {
    Num(f64),
    Ident(String),
    Func(Func),
    Frac,
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    Open(char),
    Close(char),
    Bar,
}

fn describe(t: &Tok) -> String {
    match t {
        Tok::Num(v) => format!("{v}"),
        Tok::Ident(s) => s.clone(),
        Tok::Func(f) => f.to_string(),
        Tok::Frac => "\\frac".into(),
        Tok::Plus => "+".into(),
        Tok::Minus => "-".into(),
        Tok::Star => "*".into(),
        Tok::Slash => "/".into(),
        Tok::Caret => "^".into(),
        Tok::Open(c) | Tok::Close(c) => c.to_string(),
        Tok::Bar => "|".into(),
    }
}

struct Lexer<'a> {
    chars: Vec<char>,
    pos: usize,
    toks: Vec<Tok>,
    /// Per token: whitespace came before it. Decides whether `ω/2 π` or `ω/2π`
    /// is the tight reading of an ambiguous `/`.
    spaced: Vec<bool>,
    ws: bool,
    is_symbol: &'a dyn Fn(&str) -> bool,
}

impl Lexer<'_> {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn peek_at(&self, k: usize) -> Option<char> {
        self.chars.get(self.pos + k).copied()
    }

    fn push(&mut self, t: Tok) {
        self.toks.push(t);
        self.spaced.push(self.ws);
        self.ws = false;
    }

    fn run(mut self) -> Result<(Vec<Tok>, Vec<bool>), String> {
        while let Some(c) = self.peek() {
            match c {
                c if c.is_whitespace() => {
                    self.ws = true;
                    self.pos += 1;
                }
                '0'..='9' => self.number()?,
                '.' | ',' if self.peek_at(1).is_some_and(|c| c.is_ascii_digit()) => {
                    self.number()?
                }
                '\\' => self.command()?,
                '(' | '[' | '{' => {
                    self.pos += 1;
                    self.push(Tok::Open(c));
                }
                ')' | ']' | '}' => {
                    self.pos += 1;
                    self.push(Tok::Close(c));
                }
                '+' => {
                    self.pos += 1;
                    self.push(Tok::Plus);
                }
                '-' => {
                    self.pos += 1;
                    self.push(Tok::Minus);
                }
                '*' if self.peek_at(1) == Some('*') => {
                    self.pos += 2;
                    self.push(Tok::Caret);
                }
                '*' => {
                    self.pos += 1;
                    self.push(Tok::Star);
                }
                '/' | '÷' => {
                    self.pos += 1;
                    self.push(Tok::Slash);
                }
                '^' => {
                    self.pos += 1;
                    self.push(Tok::Caret);
                }
                '|' => {
                    self.pos += 1;
                    self.push(Tok::Bar);
                }
                '√' => {
                    self.pos += 1;
                    self.push(Tok::Func(Func::Sqrt));
                }
                '⟨' | '⟩' | '†' | '∂' | '∇' | '∫' | '∑' | '∮' => {
                    return Err(operator_fehler(&c.to_string()))
                }
                c if c.is_ascii_alphabetic() || greek_char(c).is_some() => self.ident()?,
                c => return Err(format!("Das Zeichen „{c}“ kann ich nicht lesen.")),
            }
        }
        Ok((self.toks, self.spaced))
    }

    fn digits(&mut self, out: &mut String) {
        while let Some(c) = self.peek().filter(char::is_ascii_digit) {
            out.push(c);
            self.pos += 1;
        }
    }

    fn number(&mut self) -> Result<(), String> {
        let mut s = String::new();
        self.digits(&mut s);
        let digit_at = |k| self.peek_at(k).is_some_and(|c: char| c.is_ascii_digit());
        if matches!(self.peek(), Some('.' | ',')) && digit_at(1) {
            self.pos += 1;
            s.push('.');
            self.digits(&mut s);
        }
        if let Some(c @ ('e' | 'E')) = self.peek() {
            let sign = matches!(self.peek_at(1), Some('+' | '-'));
            let k = if sign { 2 } else { 1 };
            let digit = self.peek_at(k).is_some_and(|c| c.is_ascii_digit());
            // With a declared `E_0`, `2E0` means `2*E_0`, not 2·10⁰.
            let mut kandidat = c.to_string();
            kandidat.extend(
                self.chars[self.pos + 1..]
                    .iter()
                    .take_while(|c| c.is_ascii_digit()),
            );
            if digit && !(self.is_symbol)(&c.to_string()) && !(self.is_symbol)(&kandidat) {
                s.push('e');
                if self.peek_at(1) == Some('-') {
                    s.push('-');
                }
                self.pos += k;
                self.digits(&mut s);
            }
        }
        let v: f64 = s
            .parse()
            .map_err(|_| format!("Die Zahl „{s}“ kann ich nicht lesen."))?;
        if !v.is_finite() {
            return Err(format!("Die Zahl „{s}“ ist zu groß."));
        }
        self.push(Tok::Num(v));
        Ok(())
    }

    fn ident(&mut self) -> Result<(), String> {
        let mut name = String::new();
        while let Some(c) = self.peek() {
            if c.is_ascii_alphanumeric() {
                name.push(c);
            } else if let Some(g) = greek_char(c) {
                name.push_str(g);
            } else if c == '_' && self.peek_at(1).is_some_and(|c| c.is_ascii_alphanumeric()) {
                name.push('_');
            } else {
                break;
            }
            self.pos += 1;
        }
        self.subscript(&mut name)?;
        self.push(Tok::Ident(name));
        Ok(())
    }

    /// `_0`, `_{max}`, `_\alpha`, `_{\text{ein}}` → appended as `_0`, `_max` ….
    fn subscript(&mut self, name: &mut String) -> Result<(), String> {
        if self.peek() != Some('_') {
            return Ok(());
        }
        self.pos += 1;
        let mut sub = String::new();
        match self.peek() {
            Some('{') => {
                self.pos += 1;
                let mut depth = 1;
                while let Some(c) = self.peek() {
                    self.pos += 1;
                    match c {
                        '{' => depth += 1,
                        '}' => {
                            depth -= 1;
                            if depth == 0 {
                                break;
                            }
                        }
                        '\\' => {
                            let cmd = self.command_name();
                            if let Some(g) = greek_latex(&cmd) {
                                sub.push_str(g);
                            } else if !matches!(cmd.as_str(), "text" | "mathrm" | "rm" | "mathit") {
                                return Err(format!("Im Index kenne ich „\\{cmd}“ nicht."));
                            }
                        }
                        c if c.is_ascii_alphanumeric() || c == '_' => sub.push(c),
                        c if c.is_whitespace() || c == ',' => {}
                        c => match greek_char(c) {
                            Some(g) => sub.push_str(g),
                            None => return Err(format!("Im Index kann ich „{c}“ nicht lesen.")),
                        },
                    }
                }
                if depth != 0 {
                    return Err("Ein Index „_{“ wird nicht geschlossen.".into());
                }
            }
            Some('\\') => {
                self.pos += 1;
                let cmd = self.command_name();
                match greek_latex(&cmd) {
                    Some(g) => sub.push_str(g),
                    None => return Err(format!("Im Index kenne ich „\\{cmd}“ nicht.")),
                }
            }
            Some(c) if c.is_ascii_alphanumeric() => {
                self.pos += 1;
                sub.push(c);
            }
            Some(c) if greek_char(c).is_some() => {
                self.pos += 1;
                sub.push_str(greek_char(c).unwrap_or_default());
            }
            _ => {}
        }
        if sub.is_empty() {
            return Err(format!("Nach „{name}_“ fehlt der Index."));
        }
        name.push('_');
        name.push_str(&sub);
        Ok(())
    }

    /// Name after a backslash (already consumed): letters, or one other character.
    fn command_name(&mut self) -> String {
        let start = self.pos;
        while self.peek().is_some_and(|c| c.is_ascii_alphabetic()) {
            self.pos += 1;
        }
        if self.pos == start && self.peek().is_some() {
            self.pos += 1;
        }
        self.chars[start..self.pos].iter().collect()
    }

    fn command(&mut self) -> Result<(), String> {
        self.pos += 1;
        let name = self.command_name();
        match name.as_str() {
            "" => return Err("Am Ende steht ein einzelnes „\\“.".into()),
            "frac" | "dfrac" | "tfrac" => {
                self.push(Tok::Frac);
                // `\frac12`: single digits are the arguments.
                for _ in 0..2 {
                    while self.peek() == Some(' ') {
                        self.pos += 1;
                    }
                    match self.peek().and_then(|c| c.to_digit(10)) {
                        Some(d) => {
                            self.pos += 1;
                            self.push(Tok::Num(f64::from(d)));
                        }
                        None => break,
                    }
                }
            }
            "div" => self.push(Tok::Slash),
            "lvert" | "rvert" | "vert" => self.push(Tok::Bar),
            "abs" => self.push(Tok::Func(Func::Abs)),
            "{" => self.push(Tok::Open('{')),
            "}" => self.push(Tok::Close('}')),
            n => {
                if let Some(f) = Func::from_name(n) {
                    if self.peek() == Some('_') {
                        return Err(format!(
                            "„\\{n}_…“ kenne ich nicht, schreibe z. B. ln(x)/ln(10)."
                        ));
                    }
                    self.push(Tok::Func(f));
                    // `\sqrt2 x`: like `\frac12`, LaTeX takes a single digit as the
                    // argument, so this is `sqrt(2)*x`, not `sqrt(2x)`.
                    if f == Func::Sqrt {
                        while self.peek() == Some(' ') {
                            self.pos += 1;
                        }
                        if let Some(d) = self.peek().and_then(|c| c.to_digit(10)) {
                            self.pos += 1;
                            self.push(Tok::Open('('));
                            self.push(Tok::Num(f64::from(d)));
                            self.push(Tok::Close(')'));
                        }
                    }
                } else if let Some(g) = greek_latex(n) {
                    let mut ident = g.to_string();
                    self.subscript(&mut ident)?;
                    self.push(Tok::Ident(ident));
                } else if is_operator_command(n) {
                    return Err(operator_fehler(&format!("\\{n}")));
                } else {
                    return Err(format!("Den LaTeX-Befehl „\\{n}“ kenne ich nicht."));
                }
            }
        }
        Ok(())
    }
}

/// Syntax tree. `pi` and `e` become numbers; `\sqrt[n]{x}` becomes `x^(1/n)`.
#[derive(Clone, Debug, PartialEq)]
pub enum Expr {
    Num(f64),
    Sym(String),
    Neg(Box<Expr>),
    Add(Box<Expr>, Box<Expr>),
    Sub(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
    Div(Box<Expr>, Box<Expr>),
    Pow(Box<Expr>, Box<Expr>),
    Func(Func, Box<Expr>),
}

fn bx(e: Expr) -> Box<Expr> {
    Box::new(e)
}

impl Expr {
    /// Value at a point. Undefined spots (root of a negative number, `ln 0`,
    /// division by 0) give NaN or ±inf, which the caller discards.
    pub fn eval(&self, vals: &BTreeMap<String, f64>) -> f64 {
        match self {
            Expr::Num(v) => *v,
            Expr::Sym(s) => vals.get(s).copied().unwrap_or(f64::NAN),
            Expr::Neg(a) => -a.eval(vals),
            Expr::Add(a, b) => a.eval(vals) + b.eval(vals),
            Expr::Sub(a, b) => a.eval(vals) - b.eval(vals),
            Expr::Mul(a, b) => a.eval(vals) * b.eval(vals),
            Expr::Div(a, b) => a.eval(vals) / b.eval(vals),
            Expr::Pow(a, b) => a.eval(vals).powf(b.eval(vals)),
            Expr::Func(f, a) => f.apply(a.eval(vals)),
        }
    }

    /// Size of the terms at a point: like `|eval|`, but sums add the sizes of
    /// their parts, so cancellation (`x - x`) shows as a value far below its size.
    pub fn groesse(&self, vals: &BTreeMap<String, f64>) -> f64 {
        match self {
            Expr::Neg(a) => a.groesse(vals),
            Expr::Add(a, b) | Expr::Sub(a, b) => a.groesse(vals) + b.groesse(vals),
            Expr::Mul(a, b) => a.groesse(vals) * b.groesse(vals),
            Expr::Div(a, b) => a.groesse(vals) / b.eval(vals).abs(),
            _ => self.eval(vals).abs(),
        }
    }

    fn has_symbol(&self) -> bool {
        match self {
            Expr::Num(_) => false,
            Expr::Sym(_) => true,
            Expr::Neg(a) | Expr::Func(_, a) => a.has_symbol(),
            Expr::Add(a, b)
            | Expr::Sub(a, b)
            | Expr::Mul(a, b)
            | Expr::Div(a, b)
            | Expr::Pow(a, b) => a.has_symbol() || b.has_symbol(),
        }
    }

    /// Dimension analysis: summands share a dimension, exponents and arguments of
    /// `exp`, `sin` … are dimensionless, `sqrt` halves the exponents, and a
    /// quantity with unit may only be raised to a fixed number. Whether `ln` may
    /// take an argument with unit depends on `modus`.
    pub fn dim(&self, dims: &BTreeMap<String, Dim>, modus: DimModus) -> Result<Dim, String> {
        let zu_gross = || "Die Einheit des Ausdrucks ist zu verschachtelt.".to_string();
        match self {
            Expr::Num(_) => Ok(Dim::EINS),
            Expr::Sym(s) => dims
                .get(s)
                .copied()
                .ok_or_else(|| format!("Das Symbol „{s}“ hat keine Einheit.")),
            Expr::Neg(a) => a.dim(dims, modus),
            Expr::Add(a, b) | Expr::Sub(a, b) => {
                let (da, db) = (a.dim(dims, modus)?, b.dim(dims, modus)?);
                if da == db {
                    Ok(da)
                } else {
                    Err(format!(
                        "Summanden brauchen dieselbe Einheit, hier stehen {da} und {db} zusammen."
                    ))
                }
            }
            Expr::Mul(a, b) => a
                .dim(dims, modus)?
                .mul(&b.dim(dims, modus)?)
                .ok_or_else(zu_gross),
            Expr::Div(a, b) => a
                .dim(dims, modus)?
                .div(&b.dim(dims, modus)?)
                .ok_or_else(zu_gross),
            Expr::Pow(base, exp) => {
                let de = exp.dim(dims, modus)?;
                if !de.is_eins() {
                    return Err(format!(
                        "Ein Exponent muss dimensionslos sein, hier hat er die Einheit {de}."
                    ));
                }
                let db = base.dim(dims, modus)?;
                if db.is_eins() {
                    return Ok(Dim::EINS);
                }
                if exp.has_symbol() {
                    return Err(format!(
                        "Eine Größe mit Einheit ({db}) lässt sich nur mit einer festen Zahl potenzieren."
                    ));
                }
                let v = exp.eval(&BTreeMap::new());
                let r = Rat::from_f64(v).ok_or_else(|| {
                    format!("Der Exponent {v} einer Größe mit Einheit ist kein einfacher Bruch.")
                })?;
                db.pow(r).ok_or_else(zu_gross)
            }
            Expr::Func(Func::Sqrt, a) => a
                .dim(dims, modus)?
                .pow(Rat::new(1, 2).ok_or_else(zu_gross)?)
                .ok_or_else(zu_gross),
            Expr::Func(Func::Abs, a) => a.dim(dims, modus),
            // the user's decision: `ln(V_2) - ln(V_1)` counts as right, so in the
            // learner's input `ln` of a quantity with unit is allowed and
            // dimensionless. The unit only cancels in a correct answer; the value
            // comparison against the strict expected expression catches `ln(V_2)`
            // alone. The argument itself must still be consistent (`ln(D + m)`).
            Expr::Func(Func::Ln, a) if modus == DimModus::Eingabe => {
                a.dim(dims, modus).map(|_| Dim::EINS)
            }
            Expr::Func(f, a) => {
                let d = a.dim(dims, modus)?;
                if d.is_eins() {
                    Ok(Dim::EINS)
                } else {
                    Err(format!(
                        "Das Argument von {f} muss dimensionslos sein, hier hat es die Einheit {d}."
                    ))
                }
            }
        }
    }
}

/// How strict [`Expr::dim`] is with logarithms.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DimModus {
    /// For expressions written by the lesson's author (expected answer): the
    /// argument of `ln` must be dimensionless. Otherwise `R*T*ln(p)` would pass
    /// unnoticed and judge the right input `R T ln(p/p_0)` as wrong.
    Streng,
    /// For the learner's input: `ln` may take an argument with unit, the result
    /// is dimensionless (`ln(V_2) - ln(V_1)`).
    Eingabe,
}

/// How an implicit product right after `/` is read (`ω/2π`, `1/2 m`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lesart {
    /// Implicit multiplication binds like `*` and `/`: `ω/2π` = `(ω/2)·π`.
    Standard,
    /// Factors written without a space join the denominator: `ω/2π` = `ω/(2π)`,
    /// `1/2pi sqrt(x)` = `sqrt(x)/(2π)`.
    NennerEng,
    /// The whole implicit product joins the denominator: `1/2 m` = `1/(2m)`.
    NennerWeit,
}

/// A parsed expression and whether its `/` could be read another way.
pub struct Geparst {
    pub expr: Expr,
    /// Some `/` is followed by an implicit product.
    pub mehrdeutig: bool,
    /// … and that product is written without a space (`ω/2π`).
    pub mehrdeutig_eng: bool,
}

struct Parser<'a> {
    toks: Vec<Tok>,
    spaced: Vec<bool>,
    pos: usize,
    depth: usize,
    abs_depth: usize,
    knoten: usize,
    symbole: &'a BTreeSet<String>,
    lesart: Lesart,
    mehrdeutig: bool,
    mehrdeutig_eng: bool,
    /// Second attempt for `|2|x||`: inside `|…|`, a bar followed by an operand
    /// opens a new absolute value instead of closing.
    bar_oeffnet: bool,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.pos)
    }

    fn next(&mut self) -> Option<Tok> {
        let t = self.toks.get(self.pos).cloned();
        if t.is_some() {
            self.pos += 1;
        }
        t
    }

    fn eat(&mut self, t: &Tok) -> bool {
        if self.peek() == Some(t) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    /// Counts one node of the syntax tree against [`MAX_KNOTEN`].
    fn mk(&mut self, e: Expr) -> Result<Expr, String> {
        self.knoten += 1;
        if self.knoten > MAX_KNOTEN {
            return Err("Der Ausdruck ist zu lang.".into());
        }
        Ok(e)
    }

    fn guarded<T>(&mut self, f: impl FnOnce(&mut Self) -> Result<T, String>) -> Result<T, String> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err("Der Ausdruck ist zu tief verschachtelt.".into());
        }
        let r = f(self);
        self.depth -= 1;
        r
    }

    fn expr(&mut self) -> Result<Expr, String> {
        self.guarded(|p| {
            let mut lhs = p.term()?;
            loop {
                if p.eat(&Tok::Plus) {
                    let rhs = p.term()?;
                    lhs = p.mk(Expr::Add(bx(lhs), bx(rhs)))?;
                } else if p.eat(&Tok::Minus) {
                    let rhs = p.term()?;
                    lhs = p.mk(Expr::Sub(bx(lhs), bx(rhs)))?;
                } else {
                    return Ok(lhs);
                }
            }
        })
    }

    /// Whether the next token starts a factor of an implicit product (`2x`, `x(y)`).
    /// A number never does: `2 3` is a typo, not 6.
    fn starts_implicit(&self) -> bool {
        match self.peek() {
            Some(Tok::Ident(_) | Tok::Func(_) | Tok::Frac | Tok::Open(_)) => true,
            // Inside `|…|` a bar closes; outside it opens a new absolute value.
            Some(Tok::Bar) => {
                self.abs_depth == 0
                    || (self.bar_oeffnet
                        && matches!(
                            self.toks.get(self.pos + 1),
                            Some(
                                Tok::Ident(_)
                                    | Tok::Num(_)
                                    | Tok::Func(_)
                                    | Tok::Frac
                                    | Tok::Open(_)
                            )
                        ))
            }
            _ => false,
        }
    }

    fn term(&mut self) -> Result<Expr, String> {
        let mut lhs = self.unary()?;
        loop {
            if self.eat(&Tok::Star) {
                let rhs = self.unary()?;
                lhs = self.mk(Expr::Mul(bx(lhs), bx(rhs)))?;
            } else if self.eat(&Tok::Slash) {
                let mut rhs = self.unary()?;
                while self.starts_implicit() {
                    let eng = !self.spaced.get(self.pos).copied().unwrap_or(false);
                    self.mehrdeutig = true;
                    self.mehrdeutig_eng |= eng;
                    let nimm = match self.lesart {
                        Lesart::Standard => false,
                        Lesart::NennerEng => eng,
                        Lesart::NennerWeit => true,
                    };
                    if !nimm {
                        break;
                    }
                    let r = self.power()?;
                    rhs = self.mk(Expr::Mul(bx(rhs), bx(r)))?;
                }
                lhs = self.mk(Expr::Div(bx(lhs), bx(rhs)))?;
            } else if self.starts_implicit() {
                let rhs = self.power()?;
                lhs = self.mk(Expr::Mul(bx(lhs), bx(rhs)))?;
            } else {
                return Ok(lhs);
            }
        }
    }

    fn unary(&mut self) -> Result<Expr, String> {
        self.guarded(|p| {
            if p.eat(&Tok::Minus) {
                let a = p.unary()?;
                p.mk(Expr::Neg(bx(a)))
            } else if p.eat(&Tok::Plus) {
                p.unary()
            } else {
                p.power()
            }
        })
    }

    fn power(&mut self) -> Result<Expr, String> {
        let base = self.atom()?;
        if self.eat(&Tok::Caret) {
            let exp = self.exponent()?;
            self.mk(Expr::Pow(bx(base), bx(exp)))
        } else {
            Ok(base)
        }
    }

    /// Right-associative and signed: `x^-2`, `x^2^3` = `x^(2^3)`.
    fn exponent(&mut self) -> Result<Expr, String> {
        self.guarded(|p| {
            if p.peek().is_none() {
                return Err("Nach „^“ fehlt der Exponent.".into());
            }
            if p.eat(&Tok::Minus) {
                let a = p.exponent()?;
                p.mk(Expr::Neg(bx(a)))
            } else if p.eat(&Tok::Plus) {
                p.exponent()
            } else {
                p.power()
            }
        })
    }

    fn close(&mut self, open: char) -> Result<(), String> {
        let want = match open {
            '(' => ')',
            '[' => ']',
            _ => '}',
        };
        match self.next() {
            Some(Tok::Close(c)) if c == want => Ok(()),
            Some(Tok::Close(c)) => Err(format!("Die Klammer „{open}“ wird mit „{c}“ geschlossen.")),
            _ => Err(format!("Die Klammer „{open}“ wird nicht geschlossen.")),
        }
    }

    fn atom(&mut self) -> Result<Expr, String> {
        self.guarded(|p| match p.next() {
            Some(Tok::Num(v)) => p.mk(Expr::Num(v)),
            Some(Tok::Ident(name)) => p.ident(name),
            Some(Tok::Func(f)) => p.func(f),
            Some(Tok::Frac) => {
                let zaehler = p.atom()?;
                let nenner = p.atom()?;
                p.mk(Expr::Div(bx(zaehler), bx(nenner)))
            }
            Some(Tok::Open(c)) => {
                // A bar inside brackets never closes an outer `|…|`.
                let aussen = std::mem::replace(&mut p.abs_depth, 0);
                let e = p.expr()?;
                p.abs_depth = aussen;
                p.close(c)?;
                Ok(e)
            }
            Some(Tok::Bar) => {
                p.abs_depth += 1;
                let e = p.expr()?;
                p.abs_depth -= 1;
                if !p.eat(&Tok::Bar) {
                    return Err("Ein „|“ wird nicht geschlossen.".into());
                }
                p.mk(Expr::Func(Func::Abs, bx(e)))
            }
            Some(Tok::Close(c)) => Err(format!("Die Klammer „{c}“ wurde nicht geöffnet.")),
            Some(t) => Err(format!("An dieser Stelle passt „{}“ nicht.", describe(&t))),
            None => Err("Der Ausdruck ist unvollständig.".into()),
        })
    }

    /// The declared symbol `name` stands for when underscores and braces are
    /// ignored (`v0` = `v_0`). Unique, because `vorbereiten` refuses
    /// declarations that collide.
    fn normalisiert(&self, name: &str) -> Option<String> {
        let n = normalisiere_symbol(name);
        self.symbole
            .iter()
            .find(|s| normalisiere_symbol(s) == n)
            .cloned()
    }

    fn known(&self, name: &str) -> bool {
        self.symbole.contains(name)
            || self.normalisiert(name).is_some()
            || Func::from_name(name).is_some()
            || name == "pi"
            || name == "e"
    }

    fn ident(&mut self, name: String) -> Result<Expr, String> {
        if self.symbole.contains(&name) {
            return self.mk(Expr::Sym(name));
        }
        if let Some(f) = Func::from_name(&name) {
            return self.func(f);
        }
        match name.as_str() {
            "pi" => return self.mk(Expr::Num(PI)),
            "e" => return self.mk(Expr::Num(E)),
            _ => {}
        }
        if let Some(s) = self.normalisiert(&name) {
            // With `a`, `t` and `a_t` declared, `at` could be either. Guessing
            // would mark a correct `a*t` wrong, so ask like for an ambiguous `/`.
            // Only declared symbols count as the other reading: `me` with `m_e`
            // must not become ambiguous just because `e` is Euler's number. A
            // typed `_` (`a_t`) already says which one is meant.
            let teile = if name.contains('_') {
                None
            } else {
                self.split_deklariert(&name)
            };
            if let Some(teile) = teile {
                return Err(format!(
                    "Mehrdeutig: Meinst du „{s}“ oder „{}“?",
                    teile.join("*")
                ));
            }
            return self.mk(Expr::Sym(s));
        }
        if let Some(parts) = self.split(&name) {
            // `tasin` with `a` declared: `t*asin` or `t*a*sin`? Ask instead of
            // silently reading the arc function.
            if let Some(andere) = self.funktion_aufteilen(&parts) {
                return Err(format!(
                    "Mehrdeutig: Meinst du „{}“ oder „{}“?",
                    parts.join("*"),
                    andere.join("*")
                ));
            }
            for (i, part) in parts.into_iter().enumerate() {
                self.toks.insert(self.pos + i, Tok::Ident(part));
                self.spaced.insert(self.pos + i, false);
            }
            return self.atom();
        }
        let erlaubt = if self.symbole.is_empty() {
            "keine".to_string()
        } else {
            self.symbole.iter().cloned().collect::<Vec<_>>().join(", ")
        };
        Err(format!(
            "Das Symbol „{name}“ kenne ich nicht. Erlaubte Symbole: {erlaubt}."
        ))
    }

    /// The declared symbol `name` stands for, exactly or without underscores.
    fn deklariert(&self, name: &str) -> Option<String> {
        if self.symbole.contains(name) {
            Some(name.to_string())
        } else {
            self.normalisiert(name)
        }
    }

    /// Some split of `name` into at least two declared symbols (`at` into `a`,
    /// `t`). Constants and functions do not count, see `ident`. Exhaustive,
    /// but only called for names that normalise to a declared symbol, so the
    /// length is bounded by the declarations.
    fn split_deklariert(&self, name: &str) -> Option<Vec<String>> {
        (1..name.len())
            .filter(|&i| name.is_char_boundary(i))
            .find_map(|i| {
                let erstes = self.deklariert(&name[..i])?;
                let rest = &name[i..];
                let mut teile = vec![erstes];
                match self.deklariert(rest) {
                    Some(s) => teile.push(s),
                    None => teile.extend(self.split_deklariert(rest)?),
                }
                Some(teile)
            })
    }

    /// A second reading of the pieces of [`Self::split`] in which a function piece
    /// is itself a declared symbol and a function: `asin` as `a`, `sin` (or
    /// `sinh` as `sin`, `h`). `None` if every function piece is unambiguous.
    fn funktion_aufteilen(&self, parts: &[String]) -> Option<Vec<String>> {
        let mut andere = Vec::new();
        let mut geaendert = false;
        for part in parts {
            let aufgeteilt = if Func::from_name(part).is_some() && self.deklariert(part).is_none() {
                (1..part.len()).find_map(|i| {
                    let (vorn, hinten) = part.split_at(i);
                    if let (Some(s), Some(_)) = (self.deklariert(vorn), Func::from_name(hinten)) {
                        Some([s, hinten.to_string()])
                    } else if let (Some(_), Some(s)) =
                        (Func::from_name(vorn), self.deklariert(hinten))
                    {
                        Some([vorn.to_string(), s])
                    } else {
                        None
                    }
                })
            } else {
                None
            };
            match aufgeteilt {
                Some(zwei) => {
                    andere.extend(zwei);
                    geaendert = true;
                }
                None => andere.push(part.clone()),
            }
        }
        geaendert.then_some(andere)
    }

    /// Splits `kx` into `k`, `x` with as few known names as possible.
    fn split(&self, name: &str) -> Option<Vec<String>> {
        let n = name.len();
        if !name.is_ascii() {
            return None;
        }
        // No piece is longer than the longest known name (`arccos` has 6).
        let longest = self
            .symbole
            .iter()
            .map(String::len)
            .max()
            .unwrap_or(0)
            .max(6);
        // best[i] = (pieces needed for name[i..], end of the first piece)
        let mut best: Vec<Option<(usize, usize)>> = vec![None; n + 1];
        best[n] = Some((0, n));
        for i in (0..n).rev() {
            for j in (i + 1..=n.min(i + longest)).rev() {
                if let Some((count, _)) = best[j] {
                    let better = best[i].is_none_or(|(c, _)| count + 1 < c);
                    if better && self.known(&name[i..j]) {
                        best[i] = Some((count + 1, j));
                    }
                }
            }
        }
        let (count, _) = best[0]?;
        if count < 2 {
            return None;
        }
        let mut parts = Vec::new();
        let mut i = 0;
        while i < n {
            let (_, j) = best[i]?;
            parts.push(name[i..j].to_string());
            i = j;
        }
        Some(parts)
    }

    fn func(&mut self, f: Func) -> Result<Expr, String> {
        let index = if f == Func::Sqrt && self.peek() == Some(&Tok::Open('[')) {
            self.pos += 1;
            let n = self.expr()?;
            self.close('[')?;
            Some(n)
        } else {
            None
        };
        // `\sin^2 x` = `(sin x)^2`
        let power = if self.eat(&Tok::Caret) {
            Some(self.exponent()?)
        } else {
            None
        };
        let minus_eins = matches!(&power, Some(Expr::Neg(a)) if **a == Expr::Num(1.0))
            || power == Some(Expr::Num(-1.0));
        if minus_eins && matches!(f, Func::Sin | Func::Cos | Func::Tan) {
            return Err(format!(
                "„{f}^-1“ ist mehrdeutig, schreibe arc{f}(x) bzw. a{f}(x)."
            ));
        }
        let arg = match self.peek() {
            Some(Tok::Open(_)) => self.atom()?,
            None => return Err(format!("Nach „{f}“ fehlt das Argument.")),
            _ => {
                let mut arg = if self.eat(&Tok::Minus) {
                    let a = self.power()?;
                    self.mk(Expr::Neg(bx(a)))?
                } else {
                    self.power()?
                };
                while self.starts_implicit() && !matches!(self.peek(), Some(Tok::Func(_))) {
                    let r = self.power()?;
                    arg = self.mk(Expr::Mul(bx(arg), bx(r)))?;
                }
                arg
            }
        };
        let mut e = match index {
            Some(n) => {
                let eins = self.mk(Expr::Num(1.0))?;
                let r = self.mk(Expr::Div(bx(eins), bx(n)))?;
                self.mk(Expr::Pow(bx(arg), bx(r)))?
            }
            None => self.mk(Expr::Func(f, bx(arg)))?,
        };
        if let Some(p) = power {
            e = self.mk(Expr::Pow(bx(e), bx(p)))?;
        }
        Ok(e)
    }
}

/// Parses an expression in the standard reading; names must be in `symbole`
/// (or functions, `pi`, `e`).
#[cfg(test)]
pub fn parse(text: &str, symbole: &BTreeSet<String>) -> Result<Expr, String> {
    parse_lesart(text, symbole, Lesart::Standard).map(|g| g.expr)
}

/// Parses an expression in the given reading of an ambiguous `/`.
pub fn parse_lesart(
    text: &str,
    symbole: &BTreeSet<String>,
    lesart: Lesart,
) -> Result<Geparst, String> {
    let text = normalisiere(text)?;
    let is_symbol = |s: &str| {
        let n = normalisiere_symbol(s);
        symbole.iter().any(|d| normalisiere_symbol(d) == n)
    };
    let (toks, spaced) = Lexer {
        chars: text.chars().collect(),
        pos: 0,
        toks: Vec::new(),
        spaced: Vec::new(),
        ws: false,
        is_symbol: &is_symbol,
    }
    .run()?;
    if toks.is_empty() {
        return Err("Die Eingabe ist leer.".into());
    }
    let versuch = |bar_oeffnet| {
        let mut p = Parser {
            toks: toks.clone(),
            spaced: spaced.clone(),
            pos: 0,
            depth: 0,
            abs_depth: 0,
            knoten: 0,
            symbole,
            lesart,
            mehrdeutig: false,
            mehrdeutig_eng: false,
            bar_oeffnet,
        };
        let expr = p.expr()?;
        match p.peek() {
            None => Ok(Geparst {
                expr,
                mehrdeutig: p.mehrdeutig,
                mehrdeutig_eng: p.mehrdeutig_eng,
            }),
            Some(Tok::Close(c)) => Err(format!("Die Klammer „{c}“ wurde nicht geöffnet.")),
            Some(Tok::Num(_)) => Err("Vor einer Zahl fehlt ein Rechenzeichen.".into()),
            Some(t) => Err(format!("An dieser Stelle passt „{}“ nicht.", describe(t))),
        }
    };
    match versuch(false) {
        Err(e) if toks.contains(&Tok::Bar) => versuch(true).map_err(|_| e),
        r => r,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn syms(names: &[&str]) -> BTreeSet<String> {
        names.iter().map(|s| s.to_string()).collect()
    }

    /// Value of `text` with every symbol set to the given values.
    fn wert(text: &str, vals: &[(&str, f64)]) -> f64 {
        let names: Vec<&str> = vals.iter().map(|(n, _)| *n).collect();
        let e = parse(text, &syms(&names)).unwrap_or_else(|err| panic!("{text}: {err}"));
        let vals = vals.iter().map(|(n, v)| (n.to_string(), *v)).collect();
        e.eval(&vals)
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-12 * b.abs().max(1.0)
    }

    #[test]
    fn precedence_and_associativity() {
        assert!(close(wert("1+2*3", &[]), 7.0));
        assert!(close(wert("2^3^2", &[]), 512.0));
        assert!(close(wert("-2^2", &[]), -4.0));
        assert!(close(wert("2^-1", &[]), 0.5));
        assert!(close(wert("8/2/2", &[]), 2.0));
        assert!(close(wert("1/2 x", &[("x", 4.0)]), 2.0));
        assert!(close(wert("2**3", &[]), 8.0));
        assert!(close(wert("10 - 2 - 3", &[]), 5.0));
    }

    #[test]
    fn implicit_multiplication() {
        let v = [("x", 3.0), ("y", 5.0)];
        assert!(close(wert("2x", &v), 6.0));
        assert!(close(wert("2 x y", &v), 30.0));
        assert!(close(wert("x(y+1)", &v), 18.0));
        assert!(close(wert("(x)(y)", &v), 15.0));
        assert!(close(wert("2 sqrt(x)", &v), 2.0 * 3f64.sqrt()));
        assert!(close(wert("xy", &v), 15.0));
        assert!(close(wert("2pi", &[]), 2.0 * PI));
    }

    #[test]
    fn decimal_comma_and_scientific() {
        assert!(close(wert("3,5", &[]), 3.5));
        assert!(close(wert("0{,}5", &[]), 0.5));
        assert!(close(wert("2e3", &[]), 2000.0));
        assert!(close(wert("2e-3", &[]), 0.002));
        // With a symbol `e`, `2e3` is not scientific: `2·e·3` is rejected as `e 3`.
        assert!(parse("2e3", &syms(&["e"])).is_err());
        assert!(close(wert("2e", &[("e", 1.5)]), 3.0));
    }

    #[test]
    fn latex_subset() {
        let v = [("a", 2.0), ("b", 8.0)];
        assert!(close(wert("\\frac{a}{b}", &v), 0.25));
        assert!(close(wert("\\dfrac{a}{b}", &v), 0.25));
        assert!(close(wert("\\sqrt{b}", &v), 8f64.sqrt()));
        assert!(close(wert("\\sqrt[3]{b}", &v), 2.0));
        assert!(close(wert("a \\cdot b", &v), 16.0));
        assert!(close(wert("a \\times b", &v), 16.0));
        assert!(close(wert("a^{b/a}", &v), 16.0));
        assert!(close(wert("\\left(a+b\\right)^2", &v), 100.0));
        assert!(close(wert("\\left[a+b\\right]", &v), 10.0));
        assert!(close(wert("\\sin\\left(\\frac{\\pi}{2}\\right)", &[]), 1.0));
        assert!(close(wert("\\sin^2 a + \\cos^2 a", &v), 1.0));
        assert!(close(wert("a\\,b", &v), 16.0));
        assert!(close(wert("\\mathrm{e}^{0}", &[]), 1.0));
        assert!(close(wert("\\operatorname{sin}(0)", &[]), 0.0));
        assert!(close(wert("\\exp(0) + \\ln(1)", &[]), 1.0));
        assert!(close(wert("\\arctan 1", &[]), PI / 4.0));
        assert!(close(wert("\\abs{-a}", &v), 2.0));
    }

    #[test]
    fn function_without_parentheses_takes_the_product() {
        let v = [("x", 0.3)];
        assert!(close(wert("\\sin 2x", &v), (0.6f64).sin()));
        assert!(close(
            wert("\\sin x \\cos x", &v),
            0.3f64.sin() * 0.3f64.cos()
        ));
        assert!(close(wert("\\sin x^2", &v), 0.09f64.sin()));
        assert!(close(wert("sqrt x + 1", &v), 0.3f64.sqrt() + 1.0));
    }

    #[test]
    fn greek_letters_and_subscripts() {
        let v = [("omega_0", 2.0), ("t", 3.0)];
        assert!(close(wert("\\omega_0 t", &v), 6.0));
        assert!(close(wert("\\omega_{0} t", &v), 6.0));
        assert!(close(wert("omega_0 t", &v), 6.0));
        assert!(close(wert("omega_0t", &v), 6.0));
        assert!(close(wert("ω_0 t", &v), 6.0));
        let v = [("v_max", 2.0)];
        assert!(close(wert("v_{\\text{max}}", &v), 2.0));
        assert!(close(wert("v_{max}", &v), 2.0));
        assert!(close(wert("\\varepsilon_0", &[("epsilon_0", 7.0)]), 7.0));
        assert!(close(wert("\\Delta x", &[("Delta", 2.0), ("x", 3.0)]), 6.0));
        assert!(close(wert("\\hbar", &[("hbar", 1.5)]), 1.5));
    }

    #[test]
    fn nested_bars_and_bars_in_brackets() {
        let v = [("x", -2.0), ("y", -3.0)];
        assert!(close(wert("|2|x||", &v), 4.0));
        assert!(close(wert("|x |y||", &v), 6.0));
        assert!(close(wert("|x||y|", &v), 6.0));
        assert!(close(wert("|2(x + |y|)|", &v), 2.0));
        assert!(close(wert("|x - y|", &v), 1.0));
    }

    #[test]
    fn frac_with_single_digits() {
        assert!(close(wert("\\frac12", &[]), 0.5));
        assert!(close(wert("\\frac 1 2 x", &[("x", 4.0)]), 2.0));
        assert!(close(wert("\\frac1x", &[("x", 4.0)]), 0.25));
    }

    #[test]
    fn sqrt_with_single_digit() {
        let v = [("x", 4.0)];
        assert!(close(wert("\\sqrt2 x", &v), 2f64.sqrt() * 4.0));
        assert!(close(wert("\\sqrt 2x", &v), 2f64.sqrt() * 4.0));
        assert!(close(wert("\\sqrt{2x}", &v), 8f64.sqrt()));
        assert!(close(wert("\\sqrt[3]{8}", &v), 2.0));
        // Plain `sqrt` keeps reading the implicit product as its argument.
        assert!(close(wert("sqrt 2x", &v), 8f64.sqrt()));
    }

    #[test]
    fn readings_of_an_ambiguous_slash() {
        let s = syms(&["omega", "x", "m"]);
        let lies = |t: &str, l| parse_lesart(t, &s, l).unwrap();
        let vals: BTreeMap<String, f64> = [("omega", 3.0), ("x", 4.0), ("m", 2.0)]
            .map(|(k, v)| (k.to_string(), v))
            .into();
        let g = lies("omega/2pi", Lesart::Standard);
        assert!(g.mehrdeutig && g.mehrdeutig_eng);
        assert!(close(g.expr.eval(&vals), 1.5 * PI));
        let g = lies("omega/2pi", Lesart::NennerEng);
        assert!(close(g.expr.eval(&vals), 3.0 / (2.0 * PI)));
        // Only factors without a space join in the tight reading.
        let g = lies("1/2pi sqrt(x)", Lesart::NennerEng);
        assert!(close(g.expr.eval(&vals), 2.0 / (2.0 * PI)));
        let g = lies("1/2 m x", Lesart::Standard);
        assert!(g.mehrdeutig && !g.mehrdeutig_eng);
        assert!(close(g.expr.eval(&vals), 4.0));
        let g = lies("1/2 m x", Lesart::NennerWeit);
        assert!(close(g.expr.eval(&vals), 1.0 / 16.0));
        let g = lies("omega/(2pi)", Lesart::Standard);
        assert!(!g.mehrdeutig);
        let g = lies("\\frac{omega}{2}pi", Lesart::Standard);
        assert!(!g.mehrdeutig);
    }

    #[test]
    fn absolute_values() {
        let v = [("x", 2.0), ("y", 5.0)];
        assert!(close(wert("|x - y|", &v), 3.0));
        assert!(close(wert("|x - |y - 10||", &v), 3.0));
        assert!(close(wert("|x||y|", &v), 10.0));
        assert!(close(wert("2|x-y|", &v), 6.0));
        assert!(close(wert("abs(x-y)", &v), 3.0));
    }

    #[test]
    fn unknown_and_broken() {
        let s = syms(&["x"]);
        let err = parse("y", &s).unwrap_err();
        assert!(err.contains("„y“") && err.contains("x"), "{err}");
        for kaputt in [
            "",
            "x +",
            "(x",
            "x)",
            "(x]",
            "x^",
            "\\frac{x}",
            "|x",
            "x # 2",
            "\\foo",
            "2 3",
            "x_",
            "\\",
            "sqrt",
            "x..2",
        ] {
            assert!(parse(kaputt, &s).is_err(), "{kaputt:?}");
        }
    }

    #[test]
    fn operators_give_a_hint() {
        let s = syms(&["x"]);
        for op in [
            "\\hat{x}",
            "\\ket{x}",
            "\\langle x \\rangle",
            "⟨x⟩",
            "\\partial x",
            "\\int x",
        ] {
            let err = parse(op, &s).unwrap_err();
            assert!(err.contains("Operatoren"), "{op}: {err}");
        }
    }

    #[test]
    fn depth_is_limited() {
        let s = syms(&["x"]);
        assert!(parse(&format!("{}x{}", "(".repeat(1000), ")".repeat(1000)), &s).is_err());
        assert!(parse(&format!("{}x", "-".repeat(1000)), &s).is_err());
        assert!(parse(&format!("{}x", "\\sqrt ".repeat(1000)), &s).is_err());
        assert!(parse(&"x^".repeat(1000), &s).is_err());
        assert!(parse(&format!("{}x", "-".repeat(20)), &s).is_ok());
    }

    #[test]
    fn long_flat_input_is_limited_and_needs_little_stack() {
        // eval, dim and Drop recurse over the tree; 1000 summands used to need
        // more stack than Windows or Android threads have.
        let run = || {
            let s = syms(&["x"]);
            let sum = vec!["x"; 1000].join("+");
            assert!(parse(&sum, &s).unwrap_err().contains("zu lang"));
            assert!(parse(&"x".repeat(1999), &s).is_err());
            let ok = vec!["x"; 50].join("+");
            let e = parse(&ok, &s).unwrap();
            let vals = [("x".to_string(), 1.0)].into_iter().collect();
            assert_eq!(e.eval(&vals), 50.0);
        };
        std::thread::Builder::new()
            .stack_size(256 * 1024)
            .spawn(run)
            .unwrap()
            .join()
            .unwrap();
    }

    #[test]
    fn inverse_trig_power_is_ambiguous() {
        let s = syms(&["x"]);
        for t in ["\\sin^{-1}(x)", "sin^-1(x)", "\\cos^{-1} x", "tan^(-1)(x)"] {
            let err = parse(t, &s).unwrap_err();
            assert!(err.contains("arc"), "{t}: {err}");
        }
        assert!(parse("\\sin^2(x)", &s).is_ok());
    }

    #[test]
    fn dimensions() {
        let units: BTreeMap<String, Dim> = [
            ("D", Dim::from_ints([0, 1, -2, 0, 0, 0, 0])),
            ("m", Dim::from_ints([0, 1, 0, 0, 0, 0, 0])),
            ("k", Dim::from_ints([-1, 0, 0, 0, 0, 0, 0])),
            ("a", Dim::from_ints([1, 0, 0, 0, 0, 0, 0])),
        ]
        .into_iter()
        .map(|(n, d)| (n.to_string(), d))
        .collect();
        let s: BTreeSet<String> = units.keys().cloned().collect();
        let dim_in = |t: &str, modus| {
            parse(t, &s)
                .unwrap()
                .dim(&units, modus)
                .map(|d| d.to_string())
        };
        let dim = |t: &str| dim_in(t, DimModus::Eingabe);
        assert_eq!(dim("sqrt(D/m)"), Ok("s^-1".into()));
        assert_eq!(dim("(D/m)^(1/2)"), Ok("s^-1".into()));
        assert_eq!(dim("sqrt(D)/sqrt(m)"), Ok("s^-1".into()));
        assert_eq!(dim("\\sqrt[4]{D^2/m^2}"), Ok("s^-1".into()));
        assert_eq!(dim("sqrt(m)"), Ok("kg^(1/2)".into()));
        assert_eq!(dim("sin(k*a/2)"), Ok("1".into()));
        assert_eq!(dim("exp(k a) + 1"), Ok("1".into()));
        assert_eq!(dim("|a|"), Ok("m".into()));
        assert_eq!(dim("ln(a)"), Ok("1".into()));
        assert_eq!(dim("ln(a) - ln(k)"), Ok("1".into()));
        assert!(dim("ln(a + k)").is_err());
        // Expected expressions stay strict.
        assert!(dim_in("ln(a)", DimModus::Streng).is_err());
        assert!(dim_in("ln(a) - ln(a)", DimModus::Streng).is_err());
        assert_eq!(dim_in("ln(k a)", DimModus::Streng), Ok("1".into()));
        assert!(dim_in("sin(k)", DimModus::Streng).is_err());
        assert!(dim("sin(k)").is_err());
        assert!(dim("a + k").is_err());
        assert!(dim("a^k").is_err());
        assert!(dim("2^a").is_err());
        assert!(dim("a^(k a)").is_err());
        assert!(dim("a^pi").is_err());
        assert!(dim("(k a)^(k a)").is_ok());
    }

    #[test]
    fn symbol_names() {
        assert!(pruefe_symbolname("omega_0").is_ok());
        assert!(pruefe_symbolname("e").is_ok());
        assert!(pruefe_symbolname("V2").is_ok());
        assert!(pruefe_symbolname("2V").is_err());
        assert!(pruefe_symbolname("_x").is_err());
        assert!(pruefe_symbolname("ω").is_err());
        assert!(pruefe_symbolname("sqrt").is_err());
        assert!(pruefe_symbolname("pi").is_err());
        assert!(pruefe_symbolname("p_i").is_err());
        assert!(pruefe_symbolname("l_n").is_err());
        assert!(pruefe_symbolname("s_in").is_err());
        assert!(pruefe_symbolname("").is_err());
    }
}
