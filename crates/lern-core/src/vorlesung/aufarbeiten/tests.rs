//! Working a lecture through: the plan, where he stands, the card limits. Made-up lecture.

use super::*;
use crate::objekte::{self, Typ};
use crate::vorlesung::{self, marker_erledigen, marker_setzen, Abschnitt, Quelle, Stueck, Was};

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    vo: Vorlesung,
    thema: String,
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fid = fach.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(fid)).unwrap();
    let abschnitt = |sekunde, titel: Option<&str>| Abschnitt {
        sekunde,
        titel: titel.map(str::to_string),
        themen: Vec::new(),
    };
    let vo = Vorlesung {
        id: Id::new(),
        fach: fid.to_string(),
        titel: "VO 03 · 14.10.".into(),
        nummer: 3,
        datum: tag("2026-10-14"),
        dauer: 5400,
        quelle: Quelle::Datei,
        modell: Some("test".into()),
        stuecke: vec![Stueck {
            sekunde: 0,
            text: "Linsen.".into(),
        }],
        abschnitte: vec![
            abschnitt(0, Some("Einstieg")),
            abschnitt(1200, None),
            abschnitt(3000, Some("Schluss")),
        ],
        kandidaten: Vec::new(),
        text_bis: None,
    };
    vorlesung::schreiben(&v, &vo).unwrap();
    Fix {
        _dir: dir,
        v,
        vo,
        thema: thema.id().unwrap().to_string(),
    }
}

fn karte(f: &Fix, frage: &str) -> NeueKarte {
    NeueKarte {
        art: "formel".into(),
        thema: f.thema.clone(),
        frage: frage.into(),
        loesung: Some("$\\frac1f=\\frac1g+\\frac1b$".into()),
        ..NeueKarte::default()
    }
}

#[test]
fn the_whole_lecture_is_the_plan_one_step_per_section() {
    let f = fix();
    let p = plan(&f.vo).unwrap();
    let namen: Vec<&str> = p.schritte.iter().map(|s| s.titel.as_str()).collect();
    assert_eq!(namen, ["Einstieg", "Abschnitt 2 ab 0:20:00", "Schluss"]);
    assert_eq!(p.titel, "VO 03 · 14.10. aufarbeiten");
    // A lecture not cut yet is one step.
    let mut roh = f.vo.clone();
    roh.abschnitte.clear();
    assert_eq!(plan(&roh).unwrap().schritte.len(), 1);
}

#[test]
fn a_marker_hangs_in_the_section_it_was_set_in() {
    let f = fix();
    assert_eq!(abschnitt_von(&f.vo, 0), 0);
    assert_eq!(abschnitt_von(&f.vo, 1199), 0);
    assert_eq!(abschnitt_von(&f.vo, 1200), 1);
    assert_eq!(abschnitt_von(&f.vo, 5000), 2);
}

#[test]
fn he_goes_on_where_the_log_says_and_a_marker_stays_open_until_ticked() {
    let f = fix();
    let a = marker_setzen(&f.v, f.vo.id, Was::NichtVerstanden, 100, "Brennweite").unwrap();
    let b = marker_setzen(&f.v, f.vo.id, Was::Merken, 1300, "").unwrap();
    let s = stand(&f.v, &f.vo, tag("2026-12-06")).unwrap();
    assert_eq!(
        (
            s.offen.len(),
            s.offen[0].marker.id,
            s.offen[1].abschnitt,
            s.noch_heute
        ),
        (2, a.id, 1, 5)
    );
    marker_erledigen(&f.v, f.vo.id, a.id, true).unwrap();
    // The next day, in a new call: the first marker is gone, the second is next.
    let s = stand(&f.v, &f.vo, tag("2026-12-07")).unwrap();
    assert_eq!((s.offen[0].marker.id, s.erledigt), (b.id, 1));
}

#[test]
fn two_cards_a_marker_and_five_a_day() {
    let f = fix();
    let ids: Vec<Id> = (0..4)
        .map(|i| {
            marker_setzen(&f.v, f.vo.id, Was::NichtVerstanden, 10 + i, "")
                .unwrap()
                .id
        })
        .collect();
    let heute = tag("2026-12-06");
    let neu = |n: usize| {
        let fragen = [
            "Wie lautet die Linsengleichung für dünne Linsen?",
            "Was bedeutet eine negative Bildweite?",
            "Wann gilt die achsennahe Näherung der Strahlen?",
            "Wie berechnet sich die Vergrößerung einer Abbildung?",
            "Welche Strahlen konstruiert man am Brennpunkt?",
            "Warum wirkt eine dicke Linse anders als eine dünne?",
            "Wie hängt die Brennweite vom Material ab?",
        ];
        karte(&f, fragen[n])
    };
    let a = karte_anlegen(&f.v, &f.vo, ids[0], &neu(0), heute).unwrap();
    assert_eq!((a.noch_heute, a.noch_am_marker), (4, 1));
    karte_anlegen(&f.v, &f.vo, ids[0], &neu(1), heute).unwrap();
    let voll = karte_anlegen(&f.v, &f.vo, ids[0], &neu(2), heute).unwrap_err();
    assert!(voll.to_string().contains("2 Karten"), "{voll}");
    karte_anlegen(&f.v, &f.vo, ids[1], &neu(3), heute).unwrap();
    karte_anlegen(&f.v, &f.vo, ids[1], &neu(4), heute).unwrap();
    karte_anlegen(&f.v, &f.vo, ids[2], &neu(5), heute).unwrap();
    let tag_voll = karte_anlegen(&f.v, &f.vo, ids[3], &neu(6), heute).unwrap_err();
    assert!(
        tag_voll.to_string().contains("Heute sind schon 5"),
        "{tag_voll}"
    );
    // The next day the count starts again, and the marker stays open.
    let s = stand(&f.v, &f.vo, tag("2026-12-07")).unwrap();
    assert_eq!(s.noch_heute, 5);
    assert_eq!(s.offen.len(), 4);
}

#[test]
fn a_card_that_exists_is_not_made_again_and_a_ticked_marker_takes_none() {
    let f = fix();
    let m = marker_setzen(&f.v, f.vo.id, Was::Merken, 5, "").unwrap();
    let heute = tag("2026-12-06");
    let frage = "Wie lautet die Linsengleichung für dünne Linsen?";
    karte_anlegen(&f.v, &f.vo, m.id, &karte(&f, frage), heute).unwrap();
    let doppelt = karte_anlegen(
        &f.v,
        &f.vo,
        m.id,
        &karte(&f, "Linsengleichung dünne Linsen: wie lautet sie?"),
        heute,
    )
    .unwrap_err();
    assert!(doppelt.to_string().contains("gibt es schon"), "{doppelt}");
    // Another topic is no duplicate.
    assert!(karten::aehnliche_karte(&f.v, "anderes", frage)
        .unwrap()
        .is_none());
    marker_erledigen(&f.v, f.vo.id, m.id, true).unwrap();
    let zu = karte_anlegen(
        &f.v,
        &f.vo,
        m.id,
        &karte(&f, "Etwas ganz anderes über Spiegel?"),
        heute,
    )
    .unwrap_err();
    assert!(zu.to_string().contains("abgehakt"), "{zu}");
}

#[test]
fn the_start_tile_has_head_sections_markers_to_dos_ideas_and_exam_notes() {
    use crate::vorlesung::{Kandidat, KandidatArt};
    let mut f = fix();
    f.vo.kandidaten = vec![
        Kandidat {
            art: KandidatArt::Pruefungsinfo,
            sekunde: 3000,
            text: "Linsengleichung kommt dran.".into(),
        },
        Kandidat {
            art: KandidatArt::Todo,
            sekunde: 4800,
            text: "Blatt 3 abgeben".into(),
        },
    ];
    vorlesung::schreiben(&f.v, &f.vo).unwrap();
    marker_setzen(&f.v, f.vo.id, Was::NichtVerstanden, 100, "Brennweite").unwrap();
    marker_setzen(&f.v, f.vo.id, Was::Todo, 200, "Blatt lesen").unwrap();
    marker_setzen(&f.v, f.vo.id, Was::Idee, 300, "Linse bauen").unwrap();
    let fertig = marker_setzen(&f.v, f.vo.id, Was::Merken, 400, "").unwrap();
    marker_erledigen(&f.v, f.vo.id, fertig.id, true).unwrap();
    let k = startkachel(&f.v, &vorlesung::abschnitte::lesen(&f.v, f.vo.id).unwrap()).unwrap();
    assert_eq!((k.nummer, k.dauer.as_str()), (3, "1:30:00"));
    assert_eq!(
        k.abschnitte,
        ["Einstieg", "Abschnitt 2 ab 0:20:00", "Schluss"]
    );
    assert_eq!(
        k.marker.len(),
        1,
        "a ticked marker and the to-do and idea are not in it"
    );
    assert_eq!((k.todos.len(), k.ideen.len()), (1, 1));
    assert_eq!((k.pruefungsinfos.len(), k.todo_kandidaten.len()), (1, 1));
}
