//! Answer checker for the `frage` blocks of a lesson (`docs/FORMAT.md`, "Blöcke"
//! and "Antworten: Einheiten, Toleranz, Ausdrücke").
//!
//! - **Zahl:** number with unit, compared in SI within the tolerance.
//! - **Ausdruck:** the dimension is checked first (symbols carry units), then both
//!   expressions are evaluated at deterministic random points.
//! - **Auswahl:** the chosen option numbers must equal the correct ones as a set.
//! - **Fehlbilder:** typical wrong answers of a question, matched by the same rules
//!   as if each were the expected answer ([`pruefe_mit_fehlbildern`]).
//!
//! The result values are those of `ergebnis` in the session events
//! (`richtig`, `falsch`, `faktor_vorzeichen`, `einheit`, `unlesbar`).
//!
//! **Limits:** operators, kets, derivatives and integrals (`\hat`, `\ket`, `⟨…⟩`,
//! `\partial`, `\int` …) are not checked. Such input gives [`Ergebnis::Unlesbar`]
//! with a hint; those questions belong in a lesson as Auswahl or Selbstvergleich.
//! If the expected answer itself is broken, the result is also `Unlesbar`, with a
//! message saying so; [`pruefe_erwartet`] catches that before a lesson ships.
//!
//! The expression parser is our own (recursive descent) instead of a library: the
//! LaTeX subset, implicit multiplication and the dimension analysis all need their
//! own syntax tree anyway, and it keeps `lern-core` free of extra dependencies.

pub mod ausdruck;
mod dim;
mod einheit;
pub mod rechnen;
mod stichprobe;
pub mod symbole;
mod zahl;
mod zeichen;

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Deserializer, Serialize};

pub use dim::Dim;
pub use einheit::{parse_einheit, Einheit};

/// Longer input is not an answer but an accident (or an attack on the parser).
const MAX_EINGABE: usize = 2000;

const MEHRDEUTIG: &str = "Mehrdeutig, bitte Klammern setzen, z. B. (…)/(2π).";

/// The expected answer of a `frage`. Deserializes from the ` ```antwort ` block
/// (`art: zahl|ausdruck`, unknown fields are an error); `Auswahl` only comes from
/// the task list in Markdown, so `art: auswahl` in a block is rejected.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "art", rename_all = "snake_case", from = "AntwortBlock")]
pub enum Erwartet {
    Zahl {
        wert: f64,
        einheit: String,
        /// `"2%"` relative, a plain number absolute in the unit of `wert`;
        /// `None` means 1 %.
        #[serde(skip_serializing_if = "Option::is_none")]
        toleranz: Option<String>,
    },
    Ausdruck {
        ausdruck: String,
        /// Symbol name → unit, e.g. `D: kg s^-2`.
        symbole: BTreeMap<String, String>,
        einheit: String,
    },
    Auswahl {
        /// Correct option numbers, counted from 0 in file order.
        richtig: Vec<usize>,
    },
}

/// The ` ```antwort ` block as written in a lesson.
#[derive(Deserialize)]
#[serde(tag = "art", rename_all = "snake_case", deny_unknown_fields)]
enum AntwortBlock {
    Zahl {
        wert: f64,
        #[serde(deserialize_with = "text")]
        einheit: String,
        #[serde(default, deserialize_with = "optional_text")]
        toleranz: Option<String>,
    },
    Ausdruck {
        #[serde(deserialize_with = "text")]
        ausdruck: String,
        #[serde(deserialize_with = "text_map")]
        symbole: BTreeMap<String, String>,
        #[serde(deserialize_with = "text")]
        einheit: String,
    },
}

impl From<AntwortBlock> for Erwartet {
    fn from(b: AntwortBlock) -> Self {
        match b {
            AntwortBlock::Zahl {
                wert,
                einheit,
                toleranz,
            } => Erwartet::Zahl {
                wert,
                einheit,
                toleranz,
            },
            AntwortBlock::Ausdruck {
                ausdruck,
                symbole,
                einheit,
            } => Erwartet::Ausdruck {
                ausdruck,
                symbole,
                einheit,
            },
        }
    }
}

/// YAML turns `einheit: 1` or `toleranz: 0.05` into numbers; we want the text.
#[derive(Deserialize)]
#[serde(untagged)]
enum Text {
    String(String),
    Int(i64),
    Float(f64),
}

impl From<Text> for String {
    fn from(t: Text) -> String {
        match t {
            Text::String(s) => s,
            Text::Int(i) => i.to_string(),
            Text::Float(f) => f.to_string(),
        }
    }
}

fn text<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Text::deserialize(d).map(String::from)
}

fn optional_text<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Option::<Text>::deserialize(d).map(|t| t.map(String::from))
}

fn text_map<'de, D: Deserializer<'de>>(d: D) -> Result<BTreeMap<String, String>, D::Error> {
    BTreeMap::<String, Text>::deserialize(d)
        .map(|m| m.into_iter().map(|(k, v)| (k, v.into())).collect())
}

/// Value of `ergebnis` in a `versuch` event.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ergebnis {
    Richtig,
    Falsch,
    FaktorVorzeichen,
    Einheit,
    Unlesbar,
}

/// Outcome of one check. `meldung` is German text for the learner (or the author,
/// when the expected answer is broken).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Bewertung {
    pub ergebnis: Ergebnis,
    /// For `FaktorVorzeichen`: input = faktor × expected (e.g. `-1`, `2`, `π`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub faktor: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meldung: Option<String>,
    /// Index of the first matching Fehlbild of the question, never for `richtig`.
    /// The app shows its Rückfrage; it is logged as `fehlbild` in the `versuch`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fehlbild: Option<usize>,
}

impl Bewertung {
    fn new(ergebnis: Ergebnis, meldung: Option<String>) -> Self {
        Bewertung {
            ergebnis,
            faktor: None,
            meldung,
            fehlbild: None,
        }
    }

    pub(crate) fn richtig() -> Self {
        Self::new(Ergebnis::Richtig, None)
    }

    pub(crate) fn falsch(meldung: Option<String>) -> Self {
        Self::new(Ergebnis::Falsch, meldung)
    }

    pub(crate) fn einheit(meldung: impl Into<String>) -> Self {
        Self::new(Ergebnis::Einheit, Some(meldung.into()))
    }

    pub(crate) fn unlesbar(meldung: impl Into<String>) -> Self {
        Self::new(Ergebnis::Unlesbar, Some(meldung.into()))
    }

    /// The expected answer cannot be read: the author's fault, not the learner's.
    pub(crate) fn fehler_in_lektion(fehler: &str) -> Self {
        Self::unlesbar(format!(
            "Die erwartete Antwort in der Lektion ist fehlerhaft: {fehler}"
        ))
    }

    pub(crate) fn faktor(faktor: f64) -> Self {
        let meldung = if (faktor + 1.0).abs() < 1e-9 {
            "Bis auf das Vorzeichen richtig.".to_string()
        } else if (faktor - 1.0).abs() < 0.01 {
            // e.g. 3.14 instead of π: a factor 0.9995 would only confuse.
            "Fast richtig, aber nicht exakt: steht irgendwo ein gerundeter Wert, z. B. 3,14 statt π?"
                .to_string()
        } else {
            format!("Bis auf einen Faktor {} richtig.", faktor_text(faktor))
        };
        Bewertung {
            ergebnis: Ergebnis::FaktorVorzeichen,
            faktor: Some(faktor),
            meldung: Some(meldung),
            fehlbild: None,
        }
    }
}

/// Checks the learner's input against the expected answer. For `Auswahl` the
/// input is the list of chosen option numbers (`"0, 2"`); callers that already
/// hold the numbers use [`pruefe_auswahl`].
pub fn pruefe(erwartet: &Erwartet, eingabe: &str) -> Bewertung {
    let eingabe = eingabe.trim();
    if eingabe.is_empty() {
        return Bewertung::unlesbar("Die Eingabe ist leer.");
    }
    if eingabe.chars().count() > MAX_EINGABE {
        return Bewertung::unlesbar("Die Eingabe ist zu lang.");
    }
    match erwartet {
        Erwartet::Zahl {
            wert,
            einheit,
            toleranz,
        } => zahl::pruefe_zahl(*wert, einheit, toleranz.as_deref(), eingabe),
        Erwartet::Ausdruck {
            ausdruck,
            symbole,
            einheit,
        } => pruefe_ausdruck(ausdruck, symbole, einheit, eingabe),
        Erwartet::Auswahl { richtig } => match lies_auswahl(eingabe) {
            Some(gewaehlt) => pruefe_auswahl(richtig, &gewaehlt),
            None => Bewertung::unlesbar("Die Auswahl besteht aus Nummern wie „0, 2“."),
        },
    }
}

/// Auswahl: right exactly when the chosen options equal the correct ones as sets.
pub fn pruefe_auswahl(richtig: &[usize], gewaehlt: &[usize]) -> Bewertung {
    let richtig: BTreeSet<_> = richtig.iter().collect();
    let gewaehlt: BTreeSet<_> = gewaehlt.iter().collect();
    if richtig == gewaehlt {
        Bewertung::richtig()
    } else {
        Bewertung::falsch(None)
    }
}

/// Option numbers as the learner types them: `1`, `0, 2`, `[0 2]`.
pub fn lies_auswahl(eingabe: &str) -> Option<Vec<usize>> {
    eingabe
        .trim_start_matches('[')
        .trim_end_matches(']')
        .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
        .filter(|s| !s.is_empty())
        .map(|s| s.parse().ok())
        .collect()
}

/// Allowed absolute deviation around `bezug` for a `toleranz` as in a `frage`
/// (`"2%"` relative, a number absolute in the unit of `bezug`, missing 1 %).
/// Also used for number bets, so both read the field with one grammar.
pub fn toleranz_absolut(toleranz: Option<&str>, bezug: f64) -> Result<f64, String> {
    zahl::abweichung(toleranz, bezug)
}

/// Reads a number from the learner's input (e.g. for a `regel: zahl` bet),
/// with the same grammar as a number answer: decimal comma or point, powers
/// of ten, optional unit (`1200 ms`). The value is returned in `ziel`, the
/// unit of the measured quantity; a value without unit counts as typed. A
/// unit of another dimension, or one that cannot be converted because `ziel`
/// is missing or unreadable, is refused instead of compared wrongly. An
/// unreadable input gives the calm German explanation.
pub fn lies_zahl(eingabe: &str, ziel: Option<&str>) -> Result<f64, String> {
    let eingabe = eingabe.trim();
    if eingabe.is_empty() {
        return Err("Die Eingabe ist leer.".into());
    }
    if eingabe.chars().count() > MAX_EINGABE {
        return Err("Die Eingabe ist zu lang.".into());
    }
    let (wert, einheit) = zahl::lies_zahl(eingabe)?;
    let Some(einheit) = einheit else {
        return Ok(wert);
    };
    let ohne = || format!("Bitte „{eingabe}“ ohne Einheit eingeben.");
    let text = ziel.ok_or_else(ohne)?;
    let ziel = einheit::parse_einheit(text).map_err(|_| ohne())?;
    if einheit.dim != ziel.dim {
        return Err(format!("„{eingabe}“ passt nicht zur Einheit {text}."));
    }
    // The conversion can overflow (`1e308 km` in m), which would log `wahl: null`.
    let wert = wert * einheit.faktor / ziel.faktor;
    if !wert.is_finite() {
        return Err(format!("„{eingabe}“ kann ich nicht als Zahl lesen."));
    }
    Ok(wert)
}

/// Validates an expected answer before a lesson ships (`lern pruefe`): units and
/// tolerance parse, the expression parses, uses only its symbols, has the declared
/// unit and is defined at enough random points.
pub fn pruefe_erwartet(erwartet: &Erwartet) -> Result<(), String> {
    match erwartet {
        Erwartet::Zahl {
            wert,
            einheit,
            toleranz,
        } => zahl::pruefe_erwartet_zahl(*wert, einheit, toleranz.as_deref()),
        Erwartet::Ausdruck {
            ausdruck,
            symbole,
            einheit,
        } => Ausdruck::vorbereiten(ausdruck, symbole, Some(einheit), ausdruck::DimModus::Streng)
            .map(|_| ()),
        Erwartet::Auswahl { richtig } => {
            if richtig.is_empty() {
                Err("Bei einer Auswahl muss mindestens eine Option richtig sein.".into())
            } else {
                Ok(())
            }
        }
    }
}

/// Like [`pruefe`], and if the answer is wrong (neither right nor unreadable),
/// the index of the first Fehlbild (typical wrong answer, written like an input)
/// the input matches. Unreadable input keeps its own message: an ambiguous
/// `sqrt(D/m)/2pi` meant right must get the request for brackets, not a Rückfrage.
pub fn pruefe_mit_fehlbildern(
    erwartet: &Erwartet,
    eingabe: &str,
    fehlbilder: &[&str],
) -> Bewertung {
    let mut b = pruefe(erwartet, eingabe);
    if !matches!(b.ergebnis, Ergebnis::Richtig | Ergebnis::Unlesbar) {
        b.fehlbild = finde_fehlbild(erwartet, eingabe, fehlbilder);
    }
    b
}

/// The first Fehlbild the input matches: with the engine and rules of the
/// expected answer, as if the Fehlbild were the expected answer. Broken
/// Fehlbilder never match; [`pruefe_fehlbild`] reports them before a lesson ships.
pub fn finde_fehlbild(erwartet: &Erwartet, eingabe: &str, fehlbilder: &[&str]) -> Option<usize> {
    let eingabe = eingabe.trim();
    if eingabe.is_empty() || eingabe.chars().count() > MAX_EINGABE {
        return None;
    }
    fehlbilder
        .iter()
        .position(|f| Muster::neu(erwartet, f).is_ok_and(|m| m.passt(eingabe)))
}

/// Validates a Fehlbild for `lern pruefe`: it is readable like an input, and it
/// is not itself a right answer (it would never be shown).
pub fn pruefe_fehlbild(erwartet: &Erwartet, fehlbild: &str) -> Result<(), String> {
    Muster::neu(erwartet, fehlbild)?;
    if pruefe(erwartet, fehlbild).ergebnis == Ergebnis::Richtig {
        return Err("Das Fehlbild gilt selbst als richtige Antwort und würde nie erkannt.".into());
    }
    Ok(())
}

/// A Fehlbild prepared like an expected answer of the same kind.
enum Muster {
    Zahl(zahl::Ziel),
    Ausdruck(Ausdruck),
    Auswahl(BTreeSet<usize>),
}

impl Muster {
    fn neu(erwartet: &Erwartet, fehlbild: &str) -> Result<Self, String> {
        let fehlbild = fehlbild.trim();
        if fehlbild.is_empty() {
            return Err("Das Fehlbild ist leer.".into());
        }
        match erwartet {
            Erwartet::Zahl {
                wert,
                einheit,
                toleranz,
            } => {
                zahl::fehlbild_ziel(*wert, einheit, toleranz.as_deref(), fehlbild).map(Muster::Zahl)
            }
            // The Fehlbild's unit is its own: `sqrt(m/D)` instead of `sqrt(D/m)`
            // is a typical error precisely because the unit is wrong.
            Erwartet::Ausdruck { symbole, .. } => Ausdruck::vorbereiten(
                &rechte_seite(fehlbild)?,
                symbole,
                None,
                ausdruck::DimModus::Eingabe,
            )
            .map(Muster::Ausdruck),
            Erwartet::Auswahl { .. } => lies_auswahl(fehlbild)
                .map(|n| Muster::Auswahl(n.into_iter().collect()))
                .ok_or_else(|| {
                    "Bei einer Auswahl ist ein Fehlbild eine Nummer wie „0“ oder „0, 2“.".into()
                }),
        }
    }

    fn passt(&self, eingabe: &str) -> bool {
        match self {
            Muster::Zahl(z) => zahl::vergleiche(z, eingabe).ergebnis == Ergebnis::Richtig,
            Muster::Ausdruck(a) => vergleiche_ausdruck(a, eingabe).ergebnis == Ergebnis::Richtig,
            Muster::Auswahl(n) => {
                lies_auswahl(eingabe).is_some_and(|g| g.into_iter().collect::<BTreeSet<_>>() == *n)
            }
        }
    }
}

/// The parsed expected expression with its symbol dimensions.
struct Ausdruck {
    erwartet: ausdruck::Expr,
    symbole: BTreeSet<String>,
    dims: BTreeMap<String, Dim>,
    ziel: Dim,
}

impl Ausdruck {
    /// Without `einheit`, the target dimension is the expression's own. `modus`
    /// is strict for the expected answer and like an input for a Fehlbild, since
    /// a Fehlbild is a typical learner input (`n R T ln(V_2)`).
    fn vorbereiten(
        ausdruck: &str,
        symbole: &BTreeMap<String, String>,
        einheit: Option<&str>,
        modus: ausdruck::DimModus,
    ) -> Result<Self, String> {
        let ziel = einheit
            .map(|e| parse_einheit(e).map_err(|f| format!("Einheit „{e}“: {f}")))
            .transpose()?
            .map(|e| e.dim);
        let mut dims = BTreeMap::new();
        for (name, unit) in symbole {
            ausdruck::pruefe_symbolname(name)?;
            let u = parse_einheit(unit).map_err(|e| format!("Symbol „{name}“: {e}"))?;
            dims.insert(name.clone(), u.dim);
        }
        let namen: BTreeSet<String> = symbole.keys().cloned().collect();
        let mut normal: BTreeMap<String, &String> = BTreeMap::new();
        for name in &namen {
            if let Some(alt) = normal.insert(ausdruck::normalisiere_symbol(name), name) {
                return Err(format!(
                    "Die Symbole „{alt}“ und „{name}“ sind nicht unterscheidbar."
                ));
            }
        }
        let geparst = ausdruck::parse_lesart(ausdruck, &namen, ausdruck::Lesart::Standard)?;
        if geparst.mehrdeutig_eng {
            return Err(MEHRDEUTIG.into());
        }
        let erwartet = geparst.expr;
        let dim = erwartet.dim(&dims, modus)?;
        match ziel {
            Some(ziel) if dim != ziel => {
                return Err(format!(
                    "Der Ausdruck hat die Einheit {dim}, angegeben ist {ziel}."
                ))
            }
            _ => {}
        }
        let liste: Vec<String> = namen.iter().cloned().collect();
        stichprobe::pruefe_punkte(&erwartet, &liste)?;
        Ok(Ausdruck {
            erwartet,
            symbole: namen,
            dims,
            ziel: dim,
        })
    }
}

impl Ausdruck {
    /// Dimension first, then the value at random points.
    fn bewerte(&self, eingabe: &ausdruck::Expr) -> Bewertung {
        match eingabe.dim(&self.dims, ausdruck::DimModus::Eingabe) {
            Err(e) => return Bewertung::einheit(e),
            Ok(d) if d != self.ziel => {
                return Bewertung::einheit(format!(
                    "Die Einheit passt nicht: dein Ausdruck hat die Einheit {d}."
                ))
            }
            Ok(_) => {}
        }
        let liste: Vec<String> = self.symbole.iter().cloned().collect();
        match stichprobe::vergleiche(&self.erwartet, eingabe, &liste) {
            stichprobe::Vergleich::Gleich => Bewertung::richtig(),
            stichprobe::Vergleich::Faktor(f) => Bewertung::faktor(f),
            stichprobe::Vergleich::Verschieden => Bewertung::falsch(None),
            stichprobe::Vergleich::NichtDefiniert => Bewertung::falsch(Some(
                "Dein Ausdruck ist an manchen Stellen nicht definiert, an denen die Lösung es ist."
                    .into(),
            )),
            stichprobe::Vergleich::ErwartetNull => {
                Bewertung::fehler_in_lektion("Der Ausdruck ist an allen Zufallspunkten 0.")
            }
            stichprobe::Vergleich::ZuWenigPunkte => Bewertung::fehler_in_lektion(
                "Der Ausdruck ist an zu wenigen Zufallspunkten definiert.",
            ),
        }
    }
}

fn pruefe_ausdruck(
    ausdruck: &str,
    symbole: &BTreeMap<String, String>,
    einheit: &str,
    eingabe: &str,
) -> Bewertung {
    match Ausdruck::vorbereiten(ausdruck, symbole, Some(einheit), ausdruck::DimModus::Streng) {
        Ok(a) => vergleiche_ausdruck(&a, eingabe),
        Err(e) => Bewertung::fehler_in_lektion(&e),
    }
}

fn vergleiche_ausdruck(a: &Ausdruck, eingabe: &str) -> Bewertung {
    use ausdruck::Lesart;
    let text = match rechte_seite(eingabe) {
        Ok(t) => t,
        Err(e) => return Bewertung::unlesbar(e),
    };
    let geparst = match ausdruck::parse_lesart(&text, &a.symbole, Lesart::Standard) {
        Ok(g) => g,
        Err(e) => return Bewertung::unlesbar(e),
    };
    let b = a.bewerte(&geparst.expr);
    // `ω/2π`: if the standard reading `(ω/2)·π` is not right but a reading with
    // the implicit product in the denominator is, ask for brackets. This never
    // turns a wrong answer into `richtig`.
    if b.ergebnis != Ergebnis::Richtig && geparst.mehrdeutig {
        for lesart in [Lesart::NennerEng, Lesart::NennerWeit] {
            if let Ok(alt) = ausdruck::parse_lesart(&text, &a.symbole, lesart) {
                if a.bewerte(&alt.expr).ergebnis == Ergebnis::Richtig {
                    return Bewertung::unlesbar(MEHRDEUTIG);
                }
            }
        }
    }
    b
}

/// FORMAT.md: a left side `<symbol> =` is cut off (`T = 3,14 s`,
/// `\omega_0 = \sqrt{D/m}`). Anything else before `=` (`x + 1 = 3`, `\sqrt{x} = …`)
/// stays and makes the input unreadable, because it is no answer.
fn rechte_seite(eingabe: &str) -> Result<String, String> {
    let s = zeichen::normalisiere(eingabe).unwrap_or_else(|_| eingabe.to_string());
    let s = s.replace("\\approx", "=").replace('≈', "=");
    match s.split_once('=') {
        Some((links, rechts)) if ist_symbol(links) && !rechts.contains('=') => {
            Ok(rechts.trim().to_string())
        }
        Some(_) => Err("Links vom „=“ darf nur ein Symbol stehen.".into()),
        None => Ok(s),
    }
}

/// A symbol, also as a function of one: `T`, `omega_0`, `x(t)`, `\varphi(t)`.
fn ist_symbol(links: &str) -> bool {
    let l = links.trim();
    match l.strip_suffix(')').and_then(|innen| innen.split_once('(')) {
        Some((name, argument)) => ist_name(name) && ist_name(argument),
        None => ist_name(l),
    }
}

/// One name with an optional index: `T`, `omega_0`, `\omega_{0}`, `ω`, `v_{max}`.
fn ist_name(links: &str) -> bool {
    let l = links.trim();
    let (name, index) = match l.split_once('_') {
        Some((n, i)) => (n, Some(i)),
        None => (l, None),
    };
    let name_ok = match name.strip_prefix('\\') {
        Some(cmd) => ausdruck::ist_griechisch(cmd),
        None => {
            let mut c = name.chars();
            let buchstabe =
                |c: char| c.is_ascii_alphabetic() || ausdruck::ist_griechisch_zeichen(c);
            c.next().is_some_and(buchstabe) && c.all(|c| buchstabe(c) || c.is_ascii_digit())
        }
    };
    let index_ok = index.is_none_or(|i| {
        let i = i
            .strip_prefix('{')
            .and_then(|i| i.strip_suffix('}'))
            .unwrap_or(i);
        !i.is_empty() && i.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    });
    name_ok && index_ok
}

/// The constant factors FORMAT.md names for `faktor_vorzeichen`, with their text.
fn benannte_faktoren() -> Vec<(f64, String)> {
    use std::f64::consts::PI;
    let mut f: Vec<(f64, String)> = [
        (-1.0, "−1"),
        (2.0, "2"),
        (0.5, "1/2"),
        (PI, "π"),
        (1.0 / PI, "1/π"),
        (2.0 * PI, "2π"),
        (1.0 / (2.0 * PI), "1/(2π)"),
    ]
    .into_iter()
    .map(|(v, t)| (v, t.to_string()))
    .collect();
    // `1.0 / 10^k` is exact to the nearest float, unlike `powi(-k)`.
    for k in 1..=12 {
        f.push((10f64.powi(k), format!("10^{k}")));
        f.push((1.0 / 10f64.powi(k), format!("10^-{k}")));
    }
    f
}

/// German text for a factor: `2`, `1/2`, `π`, `1/(2π)`, `10^3`, otherwise rounded.
fn faktor_text(f: f64) -> String {
    let near = |a: f64, b: f64| (a - b).abs() <= 1e-6 * b.abs();
    for (v, t) in benannte_faktoren() {
        if near(f, v) {
            return t;
        }
        if v > 0.0 && near(-f, v) {
            return format!("−{t}");
        }
    }
    let sign = if f < 0.0 { "−" } else { "" };
    let a = f.abs();
    if a < 1e6 && near(a, a.round()) {
        return format!("{sign}{}", a.round());
    }
    for den in 2..=12u32 {
        let num = (a * f64::from(den)).round();
        if num >= 1.0 && near(a, num / f64::from(den)) {
            return format!("{sign}{num}/{den}");
        }
    }
    format!("{sign}{}", format!("{a:.4}").replace('.', ","))
}

#[cfg(test)]
// 3.14 and 3.1416 are learner approximations of π on purpose.
#[allow(clippy::approx_constant)]
mod tests {
    use super::*;

    fn zahl(wert: f64, einheit: &str, toleranz: Option<&str>) -> Erwartet {
        Erwartet::Zahl {
            wert,
            einheit: einheit.into(),
            toleranz: toleranz.map(String::from),
        }
    }

    fn ausdruck(ausdruck: &str, symbole: &[(&str, &str)], einheit: &str) -> Erwartet {
        Erwartet::Ausdruck {
            ausdruck: ausdruck.into(),
            symbole: symbole
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            einheit: einheit.into(),
        }
    }

    fn feder() -> Erwartet {
        ausdruck("sqrt(D/m)", &[("D", "kg s^-2"), ("m", "kg")], "s^-1")
    }

    fn ergebnis(e: &Erwartet, eingabe: &str) -> Ergebnis {
        pruefe(e, eingabe).ergebnis
    }

    // --- The two questions of the example lesson -------------------------------

    /// The `antwort` blocks of `docs/beispiel/…/lektionen/…federpendel….md`.
    const BEISPIEL_AUSDRUCK: &str =
        "art: ausdruck\nausdruck: sqrt(D/m)\nsymbole:\n  D: kg s^-2\n  m: kg\neinheit: s^-1\n";
    const BEISPIEL_ZAHL: &str = "art: zahl\nwert: 3.1416\neinheit: s\ntoleranz: 1%\n";

    #[test]
    fn example_lesson_blocks_deserialize_and_validate() {
        let a: Erwartet = serde_yaml::from_str(BEISPIEL_AUSDRUCK).unwrap();
        assert_eq!(a, feder());
        let z: Erwartet = serde_yaml::from_str(BEISPIEL_ZAHL).unwrap();
        assert_eq!(z, zahl(3.1416, "s", Some("1%")));
        assert_eq!(pruefe_erwartet(&a), Ok(()));
        assert_eq!(pruefe_erwartet(&z), Ok(()));
    }

    #[test]
    fn example_lesson_omega() {
        let e = feder();
        for richtig in [
            "sqrt(D/m)",
            "\\sqrt{\\frac{D}{m}}",
            "(D/m)^(1/2)",
            "\\frac{\\sqrt{D}}{\\sqrt{m}}",
            "$\\omega = \\sqrt{D/m}$",
            "\\left(\\frac{D}{m}\\right)^{1/2}",
            "sqrt(D)/sqrt(m)",
            "D^0.5 m^-0.5",
            "D^{0,5}/m^{0,5}",
        ] {
            assert_eq!(ergebnis(&e, richtig), Ergebnis::Richtig, "{richtig}");
        }
        let b = pruefe(&e, "2\\sqrt{D/m}");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        assert_eq!(b.faktor, Some(2.0));
        assert_eq!(
            b.meldung.as_deref(),
            Some("Bis auf einen Faktor 2 richtig.")
        );
        let b = pruefe(&e, "-sqrt(D/m)");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        assert!((b.faktor.unwrap() + 1.0).abs() < 1e-9);
        assert_eq!(
            b.meldung.as_deref(),
            Some("Bis auf das Vorzeichen richtig.")
        );
        assert_eq!(ergebnis(&e, "sqrt(m/D)"), Ergebnis::Einheit);
        assert_eq!(ergebnis(&e, "D/m"), Ergebnis::Einheit);
        assert_eq!(ergebnis(&e, "sqrt(D/m) + 1/sqrt(m/D)^3"), Ergebnis::Einheit);
        assert_eq!(ergebnis(&e, "omega"), Ergebnis::Unlesbar);
        assert_eq!(ergebnis(&e, "sqrt(D/m"), Ergebnis::Unlesbar);
    }

    #[test]
    fn example_lesson_period() {
        let e = zahl(3.1416, "s", Some("1%"));
        for richtig in [
            "3,14 s",
            "3.14s",
            "3142 ms",
            "$3{,}14\\,\\mathrm{s}$",
            "T = 3,14 s",
        ] {
            assert_eq!(ergebnis(&e, richtig), Ergebnis::Richtig, "{richtig}");
        }
        // 3.1 is outside 1 % of 3.1416.
        assert_eq!(ergebnis(&e, "3.1 s"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "3.14"), Ergebnis::Einheit);
        assert_eq!(ergebnis(&e, "3.14 m"), Ergebnis::Einheit);
        let b = pruefe(&e, "6.28 s");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        assert_eq!(b.faktor, Some(2.0));
        assert_eq!(ergebnis(&e, "1.57 s"), Ergebnis::FaktorVorzeichen);
        assert_eq!(ergebnis(&e, "1 s"), Ergebnis::FaktorVorzeichen); // 1/π
        assert_eq!(ergebnis(&e, "2 s"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "drei Sekunden"), Ergebnis::Unlesbar);
    }

    #[test]
    fn example_lesson_choice() {
        let e = Erwartet::Auswahl { richtig: vec![1] };
        assert_eq!(pruefe_auswahl(&[1], &[1]).ergebnis, Ergebnis::Richtig);
        assert_eq!(pruefe_auswahl(&[1], &[0]).ergebnis, Ergebnis::Falsch);
        assert_eq!(pruefe_auswahl(&[1], &[0, 1]).ergebnis, Ergebnis::Falsch);
        assert_eq!(pruefe_auswahl(&[1], &[]).ergebnis, Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "1"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "[1]"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "2"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "b"), Ergebnis::Unlesbar);
    }

    // --- Auswahl --------------------------------------------------------------

    #[test]
    fn choice_is_set_equality() {
        assert_eq!(pruefe_auswahl(&[0, 2], &[2, 0]).ergebnis, Ergebnis::Richtig);
        assert_eq!(
            pruefe_auswahl(&[0, 2], &[2, 0, 0]).ergebnis,
            Ergebnis::Richtig
        );
        assert_eq!(pruefe_auswahl(&[0, 2], &[2]).ergebnis, Ergebnis::Falsch);
        let e = Erwartet::Auswahl {
            richtig: vec![0, 2],
        };
        assert_eq!(ergebnis(&e, "2, 0"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "0 2"), Ergebnis::Richtig);
        assert!(pruefe_erwartet(&Erwartet::Auswahl { richtig: vec![] }).is_err());
    }

    // --- Ausdruck ---------------------------------------------------------------

    #[test]
    fn expression_wrong_value_is_falsch() {
        let e = feder();
        // With only D and m, every s^-1 expression is c·sqrt(D/m).
        assert_eq!(ergebnis(&e, "D/m * sqrt(m/D)"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&e, "sqrt(D/m) + sqrt(D/m)^2*sqrt(m/D)"),
            Ergebnis::FaktorVorzeichen
        );
        let f = ausdruck("k*(x - x0)", &[("k", "N/m"), ("x", "m"), ("x0", "m")], "N");
        assert_eq!(ergebnis(&f, "k x - k x0"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&f, "-k(x0 - x)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&f, "k(x0 - x)"), Ergebnis::FaktorVorzeichen);
        assert_eq!(ergebnis(&f, "k(x + x0)"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&f, "k x"), Ergebnis::Falsch);
        let k = ausdruck("k*x", &[("k", "N/m"), ("x", "m")], "N");
        assert_eq!(ergebnis(&k, "k x"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&k, "kx"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&k, "k x^2/x"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&k, "k (x + x^2/x)"), Ergebnis::FaktorVorzeichen);
        assert_eq!(ergebnis(&k, "k x + k x^2 / x"), Ergebnis::FaktorVorzeichen);
        assert_eq!(
            ergebnis(&k, "k x^2 / x + k x^3 / x^2 - k x"),
            Ergebnis::Richtig
        );
    }

    #[test]
    fn expression_factors() {
        let e = ausdruck("2*pi*sqrt(m/D)", &[("D", "kg s^-2"), ("m", "kg")], "s");
        let b = pruefe(&e, "sqrt(m/D)");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        assert!((b.faktor.unwrap() - 1.0 / (2.0 * std::f64::consts::PI)).abs() < 1e-9);
        assert_eq!(
            b.meldung.as_deref(),
            Some("Bis auf einen Faktor 1/(2π) richtig.")
        );
        let b = pruefe(&e, "\\pi \\sqrt{m/D}");
        assert_eq!(
            b.meldung.as_deref(),
            Some("Bis auf einen Faktor 1/2 richtig.")
        );
        assert_eq!(ergebnis(&e, "2\\pi\\sqrt{\\frac{m}{D}}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "2π√(m/D)"), Ergebnis::Richtig);
        let b = pruefe(&e, "3 sqrt(m/D)");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        // A rounded constant is a factor close to 1.
        let b = pruefe(&e, "2*3,14*sqrt(m/D)");
        assert_eq!(b.ergebnis, Ergebnis::FaktorVorzeichen);
        assert!(b.meldung.unwrap().contains("3,14 statt π"));
    }

    #[test]
    fn expression_absolute_value() {
        let e = ausdruck("abs(x - y)", &[("x", "m"), ("y", "m")], "m");
        assert_eq!(ergebnis(&e, "|x - y|"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "|y-x|"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "\\left| x - y \\right|"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "\\lvert y - x\\rvert"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "sqrt((x-y)^2)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "x - y"), Ergebnis::Falsch);
        let n = ausdruck("abs(x)*abs(y)", &[("x", "m"), ("y", "m")], "m^2");
        assert_eq!(ergebnis(&n, "|x| |y|"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&n, "|x||y|"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&n, "2|x y|"), Ergebnis::FaktorVorzeichen);
    }

    #[test]
    fn expression_logarithm_at_positive_points() {
        let e = ausdruck("ln(V2/V1)", &[("V1", "m^3"), ("V2", "m^3")], "1");
        assert_eq!(ergebnis(&e, "\\ln\\frac{V2}{V1}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "log(V2/V1)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "-ln(V1/V2)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "ln(V1/V2)"), Ergebnis::FaktorVorzeichen);
        // the user's decision: the unit cancels in the difference of two logarithms,
        // so this is right (FORMAT.md: `ln` may take an argument with unit).
        assert_eq!(ergebnis(&e, "ln(V2) - ln(V1)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "\\ln V2 - \\ln V1"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "log(V2) - log(V1)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "ln(V1) - ln(V2)"), Ergebnis::FaktorVorzeichen);
        // Allowing a unit inside ln must not make a wrong answer right: the value
        // comparison still decides.
        assert_eq!(ergebnis(&e, "ln(V2)"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "ln(V2) + ln(V1)"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "ln(V2 - V1)"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "ln(V2*V1)"), Ergebnis::Falsch);
        // The argument itself must still be consistent.
        assert_eq!(ergebnis(&e, "ln(V2 + 1)"), Ergebnis::Einheit);
        // exp stays strict.
        assert_eq!(ergebnis(&e, "exp(V2) - exp(V1)"), Ergebnis::Einheit);
    }

    #[test]
    fn expression_logarithm_of_quantity_with_unit() {
        // The author writes a dimensionless argument, the learner may split it.
        let e = ausdruck(
            "n*R*T*ln(V_2/V_1)",
            &[
                ("n", "mol"),
                ("R", "J/mol K"),
                ("T", "K"),
                ("V_1", "m^3"),
                ("V_2", "m^3"),
            ],
            "J",
        );
        assert_eq!(pruefe_erwartet(&e), Ok(()));
        assert_eq!(
            ergebnis(&e, "n R T \\ln\\frac{V_2}{V_1}"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&e, "n R T (ln(V_2) - ln(V_1))"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&e, "n R T ln(V_2) - n R T ln(V_1)"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&e, "n R T ln(V_2)"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "ln(V_2/V_1)"), Ergebnis::Einheit);
    }

    #[test]
    fn expected_logarithm_needs_dimensionless_argument() {
        // A lesson error like `R*T*ln(p)` must not pass silently: it would judge
        // the right input `R T ln(p/p_0)` as wrong and `R T ln(p)` as right.
        let falsch = ausdruck(
            "R*T*ln(p)",
            &[("R", "J/mol K"), ("T", "K"), ("p", "Pa"), ("p_0", "Pa")],
            "J/mol",
        );
        let fehler = pruefe_erwartet(&falsch).unwrap_err();
        assert!(fehler.contains("ln"), "{fehler}");
        let b = pruefe(&falsch, "R T ln(p)");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.unwrap().contains("fehlerhaft"));
        let differenz = ausdruck("ln(V_2) - ln(V_1)", &[("V_1", "m^3"), ("V_2", "m^3")], "1");
        assert!(pruefe_erwartet(&differenz).is_err());
        let richtig = ausdruck(
            "R*T*ln(p/p_0)",
            &[("R", "J/mol K"), ("T", "K"), ("p", "Pa"), ("p_0", "Pa")],
            "J/mol",
        );
        assert_eq!(pruefe_erwartet(&richtig), Ok(()));
        assert_eq!(
            ergebnis(&richtig, "R T (ln(p) - ln(p_0))"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&richtig, "R T ln(p)"), Ergebnis::Falsch);
    }

    #[test]
    fn expression_only_partly_defined() {
        let e = ausdruck("sqrt(b - a)", &[("a", "m^2"), ("b", "m^2")], "m");
        assert_eq!(pruefe_erwartet(&e), Ok(()));
        assert_eq!(ergebnis(&e, "\\sqrt{b-a}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "(b-a)^(1/2)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "-sqrt(b-a)"), Ergebnis::FaktorVorzeichen);
        let b = pruefe(&e, "sqrt(a-b)");
        assert_eq!(b.ergebnis, Ergebnis::Falsch);
        assert!(b.meldung.is_some());
    }

    #[test]
    fn expression_wrong_dimension() {
        let e = feder();
        let b = pruefe(&e, "D/m");
        assert_eq!(b.ergebnis, Ergebnis::Einheit);
        assert!(b.meldung.unwrap().contains("s^-2"));
        // Sums of different units.
        let b = pruefe(&e, "sqrt(D/m) + D");
        assert_eq!(b.ergebnis, Ergebnis::Einheit);
        // Exponents and function arguments must be dimensionless.
        assert_eq!(ergebnis(&e, "sqrt(D/m) * exp(m)"), Ergebnis::Einheit);
        assert_eq!(ergebnis(&e, "sqrt(D/m)^m"), Ergebnis::Einheit);
        assert_eq!(ergebnis(&e, "sin(D/m)*sqrt(D/m)"), Ergebnis::Einheit);
    }

    #[test]
    fn expression_trigonometry_with_dimensionless_argument() {
        let e = ausdruck(
            "2*sqrt(D/m)*abs(sin(k*a/2))",
            &[("D", "N/m"), ("m", "kg"), ("k", "m^-1"), ("a", "m")],
            "s^-1",
        );
        assert_eq!(pruefe_erwartet(&e), Ok(()));
        assert_eq!(
            ergebnis(
                &e,
                "2\\sqrt{\\frac{D}{m}}\\left|\\sin\\left(\\frac{ka}{2}\\right)\\right|"
            ),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&e, "2 sqrt(D/m) |sin(k a/2)|"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&e, "2 sqrt(D/m) |\\sin(k a / 2)|"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(&e, "4 sqrt(D/m) |sin(k a/2)|"),
            Ergebnis::FaktorVorzeichen
        );
        assert_eq!(ergebnis(&e, "2 sqrt(D/m) |sin(k a)|"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&e, "2 sqrt(D/m) |sin(k/2)|"), Ergebnis::Einheit);
        let c = ausdruck("cos(omega*t)^2", &[("omega", "s^-1"), ("t", "s")], "1");
        assert_eq!(ergebnis(&c, "\\cos^2(\\omega t)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&c, "1 - \\sin^2(\\omega t)"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&c, "(1 + cos(2 omega t))/2"), Ergebnis::Richtig);
    }

    #[test]
    fn expression_unknown_symbol() {
        let e = feder();
        let b = pruefe(&e, "sqrt(k/m)");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        let m = b.meldung.unwrap();
        assert!(m.contains("„k“"), "{m}");
        assert!(m.contains("D, m"), "{m}");
    }

    #[test]
    fn expression_broken_input() {
        let e = feder();
        for kaputt in [
            "",
            "sqrt(",
            "D/",
            "(D/m",
            "D/m)",
            "\\frac{D}",
            "D ** ",
            "|D/m",
            "D # m",
            "\\foo{D}",
            "2 3",
            "sqrt(D/m) \\\\",
        ] {
            assert_eq!(ergebnis(&e, kaputt), Ergebnis::Unlesbar, "{kaputt:?}");
        }
    }

    #[test]
    fn expression_e_is_symbol_or_euler() {
        // `e` not in symbols: Euler's number.
        let x = ausdruck("exp(-t/tau)", &[("t", "s"), ("tau", "s")], "1");
        assert_eq!(ergebnis(&x, "e^{-t/\\tau}"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&x, "\\mathrm{e}^{-\\frac{t}{\\tau}}"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&x, "1/e^(t/tau)"), Ergebnis::Richtig);
        // `e` in symbols: the elementary charge, not 2.718….
        let q = ausdruck("e*U", &[("e", "C"), ("U", "V")], "J");
        assert_eq!(ergebnis(&q, "eU"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&q, "U e"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&q, "2.718281828459045 U"), Ergebnis::Einheit);
    }

    #[test]
    fn expression_greek_and_subscripts() {
        let e = ausdruck(
            "omega_0^2 - gamma^2",
            &[("omega_0", "s^-1"), ("gamma", "s^-1")],
            "s^-2",
        );
        assert_eq!(ergebnis(&e, "\\omega_0^2 - \\gamma^2"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&e, "\\omega_{0}^{2}-\\gamma^{2}"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&e, "ω_0² − γ²"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&e, "(omega_0 - gamma)(omega_0 + gamma)"),
            Ergebnis::Richtig
        );
        assert_eq!(
            ergebnis(&e, "\\gamma^2 - \\omega_0^2"),
            Ergebnis::FaktorVorzeichen
        );
    }

    #[test]
    fn expression_equivalent_characters() {
        let e = ausdruck("2*x*y - x^2 + y^3", &[("x", "1"), ("y", "1")], "1");
        for gleich in [
            "2*x*y - x^2 + y^3",
            "2·x·y − x² + y³",
            "2⋅x⋅y \u{2212} x^2 + y^3",
            "2×x×y - x²+y³",
        ] {
            assert_eq!(ergebnis(&e, gleich), Ergebnis::Richtig, "{gleich}");
        }
        let o = ausdruck("Omega*mu", &[("Omega", "1"), ("mu", "1")], "1");
        assert_eq!(ergebnis(&o, "\u{3a9}\u{3bc}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&o, "\u{2126}\u{b5}"), Ergebnis::Richtig);
    }

    #[test]
    fn expression_roots_and_division_forms() {
        let e = ausdruck("x^(1/3)", &[("x", "m^3")], "m");
        assert_eq!(ergebnis(&e, "\\sqrt[3]{x}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "x^{1/3}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "\\sqrt{x}"), Ergebnis::Einheit);
        let v = ausdruck("1/2*m*v^2", &[("m", "kg"), ("v", "m/s")], "J");
        assert_eq!(ergebnis(&v, "\\frac{1}{2} m v^2"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&v, "m v^2 / 2"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&v, "0,5 m v^2"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&v, "\\frac{m v^2}{2}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&v, "m v \\cdot v \\times 0.5"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&v, "m v^2"), Ergebnis::FaktorVorzeichen);
    }

    #[test]
    fn expression_operators_and_kets_are_not_checked() {
        let e = ausdruck("x", &[("x", "1")], "1");
        for op in [
            "\\hat{H}",
            "|\\psi\\rangle",
            "\\ket{0}",
            "⟨x⟩",
            "\\partial_x x",
        ] {
            let b = pruefe(&e, op);
            assert_eq!(b.ergebnis, Ergebnis::Unlesbar, "{op}");
            assert!(b.meldung.unwrap().contains("Operatoren"), "{op}");
        }
        let kaputt = ausdruck("\\hat{p}", &[], "1");
        assert!(pruefe_erwartet(&kaputt).unwrap_err().contains("Operatoren"));
    }

    #[test]
    fn validation_of_expected_expression() {
        assert_eq!(pruefe_erwartet(&feder()), Ok(()));
        // Declared unit does not match the expression.
        let e = ausdruck("sqrt(D/m)", &[("D", "kg s^-2"), ("m", "kg")], "s");
        assert!(pruefe_erwartet(&e).unwrap_err().contains("s^-1"));
        // Unknown symbol in the expected expression.
        let e = ausdruck("sqrt(D/M)", &[("D", "kg s^-2"), ("m", "kg")], "s^-1");
        assert!(pruefe_erwartet(&e).is_err());
        // Broken unit of a symbol.
        let e = ausdruck("x", &[("x", "sek")], "s");
        assert!(pruefe_erwartet(&e).unwrap_err().contains("„x“"));
        // Symbol names that clash with functions or constants.
        let e = ausdruck("sin", &[("sin", "1")], "1");
        assert!(pruefe_erwartet(&e).is_err());
        let e = ausdruck("pi", &[("pi", "1")], "1");
        assert!(pruefe_erwartet(&e).is_err());
        let e = ausdruck("x", &[("2x", "1")], "1");
        assert!(pruefe_erwartet(&e).is_err());
        // Never defined for positive symbols.
        let e = ausdruck("ln(-x)", &[("x", "1")], "1");
        assert!(pruefe_erwartet(&e).is_err());
        // A broken expectation gives Unlesbar with a hint for the author.
        let b = pruefe(&ausdruck("sqrt(", &[], "1"), "1");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.unwrap().contains("Lektion"));
    }

    // --- Fehlbilder -------------------------------------------------------------

    fn mit(e: &Erwartet, eingabe: &str, fehlbilder: &[&str]) -> (Ergebnis, Option<usize>) {
        let b = pruefe_mit_fehlbildern(e, eingabe, fehlbilder);
        (b.ergebnis, b.fehlbild)
    }

    #[test]
    fn fehlbild_expression() {
        let e = feder();
        let fb = ["2*sqrt(D/m)", "sqrt(m/D)"];
        assert_eq!(
            mit(&e, "2\\sqrt{D/m}", &fb),
            (Ergebnis::FaktorVorzeichen, Some(0))
        );
        assert_eq!(
            mit(&e, "\\omega = \\sqrt{\\frac{m}{D}}", &fb),
            (Ergebnis::Einheit, Some(1))
        );
        // Only an exact match counts, a factor away from the Fehlbild is none.
        assert_eq!(
            mit(&e, "4 sqrt(D/m)", &fb),
            (Ergebnis::FaktorVorzeichen, None)
        );
        assert_eq!(mit(&e, "D/m", &fb), (Ergebnis::Einheit, None));
        assert_eq!(mit(&e, "sqrt(D/m", &fb), (Ergebnis::Unlesbar, None));
        // A right answer is never a Fehlbild, and no Fehlbilder change nothing.
        assert_eq!(mit(&e, "sqrt(D/m)", &fb), (Ergebnis::Richtig, None));
        assert_eq!(pruefe_mit_fehlbildern(&e, "2 sqrt(D/m)", &[]), {
            pruefe(&e, "2 sqrt(D/m)")
        });
    }

    #[test]
    fn fehlbild_with_logarithm_of_quantity_with_unit() {
        // The expected answer is strict, a Fehlbild is written like an input and
        // may keep the unit inside ln (forgotten V_1).
        let e = ausdruck(
            "n*R*T*ln(V_2/V_1)",
            &[
                ("n", "mol"),
                ("R", "J/mol K"),
                ("T", "K"),
                ("V_1", "m^3"),
                ("V_2", "m^3"),
            ],
            "J",
        );
        let fb = ["n R T ln(V_2)"];
        assert_eq!(pruefe_fehlbild(&e, fb[0]), Ok(()));
        assert_eq!(mit(&e, "n*R*T*\\ln V_2", &fb), (Ergebnis::Falsch, Some(0)));
        assert_eq!(
            mit(&e, "n R T (ln(V_2) - ln(V_1))", &fb),
            (Ergebnis::Richtig, None)
        );
    }

    #[test]
    fn unreadable_input_gets_no_fehlbild() {
        // Meant right, but ambiguous: the learner must be asked for brackets,
        // even though the standard reading `(sqrt(D/m)/2)·π` is a Fehlbild.
        let e = ausdruck("sqrt(D/m)/(2*pi)", &[("D", "kg s^-2"), ("m", "kg")], "s^-1");
        let fb = ["pi*sqrt(D/m)/2"];
        let b = pruefe_mit_fehlbildern(&e, "sqrt(D/m)/2pi", &fb);
        assert_eq!((b.ergebnis, b.fehlbild), (Ergebnis::Unlesbar, None));
        assert_eq!(
            mit(&e, "pi*sqrt(D/m)/2", &fb),
            (Ergebnis::FaktorVorzeichen, Some(0))
        );
    }

    #[test]
    fn fehlbild_number_with_unit() {
        let e = zahl(3.1416, "s", Some("1%"));
        let fb = ["6.28 s", "1,5 s", "3.14", "3,14 Hz"];
        assert_eq!(
            mit(&e, "6,28 s", &fb),
            (Ergebnis::FaktorVorzeichen, Some(0))
        );
        assert_eq!(
            mit(&e, "6283 ms", &fb),
            (Ergebnis::FaktorVorzeichen, Some(0))
        );
        assert_eq!(mit(&e, "T = 1.5 s", &fb), (Ergebnis::Falsch, Some(1)));
        assert_eq!(mit(&e, "3.14", &fb), (Ergebnis::Einheit, Some(2)));
        assert_eq!(mit(&e, "3.14 s^-1", &fb), (Ergebnis::Einheit, Some(3)));
        assert_eq!(mit(&e, "3.14 s", &fb), (Ergebnis::Richtig, None));
        assert_eq!(mit(&e, "2 s", &fb), (Ergebnis::Falsch, None));
        assert_eq!(mit(&e, "6.5 s", &fb), (Ergebnis::Falsch, None));
    }

    #[test]
    fn fehlbild_tolerance_is_that_of_the_answer() {
        // Absolute 0.01 s around the Fehlbild, whatever unit it is written in.
        let e = zahl(3.1416, "s", Some("0.01"));
        let fb = ["500 ms"];
        assert_eq!(mit(&e, "0,509 s", &fb).1, Some(0));
        assert_eq!(mit(&e, "0,52 s", &fb).1, None);
        // `0%` still allows for rounding: 70 cm is 0.7000000000000001 m in SI.
        let e = zahl(0.35, "m", Some("0%"));
        assert_eq!(
            mit(&e, "0.7 m", &["70 cm"]),
            (Ergebnis::FaktorVorzeichen, Some(0))
        );
        // Relative 1 % of the Fehlbild's own value.
        let e = zahl(3.1416, "s", None);
        assert_eq!(mit(&e, "6.33 s", &["6.28 s"]).1, Some(0));
        assert_eq!(mit(&e, "6.4 s", &["6.28 s"]).1, None);
    }

    #[test]
    fn fehlbild_choice() {
        let e = Erwartet::Auswahl { richtig: vec![1] };
        let fb = ["0", "2", "0, 2"];
        assert_eq!(mit(&e, "0", &fb), (Ergebnis::Falsch, Some(0)));
        assert_eq!(mit(&e, "[2]", &fb), (Ergebnis::Falsch, Some(1)));
        assert_eq!(mit(&e, "2, 0", &fb), (Ergebnis::Falsch, Some(2)));
        assert_eq!(mit(&e, "0, 1", &fb), (Ergebnis::Falsch, None));
        assert_eq!(mit(&e, "1", &fb), (Ergebnis::Richtig, None));
    }

    #[test]
    fn first_matching_fehlbild_wins() {
        let e = feder();
        assert_eq!(
            mit(&e, "2 sqrt(D/m)", &["D/m", "sqrt(4D/m)", "2 sqrt(D/m)"]).1,
            Some(1)
        );
        // A broken Fehlbild never matches, the next one still does.
        assert_eq!(
            mit(&e, "2 sqrt(D/m)", &["sqrt(", "", "2 sqrt(D/m)"]).1,
            Some(2)
        );
        assert_eq!(finde_fehlbild(&e, "   ", &[""]), None);
    }

    #[test]
    fn validation_of_fehlbilder() {
        let e = feder();
        assert_eq!(pruefe_fehlbild(&e, "2*sqrt(D/m)"), Ok(()));
        assert_eq!(pruefe_fehlbild(&e, "\\sqrt{m/D}"), Ok(()));
        // A Fehlbild that is itself right would never be shown.
        for richtig in ["sqrt(D/m)", "\\sqrt{\\frac{D}{m}}"] {
            let f = pruefe_fehlbild(&e, richtig).unwrap_err();
            assert!(f.contains("richtige Antwort"), "{f}");
        }
        assert!(pruefe_fehlbild(&e, "sqrt(k/m)")
            .unwrap_err()
            .contains("„k“"));
        assert!(pruefe_fehlbild(&e, "sqrt(D/m").is_err());
        assert!(pruefe_fehlbild(&e, "D + m").is_err());
        assert!(pruefe_fehlbild(&e, "ln(-D/m)").is_err());
        assert!(pruefe_fehlbild(&e, " ").is_err());

        let z = zahl(3.1416, "s", Some("1%"));
        assert_eq!(pruefe_fehlbild(&z, "6,28 s"), Ok(()));
        assert_eq!(pruefe_fehlbild(&z, "3.14"), Ok(()));
        assert!(pruefe_fehlbild(&z, "3142 ms")
            .unwrap_err()
            .contains("richtige Antwort"));
        assert!(pruefe_fehlbild(&z, "3 sek").is_err());
        assert!(pruefe_fehlbild(&z, "drei").is_err());

        let a = Erwartet::Auswahl { richtig: vec![1] };
        assert_eq!(pruefe_fehlbild(&a, "0"), Ok(()));
        assert!(pruefe_fehlbild(&a, "1")
            .unwrap_err()
            .contains("richtige Antwort"));
        assert!(pruefe_fehlbild(&a, "b").is_err());
    }

    // --- Serialization ---------------------------------------------------------

    #[test]
    fn bewertung_with_fehlbild_serializes() {
        let b = pruefe_mit_fehlbildern(&feder(), "2 sqrt(D/m)", &["2 sqrt(D/m)"]);
        let json = serde_json::to_value(&b).unwrap();
        assert_eq!(json["ergebnis"], "faktor_vorzeichen");
        assert_eq!(json["fehlbild"], 0);
        let b = serde_json::to_string(&pruefe(&feder(), "x")).unwrap();
        assert!(!b.contains("fehlbild"), "{b}");
    }

    #[test]
    fn ergebnis_serializes_like_format_md() {
        let names: Vec<String> = [
            Ergebnis::Richtig,
            Ergebnis::Falsch,
            Ergebnis::FaktorVorzeichen,
            Ergebnis::Einheit,
            Ergebnis::Unlesbar,
        ]
        .iter()
        .map(|e| serde_json::to_string(e).unwrap())
        .collect();
        assert_eq!(
            names,
            [
                "\"richtig\"",
                "\"falsch\"",
                "\"faktor_vorzeichen\"",
                "\"einheit\"",
                "\"unlesbar\""
            ]
        );
        let b = serde_json::to_string(&Bewertung::richtig()).unwrap();
        assert_eq!(b, r#"{"ergebnis":"richtig"}"#);
    }

    #[test]
    fn yaml_numbers_become_text() {
        let z: Erwartet =
            serde_yaml::from_str("art: zahl\nwert: 2\neinheit: 1\ntoleranz: 0.05\n").unwrap();
        assert_eq!(z, zahl(2.0, "1", Some("0.05")));
        let a: Erwartet =
            serde_yaml::from_str("art: ausdruck\nausdruck: x\nsymbole:\n  x: 1\neinheit: 1\n")
                .unwrap();
        assert_eq!(a, ausdruck("x", &[("x", "1")], "1"));
        let z: Erwartet = serde_yaml::from_str("art: zahl\nwert: 2\neinheit: m\n").unwrap();
        assert_eq!(z, zahl(2.0, "m", None));
    }

    #[test]
    fn factor_texts() {
        assert_eq!(faktor_text(2.0), "2");
        assert_eq!(faktor_text(-1.0), "−1");
        assert_eq!(faktor_text(0.5), "1/2");
        assert_eq!(faktor_text(std::f64::consts::PI), "π");
        assert_eq!(faktor_text(-2.0 * std::f64::consts::PI), "−2π");
        assert_eq!(faktor_text(1000.0), "10^3");
        assert_eq!(faktor_text(1e-3), "10^-3");
        assert_eq!(faktor_text(3.0), "3");
        assert_eq!(faktor_text(1.5), "3/2");
        assert_eq!(faktor_text(std::f64::consts::E), "2,7183");
    }

    #[test]
    fn right_hand_side_counts() {
        let r = |t: &str| rechte_seite(t).unwrap();
        assert_eq!(r("\\omega = \\sqrt{D/m}"), "\\sqrt{D/m}");
        assert_eq!(r("T \\approx 3,14 s"), "3,14 s");
        assert_eq!(r("T ≈ 3,14 s"), "3,14 s");
        assert_eq!(r("x"), "x");
        assert_eq!(r("$T = 3,14 s$"), "3,14 s");
        assert_eq!(r("\\omega_{0} = 2"), "2");
        assert_eq!(r("ω_0 = 2"), "2");
        assert_eq!(r("v_{\\text{max}} = 2"), "2");
        // A symbol as a function of a symbol.
        assert_eq!(r("x(t) = A\\cos(\\omega_0 t)"), "A\\cos(\\omega_0 t)");
        assert_eq!(r("\\varphi(t) = 2"), "2");
        assert_eq!(r("E_{kin}(v) = 2"), "2");
        // Anything else on the left is an error with a clear message.
        for links in [
            "x + 1 = 3",
            "2T = 3",
            "\\sqrt{x} = 2",
            "\\frac{a}{b} = 2",
            "f(x+1) = 2",
            "a = b = 2",
        ] {
            assert_eq!(
                rechte_seite(links).unwrap_err(),
                "Links vom „=“ darf nur ein Symbol stehen.",
                "{links}"
            );
        }
    }

    #[test]
    fn left_side_other_than_a_symbol_is_unreadable() {
        let e = zahl(3.1416, "s", None);
        assert_eq!(ergebnis(&e, "T = 3,14 s"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&e, "2T = 6,28 s"), Ergebnis::Unlesbar);
        assert_eq!(ergebnis(&feder(), "omega = sqrt(D/m)"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&feder(), "\\omega = \\sqrt{D/m}"),
            Ergebnis::Richtig
        );
        let b = pruefe(&feder(), "omega^2 = D/m");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.unwrap().contains("Links vom"));
        assert_eq!(
            ergebnis(&feder(), "omega(D) = sqrt(D/m)"),
            Ergebnis::Richtig
        );
        assert_eq!(ergebnis(&feder(), "ω₀ = sqrt(D/m)"), Ergebnis::Richtig);
    }

    #[test]
    fn ambiguous_slash_asks_for_brackets() {
        let f = ausdruck("omega/(2*pi)", &[("omega", "s^-1")], "s^-1");
        for richtig in [
            "omega/(2pi)",
            "\\frac{\\omega}{2\\pi}",
            "omega/2/pi",
            "\\omega/(2\\pi)",
        ] {
            assert_eq!(ergebnis(&f, richtig), Ergebnis::Richtig, "{richtig}");
        }
        for mehrdeutig in ["ω/2π", "\\omega/2\\pi", "omega/2 pi"] {
            let b = pruefe(&f, mehrdeutig);
            assert_eq!(b.ergebnis, Ergebnis::Unlesbar, "{mehrdeutig}");
            assert!(b.meldung.unwrap().contains("Mehrdeutig"), "{mehrdeutig}");
        }
        let n = ausdruck(
            "1/(2*pi)*sqrt(D/m)",
            &[("D", "kg s^-2"), ("m", "kg")],
            "s^-1",
        );
        assert_eq!(ergebnis(&n, "1/2pi sqrt(D/m)"), Ergebnis::Unlesbar);
        assert_eq!(ergebnis(&n, "1/(2pi) sqrt(D/m)"), Ergebnis::Richtig);
        let h = ausdruck(
            "hbar^2/(2*m)",
            &[("hbar", "J s"), ("m", "kg")],
            "J^2 s^2/kg",
        );
        assert_eq!(ergebnis(&h, "hbar^2/2m"), Ergebnis::Unlesbar);
        assert_eq!(ergebnis(&h, "\\frac{\\hbar^2}{2m}"), Ergebnis::Richtig);
        // The standard reading stays: `1/2 m v^2` is `m v^2/2`.
        let v = ausdruck("m*v^2/2", &[("m", "kg"), ("v", "m/s")], "J");
        assert_eq!(ergebnis(&v, "1/2 m v^2"), Ergebnis::Richtig);
        // A wrong answer stays wrong in every reading.
        assert_eq!(ergebnis(&f, "omega/3pi"), Ergebnis::FaktorVorzeichen);
        // An ambiguous expected expression is a lesson error.
        let kaputt = ausdruck("omega/2pi", &[("omega", "s^-1")], "s^-1");
        assert!(pruefe_erwartet(&kaputt).unwrap_err().contains("Mehrdeutig"));
    }

    #[test]
    fn tiny_expected_values() {
        let q = ausdruck("1.6e-19*U", &[("U", "V")], "V");
        assert_eq!(ergebnis(&q, "0*U"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&q, "2*1.6e-19*U"), Ergebnis::FaktorVorzeichen);
        assert_eq!(ergebnis(&q, "1,6 \\cdot 10^{-19} U"), Ergebnis::Richtig);
        let null = ausdruck("U - U", &[("U", "V")], "V");
        assert!(pruefe_erwartet(&null).unwrap_err().contains("0"));
    }

    #[test]
    fn antwort_block_rejects_unknown_fields_and_auswahl() {
        let r: Result<Erwartet, _> =
            serde_yaml::from_str("art: zahl\nwert: 2\neinheit: m\ntoleranz: 1%\nfoo: 1\n");
        assert!(r.is_err());
        let r: Result<Erwartet, _> = serde_yaml::from_str("art: auswahl\nrichtig: [1]\n");
        assert!(r.is_err());
        let r: Result<Erwartet, _> = serde_yaml::from_str(
            "art: ausdruck\nausdruck: x\nsymbole: {x: m}\neinheit: m\nwert: 2\n",
        );
        assert!(r.is_err());
    }

    #[test]
    fn number_formats_of_format_md() {
        let c = zahl(3e8, "m/s", None);
        assert_eq!(ergebnis(&c, "3e8 m/s"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&c, "3·10^8 m/s"), Ergebnis::Richtig);
        assert_eq!(
            ergebnis(&c, "3.0 \\cdot 10^{8}\\,\\mathrm{m/s}"),
            Ergebnis::Richtig
        );
        // No thousands separators: `3.000` is three, `3 000` and `3.000.000` are unreadable.
        let k = zahl(3000.0, "m", None);
        assert_eq!(ergebnis(&k, "3000 m"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&k, "3.000 m"), Ergebnis::FaktorVorzeichen);
        assert_eq!(ergebnis(&k, "3 000 m"), Ergebnis::Unlesbar);
        assert_eq!(ergebnis(&k, "3.000.000 m"), Ergebnis::Unlesbar);
    }

    #[test]
    fn empty_and_huge_input() {
        assert_eq!(ergebnis(&feder(), "   "), Ergebnis::Unlesbar);
        let huge = "(".repeat(5000);
        assert_eq!(ergebnis(&feder(), &huge), Ergebnis::Unlesbar);
        let deep = format!("{}D/m{}", "(".repeat(900), ")".repeat(900));
        assert_eq!(ergebnis(&feder(), &deep), Ergebnis::Unlesbar);
        let roots = format!("{}D", "\\sqrt".repeat(300));
        assert_eq!(ergebnis(&feder(), &roots), Ergebnis::Unlesbar);
    }

    /// Findings of earlier reviews, kept as regression tests.
    #[test]
    fn underscores_in_symbols_do_not_matter() {
        // Declared without underscore, typed as LaTeX.
        let s = ausdruck("v0*t", &[("v0", "m/s"), ("t", "s")], "m");
        assert_eq!(ergebnis(&s, "v_0 t"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "v_{0} t"), Ergebnis::Richtig);
        // `ab` could be the declared `a_b` or `a*b`, so it is not guessed.
        let s = ausdruck("a_b", &[("a", "m"), ("b", "m"), ("a_b", "m")], "m");
        assert_eq!(ergebnis(&s, "ab"), Ergebnis::Unlesbar);
        assert_eq!(ergebnis(&s, "a_b"), Ergebnis::Richtig);
        let at = ausdruck(
            "a*t",
            &[("a", "m/s^2"), ("t", "s"), ("a_t", "m/s^2")],
            "m/s",
        );
        let b = pruefe(&at, "at");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.as_deref().unwrap_or("").contains("a*t"), "{b:?}");
        assert_eq!(ergebnis(&at, "a t"), Ergebnis::Richtig);
        // Without a competing split `ab` is still the declared `a_b`.
        let s = ausdruck("a_b", &[("a_b", "m")], "m");
        assert_eq!(ergebnis(&s, "ab"), Ergebnis::Richtig);
        // Names that collide after normalising are refused up front.
        let doppelt = ausdruck("v0*t", &[("v_0", "m/s"), ("v0", "m/s"), ("t", "s")], "m");
        let fehler = pruefe_erwartet(&doppelt).unwrap_err();
        assert!(fehler.contains("nicht unterscheidbar"), "{fehler}");
    }

    #[test]
    fn exponent_does_not_swallow_declared_symbol() {
        let s = ausdruck("2*E_0", &[("E_0", "J")], "J");
        assert_eq!(ergebnis(&s, "2E0"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "2 E_0"), Ergebnis::Richtig);
        // Without such a symbol `E` stays the exponent.
        let z = zahl(2000.0, "J", None);
        assert_eq!(ergebnis(&z, "2E3 J"), Ergebnis::Richtig);
    }

    #[test]
    fn ambiguity_question_only_for_declared_symbols() {
        // `e` as Euler's number is no second reading of `me`.
        let s = ausdruck("m_e*c^2", &[("m", "kg"), ("m_e", "kg"), ("c", "m/s")], "J");
        assert_eq!(ergebnis(&s, "me c^2"), Ergebnis::Richtig);
        let v = ausdruck("v_e", &[("v", "m/s"), ("v_e", "m/s")], "m/s");
        assert_eq!(ergebnis(&v, "ve"), Ergebnis::Richtig);
        let t = ausdruck("T_e", &[("T", "K"), ("T_e", "K")], "K");
        assert_eq!(ergebnis(&t, "Te"), Ergebnis::Richtig);
        // A declared `e` is a second reading.
        let s = ausdruck("m_e", &[("m", "kg"), ("m_e", "kg"), ("e", "1")], "kg");
        let b = pruefe(&s, "me");
        assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
        assert!(b.meldung.as_deref().unwrap_or("").contains("m*e"), "{b:?}");
        // A typed `_` says which symbol is meant.
        let s = ausdruck("at", &[("a", "m/s^2"), ("t", "s"), ("at", "m/s")], "m/s");
        assert_eq!(ergebnis(&s, "a_t"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "at"), Ergebnis::Richtig);
        // `v0` is no split of declared symbols when `0` is a digit.
        let s = ausdruck("v_0", &[("v", "m/s"), ("v_0", "m/s")], "m/s");
        let b = pruefe(&s, "v0");
        assert_eq!(b.ergebnis, Ergebnis::Richtig, "{b:?}");
        // `1E3` stays the exponent next to a declared `E_0`.
        let s = ausdruck("1000*E_0", &[("E_0", "J")], "J");
        assert_eq!(ergebnis(&s, "1E3 E_0"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "1E3 E0"), Ergebnis::Richtig);
    }

    #[test]
    fn earlier_review_findings() {
        // Superscript exponents in numbers.
        let c = zahl(3e8, "m/s", None);
        assert_eq!(ergebnis(&c, "3·10⁸ m/s"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&c, "3×10⁸ m/s"), Ergebnis::Richtig);
        let klein = zahl(1.6e-19, "C", None);
        assert_eq!(ergebnis(&klein, "1,6·10⁻¹⁹ C"), Ergebnis::Richtig);
        // `\frac12` and `\sqrt2` take a single digit as argument.
        let w = ausdruck("1/2*m*v^2", &[("m", "kg"), ("v", "m/s")], "J");
        assert_eq!(ergebnis(&w, "\\frac12 m v^2"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&w, "1/2*m*v^2"), Ergebnis::Richtig);
        let r = ausdruck("sqrt(2)*x", &[("x", "1")], "1");
        assert_eq!(ergebnis(&r, "\\sqrt2 x"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&r, "sqrt(2*x)"), Ergebnis::Falsch);
        // Thin space, Greek prefix and \mathrm in one number.
        let f = zahl(3e-6, "F", None);
        assert_eq!(ergebnis(&f, "3\\,\\mu\\mathrm{F}"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&f, "3 µF"), Ergebnis::Richtig);
        // `wert: 0`: every multiple of 0 is 0, so there is no factor search.
        let null = zahl(0.0, "m", Some("0.01"));
        assert_eq!(ergebnis(&null, "0 m"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&null, "5 m"), Ergebnis::Falsch);
        assert_eq!(ergebnis(&null, "-3 m"), Ergebnis::Falsch);
        // `v_0` as a symbol, also written as LaTeX.
        let s = ausdruck("v_0*t", &[("v_0", "m/s"), ("t", "s")], "m");
        assert_eq!(pruefe_erwartet(&s), Ok(()));
        assert_eq!(ergebnis(&s, "v_0 t"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "v_{0} t"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "v0 t"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "v0t"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "t v_0"), Ergebnis::Richtig);
        assert_eq!(ergebnis(&s, "2 v_0 t"), Ergebnis::FaktorVorzeichen);
    }
}
