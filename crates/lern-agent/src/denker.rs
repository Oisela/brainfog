//! On-demand second-opinion tool (`denker_fragen`) for hard derivations, error checks, and
//! pedagogical doubts (0.9, TE2487).
//!
//! Enforces strict cost and recursion guards:
//! - max. 1 call per turn ([`MAX_DENKER_AUFRUFE_PRO_ZUG`]),
//! - no nested tool calls (`werkzeuge` empty, `wahl: Wahl::Keine`, response calls ignored),
//! - re-entrancy guard via [`DenkerWache`],
//! - clean non-error fallback when no distinct stronger model is configured.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use lern_core::dialog::{Bitte, Ergebnis, Nachricht, Stop, Wahl, WerkzeugDef};
use lern_core::{Id, Vault};
use lern_ki_http::{bezahlt_mit_aufwand, budget_stopp, Anbieter, HttpFehler};
use serde_json::{json, Value};

use crate::{repariere, Modelle};

pub const DENKER_WERKZEUG: &str = "denker_fragen";
/// `zweck` in `ausgaben/` for second-opinion calls.
pub const DENKER_ZWECK: &str = "agent_denker";
/// Effort sent to the thinker model.
pub const DENKER_AUFWAND: &str = "high";
pub const MAX_DENKER_AUFRUFE_PRO_ZUG: usize = 1;
pub const DENKER_MAX_EINGABE_ZEICHEN: usize = 4000;

pub const DENKER_SYSTEM: &str =
    "Du bist der fachliche und didaktische Zweitmeinungs-Prüfer eines Physik-Tutors. \
Prüfe die Problemstellung streng auf Rechen-, Vorzeichen-, Einheiten- und Denkfehler sowie auf \
den didaktisch klarsten nächsten Schritt. Antworte kurz, präzise und direkt verwertbar auf \
Deutsch (ohne Floskeln). Du darfst keine Werkzeuge aufrufen.";

pub const DENKER_KEIN_MODELL: &str =
    "Kein separates Denker-Modell eingerichtet. Löse die Frage direkt mit dem aktuellen Modell und \
kennzeichne eventuelle Unsicherheit offen.";
pub const DENKER_LIMIT_ERREICHT: &str =
    "Das Denker-Modell wurde in diesem Zug bereits einmal gefragt (Limit: 1 Aufruf pro Zug).";
pub const DENKER_REKURSION_BLOCKIERT: &str =
    "Verschachtelter Aufruf von denker_fragen blockiert: Das Denker-Modell darf keine Werkzeuge aufrufen.";
pub const DENKER_LEERE_FRAGE: &str =
    "Die Problemstellung für denker_fragen muss ein nicht-leerer Text sein.";
const DENKER_LEERE_ANTWORT: &str = "Das Denker-Modell hat keine Rückmeldung geliefert.";

/// Stable error codes and localized messages for second-opinion thinker failures.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DenkerFehler {
    #[error("{DENKER_KEIN_MODELL}")]
    KeinModell,
    #[error("{DENKER_LIMIT_ERREICHT}")]
    LimitErreicht,
    #[error("{DENKER_REKURSION_BLOCKIERT}")]
    RekursionBlockiert,
    #[error("{DENKER_LEERE_FRAGE}")]
    LeereFrage,
    #[error("{DENKER_LEERE_ANTWORT}")]
    LeereAntwort,
    #[error("Denker-Modell nicht erreichbar: {0}")]
    NichtErreichbar(String),
}

impl DenkerFehler {
    pub fn code(&self) -> &'static str {
        match self {
            DenkerFehler::KeinModell => "DENKER_KEIN_MODELL",
            DenkerFehler::LimitErreicht => "DENKER_LIMIT_ERREICHT",
            DenkerFehler::RekursionBlockiert => "DENKER_REKURSION_BLOCKIERT",
            DenkerFehler::LeereFrage => "DENKER_LEERE_FRAGE",
            DenkerFehler::LeereAntwort => "DENKER_LEERE_ANTWORT",
            DenkerFehler::NichtErreichbar(_) => "DENKER_NICHT_ERREICHBAR",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if !crate::ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            DenkerFehler::KeinModell => {
                "No separate thinker model configured. Solve the question directly with the current model and note any uncertainty openly.".into()
            }
            DenkerFehler::LimitErreicht => {
                "The thinker model was already consulted once in this turn (limit: 1 call per turn).".into()
            }
            DenkerFehler::RekursionBlockiert => {
                "Nested call to denker_fragen blocked: the thinker model must not call tools.".into()
            }
            DenkerFehler::LeereFrage => {
                "The problem statement for denker_fragen must be a non-empty text.".into()
            }
            DenkerFehler::LeereAntwort => "The thinker model returned no response.".into(),
            DenkerFehler::NichtErreichbar(detail) => format!("Thinker model unreachable: {detail}"),
        }
    }
}

/// Tool definition advertised only when a distinct stronger model is available.
pub fn denker_werkzeug_def() -> WerkzeugDef {
    WerkzeugDef {
        name: DENKER_WERKZEUG.into(),
        beschreibung:
            "Nur rufen, wenn wirklich eine schwere Physik-Herleitung, heikle Rechenprüfung oder \
didaktische Zweifelsfrage vorliegt — nie bei normalen Erklärungen, Navigation oder einfachen \
Rückfragen. Höchstens 1 Aufruf pro Zug. Liefert eine kurze Zweitmeinung vom stärkeren \
Denker-Modell ohne weitere Werkzeugaufrufe."
                .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "problemstellung": {
                    "type": "string",
                    "description": "Kompakte Problemstellung, Rechenweg oder Zweifelsfrage (inkl. relevanter Formeln)."
                },
                "kontext": {
                    "type": "string",
                    "description": "Optionaler knapper Kontext aus der Aufgabe oder dem bisherigen Verlauf."
                }
            },
            "required": ["problemstellung"],
            "additionalProperties": false
        }),
    }
}

/// Picks the configured strong model only when it differs from `aktives_modell`.
pub fn denker_modell_fuer<'a>(modelle: &'a Modelle, aktives_modell: &str) -> Option<&'a str> {
    let stark = modelle
        .stark
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())?;
    (stark != aktives_modell.trim()).then_some(stark)
}

/// Per-turn guard enforcing no re-entrancy and at most [`MAX_DENKER_AUFRUFE_PRO_ZUG`] calls.
#[derive(Debug, Default)]
pub struct DenkerWache {
    genutzt: AtomicUsize,
    aktiv: AtomicBool,
}

struct LaufWache<'a> {
    wache: &'a DenkerWache,
}

impl Drop for LaufWache<'_> {
    fn drop(&mut self) {
        self.wache.aktiv.store(false, Ordering::SeqCst);
    }
}

fn kuerze(text: &str, max_zeichen: usize) -> &str {
    match text.char_indices().nth(max_zeichen) {
        Some((byte_idx, _)) => &text[..byte_idx],
        None => text,
    }
}

fn baue_frage(eingabe: &Value) -> Option<String> {
    let repariert = repariere(eingabe, &denker_werkzeug_def().schema)?;
    let problem = repariert
        .get("problemstellung")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let problem = kuerze(problem, DENKER_MAX_EINGABE_ZEICHEN);
    let kontext = repariert
        .get("kontext")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let mut prompt = format!("Problemstellung:\n{problem}");
    if let Some(k) = kontext {
        let rest = DENKER_MAX_EINGABE_ZEICHEN.saturating_sub(problem.chars().count());
        if rest > 0 {
            prompt.push_str("\n\nKontext:\n");
            prompt.push_str(kuerze(k, rest));
        }
    }
    Some(prompt)
}

/// Executes one guarded `denker_fragen` call against the stronger model with zero tools.
/// Returns `(tool_result, cost_usd)`.
#[allow(clippy::too_many_arguments)]
pub async fn frage_denker<A, F>(
    vault: &Vault,
    sitzung: Option<Id>,
    prompt_version: u32,
    eingabe: &Value,
    denker_modell: Option<&str>,
    wache: &DenkerWache,
    anbieter_bau: &mut Option<F>,
    warnungen: &mut Vec<String>,
) -> (Ergebnis, f64)
where
    A: Anbieter,
    F: FnOnce(&str) -> std::result::Result<A, HttpFehler>,
{
    if wache
        .aktiv
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return (Ergebnis::nein(DENKER_REKURSION_BLOCKIERT), 0.0);
    }
    let _lauf = LaufWache { wache };

    if wache.genutzt.load(Ordering::SeqCst) >= MAX_DENKER_AUFRUFE_PRO_ZUG {
        return (Ergebnis::nein(DENKER_LIMIT_ERREICHT), 0.0);
    }
    let Some(modell) = denker_modell.map(str::trim).filter(|m| !m.is_empty()) else {
        return (Ergebnis::gut(DENKER_KEIN_MODELL), 0.0);
    };
    if anbieter_bau.is_none() {
        return (Ergebnis::gut(DENKER_KEIN_MODELL), 0.0);
    }
    let Some(frage) = baue_frage(eingabe) else {
        return (Ergebnis::nein(DENKER_LEERE_FRAGE), 0.0);
    };
    if wache.genutzt.fetch_add(1, Ordering::SeqCst) >= MAX_DENKER_AUFRUFE_PRO_ZUG {
        return (Ergebnis::nein(DENKER_LIMIT_ERREICHT), 0.0);
    }
    let Some(bau) = anbieter_bau.take() else {
        return (Ergebnis::gut(DENKER_KEIN_MODELL), 0.0);
    };

    let anbieter = match bau(modell) {
        Ok(a) => a,
        Err(e) => {
            return (
                Ergebnis::nein(format!("Denker-Modell nicht erreichbar: {e}")),
                0.0,
            )
        }
    };
    let bitte = Bitte {
        system: DENKER_SYSTEM.to_string(),
        nachrichten: vec![Nachricht::nutzer(&frage)],
        werkzeuge: Vec::new(),
        wahl: Wahl::Keine,
    };
    // Internal second opinion: never stream raw thinker text into the learner's UI.
    let mut verwerfe = |_: &str| {};
    let antwort = bezahlt_mit_aufwand(
        &anbieter,
        vault,
        DENKER_ZWECK,
        prompt_version,
        sitzung,
        &bitte,
        Some(DENKER_AUFWAND),
        &mut verwerfe,
        warnungen,
    )
    .await;
    match antwort {
        Ok((z, kosten)) => {
            let text = z.text.trim();
            if z.stop == Stop::Werkzeug || !z.aufrufe.is_empty() {
                let ergebnis = if text.is_empty() {
                    Ergebnis::nein(DENKER_REKURSION_BLOCKIERT)
                } else {
                    Ergebnis::gut(format!(
                        "{text}\n\n(Hinweis: Verschachtelte Werkzeugaufrufe des Denker-Modells wurden ignoriert.)"
                    ))
                };
                (ergebnis, kosten)
            } else if text.is_empty() {
                (Ergebnis::gut(DENKER_LEERE_ANTWORT), kosten)
            } else {
                (Ergebnis::gut(text), kosten)
            }
        }
        Err(e) => (
            Ergebnis::nein(format!(
                "Denker-Modell nicht erreichbar: {}",
                budget_stopp(e)
            )),
            0.0,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_thinker_only_when_distinct_from_active_model() {
        let paar = Modelle {
            stark: Some("gemini-4-neon".into()),
            guenstig: Some("gemini-helium".into()),
            ..Modelle::default()
        };
        assert_eq!(
            denker_modell_fuer(&paar, "gemini-helium"),
            Some("gemini-4-neon")
        );
        assert_eq!(denker_modell_fuer(&paar, "gemini-4-neon"), None);
        assert_eq!(
            denker_modell_fuer(&Modelle::default(), "gemini-helium"),
            None
        );
        let leer = Modelle {
            stark: Some("   ".into()),
            ..Modelle::default()
        };
        assert_eq!(denker_modell_fuer(&leer, "gemini-helium"), None);
    }

    #[test]
    fn validates_and_truncates_problem_on_utf8_boundaries() {
        assert!(baue_frage(&json!({"problemstellung": "  "})).is_none());
        assert!(baue_frage(&json!([1, 2])).is_none());
        let lang = "ä".repeat(DENKER_MAX_EINGABE_ZEICHEN + 50);
        let prompt = baue_frage(&json!({"problemstellung": lang, "kontext": "x"})).unwrap();
        assert!(prompt.starts_with("Problemstellung:\n"));
        assert!(!prompt.contains("Kontext:"));
        assert_eq!(
            prompt
                .strip_prefix("Problemstellung:\n")
                .unwrap()
                .chars()
                .count(),
            DENKER_MAX_EINGABE_ZEICHEN
        );
    }

    #[test]
    fn tool_prompt_stays_short_and_scoped_to_hard_questions() {
        let def = denker_werkzeug_def();
        assert_eq!(def.name, DENKER_WERKZEUG);
        assert!(def.beschreibung.contains("schwere"));
        assert!(def.beschreibung.contains("Höchstens 1"));
    }

    #[tokio::test]
    async fn empty_problem_does_not_burn_the_single_turn_quota() {
        struct Unbenutzt;
        impl Anbieter for Unbenutzt {
            fn modell_name(&self) -> &str {
                "claude-opus-5-5"
            }
            fn antwort_grenze(&self) -> u32 {
                512
            }
            fn schaetze_bitte(&self, _: &Bitte) -> u64 {
                10
            }
            async fn sende_bitte(
                &self,
                _: &Bitte,
                _: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                Ok(lern_core::dialog::Zug {
                    text: "Zweitmeinung.".into(),
                    aufrufe: Vec::new(),
                    stop: Stop::Ende,
                    verbrauch: lern_core::ki::Verbrauch::default(),
                    modell: "claude-opus-5-5".into(),
                    roh: None,
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let wache = DenkerWache::default();
        let mut warnungen = Vec::new();
        let mut bau = Some(|_: &str| Ok(Unbenutzt));
        let (leer, k1) = frage_denker(
            &v,
            Some(Id::new()),
            1,
            &json!({"problemstellung": ""}),
            Some("claude-opus-5-5"),
            &wache,
            &mut bau,
            &mut warnungen,
        )
        .await;
        assert!(leer.fehler && leer.text == DENKER_LEERE_FRAGE);
        assert_eq!(k1, 0.0);
        assert!(bau.is_some(), "invalid args must not consume the provider");

        let (ok, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Vorzeichen prüfen"}),
            Some("claude-opus-5-5"),
            &wache,
            &mut bau,
            &mut warnungen,
        )
        .await;
        assert!(!ok.fehler && ok.text == "Zweitmeinung.");
    }

    #[tokio::test]
    async fn enforces_limit_reentrancy_guard_and_no_model_fallback() {
        struct EchoAnbieter {
            text: &'static str,
            stop: Stop,
            mit_aufruf: bool,
        }
        impl Anbieter for EchoAnbieter {
            fn modell_name(&self) -> &str {
                "claude-opus-5-5"
            }
            fn antwort_grenze(&self) -> u32 {
                512
            }
            fn schaetze_bitte(&self, _: &Bitte) -> u64 {
                10
            }
            async fn sende_bitte(
                &self,
                bitte: &Bitte,
                _: &mut (dyn FnMut(&str) + Send),
            ) -> std::result::Result<lern_core::dialog::Zug, HttpFehler> {
                // Thinker must never receive tools.
                assert!(bitte.werkzeuge.is_empty());
                assert_eq!(bitte.wahl, Wahl::Keine);
                let aufrufe = if self.mit_aufruf {
                    vec![lern_core::dialog::WerkzeugAufruf {
                        id: "call-1".into(),
                        name: DENKER_WERKZEUG.into(),
                        eingabe: json!({"problemstellung": "rekursiv"}),
                    }]
                } else {
                    Vec::new()
                };
                Ok(lern_core::dialog::Zug {
                    text: self.text.into(),
                    aufrufe,
                    stop: self.stop.clone(),
                    verbrauch: lern_core::ki::Verbrauch::default(),
                    modell: "claude-opus-5-5".into(),
                    roh: None,
                })
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let mut warnungen = Vec::new();

        // 1. Missing model -> clean non-error fallback.
        let wache_frei = DenkerWache::default();
        let mut bau_frei = Some(|_: &str| {
            Ok(EchoAnbieter {
                text: "ok",
                stop: Stop::Ende,
                mit_aufruf: false,
            })
        });
        let (kein_modell, k) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Prüfe das"}),
            None,
            &wache_frei,
            &mut bau_frei,
            &mut warnungen,
        )
        .await;
        assert!(!kein_modell.fehler && kein_modell.text == DENKER_KEIN_MODELL);
        assert_eq!(k, 0.0);

        // 2. Re-entrancy guard blocks when aktiv == true.
        let wache_aktiv = DenkerWache::default();
        wache_aktiv.aktiv.store(true, Ordering::SeqCst);
        let (rek, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Prüfe das"}),
            Some("claude-opus-5-5"),
            &wache_aktiv,
            &mut bau_frei,
            &mut warnungen,
        )
        .await;
        assert!(rek.fehler && rek.text == DENKER_REKURSION_BLOCKIERT);

        // 3. Second call in the same turn hits the 1-call limit.
        let (erster, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Erste Frage"}),
            Some("claude-opus-5-5"),
            &wache_frei,
            &mut bau_frei,
            &mut warnungen,
        )
        .await;
        assert!(!erster.fehler);
        let mut bau_zwei = Some(|_: &str| {
            Ok(EchoAnbieter {
                text: "nie",
                stop: Stop::Ende,
                mit_aufruf: false,
            })
        });
        let (zweiter, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Zweite Frage"}),
            Some("claude-opus-5-5"),
            &wache_frei,
            &mut bau_zwei,
            &mut warnungen,
        )
        .await;
        assert!(zweiter.fehler && zweiter.text == DENKER_LIMIT_ERREICHT);

        // 4. Nested tool call without text is blocked as error; with text returns text + note.
        let wache_tool_leer = DenkerWache::default();
        let mut bau_tool_leer = Some(|_: &str| {
            Ok(EchoAnbieter {
                text: "   ",
                stop: Stop::Werkzeug,
                mit_aufruf: true,
            })
        });
        let (res_leer, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Frage"}),
            Some("claude-opus-5-5"),
            &wache_tool_leer,
            &mut bau_tool_leer,
            &mut warnungen,
        )
        .await;
        assert!(res_leer.fehler && res_leer.text == DENKER_REKURSION_BLOCKIERT);

        let wache_tool_text = DenkerWache::default();
        let mut bau_tool_text = Some(|_: &str| {
            Ok(EchoAnbieter {
                text: "Vorzeichen umdrehen.",
                stop: Stop::Werkzeug,
                mit_aufruf: true,
            })
        });
        let (res_text, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Frage"}),
            Some("claude-opus-5-5"),
            &wache_tool_text,
            &mut bau_tool_text,
            &mut warnungen,
        )
        .await;
        assert!(!res_text.fehler);
        assert!(res_text.text.contains("Vorzeichen umdrehen."));
        assert!(res_text.text.contains("ignoriert"));

        // 5. Empty text with Stop::Ende returns DENKER_LEERE_ANTWORT.
        let wache_leer = DenkerWache::default();
        let mut bau_leer = Some(|_: &str| {
            Ok(EchoAnbieter {
                text: "   ",
                stop: Stop::Ende,
                mit_aufruf: false,
            })
        });
        let (res_empty, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Frage"}),
            Some("claude-opus-5-5"),
            &wache_leer,
            &mut bau_leer,
            &mut warnungen,
        )
        .await;
        assert!(!res_empty.fehler && res_empty.text == DENKER_LEERE_ANTWORT);

        // 6. Provider construction failure returns clean error result.
        let wache_err = DenkerWache::default();
        let mut bau_err = Some(|_: &str| -> std::result::Result<EchoAnbieter, HttpFehler> {
            Err(HttpFehler::Unberechtigt)
        });
        let (res_err, _) = frage_denker(
            &v,
            None,
            1,
            &json!({"problemstellung": "Frage"}),
            Some("claude-opus-5-5"),
            &wache_err,
            &mut bau_err,
            &mut warnungen,
        )
        .await;
        assert!(res_err.fehler && res_err.text.contains("Denker-Modell nicht erreichbar"));
    }

    #[test]
    fn denker_error_codes_and_localized_messages() {
        let faelle = [
            DenkerFehler::KeinModell,
            DenkerFehler::LimitErreicht,
            DenkerFehler::RekursionBlockiert,
            DenkerFehler::LeereFrage,
            DenkerFehler::LeereAntwort,
            DenkerFehler::NichtErreichbar("timeout".into()),
        ];
        let mut codes = std::collections::BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(DenkerFehler::LimitErreicht.code(), "DENKER_LIMIT_ERREICHT");
    }
}
