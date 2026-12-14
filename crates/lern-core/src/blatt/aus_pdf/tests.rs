use super::*;
use crate::objekte::{self, Typ};
use crate::quelltext::SeitenText;

#[test]
fn tasks_under_a_word_with_their_parts() {
    let text = "Übungsblatt 8 – Optik\nAbgabe: 12. 12.\n\
                Aufgabe 1: Brechung (3 Punkte)\na) Berechne den Winkel.\n\
                b) Was folgt aus (a) für n?\n\
                Aufgabe 2 Linse\nEine Linse mit f = 5 cm.\n\
                Beispiel 3\n(a) Skizze (b) Bildweite\n";
    assert_eq!(
        nummern_im_text(text),
        ["1a", "1b", "2", "3a", "3b"].map(String::from)
    );
}

#[test]
fn a_mention_or_a_continued_page_is_no_new_task() {
    let text = "Problem 1\na) x\nb) y\nProblem 2\nwie in Problem 1 gezeigt\n\
                Problem 2 (continued)\na) z\nAufgabe Nr. 3\nExercise4\n";
    // „Problem 1“ after 2 is a mention, the continued page keeps 2, „Nr.“ and a glued number count.
    assert_eq!(
        nummern_im_text(text),
        ["1a", "1b", "2a", "3", "4"].map(String::from)
    );
}

/// Kann-Punkte of the review: a part glued to the number, and a sentence that only starts with
/// the word.
#[test]
fn a_glued_part_counts_and_a_sentence_is_no_task() {
    let text = "Aufgabe 1a) Berechne x.\n(b) Und y.\nAufgabe 1c) Noch z.\n\
                Beispiel 2 zeigt, wie es geht.\nAufgabe 2 – Linse\nProblem 3 shows nothing\n";
    assert_eq!(
        nummern_im_text(text),
        ["1a", "1b", "1c", "2"].map(String::from)
    );
    assert_eq!(kopf_nummer("Beispiel 2 zeigt"), None);
    assert_eq!(kopf_nummer("Aufgabe Nr. 4 (2 Punkte)"), Some((4, None)));
}

#[test]
fn numbered_lines_only_from_two_on_and_no_values() {
    let text = "1. Brechung\na) Winkel\n2) Linse\nb) nicht in Reihe\n1. 5 cm sind gegeben\n";
    assert_eq!(nummern_im_text(text), ["1a", "2"].map(String::from));
    assert!(nummern_im_text("1. Nur eine Aufgabe\na) x").is_empty());
    assert!(nummern_im_text("Nur Text, e.g. ohne Nummern.").is_empty());
}

#[test]
fn title_from_the_file_name() {
    assert_eq!(titel_aus("Optik/Uebungsblatt10.pdf"), "Blatt 10");
    assert_eq!(titel_aus("Optik/blatt_3.pdf"), "Blatt 3");
    assert_eq!(titel_aus("Optik/Linsen.pdf"), "Linsen");
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: String,
}

fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    std::fs::write(
        uni.join("Optik/Blatt10.pdf"),
        crate::testvault::pdf("Blatt10", 2),
    )
    .unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    Fix {
        fach: f.id().unwrap().to_string(),
        _dir: dir,
        v,
    }
}

fn heute() -> NaiveDate {
    "2026-12-03".parse().unwrap()
}

fn eingabe(f: &Fix) -> BlattAusPdf {
    BlattAusPdf {
        fach: f.fach.clone(),
        pdf: "Blatt10.pdf".into(),
        ..BlattAusPdf::default()
    }
}

/// Test point 27: the sheet stands in the subject with its numbers and links its PDF.
#[test]
fn creates_the_sheet_from_the_text_the_app_read() {
    let f = fix();
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &f.v,
        "Optik/Blatt10.pdf",
        &[seite(1, "Aufgabe 1\na) x\nb) y"), seite(2, "Aufgabe 2\nz")],
    )
    .unwrap();
    // A dry run writes nothing.
    let trocken = anlegen(
        &f.v,
        &BlattAusPdf {
            trocken: true,
            ..eingabe(&f)
        },
        heute(),
    )
    .unwrap();
    assert_eq!(trocken.id, None);
    assert!(blaetter(&f.v, &f.fach, heute()).unwrap().is_empty());

    let e = anlegen(&f.v, &eingabe(&f), heute()).unwrap();
    assert_eq!(
        (e.titel.as_str(), e.link.as_str(), e.aus_text),
        ("Blatt 10", "Optik/Blatt10.pdf", true)
    );
    let b = blaetter(&f.v, &f.fach, heute()).unwrap();
    assert_eq!(b.len(), 1);
    assert_eq!(Some(b[0].id.clone()), e.id);
    assert_eq!(b[0].link.as_deref(), Some("Optik/Blatt10.pdf"));
    let nr: Vec<&str> = b[0].teile.iter().map(|t| t.nr.as_str()).collect();
    assert_eq!(nr, ["1a", "1b", "2"]);
    // Twice is refused, the first sheet stays alone.
    let zweimal = anlegen(&f.v, &eingabe(&f), heute())
        .unwrap_err()
        .to_string();
    assert!(zweimal.contains("schon das Blatt „Blatt 10“"), "{zweimal}");
}

/// Where the code finds nothing (here lopdf reads only „Blatt10 - Seite 1“), the model names
/// the numbers; an unknown PDF or subject is refused with nothing written.
#[test]
fn numbers_by_hand_where_the_code_finds_none() {
    let f = fix();
    let ohne = anlegen(&f.v, &eingabe(&f), heute())
        .unwrap_err()
        .to_string();
    assert!(ohne.contains("`nummern`"), "{ohne}");
    let e = anlegen(
        &f.v,
        &BlattAusPdf {
            nummern: Some("1a, 1b, 2".into()),
            titel: Some("Blatt 10 Optik".into()),
            abgabe: Some("2026-12-10".into()),
            ..eingabe(&f)
        },
        heute(),
    )
    .unwrap();
    assert!(!e.aus_text);
    let b = &blaetter(&f.v, &f.fach, heute()).unwrap()[0];
    assert_eq!(
        (b.titel.as_str(), b.abgabe.as_deref()),
        ("Blatt 10 Optik", Some("2026-12-10"))
    );

    let fehlt = BlattAusPdf {
        pdf: "Fehlt.pdf".into(),
        nummern: Some("1".into()),
        ..eingabe(&f)
    };
    assert!(anlegen(&f.v, &fehlt, heute()).is_err());
    let falsches_fach = BlattAusPdf {
        fach: "kein".into(),
        nummern: Some("1".into()),
        ..eingabe(&f)
    };
    let e = anlegen(&f.v, &falsches_fach, heute())
        .unwrap_err()
        .to_string();
    assert!(e.contains(&format!("Optik (`{}`)", f.fach)), "{e}");
    let doppelt = BlattAusPdf {
        nummern: Some("1, 1".into()),
        ..eingabe(&f)
    };
    assert!(anlegen(&f.v, &doppelt, heute()).is_err());
}

#[test]
fn extreme_task_number_and_non_pdf_umlaut_name_do_not_panic() {
    assert_eq!(
        nummern_im_text("Aufgabe 4294967295\nAufgabe 1\n"),
        vec!["4294967295".to_string()]
    );
    assert_eq!(titel_aus("Optik/AÜbcd"), "AÜbcd");
    assert_eq!(titel_aus("Optik/AÜbcd.PDF"), "AÜbcd");
    assert_eq!(titel_aus("Optik/Üab"), "Üab");
}
