use super::*;
use crate::dateien;
use crate::frontmatter::{self, Document};
use crate::pause;
use crate::plan::{self, FachWoche, Plan, Posten, Tagesart, Woche};
use crate::{Id, Vault};
use chrono::NaiveDate;
use serde_json::json;
use std::collections::BTreeMap;

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn fach(v: &Vault, titel: &str, kurz: &str, datum: Option<&str>) -> Id {
    let id = Id::new();
    let d = v.path("faecher").join(format!("{id}-{kurz}"));
    std::fs::create_dir_all(&d).unwrap();
    let mut doc = Document::new(id, "fach", titel);
    doc.meta.insert("kurz".into(), kurz.into());
    if let Some(dt) = datum {
        doc.meta.insert("datum".into(), dt.into());
    }
    frontmatter::write(&d.join("fach.md"), &doc).unwrap();
    id
}

fn schreibe_pruefung(v: &Vault, fach_dir: &str, titel: &str, art: &str) -> Id {
    let id = Id::new();
    let dir = v.path("faecher").join(fach_dir).join("pruefungen");
    std::fs::create_dir_all(&dir).unwrap();
    let mut doc = Document::new(id, "pruefung", titel);
    doc.meta.insert("art".into(), art.into());
    frontmatter::write(&dir.join(format!("{id}.md")), &doc).unwrap();
    id
}

fn basis_plan(fach_id: Id, p1: Posten, p2: Posten) -> Plan {
    Plan {
        id: Id::new(),
        titel: "Semesterplan".into(),
        wochen: vec![
            Woche {
                ab: tag("2026-12-14"),
                titel: None,
                tage: BTreeMap::from([(tag("2026-12-14"), Tagesart::Ganz)]),
                faecher: vec![FachWoche {
                    fach: fach_id,
                    lerntage: 1.0,
                    posten: vec![p1, p2],
                    weitere: BTreeMap::new(),
                }],
                weitere: BTreeMap::new(),
            },
            Woche {
                ab: tag("2026-12-21"),
                titel: None,
                tage: BTreeMap::from([(tag("2026-12-21"), Tagesart::Ganz)]),
                faecher: vec![FachWoche {
                    fach: fach_id,
                    lerntage: 1.0,
                    posten: vec![],
                    weitere: BTreeMap::new(),
                }],
                weitere: BTreeMap::new(),
            },
        ],
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Default::default(),
        text: String::new(),
    }
}

fn posten(text: &str) -> Posten {
    Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: None,
        nr: None,
        datei: None,
        seite: None,
        text: Some(text.into()),
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: BTreeMap::new(),
    }
}

fn log_event(v: &Vault, ordner: &str, t: &str, mut fields: serde_json::Map<String, Value>) {
    fields.insert("t".into(), t.into());
    crate::log::append(&v.path(ordner), "pc", fields).unwrap();
}

#[test]
fn ohne_plan_kein_hinweis() {
    let (_dir, v) = vault();
    fach(&v, "Theoretische Physik 3", "T3", Some("2026-12-25"));

    let a = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(!a.hinweis);
    assert!(a.gruende.is_empty());
    assert!(a.schritte.is_empty());
}

#[test]
fn erkennt_neues_blatt_und_neue_pdf_datei_nach_abgleich() {
    let (_dir, v) = vault();
    let t3 = fach(&v, "Theoretische Physik 3", "T3", Some("2027-02-01"));
    let p = basis_plan(t3, posten("A"), posten("B"));
    plan::schreiben(&v, &p, None).unwrap();
    abgleich_merken(&v, tag("2026-12-20")).unwrap();

    // Unchanged state stays calm.
    let ruhig = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(!ruhig.hinweis);
    assert!(ruhig.gruende.is_empty());

    // Add a new exercise sheet in T3 (not a generated KiProbe).
    schreibe_pruefung(&v, &format!("{t3}-T3"), "Blatt 4", "uebung");
    schreibe_pruefung(&v, &format!("{t3}-T3"), "KI-Probe", "ki_probe");

    // Add a new PDF file in a Datei-Vault mapped to T3, plus a plain note that must be ignored.
    let dv_id = Id::new();
    let pdf_id = Id::new();
    let note_id = Id::new();
    log_event(
        &v,
        dateien::ORDNER,
        "2026-12-20T12:00:00+01:00",
        json!({"art": "vault_hinzugefuegt", "vault": dv_id.to_string(), "name": "Studium"})
            .as_object()
            .unwrap()
            .clone(),
    );
    log_event(
        &v,
        dateien::ORDNER,
        "2026-12-20T12:05:00+01:00",
        json!({"art": "datei_neu", "vault": dv_id.to_string(), "datei": pdf_id.to_string(), "pfad": "T3/Skript_Kap4.pdf", "groesse": 100, "geaendert": 1})
            .as_object()
            .unwrap()
            .clone(),
    );
    log_event(
        &v,
        dateien::ORDNER,
        "2026-12-20T12:06:00+01:00",
        json!({"art": "datei_eingeordnet", "vault": dv_id.to_string(), "datei": pdf_id.to_string(), "dateiart": "skript", "cortex": "T3"})
            .as_object()
            .unwrap()
            .clone(),
    );
    log_event(
        &v,
        dateien::ORDNER,
        "2026-12-20T12:07:00+01:00",
        json!({"art": "datei_neu", "vault": dv_id.to_string(), "datei": note_id.to_string(), "pfad": "T3/Notiz.md", "groesse": 10, "geaendert": 1})
            .as_object()
            .unwrap()
            .clone(),
    );

    let a = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(a.hinweis);
    assert_eq!(a.schritte, vec![2]);
    let q = a
        .gruende
        .iter()
        .find(|g| g.art == PlanAenderungsArt::NeueQuellen)
        .expect("neue_quellen expected");
    assert_eq!(q.fach.as_deref(), Some(t3.to_string().as_str()));
    assert!(q.titel.contains("2 neue Quellen"), "got: {}", q.titel);
}

#[test]
fn erkennt_pruefung_geaendert_und_nah_und_ignoriert_pausiert() {
    let (_dir, v) = vault();
    let t3 = fach(&v, "Theoretische Physik 3", "T3", Some("2027-02-01"));
    let paus = fach(&v, "Optik", "OP", Some("2026-12-22"));
    pause::pausieren(&v, paus, tag("2026-12-01"), None).unwrap();
    let p = basis_plan(t3, posten("A"), posten("B"));
    plan::schreiben(&v, &p, None).unwrap();
    abgleich_merken(&v, tag("2026-12-20")).unwrap();

    // Paused subject with exam in 2 days stays quiet.
    let ruhig = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(!ruhig.hinweis);

    // Move T3 exam date to 10 days ahead: both changed and closer than 14 days.
    crate::bearbeiten::setze_pruefungsdatum(&v, &t3.to_string(), Some(tag("2026-12-30"))).unwrap();
    let a = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(a.hinweis);
    assert_eq!(a.schritte, vec![3]);
    assert!(a
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::PruefungGeaendert));
    assert!(a
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::PruefungNah));

    // Boundary check: 14 days away is not strictly closer than 14 days.
    crate::bearbeiten::setze_pruefungsdatum(&v, &t3.to_string(), Some(tag("2027-01-03"))).unwrap();
    abgleich_merken(&v, tag("2026-12-20")).unwrap();
    let grenze = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(!grenze
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::PruefungNah));
}

#[test]
fn erkennt_plan_aelter_als_14_tage_und_mehrere_verschobene_bloecke() {
    let (_dir, v) = vault();
    let t3 = fach(&v, "Theoretische Physik 3", "T3", Some("2027-03-01"));
    let p1 = posten("Blatt 1");
    let p2 = posten("Blatt 2");
    let p = basis_plan(t3, p1.clone(), p2.clone());
    plan::schreiben(&v, &p, None).unwrap();
    abgleich_merken(&v, tag("2026-12-01")).unwrap();

    // Exactly 14 days old does not trigger yet; 15 days triggers.
    assert!(!aenderungen(&v, tag("2026-12-15")).unwrap().hinweis);
    let alt = aenderungen(&v, tag("2026-12-16")).unwrap();
    assert!(alt.hinweis);
    assert_eq!(alt.schritte, vec![4]);
    assert!(alt
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::PlanAlt));

    // Re-sync today, then move 2 blocks into the next week.
    abgleich_merken(&v, tag("2026-12-20")).unwrap();
    let mut nach_eins = p.clone();
    let moved1 = nach_eins.wochen[0].faecher[0].posten.remove(0);
    nach_eins.wochen[1].faecher[0].posten.push(moved1);
    plan::schreiben(&v, &nach_eins, None).unwrap();

    // Only 1 moved block does not trigger yet.
    assert!(!aenderungen(&v, tag("2026-12-20")).unwrap().hinweis);

    let mut nach_zwei = nach_eins.clone();
    let moved2 = nach_zwei.wochen[0].faecher[0].posten.remove(0);
    nach_zwei.wochen[1].faecher[0].posten.push(moved2);
    plan::schreiben(&v, &nach_zwei, None).unwrap();

    let verschoben = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(verschoben.hinweis);
    assert_eq!(verschoben.schritte, vec![4]);
    assert!(verschoben
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::MehrereVerschoben));

    // After re-syncing, the moved counter resets cleanly.
    abgleich_merken(&v, tag("2026-12-20")).unwrap();
    assert!(!aenderungen(&v, tag("2026-12-20")).unwrap().hinweis);
}

#[test]
fn snooze_persistiert_laeuft_ab_und_ist_ruecksetzbar() {
    let (dir, v) = vault();
    let t3 = fach(&v, "Theoretische Physik 3", "T3", Some("2026-12-25"));
    let p = basis_plan(t3, posten("A"), posten("B"));
    plan::schreiben(&v, &p, None).unwrap();

    let vor = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(vor.hinweis);
    assert!(!vor.gesnoozt);

    // Snooze until 2026-12-23.
    snooze_setzen(&v, Some(tag("2026-12-23"))).unwrap();

    // Reopen vault to confirm persistence.
    let v2 = Vault::open(dir.path()).unwrap();
    let waehrend = aenderungen(&v2, tag("2026-12-21")).unwrap();
    assert!(!waehrend.hinweis);
    assert!(waehrend.gesnoozt);
    assert_eq!(waehrend.snooze_bis, Some(tag("2026-12-23")));
    assert!(!waehrend.gruende.is_empty());

    // On snooze expiry day it reappears.
    let danach = aenderungen(&v2, tag("2026-12-23")).unwrap();
    assert!(danach.hinweis);
    assert!(!danach.gesnoozt);

    // Explicit reset brings it back immediately while still before expiry.
    snooze_setzen(&v2, Some(tag("2026-12-30"))).unwrap();
    assert!(!aenderungen(&v2, tag("2026-12-21")).unwrap().hinweis);
    snooze_setzen(&v2, None).unwrap();
    let reset = aenderungen(&v2, tag("2026-12-21")).unwrap();
    assert!(reset.hinweis);
    assert!(!reset.gesnoozt);
    assert_eq!(reset.snooze_bis, None);
}

#[test]
fn pruefung_nah_verstummt_nach_abgleich_im_fenster() {
    let (_dir, v) = vault();
    let t3 = fach(&v, "Theoretische Physik 3", "T3", Some("2026-12-30"));
    let p = basis_plan(t3, posten("A"), posten("B"));
    plan::schreiben(&v, &p, None).unwrap();

    // Baseline taken one day before entering the 14-day window (tage_bis = 14).
    abgleich_merken(&v, tag("2026-12-16")).unwrap();
    assert!(!aenderungen(&v, tag("2026-12-16")).unwrap().hinweis);

    // Entering the window (tage_bis = 13) triggers PruefungNah.
    let eintritt = aenderungen(&v, tag("2026-12-17")).unwrap();
    assert!(eintritt.hinweis);
    assert!(eintritt
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::PruefungNah));

    // Re-checking inside the window (tage_bis = 10) silences PruefungNah immediately.
    abgleich_merken(&v, tag("2026-12-20")).unwrap();
    let danach = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(!danach.hinweis);
    assert!(!danach
        .gruende
        .iter()
        .any(|g| g.art == PlanAenderungsArt::PruefungNah));
}

#[test]
fn fortgesetztes_fach_meldet_alte_dateien_nicht_als_neu() {
    let (_dir, v) = vault();
    let t3 = fach(&v, "Theoretische Physik 3", "T3", Some("2027-03-01"));
    let op = fach(&v, "Optik", "OP", Some("2027-03-10"));
    schreibe_pruefung(&v, &format!("{op}-OP"), "Altes Blatt", "uebung");
    pause::pausieren(&v, op, tag("2026-12-01"), None).unwrap();
    let p = basis_plan(t3, posten("A"), posten("B"));
    plan::schreiben(&v, &p, None).unwrap();

    abgleich_merken(&v, tag("2026-12-20")).unwrap();
    pause::fortsetzen(&v, op, tag("2026-12-20"), None).unwrap();
    assert!(!aenderungen(&v, tag("2026-12-20")).unwrap().hinweis);

    schreibe_pruefung(&v, &format!("{op}-OP"), "Neues Blatt", "uebung");
    let a = aenderungen(&v, tag("2026-12-20")).unwrap();
    assert!(a.hinweis);
    let q = a
        .gruende
        .iter()
        .find(|g| g.art == PlanAenderungsArt::NeueQuellen)
        .expect("neue_quellen expected");
    assert!(q.titel.contains("1 neue Quelle"), "got: {}", q.titel);
}
