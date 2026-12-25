use std::fs;

use crate::dateien::{self, DateiVerschobenEreignis, Schalter};
use crate::{Id, Vault};

use super::*;

fn aufbau() -> (tempfile::TempDir, tempfile::TempDir, Vault, Id) {
    let g = tempfile::tempdir().unwrap();
    let v = Vault::init(g.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    for (rel, inhalt) in [
        ("Eingang/bl4.pdf", "inhalt-blatt-4"),
        ("Eingang/skript_kap3.pdf", "inhalt-skript-3"),
        ("Eingang/kopie_bl4.pdf", "inhalt-blatt-4"),
        ("Optik/Vorhanden.pdf", "schon-da"),
    ] {
        let p = drive.path().join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, inhalt).unwrap();
    }
    let id = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, id).unwrap();
    (g, drive, v, id)
}

fn kennung(v: &Vault, vault: Id, pfad: &str) -> Id {
    dateien::dateien(v, vault)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad == pfad)
        .unwrap()
        .kennung
}

#[test]
fn plan_persistence_roundtrip_and_delete() {
    let (_g, _d, v, id) = aufbau();
    assert_eq!(plan_lesen(&v).unwrap(), None);

    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[GeplanterZug {
            quelle: "Eingang/bl4.pdf".into(),
            ziel: "Optik/Blatt 04.pdf".into(),
            art: Some("uebungsblatt".into()),
            herkunft: Some("Vorlesung Optik".into()),
            begruendung: Some("Übungsblatt 4 erkannt".into()),
        }],
    )
    .unwrap();
    assert_eq!(plan.eintraege.len(), 1);
    assert!(plan.eintraege[0].freigabe_fehler.is_none());

    plan_speichern(&v, &plan).unwrap();
    assert!(plan_pfad(&v).is_file());
    assert_eq!(plan_lesen(&v).unwrap(), Some(plan));

    plan_loeschen(&v).unwrap();
    assert_eq!(plan_lesen(&v).unwrap(), None);
    // Deleting again is idempotent.
    plan_loeschen(&v).unwrap();
}

#[test]
fn plan_loeschen_removes_file_invalidates_cache_and_tolerates_missing() {
    let (_g, _d, v, id) = aufbau();
    let pfad = plan_pfad(&v);

    // Missing plan file is tolerated.
    assert!(!pfad.exists());
    plan_loeschen(&v).unwrap();

    let plan = Sortierplan {
        lauf_id: Id::new(),
        vault: id,
        erstellt_am: "2026-12-25T00:00:00Z".into(),
        eintraege: vec![],
    };
    plan_speichern(&v, &plan).unwrap();
    assert!(pfad.is_file());
    assert!(crate::datei_cache::lies_bytes_pfad(&pfad).is_ok());
    assert!(crate::datei_cache::global_enthaelt(&pfad));

    plan_loeschen(&v).unwrap();
    assert!(!pfad.exists());
    assert!(!crate::datei_cache::global_enthaelt(&pfad));
    plan_loeschen(&v).unwrap();
}

#[test]
fn missing_folder_switches_block_plan_and_apply() {
    let (_g, drive, v, id) = aufbau();
    let zug = GeplanterZug {
        quelle: "Eingang/bl4.pdf".into(),
        ziel: "Optik/Blatt 04.pdf".into(),
        art: None,
        herkunft: None,
        begruendung: None,
    };

    // Neither verschieben nor ablegen enabled.
    let plan = plan_erstellen(&v, id, std::slice::from_ref(&zug)).unwrap();
    let fehler = plan.eintraege[0].freigabe_fehler.as_deref().unwrap();
    assert!(fehler.contains("verschieben"), "{fehler}");
    assert!(anwenden(&v, &plan, None).is_err());
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());

    // Enable verschieben on source, but ablegen on target is still off.
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    let plan = plan_erstellen(&v, id, std::slice::from_ref(&zug)).unwrap();
    let fehler = plan.eintraege[0].freigabe_fehler.as_deref().unwrap();
    assert!(fehler.contains("ablegen"), "{fehler}");
    assert!(anwenden(&v, &plan, None).is_err());

    // Enable ablegen on Optik -> inherited by new subfolder Optik/Übungen.
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();
    let plan_neu = plan_erstellen(
        &v,
        id,
        &[GeplanterZug {
            quelle: "Eingang/bl4.pdf".into(),
            ziel: "Optik/Übungen/Blatt 04.pdf".into(),
            art: None,
            herkunft: None,
            begruendung: None,
        }],
    )
    .unwrap();
    assert!(plan_neu.eintraege[0].freigabe_fehler.is_none());
    assert!(plan_neu.eintraege[0].neuer_ordner);
}

#[test]
fn path_traversal_and_invalid_paths_are_rejected() {
    let (_g, _d, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let boese = [
        ("../ausbruch.pdf", "Optik/a.pdf"),
        ("Eingang/bl4.pdf", "../ausbruch.pdf"),
        ("Eingang/bl4.pdf", "/etc/passwd"),
        ("Eingang/bl4.pdf", "C:/Windows/win.ini"),
        ("Eingang/bl4.pdf", "Optik/.versteckt.pdf"),
        ("Eingang/bl4.pdf", "Optik\\win.pdf"),
        ("Eingang/bl4.pdf", "Eingang/bl4.pdf"),
    ];
    let zuege: Vec<GeplanterZug> = boese
        .iter()
        .map(|(q, z)| GeplanterZug {
            quelle: (*q).into(),
            ziel: (*z).into(),
            art: None,
            herkunft: None,
            begruendung: None,
        })
        .collect();
    let plan = plan_erstellen(&v, id, &zuege).unwrap();
    for e in &plan.eintraege {
        assert!(
            e.freigabe_fehler.is_some(),
            "expected rejection for {} -> {}",
            e.quelle,
            e.ziel
        );
    }
    assert!(anwenden(&v, &plan, None).is_err());
}

#[test]
fn collision_protection_blocks_overwrite_and_proposes_suffix() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    // 1. Collision with existing file on disk.
    // 2. Collision between two entries targeting the same new path.
    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Vorhanden.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Neu.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/kopie_bl4.pdf".into(),
                ziel: "Optik/Neu.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ],
    )
    .unwrap();

    assert!(plan.eintraege[0].freigabe_fehler.is_some());
    assert_eq!(
        plan.eintraege[0].kollision_vorschlag.as_deref(),
        Some("Optik/Vorhanden (2).pdf")
    );
    assert!(plan.eintraege[1].freigabe_fehler.is_none());
    assert!(plan.eintraege[2].freigabe_fehler.is_some());
    assert_eq!(
        plan.eintraege[2].kollision_vorschlag.as_deref(),
        Some("Optik/Neu (2).pdf")
    );

    // Applying entry 0 must fail and preserve Optik/Vorhanden.pdf untouched.
    assert!(anwenden(&v, &plan, Some(&[0])).is_err());
    assert_eq!(
        fs::read_to_string(drive.path().join("Optik/Vorhanden.pdf")).unwrap(),
        "schon-da"
    );
}

#[test]
fn sha256_duplicate_detection_marks_only_never_deletes() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Blatt 04.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Skript 03.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ],
    )
    .unwrap();

    assert_eq!(
        plan.eintraege[0].duplikat_von.as_deref(),
        Some("Eingang/kopie_bl4.pdf")
    );
    assert_eq!(plan.eintraege[1].duplikat_von, None);
    // Both original and duplicate remain untouched on disk.
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(drive.path().join("Eingang/kopie_bl4.pdf").is_file());
}

#[test]
fn local_rules_append_only_load_toggle_and_evaluate() {
    let (_g, _d, v, id) = aufbau();
    let r1 = SortierRegel {
        id: Id::new(),
        vault: id,
        muster: "übung".into(),
        cortex: Some("Optik".into()),
        ziel_ordner: "Optik/Übungen".into(),
        art: Some("uebungsblatt".into()),
        aktiv: true,
    };
    let r2 = SortierRegel {
        id: Id::new(),
        vault: id,
        muster: ".tex".into(),
        cortex: None,
        ziel_ordner: "LaTeX".into(),
        art: Some("notiz".into()),
        aktiv: true,
    };
    regel_speichern(&v, &r1).unwrap();
    regel_speichern(&v, &r2).unwrap();

    let geladen = regeln_laden(&v, id).unwrap();
    assert_eq!(geladen.len(), 2);

    let pfade = vec![
        "Eingang/Uebung_05.pdf".to_string(),
        "Eingang/formeln.TEX".to_string(),
        "Eingang/scan01.pdf".to_string(),
        "Optik/Übungen/Uebung_01.pdf".to_string(),
    ];
    let aus = regeln_auswerten(&geladen, &pfade);
    assert_eq!(aus.treffer.len(), 2);
    assert_eq!(aus.treffer[0].quelle, "Eingang/Uebung_05.pdf");
    assert_eq!(aus.treffer[0].ziel, "Optik/Übungen/Uebung_05.pdf");
    assert_eq!(aus.treffer[0].art.as_deref(), Some("uebungsblatt"));
    assert_eq!(aus.treffer[1].quelle, "Eingang/formeln.TEX");
    assert_eq!(aus.treffer[1].ziel, "LaTeX/formeln.TEX");
    // Unmatched file stays open for AI; already-in-target file is neither moved nor sent to AI.
    assert_eq!(aus.offen, vec!["Eingang/scan01.pdf"]);

    // Deactivating r1 append-only stops it from matching.
    regel_aktiv_setzen(&v, id, r1.id, false).unwrap();
    let geladen2 = regeln_laden(&v, id).unwrap();
    let aus2 = regeln_auswerten(&geladen2, &["Eingang/Uebung_05.pdf".into()]);
    assert!(aus2.treffer.is_empty());
    assert_eq!(aus2.offen, vec!["Eingang/Uebung_05.pdf"]);
}

#[test]
fn apply_and_undo_preserve_ulid_and_clean_only_new_empty_dirs() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Cortex, true).unwrap();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let bl4_id = kennung(&v, id, "Eingang/bl4.pdf");
    let skript_id = kennung(&v, id, "Eingang/skript_kap3.pdf");

    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Übungen/Blatt 04.pdf".into(),
                art: Some("uebungsblatt".into()),
                herkunft: Some("Prof. Muster".into()),
                begruendung: Some("Übungsblatt".into()),
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Skript 03.pdf".into(),
                art: Some("skript".into()),
                herkunft: None,
                begruendung: Some("Skript".into()),
            },
        ],
    )
    .unwrap();
    assert!(plan.eintraege[0].neuer_ordner);
    assert!(!plan.eintraege[1].neuer_ordner);

    let res = anwenden(&v, &plan, None).unwrap();
    assert_eq!(res.verschoben, 2);
    assert_eq!(res.angelegte_ordner, vec!["Optik/Übungen"]);

    // Files moved on disk and ULIDs preserved.
    assert!(drive.path().join("Optik/Übungen/Blatt 04.pdf").is_file());
    assert!(drive.path().join("Optik/Skript 03.pdf").is_file());
    assert!(!drive.path().join("Eingang/bl4.pdf").exists());
    assert_eq!(kennung(&v, id, "Optik/Übungen/Blatt 04.pdf"), bl4_id);
    assert_eq!(kennung(&v, id, "Optik/Skript 03.pdf"), skript_id);

    // Check `datei_verschoben` event carries `lauf` and backwards-compatible struct without `lauf` works.
    let ohne_lauf: DateiVerschobenEreignis = serde_json::from_value(serde_json::json!({
        "art": "datei_verschoben",
        "vault": id,
        "datei": bl4_id,
        "von": "a.pdf",
        "nach": "b.pdf"
    }))
    .unwrap();
    assert_eq!(ohne_lauf.lauf, None);

    // Undo restores exact prior paths, removes newly created empty Optik/Übungen, keeps Optik.
    let lauf_str = res.lauf_id.to_string();
    let undo = rueckgaengig(&v, id, &lauf_str).unwrap();
    assert_eq!(undo.zurueckgeschoben, 2);
    assert_eq!(undo.entfernte_ordner, vec!["Optik/Übungen"]);
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(drive.path().join("Eingang/skript_kap3.pdf").is_file());
    assert!(!drive.path().join("Optik/Übungen").exists());
    assert!(drive.path().join("Optik").is_dir());
    assert_eq!(kennung(&v, id, "Eingang/bl4.pdf"), bl4_id);
    assert_eq!(kennung(&v, id, "Eingang/skript_kap3.pdf"), skript_id);

    // Undoing the same run twice is rejected.
    assert!(rueckgaengig(&v, id, &lauf_str).is_err());
}

#[test]
fn undo_keeps_newly_created_dir_if_user_added_another_file() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[GeplanterZug {
            quelle: "Eingang/bl4.pdf".into(),
            ziel: "Optik/NeuOrdner/Blatt 04.pdf".into(),
            art: None,
            herkunft: None,
            begruendung: None,
        }],
    )
    .unwrap();
    let res = anwenden(&v, &plan, None).unwrap();

    // User puts an extra file into the newly created folder.
    fs::write(drive.path().join("Optik/NeuOrdner/extra.md"), "behalten").unwrap();

    let undo = rueckgaengig(&v, id, &res.lauf_id.to_string()).unwrap();
    assert_eq!(undo.zurueckgeschoben, 1);
    assert!(undo.entfernte_ordner.is_empty());
    assert!(drive.path().join("Optik/NeuOrdner/extra.md").is_file());
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
}

#[test]
fn invalid_herkunft_is_rejected_in_plan_and_preflight_without_touching_disk() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let zu_lang = "x".repeat(dateien::MAX_HERKUNFT + 1);
    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Neu/Blatt 04.pdf".into(),
                art: Some("uebungsblatt".into()),
                herkunft: Some("Vorlesung Optik".into()),
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Neu/Skript 03.pdf".into(),
                art: Some("skript".into()),
                herkunft: Some("Zeile 1\nZeile 2".into()),
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/kopie_bl4.pdf".into(),
                ziel: "Optik/Neu/Kopie.pdf".into(),
                art: Some("uebungsblatt".into()),
                herkunft: Some(zu_lang),
                begruendung: None,
            },
        ],
    )
    .unwrap();

    assert!(plan.eintraege[0].freigabe_fehler.is_none());
    assert!(plan.eintraege[1]
        .freigabe_fehler
        .as_deref()
        .is_some_and(|f| f.contains("Herkunft")));
    assert!(plan.eintraege[2]
        .freigabe_fehler
        .as_deref()
        .is_some_and(|f| f.contains("Herkunft")));

    // Applying entries 0 and 1 fails in pre-flight: entry 0 is never moved and Optik/Neu is not created.
    assert!(anwenden(&v, &plan, Some(&[0, 1])).is_err());
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(drive.path().join("Eingang/skript_kap3.pdf").is_file());
    assert!(!drive.path().join("Optik/Neu").exists());
}

#[cfg(unix)]
#[test]
fn directory_symlink_in_target_path_is_blocked() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let aussen = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(aussen.path(), drive.path().join("Optik/Export")).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[GeplanterZug {
            quelle: "Eingang/bl4.pdf".into(),
            ziel: "Optik/Export/bl4.pdf".into(),
            art: None,
            herkunft: None,
            begruendung: None,
        }],
    )
    .unwrap();
    assert!(plan.eintraege[0]
        .freigabe_fehler
        .as_deref()
        .is_some_and(|f| f.contains("Symlink")));

    assert!(anwenden(&v, &plan, None).is_err());
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(!aussen.path().join("bl4.pdf").exists());
}

#[test]
fn partial_apply_of_same_plan_uses_distinct_lauf_ids_and_undoes_cleanly() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Teil1/Blatt 04.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Teil2/Skript 03.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ],
    )
    .unwrap();

    let r1 = anwenden(&v, &plan, Some(&[0])).unwrap();
    let r2 = anwenden(&v, &plan, Some(&[1])).unwrap();
    assert_ne!(r1.lauf_id, r2.lauf_id);
    assert_ne!(r1.lauf_id, plan.lauf_id);
    assert_ne!(r2.lauf_id, plan.lauf_id);

    let u2 = rueckgaengig(&v, id, &r2.lauf_id.to_string()).unwrap();
    assert_eq!(u2.zurueckgeschoben, 1);
    assert_eq!(u2.entfernte_ordner, vec!["Optik/Teil2"]);
    assert!(drive.path().join("Eingang/skript_kap3.pdf").is_file());
    assert!(drive.path().join("Optik/Teil1/Blatt 04.pdf").is_file());

    let u1 = rueckgaengig(&v, id, &r1.lauf_id.to_string()).unwrap();
    assert_eq!(u1.zurueckgeschoben, 1);
    assert_eq!(u1.entfernte_ordner, vec!["Optik/Teil1"]);
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(!drive.path().join("Optik/Teil1").exists());
    assert!(!drive.path().join("Optik/Teil2").exists());
}

#[test]
fn case_insensitive_collisions_and_case_only_renames_are_blocked() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Ablegen, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Blatt.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/blatt.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/kopie_bl4.pdf".into(),
                ziel: "Optik/vorhanden.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ],
    )
    .unwrap();

    assert!(plan.eintraege[0].freigabe_fehler.is_none());
    assert!(plan.eintraege[1].freigabe_fehler.is_some());
    assert_eq!(
        plan.eintraege[1].kollision_vorschlag.as_deref(),
        Some("Optik/blatt (2).pdf")
    );
    assert!(plan.eintraege[2].freigabe_fehler.is_some());
    assert_eq!(
        plan.eintraege[2].kollision_vorschlag.as_deref(),
        Some("Optik/vorhanden (2).pdf")
    );
    assert!(anwenden(&v, &plan, Some(&[0, 1])).is_err());
    assert!(anwenden(&v, &plan, Some(&[2])).is_err());

    // Case-only rename is rejected explicitly rather than treated as a suffix collision.
    let case_only = plan_erstellen(
        &v,
        id,
        &[GeplanterZug {
            quelle: "Eingang/bl4.pdf".into(),
            ziel: "Eingang/BL4.pdf".into(),
            art: None,
            herkunft: None,
            begruendung: None,
        }],
    )
    .unwrap();
    assert!(case_only.eintraege[0]
        .freigabe_fehler
        .as_deref()
        .is_some_and(|f| f.contains("Groß-/Kleinschreibung")));
    assert_eq!(case_only.eintraege[0].kollision_vorschlag, None);
    assert!(anwenden(&v, &case_only, None).is_err());

    // `eindeutiger_zielpfad` matches `belegt` case-insensitively even when callers pass mixed case.
    let mut belegt = HashSet::new();
    belegt.insert("Optik/Blatt.pdf".to_string());
    belegt.insert("Optik/Blatt (2).pdf".to_string());
    assert_eq!(
        eindeutiger_zielpfad(drive.path(), "Optik/blatt.pdf", &belegt),
        "Optik/blatt (3).pdf"
    );
}

#[test]
fn rollback_on_mid_run_error_leaves_no_einordnen_events_and_restores_disk() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    // Entry 0 creates Optik/Neu and moves bl4.pdf -> Optik/Neu/Blatt.pdf.
    // Entry 1 passes pre-flight (Optik/Neu/Blatt.pdf does not exist yet), then fails during
    // `ordner_kette_anlegen` because Optik/Neu/Blatt.pdf is now a regular file.
    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Neu/Blatt.pdf".into(),
                art: Some("uebungsblatt".into()),
                herkunft: Some("Vorlesung Optik".into()),
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Neu/Blatt.pdf/Skript.pdf".into(),
                art: Some("skript".into()),
                herkunft: None,
                begruendung: None,
            },
        ],
    )
    .unwrap();
    assert!(plan.eintraege[0].freigabe_fehler.is_none());
    assert!(plan.eintraege[1].freigabe_fehler.is_none());

    let err = anwenden(&v, &plan, None).unwrap_err();
    assert!(err.to_string().contains("kein Ordner"), "{err}");

    // Disk and vault state are rolled back completely.
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(drive.path().join("Eingang/skript_kap3.pdf").is_file());
    assert!(!drive.path().join("Optik/Neu").exists());

    let bl4 = dateien::dateien(&v, id)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad == "Eingang/bl4.pdf")
        .unwrap();
    assert_eq!(bl4.art, None);
    assert_eq!(bl4.herkunft, None);

    // No half-applied `datei_eingeordnet` or `sortier_lauf` events exist in the log.
    let log = dateien::ereignisse(&v).unwrap();
    assert!(!log
        .events
        .iter()
        .any(|e| e.get("art").and_then(Value::as_str) == Some("datei_eingeordnet")));
    assert!(!log
        .events
        .iter()
        .any(|e| e.get("art").and_then(Value::as_str) == Some("sortier_lauf")));
}

#[test]
fn rollback_zuege_reports_failed_reverse_moves_in_error() {
    let (_g, drive, v, id) = aufbau();
    let bl4_id = kennung(&v, id, "Eingang/bl4.pdf");
    dateien::verschieben_mit_lauf(&v, id, bl4_id, "Optik/Blatt.pdf", None).unwrap();

    // Block the original source path so the reverse move during rollback must fail.
    fs::write(drive.path().join("Eingang/bl4.pdf"), "blockiert").unwrap();

    let err = fehler_mit_rollback(
        abgelehnt("Move fehlgeschlagen"),
        &v,
        id,
        drive.path(),
        vec![(bl4_id, "Eingang/bl4.pdf".into(), "Optik/Blatt.pdf".into())],
        &[],
    );
    let msg = err.to_string();
    assert!(msg.contains("Move fehlgeschlagen"), "{msg}");
    assert!(msg.contains("Rollback unvollständig"), "{msg}");
    assert!(msg.contains("Optik/Blatt.pdf"), "{msg}");
}

#[test]
fn rueckgaengig_preflight_conflict_leaves_all_files_and_folders_untouched() {
    let (_g, drive, v, id) = aufbau();
    dateien::schalter_setzen(&v, id, "Eingang", Schalter::Verschieben, true).unwrap();
    dateien::schalter_setzen(&v, id, "Optik", Schalter::Ablegen, true).unwrap();

    let plan = plan_erstellen(
        &v,
        id,
        &[
            GeplanterZug {
                quelle: "Eingang/bl4.pdf".into(),
                ziel: "Optik/Batch/Blatt 04.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
            GeplanterZug {
                quelle: "Eingang/skript_kap3.pdf".into(),
                ziel: "Optik/Batch/Skript 03.pdf".into(),
                art: None,
                herkunft: None,
                begruendung: None,
            },
        ],
    )
    .unwrap();
    let res = anwenden(&v, &plan, None).unwrap();
    let lauf = res.lauf_id.to_string();

    // Place a new file at the original path of entry 0 (checked second in reverse order).
    fs::write(drive.path().join("Eingang/bl4.pdf"), "neu-erstellt").unwrap();

    let err = rueckgaengig(&v, id, &lauf).unwrap_err();
    assert!(err.to_string().contains("bereits eine Datei"), "{err}");

    // Atomicity: neither file was moved back, the new folder stays, and no undo event was logged.
    assert!(drive.path().join("Optik/Batch/Blatt 04.pdf").is_file());
    assert!(drive.path().join("Optik/Batch/Skript 03.pdf").is_file());
    assert!(!drive.path().join("Eingang/skript_kap3.pdf").exists());
    assert_eq!(
        fs::read_to_string(drive.path().join("Eingang/bl4.pdf")).unwrap(),
        "neu-erstellt"
    );

    // Once the blocking file is removed, undo succeeds cleanly for the entire run.
    fs::remove_file(drive.path().join("Eingang/bl4.pdf")).unwrap();
    let undo = rueckgaengig(&v, id, &lauf).unwrap();
    assert_eq!(undo.zurueckgeschoben, 2);
    assert_eq!(undo.entfernte_ordner, vec!["Optik/Batch"]);
    assert!(drive.path().join("Eingang/bl4.pdf").is_file());
    assert!(drive.path().join("Eingang/skript_kap3.pdf").is_file());
    assert!(!drive.path().join("Optik/Batch").exists());
}
