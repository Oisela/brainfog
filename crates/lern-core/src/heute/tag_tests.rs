use chrono::{DateTime, FixedOffset, NaiveDate};
use serde_json::json;
use std::fs;

use super::*;
use crate::plan::{FachWoche, Plan, Posten, Tagesart, Woche};
use crate::{blatt, checkin, log, plan, todo, Id, Vault};

fn jetzt(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn schreibe(v: &Vault, pfad: &str, text: &str) {
    let p = v.path(pfad);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}

fn logge(v: &Vault, ordner: &str, e: serde_json::Value) {
    let serde_json::Value::Object(m) = e else {
        panic!()
    };
    log::append(&v.path(ordner), "pc", m).unwrap();
}

fn fach_anlegen(v: &Vault, titel: &str, extra: &str) -> Id {
    let id = Id::new();
    let slug = titel.to_lowercase().replace(' ', "-");
    schreibe(
        v,
        &format!("faecher/{id}-{slug}/fach.md"),
        &format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: {titel}\n{extra}---\n"),
    );
    id
}

fn blatt_anlegen(
    v: &Vault,
    fach: Id,
    fach_slug: &str,
    titel: &str,
    abgabe: &str,
    teile: usize,
) -> Id {
    let id = Id::new();
    let mut yaml = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach}\nart: uebung\nabgabe: '{abgabe}'\nteilaufgaben:\n"
    );
    for i in 1..=teile {
        yaml.push_str(&format!("- nr: '{i}'\n  punkte: 1\n"));
    }
    yaml.push_str("---\n");
    schreibe(
        v,
        &format!("faecher/{fach}-{fach_slug}/pruefungen/{id}-blatt.md"),
        &yaml,
    );
    id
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
        weitere: Default::default(),
    }
}

fn plan_mit_woche(v: &Vault, fach: Id, montag: &str, liste: Vec<Posten>) -> Plan {
    let mut tage = std::collections::BTreeMap::new();
    let ab = tag(montag);
    tage.insert(ab, Tagesart::Ganz);
    tage.insert(ab + chrono::Duration::days(1), Tagesart::Ganz);
    let p = Plan {
        id: Id::new(),
        titel: "Semesterplan".into(),
        wochen: vec![Woche {
            ab,
            titel: Some("Diese Woche".into()),
            tage,
            faecher: vec![FachWoche {
                fach,
                lerntage: 2.0,
                posten: liste,
                weitere: Default::default(),
            }],
            weitere: Default::default(),
        }],
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Default::default(),
        text: String::new(),
    };
    plan::schreiben(v, &p, None).unwrap();
    p
}

/// Testpunkte 3 & 4: Check-in pre-selects what yesterday's check-out planned, lets the learner
/// change the selection, shows exactly those points in "Dein Tag", and does not come again on
/// the same learning day after a restart.
#[test]
fn checkin_once_per_learning_day_and_dein_tag_matches_choice() {
    let (_d, v) = vault();
    let t3 = fach_anlegen(&v, "T3", "");
    let p1 = posten("Blatt 2 · 2.3");
    let p2 = posten("Blatt 3 · 3.1");
    let p3 = posten("Blatt 4 · 4.2");
    plan_mit_woche(
        &v,
        t3,
        "2026-12-07",
        vec![p1.clone(), p2.clone(), p3.clone()],
    );

    // Yesterday's check-out planned [p1, p2] and left a note.
    checkout_abschliessen(
        &v,
        jetzt("2026-12-10T21:00:00+01:00"),
        Some("Kommutator nochmal ansehen."),
        &[p1.id, p2.id],
    )
    .unwrap();

    // Next morning: check-in is due, shows note and pre-selects [p1, p2].
    let morgens = jetzt("2026-12-11T08:30:00+01:00");
    let h = heute(&v, morgens).unwrap();
    assert!(h.checkin_faellig);
    assert!(h.dein_tag.is_empty());

    let vorschau = checkin_vorschau(&v, morgens).unwrap();
    assert_eq!(vorschau.lerntag, tag("2026-12-11"));
    assert!(!vorschau.erledigt);
    assert_eq!(
        vorschau.notiz.as_deref(),
        Some("Kommutator nochmal ansehen.")
    );
    assert_eq!(vorschau.vorgewaehlt, vec![p1.id, p2.id]);
    let auswahl_ids: Vec<Id> = vorschau.auswahl.iter().map(|p| p.id).collect();
    assert_eq!(auswahl_ids, vec![p1.id, p2.id, p3.id]);

    // Learner deselects p2, selects p3, confirms "Passt so".
    let gewaehlt = checkin_abschliessen(&v, morgens, &[p1.id, p3.id]).unwrap();
    let ids: Vec<Id> = gewaehlt.iter().map(|p| p.id).collect();
    assert_eq!(ids, vec![p1.id, p3.id]);

    // Reopening the app on the same learning day (including past midnight before 4 am):
    // check-in does NOT come again, and "Dein Tag" shows the chosen points.
    for ts in [
        "2026-12-11T09:00:00+01:00",
        "2026-12-11T19:00:00+01:00",
        "2026-12-12T01:30:00+01:00",
        "2026-12-12T03:59:59+01:00",
    ] {
        let h = heute(&v, jetzt(ts)).unwrap();
        assert!(!h.checkin_faellig, "no second check-in at {ts}");
        assert_eq!(
            h.dein_tag.iter().map(|p| p.id).collect::<Vec<_>>(),
            vec![p1.id, p3.id]
        );
        assert!(checkin_vorschau(&v, jetzt(ts)).unwrap().erledigt);
    }

    // At 4 am the next morning: new learning day, check-in is due again.
    let naechster = jetzt("2026-12-12T04:00:00+01:00");
    assert!(heute(&v, naechster).unwrap().checkin_faellig);
    assert!(heute(&v, naechster).unwrap().dein_tag.is_empty());

    // Multiple check-ins on the same day: youngest wins.
    checkin_abschliessen(&v, jetzt("2026-12-12T08:00:00+01:00"), &[p1.id]).unwrap();
    checkin_abschliessen(&v, jetzt("2026-12-12T09:00:00+01:00"), &[p2.id]).unwrap();
    assert_eq!(
        dein_tag(&v, jetzt("2026-12-12T10:00:00+01:00"))
            .unwrap()
            .iter()
            .map(|p| p.id)
            .collect::<Vec<_>>(),
        vec![p2.id]
    );
}

/// Testpunkt 7: Ticking off a point by hand (plan posten or to-do) persists across reload,
/// stays visible as done in "Dein Tag", is idempotent, and rejects unknown IDs or sheets.
#[test]
fn hand_tick_persists_for_posten_and_todos_and_rejects_sheets() {
    let (_d, v) = vault();
    let optik = fach_anlegen(&v, "Optik", "");
    let wsp = posten("WSP-Vortrag");
    plan_mit_woche(&v, optik, "2026-12-07", vec![wsp.clone()]);
    let aufgabe = todo::frist_anlegen(
        &v,
        "Zur Prüfung anmelden",
        Some(tag("2026-12-20")),
        Some(optik),
        false,
    )
    .unwrap();
    let blatt_id = blatt_anlegen(&v, optik, "optik", "Blatt 9", "2026-12-15", 4);

    let t = jetzt("2026-12-11T09:00:00+01:00");
    checkin_abschliessen(&v, t, &[wsp.id, aufgabe.id, blatt_id]).unwrap();

    // Before ticking: all open.
    let vorher = dein_tag(&v, t).unwrap();
    assert_eq!(vorher.len(), 3);
    assert!(vorher.iter().all(|p| !p.erledigt));
    assert!(vorher[0].abhakbar && vorher[1].abhakbar && !vorher[2].abhakbar);

    // Tick WSP-Vortrag (plan posten) and the to-do.
    punkt_abhaken(&v, wsp.id).unwrap();
    punkt_abhaken(&v, aufgabe.id).unwrap();
    let anzahl = log::read_all(&v.path("journal")).unwrap().events.len();
    // Second tick is a no-op.
    punkt_abhaken(&v, wsp.id).unwrap();
    punkt_abhaken(&v, aufgabe.id).unwrap();
    assert_eq!(
        log::read_all(&v.path("journal")).unwrap().events.len(),
        anzahl
    );

    // Sheets and unknown IDs cannot be ticked off by hand.
    assert!(matches!(
        punkt_abhaken(&v, blatt_id),
        Err(Error::Rejected(_))
    ));
    assert!(matches!(
        punkt_abhaken(&v, Id::new()),
        Err(Error::Rejected(_))
    ));
    assert_eq!(
        log::read_all(&v.path("journal")).unwrap().events.len(),
        anzahl
    );

    // After reload: both stay ticked off in "Dein Tag", and the to-do is gone from open deadlines.
    let nachher = dein_tag(&v, jetzt("2026-12-11T12:00:00+01:00")).unwrap();
    assert_eq!(
        nachher
            .iter()
            .map(|p| (p.id, p.erledigt))
            .collect::<Vec<_>>(),
        vec![(wsp.id, true), (aufgabe.id, true), (blatt_id, false)]
    );
    assert!(todo::offene(&v).unwrap().is_empty());
}

/// Testpunkt 9: Collects deadlines from sheets (with "2 von 4 Aufgaben fertig"), to-dos with `bis`
/// (with or without subject), and upcoming exam dates (`datum` / `termine`), sorted by date and
/// filterable by subject.
#[test]
fn deadlines_collect_sheets_todos_and_exam_dates() {
    let (_d, v) = vault();
    let optik = fach_anlegen(
        &v,
        "Optik",
        "datum: 2026-11-20\ntermine:\n- datum: 2027-01-28\n  text: Test 2\n- datum: 2027-02-20\n  text: 3. Antritt\n",
    );
    let t3 = fach_anlegen(&v, "T3", "datum: 2027-01-27\n");
    let blatt9 = blatt_anlegen(&v, optik, "optik", "Blatt 9", "2026-12-15T15:00", 4);

    // 2 of 4 tasks solved alone, 1 with help, 1 open.
    let b9_id = blatt9.to_string();
    let t = jetzt("2026-12-11T10:00:00+01:00");
    blatt::stand_setzen(&v, &b9_id, "1", blatt::TeilStand::Allein, t).unwrap();
    blatt::stand_setzen(&v, &b9_id, "2", blatt::TeilStand::Allein, t).unwrap();
    blatt::stand_setzen(&v, &b9_id, "3", blatt::TeilStand::Hilfe, t).unwrap();

    // Deadlines via to-dos: one overdue without subject, one for Optik, one without date (ignored).
    let wsp = todo::frist_anlegen(&v, "WSP-Vortrag", Some(tag("2026-12-14")), None, false).unwrap();
    let blatt10 =
        todo::frist_anlegen(&v, "Blatt 10", Some(tag("2027-01-12")), Some(optik), false).unwrap();
    let ueberfaellig =
        todo::frist_anlegen(&v, "Alt-Abgabe", Some(tag("2026-12-09")), None, false).unwrap();
    todo::anlegen(&v, "Ohne Datum", None, false).unwrap();

    let heute_tag = tag("2026-12-11");
    let alle = fristen(&v, heute_tag, None).unwrap();
    let kurz: Vec<(&str, FristArt, NaiveDate, i64, bool)> = alle
        .iter()
        .map(|f| (f.titel.as_str(), f.art, f.tag, f.tage, f.abhakbar))
        .collect();
    // Past exam date 2026-11-20 is excluded and only the next open date per subject counts
    // (Testpunkt 8: Test 2, not the 3. Antritt after it); overdue open to-do stays; by date.
    assert_eq!(
        kurz,
        vec![
            ("Alt-Abgabe", FristArt::Todo, tag("2026-12-09"), -2, true),
            ("WSP-Vortrag", FristArt::Todo, tag("2026-12-14"), 3, true),
            ("Blatt 9", FristArt::Blatt, tag("2026-12-15"), 4, false),
            ("Blatt 10", FristArt::Todo, tag("2027-01-12"), 32, true),
            ("Prüfung", FristArt::Termin, tag("2027-01-27"), 47, false),
            ("Test 2", FristArt::Termin, tag("2027-01-28"), 48, false),
        ]
    );
    let b9 = alle.iter().find(|f| f.id == Some(blatt9)).unwrap();
    assert_eq!((b9.fertig, b9.gesamt), (Some(2), Some(4)));
    assert_eq!(b9.bis.as_deref(), Some("2026-12-15T15:00"));
    assert_eq!(b9.fach, Some(optik));
    assert_eq!(b9.fach_titel.as_deref(), Some("Optik"));

    // Subject filter (for the subject page): only Optik's deadlines.
    let nur_optik = fristen(&v, heute_tag, Some(optik)).unwrap();
    assert_eq!(
        nur_optik
            .iter()
            .map(|f| f.titel.as_str())
            .collect::<Vec<_>>(),
        vec!["Blatt 9", "Blatt 10", "Test 2"]
    );
    let nur_t3 = fristen(&v, heute_tag, Some(t3)).unwrap();
    assert_eq!(
        nur_t3.iter().map(|f| f.titel.as_str()).collect::<Vec<_>>(),
        vec!["Prüfung"]
    );

    // Solving the remaining tasks of Blatt 9 alone removes it from Fristen; ticking off to-dos too.
    let t2 = jetzt("2026-12-11T11:00:00+01:00");
    blatt::stand_setzen(&v, &b9_id, "3", blatt::TeilStand::Allein, t2).unwrap();
    blatt::stand_setzen(&v, &b9_id, "4", blatt::TeilStand::Allein, t2).unwrap();
    todo::abhaken(&v, wsp.id).unwrap();
    todo::abhaken(&v, blatt10.id).unwrap();
    todo::abhaken(&v, ueberfaellig.id).unwrap();
    assert_eq!(
        fristen(&v, heute_tag, None)
            .unwrap()
            .iter()
            .map(|f| f.titel.as_str())
            .collect::<Vec<_>>(),
        vec!["Prüfung", "Test 2"]
    );
}

/// Testpunkte 16 & 17: New check-out shows only accomplished points, stores note + tomorrow's
/// plan, activates calm until 4 am, and feeds the next morning's check-in.
#[test]
fn checkout_neu_records_accomplishments_note_tomorrow_and_calm() {
    let (_d, v) = vault();
    let t3 = fach_anlegen(&v, "T3", "");
    let p1 = posten("Blatt 2 · 2.3");
    let p2 = posten("Blatt 3 · 3.1");
    let p3 = posten("Blatt 4 · 4.2");
    let p = plan_mit_woche(
        &v,
        t3,
        "2026-12-07",
        vec![p1.clone(), p2.clone(), p3.clone()],
    );

    let morgens = jetzt("2026-12-11T08:30:00+01:00");
    checkin_abschliessen(&v, morgens, &[p1.id, p2.id]).unwrap();
    logge(
        &v,
        "journal",
        json!({"art": plan::ART_POSTEN_ERLEDIGT, "plan": p.id.to_string(), "posten": p1.id.to_string(), "t": "2026-12-11T14:00:00+01:00"}),
    );
    // 1 card reviewed today.
    logge(
        &v,
        "reviews",
        json!({"art":"review","karte":"K1","note":3,"quelle":"karte","t":"2026-12-11T15:00:00+01:00"}),
    );

    let abend = jetzt("2026-12-11T21:30:00+01:00");
    let vorschau = checkout_vorschau(&v, abend).unwrap();
    assert_eq!(vorschau.lerntag, tag("2026-12-11"));
    assert_eq!(vorschau.morgen_tag, tag("2026-12-12"));
    // Only p1 was done; p2 is NOT in geschafft.
    assert_eq!(
        vorschau.geschafft.iter().map(|p| p.id).collect::<Vec<_>>(),
        vec![p1.id]
    );
    assert_eq!(vorschau.dazugekommen.karten, 1);
    // Open points available for tomorrow: p2 and p3 (p1 is already done).
    assert_eq!(
        vorschau
            .morgen_auswahl
            .iter()
            .map(|p| p.id)
            .collect::<Vec<_>>(),
        vec![p2.id, p3.id]
    );
    // Tomorrow (Saturday) is no learning day in the plan: K2 suggests nothing for it.
    assert!(vorschau.morgen_vorschlag.is_empty());

    // Note over 500 chars is rejected without writing.
    let zu_lang = "ä".repeat(MAX_SATZ_ZEICHEN + 1);
    assert!(matches!(
        checkout_abschliessen(&v, abend, Some(&zu_lang), &[p2.id]),
        Err(Error::Rejected(_))
    ));
    assert!(!heute(&v, abend).unwrap().ruhe);

    // Complete check-out with note and tomorrow's plan.
    checkout_abschliessen(
        &v,
        abend,
        Some("  Phase bei Reflexion nachschauen.  "),
        &[p2.id, p3.id],
    )
    .unwrap();

    // Calm lasts until 4 am.
    for ts in ["2026-12-11T22:00:00+01:00", "2026-12-12T03:59:59+01:00"] {
        let h = heute(&v, jetzt(ts)).unwrap();
        assert!(h.ruhe, "expected calm at {ts}");
        assert!(!h.checkin_faellig);
    }

    // Next morning at 4 am: calm ends, check-in shows note and tomorrow's plan.
    let naechster = jetzt("2026-12-12T04:00:00+01:00");
    let h = heute(&v, naechster).unwrap();
    assert!(!h.ruhe);
    assert!(h.checkin_faellig);
    let cin = checkin_vorschau(&v, naechster).unwrap();
    assert_eq!(
        cin.notiz.as_deref(),
        Some("Phase bei Reflexion nachschauen.")
    );
    assert_eq!(cin.vorgewaehlt, vec![p2.id, p3.id]);

    // Check the written log line matches `docs/format/checkin.md`.
    let events = log::read_all(&v.path("journal")).unwrap().events;
    let (_, outs) = checkin::lesen(&events);
    assert_eq!(outs.len(), 1);
    assert_eq!(outs[0].tag, tag("2026-12-11"));
    assert_eq!(outs[0].geschafft, vec![p1.id]);
    assert_eq!(outs[0].morgen, vec![p2.id, p3.id]);
    assert_eq!(outs[0].satz, None);

    // Next evening without note: clears note for the following morning without falling back.
    checkout_abschliessen(&v, jetzt("2026-12-12T21:00:00+01:00"), Some("  "), &[]).unwrap();
    let tag3 = checkin_vorschau(&v, jetzt("2026-12-13T08:00:00+01:00")).unwrap();
    assert_eq!(tag3.notiz, None);
    assert!(tag3.vorgewaehlt.is_empty());
}

/// Points finished on an earlier learning day (by hand or via sheet "allein") must not appear in
/// today's check-out `geschafft`, even if they were pre-selected or checked in today.
#[test]
fn checkout_excludes_points_already_done_before_today() {
    let (_d, v) = vault();
    let t3 = fach_anlegen(&v, "T3", "");
    let blatt_id = blatt_anlegen(&v, t3, "t3", "Blatt 5", "2026-12-15", 2);

    let p_vortag = posten("Am Vortag abgehakt");
    let p_alt_offen_weg = posten("Letzte Woche erledigt");
    let p_blatt_vortag = Posten {
        id: Id::new(),
        pruefung: Some(blatt_id),
        nr: Some("1".into()),
        ..posten("")
    };
    let p_blatt_heute = Posten {
        id: Id::new(),
        pruefung: Some(blatt_id),
        nr: Some("2".into()),
        ..posten("")
    };
    let p_heute = posten("Heute abgehakt");
    let p = plan_mit_woche(
        &v,
        t3,
        "2026-12-07",
        vec![
            p_vortag.clone(),
            p_alt_offen_weg.clone(),
            p_blatt_vortag.clone(),
            p_blatt_heute.clone(),
            p_heute.clone(),
        ],
    );
    let todo_vortag = todo::anlegen(&v, "Altes To-do", None, false).unwrap();

    // Monday evening check-out plans [p_vortag, p_blatt_vortag] for Tuesday.
    checkout_abschliessen(
        &v,
        jetzt("2026-12-10T21:00:00+01:00"),
        None,
        &[p_vortag.id, p_blatt_vortag.id],
    )
    .unwrap();
    // Still on Monday's learning day (including past midnight before 4 am): learner finishes them.
    logge(
        &v,
        "journal",
        json!({"art": plan::ART_POSTEN_ERLEDIGT, "plan": p.id.to_string(), "posten": p_vortag.id.to_string(), "t": "2026-12-10T22:00:00+01:00"}),
    );
    logge(
        &v,
        "journal",
        json!({"art": plan::ART_POSTEN_ERLEDIGT, "plan": p.id.to_string(), "posten": p_alt_offen_weg.id.to_string(), "t": "2026-12-09T18:00:00+01:00"}),
    );
    logge(
        &v,
        "journal",
        json!({"art": todo::ART_TODO_ERLEDIGT, "todo": todo_vortag.id.to_string(), "t": "2026-12-11T01:30:00+01:00"}),
    );
    blatt::stand_setzen(
        &v,
        &blatt_id.to_string(),
        "1",
        blatt::TeilStand::Allein,
        jetzt("2026-12-10T22:30:00+01:00"),
    )
    .unwrap();
    // Part 2 was only solved with help yesterday, not alone yet.
    blatt::stand_setzen(
        &v,
        &blatt_id.to_string(),
        "2",
        blatt::TeilStand::Hilfe,
        jetzt("2026-12-10T22:45:00+01:00"),
    )
    .unwrap();

    // Tuesday morning check-in: already-done posten not in vorgewaehlt is not offered in auswahl.
    let dienstag_morgen = jetzt("2026-12-11T08:30:00+01:00");
    let cin = checkin_vorschau(&v, dienstag_morgen).unwrap();
    assert!(!cin.auswahl.iter().any(|x| x.id == p_alt_offen_weg.id));

    // Learner confirms check-in containing the already-finished items.
    checkin_abschliessen(
        &v,
        dienstag_morgen,
        &[p_vortag.id, p_blatt_vortag.id, todo_vortag.id],
    )
    .unwrap();

    // Tuesday evening check-out with nothing new done today: `geschafft` is empty.
    let dienstag_abend = jetzt("2026-12-11T20:00:00+01:00");
    let leer = checkout_vorschau(&v, dienstag_abend).unwrap();
    assert!(leer.geschafft.is_empty());

    // Now finish p_heute and part 2 (Allein) on Tuesday: both appear in `geschafft`, old ones not.
    checkin_abschliessen(
        &v,
        jetzt("2026-12-11T20:05:00+01:00"),
        &[p_vortag.id, p_blatt_vortag.id, p_blatt_heute.id, p_heute.id],
    )
    .unwrap();
    logge(
        &v,
        "journal",
        json!({"art": plan::ART_POSTEN_ERLEDIGT, "plan": p.id.to_string(), "posten": p_heute.id.to_string(), "t": "2026-12-11T20:10:00+01:00"}),
    );
    blatt::stand_setzen(
        &v,
        &blatt_id.to_string(),
        "2",
        blatt::TeilStand::Allein,
        jetzt("2026-12-11T20:15:00+01:00"),
    )
    .unwrap();

    let nachher = checkout_abschliessen(&v, jetzt("2026-12-11T21:00:00+01:00"), None, &[]).unwrap();
    let ids: Vec<Id> = nachher.geschafft.iter().map(|x| x.id).collect();
    assert_eq!(ids, vec![p_blatt_heute.id, p_heute.id]);
}

/// A check-out without a prior check-in on the same learning day marks `checkin_vorschau.erledigt`
/// true, matching `heute().checkin_faellig == false`.
#[test]
fn checkout_without_checkin_marks_checkin_vorschau_erledigt() {
    let (_d, v) = vault();
    let abend = jetzt("2026-12-11T21:00:00+01:00");
    checkout_abschliessen(&v, abend, Some("Kurzer Tag"), &[]).unwrap();
    assert!(!heute(&v, abend).unwrap().checkin_faellig);
    assert!(checkin_vorschau(&v, abend).unwrap().erledigt);
}

/// Testpunkt 16 (D2): the check-out suggests tomorrow by K2's rules, the near deadline first,
/// and every suggested point can be chosen.
#[test]
fn checkout_suggests_tomorrow_by_the_rules_deadline_first() {
    let (_d, v) = vault();
    let t3 = fach_anlegen(&v, "T3", "");
    let p1 = posten("Blatt 2 · 2.3");
    let p2 = posten("Blatt 3 · 3.1");
    plan_mit_woche(&v, t3, "2026-12-07", vec![p1.clone(), p2.clone()]);
    let frist =
        todo::frist_anlegen(&v, "WSP-Vortrag", Some(tag("2026-12-09")), None, false).unwrap();

    let vorschau = checkout_vorschau(&v, jetzt("2026-12-07T21:00:00+01:00")).unwrap();
    assert_eq!(vorschau.morgen_vorschlag.first(), Some(&frist.id));
    assert!(vorschau.morgen_vorschlag.contains(&p1.id));
    let waehlbar: Vec<Id> = vorschau.morgen_auswahl.iter().map(|p| p.id).collect();
    assert!(vorschau
        .morgen_vorschlag
        .iter()
        .all(|id| waehlbar.contains(id)));
}

/// Testpunkte 18, 19 (D2): a paused subject is missing from Home, check-in, check-out and its
/// suggestion; after resuming it is back everywhere.
#[test]
fn paused_subject_leaves_home_and_comes_back_after_resuming() {
    let (_d, v) = vault();
    let t3 = fach_anlegen(&v, "T3", "datum: 2027-01-27\n");
    let e4 = fach_anlegen(&v, "E4", "datum: 2027-01-29\n");
    let p_e4 = posten("E4 Kapitel 2");
    plan_mit_woche(&v, e4, "2026-12-07", vec![p_e4.clone()]);
    let f_e4 =
        todo::frist_anlegen(&v, "E4 Protokoll", Some(tag("2026-12-09")), Some(e4), false).unwrap();
    let f_t3 =
        todo::frist_anlegen(&v, "T3 Blatt", Some(tag("2026-12-09")), Some(t3), false).unwrap();
    crate::pause::pausieren(&v, e4, tag("2026-12-07"), None).unwrap();

    let abend = jetzt("2026-12-07T21:00:00+01:00");
    let morgen = jetzt("2026-12-08T08:00:00+01:00");
    let ohne_e4 = |ids: Vec<Option<Id>>| ids.iter().all(|f| *f != Some(e4));
    let h = heute(&v, morgen).unwrap();
    assert!(ohne_e4(h.fristen.iter().map(|f| f.fach).collect()));
    // Its own page still knows its next exam date.
    assert!(fristen(&v, tag("2026-12-08"), Some(e4))
        .unwrap()
        .iter()
        .any(|f| f.art == FristArt::Termin));
    assert_eq!(
        h.todos.iter().map(|t| t.id).collect::<Vec<_>>(),
        vec![f_t3.id]
    );
    let cin = checkin_vorschau(&v, morgen).unwrap();
    assert!(ohne_e4(cin.auswahl.iter().map(|p| p.fach).collect()));
    let cout = checkout_vorschau(&v, abend).unwrap();
    assert!(ohne_e4(
        cout.morgen_auswahl.iter().map(|p| p.fach).collect()
    ));
    assert!(!cout.morgen_vorschlag.contains(&f_e4.id));
    assert!(!cout.morgen_vorschlag.contains(&p_e4.id));
    // Chosen before the pause: it leaves "Dein Tag" as well.
    checkin_abschliessen(&v, morgen, &[p_e4.id, f_t3.id]).unwrap();
    assert_eq!(
        dein_tag(&v, morgen)
            .unwrap()
            .iter()
            .map(|p| p.id)
            .collect::<Vec<_>>(),
        vec![f_t3.id]
    );

    crate::pause::fortsetzen(&v, e4, tag("2026-12-08"), None).unwrap();
    let h = heute(&v, morgen).unwrap();
    assert!(h
        .fristen
        .iter()
        .any(|f| f.fach == Some(e4) && f.art == FristArt::Termin));
    assert!(h.todos.iter().any(|t| t.id == f_e4.id));
    assert!(h.dein_tag.iter().any(|p| p.id == p_e4.id));
}

#[test]
fn fristen_includes_open_dated_plan_posten_from_latest_plan() {
    let (_d, v) = vault();
    let f1 = fach_anlegen(&v, "T3", "");
    let f2 = fach_anlegen(&v, "E4", "");

    let mut alt_p = posten("Alter Plan");
    alt_p.tag = Some(tag("2026-12-09"));
    let alt_plan = plan_mit_woche(&v, f1, "2026-12-07", vec![alt_p]);
    plan::schreiben(&v, &alt_plan, None).unwrap();

    let mut neu_p1 = posten("Neuer Posten T3");
    neu_p1.tag = Some(tag("2026-12-10"));
    let mut neu_p2 = posten("Neuer Posten E4");
    neu_p2.tag = Some(tag("2026-12-11"));
    let p_ohne_datum = posten("Ohne Datum");
    let mut neu_plan = plan_mit_woche(&v, f1, "2026-12-07", vec![neu_p1.clone(), p_ohne_datum]);
    neu_plan.wochen[0].faecher.push(FachWoche {
        fach: f2,
        lerntage: 1.0,
        posten: vec![neu_p2.clone()],
        weitere: Default::default(),
    });
    plan::schreiben(&v, &neu_plan, None).unwrap();

    let heute_tag = tag("2026-12-08");
    let alle = fristen(&v, heute_tag, None).unwrap();
    // Superseded plan's posten on 2026-12-09 and undated posten are absent; both dated ones show.
    assert!(!alle.iter().any(|f| f.titel == "Alter Plan"));
    assert!(!alle.iter().any(|f| f.titel == "Ohne Datum"));
    assert!(alle.iter().any(|f| f.id == Some(neu_p1.id)
        && f.art == FristArt::Posten
        && f.tag == tag("2026-12-10")
        && f.abhakbar));
    assert!(alle.iter().any(|f| f.id == Some(neu_p2.id)
        && f.art == FristArt::Posten
        && f.tag == tag("2026-12-11")));

    // Subject filter works and pausing hides its posten.
    let nur_t3 = fristen(&v, heute_tag, Some(f1)).unwrap();
    assert_eq!(
        nur_t3.iter().filter(|f| f.art == FristArt::Posten).count(),
        1
    );
    crate::pause::pausieren(&v, f2, heute_tag, None).unwrap();
    let ohne_pausiertes = fristen(&v, heute_tag, None).unwrap();
    assert!(!ohne_pausiertes.iter().any(|f| f.id == Some(neu_p2.id)));

    // Ticking a posten off hides it from open calendar items.
    punkt_abhaken(&v, neu_p1.id).unwrap();
    let nach_abhaken = fristen(&v, heute_tag, None).unwrap();
    assert!(!nach_abhaken.iter().any(|f| f.id == Some(neu_p1.id)));
}

#[test]
fn fristen_hides_dated_posten_completed_via_learning_logs() {
    let (_d, v) = vault();
    let t3 = fach_anlegen(&v, "T3", "");
    let blatt_id = blatt_anlegen(&v, t3, "t3", "Blatt 4", "2026-12-12", 2);

    let mut p_allein = posten("Aufgabe 1");
    p_allein.text = None;
    p_allein.pruefung = Some(blatt_id);
    p_allein.nr = Some("1".into());
    p_allein.tag = Some(tag("2026-12-10"));

    let mut p_hilfe = posten("Aufgabe 2");
    p_hilfe.text = None;
    p_hilfe.pruefung = Some(blatt_id);
    p_hilfe.nr = Some("2".into());
    p_hilfe.tag = Some(tag("2026-12-11"));

    let p = plan_mit_woche(
        &v,
        t3,
        "2026-12-07",
        vec![p_allein.clone(), p_hilfe.clone()],
    );
    plan::schreiben(&v, &p, None).unwrap();

    let heute_tag = tag("2026-12-08");
    let vorher = fristen(&v, heute_tag, None).unwrap();
    assert!(vorher.iter().any(|f| f.id == Some(p_allein.id)));
    assert!(vorher.iter().any(|f| f.id == Some(p_hilfe.id)));

    // Solved alone in learning logs (without calling posten_abhaken) removes it from fristen;
    // solved only with help keeps it open.
    blatt::stand_setzen(
        &v,
        &blatt_id.to_string(),
        "1",
        blatt::TeilStand::Allein,
        jetzt("2026-12-08T15:00:00+01:00"),
    )
    .unwrap();
    blatt::stand_setzen(
        &v,
        &blatt_id.to_string(),
        "2",
        blatt::TeilStand::Hilfe,
        jetzt("2026-12-08T15:30:00+01:00"),
    )
    .unwrap();

    let nachher = fristen(&v, heute_tag, None).unwrap();
    assert!(!nachher.iter().any(|f| f.id == Some(p_allein.id)));
    assert!(nachher.iter().any(|f| f.id == Some(p_hilfe.id)));
}

#[test]
fn punkt_abhaken_syncs_sheet_part_and_deadline_counter() {
    let (_d, v) = vault();
    let qm = fach_anlegen(&v, "QM", "");
    let blatt_id = blatt_anlegen(&v, qm, "qm", "QM Blatt 1 (Test)", "2026-12-15", 4);

    let mut p13 = posten("QM Blatt 1, 1.3");
    p13.text = None;
    p13.pruefung = Some(blatt_id);
    p13.nr = Some("3".into());

    let p = plan_mit_woche(&v, qm, "2026-12-07", vec![p13.clone()]);
    plan::schreiben(&v, &p, None).unwrap();

    let heute_tag = tag("2026-12-11");
    let vorher_fristen = fristen(&v, heute_tag, None).unwrap();
    let f0 = vorher_fristen
        .iter()
        .find(|f| f.id == Some(blatt_id))
        .unwrap();
    assert_eq!(f0.fertig, Some(0));
    assert_eq!(f0.gesamt, Some(4));

    punkt_abhaken_am(&v, p13.id, jetzt("2026-12-11T15:00:00+01:00")).unwrap();
    let s_events = log::read_all(&v.path("sitzungen")).unwrap().events.len();
    let j_events = log::read_all(&v.path("journal")).unwrap().events.len();

    // Calling again is idempotent for both logs.
    punkt_abhaken_am(&v, p13.id, jetzt("2026-12-11T15:05:00+01:00")).unwrap();
    assert_eq!(
        log::read_all(&v.path("sitzungen")).unwrap().events.len(),
        s_events
    );
    assert_eq!(
        log::read_all(&v.path("journal")).unwrap().events.len(),
        j_events
    );

    let blaetter = crate::blatt::blaetter(&v, &qm.to_string(), heute_tag).unwrap();
    let b = blaetter
        .iter()
        .find(|b| b.id == blatt_id.to_string())
        .unwrap();
    assert_eq!(b.allein, 1);
    assert_eq!(
        b.teile.iter().find(|t| t.nr == "3").unwrap().stand,
        blatt::TeilStand::Allein
    );

    let nachher_fristen = fristen(&v, heute_tag, None).unwrap();
    let f1 = nachher_fristen
        .iter()
        .find(|f| f.id == Some(blatt_id))
        .unwrap();
    assert_eq!(f1.fertig, Some(1));
}
