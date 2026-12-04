//! Terms a step uses before the learning path introduced them (docs/format/voraussetzungen.md).
//! Only a warning: the check cannot know what the learner already knows from elsewhere.

use std::collections::BTreeSet;

use serde_yaml::Value;

use super::{voraussetzungen, zeilen, Befund, Lektion};
use crate::objekte::{self, Typ};
use crate::{Id, Vault};

/// Shorter titles and aliases ("Ort", "Weg") would match nearly every step.
const MIN_LAENGE: usize = 4;

pub(super) fn begriffe(v: &Vault, text: &str, l: &Lektion, b: &mut Vec<Befund>) {
    let Some(fach) = l.frontmatter.get_str("fach") else {
        return;
    };
    // An unreadable node folder is reported by `lern pruefe` elsewhere; no terms then.
    let Ok((knoten, _)) = objekte::list(v, Typ::Knoten) else {
        return;
    };
    // Each name with its lowercase form, worked out once instead of per step.
    let liste: Vec<(Id, Vec<(String, String)>)> = knoten
        .iter()
        .filter(|o| o.doc.get_str("fach") == Some(fach) && o.doc.get_str("art") != Some("aufgabe"))
        .filter_map(|o| {
            let aliase = o.doc.meta.get("aliase").and_then(Value::as_sequence);
            let namen: Vec<(String, String)> = std::iter::once(o.titel())
                .chain(aliase.into_iter().flatten().filter_map(Value::as_str))
                .map(|n| n.trim().to_string())
                .filter(|n| n.chars().count() >= MIN_LAENGE)
                .map(|n| {
                    let klein = n.to_lowercase();
                    (n, klein)
                })
                .collect();
            Some((o.id()?, namen)).filter(|(_, n)| !n.is_empty())
        })
        .collect();
    if liste.is_empty() {
        return;
    }

    let zeilen = zeilen(text);
    let mut bekannt: BTreeSet<Id> = voraussetzungen(&l.frontmatter).into_iter().collect();
    let erster = l.schritte.first().map_or(usize::MAX, |s| s.zeile);
    let mut markiert: Vec<String> = zeilen
        .iter()
        .filter(|z| z.nr < erster)
        .flat_map(|z| marken(z.text))
        .collect();
    for (i, s) in l.schritte.iter().enumerate() {
        let ende = l.schritte.get(i + 1).map_or(usize::MAX, |n| n.zeile);
        let teil: Vec<(usize, String)> = zeilen
            .iter()
            .filter(|z| z.nr >= s.zeile && z.nr < ende)
            .map(|z| (z.nr, z.text.to_lowercase()))
            .collect();
        bekannt.extend(&s.lehrt);
        markiert.extend(teil.iter().flat_map(|(_, z)| marken(z)));
        for (id, namen) in &liste {
            if bekannt.contains(id) {
                continue;
            }
            if namen
                .iter()
                .any(|(_, n)| markiert.iter().any(|m| enthaelt(m, n)))
            {
                bekannt.insert(*id);
                continue;
            }
            let treffer = teil.iter().find_map(|(nr, zeile)| {
                let (name, _) = namen.iter().find(|(_, n)| enthaelt(zeile, n))?;
                Some((*nr, name))
            });
            if let Some((nr, name)) = treffer {
                b.push(Befund::warnung(
                    nr,
                    format!(
                        "Fachbegriff „{name}“ (Knoten {id}) wird in `{}` benutzt, ist aber vorher weder eingeführt (`lehrt`, `==…==`) noch in `voraussetzungen` genannt",
                        s.id
                    ),
                ));
                bekannt.insert(*id);
            }
        }
    }
}

/// Lowercased `==…==` marks of a line: the pieces between the pairs.
fn marken(zeile: &str) -> impl Iterator<Item = String> + '_ {
    zeile.split("==").skip(1).step_by(2).map(str::to_lowercase)
}

/// `begriff` at the start of a word, so "Fourier-Ebenen" uses "Fourier-Ebene" and
/// "Gesamtmasse" does not use "Masse". Both sides lowercased.
fn enthaelt(text: &str, begriff: &str) -> bool {
    text.match_indices(begriff).any(|(i, _)| {
        !text[..i]
            .chars()
            .next_back()
            .is_some_and(char::is_alphanumeric)
    })
}
