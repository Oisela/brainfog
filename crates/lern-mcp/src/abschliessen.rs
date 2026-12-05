//! Closing a whiteboard (0.7, K5): what stuck, as one line `wb_abschluss` in its history and
//! nothing on the board. The core checks the lists (`bretter::protokoll`).

use lern_core::bretter::{self, protokoll};
use serde_json::{json, Value};

use crate::bretter::{ereignis, fehler};
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

impl Werkzeuge {
    /// The three lists and the picture that helped, for the brain of 0.8.
    pub fn abschluss_festhalten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        // The core knows the plan, also an ended one; the tutor never does (#592, Soll 2).
        // Only a lesson or exercise counts: a free plan just structured an answer (#644).
        let plan = bretter::plan::stand(&self.vault, &kopf.id)
            .map_err(fehler)?
            .filter(|s| s.ablauf != "frei")
            .map(|s| s.plan);
        // In a lesson or exercise the lists come from his answers in the log, not from the
        // tutor (Z2b-K, Z-E4: over the API he found none of 24 answers).
        let (allein, mit_hilfe, offen) =
            match bretter::plan::haengen_blieb(&self.vault, &kopf.id).map_err(fehler)? {
                Some(h) => (json!(h.allein), json!(h.mit_hilfe), json!(h.offen)),
                None => (
                    e["allein"].clone(),
                    e["mit_hilfe"].clone(),
                    e["offen"].clone(),
                ),
            };
        // LK3: how he did the sketch's probe, from the log; the tutor never sets it.
        let ziel = bretter::plan::ziel_stand(&self.vault, &kopf.id).map_err(fehler)?;
        // KW9b: and the tile it was about, so „Wirkt“ can count a probe done alone.
        let kachel = bretter::plan::probe_kachel(&self.vault, &kopf.id).map_err(fehler)?;
        let ev = ereignis(&[
            ("art", &json!("wb_abschluss")),
            ("ziel", &json!(ziel)),
            ("kachel", &json!(kachel)),
            ("brett", &json!(kopf.id)),
            ("allein", &allein),
            ("mit_hilfe", &mit_hilfe),
            ("offen", &offen),
            ("gedankenbild", &e["gedankenbild"]),
            ("plan", &json!(plan)),
        ]);
        let _sperre = self.sperre(w)?;
        protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
            .map_err(fehler)?;
        pretty(
            &json!({ "gespeichert": true, "allein": allein, "mit_hilfe": mit_hilfe, "offen": offen }),
        )
    }
}
