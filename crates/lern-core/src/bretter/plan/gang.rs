//! NO8: the walk through the fixed, numbered tiles of a lesson. Each step of the plan is one big
//! tile; it begins with a thinking question (`wb_frage` with `form: denkfrage`), stays blurred
//! until the tutor uncovers it (`kachel_zeigen`, `wb_kachel` with `tat: zeigen`) or he answers
//! right, and a new explanation beside it is a numbered version of a tafel (`tat: tafel`) that
//! may become the tile (`tat: wird_kachel`). What it cost per tile is computed from the log on
//! every read, never stored (`docs/format/whiteboard.md`, „Feste Kacheln“).

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Map, Value};

use super::super::{abgelehnt, protokoll};
use crate::{Result, Vault};

/// What `wb_kachel` does.
pub const TATEN: &[&str] = &["zeigen", "tafel", "wird_kachel"];

/// One tile on the walk, as the log has it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KachelGang.ts"))]
pub struct KachelGang {
    /// From 1, as the tutor says it („zeig Kachel 2“).
    pub nummer: usize,
    /// A thinking question of this tile was asked.
    pub denkfrage: bool,
    /// Uncovered: the tutor showed it, or he answered its thinking question right. Without a
    /// thinking question a tile is never blurred.
    pub aufgedeckt: bool,
    /// The tile itself counts as the first; each wrong answer and each tafel beside it one more.
    pub anlaeufe: usize,
    pub weiss_nicht: usize,
    /// How often he said „Das Vorherige ist mir noch nicht klar“ at the next tile's question.
    pub vorher_unklar: usize,
    /// The tafeln beside it, oldest first: version 1, 2, 3.
    pub tafeln: Vec<String>,
    /// The tafel that became the tile; the tile before stays as the earlier version.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fassung: Option<String>,
    /// NO8b: the tiles this one was before a tafel took its place, oldest first; they lie where the
    /// tafel was, as earlier versions.
    pub fruehere: Vec<String>,
    /// Side tiles laid at this step (his questions, prior knowledge, fetched tiles).
    pub nebenkacheln: usize,
}

impl KachelGang {
    /// Blurred on the board: its thinking question is asked and it is not uncovered yet.
    pub fn verdeckt(&self) -> bool {
        self.denkfrage && !self.aufgedeckt
    }
}

fn art(e: &Map<String, Value>) -> &str {
    e.get("art").and_then(Value::as_str).unwrap_or_default()
}

fn zahl(e: &Map<String, Value>, k: &str) -> Option<usize> {
    e.get(k).and_then(Value::as_u64).map(|n| n as usize)
}

/// The walk through the `schritte` tiles of `plan`, from the lines of its board in log order.
pub fn aus_log(log: &[Map<String, Value>], plan: &str, schritte: usize) -> Vec<KachelGang> {
    let mut g: Vec<KachelGang> = (1..=schritte)
        .map(|nummer| KachelGang {
            nummer,
            anlaeufe: 1,
            ..KachelGang::default()
        })
        .collect();
    let plan_v = json!(plan);
    // The step the lesson is at; a thinking question belongs to it.
    let mut bei: Option<usize> = None;
    // Thinking questions asked: their ID and their step.
    let mut fragen: Vec<(Value, usize)> = Vec::new();
    for e in log {
        let meins = e.get("plan") == Some(&plan_v);
        match art(e) {
            "wb_schritt" if meins => bei = zahl(e, "schritt"),
            "wb_frage" if meins && e.get("form") == Some(&json!("denkfrage")) => {
                if let (Some(s), Some(id)) = (bei, e.get("frage")) {
                    if let Some(k) = g.get_mut(s) {
                        k.denkfrage = true;
                        fragen.push((id.clone(), s));
                    }
                }
            }
            "wb_frage_beantwortet" | "wb_frage_uebergangen" => {
                let Some(&(_, s)) = fragen.iter().find(|(id, _)| e.get("frage") == Some(id)) else {
                    continue;
                };
                let ja = |k: &str| e.get(k) == Some(&json!(true));
                if art(e) == "wb_frage_beantwortet" {
                    if ja("richtig") {
                        g[s].aufgedeckt = true;
                    } else {
                        g[s].anlaeufe += 1;
                    }
                } else if ja("vorher_unklar") {
                    if let Some(k) = s.checked_sub(1).and_then(|v| g.get_mut(v)) {
                        k.vorher_unklar += 1;
                    }
                } else if ja("weiss_nicht") {
                    g[s].weiss_nicht += 1;
                }
            }
            "wb_kachel" if meins => {
                let Some(k) = zahl(e, "schritt").and_then(|s| g.get_mut(s)) else {
                    continue;
                };
                let kachel = e.get("kachel").and_then(Value::as_str).map(str::to_string);
                match e.get("tat").and_then(Value::as_str) {
                    Some("zeigen") => k.aufgedeckt = true,
                    Some("tafel") => {
                        if let Some(t) = kachel {
                            k.tafeln.push(t);
                            k.anlaeufe += 1;
                        }
                    }
                    Some("wird_kachel") => {
                        k.fassung = kachel.or_else(|| k.tafeln.last().cloned());
                        k.aufgedeckt = true;
                        if let Some(v) = e.get("vorher").and_then(Value::as_str) {
                            k.fruehere.push(v.to_string());
                        }
                    }
                    _ => {}
                }
            }
            "wb_nebenkachel" if meins => {
                if let Some(k) = zahl(e, "schritt").and_then(|s| g.get_mut(s)) {
                    k.nebenkacheln += 1;
                }
            }
            _ => {}
        }
    }
    g
}

/// One line per tile that cost more than one go, for the close: „Kachel 2: 3 Anläufe, einmal
/// „Weiß ich nicht“.“ Empty when every tile sat at once.
pub fn zeilen(g: &[KachelGang]) -> Vec<String> {
    let mal = |n: usize| match n {
        1 => "einmal".to_string(),
        n => format!("{n}-mal"),
    };
    g.iter()
        .filter_map(|k| {
            let mut teile = Vec::new();
            if k.anlaeufe > 1 {
                teile.push(format!("{} Anläufe", k.anlaeufe));
            }
            if k.weiss_nicht > 0 {
                teile.push(format!("{} „Weiß ich nicht“", mal(k.weiss_nicht)));
            }
            if k.vorher_unklar > 0 {
                teile.push(format!(
                    "{} bei der nächsten Frage noch nicht klar",
                    mal(k.vorher_unklar)
                ));
            }
            if k.nebenkacheln > 0 {
                teile.push(format!("{} Nebenkachel(n)", k.nebenkacheln));
            }
            (!teile.is_empty()).then(|| format!("Kachel {}: {}", k.nummer, teile.join(", ")))
        })
        .collect()
}

/// The walk of the lesson running on `brett`; empty without one.
pub fn stand(vault: &Vault, brett: &str) -> Result<Vec<KachelGang>> {
    let Some(l) = super::lauf(vault, brett)?.filter(|l| l.ablauf == "lektion") else {
        return Ok(Vec::new());
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    Ok(aus_log(&log, &l.plan, l.schritte.len()))
}

fn hauptkachel_von(vault: &Vault, brett: &str, nummer: usize) -> Result<Option<String>> {
    Ok(super::stand(vault, brett)?.and_then(|st| {
        st.schritte
            .get(nummer - 1)?
            .weg
            .as_ref()?
            .hauptkachel
            .clone()
    }))
}

/// Clears Matrix-Raster `aufdecken: true` on `id` if present on a tutor-owned tile, so the
/// whiteboard's blur veil disappears in sync with `wb_kachel`.
fn aufdecken_loesen(
    vault: &Vault,
    brett: &str,
    id: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let st = super::super::lesen(vault, brett)?;
    let verdeckt = st.elemente.iter().any(|l| {
        l.element.get("id").and_then(Value::as_str) == Some(id)
            && l.element.get("aufdecken") == Some(&json!(true))
            && l.element.get("wer").and_then(Value::as_str) != Some("ich")
    });
    if !verdeckt {
        return Ok(());
    }
    let Value::Object(aendere) = json!({
        "art": "brett_aendere",
        "wer": "tutor",
        "id": id,
        "felder": {"aufdecken": null}
    }) else {
        unreachable!()
    };
    super::super::anhaengen(vault, brett, aendere, jetzt)?;
    Ok(())
}

/// „Zeig Kachel n“ (`kachel_zeigen`): the tutor places nothing himself, he names the tile. `tat`
/// `zeigen` uncovers it, `tafel` logs the tafel `kachel` beside it as its next version,
/// `wird_kachel` makes the newest (or the named) tafel the tile. Refused without a running lesson,
/// for a number it does not have and for a tafel that does not lie on the board. Back comes the
/// sentence for the tutor.
pub fn zeigen(
    vault: &Vault,
    brett: &str,
    nummer: usize,
    tat: &str,
    kachel: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<String> {
    let (plan, g) = pruefen(vault, brett, nummer, tat, kachel)?;
    let mut e = json!({"art": "wb_kachel", "brett": brett, "plan": plan, "schritt": nummer - 1, "tat": tat});
    if let Some(k) = kachel {
        e["kachel"] = json!(k);
    }
    let haupt = hauptkachel_von(vault, brett, nummer)?;
    // NO8b: the tafel takes the place of the tile on the board, the tile goes where the tafel
    // was and stays there as the earlier version. Only places change; nothing is taken away.
    // `wb_kachel` comes first (Prüfer #280, Kann 1): if the swap then fails, the way still names
    // the tafel as the tile and the old one as earlier version, only the places stay as they were.
    let mut tausch = Vec::new();
    let mut aufdecken_ziel: Option<String> = None;
    if tat == "zeigen" {
        aufdecken_ziel = haupt.clone();
    } else if tat == "wird_kachel" {
        let tafel = kachel
            .map(str::to_string)
            .or_else(|| g.tafeln.last().cloned());
        aufdecken_ziel = tafel.clone();
        // A tafel already made the tile does not swap with itself.
        let haupt_tausch = haupt.clone().filter(|m| Some(m) != tafel.as_ref());
        if let (Some(t), Some(m)) = (tafel, haupt_tausch) {
            let st = super::super::lesen(vault, brett)?;
            let ort = |id: &str| {
                let el = &st
                    .elemente
                    .iter()
                    .find(|l| l.element.get("id").and_then(Value::as_str) == Some(id))?
                    .element;
                Some((el.get("x")?.clone(), el.get("y")?.clone()))
            };
            if let (Some((tx, ty)), Some((mx, my))) = (ort(&t), ort(&m)) {
                let rueck = |id: &str, x: Value, y: Value| -> Map<String, Value> {
                    let Value::Object(o) = json!({"art": "brett_aendere", "wer": "tutor", "id": id, "felder": {"x": x, "y": y}})
                    else {
                        unreachable!()
                    };
                    o
                };
                tausch = vec![rueck(&t, mx, my), rueck(&m, tx, ty)];
            }
            e["vorher"] = json!(m);
        }
    }
    let Value::Object(e) = e else { unreachable!() };
    protokoll::schreibe(vault, e, jetzt)?;
    // Both moves in one call: the board takes them together or not at all.
    if !tausch.is_empty() {
        super::super::anhaengen_alle(vault, brett, tausch, jetzt)?;
    }
    if let Some(id) = aufdecken_ziel.as_deref() {
        aufdecken_loesen(vault, brett, id, jetzt)?;
    }
    Ok(match tat {
        "zeigen" if haupt.is_some() => {
            format!("Kachel {nummer} ist aufgedeckt; das Whiteboard fährt hin.")
        }
        "zeigen" => {
            format!("Kachel {nummer} ist freigeschaltet, liegt aber noch nicht auf dem Whiteboard.")
        }
        "tafel" => format!(
            "Die Tafel ist Version {} neben Kachel {nummer}; das Whiteboard fährt hin.",
            g.tafeln.len() + 1
        ),
        _ => format!(
            "Die Tafel ist jetzt Kachel {nummer} an ihrem Platz; die alte Fassung liegt daneben als frühere Version."
        ),
    })
}

/// Every check of [`zeigen`] without writing (also for `trocken: true`): the plan and the walk of
/// the tile, or why it is refused.
pub fn pruefen(
    vault: &Vault,
    brett: &str,
    nummer: usize,
    tat: &str,
    kachel: Option<&str>,
) -> Result<(String, KachelGang)> {
    let Some(l) = super::laufend(vault, brett)?.filter(|l| l.ablauf == "lektion") else {
        return Err(abgelehnt("Keine Lektion läuft auf diesem Whiteboard."));
    };
    let n = l.schritte.len();
    if nummer == 0 || nummer > n {
        return Err(abgelehnt(format!(
            "Kachel {nummer} gibt es nicht; die Lektion hat die Kacheln 1 bis {n}."
        )));
    }
    if !TATEN.contains(&tat) {
        return Err(abgelehnt(format!("`tat` ist eins von {TATEN:?}.")));
    }
    if tat == "tafel" && kachel.is_none() {
        return Err(abgelehnt(
            "`tafel` braucht `kachel`: die ID der Tafel neben der Kachel.",
        ));
    }
    if let Some(k) = kachel {
        let liegt = super::super::lesen(vault, brett)?
            .elemente
            .iter()
            .any(|e| e.element.get("id").and_then(Value::as_str) == Some(k));
        if !liegt {
            return Err(abgelehnt(format!(
                "Auf dem Whiteboard liegt keine Kachel `{k}`."
            )));
        }
    }
    if tat == "zeigen" {
        let liegt_haupt = super::stand(vault, brett)?.is_some_and(|st| {
            st.schritte.get(nummer - 1).is_some_and(|s| {
                s.weg.as_ref().is_some_and(|w| w.hauptkachel.is_some())
                    || s.teile
                        .iter()
                        .any(|t| t.weg.as_ref().is_some_and(|w| w.hauptkachel.is_some()))
            })
        });
        if !liegt_haupt {
            return Err(abgelehnt(format!(
                "Kachel {nummer} liegt noch nicht auf dem Whiteboard (nur leerer Platzhalter) — \
                 leg oder bau sie zuerst, bevor du sie aufdeckst oder darüber sprichst."
            )));
        }
    }
    let log = protokoll::lesen(vault, Some(brett))?;
    let g = aus_log(&log, &l.plan, n).swap_remove(nummer - 1);
    if tat == "zeigen" && !g.denkfrage && hauptkachel_von(vault, brett, nummer)?.is_none() {
        return Err(abgelehnt(format!(
            "Kachel {nummer} liegt noch nicht auf dem Whiteboard — lege sie zuerst, bevor du sie aufdeckst."
        )));
    }
    if tat == "wird_kachel" && kachel.is_none() && g.tafeln.is_empty() {
        return Err(abgelehnt(format!(
            "Neben Kachel {nummer} liegt keine Tafel, die sie werden könnte."
        )));
    }
    Ok((l.plan, g))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    fn log() -> Vec<Map<String, Value>> {
        vec![
            e(json!({"art": "wb_plan", "plan": "p"})),
            e(json!({"art": "wb_schritt", "plan": "p", "schritt": 0})),
            e(json!({"art": "wb_frage", "plan": "p", "frage": "f1", "form": "denkfrage"})),
            e(json!({"art": "wb_frage_beantwortet", "frage": "f1", "richtig": false})),
            e(json!({"art": "wb_frage_beantwortet", "frage": "f1", "richtig": true})),
            e(json!({"art": "wb_schritt", "plan": "p", "schritt": 1})),
            e(json!({"art": "wb_frage", "plan": "p", "frage": "f2", "form": "denkfrage"})),
            e(json!({"art": "wb_frage_uebergangen", "frage": "f2", "vorher_unklar": true})),
            e(
                json!({"art": "wb_kachel", "plan": "p", "schritt": 0, "tat": "tafel", "kachel": "t1"}),
            ),
            e(json!({"art": "wb_frage", "plan": "p", "frage": "f3", "form": "denkfrage"})),
            e(json!({"art": "wb_frage_uebergangen", "frage": "f3", "weiss_nicht": true})),
            e(
                json!({"art": "wb_kachel", "plan": "p", "schritt": 1, "tat": "tafel", "kachel": "t2"}),
            ),
            e(
                json!({"art": "wb_kachel", "plan": "p", "schritt": 1, "tat": "tafel", "kachel": "t3"}),
            ),
            // Another plan on the same board does not count.
            e(json!({"art": "wb_kachel", "plan": "q", "schritt": 1, "tat": "zeigen"})),
        ]
    }

    #[test]
    fn blurred_until_shown_or_right() {
        let mut l = log();
        let g = aus_log(&l, "p", 3);
        assert!(g[0].aufgedeckt && !g[0].verdeckt());
        assert!(g[1].verdeckt());
        // A tile without a thinking question is never blurred.
        assert!(!g[2].verdeckt());
        l.push(e(
            json!({"art": "wb_kachel", "plan": "p", "schritt": 1, "tat": "zeigen"}),
        ));
        assert!(!aus_log(&l, "p", 3)[1].verdeckt());
    }

    #[test]
    fn counts_goes_versions_and_answers() {
        let g = aus_log(&log(), "p", 3);
        // Tile 1: one wrong answer and a tafel after „Vorheriges unklar“ at tile 2.
        assert_eq!((g[0].anlaeufe, g[0].vorher_unklar), (3, 1));
        assert_eq!(g[0].tafeln, ["t1"]);
        // Tile 2: two versions of its tafel, „Weiß ich nicht“ once.
        assert_eq!((g[1].anlaeufe, g[1].weiss_nicht), (3, 1));
        assert_eq!(g[1].tafeln, ["t2", "t3"]);
        assert_eq!(g[1].fassung, None);
        assert_eq!(
            g[2],
            KachelGang {
                nummer: 3,
                anlaeufe: 1,
                ..KachelGang::default()
            }
        );
    }

    #[test]
    fn the_newest_tafel_becomes_the_tile() {
        let mut l = log();
        l.push(e(
            json!({"art": "wb_kachel", "plan": "p", "schritt": 1, "tat": "wird_kachel"}),
        ));
        let g = aus_log(&l, "p", 3);
        assert_eq!(g[1].fassung.as_deref(), Some("t3"));
        assert!(g[1].aufgedeckt);
        // The versions stay.
        assert_eq!(g[1].tafeln.len(), 2);
    }

    #[test]
    fn lines_for_the_close() {
        let z = zeilen(&aus_log(&log(), "p", 3));
        assert_eq!(
            z,
            [
                "Kachel 1: 3 Anläufe, einmal bei der nächsten Frage noch nicht klar",
                "Kachel 2: 3 Anläufe, einmal „Weiß ich nicht“",
            ]
        );
    }
}
