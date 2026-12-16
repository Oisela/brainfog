//! VL9: the sections of a lecture through a cheap model, once. The core decides what the model
//! sees and checks what comes back (`lern_core::vorlesung::abschnitte`) and keeps the result in
//! the lecture file. Whatever goes wrong (no key, no budget, nothing usable), the lecture still
//! gets its sections every ten minutes without a title; the reason is named.

use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::ki;
use lern_core::vorlesung::abschnitte::{self, Abschnitt, Auftrag, Kandidat};
use lern_core::Vault;
use serde::Serialize;
use serde_json::json;

use crate::anbieter::{bezahlt, werkzeuge_aus, Anbieter};
use crate::{Anfrage, TutorFehler};

/// `max_tokens` of the call: at most 15 sections and a dozen candidates, each a short line.
pub const ABSCHNITTE_MAX_TOKENS: u32 = 4_000;

/// What the lecture has now and what the call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Gegliedert {
    pub abschnitte: Vec<Abschnitt>,
    pub kandidaten: Vec<Kandidat>,
    /// Why the sections were cut without a model; none when the model's were kept.
    pub ausweichen: Option<String>,
    pub kosten_usd: f64,
}

pub fn abschnitte_anfrage(auftrag: &Auftrag) -> Anfrage {
    Anfrage {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        messages: vec![json!({
            "role": "user",
            "content": "Teile die Vorlesung jetzt in Abschnitte und gib sie mit dem Werkzeug ab.",
        })],
        tools: Some(abschnitte::werkzeug()),
        tool_choice: Some(json!({"type": "auto", "disable_parallel_tool_use": true})),
    }
}

fn abschnitte_bitte(auftrag: &Auftrag) -> Bitte {
    Bitte {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        nachrichten: vec![Nachricht::nutzer(
            "Teile die Vorlesung jetzt in Abschnitte und gib sie mit dem Werkzeug ab.",
        )],
        werkzeuge: werkzeuge_aus(Some(abschnitte::werkzeug())),
        wahl: Wahl::Auto,
    }
}

/// One call: budget → request → the tool input through the core, then the file. Without a usable
/// answer the sections of [`abschnitte::ohne_modell`] go into the file instead.
pub async fn abschnitte_erstellen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Gegliedert, TutorFehler> {
    ki::geraet(vault)?;
    let id = auftrag.vorlesung.id;
    let (ergebnis, kosten_usd) = modell_fragen(anbieter, vault, auftrag).await;
    let (g, ausweichen) = match ergebnis {
        Ok(g) => (g, None),
        Err(grund) => (
            abschnitte::ohne_modell(auftrag.vorlesung.dauer),
            Some(grund),
        ),
    };
    abschnitte::speichern(vault, id, g.clone()).map_err(|e| TutorFehler::ProbeUngueltig {
        meldung: e.to_string(),
        kosten_usd,
    })?;
    Ok(Gegliedert {
        abschnitte: g.abschnitte,
        kandidaten: g.kandidaten,
        ausweichen,
        kosten_usd,
    })
}

async fn modell_fragen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> (Result<abschnitte::Gliederung, String>, f64) {
    let bitte = abschnitte_bitte(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = match bezahlt(
        anbieter,
        vault,
        "vorlesung_abschnitte",
        auftrag.prompt.version,
        None,
        &bitte,
        &mut |_: &str| {},
        &mut warnungen,
    )
    .await
    .map_err(crate::gefuehrt::budget_stopp)
    {
        Ok(a) => a,
        Err(e) => return (Err(e.to_string()), 0.0),
    };
    let eingabe = match (&antwort.stop, antwort.aufrufe.first()) {
        (Stop::Ablehnung, _) => return (Err("Das Modell hat abgelehnt.".into()), kosten_usd),
        (Stop::Laenge, _) => return (Err("Die Antwort wurde zu lang.".into()), kosten_usd),
        (_, Some(w)) if w.name == abschnitte::WERKZEUG => &w.eingabe,
        _ => {
            return (
                Err("Das Modell hat keine Abschnitte abgegeben.".into()),
                kosten_usd,
            )
        }
    };
    (
        abschnitte::annehmen(auftrag, eingabe).map_err(|e| e.to_string()),
        kosten_usd,
    )
}
