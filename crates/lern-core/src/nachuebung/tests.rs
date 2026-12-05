use super::*;
use crate::altpruefung::{Altaufgabe, Art};
use crate::probepruefung::{self, Fehlertyp};
use chrono::Local;

fn teil(nr: &str, punkte: f64, familie: Option<&str>) -> Teilaufgabe {
    Teilaufgabe {
        nr: nr.into(),
        punkte,
        typ: None,
        familie: familie.map(str::to_string),
        hauptknoten: None,
        themen: vec![],
        titel: Some(format!("Teil {nr}")),
        quelle: None,
        link: None,
        kapitel: vec![],
        lektionen: vec![],
        altaufgaben: vec![Altaufgabe {
            lektion: "L".into(),
            titel: "T".into(),
            aufgabe: format!("Berechne Größe {nr}."),
            loesung: Some("GEHEIMELOESUNG".into()),
            bilder: vec![],
        }],
    }
}

fn pruefung(teile: Vec<Teilaufgabe>) -> Pruefung {
    Pruefung {
        id: Id::new(),
        titel: "Klausur".into(),
        fach: None,
        datum: None,
        art: Art::Pruefung,
        dauer_min: Some(60),
        max: None,
        unberuehrt: false,
        teilaufgaben: teile,
        prof: None,
        quelle: None,
        link: None,
        notenschluessel: None,
        hilfsmittel: None,
        ki: None,
        ki_bestaetigt: None,
    }
}

fn fixture(p: &Pruefung, punkte: &[(&str, f64)]) -> (tempfile::TempDir, Vault, Id) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let probe = probepruefung::starte(&v, p, None).unwrap();
    probepruefung::gib_ab(&v, probe).unwrap();
    for (nr, pt) in punkte {
        let f = (*nr == "1").then_some(Fehlertyp::FaktorVorzeichen);
        probepruefung::korrigiere(&v, probe, p, nr, *pt, f, None).unwrap();
    }
    (dir, v, probe)
}

fn events(v: &Vault) -> Vec<Event> {
    log::read_all(&v.path("sitzungen")).unwrap().events
}

#[test]
fn only_corrected_parts_with_lost_points_are_chosen_biggest_loss_first() {
    let p = pruefung(vec![
        teil("1", 10.0, Some("Linse")),
        teil("2", 10.0, None),
        teil("3", 10.0, None),
        teil("4", 10.0, None),
    ]);
    // 4 is not corrected, 3 has full points.
    let (_d, v, probe) = fixture(&p, &[("1", 7.0), ("2", 2.0), ("3", 10.0)]);
    let l = auswahl(&events(&v), probe, &p).unwrap();
    let nrn: Vec<&str> = l.iter().map(|t| t.nr.as_str()).collect();
    assert_eq!(nrn, ["2", "1"]);
    assert_eq!(l[1].verloren, 3.0);
    assert_eq!(l[1].familie.as_deref(), Some("Linse"));
    assert_eq!(l[1].fehler, Some(Fehlertyp::FaktorVorzeichen));
}

#[test]
fn a_round_is_short() {
    let teile: Vec<_> = (1..=8).map(|i| teil(&i.to_string(), 4.0, None)).collect();
    let p = pruefung(teile);
    let punkte: Vec<(String, f64)> = (1..=8).map(|i| (i.to_string(), 0.0)).collect();
    let refs: Vec<(&str, f64)> = punkte.iter().map(|(n, x)| (n.as_str(), *x)).collect();
    let (_d, v, probe) = fixture(&p, &refs);
    assert_eq!(auswahl(&events(&v), probe, &p).unwrap().len(), MAX_TEILE);
}

#[test]
fn the_order_holds_the_finished_data_but_never_the_solution() {
    let p = pruefung(vec![teil("1", 10.0, Some("Linse"))]);
    let (_d, v, probe) = fixture(&p, &[("1", 4.0)]);
    let a = auftrag_aus(&events(&v), probe, &p, "1").unwrap();
    assert!(a.contains("Linse") && a.contains("Faktor oder Vorzeichen"));
    assert!(a.contains("4 von 10") && a.contains("nachuebung_bewerten"));
    assert!(a.contains("Berechne Größe 1."));
    assert!(!a.contains("GEHEIMELOESUNG"));
}

#[test]
fn a_part_without_lost_points_has_no_follow_up() {
    let p = pruefung(vec![teil("1", 10.0, None), teil("2", 10.0, None)]);
    let (_d, v, probe) = fixture(&p, &[("1", 10.0)]);
    assert!(auftrag_aus(&events(&v), probe, &p, "1").is_err());
    assert!(auftrag_aus(&events(&v), probe, &p, "2").is_err());
    let t = Local::now().fixed_offset();
    assert!(bewerten_aus(&v, t, &events(&v), probe, &p, "1", "allein").is_err());
}

#[test]
fn a_verdict_is_logged_and_shows_in_the_list() {
    let p = pruefung(vec![teil("1", 10.0, None)]);
    let (_d, v, probe) = fixture(&p, &[("1", 3.0)]);
    let t = Local::now().fixed_offset();
    assert!(bewerten_aus(&v, t, &events(&v), probe, &p, "1", "super").is_err());
    bewerten_aus(&v, t, &events(&v), probe, &p, "1", "nachfrage").unwrap();
    let l = auswahl(&events(&v), probe, &p).unwrap();
    assert_eq!(l[0].nachuebt.as_deref(), Some("nachfrage"));
    // The log line is what the Lernstand reads.
    let n = events(&v)
        .into_iter()
        .find(|e| text(e, "art") == Some(ART))
        .unwrap();
    assert_eq!(text(&n, "nr"), Some("1"));
    assert_eq!(wert("nachfrage"), Some(0.6));
}

#[test]
fn a_withheld_exam_is_refused() {
    let mut p = pruefung(vec![teil("1", 10.0, None)]);
    assert!(freigegeben(&p).is_ok());
    p.unberuehrt = true;
    assert!(freigegeben(&p).is_err());
}
