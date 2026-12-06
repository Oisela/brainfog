use std::path::PathBuf;

use super::*;
use crate::{applets, fachformat, heute, wobinich};

fn beispiel() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault")
}

#[test]
fn every_state_is_there() {
    let tmp = tempfile::tempdir().unwrap();
    let ziel = tmp.path().join("testvault");
    let jetzt = chrono::Local::now().fixed_offset();
    let tag = jetzt.date_naive();
    let v = erzeuge(&beispiel(), &ziel, jetzt).unwrap();
    assert!(Vault::open(&ziel).unwrap().info().test);
    assert!(wobinich::wo_bin_ich(&v, jetzt).unwrap().test_vault);
    // As after `lern init`: a sync of the test vault must not commit the device's own `.lern/`.
    assert_eq!(
        std::fs::read_to_string(ziel.join(".gitignore")).unwrap(),
        crate::vault::VAULT_GITIGNORE
    );

    // Lessons: one finished, one halfway (where "Heute" goes on), one never begun.
    let sitzungen = log::read_all(&v.path("sitzungen")).unwrap().events;
    let lektionen = objekte::list(&v, Typ::Lektion).unwrap().0;
    assert_eq!(lektionen.len(), 7);
    let kurz = lektionen
        .iter()
        .find(|l| l.titel().contains("Skript-Auszug"))
        .unwrap();
    let kurz = std::fs::read_to_string(&kurz.path).unwrap();
    assert_eq!(crate::lektion::lade(&kurz).unwrap().schritte.len(), 2);
    assert_eq!(heute::abgeschlossene(&sitzungen).len(), 1);
    let begonnen = |id: String| {
        sitzungen
            .iter()
            .any(|e| e.get("lektion").and_then(Value::as_str) == Some(id.as_str()))
    };
    assert_eq!(
        lektionen
            .iter()
            .filter(|l| !begonnen(l.id().unwrap().to_string()))
            .count(),
        5
    );
    let weiter = heute::heute(&v, jetzt).unwrap().weiter.unwrap();
    assert!(weiter.nummer > 1 && weiter.nummer < weiter.schritte);

    // A tutor can show the applet with its code and write over the bridge, here only.
    assert!(v.path("applets/test-feder/applet.js").is_file());
    assert!(crate::bruecke::schreiben_erlaubt(&v));

    // The sheet: every state of a part, "nochmal rechnen" due for one and not yet for another.
    let (_, b) = blatt::naechstes(&v, tag).unwrap().unwrap();
    assert_eq!((b.offen, b.hilfe, b.allein), (1, 2, 1));
    let nochmal = blatt::nochmal_rechnen(&v, tag).unwrap();
    assert!(nochmal.iter().any(|n| n.nr == "4" && n.dran));
    assert!(nochmal.iter().any(|n| n.nr == "2" && !n.dran));

    // Every part of the first sheet has its task and a hint, so a tutor can work with it.
    let blatt_text = std::fs::read_to_string(uebersicht_datei(&v, "Übungsblatt 1 (Test)")).unwrap();
    assert_eq!(blatt_text.matches("hinweise:").count(), 4);
    assert!(blatt_text.contains("Bewegungsgleichung"));

    // Three subjects with topics (and four of 0.8.20), and a released past exam.
    assert_eq!(objekte::list(&v, Typ::Fach).unwrap().0.len(), 7);
    assert_eq!(objekte::list(&v, Typ::Thema).unwrap().0.len(), 4 + 9);
    let klausur = objekte::list(&v, Typ::Pruefung)
        .unwrap()
        .0
        .into_iter()
        .find(|p| p.titel() == "Mechanik Klausur (Test)")
        .unwrap();
    assert!(!crate::altpruefung::verdeckt(&klausur.doc));
    let optik = std::fs::read_to_string(uebersicht_datei(&v, "Optik Blatt 2 (Test)")).unwrap();
    let mechanik = klausur.doc.get_str("fach").unwrap();
    assert!(
        !optik.contains(mechanik),
        "the PDF sheet is in the second subject"
    );

    let t = tafeln::liste(&v, None).unwrap();
    assert_eq!(t.len(), 7);
    assert_eq!(t.iter().filter(|t| t.thema.is_some()).count(), 6);
    assert!(t
        .iter()
        .any(|t| t.titel == "Tafel ohne Thema" && t.thema.is_none()));
    assert!(t
        .iter()
        .any(|t| t.titel == "Gauß für eine Punktladung" && t.thema.is_some()));
    for key in ["funktion", "zeiger", "herleitung", "whiteboard"] {
        assert!(t.iter().any(|t| t.vorlage.as_deref() == Some(key)), "{key}");
    }
    let fach = b.fach.as_str();
    assert!(!applets::applets_liste(&v, fach)
        .unwrap()
        .unwrap()
        .is_empty());

    // v0.6 subject, topics, lesson, applets, and notes (one with wiki-link + SVG, one without subject).
    let tp3 = objekte::list(&v, Typ::Fach)
        .unwrap()
        .0
        .into_iter()
        .find(|f| f.titel() == "Theoretische Physik III")
        .unwrap();
    let tp3_id = tp3.id().unwrap();
    let tp3_applets = applets::applets_liste(&v, &tp3_id.to_string())
        .unwrap()
        .unwrap();
    for key in ["gauss-fluss", "feld-3d"] {
        assert!(
            v.path(&format!("applets/{key}/applet.js")).is_file(),
            "{key}"
        );
        assert!(
            v.path(&format!("applets/{key}/meta.json")).is_file(),
            "{key}"
        );
        assert!(
            tp3_applets
                .iter()
                .any(|a| a.key == key && a.kaputt.is_none()),
            "{key}"
        );
    }
    assert!(lektionen.iter().any(|l| l.titel() == "Gaußsches Gesetz"));

    // Cards: one due after a review long ago, one reviewed today and not due.
    let faellig = karten::faellige_karten(&v, tag).unwrap();
    assert!(faellig.iter().any(|f| !f.neu));
    let bewertet = karten::stand(&v).unwrap();
    // The third is the card of the paused subject of 0.8.20.
    assert_eq!(bewertet.len(), 3);
    assert!(bewertet
        .keys()
        .any(|k| !faellig.iter().any(|f| &f.karte.id == k)));

    // The example board, so the board probe has a real one at once.
    let bretter = crate::bretter::liste(&v).unwrap();
    assert_eq!(bretter.len(), 1);
    let st = crate::bretter::lesen(&v, &bretter[0].id).unwrap();
    assert!(st.elemente.len() == 7 && st.gemeldet.is_empty());
    assert!(st
        .elemente
        .iter()
        .any(|e| e.element.get("art").and_then(Value::as_str) == Some("frage")));

    let fb = feedback::feedback_liste(&v).unwrap();
    assert!(fb.len() == 1 && !fb[0].status.abgeschlossen());
    let notizen = notizen::liste(&v).unwrap().notizen;
    // Three of the base vault and the four texts of the writing coach (0.8.30).
    assert_eq!(notizen.len(), 7);
    let tp3_notiz = notizen.iter().find(|n| n.fach == Some(tp3_id)).unwrap();
    assert!(tp3_notiz.text.contains("[[") && tp3_notiz.text.contains("](anhang/"));
    let svg_rel = tp3_notiz
        .text
        .split("](")
        .nth(1)
        .and_then(|rest| rest.split(')').next())
        .unwrap();
    assert!(v.path(svg_rel).is_file(), "{svg_rel}");
    assert!(notizen.iter().any(|n| n.fach.is_none()));
    assert_eq!(erfahrungen::geltende(&v).unwrap().len(), 1);
}

fn uebersicht_datei(v: &Vault, titel: &str) -> PathBuf {
    objekte::list(v, Typ::Pruefung)
        .unwrap()
        .0
        .into_iter()
        .find(|p| p.titel() == titel)
        .unwrap()
        .path
}

#[test]
fn refuses_a_folder_with_content() {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("etwas.md"), "x").unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    assert!(erzeuge(&beispiel(), tmp.path(), jetzt).is_err());
    assert!(!tmp.path().join("vault.json").exists());
}

#[test]
fn datei_vaults_for_the_first_start_and_a_second_device() {
    let tmp = tempfile::tempdir().unwrap();
    let ort = tmp.path();
    let v = erzeuge(
        &beispiel(),
        &ort.join("vault"),
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    datei_vaults(&v, ort).unwrap();

    // Vault A: about ten top-level folders with digits, spaces and umlauts, two levels deep.
    let a = ort.join("vault-a");
    let oben: Vec<String> = std::fs::read_dir(&a)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert!(oben.len() >= 10, "{oben:?}");
    for name in [
        "00_Inbox",
        "09-Theoretische Physik III",
        "08-Größen und Einheiten",
    ] {
        assert!(oben.iter().any(|o| o == name), "{name} fehlt in {oben:?}");
    }
    let lang = std::fs::read(a.join(LANGES_PDF)).unwrap();
    assert!(
        String::from_utf8_lossy(&lang)
            .matches("/Type /Page ")
            .count()
            > 20
    );
    let md = std::fs::read_to_string(a.join("03-Mechanik/Notizen/Federpendel.md")).unwrap();
    assert!(!md.starts_with("---") && md.contains("[[") && md.contains('$'));
    for f in [
        "04-Optik/Bilder/Strahlengang.svg",
        "05-Elektrodynamik/Protokoll/Protokoll.tex",
    ] {
        assert!(a.join(f).is_file(), "{f}");
    }
    let b = ort.join("vault-b");
    assert_eq!(std::fs::read_dir(&b).unwrap().count(), 1);
    assert_eq!(std::fs::read_dir(b.join("Handschrift")).unwrap().count(), 2);
    assert!(ort.join(NEU).is_file());

    // v0.6 Datei-Vault A additions: 48-page script with 4π formula on p. 42 & image, frontmatter MD,
    // Vault A registered with Cortex on, whiteboard "Gauß und Coulomb", and executable umzug.sh.
    let skript_rel = "09-Theoretische Physik III/Skriptum/Teil 1/Elektrostatik.pdf";
    let skript = std::fs::read(a.join(skript_rel)).unwrap();
    let skript_lossy = String::from_utf8_lossy(&skript);
    assert_eq!(skript_lossy.matches("/Type /Page ").count(), 48);
    assert!(skript_lossy.contains("/Count 48"));
    assert!(skript_lossy.contains("/Subtype /Image"));
    assert!(skript_lossy.contains("/Width 16") && skript_lossy.contains("/Height 16"));
    assert!(
        skript
            .windows(b"E\\(r\\) = Q / \\(4) Tj /F2 12 Tf (p) Tj /F1 12 Tf ( ) Tj /F2 12 Tf (e) Tj /F1 12 Tf (0 r\xB2\\))".len())
            .any(|w| w == b"E\\(r\\) = Q / \\(4) Tj /F2 12 Tf (p) Tj /F1 12 Tf ( ) Tj /F2 12 Tf (e) Tj /F1 12 Tf (0 r\xB2\\))"),
        "Seite 42 fehlt die 4π-Formel"
    );

    let mit_kopf =
        std::fs::read_to_string(a.join("09-Theoretische Physik III/Notizen/Gaußsches Gesetz.md"))
            .unwrap();
    assert!(
        mit_kopf.starts_with("---\n")
            && mit_kopf.contains("tags:")
            && mit_kopf.contains("aliases:")
            && mit_kopf.contains('$')
    );

    let bekannt_v1 = dateien::vaults(&v).unwrap();
    assert_eq!(bekannt_v1.len(), 1);
    assert!(bekannt_v1[0].pfad.is_some());
    assert!(a.join(dateien::ERKENNUNG).is_file());
    assert!(dateien::cortexe(&v, bekannt_v1[0].id)
        .unwrap()
        .contains(&"09-Theoretische Physik III".to_string()));

    let bretter = crate::bretter::liste(&v).unwrap();
    let wb = bretter
        .iter()
        .find(|b| b.titel == "Gauß und Coulomb")
        .expect("Gauß und Coulomb board");
    // It stands in the overview under its Cortex (test finding 1).
    assert!(crate::bretter::whiteboards::liste(&v)
        .unwrap()
        .iter()
        .any(|w| w.id == wb.id && w.cortex == "09-Theoretische Physik III"));
    let stand = crate::bretter::lesen(&v, &wb.id).unwrap();
    assert_eq!(stand.elemente.len(), 5);
    assert_eq!(stand.verbindungen.len(), 2);
    assert!(stand.gemeldet.is_empty());
    let ausschnitt = stand
        .elemente
        .iter()
        .find(|e| e.element.get("art").and_then(Value::as_str) == Some("ausschnitt"))
        .unwrap();
    assert_eq!(
        ausschnitt.element.get("seite").and_then(Value::as_u64),
        Some(42)
    );
    let quelle = ausschnitt
        .element
        .get("quelle")
        .and_then(Value::as_str)
        .unwrap();
    assert_eq!(quelle, skript_rel);
    assert!(crate::pdf::fund(&v, quelle).unwrap().is_some());

    // Second device: the same vault, it knows Vault A from the memory but not where it lies here.
    let v2 = Vault::open(&ort.join("geraet2/vault")).unwrap();
    assert!(v2.info().test && v2.info().id == v.info().id);
    assert_eq!(v2.device().unwrap().as_deref(), Some(GERAET_2));
    let bekannt = dateien::vaults(&v2).unwrap();
    assert!(bekannt.len() == 1 && bekannt[0].pfad.is_none());
    // Picking the folder recognises it (test 15), one file has not arrived yet (test 14).
    let e = dateien::einrichten(&v2, &ort.join("geraet2/vault-a")).unwrap();
    assert!(e.schon_bekannt);
    let fehlt: Vec<_> = dateien::dateien(&v2, e.id)
        .unwrap()
        .into_iter()
        .filter(|d| !d.da)
        .map(|d| d.pfad)
        .collect();
    assert_eq!(fehlt, [LANGES_PDF]);

    // Never over existing folders.
    assert!(datei_vaults(&v, ort).is_err());
}

#[test]
fn umzug_on_generated_testvault() {
    use std::collections::HashMap;
    let tmp = tempfile::tempdir().unwrap();
    let ort = tmp.path();
    let v = erzeuge(
        &beispiel(),
        &ort.join("vault"),
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    datei_vaults(&v, ort).unwrap();

    let sh_path = ort.join("umzug.sh");
    assert!(sh_path.is_file());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&sh_path).unwrap().permissions().mode();
        assert!(mode & 0o111 != 0, "umzug.sh must be executable");
    }
    let sh = std::fs::read_to_string(&sh_path).unwrap();
    assert!(sh.contains("--zuordnung") && sh.contains("09-Theoretische Physik III"));

    let faecher = objekte::list(&v, Typ::Fach).unwrap().0;
    let id_von = |titel: &str| {
        faecher
            .iter()
            .find(|f| f.titel() == titel)
            .unwrap()
            .id()
            .unwrap()
            .to_string()
    };
    let zuordnungen = HashMap::from([
        (id_von("Testfach Mechanik"), "03-Mechanik".to_string()),
        (id_von("Testfach Optik"), "04-Optik".to_string()),
        (
            id_von("Theoretische Physik III"),
            "09-Theoretische Physik III".to_string(),
        ),
    ]);
    let opt = |wirklich| crate::umzug::UmzugOptionen {
        nach: ort.join("vault-a"),
        zuordnungen: zuordnungen.clone(),
        wirklich,
    };

    let probe = crate::umzug::umzug(&v, &opt(false)).unwrap();
    let (kopiert, _, kollisionen, uebersprungen) = probe.zaehlung();
    assert_eq!(kollisionen, 0, "{:?}", probe.zeilen());
    assert!(kopiert >= 12, "{:?}", probe.zeilen());
    // The tafel without a topic, and the four subjects of 0.8.20, which have no Cortex.
    assert_eq!(uebersprungen, 5, "{:?}", probe.zeilen());
    let zeilen = probe.zeilen().join("\n");
    assert!(zeilen.contains("gausssches-gesetz"), "{zeilen}");
    assert!(zeilen.contains("gauss-fluss"), "{zeilen}");
    assert!(zeilen.contains("feld-3d"), "{zeilen}");
    assert!(zeilen.contains("tafel-ohne-thema"), "{zeilen}");
    assert!(zeilen.contains("gauss-fuer-eine-punktladung"), "{zeilen}");
    assert!(zeilen.contains("notiz-im-test-vault"), "{zeilen}");
    assert!(zeilen.contains("gausssches-gesetz-notiz"), "{zeilen}");
    assert!(zeilen.contains("lose-notiz-ohne-fach"), "{zeilen}");

    let erster = crate::umzug::umzug(&v, &opt(true)).unwrap();
    let (k1, _, col1, _) = erster.zaehlung();
    assert_eq!(k1, kopiert);
    assert_eq!(col1, 0);

    let zweiter = crate::umzug::umzug(&v, &opt(true)).unwrap();
    let (k2, identisch2, col2, _) = zweiter.zaehlung();
    assert_eq!(k2, 0, "{:?}", zweiter.zeilen());
    assert_eq!(col2, 0);
    assert_eq!(identisch2, kopiert);
}

#[test]
fn kaputte_formel_switch() {
    use std::sync::atomic::AtomicBool;
    let tmp = tempfile::tempdir().unwrap();
    let v_test = erzeuge(
        &beispiel(),
        &tmp.path().join("test"),
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    let v_echt = Vault::init(&tmp.path().join("echt")).unwrap();

    let flag = AtomicBool::new(false);
    assert_eq!(
        v06::kaputte_formel_mit(&v_test, "E = mc^2", false, &flag),
        "E = mc^2"
    );
    assert_eq!(
        v06::kaputte_formel_mit(&v_echt, "E = mc^2", true, &flag),
        "E = mc^2"
    );

    let kaputt = v06::kaputte_formel_mit(&v_test, "E = mc^2", true, &flag);
    assert_ne!(kaputt, "E = mc^2");
    assert!(kaputt.contains("\\frac{1}{"));
    assert_eq!(
        v06::kaputte_formel_mit(&v_test, "E = mc^2", true, &flag),
        "E = mc^2"
    );

    assert_eq!(kaputte_formel(&v_echt, "a^2"), "a^2");
}

#[test]
fn the_pdfs_are_well_formed() {
    let p = pdf("Probe", 3);
    let text = String::from_utf8_lossy(&p);
    assert!(text.starts_with("%PDF-1.4\n") && text.ends_with("%%EOF\n"));
    assert!(text.contains("/Count 3"));
    // Each xref entry points at its object, startxref at the table.
    let start: usize = text
        .rsplit("startxref\n")
        .next()
        .unwrap()
        .lines()
        .next()
        .unwrap()
        .parse()
        .unwrap();
    assert!(text[start..].starts_with("xref\n"));
    for (i, zeile) in text[start..]
        .lines()
        .skip(3)
        .take_while(|z| z.ends_with(" n "))
        .enumerate()
    {
        let ab: usize = zeile[..10].parse().unwrap();
        assert!(
            text[ab..].starts_with(&format!("{} 0 obj", i + 1)),
            "{zeile}"
        );
    }
}

/// v0.7 („Test-Vault“ in `docs/versionen/v0.7.md`): the script has an outline and two figures,
/// sheet 5 has three tasks with parts, data and one hint, a second script lies in a Cortex of its
/// own, and there are a whiteboard without a Cortex and one with handwriting.
#[test]
fn datei_vaults_for_lessons_and_practice() {
    let tmp = tempfile::tempdir().unwrap();
    let ort = tmp.path();
    let v = erzeuge(
        &beispiel(),
        &ort.join("vault"),
        chrono::Local::now().fixed_offset(),
    )
    .unwrap();
    datei_vaults(&v, ort).unwrap();
    let a = ort.join("vault-a");
    let lade = |rel: &str| lopdf::Document::load_mem(&std::fs::read(a.join(rel)).unwrap()).unwrap();

    // Outline: chapters 1–3, three sections each, every entry on its page (tests 1, 2, 4).
    let skript = lade("09-Theoretische Physik III/Skriptum/Teil 1/Elektrostatik.pdf");
    assert_eq!(skript.get_pages().len(), 48);
    let toc = skript.get_toc().unwrap();
    assert!(toc.errors.is_empty(), "{:?}", toc.errors);
    let eintraege: Vec<(usize, &str, usize)> = toc
        .toc
        .iter()
        .map(|t| (t.level, t.title.as_str(), t.page))
        .collect();
    assert_eq!(eintraege.len(), 12);
    assert_eq!(eintraege[0], (1, "1 Ladung und Coulomb-Gesetz", 1));
    assert!(eintraege.contains(&(1, "2 Das Gaußsche Gesetz", 15)));
    assert!(eintraege.contains(&(2, "2.2 Gaußsches Gesetz", 19)));
    assert!(eintraege.contains(&(2, "3.3 Kondensatoren und Feldenergie", 44)));
    // Each page names its section; two figures with captions; the formula stays on page 42.
    let text = |doc: &lopdf::Document, seite: u32| doc.extract_text(&[seite]).unwrap();
    assert!(
        text(&skript, 24).contains("2.3 Anwendungen"),
        "{}",
        text(&skript, 24)
    );
    assert!(text(&skript, 3).contains("Abb. 1.1"));
    assert!(text(&skript, 20).contains("Abb. 2.1"));
    assert!(text(&skript, 42).contains("E(r) = Q /"));

    // Sheet 5: three tasks with two to three parts, data, one hint, pages of the script.
    let blatt = lade(BLATT_5);
    let blatt_text = text(&blatt, 1) + &text(&blatt, 2);
    for aufgabe in ["Aufgabe 1", "Aufgabe 2", "Aufgabe 3"] {
        assert!(blatt_text.contains(aufgabe), "{blatt_text}");
    }
    assert_eq!(blatt_text.matches("Angaben:").count(), 3);
    assert_eq!(blatt_text.matches("Hinweis").count(), 1);
    assert_eq!(blatt_text.matches("a) ").count(), 3);
    assert_eq!(blatt_text.matches("c) ").count(), 2);
    for stelle in ["Seite 24", "Seite 26", "Seite 44"] {
        assert!(blatt_text.contains(stelle));
    }

    // The second script, in a Cortex of its own (test 44, Näherung).
    let qm = lade(QM_SKRIPT);
    assert_eq!(qm.get_pages().len(), 6);
    assert!(text(&qm, 2).contains("Erste Ordnung"));
    let vault_a = dateien::vaults(&v).unwrap()[0].id;
    let cortexe = dateien::cortexe(&v, vault_a).unwrap();
    assert!(
        cortexe.contains(&"10-Quantenmechanik".to_string()),
        "{cortexe:?}"
    );
    assert!(crate::pdf::bestand(&v)
        .unwrap()
        .iter()
        .any(|f| f.quelle.ends_with("Näherungsverfahren.pdf")));

    // Whiteboards: one without a Cortex (test 47), one with handwriting; both with a topic.
    let wbs = crate::bretter::whiteboards::liste(&v).unwrap();
    let wb = |titel: &str| wbs.iter().find(|w| w.titel == titel).unwrap();
    assert_eq!(wb("Polarisation durch Reflexion").cortex, "");
    assert_eq!(
        wb("Meine Rechnung zur Vollkugel").cortex,
        "09-Theoretische Physik III"
    );
    for titel in [
        "Polarisation durch Reflexion",
        "Meine Rechnung zur Vollkugel",
    ] {
        let kopf = crate::bretter::liste(&v)
            .unwrap()
            .into_iter()
            .find(|b| b.titel == titel)
            .unwrap();
        assert!(kopf.thema.is_some(), "{titel}");
    }
    let hand = crate::bretter::lesen(&v, &wb("Meine Rechnung zur Vollkugel").id).unwrap();
    let von_mir = |art: &str| {
        hand.elemente
            .iter()
            .filter(|e| {
                e.wer == crate::bretter::Wer::Ich
                    && e.element.get("art").and_then(Value::as_str) == Some(art)
            })
            .count()
    };
    assert!(von_mir("strich") >= 5 && von_mir("text") == 1);

    // The task texts for test points 13–22, one per kind of explanation.
    let auftraege = std::fs::read_to_string(ort.join(AUFTRAEGE)).unwrap();
    assert_eq!(auftraege.matches("\n## ").count(), 10);
    assert_eq!(auftraege.matches("**Auftrag:**").count(), 10);
}

/// 0.8.20 (`docs/versionen/v0.8.20.md`, „Test-Vault“): what the subject page, the plan and the
/// day need is there and reads back through the core.
#[test]
fn states_of_0820() {
    let tmp = tempfile::tempdir().unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let heute = jetzt.date_naive();
    let v = erzeuge(&beispiel(), &tmp.path().join("tv"), jetzt).unwrap();
    let faecher = objekte::list(&v, Typ::Fach).unwrap().0;
    let fach = |kurz: &str| {
        faecher
            .iter()
            .find(|f| f.doc.get_str("kurz") == Some(kurz))
            .unwrap()
    };
    let qm = fach("QM");
    let termin = |f: &objekte::Objekt| {
        let a = crate::angaben::lies(&f.doc).unwrap_or_default();
        let datum = crate::uebersicht::datum(&f.doc, "datum").unwrap();
        crate::angaben::naechster_termin(datum, &a.termine, heute).unwrap()
    };
    // Three exams on three days in a row; WO counts its second date, the first one passed.
    let tage: Vec<_> = ["QM", "WO", "SP"].map(|k| termin(fach(k))).into();
    assert_eq!((tage[1] - tage[0]).num_days(), 1);
    assert_eq!((tage[2] - tage[1]).num_days(), 1);
    assert!(
        (36..=46).contains(&(tage[0] - heute).num_days()),
        "{tage:?}"
    );
    assert!(fach("WO").doc.get_str("datum").unwrap() < heute.to_string().as_str());
    assert_eq!(fachformat::taschenrechner(&qm.doc), Some(false));
    assert_eq!(fachformat::form(&qm.doc).unwrap().dauer, Some(90));

    // EX is paused and keeps a card that is due.
    let ex = fach("EX").id().unwrap();
    assert!(crate::pause::pausiert(
        &crate::pause::pausen(&v).unwrap(),
        ex,
        heute
    ));
    let ex_karte = objekte::list(&v, Typ::Karte)
        .unwrap()
        .0
        .into_iter()
        .find(|k| k.titel() == "Bandlücke von Silizium")
        .unwrap();
    let ex_karte = ex_karte.id().unwrap().to_string();
    // It rests while EX is paused (D2) and comes back, spread over a few days, once resumed.
    let faellig = |tag| {
        karten::faellige_karten(&v, tag)
            .unwrap()
            .iter()
            .any(|f| f.karte.id == ex_karte && !f.neu)
    };
    assert!(!faellig(heute));
    crate::pause::fortsetzen(&v, ex, heute, None).unwrap();
    assert!(faellig(heute + chrono::Duration::days(6)));

    // A plan over eight weeks with every kind of day and posten, a milestone and an order.
    let plan = crate::plan::gilt_am(&v, heute).unwrap().unwrap();
    assert_eq!(plan.wochen.len(), 8);
    let arten: std::collections::BTreeSet<_> = plan
        .wochen
        .iter()
        .flat_map(|w| w.tage.values())
        .map(|t| format!("{t:?}"))
        .collect();
    assert_eq!(arten.len(), 4, "{arten:?}");
    assert!(plan.posten().any(|p| p.thema.is_some()));
    assert!(plan
        .posten()
        .any(|p| p.pruefung.is_some() && p.nr.is_some()));
    assert!(plan
        .posten()
        .any(|p| p.datei.is_some() && p.seite.is_some()));
    assert!(plan.posten().any(|p| p.text.is_some()
        && p.thema.is_none()
        && p.pruefung.is_none()
        && p.datei.is_none()));
    assert_eq!(plan.meilensteine.len(), 1);
    assert_eq!(plan.streichen.len(), 2);

    // Both kinds of task; the QM sheet is due in four days and half done.
    let pruefungen = objekte::list(&v, Typ::Pruefung).unwrap().0;
    let qm_blatt = pruefungen
        .iter()
        .find(|p| p.titel() == "QM Blatt 1 (Test)")
        .unwrap();
    let z = fachformat::zweck_teilaufgaben(&qm_blatt.doc);
    assert_eq!(
        (z["1.1"], z["1.2"]),
        (fachformat::Zweck::Verstehen, fachformat::Zweck::Koennen)
    );
    for kurz in ["QM", "WO", "SP"] {
        let id = fach(kurz).id();
        let arten: std::collections::BTreeSet<_> = pruefungen
            .iter()
            .filter(|p| p.doc.get_str("fach").and_then(|f| f.parse().ok()) == id)
            .flat_map(|p| fachformat::zweck_teilaufgaben(&p.doc).into_values())
            .map(|z| z.name())
            .collect();
        assert_eq!(arten.len(), 2, "{kurz}: {arten:?}");
    }
    let b = blatt::blaetter(&v, &qm.id().unwrap().to_string(), heute)
        .unwrap()
        .into_iter()
        .find(|b| b.titel == "QM Blatt 1 (Test)")
        .unwrap();
    assert_eq!((b.offen, b.hilfe, b.allein), (2, 1, 1));
    assert_eq!(
        b.abgabe,
        Some((heute + chrono::Duration::days(4)).to_string())
    );

    // Three deadlines without a log, five past exams (two saved, one by another examiner) and
    // a generated one, "womit wir lernen", three cards to improve.
    let fristen = crate::todo::offene(&v).unwrap();
    assert_eq!(fristen.iter().filter(|t| t.bis.is_some()).count(), 3);
    let sitzungen = log::read_all(&v.path("sitzungen")).unwrap().events;
    let qm_fach = qm.id();
    let alt: Vec<_> = pruefungen
        .iter()
        .filter(|p| p.doc.get_str("fach").map(|f| f.parse().ok()) == Some(qm_fach))
        .map(|p| crate::altpruefung::Pruefung::from_document(&p.doc).unwrap())
        .filter(|p| p.art != crate::altpruefung::Art::Uebung)
        .collect();
    assert_eq!(alt.len(), 6);
    let zustaende: Vec<_> = alt
        .iter()
        .map(|p| fachformat::zustand(p, &sitzungen))
        .collect();
    assert_eq!(
        zustaende
            .iter()
            .filter(|z| **z == fachformat::Zustand::Aufgespart)
            .count(),
        2
    );
    // UI2: one past exam is like a real one: a PDF with two tasks, each with its cut-out and a
    // linked task lesson that carries task text and solution, so the self-correction has both.
    let qm_ordner = crate::uebersicht::fach_verzeichnis(&v, &qm_fach.unwrap().to_string())
        .unwrap()
        .unwrap();
    let geladen = crate::altpruefung::lade_fach(&qm_ordner).unwrap().0;
    let echt = geladen
        .iter()
        .find(|p| p.titel.contains("vor drei Jahren"))
        .unwrap();
    assert_eq!(echt.teilaufgaben.len(), 2);
    for t in &echt.teilaufgaben {
        assert!(
            t.ausschnitt.is_some(),
            "Teilaufgabe {} hat keinen Ausschnitt",
            t.nr
        );
        assert!(t
            .link
            .as_deref()
            .is_some_and(|l| l.starts_with("qm-klausur-test.pdf")));
        assert_eq!(t.altaufgaben.len(), 1);
        assert!(!t.altaufgaben[0].aufgabe.is_empty());
        assert!(t.altaufgaben[0]
            .loesung
            .as_deref()
            .is_some_and(|l| !l.is_empty()));
    }
    assert!(v.path("quellen/dateien/qm-klausur-test.pdf").is_file());
    assert!(alt
        .iter()
        .any(|p| p.prof.as_deref() == Some("Testprüfer Anders")));
    assert!(alt
        .iter()
        .any(|p| p.art == crate::altpruefung::Art::KiProbe));
    assert_eq!(
        fachformat::lernmittel(&v, qm.id().unwrap()).unwrap().len(),
        4
    );
    let reviews = log::read_all(&v.path("reviews")).unwrap().events;
    assert_eq!(fachformat::zum_verbessern(&reviews).len(), 3);

    // Yesterday's check-out with a note and the plan for today; no check-in today yet.
    let journal = log::read_all(&v.path("journal")).unwrap().events;
    let (checkins, checkouts) = crate::checkin::lesen(&journal);
    assert!(checkins.is_empty());
    let c = checkouts.last().unwrap();
    assert_eq!(c.tag, heute - chrono::Duration::days(1));
    assert!(c.notiz.is_some() && !c.morgen.is_empty());
    // A PDF for every sheet and exam, so "öffnen" shows the page.
    for p in &pruefungen {
        if let Some(link) = p.doc.get_str("link") {
            assert!(v.path("quellen/dateien").join(link).is_file(), "{link}");
        }
    }
}

#[test]
fn the_texts_of_the_writing_coach_get_their_marks() {
    use crate::schreiben::{self, Findings, Schreibung, Verdicts, Wortliste};

    let tmp = tempfile::tempdir().unwrap();
    let jetzt = chrono::Local::now().fixed_offset();
    let v = erzeuge(&beispiel(), &tmp.path().join("testvault"), jetzt).unwrap();
    let notizen = notizen::liste(&v).unwrap().notizen;
    let text = |titel: &str| {
        let n = notizen.iter().find(|n| n.titel == titel);
        n.unwrap_or_else(|| panic!("{titel}")).text.clone()
    };
    // The real list is not in the repo: a small one with every right word of both texts.
    let woerter = "die zeit haben wir dann mit der stoppuhr gemessen periode ist und hängt nicht \
                   von masse ab im skript steht mehr dazu unter fadenpendel";
    let liste = Wortliste::aus_bytes(
        Wortliste::bauen(woerter.split_whitespace().map(String::from)).unwrap(),
    )
    .unwrap();
    let marken = |t: &str| {
        let offen = schreiben::pending_words(t, &Verdicts::new(), None);
        let urteile = liste.urteile(&offen, &Default::default(), Schreibung::Eszett);
        schreiben::marks(t, &urteile, &Findings::new(), None, true)
    };

    let m = marken(&text(v0830::FADENPENDEL));
    let falsch: Vec<&str> = m.iter().map(|m| m.word.as_str()).collect();
    assert_eq!(falsch, ["dan", "Stopuhr", "gemesen"]);
    assert_eq!(m[1].right, "Stoppuhr");
    // Formula, code and the address of the link are never checked (test point 10).
    let m = marken(&text(v0830::FORMELN));
    assert!(m.is_empty(), "{m:?}");
    assert!(notizen.iter().any(|n| n.text.contains("recieve")));
    assert!(notizen
        .iter()
        .any(|n| n.text.contains("300 bis 800 Wörtern")));
}
