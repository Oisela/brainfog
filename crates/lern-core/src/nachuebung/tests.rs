use super::*;
use crate::altpruefung::{Altaufgabe, Art};
use crate::probepruefung::{self, Fehlertyp};
use crate::steuerung;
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
        ausschnitt: None,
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

/// A vault with a topic that must be known, one variant of it and a part on that topic.
fn mit_kette() -> (tempfile::TempDir, Vault, Pruefung, Id) {
    kette_mit(true)
}

/// Without the variant the chain offers the start of the old task.
fn kette_mit(variante: bool) -> (tempfile::TempDir, Vault, Pruefung, Id) {
    use crate::karten::{self, Aenderung, NeueKarte};
    use crate::objekte::{self, Typ};
    use crate::stufen::{self, Wer, Wichtigkeit};
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", fach.id()).unwrap();
    let tid = thema.id().unwrap();
    let t = Local::now().fixed_offset();
    stufen::setzen(
        &v,
        t,
        &tid.to_string(),
        Some(Wichtigkeit::Muss),
        Wer::Nutzer,
    )
    .unwrap();
    let mut aufgabe = objekte::create(&v, Typ::Lektion, "Bildweite", fach.id()).unwrap();
    aufgabe.doc.set("thema", tid.to_string());
    aufgabe.doc.set("rolle", "uebung");
    crate::frontmatter::write(&aufgabe.path, &aufgabe.doc).unwrap();
    let aid = aufgabe.id().unwrap().to_string();
    let mut teil = teil("1", 10.0, Some("Linse"));
    teil.themen = vec![tid.to_string()];
    if !variante {
        // An old start, long ago and shown: the task is due again.
        let brett = bretter::anlegen(&v, "Früher", None, None, None).unwrap().id;
        let e = serde_json::json!({"art": "wb_ansatz", "brett": brett, "aufgabe": aid,
            "thema": tid.to_string(), "urteil": "gezeigt", "hilfe": 2});
        let Value::Object(e) = e else { unreachable!() };
        bretter::protokoll::schreibe(&v, e, t - chrono::Duration::days(40)).unwrap();
        return (dir, v, pruefung(vec![teil]), tid);
    }
    karten::anlegen(
        &v,
        &NeueKarte {
            art: "variante".into(),
            thema: tid.to_string(),
            frage: "Gegeben b und g, gesucht f.".into(),
            ansatz: Some("Linsengleichung umstellen".into()),
            loesung: Some("f = 20 cm".into()),
            bezug: Some(aid),
            aenderung: Some(Aenderung::Getauscht),
            niveau: Some(2),
        },
        None,
    )
    .unwrap();
    (dir, v, pruefung(vec![teil]), tid)
}

fn probe_mit(v: &Vault, p: &Pruefung, punkte: f64) -> Id {
    let probe = probepruefung::starte(v, p, None).unwrap();
    probepruefung::gib_ab(v, probe).unwrap();
    probepruefung::korrigiere(
        v,
        probe,
        p,
        "1",
        punkte,
        Some(Fehlertyp::FaktorVorzeichen),
        None,
    )
    .unwrap();
    probe
}

#[test]
fn the_order_is_a_step_of_the_chain_with_the_finished_data_and_no_solution() {
    let (_d, v, p, _) = mit_kette();
    let probe = probe_mit(&v, &p, 4.0);
    let t = Local::now().fixed_offset();
    let a = auftrag_aus(&v, t, &events(&v), probe, &p, "1").unwrap();
    assert!(a.contains("Linse") && a.contains("Faktor oder Vorzeichen"));
    assert!(a.contains("4 von 10") && a.contains("nachuebung_bewerten"));
    // The variant comes from the chain, not from the tutor; its answer stays for his verdict only.
    assert!(a.contains("Gegeben b und g, gesucht f."));
    assert!(a.contains("Wie fängst du hier an?"));
}

#[test]
fn a_verdict_goes_to_the_chain_and_to_the_family() {
    let (_d, v, p, tid) = mit_kette();
    let probe = probe_mit(&v, &p, 3.0);
    let t = Local::now().fixed_offset();
    assert!(bewerten_aus(&v, t, &events(&v), probe, &p, "1", "super", None, None).is_err());
    bewerten_aus(&v, t, &events(&v), probe, &p, "1", "nachfrage", None, None).unwrap();
    // The chain has the review of the variant, the family has its own line.
    let k = steuerung::kette(&v, t, tid).unwrap();
    assert_eq!(k.stand.variante, steuerung::KettenGlied::Geschafft);
    let l = auswahl(&events(&v), probe, &p).unwrap();
    assert_eq!(l[0].nachuebt.as_deref(), Some("nachfrage"));
    let n = events(&v)
        .into_iter()
        .find(|e| text(e, "art") == Some(ART))
        .unwrap();
    assert_eq!(text(&n, "nr"), Some("1"));
    assert_eq!(wert("nachfrage"), Some(0.6));
}

/// FX1, B9: `themen` of a part may hold the title of the topic (docs/format/abdeckung.md), not
/// only its ID; the follow-up finds the topic by it.
#[test]
fn a_part_whose_topic_stands_as_a_title_has_a_follow_up() {
    let (_d, v, mut p, _) = mit_kette();
    p.teilaufgaben[0].themen = vec!["linsen".into()];
    let probe = probe_mit(&v, &p, 4.0);
    let t = Local::now().fixed_offset();
    let a = auftrag_aus(&v, t, &events(&v), probe, &p, "1").unwrap();
    assert!(a.contains("Gegeben b und g, gesucht f."), "{a}");
}

#[test]
fn a_part_without_lost_points_or_without_a_topic_has_no_follow_up() {
    let (_d, v, p, _) = mit_kette();
    let probe = probe_mit(&v, &p, 10.0);
    let t = Local::now().fixed_offset();
    assert!(auftrag_aus(&v, t, &events(&v), probe, &p, "1").is_err());
    assert!(bewerten_aus(&v, t, &events(&v), probe, &p, "1", "allein", None, None).is_err());
    // Lost points, but no topic to take a step from: refused, nothing logged.
    let p2 = pruefung(vec![teil("1", 10.0, None)]);
    let (_d2, v2, probe2) = fixture(&p2, &[("1", 2.0)]);
    let e = events(&v2);
    assert!(auftrag_aus(&v2, t, &e, probe2, &p2, "1").is_err());
    assert!(bewerten_aus(&v2, t, &e, probe2, &p2, "1", "allein", None, None).is_err());
    assert!(!events(&v2).iter().any(|e| text(e, "art") == Some(ART)));
}

#[test]
fn a_withheld_exam_is_refused() {
    let mut p = pruefung(vec![teil("1", 10.0, None)]);
    assert!(freigegeben(&p).is_ok());
    p.unberuehrt = true;
    assert!(freigegeben(&p).is_err());
}

/// KB4: a second click on a start goes on with the same whiteboard, and the verdict is booked on
/// the step that was asked, not on one chosen anew.
#[test]
fn a_second_click_goes_on_with_the_same_order_until_the_verdict() {
    let (_d, v, p, _) = kette_mit(false);
    let probe = probe_mit(&v, &p, 4.0);
    let t = Local::now().fixed_offset();
    let erster = auftrag_aus(&v, t, &events(&v), probe, &p, "1").unwrap();
    let zweiter = auftrag_aus(&v, t, &events(&v), probe, &p, "1").unwrap();
    assert_eq!(erster, zweiter, "same step, same whiteboard");
    let auftraege = || {
        events(&v)
            .into_iter()
            .filter(|e| text(e, "art") == Some(ART_AUFTRAG))
            .collect::<Vec<_>>()
    };
    let a = auftraege();
    assert_eq!(a.len(), 1);
    assert!(a[0].get("brett").is_some() && a[0]["ansatz"] == true);
    let (wahl, brett) = offener_auftrag(&events(&v), probe, "1").unwrap();
    assert_eq!(brett.as_deref(), text(&a[0], "brett"));
    bewerten_aus(
        &v,
        t,
        &events(&v),
        probe,
        &p,
        "1",
        "allein",
        brett.as_deref(),
        Some("so"),
    )
    .unwrap();
    let urteil = events(&v)
        .into_iter()
        .find(|e| text(e, "art") == Some(ART))
        .unwrap();
    assert_eq!(text(&urteil, "schritt"), Some(wahl.schritt.as_str()));
    // After the verdict the order is closed; the next click chooses again.
    assert!(offener_auftrag(&events(&v), probe, "1").is_none());
}
