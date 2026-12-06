//! The layer „Wirkt“ of a topic (KW9): which tile of an earlier lesson solved something, worked out
//! from the logs of the whiteboards and never stored. A tile solved something when a check
//! question about it was answered right (`wb_frage` with `nachsehen.kachel`, then
//! `wb_frage_beantwortet` with `richtig`), the probe of the lesson about it was done alone
//! (`wb_abschluss` with `ziel: allein` and its `kachel`, KW9b) or he gave it a good feedback
//! (`wb_feedback`, `gut`).
//! The tutor reads no logs: the slip before a lesson names up to three of these tiles to fetch,
//! and `kachel_hole` lays one beside the current tile (`plan::erinnerung`).

use std::collections::HashMap;

use chrono::DateTime;
use serde_json::Value;

use super::protokoll;
use crate::error::Result;
use crate::log::Event;
use crate::Vault;

/// At most this many tiles to fetch.
pub const MAX_HOLEN: usize = 3;

/// A tile that solved something for this topic.
#[derive(Debug, Clone, PartialEq)]
pub struct Holen {
    pub brett: String,
    pub kachel: String,
    /// `frage` (a check question about it was answered right), `probe` (the probe of the lesson,
    /// done alone) or `feedback` (a good one).
    pub grund: &'static str,
    /// Day of the proof, `3. 12.`.
    pub tag: String,
    /// What the tile shows, a few words, for the slip.
    pub inhalt: String,
}

fn tag(e: &Event) -> String {
    e.get("t")
        .and_then(Value::as_str)
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.format("%-d. %-m.").to_string())
        .unwrap_or_default()
}

/// What an element shows in a few words: its kind and its first title or text. An Erklärkachel
/// (`art: tafel`, `ziel`) has no text of its own: it is named by the title of its tafel.
fn inhalt(vault: &Vault, element: &serde_json::Map<String, Value>) -> String {
    let art = element
        .get("art")
        .and_then(Value::as_str)
        .unwrap_or("Kachel");
    let tafel_titel = || {
        let ziel = element.get("ziel").and_then(Value::as_str)?;
        crate::tafeln::lesen(vault, ziel)
            .ok()
            .map(|i| i.tafel.titel)
    };
    let text = ["titel", "text", "satz", "formel"]
        .iter()
        .find_map(|k| element.get(*k).and_then(Value::as_str))
        .map(str::to_string)
        .or_else(|| (art == "tafel").then(tafel_titel).flatten())
        .map(|t| t.chars().take(40).collect::<String>());
    match text {
        Some(t) => format!("{art} „{}“", t.trim()),
        None => art.to_string(),
    }
}

/// The tiles of boards on `thema_id` that solved something and still lie, newest proof first, at
/// most [`MAX_HOLEN`], one entry per tile. Boards belong to a topic by the `thema` of their
/// latest `wb_plan`.
pub fn kacheln(vault: &Vault, thema_id: &str) -> Result<Vec<Holen>> {
    let ereignisse = protokoll::lesen_ref(vault, None)?;
    let art = |e: &Event| {
        e.get("art")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let brett = |e: &Event| e.get("brett").and_then(Value::as_str).map(str::to_string);
    // Per board: does its plan belong to the topic; per question: the tile it is about.
    let mut gehoert: HashMap<String, bool> = HashMap::new();
    let mut fragen: HashMap<String, String> = HashMap::new();
    let mut beweise: Vec<(String, String, &'static str, String)> = Vec::new();
    for e in ereignisse.iter() {
        let Some(b) = brett(e) else { continue };
        match art(e).as_str() {
            "wb_plan" => {
                gehoert.insert(b, e.get("thema").and_then(Value::as_str) == Some(thema_id));
            }
            "wb_frage" if e.get("form").and_then(Value::as_str) == Some("kontrollfrage") => {
                if let (Some(f), Some(k)) = (
                    e.get("frage").and_then(Value::as_str),
                    e.get("nachsehen")
                        .and_then(|n| n.get("kachel"))
                        .and_then(Value::as_str),
                ) {
                    fragen.insert(f.to_string(), k.to_string());
                }
            }
            "wb_frage_beantwortet" if e.get("richtig") == Some(&Value::Bool(true)) => {
                let kachel = e
                    .get("frage")
                    .and_then(Value::as_str)
                    .and_then(|f| fragen.get(f));
                if let Some(k) = kachel.filter(|_| gehoert.get(&b) == Some(&true)) {
                    beweise.push((b, k.clone(), "frage", tag(e)));
                }
            }
            // KW9b: the probe of the sketch, done alone, about this tile.
            "wb_abschluss"
                if e.get("ziel").and_then(Value::as_str) == Some("allein")
                    && gehoert.get(&b) == Some(&true) =>
            {
                if let Some(k) = e.get("kachel").and_then(Value::as_str) {
                    beweise.push((b, k.to_string(), "probe", tag(e)));
                }
            }
            "wb_feedback"
                if e.get("gut") == Some(&Value::Bool(true)) && gehoert.get(&b) == Some(&true) =>
            {
                if let Some(k) = e.get("kachel").and_then(Value::as_str) {
                    beweise.push((b, k.to_string(), "feedback", tag(e)));
                }
            }
            _ => {}
        }
    }
    let mut aus: Vec<Holen> = Vec::new();
    let mut staende = HashMap::new();
    for (b, k, grund, t) in beweise.into_iter().rev() {
        if aus.iter().any(|h| h.brett == b && h.kachel == k) {
            continue;
        }
        let stand = match staende.get(&b) {
            Some(s) => s,
            None => staende
                .entry(b.clone())
                .or_insert(super::lesen(vault, &b).ok()),
        };
        let Some(l) = stand.as_ref().and_then(|s| {
            s.elemente
                .iter()
                .find(|l| l.element.get("id") == Some(&k.clone().into()))
        }) else {
            continue;
        };
        aus.push(Holen {
            inhalt: inhalt(vault, &l.element),
            brett: b,
            kachel: k,
            grund,
            tag: t,
        });
        if aus.len() == MAX_HOLEN {
            break;
        }
    }
    Ok(aus)
}

/// The day (`JJJJ-MM-TT`) the tile `kachel` was laid on `brett`, from the log of that board: shown
/// on a fetched tile (KW9b). `None` if the board or the line cannot be found.
pub fn angelegt_am(vault: &Vault, brett: &str, kachel: &str) -> Option<String> {
    let kopf = super::fuer_tutor(vault, brett).ok()?;
    let zeilen = super::log_zeilen(&vault.root().join(&kopf.ordner)).ok()?;
    zeilen.iter().find_map(|z| {
        let e: Value = serde_json::from_str(&z.text).ok()?;
        (e["art"] == "brett_lege" && e["element"]["id"] == kachel).then_some(())?;
        let t = DateTime::parse_from_rfc3339(e["t"].as_str()?).ok()?;
        Some(t.format("%Y-%m-%d").to_string())
    })
}

/// The two lines of the slip: „Wirkt“ (what solved something, with the day) and the tiles to fetch.
/// `None` when no tile solved anything.
pub fn zeilen(vault: &Vault, thema_id: &str) -> Option<(String, String)> {
    let h = kacheln(vault, thema_id).ok().filter(|h| !h.is_empty())?;
    let grund = |g: &str| match g {
        "frage" => "seine Kontrollfrage danach war richtig",
        "probe" => "die Probe dazu schaffte er allein",
        _ => "sein Feedback war gut",
    };
    let wirkt = h
        .iter()
        .map(|x| format!("{} ({}, {})", x.inhalt, grund(x.grund), x.tag))
        .collect::<Vec<_>>()
        .join("; ");
    let holen = h
        .iter()
        .map(|x| {
            format!(
                "`kachel_hole` mit `von_brett` {} und `kachel` {}: {}",
                x.brett, x.kachel, x.inhalt
            )
        })
        .collect::<Vec<_>>()
        .join("; ");
    Some((wirkt, holen))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{bretter, Id};
    use serde_json::json;

    fn brett_mit_kachel(v: &Vault, text: &str) -> (String, String) {
        let brett = bretter::anlegen(v, "Linsen", None, None, None).unwrap().id;
        let kachel = Id::new().to_string();
        bretter::anhaengen(
            v,
            &brett,
            json!({"art": "brett_lege", "wer": "tutor", "element":
                {"art": "text", "id": kachel, "x": 0, "y": 0, "text": text}})
            .as_object()
            .unwrap()
            .clone(),
            chrono::Local::now().fixed_offset(),
        )
        .unwrap();
        (brett, kachel)
    }

    /// Appends a raw event; one without `t` gets the next minute of a fixed day, so the order is
    /// the order written (the log sorts by time).
    fn log(v: &Vault, e: serde_json::Value) {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let Value::Object(mut m) = e else { panic!() };
        if !m.contains_key("t") {
            let n = N.fetch_add(1, Ordering::Relaxed);
            m.insert(
                "t".into(),
                format!("2026-11-01T{:02}:{:02}:00+01:00", n / 60 % 24, n % 60).into(),
            );
        }
        crate::log::append(&v.path(protokoll::ORDNER), "test", m).unwrap();
    }

    #[test]
    fn a_tile_wins_by_a_right_check_question_or_a_good_feedback_and_only_for_its_topic() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let (b1, k1) = brett_mit_kachel(&v, "Dreieck mit Strahlen");
        let (b2, k2) = brett_mit_kachel(&v, "Bild der Linse");
        let (b3, k3) = brett_mit_kachel(&v, "anderes Thema");
        let (b4, k4) = brett_mit_kachel(&v, "falsch beantwortet");
        for (b, thema) in [(&b1, "T1"), (&b2, "T1"), (&b3, "T2"), (&b4, "T1")] {
            log(&v, json!({"art": "wb_plan", "brett": b, "thema": thema}));
        }
        // Right answer to a question about tile 1.
        log(
            &v,
            json!({"art": "wb_frage", "brett": b1, "frage": "f1", "form": "kontrollfrage",
            "nachsehen": {"kachel": k1, "zeile": 0}}),
        );
        log(
            &v,
            json!({"art": "wb_frage_beantwortet", "brett": b1, "frage": "f1",
            "richtig": true, "t": "2026-12-02T10:00:00+01:00"}),
        );
        // Good feedback on tile 2, later.
        log(
            &v,
            json!({"art": "wb_feedback", "brett": b2, "kachel": k2, "gut": true,
            "t": "2026-12-03T10:00:00+01:00"}),
        );
        // Another topic, a wrong answer and a bad feedback prove nothing.
        log(
            &v,
            json!({"art": "wb_feedback", "brett": b3, "kachel": k3, "gut": true}),
        );
        log(
            &v,
            json!({"art": "wb_frage", "brett": b4, "frage": "f4", "form": "kontrollfrage",
            "nachsehen": {"kachel": k4, "zeile": 0}}),
        );
        log(
            &v,
            json!({"art": "wb_frage_beantwortet", "brett": b4, "frage": "f4", "richtig": false}),
        );
        log(
            &v,
            json!({"art": "wb_feedback", "brett": b4, "kachel": k4, "gut": false}),
        );
        let h = kacheln(&v, "T1").unwrap();
        assert_eq!(h.len(), 2, "{h:?}");
        // Newest proof first.
        assert_eq!(
            (h[0].kachel.as_str(), h[0].grund),
            (k2.as_str(), "feedback")
        );
        assert_eq!((h[1].kachel.as_str(), h[1].grund), (k1.as_str(), "frage"));
        assert_eq!(h[1].tag, "2. 12.");
        assert!(h[1].inhalt.contains("Dreieck"), "{}", h[1].inhalt);
        assert!(kacheln(&v, "T9").unwrap().is_empty());
        let (wirkt, holen) = zeilen(&v, "T1").unwrap();
        assert!(
            wirkt.contains("Bild der Linse") && wirkt.contains("3. 12."),
            "{wirkt}"
        );
        assert!(holen.contains(&format!("`kachel` {k2}")), "{holen}");
        assert_eq!(zeilen(&v, "T9"), None);
    }

    /// KW9b: a probe done alone counts for the tile it was about, one with help does not.
    #[test]
    fn a_probe_done_alone_counts_for_its_tile() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let (b1, k1) = brett_mit_kachel(&v, "Skizze der Ebene");
        let (b2, k2) = brett_mit_kachel(&v, "mit Hilfe");
        for b in [&b1, &b2] {
            log(&v, json!({"art": "wb_plan", "brett": b, "thema": "T1"}));
        }
        log(
            &v,
            json!({"art": "wb_abschluss", "brett": b1, "ziel": "allein", "kachel": k1,
            "t": "2026-12-04T10:00:00+01:00"}),
        );
        log(
            &v,
            json!({"art": "wb_abschluss", "brett": b2, "ziel": "mit_hilfe", "kachel": k2}),
        );
        let h = kacheln(&v, "T1").unwrap();
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!((h[0].kachel.as_str(), h[0].grund), (k1.as_str(), "probe"));
        let (wirkt, _) = zeilen(&v, "T1").unwrap();
        assert!(
            wirkt.contains("Probe") && wirkt.contains("4. 12."),
            "{wirkt}"
        );
        // The day the tile was laid, from the log of its board.
        assert_eq!(
            angelegt_am(&v, &b1, &k1).unwrap(),
            chrono::Local::now().format("%Y-%m-%d").to_string()
        );
        assert_eq!(angelegt_am(&v, &b1, "gibt-es-nicht"), None);
    }

    /// FX1, B6: an Erklärkachel is `{art: "tafel", ziel}` without a text of its own; the slip
    /// names it by the title of its tafel, not just „tafel“.
    #[test]
    fn the_slip_names_an_erklaerkachel_by_the_title_of_its_tafel() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let neu = crate::tafeln::neu(
            &v,
            "Linienladung",
            crate::tafeln::Quelle::Html("<p>Hallo</p>"),
            None,
            &[],
            jetzt,
        )
        .unwrap();
        let tafel = crate::tafeln::schreiben(&v, &neu).unwrap().id;
        let brett = bretter::anlegen(&v, "Linsen", None, None, None).unwrap().id;
        let kachel = Id::new().to_string();
        bretter::anhaengen(
            &v,
            &brett,
            json!({"art": "brett_lege", "wer": "tutor", "element":
                {"art": "tafel", "id": kachel, "x": 0, "y": 0, "b": 300, "h": 200, "ziel": tafel}})
            .as_object()
            .unwrap()
            .clone(),
            jetzt,
        )
        .unwrap();
        log(&v, json!({"art": "wb_plan", "brett": brett, "thema": "T1"}));
        log(
            &v,
            json!({"art": "wb_abschluss", "brett": brett, "ziel": "allein", "kachel": kachel,
            "t": "2026-12-04T10:00:00+01:00"}),
        );
        let h = kacheln(&v, "T1").unwrap();
        assert_eq!(h.len(), 1, "{h:?}");
        assert!(h[0].inhalt.contains("Linienladung"), "{}", h[0].inhalt);
    }

    #[test]
    fn at_most_three_tiles_and_one_entry_per_tile() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let (b, k) = brett_mit_kachel(&v, "eins");
        log(&v, json!({"art": "wb_plan", "brett": b, "thema": "T1"}));
        // Twice the same tile counts once.
        for g in [true, true] {
            log(
                &v,
                json!({"art": "wb_feedback", "brett": b, "kachel": k, "gut": g}),
            );
        }
        assert_eq!(kacheln(&v, "T1").unwrap().len(), 1);
        for i in 0..4 {
            let (b, k) = brett_mit_kachel(&v, &format!("kachel {i}"));
            log(&v, json!({"art": "wb_plan", "brett": b, "thema": "T1"}));
            log(
                &v,
                json!({"art": "wb_feedback", "brett": b, "kachel": k, "gut": true}),
            );
        }
        assert_eq!(kacheln(&v, "T1").unwrap().len(), MAX_HOLEN);
    }
}
