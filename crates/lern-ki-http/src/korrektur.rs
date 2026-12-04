//! A proposal for one part of a mock exam. What the model sees and what comes back into the log
//! is the core's business (`lern_core::korrektur`); here the bytes move and the money is
//! accounted, through the same [`aufruf`] as every other paid call.

use lern_core::ki::{self, OhneLektion};
use lern_core::korrektur::{self, Auftrag, KorrekturVorschlag};
use lern_core::Vault;
use serde::Serialize;
use serde_json::json;

use crate::{aufruf, schaetze_anfrage, Anfrage, StopGrund, Transport, TutorFehler};

/// `max_tokens` of the call. The reasoning of the model counts against it too, and reading
/// handwriting takes some.
pub const KORREKTUR_MAX_TOKENS: u32 = 2048;

/// A finished call: the proposal, nothing else has changed.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KorrekturErgebnis {
    pub vorschlag: KorrekturVorschlag,
    pub kosten_usd: f64,
    /// Problems after the paid call; the proposal is still valid.
    pub warnungen: Vec<String>,
}

/// The one request. `tool_choice` stays `auto`: Opus and Sonnet refuse a forced tool with a 400.
pub fn korrektur_anfrage(auftrag: &Auftrag) -> Anfrage {
    Anfrage {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        messages: vec![json!({"role": "user", "content": korrektur::nachricht(auftrag)})],
        tools: Some(korrektur::werkzeug()),
        tool_choice: Some(json!({"type": "auto", "disable_parallel_tool_use": true})),
    }
}

/// Worst case of the call, shown before the learner decides.
pub fn korrektur_hoechstkosten(auftrag: &Auftrag, modell: &str) -> f64 {
    let tokens = schaetze_anfrage(&korrektur_anfrage(auftrag));
    ki::hoechstkosten_usd(modell, tokens, u64::from(KORREKTUR_MAX_TOKENS))
}

/// One paid call: the answer into the log → budget → request → the tool input through the core.
/// A call that brings nothing usable is paid all the same and says so. There is no second try on
/// its own, and no correction comes out of this: only the learner's confirmation writes one.
pub async fn korrektur_vorschlagen<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<KorrekturErgebnis, TutorFehler> {
    korrektur::antwort_merken(vault, auftrag)?;
    let anfrage = korrektur_anfrage(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = aufruf(
        transport,
        vault,
        &mut OhneLektion::default(),
        "korrektur",
        &auftrag.prompt,
        &anfrage,
        &mut |_: &str| {},
        &mut warnungen,
    )
    .await
    .map_err(crate::gefuehrt::budget_stopp)?;

    let nichts = |meldung: &str| TutorFehler::ProbeUngueltig {
        meldung: meldung.to_string(),
        kosten_usd,
    };
    let eingabe = match (&antwort.stop, &antwort.werkzeug) {
        (StopGrund::Refusal, _) => return Err(nichts("Das Modell hat die Korrektur abgelehnt.")),
        (StopGrund::MaxTokens, _) => {
            return Err(nichts("Die Antwort wurde zu lang und brach ab."));
        }
        (StopGrund::ToolUse, Some(w)) if w.name == korrektur::WERKZEUG => &w.eingabe,
        _ => return Err(nichts("Das Modell hat keinen Vorschlag abgegeben.")),
    };
    let vorschlag = korrektur::annehmen(vault, auftrag, eingabe, &antwort.modell).map_err(|e| {
        TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }
    })?;
    Ok(KorrekturErgebnis {
        vorschlag,
        kosten_usd,
        warnungen,
    })
}
