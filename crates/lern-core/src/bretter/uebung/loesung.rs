//! The whole solution prepared ahead (LZ1): the preparation of the exercise has the tutor work
//! out every part as lines of the solution sheet, each with its layer (start, intermediate step,
//! result). The code reads and checks them, and at Go they stand on the sheet, covered. A click
//! uncovers the next stage (counted as help), „Weiter“ uncovers it when he has the line, and a
//! line of his own that matches a covered one uncovers up to it (code before AI). The sheet stays
//! in the middle of the board; the tutor points at its lines and may replace one in its place.
//! See `docs/format/loesungsblatt.md`, „Vorab verdeckt“.

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use super::{teil_buchstabe, zahlen};
use crate::bretter::abgelehnt;
use crate::bretter::plan::Lauf;
use crate::bretter::protokoll::WbPlanSchritt;
use crate::loesungsblatt::kern::{self, Wie};
use crate::loesungsblatt::{
    Abschnitt, AbschnittArt, Fassung, Herkunft, Inhalt, Loesungsblatt, Schicht, Skript, Sprache,
    Zeile,
};
use crate::{Id, Result, Vault};

/// Fence of the solution in the tutor's answer.
const ZAUN: &str = "```loesung";

/// The order's part about the solution, appended to the preparation of an exercise.
pub(super) const AUFTRAG: &str = "Rechne danach jede gewählte Teilaufgabe ganz durch und gib die \
     Lösung als Daten, in einem eigenen Block ```loesung … ``` ganz am Ende, nur JSON:\n\
     {\"sprache\": \"de\" oder \"en\" (die Sprache des Blatts), \"abschnitte\": [{\"aufgabe\": \
     \"<Nummer auf dem Blatt>\", \"teil\": \"<Buchstabe, ohne Teilaufgaben weglassen>\", \"art\": \
     \"gegeben\" | \"gesucht\" | \"schritt\", \"titel\": \"<nur bei schritt, eine Zeile>\", \
     \"zeilen\": [{\"art\": \"formel\", \"formel\": \"$…$\", \"schicht\": \"ansatz\", \"skript\": \
     {\"quelle\": \"<PDF-Pfad>\", \"seite\": 12}}, …]}]}\n\
     Zeilen: `satz` mit `text`, `formel` mit genau einer `$…$`, `kette` mit `formeln` (2 bis 20), \
     `ergebnis` mit `formel` und `stufe` (`schluss` für den Schlusswert, sonst `zwischen`). Jede \
     Zeile hat `schicht`: `ansatz` (Gegeben, Gesucht, der Anfang), `zwischen` (Rechenschritte) \
     oder `ergebnis` (Ergebnis). Optionales `skript` (`{\"quelle\": \"<PDF-Pfad>\", \"seite\": <Zahl>}`) \
     gehört an jede Formelzeile (`formel`, `kette`, `ergebnis`), die aus dem Skriptum statt vom \
     Übungsblatt stammt (besonders im `gegeben`-Abschnitt), damit die App Quelle und Seite direkt \
     anzeigt. Jede Teilaufgabe endet mit genau einem `ergebnis` mit `stufe` `schluss`. Kurze \
     Zeilen wie auf einem schönen Lösungsblatt, in der Notation, die unten steht — die Notation \
     des Prio-1-Hauptskriptums gilt 1:1 (z. B. `+ h.c.` nicht still anders umschreiben). \
     Er sieht die Lösung nicht: sie liegt verdeckt auf dem Blatt und wird Stufe für Stufe \
     aufgedeckt.";

/// The prepared solution, carried in the plan from preparation to Go.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Vorlage {
    pub sprache: Sprache,
    pub abschnitte: Vec<Abschnitt>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RohAbschnitt {
    aufgabe: String,
    #[serde(default)]
    teil: Option<String>,
    art: AbschnittArt,
    #[serde(default)]
    titel: Option<String>,
    zeilen: Vec<RohZeile>,
}

#[derive(Deserialize)]
struct RohZeile {
    #[serde(flatten)]
    inhalt: Inhalt,
    schicht: Schicht,
    #[serde(default)]
    skript: Option<Skript>,
}

/// The solution out of the tutor's answer: `None` when it has no block ```loesung (an old
/// preparation, or he left it out), else every line checked by the rules of the sheet, all
/// covered. A block that does not hold is refused with the reason.
pub fn aus(text: &str) -> std::result::Result<Option<Vorlage>, String> {
    let Some(start) = text.find(ZAUN) else {
        return Ok(None);
    };
    let rest = &text[start + ZAUN.len()..];
    let json = rest.split("```").next().unwrap_or_default();
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Roh {
        sprache: Sprache,
        abschnitte: Vec<RohAbschnitt>,
    }
    let roh: Roh = serde_json::from_str(json.trim())
        .map_err(|_| "Das Lösungsformat ist ungültig (kein gültiges JSON).".to_string())?;
    if roh.abschnitte.is_empty() {
        return Err("Die Lösung hat keinen Abschnitt.".into());
    }
    let abschnitte: Vec<Abschnitt> = roh
        .abschnitte
        .into_iter()
        .map(|a| Abschnitt {
            id: Id::new(),
            art: a.art,
            aufgabe: Some(a.aufgabe.trim().to_string()),
            teil: a
                .teil
                .map(|t| t.trim().trim_end_matches([')', '.']).to_lowercase())
                .filter(|t| !t.is_empty()),
            titel: a.titel,
            zeilen: a
                .zeilen
                .into_iter()
                .map(|z| Zeile {
                    id: Id::new(),
                    fassung: Fassung {
                        inhalt: z.inhalt,
                        herkunft: Herkunft::Vorbereitet,
                        skript: z.skript,
                    },
                    vorher: Vec::new(),
                    schicht: Some(z.schicht),
                    verdeckt: true,
                })
                .collect(),
        })
        .collect();
    // Every rule of the sheet, on a sheet of its own, before anything is kept.
    let mut probe = Loesungsblatt::neu("Lösung", Id::new(), roh.sprache);
    probe.abschnitte = abschnitte.clone();
    probe
        .pruefe()
        .map_err(|_| "Die Lösung enthält ungültige Abschnitte oder Formeln.".to_string())?;
    // Each part ends in exactly one final value, so „solved“ is a fact of the sheet.
    // A shared header section `(Some(aufg), None)` of a multi-part task carries no final value
    // of its own; each sub-task carries its own.
    let mut teile: Vec<(Option<String>, Option<String>)> = Vec::new();
    for a in &abschnitte {
        let k = (a.aufgabe.clone(), a.teil.clone());
        if !teile.contains(&k) {
            teile.push(k);
        }
    }
    for (aufgabe, teil) in &teile {
        let schluss = abschnitte
            .iter()
            .filter(|a| (&a.aufgabe, &a.teil) == (aufgabe, teil))
            .flat_map(|a| &a.zeilen)
            .filter(|z| {
                matches!(
                    z.fassung.inhalt,
                    Inhalt::Ergebnis {
                        stufe: crate::loesungsblatt::Stufe::Schluss,
                        ..
                    }
                )
            })
            .count();
        let ist_kopf = teil.is_none() && teile.iter().any(|(a, t)| a == aufgabe && t.is_some());
        if ist_kopf {
            if schluss > 0 {
                let wort = if schluss == 1 {
                    "einen Schlusswert".to_string()
                } else {
                    format!("{schluss} Schlusswerte")
                };
                return Err(format!(
                    "Aufgabe {} hat im gemeinsamen Abschnitt {wort} – bei Teilaufgaben gehört der \
                     Schlusswert jeweils ans Ende jeder Teilaufgabe.",
                    aufgabe.as_deref().unwrap_or("?"),
                ));
            }
            continue;
        }
        if schluss != 1 {
            let name = format!(
                "Aufgabe {}{}",
                aufgabe.as_deref().unwrap_or("?"),
                teil.as_deref().map_or(String::new(), |t| format!(" {t})")),
            );
            return Err(if schluss == 0 {
                format!("{name} hat keinen Schlusswert – genau ein Endergebnis gehört ans Ende.")
            } else {
                format!(
                    "{name} hat {schluss} Schlusswerte – genau ein Endergebnis gehört ans Ende."
                )
            });
        }
    }
    Ok(Some(Vorlage {
        sprache: roh.sprache,
        abschnitte,
    }))
}

/// The answer without the block of the solution: the plan reader never sees it.
pub fn ohne(text: &str) -> String {
    match text.find(ZAUN) {
        Some(i) => {
            let nach = &text[i + ZAUN.len()..];
            let ende = nach.find("```").map_or("", |e| &nach[e + 3..]);
            format!("{}{}", &text[..i], ende)
        }
        None => text.to_string(),
    }
}

/// The sheet holds a prepared solution: then lines are only uncovered or replaced, never added.
pub fn vorbereitet(b: &Loesungsblatt) -> bool {
    b.abschnitte
        .iter()
        .flat_map(|a| &a.zeilen)
        .any(|z| z.schicht.is_some())
}

/// Number on the sheet and letter of the part at `(s, t)`, as the prepared sections carry them.
fn teil_von(
    schritte: &[WbPlanSchritt],
    s: usize,
    t: Option<usize>,
) -> (Option<String>, Option<String>) {
    let Some(schritt) = schritte.get(s) else {
        return (None, None);
    };
    let nr = zahlen(&schritt.titel).first().map(u32::to_string);
    let teil = t
        .and_then(|t| schritt.teile.get(t))
        .and_then(|x| teil_buchstabe(x))
        .map(|(c, _)| c.to_string());
    (nr, teil)
}

/// The lines of the part `(s, t)` in sheet order; a part the sheet does not name (numbers that
/// do not fit) falls back to the whole sheet, so a click always uncovers something.
pub(super) fn teil_zeilen<'a>(
    b: &'a Loesungsblatt,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
    ganze_aufgabe: bool,
) -> Vec<&'a Zeile> {
    let (nr, teil) = teil_von(&l.schritte, s, t);
    let passt = |a: &Abschnitt| {
        nr.is_some()
            && a.aufgabe == nr
            && (ganze_aufgabe || teil.is_none() || a.teil.is_none() || a.teil == teil)
    };
    let eigene: Vec<&Zeile> = b
        .abschnitte
        .iter()
        .filter(|a| passt(a))
        .flat_map(|a| &a.zeilen)
        .collect();
    if eigene.is_empty() {
        return b.abschnitte.iter().flat_map(|a| &a.zeilen).collect();
    }
    eigene
}

/// LaTeX as compared: without `$`, spaces, `\left`/`\right` and spacing commands, and without a
/// closing full stop or comma. Braces stay: they carry the structure (`\frac{1}{2m}` is not
/// `\frac{12}{m}`).
fn normal(f: &str) -> String {
    let mut s = f.trim().trim_matches('$').to_string();
    for weg in [
        "\\left",
        "\\right",
        "\\displaystyle",
        "\\qquad",
        "\\quad",
        "\\,",
        "\\;",
        "\\!",
        "\\:",
    ] {
        s = s.replace(weg, "");
    }
    s.retain(|c| !c.is_whitespace());
    s.trim_end_matches(['.', ',']).to_string()
}

/// His formula matches the line: the same as the line, or as one link of its chain.
pub fn passt(seine: &str, z: &Zeile) -> bool {
    let seine = normal(seine);
    !seine.is_empty()
        && z.fassung
            .inhalt
            .formeln()
            .iter()
            .any(|f| normal(f) == seine)
}

/// Up to which line of `zeilen` his formula reaches: the last covered line it matches, with
/// every covered line before it in the part (he got there himself) and the rest of its stage.
pub(super) fn treffer(zeilen: &[&Zeile], seine: &str) -> Vec<Id> {
    let Some(i) = zeilen.iter().rposition(|z| z.verdeckt && passt(seine, z)) else {
        return Vec::new();
    };
    let schicht = zeilen[i].schicht;
    let ende = i + zeilen[i + 1..]
        .iter()
        .take_while(|z| z.verdeckt && z.schicht == schicht)
        .count();
    zeilen[..=ende]
        .iter()
        .filter(|z| z.verdeckt)
        .map(|z| z.id)
        .collect()
}

/// Lays the prepared sheet on the new board of the exercise at Go, every line covered, with its
/// tile; the sheet's title is the board's.
pub(super) fn anlegen(
    vault: &Vault,
    brett: &str,
    titel: &str,
    plan: &str,
    datei: Option<&str>,
    v: &Vorlage,
    jetzt: DateTime<FixedOffset>,
) -> Result<Loesungsblatt> {
    let brett_id: Id = brett
        .parse()
        .map_err(|_| abgelehnt(format!("Kein Brett mit der ID „{brett}“.")))?;
    // Fresh IDs per Go: a preparation brought back twice must not share line IDs.
    let mut abschnitte = v.abschnitte.clone();
    for a in &mut abschnitte {
        a.id = Id::new();
        for z in &mut a.zeilen {
            z.id = Id::new();
        }
    }
    let b = kern::anlegen_vorbereitet(
        vault,
        titel,
        brett_id,
        v.sprache,
        datei.and_then(|d| d.parse().ok()),
        plan.parse().ok(),
        abschnitte,
    )?;
    super::blatt::kachel_legen(vault, brett, b.id, jetzt)?;
    Ok(b)
}

/// Uncovers `zeilen` on the board's prepared sheet; nothing to do when there is no such sheet.
pub(super) fn decke_auf(
    vault: &Vault,
    b: &Loesungsblatt,
    zeilen: &[Id],
    wie: Wie,
    jetzt: DateTime<FixedOffset>,
) -> Result<Vec<Id>> {
    if zeilen.is_empty() {
        return Ok(Vec::new());
    }
    kern::aufdecken(vault, b.id, zeilen, wie, jetzt).map(|(_, offen)| offen)
}

/// The lines as words for the tutor's order: what now stands open, by ID.
pub(super) fn beschreibe(b: &Loesungsblatt, ids: &[Id]) -> String {
    ids.iter()
        .filter_map(|id| b.zeile(*id))
        .map(|z| {
            let was = match &z.fassung.inhalt {
                Inhalt::Satz { text } => text.clone(),
                Inhalt::Formel { formel, .. } | Inhalt::Ergebnis { formel, .. } => formel.clone(),
                Inhalt::Kette { formeln } => formeln.join(" ⇒ "),
            };
            format!("- {} ({}): {was}\n", z.id, schicht_name(z.schicht))
        })
        .collect()
}

fn schicht_name(s: Option<Schicht>) -> &'static str {
    match s {
        Some(Schicht::Ansatz) => "Ansatz",
        Some(Schicht::Zwischen) => "Zwischenschritt",
        Some(Schicht::Ergebnis) => "Ergebnis",
        None => "Zeile",
    }
}

#[cfg(test)]
pub(super) mod tests;
