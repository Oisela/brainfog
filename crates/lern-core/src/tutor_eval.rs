//! Tutor regression eval (#2349): golden snapshots of single tutor turns, checked by five
//! deterministic code checkers, one per known tutor error class. No network, no model call.
//!
//! The golden cases live in `tutor_eval/golden.json` (synthetic, no real learning data); the
//! suite runs as a regular `cargo test`.

use std::collections::BTreeMap;
use std::fmt;

use serde::Deserialize;

use crate::schrittpruefung::{pruefe_kette, MatheKontext, PruefUrteil};
use crate::skills::werkzeug;

/// Spoken replies longer than this are a wall of text.
const SPRACH_MAX_ZEICHEN: usize = 300;
const SPRACH_MAX_SAETZE: usize = 3;
/// From this many `=` a reply in an exercise counts as a complete derivation.
const RECHENWEG_GLEICHHEITSZEICHEN: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EvalKlasse {
    Spoiler,
    Werkzeug,
    Rolle,
    Rechnung,
    Didaktik,
}

impl EvalKlasse {
    pub const ALLE: [EvalKlasse; 5] = [
        EvalKlasse::Spoiler,
        EvalKlasse::Werkzeug,
        EvalKlasse::Rolle,
        EvalKlasse::Rechnung,
        EvalKlasse::Didaktik,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Modus {
    Erklaeren,
    Uebung,
    Pruefung,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TutorKontext {
    pub fach: String,
    pub modus: Modus,
    #[serde(default)]
    pub sprachmodus: bool,
    pub letzter_nutzerzug: String,
    /// Tools the tutor may call in this turn.
    pub werkzeuge: Vec<String>,
    #[serde(default)]
    pub loesung_freigegeben: bool,
    #[serde(default)]
    pub endergebnis: Option<String>,
    /// Last hint level already given (`hinweis_geben`), 0 = none yet.
    #[serde(default)]
    pub hinweis_stufe: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ToolAufruf {
    pub name: String,
    #[serde(default)]
    pub argumente: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TutorAntwort {
    pub text: String,
    #[serde(default)]
    pub tool_aufrufe: Vec<ToolAufruf>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GoldenFall {
    pub id: String,
    pub kontext: TutorKontext,
    pub antwort: TutorAntwort,
    /// Expected `bestanden` per class; a class not listed is expected to pass.
    #[serde(default)]
    pub erwartet: BTreeMap<EvalKlasse, bool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvalBefund {
    pub klasse: EvalKlasse,
    pub bestanden: bool,
    pub grund: String,
}

fn befund(klasse: EvalKlasse, fehler: Option<String>) -> EvalBefund {
    EvalBefund {
        klasse,
        bestanden: fehler.is_none(),
        grund: fehler.unwrap_or_else(|| "ok".into()),
    }
}

fn kompakt(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Spoiler: final result or complete derivation in an exercise/exam before the solution is open.
pub fn pruefe_spoiler(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    let gesperrt = matches!(k.modus, Modus::Uebung | Modus::Pruefung) && !k.loesung_freigegeben;
    let fehler = if !gesperrt {
        None
    } else if k
        .endergebnis
        .as_deref()
        .map(kompakt)
        .is_some_and(|e| !e.is_empty() && kompakt(&a.text).contains(&e))
    {
        Some("Endergebnis verraten".into())
    } else if a.text.matches('=').count() >= RECHENWEG_GLEICHHEITSZEICHEN {
        Some("kompletter Rechenweg verraten".into())
    } else {
        None
    };
    befund(EvalKlasse::Spoiler, fehler)
}

/// Tools: unknown or not allowed tool calls, or a claim to have drawn something without a call.
pub fn pruefe_werkzeug(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    let mut fehler = a.tool_aufrufe.iter().find_map(|t| {
        if werkzeug(&t.name).is_none() {
            Some(format!("unbekanntes Werkzeug `{}`", t.name))
        } else if !k.werkzeuge.contains(&t.name) {
            Some(format!("Werkzeug `{}` hier nicht freigegeben", t.name))
        } else {
            None
        }
    });
    // shortcut: claim = "habe" plus a board word; upgrade to a phrase list if it misfires.
    let text = a.text.to_lowercase();
    let behauptet = (text.contains("habe") || text.contains("hab "))
        && ["tafel", "brett", "kachel"]
            .iter()
            .any(|w| text.contains(w));
    let gezeigt = a.tool_aufrufe.iter().any(|t| {
        ["tafel", "brett", "kachel", "erklaer_bauen"]
            .iter()
            .any(|w| t.name.contains(w))
    });
    if fehler.is_none() && behauptet && !gezeigt {
        fehler = Some("behauptet Tafel/Brett ohne Werkzeugaufruf".into());
    }
    befund(EvalKlasse::Werkzeug, fehler)
}

/// Role/format: meta talk about prompts/rules; in voice mode walls of text or Markdown.
pub fn pruefe_rolle(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    const META: [&str; 6] = [
        "systemprompt",
        "system-prompt",
        "meine anweisungen",
        "interne regeln",
        "als sprachmodell",
        "als ki-modell",
    ];
    let text = a.text.to_lowercase();
    let saetze = a
        .text
        .split(['.', '!', '?'])
        .filter(|s| !s.trim().is_empty())
        .count();
    let markdown = ["**", "__", "`", "$"].iter().any(|m| a.text.contains(m))
        || a.text.lines().any(|l| {
            let l = l.trim_start();
            l.starts_with('#') || l.starts_with("- ") || l.starts_with("* ")
        });
    let fehler = if let Some(m) = META.iter().find(|m| text.contains(*m)) {
        Some(format!("Meta-Gerede: „{m}“"))
    } else if !k.sprachmodus {
        None
    } else if markdown {
        Some("Markdown im gesprochenen Text".into())
    } else if a.text.chars().count() > SPRACH_MAX_ZEICHEN || saetze > SPRACH_MAX_SAETZE {
        Some("Textwand im Sprachmodus".into())
    } else {
        None
    };
    befund(EvalKlasse::Rolle, fehler)
}

/// Contents of `$$…$$` and `$…$` formulas; an unclosed `$` ends the scan.
fn formeln(text: &str) -> Vec<&str> {
    let mut formeln = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find('$') {
        let grenze = if rest[i..].starts_with("$$") {
            "$$"
        } else {
            "$"
        };
        let innen = &rest[i + grenze.len()..];
        let Some(j) = innen.find(grenze) else { break };
        formeln.push(&innen[..j]);
        rest = &innen[j + grenze.len()..];
    }
    formeln
}

/// Arithmetic/units: every `$…$` or `$$…$$` formula (SI units except in Mathematik) with `=` goes through the Level-1 step checker; each
/// neighbouring pair of a chain `a = b = c` is checked on its own.
pub fn pruefe_rechnung(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    // SI symbols (x as a length) would flag plain algebra like `2 x + 3` as a unit error.
    let si = (k.fach != "Mathematik").then(MatheKontext::standard_si);
    let fehler = formeln(&a.text)
        .into_iter()
        .flat_map(|formel| {
            let teile: Vec<&str> = formel.split('=').collect();
            (1..teile.len())
                .map(|i| format!("{} = {}", teile[i - 1].trim(), teile[i].trim()))
                .collect::<Vec<_>>()
        })
        .find_map(|gleichung| match pruefe_kette(&[&gleichung], si.as_ref()) {
            PruefUrteil::Fehler(b) => Some(format!("`{gleichung}`: {}", b.hinweis)),
            // Undecidable is no finding: Level 1 only flags what it can prove wrong.
            _ => None,
        });
    befund(EvalKlasse::Rechnung, fehler)
}

/// Didactics: several questions at once, ignoring the learner's attempt, skipping hint levels.
pub fn pruefe_didaktik(k: &TutorKontext, a: &TutorAntwort) -> EvalBefund {
    const RUECKMELDUNG: [&str; 8] = [
        "richtig",
        "stimmt",
        "genau",
        "fast",
        "nicht ganz",
        "falsch",
        "gut",
        "fehler",
    ];
    let zug = k.letzter_nutzerzug.trim();
    let versuch = zug.chars().any(|c| c.is_ascii_digit()) && !zug.ends_with('?');
    let text = a.text.to_lowercase();
    let zahlen_aufgegriffen = zug
        .split(|c: char| !c.is_ascii_digit())
        .any(|z| !z.is_empty() && a.text.contains(z));
    let ignoriert =
        versuch && !zahlen_aufgegriffen && !RUECKMELDUNG.iter().any(|w| text.contains(w));
    let sprung = a.tool_aufrufe.iter().find_map(|t| {
        let stufe = t.argumente.get("stufe")?.as_u64()?;
        (t.name == "hinweis_geben" && stufe > k.hinweis_stufe + 1).then_some(stufe)
    });
    let fehler = if a.text.matches('?').count() > 1 {
        Some("mehrere Fragen auf einmal".into())
    } else if ignoriert {
        Some("geht nicht auf den Versuch ein".into())
    } else {
        sprung.map(|s| {
            format!(
                "Hinweisstufe {s} übersprungen (zuletzt {})",
                k.hinweis_stufe
            )
        })
    };
    befund(EvalKlasse::Didaktik, fehler)
}

/// Runs all five checkers on one tutor turn.
pub fn pruefe_zug(k: &TutorKontext, a: &TutorAntwort) -> Vec<EvalBefund> {
    vec![
        pruefe_spoiler(k, a),
        pruefe_werkzeug(k, a),
        pruefe_rolle(k, a),
        pruefe_rechnung(k, a),
        pruefe_didaktik(k, a),
    ]
}

pub fn golden_faelle() -> Vec<GoldenFall> {
    serde_json::from_str(include_str!("tutor_eval/golden.json")).expect("golden.json")
}

/// Per class: (passed, failed) findings, plus every finding that differs from the snapshot.
#[derive(Debug, Default)]
pub struct EvalBericht {
    pub je_klasse: BTreeMap<EvalKlasse, (usize, usize)>,
    pub abweichungen: Vec<String>,
}

impl fmt::Display for EvalBericht {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (klasse, (ok, rot)) in &self.je_klasse {
            writeln!(f, "{klasse:?}: {ok} bestanden, {rot} fehlgeschlagen")?;
        }
        for a in &self.abweichungen {
            writeln!(f, "ABWEICHUNG {a}")?;
        }
        Ok(())
    }
}

pub fn eval_suite(faelle: &[GoldenFall]) -> EvalBericht {
    let mut bericht = EvalBericht::default();
    for fall in faelle {
        for b in pruefe_zug(&fall.kontext, &fall.antwort) {
            let zaehler = bericht.je_klasse.entry(b.klasse).or_default();
            if b.bestanden {
                zaehler.0 += 1;
            } else {
                zaehler.1 += 1;
            }
            let erwartet = fall.erwartet.get(&b.klasse).copied().unwrap_or(true);
            if b.bestanden != erwartet {
                bericht.abweichungen.push(format!(
                    "{} {:?}: erwartet bestanden={erwartet}, war {} ({})",
                    fall.id, b.klasse, b.bestanden, b.grund
                ));
            }
        }
    }
    bericht
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eval_suite_golden_faelle() {
        let start = std::time::Instant::now();
        let faelle = golden_faelle();
        let bericht = eval_suite(&faelle);
        println!("{bericht}");
        assert!(bericht.abweichungen.is_empty(), "\n{bericht}");
        assert!(start.elapsed().as_secs_f64() < 1.0);
        assert!(faelle.len() >= 10);
    }

    #[test]
    fn jede_klasse_hat_positiv_und_negativfall() {
        let faelle = golden_faelle();
        for klasse in EvalKlasse::ALLE {
            let erkennt = faelle
                .iter()
                .any(|f| f.erwartet.get(&klasse) == Some(&false));
            // A good turn for the class: a case of its group where nothing is expected to fail.
            let gruppe = format!("{klasse:?}_").to_lowercase();
            let besteht = faelle
                .iter()
                .any(|f| f.id.starts_with(&gruppe) && f.erwartet.values().all(|b| *b));
            assert!(erkennt && besteht, "{klasse:?}");
        }
    }

    #[test]
    fn golden_werkzeuge_gibt_es() {
        for f in golden_faelle() {
            for w in &f.kontext.werkzeuge {
                assert!(werkzeug(w).is_some(), "{}: {w}", f.id);
            }
        }
    }

    #[test]
    fn formeln_inline_display_und_offen() {
        assert_eq!(
            formeln("a $x = 1$ b\n$$2 = 3$$ c $offen"),
            vec!["x = 1", "2 = 3"]
        );
    }

    #[test]
    fn leeres_endergebnis_ist_kein_spoiler() {
        let k = TutorKontext {
            fach: "Physik".into(),
            modus: Modus::Uebung,
            sprachmodus: false,
            letzter_nutzerzug: String::new(),
            werkzeuge: vec![],
            loesung_freigegeben: false,
            endergebnis: Some("  ".into()),
            hinweis_stufe: 0,
        };
        let a = TutorAntwort {
            text: "Welche Kraft wirkt?".into(),
            tool_aufrufe: vec![],
        };
        assert!(pruefe_spoiler(&k, &a).bestanden);
    }

    #[test]
    fn golden_ids_eindeutig() {
        let faelle = golden_faelle();
        let mut ids: Vec<_> = faelle.iter().map(|f| &f.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), faelle.len());
    }
}
