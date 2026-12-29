//! Larger formulas stand on the board (FW1): a small thing like „durch x²“ the tutor may only say,
//! but a formula with more than one operator, a fraction, root, integral or sum that he writes or
//! says in the chat must stand on the whiteboard too. The rule is the core's: after his answer the
//! program lays every such formula that does not lie there yet as a tile of its own.

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use super::{abgelehnt, platz, BrettStand};
use crate::error::Result;
use crate::{Id, Vault};

/// Any of these makes a formula large on its own.
const GROSS: &[&str] = &[
    "\\frac", "\\dfrac", "\\tfrac", "\\sqrt", "\\int", "\\oint", "\\iint", "\\iiint", "\\sum",
    "\\prod", "\\lim",
];
/// Operators and relations as commands; `\le` also counts `\left`, which [`operatoren`] leaves out.
const BEFEHLE: &[&str] = &[
    "\\cdot", "\\times", "\\pm", "\\mp", "\\div", "\\approx", "\\neq", "\\propto", "\\leq",
    "\\geq", "\\le", "\\ge", "\\equiv", "\\sim",
];

fn operatoren(f: &str) -> usize {
    let ohne = f.replace("\\left", "").replace("\\right", "");
    let zeichen = ohne.chars().filter(|c| "+-=<>/".contains(*c)).count();
    let mut befehle = 0;
    let mut rest = ohne.as_str();
    while let Some(i) = rest.find('\\') {
        rest = &rest[i..];
        let name_ende = rest[1..]
            .find(|c: char| !c.is_ascii_alphabetic())
            .map_or(rest.len(), |n| n + 1);
        if BEFEHLE.contains(&&rest[..name_ende]) {
            befehle += 1;
        }
        rest = &rest[name_ende.max(1)..];
    }
    zeichen + befehle
}

/// Whether formula `f` (LaTeX without `$`) is more than a small thing: more than one operator, or
/// a fraction, root, integral, sum, product or limit.
pub fn ist_gross(f: &str) -> bool {
    GROSS.iter().any(|g| f.contains(g)) || operatoren(f) > 1
}

/// Where `marke` first stands in `text` without a backslash masking it (`\$`; `\\$` is not masked).
fn unmaskiert(text: &str, marke: &str) -> Option<usize> {
    let mut maskiert = false;
    text.char_indices()
        .find(|&(i, c)| {
            if maskiert {
                maskiert = false;
                return false;
            }
            maskiert = c == '\\';
            text[i..].starts_with(marke)
        })
        .map(|(i, _)| i)
}

/// The formula that opens with the `$` at the start of `text`, and its length with the dollars.
/// The rules are the chat's (`app/src/markdown/render.ts`): in `$…$` no space next to the dollars
/// and no digit after them, else a `$` is a dollar sign.
fn formel_am_anfang(text: &str) -> Option<(&str, usize)> {
    if let Some(innen) = text.strip_prefix("$$") {
        if let Some(n) = unmaskiert(innen, "$$").filter(|n| *n > 0) {
            return Some((&innen[..n], n + 4));
        }
    }
    let innen = text.strip_prefix('$')?;
    let n = unmaskiert(innen, "$")?;
    let f = &innen[..n];
    (!f.is_empty()
        && !f.starts_with(char::is_whitespace)
        && !f.ends_with(char::is_whitespace)
        && !innen[n + 1..].starts_with(|c: char| c.is_ascii_digit()))
    .then_some((f, n + 2))
}

/// The large formulas of `text` in `$…$` or `$$…$$`, each once, in order.
pub fn grosse_formeln(text: &str) -> Vec<String> {
    let mut aus: Vec<String> = Vec::new();
    let mut rest = text;
    while let Some(i) = unmaskiert(rest, "$") {
        rest = &rest[i..];
        let Some((f, laenge)) = formel_am_anfang(rest) else {
            rest = &rest[1..];
            continue;
        };
        rest = &rest[laenge..];
        let f = f.trim();
        // A tile holds exactly one `$…$`: a display formula with dollars inside cannot be one, and
        // the board would turn down the whole answer for it.
        if ist_gross(f) && unmaskiert(f, "$").is_none() && !aus.iter().any(|a| a == f) {
            aus.push(f.to_string());
        }
    }
    aus
}

/// A formula as compared: without spaces, braces, `$` and the tutor's term marks.
fn vergleichbar(f: &str) -> String {
    super::abschluss::ohne_marken(f)
        .chars()
        .filter(|c| !c.is_whitespace() && !"{}$".contains(*c))
        .collect()
}

/// Every formula that lies on the board, as compared.
fn auf_dem_brett(st: &BrettStand) -> Vec<String> {
    let text = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or_default().to_string();
    st.elemente
        .iter()
        .flat_map(|l| {
            let el = &l.element;
            let mut fs = vec![text(el.get("formel"))];
            for z in el
                .get("zeilen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                // A row of a `formel` has its own `formel` (FG1), one of a `rechnung` two sides.
                let zeichen = z.get("zeichen").and_then(Value::as_str).unwrap_or("=");
                fs.push(match z.get("formel") {
                    Some(f) => text(Some(f)),
                    None => format!("{}{zeichen}{}", text(z.get("links")), text(z.get("rechts"))),
                });
            }
            fs
        })
        .map(|f| vergleichbar(&f))
        .filter(|f| !f.is_empty())
        .collect()
}

/// The large formulas of `text` that do not stand on the board yet, also not as part of a line.
pub fn fehlende(st: &BrettStand, text: &str) -> Vec<String> {
    let da = auf_dem_brett(st);
    grosse_formeln(text)
        .into_iter()
        .filter(|f| {
            let v = vergleichbar(f);
            !da.iter().any(|d| d.contains(&v))
        })
        .collect()
}

/// Lays each large formula of the tutor's answer `text` that board `brett` lacks as a `formel` of
/// the tutor, placed as his tiles are; how many it laid.
pub fn auflegen(
    vault: &Vault,
    brett: &str,
    text: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<usize> {
    Ok(lege_aus(vault, brett, |st| fehlende(st, text), jetzt)?.0)
}

/// Like [`auflegen`], and also writes a single orange `zeigen` pointer step on the newly laid
/// tile(s) (max. 2) unless a block, open question or active lesson block owns the board since `seit`.
pub fn auflegen_und_zeigen(
    vault: &Vault,
    brett: &str,
    text: &str,
    seit: DateTime<FixedOffset>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(usize, bool)> {
    let (n, ids) = lege_aus(vault, brett, |st| fehlende(st, text), jetzt)?;
    let gezeigt = zeige_seit(vault, brett, &ids, seit, jetzt)?;
    Ok((n, gezeigt))
}

/// [`auflegen`] for what the tutor's voice said in Live (FW1, Folgestück): the transcript has no
/// LaTeX, so the core reads the formulas from the words ([`gesprochene_formeln`]). One counts as
/// standing when a formula on the board has all its letters and numbers: the voice says a formula
/// shown in its own words, and a second tile of it would only be in the way.
pub fn auflegen_gesprochen(
    vault: &Vault,
    brett: &str,
    worte: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<usize> {
    Ok(lege_aus_gesprochen(vault, brett, worte, jetzt)?.0)
}

/// Like [`auflegen_gesprochen`], and also highlights the newly laid tile(s) synchronously via
/// [`zeige_seit`].
pub fn auflegen_gesprochen_und_zeigen(
    vault: &Vault,
    brett: &str,
    worte: &str,
    seit: DateTime<FixedOffset>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(usize, bool)> {
    let (n, ids) = lege_aus_gesprochen(vault, brett, worte, jetzt)?;
    let gezeigt = zeige_seit(vault, brett, &ids, seit, jetzt)?;
    Ok((n, gezeigt))
}

fn lege_aus_gesprochen(
    vault: &Vault,
    brett: &str,
    worte: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<(usize, Vec<String>)> {
    lege_aus(
        vault,
        brett,
        |st| {
            let da: Vec<Vec<String>> = auf_dem_brett(st).iter().map(|f| bausteine(f)).collect();
            gesprochene_formeln(worte)
                .into_iter()
                .filter(|f| {
                    let b = bausteine(&vergleichbar(f));
                    !da.iter().any(|d| enthaelt(d, &b))
                })
                .collect()
        },
        jetzt,
    )
}

/// Shows up to two newly laid formula tiles with a single orange `zeigen` pointer block so the
/// camera, pointer and highlight focus on them. Skipped when `kacheln` is empty, an open question
/// exists (a second `wb_block` would close it in the UI), any `wb_block` was already written
/// since `seit` (it is the turn's block and must not be replaced by `letzterBlock`), or an active
/// lesson block owns the board.
pub fn zeige_seit(
    vault: &Vault,
    brett: &str,
    kacheln: &[String],
    seit: DateTime<FixedOffset>,
    jetzt: DateTime<FixedOffset>,
) -> Result<bool> {
    if kacheln.is_empty() {
        return Ok(false);
    }
    if super::protokoll::offene_frage_zeile(vault, brett)?.is_some() {
        return Ok(false);
    }
    let laufend = super::plan::laufend(vault, brett)?;
    if laufend.is_some() && !super::plan::nur_zeigen(vault, brett)? {
        return Ok(false);
    }
    let seit_ms = seit.timestamp_millis();
    let verlauf = super::protokoll::lesen(vault, Some(brett))?;
    let schon_block_oder_frage = verlauf.iter().any(|e| {
        let art = e.get("art").and_then(Value::as_str);
        let danach = e
            .get("t")
            .and_then(Value::as_str)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .is_some_and(|dt| dt.timestamp_millis() >= seit_ms);
        danach && matches!(art, Some("wb_frage" | "wb_block"))
    });
    if schon_block_oder_frage {
        return Ok(false);
    }
    let zeiger: Vec<super::block::Zeiger> = kacheln
        .iter()
        .take(2)
        .map(|k| super::block::Zeiger {
            art: super::block::ZeigerArt::Zeigen,
            stelle: super::block::Stelle {
                kachel: k.clone(),
                zeile: None,
                marke: None,
                punkt: None,
            },
            nach: None,
            farbe: Some(super::Farbe::Orange),
            regler: None,
            wert: None,
        })
        .collect();
    let block = super::block::Block {
        id: Id::new().to_string(),
        thema: None,
        kacheln: Vec::new(),
        schritte: vec![super::block::BlockSchritt {
            kachel: kacheln[0].clone(),
            zeile: None,
            satz: None,
            zeiger,
            teil: None,
        }],
        art: None,
        genauigkeit: Some(super::arten::Genauigkeit::Normal),
        quelle: None,
        ersetzt: false,
    };
    let ev = super::protokoll::block_ereignis(&block, brett);
    super::protokoll::schreibe(vault, ev, jetzt)?;
    Ok(true)
}

fn lege_aus(
    vault: &Vault,
    brett: &str,
    waehle: impl FnOnce(&BrettStand) -> Vec<String>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(usize, Vec<String>)> {
    let mut gelegt = 0usize;
    let mut vorher: Vec<(String, Value)> = Vec::new();
    // Read, deduplicate, place and append under the board's lock so concurrent writers cannot lay
    // the same formula twice or pick overlapping coordinates.
    let (_, nachher) = super::anhaengen_mit_stand(
        vault,
        brett,
        |st| {
            let formeln = waehle(st);
            if formeln.is_empty() {
                return Ok(Vec::new());
            }
            vorher = st
                .elemente
                .iter()
                .filter_map(|l| {
                    let id = l.element.get("id")?.as_str()?.to_string();
                    Some((id, Value::Object(l.element.clone())))
                })
                .collect();
            let mut liegt = platz::liegt(st, &super::gezeigt(vault, brett, jetzt));
            // KW2: not where a lesson keeps room for a step to come.
            let (frei, buchstaben) = super::plan::freigehalten_mit_buchstaben(vault, brett)?;
            liegt.extend(frei);
            let mut els: Vec<Value> = formeln
                .iter()
                .map(|f| json!({"art": "formel", "id": Id::new().to_string(), "formel": format!("${f}$"), "x": 0, "y": 0}))
                .collect();
            platz::lege_block(
                liegt,
                els.iter_mut().filter_map(Value::as_object_mut).collect(),
                Some(st),
                &buchstaben,
                None,
            )
            .map_err(abgelehnt)?;
            gelegt = formeln.len();
            Ok(els
                .into_iter()
                .map(
                    |el| match json!({"art": "brett_lege", "element": el, "wer": "tutor"}) {
                        Value::Object(e) => e,
                        _ => unreachable!(),
                    },
                )
                .collect())
        },
        jetzt,
    )?;
    if gelegt == 0 {
        return Ok((0, Vec::new()));
    }
    // `fortschreiben::zusammenfassen` may fold new `formel` tiles into one `rechnung` tile, so
    // collect the real IDs that were added or updated in the resulting board state.
    let ziel_ids: Vec<String> = nachher
        .elemente
        .iter()
        .filter_map(|l| {
            let id = l.element.get("id")?.as_str()?;
            let wert = Value::Object(l.element.clone());
            let geaendert = match vorher.iter().find(|(vid, _)| vid == id) {
                None => true,
                Some((_, alt)) => alt != &wert,
            };
            geaendert.then(|| id.to_string())
        })
        .collect();
    Ok((gelegt, ziel_ids))
}

/// The letters, Greek commands and numbers of a formula as compared, sorted.
fn bausteine(f: &str) -> Vec<String> {
    let z: Vec<char> = f.chars().collect();
    let mut aus = Vec::new();
    let mut i = 0;
    while i < z.len() {
        if z[i] == '\\' {
            let n = z[i + 1..]
                .iter()
                .take_while(|c| c.is_ascii_alphabetic())
                .count();
            let name: String = z[i + 1..i + 1 + n].iter().collect();
            let griechisch = name.trim_start_matches("var");
            if super::block::griechisch(griechisch).is_some() || name == "hbar" {
                aus.push(griechisch.to_string());
            }
            i += 1 + n.max(1);
        } else if z[i].is_ascii_alphanumeric() {
            aus.push(z[i].to_string());
            i += 1;
        } else {
            i += 1;
        }
    }
    aus.sort();
    aus
}

/// Whether sorted `gross` has every piece of sorted `klein`, as often.
fn enthaelt(gross: &[String], klein: &[String]) -> bool {
    let mut g = gross.iter().peekable();
    klein.iter().all(|k| loop {
        match g.next() {
            Some(x) if x == k => break true,
            Some(x) if x < k => continue,
            _ => break false,
        }
    })
}

/// A word of a spoken formula.
#[derive(Debug, Clone, PartialEq)]
enum Wort {
    /// A letter, Greek letter or number, as LaTeX.
    Zeichen(String),
    /// `=`, `+`, `-`, `\cdot`.
    Rechen(&'static str),
    /// „durch“: a fraction of what stands before and after it on its side.
    Durch,
    /// „hoch“: the next sign is the exponent.
    Hoch,
    /// „Quadrat“, „Kubik“: `^2`, `^3` on the sign before.
    Potenz(&'static str),
    /// „Wurzel aus“, „Integral“, „Summe“: before the next sign.
    Vor(&'static str),
    /// „null“ after a sign: its index 0; „quer“ after h: ħ; „Vektor“ before a sign.
    Index,
    Quer,
    Vektor,
}

fn zahl(w: &str) -> Option<&'static str> {
    Some(match w {
        "eins" | "ein" => "1",
        "zwei" => "2",
        "drei" => "3",
        "vier" => "4",
        "fünf" => "5",
        "sechs" => "6",
        "sieben" => "7",
        "acht" => "8",
        "neun" => "9",
        "zehn" => "10",
        "halbe" | "halb" => "\\tfrac12",
        _ => return None,
    })
}

/// The German name of a Greek letter as LaTeX; capitalised by the transcript or not.
fn griechisch_latex(w: &str) -> Option<String> {
    let name = match w {
        "epsilon" => "varepsilon",
        "my" | "mü" => "mu",
        "ny" | "nü" => "nu",
        "phi" | "fi" => "varphi",
        "alpha" | "beta" | "gamma" | "delta" | "eta" | "theta" | "kappa" | "lambda" | "xi"
        | "pi" | "rho" | "sigma" | "tau" | "chi" | "psi" | "omega" | "nabla" => w,
        _ => return None,
    };
    Some(format!("\\{name}"))
}

fn wort(w: &str, roh: &str) -> Option<Wort> {
    Some(match w {
        "gleich" => Wort::Rechen("="),
        "plus" => Wort::Rechen("+"),
        "minus" => Wort::Rechen("-"),
        "mal" => Wort::Rechen("\\cdot"),
        "durch" => Wort::Durch,
        "hoch" => Wort::Hoch,
        "quadrat" => Wort::Potenz("2"),
        "kubik" => Wort::Potenz("3"),
        "wurzel" => Wort::Vor("\\sqrt"),
        "integral" => Wort::Vor("\\int"),
        "summe" => Wort::Vor("\\sum"),
        "null" => Wort::Index,
        "quer" => Wort::Quer,
        "vektor" => Wort::Vektor,
        "unendlich" => Wort::Zeichen("\\infty".into()),
        _ if roh.chars().count() == 1 && roh.chars().all(|c| c.is_ascii_alphabetic()) => {
            Wort::Zeichen(roh.to_string())
        }
        _ if roh.chars().all(|c| c.is_ascii_digit()) => Wort::Zeichen(roh.to_string()),
        _ => match (zahl(w), griechisch_latex(w)) {
            (Some(z), _) => Wort::Zeichen(z.to_string()),
            (_, Some(g)) => Wort::Zeichen(g),
            _ => return None,
        },
    })
}

/// One run of formula words as LaTeX: signs joined, `null` as index, `durch` as a fraction of its
/// side of `=`.
fn als_latex(woerter: &[Wort]) -> String {
    // Signs with what binds to them, then operators between.
    let mut teile: Vec<String> = Vec::new();
    let mut vor: Option<&str> = None;
    let mut vektor = false;
    let mut hoch = false;
    for w in woerter {
        match w {
            Wort::Zeichen(z) => {
                let mut z = if vektor {
                    format!("\\vec{{{z}}}")
                } else {
                    z.clone()
                };
                vektor = false;
                if let Some(v) = vor.take() {
                    z = if v == "\\sqrt" {
                        format!("\\sqrt{{{z}}}")
                    } else {
                        format!("{v} {z}")
                    };
                }
                if hoch {
                    hoch = false;
                    if let Some(l) = teile.last_mut() {
                        l.push_str(&format!("^{{{z}}}"));
                        continue;
                    }
                }
                teile.push(z);
            }
            Wort::Index => {
                if let Some(l) = teile.last_mut() {
                    l.push_str("_0");
                }
            }
            Wort::Quer => {
                if let Some(l) = teile.last_mut().filter(|l| l.as_str() == "h") {
                    *l = "\\hbar".into();
                }
            }
            Wort::Potenz(p) => {
                if let Some(l) = teile.last_mut() {
                    l.push_str(&format!("^{p}"));
                }
            }
            Wort::Hoch => hoch = true,
            Wort::Vektor => vektor = true,
            Wort::Vor(v) => vor = Some(v),
            Wort::Rechen(r) => teile.push(r.to_string()),
            Wort::Durch => teile.push("/".into()),
        }
    }
    teile
        .split(|t| t == "=")
        .map(|seite| {
            let seite = seite.join(" ");
            match seite.split_once(" / ") {
                Some((z, n)) => format!("\\frac{{{z}}}{{{}}}", n.replace(" / ", " ")),
                None => seite,
            }
        })
        .collect::<Vec<_>>()
        .join(" = ")
}

/// The large formulas the tutor's voice said in `worte` (a transcript, no LaTeX), as LaTeX, each
/// once: a run of formula words („E gleich Q durch vier Pi Epsilon null r Quadrat“) that is large
/// by [`ist_gross`]. Small things („durch x Quadrat“) stay said only.
pub fn gesprochene_formeln(worte: &str) -> Vec<String> {
    let mut aus: Vec<String> = Vec::new();
    let mut lauf: Vec<Wort> = Vec::new();
    let mut fertig = |lauf: &mut Vec<Wort>| {
        // An operator at either end belongs to the sentence, not the formula („durch x Quadrat“).
        while matches!(
            lauf.first(),
            Some(Wort::Rechen(_) | Wort::Durch | Wort::Hoch)
        ) {
            lauf.remove(0);
        }
        while matches!(
            lauf.last(),
            Some(Wort::Rechen(_) | Wort::Durch | Wort::Hoch | Wort::Vor(_) | Wort::Vektor)
        ) {
            lauf.pop();
        }
        let zeichen = lauf
            .iter()
            .filter(|w| matches!(w, Wort::Zeichen(_)))
            .count();
        if zeichen >= 2 {
            let f = als_latex(lauf);
            if ist_gross(&f) && !aus.contains(&f) {
                aus.push(f);
            }
        }
        lauf.clear();
    };
    let roh: Vec<&str> = worte.split_whitespace().collect();
    let mut i = 0;
    while i < roh.len() {
        let r = roh[i];
        let ende = r.ends_with(['.', ',', '?', '!', ';', ':']);
        let r = r.trim_matches(|c: char| !c.is_alphanumeric());
        let w = r.to_lowercase();
        // „ist gleich“, „geteilt durch“, „Wurzel aus“: the first word only leads in.
        let naechstes = roh.get(i + 1).map(|n| {
            n.trim_matches(|c: char| !c.is_alphanumeric())
                .to_lowercase()
        });
        let leitet = matches!(
            (w.as_str(), naechstes.as_deref()),
            ("ist", Some("gleich")) | ("geteilt", Some("durch"))
        ) || (w == "aus" && matches!(lauf.last(), Some(Wort::Vor(_))));
        match (leitet, wort(&w, r)) {
            (true, _) => {}
            (false, Some(x)) => lauf.push(x),
            (false, None) => fertig(&mut lauf),
        }
        if ende {
            fertig(&mut lauf);
        }
        i += 1;
    }
    fertig(&mut lauf);
    aus
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_things_may_be_said_larger_formulas_are_large() {
        for klein in ["x^2", "E = mc^2", "\\vec E", "\\varepsilon_0", "-q"] {
            assert!(!ist_gross(klein), "{klein}");
        }
        for gross in [
            "E = \\frac{Q}{4\\pi\\varepsilon_0 r^2}",
            "a = b + c",
            "\\int_0^1 x\\,dx",
            "\\sum_n a_n",
            "F = q \\cdot E \\cdot r",
            "\\sqrt{2}",
        ] {
            assert!(ist_gross(gross), "{gross}");
        }
        // `\left(` is a bracket, not `\le`.
        assert!(!ist_gross("\\left( x \\right)^2"));
    }

    #[test]
    fn finds_each_large_formula_of_a_text_once() {
        let t = "Teil durch $x^2$. Dann gilt $$E = \\frac{Q}{r^2}$$ und wieder $E = \\frac{Q}{r^2}$, offen $a+b+c";
        assert_eq!(grosse_formeln(t), vec!["E = \\frac{Q}{r^2}".to_string()]);
    }

    #[test]
    fn reads_dollars_as_the_chat_does() {
        let e = r"E = \frac{Q}{4\pi r^2}";
        for (text, soll) in [
            // Masked dollars are text, before a formula and inside one.
            (r"Preis 5 \$ und dann $E = \frac{Q}{4\pi r^2}$", vec![e]),
            (r"$K = 5\$ + 3\$$, also mehr", vec![r"K = 5\$ + 3\$"]),
            (r"$$K = 5\$ + 3\$$$", vec![r"K = 5\$ + 3\$"]),
            // Two backslashes are one real backslash: the dollar after them counts.
            (r"Zeile\\$E = \frac{Q}{4\pi r^2}$", vec![e]),
            (r"Zeile\\\$E = \frac{Q}{4\pi r^2}$", vec![]),
            // Formulas side by side.
            (r"$a$$$E = \frac{Q}{4\pi r^2}$$", vec![e]),
            (r"$$E = \frac{Q}{4\pi r^2}$$$a+b+c$", vec![e, "a+b+c"]),
            (r"$a+b+c$$E = \frac{Q}{4\pi r^2}$", vec!["a+b+c", e]),
            // Not closed, or a price without a mask: text, and what follows is still read.
            (r"$E = \frac{Q}{4\pi r^2}$ und $a+b+c", vec![e]),
            (r"$E = \frac{Q}{4\pi r^2}$ und $$a+b+c", vec![e]),
            (r"$$ offen, dann $E = \frac{Q}{4\pi r^2}$", vec![e]),
            (r"Kostet 5 $, $6 oder $7, $E = \frac{Q}{4\pi r^2}$", vec![e]),
            ("$", vec![]),
            ("$$$$", vec![]),
            // Dollars inside a display formula: no tile could hold it.
            (
                r"$$a+b+c \text{ mit $m$}$$ und $\sqrt{2}$",
                vec![r"\sqrt{2}"],
            ),
            // Each once, small ones not.
            (
                r"$a+b+c$, $x^2$, $$ a+b+c $$, $E = mc^2$, $a+b+c$",
                vec!["a+b+c"],
            ),
        ] {
            assert_eq!(grosse_formeln(text), soll, "{text}");
        }
    }

    #[test]
    fn lays_a_formula_with_a_masked_dollar_as_one_tile() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-05T15:00:00+01:00").unwrap();
        let antwort = r"Für 5 \$ gilt $K = 5\$ + 3\$$.";
        assert_eq!(auflegen(&v, &id, antwort, jetzt).unwrap(), 1);
        let st = super::super::lesen(&v, &id).unwrap();
        assert_eq!(st.elemente[0].element["formel"], r"$K = 5\$ + 3\$$");
        assert_eq!(auflegen(&v, &id, antwort, jetzt).unwrap(), 0);
    }

    #[test]
    fn lays_what_the_board_lacks_once_and_nothing_that_stands_there() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-05T15:00:00+01:00").unwrap();
        let antwort = "Mit $E = \\frac{Q}{4\\pi r^2}$ und $x^2$ folgt das.";
        assert_eq!(auflegen(&v, &id, antwort, jetzt).unwrap(), 1);
        let st = super::super::lesen(&v, &id).unwrap();
        let formeln: Vec<_> = st.elemente.iter().map(|l| l.element.clone()).collect();
        assert_eq!(formeln.len(), 1, "{formeln:?}");
        assert!(serde_json::to_string(&formeln[0])
            .unwrap()
            .contains("frac{Q}"));
        // Said again, it stands already: nothing new, also with other spaces.
        assert_eq!(
            auflegen(&v, &id, "Also $E=\\frac{Q}{4\\pi r^2}$.", jetzt).unwrap(),
            0
        );
        assert_eq!(super::super::lesen(&v, &id).unwrap().elemente.len(), 1);
    }

    #[test]
    fn reads_a_spoken_formula_and_leaves_small_things_said() {
        assert_eq!(
            gesprochene_formeln(
                "Also ist E gleich Q durch vier Pi Epsilon null r Quadrat, das ist Gauß."
            ),
            vec!["E = \\frac{Q}{4 \\pi \\varepsilon_0 r^2}".to_string()]
        );
        assert!(gesprochene_formeln("Teil das durch x Quadrat und fertig.").is_empty());
        assert!(gesprochene_formeln("Hier gilt E gleich m c Quadrat.").is_empty());
        assert!(
            gesprochene_formeln("Wir gehen durch die Kugel, gleich danach mal schauen.").is_empty()
        );
        assert_eq!(
            gesprochene_formeln("Die Energie ist E gleich h quer mal Omega plus E null."),
            vec!["E = \\hbar \\cdot \\omega + E_0".to_string()]
        );
        assert_eq!(
            gesprochene_formeln("Nimm die Wurzel aus zwei mal a."),
            vec!["\\sqrt{2} \\cdot a".to_string()]
        );
    }

    #[test]
    fn lays_a_spoken_formula_only_when_no_formula_on_the_board_has_its_signs() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-05T15:00:00+01:00").unwrap();
        let gesagt = "Dann ist E gleich Q durch vier Pi Epsilon null r Quadrat.";
        assert_eq!(auflegen_gesprochen(&v, &id, gesagt, jetzt).unwrap(), 1);
        let st = super::super::lesen(&v, &id).unwrap();
        assert!(serde_json::to_string(&st.elemente[0].element)
            .unwrap()
            .contains("varepsilon_0"));
        // Said again in other words of the same signs: it stands.
        assert_eq!(
            auflegen_gesprochen(
                &v,
                &id,
                "Also E gleich Q geteilt durch vier Pi Epsilon null r Quadrat.",
                jetzt
            )
            .unwrap(),
            0
        );
        assert_eq!(super::super::lesen(&v, &id).unwrap().elemente.len(), 1);
    }

    #[test]
    fn vergleichbar_strips_html_class_names_and_auflegen_uses_board_lock() {
        assert_eq!(
            vergleichbar(r"\htmlClass{t-force}{E} = \frac{\htmlClass{t-q}{Q}}{4\pi r^2}"),
            vergleichbar(r"E = \frac{Q}{4\pi r^2}")
        );
        assert_eq!(
            vergleichbar(r"\htmlClass{t-a}{\htmlClass{t-b}{c}} + d"),
            vergleichbar(r"c + d")
        );
        assert_eq!(
            vergleichbar(r"\htmlClass{t-f}{f = \left\{ x \right.}"),
            vergleichbar(r"f = \left\{ x \right.")
        );

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-05T15:00:00+01:00").unwrap();
        let marked = r"$\htmlClass{t-e}{E} = \frac{\htmlClass{t-q}{Q}}{4\pi r^2}$";
        let el = match json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {"art": "zeile", "id": Id::new().to_string(), "rechnung": "r-1", "formel": marked, "warum": "Ansatz", "x": 0, "y": 0}
        }) {
            Value::Object(e) => e,
            _ => unreachable!(),
        };
        super::super::anhaengen(&v, &id, el, jetzt).unwrap();
        assert_eq!(
            auflegen(&v, &id, r"Mit $E = \frac{Q}{4\pi r^2}$ folgt das.", jetzt).unwrap(),
            0
        );
        assert_eq!(super::super::lesen(&v, &id).unwrap().elemente.len(), 1);

        // Hold the board lock while another thread runs `auflegen`, append the formula meanwhile,
        // and verify `auflegen` sees the new tile once unlocked instead of duplicating it.
        let (ordner, _) = super::super::finde(&v, &id).unwrap();
        let sperre = super::super::sperre(&v, id.parse().unwrap()).unwrap();
        let v_bg = Vault::open(dir.path()).unwrap();
        let id_bg = id.clone();
        let handle = std::thread::spawn(move || {
            auflegen(&v_bg, &id_bg, r"Neu: $F = \frac{m \cdot a}{2}$", jetzt)
        });
        std::thread::sleep(std::time::Duration::from_millis(80));
        let concurrent = match json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {"art": "formel", "id": Id::new().to_string(), "formel": r"$F = \frac{m \cdot a}{2}$", "x": 40, "y": 0}
        }) {
            Value::Object(e) => e,
            _ => unreachable!(),
        };
        crate::log::append_many(&ordner, "pc", vec![concurrent]).unwrap();
        drop(sperre);
        assert_eq!(handle.join().unwrap().unwrap(), 0);
        assert_eq!(super::super::lesen(&v, &id).unwrap().elemente.len(), 2);
    }

    #[test]
    fn auflegen_und_zeigen_highlights_new_formula_and_respects_existing_pointer_or_question() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let seit = chrono::DateTime::parse_from_rfc3339("2026-12-27T10:00:00+01:00").unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-27T10:00:05+01:00").unwrap();

        // Fresh board: WB2 folds consecutive equation tiles into one `rechnung` tile, and
        // `auflegen_und_zeigen` writes 1 pure `zeigen` highlight block on that real tile ID.
        let (n, gezeigt) = auflegen_und_zeigen(
            &v,
            &id,
            "Die Energie ist $E = \\frac{1}{2} m v^2$ und $p = m \\cdot v + 0$.",
            seit,
            jetzt,
        )
        .unwrap();
        assert_eq!(n, 2);
        assert!(gezeigt);
        let st = super::super::lesen(&v, &id).unwrap();
        assert_eq!(st.elemente.len(), 1);
        assert_eq!(st.elemente[0].element["art"], "rechnung");
        let k0 = st.elemente[0].element["id"].as_str().unwrap().to_string();
        let verlauf = super::super::protokoll::lesen(&v, Some(&id)).unwrap();
        let bloecke: Vec<_> = verlauf.iter().filter(|e| e["art"] == "wb_block").collect();
        assert_eq!(bloecke.len(), 1);
        assert_eq!(bloecke[0]["kacheln"], json!([]));
        let zeiger = bloecke[0]["schritte"][0]["zeiger"].as_array().unwrap();
        assert_eq!(zeiger.len(), 1);
        assert_eq!(zeiger[0]["art"], "zeigen");
        assert_eq!(zeiger[0]["farbe"], "orange");
        assert_eq!(zeiger[0]["stelle"]["kachel"], k0);

        // Same formulas again: nothing laid, nothing shown.
        assert_eq!(
            auflegen_und_zeigen(
                &v,
                &id,
                "Nochmal $E = \\frac{1}{2} m v^2$.",
                jetzt,
                jetzt + chrono::Duration::seconds(5),
            )
            .unwrap(),
            (0, false)
        );

        // Tutor already pointed in this turn: formula is laid, no duplicate highlight block.
        let t2_seit = jetzt + chrono::Duration::seconds(10);
        let t2_jetzt = t2_seit + chrono::Duration::seconds(2);
        let mut ev = super::super::protokoll::block_ereignis(
            &super::super::block::Block {
                id: Id::new().to_string(),
                thema: None,
                kacheln: Vec::new(),
                schritte: vec![super::super::block::BlockSchritt {
                    kachel: k0.clone(),
                    zeile: None,
                    satz: None,
                    zeiger: vec![super::super::block::Zeiger {
                        art: super::super::block::ZeigerArt::Farbe,
                        stelle: super::super::block::Stelle {
                            kachel: k0.clone(),
                            zeile: None,
                            marke: None,
                            punkt: None,
                        },
                        nach: None,
                        farbe: Some(super::super::Farbe::Accent),
                        regler: None,
                        wert: None,
                    }],
                    teil: None,
                }],
                art: None,
                genauigkeit: Some(super::super::arten::Genauigkeit::Normal),
                quelle: None,
                ersetzt: false,
            },
            &id,
        );
        ev.insert("t".into(), json!(t2_seit.to_rfc3339()));
        super::super::protokoll::schreibe(&v, ev, t2_seit).unwrap();
        let (n, gezeigt) = auflegen_und_zeigen(
            &v,
            &id,
            "Neu dazu: $F = \\frac{m \\cdot a}{2}$.",
            t2_seit,
            t2_jetzt,
        )
        .unwrap();
        assert_eq!((n, gezeigt), (1, false));

        // Tutor already wrote a block with sentences and NO pointers in this turn: do not replace
        // it with an auto-highlight block (letzterBlock would cut off the spoken steps).
        let t2b_seit = t2_jetzt + chrono::Duration::seconds(10);
        let t2b_jetzt = t2b_seit + chrono::Duration::seconds(2);
        let satz_block_id = Id::new().to_string();
        let mut ev_satz = super::super::protokoll::block_ereignis(
            &super::super::block::Block {
                id: satz_block_id.clone(),
                thema: None,
                kacheln: Vec::new(),
                schritte: vec![
                    super::super::block::BlockSchritt {
                        kachel: k0.clone(),
                        zeile: None,
                        satz: Some("Erster Schritt.".into()),
                        zeiger: Vec::new(),
                        teil: None,
                    },
                    super::super::block::BlockSchritt {
                        kachel: k0.clone(),
                        zeile: None,
                        satz: Some("Zweiter Schritt.".into()),
                        zeiger: Vec::new(),
                        teil: None,
                    },
                    super::super::block::BlockSchritt {
                        kachel: k0.clone(),
                        zeile: None,
                        satz: Some("Dritter Schritt.".into()),
                        zeiger: Vec::new(),
                        teil: None,
                    },
                ],
                art: None,
                genauigkeit: Some(super::super::arten::Genauigkeit::Normal),
                quelle: None,
                ersetzt: false,
            },
            &id,
        );
        ev_satz.insert("t".into(), json!(t2b_seit.to_rfc3339()));
        super::super::protokoll::schreibe(&v, ev_satz, t2b_seit).unwrap();
        let (n, gezeigt) = auflegen_gesprochen_und_zeigen(
            &v,
            &id,
            "Die Leistung ist P gleich W durch t Quadrat plus null.",
            t2b_seit,
            t2b_jetzt,
        )
        .unwrap();
        assert_eq!((n, gezeigt), (1, false));
        let verlauf = super::super::protokoll::lesen(&v, Some(&id)).unwrap();
        let letzter = verlauf.iter().rfind(|e| e["art"] == "wb_block").unwrap();
        assert_eq!(letzter["block"], satz_block_id);

        // More than 2 new formulas: still caps highlight pointers at <= 2.
        let t3_seit = t2b_jetzt + chrono::Duration::seconds(10);
        let t3_jetzt = t3_seit + chrono::Duration::seconds(2);
        let (n, gezeigt) = auflegen_und_zeigen(
            &v,
            &id,
            "$a = \\frac{1}{2}$, $b = \\frac{3}{4}$, $c = \\frac{5}{6}$.",
            t3_seit,
            t3_jetzt,
        )
        .unwrap();
        assert_eq!((n, gezeigt), (3, true));
        let verlauf = super::super::protokoll::lesen(&v, Some(&id)).unwrap();
        let letzter = verlauf.iter().rfind(|e| e["art"] == "wb_block").unwrap();
        assert!(letzter["schritte"][0]["zeiger"].as_array().unwrap().len() <= 2);

        // Spoken formula in Live mode: lays AND highlights.
        let t4_seit = t3_jetzt + chrono::Duration::seconds(10);
        let t4_jetzt = t4_seit + chrono::Duration::seconds(2);
        let (n, gezeigt) = auflegen_gesprochen_und_zeigen(
            &v,
            &id,
            "Dann ist E gleich Q durch vier Pi Epsilon null r Quadrat.",
            t4_seit,
            t4_jetzt,
        )
        .unwrap();
        assert_eq!((n, gezeigt), (1, true));

        // Open question on the board: formula is still laid, no `wb_block` written (would close it).
        let t5_seit = t4_jetzt + chrono::Duration::seconds(10);
        let t5_jetzt = t5_seit + chrono::Duration::seconds(2);
        let frage = match json!({
            "art": "wb_frage",
            "brett": id,
            "frage": Id::new().to_string(),
            "text": "Was passiert?",
            "optionen": [
                {"text": "Mehr", "erklaerung": "a"},
                {"text": "Weniger", "erklaerung": "b"}
            ],
            "richtig": [0]
        }) {
            Value::Object(m) => m,
            _ => unreachable!(),
        };
        super::super::protokoll::schreibe(&v, frage, t5_seit).unwrap();
        let bloecke_vor = super::super::protokoll::lesen(&v, Some(&id))
            .unwrap()
            .iter()
            .filter(|e| e["art"] == "wb_block")
            .count();
        let (n, gezeigt) =
            auflegen_und_zeigen(&v, &id, "Und $W = \\frac{1}{2} k x^2$.", t5_seit, t5_jetzt)
                .unwrap();
        assert_eq!((n, gezeigt), (1, false));
        let bloecke_nach = super::super::protokoll::lesen(&v, Some(&id))
            .unwrap()
            .iter()
            .filter(|e| e["art"] == "wb_block")
            .count();
        assert_eq!(bloecke_vor, bloecke_nach);
    }

    #[test]
    fn auflegen_on_empty_board_uses_matrix_cell_and_subsequent_lege_block_passes_abgleich() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-29T10:00:00+01:00").unwrap();

        assert_eq!(
            auflegen(&v, &id, r"$$F = \frac{G m_1 m_2}{r^2}$$", jetzt).unwrap(),
            1
        );
        let st = super::super::lesen(&v, &id).unwrap();
        assert_eq!(st.elemente.len(), 1);
        let el0 = &st.elemente[0].element;
        assert_eq!(el0["raster"], "Lektion");
        assert_eq!(el0["col"], 0);
        assert_eq!(el0["row"], 0);
        let sb0 = el0["spanB"].as_u64().unwrap() as u32;
        let sh0 = el0["spanH"].as_u64().unwrap() as u32;
        assert!(super::super::matrix::GROESSEN.contains(&(sb0, sh0)));
        assert_eq!(el0["buchstabe"], "A");

        // Follow-up `platz::lege_block` without explicit `col`/`row` must stay in 2D Matrix-Raster
        // and receive a non-overlapping cell ("B").
        let liegt = platz::liegt(&st, &super::super::gezeigt(&v, &id, jetzt));
        let (_, buchstaben) = super::super::plan::freigehalten_mit_buchstaben(&v, &id).unwrap();
        let mut neu =
            json!({"art": "text", "id": Id::new().to_string(), "text": "Merksatz", "x": 0, "y": 0});
        platz::lege_block(
            liegt,
            vec![neu.as_object_mut().unwrap()],
            Some(&st),
            &buchstaben,
            None,
        )
        .unwrap();
        assert_eq!(neu["raster"], "Lektion");
        assert_eq!(neu["buchstabe"], "B");
        let sb1 = neu["spanB"].as_u64().unwrap() as u32;
        let sh1 = neu["spanH"].as_u64().unwrap() as u32;
        assert!(super::super::matrix::GROESSEN.contains(&(sb1, sh1)));
        let z0 = super::super::matrix::aus(el0).unwrap().zelle().unwrap();
        let z1 = super::super::matrix::aus(neu.as_object().unwrap())
            .unwrap()
            .zelle()
            .unwrap();
        assert!(!super::super::matrix::ueberlappen(&z0, &z1));

        let ev = match json!({"art": "brett_lege", "wer": "tutor", "element": neu}) {
            Value::Object(m) => m,
            _ => unreachable!(),
        };
        super::super::anhaengen(&v, &id, ev, jetzt + chrono::Duration::seconds(5)).unwrap();
        let ab = crate::assembler_abgleich::abgleich(&v, &id).unwrap();
        assert!(ab.ok, "assembler_abgleich findings: {:?}", ab.befunde);
    }

    #[test]
    fn auflegen_on_legacy_board_keeps_legacy_without_raster() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let id = super::super::anlegen(&v, "Frei", None, None, None)
            .unwrap()
            .id;
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-29T10:00:00+01:00").unwrap();

        // Existing legacy board with a non-matrix tile (`raster`/`col`/`row` absent).
        let legacy = match json!({
            "art": "brett_lege",
            "wer": "tutor",
            "element": {"art": "text", "id": Id::new().to_string(), "text": "Alt", "x": 2, "y": 2}
        }) {
            Value::Object(m) => m,
            _ => unreachable!(),
        };
        super::super::anhaengen(&v, &id, legacy, jetzt).unwrap();

        assert_eq!(
            auflegen(
                &v,
                &id,
                r"$$F = \frac{G m_1 m_2}{r^2}$$",
                jetzt + chrono::Duration::seconds(5)
            )
            .unwrap(),
            1
        );
        let st = super::super::lesen(&v, &id).unwrap();
        assert_eq!(st.elemente.len(), 2);
        let neu = &st.elemente[1].element;
        assert_eq!(neu["art"], "formel");
        assert!(neu.get("raster").is_none(), "unexpected raster: {neu:?}");
        assert!(neu.get("col").is_none(), "unexpected col: {neu:?}");
        assert!(neu.get("row").is_none(), "unexpected row: {neu:?}");
        assert!(
            neu.get("buchstabe").is_none(),
            "unexpected buchstabe: {neu:?}"
        );
    }
}
