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

    /// Guided Cortex onboarding status (CX1 / WF6): what is already set, which fields are still
    /// open, notation table, strict `aufgespart` lock list, and candidate scripts.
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
        let aufgespart_set: std::collections::BTreeSet<Id> =
            stand.angaben.aufgespart.iter().copied().collect();
        let skripte: Vec<Value> = durch
            .dateien
            .iter()
            .filter(|d| !aufgespart_set.contains(&d.kennung))
            .filter(|d| d.art == "skript" || d.pfad.to_lowercase().ends_with(".pdf"))
            .map(|d| json!({ "kennung": d.kennung, "pfad": d.pfad, "art": d.art }))
            .collect();
        let aufgespart_sperrliste: Vec<Value> = stand
            .angaben
            .aufgespart
            .iter()
            .map(|id| {
                json!({
                    "kennung": id,
                    "gesperrt": true,
                    "regel": "STRIKT GESPERRT — niemals in Lektionen, Übungen oder Hinweisen nennen, suchen oder Aufgaben daraus verraten.",
                })
            })
            .collect();
        let hinweis = if stand.offen.is_empty() && stand.eingerichtet {
            "Onboarding vollständig. Änderungen jederzeit über `cortex_onboarding_speichern`."
        } else {
            "Frag die offenen Punkte kurz und einzeln ab (Hauptskript, Prüfungsstil, Vorwissen, verknüpfte Cortices, Notation, Hilfsmittel) und speichere sie mit `cortex_onboarding_speichern`."
        };
        pretty(&json!({
            "datei_vault": dv,
            "stand": stand,
            "notation": stand.angaben.notation,
            "aufgespart_sperrliste": aufgespart_sperrliste,
            "hilfsmittel_erlaubt": cortex::HILFSMITTEL,
            "entwurf": stand.angaben.entwurf,
            "skripte": skripte,
            "hinweis": hinweis,
        }))
    }

    /// Saves guided Cortex onboarding answers (CX1 / WF6), merging onto existing or proposed
    /// values so partial updates in chat keep everything already configured.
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
        if let Some(v) = e.get("zweitskript") {
            let arr = v
                .as_array()
                .ok_or("Fehler: `zweitskript` muss eine Liste aus Datei-IDs sein.")?;
            a.zweitskript = parse_id_liste(arr, "zweitskript")?;
        }
        if let Some(v) = e.get("loesung_zu") {
            let obj = v
                .as_object()
                .ok_or("Fehler: `loesung_zu` muss ein Objekt (`Lösungs-ID -> Blatt-ID`) sein.")?;
            let mut map = std::collections::BTreeMap::new();
            for (k, val) in obj {
                let lid: Id = k
                    .trim()
                    .parse()
                    .map_err(|_| format!("Fehler: Ungültige Lösungs-ID in `loesung_zu`: `{k}`."))?;
                let bid: Id = val
                    .as_str()
                    .ok_or("Fehler: Werte in `loesung_zu` müssen Datei-IDs sein.")?
                    .trim()
                    .parse()
                    .map_err(|_| format!("Fehler: Ungültige Blatt-ID in `loesung_zu`: `{val}`."))?;
                map.insert(lid, bid);
            }
            a.loesung_zu = map;
        }
        if let Some(v) = e.get("ignorieren") {
            let arr = v
                .as_array()
                .ok_or("Fehler: `ignorieren` muss eine Liste aus Datei-IDs sein.")?;
            a.ignorieren = parse_id_liste(arr, "ignorieren")?;
        }
        if let Some(v) = e.get("aufgespart") {
            let arr = v
                .as_array()
                .ok_or("Fehler: `aufgespart` muss eine Liste aus Datei-IDs sein.")?;
            a.aufgespart = parse_id_liste(arr, "aufgespart")?;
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
        if let Some(v) = e.get("dauer_min") {
            a.dauer_min = match v {
                Value::Null => None,
                Value::Number(n) => Some(
                    n.as_u64()
                        .and_then(|m| u32::try_from(m).ok())
                        .ok_or("Fehler: `dauer_min` muss eine ganze Zahl in Minuten sein.")?,
                ),
                _ => return Err("Fehler: `dauer_min` muss eine Zahl oder null sein.".into()),
            };
        }
        if let Some(v) = e.get("termin") {
            a.termin = match v {
                Value::Null => None,
                Value::String(s) => Some(s.to_string()),
                _ => return Err("Fehler: `termin` muss YYYY-MM-DD oder null sein.".into()),
            };
        }
        if let Some(v) = e.get("notenschluessel") {
            a.notenschluessel = match v {
                Value::Null => None,
                Value::Array(arr) => Some(
                    arr.iter()
                        .map(|x| {
                            x.as_f64().ok_or_else(|| {
                                "Fehler: `notenschluessel` muss eine Liste aus 4 Prozentzahlen sein."
                                    .to_string()
                            })
                        })
                        .collect::<ToolResult<Vec<f64>>>()?,
                ),
                _ => {
                    return Err(
                        "Fehler: `notenschluessel` muss eine Liste aus 4 Zahlen oder null sein."
                            .into(),
                    )
                }
            };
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
        if let Some(v) = e.get("notation") {
            a.notation = serde_json::from_value(v.clone())
                .map_err(|f| format!("Fehler: Ungültige `notation`: {f}"))?;
        }
        if let Some(v) = e.get("entwurf") {
            a.entwurf = v
                .as_bool()
                .ok_or("Fehler: `entwurf` muss true oder false sein.")?;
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

    /// Refreshes an existing Cortex folder (`cortex_auffrischen`, WF6): discovers newly added
    /// files without overwriting any manual roles, `aufgespart` locks, or exam settings.
    pub fn cortex_auffrischen(
        &self,
        ordner: &str,
        datei_vault: Option<&str>,
        w: &Wunsch,
    ) -> ToolResult {
        let ordner = ordner.trim();
        if ordner.is_empty() || ordner.contains('/') || ordner.contains('\\') {
            return Err("Fehler: `ordner` muss ein Ordnername auf oberster Ebene sein.".into());
        }
        let dv = self.datei_vault_finden(datei_vault, ordner)?;
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let spur = SpurNeu {
            werkzeug: "cortex_auffrischen".into(),
            aktion: "geaendert".into(),
            pfad: cortex::ORDNER.into(),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|f| format!("Fehler (Spur): {f} Es wurde nichts gespeichert."))?;
        let ergebnis = cortex::cortex_auffrischen(&self.vault, dv, ordner)
            .map_err(|f| format!("Fehler: {f}"))?;
        pretty(&json!({
            "gespeichert": true,
            "cortex": ergebnis.cortex,
            "neue_dateien": ergebnis.neue_dateien,
        }))
    }
}

fn parse_id_liste(arr: &[Value], feld: &str) -> ToolResult<Vec<Id>> {
    arr.iter()
        .map(|x| {
            let s = x
                .as_str()
                .ok_or_else(|| format!("Fehler: `{feld}` muss eine Liste aus Datei-IDs sein."))?;
            s.trim()
                .parse::<Id>()
                .map_err(|_| format!("Fehler: Ungültige Datei-ID in `{feld}`: `{s}`."))
        })
        .collect()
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

    #[test]
    fn cortex_onboarding_exposes_notation_and_aufgespart_lock_list_and_auffrischen_keeps_roles() {
        let (_d, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for rel in [
            "Elektrostatik/skript-edyn.pdf",
            "Elektrostatik/Klausur_2026.pdf",
            "Elektrostatik/Blatt_01.pdf",
            "Elektrostatik/Loesung_01.pdf",
        ] {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, b"%PDF-1.4").unwrap();
        }
        let dv = dateien::einrichten(w.vault(), drive.path()).unwrap().id;
        dateien::einlesen(w.vault(), dv).unwrap();
        let id_fuer = |pfad: &str| {
            dateien::dateien(w.vault(), dv)
                .unwrap()
                .into_iter()
                .find(|d| d.pfad == pfad)
                .unwrap()
                .kennung
                .to_string()
        };
        let skript_id = id_fuer("Elektrostatik/skript-edyn.pdf");
        let klausur_id = id_fuer("Elektrostatik/Klausur_2026.pdf");
        let blatt_id = id_fuer("Elektrostatik/Blatt_01.pdf");
        let loesung_id = id_fuer("Elektrostatik/Loesung_01.pdf");

        let gespeichert = json(
            &w.cortex_onboarding_speichern(
                &json!({
                    "ordner": "Elektrostatik",
                    "hauptskriptum": skript_id,
                    "loesung_zu": { &loesung_id: &blatt_id },
                    "aufgespart": [&klausur_id],
                    "dauer_min": 90,
                    "termin": "2027-01-25",
                    "notenschluessel": [87.5, 75.0, 62.5, 50.0],
                    "hilfsmittel": ["nichts"],
                    "notation": [{
                        "symbol": "E",
                        "bedeutung": "elektrisches Feld",
                        "einheit": "V/m",
                        "quelle": "skript-edyn.pdf"
                    }],
                    "entwurf": true
                }),
                &wunsch(false),
            )
            .unwrap(),
        );
        assert_eq!(gespeichert["gespeichert"], true);
        assert_eq!(gespeichert["cortex"]["angaben"]["entwurf"], true);

        let stand = json(&w.cortex_onboarding("Elektrostatik", None).unwrap());
        assert_eq!(stand["notation"].as_array().unwrap().len(), 1);
        assert_eq!(stand["notation"][0]["symbol"], "E");
        assert_eq!(stand["aufgespart_sperrliste"].as_array().unwrap().len(), 1);
        assert_eq!(stand["aufgespart_sperrliste"][0]["kennung"], klausur_id);
        assert!(stand["aufgespart_sperrliste"][0]["regel"]
            .as_str()
            .unwrap()
            .contains("STRIKT GESPERRT"));
        // Saved exam must not be offered as a candidate script.
        let skript_ids: Vec<&str> = stand["skripte"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["kennung"].as_str().unwrap())
            .collect();
        assert!(!skript_ids.contains(&klausur_id.as_str()));
        assert!(stand["hilfsmittel_erlaubt"]
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h == "nichts"));
        assert!(stand["hilfsmittel_erlaubt"]
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h == "skript"));

        // Drop a new exercise sheet and call `cortex_auffrischen`.
        std::fs::write(
            drive.path().join("Elektrostatik/Übungsblatt_02.pdf"),
            b"%PDF",
        )
        .unwrap();
        let aufgefrischt = json(
            &w.cortex_auffrischen("Elektrostatik", None, &wunsch(false))
                .unwrap(),
        );
        assert_eq!(aufgefrischt["gespeichert"], true);
        assert_eq!(aufgefrischt["neue_dateien"].as_array().unwrap().len(), 1);
        assert_eq!(
            aufgefrischt["cortex"]["angaben"]["aufgespart"],
            json!([klausur_id])
        );
        assert_eq!(
            aufgefrischt["cortex"]["angaben"]["hilfsmittel"],
            json!(["nichts"])
        );

        // Wrong JSON types for role/lock fields are rejected cleanly instead of silently ignored.
        for (feld, falsch) in [
            ("aufgespart", json!(klausur_id)),
            ("zweitskript", json!(skript_id)),
            ("ignorieren", json!(123)),
            ("loesung_zu", json!([loesung_id])),
        ] {
            let mut body = json!({ "ordner": "Elektrostatik" });
            body[feld] = falsch;
            let err = w
                .cortex_onboarding_speichern(&body, &wunsch(false))
                .unwrap_err();
            assert!(
                err.contains(feld),
                "expected error mentioning `{feld}`, got: {err}"
            );
        }
    }
}
