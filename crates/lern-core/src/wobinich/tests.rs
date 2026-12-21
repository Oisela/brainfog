use std::path::Path;

use serde_json::json;

use super::*;
use crate::log;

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
    v.set_device("pc").unwrap();
    (dir, v)
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-06T10:30:00+01:00").unwrap()
}

/// Appends events of session `S1` of the example lesson, minute `i` after 10:00.
fn schreibe(v: &Vault, ereignisse: &[Value]) {
    for (i, w) in ereignisse.iter().enumerate() {
        let mut e = w.as_object().unwrap().clone();
        e.insert("sitzung".into(), "S1".into());
        e.insert("lektion".into(), LEKTION.into());
        e.insert("t".into(), format!("2026-11-06T10:{i:02}:00+01:00").into());
        log::append(&v.path("sitzungen"), "pc", e).unwrap();
    }
}

fn bis_zum_ansatz() -> Vec<Value> {
    vec![
        json!({"art": "start", "modus": "lern", "stufe": "H"}),
        json!({"art": "schritt", "schritt": "s-wette"}),
        json!({"art": "wette", "schritt": "s-wette", "wahl": 1, "gemessen": 3.1, "richtig": true}),
        json!({"art": "schritt", "schritt": "s-ansatz"}),
    ]
}

#[test]
fn the_open_step_shows_what_the_learner_sees_and_nothing_more() {
    let (_d, v) = beispiel();
    schreibe(&v, &bis_zum_ansatz());
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert!(w.weiter.is_none());
    let l = w.laufend.unwrap();
    assert_eq!(l.lektion.titel.as_deref(), Some("Federpendel (Beispiel)"));
    assert!(l.fach.unwrap().titel.is_some() && l.thema.unwrap().titel.is_some());
    assert_eq!((l.stufe.as_deref(), l.minuten), (Some("H"), 30));
    // A log without `tiefe` (an older app) is a full hour.
    assert_eq!(l.tiefe, "voll");
    let s = l.schritt.unwrap();
    assert_eq!((s.id.as_str(), s.nummer, l.schritte), ("s-ansatz", 2, 5));
    assert_eq!(s.knoten.len(), 2);
    let sicht = s.tutor_sicht.unwrap();
    assert!(sicht.contains("Für welches"), "{sicht}");
    for zu in ["Zweimal ableiten", "Leite $x(t)$ zweimal", "sqrt(D/m)"] {
        assert!(!sicht.contains(zu), "{zu} in {sicht}");
    }
    assert!(s.geoeffnete_hinweise.is_empty());
    assert_eq!(s.versuch_aus_dieser_sitzung, None);
    assert_eq!(s.applet.unwrap()["key"], "test-feder");
}

#[test]
fn an_attempt_and_an_opened_hint_show_up() {
    let (_d, v) = beispiel();
    let mut e = bis_zum_ansatz();
    e.push(json!({"art": "versuch", "schritt": "s-ansatz", "text": "2\\sqrt{D/m}", "ergebnis": "falsch"}));
    e.push(json!({"art": "hinweis", "schritt": "s-ansatz", "stufe": 1}));
    schreibe(&v, &e);
    let l = wo_bin_ich(&v, jetzt()).unwrap().laufend.unwrap();
    let s = l.schritt.unwrap();
    assert_eq!(s.geoeffnete_hinweise, ["Leite $x(t)$ zweimal nach $t$ ab."]);
    assert!(
        s.tutor_sicht.unwrap().contains("Zweimal ableiten"),
        "after the attempt"
    );
    assert_eq!(s.versuch_aus_dieser_sitzung, Some(true));
    let letzte = l.eingaben.last().unwrap();
    assert_eq!(
        (letzte["text"].as_str(), letzte["ergebnis"].as_str()),
        (Some("2\\sqrt{D/m}"), Some("falsch"))
    );
    assert!(letzte.get("sitzung").is_none());
}

#[test]
fn the_open_lesson_as_text_for_the_tutor() {
    let (_d, v) = beispiel();
    let mut e = bis_zum_ansatz();
    e.push(json!({"art": "versuch", "schritt": "s-ansatz", "text": "2\\sqrt{D/m}", "ergebnis": "falsch"}));
    schreibe(&v, &e);
    let l = wo_bin_ich(&v, jetzt()).unwrap().laufend.unwrap();
    let t = l.als_text();
    for da in [
        "Lektion: Federpendel (Beispiel)",
        "Fach: ",
        "Schritt 2 von 5: ",
        "Letzte Eingabe: ",
        "text: 2\\sqrt{D/m}",
        "ergebnis: falsch",
    ] {
        assert!(t.contains(da), "{da} missing in {t}");
    }
    assert!(!t.contains("Für welches"));
    assert_eq!(
        l.als_zeile(),
        "Zuletzt offen: Federpendel (Beispiel), vor 26 Min.\n"
    );
    assert_eq!(laufend(&v, jetzt()).unwrap(), Some(l));
}

#[test]
fn a_lesson_of_an_exam_kept_back_stays_closed() {
    let (d, v) = beispiel();
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
        Id::new()
    );
    let ordner = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("p.md"), pruefung).unwrap();
    let mut e = bis_zum_ansatz();
    e.push(json!({"art": "versuch", "schritt": "s-ansatz", "text": "x"}));
    e.push(json!({"art": "hinweis", "schritt": "s-ansatz", "stufe": 1}));
    schreibe(&v, &e);
    let l = wo_bin_ich(&v, jetzt()).unwrap().laufend.unwrap();
    assert!(l.thema.is_none() && l.lektion.titel.is_none());
    let t = l.als_text();
    assert!(
        t.contains("zurückgehalten") && !t.contains("Federpendel"),
        "{t}"
    );
    let s = l.schritt.unwrap();
    assert!(s.verdeckt.unwrap().contains("zurückgehalten"));
    assert!(
        s.tutor_sicht.is_none()
            && s.geoeffnete_hinweise.is_empty()
            && s.titel.is_empty()
            && s.applet.is_none()
    );
}

#[test]
fn without_an_open_lesson_it_says_where_heute_goes_on() {
    let (_d, v) = beispiel();
    let mut e = bis_zum_ansatz();
    e.push(json!({"art": "ende", "grund": "abbruch"}));
    schreibe(&v, &e);
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert!(w.laufend.is_none());
    assert_eq!(w.weiter.unwrap().lektion, LEKTION);

    let (_d, v) = beispiel();
    schreibe(&v, &bis_zum_ansatz());
    let spaeter = jetzt() + chrono::Duration::hours(OFFEN_STUNDEN);
    let w = wo_bin_ich(&v, spaeter).unwrap();
    assert!(
        w.laufend.is_none(),
        "an old session without end is not open"
    );
    assert_eq!(w.weiter.unwrap().schritt.as_deref(), Some("s-ansatz"));
}

/// A session started on the last evening of a month goes on in the next month's file.
#[test]
fn a_session_across_the_turn_of_the_month_stays_open() {
    let (_d, v) = beispiel();
    let zeiten = ["10-31T23:50", "10-31T23:55", "10-31T23:58", "11-01T00:05"];
    for (w, t) in bis_zum_ansatz().iter().zip(zeiten) {
        let mut e = w.as_object().unwrap().clone();
        e.insert("sitzung".into(), "S1".into());
        e.insert("lektion".into(), LEKTION.into());
        e.insert("t".into(), format!("2026-{t}:00+01:00").into());
        log::append(&v.path("sitzungen"), "pc", e).unwrap();
    }
    assert!(v.path("sitzungen/pc-2026-10.jsonl").exists());
    assert!(v.path("sitzungen/pc-2026-11.jsonl").exists());
    let jetzt = DateTime::parse_from_rfc3339("2026-11-01T00:30:00+01:00").unwrap();
    let l = wo_bin_ich(&v, jetzt).unwrap().laufend.unwrap();
    assert_eq!(l.minuten, 40);
    assert_eq!(l.schritt.unwrap().id, "s-ansatz");
}

/// A long session: started in October, its October file last written over two hours ago.
#[test]
fn a_long_session_across_the_turn_of_the_month_stays_open() {
    let (_d, v) = beispiel();
    let zeiten = ["10-31T21:50", "10-31T21:55", "10-31T21:58", "11-01T00:05"];
    for (w, t) in bis_zum_ansatz().iter().zip(zeiten) {
        let mut e = w.as_object().unwrap().clone();
        e.insert("sitzung".into(), "S1".into());
        e.insert("lektion".into(), LEKTION.into());
        e.insert("t".into(), format!("2026-{t}:00+01:00").into());
        log::append(&v.path("sitzungen"), "pc", e).unwrap();
    }
    let vor_stunden = std::time::SystemTime::now() - std::time::Duration::from_secs(3 * 3600);
    std::fs::File::options()
        .write(true)
        .open(v.path("sitzungen/pc-2026-10.jsonl"))
        .unwrap()
        .set_modified(vor_stunden)
        .unwrap();
    let jetzt = DateTime::parse_from_rfc3339("2026-11-01T00:30:00+01:00").unwrap();
    let l = wo_bin_ich(&v, jetzt).unwrap().laufend.unwrap();
    assert_eq!(l.minuten, 160);
    assert_eq!(l.schritt.unwrap().id, "s-ansatz");
}

/// As the tutor in the app: an attempt in an earlier session opens the step too, and says so.
#[test]
fn an_attempt_of_an_earlier_session_opens_the_step() {
    let (_d, v) = beispiel();
    let frueher = json!({"art": "start", "sitzung": "S0", "lektion": LEKTION, "modus": "lern",
        "t": "2026-10-01T10:00:00+01:00"});
    let versuch = json!({"art": "versuch", "sitzung": "S0", "schritt": "s-ansatz", "text": "x",
        "t": "2026-10-01T10:05:00+01:00"});
    for e in [frueher, versuch] {
        log::append(&v.path("sitzungen"), "alt", e.as_object().unwrap().clone()).unwrap();
    }
    schreibe(&v, &bis_zum_ansatz());
    let l = wo_bin_ich(&v, jetzt()).unwrap().laufend.unwrap();
    assert_eq!(l.sitzung, "S1");
    assert!(
        l.eingaben.iter().all(|e| e["text"] != "x"),
        "only this session"
    );
    let s = l.schritt.unwrap();
    assert!(s.tutor_sicht.unwrap().contains("Zweimal ableiten"));
    assert_eq!(s.versuch_aus_dieser_sitzung, Some(false));
    assert!(s.geoeffnete_hinweise.is_empty());
}

/// The work stays bounded: with an open lesson nothing but the session files, the reset journal,
/// the lesson, the exam files and the objects it names is read. Every other log is made unreadable.
#[test]
fn an_open_lesson_reads_only_the_session_files() {
    let (d, v) = beispiel();
    for log in ["reviews", "fortschritt", "ausgaben"] {
        std::fs::write(d.path().join(log), "kein Ordner").unwrap();
    }
    assert!(log::read_all(&v.path("reviews")).is_err(), "the trap works");
    schreibe(&v, &bis_zum_ansatz());
    let l = wo_bin_ich(&v, jetzt()).unwrap().laufend.unwrap();
    assert_eq!(l.schritt.unwrap().id, "s-ansatz");
}

/// `cargo test -p lern-core wo_bin_ich_misst -- --ignored --nocapture`; with `LERN_MESS_VAULT`
/// it measures a real vault (only reads), otherwise the example with many files and long logs.
#[test]
#[ignore]
fn wo_bin_ich_misst() {
    let (_d, v) = beispiel();
    let v = match std::env::var("LERN_MESS_VAULT") {
        Ok(p) => Vault::open(Path::new(&p)).unwrap(),
        Err(_) => {
            for i in 0..3000 {
                let n = format!(
                    "---\nid: {}\ntyp: notiz\nschema: 1\ntitel: N{i}\n---\n{}",
                    Id::new(),
                    "Text. ".repeat(200)
                );
                let pfad = v.path("notizen").join(format!("n{i}.md"));
                std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
                std::fs::write(pfad, n).unwrap();
            }
            let zeile = "{\"art\":\"review\",\"karte\":\"x\",\"note\":3,\"t\":\"2026-01-01T10:00:00+01:00\"}\n";
            std::fs::create_dir_all(v.path("sitzungen")).unwrap();
            let alt = v.path("sitzungen").join("alt-2026-01.jsonl");
            std::fs::write(&alt, zeile.repeat(100_000)).unwrap();
            schreibe(&v, &bis_zum_ansatz());
            v
        }
    };
    let jetzt = match std::env::var("LERN_MESS_VAULT") {
        Ok(_) => chrono::Local::now().fixed_offset(),
        Err(_) => jetzt(),
    };
    let t = std::time::Instant::now();
    let w = wo_bin_ich(&v, jetzt).unwrap();
    let dauer = t.elapsed();
    println!("wo_bin_ich: {dauer:?}, laufend: {}", w.laufend.is_some());
    assert!(dauer < std::time::Duration::from_secs(1), "{dauer:?}");
}

#[test]
fn a_fresh_state_of_the_app_comes_first() {
    let (d, v) = beispiel();
    schreibe(&v, &bis_zum_ansatz());
    let pdf = buehne::PdfStelle {
        datei: "optik.pdf".into(),
        seite: 12,
        markierung: None,
    };
    let z = buehne::Zustand {
        ansicht: "faecher".into(),
        pdf: Some(pdf.clone()),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &z, jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert_eq!(w.app.unwrap().pdf, Some(pdf));
    assert!(w.laufend.is_none(), "no lesson open in the app: no guess");
    assert!(w.weiter.is_some());

    let mit_lektion = buehne::Zustand {
        ansicht: "lernen".into(),
        lektion: Some(buehne::LektionStelle {
            id: LEKTION.into(),
            schritt: Some("s-ansatz".into()),
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &mit_lektion, jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert_eq!(w.laufend.unwrap().schritt.unwrap().id, "s-ansatz");
    assert!(w.weiter.is_none());

    // The same player in the tutor window (BUEHNE-5): only the view's name differs.
    let im_fenster = buehne::Zustand {
        ansicht: "tutor".into(),
        ..mit_lektion.clone()
    };
    buehne::zustand_schreiben(&v, &im_fenster, jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert_eq!(w.app.unwrap().ansicht, "tutor");
    assert_eq!(w.laufend.unwrap().schritt.unwrap().id, "s-ansatz");

    // The start page of another lesson: the open one of the sessions is not where he is.
    let andere = buehne::Zustand {
        ansicht: "lernen".into(),
        lektion: Some(buehne::LektionStelle {
            id: Id::new().to_string(),
            schritt: None,
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &andere, jetzt()).unwrap();
    assert!(wo_bin_ich(&v, jetzt()).unwrap().laufend.is_none());

    // What the stage shows over the view comes through.
    let applet = buehne::Befehl::Applet {
        key: "gauss".into(),
        titel: "Gauß".into(),
    };
    let mit_applet = buehne::Zustand {
        ansicht: "faecher".into(),
        buehne: Some(applet.clone()),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &mit_applet, jetzt()).unwrap();
    assert_eq!(
        wo_bin_ich(&v, jetzt()).unwrap().app.unwrap().buehne,
        Some(applet)
    );
    // A tafel (BUEHNE-6) as well: it is the tutor's own page and hides nothing.
    let tafel = buehne::Befehl::Tafel {
        tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A".into(),
        titel: "Gitter".into(),
    };
    let mit_tafel = buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(tafel.clone()),
        ..mit_applet.clone()
    };
    buehne::zustand_schreiben(&v, &mit_tafel, jetzt()).unwrap();
    let app = wo_bin_ich(&v, jetzt()).unwrap().app.unwrap();
    assert_eq!((app.ansicht.as_str(), app.buehne), ("tutor", Some(tafel)));

    // Old: guessed from the sessions as before.
    let spaeter = jetzt() + chrono::Duration::minutes(buehne::FRISCH_MINUTEN + 1);
    let w = wo_bin_ich(&v, spaeter).unwrap();
    assert!(w.app.is_none() && w.laufend.is_some());

    // Kept back: the app's step is dropped too.
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
        Id::new()
    );
    let ordner = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("p.md"), pruefung).unwrap();
    buehne::zustand_schreiben(&v, &mit_lektion, jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert_eq!(w.app.unwrap().lektion.unwrap().schritt, None);

    // The PDF of an exam kept back, open in a mock exam, is not named.
    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nlink: WiSe.pdf\nteilaufgaben: []\n---\n",
        Id::new()
    );
    std::fs::write(ordner.join("w.md"), pruefung).unwrap();
    let probe = buehne::Zustand {
        ansicht: "faecher".into(),
        pdf: Some(buehne::PdfStelle {
            datei: "WiSe.pdf".into(),
            seite: 1,
            markierung: None,
        }),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &probe, jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert!(w.pdf_verdeckt);
    let app = w.app.unwrap();
    assert_eq!((app.ansicht.as_str(), app.pdf), ("faecher", None));

    // Nor on the stage, nor a lesson kept back there.
    for gezeigt in [
        buehne::Befehl::Pdf {
            datei: "WiSe.pdf".into(),
            seite: 1,
            markiere: None,
        },
        buehne::Befehl::Lektion {
            lektion: LEKTION.into(),
            titel: "Geheim".into(),
            thema: None,
            schritt: None,
        },
    ] {
        let ist_pdf = matches!(gezeigt, buehne::Befehl::Pdf { .. });
        let auf_buehne = buehne::Zustand {
            ansicht: "faecher".into(),
            buehne: Some(gezeigt.clone()),
            ..Default::default()
        };
        buehne::zustand_schreiben(&v, &auf_buehne, jetzt()).unwrap();
        let w = wo_bin_ich(&v, jetzt()).unwrap();
        assert_eq!(w.pdf_verdeckt, ist_pdf);
        assert_eq!(w.app.unwrap().buehne, None);

        // Nor waiting for the learner's "Zeigen".
        let wartend = buehne::Zustand {
            ansicht: "tutor".into(),
            buehne_wartet: Some(buehne::Wartet {
                befehl: gezeigt,
                seit: "2026-11-09T17:59:00Z".into(),
            }),
            ..Default::default()
        };
        buehne::zustand_schreiben(&v, &wartend, jetzt()).unwrap();
        let w = wo_bin_ich(&v, jetzt()).unwrap();
        assert_eq!(w.pdf_verdeckt, ist_pdf);
        assert_eq!(w.app.unwrap().buehne_wartet, None);
    }

    // Two sides (BUEHNE-10): both come through, but the left one hides the same as the window.
    let tafel = buehne::Befehl::Tafel {
        tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A".into(),
        titel: "Gitter".into(),
    };
    let geheim = buehne::Befehl::Pdf {
        datei: "WiSe.pdf".into(),
        seite: 1,
        markiere: None,
    };
    let zwei = |links: buehne::Befehl| buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(tafel.clone()),
        split: true,
        links: Some(buehne::Links {
            buehne: Some(links.clone()),
            pdf: match links {
                buehne::Befehl::Pdf { datei, seite, .. } => Some(buehne::PdfStelle {
                    datei,
                    seite,
                    markierung: None,
                }),
                _ => None,
            },
            ..Default::default()
        }),
        ..Default::default()
    };
    let offen = buehne::Befehl::Link {
        url: "https://x.org".into(),
        titel: "Video".into(),
    };
    buehne::zustand_schreiben(&v, &zwei(offen.clone()), jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    let app = w.app.unwrap();
    assert_eq!(app.buehne, Some(tafel.clone()));
    assert_eq!(app.links.unwrap().buehne, Some(offen));
    assert!(!w.pdf_verdeckt);
    buehne::zustand_schreiben(&v, &zwei(geheim), jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert!(w.pdf_verdeckt);
    let app = w.app.unwrap();
    assert_eq!(app.buehne, Some(tafel));
    let links = app.links.unwrap();
    assert_eq!((links.buehne, links.pdf), (None, None));

    // A command waiting for him comes through as the app reports it.
    let warten = buehne::Wartet {
        befehl: buehne::Befehl::Applet {
            key: "gauss".into(),
            titel: "Gauß".into(),
        },
        seit: "2026-11-09T17:59:00Z".into(),
    };
    let z = buehne::Zustand {
        ansicht: "lernen".into(),
        buehne_wartet: Some(warten.clone()),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &z, jetzt()).unwrap();
    assert_eq!(
        wo_bin_ich(&v, jetzt()).unwrap().app.unwrap().buehne_wartet,
        Some(warten)
    );
}

#[test]
fn the_live_values_of_the_applet_come_through_but_not_in_a_lesson_kept_back() {
    let (d, v) = beispiel();
    let applet = buehne::AppletStand {
        key: "test-feder".into(),
        preset: Some("masse-x4".into()),
        werte: [("m".to_string(), 4.0)].into(),
        messwerte: [("T".to_string(), 12.57)].into(),
        deltas: Vec::new(),
        t: Some("2026-11-06T10:29:58+01:00".into()),
    };
    let im_spieler = buehne::Zustand {
        ansicht: "lernen".into(),
        lektion: Some(buehne::LektionStelle {
            id: LEKTION.into(),
            schritt: Some("s-wette".into()),
        }),
        applet: Some(applet.clone()),
        ..Default::default()
    };
    buehne::zustand_schreiben(&v, &im_spieler, jetzt()).unwrap();
    let w = wo_bin_ich(&v, jetzt()).unwrap();
    assert_eq!(w.app.unwrap().applet, Some(applet.clone()));
    let text = std::fs::read_to_string(d.path().join(".lern/buehne-zustand.json")).unwrap();
    assert!(
        text.contains("\"messwerte\": {\n      \"T\": 12.57"),
        "{text}"
    );

    let pruefung = format!(
        "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n  lektionen: ['{LEKTION}']\n---\n",
        Id::new()
    );
    let ordner = d.path().join(FACH_ORDNER).join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("p.md"), pruefung).unwrap();
    let app = wo_bin_ich(&v, jetzt()).unwrap().app.unwrap();
    assert_eq!((app.lektion.unwrap().schritt, app.applet), (None, None));

    // An applet on its own is no part of that exam.
    let frei = buehne::Zustand {
        lektion: None,
        ..im_spieler
    };
    buehne::zustand_schreiben(&v, &frei, jetzt()).unwrap();
    assert_eq!(
        wo_bin_ich(&v, jetzt()).unwrap().app.unwrap().applet,
        Some(applet)
    );
}

#[test]
fn the_step_of_the_board_comes_only_beside_that_board() {
    let (_d, v) = beispiel();
    let brett = |id: &str| buehne::Befehl::Brett {
        brett: id.into(),
        titel: "Brett".into(),
    };
    let sicht = |id: &str| buehne::BrettSicht {
        id: id.into(),
        schritt: Some(3),
        schritte: 4,
        kisten: [("K".to_string(), [2, 2, 40, 30])].into(),
    };
    let bei = |befehl: buehne::Befehl, s: &str| {
        let z = buehne::Zustand {
            ansicht: "tutor".into(),
            buehne: Some(befehl),
            brett: Some(sicht(s)),
            ..Default::default()
        };
        buehne::zustand_schreiben(&v, &z, jetzt()).unwrap();
        wo_bin_ich(&v, jetzt()).unwrap().app.unwrap().brett
    };
    let beispiel = "01M75B3740M9S346Q3D25VT4F5";
    // "the user is at step 3 of 4."
    // The tiles' boxes are for placing, not for where he is (R4).
    let ohne_kisten = buehne::BrettSicht {
        kisten: Default::default(),
        ..sicht(beispiel)
    };
    assert_eq!(bei(brett(beispiel), beispiel), Some(ohne_kisten));
    // Another board on screen, or one that is gone (as one kept back): no step.
    let anderes = Id::new().to_string();
    assert_eq!(bei(brett(beispiel), &anderes), None);
    assert_eq!(bei(brett(&anderes), &anderes), None);
    let tafel = buehne::Befehl::Tafel {
        tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A".into(),
        titel: "Gitter".into(),
    };
    assert_eq!(bei(tafel, beispiel), None);
}

#[test]
fn laufend_clears_eingaben_when_lesson_is_withheld() {
    let (_d, v) = beispiel();
    let pruefung = Id::new();
    let p_dir = v.path("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p_dir).unwrap();
    std::fs::write(
        p_dir.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen:\n  - {LEKTION}\n---\n"
        ),
    )
    .unwrap();
    schreibe(
        &v,
        &[
            json!({"art": "start", "lektion": LEKTION, "modus": "lern"}),
            json!({"art": "versuch", "schritt": "s-eins", "text": "geheimer Ansatz"}),
        ],
    );
    let l = laufend(&v, jetzt()).unwrap().unwrap();
    assert_eq!(l.lektion.titel, None);
    assert!(l.thema.is_none());
    assert!(
        l.eingaben.is_empty(),
        "withheld lesson must not leak eingaben"
    );
}

#[test]
fn laufend_ignoriert_zurueckgesetzte_sitzungen() {
    let (_d, v) = beispiel();
    schreibe(
        &v,
        &[
            json!({"art": "start", "lektion": LEKTION, "modus": "lern"}),
            json!({"art": "versuch", "schritt": "s-eins", "text": "Ansatz"}),
        ],
    );
    assert!(laufend(&v, jetzt()).unwrap().is_some());

    crate::zuruecksetzen::zuruecksetzen(&v, &crate::zuruecksetzen::Auswahl::default(), jetzt())
        .unwrap();

    assert!(laufend(&v, jetzt()).unwrap().is_none());
}
