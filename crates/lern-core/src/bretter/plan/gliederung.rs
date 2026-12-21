//! The outline of a PDF source, captured once and kept (QE1): from its bookmarks, else from its
//! table of contents („Inhalt“, lines „Titel …… Seite“) with the printed pages put onto the PDF's
//! own. Kept in `gliederungen/<datei>.json` of the vault, so every device has it; a PDF of
//! another size or content is captured again. See `docs/format/pdf-quellen.md`, „Gliederung“.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::seiten::{self, Zahl};
use super::{GliederungHerkunft, LektionGliederung, LektionKapitel};
use crate::atomic::write_json;
use crate::pdf_anmerkungen;
use crate::pdftext::{self, Lesezeichen};
use crate::quelltext::SeitenText;
use crate::{Result, Vault};

pub(crate) const ORDNER: &str = "gliederungen";
const SCHEMA: u32 = 1;
/// A table of contents starts within the first pages; later „Inhalt“ is a word in the text.
const TOC_BIS_SEITE: u32 = 20;
/// Without the app's text, lopdf reads only this many pages: the contents and where the printed
/// numbers sit, not a whole script.
const OHNE_TEXT_SEITEN: u32 = 60;

/// The file as written, keys in order.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Gespeichert {
    datei: String,
    /// Size of the PDF in bytes when captured: the same on every device, unlike its time.
    groesse: u64,
    /// SHA-256 of the PDF when captured (QE2): two PDFs of one size and name are not the same.
    /// Missing in files kept before, which then count by size alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    stand: Option<String>,
    herkunft: GliederungHerkunft,
    kapitel: Vec<LektionKapitel>,
    schema: u32,
    seiten: u32,
}

fn pfad(vault: &Vault, datei: &str) -> Option<std::path::PathBuf> {
    let id: crate::Id = datei.parse().ok()?;
    Some(vault.path(ORDNER).join(format!("{id}.json")))
}

fn stand_von(ort: &Path) -> Option<String> {
    std::fs::read(ort).ok().map(|b| pdf_anmerkungen::stand(&b))
}

/// The kept outline of `datei` if it was captured from this PDF at `ort`.
pub(super) fn gespeichert(
    vault: &Vault,
    datei: &str,
    quelle: &str,
    ort: &Path,
) -> Option<LektionGliederung> {
    let text = std::fs::read_to_string(pfad(vault, datei)?).ok()?;
    let g: Gespeichert = serde_json::from_str(&text).ok()?;
    let gleich = g.schema == SCHEMA
        && g.datei == datei
        && std::fs::metadata(ort).ok()?.len() == g.groesse
        // The size is cheap and rules out most; the hash reads the file, so only after it.
        && g.stand.as_ref().is_none_or(|s| stand_von(ort).as_ref() == Some(s));
    gleich.then(|| LektionGliederung {
        quelle: quelle.to_string(),
        seiten: g.seiten,
        kapitel: g.kapitel,
        herkunft: g.herkunft,
    })
}

/// Keeps a captured outline of the PDF at `ort`. Datei IDs are ULIDs, never a path.
pub(super) fn speichern(
    vault: &Vault,
    datei: &str,
    ort: &Path,
    g: &LektionGliederung,
) -> Result<()> {
    let Some(ziel) = pfad(vault, datei) else {
        return Err(crate::Error::Rejected(format!(
            "`datei` „{datei}“ ist keine ULID."
        )));
    };
    let bytes = std::fs::read(ort).map_err(crate::error::io(ort))?;
    let wert = serde_json::to_value(Gespeichert {
        datei: datei.to_string(),
        groesse: bytes.len() as u64,
        stand: Some(pdf_anmerkungen::stand(&bytes)),
        herkunft: g.herkunft,
        kapitel: g.kapitel.clone(),
        schema: SCHEMA,
        seiten: g.seiten,
    })?;
    // Through a Value: its map sorts the keys, also those of each chapter (FORMAT.md, rule 8).
    write_json(&ziel, &wert)
}

/// Each mark from its page to the page before the next one of its level or above.
pub(crate) fn kapitel_aus(marken: &[Lesezeichen], seiten: u32) -> Vec<LektionKapitel> {
    marken
        .iter()
        .enumerate()
        .map(|(i, (titel, ebene, von))| {
            // A section starting on the same page as the next chapter still keeps that page.
            let bis = marken[i + 1..]
                .iter()
                .find(|(_, e, _)| e <= ebene)
                .map_or(seiten, |(_, _, n)| n.saturating_sub(1));
            LektionKapitel {
                titel: titel.clone(),
                ebene: *ebene,
                von: *von,
                bis: bis.max(*von),
            }
        })
        .collect()
}

/// The marks of the table of contents of `quelle`: from the app's text if it is current, else
/// read now with lopdf from the first pages.
pub(super) fn aus_text(vault: &Vault, quelle: &str, gesamt: u32) -> Result<Vec<Lesezeichen>> {
    let (seiten, labels) = match pdftext::aktuell_mit_kopf(vault, quelle)? {
        Some((kopf, s)) => (s, kopf.labels),
        None => (
            pdftext::seiten_jetzt(vault, quelle, &[(1, gesamt.min(OHNE_TEXT_SEITEN))])?
                .unwrap_or_default(),
            Vec::new(),
        ),
    };
    Ok(aus_inhaltsverzeichnis(&seiten, &labels, gesamt))
}

const RAHMEN_KAPITEL: &[&str] = &[
    "vorwort",
    "inhaltsverzeichnis",
    "inhalt",
    "literaturverzeichnis",
    "literatur",
    "stichwortverzeichnis",
    "sachverzeichnis",
    "index",
    "register",
    "abbildungsverzeichnis",
    "tabellenverzeichnis",
    "formelverzeichnis",
    "symbolverzeichnis",
    "abkürzungsverzeichnis",
    "glossar",
    "danksagung",
    "impressum",
    "titelseite",
    "deckblatt",
    "anhang",
    "cover",
    "title",
    "preface",
    "foreword",
    "contents",
    "table of contents",
    "bibliography",
    "references",
    "glossary",
    "acknowledgments",
    "acknowledgements",
    "list of figures",
    "list of tables",
    "colophon",
    "appendix",
];

const KAPITEL_WOERTER: &[&str] = &[
    "kapitel",
    "chapter",
    "teil",
    "part",
    "abschnitt",
    "section",
    "anhang",
    "appendix",
];

fn norm(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

pub(crate) fn ist_rahmen_kapitel(titel: &str) -> bool {
    RAHMEN_KAPITEL.contains(&norm(titel).as_str())
}

fn ist_ziffern_nummer(token: &str) -> bool {
    let t = token.trim_end_matches(['.', ':', ')']);
    !t.is_empty()
        && t.starts_with(|c: char| c.is_ascii_digit())
        && t.ends_with(|c: char| c.is_ascii_digit())
        && t.chars().all(|c| c.is_ascii_digit() || c == '.')
}

fn ist_roemisch(token: &str) -> bool {
    let t = token.trim_end_matches(['.', ':']);
    !t.is_empty()
        && t.len() <= 7
        && t.chars()
            .all(|c| matches!(c, 'I' | 'V' | 'X' | 'L' | 'C' | 'D' | 'M'))
}

fn parse_nummer_teile(token: &str) -> Option<Vec<u32>> {
    if !ist_ziffern_nummer(token) {
        return None;
    }
    token
        .trim_end_matches(['.', ':', ')'])
        .split('.')
        .map(|s| s.parse::<u32>().ok())
        .collect()
}

/// Whether a bookmark title already starts with a chapter/section number (e.g. „7 …“, „7.2 …“,
/// „Kapitel 7 …“, „II. …“).
fn hat_nummer(titel: &str) -> bool {
    let mut w = titel.split_whitespace();
    let Some(erstes) = w.next() else {
        return false;
    };
    if ist_ziffern_nummer(erstes) || (erstes.ends_with('.') && ist_roemisch(erstes)) {
        return true;
    }
    KAPITEL_WOERTER.contains(&erstes.to_lowercase().as_str())
        && w.next().is_some_and(|zweites| {
            let z = zweites.trim_end_matches(['.', ':']);
            ist_ziffern_nummer(z)
                || ist_roemisch(z)
                || (z.len() == 1 && z.chars().all(|c| c.is_ascii_uppercase()))
        })
}

/// Extracts a leading number prefix and the remaining title from a heading line, e.g.
/// `("Kapitel 7", "Elektrodynamik")` or `("7.2", "Coulomb")`.
fn nummer_praefix(zeile: &str) -> Option<(String, &str)> {
    let z = zeile.trim();
    let mut teile = z.splitn(2, char::is_whitespace);
    let erstes = teile.next()?;
    let rest = teile.next()?.trim_start();
    if rest.is_empty() {
        return None;
    }
    if ist_ziffern_nummer(erstes) {
        return Some((
            erstes.trim_end_matches(['.', ':', ')']).to_string(),
            rest.trim_start_matches([':', '–', '-', '—']).trim_start(),
        ));
    }
    if KAPITEL_WOERTER.contains(&erstes.to_lowercase().as_str()) {
        let mut r = rest.splitn(2, char::is_whitespace);
        let nr = r.next()?;
        let danach = r.next()?.trim_start();
        let nr_sauber = nr.trim_end_matches(['.', ':']);
        if !danach.is_empty()
            && (ist_ziffern_nummer(nr_sauber)
                || ist_roemisch(nr_sauber)
                || (nr_sauber.len() == 1 && nr_sauber.chars().all(|c| c.is_ascii_uppercase())))
        {
            return Some((
                format!("{erstes} {nr_sauber}"),
                danach.trim_start_matches([':', '–', '-', '—']).trim_start(),
            ));
        }
    }
    None
}

/// A standalone chapter number line directly above a heading (e.g. „Kapitel 7“ or „7.“).
fn reine_nummer(zeile: &str) -> Option<String> {
    let w: Vec<&str> = zeile.split_whitespace().collect();
    match w.as_slice() {
        [nr] if ist_ziffern_nummer(nr) => Some(nr.trim_end_matches(['.', ':', ')']).to_string()),
        [wort, nr] if KAPITEL_WOERTER.contains(&wort.to_lowercase().as_str()) => {
            let n = nr.trim_end_matches(['.', ':']);
            (ist_ziffern_nummer(n)
                || ist_roemisch(n)
                || (n.len() == 1 && n.chars().all(|c| c.is_ascii_uppercase())))
            .then(|| format!("{wort} {n}"))
        }
        _ => None,
    }
}

fn mit_nummer(nr: &str, titel: &str) -> String {
    if nr.contains(' ') {
        format!("{nr}: {titel}")
    } else {
        format!("{nr} {titel}")
    }
}

fn titel_passt(zeile_norm: &str, titel_norm: &str) -> bool {
    if zeile_norm == titel_norm {
        return true;
    }
    titel_norm.chars().count() >= 4 && zeile_norm.starts_with(titel_norm)
}

fn nummer_aus_seite(titel: &str, seite_text: &str) -> Option<String> {
    let gesucht = norm(titel);
    if gesucht.is_empty() {
        return None;
    }
    let zeilen: Vec<&str> = seite_text
        .lines()
        .map(str::trim)
        .filter(|z| !z.is_empty())
        .collect();
    for (i, z) in zeilen.iter().enumerate() {
        if let Some(nr) = nummer_praefix(z)
            .and_then(|(nr, rest)| titel_passt(&norm(rest), &gesucht).then_some(nr))
        {
            return Some(nr);
        }
        if let Some(nr) = (i > 0 && titel_passt(&norm(z), &gesucht))
            .then(|| reine_nummer(zeilen[i - 1]))
            .flatten()
        {
            return Some(nr);
        }
    }
    None
}

/// Fills missing chapter numbers on bookmarks from the headings printed on their start pages (VB1).
fn nummeriere_aus_seiten(marken: &[Lesezeichen], seiten: &[SeitenText]) -> Vec<Lesezeichen> {
    marken
        .iter()
        .map(|(titel, ebene, seite)| {
            if hat_nummer(titel) {
                return (titel.clone(), *ebene, *seite);
            }
            let gefunden = seiten
                .iter()
                .find(|s| s.seite == *seite)
                .and_then(|s| nummer_aus_seite(titel, &s.text));
            match gefunden {
                Some(nr) => (mit_nummer(&nr, titel), *ebene, *seite),
                None => (titel.clone(), *ebene, *seite),
            }
        })
        .collect()
}

/// Fallback when bookmarks carry titles without numbers (VB1): derives hierarchical numbers
/// (`1`, `1.1`, `2`, …) from bookmark levels while skipping front/back matter.
fn nummeriere_aus_struktur(marken: &[Lesezeichen]) -> Vec<Lesezeichen> {
    let mut zaehler: Vec<u32> = Vec::new();
    marken
        .iter()
        .map(|(titel, ebene, seite)| {
            let tiefe = (*ebene).max(1) as usize;
            if hat_nummer(titel) {
                // Sync counters if the existing title starts with an Arabic number (or „Kapitel N“).
                let mut w = titel.split_whitespace();
                let teile = w.next().and_then(|erstes| {
                    parse_nummer_teile(erstes).or_else(|| {
                        KAPITEL_WOERTER
                            .contains(&erstes.to_lowercase().as_str())
                            .then(|| w.next().and_then(parse_nummer_teile))
                            .flatten()
                    })
                });
                if let Some(t) = teile {
                    zaehler = t;
                }
                return (titel.clone(), *ebene, *seite);
            }
            if tiefe == 1 && ist_rahmen_kapitel(titel) {
                return (titel.clone(), *ebene, *seite);
            }
            if tiefe > 1 && zaehler.is_empty() {
                return (titel.clone(), *ebene, *seite);
            }
            while zaehler.len() < tiefe {
                zaehler.push(0);
            }
            zaehler.truncate(tiefe);
            if let Some(last) = zaehler.last_mut() {
                *last += 1;
            }
            let nr = zaehler
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(".");
            (format!("{nr} {titel}"), *ebene, *seite)
        })
        .collect()
}

/// Maximum number of distinct pages read on demand with lopdf when enriching unnumbered bookmarks.
const MAX_UEBERSCHRIFT_SEITEN: usize = 30;

/// Enriches PDF bookmarks that have no chapter numbers from page headings first, then from the
/// bookmark hierarchy (VB1). Already-numbered bookmarks are returned unchanged.
pub(super) fn ergaenze_nummern(
    vault: &Vault,
    quelle: &str,
    marken: Vec<Lesezeichen>,
) -> Result<Vec<Lesezeichen>> {
    let fehlt = marken
        .iter()
        .any(|(t, e, _)| !hat_nummer(t) && !((*e).max(1) == 1 && ist_rahmen_kapitel(t)));
    if !fehlt {
        return Ok(marken);
    }
    let seiten = match pdftext::aktuell(vault, quelle)? {
        Some(s) => s,
        None => {
            let mut ziele: Vec<u32> = marken
                .iter()
                .filter(|(t, _, _)| !hat_nummer(t))
                .map(|(_, _, s)| *s)
                .collect();
            ziele.sort_unstable();
            ziele.dedup();
            ziele.truncate(MAX_UEBERSCHRIFT_SEITEN);
            let bereiche: Vec<(u32, u32)> = ziele.into_iter().map(|s| (s, s)).collect();
            if bereiche.is_empty() {
                Vec::new()
            } else {
                pdftext::seiten_jetzt(vault, quelle, &bereiche)?.unwrap_or_default()
            }
        }
    };
    let mit_seiten = nummeriere_aus_seiten(&marken, &seiten);
    Ok(nummeriere_aus_struktur(&mit_seiten))
}

/// A line of a table of contents: title, level, printed page. „2.3 Gauß …… 17“ is level 2.
fn eintrag(zeile: &str) -> Option<(String, u32, Zahl)> {
    let z = zeile.trim();
    let (vorne, letztes) = z.rsplit_once(char::is_whitespace)?;
    // Dot leaders may stick to the number: „Gauß ……17“.
    let leiter = |c: char| matches!(c, '.' | '…' | '·' | '_');
    let nummer = letztes.trim_start_matches(leiter);
    let zahl = Zahl::aus(&nummer.to_lowercase())?;
    let titel = format!("{vorne} {}", &letztes[..letztes.len() - nummer.len()]);
    let titel = titel
        .trim_end_matches(|c: char| leiter(c) || c.is_whitespace())
        .trim();
    let buchstaben = titel.chars().filter(|c| c.is_alphabetic()).count();
    if buchstaben < 2 || titel.chars().count() > 120 || ist_kopf(titel) {
        return None;
    }
    let erstes = titel.split_whitespace().next().unwrap_or("");
    let ebene = if erstes.starts_with(|c: char| c.is_ascii_digit())
        && erstes.chars().all(|c| c.is_ascii_digit() || c == '.')
    {
        erstes.split('.').filter(|t| !t.is_empty()).count() as u32
    } else {
        1
    };
    Some((titel.to_string(), ebene, zahl))
}

fn ist_kopf(zeile: &str) -> bool {
    let z = zeile.trim().to_lowercase();
    ["inhalt", "contents", "table of contents"]
        .iter()
        .any(|k| z.starts_with(k))
}

fn eintraege(text: &str) -> Vec<(String, u32, Zahl)> {
    text.lines().filter_map(eintrag).collect()
}

/// The title without its number: „2.3 Gauß“ is „Gauß“, to find it on its page.
fn kern(titel: &str) -> String {
    let mut w = titel.split_whitespace().peekable();
    if w.peek().is_some_and(|x| {
        x.starts_with(|c: char| c.is_ascii_digit())
            || ["kapitel", "chapter"].contains(&x.to_lowercase().as_str())
    }) {
        w.next();
        if w.peek().is_some_and(|x| {
            x.chars()
                .all(|c| c.is_ascii_digit() || c == '.' || c == ':')
        }) {
            w.next();
        }
    }
    w.collect::<Vec<_>>().join(" ").to_lowercase()
}

/// The table of contents in the first pages, its printed numbers put onto PDF pages: by the
/// page labels, else the offset the printed numbers agree on, else the page where the first
/// title appears. Empty if there is none or no number fits.
pub(crate) fn aus_inhaltsverzeichnis(
    seiten: &[SeitenText],
    labels: &[String],
    gesamt: u32,
) -> Vec<Lesezeichen> {
    let Some(start) = seiten.iter().position(|s| {
        s.seite <= TOC_BIS_SEITE && s.text.lines().any(ist_kopf) && eintraege(&s.text).len() >= 3
    }) else {
        return Vec::new();
    };
    let mut roh = eintraege(&seiten[start].text);
    let mut ende = seiten[start].seite;
    for s in &seiten[start + 1..] {
        let e = eintraege(&s.text);
        let zeilen = s.text.lines().filter(|z| !z.trim().is_empty()).count();
        // Goes on over the next pages as long as they are mostly entries.
        if s.seite != ende + 1 || e.len() < 3 || e.len() * 2 < zeilen {
            break;
        }
        roh.extend(e);
        ende = s.seite;
    }
    // The contents' own numbers would vote for an offset too.
    let rest: Vec<SeitenText> = seiten
        .iter()
        .filter(|s| s.seite > ende || s.seite < seiten[start].seite)
        .cloned()
        .collect();
    let z = seiten::zuordnung(&rest, labels);
    let nach_titel = roh.iter().find_map(|(t, _, zahl)| {
        let Zahl::Arabisch(n) = zahl else {
            return None;
        };
        let k = kern(t);
        if k.chars().count() < 4 {
            return None;
        }
        rest.iter()
            .filter(|s| s.seite > ende)
            .find(|s| s.text.to_lowercase().contains(&k))
            .map(|s| i64::from(s.seite) - i64::from(*n))
    });
    let mut out: Vec<Lesezeichen> = Vec::new();
    for (titel, ebene, zahl) in roh {
        let seite = z.pdf_seite(zahl).or_else(|| match (zahl, nach_titel) {
            (Zahl::Arabisch(n), Some(v)) => u32::try_from(i64::from(n) + v).ok(),
            _ => None,
        });
        let Some(seite) = seite.filter(|p| (1..=gesamt).contains(p)) else {
            continue;
        };
        // A page before the last one is a misread line, not the next chapter.
        if out.last().is_some_and(|(_, _, p)| seite < *p) {
            continue;
        }
        out.push((titel, ebene, seite));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(seite: u32, text: &str) -> SeitenText {
        SeitenText {
            seite,
            text: text.to_string(),
        }
    }

    /// A script whose page 1 in print is PDF page 4: title, contents, a blank page before.
    fn skript() -> Vec<SeitenText> {
        let mut v = vec![
            s(1, "Elektrodynamik\nSkriptum WS 2026"),
            s(
                2,
                "Inhaltsverzeichnis\n1 Coulomb . . . . . . . . 1\n1.1 Ladung ........ 2\n2 Gaußsches Gesetz ……3\n2.1 Fluss 4\n3 Potential . . . . 6",
            ),
        ];
        for p in 1..=7u32 {
            let kopf = match p {
                1 => "1 Coulomb",
                3 => "2 Gaußsches Gesetz",
                6 => "3 Potential",
                _ => "Text",
            };
            v.push(s(p + 3, &format!("{kopf}\nWorte über Felder\n{p}")));
        }
        v
    }

    #[test]
    fn contents_with_shifted_printed_pages_land_on_the_pdf_pages() {
        let m = aus_inhaltsverzeichnis(&skript(), &[], 10);
        assert_eq!(
            m,
            [
                ("1 Coulomb".to_string(), 1, 4),
                ("1.1 Ladung".to_string(), 2, 5),
                ("2 Gaußsches Gesetz".to_string(), 1, 6),
                ("2.1 Fluss".to_string(), 2, 7),
                ("3 Potential".to_string(), 1, 9),
            ]
        );
        let k = kapitel_aus(&m, 10);
        assert_eq!((k[0].von, k[0].bis), (4, 5));
        assert_eq!((k[4].von, k[4].bis), (9, 10));
    }

    #[test]
    fn page_labels_win_and_a_title_finds_the_offset_without_printed_numbers() {
        // Labels: PDF page 4 is printed „1“.
        let labels: Vec<String> = ["a", "b", "c", "1", "2", "3", "4", "5", "6", "7"]
            .map(String::from)
            .to_vec();
        let mut ohne_zahlen = skript();
        for x in ohne_zahlen.iter_mut().skip(2) {
            x.text = x.text.rsplit_once('\n').unwrap().0.to_string();
        }
        assert_eq!(aus_inhaltsverzeichnis(&ohne_zahlen, &labels, 10)[2].2, 6);
        // No labels, no printed numbers: „Coulomb“ on PDF page 4 sets the offset.
        assert_eq!(aus_inhaltsverzeichnis(&ohne_zahlen, &[], 10)[4].2, 9);
    }

    #[test]
    fn no_contents_means_no_outline() {
        let mut v = skript();
        v.remove(1);
        assert!(aus_inhaltsverzeichnis(&v, &[], 10).is_empty());
        // A page of text that ends in numbers is no contents without its heading.
        let text = vec![s(1, "Es gilt E = 5\nund weiter 7\nalso 9\nsomit 11")];
        assert!(aus_inhaltsverzeichnis(&text, &[], 3).is_empty());
    }

    #[test]
    fn bookmarks_without_numbers_take_chapter_numbers_from_page_headings() {
        let marken = vec![
            ("Elektrodynamik".to_string(), 1, 12),
            ("Maxwell-Gleichungen".to_string(), 2, 13),
            ("Wellenoptik".to_string(), 1, 20),
        ];
        let seiten = vec![
            s(12, "Kapitel 7\nElektrodynamik\nEinleitung"),
            s(13, "7.1 Maxwell-Gleichungen\nText"),
            s(20, "Kapitel 8: Wellenoptik\nBeugung"),
        ];
        let m = nummeriere_aus_seiten(&marken, &seiten);
        assert_eq!(
            m,
            [
                ("Kapitel 7: Elektrodynamik".to_string(), 1, 12),
                ("7.1 Maxwell-Gleichungen".to_string(), 2, 13),
                ("Kapitel 8: Wellenoptik".to_string(), 1, 20),
            ]
        );
    }

    #[test]
    fn bookmarks_without_numbers_fall_back_to_hierarchy_and_skip_front_back_matter() {
        let marken = vec![
            ("Vorwort".to_string(), 1, 1),
            ("Inhaltsverzeichnis".to_string(), 1, 2),
            ("Elektrostatik".to_string(), 1, 5),
            ("Coulomb-Gesetz".to_string(), 2, 6),
            ("Gaußsches Gesetz".to_string(), 2, 9),
            ("Magnetostatik".to_string(), 1, 14),
            ("Literaturverzeichnis".to_string(), 1, 30),
        ];
        let m = nummeriere_aus_struktur(&marken);
        assert_eq!(
            m,
            [
                ("Vorwort".to_string(), 1, 1),
                ("Inhaltsverzeichnis".to_string(), 1, 2),
                ("1 Elektrostatik".to_string(), 1, 5),
                ("1.1 Coulomb-Gesetz".to_string(), 2, 6),
                ("1.2 Gaußsches Gesetz".to_string(), 2, 9),
                ("2 Magnetostatik".to_string(), 1, 14),
                ("Literaturverzeichnis".to_string(), 1, 30),
            ]
        );
    }

    #[test]
    fn already_numbered_bookmarks_stay_untouched_and_sync_subsection_counters() {
        let marken = vec![
            ("Kapitel 7: Elektrodynamik".to_string(), 1, 12),
            ("Induktion".to_string(), 2, 14),
            ("7.2 Verschiebungsstrom".to_string(), 2, 16),
        ];
        let m = nummeriere_aus_struktur(&marken);
        assert_eq!(
            m,
            [
                ("Kapitel 7: Elektrodynamik".to_string(), 1, 12),
                ("7.1 Induktion".to_string(), 2, 14),
                ("7.2 Verschiebungsstrom".to_string(), 2, 16),
            ]
        );
    }

    #[test]
    fn nicht_ulid_datei_schreibt_nicht_in_gliederungen() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let pdf = d.path().join("test.pdf");
        std::fs::write(&pdf, b"%PDF").unwrap();
        let g = LektionGliederung {
            quelle: "Optik/Skript.pdf".into(),
            seiten: 3,
            kapitel: Vec::new(),
            herkunft: GliederungHerkunft::Lesezeichen,
        };
        assert!(speichern(&v, "../ausbruch", &pdf, &g).is_err());
        assert!(speichern(&v, "Optik/Skript.pdf", &pdf, &g).is_err());
        assert!(gespeichert(&v, "../ausbruch", "Optik/Skript.pdf", &pdf).is_none());
        assert!(!d.path().join("ausbruch.json").exists());
    }
}
