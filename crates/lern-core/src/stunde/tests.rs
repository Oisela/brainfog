use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use serde_json::{json, Value};

use super::*;
use crate::objekte::{self, Typ};
use crate::{log, testvault, Id};

fn um(t: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&format!("{t}T12:00:00+01:00")).unwrap()
}

fn leer() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn logge(v: &Vault, e: Value) {
    logge_auf(v, "pc", e);
}

fn logge_auf(v: &Vault, geraet: &str, e: Value) {
    let Value::Object(m) = e else { panic!() };
    log::append(&v.path("sitzungen"), geraet, m).unwrap();
}

#[test]
fn an_empty_vault_gives_an_empty_package() {
    let (_d, v) = leer();
    assert_eq!(
        start(&v, um("2026-11-11"), None).unwrap(),
        Stunde::default()
    );
}

#[test]
fn a_subject_with_nothing_to_do_says_nothing() {
    let (_d, v) = leer();
    let f = objekte::create(&v, Typ::Fach, "Leer", None).unwrap();
    let s = start(&v, um("2026-11-11"), Some(&f.id().unwrap().to_string())).unwrap();
    assert_eq!(s, Stunde::default());
}

#[test]
fn the_example_vault_has_lesson_sheet_and_fits_a_prompt() {
    let tmp = tempfile::tempdir().unwrap();
    let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    let jetzt = um("2026-11-11");
    let v = testvault::erzeuge(&beispiel, &tmp.path().join("v"), jetzt).unwrap();
    let s = start(&v, jetzt, None).unwrap();

    // The lesson was left halfway yesterday, at step 3.
    let w = s.weiter.as_ref().unwrap();
    assert_eq!(w.nummer, 3, "{w:?}");
    assert!(w.schritt.is_some());
    // The sheet is due in two days, three parts are not done alone.
    let b = s.blatt.as_ref().unwrap();
    assert_eq!((b.frist.tage, b.offen), (2, 3), "{b:?}");
    assert!(
        matches!(
            s.wege[..2],
            [Weg::Weiter { .. }, Weg::Blatt { dauer_min: None }]
        ),
        "{:?}",
        s.wege
    );
    assert!(s.dran.is_some());
    // A second sheet like a real one, with tasks, hints and its PDF where the core finds it.
    let blaetter = crate::objekte::list(&v, crate::objekte::Typ::Pruefung)
        .unwrap()
        .0;
    let optik = blaetter
        .iter()
        .find(|o| o.titel() == "Optik Blatt 2 (Test)")
        .unwrap();
    assert_eq!(optik.doc.get_str("link"), Some(testvault::OPTIK_PDF));
    let roh = std::fs::read_to_string(&optik.path).unwrap();
    assert!(
        roh.contains("hinweise:") && roh.contains("Brewster"),
        "{roh}"
    );
    assert!(crate::pdf::fund(&v, testvault::OPTIK_PDF)
        .unwrap()
        .is_some());

    let text = serde_json::to_string(&s).unwrap();
    assert!(text.len() < 1500, "{} Zeichen: {text}", text.len());
}

#[test]
fn long_away_is_said() {
    let (_d, v) = leer();
    logge(
        &v,
        json!({"art":"start","modus":"lern","lektion":"L1","sitzung":"S1","t":"2026-10-01T18:00:00+01:00"}),
    );
    let s = start(&v, um("2026-11-11"), None).unwrap();
    assert_eq!(
        s.hinweise,
        ["Lange nicht da: die letzte Lernsitzung ist 41 Tage her."]
    );
}

/// A subject with an exam date four weeks ahead, its one topic at stage A and an exam kept back:
/// the button of the subject leads to the mock exam of that exam.
fn mit_zurueckgehaltener_pruefung(v: &Vault) -> String {
    let fach = objekte::create(v, Typ::Fach, "Gitarre", None).unwrap();
    let id = fach.id().unwrap();
    let ordner = fach.path.parent().unwrap().to_path_buf();
    let text = std::fs::read_to_string(&fach.path).unwrap();
    std::fs::write(
        &fach.path,
        text.replacen("---\n", "---\ndatum: 2026-12-09\n", 1),
    )
    .unwrap();
    let thema = objekte::create(v, Typ::Thema, "Akkorde", Some(id))
        .unwrap()
        .id()
        .unwrap();
    let k = Id::new();
    std::fs::write(
        v.path("knoten").join(format!("{k}-k.md")),
        format!("---\nid: {k}\ntyp: knoten\nschema: 1\ntitel: Griff\nart: methode\nfach: {id}\nthemen:\n- {thema}\n---\n$x$\n"),
    )
    .unwrap();
    crate::fortschritt::melde_stufe(v, &k.to_string(), crate::fortschritt::Stufe::A, "t").unwrap();
    pruefung(&ordner, id);
    id.to_string()
}

fn pruefung(ordner: &Path, fach: Id) {
    let p = Id::new();
    let d = ordner.join("pruefungen");
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(
        d.join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Geheimklausur\nfach: {fach}\nart: pruefung\n\
             dauer_min: 60\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\n"
        ),
    )
    .unwrap();
}

#[test]
fn an_exam_kept_back_is_never_named() {
    let (_d, v) = leer();
    let fach = mit_zurueckgehaltener_pruefung(&v);
    let jetzt = um("2026-11-11");
    // Without the filter the button names the exam.
    let j = steuerung::jetzt(&v, jetzt, &fach).unwrap().jetzt.unwrap();
    assert!(matches!(j.ziel, SteuerZiel::Probe { .. }), "{j:?}");

    let s = start(&v, jetzt, None).unwrap();
    let text = serde_json::to_string(&s).unwrap();
    assert!(!text.contains("Geheim"), "{text}");
    assert_eq!(s.dran, None);
    assert_eq!(
        s.hinweise,
        ["Eine Probeprüfung steht an; sie startet in der App."]
    );
    let p = s.pruefung.unwrap();
    assert_eq!(
        (p.datum, p.tage_bis),
        (NaiveDate::from_ymd_opt(2026, 12, 9).unwrap(), 28)
    );
}

fn einstieg(nummer: usize, schritte: usize) -> Einstieg {
    Einstieg {
        lektion: "L".into(),
        titel: "T".into(),
        schritt: None,
        nummer,
        schritte,
        sicher: false,
    }
}

fn schritt(sitzung: &str, t: &str) -> Event {
    let Value::Object(m) = json!({"art":"schritt","sitzung":sitzung,"t":t}) else {
        panic!()
    };
    m
}

#[test]
fn the_step_time_is_measured_or_not_given() {
    let t = |m: u32, s: u32| format!("2026-11-10T18:{m:02}:{s:02}+01:00");
    // Four gaps of 60 s: one short of a number.
    let mut ev: Vec<Event> = (0..5).map(|i| schritt("S1", &t(i, 0))).collect();
    assert_eq!(schrittdauer(&ev), None);
    // A fifth of 120 s; a gap of 11 minutes is a break and does not count.
    ev.push(schritt("S1", &t(6, 0)));
    ev.push(schritt("S1", &t(17, 30)));
    assert_eq!(schrittdauer(&ev), Some(72.0));
    // A session with a jump only ran through its steps.
    let mut mit_sprung: Vec<Event> = (0..8).map(|i| schritt("S2", &t(30 + i, 1))).collect();
    let Value::Object(sp) = json!({"art":"sprung","sitzung":"S2","t":t(40, 0)}) else {
        panic!()
    };
    mit_sprung.push(sp);
    assert_eq!(schrittdauer(&mit_sprung), None);

    // Steps 3 to 10 are open: 8 × 72 s = 9.6, so 10 minutes.
    assert_eq!(minuten(&einstieg(3, 10), 72.0), Some(10));
    assert_eq!(minuten(&einstieg(1, 1), 5.0), Some(1));
    assert_eq!(minuten(&einstieg(1, 0), 72.0), None);
}

#[test]
fn the_way_on_carries_its_measured_time() {
    let tmp = tempfile::tempdir().unwrap();
    let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    let jetzt = um("2026-11-11");
    let v = testvault::erzeuge(&beispiel, &tmp.path().join("v"), jetzt).unwrap();
    let ohne = start(&v, jetzt, None).unwrap();
    let w = ohne.weiter.clone().unwrap();
    // Six steps of two minutes in an older session on a laptop.
    for i in 0..6 {
        logge_auf(
            &v,
            "laptop",
            json!({"art":"schritt","sitzung":"ALT","lektion":"x","t":format!("2026-11-01T10:{:02}:00+01:00", 2 * i)}),
        );
    }
    let s = start(&v, jetzt, None).unwrap();
    let erwartet = ((w.schritte + 1 - w.nummer) as u32) * 2;
    assert_eq!(
        s.wege[0],
        Weg::Weiter {
            dauer_min: Some(erwartet)
        }
    );
}

#[test]
fn today_done_counts_both_devices_and_the_day_of_each_event() {
    let (_d, v) = leer();
    let tutor = |v: &Vault, geraet: &str, sitzung: &str, thema: &str, t: &str| {
        logge_auf(
            v,
            geraet,
            json!({"art":"tutor_start","sitzung":sitzung,"thema":thema,"t":t}),
        );
    };
    // Yesterday late, and today just after midnight on a device two hours ahead: that instant
    // is still yesterday here, but its own day is today.
    tutor(&v, "pc", "S1", "Gestern", "2026-11-10T23:30:00+01:00");
    tutor(
        &v,
        "laptop",
        "S2",
        "Kurz nach Mitternacht",
        "2026-11-11T00:30:00+02:00",
    );
    tutor(&v, "pc", "S3", "Mittag", "2026-11-11T11:00:00+01:00");
    // Later than now (a clock ahead) is not done yet.
    tutor(&v, "laptop", "S4", "Später", "2026-11-11T15:00:00+01:00");
    // A free chat is talk, not learning.
    logge(
        &v,
        json!({"art":"tutor_start","modus":"frei","sitzung":"S5","thema":"Plaudern","t":"2026-11-11T10:00:00+01:00"}),
    );
    let s = start(&v, um("2026-11-11"), None).unwrap();
    let titel: Vec<&str> = s.heute_gemacht.iter().map(|c| c.titel.as_str()).collect();
    assert_eq!(titel, ["Mittag", "Kurz nach Mitternacht"]);
}

#[test]
fn today_done_names_no_task_of_an_exam_kept_back() {
    let (_d, v) = leer();
    let fach = objekte::create(&v, Typ::Fach, "Gitarre", None).unwrap();
    let ordner = fach.path.parent().unwrap().to_path_buf();
    let l = Id::new();
    let lektionen = ordner.join("lektionen");
    std::fs::create_dir_all(&lektionen).unwrap();
    std::fs::write(
        lektionen.join(format!("{l}-l.md")),
        format!(
            "---\nid: {l}\ntyp: lektion\nschema: 1\ntitel: Geheimaufgabe\nrolle: altaufgabe\n---\n"
        ),
    )
    .unwrap();
    let p = Id::new();
    std::fs::create_dir_all(ordner.join("pruefungen")).unwrap();
    std::fs::write(
        ordner.join("pruefungen").join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\nunberuehrt: true\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {l}\n---\n"
        ),
    )
    .unwrap();
    logge(
        &v,
        json!({"art":"start","modus":"lern","lektion":l.to_string(),"sitzung":"S1","t":"2026-11-11T10:00:00+01:00"}),
    );
    // Neither the chronicle of the brain nor the start package may leak a held-back exam lesson.
    let alle = chronik::chronik(&v, um("2026-11-11"), 10).unwrap();
    assert!(alle.is_empty(), "{alle:?}");
    let s = start(&v, um("2026-11-11"), None).unwrap();
    assert!(s.heute_gemacht.is_empty(), "{:?}", s.heute_gemacht);
}
