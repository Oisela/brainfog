//! Practice as tools for every tutor (KERN-3, `docs/format/tutor.md`, „Üben mit Werkzeugen“):
//! `aufgabe_stellen`, `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen`. No rule of its own:
//! each call goes through the same methods of [`TutorSitzung`] as the buttons of the guided
//! session, so "hint only after an attempt", the three rungs and "solution only after an attempt"
//! are the guided ones. What is new is only the way in: the model carries the learner's attempt,
//! and a step done for him (`tutor_vorgerechnet`) counts as help.

use serde::Serialize;
use serde_json::{json, Value};

use crate::log;
use crate::{steuerung, Id, Vault};

use super::beleg::{MAX_HINWEIS, VORGERECHNET};
use super::zug::Ablage;
use super::{
    frei, gesperrt, inhalte, Aufgabe, GefuehrtFehler, Result, Start, TutorAufgabe, TutorModus,
    TutorPhase, TutorSitzung, MAX_HINWEISE, ORDNER,
};

/// A step, not the whole way: that is the solution.
pub const MAX_SCHRITT_ZEICHEN: usize = 2000;

/// What `aufgabe_stellen` asks for: a step of a lesson (`lektion`, `schritt`) or a `text`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Stellen {
    /// A session from an earlier answer; `None` starts one.
    pub sitzung: Option<String>,
    pub thema: Option<String>,
    pub lektion: Option<String>,
    /// ID of the step; without it the first task of the lesson not used in this session.
    pub schritt: Option<String>,
    pub text: Option<String>,
    pub loesung: Option<String>,
    /// The tutor made the task up; otherwise the learner brought it.
    pub vom_tutor: bool,
    /// Who asks (`modell` of a new session).
    pub client: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Gestellt {
    pub sitzung: String,
    /// Without solution and hints, like the view of the app.
    pub aufgabe: TutorAufgabe,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HilfeArt {
    Hinweis,
    Vorrechnen,
    Loesung,
}

/// What the three tools of help ask for.
#[derive(Debug, Clone, PartialEq)]
pub struct Helfen {
    pub aufgabe: String,
    pub art: HilfeArt,
    /// Only for a hint: the rung asked for; must be the next one.
    pub stufe: Option<u64>,
    /// The learner's attempt in his words, carried in before the help.
    pub versuch: Option<String>,
    pub weiss_nicht: bool,
    /// The tutor's own rung, step or solution where the task has none ready.
    pub text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Geholfen {
    pub sitzung: String,
    /// The rung, the step or the solution.
    pub text: String,
    pub aufgabe: TutorAufgabe,
    /// What a `beleg_melden` with this task gets at least as `hilfe`.
    pub hilfe: Value,
}

fn leer_zu_none(t: &Option<String>) -> Option<&str> {
    t.as_deref().map(str::trim).filter(|t| !t.is_empty())
}

fn lektion_offen(vault: &Vault, lektion: Id) -> Result<()> {
    if steuerung::zurueckgehaltene_lektionen(vault)?.contains(&lektion) {
        return gesperrt("Diese Aufgabe gehört zu einer zurückgehaltenen Prüfung.");
    }
    Ok(())
}

/// `aufgabe_stellen`. With `trocken` everything is checked and nothing appended.
pub fn stellen(vault: &Vault, s: &Stellen, trocken: bool) -> Result<Gestellt> {
    // All or nothing: a session start is no use without its task, and lines cannot be taken back.
    let probe = stellen_mit(vault, s, true)?;
    if trocken {
        return Ok(probe);
    }
    stellen_mit(vault, s, false)
}

fn stellen_mit(vault: &Vault, s: &Stellen, trocken: bool) -> Result<Gestellt> {
    let unbekannt = || {
        gesperrt(
            "Diese Aufgabe gibt es nicht. Nimm `lektion` und `schritt` aus `suche` und `lies`.",
        )
    };
    let vault_aufgabe = match leer_zu_none(&s.lektion) {
        Some(l) => {
            let Ok(id) = l.parse::<Id>() else {
                return unbekannt();
            };
            lektion_offen(vault, id)?;
            let kandidaten = inhalte::kandidaten(vault, &[id]);
            if kandidaten.is_empty() {
                return unbekannt();
            }
            Some((id, kandidaten))
        }
        None if leer_zu_none(&s.text).is_none() => {
            return gesperrt("Gib `lektion` (mit `schritt`) oder den `text` der Aufgabe an.")
        }
        None => None,
    };
    let mut sitzung = match leer_zu_none(&s.sitzung) {
        Some(id) => {
            let id = id.parse().or_else(|_| {
                gesperrt("`sitzung` ist keine gültige ID; lass sie weg für eine neue Sitzung.")
            })?;
            let mut sitzung = TutorSitzung::lade(vault, id)?;
            sitzung.trocken = trocken;
            nur_begleiten(&sitzung)?;
            if sitzung.phase != TutorPhase::Ueben {
                return gesperrt(
                    "Aufgaben gibt es nur beim Üben; lass `sitzung` weg für eine neue Sitzung.",
                );
            }
            // The rule of the guided session: one task at a time.
            if sitzung.offene_aufgabe().is_some() {
                return gesperrt("In dieser Sitzung ist noch eine Aufgabe offen. Zeig erst ihre Lösung mit `loesung_zeigen`, oder lass `sitzung` weg für eine neue Sitzung.");
            }
            sitzung
        }
        None => {
            let thema = match (
                leer_zu_none(&s.thema),
                &vault_aufgabe,
                leer_zu_none(&s.text),
            ) {
                (Some(t), _, _) => t.to_string(),
                (None, Some((id, _)), _) => inhalte::titel(vault, &[*id])
                    .pop()
                    .map_or_else(|| "Üben".to_string(), |q| q.titel),
                (None, None, text) => frei::chat_titel(text.unwrap_or("Üben")),
            };
            let start = Start {
                thema,
                // Begleiten: rungs and solution a task lacks may come from the tutor.
                modus: TutorModus::Begleiten,
                verbindung: None,
                modell: s.client.clone(),
                aufwand: String::new(),
                // No lesson named: each such session would add another "read" of it to the
                // learning state; what the task is about comes from `tutor_aufgabe` and the evidence.
                lektionen: Vec::new(),
                quelle: None,
            };
            TutorSitzung::starte_mit(vault, start, trocken, true)?
        }
    };
    match vault_aufgabe {
        Some((_, kandidaten)) => {
            let schritt = leer_zu_none(&s.schritt);
            let frei = kandidaten.into_iter().find(|k| match schritt {
                Some(sch) => k.schritt == sch,
                None => !sitzung.aufgaben.iter().any(|a| {
                    a.herkunft.as_ref() == Some(&(k.lektion.to_string(), k.schritt.clone()))
                }),
            });
            let Some(k) = frei else {
                return unbekannt();
            };
            sitzung.vault_aufgabe(k)?;
        }
        None => {
            let quelle = if s.vom_tutor { "tutor" } else { "eigen" };
            let text = s.text.as_deref().unwrap_or_default();
            sitzung.eigene_aufgabe(text, s.loesung.as_deref(), quelle)?;
        }
    }
    let aufgabe = sitzung
        .aktuelle_aufgabe()
        .map(Aufgabe::ansicht)
        .expect("a task was just set");
    Ok(Gestellt {
        sitzung: sitzung.id.to_string(),
        aufgabe,
    })
}

/// The session a task was set in; a task is found by its own ID only.
/// Only sessions of these tools: a guided session of the app, "Aufgabe begleiten" included, waits
/// for the learner's clicks and the tutor's turns (`zug_offen`), which the tools pass over.
fn nur_begleiten(s: &TutorSitzung) -> Result<()> {
    if !s.werkzeug {
        return gesperrt("Diese Sitzung führt die App selbst; hier geht nur eine Sitzung aus `aufgabe_stellen`. Lass `sitzung` weg für eine neue.");
    }
    Ok(())
}

fn sitzung_von(vault: &Vault, aufgabe: &str) -> Result<TutorSitzung> {
    let unbekannt = || {
        gesperrt(
            "Diese Aufgabe gibt es nicht. Nimm `aufgabe` aus der Antwort von `aufgabe_stellen`.",
        )
    };
    let events_log = log::read_shared(&vault.path(ORDNER))?;
    let events = &events_log.events;
    let Some(sitzung) = events
        .iter()
        .find(|e| {
            e.get("art").and_then(Value::as_str) == Some("tutor_aufgabe")
                && e.get("aufgabe").and_then(Value::as_str) == Some(aufgabe)
        })
        .and_then(|e| e.get("sitzung")?.as_str()?.parse().ok())
    else {
        return unbekannt();
    };
    match TutorSitzung::lade(vault, sitzung) {
        Err(GefuehrtFehler::Unbekannt) => unbekannt(),
        andere => andere,
    }
}

/// The help a task got so far, as `hilfe` of a piece of evidence: the highest open rung; a step
/// done for him at least the last rung (he did the rest himself); the shown solution fixed.
fn hilfe_von(a: &Aufgabe) -> Value {
    if a.loesung_offen {
        json!(VORGERECHNET)
    } else if a.vorgerechnet > 0 {
        json!(MAX_HINWEIS)
    } else {
        json!(a.offene_hinweise)
    }
}

/// For `beleg_melden` with `aufgabe`: its session and the least `hilfe` it gets.
pub(super) fn hilfe_bisher(vault: &Vault, aufgabe: &str) -> Result<(Id, Value)> {
    let s = sitzung_von(vault, aufgabe.trim())?;
    let a = s
        .aufgaben
        .iter()
        .find(|a| a.id == aufgabe.trim())
        .expect("the session was found by this task");
    Ok((s.id, hilfe_von(a)))
}

/// `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen`. With `trocken` everything is checked
/// and nothing appended.
pub fn helfen(vault: &Vault, h: &Helfen, trocken: bool) -> Result<Geholfen> {
    // All or nothing: a refused help must not leave its attempt behind.
    let probe = helfen_mit(vault, h, true)?;
    if trocken {
        return Ok(probe);
    }
    helfen_mit(vault, h, false)
}

fn helfen_mit(vault: &Vault, h: &Helfen, trocken: bool) -> Result<Geholfen> {
    let id = h.aufgabe.trim();
    let mut s = sitzung_von(vault, id)?;
    nur_begleiten(&s)?;
    s.trocken = trocken;
    let Some(a) = s.aktuelle_aufgabe().filter(|a| a.id == id) else {
        return gesperrt(
            "Diese Aufgabe ist nicht mehr dran: In ihrer Sitzung wurde schon eine neue gestellt.",
        );
    };
    if let Some((l, _)) = &a.herkunft {
        if let Ok(l) = l.parse() {
            lektion_offen(vault, l)?;
        }
    }
    if h.weiss_nicht || leer_zu_none(&h.versuch).is_some() {
        s.versuch(
            h.versuch.as_deref().unwrap_or_default(),
            None,
            h.weiss_nicht,
            false,
        )?;
    }
    let a = s.aktuelle_aufgabe().expect("checked above").clone();
    let text = leer_zu_none(&h.text);
    let antwort = match h.art {
        HilfeArt::Hinweis => {
            if a.versuche == 0 {
                return gesperrt("Hinweise gibt es erst nach einem eigenen Versuch. Trag ihn mit `versuch` oder `weiss_nicht` ein.");
            }
            let naechste = a.offene_hinweise as u64 + 1;
            if naechste > MAX_HINWEISE as u64 {
                return gesperrt("Es gibt keinen weiteren Hinweis: Alle drei Stufen sind offen.");
            }
            if let Some(st) = h.stufe.filter(|st| *st != naechste) {
                return gesperrt(&format!(
                    "Als Nächstes ist Stufe {naechste} dran, nicht {st}. Hinweise kommen eine Stufe nach der anderen."
                ));
            }
            if a.hinweis_live() {
                let Some(t) = text else {
                    return gesperrt(&format!("Zu dieser Aufgabe gibt es keine fertige Stufe {naechste}; schreib sie selbst in `text`."));
                };
                s.ablegen(Ablage::Hinweis, t)?;
            } else {
                // A ready rung of the lesson goes first; a text of the tutor is not used then.
                s.hinweis()?;
            }
            let a = s.aktuelle_aufgabe().expect("checked above");
            a.hinweise[a.offene_hinweise - 1].clone()
        }
        HilfeArt::Vorrechnen => {
            if a.versuche == 0 {
                return gesperrt("Vorrechnen gibt es erst nach einem eigenen Versuch. Trag ihn mit `versuch` oder `weiss_nicht` ein.");
            }
            if a.abgeschlossen() {
                return gesperrt(
                    "Die Lösung ist schon offen, da gibt es nichts mehr vorzurechnen.",
                );
            }
            let Some(t) = text else {
                return gesperrt("Schreib den einen Schritt, den du vorrechnest, in `text`.");
            };
            if t.chars().count() > MAX_SCHRITT_ZEICHEN {
                return gesperrt(&format!(
                    "Ein Schritt hat höchstens {MAX_SCHRITT_ZEICHEN} Zeichen; der ganze Weg ist die Lösung."
                ));
            }
            s.schreibe("tutor_vorgerechnet", json!({"aufgabe": a.id, "text": t}))?;
            t.to_string()
        }
        HilfeArt::Loesung => {
            if a.loesung_live() {
                let Some(t) = text else {
                    return gesperrt("Diese Aufgabe hat keine festgelegte Lösung; schreib sie in `text`, sie gilt als ungeprüft.");
                };
                s.ablegen(Ablage::Loesung, t)?;
            } else {
                s.loesung()?;
            }
            s.aktuelle_aufgabe().expect("checked above").loesung.clone()
        }
    };
    let a = s.aktuelle_aufgabe().expect("checked above");
    Ok(Geholfen {
        sitzung: s.id.to_string(),
        text: antwort,
        hilfe: hilfe_von(a),
        aufgabe: a.ansicht(),
    })
}

#[cfg(test)]
mod tests;
