//! Cheap one-shot preprocessing calls (PC1 & PC2): script cache, task/past-exam brief cache,
//! TOC-only chapter prerequisite graph refinement, and post-session plain-text brief.

use lern_core::aufgaben_cache::{self, AufgabenCache};
use lern_core::dialog::{Bitte, Nachricht, Stop, Wahl};
use lern_core::kapitel_graph::{self, KapitelGraph};
use lern_core::ki::{self, Prompt};
use lern_core::sitzung_steckbrief::{self, SitzungSteckbrief};
use lern_core::skript_cache::{self, Auftrag, SkriptCache};
use lern_core::Vault;
use serde::Serialize;
use serde_json::Value;

use crate::anbieter::{bezahlt, werkzeuge_aus, Anbieter};
use crate::TutorFehler;

/// `max_tokens` for the compact delta + optional TOC + formula register output.
pub const SKRIPT_VORVERARBEITUNG_MAX_TOKENS: u32 = 4_000;
/// `max_tokens` for the compact post-session brief (~15 lines) and TOC-only prerequisite edges.
pub const STECKBRIEF_MAX_TOKENS: u32 = 2_000;

/// Stored cache entry and what the single preprocessing call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vorverarbeitet {
    pub cache: SkriptCache,
    pub kosten_usd: f64,
}

/// Stored task/past-exam cache entry and call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AufgabenVorverarbeitet {
    pub cache: AufgabenCache,
    pub kosten_usd: f64,
}

/// Stored chapter prerequisite DAG and call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KapitelGraphErgebnis {
    pub graph: KapitelGraph,
    pub kosten_usd: f64,
}

/// Stored post-session plain-text brief and call cost.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SteckbriefErgebnis {
    pub steckbrief: SitzungSteckbrief,
    pub kosten_usd: f64,
}

struct AufrufSpec<'a> {
    zweck: &'a str,
    prompt: &'a Prompt,
    kontext: &'a str,
    nutzer_satz: &'a str,
    werkzeug_schema: Value,
    werkzeug_name: &'a str,
}

async fn einmal_aufruf<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    spec: AufrufSpec<'_>,
) -> Result<(Value, f64), TutorFehler> {
    ki::geraet(vault)?;
    let bitte = Bitte {
        system: ki::system_text(spec.prompt, spec.kontext),
        nachrichten: vec![Nachricht::nutzer(spec.nutzer_satz)],
        werkzeuge: werkzeuge_aus(Some(spec.werkzeug_schema)),
        wahl: Wahl::Auto,
    };
    let mut warnungen = Vec::new();
    let (antwort, kosten_usd) = bezahlt(
        anbieter,
        vault,
        spec.zweck,
        spec.prompt.version,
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
    match (&antwort.stop, antwort.aufrufe.first()) {
        (Stop::Ablehnung, _) => Err(nichts("Das Modell hat abgelehnt.".into())),
        (Stop::Laenge, _) => Err(nichts("Die Antwort wurde zu lang.".into())),
        (_, Some(w)) if w.name == spec.werkzeug_name => Ok((w.eingabe.clone(), kosten_usd)),
        _ => Err(nichts(format!(
            "Das Modell hat kein Ergebnis über `{}` abgegeben.",
            spec.werkzeug_name
        ))),
    }
}

/// Runs one budgeted script-preprocessing call and saves its output via `skript_cache`.
pub async fn skript_vorverarbeiten<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &Auftrag,
) -> Result<Vorverarbeitet, TutorFehler> {
    let (eingabe, kosten_usd) = einmal_aufruf(
        anbieter,
        vault,
        AufrufSpec {
            zweck: "skript_vorverarbeitung",
            prompt: &auftrag.prompt,
            kontext: &auftrag.kontext,
            nutzer_satz: "Führe die Skript-Vorverarbeitung jetzt mit dem Werkzeug aus.",
            werkzeug_schema: skript_cache::werkzeug(),
            werkzeug_name: skript_cache::WERKZEUG,
        },
    )
    .await?;
    let cache = skript_cache::annehmen(vault, auftrag, &eingabe).map_err(|e| {
        TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }
    })?;
    Ok(Vorverarbeitet { cache, kosten_usd })
}

/// Runs one budgeted task-brief extraction call and saves its output via `aufgaben_cache`.
pub async fn aufgaben_vorverarbeiten<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &aufgaben_cache::Auftrag,
) -> Result<AufgabenVorverarbeitet, TutorFehler> {
    let (eingabe, kosten_usd) = einmal_aufruf(
        anbieter,
        vault,
        AufrufSpec {
            zweck: "aufgaben_vorverarbeitung",
            prompt: &auftrag.prompt,
            kontext: &auftrag.kontext,
            nutzer_satz: "Extrahiere den Aufgaben-Steckbrief jetzt mit dem Werkzeug.",
            werkzeug_schema: aufgaben_cache::werkzeug(),
            werkzeug_name: aufgaben_cache::WERKZEUG,
        },
    )
    .await?;
    let cache = aufgaben_cache::annehmen(vault, auftrag, &eingabe).map_err(|e| {
        TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }
    })?;
    Ok(AufgabenVorverarbeitet { cache, kosten_usd })
}

/// Runs one budgeted TOC-only prerequisite-edge call and saves a cycle-free DAG.
pub async fn kapitel_graph_verfeinern<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &kapitel_graph::Auftrag,
) -> Result<KapitelGraphErgebnis, TutorFehler> {
    let (eingabe, kosten_usd) = einmal_aufruf(
        anbieter,
        vault,
        AufrufSpec {
            zweck: "kapitel_voraussetzungen",
            prompt: &auftrag.prompt,
            kontext: &auftrag.kontext,
            nutzer_satz: "Leite die Kapitel-Voraussetzungen jetzt mit dem Werkzeug ab.",
            werkzeug_schema: kapitel_graph::werkzeug(),
            werkzeug_name: kapitel_graph::WERKZEUG,
        },
    )
    .await?;
    let graph = kapitel_graph::annehmen(vault, auftrag, &eingabe).map_err(|e| {
        TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }
    })?;
    Ok(KapitelGraphErgebnis { graph, kosten_usd })
}

/// Runs one budgeted post-session brief call and writes the plain-text cache atomically.
pub async fn sitzung_steckbrief_erstellen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    auftrag: &sitzung_steckbrief::Auftrag,
) -> Result<SteckbriefErgebnis, TutorFehler> {
    let (eingabe, kosten_usd) = einmal_aufruf(
        anbieter,
        vault,
        AufrufSpec {
            zweck: "sitzung_steckbrief",
            prompt: &auftrag.prompt,
            kontext: &auftrag.kontext,
            nutzer_satz:
                "Fasse die Lernsitzung jetzt als Klartext-Steckbrief über das Werkzeug zusammen.",
            werkzeug_schema: sitzung_steckbrief::werkzeug(),
            werkzeug_name: sitzung_steckbrief::WERKZEUG,
        },
    )
    .await?;
    let steckbrief = sitzung_steckbrief::annehmen(vault, auftrag, &eingabe).map_err(|e| {
        TutorFehler::ProbeUngueltig {
            meldung: e.to_string(),
            kosten_usd,
        }
    })?;
    Ok(SteckbriefErgebnis {
        steckbrief,
        kosten_usd,
    })
}
