use chrono::{DateTime, FixedOffset, NaiveDate};
use serde_json::json;

use crate::atomic::write_atomic;
use crate::blatt::{self, TeilStand};
use crate::frontmatter::{self, Document};
use crate::lektion::Schwere;
use crate::plan::{
    self, fortschritt, lektion_stand, posten_stand, pruefe_plan, teilaufgabe_stand, thema_stand,
    wochenende_vorschlag, FachWoche, Hintergrund, Meilenstein, Plan, Posten, PostenStand,
    Streichschritt, Tagesart, Weitere, Woche, WochenStatus, WochenendeEmpfehlung,
};
use crate::{log, pause, slug, Id, Vault};

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn zeit(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn fach(v: &Vault, name: &str) -> Id {
    let id = Id::new();
    let d = v.path("faecher").join(format!("{id}-{}", slug::slug(name)));
    std::fs::create_dir_all(&d).unwrap();
    frontmatter::write(&d.join("fach.md"), &Document::new(id, "fach", name)).unwrap();
    id
}

fn thema(v: &Vault, fach_id: Id, name: &str) -> Id {
    let id = Id::new();
    let d = fach_ordner(v, fach_id).join("themen");
    std::fs::create_dir_all(&d).unwrap();
    let mut doc = Document::new(id, "thema", name);
    doc.set("fach", fach_id.to_string());
    frontmatter::write(&d.join(slug::file_name(&id, name)), &doc).unwrap();
    id
}

fn lektion(v: &Vault, fach_id: Id, thema_id: Option<Id>, name: &str, rolle: Option<&str>) -> Id {
    let id = Id::new();
    let d = fach_ordner(v, fach_id).join("lektionen");
    std::fs::create_dir_all(&d).unwrap();
    let mut doc = Document::new(id, "lektion", name);
    doc.set("fach", fach_id.to_string());
    if let Some(t) = thema_id {
        doc.set("thema", t.to_string());
    }
    if let Some(r) = rolle {
        doc.set("rolle", r);
    }
    frontmatter::write(&d.join(slug::file_name(&id, name)), &doc).unwrap();
    id
}

fn blatt_anlegen(
    v: &Vault,
    fach_id: Id,
    titel: &str,
    abgabe: Option<&str>,
    teile: &[(&str, &str)],
) -> Id {
    let id = Id::new();
    let d = fach_ordner(v, fach_id).join("pruefungen");
    std::fs::create_dir_all(&d).unwrap();
    let mut yaml = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach_id}\nart: uebung\n"
    );
    if let Some(a) = abgabe {
        yaml.push_str(&format!("abgabe: {a}\n"));
    }
    yaml.push_str("teilaufgaben:\n");
    for (nr, zweck) in teile {
        yaml.push_str(&format!("- nr: '{nr}'\n  punkte: 1\n"));
        if !zweck.is_empty() {
            yaml.push_str(&format!("  zweck: {zweck}\n"));
        }
    }
    yaml.push_str("---\n");
    write_atomic(&d.join(slug::file_name(&id, titel)), yaml.as_bytes()).unwrap();
    id
}

fn altpruefung(v: &Vault, fach_id: Id, titel: &str, teile: &[(&str, f64)]) -> Id {
    let id = Id::new();
    let d = fach_ordner(v, fach_id).join("pruefungen");
    std::fs::create_dir_all(&d).unwrap();
    let max: f64 = teile.iter().map(|(_, p)| *p).sum();
    let mut yaml = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach_id}\n\
         art: pruefung\ndauer: 90\nmax: {max}\nunberuehrt: false\nteilaufgaben:\n"
    );
    for (nr, punkte) in teile {
        yaml.push_str(&format!("- nr: '{nr}'\n  punkte: {punkte}\n"));
    }
    yaml.push_str("---\n");
    write_atomic(&d.join(slug::file_name(&id, titel)), yaml.as_bytes()).unwrap();
    id
}

fn fach_ordner(v: &Vault, fach_id: Id) -> std::path::PathBuf {
    let prefix = fach_id.to_string();
    std::fs::read_dir(v.path("faecher"))
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .find(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
        })
        .unwrap()
}

fn log_event(v: &Vault, ordner: &str, mut val: serde_json::Value) {
    let obj = val.as_object_mut().unwrap().clone();
    log::append(&v.path(ordner), "pc", obj).unwrap();
}

fn posten_leer() -> Posten {
    Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: None,
        nr: None,
        datei: None,
        seite: None,
        text: None,
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Weitere::new(),
    }
}

fn posten_text(t: &str) -> Posten {
    Posten {
        text: Some(t.into()),
        ..posten_leer()
    }
}

fn posten_teil(pruefung: Id, nr: &str) -> Posten {
    Posten {
        pruefung: Some(pruefung),
        nr: Some(nr.into()),
        ..posten_leer()
    }
}

fn posten_pruefung(pruefung: Id) -> Posten {
    Posten {
        pruefung: Some(pruefung),
        ..posten_leer()
    }
}

fn posten_thema(thema: Id) -> Posten {
    Posten {
        thema: Some(thema),
        ..posten_leer()
    }
}

fn posten_lektion(lektion: Id) -> Posten {
    Posten {
        lektion: Some(lektion),
        ..posten_leer()
    }
}

fn plan_mit(wochen: Vec<Woche>) -> Plan {
    Plan {
        id: Id::new(),
        titel: "Semesterplan".into(),
        wochen,
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Hintergrund::default(),
        text: String::new(),
    }
}

fn woche(ab: &str, tage: &[(&str, Tagesart)], faecher: Vec<FachWoche>) -> Woche {
    Woche {
        ab: tag(ab),
        titel: None,
        tage: tage.iter().map(|(d, a)| (tag(d), *a)).collect(),
        faecher,
        weitere: Weitere::new(),
    }
}

fn fw(fach_id: Id, lerntage: f64, posten: Vec<Posten>) -> FachWoche {
    FachWoche {
        fach: fach_id,
        lerntage,
        posten,
        weitere: Weitere::new(),
    }
}

/// Testpunkt 6: alone counts full (1.0), with help counts half (0.5), `verstehen` counts full on
/// first pass, and solving a `koennen` task alone only counts full >= 2 days after help.
#[test]
fn soll_gegen_ist_allein_voll_mit_hilfe_halb_und_waechst_sofort() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let blatt = blatt_anlegen(
        &v,
        t3,
        "Blatt 1",
        None,
        &[("1.1", ""), ("1.2", "koennen"), ("1.3", "verstehen")],
    );

    let p1 = posten_teil(blatt, "1.1");
    let p2 = posten_teil(blatt, "1.2");
    let p3 = posten_teil(blatt, "1.3");
    let p4 = posten_text("Skript 1.1 überfliegen");
    let p4_id = p4.id;

    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[
            ("2026-12-07", Tagesart::Ganz),
            ("2026-12-08", Tagesart::Ganz),
        ],
        vec![fw(t3, 2.0, vec![p1, p2, p3, p4])],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    // Initially nothing done.
    let f0 = fortschritt(&v, &plan, tag("2026-12-07")).unwrap();
    assert_eq!(f0.wochen[0].status, WochenStatus::Laeuft);
    assert_eq!(f0.wochen[0].soll_lerntage, 2.0);
    assert_eq!(f0.wochen[0].ist_lerntage, 0.0);
    assert_eq!(f0.wochen[0].offen_lerntage, 2.0);
    assert_eq!(f0.wochen[0].posten_allein, 0);
    assert_eq!(f0.je_fach[0].posten_allein, 0);
    assert_eq!(f0.je_fach[0].posten_gesamt, 4);

    // 1.1 solved alone -> +1.0 posten -> 0.5 lerntage done.
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "1.1",
        TeilStand::Allein,
        zeit("2026-12-07T10:00:00+01:00"),
    )
    .unwrap();
    let f1 = fortschritt(&v, &plan, tag("2026-12-07")).unwrap();
    assert_eq!(f1.wochen[0].faecher[0].posten[0].stand, PostenStand::Allein);
    assert_eq!(f1.wochen[0].posten_ist, 1.0);
    assert_eq!(f1.wochen[0].ist_lerntage, 0.5);
    assert_eq!(f1.wochen[0].offen_lerntage, 1.5);
    assert_eq!(f1.je_fach[0].posten_allein, 1);

    // 1.2 solved with help -> +0.5 posten -> 0.75 lerntage done.
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "1.2",
        TeilStand::Hilfe,
        zeit("2026-12-07T11:00:00+01:00"),
    )
    .unwrap();
    let f2 = fortschritt(&v, &plan, tag("2026-12-07")).unwrap();
    assert_eq!(
        f2.wochen[0].faecher[0].posten[1].stand,
        PostenStand::MitHilfe
    );
    assert_eq!(f2.wochen[0].posten_ist, 1.5);
    assert_eq!(f2.wochen[0].ist_lerntage, 0.75);
    assert_eq!(f2.wochen[0].posten_mit_hilfe, 1);

    // 1.3 (`zweck: verstehen`) with help -> counts as full (done after one pass).
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "1.3",
        TeilStand::Hilfe,
        zeit("2026-12-07T12:00:00+01:00"),
    )
    .unwrap();
    // Free text ticked off by hand -> full.
    plan::posten_abhaken(&v, plan.id, p4_id).unwrap();
    let f3 = fortschritt(&v, &plan, tag("2026-12-07")).unwrap();
    assert_eq!(f3.wochen[0].faecher[0].posten[2].stand, PostenStand::Allein);
    assert_eq!(f3.wochen[0].faecher[0].posten[3].stand, PostenStand::Allein);
    assert!(f3.wochen[0].faecher[0].posten[3].abgehakt);
    assert_eq!(f3.wochen[0].posten_ist, 3.5);
    assert_eq!(f3.wochen[0].ist_lerntage, 1.75);
    assert!(!f3.wochen[0].faecher[0].fertig);

    // 1.2 solved alone only 1 day after help -> still MitHilfe (needs >= 2 days).
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "1.2",
        TeilStand::Allein,
        zeit("2026-12-08T10:00:00+01:00"),
    )
    .unwrap();
    let f4 = fortschritt(&v, &plan, tag("2026-12-08")).unwrap();
    assert_eq!(
        f4.wochen[0].faecher[0].posten[1].stand,
        PostenStand::MitHilfe
    );

    // 1.2 solved alone 2 days after help -> now Allein, week is Geschafft!
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "1.2",
        TeilStand::Allein,
        zeit("2026-12-09T10:00:00+01:00"),
    )
    .unwrap();
    let f5 = fortschritt(&v, &plan, tag("2026-12-09")).unwrap();
    assert_eq!(f5.wochen[0].faecher[0].posten[1].stand, PostenStand::Allein);
    assert!(f5.wochen[0].faecher[0].fertig);
    assert_eq!(f5.wochen[0].status, WochenStatus::Geschafft);
    assert_eq!(f5.wochen[0].ist_lerntage, 2.0);
    assert_eq!(f5.wochen[0].offen_lerntage, 0.0);
    assert_eq!(f5.je_fach[0].posten_allein, 4);
    assert_eq!(f5.je_fach[0].anteil_allein, 1.0);
}

#[test]
fn thema_lektion_whiteboard_und_probepruefung_belege() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let th_wb = thema(&v, t3, "Kommutatoren");
    let th_stufe = thema(&v, t3, "Spin");
    let lek_pfad = lektion(&v, t3, None, "Einführung", None);
    let lek_aufg = lektion(&v, t3, None, "Übung 1", Some("uebung"));
    let blatt = blatt_anlegen(&v, t3, "Blatt 2", None, &[("1", ""), ("2", "")]);
    let exam = altpruefung(&v, t3, "Prüfung 2025", &[("1", 10.0), ("2", 10.0)]);

    // Whiteboard: approach with help + teilaufgabe hilfe:0 -> MitHilfe.
    let wb_plan = Id::new().to_string();
    log_event(
        &v,
        "sitzungen",
        json!({"art": "wb_plan", "brett": "B1", "plan": wb_plan, "thema": th_wb.to_string(), "t": "2026-12-07T10:00:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "wb_ansatz", "brett": "B1", "plan": wb_plan, "schritt": 0, "urteil": "nach_hilfe", "hilfe": 1, "t": "2026-12-07T10:05:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "wb_teilaufgabe", "brett": "B1", "plan": wb_plan, "schritt": 0, "hilfe": 0, "t": "2026-12-07T10:10:00+01:00"}),
    );
    assert_eq!(thema_stand(&v, th_wb).unwrap(), PostenStand::MitHilfe);

    // Next step solved completely alone -> Allein.
    log_event(
        &v,
        "sitzungen",
        json!({"art": "wb_ansatz", "brett": "B1", "plan": wb_plan, "schritt": 1, "urteil": "allein", "hilfe": 0, "t": "2026-12-07T10:20:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "wb_teilaufgabe", "brett": "B1", "plan": wb_plan, "schritt": 1, "hilfe": 0, "t": "2026-12-07T10:25:00+01:00"}),
    );
    assert_eq!(thema_stand(&v, th_wb).unwrap(), PostenStand::Allein);

    // Topic stage H -> MitHilfe, then A -> Allein.
    log_event(
        &v,
        "fortschritt",
        json!({"art": "stufe", "objekt": th_stufe.to_string(), "stufe": "H", "grund": "test", "t": "2026-12-07T11:00:00+01:00"}),
    );
    assert_eq!(thema_stand(&v, th_stufe).unwrap(), PostenStand::MitHilfe);
    log_event(
        &v,
        "fortschritt",
        json!({"art": "stufe", "objekt": th_stufe.to_string(), "stufe": "A", "grund": "test", "t": "2026-12-08T11:00:00+01:00"}),
    );
    assert_eq!(thema_stand(&v, th_stufe).unwrap(), PostenStand::Allein);

    // Learning path (`verstehen`) finished -> Allein.
    let s_id = Id::new().to_string();
    log_event(
        &v,
        "sitzungen",
        json!({"art": "start", "modus": "lern", "sitzung": s_id, "lektion": lek_pfad.to_string(), "t": "2026-12-07T12:00:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "ende", "sitzung": s_id, "grund": "fertig", "t": "2026-12-07T12:20:00+01:00"}),
    );
    assert_eq!(lektion_stand(&v, lek_pfad).unwrap(), PostenStand::Allein);

    // Task lesson (`koennen`): stage H -> MitHilfe, A? -> Allein.
    log_event(
        &v,
        "fortschritt",
        json!({"art": "stufe", "objekt": lek_aufg.to_string(), "stufe": "H", "grund": "test", "t": "2026-12-07T13:00:00+01:00"}),
    );
    assert_eq!(lektion_stand(&v, lek_aufg).unwrap(), PostenStand::MitHilfe);
    log_event(
        &v,
        "fortschritt",
        json!({"art": "stufe", "objekt": lek_aufg.to_string(), "stufe": "A?", "grund": "test", "t": "2026-12-08T13:00:00+01:00"}),
    );
    assert_eq!(lektion_stand(&v, lek_aufg).unwrap(), PostenStand::Allein);

    // Whole sheet: 1 of 2 parts alone -> MitHilfe; both alone -> Allein.
    let p_blatt = posten_pruefung(blatt);
    assert_eq!(posten_stand(&v, &p_blatt).unwrap(), PostenStand::Offen);
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "1",
        TeilStand::Allein,
        zeit("2026-12-07T14:00:00+01:00"),
    )
    .unwrap();
    assert_eq!(posten_stand(&v, &p_blatt).unwrap(), PostenStand::MitHilfe);
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "2",
        TeilStand::Allein,
        zeit("2026-12-07T14:10:00+01:00"),
    )
    .unwrap();
    assert_eq!(posten_stand(&v, &p_blatt).unwrap(), PostenStand::Allein);

    // Mock exam handed in + corrected: whole exam -> Allein; part 1 (8/10) -> Allein; part 2 (3/10) -> MitHilfe.
    let probe = Id::new();
    log_event(
        &v,
        "sitzungen",
        json!({"art": "probe_start", "probe": probe.to_string(), "pruefung": exam.to_string(), "limit_min": 90, "t": "2026-12-07T15:00:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "probe_abgabe", "probe": probe.to_string(), "t": "2026-12-07T16:20:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "probe_korrektur", "probe": probe.to_string(), "nr": "1", "punkte": 8.0, "t": "2026-12-07T16:30:00+01:00"}),
    );
    log_event(
        &v,
        "sitzungen",
        json!({"art": "probe_korrektur", "probe": probe.to_string(), "nr": "2", "punkte": 3.0, "t": "2026-12-07T16:31:00+01:00"}),
    );
    assert_eq!(
        posten_stand(&v, &posten_pruefung(exam)).unwrap(),
        PostenStand::Allein
    );
    assert_eq!(
        teilaufgabe_stand(&v, exam, "1").unwrap(),
        PostenStand::Allein
    );
    assert_eq!(
        teilaufgabe_stand(&v, exam, "2").unwrap(),
        PostenStand::MitHilfe
    );
    // Also verify posten_lektion and posten_thema via posten_stand.
    assert_eq!(
        posten_stand(&v, &posten_lektion(lek_aufg)).unwrap(),
        PostenStand::Allein
    );
    assert_eq!(
        posten_stand(&v, &posten_thema(th_wb)).unwrap(),
        PostenStand::Allein
    );
}

#[test]
fn pausiertes_fach_faellt_aus_soll_und_kommt_beim_fortsetzen_zurueck() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let e4 = fach(&v, "E4");

    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[
            ("2026-12-07", Tagesart::Ganz),
            ("2026-12-08", Tagesart::Ganz),
        ],
        vec![
            fw(t3, 1.0, vec![posten_text("T3 Aufgabe")]),
            fw(e4, 1.0, vec![posten_text("E4 Aufgabe")]),
        ],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    pause::pausieren(&v, e4, tag("2026-12-01"), None).unwrap();
    let f = fortschritt(&v, &plan, tag("2026-12-07")).unwrap();
    assert_eq!(f.pausierte_faecher, vec![e4]);
    assert_eq!(f.wochen[0].faecher.len(), 1);
    assert_eq!(f.wochen[0].faecher[0].fach, t3);
    assert_eq!(f.wochen[0].soll_lerntage, 1.0);
    assert_eq!(f.soll_lerntage, 1.0);
    assert_eq!(f.posten_gesamt, 1);
    assert_eq!(f.je_fach.len(), 1);
    assert_eq!(f.je_fach[0].fach, t3);

    // Resumed on Dec 15 -> back in Soll/Ist.
    pause::fortsetzen(&v, e4, tag("2026-12-15"), None).unwrap();
    let f2 = fortschritt(&v, &plan, tag("2026-12-15")).unwrap();
    assert!(f2.pausierte_faecher.is_empty());
    assert_eq!(f2.wochen[0].faecher.len(), 2);
    assert_eq!(f2.soll_lerntage, 2.0);
    assert_eq!(f2.je_fach.len(), 2);
}

/// Testpunkt 14: on the last learning day of a week with remaining work, propose moving to next
/// week (when it has buffer) or dropping by `streichen` order (when next week is full). Nothing is
/// written or dropped without the learner's click.
#[test]
fn wochenende_vorschlag_verschieben_streichen_und_pausiert() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let t4 = fach(&v, "T4");
    let e4 = fach(&v, "E4");

    let p_t3_done = posten_text("T3 fertig");
    let p_t4_offen = posten_text("T4 Energiefluktuationen");
    let p_e4_offen = posten_text("E4 pausiert");
    let p_t3_w2 = posten_text("T3 Woche 2");
    let p_t4_streich = posten_text("T4 Stufe 3");

    let p_t3_done_id = p_t3_done.id;
    let p_t4_offen_id = p_t4_offen.id;
    let p_t4_streich_id = p_t4_streich.id;

    let mut plan = plan_mit(vec![
        woche(
            "2026-12-07",
            &[
                ("2026-12-09", Tagesart::Ganz),
                ("2026-12-12", Tagesart::Halb),
            ],
            vec![
                fw(t3, 1.0, vec![p_t3_done]),
                fw(t4, 0.5, vec![p_t4_offen]),
                fw(e4, 0.5, vec![p_e4_offen]),
            ],
        ),
        woche(
            "2026-12-14",
            &[
                ("2026-12-14", Tagesart::Ganz),
                ("2026-12-15", Tagesart::Ganz),
            ],
            vec![fw(t3, 1.0, vec![p_t3_w2])],
        ),
        woche(
            "2026-12-21",
            &[("2026-12-21", Tagesart::Ganz)],
            vec![fw(t4, 1.0, vec![p_t4_streich])],
        ),
    ]);
    plan.streichen = vec![
        Streichschritt {
            text: "T4 Stufe 3".into(),
            posten: vec![p_t4_streich_id],
            weitere: Weitere::new(),
        },
        Streichschritt {
            text: "T3 B-Teile".into(),
            posten: Vec::new(),
            weitere: Weitere::new(),
        },
    ];
    plan::schreiben(&v, &plan, None).unwrap();
    plan::posten_abhaken(&v, plan.id, p_t3_done_id).unwrap();
    pause::pausieren(&v, e4, tag("2026-12-01"), None).unwrap();

    // Before last learning day (Saturday Dec 12): no weekend proposal yet.
    assert!(wochenende_vorschlag(&v, &plan, tag("2026-12-10"))
        .unwrap()
        .is_none());

    // On Saturday Dec 12: next week has 1.0 day buffer (>= 0.5 rest) -> recommend Verschieben.
    // Paused E4 is NOT in the rest!
    let vor = wochenende_vorschlag(&v, &plan, tag("2026-12-12"))
        .unwrap()
        .expect("weekend proposal expected on last learning day");
    assert_eq!(vor.letzter_lerntag, tag("2026-12-12"));
    assert_eq!(vor.rest_lerntage, 0.5);
    assert_eq!(vor.faecher.len(), 1);
    assert_eq!(vor.faecher[0].fach, t4);
    assert_eq!(vor.empfehlung, WochenendeEmpfehlung::Verschieben);
    let versch = vor.verschieben.as_ref().unwrap();
    assert_eq!(versch.nach_woche, tag("2026-12-14"));
    assert!(!versch.naechste_woche_ueberbucht);
    assert!(versch.nachher.wochen[1]
        .faecher
        .iter()
        .any(|f| f.fach == t4 && f.posten.iter().any(|p| p.id == p_t4_offen_id)));
    // Generated candidate plan must pass full validation with 0 errors.
    assert!(pruefe_plan(Some(&v), &versch.nachher)
        .iter()
        .all(|b| b.schwere != Schwere::Fehler));
    // Nothing on disk was changed!
    assert_eq!(plan::lesen(&v, plan.id).unwrap(), Some(plan.clone()));

    // Now make next week full (2.0 planned of 2.0 available) -> recommend Streichen!
    plan.wochen[1].faecher[0].lerntage = 2.0;
    plan::schreiben(&v, &plan, None).unwrap();
    let vor_voll = wochenende_vorschlag(&v, &plan, tag("2026-12-12"))
        .unwrap()
        .unwrap();
    assert_eq!(vor_voll.empfehlung, WochenendeEmpfehlung::Streichen);
    assert!(
        vor_voll
            .verschieben
            .as_ref()
            .unwrap()
            .naechste_woche_ueberbucht
    );
    let str_opt = vor_voll.streichen.as_ref().unwrap();
    assert_eq!(str_opt.gestrichene_posten, vec![p_t4_streich_id]);
    assert_eq!(str_opt.hinweise, vec!["T3 B-Teile".to_string()]);
    let str_plan = str_opt.nachher.as_ref().unwrap();
    assert!(!str_plan.posten().any(|p| p.id == p_t4_streich_id));
    assert!(pruefe_plan(Some(&v), str_plan)
        .iter()
        .all(|b| b.schwere != Schwere::Fehler));
    // Disk still untouched.
    assert_eq!(plan::lesen(&v, plan.id).unwrap(), Some(plan.clone()));

    // If T4 is also ticked off, only paused E4 remains -> no rest -> None!
    plan::posten_abhaken(&v, plan.id, p_t4_offen_id).unwrap();
    assert!(wochenende_vorschlag(&v, &plan, tag("2026-12-12"))
        .unwrap()
        .is_none());
}

#[test]
fn streichen_zaehlt_ungerundet_und_streicht_nicht_mehr_als_noetig() {
    let (_d, v) = vault();
    let t4 = fach(&v, "T4");

    // Case 1: 0.5 days rest, next week is full with 1.0 day across 8 posten (each 1/8 day < 0.25).
    // Old rounding per posten gave 0 for 1/8..1/5 and dropped 5 posten (or both 4-posten steps);
    // unrounded counting drops exactly 4 posten (= 0.5 days) and rounds the remaining quota to 0.5.
    let p_rest = posten_text("Woche 1 Rest");
    let w2_posten: Vec<Posten> = (1..=8)
        .map(|i| posten_text(&format!("T4 Posten {i}")))
        .collect();
    let w2_ids: Vec<Id> = w2_posten.iter().map(|p| p.id).collect();
    let mut plan = plan_mit(vec![
        woche(
            "2026-12-07",
            &[("2026-12-12", Tagesart::Halb)],
            vec![fw(t4, 0.5, vec![p_rest])],
        ),
        woche(
            "2026-12-14",
            &[("2026-12-14", Tagesart::Ganz)],
            vec![fw(t4, 1.0, w2_posten)],
        ),
    ]);
    plan.streichen = w2_ids
        .iter()
        .enumerate()
        .map(|(i, &id)| Streichschritt {
            text: format!("Schritt {}", i + 1),
            posten: vec![id],
            weitere: Weitere::new(),
        })
        .collect();
    plan::schreiben(&v, &plan, None).unwrap();

    let vor = wochenende_vorschlag(&v, &plan, tag("2026-12-12"))
        .unwrap()
        .unwrap();
    assert_eq!(vor.empfehlung, WochenendeEmpfehlung::Streichen);
    let opt = vor.streichen.as_ref().unwrap();
    assert_eq!(opt.gestrichene_posten, w2_ids[..4]);
    let nachher = opt.nachher.as_ref().unwrap();
    assert!(pruefe_plan(Some(&v), nachher)
        .iter()
        .all(|b| b.schwere != Schwere::Fehler));
    // Next week keeps 4 posten (0.5d) + moved rest (0.5d) = 1.0d (fits without overbooking).
    assert_eq!(nachher.wochen[1].faecher[0].lerntage, 1.0);

    // Case 2: 1/6 day rest (5 of 6 posten done in a 1-day subject) and next week has 6 posten for
    // 1.0 day -> 1 dropped posten already covers the 1/6 day rest (never 3).
    let w1_posten: Vec<Posten> = (1..=6)
        .map(|i| posten_text(&format!("W1 Posten {i}")))
        .collect();
    let w1_done: Vec<Id> = w1_posten[..5].iter().map(|p| p.id).collect();
    let w2_sechs: Vec<Posten> = (1..=6)
        .map(|i| posten_text(&format!("W2 Posten {i}")))
        .collect();
    let w2_sechs_ids: Vec<Id> = w2_sechs.iter().map(|p| p.id).collect();
    let mut plan2 = plan_mit(vec![
        woche(
            "2026-12-07",
            &[("2026-12-12", Tagesart::Ganz)],
            vec![fw(t4, 1.0, w1_posten)],
        ),
        woche(
            "2026-12-14",
            &[("2026-12-14", Tagesart::Ganz)],
            vec![fw(t4, 1.0, w2_sechs)],
        ),
    ]);
    plan2.streichen = w2_sechs_ids
        .iter()
        .enumerate()
        .map(|(i, &id)| Streichschritt {
            text: format!("Klein {}", i + 1),
            posten: vec![id],
            weitere: Weitere::new(),
        })
        .collect();
    plan::schreiben(&v, &plan2, None).unwrap();
    for id in w1_done {
        plan::posten_abhaken(&v, plan2.id, id).unwrap();
    }
    let vor2 = wochenende_vorschlag(&v, &plan2, tag("2026-12-12"))
        .unwrap()
        .unwrap();
    let opt2 = vor2.streichen.as_ref().unwrap();
    assert_eq!(opt2.gestrichene_posten, vec![w2_sechs_ids[0]]);
    assert!(pruefe_plan(Some(&v), opt2.nachher.as_ref().unwrap())
        .iter()
        .all(|b| b.schwere != Schwere::Fehler));
}

#[test]
fn meilenstein_und_testvault_v0820_funktioniert() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let p1 = posten_text("Kapitel 1");
    let p1_id = p1.id;
    let mut plan = plan_mit(vec![woche(
        "2026-12-07",
        &[("2026-12-07", Tagesart::Ganz)],
        vec![fw(t3, 1.0, vec![p1])],
    )]);
    plan.meilensteine.push(Meilenstein {
        tag: tag("2026-12-23"),
        titel: "Check".into(),
        bedingung: Some("Kapitel 1 durch".into()),
        weitere: Weitere::new(),
    });
    plan::schreiben(&v, &plan, None).unwrap();

    let f0 = fortschritt(&v, &plan, tag("2026-12-10")).unwrap();
    assert_eq!(f0.meilensteine.len(), 1);
    assert_eq!(f0.meilensteine[0].tage_bis, 13);
    assert!(!f0.meilensteine[0].erfuellt);

    plan::posten_abhaken(&v, plan.id, p1_id).unwrap();
    let f1 = fortschritt(&v, &plan, tag("2026-12-10")).unwrap();
    assert!(f1.meilensteine[0].erfuellt);

    // Full 0.8.20 test vault smoke check.
    let tmp2 = tempfile::tempdir().unwrap();
    let vorlage =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    let jetzt = zeit("2026-12-11T10:00:00+01:00");
    let v2 = crate::testvault::erzeuge(&vorlage, &tmp2.path().join("tv"), jetzt).unwrap();
    let p = plan::gilt_am(&v2, jetzt.date_naive()).unwrap().unwrap();
    let fp = fortschritt(&v2, &p, jetzt.date_naive()).unwrap();
    assert_eq!(fp.wochen.len(), 8);
    // Week 0 has QM 1.1 (allein), free posten (abgehakt), QM 1.2 (hilfe) and SP 1 (allein), SP 2 (offen).
    assert_eq!(fp.wochen[0].posten_allein, 3);
    assert_eq!(fp.wochen[0].posten_mit_hilfe, 1);
    assert_eq!(fp.wochen[0].posten_offen, 1);
    assert_eq!(fp.wochen[0].posten_ist, 3.5);
    // Base testvault has a sheet due in 2 days and QM Blatt 1 is due in 4 days -> both appear as
    // Rule 1 (`FristNah`), with the earlier deadline first; paused EX never appears.
    let tv = plan::tagesvorschlag(&v2, Some(&p), jetzt.date_naive()).unwrap();
    assert!(!tv.punkte.is_empty());
    assert_eq!(tv.punkte[0].grund, plan::VorschlagGrund::FristNah);
    assert!(tv
        .punkte
        .iter()
        .any(|x| x.grund == plan::VorschlagGrund::FristNah && x.titel.contains("QM Blatt 1")));
    assert!(tv
        .punkte
        .iter()
        .all(|x| !x.titel.contains("Experimentalphysik")));
}

#[test]
fn wochenende_verschieben_bleibt_gueltig_wenn_posten_ein_datum_hat() {
    let (_d, v) = vault();
    let t4 = fach(&v, "T4");
    let mut p_datiert = posten_text("T4 Aufgabe mit Tag");
    p_datiert.tag = Some(tag("2026-12-09"));
    let pid = p_datiert.id;

    let plan = plan_mit(vec![
        woche(
            "2026-12-07",
            &[
                ("2026-12-09", Tagesart::Ganz),
                ("2026-12-12", Tagesart::Halb),
            ],
            vec![fw(t4, 0.5, vec![p_datiert])],
        ),
        woche("2026-12-14", &[("2026-12-14", Tagesart::Ganz)], Vec::new()),
    ]);
    plan::schreiben(&v, &plan, None).unwrap();

    let vor = wochenende_vorschlag(&v, &plan, tag("2026-12-12"))
        .unwrap()
        .unwrap();
    let nachher = &vor.verschieben.as_ref().unwrap().nachher;
    assert!(pruefe_plan(Some(&v), nachher)
        .iter()
        .all(|b| b.schwere != Schwere::Fehler));
    let verschoben = nachher.posten().find(|p| p.id == pid).unwrap();
    assert_eq!(verschoben.tag, None);
    plan::schreiben(&v, nachher, None).unwrap();
}
