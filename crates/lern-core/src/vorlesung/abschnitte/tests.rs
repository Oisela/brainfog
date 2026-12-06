//! Against a made-up lecture text: no model, the answers are written by hand.

use super::*;
use crate::objekte::{self, Typ};
use crate::vorlesung::{self, Quelle, Stueck};

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    id: Id,
    thema: String,
}

fn heute() -> NaiveDate {
    "2026-12-06".parse().unwrap()
}

/// A lecture of 90 minutes on thin lenses with two topics in its subject.
fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fid = fach.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(fid)).unwrap();
    let id = Id::new();
    let vo = Vorlesung {
        id,
        fach: fid.to_string(),
        titel: "VO 03 · 14.10.".into(),
        nummer: 3,
        datum: "2026-10-14".parse().unwrap(),
        dauer: 5400,
        quelle: Quelle::Datei,
        modell: Some("test".into()),
        stuecke: [
            (0, "Guten Morgen, heute dünne Linsen."),
            (600, "Die Linsengleichung gilt achsennah."),
            (3000, "Zur Prüfung: Linsengleichung kommt sicher dran."),
            (4800, "Bis nächste Woche Blatt 3 abgeben."),
        ]
        .map(|(sekunde, text)| Stueck {
            sekunde,
            text: text.into(),
        })
        .to_vec(),
        abschnitte: Vec::new(),
        kandidaten: Vec::new(),
        text_bis: None,
    };
    vorlesung::schreiben(&v, &vo).unwrap();
    Fix {
        _dir: dir,
        v,
        id,
        thema: thema.id().unwrap().to_string(),
    }
}

#[test]
fn the_call_sees_topics_and_text_with_seconds() {
    let f = fix();
    let a = auftrag(&f.v, f.id, heute()).unwrap();
    assert!(
        a.kontext.contains(&format!("- {}: Linsen", f.thema)),
        "{}",
        a.kontext
    );
    assert!(a.kontext.contains("[0:10:00] Die Linsengleichung"));
    assert!(a.kontext.contains("90 Minuten"));
}

#[test]
fn a_lecture_without_text_is_not_sent() {
    let f = fix();
    let mut v = lesen(&f.v, f.id).unwrap();
    v.stuecke.clear();
    v.modell = None;
    vorlesung::schreiben(&f.v, &v).unwrap();
    assert!(auftrag(&f.v, f.id, heute()).is_err());
}

#[test]
fn only_what_fits_is_kept_and_the_first_section_starts_at_zero() {
    let f = fix();
    let a = auftrag(&f.v, f.id, heute()).unwrap();
    let eingabe = json!({
        "abschnitte": [
            {"titel": "Begrüßung", "sekunde": 12, "themen": [f.thema, f.thema, "erfunden"]},
            {"titel": "", "sekunde": 300},
            {"titel": "Linsengleichung", "sekunde": 600, "themen": [f.thema]},
            {"titel": "Zurück in der Zeit", "sekunde": 500},
            {"titel": "Nach dem Ende", "sekunde": 6000},
            {"titel": "Schluss", "sekunde": 4800},
        ],
        "kandidaten": [
            {"art": "pruefungsinfo", "sekunde": 3000, "text": "Linsengleichung kommt dran."},
            {"art": "pruefungsinfo", "sekunde": 3000, "text": "Linsengleichung kommt dran."},
            {"art": "todo", "sekunde": 4800, "text": "Blatt 3 abgeben"},
            {"art": "todo", "sekunde": 9999, "text": "Nach dem Ende"},
            {"art": "unsinn", "sekunde": 1, "text": "x"},
            {"art": "todo", "sekunde": 1, "text": "  "},
        ],
    });
    let g = annehmen(&a, &eingabe).unwrap();
    let kurz: Vec<(u32, Option<&str>, usize)> = g
        .abschnitte
        .iter()
        .map(|a| (a.sekunde, a.titel.as_deref(), a.themen.len()))
        .collect();
    assert_eq!(
        kurz,
        [
            (0, Some("Begrüßung"), 1),
            (600, Some("Linsengleichung"), 1),
            (4800, Some("Schluss"), 0)
        ]
    );
    assert_eq!(g.kandidaten.len(), 2);
    assert_eq!(g.kandidaten[1].art, KandidatArt::Todo);
}

#[test]
fn at_most_fifteen_sections_and_nothing_usable_is_an_error() {
    let f = fix();
    let a = auftrag(&f.v, f.id, heute()).unwrap();
    let viele: Vec<Value> = (0..30)
        .map(|i| json!({"titel": format!("A{i}"), "sekunde": i * 100}))
        .collect();
    let g = annehmen(&a, &json!({"abschnitte": viele})).unwrap();
    assert_eq!(g.abschnitte.len(), MAX_ABSCHNITTE);
    assert!(annehmen(&a, &json!({"abschnitte": []})).is_err());
    assert!(annehmen(&a, &json!({"abschnitte": [{"titel": "", "sekunde": 0}]})).is_err());
    assert!(annehmen(&a, &json!({})).is_err());
}

#[test]
fn without_a_model_every_ten_minutes_and_never_more_than_fifteen() {
    let g = ohne_modell(5400);
    assert_eq!(g.abschnitte.len(), 9);
    assert_eq!(g.abschnitte[1].sekunde, 600);
    assert!(g.abschnitte.iter().all(|a| a.titel.is_none()));
    // 4 hours: 15 sections of 16 minutes.
    let lang = ohne_modell(4 * 3600);
    assert_eq!(lang.abschnitte.len(), 15);
    assert_eq!(lang.abschnitte[1].sekunde, 960);
    assert_eq!(ohne_modell(0).abschnitte.len(), 1);
    assert_eq!(ohne_modell(600).abschnitte.len(), 1);
}

#[test]
fn the_result_lies_in_the_file_and_replaces_the_one_before() {
    let f = fix();
    let a = auftrag(&f.v, f.id, heute()).unwrap();
    let g = annehmen(
        &a,
        &json!({"abschnitte": [{"titel": "Alles", "sekunde": 0, "themen": [f.thema]}],
                "kandidaten": [{"art": "todo", "sekunde": 4800, "text": "Blatt 3"}]}),
    )
    .unwrap();
    speichern(&f.v, f.id, g.clone()).unwrap();
    let v = lesen(&f.v, f.id).unwrap();
    assert_eq!((v.abschnitte, v.kandidaten), (g.abschnitte, g.kandidaten));
    assert!(vorlesung::pruefe(&f.v).unwrap().1.is_empty());
    speichern(&f.v, f.id, ohne_modell(5400)).unwrap();
    let v = lesen(&f.v, f.id).unwrap();
    assert_eq!(v.abschnitte.len(), 9);
    assert!(v.kandidaten.is_empty());
}

#[test]
fn the_check_names_wrong_sections_in_the_file() {
    let f = fix();
    let mut v = lesen(&f.v, f.id).unwrap();
    v.abschnitte = vec![
        Abschnitt {
            sekunde: 5,
            titel: Some("A".into()),
            themen: vec![],
        },
        Abschnitt {
            sekunde: 5,
            titel: Some(" ".into()),
            themen: vec![],
        },
        Abschnitt {
            sekunde: 9000,
            titel: None,
            themen: vec![],
        },
    ];
    let fehler = vorlesung::pruefe_vorlesung(&v);
    assert_eq!(fehler.len(), 4, "{fehler:?}");
}
