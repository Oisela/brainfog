//! Cards by voice over the bridge (`lern_core::karten::stimme`): the tutor reads the due cards
//! aloud and grades the spoken answers; the grade is the normal FSRS review.

use lern_core::bruecke::{self, SpurNeu};
use lern_core::karten::stimme::{self, Aktion};
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn fehler(e: impl std::fmt::Display) -> String {
    format!("Fehler: {e}")
}

impl Werkzeuge {
    /// One line of the trail for a write to `reviews/`: the round or card it concerns.
    fn review_spur(
        &self,
        werkzeug: &str,
        aktion: &str,
        id: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult<()> {
        let spur = SpurNeu {
            werkzeug: werkzeug.into(),
            aktion: aktion.into(),
            pfad: "reviews".into(),
            id: id.map(String::from),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))
    }

    /// The next card to say, or (`beenden`) the end of the round with its effect. A dry run only
    /// looks: no round is opened.
    pub fn karte_vorlesen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        let sitzung = e["sitzung"].as_str().filter(|s| !s.trim().is_empty());
        // A dry run never closes or opens a round.
        let aktion = match (e["beenden"].as_bool().unwrap_or(false), w.trocken) {
            (_, true) => Aktion::Vorschau,
            (true, false) => Aktion::Beenden,
            (false, false) => Aktion::Naechste,
        };
        let _sperre = self.sperre(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        // The trail line comes only when a round is really opened or closed, and before it.
        let oeffnet = aktion == Aktion::Naechste
            && sitzung.is_none()
            && stimme::naechste(&self.vault, None, Aktion::Vorschau, jetzt)
                .map_err(fehler)?
                .karte
                .is_some();
        if oeffnet || aktion == Aktion::Beenden {
            // Refused (closed round) before the line.
            if let Some(s) = sitzung.filter(|_| aktion == Aktion::Beenden) {
                stimme::naechste(&self.vault, Some(s), Aktion::Vorschau, jetzt).map_err(fehler)?;
            }
            self.review_spur(
                "karte_vorlesen",
                if oeffnet { "start" } else { "ende" },
                sitzung,
                w,
            )?;
        }
        let r = stimme::naechste(&self.vault, sitzung, aktion, jetzt).map_err(fehler)?;
        let mut antwort = serde_json::to_value(&r).map_err(fehler)?;
        antwort["hinweis"] = match (&r.karte, &r.wirkung) {
            (Some(_), _) => "Lies nur `frage` und `auftrag` vor. Die `antwort` ist für dich: sag sie erst nach seinem eigenen Versuch. Dann `karte_bewerten`, gib `sitzung` mit.".into(),
            (None, Some(_)) => "Runde beendet. Sag, was die Karten jetzt halten, nie „gelernt“.".into(),
            (None, None) => "Nichts mehr zum Vorlesen. Karten mit Formeln oder Auswahl (`am_bildschirm`) warten in der App. Beende die Runde mit `beenden: true`, wenn du eine geöffnet hast.".into(),
        };
        pretty(&antwort)
    }

    /// Grades the card just said, 1 to 4. Refused unless it is a speakable card of today's round.
    pub fn karte_bewerten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let (Some(sitzung), Some(karte), Some(note)) = (
            e["sitzung"].as_str(),
            e["karte"].as_str(),
            e["note"].as_u64().and_then(|n| u8::try_from(n).ok()),
        ) else {
            return Err("Fehler: `sitzung`, `karte` und `note` (1 bis 4) angeben.".into());
        };
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        // Checked before the trail (a refused grade leaves no line there) and also for a dry run.
        // Checked before the trail (a refused grade leaves no line there) and also for a dry run.
        stimme::pruefe_bewerten(&self.vault, sitzung, karte, note, jetzt).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        self.review_spur("karte_bewerten", "neu", Some(karte), w)?;
        stimme::bewerten_stimme(&self.vault, sitzung, karte, note, jetzt).map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "hinweis": "Eingetragen wie eine Bewertung in der App. Weiter mit `karte_vorlesen` und derselben `sitzung`.",
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json, schreibe, FACH, THEMA};

    #[test]
    fn a_round_by_voice_goes_through_the_bridge_like_in_the_app() {
        let (d, w) = beispiel();
        let methode = "01M61H2E0000000000000000M1";
        let begriff = "01M61H2E0000000000000000B1";
        schreibe(
            d.path(),
            &format!("knoten/{methode}-m.md"),
            &format!("---\nid: {methode}\ntyp: knoten\nschema: 1\ntitel: M\nart: methode\nfach: {FACH}\nthemen:\n- {THEMA}\n---\n"),
        );
        schreibe(
            d.path(),
            &format!("knoten/{begriff}-b.md"),
            &format!("---\nid: {begriff}\ntyp: knoten\nschema: 1\ntitel: 'Impuls: Erhaltungsgröße'\nart: begriff\naussage: 'Bleibt ohne äußere Kraft gleich.'\nfach: {FACH}\nthemen:\n- {THEMA}\n---\nSymmetrie.\n"),
        );
        lern_core::heute::ensure_device(&w.vault).unwrap();
        lern_core::fortschritt::melde_stufe(
            &w.vault,
            methode,
            lern_core::fortschritt::Stufe::A,
            "test",
        )
        .unwrap();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        // A dry run only looks, also with `beenden`.
        let v = json(
            &w.karte_vorlesen(&json!({"beenden": true}), &trocken)
                .unwrap(),
        );
        assert!(v["sitzung"].is_null(), "{v}");
        // Not released: nothing is opened.
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w.karte_vorlesen(&json!({}), &Wunsch::default()).is_err());
        lern_core::bruecke::schreiben_setzen(&w.vault, true).unwrap();

        let r = json(&w.karte_vorlesen(&json!({}), &Wunsch::default()).unwrap());
        let sitzung = r["sitzung"].as_str().unwrap().to_string();
        let karte = r["karte"]["id"].as_str().unwrap().to_string();
        assert!(
            r["karte"]["frage"].as_str().unwrap().contains("Impuls"),
            "{r}"
        );
        let bewerte = |note: u64, k: &str| {
            w.karte_bewerten(
                &json!({"sitzung": sitzung, "karte": k, "note": note}),
                &Wunsch::default(),
            )
        };
        assert!(bewerte(3, "gibt-es-nicht").is_err());
        assert!(bewerte(7, &karte).is_err());
        bewerte(3, &karte).unwrap();
        assert!(bewerte(3, &karte).is_err(), "once per round");

        // The round and the grade left their lines in the trail; a refused grade none.
        let spur = |n: usize| json(&w.schreibspur(Some(n)).unwrap())["spur"].clone();
        let zeilen = spur(20);
        let von = |wz: &str, a: &str| {
            zeilen
                .as_array()
                .unwrap()
                .iter()
                .filter(|z| z["werkzeug"] == wz && z["aktion"] == a)
                .count()
        };
        assert_eq!(von("karte_vorlesen", "start"), 1, "{zeilen}");
        assert_eq!(von("karte_bewerten", "neu"), 1, "{zeilen}");
        let ende = json(
            &w.karte_vorlesen(
                &json!({"sitzung": sitzung, "beenden": true}),
                &Wunsch::default(),
            )
            .unwrap(),
        );
        assert_eq!(ende["wirkung"]["karten"], 1, "{ende}");
        assert_eq!(
            json(&w.schreibspur(Some(20)).unwrap())["spur"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|z| z["werkzeug"] == "karte_vorlesen" && z["aktion"] == "ende")
                .count(),
            1
        );
        // A closed round takes neither a grade, nor a card, nor a second end, and leaves no line.
        let vorher = json(&w.schreibspur(Some(20)).unwrap())["spur"]
            .as_array()
            .unwrap()
            .len();
        assert!(bewerte(3, &karte).is_err());
        assert!(w
            .karte_vorlesen(&json!({"sitzung": sitzung}), &Wunsch::default())
            .is_err());
        assert!(w
            .karte_vorlesen(
                &json!({"sitzung": sitzung, "beenden": true}),
                &Wunsch::default()
            )
            .is_err());
        assert_eq!(
            json(&w.schreibspur(Some(20)).unwrap())["spur"]
                .as_array()
                .unwrap()
                .len(),
            vorher
        );
        assert!(w.karte_bewerten(&json!({}), &Wunsch::default()).is_err());
    }
}
