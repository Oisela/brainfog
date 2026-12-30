//! Shared building blocks of the teaching engine: prompt assembler, dynamic effort classifier,
//! on-demand thinker tool, tile routing, ACE rule pruning, oral exam state machine, model slots,
//! and error localization.
//!
//! The live HTTP turn loop lives solely in `lern-ki-http::frei`.

pub mod ace;
pub mod assembler;
pub mod aufwand;
pub mod denker;
pub mod kacheln;
pub mod muendlich_modus;

pub use assembler::{AktiveRegel, AssemblerErgebnis, ZugKontext, DIDAKTIK_KOPF};
pub use aufwand::{
    ist_fachfrage, klassifiziere_aufwand, klassifiziere_frei, klassifiziere_zug,
    teile_cache_prefix, Aufwand,
};
pub use denker::{
    denker_modell_fuer, denker_werkzeug_def, frage_denker, DenkerWache, DENKER_AUFWAND,
    DENKER_KEIN_MODELL, DENKER_LEERE_FRAGE, DENKER_LIMIT_ERREICHT, DENKER_REKURSION_BLOCKIERT,
    DENKER_WERKZEUG, DENKER_ZWECK, MAX_DENKER_AUFRUFE_PRO_ZUG,
};

use lern_core::ki;
pub use lern_core::korrektur::{bild_anhaenge_pruefen, BildAnhang, Foto, MAX_BILD_ANHAENGE};
use lern_ki_http::{HttpFehler, TutorFehler};
use serde_json::{json, Value};

pub const ORDNER: &str = "sitzungen";

/// Wording is German because the app shows these messages as they are.
#[derive(Debug, thiserror::Error)]
pub enum AgentFehler {
    #[error("Modelle nicht eingerichtet: Für den Platz „{0}“ ist kein Modell gewählt.")]
    NichtEingerichtet(&'static str),
    #[error("Die Eingabe ist leer.")]
    LeereEingabe,
    #[error("In dieser Sitzung läuft schon ein Zug.")]
    LaeuftSchon,
    #[error("Diese Sitzung gibt es nicht.")]
    Unbekannt,
    #[error(transparent)]
    Ki(#[from] ki::KiFehler),
    #[error(transparent)]
    Kern(#[from] lern_core::Error),
    #[error(transparent)]
    Tutor(#[from] TutorFehler),
    #[error(transparent)]
    Http(#[from] HttpFehler),
}

pub type Result<T> = std::result::Result<T, AgentFehler>;

pub(crate) fn ist_englisch(sprache: &str) -> bool {
    sprache.trim().to_ascii_lowercase().starts_with("en")
}

fn http_code(e: &HttpFehler) -> &'static str {
    match e {
        HttpFehler::Unberechtigt => "HTTP_UNBERECHTIGT",
        HttpFehler::Guthaben => "HTTP_GUTHABEN",
        HttpFehler::ModellUnbekannt => "HTTP_MODELL_UNBEKANNT",
        HttpFehler::ZuViele { .. } => "HTTP_ZU_VIELE",
        HttpFehler::Server { .. } => "HTTP_SERVER",
        HttpFehler::Anfrage { .. } => "HTTP_ANFRAGE",
        HttpFehler::KeineVerbindung(_) => "HTTP_KEINE_VERBINDUNG",
        HttpFehler::Netz(_) => "HTTP_NETZ",
        HttpFehler::Stream { .. } => "HTTP_STREAM",
        HttpFehler::Api { .. } => "HTTP_API",
        HttpFehler::Einrichtung(_) => "HTTP_EINRICHTUNG",
        HttpFehler::Motor(_) => "HTTP_MOTOR",
    }
}

fn http_meldung(e: &HttpFehler, sprache: &str) -> String {
    if !ist_englisch(sprache) {
        return e.to_string();
    }
    match e {
        HttpFehler::Unberechtigt => "The API key was rejected.".into(),
        HttpFehler::Guthaben => {
            "Credits or quota for this provider are exhausted. Please check your account.".into()
        }
        HttpFehler::ModellUnbekannt => {
            "The configured model ID was not recognized by the provider. Please check the model ID or choose a preset.".into()
        }
        HttpFehler::ZuViele { .. } => "Too many requests. Please try again later.".into(),
        HttpFehler::Server { status } => {
            format!("The AI service is currently having a problem ({status}).")
        }
        HttpFehler::Anfrage { status, meldung } => {
            format!("The request was rejected ({status}): {meldung}")
        }
        HttpFehler::KeineVerbindung(m) => format!("No connection to the AI service: {m}"),
        HttpFehler::Netz(m) => format!("Network error reaching the AI service: {m}"),
        HttpFehler::Stream { meldung, .. } => format!("The response was interrupted: {meldung}"),
        HttpFehler::Api { typ, meldung, .. } => {
            format!("The AI service reported {typ}: {meldung}")
        }
        HttpFehler::Einrichtung(m) => format!("Could not set up the HTTP client: {m}"),
        HttpFehler::Motor(m) => m.clone(),
    }
}

fn tutor_code(e: &TutorFehler) -> &'static str {
    match e {
        TutorFehler::LeereFrage => "TUTOR_LEERE_FRAGE",
        TutorFehler::Beschaeftigt => "TUTOR_BESCHAEFTIGT",
        TutorFehler::BudgetStopp { .. } => "TUTOR_BUDGET_STOPP",
        TutorFehler::ProbeUngueltig { .. } => "TUTOR_PROBE_UNGUELTIG",
        TutorFehler::Gefuehrt(_) => "TUTOR_GEFUEHRT",
        TutorFehler::Ki(k) => k.code(),
        TutorFehler::Http(h) => http_code(h),
    }
}

fn tutor_meldung(e: &TutorFehler, sprache: &str) -> String {
    match e {
        TutorFehler::Ki(k) => return k.meldung(sprache),
        TutorFehler::Http(h) => return http_meldung(h, sprache),
        _ => {}
    }
    if !ist_englisch(sprache) {
        return e.to_string();
    }
    match e {
        TutorFehler::LeereFrage => "The question is empty.".into(),
        TutorFehler::Beschaeftigt => "The tutor is still replying. One moment.".into(),
        TutorFehler::BudgetStopp { ausgegeben, budget } => format!(
            "Budget stop: ${ausgegeben:.2} of ${budget:.2} spent, the next call no longer fits. \
             The session stays saved and can resume once the budget is raised (Settings › Learning)."
        ),
        TutorFehler::ProbeUngueltig {
            meldung,
            kosten_usd,
        } => format!("{meldung} The call cost ${kosten_usd:.2}."),
        TutorFehler::Gefuehrt(_) => "Guided session error.".into(),
        TutorFehler::Ki(_) | TutorFehler::Http(_) => unreachable!(),
    }
}

impl AgentFehler {
    pub fn code(&self) -> &'static str {
        match self {
            AgentFehler::NichtEingerichtet(_) => "AGENT_NICHT_EINGERICHTET",
            AgentFehler::LeereEingabe => "AGENT_LEERE_EINGABE",
            AgentFehler::LaeuftSchon => "AGENT_LAEUFT_SCHON",
            AgentFehler::Unbekannt => "AGENT_UNBEKANNT",
            AgentFehler::Ki(e) => e.code(),
            AgentFehler::Kern(e) => e.code(),
            AgentFehler::Tutor(e) => tutor_code(e),
            AgentFehler::Http(e) => http_code(e),
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        match self {
            AgentFehler::Ki(e) => return e.meldung(sprache),
            AgentFehler::Kern(e) => return e.meldung(sprache),
            AgentFehler::Tutor(e) => return tutor_meldung(e, sprache),
            AgentFehler::Http(e) => return http_meldung(e, sprache),
            _ => {}
        }
        if !ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            AgentFehler::NichtEingerichtet(platz) => {
                let slot = match *platz {
                    "stark" => "strong",
                    "günstig" => "fast",
                    "Vision" => "vision",
                    andere => andere,
                };
                format!("Models not configured: no model selected for slot \"{slot}\".")
            }
            AgentFehler::LeereEingabe => "The input is empty.".into(),
            AgentFehler::LaeuftSchon => "A turn is already running in this session.".into(),
            AgentFehler::Unbekannt => "This session does not exist.".into(),
            AgentFehler::Ki(_)
            | AgentFehler::Kern(_)
            | AgentFehler::Tutor(_)
            | AgentFehler::Http(_) => unreachable!(),
        }
    }
}

// ---------------------------------------------------------------------------
// Model slots

/// The three model slots (§3.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platz {
    /// Conversation and the practice pipeline.
    Stark,
    /// Background work where possible.
    Guenstig,
    /// Figures and page images.
    Vision,
}

/// Which model sits in which slot. Empty slots stay empty: there is no silent fallback.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Modelle {
    pub stark: Option<String>,
    pub guenstig: Option<String>,
    pub vision: Option<String>,
}

impl Modelle {
    pub fn fuer(&self, platz: Platz) -> Result<&str> {
        let (wahl, name) = match platz {
            Platz::Stark => (&self.stark, "stark"),
            Platz::Guenstig => (&self.guenstig, "günstig"),
            Platz::Vision => (&self.vision, "Vision"),
        };
        wahl.as_deref()
            .filter(|m| !m.trim().is_empty())
            .ok_or(AgentFehler::NichtEingerichtet(name))
    }
}

/// The one place that mends tool arguments (§3.1): an object sent as a string, and a property
/// that the schema wants as object or array but came as JSON text. Anything else that is not an
/// object goes back to the model as an error, so it can try again.
pub(crate) fn repariere(eingabe: &Value, schema: &Value) -> Option<Value> {
    let mut e = match eingabe {
        Value::Null => json!({}),
        Value::String(s) => serde_json::from_str(s).ok()?,
        v => v.clone(),
    };
    let obj = e.as_object_mut()?;
    for (k, v) in obj.iter_mut() {
        let want = schema["properties"][k]["type"].as_str();
        if let (Some(t @ ("object" | "array")), Value::String(s)) = (want, &*v) {
            if let Ok(p) = serde_json::from_str::<Value>(s) {
                if (t == "object" && p.is_object()) || (t == "array" && p.is_array()) {
                    *v = p;
                }
            }
        }
    }
    Some(e)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn an_empty_slot_is_refused_honestly() {
        let m = Modelle {
            stark: Some("claude-opus-5-5".into()),
            vision: Some(" ".into()),
            ..Modelle::default()
        };
        assert_eq!(m.fuer(Platz::Stark).unwrap(), "claude-opus-5-5");
        assert!(matches!(
            m.fuer(Platz::Guenstig),
            Err(AgentFehler::NichtEingerichtet("günstig"))
        ));
        assert!(m.fuer(Platz::Vision).is_err());
    }

    #[test]
    fn arguments_are_mended_in_one_place() {
        let schema = json!({"type": "object", "properties": {
            "punkte": {"type": "array"}, "name": {"type": "string"}}});
        assert_eq!(
            repariere(&json!({"punkte": "[1,2]", "name": "[x]"}), &schema).unwrap(),
            json!({"punkte": [1, 2], "name": "[x]"})
        );
        assert_eq!(
            repariere(&json!("{\"name\": \"a\"}"), &schema).unwrap(),
            json!({"name": "a"})
        );
        assert_eq!(repariere(&Value::Null, &schema).unwrap(), json!({}));
        // Not an array after all: left as it came.
        assert_eq!(
            repariere(&json!({"punkte": "{}"}), &schema).unwrap(),
            json!({"punkte": "{}"})
        );
        assert!(repariere(&json!([1]), &schema).is_none());
        assert!(repariere(&json!("kein json"), &schema).is_none());
    }

    /// Minimal valid 1x1 PNG encoded as standard base64.
    const MINI_PNG_B64: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    #[test]
    fn bild_anhaenge_validates_mime_size_count_and_data_url() {
        let ok = bild_anhaenge_pruefen(&[
            BildAnhang {
                medientyp: Some("image/png".into()),
                daten: format!("data:image/png;base64,{MINI_PNG_B64}"),
            },
            BildAnhang {
                medientyp: None,
                daten: MINI_PNG_B64.into(),
            },
        ])
        .unwrap();
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0].medientyp, "image/png");
        assert_eq!(ok[0].daten, MINI_PNG_B64);
        assert_eq!(ok[1].medientyp, "image/png");

        // Disallowed MIME type is rejected even with valid PNG bytes.
        assert!(bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/gif".into()),
            daten: MINI_PNG_B64.into(),
        }])
        .is_err());

        // Too many images (> MAX_BILD_ANHAENGE) are rejected.
        let zu_viele: Vec<BildAnhang> = (0..=MAX_BILD_ANHAENGE)
            .map(|_| BildAnhang {
                medientyp: Some("image/png".into()),
                daten: MINI_PNG_B64.into(),
            })
            .collect();
        assert!(bild_anhaenge_pruefen(&zu_viele).is_err());

        // Oversized base64 string is rejected before decoding.
        let riesig = "A".repeat(lern_core::bruecke::MAX_BILD / 3 * 4 + 2048);
        assert!(bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/png".into()),
            daten: riesig,
        }])
        .is_err());

        // Non-image bytes are rejected.
        assert!(bild_anhaenge_pruefen(&[BildAnhang {
            medientyp: Some("image/png".into()),
            daten: "aGVsbG8=".into(),
        }])
        .is_err());
    }

    #[test]
    fn agent_error_codes_and_localized_messages() {
        let faelle = vec![
            AgentFehler::NichtEingerichtet("günstig"),
            AgentFehler::LeereEingabe,
            AgentFehler::LaeuftSchon,
            AgentFehler::Unbekannt,
            AgentFehler::Ki(ki::KiFehler::KeinGeraet),
            AgentFehler::Kern(lern_core::Error::EmptyFeedback),
            AgentFehler::Tutor(TutorFehler::Beschaeftigt),
            AgentFehler::Http(HttpFehler::Unberechtigt),
        ];
        let mut codes = BTreeSet::new();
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
        assert_eq!(
            AgentFehler::NichtEingerichtet("günstig").meldung("en"),
            "Models not configured: no model selected for slot \"fast\"."
        );
    }
}
