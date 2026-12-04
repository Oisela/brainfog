//! The slip at the right edge (0.8, I1): the four tools of the tutor, thin over
//! `lern_core::bretter::zettel`, on the open whiteboard like the questions at the start.

use lern_core::bretter::{self, protokoll::ZettelArt, zettel};
use serde_json::{json, Value};

use crate::bretter::fehler;
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

impl Werkzeuge {
    /// `zettel_eintrag`, `zettel_aendern`, `zettel_abhaken`, `zettel_zeigen`.
    pub fn zettel(&self, name: &str, e: &Value, w: &Wunsch) -> ToolResult {
        let id = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        self.schreiben_frei(w)?;
        let kopf = bretter::fuer_tutor(&self.vault, id).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let b = kopf.id.as_str();
        let jetzt = chrono::Local::now().fixed_offset();
        let _sperre = self.sperre(w)?;
        let antwort = match name {
            "zettel_eintrag" => {
                let (eintrag, nummer) =
                    zettel::anlegen(&self.vault, b, e, jetzt).map_err(fehler)?;
                json!({ "gespeichert": true, "eintrag": eintrag, "nummer": nummer })
            }
            "zettel_aendern" => {
                zettel::aendern(&self.vault, b, e, jetzt).map_err(fehler)?;
                json!({ "gespeichert": true })
            }
            "zettel_abhaken" => {
                zettel::abhaken(&self.vault, b, e, jetzt).map_err(fehler)?;
                json!({ "gespeichert": true })
            }
            _ => {
                let offen = e["offen"].as_bool().ok_or("Fehler: `offen` fehlt.")?;
                let art: Option<ZettelArt> = match &e["zettelart"] {
                    Value::Null => None,
                    a => Some(
                        serde_json::from_value(a.clone())
                            .map_err(|_| "Fehler: `zettelart` ist `vorwissen` oder `frage`.")?,
                    ),
                };
                zettel::zeigen(&self.vault, b, offen, art, jetzt).map_err(fehler)?;
                json!({ "gespeichert": true })
            }
        };
        // What the slip shows now, so the tutor knows what is still open without asking.
        let stand = zettel::stand(&self.vault, b).map_err(fehler)?;
        let mut antwort = antwort;
        antwort["zettel"] = json!(stand);
        pretty(&antwort)
    }
}
