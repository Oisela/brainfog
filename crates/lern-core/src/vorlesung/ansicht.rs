//! VL6: what the page "Vorlesungen" shows. The core cuts the text into its sections, hangs each
//! marker in the section it was set in, finds words in the text and says whether the sound is
//! still there; the page only draws it. Deleting a lecture takes its file and its sound; the
//! markers stay as lines in the log, which is only ever appended to.

use std::path::Path;

use serde::Serialize;
use unicode_normalization::UnicodeNormalization;

use super::{abgelehnt, abschnitte, aufarbeiten, datei, ton, Vorlesung, ORDNER};
use crate::{uebersicht, Id, Result, Vault};

/// Seconds played before and after a place.
pub const STELLE_VOR: u32 = 30;
pub const STELLE_NACH: u32 = 60;
/// Longest piece of text shown around a hit of the search.
const AUSZUG: usize = 120;
/// Hits of one search.
const MAX_TREFFER: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungZeile.ts"))]
pub struct VorlesungZeile {
    pub id: String,
    pub titel: String,
    pub nummer: u32,
    /// `JJJJ-MM-TT`.
    pub datum: String,
    /// Seconds.
    pub dauer: u32,
    /// There is text.
    pub text: bool,
    /// The sound is still in the app's data folder.
    pub ton: bool,
    pub marker_offen: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungStueck.ts"))]
pub struct VorlesungStueck {
    pub sekunde: u32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungMarker.ts"))]
pub struct VorlesungMarker {
    pub id: String,
    /// `nicht_verstanden`, `nachdenken`, `spaeter_pruefen`, `merken`, `notiz`, `todo`, `idee`.
    pub was: String,
    pub sekunde: u32,
    pub text: String,
    pub erledigt: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungAbschnitt.ts"))]
pub struct VorlesungAbschnitt {
    pub nr: u32,
    pub sekunde: u32,
    pub titel: String,
    pub stuecke: Vec<VorlesungStueck>,
    pub marker: Vec<VorlesungMarker>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungAnsicht.ts"))]
pub struct VorlesungAnsicht {
    pub zeile: VorlesungZeile,
    pub abschnitte: Vec<VorlesungAbschnitt>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VorlesungTreffer.ts"))]
pub struct VorlesungTreffer {
    pub sekunde: u32,
    /// From 1.
    pub abschnitt: u32,
    pub auszug: String,
}

/// Whether the sound of the lecture is still there: its recording, or the file it was made from
/// (VL8) as long as that lies where it was.
pub fn ton_da(ton_ordner: &Path, id: Id) -> bool {
    ton::fertig_pfad(ton_ordner, id).is_file() || datei::quelle_lesen(ton_ordner, id).is_some()
}

fn zeile(vault: &Vault, v: &Vorlesung, ton_ordner: &Path) -> Result<VorlesungZeile> {
    let offen = super::marker(vault, v.id)?
        .iter()
        .filter(|m| !m.erledigt)
        .count();
    Ok(VorlesungZeile {
        id: v.id.to_string(),
        titel: v.titel.clone(),
        nummer: v.nummer,
        datum: v.datum.to_string(),
        dauer: v.dauer,
        text: !v.stuecke.is_empty(),
        ton: ton_da(ton_ordner, v.id),
        marker_offen: u32::try_from(offen).unwrap_or(u32::MAX),
    })
}

/// The lectures of a subject, the newest first.
pub fn zeilen(vault: &Vault, fach: &str, ton_ordner: &Path) -> Result<Vec<VorlesungZeile>> {
    let mut alle = super::liste(vault, fach)?;
    alle.sort_by_key(|v| std::cmp::Reverse((v.datum, v.nummer)));
    alle.iter().map(|v| zeile(vault, v, ton_ordner)).collect()
}

/// One lecture as the page draws it: its text in sections, a marker in the section it was set
/// in. A lecture without sections is one section.
pub fn ansicht(vault: &Vault, id: Id, ton_ordner: &Path) -> Result<VorlesungAnsicht> {
    let v = abschnitte::lesen(vault, id)?;
    let marker = super::marker(vault, id)?;
    let grenzen: Vec<(u32, String)> = if v.abschnitte.is_empty() {
        vec![(0, "Die ganze Vorlesung".into())]
    } else {
        v.abschnitte
            .iter()
            .enumerate()
            .map(|(i, a)| {
                let titel = a
                    .titel
                    .clone()
                    .unwrap_or_else(|| format!("Abschnitt {}", i + 1));
                (a.sekunde, titel)
            })
            .collect()
    };
    let nr_von = |sekunde: u32| {
        grenzen
            .iter()
            .rposition(|(s, _)| *s <= sekunde)
            .unwrap_or(0)
    };
    let mut abschnitte: Vec<VorlesungAbschnitt> = grenzen
        .iter()
        .enumerate()
        .map(|(i, (sekunde, titel))| VorlesungAbschnitt {
            nr: u32::try_from(i + 1).unwrap_or(u32::MAX),
            sekunde: *sekunde,
            titel: titel.clone(),
            stuecke: Vec::new(),
            marker: Vec::new(),
        })
        .collect();
    for s in &v.stuecke {
        abschnitte[nr_von(s.sekunde)].stuecke.push(VorlesungStueck {
            sekunde: s.sekunde,
            text: s.text.clone(),
        });
    }
    for m in &marker {
        abschnitte[nr_von(m.sekunde)].marker.push(VorlesungMarker {
            id: m.id.to_string(),
            was: serde_json::to_value(m.was)
                .ok()
                .and_then(|w| w.as_str().map(str::to_string))
                .unwrap_or_default(),
            sekunde: m.sekunde,
            text: m.text.clone(),
            erledigt: m.erledigt,
        });
    }
    Ok(VorlesungAnsicht {
        zeile: zeile(vault, &v, ton_ordner)?,
        abschnitte,
    })
}

/// The text as the search compares it, like `normalisiere` of the app: lower case, without accents,
/// `ß` as `ss`. Folding changes lengths, so each folded byte comes with the number of the
/// character of `text` it stems from.
fn gefaltet(text: &str) -> (String, Vec<usize>) {
    let mut klein = String::with_capacity(text.len());
    let mut herkunft = Vec::with_capacity(text.len());
    for (i, c) in text.chars().enumerate() {
        for k in c
            .nfd()
            .filter(|z| !('\u{300}'..='\u{36f}').contains(z))
            .flat_map(char::to_lowercase)
        {
            match k {
                'ß' => klein.push_str("ss"),
                // The last sigma of a word: `Σ` alone never becomes this one.
                'ς' => klein.push('σ'),
                _ => klein.push(k),
            }
        }
        herkunft.resize(klein.len(), i);
    }
    (klein, herkunft)
}

/// Folds `ae`/`oe`/`ue` to the bare vowel, matching `falte()` of the app: a `ue` after `a`, `e`
/// or `q` stays unless followed by `b` ("neue", "Quelle", "Waermeuebergang").
fn digraphen_falten(text: &str, herkunft: &[usize]) -> (String, Vec<usize>) {
    let mut out = String::with_capacity(text.len());
    let mut out_herkunft = Vec::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if matches!(b, b'a' | b'o' | b'u')
            && bytes.get(i + 1) == Some(&b'e')
            && !(b == b'u'
                && i > 0
                && matches!(bytes[i - 1], b'a' | b'e' | b'q')
                && bytes.get(i + 2) != Some(&b'b'))
        {
            out.push(b as char);
            out_herkunft.push(herkunft[i]);
            i += 2;
        } else {
            let ch = text[i..].chars().next().expect("valid utf-8 boundary");
            out.push(ch);
            out_herkunft.resize(out.len(), herkunft[i]);
            i += ch.len_utf8();
        }
    }
    (out, out_herkunft)
}

/// The pieces of the text that hold `gesucht` (no matter the case, umlauts, `ae`/`oe`/`ue` and
/// `ß`), with the section and a short piece around the hit. Nothing to find in an empty search.
pub fn suche(vault: &Vault, id: Id, gesucht: &str) -> Result<Vec<VorlesungTreffer>> {
    let (g, g_herkunft) = gefaltet(gesucht.trim());
    if g.is_empty() {
        return Ok(Vec::new());
    }
    let (gf, _) = digraphen_falten(&g, &g_herkunft);
    let v = abschnitte::lesen(vault, id)?;
    let mut out = Vec::new();
    for s in &v.stuecke {
        let (klein, herkunft) = gefaltet(&s.text);
        let vor = if let Some(byte) = klein.find(&g) {
            herkunft[byte]
        } else {
            let (kf, kf_herkunft) = digraphen_falten(&klein, &herkunft);
            let Some(byte) = kf.find(&gf) else { continue };
            kf_herkunft[byte]
        };
        let start = vor.saturating_sub(AUSZUG / 4);
        let auszug: String = s.text.chars().skip(start).take(AUSZUG).collect();
        out.push(VorlesungTreffer {
            sekunde: s.sekunde,
            abschnitt: u32::try_from(aufarbeiten::abschnitt_von(&v, s.sekunde) + 1)
                .unwrap_or(u32::MAX),
            auszug: auszug.trim().to_string(),
        });
        if out.len() == MAX_TREFFER {
            break;
        }
    }
    Ok(out)
}

/// From where to where the sound plays for a place: [`STELLE_VOR`] before to [`STELLE_NACH`]
/// after, inside the recording.
pub fn stelle(v: &Vorlesung, sekunde: u32) -> (u32, u32) {
    (
        sekunde.saturating_sub(STELLE_VOR),
        sekunde
            .saturating_add(STELLE_NACH)
            .min(v.dauer.max(sekunde)),
    )
}

/// Deletes the sound of a lecture now, true if there was any. The text stays. Of a lecture made
/// from a file (VL8) only the note of where it lies goes: the file itself is never touched.
pub fn ton_loeschen(ton_ordner: &Path, id: Id) -> Result<bool> {
    let mut weg = false;
    for pfad in [
        ton::fertig_pfad(ton_ordner, id),
        datei::quelle_pfad(ton_ordner, id),
    ] {
        match crate::atomic::remove_file(&pfad) {
            Ok(()) => weg = true,
            Err(crate::Error::Io { source, .. })
                if source.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(weg)
}

/// Deletes a lecture with its sound. The markers stay as lines of the log.
pub fn loeschen(vault: &Vault, ton_ordner: &Path, id: Id) -> Result<()> {
    let v = abschnitte::lesen(vault, id)?;
    let fach = uebersicht::fach_verzeichnis(vault, &v.fach)?
        .ok_or_else(|| abgelehnt("Das Fach dieser Vorlesung gibt es nicht."))?;
    let pfad = fach.join(ORDNER).join(format!("{id}.md"));
    crate::atomic::remove_file(&pfad)?;
    ton_loeschen(ton_ordner, id)?;
    Ok(())
}

#[cfg(test)]
mod tests;
