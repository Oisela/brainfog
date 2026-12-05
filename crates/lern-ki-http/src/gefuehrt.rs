//! One turn of a guided session (`lern_core::gefuehrt`). The core decides whether
//! the turn may happen and what it sees; here the bytes move and the money is
//! accounted, through the same [`aufruf`] as the panel next to a lesson.

use lern_core::gefuehrt::{Ablage, Runde2, TutorSitzung, Zugart, Zugplan};
use lern_core::ki::{KiFehler, Zuschnitt};
use serde::Serialize;
use serde_json::{json, Value};

use crate::{aufruf, Anfrage, Ausgabe, StopGrund, Transport, TutorFehler};

/// `max_tokens` of a guided call. Higher than the panel's: the reasoning of the
/// model counts against it too, and a plan or a task arrives as one tool input.
pub const LEHR_MAX_TOKENS: u32 = 4096;
pub const LEHR_MODELL: &str = "claude-opus-5-5";
pub const LEHR_AUFWAND: &str = "medium";
/// `output_config.effort` of the Messages API.
pub const AUFWAENDE: &[&str] = &["low", "medium", "high"];

/// A model that can be picked for a session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Modellwahl {
    pub id: &'static str,
    pub name: &'static str,
    pub hinweis: &'static str,
}

pub const MODELLE: &[Modellwahl] = &[
    Modellwahl {
        id: LEHR_MODELL,
        name: "Claude Opus 5.5",
        hinweis: "Stark, Standard",
    },
    Modellwahl {
        id: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        hinweis: "Mittel",
    },
    Modellwahl {
        id: crate::STANDARD_MODELL,
        name: "Claude Haiku 5.5",
        hinweis: "Günstig",
    },
    Modellwahl {
        id: "claude-fable-5-2",
        name: "Claude Fable 5.2",
        hinweis: "Am stärksten, teuer",
    },
];

/// Only what the app offers reaches the API and the price table.
pub fn wahl_gueltig(modell: &str, aufwand: &str) -> bool {
    MODELLE.iter().any(|m| m.id == modell) && AUFWAENDE.contains(&aufwand)
}

/// A finished guided turn. The new state of the session is read from the log.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct GefuehrtAntwort {
    pub text: String,
    /// The model declined; nothing was added to the session.
    pub abgelehnt: bool,
    pub kosten_usd: f64,
    /// Problems after a paid call; the answer is still valid.
    pub warnungen: Vec<String>,
    /// The model the connection reported (MA1); `None` when it reported none.
    pub modell: Option<String>,
}

pub fn budget_stopp(e: TutorFehler) -> TutorFehler {
    match e {
        TutorFehler::Ki(KiFehler::Budget {
            ausgegeben, budget, ..
        }) => TutorFehler::BudgetStopp { ausgegeben, budget },
        anders => anders,
    }
}

/// One turn: rule check → budget → stream → at most one tool call through the core
/// → at most one more round → the answer into the session log.
///
/// The learner's input is already in the log before this starts, so a failed
/// turn loses nothing and can be repeated with the same click.
pub async fn gefuehrter_zug<T: Transport>(
    transport: &T,
    sitzung: &mut TutorSitzung,
    art: Zugart,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<GefuehrtAntwort, TutorFehler> {
    let plan = sitzung.zugplan(art)?;
    if plan.streamen {
        return zug(transport, sitzung, plan, text).await;
    }
    let mut still = |_: &str| {};
    let antwort = zug(transport, sitzung, plan, &mut still).await?;
    text(&antwort.text);
    Ok(antwort)
}

async fn zug<T: Transport>(
    transport: &T,
    sitzung: &mut TutorSitzung,
    plan: Zugplan,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<GefuehrtAntwort, TutorFehler> {
    let vault = sitzung.vault().clone();
    let prompt = plan.prompt.clone();
    let mut warnungen = Vec::new();
    let messages: Vec<Value> = plan
        .nachrichten
        .iter()
        .map(|(lernender, t)| {
            json!({"role": if *lernender { "user" } else { "assistant" }, "content": t})
        })
        .collect();
    let mit_werkzeug = plan.werkzeuge.is_some();
    let ablage = plan.ablage;
    let mut anfrage = Anfrage {
        system: lern_core::ki::system_text(&prompt, &plan.kontext)
            + &lern_core::gedaechtnis::abschnitt(&vault, chrono::Local::now().date_naive())
            + &lern_core::redemenge::abschnitt_jetzt(&vault),
        messages,
        tools: plan.werkzeuge,
        tool_choice: mit_werkzeug
            .then(|| json!({"type": "auto", "disable_parallel_tool_use": true})),
    };
    let mut ausgabe = Ausgabe {
        zuschnitt: Zuschnitt::mit(plan.max_saetze, plan.max_zeichen),
        text: &mut *text,
        trenner: false,
    };

    let (erste, mut kosten) = aufruf(
        transport,
        &vault,
        sitzung,
        "gefuehrt",
        &prompt,
        &anfrage,
        &mut |d: &str| ausgabe.stueck(d),
        &mut warnungen,
    )
    .await
    .map_err(budget_stopp)?;
    let modell = crate::gemeldet(&erste.modell);

    let Some(w) = erste
        .werkzeug
        .as_ref()
        .filter(|_| erste.stop == StopGrund::ToolUse)
    else {
        let abgelehnt = erste.stop == StopGrund::Refusal;
        if plan.plan_pflicht && !abgelehnt {
            let ersatz = sitzung.plan_ersatz()?;
            return fertig(sitzung, ablage, ersatz, false, kosten, warnungen, modell);
        }
        let antwort = ausgabe.ende();
        return fertig(
            sitzung, ablage, antwort, abgelehnt, kosten, warnungen, modell,
        );
    };

    let wirkung = sitzung.werkzeug(&w.name, &w.eingabe)?;
    if plan.plan_pflicht && wirkung.fehler {
        let ersatz = sitzung.plan_ersatz()?;
        return fertig(sitzung, ablage, ersatz, false, kosten, warnungen, modell);
    }
    if let Some(fest) = wirkung.fest {
        return fertig(sitzung, ablage, fest, false, kosten, warnungen, modell);
    }
    let zweite_runde = match wirkung.runde2 {
        Runde2::Immer => true,
        Runde2::WennLeer => ausgabe.zuschnitt.leer(),
        Runde2::Nie => false,
    };
    if !zweite_runde {
        let antwort = ausgabe.ende();
        return fertig(sitzung, ablage, antwort, false, kosten, warnungen, modell);
    }

    // Every tool_use needs its result; only the first one is answered.
    let ergebnisse: Vec<Value> = erste
        .inhalt
        .iter()
        .filter(|b| b["type"] == "tool_use")
        .map(|b| {
            let (inhalt, fehler) = if b["id"] == w.id.as_str() {
                (wirkung.text.clone(), wirkung.fehler)
            } else {
                ("Nur ein Werkzeug pro Zug.".to_string(), true)
            };
            json!({"type": "tool_result", "tool_use_id": b["id"], "content": inhalt, "is_error": fehler})
        })
        .collect();
    anfrage
        .messages
        .push(json!({"role": "assistant", "content": erste.inhalt}));
    anfrage
        .messages
        .push(json!({"role": "user", "content": ergebnisse}));
    anfrage.tool_choice = Some(json!({"type": "none"}));

    // A new step gets its own limit: the feedback on the old step must not eat
    // the question of the new one.
    let bisher = ausgabe.ende();
    let mut ausgabe = Ausgabe {
        zuschnitt: Zuschnitt::mit(plan.max_saetze, plan.max_zeichen),
        text: &mut *text,
        trenner: false,
    };
    if !bisher.is_empty() {
        ausgabe.vorspann("\n\n");
    }
    let (zweite, stop) = match aufruf(
        transport,
        &vault,
        sitzung,
        "gefuehrt",
        &prompt,
        &anfrage,
        &mut |d: &str| ausgabe.stueck(d),
        &mut warnungen,
    )
    .await
    {
        Ok((a, k)) => {
            kosten += k;
            let stop = a.stop;
            (ausgabe.ende(), stop)
        }
        Err(e) => {
            // The tool call took effect and the first round is paid: the session
            // moves on with what is there.
            warnungen.push(format!("Die zweite Runde ging nicht: {e}"));
            (ausgabe.ende(), erste.stop.clone())
        }
    };
    let antwort = match (bisher.is_empty(), zweite.is_empty()) {
        (true, _) => zweite,
        (false, true) => bisher,
        (false, false) => format!("{bisher}\n\n{zweite}"),
    };
    fertig(
        sitzung,
        ablage,
        antwort,
        stop == StopGrund::Refusal,
        kosten,
        warnungen,
        modell,
    )
}

fn fertig(
    sitzung: &mut TutorSitzung,
    ablage: Ablage,
    text: String,
    abgelehnt: bool,
    kosten_usd: f64,
    mut warnungen: Vec<String>,
    modell: Option<String>,
) -> Result<GefuehrtAntwort, TutorFehler> {
    // The call is paid for; a failing log must not throw the answer away.
    if !abgelehnt {
        if let Err(e) = sitzung.ablegen(ablage, &text) {
            warnungen.push(format!("Antwort nicht gespeichert: {e}"));
        }
    }
    Ok(GefuehrtAntwort {
        text,
        abgelehnt,
        kosten_usd,
        warnungen,
        modell,
    })
}
