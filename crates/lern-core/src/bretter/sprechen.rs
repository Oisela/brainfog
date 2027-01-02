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
pub(crate) fn abkuerzung(satz: &str) -> bool {
    const KURZ: [&str; 16] = [
        "abb", "bspw", "bzw", "ca", "dr", "evtl", "ggf", "gl", "inkl", "kap", "nr", "s", "sog",
        "usw", "vgl", "etc",
    ];
    let kurz = |w: &str| KURZ.contains(&w.trim_end_matches('.').to_lowercase().as_str());
    let Some(ohne_punkt) = satz.strip_suffix('.') else {
        return false;
    };
    let mut woerter = ohne_punkt.rsplit(char::is_whitespace);
    let wort = woerter.next().unwrap_or_default();
    (wort.chars().count() == 1 && wort.chars().all(char::is_alphabetic))
        || kurz(wort)
        || (!wort.is_empty()
            && wort.chars().all(|c| c.is_ascii_digit())
            && woerter.find(|w| !w.is_empty()).is_some_and(kurz))
}

/// Reads a formula into German words without the [`MAX_WORTE`] cap, or `None` if it holds a sign
/// the code cannot say. Shared by [`formel_in_worten`] and formula piece navigation.
pub(crate) fn formel_worte(f: &str) -> Option<Vec<String>> {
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
    Some(l.worte)
}

/// A formula in German words, or `None` if it holds a sign the code cannot say or is too long.
pub fn formel_in_worten(f: &str) -> Option<String> {
    let worte = formel_worte(f)?;
    (worte.len() <= MAX_WORTE).then(|| worte.join(" "))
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

    /// Command name at `p` (after a `\`) and the index right after it, without moving.
    fn befehl_bei(&self, p: usize) -> Option<(String, usize)> {
        if self.z.get(p) != Some(&'\\') {
            return None;
        }
        let ende = self.z[p + 1..]
            .iter()
            .position(|c| !c.is_ascii_alphabetic())
            .map_or(self.z.len(), |k| p + 1 + k);
        Some((self.z[p + 1..ende].iter().collect(), ende))
    }

    /// Moves past the command `name` if it stands next.
    fn nimm_befehl(&mut self, namen: &[&str]) -> bool {
        self.leer();
        match self.befehl_bei(self.i) {
            Some((n, ende)) if namen.contains(&n.as_str()) => {
                self.i = ende;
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

    /// Skips spaces and size prefixes (`\left`, `\right`, `\big`, `\Big`, `\bigg`, `\Bigg`, `\middle`) at `p`.
    fn ohne_groesse(&self, mut p: usize) -> usize {
        loop {
            while self.z.get(p) == Some(&' ') {
                p += 1;
            }
            match self.befehl_bei(p) {
                Some((n, ende))
                    if matches!(
                        n.as_str(),
                        "left" | "right" | "big" | "Big" | "bigg" | "Bigg" | "middle"
                    ) =>
                {
                    p = ende;
                }
                _ => return p,
            }
        }
    }

    /// If `p` stands at `zeichen` or `\<befehl>` (optionally after size prefixes), returns `(before, after)`.
    fn trenner_bei(&self, p: usize, zeichen: char, befehl: &str) -> Option<(usize, usize)> {
        let q = self.ohne_groesse(p);
        if self.z.get(q) == Some(&zeichen) {
            return Some((p, q + 1));
        }
        match self.befehl_bei(q) {
            Some((n, ende)) if n == befehl => Some((p, ende)),
            _ => None,
        }
    }

    /// Advances `p` past one token while tracking brace depth; returns `None` on an unmatched `}`.
    fn schritt_ueber(&self, p: usize, tiefe: &mut usize) -> Option<usize> {
        match self.z[p] {
            '{' => {
                *tiefe += 1;
                Some(p + 1)
            }
            '}' => {
                *tiefe = tiefe.checked_sub(1)?;
                Some(p + 1)
            }
            '\\' => {
                let (_, mut ende) = self.befehl_bei(p)?;
                if ende == p + 1 && ende < self.z.len() {
                    ende += 1;
                }
                Some(ende)
            }
            _ => Some(p + 1),
        }
    }

    /// Reads the slice `z[von..bis]` with a fresh reader so Dirac parts can be compared and joined.
    fn lies_teil(&self, von: usize, bis: usize) -> Option<Vec<String>> {
        let mut sub = Leser {
            z: &self.z[von..bis],
            i: 0,
            worte: Vec::new(),
            betrag: false,
            abbildung: false,
        };
        while sub.i < sub.z.len() {
            sub.zeichen()?;
        }
        Some(sub.worte)
    }

    /// Scans from `self.i` (right after `|`) for a closing `⟩`/`\rangle` at brace depth 0 before
    /// any other `|` or relation sign. Returns `(content_end, after_rangle)` for a Ket.
    fn finde_ket(&self) -> Option<(usize, usize)> {
        let mut p = self.i;
        let mut tiefe = 0usize;
        while p < self.z.len() {
            if tiefe == 0 {
                if let Some(hit) = self.trenner_bei(p, '⟩', "rangle") {
                    return (hit.0 > self.i).then_some(hit);
                }
                if self.trenner_bei(p, '|', "vert").is_some()
                    || matches!(self.z[p], '=' | '<' | '>' | '⟨' | ';')
                {
                    return None;
                }
            }
            p = self.schritt_ueber(p, &mut tiefe)?;
        }
        None
    }

    /// Emits a Dirac bra (`⟨n|`), inner product (`⟨n|m⟩`), or expectation/matrix element (`⟨n|A|m⟩`)
    /// starting at `self.i` (right after `⟨` or `\langle`). Returns `Ok(true)` if consumed,
    /// `Ok(false)` if this is not Dirac notation (e.g. `\langle a, b\rangle`), `Err(())` on error.
    fn versuche_dirac_bra(&mut self) -> std::result::Result<bool, ()> {
        let start = self.i;
        let mut p = start;
        let mut tiefe = 0usize;
        let mut striche: Vec<(usize, usize)> = Vec::new();
        let mut rangle: Option<(usize, usize)> = None;
        while p < self.z.len() {
            if tiefe == 0 {
                if let Some(hit) = self.trenner_bei(p, '⟩', "rangle") {
                    rangle = Some(hit);
                    break;
                }
                if let Some(bar) = self.trenner_bei(p, '|', "vert") {
                    striche.push(bar);
                    p = bar.1;
                    continue;
                }
                if matches!(self.z[p], '=' | '⟨' | ';') {
                    break;
                }
            }
            let Some(weiter) = self.schritt_ueber(p, &mut tiefe) else {
                break;
            };
            p = weiter;
        }
        if let Some((ende, nach)) = rangle {
            match striche.as_slice() {
                [(b1, b1_nach)] => {
                    let links = self.lies_teil(start, *b1).ok_or(())?;
                    let rechts = self.lies_teil(*b1_nach, ende).ok_or(())?;
                    self.wort("Skalarprodukt");
                    self.worte.extend(links);
                    self.wort("mit");
                    self.worte.extend(rechts);
                    self.i = nach;
                    return Ok(true);
                }
                [(b1, b1_nach), (b2, b2_nach)] => {
                    let links = self.lies_teil(start, *b1).ok_or(())?;
                    let mitte = self.lies_teil(*b1_nach, *b2).ok_or(())?;
                    let rechts = self.lies_teil(*b2_nach, ende).ok_or(())?;
                    if links == rechts {
                        self.wort("Erwartungswert von");
                        self.worte.extend(mitte);
                        self.wort("in Zustand");
                        self.worte.extend(links);
                    } else {
                        self.wort("Bra");
                        self.worte.extend(links);
                        self.worte.extend(mitte);
                        self.wort("Ket");
                        self.worte.extend(rechts);
                    }
                    self.i = nach;
                    return Ok(true);
                }
                _ => return Ok(false),
            }
        }
        if let Some(&(b1, b1_nach)) = striche.first() {
            let links = self.lies_teil(start, b1).ok_or(())?;
            self.wort("Bra");
            self.worte.extend(links);
            self.i = b1_nach;
            return Ok(true);
        }
        Ok(false)
    }

    /// A superscript in parentheses right after `^`, as in `g^{(2)}(0)` or `f^{(n)}(x)`, is an
    /// order, not a power: „g 2 von 0“, never „g hoch 2 0“ (#3623). Returns `false` and moves
    /// nothing when no `{(…)}` stands at `i`.
    fn ordnung(&mut self) -> Option<bool> {
        self.leer();
        if self.z.get(self.i) != Some(&'{') || self.z.get(self.i + 1) != Some(&'(') {
            return Some(false);
        }
        let zu = self.z[self.i..].iter().position(|c| *c == '}')? + self.i;
        if self.z[self.i + 2..zu].contains(&'(') || self.z.get(zu - 1) != Some(&')') {
            return Some(false);
        }
        let innen = self.lies_teil(self.i + 2, zu - 1)?;
        self.worte.extend(innen);
        self.i = zu + 1;
        self.leer();
        if self.z.get(self.i) == Some(&'(') {
            self.wort("von");
        }
        Some(true)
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
                if self.ordnung()? {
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
            '²' => "Quadrat",
            '³' => "hoch 3",
            '√' => {
                self.wort("Wurzel aus");
                return self.zeichen();
            }
            '⟨' => {
                self.versuche_dirac_bra().ok()?;
                return Some(());
            }
            '⟩' => return Some(()),
            '|' => {
                if !self.betrag {
                    if let Some((ende, nach)) = self.finde_ket() {
                        let innen = self.lies_teil(self.i, ende)?;
                        self.wort("Ket");
                        self.worte.extend(innen);
                        self.i = nach;
                        return Some(());
                    }
                }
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
            c if zirkumflex(c).is_some() => {
                self.worte.push(zirkumflex(c).unwrap().to_string());
                self.wort("Dach");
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
            | "qquad" | "limits" | "nolimits" | "rangle" => return Some(()),
            "langle" => {
                self.versuche_dirac_bra().ok()?;
                return Some(());
            }
            "ket" => {
                self.wort("Ket");
                return self.zeichen();
            }
            "bra" => {
                self.wort("Bra");
                return self.zeichen();
            }
            "braket" => {
                let roh = self.gruppe_roh()?;
                let teile = split_top_level(&roh, '|');
                let lese = |s: &str| formel_in_worten(s);
                match teile.as_slice() {
                    [a, b] => {
                        self.wort("Skalarprodukt");
                        self.wort(&lese(a)?);
                        self.wort("mit");
                        self.wort(&lese(b)?);
                    }
                    [a, m, b] => {
                        let links = lese(a)?;
                        let mitte = lese(m)?;
                        let rechts = lese(b)?;
                        if links == rechts {
                            self.wort("Erwartungswert von");
                            self.wort(&mitte);
                            self.wort("in Zustand");
                            self.wort(&links);
                        } else {
                            self.wort("Bra");
                            self.wort(&links);
                            self.wort(&mitte);
                            self.wort("Ket");
                            self.wort(&rechts);
                        }
                    }
                    _ => self.wort(&lese(&roh)?),
                }
                return Some(());
            }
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

/// Circumflex operator shorthand (`â`, `Â`, `Ê`, …) mapped to its base letter so TTS says „a Dach“.
fn zirkumflex(c: char) -> Option<char> {
    Some(match c {
        'â' => 'a',
        'Â' => 'A',
        'ê' => 'e',
        'Ê' => 'E',
        'î' => 'i',
        'Î' => 'I',
        'ô' => 'o',
        'Ô' => 'O',
        'û' => 'u',
        'Û' => 'U',
        'ĥ' => 'h',
        'Ĥ' => 'H',
        _ => return None,
    })
}

/// Splits `s` on `sep` at brace depth 0 (for `\braket{n|m}` and `\braket{n|A|n}`).
fn split_top_level(s: &str, sep: char) -> Vec<&str> {
    let mut teile = Vec::new();
    let mut start = 0;
    let mut tiefe = 0usize;
    for (idx, ch) in s.char_indices() {
        match ch {
            '{' => tiefe += 1,
            '}' => tiefe = tiefe.saturating_sub(1),
            c if c == sep && tiefe == 0 => {
                teile.push(&s[start..idx]);
                start = idx + ch.len_utf8();
            }
            _ => {}
        }
    }
    teile.push(&s[start..]);
    teile
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_superscript_in_parentheses_is_an_order_not_a_power() {
        // #3623: „er sagt g hoch zwei komma null“ for the second-order correlation g^{(2)}(0).
        for (f, gesagt) in [
            (r"g^{(2)}(0)", "g 2 von 0"),
            (r"g^{(2)}(\tau) = 1", "g 2 von Tau gleich 1"),
            (r"f^{(n)}", "f n"),
            (r"x^{2}(0)", "x hoch 2 0"),
            (r"x^2", "x hoch 2"),
        ] {
            assert_eq!(formel_in_worten(f).as_deref(), Some(gesagt), "{f}");
        }
    }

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
            // Dirac Bra-Ket notation (#1995) before absolute-value rule; true |f|² stays absolute value.
            ("|n⟩", "Ket n"),
            (r"\ket{n}", "Ket n"),
            ("⟨n|", "Bra n"),
            (r"\bra{n}", "Bra n"),
            ("⟨n|m⟩", "Skalarprodukt n mit m"),
            (r"\braket{n|m}", "Skalarprodukt n mit m"),
            (r"\langle n|m\rangle", "Skalarprodukt n mit m"),
            ("⟨n|Â|n⟩", "Erwartungswert von A Dach in Zustand n"),
            ("⟨n|Â|m⟩", "Bra n A Dach Ket m"),
            ("â|n⟩", "a Dach Ket n"),
            ("⟨n|n-1⟩", "Skalarprodukt n mit n minus 1"),
            ("⟨n|Ê²|n⟩", "Erwartungswert von E Dach Quadrat in Zustand n"),
            (
                "â|n⟩ = √n |n-1⟩",
                "a Dach Ket n gleich Wurzel aus n Ket n minus 1",
            ),
            ("|n,m⟩", "Ket n, m"),
            ("⟨n,m|", "Bra n, m"),
            ("⟨n,m|k,l⟩", "Skalarprodukt n, m mit k, l"),
            ("|f|²", "Betrag von f Quadrat"),
        ] {
            assert_eq!(formel_in_worten(roh).as_deref(), Some(gesagt), "{roh}");
        }
        assert_eq!(
            crate::bretter::block::sprechtext("$â|n⟩ = √n |n-1⟩$"),
            "a Dach Ket n gleich Wurzel aus n Ket n minus 1"
        );
        assert_eq!(crate::bretter::block::sprechtext("$|n,m⟩$"), "Ket n, m");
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

    #[test]
    fn abkuerzung_handles_empty_utf8_and_missing_dot_without_panic() {
        assert!(!abkuerzung(""));
        assert!(!abkuerzung("é"));
        assert!(!abkuerzung("bzw"));
        assert!(!abkuerzung("."));
        assert!(!abkuerzung("Hallo."));
        assert!(abkuerzung("bzw."));
        assert!(abkuerzung("z. B."));
        assert!(abkuerzung("Abb. 3."));
        assert!(abkuerzung("ä."));
    }
}
