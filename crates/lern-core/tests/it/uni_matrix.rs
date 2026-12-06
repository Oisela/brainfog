//! The university comes first, whatever a subject happens to carry. This walks through every
//! combination of what can make a subject a subject and checks the three places where that
//! decides something: the order, the round of cards and the overall picture.

use chrono::{DateTime, FixedOffset, NaiveDate};
use lern_core::fortschritt::{self, Stufe};
use lern_core::objekte::{self, Typ};
use lern_core::{karten, log, steuerung, uebersicht, Id, Vault};
use serde_json::json;

const FELDER: [&str; 7] = [
    "termin",
    "pruefer",
    "ects",
    "altpruefung",
    "ki_probe",
    "blatt",
    "uni",
];

fn heute() -> NaiveDate {
    "2026-11-01".parse().unwrap()
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-01T12:00:00+01:00").unwrap()
}

struct Fach {
    id: Id,
    ordner: std::path::PathBuf,
    methode: Id,
    karte: Id,
}

fn pruefung(ordner: &std::path::Path, art: &str) {
    let id = Id::new();
    let dir = ordner.join("pruefungen");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join(format!("{id}-p.md")),
        format!("---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: P\nart: {art}\n---\n"),
    )
    .unwrap();
}

fn knoten(v: &Vault, fach: Id, thema: Id, art: &str) -> Id {
    let id = Id::new();
    std::fs::create_dir_all(v.path("knoten")).unwrap();
    std::fs::write(
        v.path("knoten").join(format!("{id}-k.md")),
        format!(
            "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: K {id}\nart: {art}\naussage: a\nfach: {fach}\nthemen:\n- {thema}\n---\n$x$\n"
        ),
    )
    .unwrap();
    id
}

/// A subject with one topic whose cards are free, so the round has something of it to offer.
fn fach(v: &Vault, titel: &str, kopf: &str) -> Fach {
    let f = objekte::create(v, Typ::Fach, titel, None).unwrap();
    let id = f.id().unwrap();
    let text = std::fs::read_to_string(&f.path).unwrap();
    std::fs::write(&f.path, text.replacen("---\n", &format!("---\n{kopf}"), 1)).unwrap();
    let thema = objekte::create(v, Typ::Thema, "T", Some(id)).unwrap();
    let thema = thema.id().unwrap();
    let methode = knoten(v, id, thema, "methode");
    let karte = knoten(v, id, thema, "formel");
    Fach {
        id,
        ordner: f.path.parent().unwrap().to_path_buf(),
        methode,
        karte,
    }
}

fn kopf(gesetzt: &[&str]) -> String {
    let mut k = String::new();
    for (feld, zeile) in [
        ("termin", "datum: 2026-12-01\n"),
        ("pruefer", "prof: Beispiel\n"),
        ("ects", "ects: 6\n"),
        ("uni", "uni: true\n"),
    ] {
        if gesetzt.contains(&feld) {
            k.push_str(zeile);
        }
    }
    k
}

fn pruefe(gesetzt: &[&str]) {
    let name = gesetzt.join("+");
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    // A past exam: it stands behind every exam to come and before every field.
    let vorbei = fach(&v, "Vorbei", "datum: 2026-10-01\n");
    let x = fach(&v, "X", &kopf(gesetzt));
    for (feld, art) in [
        ("altpruefung", "pruefung"),
        ("ki_probe", "ki_probe"),
        ("blatt", "uebung"),
    ] {
        if gesetzt.contains(&feld) {
            pruefung(&x.ordner, art);
        }
    }
    for f in [&vorbei, &x] {
        fortschritt::melde_stufe(&v, &f.methode.to_string(), Stufe::A, "t").unwrap();
    }
    // One new card a day: it shows who goes first.
    std::fs::write(v.path("lernzeit.json"), "{\"karten_neue\": 1}\n").unwrap();

    let gebiet = !["termin", "pruefer", "altpruefung", "uni"]
        .iter()
        .any(|f| gesetzt.contains(f));

    let u = uebersicht::faecher(&v, heute()).unwrap().faecher;
    let zeile = u.iter().find(|f| f.id == x.id.to_string()).unwrap();
    assert_eq!(zeile.gebiet, gebiet, "{name}");
    let erste = if gebiet { &vorbei.id } else { &x.id };
    assert_eq!(u[0].id, erste.to_string(), "order of {name}");

    let runde = karten::wiederholen_heute(&v, jetzt()).unwrap();
    let vorn = if gebiet { &vorbei.karte } else { &x.karte };
    let ids: Vec<String> = runde.karten.iter().map(|k| k.id.clone()).collect();
    assert_eq!(ids, [vorn.to_string()], "round of {name}");

    // A node of X that failed on two days is a weakness.
    for tag in ["2026-10-29", "2026-10-30"] {
        let e = json!({"art":"review","karte":x.karte.to_string(),"note":1,"quelle":"karte",
                       "hinweise":0,"sitzung":"R","t":format!("{tag}T09:00:00+01:00")});
        log::append(&v.path("reviews"), "pc", e.as_object().unwrap().clone()).unwrap();
    }
    let alle = steuerung::lage(&v, jetzt(), None).unwrap();
    assert_eq!(
        alle.schwaechen.is_empty(),
        gebiet,
        "overall picture of {name}"
    );
    // On its own page a field works like any subject.
    let eigene = steuerung::lage(&v, jetzt(), Some(&x.id.to_string())).unwrap();
    assert_eq!(eigene.schwaechen.len(), 1, "own page of {name}");
}

#[test]
fn every_combination_keeps_university_first() {
    for maske in 0u32..(1 << FELDER.len()) {
        let gesetzt: Vec<&str> = FELDER
            .iter()
            .enumerate()
            .filter(|(i, _)| maske & (1 << i) != 0)
            .map(|(_, f)| *f)
            .collect();
        pruefe(&gesetzt);
    }
}
