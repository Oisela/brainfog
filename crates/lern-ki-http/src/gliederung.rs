//! The outline of a PDF through the model (QE2), only on a click and only where neither bookmarks
//! nor a readable contents exist. The core decides what the model sees and checks what comes back
//! (`lern_core::bretter::plan::gliederung_modell`), which also keeps the outline.

use lern_core::bretter::plan::gliederung_modell::{self as modell, Auftrag};
use lern_core::bretter::plan::LektionGliederung;
use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::ki;
use lern_core::Vault;
use serde::Serialize;

use crate::anbieter::{bezahlt, werkzeuge_aus, Anbieter};
use crate::TutorFehler;

/// `max_tokens` of the call: one short line per chapter, up to the core's limit.
pub const GLIEDERUNG_MAX_TOKENS: u32 = 8_000;

/// The kept outline and what the call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Erkannt {
    pub gliederung: LektionGliederung,
    pub kosten_usd: f64,
}

fn gliederung_bitte(auftrag: &Auftrag) -> Bitte {
    Bitte {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        nachrichten: vec![Nachricht::nutzer(
            "Gib jetzt die Gliederung mit dem Werkzeug ab.",
        )],
        werkzeuge: werkzeuge_aus(Some(modell::werkzeug())),
        wahl: Wahl::Auto,
    }
}

/// One call: budget → request → the tool input through the core. A call that brings nothing
/// usable is paid all the same and says so.
pub async fn gliederung_erkennen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Erkannt, TutorFehler> {
    ki::geraet(vault)?;
    let bitte = gliederung_bitte(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "gliederung",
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
