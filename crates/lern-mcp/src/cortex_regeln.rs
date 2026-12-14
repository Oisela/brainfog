//! Per-Cortex persistent learning rules and guided Cortex onboarding tools (CX1):
//! `cortex_lernregeln`, `cortex_lernregel_speichern`, `cortex_lernregel_entfernen`,
//! `cortex_onboarding`, `cortex_onboarding_speichern`.
//! All rules and validation live in `lern_core::lehrhinweise` and `lern_core::cortex`;
//! this handles release checks, locking, dry runs, trails, and JSON shaping.

use lern_core::bruecke::SpurNeu;
use lern_core::{cortex, dateien, lehrhinweise, Id};
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn leer_ist_keins(s: Option<&str>) -> Option<&str> {
    s.map(str::trim).filter(|t| !t.is_empty())
}

impl Werkzeuge {
    /// Lists persistent per-Cortex learning rules (for one Cortex or all) and, when `cortex` is
    /// given, the current tutor summary for that Cortex.
    pub fn cortex_lernregeln(&self, cortex_name: Option<&str>) -> ToolResult {
        let cortex_name = leer_ist_keins(cortex_name);
        let regeln = match cortex_name {
            Some(c) => lehrhinweise::regeln_laden(&self.vault, c),
            None => lehrhinweise::regeln_alle(&self.vault),
        }
        .map_err(|e| format!("Fehler: {e}"))?;
        let tutor_text = match cortex_name {
            Some(c) => {
                cortex::fuer_tutor_nach_name(&self.vault, c).map_err(|e| format!("Fehler: {e}"))?
            }
            None => None,
        };
        pretty(&json!({
            "cortex": cortex_name,
            "regeln": regeln,
            "tutor_text": tutor_text,
        }))
    }

    /// Saves a persistent learning rule for a Cortex (e.g. from chat or board feedback).
    pub fn cortex_lernregel_speichern(
        &self,
        cortex_name: &str,
        text: &str,
        quelle: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let cortex_name = cortex_name.trim();
        let text = text.trim();
        if cortex_name.is_empty() || cortex_name.contains('/') || cortex_name.contains('\\') {
            return Err("Fehler: `cortex` muss ein Ordnername ohne Schrägstrich sein.".into());
        }
        if text.is_empty()
            || text.contains('\n')
            || text.chars().count() > lehrhinweise::MAX_REGEL_ZEICHEN
        {
            return Err(format!(
                "Fehler: `text` ist eine Zeile mit höchstens {} Zeichen.",
                lehrhinweise::MAX_REGEL_ZEICHEN
            ));
        }
        let bestehend = lehrhinweise::regeln_laden(&self.vault, cortex_name)
            .map_err(|e| format!("Fehler: {e}"))?;
        if bestehend.iter().any(|r| r.text.eq_ignore_ascii_case(text)) {
            return Err("Fehler: Diese Lernregel gibt es für diesen Cortex schon.".into());
        }
        if bestehend.len() >= lehrhinweise::MAX_REGELN_JE_CORTEX {
            return Err(format!(
                "Fehler: Für diesen Cortex gelten schon {} Lernregeln: entferne zuerst eine.",
                lehrhinweise::MAX_REGELN_JE_CORTEX
            ));
        }
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let spur = SpurNeu {
            werkzeug: "cortex_lernregel_speichern".into(),
            aktion: "neu".into(),
            pfad: lehrhinweise::REGELN_ORDNER.into(),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts gespeichert."))?;
        let jetzt = chrono::Local::now().fixed_offset();
        let neu = lehrhinweise::regel_speichern(
            &self.vault,
            cortex_name,
            text,
            leer_ist_keins(quelle),
            jetzt,
        )
        .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({
            "gespeichert": true,
            "regel": neu,
            "hinweis": "Gilt dauerhaft für diesen Cortex und fließt automatisch in Vorbereitung und Tutor-Kontext ein.",
        }))
    }

    /// Removes a persistent per-Cortex learning rule by its ID.
    pub fn cortex_lernregel_entfernen(&self, id: &str, w: &Wunsch) -> ToolResult {
        let parsed: Id = id
            .trim()
            .parse()
            .map_err(|_| format!("Fehler: Ungültige Regel-ID `{id}`."))?;
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        let ziel = lehrhinweise::regeln_alle(&self.vault)
            .map_err(|e| format!("Fehler: {e}"))?
            .into_iter()
            .find(|r| r.id == parsed)
            .ok_or_else(|| format!("Fehler: Keine aktive Lernregel mit der ID `{parsed}`."))?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "regel": ziel }));
        }
        let spur = SpurNeu {
            werkzeug: "cortex_lernregel_entfernen".into(),
            aktion: "geaendert".into(),
            pfad: lehrhinweise::REGELN_ORDNER.into(),
            id: Some(ziel.id.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts geändert."))?;
        let jetzt = chrono::Local::now().fixed_offset();
        let weg = lehrhinweise::regel_entfernen(&self.vault, parsed, jetzt)
            .map_err(|e| format!("Fehler: {e}"))?;
        pretty(&json!({
            "gespeichert": true,
            "entfernt": weg,
        }))
    }

    fn datei_vault_finden(&self, datei_vault: Option<&str>, ordner: &str) -> ToolResult<Id> {
        if let Some(dv) = leer_ist_keins(datei_vault) {
            return dv
                .parse()
                .map_err(|_| format!("Fehler: Ungültige Datei-Vault-ID `{dv}`."));
        }
        let vaults = dateien::vaults(&self.vault).map_err(|e| format!("Fehler: {e}"))?;
        if vaults.is_empty() {
            return Err("Fehler: Kein Datei-Vault eingerichtet.".into());
        }
        let praefix = format!("{ordner}/");
        for v in &vaults {
            if dateien::dateien(&self.vault, v.id)
                .unwrap_or_default()
                .iter()
                .any(|d| d.da && d.pfad.starts_with(&praefix))
            {
                return Ok(v.id);
            }
        }
        if vaults.len() == 1 {
            return Ok(vaults[0].id);
        }
        Err(format!(
            "Fehler: Mehrere Datei-Vaults gefunden und `{ordner}` in keinem eindeutig erkannt. Gib `datei_vault` an."
        ))
    }

    /// Guided Cortex onboarding status (CX1): what is already set, which fields are still open
    /// (Hauptskript, Prüfungsstil, Vorwissen, verknüpfte Cortices), and candidate scripts.
    pub fn cortex_onboarding(&self, ordner: &str, datei_vault: Option<&str>) -> ToolResult {
        let ordner = ordner.trim();
        if ordner.is_empty() || ordner.contains('/') || ordner.contains('\\') {
            return Err("Fehler: `ordner` muss ein Ordnername auf oberster Ebene sein.".into());
        }
        let dv = self.datei_vault_finden(datei_vault, ordner)?;
        let stand = cortex::onboarding_stand(&self.vault, dv, ordner)
            .map_err(|e| format!("Fehler: {e}"))?;
        let durch =
            cortex::durchsehen(&self.vault, dv, ordner).map_err(|e| format!("Fehler: {e}"))?;
        let skripte: Vec<Value> = durch
            .dateien
            .iter()
            .filter(|d| d.art == "skript" || d.pfad.to_lowercase().ends_with(".pdf"))
            .map(|d| json!({ "kennung": d.kennung, "pfad": d.pfad, "art": d.art }))
            .collect();
        let hinweis = if stand.offen.is_empty() && stand.eingerichtet {
            "Onboarding vollständig. Änderungen jederzeit über `cortex_onboarding_speichern`."
        } else {
            "Frag die offenen Punkte kurz und einzeln ab (Hauptskript, Prüfungsstil, Vorwissen, verknüpfte Cortices) und speichere sie mit `cortex_onboarding_speichern`."
        };
        pretty(&json!({
            "datei_vault": dv,
            "stand": stand,
            "skripte": skripte,
            "hinweis": hinweis,
        }))
    }

    /// Saves guided Cortex onboarding answers (CX1), merging onto existing or proposed values so
    /// partial updates in chat keep everything already configured.
    pub fn cortex_onboarding_speichern(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let ordner = e["ordner"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or("Fehler: `ordner` fehlt.")?;
        if ordner.contains('/') || ordner.contains('\\') {
            return Err("Fehler: `ordner` muss ein Ordnername auf oberster Ebene sein.".into());
        }
        let dv = self.datei_vault_finden(e["datei_vault"].as_str(), ordner)?;
        let mut a = cortex::durchsehen(&self.vault, dv, ordner)
            .map_err(|f| format!("Fehler: {f}"))?
            .angaben;
        if let Some(art) = e["art"].as_str() {
            a.art = art.trim().to_string();
        }
        if let Some(v) = e.get("hauptskriptum") {
            a.hauptskriptum = match v {
                Value::Null => None,
                Value::String(s) if s.trim().is_empty() => None,
                Value::String(s) => Some(s.trim().parse().map_err(|_| {
                    format!("Fehler: Ungültige Datei-ID für `hauptskriptum`: `{s}`.")
                })?),
                _ => {
                    return Err("Fehler: `hauptskriptum` muss eine Datei-ID oder null sein.".into())
                }
            };
        }
        if let Some(v) = e.get("pruefer") {
            a.pruefer = v.as_str().map(|s| s.to_string());
        }
        if let Some(v) = e.get("form") {
            a.form = v
                .as_str()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if let Some(v) = e.get("pruefungsstil") {
            a.pruefungsstil = v.as_str().map(|s| s.to_string());
        }
        if let Some(arr) = e["hilfsmittel"].as_array() {
            a.hilfsmittel = arr
                .iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect();
        }
        if let Some(v) = e.get("tiefe") {
            a.tiefe = v
                .as_str()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if let Some(v) = e.get("vorwissen") {
            a.vorwissen = v.as_str().map(|s| s.to_string());
        }
        if let Some(arr) = e["verknuepft"].as_array() {
            a.verknuepft = arr
                .iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect();
        }
        let geprueft = cortex::bereinigt(a).map_err(|f| format!("Fehler: {f}"))?;
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true, "angaben": geprueft }));
        }
        let spur = SpurNeu {
            werkzeug: "cortex_onboarding_speichern".into(),
            aktion: "geaendert".into(),
            pfad: cortex::ORDNER.into(),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|f| format!("Fehler (Spur): {f} Es wurde nichts gespeichert."))?;
        let gespeichert = cortex::einrichten(&self.vault, dv, ordner, geprueft)
            .map_err(|f| format!("Fehler: {f}"))?;
        pretty(&json!({
            "gespeichert": true,
            "cortex": gespeichert,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json};

    fn wunsch(trocken: bool) -> Wunsch {
        Wunsch {
            trocken,
            ..Wunsch::default()
        }
    }

    #[test]
    fn cortex_learning_rules_mcp_round_trip_and_dry_run() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();

        let trocken = json(
            &w.cortex_lernregel_speichern(
                "Optik",
                "Erklär mir erst die Symbole.",
                Some("chat"),
                &wunsch(true),
            )
            .unwrap(),
        );
        assert_eq!(trocken["gespeichert"], false);
        assert_eq!(
            json(&w.cortex_lernregeln(Some("Optik")).unwrap())["regeln"]
                .as_array()
                .unwrap()
                .len(),
            0
        );

        let neu = json(
            &w.cortex_lernregel_speichern(
                "Optik",
                "Erklär mir erst die Symbole.",
                Some("chat"),
                &wunsch(false),
            )
            .unwrap(),
        );
        assert_eq!(neu["gespeichert"], true);
        let id = neu["regel"]["id"].as_str().unwrap().to_string();

        let liste = json(&w.cortex_lernregeln(Some("Optik")).unwrap());
        assert_eq!(liste["regeln"].as_array().unwrap().len(), 1);
        assert!(liste["tutor_text"]
            .as_str()
            .unwrap()
            .contains("Erklär mir erst die Symbole."));

        let weg = json(&w.cortex_lernregel_entfernen(&id, &wunsch(false)).unwrap());
        assert_eq!(weg["gespeichert"], true);
        assert_eq!(
            json(&w.cortex_lernregeln(Some("Optik")).unwrap())["regeln"]
                .as_array()
                .unwrap()
                .len(),
            0
        );
    }

    #[test]
    fn cortex_onboarding_mcp_reads_open_fields_and_saves_partial_updates() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for rel in ["Optik/Skript.pdf", "Mathe/Buch.pdf"] {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "x").unwrap();
        }
        let dv = dateien::einrichten(w.vault(), drive.path()).unwrap().id;
        dateien::einlesen(w.vault(), dv).unwrap();
        dateien::schalter_setzen(w.vault(), dv, "Mathe", dateien::Schalter::Cortex, true).unwrap();

        let stand = json(&w.cortex_onboarding("Optik", None).unwrap());
        assert_eq!(stand["stand"]["eingerichtet"], false);
        assert_eq!(stand["stand"]["andere_cortexe"], json!(["Mathe"]));
        assert_eq!(stand["skripte"].as_array().unwrap().len(), 1);

        let gespeichert = json(
            &w.cortex_onboarding_speichern(
                &json!({
                    "ordner": "Optik",
                    "pruefungsstil": "Rechenaufgaben + kurze Verständnisfragen",
                    "vorwissen": "Mathe 1-2 sicher",
                    "verknuepft": ["Mathe"],
                }),
                &wunsch(false),
            )
            .unwrap(),
        );
        assert_eq!(gespeichert["gespeichert"], true);
        assert_eq!(
            gespeichert["cortex"]["angaben"]["pruefungsstil"],
            "Rechenaufgaben + kurze Verständnisfragen"
        );
        assert_eq!(
            gespeichert["cortex"]["angaben"]["verknuepft"],
            json!(["Mathe"])
        );

        let danach = json(&w.cortex_onboarding("Optik", None).unwrap());
        assert_eq!(danach["stand"]["eingerichtet"], true);
        assert_eq!(danach["stand"]["offen"], json!([]));
    }

    #[test]
    fn cortex_rule_write_does_not_persist_when_trail_fails() {
        let (d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let spur_ordner = d.path().join(lern_core::bruecke::SPUR_ORDNER);
        if spur_ordner.exists() {
            std::fs::remove_dir_all(&spur_ordner).unwrap();
        }
        std::fs::write(&spur_ordner, "blockiert").unwrap();

        let err = w
            .cortex_lernregel_speichern("Optik", "Erst Symbole klären.", None, &wunsch(false))
            .unwrap_err();
        assert!(err.contains("Spur"), "{err}");
        assert!(lehrhinweise::regeln_laden(w.vault(), "Optik")
            .unwrap()
            .is_empty());
    }
}
