//! The open questions of the tutor (0.7, K3): In eigenen Worten, Feynman, Was wäre wenn, and what
//! he knew of each. Lines in the history of the whiteboard and nothing on the board; the core
//! checks them, counts the attempt and knows which points are still empty (`bretter::protokoll`).

use lern_core::bretter::{self, protokoll};
use lern_core::Id;
use serde_json::{json, Value};

use crate::bretter::{ereignis, fehler};
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

impl Werkzeuge {
    /// An open question: a line `wb_frage_offen` with a new `frage` ID. The app shows it in the
    /// tutor window, with the empty points of „In eigenen Worten“.
    pub fn frage_offen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gestellt": false, "trocken": true }));
        }
        let frage = Id::new().to_string();
        // The lesson running on the board (K4), so 0.8 knows the question belongs to it.
        let plan = bretter::plan::laufender_plan(&self.vault, &kopf.id).map_err(fehler)?;
        let ev = ereignis(&[
            ("art", &json!("wb_frage_offen")),
            ("brett", &json!(kopf.id)),
            ("frage", &json!(frage)),
            ("form", &e["form"]),
            ("text", &e["text"]),
            ("punkte", &e["punkte"]),
            ("kachel", &e["kachel"]),
            ("probe", &e["probe"]),
            ("plan", &json!(plan)),
        ]);
        let _sperre = self.sperre(w)?;
        protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
            .map_err(fehler)?;
        pretty(&json!({
            "gestellt": true,
            "frage": frage,
            "hinweis": "Die Frage steht im Tutor-Fenster. Gib jetzt ab; halte seine Antwort danach mit `frage_bewerten` fest.",
        }))
    }

    /// What he knew of an open question: a line `wb_frage_bewertet`. Back come the attempt the
    /// core counted and the points still empty, so the tutor asks only for those.
    pub fn frage_bewerten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        // Without `frage` the open one: the chat of his next turn does not carry the ID (Z-E6).
        let offen = protokoll::offene_frage(&self.vault, &kopf.id).map_err(fehler)?;
        let frage = match e["frage"].as_str() {
            Some(f) => f.to_string(),
            None => offen
                .and_then(|(f, _)| Some(f.get("frage")?.as_str()?.to_string()))
                .ok_or("Fehler: Auf diesem Whiteboard wartet keine offene Frage; nenne `frage`.")?,
        };
        let frage = frage.as_str();
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let ev = ereignis(&[
            ("art", &json!("wb_frage_bewertet")),
            ("brett", &json!(kopf.id)),
            ("frage", &json!(frage)),
            ("urteil", &e["urteil"]),
            ("punkt", &e["punkt"]),
            ("text", &e["text"]),
            ("thema", &e["thema"]),
        ]);
        let _sperre = self.sperre(w)?;
        protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
            .map_err(fehler)?;
        let versuch = protokoll::lesen(&self.vault, Some(&kopf.id))
            .map_err(fehler)?
            .last()
            .and_then(|z| z.get("versuch").cloned());
        let leer: Vec<Value> = protokoll::leere_punkte(&self.vault, &kopf.id, frage)
            .map_err(fehler)?
            .into_iter()
            .map(|(punkt, text)| json!({ "punkt": punkt, "text": text }))
            .collect();
        pretty(&json!({ "gespeichert": true, "versuch": versuch, "leer": leer }))
    }
}
