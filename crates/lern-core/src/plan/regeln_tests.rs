use chrono::{DateTime, FixedOffset, NaiveDate};

use crate::atomic::write_atomic;
use crate::blatt::{self, TeilStand};
use crate::frontmatter::{self, Document};
use crate::plan::{
    self, naechster_schritt, tagesvorschlag, weiter, FachWoche, Hintergrund, Plan, Posten,
    Tagesart, VorschlagGrund, VorschlagZiel, Weitere, Woche,
};
use crate::{pause, slug, todo, Id, Vault};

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

fn posten_text(t: &str) -> Posten {
    Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: None,
        nr: None,
        datei: None,
        seite: None,
        text: Some(t.into()),
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Weitere::new(),
    }
}

fn posten_teil(pruefung: Id, nr: &str) -> Posten {
    Posten {
        pruefung: Some(pruefung),
        nr: Some(nr.into()),
        ..posten_text("")
    }
}

fn posten_datei(datei: Id, seite: u32, text: &str) -> Posten {
    Posten {
        datei: Some(datei),
        seite: Some(seite),
        ..posten_text(text)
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

/// Testpunkt 16: near deadlines come first in tomorrow's suggestion (e.g. sheet due Tuesday when
/// planning Saturday), before regular week posten; distant deadlines do not jump ahead.
#[test]
fn frist_nah_kommt_zuerst_im_tagesvorschlag_und_bei_weiter() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let optik = fach(&v, "Optik");

    // Optik Blatt 9 due Tuesday Dec 15 (3 days from Saturday Dec 12), 2 of 4 parts done.
    let blatt9 = blatt_anlegen(
        &v,
        optik,
        "Blatt 9",
        Some("2026-12-15"),
        &[("1", ""), ("2", ""), ("3", ""), ("4", "")],
    );
    blatt::stand_setzen(
        &v,
        &blatt9.to_string(),
        "1",
        TeilStand::Allein,
        zeit("2026-12-10T10:00:00+01:00"),
    )
    .unwrap();
    blatt::stand_setzen(
        &v,
        &blatt9.to_string(),
        "2",
        TeilStand::Allein,
        zeit("2026-12-10T11:00:00+01:00"),
    )
    .unwrap();
    // Distant sheet due Dec 28 -> must NOT jump ahead.
    let _blatt10 = blatt_anlegen(&v, optik, "Blatt 10", Some("2026-12-28"), &[("1", "")]);
    // To-do deadline due Monday Dec 14 (2 days from Saturday Dec 12).
    let vortrag = todo::frist_anlegen(&v, "WSP-Vortrag", Some(tag("2026-12-14")), None, false)
        .unwrap()
        .id;

    let p_t3 = posten_text("T3 Blatt 4 · 4.2");
    let p_t3_id = p_t3.id;
    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[
            ("2026-12-11", Tagesart::Ganz),
            ("2026-12-12", Tagesart::Halb),
        ],
        vec![fw(t3, 1.5, vec![p_t3])],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    // Planning for Saturday Dec 12 (Halb -> 2 items): Monday's to-do first, then Tuesday's sheet!
    let tv = tagesvorschlag(&v, Some(&plan), tag("2026-12-12")).unwrap();
    assert_eq!(tv.tagesart, Some(Tagesart::Halb));
    assert_eq!(tv.punkte.len(), 2);
    assert_eq!(tv.punkte[0].grund, VorschlagGrund::FristNah);
    assert_eq!(tv.punkte[0].punkt_id, vortrag);
    assert_eq!(tv.punkte[1].grund, VorschlagGrund::FristNah);
    assert_eq!(tv.punkte[1].punkt_id, blatt9);
    // Sheet target points directly to its first open part ("3").
    assert!(matches!(
        &tv.punkte[1].ziel,
        VorschlagZiel::Blatt { pruefung, nr, .. } if *pruefung == blatt9 && nr.as_deref() == Some("3")
    ));
    // "Weiter" skips the to-do (it opens nothing) and takes the sheet.
    let w = weiter(&v, Some(&plan), tag("2026-12-12"), &[])
        .unwrap()
        .unwrap();
    assert_eq!(w.punkt_id, blatt9);

    // Tick off Monday's to-do -> Tuesday's sheet is #1, T3 week posten is #2.
    todo::abhaken(&v, vortrag).unwrap();
    let tv2 = tagesvorschlag(&v, Some(&plan), tag("2026-12-12")).unwrap();
    assert_eq!(tv2.ids(), vec![blatt9, p_t3_id]);
    assert_eq!(tv2.punkte[0].grund, VorschlagGrund::FristNah);
    assert_eq!(tv2.punkte[1].grund, VorschlagGrund::WochePosten);
}

#[test]
fn mit_hilfe_kommt_erst_nach_zwei_tagen_wieder_und_vor_woche_posten() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let blatt = blatt_anlegen(
        &v,
        t3,
        "Blatt 2",
        None,
        &[("2.1", "koennen"), ("2.2", "verstehen"), ("2.3", "koennen")],
    );
    let p_woche = posten_text("T3 neues Thema");
    let p_woche_id = p_woche.id;
    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[
            ("2026-12-08", Tagesart::Ganz),
            ("2026-12-09", Tagesart::Ganz),
            ("2026-12-10", Tagesart::Ganz),
        ],
        vec![fw(t3, 2.0, vec![p_woche])],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    // Solved 2.1 (`koennen`) and 2.2 (`verstehen`) with help on Dec 8.
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "2.1",
        TeilStand::Hilfe,
        zeit("2026-12-08T10:00:00+01:00"),
    )
    .unwrap();
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "2.2",
        TeilStand::Hilfe,
        zeit("2026-12-08T10:05:00+01:00"),
    )
    .unwrap();

    // Dec 9 (only 1 day later): NOT due again yet -> Rule 3 picks week posten.
    let n1 = naechster_schritt(&v, Some(&plan), tag("2026-12-09"))
        .unwrap()
        .unwrap();
    assert_eq!(n1.grund, VorschlagGrund::WochePosten);
    assert_eq!(n1.punkt_id, p_woche_id);

    // Dec 10 (2 days later): 2.1 IS due again -> Rule 2 before Rule 3!
    // 2.2 (`verstehen`) does NOT come back.
    let tv = tagesvorschlag(&v, Some(&plan), tag("2026-12-10")).unwrap();
    assert_eq!(tv.punkte[0].grund, VorschlagGrund::MitHilfeOffen);
    assert!(matches!(
        &tv.punkte[0].ziel,
        VorschlagZiel::Blatt { pruefung, nr, .. } if *pruefung == blatt && nr.as_deref() == Some("2.1")
    ));
    assert_eq!(tv.punkte[1].grund, VorschlagGrund::WochePosten);
    assert_eq!(tv.punkte[1].punkt_id, p_woche_id);
    assert_eq!(tv.punkte.len(), 2);

    // Solved 2.1 alone on Dec 10 -> no longer in Rule 2.
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "2.1",
        TeilStand::Allein,
        zeit("2026-12-10T15:00:00+01:00"),
    )
    .unwrap();
    let n2 = naechster_schritt(&v, Some(&plan), tag("2026-12-10"))
        .unwrap()
        .unwrap();
    assert_eq!(n2.grund, VorschlagGrund::WochePosten);
    assert_eq!(n2.punkt_id, p_woche_id);
}

#[test]
fn groesster_rest_zuerst_und_naechste_woche_wenn_fertig() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let t4 = fach(&v, "T4");

    let p_t4 = posten_text("T4 klein");
    let p_t3_1 = posten_text("T3 eins");
    let p_t3_2 = posten_text("T3 zwei");
    let p_next = posten_text("Woche 2 Start");

    let (id_t4, id_t3_1, id_t3_2, id_next) = (p_t4.id, p_t3_1.id, p_t3_2.id, p_next.id);
    let plan = plan_mit(vec![
        woche(
            "2026-12-07",
            &[("2026-12-07", Tagesart::Ganz)],
            // T4 listed first with 0.5 days; T3 second with 1.5 days -> T3 must win!
            vec![fw(t4, 0.5, vec![p_t4]), fw(t3, 1.5, vec![p_t3_1, p_t3_2])],
        ),
        woche(
            "2026-12-14",
            &[("2026-12-14", Tagesart::Ganz)],
            vec![fw(t3, 1.0, vec![p_next])],
        ),
    ]);
    plan::schreiben(&v, &plan, None).unwrap();

    // Pick 1: T3 (1.5 > 0.5) -> p_t3_1 (T3 remaining becomes 0.75).
    // Pick 2: T3 (0.75 > 0.5) -> p_t3_2 (T3 remaining becomes 0.0).
    // Pick 3: T4 (0.5 > 0.0) -> p_t4.
    let tv = tagesvorschlag(&v, Some(&plan), tag("2026-12-07")).unwrap();
    assert_eq!(tv.ids(), vec![id_t3_1, id_t3_2, id_t4]);
    assert!(tv
        .punkte
        .iter()
        .all(|p| p.grund == VorschlagGrund::WochePosten));

    // Finish all posten of week 1 -> Rule 4 picks first posten of week 2!
    for id in [id_t4, id_t3_1, id_t3_2] {
        plan::posten_abhaken(&v, plan.id, id).unwrap();
    }
    let next = naechster_schritt(&v, Some(&plan), tag("2026-12-07"))
        .unwrap()
        .unwrap();
    assert_eq!(next.grund, VorschlagGrund::NaechsteWoche);
    assert_eq!(next.punkt_id, id_next);
}

#[test]
fn weiter_bevorzugt_dein_tag_und_pausiertes_fach_faellt_aus_vorschlag() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let e4 = fach(&v, "E4");

    // E4 has an urgent deadline, a help task due again, AND a big rest in the plan.
    let e4_blatt = blatt_anlegen(&v, e4, "E4 Blatt", Some("2026-12-11"), &[("1", "")]);
    blatt::stand_setzen(
        &v,
        &e4_blatt.to_string(),
        "1",
        TeilStand::Hilfe,
        zeit("2026-12-08T10:00:00+01:00"),
    )
    .unwrap();
    let p_e4 = posten_teil(e4_blatt, "1");
    let p_t3_done = posten_text("T3 erledigt");
    let p_t3_open = posten_text("T3 offen");
    let (id_e4, id_done, id_open) = (p_e4.id, p_t3_done.id, p_t3_open.id);

    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[("2026-12-10", Tagesart::Ganz)],
        vec![
            fw(e4, 2.0, vec![p_e4]),
            fw(t3, 1.0, vec![p_t3_done, p_t3_open]),
        ],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();
    plan::posten_abhaken(&v, plan.id, id_done).unwrap();
    pause::pausieren(&v, e4, tag("2026-12-01"), None).unwrap();

    // Paused E4 must not appear in tagesvorschlag, naechster_schritt, or weiter (even if in dein_tag).
    let tv = tagesvorschlag(&v, Some(&plan), tag("2026-12-10")).unwrap();
    assert_eq!(tv.ids(), vec![id_open]);

    let w = weiter(
        &v,
        Some(&plan),
        tag("2026-12-10"),
        &[id_done, id_e4, id_open],
    )
    .unwrap()
    .unwrap();
    assert_eq!(w.grund, VorschlagGrund::DeinTag);
    assert_eq!(w.punkt_id, id_open);

    // If dein_tag only has done/paused items, weiter falls back to the 4 rules.
    let w2 = weiter(&v, Some(&plan), tag("2026-12-10"), &[id_done, id_e4])
        .unwrap()
        .unwrap();
    assert_eq!(w2.grund, VorschlagGrund::WochePosten);
    assert_eq!(w2.punkt_id, id_open);

    // Resume E4 -> E4's urgent deadline is back at #1!
    pause::fortsetzen(&v, e4, tag("2026-12-10"), None).unwrap();
    let tv_resumed = tagesvorschlag(&v, Some(&plan), tag("2026-12-10")).unwrap();
    assert_eq!(tv_resumed.punkte[0].grund, VorschlagGrund::FristNah);
    assert_eq!(tv_resumed.punkte[0].punkt_id, e4_blatt);
}

#[test]
fn tagesart_frei_reise_und_ohne_plan() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let p_schwer = posten_text("Schwere Aufgabe");
    let p_lesen = posten_datei(Id::new(), 12, "Skript im Zug lesen");
    let id_lesen = p_lesen.id;
    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[
            ("2026-12-07", Tagesart::Frei),
            ("2026-12-08", Tagesart::Reise),
        ],
        vec![fw(t3, 1.0, vec![p_schwer, p_lesen])],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    // Free day: 0 plan posten suggested.
    let frei = tagesvorschlag(&v, Some(&plan), tag("2026-12-07")).unwrap();
    assert_eq!(frei.tagesart, Some(Tagesart::Frei));
    assert!(frei.punkte.is_empty());

    // Travel day: 1 item, preferring light `datei` reading posten.
    let reise = tagesvorschlag(&v, Some(&plan), tag("2026-12-08")).unwrap();
    assert_eq!(reise.tagesart, Some(Tagesart::Reise));
    assert_eq!(reise.ids(), vec![id_lesen]);

    // Without a plan, Rule 1 (deadlines) still works.
    let frist = todo::frist_anlegen(&v, "Anmelden", Some(tag("2026-12-09")), Some(t3), false)
        .unwrap()
        .id;
    let ohne = tagesvorschlag(&v, None, tag("2026-12-07")).unwrap();
    assert_eq!(ohne.ids(), vec![frist]);
}

#[test]
fn regel_4_greift_nicht_solange_woche_noch_offen_ist() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let e4 = fach(&v, "E4");

    let p_done = posten_text("T3 erledigt");
    let p_open = posten_text("T3 offen");
    let p_paused = posten_text("E4 pausiert");
    let p_next = posten_text("Woche 2 Start");
    let (id_done, id_open, id_next) = (p_done.id, p_open.id, p_next.id);

    let plan = plan_mit(vec![
        woche(
            "2026-12-07",
            &[("2026-12-07", Tagesart::Ganz)],
            vec![
                fw(t3, 1.0, vec![p_done, p_open]),
                fw(e4, 0.5, vec![p_paused]),
            ],
        ),
        woche(
            "2026-12-14",
            &[("2026-12-14", Tagesart::Ganz)],
            vec![fw(t3, 1.0, vec![p_next])],
        ),
    ]);
    plan::schreiben(&v, &plan, None).unwrap();
    plan::posten_abhaken(&v, plan.id, id_done).unwrap();
    pause::pausieren(&v, e4, tag("2026-12-01"), None).unwrap();

    // Half-finished week on a full day (limit 3): must ONLY return the remaining open posten of
    // week 1, never pull week 2 forward with "Diese Woche ist fertig".
    let tv = tagesvorschlag(&v, Some(&plan), tag("2026-12-07")).unwrap();
    assert_eq!(tv.ids(), vec![id_open]);
    assert_eq!(tv.punkte[0].grund, VorschlagGrund::WochePosten);

    // Once the last active posten of week 1 is done (paused E4 ignored), Rule 4 kicks in.
    plan::posten_abhaken(&v, plan.id, id_open).unwrap();
    let tv_fertig = tagesvorschlag(&v, Some(&plan), tag("2026-12-07")).unwrap();
    assert_eq!(tv_fertig.ids(), vec![id_next]);
    assert_eq!(tv_fertig.punkte[0].grund, VorschlagGrund::NaechsteWoche);

    // Cooldown case: only open posten in week 1 is waiting out the 2-day rule after help ->
    // week is NOT finished, so Rule 4 must not suggest next week either.
    let blatt = blatt_anlegen(&v, t3, "Blatt 5", None, &[("5.1", "koennen")]);
    blatt::stand_setzen(
        &v,
        &blatt.to_string(),
        "5.1",
        TeilStand::Hilfe,
        zeit("2026-12-08T10:00:00+01:00"),
    )
    .unwrap();
    let p_wait = posten_teil(blatt, "5.1");
    let p_w2 = posten_text("Woche 2 erst nachher");
    let plan2 = plan_mit(vec![
        woche(
            "2026-12-07",
            &[("2026-12-09", Tagesart::Ganz)],
            vec![fw(t3, 0.5, vec![p_wait])],
        ),
        woche(
            "2026-12-14",
            &[("2026-12-14", Tagesart::Ganz)],
            vec![fw(t3, 1.0, vec![p_w2])],
        ),
    ]);
    plan::schreiben(&v, &plan2, None).unwrap();
    assert!(naechster_schritt(&v, Some(&plan2), tag("2026-12-09"))
        .unwrap()
        .is_none());
}

/// Testpunkt 22 (F2): a file, sheet or past exam decided "nicht" for its subject is never
/// suggested, neither by its deadline nor as a posten of the week.
#[test]
fn datei_auf_nicht_kommt_in_vorschlaegen_nicht_vor() {
    use crate::fachformat::{entscheiden, Entscheidung, Lernmittel};
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let blatt = blatt_anlegen(&v, t3, "Blatt 9", Some("2026-12-14"), &[("1", "")]);
    let skript = Id::new();
    let p_skript = posten_datei(skript, 12, "Skript S. 12");
    let p_blatt = posten_teil(blatt, "1");
    let p_frei = posten_text("Formeln wiederholen");
    let frei_id = p_frei.id;
    let plan = plan_mit(vec![woche(
        "2026-12-07",
        &[("2026-12-12", Tagesart::Ganz)],
        vec![fw(t3, 2.0, vec![p_skript.clone(), p_blatt, p_frei])],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    let vorher = tagesvorschlag(&v, Some(&plan), tag("2026-12-12")).unwrap();
    assert!(vorher.ids().contains(&blatt));
    assert!(vorher.ids().contains(&p_skript.id));

    for datei in [skript, blatt] {
        let l = Lernmittel {
            fach: t3,
            datei,
            entscheidung: Entscheidung::Nicht,
            text: None,
        };
        entscheiden(&v, &l, None).unwrap();
    }
    let nachher = tagesvorschlag(&v, Some(&plan), tag("2026-12-12")).unwrap();
    assert_eq!(nachher.ids(), vec![frei_id]);
    let n = naechster_schritt(&v, Some(&plan), tag("2026-12-12")).unwrap();
    assert_eq!(n.map(|p| p.punkt_id), Some(frei_id));
}

#[test]
fn posten_titel_von_names_every_posten_of_every_plan_once() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let blatt = blatt_anlegen(&v, t3, "Blatt 9", None, &[("9.1", "")]);
    let frei = posten_text("WSP-Vortrag");
    let teil = posten_teil(blatt, "9.1");
    let fremd = posten_teil(Id::new(), "1");
    let alt = plan_mit(vec![woche(
        "2026-12-07",
        &[("2026-12-07", Tagesart::Ganz)],
        vec![fw(t3, 1.0, vec![frei.clone(), teil.clone()])],
    )]);
    let mut neu = alt.clone();
    neu.wochen[0].faecher[0].posten.push(fremd.clone());

    let titel = plan::posten_titel_von(&v, &[&alt, &neu]).unwrap();
    assert_eq!(titel.len(), 3);
    assert_eq!(titel[&frei.id], "WSP-Vortrag");
    assert_eq!(titel[&teil.id], "Blatt 9 · 9.1");
    // An unknown object falls back to its ID instead of failing the page.
    assert!(titel[&fremd.id].contains(&fremd.pruefung.unwrap().to_string()));
}

#[test]
fn punkt_ziel_opens_completed_posten_and_sheet_but_not_completed_todo() {
    let (_d, v) = vault();
    let t3 = fach(&v, "T3");
    let blatt = blatt_anlegen(&v, t3, "Blatt 9", None, &[("9.1", "")]);
    let teil = posten_teil(blatt, "9.1");
    let teil_id = teil.id;
    let plan = plan_mit(vec![woche(
        "2026-12-14",
        &[("2026-12-14", Tagesart::Ganz)],
        vec![fw(t3, 1.0, vec![teil])],
    )]);
    plan::schreiben(&v, &plan, None).unwrap();

    // Ticking off a plan posten must still allow opening its task from the weekly plan (#1807).
    crate::heute::punkt_abhaken(&v, teil_id).unwrap();
    let ziel = plan::punkt_ziel(&v, Some(&plan), tag("2026-12-12"), teil_id)
        .unwrap()
        .expect("completed plan posten must still resolve");
    assert_eq!(ziel.punkt_id, teil_id);
    assert_eq!(ziel.fach, Some(t3));
    assert!(matches!(
        ziel.ziel,
        VorschlagZiel::Posten {
            pruefung: Some(p),
            nr: Some(ref n),
            ..
        } if p == blatt && n == "9.1"
    ));

    // A checked-off to-do still returns None.
    let todo = crate::todo::anlegen(&v, "Vortrag", None, false).unwrap();
    crate::heute::punkt_abhaken(&v, todo.id).unwrap();
    assert_eq!(
        plan::punkt_ziel(&v, Some(&plan), tag("2026-12-12"), todo.id).unwrap(),
        None
    );
}

#[test]
fn paused_sheet_keeps_its_click_target_but_is_not_suggested() {
    let (_d, v) = vault();
    let fach = fach(&v, "T3");
    let id = blatt_anlegen(&v, fach, "Blatt 9", Some("2026-12-13"), &[("9.1", "")]);
    let heute = tag("2026-12-12");
    let vorher = plan::weiter(&v, None, heute, &[id]).unwrap().unwrap();
    pause::pausieren(&v, fach, heute, None).unwrap();
    let klick = plan::punkt_ziel(&v, None, heute, id).unwrap().unwrap();
    assert_eq!(klick.ziel, vorher.ziel);
    assert_eq!(klick.titel, vorher.titel);
    assert!(
        matches!(klick.ziel, VorschlagZiel::Blatt { nr: Some(n), bis: Some(b), .. } if n == "9.1" && b == tag("2026-12-13"))
    );
    assert!(plan::weiter(&v, None, heute, &[id]).unwrap().is_none());
}
