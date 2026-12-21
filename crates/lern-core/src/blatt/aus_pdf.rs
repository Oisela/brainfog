//! A sheet from its PDF (0.8.21, T1b, test point 27): the text is read by code (the app's pdf.js
//! text if it is current, else lopdf), the numbers of tasks and parts are found by code. A model
//! only steps in where the code finds none: it then names `nummern` itself. Writes through
//! [`super::blatt_schreiben`], so a sheet has one set of rules however it comes in.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use super::{abgelehnt, blaetter, blatt_schreiben, eine_zeile, nummern, pruefe_fristen};
use super::{BlattEingabe, TeilEingabe};
use crate::error::Result;
use crate::{dateien, pdf, pdftext, steuerung, uebersicht, Vault};

/// A sheet is a few pages; more is another kind of file.
pub const MAX_SEITEN: usize = 20;
/// Words that open a task, folded (`dateien::gefaltet`). Vienna calls them „Beispiel“.
const AUFGABE_WOERTER: &[&str] = &["aufgabe", "beispiel", "bsp", "problem", "exercise", "task"];

/// What `blatt_aus_pdf` takes, the same in the app and over the bridge.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattAusPdf.ts"))]
pub struct BlattAusPdf {
    pub fach: String,
    /// As `zeige_pdf` names it: the path below its folder, or a file name that is unique.
    pub pdf: String,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub titel: Option<String>,
    #[cfg_attr(feature = "ts", ts(optional))]
    pub abgabe: Option<String>,
    /// Only where the code found none: `5` or `1a, 1b, 2`, as by hand.
    #[cfg_attr(feature = "ts", ts(optional))]
    pub nummern: Option<String>,
    pub trocken: bool,
}

/// What came of it. `id` is `None` on a dry run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "BlattAusPdfErgebnis.ts"))]
pub struct BlattAusPdfErgebnis {
    pub id: Option<String>,
    pub titel: String,
    /// The PDF as the sheet links it.
    pub link: String,
    pub nummern: Vec<String>,
    /// The numbers came from the text of the PDF, not from `nummern`.
    pub aus_text: bool,
}

/// The number of a task this line opens: „Aufgabe 3“, „Beispiel 2:“, „Problem 1 (Lens)“, with a
/// part glued to it („Aufgabe 1a)“ is 1 and a). After the number comes nothing, a sign or a
/// title; a lowercase word makes it a sentence („Beispiel 2 zeigt …“), no task.
pub(crate) fn kopf_nummer(zeile: &str) -> Kopf {
    let t = zeile.trim();
    let ende = t.find(|c: char| !c.is_alphabetic()).unwrap_or(t.len());
    if !AUFGABE_WOERTER.contains(&dateien::gefaltet(&t[..ende]).as_str()) {
        return None;
    }
    // „Aufgabe3“ carries its number, „Aufgabe Nr. 3“ has a word between.
    let mut rest = t[ende..].trim_start();
    if let Some(r) = rest.strip_prefix("Nr").or_else(|| rest.strip_prefix("nr")) {
        rest = r.trim_start_matches(['.', ' ']);
    }
    let ziffern: String = rest.chars().take_while(char::is_ascii_digit).collect();
    let n = ziffern.parse().ok()?;
    rest = &rest[ziffern.len()..];
    let mut teil = None;
    if let Some(c) = rest.chars().next().filter(char::is_ascii_lowercase) {
        if rest[1..]
            .chars()
            .next()
            .is_none_or(|d| !d.is_alphanumeric())
        {
            teil = Some(c);
            rest = &rest[1..];
        }
    }
    match rest.trim_start().chars().next() {
        None => Some((n, teil)),
        Some(c) if c.is_uppercase() || ".:)(–-".contains(c) => Some((n, teil)),
        Some(_) => None,
    }
}

/// A numbered line without a word: „1. Brechung“, „2) Linse“. A digit after it is a value
/// („1. 5 cm“), no task.
pub(crate) fn listen_nummer(zeile: &str) -> Kopf {
    let t = zeile.trim_start();
    let ziffern: String = t.chars().take_while(char::is_ascii_digit).collect();
    if ziffern.is_empty() || ziffern.len() > 2 {
        return None;
    }
    let rest = &t[ziffern.len()..];
    let rest = rest.strip_prefix(['.', ')'])?;
    let mut zeichen = rest.chars();
    let danach = rest.trim_start().chars().next()?;
    (zeichen.next()?.is_whitespace() && danach.is_alphabetic())
        .then(|| ziffern.parse().ok().map(|n| (n, None)))
        .flatten()
}

/// The parts on one line, from `naechster` on and only in order: „a)“ or „a.“ at its start,
/// „(a)“ anywhere after a space. „aus (a)“ after a is no new part.
fn teile_in_zeile(zeile: &str, naechster: &mut char, out: &mut Vec<char>) {
    let t = zeile.trim();
    let mut ab = 0;
    while *naechster <= 'z' {
        let e = *naechster;
        let am_anfang = ab == 0
            && (t.starts_with(&format!("{e})")) || t.starts_with(&format!("{e}.")))
            && t[2..].chars().next().is_none_or(char::is_whitespace);
        let ende = if am_anfang {
            Some(2)
        } else {
            let muster = format!("({e})");
            t[ab..].match_indices(&muster).find_map(|(i, _)| {
                let vorher = t[..ab + i].chars().last();
                vorher
                    .is_none_or(char::is_whitespace)
                    .then_some(ab + i + muster.len())
            })
        };
        let Some(ende) = ende else { break };
        out.push(e);
        *naechster = char::from(e as u8 + 1);
        ab = ende;
    }
}

/// Tasks and their parts, with `kopf` finding the line that opens a task. A task goes on with its
/// own number (a continued page) or the next one; another number is a mention („wie in
/// Aufgabe 1“), not a task.
/// A task's number and a part glued to it, if the line opens one.
pub(crate) type Kopf = Option<(u32, Option<char>)>;

fn aufgaben(text: &str, kopf: fn(&str) -> Kopf) -> Vec<(u32, Vec<char>)> {
    let mut out: Vec<(u32, Vec<char>)> = Vec::new();
    let mut naechster = 'a';
    for zeile in text.lines() {
        if let Some((n, angehaengt)) = kopf(zeile) {
            match out.last() {
                None => out.push((n, Vec::new())),
                Some((m, _)) if m.checked_add(1) == Some(n) => out.push((n, Vec::new())),
                Some((m, _)) if n == *m => {}
                Some(_) => continue,
            }
            if out.last().is_some_and(|(_, t)| t.is_empty()) {
                naechster = 'a';
            }
            // The rest of the header line may hold the first parts.
            let rest = zeile
                .trim_start()
                .split_once(char::is_whitespace)
                .map_or("", |(_, r)| r);
            if let Some((_, teile)) = out.last_mut() {
                if angehaengt == Some(naechster) {
                    teile.push(naechster);
                    naechster = char::from(naechster as u8 + 1);
                }
                teile_in_zeile(rest, &mut naechster, teile);
            }
            continue;
        }
        if let Some((_, teile)) = out.last_mut() {
            teile_in_zeile(zeile, &mut naechster, teile);
        }
    }
    out
}

/// The numbers of a sheet's text, as the sheet stores them: `1a`, `1b`, `2`. Tasks under a word
/// first; else numbered lines, and then at least two, since one numbered line can be anything.
/// Empty where the code cannot tell: then the model names them.
pub fn nummern_im_text(text: &str) -> Vec<String> {
    let mut a = aufgaben(text, kopf_nummer);
    if a.is_empty() {
        a = aufgaben(text, listen_nummer);
        if a.len() < 2 {
            return Vec::new();
        }
    }
    a.into_iter()
        .flat_map(|(n, teile)| {
            if teile.is_empty() {
                vec![n.to_string()]
            } else {
                teile.into_iter().map(|t| format!("{n}{t}")).collect()
            }
        })
        .collect()
}

/// „Blatt 10“ where the file name has a sheet number, else the file name without `.pdf`.
fn titel_aus(quelle: &str) -> String {
    let name = pdf::name_von(quelle);
    match crate::bretter::uebung::blatt_nummer(name, false) {
        Some(n) => format!("Blatt {n}"),
        None => {
            let bytes = name.as_bytes();
            if bytes.len() > 4 && bytes[bytes.len() - 4..].eq_ignore_ascii_case(b".pdf") {
                name[..name.len() - 4].to_string()
            } else {
                name.to_string()
            }
        }
    }
}

/// The text of the PDF: the app's, if it read the file as it is now, else read here.
fn text_von(vault: &Vault, quelle: &str) -> Result<String> {
    let seiten = match pdftext::aktuell(vault, quelle)? {
        Some(s) => s,
        None => pdftext::sofort(vault, quelle, 1, MAX_SEITEN)?
            .map(|(_, s)| s)
            .unwrap_or_default(),
    };
    Ok(seiten
        .iter()
        .take(MAX_SEITEN)
        .map(|s| s.text.as_str())
        .collect::<Vec<_>>()
        .join("\n"))
}

/// Creates the sheet of a PDF in a subject, its numbers from the text unless `nummern` names
/// them. Refused, with nothing written: an unknown subject or PDF, one of an exam kept back, a
/// PDF that already has its sheet there, no numbers found.
pub fn anlegen(vault: &Vault, e: &BlattAusPdf, heute: NaiveDate) -> Result<BlattAusPdfErgebnis> {
    let fach = e.fach.trim();
    if uebersicht::fach_verzeichnis(vault, fach)?.is_none() {
        let (faecher, _) = crate::objekte::list(vault, crate::objekte::Typ::Fach)?;
        let da: Vec<String> = faecher
            .iter()
            .filter_map(|o| Some(format!("{} (`{}`)", o.titel(), o.id()?)))
            .collect();
        return Err(abgelehnt(format!(
            "Das Fach „{fach}“ gibt es nicht. `fach` ist die ID eines Fachs, vorhanden: {}.",
            if da.is_empty() {
                "keines".into()
            } else {
                da.join(", ")
            }
        )));
    }
    let gesucht = e.pdf.trim();
    if steuerung::pdf_verdeckt(&steuerung::zurueckgehaltene_pdfs(vault)?, gesucht) {
        return Err(abgelehnt(
            "Dieses PDF gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.",
        ));
    }
    let fund = pdf::fund(vault, gesucht)?.ok_or_else(|| {
        abgelehnt(format!(
            "Das PDF „{gesucht}“ gibt es auf diesem Gerät nicht. {}",
            pdf::nicht_gefunden_hinweis(vault)
        ))
    })?;
    let link = fund.quelle;
    if let Some(b) = blaetter(vault, fach, heute)?
        .into_iter()
        .find(|b| b.link.as_deref() == Some(link.as_str()))
    {
        return Err(abgelehnt(format!(
            "Zu diesem PDF gibt es im Fach schon das Blatt „{}“ (`{}`).",
            b.titel, b.id
        )));
    }
    let von_hand = e
        .nummern
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty());
    let liste = match von_hand {
        Some(n) => nummern(n),
        None => nummern_im_text(&text_von(vault, &link)?),
    };
    if liste.is_empty() {
        return Err(abgelehnt(
            "Im Text des PDFs stehen keine Nummern, die das Programm erkennt (kein Text, oder \
             weder „Aufgabe 1“ noch „1.“ mit „a)“). Die Nummern dann von Hand angeben \
             (`nummern`), z. B. `1a, 1b, 2`.",
        ));
    }
    let titel = match e.titel.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        Some(t) => eine_zeile(t, "Der Titel")?,
        None => titel_aus(&link),
    };
    let mut gesehen = std::collections::BTreeSet::new();
    if let Some(doppelt) = liste.iter().find(|n| !gesehen.insert(n.as_str())) {
        return Err(abgelehnt(format!(
            "Die Nummer {doppelt} kommt zweimal vor."
        )));
    }
    pruefe_fristen(e.abgabe.as_deref(), None)?;
    let id = if e.trocken {
        None
    } else {
        let _ = crate::aufgaben_cache::erstelle_lokal(
            vault,
            &link,
            crate::aufgaben_cache::QuellenArt::Uebungsblatt,
        );
        Some(blatt_schreiben(
            vault,
            &BlattEingabe {
                fach: fach.to_string(),
                titel: Some(titel.clone()),
                abgabe: e.abgabe.clone(),
                link: Some(link.clone()),
                teilaufgaben: Some(
                    liste
                        .iter()
                        .map(|nr| TeilEingabe {
                            nr: nr.clone(),
                            ..TeilEingabe::default()
                        })
                        .collect(),
                ),
                ..BlattEingabe::default()
            },
        )?)
    };
    Ok(BlattAusPdfErgebnis {
        id,
        titel,
        link,
        nummern: liste,
        aus_text: von_hand.is_none(),
    })
}

#[cfg(test)]
mod tests;
