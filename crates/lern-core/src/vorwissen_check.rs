//! Optional 2-part prior-knowledge check for the free tutor on a new topic start (Karte 3523):
//! 1. Spot check (`stichprobe`) against overconfidence when the brain reports a prerequisite as solid.
//! 2. Exactly 2 concrete prerequisites (`grundlagen`, never the topic itself as a dummy row).
//!
//! Pure validation and fenced-block extraction live here ("code before AI") so the app only renders
//! validated checks and never exposes malformed JSON or checks during prepared lessons.

use serde::{Deserialize, Serialize};

/// Fence opening tag for the structured prior-knowledge check block.
pub const FENCE_TAG: &str = "```vorwissen-check";
/// Prefix of a structured learner evaluation or skip reply (DE).
pub const ANTWORT_PREFIX_DE: &str = "[Vorwissen-Check";
/// Prefix of a structured learner evaluation or skip reply (EN).
pub const ANTWORT_PREFIX_EN: &str = "[Prior-knowledge check";

const MAX_THEMA_ZEICHEN: usize = 120;
const MAX_KONZEPT_ZEICHEN: usize = 100;
const MAX_FRAGE_ZEICHEN: usize = 240;
const MAX_OPTION_ZEICHEN: usize = 120;

/// Prompt hint injected ONLY on eligible free-tutor subject turns (never in prepared lessons,
/// exercises, card reviews, interruptions, or directly after a check evaluation/skip).
pub const PROMPT_HINWEIS: &str = "\nFreier Vorwissen-Check (nur beim Start eines NEUEN fachlichen Themas im freien Tutor — nie bei Rückfragen mitten im Gespräch, nie bei vorbereiteten Lektionen):\n\
- Prüfe bei einem neuen Thema kurz den Lernstand (`lernstand`), falls nicht im Kontext, und biete nach 1–2 knappen Orientierungssätzen optional einen kompakten 2-Teile-Check im Block ```vorwissen-check … ``` an:\n\
  1. `stichprobe` (optional, nur wenn das Gehirn ein vorausgesetztes Teilthema als `sitzt`/`kann_er` meldet): 1 kurze Anwendungs-/Transfer-Frage gegen Selbstüberschätzung mit 2–3 kurzen Antwort-Optionen (`richtig`: 0-basierter Index; keine reine Ja/Nein-Frage; die App ergänzt automatisch „Gerade unsicher“).\n\
  2. `grundlagen` (Pflicht, genau 2 Einträge): 2 echte zentrale Grundvoraussetzungen für genau dieses Thema (nie das Thema selbst als Dummy-Zeile!), jeweils mit 2 kurzen Verständnis-Optionen und `richtig`-Index (die App ergänzt automatisch „Kurz auffrischen“).\n\
- JSON-Format im Block ```vorwissen-check: {\"thema\":\"…\",\"stichprobe\":{\"konzept\":\"…\",\"frage\":\"…\",\"optionen\":[\"…\",\"…\"],\"richtig\":0},\"grundlagen\":[{\"konzept\":\"…\",\"frage\":\"…\",\"optionen\":[\"…\",\"…\"],\"richtig\":0},{\"konzept\":\"…\",\"frage\":\"…\",\"optionen\":[\"…\",\"…\"],\"richtig\":1}]}\n\
- Nach dem Block kurz abwarten, bis der Lernende auswertet oder ohne Check loslegt.\n";

/// Prompt hint injected when the learner sends back the structured check result or skips it.
pub const AUSWERTUNG_HINWEIS: &str = "\nAuswertung des Vorwissen-Checks:\n\
- Bei „Ohne Check direkt loslegen“ / „Start without check“: sofort direkt ins Thema starten, keinen neuen Check stellen.\n\
- Bei ausgewertetem Check: alle bestandenen Punkte (`sitzt`) komplett überspringen (nicht nochmal erklären). Nur erkannte Lücken (falsch, „Gerade unsicher“ oder „Kurz auffrischen“) kurz (~60 s, kompakt) auffrischen und danach direkt ins Zielthema auf Zielniveau übergehen. Optional den Lernstand ehrlich mit `tutor_beobachtung` aktualisieren.\n";

/// One check item (either the spot check or one of the 2 prerequisites).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckPunkt {
    pub konzept: String,
    pub frage: String,
    pub optionen: Vec<String>,
    pub richtig: usize,
}

/// Validated 2-part prior-knowledge check emitted by the free tutor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VorwissenCheck {
    pub thema: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stichprobe: Option<CheckPunkt>,
    pub grundlagen: Vec<CheckPunkt>,
}

/// Returns true when the learner's message is a structured check evaluation or skip.
pub fn ist_check_antwort(frage: &str) -> bool {
    let t = frage.trim_start();
    t.starts_with(ANTWORT_PREFIX_DE) || t.starts_with(ANTWORT_PREFIX_EN)
}

fn normalisiere_text(s: &str, max: usize) -> Option<String> {
    let sauber = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if sauber.is_empty() || sauber.chars().count() > max {
        return None;
    }
    Some(sauber)
}

fn schluessel(s: &str) -> String {
    s.trim().to_lowercase()
}

fn pruefe_punkt(p: CheckPunkt, thema_key: &str) -> Option<CheckPunkt> {
    let konzept = normalisiere_text(&p.konzept, MAX_KONZEPT_ZEICHEN)?;
    if schluessel(&konzept) == thema_key {
        return None;
    }
    let frage = normalisiere_text(&p.frage, MAX_FRAGE_ZEICHEN)?;
    if !(2..=3).contains(&p.optionen.len()) || p.richtig >= p.optionen.len() {
        return None;
    }
    let mut optionen = Vec::with_capacity(p.optionen.len());
    for opt in p.optionen {
        optionen.push(normalisiere_text(&opt, MAX_OPTION_ZEICHEN)?);
    }
    Some(CheckPunkt {
        konzept,
        frage,
        optionen,
        richtig: p.richtig,
    })
}

fn validiere(roh: VorwissenCheck) -> Option<VorwissenCheck> {
    let thema = normalisiere_text(&roh.thema, MAX_THEMA_ZEICHEN)?;
    let thema_key = schluessel(&thema);
    if roh.grundlagen.len() != 2 {
        return None;
    }
    let mut grundlagen = Vec::with_capacity(2);
    for g in roh.grundlagen {
        grundlagen.push(pruefe_punkt(g, &thema_key)?);
    }
    if schluessel(&grundlagen[0].konzept) == schluessel(&grundlagen[1].konzept) {
        return None;
    }
    let stichprobe = match roh.stichprobe {
        Some(s) => Some(pruefe_punkt(s, &thema_key)?),
        None => None,
    };
    Some(VorwissenCheck {
        thema,
        stichprobe,
        grundlagen,
    })
}

/// Finds the byte range `(start, end, body_start, body_end)` of a fenced `vorwissen-check` block.
fn finde_block(text: &str) -> Option<(usize, usize, usize, usize)> {
    let mut offset = 0usize;
    for zeile in text.split_inclusive('\n') {
        let trimmed = zeile.trim_start();
        if let Some(rest) = trimmed.strip_prefix("```") {
            let tag = rest.trim().to_ascii_lowercase();
            if tag == "vorwissen-check" {
                let start = offset;
                let body_start = offset + zeile.len();
                let mut pos = body_start;
                for innen in text[body_start..].split_inclusive('\n') {
                    if innen.trim() == "```" {
                        return Some((start, pos + innen.len(), body_start, pos));
                    }
                    pos += innen.len();
                }
                return Some((start, text.len(), body_start, text.len()));
            }
        }
        offset += zeile.len();
    }
    None
}

fn entferne_bereich(text: &str, start: usize, end: usize) -> String {
    let mut out = String::with_capacity(text.len());
    out.push_str(text[..start].trim_end());
    let rest = text[end..].trim_start();
    if !out.is_empty() && !rest.is_empty() {
        out.push_str("\n\n");
    }
    out.push_str(rest);
    out.trim().to_string()
}

/// Extracts and validates an optional ` ```vorwissen-check ` block from `text`.
/// Always returns the text with the block removed alongside the validated check (if any).
pub fn extrahiere(text: &str) -> (String, Option<VorwissenCheck>) {
    let Some((start, end, body_start, body_end)) = finde_block(text) else {
        return (text.to_string(), None);
    };
    let sauber = entferne_bereich(text, start, end);
    let body = text[body_start..body_end].trim();
    let check = serde_json::from_str::<VorwissenCheck>(body)
        .ok()
        .and_then(validiere);
    (sauber, check)
}

/// Sanitizes a tutor reply for the free prior-knowledge check:
/// - When `erlaubt == false` (prepared lessons, exercises, follow-ups), strips any check block.
/// - When `erlaubt == true`, validates the block and keeps only canonical valid JSON (invalid blocks
///   are stripped so broken JSON never leaks to the UI).
pub fn bereinige(text: &str, erlaubt: bool) -> String {
    let Some((start, end, body_start, body_end)) = finde_block(text) else {
        return text.to_string();
    };
    let sauber = entferne_bereich(text, start, end);
    if !erlaubt {
        return sauber;
    }
    let body = text[body_start..body_end].trim();
    let Some(valid) = serde_json::from_str::<VorwissenCheck>(body)
        .ok()
        .and_then(validiere)
    else {
        return sauber;
    };
    let Ok(json) = serde_json::to_string(&valid) else {
        return sauber;
    };
    if sauber.is_empty() {
        format!("{FENCE_TAG}\n{json}\n```")
    } else {
        format!("{sauber}\n\n{FENCE_TAG}\n{json}\n```")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn beispiel_antwort() -> String {
        r#"Wir schauen uns die Maxwell-Gleichungen an — das Gesamtbild von elektrischen und magnetischen Feldern.

```vorwissen-check
{
  "thema": "Maxwell-Gleichungen",
  "stichprobe": {
    "konzept": "Divergenz",
    "frage": "Was bedeutet div E = 0 in einem Gebiet?",
    "optionen": ["Keine freien Ladungen dort", "Feld ist überall null", "Feld zeigt radial weg"],
    "richtig": 0
  },
  "grundlagen": [
    {
      "konzept": "Flächenintegral",
      "frage": "Was summiert ein Flussintegral über eine Fläche?",
      "optionen": ["Komponente senkrecht zur Fläche", "Komponente parallel zur Fläche"],
      "richtig": 0
    },
    {
      "konzept": "Rotation",
      "frage": "Was misst rot E lokal?",
      "optionen": ["Wirbelstärke des Feldes", "Quellstärke des Feldes"],
      "richtig": 0
    }
  ]
}
```"#
        .to_string()
    }

    #[test]
    fn extrahiert_gueltigen_zweiteiligen_check_und_reinigt_text() {
        let (sauber, check) = extrahiere(&beispiel_antwort());
        assert_eq!(
            sauber,
            "Wir schauen uns die Maxwell-Gleichungen an — das Gesamtbild von elektrischen und magnetischen Feldern."
        );
        let check = check.expect("gueltiger check");
        assert_eq!(check.thema, "Maxwell-Gleichungen");
        assert_eq!(check.stichprobe.as_ref().unwrap().konzept, "Divergenz");
        assert_eq!(check.grundlagen.len(), 2);
        assert_eq!(check.grundlagen[0].konzept, "Flächenintegral");
        assert_eq!(check.grundlagen[1].konzept, "Rotation");
    }

    #[test]
    fn erlaubt_check_ohne_stichprobe() {
        let text = r#"Kurzer Einstieg.

```vorwissen-check
{"thema":"Lagrange-Formalismus","grundlagen":[{"konzept":"Partielle Ableitung","frage":"Was bleibt bei ∂L/∂q konstant?","optionen":["Alle anderen Variablen","Nur die Zeit"],"richtig":0},{"konzept":"Kinetische Energie","frage":"Wovon hängt T bei Punktmassen ab?","optionen":["Von der Geschwindigkeit","Nur vom Ort"],"richtig":0}]}
```"#;
        let (sauber, check) = extrahiere(text);
        assert_eq!(sauber, "Kurzer Einstieg.");
        let check = check.expect("check ohne stichprobe");
        assert!(check.stichprobe.is_none());
        assert_eq!(check.grundlagen.len(), 2);
    }

    #[test]
    fn lehnt_thema_als_dummy_grundlage_ab() {
        let text = r#"Einstieg.

```vorwissen-check
{"thema":"Maxwell-Gleichungen","grundlagen":[{"konzept":"maxwell-gleichungen","frage":"Kennst du das?","optionen":["Ja","Nein"],"richtig":0},{"konzept":"Divergenz","frage":"Was misst div?","optionen":["Quellen","Wirbel"],"richtig":0}]}
```"#;
        let (sauber, check) = extrahiere(text);
        assert_eq!(sauber, "Einstieg.");
        assert!(check.is_none());
    }

    #[test]
    fn lehnt_falsche_anzahl_grundlagen_oder_doppelte_konzepte_ab() {
        let eine = r#"Text.
```vorwissen-check
{"thema":"Optik","grundlagen":[{"konzept":"Sinus","frage":"sin(0)?","optionen":["0","1"],"richtig":0}]}
```"#;
        assert!(extrahiere(eine).1.is_none());

        let doppelt = r#"Text.
```vorwissen-check
{"thema":"Optik","grundlagen":[{"konzept":"Sinus","frage":"sin(0)?","optionen":["0","1"],"richtig":0},{"konzept":"sinus","frage":"sin(90°)?","optionen":["1","0"],"richtig":0}]}
```"#;
        assert!(extrahiere(doppelt).1.is_none());
    }

    #[test]
    fn lehnt_ungueltigen_richtig_index_und_kaputtes_json_ab() {
        let bad_idx = r#"Text.
```vorwissen-check
{"thema":"Optik","grundlagen":[{"konzept":"Sinus","frage":"sin(0)?","optionen":["0","1"],"richtig":2},{"konzept":"Winkel","frage":"Vollkreis?","optionen":["360°","180°"],"richtig":0}]}
```"#;
        assert!(extrahiere(bad_idx).1.is_none());

        let kaputt = "Text.\n```vorwissen-check\n{kein json\n```";
        let (sauber, check) = extrahiere(kaputt);
        assert_eq!(sauber, "Text.");
        assert!(check.is_none());
    }

    #[test]
    fn bereinige_entfernt_block_wenn_nicht_erlaubt() {
        let antwort = beispiel_antwort();
        let gesperrt = bereinige(&antwort, false);
        assert!(!gesperrt.contains("vorwissen-check"));
        assert!(gesperrt.contains("Maxwell-Gleichungen"));

        let erlaubt = bereinige(&antwort, true);
        assert!(erlaubt.contains(FENCE_TAG));
        let (_, roundtrip) = extrahiere(&erlaubt);
        assert!(roundtrip.is_some());
    }

    #[test]
    fn erkennt_check_antworten_de_und_en() {
        assert!(ist_check_antwort("[Vorwissen-Check · Optik] Ergebnis"));
        assert!(ist_check_antwort(
            "  [Prior-knowledge check · Optics] Result"
        ));
        assert!(!ist_check_antwort("Erklär mir die Maxwell-Gleichungen"));
    }
}
