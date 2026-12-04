use std::fs;
use std::path::Path;

use super::*;

fn schreibe(pfad: &Path, text: &str) {
    fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    fs::write(pfad, text).unwrap();
}

fn objekt(pfad: &Path, typ: &str, id: Id, titel: &str, rest: &str) {
    schreibe(
        pfad,
        &format!("---\nid: {id}\ntyp: {typ}\nschema: 1\ntitel: {titel}\n{rest}---\n"),
    );
}

fn titel(v: &[AbdeckungVerweis]) -> Vec<&str> {
    v.iter().map(|x| x.titel.as_str()).collect()
}

#[test]
fn script_and_exams_against_learning_paths() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fach = f.id().unwrap();
    let ordner = f.path.parent().unwrap().to_path_buf();
    let t = |titel| {
        objekte::create(&v, Typ::Thema, titel, Some(fach))
            .unwrap()
            .id()
            .unwrap()
    };
    let (linsen, fernrohr, geschichte) = (t("Linsen"), t("Fernrohr"), t("Geschichte"));

    let (quelle, knoten) = (Id::new(), Id::new());
    objekt(
        &v.path("quellen").join(format!("{quelle}.md")),
        "quelle",
        quelle,
        "Skript",
        "datei: Skript.pdf\n",
    );
    objekt(
        &v.path("knoten").join(format!("{knoten}.md")),
        "knoten",
        knoten,
        "Vergrößerung",
        &format!("fach: {fach}\nquellen: ['quelle:{quelle}#S82']\n"),
    );

    let lektion = |titel: &str, rest: String| {
        objekt(
            &ordner.join("lektionen").join(format!("{titel}.md")),
            "lektion",
            Id::new(),
            titel,
            &format!("fach: {fach}\n{rest}"),
        );
    };
    lektion("Linsengleichung", format!("thema: {linsen}\n"));
    lektion(
        "Fernrohr bauen",
        format!("thema: {fernrohr}\nknoten: [{knoten}]\n"),
    );
    lektion("Fernrohre früher", format!("thema: {geschichte}\n"));
    // A task is no learning path: it neither covers nor stands alone.
    lektion(
        "Übung Linse",
        format!("thema: {geschichte}\nrolle: uebung\n"),
    );

    schreibe(
        &ordner.join(leseplan::DATEI),
        &format!(
            "---\nid: {}\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {fach}\nabschnitte:\n\
- nr: '1'\n  titel: Dünne Linsen\n  themen: [{linsen}]\n\
- nr: '2'\n  titel: Lupe\n  seiten: 80-85\n  link: skript.pdf#page=80\n\
- nr: '3'\n  titel: Prismen\n  seiten: 86-90\n  link: skript.pdf#page=86\n---\n",
            Id::new()
        ),
    );
    let pruefung = |titel: &str, extra: &str, teile: &str| {
        objekt(
            &ordner.join("pruefungen").join(format!("{titel}.md")),
            "pruefung",
            Id::new(),
            titel,
            &format!("fach: {fach}\nart: pruefung\n{extra}teilaufgaben:\n{teile}"),
        );
    };
    pruefung(
        "März",
        "datum: 2025-03-01\n",
        &format!("- nr: '1'\n  punkte: 4\n  themen: [Linsen]\n- nr: '2'\n  punkte: 6\n  hauptknoten: {knoten}\n- nr: '3'\n  punkte: 5\n"),
    );
    // Kept back for a mock exam: its parts must not show anywhere.
    pruefung(
        "Juni",
        "datum: 2025-06-01\nunberuehrt: true\n",
        "- nr: '9'\n  punkte: 9\n",
    );
    // AI probe: must not show anywhere.
    objekt(
        &ordner.join("pruefungen/Probe.md"),
        "pruefung",
        Id::new(),
        "Probe",
        &format!("fach: {fach}\nart: ki_probe\ndatum: 2025-05-01\nteilaufgaben:\n- nr: 'P1'\n  punkte: 3\n"),
    );
    // Exercise sheet: counted as uebung, does not increase pruefungen count.
    objekt(
        &ordner.join("pruefungen/Blatt.md"),
        "pruefung",
        Id::new(),
        "Blatt 1",
        &format!("fach: {fach}\nart: uebung\ndatum: 2025-04-01\nteilaufgaben:\n- nr: 'B1'\n  punkte: 2\n  themen: [Linsen]\n"),
    );

    let a = abdeckung(&v, &fach.to_string(), "2026-11-06".parse().unwrap()).unwrap();
    assert!(a.leseplan);
    assert_eq!(a.pruefungen, 1);
    let deckt: Vec<Vec<&str>> = a.abschnitte.iter().map(|x| titel(&x.lernpfade)).collect();
    assert_eq!(
        deckt,
        [vec!["Linsengleichung"], vec!["Fernrohr bauen"], vec![]]
    );
    assert_eq!(titel(&a.abschnitte[0].themen), ["Linsen"]);
    let deckt: Vec<(&str, bool, Vec<&str>)> = a
        .teilaufgaben
        .iter()
        .map(|x| (x.nr.as_str(), x.uebung, titel(&x.lernpfade)))
        .collect();
    assert_eq!(
        deckt,
        [
            ("1", false, vec!["Linsengleichung"]),
            ("2", false, vec!["Fernrohr bauen"]),
            ("3", false, vec![]),
            ("B1", true, vec!["Linsengleichung"]),
        ]
    );
    assert_eq!(titel(&a.teilaufgaben[0].themen), ["Linsen"]);
    assert_eq!(titel(&a.teilaufgaben[1].themen), Vec::<&str>::new());
    assert_eq!(titel(&a.teilaufgaben[3].themen), ["Linsen"]);
    assert_eq!(titel(&a.nur_lernpfad), ["Fernrohre früher"]);
}

#[test]
fn nothing_to_compare_means_no_path_stands_alone() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fach = f.id().unwrap();
    let ordner = f.path.parent().unwrap();
    objekt(
        &ordner.join("lektionen/l.md"),
        "lektion",
        Id::new(),
        "Allein",
        &format!("fach: {fach}\n"),
    );
    let a = abdeckung(&v, &fach.to_string(), "2026-11-06".parse().unwrap()).unwrap();
    assert!(!a.leseplan && a.abschnitte.is_empty() && a.teilaufgaben.is_empty());
    assert!(a.nur_lernpfad.is_empty());
    assert!(abdeckung(&v, &Id::new().to_string(), "2026-11-06".parse().unwrap()).is_err());
}

#[test]
fn pages_start_at_the_link_and_run_as_long_as_seiten() {
    let abschnitt = |seiten: Option<&str>, link: Option<&str>| LeseAbschnitt {
        nr: "1".into(),
        titel: "A".into(),
        art: Default::default(),
        quelle: None,
        seiten: seiten.map(Into::into),
        link: link.map(Into::into),
        minuten: None,
        themen: vec![],
        knoten: vec![],
        optional: false,
        gelesen: false,
        am: None,
    };
    let s = |seiten, link| seiten_von(&abschnitt(seiten, link));
    assert_eq!(
        s(Some("3-5"), Some("ordner/s.pdf#page=10")),
        Some(("s.pdf".into(), 10, 12))
    );
    assert_eq!(s(Some("81"), Some("s.pdf")), Some(("s.pdf".into(), 81, 81)));
    assert_eq!(
        s(Some("81–94"), Some("s.pdf")),
        Some(("s.pdf".into(), 81, 94))
    );
    assert_eq!(
        s(Some("Kap. 4, 81-94"), Some("s.pdf")),
        Some(("s.pdf".into(), 81, 94))
    );
    assert_eq!(s(None, Some("s.pdf#page=7")), Some(("s.pdf".into(), 7, 7)));
    assert_eq!(s(None, Some("s.pdf")), None);
    assert_eq!(s(Some("1-2"), Some("https://example.org/s.pdf")), None);
    assert_eq!(s(Some("1-2"), None), None);
}
