//! The exercise started in the chat (0.7, K6b): „ich will Blatt 5 rechnen“. The core finds the
//! sheet and writes `wb_uebung_start`, from which the app opens the window of the exercise. The
//! lesson the same way (Z2b-K, Z-E1): `wb_lektion_start`. The verdict on his start at a part
//! (0.8 K2): `ansatz_bewerten`. The verdict on a step of the card chain (0.8.5 A2): `kette_bewerten`.

use lern_core::bretter::{plan, protokoll, uebung};
use lern_core::steuerung;
use serde_json::{json, Value};

use crate::bretter::fehler;
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

impl Werkzeuge {
    /// Dry, only which sheet it would be; else the line for the app.
    pub fn uebung_starten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let cortex = e["cortex"].as_str();
        self.schreiben_frei(w)?;
        if w.trocken {
            let funde = uebung::blatt_aus_text(&self.vault, cortex, text).map_err(fehler)?;
            let blaetter: Vec<&str> = funde.iter().map(|q| q.pfad.as_str()).collect();
            return pretty(&json!({ "blaetter": blaetter, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let theorie = e["theorie_zuerst"].as_bool().unwrap_or(false);
        let schreibort = match e["schreibort"].as_str() {
            None | Some("app") => uebung::Schreibort::App,
            Some("papier") => uebung::Schreibort::Papier,
            Some(andere) => {
                return Err(format!(
                    "Fehler: `schreibort` „{andere}“ ist unbekannt; nur `app` oder `papier`."
                ));
            }
        };
        let q = uebung::im_chat_mit_schreibort(
            &self.vault,
            cortex,
            text,
            theorie,
            schreibort,
            chrono::Local::now().fixed_offset(),
        )
        .map_err(fehler)?;
        let mut antwort = json!({
            "blatt": q.pfad,
            "datei": q.datei,
            "hinweis": if theorie {
                "Die App öffnet das Fenster der Übung mit diesem Blatt, „Erst die Theorie“ ist \
                 gewählt. Sag in einem Satz, dass er dort die Aufgaben wählt und auf Los drückt."
            } else {
                "Die App öffnet das Fenster der Übung mit diesem Blatt. Sag in einem Satz, dass \
                 er dort Aufgaben und Theorie zuerst wählt und auf Los drückt."
            },
        });
        if schreibort == uebung::Schreibort::Papier {
            antwort["schreibort"] = json!("papier");
        }
        pretty(&antwort)
    }

    /// 0.8 K2: the tutor's verdict on his start at an exercise part; the core writes
    /// `wb_ansatz` or climbs the help ladder and answers with what comes next.
    pub fn ansatz_bewerten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = e["brett"].as_str().ok_or("Fehler: `brett` fehlt.")?;
        let stimmt = e["stimmt"]
            .as_bool()
            .ok_or("Fehler: `stimmt` ist true oder false.")?;
        let satz = e["satz"].as_str().ok_or("Fehler: `satz` fehlt.")?;
        self.schreiben_frei(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let weiter = uebung::ansatz_bewerten(
            &self.vault,
            brett,
            stimmt,
            satz,
            chrono::Local::now().fixed_offset(),
        )
        .map_err(fehler)?;
        pretty(&json!({ "hinweis": weiter }))
    }

    /// 0.8.5 A2: the tutor's verdict on a step of the card chain; the core writes it.
    pub fn kette_bewerten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let schritt = e["schritt"].as_str().ok_or("Fehler: `schritt` fehlt.")?;
        let urteil = e["urteil"]
            .as_str()
            .filter(|u| ["allein", "nachfrage", "korrigiert"].contains(u))
            .ok_or("Fehler: `urteil` ist `allein`, `nachfrage` oder `korrigiert`.")?;
        self.schreiben_frei(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        steuerung::kette_urteil(
            &self.vault,
            chrono::Local::now().fixed_offset(),
            schritt,
            urteil,
            e["brett"].as_str(),
            e["thema"].as_str(),
            e["satz"].as_str(),
        )
        .map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "hinweis": "Bestätige es in einem Satz, ohne Frage; die App stellt den nächsten Schritt.",
        }))
    }

    /// PP4: the tutor's verdict on a follow-up to a mistake of a mock exam; the core writes it.
    pub fn nachuebung_bewerten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let probe: lern_core::Id = e["probe"]
            .as_str()
            .and_then(|p| p.parse().ok())
            .ok_or("Fehler: `probe` fehlt oder ist keine Kennung.")?;
        let nr = e["nr"].as_str().ok_or("Fehler: `nr` fehlt.")?;
        let urteil = e["urteil"]
            .as_str()
            .filter(|u| ["allein", "nachfrage", "korrigiert"].contains(u))
            .ok_or("Fehler: `urteil` ist `allein`, `nachfrage` oder `korrigiert`.")?;
        self.schreiben_frei(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        lern_core::nachuebung::bewerten(
            &self.vault,
            chrono::Local::now().fixed_offset(),
            probe,
            nr,
            urteil,
            e["brett"].as_str(),
            e["satz"].as_str(),
        )
        .map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "hinweis": "Bestätige es in einem Satz, ohne Frage; sag ihm bei `korrigiert` kurz, wie es richtig geht.",
        }))
    }

    /// Without `seite` only the sources found, for his choice; with it (and not dry) the line for
    /// the app. „frei ohne Quellen“ calls nothing.
    pub fn lektion_starten(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let was = e["was"].as_str().ok_or("Fehler: `was` fehlt.")?;
        let cortex = e["cortex"].as_str();
        let Some(seite) = e["seite"].as_str() else {
            let funde = plan::quellen_im_chat(&self.vault, cortex, was).map_err(fehler)?;
            let quellen: Vec<&str> = funde.iter().map(|q| q.pfad.as_str()).collect();
            return pretty(&json!({
                "quellen": quellen,
                "hinweis": "Nenn ihm diese Quellen (keine: sag, dass du im Cortex nichts gefunden \
                            hast) und frag: mit diesen Quellen, frei ohne Quellen, oder anpassen. \
                            Dann `lektion_starten` mit `seite` (wählt er nur einzelne Quellen, gib \
                            sie in `quellen` mit); bei frei planst du wie sonst.",
            }));
        };
        if !protokoll::LEKTION_SEITEN.contains(&seite) {
            return Err(
                "Fehler: `seite` ist `start` (mit diesen Quellen) oder `quellen` (anpassen)."
                    .into(),
            );
        }
        let auswahl: Option<Vec<String>> = match &e["quellen"] {
            Value::Null => None,
            Value::Array(a) => Some(
                a.iter()
                    .map(|v| {
                        v.as_str()
                            .map(str::to_string)
                            .ok_or("Fehler: `quellen` ist eine Liste von Pfaden oder Kennungen.")
                    })
                    .collect::<std::result::Result<Vec<_>, _>>()?,
            ),
            _ => return Err("Fehler: `quellen` ist eine Liste von Pfaden oder Kennungen.".into()),
        };
        self.schreiben_frei(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let funde = plan::im_chat(
            &self.vault,
            cortex,
            was,
            seite,
            auswahl.as_deref(),
            chrono::Local::now().fixed_offset(),
        )
        .map_err(fehler)?;
        let quellen: Vec<&str> = funde.iter().map(|q| q.pfad.as_str()).collect();
        pretty(&json!({
            "quellen": quellen,
            "hinweis": "Die App öffnet das Lektion-Fenster. Sag in einem Satz, dass er dort \
                        weitermacht.",
        }))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::schreiben::Wunsch;
    use crate::testhilfe::{beispiel, json as parse};

    #[test]
    fn kette_bewerten_validates_args_respects_write_switch_and_dry_run() {
        let (_d, w) = beispiel();
        w.vault.set_device("pc").unwrap();
        let echt = Wunsch::default();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };

        // Missing schritt or invalid urteil is rejected before touching the vault.
        assert!(w
            .kette_bewerten(&json!({"urteil": "allein"}), &echt)
            .is_err());
        assert!(w
            .kette_bewerten(&json!({"schritt": "s1", "urteil": "falsch"}), &echt)
            .is_err());

        // Write switch off -> refused.
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .kette_bewerten(&json!({"schritt": "s1", "urteil": "allein"}), &echt)
            .is_err());

        // Enable write switch: dry run does not save.
        lern_core::bruecke::schreiben_setzen(&w.vault, true).unwrap();
        let dry = parse(
            &w.kette_bewerten(&json!({"schritt": "s1", "urteil": "allein"}), &trocken)
                .unwrap(),
        );
        assert_eq!(dry["gespeichert"], false);
        assert_eq!(dry["trocken"], true);

        // Unknown step is rejected by core.
        assert!(w
            .kette_bewerten(
                &json!({
                    "schritt": "s-unbekannt",
                    "urteil": "nachfrage",
                    "brett": "b-1",
                    "thema": crate::testhilfe::THEMA,
                }),
                &echt,
            )
            .is_err());

        // Known formula node from the example vault is saved as a review.
        let res = parse(
            &w.kette_bewerten(
                &json!({
                    "schritt": "01M61H2D2M8Z9H78PY1GW8TQPM",
                    "urteil": "nachfrage",
                    "satz": "Kurz geholfen."
                }),
                &echt,
            )
            .unwrap(),
        );
        assert_eq!(res["gespeichert"], true);
    }

    #[test]
    fn nachuebung_bewerten_validates_args_and_handles_dry_run_and_write_guard() {
        let (_d, w) = beispiel();
        let echt = Wunsch::default();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let probe_id = lern_core::Id::new().to_string();

        // Invalid or missing probe/nr/urteil are rejected.
        assert!(w
            .nachuebung_bewerten(
                &json!({"probe": "keine-ulid", "nr": "1", "urteil": "allein"}),
                &echt
            )
            .is_err());
        assert!(w
            .nachuebung_bewerten(&json!({"probe": probe_id, "urteil": "allein"}), &echt)
            .is_err());
        assert!(w
            .nachuebung_bewerten(
                &json!({"probe": probe_id, "nr": "1", "urteil": "ungueltig"}),
                &echt
            )
            .is_err());

        // Write switch off -> refused.
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        assert!(w
            .nachuebung_bewerten(
                &json!({"probe": probe_id, "nr": "1", "urteil": "allein"}),
                &echt
            )
            .is_err());

        // Write switch on: dry run succeeds without writing.
        lern_core::bruecke::schreiben_setzen(&w.vault, true).unwrap();
        let dry = parse(
            &w.nachuebung_bewerten(
                &json!({"probe": probe_id, "nr": "1", "urteil": "korrigiert"}),
                &trocken,
            )
            .unwrap(),
        );
        assert_eq!(dry["gespeichert"], false);
        assert_eq!(dry["trocken"], true);
    }
}
