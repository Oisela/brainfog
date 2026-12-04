//! Formulas in German words for the voice (FS2). The voice never says „Formel“ and never reads
//! LaTeX: what the code can read it says as a person would („Divergenz von Vektor B gleich 0“,
//! „Summe von n gleich 1 bis unendlich“); a sentence whose formula it cannot read, or that would
//! take too long to say, is left out whole, so no dangling „Hier gilt.“ remains. What is shown
//! keeps its LaTeX.

use super::block::griechisch;

/// Longer than this, a formula read sign by sign helps nobody listening; it stays on the screen.
const MAX_WORTE: usize = 30;

/// `s` with every formula `$…$` in words, sentence by sentence; a sentence with a formula that
/// cannot be said is dropped. Expects `\[…\]` and `$$…$$` already turned into `$…$`.
pub(super) fn formeln_in_worten(norm: &str) -> String {
    // Split while the formulas still stand as `$…$`: said in words, a formula at a sentence
    // end would look like an abbreviation and glue the next sentence to its fate.
    let mut saetze = String::new();
    let (mut satz, mut in_formel) = (String::new(), false);
    let mut z = norm.chars().peekable();
    while let Some(c) = z.next() {
        satz.push(c);
        in_formel ^= c == '$';
        let ende = z.peek().is_none()
            || (!in_formel
                && ".!?".contains(c)
                && z.peek().is_some_and(|n| n.is_whitespace())
                && !(c == '.' && abkuerzung(&satz)));
        if ende {
            if let Some(gesagt) = satz_in_worten(&satz) {
                saetze.push_str(&gesagt);
            }
            satz.clear();
        }
    }
    saetze
}

/// One sentence with its formulas in words, or `None` if one of them cannot be said.
fn satz_in_worten(satz: &str) -> Option<String> {
    let mut text = String::new();
    for (i, teil) in satz.split('$').enumerate() {
        // Odd parts stand between two `$`; an empty formula is not said.
        if i % 2 == 0 {
            text.push_str(teil);
        } else if !teil.trim().is_empty() {
            text.push_str(&formel_in_worten(teil)?);
        }
    }
    Some(text)
}

/// Whether `satz`, ending in `.`, ends in an abbreviation („z. B.“, „bzw.“, „Abb. 3.“) rather
/// than a sentence: one letter, one of the usual short forms, or a number right after one.
fn abkuerzung(satz: &str) -> bool {
    const KURZ: [&str; 16] = [
        "abb", "bspw", "bzw", "ca", "dr", "evtl", "ggf", "gl", "inkl", "kap", "nr", "s", "sog",
        "usw", "vgl", "etc",
    ];
    let kurz = |w: &str| KURZ.contains(&w.trim_end_matches('.').to_lowercase().as_str());
    let mut woerter = satz[..satz.len() - 1].rsplit(char::is_whitespace);
    let wort = woerter.next().unwrap_or_default();
    (wort.chars().count() == 1 && wort.chars().all(char::is_alphabetic))
        || kurz(wort)
        || (!wort.is_empty()
            && wort.chars().all(|c| c.is_ascii_digit())
            && woerter.find(|w| !w.is_empty()).is_some_and(kurz))
}

/// A formula in German words, or `None` if it holds a sign the code cannot say or is too long.
pub fn formel_in_worten(f: &str) -> Option<String> {
    let z: Vec<char> = f.chars().collect();
    let mut l = Leser {
        z: &z,
        i: 0,
        worte: Vec::new(),
        betrag: false,
        abbildung: false,
    };
    while l.i < z.len() {
        l.zeichen()?;
    }
    (l.worte.len() <= MAX_WORTE).then(|| l.worte.join(" "))
}

struct Leser<'a> {
    z: &'a [char],
    i: usize,
    worte: Vec<String>,
    /// Inside `|…|`: the next `|` closes the absolute value.
    betrag: bool,
    /// After `f:`, the arrow reads „nach“: „f von C nach C“.
    abbildung: bool,
}

impl Leser<'_> {
    fn wort(&mut self, w: &str) {
        self.worte.push(w.to_string());
    }

    fn leer(&mut self) {
        while self.z.get(self.i) == Some(&' ') {
            self.i += 1;
        }
    }

    /// The command name at `i` (after a `\`), without moving.
    fn befehl_hier(&self) -> Option<String> {
        if self.z.get(self.i) != Some(&'\\') {
            return None;
        }
        let ende = self.z[self.i + 1..]
            .iter()
            .position(|c| !c.is_ascii_alphabetic())
            .map_or(self.z.len(), |p| self.i + 1 + p);
        Some(self.z[self.i + 1..ende].iter().collect())
    }

    /// Moves past the command `name` if it stands next.
    fn nimm_befehl(&mut self, namen: &[&str]) -> bool {
        self.leer();
        match self.befehl_hier() {
            Some(n) if namen.contains(&n.as_str()) => {
                self.i += 1 + n.len();
                true
            }
            _ => false,
        }
    }

    /// The text of the `{…}` group at `i`, read as it stands (`\mathrm{div}`, `\text{ m}`).
    fn gruppe_roh(&mut self) -> Option<String> {
        self.leer();
        if self.z.get(self.i) != Some(&'{') {
            let c = *self.z.get(self.i)?;
            self.i += 1;
            return Some(c.to_string());
        }
        let ende = self.z[self.i..].iter().position(|c| *c == '}')? + self.i;
        let text: String = self.z[self.i + 1..ende].iter().collect();
        self.i = ende + 1;
        Some(text)
    }

    /// A big operator with its limits: „Summe von n gleich 1 bis unendlich“.
    fn grenzen(&mut self, von: &str) -> Option<()> {
        self.nimm_befehl(&["limits", "nolimits"]);
        for _ in 0..2 {
            self.leer();
            match self.z.get(self.i) {
                Some('_') => {
                    self.i += 1;
                    self.wort(von);
                }
                Some('^') => {
                    self.i += 1;
                    self.wort("bis");
                }
                _ => break,
            }
            self.zeichen()?;
        }
        Some(())
    }

    /// Says the one sign or `{…}` group at `i` and moves past it.
    fn zeichen(&mut self) -> Option<()> {
        // A command's argument may stand after a space: `\dot x`.
        self.leer();
        let Some(&c) = self.z.get(self.i) else {
            return Some(());
        };
        self.i += 1;
        let wort = match c {
            ' ' | '&' | '(' | ')' | '[' | ']' | '.' => return Some(()),
            ',' | ';' => {
                if let Some(w) = self.worte.last_mut() {
                    w.push(',');
                }
                return Some(());
            }
            '{' => {
                while self.z.get(self.i) != Some(&'}') {
                    // An unclosed group cannot be said.
                    self.z.get(self.i)?;
                    self.zeichen()?;
                }
                self.i += 1;
                return Some(());
            }
            '_' => return self.zeichen(),
            '^' => {
                if self.nimm_befehl(&["circ"]) {
                    self.wort("Grad");
                    return Some(());
                }
                self.wort("hoch");
                return self.zeichen();
            }
            ':' => {
                self.abbildung = true;
                "von"
            }
            '°' => "Grad",
            '|' => {
                self.betrag = !self.betrag;
                if self.betrag {
                    self.wort("Betrag von");
                }
                return Some(());
            }
            '=' => "gleich",
            '+' => "plus",
            '-' => "minus",
            '*' => "mal",
            '/' => "durch",
            '<' => "kleiner",
            '>' => "größer",
            '!' => "Fakultät",
            '\'' => "Strich",
            '\\' => return self.befehl(),
            c if c.is_ascii_digit() => {
                let mut zahl = c.to_string();
                while let Some(&d) = self
                    .z
                    .get(self.i)
                    .filter(|d| d.is_ascii_digit() || **d == '.')
                {
                    zahl.push(if d == '.' { ',' } else { d });
                    self.i += 1;
                }
                self.worte.push(zahl);
                return Some(());
            }
            c if c.is_alphabetic() => {
                self.worte.push(c.to_string());
                return Some(());
            }
            _ => return None,
        };
        self.wort(wort);
        Some(())
    }

    /// Says the command after a `\`; `None` for one the code does not know.
    fn befehl(&mut self) -> Option<()> {
        let start = self.i;
        while self.z.get(self.i).is_some_and(char::is_ascii_alphabetic) {
            self.i += 1;
        }
        let name: String = self.z[start..self.i].iter().collect();
        let wort = match name.as_str() {
            // `\,` `\;` `\:` `\!` `\ ` and the line break `\\` only set space.
            // `\{` `\}` set braces, which are seen, not said.
            "" if self.z.get(self.i).is_some_and(|c| ",;:! \\{}".contains(*c)) => {
                self.i += 1;
                return Some(());
            }
            "left" | "right" | "big" | "Big" | "bigg" | "Bigg" | "displaystyle" | "quad"
            | "qquad" | "limits" | "nolimits" | "langle" | "rangle" => return Some(()),
            "vec" => {
                self.wort("Vektor");
                return self.zeichen();
            }
            "frac" | "dfrac" | "tfrac" => {
                self.zeichen()?;
                self.wort("durch");
                return self.zeichen();
            }
            "sqrt" => {
                self.leer();
                if self.z.get(self.i) == Some(&'[') {
                    let ende = self.z[self.i..].iter().position(|c| *c == ']')? + self.i;
                    let n: String = self.z[self.i + 1..ende].iter().collect();
                    self.i = ende + 1;
                    self.wort(&format!("{}-te Wurzel aus", n.trim()));
                } else {
                    self.wort("Wurzel aus");
                }
                return self.zeichen();
            }
            // ∇·B is said as what it means, not „Nabla mal B“.
            "nabla" => {
                if self.nimm_befehl(&["cdot"]) {
                    "Divergenz von"
                } else if self.nimm_befehl(&["times"]) {
                    "Rotation von"
                } else {
                    "Gradient von"
                }
            }
            "sum" => {
                self.wort("Summe");
                return self.grenzen("von");
            }
            "prod" => {
                self.wort("Produkt");
                return self.grenzen("von");
            }
            "int" => {
                self.wort("Integral");
                return self.grenzen("von");
            }
            "oint" => {
                self.wort("Ringintegral");
                return self.grenzen("über");
            }
            "lim" | "limsup" | "liminf" | "sup" | "inf" | "max" | "min" => {
                self.wort(match name.as_str() {
                    "lim" => "Limes",
                    "limsup" => "Limes superior",
                    "liminf" => "Limes inferior",
                    "sup" => "Supremum",
                    "inf" => "Infimum",
                    "max" => "Maximum",
                    _ => "Minimum",
                });
                return self.grenzen("für");
            }
            "mathrm" | "text" | "mathbf" | "mathit" | "mathcal" | "mathbb" | "boldsymbol"
            | "bm" | "operatorname" => {
                let roh = self.gruppe_roh()?;
                match roh.trim() {
                    "div" => self.wort("Divergenz von"),
                    "rot" | "curl" => self.wort("Rotation von"),
                    "grad" => self.wort("Gradient von"),
                    "Re" => self.wort("Realteil von"),
                    "Im" => self.wort("Imaginärteil von"),
                    "" => {}
                    t => self.wort(t),
                }
                return Some(());
            }
            "hat" | "bar" | "overline" | "tilde" | "dot" | "ddot" => {
                self.zeichen()?;
                self.wort(match name.as_str() {
                    "hat" => "Dach",
                    "bar" | "overline" => "quer",
                    "tilde" => "Schlange",
                    "dot" => "Punkt",
                    _ => "zwei Punkt",
                });
                return Some(());
            }
            "cdot" | "times" => "mal",
            "infty" => "unendlich",
            "to" | "rightarrow" if self.abbildung => "nach",
            "to" | "rightarrow" => "gegen",
            "mapsto" => "wird abgebildet auf",
            "circ" => "verknüpft mit",
            "cap" => "geschnitten",
            "cup" => "vereinigt",
            "setminus" => "ohne",
            "mid" => "mit",
            "Re" => "Realteil von",
            "Im" => "Imaginärteil von",
            "Rightarrow" | "implies" => "daraus folgt",
            "iff" | "Leftrightarrow" => "genau dann, wenn",
            "le" | "leq" => "kleiner gleich",
            "ge" | "geq" => "größer gleich",
            "neq" | "ne" => "ungleich",
            "approx" | "sim" => "ungefähr",
            "propto" => "proportional zu",
            "pm" => "plus minus",
            "partial" => "partiell",
            "in" => "Element von",
            "notin" => "nicht Element von",
            "subset" | "subseteq" => "Teilmenge von",
            "forall" => "für alle",
            "exists" => "es gibt",
            "ldots" | "dots" | "cdots" => "und so weiter",
            "sin" => "Sinus",
            "cos" => "Kosinus",
            "tan" => "Tangens",
            "exp" => "e hoch",
            "ln" | "log" => "Logarithmus",
            "hbar" => "h quer",
            "ell" => "l",
            n => griechisch(n)?,
        };
        self.wort(wort);
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formulas_are_said_as_a_person_says_them() {
        // FS2 (4. 12.): „Er muss schon sagen, die Divergenz von B ist gleich 0 und nicht Formel.“
        for (roh, gesagt) in [
            (
                r"\nabla \cdot \vec B = 0",
                "Divergenz von Vektor B gleich 0",
            ),
            (
                r"\nabla\times\vec E = -\partial_t \vec B",
                "Rotation von Vektor E gleich minus partiell t Vektor B",
            ),
            (r"\operatorname{div} B = 0", "Divergenz von B gleich 0"),
            (
                r"\sum_{n=0}^{\infty} a_n",
                "Summe von n gleich 0 bis unendlich a n",
            ),
            (
                r"\limsup_{n\to\infty} \sqrt[n]{|a_n|}",
                "Limes superior für n gegen unendlich n-te Wurzel aus Betrag von a n",
            ),
            (r"\frac{1}{R}", "1 durch R"),
            (r"\int_a^b f(x)\,dx", "Integral von a bis b f x d x"),
            (r"E = mc^2", "E gleich m c hoch 2"),
            (r"\dot x = \omega", "x Punkt gleich Omega"),
            (r"v = 3.5\,\mathrm{m/s}", "v gleich 3,5 m/s"),
            // From the Lernstunde on complex differentiability (4. 12.).
            (r"f(x+iy)", "f x plus i y"),
            (
                r"\lim_{h\to 0}\frac{f(a+h)-f(a)}{h}",
                "Limes für h gegen 0 f a plus h minus f a durch h",
            ),
            (
                r"\frac{\partial u}{\partial x} = \frac{\partial v}{\partial y}",
                "partiell u durch partiell x gleich partiell v durch partiell y",
            ),
            (r"f'(a)", "f Strich a"),
            (r"\Omega \subset \mathbb{C}", "Omega Teilmenge von C"),
            (
                r"\oint \vec E \cdot d\vec A",
                "Ringintegral Vektor E mal d Vektor A",
            ),
            // Signs of the running courses must not drop their sentence (review of FS2).
            (r"f: \mathbb{C}\to\mathbb{C}", "f von C nach C"),
            (r"45^\circ", "45 Grad"),
            ("30°", "30 Grad"),
            (r"x \mapsto x^2", "x wird abgebildet auf x hoch 2"),
            (
                r"A \cap B \cup C \setminus D",
                "A geschnitten B vereinigt C ohne D",
            ),
            (
                r"\Re(z) + \operatorname{Im}(z)",
                "Realteil von z plus Imaginärteil von z",
            ),
            (r"\{a_n\}", "a n"),
            (r"\langle a, b\rangle", "a, b"),
            (r"x;y", "x, y"),
            (r"x \in \mathbb{R}", "x Element von R"),
            (r"g \circ f", "g verknüpft mit f"),
        ] {
            assert_eq!(formel_in_worten(roh).as_deref(), Some(gesagt), "{roh}");
        }
    }

    #[test]
    fn what_cannot_be_said_well_is_not_said() {
        assert_eq!(formel_in_worten(r"\wp(z)"), None);
        assert_eq!(formel_in_worten(r"\frac{a"), None);
        let lang = (1..=20)
            .map(|k| format!("a_{k}"))
            .collect::<Vec<_>>()
            .join("+");
        assert_eq!(formel_in_worten(&lang), None);
    }
}
