//! The questions at the start (0.7, K7): one line `wb_einstieg` that names them, with the mark of
//! the topic (`quelle`), and nothing on the board. The core checks that each was asked on this
//! whiteboard (`bretter::protokoll`).

use lern_core::bretter::{self, protokoll};
use serde_json::{json, Value};

use crate::bretter::{ereignis, fehler};
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

impl Werkzeuge {
    /// Which questions came at the start, for the brain of 0.8; what he knew follows from the
    /// answers to them.
    pub fn einstieg_festhalten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        // The lesson running on the board (K4), from the core like `frage_offen`, not the tutor.
        let plan = bretter::plan::laufender_plan(&self.vault, &kopf.id).map_err(fehler)?;
        let ev = ereignis(&[
            ("art", &json!("wb_einstieg")),
            ("brett", &json!(kopf.id)),
            ("fragen", &e["fragen"]),
            ("uebersprungen", &e["uebersprungen"]),
            ("satz", &e["satz"]),
            ("abgefragt", &e["abgefragt"]),
            ("uebersprungene", &e["uebersprungene"]),
            ("quelle", &e["quelle"]),
            ("plan", &json!(plan)),
        ]);
        let _sperre = self.sperre(w)?;
        protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
            .map_err(fehler)?;
        pretty(&json!({ "gespeichert": true }))
    }
}
