//! Cheap one-shot script preprocessing (PC1): extracts notation delta, fallback TOC, and
//! formula/definition/theorem register through `lern_core::skript_cache`.

use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::ki;
use lern_core::skript_cache::{self, Auftrag, SkriptCache};
use lern_core::Vault;
use serde::Serialize;

use crate::anbieter::{bezahlt, werkzeuge_aus, Anbieter};
use crate::TutorFehler;

/// `max_tokens` for the compact delta + optional TOC + formula register output.
pub const SKRIPT_VORVERARBEITUNG_MAX_TOKENS: u32 = 4_000;

/// Stored cache entry and what the single preprocessing call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vorverarbeitet {
    pub cache: SkriptCache,
    pub kosten_usd: f64,
}

fn skript_bitte(auftrag: &Auftrag) -> Bitte {
    Bitte {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        nachrichten: vec![Nachricht::nutzer(
            "Führe die Skript-Vorverarbeitung jetzt mit dem Werkzeug aus.",
        )],
        werkzeuge: werkzeuge_aus(Some(skript_cache::werkzeug())),
        wahl: Wahl::Auto,
    }
}

/// Runs one budgeted preprocessing call and validates/saves its output via `lern_core::skript_cache`.
pub async fn skript_vorverarbeiten<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Vorverarbeitet, TutorFehler> {
    ki::geraet(vault)?;
    let bitte = skript_bitte(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "skript_vorverarbeitung",
        auftrag.prompt.version,
        None,
        &bitte,
        &mut |_: &str| {},
        &mut warnungen,
    )
    .await
    .map_err(crate::gefuehrt::budget_stopp)?;
    let nichts = |meldung: String| TutorFehler::ProbeUngueltig {
        meldung,
        kosten_usd,
    };
    let eingabe = match (&antwort.stop, antwort.aufrufe.first()) {
        (Stop::Ablehnung, _) => return Err(nichts("Das Modell hat abgelehnt.".into())),
        (Stop::Laenge, _) => return Err(nichts("Die Antwort wurde zu lang.".into())),
        (_, Some(w)) if w.name == skript_cache::WERKZEUG => &w.eingabe,
        _ => {
            return Err(nichts(
                "Das Modell hat kein Ergebnis der Skript-Vorverarbeitung abgegeben.".into(),
            ))
        }
    };
    let cache =
        skript_cache::annehmen(vault, auftrag, eingabe).map_err(|e| nichts(e.to_string()))?;
    Ok(Vorverarbeitet { cache, kosten_usd })
}
