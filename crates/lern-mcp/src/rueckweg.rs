//! The way back from the lead to the app: feedback status and answers, and the list of ideas
//! in `ideen.md`. The rules (which lines change, atomic writes, symlinks) live in `lern-core`;
//! these tools only check the folder and shape JSON.
//!
//! Writes, on purpose and nothing else: `feedback_beantworten` changes `status`, `antwort`
//! and `antwort_am` of one real file directly in `eingang/feedback/`; `idee_vorschlagen`
//! appends a new idea with `status: vorschlag` to `ideen.md` and never changes or removes one;
//! `features_schreiben` replaces `features.json` as a whole, only with the `stand` it read.

use std::path::Path;

use lern_core::bruecke::{self, SpurNeu};
use lern_core::features;
use lern_core::feedback::{self, FeedbackEintrag, FeedbackStatus};
use lern_core::ideen::{self, Idee};
use serde_json::{json, Value};

use crate::bauen::vault_ordner;
use crate::schreiben::{stand_pruefen, Bisher, Wunsch};
use crate::werkzeuge::{fehler, pretty, ToolResult, Werkzeuge};

/// Marks ideas proposed over MCP (`quelle: mcp`).
const QUELLE: &str = "mcp";
const FEEDBACK_ORDNER: [&str; 2] = ["eingang", "feedback"];

fn feedback_json(e: &FeedbackEintrag) -> Value {
    let mut v = json!({
        "id": e.id,
        "titel": e.titel,
        "art": e.art.map(feedback::Art::as_str),
        "status": e.status.as_str(),
        "erstellt": e.erstellt,
        "ansicht": e.ansicht,
        "antwort": e.antwort,
        "antwort_am": e.antwort_am,
    });
    // Only when set: a `text: null` would read as "no text" to a model.
    for (key, wert) in [
        ("feature", &e.feature),
        ("unterpunkt", &e.unterpunkt),
        ("neuerung", &e.neuerung),
        ("text", &e.text),
    ] {
        if let Some(w) = wert {
            v[key] = json!(w);
        }
    }
    v
}

fn idee_json(i: &Idee) -> Value {
    json!({
        "id": i.id,
        "titel": i.titel,
        "status": i.status,
        "prio": i.prio,
        "quelle": i.quelle,
        "text": i.text,
        "zeile": i.zeile,
    })
}

impl Werkzeuge {
    /// `eingang/feedback/` must be a real folder; a link there is an error, not an empty list.
    fn feedback_ordner_pruefen(&self) -> ToolResult<()> {
        let pfad = self.vault.path("eingang/feedback");
        let da = std::fs::symlink_metadata(self.vault.path("eingang")).is_ok()
            && std::fs::symlink_metadata(&pfad).is_ok();
        if da && vault_ordner(&self.vault, &FEEDBACK_ORDNER).is_none() {
            return Err(
                "Fehler: eingang/feedback/ ist kein echter Ordner im Vault (symbolischer Link?)."
                    .into(),
            );
        }
        Ok(())
    }

    pub fn feedback_liste(&self, offen: bool, status: Option<&str>) -> ToolResult {
        let status = match status.map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => Some(FeedbackStatus::aus_text(s).ok_or_else(|| {
                format!(
                    "Fehler: status `{s}` ist unbekannt (neu, geplant, in-arbeit, erledigt, verworfen)."
                )
            })?),
            None => None,
        };
        self.feedback_ordner_pruefen()?;
        let liste = feedback::feedback_liste(&self.vault).map_err(fehler("Feedback"))?;
        let liste: Vec<Value> = liste
            .iter()
            .filter(|e| !offen || !e.status.abgeschlossen())
            .filter(|e| status.is_none_or(|s| e.status == s))
            .map(feedback_json)
            .collect();
        pretty(&json!({
            "anzahl": liste.len(),
            "feedback": liste,
            "hinweis": "Den ganzen Text (Markierungen, Debug, Konsolenfehler) liefert `lies` mit der id.",
        }))
    }

    pub fn feedback_beantworten(
        &self,
        id: &str,
        status: &str,
        antwort: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let status = FeedbackStatus::aus_text(status).ok_or_else(|| {
            format!(
                "Fehler: status `{}` ist unbekannt (neu, geplant, in-arbeit, erledigt, verworfen).",
                status.trim()
            )
        })?;
        self.feedback_ordner_pruefen()?;
        if w.trocken {
            let (pfad, _) = feedback::antwort_pruefen(&self.vault, id, antwort)
                .map_err(fehler("Feedback beantworten"))?;
            return pretty(&json!({
                "pfad": relativ(self.vault.root(), &pfad),
                "gespeichert": false,
                "trocken": true,
                "hinweis": "Trockenlauf ohne Fehler, nichts gespeichert.",
            }));
        }
        let _sperre = self.sperre(w)?;
        let (datei, _) = feedback::antwort_pruefen(&self.vault, id, antwort)
            .map_err(fehler("Feedback beantworten"))?;
        let vorher = std::fs::read(&datei).map_err(|e| format!("Fehler: {e}"))?;
        let (pfad, e) = feedback::feedback_beantworten(&self.vault, id, status, antwort)
            .map_err(fehler("Feedback beantworten"))?;
        let geschrieben = std::fs::read(&pfad).unwrap_or_default();
        let mut out = feedback_json(&e);
        out["pfad"] = json!(relativ(self.vault.root(), &pfad));
        self.spur_oder_zurueck(
            SpurNeu {
                werkzeug: "feedback_beantworten".into(),
                aktion: "geantwortet".into(),
                pfad: relativ(self.vault.root(), &pfad),
                id: Some(e.id.clone()),
                client: w.client.clone(),
                ..SpurNeu::default()
            },
            &pfad,
            &geschrieben,
            Some(&vorher),
        )?;
        out["hinweis"] = json!(
            "Nur status, antwort und antwort_am geändert. Die App zeigt die Antwort unter Bau › Feedback."
        );
        pretty(&out)
    }

    pub fn ideen_liste(&self, status: Option<&str>) -> ToolResult {
        let alle = ideen::lies(&self.vault).map_err(fehler("Ideen"))?;
        let status = status
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let liste: Vec<Value> = alle
            .ideen
            .iter()
            .filter(|i| status.as_ref().is_none_or(|s| &i.status == s))
            .map(idee_json)
            .collect();
        pretty(&json!({
            "datei": ideen::DATEI,
            "vorhanden": alle.vorhanden,
            "anzahl": liste.len(),
            "ideen": liste,
            "kaputt": alle.kaputt.iter().map(|k| json!({"zeile": k.zeile, "grund": k.grund})).collect::<Vec<_>>(),
            "status_werte": ideen::STATUS,
        }))
    }

    pub fn idee_vorschlagen(
        &self,
        titel: &str,
        text: &str,
        prio: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let prio = prio.map(str::trim).filter(|p| !p.is_empty());
        if w.trocken {
            let g = ideen::idee_planen(&self.vault, titel, text, prio, QUELLE)
                .map_err(fehler("Idee"))?;
            let mut out = idee_json(&g.idee);
            out["gespeichert"] = json!(false);
            out["trocken"] = json!(true);
            return pretty(&out);
        }
        let _sperre = self.sperre(w)?;
        let datei = self.vault.root().join(ideen::DATEI);
        let vorher = std::fs::read(&datei).ok();
        let g = ideen::idee_vorschlagen(&self.vault, titel, text, prio, QUELLE)
            .map_err(fehler("Idee"))?;
        let geschrieben = std::fs::read(&datei).unwrap_or_default();
        self.spur_oder_zurueck(
            SpurNeu {
                werkzeug: "idee_vorschlagen".into(),
                aktion: "neu".into(),
                pfad: ideen::DATEI.into(),
                id: Some(g.idee.id.clone()),
                client: w.client.clone(),
                ..SpurNeu::default()
            },
            &datei,
            &geschrieben,
            vorher.as_deref(),
        )?;
        let mut out = idee_json(&g.idee);
        out["datei"] = json!(ideen::DATEI);
        out["hinweis"] = json!(
            "Als Vorschlag angelegt (status: vorschlag). Ob und wann sie gebaut wird, entscheiden der Nutzer und die Leitung."
        );
        pretty(&out)
    }

    /// `features.json` as the app shows it, with the `stand` a change needs.
    pub fn features_liste(&self) -> ToolResult {
        let roh = features::roh(&self.vault).map_err(fehler("Features"))?;
        let f = features::lies(&self.vault).map_err(fehler("Features"))?;
        let mut out = serde_json::to_value(&f).map_err(|e| format!("Fehler: {e}"))?;
        out["datei"] = json!(features::DATEI);
        out["vorhanden"] = json!(f.vorhanden);
        out["stand"] = json!(roh.as_deref().map(bruecke::stand));
        out["status_werte"] = json!(features::STATUS);
        out["hinweis"] = json!("Kommentare des Nutzers dazu liefert `feedback_liste` (Felder `feature`, `unterpunkt`).");
        pretty(&out)
    }

    /// Writes the whole `features.json`, checked like reading it. A change needs `aendern` and
    /// the `stand` from `features_liste`; the old version goes to `papierkorb/mcp/`.
    pub fn features_schreiben(&self, text: &str, w: &Wunsch) -> ToolResult {
        self.schreiben_frei(w)?;
        let f = features::aus_text(text).map_err(fehler("Features"))?;
        let neu = features::als_text(&f).map_err(fehler("Features"))?;
        let _sperre = self.sperre(w)?;
        let alt = features::roh(&self.vault).map_err(fehler("Features"))?;
        let stand_alt = alt.as_deref().map(bruecke::stand);
        match (&stand_alt, w.aendern) {
            (Some(s), false) => {
                return Err(format!(
                    "Fehler: {} gibt es schon (stand {s}). Nichts wird still überschrieben: mit `aendern: true` und `stand: {s}` schicken.",
                    features::DATEI
                ))
            }
            (Some(s), true) => stand_pruefen(features::DATEI, s, w)?,
            (None, true) => {
                return Err(format!(
                    "Fehler: `aendern` braucht etwas Bestehendes, aber {} gibt es nicht.",
                    features::DATEI
                ))
            }
            (None, false) => {}
        }
        let stand = bruecke::stand(neu.as_bytes());
        let mut out = json!({
            "datei": features::DATEI,
            "anzahl": f.features.len(),
            "stand": stand,
        });
        if w.trocken {
            out["gespeichert"] = json!(false);
            out["trocken"] = json!(true);
            return pretty(&out);
        }
        let bisher = alt
            .as_deref()
            .zip(stand_alt.as_deref())
            .map(|(bytes, stand)| Bisher {
                bytes,
                stand,
                sichern: true,
            });
        let vorher = self.ablegen(
            "features_schreiben",
            features::DATEI,
            None,
            neu.as_bytes(),
            bisher,
            w,
        )?;
        out["gespeichert"] = json!(true);
        out["vorher"] = json!(vorher);
        pretty(&out)
    }
}

/// `pfad` relative to the vault with `/`, for answers that look the same on every system.
fn relativ(root: &Path, pfad: &Path) -> String {
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let pfad = pfad.canonicalize().unwrap_or_else(|_| pfad.to_path_buf());
    pfad.strip_prefix(&root)
        .unwrap_or(&pfad)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use crate::schreiben::Wunsch;
    use crate::testhilfe::{beispiel, json, schreibe};

    const ID: &str = "01JD0000000000000000000001";

    fn jetzt() -> Wunsch {
        Wunsch::default()
    }

    fn feedback_text(id: &str) -> String {
        format!("---\nid: {id}\ntyp: feedback\nschema: 1\ntitel: Knopf zu hoch\nerstellt: 2026-10-30T09:00:00+01:00\nart: aussehen\n---\nKnopf zu hoch\n")
    }

    #[test]
    fn feedback_is_listed_and_answered() {
        let (d, w) = beispiel();
        let leer = json(&w.feedback_liste(false, None).unwrap());
        assert_eq!(leer["anzahl"], 0);
        let rel = format!("eingang/feedback/{ID}-knopf.md");
        schreibe(d.path(), &rel, &feedback_text(ID));
        let liste = json(&w.feedback_liste(true, None).unwrap());
        assert_eq!(liste["feedback"][0]["id"], ID);
        assert_eq!(liste["feedback"][0]["status"], "neu");
        assert_eq!(liste["feedback"][0]["art"], "aussehen");

        let out = json(
            &w.feedback_beantworten(ID, "erledigt", Some("Behoben in 0.4.2."), &jetzt())
                .unwrap(),
        );
        assert_eq!(out["status"], "erledigt");
        assert_eq!(out["antwort"], "Behoben in 0.4.2.");
        assert_eq!(out["pfad"], rel);
        assert!(out["antwort_am"].is_string());
        let neu = std::fs::read_to_string(d.path().join(&rel)).unwrap();
        assert_eq!(
            neu,
            feedback_text(ID).replace(
                "art: aussehen\n---",
                &format!(
                    "art: aussehen\nstatus: erledigt\nantwort: Behoben in 0.4.2.\nantwort_am: {}\n---",
                    out["antwort_am"].as_str().unwrap()
                )
            )
        );

        assert_eq!(json(&w.feedback_liste(true, None).unwrap())["anzahl"], 0);
        assert_eq!(
            json(&w.feedback_liste(false, Some("erledigt")).unwrap())["anzahl"],
            1
        );
        assert!(w.feedback_liste(false, Some("fertig")).is_err());
        assert!(w
            .feedback_beantworten(ID, "fertig", None, &jetzt())
            .is_err());
        let vorher = std::fs::read_to_string(d.path().join(&rel)).unwrap();
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let out = json(
            &w.feedback_beantworten(ID, "neu", Some("x"), &trocken)
                .unwrap(),
        );
        assert_eq!(out["gespeichert"], false);
        assert_eq!(
            std::fs::read_to_string(d.path().join(&rel)).unwrap(),
            vorher
        );
        assert!(json(&w.schreibspur(None).unwrap())["spur"][0]["werkzeug"]
            .as_str()
            .unwrap()
            .contains("feedback"));
        assert!(w
            .feedback_beantworten("01JD0000000000000000000009", "geplant", None, &jetzt())
            .unwrap_err()
            .starts_with("Fehler"));
    }

    #[test]
    fn a_comment_on_a_feature_lists_its_reference() {
        let (d, w) = beispiel();
        let text =
            feedback_text(ID).replace("art: aussehen\n", "feature: brett\nunterpunkt: abspielen\n");
        schreibe(d.path(), &format!("eingang/feedback/{ID}-knopf.md"), &text);
        let f = &json(&w.feedback_liste(false, None).unwrap())["feedback"][0];
        assert_eq!(
            (f["feature"].as_str(), f["unterpunkt"].as_str()),
            (Some("brett"), Some("abspielen"))
        );
        assert_eq!(f["text"], "Knopf zu hoch");
    }

    #[test]
    fn features_are_listed_written_and_changed_only_with_their_stand() {
        let (d, w) = beispiel();
        let leer = json(&w.features_liste().unwrap());
        assert_eq!(
            (leer["vorhanden"].as_bool(), leer["stand"].is_null()),
            (Some(false), true)
        );

        let text = include_str!("../../../docs/beispiel/features.json");
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        assert_eq!(
            json(&w.features_schreiben(text, &trocken).unwrap())["gespeichert"],
            false
        );
        assert!(!d.path().join("features.json").exists());
        let out = json(&w.features_schreiben(text, &jetzt()).unwrap());
        assert_eq!(out["anzahl"], 11);
        assert_eq!(
            std::fs::read_to_string(d.path().join("features.json")).unwrap(),
            text
        );

        let liste = json(&w.features_liste().unwrap());
        assert_eq!(liste["features"][0]["id"], "brett");
        assert_eq!(liste["stand"], out["stand"]);
        let stand = liste["stand"].as_str().unwrap().to_string();

        let neu = text.replace(
            "\"durchgesehen_am\": \"2026-11-12\"",
            "\"durchgesehen_am\": \"2026-11-13\"",
        );
        assert!(w
            .features_schreiben(&neu, &jetzt())
            .unwrap_err()
            .contains("aendern"));
        let falsch = Wunsch {
            aendern: true,
            stand: Some("0".into()),
            ..Wunsch::default()
        };
        assert!(w.features_schreiben(&neu, &falsch).is_err());
        let doppelt = r#"{"features": [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}]}"#;
        let recht = Wunsch {
            aendern: true,
            stand: Some(stand),
            ..Wunsch::default()
        };
        assert!(w
            .features_schreiben(doppelt, &recht)
            .unwrap_err()
            .contains("twice"));
        let out = json(&w.features_schreiben(&neu, &recht).unwrap());
        assert!(out["vorher"]
            .as_str()
            .unwrap()
            .starts_with("papierkorb/mcp/"));
        assert!(std::fs::read_to_string(d.path().join("features.json"))
            .unwrap()
            .contains("2026-11-13"));
    }

    #[test]
    fn only_feedback_files_are_answered() {
        let (d, w) = beispiel();
        // A note elsewhere with the same id stays untouched, there is no feedback with it.
        let notiz = format!("---\nid: {ID}\ntyp: notiz\nschema: 1\ntitel: N\n---\n");
        schreibe(d.path(), &format!("notizen/{ID}-n.md"), &notiz);
        assert!(w
            .feedback_beantworten(ID, "geplant", Some("x"), &jetzt())
            .is_err());
        assert_eq!(
            std::fs::read_to_string(d.path().join(format!("notizen/{ID}-n.md"))).unwrap(),
            notiz
        );
    }

    #[test]
    fn feedback_folder_as_symlink_is_refused() {
        let (d, w) = beispiel();
        let draussen = tempfile::tempdir().unwrap();
        let datei = draussen.path().join(format!("{ID}-x.md"));
        std::fs::write(&datei, feedback_text(ID)).unwrap();
        std::fs::create_dir_all(d.path().join("eingang")).unwrap();
        let link = d.path().join("eingang/feedback");
        #[cfg(unix)]
        let ok = std::os::unix::fs::symlink(draussen.path(), &link).is_ok();
        #[cfg(windows)]
        let ok = std::os::windows::fs::symlink_dir(draussen.path(), &link).is_ok();
        if !ok {
            // Windows without developer mode cannot create symlinks.
            return;
        }
        assert!(w.feedback_liste(false, None).is_err());
        assert!(w
            .feedback_beantworten(ID, "geplant", Some("x"), &jetzt())
            .is_err());
        assert_eq!(std::fs::read_to_string(&datei).unwrap(), feedback_text(ID));
    }

    #[test]
    fn ideas_are_listed_and_proposed() {
        let (d, w) = beispiel();
        let leer = json(&w.ideen_liste(None).unwrap());
        assert_eq!(leer["vorhanden"], false);
        assert_eq!(leer["anzahl"], 0);

        let out = json(
            &w.idee_vorschlagen(
                "Ideen-Liste in der App",
                "Jede KI liest sie.",
                Some("hoch"),
                &jetzt(),
            )
            .unwrap(),
        );
        assert_eq!(out["id"], "ideen-liste-in-der-app");
        assert_eq!(out["status"], "vorschlag");
        assert_eq!(out["quelle"], "mcp");
        assert_eq!(out["datei"], "ideen.md");
        // The same title again is a second idea, the first one stays.
        let zweite = json(
            &w.idee_vorschlagen("Ideen-Liste in der App", "Nochmal.", None, &jetzt())
                .unwrap(),
        );
        assert_eq!(zweite["id"], "ideen-liste-in-der-app-2");

        schreibe(
            d.path(),
            "ideen.md",
            &(std::fs::read_to_string(d.path().join("ideen.md")).unwrap()
                + "\n## Kaputt\n\n## Erledigt {#fertig}\nstatus: erledigt\n"),
        );
        let alle = json(&w.ideen_liste(None).unwrap());
        assert_eq!(alle["anzahl"], 3);
        assert_eq!(alle["kaputt"].as_array().unwrap().len(), 1);
        let vorschlaege = json(&w.ideen_liste(Some("Vorschlag")).unwrap());
        assert_eq!(vorschlaege["anzahl"], 2);
        assert_eq!(vorschlaege["ideen"][0]["text"], "Jede KI liest sie.");
        assert_eq!(vorschlaege["ideen"][0]["prio"], "hoch");

        assert!(w.idee_vorschlagen(" ", "x", None, &jetzt()).is_err());
        assert!(w
            .idee_vorschlagen("X", "x", Some("dringend"), &jetzt())
            .is_err());
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let plan = json(
            &w.idee_vorschlagen("Nur geplant", "x", None, &trocken)
                .unwrap(),
        );
        assert_eq!(plan["gespeichert"], false);
        assert!(!std::fs::read_to_string(d.path().join("ideen.md"))
            .unwrap()
            .contains("Nur geplant"));
        // Searchable like every vault file.
        assert!(w.suche("Ideen-Liste", None).unwrap().contains("ideen.md"));
        // The build guide points there.
        let anleitung = json(&w.bauanleitung("lernpfad", None).unwrap());
        assert!(anleitung["rueckweg"]["ideen"]
            .as_str()
            .unwrap()
            .contains("idee_vorschlagen"));
    }
}
