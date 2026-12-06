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
}
