//! The files of the Datei-Vaults for the tutor and the bridge (0.5, D8): list a folder, find a
//! file, read it. What may be seen decides `lern_core::dateien::tutor` (the switch `lesen`); here
//! only arguments become calls and results JSON.

use lern_core::dateien::tutor::{self, Inhalt};
use lern_core::{pdf, Id};
use serde_json::json;

use crate::werkzeuge::{fehler, pretty, ToolResult, Werkzeuge};

const OHNE_VAULT: &str = "Fehler: Auf diesem Gerät ist noch kein Ordner mit Dateien eingerichtet (Einstellungen › Dateien).";

impl Werkzeuge {
    fn mit_vault(&self) -> ToolResult<()> {
        let da = lern_core::dateien::vaults(&self.vault)
            .map_err(fehler("Dateien"))?
            .iter()
            .any(|d| d.pfad.is_some());
        if da {
            Ok(())
        } else {
            Err(OHNE_VAULT.into())
        }
    }

    pub fn dateien_ordner(&self, ordner: Option<&str>) -> ToolResult {
        self.mit_vault()?;
        let ordner = ordner.unwrap_or_default();
        let liste = tutor::ordner(&self.vault, ordner).map_err(fehler("Dateien"))?;
        if liste.is_empty() {
            return Err(format!(
                "Fehler: Einen Ordner „{}“ gibt es nicht, oder der Tutor darf dort nicht lesen. `datei_finden` sucht nach Datei- und Ordnernamen.",
                ordner.trim()
            ));
        }
        pretty(&json!({
            "ordner": liste,
            "hinweis": "`da: false` heißt: Drive hat die Datei auf dieses Gerät noch nicht gebracht. Lesen mit `datei_lesen` und `kennung`.",
        }))
    }

    pub fn datei_finden(&self, text: &str) -> ToolResult {
        self.mit_vault()?;
        let funde = tutor::finden(&self.vault, text).map_err(fehler("Dateien"))?;
        pretty(&json!({
            "funde": funde,
            "hinweis": if funde.is_empty() {
                "Nichts gefunden. Andere Wörter aus dem Datei- oder Ordnernamen versuchen, oder `dateien_ordner` ansehen."
            } else if funde.len() >= tutor::MAX_FUNDE {
                "Nur die ersten Funde, es kann mehr geben: mit mehr Wörtern genauer suchen. Lesen mit `datei_lesen` und `kennung`."
            } else {
                "Lesen mit `datei_lesen` und `kennung`."
            },
        }))
    }

    /// A PDF is read from the text the app took out of it, as `lies` with `quelle` does, and only
    /// if that text belongs to this very file (two folders may hold a PDF of the same name).
    pub fn datei_lesen(&self, datei: &str, seite: Option<u32>) -> ToolResult {
        let id: Id = datei.trim().parse().map_err(|_| {
            "Fehler: `datei` ist die `kennung` aus `dateien_ordner` oder `datei_finden`."
                .to_string()
        })?;
        let g = tutor::lesen(&self.vault, id).map_err(fehler("Datei"))?;
        let datei = &g.fund.datei;
        match g.inhalt {
            Inhalt::Text { text, gekuerzt } => pretty(&json!({
                "vault": g.fund.vault,
                "pfad": datei.pfad,
                "art": datei.art,
                "cortex": datei.cortex,
                "text": text,
                "gekuerzt": gekuerzt,
            })),
            Inhalt::Pdf { pfad } => {
                let echt = |p: &std::path::Path| p.canonicalize().ok();
                match pdf::fund(&self.vault, &datei.pfad).map_err(fehler("PDF"))? {
                    Some(f) if echt(&f.pfad) == echt(&pfad) => self.lies_pdf(&f.quelle, seite),
                    _ => Err(format!(
                        "Fehler: Den Text von {} kann der Tutor nicht lesen, weil ein anderes PDF denselben Namen hat. Frag den Lernenden nach der Stelle.",
                        datei.pfad
                    )),
                }
            }
        }
    }

    /// Validates proposed file moves via `lern_core::sortieren` and saves them as an open sorting
    /// plan (`.lern/sortierplan.json`) for the app. Never moves, renames, or deletes files on disk.
    pub fn dateien_sortierplan_vorschlagen(
        &self,
        vault: Option<&str>,
        zuege: &[lern_core::sortieren::GeplanterZug],
        w: &crate::schreiben::Wunsch,
    ) -> ToolResult {
        self.schreiben_frei(w)?;
        if zuege.is_empty() {
            return Err("Fehler: `zuege` darf nicht leer sein.".into());
        }
        let _sperre = self.sperre(w)?;
        let lokale: Vec<_> = lern_core::dateien::vaults(&self.vault)
            .map_err(fehler("Dateien"))?
            .into_iter()
            .filter(|d| d.pfad.is_some())
            .collect();
        if lokale.is_empty() {
            return Err(OHNE_VAULT.into());
        }
        let vault_id = match vault.map(str::trim).filter(|s| !s.is_empty()) {
            Some(auswahl) => lokale
                .iter()
                .find(|d| d.id.to_string() == auswahl || d.name.eq_ignore_ascii_case(auswahl))
                .map(|d| d.id)
                .ok_or_else(|| {
                    format!("Fehler: Datei-Vault „{auswahl}“ ist auf diesem Gerät nicht bekannt.")
                })?,
            None if lokale.len() == 1 => lokale[0].id,
            None => {
                let namen: Vec<String> = lokale
                    .iter()
                    .map(|d| format!("{} ({})", d.name, d.id))
                    .collect();
                return Err(format!(
                    "Fehler: Mehrere Datei-Vaults eingerichtet ({}). Bitte `vault` angeben.",
                    namen.join(", ")
                ));
            }
        };

        let plan = lern_core::sortieren::plan_erstellen_fuer_tutor(&self.vault, vault_id, zuege)
            .map_err(fehler("Sortierplan"))?;
        if !w.trocken {
            let spur = lern_core::bruecke::SpurNeu {
                werkzeug: "dateien_sortierplan_vorschlagen".into(),
                aktion: "neu".into(),
                pfad: ".lern/sortierplan.json".into(),
                id: Some(vault_id.to_string()),
                client: w.client.clone(),
                ..lern_core::bruecke::SpurNeu::default()
            };
            lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
                .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts gespeichert."))?;
            lern_core::sortieren::plan_speichern(&self.vault, &plan)
                .map_err(fehler("Sortierplan"))?;
        }

        let bereit = plan
            .eintraege
            .iter()
            .filter(|e| e.freigabe_fehler.is_none())
            .count();
        let blockiert = plan.eintraege.len() - bereit;
        let duplikate = plan
            .eintraege
            .iter()
            .filter(|e| e.duplikat_von.is_some())
            .count();
        let hinweis = if w.trocken {
            "Trockenlauf: Sortierplan wurde nur geprüft und nicht gespeichert."
        } else {
            "Nur als offener Sortierplan gespeichert; keine Datei wurde verschoben oder geändert. Der Nutzer prüft und bestätigt den Plan in der App."
        };

        pretty(&json!({
            "gespeichert": !w.trocken,
            "trocken": w.trocken,
            "plan": plan,
            "anzahl": plan.eintraege.len(),
            "bereit": bereit,
            "blockiert": blockiert,
            "duplikate": duplikate,
            "hinweis": hinweis,
        }))
    }

    /// Safely edits or creates a `.md`/`.tex`/`.txt`/`.bib` file via `lern_core::datei_edit`
    /// with atomic writes and 1-click undo (#2738).
    pub fn datei_bearbeiten(
        &self,
        ziel: &lern_core::datei_edit::Ziel,
        aktion: &lern_core::datei_edit::EditAktion,
        zusammenfassung: Option<&str>,
    ) -> ToolResult {
        if let Some(grund) = self.schreibsperre_grund() {
            return Err(format!("Fehler: {grund}"));
        }
        let erg = lern_core::datei_edit::bearbeiten(&self.vault, ziel, aktion, zusammenfassung)
            .map_err(fehler("Datei bearbeiten"))?;
        pretty(&json!({
            "gespeichert": true,
            "pfad": erg.pfad,
            "vault": erg.datei_vault,
            "kennung": erg.kennung,
            "neu_angelegt": erg.neu_angelegt,
            "bytes": erg.bytes,
            "undo_token": erg.token,
            "zusammenfassung": erg.zusammenfassung,
            "hinweis": "Änderung gespeichert. Der Nutzer kann sie im Editor mit 1 Klick rückgängig machen.",
        }))
    }

    /// Validates and opens a `.md`/`.tex`/`.txt`/`.bib` file directly in the app editor (#2738).
    pub fn datei_oeffnen(&self, ziel: &lern_core::datei_edit::Ziel) -> ToolResult {
        let erg =
            lern_core::datei_edit::oeffnen(&self.vault, ziel).map_err(fehler("Datei öffnen"))?;
        pretty(&json!({
            "geoeffnet": true,
            "pfad": erg.pfad,
            "vault": erg.datei_vault,
            "kennung": erg.kennung,
            "hinweis": "Die App öffnet die Datei im Editor.",
        }))
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use lern_core::dateien::{self, Schalter};
    use lern_core::sortieren::{self, GeplanterZug};
    use lern_core::{pdftext, quelltext, Vault};
    use serde_json::Value;

    use super::*;

    fn parse(t: &str) -> Value {
        serde_json::from_str(t).unwrap()
    }

    #[test]
    fn datei_finden_says_when_there_may_be_more() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for n in 0..tutor::MAX_FUNDE + 1 {
            fs::write(drive.path().join(format!("blatt {n}.md")), "x").unwrap();
        }
        let id = dateien::einrichten(&vault, drive.path()).unwrap().id;
        dateien::einlesen(&vault, id).unwrap();
        let r = parse(&Werkzeuge::new(vault).datei_finden("blatt").unwrap());
        assert_eq!(r["funde"].as_array().unwrap().len(), tutor::MAX_FUNDE);
        assert!(r["hinweis"].as_str().unwrap().contains("mehr geben"));
    }

    #[test]
    fn the_tools_keep_to_the_switch_also_for_the_text_of_a_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let w = Werkzeuge::new(vault.clone());
        assert_eq!(w.dateien_ordner(None).unwrap_err(), OHNE_VAULT);

        let drive = tempfile::tempdir().unwrap();
        for rel in ["T3/Blatt 5.pdf", "T3/privat/Blatt 6.pdf"] {
            fs::create_dir_all(drive.path().join(rel).parent().unwrap()).unwrap();
            fs::write(drive.path().join(rel), "pdf").unwrap();
        }
        fs::write(drive.path().join("T3/notiz.md"), "Fresnel").unwrap();
        let id = dateien::einrichten(&vault, drive.path()).unwrap().id;
        dateien::einlesen(&vault, id).unwrap();
        for q in ["T3/Blatt 5.pdf", "T3/privat/Blatt 6.pdf"] {
            let seiten = [quelltext::SeitenText {
                seite: 1,
                text: format!("Text von {q}"),
            }];
            pdftext::ablegen(&vault, q, &seiten).unwrap();
        }
        dateien::schalter_setzen(&vault, id, "T3/privat", Schalter::Lesen, false).unwrap();

        let t3 = parse(&w.dateien_ordner(Some("T3")).unwrap());
        let namen: Vec<_> = t3["ordner"][0]["dateien"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["pfad"].as_str().unwrap())
            .collect();
        assert_eq!(namen, ["T3/Blatt 5.pdf", "T3/notiz.md"]);
        assert!(w
            .dateien_ordner(Some("privat"))
            .unwrap_err()
            .contains("gibt es nicht"));

        let blatt = parse(&w.datei_finden("blatt").unwrap());
        assert!(!blatt["hinweis"].as_str().unwrap().contains("mehr geben"));
        let funde = blatt["funde"].clone();
        assert_eq!(funde.as_array().unwrap().len(), 1, "{funde}");
        let pdf = parse(
            &w.datei_lesen(funde[0]["kennung"].as_str().unwrap(), None)
                .unwrap(),
        );
        assert_eq!(pdf["text_seiten"][0]["text"], "Text von T3/Blatt 5.pdf");

        let notiz = parse(&w.datei_finden("notiz").unwrap())["funde"][0]["kennung"].clone();
        assert_eq!(
            parse(&w.datei_lesen(notiz.as_str().unwrap(), None).unwrap())["text"],
            "Fresnel"
        );

        let privat = dateien::dateien(&vault, id)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "T3/privat/Blatt 6.pdf")
            .unwrap()
            .kennung;
        assert!(w
            .datei_lesen(&privat.to_string(), None)
            .unwrap_err()
            .contains("gibt es nicht"));
        // The old way to the same text, `lies` with `quelle`, is closed as well.
        assert!(w
            .lies_pdf("T3/privat/Blatt 6.pdf", None)
            .unwrap_err()
            .contains("noch nicht gelesen"));
        assert!(w.lies_pdf("T3/Blatt 5.pdf", None).is_ok());

        // An exam kept back for the mock exam (`unberuehrt`) hides its PDF on both ways.
        use crate::testhilfe::{schreibe, FACH, FACH_ORDNER};
        schreibe(
            dir.path(),
            &format!("{FACH_ORDNER}/fach.md"),
            &format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
        );
        schreibe(
            dir.path(),
            &format!("{FACH_ORDNER}/pruefungen/01M61H2E0000000000000000P2-wise.md"),
            &format!(
                "---\nid: 01M61H2E0000000000000000P2\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: Blatt 5.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n---\n"
            ),
        );
        assert!(w
            .lies_pdf("T3/Blatt 5.pdf", None)
            .unwrap_err()
            .contains("bleibt verdeckt"));
        assert!(w
            .datei_lesen(funde[0]["kennung"].as_str().unwrap(), None)
            .unwrap_err()
            .contains("bleibt verdeckt"));
    }

    #[test]
    fn sortierplan_vorschlagen_saves_validated_plan_without_moving_files() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for (rel, inhalt) in [
            ("Eingang/bl4.pdf", "identisch"),
            ("Eingang/duplikat.pdf", "identisch"),
            ("Optik/Vorhanden.pdf", "anders"),
            ("Gesperrt/geheim.pdf", "privat"),
        ] {
            let p = drive.path().join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, inhalt).unwrap();
        }
        let id = dateien::einrichten(&vault, drive.path()).unwrap().id;
        dateien::einlesen(&vault, id).unwrap();
        dateien::schalter_setzen(&vault, id, "Eingang", Schalter::Verschieben, true).unwrap();
        dateien::schalter_setzen(&vault, id, "Optik", Schalter::Ablegen, true).unwrap();

        lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
        let w = Werkzeuge::new(vault.clone());
        let zuege = vec![
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Übungen/Blatt 04.pdf".into(),
                art: Some("uebungsblatt".into()),
                herkunft: None,
                begruendung: Some("Übungsblatt 4 zu Optik".into()),
            },
            GeplanterZug {
                quelle: "Gesperrt/geheim.pdf".into(),
                ziel: "Optik/geheim.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ];

        let antwort = parse(
            &w.dateien_sortierplan_vorschlagen(None, &zuege, &crate::schreiben::Wunsch::default())
                .unwrap(),
        );
        assert_eq!(antwort["gespeichert"], true);
        assert_eq!(antwort["trocken"], false);
        assert_eq!(antwort["anzahl"], 2);
        assert_eq!(antwort["bereit"], 1);
        assert_eq!(antwort["blockiert"], 1);
        assert_eq!(antwort["duplikate"], 1);

        // Nothing was moved or created on disk in the Datei-Vault!
        assert!(drive.path().join("Eingang/bl4.pdf").is_file());
        assert!(drive.path().join("Gesperrt/geheim.pdf").is_file());
        assert!(!drive.path().join("Optik/Übungen").exists());

        // Validated plan is persisted in `.lern/sortierplan.json`.
        let gespeichert = sortieren::plan_lesen(&vault).unwrap().unwrap();
        assert_eq!(gespeichert.eintraege.len(), 2);
        assert!(gespeichert.eintraege[0].freigabe_fehler.is_none());
        assert_eq!(
            gespeichert.eintraege[0].duplikat_von.as_deref(),
            Some("Eingang/duplikat.pdf")
        );
        assert!(gespeichert.eintraege[1].freigabe_fehler.is_some());
    }

    #[test]
    fn sortierplan_vorschlagen_hides_lesen_false_folders_and_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for (rel, inhalt) in [
            ("Eingang/scan.pdf", "streng-geheim-inhalt"),
            ("Eingang/neu.pdf", "anderer-inhalt"),
            ("Privat/steuer_2026.pdf", "streng-geheim-inhalt"),
            ("Optik/vorhanden.pdf", "optik"),
        ] {
            let p = drive.path().join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, inhalt).unwrap();
        }
        let id = dateien::einrichten(&vault, drive.path()).unwrap().id;
        dateien::einlesen(&vault, id).unwrap();
        dateien::schalter_setzen(&vault, id, "Eingang", Schalter::Verschieben, true).unwrap();
        dateien::schalter_setzen(&vault, id, "Optik", Schalter::Ablegen, true).unwrap();
        dateien::schalter_setzen(&vault, id, "Privat", Schalter::Lesen, false).unwrap();

        lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
        let w = Werkzeuge::new(vault);
        let zuege = vec![
            GeplanterZug {
                quelle: "Eingang/scan.pdf".into(),
                ziel: "Optik/scan.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Privat/steuer_2026.pdf".into(),
                ziel: "Optik/a.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Privat/existiert_nicht.pdf".into(),
                ziel: "Optik/b.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/neu.pdf".into(),
                ziel: "Privat/steuer_2026.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ];

        let antwort = parse(
            &w.dateien_sortierplan_vorschlagen(None, &zuege, &crate::schreiben::Wunsch::default())
                .unwrap(),
        );
        let eintraege = antwort["plan"]["eintraege"].as_array().unwrap();

        // Duplicate in `lesen: false` folder must never be leaked.
        assert!(eintraege[0]["freigabe_fehler"].is_null());
        assert!(eintraege[0]["duplikat_von"].is_null());
        assert_eq!(antwort["duplikate"], 0);

        // Existing vs. non-existing source and colliding target in `Privat/` produce the exact
        // same uniform rejection without leaking existence or collision suggestions.
        let erwartet = "Ordner ist für den Tutor nicht freigegeben";
        for idx in [1, 2, 3] {
            assert_eq!(eintraege[idx]["freigabe_fehler"], erwartet, "idx={idx}");
            assert!(eintraege[idx]["kollision_vorschlag"].is_null(), "idx={idx}");
            assert!(eintraege[idx]["duplikat_von"].is_null(), "idx={idx}");
        }
    }

    #[test]
    fn sortierplan_vorschlagen_respects_write_gate_nur_lesen_trocken_and_spur() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        fs::create_dir_all(drive.path().join("Eingang")).unwrap();
        fs::create_dir_all(drive.path().join("Optik")).unwrap();
        fs::write(drive.path().join("Eingang/a.pdf"), "x").unwrap();
        let id = dateien::einrichten(&vault, drive.path()).unwrap().id;
        dateien::einlesen(&vault, id).unwrap();
        dateien::schalter_setzen(&vault, id, "Eingang", Schalter::Verschieben, true).unwrap();
        dateien::schalter_setzen(&vault, id, "Optik", Schalter::Ablegen, true).unwrap();

        let zuege = vec![GeplanterZug {
            quelle: "Eingang/a.pdf".into(),
            ziel: "Optik/a.pdf".into(),
            art: None,
            herkunft: None,
            begruendung: None,
        }];
        let frei = crate::schreiben::Wunsch::default();
        let trocken = crate::schreiben::Wunsch {
            trocken: true,
            ..Default::default()
        };

        // Without write permission: rejected; dry run allowed and writes nothing.
        lern_core::bruecke::schreiben_setzen(&vault, false).unwrap();
        let w = Werkzeuge::new(vault.clone());
        assert!(w
            .dateien_sortierplan_vorschlagen(None, &zuege, &frei)
            .is_err());
        let probe = parse(
            &w.dateien_sortierplan_vorschlagen(None, &zuege, &trocken)
                .unwrap(),
        );
        assert_eq!(probe["gespeichert"], false);
        assert_eq!(probe["trocken"], true);
        assert!(sortieren::plan_lesen(&vault).unwrap().is_none());
        assert!(parse(&w.schreibspur(None).unwrap())["spur"]
            .as_array()
            .unwrap()
            .is_empty());

        // --nur-lesen blocks writes even when the vault setting allows writing.
        lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
        let nur_lesen = Werkzeuge::new(vault.clone()).mit_nur_lesen(true);
        assert!(nur_lesen
            .dateien_sortierplan_vorschlagen(None, &zuege, &frei)
            .is_err());
        assert!(nur_lesen
            .dateien_sortierplan_vorschlagen(None, &zuege, &trocken)
            .is_ok());
        assert!(sortieren::plan_lesen(&vault).unwrap().is_none());

        // With write permission: plan is saved and audit trail entry is written.
        let ok = parse(
            &w.dateien_sortierplan_vorschlagen(None, &zuege, &frei)
                .unwrap(),
        );
        assert_eq!(ok["gespeichert"], true);
        assert_eq!(ok["trocken"], false);
        assert!(sortieren::plan_lesen(&vault).unwrap().is_some());
        let spur = parse(&w.schreibspur(None).unwrap());
        assert_eq!(
            spur["spur"][0]["werkzeug"],
            "dateien_sortierplan_vorschlagen"
        );
        assert_eq!(spur["spur"][0]["pfad"], ".lern/sortierplan.json");
    }

    #[test]
    fn cortex_aufgespart_hard_locks_dateien_ordner_finden_lesen_and_suche() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();

        let drive = tempfile::tempdir().unwrap();
        for rel in [
            "Elektrostatik/skript-edyn.pdf",
            "Elektrostatik/Klausur_2026_Prof_Weber.pdf",
            "Elektrostatik/Klausur_2022_frei.pdf",
        ] {
            let p = drive.path().join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, b"%PDF-1.4").unwrap();
        }
        let dv = dateien::einrichten(&vault, drive.path()).unwrap().id;
        dateien::einlesen(&vault, dv).unwrap();
        lern_core::pdf::ordner_hinzufuegen(&vault, drive.path()).unwrap();

        // Populate PDF text cache with a unique token inside the saved exam.
        for (q, token) in [
            (
                "Elektrostatik/skript-edyn.pdf",
                "Maxwellgleichungen Skripttext",
            ),
            (
                "Elektrostatik/Klausur_2026_Prof_Weber.pdf",
                "GeheimtokenQuadrupol2026 Aufgabe 1",
            ),
            (
                "Elektrostatik/Klausur_2022_frei.pdf",
                "OffeneKlausurToken2022 Aufgabe 1",
            ),
        ] {
            pdftext::ablegen(
                &vault,
                q,
                &[quelltext::SeitenText {
                    seite: 1,
                    text: token.into(),
                }],
            )
            .unwrap();
        }

        // Mark `Klausur_2026_Prof_Weber.pdf` as `aufgespart` in the Cortex (no `faecher/*/pruefungen/*.md` needed).
        let gesperrt_id = dateien::dateien(&vault, dv)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Elektrostatik/Klausur_2026_Prof_Weber.pdf")
            .unwrap()
            .kennung;
        let frei_id = dateien::dateien(&vault, dv)
            .unwrap()
            .into_iter()
            .find(|d| d.pfad == "Elektrostatik/Klausur_2022_frei.pdf")
            .unwrap()
            .kennung;
        lern_core::cortex::einrichten(
            &vault,
            dv,
            "Elektrostatik",
            lern_core::cortex::Angaben {
                aufgespart: vec![gesperrt_id],
                ..Default::default()
            },
        )
        .unwrap();

        let w = Werkzeuge::new(vault);

        // 1. `dateien_ordner`: saved exam is completely absent.
        let ordner = parse(&w.dateien_ordner(Some("Elektrostatik")).unwrap());
        let pfade: Vec<&str> = ordner["ordner"][0]["dateien"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["pfad"].as_str().unwrap())
            .collect();
        assert!(
            !pfade.contains(&"Elektrostatik/Klausur_2026_Prof_Weber.pdf"),
            "{pfade:?}"
        );
        assert!(
            pfade.contains(&"Elektrostatik/Klausur_2022_frei.pdf"),
            "{pfade:?}"
        );

        // 2. `datei_finden`: saved exam is never returned.
        let funde = parse(&w.datei_finden("Klausur").unwrap());
        let fund_pfade: Vec<&str> = funde["funde"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["pfad"].as_str().unwrap())
            .collect();
        assert_eq!(fund_pfade, vec!["Elektrostatik/Klausur_2022_frei.pdf"]);

        // 3. `datei_lesen` & `lies_pdf`: hard-rejected for saved exam, allowed for open exam.
        assert!(w
            .datei_lesen(&gesperrt_id.to_string(), None)
            .unwrap_err()
            .contains("bleibt verdeckt"));
        assert!(w
            .lies_pdf("Elektrostatik/Klausur_2026_Prof_Weber.pdf", None)
            .unwrap_err()
            .contains("bleibt verdeckt"));
        assert!(w.datei_lesen(&frei_id.to_string(), None).is_ok());

        // 4. `suche`: unique token from saved exam returns zero hits; open exam token is found.
        let geheim_suche = parse(&w.suche("GeheimtokenQuadrupol2026", Some(10)).unwrap());
        assert!(
            geheim_suche["treffer"].as_array().unwrap().is_empty(),
            "{geheim_suche}"
        );
        let frei_suche = parse(&w.suche("OffeneKlausurToken2022", Some(10)).unwrap());
        assert_eq!(frei_suche["treffer"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn datei_bearbeiten_und_datei_oeffnen_arbeiten_sicher_mit_undo() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let w = Werkzeuge::new(vault.clone());

        // The bridge stays read-only without the switch of the user.
        let x = lern_core::datei_edit::EditAktion::Volltext { inhalt: "x".into() };
        let neu = lern_core::datei_edit::Ziel {
            pfad: Some("neu.md".into()),
            ..Default::default()
        };
        let err = w.datei_bearbeiten(&neu, &x, None).unwrap_err();
        assert!(err.contains("Einstellungen › MCP"), "{err}");
        lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
        let err = w
            .clone()
            .mit_nur_lesen(true)
            .datei_bearbeiten(&neu, &x, None)
            .unwrap_err();
        assert!(err.contains("--nur-lesen"), "{err}");
        assert!(!vault.root().join("neu.md").exists());

        // Create and edit a .tex file
        let ziel = lern_core::datei_edit::Ziel {
            pfad: Some("arbeit/main.tex".into()),
            ..Default::default()
        };
        let erstellt = parse(
            &w.datei_bearbeiten(
                &ziel,
                &lern_core::datei_edit::EditAktion::Volltext {
                    inhalt: "\\section{Start}\n".into(),
                },
                Some("LaTeX-Abschnitt angelegt"),
            )
            .unwrap(),
        );
        assert_eq!(erstellt["gespeichert"], true);
        assert_eq!(erstellt["neu_angelegt"], true);
        let token = erstellt["undo_token"].as_str().unwrap().to_string();

        // Open it directly
        let geoeffnet = parse(&w.datei_oeffnen(&ziel).unwrap());
        assert_eq!(geoeffnet["geoeffnet"], true);
        assert_eq!(geoeffnet["pfad"], "arbeit/main.tex");

        // Forbidden extension & traversal are rejected
        assert!(w
            .datei_bearbeiten(
                &lern_core::datei_edit::Ziel {
                    pfad: Some("skript.pdf".into()),
                    ..Default::default()
                },
                &lern_core::datei_edit::EditAktion::Volltext { inhalt: "x".into() },
                None,
            )
            .is_err());
        assert!(w
            .datei_oeffnen(&lern_core::datei_edit::Ziel {
                pfad: Some("../flucht.md".into()),
                ..Default::default()
            })
            .is_err());

        // Undo removes newly created file
        let zurueck = lern_core::datei_edit::undo(&vault, &token).unwrap();
        assert!(zurueck.geloescht);
        assert!(!vault.root().join("arbeit/main.tex").exists());
    }
}
