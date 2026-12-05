//! The AI calls of the writing coach (0.8.30, K4) through the model. What the model sees and what
//! comes back is the core's business (`lern_core::schreiben::aufrufe`); here the bytes move and
//! the money is accounted in `ausgaben/`, through the same [`aufruf`] as every other paid call.
//! Each call is one request with one tool; an answer that does not fit is paid all the same.

use lern_core::ki::{self, OhneLektion};
use lern_core::schreiben::aufrufe::{
    PunkteVorschlag, Rufen, SatzPruefung, Ueberdacht, Ueberdenken, Woerter,
};
use lern_core::schreiben::{Finding, Verdicts};
use lern_core::Vault;
use serde::Serialize;
use serde_json::{json, Value};

use crate::{aufruf, Anfrage, StopGrund, Transport, TutorFehler};

/// `max_tokens` per call: a line per word, a few findings, a whole text's remarks, ten points.
/// The reasoning of the model counts against it too.
pub const SCHREIBEN_WOERTER_MAX_TOKENS: u32 = 4_000;
pub const SCHREIBEN_SATZ_MAX_TOKENS: u32 = 2_000;
pub const SCHREIBEN_UEBERDENKEN_MAX_TOKENS: u32 = 12_000;
pub const SCHREIBEN_PUNKTE_MAX_TOKENS: u32 = 2_000;

/// A checked answer and what the call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Geantwortet<T> {
    pub ergebnis: T,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
}

fn anfrage(r: &Rufen) -> Anfrage {
    Anfrage {
        system: ki::system_text(&r.prompt, &r.kontext),
        messages: vec![json!({"role": "user", "content": r.nachricht})],
        tools: Some(r.werkzeug.clone()),
        // `auto`: Opus and Sonnet refuse a forced tool with a 400.
        tool_choice: Some(json!({"type": "auto", "disable_parallel_tool_use": true})),
    }
}

/// Budget → request → the tool input of the one tool. Costs are logged by [`aufruf`].
async fn runde<T: Transport>(
    transport: &T,
    vault: &Vault,
    r: &Rufen,
) -> Result<(Value, f64, Vec<String>), TutorFehler> {
    ki::geraet(vault)?;
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = aufruf(
        transport,
        vault,
        &mut OhneLektion::default(),
        r.zweck,
        &r.prompt,
        &anfrage(r),
        &mut |_: &str| {},
        &mut warnungen,
    )
    .await
    .map_err(crate::gefuehrt::budget_stopp)?;
    let nichts = |meldung: &str| TutorFehler::ProbeUngueltig {
        meldung: meldung.to_string(),
        kosten_usd,
    };
    match (&antwort.stop, &antwort.werkzeug) {
        (StopGrund::Refusal, _) => Err(nichts("Das Modell hat abgelehnt.")),
        (StopGrund::MaxTokens, _) => Err(nichts("Die Antwort wurde zu lang.")),
        (_, Some(w)) if w.name == r.werkzeug_name => Ok((w.eingabe.clone(), kosten_usd, warnungen)),
        _ => Err(nichts("Das Modell hat nichts abgegeben.")),
    }
}

fn gepruft<T>(
    kosten_usd: f64,
    warnungen: Vec<String>,
    e: lern_core::Result<T>,
) -> Result<Geantwortet<T>, TutorFehler> {
    match e {
        Ok(ergebnis) => Ok(Geantwortet {
            ergebnis,
            kosten_usd,
            warnungen,
        }),
        Err(e) => Err(TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }),
    }
}

/// Unknown words: freed or with their right spelling (`schreiben_woerter`).
pub async fn schreiben_woerter<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &Woerter,
) -> Result<Geantwortet<Verdicts>, TutorFehler> {
    let (eingabe, kosten, warnungen) = runde(transport, vault, &auftrag.rufen).await?;
    gepruft(kosten, warnungen, auftrag.annehmen(&eingabe))
}

/// One finished sentence (`schreiben_satz`).
pub async fn schreiben_satz<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &SatzPruefung,
) -> Result<Geantwortet<Vec<Finding>>, TutorFehler> {
    let (eingabe, kosten, warnungen) = runde(transport, vault, &auftrag.rufen).await?;
    gepruft(kosten, warnungen, auftrag.annehmen(&eingabe))
}

/// „Überdenken“, the whole text on a click (`schreiben_ueberdenken`).
pub async fn schreiben_ueberdenken<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &Ueberdenken,
) -> Result<Geantwortet<Ueberdacht>, TutorFehler> {
    let (eingabe, kosten, warnungen) = runde(transport, vault, &auftrag.rufen).await?;
    gepruft(kosten, warnungen, auftrag.annehmen(&eingabe))
}

/// „Punkte vorschlagen“ from the task text (`schreiben_punkte`).
pub async fn schreiben_punkte<T: Transport>(
    transport: &T,
    vault: &Vault,
    auftrag: &PunkteVorschlag,
) -> Result<Geantwortet<Vec<String>>, TutorFehler> {
    let (eingabe, kosten, warnungen) = runde(transport, vault, &auftrag.rufen).await?;
    gepruft(kosten, warnungen, auftrag.annehmen(&eingabe))
}
