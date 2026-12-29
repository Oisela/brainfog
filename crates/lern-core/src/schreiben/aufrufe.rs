//! The AI calls of the writing coach (0.8.30, K4): unknown words, one sentence, „Überdenken“ of
//! the whole text, and the points of an assignment. The core decides what the model sees and
//! checks everything that comes back; the model only words. Places come from the text itself:
//! the model names a snippet, the core finds it and counts its UTF-16 offsets, never the model.
//! Nothing here writes, and a call whose answer does not fit is no answer (it was paid anyway;
//! `lern-ki-http` says so). The transport and the costs (`ausgaben/`) are in `lern-ki-http`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{normal, sentences, Art, AuftragInhalt, Finding, PunktStand, PunktUrteil, Verdicts};
use crate::ki::{self, Prompt};
use crate::{Error, Result, Vault};

pub const WERKZEUG_WOERTER: &str = "woerter";
pub const WERKZEUG_SATZ: &str = "satz";
pub const WERKZEUG_UEBERDENKEN: &str = "ueberdenken";
pub const WERKZEUG_PUNKTE: &str = "punkte";
pub const ZWECK_WOERTER: &str = "schreiben_woerter";
pub const ZWECK_SATZ: &str = "schreiben_satz";
pub const ZWECK_UEBERDENKEN: &str = "schreiben_ueberdenken";
pub const ZWECK_PUNKTE: &str = "schreiben_punkte";

const PROMPT_WOERTER: &str = include_str!("../ki/schreiben-woerter.md");
const PROMPT_SATZ: &str = include_str!("../ki/schreiben-satz.md");
const PROMPT_SCHNELL: &str = include_str!("../ki/schreiben-schnell.md");
const PROMPT_UEBERDENKEN: &str = include_str!("../ki/schreiben-ueberdenken.md");
const PROMPT_PUNKTE: &str = include_str!("../ki/schreiben-punkte.md");

/// Words per call; the caller asks for the rest in the next call.
pub const MAX_WOERTER: usize = 60;
const MAX_WORT: usize = 60;
const MAX_BEFUNDE: usize = 6;
const MAX_ANMERKUNGEN: usize = 20;
const MAX_VERSCHIEBUNGEN: usize = 5;
const MAX_PUNKTE: usize = 10;
/// One line of a question, a reason or a point.
const MAX_ZEILE: usize = 240;
/// A text longer than this is not sent whole: „Überdenken“ is an explicit, costly call.
pub const MAX_TEXT_ZEICHEN: usize = 60_000;

/// What `lern-ki-http` sends: the instruction from a file, the data the model sees, the one
/// message and the tool it must answer with.
#[derive(Debug, Clone, PartialEq)]
pub struct Rufen {
    pub zweck: &'static str,
    pub prompt: Prompt,
    /// Goes under „Was der Lernende gerade sieht“, as data.
    pub kontext: String,
    pub nachricht: String,
    pub werkzeug_name: &'static str,
    pub werkzeug: Value,
}

fn abgelehnt(text: &str) -> Error {
    Error::Rejected(text.into())
}

/// One line without control characters, at most `max` chars; `None` if empty or not fitting.
fn zeile(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?.trim();
    (!s.is_empty() && s.chars().count() <= max && !s.contains(char::is_control))
        .then(|| s.to_string())
}

/// Byte start plus UTF-16 start and length of `stelle` in `text`, only if it stands there exactly
/// once: with two places the core cannot know which one is meant, and a mark on the wrong one is
/// worse than none.
fn finde(text: &str, stelle: &str) -> Option<(usize, u32, u32)> {
    let b = text.find(stelle)?;
    if text.rfind(stelle)? != b {
        return None;
    }
    let u16s = |s: &str| s.encode_utf16().count() as u32;
    Some((b, u16s(&text[..b]), u16s(stelle)))
}

/// The coach's wording of a spot, if it can be used: not the spot itself, and of about its size
/// (a rewrite that grows into a paragraph is no wording of this spot). Otherwise none; the remark
/// stays, as advice only.
fn fassung_von(v: &Value, stelle: &str) -> String {
    let Some(f) = zeile(v, MAX_ZEILE) else {
        return String::new();
    };
    let kurz = f.chars().count() <= stelle.chars().count() * 2 + 40;
    if normal(&f).to_lowercase() == normal(stelle).to_lowercase() || !kurz {
        return String::new();
    }
    f
}

fn werkzeug(name: &str, beschreibung: &str, eigenschaften: Value, pflicht: &[&str]) -> Value {
    json!([{
        "name": name,
        "description": beschreibung,
        "input_schema": {
            "type": "object",
            "additionalProperties": false,
            "required": pflicht,
            "properties": eigenschaften,
        },
    }])
}

// --- unknown words -----------------------------------------------------------------------

/// Unknown words: free them or give their right spelling.
#[derive(Debug, Clone, PartialEq)]
pub struct Woerter {
    pub rufen: Rufen,
    woerter: Vec<String>,
}

impl Woerter {
    /// At most [`MAX_WOERTER`] distinct words, each one word. Nothing to ask is an error.
    pub fn neu(vault: &Vault, woerter: &[String]) -> crate::ki::Result<Self> {
        let mut w: Vec<String> = Vec::new();
        for x in woerter {
            let x = x.trim();
            if !x.is_empty()
                && x.chars().count() <= MAX_WORT
                && !x.contains(char::is_whitespace)
                && !w.iter().any(|y| y == x)
            {
                w.push(x.to_string());
            }
            if w.len() == MAX_WOERTER {
                break;
            }
        }
        if w.is_empty() {
            return Err(abgelehnt("Es gibt keine Wörter zu prüfen.").into());
        }
        let kontext = w.iter().map(|x| format!("- {x}\n")).collect::<String>();
        Ok(Woerter {
            rufen: Rufen {
                zweck: ZWECK_WOERTER,
                prompt: ki::lade_prompt_mit(vault, "schreiben-woerter", PROMPT_WOERTER)?,
                kontext: format!("Unbekannte Wörter:\n\n{kontext}"),
                nachricht: "Gib jetzt die richtige Schreibung jedes Wortes mit dem Werkzeug ab."
                    .into(),
                werkzeug_name: WERKZEUG_WOERTER,
                werkzeug: werkzeug(
                    WERKZEUG_WOERTER,
                    "Gibt die Schreibung der Wörter ab. Genau einmal aufrufen.",
                    json!({"woerter": {"type": "array", "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["wort", "richtig"],
                        "properties": {
                            "wort": {"type": "string", "description": "genau wie in der Liste"},
                            "richtig": {"type": "string", "description": "die richtige Schreibung, dasselbe Wort wenn es stimmt"},
                        },
                    }}}),
                    &["woerter"],
                ),
            },
            woerter: w,
        })
    }

    /// The verdicts for the words that were asked and answered with one word; others stay
    /// unasked. Nothing usable is an error.
    pub fn annehmen(&self, eingabe: &Value) -> Result<Verdicts> {
        let mut out = Verdicts::new();
        for e in eingabe["woerter"].as_array().into_iter().flatten() {
            let (Some(wort), Some(richtig)) = (e["wort"].as_str(), zeile(&e["richtig"], MAX_WORT))
            else {
                continue;
            };
            if self.woerter.iter().any(|w| w == wort)
                && !richtig.contains(char::is_whitespace)
                && !out.contains_key(wort)
            {
                out.insert(wort.to_string(), richtig);
            }
        }
        if out.is_empty() {
            return Err(abgelehnt("Das Modell hat kein Wort beurteilt."));
        }
        Ok(out)
    }
}

// --- one sentence -------------------------------------------------------------------------

/// One finished sentence with the one before it as context.
#[derive(Debug, Clone, PartialEq)]
pub struct SatzPruefung {
    pub rufen: Rufen,
    satz: String,
    /// The stage „Schnell“ (SW2): the AI may also bring a clearer wording (`klar`).
    schnell: bool,
}

impl SatzPruefung {
    pub fn neu(vault: &Vault, satz: &str, davor: &str) -> crate::ki::Result<Self> {
        Self::bauen(vault, satz, davor, false)
    }

    /// The check of the stage „Schnell“ (SW2): its own prompt, and a holprig or unclear part may
    /// come back as `klar` with a clearer wording in his words, which the app puts in.
    pub fn schnell(vault: &Vault, satz: &str, davor: &str) -> crate::ki::Result<Self> {
        Self::bauen(vault, satz, davor, true)
    }

    fn bauen(vault: &Vault, satz: &str, davor: &str, schnell: bool) -> crate::ki::Result<Self> {
        let satz = satz.trim();
        if satz.is_empty() || satz.chars().count() > 2000 {
            return Err(abgelehnt("Der Satz ist leer oder zu lang.").into());
        }
        let davor: String = davor.trim().chars().take(2000).collect();
        let mut arten = vec!["komma", "zeichen", "gross", "grammatik", "satz"];
        if schnell {
            arten.push("klar");
        }
        Ok(SatzPruefung {
            rufen: Rufen {
                zweck: ZWECK_SATZ,
                prompt: if schnell {
                    ki::lade_prompt_mit(vault, "schreiben-schnell", PROMPT_SCHNELL)?
                } else {
                    ki::lade_prompt_mit(vault, "schreiben-satz", PROMPT_SATZ)?
                },
                kontext: format!(
                    "Satz davor (nur Zusammenhang):\n{davor}\n\nZu prüfender Satz:\n{satz}"
                ),
                nachricht: "Prüfe den Satz und gib die Funde mit dem Werkzeug ab.".into(),
                werkzeug_name: WERKZEUG_SATZ,
                werkzeug: werkzeug(
                    WERKZEUG_SATZ,
                    "Gibt die Funde im Satz ab, leer wenn er stimmt. Genau einmal aufrufen.",
                    json!({"befunde": {"type": "array", "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["stelle", "art", "frage", "richtig"],
                        "properties": {
                            "stelle": {"type": "string", "description": "genau wie im Satz"},
                            "art": {"type": "string", "enum": arten},
                            "frage": {"type": "string"},
                            "richtig": {"type": "string"},
                            "hinter": {"type": "string", "description": "nur wenn genau ein Wort an einen anderen Platz im Satz gehört: das Wort, hinter das es gehört"},
                        },
                    }}}),
                    &["befunde"],
                ),
            },
            satz: satz.to_string(),
            schnell,
        })
    }

    /// The findings whose spot the core finds in the sentence. `at` and `len` are UTF-16 in the
    /// sentence, so a finding holds while the text before it changes. An empty list is a
    /// sentence that is fine; an answer that is no list is an error.
    pub fn annehmen(&self, eingabe: &Value) -> Result<Vec<Finding>> {
        let Some(liste) = eingabe["befunde"].as_array() else {
            return Err(abgelehnt("Das Modell hat keine Funde abgegeben."));
        };
        let masked = super::text::mask(&self.satz);
        let mut out: Vec<Finding> = Vec::new();
        for e in liste {
            let art: Option<Art> = e["art"]
                .as_str()
                .and_then(|a| serde_json::from_value(json!(a)).ok());
            let (Some(stelle), Some(art), Some(frage), Some(richtig)) = (
                zeile(&e["stelle"], MAX_ZEILE),
                art.filter(|a| *a != Art::Wort && (self.schnell || *a != Art::Klar)),
                zeile(&e["frage"], MAX_ZEILE),
                zeile(&e["richtig"], MAX_ZEILE),
            ) else {
                continue;
            };
            let Some((byte_a, at, len)) = finde(&self.satz, &stelle) else {
                continue;
            };
            if super::text::touches_markdown(
                &self.satz,
                &masked,
                byte_a,
                byte_a + stelle.len(),
                &richtig,
            ) {
                continue;
            }
            // A clearer wording goes in without his look: of about the spot's size, or not at all.
            if art == Art::Klar && fassung_von(&json!(richtig), &stelle).is_empty() {
                continue;
            }
            if out
                .iter()
                .any(|f| f.at == at && f.len == len && f.art == art)
            {
                continue;
            }
            let nach = (art == Art::Grammatik)
                .then(|| wort_nach(&self.satz, at, len, &e["hinter"]))
                .flatten();
            out.push(Finding {
                at,
                len,
                word: stelle,
                art,
                frage,
                right: richtig,
                nach,
            });
            if out.len() == MAX_BEFUNDE {
                break;
            }
        }
        Ok(out)
    }
}

/// Where a single word moves to (SW1): behind `hinter`, another word of the same sentence that
/// stands there once. `None` if the spot is no single word, or the place is in the word itself or
/// right behind the word before it (that changes nothing); the finding then stays a plain
/// grammar mark.
fn wort_nach(satz: &str, at: u32, len: u32, hinter: &Value) -> Option<u32> {
    let hinter = zeile(hinter, MAX_WORT)?;
    let u: Vec<u16> = satz.encode_utf16().collect();
    let wort = String::from_utf16(u.get(at as usize..(at + len) as usize)?).ok()?;
    if wort.contains(char::is_whitespace) || hinter.contains(char::is_whitespace) {
        return None;
    }
    let (_, h_at, h_len) = finde(satz, &hinter)?;
    let nach = h_at + h_len;
    // The blank before the word belongs to it: behind its predecessor is where it stands.
    let davor = String::from_utf16(&u[..at as usize]).ok()?;
    let lueck = (davor.encode_utf16().count() - davor.trim_end().encode_utf16().count()) as u32;
    (nach < at - lueck || nach > at + len).then_some(nach)
}

// --- the whole text -----------------------------------------------------------------------

/// A remark on a spot of the text: what does not fit, why, and what the coach would do. `at`
/// and `len` are UTF-16 in the whole text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "SchreibAnmerkung.ts", rename = "SchreibAnmerkung")
)]
pub struct Anmerkung {
    pub at: u32,
    pub len: u32,
    pub stelle: String,
    pub was: String,
    pub warum: String,
    pub tun: String,
    /// The coach's own wording of exactly this spot, to type off after a miss. Empty if the AI
    /// brought none the core could use (also: the same as the spot, or far longer than it).
    pub fassung: String,
}

/// A sentence that should move: from `von` to `bis` (UTF-16) to the place `nach`, the end of the
/// sentence it goes behind. Only the app moves it, and only on his yes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibVerschiebung.ts",
        rename = "SchreibVerschiebung"
    )
)]
pub struct Verschiebung {
    pub von: u32,
    pub bis: u32,
    pub nach: u32,
    pub satz: String,
    pub grund: String,
}

/// What „Überdenken“ brings back, checked.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "SchreibUeberdacht.ts",
        rename = "SchreibUeberdacht"
    )
)]
pub struct Ueberdacht {
    pub anmerkungen: Vec<Anmerkung>,
    pub verschiebungen: Vec<Verschiebung>,
    pub punkte: Vec<PunktUrteil>,
}

/// „Überdenken“: the whole text and, if there is one, the points of the assignment.
#[derive(Debug, Clone, PartialEq)]
pub struct Ueberdenken {
    pub rufen: Rufen,
    text: String,
    punkte: Vec<String>,
}

impl Ueberdenken {
    pub fn neu(
        vault: &Vault,
        text: &str,
        auftrag: Option<&AuftragInhalt>,
    ) -> crate::ki::Result<Self> {
        if text.trim().is_empty() {
            return Err(abgelehnt("Der Text ist leer.").into());
        }
        if text.chars().count() > MAX_TEXT_ZEICHEN {
            return Err(abgelehnt("Der Text ist zu lang für einen Durchgang.").into());
        }
        let punkte: Vec<String> = auftrag
            .map(|a| {
                a.punkte
                    .iter()
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let mut kontext = String::new();
        if let Some(a) = auftrag.filter(|a| !a.aufgabe.trim().is_empty()) {
            kontext.push_str(&format!("Aufgabe:\n{}\n\n", a.aufgabe.trim()));
        }
        if !punkte.is_empty() {
            kontext.push_str("Punkte des Auftrags:\n");
            for p in &punkte {
                kontext.push_str(&format!("- {p}\n"));
            }
            kontext.push('\n');
        }
        kontext.push_str(&format!("Text:\n{}", text.trim_end()));
        let anm = json!({"type": "object", "additionalProperties": false,
            "required": ["stelle", "was", "warum", "tun", "fassung"],
            "properties": {"stelle": {"type": "string"}, "was": {"type": "string"}, "warum": {"type": "string"}, "tun": {"type": "string"}, "fassung": {"type": "string"}}});
        let ver = json!({"type": "object", "additionalProperties": false,
            "required": ["satz", "hinter", "grund"],
            "properties": {"satz": {"type": "string"}, "hinter": {"type": "string"}, "grund": {"type": "string"}}});
        let pkt = json!({"type": "object", "additionalProperties": false,
            "required": ["punkt", "stand"],
            "properties": {"punkt": {"type": "string"}, "stand": {"type": "string", "enum": ["erfuellt", "offen", "unklar"]}, "frage": {"type": "string"}}});
        Ok(Ueberdenken {
            rufen: Rufen {
                zweck: ZWECK_UEBERDENKEN,
                prompt: ki::lade_prompt_mit(vault, "schreiben-ueberdenken", PROMPT_UEBERDENKEN)?,
                kontext,
                nachricht: "Lies den Text und gib Anmerkungen, Verschiebungen und das Urteil über die Punkte mit dem Werkzeug ab.".into(),
                werkzeug_name: WERKZEUG_UEBERDENKEN,
                werkzeug: werkzeug(
                    WERKZEUG_UEBERDENKEN,
                    "Gibt das Ergebnis des Durchgangs ab, leere Listen wenn nichts auffällt. Genau einmal aufrufen.",
                    json!({
                        "anmerkungen": {"type": "array", "items": anm},
                        "verschiebungen": {"type": "array", "items": ver},
                        "punkte": {"type": "array", "items": pkt},
                    }),
                    &["anmerkungen", "verschiebungen", "punkte"],
                ),
            },
            text: text.to_string(),
            punkte,
        })
    }

    /// Keeps what the core can place: remarks whose snippet is in the text; moves of two
    /// different whole sentences of the text that really change the order; one verdict per point
    /// of the assignment, by the point's own text. The rest is dropped, not the answer.
    pub fn annehmen(&self, eingabe: &Value) -> Result<Ueberdacht> {
        if !eingabe.is_object() {
            return Err(abgelehnt("Das Modell hat kein Ergebnis abgegeben."));
        }
        let mut out = Ueberdacht::default();
        for e in eingabe["anmerkungen"].as_array().into_iter().flatten() {
            let (Some(stelle), Some(was), Some(warum), Some(tun)) = (
                zeile(&e["stelle"], MAX_ZEILE),
                zeile(&e["was"], MAX_ZEILE),
                zeile(&e["warum"], MAX_ZEILE),
                zeile(&e["tun"], MAX_ZEILE),
            ) else {
                continue;
            };
            let Some((_, at, len)) = finde(&self.text, &stelle) else {
                continue;
            };
            let fassung = fassung_von(&e["fassung"], &stelle);
            if out.anmerkungen.len() < MAX_ANMERKUNGEN
                && !out.anmerkungen.iter().any(|a| a.at == at && a.len == len)
            {
                out.anmerkungen.push(Anmerkung {
                    at,
                    len,
                    stelle,
                    was,
                    warum,
                    tun,
                    fassung,
                });
            }
        }
        let saetze = sentences(&self.text, None, true);
        let nr = |v: &Value| {
            let t = v.as_str()?.trim();
            (!t.is_empty()).then(|| saetze.iter().position(|s| s.text.trim() == t))?
        };
        for e in eingabe["verschiebungen"].as_array().into_iter().flatten() {
            let (Some(i), Some(k), Some(grund)) = (
                nr(&e["satz"]),
                nr(&e["hinter"]),
                zeile(&e["grund"], MAX_ZEILE),
            ) else {
                continue;
            };
            // Behind itself or behind its own predecessor changes nothing.
            if k == i || k + 1 == i || out.verschiebungen.len() >= MAX_VERSCHIEBUNGEN {
                continue;
            }
            if out.verschiebungen.iter().any(|v| v.von == saetze[i].start) {
                continue;
            }
            out.verschiebungen.push(Verschiebung {
                von: saetze[i].start,
                bis: saetze[i].end,
                nach: saetze[k].end,
                satz: saetze[i].text.trim().to_string(),
                grund,
            });
        }
        for e in eingabe["punkte"].as_array().into_iter().flatten() {
            let Some(p) = e["punkt"].as_str().map(normal) else {
                continue;
            };
            let Some(echt) = self.punkte.iter().find(|x| normal(x) == p) else {
                continue;
            };
            let stand: Option<PunktStand> = e["stand"]
                .as_str()
                .and_then(|s| serde_json::from_value(json!(s)).ok());
            let Some(stand) = stand else { continue };
            if out.punkte.iter().any(|u| u.punkt == *echt) {
                continue;
            }
            // A point that is not met gets a short question, never a finished wording.
            let frage = zeile(&e["frage"], MAX_ZEILE).filter(|_| stand != PunktStand::Erfuellt);
            out.punkte.push(PunktUrteil {
                punkt: echt.clone(),
                stand,
                frage,
            });
        }
        Ok(out)
    }
}

// --- points of an assignment ---------------------------------------------------------------

/// The points to watch, proposed from the text of the task. He changes them before they count.
#[derive(Debug, Clone, PartialEq)]
pub struct PunkteVorschlag {
    pub rufen: Rufen,
}

impl PunkteVorschlag {
    pub fn neu(vault: &Vault, aufgabe: &str) -> crate::ki::Result<Self> {
        let aufgabe = aufgabe.trim();
        if aufgabe.is_empty() || aufgabe.chars().count() > 20_000 {
            return Err(abgelehnt("Der Aufgabentext ist leer oder zu lang.").into());
        }
        Ok(PunkteVorschlag {
            rufen: Rufen {
                zweck: ZWECK_PUNKTE,
                prompt: ki::lade_prompt_mit(vault, "schreiben-punkte", PROMPT_PUNKTE)?,
                kontext: format!("Aufgabe:\n{aufgabe}"),
                nachricht: "Schlage die Punkte vor und gib sie mit dem Werkzeug ab.".into(),
                werkzeug_name: WERKZEUG_PUNKTE,
                werkzeug: werkzeug(
                    WERKZEUG_PUNKTE,
                    "Gibt die Punkte ab. Genau einmal aufrufen.",
                    json!({"punkte": {"type": "array", "items": {"type": "string"}}}),
                    &["punkte"],
                ),
            },
        })
    }

    /// Up to ten distinct one-line points; none is an error.
    pub fn annehmen(&self, eingabe: &Value) -> Result<Vec<String>> {
        let mut out: Vec<String> = Vec::new();
        for p in eingabe["punkte"].as_array().into_iter().flatten() {
            if let Some(p) = zeile(p, MAX_ZEILE) {
                if !out.iter().any(|x| normal(x) == normal(&p)) && out.len() < MAX_PUNKTE {
                    out.push(p);
                }
            }
        }
        if out.is_empty() {
            return Err(abgelehnt("Das Modell hat keine Punkte vorgeschlagen."));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schreiben::Findings;
    use std::collections::HashMap;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    #[test]
    fn unknown_words_are_asked_once_each_and_only_those_come_back() {
        let (_d, v) = vault();
        let w = Woerter::neu(
            &v,
            &[
                "Stopuhr".into(),
                " Stopuhr ".into(),
                "Schrödingergleichung".into(),
                "zwei Wörter".into(),
            ],
        )
        .unwrap();
        assert!(
            w.rufen.kontext.matches("- Stopuhr").count() == 1 && !w.rufen.kontext.contains("zwei")
        );
        let u = w
            .annehmen(&json!({"woerter": [
                {"wort": "Stopuhr", "richtig": "Stoppuhr"},
                {"wort": "Schrödingergleichung", "richtig": "Schrödingergleichung"},
                {"wort": "nie gefragt", "richtig": "x"},
                {"wort": "Stopuhr", "richtig": "Zweites"},
                {"wort": "Schrödingergleichung", "richtig": "zwei Wörter"},
            ]}))
            .unwrap();
        assert_eq!(u.len(), 2);
        assert_eq!(u["Stopuhr"], "Stoppuhr");
        assert!(w
            .annehmen(&json!({"woerter": [{"wort": "x", "richtig": "y"}]}))
            .is_err());
        assert!(Woerter::neu(&v, &[]).is_err());
        let viele: Vec<String> = (0..100).map(|i| format!("wort{i}")).collect();
        assert_eq!(Woerter::neu(&v, &viele).unwrap().woerter.len(), MAX_WOERTER);
    }

    #[test]
    fn a_sentence_finding_is_placed_by_the_core_in_utf16() {
        let (_d, v) = vault();
        let p = SatzPruefung::neu(&v, "Über α glaube ich das ist gut.", "Davor.").unwrap();
        assert!(p.rufen.kontext.contains("Davor.") && p.rufen.zweck == "schreiben_satz");
        let f = p
            .annehmen(&json!({"befunde": [
                {"stelle": "ich das", "art": "komma", "frage": "Fehlt hier etwas?", "richtig": "ich, das"},
                {"stelle": "ich das", "art": "komma", "frage": "doppelt", "richtig": "x"},
                {"stelle": "gibt es nicht", "art": "komma", "frage": "q", "richtig": "r"},
                {"stelle": "gut", "art": "wort", "frage": "q", "richtig": "r"},
                {"stelle": "gut", "art": "erfunden", "frage": "q", "richtig": "r"},
                {"stelle": "gut", "art": "grammatik", "frage": "", "richtig": "r"},
            ]}))
            .unwrap();
        assert_eq!(f.len(), 1);
        // „Über α glaube “ is 14 UTF-16 units: α is one unit, as in the editor.
        assert_eq!((f[0].at, f[0].len, f[0].art), (14, 7, Art::Komma));
        assert_eq!(f[0].word, "ich das");
        // A snippet that stands twice has no clear place and is dropped.
        let zweimal = SatzPruefung::neu(&v, "Das ist so, das ist gut.", "").unwrap();
        let eingabe = json!({"befunde": [
            {"stelle": "ist", "art": "komma", "frage": "q", "richtig": "r"},
            {"stelle": "so, das", "art": "komma", "frage": "q", "richtig": "r"},
        ]});
        let f2 = zweimal.annehmen(&eingabe).unwrap();
        assert_eq!(f2.len(), 1);
        assert_eq!(f2[0].word, "so, das");
        // A fine sentence is an empty list, no list is an error.
        assert!(p.annehmen(&json!({"befunde": []})).unwrap().is_empty());
        assert!(p.annehmen(&json!({"x": 1})).is_err());
    }

    /// SW2: only the fast check may bring `klar`, and only a wording of about the spot's size that
    /// is not the spot itself; it has its own prompt.
    #[test]
    fn a_clearer_wording_comes_only_in_the_fast_stage_and_of_its_size() {
        let (_d, v) = vault();
        let t = "Das Ding, was die Welle macht, ist die Frequenz davon.";
        let eingabe = json!({"befunde": [
            {"stelle": "die Frequenz davon", "art": "klar", "frage": "klarer", "richtig": "ihre Frequenz"},
            {"stelle": "Das Ding", "art": "klar", "frage": "gleich", "richtig": "das ding"},
            {"stelle": "was die Welle macht", "art": "klar", "frage": "zu lang", "richtig": "x".repeat(200)},
        ]});
        let normal = SatzPruefung::neu(&v, t, "").unwrap();
        assert!(normal.annehmen(&eingabe).unwrap().is_empty());
        assert!(!normal.rufen.werkzeug.to_string().contains("klar"));
        let schnell = SatzPruefung::schnell(&v, t, "").unwrap();
        assert_eq!(
            schnell.rufen.prompt.titel,
            "Schreib-Coach, ein Satz im Schnell-Modus"
        );
        let f = schnell.annehmen(&eingabe).unwrap();
        assert_eq!(f.len(), 1);
        assert_eq!(
            (f[0].art, f[0].right.as_str()),
            (Art::Klar, "ihre Frequenz")
        );
    }

    #[test]
    fn a_word_in_the_wrong_place_gets_its_new_place_from_the_core() {
        let (_d, v) = vault();
        let t = "Ich habe gestern das Buch gelesen.";
        let p = SatzPruefung::neu(&v, t, "").unwrap();
        let g = |stelle: &str, hinter: &str, art: &str| {
            p.annehmen(&json!({"befunde": [
                {"stelle": stelle, "art": art, "frage": "Wann?", "richtig": "r", "hinter": hinter},
            ]}))
            .unwrap()
            .remove(0)
            .nach
        };
        // Behind „Buch“: the end of „Buch“ in UTF-16.
        assert_eq!(g("gestern", "Buch", "grammatik"), Some(25));
        // Forward works too; behind its own predecessor, in itself, two words, unknown, or not
        // grammar: no move, the finding stays a plain mark.
        assert_eq!(g("gelesen", "habe", "grammatik"), Some(8));
        assert_eq!(g("gestern", "habe", "grammatik"), None);
        assert_eq!(g("gestern", "gestern", "grammatik"), None);
        assert_eq!(g("das Buch", "gelesen", "grammatik"), None);
        assert_eq!(g("gestern", "Auto", "grammatik"), None);
        assert_eq!(g("gestern", "Buch", "komma"), None);
        // The core places the mark and its place in the text.
        let f: Findings = [(t.to_string(), p.annehmen(&json!({"befunde": [
            {"stelle": "gestern", "art": "grammatik", "frage": "Wann?", "richtig": "r", "hinter": "Buch"},
        ]})).unwrap())]
        .into();
        let text = format!("Davor. {t}");
        let alle = crate::schreiben::marks(&text, &HashMap::new(), &f, None, true);
        let m = alle.iter().find(|m| m.nach.is_some()).unwrap();
        assert_eq!((m.start, m.end, m.nach), (16, 23, Some(32)));
    }

    #[test]
    fn a_wording_of_the_spot_is_kept_only_if_it_is_one() {
        let stelle = "Der Effekt ist zu klein.";
        let ok = |f: serde_json::Value| fassung_von(&f, stelle);
        assert_eq!(
            ok(json!("Der Effekt beträgt nur 3 Prozent.")),
            "Der Effekt beträgt nur 3 Prozent."
        );
        // The same as the spot, empty, missing, or a paragraph: no wording, the remark stays.
        assert_eq!(ok(json!("  der effekt ist zu klein. ")), "");
        assert_eq!(ok(json!("")), "");
        assert_eq!(ok(json!(null)), "");
        assert_eq!(ok(json!("x".repeat(200))), "");
    }

    #[test]
    fn thinking_it_over_keeps_only_what_the_core_can_place() {
        let (_d, v) = vault();
        let text = "Erstens gilt das Gesetz. Zweitens gilt die Regel. Drittens folgt das Ergebnis aus dem Gesetz.";
        let auftrag = AuftragInhalt {
            aufgabe: "Schreibe.".into(),
            punkte: vec!["Einwand entkräften".into(), "Quellen nennen".into()],
            ..AuftragInhalt::default()
        };
        let u = Ueberdenken::neu(&v, text, Some(&auftrag)).unwrap();
        assert!(u.rufen.kontext.contains("- Einwand entkräften") && u.rufen.kontext.contains(text));
        let r = u
            .annehmen(&json!({
                "anmerkungen": [
                    {"stelle": "Zweitens gilt die Regel.", "was": "unklar", "warum": "kein Bezug", "tun": "Bezug nennen", "fassung": "Zweitens gilt die Regel, weil das Gesetz sie trägt."},
                    {"stelle": "steht nirgends", "was": "x", "warum": "y", "tun": "z"},
                    {"stelle": "Zweitens gilt die Regel.", "was": "doppelt", "warum": "y", "tun": "z"},
                    {"stelle": "gilt", "was": "mehrdeutig", "warum": "y", "tun": "z"},
                ],
                "verschiebungen": [
                    {"satz": "Drittens folgt das Ergebnis aus dem Gesetz.", "hinter": "Erstens gilt das Gesetz.", "grund": "A zuerst"},
                    {"satz": "Erstens gilt das Gesetz.", "hinter": "Erstens gilt das Gesetz.", "grund": "selbst"},
                    {"satz": "Zweitens gilt die Regel.", "hinter": "Erstens gilt das Gesetz.", "grund": "schon dort"},
                    {"satz": "Kein Satz.", "hinter": "Erstens gilt das Gesetz.", "grund": "g"},
                ],
                "punkte": [
                    {"punkt": "Einwand entkräften", "stand": "offen", "frage": "Welcher Einwand ist der stärkste?"},
                    {"punkt": "Quellen nennen", "stand": "erfuellt", "frage": "wird weggelassen"},
                    {"punkt": "Erfundener Punkt", "stand": "offen"},
                    {"punkt": "Quellen nennen", "stand": "unklar"},
                ],
            }))
            .unwrap();
        assert_eq!(r.anmerkungen.len(), 1);
        assert_eq!((r.anmerkungen[0].at, r.anmerkungen[0].len), (25, 24));
        assert_eq!(
            r.anmerkungen[0].fassung,
            "Zweitens gilt die Regel, weil das Gesetz sie trägt."
        );
        assert_eq!(r.verschiebungen.len(), 1);
        let m = &r.verschiebungen[0];
        assert_eq!(
            &text[m.von as usize..m.bis as usize],
            "Drittens folgt das Ergebnis aus dem Gesetz."
        );
        assert_eq!(&text[..m.nach as usize], "Erstens gilt das Gesetz.");
        assert_eq!(r.punkte.len(), 2);
        assert_eq!(r.punkte[0].stand, PunktStand::Offen);
        assert_eq!(r.punkte[1].frage, None);
        // No answer object is an error; empty lists are a text without findings.
        assert!(u.annehmen(&json!("kaputt")).is_err());
        assert_eq!(u.annehmen(&json!({})).unwrap(), Ueberdacht::default());
        assert!(Ueberdenken::neu(&v, "  ", None).is_err());
    }

    #[test]
    fn points_of_a_task_are_short_distinct_lines() {
        let (_d, v) = vault();
        let p = PunkteVorschlag::neu(&v, "Schreibe 300 bis 800 Wörter über X.").unwrap();
        let punkte = p
            .annehmen(&json!({"punkte": ["Einwand entkräften", " Einwand entkräften ", "", 5, "Zwei\nZeilen"]}))
            .unwrap();
        assert_eq!(punkte, ["Einwand entkräften"]);
        assert!(p.annehmen(&json!({"punkte": []})).is_err());
        assert!(PunkteVorschlag::neu(&v, "").is_err());
    }

    #[test]
    fn a_prompt_file_in_the_vault_overrides_the_bundled_one() {
        let (_d, v) = vault();
        let standard = SatzPruefung::neu(&v, "Ein Satz.", "").unwrap();
        assert_eq!(standard.rufen.prompt.version, 3);
        assert!(standard.rufen.prompt.datei.is_none());
        let schnell = SatzPruefung::schnell(&v, "Ein Satz.", "").unwrap();
        assert_eq!(schnell.rufen.prompt.version, 2);
    }

    #[test]
    fn sentence_check_drops_findings_that_flag_or_strip_markdown() {
        let (_d, v) = vault();
        let s = "Wir nutzen **das Ergebnis** und `code` aus [Kapitel](https://example.com) sowie $E=mc^2$.";
        let p = SatzPruefung::neu(&v, s, "").unwrap();
        let f = p
            .annehmen(&json!({"befunde": [
                {"stelle": "**das Ergebnis**", "art": "zeichen", "frage": "Sterne weg?", "richtig": "das Ergebnis"},
                {"stelle": "`code`", "art": "zeichen", "frage": "Backticks?", "richtig": "code"},
                {"stelle": "[Kapitel](https://example.com)", "art": "zeichen", "frage": "Klammern?", "richtig": "Kapitel"},
                {"stelle": "$E=mc^2$", "art": "zeichen", "frage": "Dollar?", "richtig": "E=mc^2"},
                {"stelle": "das Ergebnis", "art": "grammatik", "frage": "Welcher Fall?", "richtig": "dem Ergebnis"},
                {"stelle": "nutzen **das Ergebnis**", "art": "komma", "frage": "Komma?", "richtig": "nutzen, **das Ergebnis**"},
            ]}))
            .unwrap();
        assert_eq!(f.len(), 2, "{f:?}");
        assert_eq!(f[0].word, "das Ergebnis");
        assert_eq!(f[1].word, "nutzen **das Ergebnis**");

        // Plain `=` and `~` outside `==`/`~~` markers may still be reworded, while `==`/`~~` are protected.
        let s2 = "Für A = B gilt ~5 cm mit ==Begriff== und ~~Alt~~.";
        let p2 = SatzPruefung::schnell(&v, s2, "").unwrap();
        let f2 = p2
            .annehmen(&json!({"befunde": [
                {"stelle": "A = B", "art": "klar", "frage": "klarer", "richtig": "A ist gleich B"},
                {"stelle": "~5 cm", "art": "klar", "frage": "klarer", "richtig": "etwa 5 cm"},
                {"stelle": "==Begriff==", "art": "zeichen", "frage": "weg?", "richtig": "Begriff"},
                {"stelle": "~~Alt~~", "art": "zeichen", "frage": "weg?", "richtig": "Alt"},
            ]}))
            .unwrap();
        assert_eq!(f2.len(), 2, "{f2:?}");
        assert_eq!(f2[0].word, "A = B");
        assert_eq!(f2[1].word, "~5 cm");
    }
}
