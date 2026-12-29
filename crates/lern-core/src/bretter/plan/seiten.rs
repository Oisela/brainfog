//! Which pages of a PDF a lesson reads (LZ1, #1179). A page range in the wish („Seite 17 bis
//! 25“) wins over the word search; it means the printed pages, which rarely are the PDF's own
//! (a preface in roman numbers moves them). Without a range and without a hit the PDF is read
//! from the start, so a lesson never starts from nothing.

use crate::gefuehrt::inhalte::{anteil, woerter, MIN_ANTEIL};
use crate::quelltext::SeitenText;

/// A page number as printed: arabic, or roman in a preface (`iv`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Zahl {
    Arabisch(u32),
    Roemisch(u32),
}

impl Zahl {
    pub(crate) fn aus(wort: &str) -> Option<Zahl> {
        if wort.chars().all(|c| c.is_ascii_digit()) {
            return wort
                .parse()
                .ok()
                .filter(|n| (1..=9999).contains(n))
                .map(Zahl::Arabisch);
        }
        roemisch(wort).map(Zahl::Roemisch)
    }

    fn text(self) -> String {
        match self {
            Zahl::Arabisch(n) => n.to_string(),
            Zahl::Roemisch(n) => roemisch_text(n),
        }
    }
}

const ROEMISCH: [(u32, &str); 13] = [
    (1000, "m"),
    (900, "cm"),
    (500, "d"),
    (400, "cd"),
    (100, "c"),
    (90, "xc"),
    (50, "l"),
    (40, "xl"),
    (10, "x"),
    (9, "ix"),
    (5, "v"),
    (4, "iv"),
    (1, "i"),
];

fn roemisch_text(mut n: u32) -> String {
    let mut s = String::new();
    for (wert, zeichen) in ROEMISCH {
        while n >= wert {
            s.push_str(zeichen);
            n -= wert;
        }
    }
    s
}

/// Only the canonical spelling counts.
fn roemisch(wort: &str) -> Option<u32> {
    let w = wort.to_lowercase();
    if w.is_empty() || !w.chars().all(|c| "ivxlcdm".contains(c)) {
        return None;
    }
    let mut n = 0;
    let mut rest = w.as_str();
    for (wert, zeichen) in ROEMISCH {
        while let Some(r) = rest.strip_prefix(zeichen) {
            n += wert;
            rest = r;
        }
    }
    // A preface is short: up to c, so words like `mix` or `dim` stay words.
    (rest.is_empty() && (1..=100).contains(&n) && roemisch_text(n) == w).then_some(n)
}

/// The printed pages the wish names: from, and to (`None`: to the end, „ab Seite 17“).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Bereich {
    pub von: Zahl,
    pub bis: Option<Zahl>,
}

/// Words with where they stand, so the text between two numbers (a dash) can be seen.
fn woerter_mit_ort(s: &str) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut start = None;
    for (i, c) in s.char_indices().chain([(s.len(), ' ')]) {
        match (c.is_alphanumeric(), start) {
            (true, None) => start = Some(i),
            (false, Some(a)) => {
                out.push((a, i, s[a..i].to_lowercase()));
                start = None;
            }
            _ => {}
        }
    }
    out
}

/// „Seite 17 bis 25“, „S. 17–25“, „Seiten 17-25“, „ab Seite 17“, „Seite 17“, also roman.
pub(crate) fn bereich(was: &str) -> Option<Bereich> {
    let w = woerter_mit_ort(was);
    for i in 0..w.len() {
        if !matches!(
            w[i].2.as_str(),
            "seite" | "seiten" | "s" | "page" | "pages" | "p" | "pp"
        ) {
            continue;
        }
        let Some(von) = w.get(i + 1).and_then(|x| Zahl::aus(&x.2)) else {
            continue;
        };
        let ab = i > 0 && w[i - 1].2 == "ab";
        let zwischen = |a: usize, b: usize| was[w[a].1..w[b].0].trim();
        let bis = match (w.get(i + 2), w.get(i + 3)) {
            (Some(b), Some(z)) if b.2 == "bis" => Zahl::aus(&z.2),
            (Some(z), _) if matches!(zwischen(i + 1, i + 2), "-" | "–" | "—") => {
                Zahl::aus(&z.2)
            }
            _ => None,
        };
        return Some(Bereich {
            von,
            bis: match (bis, ab) {
                (Some(b), _) => Some(b),
                (None, true) => None,
                (None, false) => Some(von),
            },
        });
    }
    None
}

/// The number printed on a page: a line that is only the number (foot or head), else the first
/// or last word of its first or last line. Several candidates: the page offset decides.
fn kandidaten(text: &str) -> Vec<Zahl> {
    let zeilen: Vec<&str> = text.lines().filter(|z| !z.trim().is_empty()).collect();
    let mut out = Vec::new();
    for z in [zeilen.first(), zeilen.last()].into_iter().flatten() {
        let w = woerter_mit_ort(z);
        for x in [w.first(), w.last()].into_iter().flatten() {
            if let Some(n) = Zahl::aus(&x.2) {
                // A lone roman `i` or `v` inside a line is a word too often; only a line of its own.
                if matches!(n, Zahl::Arabisch(_)) || w.len() == 1 {
                    out.push(n);
                }
            }
        }
    }
    out
}

/// How the printed numbers sit on the PDF pages.
pub(crate) struct Zuordnung<'a> {
    /// The PDF's page labels, first page first; they win over the text.
    labels: &'a [String],
    /// PDF page minus printed arabic page, if the pages agree on one.
    versatz: Option<i64>,
    /// Roman numbers found, with their PDF page.
    roemisch: Vec<(u32, u32)>,
}

/// The offset most pages agree on, from at least two of them; one lone number may be anything.
pub(crate) fn zuordnung<'a>(seiten: &[SeitenText], labels: &'a [String]) -> Zuordnung<'a> {
    let mut stimmen: std::collections::BTreeMap<i64, usize> = Default::default();
    let mut roem = Vec::new();
    for s in seiten {
        let mut gezaehlt = std::collections::BTreeSet::new();
        for z in kandidaten(&s.text) {
            match z {
                Zahl::Arabisch(n) => {
                    let v = i64::from(s.seite) - i64::from(n);
                    if gezaehlt.insert(v) {
                        *stimmen.entry(v).or_default() += 1;
                    }
                }
                Zahl::Roemisch(n) => roem.push((n, s.seite)),
            }
        }
    }
    let versatz = stimmen
        .into_iter()
        .filter(|(_, n)| *n >= 2)
        .max_by_key(|(v, n)| (*n, -v))
        .map(|(v, _)| v);
    Zuordnung {
        labels,
        versatz,
        roemisch: roem,
    }
}

impl Zuordnung<'_> {
    /// The PDF page of a printed number; `None` if the printed numbers were not found.
    pub(crate) fn pdf_seite(&self, z: Zahl) -> Option<u32> {
        if !self.labels.is_empty() {
            let t = z.text();
            let i = self
                .labels
                .iter()
                .position(|l| l.trim().eq_ignore_ascii_case(&t))?;
            return u32::try_from(i + 1).ok();
        }
        match z {
            Zahl::Arabisch(n) => self
                .versatz
                .and_then(|v| u32::try_from(i64::from(n) + v).ok())
                .filter(|p| *p >= 1),
            Zahl::Roemisch(n) => self.roemisch.iter().find(|(r, _)| *r == n).map(|(_, p)| *p),
        }
    }
}

/// The pages chosen and the line the window shows after the file name.
pub(crate) struct Wahl<'a> {
    pub seiten: Vec<&'a SeitenText>,
    pub meldung: String,
}

/// „17–25“ or „17“.
fn spanne(a: &str, b: &str) -> String {
    if a == b {
        a.to_string()
    } else {
        format!("{a}–{b}")
    }
}

/// Pages one after the other from the start, as long as the budget lasts.
fn der_reihe_nach<'a>(
    seiten: impl Iterator<Item = &'a SeitenText>,
    budget: usize,
) -> Vec<&'a SeitenText> {
    let mut rest = budget;
    seiten
        .take_while(|s| {
            let n = s.text.chars().count();
            let passt = n <= rest;
            rest = rest.saturating_sub(n);
            passt
        })
        .collect()
}

/// The pages a lesson reads of a PDF, within `budget` characters: a range in `was`, else the
/// pages with half its words, else all from the start.
pub(crate) fn waehle<'a>(
    seiten: &'a [SeitenText],
    labels: &[String],
    was: &str,
    budget: usize,
) -> Wahl<'a> {
    let alle = seiten.iter().map(|s| s.seite).max().unwrap_or(0);
    if let Some(b) = bereich(was) {
        return im_bereich(seiten, labels, b, budget);
    }
    let gesucht = woerter(was);
    let treffer = nach_woertern(seiten, &gesucht, budget);
    if !treffer.is_empty() {
        let nummern: Vec<String> = treffer.iter().map(|s| s.seite.to_string()).collect();
        let meldung = match nummern[..] {
            [ref eine] => format!("Seite {eine} gelesen"),
            _ => format!("Seiten {} gelesen", nummern.join(", ")),
        };
        return Wahl {
            seiten: treffer,
            meldung,
        };
    }
    let wahl = der_reihe_nach(seiten.iter(), budget);
    let meldung = match (wahl.first(), wahl.last()) {
        (Some(a), Some(z)) => {
            let ohne = if gesucht.is_empty() {
                ""
            } else {
                "keine Seite passt zum Wunsch, "
            };
            format!(
                "{ohne}Seiten {} von {alle} gelesen",
                spanne(&a.seite.to_string(), &z.seite.to_string())
            )
        }
        _ => "keine Seite mit Text, er sucht selbst".to_string(),
    };
    Wahl {
        seiten: wahl,
        meldung,
    }
}

/// How ticked pages stand in a source's place in words (#1337), so a dot later reads only them:
/// „PDF-Seiten 4–5, 30“. Empty without any.
pub(crate) fn bereiche_text(bereiche: &[(u32, u32)]) -> String {
    if bereiche.is_empty() {
        return String::new();
    }
    let teile: Vec<String> = bereiche
        .iter()
        .map(|(a, b)| spanne(&a.to_string(), &b.to_string()))
        .collect();
    format!("{PDF_SEITEN}{}", teile.join(", "))
}

const PDF_SEITEN: &str = "PDF-Seiten ";

/// The pages [`bereiche_text`] wrote at the start of `abschnitt`, up to a `;`.
pub(crate) fn bereiche_aus(abschnitt: &str) -> Option<Vec<(u32, u32)>> {
    let rest = abschnitt.strip_prefix(PDF_SEITEN)?;
    rest.split(';')
        .next()?
        .split(',')
        .map(|t| {
            let mut z = t.trim().split('–').map(|n| n.trim().parse::<u32>().ok());
            let a = z.next()??;
            let b = z.next().unwrap_or(Some(a))?;
            Some((a, b))
        })
        .collect()
}

/// The pages ticked in the window (#1337, PDF pages from 1), within `budget` characters from the
/// first on; the tutor reads the rest himself.
pub(crate) fn in_bereichen<'a>(
    seiten: &'a [SeitenText],
    bereiche: &[(u32, u32)],
    budget: usize,
) -> Wahl<'a> {
    let im: Vec<&SeitenText> = seiten
        .iter()
        .filter(|s| bereiche.iter().any(|(a, b)| (a..=b).contains(&&s.seite)))
        .collect();
    let wahl = der_reihe_nach(im.iter().copied(), budget);
    let gewaehlt: Vec<String> = bereiche
        .iter()
        .map(|(a, b)| spanne(&a.to_string(), &b.to_string()))
        .collect();
    let mut meldung = match (wahl.first(), wahl.last()) {
        (Some(a), Some(e)) => format!(
            "gewählte Seiten {} gelesen",
            if gewaehlt.len() == 1 {
                spanne(&a.seite.to_string(), &e.seite.to_string())
            } else {
                gewaehlt.join(", ")
            }
        ),
        _ => format!(
            "gewählte Seiten {} haben keinen Text, er sucht selbst",
            gewaehlt.join(", ")
        ),
    };
    if let Some(weiter) = im.get(wahl.len()).filter(|_| !wahl.is_empty()) {
        meldung.push_str(&format!(
            " (zu lang für einmal, ab PDF-Seite {} liest er selbst)",
            weiter.seite
        ));
    }
    Wahl {
        seiten: wahl,
        meldung,
    }
}

/// „Seite 8“ or „Seiten 8, 14–16“ for sorted page numbers.
pub(super) fn seitenliste(seiten: &[u32]) -> String {
    let mut teile: Vec<(u32, u32)> = Vec::new();
    for &p in seiten {
        match teile.last_mut() {
            Some((_, e)) if *e + 1 == p => *e = p,
            _ => teile.push((p, p)),
        }
    }
    let text: Vec<String> = teile
        .iter()
        .map(|(a, e)| spanne(&a.to_string(), &e.to_string()))
        .collect();
    let wort = if seiten.len() == 1 { "Seite" } else { "Seiten" };
    format!("{wort} {}", text.join(", "))
}

/// Pages `datei_lesen` gives at most per call (fallback for non-PDF sources).
const DATEI_LESEN_SEITEN: u32 = 10;

/// What [`lesestuecke`] left to the tutor and found missing, for the window's line.
pub(super) struct Gelesen {
    /// Last page that went along in this call, if the selection did not fit whole.
    pub vorab_bis: Option<u32>,
    /// Pieces he reads with `pdf_seiten` (or `datei_lesen` fallback) before planning.
    pub stuecke: usize,
    /// Selected pages without text (a scan, an image page).
    pub luecken: Vec<u32>,
}

/// Writes the selected pages for the order without letting one call grow with the selection: the
/// first pages within `budget` go along, the rest as bounded pieces before the plan — for PDF
/// paths up to [`crate::pdftext::ESKALATION_BEREICH_SEITEN`] pages via `pdf_seiten` (with
/// `eskalation: true` above [`crate::pdftext::STANDARD_BEREICH_SEITEN`]), else via `datei_lesen`.
/// Pages of `bereiche` up to `letzte` that have no text are named, so the tutor neither skips nor
/// invents them and the window does not claim them read.
pub(super) fn lesestuecke(
    seiten: &[&SeitenText],
    bereiche: &[(u32, u32)],
    letzte: u32,
    budget: usize,
    quelle: &str,
    text: &mut String,
) -> Gelesen {
    use std::fmt::Write as _;

    // At least one page goes along, even one longer than the budget, as before.
    let vorab = der_reihe_nach(seiten.iter().copied(), budget)
        .len()
        .max(1)
        .min(seiten.len());
    for s in &seiten[..vorab] {
        let _ = writeln!(text, "[Seite {}]\n{}", s.seite, s.text);
    }
    let ist_pdf = quelle.to_lowercase().ends_with(".pdf");
    let max_seiten = if ist_pdf {
        crate::pdftext::ESKALATION_BEREICH_SEITEN
    } else {
        DATEI_LESEN_SEITEN
    };
    let mut stuecke: Vec<(u32, u32)> = Vec::new();
    for s in &seiten[vorab..] {
        match stuecke.last_mut() {
            Some((a, e)) if s.seite < *a + max_seiten => *e = s.seite,
            _ => stuecke.push((s.seite, s.seite)),
        }
    }
    if !stuecke.is_empty() {
        if ist_pdf {
            let _ = writeln!(
                text,
                "Weiter gewählt: Lies vor dem Plan den Rest mit `pdf_seiten` (`quelle`: `{quelle}`):"
            );
            for (i, (a, e)) in stuecke.iter().enumerate() {
                let eskalation =
                    if e.saturating_sub(*a) + 1 > crate::pdftext::STANDARD_BEREICH_SEITEN {
                        ", `eskalation: true`"
                    } else {
                        ""
                    };
                let _ = writeln!(
                    text,
                    "- Stück {}: `von`: {a}, `bis`: {e}{eskalation} (Seiten {})",
                    i + 1,
                    spanne(&a.to_string(), &e.to_string())
                );
            }
        } else {
            let _ = writeln!(
                text,
                "Weiter gewählt: Lies vor dem Plan jedes Stück mit `datei_lesen` (`datei`: `{quelle}`):"
            );
            for (i, (a, e)) in stuecke.iter().enumerate() {
                let _ = writeln!(
                    text,
                    "- Stück {}: `seite`: {a} (Seiten {})",
                    i + 1,
                    spanne(&a.to_string(), &e.to_string())
                );
            }
        }
    }
    let luecken: Vec<u32> = bereiche
        .iter()
        .flat_map(|&(a, b)| a..=b.min(letzte))
        .filter(|p| !seiten.iter().any(|s| s.seite == *p))
        .collect();
    if !luecken.is_empty() {
        let _ = writeln!(
            text,
            "Ohne lesbaren Text (Scan oder Bild): {}. Erfinde nichts dazu; nenne die Lücke in einem Satz über dem Plan.",
            seitenliste(&luecken)
        );
    }
    Gelesen {
        vorab_bis: (vorab < seiten.len()).then(|| seiten[vorab - 1].seite),
        stuecke: stuecke.len(),
        luecken,
    }
}

/// „Kapitel 3“, „Kap. 3“, „Chapter 3“ in the wish (LE1): the chapter's number and the wish
/// without those words, so the word search never picks scattered pages for „Kapitel“ and „3“.
pub(crate) fn kapitel(was: &str) -> Option<(u32, String)> {
    let w = woerter_mit_ort(was);
    let i = (0..w.len().saturating_sub(1))
        .find(|&i| matches!(w[i].2.as_str(), "kapitel" | "kap" | "chapter" | "chap"))?;
    let n: u32 = w[i + 1].2.parse().ok().filter(|n| (1..=99).contains(n))?;
    let rest = format!("{} {}", &was[..w[i].0], &was[w[i + 1].1..]);
    Some((n, rest.split_whitespace().collect::<Vec<_>>().join(" ")))
}

/// Whether a bookmark or a line is the heading of chapter `n`: „Kapitel 3 …“, „Chapter 3“,
/// „3 Elektrostatik“, „3. Elektrostatik“. A line of a table of contents ends in its page
/// number and is no heading.
pub(crate) fn ist_kapitel(zeile: &str, n: u32) -> bool {
    let z = zeile.trim();
    let w = woerter_mit_ort(z);
    let nr = n.to_string();
    let wort = |i: usize| w.get(i).map(|x| x.2.as_str());
    let kopf = match wort(0) {
        Some("kapitel" | "kap" | "chapter" | "chap") => wort(1) == Some(&nr),
        Some(x) if x == nr => {
            // `3 Elektrostatik` or `3. Elektrostatik`, never `3.2` (a section) or `3 + 4`.
            let nach = z[w[0].1..].trim_start_matches('.');
            nach.starts_with(' ') && nach.trim_start().starts_with(char::is_alphabetic)
        }
        _ => false,
    };
    kopf && z.chars().count() <= 80 && !(w.len() > 2 && z.ends_with(|c: char| c.is_ascii_digit()))
}

/// The PDF pages of chapter `n` by its headings in the text: from the first page with its
/// heading to the page before the next chapter's, else to the end.
pub(crate) fn kapitel_seiten(seiten: &[SeitenText], n: u32) -> Option<(u32, u32)> {
    let hat = |s: &SeitenText, k: u32| s.text.lines().any(|z| ist_kapitel(z, k));
    let von = seiten.iter().find(|s| hat(s, n))?.seite;
    let bis = seiten
        .iter()
        .filter(|s| s.seite > von)
        .find(|s| hat(s, n + 1))
        .map_or_else(
            || seiten.iter().map(|s| s.seite).max().unwrap_or(von),
            |s| s.seite - 1,
        );
    Some((von, bis.max(von)))
}

/// As before LZ1: the pages with half the words, best first, by number in the end.
fn nach_woertern<'a>(
    seiten: &'a [SeitenText],
    gesucht: &[String],
    budget: usize,
) -> Vec<&'a SeitenText> {
    let mut passend: Vec<_> = seiten
        .iter()
        .map(|s| (anteil(gesucht, &s.text), s))
        .filter(|(a, _)| *a >= MIN_ANTEIL)
        .collect();
    passend.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut rest = budget;
    let mut wahl: Vec<_> = passend
        .into_iter()
        .map(|(_, s)| s)
        // A page too long for what is left is skipped; a shorter one may still fit.
        .filter(|s| {
            let n = s.text.chars().count();
            let passt = n <= rest;
            if passt {
                rest -= n;
            }
            passt
        })
        .collect();
    wahl.sort_by_key(|s| s.seite);
    wahl
}

fn im_bereich<'a>(
    seiten: &'a [SeitenText],
    labels: &[String],
    b: Bereich,
    budget: usize,
) -> Wahl<'a> {
    let z = zuordnung(seiten, labels);
    let alle = seiten.iter().map(|s| s.seite).max().unwrap_or(0);
    let gedruckt_bis = b.bis.map(Zahl::text);
    let (von, bis, gefunden) = match (z.pdf_seite(b.von), b.bis.map(|x| z.pdf_seite(x))) {
        (Some(v), Some(Some(e))) => (v, e, true),
        (Some(v), None) => (v, alle, true),
        // Not found: the PDF's own numbers, said so in the line.
        _ => {
            let nr = |x: Zahl| match x {
                Zahl::Arabisch(n) | Zahl::Roemisch(n) => n,
            };
            (nr(b.von), b.bis.map_or(alle, nr), false)
        }
    };
    if von > alle {
        let meldung = if alle == 0 {
            "keine Seite mit Text, er sucht selbst".to_string()
        } else {
            format!("PDF-Seite {von} liegt hinter dem Ende ({alle} Seiten), er sucht selbst")
        };
        return Wahl {
            seiten: Vec::new(),
            meldung,
        };
    }
    let (von, bis) = (von.min(bis), von.max(bis));
    let im: Vec<&SeitenText> = seiten
        .iter()
        .filter(|s| (von..=bis).contains(&s.seite))
        .collect();
    let wahl = der_reihe_nach(im.iter().copied(), budget);
    let gelesen = match (wahl.first(), wahl.last()) {
        (Some(a), Some(e)) => (a.seite, e.seite),
        _ => {
            return Wahl {
                seiten: wahl,
                meldung: format!(
                    "PDF-Seiten {} haben keinen Text, er sucht selbst",
                    spanne(&von.to_string(), &bis.to_string())
                ),
            }
        }
    };
    let pdf = spanne(&gelesen.0.to_string(), &gelesen.1.to_string());
    let mut meldung = if gefunden {
        let gedruckt = spanne(
            &b.von.text(),
            &gedruckt_bis.unwrap_or_else(|| "Ende".to_string()),
        );
        if gedruckt == pdf {
            format!("Seiten {pdf} gelesen")
        } else {
            format!("gedruckt {gedruckt} = PDF {pdf} gelesen")
        }
    } else {
        format!("PDF-Seiten {pdf} gelesen, gedruckte Zahlen nicht gefunden")
    };
    if gelesen.1 < bis && im.len() > wahl.len() {
        meldung.push_str(&format!(
            " (zu lang für einmal, ab PDF-Seite {} liest er selbst)",
            gelesen.1 + 1
        ));
    }
    Wahl {
        seiten: wahl,
        meldung,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ticked_pages_survive_the_place_in_words() {
        let b = [(4, 5), (30, 30)];
        assert_eq!(bereiche_text(&b), "PDF-Seiten 4–5, 30");
        assert_eq!(bereiche_aus("PDF-Seiten 4–5, 30; Gauß"), Some(b.to_vec()));
        assert_eq!(bereiche_text(&[]), "");
        assert_eq!(bereiche_aus("Kapitel 2, Seite 4"), None);
    }

    fn s(seite: u32, text: &str) -> SeitenText {
        SeitenText {
            seite,
            text: text.into(),
        }
    }

    #[test]
    fn reads_the_ranges_he_writes() {
        let a = |n| Some(Zahl::Arabisch(n));
        let r = |w: &str| bereich(w).map(|b| (b.von, b.bis));
        assert_eq!(
            r("Kapitel 3, Seite 17 bis 25"),
            Some((Zahl::Arabisch(17), a(25)))
        );
        assert_eq!(r("S. 17–25"), Some((Zahl::Arabisch(17), a(25))));
        assert_eq!(r("Seiten 17-25 Gauß"), Some((Zahl::Arabisch(17), a(25))));
        assert_eq!(r("ab Seite 17"), Some((Zahl::Arabisch(17), None)));
        assert_eq!(r("nur Seite 4"), Some((Zahl::Arabisch(4), a(4))));
        assert_eq!(
            r("Vorwort Seite iv bis vii"),
            Some((Zahl::Roemisch(4), Some(Zahl::Roemisch(7))))
        );
        assert_eq!(r("Gaußsches Gesetz"), None);
        assert_eq!(r(""), None);
        assert_eq!(r("Kapitel 3"), None);
    }

    #[test]
    fn roman_numbers_only_in_their_proper_spelling() {
        assert_eq!(roemisch("xiv"), Some(14));
        assert_eq!(roemisch("IV"), Some(4));
        assert_eq!(roemisch("iiii"), None);
        assert_eq!(roemisch("mix"), None);
        assert_eq!(roemisch("dim"), None);
    }

    /// A script with a roman preface of four pages: printed 1 is PDF page 5.
    fn mit_vorwort() -> Vec<SeitenText> {
        let mut v = vec![
            s(1, "Titelblatt\nQuantenmechanik"),
            s(2, "Vorwort\nText\nii"),
            s(3, "Inhalt\nText\niii"),
            s(4, "Inhalt weiter\niv"),
        ];
        for n in 1..=30 {
            v.push(s(
                n + 4,
                &format!("{n} Kapitel {}\nText der Seite {n}\n", n / 10 + 1),
            ));
        }
        v
    }

    #[test]
    fn a_printed_page_maps_onto_its_pdf_page() {
        let seiten = mit_vorwort();
        let w = waehle(&seiten, &[], "Kapitel 3, Seite 17 bis 25", 100_000);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, (21..=29).collect::<Vec<_>>());
        assert_eq!(w.meldung, "gedruckt 17–25 = PDF 21–29 gelesen");
        let w = waehle(&seiten, &[], "Seite iii", 100_000);
        assert_eq!(w.seiten[0].seite, 3);
    }

    #[test]
    fn the_pdfs_page_labels_win_over_the_text() {
        let seiten = mit_vorwort();
        let mut labels: Vec<String> = ["i", "ii", "iii", "iv", "v", "vi"]
            .map(String::from)
            .to_vec();
        labels.extend((1..=28).map(|n| n.to_string()));
        let w = waehle(&seiten, &labels, "Seite 17 bis 25", 100_000);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, (23..=31).collect::<Vec<_>>());
        assert_eq!(w.meldung, "gedruckt 17–25 = PDF 23–31 gelesen");
        let w = waehle(&seiten, &labels, "Seite v", 100_000);
        assert_eq!(w.seiten[0].seite, 5);
    }

    #[test]
    fn page_labels_in_the_foot_line_count_too() {
        let seiten: Vec<_> = (1..=12)
            .map(|p| s(p, &format!("Text\nmehr Text\n– {} –", p + 2)))
            .collect();
        let w = waehle(&seiten, &[], "S. 5-7", 100_000);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, vec![3, 4, 5]);
        assert_eq!(w.meldung, "gedruckt 5–7 = PDF 3–5 gelesen");
    }

    #[test]
    fn without_printed_numbers_the_pdf_pages_and_it_says_so() {
        let seiten: Vec<_> = (1..=30).map(|p| s(p, "nur Text ohne Zahl")).collect();
        let w = waehle(&seiten, &[], "Seite 17 bis 25", 100_000);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, (17..=25).collect::<Vec<_>>());
        assert_eq!(
            w.meldung,
            "PDF-Seiten 17–25 gelesen, gedruckte Zahlen nicht gefunden"
        );
    }

    #[test]
    fn a_range_too_long_is_cut_from_the_front_and_says_so() {
        let seiten: Vec<_> = (1..=30).map(|p| s(p, &"x".repeat(100))).collect();
        let w = waehle(&seiten, &[], "Seite 10 bis 20", 350);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, vec![10, 11, 12]);
        assert!(
            w.meldung.contains("ab PDF-Seite 13 liest er selbst"),
            "{}",
            w.meldung
        );
    }

    #[test]
    fn an_empty_wish_reads_the_whole_small_pdf() {
        let seiten: Vec<_> = (1..=4).map(|p| s(p, "Aufgabe")).collect();
        let w = waehle(&seiten, &[], "", 100_000);
        assert_eq!(w.seiten.len(), 4);
        assert_eq!(w.meldung, "Seiten 1–4 von 4 gelesen");
    }

    #[test]
    fn words_without_a_hit_read_from_the_start_within_the_budget() {
        let seiten: Vec<_> = (1..=10).map(|p| s(p, &"y".repeat(100))).collect();
        let w = waehle(&seiten, &[], "Drehimpuls", 250);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, vec![1, 2]);
        assert_eq!(
            w.meldung,
            "keine Seite passt zum Wunsch, Seiten 1–2 von 10 gelesen"
        );
    }

    #[test]
    fn words_with_a_hit_still_pick_their_pages() {
        let seiten = vec![
            s(1, "Einleitung"),
            s(2, "Drehimpuls Operator"),
            s(3, "Spin"),
        ];
        let w = waehle(&seiten, &[], "Drehimpuls", 100_000);
        assert_eq!(w.seiten.len(), 1);
        assert_eq!(w.meldung, "Seite 2 gelesen");
    }

    #[test]
    fn range_starting_past_pdf_end_is_not_inverted() {
        let seiten: Vec<_> = (1..=10).map(|p| s(p, "Text ohne Zahl")).collect();
        let w = waehle(&seiten, &[], "ab Seite 50", 100_000);
        assert!(w.seiten.is_empty(), "{:?}", w.meldung);
        assert!(
            w.meldung.contains("50") && w.meldung.contains("10"),
            "{}",
            w.meldung
        );

        let w = waehle(&seiten, &[], "Seite 50 bis 10", 100_000);
        assert!(w.seiten.is_empty(), "{:?}", w.meldung);

        let w = waehle(&[], &[], "ab Seite 1", 100_000);
        assert!(w.seiten.is_empty());
        assert_eq!(w.meldung, "keine Seite mit Text, er sucht selbst");

        let lang: Vec<_> = (1..=30).map(|p| s(p, "Text ohne Zahl")).collect();
        let w = waehle(&lang, &[], "Seite 20 bis 10", 100_000);
        let nr: Vec<u32> = w.seiten.iter().map(|s| s.seite).collect();
        assert_eq!(nr, (10..=20).collect::<Vec<_>>());
    }

    #[test]
    fn lesestuecke_bundles_50_pdf_pages_with_pdf_seiten_and_escalation() {
        let seiten: Vec<_> = (1..=50)
            .map(|p| s(p, &format!("Inhalt Seite {p} {}", "x".repeat(1_500))))
            .collect();
        let refs: Vec<&SeitenText> = seiten.iter().collect();
        let mut text = String::new();
        let g = lesestuecke(&refs, &[(1, 50)], 50, 8_000, "Optik/Skript.pdf", &mut text);
        assert!(g.vorab_bis.is_some());
        assert!(
            g.stuecke <= 2,
            "expected <= 2 chunks, got {}: {text}",
            g.stuecke
        );
        assert!(text.contains("`pdf_seiten`"), "{text}");
        assert!(text.contains("Optik/Skript.pdf"), "{text}");
        assert!(text.contains("`eskalation: true`"), "{text}");
        assert!(!text.contains("eins nach dem anderen"), "{text}");
        assert!(!text.contains("`datei_lesen`"), "{text}");
    }

    #[test]
    fn lesestuecke_falls_back_to_datei_lesen_for_non_pdf_source() {
        let seiten: Vec<_> = (1..=25)
            .map(|p| s(p, &format!("Inhalt Seite {p} {}", "x".repeat(1_500))))
            .collect();
        let refs: Vec<&SeitenText> = seiten.iter().collect();
        let mut text = String::new();
        let g = lesestuecke(&refs, &[(1, 25)], 25, 8_000, "notiz-id-123", &mut text);
        assert!(g.stuecke >= 2, "expected 10-page chunks, got {}", g.stuecke);
        assert!(text.contains("`datei_lesen`"), "{text}");
        assert!(text.contains("notiz-id-123"), "{text}");
        assert!(!text.contains("eins nach dem anderen"), "{text}");
    }
}
