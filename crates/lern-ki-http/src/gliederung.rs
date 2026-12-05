//! The outline of a PDF through the model (QE2), only on a click and only where neither bookmarks
//! nor a readable contents exist. The core decides what the model sees and checks what comes back
//! (`lern_core::bretter::plan::gliederung_modell`), which also keeps the outline.

use lern_core::bretter::plan::gliederung_modell::{self as modell, Auftrag};
use lern_core::bretter::plan::LektionGliederung;
use lern_core::ki::{self, OhneLektion};
use lern_core::Vault;
use serde::Serialize;
use serde_json::json;

use crate::{aufruf, Anfrage, StopGrund, Transport, TutorFehler};

/// `max_tokens` of the call: one short line per chapter, up to the core's limit.
pub const GLIEDERUNG_MAX_TOKENS: u32 = 8_000;

/// The kept outline and what the call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Erkannt {
    pub gliederung: LektionGliederung,
    pub kosten_usd: f64,
}

pub fn gliederung_anfrage(auftrag: &Auftrag) -> Anfrage {
    Anfrage {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        messages: vec![json!({
            "role": "user",
            "content": "Gib jetzt die Gliederung mit dem Werkzeug ab.",
        })],
        tools: Some(modell::werkzeug()),
        tool_choice: Some(json!({"type": "auto", "disable_parallel_tool_use": true})),
    }
}

/// One call: budget → request → the tool input through the core. A call that brings nothing
/// usable is paid all the same and says so.
pub async fn gliederung_erkennen<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Erkannt, TutorFehler> {
    ki::geraet(vault)?;
    let anfrage = gliederung_anfrage(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = aufruf(
        transport,
        vault,
        &mut OhneLektion::default(),
        "gliederung",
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
        (_, Some(w)) if w.name == modell::WERKZEUG => &w.eingabe,
        _ => return Err(nichts("Das Modell hat keine Gliederung abgegeben.".into())),
    };
    let gliederung =
        modell::annehmen(vault, auftrag, eingabe).map_err(|e| nichts(e.to_string()))?;
    Ok(Erkannt {
        gliederung,
        kosten_usd,
    })
}
