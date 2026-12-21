use chrono::{DateTime, FixedOffset, NaiveDate};

use super::*;
use crate::fortschritt::{self, Stufe};
use crate::steuerung::{self, SteuerZiel};
use crate::{bearbeiten, gehirn};

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn um(t: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&format!("{t}T12:00:00+01:00")).unwrap()
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: String,
    thema: Id,
    ordner: std::path::PathBuf,
}

/// A subject without exam date: sheets need none.
fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let id = f.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(id)).unwrap();
    Fix {
        fach: id.to_string(),
        thema: thema.id().unwrap(),
        ordner: f.path.parent().unwrap().to_path_buf(),
        _dir: dir,
        v,
    }
}

fn teil(nr: &str) -> TeilEingabe {
    TeilEingabe {
        nr: nr.into(),
        ..Default::default()
    }
}

impl Fix {
    fn neu(&self, titel: &str, abgabe: Option<&str>, nummern: &[&str]) -> String {
        blatt_schreiben(
            &self.v,
            &BlattEingabe {
                fach: self.fach.clone(),
                titel: Some(titel.into()),
                abgabe: abgabe.map(str::to_string),
                teilaufgaben: Some(nummern.iter().map(|n| teil(n)).collect()),
                ..Default::default()
            },
        )
        .unwrap()
    }

    fn liste(&self, heute: &str) -> Vec<Blatt> {
        blaetter(&self.v, &self.fach, tag(heute)).unwrap()
    }

    fn eines(&self, heute: &str) -> Blatt {
        self.liste(heute).remove(0)
    }

    fn datei(&self, id: &str) -> std::path::PathBuf {
        let g = uebersicht::finde_pruefung(&self.v, id.parse().unwrap()).unwrap();
        g.unwrap().datei
    }
}

#[test]
fn a_sheet_is_an_exam_of_art_uebung_with_free_deadlines() {
    let f = fix();
    let id = f.neu("Blatt 1", Some("2026-11-04"), &["1a", "1b", "1.10"]);
    let doc = frontmatter::read(&f.datei(&id)).unwrap();
    assert_eq!(doc.get_str("typ"), Some("pruefung"));
    assert_eq!(doc.get_str("art"), Some("uebung"));
    assert_eq!(doc.get_str("abgabe"), Some("2026-11-04"));
    assert_eq!(doc.get_str("fach"), Some(f.fach.as_str()));
    let p = Pruefung::from_document(&doc).unwrap();
    let nr: Vec<&str> = p.teilaufgaben.iter().map(|t| t.nr.as_str()).collect();
    assert_eq!(nr, ["1a", "1b", "1.10"]);
    assert_eq!(p.max_punkte(), 3.0);

    let b = f.eines("2026-11-01");
    assert_eq!((b.titel.as_str(), b.offen), ("Blatt 1", 3));
    assert_eq!(b.frist.unwrap().tage, 3);
}

#[test]
fn a_change_keeps_what_it_does_not_name() {
    let f = fix();
    let id = f.neu("Blatt 1", Some("2026-11-04"), &["1", "2"]);
    let pfad = f.datei(&id);
    let text = std::fs::read_to_string(&pfad).unwrap();
    let text = text.replacen("art: uebung\n", "art: uebung\neigenes: bleibt\n", 1);
    let text = text.replacen("- nr: '1'\n", "- nr: '1'\n  familie: Linsen\n", 1);
    std::fs::write(&pfad, format!("{text}Text unten.\n")).unwrap();

    blatt_schreiben(
        &f.v,
        &BlattEingabe {
            id: Some(id.clone()),
            fach: f.fach.clone(),
            abgabe: Some("2026-11-06T23:59:00+01:00".into()),
            abgabe_ab: Some("2026-11-05".into()),
            teilaufgaben: Some(vec![
                TeilEingabe {
                    nr: "1".into(),
                    abgabe: Some("2026-11-02".into()),
                    ..Default::default()
                },
                teil("3"),
            ]),
            ..Default::default()
        },
    )
    .unwrap();

    let doc = frontmatter::read(&pfad).unwrap();
    assert_eq!(doc.get_str("eigenes"), Some("bleibt"));
    assert_eq!(doc.get_str("titel"), Some("Blatt 1"));
    assert!(doc.body.contains("Text unten."));
    let p = Pruefung::from_document(&doc).unwrap();
    assert_eq!(p.teilaufgaben[0].familie.as_deref(), Some("Linsen"));
    assert_eq!(p.teilaufgaben[1].nr, "3");

    let b = f.eines("2026-11-01");
    assert_eq!(b.abgabe.as_deref(), Some("2026-11-06T23:59:00+01:00"));
    assert_eq!(b.teile[0].abgabe.as_deref(), Some("2026-11-02"));
    assert_eq!(b.frist.unwrap().tage, 1, "the nearest open deadline counts");

    // An empty text takes a deadline away again.
    blatt_schreiben(
        &f.v,
        &BlattEingabe {
            id: Some(id),
            fach: f.fach.clone(),
            abgabe: Some(String::new()),
            abgabe_ab: Some(String::new()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(f.eines("2026-11-01").abgabe, None);
}

#[test]
fn nonsense_is_refused_and_writes_nothing() {
    let f = fix();
    let basis = BlattEingabe {
        fach: f.fach.clone(),
        titel: Some("Blatt".into()),
        ..Default::default()
    };
    for falsch in [
        BlattEingabe {
            titel: Some(" ".into()),
            ..basis.clone()
        },
        BlattEingabe {
            abgabe: Some("nächste Woche".into()),
            ..basis.clone()
        },
        BlattEingabe {
            abgabe: Some("2026-11-02".into()),
            abgabe_ab: Some("2026-11-03".into()),
            ..basis.clone()
        },
        BlattEingabe {
            teilaufgaben: Some(vec![teil("1"), teil(" 1 ")]),
            ..basis.clone()
        },
        BlattEingabe {
            teilaufgaben: Some(vec![teil(" ")]),
            ..basis.clone()
        },
        BlattEingabe {
            fach: "01JC8Z5Q6V3T9X0M2K4N7R8S1A".into(),
            ..basis.clone()
        },
    ] {
        assert!(blatt_schreiben(&f.v, &falsch).is_err(), "{falsch:?}");
    }
    assert!(f.liste("2026-11-01").is_empty());
    assert!(!f.ordner.join("pruefungen").exists());
}

#[test]
fn a_real_exam_is_no_sheet_to_change() {
    let f = fix();
    let id = Id::new();
    let dir = f.ordner.join("pruefungen");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join(format!("{id}-p.md")),
        format!("---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: P\nart: pruefung\n---\n"),
    )
    .unwrap();
    let e = BlattEingabe {
        id: Some(id.to_string()),
        fach: f.fach.clone(),
        titel: Some("Neu".into()),
        ..Default::default()
    };
    assert!(blatt_schreiben(&f.v, &e).is_err());
    assert!(f.liste("2026-11-01").is_empty());
    assert!(stand_setzen(
        &f.v,
        &id.to_string(),
        "1",
        TeilStand::Allein,
        um("2026-11-01")
    )
    .is_err());
}

#[test]
fn numbers_from_what_someone_types() {
    assert_eq!(nummern("3"), ["1", "2", "3"]);
    assert_eq!(nummern("1a, 1b 2"), ["1a", "1b", "2"]);
    assert!(nummern("  ").is_empty());
    assert_eq!(nummern("61"), ["61"]);
}

#[test]
fn deadlines_read_as_dates_and_times_and_a_typo_hides_nothing() {
    assert!(frist_tag("2026-11-04").is_some());
    assert!(frist_tag("2026-11-04T23:59").is_some());
    assert!(frist_tag("2026-11-04T23:59:00+01:00").is_some());
    assert!(frist_tag("2026-11-04 23:59").is_some());
    assert!(frist_tag("2026-11-31").is_none());
    assert!(frist_tag("4. 11.").is_none());
    assert!(frist_tag("2026-11-04T99").is_none());

    let f = fix();
    let id = f.neu("Blatt", None, &["1"]);
    let pfad = f.datei(&id);
    let text = std::fs::read_to_string(&pfad).unwrap();
    std::fs::write(
        &pfad,
        text.replacen("art: uebung\n", "art: uebung\nabgabe: bald\n", 1),
    )
    .unwrap();
    let b = f.eines("2026-11-01");
    assert_eq!((b.abgabe, b.frist), (None, None));
}

#[test]
fn a_window_stays_with_the_deadline() {
    let f = fix();
    f.neu("Blatt", Some("2026-11-05"), &["1"]);
    let id = f.eines("2026-11-01").id;
    blatt_schreiben(
        &f.v,
        &BlattEingabe {
            id: Some(id),
            fach: f.fach.clone(),
            abgabe_ab: Some("2026-11-03".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let frist = f.eines("2026-11-01").frist.unwrap();
    assert_eq!(frist.ab.as_deref(), Some("2026-11-03"));
    assert_eq!(frist.bis, "2026-11-05");
}

#[test]
fn sheets_with_something_due_come_first_and_finished_ones_last() {
    let f = fix();
    let fertig = f.neu("Fertig", Some("2026-11-02"), &["1"]);
    f.neu("Ohne Frist", None, &["1"]);
    f.neu("Vorbei", Some("2026-10-20"), &["1"]);
    f.neu("Bald", Some("2026-11-03"), &["1"]);
    f.neu("Später", Some("2026-11-20"), &["1"]);
    stand_setzen(&f.v, &fertig, "1", TeilStand::Allein, um("2026-11-01")).unwrap();
    let titel: Vec<String> = f.liste("2026-11-01").into_iter().map(|b| b.titel).collect();
    assert_eq!(titel, ["Bald", "Später", "Ohne Frist", "Vorbei", "Fertig"]);
}

#[test]
fn the_next_sheet_is_the_nearest_deadline_with_something_open() {
    let f = fix();
    assert!(naechstes(&f.v, tag("2026-11-01")).unwrap().is_none());
    let fertig = f.neu("Fertig", Some("2026-11-02"), &["1"]);
    f.neu("Vorbei", Some("2026-10-20"), &["1"]);
    f.neu("Ohne Frist", None, &["1"]);
    f.neu("Später", Some("2026-11-20"), &["1"]);
    let bald = f.neu("Bald", Some("2026-11-03"), &["1", "2"]);
    stand_setzen(&f.v, &fertig, "1", TeilStand::Allein, um("2026-11-01")).unwrap();
    let titel = |heute: &str| {
        naechstes(&f.v, tag(heute))
            .unwrap()
            .map(|(fach, b)| (fach, b.titel))
    };
    assert_eq!(titel("2026-11-01"), Some(("Optik".into(), "Bald".into())));

    // Solved with help is still open; only alone closes it.
    stand_setzen(&f.v, &bald, "1", TeilStand::Allein, um("2026-11-01")).unwrap();
    stand_setzen(&f.v, &bald, "2", TeilStand::Hilfe, um("2026-11-01")).unwrap();
    assert_eq!(titel("2026-11-01").unwrap().1, "Bald");
    stand_setzen(&f.v, &bald, "2", TeilStand::Allein, um("2026-11-01")).unwrap();
    assert_eq!(titel("2026-11-01").unwrap().1, "Später");
    assert!(titel("2026-11-21").is_none(), "a passed deadline is over");
}

#[test]
fn only_a_deadline_in_the_next_three_days_is_near() {
    let f = fix();
    let id = f.neu("Blatt", Some("2026-11-04"), &["1", "2"]);
    let nahe = |heute: &str| abgaben_nah(&f.v, tag(heute)).unwrap();
    assert!(nahe("2026-10-31").is_empty(), "four days are not near");
    assert_eq!(nahe("2026-11-01")[0].frist.tage, 3);
    assert_eq!(nahe("2026-11-01")[0].fach_titel, "Optik");
    assert_eq!(nahe("2026-11-04")[0].frist.tage, 0);
    assert!(nahe("2026-11-05").is_empty(), "a passed deadline is over");

    stand_setzen(&f.v, &id, "1", TeilStand::Allein, um("2026-11-01")).unwrap();
    assert_eq!(nahe("2026-11-01")[0].offen, 1);
    // Done with help still counts as something to look at before handing in.
    stand_setzen(&f.v, &id, "2", TeilStand::Hilfe, um("2026-11-01")).unwrap();
    assert_eq!(nahe("2026-11-01")[0].offen, 1);
    stand_setzen(&f.v, &id, "2", TeilStand::Allein, um("2026-11-02")).unwrap();
    assert!(nahe("2026-11-02").is_empty());
}

#[test]
fn the_last_answer_of_a_day_counts_and_a_slip_leaves_nothing() {
    let f = fix();
    let id = f.neu("Blatt", None, &["1"]);
    let m = |t: &str, s: TeilStand| {
        stand_setzen(&f.v, &id, "1", s, DateTime::parse_from_rfc3339(t).unwrap()).unwrap();
    };
    m("2026-11-01T10:00:00+01:00", TeilStand::Allein);
    m("2026-11-01T10:01:00+01:00", TeilStand::Offen);
    let log = log::read_all(&f.v.path("sitzungen")).unwrap().events;
    let a = antworten(&log);
    assert_eq!(a.len(), 1);
    assert_eq!(a[0].stand, TeilStand::Offen);
    assert_eq!(f.eines("2026-11-01").offen, 1);
    let stand = gehirn::lernstand::lernstand(&f.v, um("2026-11-01")).unwrap();
    assert!(stand.thema(f.thema).is_none_or(|t| t.staerke == 0.0));
}

/// A node on the topic and a sheet with one part on it.
fn mit_knoten(f: &Fix) -> (Id, String) {
    let k = Id::new();
    std::fs::create_dir_all(f.v.path("knoten")).unwrap();
    std::fs::write(
        f.v.path("knoten").join(format!("{k}-k.md")),
        format!(
            "---\nid: {k}\ntyp: knoten\nschema: 1\ntitel: Linsengleichung\nart: methode\naussage: a\nfach: {}\nthemen:\n- {}\n---\n",
            f.fach, f.thema
        ),
    )
    .unwrap();
    let id = blatt_schreiben(
        &f.v,
        &BlattEingabe {
            fach: f.fach.clone(),
            titel: Some("Blatt".into()),
            teilaufgaben: Some(vec![TeilEingabe {
                nr: "1".into(),
                themen: Some(vec![f.thema.to_string()]),
                ..Default::default()
            }]),
            ..Default::default()
        },
    )
    .unwrap();
    (k, id)
}

#[test]
fn alone_is_good_evidence_and_with_help_at_most_like_hard() {
    let staerke = |s: TeilStand| {
        let f = fix();
        let (k, id) = mit_knoten(&f);
        stand_setzen(&f.v, &id, "1", s, um("2026-11-01")).unwrap();
        let l = gehirn::lernstand::lernstand(&f.v, um("2026-11-01")).unwrap();
        l.knoten(k).unwrap().staerke
    };
    let (allein, hilfe) = (staerke(TeilStand::Allein), staerke(TeilStand::Hilfe));
    assert!(allein > hilfe, "{allein} {hilfe}");
    assert!(hilfe > 0.0);
}

#[test]
fn a_part_solved_with_help_comes_back_by_one_rule_everywhere() {
    let f = fix();
    let (_, id) = mit_knoten(&f);
    stand_setzen(&f.v, &id, "1", TeilStand::Hilfe, um("2026-11-01")).unwrap();
    // Alone the next day is still memory, so it changes nothing anywhere.
    stand_setzen(&f.v, &id, "1", TeilStand::Allein, um("2026-11-02")).unwrap();

    // Steering, the flag at the sheet and the list of the bridge say the same on every day.
    let dran = |t: &str| {
        let n = steuerung::lage(&f.v, um(t), None).unwrap().naechstes;
        let lage = n
            .iter()
            .any(|e| matches!(&e.ziel, SteuerZiel::Blatt { nr: Some(nr), .. } if nr == "1"));
        let liste = nochmal_rechnen(&f.v, tag(t)).unwrap();
        (
            lage,
            f.eines(t).teile[0].wieder,
            liste.iter().any(|n| n.dran),
        )
    };
    assert_eq!(dran("2026-11-02"), (false, false, false), "it waits first");
    assert_eq!(
        dran("2026-11-03"),
        (true, true, true),
        "two days after the help"
    );

    stand_setzen(&f.v, &id, "1", TeilStand::Allein, um("2026-11-03")).unwrap();
    assert_eq!(dran("2026-11-03"), (false, false, false));
}

#[test]
fn a_linked_lesson_takes_the_place_of_the_part() {
    let f = fix();
    let l = Id::new();
    let dir = f.ordner.join("lektionen");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join(format!("{l}-l.md")),
        format!(
            "---\nid: {l}\ntyp: lektion\nschema: 1\ntitel: Aufgabe\nfach: {}\nthema: {}\nrolle: uebung\n---\n## S {{#s-a verdeckt_ab=C}}\n\n:::frage\nWas?\n:::\n",
            f.fach, f.thema
        ),
    )
    .unwrap();
    let id = f.neu("Blatt", None, &["1"]);
    let pfad = f.datei(&id);
    let text = std::fs::read_to_string(&pfad).unwrap();
    std::fs::write(
        &pfad,
        text.replacen(
            "punkte: 1.0\n",
            &format!("punkte: 1.0\n  lektionen: [{l}]\n"),
            1,
        ),
    )
    .unwrap();
    stand_setzen(&f.v, &id, "1", TeilStand::Hilfe, um("2026-11-01")).unwrap();

    // With help is "hard" for FSRS (S = 1.2931): one day, as the task of the lesson.
    let lage = steuerung::lage(&f.v, um("2026-11-01"), None).unwrap();
    assert!(!lage.uebungen[0].dran, "{:?}", lage.uebungen);
    let lage = steuerung::lage(&f.v, um("2026-11-02"), None).unwrap();
    assert!(lage.uebungen[0].dran);
    assert_eq!(
        lage.uebungen[0].warum.as_deref(),
        Some("Lief zuletzt nicht rund.")
    );
    assert!(!lage
        .naechstes
        .iter()
        .any(|e| matches!(e.ziel, SteuerZiel::Blatt { .. })));
}

#[test]
fn the_topic_stays_hidden_until_the_first_answer() {
    let f = fix();
    let (_, id) = mit_knoten(&f);
    assert!(f.eines("2026-11-01").teile[0].themen.is_empty());
    stand_setzen(&f.v, &id, "1", TeilStand::Allein, um("2026-11-01")).unwrap();
    assert_eq!(f.eines("2026-11-01").teile[0].themen, [f.thema.to_string()]);
}

#[test]
fn notes_link_by_sheet_part_or_lesson_and_anything_else_is_no_link() {
    let f = fix();
    let id = f.neu("Blatt", None, &["1", "2"]);
    let notiz = |titel: &str, feld: &str| {
        let o = objekte::create(&f.v, Typ::Notiz, titel, None).unwrap();
        let text = std::fs::read_to_string(&o.path).unwrap();
        std::fs::write(&o.path, text.replacen("---\n", &format!("---\n{feld}"), 1)).unwrap();
    };
    notiz("Ganzes Blatt", &format!("aufgaben: [{id}]\n"));
    notiz("Nur Teil 2", &format!("aufgaben:\n- '{id}#2'\n"));
    notiz("Eine ID", &format!("aufgaben: {id}\n"));
    notiz("Kaputt", "aufgaben: {a: 1}\n");
    let b = f.eines("2026-11-01");
    // Sorted: notes are listed by ULID, and notes created within the same millisecond have a
    // random order, so comparing the raw order made this test flaky.
    let titel = |i: usize| -> Vec<&str> {
        let mut t: Vec<&str> = b.teile[i]
            .notizen
            .iter()
            .map(|n| n.titel.as_str())
            .collect();
        t.sort_unstable();
        t
    };
    assert_eq!(titel(0), ["Eine ID", "Ganzes Blatt"]);
    assert_eq!(titel(1), ["Eine ID", "Ganzes Blatt", "Nur Teil 2"]);
}

#[test]
fn the_own_approach_stays_and_the_last_one_counts() {
    let f = fix();
    let id = f.neu("Blatt", None, &["1"]);
    ansatz_setzen(&f.v, &id, "1", "Erst skizzieren", um("2026-11-01")).unwrap();
    ansatz_setzen(&f.v, &id, "1", "Mit Linsengleichung", um("2026-11-02")).unwrap();
    assert_eq!(
        f.eines("2026-11-02").teile[0].ansatz.as_deref(),
        Some("Mit Linsengleichung")
    );
    assert!(ansatz_setzen(&f.v, &id, "9", "x", um("2026-11-02")).is_err());
}

#[test]
fn a_sheet_kept_back_stays_hidden() {
    let f = fix();
    let id = f.neu("Blatt", Some("2026-11-02"), &["1"]);
    let pfad = f.datei(&id);
    stand_setzen(&f.v, &id, "1", TeilStand::Hilfe, um("2026-11-01")).unwrap();
    crate::altpruefung::markiere_unberuehrt(&pfad, true).unwrap();
    assert!(f.liste("2026-11-01").is_empty());
    assert!(abgaben_nah(&f.v, tag("2026-11-01")).unwrap().is_empty());
    assert!(nochmal_rechnen(&f.v, tag("2026-11-05")).unwrap().is_empty());
}

#[test]
fn known_is_alone_at_least_two_days_after_the_last_help() {
    let f = fix();
    let id = f.neu("Blatt 1", None, &["1", "2", "3"]);
    let setze = |nr: &str, s: TeilStand, t: &str| {
        stand_setzen(&f.v, &id, nr, s, um(t)).unwrap();
    };
    let liste = |heute: &str| -> Vec<(String, String, bool)> {
        nochmal_rechnen(&f.v, tag(heute))
            .unwrap()
            .into_iter()
            .map(|n| (n.nr, n.ab, n.dran))
            .collect()
    };
    let eintrag = |nr: &str, ab: &str, dran: bool| (nr.to_string(), ab.to_string(), dran);
    setze("1", TeilStand::Allein, "2026-11-01");
    setze("2", TeilStand::Hilfe, "2026-11-01");
    setze("3", TeilStand::Hilfe, "2026-11-02");
    assert_eq!(
        liste("2026-11-02"),
        [
            eintrag("2", "2026-11-03", false),
            eintrag("3", "2026-11-04", false)
        ]
    );
    let n = &nochmal_rechnen(&f.v, tag("2026-11-02")).unwrap()[0];
    assert_eq!(
        (n.titel.as_str(), n.fach_titel.as_str(), n.hilfe_am.as_str()),
        ("Blatt 1", "Optik", "2026-11-01")
    );

    // The next day the way is still remembered, not found.
    setze("2", TeilStand::Allein, "2026-11-02");
    assert_eq!(liste("2026-11-03")[0], eintrag("2", "2026-11-03", true));
    setze("2", TeilStand::Allein, "2026-11-03");
    assert_eq!(liste("2026-11-03"), [eintrag("3", "2026-11-04", false)]);

    // Help again later puts it back, from the last help on.
    setze("2", TeilStand::Hilfe, "2026-11-05");
    assert_eq!(liste("2026-11-05")[1], eintrag("2", "2026-11-07", false));
}

#[test]
fn help_from_the_tutor_stays_while_the_learners_own_slip_is_taken_back() {
    let f = fix();
    let id = f.neu("Blatt", None, &["1", "2", "3"]);
    let zeit = |t: &str| DateTime::parse_from_rfc3339(&format!("2026-11-01T{t}:00+01:00")).unwrap();
    // The learner's slip in the app: help, then alone the same day; nothing stays.
    stand_setzen(&f.v, &id, "1", TeilStand::Hilfe, zeit("10:00")).unwrap();
    stand_setzen(&f.v, &id, "1", TeilStand::Allein, zeit("10:01")).unwrap();
    // The tutor's help stays the answer of its day against the tutor's own later lines.
    stand_vom_tutor(&f.v, &id, "2", TeilStand::Hilfe, zeit("10:00")).unwrap();
    stand_vom_tutor(&f.v, &id, "2", TeilStand::Allein, zeit("11:00")).unwrap();
    stand_vom_tutor(&f.v, &id, "3", TeilStand::Hilfe, zeit("10:00")).unwrap();
    stand_vom_tutor(&f.v, &id, "3", TeilStand::Offen, zeit("11:00")).unwrap();
    let n: Vec<String> = nochmal_rechnen(&f.v, tag("2026-11-01"))
        .unwrap()
        .into_iter()
        .map(|n| n.nr)
        .collect();
    assert_eq!(n, ["2", "3"]);
    let stand: Vec<TeilStand> = f
        .eines("2026-11-01")
        .teile
        .iter()
        .map(|t| t.stand)
        .collect();
    assert_eq!(
        stand,
        [TeilStand::Allein, TeilStand::Hilfe, TeilStand::Hilfe]
    );
    let log = log::read_all(&f.v.path("sitzungen")).unwrap().events;
    let vom_tutor = log
        .iter()
        .filter(|e| e.get("quelle").is_some_and(|q| q == "tutor"));
    assert_eq!(vom_tutor.count(), 4);
}

#[test]
fn the_learner_corrects_a_wrong_help_of_the_tutor() {
    let f = fix();
    let id = f.neu("Blatt", None, &["1", "2"]);
    let zeit = |t: &str| DateTime::parse_from_rfc3339(&format!("2026-11-01T{t}:00+01:00")).unwrap();
    let stand = |nr: usize| f.eines("2026-11-01").teile[nr].stand;
    let liste = || -> Vec<String> {
        let n = nochmal_rechnen(&f.v, tag("2026-11-01")).unwrap();
        n.into_iter().map(|n| n.nr).collect()
    };
    // His own click after the tutor's help has the last word, alone or open.
    stand_vom_tutor(&f.v, &id, "1", TeilStand::Hilfe, zeit("10:00")).unwrap();
    stand_setzen(&f.v, &id, "1", TeilStand::Allein, zeit("10:05")).unwrap();
    stand_vom_tutor(&f.v, &id, "2", TeilStand::Hilfe, zeit("10:00")).unwrap();
    stand_setzen(&f.v, &id, "2", TeilStand::Offen, zeit("10:05")).unwrap();
    assert_eq!((stand(0), stand(1)), (TeilStand::Allein, TeilStand::Offen));
    assert!(liste().is_empty());

    // New help from the tutor after his click counts again.
    stand_vom_tutor(&f.v, &id, "1", TeilStand::Hilfe, zeit("10:10")).unwrap();
    assert_eq!(stand(0), TeilStand::Hilfe);
    assert_eq!(liste(), ["1"]);
    stand_vom_tutor(&f.v, &id, "1", TeilStand::Allein, zeit("10:20")).unwrap();
    assert_eq!(stand(0), TeilStand::Hilfe);
}

#[test]
fn a_sheet_changes_no_stage_and_no_lock() {
    let f = fix();
    let (k, id) = mit_knoten(&f);
    stand_setzen(&f.v, &id, "1", TeilStand::Allein, um("2026-11-01")).unwrap();
    assert!(!uebersicht::stand(&f.v)
        .unwrap()
        .contains_key(&k.to_string()));
    fortschritt::melde_stufe(&f.v, &k.to_string(), Stufe::C, "t").unwrap();
    assert_eq!(
        uebersicht::stand(&f.v).unwrap()[&k.to_string()].stufe,
        Stufe::C
    );
}

#[test]
fn a_priority_changes_nothing_on_sheets() {
    let f = fix();
    let id = f.neu("Blatt", Some("2026-11-02"), &["1"]);
    bearbeiten::setze_prio(&f.v, &f.fach, Some(uebersicht::Prio::Hoch)).unwrap();
    assert_eq!(f.eines("2026-11-01").id, id);
    bearbeiten::setze_prio(&f.v, &f.fach, None).unwrap();
    let u = uebersicht::faecher(&f.v, tag("2026-11-01")).unwrap();
    assert_eq!(u.faecher[0].prio, None);
}

#[test]
fn blaetter_stehen_nach_ihrer_nummer() {
    let mut titel = vec!["Blatt 10", "Blatt 2", "Blatt 1", "Extra"];
    titel.sort_by_key(|t| titel_schluessel(t));
    assert_eq!(titel, ["Blatt 1", "Blatt 2", "Blatt 10", "Extra"]);
}

/// 0.8.21, K3 (test points 14, 16, 22): each part shows where it stands on the whiteboard and
/// its kind; a part to understand never comes again, one to master does.
#[test]
fn parts_show_their_state_and_kind_and_only_parts_to_master_come_again() {
    let f = fix();
    let id = f.neu("Blatt 8", None, &["1a", "1b"]);
    blatt_schreiben(
        &f.v,
        &BlattEingabe {
            id: Some(id.clone()),
            fach: f.fach.clone(),
            link: Some("blatt8.pdf".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let logge = |e: serde_json::Value| {
        log::append(&f.v.path(LOG_DIR), "pc", e.as_object().unwrap().clone()).unwrap();
    };
    logge(
        serde_json::json!({"art": "wb_plan", "brett": "b", "plan": "P", "ablauf": "uebung",
        "blatt": "blatt8.pdf", "selbst": true, "t": "2026-11-01T10:00:00+01:00",
        "schritte": [{"titel": "Aufgabe 1", "teile": ["a) Bild", "b) Größe"]}]}),
    );
    logge(
        serde_json::json!({"art": "wb_teilaufgabe", "brett": "b", "plan": "P", "schritt": 0,
        "teil": 0, "hilfe": 0, "t": "2026-11-01T10:10:00+01:00"}),
    );
    logge(
        serde_json::json!({"art": "wb_erklaeren", "brett": "b", "plan": "P", "schritt": 0,
        "teil": 0, "urteil": "ohne_korrektur", "t": "2026-11-01T10:12:00+01:00"}),
    );
    logge(
        serde_json::json!({"art": "wb_ansatz", "brett": "b", "plan": "P", "schritt": 0,
        "teil": 1, "urteil": "gezeigt", "hilfe": 0, "grund": "zeitdruck",
        "t": "2026-11-01T10:20:00+01:00"}),
    );
    stand_setzen(&f.v, &id, "1b", TeilStand::Hilfe, um("2026-11-01")).unwrap();

    let b = f.eines("2026-11-10");
    assert_eq!(b.zweck, Zweck::Koennen);
    // Both parts are touched, 1b solved with help comes again: "Weitermachen" starts there.
    assert!(b.begonnen);
    assert_eq!(b.weiter.as_deref(), Some("1b"));
    let teil = |b: &Blatt, nr: &str| b.teile.iter().find(|t| t.nr == nr).unwrap().clone();
    assert_eq!(teil(&b, "1a").uebung, UebungStand::Erklaert);
    assert_eq!(teil(&b, "1b").uebung, UebungStand::Gezeigt);
    assert!(teil(&b, "1b").wieder);
    assert_eq!(nochmal_rechnen(&f.v, tag("2026-11-10")).unwrap().len(), 1);

    bearbeiten::setze_uebung_zweck(&f.v, &f.fach, Some(Zweck::Verstehen)).unwrap();
    let b = f.eines("2026-11-10");
    assert_eq!(b.zweck, Zweck::Verstehen);
    assert_eq!(teil(&b, "1b").zweck, Zweck::Verstehen);
    assert!(!teil(&b, "1b").wieder);
    assert!(nochmal_rechnen(&f.v, tag("2026-11-10")).unwrap().is_empty());
}

#[test]
fn weitermachen_starts_at_the_first_untouched_part() {
    let f = fix();
    let id = f.neu("Blatt 9", None, &["1a", "1b", "2"]);
    let b = f.eines("2026-11-10");
    assert!(!b.begonnen, "nothing done: a start, not a continue");
    assert_eq!(b.weiter.as_deref(), Some("1a"));

    stand_setzen(&f.v, &id, "1a", TeilStand::Allein, um("2026-11-01")).unwrap();
    let b = f.eines("2026-11-10");
    assert!(b.begonnen);
    assert_eq!(b.weiter.as_deref(), Some("1b"));

    for nr in ["1b", "2"] {
        stand_setzen(&f.v, &id, nr, TeilStand::Allein, um("2026-11-01")).unwrap();
    }
    assert_eq!(f.eines("2026-11-10").weiter, None, "nothing left");
}

#[test]
fn a_held_back_sheet_refuses_edits_and_answers() {
    let f = fix();
    let id = f.neu("Blatt", Some("2026-11-02"), &["1"]);
    crate::altpruefung::markiere_unberuehrt(&f.datei(&id), true).unwrap();
    let edit = BlattEingabe {
        id: Some(id.clone()),
        fach: f.fach.clone(),
        titel: Some("Umbenannt".into()),
        ..Default::default()
    };
    assert!(blatt_schreiben(&f.v, &edit).is_err());
    assert!(stand_setzen(&f.v, &id, "1", TeilStand::Allein, um("2026-11-01")).is_err());
    assert!(ansatz_setzen(&f.v, &id, "1", "Idee", um("2026-11-01")).is_err());
}

#[test]
fn blatt_schreiben_waits_for_its_file_lock() {
    let f = fix();
    let id = f.neu("Blatt", Some("2026-11-02"), &["1"]);
    let sperr_pfad =
        f.v.root()
            .join(crate::vault::LOCAL_DIR)
            .join("blaetter.lock");
    let sperre = crate::bruecke::sperre_an(&sperr_pfad, std::time::Duration::from_secs(2)).unwrap();
    let fertig = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let fertig_t = std::sync::Arc::clone(&fertig);
    let root = f.v.root().to_path_buf();
    let fach = f.fach.clone();
    let id_t = id.clone();
    let t = std::thread::spawn(move || {
        let v = Vault::open(&root).unwrap();
        let edit = BlattEingabe {
            id: Some(id_t),
            fach,
            titel: Some("Nach Sperre".into()),
            ..Default::default()
        };
        blatt_schreiben(&v, &edit).unwrap();
        fertig_t.store(true, std::sync::atomic::Ordering::SeqCst);
    });
    std::thread::sleep(std::time::Duration::from_millis(80));
    assert!(!fertig.load(std::sync::atomic::Ordering::SeqCst));
    drop(sperre);
    t.join().unwrap();
    assert!(fertig.load(std::sync::atomic::Ordering::SeqCst));
    assert_eq!(f.eines("2026-11-10").titel, "Nach Sperre");
}
