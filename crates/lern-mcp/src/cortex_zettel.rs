//! `cortex_zettel` and `tutor_beobachtung` (KW11): what the Cortex knows about one topic, in
//! under 2 KB, and the one way back, an observation. The Zettel is computed by
//! `lern_core::lehrhinweise::zettel` from the logs and the plan (the same text the preparation of
//! a lesson gets); the observation is one line in the log of the whiteboards, never a level,
//! a card or a changed file, and the next Zettel shows it under „Beobachtet“.

use lern_core::bretter::protokoll;
use lern_core::bruecke::SpurNeu;
use lern_core::lehrhinweise;
use serde_json::json;

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// An observation is at most this many characters.
pub const MAX_BEOBACHTUNG: usize = 300;

impl Werkzeuge {
    /// The Zettel of a topic by ID or title; `fach` narrows an ambiguous title.
    pub fn cortex_zettel(&self, thema: &str, fach: Option<&str>) -> ToolResult {
        let fach = fach
            .map(str::trim)
            .filter(|f| !f.is_empty())
            .map(|f| self.fach(f).map(|f| f.id))
            .transpose()?
            .and_then(|f| f.to_string().parse().ok());
        let (id, titel, fach) = lehrhinweise::thema_finden(&self.vault, thema, fach)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let text = lehrhinweise::zettel(&self.vault, jetzt, &id, &titel, fach)
            .ok_or("Fehler: Zum Thema lässt sich noch kein Zettel rechnen.")?;
        pretty(&json!({
            "thema": id,
            "zettel": text.trim_end(),
            "hinweis": "Aus den Logs und dem Plan gerechnet. „Was wirkt“ und „Beobachtet“ sind Hinweise, kein Beweis. Was dir auffällt, gibst du mit `tutor_beobachtung` zurück, nie als Stufe.",
        }))
    }

    /// CX2: fast per-topic long-term and short-term status (`cortex_frage(thema)`), computed in
    /// milliseconds from the brain and logs.
    pub fn cortex_frage(&self, thema: &str, fach: Option<&str>) -> ToolResult {
        let fach = fach
            .map(str::trim)
            .filter(|f| !f.is_empty())
            .map(|f| self.fach(f).map(|f| f.id))
            .transpose()?
            .and_then(|f| f.to_string().parse().ok());
        let jetzt = chrono::Local::now().fixed_offset();
        let antwort = lern_core::cortex::frage(&self.vault, thema, fach, jetzt)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({
            "thema": antwort.thema,
            "titel": antwort.titel,
            "cortex": antwort.cortex,
            "langzeit": antwort.langzeit,
            "kurzzeit": antwort.kurzzeit,
            "haenger": antwort.haenger,
            "ursache": antwort.ursache,
            "kuerzen_streichen": antwort.kuerzen_streichen,
            "cortex_kontext": antwort.cortex_kontext,
            "text": antwort.text.trim_end(),
            "hinweis": "Aus Gehirn und Logs gerechnet (nichts redundant gespeichert). Punkte unter `kuerzen_streichen` sitzen bereits und dürfen gekürzt oder übersprungen werden.",
        }))
    }

    /// One observation about a topic into the log, for the next Zettel.
    pub fn tutor_beobachtung(
        &self,
        thema: &str,
        text: &str,
        kachel: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        let text = text.trim();
        if text.is_empty() || text.chars().count() > MAX_BEOBACHTUNG {
            return Err(format!(
                "Fehler: `text` ist ein Satz mit höchstens {MAX_BEOBACHTUNG} Zeichen."
            ));
        }
        let (id, titel, _) = lehrhinweise::thema_finden(&self.vault, thema, None)?;
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let mut e = lern_core::log::Event::new();
        e.insert("art".into(), protokoll::ART_BEOBACHTUNG.into());
        e.insert("thema".into(), id.clone().into());
        e.insert("text".into(), text.into());
        if let Some(k) = kachel.map(str::trim).filter(|k| !k.is_empty()) {
            e.insert("kachel".into(), k.into());
        }
        let jetzt = chrono::Local::now().fixed_offset();
        // Checked whole before the trail is written, so a refusal leaves nothing behind.
        protokoll::fertig(&self.vault, e.clone(), jetzt).map_err(|f| format!("Fehler: {f}"))?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let spur = SpurNeu {
            werkzeug: "tutor_beobachtung".into(),
            aktion: "neu".into(),
            pfad: "sitzungen".into(),
            id: Some(id.clone()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|f| format!("Fehler (Spur): {f} Es wurde nichts eingetragen."))?;
        protokoll::schreibe(&self.vault, e, jetzt).map_err(|f| format!("Fehler: {f}"))?;
        pretty(&json!({
            "gespeichert": true,
            "thema": titel,
            "hinweis": "Steht ab jetzt im Zettel unter „Beobachtet“. Der Lernstand ändert sich dadurch nicht.",
        }))
    }
}

impl Werkzeuge {
    /// KW12: today's lecture ordered by the core. With `themen` (his answer, IDs or titles) the
    /// answer goes into the log first; without them and without an earlier answer today the
    /// result says `gesagt: false`, so the tutor asks him instead of guessing.
    pub fn vorlesung_heute(&self, e: &serde_json::Value, w: &Wunsch) -> ToolResult {
        let jetzt = chrono::Local::now().fixed_offset();
        let namen: Vec<&str> = e["themen"]
            .as_array()
            .map(|l| l.iter().filter_map(|t| t.as_str()).collect())
            .unwrap_or_default();
        let mut gespeichert = false;
        if !namen.is_empty() {
            let mut ids = Vec::new();
            for n in &namen {
                let (id, _, _) = lehrhinweise::thema_finden(&self.vault, n, None)?;
                ids.push(id);
            }
            self.schreiben_frei(w)?;
            let _sperre = self.sperre(w)?;
            if !w.trocken {
                lern_core::bretter::vorlesung::gehoert(
                    &self.vault,
                    &ids,
                    e["text"].as_str(),
                    jetzt,
                )
                .map_err(|f| format!("Fehler: {f}"))?;
                gespeichert = true;
            }
        }
        let h = lern_core::bretter::vorlesung::heute(&self.vault, jetzt.date_naive())
            .map_err(|f| format!("Fehler: {f}"))?;
        let hinweis = if !h.gesagt {
            "Es gibt heute keine Aufnahme mit Themen und er hat nicht gesagt, was dran war: Frag ihn in einem Satz („Was war heute dran?“) und gib die Themen mit `themen` zurück. Rate nicht."
        } else if h.punkte.is_empty() {
            "Zu den genannten Themen gibt es nichts Besonderes: Sag ihm das in einem Satz."
        } else {
            "Je Punkt eine Zeile; `quelle` sagt, woher die Themen kommen (`aufnahme` oder seine `antwort`), sag es ihm. Die Lektion dazu startet er mit einem Klick auf Heute."
        };
        pretty(
            &json!({ "gespeichert": gespeichert, "gesagt": h.gesagt, "quelle": h.quelle, "offene_marker": h.offene_marker, "punkte": h.punkte, "hinweis": hinweis }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wunsch(trocken: bool) -> Wunsch {
        Wunsch {
            trocken,
            ..Wunsch::default()
        }
    }
    use crate::testhilfe::{beispiel, json, THEMA};

    #[test]
    fn the_zettel_is_fast_and_never_larger_than_its_limit() {
        let (_d, w) = beispiel();
        let t = std::time::Instant::now();
        let aus = json(&w.cortex_zettel(THEMA, None).unwrap());
        let dauer = t.elapsed();
        assert!(aus["zettel"].as_str().unwrap().len() <= lehrhinweise::MAX_ZETTEL);
        // Generous on purpose (slow CI); a real regression is orders of magnitude.
        assert!(dauer < std::time::Duration::from_secs(2), "{dauer:?}");
    }

    #[test]
    fn the_zettel_is_small_and_an_observation_shows_up_in_the_next_one() {
        let (_d, w) = beispiel();
        w.vault().set_device("test").unwrap();
        let vorher = json(&w.cortex_zettel(THEMA, None).unwrap());
        let zettel = vorher["zettel"].as_str().unwrap();
        assert!(zettel.starts_with("Thema: "), "{zettel}");
        assert!(zettel.len() <= lehrhinweise::MAX_ZETTEL);
        assert!(!zettel.contains("Beobachtet"));

        let aus = json(
            &w.tutor_beobachtung(
                THEMA,
                "Verwechselt Feder- und Fadenpendel.",
                None,
                &wunsch(false),
            )
            .unwrap(),
        );
        assert_eq!(aus["gespeichert"], true);
        let nachher = json(&w.cortex_zettel(THEMA, None).unwrap());
        let zettel = nachher["zettel"].as_str().unwrap();
        assert!(
            zettel.contains("Beobachtet: Verwechselt Feder- und Fadenpendel."),
            "{zettel}"
        );
        // Only a line in the log: the level of the topic stays what the logs say.
        let (a, b) = (
            vorher["zettel"]
                .as_str()
                .unwrap()
                .lines()
                .collect::<Vec<_>>(),
            zettel.lines().collect::<Vec<_>>(),
        );
        assert_eq!(a[..a.len()], b[..a.len()]);
    }

    #[test]
    fn an_observation_is_checked_before_anything_is_written() {
        let (_d, w) = beispiel();
        w.vault().set_device("test").unwrap();
        let leer = w.tutor_beobachtung(THEMA, "  ", None, &wunsch(false));
        assert!(leer.unwrap_err().contains("`text`"));
        let lang = "x".repeat(MAX_BEOBACHTUNG + 1);
        assert!(w
            .tutor_beobachtung(THEMA, &lang, None, &wunsch(false))
            .is_err());
        assert!(w
            .tutor_beobachtung("Gibt es nicht", "ok", None, &wunsch(false))
            .is_err());
        let trocken = json(
            &w.tutor_beobachtung(THEMA, "ok", None, &wunsch(true))
                .unwrap(),
        );
        assert_eq!(trocken["gespeichert"], false);
        let z = json(&w.cortex_zettel(THEMA, None).unwrap());
        assert!(!z["zettel"].as_str().unwrap().contains("Beobachtet"));
    }

    #[test]
    fn a_long_zettel_is_cut_at_a_line() {
        let (_d, w) = beispiel();
        w.vault().set_device("test").unwrap();
        for i in 0..6 {
            let satz = format!("{i} {}", "y".repeat(MAX_BEOBACHTUNG - 4));
            w.tutor_beobachtung(THEMA, &satz, None, &wunsch(false))
                .unwrap();
        }
        let z = json(&w.cortex_zettel(THEMA, None).unwrap());
        assert!(z["zettel"].as_str().unwrap().len() <= lehrhinweise::MAX_ZETTEL);
    }

    /// KW12: without his answer the tool says so; a dry run writes nothing, a real one is read back.
    #[test]
    fn today_in_the_lecture_asks_first_and_then_orders() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let ruf = |e: serde_json::Value, trocken: bool| {
            json(&w.vorlesung_heute(&e, &wunsch(trocken)).unwrap())
        };
        let leer = ruf(serde_json::json!({}), false);
        assert_eq!(leer["gesagt"], false, "{leer}");
        let trocken = ruf(serde_json::json!({"themen": [THEMA]}), true);
        assert_eq!(
            (trocken["gespeichert"].clone(), trocken["gesagt"].clone()),
            (false.into(), false.into())
        );
        let echt = ruf(
            serde_json::json!({"themen": [THEMA], "text": "Optik"}),
            false,
        );
        assert_eq!(
            (echt["gespeichert"].clone(), echt["gesagt"].clone()),
            (true.into(), true.into())
        );
        let danach = ruf(serde_json::json!({}), false);
        assert_eq!(danach["gesagt"], true, "{danach}");
        // An unknown topic is refused and nothing is written.
        assert!(w
            .vorlesung_heute(
                &serde_json::json!({"themen": ["gibt es nicht"]}),
                &wunsch(false)
            )
            .is_err());
    }

    /// K6: with a big log of the whiteboards (many boards, many events) the Zettel is still made
    /// in a moment, from the shared log, and says the same as for the small one.
    #[test]
    fn the_zettel_is_fast_with_a_large_whiteboard_log() {
        let (_d, w) = beispiel();
        w.vault().set_device("test").unwrap();
        let klein = json(&w.cortex_zettel(THEMA, None).unwrap());
        let events: Vec<_> = (0..40_000)
            .map(|i| {
                let serde_json::Value::Object(m) = json!({
                    "art": "wb_schritt", "brett": format!("b{}", i % 40), "plan": "p",
                    "schritt": i % 7,
                    "t": format!("2026-11-{:02}T{:02}:{:02}:{:02}+01:00", 1 + i / 2000 % 28, i / 90 % 24, i / 2 % 60, i % 60)
                }) else {
                    unreachable!()
                };
                m
            })
            .collect();
        lern_core::log::append_many(&w.vault().path(protokoll::ORDNER), "test", events).unwrap();
        w.cortex_zettel(THEMA, None).unwrap();
        let t = std::time::Instant::now();
        for _ in 0..3 {
            w.cortex_zettel(THEMA, None).unwrap();
        }
        let je = t.elapsed() / 3;
        // Generous on purpose (slow CI, debug build); copying the log four times was the cost.
        assert!(je < std::time::Duration::from_secs(1), "{je:?}");
        let gross = json(&w.cortex_zettel(THEMA, None).unwrap());
        assert_eq!(gross["zettel"], klein["zettel"]);
    }

    /// CX2: `cortex_frage` returns structured long-term/short-term status and updates immediately
    /// after observations/log entries without storing anything redundant.
    #[test]
    fn cortex_frage_tool_returns_structured_status_and_updates_after_feedback() {
        let (_d, w) = beispiel();
        w.vault().set_device("test").unwrap();
        let t = std::time::Instant::now();
        let vorher = json(&w.cortex_frage(THEMA, None).unwrap());
        let dauer = t.elapsed();
        assert!(dauer < std::time::Duration::from_secs(2), "{dauer:?}");
        assert_eq!(vorher["thema"], THEMA);
        assert!(vorher["langzeit"].is_object(), "{vorher}");
        assert!(vorher["kurzzeit"].is_object(), "{vorher}");
        assert!(vorher["haenger"].is_array(), "{vorher}");
        assert!(vorher["kuerzen_streichen"].is_array(), "{vorher}");
        assert!(vorher["text"].as_str().unwrap().starts_with("Thema: "));

        w.tutor_beobachtung(THEMA, "Verwechselt Vorzeichen.", None, &wunsch(false))
            .unwrap();
        let nachher = json(&w.cortex_frage(THEMA, None).unwrap());
        let beobachtet = nachher["kurzzeit"]["beobachtet"].as_array().unwrap();
        assert!(
            beobachtet
                .iter()
                .any(|b| b.as_str() == Some("Verwechselt Vorzeichen.")),
            "{nachher}"
        );
    }
}
