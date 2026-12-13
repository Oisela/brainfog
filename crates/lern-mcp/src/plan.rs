//! The written plan and deadlines (0.8.20, T1), for the bridge and the tutor alike. Reading goes
//! through `lern_core::plan`; a change is only ever a proposal in `journal/` (`plan::vorschlagen`),
//! `plaene/` is written by the learner's click in the app, never here.

use chrono::NaiveDate;
use lern_core::bruecke::{self, SpurNeu};
use lern_core::lektion::Schwere;
use lern_core::{fachformat, pause, plan, todo, zuruecksetzen, Id};
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn fehler(e: impl std::fmt::Display) -> String {
    format!("Fehler: {e}")
}

fn datum(e: &Value, feld: &str) -> ToolResult<Option<NaiveDate>> {
    match &e[feld] {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        Value::String(s) => s
            .trim()
            .parse()
            .map(Some)
            .map_err(|_| format!("Fehler: `{feld}` muss ein Datum JJJJ-MM-TT sein.")),
        _ => Err(format!("Fehler: `{feld}` muss ein Datum JJJJ-MM-TT sein.")),
    }
}

fn texte(e: &Value, feld: &str) -> ToolResult<Vec<String>> {
    match &e[feld] {
        Value::Null => Ok(Vec::new()),
        Value::Array(a) => a
            .iter()
            .map(|v| v.as_str().map(str::to_string))
            .collect::<Option<_>>()
            .ok_or_else(|| format!("Fehler: `{feld}` ist eine Liste von Texten.")),
        _ => Err(format!("Fehler: `{feld}` ist eine Liste von Texten.")),
    }
}

/// A model cannot make ULIDs: a new plan and new posten come without `id`, the server gives one.
fn mit_ids(mut p: Value) -> ToolResult<plan::Plan> {
    if !p.is_object() {
        return Err("Fehler: `plan` fehlt (der ganze Plan als Objekt).".into());
    }
    if p["id"].is_null() {
        p["id"] = json!(Id::new().to_string());
    }
    for woche in p["wochen"].as_array_mut().into_iter().flatten() {
        for fach in woche["faecher"].as_array_mut().into_iter().flatten() {
            for posten in fach["posten"].as_array_mut().into_iter().flatten() {
                if posten.is_object() && posten["id"].is_null() {
                    posten["id"] = json!(Id::new().to_string());
                }
            }
        }
    }
    serde_json::from_value(p).map_err(|e| {
        format!("Fehler: Der Plan ist nicht lesbar ({e}). Form wie in `plan_lesen`, siehe docs/format/plan.md.")
    })
}

impl Werkzeuge {
    /// The plan in force on `tag` (default `heute`), else the next one still to come, with its
    /// load, its progress from the logs and the open proposals.
    pub fn plan_lesen(&self, e: &Value, heute: NaiveDate) -> ToolResult {
        let tag = datum(e, "tag")?.unwrap_or(heute);
        let gilt = match plan::gilt_am(&self.vault, tag).map_err(fehler)? {
            Some(p) => Some(p),
            None => plan::alle(&self.vault)
                .map_err(fehler)?
                .0
                .into_iter()
                .map(|(_, p)| p)
                .rfind(|p| p.wochen.iter().any(|w| w.ab >= tag)),
        };
        let vorschlaege: Vec<Value> = plan::offene_vorschlaege(&self.vault)
            .map_err(fehler)?
            .into_iter()
            .map(|v| json!({"vorschlag": v.id, "plan": v.plan, "am": v.am, "quelle": v.quelle, "grund": v.grund}))
            .collect();
        let Some(p) = gilt else {
            return pretty(&json!({
                "tag": tag,
                "plan": null,
                "vorschlaege": vorschlaege,
                "hinweis": "Kein Plan für diesen Tag. Einen neuen legt `plan_vorschlagen` als Vorschlag an.",
            }));
        };
        pretty(&json!({
            "tag": tag,
            "auslastung": plan::auslastung(&p),
            "fortschritt": plan::fortschritt(&self.vault, &p, tag).map_err(fehler)?,
            "vorschlaege": vorschlaege,
            "plan": p,
        }))
    }

    /// Logs a proposal for a new or changed plan; the learner takes or leaves it in the app.
    pub fn plan_vorschlagen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let nachher = mit_ids(e["plan"].clone())?;
        let s = |k: &str| e[k].as_str().map(str::to_string);
        let eingabe = plan::VorschlagEingabe {
            quelle: Some(if w.client.as_deref() == Some(crate::tutor::CLIENT) {
                "tutor".into()
            } else {
                "bruecke".into()
            }),
            grund: s("grund"),
            hinweis: s("hinweis"),
            bedacht: texte(e, "bedacht")?,
            nachteile: texte(e, "nachteile")?,
            nachher,
        };
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let fehler_: Vec<String> = plan::pruefe_plan(Some(&self.vault), &eingabe.nachher)
            .into_iter()
            .filter(|b| b.schwere == Schwere::Fehler)
            .map(|b| b.text)
            .collect();
        if !fehler_.is_empty() {
            return Err(fehler(fehler_.join(" ")));
        }
        let vorher = plan::lesen(&self.vault, eingabe.nachher.id).map_err(fehler)?;
        if vorher.as_ref() == Some(&eingabe.nachher) {
            return Err("Fehler: Der Vorschlag ändert nichts am Plan.".into());
        }
        if w.trocken {
            return pretty(&json!({
                "gespeichert": false,
                "trocken": true,
                "vergleich": plan::vergleichen(vorher.as_ref(), &eingabe.nachher),
            }));
        }
        let spur = SpurNeu {
            werkzeug: "plan_vorschlagen".into(),
            aktion: "neu".into(),
            pfad: "journal".into(),
            id: Some(eingabe.nachher.id.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        let v = plan::vorschlagen(&self.vault, &eingabe).map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "vorschlag": v.id,
            "plan": v.plan,
            "vergleich": v.vergleich,
            "hinweis": "Der Vorschlag wartet in der App auf „Übernehmen“ oder „Lassen“; bis dahin bleibt der Plan, wie er ist.",
        }))
    }

    /// A deadline (to-do with a day, optionally of a subject) or a plain to-do on Home.
    pub fn todo_anlegen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let bis = datum(e, "bis")?;
        let fach = match e["fach"].as_str().map(str::trim) {
            None | Some("") => None,
            Some(f) => Some(
                f.parse::<Id>()
                    .map_err(|_| format!("Fehler: `fach` ist keine ID: `{f}`."))?,
            ),
        };
        self.schreiben_frei(w)?;
        let sauber = text.trim();
        if sauber.is_empty() {
            return Err("Fehler: Das To-do ist leer.".into());
        }
        if sauber.chars().count() > todo::MAX_TEXT_ZEICHEN {
            return Err(format!(
                "Fehler: Ein To-do hat höchstens {} Zeichen.",
                todo::MAX_TEXT_ZEICHEN
            ));
        }
        if let Some(fid) = fach {
            self.fach(&fid.to_string())?;
        }
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let spur = SpurNeu {
            werkzeug: "todo_anlegen".into(),
            aktion: "neu".into(),
            pfad: "journal".into(),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        // Written by a model either way, so it counts as from the tutor (`quelle: tutor`).
        let todo = todo::frist_anlegen(&self.vault, sauber, bis, fach, true).map_err(fehler)?;
        pretty(&json!({ "gespeichert": true, "todo": todo }))
    }

    /// Pauses or resumes a subject in `journal/` (`pause::pausieren` / `pause::fortsetzen`).
    /// Never edits `fach.md`: resuming needs the pause dates to spread due cards.
    pub fn fach_pausieren(&self, e: &Value, heute: NaiveDate, w: &Wunsch) -> ToolResult {
        let fach_arg = e["fach"].as_str().ok_or("Fehler: `fach` fehlt.")?;
        let fach = self.fach(fach_arg)?;
        let fach_id: Id = fach
            .id
            .parse()
            .map_err(|_| format!("Fehler: `fach` hat keine gültige ID: `{}`.", fach.id))?;
        let an = e["pausiert"]
            .as_bool()
            .ok_or("Fehler: `pausiert` fehlt (`true` zum Pausieren, `false` zum Fortsetzen).")?;
        let tag = datum(e, "tag")?.unwrap_or(heute);
        self.schreiben_frei(w)?;
        let offen = pause::pausen(&self.vault)
            .map_err(fehler)?
            .get(&fach_id)
            .and_then(|ps| ps.last())
            .is_some_and(|p| p.bis.is_none());
        if offen == an {
            let hinweis = if an {
                "Das Fach ist schon pausiert; nichts geändert."
            } else {
                "Das Fach ist nicht pausiert; nichts geändert."
            };
            return pretty(&json!({
                "gespeichert": false,
                "geaendert": false,
                "fach": fach.id,
                "titel": fach.titel,
                "pausiert": an,
                "hinweis": hinweis,
            }));
        }
        if w.trocken {
            return pretty(&json!({
                "gespeichert": false,
                "trocken": true,
                "fach": fach.id,
                "titel": fach.titel,
                "pausiert": an,
                "tag": tag,
            }));
        }
        let _sperre = self.sperre(w)?;
        // Re-check under the lock so concurrent callers do not leave a duplicate trail line.
        let offen = pause::pausen(&self.vault)
            .map_err(fehler)?
            .get(&fach_id)
            .and_then(|ps| ps.last())
            .is_some_and(|p| p.bis.is_none());
        if offen == an {
            return pretty(&json!({
                "gespeichert": false,
                "geaendert": false,
                "fach": fach.id,
                "titel": fach.titel,
                "pausiert": an,
            }));
        }
        let quelle = if w.client.as_deref() == Some(crate::tutor::CLIENT) {
            "tutor"
        } else {
            "bruecke"
        };
        let spur = SpurNeu {
            werkzeug: "fach_pausieren".into(),
            aktion: "neu".into(),
            pfad: "journal".into(),
            id: Some(fach.id.clone()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        if an {
            pause::pausieren(&self.vault, fach_id, tag, Some(quelle)).map_err(fehler)?;
        } else {
            pause::fortsetzen(&self.vault, fach_id, tag, Some(quelle)).map_err(fehler)?;
        }
        pretty(&json!({
            "gespeichert": true,
            "geaendert": true,
            "fach": fach.id,
            "titel": fach.titel,
            "pausiert": an,
            "tag": tag,
        }))
    }

    /// Proposes keeping one or more past exams back for mock exams (`fachformat::aufsparen_vorschlagen`).
    /// Never changes an exam file; only the learner's click in the app sets `unberuehrt: true`.
    pub fn aufsparen_vorschlagen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let fach_arg = e["fach"].as_str().ok_or("Fehler: `fach` fehlt.")?;
        let fach = self.fach(fach_arg)?;
        let fach_id: Id = fach
            .id
            .parse()
            .map_err(|_| format!("Fehler: `fach` hat keine gültige ID: `{}`.", fach.id))?;
        let roh = e["pruefungen"]
            .as_array()
            .ok_or("Fehler: `pruefungen` fehlt (Liste von Prüfungs-IDs).")?;
        let mut pruefungen = Vec::with_capacity(roh.len());
        for v in roh {
            let s = v
                .as_str()
                .ok_or("Fehler: `pruefungen` ist eine Liste von Prüfungs-IDs.")?;
            let id: Id = s
                .trim()
                .parse()
                .map_err(|_| format!("Fehler: `{}` ist keine gültige Prüfungs-ID.", s.trim()))?;
            pruefungen.push(id);
        }
        let grund = e["grund"].as_str();
        self.schreiben_frei(w)?;
        let (ids, _) = fachformat::aufsparen_pruefen(&self.vault, fach_id, &pruefungen, grund)
            .map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({
                "gespeichert": false,
                "trocken": true,
                "fach": fach.id,
                "pruefungen": ids,
            }));
        }
        let _sperre = self.sperre(w)?;
        // Validate again under the lock before leaving a trail entry.
        let (ids, _) = fachformat::aufsparen_pruefen(&self.vault, fach_id, &pruefungen, grund)
            .map_err(fehler)?;
        let quelle = if w.client.as_deref() == Some(crate::tutor::CLIENT) {
            "tutor"
        } else {
            "bruecke"
        };
        let spur = SpurNeu {
            werkzeug: "aufsparen_vorschlagen".into(),
            aktion: "neu".into(),
            pfad: "journal".into(),
            id: Some(fach.id.clone()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        let vorschlag =
            fachformat::aufsparen_vorschlagen(&self.vault, fach_id, &ids, grund, Some(quelle))
                .map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "vorschlag": vorschlag,
            "fach": fach.id,
            "pruefungen": ids,
            "hinweis": "Der Vorschlag wartet in der App unter Fach › Prüfung auf Bestätigung; bis dahin bleiben die Prüfungen zum Üben.",
        }))
    }

    /// Proposes a reset of the learning state (`zuruecksetzen::vorschlagen`). Forgets nothing:
    /// only the learner's click in Settings › Lernen does, and no tool can reset by itself.
    pub fn zuruecksetzen_vorschlagen(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let fach =
            match e["fach"].as_str().filter(|f| !f.trim().is_empty()) {
                Some(f) => {
                    let fach = self.fach(f)?;
                    Some(fach.id.parse::<Id>().map_err(|_| {
                        format!("Fehler: `fach` hat keine gültige ID: `{}`.", fach.id)
                    })?)
                }
                None => None,
            };
        let vor = match e["vor"].as_str().filter(|v| !v.trim().is_empty()) {
            Some(v) => Some(
                NaiveDate::parse_from_str(v.trim(), "%Y-%m-%d")
                    .map_err(|_| format!("Fehler: `vor` ist kein Tag (JJJJ-MM-TT): `{v}`."))?,
            ),
            None => None,
        };
        let auswahl = zuruecksetzen::Auswahl {
            fach,
            vor,
            verlauf: e["verlauf"].as_bool().unwrap_or(false),
        };
        let grund = e["grund"].as_str().unwrap_or_default();
        self.schreiben_frei(w)?;
        zuruecksetzen::vorschlag_pruefen(&self.vault, &auswahl, grund).map_err(fehler)?;
        if w.trocken {
            return pretty(&json!({"gespeichert": false, "trocken": true}));
        }
        let _sperre = self.sperre(w)?;
        let quelle = if w.client.as_deref() == Some(crate::tutor::CLIENT) {
            "tutor"
        } else {
            "bruecke"
        };
        let spur = SpurNeu {
            werkzeug: "zuruecksetzen_vorschlagen".into(),
            aktion: "neu".into(),
            pfad: "journal".into(),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))?;
        let jetzt = chrono::Local::now().fixed_offset();
        let vorschlag =
            zuruecksetzen::vorschlagen(&self.vault, &auswahl, grund, Some(quelle), jetzt)
                .map_err(fehler)?;
        pretty(&json!({
            "gespeichert": true,
            "vorschlag": vorschlag,
            "hinweis": "Der Vorschlag wartet in der App unter Einstellungen › Lernen; dort sieht der Lernende die Zahlen und entscheidet. Bis dahin ändert sich nichts.",
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json as parse, FACH, THEMA};

    fn plan_json() -> Value {
        json!({
            "titel": "Plan",
            "wochen": [{"ab": "2026-12-07", "tage": {"2026-12-07": "ganz"},
                "faecher": [{"fach": FACH, "lerntage": 1, "posten": [{"thema": THEMA}]}]}],
        })
    }

    fn bruecke() -> Wunsch {
        Wunsch {
            client: Some("claude-ai".into()),
            ..Wunsch::default()
        }
    }

    /// Test points 1 and 10 over the bridge: the switch counts, a proposal says `bruecke`, a
    /// deadline lands on Home.
    #[test]
    fn the_bridge_proposes_a_plan_and_adds_a_deadline_only_when_allowed() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        lern_core::bruecke::schreiben_setzen(w.vault(), false).unwrap();
        let e = json!({"plan": plan_json()});
        assert!(w.plan_vorschlagen(&e, &bruecke()).is_err());
        let trocken = Wunsch {
            trocken: true,
            ..bruecke()
        };
        assert_eq!(
            parse(&w.plan_vorschlagen(&e, &trocken).unwrap())["trocken"],
            true
        );
        assert!(plan::vorschlaege(w.vault()).unwrap().is_empty());

        lern_core::bruecke::schreiben_setzen(w.vault(), true).unwrap();
        let a = parse(&w.plan_vorschlagen(&e, &bruecke()).unwrap());
        assert_eq!(a["gespeichert"], true);
        let v = plan::offene_vorschlaege(w.vault()).unwrap();
        assert_eq!(v[0].quelle.as_deref(), Some("bruecke"));
        assert_eq!(v[0].nachher.posten().count(), 1);
        let gelesen = parse(
            &w.plan_lesen(&json!({}), "2026-12-01".parse().unwrap())
                .unwrap(),
        );
        assert_eq!(gelesen["plan"], Value::Null);
        assert_eq!(gelesen["vorschlaege"][0]["vorschlag"], a["vorschlag"]);

        let f = json!({"text": "Blatt 10 abgeben", "bis": "2027-01-12", "fach": FACH});
        let t = parse(&w.todo_anlegen(&f, &bruecke()).unwrap());
        assert_eq!(t["todo"]["bis"], "2027-01-12");
        let offen = todo::offene(w.vault()).unwrap();
        assert_eq!(offen.len(), 1);
        assert_eq!(offen[0].fach.map(|f| f.to_string()), Some(FACH.into()));
        assert!(w
            .todo_anlegen(&json!({"text": "x", "bis": "Freitag"}), &bruecke())
            .is_err());
        assert!(w
            .todo_anlegen(&json!({"text": "x", "fach": "kein"}), &bruecke())
            .is_err());
        assert_eq!(todo::offene(w.vault()).unwrap().len(), 1);
    }

    /// 0.8.20, T2 (Testpunkt 18): pausing and resuming a subject via the bridge writes `journal/`
    /// only when allowed, never touches `fach.md`, and leaves no duplicate entries.
    #[test]
    fn the_bridge_pauses_and_resumes_a_subject() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let heute: NaiveDate = "2026-12-01".parse().unwrap();

        lern_core::bruecke::schreiben_setzen(w.vault(), false).unwrap();
        let e = json!({"fach": "tm", "pausiert": true});
        assert!(w.fach_pausieren(&e, heute, &bruecke()).is_err());
        let trocken = Wunsch {
            trocken: true,
            ..bruecke()
        };
        assert_eq!(
            parse(&w.fach_pausieren(&e, heute, &trocken).unwrap())["trocken"],
            true
        );
        assert!(pause::pausen(w.vault()).unwrap().is_empty());

        lern_core::bruecke::schreiben_setzen(w.vault(), true).unwrap();
        let a = parse(&w.fach_pausieren(&e, heute, &bruecke()).unwrap());
        assert_eq!(a["gespeichert"], true);
        assert_eq!(a["pausiert"], true);
        let fid: Id = FACH.parse().unwrap();
        assert!(pause::pausiert(
            &pause::pausen(w.vault()).unwrap(),
            fid,
            heute
        ));

        // Pausing again changes nothing.
        let doppelt = parse(&w.fach_pausieren(&e, heute, &bruecke()).unwrap());
        assert_eq!(doppelt["geaendert"], false);

        // Resume on a later day.
        let weiter = parse(
            &w.fach_pausieren(
                &json!({"fach": FACH, "pausiert": false, "tag": "2026-12-10"}),
                heute,
                &bruecke(),
            )
            .unwrap(),
        );
        assert_eq!(weiter["gespeichert"], true);
        assert_eq!(weiter["pausiert"], false);
        assert!(!pause::pausiert(
            &pause::pausen(w.vault()).unwrap(),
            fid,
            "2026-12-10".parse().unwrap(),
        ));
    }

    /// 0.8.20, T2 (Testpunkt 23): the bridge proposes saving two exams; only the learner's
    /// confirmation in the app sets `unberuehrt`, after which both are hidden over the bridge too.
    #[test]
    fn the_bridge_proposes_saving_exams_and_confirmation_hides_them() {
        use crate::testhilfe::{schreibe, FACH_ORDNER};
        let (d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let p1 = "01M61H2E0000000000000000A1";
        let p2 = "01M61H2E0000000000000000A2";
        for (id, titel) in [(p1, "SoSe 2025"), (p2, "WiSe 2025")] {
            schreibe(
                d.path(),
                &format!("{FACH_ORDNER}/pruefungen/{id}-x.md"),
                &format!(
                    "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {FACH}\nart: pruefung\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\nGeheime Aufgabe {titel}.\n"
                ),
            );
        }

        lern_core::bruecke::schreiben_setzen(w.vault(), false).unwrap();
        let e = json!({"fach": "tm", "pruefungen": [p1, p2], "grund": "die zwei neuesten"});
        assert!(w.aufsparen_vorschlagen(&e, &bruecke()).is_err());
        let trocken = Wunsch {
            trocken: true,
            ..bruecke()
        };
        assert_eq!(
            parse(&w.aufsparen_vorschlagen(&e, &trocken).unwrap())["trocken"],
            true
        );
        assert!(fachformat::aufsparen_offen(w.vault()).unwrap().is_empty());

        lern_core::bruecke::schreiben_setzen(w.vault(), true).unwrap();
        let a = parse(&w.aufsparen_vorschlagen(&e, &bruecke()).unwrap());
        assert_eq!(a["gespeichert"], true);
        let offen = fachformat::aufsparen_offen(w.vault()).unwrap();
        assert_eq!(offen.len(), 1);
        assert_eq!(offen[0].quelle.as_deref(), Some("bruecke"));
        assert_eq!(offen[0].pruefungen.len(), 2);
        // Before confirmation both are still readable over the bridge.
        assert!(w.lies(Some(p1), None).is_ok());
        assert!(w.lies(Some(p2), None).is_ok());

        // The learner confirms in the app -> both are now hidden over the bridge too.
        fachformat::aufsparen_uebernehmen(w.vault(), offen[0].vorschlag).unwrap();
        assert!(w.lies(Some(p1), None).is_err());
        assert!(w.lies(Some(p2), None).is_err());
        let gelesen = parse(&w.pruefung_lesen(p1).unwrap());
        assert!(gelesen["inhalt"].is_null());
        // Proposing an already saved exam is refused.
        assert!(w.aufsparen_vorschlagen(&e, &bruecke()).is_err());
    }

    /// Test points 8 and 9 over the bridge: only a proposal, only with the switch, never a reset.
    #[test]
    fn the_bridge_only_proposes_a_reset() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let e = json!({"fach": "tm", "vor": "2026-12-01", "grund": "Die alten Karten passen nicht mehr."});
        lern_core::bruecke::schreiben_setzen(w.vault(), false).unwrap();
        assert!(w.zuruecksetzen_vorschlagen(&e, &bruecke()).is_err());
        let trocken = Wunsch {
            trocken: true,
            ..bruecke()
        };
        assert_eq!(
            parse(&w.zuruecksetzen_vorschlagen(&e, &trocken).unwrap())["trocken"],
            true
        );
        assert!(zuruecksetzen::vorschlaege(w.vault()).unwrap().is_empty());

        lern_core::bruecke::schreiben_setzen(w.vault(), true).unwrap();
        for falsch in [
            json!({"grund": ""}),
            json!({"fach": "gibt es nicht", "grund": "x"}),
            json!({"vor": "1. 12.", "grund": "x"}),
        ] {
            assert!(
                w.zuruecksetzen_vorschlagen(&falsch, &bruecke()).is_err(),
                "{falsch}"
            );
        }
        let a = parse(&w.zuruecksetzen_vorschlagen(&e, &bruecke()).unwrap());
        assert_eq!(a["gespeichert"], true);
        let offen = zuruecksetzen::vorschlaege(w.vault()).unwrap();
        assert_eq!(offen.len(), 1);
        assert_eq!(offen[0].quelle.as_deref(), Some("bruecke"));
        assert_eq!(offen[0].fach.map(|f| f.to_string()).as_deref(), Some(FACH));
        assert_eq!(offen[0].vor.as_deref(), Some("2026-12-01"));
        // Nothing was reset.
        assert!(zuruecksetzen::liste(w.vault()).unwrap().is_empty());
    }

    #[test]
    fn rejected_plan_todo_and_noop_archive_leave_no_trail_entry() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        lern_core::bruecke::schreiben_setzen(w.vault(), true).unwrap();

        // Invalid plan (Tuesday instead of Monday)
        let bad_plan = json!({"plan": {"titel": "P", "wochen": [{"ab": "2026-12-08", "tage": {}, "faecher": []}]}});
        assert!(w.plan_vorschlagen(&bad_plan, &bruecke()).is_err());

        // Unknown subject in todo_anlegen
        let bad_todo = json!({"text": "Blatt", "fach": "01M61H2E0000000000000000ZZ"});
        assert!(w.todo_anlegen(&bad_todo, &bruecke()).is_err());

        // No-op archive (nothing to unarchive)
        let noop = json!({"fach": FACH, "archiviert": false});
        let out = parse(&w.lektionen_archivieren(&noop, &bruecke()).unwrap());
        assert_eq!(out["gespeichert"], false);

        assert!(lern_core::bruecke::spur_lesen(w.vault(), 50)
            .unwrap()
            .is_empty());
    }
}
