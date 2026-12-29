//! The way back from the lead to the app: feedback status and answers, and the list of ideas
//! in `ideen.md`. The rules (which lines change, atomic writes, symlinks) live in `lern-core`;
//! these tools only check the folder and shape JSON.
//!
//! Writes, on purpose and nothing else: `feedback_beantworten` changes `status`, `antwort`
//! and `antwort_am` of one real file directly in `eingang/feedback/`; `feedback_vorschau`
//! and `feedback_rueckfrage` append entries to `eingang/feedback/threads/<id>.json` via
//! `lern_core::feedback_thread`; `idee_vorschlagen` appends a new idea with `status: vorschlag`
//! to `ideen.md` and never changes or removes one.

use std::path::Path;

use lern_core::bruecke::SpurNeu;
use lern_core::feedback::{self, FeedbackEintrag, FeedbackStatus};
use lern_core::feedback_thread::{self, ThreadEintrag, VorschauVarianteEingabe};
use lern_core::ideen::{self, Idee};
use serde_json::{json, Value};

use crate::bauen::vault_ordner;
use crate::schreiben::Wunsch;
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
    if e.ist_extern {
        v["extern"] = json!(true);
    }
    if e.rueckmeldung_gewuenscht {
        v["rueckmeldung_gewuenscht"] = json!(true);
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

    pub fn feedback_thread_lesen(&self, id: &str) -> ToolResult {
        self.feedback_ordner_pruefen()?;
        let thread =
            feedback_thread::lade_thread(&self.vault, id).map_err(fehler("Feedback-Thread"))?;
        let v = serde_json::to_value(&thread).map_err(|e| format!("Fehler: {e}"))?;
        pretty(&v)
    }

    fn feedback_thread_eintrag_schreiben<F>(
        &self,
        werkzeug: &str,
        label: &'static str,
        id: &str,
        w: &Wunsch,
        schreib: F,
    ) -> ToolResult
    where
        F: FnOnce(&str) -> lern_core::error::Result<ThreadEintrag>,
    {
        let _sperre = self.sperre(w)?;
        let thread = feedback_thread::lade_thread(&self.vault, id).map_err(fehler(label))?;
        let datei = self.vault.path(&format!(
            "eingang/feedback/threads/{}.json",
            thread.feedback_id
        ));
        let vorher = std::fs::read(&datei).ok();
        let eintrag = schreib(&thread.feedback_id).map_err(fehler(label))?;
        let geschrieben = std::fs::read(&datei).unwrap_or_default();
        let rel = relativ(self.vault.root(), &datei);
        self.spur_oder_zurueck(
            SpurNeu {
                werkzeug: werkzeug.into(),
                aktion: "neu".into(),
                pfad: rel.clone(),
                id: Some(eintrag.id.clone()),
                client: w.client.clone(),
                ..SpurNeu::default()
            },
            &datei,
            &geschrieben,
            vorher.as_deref(),
        )?;
        pretty(&json!({
            "feedback_id": thread.feedback_id,
            "pfad": rel,
            "gespeichert": true,
            "eintrag": eintrag,
            "hinweis": "Im 2-Wege-Feedback-Thread gespeichert.",
        }))
    }

    pub fn feedback_vorschau(
        &self,
        id: &str,
        text: &str,
        varianten: Vec<VorschauVarianteEingabe>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        self.feedback_ordner_pruefen()?;
        if w.trocken {
            let thread = feedback_thread::lade_thread(&self.vault, id)
                .map_err(fehler("Feedback-Vorschau"))?;
            let (text, bereinigt) = feedback_thread::pruefe_vorschau(text, varianten)
                .map_err(fehler("Feedback-Vorschau"))?;
            return pretty(&json!({
                "feedback_id": thread.feedback_id,
                "pfad": format!("eingang/feedback/threads/{}.json", thread.feedback_id),
                "gespeichert": false,
                "trocken": true,
                "text": text,
                "varianten": bereinigt,
                "hinweis": "Trockenlauf ohne Fehler, nichts gespeichert.",
            }));
        }
        self.feedback_thread_eintrag_schreiben(
            "feedback_vorschau",
            "Feedback-Vorschau",
            id,
            w,
            |fid| feedback_thread::fuege_vorschau_hinzu(&self.vault, fid, text, varianten),
        )
    }

    pub fn feedback_rueckfrage(
        &self,
        id: &str,
        text: &str,
        optionen: Vec<String>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        self.feedback_ordner_pruefen()?;
        if w.trocken {
            let thread = feedback_thread::lade_thread(&self.vault, id)
                .map_err(fehler("Feedback-Rückfrage"))?;
            let (text, bereinigt) = feedback_thread::pruefe_rueckfrage(text, optionen)
                .map_err(fehler("Feedback-Rückfrage"))?;
            return pretty(&json!({
                "feedback_id": thread.feedback_id,
                "pfad": format!("eingang/feedback/threads/{}.json", thread.feedback_id),
                "gespeichert": false,
                "trocken": true,
                "text": text,
                "optionen": bereinigt,
                "hinweis": "Trockenlauf ohne Fehler, nichts gespeichert.",
            }));
        }
        self.feedback_thread_eintrag_schreiben(
            "feedback_rueckfrage",
            "Feedback-Rückfrage",
            id,
            w,
            |fid| feedback_thread::fuege_rueckfrage_hinzu(&self.vault, fid, text, optionen),
        )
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
    fn extern_feedback_is_marked_in_list() {
        let (d, w) = beispiel();
        let extern_id = "01JD0000000000000000000002";
        schreibe(
            d.path(),
            &format!("eingang/feedback/{ID}-privat.md"),
            &feedback_text(ID),
        );
        schreibe(
            d.path(),
            &format!("eingang/feedback/{extern_id}-extern.md"),
            &feedback_text(extern_id).replace("art: aussehen\n", "art: aussehen\nextern: true\n"),
        );
        let liste = json(&w.feedback_liste(false, None).unwrap());
        let eintraege = liste["feedback"].as_array().unwrap();
        let privat = eintraege.iter().find(|e| e["id"] == ID).unwrap();
        let extern_e = eintraege.iter().find(|e| e["id"] == extern_id).unwrap();
        assert!(privat.get("extern").is_none());
        assert_eq!(extern_e["extern"], true);
    }

    #[test]
    fn wished_reply_is_marked_in_list() {
        let (d, w) = beispiel();
        let wunsch_id = "01JD0000000000000000000003";
        schreibe(
            d.path(),
            &format!("eingang/feedback/{ID}-ohne.md"),
            &feedback_text(ID),
        );
        schreibe(
            d.path(),
            &format!("eingang/feedback/{wunsch_id}-wunsch.md"),
            &feedback_text(wunsch_id).replace(
                "art: aussehen\n",
                "art: aussehen\nrueckmeldung_gewuenscht: true\n",
            ),
        );
        let liste = json(&w.feedback_liste(false, None).unwrap());
        let eintraege = liste["feedback"].as_array().unwrap();
        let ohne = eintraege.iter().find(|e| e["id"] == ID).unwrap();
        let wunsch = eintraege.iter().find(|e| e["id"] == wunsch_id).unwrap();
        assert!(ohne.get("rueckmeldung_gewuenscht").is_none());
        assert_eq!(wunsch["rueckmeldung_gewuenscht"], true);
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

    #[test]
    fn feedback_thread_vorschau_rueckfrage_und_lesen() {
        use lern_core::feedback_thread::{
            antwort_absenden, NutzerAktion, NutzerAntwortEingabe, VorschauVarianteEingabe,
        };

        let (d, w) = beispiel();
        let rel = format!("eingang/feedback/{ID}-knopf.md");
        schreibe(d.path(), &rel, &feedback_text(ID));

        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "Kompakt".into(),
                beschreibung: Some("Schmal".into()),
                html: Some("<div onclick=\"evil()\"><script>x()</script>OK</div>".into()),
                css: Some(".a { color: #fff; }".into()),
                svg: None,
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "Mit Icon".into(),
                beschreibung: None,
                html: Some("<div>Neu</div>".into()),
                css: None,
                svg: Some(
                    "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle cx=\"4\" cy=\"4\" r=\"2\"/></svg>"
                        .into(),
                ),
            },
        ];

        // Dry run validates and sanitizes without writing a thread file or trail entry.
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let dry_vs = json(
            &w.feedback_vorschau(ID, "Zwei Varianten", varianten.clone(), &trocken)
                .unwrap(),
        );
        assert_eq!(dry_vs["gespeichert"], false);
        assert_eq!(dry_vs["trocken"], true);
        assert_eq!(dry_vs["varianten"].as_array().unwrap().len(), 2);
        assert_eq!(dry_vs["varianten"][0]["sanitization"]["bereinigt"], true);
        let thread_pfad = d.path().join(format!("eingang/feedback/threads/{ID}.json"));
        assert!(!thread_pfad.exists());

        // Real preview with 2 variants writes sanitized JSON atomically and records trail.
        let out_vs = json(
            &w.feedback_vorschau(ID, "Zwei Varianten", varianten.clone(), &jetzt())
                .unwrap(),
        );
        assert_eq!(out_vs["gespeichert"], true);
        assert_eq!(
            out_vs["pfad"],
            format!("eingang/feedback/threads/{ID}.json")
        );
        let html_a = out_vs["eintrag"]["varianten"][0]["html"].as_str().unwrap();
        assert!(!html_a.contains("<script"));
        assert!(!html_a.contains("onclick"));
        assert_eq!(
            out_vs["eintrag"]["varianten"][0]["sanitization"]["bereinigt"],
            true
        );
        assert!(thread_pfad.is_file());

        // 3 variants also succeed.
        let mut drei = varianten.clone();
        drei.push(VorschauVarianteEingabe {
            id: "C".into(),
            titel: "Minimal".into(),
            html: Some("<span>C</span>".into()),
            ..Default::default()
        });
        let out_3 = json(
            &w.feedback_vorschau(ID, "Drei Varianten", drei, &jetzt())
                .unwrap(),
        );
        assert_eq!(out_3["eintrag"]["varianten"].as_array().unwrap().len(), 3);

        // Fewer than 2 variants rejected.
        assert!(w
            .feedback_vorschau(ID, "Nur eine", vec![varianten[0].clone()], &jetzt())
            .is_err());

        // Dry run & real rueckfrage.
        let dry_rf = json(
            &w.feedback_rueckfrage(
                ID,
                "Welche Variante?",
                vec!["A".into(), "B".into()],
                &trocken,
            )
            .unwrap(),
        );
        assert_eq!(dry_rf["gespeichert"], false);
        assert_eq!(dry_rf["trocken"], true);

        let out_rf = json(
            &w.feedback_rueckfrage(
                ID,
                "Welche Variante?",
                vec!["A".into(), "B".into(), "C".into()],
                &jetzt(),
            )
            .unwrap(),
        );
        assert_eq!(out_rf["gespeichert"], true);
        assert_eq!(out_rf["eintrag"]["art"], "rueckfrage");
        assert_eq!(out_rf["eintrag"]["optionen"].as_array().unwrap().len(), 3);

        // Empty options rejected both in dry run and real mode.
        assert!(w
            .feedback_rueckfrage(ID, "Ohne Optionen", vec![], &trocken)
            .is_err());
        assert!(w
            .feedback_rueckfrage(ID, "Ohne Optionen", vec![], &jetzt())
            .is_err());

        // Simulate user reply (SoBauen on selected variant) and read back via feedback_thread_lesen.
        let vs_id = out_vs["eintrag"]["id"].as_str().unwrap().to_string();
        antwort_absenden(
            &w.vault,
            NutzerAntwortEingabe {
                feedback_id: ID.into(),
                antwort_id: Some("antw-test-1".into()),
                antwort_auf: Some(vs_id.clone()),
                aktion: NutzerAktion::SoBauen,
                ausgewaehlte_option: Some("A".into()),
                freitext: Some("Variante A passt.".into()),
                auto_kontext: None,
            },
            "0.8.89",
            false,
        )
        .unwrap();

        let thread = json(&w.feedback_thread_lesen(ID).unwrap());
        assert_eq!(thread["feedback_id"], ID);
        let eintraege = thread["eintraege"].as_array().unwrap();
        assert_eq!(eintraege.len(), 4);
        assert_eq!(eintraege[3]["art"], "nutzer-antwort");
        assert_eq!(eintraege[3]["aktion"], "so-bauen");
        assert_eq!(eintraege[3]["ausgewaehlte_option"], "A");
        assert_eq!(eintraege[3]["antwort_auf"], vs_id);
        // Only the 2nd vorschau and the rueckfrage remain open.
        assert_eq!(thread["offene_vorschauen"], 1);
        assert_eq!(thread["offene_rueckfragen"], 1);

        // Unknown feedback ID rejected.
        assert!(w
            .feedback_thread_lesen("01JD0000000000000000000009")
            .unwrap_err()
            .starts_with("Fehler"));
        assert!(w
            .feedback_vorschau("01JD0000000000000000000009", "Text", varianten, &jetzt())
            .unwrap_err()
            .starts_with("Fehler"));
        assert!(w
            .feedback_rueckfrage(
                "01JD0000000000000000000009",
                "Text",
                vec!["A".into()],
                &jetzt()
            )
            .unwrap_err()
            .starts_with("Fehler"));

        // Trail contains both write tools.
        let spur = json(&w.schreibspur(Some(10)).unwrap());
        let werkzeuge: Vec<&str> = spur["spur"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|s| s["werkzeug"].as_str())
            .collect();
        assert!(werkzeuge.contains(&"feedback_vorschau"));
        assert!(werkzeuge.contains(&"feedback_rueckfrage"));
    }

    #[test]
    fn feedback_vorschau_und_rueckfrage_brauchen_freigabe_ausser_trocken() {
        use lern_core::feedback_thread::VorschauVarianteEingabe;

        let (d, w) = beispiel();
        lern_core::bruecke::schreiben_setzen(&w.vault, false).unwrap();
        let rel = format!("eingang/feedback/{ID}-knopf.md");
        schreibe(d.path(), &rel, &feedback_text(ID));

        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "A".into(),
                html: Some("<p>A</p>".into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "B".into(),
                html: Some("<p>B</p>".into()),
                ..Default::default()
            },
        ];

        assert!(w
            .feedback_vorschau(ID, "Text", varianten.clone(), &jetzt())
            .is_err());
        assert!(w
            .feedback_rueckfrage(ID, "Frage?", vec!["Ja".into()], &jetzt())
            .is_err());

        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        assert!(w.feedback_vorschau(ID, "Text", varianten, &trocken).is_ok());
        assert!(w
            .feedback_rueckfrage(ID, "Frage?", vec!["Ja".into()], &trocken)
            .is_ok());
        assert!(w.feedback_thread_lesen(ID).is_ok());
    }

    #[test]
    fn feedback_trockenlauf_gleicht_kern_und_bauanleitung_nennt_werkzeuge() {
        use lern_core::feedback_thread::VorschauVarianteEingabe;

        let (d, w) = beispiel();
        let rel = format!("eingang/feedback/{ID}-knopf.md");
        schreibe(d.path(), &rel, &feedback_text(ID));
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };

        // Long option (> 160 chars) is truncated identically in dry run and real write.
        let lang = "x".repeat(300);
        let dry_rf = json(
            &w.feedback_rueckfrage(ID, "Frage\u{0007}?", vec![lang.clone()], &trocken)
                .unwrap(),
        );
        let real_rf = json(
            &w.feedback_rueckfrage(ID, "Frage\u{0007}?", vec![lang], &jetzt())
                .unwrap(),
        );
        assert_eq!(dry_rf["text"], real_rf["eintrag"]["text"]);
        assert_eq!(dry_rf["optionen"], real_rf["eintrag"]["optionen"]);
        assert!(dry_rf["optionen"][0].as_str().unwrap().chars().count() < 200);

        // Control-char-only option or vorschau text is rejected in dry run like in core.
        assert!(w
            .feedback_rueckfrage(ID, "Frage?", vec!["\u{0007}".into()], &trocken)
            .is_err());
        let varianten = vec![
            VorschauVarianteEingabe {
                id: "A".into(),
                titel: "A".into(),
                html: Some("<p>A</p>".into()),
                ..Default::default()
            },
            VorschauVarianteEingabe {
                id: "B".into(),
                titel: "B".into(),
                html: Some("<p>B</p>".into()),
                ..Default::default()
            },
        ];
        assert!(w
            .feedback_vorschau(ID, "\u{0007}", varianten.clone(), &trocken)
            .is_err());
        let dry_vs = json(
            &w.feedback_vorschau(ID, "Text\u{0007}!", varianten.clone(), &trocken)
                .unwrap(),
        );
        let real_vs = json(
            &w.feedback_vorschau(ID, "Text\u{0007}!", varianten, &jetzt())
                .unwrap(),
        );
        assert_eq!(dry_vs["text"], real_vs["eintrag"]["text"]);

        // Build guide lists all three feedback write tools under `nicht_schreibbar`.
        let anleitung = json(&w.bauanleitung_uebersicht().unwrap());
        let eintrag = anleitung["nicht_schreibbar"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .find(|s| s.starts_with("eingang/feedback/"))
            .unwrap();
        assert!(eintrag.contains("feedback_beantworten"));
        assert!(eintrag.contains("feedback_vorschau"));
        assert!(eintrag.contains("feedback_rueckfrage"));
    }
}
