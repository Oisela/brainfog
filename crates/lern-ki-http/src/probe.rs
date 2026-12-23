//! Writing a generated exam through the model. The core decides what the model sees and what
//! comes back into the vault (`lern_core::kiprobe`); here the bytes move and the money is
//! accounted, through the same [`aufruf`] as every other paid call.

use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::ki;
use lern_core::kiprobe::{self, Angelegt, Auftrag};
use lern_core::Vault;
use serde::Serialize;
use serde_json::{json, Value};

use crate::anbieter::{bezahlt, werkzeuge_aus, Anbieter};
use crate::{Anfrage, TutorFehler};

/// `max_tokens` of the call. A whole exam with solutions arrives as one tool input, and the
/// reasoning of the model counts against it too.
pub const PROBE_MAX_TOKENS: u32 = 16_000;

/// A finished generated exam.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProbeErzeugt {
    #[serde(flatten)]
    pub angelegt: Angelegt,
    pub kosten_usd: f64,
    /// Problems after the paid call; the exam is still there.
    pub warnungen: Vec<String>,
}

/// The one request of a generated exam. `tool_choice` stays `auto`: Opus and Sonnet refuse a
/// forced tool with a 400, so a model that does not call the tool is a case of its own below.
pub fn probe_anfrage(auftrag: &Auftrag) -> Anfrage {
    Anfrage {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        messages: vec![json!({
            "role": "user",
            "content": "Schreib jetzt die Probeprüfung nach dem Plan und gib sie mit dem Werkzeug ab.",
        })],
        tools: Some(kiprobe::werkzeug()),
        tool_choice: Some(json!({"type": "auto", "disable_parallel_tool_use": true})),
    }
}

/// Provider-agnostic request for any [`Anbieter`] (Anthropic, OpenRouter, OpenAI, Gemini).
pub fn probe_bitte(auftrag: &Auftrag) -> Bitte {
    Bitte {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        nachrichten: vec![Nachricht::nutzer(
            "Schreib jetzt die Probeprüfung nach dem Plan und gib sie mit dem Werkzeug ab.",
        )],
        werkzeuge: werkzeuge_aus(Some(kiprobe::werkzeug())),
        wahl: Wahl::Auto,
    }
}

/// Worst case of the call, shown before the learner decides.
pub fn probe_hoechstkosten(auftrag: &Auftrag, modell: &str) -> f64 {
    let a = probe_anfrage(auftrag);
    let tokens = ki::schaetze_tokens(&a.system)
        + ki::schaetze_tokens(&Value::from(a.messages).to_string())
        + a.tools.map_or(0, |t| ki::schaetze_tokens(&t.to_string()));
    ki::hoechstkosten_usd(modell, tokens, u64::from(PROBE_MAX_TOKENS))
}

/// One paid call: budget → request → the tool input through the core → the file. A call that
/// brings nothing usable is paid all the same and says so, but writes nothing. There is no second
/// try on its own: only a click spends money.
pub async fn probe_erzeugen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<ProbeErzeugt, TutorFehler> {
    ki::geraet(vault)?;
    let bitte = probe_bitte(auftrag);
    let mut warnungen = Vec::new();
    let (zug, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "probe",
        auftrag.prompt.version,
        None,
        &bitte,
        &mut |_: &str| {},
        &mut warnungen,
    )
    .await
    .map_err(crate::gefuehrt::budget_stopp)?;

    let nichts = |meldung: &str| TutorFehler::ProbeUngueltig {
        meldung: meldung.to_string(),
        kosten_usd,
    };
    let aufruf = zug.aufrufe.iter().find(|a| a.name == kiprobe::WERKZEUG);
    let eingabe = match (&zug.stop, aufruf) {
        (Stop::Ablehnung, _) => return Err(nichts("Das Modell hat die Aufgabe abgelehnt.")),
        (Stop::Laenge, _) => {
            return Err(nichts("Die Antwort wurde zu lang und brach ab."));
        }
        (Stop::Werkzeug, Some(w)) => &w.eingabe,
        _ => return Err(nichts("Das Modell hat keine Prüfung abgegeben.")),
    };
    let angelegt = kiprobe::annehmen(auftrag, eingabe, &zug.modell).map_err(|e| {
        TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }
    })?;
    Ok(ProbeErzeugt {
        angelegt,
        kosten_usd,
        warnungen,
    })
}
