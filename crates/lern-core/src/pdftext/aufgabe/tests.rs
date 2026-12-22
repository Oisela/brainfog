use super::*;
use crate::pdf;

fn z(y: f64, x: f64, groesse: f64, text: &str) -> Zeile {
    Zeile {
        y,
        x,
        groesse,
        text: text.into(),
    }
}

fn seite(zeilen: Vec<Zeile>) -> Seite {
    Seite {
        breite: 600.0,
        hoehe: 800.0,
        zeilen,
    }
}

/// The sheet of the test on 5 Dec, as lines: a head, task 1 with a), b), a formula and its
/// questions, task 2 running onto page 2 under a running head, then task 3.
fn blatt() -> Vec<Seite> {
    vec![
        seite(vec![
            z(60.0, 200.0, 17.0, "Classical and Quantum Optics"),
            z(80.0, 220.0, 17.0, "Problems Sheet: Week 9"),
            z(150.0, 100.0, 12.0, "1 More Fun with Ladder Operators"),
            z(
                170.0,
                100.0,
                10.0,
                "Consider a plane wave with mode function",
            ),
            z(190.0, 100.0, 10.0, "a) Calculate the expectation values."),
            z(210.0, 100.0, 10.0, "b) Calculate"),
            z(240.0, 250.0, 10.0, "u = 1/2 E + B"),
            z(240.0, 480.0, 10.0, "(1)"),
            z(260.0, 100.0, 10.0, "What does this represent?"),
            z(
                300.0,
                100.0,
                12.0,
                "2 Quantized Field Uncertainty Relations",
            ),
            z(320.0, 100.0, 10.0, "a) Calculate the commutators"),
            z(760.0, 300.0, 10.0, "1"),
        ]),
        seite(vec![
            z(50.0, 100.0, 10.0, "Classical and Quantum Optics"),
            z(80.0, 100.0, 10.0, "b) What do these results imply?"),
            z(
                120.0,
                100.0,
                12.0,
                "3 Optical Cavities and the Quantized Field",
            ),
            z(140.0, 100.0, 10.0, "a) Derive the mode function"),
            z(760.0, 300.0, 10.0, "2"),
        ]),
    ]
}

#[test]
fn a_heading_is_a_number_with_a_title_or_a_word_with_a_number() {
    assert_eq!(kopf("1 More Fun with Ladder Operators"), Some((1, false)));
    assert_eq!(kopf("2. Optik"), Some((2, false)));
    assert_eq!(kopf("Aufgabe 3: Doppler"), Some((3, true)));
    assert_eq!(kopf("Exercise 12"), Some((12, true)));
    assert_eq!(kopf("Aufgabe 1.2: Beugung"), Some((2, true)));
    assert_eq!(kopf("Aufgabe 9.1"), Some((1, true)));
    assert_eq!(kopf("1.2 Beugung"), None, "a section inside a task");
    assert_eq!(kopf("2 x + 1 = 0"), None, "a formula line");
    assert_eq!(kopf("1"), None, "a page number");
    assert_eq!(kopf("(1)"), None);
    assert_eq!(kopf("2026 Wintersemester"), None, "a year");
    assert_eq!(kopf("a) Calculate"), None);
}

#[test]
fn the_frame_runs_from_the_heading_to_the_next_without_the_sheet_head() {
    let s = blatt();
    let r = rahmen(&s, 1).unwrap();
    assert_eq!(r.len(), 1);
    let b = r[0].bereich;
    assert_eq!(r[0].seite, 1);
    // Top just above the heading, not the title of the sheet.
    assert!(b.y * 800.0 < 150.0 - 12.0 && b.y * 800.0 > 80.0, "{b:?}");
    // Down past b), formula (1) and its question, up to the next heading.
    let unten = (b.y + b.h) * 800.0;
    assert!(unten > 260.0 && unten < 300.0 - 12.0 + 1.0, "{b:?}");
    // The equation number at the right edge is in.
    assert!((b.x + b.b) * 600.0 > 480.0, "{b:?}");
    assert!(b.x * 600.0 < 100.0);
    assert!(r[0].seitenverhaeltnis > 1.0);
}

#[test]
fn over_a_page_break_there_are_two_frames_without_the_running_head() {
    let r = rahmen(&blatt(), 2).unwrap();
    assert_eq!(r.iter().map(|s| s.seite).collect::<Vec<_>>(), [1, 2]);
    // Page 1 from its heading to the last line above the page number.
    let (a, b) = (r[0].bereich, r[1].bereich);
    assert!(a.y * 800.0 < 288.0 && a.y * 800.0 > 260.0, "{a:?}");
    assert!(
        (a.y + a.h) * 800.0 < 760.0 - 10.0,
        "page number left out: {a:?}"
    );
    // Page 2 below the running head, down to just above task 3.
    assert!(b.y * 800.0 > 50.0 && b.y * 800.0 < 70.0, "{b:?}");
    let unten = (b.y + b.h) * 800.0;
    assert!(unten > 80.0 && unten < 108.0 + 1.0, "{b:?}");
}

#[test]
fn the_last_task_ends_at_its_last_line_and_a_missing_one_is_none() {
    let r = rahmen(&blatt(), 3).unwrap();
    assert_eq!(r.len(), 1);
    let unten = (r[0].bereich.y + r[0].bereich.h) * 800.0;
    assert!(unten > 140.0 && unten < 160.0, "{r:?}");
    assert!(rahmen(&blatt(), 4).is_none());
    assert!(rahmen(&[seite(vec![])], 1).is_none(), "a scan without text");
}

#[test]
fn headings_with_a_word_end_only_at_the_next_such_heading() {
    let s = vec![seite(vec![
        z(100.0, 80.0, 11.0, "Aufgabe 1: Doppler"),
        z(120.0, 80.0, 11.0, "2 Punkte: Berechne die Frequenz."),
        z(140.0, 80.0, 11.0, "b) Wie in Aufgabe 1 gezeigt"),
        z(200.0, 80.0, 11.0, "Aufgabe 2: Linsen"),
    ])];
    let r = rahmen(&s, 1).unwrap();
    let unten = (r[0].bereich.y + r[0].bereich.h) * 800.0;
    assert!(unten > 140.0 && unten < 189.0 + 1.0, "{r:?}");
}

#[test]
fn pieces_on_one_baseline_make_one_line() {
    let zs = zeilen_aus(vec![
        z(100.0, 150.0, 12.0, "More Fun"),
        z(100.4, 100.0, 12.0, "1"),
        z(130.0, 100.0, 10.0, "Consider"),
    ]);
    assert_eq!(
        zs.iter().map(|z| z.text.as_str()).collect::<Vec<_>>(),
        ["1 More Fun", "Consider"]
    );
}

#[test]
fn the_frames_come_from_a_real_pdf() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    // PDF y counts from the bottom of the 842 points high page.
    let blatt = crate::testvault::pdf_mit_zeilen(&[
        vec![
            (200.0, 780.0, 17.0, "Classical and Quantum Optics"),
            (100.0, 700.0, 12.0, "1 More Fun with Ladder Operators"),
            (100.0, 680.0, 10.0, "a"),
            (100.0, 660.0, 10.0, "b"),
            (300.0, 630.0, 10.0, "u = 1/2 E"),
            (480.0, 630.0, 10.0, "1"),
            (100.0, 600.0, 10.0, "What does this represent?"),
            (100.0, 560.0, 12.0, "2 Quantized Field"),
            (100.0, 540.0, 10.0, "a Calculate"),
        ],
        vec![
            (100.0, 780.0, 10.0, "Classical and Quantum Optics"),
            (100.0, 740.0, 12.0, "3 Optical Cavities"),
        ],
    ]);
    std::fs::write(uni.join("Optik/Blatt 9.pdf"), blatt).unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    let r = stellen(&v, "Optik/Blatt 9.pdf", 1).unwrap().unwrap();
    assert_eq!(r.len(), 1);
    let b = r[0].bereich;
    // Heading at 842 - 700 = 142 from the top, the next at 282.
    assert!(b.y * 842.0 > 120.0 && b.y * 842.0 < 130.0, "{b:?}");
    let unten = (b.y + b.h) * 842.0;
    assert!(unten > 242.0 && unten < 270.0, "{b:?}");
    assert!((b.x + b.b) * 595.0 > 490.0, "{b:?}");
    let zwei = stellen(&v, "Optik/Blatt 9.pdf", 2).unwrap().unwrap();
    assert_eq!(
        zwei.len(),
        1,
        "task 2 ends above task 3 on page 2, which has nothing of it"
    );
    assert!(stellen(&v, "Optik/Fehlt.pdf", 1).unwrap().is_none());
}

#[test]
fn rahmen_does_not_panic_at_bottom_edge_or_zero_page() {
    let seiten = vec![Seite {
        breite: 595.0,
        hoehe: 842.0,
        zeilen: vec![Zeile {
            y: 860.0,
            x: 50.0,
            groesse: 10.0,
            text: "Aufgabe 1".into(),
        }],
    }];
    assert!(rahmen(&seiten, 1).is_some());

    let leer = vec![Seite {
        breite: 0.0,
        hoehe: 0.0,
        zeilen: vec![Zeile {
            y: 0.0,
            x: 0.0,
            groesse: 10.0,
            text: "Aufgabe 1".into(),
        }],
    }];
    assert!(rahmen(&leer, 1).is_none());
}

#[test]
fn kopf_and_rahmen_handle_bom_crlf_multibyte_utf8_and_non_finite_coords() {
    assert_eq!(kopf("\u{FEFF}Aufgabe 1: Überlagerung\r\n"), Some((1, true)));
    assert_eq!(kopf("\u{FEFF}Übung 2: ∫∑π 🔥\r\n"), Some((2, true)));
    assert_eq!(kopf("\u{FEFF}1. Optik & Beugung\r\n"), Some((1, false)));
    assert_eq!(kopf("1 İntegralrechnung"), Some((1, false)));
    assert_eq!(kopf("0 Aufgabe"), None);
    assert_eq!(kopf("99999999999999999999"), None);
    assert_eq!(kopf("2 🎯 Optik"), None);
    assert!(ist_seitenzahl("\u{FEFF}Seite 1 von 2\r\n"));

    let zs = zeilen_aus(vec![
        z(100.0, 50.0, f64::NAN, "Ignoriert"),
        z(f64::INFINITY, 50.0, 12.0, "Ignoriert"),
        z(100.0, 50.0, 12.0, "\u{FEFF}Aufgabe 1: Optik\r\n"),
    ]);
    assert_eq!(zs.len(), 1);
    assert_eq!(zs[0].text, "Aufgabe 1: Optik");

    let seiten = vec![Seite {
        breite: 600.0,
        hoehe: 800.0,
        zeilen: vec![
            z(100.0, f64::NAN, 12.0, "\u{FEFF}Aufgabe 1: Optik"),
            z(130.0, 80.0, 10.0, "Berechne ∫ f(x) dx 🔥"),
        ],
    }];
    assert!(rahmen(&seiten, 0).is_none());
    assert!(rahmen(&seiten, u32::MAX).is_none());
    let stellen = rahmen(&seiten, 1).unwrap();
    assert_eq!(stellen.len(), 1);
    assert!(stellen[0].seitenverhaeltnis.is_finite());
    assert!(stellen[0].bereich.x.is_finite() && stellen[0].bereich.b.is_finite());
}

/// #2711: the statement word for word, over a page break, without head, foot and the next task.
#[test]
fn the_statement_is_taken_word_for_word_from_the_text() {
    let s1 = "Optik, Blatt 9\nAufgabe 1: Feldoperator\nGegeben sei der Feldoperator E(r,t)  = i a.\na) Zeigen Sie, dass\n1";
    let s2 =
        "Optik, Blatt 9\n<n|E|n> = 0 gilt.\nAufgabe 2: Kohärente Zustände\nBerechnen Sie g1.\n2";
    assert_eq!(
        wortlaut_aus(&[s1, s2], 1).unwrap(),
        "Aufgabe 1: Feldoperator\nGegeben sei der Feldoperator E(r,t)  = i a.\na) Zeigen Sie, dass\n<n|E|n> = 0 gilt."
    );
    assert_eq!(
        wortlaut_aus(&[s1, s2], 2).unwrap(),
        "Aufgabe 2: Kohärente Zustände\nBerechnen Sie g1."
    );
    assert_eq!(wortlaut_aus(&[s1, s2], 3), None);
    assert_eq!(
        wortlaut_aus(&["## Aufgabe 1\nZeige $a=b$.\n\n## Aufgabe 2\nx"], 1).unwrap(),
        "## Aufgabe 1\nZeige $a=b$."
    );
}

/// #2711: „Aufgabe 9.2“ is task 2 of sheet 9; each task ends at the next one.
#[test]
fn the_statement_of_a_sheet_prefixed_task_is_only_its_own() {
    for blatt in [1, 9] {
        let eins = format!("Aufgabe {blatt}.1: Gitter\nBerechnen Sie d.");
        let zwei = format!("Aufgabe {blatt}.2: Linse\nBerechnen Sie f.");
        let text = format!("{eins}\n{zwei}");
        assert_eq!(wortlaut_aus(&[&text], 1), Some(eins));
        assert_eq!(wortlaut_aus(&[&text], 2), Some(zwei));
        assert_eq!(wortlaut_aus(&[&text], 9), None);
    }
}
