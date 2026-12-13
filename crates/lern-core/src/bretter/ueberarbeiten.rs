//! Redrawing a tile (KU1): on „Zeichne die Kachel neu“ the app logs `wb_ueberarbeite`; the tile is
//! in work until the tutor's next block, which is his answer, and shows blurred. Then it is done and
//! offers „Von hier weiter“: in a lesson that sets the lesson back to the dot whose block first
//! showed the tile, and the next „Weiter“ goes on after it. Everything from the session log.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Map, Value};

use super::{abgelehnt, plan, protokoll};
use crate::error::Result;
use crate::log::Event;
use crate::Vault;

/// The redrawing on one board as the app draws it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Ueberarbeitung.ts"))]
pub struct Ueberarbeitung {
    /// Tiles the tutor is redrawing: blurred, not to be used.
    pub in_arbeit: Vec<String>,
    /// The tile just redrawn: it offers „Von hier weiter“ until the lesson goes on.
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fertig: Option<String>,
    /// Of `in_arbeit` the ones a second call builds (KW6): the tutor's answer in words does not
    /// free them, and a round that ends without a block does not either; the build does.
    pub im_bau: Vec<String>,
}

fn art(e: &Map<String, Value>) -> &str {
    e.get("art").and_then(Value::as_str).unwrap_or_default()
}

/// Whether block line `e` shows or points at `kachel`.
fn nennt(e: &Event, kachel: &str) -> bool {
    let liste = |f: &str| {
        e.get(f)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    liste("kacheln").iter().any(|k| k == kachel)
        || liste("schritte")
            .iter()
            .any(|s| s.get("kachel").and_then(Value::as_str) == Some(kachel))
}

/// Reads [`Ueberarbeitung`] from the lines of one board, in log order.
pub fn aus_log(log: &[Event], liegt: &dyn Fn(&str) -> bool) -> Ueberarbeitung {
    let mut u = Ueberarbeitung::default();
    // KW6: orders to redraw a tile that no `wb_bau_ende` or `wb_bau_fehler` closed yet, and the
    // first tile of the block laid since (the one that ends the order).
    let mut im_bau: Vec<(String, String)> = Vec::new();
    let mut letzte: Option<String> = None;
    for e in log {
        match art(e) {
            "wb_bau_auftrag" => {
                if let Some(k) = e.get("kachel").and_then(Value::as_str) {
                    im_bau.push((
                        e.get("bau")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .into(),
                        k.into(),
                    ));
                }
            }
            "wb_bau_ende" | "wb_bau_fehler" => {
                let id = e.get("bau").and_then(Value::as_str).unwrap_or_default();
                let Some(i) = im_bau.iter().position(|(b, _)| b == id) else {
                    continue;
                };
                let (_, alt) = im_bau.remove(i);
                if !im_bau.iter().any(|(_, k)| *k == alt) {
                    u.in_arbeit.retain(|k| *k != alt);
                }
                if art(e) == "wb_bau_ende" {
                    let neu = e
                        .get("kachel")
                        .and_then(Value::as_str)
                        .map(String::from)
                        .or_else(|| letzte.take());
                    u.fertig = if liegt(&alt) {
                        Some(alt)
                    } else {
                        neu.filter(|k| liegt(k))
                    };
                }
            }
            "wb_ueberarbeite" => {
                let k = e.get("kachel").and_then(Value::as_str).unwrap_or_default();
                if !u.in_arbeit.iter().any(|i| i == k) {
                    u.in_arbeit.push(k.to_string());
                }
                u.fertig = None;
            }
            // The tutor's next block is his answer: the tile, or the first of the block where he
            // drew a new one in its place.
            "wb_block" => {
                let erste = e
                    .get("kacheln")
                    .and_then(|k| k.get(0))
                    .and_then(Value::as_str)
                    .map(String::from);
                // KW6: a tile in the hands of a build is no answer's: only the build frees it.
                let frei = u
                    .in_arbeit
                    .iter()
                    .position(|k| !im_bau.iter().any(|(_, b)| b == k));
                if !im_bau.is_empty() {
                    letzte = erste.clone();
                }
                let Some(i) = frei else { continue };
                let alt = u.in_arbeit.remove(i);
                u.fertig = if liegt(&alt) {
                    Some(alt)
                } else {
                    erste.filter(|k| liegt(k))
                };
            }
            // His turn ended without a block: this tile only is no longer in work; nothing is done.
            "wb_ueberarbeite_ende" => {
                let k = e.get("kachel").and_then(Value::as_str).unwrap_or_default();
                u.in_arbeit.retain(|i| i != k);
            }
            "wb_schritt" | "wb_weiter" | "wb_plan_ende" => u.fertig = None,
            _ => {}
        }
    }
    u.im_bau = u
        .in_arbeit
        .iter()
        .filter(|k| im_bau.iter().any(|(_, b)| b == *k))
        .cloned()
        .collect();
    u
}

/// [`aus_log`] for board `brett`.
pub fn stand(vault: &Vault, brett: &str) -> Result<Ueberarbeitung> {
    let st = super::lesen(vault, brett)?;
    let log = protokoll::lesen(vault, Some(brett))?;
    Ok(aus_log(&log, &|id| {
        st.elemente
            .iter()
            .any(|l| l.element.get("id").and_then(Value::as_str) == Some(id))
    }))
}

/// „Von hier weiter“ in a lesson: back to the dot whose block first showed `kachel`, by one more
/// `wb_schritt` of it. The next „Weiter“ (`plan::weiter`) then goes on after that dot.
pub fn ab_kachel(
    vault: &Vault,
    brett: &str,
    kachel: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    // KW3: also in a lesson that ended: it runs again from there.
    let Some(id) = plan::lektion_oder_laufend(vault, brett)? else {
        return Err(abgelehnt("Auf diesem Whiteboard läuft keine Lektion."));
    };
    let log = protokoll::lesen(vault, Some(brett))?;
    let mut punkt: Option<&Event> = None;
    let mut gefunden: Option<&Event> = None;
    for e in &log {
        let vom_plan = e.get("plan").and_then(Value::as_str) == Some(id.as_str());
        match art(e) {
            "wb_schritt" if vom_plan => punkt = Some(e),
            "wb_block" if nennt(e, kachel) => {
                gefunden = punkt;
                break;
            }
            _ => {}
        }
    }
    let Some(p) = gefunden else {
        return Err(abgelehnt(
            "Diese Kachel kam in keinem Punkt der Lektion vor; weiter geht es mit Weiter.",
        ));
    };
    let Some(schritt) = p.get("schritt") else {
        return Err(abgelehnt("Der letzte Schritt-Eintrag ist unvollständig."));
    };
    let mut e = json!({"art": "wb_schritt", "brett": brett, "plan": id, "schritt": schritt});
    if let Some(t) = p.get("teil") {
        e["teil"] = t.clone();
    }
    protokoll::schreibe(vault, e.as_object().cloned().unwrap_or_default(), jetzt)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(v: Value) -> Event {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn a_tile_is_in_work_until_the_next_block_then_done_until_the_lesson_goes_on() {
        let alles = |_: &str| true;
        let mut log = vec![ev(json!({"art": "wb_ueberarbeite", "kachel": "K"}))];
        assert_eq!(aus_log(&log, &alles).in_arbeit, vec!["K"]);
        log.push(ev(
            json!({"art": "wb_block", "kacheln": ["K"], "schritte": []}),
        ));
        let u = aus_log(&log, &alles);
        assert!(u.in_arbeit.is_empty());
        assert_eq!(u.fertig.as_deref(), Some("K"));
        // Drawn anew under another ID: the first tile of his answer offers it.
        assert_eq!(
            aus_log(&log, &|id| id != "K").fertig,
            None,
            "the answer's own tile is K, which is gone"
        );
        log[1] = ev(json!({"art": "wb_block", "kacheln": ["N"], "schritte": []}));
        assert_eq!(aus_log(&log, &|id| id != "K").fertig.as_deref(), Some("N"));
        // A turn without a block frees only its own tile; one already redrawn stays done.
        let mut ohne = vec![
            ev(json!({"art": "wb_ueberarbeite", "kachel": "K"})),
            ev(json!({"art": "wb_ueberarbeite", "kachel": "L"})),
            ev(json!({"art": "wb_ueberarbeite_ende", "kachel": "K"})),
        ];
        assert_eq!(aus_log(&ohne, &alles).in_arbeit, vec!["L"]);
        ohne.push(ev(
            json!({"art": "wb_block", "kacheln": ["L"], "schritte": []}),
        ));
        ohne.push(ev(json!({"art": "wb_ueberarbeite_ende", "kachel": "L"})));
        assert_eq!(aus_log(&ohne, &alles).fertig.as_deref(), Some("L"));
        log.push(ev(json!({"art": "wb_schritt", "schritt": 1})));
        assert_eq!(aus_log(&log, &alles), Ueberarbeitung::default());
    }

    #[test]
    fn from_here_goes_back_to_the_dot_that_first_showed_the_tile() {
        use super::super::arten::Genauigkeit;
        use super::super::plan::{self, LektionWunsch, Naehe, Sprache, Stil};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-05T10:00:00+01:00").unwrap();
        let w = LektionWunsch {
            cortex: None,
            quellen: Vec::new(),
            was: "Gauß".into(),
            stil: Stil {
                sprache: Sprache::Normal,
                naehe: Naehe::Genau,
                genauigkeit: Genauigkeit::Normal,
            },
            bereiche: Vec::new(),
        };
        let p = plan::plan_aus("Titel: Gauß\n1. Fluss\n2. Gesetz\n3. Kugel").unwrap();
        let b = plan::beginne(&v, &w, &p, jetzt).unwrap();
        let brett = b.kopf.id.clone();
        let roh = |e: Value| {
            let mut e = ev(e);
            e.insert("brett".into(), brett.clone().into());
            e.insert("t".into(), "2026-12-05T10:00:00+01:00".into());
            crate::log::append(&v.path(protokoll::ORDNER), "pc", e).unwrap();
        };
        // No dot showed the tile yet.
        assert!(ab_kachel(&v, &brett, "K1", jetzt).is_err());
        plan::weiter(&v, &brett, jetzt).unwrap();
        roh(
            json!({"art": "wb_block", "block": "B1", "kacheln": ["K1"], "schritte": [{"kachel": "K1"}]}),
        );
        plan::weiter(&v, &brett, jetzt).unwrap();
        plan::weiter(&v, &brett, jetzt).unwrap();
        roh(
            json!({"art": "wb_block", "block": "B3", "kacheln": ["K3"], "schritte": [{"kachel": "K3"}]}),
        );
        assert!(ab_kachel(&v, &brett, "K9", jetzt).is_err());
        ab_kachel(&v, &brett, "K1", jetzt).unwrap();
        // Back at dot 1: the next „Weiter“ explains step 2 again.
        let a = plan::weiter(&v, &brett, jetzt).unwrap();
        assert!(a.contains("Schritt 2 von 3"), "{a}");
    }

    #[test]
    fn ab_kachel_rejects_wb_schritt_missing_schritt_key() {
        use super::super::arten::Genauigkeit;
        use super::super::plan::{self, LektionWunsch, Naehe, Sprache, Stil};
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-05T10:00:00+01:00").unwrap();
        let w = LektionWunsch {
            cortex: None,
            quellen: Vec::new(),
            was: "Gauß".into(),
            stil: Stil {
                sprache: Sprache::Normal,
                naehe: Naehe::Genau,
                genauigkeit: Genauigkeit::Normal,
            },
            bereiche: Vec::new(),
        };
        let p = plan::plan_aus("Titel: Gauß\n1. Fluss\n2. Gesetz").unwrap();
        let b = plan::beginne(&v, &w, &p, jetzt).unwrap();
        let plan_id = plan::lauf(&v, &b.kopf.id).unwrap().unwrap().plan;
        let roh = |e: Value| {
            let mut e = ev(e);
            e.insert("brett".into(), b.kopf.id.clone().into());
            e.insert("t".into(), "2026-12-05T10:00:00+01:00".into());
            crate::log::append(&v.path(protokoll::ORDNER), "pc", e).unwrap();
        };
        roh(json!({"art": "wb_schritt", "plan": plan_id}));
        roh(
            json!({"art": "wb_block", "block": "B1", "kacheln": ["K1"], "schritte": [{"kachel": "K1"}]}),
        );
        let err = ab_kachel(&v, &b.kopf.id, "K1", jetzt)
            .unwrap_err()
            .to_string();
        assert!(err.contains("unvollständig"), "{err}");
    }
}
