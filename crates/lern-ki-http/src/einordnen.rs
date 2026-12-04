//! "Ordner einordnen lassen" through the model. The core decides what the model sees and checks
//! what comes back (`lern_core::einordnen`); nothing reaches the memory here, only the user's
//! confirmation of each file does.

use lern_core::einordnen::{self, Auftrag, EinordnenVorschlag};
use lern_core::ki::{self, OhneLektion};
use lern_core::Vault;
use serde::Serialize;
use serde_json::json;

use crate::{aufruf, Anfrage, StopGrund, Transport, TutorFehler};

/// `max_tokens` of the call: one short line per file of [`einordnen::MAX_DATEIEN`].
pub const EINORDNEN_MAX_TOKENS: u32 = 16_000;

/// The checked proposals of one folder.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Eingeordnet {
    pub vorschlaege: Vec<EinordnenVorschlag>,
    /// Files of the folder left for the next turn.
    pub mehr: usize,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
}

pub fn einordnen_anfrage(auftrag: &Auftrag) -> Anfrage {
    Anfrage {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        messages: vec![json!({
            "role": "user",
            "content": "Ordne jetzt die Dateien ein und gib die Vorschläge mit dem Werkzeug ab.",
        })],
        tools: Some(einordnen::werkzeug()),
        tool_choice: Some(json!({"type": "auto", "disable_parallel_tool_use": true})),
    }
}

/// One call, only on a click: budget → request → the tool input through the core. A call that
/// brings nothing usable is paid all the same and says so.
pub async fn einordnen_vorschlagen<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Eingeordnet, TutorFehler> {
    ki::geraet(vault)?;
    let anfrage = einordnen_anfrage(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = aufruf(
        transport,
        vault,
        &mut OhneLektion::default(),
        "einordnen",
        &auftrag.prompt,
        &anfrage,
        &mut |_: &str| {},
        &mut warnungen,
    )
    .await
    .map_err(crate::gefuehrt::budget_stopp)?;
    let nichts = |meldung: String| TutorFehler::ProbeUngueltig {
        meldung,
        kosten_usd,
    };
    let eingabe = match (&antwort.stop, &antwort.werkzeug) {
        (StopGrund::Refusal, _) => return Err(nichts("Das Modell hat abgelehnt.".into())),
        (StopGrund::MaxTokens, _) => return Err(nichts("Die Antwort wurde zu lang.".into())),
        (_, Some(w)) if w.name == einordnen::WERKZEUG => &w.eingabe,
        _ => return Err(nichts("Das Modell hat keine Vorschläge abgegeben.".into())),
    };
    let vorschlaege = einordnen::annehmen(auftrag, eingabe).map_err(|e| nichts(e.to_string()))?;
    Ok(Eingeordnet {
        vorschlaege,
        mehr: auftrag.mehr,
        kosten_usd,
        warnungen,
    })
}
