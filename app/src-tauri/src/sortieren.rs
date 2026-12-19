//! Thin async Tauri commands for file sorting (0.9, D2).
//! All validation, security checks, duplicate hashing, rules, and undo live in `lern_core::sortieren`.

use std::collections::HashSet;

use lern_core::dateien;
use lern_core::sortieren::{
    self, AnwendenErgebnis, GeplanterZug, RueckgaengigErgebnis, SortierRegel, Sortierplan,
};
use lern_core::{Id, Vault};
use tauri::{Manager, State};

use crate::{aktueller_vault, with_vault, AppState};

/// Cleans underscores, repeated whitespace, and trailing dashes in a file name stem while keeping
/// its folder, extension, and casing intact (never produces empty stems or case-only renames).
pub(crate) fn dateiname_saeubern(pfad: &str) -> String {
    let (ordner, name) = pfad.rsplit_once('/').unwrap_or(("", pfad));
    let (stamm, endung) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e)),
        _ => (name, None),
    };
    let ersetzt = stamm.replace('_', " ");
    let mut sauber = ersetzt.split_whitespace().collect::<Vec<_>>().join(" ");
    while let Some(rest) = sauber.strip_suffix(['-', '–']) {
        sauber = rest.trim_end().to_string();
    }
    if sauber.is_empty() {
        return pfad.to_string();
    }
    let neuer_name = match endung {
        Some(e) => format!("{sauber}.{e}"),
        None => sauber,
    };
    if ordner.is_empty() {
        neuer_name
    } else {
        format!("{ordner}/{neuer_name}")
    }
}

/// Builds and persists a validated sorting plan for `ordner` (empty string = whole Datei-Vault)
/// from deterministic local rules and optional filename cleanup.
/// `pdf_erste_seite` is accepted for future AI PDF-first-page analysis (not yet in D1).
pub(crate) fn plan_erstellen_von(
    v: &Vault,
    vault: Id,
    ordner: &str,
    verschieben: bool,
    dateinamen_saeubern: bool,
    _pdf_erste_seite: bool,
) -> lern_core::Result<Sortierplan> {
    let praefix = if ordner.is_empty() {
        None
    } else {
        Some(format!("{ordner}/"))
    };
    let pfade: Vec<String> = dateien::dateien(v, vault)?
        .into_iter()
        .filter(|d| d.da)
        .filter(|d| match praefix.as_deref() {
            Some(p) => d.pfad.starts_with(p),
            None => true,
        })
        .map(|d| d.pfad)
        .collect();

    let mut zuege: Vec<GeplanterZug> = Vec::new();
    let offen: Vec<String> = if verschieben {
        let regeln = sortieren::regeln_laden(v, vault)?;
        let auswertung = sortieren::regeln_auswerten(&regeln, &pfade);
        for mut zug in auswertung.treffer {
            if dateinamen_saeubern {
                let sauber = dateiname_saeubern(&zug.ziel);
                if sauber != zug.quelle {
                    zug.ziel = sauber;
                }
            }
            zuege.push(zug);
        }
        auswertung.offen
    } else {
        pfade
    };

    if dateinamen_saeubern {
        for pfad in offen {
            let ziel = dateiname_saeubern(&pfad);
            if ziel != pfad {
                zuege.push(GeplanterZug {
                    quelle: pfad,
                    ziel,
                    art: None,
                    herkunft: None,
                    begruendung: Some("Dateiname gesäubert".into()),
                });
            }
        }
    }

    let plan = sortieren::plan_erstellen(v, vault, &zuege)?;
    if plan.eintraege.is_empty() {
        sortieren::plan_loeschen(v)?;
    } else {
        sortieren::plan_speichern(v, &plan)?;
    }
    Ok(plan)
}

/// Applies selected entries and removes them from the persisted open plan (deleting the file when
/// no entries remain).
pub(crate) fn anwenden_von(
    v: &Vault,
    plan: &Sortierplan,
    auswahl: &[usize],
) -> lern_core::Result<AnwendenErgebnis> {
    let ergebnis = sortieren::anwenden(v, plan, Some(auswahl))?;
    let erledigt: HashSet<usize> = auswahl.iter().copied().collect();
    let rest_eintraege: Vec<_> = plan
        .eintraege
        .iter()
        .enumerate()
        .filter(|(i, _)| !erledigt.contains(i))
        .map(|(_, e)| e.clone())
        .collect();
    if rest_eintraege.is_empty() {
        sortieren::plan_loeschen(v)?;
    } else {
        let mut rest = plan.clone();
        rest.eintraege = rest_eintraege;
        sortieren::plan_speichern(v, &rest)?;
    }
    Ok(ergebnis)
}

#[tauri::command]
pub async fn sortieren_plan_lesen(
    state: State<'_, AppState>,
) -> Result<Option<Sortierplan>, String> {
    with_vault(&state, sortieren::plan_lesen)
}

#[tauri::command]
pub async fn sortieren_plan_verwerfen(state: State<'_, AppState>) -> Result<(), String> {
    with_vault(&state, sortieren::plan_loeschen)
}

#[tauri::command]
pub async fn sortieren_plan_erstellen(
    app: tauri::AppHandle,
    vault: Id,
    ordner: String,
    verschieben: bool,
    dateinamen_saeubern: bool,
    pdf_erste_seite: bool,
) -> Result<Sortierplan, String> {
    let h = app.clone();
    crate::tutor::blockierend(move || {
        let v = aktueller_vault(&h.state::<AppState>())?;
        plan_erstellen_von(
            &v,
            vault,
            &ordner,
            verschieben,
            dateinamen_saeubern,
            pdf_erste_seite,
        )
        .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn sortieren_anwenden(
    app: tauri::AppHandle,
    plan: Sortierplan,
    auswahl: Vec<usize>,
) -> Result<AnwendenErgebnis, String> {
    let h = app.clone();
    crate::tutor::blockierend(move || {
        let v = aktueller_vault(&h.state::<AppState>())?;
        anwenden_von(&v, &plan, &auswahl).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn sortieren_rueckgaengig(
    app: tauri::AppHandle,
    vault: Id,
    lauf_id: String,
) -> Result<RueckgaengigErgebnis, String> {
    let h = app.clone();
    crate::tutor::blockierend(move || {
        let v = aktueller_vault(&h.state::<AppState>())?;
        sortieren::rueckgaengig(&v, vault, &lauf_id).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn sortieren_regeln_laden(
    state: State<'_, AppState>,
    vault: Id,
) -> Result<Vec<SortierRegel>, String> {
    with_vault(&state, |v| sortieren::regeln_laden(v, vault))
}

#[tauri::command]
pub async fn sortieren_regel_speichern(
    state: State<'_, AppState>,
    vault: Id,
    muster: String,
    ziel_ordner: String,
    art: Option<String>,
    cortex: Option<String>,
) -> Result<SortierRegel, String> {
    let regel = SortierRegel {
        id: Id::new(),
        vault,
        muster,
        cortex,
        ziel_ordner,
        art,
        aktiv: true,
    };
    with_vault(&state, |v| sortieren::regel_speichern(v, &regel))?;
    Ok(regel)
}

#[tauri::command]
pub async fn sortieren_regel_loeschen(
    state: State<'_, AppState>,
    vault: Id,
    regel_id: Id,
) -> Result<(), String> {
    with_vault(&state, |v| {
        sortieren::regel_aktiv_setzen(v, vault, regel_id, false)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use lern_core::dateien::Schalter;

    fn aufbau() -> (tempfile::TempDir, tempfile::TempDir, Vault, Id) {
        let g = tempfile::tempdir().unwrap();
        let v = Vault::init(g.path()).unwrap();
        v.set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        for (rel, inhalt) in [
            ("Eingang/blatt_01__final.pdf", "inhalt-a"),
            ("Eingang/scan_01.pdf", "inhalt-b"),
            ("Eingang/kopie.pdf", "inhalt-b"),
            ("Andere/blatt_99.pdf", "inhalt-c"),
        ] {
            let p = drive.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, inhalt).unwrap();
        }
        std::fs::create_dir_all(drive.path().join("Optik")).unwrap();
        let vault = dateien::einrichten(&v, drive.path()).unwrap().id;
        dateien::einlesen(&v, vault).unwrap();
        dateien::schalter_setzen(&v, vault, "Eingang", Schalter::Verschieben, true).unwrap();
        dateien::schalter_setzen(&v, vault, "Optik", Schalter::Ablegen, true).unwrap();
        (g, drive, v, vault)
    }

    #[test]
    fn dateiname_saeubern_normalisiert_unterstriche_und_leerzeichen() {
        assert_eq!(
            dateiname_saeubern("Eingang/2026_u3__final - .pdf"),
            "Eingang/2026 u3 final.pdf"
        );
        assert_eq!(dateiname_saeubern("Blatt 03.pdf"), "Blatt 03.pdf");
        assert_eq!(dateiname_saeubern("Eingang/.hidden"), "Eingang/.hidden");
        assert_eq!(dateiname_saeubern("Eingang/___-.pdf"), "Eingang/___-.pdf");
    }

    #[test]
    fn plan_erstellen_anwenden_und_rueckgaengig_komplett() {
        let (_g, drive, v, vault) = aufbau();
        let regel = SortierRegel {
            id: Id::new(),
            vault,
            muster: "blatt".into(),
            cortex: Some("Optik".into()),
            ziel_ordner: "Optik/Übungen".into(),
            art: Some("uebungsblatt".into()),
            aktiv: true,
        };
        sortieren::regel_speichern(&v, &regel).unwrap();

        let plan = plan_erstellen_von(&v, vault, "Eingang", true, true, false).unwrap();
        // Other folder is ignored; both "blatt_01__final.pdf" (rule + clean) and "scan_01.pdf" (clean) appear.
        assert!(plan
            .eintraege
            .iter()
            .all(|e| e.quelle.starts_with("Eingang/")));
        let blatt = plan
            .eintraege
            .iter()
            .find(|e| e.quelle == "Eingang/blatt_01__final.pdf")
            .unwrap();
        assert_eq!(blatt.ziel, "Optik/Übungen/blatt 01 final.pdf");
        assert!(blatt.neuer_ordner);
        let scan = plan
            .eintraege
            .iter()
            .find(|e| e.quelle == "Eingang/scan_01.pdf")
            .unwrap();
        assert_eq!(scan.ziel, "Eingang/scan 01.pdf");
        assert_eq!(scan.duplikat_von.as_deref(), Some("Eingang/kopie.pdf"));
        assert!(sortieren::plan_lesen(&v).unwrap().is_some());

        // Apply only the rule entry -> remaining entry stays in persisted plan.
        let blatt_idx = plan
            .eintraege
            .iter()
            .position(|e| e.quelle == "Eingang/blatt_01__final.pdf")
            .unwrap();
        let res = anwenden_von(&v, &plan, &[blatt_idx]).unwrap();
        assert_eq!(res.verschoben, 1);
        assert!(drive
            .path()
            .join("Optik/Übungen/blatt 01 final.pdf")
            .exists());
        assert_eq!(
            sortieren::plan_lesen(&v).unwrap().unwrap().eintraege.len(),
            1
        );

        // Undo restores the moved file and removes the empty created directory.
        let undo = sortieren::rueckgaengig(&v, vault, &res.lauf_id.to_string()).unwrap();
        assert_eq!(undo.zurueckgeschoben, 1);
        assert!(drive.path().join("Eingang/blatt_01__final.pdf").exists());
        assert!(!drive.path().join("Optik/Übungen").exists());
    }

    #[test]
    fn leerer_plan_loescht_alten_plan() {
        let (_g, _drive, v, vault) = aufbau();
        let regel = SortierRegel {
            id: Id::new(),
            vault,
            muster: "blatt".into(),
            cortex: None,
            ziel_ordner: "Optik".into(),
            art: None,
            aktiv: true,
        };
        sortieren::regel_speichern(&v, &regel).unwrap();
        let erster = plan_erstellen_von(&v, vault, "Eingang", true, false, false).unwrap();
        assert_eq!(erster.eintraege.len(), 1);
        assert!(sortieren::plan_lesen(&v).unwrap().is_some());

        // Deactivate rule -> empty plan deletes stale `.lern/sortierplan.json`.
        sortieren::regel_aktiv_setzen(&v, vault, regel.id, false).unwrap();
        let leer = plan_erstellen_von(&v, vault, "Eingang", true, false, false).unwrap();
        assert!(leer.eintraege.is_empty());
        assert!(sortieren::plan_lesen(&v).unwrap().is_none());
    }
}
