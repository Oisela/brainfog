use std::fs;
use std::path::Path;

use super::*;
use crate::objekte::{self, Typ};
use crate::Id;

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-11T10:00:00+01:00").unwrap()
}

fn objekt(pfad: &Path, typ: &str, id: Id, titel: &str, rest: &str) {
    fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    fs::write(
        pfad,
        format!("---\nid: {id}\ntyp: {typ}\nschema: 1\ntitel: {titel}\n{rest}---\n"),
    )
    .unwrap();
}

fn stand(koennen: Koennen, belege: u32) -> KnotenStand {
    KnotenStand {
        koennen,
        belege,
        gewissheit: Gewissheit::Belegt,
        ..KnotenStand::default()
    }
}

#[test]
fn every_status_has_its_rule() {
    use AbschnittStatus::*;
    let (kaum, gelesen) = (stand(Koennen::Kaum, 0), stand(Koennen::Kaum, 2));
    let (wackelig, sitzt) = (stand(Koennen::Wackelig, 3), stand(Koennen::Sitzt, 6));
    assert_eq!(status(&[], false), NichtVorbereitet);
    // A learning path without nodes: prepared, but the state cannot say anything yet.
    assert_eq!(status(&[], true), Offen);
    assert_eq!(status(&[&kaum, &kaum], true), Offen);
    assert_eq!(status(&[&kaum, &gelesen], true), Erklaert);
    assert_eq!(status(&[&kaum, &wackelig, &sitzt], true), Geuebt);
    assert_eq!(status(&[&sitzt, &sitzt], true), Sitzt);
    // Strong but with too little evidence behind it: not yet „sitzt“.
    let unsicher = KnotenStand {
        gewissheit: Gewissheit::Unsicher,
        ..sitzt.clone()
    };
    assert_eq!(status(&[&sitzt, &unsicher], true), Geuebt);
}

fn abschnitt(nr: &str, status: AbschnittStatus) -> StandAbschnitt {
    StandAbschnitt {
        nr: nr.into(),
        titel: nr.into(),
        quelle: None,
        seiten: None,
        knoten: Vec::new(),
        lektionen: Vec::new(),
        status,
        verdeckt: false,
    }
}

#[test]
fn chapters_count_where_their_sections_stand() {
    use AbschnittStatus::*;
    let k = kapitel(vec![
        abschnitt("1.1", Sitzt),
        abschnitt("1.2", Sitzt),
        abschnitt("2.1", Geuebt),
        abschnitt("2.2", Erklaert),
        abschnitt("2.3", NichtVorbereitet),
        abschnitt("3", NichtVorbereitet),
    ]);
    let nr: Vec<&str> = k.iter().map(|k| k.nr.as_str()).collect();
    assert_eq!(nr, ["1", "2", "3"]);
    assert!(k[0].vorbereitet);
    assert_eq!((k[0].sitzt, k[0].abschnitte.len()), (2, 2));
    assert_eq!(
        (
            k[1].geuebt,
            k[1].erklaert,
            k[1].nicht_vorbereitet,
            k[1].sitzt
        ),
        (1, 1, 1, 0)
    );
    assert!(!k[2].vorbereitet);
}

#[test]
fn a_subject_without_a_plan_has_an_empty_list() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let s = abschnitte(&v, &f.id().unwrap().to_string(), jetzt()).unwrap();
    assert_eq!((s.titel, s.kapitel.len()), (None, 0));
}

#[test]
fn sections_get_their_nodes_and_paths_but_a_hidden_exam_shows_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fach = f.id().unwrap();
    let ordner = f.path.parent().unwrap().to_path_buf();
    let (skript, sose) = (Id::new(), Id::new());
    let q = |id, datei: &str| {
        objekt(
            &v.path("quellen").join(format!("{id}.md")),
            "quelle",
            id,
            datei,
            &format!("datei: {datei}\n"),
        )
    };
    q(skript, "Skript.pdf");
    q(sose, "sose.pdf");
    let (linse, fernrohr, geheim) = (Id::new(), Id::new(), Id::new());
    let k = |id: Id, titel: &str, quelle: &str| {
        objekt(
            &v.path("knoten").join(format!("{id}.md")),
            "knoten",
            id,
            titel,
            &format!("fach: {fach}\nquellen: ['{quelle}']\n"),
        )
    };
    k(linse, "Linsengleichung", &format!("quelle:{skript}#S85"));
    k(fernrohr, "Vergrößerung", "");
    k(geheim, "Geheime Aufgabe", &format!("quelle:{sose}#S2"));
    objekt(
        &ordner.join("lektionen/l.md"),
        "lektion",
        Id::new(),
        "Linsen lernen",
        &format!("fach: {fach}\nknoten: [{linse}]\n"),
    );
    // Kept back in another subject, and only a part names the PDF.
    let anderes = objekte::create(&v, Typ::Fach, "Mechanik", None).unwrap();
    let anderes_id = anderes.id().unwrap();
    objekt(
        &anderes.path.parent().unwrap().join("pruefungen/sose.md"),
        "pruefung",
        Id::new(),
        "SoSe",
        &format!("fach: {anderes_id}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  link: sose.pdf#page=2\n  hauptknoten: {geheim}\n"),
    );
    fs::write(
        ordner.join(super::super::DATEI),
        format!(
            "---\nid: {}\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {fach}\nabschnitte:\n\
- nr: '4.2'\n  titel: Dünne Linsen\n  seiten: 81-94\n  link: skript.pdf#page=81\n\
- nr: '4.3'\n  titel: Fernrohr\n  knoten: [{fernrohr}, KEINEID]\n\
- nr: '5.1'\n  titel: Prismen\n  seiten: 95-99\n  link: skript.pdf#page=95\n\
- nr: 'A'\n  titel: Altprüfung\n  link: sose.pdf#page=1\n  seiten: 1-3\n---\n",
            Id::new()
        ),
    )
    .unwrap();

    let s = abschnitte(&v, &fach.to_string(), jetzt()).unwrap();
    assert_eq!(s.titel.as_deref(), Some("Skript"));
    let nr: Vec<&str> = s.kapitel.iter().map(|k| k.nr.as_str()).collect();
    assert_eq!(nr, ["4", "5", "A"]);
    let vier = &s.kapitel[0];
    let titel =
        |a: &StandAbschnitt| -> Vec<String> { a.knoten.iter().map(|k| k.titel.clone()).collect() };
    // Pages 81-94 and a node on page 85 belong together.
    assert_eq!(titel(&vier.abschnitte[0]), ["Linsengleichung"]);
    assert_eq!(vier.abschnitte[0].lektionen[0].titel, "Linsen lernen");
    // `knoten` in the plan names a node directly; what is no node falls away.
    assert_eq!(titel(&vier.abschnitte[1]), ["Vergrößerung"]);
    // Nothing shown yet: prepared, open.
    assert_eq!(vier.offen, 2);
    assert!(!s.kapitel[1].vorbereitet);
    assert_eq!(
        s.kapitel[1].abschnitte[0].status,
        AbschnittStatus::NichtVorbereitet
    );
    let alt = &s.kapitel[2].abschnitte[0];
    assert!(alt.verdeckt);
    assert!(alt.knoten.is_empty() && alt.lektionen.is_empty());
    assert_eq!(alt.status, AbschnittStatus::NichtVorbereitet);
    let json = serde_json::to_string(&s).unwrap();
    assert!(!json.contains("Geheime Aufgabe"), "{json}");
}
