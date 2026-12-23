use serde_json::{json, Value};

use super::*;
use crate::bretter;
use crate::lektion::Schwere;

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn zeile(inhalt: Inhalt, herkunft: Herkunft) -> Zeile {
    Zeile {
        id: Id::new(),
        fassung: Fassung {
            inhalt,
            herkunft,
            skript: None,
        },
        vorher: Vec::new(),
        schicht: None,
        verdeckt: false,
        pruef_siegel: None,
    }
}

fn formel(f: &str) -> Inhalt {
    Inhalt::Formel {
        formel: f.into(),
        nr: None,
    }
}

fn abschnitt(art: AbschnittArt, titel: Option<&str>, zeilen: Vec<Zeile>) -> Abschnitt {
    Abschnitt {
        id: Id::new(),
        art,
        aufgabe: Some("1".into()),
        teil: Some("a".into()),
        titel: titel.map(Into::into),
        zeilen,
    }
}

/// A sheet on a real whiteboard: Given with one line, a step with one formula.
fn blatt(v: &Vault) -> Loesungsblatt {
    let brett = bretter::anlegen(v, "Optik", None, None, None).unwrap();
    let mut b = Loesungsblatt::neu("Blatt 8, Aufgabe 1", brett.id.parse().unwrap(), Sprache::En);
    b.abschnitte = vec![
        abschnitt(
            AbschnittArt::Gegeben,
            None,
            vec![zeile(formel("$n = 1{,}5$"), Herkunft::Angesagt)],
        ),
        abschnitt(
            AbschnittArt::Schritt,
            Some("Snell's law"),
            vec![zeile(
                formel("$n_1 \\sin\\alpha = n_2 \\sin\\beta$"),
                Herkunft::Hilfe(2),
            )],
        ),
    ];
    b.symbole = vec![Symbol {
        zeichen: "$n$".into(),
        bedeutung: "refractive index".into(),
        einheit: Some("1".into()),
    }];
    b
}

#[test]
fn written_and_read_back_sorted_with_version_one() {
    let (_d, v) = vault();
    let b = schreiben(&v, blatt(&v), None).unwrap();
    assert_eq!(b.fassung, 1);
    assert_eq!(lesen(&v, b.id).unwrap(), Some(b.clone()));
    let pfad = v
        .path(ORDNER)
        .join(format!("{}-blatt-8-aufgabe-1.json", b.id));
    let text = std::fs::read_to_string(pfad).unwrap();
    assert!(text.find("\"abschnitte\"").unwrap() < text.find("\"brett\"").unwrap());
    assert!(text.contains("\"herkunft\": \"hilfe:2\""));
    assert!(text.ends_with("}\n"));
    assert_eq!(lesen(&v, Id::new()).unwrap(), None);
}

#[test]
fn herkunft_is_one_word() {
    let h = |s: &str| Herkunft::try_from(s.to_string());
    assert_eq!(h("angesagt"), Ok(Herkunft::Angesagt));
    assert_eq!(h("hilfe:4"), Ok(Herkunft::Hilfe(4)));
    assert_eq!(h("zeitdruck"), Ok(Herkunft::Zeitdruck));
    assert_eq!(h("tutor_hinweis"), Ok(Herkunft::TutorHinweis));
    for falsch in ["hilfe:0", "hilfe:5", "hilfe", "tutor", ""] {
        assert!(h(falsch).is_err(), "{falsch}");
    }
}

#[test]
fn only_appended_at_the_bottom_or_replaced_in_place() {
    let (_d, v) = vault();
    let b = schreiben(&v, blatt(&v), None).unwrap();

    // A line at the end of the last section and a new section: fine.
    let mut neu = b.clone();
    neu.abschnitte[1].zeilen.push(zeile(
        Inhalt::Ergebnis {
            formel: "$\\beta = 19{,}5^\\circ$".into(),
            stufe: Stufe::Schluss,
        },
        Herkunft::Angesagt,
    ));
    neu.abschnitte
        .push(abschnitt(AbschnittArt::Schritt, Some("b"), vec![]));
    let neu = schreiben(&v, neu, Some(1)).unwrap();
    assert_eq!(neu.fassung, 2);

    // Replaced in its place, the old version kept: the mark „geändert“.
    let mut ersetzt = neu.clone();
    let z = &mut ersetzt.abschnitte[0].zeilen[0];
    z.vorher.push(z.fassung.clone());
    z.fassung = Fassung {
        inhalt: formel("$n = 1{,}33$"),
        herkunft: Herkunft::TutorHinweis,
        skript: None,
    };
    let ersetzt = schreiben(&v, ersetzt, Some(2)).unwrap();
    assert_eq!(ersetzt.abschnitte[0].zeilen[0].vorher.len(), 1);

    let abgelehnt = |aendern: &dyn Fn(&mut Loesungsblatt)| {
        let mut x = ersetzt.clone();
        aendern(&mut x);
        let f = schreiben(&v, x, Some(3)).unwrap_err().to_string();
        assert_eq!(lesen(&v, ersetzt.id).unwrap().unwrap().fassung, 3);
        f
    };
    // A line in an earlier section would move everything below it.
    let f = abgelehnt(&|x| {
        x.abschnitte[0]
            .zeilen
            .push(zeile(formel("$c$"), Herkunft::Angesagt))
    });
    assert!(f.contains("Ende des letzten Abschnitts"), "{f}");
    // Replaced without the old version.
    let f = abgelehnt(&|x| x.abschnitte[1].zeilen[0].fassung.inhalt = formel("$x$"));
    assert!(f.contains("vorher"), "{f}");
    // A line taken away, sections swapped, the language changed.
    abgelehnt(&|x| {
        x.abschnitte[1].zeilen.pop();
    });
    abgelehnt(&|x| x.abschnitte.swap(0, 1));
    abgelehnt(&|x| x.sprache = Sprache::De);
}

#[test]
fn another_writer_in_between_is_refused() {
    let (_d, v) = vault();
    let b = schreiben(&v, blatt(&v), None).unwrap();
    schreiben(&v, b.clone(), Some(1)).unwrap();
    let f = schreiben(&v, b.clone(), Some(1)).unwrap_err().to_string();
    assert!(f.contains("inzwischen"), "{f}");
    assert!(schreiben(&v, b.clone(), None).is_err());
    let mut fremd = b;
    fremd.id = Id::new();
    assert!(schreiben(&v, fremd, Some(1)).is_err());
}

#[test]
fn notes_and_hints_are_anchored_to_a_line_of_the_sheet() {
    let (_d, v) = vault();
    let mut b = blatt(&v);
    let z = b.abschnitte[1].zeilen[0].id;
    b.notizen.push(Notiz {
        id: Id::new(),
        anker: Anker {
            zeile: z,
            ausschnitt: None,
        },
        text: "Winkel zum Lot, nicht zur Fläche: $\\alpha$".into(),
    });
    b.hinweise.push(Notiz {
        id: Id::new(),
        anker: Anker {
            zeile: z,
            ausschnitt: Some("\\sin\\beta".into()),
        },
        text: "der gebrochene Strahl".into(),
    });
    let b = schreiben(&v, b, None).unwrap();

    let mut x = b.clone();
    x.hinweise[0].anker.ausschnitt = Some("\\cos".into());
    assert!(x.pruefe().unwrap_err().contains("keiner Formel"));
    let mut x = b.clone();
    x.notizen[0].anker.zeile = Id::new();
    assert!(x
        .pruefe()
        .unwrap_err()
        .contains("gibt es auf dem Blatt nicht"));
}

#[test]
fn format_rules_say_what_is_wrong() {
    let (_d, v) = vault();
    let gut = blatt(&v);
    let fehler = |aendern: &dyn Fn(&mut Loesungsblatt)| {
        let mut x = gut.clone();
        aendern(&mut x);
        x.pruefe().unwrap_err()
    };
    assert!(fehler(&|x| x.abschnitte[1].titel = None).contains("braucht einen `titel`"));
    assert!(fehler(&|x| x.abschnitte[0].titel = Some("Given".into())).contains("nur ein `schritt`"));
    assert!(fehler(&|x| x.abschnitte[0].aufgabe = None).contains("`teil` steht nur mit `aufgabe`"));
    assert!(
        fehler(&|x| x.abschnitte[0].zeilen[0].fassung.inhalt = formel("n = 1"))
            .contains("genau eine Formel")
    );
    assert!(fehler(
        &|x| x.abschnitte[0].zeilen[0].fassung.inhalt = Inhalt::Kette {
            formeln: vec!["$a$".into()]
        }
    )
    .contains("2 bis 20"));
    assert!(
        fehler(&|x| x.abschnitte[0].zeilen[0].fassung.inhalt = formel("$\\href{x}{y}$"))
            .contains("nicht erlaubt")
    );
    assert!(fehler(&|x| x.abschnitte[0].zeilen[0].fassung = Fassung {
        inhalt: Inhalt::Satz {
            text: "Snell".into()
        },
        herkunft: Herkunft::Angesagt,
        skript: Some(Skript {
            quelle: "Optik/Skript.pdf".into(),
            seite: 81
        }),
    })
    .contains("nur an einer Formel"));
    assert!(fehler(&|x| {
        let z = x.abschnitte[0].zeilen[0].clone();
        x.abschnitte[1].zeilen.push(z);
    })
    .contains("zweimal"));
    assert!(fehler(&|x| x.symbole.push(x.symbole[0].clone())).contains("zweimal"));
}

#[test]
fn lern_pruefe_names_broken_files_and_a_missing_board() {
    let (_d, v) = vault();
    let b = schreiben(&v, blatt(&v), None).unwrap();
    let ordner = v.path(ORDNER);
    let kaputt = ordner.join(format!("{}-kaputt.json", Id::new()));
    std::fs::write(&kaputt, "{").unwrap();
    std::fs::write(ordner.join("notiz.txt"), "x").unwrap();
    let mut ohne_brett = b.clone();
    ohne_brett.id = Id::new();
    ohne_brett.brett = Id::new();
    let pfad = ordner.join(format!("{}-x.json", ohne_brett.id));
    crate::atomic::write_json(&pfad, &serde_json::to_value(&ohne_brett).unwrap()).unwrap();

    let (dateien, befunde) = pruefe(&v).unwrap();
    assert_eq!(dateien.len(), 4);
    let bei = |p: &Path| -> Vec<&Befund> {
        befunde
            .iter()
            .filter(|(d, _)| d == p)
            .map(|(_, b)| b)
            .collect()
    };
    let gut = ordner.join(format!("{}-blatt-8-aufgabe-1.json", b.id));
    assert!(bei(&gut).is_empty());
    assert_eq!(bei(&kaputt)[0].schwere, Schwere::Fehler);
    assert_eq!(bei(&ordner.join("notiz.txt"))[0].schwere, Schwere::Fehler);
    let w = bei(&pfad);
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].schwere, Schwere::Warnung);
}

#[test]
fn lern_pruefe_names_a_sheet_id_in_two_files() {
    let (_d, v) = vault();
    let b = schreiben(&v, blatt(&v), None).unwrap();
    let ordner = v.path(ORDNER);
    let gut = ordner.join(format!("{}-blatt-8-aufgabe-1.json", b.id));
    std::fs::copy(&gut, ordner.join(format!("{}-kopie.json", b.id))).unwrap();
    let (_, befunde) = pruefe(&v).unwrap();
    assert_eq!(befunde.len(), 1, "{befunde:?}");
    assert!(befunde[0].1.text.contains("andere Datei"));
}

#[test]
fn log_lines_for_the_sheet_and_for_explaining() {
    use crate::bretter::protokoll::pruefe as pruefe_zeile;
    let z = zeile(formel("$n = 1{,}5$"), Herkunft::Hilfe(3));
    let ev = |v: Value| v.as_object().unwrap().clone();
    let gut = json!({"art": "wb_blatt_geaendert", "brett": Id::new().to_string(),
        "loesungsblatt": Id::new().to_string(), "tat": "angehaengt",
        "abschnitt": Id::new().to_string(), "zeile": z.id.to_string(),
        "womit": serde_json::to_value(&z).unwrap(), "herkunft": "hilfe:3"});
    pruefe_zeile(&ev(gut.clone())).unwrap();
    let mit = |k: &str, w: Value| {
        let mut e = gut.clone();
        e[k] = w;
        pruefe_zeile(&ev(e)).unwrap_err()
    };
    assert!(mit("herkunft", json!("angesagt")).contains("dieselbe"));
    assert!(mit("herkunft", json!("hilfe:9")).contains("herkunft"));
    assert!(mit("tat", json!("geloescht")).contains("tat"));
    assert!(mit("zeile", json!(Id::new().to_string())).contains("`id` der Zeile"));
    assert!(mit("womit", json!({"art": "formel", "formel": "x"})).contains("womit"));

    let erklaert = |u: &str| {
        pruefe_zeile(&ev(
            json!({"art": "wb_erklaeren", "brett": Id::new().to_string(),
            "plan": Id::new().to_string(), "schritt": 0, "teil": 1, "urteil": u}),
        ))
    };
    for u in ["ohne_korrektur", "mit_korrektur", "uebersprungen"] {
        erklaert(u).unwrap();
    }
    assert!(erklaert("gut").is_err());
}

/// A1b: the sheet as a PDF of the app's pages lands beside the exercise sheet, never over a file.
#[test]
fn saved_as_pdf_beside_its_exercise_sheet() {
    use crate::dateien;
    let (_d, v) = vault();
    let drive = tempfile::tempdir().unwrap();
    let ordner = drive.path().join("Optik/Übungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("Blatt 8.pdf"), b"pdf").unwrap();
    let dv = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, dv).unwrap();
    let neben = dateien::dateien(&v, dv).unwrap()[0].kennung;

    // A small JPEG page, as the app sends it.
    let mut jpeg = Vec::new();
    image::RgbImage::from_pixel(21, 30, image::Rgb([250, 250, 250]))
        .write_to(
            &mut std::io::Cursor::new(&mut jpeg),
            image::ImageFormat::Jpeg,
        )
        .unwrap();

    let b = schreiben(&v, blatt(&v), None).unwrap();
    let ohne = als_pdf_speichern(&v, b.id, &[jpeg.clone()], None).unwrap_err();
    assert!(ohne.to_string().contains("Übungsblatt"), "{ohne}");

    let pfad = als_pdf_speichern(&v, b.id, &[jpeg.clone(), jpeg.clone()], Some(neben)).unwrap();
    assert_eq!(pfad, "Optik/Übungen/Blatt 8, Aufgabe 1 Lösung.pdf");
    let doc = lopdf::Document::load(drive.path().join(&pfad)).unwrap();
    assert_eq!(doc.get_pages().len(), 2);

    // The sheet's own exercise sheet comes first; a second save takes the next name.
    let mut mit = lesen(&v, b.id).unwrap().unwrap();
    mit.datei = Some(neben);
    let f = mit.fassung;
    schreiben(&v, mit, Some(f)).unwrap();
    assert_eq!(
        als_pdf_speichern(&v, b.id, &[jpeg.clone()], None).unwrap(),
        "Optik/Übungen/Blatt 8, Aufgabe 1 Lösung 2.pdf"
    );

    // No picture, too many, or not a JPEG: nothing is written.
    for seiten in [vec![], vec![jpeg.clone(); 21], vec![b"kein jpeg".to_vec()]] {
        assert!(als_pdf_speichern(&v, b.id, &seiten, Some(neben)).is_err());
    }
    assert_eq!(std::fs::read_dir(&ordner).unwrap().count(), 3);
}

/// LZ1: a covered line carries its layer, is uncovered once and never covered again.
#[test]
fn a_covered_line_is_uncovered_once_and_never_covered_again() {
    let (_d, v) = vault();
    let mut b = blatt(&v);
    let mut z = zeile(formel("$E = 0$"), Herkunft::Vorbereitet);
    z.verdeckt = true;
    b.abschnitte[0].zeilen.push(z.clone());
    assert!(b.pruefe().unwrap_err().contains("`schicht`"));
    z.schicht = Some(Schicht::Ergebnis);
    *b.abschnitte[0].zeilen.last_mut().unwrap() = z.clone();
    let b = schreiben(&v, b, None).unwrap();
    let text = std::fs::read_to_string(datei_von(&v.path(ORDNER), b.id).unwrap().unwrap()).unwrap();
    assert!(text.contains("\"verdeckt\": true") && text.contains("\"herkunft\": \"vorbereitet\""));

    let mut offen = b.clone();
    offen.abschnitte[0].zeilen.last_mut().unwrap().verdeckt = false;
    let offen = schreiben(&v, offen, Some(b.fassung)).unwrap();
    // An open line drops the field.
    let text = std::fs::read_to_string(datei_von(&v.path(ORDNER), b.id).unwrap().unwrap()).unwrap();
    assert!(!text.contains("verdeckt"));

    let mut zu = offen.clone();
    zu.abschnitte[0].zeilen.last_mut().unwrap().verdeckt = true;
    let f = schreiben(&v, zu, Some(offen.fassung))
        .unwrap_err()
        .to_string();
    assert!(f.contains("nie wieder verdeckt"), "{f}");
    let mut andere = offen.clone();
    andere.abschnitte[0].zeilen.last_mut().unwrap().schicht = Some(Schicht::Ansatz);
    assert!(schreiben(&v, andere, Some(offen.fassung)).is_err());
}

#[test]
fn verdecke_letzte_schritte_hides_only_trailing_step_sections() {
    let schritt = |aufgabe: Option<&str>, titel: &str, mit_schicht: bool| {
        let mut z = zeile(formel("$x = 1$"), Herkunft::Vorbereitet);
        z.schicht = mit_schicht.then_some(Schicht::Zwischen);
        Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Schritt,
            aufgabe: aufgabe.map(Into::into),
            teil: None,
            titel: Some(titel.into()),
            zeilen: vec![z],
        }
    };
    let gegeben = Abschnitt {
        id: Id::new(),
        art: AbschnittArt::Gegeben,
        aufgabe: None,
        teil: None,
        titel: None,
        zeilen: vec![{
            let mut z = zeile(formel("$a = 1$"), Herkunft::Vorbereitet);
            z.schicht = Some(Schicht::Ansatz);
            z
        }],
    };
    let mut abschnitte = vec![
        gegeben,
        schritt(None, "Schritt 1", true),
        schritt(None, "Schritt 2", true),
        schritt(None, "Schritt 3", true),
    ];
    let zustand =
        |a: &[Abschnitt]| -> Vec<bool> { a.iter().map(|s| s.zeilen[0].verdeckt).collect() };

    // Full worked example: nothing covered.
    verdecke_letzte_schritte(&mut abschnitte, None, None, Some(0));
    assert_eq!(zustand(&abschnitte), [false, false, false, false]);

    // Last 1 step covered; Given stays uncovered.
    verdecke_letzte_schritte(&mut abschnitte, None, None, Some(1));
    assert_eq!(zustand(&abschnitte), [false, false, false, true]);

    // Last 2 steps covered.
    verdecke_letzte_schritte(&mut abschnitte, None, None, Some(2));
    assert_eq!(zustand(&abschnitte), [false, false, true, true]);

    // More than available steps saturates to all steps covered.
    verdecke_letzte_schritte(&mut abschnitte, None, None, Some(5));
    assert_eq!(zustand(&abschnitte), [false, true, true, true]);

    // Free task (`None`): all step sections covered, Given stays uncovered.
    verdecke_letzte_schritte(&mut abschnitte, None, None, None);
    assert_eq!(zustand(&abschnitte), [false, true, true, true]);

    // A line without `schicht` is never marked covered so `pruefe` stays valid.
    let mut ohne_schicht = vec![schritt(None, "Ohne Schicht", false)];
    verdecke_letzte_schritte(&mut ohne_schicht, None, None, Some(1));
    assert_eq!(zustand(&ohne_schicht), [false]);

    // Multi-task sheet: fading one task leaves other tasks untouched, even for `None`.
    let mut zwei_aufgaben = vec![
        schritt(Some("1"), "1.1", true),
        schritt(Some("1"), "1.2", true),
        schritt(Some("2"), "2.1", true),
        schritt(Some("2"), "2.2", true),
    ];
    verdecke_letzte_schritte(&mut zwei_aufgaben, Some("1"), None, Some(1));
    assert_eq!(zustand(&zwei_aufgaben), [false, true, false, false]);
    verdecke_letzte_schritte(&mut zwei_aufgaben, Some("2"), None, None);
    assert_eq!(zustand(&zwei_aufgaben), [false, true, true, true]);
}

#[test]
fn conflict_copy_is_ignored_and_ambiguous_files_are_rejected() {
    let (_d, v) = vault();
    let b = schreiben(&v, blatt(&v), None).unwrap();
    let ordner = v.path(ORDNER);
    let echt = ordner.join(format!("{}-blatt-8-aufgabe-1.json", b.id));
    assert!(echt.is_file());

    // A sync conflict copy beside the real file must never be read or overwritten as the sheet.
    let konflikt = ordner.join(format!(
        "{}-blatt-8-aufgabe-1.konflikt-2026-12-16.json",
        b.id
    ));
    let mut alt_kopie = b.clone();
    alt_kopie.titel = "Veraltete Kopie".into();
    crate::atomic::write_json(&konflikt, &serde_json::to_value(&alt_kopie).unwrap()).unwrap();

    let gelesen = lesen(&v, b.id).unwrap().unwrap();
    assert_eq!(gelesen.titel, b.titel);
    let mut weiter = gelesen.clone();
    weiter.abschnitte[1]
        .zeilen
        .push(zeile(formel("$E = mc^2$"), Herkunft::Angesagt));
    let geschrieben = schreiben(&v, weiter, Some(gelesen.fassung)).unwrap();
    assert_eq!(geschrieben.fassung, 2);
    assert!(
        konflikt.is_file(),
        "conflict copy must remain untouched on normal write"
    );

    // Two canonical `<id>-<slug>.json` files for the same ID are ambiguous and must fail loudly.
    let doppelt = ordner.join(format!("{}-anderer-titel.json", b.id));
    std::fs::copy(&echt, &doppelt).unwrap();
    let e_lesen = lesen(&v, b.id).unwrap_err().to_string();
    assert!(e_lesen.contains("mehrere Dateien"), "{e_lesen}");
    let e_schreiben = schreiben(&v, geschrieben.clone(), Some(geschrieben.fassung))
        .unwrap_err()
        .to_string();
    assert!(e_schreiben.contains("mehrere Dateien"), "{e_schreiben}");
    assert!(echt.is_file() && doppelt.is_file());
}

#[test]
fn mathe_kontext_derives_si_dimensions_from_sheet_symbols_and_keeps_basis() {
    use crate::cortex::{Dimension, Einheitensystem, MatheKontext};
    use crate::schrittpruefung::{pruefe_kette, Fehlerklasse, PruefUrteil};

    let (_d, v) = vault();
    let mut b = blatt(&v);
    b.symbole.clear();
    assert!(b.mathe_kontext(None).is_none());

    b.symbole = vec![
        Symbol {
            zeichen: "$F$".into(),
            bedeutung: "Kraft".into(),
            einheit: Some("N".into()),
        },
        Symbol {
            zeichen: "$m$".into(),
            bedeutung: "Masse".into(),
            einheit: Some("kg".into()),
        },
        Symbol {
            zeichen: "$v$".into(),
            bedeutung: "Geschwindigkeit".into(),
            einheit: Some("$m/s$".into()),
        },
        Symbol {
            zeichen: r"$\omega$".into(),
            bedeutung: "Kreisfrequenz".into(),
            einheit: Some("1/s".into()),
        },
        Symbol {
            zeichen: "$x$".into(),
            bedeutung: "unbekannte Einheit".into(),
            einheit: Some("a.u.".into()),
        },
        Symbol {
            zeichen: "$y$".into(),
            bedeutung: "ohne Einheit".into(),
            einheit: None,
        },
    ];

    let ctx = b.mathe_kontext(None).expect("context from sheet symbols");
    assert_eq!(ctx.einheitensystem, Einheitensystem::Si);
    assert_eq!(ctx.dimension_fuer("F"), Some(Dimension::KRAFT));
    assert_eq!(ctx.dimension_fuer("m"), Some(Dimension::MASSE));
    assert_eq!(ctx.dimension_fuer("v"), Some(Dimension::GESCHWINDIGKEIT));
    assert_eq!(ctx.dimension_fuer("omega"), Some(Dimension::FREQUENZ));
    assert_eq!(ctx.dimension_fuer("x"), None);
    assert_eq!(ctx.dimension_fuer("y"), None);
    assert!(matches!(
        pruefe_kette(&["F = m * v"], Some(&ctx)),
        PruefUrteil::Fehler(befund) if befund.fehlerklasse == Fehlerklasse::Einheit
    ));

    // A subject Cortex basis contributes only its unit system and operators;
    // preset quantities and constants never leak in, so unknowns like `c` stay unrestricted.
    let si = MatheKontext::standard_si();
    let mut leer = b.clone();
    leer.symbole.clear();
    let nur_basis = leer.mathe_kontext(Some(&si)).expect("filtered SI basis");
    assert_eq!(nur_basis.einheitensystem, Einheitensystem::Si);
    assert!(nur_basis.operatoren.contains_key("\\nabla"));
    assert!(
        nur_basis.symbole.is_empty(),
        "Cortex symbols and constants must not leak in: {:?}",
        nur_basis.symbole
    );
    assert_eq!(
        pruefe_kette(&["2 x + 4 = 10", "x = 3"], Some(&nur_basis)),
        PruefUrteil::Korrekt
    );
    assert_eq!(
        pruefe_kette(&["x^2 - 4 = 0"], Some(&nur_basis)),
        PruefUrteil::Korrekt
    );
    assert_eq!(
        pruefe_kette(&["2 c + 4 = 10", "c = 3"], Some(&nur_basis)),
        PruefUrteil::Korrekt
    );
    assert_eq!(
        pruefe_kette(&["x + c = 5", "x = 5 - c"], Some(&nur_basis)),
        PruefUrteil::Korrekt
    );

    let mut gitter = b.clone();
    gitter.symbole = vec![
        Symbol {
            zeichen: "$a$".into(),
            bedeutung: "Gitterkonstante".into(),
            einheit: Some("m".into()),
        },
        Symbol {
            zeichen: "$k$".into(),
            bedeutung: "Wellenzahl".into(),
            einheit: Some("1/m".into()),
        },
        Symbol {
            zeichen: "$c$".into(),
            bedeutung: "Hilfslaenge".into(),
            einheit: Some("m".into()),
        },
    ];
    let gitter_ctx = gitter.mathe_kontext(Some(&si)).unwrap();
    assert_eq!(gitter_ctx.dimension_fuer("a"), Some(Dimension::LAENGE));
    assert_eq!(
        gitter_ctx.dimension_fuer("k"),
        Some(Dimension::neu(0, -1, 0, 0, 0))
    );
    assert_eq!(gitter_ctx.dimension_fuer("c"), Some(Dimension::LAENGE));
    assert!(!gitter_ctx.symbole["c"].ist_konstante);
    assert_eq!(gitter_ctx.symbole["c"].wert, None);
    assert_eq!(
        pruefe_kette(&[r"k = 2 \pi / a"], Some(&gitter_ctx)),
        PruefUrteil::Korrekt
    );

    let basis = MatheKontext::natuerlich_hbar_c();
    let nur_nat = leer.mathe_kontext(Some(&basis)).unwrap();
    assert_eq!(nur_nat.einheitensystem, Einheitensystem::NatuerlichHbarC);
    assert!(
        nur_nat.symbole.is_empty(),
        "natural-unit constants must not leak in: {:?}",
        nur_nat.symbole
    );
    assert_eq!(
        pruefe_kette(&["2 c + 4 = 10", "c = 3"], Some(&nur_nat)),
        PruefUrteil::Korrekt
    );
    assert_eq!(
        pruefe_kette(&["x + c = 5", "x = 5 - c"], Some(&nur_nat)),
        PruefUrteil::Korrekt
    );
    let merged = b.mathe_kontext(Some(&basis)).unwrap();
    assert_eq!(merged.einheitensystem, Einheitensystem::NatuerlichHbarC);
    assert!(merged.operatoren.contains_key("\\hat{H}"));
    assert!(!merged.symbole.contains_key("c"));
    assert!(!merged.symbole.contains_key("hbar"));
    assert!(!merged.symbole.contains_key("x"));
    assert_eq!(merged.dimension_fuer("omega"), Some(Dimension::FREQUENZ));
}

#[test]
fn schreiben_waits_for_lock_and_handles_rename_failure_without_duplicates() {
    let (_d, v) = vault();
    let b = schreiben(
        &v,
        Loesungsblatt::neu("Alter Titel", Id::new(), Sprache::De),
        None,
    )
    .unwrap();
    let ordner = v.path(ORDNER);
    let anzahl = || std::fs::read_dir(&ordner).unwrap().count();
    assert_eq!(anzahl(), 1);

    // A blocking directory at the renamed target must fail cleanly and leave the original file intact.
    let blockiert = ordner.join(format!("{}-neuer-titel.json", b.id));
    std::fs::create_dir(&blockiert).unwrap();
    let mut umbenannt = b.clone();
    umbenannt.titel = "Neuer Titel".into();
    assert!(schreiben(&v, umbenannt.clone(), Some(1)).is_err());
    assert_eq!(lesen(&v, b.id).unwrap().unwrap().titel, "Alter Titel");
    std::fs::remove_dir(&blockiert).unwrap();

    // Holding loesungsblaetter.lock delays schreiben until released.
    let sperr_pfad = v
        .root()
        .join(crate::vault::LOCAL_DIR)
        .join("loesungsblaetter.lock");
    let sperre = crate::bruecke::sperre_an(&sperr_pfad, std::time::Duration::from_secs(2)).unwrap();
    let fertig = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let fertig_t = std::sync::Arc::clone(&fertig);
    let root = v.root().to_path_buf();
    let t = std::thread::spawn(move || {
        let v = Vault::open(&root).unwrap();
        let res = schreiben(&v, umbenannt, Some(1)).unwrap();
        fertig_t.store(true, std::sync::atomic::Ordering::SeqCst);
        res
    });
    std::thread::sleep(std::time::Duration::from_millis(80));
    assert!(!fertig.load(std::sync::atomic::Ordering::SeqCst));
    drop(sperre);
    let neu = t.join().unwrap();
    assert_eq!(neu.fassung, 2);
    assert_eq!(neu.titel, "Neuer Titel");
    assert_eq!(anzahl(), 1);
    assert_eq!(lesen(&v, b.id).unwrap().unwrap().titel, "Neuer Titel");
}

#[test]
fn lesen_returns_none_for_unknown_id_and_rejects_corrupt_json() {
    let (_d, v) = vault();
    let unbekannt = Id::new();
    assert_eq!(lesen(&v, unbekannt).unwrap(), None);

    // Corrupt JSON file matching the ID must return an error rather than None.
    let ordner = v.path(ORDNER);
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join(format!("{unbekannt}-kaputt.json")), "{kaputt").unwrap();
    assert!(lesen(&v, unbekannt).is_err());

    // Passing a non-None expected version for a brand-new sheet must be refused.
    let neu = Loesungsblatt::neu("Neu", Id::new(), Sprache::De);
    assert!(schreiben(&v, neu, Some(1)).is_err());
}

#[test]
fn pruef_siegel_ist_optional_und_abwaertskompatibel() {
    let (_d, v) = vault();
    let mut b = blatt(&v);

    // 1. Existing JSON without `pruef_siegel` loads unchanged and omits the field on serialize.
    let mut roh: Value = serde_json::to_value(&b).unwrap();
    roh["abschnitte"][1]["zeilen"][0]
        .as_object_mut()
        .unwrap()
        .remove("pruef_siegel");
    let geladen: Loesungsblatt = serde_json::from_value(roh).unwrap();
    assert_eq!(geladen.abschnitte[1].zeilen[0].pruef_siegel, None);
    let wieder: Value = serde_json::to_value(&geladen).unwrap();
    assert!(
        wieder["abschnitte"][1]["zeilen"][0]
            .get("pruef_siegel")
            .is_none(),
        "missing seal must stay omitted: {wieder}"
    );

    // 2. All three variants round-trip through schreiben/lesen unchanged.
    let z0 = zeile(formel("$x = 3$"), Herkunft::Angesagt);
    let mut z1 = zeile(formel("$x = 4$"), Herkunft::Angesagt);
    z1.pruef_siegel = Some(PruefSiegel::GeprueftRichtig);
    let mut z2 = zeile(formel("$x = 5$"), Herkunft::Angesagt);
    z2.pruef_siegel = Some(PruefSiegel::GeprueftFalsch {
        grund: "Vorzeichenfehler".into(),
    });
    let mut z3 = zeile(
        Inhalt::Satz {
            text: "Prosa".into(),
        },
        Herkunft::Angesagt,
    );
    z3.pruef_siegel = Some(PruefSiegel::Ungeprueft {
        grund: "Kein prüfbarer Rechenschritt erkannt.".into(),
    });
    b.abschnitte[1].zeilen = vec![z0, z1, z2, z3];

    let gespeichert = schreiben(&v, b.clone(), None).unwrap();
    let gelesen = lesen(&v, gespeichert.id).unwrap().unwrap();
    assert_eq!(gelesen.abschnitte[1].zeilen[0].pruef_siegel, None);
    assert_eq!(
        gelesen.abschnitte[1].zeilen[1].pruef_siegel,
        Some(PruefSiegel::GeprueftRichtig)
    );
    assert_eq!(
        gelesen.abschnitte[1].zeilen[2].pruef_siegel,
        Some(PruefSiegel::GeprueftFalsch {
            grund: "Vorzeichenfehler".into()
        })
    );
    assert_eq!(
        gelesen.abschnitte[1].zeilen[3].pruef_siegel,
        Some(PruefSiegel::Ungeprueft {
            grund: "Kein prüfbarer Rechenschritt erkannt.".into()
        })
    );
}
