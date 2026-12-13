//! Archiving lessons over the bridge (`lern_core::archiv`, `docs/format/archiv.md`). Nothing is
//! deleted; the same call with `archiviert: false` brings lessons back.

use lern_core::archiv::{self, Ziel};
use lern_core::bruecke::{self, SpurNeu};
use lern_core::Id;
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn fehler(e: impl std::fmt::Display) -> String {
    format!("Fehler: {e}")
}

fn id(text: &str, feld: &str) -> ToolResult<Id> {
    text.trim()
        .parse()
        .map_err(|_| format!("Fehler: `{feld}` braucht eine gültige ID."))
}

impl Werkzeuge {
    /// Archives (`archiviert` missing or true) or restores the lessons of one subject, one topic
    /// or a list of lesson IDs. `trocken` lists what would change.
    pub fn lektionen_archivieren(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let an = e["archiviert"].as_bool().unwrap_or(true);
        let ziel = match (
            e["fach"].as_str(),
            e["thema"].as_str(),
            e["lektionen"].as_array(),
        ) {
            (Some(f), None, None) => Ziel::Fach(id(&self.fach(f)?.id, "fach")?),
            (None, Some(t), None) => Ziel::Thema(id(t, "thema")?),
            (None, None, Some(l)) if !l.is_empty() => Ziel::Lektionen(
                l.iter()
                    .map(|x| id(x.as_str().unwrap_or_default(), "lektionen"))
                    .collect::<ToolResult<_>>()?,
            ),
            _ => {
                return Err(
                    "Fehler: Genau eines von `fach` (ID oder Kürzel), `thema` (ID) und \
                    `lektionen` (Liste von IDs) angeben."
                        .into(),
                )
            }
        };
        self.schreiben_frei(w)?;
        let quelle = if w.client.as_deref() == Some(crate::tutor::CLIENT) {
            "tutor"
        } else {
            "bruecke"
        };
        let _sperre = if w.trocken {
            None
        } else {
            Some(self.sperre(w)?)
        };
        let treffer =
            archiv::aendern(&self.vault, &ziel, an, Some(quelle), true).map_err(fehler)?;
        let gespeichert = if !w.trocken && !treffer.is_empty() {
            let spur = SpurNeu {
                werkzeug: "lektionen_archivieren".into(),
                aktion: "neu".into(),
                pfad: "journal".into(),
                client: w.client.clone(),
                ..SpurNeu::default()
            };
            bruecke::spur_anhaengen(&self.vault, &spur)
                .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
            archiv::aendern(&self.vault, &ziel, an, Some(quelle), false).map_err(fehler)?;
            true
        } else {
            false
        };
        let liste: Vec<Value> = treffer
            .iter()
            .map(|t| json!({ "id": t.id.to_string(), "titel": t.titel }))
            .collect();
        pretty(&json!({
            "gespeichert": gespeichert,
            "trocken": w.trocken,
            "archiviert": an,
            "anzahl": liste.len(),
            "lektionen": liste,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::objekte::{self, Typ};

    fn bruecke() -> Wunsch {
        Wunsch::default()
    }

    #[test]
    fn archive_and_restore_over_the_bridge() {
        let d = tempfile::tempdir().unwrap();
        let v = lern_core::Vault::init(d.path()).unwrap();
        v.set_device("pc").unwrap();
        let fach = objekte::create(&v, Typ::Fach, "Optik", None)
            .unwrap()
            .id()
            .unwrap();
        let l = objekte::create(&v, Typ::Lektion, "Linsen", Some(fach))
            .unwrap()
            .id()
            .unwrap();
        let w = Werkzeuge::new(v.clone());
        let e = json!({"fach": fach.to_string()});

        // Without permission nothing is written; a dry run is always allowed.
        lern_core::bruecke::schreiben_setzen(&v, false).unwrap();
        assert!(w.lektionen_archivieren(&e, &bruecke()).is_err());
        let trocken = Wunsch {
            trocken: true,
            ..bruecke()
        };
        let a: Value =
            serde_json::from_str(&w.lektionen_archivieren(&e, &trocken).unwrap()).unwrap();
        assert_eq!(a["anzahl"], 1);
        assert_eq!(objekte::list(&v, Typ::Lektion).unwrap().0.len(), 1);

        lern_core::bruecke::schreiben_setzen(&v, true).unwrap();
        let a: Value =
            serde_json::from_str(&w.lektionen_archivieren(&e, &bruecke()).unwrap()).unwrap();
        assert_eq!(a["gespeichert"], true);
        assert!(objekte::list(&v, Typ::Lektion).unwrap().0.is_empty());

        let zurueck = json!({"lektionen": [l.to_string()], "archiviert": false});
        w.lektionen_archivieren(&zurueck, &bruecke()).unwrap();
        assert_eq!(objekte::list(&v, Typ::Lektion).unwrap().0.len(), 1);

        assert!(w.lektionen_archivieren(&json!({}), &bruecke()).is_err());
        assert!(w
            .lektionen_archivieren(&json!({"fach": "x", "thema": "y"}), &bruecke())
            .is_err());
    }
}
