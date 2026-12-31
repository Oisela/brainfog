use super::zwischen::einfuegen;
use super::*;
use crate::bretter::arten::ErklaerArt;
use crate::dateien::Schalter;
use crate::quelltext::SeitenText;

fn um() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-17T10:00:00+01:00").unwrap()
}

/// A vault with the Cortex `T3`: the script of electrostatics (text read, chapter 2 on pages 12
/// and 13), a sheet, a note, and a file of another folder.
fn vault() -> (tempfile::TempDir, tempfile::TempDir, Vault, Id) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(drive.path().join("T3/Skriptum")).unwrap();
    std::fs::create_dir_all(drive.path().join("Anderes")).unwrap();
    std::fs::write(drive.path().join("T3/Skriptum/Elektrostatik.pdf"), "%PDF").unwrap();
    std::fs::write(drive.path().join("T3/Blatt 5.pdf"), "%PDF").unwrap();
    std::fs::write(
        drive.path().join("T3/Notizen.md"),
        "Gauß: Fluss gleich Ladung.",
    )
    .unwrap();
    std::fs::write(drive.path().join("T3/Bild.png"), "png").unwrap();
    std::fs::write(drive.path().join("Anderes/Fremd.pdf"), "%PDF").unwrap();
    let vid = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::schalter_setzen(&v, vid, "T3", Schalter::Cortex, true).unwrap();
    dateien::einlesen(&v, vid).unwrap();
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &v,
        "T3/Skriptum/Elektrostatik.pdf",
        &[
            seite(1, "Inhalt: Kapitel 1 Coulomb, Kapitel 2 Gaußsches Gesetz"),
            seite(
                5,
                "Kapitel 1: Das Coulombsche Gesetz zwischen zwei Ladungen",
            ),
            seite(
                12,
                "Kapitel 2: Das Gaußsche Gesetz. Der Fluss durch eine Fläche",
            ),
            seite(13, "Gaußsches Gesetz in Integralform, Beispiel Kugel"),
            seite(30, "Kapitel 3: Potential und Spannung"),
        ],
    )
    .unwrap();
    (dir, drive, v, vid)
}

fn kennung(v: &Vault, vid: Id, pfad: &str) -> String {
    dateien::dateien(v, vid)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad == pfad)
        .unwrap()
        .kennung
        .to_string()
}

fn stil() -> Stil {
    Stil {
        sprache: Sprache::Normal,
        naehe: Naehe::Genau,
        genauigkeit: Genauigkeit::Normal,
    }
}

const PLAN: &str = "Gern, so würde ich es machen:\n\
    Titel: Gaußsches Gesetz\n\
    1. **Fluss durch eine Fläche**\n   - Was Fluss heißt\n   - Fluss einer Punktladung\n\
    2. Das Gesetz\n\
    3) Beispiel Kugel\n   * Feld außen\n\nViel Spaß!";

/// Test point 1: on the script in the Cortex, the window offers the readable files of its Cortex
/// (PDF, Markdown, Vision images #2013), the script already ticked; nothing from another folder.
#[test]
fn a_lesson_on_a_file_offers_its_cortex_with_that_file_ticked() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let a = angebot(&v, Some(&skript), None).unwrap();
    assert_eq!(a.cortex.as_deref(), Some("T3"));
    let pfade: Vec<(&str, bool)> = a
        .quellen
        .iter()
        .map(|q| (q.pfad.as_str(), q.gewaehlt))
        .collect();
    assert_eq!(
        pfade,
        [
            ("T3/Bild.png", false),
            ("T3/Blatt 5.pdf", false),
            ("T3/Notizen.md", false),
            ("T3/Skriptum/Elektrostatik.pdf", true),
        ]
    );
    // On the Cortex alone nothing is ticked; on nothing the window's search fills it.
    let a = angebot(&v, None, Some("T3")).unwrap();
    assert_eq!(a.quellen.len(), 4);
    assert!(a.quellen.iter().all(|q| !q.gewaehlt));
    assert!(angebot(&v, None, None).unwrap().quellen.is_empty());
}

#[test]
fn angebot_includes_non_hidden_vault_pdf_when_started_from_sheet_link() {
    let (_d, _dr, v, _vid) = vault();
    std::fs::create_dir_all(v.path("quellen/dateien")).unwrap();
    std::fs::write(v.path("quellen/dateien/blatt-5.pdf"), b"%PDF-1.4\n").unwrap();
    std::fs::write(v.path("quellen/dateien/geheim.pdf"), b"%PDF-1.4\n").unwrap();
    let fach = crate::Id::new();
    let pruefung = crate::Id::new();
    std::fs::create_dir_all(v.path("faecher/f/pruefungen")).unwrap();
    std::fs::write(
        v.path("faecher/f/fach.md"),
        format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
    )
    .unwrap();
    std::fs::write(
        v.path("faecher/f/pruefungen/geheim.md"),
        format!("---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: geheim.pdf\nteilaufgaben: []\n---\n"),
    )
    .unwrap();

    let a = angebot(&v, Some("blatt-5.pdf"), Some("T3")).unwrap();
    assert_eq!(a.quellen[0].datei, "blatt-5.pdf");
    assert!(a.quellen[0].gewaehlt);

    let versteckt = angebot(&v, Some("geheim.pdf"), Some("T3")).unwrap();
    assert!(!versteckt.quellen.iter().any(|q| q.datei == "geheim.pdf"));
}

#[test]
fn angebot_filters_held_back_pdfs_and_read_locked_folders() {
    let (_d, drive, v, vid) = vault();
    std::fs::write(drive.path().join("T3/Geheim.pdf"), b"%PDF-1.4\n").unwrap();
    std::fs::create_dir_all(drive.path().join("T3/privat")).unwrap();
    std::fs::write(drive.path().join("T3/privat/Notiz.md"), "privat").unwrap();
    dateien::einlesen(&v, vid).unwrap();
    dateien::schalter_setzen(&v, vid, "T3/privat", dateien::Schalter::Lesen, false).unwrap();

    let fach = crate::Id::new();
    let pruefung = crate::Id::new();
    std::fs::create_dir_all(v.path("faecher/f/pruefungen")).unwrap();
    std::fs::write(
        v.path("faecher/f/fach.md"),
        format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
    )
    .unwrap();
    std::fs::write(
        v.path("faecher/f/pruefungen/geheim.md"),
        format!("---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nfach: {fach}\nart: pruefung\nunberuehrt: true\nlink: Geheim.pdf\nteilaufgaben: []\n---\n"),
    )
    .unwrap();

    let geheim_id = kennung(&v, vid, "T3/Geheim.pdf");
    let privat_id = kennung(&v, vid, "T3/privat/Notiz.md");

    let a = angebot(&v, None, Some("T3")).unwrap();
    assert!(a
        .quellen
        .iter()
        .any(|q| q.pfad == "T3/Skriptum/Elektrostatik.pdf"));
    assert!(!a.quellen.iter().any(|q| q.pfad == "T3/Geheim.pdf"));
    assert!(!a.quellen.iter().any(|q| q.pfad == "T3/privat/Notiz.md"));

    let direkt_geheim = angebot(&v, Some(&geheim_id), None).unwrap();
    assert!(!direkt_geheim.quellen.iter().any(|q| q.datei == geheim_id));

    let direkt_privat = angebot(&v, Some(&privat_id), None).unwrap();
    assert!(!direkt_privat.quellen.iter().any(|q| q.datei == privat_id));
}

#[test]
fn angebot_reuses_datei_vault_entry_without_duplicates_and_ignores_ambiguous_pdf_name() {
    let (_d, drive, v, vid) = vault();
    let blatt_id = kennung(&v, vid, "T3/Blatt 5.pdf");

    // Pre-selecting a Datei-Vault PDF by filename reuses its Kennung entry, fills its Cortex, and never duplicates it.
    let a = angebot(&v, Some("Blatt 5.pdf"), None).unwrap();
    assert_eq!(a.cortex.as_deref(), Some("T3"));
    let blatt_treffer: Vec<_> = a
        .quellen
        .iter()
        .filter(|q| q.pfad.ends_with("Blatt 5.pdf"))
        .collect();
    assert_eq!(blatt_treffer.len(), 1);
    assert_eq!(blatt_treffer[0].datei, blatt_id);
    assert!(blatt_treffer[0].gewaehlt);

    // Same Cortex keeps pre-selection; a plain filename from another Cortex must never override the requested Cortex.
    let gleich = angebot(&v, Some("Blatt 5.pdf"), Some("T3")).unwrap();
    assert_eq!(gleich.cortex.as_deref(), Some("T3"));
    assert!(gleich
        .quellen
        .iter()
        .any(|q| q.datei == blatt_id && q.gewaehlt));

    std::fs::create_dir_all(drive.path().join("T2")).unwrap();
    std::fs::write(drive.path().join("T2/Blatt 9.pdf"), "%PDF").unwrap();
    dateien::schalter_setzen(&v, vid, "T2", Schalter::Cortex, true).unwrap();
    dateien::einlesen(&v, vid).unwrap();
    let blatt9_id = kennung(&v, vid, "T2/Blatt 9.pdf");
    let fremd = angebot(&v, Some("Blatt 9.pdf"), Some("T3")).unwrap();
    assert_eq!(fremd.cortex.as_deref(), Some("T3"));
    assert!(fremd.quellen.iter().all(|q| !q.gewaehlt));
    assert!(!fremd.quellen.iter().any(|q| q.datei == blatt9_id));

    // An explicit path including its Cortex still selects that file.
    let explizit = angebot(&v, Some("T2/Blatt 9.pdf"), Some("T3")).unwrap();
    assert_eq!(explizit.cortex.as_deref(), Some("T2"));
    assert!(explizit
        .quellen
        .iter()
        .any(|q| q.datei == blatt9_id && q.gewaehlt));

    // Ambiguous PDF filename across two folders (`pdf::fund` -> Err) must not fail `angebot`; it just skips pre-selection.
    std::fs::write(drive.path().join("Anderes/Blatt 5.pdf"), "%PDF").unwrap();
    let mehrdeutig = angebot(&v, Some("Blatt 5.pdf"), Some("T3")).unwrap();
    assert!(mehrdeutig.quellen.iter().all(|q| !q.gewaehlt));
    assert_eq!(
        mehrdeutig
            .quellen
            .iter()
            .filter(|q| q.pfad.ends_with("Blatt 5.pdf"))
            .count(),
        1
    );
}

/// Test point 2, before Go: preparing reads the pages that fit „Kapitel 2, Gaußsches Gesetz“
/// and the note, says so line by line, and the tutor's outline becomes the plan.
#[test]
fn preparing_reads_the_fitting_pages_and_the_outline_becomes_the_plan() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![
            kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf"),
            kennung(&v, vid, "T3/Notizen.md"),
        ],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    // The bar knows the preparation by this start and never shows its lines (0.8.9, R6,
    // `HansLeiste.tsx::ausVorbereitung`).
    assert!(
        vb.auftrag.starts_with("Bereite eine Lektion vor"),
        "{}",
        vb.auftrag
    );
    assert_eq!(
        vb.gelesen,
        [
            "Elektrostatik.pdf: Kapitel 2, Seiten 12–13 gelesen",
            "Notizen.md gelesen"
        ]
    );
    assert!(vb.auftrag.contains("[Seite 12]"), "{}", vb.auftrag);
    // Asked of what was read only: the index of the library after it names topics of its own
    // (a tile on the effective potential).
    let gelesen = vb
        .auftrag
        .strip_suffix(&crate::erklaer::vorlagen::kontext())
        .expect("the order ends with the templates");
    assert!(!gelesen.contains("Potential"), "{gelesen}");
    assert!(vb.auftrag.contains("Fluss gleich Ladung"));
    assert!(vb
        .auftrag
        .contains("normale Sprache, genau wie im Skriptum"));

    let plan = plan_aus(PLAN).unwrap();
    assert_eq!(plan.titel, "Gaußsches Gesetz");
    let schritte: Vec<(&str, usize)> = plan
        .schritte
        .iter()
        .map(|s| (s.titel.as_str(), s.teile.len()))
        .collect();
    assert_eq!(
        schritte,
        [
            ("Fluss durch eine Fläche", 2),
            ("Das Gesetz", 0),
            ("Beispiel Kugel", 1)
        ]
    );
    // K7b: the order asks for the questions at the start in a line of their own each.
    assert!(vb
        .auftrag
        .contains("F<Nummer des Schritts>: <Frage> | <richtige Antwort>"));
    // PR #644, zweite Prüfung, Soll 3: a last step „Zusammenfassung“ goes, the core closes
    // the lesson itself (`ENDE`); else he summed up twice. Not a lone step.
    let schluss = format!("{PLAN}\n4. **Zusammenfassung**\n   - Gedankenbild");
    assert_eq!(plan_aus(&schluss).unwrap().schritte, plan.schritte);
    let allein = plan_aus("Titel: Gauß\n1. Zusammenfassung").unwrap();
    assert_eq!(allein.schritte.len(), 1);
    // No title or no step: refused, nothing to go on with.
    for kaputt in ["1. Schritt", "Titel: Gauß\nnur Text"] {
        let e = plan_aus(kaputt).unwrap_err().to_string();
        assert!(e.contains("noch einmal vorbereiten"), "{e}");
    }
    // A folder kept from the tutor stays closed.
    dateien::schalter_setzen(&v, vid, "T3", Schalter::Lesen, false).unwrap();
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(
        vb.gelesen,
        [
            "Elektrostatik.pdf: für den Tutor gesperrt",
            "Notizen.md: für den Tutor gesperrt"
        ]
    );
    assert!(!vb.auftrag.contains("Fluss gleich Ladung"));
    // A wish the log would refuse costs no call.
    let falsch = LektionWunsch {
        quellen: vec!["kein-id".into()],
        ..w
    };
    assert!(vorbereiten(&v, &falsch, um(), |_| {}).is_err());
}

/// K4b: each source is reported the moment it is read, before the tutor's turn, so the window
/// shows its line while he plans; the log has it as `wb_quelle_gelesen` by then.
#[test]
fn preparing_reports_each_source_as_soon_as_it_is_read() {
    let (_d, _dr, v, vid) = vault();
    let pdf = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let notiz = kennung(&v, vid, "T3/Notizen.md");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![pdf.clone(), notiz.clone()],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let mut gemeldet: Vec<(String, usize)> = Vec::new();
    let vb = vorbereiten(&v, &w, um(), |z| {
        let im_log = protokoll::lesen(&v, None).unwrap().len();
        gemeldet.push((z.to_string(), im_log));
    })
    .unwrap();
    assert_eq!(
        gemeldet,
        [
            (
                "Elektrostatik.pdf: Kapitel 2, Seiten 12–13 gelesen".to_string(),
                1
            ),
            ("Notizen.md gelesen".to_string(), 2),
        ]
    );
    let log = protokoll::lesen(&v, None).unwrap();
    let zeilen: Vec<(&str, &str, &str, &str)> = log
        .iter()
        .map(|e| {
            let s = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or_default();
            (s("art"), s("datei"), s("cortex"), s("text"))
        })
        .collect();
    assert_eq!(
        zeilen,
        [
            (
                "wb_quelle_gelesen",
                pdf.as_str(),
                "T3",
                vb.gelesen[0].as_str()
            ),
            (
                "wb_quelle_gelesen",
                notiz.as_str(),
                "T3",
                vb.gelesen[1].as_str()
            ),
        ]
    );
}

/// Test points 2 and 3: Go makes a new whiteboard under the plan's title every time, the name
/// stays when the first block names a topic, and only „Weiter“ walks the dots to the end.
#[test]
fn go_makes_a_new_named_whiteboard_and_weiter_walks_the_dots() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript.clone()],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let plan = plan_aus(PLAN).unwrap();
    let b = beginne(&v, &w, &plan, um()).unwrap();
    assert_eq!(b.kopf.titel, "Gaußsches Gesetz");
    assert_eq!(b.kopf.cortex.as_deref(), Some("T3"));
    assert!(whiteboards::thema_als_name(&v, &b.kopf.id, "Anderes", um()).is_ok_and(|n| !n));

    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    let p = log.iter().find(|e| e["art"] == "wb_plan").unwrap();
    assert_eq!(p["ablauf"], "lektion");
    assert_eq!(p["plan"], b.plan.as_str());
    assert_eq!(p["cortex"], "T3");
    assert_eq!(
        p["quellen"],
        json!([{"datei": skript, "abschnitt": "Kapitel 2, Gaußsches Gesetz"}])
    );
    assert_eq!(
        p["stil"],
        json!({"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"})
    );
    assert_eq!(
        laufender_plan(&v, &b.kopf.id).unwrap(),
        Some(b.plan.clone())
    );

    let punkte = |v: &Vault| {
        let st = stand(v, &b.kopf.id).unwrap().unwrap();
        st.schritte
            .iter()
            .map(|s| {
                let k = |p: &PlanPunkt| match p.stand {
                    TutorPlanStand::Besucht => 'x',
                    TutorPlanStand::Aktuell => 'o',
                    TutorPlanStand::Kommend => '.',
                };
                std::iter::once(k(s))
                    .chain(s.teile.iter().map(k))
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join(" ")
    };
    // Before the first „Weiter“ every dot is coming; it starts step one with what is on board.
    assert_eq!(punkte(&v), "... . ..");
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a.contains(&b.kopf.id), "{a}");
    assert!(a.contains("„Gaußsches Gesetz“"), "{a}");
    assert!(
        a.contains("dabei: Elektrostatik.pdf (Kapitel 2, Gaußsches Gesetz)"),
        "{a}"
    );
    // T6k: „Weiter“ lays a whole tile, all its parts in one order, never part by part.
    assert!(
        a.contains(
            "Schritt 1 von 3: „Fluss durch eine Fläche“, als eine ganze Kachel mit allen Teilen: \
             „Was Fluss heißt“, „Fluss einer Punktladung“."
        ),
        "{a}"
    );
    assert!(a.contains("Leg den ganzen Abschnitt auf einmal hin"), "{a}");
    assert!(a.contains("Stil: normale Sprache"), "{a}");
    // K7b: the questions at the start came in the window before Go, the tutor asks none again.
    assert!(!a.contains("einstieg_festhalten"), "{a}");
    assert_eq!(punkte(&v), "ooo . ..");
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a.contains("Schritt 2 von 3: „Das Gesetz“."), "{a}");
    assert_eq!(punkte(&v), "xxx o ..");
    assert!(weiter(&v, &b.kopf.id, um())
        .unwrap()
        .contains("als eine ganze Kachel mit allen Teilen: „Feld außen“"));
    assert_eq!(punkte(&v), "xxx x oo");
    // Test point 9: the end of a lesson leads into the close, not into one more sentence.
    let ende = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(ende.contains("letzte Schritt"), "{ende}");
    assert!(
        ende.contains("„zusammenfassen“") && ende.contains("`abschluss_festhalten`"),
        "{ende}"
    );
    assert_eq!(nochmal(&v, &b.kopf.id).unwrap(), ende);
    assert_eq!(punkte(&v), "xxx x xx");
    assert!(stand(&v, &b.kopf.id).unwrap().unwrap().fertig);
    assert_eq!(laufender_plan(&v, &b.kopf.id).unwrap(), None);
    let e = weiter(&v, &b.kopf.id, um()).unwrap_err().to_string();
    assert!(e.contains("keine Lektion"), "{e}");

    // Always a new whiteboard, also for the same plan; without a Cortex one without.
    let zweite = beginne(&v, &w, &plan, um()).unwrap();
    assert_ne!(zweite.kopf.id, b.kopf.id);
    let frei = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        ..w
    };
    let ohne = beginne(&v, &frei, &plan, um()).unwrap();
    assert_eq!(ohne.kopf.cortex, None);
    assert!(weiter(&v, &ohne.kopf.id, um())
        .unwrap()
        .contains("ohne Quellen"));
    assert!(stand(&v, &zweite.kopf.id).unwrap().is_some());
}

/// Nachbesserung 1, M1: every step names each source so the tutor can read it (`datei_lesen`
/// with its `kennung`) and show a PDF on the right (`zeige_pdf` with its `quelle`), not only the
/// first one by its file name.
#[test]
fn every_step_names_its_sources_to_read_and_to_show() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let notiz = kennung(&v, vid, "T3/Notizen.md");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript.clone(), notiz.clone()],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    for _ in 0..5 {
        let a = weiter(&v, &b.kopf.id, um()).unwrap();
        if a.contains("letzte") {
            break;
        }
        assert!(
            a.contains(&format!("`datei_lesen` mit `datei` {skript}")),
            "{a}"
        );
        // The test PDF has text, so the core shows it on the right itself (PR #651, Prüfer 2).
        assert!(a.contains("Rechts steht Elektrostatik.pdf schon"), "{a}");
        assert!(!a.contains("`zeige_pdf` mit"), "{a}");
        assert!(
            a.contains(&format!("`datei_lesen` mit `datei` {notiz}")),
            "{a}"
        );
        assert!(a.contains("Kapitel 2, Gaußsches Gesetz"), "{a}");
    }
}

/// T6k: he closed the script; the lesson goes on without it, the core does not open it again and
/// the order shows it only where a place or a figure helps. Open again, it goes along as before.
#[test]
fn a_closed_script_stays_closed_and_the_lesson_goes_on() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript.clone()],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let gezeigt = || buehne::befehle_nach(&v, None).unwrap().len();
    let pdf = |offen: bool| {
        let z = buehne::Zustand {
            ansicht: "tutor".into(),
            pdf: offen.then(|| buehne::PdfStelle {
                datei: skript.clone(),
                seite: 12,
                markierung: None,
            }),
            ..Default::default()
        };
        buehne::zustand_schreiben(&v, &z, um()).unwrap();
    };
    // No state of the app yet: the script goes along as before.
    weiter(&v, &b.kopf.id, um()).unwrap();
    assert_eq!(gezeigt(), 1);

    pdf(false);
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a.contains("Die PDF hat er geschlossen"), "{a}");
    assert!(!a.contains("Rechts"), "{a}");
    assert!(!a.contains("`zeige_pdf` mit `quelle`"), "{a}");
    assert_eq!(gezeigt(), 1, "not opened again");

    pdf(true);
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(!a.contains("geschlossen"), "{a}");
    assert!(a.contains("Rechts steht Elektrostatik.pdf schon"), "{a}");
    assert_eq!(gezeigt(), 2);
}

/// Nachbesserung 1, M2: a round that failed is asked again for the same dot; nothing is written,
/// the bar stays where it is.
#[test]
fn again_gives_the_order_of_the_current_dot_and_writes_nothing() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let e = nochmal(&v, &b.kopf.id).unwrap_err().to_string();
    assert!(e.contains("Weiter"), "{e}");
    let erster = weiter(&v, &b.kopf.id, um()).unwrap();
    let zeilen = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap().len();
    let st = stand(&v, &b.kopf.id).unwrap();
    assert_eq!(nochmal(&v, &b.kopf.id).unwrap(), erster);
    assert_eq!(nochmal(&v, &b.kopf.id).unwrap(), erster);
    assert_eq!(
        protokoll::lesen(&v, Some(&b.kopf.id)).unwrap().len(),
        zeilen
    );
    assert_eq!(stand(&v, &b.kopf.id).unwrap(), st);
    let zweiter = weiter(&v, &b.kopf.id, um()).unwrap();
    assert_eq!(nochmal(&v, &b.kopf.id).unwrap(), zweiter);
    for _ in 0..2 {
        weiter(&v, &b.kopf.id, um()).unwrap();
    }
    assert!(stand(&v, &b.kopf.id).unwrap().unwrap().fertig);
    assert!(nochmal(&v, &b.kopf.id).unwrap().contains("letzte"));
}

/// Nachbesserung 1, S1 and S2: a PDF without its text sends him to no tool that cannot read it;
/// a page too long for the budget is skipped, the others still count.
#[test]
fn an_unread_pdf_plans_from_the_topic_and_a_long_page_does_not_shut_out_the_others() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Blatt 5.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(vb.gelesen, ["Blatt 5.pdf: Text noch nicht gelesen"]);
    assert!(!vb.auftrag.contains("`lies`"), "{}", vb.auftrag);
    assert!(vb.auftrag.contains("plane aus dem Thema"), "{}", vb.auftrag);

    let lang = format!("Gaußsches Gesetz Kapitel 2 {}", "Fluss ".repeat(2000));
    pdftext::ablegen(
        &v,
        "T3/Blatt 5.pdf",
        &[
            SeitenText {
                seite: 1,
                text: lang,
            },
            SeitenText {
                seite: 2,
                text: "Kapitel 2: Aufgabe zum Gaußschen Gesetz".into(),
            },
        ],
    )
    .unwrap();
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(vb.gelesen, ["Blatt 5.pdf: Kapitel 2, Seite 2 gelesen"]);
}

/// Test point 12: a big topic in free mode. After Enter the tutor's „daraus mache ich drei
/// Schritte“ is `wb_plan` with `ablauf: frei` on the board that is open, and „Weiter“ walks it
/// to its end like a lesson, without the lesson's opening.
#[test]
fn a_big_topic_in_free_mode_becomes_a_plan_on_the_open_board() {
    let (_d, _dr, v, _) = vault();
    let kopf = whiteboards::anlegen_frei(&v, "Wellenpakete", None, um()).unwrap();
    let text = "Daraus mache ich drei Schritte:\n1. Was ein Wellenpaket ist\n2) Zwei \
                Geschwindigkeiten\n- Phase\n- Gruppe\n3. Warum es zerläuft\nPasst das?";
    let plan = plan_frei(&v, &kopf.id, text, um()).unwrap();
    let log = protokoll::lesen(&v, Some(&kopf.id)).unwrap();
    let p = log.iter().find(|e| e["art"] == "wb_plan").unwrap();
    assert_eq!(p["ablauf"], "frei");
    assert_eq!(p["plan"], plan.as_str());
    let st = stand(&v, &kopf.id).unwrap().unwrap();
    assert_eq!((st.ablauf.as_str(), st.schritte.len()), ("frei", 3));
    assert_eq!(st.schritte[1].teile.len(), 2);

    let a = weiter(&v, &kopf.id, um()).unwrap();
    assert!(
        a.contains("Schritt 1 von 3: „Was ein Wellenpaket ist“"),
        "{a}"
    );
    assert!(!a.contains("Go:"), "{a}");
    for _ in 0..3 {
        weiter(&v, &kopf.id, um()).unwrap();
    }
    // Free mode closes with the skill's one sentence, not a lesson's two or three (Kann 1).
    let ende = weiter(&v, &kopf.id, um()).unwrap();
    assert!(
        ende.contains("letzte Schritt") && ende.contains("einem Satz"),
        "{ende}"
    );
    assert!(stand(&v, &kopf.id).unwrap().unwrap().fertig);
    // A new big topic may replace a running free plan.
    let zweiter = plan_frei(&v, &kopf.id, text, um()).unwrap();
    weiter(&v, &kopf.id, um()).unwrap();
    assert_ne!(plan_frei(&v, &kopf.id, text, um()).unwrap(), zweiter);

    // No numbered steps or no such board: refused, nothing written.
    let n = protokoll::lesen(&v, None).unwrap().len();
    assert!(plan_frei(&v, &kopf.id, "Das ist eine kleine Frage.", um()).is_err());
    assert!(plan_frei(&v, &Id::new().to_string(), text, um()).is_err());
    assert_eq!(protokoll::lesen(&v, None).unwrap().len(), n);
}

/// Z4-K, item 5: an invalid proposal leaves a running lesson untouched; accepting a valid free
/// plan ends the running lesson cleanly (`wb_plan_ende`) before writing the new free plan.
#[test]
fn accepting_a_free_plan_ends_running_lesson_and_invalid_proposal_keeps_it() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let n = protokoll::lesen(&v, None).unwrap().len();
    assert!(plan_frei(&v, &b.kopf.id, "Das ist kein Plan.", um()).is_err());
    assert_eq!(protokoll::lesen(&v, None).unwrap().len(), n);
    assert_eq!(
        laufender_plan(&v, &b.kopf.id).unwrap(),
        Some(b.plan.clone())
    );

    let neu = plan_frei(&v, &b.kopf.id, "1. Eins\n2. Zwei", um()).unwrap();
    assert_ne!(neu, b.plan);
    assert_eq!(laufender_plan(&v, &b.kopf.id).unwrap(), Some(neu));
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    assert!(log
        .iter()
        .any(|e| { e["art"] == "wb_plan_ende" && e["plan"] == b.plan }));
}

/// Runde 2, Kann 1: if the order cannot be made (the file index unreadable), Weiter writes
/// nothing, so the dot is not begun without an order; once it reads again, Weiter starts it.
#[test]
fn weiter_writes_nothing_when_its_order_fails() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let ordner = v.path(dateien::ORDNER);
    let weg = v.path("dateien-weg");
    std::fs::rename(&ordner, &weg).unwrap();
    std::fs::write(&ordner, "kein Ordner").unwrap();
    let n = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap().len();
    assert!(weiter(&v, &b.kopf.id, um()).is_err());
    assert_eq!(protokoll::lesen(&v, Some(&b.kopf.id)).unwrap().len(), n);
    std::fs::remove_file(&ordner).unwrap();
    std::fs::rename(&weg, &ordner).unwrap();
    assert!(weiter(&v, &b.kopf.id, um())
        .unwrap()
        .contains("Schritt 1 von 3"));
}

/// 0.7, K7b: the questions at the start come with the plan, one line `F<step>: …` each; the right
/// answer is first there and moves so it is not always first in the window. A line that is no
/// question, or one about no step, does not count; at most three.
#[test]
fn the_questions_at_the_start_come_with_the_plan() {
    let text = format!(
        "{PLAN}\nF1: Was ist Fluss? | Feld mal Fläche | Ladung | Masse\n\
         F3: Wie fällt E außen ab? | mit 1/r^2 | mit 1/r\nF9: Zu keinem Schritt? | ja | nein\n\
         F2: Nur eine Antwort | ja\nF2: Was sagt Gauß? | Fluss gleich Ladung | nichts\n\
         F1: Noch eine | a | b"
    );
    let plan = plan_aus(&text).unwrap();
    assert_eq!(plan.schritte.len(), 3);
    let fragen: Vec<_> = plan
        .fragen
        .iter()
        .map(|f| (f.schritt, f.text.as_str(), f.optionen[f.richtig].as_str()))
        .collect();
    assert_eq!(
        fragen,
        [
            (0, "Was ist Fluss?", "Feld mal Fläche"),
            (2, "Wie fällt E außen ab?", "mit 1/r^2"),
            (1, "Was sagt Gauß?", "Fluss gleich Ladung"),
        ]
    );
    // Where the right one stands follows deterministically from the question content and spreads
    // across all option slots rather than staying stuck at 0.
    assert!(plan.fragen.iter().all(|f| f.richtig < f.optionen.len()));
    assert!(plan.fragen.iter().any(|f| f.richtig != 0));
    assert_eq!(plan_aus(&text).unwrap().fragen, plan.fragen);
    assert!(plan.fragen.iter().all(|f| f.gewaehlt.is_none()));
    // Across varied 4-option questions, Fisher-Yates distributes the right answer across all 4 slots.
    let slots: std::collections::BTreeSet<usize> = (0..40)
        .map(|i| {
            let p = plan_aus(&format!(
                "{PLAN}\nF1: Frage Nummer {i}? | Richtig {i} | Falsch A {i} | Falsch B {i} | Falsch C {i}"
            ))
            .unwrap();
            let q = &p.fragen[0];
            assert_eq!(q.optionen[q.richtig], format!("Richtig {i}"));
            q.richtig
        })
        .collect();
    assert_eq!(slots, std::collections::BTreeSet::from([0, 1, 2, 3]));
    // LaTeX (16. 11.: „LaTeX überall, auch in den Antworten“): `|` in `$…$` splits nothing.
    let mit = plan_aus(&format!(
        "{PLAN}\nF3: Wie groß ist $|\\vec E|$ außen? | $\\frac{{Q}}{{r^2}}$ | $|Q|\\,r$"
    ))
    .unwrap();
    let f = &mit.fragen[0];
    assert_eq!(f.text, "Wie groß ist $|\\vec E|$ außen?");
    assert_eq!(f.optionen.len(), 2);
    assert_eq!(f.optionen[f.richtig], "$\\frac{Q}{r^2}$");
    // A plan without them is a plan still.
    assert!(plan_aus(PLAN).unwrap().fragen.is_empty());
}

/// 0.7, K7b (16. 11.): the lesson reacts to the answers. The core logs each question
/// and answer on the new board (`wb_frage` „einstieg“, `wb_frage_beantwortet`, `wb_einstieg`), and
/// a step whose every question was right sits: one short dot without its parts, its order says
/// so. A wrong answer, or a step without a question, keeps the step as planned.
#[test]
fn right_answers_at_the_start_shorten_their_step() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let mut plan = plan_aus(&format!(
        "{PLAN}\nF1: Was ist Fluss? | Feld mal Fläche | Ladung\n\
         F3: Wie fällt E außen ab? | mit 1/r^2 | mit 1/r"
    ))
    .unwrap();
    plan.fragen[0].gewaehlt = Some(plan.fragen[0].richtig);
    plan.fragen[1].gewaehlt = Some(1 - plan.fragen[1].richtig);
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    let p = log.iter().find(|e| e["art"] == "wb_plan").unwrap();
    assert_eq!(p["sitzen"], json!([0]));
    assert_eq!(
        p["schritte"],
        json!([
            {"titel": "Fluss durch eine Fläche", "teile": []},
            {"titel": "Das Gesetz", "teile": []},
            {"titel": "Beispiel Kugel", "teile": ["Feld außen"]}
        ])
    );
    let arten: Vec<&str> = log.iter().map(|e| e["art"].as_str().unwrap()).collect();
    assert_eq!(
        arten[arten.len() - 5..],
        [
            "wb_frage",
            "wb_frage_beantwortet",
            "wb_frage",
            "wb_frage_beantwortet",
            "wb_einstieg"
        ]
    );
    let gestellt: Vec<_> = log.iter().filter(|e| e["art"] == "wb_frage").collect();
    assert!(gestellt
        .iter()
        .all(|e| e["form"] == "einstieg" && e["plan"] == json!(b.plan)));
    let richtig: Vec<_> = log
        .iter()
        .filter(|e| e["art"] == "wb_frage_beantwortet")
        .map(|e| e["richtig"].clone())
        .collect();
    assert_eq!(richtig, [json!(true), json!(false)]);
    let e = log.last().unwrap();
    assert_eq!(
        e["fragen"],
        json!([gestellt[0]["frage"], gestellt[1]["frage"]])
    );
    assert_eq!(e["quelle"]["abschnitt"], "Kapitel 2, Gaußsches Gesetz");

    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(
        a.contains("Schritt 1 von 3: „Fluss durch eine Fläche“."),
        "{a}"
    );
    assert!(a.contains("Das sitzt"), "{a}");
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(!a.contains("Das sitzt"), "{a}");

    // „Überspringen“: no answer, one line that says so, the plan as the tutor made it.
    plan.fragen.iter_mut().for_each(|f| f.gewaehlt = None);
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    assert_eq!(log.last().unwrap()["uebersprungen"], true);
    assert!(log.iter().all(|e| e.get("sitzen").is_none()));
    assert!(!log.iter().any(|e| e["art"] == "wb_frage"));
    let p = log.iter().find(|e| e["art"] == "wb_plan").unwrap();
    assert_eq!(
        p["schritte"][0]["teile"],
        json!(["Was Fluss heißt", "Fluss einer Punktladung"])
    );

    // An answer the question does not have is refused before any board is made.
    let vorher = whiteboards::liste(&v).unwrap().len();
    plan.fragen[0].gewaehlt = Some(7);
    assert!(beginne(&v, &w, &plan, um()).is_err());
    assert_eq!(whiteboards::liste(&v).unwrap().len(), vorher);
}

/// K7b, Prüfer Muss 1: a field it does not know on `wb_plan` (as a newer version may write) keeps
/// the plan readable; only the steps are strict.
#[test]
fn a_plan_line_with_an_unknown_field_is_still_a_plan() {
    let (_d, _dr, v, _vid) = vault();
    let brett = whiteboards::anlegen_frei(&v, "Neu", None, um()).unwrap().id;
    let e = json!({"art": "wb_plan", "brett": brett, "plan": "P", "ablauf": "lektion",
        "schritte": [{"titel": "Eins", "teile": []}], "sitzen": [0], "spaeter": 1});
    crate::log::append(
        &v.path(protokoll::ORDNER),
        &v.device().unwrap().unwrap(),
        e.as_object().cloned().unwrap(),
    )
    .unwrap();
    let l = super::lauf(&v, &brett).unwrap().expect("a plan");
    assert_eq!(l.schritte.len(), 1);
    assert_eq!(l.sitzen, [0]);
}

/// K7b, Prüfer Muss 1 (second round): „Weiß ich nicht mehr“ is an answer. That question, and any
/// other shown but left open, still goes into the log as asked, only without an answer, and its
/// step does not sit; a question with both an answer and „weiß ich nicht“ is refused. Third round:
/// it is passed over at once (`wb_frage_uebergangen`, „weiß ich nicht“ marked), so the new board
/// does not ask it again.
#[test]
fn not_knowing_is_logged_and_keeps_the_step() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let mut plan = plan_aus(&format!(
        "{PLAN}\nF1: Was ist Fluss? | Feld mal Fläche | Ladung\n\
         F3: Wie fällt E außen ab? | mit 1/r^2 | mit 1/r"
    ))
    .unwrap();
    plan.fragen[0].weiss_nicht = true;
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    assert!(log.iter().all(|e| e.get("sitzen").is_none()));
    let arten: Vec<&str> = log.iter().map(|e| e["art"].as_str().unwrap()).collect();
    assert_eq!(
        arten[arten.len() - 5..],
        [
            "wb_frage",
            "wb_frage_uebergangen",
            "wb_frage",
            "wb_frage_uebergangen",
            "wb_einstieg"
        ]
    );
    let weg: Vec<_> = log
        .iter()
        .filter(|e| e["art"] == "wb_frage_uebergangen")
        .collect();
    assert_eq!(weg[0]["weiss_nicht"], json!(true));
    assert!(weg[1].get("weiss_nicht").is_none());
    let gestellt: Vec<_> = log.iter().filter(|e| e["art"] == "wb_frage").collect();
    assert_eq!(
        log.last().unwrap()["fragen"],
        json!([gestellt[0]["frage"], gestellt[1]["frage"]])
    );

    plan.fragen[1].gewaehlt = Some(plan.fragen[1].richtig);
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    let p = log.iter().find(|e| e["art"] == "wb_plan").unwrap();
    assert_eq!(p["sitzen"], json!([2]));
    let arten: Vec<&str> = log.iter().map(|e| e["art"].as_str().unwrap()).collect();
    assert_eq!(
        arten[arten.len() - 5..],
        [
            "wb_frage",
            "wb_frage_uebergangen",
            "wb_frage",
            "wb_frage_beantwortet",
            "wb_einstieg"
        ]
    );

    let vorher = whiteboards::liste(&v).unwrap().len();
    plan.fragen[0].gewaehlt = Some(0);
    assert!(beginne(&v, &w, &plan, um()).is_err());
    assert_eq!(whiteboards::liste(&v).unwrap().len(), vorher);
}

/// Z2, test point 4: the script goes along by itself, from the first „Weiter“ after Go, at the
/// page of each dot (the first of the best, never back), its line framed; the place stands at
/// `wb_schritt`, and a block of the lesson without precision or source gets them from it (Z-E8).
#[test]
fn the_script_goes_along_at_the_page_of_each_dot_and_the_block_gets_its_source() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        cortex: Some("T3".into()),
        quellen: vec![skript.clone()],
        bereiche: Vec::new(),
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: Stil {
            genauigkeit: Genauigkeit::Kurz,
            ..stil()
        },
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let erster = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(
        erster.contains("Rechts steht Elektrostatik.pdf schon auf Seite 12"),
        "{erster}"
    );
    assert!(
        !erster.contains("`zeige_pdf` mit"),
        "sent already: {erster}"
    );
    assert_eq!(nochmal(&v, &b.kopf.id).unwrap(), erster);
    for _ in 0..2 {
        weiter(&v, &b.kopf.id, um()).unwrap();
    }
    let seiten: Vec<u64> = protokoll::lesen(&v, Some(&b.kopf.id))
        .unwrap()
        .iter()
        .filter(|e| e["art"] == "wb_schritt")
        .map(|e| {
            assert_eq!(e["quelle"]["datei"], skript.as_str());
            e["quelle"]["seite"].as_u64().unwrap()
        })
        .collect();
    assert_eq!(seiten, [12, 12, 13]);
    let gezeigt: Vec<(u32, Option<String>)> = buehne::befehle_nach(&v, None)
        .unwrap()
        .into_iter()
        .map(|(_, g)| match g.befehl {
            buehne::Befehl::Pdf {
                seite, markiere, ..
            } => (seite, markiere.and_then(|m| m.text)),
            andere => panic!("{andere:?}"),
        })
        .collect();
    // Weiter, again, then two more (T6k: whole tiles): each one at its page, the fitting line framed.
    assert_eq!(gezeigt.len(), 4);
    assert_eq!(
        gezeigt[0],
        (
            12,
            Some("Kapitel 2: Das Gaußsche Gesetz. Der Fluss durch eine Fläche".into())
        )
    );
    assert_eq!(
        gezeigt[3],
        (
            13,
            Some("Gaußsches Gesetz in Integralform, Beispiel Kugel".into())
        )
    );
    let mut block = Block {
        id: Id::new().to_string(),
        thema: None,
        kacheln: Vec::new(),
        schritte: Vec::new(),
        art: None,
        genauigkeit: None,
        quelle: None,
        ersetzt: false,
    };
    ergaenze_block(&v, &b.kopf.id, &mut block).unwrap();
    assert_eq!(block.genauigkeit, Some(Genauigkeit::Kurz));
    assert_eq!(
        block.quelle.map(|q| (q.datei, q.seite)),
        Some((Some(skript), Some(13)))
    );
}

/// PR #651, zweite Prüfung, Muss 1: where no page fits the dot, the core claims none. Nothing goes
/// to the stage, the tutor keeps `zeige_pdf`, and neither `wb_schritt` nor a block gets a page.
#[test]
fn where_no_page_fits_the_core_shows_and_logs_no_page() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    // The titles of the trial run (Vortest Z2): not word for word in the script.
    let plan =
        "Titel: Gauß\n1. Elektrischer Fluss (Kap. 2.1)\n   - Idee: Wie viel Feld tritt durch \
                eine Fläche\n2. Gaußsches Gesetz in Integralform";
    let b = beginne(&v, &w, &plan_aus(plan).unwrap(), um()).unwrap();
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(
        !a.contains("Rechts steht") && !a.contains("eingerahmt"),
        "{a}"
    );
    assert!(a.contains("`zeige_pdf` mit"), "{a}");
    assert!(buehne::befehle_nach(&v, None).unwrap().is_empty());
    let schritt = |v: &Vault| {
        protokoll::lesen(v, Some(&b.kopf.id))
            .unwrap()
            .into_iter()
            .rfind(|e| e["art"] == "wb_schritt")
            .unwrap()
    };
    assert!(schritt(&v).get("quelle").is_none());
    let mut block = Block {
        id: Id::new().to_string(),
        thema: None,
        kacheln: Vec::new(),
        schritte: Vec::new(),
        art: None,
        genauigkeit: None,
        quelle: None,
        ersetzt: false,
    };
    ergaenze_block(&v, &b.kopf.id, &mut block).unwrap();
    assert_eq!(block.quelle, None);
    // The next dot fits again: it goes along as before.
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(
        a.contains("Rechts steht Elektrostatik.pdf schon auf Seite 13"),
        "{a}"
    );
    assert_eq!(schritt(&v)["quelle"]["seite"], 13);
}

/// Z2b-K, test point 4 (Abo 15, 19, 20, 21, then 24; API then 38, then 4): the script stays at
/// the pages read when preparing and never goes back. A later page that fits a step better was
/// not read and is not shown; where no read page fits, the script stays and the tutor is told so,
/// not to open it himself.
#[test]
fn the_script_stays_at_the_pages_read_and_never_goes_back() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &v,
        "T3/Skriptum/Elektrostatik.pdf",
        &[
            seite(2, "Kapitel 2: Gaußsches Gesetz, Fluss durch eine Fläche"),
            seite(3, "Gaußsches Gesetz, Beispiel Kugel"),
            seite(24, "Beispiel Kugel: das Feld außen und innen"),
        ],
    )
    .unwrap();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: "Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let gelesen: Vec<String> = vorbereiten(&v, &w, um(), |_| {}).unwrap().gelesen;
    assert_eq!(gelesen, ["Elektrostatik.pdf: Seiten 2, 3 gelesen"]);
    let plan = "Titel: Gauß\n1. Fluss durch eine Fläche\n2. Beispiel Kugel\n   - Feld außen\n\
                3. Potential und Spannung";
    let b = beginne(&v, &w, &plan_aus(plan).unwrap(), um()).unwrap();
    for _ in 0..2 {
        weiter(&v, &b.kopf.id, um()).unwrap();
    }
    let letzter = weiter(&v, &b.kopf.id, um()).unwrap();
    let seiten: Vec<Option<u64>> = protokoll::lesen(&v, Some(&b.kopf.id))
        .unwrap()
        .iter()
        .filter(|e| e["art"] == "wb_schritt")
        .map(|e| e.get("quelle").and_then(|q| q["seite"].as_u64()))
        .collect();
    assert_eq!(seiten, [Some(2), Some(3), None]);
    assert!(
        letzter.contains("Rechts bleibt Elektrostatik.pdf auf Seite 3"),
        "{letzter}"
    );
    assert!(!letzter.contains("`zeige_pdf` mit"), "{letzter}");
    assert_eq!(buehne::befehle_nach(&v, None).unwrap().len(), 2);
}

/// Z2b-K, Z-E4: what stuck is computed from his answers in the log, and the closing order
/// carries it, so the tutor words what the core counted (API: „no answers“ with 24 in the log).
#[test]
fn what_stuck_is_computed_from_his_answers() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let plan = "Titel: Gauß\n1. Fluss";
    let b = beginne(&v, &w, &plan_aus(plan).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    let schreib =
        |e: Value| protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
    let mc = |text: &str, antworten: &[u64]| {
        let frage = Id::new().to_string();
        schreib(
            json!({"art": "wb_frage", "brett": brett, "frage": frage, "text": text,
            "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [1], "plan": b.plan}),
        );
        for g in antworten {
            schreib(
                json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": frage, "gewaehlt": g}),
            );
        }
    };
    mc("Was ist Fluss?", &[1]);
    mc("Wann ist E konstant?", &[0, 1]);
    mc("Wohin zeigt dA?", &[0]);
    let offen = |text: &str, urteile: &[&str]| {
        let frage = Id::new().to_string();
        schreib(
            json!({"art": "wb_frage_offen", "brett": brett, "frage": frage,
            "form": "feynman", "text": text, "plan": b.plan}),
        );
        for u in urteile {
            schreib(
                json!({"art": "wb_frage_bewertet", "brett": brett, "frage": frage, "urteil": u}),
            );
        }
    };
    offen("Aber wieso Q innen?", &["allein"]);
    offen("Aber wieso die Kugel?", &["nachfrage", "allein"]);
    offen("Aber wieso das Vorzeichen?", &["korrigiert"]);
    let h = haengen_blieb(&v, &brett).unwrap().unwrap();
    assert_eq!(h.allein, ["Was ist Fluss?", "Aber wieso Q innen?"]);
    assert_eq!(
        h.mit_hilfe,
        ["Wann ist E konstant?", "Aber wieso die Kugel?"]
    );
    assert_eq!(h.offen, ["Wohin zeigt dA?", "Aber wieso das Vorzeichen?"]);
    let ende = weiter(&v, &brett, um()).unwrap();
    assert!(
        ende.contains("Allein: Was ist Fluss?; Aber wieso Q innen?.")
            && ende.contains("Noch offen: Wohin zeigt dA?; Aber wieso das Vorzeichen?."),
        "{ende}"
    );
}

/// Z2b-K, Z-E1 (test point „Lektion“ 1): „Mach mir eine Lektion über das Gaußsche Gesetz“ in
/// the chat. The core finds the sources in the Cortex; on „mit diesen Quellen“ or „anpassen“ it
/// writes `wb_lektion_start`, which the app reads until a lesson begins.
#[test]
fn a_lesson_asked_for_in_the_chat_finds_its_sources_and_leaves_its_line() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let quellen = quellen_im_chat(&v, None, "das Gaußsche Gesetz").unwrap();
    let pfade: Vec<&str> = quellen.iter().map(|q| q.pfad.as_str()).collect();
    assert_eq!(pfade, ["T3/Skriptum/Elektrostatik.pdf", "T3/Notizen.md"]);
    assert!(quellen_im_chat(&v, Some("Anderes"), "Gaußsches Gesetz")
        .unwrap()
        .is_empty());
    assert!(im_chat(&v, Some("T3"), "Gauß", "frei", None, um()).is_err());
    assert_eq!(lektion_im_chat(&v).unwrap(), None);
    im_chat(&v, Some("T3"), "Gaußsches Gesetz", "quellen", None, um()).unwrap();
    let zeile = lektion_im_chat(&v).unwrap().unwrap();
    assert_eq!(zeile.dateien[0], skript);
    assert_eq!(zeile.was, "Gaußsches Gesetz");
    assert_eq!(zeile.seite, "quellen");
    assert_eq!(zeile.cortex.as_deref(), Some("T3"));
    // Nothing found is a lesson without sources, still in the window.
    im_chat(&v, None, "Quantenchromodynamik", "start", None, um()).unwrap();
    let leer = lektion_im_chat(&v).unwrap().unwrap();
    assert!(leer.dateien.is_empty() && leer.seite == "start" && leer.cortex.is_none());
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: "Gaußsches Gesetz".into(),
        stil: stil(),
    };
    beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    assert_eq!(lektion_im_chat(&v).unwrap(), None);
}

/// Vorab-Prüfung #677, M1: the same request twice is two lines the app tells apart by `t`, so
/// the window opens again after he closed it.
#[test]
fn the_same_lesson_asked_for_twice_is_a_new_line() {
    let (_d, _dr, v, _vid) = vault();
    im_chat(&v, Some("T3"), "Gaußsches Gesetz", "start", None, um()).unwrap();
    let erste = lektion_im_chat(&v).unwrap().unwrap();
    assert_eq!(erste.t, "2026-11-17T10:00:00+01:00");
    let spaeter = um() + chrono::Duration::minutes(1);
    im_chat(&v, Some("T3"), "Gaußsches Gesetz", "start", None, spaeter).unwrap();
    let zweite = lektion_im_chat(&v).unwrap().unwrap();
    assert_eq!((&zweite.dateien, &zweite.was), (&erste.dateien, &erste.was));
    assert_ne!(zweite, erste);
}

/// #2713: the tutor does not start a lesson again that is being prepared or waits for Go; choosing
/// other sources, another topic or a run put away is a new one.
#[test]
fn the_chat_does_not_start_a_prepared_lesson_again() {
    use super::super::vorbereitung::{self, Was};
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![
            kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf"),
            kennung(&v, vid, "T3/Notizen.md"),
        ],
        was: "Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let id = Id::new().to_string();
    let wert = serde_json::to_value(&w).unwrap();
    vorbereitung::beginne(&v, &id, Was::Lektion, wert, "p", um()).unwrap();
    let start = |was: &str, seite: &str, auswahl: Option<&[String]>| {
        im_chat(&v, Some("T3"), was, seite, auswahl, um())
            .map(|_| ())
            .map_err(|e| e.to_string())
    };
    let e = start(" gaußsches Gesetz ", "start", None).unwrap_err();
    assert!(e.contains("wird gerade schon vorbereitet"), "{e}");
    let ok = Ok(json!({"plan": {"titel": "Gauß"}}));
    vorbereitung::ende(&v, &id, ok, um()).unwrap();
    let e = start("Gaußsches Gesetz", "start", None).unwrap_err();
    assert!(e.contains("wartet auf sein „Go“"), "{e}");
    assert!(start("Gaußsches Gesetz", "quellen", None).is_ok());
    assert!(start("Gaußsches Gesetz", "start", Some(&w.quellen[..1])).is_ok());
    assert!(start("Coulomb", "start", Some(&w.quellen)).is_ok());
    vorbereitung::weg(&v, &id, um()).unwrap();
    assert!(start("Gaußsches Gesetz", "start", None).is_ok());
}

/// Vorab-Prüfung #677, S1: a file with the topic in its name comes before one with it only in
/// the text, a file counts by its best page, not by words spread over the whole text, and
/// without a Cortex named only the Cortex of the best one is searched.
#[test]
fn a_lesson_in_the_chat_takes_the_name_first_and_one_cortex() {
    let (_d, _dr, v, vid) = vault();
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &v,
        "T3/Blatt 5.pdf",
        &[seite(1, "Aufgaben zur Elektrostatik")],
    )
    .unwrap();
    dateien::schalter_setzen(&v, vid, "Anderes", Schalter::Cortex, true).unwrap();
    pdftext::ablegen(
        &v,
        "Anderes/Fremd.pdf",
        &[seite(1, "Elektrostatik im Labor")],
    )
    .unwrap();
    let pfade = |c: Option<&str>, was: &str| -> Vec<String> {
        quellen_im_chat(&v, c, was)
            .unwrap()
            .into_iter()
            .map(|q| q.pfad)
            .collect()
    };
    assert_eq!(
        pfade(None, "Elektrostatik"),
        ["T3/Skriptum/Elektrostatik.pdf", "T3/Blatt 5.pdf"]
    );
    assert_eq!(
        pfade(Some("Anderes"), "Elektrostatik"),
        ["Anderes/Fremd.pdf"]
    );
    // Each word on another page of the script, one in the note: no page has half of them.
    assert!(pfade(Some("T3"), "Coulombsche Potential Fluss Integralform").is_empty());
}

/// PR #651, Prüfer 1, 5: the script kept back as an exam after Go costs the lesson nothing,
/// „Weiter“ and „Nochmal“ go on without showing it.
#[test]
fn a_script_kept_back_after_go_does_not_stop_the_lesson() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let p = v
        .root()
        .join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.parent().unwrap().join("fach.md"),
        "---\nid: 01M61H2CE45YKR6N0PCTWSMM3C\ntyp: fach\nschema: 1\ntitel: Mechanik\nkurz: TM\n---\n",
    )
    .unwrap();
    std::fs::write(
        p.join("alt.md"),
        format!("---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nlink: Elektrostatik.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 4\n---\n", Id::new()),
    )
    .unwrap();
    assert!(pdftext::aktuell(&v, "T3/Skriptum/Elektrostatik.pdf").is_err());
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(!a.contains("Rechts steht"), "{a}");
    nochmal(&v, &b.kopf.id).unwrap();
}

/// A tile and a block explaining it on `brett`, as the tutor lays one for a dot.
fn ein_block(v: &Vault, brett: &str) {
    let kachel = Id::new().to_string();
    let lege = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "rechnung",
        "id": kachel, "x": 0, "y": 0, "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]}});
    crate::bretter::anhaengen(v, brett, lege.as_object().cloned().unwrap(), um()).unwrap();
    let e = json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
        "kacheln": [kachel], "schritte": [{"kachel": kachel, "satz": "Los."}]});
    protokoll::schreibe(v, e.as_object().cloned().unwrap(), um()).unwrap();
}

/// Z2, test point 8: a question typed in a lesson lets the tutor only point until the next
/// „Weiter“; not in an exercise, not while an open question waits for his answer, not before the
/// dot has a block (its round was cut off: the tutor still draws it, PR #651, Prüfer 1, 3), and
/// not once he asked for a form of question: „Was wäre wenn“ draws its consequence (Prüfer 1, 2).
#[test]
fn a_question_in_between_in_a_lesson_only_points_until_the_next_weiter() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    assert!(zwischenfrage_moeglich(&v, &brett).unwrap());
    assert!(!nur_zeigen(&v, &brett).unwrap());
    assert!(!punkt_hat_block(&v, &brett).unwrap());
    protokoll::unterbrochen(&v, &b.kopf, None, um()).unwrap();
    assert!(
        !nur_zeigen(&v, &brett).unwrap(),
        "the dot is not shown yet: its round goes on"
    );
    ein_block(&v, &brett);
    assert!(punkt_hat_block(&v, &brett).unwrap());
    assert!(!nur_zeigen(&v, &brett).unwrap());
    protokoll::unterbrochen(&v, &b.kopf, None, um()).unwrap();
    assert!(nur_zeigen(&v, &brett).unwrap());
    // „Was wäre wenn“ waits for his answer, judged first, then the tutor draws the consequence.
    let frage = Id::new().to_string();
    let e = json!({"art": "wb_frage_offen", "brett": brett, "frage": frage,
        "form": "was_waere_wenn", "text": "Und doppelt?"});
    protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
    assert!(!zwischenfrage_moeglich(&v, &brett).unwrap());
    assert!(!nur_zeigen(&v, &brett).unwrap());
    let e = json!({"art": "wb_frage_bewertet", "brett": brett, "frage": frage, "urteil": "allein"});
    protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
    assert!(!nur_zeigen(&v, &brett).unwrap());
    // A plain question in between again, then the next „Weiter“ ends it.
    protokoll::unterbrochen(&v, &b.kopf, None, um()).unwrap();
    assert!(nur_zeigen(&v, &brett).unwrap());
    weiter(&v, &brett, um()).unwrap();
    assert!(!nur_zeigen(&v, &brett).unwrap());
    assert!(!punkt_hat_block(&v, &brett).unwrap());
}

#[test]
fn an_open_question_slip_lifts_nur_zeigen_so_answer_tiles_can_be_laid_in_a_lesson() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    ein_block(&v, &brett);
    protokoll::unterbrochen(&v, &b.kopf, None, um()).unwrap();
    assert!(nur_zeigen(&v, &brett).unwrap());

    // DID-02: an empty question slip does not block side-branch questions yet.
    super::super::zettel::zeigen(&v, &brett, true, Some(protokoll::ZettelArt::Frage), um())
        .unwrap();
    assert!(zwischenfrage_moeglich(&v, &brett).unwrap());
    assert!(nur_zeigen(&v, &brett).unwrap());

    // Once a real open question is on the slip, answer tiles may be laid on the whiteboard.
    let (id, _) = super::super::zettel::anlegen(
        &v,
        &brett,
        &json!({"zettelart": "frage", "text": "Warum ein Minus?"}),
        um(),
    )
    .unwrap();
    assert!(!zwischenfrage_moeglich(&v, &brett).unwrap());
    assert!(!nur_zeigen(&v, &brett).unwrap());

    // Once all questions are ticked off, the slip closes and the lesson resumes as before.
    super::super::zettel::abhaken(&v, &brett, &json!({"eintrag": id}), um()).unwrap();
    assert!(zwischenfrage_moeglich(&v, &brett).unwrap());
}

/// Z2b-K, test point 8 (Abo: an answer in the window, no pointer): when the tutor answers a
/// question in between without a block, the core points at the tile of the dot that fits it.
#[test]
fn a_question_in_between_the_tutor_did_not_point_at_gets_a_pointer_from_the_core() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    assert_eq!(
        zeige_zwischenfrage(&v, &brett, "Warum?", None, um()).unwrap(),
        None
    );
    let kachel = |text: &str| {
        let id = Id::new().to_string();
        let lege = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "text",
            "id": id, "x": 0, "y": 0, "text": text}});
        crate::bretter::anhaengen(&v, &brett, lege.as_object().cloned().unwrap(), um()).unwrap();
        id
    };
    let fluss = kachel("Der Fluss durch die Kugelfläche");
    let ladung = kachel("Die eingeschlossene Ladung");
    let e = json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
        "kacheln": [fluss, ladung], "schritte": [{"kachel": fluss, "satz": "Fluss."},
        {"kachel": ladung, "satz": "Ladung."}]});
    protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
    protokoll::unterbrochen(&v, &b.kopf, None, um()).unwrap();
    assert!(nur_zeigen(&v, &brett).unwrap());
    // Nothing fits: the tile shown last.
    let gezeigt = zeige_zwischenfrage(&v, &brett, "Und dann?", None, um()).unwrap();
    assert_eq!(gezeigt.as_deref(), Some(ladung.as_str()));
    let seit_ms = um().timestamp_millis() - 1250;
    let gezeigt = zeige_zwischenfrage(
        &v,
        &brett,
        "Warum zählt nur der Fluss?",
        Some(seit_ms),
        um(),
    )
    .unwrap();
    assert_eq!(gezeigt.as_deref(), Some(fluss.as_str()));
    let log = protokoll::lesen(&v, Some(&brett)).unwrap();
    let letzter = log.last().unwrap();
    assert_eq!(letzter["dauer_ms"], 1250);
    let z = &letzter["schritte"][0]["zeiger"][0];
    assert_eq!(
        (&z["art"], &z["stelle"]["kachel"]),
        (&json!("farbe"), &json!(fluss))
    );
    assert!(nur_zeigen(&v, &brett).unwrap(), "still only pointing");
}

/// Z2b-K, test point 5 (subscription: 3 of 12 blocks without a kind): in a lesson a block that
/// shows a new tile names its kind; pointing at what a block showed needs none.
#[test]
fn in_a_lesson_a_block_with_a_new_tile_names_its_kind() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    let kachel = Id::new().to_string();
    let block = |art: Option<ErklaerArt>| Block {
        id: Id::new().to_string(),
        thema: None,
        kacheln: Vec::new(),
        schritte: vec![BlockSchritt {
            kachel: kachel.clone(),
            zeile: None,
            satz: None,
            zeiger: Vec::new(),
            teil: art.map(|_| "formel".to_string()),
        }],
        art,
        genauigkeit: None,
        quelle: None,
        ersetzt: false,
    };
    let f = ergaenze_block(&v, &brett, &mut block(None)).unwrap_err();
    assert!(f.to_string().contains("`block.art`"), "{f}");
    let mut mit = block(Some(ErklaerArt::FormelLesen));
    ergaenze_block(&v, &brett, &mut mit).unwrap();
    let e = protokoll::block_ereignis(&mit, &brett);
    let lege = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "text",
        "id": kachel, "x": 0, "y": 0, "text": "Fluss"}});
    crate::bretter::anhaengen(&v, &brett, lege.as_object().cloned().unwrap(), um()).unwrap();
    protokoll::schreibe(&v, e, um()).unwrap();
    // The same tile again, only pointed at: no kind needed.
    ergaenze_block(&v, &brett, &mut block(None)).unwrap();
}

/// Z3-K, test point 12: a free plan started on a full board moves with its current dot to the new
/// whiteboard; an older plan that already laid a block stays on its board.
#[test]
fn a_fresh_free_plan_moves_to_a_new_whiteboard() {
    let (_d, _dr, v, _) = vault();
    let alt = whiteboards::anlegen_frei(&v, "Alt", None, um()).unwrap();
    let neu = whiteboards::anlegen_frei(&v, "Neu", None, um()).unwrap();
    plan_frei(
        &v,
        &alt.id,
        "Daraus mache ich drei Schritte:\n1. Eins\n2. Zwei\n3. Drei",
        um(),
    )
    .unwrap();
    weiter(&v, &alt.id, um()).unwrap();
    assert!(uebernehme_frei(&v, &alt.id, &neu.id, um()).unwrap());
    assert!(stand(&v, &alt.id).unwrap().unwrap().fertig);
    let s = stand(&v, &neu.id).unwrap().unwrap();
    assert_eq!(s.ablauf, "frei");
    assert_eq!(s.schritte.len(), 3);
    assert_eq!(s.schritte[0].stand, TutorPlanStand::Aktuell);
    assert!(!s.fertig);
    // Once the new board has a block, another new board does not steal its plan.
    let kachel = Id::new().to_string();
    let lege = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "text",
        "id": kachel, "x": 0, "y": 0, "text": "Eins"}});
    crate::bretter::anhaengen(&v, &neu.id, lege.as_object().cloned().unwrap(), um()).unwrap();
    let b = json!({"art": "wb_block", "brett": neu.id, "block": Id::new().to_string(),
        "kacheln": [kachel], "schritte": [{"kachel": kachel}]});
    protokoll::schreibe(&v, b.as_object().cloned().unwrap(), um()).unwrap();
    let dritt = whiteboards::anlegen_frei(&v, "Dritt", None, um()).unwrap();
    assert!(!uebernehme_frei(&v, &neu.id, &dritt.id, um()).unwrap());
    assert!(stand(&v, &dritt.id).unwrap().is_none());
}

/// Z4-K, Z-E1: when the learner picks a subset of the found sources („nur das Skriptum“), only
/// those IDs go into `wb_lektion_start.dateien`.
#[test]
fn lesson_in_chat_keeps_only_chosen_sources() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    // Without choice: both script and notes are ticked.
    let alle = im_chat(&v, Some("T3"), "das Gaußsche Gesetz", "start", None, um()).unwrap();
    assert_eq!(alle.len(), 2);

    // By exact path: only the script.
    let wahl = vec!["T3/Skriptum/Elektrostatik.pdf".to_string()];
    let nur = im_chat(
        &v,
        Some("T3"),
        "das Gaußsche Gesetz",
        "start",
        Some(&wahl),
        um(),
    )
    .unwrap();
    assert_eq!(nur.len(), 1);
    assert_eq!(nur[0].datei, skript);
    assert_eq!(
        lektion_im_chat(&v).unwrap().unwrap().dateien,
        [skript.as_str()]
    );

    // By exact file name: only the script.
    let per_name = vec!["Elektrostatik.pdf".to_string()];
    let nur = im_chat(
        &v,
        Some("T3"),
        "das Gaußsche Gesetz",
        "start",
        Some(&per_name),
        um(),
    )
    .unwrap();
    assert_eq!(nur.len(), 1);
    assert_eq!(nur[0].datei, skript);

    // Explicit empty list: no sources ticked.
    let leer: Vec<String> = Vec::new();
    let keine = im_chat(
        &v,
        Some("T3"),
        "das Gaußsche Gesetz",
        "start",
        Some(&leer),
        um(),
    )
    .unwrap();
    assert!(keine.is_empty());
    assert!(lektion_im_chat(&v).unwrap().unwrap().dateien.is_empty());

    // Unknown source is refused instead of silently opening empty.
    let fremd = vec!["gibts-nicht.pdf".to_string()];
    assert!(im_chat(
        &v,
        Some("T3"),
        "das Gaußsche Gesetz",
        "start",
        Some(&fremd),
        um(),
    )
    .is_err());
}

/// Z4-K, item 5: detecting a proposal does not end the running lesson; rejecting it lets the old
/// lesson continue, while accepting it via `plan_frei` ends the old lesson and starts the new one.
#[test]
fn plan_proposal_keeps_old_lesson_until_accepted() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    weiter(&v, &b.kopf.id, um()).unwrap();

    let vorschlag =
        "Daraus mache ich 3 Schritte:\n1. Grundidee\n2. Herleitung\n3. Beispiel\nPasst das?";
    assert!(!ist_vorschlag("Hier die Erklärung."));
    assert!(ist_vorschlag(vorschlag));
    // Proposal rejected (not accepted): old lesson is still running and `weiter` advances it.
    assert!(!stand(&v, &b.kopf.id).unwrap().unwrap().fertig);
    let weiter_alt = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(weiter_alt.contains("Schritt 2 von 3"), "{weiter_alt}");

    // Proposal accepted: `plan_frei` ends the old lesson cleanly and `weiter` starts step 1.
    let neu = plan_frei(&v, &b.kopf.id, vorschlag, um()).unwrap();
    assert_ne!(neu, b.plan);
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a.contains("Schritt 1 von 3: „Grundidee“"), "{a}");
}

/// Z4-K, test point 37: `ersetze_falsch` overwrites tile text (`brett_lege` and `brett_aendere`)
/// AND the spoken `satz` of `teil: falsch` steps with the log-computed text.
#[test]
fn ersetze_falsch_overwrites_tile_text_aendere_and_satz() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let mut block = Block {
        id: "B1".into(),
        art: Some(crate::bretter::arten::ErklaerArt::Zusammenfassen),
        kacheln: vec!["K1".into(), "K2".into(), "K3".into()],
        schritte: vec![
            crate::bretter::block::BlockSchritt {
                kachel: "K1".into(),
                zeile: None,
                satz: Some("Unser Weg.".into()),
                zeiger: Vec::new(),
                teil: Some("weg".into()),
            },
            crate::bretter::block::BlockSchritt {
                kachel: "K2".into(),
                zeile: None,
                satz: Some("Die Falle war das Vorzeichen.".into()),
                zeiger: Vec::new(),
                teil: Some("falsch".into()),
            },
            crate::bretter::block::BlockSchritt {
                kachel: "K3".into(),
                zeile: None,
                satz: Some("Noch eine erfundene Falle.".into()),
                zeiger: Vec::new(),
                teil: Some("falsch".into()),
            },
        ],
        genauigkeit: None,
        quelle: None,
        ersetzt: false,
        thema: None,
    };
    let mut ereignisse: Vec<serde_json::Map<String, Value>> = vec![
        json!({"art": "brett_lege", "element": {"id": "K1", "art": "text", "text": "Weg"}}),
        json!({"art": "brett_lege", "element": {"id": "K2", "art": "text", "text": "Falle: Vorzeichen"}}),
        json!({"art": "brett_aendere", "id": "K3", "felder": {"text": "Falle im aendere"}}),
    ]
    .into_iter()
    .map(|v| v.as_object().unwrap().clone())
    .collect();

    ersetze_falsch(&v, &b.kopf.id, &mut block, &mut ereignisse).unwrap();
    assert_eq!(block.schritte[0].satz.as_deref(), Some("Unser Weg."));
    assert_eq!(
        block.schritte[1].satz.as_deref(),
        Some("Nichts — alles allein geschafft.")
    );
    assert_eq!(
        block.schritte[2].satz.as_deref(),
        Some("Nichts — alles allein geschafft.")
    );
    assert_eq!(ereignisse[0]["element"]["text"], "Weg");
    assert_eq!(
        ereignisse[1]["element"]["text"],
        "Nichts — alles allein geschafft."
    );
    assert_eq!(
        ereignisse[2]["felder"]["text"],
        "Nichts — alles allein geschafft."
    );
}

/// Z4-K, test point 37: „Das lief falsch“ comes from the log (wrong answers / help), never from
/// the model's invented traps.
#[test]
fn lief_falsch_text_comes_from_log_only() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    // Nothing wrong yet -> calm „Nichts“ text, never a trap.
    assert_eq!(
        lief_falsch_text(&v, &b.kopf.id).unwrap().as_deref(),
        Some("Nichts — alles allein geschafft.")
    );
    // One question answered wrong first, then right -> appears in `lief_falsch_text`.
    let fid = Id::new().to_string();
    for e in [
        json!({"art": "wb_frage", "brett": b.kopf.id, "frage": fid,
            "text": "Wohin zeigt dA?", "optionen": [{"text": "innen"}, {"text": "außen"}],
            "richtig": [1], "plan": b.plan}),
        json!({"art": "wb_frage_beantwortet", "brett": b.kopf.id, "frage": fid, "gewaehlt": 0}),
        json!({"art": "wb_frage_beantwortet", "brett": b.kopf.id, "frage": fid, "gewaehlt": 1}),
    ] {
        protokoll::schreibe(&v, e.as_object().unwrap().clone(), um()).unwrap();
    }
    let text = lief_falsch_text(&v, &b.kopf.id).unwrap().unwrap();
    assert!(text.contains("Wohin zeigt dA?"), "{text}");
    assert!(text.chars().count() <= crate::bretter::platz::MAX_MERKSATZ);
}

/// 0.8, I3 (test points 9, 10, 14): preparing asks the tutor to fetch `lernstand` for the topic
/// on its own; `beginne` fills the prior-knowledge slip from E2's table when the brain has nodes
/// for the topic; `plan_frei` („Frei“) never opens a slip.
#[test]
fn lesson_start_populates_prior_knowledge_slip_from_brain_table_and_free_mode_does_not() {
    use crate::bretter::protokoll::{VorwissenStand, ZettelArt};
    use crate::bretter::zettel;

    let (_d, _dr, v, vid) = vault();
    // Create a topic „Gaußsches Gesetz“ with two knowledge nodes in the vault (`faecher/`).
    let fid = Id::new();
    let tid = Id::new();
    let k1 = Id::new();
    let k2 = Id::new();
    let themen_dir = v.path("faecher").join("t3/themen");
    std::fs::create_dir_all(&themen_dir).unwrap();
    std::fs::create_dir_all(v.path("knoten")).unwrap();
    std::fs::write(
        v.path("faecher").join("t3/fach.md"),
        format!("---\nid: {fid}\ntyp: fach\nschema: 1\ntitel: T3\nkurz: t3\n---\n"),
    )
    .unwrap();
    std::fs::write(
        themen_dir.join(format!("{tid}.md")),
        format!(
            "---\nid: {tid}\ntyp: thema\nschema: 1\ntitel: Gaußsches Gesetz\nfach: {fid}\n---\n"
        ),
    )
    .unwrap();
    std::fs::write(
        v.path("knoten").join(format!("{k1}.md")),
        format!("---\nid: {k1}\ntyp: knoten\nschema: 1\ntitel: Elektrischer Fluss\nart: begriff\nthemen: [{tid}]\n---\n"),
    )
    .unwrap();
    std::fs::write(
        v.path("knoten").join(format!("{k2}.md")),
        format!("---\nid: {k2}\ntyp: knoten\nschema: 1\ntitel: Divergenzsatz\nart: aussage\nthemen: [{tid}]\n---\n"),
    )
    .unwrap();

    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let vorb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(
        vorb.auftrag.contains("`lernstand`"),
        "preparing must instruct tutor to fetch lernstand table: {}",
        vorb.auftrag
    );

    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let s = zettel::stand(&v, &b.kopf.id).unwrap().unwrap();
    assert_eq!(s.zettelart, ZettelArt::Vorwissen);
    assert!(s.offen);
    assert_eq!(s.eintraege.len(), 2);
    assert!(s
        .eintraege
        .iter()
        .all(|e| e.stand == Some(VorwissenStand::Neu)));

    // Free mode (`plan_frei`) must NOT open any prior-knowledge slip (test point 10).
    let frei_brett = super::super::anlegen(&v, "Frei", None, None, None)
        .unwrap()
        .id;
    plan_frei(
        &v,
        &frei_brett,
        "Daraus mache ich 2 Schritte:\n1. Gaußsches Gesetz\n2. Beispiel\nPasst das?",
        um(),
    )
    .unwrap();
    assert_eq!(zettel::stand(&v, &frei_brett).unwrap(), None);

    // A topic from another subject/Cortex must not be picked, and an ambiguous match in the same
    // Cortex must leave the slip empty (same rule as MCP `lernstand`).
    let fremd_fach = Id::new();
    let fremd_thema = Id::new();
    let fremd_knoten = Id::new();
    std::fs::create_dir_all(v.path("faecher").join("optik/themen")).unwrap();
    std::fs::write(
        v.path("faecher").join("optik/fach.md"),
        format!("---\nid: {fremd_fach}\ntyp: fach\nschema: 1\ntitel: Optik\nkurz: optik\n---\n"),
    )
    .unwrap();
    std::fs::write(
        v.path("faecher/optik/themen").join(format!("{fremd_thema}.md")),
        format!("---\nid: {fremd_thema}\ntyp: thema\nschema: 1\ntitel: Linsen\nfach: {fremd_fach}\n---\n"),
    )
    .unwrap();
    std::fs::write(
        v.path("knoten").join(format!("{fremd_knoten}.md")),
        format!("---\nid: {fremd_knoten}\ntyp: knoten\nschema: 1\ntitel: Brennweite\nart: begriff\nthemen: [{fremd_thema}]\n---\n"),
    )
    .unwrap();
    let w_fremd = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![],
        was: "Linsen".into(),
        stil: stil(),
    };
    let b_fremd = beginne(
        &v,
        &w_fremd,
        &plan_aus("Titel: Linsen\n1. Schritt").unwrap(),
        um(),
    )
    .unwrap();
    assert_eq!(zettel::stand(&v, &b_fremd.kopf.id).unwrap(), None);

    // Ambiguous within T3: two topics both containing „Gauß“.
    let tid2 = Id::new();
    std::fs::write(
        themen_dir.join(format!("{tid2}.md")),
        format!(
            "---\nid: {tid2}\ntyp: thema\nschema: 1\ntitel: Gauß in Materie\nfach: {fid}\n---\n"
        ),
    )
    .unwrap();
    let w_ambig = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![],
        was: "Gauß".into(),
        stil: stil(),
    };
    let b_ambig = beginne(
        &v,
        &w_ambig,
        &plan_aus("Titel: Gauß\n1. Schritt").unwrap(),
        um(),
    )
    .unwrap();
    assert_eq!(zettel::stand(&v, &b_ambig.kopf.id).unwrap(), None);
}

/// 0.8, N1 (Befund 1 of the version test, test points 9, 14): a topic of the Cortex without any
/// statement in the brain still opens the slip (one empty circle „neu“), `wb_plan` carries the
/// topic, and Go with unanswered questions writes no `wb_einstieg` while the slip is open. Without
/// „Welcher Teil?“ the tutor's `Thema:` line (an ID or a title of the list) picks the topic.
#[test]
fn lesson_on_a_topic_without_statements_opens_the_slip_and_carries_the_topic() {
    use crate::bretter::protokoll::{VorwissenStand, ZettelArt};
    use crate::bretter::zettel;

    let (_d, _dr, v, vid) = vault();
    let fid = Id::new();
    let tid = Id::new();
    let themen_dir = v.path("faecher").join("t3/themen");
    std::fs::create_dir_all(&themen_dir).unwrap();
    std::fs::write(
        v.path("faecher").join("t3/fach.md"),
        format!("---\nid: {fid}\ntyp: fach\nschema: 1\ntitel: T3\nkurz: t3\n---\n"),
    )
    .unwrap();
    std::fs::write(
        themen_dir.join(format!("{tid}.md")),
        format!(
            "---\nid: {tid}\ntyp: thema\nschema: 1\ntitel: Gaußsches Gesetz\nfach: {fid}\n---\n"
        ),
    )
    .unwrap();
    let notiz = kennung(&v, vid, "T3/Notizen.md");
    let wunsch = |was: &str| LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![notiz.clone()],
        was: was.into(),
        stil: stil(),
    };
    let mit_frage = format!("{PLAN}\nF1: Was ist Fluss? | E mal A | Ladung | Kraft");
    let plan_von = |b: &Begonnen| {
        protokoll::lesen(&v, Some(&b.kopf.id))
            .unwrap()
            .into_iter()
            .find(|e| e["art"] == "wb_plan")
            .unwrap()
    };

    let b = beginne(
        &v,
        &wunsch("Gaußsches Gesetz"),
        &plan_aus(&mit_frage).unwrap(),
        um(),
    )
    .unwrap();
    let s = zettel::stand(&v, &b.kopf.id).unwrap().unwrap();
    assert_eq!(s.zettelart, ZettelArt::Vorwissen);
    assert!(s.offen);
    assert_eq!(s.eintraege.len(), 1);
    assert_eq!(s.eintraege[0].text, "Gaußsches Gesetz");
    assert_eq!(s.eintraege[0].stand, Some(VorwissenStand::Neu));
    assert_eq!(plan_von(&b)["thema"], tid.to_string());
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    assert!(log.iter().all(|e| e["art"] != "wb_einstieg"), "{log:?}");

    // Without „Welcher Teil?“: the tutor's pick from the list, as ID or as title.
    let auftrag = vorbereiten(&v, &wunsch(""), um(), |_| {}).unwrap().auftrag;
    assert!(
        auftrag.contains(&format!("- {tid}: Gaußsches Gesetz")),
        "{auftrag}"
    );
    for wahl in [tid.to_string(), "Gaußsches Gesetz".into()] {
        let text = format!("Thema: {wahl}\nTitel: Fluss und Ladung\n1. Fluss");
        let b = beginne(&v, &wunsch(""), &plan_aus(&text).unwrap(), um()).unwrap();
        assert_eq!(plan_von(&b)["thema"], tid.to_string());
        assert!(zettel::stand(&v, &b.kopf.id).unwrap().is_some());
    }
    // „neu“ stands at the plan, but there is nothing to show on a slip.
    let b = beginne(
        &v,
        &wunsch(""),
        &plan_aus("Thema: neu\nTitel: Etwas\n1. A").unwrap(),
        um(),
    )
    .unwrap();
    assert_eq!(plan_von(&b)["thema"], "neu");
    assert_eq!(zettel::stand(&v, &b.kopf.id).unwrap(), None);
}

/// 0.8.9, R6 (the user's test 29. 11.: he answered the three questions in the window, then the
/// tutor said „Bevor wir anfangen, prüfen wir mit drei kurzen Fragen …“ and asked them again).
/// The answers lay only in the log; the order of the first dot named none of them. Now it carries
/// each answer and says to begin, and asking a question at the start again is refused.
#[test]
fn the_first_order_carries_the_answers_at_the_start_and_they_are_not_asked_again() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let mut plan = plan_aus(&format!(
        "{PLAN}\nF1: Was ist Fluss? | Feld mal Fläche | Ladung\n\
         F3: Wie fällt E außen ab? | mit 1/r^2 | mit 1/r"
    ))
    .unwrap();
    plan.fragen[0].gewaehlt = Some(plan.fragen[0].richtig);
    plan.fragen[1].gewaehlt = Some(1 - plan.fragen[1].richtig);
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a.contains("schon beantwortet"), "{a}");
    assert!(a.contains("„Was ist Fluss?“: richtig"), "{a}");
    assert!(
        a.contains("„Wie fällt E außen ab?“: falsch, er wählte „mit 1/r“, richtig ist „mit 1/r^2“"),
        "{a}"
    );
    assert!(a.contains("Stell sie nicht noch einmal"), "{a}");
    // Only the first dot: the later ones need no reminder.
    assert!(!weiter(&v, &b.kopf.id, um())
        .unwrap()
        .contains("schon beantwortet"));

    let noch_einmal = json!({"art": "wb_frage", "brett": b.kopf.id, "frage": Id::new().to_string(),
        "form": "einstieg", "text": "Was ist Fluss?",
        "optionen": [{"text": "Feld mal Fläche"}, {"text": "Ladung"}], "richtig": [0]});
    let f = protokoll::schreibe(&v, noch_einmal.as_object().cloned().unwrap(), um())
        .unwrap_err()
        .to_string();
    assert!(f.contains("schon"), "{f}");

    // „Überspringen“: the order says so too.
    plan.fragen.iter_mut().for_each(|f| f.gewaehlt = None);
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let a = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a.contains("übersprungen"), "{a}");
    assert!(a.contains("Stell sie nicht noch einmal"), "{a}");
}

/// 0.8.9, H4: preparing builds everything. The order asks for the plan first (so the bar knows
/// how many sections are planned), then for a section per step, built with the tools; it names
/// the ID of the preparation and carries the templates, so choosing one costs no round.
#[test]
fn preparing_orders_a_section_per_step_and_names_the_plan_it_builds_for() {
    let (_d, _dr, v, vid) = vault();
    let fid = Id::new();
    let fach = v.path("faecher").join("t3");
    std::fs::create_dir_all(&fach).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {fid}\ntyp: fach\nschema: 1\ntitel: T3\nkurz: t3\n---\n"),
    )
    .unwrap();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    let a = &vb.auftrag;
    assert!(a.starts_with("Bereite eine Lektion vor"), "{a}");
    // #920: the old order made a lesson of text only.
    assert!(!a.contains("Zeichne noch nichts"), "{a}");
    let plan = vb.plan.clone().expect("a lesson builds sections");
    assert!(plan.parse::<Id>().is_ok(), "{plan}");
    assert!(a.contains(&format!("`plan` {plan}")), "{a}");
    let reihe = [
        "`lernstand`",
        "Titel: <Name des Whiteboards, kurz>",
        "F<Nummer des Schritts>: <Frage> | <richtige Antwort>",
        "`erklaer_bauen`",
        "`drehbuch_schreiben`",
        "Außer dem Plan schreibst du keinen Text",
        "[Seite 12]",
        "# Vorlagen der Erklärkachel",
    ];
    let orte: Vec<usize> = reihe
        .iter()
        .map(|t| a.find(t).unwrap_or_else(|| panic!("{t} fehlt: {a}")))
        .collect();
    assert!(orte.windows(2).all(|p| p[0] < p[1]), "Reihenfolge: {a}");
    assert!(a.contains("Schritt 1 ist `punkt` 0"), "{a}");
    assert!(a.ends_with(&crate::erklaer::vorlagen::kontext()));
    // Every preparation is its own: two never share sections.
    assert_ne!(vorbereiten(&v, &w, um(), |_| {}).unwrap().plan, vb.plan);
}

/// L6 (#1101): „`Titel:` fehlt“ after a long preparation. Each form a model writes its plan in
/// is read as the plain one.
#[test]
fn the_plan_is_read_in_the_markdown_forms_a_model_writes() {
    let gauss = |t: &str| {
        plan_aus(t).ok().map(|p| {
            let s: Vec<(String, usize)> = p
                .schritte
                .iter()
                .map(|s| (s.titel.clone(), s.teile.len()))
                .collect();
            (p.titel, s)
        })
    };
    let soll = Some((
        "Gauß".to_string(),
        vec![("Fluss".to_string(), 1), ("Feld".to_string(), 0)],
    ));
    let falsch: Vec<&str> = [
        "## Titel: Gauß\n1. Fluss\n   - Hülle\n2. Feld",
        "### **Titel:** Gauß\n1. Fluss\n   - Hülle\n2. Feld",
        "Titel : Gauß\n1. Fluss\n   - Hülle\n2. Feld",
        "*Titel:* Gauß\n1. Fluss\n   - Hülle\n2. Feld",
        "__Titel:__ Gauß\n1. Fluss\n   - Hülle\n2. Feld",
        "TITEL: Gauß\n1. Fluss\n   - Hülle\n2. Feld",
        "```\nTitel: Gauß\n1. Fluss\n   - Hülle\n2. Feld\n```",
        "```markdown\n**Titel:** Gauß\n1. Fluss\n   - Hülle\n2. Feld\n```",
        "### 1. Fluss\n- Hülle\n### 2. Feld\n\n**Titel:** Gauß",
        "**Titel:** Gauß\n**1. Fluss**\n- Hülle\n**2. Feld**",
    ]
    .into_iter()
    .filter(|t| gauss(t) != soll)
    .collect();
    assert!(falsch.is_empty(), "nicht gelesen: {falsch:#?}");
    // A word that only starts like it is no title.
    assert!(plan_aus("Titelseite: Gauß\n1. Fluss").is_err());
}

/// L6 (#1101): steps without a title name the board after his wish; no steps (an empty or cut
/// answer) stay refused, in a sentence without the format's words.
#[test]
fn a_plan_without_title_takes_the_wish_and_one_without_steps_says_so_plainly() {
    let wunsch = |was: &str| LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: was.into(),
        stil: stil(),
    };
    let w = wunsch("Kapitel 1–2");
    let p = plan_zum_wunsch("# Plan\n1. Wellenfunktion\n2. Schrödinger", &w).unwrap();
    assert_eq!(p.titel, "Kapitel 1–2");
    assert_eq!(p.schritte.len(), 2);
    // His own title stays.
    let p = plan_zum_wunsch("Titel: Gauß\n1. Fluss", &w).unwrap();
    assert_eq!(p.titel, "Gauß");
    // Without words in the wish, the first step names it.
    assert_eq!(
        plan_zum_wunsch("1. Wellenfunktion", &wunsch(" "))
            .unwrap()
            .titel,
        "Wellenfunktion"
    );
    for leer in [
        "",
        "   \n",
        "Titel: Gauß",
        "Ich bin zu keiner Antwort gekommen und habe abgebrochen. Frag bitte noch einmal.",
        "Titel: Gauß\nIch lese zuerst das Skriptum und",
    ] {
        let e = plan_zum_wunsch(leer, &w).unwrap_err().to_string();
        assert!(e.contains("noch einmal vorbereiten"), "{e}");
        // The sentence around his answer has none of the format's words.
        let satz = e.split('„').next().unwrap();
        assert!(!satz.contains("Titel") && !e.contains('`'), "{e}");
    }
}

/// L13 (#1136): an empty answer and one without steps say different things, and the second
/// carries his answer (start and end, keys masked), so the report shows what came.
#[test]
fn a_plan_without_steps_says_whether_it_was_empty_and_shows_the_answer() {
    let e = plan_aus("  \n").unwrap_err().to_string();
    assert!(e.contains("leer") && !e.contains('„'), "{e}");
    let e = plan_aus("Titel: Gauß\nIch lese zuerst das Skriptum und").unwrap_err();
    let e = e.to_string();
    assert!(e.contains("keine nummerierten Schritte"), "{e}");
    assert!(
        e.contains("„Titel: Gauß Ich lese zuerst das Skriptum und“"),
        "{e}"
    );
    let lang = format!("Anfang {} sk-ant-geheim Schluss und", "x ".repeat(300));
    let e = plan_aus(&lang).unwrap_err().to_string();
    assert!(
        e.contains("„Anfang x") && e.contains(" … ") && e.contains("Schluss und“"),
        "{e}"
    );
    assert!(!e.contains("geheim") && e.chars().count() < 400, "{e}");
    let e = plan_aus(
        "Bearer abc.def und 3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c sowie Q2xhdWRlIGlzdCBnZWhlaW0gdW5kIGxhbmc=",
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("„Bearer … und … sowie …“"), "{e}");
}

/// L13 (#1136): the step forms models write besides `1.` and `1)`, one test each.
#[test]
fn steps_are_read_in_every_numbered_form() {
    for t in [
        "Titel: Gauß\n1. Fluss\n2. Feld",
        "Titel: Gauß\n1) Fluss\n2) Feld",
        "Titel: Gauß\nSchritt 1: Fluss\nSchritt 2: Feld",
        "Titel: Gauß\n**Schritt 1:** Fluss\n**Schritt 2:** Feld",
        "Titel: Gauß\n1 – Fluss\n2 - Feld",
        "Titel: Gauß\n1: Fluss\n2: Feld",
        "Titel: Gauß\n## Schritt 1 Fluss\n## Schritt 2 – Feld",
        "Titel: Gauß\n### Schritt 1: Fluss\n- Hülle\n### Schritt 2. Feld",
    ] {
        let p = plan_aus(t).unwrap_or_else(|e| panic!("{t}: {e}"));
        let titel: Vec<&str> = p.schritte.iter().map(|s| s.titel.as_str()).collect();
        assert_eq!(titel, ["Fluss", "Feld"], "{t}");
    }
    // Not steps: prose with numbers (Prüfer, #1138), and `Schritt 1 …` outside a heading.
    for t in [
        "12 Wellen",
        "1-dimensional",
        "Schrittweite: 3",
        "Schritt 1",
        "10:30 Uhr Pause",
        "1:1 Übersetzung",
        "1:30h Vorlesung",
        "2024: Einstein",
        "5 - 3 = 2",
        "Schritt 1 und 2 sind leicht",
        "1.5 Meter",
    ] {
        assert!(plan_aus(&format!("Titel: Gauß\n{t}")).is_err(), "{t}");
    }
}

/// L9 (#1109): a title longer than a board's is cut to it, not refused after the preparation.
#[test]
fn a_too_long_title_is_cut_not_refused() {
    let lang = "Ä".repeat(crate::bretter::MAX_TITEL + 5);
    let p = plan_aus(&format!("Titel: {lang}\n1. Fluss")).unwrap();
    assert_eq!(p.titel.chars().count(), crate::bretter::MAX_TITEL);
}

/// 3022: a step or part longer than `wb_plan` takes is cut at a word, not refused after the long
/// preparation; the plan of the free mode reads the same outline.
#[test]
fn too_long_steps_and_parts_are_cut_at_a_word() {
    let lang = format!("{}Ende", "Größe ".repeat(40));
    let text = format!("Titel: {lang}\n1. {lang}\n   - {lang}\n   - kurz");
    let p = plan_aus(&text).unwrap();
    let s = &p.schritte[0];
    for t in [&p.titel, &s.titel, &s.teile[0]] {
        assert_eq!(*t, format!("{}Größe …", "Größe ".repeat(32)));
    }
    assert_eq!(s.teile[1], "kurz");

    let (_d, _dr, v, _) = vault();
    let kopf = whiteboards::anlegen_frei(&v, "Frei", None, um()).unwrap();
    plan_frei(&v, &kopf.id, &text, um()).unwrap();
}

/// 3022: the limit counts characters, a formula is never cut open, a text without any gap still
/// fits, and structure stays checked.
#[test]
fn cutting_a_plan_line_keeps_formulas_whole() {
    let max = crate::bretter::MAX_TITEL;
    let genau = "ä".repeat(max);
    assert_eq!(auf_zeile(&genau), genau);
    assert_eq!(auf_zeile(&"ä".repeat(max + 1)).chars().count(), max);
    // The gaps inside the formula are no place to cut.
    let vor = "Wort ".repeat(36);
    assert_eq!(
        auf_zeile(&format!("{vor}$a + b + c + d + e + f + g$ und weiter")),
        format!("{vor}…")
    );
    let nur_formel = auf_zeile(&format!("${}$", "a + ".repeat(80)));
    assert!(!nur_formel.contains('$') && nur_formel.chars().count() <= max);

    assert!(plan_aus("Titel: Gauß\n1. Fluss\n   -").is_err());
    assert!(plan_aus("Titel: Gauß\n1.").is_err());
}

/// LZ1: preparing instructs one tile per tool call and keeping each tile small, so a turn does not
/// hit `max_tokens`.
#[test]
fn preparing_order_asks_for_one_small_tile_per_call() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: "Gauß".into(),
        stil: stil(),
    };
    let vorb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(vorb.auftrag.contains("eine Kachel"), "{}", vorb.auftrag);
    assert!(vorb.auftrag.contains("klein"), "{}", vorb.auftrag);
    assert!(
        !vorb
            .auftrag
            .contains("Mehrere Aufrufe in einem Zug sind erlaubt"),
        "{}",
        vorb.auftrag
    );
}

/// LZ1, 9: preparing forbids questions back; one that still comes is no error but his question,
/// which the window asks, and the answer goes into the order of the next round.
#[test]
fn a_question_instead_of_a_plan_comes_back_as_his_question() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: "Gauß".into(),
        stil: stil(),
    };
    let vorb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(
        vorb.auftrag.contains("Frag nicht zurück"),
        "{}",
        vorb.auftrag
    );
    let e = plan_zum_wunsch(
        "Bisher steht nur die Grundlage.\nSoll ich die Lektion entlang der vier Aufgaben aufbauen?",
        &w,
    )
    .unwrap_err()
    .to_string();
    assert_eq!(
        e,
        format!("{RUECKFRAGE}Soll ich die Lektion entlang der vier Aufgaben aufbauen?")
    );
    let a = auftrag_mit_antwort("Auftrag", "Soll ich?", "ja, entlang der Aufgaben");
    assert!(
        a.starts_with("Auftrag") && a.contains("ja, entlang der Aufgaben"),
        "{a}"
    );
    let a = auftrag_mit_antwort("Auftrag", "Soll ich?", "  ");
    assert!(a.contains("Triff selbst eine sinnvolle Annahme"), "{a}");
}

/// LZ1, 6 and 8: the line of a PDF read names the range he asked for, and an empty wish reads it
/// from the start instead of nothing.
#[test]
fn preparing_reads_the_range_or_from_the_start() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let mut w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: String::new(),
        stil: stil(),
    };
    let vorb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(
        !vorb.gelesen[0].contains("keine Seite passt"),
        "{:?}",
        vorb.gelesen
    );
    assert!(vorb.gelesen[0].contains("Seiten 1"), "{:?}", vorb.gelesen);
    w.was = "Seite 13".into();
    let vorb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(vorb.gelesen[0].contains("Seite"), "{:?}", vorb.gelesen);
    assert!(vorb.auftrag.contains("[Seite 13]"), "{}", vorb.auftrag);
    assert!(!vorb.auftrag.contains("[Seite 1]"), "{}", vorb.auftrag);
}

/// Issue 1173: a step in the bar knows the tiles laid while it ran, so a click on a done step
/// shows them again; laid before the first step or in a later one, they belong elsewhere.
#[test]
fn each_step_knows_the_tiles_laid_while_it_ran() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);
    let lege = |min: i64| {
        let id = Id::new().to_string();
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "text",
            "id": id, "x": 0, "y": 0, "text": "Fluss"}});
        crate::bretter::anhaengen(&v, &brett, e.as_object().cloned().unwrap(), spaeter(min))
            .unwrap();
        id
    };
    let vorher = lege(0);
    let leer = stand(&v, &brett).unwrap().unwrap();
    assert!(leer.schritte.iter().all(|s| s.kacheln.is_empty()));
    // Step 1 is one dot with its two parts (T6k): both tiles laid while it ran belong to it.
    weiter(&v, &brett, spaeter(1)).unwrap();
    let eins = lege(2);
    let zwei = lege(4);
    weiter(&v, &brett, spaeter(5)).unwrap();
    let drei = lege(6);
    let st = stand(&v, &brett).unwrap().unwrap();
    assert_eq!(st.schritte[0].kacheln, vec![eins, zwei]);
    assert_eq!(st.schritte[1].kacheln, vec![drei]);
    assert!(st.schritte[2].kacheln.is_empty());
    assert!(st.schritte[0].teile.iter().all(|t| t.kacheln.is_empty()));
    assert!(!st.schritte.iter().any(|s| s.kacheln.contains(&vorher)));
}

/// A script of six pages with bookmarks: Kapitel 1 on page 1 with 1.1 on page 2, Kapitel 2 on
/// page 4, Kapitel 3 on page 6.
fn skript_mit_lesezeichen() -> Vec<u8> {
    use lopdf::{dictionary, Object};
    let mut doc = lopdf::Document::load_mem(&crate::testvault::pdf("Skript", 6)).unwrap();
    let seiten: Vec<_> = doc.get_pages().into_values().collect();
    let wurzel = doc.new_object_id();
    let marke = |doc: &mut lopdf::Document, titel: &str, seite: usize, eltern| {
        doc.add_object(dictionary! {
            "Title" => Object::string_literal(titel),
            "Parent" => eltern,
            "Dest" => vec![seiten[seite - 1].into(), "Fit".into()],
        })
    };
    let k1 = marke(&mut doc, "Kapitel 1 Coulomb", 1, wurzel);
    let k11 = marke(&mut doc, "1.1 Ladung", 2, k1);
    let k2 = marke(&mut doc, "Kapitel 2 Gauß", 4, wurzel);
    let k3 = marke(&mut doc, "Kapitel 3 Potential", 6, wurzel);
    let setze = |doc: &mut lopdf::Document, id, k: &str, z: lopdf::ObjectId| {
        doc.get_dictionary_mut(id).unwrap().set(k, z);
    };
    setze(&mut doc, k1, "First", k11);
    setze(&mut doc, k1, "Last", k11);
    setze(&mut doc, k1, "Next", k2);
    setze(&mut doc, k2, "Prev", k1);
    setze(&mut doc, k2, "Next", k3);
    setze(&mut doc, k3, "Prev", k2);
    doc.objects.insert(
        wurzel,
        dictionary! { "Type" => "Outlines", "First" => k1, "Last" => k3, "Count" => 4 }.into(),
    );
    doc.catalog_mut().unwrap().set("Outlines", wurzel);
    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();
    out
}

/// QE1: an outline is captured once and kept in the vault; a PDF without bookmarks gets its
/// chapters from the contents in the app's text, printed pages put onto PDF pages; a PDF of
/// another size is captured again; nothing found is not kept.
#[test]
fn an_outline_is_captured_once_and_kept_until_the_pdf_changes() {
    let (_d, dr, v, vid) = vault();
    std::fs::write(dr.path().join("T3/Skript.pdf"), skript_mit_lesezeichen()).unwrap();
    std::fs::write(
        dr.path().join("T3/Ohne.pdf"),
        crate::testvault::pdf("Ohne", 6),
    )
    .unwrap();
    dateien::einlesen(&v, vid).unwrap();
    let skript = kennung(&v, vid, "T3/Skript.pdf");
    let g = pdf_gliederung(&v, &skript).unwrap().unwrap();
    assert_eq!(
        (g.herkunft, g.quelle.as_str()),
        (GliederungHerkunft::Lesezeichen, "T3/Skript.pdf")
    );
    let datei = v.path("gliederungen").join(format!("{skript}.json"));
    let text = std::fs::read_to_string(&datei).unwrap();
    assert!(text.contains("\"herkunft\": \"lesezeichen\""), "{text}");
    // Kept: what lies in the vault is what the window gets, the PDF is not read again.
    std::fs::write(&datei, text.replace("Kapitel 2 Gauß", "Kapitel 2 Gauss")).unwrap();
    let g = pdf_gliederung(&v, &skript).unwrap().unwrap();
    assert_eq!(g.kapitel[2].titel, "Kapitel 2 Gauss");

    // No bookmarks, no text yet: nothing, and nothing kept.
    let ohne = kennung(&v, vid, "T3/Ohne.pdf");
    let g = pdf_gliederung(&v, &ohne).unwrap().unwrap();
    assert_eq!(
        (g.herkunft, g.kapitel.len()),
        (GliederungHerkunft::Keine, 0)
    );
    let ohne_datei = v.path("gliederungen").join(format!("{ohne}.json"));
    assert!(!ohne_datei.exists());
    // The app's text has a contents page; PDF page 2 is printed 1.
    let mut seiten = vec![SeitenText {
        seite: 1,
        text: "Inhalt\n1 Coulomb ....... 1\n2 Gauß ....... 3\n3 Potential ....... 5".into(),
    }];
    seiten.extend((2..=6).map(|p| SeitenText {
        seite: p,
        text: format!("Worte\n{}", p - 1),
    }));
    pdftext::ablegen(&v, "T3/Ohne.pdf", &seiten).unwrap();
    let g = pdf_gliederung(&v, &ohne).unwrap().unwrap();
    let k: Vec<_> = g
        .kapitel
        .iter()
        .map(|k| (k.titel.as_str(), k.von, k.bis))
        .collect();
    assert_eq!(
        (g.herkunft, k),
        (
            GliederungHerkunft::Inhaltsverzeichnis,
            vec![("1 Coulomb", 2, 3), ("2 Gauß", 4, 5), ("3 Potential", 6, 6)]
        )
    );
    assert!(ohne_datei.exists());

    // Another PDF under the same name: captured again, its kept outline no longer counts.
    std::fs::write(
        dr.path().join("T3/Skript.pdf"),
        crate::testvault::pdf("Skript", 2),
    )
    .unwrap();
    let g = pdf_gliederung(&v, &skript).unwrap().unwrap();
    assert_eq!((g.seiten, g.herkunft), (2, GliederungHerkunft::Keine));
}

/// #1337: the window shows the bookmarks of a PDF, each to the page before the next of its level;
/// ticked pages are all the tutor gets of it, also before the app has read the text.
#[test]
fn ticked_chapters_of_a_pdf_are_all_the_tutor_reads_of_it() {
    let (_d, dr, v, vid) = vault();
    std::fs::write(dr.path().join("T3/Skript.pdf"), skript_mit_lesezeichen()).unwrap();
    std::fs::write(
        dr.path().join("T3/Ohne.pdf"),
        crate::testvault::pdf("Ohne", 3),
    )
    .unwrap();
    dateien::einlesen(&v, vid).unwrap();
    let skript = kennung(&v, vid, "T3/Skript.pdf");

    let g = pdf_gliederung(&v, &skript).unwrap().unwrap();
    assert_eq!(g.seiten, 6);
    let k: Vec<_> = g
        .kapitel
        .iter()
        .map(|k| (k.titel.as_str(), k.ebene, k.von, k.bis))
        .collect();
    assert_eq!(
        k,
        [
            ("Kapitel 1 Coulomb", 1, 1, 3),
            ("1.1 Ladung", 2, 2, 3),
            ("Kapitel 2 Gauß", 1, 4, 5),
            ("Kapitel 3 Potential", 1, 6, 6),
        ]
    );
    // No bookmarks: only the page count, for „Seiten von … bis …“; a note has no outline.
    let ohne = pdf_gliederung(&v, &kennung(&v, vid, "T3/Ohne.pdf"))
        .unwrap()
        .unwrap();
    assert_eq!((ohne.seiten, ohne.kapitel.len()), (3, 0));
    assert!(pdf_gliederung(&v, &kennung(&v, vid, "T3/Notizen.md"))
        .unwrap()
        .is_none());

    // Fast sheet-preview path resolves the path without invoking lopdf parsing.
    let roh_pdf = dr.path().join("T3/Roh.pdf");
    std::fs::write(&roh_pdf, b"kein gueltiges pdf").unwrap();
    dateien::einlesen(&v, vid).unwrap();
    let roh_id = kennung(&v, vid, "T3/Roh.pdf");
    assert_eq!(
        pdf_quelle(&v, &roh_id).unwrap().as_deref(),
        Some("T3/Roh.pdf")
    );
    assert_eq!(
        pdf_quelle(&v, &kennung(&v, vid, "T3/Notizen.md")).unwrap(),
        None
    );
    assert_eq!(pdf_quelle(&v, "nicht-vorhanden").unwrap(), None);
    // Locked folder stays hidden from pdf_quelle just like pdf_gliederung.
    dateien::schalter_setzen(&v, vid, "T3", dateien::Schalter::Lesen, false).unwrap();
    assert_eq!(pdf_quelle(&v, &roh_id).unwrap(), None);
    dateien::schalter_setzen(&v, vid, "T3", dateien::Schalter::Lesen, true).unwrap();

    // Kapitel 2 ticked: pages 4 and 5 go along, read now with lopdf, nothing else of the file.
    let w = LektionWunsch {
        cortex: Some("T3".into()),
        quellen: vec![skript.clone()],
        was: "Seite 1".into(),
        stil: stil(),
        bereiche: vec![LektionBereich {
            datei: skript.clone(),
            von: 4,
            bis: 5,
        }],
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(vb.gelesen, ["Skript.pdf: gewählte Seiten 4–5 gelesen"]);
    assert!(vb.auftrag.contains("[Seite 4]") && vb.auftrag.contains("[Seite 5]"));
    for s in [1, 2, 3, 6] {
        assert!(!vb.auftrag.contains(&format!("[Seite {s}]")), "Seite {s}");
    }

    // A text the app has read: the range wins over the words of `was` there too.
    let elektro = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        quellen: vec![elektro.clone()],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        bereiche: vec![
            LektionBereich {
                datei: elektro.clone(),
                von: 5,
                bis: 5,
            },
            LektionBereich {
                datei: elektro,
                von: 30,
                bis: 31,
            },
        ],
        ..w
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(
        vb.gelesen,
        ["Elektrostatik.pdf: gewählte Seiten 5, 30–31 gelesen"]
    );
    // The words of page 30, not „Potential“ alone: the index of the library has that word too.
    assert!(vb.auftrag.contains("Coulombsche") && vb.auftrag.contains("Potential und Spannung"));
    assert!(!vb.auftrag.contains("Integralform"));

    // In the lesson each dot stays within the ticked pages: only 13, never 12 of the same chapter.
    let w = LektionWunsch {
        bereiche: vec![LektionBereich {
            datei: w.quellen[0].clone(),
            von: 13,
            bis: 13,
        }],
        ..w
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    for _ in 0..4 {
        weiter(&v, &b.kopf.id, um()).unwrap();
    }
    let seiten: Vec<u64> = protokoll::lesen(&v, Some(&b.kopf.id))
        .unwrap()
        .iter()
        .filter(|e| e["art"] == "wb_schritt")
        .filter_map(|e| e.get("quelle")?["seite"].as_u64())
        .collect();
    assert!(
        !seiten.is_empty() && seiten.iter().all(|s| *s == 13),
        "{seiten:?}"
    );
}

#[test]
fn preparation_reads_every_selected_page_before_planning() {
    let (_d, _dr, v, vid) = vault();
    let pfad = "T3/Skriptum/Elektrostatik.pdf";
    let datei = kennung(&v, vid, pfad);
    let seiten: Vec<_> = (1..=40)
        .map(|seite| SeitenText {
            seite,
            text: format!("Seiteninhalt {seite} {}", "Text ".repeat(600)),
        })
        .collect();
    pdftext::ablegen(&v, pfad, &seiten).unwrap();
    let w = LektionWunsch {
        cortex: None,
        quellen: vec![datei.clone()],
        was: "Wellen".into(),
        stil: stil(),
        bereiche: vec![LektionBereich {
            datei,
            von: 7,
            bis: 38,
        }],
    };

    let mut gelesen = Vec::new();
    let vb = vorbereiten(&v, &w, um(), |zeile| gelesen.push(zeile.to_string())).unwrap();
    assert_eq!(gelesen, vb.gelesen);
    assert_eq!(
        gelesen,
        ["Elektrostatik.pdf: gewählte Seiten 7–38, bis Seite 8 gelesen, den Rest liest er in 1 Stück"]
    );
    assert!(vb.auftrag.contains("Fach: T3"));
    assert!(vb.auftrag.contains("Thema: Wellen"));
    assert!(vb.auftrag.contains("PDF-Seiten 7–38"));
    // One call must not grow with the selection. What goes along stays within the budget;
    // remaining PDF pages are bundled into chunks up to ESKALATION_BEREICH_SEITEN via `pdf_seiten`.
    for seite in [7, 8] {
        assert!(vb
            .auftrag
            .contains(&format!("[Seite {seite}]\nSeiteninhalt {seite} ")));
    }
    let mitgegeben: usize = (7..=38)
        .filter(|s| vb.auftrag.contains(&format!("[Seite {s}]")))
        .map(|s| seiten[s as usize - 1].text.chars().count())
        .sum();
    assert!(mitgegeben <= MAX_KONTEXT_ZEICHEN, "{mitgegeben}");
    assert!(
        vb.auftrag
            .contains("- Stück 1: `von`: 9, `bis`: 38, `eskalation: true` (Seiten 9–38)"),
        "Stück 9–38 fehlt: {}",
        vb.auftrag
    );
    assert!(vb
        .auftrag
        .contains("`pdf_seiten` (`quelle`: `T3/Skriptum/Elektrostatik.pdf`)"));
    assert!(!vb.auftrag.contains("eins nach dem anderen"));
    for seite in [1, 6, 39, 40] {
        assert!(!vb.auftrag.contains(&format!("[Seite {seite}]")));
    }

    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    assert_eq!(b.kopf.cortex.as_deref(), Some("T3"));
}

#[test]
fn a_selected_page_without_text_between_two_readable_ones_is_named() {
    let (_d, _dr, v, vid) = vault();
    let pfad = "T3/Skriptum/Elektrostatik.pdf";
    let datei = kennung(&v, vid, pfad);
    let seiten: Vec<_> = [7, 9]
        .map(|seite| SeitenText {
            seite,
            text: format!("Seiteninhalt {seite}"),
        })
        .to_vec();
    pdftext::ablegen(&v, pfad, &seiten).unwrap();
    let w = LektionWunsch {
        cortex: None,
        quellen: vec![datei.clone()],
        was: String::new(),
        stil: stil(),
        bereiche: vec![LektionBereich {
            datei,
            von: 7,
            bis: 9,
        }],
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(
        vb.gelesen,
        ["Elektrostatik.pdf: gewählte Seiten 7–9 gelesen, ohne Text: Seite 8"]
    );
    assert!(
        vb.auftrag
            .contains("Ohne lesbaren Text (Scan oder Bild): Seite 8. Erfinde nichts dazu"),
        "{}",
        vb.auftrag
    );
}

#[test]
fn explicit_pdf_pages_without_text_do_not_start_a_lesson_about_something_else() {
    let (_d, _dr, v, vid) = vault();
    let datei = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        bereiche: vec![LektionBereich {
            datei: datei.clone(),
            von: 8,
            bis: 9,
        }],
        cortex: None,
        quellen: vec![datei],
        was: String::new(),
        stil: stil(),
    };
    let fehler = vorbereiten(&v, &w, um(), |_| {}).unwrap_err().to_string();
    assert!(fehler.contains("gewählten Seiten") && fehler.contains("Wähle andere Seiten."));
}

#[test]
fn a_ticked_chapter_is_named_even_with_written_topic() {
    let (_d, dr, v, vid) = vault();
    std::fs::write(dr.path().join("T3/Skript.pdf"), skript_mit_lesezeichen()).unwrap();
    dateien::einlesen(&v, vid).unwrap();
    let datei = kennung(&v, vid, "T3/Skript.pdf");
    let w = LektionWunsch {
        cortex: Some("Anderes Fach".into()),
        quellen: vec![datei.clone()],
        was: "Bitte die Rechnung erklären".into(),
        stil: stil(),
        bereiche: vec![LektionBereich {
            datei,
            von: 1,
            bis: 3,
        }],
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(vb.auftrag.contains("Fach: T3"));
    assert!(vb.auftrag.contains("Kapitel 1 Coulomb"));
    assert!(!vb.auftrag.contains("Kapitel 2 Gauß"));
    assert!(vb.auftrag.contains("Thema: Bitte die Rechnung erklären"));
    assert!(vb.auftrag.contains("Frag nicht zurück"));
}

#[test]
fn a_lesson_preparation_ends_with_a_plain_error_instead_of_a_question() {
    let (_d, _dr, v, _) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Kapitel 1".into(),
        stil: stil(),
    };
    let mut t = plan_der_vorbereitung(&v, "Soll ich Kapitel 1 vorbereiten?", &w, None)
        .unwrap_err()
        .to_string();
    assert!(!t.contains(RUECKFRAGE), "{t}");
    assert!(t.contains("keinen Lernweg vorbereiten"), "{t}");
    t = plan_der_vorbereitung(&v, "Ich suche erst das Fach.", &w, None)
        .unwrap_err()
        .to_string();
    assert!(t.contains("keinen Lernweg vorbereiten"), "{t}");
}

#[test]
fn a_wish_without_ranges_still_reads_as_before() {
    let w: LektionWunsch = serde_json::from_value(json!({
        "cortex": null, "quellen": [], "was": "x",
        "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}
    }))
    .unwrap();
    assert!(w.bereiche.is_empty());
}

/// Prüfer #1344: sections ticked one by one join into one range, and `abschnitt` stays within
/// `MAX_TITEL` however much is ticked or written.
#[test]
fn ticked_sections_side_by_side_join_into_one_range() {
    let d = Id::new().to_string();
    let b = |von, bis| LektionBereich {
        datei: d.clone(),
        von,
        bis,
    };
    let w = LektionWunsch {
        cortex: None,
        quellen: vec![d.clone()],
        was: "x".repeat(250),
        stil: stil(),
        bereiche: (0..30)
            .map(|i| b(100 + 7 * i, 106 + 7 * i))
            .chain([b(5, 3), b(4, 8), b(50, 50)])
            .collect(),
    };
    assert_eq!(bereiche_von(&w, &d), [(3, 8), (50, 50), (100, 309)]);
    let plan = plan_aus(PLAN).unwrap();
    let q = quellen_von(&w);
    let a = q[0].abschnitt.as_deref().unwrap();
    assert!(a.starts_with("PDF-Seiten 3–8, 50, 100–309; xxx"), "{a}");
    assert_eq!(a.chars().count(), crate::bretter::MAX_TITEL);
    assert_eq!(pruefe(&plan, &q, Some(&w.stil)), Ok(()));
    // Sixty pages ticked apart: the outer span, still one line the dots can read.
    let w = LektionWunsch {
        bereiche: (0..60).map(|i| b(1 + 2 * i, 1 + 2 * i)).collect(),
        ..w
    };
    let q = quellen_von(&w);
    let a = q[0].abschnitt.as_deref().unwrap();
    assert!(a.starts_with("PDF-Seiten 1–119; "), "{a}");
    assert_eq!(seiten::bereiche_aus(a), Some(vec![(1, 119)]));
    assert_eq!(pruefe(&plan, &q, Some(&w.stil)), Ok(()));
}

/// LE1: his answer had no outline as text (only the assumption and „Alle vier Abschnitte sind
/// bereit.“), but four sections were built: the plan comes from them, named after their tiles,
/// instead of throwing the long preparation away. Without sections the error stays.
#[test]
fn sections_built_without_a_text_plan_become_the_plan() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: vec![LektionBereich {
            datei: kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf"),
            von: 1,
            bis: 5,
        }],
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: String::new(),
        stil: stil(),
    };
    let antwort = "Annahme: Das Thema ist leer, also nehme ich das, was die gewählten Seiten 1 \
                   bis 5 hergeben: Einleitung und Aufbau der Vorlesung Analysis II. Alle vier \
                   Abschnitte sind bereit.";
    let plan = Id::new().to_string();
    assert!(plan_der_vorbereitung(&v, antwort, &w, Some(&plan)).is_err());
    let seite = r#"<div data-schritt="1" data-teil="a">A</div>"#;
    for (punkt, titel) in ["Einleitung", "Aufbau", "Ziele", "Literatur"]
        .iter()
        .enumerate()
    {
        let n = crate::tafeln::neu(
            &v,
            titel,
            crate::tafeln::Quelle::Geruest(seite),
            None,
            &[],
            um(),
        )
        .unwrap();
        let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
        let e = json!({"art": "wb_abschnitt", "plan": plan, "punkt": punkt, "tafel": tafel,
            "drehbuch": [{"satz": "Hier geht es los."}]});
        protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
    }
    let (p, hinweis) = plan_der_vorbereitung(&v, antwort, &w, Some(&plan)).unwrap();
    let titel: Vec<&str> = p.schritte.iter().map(|s| s.titel.as_str()).collect();
    assert_eq!(titel, ["Einleitung", "Aufbau", "Ziele", "Literatur"]);
    assert_eq!(p.titel, "Einleitung");
    assert!(hinweis.unwrap().contains("4 gebauten Abschnitten"));
    // A plan written as text still wins; its only note is the missing sketch (LK1, point 4).
    let (p, hinweis) = plan_der_vorbereitung(&v, PLAN, &w, Some(&plan)).unwrap();
    assert_eq!(p.titel, "Gaußsches Gesetz");
    assert!(hinweis.unwrap().contains("keine Lehrskizze"));
}

/// LK1, point 4: no sketch and an unfinished sketch each leave a line for the app log; a whole
/// one leaves none, and the lesson runs in every case.
#[test]
fn a_missing_or_unfinished_sketch_leaves_a_note_for_the_app_log() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let hinweis = |text: &str| plan_der_vorbereitung(&v, text, &w, None).unwrap().1;
    assert!(hinweis("Titel: Gauß\n1. Fluss")
        .unwrap()
        .contains("keine Lehrskizze"));
    let teil =
        hinweis("Ziel: Er rechnet das Feld.\nProbe: Eine Ebene\nTitel: Gauß\n1. Fluss").unwrap();
    assert!(teil.contains("unvollständig") && teil.contains("Start, Hürde, Bild, Beispiel"));
    assert!(!teil.contains("Probe"), "{teil}");
    assert_eq!(hinweis(SKIZZE_PLAN), None);
}

/// LE1: with „Was daraus?“ empty, the order names the topic from the source (file name and
/// ticked pages), so the tutor need not assume one.
#[test]
fn an_empty_topic_is_filled_from_the_source() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let w = LektionWunsch {
        bereiche: vec![LektionBereich {
            datei: skript.clone(),
            von: 1,
            bis: 5,
        }],
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: " ".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(
        vb.auftrag
            .contains("Thema: Elektrostatik, PDF-Seiten 1–5\n"),
        "{}",
        vb.auftrag
    );
}

/// LE1 (Nachtrag): „Kapitel 1“ typed instead of ticked reads the chapter's pages together, from
/// its heading to the next chapter's, never scattered pages with „Kapitel“ or „1“ in them; the
/// table of contents is no heading.
#[test]
fn a_typed_chapter_reads_its_pages_together() {
    let (_d, _dr, v, vid) = vault();
    let skript = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf");
    let seite = |seite, text: &str| SeitenText {
        seite,
        text: text.into(),
    };
    pdftext::ablegen(
        &v,
        "T3/Skriptum/Elektrostatik.pdf",
        &[
            seite(2, "Inhalt\n1 Grundlagen 4\n2 Wellen 9"),
            seite(3, "Vorwort: in Kapitel 1 und Abschnitt 1 steht 1 Beispiel"),
            seite(4, "1 Grundlagen\nWas eine Ladung ist"),
            seite(5, "Mehr zu Ladungen"),
            seite(9, "2 Wellen\nDie Wellengleichung, siehe Kapitel 1"),
        ],
    )
    .unwrap();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![skript],
        was: "Kapitel 1".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(
        vb.gelesen,
        ["Elektrostatik.pdf: Kapitel 1, Seiten 4–5 gelesen"]
    );
    // Not found: no scattered pages, from the start instead.
    let w = LektionWunsch {
        was: "Kapitel 7".into(),
        ..w
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(vb.gelesen, ["Elektrostatik.pdf: Seiten 2–9 von 9 gelesen"]);
}

#[test]
fn chapter_wishes_and_headings_are_told_apart() {
    assert_eq!(
        seiten::kapitel("Kap. 3, Potential"),
        Some((3, ", Potential".into()))
    );
    assert_eq!(seiten::kapitel("Chapter 12"), Some((12, String::new())));
    assert_eq!(seiten::kapitel("Gaußsches Gesetz"), None);
    for ja in [
        "Kapitel 1",
        "1 Grundlagen",
        "1. Grundlagen",
        "Chapter 1: Basics",
    ] {
        assert!(seiten::ist_kapitel(ja, 1), "{ja}");
    }
    for nein in [
        "1 Grundlagen 4",
        "1.2 Ladung",
        "1 + 1 = 2",
        "Kapitel 2",
        "In Kapitel 1",
    ] {
        assert!(!seiten::ist_kapitel(nein, 1), "{nein}");
    }
}

/// LW3: the line Gemini Live starts with names the step a lesson is at, what came before and
/// what comes after; nothing without a plan and nothing once it is done.
#[test]
fn stand_zeile_names_the_current_step_of_a_running_plan() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let kopf = whiteboards::anlegen_frei(&v, "Wellen", None, um()).unwrap();
    assert_eq!(stand_zeile(&v, &kopf.id).unwrap(), None);
    plan_frei(&v, &kopf.id, "1. Eins\n2. Zwei\n3. Drei", um()).unwrap();
    let z = stand_zeile(&v, &kopf.id).unwrap().unwrap();
    assert!(z.contains("noch nicht begonnen, 3 Schritte"), "{z}");
    weiter(&v, &kopf.id, um()).unwrap();
    weiter(&v, &kopf.id, um()).unwrap();
    let z = stand_zeile(&v, &kopf.id).unwrap().unwrap();
    assert!(z.contains("jetzt Schritt 2 von 3: „Zwei“"), "{z}");
    assert!(z.contains("Schon erklärt: „Eins“. Danach: „Drei“."), "{z}");
    for _ in 0..2 {
        weiter(&v, &kopf.id, um()).unwrap();
    }
    assert_eq!(stand_zeile(&v, &kopf.id).unwrap(), None);
}

const SKIZZE_PLAN: &str = "Ziel: Er berechnet das Feld einer Linienladung mit dem Satz von Gauß.\n\
    **Start:** Fluss einer Punktladung\n\
    - Hürde: Er denkt, der Deckel des Zylinders trägt zum Fluss bei.\n\
    Huerde: wird von Hürde überschrieben? nein, zweite Zeile\n\
    Bild: Zylinder um die Linie, Feldlinien nur durch den Mantel\n\
    Beispiel: Linienladung | Ladung auf einer Ebene\n\
    Probe: Das Feld einer Ebene allein berechnen\n\
    Titel: Gaußsches Gesetz\n\
    1. [bild] Zylinder um die Linie\n   - Mantel und Deckel\n\
    2. Das Gesetz\n\
    3. [Beispiel] Linienladung\n\
    4. [tanz] Noch ein Schritt\n\
    Beispiel: spätere Zeile bleibt Text";

/// LK1: the six lines before the plan are read, each cut to 160 characters; a role stands in
/// square brackets before the title and never stays in it; a bracket that is no role does.
#[test]
fn the_lesson_sketch_and_the_roles_are_read_from_the_plan() {
    let plan = plan_aus(SKIZZE_PLAN).unwrap();
    let k = plan.skizze.clone().unwrap();
    assert_eq!(
        k.ziel,
        "Er berechnet das Feld einer Linienladung mit dem Satz von Gauß."
    );
    assert_eq!(k.start.as_deref(), Some("Fluss einer Punktladung"));
    // The later line wins, the same key; "Huerde" without the umlaut is read too.
    assert_eq!(
        k.huerde.as_deref(),
        Some("wird von Hürde überschrieben? nein, zweite Zeile")
    );
    assert_eq!(
        k.bild.as_deref(),
        Some("Zylinder um die Linie, Feldlinien nur durch den Mantel")
    );
    assert_eq!(
        k.beispiel.as_deref(),
        Some("Linienladung | Ladung auf einer Ebene")
    );
    assert_eq!(
        k.probe.as_deref(),
        Some("Das Feld einer Ebene allein berechnen")
    );
    assert_eq!(k.rollen, ["bild", "", "beispiel", ""]);
    let titel: Vec<&str> = plan.schritte.iter().map(|s| s.titel.as_str()).collect();
    assert_eq!(
        titel,
        [
            "Zylinder um die Linie",
            "Das Gesetz",
            "Linienladung",
            "[tanz] Noch ein Schritt"
        ]
    );
    // After the first step a line like this is prose, not a sketch line.
    assert_eq!(plan.schritte.len(), 4);

    let lang = format!("Ziel: {}\nTitel: T\n1. a", "x".repeat(400));
    assert_eq!(
        plan_aus(&lang)
            .unwrap()
            .skizze
            .unwrap()
            .ziel
            .chars()
            .count(),
        MAX_SKIZZE_ZEILE
    );
}

/// LK1: no sketch, or one without a goal, is no error: the plan reads as before.
#[test]
fn a_plan_without_a_sketch_reads_as_before() {
    let plan = plan_aus(PLAN).unwrap();
    assert!(plan.skizze.is_none());
    assert_eq!(plan.schritte.len(), 3);
    let nur_start = plan_aus("Start: etwas\nTitel: T\n1. a\n2. b").unwrap();
    assert!(nur_start.skizze.is_none());
    // Roles alone make no sketch, and the titles stay clean.
    let rollen = plan_aus("Titel: T\n1. [bild] a\n2. b").unwrap();
    assert!(rollen.skizze.is_none());
    assert_eq!(rollen.schritte[0].titel, "a");
    // An older plan as JSON has no `skizze`, and one without it is written without it.
    let alt: LektionPlan =
        serde_json::from_value(json!({"titel": "T", "schritte": [{"titel": "a"}]})).unwrap();
    assert!(alt.skizze.is_none());
    assert!(serde_json::to_value(&alt).unwrap().get("skizze").is_none());
}

/// LK1: Go writes the sketch as `wb_skizze` on the new board, with the roles of the steps.
#[test]
fn go_logs_the_sketch_of_the_plan() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(SKIZZE_PLAN).unwrap(), um()).unwrap();
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    let e = log.iter().find(|e| e["art"] == "wb_skizze").unwrap();
    assert_eq!(e["plan"], b.plan.as_str());
    assert_eq!(
        e["ziel"],
        "Er berechnet das Feld einer Linienladung mit dem Satz von Gauß."
    );
    assert_eq!(e["rollen"], json!(["bild", "", "beispiel", ""]));
    assert_eq!(e["probe"], "Das Feld einer Ebene allein berechnen");
    // Without a sketch nothing is written.
    let (_d2, _dr2, v2, vid2) = vault();
    let w2 = LektionWunsch {
        quellen: vec![kennung(&v2, vid2, "T3/Skriptum/Elektrostatik.pdf")],
        ..w
    };
    let b2 = beginne(&v2, &w2, &plan_aus(PLAN).unwrap(), um()).unwrap();
    assert!(protokoll::lesen(&v2, Some(&b2.kopf.id))
        .unwrap()
        .iter()
        .all(|e| e["art"] != "wb_skizze"));
    // ...but the app log says so, also in a release build; with a sketch it stays quiet.
    let zeilen = crate::applog::letzte(&v2, 10);
    assert!(
        zeilen
            .iter()
            .any(|z| z.contains("Lektion: Lehrskizze fehlt im Plan")),
        "{zeilen:?}"
    );
    assert!(crate::applog::letzte(&v, 10)
        .iter()
        .all(|z| !z.contains("Lehrskizze")));
}

/// LK1: the order asks for the six lines before the plan; `genau` keeps the big steps in the
/// order of the script, the other two may move them.
#[test]
fn the_order_asks_for_the_sketch_and_the_arc_by_closeness() {
    let (_d, _dr, v, vid) = vault();
    let mut w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let genau = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    for kopf in ["Ziel:", "Start:", "Hürde:", "Bild:", "Beispiel:", "Probe:"] {
        assert!(genau.contains(kopf), "{kopf}");
    }
    assert!(genau.find("Ziel:").unwrap() < genau.find("Titel:").unwrap());
    // LK3: the goal as an infinitive, the app puts „Am Ende kannst du:“ before it.
    assert!(genau.contains("als Infinitiv") && genau.contains("„Am Ende kannst du:“"));
    assert!(genau.contains("1. [<Rolle>] <Schritt>"));
    assert!(genau.contains("bleiben in der Reihenfolge des Skriptums"));
    assert!(!genau.contains("Plane die Schritte, wie sie im Skriptum stehen"));
    assert!(genau.contains("die Hürde ist eine der falschen Antworten"));
    w.stil.naehe = Naehe::Darueber;
    let frei = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(
        frei.contains("auch die großen Schritte umstellen")
            && !frei.contains("bleiben in der Reihenfolge")
    );
}

/// LK2: with a sketch the order of each step carries goal, role and hurdle, the example is shown
/// whole, the lesson stops only where he acts, and the test comes before the summary.
#[test]
fn with_a_sketch_each_step_gets_its_role_and_the_end_asks_the_probe() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(SKIZZE_PLAN).unwrap(), um()).unwrap();
    let a1 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(
        a1.contains("Sag in einem Satz, was er am Ende kann und womit ihr anfangt."),
        "{a1}"
    );
    assert!(
        a1.contains("Ziel der Lektion: Er berechnet das Feld"),
        "{a1}"
    );
    assert!(a1.contains("Rolle dieses Schritts: bild"), "{a1}");
    assert!(a1.contains("Hürde: "), "{a1}");
    assert!(a1.contains("Bild: Zylinder um die Linie"), "{a1}");
    assert!(!a1.contains("Weiter drückt er"), "{a1}");
    let a2 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(!a2.contains("Rolle dieses Schritts"), "{a2}");
    let a3 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a3.contains("Führ das Beispiel der Skizze ganz vor"), "{a3}");
    assert!(a3.contains("Beispiel | Variante: Linienladung"), "{a3}");
    let mut letzte = weiter(&v, &b.kopf.id, um()).unwrap();
    // Further parts of the last step may come first; the end is the order after the last one.
    while !letzte.contains("letzte Schritt") {
        letzte = weiter(&v, &b.kopf.id, um()).unwrap();
    }
    assert!(
        letzte.contains("Das Feld einer Ebene allein berechnen"),
        "{letzte}"
    );
    assert!(
        letzte.find("Probe").unwrap() < letzte.find("`abschluss_festhalten`").unwrap(),
        "{letzte}"
    );

    // Without a sketch everything stays as it was.
    let (_d2, _dr2, v2, vid2) = vault();
    let w2 = LektionWunsch {
        quellen: vec![kennung(&v2, vid2, "T3/Skriptum/Elektrostatik.pdf")],
        ..w
    };
    let b2 = beginne(&v2, &w2, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let o = weiter(&v2, &b2.kopf.id, um()).unwrap();
    assert!(o.contains("Sag in einem Satz, wie es heißt"), "{o}");
    assert!(o.contains("Weiter drückt er"), "{o}");
    assert!(!o.contains("Ziel der Lektion"), "{o}");
}

/// LK4: the order to prepare carries how he learns (the profile without the short memory's parts)
/// and, without one clear topic, still asks for `lernstand`.
#[test]
fn preparing_carries_the_learning_profile() {
    let (_d, _dr, v, vid) = vault();
    std::fs::create_dir_all(v.root().join("profil")).unwrap();
    std::fs::write(
        v.root().join(crate::gefuehrt::PROFIL),
        format!(
            "---\nid: {}\ntyp: profil\nschema: 1\ntitel: Lernprofil\n---\n## Einstieg\n- erst ein Bild\n## Gespräch\n- kurz\n",
            Id::new()
        ),
    )
    .unwrap();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Notizen.md")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let a = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(
        a.contains("<daten art=\"lernprofil\">\n## Einstieg\n- erst ein Bild"),
        "{a}"
    );
    assert!(!a.contains("- kurz"), "{a}");
    assert!(a.contains("Suche kein Fach nach Namen."), "{a}");
}

/// CX1: the lesson preparation order carries Cortex onboarding (exam style, prior knowledge,
/// linked Cortices) and persistent learning rules of that Cortex.
#[test]
fn preparing_carries_cortex_onboarding_and_learning_rules() {
    let (_d, _dr, v, vid) = vault();
    v.set_device("pc").unwrap();
    let angaben = crate::cortex::Angaben {
        pruefungsstil: Some("Rechnungen + Verständnisfragen".into()),
        vorwissen: Some("Vektoranalysis sitzt".into()),
        verknuepft: vec!["Mathe2".into()],
        ..Default::default()
    };
    crate::cortex::einrichten(&v, vid, "T3", angaben).unwrap();
    crate::lehrhinweise::regel_speichern(
        &v,
        "T3",
        "Erklär mir erst die Symbole.",
        Some("chat"),
        um(),
    )
    .unwrap();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Notizen.md")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let a = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(
        a.contains("Prüfungsstil: Rechnungen + Verständnisfragen."),
        "{a}"
    );
    assert!(a.contains("Vorwissen: Vektoranalysis sitzt."), "{a}");
    assert!(a.contains("Verknüpfte Cortices: Mathe2."), "{a}");
    assert!(a.contains("Erklär mir erst die Symbole."), "{a}");
}

/// CX2: `cortex::fuer_tutor` flows into every lesson preparation with main script, examiner, form,
/// aids, depth, and past exams weighted same examiner before another.
#[test]
fn preparing_carries_full_cortex_exam_details_and_weighted_past_exams() {
    let (_d, dr, v, vid) = vault();
    v.set_device("pc").unwrap();
    let alt_dir = dr.path().join("T3/Altpruefungen");
    std::fs::create_dir_all(&alt_dir).unwrap();
    std::fs::write(alt_dir.join("2025_Prof_Anderer.pdf"), b"%PDF").unwrap();
    std::fs::write(alt_dir.join("2024_Prof_Weber.pdf"), b"%PDF").unwrap();
    crate::dateien::einlesen(&v, vid).unwrap();

    let haupt: Id = kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")
        .parse()
        .unwrap();
    let alt_anders: Id = kennung(&v, vid, "T3/Altpruefungen/2025_Prof_Anderer.pdf")
        .parse()
        .unwrap();
    let alt_gleich: Id = kennung(&v, vid, "T3/Altpruefungen/2024_Prof_Weber.pdf")
        .parse()
        .unwrap();

    let angaben = crate::cortex::Angaben {
        art: "fach".into(),
        hauptskriptum: Some(haupt),
        pruefer: Some("Prof. Weber".into()),
        form: Some("muendlich".into()),
        hilfsmittel: vec!["taschenrechner".into(), "formelsammlung".into()],
        tiefe: Some("herleiten".into()),
        mathe_kontext: Some(crate::cortex::MatheKontext::natuerlich_hbar_c()),
        altpruefungen: vec![
            crate::cortex::Altpruefung {
                datei: alt_anders,
                jahr: Some(2025),
                von: "anders".into(),
                pruefer: Some("Anderer".into()),
                aufgaben: Vec::new(),
                anmerkung: None,
            },
            crate::cortex::Altpruefung {
                datei: alt_gleich,
                jahr: Some(2024),
                von: "gleich".into(),
                pruefer: Some("Weber".into()),
                aufgaben: vec!["1".into(), "3".into()],
                anmerkung: Some("Typische Herleitung".into()),
            },
        ],
        ..Default::default()
    };
    crate::cortex::einrichten(&v, vid, "T3", angaben).unwrap();

    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Notizen.md")],
        was: "Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let a = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(
        a.contains("Hauptskriptum: Elektrostatik.pdf. Schreibweise und Formeln danach richten."),
        "{a}"
    );
    assert!(a.contains("ħ = c = 1"), "{a}");
    assert!(a.contains("Prüfer: Prof. Weber."), "{a}");
    assert!(a.contains("Die Prüfung ist mündlich."), "{a}");
    assert!(a.contains("Taschenrechner erlaubt"), "{a}");
    assert!(a.contains("Formelsammlung oder Cheat Sheet erlaubt"), "{a}");
    assert!(a.contains("Er muss es verstehen und herleiten."), "{a}");
    let pos_gleich = a
        .find("2024_Prof_Weber.pdf (2024, gleicher Prof)")
        .expect("same-examiner past exam missing");
    let pos_anders = a
        .find("2025_Prof_Anderer.pdf (2025, anderer Prof)")
        .expect("other-examiner past exam missing");
    assert!(
        pos_gleich < pos_anders,
        "same examiner must be listed before other examiner:\n{a}"
    );
}

/// LK2: the roles `selbst` and `probe` hand the step to him: the Variante or the probe as a task,
/// nothing explained ahead, and the block stops there.
#[test]
fn the_roles_selbst_and_probe_hand_the_step_to_him() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let text = "Ziel: Er berechnet das Feld einer Linienladung.\n\
        Beispiel: Linienladung | Ladung auf einer Ebene\n\
        Probe: Das Feld einer Ebene allein berechnen\n\
        Titel: Gauß\n\
        1. [beispiel] Vorgeführt\n\
        2. [selbst] Er rechnet\n\
        3. [probe] Zum Schluss";
    let b = beginne(&v, &w, &plan_aus(text).unwrap(), um()).unwrap();
    let a1 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a1.contains("Führ das Beispiel der Skizze ganz vor"), "{a1}");
    assert!(a1.contains("dann geht es von selbst weiter"), "{a1}");
    assert!(!a1.contains("halte an"), "{a1}");
    let a2 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a2.contains("Rolle dieses Schritts: selbst"), "{a2}");
    assert!(
        a2.contains("Er ist dran: stell die Variante des Beispiels als Aufgabe"),
        "{a2}"
    );
    assert!(a2.contains("erkläre nichts vorweg"), "{a2}");
    assert!(a2.contains("Variante: Linienladung"), "{a2}");
    assert!(a2.contains("halte an und warte auf ihn"), "{a2}");
    let a3 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a3.contains("Rolle dieses Schritts: probe"), "{a3}");
    assert!(
        a3.contains("Stell die Probe der Skizze als Aufgabe"),
        "{a3}"
    );
    assert!(a3.contains("halte an und warte auf ihn"), "{a3}");
}

/// LK3: how he did the probe of the sketch is computed from the log: right at the first try
/// `allein`, right later `mit_hilfe`, never right `offen`; none before it was asked, none without
/// a sketch; the close names it and `PlanStand` carries it.
#[test]
fn the_goal_is_computed_from_the_probe_in_the_log() {
    let plan_text = "Ziel: Er berechnet das Feld einer Linienladung.\n\
        Probe: Das Feld einer Ebene allein berechnen\n\
        Titel: Gauß\n1. Fluss";
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let lauf = |plan_text: &str, frage: Option<(&str, &[u64])>| {
        let (_d, _dr, v, _vid) = vault();
        let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
        let brett = b.kopf.id.clone();
        weiter(&v, &brett, um()).unwrap();
        let schreib =
            |e: Value| protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
        if let Some((form, antworten)) = frage {
            let id = Id::new().to_string();
            if form == "probe" {
                schreib(
                    json!({"art": "wb_frage", "brett": brett, "frage": id, "text": "Ebene?",
                    "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [1],
                    "form": "probe", "plan": b.plan}),
                );
                for g in antworten {
                    schreib(
                        json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": id,
                        "gewaehlt": g}),
                    );
                }
            } else {
                schreib(json!({"art": "wb_frage_offen", "brett": brett, "frage": id,
                    "form": "feynman", "text": "Ebene?", "probe": true, "plan": b.plan}));
                for u in antworten {
                    let urteil = ["allein", "nachfrage", "korrigiert"][*u as usize];
                    schreib(
                        json!({"art": "wb_frage_bewertet", "brett": brett, "frage": id,
                        "urteil": urteil}),
                    );
                }
            }
        }
        let ziel = ziel_stand(&v, &brett).unwrap();
        let stand = stand(&v, &brett).unwrap().unwrap();
        let ende = weiter(&v, &brett, um()).unwrap();
        (ziel, stand, ende)
    };
    let (z, st, ende) = lauf(plan_text, Some(("probe", &[1])));
    assert_eq!(z, Some("allein"));
    assert_eq!(
        st.ziel.as_deref(),
        Some("Er berechnet das Feld einer Linienladung.")
    );
    assert_eq!(st.ziel_stand.as_deref(), Some("allein"));
    assert!(
        ende.contains("Ziel der Lektion „Er berechnet das Feld einer Linienladung.“: erreicht"),
        "{ende}"
    );
    assert_eq!(
        lauf(plan_text, Some(("probe", &[0, 1]))).0,
        Some("mit_hilfe")
    );
    assert_eq!(lauf(plan_text, Some(("probe", &[0]))).0, Some("offen"));
    // An open probe goes by its judgements.
    assert_eq!(lauf(plan_text, Some(("offen", &[0]))).0, Some("allein"));
    assert_eq!(
        lauf(plan_text, Some(("offen", &[1, 0]))).0,
        Some("mit_hilfe")
    );
    assert_eq!(lauf(plan_text, Some(("offen", &[2]))).0, Some("offen"));
    // Not asked yet: no state, and the close does not name one.
    let (z, st, ende) = lauf(plan_text, None);
    assert_eq!((z, st.ziel_stand.as_deref()), (None, None));
    assert_eq!(
        st.ziel.as_deref(),
        Some("Er berechnet das Feld einer Linienladung.")
    );
    assert!(!ende.contains("Ziel der Lektion „"), "{ende}");
    // No sketch: unchanged, nothing even if a question said `probe`.
    let (z, st, ende) = lauf("Titel: Gauß\n1. Fluss", Some(("probe", &[1])));
    assert_eq!((z, st.ziel, st.ziel_stand), (None, None, None));
    assert!(!ende.contains("Ziel der Lektion „"), "{ende}");
}

/// KW9b: the tile a probe question points to is found for the close (`wb_abschluss.kachel`): from
/// `nachsehen.kachel` of a probe question, from `kachel` of an open one; none for another form
/// of question, and none without a sketch.
#[test]
fn the_probe_names_the_tile_it_was_about() {
    let plan_text = "Ziel: Er berechnet das Feld einer Linienladung.\n\
        Probe: Das Feld einer Ebene allein berechnen\n\
        Titel: Gauß\n1. Fluss";
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let (_d, _dr, v, _vid) = vault();
    let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    assert_eq!(probe_kachel(&v, &brett).unwrap(), None);
    // Raw lines: this is about reading the log, not about what the core lets a tutor write.
    let roh = |e: Value| {
        crate::log::append(
            &v.path(protokoll::ORDNER),
            "test",
            e.as_object().cloned().unwrap(),
        )
        .unwrap();
    };
    roh(
        json!({"art": "wb_frage", "brett": brett, "frage": "f1", "form": "kontrollfrage",
        "plan": b.plan, "nachsehen": {"kachel": "K-FALSCH"}}),
    );
    assert_eq!(probe_kachel(&v, &brett).unwrap(), None);
    roh(
        json!({"art": "wb_frage", "brett": brett, "frage": "f2", "form": "probe",
        "plan": b.plan, "nachsehen": {"kachel": "K-PROBE"}}),
    );
    assert_eq!(
        probe_kachel(&v, &brett).unwrap().as_deref(),
        Some("K-PROBE")
    );
    roh(
        json!({"art": "wb_frage_offen", "brett": brett, "frage": "f3", "form": "feynman",
        "probe": true, "plan": b.plan, "kachel": "K-OFFEN"}),
    );
    assert_eq!(
        probe_kachel(&v, &brett).unwrap().as_deref(),
        Some("K-OFFEN")
    );
    // No sketch, no probe.
    let (_d2, _dr2, v2, _) = vault();
    let b2 = beginne(&v2, &w, &plan_aus("Titel: Gauß\n1. Fluss").unwrap(), um()).unwrap();
    assert_eq!(probe_kachel(&v2, &b2.kopf.id).unwrap(), None);
}

/// KW1: each step of a lesson is a big tile on the way: its number, its main tile (the
/// Erklärkachel laid while it ran, else the first tile of its first block), its state from the
/// log in all four forms, and its place in one column with room kept for the steps to come.
#[test]
fn the_way_of_a_lesson_names_main_tile_state_and_place_of_each_step() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);
    let lege = |min: i64, el: Value| {
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el});
        crate::bretter::anhaengen(&v, &brett, e.as_object().cloned().unwrap(), spaeter(min))
            .unwrap();
    };
    let block = |min: i64, kachel: &str| {
        let e = json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
            "kacheln": [kachel], "schritte": [{"kachel": kachel, "satz": "Los."}]});
        protokoll::schreibe(&v, e.as_object().cloned().unwrap(), spaeter(min)).unwrap();
    };
    let weg = |i: usize| {
        stand(&v, &brett).unwrap().unwrap().schritte[i]
            .weg
            .clone()
            .unwrap()
    };
    let zustaende = || -> Vec<WegZustand> {
        let st = stand(&v, &brett).unwrap().unwrap();
        st.schritte
            .iter()
            .map(|s| s.weg.as_ref().unwrap().zustand)
            .collect()
    };
    use WegZustand::*;
    let (notiz, erklaer, gesetz, nachtrag) = (
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
    );

    // Before the first „Weiter“: three steps to come, planned in the 2D Matrix-Raster (no main
    // tile lies yet); once a legacy non-matrix tile is laid below, the column layout takes over.
    assert_eq!(zustaende(), [Kommt, Kommt, Kommt]);
    assert_eq!((weg(0).nummer.as_str(), weg(2).nummer.as_str()), ("1", "3"));
    assert_eq!(weg(0).hauptkachel, None);
    assert_eq!(weg(0).platz, [3.0, 3.0, 116.0, 44.0]);
    assert_eq!(weg(2).platz, [3.0, 51.0, 116.0, 92.0]);
    assert!(weg(0).nebenkacheln.is_empty());

    // Step 1 is a prepared section: a note first, then its Erklärkachel, which is the main tile.
    weiter(&v, &brett, spaeter(1)).unwrap();
    lege(
        2,
        json!({"art": "text", "id": notiz, "x": 0, "y": 0, "text": "Fluss"}),
    );
    let n = crate::tafeln::neu(
        &v,
        "Fluss",
        crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
        None,
        &[],
        um(),
    )
    .unwrap();
    let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
    lege(
        3,
        json!({"art": "tafel", "id": erklaer, "ziel": tafel, "x": 10, "y": 5,
        "b": 96, "h": 54}),
    );
    assert_eq!(zustaende(), [Aktuell, Kommt, Kommt]);
    assert_eq!(weg(0).hauptkachel.as_deref(), Some(erklaer.as_str()));
    assert_eq!(weg(0).platz, [10.0, 5.0, 96.0, 54.0]);
    assert_eq!(weg(1).platz, [10.0, 63.0, 96.0, 54.0]);

    // Step 2 has no section: the first tile of its first block is the main tile.
    weiter(&v, &brett, spaeter(5)).unwrap();
    let rechnung = |id: &str, y: i32| {
        json!({"art": "rechnung", "id": id, "x": 10, "y": y,
            "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]})
    };
    lege(6, rechnung(&gesetz, 70));
    block(6, &gesetz);
    lege(7, rechnung(&nachtrag, 90));
    block(7, &nachtrag);
    assert_eq!(zustaende(), [Fertig, Aktuell, Kommt]);
    assert_eq!(weg(1).hauptkachel.as_deref(), Some(gesetz.as_str()));
    assert_eq!(weg(1).platz[1], 70.0);
    let unter = weg(1).platz[1] + weg(1).platz[3] + 4.0;
    assert_eq!(weg(2).platz, [10.0, unter, 96.0, 54.0]);

    // On to step 3, then „Von hier weiter“ at step 1: 2 and 3 were there already.
    weiter(&v, &brett, spaeter(8)).unwrap();
    assert_eq!(zustaende(), [Fertig, Fertig, Aktuell]);
    let skript = Id::new().to_string();
    let zurueck = json!({"art": "wb_schritt", "brett": brett, "plan": b.plan, "schritt": 0,
        "quelle": {"datei": skript, "seite": 41}});
    protokoll::schreibe(&v, zurueck.as_object().cloned().unwrap(), spaeter(9)).unwrap();
    assert_eq!(zustaende(), [Aktuell, WarDran, WarDran]);
    // KW2: the place in the script of a step goes with it, for the line on its tile.
    let q = weg(0).quelle.unwrap();
    assert_eq!((q.datei, q.seite), (Some(skript), Some(41)));
    assert!(weg(1).quelle.is_none());
    // The main tiles stay what they were; nothing of the way is written.
    assert_eq!(weg(0).hauptkachel.as_deref(), Some(erklaer.as_str()));
    assert_eq!(weg(1).hauptkachel.as_deref(), Some(gesetz.as_str()));
    // The bar keeps its own dots as before.
    let st = stand(&v, &brett).unwrap().unwrap();
    assert_eq!(st.schritte[1].stand, TutorPlanStand::Kommend);
    assert!(st.schritte[0].teile.iter().all(|t| t.weg.is_none()));
}

/// KW2: the room the way keeps for steps to come is taken for every tile the core places, so
/// nothing else lands where a main tile will stand.
#[test]
fn the_room_for_steps_to_come_is_kept_free_when_the_core_places_a_tile() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let frei = freigehalten(&v, &b.kopf.id).unwrap();
    assert_eq!(frei.len(), 3);
    let mut el =
        json!({"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "text": "Fluss"});
    let st = crate::bretter::lesen(&v, &b.kopf.id).unwrap();
    let mut liegt = crate::bretter::platz::liegt(&st, &Default::default());
    liegt.extend(frei.clone());
    crate::bretter::platz::lege(liegt, vec![el.as_object_mut().unwrap()]).unwrap();
    let (x, y) = (el["x"].as_f64().unwrap(), el["y"].as_f64().unwrap());
    for f in &frei {
        let [fx, fy, fb, fh] = f.kiste;
        let drin = x >= fx && x < fx + fb && y >= fy && y < fy + fh;
        assert!(
            !drin,
            "a tile at ({x}, {y}) lies in the room kept at {:?}",
            f.kiste
        );
    }
    // Once the plan ended, no room is kept.
    let ende = json!({"art": "wb_plan_ende", "brett": b.kopf.id, "plan": b.plan});
    protokoll::schreibe(&v, ende.as_object().cloned().unwrap(), um()).unwrap();
    assert!(freigehalten(&v, &b.kopf.id).unwrap().is_empty());
}

/// LK5: a step put between two steps takes the next number („1+1“) and the room below the step it
/// follows, the tiles below it move down once, and the steps of the plan, their numbers, the place
/// the lesson is at and the main tiles all stay as they were.
#[test]
fn zwischen_moves_tiles_atomically_and_requires_an_explicit_drawing() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);
    let rechnung = |id: &str, y: i32| {
        json!({"art": "rechnung", "id": id, "x": 10, "y": y,
            "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]})
    };
    let lege = |min: i64, el: Value, einschub: Option<&str>| {
        let id = el["id"].as_str().unwrap().to_string();
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el, "einschub": einschub});
        crate::bretter::anhaengen(&v, &brett, e.as_object().cloned().unwrap(), spaeter(min))
            .unwrap();
        let e = json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
            "kacheln": [id], "schritte": [{"kachel": id, "satz": "Los."}]});
        protokoll::schreibe(&v, e.as_object().cloned().unwrap(), spaeter(min)).unwrap();
    };
    let st = || stand(&v, &brett).unwrap().unwrap();
    let hoehe = |id: &str| {
        let s = crate::bretter::lesen(&v, &brett).unwrap();
        let l = s
            .elemente
            .iter()
            .find(|l| l.element["id"] == id)
            .unwrap()
            .element
            .clone();
        l["y"].as_f64().unwrap()
    };
    let (a, bb, z) = (
        Id::new().to_string(),
        Id::new().to_string(),
        Id::new().to_string(),
    );
    weiter(&v, &brett, spaeter(1)).unwrap();
    lege(2, rechnung(&a, 5), None);
    weiter(&v, &brett, spaeter(4)).unwrap();
    lege(5, rechnung(&bb, 63), None);

    let s_a_hoehe = st().schritte[0].weg.as_ref().unwrap().platz[3];
    // Nothing to put in: a step that does not exist, a title that is empty.
    assert!(einfuegen(&v, &brett, 0, None, "Zwischenrechnung", spaeter(6)).is_err());
    assert!(einfuegen(&v, &brett, 4, None, "Zwischenrechnung", spaeter(6)).is_err());
    assert!(einfuegen(&v, &brett, 1, None, "  ", spaeter(6)).is_err());
    assert!(st().zwischen.is_empty());

    let anzahl_vorher = st().zwischen.len();
    let fehlt = Id::new().to_string();
    let ungueltig = json!({"art": "brett_einschub", "wer": "tutor", "plan": b.plan,
        "id": Id::new().to_string(), "nach": 1, "titel": "Fehlversuch", "kacheln": [bb, fehlt]});
    assert!(crate::bretter::anhaengen(
        &v,
        &brett,
        ungueltig.as_object().unwrap().clone(),
        spaeter(7)
    )
    .is_err());
    assert_eq!(st().zwischen.len(), anzahl_vorher);
    assert_eq!(hoehe(&bb), 63.0);

    let neu = einfuegen(&v, &brett, 1, None, "  Zwischenrechnung ", spaeter(7)).unwrap();
    assert_eq!((neu.nach, neu.titel.as_str()), (1, "Zwischenrechnung"));
    assert_eq!(neu.weg.nummer, "1+1");
    assert_eq!(neu.weg.hauptkachel, None);
    assert_eq!(neu.weg.zustand, WegZustand::Kommt);
    // Right below tile 1; tile 2 lay in its room and moved down by the room of a tile.
    let ha = s_a_hoehe;
    assert_eq!(neu.weg.platz, [10.0, 5.0 + ha + 4.0, 96.0, 54.0]);
    assert_eq!(hoehe(&a), 5.0);
    assert_eq!(hoehe(&bb), 127.0);

    // The plan is as it was: numbers, main tiles, where it is, and the next Weiter.
    let s = st();
    let nummern: Vec<&str> = s
        .schritte
        .iter()
        .map(|p| p.weg.as_ref().unwrap().nummer.as_str())
        .collect();
    assert_eq!(nummern, ["1", "2", "3"]);
    assert_eq!(
        s.schritte[0].weg.as_ref().unwrap().hauptkachel.as_deref(),
        Some(a.as_str())
    );
    assert_eq!(
        s.schritte[1].weg.as_ref().unwrap().hauptkachel.as_deref(),
        Some(bb.as_str())
    );
    assert_eq!(s.schritte[1].weg.as_ref().unwrap().platz[1], 127.0);
    assert_eq!(s.schritte[2].stand, TutorPlanStand::Kommend);
    // The room of the step is kept like that of a step to come, and one waits for its tile.
    assert_eq!(freigehalten(&v, &brett).unwrap().len(), 2);
    assert!(einfuegen(&v, &brett, 2, None, "Noch einer", spaeter(8)).is_err());

    // Its tile: the tutor draws it right after; it is not a tile of the step that ran then.
    let normal = Id::new().to_string();
    lege(8, rechnung(&normal, 260), None);
    assert!(st().zwischen[0].weg.hauptkachel.is_none());
    lege(9, rechnung(&z, 63), neu.id.as_deref());
    let s = st();
    assert_eq!(s.zwischen.len(), 1);
    assert_eq!(s.zwischen[0].weg.hauptkachel.as_deref(), Some(z.as_str()));
    assert_eq!(s.zwischen[0].weg.zustand, WegZustand::Fertig);
    assert_eq!(
        s.schritte[1].weg.as_ref().unwrap().hauptkachel.as_deref(),
        Some(bb.as_str())
    );
    assert_eq!(freigehalten(&v, &brett).unwrap().len(), 1);

    // A second one after the same step is „1+2“; Weiter goes on after step 2, as before.
    let zwei = einfuegen(&v, &brett, 1, None, "Und noch einer", spaeter(10)).unwrap();
    assert_eq!(zwei.weg.nummer, "1+2");
    let hz = st().zwischen[0].weg.platz[3];
    assert_eq!(zwei.weg.platz[1], 63.0 + hz + 4.0);
    assert_eq!(hoehe(&bb), 191.0);
    weiter(&v, &brett, spaeter(11)).unwrap();
    let s = st();
    assert_eq!(s.schritte[2].stand, TutorPlanStand::Aktuell);
    assert_eq!(s.schritte[1].stand, TutorPlanStand::Besucht);

    // Done: the inserted steps count as done with the rest.
    let ende = json!({"art": "wb_plan_ende", "brett": brett, "plan": b.plan});
    protokoll::schreibe(&v, ende.as_object().cloned().unwrap(), spaeter(12)).unwrap();
    assert!(st()
        .zwischen
        .iter()
        .all(|z| z.weg.zustand == WegZustand::Fertig));
    assert!(einfuegen(&v, &brett, 1, None, "Zu spät", spaeter(13)).is_err());
}

/// KW2 with KW10: a lesson on a topic often asked in past exams marks its main tiles.
#[test]
fn a_lesson_on_a_topic_often_asked_marks_its_way_as_relevant_for_the_exam() {
    let (_d, _dr, v, _vid) = vault();
    let (fid, tid) = (Id::new(), Id::new());
    let fach = v.path("faecher").join("t3");
    std::fs::create_dir_all(fach.join("themen")).unwrap();
    std::fs::create_dir_all(fach.join("pruefungen")).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {fid}\ntyp: fach\nschema: 1\ntitel: T3\nkurz: t3\n---\n"),
    )
    .unwrap();
    std::fs::write(
        fach.join(format!("themen/{tid}.md")),
        format!(
            "---\nid: {tid}\ntyp: thema\nschema: 1\ntitel: Gaußsches Gesetz\nfach: {fid}\n---\n"
        ),
    )
    .unwrap();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let relevant = || {
        let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
        let st = stand(&v, &b.kopf.id).unwrap().unwrap();
        st.schritte
            .iter()
            .map(|s| s.weg.as_ref().unwrap().pruefungsrelevant)
            .collect::<Vec<_>>()
    };
    assert_eq!(relevant(), [false; 3]);
    for n in ["a", "b"] {
        std::fs::write(
            fach.join(format!("pruefungen/{n}.md")),
            format!(
                "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: {n}\nart: pruefung\nteilaufgaben:\n  - {{nr: 1, punkte: 5, themen: [Gaußsches Gesetz]}}\n---\n",
                Id::new()
            ),
        )
        .unwrap();
    }
    // One mark, at the first tile of the lesson (K2).
    assert_eq!(relevant(), [true, false, false]);
}

/// KW3: a finished lesson is taken up again from any big tile, by the menu or by his words;
/// „von der Zwei weiter“ starts at tile two, „mach die Drei nochmal“ gives the order of three again.
#[test]
fn a_finished_lesson_runs_again_from_any_tile_by_menu_or_words() {
    use ab::{ab_punkt, befehl, WegBefehl};
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    // Through to the end, one whole tile each (T6k): 0, 1, 2, end.
    for _ in 0..4 {
        weiter(&v, &brett, um()).unwrap();
    }
    assert!(stand(&v, &brett).unwrap().unwrap().fertig);
    assert_eq!(laufender_plan(&v, &brett).unwrap(), None);

    // „Von hier weiter“ at tile 1: the lesson runs again, the next Weiter is step 2.
    ab_punkt(
        &v,
        &brett,
        WegBefehl {
            nummer: 1,
            nochmal: false,
            abschnitt: None,
        },
        um(),
    )
    .unwrap();
    let st = stand(&v, &brett).unwrap().unwrap();
    assert!(!st.fertig);
    let z: Vec<_> = st
        .schritte
        .iter()
        .map(|s| s.weg.as_ref().unwrap().zustand)
        .collect();
    assert_eq!(
        z,
        [
            WegZustand::Aktuell,
            WegZustand::WarDran,
            WegZustand::WarDran
        ]
    );
    let a = weiter(&v, &brett, um()).unwrap();
    assert!(a.starts_with("Schritt 2 von 3"), "{a}");
    assert!(a.contains("Er ist an Kachel 2."), "{a}");

    // His words: „mach die Drei nochmal“ sets the lesson at the start of three, its order again.
    let n = befehl(&v, &brett, "Mach die Drei nochmal", um()).unwrap();
    assert_eq!(
        n,
        Some(WegBefehl {
            nummer: 3,
            nochmal: true,
            abschnitt: None
        })
    );
    let a = nochmal(&v, &brett).unwrap();
    assert!(
        a.starts_with("Schritt 3 von 3: „Beispiel Kugel“, als eine ganze Kachel"),
        "{a}"
    );
    // Another sentence goes to the tutor; a tile that is not there is refused with the count.
    assert_eq!(befehl(&v, &brett, "Warum der Sinus?", um()).unwrap(), None);
    let f = befehl(&v, &brett, "von der Fünf weiter", um()).unwrap_err();
    assert!(f.to_string().contains("3 Kacheln"), "{f}");
    assert!(stand_zeile(&v, &brett)
        .unwrap()
        .unwrap()
        .contains("an Kachel 3"));
}

/// KW5: a plan on several chapters carries the role `kapitel`, reads back with it, and its
/// sections stand as columns; a plan without chapters is one column.
#[test]
fn a_plan_with_chapters_keeps_its_role_and_gets_columns() {
    use super::super::spalten::{hat_kapitel, weg};
    let mit = plan_aus(
        "Ziel: Felder berechnen\nTitel: T\n\
         1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n   - Gauß\n\
         2. [kapitel] Magnetostatik\n   - Strom\n   - Feld",
    )
    .unwrap();
    let rollen = mit.skizze.as_ref().unwrap().rollen.clone();
    assert_eq!(rollen, ["kapitel", "kapitel"]);
    assert!(hat_kapitel(&rollen));
    let w = weg(&mit.schritte, &rollen);
    assert_eq!(w.len(), 5);
    assert_eq!(
        (w[3].nummer.as_str(), w[3].spalte, w[3].zeile),
        ("2.1", 1, 0)
    );
    // The role passes the check of the log event.
    pruefe(&mit, &[], None).unwrap();

    let ohne = plan_aus(
        "Ziel: Felder berechnen\nTitel: T\n1. [einstieg] a\n   - x\n2. [kern] b\n3. [probe] c",
    )
    .unwrap();
    let rollen = ohne.skizze.as_ref().unwrap().rollen.clone();
    assert!(!hat_kapitel(&rollen));
    assert!(weg(&ohne.schritte, &rollen).iter().all(|k| k.spalte == 0));
}

/// KW5: the order asks for few large sections and says what to do with several chapters.
#[test]
fn the_order_asks_for_large_sections_and_chapters_as_columns() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 1 und 2".into(),
        stil: stil(),
    };
    let a = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(
        a.contains("drei bis fünf, jeder ein ganzer Abschnitt"),
        "{a}"
    );
    assert!(a.contains("auch das Applet und das Beispiel"));
    assert!(a.contains("nennst du nur die Stelle"));
    assert!(a.contains("jedes Kapitel ein Schritt mit der Rolle `kapitel`"));
    assert!(!a.contains("Höchstens 7 Schritte"));
}

/// KW5b: a lesson on two chapters: each chapter is a column, its sections lie below each other,
/// numbered 2.1, 2.2; the main tile of a section is the explainer tile of its turn.
#[test]
fn zwischen_in_a_chapter_preserves_both_columns_and_the_section_numbers() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Kapitel 1 und 2".into(),
        stil: stil(),
    };
    let plan = plan_aus(
        "Ziel: Felder berechnen\nTitel: T\n\
         1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n\
         2. [kapitel] Magnetostatik\n   - Strom\n   - Feld",
    )
    .unwrap();
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);
    let kachel = |min: i64, id: &str, x: i32, y: i32| {
        let n = crate::tafeln::neu(
            &v,
            "Abschnitt",
            crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
            None,
            &[],
            um(),
        )
        .unwrap();
        let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
        let el = json!({"art": "tafel", "id": id, "ziel": tafel, "x": x, "y": y, "b": 96, "h": 54});
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el});
        crate::bretter::anhaengen(&v, &brett, e.as_object().cloned().unwrap(), spaeter(min))
            .unwrap();
    };
    let st = || stand(&v, &brett).unwrap().unwrap();
    let nr = |st: &PlanStand| -> Vec<(String, [f64; 2])> {
        let mut aus = Vec::new();
        for s in &st.schritte {
            aus.push((s.weg.as_ref().unwrap().nummer.clone(), {
                let p = s.weg.as_ref().unwrap().platz;
                [p[0], p[1]]
            }));
            for t in &s.teile {
                let p = t.weg.as_ref().unwrap();
                aus.push((p.nummer.clone(), [p.platz[0], p.platz[1]]));
            }
        }
        aus
    };

    // Nothing laid yet: fresh chapter lesson uses the 2D Matrix-Raster (not legacy 96×54 columns).
    let s_vor = st();
    let vor = nr(&s_vor);
    let namen: Vec<&str> = vor.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(namen, ["1", "1.1", "1.2", "2", "2.1", "2.2"]);
    let m11 = s_vor.schritte[0].teile[0]
        .weg
        .as_ref()
        .unwrap()
        .matrix
        .as_ref()
        .unwrap();
    let m12 = s_vor.schritte[0].teile[1]
        .weg
        .as_ref()
        .unwrap()
        .matrix
        .as_ref()
        .unwrap();
    let m21 = s_vor.schritte[1].teile[0]
        .weg
        .as_ref()
        .unwrap()
        .matrix
        .as_ref()
        .unwrap();
    let m22 = s_vor.schritte[1].teile[1]
        .weg
        .as_ref()
        .unwrap()
        .matrix
        .as_ref()
        .unwrap();
    assert_eq!(m11.raster.as_deref(), Some("Lektion"));
    assert_eq!(
        [
            m11.buchstabe.as_deref(),
            m12.buchstabe.as_deref(),
            m21.buchstabe.as_deref(),
            m22.buchstabe.as_deref()
        ],
        [Some("A"), Some("B"), Some("C"), Some("D")]
    );
    assert!(vor[2].1[0] > vor[1].1[0], "2D multi-column layout");
    assert_eq!(
        vor[3].1, vor[4].1,
        "a chapter lies where its first section does"
    );

    // The first section's tile lies: it is the main tile of 1.1 and keeps its place.
    weiter(&v, &brett, spaeter(1)).unwrap();
    let id = Id::new().to_string();
    kachel(2, &id, 30, 20);
    let s = st();
    let erste = s.schritte[0].teile[0].weg.as_ref().unwrap();
    assert_eq!(erste.hauptkachel.as_deref(), Some(id.as_str()));
    assert_eq!(erste.platz, [30.0, 20.0, 96.0, 54.0]);
    assert_eq!(s.schritte[0].weg.as_ref().unwrap().nummer, "1");
    // The grid hangs on it: the other chapter's column stands one column to the right.
    assert_eq!(s.schritte[1].teile[0].weg.as_ref().unwrap().platz[0], 170.0);
    // A section whose tile is not laid yet has none.
    assert!(s.schritte[0].teile[1]
        .weg
        .as_ref()
        .unwrap()
        .hauptkachel
        .is_none());
    let einschub = einfuegen(&v, &brett, 1, Some(1), "Zwischenrechnung", spaeter(3)).unwrap();
    assert_eq!(einschub.weg.nummer, "1.1+1");
    assert_eq!(einschub.weg.platz, [30.0, 78.0, 96.0, 54.0]);
    let s = st();
    assert_eq!(s.schritte[0].teile[1].weg.as_ref().unwrap().nummer, "1.2");
    assert!(s.schritte[0].teile[1].weg.as_ref().unwrap().platz[1] >= 132.0);
    assert_eq!(
        s.schritte[1].teile[0].weg.as_ref().unwrap().platz,
        [170.0, 20.0, 96.0, 54.0]
    );
}

/// KW5c: a lesson on chapters has no `probe` step, so the last section of the last chapter asks
/// the probe of the sketch (and only that one), else `ziel_stand` stays empty.
#[test]
fn the_last_section_of_the_last_chapter_asks_the_probe() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Kapitel 1 und 2".into(),
        stil: stil(),
    };
    let plan = plan_aus(
        "Ziel: Felder berechnen\nProbe: Feld einer Kugel\nTitel: T\n\
         1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n\
         2. [kapitel] Magnetostatik\n   - Strom\n   - Feld",
    )
    .unwrap();
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let brett = b.kopf.id.clone();
    let mut auftraege = Vec::new();
    for min in 1..=4 {
        auftraege.push(weiter(&v, &brett, um() + chrono::Duration::minutes(min)).unwrap());
    }
    let probe = |a: &str| a.contains("Stell die Probe der Skizze");
    assert_eq!(
        auftraege.iter().map(|a| probe(a)).collect::<Vec<_>>(),
        [false, false, false, true],
        "{auftraege:#?}"
    );
}

/// KW5c: a side tile in a lesson on chapters carries the number of the section, chapter and part
/// (2.1a, 2.1b); in a lesson without chapters it stays the dot's (2a).
#[test]
fn a_side_tile_in_a_chapter_is_numbered_by_chapter_and_section() {
    let nummern = |text: &str, weiter_bis: usize| -> Vec<String> {
        let (_d, _dr, v, _vid) = vault();
        let w = LektionWunsch {
            bereiche: Vec::new(),
            cortex: Some("T3".into()),
            quellen: Vec::new(),
            was: "Kapitel 1 und 2".into(),
            stil: stil(),
        };
        let b = beginne(&v, &w, &plan_aus(text).unwrap(), um()).unwrap();
        let brett = b.kopf.id.clone();
        for min in 1..=weiter_bis {
            weiter(&v, &brett, um() + chrono::Duration::minutes(min as i64)).unwrap();
        }
        let spaet = um() + chrono::Duration::minutes(30);
        let schreibe = |e: Value| {
            protokoll::schreibe(&v, e.as_object().cloned().unwrap(), spaet).unwrap();
        };
        let haupt = Id::new().to_string();
        let lege = json!({"art": "brett_lege", "wer": "tutor",
            "element": {"art": "text", "id": haupt, "x": 0, "y": 0, "text": "Haupt"}});
        crate::bretter::anhaengen(&v, &brett, lege.as_object().cloned().unwrap(), spaet).unwrap();
        schreibe(
            json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
            "kacheln": [haupt], "schritte": [{"kachel": haupt, "satz": "Los."}]}),
        );
        let mut aus = Vec::new();
        for i in 0..2 {
            schreibe(
                json!({"art": "wb_unterbrochen", "brett": brett, "text": format!("Frage {i}")}),
            );
            let neu = Id::new().to_string();
            let mut ereignisse = vec![json!({"art": "brett_lege", "wer": "tutor",
                "element": {"art": "text", "id": neu, "x": 0, "y": 0, "text": "Antwort"}})
            .as_object()
            .cloned()
            .unwrap()];
            let e = nebenkachel(&v, &brett, &mut ereignisse).unwrap().unwrap();
            aus.push(e["nummer"].as_str().unwrap().to_string());
            protokoll::schreibe(&v, e, spaet).unwrap();
        }
        aus
    };
    // Chapters: at the second section of the first chapter (dots 1.1, 1.2).
    assert_eq!(
        nummern(
            "Ziel: Z\nTitel: T\n1. [kapitel] A\n   - x\n   - y\n2. [kapitel] B\n   - z",
            2
        ),
        ["1.2a", "1.2b"]
    );
    // No chapters: the dot's number, as before.
    assert_eq!(
        nummern("Ziel: Z\nTitel: T\n1. [einstieg] A\n   - x\n2. [kern] B", 1),
        ["1a", "1b"]
    );
}

/// KW5c: in a lesson on chapters the side tiles stand at their section on the way, and „Von hier
/// weiter“ at a section goes on after that section, not after the chapter.
#[test]
fn side_tiles_stand_at_their_section_and_von_hier_weiter_jumps_to_the_section() {
    use super::ab::{ab_punkt, WegBefehl};
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Kapitel 1 und 2".into(),
        stil: stil(),
    };
    let plan = plan_aus(
        "Ziel: Z\nTitel: T\n1. [kapitel] A\n   - x\n   - y\n   - w\n2. [kapitel] B\n   - z",
    )
    .unwrap();
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let brett = b.kopf.id.clone();
    // At the second section of chapter 1.
    for min in 1..=2 {
        weiter(&v, &brett, um() + chrono::Duration::minutes(min)).unwrap();
    }
    let spaet = um() + chrono::Duration::minutes(30);
    let haupt = Id::new().to_string();
    let lege = json!({"art": "brett_lege", "wer": "tutor",
        "element": {"art": "text", "id": haupt, "x": 0, "y": 0, "text": "Haupt"}});
    crate::bretter::anhaengen(&v, &brett, lege.as_object().cloned().unwrap(), spaet).unwrap();
    for e in [
        json!({"art": "wb_block", "brett": brett, "block": Id::new().to_string(),
            "kacheln": [haupt], "schritte": [{"kachel": haupt, "satz": "Los."}]}),
        json!({"art": "wb_unterbrochen", "brett": brett, "text": "Warum?"}),
    ] {
        protokoll::schreibe(&v, e.as_object().cloned().unwrap(), spaet).unwrap();
    }
    let neu = Id::new().to_string();
    let mut ereignisse = vec![json!({"art": "brett_lege", "wer": "tutor",
        "element": {"art": "text", "id": neu, "x": 0, "y": 0, "text": "Antwort"}})
    .as_object()
    .cloned()
    .unwrap()];
    let e = nebenkachel(&v, &brett, &mut ereignisse).unwrap().unwrap();
    assert_eq!(e["nummer"], "1.2a");
    protokoll::schreibe(&v, e, spaet).unwrap();
    let st = stand(&v, &brett).unwrap().unwrap();
    let neben = |t: usize| {
        st.schritte[0].teile[t]
            .weg
            .as_ref()
            .unwrap()
            .nebenkacheln
            .clone()
    };
    assert_eq!(neben(1), [neu]);
    assert!(neben(0).is_empty() && neben(2).is_empty());

    // „Von hier weiter“ at section 1.1: the next Weiter is section 1.2, still chapter 1.
    ab_punkt(
        &v,
        &brett,
        WegBefehl {
            nummer: 1,
            nochmal: false,
            abschnitt: Some(1),
        },
        spaet + chrono::Duration::minutes(1),
    )
    .unwrap();
    let a = weiter(&v, &brett, spaet + chrono::Duration::minutes(2)).unwrap();
    assert!(a.starts_with("Schritt 1 von 2"), "{a}");
    assert!(a.contains("Teil 2 von 3"), "{a}");
    // KW3b: said „von 2.2 weiter“ (here chapter 1: „von 1.2 weiter“) starts AT section two, its
    // own order comes again; „von der Eins weiter“ starts at the chapter.
    use ab::befehl;
    let n = befehl(
        &v,
        &brett,
        "von 1.2 weiter",
        spaet + chrono::Duration::minutes(4),
    )
    .unwrap()
    .unwrap();
    assert_eq!((n.nummer, n.nochmal, n.abschnitt), (1, true, Some(2)));
    let a = nochmal(&v, &brett).unwrap();
    assert!(a.contains("Teil 2 von 3"), "{a}");
    let n = befehl(
        &v,
        &brett,
        "von der Eins weiter",
        spaet + chrono::Duration::minutes(5),
    )
    .unwrap()
    .unwrap();
    assert_eq!((n.nummer, n.abschnitt), (1, None));
    let a = nochmal(&v, &brett).unwrap();
    assert!(a.contains("Teil 1 von 3"), "{a}");
    // A section the chapter does not have is refused.
    let f = ab_punkt(
        &v,
        &brett,
        WegBefehl {
            nummer: 1,
            nochmal: false,
            abschnitt: Some(4),
        },
        spaet + chrono::Duration::minutes(3),
    )
    .unwrap_err();
    assert!(f.to_string().contains("3 Abschnitte"), "{f}");
}

/// TE8: a lesson of 30 points and 300 tiles, the time of one `stand` call. The bar of the app asks
/// for it on every change of the board, so it must stay fast (the limit in release: 5 ms).
#[test]
fn stand_of_a_long_lesson_is_fast_enough() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "lang".into(),
        stil: stil(),
    };
    let mut text = String::from("Ziel: Alles\nTitel: T\n");
    for i in 1..=30 {
        text.push_str(&format!("{i}. Punkt {i}\n   - Teil a\n   - Teil b\n"));
    }
    let b = beginne(&v, &w, &plan_aus(&text).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    for i in 0..300 {
        super::super::anhaengen(
            &v,
            &brett,
            serde_json::json!({"art": "brett_lege", "wer": "tutor", "element":
                {"art": "text", "id": Id::new().to_string(), "x": (i % 10) * 20, "y": (i / 10) * 20,
                 "text": format!("Kachel {i}")}})
            .as_object()
            .unwrap()
            .clone(),
            um(),
        )
        .unwrap();
    }
    for _ in 0..20 {
        weiter(&v, &brett, um()).unwrap();
    }
    stand(&v, &brett).unwrap().unwrap();
    let mut zeiten: Vec<_> = (0..20)
        .map(|_| {
            let t = std::time::Instant::now();
            stand(&v, &brett).unwrap().unwrap();
            t.elapsed()
        })
        .collect();
    zeiten.sort_unstable();
    let je = zeiten[zeiten.len() / 2];
    eprintln!("TE8 stand (Median): {je:?} je Aufruf");
    // Measured 2.4 ms in release (this size, 20 calls): under the 5 ms the card sets, so `stand`
    // is not cached. Debug builds are slower and say nothing, so only release is held to it.
    if !cfg!(debug_assertions) {
        assert!(je < std::time::Duration::from_millis(5), "{je:?}");
    }
}

// ---- KW6: the tutor talks, a second call builds ----

/// A lesson at its first dot with a main tile and his question „Warum?“ open: the state in which
/// the tutor may order a tile. Gives the board, its head and the main tile.
fn mit_frage() -> (
    tempfile::TempDir,
    tempfile::TempDir,
    Vault,
    BrettKopf,
    String,
) {
    let (d, dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    weiter(&v, &b.kopf.id, um()).unwrap();
    ein_block(&v, &b.kopf.id);
    let haupt = hauptkachel(&protokoll::lesen(&v, Some(&b.kopf.id)).unwrap()).unwrap();
    protokoll::unterbrochen(&v, &b.kopf, Some("Warum?"), um()).unwrap();
    (d, dr, v, b.kopf, haupt)
}

/// The order stands at once with its place and his words, a second one waits behind it, and only
/// one build runs at a time: the next comes when the first has ended.
#[test]
fn orders_wait_in_line_and_only_one_builds_at_a_time() {
    use crate::bretter::bau;
    let (_d, _dr, v, kopf, haupt) = mit_frage();
    let brett = &kopf.id;
    let a = bau::auftrag(&v, brett, "Eine Skizze der Feldlinien", None, um()).unwrap();
    assert_eq!(a.an.as_deref(), Some(haupt.as_str()));
    assert_eq!(a.frage.as_deref(), Some("Warum?"));
    protokoll::unterbrochen(&v, &kopf, Some("Und wenn doppelt?"), um()).unwrap();
    let b = bau::auftrag(&v, brett, "Dasselbe mit doppelter Ladung", None, um()).unwrap();
    assert_eq!(bau::offene(&v, brett, um()).unwrap().len(), 2);
    assert_eq!(bau::naechster(&v, brett, um()).unwrap().unwrap().id, a.id);
    bau::beginnen(&v, brett, &a, um()).unwrap();
    assert!(
        bau::naechster(&v, brett, um()).unwrap().is_none(),
        "one at a time"
    );
    assert!(bau::offene(&v, brett, um()).unwrap()[0].laeuft);
    bau::fertig(&v, brett, &a, None, um()).unwrap();
    assert_eq!(bau::naechster(&v, brett, um()).unwrap().unwrap().id, b.id);
    bau::beginnen(&v, brett, &b, um()).unwrap();
    bau::fertig(&v, brett, &b, None, um()).unwrap();
    assert!(bau::offene(&v, brett, um()).unwrap().is_empty());
    assert!(bau::naechster(&v, brett, um()).unwrap().is_none());
}

/// KW14c: in a lesson on chapters an order hangs on the main tile of the section the board is at,
/// not on the chapter's (its first section's).
#[test]
fn an_order_in_a_chapter_hangs_on_the_tile_of_the_section() {
    use crate::bretter::bau;
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Kapitel 1 und 2".into(),
        stil: stil(),
    };
    let plan = plan_aus(
        "Ziel: Felder berechnen\nTitel: T\n\
         1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n\
         2. [kapitel] Magnetostatik\n   - Strom\n   - Feld",
    )
    .unwrap();
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);
    let kachel = |min: i64, x: i32| {
        let n = crate::tafeln::neu(
            &v,
            "Abschnitt",
            crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
            None,
            &[],
            um(),
        )
        .unwrap();
        let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
        let id = Id::new().to_string();
        let el =
            json!({"art": "tafel", "id": id, "ziel": tafel, "x": x, "y": 20, "b": 96, "h": 54});
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el});
        crate::bretter::anhaengen(&v, &brett, e.as_object().cloned().unwrap(), spaeter(min))
            .unwrap();
        id
    };
    weiter(&v, &brett, spaeter(1)).unwrap();
    let erste = kachel(2, 30);
    weiter(&v, &brett, spaeter(3)).unwrap();
    let zweite = kachel(4, 30);
    ein_block(&v, &brett);
    protokoll::unterbrochen(&v, &b.kopf, Some("Warum?"), spaeter(5)).unwrap();
    let a = bau::auftrag(&v, &brett, "Eine Skizze", None, spaeter(6)).unwrap();
    assert_ne!(
        a.an.as_deref(),
        Some(erste.as_str()),
        "not the chapter's tile"
    );
    assert_eq!(a.an.as_deref(), Some(zweite.as_str()));
}

/// A build that fails or is cut off gives the line for the app log, takes its placeholder away
/// and lets the next one run; a redrawn tile is free again and keeps its old look.
#[test]
fn a_failed_build_frees_the_line_and_the_tile_in_work() {
    use crate::bretter::{bau, ueberarbeiten};
    let (_d, _dr, v, kopf, haupt) = mit_frage();
    let brett = &kopf.id;
    let redraw = bau::auftrag(&v, brett, "Achsen größer", Some(&haupt), um()).unwrap();
    let neben = bau::auftrag(&v, brett, "Ein Bild dazu", None, um()).unwrap();
    let u = ueberarbeiten::stand(&v, brett).unwrap();
    assert_eq!(
        (u.in_arbeit.clone(), u.im_bau.clone()),
        (vec![haupt.clone()], vec![haupt.clone()])
    );
    // The tutor's answer in words points at what lies: that block does not free a tile in a build.
    ein_block(&v, brett);
    assert_eq!(
        ueberarbeiten::stand(&v, brett).unwrap().in_arbeit,
        vec![haupt.clone()]
    );
    bau::beginnen(&v, brett, &redraw, um()).unwrap();
    let zeile = bau::gescheitert(&v, brett, &redraw, "abgebrochen", um()).unwrap();
    assert!(zeile.contains("abgebrochen") && zeile.contains(&redraw.id));
    let u = ueberarbeiten::stand(&v, brett).unwrap();
    assert!(u.in_arbeit.is_empty() && u.im_bau.is_empty() && u.fertig.is_none());
    assert_eq!(
        bau::naechster(&v, brett, um()).unwrap().unwrap().id,
        neben.id
    );
    assert!(bau::fehlersatz(&redraw).contains("neu zeichnen"));
    assert!(bau::fehlersatz(&neben).contains("ließ sich nicht bauen"));
}

/// A redrawn tile is done with the build, not with the tutor's words, and offers „Von hier weiter“.
#[test]
fn a_redrawn_tile_is_done_when_its_build_ends() {
    use crate::bretter::{bau, ueberarbeiten};
    let (_d, _dr, v, kopf, haupt) = mit_frage();
    let brett = &kopf.id;
    let a = bau::auftrag(&v, brett, "Achsen größer", Some(&haupt), um()).unwrap();
    bau::beginnen(&v, brett, &a, um()).unwrap();
    bau::fertig(&v, brett, &a, None, um()).unwrap();
    let u = ueberarbeiten::stand(&v, brett).unwrap();
    assert!(u.in_arbeit.is_empty());
    assert_eq!(u.fertig.as_deref(), Some(haupt.as_str()));
}

/// A build that started and wrote nothing for ten minutes died with the app: its placeholder goes
/// when the board is tidied, and the next order runs.
#[test]
fn a_dead_build_is_closed_and_the_next_one_runs() {
    use crate::bretter::bau;
    let (_d, _dr, v, kopf, _haupt) = mit_frage();
    let brett = &kopf.id;
    let a = bau::auftrag(&v, brett, "Eine Skizze", None, um()).unwrap();
    protokoll::unterbrochen(&v, &kopf, Some("Noch eine?"), um()).unwrap();
    let b = bau::auftrag(&v, brett, "Noch eine Skizze", None, um()).unwrap();
    bau::beginnen(&v, brett, &a, um()).unwrap();
    let spaeter = um() + chrono::Duration::minutes(bau::BAU_FRIST_MIN + 1);
    assert!(bau::naechster(&v, brett, um()).unwrap().is_none());
    assert_eq!(
        bau::offene(&v, brett, spaeter).unwrap().len(),
        1,
        "the dead one is not shown"
    );
    let zeilen = bau::aufraeumen(&v, brett, spaeter).unwrap();
    assert_eq!(zeilen.len(), 1);
    assert_eq!(
        bau::naechster(&v, brett, spaeter).unwrap().unwrap().id,
        b.id
    );
    assert!(bau::aufraeumen(&v, brett, spaeter).unwrap().is_empty());
}

/// The order has to fit: a new tile only to his question, at most [`bau::MAX_OFFEN`] at once, and
/// a lesson that went on makes an order void.
#[test]
fn an_order_needs_his_question_and_goes_void_when_the_lesson_goes_on() {
    use crate::bretter::bau;
    let (_d, _dr, v, kopf, _haupt) = mit_frage();
    let brett = &kopf.id;
    assert!(bau::auftrag(&v, brett, " ", None, um()).is_err());
    assert!(bau::auftrag(
        &v,
        brett,
        "Ein Bild",
        Some("01M61H2CE45YKR6N0PCTWSMM3C"),
        um()
    )
    .is_err());
    let a = bau::auftrag(&v, brett, "Ein Bild", None, um()).unwrap();
    assert!(bau::gueltig(&v, brett, &a).unwrap().is_ok());
    for _ in 1..bau::MAX_OFFEN {
        bau::auftrag(&v, brett, "Mehr", None, um()).unwrap();
    }
    assert!(bau::auftrag(&v, brett, "Zu viel", None, um()).is_err());
    weiter(&v, brett, um()).unwrap();
    assert!(bau::gueltig(&v, brett, &a).unwrap().is_err());
    assert!(
        bau::auftrag(&v, brett, "Ein Bild", None, um()).is_err(),
        "no question open any more"
    );
}

/// A lesson of `text` with a helper that lays an explainer tile on its board at a minute, and one
/// that writes a log event at a minute.
struct Lektion {
    v: Vault,
    brett: String,
    _d: (tempfile::TempDir, tempfile::TempDir),
}

impl Lektion {
    fn neu(text: &str) -> Lektion {
        let (d1, d2, v, _vid) = vault();
        let w = LektionWunsch {
            bereiche: Vec::new(),
            cortex: Some("T3".into()),
            quellen: Vec::new(),
            was: "Kapitel 1".into(),
            stil: stil(),
        };
        let b = beginne(&v, &w, &plan_aus(text).unwrap(), um()).unwrap();
        Lektion {
            v,
            brett: b.kopf.id.clone(),
            _d: (d1, d2),
        }
    }

    fn min(min: i64) -> DateTime<FixedOffset> {
        um() + chrono::Duration::minutes(min)
    }

    /// The next „Weiter“ at minute `min`.
    fn weiter(&self, min: i64) {
        weiter(&self.v, &self.brett, Self::min(min)).unwrap();
    }

    /// An explainer tile (a tile of the way) laid at minute `min`.
    fn erklaerkachel(&self, min: i64) -> String {
        let n = crate::tafeln::neu(
            &self.v,
            "Abschnitt",
            crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
            None,
            &[],
            um(),
        )
        .unwrap();
        let tafel = crate::tafeln::schreiben(&self.v, &n).unwrap().id;
        let id = Id::new().to_string();
        let el =
            json!({"art": "tafel", "id": id, "ziel": tafel, "x": 10, "y": 10, "b": 96, "h": 54});
        let e = json!({"art": "brett_lege", "wer": "tutor", "element": el});
        crate::bretter::anhaengen(
            &self.v,
            &self.brett,
            e.as_object().cloned().unwrap(),
            Self::min(min),
        )
        .unwrap();
        id
    }

    fn schreibe(&self, min: i64, e: Value) {
        protokoll::schreibe(&self.v, e.as_object().cloned().unwrap(), Self::min(min)).unwrap();
    }

    fn plan(&self) -> String {
        laufender_plan(&self.v, &self.brett).unwrap().unwrap()
    }

    /// „Rest neu bauen“ at step `bis` (from 0), in a chapter from its part `teil`.
    fn neu_bauen(&self, min: i64, bis: usize, teil: Option<usize>) {
        let mut e = json!({"art": "wb_abspiel", "brett": self.brett, "plan": self.plan(),
            "abschnitte": Id::new().to_string(), "bis": bis});
        if let Some(t) = teil {
            e["teil"] = t.into();
        }
        self.schreibe(min, e);
    }

    /// The main tiles of the way, one per step (or per section of a chapter).
    fn haupt(&self) -> Vec<Option<String>> {
        let st = stand(&self.v, &self.brett).unwrap().unwrap();
        st.schritte
            .iter()
            .flat_map(|s| {
                if s.teile.is_empty() || s.teile.iter().any(|t| t.weg.is_none()) {
                    vec![s.weg.as_ref().unwrap().hauptkachel.clone()]
                } else {
                    s.teile
                        .iter()
                        .map(|t| t.weg.as_ref().unwrap().hauptkachel.clone())
                        .collect()
                }
            })
            .collect()
    }
}

/// B4: after „Rest neu bauen“ at a tile the old explainer tiles of it and the later steps no
/// longer count as main tiles; the way points to the new ones, and the earlier steps keep theirs.
#[test]
fn after_rest_neu_bauen_the_way_points_to_the_new_tiles() {
    let l = Lektion::neu(
        "Ziel: Z\nTitel: T\n1. [einstieg] A\n   - x\n2. [kern] B\n   - y\n3. [kern] C\n   - z",
    );
    l.weiter(1);
    let a1 = l.erklaerkachel(2);
    l.weiter(3);
    let a2 = l.erklaerkachel(4);
    l.weiter(5);
    let a3 = l.erklaerkachel(6);
    assert_eq!(
        l.haupt(),
        [Some(a1.clone()), Some(a2.clone()), Some(a3.clone())]
    );
    // „Rest neu bauen“ at tile 2: the lesson goes back to it, and the model builds anew.
    l.neu_bauen(10, 1, None);
    assert_eq!(l.haupt(), [Some(a1.clone()), None, None]);
    l.schreibe(
        11,
        json!({"art": "wb_schritt", "brett": l.brett, "plan": l.plan(), "schritt": 1}),
    );
    let n2 = l.erklaerkachel(12);
    assert_eq!(l.haupt(), [Some(a1.clone()), Some(n2.clone()), None]);
    l.weiter(13);
    let n3 = l.erklaerkachel(14);
    assert_eq!(l.haupt(), [Some(a1), Some(n2), Some(n3)]);
}

/// B4: in a chapter the restart counts from its part: the parts before keep their tiles, the
/// old tiles of it and the later parts go, the new ones take their places in order.
#[test]
fn rest_neu_bauen_in_a_chapter_starts_at_the_part() {
    let l = Lektion::neu(
        "Ziel: Z\nTitel: T\n1. [kapitel] A\n   - x\n   - y\n   - w\n2. [kapitel] B\n   - z",
    );
    let mut alt = Vec::new();
    for (i, min) in [(0, 1), (1, 3), (2, 5)] {
        l.weiter(min);
        alt.push(l.erklaerkachel(min + 1));
        let _ = i;
    }
    assert_eq!(
        l.haupt()[..3],
        [
            Some(alt[0].clone()),
            Some(alt[1].clone()),
            Some(alt[2].clone())
        ]
    );
    // At part 1.2.
    l.neu_bauen(10, 0, Some(1));
    assert_eq!(l.haupt()[..3], [Some(alt[0].clone()), None, None]);
    l.schreibe(
        11,
        json!({"art": "wb_schritt", "brett": l.brett, "plan": l.plan(), "schritt": 0, "teil": 1}),
    );
    let n = l.erklaerkachel(12);
    assert_eq!(l.haupt()[..3], [Some(alt[0].clone()), Some(n), None]);
}

/// B10: a fetched explainer tile is a side tile; it never becomes the main tile of the next
/// section, in a chapter or in a lesson without chapters.
#[test]
fn a_fetched_tile_does_not_take_the_place_of_a_section() {
    let l =
        Lektion::neu("Ziel: Z\nTitel: T\n1. [kapitel] A\n   - x\n   - y\n2. [kapitel] B\n   - z");
    l.weiter(1);
    let s1 = l.erklaerkachel(2);
    let geholt = l.erklaerkachel(3);
    l.schreibe(
        3,
        json!({"art": "wb_nebenkachel", "brett": l.brett, "plan": l.plan(), "schritt": 0,
            "kachel": geholt, "sorte": "vertiefung", "nummer": "1.1a"}),
    );
    l.weiter(4);
    let s2 = l.erklaerkachel(5);
    assert_eq!(l.haupt()[..2], [Some(s1), Some(s2)]);

    let l = Lektion::neu("Ziel: Z\nTitel: T\n1. [einstieg] A\n   - x\n2. [kern] B\n   - y");
    l.weiter(1);
    let geholt = l.erklaerkachel(2);
    l.schreibe(
        2,
        json!({"art": "wb_nebenkachel", "brett": l.brett, "plan": l.plan(), "schritt": 0,
            "kachel": geholt, "sorte": "vertiefung", "nummer": "1a"}),
    );
    // No explainer tile of its own: the fetched one is no main tile.
    assert_eq!(l.haupt(), [None, None]);
}

/// B10: the parts of the running chapter that were not begun are `kommt`, not `war_dran`; a part
/// the lesson was at before, or any part of an earlier chapter, is `war_dran`.
#[test]
fn parts_to_come_in_the_running_chapter_are_not_war_dran() {
    let l = Lektion::neu(
        "Ziel: Z\nTitel: T\n1. [kapitel] A\n   - x\n   - y\n   - w\n2. [kapitel] B\n   - z",
    );
    let zustaende = |l: &Lektion| -> Vec<super::weg::WegZustand> {
        let st = stand(&l.v, &l.brett).unwrap().unwrap();
        st.schritte[0]
            .teile
            .iter()
            .map(|t| t.weg.as_ref().unwrap().zustand)
            .collect()
    };
    use super::weg::WegZustand::*;
    l.weiter(1);
    assert_eq!(zustaende(&l), [Aktuell, Kommt, Kommt]);
    l.weiter(2);
    assert_eq!(zustaende(&l), [Fertig, Aktuell, Kommt]);
    // Back at the first part: the second was there before, the third was not.
    ab_zurueck(&l, 3, 0);
    assert_eq!(zustaende(&l), [Aktuell, WarDran, Kommt]);
}

fn ab_zurueck(l: &Lektion, min: i64, teil: usize) {
    l.schreibe(
        min,
        json!({"art": "wb_schritt", "brett": l.brett, "plan": l.plan(), "schritt": 0, "teil": teil}),
    );
}

/// B10: the order and the line for a tutor that did not walk the lesson name the section in a
/// chapter („2.1“), and a control card is numbered like the other side tiles (2.1a, not 2a).
#[test]
fn in_a_chapter_the_tile_is_named_by_its_section_and_the_card_is_numbered_so() {
    let l =
        Lektion::neu("Ziel: Z\nTitel: T\n1. [kapitel] A\n   - x\n   - y\n2. [kapitel] B\n   - z");
    l.weiter(1);
    l.weiter(2);
    let z = stand_zeile(&l.v, &l.brett).unwrap().unwrap();
    assert!(z.contains("an Kachel 1.2"), "{z}");
    let a = nochmal(&l.v, &l.brett).unwrap();
    assert!(a.contains("Er ist an Kachel 1.2."), "{a}");
    // A control card beside the tile of the section.
    let haupt = l.erklaerkachel(3);
    let frage = json!({"form": "kontrollfrage", "kachel": haupt, "frage": Id::new().to_string(),
        "text": "Warum?", "optionen": ["a", "b"], "richtig": 0});
    let (_, neben) = kontrollkarte(&l.v, &l.brett, frage.as_object().unwrap())
        .unwrap()
        .unwrap();
    assert_eq!(neben["nummer"], "1.2a");
}

/// T6g: after Go the lesson keeps the ID of its preparation (`wb_abspiel`), and a section built
/// there whose probe only found a flaw counts as playable under that ID, so it is not rebuilt.
#[test]
fn a_started_lesson_finds_its_prepared_section_with_a_finding_as_playable() {
    let l = Lektion::neu("Ziel: Z\nTitel: T\n1. [einstieg] A\n   - x");
    let vorbereitung = Id::new().to_string();
    let n = crate::tafeln::neu(
        &l.v,
        "Abschnitt",
        crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
        None,
        &[],
        um(),
    )
    .unwrap();
    let tafel = crate::tafeln::schreiben(&l.v, &n).unwrap().id;
    l.schreibe(
        1,
        json!({"art": "wb_abschnitt", "plan": vorbereitung, "punkt": 0, "tafel": tafel,
            "drehbuch": [{"satz": "A.", "befehle": [{"schritt": 1}]}],
            "fragen": [{"text": "Was?", "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [0]}],
            "formeln": []}),
    );
    l.schreibe(
        2,
        json!({"art": "wb_probe", "plan": vorbereitung, "tafel": tafel, "schritte": 1,
            "teile": [{"name": "a", "ab": 1}], "regler": [],
            "befunde": [{"schritt": 1, "text": "„a“ ragt über den Rand (4 px)."}]}),
    );
    // Go: the app logs which preparation the lesson plays.
    l.schreibe(
        3,
        json!({"art": "wb_abspiel", "brett": l.brett, "plan": l.plan(), "abschnitte": vorbereitung}),
    );
    let st = stand(&l.v, &l.brett).unwrap().unwrap();
    assert_eq!(st.abschnitte.as_deref(), Some(vorbereitung.as_str()));
    // #2713: the tutor's context names what is built, so it is not built again.
    let z = stand_zeile(&l.v, &l.brett).unwrap().unwrap();
    let soll = format!("schon vorbereitet zu: „{}“.", st.schritte[0].titel);
    assert!(z.contains(&soll) && z.contains("nicht noch einmal"), "{z}");
    let v = crate::erklaer::stand(&l.v, &vorbereitung, st.schritte.len()).unwrap();
    assert_eq!(v.bereit, 0);
    assert!(v.abschnitte[0].spielbar && !v.abschnitte[0].bereit);
}

/// LK5, Prüfer NACHBESSERN: inserting after a step whose own tile is still a placeholder shifts
/// already-laid later tiles (e.g. after „Von hier weiter“), so drawing the inserted step stays
/// between the placeholder and the later tile instead of colliding and landing below it.
#[test]
fn zwischen_after_placeholder_shifts_later_laid_tiles_and_stays_in_place() {
    use super::ab::{ab_punkt, WegBefehl};
    use crate::bretter::platz;
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);
    // „Von hier weiter“ on step 2 before step 1 has any tile.
    ab_punkt(
        &v,
        &brett,
        WegBefehl {
            nummer: 2,
            nochmal: false,
            abschnitt: None,
        },
        spaeter(1),
    )
    .unwrap();
    let n = crate::tafeln::neu(
        &v,
        "Schritt 2",
        crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
        None,
        &[],
        um(),
    )
    .unwrap();
    let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
    let zweite = Id::new().to_string();
    let el =
        json!({"art": "tafel", "id": zweite, "ziel": tafel, "x": 10, "y": 63, "b": 96, "h": 54});
    crate::bretter::anhaengen(
        &v,
        &brett,
        json!({"art": "brett_lege", "wer": "tutor", "element": el})
            .as_object()
            .cloned()
            .unwrap(),
        spaeter(2),
    )
    .unwrap();
    // Step 1 is still a placeholder; step 2 already lies at y = 63.
    let vor = stand(&v, &brett).unwrap().unwrap();
    assert!(vor.schritte[0].weg.as_ref().unwrap().hauptkachel.is_none());
    assert_eq!(
        vor.schritte[1].weg.as_ref().unwrap().hauptkachel.as_deref(),
        Some(zweite.as_str())
    );

    let neu = einfuegen(&v, &brett, 1, None, "Fehlender Zwischenschritt", spaeter(3)).unwrap();
    let nach = stand(&v, &brett).unwrap().unwrap();
    let s1_y = nach.schritte[0].weg.as_ref().unwrap().platz[1];
    let z_platz = nach.zwischen[0].weg.platz;
    let s2_y = nach.schritte[1].weg.as_ref().unwrap().platz[1];
    assert_eq!(s2_y, 127.0, "later tile shifted down by SCHUB");
    assert!(
        z_platz[1] > s1_y && z_platz[1] + z_platz[3] < s2_y,
        "reserved room {z_platz:?} must lie between {s1_y} and {s2_y}"
    );

    // Drawing the inserted step places it at its reserved place between step 1 and step 2.
    let id = neu.id.as_deref().unwrap();
    let anker = super::zwischen::platz_zum_zeichnen(&v, &brett, id).unwrap();
    let bs = crate::bretter::lesen(&v, &brett).unwrap();
    let mut liegt = platz::liegt(&bs, &Default::default());
    liegt.extend(
        freigehalten(&v, &brett)
            .unwrap()
            .into_iter()
            .filter(|l| l.kiste != anker),
    );
    let mut gezeichnet = json!({"art": "rechnung", "id": Id::new().to_string(),
        "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]});
    platz::lege_am(liegt, vec![gezeichnet.as_object_mut().unwrap()], anker).unwrap();
    let y_neu = gezeichnet["y"].as_f64().unwrap();
    assert!(
        y_neu > s1_y && y_neu < s2_y,
        "drawn tile y={y_neu} must stay between step 1 ({s1_y}) and shifted step 2 ({s2_y})"
    );
}

/// LK5, Prüfer NACHBESSERN: same placeholder-anchor shift in a chapter lesson where section 1.1 is
/// still a placeholder (grid anchored on chapter 2) while a tile already lies below 1.1.
#[test]
fn zwischen_after_chapter_placeholder_shifts_later_section() {
    use crate::bretter::platz;
    let l = Lektion::neu(
        "Ziel: Z\nTitel: T\n1. [kapitel] A\n   - Eins\n   - Zwei\n2. [kapitel] B\n   - Drei",
    );
    let n = crate::tafeln::neu(
        &l.v,
        "Abschnitt",
        crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
        None,
        &[],
        um(),
    )
    .unwrap();
    let tafel = crate::tafeln::schreiben(&l.v, &n).unwrap().id;
    let lege_tafel = |min: i64, id: &str, x: i32, y: i32| {
        let el = json!({"art": "tafel", "id": id, "ziel": tafel, "x": x, "y": y, "b": 96, "h": 54});
        crate::bretter::anhaengen(
            &l.v,
            &l.brett,
            json!({"art": "brett_lege", "wer": "tutor", "element": el})
                .as_object()
                .cloned()
                .unwrap(),
            Lektion::min(min),
        )
        .unwrap();
    };
    // Anchor the chapter grid on 2.1 at [170, 20] so 1.1 is a placeholder at [30, 20],
    // while a tutor tile already lies below 1.1 at [30, 78].
    l.weiter(1);
    l.weiter(2);
    l.weiter(3);
    let s21 = Id::new().to_string();
    lege_tafel(4, &s21, 170, 20);
    let unten = Id::new().to_string();
    crate::bretter::anhaengen(
        &l.v,
        &l.brett,
        json!({"art": "brett_lege", "wer": "tutor", "element": {
            "art": "rechnung", "id": unten, "x": 30, "y": 78,
            "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]
        }})
        .as_object()
        .cloned()
        .unwrap(),
        Lektion::min(5),
    )
    .unwrap();

    let st_vor = stand(&l.v, &l.brett).unwrap().unwrap();
    assert!(st_vor.schritte[0].teile[0]
        .weg
        .as_ref()
        .unwrap()
        .hauptkachel
        .is_none());
    let neu = einfuegen(
        &l.v,
        &l.brett,
        1,
        Some(1),
        "Einschub unter 1.1",
        Lektion::min(6),
    )
    .unwrap();
    let st_nach = stand(&l.v, &l.brett).unwrap().unwrap();
    let y11 = st_nach.schritte[0].teile[0].weg.as_ref().unwrap().platz[1];
    let z_platz = st_nach.zwischen[0].weg.platz;
    assert_eq!(y11, 20.0);
    assert_eq!(z_platz, [30.0, 78.0, 96.0, 54.0]);
    let bs = crate::bretter::lesen(&l.v, &l.brett).unwrap();
    let unten_y = bs
        .elemente
        .iter()
        .find(|el| el.element["id"] == unten)
        .unwrap()
        .element["y"]
        .as_f64()
        .unwrap();
    assert_eq!(unten_y, 142.0);
    let anker =
        super::zwischen::platz_zum_zeichnen(&l.v, &l.brett, neu.id.as_deref().unwrap()).unwrap();
    let mut liegt = platz::liegt(&bs, &Default::default());
    liegt.extend(
        freigehalten(&l.v, &l.brett)
            .unwrap()
            .into_iter()
            .filter(|l| l.kiste != anker),
    );
    let mut gezeichnet = json!({"art": "rechnung", "id": Id::new().to_string(),
        "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]});
    platz::lege_am(liegt, vec![gezeichnet.as_object_mut().unwrap()], anker).unwrap();
    assert_eq!(gezeichnet["y"].as_f64(), Some(78.0));
}

/// LK5, Prüfer NACHBESSERN: in a chapter lesson with an insertion after `1.1`, restarted
/// sections `1.2` and `1.3` keep their shifted placeholder positions and `1.1+1` draws cleanly at
/// its reserved place without colliding with later sections.
#[test]
fn zwischen_in_chapter_keeps_placeholder_positions_and_draws_without_collision() {
    use crate::bretter::platz;
    let l = Lektion::neu(
        "Ziel: Z\nTitel: T\n1. [kapitel] A\n   - Eins\n   - Zwei\n   - Drei\n2. [kapitel] B\n   - Vier",
    );
    let n = crate::tafeln::neu(
        &l.v,
        "Abschnitt",
        crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
        None,
        &[],
        um(),
    )
    .unwrap();
    let tafel = crate::tafeln::schreiben(&l.v, &n).unwrap().id;
    let lege_tafel = |min: i64, id: &str, y: i32| {
        let el =
            json!({"art": "tafel", "id": id, "ziel": tafel, "x": 30, "y": y, "b": 96, "h": 54});
        crate::bretter::anhaengen(
            &l.v,
            &l.brett,
            json!({"art": "brett_lege", "wer": "tutor", "element": el})
                .as_object()
                .cloned()
                .unwrap(),
            Lektion::min(min),
        )
        .unwrap();
    };

    l.weiter(1);
    let t11 = Id::new().to_string();
    lege_tafel(2, &t11, 20);
    let t12 = Id::new().to_string();
    lege_tafel(3, &t12, 78);
    let t13 = Id::new().to_string();
    lege_tafel(4, &t13, 136);
    let neu = einfuegen(
        &l.v,
        &l.brett,
        1,
        Some(1),
        "Einschub unter 1.1",
        Lektion::min(5),
    )
    .unwrap();
    // Restart from `1.2` (`teil: 1`): `1.1` remains anchored while `1.2` and `1.3` are placeholders.
    l.neu_bauen(6, 0, Some(1));

    let st = stand(&l.v, &l.brett).unwrap().unwrap();
    assert_eq!(st.schritte[0].teile[0].weg.as_ref().unwrap().platz[1], 20.0);
    assert_eq!(st.zwischen[0].weg.platz, [30.0, 78.0, 96.0, 54.0]);
    assert_eq!(
        st.schritte[0].teile[1].weg.as_ref().unwrap().platz[1],
        142.0
    );
    assert_eq!(
        st.schritte[0].teile[2].weg.as_ref().unwrap().platz[1],
        200.0
    );

    let anker =
        super::zwischen::platz_zum_zeichnen(&l.v, &l.brett, neu.id.as_deref().unwrap()).unwrap();
    let bs = crate::bretter::lesen(&l.v, &l.brett).unwrap();
    let mut liegt = platz::liegt(&bs, &Default::default());
    liegt.extend(
        freigehalten(&l.v, &l.brett)
            .unwrap()
            .into_iter()
            .filter(|l| l.kiste != anker),
    );
    let mut gezeichnet = json!({"art": "rechnung", "id": Id::new().to_string(),
        "zeilen": [{"herkunft": "hergeleitet", "links": "$a$", "rechts": "$b$"}]});
    platz::lege_am(liegt, vec![gezeichnet.as_object_mut().unwrap()], anker).unwrap();
    assert_eq!(gezeichnet["y"].as_f64(), Some(78.0));
}

/// NO8: the tutor only names the tile; the core uncovers it, logs a tafel beside it as its next
/// version and makes it the tile; „Vorheriges unklar“ counts at the tile before, and the close
/// gets one line per tile that cost more than one go.
#[test]
fn fixed_tiles_are_shown_by_number_and_their_goes_counted() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(
        &v,
        &w,
        &plan_aus("Titel: Gauß\n1. Fluss\n2. Gesetz").unwrap(),
        um(),
    )
    .unwrap();
    let brett = b.kopf.id.clone();
    // The lesson has two tiles.
    assert!(gang::zeigen(&v, &brett, 3, "zeigen", None, um()).is_err());
    weiter(&v, &brett, um()).unwrap();
    let schreib =
        |e: Value| protokoll::schreibe(&v, e.as_object().cloned().unwrap(), um()).unwrap();
    let denkfrage = || {
        let frage = Id::new().to_string();
        schreib(
            json!({"art": "wb_frage", "brett": brett, "frage": frage, "text": "Wohin?",
            "optionen": [{"text": "a"}, {"text": "b"}], "richtig": [1], "plan": b.plan,
            "form": "denkfrage"}),
        );
        frage
    };
    let f1 = denkfrage();
    assert!(gang::stand(&v, &brett).unwrap()[0].verdeckt());
    let z_leer = stand_zeile(&v, &brett).unwrap().unwrap();
    assert!(z_leer.contains("LEERER PLATZHALTER"), "{z_leer}");
    assert!(gang::zeigen(&v, &brett, 1, "zeigen", None, um()).is_err());
    ein_block(&v, &brett);
    let z_liegt = stand_zeile(&v, &brett).unwrap().unwrap();
    assert!(!z_liegt.contains("LEERER PLATZHALTER"), "{z_liegt}");
    schreib(json!({"art": "wb_frage_beantwortet", "brett": brett, "frage": f1, "gewaehlt": 0}));
    gang::zeigen(&v, &brett, 1, "zeigen", None, um()).unwrap();
    assert!(!gang::stand(&v, &brett).unwrap()[0].verdeckt());
    weiter(&v, &brett, um()).unwrap();
    let f2 = denkfrage();
    schreib(
        json!({"art": "wb_frage_uebergangen", "brett": brett, "frage": f2, "vorher_unklar": true}),
    );
    // A tafel must lie on the board.
    assert!(gang::zeigen(&v, &brett, 1, "tafel", Some("fehlt"), um()).is_err());
    assert!(gang::zeigen(&v, &brett, 1, "wird_kachel", None, um()).is_err());
    ein_block(&v, &brett);
    let tafel = crate::bretter::lesen(&v, &brett).unwrap().elemente[0].element["id"]
        .as_str()
        .unwrap()
        .to_string();
    let satz = gang::zeigen(&v, &brett, 1, "tafel", Some(&tafel), um()).unwrap();
    assert!(satz.contains("Version 1"), "{satz}");
    gang::zeigen(&v, &brett, 1, "wird_kachel", None, um()).unwrap();
    let g = gang::stand(&v, &brett).unwrap();
    assert_eq!((g[0].anlaeufe, g[0].vorher_unklar), (3, 1));
    assert_eq!(g[0].fassung.as_deref(), Some(tafel.as_str()));
    assert!(g[1].verdeckt());
    let weg = stand(&v, &brett).unwrap().unwrap();
    assert!(weg.schritte[1]
        .weg
        .as_ref()
        .unwrap()
        .gang
        .as_ref()
        .unwrap()
        .verdeckt());
    let ende = weiter(&v, &brett, um()).unwrap();
    assert!(
        ende.contains("Kachel 1: 3 Anläufe, einmal bei der nächsten Frage noch nicht klar"),
        "{ende}"
    );
}

/// NO8b: when a tafel becomes the tile, it takes the tile's place on the board and the old tile
/// goes where the tafel was, as the earlier version; the way names the tafel as main tile.
/// `trocken` checks the number without writing.
#[test]
fn a_tafel_takes_the_place_of_its_tile_and_the_old_one_stays_beside() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(
        &v,
        &w,
        &plan_aus("Titel: Gauß\n1. Fluss\n2. Gesetz").unwrap(),
        um(),
    )
    .unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    assert!(gang::pruefen(&v, &brett, 5, "zeigen", None).is_err());
    ein_block(&v, &brett);
    let tafel = Id::new().to_string();
    let lege = json!({"art": "brett_lege", "wer": "tutor", "element": {"art": "text",
        "id": tafel, "x": 120, "y": 0, "text": "Anders erklärt."}});
    crate::bretter::anhaengen(&v, &brett, lege.as_object().cloned().unwrap(), um()).unwrap();
    let st = crate::bretter::lesen(&v, &brett).unwrap();
    let ort = |st: &crate::bretter::BrettStand, id: &str| {
        let el = &st
            .elemente
            .iter()
            .find(|l| l.element["id"] == id)
            .unwrap()
            .element;
        (el["x"].as_f64().unwrap(), el["y"].as_f64().unwrap())
    };
    let alt = st
        .elemente
        .iter()
        .find(|l| l.element["id"] != tafel.as_str())
        .unwrap()
        .element["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (vorher_alt, vorher_tafel) = (ort(&st, &alt), ort(&st, &tafel));
    gang::zeigen(&v, &brett, 1, "tafel", Some(&tafel), um()).unwrap();
    gang::zeigen(&v, &brett, 1, "wird_kachel", None, um()).unwrap();
    let st = crate::bretter::lesen(&v, &brett).unwrap();
    assert_eq!(ort(&st, &tafel), vorher_alt);
    assert_eq!(ort(&st, &alt), vorher_tafel);
    let weg = stand(&v, &brett).unwrap().unwrap();
    let w0 = weg.schritte[0].weg.as_ref().unwrap();
    assert_eq!(w0.hauptkachel.as_deref(), Some(tafel.as_str()));
    assert_eq!(
        w0.gang.as_ref().unwrap().fruehere,
        std::slice::from_ref(&alt)
    );
    // `vorher` is in the log line itself (Prüfer #280, Kann 1: the line first, then the swap).
    let log = protokoll::lesen(&v, Some(&brett)).unwrap();
    let zeile = log.iter().rev().find(|e| e["art"] == "wb_kachel").unwrap();
    assert_eq!(
        (zeile["tat"].as_str(), zeile["vorher"].as_str()),
        (Some("wird_kachel"), Some(alt.as_str()))
    );
}

/// Karte 3482: `kachel_zeigen` must clear Matrix-Raster `aufdecken: true` on the tile itself,
/// refuse to claim an unlaid tile (without `denkfrage`) was uncovered, and `stand_zeile` must
/// flag covered tiles so the tutor calls `kachel_zeigen` instead of claiming it in prose.
#[test]
fn kachel_zeigen_clears_matrix_aufdecken_and_rejects_missing_tile() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Vergleich".into(),
        stil: stil(),
    };
    let b = beginne(
        &v,
        &w,
        &plan_aus("Titel: Vergleich\n1. Links vs. Rechts\n2. Anwendung").unwrap(),
        um(),
    )
    .unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();

    // Without a laid tile and without a denkfrage, `zeigen` must fail instead of claiming success.
    let err = gang::zeigen(&v, &brett, 1, "zeigen", None, um())
        .unwrap_err()
        .to_string();
    assert!(err.contains("liegt noch nicht auf dem Whiteboard"), "{err}");

    // Lay tile 1 with Matrix-Raster `aufdecken: true`.
    ein_block(&v, &brett);
    let haupt = crate::bretter::lesen(&v, &brett).unwrap().elemente[0].element["id"]
        .as_str()
        .unwrap()
        .to_string();
    let aendere = json!({
        "art": "brett_aendere",
        "wer": "tutor",
        "id": haupt,
        "felder": {"aufdecken": true}
    });
    crate::bretter::anhaengen(&v, &brett, aendere.as_object().cloned().unwrap(), um()).unwrap();

    // `stand_zeile` must report Kachel 1 as covered and require `kachel_zeigen`.
    let zeile_vor = stand_zeile(&v, &brett).unwrap().unwrap();
    assert!(
        zeile_vor.contains("Verdeckt: Kachel 1") && zeile_vor.contains("`kachel_zeigen`"),
        "{zeile_vor}"
    );

    // Uncovering via `gang::zeigen` must clear `aufdecken` on the board element too.
    let satz = gang::zeigen(&v, &brett, 1, "zeigen", None, um()).unwrap();
    assert!(satz.contains("Kachel 1 ist aufgedeckt"), "{satz}");
    let st = crate::bretter::lesen(&v, &brett).unwrap();
    let el = &st
        .elemente
        .iter()
        .find(|l| l.element["id"] == haupt)
        .unwrap()
        .element;
    assert!(
        !el.contains_key("aufdecken"),
        "aufdecken must be cleared on board element: {el:?}"
    );

    // After uncovering, `stand_zeile` no longer lists Kachel 1 as covered.
    let zeile_nach = stand_zeile(&v, &brett).unwrap().unwrap();
    assert!(!zeile_nach.contains("Verdeckt:"), "{zeile_nach}");

    // Step 2 with both Matrix `aufdecken: true` and a denkfrage: answering the denkfrage right
    // sets `gang.aufgedeckt = true` without `brett_aendere`, so `stand_zeile` must also stop
    // reporting Kachel 2 as covered (in sync with `BrettFlaeche`).
    weiter(&v, &brett, um()).unwrap();
    ein_block(&v, &brett);
    let haupt2 = crate::bretter::lesen(&v, &brett)
        .unwrap()
        .elemente
        .last()
        .unwrap()
        .element["id"]
        .as_str()
        .unwrap()
        .to_string();
    let aendere2 = json!({
        "art": "brett_aendere",
        "wer": "tutor",
        "id": haupt2,
        "felder": {"aufdecken": true}
    });
    crate::bretter::anhaengen(&v, &brett, aendere2.as_object().cloned().unwrap(), um()).unwrap();
    let f2 = Id::new().to_string();
    protokoll::schreibe(
        &v,
        json!({
            "art": "wb_frage",
            "brett": brett,
            "frage": f2,
            "text": "Warum?",
            "optionen": [{"text": "a"}, {"text": "b"}],
            "richtig": [1],
            "plan": b.plan,
            "form": "denkfrage"
        })
        .as_object()
        .cloned()
        .unwrap(),
        um(),
    )
    .unwrap();
    assert!(stand_zeile(&v, &brett)
        .unwrap()
        .unwrap()
        .contains("Verdeckt: Kachel 2"));
    protokoll::schreibe(
        &v,
        json!({
            "art": "wb_frage_beantwortet",
            "brett": brett,
            "frage": f2,
            "gewaehlt": 1,
            "richtig": true
        })
        .as_object()
        .cloned()
        .unwrap(),
        um(),
    )
    .unwrap();
    let zeile_antwort = stand_zeile(&v, &brett).unwrap().unwrap();
    assert!(!zeile_antwort.contains("Verdeckt:"), "{zeile_antwort}");
}

#[test]
fn preparation_prompt_anchors_didactic_structure_for_step_one_and_comparisons() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        was: "Plancksches Strahlungsgesetz".into(),
        stil: stil(),
        bereiche: Vec::new(),
    };
    let a = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(a.contains("Einstieg/Motivation"), "{a}");
    assert!(a.contains("Symbol-Legende vor der ersten Formel"), "{a}");
    assert!(a.contains("Vergleich"), "{a}");
    assert!(a.contains("Beobachtung/Experiment"), "{a}");
}

#[test]
fn geraten_einstieg_answer_prevents_sitzen_and_reports_unsure() {
    let (_d, _dr, v, _vid) = vault();
    let mut p = plan_aus(
        "Titel: Lagrange\n1. Wirkungsprinzip\n   - Variation\n2. Zwangsbedingungen\n\
         F1: Was ist L? | T - V | T + V\n\
         F2: Wofür steht lambda? | Zwangsbedingung | Energie",
    )
    .unwrap();
    // Both picked right, but Q1 was marked „War geraten / Unsicher“.
    p.fragen[0].gewaehlt = Some(p.fragen[0].richtig);
    p.fragen[0].geraten = true;
    p.fragen[1].gewaehlt = Some(p.fragen[1].richtig);

    let w = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        was: "Lagrange".into(),
        stil: stil(),
        bereiche: Vec::new(),
    };
    let b = beginne(&v, &w, &p, um()).unwrap();
    let l = lauf(&v, &b.kopf.id).unwrap().unwrap();
    // Step 0 (guessed) must NOT be in sitzen and keeps its sub-step; step 1 (confident) is in sitzen.
    assert_eq!(l.sitzen, vec![1]);
    assert_eq!(l.schritte[0].teile.len(), 1);

    let start = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(
        start.contains("richtig, aber geraten / unsicher"),
        "expected unsure note in first Go prompt: {start}"
    );
    assert!(
        !start.contains("auf dem neuen Whiteboard"),
        "lesson Go prompt must not say 'auf dem neuen Whiteboard': {start}"
    );
}

#[test]
fn im_chat_auswahl_respects_unberuehrt_pdfs_and_tutor_read_lock() {
    let (_d, dr, v, vid) = vault();
    // 1. Held-back exam PDF must be rejected even when named explicitly in `auswahl`.
    let p = v
        .root()
        .join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/pruefungen");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.parent().unwrap().join("fach.md"),
        "---\nid: 01M61H2CE45YKR6N0PCTWSMM3C\ntyp: fach\nschema: 1\ntitel: Mechanik\nkurz: TM\n---\n",
    )
    .unwrap();
    std::fs::write(
        p.join("alt.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nlink: Elektrostatik.pdf\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();
    let wahl = vec!["T3/Skriptum/Elektrostatik.pdf".to_string()];
    assert!(im_chat(&v, Some("T3"), "Elektrostatik", "start", Some(&wahl), um()).is_err());

    // 2. Folder with tutor read lock off must be rejected in `auswahl`.
    let privat = dr.path().join("T3/Privat/Notiz.md");
    std::fs::create_dir_all(privat.parent().unwrap()).unwrap();
    std::fs::write(&privat, "Geheim\n").unwrap();
    dateien::einlesen(&v, vid).unwrap();
    dateien::schalter_setzen(&v, vid, "T3/Privat", dateien::Schalter::Lesen, false).unwrap();
    let wahl_privat = vec!["T3/Privat/Notiz.md".to_string()];
    assert!(im_chat(&v, Some("T3"), "Notiz", "start", Some(&wahl_privat), um()).is_err());
}

#[test]
fn an_unanswered_einstieg_question_does_not_panic_on_first_weiter() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
        bereiche: Vec::new(),
    };
    let mut p = plan_aus(
        "Titel: Gauß\n1. Fluss\n2. Gesetz\n\
         F1: Frage eins? | richtig | falsch\n\
         F2: Frage zwei? | richtig | falsch",
    )
    .unwrap();
    // First question answered, second left open -> wb_frage_uebergangen without `weiss_nicht`.
    p.fragen[0].gewaehlt = Some(p.fragen[0].richtig);
    let b = beginne(&v, &w, &p, um()).unwrap();
    let auftrag = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(auftrag.contains("offen gelassen"), "{auftrag}");
}

#[test]
fn lauf_handles_wb_schritt_missing_schritt_key() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
        bereiche: Vec::new(),
    };
    let p = plan_aus("Titel: Gauß\n1. Fluss\n2. Gesetz").unwrap();
    let b = beginne(&v, &w, &p, um()).unwrap();
    let plan_id = lauf(&v, &b.kopf.id).unwrap().unwrap().plan;
    let mut e = json!({"art": "wb_schritt", "brett": b.kopf.id, "plan": plan_id})
        .as_object()
        .unwrap()
        .clone();
    e.insert("t".into(), "2026-12-06T10:01:00+01:00".into());
    crate::log::append(&v.path(protokoll::ORDNER), "pc", e).unwrap();

    let l = lauf(&v, &b.kopf.id).unwrap().unwrap();
    assert_eq!(l.bei, None);
}

#[test]
fn freigehalten_schuetzt_alle_abschnitte_einer_kapitel_lektion() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        was: "Felder".into(),
        stil: stil(),
        bereiche: Vec::new(),
    };
    let p = plan_aus(
        "Ziel: Felder berechnen\nTitel: T\n1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n2. [kapitel] Magnetostatik\n   - Strom\n   - Feld",
    )
    .unwrap();
    let b = beginne(&v, &w, &p, um()).unwrap();
    let frei = freigehalten(&v, &b.kopf.id).unwrap();
    assert_eq!(
        frei.len(),
        4,
        "all four sections 1.1, 1.2, 2.1, 2.2 must stay reserved"
    );
}

#[test]
fn zwischen_nach_kapitel_ohne_abschnitte_erscheint_im_weg() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        cortex: None,
        quellen: Vec::new(),
        was: "Felder".into(),
        stil: stil(),
        bereiche: Vec::new(),
    };
    let p = plan_aus(
        "Ziel: Felder\nTitel: T\n1. [kapitel] Elektrostatik\n   - Ladung\n2. [kapitel] Magnetostatik",
    )
    .unwrap();
    let b = beginne(&v, &w, &p, um()).unwrap();
    let neu = einfuegen(&v, &b.kopf.id, 2, None, "Zusatz", um()).unwrap();
    assert_eq!(neu.weg.nummer, "2+1");
    let st = stand(&v, &b.kopf.id).unwrap().unwrap();
    assert_eq!(st.zwischen.len(), 1);
    assert_eq!(st.zwischen[0].id, neu.id);
}

#[test]
fn lehre_zeile_distinguishes_dot_numbered_tasks() {
    let p = plan_aus(
        "Titel: Blatt 9\n\
         1. Aufgabe 9.1: Magnetfeld\n\
         2. Aufgabe 9.2: Induktion\n\
         Aufgabe 9.1: Angaben: I, r; Merkmal: Biot-Savart; Falle: Richtung verwechselt\n\
         Aufgabe 9.2: Angaben: B(t), A; Merkmal: Faraday; Falle: Minuszeichen vergessen",
    )
    .unwrap();
    assert_eq!(p.schritte.len(), 2);
    assert_eq!(p.schritte[0].merkmal.as_deref(), Some("Biot-Savart"));
    assert_eq!(p.schritte[0].falle.as_deref(), Some("Richtung verwechselt"));
    assert_eq!(p.schritte[1].merkmal.as_deref(), Some("Faraday"));
    assert_eq!(
        p.schritte[1].falle.as_deref(),
        Some("Minuszeichen vergessen")
    );
}

/// #2013: image sources (`.png`/`.jpg`/`.webp`) are loaded, downscaled to at most 1568 px,
/// and attached as real Vision payloads instead of silently reporting read with empty text.
#[test]
fn preparing_loads_and_scales_image_source_as_vision_attachment() {
    let (_d, dr, v, vid) = vault();
    let gross = image::RgbImage::from_pixel(2000, 1000, image::Rgb([12, 34, 56]));
    let bytes = crate::blick::als_png(&gross).unwrap();
    std::fs::write(dr.path().join("T3/Bild.png"), &bytes).unwrap();
    let bild_id = kennung(&v, vid, "T3/Bild.png");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![bild_id.clone()],
        was: "Optik-Applet".into(),
        stil: stil(),
    };
    let mut gemeldet = Vec::new();
    let vb = vorbereiten(&v, &w, um(), |z| gemeldet.push(z.to_string())).unwrap();
    assert_eq!(gemeldet, ["Bild.png gelesen"]);
    assert_eq!(vb.gelesen, ["Bild.png gelesen"]);
    assert!(vb.auftrag.contains("als Bildanhang beigefügt"));
    assert_eq!(vb.bilder.len(), 1);
    assert_eq!(vb.bilder[0].medientyp, "image/png");
    let dekodiert = crate::bruecke::base64_lesen(&vb.bilder[0].daten).unwrap();
    let geladen = image::load_from_memory(&dekodiert).unwrap();
    assert_eq!(geladen.width(), crate::handschrift::MAX_KANTE);
    assert_eq!(geladen.height(), 784);

    // Same image works as an exercise sheet in `uebung::vorbereiten`.
    let uw = crate::bretter::uebung::UebungWunsch {
        cortex: Some("T3".into()),
        blatt: bild_id,
        aufgaben: Vec::new(),
        theorie_zuerst: false,
        selbst: false,
        pruefung: None,
        erzeugen: false,
        vorwissen: None,
        schreibort: crate::bretter::uebung::Schreibort::App,
    };
    let uv = crate::bretter::uebung::vorbereiten(&v, &uw).unwrap();
    assert_eq!(uv.gelesen, ["Bild.png gelesen"]);
    assert!(uv.auftrag.contains("als Bildanhang beigefügt"));
    assert_eq!(uv.bilder.len(), 1);
    assert_eq!(uv.bilder[0].medientyp, "image/png");
}

/// #2013: a broken/unreadable image source must fail clearly and never log or report `… gelesen`.
#[test]
fn preparing_rejects_broken_image_source_without_claiming_read() {
    let (_d, _dr, v, vid) = vault();
    // `vault()` writes literal bytes `"png"` to `T3/Bild.png` — not a valid PNG header.
    let bild_id = kennung(&v, vid, "T3/Bild.png");
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![bild_id.clone()],
        was: "Optik".into(),
        stil: stil(),
    };
    let mut gemeldet = Vec::new();
    let err = vorbereiten(&v, &w, um(), |z| gemeldet.push(z.to_string())).unwrap_err();
    assert!(err.to_string().contains("Bild.png"), "{err}");
    assert!(gemeldet.is_empty(), "must not report read: {gemeldet:?}");
    assert!(protokoll::lesen(&v, None).unwrap().is_empty());

    let uw = crate::bretter::uebung::UebungWunsch {
        cortex: Some("T3".into()),
        blatt: bild_id,
        aufgaben: Vec::new(),
        theorie_zuerst: false,
        selbst: false,
        pruefung: None,
        erzeugen: false,
        vorwissen: None,
        schreibort: crate::bretter::uebung::Schreibort::App,
    };
    assert!(crate::bretter::uebung::vorbereiten(&v, &uw).is_err());
}

/// FL7a (#2119): preparation asks for `Erklär-Auftrag:`, the plan stores it optionally in
/// `Lehrskizze`, `beginne` logs it into `wb_skizze`, `stand` exposes it, step 1 announces it
/// before tile 1, and the closing order revisits the exact same task as a Feynman check.
#[test]
fn fl7a_erklaer_auftrag_roundtrip_start_and_feynman_end() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: vec![kennung(&v, vid, "T3/Skriptum/Elektrostatik.pdf")],
        was: "Kapitel 2, Gaußsches Gesetz".into(),
        stil: stil(),
    };
    let auftrag = vorbereiten(&v, &w, um(), |_| {}).unwrap().auftrag;
    assert!(auftrag.contains("Erklär-Auftrag:"), "{auftrag}");

    let text = "Ziel: Feld einer Linienladung berechnen\n\
         Start: Fluss einer Punktladung\n\
         Hürde: Deckelfluss mitrechnen\n\
         Bild: Zylinder um die Linie\n\
         Beispiel: Linienladung | Ebene\n\
         Probe: Feld einer Ebene berechnen\n\
         Erklär-Auftrag: Am Ende erklärst du mir in 90 Sekunden, warum die Zylinderdeckel beim Gauß-Gesetz nichts beitragen.\n\
         Titel: Gaußsches Gesetz\n\
         1. [bild] Symmetrie\n\
         2. Gesetz anwenden";
    let plan = plan_aus(text).unwrap();
    let ea = "Am Ende erklärst du mir in 90 Sekunden, warum die Zylinderdeckel beim Gauß-Gesetz nichts beitragen.";
    assert_eq!(
        plan.skizze
            .as_ref()
            .and_then(|k| k.erklaer_auftrag.as_deref()),
        Some(ea)
    );
    // ASCII spelling `Erklaer-Auftrag:` is accepted as well.
    let ascii = plan_aus(
        "Ziel: Ziel\nErklaer-Auftrag: Am Ende erklärst du in 90 Sekunden das Prinzip.\nTitel: T\n1. Schritt",
    )
    .unwrap();
    assert_eq!(
        ascii
            .skizze
            .as_ref()
            .and_then(|k| k.erklaer_auftrag.as_deref()),
        Some("Am Ende erklärst du in 90 Sekunden das Prinzip.")
    );

    // Backwards compatibility: existing plans without `erklaer_auftrag` deserialize and omit it.
    let alt: LektionPlan = serde_json::from_value(json!({
        "titel": "Alt",
        "schritte": [{"titel": "Eins"}],
        "skizze": {"ziel": "Etwas können"}
    }))
    .unwrap();
    assert!(alt.skizze.as_ref().unwrap().erklaer_auftrag.is_none());
    assert!(serde_json::to_value(&alt).unwrap()["skizze"]
        .get("erklaer_auftrag")
        .is_none());

    // `beginne` writes `erklaer_auftrag` to `wb_skizze`, `stand` exposes it, step 1 announces it
    // before tile 1, and closing asks the exact same task as a Feynman check.
    let b = beginne(&v, &w, &plan, um()).unwrap();
    let log = protokoll::lesen(&v, Some(&b.kopf.id)).unwrap();
    let sk = log.iter().find(|e| e["art"] == "wb_skizze").unwrap();
    assert_eq!(sk["erklaer_auftrag"], ea);

    let st = stand(&v, &b.kopf.id).unwrap().unwrap();
    assert_eq!(st.erklaer_auftrag.as_deref(), Some(ea));

    let a1 = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(a1.contains("vor Kachel 1"), "{a1}");
    assert!(a1.contains(ea), "{a1}");

    let _a2 = weiter(&v, &b.kopf.id, um()).unwrap();
    let ende = weiter(&v, &b.kopf.id, um()).unwrap();
    assert!(ende.contains("Feynman-Check"), "{ende}");
    assert!(ende.contains("„feynman“"), "{ende}");
    assert!(ende.contains(ea), "{ende}");
    assert!(
        ende.find(ea).unwrap() < ende.find("`abschluss_festhalten`").unwrap(),
        "{ende}"
    );
}

/// SL2239 (#2239): stopping a lesson and resuming the next day preserves the exact chapter/section
/// position and explicitly tells the tutor (both in `stand_zeile` and in `weiter`/`nochmal` orders)
/// not to repeat or fast-forward already completed chapters.
#[test]
fn fortsetzen_am_naechsten_tag_bewahrt_stand_und_verbietet_schnellvorlauf() {
    let l = Lektion::neu(
        "Ziel: Z\nTitel: Elektrodynamik\n\
         1. [kapitel] Elektrostatik\n   - Ladung\n   - Feld\n\
         2. [kapitel] Magnetostatik\n   - Lorentz\n   - Ampère\n\
         3. [kapitel] Induktion\n   - Faraday",
    );
    // Day 1: finish chapter 1 (1.1, 1.2) and begin chapter 2 section 1 (2.1).
    let a1 = weiter(&l.v, &l.brett, um()).unwrap();
    assert!(!a1.contains("Bereits erledigt:"), "{a1}");
    let _a2 = weiter(&l.v, &l.brett, um() + chrono::Duration::minutes(5)).unwrap();
    let _a3 = weiter(&l.v, &l.brett, um() + chrono::Duration::minutes(10)).unwrap();

    // Day 2: reopen and check exact state + context line + next order.
    let naechster_tag = um() + chrono::Duration::days(1);
    let st = stand(&l.v, &l.brett).unwrap().unwrap();
    assert!(!st.fertig);
    assert_eq!(st.schritte[0].stand, TutorPlanStand::Besucht);
    assert_eq!(st.schritte[1].stand, TutorPlanStand::Aktuell);
    assert_eq!(st.schritte[1].teile[0].stand, TutorPlanStand::Aktuell);
    assert_eq!(st.schritte[1].teile[1].stand, TutorPlanStand::Kommend);
    assert_eq!(st.schritte[2].stand, TutorPlanStand::Kommend);

    let zeile = stand_zeile(&l.v, &l.brett).unwrap().unwrap();
    assert!(
        zeile.contains("jetzt Schritt 2 von 3: „Magnetostatik“"),
        "{zeile}"
    );
    assert!(zeile.contains("Abschnitt „Lorentz“"), "{zeile}");
    assert!(zeile.contains("an Kachel 2.1"), "{zeile}");
    assert!(zeile.contains("Schon erklärt: „Elektrostatik“"), "{zeile}");
    assert!(zeile.contains("Schnellvorlauf"), "{zeile}");
    assert!(zeile.contains("NICHT"), "{zeile}");

    let a4 = weiter(&l.v, &l.brett, naechster_tag).unwrap();
    assert!(
        a4.contains("Schritt 2 von 3: „Magnetostatik“, Teil 2 von 2: „Ampère“"),
        "{a4}"
    );
    assert!(
        a4.contains("Bereits erledigt: „Elektrostatik“, „Magnetostatik – Lorentz“."),
        "{a4}"
    );
    assert!(a4.contains("Schnellvorlauf"), "{a4}");
    assert!(a4.contains("NICHT"), "{a4}");
}

/// SL2239 (#2239): jumping to a chosen chapter via `ab_punkt` (even from a finished lesson or
/// next day) starts directly at that chapter and forbids fast-forwarding earlier chapters.
#[test]
fn gezielter_wiedereinstieg_ab_kapitel_ueberspringt_erledigte_ohne_schnellvorlauf() {
    use super::ab::{ab_punkt, WegBefehl};

    let l = Lektion::neu(
        "Ziel: Z\nTitel: Quantenmechanik\n\
         1. Wellenfunktion\n\
         2. Operatoren\n\
         3. Eigenwerte",
    );
    // Finish the whole lesson on Day 1.
    for m in 0..4 {
        weiter(&l.v, &l.brett, um() + chrono::Duration::minutes(m)).unwrap();
    }
    assert!(stand(&l.v, &l.brett).unwrap().unwrap().fertig);

    // Day 2: jump directly to chapter 3.
    let naechster_tag = um() + chrono::Duration::days(1);
    ab_punkt(
        &l.v,
        &l.brett,
        WegBefehl {
            nummer: 3,
            nochmal: true,
            abschnitt: None,
        },
        naechster_tag,
    )
    .unwrap();
    let st = stand(&l.v, &l.brett).unwrap().unwrap();
    assert!(!st.fertig);
    assert_eq!(st.schritte[0].stand, TutorPlanStand::Besucht);
    assert_eq!(st.schritte[1].stand, TutorPlanStand::Besucht);
    assert_eq!(st.schritte[2].stand, TutorPlanStand::Aktuell);

    let a = nochmal(&l.v, &l.brett).unwrap();
    assert!(a.contains("Schritt 3 von 3: „Eigenwerte“"), "{a}");
    assert!(
        a.contains("Bereits erledigt: „Wellenfunktion“, „Operatoren“."),
        "{a}"
    );
    assert!(a.contains("Schnellvorlauf"), "{a}");
}

#[test]
fn lauf_ignores_out_of_bounds_schritt_and_teil_from_log() {
    let l = Lektion::neu(
        "Ziel: Z\nTitel: Optik\n\
         1. Brechung\n   - a) Snellius",
    );
    let plan_id = lauf(&l.v, &l.brett).unwrap().unwrap().plan;
    let schreibe_schritt = |e: Value, min: i64| {
        let mut m = e.as_object().unwrap().clone();
        m.insert("brett".into(), l.brett.clone().into());
        m.insert("plan".into(), plan_id.clone().into());
        m.insert(
            "t".into(),
            (um() + chrono::Duration::minutes(min)).to_rfc3339().into(),
        );
        crate::log::append(&l.v.path(protokoll::ORDNER), "pc", m).unwrap();
    };

    // Out-of-bounds `schritt` must yield `bei == None` instead of panicking later.
    schreibe_schritt(json!({"art": "wb_schritt", "schritt": 99}), 1);
    assert_eq!(lauf(&l.v, &l.brett).unwrap().unwrap().bei, None);

    // Valid `schritt` with out-of-bounds `teil` must also yield `bei == None`.
    schreibe_schritt(json!({"art": "wb_schritt", "schritt": 0, "teil": 99}), 2);
    assert_eq!(lauf(&l.v, &l.brett).unwrap().unwrap().bei, None);

    // Valid `schritt` and `teil` still work.
    schreibe_schritt(json!({"art": "wb_schritt", "schritt": 0, "teil": 0}), 3);
    assert_eq!(
        lauf(&l.v, &l.brett).unwrap().unwrap().bei,
        Some((0, Some(0)))
    );
}

/// A source is found by name or by path, whichever separator either side uses; a path into
/// another folder never falls back to the name.
#[test]
fn a_chosen_source_matches_with_both_separators() {
    let quelle = |datei: &str, pfad: &str| LektionQuelle {
        datei: datei.into(),
        pfad: pfad.into(),
        gewaehlt: true,
        dateiart: None,
    };
    let kandidaten = [
        quelle("a", "T3/Skript.pdf"),
        quelle("b", r"C:\Uni\T3\Blatt 10.pdf"),
        quelle("c", r"T3\Übung/Blatt 11.pdf"),
    ];
    let finde = |wahl: &str| finde_quelle(&kandidaten, wahl).map(|q| q.datei.as_str());
    for (wahl, datei) in [
        ("Skript.pdf", "a"),
        ("T3/Skript.pdf", "a"),
        (r"T3\Skript.pdf", "a"),
        ("Blatt 10.pdf", "b"),
        (r"C:\Uni\T3\Blatt 10.pdf", "b"),
        ("C:/Uni/T3/Blatt 10.pdf", "b"),
        ("Blatt 11.pdf", "c"),
        (r"T3\Übung\Blatt 11.pdf", "c"),
    ] {
        assert_eq!(finde(wahl), Some(datei), "{wahl}");
    }
    assert_eq!(finde(r"T4\Skript.pdf"), None);
}

#[test]
fn vorbereiten_and_auftrag_mandate_2d_matrix_raster_and_tile_kinds() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Elektrostatik".into(),
        stil: stil(),
    };
    let vorb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    for wort in [
        "Matrix-Raster",
        "col",
        "row",
        "spanB",
        "spanH",
        "1×1",
        "2×1",
        "1×2",
        "2×2",
        "2×3",
        "abfrage",
        "feynman",
        "anwendung",
        "rechenrahmen",
        "aufdecken",
        "kopie",
        "dreid",
        "560×440",
        "1160×440",
        "560×920",
        "1160×920",
        "1160×1400",
    ] {
        assert!(
            vorb.auftrag.contains(wort),
            "vorbereiten.auftrag fehlt `{wort}`"
        );
    }

    let plan_text = "Ziel: Gaußsches Gesetz anwenden\nTitel: Gauß\n\
        1. [einstieg] Fluss\n\
        2. [bild] Feldlinien\n\
        3. [beispiel] Kugel\n\
        4. [probe] Check";
    let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
    let auftrag = weiter(&v, &b.kopf.id, um()).unwrap();
    for wort in [
        "Matrix-Raster",
        "raster",
        "col",
        "row",
        "spanB",
        "spanH",
        "buchstabe",
        "feynman",
        "anwendung",
        "rechenrahmen",
        "aufdecken",
        "kopie",
        "dreid",
    ] {
        assert!(auftrag.contains(wort), "auftrag fehlt `{wort}`: {auftrag}");
    }
    let st = stand(&v, &b.kopf.id).unwrap().unwrap();
    let m0 = st.schritte[0]
        .weg
        .as_ref()
        .unwrap()
        .matrix
        .as_ref()
        .unwrap();
    assert_eq!(
        (m0.col, m0.row, m0.span_b, m0.span_h),
        (Some(0), Some(0), Some(2), Some(1))
    );
    assert_eq!(m0.buchstabe.as_deref(), Some("A"));
}

#[test]
fn matrix_lesson_with_varied_tile_kinds_passes_assembler_abgleich() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let plan_text = "Ziel: Gauß anwenden\nTitel: Gauß Matrix\n\
        1. [einstieg] Überblick\n\
        2. [bild] Feld in 3D\n\
        3. [beispiel] Vollkugel\n\
        4. [probe] Feynman-Check";
    let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    let lege_matrix = |el: Value| {
        let st = crate::bretter::lesen(&v, &brett).unwrap();
        let liegt = crate::bretter::platz::liegt(&st, &Default::default());
        let mut obj = el.as_object().unwrap().clone();
        crate::bretter::platz::lege(liegt, vec![&mut obj]).unwrap();
        let ev = json!({"art": "brett_lege", "wer": "tutor", "element": obj});
        crate::bretter::anhaengen(&v, &brett, ev.as_object().cloned().unwrap(), um()).unwrap();
    };
    let tafel = {
        let n = crate::tafeln::neu(
            &v,
            "Überblick",
            crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
            None,
            &[],
            um(),
        )
        .unwrap();
        crate::tafeln::schreiben(&v, &n).unwrap().id
    };
    // 2×1 intro banner
    lege_matrix(json!({
        "art": "tafel", "id": Id::new().to_string(), "ziel": tafel,
        "raster": "Lektion", "col": 0, "row": 0, "spanB": 2, "spanH": 1, "buchstabe": "A"
    }));
    // 2×2 3D visual
    lege_matrix(json!({
        "art": "dreid", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 2, "row": 0, "spanB": 2, "spanH": 2, "buchstabe": "B",
        "koerper": [{"form": "kugel", "ort": [0, 0, 0], "mass": [1, 1, 1]}]
    }));
    // 1×2 application/example card
    lege_matrix(json!({
        "art": "anwendung", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 0, "row": 1, "spanB": 1, "spanH": 2, "buchstabe": "C",
        "titel": "Faraday-Käfig", "text": "Im Inneren verschwindet das Feld."
    }));
    // 1×1 popup-copy tile
    lege_matrix(json!({
        "art": "kopie", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 1, "row": 1, "spanB": 1, "spanH": 1, "buchstabe": "D",
        "popup": "einstieg", "titel": "Kurz-Check"
    }));
    // 2×2 calculation frame sharing one cell (formel + rechnung)
    lege_matrix(json!({
        "art": "formel", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 2, "row": 2, "spanB": 2, "spanH": 2,
        "rechenrahmen": "gauss-1", "formel": "$Q = \\rho V$", "herkunft": "hergeleitet"
    }));
    lege_matrix(json!({
        "art": "rechnung", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 2, "row": 2, "spanB": 2, "spanH": 2,
        "rechenrahmen": "gauss-1", "titel": "Vollkugel",
        "zeilen": [{"links": "$E \\cdot 4\\pi r^2$", "rechts": "$Q/\\varepsilon_0$", "herkunft": "hergeleitet"}]
    }));
    // 2×2 Feynman check, covered until tapped
    lege_matrix(json!({
        "art": "abfrage", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 0, "row": 3, "spanB": 2, "spanH": 2,
        "buchstabe": "E", "aufdecken": true, "abfrage": "feynman", "titel": "Erklär es einfach",
        "daten": {"thema": "Gauß-Gesetz", "kernpunkte": ["Fluss = Ladung / ε₀"]}
    }));

    let ab = crate::assembler_abgleich::abgleich(&v, &brett).unwrap();
    assert!(ab.ok, "{:?}", ab.befunde);
    assert!(ab.befunde.is_empty(), "{:?}", ab.befunde);
    assert_eq!(ab.matrix_kacheln, 7);
    assert_eq!(ab.raster, ["Lektion"]);
    let st = stand(&v, &brett).unwrap().unwrap();
    let p0 = st.schritte[0].weg.as_ref().unwrap().platz;
    let p1 = st.schritte[1].weg.as_ref().unwrap().platz;
    let p2 = st.schritte[2].weg.as_ref().unwrap().platz;
    // Unlaid steps follow the 2D Matrix-Raster (never stacked strictly in one column)
    // and move into free cells so they never overlap the 7 already-laid tiles.
    assert_ne!(p1[0], p0[0], "p0={p0:?} p1={p1:?}");
    assert!(p2[1] > p0[1], "p0={p0:?} p2={p2:?}");
    let bs = crate::bretter::lesen(&v, &brett).unwrap();
    let belegt = crate::bretter::platz::liegt(&bs, &Default::default());
    let ueberlappt = |a: [f64; 4], b: [f64; 4]| {
        a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
    };
    for (i, p) in [p0, p1, p2].into_iter().enumerate() {
        for l in &belegt {
            assert!(
                !ueberlappt(p, l.kiste),
                "unlaid step {i} {p:?} overlaps laid tile {} {:?}",
                l.id,
                l.kiste
            );
        }
    }
}

#[test]
fn nochmal_auftrag_skips_occupied_matrix_cell_and_passes_platz_lege() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Elektrostatik".into(),
        stil: stil(),
    };
    let plan_text = "Ziel: Feld berechnen\nTitel: Feld\n\
        1. [einstieg] Start\n\
        2. [bild] Feldlinien\n\
        3. [kern] Gesetz\n\
        4. [probe] Check";
    let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    weiter(&v, &brett, um()).unwrap();
    // Place step 2's tile in its originally planned cell (col 2, row 0, 2×2).
    let st = crate::bretter::lesen(&v, &brett).unwrap();
    let liegt = crate::bretter::platz::liegt(&st, &Default::default());
    let mut alt_el = json!({
        "art": "anwendung", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 2, "row": 0, "spanB": 2, "spanH": 2,
        "titel": "Alt", "text": "Schon da."
    })
    .as_object()
    .unwrap()
    .clone();
    crate::bretter::platz::lege(liegt, vec![&mut alt_el]).unwrap();
    crate::bretter::anhaengen(
        &v,
        &brett,
        json!({"art": "brett_lege", "wer": "tutor", "element": alt_el})
            .as_object()
            .cloned()
            .unwrap(),
        um(),
    )
    .unwrap();

    let auftrag_text = nochmal(&v, &brett).unwrap();
    let zahl = |schluessel: &str| -> u32 {
        let pos = auftrag_text
            .find(schluessel)
            .unwrap_or_else(|| panic!("fehlt `{schluessel}` in: {auftrag_text}"));
        auftrag_text[pos + schluessel.len()..]
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse()
            .unwrap()
    };
    let (col, row, sb, sh) = (
        zahl("`col`: "),
        zahl("`row`: "),
        zahl("`spanB`: "),
        zahl("`spanH`: "),
    );
    assert_ne!(
        (col, row),
        (2, 0),
        "nochmal darf belegte Zelle nicht nennen"
    );

    let st2 = crate::bretter::lesen(&v, &brett).unwrap();
    let liegt2 = crate::bretter::platz::liegt(&st2, &Default::default());
    let mut neu_el = json!({
        "art": "anwendung", "id": Id::new().to_string(),
        "raster": "Lektion", "col": col, "row": row, "spanB": sb, "spanH": sh,
        "titel": "Neu", "text": "Nochmal."
    })
    .as_object()
    .unwrap()
    .clone();
    crate::bretter::platz::lege(liegt2, vec![&mut neu_el]).expect("Auftrag muss durch platz::lege");
}

#[test]
fn first_matrix_tile_with_freigehalten_matches_weg_platz() {
    for (fall, fremd) in [("leer", false), ("mit_bestand", true)] {
        let (_d, _dr, v, _vid) = vault();
        let w = LektionWunsch {
            bereiche: Vec::new(),
            cortex: None,
            quellen: Vec::new(),
            was: "Gauß".into(),
            stil: stil(),
        };
        let plan_text = "Ziel: Fluss verstehen\nTitel: Gauß\n\
            1. [einstieg] Idee\n\
            2. [bild] Feld\n\
            3. [kern] Gesetz\n\
            4. [beispiel] Kugel\n\
            5. [probe] Check";
        let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
        let brett = b.kopf.id.clone();
        if fremd {
            crate::bretter::anhaengen(
                &v,
                &brett,
                json!({
                    "art": "brett_lege", "wer": "ich",
                    "element": {"art": "text", "id": Id::new().to_string(), "x": 0, "y": 0, "b": 40, "text": "Alt"}
                })
                .as_object()
                .cloned()
                .unwrap(),
                um(),
            )
            .unwrap();
        }
        let st_plan = stand(&v, &brett).unwrap().unwrap();
        let w0 = st_plan.schritte[0].weg.as_ref().unwrap();
        let m0 = w0.matrix.as_ref().unwrap();
        let st = crate::bretter::lesen(&v, &brett).unwrap();
        let mut liegt = crate::bretter::platz::liegt(&st, &Default::default());
        liegt.extend(freigehalten(&v, &brett).unwrap());
        let mut el = json!({
            "art": "anwendung", "id": Id::new().to_string(),
            "raster": m0.raster, "col": m0.col, "row": m0.row,
            "spanB": m0.span_b, "spanH": m0.span_h,
            "titel": "Idee", "text": "Einstieg."
        })
        .as_object()
        .unwrap()
        .clone();
        crate::bretter::platz::lege(liegt, vec![&mut el]).unwrap();
        let gelegt = [
            el["x"].as_f64().unwrap(),
            el["y"].as_f64().unwrap(),
            el["b"].as_f64().unwrap(),
            el["h"].as_f64().unwrap(),
        ];
        assert_eq!(gelegt, w0.platz, "{fall}");
    }
}

#[test]
fn legacy_column_board_weiter_omits_matrix_auftrag() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Kinematik".into(),
        stil: stil(),
    };
    let plan_text = "Ziel: Bewegung\nTitel: Kinematik\n\
        1. [einstieg] Ort\n\
        2. [kern] Tempo\n\
        3. [probe] Check";
    let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();
    let tafel = {
        let n = crate::tafeln::neu(
            &v,
            "Ort",
            crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
            None,
            &[],
            um(),
        )
        .unwrap();
        crate::tafeln::schreiben(&v, &n).unwrap().id
    };
    let alt_id = Id::new().to_string();
    let t1 = um() + chrono::Duration::seconds(5);
    let t2 = um() + chrono::Duration::seconds(10);
    crate::bretter::anhaengen(
        &v,
        &brett,
        json!({
            "art": "brett_lege", "wer": "tutor",
            "element": {"art": "tafel", "id": alt_id, "x": 0, "y": 0, "b": 96, "h": 54, "ziel": tafel}
        })
        .as_object()
        .cloned()
        .unwrap(),
        t1,
    )
    .unwrap();
    let auftrag_text = weiter(&v, &brett, t2).unwrap();
    let st = stand(&v, &brett).unwrap().unwrap();
    let w1 = st.schritte[1].weg.as_ref().unwrap();
    assert!(w1.matrix.is_none(), "altes Spalten-Brett: {:?}", w1.matrix);
    assert_eq!(w1.platz, [0.0, 58.0, 96.0, 54.0]);
    assert!(
        !auftrag_text.contains("Matrix-Raster"),
        "altes Spalten-Brett bekam Matrix-Auftrag: {auftrag_text}"
    );
    assert!(
        !auftrag_text.contains("`col`:"),
        "altes Spalten-Brett bekam col-Auftrag: {auftrag_text}"
    );
}

#[test]
fn side_tile_in_planned_cell_moves_weg_platz_and_matches_auftrag() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let plan_text = "Ziel: Fluss berechnen\nTitel: Gauß\n\
        1. [einstieg] Start\n\
        2. [bild] Feldlinien\n\
        3. [kern] Gesetz\n\
        4. [probe] Check";
    let b = beginne(&v, &w, &plan_aus(plan_text).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    weiter(&v, &brett, um()).unwrap();

    // Place a 1×1 side tile inside step 2's originally planned cell (col 2, row 0, 2×2).
    let st = crate::bretter::lesen(&v, &brett).unwrap();
    let mut liegt = crate::bretter::platz::liegt(&st, &Default::default());
    liegt.extend(freigehalten(&v, &brett).unwrap());
    let mut zusatz = json!({
        "art": "anwendung", "id": Id::new().to_string(),
        "raster": "Lektion", "col": 2, "row": 0, "spanB": 1, "spanH": 1,
        "titel": "Zusatz", "text": "Zwischenkachel in Schritt 1."
    })
    .as_object()
    .unwrap()
    .clone();
    crate::bretter::platz::lege(liegt, vec![&mut zusatz]).unwrap();
    let zusatz_kiste = [
        zusatz["x"].as_f64().unwrap(),
        zusatz["y"].as_f64().unwrap(),
        zusatz["b"].as_f64().unwrap(),
        zusatz["h"].as_f64().unwrap(),
    ];
    let t1 = um() + chrono::Duration::seconds(5);
    crate::bretter::anhaengen(
        &v,
        &brett,
        json!({"art": "brett_lege", "wer": "tutor", "element": zusatz})
            .as_object()
            .cloned()
            .unwrap(),
        t1,
    )
    .unwrap();

    let t2 = um() + chrono::Duration::seconds(10);
    let auftrag_text = weiter(&v, &brett, t2).unwrap();
    let zahl = |schluessel: &str| -> u32 {
        let pos = auftrag_text
            .find(schluessel)
            .unwrap_or_else(|| panic!("fehlt `{schluessel}` in: {auftrag_text}"));
        auftrag_text[pos + schluessel.len()..]
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse()
            .unwrap()
    };
    let st_nach = stand(&v, &brett).unwrap().unwrap();
    let w1 = st_nach.schritte[1].weg.as_ref().unwrap();
    let m1 = w1.matrix.as_ref().unwrap();
    assert_ne!(
        (m1.col.unwrap(), m1.row.unwrap()),
        (2, 0),
        "weg.matrix darf belegte Zelle 2/0 nicht behalten"
    );
    assert_eq!(
        (
            zahl("`col`: "),
            zahl("`row`: "),
            zahl("`spanB`: "),
            zahl("`spanH`: ")
        ),
        (
            m1.col.unwrap(),
            m1.row.unwrap(),
            m1.span_b.unwrap(),
            m1.span_h.unwrap()
        ),
        "auftrag() muss exakt weg.matrix übernehmen"
    );
    let ueberlappt = |a: [f64; 4], b: [f64; 4]| {
        a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
    };
    assert!(
        !ueberlappt(w1.platz, zusatz_kiste),
        "weg.platz {:?} überlappt Zusatzkachel {:?}",
        w1.platz,
        zusatz_kiste
    );
    for (i, s) in st_nach.schritte.iter().enumerate() {
        if i == 1 {
            continue;
        }
        let other = s.weg.as_ref().unwrap().platz;
        assert!(
            !ueberlappt(w1.platz, other),
            "weg.platz {:?} überlappt Schritt {i} {:?}",
            w1.platz,
            other
        );
    }

    // Laying step 2 with the exact cell from auftrag() lands on w1.platz.
    let bs = crate::bretter::lesen(&v, &brett).unwrap();
    let mut liegt2 = crate::bretter::platz::liegt(&bs, &Default::default());
    liegt2.extend(freigehalten(&v, &brett).unwrap());
    let tafel = {
        let n = crate::tafeln::neu(
            &v,
            "Feldlinien",
            crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
            None,
            &[],
            um(),
        )
        .unwrap();
        crate::tafeln::schreiben(&v, &n).unwrap().id
    };
    let haupt_id = Id::new().to_string();
    let mut el = json!({
        "art": "tafel", "id": haupt_id, "ziel": tafel,
        "raster": m1.raster, "col": m1.col, "row": m1.row,
        "spanB": m1.span_b, "spanH": m1.span_h
    })
    .as_object()
    .unwrap()
    .clone();
    crate::bretter::platz::lege(liegt2, vec![&mut el]).unwrap();
    assert_eq!(
        [
            el["x"].as_f64().unwrap(),
            el["y"].as_f64().unwrap(),
            el["b"].as_f64().unwrap(),
            el["h"].as_f64().unwrap(),
        ],
        w1.platz
    );

    // Once step 2's main tile is actually laid, nochmal() picks a different free cell.
    let t3 = um() + chrono::Duration::seconds(15);
    crate::bretter::anhaengen(
        &v,
        &brett,
        json!({"art": "brett_lege", "wer": "tutor", "element": el})
            .as_object()
            .cloned()
            .unwrap(),
        t3,
    )
    .unwrap();
    crate::bretter::protokoll::schreibe(
        &v,
        json!({
            "art": "wb_block",
            "brett": brett,
            "block": Id::new().to_string(),
            "kacheln": [haupt_id],
            "schritte": [{"kachel": haupt_id, "satz": "Feldlinien."}]
        })
        .as_object()
        .cloned()
        .unwrap(),
        t3,
    )
    .unwrap();
    let nochmal_text = nochmal(&v, &brett).unwrap();
    let z_nochmal = |schluessel: &str| -> u32 {
        let pos = nochmal_text
            .find(schluessel)
            .unwrap_or_else(|| panic!("fehlt `{schluessel}` in: {nochmal_text}"));
        nochmal_text[pos + schluessel.len()..]
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse()
            .unwrap()
    };
    assert_ne!(
        (z_nochmal("`col`: "), z_nochmal("`row`: ")),
        (m1.col.unwrap(), m1.row.unwrap()),
        "nochmal mit schon liegender Hauptkachel muss eine andere Zelle wählen"
    );
    assert_ne!(
        (z_nochmal("`col`: "), z_nochmal("`row`: ")),
        (2, 0),
        "nochmal darf auch die Zusatzkachel-Zelle 2/0 nicht wählen"
    );
}

#[test]
fn plan_kachel_pixel_handles_matrix_and_chapter_lessons() {
    let lektion = Lehrskizze {
        rollen: vec!["einstieg".into(), "bild".into(), "selbst".into()],
        ..Lehrskizze::default()
    };
    let px = plan_kachel_pixel(Some(&lektion), &[0, 0, 0]);
    assert_eq!(px.len(), 3);
    assert_eq!(px[0], Some((1160, 440)));
    assert_eq!(px[1], Some((1160, 920)));
    assert_eq!(px[2], Some((560, 920)));

    let kapitel = Lehrskizze {
        rollen: vec!["kapitel".into(), "kapitel".into()],
        ..Lehrskizze::default()
    };
    assert_eq!(
        plan_kachel_pixel(Some(&kapitel), &[0, 0]),
        vec![Some((1160, 920)), Some((1160, 920))]
    );
    assert_eq!(
        plan_kachel_pixel(Some(&kapitel), &[2, 2]),
        vec![Some((1160, 920)), Some((1160, 920))]
    );
    assert_eq!(
        plan_kachel_pixel(Some(&kapitel), &[3, 3]),
        vec![Some((1160, 920)), Some((1160, 920))]
    );

    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Kapitel 1 und 2".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(
        vb.auftrag
            .contains("bei `kapitel`-Lektionen immer 1160×920"),
        "{}",
        vb.auftrag
    );
    assert!(!vb.auftrag.contains("1. Kachel 1160×440"));
}

#[test]
fn vorbereiten_reports_cortex_resolved_from_source() {
    let (_d, _dr, v, vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: None,
        quellen: vec![kennung(&v, vid, "T3/Notizen.md")],
        was: "Gauß".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert_eq!(vb.cortex.as_deref(), Some("T3"));
}

/// Canary (a2) for PC1: the real lesson-preparation prompt (`plan::vorbereiten`) carries the
/// notation delta (`U statt V`), compact TOC and `pdf_seiten` hint from `fach.md`'s Prio-1 script,
/// and never embeds the full PDF body text.
#[test]
fn canary_a2_main_script_delta_and_toc_reach_lektion_prompt_without_full_pdf_text() {
    let (_d, drive, v, vid) = vault();
    std::fs::write(
        drive.path().join("T3/Skript.pdf"),
        crate::testvault::pdf("Skript", 8),
    )
    .unwrap();
    crate::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();
    let fach = crate::objekte::create(&v, crate::objekte::Typ::Fach, "T3", None).unwrap();
    let fach_text = std::fs::read_to_string(&fach.path).unwrap();
    std::fs::write(
        &fach.path,
        fach_text.replacen("\n---\n", "\nhauptskriptum: T3/Skript.pdf\n---\n", 1),
    )
    .unwrap();
    dateien::einlesen(&v, vid).unwrap();
    crate::cortex::einrichten(&v, vid, "T3", crate::cortex::Angaben::default()).unwrap();

    pdftext::ablegen(
        &v,
        "T3/Skript.pdf",
        &[
            SeitenText {
                seite: 1,
                text: "TEXT_SEITE_1_EINLEITUNG".into(),
            },
            SeitenText {
                seite: 6,
                text: "GEHEIMER_VOLLTEXT_SEITE_6_NICHT_IM_KONTEXT\nSatz 3.1: Fermat".into(),
            },
        ],
    )
    .unwrap();
    let auftrag = crate::skript_cache::auftrag(&v, "T3/Skript.pdf").unwrap();
    crate::skript_cache::annehmen(
        &v,
        &auftrag,
        &serde_json::json!({
            "notations_delta": ["U statt V"],
            "toc": [{"titel": "2 Wellenoptik", "ebene": 1, "seite": 6}],
        }),
    )
    .unwrap();

    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Wellenoptik".into(),
        stil: stil(),
    };
    let vb = vorbereiten(&v, &w, um(), |_| {}).unwrap();
    assert!(vb.auftrag.contains("U statt V"), "{}", vb.auftrag);
    assert!(vb.auftrag.contains("2 Wellenoptik"), "{}", vb.auftrag);
    assert!(vb.auftrag.contains("pdf_seiten"), "{}", vb.auftrag);
    assert!(
        !vb.auftrag
            .contains("GEHEIMER_VOLLTEXT_SEITE_6_NICHT_IM_KONTEXT"),
        "{}",
        vb.auftrag
    );
    assert!(
        !vb.auftrag.contains("TEXT_SEITE_1_EINLEITUNG"),
        "{}",
        vb.auftrag
    );
}

/// DID-02: a prepared `Erklaer` lesson (`wb_abschnitt` or `brett_lege` without `wb_block`)
/// counts as active for `punkt_hat_block`/`nur_zeigen` and produces a concrete `SeitenastKontext`
/// return anchor and prompt line.
#[test]
fn prepared_erklaer_lesson_activates_seitenast_anchor_without_wb_block() {
    let (_d, _dr, v, _vid) = vault();
    let w = LektionWunsch {
        bereiche: Vec::new(),
        cortex: Some("T3".into()),
        quellen: Vec::new(),
        was: "Gauß".into(),
        stil: stil(),
    };
    let b = beginne(&v, &w, &plan_aus(PLAN).unwrap(), um()).unwrap();
    let brett = b.kopf.id.clone();
    let spaeter = |min: i64| um() + chrono::Duration::minutes(min);

    // Before the first step there is no return anchor.
    assert_eq!(seitenast_anker(&v, &brett, None, None).unwrap(), None);

    weiter(&v, &brett, um()).unwrap();
    assert!(!punkt_hat_block(&v, &brett).unwrap());

    // Case A: prepared `wb_abschnitt` linked via `wb_abspiel` (no `wb_block`).
    let vorbereitung = Id::new().to_string();
    let n = crate::tafeln::neu(
        &v,
        "Fluss",
        crate::tafeln::Quelle::Geruest(r#"<div data-schritt="1" data-teil="a">A</div>"#),
        None,
        &[],
        um(),
    )
    .unwrap();
    let tafel = crate::tafeln::schreiben(&v, &n).unwrap().id;
    protokoll::schreibe(
        &v,
        json!({
            "art": "wb_abschnitt",
            "plan": vorbereitung,
            "punkt": 0,
            "tafel": tafel,
            "drehbuch": [{"satz": "Fluss durch eine Fläche.", "befehle": [{"schritt": 1}]}]
        })
        .as_object()
        .cloned()
        .unwrap(),
        um(),
    )
    .unwrap();
    protokoll::schreibe(
        &v,
        json!({
            "art": "wb_abspiel",
            "brett": brett,
            "plan": b.plan,
            "abschnitte": vorbereitung
        })
        .as_object()
        .cloned()
        .unwrap(),
        um(),
    )
    .unwrap();

    assert!(punkt_hat_block(&v, &brett).unwrap());
    assert!(!nur_zeigen(&v, &brett).unwrap());
    protokoll::unterbrochen(&v, &b.kopf, Some("Warum dA?"), spaeter(1)).unwrap();
    assert!(nur_zeigen(&v, &brett).unwrap());

    let anker = seitenast_anker(&v, &brett, None, Some(2))
        .unwrap()
        .expect("anchor for prepared step 0");
    assert_eq!(
        anker,
        SeitenastKontext {
            plan_id: b.plan.clone(),
            titel: "Fluss durch eine Fläche".into(),
            schritt_nr: 1,
            gesamt: 3,
            abschnitt_punkt: Some(0),
            drehbuch_zeile: Some(2),
            prof_notation_behalten: true,
        }
    );
    let hinweis = zwischenfrage_mit_anker(&anker);
    assert!(hinweis.starts_with(ZWISCHENFRAGE), "{hinweis}");
    assert!(
        hinweis.contains(
            "Danach springen wir zurück zu Schritt 1/3 (Fluss durch eine Fläche). \
             Keine Kontrollfrage, kein Vorwegnehmen von Schritt 2."
        ),
        "{hinweis}"
    );

    // Case B: step 1 has no `wb_abschnitt` and no `wb_block`, only a standalone `brett_lege`.
    weiter(&v, &brett, spaeter(2)).unwrap();
    assert!(!punkt_hat_block(&v, &brett).unwrap());
    assert!(!nur_zeigen(&v, &brett).unwrap());
    let lege = json!({
        "art": "brett_lege",
        "wer": "tutor",
        "element": {
            "art": "tafel",
            "id": Id::new().to_string(),
            "ziel": tafel,
            "x": 0,
            "y": 0,
            "b": 96,
            "h": 54
        }
    });
    crate::bretter::anhaengen(&v, &brett, lege.as_object().cloned().unwrap(), spaeter(3)).unwrap();
    assert!(punkt_hat_block(&v, &brett).unwrap());
    protokoll::unterbrochen(&v, &b.kopf, Some("Was ist Q?"), spaeter(4)).unwrap();
    assert!(nur_zeigen(&v, &brett).unwrap());

    let anker2 = seitenast_anker(&v, &brett, None, None)
        .unwrap()
        .expect("anchor for step 1");
    assert_eq!(anker2.schritt_nr, 2);
    assert_eq!(anker2.gesamt, 3);
    assert_eq!(anker2.titel, "Das Gesetz");
    assert_eq!(anker2.abschnitt_punkt, None);
}
