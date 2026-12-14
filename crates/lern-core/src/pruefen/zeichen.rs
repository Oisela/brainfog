//! One normalization pass that runs before every parser (units, numbers,
//! expressions), so equivalent characters and LaTeX decoration are handled in
//! exactly one place (`docs/FORMAT.md`, "Gleichwertige Zeichen"):
//!
//! - `μ` (U+03BC) → `µ` (U+00B5), `Ω` (U+2126) → `Ω` (U+03A9), `Å` (U+212B
//!   or `A` + U+030A) → `Å` (U+00C5)
//! - `·` `⋅` `×` `∗` → `*`, `−` `–` → `-`
//! - superscripts `²`, `⁻¹` … → `^2`, `^-1`; subscript digits `ω₀` → `ω_0`
//! - LaTeX that only decorates: `$`, `\mathrm{…}`/`\text{…}` (braces vanish too),
//!   `\left`/`\right`, spacing (`\,` …), `\cdot`/`\times` → `*`, `\Omega` → `Ω`,
//!   `\mu` → `µ`, `\AA` → `Å`, the decimal comma `{,}` → `,`
//!
//! The pass is idempotent. Everything else (e.g. `\frac`, `\sqrt`) is left for the
//! parsers.

fn superscript(c: char) -> Option<char> {
    Some(match c {
        '⁰' => '0',
        '¹' => '1',
        '²' => '2',
        '³' => '3',
        '⁴' => '4',
        '⁵' => '5',
        '⁶' => '6',
        '⁷' => '7',
        '⁸' => '8',
        '⁹' => '9',
        '⁻' => '-',
        _ => return None,
    })
}

/// `ω₀` is `omega_0`: subscript digits become an index.
fn subscript(c: char) -> Option<char> {
    let d = (c as u32).checked_sub('₀' as u32)?;
    char::from_digit(d, 10)
}

/// Equivalent characters only (no LaTeX).
fn zeichen(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_superscript = false;
    let mut in_subscript = false;
    // `A` + combining ring above (U+030A) is `Å`.
    let text = text.replace("A\u{30a}", "Å");
    for c in text.chars() {
        match subscript(c) {
            Some(d) => {
                if !in_subscript {
                    out.push('_');
                    in_subscript = true;
                }
                out.push(d);
                continue;
            }
            None => in_subscript = false,
        }
        match superscript(c) {
            Some(s) => {
                if !in_superscript {
                    out.push('^');
                    in_superscript = true;
                }
                out.push(s);
                continue;
            }
            None => in_superscript = false,
        }
        out.push(match c {
            'μ' => 'µ',
            '\u{2126}' => 'Ω',
            '\u{212b}' => 'Å',
            '·' | '⋅' | '×' | '∗' => '*',
            '−' | '–' => '-',
            c => c,
        });
    }
    out
}

/// Commands whose `{…}` argument is shown as is: the braces vanish with them.
const TRANSPARENT: &[&str] = &[
    "mathrm",
    "text",
    "textrm",
    "mathit",
    "mathnormal",
    "operatorname",
    "rm",
];

/// Commands that only change the size of delimiters or the style.
const IGNORED: &[&str] = &[
    "left",
    "right",
    "big",
    "Big",
    "bigg",
    "Bigg",
    "bigl",
    "bigr",
    "Bigl",
    "Bigr",
    "biggl",
    "biggr",
    "Biggl",
    "Biggr",
    "displaystyle",
    "textstyle",
];

/// Applies the equivalences and strips decorative LaTeX. Fails only on an
/// unclosed `\mathrm{`.
pub fn normalisiere(text: &str) -> Result<String, String> {
    let chars: Vec<char> = zeichen(text).chars().collect();
    let mut out = String::with_capacity(chars.len());
    // Indices of `}` that close a transparent group and must vanish.
    let mut drop_close: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if drop_close.contains(&i) {
            i += 1;
            continue;
        }
        if chars[i..].starts_with(&['{', ',', '}']) {
            out.push(',');
            i += 3;
            continue;
        }
        if c == '$' {
            i += 1;
            continue;
        }
        if c != '\\' {
            out.push(c);
            i += 1;
            continue;
        }
        let start = i + 1;
        let mut end = start;
        while end < chars.len() && chars[end].is_ascii_alphabetic() {
            end += 1;
        }
        if end == start && end < chars.len() {
            end += 1;
        }
        let name: String = chars[start..end].iter().collect();
        let mut next = end;
        let letters = name.chars().all(|c| c.is_ascii_alphabetic()) && !name.is_empty();
        match name.as_str() {
            n if TRANSPARENT.contains(&n) => {
                while next < chars.len() && chars[next].is_whitespace() {
                    next += 1;
                }
                if chars.get(next) == Some(&'{') {
                    let close = matching_brace(&chars, next)
                        .ok_or_else(|| format!("Nach „\\{name}{{“ fehlt die „}}“."))?;
                    drop_close.push(close);
                    next += 1;
                }
            }
            n if IGNORED.contains(&n) => {
                // `\left.` is an invisible delimiter.
                if chars.get(next) == Some(&'.') {
                    next += 1;
                }
            }
            "," | ";" | ":" | "!" | " " | "quad" | "qquad" => out.push(' '),
            "cdot" | "times" | "ast" => out.push('*'),
            "Omega" => out.push('Ω'),
            "mu" => out.push('µ'),
            "AA" => out.push('Å'),
            _ => {
                out.extend(&chars[i..end]);
                i = end;
                continue;
            }
        }
        // LaTeX ignores spaces after a letter command: `\mu F` is `µF`.
        if letters {
            while next < chars.len() && chars[next] == ' ' {
                next += 1;
            }
        }
        i = next;
    }
    Ok(out)
}

fn matching_brace(chars: &[char], open: usize) -> Option<usize> {
    let mut depth = 0usize;
    for (j, &c) in chars.iter().enumerate().skip(open) {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(j);
                }
            }
            _ => {}
        }
    }
    None
}

/// Character cursor shared by the unit and number parsers.
pub struct Cursor {
    pub chars: Vec<char>,
    pub pos: usize,
}

impl Cursor {
    pub fn new(text: &str) -> Self {
        Cursor {
            chars: text.chars().collect(),
            pos: 0,
        }
    }

    pub fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    pub fn peek_at(&self, k: usize) -> Option<char> {
        self.chars.get(self.pos + k).copied()
    }

    pub fn skip_ws(&mut self) {
        while self.peek().is_some_and(char::is_whitespace) {
            self.pos += 1;
        }
    }

    pub fn digits(&mut self, out: &mut String) {
        while let Some(c) = self.peek().filter(char::is_ascii_digit) {
            out.push(c);
            self.pos += 1;
        }
    }

    pub fn rest(&self) -> String {
        self.chars[self.pos..].iter().collect()
    }

    /// Integer exponent after `^`, already consumed: `2`, `-1`, ` (-1)`, `{-1}`.
    pub fn int_exponent(&mut self) -> Option<i64> {
        self.skip_ws();
        let close = match self.peek() {
            Some('(') => {
                self.pos += 1;
                self.skip_ws();
                Some(')')
            }
            Some('{') => {
                self.pos += 1;
                self.skip_ws();
                Some('}')
            }
            _ => None,
        };
        let mut s = String::new();
        match self.peek() {
            Some('-') => {
                s.push('-');
                self.pos += 1;
            }
            Some('+') => self.pos += 1,
            _ => {}
        }
        self.skip_ws();
        self.digits(&mut s);
        self.skip_ws();
        if let Some(end) = close {
            if self.peek() != Some(end) {
                return None;
            }
            self.pos += 1;
        }
        s.parse().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(text: &str) -> String {
        normalisiere(text).unwrap()
    }

    #[test]
    fn equivalent_characters() {
        assert_eq!(n("\u{3bc}F"), "\u{b5}F");
        assert_eq!(n("k\u{2126}"), "k\u{3a9}");
        assert_eq!(n("a·b⋅c×d∗e"), "a*b*c*d*e");
        assert_eq!(n("\u{2212}2 – 1"), "-2 - 1");
        assert_eq!(n("3 \u{212b}"), "3 Å");
        assert_eq!(n("3 A\u{30a}"), "3 Å");
        assert_eq!(n(r"3\,\mathrm{\AA}"), "3 Å");
    }

    #[test]
    fn subscript_digits_become_an_index() {
        assert_eq!(n("ω₀"), "ω_0");
        assert_eq!(n("x₁₂ + y₃"), "x_12 + y_3");
    }

    #[test]
    fn superscripts_become_exponents() {
        assert_eq!(n("m²"), "m^2");
        assert_eq!(n("m/s²"), "m/s^2");
        assert_eq!(n("s⁻¹"), "s^-1");
        assert_eq!(n("10⁻³"), "10^-3");
        assert_eq!(n("3·10³ m"), "3*10^3 m");
        assert_eq!(n("x²y³"), "x^2y^3");
        assert_eq!(n("10¹²"), "10^12");
    }

    #[test]
    fn decorative_latex_is_removed() {
        assert_eq!(n("$3{,}14\\,\\mathrm{s}$"), "3,14 s");
        assert_eq!(n("\\mathrm{kg\\,m\\,s^{-2}}"), "kg m s^{-2}");
        assert_eq!(n("\\text{ s}"), "s");
        assert_eq!(n("\\left(x\\right)"), "(x)");
        assert_eq!(n("\\left. x \\right|"), "x |");
        assert_eq!(n("a \\cdot b \\times c"), "a *b *c");
        assert_eq!(n("5 \\mathrm{k\\Omega}"), "5 kΩ");
        assert_eq!(n("5 \\mu F"), "5 µF");
        assert_eq!(n("\\mathrm{e}^{x}"), "e^{x}");
        assert_eq!(n("\\frac{a}{b}"), "\\frac{a}{b}");
        assert_eq!(n("\\sqrt{x}"), "\\sqrt{x}");
        assert!(normalisiere("\\mathrm{kg").is_err());
    }

    #[test]
    fn idempotent() {
        for t in [
            "$3{,}14\\,\\mathrm{s}$",
            "m/s²",
            "\\left|x\\right| \\cdot 2",
            "μΩ",
        ] {
            let once = n(t);
            assert_eq!(n(&once), once, "{t}");
        }
    }

    #[test]
    fn cursor_reads_exponents() {
        for (t, v) in [
            ("2", Some(2)),
            ("-1", Some(-1)),
            (" ( -3 )", Some(-3)),
            ("{-2}", Some(-2)),
            ("{ -3 }", Some(-3)),
            ("{-2", None),
            ("x", None),
        ] {
            assert_eq!(Cursor::new(t).int_exponent(), v, "{t}");
        }
    }
}
