use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use super::*;

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";
const FACH_ORDNER: &str = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";

fn kopiere(von: &Path, nach: &Path) {
    std::fs::create_dir_all(nach).unwrap();
    for e in std::fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        let ziel = nach.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &ziel);
        } else {
            std::fs::copy(e.path(), ziel).unwrap();
        }
    }
}

fn beispiel() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let quelle = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&quelle, dir.path());
    let v = Vault::open(dir.path()).unwrap();
    (dir, v)
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-09T18:00:00+01:00").unwrap()
}

fn text(e: Error) -> String {
    e.to_string()
}

#[test]
fn a_pdf_must_lie_in_one_of_the_two_folders() {
    let (_d, v) = beispiel();
    let dateien = v.path("quellen/dateien");
    std::fs::create_dir_all(&dateien).unwrap();
    std::fs::write(dateien.join("optik.pdf"), "x").unwrap();
    assert_eq!(
        pdf(&v, "optik.pdf", Some(12), None).unwrap(),
        Befehl::Pdf {
            datei: "optik.pdf".into(),
            seite: 12,
            markiere: None
        }
    );
    assert_eq!(
        pdf(&v, "optik.pdf", None, None).unwrap(),
        Befehl::Pdf {
            datei: "optik.pdf".into(),
            seite: 1,
            markiere: None
        }
    );
    let fehlt = text(pdf(&v, "mechanik.pdf", Some(1), None).unwrap_err());
    assert!(
        fehlt.contains("„mechanik.pdf“") && fehlt.contains("Vorhanden: optik.pdf"),
        "{fehlt}"
    );
    assert!(pdf(&v, "../optik.pdf", None, None).is_err());
    assert!(text(pdf(&v, "optik.pdf", Some(0), None).unwrap_err()).contains("seite"));
}

#[test]
fn a_source_names_its_pdf() {
    let (_d, v) = beispiel();
    let id = Id::new();
    std::fs::create_dir_all(v.path("quellen/dateien")).unwrap();
    std::fs::write(v.path("quellen/dateien/skript.pdf"), "x").unwrap();
    std::fs::write(
        v.path("quellen").join(format!("{id}-skript.md")),
        format!("---\nid: {id}\ntyp: quelle\nschema: 1\ntitel: Skript\ndatei: skript.pdf\n---\n"),
    )
    .unwrap();
    assert_eq!(
        pdf(&v, &id.to_string(), Some(3), None).unwrap(),
        Befehl::Pdf {
            datei: "skript.pdf".into(),
            seite: 3,
            markiere: None
        }
    );
    assert!(
        text(pdf(&v, &Id::new().to_string(), None, None).unwrap_err()).contains("gibt es nicht")
    );
}

#[test]
fn a_lesson_must_exist_and_have_the_step() {
    let (_d, v) = beispiel();
    let Befehl::Lektion {
        lektion: l,
        titel,
        thema,
        schritt,
    } = lektion(&v, LEKTION, Some("s-periode")).unwrap()
    else {
        panic!("a lesson");
    };
    assert_eq!(
        (
            l.as_str(),
            titel.as_str(),
            thema.as_deref(),
            schritt.as_deref()
        ),
        (
            LEKTION,
            "Federpendel (Beispiel)",
            Some("01M61H2CKRFX9D24ABQ3HJ2CND"),
            Some("s-periode")
        )
    );
    assert!(matches!(
        lektion(&v, LEKTION, Some(" ")).unwrap(),
        Befehl::Lektion { schritt: None, .. }
    ));
    let s = text(lektion(&v, LEKTION, Some("s-gibtsnicht")).unwrap_err());
    assert!(s.contains("s-ansatz"), "{s}");
    assert!(text(lektion(&v, &Id::new().to_string(), None).unwrap_err()).contains("Keine Lektion"));
    assert!(text(lektion(&v, "quatsch", None).unwrap_err()).contains("Keine Lektion"));
}

#[test]
fn a_lesson_of_an_exam_kept_back_is_refused() {
    let (d, v) = beispiel();
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
        Id::new()
    );
    let ordner = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("p.md"), pruefung).unwrap();
    assert!(text(lektion(&v, LEKTION, None).unwrap_err()).contains("zurückgehaltenen"));
}

#[test]
fn the_pdf_of_an_exam_kept_back_is_neither_opened_nor_listed() {
    let (d, v) = beispiel();
    let dateien = v.path("quellen/dateien");
    std::fs::create_dir_all(&dateien).unwrap();
    for n in ["optik.pdf", "SoSe.pdf", "teil.pdf"] {
        std::fs::write(dateien.join(n), "x").unwrap();
    }
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nlink: SoSe.pdf#page=2\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  link: teil.pdf\n---\n",
        Id::new()
    );
    let ordner = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("p.md"), pruefung).unwrap();
    for verdeckt in ["SoSe.pdf", "sose.PDF", "teil.pdf"] {
        assert!(
            text(pdf(&v, verdeckt, None, None).unwrap_err()).contains("zurückgehaltenen"),
            "{verdeckt}"
        );
    }
    let fehlt = text(pdf(&v, "fehlt.pdf", None, None).unwrap_err());
    assert!(fehlt.contains("Vorhanden: optik.pdf."), "{fehlt}");
    assert!(pdf(&v, "optik.pdf", None, None).is_ok());

    // A copy of the exam in a subfolder of a drive folder is the same exam.
    let draussen = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(draussen.path().join("Alt")).unwrap();
    std::fs::write(draussen.path().join("Alt/SoSe.pdf"), "x").unwrap();
    crate::pdf::ordner_hinzufuegen(&v, draussen.path()).unwrap();
    assert!(text(pdf(&v, "Alt/SoSe.pdf", None, None).unwrap_err()).contains("zurückgehaltenen"));
    assert!(!text(pdf(&v, "fehlt.pdf", None, None).unwrap_err()).contains("SoSe"));
}

#[test]
fn an_applet_must_be_in_the_vault() {
    let (_d, v) = beispiel();
    assert_eq!(
        applet(&v, "test-feder").unwrap(),
        Befehl::Applet {
            key: "test-feder".into(),
            titel: "Test-Federpendel".into()
        }
    );
    for falsch in ["fehlt", "../applets/test-feder", ""] {
        assert!(
            text(applet(&v, falsch).unwrap_err()).contains("Kein Applet"),
            "{falsch}"
        );
    }
}

#[test]
fn a_tafel_must_be_in_the_vault() {
    let (_d, v) = beispiel();
    let neu = tafeln::neu(
        &v,
        "Gitter",
        tafeln::Quelle::Html("<p>$d$</p>"),
        None,
        &[],
        jetzt(),
    )
    .unwrap();
    let t = tafeln::schreiben(&v, &neu).unwrap();
    let befehl = tafel(&v, &t.id).unwrap();
    assert_eq!(
        befehl,
        Befehl::Tafel {
            tafel: t.id.clone(),
            titel: "Gitter".into()
        }
    );
    let id = senden(&v, &befehl, None).unwrap();
    assert_eq!(
        befehle_nach(&v, None).unwrap(),
        [(id, gesendet(&befehl, None))]
    );
    assert!(text(tafel(&v, LEKTION).unwrap_err()).contains("Keine Tafel"));
}

#[test]
fn a_link_is_only_http_with_a_title() {
    assert!(link("https://youtu.be/abc", "Video").is_ok());
    assert!(link("HTTP://example.org/x?y=1", "Seite").is_ok());
    for falsch in [
        "file:///etc/passwd",
        "javascript:alert(1)",
        "https://",
        "https:///pfad",
        "https://a b",
        "https://example.org/\u{202E}fdp.exe",
        "ftp://x",
        "",
    ] {
        assert!(link(falsch, "x").is_err(), "{falsch}");
    }
    assert!(link("https://x.org", " ").is_err());
    assert!(link("https://x.org", &"a".repeat(201)).is_err());
}

#[test]
fn commands_are_appended_and_read_after_the_last_seen() {
    let (_d, v) = beispiel();
    assert!(befehle_nach(&v, None).unwrap().is_empty());
    let a = link("https://x.org", "A").unwrap();
    let b = applet(&v, "test-feder").unwrap();
    let ia = senden(&v, &a, None).unwrap();
    let ib = senden(&v, &b, Some(Spalte::Links)).unwrap();
    let b = gesendet(&b, Some(Spalte::Links));
    assert_eq!(
        befehle_nach(&v, None).unwrap(),
        vec![(ia.clone(), gesendet(&a, None)), (ib.clone(), b.clone())]
    );
    assert_eq!(befehle_nach(&v, Some(&ia)).unwrap(), vec![(ib.clone(), b)]);
    assert!(befehle_nach(&v, Some(&ib)).unwrap().is_empty());

    // The side is a key of its own beside `seite`, the page of a PDF (BUEHNE-10).
    let roh = std::fs::read_to_string(
        std::fs::read_dir(v.root().join(".lern/buehne"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path(),
    )
    .unwrap();
    assert_eq!(roh.matches("\"spalte\":\"links\"").count(), 1);
    // A lesson takes the whole window: its side is dropped.
    let l = lektion(&v, LEKTION, None).unwrap();
    let il = senden(&v, &l, Some(Spalte::Links)).unwrap();
    assert_eq!(
        befehle_nach(&v, Some(&ib)).unwrap(),
        vec![(il.clone(), gesendet(&l, None))]
    );
    let ib = il;

    // Local only: under `.lern/`, which git ignores (see `pdf::tests::the_folder_stays_on_the_device`).
    let dateien: Vec<_> = std::fs::read_dir(v.root().join(".lern/buehne"))
        .unwrap()
        .collect();
    assert_eq!(dateien.len(), 1);

    // A line of a newer bridge is skipped, not fatal.
    let mut fremd = serde_json::Map::new();
    fremd.insert("art".into(), "hologramm".into());
    fremd.insert("id".into(), Id::new().to_string().into());
    log::append(&v.root().join(".lern/buehne"), "buehne", fremd).unwrap();
    assert!(befehle_nach(&v, Some(&ib)).unwrap().is_empty());
}

#[test]
fn todays_commands_without_what_is_kept_back_since() {
    let (d, v) = beispiel();
    let ordner = v.root().join(".lern/buehne");
    let schreibe = |b: &Gesendet, t: &str| {
        let serde_json::Value::Object(mut e) = serde_json::to_value(b).unwrap() else {
            unreachable!()
        };
        e.insert("id".into(), Id::new().to_string().into());
        e.insert("t".into(), t.into());
        log::append(&ordner, "buehne", e).unwrap();
    };
    let gestern = gesendet(&link("https://x.org", "Gestern").unwrap(), None);
    let lektion = gesendet(&lektion(&v, LEKTION, None).unwrap(), None);
    let applet = gesendet(&applet(&v, "test-feder").unwrap(), Some(Spalte::Rechts));
    let dateien = v.path("quellen/dateien");
    std::fs::create_dir_all(&dateien).unwrap();
    std::fs::write(dateien.join("SoSe.pdf"), "x").unwrap();
    let blatt = gesendet(
        &pdf(&v, "SoSe.pdf", Some(2), None).unwrap(),
        Some(Spalte::Links),
    );
    // Late yesterday in UTC is already today in +01:00.
    schreibe(&gestern, "2026-11-08T22:30:00+01:00");
    schreibe(&lektion, "2026-11-08T23:30:00+00:00");
    schreibe(&blatt, "2026-11-09T08:00:00+01:00");
    schreibe(&applet, "2026-11-09T09:00:00+01:00");
    // A tafel is the tutor's own page: it stays in the history.
    let tafel = gesendet(
        &Befehl::Tafel {
            tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A".into(),
            titel: "Gitter".into(),
        },
        None,
    );
    schreibe(&tafel, "2026-11-09T09:30:00+01:00");
    assert_eq!(
        befehle_heute(&v, jetzt()).unwrap(),
        vec![
            lektion.clone(),
            blatt.clone(),
            applet.clone(),
            tafel.clone()
        ]
    );

    // The exam of the lesson and the PDF is kept back now: both leave the history.
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nlink: SoSe.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
        Id::new()
    );
    let p = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("p.md"), pruefung).unwrap();
    assert_eq!(befehle_heute(&v, jetzt()).unwrap(), vec![applet, tafel]);
}

#[test]
fn the_state_counts_only_while_fresh() {
    let (_d, v) = beispiel();
    assert_eq!(zustand_frisch(&v, jetzt()), None);
    let z = Zustand {
        ansicht: "lernen".into(),
        pdf: Some(PdfStelle {
            datei: "optik.pdf".into(),
            seite: 12,
            markierung: None,
        }),
        lektion: Some(LektionStelle {
            id: LEKTION.into(),
            schritt: Some("s-ansatz".into()),
        }),
        buehne: Some(Befehl::Applet {
            key: "gauss".into(),
            titel: "Gauß".into(),
        }),
        applet: None,
        buehne_wartet: Some(Wartet {
            befehl: Befehl::Link {
                url: "https://x.org".into(),
                titel: "Video".into(),
            },
            seit: "2026-11-09T17:59:58Z".into(),
        }),
        split: true,
        links: Some(Links {
            buehne: Some(Befehl::Pdf {
                datei: "blatt.pdf".into(),
                seite: 2,
                markiere: None,
            }),
            ..Default::default()
        }),
        brett: Some(BrettSicht {
            id: "01M75B3740M9S346Q3D25VT4F5".into(),
            schritt: Some(2),
            schritte: 4,
            kisten: [("01M75B3740M9S346Q3D25VT4F6".to_string(), [2, -3, 65, 33])].into(),
        }),
        t: Some("egal".into()),
    };
    zustand_schreiben(&v, &z, jetzt()).unwrap();
    let gelesen = zustand_frisch(&v, jetzt()).unwrap();
    assert_eq!(gelesen.t.as_deref(), Some("2026-11-09T18:00:00+01:00"));
    assert_eq!(gelesen.pdf, z.pdf);
    assert_eq!(gelesen.buehne, z.buehne);
    assert_eq!(gelesen.buehne_wartet, z.buehne_wartet);
    assert!(gelesen.split);
    assert_eq!(gelesen.links, z.links);
    assert_eq!(gelesen.brett, z.brett);
    let roh = std::fs::read_to_string(v.root().join(".lern/buehne-zustand.json")).unwrap();
    assert!(
        roh.find("\"ansicht\"").unwrap() < roh.find("\"t\"").unwrap(),
        "sorted keys"
    );

    let spaeter = jetzt() + chrono::Duration::minutes(FRISCH_MINUTEN);
    assert!(zustand_frisch(&v, spaeter).is_some());
    assert_eq!(
        zustand_frisch(&v, spaeter + chrono::Duration::minutes(1)),
        None
    );
    // A state of an older app, without `buehne`, `buehne_wartet`, `split` and `links`, still counts.
    std::fs::write(
        v.root().join(".lern/buehne-zustand.json"),
        r#"{"ansicht":"heute","lektion":null,"pdf":null,"t":"2026-11-09T18:00:00+01:00"}"#,
    )
    .unwrap();
    let alt = zustand_frisch(&v, jetzt()).unwrap();
    assert_eq!(
        (
            alt.buehne,
            alt.buehne_wartet,
            alt.applet,
            alt.split,
            alt.links
        ),
        (None, None, None, false, None)
    );
    // Boxes that do not read are dropped, the board's step still counts (R4).
    std::fs::write(
        v.root().join(".lern/buehne-zustand.json"),
        r#"{"ansicht":"tutor","lektion":null,"pdf":null,"t":"2026-11-09T18:00:00+01:00",
            "brett":{"id":"B","schritt":1,"schritte":2,"kisten":{"K":[1,null,2,3]}}}"#,
    )
    .unwrap();
    let b = zustand_frisch(&v, jetzt()).unwrap().brett.unwrap();
    assert_eq!((b.schritt, b.kisten.len()), (Some(1), 0));
    std::fs::write(v.root().join(".lern/buehne-zustand.json"), "kaputt").unwrap();
    assert_eq!(zustand_frisch(&v, jetzt()), None);
}

#[test]
fn the_watch_reports_a_new_command() {
    let (_d, v) = beispiel();
    let (tx, rx) = mpsc::channel();
    let _wache = Wache::start(&v, move || {
        let _ = tx.send(());
    })
    .unwrap();
    senden(&v, &link("https://x.org", "A").unwrap(), None).unwrap();
    assert!(rx.recv_timeout(Duration::from_secs(10)).is_ok());
}

#[test]
fn a_pdf_in_a_subfolder_of_a_chosen_folder_is_named_by_its_path() {
    let (_d, v) = beispiel();
    let draussen = tempfile::tempdir().unwrap();
    let uni = draussen.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    std::fs::create_dir_all(uni.join("Mechanik")).unwrap();
    std::fs::write(uni.join("Optik/Skript.pdf"), "x").unwrap();
    std::fs::write(uni.join("Optik/Blatt1.pdf"), "x").unwrap();
    std::fs::write(uni.join("Mechanik/Blatt1.pdf"), "x").unwrap();
    crate::pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    assert_eq!(
        pdf(&v, "Optik/Skript.pdf", Some(12), None).unwrap(),
        Befehl::Pdf {
            datei: "Optik/Skript.pdf".into(),
            seite: 12,
            markiere: None
        }
    );
    assert!(
        pdf(&v, "Skript.pdf", None, None).is_ok(),
        "a unique name is enough"
    );
    let zweimal = text(pdf(&v, "Blatt1.pdf", None, None).unwrap_err());
    assert!(zweimal.contains("Mechanik/Blatt1.pdf"), "{zweimal}");
    // Unknown: the answer names those that share a word, not all of them.
    let fehlt = text(pdf(&v, "Optik/Skriptum.pdf", None, None).unwrap_err());
    assert!(
        fehlt.contains("Optik/Skript.pdf") && !fehlt.contains("Mechanik"),
        "{fehlt}"
    );
}

fn markiere(text: Option<&str>, bereich: Option<Bereich>) -> Option<Markierung> {
    Some(Markierung {
        text: text.map(str::to_string),
        bereich,
        gefunden: None,
    })
}

#[test]
fn a_mark_is_a_text_or_a_frame_on_the_page() {
    let (_d, v) = beispiel();
    std::fs::create_dir_all(v.path("quellen/dateien")).unwrap();
    std::fs::write(v.path("quellen/dateien/optik.pdf"), "x").unwrap();
    let rahmen = Bereich {
        x: 0.1,
        y: 0.4,
        b: 0.9,
        h: 0.2,
    };
    // Not read yet: only the app can tell whether the text is there.
    let Befehl::Pdf { markiere: m, .. } = pdf(
        &v,
        "optik.pdf",
        Some(2),
        markiere(Some("  Brewster-\n  Winkel "), Some(rahmen)),
    )
    .unwrap() else {
        panic!("a pdf");
    };
    assert_eq!(m, markiere(Some("Brewster- Winkel"), Some(rahmen)));
    // The log line keeps it, a command without one stays as it was.
    let zeile =
        serde_json::to_value(pdf(&v, "optik.pdf", Some(2), markiere(None, Some(rahmen))).unwrap())
            .unwrap();
    assert_eq!(zeile["markiere"]["bereich"]["b"], 0.9);
    assert!(
        serde_json::to_value(pdf(&v, "optik.pdf", None, None).unwrap())
            .unwrap()
            .get("markiere")
            .is_none()
    );

    assert!(
        text(pdf(&v, "optik.pdf", None, markiere(Some(" "), None)).unwrap_err())
            .contains("`text` oder `bereich`")
    );
    assert!(
        text(pdf(&v, "optik.pdf", None, markiere(Some("-"), None)).unwrap_err())
            .contains("1 bis 300")
    );
    assert!(pdf(
        &v,
        "optik.pdf",
        None,
        markiere(Some(&"a".repeat(301)), None)
    )
    .is_err());
    for falsch in [
        Bereich {
            x: 0.5,
            y: 0.0,
            b: 0.6,
            h: 0.1,
        },
        Bereich {
            x: 0.0,
            y: 0.0,
            b: 0.0,
            h: 0.1,
        },
        Bereich {
            x: -0.1,
            y: 0.0,
            b: 0.5,
            h: 0.1,
        },
        Bereich {
            x: f64::NAN,
            y: 0.0,
            b: 0.5,
            h: 0.1,
        },
    ] {
        assert!(
            text(pdf(&v, "optik.pdf", None, markiere(None, Some(falsch))).unwrap_err())
                .contains("Anteilen der Seite")
        );
    }
}

#[test]
fn a_text_not_on_a_page_already_read_says_where_it_is() {
    let (_d, v) = beispiel();
    std::fs::create_dir_all(v.path("quellen/dateien")).unwrap();
    std::fs::write(v.path("quellen/dateien/optik.pdf"), "x").unwrap();
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &v,
        "optik.pdf",
        &[
            seite(1, "Der Brewster-\nwinkel tan θ = n\nReflexion an Glas"),
            seite(2, "Fresnel-Gleichungen\nfür s und p\nder Winkel bei Glas"),
        ],
    )
    .unwrap();
    // Line break, hyphen, double space and case do not matter.
    for gefunden in ["Brewsterwinkel", "brewster  winkel TAN", "Brewster-Winkel"] {
        assert!(
            pdf(&v, "optik.pdf", Some(1), markiere(Some(gefunden), None)).is_ok(),
            "{gefunden}"
        );
    }
    let falsch = text(
        pdf(
            &v,
            "optik.pdf",
            Some(2),
            markiere(Some("Brewster-Winkel bei Glas"), None),
        )
        .unwrap_err(),
    );
    assert!(falsch.contains("nicht auf Seite 2"), "{falsch}");
    assert!(
        !falsch.contains("Er steht auf Seite"),
        "only the whole text counts: {falsch}"
    );
    assert!(
        falsch.contains("Ähnlichste Zeilen der Seite: „der Winkel bei Glas“."),
        "only lines that share a word: {falsch}"
    );
    // VERTRAG-1, Nr. 11: the app tutor has no `lies` with `quelle`, the hint says what else.
    assert!(
        falsch.contains("`seite`, wo es das gibt; sonst zeig mit `bereich`."),
        "{falsch}"
    );
    let anderswo = text(
        pdf(
            &v,
            "optik.pdf",
            Some(2),
            markiere(Some("Reflexion an Glas"), None),
        )
        .unwrap_err(),
    );
    assert!(anderswo.contains("Er steht auf Seite 1."), "{anderswo}");
    let leer = text(pdf(&v, "optik.pdf", Some(3), markiere(Some("Glas"), None)).unwrap_err());
    assert!(
        leer.contains("keine Textschicht") && leer.contains("Seite 1, 2"),
        "{leer}"
    );
    // A frame alone needs no text.
    assert!(pdf(
        &v,
        "optik.pdf",
        Some(3),
        markiere(
            None,
            Some(Bereich {
                x: 0.0,
                y: 0.0,
                b: 1.0,
                h: 1.0
            })
        )
    )
    .is_ok());

    // Changed since it was read: the pages may have moved, so only the app can tell.
    std::fs::write(v.path("quellen/dateien/optik.pdf"), "neue fassung").unwrap();
    assert!(pdf(
        &v,
        "optik.pdf",
        Some(2),
        markiere(Some("Reflexion an Glas"), None)
    )
    .is_ok());
}

/// T3, Kap. 2 (2. 12.): the PDF's text splits an umlaut into `¨` and its vowel (`vollst¨ andiger`)
/// or keeps it decomposed (`a` + U+0308); both still match the written `ä`.
#[test]
fn a_text_with_umlauts_matches_a_page_with_split_umlauts() {
    let (_d, v) = beispiel();
    std::fs::create_dir_all(v.path("quellen/dateien")).unwrap();
    std::fs::write(v.path("quellen/dateien/t3.pdf"), "x").unwrap();
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &v,
        "t3.pdf",
        &[
            seite(11, "Ein Hilbertraum ist ein vollst¨ andiger Vektorraum"),
            seite(12, "gro\u{308}ßer ¨ Ortlich u\u{308}ber"),
        ],
    )
    .unwrap();
    let gesucht = "Ein Hilbertraum ist ein vollständiger Vektorraum";
    assert!(pdf(&v, "t3.pdf", Some(11), markiere(Some(gesucht), None)).is_ok());
    assert!(pdf(
        &v,
        "t3.pdf",
        Some(12),
        markiere(Some("größer örtlich Über"), None)
    )
    .is_ok());
    // The page as written is found the same way.
    assert!(pdf(
        &v,
        "t3.pdf",
        Some(11),
        markiere(Some("vollst¨ andiger"), None)
    )
    .is_ok());
    let falsch = pdf(
        &v,
        "t3.pdf",
        Some(11),
        markiere(Some("vollstandiger"), None),
    );
    assert!(falsch.is_err(), "an umlaut is not its bare vowel");
}

#[test]
fn a_unique_short_name_finds_the_text_read_under_its_path() {
    let (_d, v) = beispiel();
    let draussen = tempfile::tempdir().unwrap();
    let uni = draussen.path().join("uni");
    for d in ["Optik", "Mechanik"] {
        std::fs::create_dir_all(uni.join(d)).unwrap();
        std::fs::write(uni.join(d).join("Blatt1.pdf"), "x").unwrap();
    }
    std::fs::write(uni.join("Optik/Skript.pdf"), "x").unwrap();
    crate::pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    let seite = SeitenText {
        seite: 1,
        text: "Reflexion an Glas".into(),
    };
    pdftext::ablegen(&v, "Optik/Skript.pdf", &[seite]).unwrap();
    let falsch = text(
        pdf(
            &v,
            "Skript.pdf",
            Some(1),
            markiere(Some("Brechung an Glas"), None),
        )
        .unwrap_err(),
    );
    assert!(falsch.contains("„Reflexion an Glas“"), "{falsch}");
    assert!(pdf(&v, "Skript.pdf", Some(1), markiere(Some("reflexion"), None)).is_ok());
    let zweimal = text(pdf(&v, "Blatt1.pdf", Some(1), markiere(Some("Glas"), None)).unwrap_err());
    assert!(
        zweimal.contains("Optik/Blatt1.pdf") && zweimal.contains("Mechanik/Blatt1.pdf"),
        "{zweimal}"
    );
}

fn gesendet(befehl: &Befehl, spalte: Option<Spalte>) -> Gesendet {
    Gesendet {
        befehl: befehl.clone(),
        spalte,
    }
}

#[test]
fn a_board_command_goes_through_and_names_nothing_kept_back() {
    let (_d, v) = beispiel();
    let brett = Befehl::Brett {
        brett: "01M75B3740M9S346Q3D25VT4F5".into(),
        titel: "Brewster-Winkel".into(),
    };
    let id = senden(&v, &brett, None).unwrap();
    let alle = befehle_nach(&v, None).unwrap();
    assert_eq!(alle, vec![(id, gesendet(&brett, None))]);
    let zeile = std::fs::read_dir(v.root().join(".lern/buehne"))
        .unwrap()
        .map(|e| std::fs::read_to_string(e.unwrap().path()).unwrap())
        .collect::<String>();
    assert!(zeile.contains("\"art\":\"brett\",\"brett\":\"01M75B3740M9S346Q3D25VT4F5\""));
    let leer = Default::default();
    assert_eq!(zurueckgehalten(&v, &leer, &brett).unwrap(), None);
    // A board that is not there (deleted, or never synced here) is named as little as a kept back one.
    let weg = Befehl::Brett {
        brett: Id::new().to_string(),
        titel: "weg".into(),
    };
    assert_eq!(zurueckgehalten(&v, &leer, &weg).unwrap(), Some(false));
}

#[test]
fn a_command_of_an_unknown_art_in_the_state_is_none_not_a_broken_state() {
    // What a newer app writes: a kind this version cannot name must not cost the whole state.
    let z: Zustand = serde_json::from_value(serde_json::json!({
        "ansicht": "heute", "pdf": null, "lektion": null,
        "buehne": {"art": "neu", "titel": "x"},
        "buehne_wartet": {"befehl": {"art": "neu"}, "seit": "2026-11-12T10:00:00+01:00"},
        "applet": null, "split": true,
        "links": {"buehne": {"art": "neu"}, "pdf": null, "applet": null, "buehne_wartet": null},
        "t": "2026-11-12T10:00:00+01:00"
    }))
    .unwrap();
    assert_eq!(z.buehne, None);
    assert_eq!(z.buehne_wartet, None);
    assert_eq!(z.links.unwrap().buehne, None);
    assert!(z.split);
}

#[test]
fn a_board_opens_once_and_not_again_while_a_side_shows_it() {
    let (_d, v) = beispiel();
    let kopf = crate::bretter::fuer_tutor(&v, "01M75B3740M9S346Q3D25VT4F5").unwrap();
    let erst = brett_zeigen(&v, &kopf, jetzt()).unwrap();
    assert!(erst.is_some());
    let gezeigt = Befehl::Brett {
        brett: kopf.id.clone(),
        titel: kopf.titel.clone(),
    };
    for (rechts, links) in [(Some(gezeigt.clone()), None), (None, Some(gezeigt.clone()))] {
        let z = Zustand {
            buehne: rechts,
            links: links.map(|b| Links {
                buehne: Some(b),
                ..Default::default()
            }),
            ..Default::default()
        };
        zustand_schreiben(&v, &z, jetzt()).unwrap();
        assert_eq!(brett_zeigen(&v, &kopf, jetzt()).unwrap(), None);
    }
    // Something else on screen, or the app's state too old: the board is sent again.
    let z = Zustand {
        buehne: Some(Befehl::Applet {
            key: "gauss".into(),
            titel: "Gauß".into(),
        }),
        ..Default::default()
    };
    zustand_schreiben(&v, &z, jetzt()).unwrap();
    assert!(brett_zeigen(&v, &kopf, jetzt()).unwrap().is_some());
    assert_eq!(befehle_nach(&v, None).unwrap().len(), 2);
}
