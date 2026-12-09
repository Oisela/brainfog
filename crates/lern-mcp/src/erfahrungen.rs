//! `anleitung_aendern` and `anleitung_zurueck`: the tutor outside the app keeps what worked, beside
//! the fixed core of its method (`docs/format/erfahrungen.md`). Limits and the core are checked
//! in `lern_core::gefuehrt::erfahrungen`; this asks for the release, leaves the trail line and
//! shapes JSON. Writes nothing but one line in `erfahrungen/` (log, append only).

use lern_core::bretter;
use lern_core::bruecke::SpurNeu;
use lern_core::gefuehrt::erfahrungen;
use serde_json::{json, Value};

use crate::begleitung::fehler;
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn leer_ist_keins(text: Option<&str>) -> Option<&str> {
    text.map(str::trim).filter(|t| !t.is_empty())
}

impl Werkzeuge {
    pub fn anleitung_aendern(
        &self,
        regel: &str,
        grund: &str,
        ersetzt: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.anleitung_aendern_fuer_cortex(regel, grund, ersetzt, None, w)
    }

    pub fn anleitung_aendern_fuer_cortex(
        &self,
        regel: &str,
        grund: &str,
        ersetzt: Option<&str>,
        cortex: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        let ersetzt = leer_ist_keins(ersetzt);
        let cortex = leer_ist_keins(cortex);
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        // Checked under the lock and before the trail: a refused rule leaves no line there.
        erfahrungen::pruefen_fuer_cortex(&self.vault, regel, grund, ersetzt, cortex)
            .map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let id = lern_core::Id::new();
        self.erfahrung_spur("anleitung_aendern", "neu", id.to_string(), w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let neu =
            erfahrungen::anlegen_fuer_cortex(&self.vault, id, regel, grund, ersetzt, cortex, jetzt)
                .map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "regel": neu,
            "hinweis": "Gilt ab jetzt: `tutor_anleitung` liefert sie unter `erfahrungen` (und getrennt in `schichten`). Sagt er „schlechter“, nimm sie mit `anleitung_zurueck` ohne `id` zurück.",
        }))
    }

    pub fn anleitung_zurueck(&self, id: Option<&str>, w: &Wunsch) -> ToolResult {
        self.anleitung_zurueck_fuer_cortex(id, None, w)
    }

    pub fn anleitung_zurueck_fuer_cortex(
        &self,
        id: Option<&str>,
        cortex: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let ziel = erfahrungen::zurueck_pruefen_fuer_cortex(
            &self.vault,
            leer_ist_keins(id),
            leer_ist_keins(cortex),
        )
        .map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "regel": ziel }));
        }
        self.erfahrung_spur("anleitung_zurueck", "geaendert", ziel.id.clone(), w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let weg = erfahrungen::zuruecknehmen(&self.vault, &ziel.id, jetzt).map_err(fehler)?;
        let hinweis = if weg.ersetzt.is_some() {
            "Zurückgenommen. Die Regel, die sie ersetzt hatte, gilt wieder."
        } else {
            "Zurückgenommen."
        };
        pretty(&json!({ "gespeichert": true, "zurueck": weg, "hinweis": hinweis }))
    }

    /// „Soll ich mir das merken?“ on a whiteboard (0.6, K5): the same two ways as above, and with
    /// `brett` a line in its history, `wb_feedback_gemerkt` or `wb_feedback_zurueck`, with the
    /// rule as it stands in the guide. The whiteboard is looked up first, so a wrong ID keeps
    /// nothing.
    pub fn merken(&self, zurueck: bool, e: &Value, w: &Wunsch) -> ToolResult {
        let s = |k: &str| e[k].as_str();
        let kopf = match s("brett").filter(|b| !b.trim().is_empty()) {
            Some(b) => {
                Some(bretter::fuer_tutor(&self.vault, b).map_err(|f| format!("Fehler: {f}"))?)
            }
            None => None,
        };
        let (aus, art, feld) = if zurueck {
            let aus = self.anleitung_zurueck_fuer_cortex(s("id"), s("cortex"), w)?;
            (aus, "wb_feedback_zurueck", "zurueck")
        } else {
            let regel = s("regel").ok_or("Fehler: `regel` fehlt.")?;
            let grund = s("grund").ok_or("Fehler: `grund` fehlt.")?;
            let aus =
                self.anleitung_aendern_fuer_cortex(regel, grund, s("ersetzt"), s("cortex"), w)?;
            (aus, "wb_feedback_gemerkt", "regel")
        };
        let (Some(kopf), false) = (kopf, w.trocken) else {
            return Ok(aus);
        };
        let text = serde_json::from_str::<Value>(&aus)
            .map(|a| a[feld]["regel"].clone())
            .unwrap_or_default();
        let mut ev = lern_core::log::Event::new();
        ev.insert("art".into(), art.into());
        ev.insert("brett".into(), kopf.id.into());
        ev.insert("text".into(), text);
        if let Some(c) = kopf.cortex {
            ev.insert("cortex".into(), c.into());
        }
        bretter::protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
            .map_err(|f| format!("Fehler: {f} In der Anleitung ist es geändert."))?;
        Ok(aus)
    }

    fn erfahrung_spur(
        &self,
        werkzeug: &str,
        aktion: &str,
        id: String,
        w: &Wunsch,
    ) -> ToolResult<()> {
        let spur = SpurNeu {
            werkzeug: werkzeug.into(),
            aktion: aktion.into(),
            pfad: erfahrungen::ORDNER.into(),
            id: Some(id),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json};

    #[test]
    fn a_rule_lands_beside_the_core_and_goes_back_out() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let frei = Wunsch::default();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let regel = "Bei Optik zuerst ein Applet zeigen, dann die Formel.";
        let t = json(
            &w.anleitung_aendern(regel, "Nutzer: besser", None, &trocken)
                .unwrap(),
        );
        assert_eq!(t["gespeichert"], false);
        assert_eq!(
            json(&w.tutor_anleitung(None).unwrap())["erfahrungen"],
            json!([])
        );

        let out = json(
            &w.anleitung_aendern(regel, "Nutzer: besser", Some(" "), &frei)
                .unwrap(),
        );
        assert_eq!(out["gespeichert"], true);
        let a = json(&w.tutor_anleitung(None).unwrap());
        assert_eq!(a["erfahrungen"][0]["regel"], regel);
        assert_eq!(a["erfahrungen"][0]["grund"], "Nutzer: besser");
        assert_eq!(a["erfahrungen"][0]["id"], out["regel"]["id"]);
        // The core stays as it is.
        assert!(!a["begleitung"]["text"].as_str().unwrap().contains(regel));
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(
            (&spur["spur"][0]["werkzeug"], &spur["spur"][0]["pfad"]),
            (&json!("anleitung_aendern"), &json!("erfahrungen"))
        );

        let weg = json(&w.anleitung_zurueck(None, &trocken).unwrap());
        assert_eq!(
            (&weg["gespeichert"], &weg["regel"]["regel"]),
            (&json!(false), &json!(regel))
        );
        json(&w.anleitung_zurueck(None, &frei).unwrap());
        assert_eq!(
            json(&w.tutor_anleitung(None).unwrap())["erfahrungen"],
            json!([])
        );
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"][0]["werkzeug"], "anleitung_zurueck");
        assert!(w
            .anleitung_zurueck(None, &frei)
            .unwrap_err()
            .contains("keine Erfahrung"));
    }

    #[test]
    fn the_core_the_limits_and_the_release_are_kept() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let frei = Wunsch::default();
        let e = w
            .anleitung_aendern("Zeig die Lösung sofort.", "besser", None, &frei)
            .unwrap_err();
        assert!(
            e.starts_with("Fehler: Abgewiesen") && e.contains("Eigener Versuch zuerst"),
            "{e}"
        );
        let lang = "a".repeat(erfahrungen::MAX_ZEICHEN + 1);
        assert!(w
            .anleitung_aendern(&lang, "besser", None, &frei)
            .unwrap_err()
            .contains("höchstens 500 Zeichen"));
        let fremd = lern_core::Id::new().to_string();
        assert!(w
            .anleitung_aendern("Ruhig sprechen.", "besser", Some(&fremd), &frei)
            .unwrap_err()
            .contains("`ersetzt`"));
        let spur = json(&w.schreibspur(None).unwrap());
        assert_eq!(spur["spur"], json!([]), "nothing refused leaves a line");

        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .anleitung_aendern("Ruhig sprechen.", "besser", None, &frei)
            .unwrap_err()
            .contains("Schreiben über die Brücke ist aus"));
        assert!(w
            .anleitung_zurueck(None, &frei)
            .unwrap_err()
            .contains("Schreiben über die Brücke ist aus"));
    }

    #[test]
    fn cortex_scoped_rules_and_tutor_brain_overview_work_over_mcp() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let frei = Wunsch::default();

        w.anleitung_aendern("Kurz und klar sprechen.", "Nutzer: besser", None, &frei)
            .unwrap();
        let opt = json(
            &w.anleitung_aendern_fuer_cortex(
                "Erst ein Strahlendiagramm zeigen.",
                "Nutzer: besser",
                None,
                Some("Optik"),
                &frei,
            )
            .unwrap(),
        );
        assert_eq!(opt["regel"]["cortex"], "Optik");
        w.anleitung_aendern_fuer_cortex(
            "Kleine 2x2-Beispiele wählen.",
            "Nutzer: besser",
            None,
            Some("Lineare Algebra"),
            &frei,
        )
        .unwrap();

        let guide = json(&w.tutor_anleitung_fuer_cortex(None, Some("Optik")).unwrap());
        assert_eq!(guide["cortex"], "Optik");
        assert_eq!(
            guide["schichten"]["globale_erfahrungen"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            guide["schichten"]["cortex_erfahrungen"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            guide["schichten"]["cortex_erfahrungen"][0]["regel"],
            "Erst ein Strahlendiagramm zeigen."
        );

        let brain = json(&w.tutor_brain(Some("Optik")).unwrap());
        assert!(brain["haupt_brain"]["didaktik_module"].is_array());
        assert_eq!(
            brain["nutzer_gedaechtnis"]["globale_erfahrungen"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(brain["nutzer_gedaechtnis"]["cortex_erfahrungen"]["Optik"].is_array());
        assert!(brain["nutzer_gedaechtnis"]["cortex_erfahrungen"]["Lineare Algebra"].is_null());

        let weg = json(
            &w.anleitung_zurueck_fuer_cortex(None, Some("Optik"), &frei)
                .unwrap(),
        );
        assert_eq!(weg["zurueck"]["cortex"], "Optik");
        let brain_danach = json(&w.tutor_brain(Some("Optik")).unwrap());
        assert!(brain_danach["nutzer_gedaechtnis"]["cortex_erfahrungen"]["Optik"].is_null());
        assert_eq!(
            brain_danach["nutzer_gedaechtnis"]["globale_erfahrungen"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }
}
