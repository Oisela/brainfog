//! "Was bei dir wirkt" (`docs/versionen/v0.8.md`): counts per explanation kind (`erklaerart` on
//! `wb_block`) how often the learner answered the follow-up question alone, plus thumbs up/down
//! from `wb_feedback`. A hint, never proof — computed from the logs, never stored.

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::Value;

use super::lernstand::WbKontext;
use crate::bretter::arten::KATALOG;
use crate::log::Event;
use crate::Id;

/// At most this many kinds are named in the one-line hint for the tutor.
const MAX_ZEILE_ARTEN: usize = 3;

/// Effectiveness counts for one explanation kind (`erklaerart`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WirktArt.ts"))]
pub struct WirktArt {
    /// Catalogue key, e.g. `rechnen`, `graph_lesen`.
    pub art: String,
    /// German display name from [`KATALOG`], e.g. `Rechnen`, `Graph lesen`.
    pub titel: String,
    /// Follow-up questions answered alone after a block of this kind.
    pub fragen_allein: u32,
    /// Follow-up questions after a block of this kind.
    pub fragen_gesamt: u32,
    /// Thumbs up (`wb_feedback` with `gut: true`).
    pub daumen_hoch: u32,
    /// Thumbs down (`wb_feedback` with `gut: false`).
    pub daumen_runter: u32,
}

/// Summary of which explanation kinds worked for a topic (or across all topics).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "WasWirkt.ts"))]
pub struct WasWirkt {
    /// Ranked kinds with positive evidence, best first. Empty without sufficient positive signal.
    pub arten: Vec<WirktArt>,
    /// One-line German hint for the tutor (and topic view), `None` when empty.
    pub zeile: Option<String>,
}

impl WasWirkt {
    /// Formats the same summary as a fallback across all topics when the topic itself has no data.
    pub fn zeile_gesamt(&self) -> Option<String> {
        format_zeile(&self.arten, "Hinweis (kein Beweis, über alle Themen): ")
    }
}

#[derive(Default)]
struct Zaehler {
    fragen_allein: u32,
    fragen_gesamt: u32,
    daumen_hoch: u32,
    daumen_runter: u32,
}

impl Zaehler {
    fn frage(&mut self, allein: bool) {
        self.fragen_gesamt = self.fragen_gesamt.saturating_add(1);
        if allein {
            self.fragen_allein = self.fragen_allein.saturating_add(1);
        }
    }

    fn daumen(&mut self, gut: bool) {
        if gut {
            self.daumen_hoch = self.daumen_hoch.saturating_add(1);
        } else {
            self.daumen_runter = self.daumen_runter.saturating_add(1);
        }
    }
}

struct BlockInfo {
    erklaerart: &'static str,
    thema: Option<Id>,
}

fn text<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.get(key).and_then(Value::as_str)
}

fn zeit(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(text(e, "t")?).ok()
}

fn katalog_key(art: &str) -> Option<&'static str> {
    KATALOG.iter().find(|e| e.key == art).map(|e| e.key)
}

fn katalog_titel(key: &'static str) -> &'static str {
    KATALOG
        .iter()
        .find(|e| e.key == key)
        .map_or(key, |e| e.titel)
}

type ZeitUrteile = Vec<(Option<DateTime<FixedOffset>>, bool)>;

#[derive(Clone, Copy)]
enum FrageArt {
    Auswahl,
    Offen,
}

/// Computes "Was bei dir wirkt" from session logs: per fixed topic ID and overall.
pub fn berechne(events: &[Event]) -> (BTreeMap<Id, WasWirkt>, WasWirkt) {
    let ctx = WbKontext::aus(events);

    // Active plan ID on each board.
    let mut aktive_plaene: BTreeMap<&str, &str> = BTreeMap::new();
    let mut bloecke: BTreeMap<&str, BlockInfo> = BTreeMap::new();
    let mut letzter_block: BTreeMap<&str, &str> = BTreeMap::new();
    let mut kachel_block: BTreeMap<&str, &str> = BTreeMap::new();
    // Question ID -> (block ID it followed, kind), excluding `einstieg` (before explanations).
    let mut frage_block: BTreeMap<&str, (&str, FrageArt)> = BTreeMap::new();
    let mut mc_antworten: BTreeMap<&str, ZeitUrteile> = BTreeMap::new();
    // Question ID -> all judgement outcomes (`true` = `allein`), matching `plan::haengen_blieb`.
    let mut offen_urteile: BTreeMap<&str, Vec<bool>> = BTreeMap::new();
    let mut uebergangen: std::collections::BTreeSet<&str> = std::collections::BTreeSet::new();

    for e in events {
        match text(e, "art") {
            Some("wb_plan") => {
                if let (Some(brett), Some(plan)) = (text(e, "brett"), text(e, "plan")) {
                    aktive_plaene.insert(brett, plan);
                }
            }
            Some("wb_plan_ende") => {
                if let Some(brett) = text(e, "brett") {
                    aktive_plaene.remove(brett);
                }
            }
            Some("wb_block") => {
                let (Some(brett), Some(block_id)) = (text(e, "brett"), text(e, "block")) else {
                    continue;
                };
                if let Some(key) = text(e, "erklaerart").and_then(katalog_key) {
                    let block_thema = text(e, "thema").and_then(|x| x.trim().parse::<Id>().ok());
                    let thema = ctx.thema_fuer_plan(aktive_plaene.get(brett).copied(), block_thema);
                    bloecke.insert(
                        block_id,
                        BlockInfo {
                            erklaerart: key,
                            thema,
                        },
                    );
                    letzter_block.insert(brett, block_id);
                    if let Some(ks) = e.get("kacheln").and_then(Value::as_array) {
                        for k in ks.iter().filter_map(Value::as_str) {
                            kachel_block.insert(k, block_id);
                        }
                    }
                } else {
                    // A block without a catalog kind (e.g. `frei`) breaks the "last block" link so
                    // later questions are not attributed to an unrelated earlier block.
                    letzter_block.remove(brett);
                }
            }
            Some("wb_frage") => {
                if text(e, "form") == Some("einstieg") {
                    continue;
                }
                let (Some(brett), Some(frage)) = (text(e, "brett"), text(e, "frage")) else {
                    continue;
                };
                let kachel = text(e, "kachel").or_else(|| {
                    e.get("nachsehen")
                        .and_then(|n| n.get("kachel"))
                        .and_then(Value::as_str)
                });
                let block = kachel
                    .and_then(|k| kachel_block.get(k).copied())
                    .or_else(|| letzter_block.get(brett).copied());
                if let Some(b) = block {
                    frage_block.insert(frage, (b, FrageArt::Auswahl));
                }
            }
            Some("wb_frage_offen") => {
                let (Some(brett), Some(frage)) = (text(e, "brett"), text(e, "frage")) else {
                    continue;
                };
                let block = text(e, "kachel")
                    .and_then(|k| kachel_block.get(k).copied())
                    .or_else(|| letzter_block.get(brett).copied());
                if let Some(b) = block {
                    frage_block.insert(frage, (b, FrageArt::Offen));
                }
            }
            Some("wb_frage_beantwortet") => {
                if let (Some(frage), Some(richtig)) =
                    (text(e, "frage"), e.get("richtig").and_then(Value::as_bool))
                {
                    mc_antworten
                        .entry(frage)
                        .or_default()
                        .push((zeit(e), richtig));
                }
            }
            Some("wb_frage_bewertet") => {
                let Some(frage) = text(e, "frage") else {
                    continue;
                };
                let allein = match text(e, "urteil") {
                    Some("allein") => true,
                    Some("nachfrage" | "korrigiert") => false,
                    _ => continue,
                };
                offen_urteile.entry(frage).or_default().push(allein);
            }
            Some("wb_frage_uebergangen") => {
                if let Some(frage) = text(e, "frage") {
                    uebergangen.insert(frage);
                }
            }
            _ => {}
        }
    }

    let mut je_thema: BTreeMap<Id, BTreeMap<&'static str, Zaehler>> = BTreeMap::new();
    let mut gesamt: BTreeMap<&'static str, Zaehler> = BTreeMap::new();

    let mut buche_frage = |block_id: &str, allein: bool| {
        let Some(info) = bloecke.get(block_id) else {
            return;
        };
        gesamt.entry(info.erklaerart).or_default().frage(allein);
        if let Some(t) = info.thema {
            je_thema
                .entry(t)
                .or_default()
                .entry(info.erklaerart)
                .or_default()
                .frage(allein);
        }
    };

    // Every answered or skipped follow-up question counts once, using the same rule as
    // `plan::haengen_blieb`: choice questions are `allein` only if the first answer was right;
    // open questions only if every judgement is `allein`; unanswered open questions are ignored.
    for (frage, (block_id, art)) in frage_block {
        let ergebnis = match art {
            FrageArt::Auswahl => match mc_antworten.remove(frage) {
                Some(mut antworten) if !antworten.is_empty() => {
                    antworten.sort_by_key(|(ts, _)| *ts);
                    Some(antworten[0].1)
                }
                _ if uebergangen.contains(frage) => Some(false),
                _ => None,
            },
            FrageArt::Offen => match offen_urteile.get(frage) {
                Some(u) if !u.is_empty() => Some(u.iter().all(|&a| a)),
                _ if uebergangen.contains(frage) => Some(false),
                _ => None,
            },
        };
        if let Some(allein) = ergebnis {
            buche_frage(block_id, allein);
        }
    }

    // Second pass for thumbs: `wb_feedback` can reference any block by ID or tile.
    for e in events {
        if text(e, "art") != Some("wb_feedback") {
            continue;
        }
        let Some(gut) = e.get("gut").and_then(Value::as_bool) else {
            continue;
        };
        let block_id = text(e, "block")
            .or_else(|| text(e, "kachel").and_then(|k| kachel_block.get(k).copied()));
        let Some(info) = block_id.and_then(|b| bloecke.get(b)) else {
            continue;
        };
        gesamt.entry(info.erklaerart).or_default().daumen(gut);
        if let Some(t) = info.thema {
            je_thema
                .entry(t)
                .or_default()
                .entry(info.erklaerart)
                .or_default()
                .daumen(gut);
        }
    }

    let themen = je_thema
        .into_iter()
        .map(|(t, map)| (t, baue(map)))
        .filter(|(_, w)| !w.arten.is_empty())
        .collect();
    (themen, baue(gesamt))
}

fn baue(map: BTreeMap<&'static str, Zaehler>) -> WasWirkt {
    let mut arten: Vec<WirktArt> = map
        .into_iter()
        .filter_map(|(key, z)| {
            let pos = z.fragen_allein.saturating_add(z.daumen_hoch);
            let total = z
                .fragen_gesamt
                .saturating_add(z.daumen_hoch)
                .saturating_add(z.daumen_runter);
            // At least one positive signal and at least half positive overall, so mostly-failed
            // or downvoted kinds are not shown as working.
            if pos == 0 || pos.saturating_mul(2) < total {
                return None;
            }
            Some(WirktArt {
                art: key.to_string(),
                titel: katalog_titel(key).to_string(),
                fragen_allein: z.fragen_allein,
                fragen_gesamt: z.fragen_gesamt,
                daumen_hoch: z.daumen_hoch,
                daumen_runter: z.daumen_runter,
            })
        })
        .collect();

    let punkte = |a: &WirktArt| -> f64 {
        let pos = (a.fragen_allein + a.daumen_hoch) as f64;
        let total = (a.fragen_gesamt + a.daumen_hoch + a.daumen_runter) as f64;
        pos / (1.0 + total)
    };
    arten.sort_by(|a, b| {
        punkte(b)
            .total_cmp(&punkte(a))
            .then_with(|| (b.fragen_allein + b.daumen_hoch).cmp(&(a.fragen_allein + a.daumen_hoch)))
            .then_with(|| a.art.cmp(&b.art))
    });

    let zeile = format_zeile(&arten, "Hinweis (kein Beweis): ");
    WasWirkt { arten, zeile }
}

fn format_zeile(arten: &[WirktArt], prefix: &str) -> Option<String> {
    if arten.is_empty() {
        return None;
    }
    let teile: Vec<String> = arten
        .iter()
        .take(MAX_ZEILE_ARTEN)
        .map(|a| {
            let mut details = Vec::new();
            if a.fragen_gesamt > 0 {
                details.push(format!("{}/{} allein", a.fragen_allein, a.fragen_gesamt));
            }
            match (a.daumen_hoch, a.daumen_runter) {
                (h, 0) if h > 0 => details.push(format!("{h} Daumen hoch")),
                (h, r) if h > 0 || r > 0 => details.push(format!("{h} hoch / {r} runter")),
                _ => {}
            }
            format!("{} ({})", a.titel, details.join(", "))
        })
        .collect();
    Some(format!("{prefix}{}.", teile.join(", ")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T1: &str = "01M61H2D000000000000000T01";
    const T2: &str = "01M61H2D000000000000000T02";

    fn ev(v: Value) -> Event {
        match v {
            Value::Object(m) => m,
            _ => panic!("expected object"),
        }
    }

    #[test]
    fn empty_logs_give_no_hint() {
        let (themen, gesamt) = berechne(&[]);
        assert!(themen.is_empty());
        assert!(gesamt.arten.is_empty());
        assert_eq!(gesamt.zeile, None);
    }

    #[test]
    fn counts_followup_questions_and_thumbs_per_erklaerart_and_topic() {
        let t1: Id = T1.parse().unwrap();
        let t2: Id = T2.parse().unwrap();
        let events = vec![
            // Plan sets topic T1 on brett B1.
            ev(json!({
                "art": "wb_plan", "brett": "B1", "plan": "P1", "thema": T1,
                "t": "2026-11-20T10:00:00+01:00"
            })),
            // Block 1: rechnen, followed by a check question answered right on first try + thumb up.
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"],
                "erklaerart": "rechnen", "t": "2026-11-20T10:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F1", "form": "kontrollfrage",
                "kachel": "K1", "t": "2026-11-20T10:02:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B1", "frage": "F1", "richtig": true,
                "t": "2026-11-20T10:03:00+01:00"
            })),
            ev(json!({
                "art": "wb_feedback", "brett": "B1", "block": "BL1", "gut": true,
                "betrifft": "erklaerung", "t": "2026-11-20T10:04:00+01:00"
            })),
            // Block 2: graph_lesen, followed by an open question judged `allein`.
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL2", "kacheln": ["K2"],
                "erklaerart": "graph_lesen", "t": "2026-11-20T10:05:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_offen", "brett": "B1", "frage": "F2", "form": "feynman",
                "t": "2026-11-20T10:06:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F2", "urteil": "allein",
                "t": "2026-11-20T10:07:00+01:00"
            })),
            // Block 3 on topic T2: formel_lesen, failed question + thumb down -> must NOT show as working.
            ev(json!({
                "art": "wb_block", "brett": "B2", "block": "BL3", "kacheln": ["K3"],
                "erklaerart": "formel_lesen", "thema": T2, "t": "2026-11-20T11:00:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B2", "frage": "F3", "form": "kontrollfrage",
                "t": "2026-11-20T11:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B2", "frage": "F3", "richtig": false,
                "t": "2026-11-20T11:02:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B2", "frage": "F3", "richtig": true,
                "t": "2026-11-20T11:02:30+01:00"
            })),
            ev(json!({
                "art": "wb_feedback", "brett": "B2", "kachel": "K3", "gut": false,
                "betrifft": "erklaerung", "t": "2026-11-20T11:03:00+01:00"
            })),
        ];

        let (themen, gesamt) = berechne(&events);
        let w1 = &themen[&t1];
        assert_eq!(w1.arten.len(), 2);
        // Rechnen has 1/1 alone + 1 thumb up (score 2/3) > Graph lesen 1/1 alone (score 1/2).
        assert_eq!(w1.arten[0].art, "rechnen");
        assert_eq!(w1.arten[0].titel, "Rechnen");
        assert_eq!(w1.arten[0].fragen_allein, 1);
        assert_eq!(w1.arten[0].fragen_gesamt, 1);
        assert_eq!(w1.arten[0].daumen_hoch, 1);
        assert_eq!(w1.arten[1].art, "graph_lesen");
        let zeile = w1.zeile.as_deref().unwrap();
        assert!(zeile.starts_with("Hinweis (kein Beweis): "), "{zeile}");
        assert!(
            zeile.contains("Rechnen (1/1 allein, 1 Daumen hoch)"),
            "{zeile}"
        );
        assert!(zeile.contains("Graph lesen (1/1 allein)"), "{zeile}");

        // T2 had only negative signals, so it is omitted.
        assert!(!themen.contains_key(&t2));
        assert_eq!(gesamt.arten.len(), 2);
    }

    #[test]
    fn einstieg_questions_and_free_blocks_do_not_count() {
        let events = vec![
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"],
                "erklaerart": "was_ist_das", "thema": T1, "t": "2026-11-20T10:00:00+01:00"
            })),
            // Einstieg question is before explanations, never counts as follow-up.
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F1", "form": "einstieg",
                "t": "2026-11-20T10:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B1", "frage": "F1", "richtig": true,
                "t": "2026-11-20T10:02:00+01:00"
            })),
            // A free block (no erklaerart) breaks the link to BL1.
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL2", "kacheln": ["K2"],
                "t": "2026-11-20T10:03:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F2", "form": "kontrollfrage",
                "t": "2026-11-20T10:04:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B1", "frage": "F2", "richtig": true,
                "t": "2026-11-20T10:05:00+01:00"
            })),
        ];

        let (themen, gesamt) = berechne(&events);
        assert!(themen.is_empty());
        assert!(gesamt.arten.is_empty());
    }

    #[test]
    fn skipped_check_questions_count_as_not_alone() {
        let t1: Id = T1.parse().unwrap();
        // Three `rechnen` blocks: two check questions skipped with "Weiter", one right on first
        // try -> 1/3 alone, so `rechnen` must NOT appear as working.
        let mut events = vec![
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"],
                "erklaerart": "rechnen", "thema": T1, "t": "2026-11-20T10:00:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F1", "form": "kontrollfrage",
                "kachel": "K1", "t": "2026-11-20T10:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_uebergangen", "brett": "B1", "frage": "F1",
                "t": "2026-11-20T10:01:30+01:00"
            })),
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL2", "kacheln": ["K2"],
                "erklaerart": "rechnen", "thema": T1, "t": "2026-11-20T10:02:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F2", "form": "kontrollfrage",
                "kachel": "K2", "t": "2026-11-20T10:03:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_uebergangen", "brett": "B1", "frage": "F2",
                "t": "2026-11-20T10:03:30+01:00"
            })),
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL3", "kacheln": ["K3"],
                "erklaerart": "rechnen", "thema": T1, "t": "2026-11-20T10:04:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F3", "form": "kontrollfrage",
                "kachel": "K3", "t": "2026-11-20T10:05:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B1", "frage": "F3", "richtig": true,
                "t": "2026-11-20T10:05:30+01:00"
            })),
        ];
        let (themen, gesamt) = berechne(&events);
        assert!(themen.is_empty());
        assert!(gesamt.arten.is_empty());

        // Add one more right check question -> 2/4 alone (half positive), counts all 4 questions.
        events.extend([
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL4", "kacheln": ["K4"],
                "erklaerart": "rechnen", "thema": T1, "t": "2026-11-20T10:06:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F4", "form": "kontrollfrage",
                "kachel": "K4", "t": "2026-11-20T10:07:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B1", "frage": "F4", "richtig": true,
                "t": "2026-11-20T10:07:30+01:00"
            })),
        ]);
        let (themen, _) = berechne(&events);
        let art = &themen[&t1].arten[0];
        assert_eq!(art.fragen_allein, 2);
        assert_eq!(art.fragen_gesamt, 4);
    }

    #[test]
    fn multi_point_open_question_counts_once_and_requires_all_allein() {
        let t1: Id = T1.parse().unwrap();
        let events = vec![
            // Question 1: 4 points, all `allein` -> counts as 1/1, not 4/4.
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"],
                "erklaerart": "graph_lesen", "thema": T1, "t": "2026-11-20T10:00:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_offen", "brett": "B1", "frage": "F1", "form": "eigene_worte",
                "kachel": "K1", "t": "2026-11-20T10:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F1", "punkt": 0,
                "urteil": "allein", "t": "2026-11-20T10:01:10+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F1", "punkt": 1,
                "urteil": "allein", "t": "2026-11-20T10:01:20+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F1", "punkt": 2,
                "urteil": "allein", "t": "2026-11-20T10:01:30+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F1", "punkt": 3,
                "urteil": "allein", "t": "2026-11-20T10:01:40+01:00"
            })),
            // Question 2: point 0 judged `allein` then `korrigiert` -> counts as 0/1.
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL2", "kacheln": ["K2"],
                "erklaerart": "graph_lesen", "thema": T1, "t": "2026-11-20T10:05:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_offen", "brett": "B1", "frage": "F2", "form": "eigene_worte",
                "kachel": "K2", "t": "2026-11-20T10:06:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F2", "punkt": 0,
                "urteil": "allein", "t": "2026-11-20T10:06:10+01:00"
            })),
            ev(json!({
                "art": "wb_frage_bewertet", "brett": "B1", "frage": "F2", "punkt": 0,
                "urteil": "korrigiert", "t": "2026-11-20T10:06:20+01:00"
            })),
        ];

        let (themen, _) = berechne(&events);
        let art = &themen[&t1].arten[0];
        assert_eq!(art.art, "graph_lesen");
        assert_eq!(art.fragen_allein, 1);
        assert_eq!(art.fragen_gesamt, 2);
    }

    #[test]
    fn wb_thema_override_moves_wirkt_to_new_topic() {
        let t1: Id = T1.parse().unwrap();
        let t2: Id = T2.parse().unwrap();
        let events = vec![
            ev(json!({
                "art": "wb_plan", "brett": "B1", "plan": "P1", "thema": T1,
                "t": "2026-11-20T10:00:00+01:00"
            })),
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"],
                "erklaerart": "rechnen", "thema": T1, "t": "2026-11-20T10:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_feedback", "brett": "B1", "block": "BL1", "kachel": "K1",
                "gut": true, "t": "2026-11-20T10:02:00+01:00"
            })),
            ev(json!({
                "art": "wb_thema", "plan": "P1", "thema": T2,
                "t": "2026-11-20T10:05:00+01:00"
            })),
        ];
        let (themen, _) = berechne(&events);
        assert!(!themen.contains_key(&t1));
        assert_eq!(themen[&t2].arten[0].art, "rechnen");
        assert_eq!(themen[&t2].arten[0].daumen_hoch, 1);
    }

    #[test]
    fn unanswered_open_questions_do_not_penalize_erklaerart() {
        let t1: Id = T1.parse().unwrap();
        let events = vec![
            ev(json!({
                "art": "wb_block", "brett": "B1", "block": "BL1", "kacheln": ["K1"],
                "erklaerart": "rechnen", "thema": T1, "t": "2026-11-20T10:00:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F1", "form": "kontrollfrage",
                "kachel": "K1", "t": "2026-11-20T10:01:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_beantwortet", "brett": "B1", "frage": "F1", "richtig": true,
                "t": "2026-11-20T10:02:00+01:00"
            })),
            // Two open questions without answer and without `wb_frage_uebergangen`.
            ev(json!({
                "art": "wb_frage", "brett": "B1", "frage": "F2", "form": "kontrollfrage",
                "kachel": "K1", "t": "2026-11-20T10:03:00+01:00"
            })),
            ev(json!({
                "art": "wb_frage_offen", "brett": "B1", "frage": "F3", "form": "feynman",
                "kachel": "K1", "t": "2026-11-20T10:04:00+01:00"
            })),
        ];
        let (themen, _) = berechne(&events);
        let art = &themen[&t1].arten[0];
        assert_eq!((art.fragen_allein, art.fragen_gesamt), (1, 1));
    }
}
