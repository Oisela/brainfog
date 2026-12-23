//! Building the sections of a prepared lesson (0.8.9, H4): the Erklärkachel as a tafel on the
//! frame, probed by the app before the section counts, and the section itself as one line
//! `wb_abschnitt`. Every rule is the core's (`lern_core::erklaer`, `bretter::protokoll`); here is
//! only the order of the writes and the wait for the probe (`docs/format/erklaerkachel.md`).

use std::time::{Duration, Instant};

use lern_core::bretter::protokoll;
use lern_core::bruecke::{self, SpurNeu};
use lern_core::erklaer::{
    self, bibliothek, vorlagen, vorlagen::VORLAGEN, AbschnittStand, DrehbuchSchritt, Probe,
    ProbeStand,
};
use lern_core::tafeln::{self, Quelle};
use lern_core::Id;
use serde_json::{json, Value};

use crate::bretter::{ereignis, fehler};
use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

/// How long `erklaer_bauen` waits for the app's probe.
pub(crate) const WARTEN: Duration = Duration::from_secs(20);
/// Rounds per tile: built once, mended once. Then the section stands with its findings.
const MAX_RUNDEN: usize = 2;

impl Werkzeuge {
    /// The templates of the Erklärkachel and the library of finished tiles: the lists, with
    /// `key` the page of one.
    pub fn erklaer_vorlagen(&self, e: &Value) -> ToolResult {
        let liste: Vec<Value> = VORLAGEN
            .iter()
            .map(|v| json!({"key": v.key, "titel": v.titel, "beschreibung": v.beschreibung}))
            .collect();
        let mut aus = json!({
            "vorlagen": liste,
            "hinweis": format!("Mit `key` kommt die Seite einer Vorlage oder einer Kachel der Bibliothek. Eine Kachel der Bibliothek schickst du unverändert oder angepasst mit `erklaer_bauen` (1280 × 800). Eine Vorlage änderst du frei (auch Teile herausnehmen); jede eigene Kachel beginnt mit dem Grundgerüst `geruest`. {}", vorlagen::SVG_Y_ACHSE),
        });
        match e["key"].as_str() {
            Some(key) => {
                let html = VORLAGEN
                    .iter()
                    .find(|v| v.key == key)
                    .map(|v| v.html)
                    .or_else(|| bibliothek::kachel(key).map(|k| k.html))
                    .ok_or_else(|| {
                        let keys: Vec<&str> = VORLAGEN.iter().map(|v| v.key).collect();
                        // The library is too long for one line of an error.
                        format!(
                            "Fehler: Keine Vorlage und keine Kachel der Bibliothek „{key}“. Vorlagen: {}. Die Kacheln der Bibliothek listet `erklaer_vorlagen` ohne `key`.",
                            keys.join(", ")
                        )
                    })?;
                aus["html"] = json!(html);
            }
            // Only without `key`: next to a page of some 18 kB the tutor has no use for the list
            // of all the others.
            None => {
                let kacheln: Vec<Value> = bibliothek::BIBLIOTHEK
                    .iter()
                    .map(|k| json!({"key": k.key, "fach": k.fach, "titel": k.titel, "beschreibung": k.beschreibung}))
                    .collect();
                aus["bibliothek"] = json!(kacheln);
            }
        }
        pretty(&aus)
    }

    /// Writes the tile, asks the app for its probe (`wb_probe_bitte`) and waits `warten` for
    /// `wb_probe`. The findings go back word for word. A tile without a probe in time is kept:
    /// its section is not ready until the probe is there.
    pub fn erklaer_bauen(&self, e: &Value, w: &Wunsch, warten: Duration) -> ToolResult {
        let s = |k: &str| e[k].as_str().ok_or(format!("Fehler: `{k}` fehlt."));
        let (plan, titel, html) = (s("plan")?, s("titel")?, s("html")?);
        // Before the tafel is written: a request the log refuses would leave a tile nobody probes.
        if plan.parse::<Id>().is_err() {
            return Err(
                "Fehler: `plan` ist die Kennung der Vorbereitung, wörtlich aus dem Auftrag.".into(),
            );
        }
        if let Some(k) = ["breite", "hoehe"]
            .iter()
            .find(|k| !e[**k].is_null() && e[**k].as_u64().is_none_or(|n| n < 1))
        {
            return Err(format!("Fehler: `{k}` ist eine ganze Zahl ab 1 (px)."));
        }
        self.schreiben_frei(w)?;
        let jetzt = chrono::Local::now().fixed_offset();
        let neu = tafeln::neu(&self.vault, titel, Quelle::Geruest(html), None, &[], jetzt)
            .map_err(fehler)?;
        self.schon_bereit(plan, |a| {
            tafeln::lesen(&self.vault, &a.tafel).is_ok_and(|t| t.tafel.titel == neu.tafel.titel)
        })?;
        let bitte = ereignis(&[
            ("art", &json!("wb_probe_bitte")),
            ("plan", &e["plan"]),
            ("tafel", &json!(neu.tafel.id)),
            ("breite", &e["breite"]),
            ("hoehe", &e["hoehe"]),
        ]);
        let runde = self.erklaer_runden(plan, &neu.tafel.titel)? + 1;
        if runde > MAX_RUNDEN {
            return Err(format!(
                "Fehler: Die Kachel „{}“ hatte schon {MAX_RUNDEN} Runden. Schreib den Abschnitt mit `drehbuch_schreiben` zur letzten Kachel; er bleibt mit Befund stehen.",
                neu.tafel.titel
            ));
        }
        let (sym_befunde, fachhinweise) = erklaer::symbole_pruefen(html);
        if w.trocken {
            let mut aus = json!({ "gespeichert": false, "trocken": true, "tafel": neu.tafel });
            if !sym_befunde.is_empty() {
                aus["befunde"] = json!(sym_befunde);
            }
            if !fachhinweise.is_empty() {
                aus["fachhinweise"] = json!(fachhinweise);
            }
            return pretty(&aus);
        }
        let tafel = {
            let _sperre = self.sperre(w)?;
            // #1852: write the tafel before the bridge trail so a failed write leaves no ghost trail.
            let tafel = tafeln::schreiben(&self.vault, &neu).map_err(fehler)?;
            let spur = SpurNeu {
                werkzeug: "erklaer_bauen".into(),
                aktion: "neu".into(),
                pfad: format!("{}/", tafel.ordner),
                id: Some(tafel.id.clone()),
                stand: Some(bruecke::stand(&neu.bytes())),
                client: w.client.clone(),
                ..SpurNeu::default()
            };
            bruecke::spur_anhaengen(&self.vault, &spur)
                .map_err(|e| format!("Fehler (Spur): {e} Die Tafel {} ist gebaut.", tafel.id))?;
            protokoll::schreibe(&self.vault, bitte, chrono::Local::now().fixed_offset())
                .map_err(|f| format!("Fehler: {f} Die Tafel {} ist gebaut.", tafel.id))?;
            tafel
            // The lock ends here: the app writes `wb_probe` while this call waits.
        };
        let mut aus = json!({ "gespeichert": true, "tafel": tafel.id, "runde": runde });
        if !fachhinweise.is_empty() {
            aus["fachhinweise"] = json!(fachhinweise);
        }
        match self.erklaer_probe(&tafel.id, warten)? {
            Some(p) => {
                // `probe_von` already merges the blocking didactic findings into `p.befunde`.
                for b in &p.befunde {
                    lern_core::applog::schreibe(
                        &self.vault,
                        "Erklärkachel-Probe",
                        &format!("Tafel {} (Runde {runde}): {}", tafel.id, b.text),
                    );
                }
                let gut = p.befunde.is_empty();
                aus["probe"] = json!(if gut {
                    ProbeStand::Bestanden
                } else {
                    ProbeStand::Befunde
                });
                aus["hinweis"] = json!(match (gut, runde < MAX_RUNDEN) {
                    (true, _) => "Die Probe ist bestanden. Schreib den Abschnitt mit `drehbuch_schreiben`, nur mit diesen Schritten, Teilen und Reglern.",
                    (false, true) => "Berichtige die Befunde und schick die Kachel mit demselben `titel` noch einmal.",
                    (false, false) => "Das war die zweite Runde. Schreib den Abschnitt mit `drehbuch_schreiben` zu dieser Kachel; er bleibt mit Befund stehen.",
                });
                for (k, v) in [
                    ("schritte", json!(p.schritte)),
                    ("teile", json!(p.teile)),
                    ("regler", json!(p.regler)),
                    ("befunde", json!(p.befunde)),
                ] {
                    aus[k] = v;
                }
            }
            None => {
                for b in &sym_befunde {
                    lern_core::applog::schreibe(
                        &self.vault,
                        "Erklärkachel-Probe",
                        &format!("Tafel {} (Runde {runde}): {}", tafel.id, b.text),
                    );
                }
                aus["probe"] = json!(ProbeStand::Gebeten);
                let mut hinweis = format!(
                    "Die App hat in {} s keine Probe geliefert (interner Hinweis, nicht an den Nutzer ausgeben). Schreib den Abschnitt trotzdem mit `drehbuch_schreiben`; der Kern prüft das Drehbuch gegen die Probe, sobald sie da ist, und bis dahin ist der Abschnitt nicht bereit.",
                    warten.as_secs()
                );
                if !sym_befunde.is_empty() {
                    aus["befunde"] = json!(sym_befunde);
                    hinweis.push_str(&format!(
                        " Fachliche Prüfhinweise ({}): bitte vor dem Abschnitt berichtigen.",
                        sym_befunde.len()
                    ));
                }
                aus["hinweis"] = json!(hinweis);
            }
        }
        pretty(&aus)
    }

    /// A section of `plan` that is ready is not built a second time (#2713): refused, with its point.
    fn schon_bereit(&self, plan: &str, passt: impl Fn(&AbschnittStand) -> bool) -> ToolResult<()> {
        let fertig = erklaer::stand(&self.vault, plan, usize::MAX)
            .map_err(fehler)?
            .abschnitte
            .into_iter()
            .find(|a| a.bereit && passt(a));
        match fertig {
            Some(a) => Err(format!(
                "Fehler: Der Abschnitt zu `punkt` {} ist schon fertig vorbereitet (Tafel {}). Bau ihn nicht noch einmal, mach mit dem nächsten fehlenden Punkt weiter.",
                a.punkt, a.tafel
            )),
            None => Ok(()),
        }
    }

    /// How often a tile of this title was built for this plan: a mended tile keeps its title.
    fn erklaer_runden(&self, plan: &str, titel: &str) -> ToolResult<usize> {
        let gleiche: Vec<String> = tafeln::liste(&self.vault, None)
            .map_err(fehler)?
            .into_iter()
            .filter(|t| t.titel == titel)
            .map(|t| t.id)
            .collect();
        let feld = |e: &lern_core::log::Event, k: &str| {
            e.get(k).and_then(Value::as_str).map(str::to_string)
        };
        Ok(protokoll::lesen(&self.vault, None)
            .map_err(fehler)?
            .iter()
            .filter(|e| {
                feld(e, "art").as_deref() == Some("wb_probe_bitte")
                    && feld(e, "plan").as_deref() == Some(plan)
                    && feld(e, "tafel").is_some_and(|t| gleiche.contains(&t))
            })
            .count())
    }

    /// The probe of a new tile, once the app wrote it; none after `warten`.
    // shortcut: reads the whole log of the whiteboards four times a second; watch the folder
    // instead if that log ever grows beyond what a read of a few ms takes.
    fn erklaer_probe(&self, tafel: &str, warten: Duration) -> ToolResult<Option<Probe>> {
        let bis = Instant::now() + warten;
        loop {
            if let Some(p) = erklaer::probe_von(&self.vault, tafel).map_err(fehler)? {
                return Ok(Some(p));
            }
            if Instant::now() >= bis {
                return Ok(None);
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }

    /// The section of one point of the plan, as one line `wb_abschnitt`; the log checks the
    /// script against the probe of the tile. Says what is still missing for „bereit“.
    pub fn drehbuch_schreiben(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let art = json!("wb_abschnitt");
        let mut paare = vec![("art", &art)];
        for k in ["plan", "punkt", "tafel", "drehbuch", "fragen", "formeln"] {
            paare.push((k, &e[k]));
        }
        let ev = ereignis(&paare);
        self.schreiben_frei(w)?;
        let plan = e["plan"].as_str().unwrap_or_default();
        let tafel = e["tafel"].as_str().unwrap_or_default();
        // Its script may still be mended; a second tile for the same point may not come.
        self.schon_bereit(plan, |a| {
            e["punkt"].as_u64() == Some(a.punkt as u64) && a.tafel != tafel
        })?;
        if let (Ok(Some(p)), Ok(t)) = (
            erklaer::probe_von(&self.vault, tafel),
            tafeln::lesen(&self.vault, tafel),
        ) {
            if !p.befunde.is_empty() && self.erklaer_runden(plan, &t.tafel.titel)? < MAX_RUNDEN {
                let erstes = p.befunde[0].text.as_str();
                return Err(format!(
                    "Fehler: Die Probe der Kachel „{}“ hat {} Befund(e) (z. B. {erstes}). Berichtige sie erst mit `erklaer_bauen` unter demselben `titel` (Runde 2 von {MAX_RUNDEN}), bevor du `drehbuch_schreiben` aufrufst.",
                    t.tafel.titel,
                    p.befunde.len()
                ));
            }
        }
        if w.trocken {
            // The log has no check without writing; dry is the script against the probe.
            let d: Vec<DrehbuchSchritt> = serde_json::from_value(e["drehbuch"].clone())
                .map_err(|f| format!("Fehler: `drehbuch`: {f}"))?;
            let probe = erklaer::probe_von(&self.vault, tafel).map_err(fehler)?;
            let f = erklaer::pruefe_drehbuch(&d, probe.as_ref());
            if !f.is_empty() {
                return Err(format!("Fehler: {}", f.join(" ")));
            }
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        {
            let _sperre = self.sperre(w)?;
            protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
                .map_err(fehler)?;
        }
        let punkt = usize::try_from(e["punkt"].as_u64().unwrap_or_default()).unwrap_or_default();
        let stand = erklaer::stand(&self.vault, plan, punkt + 1)
            .map_err(fehler)?
            .abschnitte
            .into_iter()
            .find(|a| a.punkt == punkt);
        let hinweis = match &stand {
            Some(a) if a.bereit => "Der Abschnitt ist bereit.",
            Some(a) if a.fragen == 0 => "Noch nicht bereit: Dem Abschnitt fehlt eine Frage. Schreib ihn mit `fragen` noch einmal.",
            Some(a) if a.probe == ProbeStand::Befunde => "Der Abschnitt steht mit Befund: Die Probe seiner Kachel hat Befunde.",
            _ => "Noch nicht bereit: Die Probe der Kachel steht aus. Kommt sie, prüft der Kern das Drehbuch gegen sie.",
        };
        pretty(&json!({ "gespeichert": true, "abschnitt": stand, "hinweis": hinweis }))
    }

    /// Commands to the tile on show during a question in between (0.8.9, H6): one line
    /// `wb_befehl`, which the app hands to the tile at once. The log checks it against the step
    /// the tile stands on.
    pub fn erklaer_befehl(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let plan = e["plan"].as_str().ok_or("Fehler: `plan` fehlt.")?;
        let zahl = |k: &str| {
            e[k].as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .ok_or(format!("Fehler: `{k}` ist eine ganze Zahl ab 0."))
        };
        let ev = erklaer::befehl::ereignis(
            &self.vault,
            plan,
            zahl("punkt")?,
            zahl("zeile")?,
            &e["befehle"],
        )
        .map_err(fehler)?;
        self.schreiben_frei(w)?;
        if w.trocken {
            erklaer::befehl::pruefe(&self.vault, &ev)
                .map_err(fehler)?
                .map_err(|f| format!("Fehler: {f}"))?;
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        {
            let _sperre = self.sperre(w)?;
            protokoll::schreibe(&self.vault, ev, chrono::Local::now().fixed_offset())
                .map_err(fehler)?;
        }
        pretty(&json!({
            "gespeichert": true,
            "hinweis": "Die App gibt die Befehle sofort an die Kachel. Antworte kurz; nach seinem „Weiter“ geht das Drehbuch an derselben Stelle weiter.",
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{self, json as parse};
    use crate::tutor::TutorKasten;
    use lern_core::dialog::{WerkzeugAufruf, Werkzeugkasten};
    use lern_core::skills;
    use lern_core::Vault;

    const PLAN: &str = "01M61H2E00000000000000PA01";
    const SEITE: &str = r#"<div data-schritt="1" data-teil="linie">Linie</div>
<div data-schritt="3" data-teil="zylinder">Zylinder</div>
<script>
Erklaer.regler("lambda", {titel: "λ", von: -2, bis: 2, wert: 1}, (w) => {
  for (let i = 0; i < 3; i++) { w += i; }
});
</script>"#;
    const KURZ: Duration = Duration::from_millis(50);

    fn wunsch() -> Wunsch {
        Wunsch::default()
    }

    fn beispiel() -> (tempfile::TempDir, Werkzeuge) {
        let (d, w) = testhilfe::beispiel();
        w.vault().set_device("test").unwrap();
        (d, w)
    }

    fn bau(titel: &str) -> Value {
        json!({"plan": PLAN, "titel": titel, "html": SEITE, "breite": 800, "hoehe": 450})
    }

    fn log(v: &Vault, art: &str) -> Vec<lern_core::log::Event> {
        protokoll::lesen(v, None)
            .unwrap()
            .into_iter()
            .filter(|e| e["art"] == art)
            .collect()
    }

    /// What the app does (H5): answers the newest request with a probe.
    fn probe(v: &Vault, tafel: &str, befunde: Value) {
        let e = json!({"art": "wb_probe", "plan": PLAN, "tafel": tafel, "schritte": 3,
            "teile": [{"name": "linie", "ab": 1}, {"name": "zylinder", "ab": 3}],
            "regler": [{"name": "lambda", "von": -2, "bis": 2}], "befunde": befunde});
        let e = e.as_object().unwrap().clone();
        protokoll::schreibe(v, e, chrono::Local::now().fixed_offset()).unwrap();
    }

    /// The app as a thread: waits for the next request and answers it.
    fn app(v: &Vault, befunde: Value) -> std::thread::JoinHandle<()> {
        let (v, vorher) = (v.clone(), log(v, "wb_probe_bitte").len());
        std::thread::spawn(move || {
            for _ in 0..500 {
                let bitten = log(&v, "wb_probe_bitte");
                if let Some(b) = bitten.get(vorher) {
                    return probe(&v, b["tafel"].as_str().unwrap(), befunde);
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            panic!("keine Bitte um eine Probe");
        })
    }

    fn drehbuch(tafel: &str, teil: &str) -> Value {
        json!({"plan": PLAN, "punkt": 0, "tafel": tafel,
            "drehbuch": [
                {"satz": "Eine lange Linie mit $\\lambda$.", "befehle": [{"schritt": 1}, {"zeige": {"art": "zeiger", "teil": "linie"}}]},
                {"satz": "Darum ein Zylinder.", "befehle": [{"schritt": 3}, {"zeige": {"art": "kreis", "teil": teil}}, {"regler": {"name": "lambda", "wert": 2}}]},
            ],
            "fragen": [{"text": "Welche Hülle passt?", "richtig": [0],
                "optionen": [{"text": "Zylinder", "erklaerung": "Ja, wegen der Symmetrie."}, {"text": "Würfel"}]}],
            "formeln": ["$E = \\frac{\\lambda}{2\\pi\\varepsilon_0 r}$"]})
    }

    #[test]
    fn the_templates_come_as_a_list_and_one_with_its_page() {
        let (_d, w) = beispiel();
        let a = parse(&w.erklaer_vorlagen(&json!({})).unwrap());
        assert_eq!(a["vorlagen"].as_array().unwrap().len(), VORLAGEN.len());
        assert_eq!(a["vorlagen"][0]["key"], "geruest");
        assert!(a["vorlagen"][0]["beschreibung"].is_string() && a.get("html").is_none());
        // #2206: whoever fetches a page is told which way the y of an SVG runs.
        assert!(a["hinweis"]
            .as_str()
            .unwrap()
            .contains(erklaer::vorlagen::SVG_Y_ACHSE));
        let a = parse(&w.erklaer_vorlagen(&json!({"key": "3d"})).unwrap());
        let seite = VORLAGEN.iter().find(|v| v.key == "3d").unwrap().html;
        assert_eq!(a["html"], seite);
        // No key of a tile either, whatever the library grows to: a key has no `_`.
        let f = w.erklaer_vorlagen(&json!({"key": "gibt_es_nicht"}));
        let f = f.unwrap_err();
        assert!(
            f.contains("„gibt_es_nicht“") && f.contains("geruest, funktion"),
            "{f}"
        );
        // The error names the templates and, for the library, where its list is.
        assert!(f.contains("ohne `key`"), "{f}");
        assert!(!f.contains(bibliothek::BIBLIOTHEK[0].key), "{f}");
    }

    #[test]
    fn the_library_comes_as_a_list_with_subject_and_one_tile_with_its_page() {
        let (_d, w) = beispiel();
        let a = parse(&w.erklaer_vorlagen(&json!({})).unwrap());
        let liste = a["bibliothek"].as_array().unwrap();
        assert_eq!(liste.len(), bibliothek::BIBLIOTHEK.len());
        let erste = &bibliothek::BIBLIOTHEK[0];
        assert_eq!(
            liste[0],
            json!({"key": erste.key, "fach": erste.fach, "titel": erste.titel, "beschreibung": erste.beschreibung})
        );
        // Every key of the list gives its page, and next to a page the list stays away.
        for k in bibliothek::BIBLIOTHEK {
            let a = parse(&w.erklaer_vorlagen(&json!({"key": k.key})).unwrap());
            assert_eq!(a["html"], k.html, "{}", k.key);
            assert!(a.get("bibliothek").is_none(), "{}", k.key);
        }
    }

    /// Test point 2 (core): the tile is written, the app is asked, and the probe comes back with
    /// what the script may name.
    #[test]
    fn building_writes_the_tile_asks_for_the_probe_and_brings_it_back() {
        let (_d, w) = beispiel();
        let faden = app(w.vault(), json!([]));
        let a = w
            .erklaer_bauen(&bau("Linienladung"), &wunsch(), Duration::from_secs(10))
            .unwrap();
        faden.join().unwrap();
        let a = parse(&a);
        let tafel = a["tafel"].as_str().unwrap();
        assert_eq!((&a["probe"], &a["runde"]), (&json!("bestanden"), &json!(1)));
        assert_eq!(a["schritte"], 3);
        assert_eq!(a["teile"][1], json!({"name": "zylinder", "ab": 3}));
        assert_eq!(a["regler"][0]["name"], "lambda");
        assert!(a["hinweis"]
            .as_str()
            .unwrap()
            .contains("`drehbuch_schreiben`"));
        // An Erklärkachel with the beat in its loop, and nothing on a whiteboard.
        let t = tafeln::lesen(w.vault(), tafel).unwrap();
        assert_eq!(t.tafel.geruest, Some(erklaer::GERUEST));
        let skript = std::fs::read_to_string(t.skript.unwrap()).unwrap();
        assert!(skript.contains(erklaer::TAKT), "{skript}");
        let bitte = &log(w.vault(), "wb_probe_bitte")[0];
        assert_eq!(bitte["plan"], PLAN);
        assert_eq!(bitte["tafel"], tafel);
        assert_eq!(
            (&bitte["breite"], &bitte["hoehe"]),
            (&json!(800), &json!(450))
        );
        assert!(log(w.vault(), "wb_block").is_empty());
    }

    #[test]
    fn without_a_probe_in_time_the_tile_stays_and_the_answer_says_so() {
        let (_d, w) = beispiel();
        let seit = Instant::now();
        let a = parse(
            &w.erklaer_bauen(&bau("Linienladung"), &wunsch(), KURZ)
                .unwrap(),
        );
        assert!(seit.elapsed() < Duration::from_secs(5));
        assert_eq!(a["probe"], "gebeten");
        assert!(a.get("teile").is_none());
        assert!(a["hinweis"].as_str().unwrap().contains("keine Probe"));
        assert_eq!(tafeln::liste(w.vault(), None).unwrap().len(), 1);
    }

    #[test]
    fn a_refused_tile_writes_nothing_and_a_dry_run_neither() {
        let (_d, w) = beispiel();
        let mut netz = bau("Netz");
        netz["html"] = json!("<script>fetch('https://x.example');</script>");
        let f = w.erklaer_bauen(&netz, &wunsch(), KURZ).unwrap_err();
        assert!(f.contains("`fetch`") && f.contains("gesperrt"), "{f}");
        let mut ohne = bau("Schleife");
        ohne["html"] = json!("<script>for (;;) x++;</script>");
        let f = w.erklaer_bauen(&ohne, &wunsch(), KURZ).unwrap_err();
        assert!(f.contains("keinen Rumpf"), "{f}");
        let mut plan = bau("Plan");
        plan["plan"] = json!("kein-plan");
        let f = w.erklaer_bauen(&plan, &wunsch(), KURZ).unwrap_err();
        assert!(f.contains("`plan` ist die Kennung"), "{f}");
        let mut breit = bau("Breit");
        breit["breite"] = json!(0);
        let f = w.erklaer_bauen(&breit, &wunsch(), KURZ).unwrap_err();
        assert!(f.contains("`breite` ist eine ganze Zahl ab 1"), "{f}");
        let f = w.erklaer_bauen(&json!({"plan": PLAN}), &wunsch(), KURZ);
        assert!(f.unwrap_err().contains("`titel` fehlt"));
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let a = parse(&w.erklaer_bauen(&bau("Probe"), &trocken, KURZ).unwrap());
        assert_eq!(a["gespeichert"], false);
        assert!(tafeln::liste(w.vault(), None).unwrap().is_empty());
        assert!(log(w.vault(), "wb_probe_bitte").is_empty());
    }

    /// #1852: if `tafeln::schreiben` fails, no ghost `aktion: neu` trail may remain in `bruecke`.
    #[test]
    fn failed_tafeln_schreiben_leaves_no_ghost_trail_in_bruecke() {
        let (_d, w) = beispiel();
        // Block `tafeln/` with a regular file so `tafeln::schreiben` fails when creating the dir.
        let tafeln_pfad = w.vault().path("tafeln");
        if tafeln_pfad.is_dir() {
            std::fs::remove_dir_all(&tafeln_pfad).unwrap();
        }
        std::fs::write(&tafeln_pfad, "block").unwrap();

        let err = w.erklaer_bauen(&bau("Geisterkachel"), &wunsch(), KURZ);
        assert!(err.is_err(), "expected tafeln::schreiben to fail");

        let spur = lern_core::log::read_all(&w.vault().path(bruecke::SPUR_ORDNER)).unwrap();
        let geister: Vec<_> = spur
            .events
            .iter()
            .filter(|e| e.get("werkzeug").and_then(Value::as_str) == Some("erklaer_bauen"))
            .collect();
        assert!(
            geister.is_empty(),
            "failed tafeln::schreiben must not leave a ghost bruecke trail: {geister:?}"
        );
        assert!(log(w.vault(), "wb_probe_bitte").is_empty());
    }

    /// „Höchstens zwei Runden je Kachel, dann bleibt der Abschnitt mit Befund stehen“: the
    /// findings come back word for word, the second round says it was the last, a third is refused.
    #[test]
    fn a_tile_has_two_rounds_and_its_findings_come_back_word_for_word() {
        let (_d, w) = beispiel();
        let befund =
            json!([{"schritt": 3, "teil": "zylinder", "text": "„E(r)“ überdeckt „r“ (12 px)."}]);
        let mut letzte = String::new();
        for (runde, wort) in [(1, "noch einmal"), (2, "zweite Runde")] {
            let faden = app(w.vault(), befund.clone());
            let a = w
                .erklaer_bauen(&bau("Zylinder"), &wunsch(), Duration::from_secs(10))
                .unwrap();
            faden.join().unwrap();
            let a = parse(&a);
            assert_eq!(
                (&a["probe"], &a["runde"]),
                (&json!("befunde"), &json!(runde))
            );
            assert_eq!(a["befunde"], befund);
            assert!(a["hinweis"].as_str().unwrap().contains(wort), "{a}");
            letzte = a["tafel"].as_str().unwrap().to_string();
            if runde == 1 {
                let err = w
                    .drehbuch_schreiben(&drehbuch(&letzte, "zylinder"), &wunsch())
                    .unwrap_err();
                assert!(
                    err.contains("Befund") && err.contains("Runde 2"),
                    "round-1 tile with probe findings must be rejected: {err}"
                );
            }
        }
        let applog = lern_core::applog::letzte(w.vault(), 10);
        assert!(
            applog
                .iter()
                .any(|z| z.contains("Erklärkachel-Probe") && z.contains("überdeckt")),
            "{applog:?}"
        );
        let f = w
            .erklaer_bauen(&bau("Zylinder"), &wunsch(), KURZ)
            .unwrap_err();
        assert!(
            f.contains("schon 2 Runden") && f.contains("`drehbuch_schreiben`"),
            "{f}"
        );
        assert_eq!(tafeln::liste(w.vault(), None).unwrap().len(), 2);
        // Another tile of the plan, and the same title in another preparation, start anew.
        let mut anderer = bau("Zylinder");
        anderer["plan"] = json!("01M61H2E00000000000000PA02");
        for b in [bau("Deckel"), anderer] {
            assert_eq!(
                parse(&w.erklaer_bauen(&b, &wunsch(), KURZ).unwrap())["runde"],
                1
            );
        }
        // The section is written all the same and stands with its finding, not ready.
        let a = parse(
            &w.drehbuch_schreiben(&drehbuch(&letzte, "zylinder"), &wunsch())
                .unwrap(),
        );
        assert_eq!(a["abschnitt"]["bereit"], false);
        assert_eq!(a["abschnitt"]["befunde"], befund);
        assert!(a["hinweis"].as_str().unwrap().contains("mit Befund"), "{a}");
    }

    /// Test point 2 (core): a section is ready only with a passed probe, a script that fits it
    /// and a question; the script is checked against what the tile has.
    #[test]
    fn the_section_is_checked_against_the_probe_and_says_what_is_missing() {
        let (_d, w) = beispiel();
        let a = parse(
            &w.erklaer_bauen(&bau("Linienladung"), &wunsch(), KURZ)
                .unwrap(),
        );
        let tafel = a["tafel"].as_str().unwrap().to_string();
        // No probe yet: written, not ready.
        let a = parse(
            &w.drehbuch_schreiben(&drehbuch(&tafel, "zylinder"), &wunsch())
                .unwrap(),
        );
        assert_eq!(
            (&a["gespeichert"], &a["abschnitt"]["bereit"]),
            (&json!(true), &json!(false))
        );
        assert!(a["hinweis"].as_str().unwrap().contains("steht aus"), "{a}");
        probe(w.vault(), &tafel, json!([]));
        // A part the tile does not have: refused with what there is, nothing written.
        let f = w
            .drehbuch_schreiben(&drehbuch(&tafel, "deckel"), &wunsch())
            .unwrap_err();
        assert!(
            f.contains("Teil „deckel“ gibt es nicht; es gibt: linie, zylinder"),
            "{f}"
        );
        let mut frueh = drehbuch(&tafel, "zylinder");
        frueh["drehbuch"][1]["befehle"][0] = json!({"schritt": 2});
        let f = w.drehbuch_schreiben(&frueh, &wunsch()).unwrap_err();
        assert!(f.contains("erst ab Schritt 3"), "{f}");
        assert_eq!(log(w.vault(), "wb_abschnitt").len(), 1);
        // Without a question it is written, but does not count.
        let mut ohne = drehbuch(&tafel, "zylinder");
        ohne["fragen"] = json!([]);
        let a = parse(&w.drehbuch_schreiben(&ohne, &wunsch()).unwrap());
        assert_eq!(a["abschnitt"]["bereit"], false);
        assert!(
            a["hinweis"].as_str().unwrap().contains("fehlt eine Frage"),
            "{a}"
        );
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let a = w.drehbuch_schreiben(&drehbuch(&tafel, "zylinder"), &trocken);
        assert_eq!(parse(&a.unwrap())["gespeichert"], false);
        let f = w.drehbuch_schreiben(&drehbuch(&tafel, "deckel"), &trocken);
        assert!(f.unwrap_err().contains("Teil „deckel“ gibt es nicht"));
        assert_eq!(log(w.vault(), "wb_abschnitt").len(), 2);

        let a = parse(
            &w.drehbuch_schreiben(&drehbuch(&tafel, "zylinder"), &wunsch())
                .unwrap(),
        );
        assert_eq!(a["abschnitt"]["bereit"], true);
        assert_eq!(a["abschnitt"]["probe"], "bestanden");
        assert_eq!(a["hinweis"], "Der Abschnitt ist bereit.");
        // #2713: ready is ready, its tile is not made a second time, under no other name either.
        for f in [
            w.drehbuch_schreiben(&drehbuch("andere", "zylinder"), &wunsch()),
            w.erklaer_bauen(&bau("Linienladung"), &wunsch(), KURZ),
        ] {
            assert!(f.unwrap_err().contains("schon fertig vorbereitet"));
        }
        assert_eq!(log(w.vault(), "wb_abschnitt").len(), 3);
        let s = erklaer::stand(w.vault(), PLAN, 3).unwrap();
        assert_eq!((s.bereit, s.geplant), (1, 3));
        let abschnitt = &erklaer::abschnitte(w.vault(), PLAN).unwrap()[0];
        assert_eq!(abschnitt.formeln.len(), 1);
        assert_eq!(
            abschnitt.fragen[0].optionen[0].erklaerung.as_deref(),
            Some("Ja, wegen der Symmetrie.")
        );
    }

    /// Test point 7 (core): during a question the tutor circles the lid of the tile on show; the
    /// command lands in the log for the app, checked against the step the tile stands on.
    #[test]
    fn a_command_in_a_question_is_logged_for_the_app_and_checked() {
        let (_d, w) = beispiel();
        let tafel = parse(
            &w.erklaer_bauen(&bau("Linienladung"), &wunsch(), KURZ)
                .unwrap(),
        )["tafel"]
            .as_str()
            .unwrap()
            .to_string();
        probe(w.vault(), &tafel, json!([]));
        w.drehbuch_schreiben(&drehbuch(&tafel, "zylinder"), &wunsch())
            .unwrap();
        let ruf = |zeile: u64, befehle: Value| json!({"plan": PLAN, "punkt": 0, "zeile": zeile, "befehle": befehle});
        let kreis = json!([{"zeige": {"art": "kreis", "teil": "zylinder"}}]);
        let f = w
            .erklaer_befehl(&ruf(0, kreis.clone()), &wunsch())
            .unwrap_err();
        assert!(f.contains("erst ab Schritt 3"), "{f}");
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let a = parse(&w.erklaer_befehl(&ruf(1, kreis.clone()), &trocken).unwrap());
        assert_eq!(a["gespeichert"], false);
        assert!(log(w.vault(), "wb_befehl").is_empty());
        let a = parse(&w.erklaer_befehl(&ruf(1, kreis.clone()), &wunsch()).unwrap());
        assert_eq!(a["gespeichert"], true);
        assert!(a["hinweis"]
            .as_str()
            .unwrap()
            .contains("an derselben Stelle"));
        let l = log(w.vault(), "wb_befehl");
        assert_eq!(
            (l.len(), &l[0]["tafel"], &l[0]["befehle"]),
            (1, &json!(tafel), &kreis)
        );
        let f = w
            .erklaer_befehl(&ruf(9, kreis.clone()), &wunsch())
            .unwrap_err();
        assert!(f.contains("das Drehbuch hat 2 Sätze"), "{f}");
        let f = w.erklaer_befehl(&json!({"plan": PLAN, "punkt": 0}), &wunsch());
        assert!(f.unwrap_err().contains("`zeile` ist eine ganze Zahl"));
    }

    /// Abo and API: both run a free turn's kasten, and it knows the three tools.
    #[test]
    fn the_tutor_of_a_free_turn_has_the_three_tools() {
        let (_d, w) = beispiel();
        let wahl = skills::waehle(skills::FREI);
        let jetzt = chrono::Local::now().fixed_offset();
        let mut k = TutorKasten::neu(w.vault().clone(), &wahl, jetzt).unwrap();
        let mut rufe = |name: &str, eingabe: Value| {
            k.ausfuehren(&WerkzeugAufruf {
                id: "t1".into(),
                name: name.into(),
                eingabe,
            })
        };
        let e = rufe("erklaer_vorlagen", json!({"key": "geruest"}));
        assert!(!e.fehler && e.text.contains("data-schritt"), "{}", e.text);
        // Refused by the tool itself, so it is there; a good tile would wait for the app.
        let e = rufe(
            "erklaer_bauen",
            json!({"plan": PLAN, "titel": "Netz", "html": "<script>fetch('x')</script>"}),
        );
        assert!(e.fehler && e.text.contains("gesperrt"), "{}", e.text);
        let e = rufe("drehbuch_schreiben", json!({"plan": PLAN, "punkt": 0}));
        assert!(e.fehler && e.text.contains("`tafel`"), "{}", e.text);
        let e = rufe(
            "erklaer_befehl",
            json!({"plan": PLAN, "punkt": 0, "zeile": 0}),
        );
        assert!(
            e.fehler && e.text.contains("keinen Abschnitt"),
            "{}",
            e.text
        );
        let spur = lern_core::log::read_all(&w.vault().path(bruecke::SPUR_ORDNER)).unwrap();
        let wie: Vec<&str> = spur
            .events
            .iter()
            .filter_map(|e| e["ergebnis"].as_str())
            .collect();
        assert_eq!(wie, ["gelesen", "abgelehnt", "abgelehnt", "abgelehnt"]);
    }

    /// 0.9, DID-SYM (#2785, #1931, #1926): `erklaer_bauen` runs the symbol collision and
    /// QM sign/`i`-factor check on the tile HTML and surfaces findings in `befunde` and `applog`.
    #[test]
    fn erklaer_bauen_reports_symbol_collision_and_qm_sign_findings() {
        let (_d, w) = beispiel();
        let html = r#"<div data-schritt="1">
<ul><li>$L$: Lagrange-Funktion</li><li>$L$: Drehimpuls</li></ul>
<p>Leitfrage: Was gilt für $\hat{E}^2 = +\hbar^2\partial_t^2$?</p>
</div>"#;
        let kachel =
            json!({"plan": PLAN, "titel": "DID-SYM", "html": html, "breite": 800, "hoehe": 450});

        // 1. Dry run returns findings immediately.
        let trocken = Wunsch {
            trocken: true,
            ..Wunsch::default()
        };
        let a = parse(&w.erklaer_bauen(&kachel, &trocken, KURZ).unwrap());
        let b = a["befunde"].as_array().unwrap();
        assert!(
            b.iter()
                .any(|x| x["text"].as_str().unwrap().contains("Symbolkollision")),
            "{a}"
        );
        assert!(
            b.iter()
                .any(|x| x["text"].as_str().unwrap().contains("Vorzeichen-/i-Faktor")),
            "{a}"
        );

        // 2. Real run with app probe returning no visual findings still reports didactic findings.
        let faden = app(w.vault(), json!([]));
        let a = parse(
            &w.erklaer_bauen(&kachel, &wunsch(), Duration::from_secs(10))
                .unwrap(),
        );
        faden.join().unwrap();
        assert_eq!(a["probe"], "befunde", "{a}");
        assert!(a["hinweis"].as_str().unwrap().contains("Berichtige"), "{a}");
        let b = a["befunde"].as_array().unwrap();
        assert_eq!(b.len(), 2, "{a}");
        let applog = lern_core::applog::letzte(w.vault(), 10);
        assert!(
            applog
                .iter()
                .any(|z| z.contains("Erklärkachel-Probe") && z.contains("Symbolkollision")),
            "{applog:?}"
        );

        // 3. Even if the app probe times out, findings are attached to the response.
        let mut kachel2 = kachel.clone();
        kachel2["titel"] = json!("DID-SYM-Timeout");
        let a = parse(&w.erklaer_bauen(&kachel2, &wunsch(), KURZ).unwrap());
        assert_eq!(a["probe"], "gebeten", "{a}");
        assert_eq!(a["befunde"].as_array().unwrap().len(), 2, "{a}");
        assert!(
            a["hinweis"]
                .as_str()
                .unwrap()
                .contains("Fachliche Prüfhinweise (2)"),
            "{a}"
        );

        // 4. `drehbuch_schreiben` rejects the round-1 tile with the same didactic findings,
        // and after round 2 `drehbuch_schreiben` and `erklaer::stand` agree that it is `befunde`
        // and not `bereit`.
        let mut kachel_r1 = kachel.clone();
        kachel_r1["titel"] = json!("DID-SYM-Rundentest");
        let faden = app(w.vault(), json!([]));
        let r1 = parse(
            &w.erklaer_bauen(&kachel_r1, &wunsch(), Duration::from_secs(10))
                .unwrap(),
        );
        faden.join().unwrap();
        assert_eq!(r1["probe"], "befunde", "{r1}");
        let tafel_r1 = r1["tafel"].as_str().unwrap();
        let err = w
            .drehbuch_schreiben(&drehbuch(tafel_r1, "zylinder"), &wunsch())
            .unwrap_err();
        assert!(err.contains("2 Befund(e)"), "{err}");

        let faden = app(w.vault(), json!([]));
        let r2 = parse(
            &w.erklaer_bauen(&kachel_r1, &wunsch(), Duration::from_secs(10))
                .unwrap(),
        );
        faden.join().unwrap();
        assert_eq!(r2["runde"], 2, "{r2}");
        assert_eq!(r2["probe"], "befunde", "{r2}");
        let tafel_r2 = r2["tafel"].as_str().unwrap();
        let d2 = parse(
            &w.drehbuch_schreiben(&drehbuch(tafel_r2, "zylinder"), &wunsch())
                .unwrap(),
        );
        assert_eq!(d2["abschnitt"]["probe"], "befunde", "{d2}");
        assert_eq!(d2["abschnitt"]["bereit"], false, "{d2}");
        assert_eq!(
            d2["abschnitt"]["befunde"].as_array().unwrap().len(),
            2,
            "{d2}"
        );
        let s = erklaer::stand(w.vault(), PLAN, 1).unwrap();
        assert_eq!(s.abschnitte[0].probe, ProbeStand::Befunde);
        assert!(!s.abschnitte[0].bereit);
        assert_eq!(s.abschnitte[0].befunde.len(), 2);

        // 5. A convention hint (#1926 plus form with mode function) goes to `fachhinweise`
        // and does not block `probe: bestanden` or `bereit`.
        let kachel_conv = json!({
            "plan": PLAN,
            "titel": "DID-SYM-Konvention",
            "html": r#"<div data-schritt="1" data-teil="linie">$\hat{\vec E} = \varepsilon_\omega(\hat a\vec f + \hat a^\dagger\vec f^*)$</div>"#,
            "breite": 800,
            "hoehe": 450
        });
        let faden = app(w.vault(), json!([]));
        let ac = parse(
            &w.erklaer_bauen(&kachel_conv, &wunsch(), Duration::from_secs(10))
                .unwrap(),
        );
        faden.join().unwrap();
        assert_eq!(ac["probe"], "bestanden", "{ac}");
        assert!(ac["befunde"].as_array().unwrap().is_empty(), "{ac}");
        assert!(
            ac["fachhinweise"][0]
                .as_str()
                .unwrap()
                .contains("weicht von der Skript-Konvention ab"),
            "{ac}"
        );
    }
}
