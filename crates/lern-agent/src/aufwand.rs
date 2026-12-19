//! Deterministic per-turn reasoning effort classifier (0 ms, no LLM) and cache-prefix split.
//!
//! Maps each learner input directly to `low`, `medium`, or `high` for the transport hooks
//! (`thinkingConfig.thinkingLevel`, `reasoning.effort`, `output_config.effort`). Also separates
//! any dynamic view tail (`skills::ANSICHT_KOPF`) from the system prompt so Gemini Implicit
//! Caching and Anthropic Ephemeral Caching keep a byte-identical prefix across turns.

use lern_core::dialog::datenblock;
use lern_core::redemenge;
use lern_core::skills::ANSICHT_KOPF;

/// Reasoning effort level for a single turn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aufwand {
    Low,
    Medium,
    High,
}

impl Aufwand {
    /// Wire value expected by `lern_ki_http` (`AUFWAENDE`).
    pub const fn as_str(self) -> &'static str {
        match self {
            Aufwand::Low => "low",
            Aufwand::Medium => "medium",
            Aufwand::High => "high",
        }
    }
}

/// Classifies a learner message without calling a model.
pub fn klassifiziere_aufwand(eingabe: &str) -> Aufwand {
    klassifiziere_zug(eingabe, false)
}

/// Like [`klassifiziere_aufwand`], keeping image turns at least at [`Aufwand::Medium`].
pub fn klassifiziere_zug(eingabe: &str, hat_bild: bool) -> Aufwand {
    let text = eingabe.trim();
    if text.is_empty() {
        return if hat_bild {
            Aufwand::Medium
        } else {
            Aufwand::Low
        };
    }

    let norm = normalisiere(text);
    let woerter: Vec<&str> = norm.split_whitespace().collect();
    let formel = hat_formel(text);
    let fragen = text.matches('?').count();

    if ist_schwer(text, &norm, &woerter, formel, fragen) {
        return Aufwand::High;
    }
    if hat_bild || formel {
        return Aufwand::Medium;
    }
    if ist_einfache_bestaetigung(&norm, &woerter) || redemenge::ist_aktion(text) {
        return Aufwand::Low;
    }
    Aufwand::Medium
}

/// Splits `system` at [`ANSICHT_KOPF`] into `(stable_prefix, dynamic_view)`.
///
/// Keeping changing view state off `Bitte.system` ensures both Gemini Implicit Caching and
/// Anthropic Ephemeral Caching match the same prefix across turns and tool rounds.
pub fn teile_cache_prefix(system: &str) -> (&str, Option<String>) {
    let Some(pos) = system.find(ANSICHT_KOPF) else {
        return (system, None);
    };
    let stabil = system[..pos].trim_end();
    let rest = system[pos + ANSICHT_KOPF.len()..].trim();
    if rest.is_empty() {
        return (stabil, None);
    }
    let teil = if rest.starts_with("<daten ") {
        format!("{}{}", ANSICHT_KOPF.trim_start(), rest)
    } else {
        format!(
            "{}{}",
            ANSICHT_KOPF.trim_start(),
            datenblock("ansicht", rest)
        )
    };
    (stabil, Some(teil))
}

fn normalisiere(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut leer = true;
    for c in text.chars() {
        if c.is_alphanumeric() {
            for lc in c.to_lowercase() {
                out.push(lc);
            }
            leer = false;
        } else if !leer {
            out.push(' ');
            leer = true;
        }
    }
    out.trim_end().to_string()
}

fn hat_formel(text: &str) -> bool {
    const LATEX_MARKER: &[&str] = &[
        "$$",
        "\\(",
        "\\[",
        "\\frac",
        "\\int",
        "\\sum",
        "\\lim",
        "\\nabla",
        "\\partial",
        "\\sqrt",
        "\\cdot",
        "\\times",
        "\\vec",
        "\\hat",
        "\\hbar",
        "\\omega",
        "\\psi",
        "\\phi",
        "\\alpha",
        "\\beta",
        "\\gamma",
        "\\delta",
        "\\epsilon",
        "\\lambda",
        "\\theta",
        "\\sigma",
        "\\pi",
        "\\infty",
    ];
    if LATEX_MARKER.iter().any(|m| text.contains(m)) {
        return true;
    }
    if let Some(erste) = text.find('$') {
        if text[erste + 1..].find('$').is_some_and(|n| n > 0) {
            return true;
        }
    }
    text.chars().any(|c| {
        matches!(
            c,
            '=' | '^'
                | '+'
                | '*'
                | '∫'
                | '∑'
                | '∏'
                | '√'
                | '∂'
                | '∇'
                | '∞'
                | '≈'
                | '≠'
                | '≤'
                | '≥'
                | '⇒'
                | '⇔'
                | '→'
                | '⟨'
                | '⟩'
                | 'ℏ'
                | '²'
                | '³'
                | '·'
                | '×'
                | '±'
                | '∈'
                | '∀'
                | '∃'
                | 'Δ'
                | 'Σ'
                | 'Π'
                | 'Φ'
                | 'Ψ'
                | 'Ω'
                | 'α'
                | 'β'
                | 'γ'
                | 'δ'
                | 'ε'
                | 'λ'
                | 'μ'
                | 'ν'
                | 'π'
                | 'ρ'
                | 'σ'
                | 'τ'
                | 'φ'
                | 'χ'
                | 'ψ'
                | 'ω'
        )
    }) || text.contains("d/d")
        || text.contains("'(x)")
}

fn ist_schwer(text: &str, norm: &str, woerter: &[&str], formel: bool, fragen: usize) -> bool {
    if woerter.len() >= 45 || text.chars().count() >= 300 || fragen >= 3 {
        return true;
    }
    if woerter.len() >= 25 && (formel || fragen >= 2) {
        return true;
    }
    if hat_mehrteilige_aufgabe(text, norm) {
        return true;
    }
    const STICHWORTE: &[&str] = &[
        "beweis",
        "herleit",
        "induktion",
        "widerleg",
        "rechenweg",
        "fehler",
        "verrechnet",
        "prüf",
        "pruef",
        "überprüf",
        "ueberpruef",
        "kontrollier",
        "korrigier",
        "nachrechn",
        "vorrechn",
        "klausur",
        "altklausur",
        "altprüfung",
        "altpruefung",
        "probeprüfung",
        "probepruefung",
        "prüfungsaufgabe",
        "pruefungsaufgabe",
        "testat",
        "mehrteilig",
        "teilaufgabe",
        "proof",
        "prove",
        "derive",
        "derivation",
        "exam",
    ];
    let gepaddet = format!(" {norm} ");
    if STICHWORTE.iter().any(|s| norm.contains(s)) {
        return true;
    }
    const PHRASEN: &[&str] = &[
        " zeig dass ",
        " zeige dass ",
        " zeigen sie dass ",
        " leite ",
        " leit ",
        " stimmt mein ",
        " stimmt meine ",
        " stimmt dieser ",
        " stimmt diese ",
        " stimmt die rechnung ",
        " stimmt der ansatz ",
        " wo liegt mein ",
    ];
    if PHRASEN.iter().any(|p| gepaddet.contains(p)) {
        return true;
    }
    false
}

fn hat_mehrteilige_aufgabe(text: &str, norm: &str) -> bool {
    let gepaddet = format!(" {norm} ");
    if gepaddet.contains(" teil a ") && gepaddet.contains(" teil b ") {
        return true;
    }
    let hat_standalone = |roh: &str, ziel: &[&str]| -> bool {
        roh.split_whitespace().any(|t| {
            let t = t.trim_start_matches([':', ';', ',', '–', '-']);
            ziel.contains(&t)
        })
    };
    let buchstaben = (hat_standalone(text, &["(a)", "a)"]) && hat_standalone(text, &["(b)", "b)"]))
        || (hat_standalone(text, &["(i)", "i)"]) && hat_standalone(text, &["(ii)", "ii)"]));
    let nummern = (hat_standalone(text, &["1.", "1)"]) && hat_standalone(text, &["2.", "2)"]))
        || (hat_standalone(text, &["(1)"]) && hat_standalone(text, &["(2)"]));
    buchstaben || nummern
}

fn ist_einfache_bestaetigung(norm: &str, woerter: &[&str]) -> bool {
    if woerter.is_empty() || woerter.len() > 5 {
        return false;
    }
    const PHRASEN: &[&str] = &[
        "ja",
        "nein",
        "jo",
        "jup",
        "nope",
        "ok",
        "okay",
        "okey",
        "oki",
        "gut",
        "sehr gut",
        "super",
        "top",
        "prima",
        "toll",
        "alles klar",
        "klar",
        "verstanden",
        "versteh ich",
        "hab ich",
        "hab ich verstanden",
        "passt",
        "passt so",
        "stimmt",
        "stimmt danke",
        "genau",
        "richtig",
        "alles gut",
        "danke",
        "danke dir",
        "vielen dank",
        "merci",
        "weiter",
        "weiter bitte",
        "mach weiter",
        "geh weiter",
        "nächste",
        "nächster",
        "nächstes",
        "nächste seite",
        "nächste folie",
        "nächste frage",
        "nächste aufgabe",
        "vorherige",
        "vorherige seite",
        "vorherige folie",
        "nochmal",
        "noch einmal",
        "nochmal bitte",
        "wiederholen",
        "wiederhole",
        "stop",
        "stopp",
        "pause",
        "abbrechen",
        "abbruch",
        "zurück",
        "fertig",
        "erledigt",
        "los",
        "los gehts",
        "los geht s",
        "anfangen",
        "start",
        "schließen",
        "schliessen",
        "zumachen",
        "später",
        "überspringen",
        "überspring",
        "skip",
        "next",
        "continue",
        "yes",
        "no",
        "thanks",
        "thank you",
        "done",
        "got it",
        "rede weniger",
        "red weniger",
        "rede mehr",
        "red mehr",
        "kürzer",
        "kürzer bitte",
        "bitte kürzer",
        "fass dich kürzer",
        "sei kürzer",
    ];
    if PHRASEN.contains(&norm) {
        return true;
    }
    const FUELLER: &[&str] = &[
        "ja", "nein", "ok", "okay", "okey", "gut", "super", "klar", "alles", "passt", "stimmt",
        "genau", "richtig", "danke", "vielen", "dir", "bitte", "weiter", "mach", "geh", "mal",
        "jetzt", "dann", "so", "schon", "fertig", "los", "nochmal", "stop", "stopp", "pause",
        "zurück", "skip", "next", "yes", "no", "thanks", "done",
    ];
    woerter.len() <= 4 && woerter.iter().all(|w| FUELLER.contains(w))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_short_confirmations_and_ui_controls_as_low() {
        for eingabe in [
            "",
            "   ",
            "ok",
            "OK!",
            "ja",
            "nein",
            "Weiter",
            "weiter?",
            "mach mal weiter bitte",
            "alles klar, danke!",
            "Stimmt, danke",
            "nächste Seite",
            "vorherige Folie",
            "nochmal bitte",
            "Stopp",
            "fertig",
            "skip",
            "rede weniger",
            "Öffne das Skriptum.",
            "Zeig mir die Tafel",
            "Mach das PDF auf",
            "Such Blatt 3",
            "Geh zu Seite 12",
            "Öffne Kapitel 1.5",
        ] {
            assert_eq!(klassifiziere_aufwand(eingabe), Aufwand::Low, "{eingabe:?}");
        }
    }

    #[test]
    fn classifies_normal_questions_and_short_formulas_as_medium() {
        for eingabe in [
            "Warum?",
            "Wie geht das?",
            "Erklär mir die Maxwell-Gleichungen.",
            "Was ist Beugung am Spalt?",
            "Zeig den nächsten Schritt",
            "Ja, warum?",
            "Ok, erklär mir das",
            "Stimmt das?",
            "Warum ∫ e^x dx = e^x?",
            "F = ma?",
            "E=mc²?",
            "$a^2 + b^2 = c^2$?",
            "\\frac{d}{dx} x^2?",
            "Was bedeutet |ψ⟩?",
            "Warum ℏω/2?",
        ] {
            assert_eq!(
                klassifiziere_aufwand(eingabe),
                Aufwand::Medium,
                "{eingabe:?}"
            );
        }
        // Empty input with an attached image must never be classified as low.
        assert_eq!(klassifiziere_zug("", true), Aufwand::Medium);
    }

    #[test]
    fn classifies_proofs_error_checks_exams_and_multipart_as_high() {
        for eingabe in [
            "Beweis?",
            "Beweise den Satz von Gauß.",
            "Leite die Schrödinger-Gleichung her.",
            "Herleitung der Wellenlänge",
            "Zeig, dass f stetig ist.",
            "Vollständige Induktion über n.",
            "Wo liegt mein Fehler in a+b=c?",
            "Stimmt mein Rechenweg?",
            "Prüfe meine Rechnung",
            "Überprüf das Ergebnis",
            "Kontrolliere den Schritt",
            "Korrigiere meinen Ansatz",
            "Prüfungsaufgabe: Harmonischer Oszillator",
            "Klausuraufgabe zur Thermodynamik",
            "Altklausur 2024 Aufgabe 3",
            "a) Berechne E. b) Berechne B.",
            "(a) Finde x (b) Finde y",
            "1. Bestimme die Matrix.\n2. Finde die Eigenwerte.",
            "Teil A: Bestimme das Feld. Teil B: Berechne den Fluss.",
            "Warum ist A? Wie folgt B? Und was bedeutet C?",
        ] {
            assert_eq!(klassifiziere_aufwand(eingabe), Aufwand::High, "{eingabe:?}");
        }
        let lang = "Erklär mir bitte ganz genau die Wechselwirkung zwischen elektrischen und magnetischen Feldern im Vakuum und wie daraus ebene elektromagnetische Wellen entstehen, inklusive der Rolle der Dielektrizitätskonstante, der Permeabilität, des Poynting-Vektors sowie der Polarisationsrichtungen in einem isotropen linearen Medium ohne freie Ladungen und Ströme.";
        assert_eq!(klassifiziere_aufwand(lang), Aufwand::High);
    }

    #[test]
    fn splits_dynamic_view_off_the_stable_cache_prefix() {
        assert_eq!(
            teile_cache_prefix("Fester System-Prompt"),
            ("Fester System-Prompt", None)
        );
        let s1 = format!("Fester System-Prompt{ANSICHT_KOPF}Brett A, Schritt 1");
        let s2 = format!("Fester System-Prompt{ANSICHT_KOPF}Brett A, Schritt 5");
        let (p1, d1) = teile_cache_prefix(&s1);
        let (p2, d2) = teile_cache_prefix(&s2);
        assert_eq!(p1, "Fester System-Prompt");
        assert_eq!(p1, p2);
        let d1 = d1.unwrap();
        let d2 = d2.unwrap();
        assert!(d1.contains("Brett A, Schritt 1") && d1.contains("<daten art=\"ansicht\">"));
        assert!(d2.contains("Brett A, Schritt 5") && d2.contains("<daten art=\"ansicht\">"));
        // Already-wrapped datenblock is not double-wrapped.
        let s3 = format!(
            "Fester System-Prompt{ANSICHT_KOPF}{}",
            datenblock("ansicht", "Seite 3")
        );
        let (p3, d3) = teile_cache_prefix(&s3);
        assert_eq!(p3, p1);
        let d3 = d3.unwrap();
        assert_eq!(d3.matches("<daten art=\"ansicht\">").count(), 1);
    }
}
