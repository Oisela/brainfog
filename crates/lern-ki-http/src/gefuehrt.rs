//! One turn of a guided session (`lern_core::gefuehrt`). The core decides whether
//! the turn may happen and what it sees; here the bytes move and the money is
//! accounted, through the same [`aufruf`] as the panel next to a lesson.

use lern_core::dialog::{Bitte, Nachricht, Rolle, Stop, Teil, Wahl};
use lern_core::gefuehrt::{Ablage, Runde2, TutorSitzung, Zugart, Zugplan};
use lern_core::ki::{KiFehler, TutorKern, Zuschnitt};
use serde::Serialize;

use crate::anbieter::{bezahlt_mit_kern, werkzeuge_aus, Anbieter};
use crate::{Ausgabe, TutorFehler};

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
    (MODELLE
        .iter()
        .chain(crate::OPENAI_MODELLE)
        .chain(crate::GEMINI_MODELLE)
        .chain(crate::OPENROUTER_MODELLE)
        .any(|m| m.id == modell)
        || (modell.contains('/') && lern_core::verbindungen::openrouter_modell_gueltig(modell)))
        && AUFWAENDE.contains(&aufwand)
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
pub async fn gefuehrter_zug<A: Anbieter>(
    anbieter: &A,
    sitzung: &mut TutorSitzung,
    art: Zugart,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<GefuehrtAntwort, TutorFehler> {
    let plan = sitzung.zugplan(art)?;
    if plan.streamen {
        return zug(anbieter, sitzung, plan, text).await;
    }
    let mut still = |_: &str| {};
    let antwort = zug(anbieter, sitzung, plan, &mut still).await?;
    text(&antwort.text);
    Ok(antwort)
}

async fn zug<A: Anbieter>(
    anbieter: &A,
    sitzung: &mut TutorSitzung,
    plan: Zugplan,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<GefuehrtAntwort, TutorFehler> {
    let vault = sitzung.vault().clone();
    let prompt = plan.prompt.clone();
    let sitzung_id = sitzung.sitzung();
    let mut warnungen = Vec::new();
    let mut nachrichten: Vec<Nachricht> = plan
        .nachrichten
        .iter()
        .map(|(lernender, t)| {
            if *lernender {
                Nachricht::nutzer(t.as_str())
            } else {
                Nachricht {
                    rolle: Rolle::Modell,
                    teile: vec![Teil::Text(t.clone())],
                    roh: None,
                }
            }
        })
        .collect();
    let mut fluchtig = Vec::new();
    if !plan.kontext.trim().is_empty() {
        fluchtig.push(Teil::Text(format!(
            "# Was der Lernende gerade sieht\n\n{}",
            plan.kontext.trim_end()
        )));
    }
    let wurf = chrono::Utc::now().timestamp_millis().unsigned_abs();
    if let Some(witz) = crate::frei::witz_hinweis(wurf) {
        fluchtig.push(Teil::Text(witz.to_string()));
    }
    if !fluchtig.is_empty() {
        if let Some(letzte) = nachrichten.last_mut().filter(|m| m.rolle == Rolle::Nutzer) {
            letzte.teile.extend(fluchtig);
        } else {
            nachrichten.push(Nachricht {
                rolle: Rolle::Nutzer,
                teile: fluchtig,
                roh: None,
            });
        }
    }
    let ablage = plan.ablage;
    let mut bitte = Bitte {
        system: prompt.text.clone()
            + &lern_core::gedaechtnis::abschnitt(&vault, chrono::Local::now().date_naive())
            + &lern_core::redemenge::lies(&vault).abschnitt(false),
        nachrichten,
        werkzeuge: werkzeuge_aus(plan.werkzeuge),
        wahl: Wahl::Auto,
    };
    let mut ausgabe = Ausgabe {
        zuschnitt: Zuschnitt::mit(plan.max_saetze, plan.max_zeichen),
        text: &mut *text,
        trenner: false,
    };

    let (erste, mut kosten) = bezahlt_mit_kern(
        anbieter,
        &vault,
        sitzung,
        "gefuehrt",
        prompt.version,
        sitzung_id,
        &bitte,
        0,
        None,
        &mut |d: &str| ausgabe.stueck(d),
        &mut warnungen,
    )
    .await
    .map_err(budget_stopp)?;
    let modell = crate::gemeldet(&erste.modell);
    let warmer_praefix = erste.verbrauch.tokens_cache_lesen.unwrap_or(0)
        + erste.verbrauch.tokens_cache_schreiben.unwrap_or(0);

    let Some(w) = erste
        .aufrufe
        .first()
        .filter(|_| erste.stop == Stop::Werkzeug)
    else {
        let abgelehnt = erste.stop == Stop::Ablehnung;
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

    // Every tool call needs its result; only the first one is answered.
    let ergebnisse: Vec<Teil> = erste
        .aufrufe
        .iter()
        .map(|a| {
            let (inhalt, fehler) = if a.id == w.id {
                (wirkung.text.clone(), wirkung.fehler)
            } else {
                ("Nur ein Werkzeug pro Zug.".to_string(), true)
            };
            Teil::Ergebnis {
                id: a.id.clone(),
                text: inhalt,
                fehler,
            }
        })
        .collect();
    let mut modell_teile = Vec::new();
    if !erste.text.is_empty() {
        modell_teile.push(Teil::Text(erste.text.clone()));
    }
    modell_teile.extend(erste.aufrufe.iter().cloned().map(Teil::Aufruf));
    bitte.nachrichten.push(Nachricht {
        rolle: Rolle::Modell,
        teile: modell_teile,
        roh: erste.roh.clone(),
    });
    bitte.nachrichten.push(Nachricht {
        rolle: Rolle::Nutzer,
        teile: ergebnisse,
        roh: None,
    });
    bitte.wahl = Wahl::Keine;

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
    let (zweite, stop) = match bezahlt_mit_kern(
        anbieter,
        &vault,
        sitzung,
        "gefuehrt",
        prompt.version,
        sitzung_id,
        &bitte,
        warmer_praefix,
        None,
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
        stop == Stop::Ablehnung,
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
