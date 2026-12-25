//! The page "Vorlesungen" against a made-up lecture and a made-up sound file.

use super::*;
use crate::objekte::{self, Typ};
use crate::vorlesung::{self, marker_setzen, Abschnitt, Quelle, Stueck, Was};

struct Fix {
    _dir: tempfile::TempDir,
    ton: tempfile::TempDir,
    v: Vault,
    vo: Vorlesung,
}

fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let vo = Vorlesung {
        id: Id::new(),
        fach: fach.id().unwrap().to_string(),
        titel: "VO 03 · 14.10.".into(),
        nummer: 3,
        datum: "2026-10-14".parse().unwrap(),
        dauer: 3600,
        quelle: Quelle::Mikro,
        modell: Some("test".into()),
        stuecke: [
            (0, "Heute geht es um dünne Linsen."),
            (400, "Die Linsengleichung gilt nur achsennah."),
            (1300, "Zur Prüfung: die LINSENGLEICHUNG kommt sicher dran."),
            (3000, "Bis nächste Woche Blatt 3."),
        ]
        .map(|(sekunde, text)| Stueck {
            sekunde,
            text: text.into(),
        })
        .to_vec(),
        abschnitte: vec![
            Abschnitt {
                sekunde: 0,
                titel: Some("Einstieg".into()),
                themen: vec![],
            },
            Abschnitt {
                sekunde: 1200,
                titel: None,
                themen: vec![],
            },
        ],
        kandidaten: vec![],
        text_bis: None,
    };
    vorlesung::schreiben(&v, &vo).unwrap();
    Fix {
        _dir: dir,
        ton: tempfile::tempdir().unwrap(),
        v,
        vo,
    }
}

#[test]
fn the_text_stands_in_sections_and_a_marker_in_the_one_it_was_set_in() {
    let f = fix();
    marker_setzen(&f.v, f.vo.id, Was::NichtVerstanden, 500, "Warum achsennah?").unwrap();
    marker_setzen(&f.v, f.vo.id, Was::Todo, 3100, "Blatt 3").unwrap();
    let a = ansicht(&f.v, f.vo.id, f.ton.path()).unwrap();
    let titel: Vec<&str> = a.abschnitte.iter().map(|x| x.titel.as_str()).collect();
    assert_eq!(titel, ["Einstieg", "Abschnitt 2"]);
    let stuecke: Vec<usize> = a.abschnitte.iter().map(|x| x.stuecke.len()).collect();
    assert_eq!(stuecke, [2, 2]);
    assert_eq!(a.abschnitte[0].marker[0].was, "nicht_verstanden");
    assert_eq!(a.abschnitte[1].marker[0].text, "Blatt 3");
    assert_eq!(a.zeile.marker_offen, 2);
    // Not cut yet: one section with everything.
    let mut roh = f.vo.clone();
    roh.abschnitte.clear();
    vorlesung::schreiben(&f.v, &roh).unwrap();
    let a = ansicht(&f.v, f.vo.id, f.ton.path()).unwrap();
    assert_eq!((a.abschnitte.len(), a.abschnitte[0].stuecke.len()), (1, 4));
}

#[test]
fn the_search_finds_every_case_and_names_the_section() {
    let f = fix();
    let t = suche(&f.v, f.vo.id, " linsengleichung ").unwrap();
    assert_eq!(
        t.iter()
            .map(|x| (x.sekunde, x.abschnitt))
            .collect::<Vec<_>>(),
        [(400, 1), (1300, 2)]
    );
    assert!(t[1].auszug.to_lowercase().contains("linsengleichung"));
    assert!(suche(&f.v, f.vo.id, "  ").unwrap().is_empty());
    assert!(suche(&f.v, f.vo.id, "Spiegel").unwrap().is_empty());
}

/// The excerpts of a search in a lecture with only these pieces.
fn auszuege(texte: &[&str], gesucht: &str) -> Vec<String> {
    let mut f = fix();
    f.vo.stuecke = (0..)
        .zip(texte)
        .map(|(sekunde, text)| Stueck {
            sekunde,
            text: (*text).into(),
        })
        .collect();
    vorlesung::schreiben(&f.v, &f.vo).unwrap();
    suche(&f.v, f.vo.id, gesucht)
        .unwrap()
        .into_iter()
        .map(|t| t.auszug)
        .collect()
}

#[test]
fn the_search_needs_no_umlauts_and_no_sharp_s() {
    // The last one is a decomposed umlaut: `a` + U+0308.
    let texte = ["Die Wärme", "Zur Übung", "Eine Größe", "Die Wa\u{308}rme"];
    for (gesucht, gefunden) in [
        ("warme", vec![texte[0], texte[3]]),
        ("WÄRME", vec![texte[0], texte[3]]),
        ("wa\u{308}rme", vec![texte[0], texte[3]]),
        ("ubung", vec![texte[1]]),
        ("grosse", vec![texte[2]]),
        ("GRÖẞE", vec![texte[2]]),
        ("größe", vec![texte[2]]),
        // Only the second half of the `ß`.
        ("se", vec![texte[2]]),
    ] {
        assert_eq!(auszuege(&texte, gesucht), gefunden, "{gesucht}");
    }
    assert_eq!(auszuege(&["Die Masse, die Strasse"], "Straße").len(), 1);
    // A lone accent folds to nothing and must not match everything.
    assert!(auszuege(&texte, "\u{308}").is_empty());
    // Lower case writes the last sigma of a word differently.
    assert_eq!(auszuege(&["Das ς am Ende"], "Σ").len(), 1);
}

#[test]
fn the_excerpt_starts_at_the_hit_even_after_letters_that_change_their_length() {
    for davor in ["ß", "İ", "ä", "a\u{308}", "ẞ", "😀", "ae", "oe", "ue"] {
        let text = format!(
            "{}{}Wärme{}",
            davor.repeat(200),
            "x".repeat(30),
            "y".repeat(200)
        );
        let soll = format!("{}Wärme{}", "x".repeat(30), "y".repeat(85));
        assert_eq!(
            auszuege(&[&text], "warme"),
            [soll.as_str()],
            "warme after {davor}"
        );
        assert_eq!(
            auszuege(&[&text], "waerme"),
            [soll.as_str()],
            "waerme after {davor}"
        );
    }
    let text = format!(
        "{}{}Größe{}",
        "ß".repeat(200),
        "x".repeat(30),
        "y".repeat(200)
    );
    let soll = format!("{}Größe{}", "x".repeat(30), "y".repeat(85));
    assert_eq!(auszuege(&[&text], "groesse"), [soll.as_str()]);
}

#[test]
fn the_search_folds_umlaut_digraphs_without_losing_plain_matches() {
    let texte = [
        "Die Wärme",
        "Zur Übung",
        "Eine Größe",
        "Die Wa\u{308}rme",
        "Der Wärmeübergang",
        "Der Waermeuebergang",
        "Aktuell in der Quelle",
        "Neue Beispiele",
        "Neutron",
        "Baustein",
        "blatt-uebung",
    ];
    for (gesucht, gefunden) in [
        ("warme", vec![texte[0], texte[3], texte[4], texte[5]]),
        ("waerme", vec![texte[0], texte[3], texte[4], texte[5]]),
        ("ubung", vec![texte[1], texte[10]]),
        ("uebung", vec![texte[1], texte[10]]),
        ("Übung", vec![texte[1], texte[10]]),
        ("grosse", vec![texte[2]]),
        ("groesse", vec![texte[2]]),
        ("waermeuebergang", vec![texte[4], texte[5]]),
        ("wärmeübergang", vec![texte[4], texte[5]]),
        ("ell", vec![texte[6]]),
        ("quelle", vec![texte[6]]),
        ("elle", vec![texte[6]]),
        ("neue", vec![texte[7]]),
        ("baue", vec![]),
    ] {
        assert_eq!(auszuege(&texte, gesucht), gefunden, "{gesucht}");
    }
}

#[test]
fn a_place_plays_thirty_seconds_before_and_a_minute_after() {
    let f = fix();
    assert_eq!(stelle(&f.vo, 1300), (1270, 1360));
    assert_eq!(stelle(&f.vo, 10), (0, 70));
    assert_eq!(stelle(&f.vo, 3590), (3560, 3600), "not past the end");
}

#[test]
fn the_sound_goes_alone_or_with_the_lecture_and_the_text_stays_without_it() {
    let f = fix();
    let ton = ton::fertig_pfad(f.ton.path(), f.vo.id);
    std::fs::write(&ton, b"fLaC").unwrap();
    let z = zeilen(&f.v, &f.vo.fach, f.ton.path()).unwrap();
    assert_eq!((z.len(), z[0].ton, z[0].text), (1, true, true));
    assert!(ton_loeschen(f.ton.path(), f.vo.id).unwrap());
    assert!(
        !ton_loeschen(f.ton.path(), f.vo.id).unwrap(),
        "nothing left to delete"
    );
    let z = zeilen(&f.v, &f.vo.fach, f.ton.path()).unwrap();
    assert_eq!((z[0].ton, z[0].text), (false, true));
    std::fs::write(&ton, b"fLaC").unwrap();
    loeschen(&f.v, f.ton.path(), f.vo.id).unwrap();
    assert!(!ton.exists());
    assert!(zeilen(&f.v, &f.vo.fach, f.ton.path()).unwrap().is_empty());
    assert!(ansicht(&f.v, f.vo.id, f.ton.path()).is_err());
}

#[test]
fn the_list_has_the_newest_lecture_first() {
    let f = fix();
    let mut neu = f.vo.clone();
    neu.id = Id::new();
    neu.nummer = 4;
    neu.titel = "VO 04 · 21.10.".into();
    neu.datum = "2026-10-21".parse().unwrap();
    vorlesung::schreiben(&f.v, &neu).unwrap();
    let z = zeilen(&f.v, &f.vo.fach, f.ton.path()).unwrap();
    assert_eq!(z.iter().map(|x| x.nummer).collect::<Vec<_>>(), [4, 3]);
}

/// VL8: a lecture made from a file has its sound as long as the file lies there; deleting the sound
/// forgets the place and never touches the file.
#[test]
fn the_file_of_a_lecture_counts_as_its_sound_and_is_never_deleted() {
    let f = fix();
    let datei_pfad = f.ton.path().join("Vorlesung.mp3");
    std::fs::write(&datei_pfad, b"kein echter Ton").unwrap();
    datei::quelle_merken(f.ton.path(), f.vo.id, &datei_pfad).unwrap();
    assert!(ton_da(f.ton.path(), f.vo.id));
    assert_eq!(
        datei::abspielpfad(f.ton.path(), f.vo.id),
        Some(datei_pfad.clone())
    );
    assert!(ton_loeschen(f.ton.path(), f.vo.id).unwrap());
    assert!(!ton_da(f.ton.path(), f.vo.id));
    assert_eq!(std::fs::read(&datei_pfad).unwrap(), b"kein echter Ton");
    // Moved away: no sound, no error.
    datei::quelle_merken(f.ton.path(), f.vo.id, &datei_pfad).unwrap();
    std::fs::remove_file(&datei_pfad).unwrap();
    assert!(!ton_da(f.ton.path(), f.vo.id));
}

#[test]
fn deleting_a_lecture_or_its_sound_invalidates_the_file_cache() {
    let f = fix();
    let ton_pfad = ton::fertig_pfad(f.ton.path(), f.vo.id);
    std::fs::write(&ton_pfad, b"fLaC").unwrap();
    assert_eq!(
        crate::datei_cache::lies_bytes_pfad(&ton_pfad).unwrap(),
        b"fLaC"
    );
    assert!(crate::datei_cache::global_enthaelt(&ton_pfad));

    assert!(ton_loeschen(f.ton.path(), f.vo.id).unwrap());
    assert!(!crate::datei_cache::global_enthaelt(&ton_pfad));
    // Calling again tolerates NotFound cleanly.
    assert!(!ton_loeschen(f.ton.path(), f.vo.id).unwrap());

    let fach = uebersicht::fach_verzeichnis(&f.v, &f.vo.fach)
        .unwrap()
        .unwrap();
    let md_pfad = fach.join(ORDNER).join(format!("{}.md", f.vo.id));
    let _ = crate::datei_cache::lies_bytes_pfad(&md_pfad).unwrap();
    assert!(crate::datei_cache::global_enthaelt(&md_pfad));

    loeschen(&f.v, f.ton.path(), f.vo.id).unwrap();
    assert!(!md_pfad.exists());
    assert!(!crate::datei_cache::global_enthaelt(&md_pfad));
}

#[test]
fn ton_loeschen_propagates_errors_other_than_not_found() {
    let f = fix();
    let ton_pfad = ton::fertig_pfad(f.ton.path(), f.vo.id);
    // A directory at the audio path cannot be removed with remove_file (not NotFound).
    std::fs::create_dir(&ton_pfad).unwrap();
    let err = ton_loeschen(f.ton.path(), f.vo.id).unwrap_err();
    assert!(matches!(err, crate::Error::Io { .. }), "{err}");
}
