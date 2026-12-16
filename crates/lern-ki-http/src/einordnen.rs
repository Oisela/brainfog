//! "Ordner einordnen lassen" through the model. The core decides what the model sees and checks
//! what comes back (`lern_core::einordnen`); nothing reaches the memory here, only the user's
//! confirmation of each file does.

use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::einordnen::{self, Auftrag, EinordnenVorschlag};
use lern_core::ki;
use lern_core::Vault;
use serde::Serialize;

use crate::anbieter::{bezahlt, werkzeuge_aus, Anbieter};
use crate::{Anfrage, TutorFehler};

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
    crate::anfrage_aus(&einordnen_bitte(auftrag))
}

fn einordnen_bitte(auftrag: &Auftrag) -> Bitte {
    Bitte {
        system: ki::system_text(&auftrag.prompt, &auftrag.kontext),
        nachrichten: vec![Nachricht::nutzer(
            "Ordne jetzt die Dateien ein und gib die Vorschläge mit dem Werkzeug ab.",
        )],
        werkzeuge: werkzeuge_aus(Some(einordnen::werkzeug())),
        wahl: Wahl::Auto,
    }
}

/// One call, only on a click: budget → request → the tool input through the core. A call that
/// brings nothing usable is paid all the same and says so.
pub async fn einordnen_vorschlagen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Eingeordnet, TutorFehler> {
    ki::geraet(vault)?;
    let bitte = einordnen_bitte(auftrag);
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "einordnen",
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
