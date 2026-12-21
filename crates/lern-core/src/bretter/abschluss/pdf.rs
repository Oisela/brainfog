//! The clean solution as a PDF (0.7, K5c), set from its Markdown (`loesung_markdown`). Only the
//! base fonts every PDF reader has (Times, Symbol): no font file, no new library, runs on Android.
//! The formulas are a small part of LaTeX, the part a clean solution uses: letters in italics,
//! Greek and operators from Symbol, indices raised and smaller, accents over the middle of their
//! letter, a fraction as numerator over denominator with a bar (K5f). Every glyph is placed by
//! the widths of the base fonts (their Adobe metrics), so nothing depends on the reader's guess.

use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};

use crate::error::{Error, Result};

/// A4 in points, the margin 2.5 cm.
const BREITE: f32 = 595.0;
const HOEHE: f32 = 842.0;
const RAND: f32 = 72.0;
const GROESSE: f32 = 12.0;
const TITEL: f32 = 18.0;
const ZEILE: f32 = 1.6;
/// An index is this much smaller, raised (`^`) or lowered (`_`) by this many em.
const INDEX: f32 = 0.7;
const HOCH: f32 = 0.35;
const TIEF: f32 = -0.2;
/// A subscript under a superscript of the same thing goes this much lower, so they do not touch.
const STAPEL: f32 = -0.1;
/// Height of a capital and depth of a descender, in em of the glyph.
const OBERLAENGE: f32 = 0.68;
const UNTERLAENGE: f32 = 0.22;
/// A fraction: its parts this much smaller, the bar at the height of a minus, this thick, with
/// this much room above and below and at its ends; the numerator at least this high, the
/// denominator at least this low.
const BRUCH: f32 = 0.85;
const ACHSE: f32 = 0.25;
const DICKE: f32 = 0.05;
const LUFT: f32 = 0.1;
const ZAEHLER: f32 = 0.55;
const NENNER: f32 = -0.5;
/// An accent leans this much right over an italic letter, sits this much higher over a capital.
const SCHIEF: f32 = 0.08;
const GROSS: f32 = 0.2;
/// The ring of `\oint` around the middle of Symbol's integral, and room after an integral: its
/// tail reaches over its width, in some readers' Symbol more than in Adobe's.
const RING: [f32; 3] = [0.16, 0.38, 0.11];
const NACH_INTEGRAL: f32 = 0.15;
/// A line takes more room once it reaches higher or lower than this (em): a fraction does.
const OBEN_FREI: f32 = 0.9;
const UNTEN_FREI: f32 = 0.35;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Schrift {
    Normal,
    Fett,
    Kursiv,
    Symbol,
}

impl Schrift {
    fn name(self) -> &'static str {
        match self {
            Schrift::Normal => "F1",
            Schrift::Fett => "F2",
            Schrift::Kursiv => "F3",
            Schrift::Symbol => "F4",
        }
    }
}

/// One glyph as it is set, in em of the line's size: `x` from the start of its piece, `hoch` its
/// rise, `groesse` a factor.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Zeichen {
    schrift: Schrift,
    byte: u8,
    groesse: f32,
    x: f32,
    hoch: f32,
}

/// A piece of a line, in em of its size: glyphs, the bars of fractions (`[x, y, length,
/// thickness]`), the rings of `\oint` (`[x, y, radius]`) and how wide it is.
#[derive(Debug, Clone, Default, PartialEq)]
struct Satz {
    zeichen: Vec<Zeichen>,
    striche: Vec<[f32; 4]>,
    ringe: Vec<[f32; 3]>,
    breite: f32,
}

impl Satz {
    fn glyphe(c: char, schrift: Schrift) -> Satz {
        let z = zeichen(c, schrift);
        Satz {
            breite: weite(&z),
            zeichen: vec![z],
            ..Satz::default()
        }
    }

    fn text(s: &str, schrift: Schrift) -> Satz {
        let mut out = Satz::default();
        for c in s.chars() {
            out.an(Satz::glyphe(c, schrift));
        }
        out
    }

    /// `b` set at `(dx, dy)`; the width stays.
    fn lege(&mut self, b: Satz, dx: f32, dy: f32) {
        let zeichen = b.zeichen.into_iter().map(|z| Zeichen {
            x: z.x + dx,
            hoch: z.hoch + dy,
            ..z
        });
        self.zeichen.extend(zeichen);
        let striche = b
            .striche
            .into_iter()
            .map(|[x, y, l, d]| [x + dx, y + dy, l, d]);
        self.striche.extend(striche);
        let ringe = b.ringe.into_iter().map(|[x, y, r]| [x + dx, y + dy, r]);
        self.ringe.extend(ringe);
    }

    fn an(&mut self, b: Satz) {
        let breite = b.breite;
        self.lege(b, self.breite, 0.0);
        self.breite += breite;
    }

    /// Smaller by `f`: an index, the parts of a fraction.
    fn klein(self, f: f32) -> Satz {
        let zeichen = self.zeichen.into_iter().map(|z| Zeichen {
            groesse: z.groesse * f,
            x: z.x * f,
            hoch: z.hoch * f,
            ..z
        });
        Satz {
            zeichen: zeichen.collect(),
            striche: self.striche.iter().map(|s| s.map(|v| v * f)).collect(),
            ringe: self.ringe.iter().map(|r| r.map(|v| v * f)).collect(),
            breite: self.breite * f,
        }
    }

    /// How high it reaches above the baseline, glyphs by the height of a capital.
    fn oben(&self) -> f32 {
        let z = self.zeichen.iter().map(|z| z.hoch + OBERLAENGE * z.groesse);
        let s = self.striche.iter().map(|s| s[1] + s[3]);
        z.chain(s).fold(0.0, f32::max)
    }

    /// How deep it reaches below the baseline (negative), glyphs by a descender.
    fn unten(&self) -> f32 {
        let z = self
            .zeichen
            .iter()
            .map(|z| z.hoch - UNTERLAENGE * z.groesse);
        let s = self.striche.iter().map(|s| s[1]);
        z.chain(s).fold(0.0, f32::min)
    }
}

/// Greek and math in the Symbol font's own encoding.
#[rustfmt::skip]
const SYMBOL: &[(char, u8)] = &[
    ('Α', 0x41), ('Β', 0x42), ('Γ', 0x47), ('Δ', 0x44), ('Ε', 0x45), ('Ζ', 0x5A), ('Η', 0x48),
    ('Θ', 0x51), ('Ι', 0x49), ('Κ', 0x4B), ('Λ', 0x4C), ('Μ', 0x4D), ('Ν', 0x4E), ('Ξ', 0x58),
    ('Ο', 0x4F), ('Π', 0x50), ('Ρ', 0x52), ('Σ', 0x53), ('Τ', 0x54), ('Υ', 0x55), ('Φ', 0x46),
    ('Χ', 0x43), ('Ψ', 0x59), ('Ω', 0x57), ('α', 0x61), ('β', 0x62), ('γ', 0x67), ('δ', 0x64),
    ('ε', 0x65), ('ζ', 0x7A), ('η', 0x68), ('θ', 0x71), ('ϑ', 0x4A), ('ι', 0x69), ('κ', 0x6B),
    ('λ', 0x6C), ('μ', 0x6D), ('ν', 0x6E), ('ξ', 0x78), ('ο', 0x6F), ('π', 0x70), ('ϖ', 0x76),
    ('ρ', 0x72), ('σ', 0x73), ('ς', 0x56), ('τ', 0x74), ('υ', 0x75), ('φ', 0x66), ('ϕ', 0x6A),
    ('χ', 0x63), ('ψ', 0x79), ('ω', 0x77), ('∂', 0xB6), ('∇', 0xD1), ('∞', 0xA5), ('∫', 0xF2),
    ('∑', 0xE5), ('∏', 0xD5), ('√', 0xD6), ('⋅', 0xD7), ('≤', 0xA3), ('≥', 0xB3),
    ('≠', 0xB9), ('≈', 0xBB), ('≡', 0xBA), ('∝', 0xB5), ('∼', 0x7E), ('→', 0xAE), ('←', 0xAC),
    ('↔', 0xAB), ('⇒', 0xDE), ('⇐', 0xDC), ('⇔', 0xDB), ('∈', 0xCE), ('∉', 0xCF), ('⊂', 0xCC),
    ('⊆', 0xCD), ('∪', 0xC8), ('∩', 0xC7), ('∅', 0xC6), ('∀', 0x22), ('∃', 0x24), ('′', 0xA2),
    ('⊗', 0xC4), ('⊕', 0xC5), ('⟨', 0xE1), ('⟩', 0xF1), ('ℵ', 0xC0), ('…', 0xBC),
];

/// What a command stands for. Not in here: the ones [`Formel::befehl`] reads itself.
#[rustfmt::skip]
const BEFEHLE: &[(&str, char)] = &[
    ("alpha", 'α'), ("beta", 'β'), ("gamma", 'γ'), ("delta", 'δ'), ("epsilon", 'ε'),
    ("varepsilon", 'ε'), ("zeta", 'ζ'), ("eta", 'η'), ("theta", 'θ'), ("vartheta", 'ϑ'),
    ("iota", 'ι'), ("kappa", 'κ'), ("lambda", 'λ'), ("mu", 'μ'), ("nu", 'ν'), ("xi", 'ξ'),
    ("pi", 'π'), ("varpi", 'ϖ'), ("rho", 'ρ'), ("varrho", 'ρ'), ("sigma", 'σ'), ("varsigma", 'ς'),
    ("tau", 'τ'), ("upsilon", 'υ'), ("phi", 'ϕ'), ("varphi", 'φ'), ("chi", 'χ'), ("psi", 'ψ'),
    ("omega", 'ω'), ("Gamma", 'Γ'), ("Delta", 'Δ'), ("Theta", 'Θ'), ("Lambda", 'Λ'), ("Xi", 'Ξ'),
    ("Pi", 'Π'), ("Sigma", 'Σ'), ("Upsilon", 'Υ'), ("Phi", 'Φ'), ("Psi", 'Ψ'), ("Omega", 'Ω'),
    ("partial", '∂'), ("nabla", '∇'), ("infty", '∞'), ("sum", '∑'),
    ("prod", '∏'), ("cdot", '⋅'), ("cdots", '…'), ("ldots", '…'), ("dots", '…'), ("times", '×'),
    ("pm", '±'), ("leq", '≤'), ("le", '≤'), ("geq", '≥'), ("ge", '≥'), ("neq", '≠'), ("ne", '≠'),
    ("approx", '≈'), ("equiv", '≡'), ("propto", '∝'), ("sim", '∼'), ("to", '→'),
    ("rightarrow", '→'), ("leftarrow", '←'), ("leftrightarrow", '↔'), ("Rightarrow", '⇒'),
    ("implies", '⇒'), ("Leftarrow", '⇐'), ("Leftrightarrow", '⇔'), ("iff", '⇔'), ("in", '∈'),
    ("notin", '∉'), ("subset", '⊂'), ("subseteq", '⊆'), ("cup", '∪'), ("cap", '∩'),
    ("emptyset", '∅'), ("forall", '∀'), ("exists", '∃'), ("prime", '′'), ("otimes", '⊗'),
    ("oplus", '⊕'), ("langle", '⟨'), ("rangle", '⟩'), ("degree", '°'), ("{", '{'), ("}", '}'),
    ("%", '%'), ("$", '$'), ("&", '&'), ("#", '#'), ("_", '_'), ("|", '‖'),
    ("dagger", '†'),
];

/// Set upright as their name.
#[rustfmt::skip]
const FUNKTIONEN: &[&str] = &[
    "sin", "cos", "tan", "cot", "sinh", "cosh", "tanh", "arcsin", "arccos", "arctan", "exp", "ln",
    "log", "lim", "det", "tr", "max", "min", "sup", "inf", "arg", "Re", "Im", "dim", "ker",
];

/// Get a space around them.
const RELATIONEN: &str = "=<>≤≥≠≈≡∝∼→←↔⇒⇐⇔∈∉⊂⊆+−±×⋅";

/// Accents: the glyph, its font, size and rise (em).
fn akzent(name: &str) -> Option<(char, Schrift, f32, f32)> {
    Some(match name {
        "bar" | "overline" => ('¯', Schrift::Normal, 1.0, 0.05),
        "hat" | "widehat" => ('ˆ', Schrift::Normal, 1.0, 0.05),
        "tilde" | "widetilde" => ('˜', Schrift::Normal, 1.0, 0.05),
        "ddot" => ('¨', Schrift::Normal, 1.0, 0.05),
        "dot" => ('.', Schrift::Normal, 1.0, 0.5),
        "vec" => ('→', Schrift::Symbol, 0.5, 0.65),
        _ => return None,
    })
}

/// A capital, a digit or a letter with an ascender: an accent goes higher over it.
fn hoch_gebaut(z: &Zeichen) -> bool {
    match z.schrift {
        Schrift::Symbol => z.byte.is_ascii_uppercase() || z.byte == 0xB6,
        _ => z.byte.is_ascii_uppercase() || z.byte.is_ascii_digit() || b"bdfhklt".contains(&z.byte),
    }
}

/// Widths of the base fonts from their Adobe metrics (thousandths of an em), bytes 32 to 255 in
/// WinAnsi, Symbol in its own encoding; 0 where a font has no glyph.
#[rustfmt::skip]
const NORMAL: [u16; 224] = [
    250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
    921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
    556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
    333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
    500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541, 350,
    500, 350, 333, 500, 444, 1000, 500, 500, 333, 1000, 556, 333, 889, 350, 611, 350,
    350, 333, 333, 444, 444, 350, 500, 1000, 333, 980, 389, 333, 722, 350, 444, 722,
    250, 333, 500, 500, 500, 500, 200, 500, 333, 760, 276, 500, 564, 333, 760, 333,
    400, 564, 300, 300, 333, 500, 453, 250, 333, 300, 310, 500, 750, 750, 750, 444,
    722, 722, 722, 722, 722, 722, 889, 667, 611, 611, 611, 611, 333, 333, 333, 333,
    722, 722, 722, 722, 722, 722, 722, 564, 722, 722, 722, 722, 722, 722, 556, 500,
    444, 444, 444, 444, 444, 444, 667, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 500, 500, 500, 500, 500, 500, 564, 500, 500, 500, 500, 500, 500, 500, 500,
];
#[rustfmt::skip]
const FETT: [u16; 224] = [
    250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
    930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
    611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500,
    333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
    556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520, 350,
    500, 350, 333, 500, 500, 1000, 500, 500, 333, 1000, 556, 333, 1000, 350, 667, 350,
    350, 333, 333, 500, 500, 350, 500, 1000, 333, 1000, 389, 333, 722, 350, 444, 722,
    250, 333, 500, 500, 500, 500, 220, 500, 333, 747, 300, 500, 570, 333, 747, 333,
    400, 570, 300, 300, 333, 556, 540, 250, 333, 300, 330, 500, 750, 750, 750, 500,
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 389, 389, 389, 389,
    722, 722, 778, 778, 778, 778, 778, 570, 778, 722, 722, 722, 722, 722, 611, 556,
    500, 500, 500, 500, 500, 500, 722, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 556, 500, 500, 500, 500, 500, 570, 500, 556, 556, 556, 556, 500, 556, 500,
];
#[rustfmt::skip]
const KURSIV: [u16; 224] = [
    250, 333, 420, 500, 500, 833, 778, 214, 333, 333, 500, 675, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 675, 675, 675, 500,
    920, 611, 611, 667, 722, 611, 611, 722, 722, 333, 444, 667, 556, 833, 667, 722,
    611, 722, 611, 500, 556, 722, 611, 833, 611, 556, 556, 389, 278, 389, 422, 500,
    333, 500, 500, 444, 500, 444, 278, 500, 500, 278, 278, 444, 278, 722, 500, 500,
    500, 500, 389, 389, 278, 500, 444, 667, 444, 444, 389, 400, 275, 400, 541, 350,
    500, 350, 333, 500, 556, 889, 500, 500, 333, 1000, 500, 333, 944, 350, 556, 350,
    350, 333, 333, 556, 556, 350, 500, 889, 333, 980, 389, 333, 667, 350, 389, 556,
    250, 389, 500, 500, 500, 500, 275, 500, 333, 760, 276, 500, 675, 333, 760, 333,
    400, 675, 300, 300, 333, 500, 523, 250, 333, 300, 310, 500, 750, 750, 750, 500,
    611, 611, 611, 611, 611, 611, 889, 667, 611, 611, 611, 611, 333, 333, 333, 333,
    722, 667, 722, 722, 722, 722, 722, 675, 722, 722, 722, 722, 722, 556, 611, 500,
    500, 500, 500, 500, 500, 500, 667, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 500, 500, 500, 500, 500, 500, 675, 500, 500, 500, 500, 500, 444, 500, 444,
];
#[rustfmt::skip]
const SYMBOL_WEITE: [u16; 224] = [
    250, 333, 713, 500, 549, 833, 778, 439, 333, 333, 500, 549, 250, 549, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 549, 549, 549, 444,
    549, 722, 667, 722, 612, 611, 763, 603, 722, 333, 631, 722, 686, 889, 722, 722,
    768, 741, 556, 592, 611, 690, 439, 768, 645, 795, 611, 333, 863, 333, 658, 500,
    500, 631, 549, 549, 494, 439, 521, 411, 603, 329, 603, 549, 549, 576, 521, 549,
    549, 521, 549, 603, 439, 576, 713, 686, 493, 686, 494, 480, 200, 480, 549, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    750, 620, 247, 549, 167, 713, 500, 753, 753, 753, 753, 1042, 987, 603, 987, 603,
    400, 549, 411, 549, 549, 713, 494, 460, 549, 549, 549, 549, 1000, 603, 1000, 658,
    823, 686, 795, 987, 768, 768, 823, 768, 768, 713, 713, 713, 713, 713, 713, 713,
    768, 713, 790, 790, 890, 823, 549, 250, 713, 603, 603, 1042, 987, 603, 987, 603,
    494, 329, 790, 790, 786, 713, 384, 384, 384, 384, 384, 384, 494, 494, 494, 494,
    0, 329, 274, 686, 686, 686, 384, 384, 384, 384, 384, 384, 494, 494, 494, 0,
];

/// The width of `z` in em of the line.
fn weite(z: &Zeichen) -> f32 {
    let tafel = match z.schrift {
        Schrift::Normal => &NORMAL,
        Schrift::Fett => &FETT,
        Schrift::Kursiv => &KURSIV,
        Schrift::Symbol => &SYMBOL_WEITE,
    };
    let tausendstel = (z.byte as usize).checked_sub(32).map_or(0, |i| tafel[i]);
    z.groesse * f32::from(tausendstel) / 1000.0
}

/// The byte of `c` in WinAnsi (Times), else in Symbol.
fn kodiert(c: char) -> Option<(bool, u8)> {
    #[rustfmt::skip]
    const WIN: &[(char, u8)] = &[
        ('€', 0x80), ('‚', 0x82), ('„', 0x84), ('…', 0x85), ('ˆ', 0x88), ('‘', 0x91), ('’', 0x92),
        ('“', 0x93), ('”', 0x94), ('•', 0x95), ('–', 0x96), ('—', 0x97), ('˜', 0x98), ('†', 0x86),
        // The minus as Times' en dash: readers without Symbol set its minus off its place.
        ('−', 0x96),
    ];
    let n = c as u32;
    if (0x20..0x7F).contains(&n) || (0xA0..=0xFF).contains(&n) {
        return Some((true, n as u8));
    }
    if let Some(&(_, b)) = WIN.iter().find(|(z, _)| *z == c) {
        return Some((true, b));
    }
    SYMBOL
        .iter()
        .find(|(z, _)| *z == c)
        .map(|&(_, b)| (false, b))
}

fn zeichen(c: char, text: Schrift) -> Zeichen {
    let (schrift, byte) = match kodiert(c) {
        Some((true, b)) => (text, b),
        Some((false, b)) => (Schrift::Symbol, b),
        None => (text, b'?'),
    };
    Zeichen {
        schrift,
        byte,
        groesse: 1.0,
        x: 0.0,
        hoch: 0.0,
    }
}

/// Reads one formula (the inside of `$…$`).
struct Formel<'a> {
    rest: std::iter::Peekable<std::str::Chars<'a>>,
    /// Inside `\mathbf{…}`: letters and text bold, spaced by the bold font.
    fett: bool,
}

impl Formel<'_> {
    fn g(&self, c: char, schrift: Schrift) -> Satz {
        let fett = self.fett && matches!(schrift, Schrift::Normal | Schrift::Kursiv);
        Satz::glyphe(c, if fett { Schrift::Fett } else { schrift })
    }

    fn text(&self, s: &str) -> Satz {
        let mut out = Satz::default();
        for c in s.chars() {
            out.an(self.g(c, Schrift::Normal));
        }
        out
    }

    fn leer(&mut self) {
        while self.rest.next_if(|c| c.is_whitespace()).is_some() {}
    }

    /// Up to the closing `}` (eaten) or the end.
    fn folge(&mut self) -> Satz {
        let mut out = Satz::default();
        // The index just set: `^` or `_`, where its glyphs, bars and rings start, its x and width.
        let mut index: Option<(char, [usize; 3], f32, f32)> = None;
        loop {
            self.leer();
            let Some(c) = self.rest.next() else {
                return out;
            };
            let neu = match c {
                '}' => return out,
                '{' => self.folge(),
                '^' | '_' => {
                    let arg = self.argument().klein(INDEX);
                    let mut hoch = if c == '^' { HOCH } else { TIEF };
                    let b = arg.breite;
                    let ab = [out.zeichen.len(), out.striche.len(), out.ringe.len()];
                    match index.take() {
                        // Sub- and superscript of one thing stand one over the other
                        // (`\int_a^b`, `x_i^2`), the subscript a little lower.
                        Some((vor, von, x, breite)) if vor != c => {
                            if c == '_' {
                                hoch += STAPEL;
                            } else {
                                out.zeichen[von[0]..]
                                    .iter_mut()
                                    .for_each(|z| z.hoch += STAPEL);
                                out.striche[von[1]..]
                                    .iter_mut()
                                    .for_each(|s| s[1] += STAPEL);
                                out.ringe[von[2]..].iter_mut().for_each(|r| r[1] += STAPEL);
                            }
                            out.lege(arg, x, hoch);
                            out.breite = x + breite.max(b);
                        }
                        _ => {
                            index = Some((c, ab, out.breite, b));
                            out.lege(arg, out.breite, hoch);
                            out.breite += b;
                        }
                    }
                    continue;
                }
                '\\' => self.befehl(),
                '\'' => self.g('′', Schrift::Normal),
                '-' => self.g('−', Schrift::Normal),
                '~' => self.g(' ', Schrift::Normal),
                c if c.is_alphabetic() => self.g(c, Schrift::Kursiv),
                c => self.g(c, Schrift::Normal),
            };
            index = None;
            // A relation or operator stands between spaces, except at the start or after another
            // (`-x`, `= -x`).
            let ist_rel = neu.zeichen.len() == 1
                && neu.striche.is_empty()
                && neu.zeichen[0].groesse == 1.0
                && RELATIONEN
                    .chars()
                    .map(|r| zeichen(r, Schrift::Normal))
                    .any(|r| (r.schrift, r.byte) == (neu.zeichen[0].schrift, neu.zeichen[0].byte));
            if ist_rel && out.zeichen.last().is_some_and(|z| z.byte != b' ') {
                out.an(self.g(' ', Schrift::Normal));
                out.an(neu);
                out.an(self.g(' ', Schrift::Normal));
            } else {
                out.an(neu);
            }
        }
    }

    /// One argument: a group, a command or one character.
    fn argument(&mut self) -> Satz {
        self.leer();
        match self.rest.next() {
            Some('{') => self.folge(),
            Some('\\') => self.befehl(),
            Some(c) if c.is_alphabetic() => self.g(c, Schrift::Kursiv),
            Some(c) => self.g(c, Schrift::Normal),
            None => Satz::default(),
        }
    }

    /// The text of a group as it stands, spaces and all (`\text{…}`).
    fn roh(&mut self) -> String {
        self.leer();
        if self.rest.next_if_eq(&'{').is_none() {
            return self.rest.next().map(String::from).unwrap_or_default();
        }
        let (mut s, mut tiefe) = (String::new(), 1);
        for c in self.rest.by_ref() {
            match c {
                '{' => tiefe += 1,
                '}' => tiefe -= 1,
                _ => {}
            }
            if tiefe == 0 {
                break;
            }
            s.push(c);
        }
        s
    }

    /// Wrapped in parentheses when it is more than one glyph (`\sqrt{a+b}` as `√(a+b)`).
    fn geklammert(&self, z: Satz) -> Satz {
        if z.zeichen.len() <= 1 && z.striche.is_empty() {
            return z;
        }
        let mut out = self.g('(', Schrift::Normal);
        out.an(z);
        out.an(self.g(')', Schrift::Normal));
        out
    }

    fn befehl(&mut self) -> Satz {
        let mut name = String::new();
        while let Some(c) = self.rest.next_if(|c| c.is_ascii_alphabetic()) {
            name.push(c);
        }
        if name.is_empty() {
            name = self.rest.next().map(String::from).unwrap_or_default();
        }
        if let Some(&(_, c)) = BEFEHLE.iter().find(|(n, _)| *n == name) {
            return self.g(c, Schrift::Normal);
        }
        if FUNKTIONEN.contains(&name.as_str()) {
            return self.text(&name);
        }
        if let Some((c, schrift, groesse, hoch)) = akzent(&name) {
            let mut out = self.argument();
            let akz = Satz::glyphe(c, schrift).klein(groesse);
            // Over the middle of its letter, leaning with an italic one, higher over a capital.
            let kursiv = out.zeichen.iter().any(|z| z.schrift == Schrift::Kursiv);
            let x = (out.breite - akz.breite) / 2.0 + if kursiv { SCHIEF } else { 0.0 };
            let gross = if out.zeichen.iter().any(hoch_gebaut) {
                GROSS
            } else {
                0.0
            };
            out.lege(akz, x, hoch + gross);
            return out;
        }
        match name.as_str() {
            // ħ: the bar laid over the stem of an italic h.
            "hbar" => {
                let mut out = self.g('¯', Schrift::Normal);
                out.zeichen[0].hoch = -0.08;
                out.breite = 0.0;
                out.an(self.g('h', Schrift::Kursiv));
                out
            }
            // Symbol has no ∮: its integral with a ring drawn around the middle.
            "int" | "oint" => {
                let mut out = self.g('∫', Schrift::Normal);
                out.breite += NACH_INTEGRAL;
                if name == "oint" {
                    out.ringe.push(RING);
                }
                out
            }
            "frac" | "dfrac" | "tfrac" => {
                let zaehler = self.argument().klein(BRUCH);
                let nenner = self.argument().klein(BRUCH);
                let innen = zaehler.breite.max(nenner.breite);
                let mut out = Satz {
                    breite: innen + 2.0 * LUFT,
                    striche: vec![[LUFT / 2.0, ACHSE, innen + LUFT, DICKE]],
                    ..Satz::default()
                };
                let hoch = (ACHSE + DICKE + LUFT - zaehler.unten()).max(ZAEHLER);
                let tief = (ACHSE - LUFT - nenner.oben()).min(NENNER);
                let x = LUFT + (innen - zaehler.breite) / 2.0;
                out.lege(zaehler, x, hoch);
                let x = LUFT + (innen - nenner.breite) / 2.0;
                out.lege(nenner, x, tief);
                out
            }
            "sqrt" => {
                // shortcut: the degree of `\sqrt[n]{x}` is dropped; set it when a solution needs it.
                if self.rest.next_if_eq(&'[').is_some() {
                    for c in self.rest.by_ref() {
                        if c == ']' {
                            break;
                        }
                    }
                }
                let mut out = self.g('√', Schrift::Normal);
                let arg = self.argument();
                out.an(self.geklammert(arg));
                out
            }
            "text" | "textrm" | "mathrm" | "operatorname" | "rm" | "mbox" => {
                let roh = self.roh();
                self.text(&roh)
            }
            "mathbf" | "boldsymbol" | "bm" | "textbf" => {
                let war = std::mem::replace(&mut self.fett, true);
                let out = self.argument();
                self.fett = war;
                out
            }
            "mathit" | "mathcal" | "mathbb" | "mathscr" | "mathsf" | "mathtt" => self.argument(),
            "left" | "right" | "big" | "Big" | "bigg" | "Bigg" | "bigl" | "bigr" | "Bigl"
            | "Bigr" | "displaystyle" | "limits" | "nolimits" => {
                self.leer();
                if matches!(name.as_str(), "left" | "right") {
                    self.rest.next_if_eq(&'.');
                }
                Satz::default()
            }
            "," | ":" | ";" | " " | "\\" => self.text(" "),
            "quad" => self.text("  "),
            "qquad" => self.text("    "),
            "!" => Satz::default(),
            // Unknown: its name, so nothing of the formula is lost.
            _ => self.text(&name),
        }
    }
}

/// A formula as glyphs.
fn formel(latex: &str) -> Satz {
    Formel {
        rest: latex.chars().peekable(),
        fett: false,
    }
    .folge()
}

/// A line of the Markdown, in pieces a line may break between: words of the text, formulas whole.
fn stuecke(zeile: &str, fett: bool) -> Vec<Satz> {
    let mut out = Vec::new();
    let mut fett = fett;
    for (i, teil) in zeile.split('$').enumerate() {
        if i % 2 == 1 {
            out.push(formel(teil));
            continue;
        }
        for (j, t) in teil.split("**").enumerate() {
            if j > 0 {
                fett = !fett;
            }
            let schrift = if fett { Schrift::Fett } else { Schrift::Normal };
            for wort in t.split_inclusive(' ') {
                out.push(Satz::text(wort, schrift));
            }
        }
    }
    out
}

/// One line at `(x, y)`: each run of glyphs the reader spaces as we did in one string, at its
/// place; then the bars and rings.
fn setze(ops: &mut Vec<Operation>, s: &Satz, groesse: f32, x: f32, y: f32) {
    ops.push(Operation::new("BT", vec![]));
    let mut i = 0;
    while i < s.zeichen.len() {
        let z = s.zeichen[i];
        let mut j = i;
        while let Some(n) = s.zeichen.get(j + 1) {
            let v = s.zeichen[j];
            if (n.schrift, n.groesse, n.hoch) != (z.schrift, z.groesse, z.hoch)
                || (v.x + weite(&v) - n.x).abs() > 1e-4
            {
                break;
            }
            j += 1;
        }
        let tf = vec![z.schrift.name().into(), (z.groesse * groesse).into()];
        ops.push(Operation::new("Tf", tf));
        let (zx, zy) = (x + z.x * groesse, y + z.hoch * groesse);
        let tm = vec![1.into(), 0.into(), 0.into(), 1.into(), zx.into(), zy.into()];
        ops.push(Operation::new("Tm", tm));
        let bytes: Vec<u8> = s.zeichen[i..=j].iter().map(|z| z.byte).collect();
        ops.push(Operation::new("Tj", vec![Object::string_literal(bytes)]));
        i = j + 1;
    }
    ops.push(Operation::new("ET", vec![]));
    let punkt = |op: &str, p: &[f32]| {
        let p = p.iter().enumerate();
        let p = p.map(|(i, v)| (if i % 2 == 0 { x } else { y } + v * groesse).into());
        Operation::new(op, p.collect())
    };
    for &[sx, sy, l, d] in &s.striche {
        ops.push(Operation::new("w", vec![(d * groesse).into()]));
        ops.push(punkt("m", &[sx, sy + d / 2.0]));
        ops.push(punkt("l", &[sx + l, sy + d / 2.0]));
        ops.push(Operation::new("S", vec![]));
    }
    for &[mx, my, r] in &s.ringe {
        // A circle as four Bézier quarters.
        let k = 0.5523 * r;
        ops.push(Operation::new("w", vec![(DICKE * groesse).into()]));
        ops.push(punkt("m", &[mx + r, my]));
        ops.push(punkt("c", &[mx + r, my + k, mx + k, my + r, mx, my + r]));
        ops.push(punkt("c", &[mx - k, my + r, mx - r, my + k, mx - r, my]));
        ops.push(punkt("c", &[mx - r, my - k, mx - k, my - r, mx, my - r]));
        ops.push(punkt("c", &[mx + k, my - r, mx + r, my - k, mx + r, my]));
        ops.push(Operation::new("S", vec![]));
    }
}

/// The Markdown of a clean solution as a PDF: `# ` the title, `**…**` bold, `$…$` a formula.
pub(super) fn aus_markdown(md: &str) -> Result<Vec<u8>> {
    let mut seiten: Vec<Vec<Operation>> = vec![Vec::new()];
    let mut y = HOEHE - RAND;
    for zeile in md.lines() {
        let (zeile, groesse, fett) = match zeile.strip_prefix("# ") {
            Some(t) => (t, TITEL, true),
            None => (zeile, GROESSE, false),
        };
        if zeile.trim().is_empty() {
            y -= GROESSE * ZEILE / 2.0;
            continue;
        }
        let mut reihen = vec![Satz::default()];
        for s in stuecke(zeile, fett) {
            let reihe = reihen.last_mut().expect("never empty");
            if !reihe.zeichen.is_empty()
                && (reihe.breite + s.breite) * groesse > BREITE - 2.0 * RAND
            {
                reihen.push(s);
            } else {
                reihe.an(s);
            }
        }
        for reihe in reihen {
            // A fraction or a high index takes more room above and below.
            let oben = (reihe.oben() - OBEN_FREI).max(0.0) * groesse;
            let unten = (-reihe.unten() - UNTEN_FREI).max(0.0) * groesse;
            y -= groesse * ZEILE + oben;
            if y - unten < RAND {
                seiten.push(Vec::new());
                y = HOEHE - RAND - groesse * ZEILE - oben;
            }
            let ops = seiten.last_mut().expect("never empty");
            setze(ops, &reihe, groesse, RAND, y);
            y -= unten;
        }
    }

    let mut doc = Document::with_version("1.5");
    let baum = doc.new_object_id();
    let mut fonts = lopdf::Dictionary::new();
    for (name, basis) in [
        ("F1", "Times-Roman"),
        ("F2", "Times-Bold"),
        ("F3", "Times-Italic"),
        ("F4", "Symbol"),
    ] {
        let mut f = dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => basis };
        if basis != "Symbol" {
            f.set("Encoding", "WinAnsiEncoding");
        }
        fonts.set(name, doc.add_object(f));
    }
    let mittel = doc.add_object(dictionary! { "Font" => fonts });
    let mut kinder = Vec::new();
    for operations in seiten {
        let inhalt = Content { operations }
            .encode()
            .map_err(|e| Error::Rejected(format!("PDF nicht gesetzt: {e}")))?;
        let strom = doc.add_object(Stream::new(dictionary! {}, inhalt));
        kinder.push(Object::from(doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => baum, "Contents" => strom,
        })));
    }
    let anzahl = kinder.len() as i64;
    doc.objects.insert(
        baum,
        dictionary! {
            "Type" => "Pages", "Kids" => kinder, "Count" => anzahl, "Resources" => mittel,
            "MediaBox" => vec![0.into(), 0.into(), BREITE.into(), HOEHE.into()],
        }
        .into(),
    );
    let katalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => baum });
    doc.trailer.set("Root", katalog);
    doc.compress();
    let mut bytes = Vec::new();
    doc.save_to(&mut bytes)
        .map_err(|e| Error::Rejected(format!("PDF nicht gesetzt: {e}")))?;
    Ok(bytes)
}

/// Most pages of a PDF from pictures, bytes of one page, and pixel bounds against JPEG bombs.
const MAX_SEITEN: usize = 20;
const MAX_BILD: usize = 8 * 1024 * 1024;
const MAX_BILD_KANTE: u32 = 8192;
const MAX_BILD_PIXEL: u64 = 32_000_000;
const MAX_BILD_SPEICHER: u64 = 128 * 1024 * 1024;

/// Reads `(width, height, components)` from the first JPEG Start-of-Frame marker without decoding
/// pixel data, so oversized dimensions and CMYK (4-channel) JPEGs can be rejected up front.
fn jpeg_sof_info(bytes: &[u8]) -> Option<(u32, u32, u8)> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2;
    while i < bytes.len() {
        if bytes[i] != 0xFF {
            return None;
        }
        while i < bytes.len() && bytes[i] == 0xFF {
            i += 1;
        }
        if i >= bytes.len() {
            return None;
        }
        let marker = bytes[i];
        i += 1;
        if matches!(marker, 0xD9 | 0xDA) {
            return None;
        }
        if matches!(marker, 0x00 | 0x01 | 0xD0..=0xD8) {
            continue;
        }
        if i + 2 > bytes.len() {
            return None;
        }
        let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if seg_len < 2 || i + seg_len > bytes.len() {
            return None;
        }
        if matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) {
            if seg_len < 8 {
                return None;
            }
            let h = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
            let b = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            let kanaele = bytes[i + 7];
            return Some((b, h, kanaele));
        }
        i += seg_len;
    }
    None
}

/// A PDF with one A4 page per JPEG (0.8.21, A1b): each picture over the whole width of its page,
/// from the top, its height by its own proportions. The app lays the pages out, so formulas, colours
/// and the marks look as on the screen; the JPEG goes in as it is (DCTDecode), not decoded again.
pub fn aus_jpeg_seiten(seiten: &[Vec<u8>]) -> Result<Vec<u8>> {
    let nein = |g: String| Error::Rejected(format!("PDF abgelehnt: {g}"));
    if seiten.is_empty() || seiten.len() > MAX_SEITEN {
        return Err(nein(format!(
            "1 bis {MAX_SEITEN} Seiten, nicht {}.",
            seiten.len()
        )));
    }
    let mut doc = Document::with_version("1.5");
    let baum = doc.new_object_id();
    let mut kinder = Vec::new();
    for (i, jpeg) in seiten.iter().enumerate() {
        let nr = i + 1;
        if jpeg.len() > MAX_BILD {
            return Err(nein(format!("Seite {nr} ist größer als 8 MB.")));
        }
        let (b, h, kanaele) =
            jpeg_sof_info(jpeg).ok_or_else(|| nein(format!("Seite {nr} ist kein JPEG.")))?;
        if b == 0 || h == 0 {
            return Err(nein(format!("Seite {nr} hat ungültige Maße ({b}×{h}).")));
        }
        if b > MAX_BILD_KANTE
            || h > MAX_BILD_KANTE
            || u64::from(b).saturating_mul(u64::from(h)) > MAX_BILD_PIXEL
        {
            return Err(nein(format!(
                "Seite {nr} ist zu groß ({b}×{h}, maximal {MAX_BILD_KANTE} px Kante und {MAX_BILD_PIXEL} Pixel)."
            )));
        }
        let farbraum = match kanaele {
            1 => "DeviceGray",
            3 => "DeviceRGB",
            4 => {
                return Err(nein(format!(
                    "Seite {nr}: CMYK-JPEG wird nicht unterstützt."
                )))
            }
            n => {
                return Err(nein(format!(
                    "Seite {nr}: nicht unterstützter JPEG-Farbraum ({n} Kanäle)."
                )))
            }
        };
        let mut leser =
            image::ImageReader::with_format(std::io::Cursor::new(jpeg), image::ImageFormat::Jpeg);
        let mut grenzen = image::Limits::default();
        grenzen.max_image_width = Some(MAX_BILD_KANTE);
        grenzen.max_image_height = Some(MAX_BILD_KANTE);
        grenzen.max_alloc = Some(MAX_BILD_SPEICHER);
        leser.limits(grenzen);
        let bild = leser
            .decode()
            .map_err(|e| nein(format!("Seite {nr} ist kein JPEG: {e}")))?;
        let (b, h) = (bild.width(), bild.height());
        let xobjekt = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image", "Width" => b as i64, "Height" => h as i64,
                "ColorSpace" => farbraum, "BitsPerComponent" => 8, "Filter" => "DCTDecode",
            },
            jpeg.clone(),
        ).with_compression(false));
        let hoch = BREITE * h as f32 / b as f32;
        let ops = vec![
            Operation::new("q", vec![]),
            Operation::new(
                "cm",
                vec![
                    BREITE.into(),
                    0.into(),
                    0.into(),
                    hoch.into(),
                    0.into(),
                    (HOEHE - hoch).into(),
                ],
            ),
            Operation::new("Do", vec!["B".into()]),
            Operation::new("Q", vec![]),
        ];
        let inhalt = Content { operations: ops }
            .encode()
            .map_err(|e| nein(format!("Seite {nr}: {e}")))?;
        let strom = doc.add_object(Stream::new(dictionary! {}, inhalt));
        let mittel = dictionary! { "XObject" => dictionary! { "B" => xobjekt } };
        kinder.push(Object::from(doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => baum, "Contents" => strom, "Resources" => mittel,
        })));
    }
    let anzahl = kinder.len() as i64;
    doc.objects.insert(
        baum,
        dictionary! {
            "Type" => "Pages", "Kids" => kinder, "Count" => anzahl,
            "MediaBox" => vec![0.into(), 0.into(), BREITE.into(), HOEHE.into()],
        }
        .into(),
    );
    let katalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => baum });
    doc.trailer.set("Root", katalog);
    let mut bytes = Vec::new();
    doc.save_to(&mut bytes)
        .map_err(|e| nein(format!("nicht gesetzt: {e}")))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(s: &Satz) -> Vec<(Schrift, u8)> {
        s.zeichen.iter().map(|z| (z.schrift, z.byte)).collect()
    }

    fn als_text(s: &Satz) -> String {
        s.zeichen.iter().map(|z| z.byte as char).collect()
    }

    #[test]
    fn a_formula_is_set_in_italics_symbols_and_indices() {
        let s = formel("\\partial_T F");
        let z = &s.zeichen;
        assert_eq!(
            bytes(&s),
            [
                (Schrift::Symbol, 0xB6),
                (Schrift::Kursiv, b'T'),
                (Schrift::Kursiv, b'F')
            ]
        );
        assert_eq!((z[1].groesse, z[1].hoch), (INDEX, TIEF));
        assert_eq!((z[0].groesse, z[2].hoch), (1.0, 0.0));
        // Each glyph stands after the one before, by the width of the font.
        assert!((z[1].x - 0.494).abs() < 1e-3, "{z:?}");
        assert!((z[2].x - z[1].x - INDEX * 0.556).abs() < 1e-3, "{z:?}");

        // Relations get spaces, a leading minus none; `\,` is a space; `\sin` upright.
        let s = formel("-S\\,dT = \\sin x");
        assert_eq!(
            bytes(&s),
            [
                (Schrift::Normal, 0x96),
                (Schrift::Kursiv, b'S'),
                (Schrift::Normal, b' '),
                (Schrift::Kursiv, b'd'),
                (Schrift::Kursiv, b'T'),
                (Schrift::Normal, b' '),
                (Schrift::Normal, b'='),
                (Schrift::Normal, b' '),
                (Schrift::Normal, b's'),
                (Schrift::Normal, b'i'),
                (Schrift::Normal, b'n'),
                (Schrift::Kursiv, b'x'),
            ]
        );
        // `\dagger` is WinAnsi's †; a minus after a relation keeps no space.
        assert_eq!(als_text(&formel("a^\\dagger")), "a\u{86}");
        assert_eq!(als_text(&formel("a=-b")), "a = \u{96}b");
        let s = formel("e^{x^2}");
        assert_eq!(s.zeichen[2].groesse, INDEX * INDEX);
        assert!(s.zeichen[2].hoch > s.zeichen[1].hoch);
        let s = formel("\\hbar\\omega");
        assert_eq!(
            bytes(&s)[1..],
            [(Schrift::Kursiv, b'h'), (Schrift::Symbol, 0x77)]
        );
        assert_eq!(s.zeichen[0].x, s.zeichen[1].x);
        // Unknown commands keep their name, text keeps its spaces and umlauts.
        assert_eq!(
            als_text(&formel("\\foo \\text{für alle}")),
            "foof\u{fc}r alle"
        );
        // Bold letters are spaced by the bold font.
        let s = formel("\\mathbf{m}x");
        assert!((s.zeichen[1].x - 0.833).abs() < 1e-3, "{s:?}");
    }

    /// K5f (Nachtest Z2): a fraction is numerator over denominator with a bar, not `(a/b)`.
    #[test]
    fn a_fraction_stands_over_its_bar() {
        let s = formel("-\\frac{\\hbar^2}{2m}\\frac{\\partial^2\\psi}{\\partial x^2}");
        assert!(!als_text(&s).contains(['/', '(', ')']), "{s:?}");
        assert_eq!(s.striche.len(), 2);
        let [x, y, l, _] = s.striche[0];
        let ueber = |z: &Zeichen| z.x >= x && z.x < x + l;
        let (zaehler, nenner): (Vec<&Zeichen>, Vec<&Zeichen>) = s
            .zeichen
            .iter()
            .filter(|z| ueber(z))
            .partition(|z| z.hoch > y);
        assert_eq!(zaehler.len(), 3, "ħ²: {zaehler:?}");
        assert_eq!(nenner.len(), 2, "2m: {nenner:?}");
        assert!(nenner.iter().all(|z| z.hoch + OBERLAENGE * z.groesse < y));
        assert!(zaehler.iter().all(|z| z.hoch - UNTERLAENGE * z.groesse > y));
        // The second fraction starts after the first.
        assert!(s.striche[1][0] >= x + l);
        assert!((s.breite - (s.striche[1][0] + s.striche[1][2])).abs() < 0.2);
    }

    /// K5f: `\oint` is an integral with its ring, `\hat` sits over its letter, the limits of an
    /// integral one over the other.
    #[test]
    fn ring_hat_and_limits_stand_where_they_belong() {
        let s = formel("\\oint");
        assert_eq!(bytes(&s), [(Schrift::Symbol, 0xF2)]);
        assert_eq!(s.ringe.len(), 1);

        let s = formel("\\hat H");
        let (h, dach) = (s.zeichen[0], s.zeichen[1]);
        assert_eq!((h.byte, dach.byte), (b'H', 0x88));
        let mitte = |z: &Zeichen| z.x + weite(z) / 2.0;
        assert!((mitte(&dach) - mitte(&h)).abs() < 0.15, "{s:?}");
        assert!(dach.hoch > formel("\\hat x").zeichen[1].hoch);
        assert!((s.breite - weite(&h)).abs() < 1e-4);

        let s = formel("\\int_a^b f");
        let (a, b, f) = (s.zeichen[1], s.zeichen[2], s.zeichen[3]);
        assert_eq!((a.byte, b.byte), (b'a', b'b'));
        assert_eq!(a.x, b.x);
        assert!(b.hoch - a.hoch > INDEX * OBERLAENGE, "{s:?}");
        assert!(f.x >= a.x + weite(&a).max(weite(&b)));

        // A fraction or ring in a stacked subscript moves with its glyphs (`\int_{\frac{a}{b}}^c`).
        let s = formel("\\int_{\\frac{a}{b}}^c");
        let [_, y, _, d] = s.striche[0];
        let (zaehler, nenner) = (s.zeichen[1], s.zeichen[2]);
        assert!(
            zaehler.hoch - UNTERLAENGE * zaehler.groesse > y + d,
            "{s:?}"
        );
        assert!(nenner.hoch + OBERLAENGE * nenner.groesse < y, "{s:?}");
        let anders = formel("\\int^c_{\\frac{a}{b}}");
        assert!((s.striche[0][1] - anders.striche[0][1]).abs() < 1e-5);
        assert!(
            (formel("x_{\\oint}^c").ringe[0][1] - formel("x^c_{\\oint}").ringe[0][1]).abs() < 1e-5
        );
    }

    /// Test point 30: the PDF holds what the Markdown holds, readable as text.
    #[test]
    fn jpeg_pages_become_a4_pages_with_the_picture_as_it_is() {
        let jpeg = |b: u32, h: u32| {
            let mut aus = std::io::Cursor::new(Vec::new());
            image::RgbImage::from_pixel(b, h, image::Rgb([200, 30, 30]))
                .write_to(&mut aus, image::ImageFormat::Jpeg)
                .unwrap();
            aus.into_inner()
        };
        let seiten = [jpeg(210, 297), jpeg(210, 297)];
        let pdf = aus_jpeg_seiten(&seiten).unwrap();
        let doc = Document::load_mem(&pdf).unwrap();
        assert_eq!(doc.get_pages().len(), 2);
        let seite = doc.get_pages()[&2];
        // A4, the picture over the whole width, its bytes unchanged (no second JPEG loss).
        let (mittel, _) = doc.get_page_resources(seite).unwrap();
        let bild = mittel
            .unwrap()
            .get(b"XObject")
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"B")
            .unwrap();
        let bild = doc
            .get_object(bild.as_reference().unwrap())
            .unwrap()
            .as_stream()
            .unwrap();
        assert_eq!(bild.content, seiten[1]);
        assert_eq!(
            bild.dict.get(b"Filter").unwrap().as_name().unwrap(),
            b"DCTDecode"
        );
        let ops = Content::decode(&doc.get_page_content(seite)).unwrap();
        let cm = ops.operations.iter().find(|o| o.operator == "cm").unwrap();
        assert_eq!(cm.operands[0].as_float().unwrap(), BREITE);
        // Nothing that is no JPEG, no empty PDF.
        assert!(aus_jpeg_seiten(&[]).is_err());
        let nein = aus_jpeg_seiten(&[b"kein Bild".to_vec()])
            .unwrap_err()
            .to_string();
        assert!(nein.contains("kein JPEG"), "{nein}");
    }

    #[test]
    fn the_markdown_becomes_a_pdf_of_one_page() {
        let md = "# Aufgabe 2\n\n**Zu zeigen:** $\\partial_V S = \\partial_T p$\n\n\
                  1. Freie Energie: $dF = -S\\,dT-p\\,dV$\n\n**Ergebnis:** Maxwell-Relation\n";
        let pdf = aus_markdown(md).unwrap();
        let doc = Document::load_mem(&pdf).unwrap();
        assert_eq!(doc.get_pages().len(), 1);
        let text = doc.extract_text(&[1]).unwrap();
        for teil in [
            "Aufgabe 2",
            "Zu zeigen:",
            "Freie Energie:",
            "Ergebnis:",
            "Maxwell-Relation",
        ] {
            assert!(text.contains(teil), "{teil} fehlt in {text:?}");
        }
        // A long solution goes on to a second page and no line runs over the margin.
        let lang = (1..=60)
            .map(|i| format!("{i}. Schritt $x_{i}$\n"))
            .collect::<String>()
            + &"Wort ".repeat(60);
        let doc = Document::load_mem(&aus_markdown(&lang).unwrap()).unwrap();
        assert_eq!(doc.get_pages().len(), 2);
        assert!(doc.extract_text(&[2]).unwrap().contains("Wort"));
        // A fraction's bar is drawn as a line.
        let doc = Document::load_mem(&aus_markdown("$\\frac{a}{b}$\n").unwrap()).unwrap();
        let seite = doc.get_pages()[&1];
        let ops = Content::decode(&doc.get_page_content(seite)).unwrap();
        assert!(ops.operations.iter().any(|o| o.operator == "l"));
    }

    #[test]
    fn jpeg_pages_reject_decompression_bombs_and_cmyk_and_accept_grayscale() {
        let sof_jpeg = |b: u16, h: u16, kanaele: u8| -> Vec<u8> {
            let mut v = vec![0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08];
            v.extend_from_slice(&h.to_be_bytes());
            v.extend_from_slice(&b.to_be_bytes());
            v.push(kanaele);
            v.extend_from_slice(&[0; 3]);
            v.extend_from_slice(&[0xFF, 0xD9]);
            v
        };

        // Edge limit exceeded (decompression bomb header).
        let bomb_kante = sof_jpeg((MAX_BILD_KANTE + 1) as u16, 100, 3);
        let err = aus_jpeg_seiten(&[bomb_kante]).unwrap_err().to_string();
        assert!(err.contains("zu groß"), "{err}");

        // Each edge within MAX_BILD_KANTE, but total pixels > MAX_BILD_PIXEL (6000*6000 = 36M > 32M).
        let bomb_pixel = sof_jpeg(6000, 6000, 3);
        let err = aus_jpeg_seiten(&[bomb_pixel]).unwrap_err().to_string();
        assert!(err.contains("zu groß"), "{err}");

        // Zero dimensions rejected.
        let null_mass = sof_jpeg(0, 100, 3);
        let err = aus_jpeg_seiten(&[null_mass]).unwrap_err().to_string();
        assert!(err.contains("ungültige Maße"), "{err}");

        // CMYK (4 components) rejected instead of embedding broken DeviceRGB PDF.
        let cmyk = sof_jpeg(100, 100, 4);
        let err = aus_jpeg_seiten(&[cmyk]).unwrap_err().to_string();
        assert!(err.contains("CMYK"), "{err}");

        // Valid grayscale JPEG is accepted with DeviceGray.
        let mut grau = std::io::Cursor::new(Vec::new());
        image::GrayImage::from_pixel(16, 16, image::Luma([128]))
            .write_to(&mut grau, image::ImageFormat::Jpeg)
            .unwrap();
        let pdf = aus_jpeg_seiten(&[grau.into_inner()]).unwrap();
        let doc = Document::load_mem(&pdf).unwrap();
        let seite = doc.get_pages()[&1];
        let (mittel, _) = doc.get_page_resources(seite).unwrap();
        let bild_ref = mittel
            .unwrap()
            .get(b"XObject")
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"B")
            .unwrap()
            .as_reference()
            .unwrap();
        let bild = doc.get_object(bild_ref).unwrap().as_stream().unwrap();
        assert_eq!(
            bild.dict.get(b"ColorSpace").unwrap().as_name().unwrap(),
            b"DeviceGray"
        );
    }
}
