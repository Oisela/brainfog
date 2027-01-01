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
     \"<Nummer wie im Plan, z. B. 5.1>\", \"teil\": \"<Buchstabe, ohne Teilaufgaben weglassen>\", \"art\": \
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
/// covered. A block that does not hold is refused with the concrete reason.
pub fn aus(text: &str) -> std::result::Result<Option<Vorlage>, String> {
    let Some(start) = text.rfind(ZAUN) else {
        return Ok(None);
    };
    let rest = &text[start + ZAUN.len()..];
    let nach_kopf = match rest.find('\n') {
        Some(i) if !rest[..i].contains('{') => &rest[i + 1..],
        _ => rest,
    };
    let json = nach_kopf.split("```").next().unwrap_or_default();
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Roh {
        sprache: Sprache,
        abschnitte: Vec<RohAbschnitt>,
    }
    let wert: serde_json::Value = serde_json::from_str(json.trim()).map_err(|e| {
        format!(
            "Das Lösungsformat ist ungültig (kein gültiges JSON: {}).",
            ohne_backticks(&e.to_string())
        )
    })?;
    let roh = Roh::deserialize(&wert).map_err(|e| feldfehler(&wert, e))?;
    if roh.abschnitte.is_empty() {
        return Err("Die Lösung hat keinen Abschnitt.".into());
    }
    let standard_titel = match roh.sprache {
        Sprache::De => "Rechenschritt",
        Sprache::En => "Step",
    };
    let abschnitte: Vec<Abschnitt> = roh
        .abschnitte
        .into_iter()
        .map(|a| {
            let titel = match a.art {
                AbschnittArt::Gegeben | AbschnittArt::Gesucht => None,
                AbschnittArt::Schritt => Some(
                    a.titel
                        .map(|t| einzeilig(&ohne_term_marken(&t)))
                        .filter(|t| !t.is_empty())
                        .unwrap_or_else(|| standard_titel.into()),
                ),
            };
            Abschnitt {
                id: Id::new(),
                art: a.art,
                aufgabe: Some(normalisiere_aufgabe(&a.aufgabe)),
                teil: a.teil.as_deref().and_then(normalisiere_teil),
                titel,
                zeilen: a
                    .zeilen
                    .into_iter()
                    .map(|z| {
                        let inhalt = normalisiere_inhalt(z.inhalt);
                        let skript = if matches!(inhalt, Inhalt::Satz { .. }) {
                            None
                        } else {
                            z.skript.map(|s| Skript {
                                quelle: einzeilig(&s.quelle),
                                seite: s.seite,
                            })
                        };
                        Zeile {
                            id: Id::new(),
                            fassung: Fassung {
                                inhalt,
                                herkunft: Herkunft::Vorbereitet,
                                skript,
                            },
                            vorher: Vec::new(),
                            schicht: Some(z.schicht),
                            verdeckt: true,
                            pruef_siegel: None,
                        }
                    })
                    .collect(),
            }
        })
        .collect();
    // Every rule of the sheet, on a sheet of its own, before anything is kept.
    let mut probe = Loesungsblatt::neu("Lösung", Id::new(), roh.sprache);
    probe.abschnitte = abschnitte.clone();
    probe.pruefe().map_err(|e| {
        let detail = prueffehler_text(&abschnitte, &e);
        format!(
            "Die Lösung enthält ungültige Abschnitte oder Formeln ({}).",
            detail.trim_end_matches('.')
        )
    })?;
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

/// Valid JSON whose fields do not fit: the error of the innermost piece with the way to it
/// (task, section, line), so the correction round knows what to fix.
fn feldfehler(wert: &serde_json::Value, e: serde_json::Error) -> String {
    fn liste<'a>(v: &'a serde_json::Value, k: &str) -> &'a [serde_json::Value] {
        v.get(k)
            .and_then(|x| x.as_array())
            .map_or(&[], Vec::as_slice)
    }
    for (i, a) in liste(wert, "abschnitte").iter().enumerate() {
        let Err(mut fehler) = RohAbschnitt::deserialize(a) else {
            continue;
        };
        let text = |k: &str| a.get(k).and_then(|x| x.as_str());
        let mut ort = format!(
            "Aufgabe {}{}, Abschnitt {}",
            text("aufgabe").map_or("?".into(), normalisiere_aufgabe),
            text("teil")
                .and_then(normalisiere_teil)
                .map_or(String::new(), |t| format!(" {t})")),
            i + 1
        );
        for (j, z) in liste(a, "zeilen").iter().enumerate() {
            if let Err(f) = RohZeile::deserialize(z) {
                ort.push_str(&format!(", Zeile {}", j + 1));
                fehler = f;
                break;
            }
        }
        return format!(
            "Das Lösungsformat ist ungültig ({ort}: {}).",
            ohne_backticks(&fehler.to_string())
        );
    }
    format!(
        "Das Lösungsformat ist ungültig ({}).",
        ohne_backticks(&e.to_string())
    )
}

/// The answer without any block of the solution: the plan reader never sees it.
pub fn ohne(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find(ZAUN) {
        out.push_str(&rest[..i]);
        let nach = &rest[i + ZAUN.len()..];
        match nach.find("```") {
            Some(e) => rest = &nach[e + 3..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

fn ohne_backticks(s: &str) -> String {
    s.replace('`', "")
}

fn einzeilig(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Strips harmless whiteboard term marks `\htmlClass{t-<name>}{X}` -> `X`; any other
/// `\htmlClass` or forbidden command stays untouched so sheet validation rejects it.
fn ohne_term_marken(s: &str) -> String {
    const MARKE: &str = "\\htmlClass{t-";
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(MARKE) {
        out.push_str(&rest[..i]);
        let nach = &rest[i + MARKE.len()..];
        let Some(j) = nach.find("}{") else {
            out.push_str(&rest[i..]);
            return out;
        };
        let name = &nach[..j];
        if name.is_empty()
            || !name
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        {
            out.push_str(&rest[i..i + MARKE.len()]);
            rest = nach;
            continue;
        }
        let inhalt = &nach[j + 2..];
        let ende = crate::bretter::abschluss::gruppen_ende(inhalt);
        let Some(ende) = ende else {
            out.push_str(&rest[i..]);
            return out;
        };
        out.push_str(&ohne_term_marken(&inhalt[..ende]));
        rest = &inhalt[ende + 1..];
    }
    out.push_str(rest);
    out
}

fn ohne_praefix<'a>(s: &'a str, praefixe: &[&str]) -> &'a str {
    for p in praefixe {
        if s.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p)) {
            return s[p.len()..].trim();
        }
    }
    s
}

fn normalisiere_aufgabe(s: &str) -> String {
    let t = einzeilig(s);
    let t = ohne_praefix(&t, &["aufgabe ", "task ", "exercise ", "nr. ", "nr "]);
    let bytes = t.as_bytes();
    if bytes.first().is_some_and(u8::is_ascii_digit) {
        let mut ende = 0;
        while ende < bytes.len() && (bytes[ende].is_ascii_digit() || bytes[ende] == b'.') {
            ende += 1;
        }
        let nummer = t[..ende].trim_end_matches('.');
        let rest = &t[ende..];
        if !nummer.is_empty()
            && (rest.is_empty()
                || rest.starts_with([':', '(', '-', ' ', '\t'])
                || rest.starts_with('–'))
        {
            return nummer.to_string();
        }
    }
    t.to_string()
}

fn normalisiere_teil(s: &str) -> Option<String> {
    let t = einzeilig(s);
    let t = ohne_praefix(&t, &["teilaufgabe ", "teil ", "part "]);
    if let Some((c, _)) = teil_buchstabe(t) {
        return Some(c.to_string());
    }
    let kurz = t
        .trim_matches(|c| matches!(c, '(' | ')' | '.'))
        .trim()
        .to_lowercase();
    (!kurz.is_empty()).then_some(kurz)
}

fn ist_sicherer_klartext(s: &str) -> bool {
    !s.chars()
        .any(|c| matches!(c, '\\' | '{' | '}' | '#' | '%' | '&' | '~' | '^' | '_'))
}

fn teile_an_dollar(s: &str) -> Vec<&str> {
    let bytes = s.as_bytes();
    let mut teile = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'$' {
            let mut bs = 0;
            while bs < i && bytes[i - 1 - bs] == b'\\' {
                bs += 1;
            }
            if bs.is_multiple_of(2) {
                teile.push(&s[start..i]);
                i += if i + 1 < bytes.len() && bytes[i + 1] == b'$' {
                    2
                } else {
                    1
                };
                start = i;
                continue;
            }
        }
        i += 1;
    }
    teile.push(&s[start..]);
    teile
}

/// Normalizes common tutor formula variants (`$$…$$`, `\[…\]`, `\(…\)`, whitespace, side-by-side
/// formulas or math with plain prose like `$f(t)$ für $t > 0$`) into one `$…$` formula; leaves
/// bare text without math delimiters, unbalanced `$`, or unsafe commands untouched for validation.
fn normalisiere_formel(s: &str) -> String {
    let bereinigt = ohne_term_marken(s.trim());
    let t = bereinigt.trim();
    if let Some(innen) = t
        .strip_prefix("\\[")
        .and_then(|r| r.strip_suffix("\\]"))
        .or_else(|| t.strip_prefix("\\(").and_then(|r| r.strip_suffix("\\)")))
    {
        let innen = innen.trim();
        if !innen.is_empty() && !innen.contains('$') {
            return format!("${innen}$");
        }
    }
    let teile = teile_an_dollar(t);
    if teile.len() < 3 || teile.len().is_multiple_of(2) {
        return bereinigt;
    }
    let formeln: Vec<&str> = teile.iter().skip(1).step_by(2).map(|f| f.trim()).collect();
    if formeln.iter().any(|f| f.is_empty()) {
        return bereinigt;
    }
    let zwischen: Vec<&str> = teile.iter().step_by(2).copied().collect();
    if teile.len() == 3 && zwischen[0].trim().is_empty() && zwischen[1].trim().is_empty() {
        return format!("${}$", formeln[0]);
    }
    let nur_trenner = zwischen[0].trim().is_empty()
        && zwischen[zwischen.len() - 1].trim().is_empty()
        && zwischen[1..zwischen.len() - 1]
            .iter()
            .all(|z| matches!(z.trim(), "" | "," | ";" | "\\quad" | "\\qquad"));
    if nur_trenner {
        let mut aus = formeln[0].to_string();
        for (z, f) in zwischen[1..zwischen.len() - 1].iter().zip(&formeln[1..]) {
            let z = z.trim();
            if z.starts_with('\\') {
                aus.push_str(&format!("{z} {f}"));
            } else {
                aus.push_str(&format!("{z}\\quad {f}"));
            }
        }
        return format!("${aus}$");
    }
    if !zwischen
        .iter()
        .all(|z| z.is_empty() || ist_sicherer_klartext(z))
    {
        return bereinigt;
    }
    let mut aus = String::new();
    for (i, z) in zwischen.iter().enumerate() {
        if !z.is_empty() {
            let text = z.replace(['\r', '\n'], " ");
            aus.push_str(&format!("\\text{{{text}}}"));
        }
        if let Some(f) = formeln.get(i) {
            aus.push_str(f);
        }
    }
    format!("${aus}$")
}

fn normalisiere_inhalt(inhalt: Inhalt) -> Inhalt {
    match inhalt {
        Inhalt::Satz { text } => Inhalt::Satz {
            text: ohne_term_marken(text.trim()),
        },
        Inhalt::Formel { formel, nr } => Inhalt::Formel {
            formel: normalisiere_formel(&formel),
            nr: nr.map(|s| einzeilig(&s)).filter(|s| !s.is_empty()),
        },
        Inhalt::Kette { formeln } => {
            let mut norm: Vec<String> = formeln.iter().map(|f| normalisiere_formel(f)).collect();
            if norm.len() == 1 {
                Inhalt::Formel {
                    formel: norm.pop().unwrap(),
                    nr: None,
                }
            } else {
                Inhalt::Kette { formeln: norm }
            }
        }
        Inhalt::Ergebnis { formel, stufe } => Inhalt::Ergebnis {
            formel: normalisiere_formel(&formel),
            stufe,
        },
    }
}

fn abschnitt_ort(a: &Abschnitt, idx: usize) -> String {
    let aufg = match (&a.aufgabe, &a.teil) {
        (Some(n), Some(t)) if !n.is_empty() => format!("Aufgabe {n} {t})"),
        (Some(n), None) if !n.is_empty() => format!("Aufgabe {n}"),
        _ => "Aufgabe ?".into(),
    };
    format!("{aufg}, Abschnitt {}", idx + 1)
}

fn prueffehler_text(abschnitte: &[Abschnitt], fehler: &str) -> String {
    let mut text = fehler.to_string();
    for (ai, a) in abschnitte.iter().enumerate() {
        let ort = abschnitt_ort(a, ai);
        let a_id = a.id.to_string();
        if text.contains(&a_id) {
            text = text
                .replace(&format!("Abschnitt {a_id}"), &ort)
                .replace(&format!("Der Schritt {a_id}"), &ort)
                .replace(&a_id, &ort);
        }
        for (zi, z) in a.zeilen.iter().enumerate() {
            let z_id = z.id.to_string();
            if text.contains(&z_id) {
                let z_ort = format!("{ort}, Zeile {}", zi + 1);
                text = text
                    .replace(&format!("Zeile {z_id}"), &z_ort)
                    .replace(&z_id, &z_ort);
            }
        }
    }
    ohne_backticks(&text)
}

/// The sheet holds a prepared solution: then lines are only uncovered or replaced, never added.
pub fn vorbereitet(b: &Loesungsblatt) -> bool {
    b.abschnitte
        .iter()
        .flat_map(|a| &a.zeilen)
        .any(|z| z.schicht.is_some())
}

/// Normalized task label of a plan step (`Aufgabe 5.1: Kurve` -> `5.1`), falling back to its
/// first number when the title does not start with a task number.
pub(super) fn schritt_aufgabe(titel: &str) -> Option<String> {
    let n = normalisiere_aufgabe(titel);
    if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        Some(n)
    } else {
        zahlen(titel).first().map(u32::to_string)
    }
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
    let nr = schritt_aufgabe(&schritt.titel);
    let teil = t
        .and_then(|t| schritt.teile.get(t))
        .and_then(|x| teil_buchstabe(x))
        .map(|(c, _)| c.to_string());
    (nr, teil)
}

/// The sections of the part `(s, t)` in sheet order; a part the sheet does not name (numbers that
/// do not fit) falls back to the whole sheet, so a click always uncovers something.
pub(super) fn teil_abschnitte<'a>(
    b: &'a Loesungsblatt,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
    ganze_aufgabe: bool,
) -> Vec<&'a Abschnitt> {
    abschnitte_im_teil(b, &l.schritte, s, t, ganze_aufgabe)
}

/// The lines of the part `(s, t)` in sheet order.
pub(super) fn teil_zeilen<'a>(
    b: &'a Loesungsblatt,
    l: &Lauf,
    s: usize,
    t: Option<usize>,
    ganze_aufgabe: bool,
) -> Vec<&'a Zeile> {
    zeilen_im_teil(b, &l.schritte, s, t, ganze_aufgabe)
}

fn zeilen_im_teil<'a>(
    b: &'a Loesungsblatt,
    schritte: &[WbPlanSchritt],
    s: usize,
    t: Option<usize>,
    ganze_aufgabe: bool,
) -> Vec<&'a Zeile> {
    abschnitte_im_teil(b, schritte, s, t, ganze_aufgabe)
        .into_iter()
        .flat_map(|a| &a.zeilen)
        .collect()
}

fn abschnitte_im_teil<'a>(
    b: &'a Loesungsblatt,
    schritte: &[WbPlanSchritt],
    s: usize,
    t: Option<usize>,
    ganze_aufgabe: bool,
) -> Vec<&'a Abschnitt> {
    let (nr, teil) = teil_von(schritte, s, t);
    let passt = |a: &Abschnitt| {
        nr.is_some()
            && a.aufgabe == nr
            && (ganze_aufgabe || teil.is_none() || a.teil.is_none() || a.teil == teil)
    };
    let eigene: Vec<&Abschnitt> = b.abschnitte.iter().filter(|a| passt(a)).collect();
    if eigene.is_empty() {
        // Plan says `Aufgabe 5.1`, solution block split it as `aufgabe: "5", teil: "1"`:
        // match only that split task (plus any shared header for `5`) instead of uncovering the whole sheet.
        if let Some((kopf, sub)) = nr.as_deref().and_then(|n| n.split_once('.')) {
            let hat_sub = b
                .abschnitte
                .iter()
                .any(|a| a.aufgabe.as_deref() == Some(kopf) && a.teil.as_deref() == Some(sub));
            if hat_sub {
                let geteilt: Vec<&Abschnitt> = b
                    .abschnitte
                    .iter()
                    .filter(|a| {
                        a.aufgabe.as_deref() == Some(kopf)
                            && (a.teil.as_deref() == Some(sub) || a.teil.is_none())
                    })
                    .collect();
                if !geteilt.is_empty() {
                    return geteilt;
                }
            }
        }
        return b.abschnitte.iter().collect();
    }
    eigene
}

/// Unwraps purely typographic single-argument LaTeX wrappers (`\mathrm`, `\text`, `\operatorname`,
/// `\hat`) without touching structural (`\frac`) or semantically meaningful macros (`\overline`,
/// `\bar`, `\tilde`, …).
fn entpacke_makros(eingabe: &str) -> String {
    const MAKROS: &[&str] = &["\\operatorname", "\\mathrm", "\\text", "\\hat"];
    let mut aus = String::with_capacity(eingabe.len());
    let mut rest = eingabe;
    while !rest.is_empty() {
        let getroffen = MAKROS.iter().find(|m| {
            rest.starts_with(*m)
                && !rest[m.len()..]
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_alphabetic())
        });
        let Some(makro) = getroffen else {
            let ch = rest.chars().next().unwrap();
            aus.push(ch);
            rest = &rest[ch.len_utf8()..];
            continue;
        };
        let nach = rest[makro.len()..].trim_start();
        if let Some(mut innen) = nach.strip_prefix('{') {
            let mut tiefe = 1usize;
            let mut ende = None;
            for (idx, c) in innen.char_indices() {
                match c {
                    '{' => tiefe += 1,
                    '}' => {
                        tiefe -= 1;
                        if tiefe == 0 {
                            ende = Some(idx);
                            break;
                        }
                    }
                    _ => {}
                }
            }
            if let Some(idx) = ende {
                aus.push_str(&entpacke_makros(&innen[..idx]));
                innen = &innen[idx + 1..];
                rest = innen;
                continue;
            }
        } else if let Some(ch) = nach.chars().next() {
            aus.push(ch);
            rest = &nach[ch.len_utf8()..];
            continue;
        }
        aus.push_str(makro);
        rest = &rest[makro.len()..];
    }
    aus
}

/// Drops redundant braces around a single token directly after `_` or `^` (`^{2}` -> `^2`,
/// `_{\omega}` -> `_\omega`) while keeping structural braces (`\frac{1}{2m}`, `_{n+1}`).
fn vereinfache_indizes(eingabe: &str) -> String {
    let mut aus = String::with_capacity(eingabe.len());
    let mut rest = eingabe;
    while let Some(ch) = rest.chars().next() {
        aus.push(ch);
        rest = &rest[ch.len_utf8()..];
        if (ch == '_' || ch == '^') && rest.starts_with('{') {
            if let Some(zu) = rest[1..].find('}') {
                let innen = &rest[1..1 + zu];
                let ein_zeichen = innen.chars().count() == 1 && !innen.contains(['{', '}']);
                let ein_befehl = innen
                    .strip_prefix('\\')
                    .is_some_and(|b| !b.is_empty() && b.chars().all(|c| c.is_ascii_alphabetic()));
                if ein_zeichen || ein_befehl {
                    aus.push_str(innen);
                    rest = &rest[2 + zu..];
                }
            }
        }
    }
    aus
}

/// LaTeX/Unicode as compared: strips `$`, whitespace, spacing/sizing macros, stylistic wrappers
/// (`\hat`, `\mathrm`, …), and maps common Unicode math & LaTeX aliases (`<`/`\langle`, `ε`/
/// `\varepsilon`/`\epsilon`, `5{,}76`/`5.76`) to one canonical form. Structural braces stay
/// (`\frac{1}{2m}` is not `\frac{12}{m}`).
fn normal(f: &str) -> String {
    let mut s = entpacke_makros(f.trim().trim_matches('$'));
    for (von, zu) in [
        ("⟨", "<"),
        ("⟩", ">"),
        ("\\langle", "<"),
        ("\\rangle", ">"),
        ("\\Vert", "||"),
        ("\\vert", "|"),
        ("\\mid", "|"),
        ("−", "-"),
        ("–", "-"),
        ("²", "^2"),
        ("³", "^3"),
        ("†", "^\\dagger"),
        ("·", ""),
        ("⋅", ""),
        ("×", "\\times"),
        ("\\varepsilon", "\\epsilon"),
        ("ε", "\\epsilon"),
        ("ϵ", "\\epsilon"),
        ("\\varphi", "\\phi"),
        ("φ", "\\phi"),
        ("ϕ", "\\phi"),
        ("\\vartheta", "\\theta"),
        ("θ", "\\theta"),
        ("ϑ", "\\theta"),
        ("ω", "\\omega"),
        ("Ω", "\\Omega"),
        ("Δ", "\\Delta"),
        ("π", "\\pi"),
        ("α", "\\alpha"),
        ("β", "\\beta"),
        ("γ", "\\gamma"),
        ("δ", "\\delta"),
        ("λ", "\\lambda"),
        ("μ", "\\mu"),
        ("ν", "\\nu"),
        ("ρ", "\\rho"),
        ("σ", "\\sigma"),
        ("τ", "\\tau"),
        ("ψ", "\\psi"),
        ("ħ", "\\hbar"),
        ("\\tfrac", "\\frac"),
        ("\\dfrac", "\\frac"),
        ("{,}", "."),
    ] {
        s = s.replace(von, zu);
    }
    for weg in [
        "\\left",
        "\\right",
        "\\Biggl",
        "\\Biggr",
        "\\biggl",
        "\\biggr",
        "\\Bigr",
        "\\Bigl",
        "\\bigr",
        "\\bigl",
        "\\Bigg",
        "\\bigg",
        "\\Big",
        "\\big",
        "\\middle",
        "\\displaystyle",
        "\\qquad",
        "\\quad",
        "\\cdot",
    ] {
        s = entferne_makro(&s, weg);
    }
    for weg in ["\\,", "\\;", "\\!", "\\:"] {
        s = s.replace(weg, "");
    }
    s.retain(|c| !c.is_whitespace());
    // Decimal comma between digits (`5,76` -> `5.76`).
    let zeichen: Vec<char> = s.chars().collect();
    let mut mit_punkt = String::with_capacity(s.len());
    for (idx, &c) in zeichen.iter().enumerate() {
        if c == ','
            && idx > 0
            && idx + 1 < zeichen.len()
            && zeichen[idx - 1].is_ascii_digit()
            && zeichen[idx + 1].is_ascii_digit()
        {
            mit_punkt.push('.');
        } else {
            mit_punkt.push(c);
        }
    }
    vereinfache_indizes(mit_punkt.trim_end_matches(['.', ',']))
}

/// Removes a letter-named LaTeX macro (e.g. `\left`) only when not followed by another ASCII
/// letter, so `\leftarrow` and `\rightarrow` stay distinct.
fn entferne_makro(text: &str, makro: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find(makro) {
        out.push_str(&rest[..pos]);
        let nach = &rest[pos + makro.len()..];
        if nach.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) {
            out.push_str(makro);
        }
        rest = nach;
    }
    out.push_str(rest);
    out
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

/// Flattens `abschnitte` into `(abschnitt_id, zeile)` pairs in sheet order.
fn flach<'a>(abschnitte: &[&'a Abschnitt]) -> Vec<(Id, &'a Zeile)> {
    abschnitte
        .iter()
        .flat_map(|a| a.zeilen.iter().map(move |z| (a.id, z)))
        .collect()
}

/// Every covered line of `zeilen` up to index `i` plus the rest of its layer within the same
/// section (never across section boundaries).
fn bis_index(zeilen: &[(Id, &Zeile)], i: usize) -> Vec<Id> {
    let (abschnitt, schicht) = (zeilen[i].0, zeilen[i].1.schicht);
    let ende = i + zeilen[i + 1..]
        .iter()
        .take_while(|(a, z)| *a == abschnitt && z.verdeckt && z.schicht == schicht)
        .count();
    zeilen[..=ende]
        .iter()
        .filter(|(_, z)| z.verdeckt)
        .map(|(_, z)| z.id)
        .collect()
}

/// Up to which line of `abschnitte` his formula reaches: the last covered line it matches, with
/// every covered line before it in the part (he got there himself) and the rest of its stage
/// within the same section.
pub(super) fn treffer(abschnitte: &[&Abschnitt], seine: &str) -> Vec<Id> {
    let zeilen = flach(abschnitte);
    let Some(i) = zeilen
        .iter()
        .rposition(|(_, z)| z.verdeckt && passt(seine, z))
    else {
        return Vec::new();
    };
    bis_index(&zeilen, i)
}

/// Relaxed match used ONLY when the tutor explicitly confirms that the student's formula is
/// mathematically equivalent to a covered line (e.g. `|f|^2 = 1` omitted, different algebraic form):
/// matches the first covered line sharing a non-trivial RHS, or—only within the next open layer—
/// the same normalized LHS (never skipping ahead to `Schicht::Ergebnis`).
pub(super) fn treffer_locker(abschnitte: &[&Abschnitt], seine: &str) -> Vec<Id> {
    let direkt = treffer(abschnitte, seine);
    if !direkt.is_empty() {
        return direkt;
    }
    let norm = normal(seine);
    if norm.is_empty() {
        return Vec::new();
    }
    let seiten = norm.split_once('=');
    let zeilen = flach(abschnitte);
    let passt_rhs = |(_, z): &(Id, &Zeile)| {
        z.verdeckt
            && z.fassung.inhalt.formeln().iter().any(|f| {
                let fn_ = normal(f);
                match (seiten, fn_.split_once('=')) {
                    (Some((_, sr)), Some((_, zr))) => sr.len() >= 3 && sr == zr,
                    (None, Some((_, zr))) => norm.len() >= 3 && norm == zr,
                    _ => false,
                }
            })
    };
    if let Some(i) = zeilen.iter().position(passt_rhs) {
        return bis_index(&zeilen, i);
    }
    let Some(naechste) = zeilen
        .iter()
        .find(|(_, z)| z.verdeckt)
        .map(|(a, z)| (*a, z.schicht))
    else {
        return Vec::new();
    };
    let passt_lhs = |(a, z): &(Id, &Zeile)| {
        z.verdeckt
            && (*a, z.schicht) == naechste
            && z.fassung.inhalt.formeln().iter().any(|f| {
                let fn_ = normal(f);
                matches!(
                    (seiten, fn_.split_once('=')),
                    (Some((sl, _)), Some((zl, _))) if !sl.is_empty() && sl == zl
                )
            })
    };
    let Some(i) = zeilen.iter().position(passt_lhs) else {
        return Vec::new();
    };
    bis_index(&zeilen, i)
}

/// Uncovers up to an explicitly named covered line ID in `abschnitte`; `None` if unknown/already open.
pub(super) fn treffer_zeile(abschnitte: &[&Abschnitt], id: Id) -> Option<Vec<Id>> {
    let zeilen = flach(abschnitte);
    let i = zeilen.iter().position(|(_, z)| z.id == id && z.verdeckt)?;
    Some(bis_index(&zeilen, i))
}

/// Uncovers up to the first covered section's run of `schicht` in `abschnitte` (never crossing
/// section boundaries).
pub(super) fn treffer_schicht(abschnitte: &[&Abschnitt], schicht: Schicht) -> Vec<Id> {
    let zeilen = flach(abschnitte);
    let Some(i) = zeilen
        .iter()
        .position(|(_, z)| z.verdeckt && z.schicht == Some(schicht))
    else {
        return Vec::new();
    };
    bis_index(&zeilen, i)
}

/// Applies backward fading (#2123) per task/sub-task (`(aufgabe, teil)`): opens `gesucht` and
/// leaves only the last `k` lines of `schritt` sections covered (`AusblendStufe::offene_schritte()`).
/// `FreieAufgabe` (`None`) leaves every line covered.
pub(super) fn blende_rueckwaerts_aus(
    abschnitte: &mut [Abschnitt],
    stufe: crate::gehirn::AusblendStufe,
) {
    let Some(k) = stufe.offene_schritte() else {
        return;
    };
    let mut gruppen: std::collections::BTreeMap<_, Vec<(usize, usize)>> =
        std::collections::BTreeMap::new();
    for (ai, a) in abschnitte.iter_mut().enumerate() {
        match a.art {
            AbschnittArt::Gesucht => {
                for z in &mut a.zeilen {
                    z.verdeckt = false;
                }
            }
            AbschnittArt::Schritt => {
                let eintrag = gruppen
                    .entry((a.aufgabe.clone(), a.teil.clone()))
                    .or_default();
                for zi in 0..a.zeilen.len() {
                    eintrag.push((ai, zi));
                }
            }
            AbschnittArt::Gegeben => {}
        }
    }
    for zeilen in gruppen.into_values() {
        let ab = zeilen.len().saturating_sub(k);
        for (ai, zi) in &zeilen[..ab] {
            abschnitte[*ai].zeilen[*zi].verdeckt = false;
        }
    }
}

/// True when at least one `schritt` line of the current part is already uncovered (e.g. from
/// backward fading), so the blank-slate approach gate does not ask for an already visible step.
pub(super) fn hat_offenen_schritt(b: &Loesungsblatt, l: &Lauf, s: usize, t: Option<usize>) -> bool {
    teil_abschnitte(b, l, s, t, false)
        .into_iter()
        .filter(|a| a.art == AbschnittArt::Schritt)
        .flat_map(|a| &a.zeilen)
        .any(|z| !z.verdeckt)
}

/// The `Schritt` stages already uncovered at Go by backward fading (`blende_rueckwaerts_aus`),
/// grouped into contiguous `(abschnitt, schicht)` runs like `kern::naechste_stufe`. Empty when
/// no backward fading applies (`None` or `FreieAufgabe`).
pub(super) fn voroffene_stufen(
    abschnitte: &[&Abschnitt],
    stufe: Option<crate::gehirn::AusblendStufe>,
) -> Vec<Vec<Id>> {
    let Some(k) = stufe.and_then(crate::gehirn::AusblendStufe::offene_schritte) else {
        return Vec::new();
    };
    let zeilen: Vec<(Id, Option<Schicht>, Id)> = abschnitte
        .iter()
        .filter(|a| a.art == AbschnittArt::Schritt)
        .flat_map(|a| a.zeilen.iter().map(move |z| (a.id, z.schicht, z.id)))
        .collect();
    let ab = zeilen.len().saturating_sub(k);
    let mut stufen: Vec<Vec<Id>> = Vec::new();
    let mut letzte: Option<(Id, Option<Schicht>)> = None;
    for (a_id, schicht, z_id) in &zeilen[..ab] {
        let schluessel = (*a_id, *schicht);
        if letzte == Some(schluessel) {
            stufen.last_mut().unwrap().push(*z_id);
        } else {
            stufen.push(vec![*z_id]);
            letzte = Some(schluessel);
        }
    }
    stufen
}

/// Lays the prepared sheet on the new board of the exercise at Go, applying optional backward
/// fading (#2123), with its tile; the sheet's title is the board's.
#[allow(clippy::too_many_arguments)]
pub(super) fn anlegen(
    vault: &Vault,
    brett: &str,
    titel: &str,
    plan: &str,
    datei: Option<&str>,
    v: &Vorlage,
    ausblend_stufe: Option<crate::gehirn::AusblendStufe>,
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
            if a.art == AbschnittArt::Gegeben && z.fassung.skript.is_none() {
                z.verdeckt = false;
            }
        }
    }
    if let Some(stufe) = ausblend_stufe {
        blende_rueckwaerts_aus(&mut abschnitte, stufe);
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
