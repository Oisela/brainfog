use chrono::{DateTime, FixedOffset};

use super::*;
use crate::bretter;

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-12-03T09:00:00+01:00").unwrap()
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn formel(f: &str, herkunft: Herkunft) -> Fassung {
    Fassung {
        inhalt: Inhalt::Formel {
            formel: f.into(),
            nr: None,
        },
        herkunft,
        skript: None,
    }
}

fn neu(art: AbschnittArt, titel: Option<&str>) -> Wohin {
    Wohin::Neu {
        art,
        aufgabe: Some("1".into()),
        teil: Some("a".into()),
        titel: titel.map(Into::into),
    }
}

/// A sheet on a real board with Given `n = 1,5` and a step with Snell's law (with page).
fn blatt(v: &Vault) -> (Loesungsblatt, Id, Id) {
    let brett = bretter::anlegen(v, "Optik", None, None, None).unwrap();
    let b = anlegen(
        v,
        "Blatt 8, Aufgabe 1",
        brett.id.parse().unwrap(),
        Sprache::En,
        None,
        None,
    )
    .unwrap();
    let (_, n) = anhaengen(
        v,
        b.id,
        neu(AbschnittArt::Gegeben, None),
        formel("$n = 1{,}5$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap();
    let mut snell = formel("$n_1 \\sin\\alpha = n_2 \\sin\\beta$", Herkunft::Hilfe(2));
    snell.skript = Some(Skript {
        quelle: "Optik/Skript.pdf".into(),
        seite: 42,
    });
    let (b, s) = anhaengen(
        v,
        b.id,
        neu(AbschnittArt::Schritt, Some("Snell's law")),
        snell,
        jetzt(),
    )
    .unwrap();
    (b, n, s)
}

fn log(v: &Vault, b: &Loesungsblatt) -> Vec<crate::log::Event> {
    protokoll::lesen(v, Some(&b.brett.to_string()))
        .unwrap()
        .into_iter()
        .filter(|e| e["art"] == "wb_blatt_geaendert")
        .collect()
}

#[test]
fn appended_at_the_bottom_and_logged() {
    let (_d, v) = vault();
    let (b, n, s) = blatt(&v);
    assert_eq!(b.fassung, 3);
    let (b, e) = anhaengen(
        &v,
        b.id,
        Wohin::Unten,
        formel("$\\beta = 19{,}5^\\circ$", Herkunft::Zeitdruck),
        jetzt(),
    )
    .unwrap();
    let ids: Vec<Vec<Id>> = b
        .abschnitte
        .iter()
        .map(|a| a.zeilen.iter().map(|z| z.id).collect())
        .collect();
    assert_eq!(ids, vec![vec![n], vec![s, e]]);
    assert_eq!(
        b.zeile(s).unwrap().fassung.skript.as_ref().unwrap().seite,
        42
    );

    let log = log(&v, &b);
    assert_eq!(log.len(), 3);
    assert_eq!(log[2]["tat"], "angehaengt");
    assert_eq!(log[2]["zeile"], e.to_string());
    assert_eq!(log[2]["abschnitt"], b.abschnitte[1].id.to_string());
    assert_eq!(log[2]["herkunft"], "zeitdruck");

    // An empty sheet has no bottom yet.
    let leer = anlegen(&v, "Leer", b.brett, Sprache::De, None, None).unwrap();
    let f = anhaengen(
        &v,
        leer.id,
        Wohin::Unten,
        formel("$x$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap_err()
    .to_string();
    assert!(f.contains("keinen Abschnitt"), "{f}");
}

#[test]
fn replaced_in_place_without_moving_and_marked() {
    let (_d, v) = vault();
    let (b, n, s) = blatt(&v);
    let vorher = b.clone();
    let b = ersetzen(
        &v,
        b.id,
        n,
        formel("$n = 1{,}33$", Herkunft::TutorHinweis),
        jetzt(),
    )
    .unwrap();
    let z = &b.abschnitte[0].zeilen[0];
    assert_eq!(z.id, n);
    assert_eq!(
        z.vorher,
        vec![vorher.abschnitte[0].zeilen[0].fassung.clone()]
    );
    // Nothing else changed: the step below is as it was.
    assert_eq!(b.abschnitte[1], vorher.abschnitte[1]);
    assert_eq!(b.zeile(s), vorher.zeile(s));

    let log = log(&v, &b);
    let e = log.last().unwrap();
    assert_eq!(e["tat"], "ersetzt");
    assert_eq!(e["herkunft"], "tutor_hinweis");
    assert!(e["womit"].get("vorher").is_none());

    // The same again, or a line that is not there: refused, nothing written.
    let gleich = formel("$n = 1{,}33$", Herkunft::TutorHinweis);
    assert!(ersetzen(&v, b.id, n, gleich, jetzt()).is_err());
    assert!(ersetzen(
        &v,
        b.id,
        Id::new(),
        formel("$x$", Herkunft::Angesagt),
        jetzt()
    )
    .is_err());
    assert_eq!(lesen(&v, b.id).unwrap().unwrap(), b);
}

#[test]
fn notes_are_never_the_tutors_to_change() {
    let (_d, v) = vault();
    let (b, n, s) = blatt(&v);
    let (_, notiz) = super::notiz(
        &v,
        b.id,
        Wer::Nutzer,
        Anker {
            zeile: n,
            ausschnitt: None,
        },
        "Glas, nicht Wasser!",
    )
    .unwrap();
    let (b, hinweis) = super::notiz(
        &v,
        b.id,
        Wer::Tutor,
        Anker {
            zeile: s,
            ausschnitt: Some("\\sin\\beta".into()),
        },
        "Hier steht der gesuchte Winkel.",
    )
    .unwrap();
    assert_eq!(b.notizen[0].id, notiz);
    assert_eq!(b.hinweise[0].id, hinweis);

    let f = notiz_aendern(&v, b.id, Wer::Tutor, notiz, Some("anders"))
        .unwrap_err()
        .to_string();
    assert!(f.contains("nie"), "{f}");
    assert!(notiz_aendern(&v, b.id, Wer::Tutor, notiz, None).is_err());
    assert!(notiz_aendern(&v, b.id, Wer::Nutzer, hinweis, None).is_err());
    assert_eq!(lesen(&v, b.id).unwrap().unwrap(), b);

    // Each changes and takes away their own.
    let b = notiz_aendern(&v, b.id, Wer::Nutzer, notiz, Some("Glas: $n = 1{,}5$")).unwrap();
    assert_eq!(b.notizen[0].text, "Glas: $n = 1{,}5$");
    let b = notiz_aendern(&v, b.id, Wer::Tutor, hinweis, None).unwrap();
    assert!(b.hinweise.is_empty());

    // A cut-out that is not in the formula is refused by the format.
    let falsch = Anker {
        zeile: s,
        ausschnitt: Some("\\cos".into()),
    };
    assert!(super::notiz(&v, b.id, Wer::Tutor, falsch, "x").is_err());
}

#[test]
fn symbols_with_meaning_and_unit_and_headings_by_language() {
    let (_d, v) = vault();
    let (b, _, _) = blatt(&v);
    let n = |bedeutung: &str| Symbol {
        zeichen: "$n$".into(),
        bedeutung: bedeutung.into(),
        einheit: Some("1".into()),
    };
    symbol(&v, b.id, n("index")).unwrap();
    let b = symbol(&v, b.id, n("refractive index")).unwrap();
    assert_eq!(b.symbole, vec![n("refractive index")]);

    assert_eq!(b.sprache.ueberschrift(AbschnittArt::Gegeben), Some("Given"));
    assert_eq!(
        Sprache::De.ueberschrift(AbschnittArt::Gesucht),
        Some("Gesucht")
    );
    assert_eq!(Sprache::De.ueberschrift(AbschnittArt::Schritt), None);
}

#[test]
fn a_restart_reads_the_same_state_and_lost_lines_come_back_from_the_log() {
    let dir = tempfile::tempdir().unwrap();
    let (b, n, _) = {
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        blatt(&v)
    };
    let v = Vault::open(dir.path()).unwrap();
    assert_eq!(stand(&v, b.id).unwrap(), Some(b.clone()));

    // The file loses the next two changes (e.g. an older version synced over it).
    let alt = std::fs::read_dir(v.path(ORDNER))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let gesichert = std::fs::read(&alt).unwrap();
    ersetzen(
        &v,
        b.id,
        n,
        formel("$n = 1{,}4$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap();
    let (voll, e) = anhaengen(
        &v,
        b.id,
        Wohin::Unten,
        formel("$\\beta = 19{,}5^\\circ$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap();
    std::fs::write(&alt, gesichert).unwrap();
    assert_eq!(lesen(&v, b.id).unwrap().unwrap(), b);

    let s = stand(&v, b.id).unwrap().unwrap();
    assert_eq!(s.abschnitte, voll.abschnitte);
    // The next change builds on that state and writes it back.
    let (s, _) = anhaengen(
        &v,
        b.id,
        Wohin::Unten,
        formel("$c$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap();
    assert!(s.zeile(e).is_some());
    assert_eq!(lesen(&v, b.id).unwrap().unwrap(), s);
    assert_eq!(stand(&v, b.id).unwrap().unwrap(), s);
}

#[test]
fn diverging_replacements_from_two_devices_never_go_back_to_an_older_version() {
    let (_d, v) = vault();
    let (b, n, _) = blatt(&v);
    let a = b.zeile(n).unwrap().fassung.clone();
    let alt = std::fs::read_dir(v.path(ORDNER))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let gesichert = std::fs::read(&alt).unwrap();
    // Device 1 replaces A by B; its file is lost. Device 2 replaces A by C.
    let fb = formel("$n = 1{,}4$", Herkunft::Angesagt);
    let fc = formel("$n = 1{,}33$", Herkunft::TutorHinweis);
    ersetzen(&v, b.id, n, fb.clone(), jetzt()).unwrap();
    std::fs::write(&alt, &gesichert).unwrap();
    let c = ersetzen(&v, b.id, n, fc.clone(), jetzt()).unwrap();
    // C built on the recovered B, so the file has the whole history already.
    assert_eq!(c.zeile(n).unwrap().vorher, vec![a.clone(), fb.clone()]);

    // The file only has C with vorher [A] (the other device's), the log has B before C.
    let mut nur_c = c.clone();
    let z = nur_c.abschnitte[0]
        .zeilen
        .iter_mut()
        .find(|z| z.id == n)
        .unwrap();
    z.vorher = vec![a.clone()];
    crate::atomic::write_json(&alt, &serde_json::to_value(&nur_c).unwrap()).unwrap();
    let s = stand(&v, b.id).unwrap().unwrap();
    let z = s.zeile(n).unwrap();
    assert_eq!(z.fassung, fc);
    assert_eq!(z.vorher, vec![a.clone(), fb.clone()]);
    // The next change writes that state back.
    anhaengen(
        &v,
        b.id,
        Wohin::Unten,
        formel("$c$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap();
    assert_eq!(
        lesen(&v, b.id).unwrap().unwrap().zeile(n).unwrap().vorher,
        vec![a, fb]
    );
}

/// 7. 12.: what is given is open from the start, even if the preparation covered it.
#[test]
fn given_lines_without_script_are_open_and_script_formulas_stay_covered() {
    let (_d, v) = vault();
    let brett = bretter::anlegen(&v, "Optik", None, None, None).unwrap();
    let mut mit_skript = formel("$H = \\hbar\\omega(n + 1/2)$", Herkunft::Vorbereitet);
    mit_skript.skript = Some(Skript {
        quelle: "Optik/Skript.pdf".into(),
        seite: 12,
    });
    let skript_id = Id::new();
    let b = anlegen_vorbereitet(
        &v,
        "Blatt 5",
        brett.id.parse().unwrap(),
        Sprache::De,
        None,
        None,
        vec![Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Gegeben,
            aufgabe: Some("1".into()),
            teil: None,
            titel: None,
            zeilen: vec![
                Zeile {
                    id: Id::new(),
                    fassung: formel("$d = 1$", Herkunft::Vorbereitet),
                    vorher: Vec::new(),
                    schicht: Some(Schicht::Ansatz),
                    verdeckt: true,
                    pruef_siegel: None,
                },
                Zeile {
                    id: skript_id,
                    fassung: mit_skript,
                    vorher: Vec::new(),
                    schicht: Some(Schicht::Ansatz),
                    verdeckt: true,
                    pruef_siegel: None,
                },
            ],
        }],
    )
    .unwrap();
    let s = stand(&v, b.id).unwrap().unwrap();
    assert!(!s.abschnitte[0].zeilen[0].verdeckt);
    assert!(s.abschnitte[0].zeilen[1].verdeckt);
    let (_, offen) = aufdecken(&v, b.id, &[skript_id], Wie::Klick, jetzt()).unwrap();
    assert_eq!(offen, vec![skript_id]);
    assert!(!stand(&v, b.id).unwrap().unwrap().abschnitte[0].zeilen[1].verdeckt);
}

/// LZ1: a prepared sheet is uncovered line by line, logged, and a lost file version still has
/// the lines open that the log uncovered.
#[test]
fn covered_lines_are_uncovered_logged_and_kept_open_by_the_log() {
    let (_d, v) = vault();
    let brett = bretter::anlegen(&v, "Optik", None, None, None).unwrap();
    let zeile = |f: &str, schicht| Zeile {
        id: Id::new(),
        fassung: formel(f, Herkunft::Vorbereitet),
        vorher: Vec::new(),
        schicht: Some(schicht),
        verdeckt: true,
        pruef_siegel: None,
    };
    let zeilen = vec![
        zeile("$a$", Schicht::Ansatz),
        zeile("$b$", Schicht::Zwischen),
        zeile("$c$", Schicht::Zwischen),
    ];
    let ids: Vec<Id> = zeilen.iter().map(|z| z.id).collect();
    let b = anlegen_vorbereitet(
        &v,
        "Blatt 8",
        brett.id.parse().unwrap(),
        Sprache::De,
        None,
        None,
        vec![Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Schritt,
            aufgabe: Some("1".into()),
            teil: None,
            titel: Some("Weg".into()),
            zeilen,
        }],
    )
    .unwrap();
    fn alle(b: &Loesungsblatt) -> Vec<&Abschnitt> {
        b.abschnitte.iter().collect()
    }
    assert_eq!(naechste_stufe(&alle(&b)), ids[..1]);
    let gesichert = std::fs::read(datei_von(&v.path(ORDNER), b.id).unwrap().unwrap()).unwrap();

    let (b2, offen) = aufdecken(&v, b.id, &ids[..1], Wie::Klick, jetzt()).unwrap();
    assert_eq!(offen, ids[..1]);
    assert_eq!(naechste_stufe(&alle(&b2)), ids[1..]);
    // Already open: nothing more, no line in the log.
    let (_, nichts) = aufdecken(&v, b.id, &ids[..1], Wie::Klick, jetzt()).unwrap();
    assert!(nichts.is_empty());
    let log: Vec<_> = protokoll::lesen(&v, Some(&brett.id))
        .unwrap()
        .into_iter()
        .filter(|e| e["art"] == AUFGEDECKT)
        .collect();
    assert_eq!(log.len(), 1);
    assert_eq!(
        (&log[0]["wie"], &log[0]["zeilen"][0]),
        (&json!("klick"), &json!(ids[0].to_string()))
    );

    // The file goes back to all covered (another device), the log keeps the first line open.
    std::fs::write(
        datei_von(&v.path(ORDNER), b.id).unwrap().unwrap(),
        gesichert,
    )
    .unwrap();
    assert!(lesen(&v, b.id).unwrap().unwrap().abschnitte[0].zeilen[0].verdeckt);
    assert!(!stand(&v, b.id).unwrap().unwrap().abschnitte[0].zeilen[0].verdeckt);
}

#[test]
fn naechste_stufe_never_crosses_section_boundary_for_same_layer() {
    let zeile = |f: &str, schicht| Zeile {
        id: Id::new(),
        fassung: formel(f, Herkunft::Vorbereitet),
        vorher: Vec::new(),
        schicht: Some(schicht),
        verdeckt: true,
        pruef_siegel: None,
    };
    let z1 = zeile("$\\langle E \\rangle = 0$", Schicht::Zwischen);
    let z2 = zeile("$\\langle E^2 \\rangle = \\hbar\\omega$", Schicht::Zwischen);
    let z3 = zeile("$\\Delta E = \\sqrt{\\hbar\\omega}$", Schicht::Ergebnis);
    let (id1, id2, id3) = (z1.id, z2.id, z3.id);
    let mut abschnitte = vec![
        Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Schritt,
            aufgabe: Some("1".into()),
            teil: Some("a".into()),
            titel: Some("Mean field".into()),
            zeilen: vec![z1],
        },
        Abschnitt {
            id: Id::new(),
            art: AbschnittArt::Schritt,
            aufgabe: Some("1".into()),
            teil: Some("a".into()),
            titel: Some("Square of the field".into()),
            zeilen: vec![z2, z3],
        },
    ];
    let refs = |a: &[Abschnitt]| naechste_stufe(&a.iter().collect::<Vec<_>>());
    // Section 1 only: must not open any line of section 2 even though both are `Zwischen`.
    assert_eq!(refs(&abschnitte), vec![id1]);
    abschnitte[0].zeilen[0].verdeckt = false;
    // Next call opens section 2's `Zwischen` line, still stopping before `Ergebnis`.
    assert_eq!(refs(&abschnitte), vec![id2]);
    abschnitte[1].zeilen[0].verdeckt = false;
    assert_eq!(refs(&abschnitte), vec![id3]);
    abschnitte[1].zeilen[1].verdeckt = false;
    assert!(refs(&abschnitte).is_empty());
}

#[test]
fn missing_device_refuses_before_writing_sheet_file() {
    let (d, v) = vault();
    let (b, n, _) = blatt(&v);
    std::fs::remove_file(d.path().join(".lern/geraet")).unwrap();
    let v_ohne = Vault::open(d.path()).unwrap();
    assert!(ersetzen(
        &v_ohne,
        b.id,
        n,
        formel("$n = 1{,}33$", Herkunft::Angesagt),
        jetzt(),
    )
    .is_err());
    assert_eq!(lesen(&v, b.id).unwrap(), Some(b));
}

#[test]
fn ersetzen_succeeds_after_user_note_anchors_on_old_formula() {
    let (_d, v) = vault();
    let (b, n, _) = blatt(&v);
    notiz(
        &v,
        b.id,
        Wer::Nutzer,
        Anker {
            zeile: n,
            ausschnitt: Some("1{,}5".into()),
        },
        "Brechungsindex prüfen",
    )
    .unwrap();
    let neu = ersetzen(
        &v,
        b.id,
        n,
        formel("$n = 1{,}33$", Herkunft::Angesagt),
        jetzt(),
    )
    .unwrap();
    assert_eq!(neu.notizen.len(), 1);
    assert_eq!(neu.zeile(n).unwrap().vorher.len(), 1);
}

#[test]
fn anhaengen_und_ersetzen_mit_siegel_speichert_und_aktualisiert_im_log() {
    let (_d, v) = vault();
    let (b, _, _) = blatt(&v);

    let (b2, z_id) = anhaengen_mit_siegel(
        &v,
        b.id,
        Wohin::Unten,
        formel("$2x = 6$", Herkunft::Angesagt),
        Some(PruefSiegel::GeprueftFalsch {
            grund: "Faktor weicht ab.".into(),
        }),
        jetzt(),
    )
    .unwrap();
    assert_eq!(
        b2.zeile(z_id).unwrap().pruef_siegel,
        Some(PruefSiegel::GeprueftFalsch {
            grund: "Faktor weicht ab.".into()
        })
    );

    // Replacing with a checked line updates the persisted seal.
    let b3 = ersetzen_mit_siegel(
        &v,
        b.id,
        z_id,
        formel("$x = 3$", Herkunft::TutorHinweis),
        Some(PruefSiegel::GeprueftRichtig),
        jetzt(),
    )
    .unwrap();
    assert_eq!(
        b3.zeile(z_id).unwrap().pruef_siegel,
        Some(PruefSiegel::GeprueftRichtig)
    );
    assert_eq!(b3.zeile(z_id).unwrap().vorher.len(), 1);

    // Rebuilding from log if file lags behind restores the latest seal too.
    let mut alt_mit_fassung = b;
    alt_mit_fassung.fassung = b3.fassung;
    let pfad = std::fs::read_dir(v.path(ORDNER))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    std::fs::write(
        &pfad,
        serde_json::to_string_pretty(&alt_mit_fassung).unwrap(),
    )
    .unwrap();
    let wieder = stand(&v, b3.id).unwrap().unwrap();
    assert_eq!(
        wieder.zeile(z_id).unwrap().pruef_siegel,
        Some(PruefSiegel::GeprueftRichtig)
    );
}

#[test]
fn ersetzen_der_vorzeile_entfernt_veraltetes_siegel_auch_aus_dem_log() {
    for (z2_formel, z2_siegel) in [
        // Scenario A: valid derivation becomes stale when predecessor changes.
        ("$x = 4$", PruefSiegel::GeprueftRichtig),
        // Scenario B: contradiction becomes stale when predecessor is fixed.
        (
            "$x = 3$",
            PruefSiegel::GeprueftFalsch {
                grund: "Dieser Schritt ist nicht äquivalent zum vorherigen.".into(),
            },
        ),
    ] {
        let (_d, v) = vault();
        let brett = bretter::anlegen(&v, "Algebra", None, None, None).unwrap();
        let b = anlegen(
            &v,
            "Blatt 1",
            brett.id.parse().unwrap(),
            Sprache::De,
            None,
            None,
        )
        .unwrap();
        let (_, z1) = anhaengen_mit_siegel(
            &v,
            b.id,
            neu(AbschnittArt::Schritt, Some("Gleichung")),
            formel("$2x = 8$", Herkunft::Angesagt),
            Some(PruefSiegel::Ungeprueft {
                grund: "Einzelgleichung".into(),
            }),
            jetzt(),
        )
        .unwrap();
        let (b_vor, z2) = anhaengen_mit_siegel(
            &v,
            b.id,
            Wohin::Unten,
            formel(z2_formel, Herkunft::Angesagt),
            Some(z2_siegel.clone()),
            jetzt(),
        )
        .unwrap();
        assert_eq!(b_vor.zeile(z2).unwrap().pruef_siegel, Some(z2_siegel));

        // Save file state before replacing line 1 to simulate a stale file during log recovery.
        let pfad = datei_von(&v.path(ORDNER), b.id).unwrap().unwrap();
        let vor_ersatz = std::fs::read(&pfad).unwrap();

        // Replace line 1: line 2's derived seal must be cleared immediately.
        let b_nach = ersetzen_mit_siegel(
            &v,
            b.id,
            z1,
            formel("$2x = 6$", Herkunft::TutorHinweis),
            Some(PruefSiegel::Ungeprueft {
                grund: "Einzelgleichung".into(),
            }),
            jetzt(),
        )
        .unwrap();
        assert_eq!(b_nach.zeile(z2).unwrap().pruef_siegel, None);
        assert_eq!(
            lesen(&v, b.id)
                .unwrap()
                .unwrap()
                .zeile(z2)
                .unwrap()
                .pruef_siegel,
            None
        );

        // Even after rolling the file back, `stand` (`mit_log`) clears the stale seal.
        std::fs::write(&pfad, vor_ersatz).unwrap();
        let wieder = stand(&v, b.id).unwrap().unwrap();
        assert_eq!(
            wieder.zeile(z1).unwrap().fassung.inhalt,
            Inhalt::Formel {
                formel: "$2x = 6$".into(),
                nr: None,
            }
        );
        assert_eq!(wieder.zeile(z2).unwrap().pruef_siegel, None);
    }
}

#[test]
fn ersetzen_laesst_eigenstaendige_kette_unberuehrt_und_behaelt_spaeteres_siegel() {
    let (_d, v) = vault();
    let brett = bretter::anlegen(&v, "Algebra", None, None, None).unwrap();
    let b = anlegen(
        &v,
        "Blatt 2",
        brett.id.parse().unwrap(),
        Sprache::De,
        None,
        None,
    )
    .unwrap();
    let (_, z1) = anhaengen_mit_siegel(
        &v,
        b.id,
        neu(AbschnittArt::Schritt, Some("Gleichung")),
        formel("$2x = 8$", Herkunft::Angesagt),
        None,
        jetzt(),
    )
    .unwrap();
    let (_, z_kette) = anhaengen_mit_siegel(
        &v,
        b.id,
        Wohin::Unten,
        Fassung {
            inhalt: Inhalt::Kette {
                formeln: vec!["$3y = 9$".into(), "$y = 3$".into()],
            },
            herkunft: Herkunft::Angesagt,
            skript: None,
        },
        Some(PruefSiegel::GeprueftRichtig),
        jetzt(),
    )
    .unwrap();
    let b2 = ersetzen_mit_siegel(
        &v,
        b.id,
        z1,
        formel("$2x = 6$", Herkunft::TutorHinweis),
        None,
        jetzt(),
    )
    .unwrap();
    assert_eq!(
        b2.zeile(z_kette).unwrap().pruef_siegel,
        Some(PruefSiegel::GeprueftRichtig)
    );

    // If a following formula line is replaced *after* the predecessor, `mit_log` keeps the newer seal.
    let (_, z3) = anhaengen_mit_siegel(
        &v,
        b.id,
        Wohin::Unten,
        formel("$a = 1$", Herkunft::Angesagt),
        None,
        jetzt(),
    )
    .unwrap();
    let (_, z4) = anhaengen_mit_siegel(
        &v,
        b.id,
        Wohin::Unten,
        formel("$b = 2$", Herkunft::Angesagt),
        Some(PruefSiegel::GeprueftRichtig),
        jetzt(),
    )
    .unwrap();
    let pfad = datei_von(&v.path(ORDNER), b.id).unwrap().unwrap();
    let vor_beiden = std::fs::read(&pfad).unwrap();
    ersetzen_mit_siegel(
        &v,
        b.id,
        z3,
        formel("$2x = 6$", Herkunft::TutorHinweis),
        None,
        jetzt(),
    )
    .unwrap();
    ersetzen_mit_siegel(
        &v,
        b.id,
        z4,
        formel("$x = 3$", Herkunft::TutorHinweis),
        Some(PruefSiegel::GeprueftRichtig),
        jetzt(),
    )
    .unwrap();
    std::fs::write(&pfad, vor_beiden).unwrap();
    let wieder = stand(&v, b.id).unwrap().unwrap();
    assert_eq!(
        wieder.zeile(z4).unwrap().pruef_siegel,
        Some(PruefSiegel::GeprueftRichtig)
    );
}
