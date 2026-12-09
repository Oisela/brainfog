use super::*;
use crate::altpruefung::Pruefung;
use crate::bearbeiten::{
    setze_form, setze_notation, setze_pruefer, setze_taschenrechner, setze_uebung_zweck,
};

struct F {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: Id,
    ordner: PathBuf,
}

fn vault() -> F {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = Id::new();
    let ordner = v.path("faecher").join(format!("{fach}-t3"));
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join("fach.md"),
        format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: T3\n---\n"),
    )
    .unwrap();
    F {
        _dir: dir,
        v,
        fach,
        ordner,
    }
}

fn datei(f: &F, unter: &str, kopf: &str) -> (Id, PathBuf) {
    let id = Id::new();
    let p = f.ordner.join(unter).join(format!("{id}-x.md"));
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(
        &p,
        format!(
            "---\nid: {id}\nschema: 1\nfach: {}\n{kopf}---\nText bleibt.\n",
            f.fach
        ),
    )
    .unwrap();
    (id, p)
}

const BLATT: &str = "typ: pruefung\ntitel: Blatt 1\nart: uebung\nteilaufgaben:\n\
- nr: '1'\n  punkte: 1\n  zweck: verstehen\n- nr: 2\n  punkte: 1\n- nr: '3'\n  punkte: 1\n  zweck: kaputt\n";

fn events(f: &F, ordner: &str) -> Vec<Event> {
    log::read_all(&f.v.path(ordner)).unwrap().events
}

/// Testpunkt 21: two kinds of tasks, with defaults that keep what existing files meant.
#[test]
fn kind_of_tasks_has_defaults_and_is_set_per_part() {
    let f = vault();
    let (pfad_id, pfad) = datei(&f, "lektionen", "typ: lektion\ntitel: Born-Regel\n");
    let (aufgabe, _) = datei(&f, "lektionen", "typ: lektion\ntitel: A\nrolle: uebung\n");
    let lies = |p: &PathBuf| frontmatter::read(p).unwrap();
    assert_eq!(zweck_lektion(&lies(&pfad)), Zweck::Verstehen);
    let o = objekte::find(&f.v, aufgabe).unwrap().unwrap();
    assert_eq!(zweck_lektion(&o.doc), Zweck::Koennen);
    setze_zweck(&f.v, pfad_id, None, Some(Zweck::Koennen)).unwrap();
    assert_eq!(zweck_lektion(&lies(&pfad)), Zweck::Koennen);
    assert!(std::fs::read_to_string(&pfad)
        .unwrap()
        .contains("zweck: koennen\n"));

    let (blatt, p) = datei(&f, "pruefungen", BLATT);
    let z = zweck_teilaufgaben(&lies(&p));
    assert_eq!(z["1"], Zweck::Verstehen);
    assert_eq!(z["2"], Zweck::Koennen);
    assert_eq!(z["3"], Zweck::Koennen, "a broken value counts as missing");
    setze_zweck(&f.v, blatt, Some("2"), Some(Zweck::Verstehen)).unwrap();
    setze_zweck(&f.v, blatt, Some("1"), None).unwrap();
    let doc = lies(&p);
    let z = zweck_teilaufgaben(&doc);
    assert_eq!((z["1"], z["2"]), (Zweck::Koennen, Zweck::Verstehen));
    assert_eq!(doc.body, "Text bleibt.\n");
    Pruefung::from_document(&doc).unwrap();

    assert!(setze_zweck(&f.v, blatt, Some("9"), Some(Zweck::Koennen)).is_err());
    assert!(setze_zweck(&f.v, Id::new(), None, Some(Zweck::Koennen)).is_err());
    let (alt, _) = datei(&f, "pruefungen", &format!("{BLATT}herkunft: lz:x\n"));
    assert!(setze_zweck(&f.v, alt, Some("1"), None).is_err());
}

/// Testpunkt 22: calculator and form are read tolerantly, written strictly, and every change of
/// an exam detail lands in the log with before and after.
#[test]
fn calculator_and_form_are_checked_and_logged() {
    let f = vault();
    let fach = f.fach.to_string();
    setze_taschenrechner(&f.v, &fach, Some(true)).unwrap();
    let neu = Form {
        art: Some("schriftlich".into()),
        dauer: Some(90),
        punkte: Some(40.0),
        text: Some(" fünf Rechenaufgaben ".into()),
    };
    setze_form(&f.v, &fach, &neu).unwrap();
    setze_pruefer(&f.v, &fach, "Dellago").unwrap();
    setze_taschenrechner(&f.v, &fach, Some(false)).unwrap();
    setze_taschenrechner(&f.v, &fach, Some(false)).unwrap();
    let doc = frontmatter::read(&f.ordner.join("fach.md")).unwrap();
    assert_eq!(taschenrechner(&doc), Some(false));
    assert_eq!(
        form(&doc),
        Some(Form {
            text: Some("fünf Rechenaufgaben".into()),
            ..neu.clone()
        })
    );
    assert!(setze_form(
        &f.v,
        &fach,
        &Form {
            art: Some("online".into()),
            ..Form::default()
        }
    )
    .is_err());

    let ev = events(&f, "journal");
    let felder: Vec<_> = ev.iter().map(|e| e["feld"].as_str().unwrap()).collect();
    assert_eq!(felder, ["taschenrechner", "form", "prof", "taschenrechner"]);
    assert!(ev[0].get("vorher").is_none());
    assert_eq!(
        (&ev[3]["vorher"], &ev[3]["nachher"]),
        (&Json::Bool(true), &Json::Bool(false))
    );
    assert_eq!(ev[1]["nachher"]["dauer"], 90);

    setze_form(&f.v, &fach, &Form::default()).unwrap();
    let doc = frontmatter::read(&f.ordner.join("fach.md")).unwrap();
    assert_eq!(form(&doc), None);
    assert!(events(&f, "journal")
        .last()
        .unwrap()
        .get("nachher")
        .is_none());
}

#[test]
fn tolerant_reader_and_strict_rule_disagree_on_purpose() {
    let doc = frontmatter::parse(
        "---\nid: x\ntaschenrechner: ja\nform: {art: online, dauer: 90, punkte: -1}\n---\n",
    )
    .unwrap();
    assert_eq!(taschenrechner(&doc), None);
    assert_eq!(form(&doc).unwrap().dauer, Some(90));
    let felder: Vec<_> = angaben_fehler(&doc).into_iter().map(|(k, _)| k).collect();
    assert_eq!(felder, ["taschenrechner", "form"]);
}

/// Testpunkt 22: "womit wir lernen", the latest decision per file counts.
#[test]
fn decisions_per_file_latest_wins() {
    let f = vault();
    let (skript, buch) = (Id::new(), Id::new());
    let l = |datei, entscheidung, text: Option<&str>| Lernmittel {
        fach: f.fach,
        datei,
        entscheidung,
        text: text.map(str::to_string),
    };
    entscheiden(
        &f.v,
        &l(skript, Entscheidung::Durcharbeiten, Some("Kapitel 1 bis 6")),
        None,
    )
    .unwrap();
    entscheiden(
        &f.v,
        &l(buch, Entscheidung::Nachschlagen, None),
        Some("tutor"),
    )
    .unwrap();
    entscheiden(&f.v, &l(skript, Entscheidung::Nicht, None), None).unwrap();
    entscheiden(&f.v, &l(skript, Entscheidung::Nicht, Some("  ")), None).unwrap();
    assert_eq!(
        lernmittel(&f.v, f.fach).unwrap(),
        vec![
            l(skript, Entscheidung::Nicht, None),
            l(buch, Entscheidung::Nachschlagen, None)
        ]
    );
    let ev = events(&f, "journal");
    assert_eq!(ev.len(), 3, "the same decision again writes nothing");
    assert_eq!(ev[1]["quelle"], "tutor");
    assert_eq!(ev[0]["entscheidung"], "durcharbeiten");

    let fremd = Lernmittel {
        fach: Id::new(),
        ..l(skript, Entscheidung::Nicht, None)
    };
    assert!(entscheiden(&f.v, &fremd, None).is_err());
    let lang = "x".repeat(MAX_TEXT_ZEICHEN + 1);
    assert!(entscheiden(&f.v, &l(buch, Entscheidung::Nicht, Some(&lang)), None).is_err());
}

/// Testpunkte 22, 23: saved, to practise, written; written wins over saved.
#[test]
fn state_of_a_past_exam_follows_file_and_mock_exams() {
    let f = vault();
    let kopf = "typ: pruefung\ntitel: 2025\nart: pruefung\ndauer: 90\nteilaufgaben:\n- {nr: '1', punkte: 4}\n";
    let (_, p) = datei(&f, "pruefungen", kopf);
    let lade = || Pruefung::from_document(&frontmatter::read(&p).unwrap()).unwrap();
    let sitzungen = || events(&f, "sitzungen");
    assert_eq!(zustand(&lade(), &sitzungen()), Zustand::ZumUeben);
    crate::altpruefung::markiere_unberuehrt(&p, true).unwrap();
    assert_eq!(zustand(&lade(), &sitzungen()), Zustand::Aufgespart);
    let probe = probepruefung::starte(&f.v, &lade(), None).unwrap();
    assert_eq!(
        zustand(&lade(), &sitzungen()),
        Zustand::Aufgespart,
        "started is not written"
    );
    probepruefung::gib_ab(&f.v, probe).unwrap();
    assert_eq!(zustand(&lade(), &sitzungen()), Zustand::Geschrieben);
}

/// Testpunkt 25: marked with a sentence, collected, taken or left.
#[test]
fn cards_to_improve_are_marked_and_ended() {
    let f = vault();
    karte_markieren(&f.v, "k1", "Frage ist zu lang", Some("s1")).unwrap();
    karte_markieren(&f.v, "k2", "zwei Sachen auf einer Karte", None).unwrap();
    karte_markieren(&f.v, "k3", "Antwort ohne Herleitung", None).unwrap();
    karte_markieren(&f.v, "k1", "Frage unklar", None).unwrap();
    assert!(karte_markieren(&f.v, "k4", " ", None).is_err());
    assert!(karte_markieren(&f.v, " ", "schlecht", None).is_err());
    let offen = zum_verbessern(&events(&f, "reviews"));
    let karten: Vec<_> = offen
        .iter()
        .map(|v| (v.karte.as_str(), v.grund.as_str()))
        .collect();
    assert_eq!(
        karten,
        [
            ("k1", "Frage unklar"),
            ("k2", "zwei Sachen auf einer Karte"),
            ("k3", "Antwort ohne Herleitung")
        ]
    );
    assert!(!offen[0].t.is_empty());

    karte_verbessert(&f.v, "k1", true).unwrap();
    karte_verbessert(&f.v, "k2", false).unwrap();
    assert!(
        karte_verbessert(&f.v, "k2", true).is_err(),
        "no longer marked"
    );
    let offen = zum_verbessern(&events(&f, "reviews"));
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].karte, "k3");
    assert_eq!(events(&f, "reviews")[4]["uebernommen"], true);
}

#[test]
fn pruefe_reports_broken_kinds_fields_and_lines() {
    let f = vault();
    datei(&f, "pruefungen", BLATT);
    datei(&f, "lektionen", "typ: lektion\ntitel: L\nzweck: lesen\n");
    let fach_md = f.ordner.join("fach.md");
    let text = std::fs::read_to_string(&fach_md).unwrap();
    std::fs::write(
        &fach_md,
        text.replace("---\n\n", "")
            .replace("titel: T3\n", "titel: T3\ntaschenrechner: ja\n"),
    )
    .unwrap();
    let mut e = zeile(ART_LERNMITTEL);
    e.insert("fach".into(), f.fach.to_string().into());
    anhaengen(&f.v, "journal", e).unwrap();
    let mut e = zeile(ART_KARTE_VERBESSERT);
    e.insert("karte".into(), "k1".into());
    anhaengen(&f.v, "reviews", e).unwrap();
    karte_markieren(&f.v, "k1", "gut lesbar", None).unwrap();

    let saetze: Vec<String> = pruefe(&f.v)
        .unwrap()
        .into_iter()
        .map(|(_, b)| format!("{:?}: {}", b.schwere, b.text))
        .collect();
    assert_eq!(saetze.len(), 5, "{saetze:#?}");
    assert!(
        saetze[0].contains("`taschenrechner` ist true oder false"),
        "{saetze:#?}"
    );
    assert!(saetze[1].contains(ZWECK_FALSCH));
    assert!(saetze[2].contains("Teilaufgabe 3: "));
    assert!(
        saetze[3].starts_with("Warnung") && saetze[3].contains("`lernmittel`"),
        "{saetze:#?}"
    );
    assert!(saetze[4].contains("`karte_verbessert`"));
}

// ---------------------------------------------------------------------------
// F2: tab "Prüfung"
// ---------------------------------------------------------------------------

fn altpruefung(f: &F, titel: &str, prof: &str, extra: &str) -> (Id, PathBuf) {
    datei(
        f,
        "pruefungen",
        &format!(
            "typ: pruefung\ntitel: {titel}\nart: pruefung\ndatum: 2025-01-27\nprof: {prof}\n{extra}\
             teilaufgaben:\n- nr: '1'\n  punkte: 5\n"
        ),
    )
}

fn fach_doc(f: &F) -> Document {
    frontmatter::read(&f.ordner.join("fach.md")).unwrap()
}

fn liste(f: &F) -> Vec<PruefungKurz> {
    let (p, _) = altpruefung::lade_fach(&f.ordner).unwrap();
    altpruefungen(&f.v, &fach_doc(f), &p, "2026-12-01".parse().unwrap()).unwrap()
}

fn kurz(l: &[PruefungKurz], id: Id) -> &PruefungKurz {
    l.iter().find(|p| p.id == id).unwrap()
}

/// Testpunkt 22: the details are read with calculator and form, and every change is in them.
#[test]
fn exam_details_read_calculator_and_form() {
    let f = vault();
    let fach = f.fach.to_string();
    assert_eq!(crate::angaben::lies(&fach_doc(&f)), None);
    setze_taschenrechner(&f.v, &fach, Some(true)).unwrap();
    let form = Form {
        art: Some("schriftlich".into()),
        dauer: Some(90),
        ..Form::default()
    };
    setze_form(&f.v, &fach, &form).unwrap();
    let a = crate::angaben::lies(&fach_doc(&f)).unwrap();
    assert_eq!((a.taschenrechner, a.form), (Some(true), Some(form)));
    setze_taschenrechner(&f.v, &fach, Some(false)).unwrap();
    let a = crate::angaben::lies(&fach_doc(&f)).unwrap();
    assert_eq!(a.taschenrechner, Some(false));
}

/// Testpunkte 22 and 24: each past exam with its assessment, state and weeks in the plan;
/// changing the examiner changes the assessment.
#[test]
fn past_exams_carry_assessment_state_and_place_in_plan() {
    use crate::angaben::ProfStand;
    use crate::plan::{FachWoche, Hintergrund, Plan, Posten, Weitere, Woche};
    let f = vault();
    setze_pruefer(&f.v, &f.fach.to_string(), "Beispiel").unwrap();
    let (a, _) = altpruefung(&f, "WS 24", "Beispiel", "");
    let (b, _) = altpruefung(&f, "SS 24", "Mayer", "unberuehrt: true\n");
    let (ki, _) = datei(
        &f,
        "pruefungen",
        "typ: pruefung\ntitel: KI 1\nart: ki_probe\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n",
    );
    let posten = Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: Some(a),
        nr: Some("1".into()),
        datei: None,
        seite: None,
        text: None,
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Weitere::new(),
    };
    let ab: chrono::NaiveDate = "2026-11-30".parse().unwrap();
    let plan = Plan {
        id: Id::new(),
        titel: "Semester".into(),
        wochen: vec![Woche {
            ab,
            titel: None,
            tage: [(ab, crate::plan::Tagesart::Ganz)].into(),
            faecher: vec![FachWoche {
                fach: f.fach,
                lerntage: 1.0,
                posten: vec![posten],
                weitere: Weitere::new(),
            }],
            weitere: Weitere::new(),
        }],
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Hintergrund::default(),
        text: String::new(),
    };
    crate::plan::schreiben(&f.v, &plan, None).unwrap();

    let l = liste(&f);
    assert_eq!(kurz(&l, a).zustand, Some(Zustand::ZumUeben));
    assert_eq!(kurz(&l, b).zustand, Some(Zustand::Aufgespart));
    assert_eq!(kurz(&l, ki).zustand, Some(Zustand::ZumUeben));
    assert_eq!(kurz(&l, a).im_plan, vec![ab]);
    assert!(kurz(&l, b).im_plan.is_empty());
    let prof = |l: &[PruefungKurz], id| kurz(l, id).einschaetzung.as_ref().map(|e| e.prof);
    assert_eq!(prof(&l, a), Some(ProfStand::Aktuell));
    assert_eq!(prof(&l, b), Some(ProfStand::Anderer));
    assert_eq!(prof(&l, ki), None, "a generated exam has no assessment");

    setze_pruefer(&f.v, &f.fach.to_string(), "Mayer").unwrap();
    let l = liste(&f);
    assert_eq!(prof(&l, a), Some(ProfStand::Anderer));
    assert_eq!(prof(&l, b), Some(ProfStand::Aktuell));
}

/// Testpunkt 23: the tutor proposes to keep exams back; only the learner's confirmation sets
/// `unberuehrt`, "Lassen" changes nothing.
#[test]
fn keeping_back_is_a_proposal_until_confirmed() {
    let f = vault();
    let (a, pa) = altpruefung(&f, "WS 24", "Beispiel", "");
    let (b, pb) = altpruefung(&f, "SS 24", "Beispiel", "");
    let (c, pc) = altpruefung(&f, "WS 23", "Beispiel", "");
    let (schon, _) = altpruefung(&f, "SS 23", "Beispiel", "unberuehrt: true\n");
    let unberuehrt = |p: &PathBuf| {
        Pruefung::from_document(&frontmatter::read(p).unwrap())
            .unwrap()
            .unberuehrt
    };

    let v1 = aufsparen_vorschlagen(
        &f.v,
        f.fach,
        &[a, b, a],
        Some("die zwei neuesten"),
        Some("tutor"),
    )
    .unwrap();
    assert!(
        !unberuehrt(&pa) && !unberuehrt(&pb),
        "a proposal writes no exam"
    );
    let offen = aufsparen_offen(&f.v).unwrap();
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].vorschlag, v1);
    assert_eq!(offen[0].pruefungen, vec![a, b], "duplicates count once");
    assert_eq!(offen[0].grund.as_deref(), Some("die zwei neuesten"));
    assert_eq!(offen[0].quelle.as_deref(), Some("tutor"));

    aufsparen_uebernehmen(&f.v, v1).unwrap();
    assert!(unberuehrt(&pa) && unberuehrt(&pb) && !unberuehrt(&pc));
    assert!(aufsparen_offen(&f.v).unwrap().is_empty());
    assert!(aufsparen_uebernehmen(&f.v, v1).is_err(), "decided once");
    assert!(aufsparen_lassen(&f.v, v1).is_err());

    let v2 = aufsparen_vorschlagen(&f.v, f.fach, &[c], None, Some("bruecke")).unwrap();
    aufsparen_lassen(&f.v, v2).unwrap();
    assert!(!unberuehrt(&pc));
    assert!(aufsparen_offen(&f.v).unwrap().is_empty());

    // Refused: nothing named, already kept back, unknown or of another subject.
    assert!(aufsparen_vorschlagen(&f.v, f.fach, &[], None, None).is_err());
    assert!(aufsparen_vorschlagen(&f.v, f.fach, &[schon], None, None).is_err());
    assert!(aufsparen_vorschlagen(&f.v, f.fach, &[Id::new()], None, None).is_err());
    assert!(aufsparen_vorschlagen(&f.v, Id::new(), &[c], None, None).is_err());
    assert_eq!(
        events(&f, "journal")
            .iter()
            .filter(|e| art(e) == Some(ART_AUFSPAREN_VORSCHLAG))
            .count(),
        2
    );

    // Dry-run check uses the same rules and writes nothing.
    let (ids, grund) = aufsparen_pruefen(&f.v, f.fach, &[c, c], Some("  letzte  ")).unwrap();
    assert_eq!(ids, vec![c]);
    assert_eq!(grund.as_deref(), Some("letzte"));
    assert!(aufsparen_pruefen(&f.v, f.fach, &[a], None).is_err());
    assert!(aufsparen_pruefen(&f.v, f.fach, &[], None).is_err());
    assert_eq!(
        events(&f, "journal")
            .iter()
            .filter(|e| art(e) == Some(ART_AUFSPAREN_VORSCHLAG))
            .count(),
        2
    );
}

/// Testpunkt 22 (S5): "Womit wir lernen" lists sheets, past exams and the files of the plan,
/// each with what is decided; a decision on something else of the subject stays in the list.
#[test]
fn learning_material_lists_sheets_exams_and_plan_files_with_decisions() {
    use crate::plan::{FachWoche, Hintergrund, Plan, Posten, Weitere, Woche};
    let f = vault();
    let (blatt, _) = datei(&f, "pruefungen", BLATT);
    let (alt, _) = altpruefung(&f, "WS 24", "Beispiel", "");
    datei(
        &f,
        "pruefungen",
        "typ: pruefung\ntitel: KI 1\nart: ki_probe\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n",
    );
    let (skript, sonst) = (Id::new(), Id::new());
    let ab: chrono::NaiveDate = "2026-11-30".parse().unwrap();
    let posten = Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: None,
        nr: None,
        datei: Some(skript),
        seite: Some(3),
        text: None,
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Weitere::new(),
    };
    let plan = Plan {
        id: Id::new(),
        titel: "Semester".into(),
        wochen: vec![Woche {
            ab,
            titel: None,
            tage: [(ab, crate::plan::Tagesart::Ganz)].into(),
            faecher: vec![FachWoche {
                fach: f.fach,
                lerntage: 1.0,
                posten: vec![posten],
                weitere: Weitere::new(),
            }],
            weitere: Weitere::new(),
        }],
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Hintergrund::default(),
        text: String::new(),
    };
    crate::plan::schreiben(&f.v, &plan, None).unwrap();
    let l = |datei, entscheidung| Lernmittel {
        fach: f.fach,
        datei,
        entscheidung,
        text: None,
    };
    entscheiden(&f.v, &l(alt, Entscheidung::Nicht), None).unwrap();
    entscheiden(&f.v, &l(sonst, Entscheidung::Nachschlagen), None).unwrap();

    let liste = lernmittel_liste(&f.v, f.fach, "2026-12-01".parse().unwrap()).unwrap();
    let zeilen: Vec<_> = liste
        .iter()
        .map(|z| (z.datei, z.art, z.titel.as_str(), z.entscheidung))
        .collect();
    assert_eq!(zeilen.len(), 4, "{zeilen:?}");
    assert!(zeilen.contains(&(blatt, "blatt", "Blatt 1", None)));
    assert!(zeilen.contains(&(alt, "altpruefung", "WS 24", Some(Entscheidung::Nicht))));
    assert!(zeilen.contains(&(skript, "datei", "Datei", None)));
    assert!(zeilen.contains(&(sonst, "datei", "Datei", Some(Entscheidung::Nachschlagen))));
    assert!(lernmittel_liste(&f.v, Id::new(), "2026-12-01".parse().unwrap()).is_err());
}

/// Testpunkte 22 and 23 (format part, 0.8.21 G2b): the switch at the subject and per sheet
/// decides the kind of exercise-sheet parts, the notation is set per subject, and every change
/// of a switch is logged with its time.
#[test]
fn switches_at_subject_and_sheet_decide_kind_and_are_logged() {
    let f = vault();
    let fach = f.fach.to_string();
    let lies = |p: &PathBuf| frontmatter::read(p).unwrap();
    let fach_md = f.ordner.join("fach.md");
    let (blatt, p) = datei(&f, "pruefungen", BLATT);
    let (pruefung, pp) = datei(
        &f,
        "pruefungen",
        "typ: pruefung\ntitel: Klausur\nart: klausur\nteilaufgaben:\n- nr: '1'\n  punkte: 1\n",
    );

    // Defaults keep what existing files meant.
    assert_eq!(uebung_zweck(&lies(&fach_md)), Zweck::Koennen);
    assert_eq!(schreibweise(&lies(&fach_md)), Schreibweise::Skriptum);
    let z = zweck_teilaufgaben_im_fach(Some(&lies(&fach_md)), &lies(&p));
    assert_eq!((z["1"], z["2"]), (Zweck::Verstehen, Zweck::Koennen));

    // Optik: sheets are to understand; a part's own `zweck` still wins.
    setze_uebung_zweck(&f.v, &fach, Some(Zweck::Verstehen)).unwrap();
    setze_uebung_zweck(&f.v, &fach, Some(Zweck::Verstehen)).unwrap();
    let fd = lies(&fach_md);
    let z = zweck_teilaufgaben_im_fach(Some(&fd), &lies(&p));
    assert_eq!((z["2"], z["3"]), (Zweck::Verstehen, Zweck::Verstehen));
    assert_eq!(
        zweck_teilaufgaben_im_fach(Some(&fd), &lies(&pp))["1"],
        Zweck::Koennen,
        "the switch is about exercise sheets only"
    );

    // One sheet differs from its subject.
    setze_zweck(&f.v, blatt, None, Some(Zweck::Koennen)).unwrap();
    let doc = lies(&p);
    assert_eq!(zweck_blatt(Some(&fd), &doc), Zweck::Koennen);
    assert_eq!(
        zweck_teilaufgaben_im_fach(Some(&fd), &doc)["1"],
        Zweck::Verstehen
    );
    assert_eq!(doc.body, "Text bleibt.\n");
    Pruefung::from_document(&doc).unwrap();
    assert!(setze_zweck(&f.v, pruefung, None, Some(Zweck::Verstehen)).is_err());

    setze_notation(&f.v, &fach, Some(Schreibweise::Eigen)).unwrap();
    assert_eq!(schreibweise(&lies(&fach_md)), Schreibweise::Eigen);
    setze_zweck(&f.v, blatt, None, None).unwrap();

    let ev = events(&f, "journal");
    let zeilen: Vec<_> = ev
        .iter()
        .map(|e| {
            (
                e["art"].as_str().unwrap(),
                e["feld"].as_str().unwrap(),
                e.get("blatt").is_some(),
                e.get("vorher").cloned(),
                e.get("nachher").cloned(),
            )
        })
        .collect();
    let s = |t: &str| Some(serde_json::Value::from(t));
    assert_eq!(
        zeilen,
        [
            (
                ART_SCHALTER_GEAENDERT,
                "uebung_zweck",
                false,
                None,
                s("verstehen")
            ),
            (ART_SCHALTER_GEAENDERT, "zweck", true, None, s("koennen")),
            (ART_SCHALTER_GEAENDERT, "notation", false, None, s("eigen")),
            (ART_SCHALTER_GEAENDERT, "zweck", true, s("koennen"), None),
        ]
    );
    assert!(ev
        .iter()
        .all(|e| e["fach"] == fach.as_str() && e.get("t").is_some()));
    assert_eq!(ev[1]["blatt"], blatt.to_string());
}

/// `lern pruefe` knows the switches: broken values are errors, and the app refuses them.
#[test]
fn broken_switches_are_found() {
    let f = vault();
    let fach_md = f.ordner.join("fach.md");
    let text = std::fs::read_to_string(&fach_md).unwrap();
    std::fs::write(
        &fach_md,
        text.replace(
            "titel: T3\n",
            "titel: T3\nuebung_zweck: immer\nnotation: meine\n",
        ),
    )
    .unwrap();
    datei(&f, "pruefungen", &format!("{BLATT}zweck: egal\n"));
    let saetze: Vec<String> = pruefe(&f.v)
        .unwrap()
        .into_iter()
        .map(|(_, b)| format!("{b:?}"))
        .collect();
    let alle = saetze.join("\n");
    assert!(alle.contains("`uebung_zweck`"), "{alle}");
    assert!(alle.contains("`notation`"), "{alle}");
    assert!(
        saetze.iter().filter(|s| s.contains("`zweck` ist")).count() >= 2,
        "sheet and part: {alle}"
    );
    // Writing a valid value over a broken one works; the subject's rule only blocks new errors.
    setze_notation(&f.v, &f.fach.to_string(), Some(Schreibweise::Eigen)).unwrap();
}

/// 0.8.21, K3 (test point 23): the tutor gets the subject's notation, on "meine Notation" the
/// section of the learning profile, nothing more.
#[test]
fn notation_for_the_tutor_follows_the_switch() {
    let f = vault();
    assert_eq!(schreibweise_fuer_tutor(&f.v, f.fach).unwrap(), None);
    assert_eq!(schreibweise_fuer_tutor(&f.v, Id::new()).unwrap(), None);

    bearbeiten::setze_notation(&f.v, &f.fach.to_string(), Some(Schreibweise::Eigen)).unwrap();
    let ohne = schreibweise_fuer_tutor(&f.v, f.fach).unwrap().unwrap();
    assert!(
        ohne.starts_with("Schreibweise: wie das Skriptum.")
            && ohne.contains("fehlt der Abschnitt „Meine Notation“"),
        "{ohne}"
    );

    let profil = f.v.root().join(crate::gefuehrt::PROFIL);
    std::fs::create_dir_all(profil.parent().unwrap()).unwrap();
    std::fs::write(
        &profil,
        format!(
            "---\nid: {}\ntyp: profil\nschema: 1\ntitel: Lernprofil\n---\n# Profil\nKurz.\n\n\
             ## Meine Notation\nVektoren fett: $\\mathbf v$.\n### Optik\nBrennweite $f$.\n\n\
             ## Pausen\nAlle 25 Minuten.\n",
            Id::new()
        ),
    )
    .unwrap();
    let mit = schreibweise_fuer_tutor(&f.v, f.fach).unwrap().unwrap();
    assert!(
        mit.contains("Vektoren fett") && mit.contains("Brennweite"),
        "{mit}"
    );
    assert!(!mit.contains("Pausen") && !mit.contains("Kurz."), "{mit}");
}

/// A sheet without a readable subject: the switch is refused before anything is written, since
/// its change could not be logged.
#[test]
fn switch_at_a_sheet_without_subject_is_refused() {
    let f = vault();
    let id = Id::new();
    let p = f.ordner.join("pruefungen").join(format!("{id}-x.md"));
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    let text = format!("---\nid: {id}\nschema: 1\ntyp: pruefung\ntitel: Blatt 1\nart: uebung\nfach: kaputt\nteilaufgaben: []\n---\n");
    std::fs::write(&p, &text).unwrap();
    let e = setze_zweck(&f.v, id, None, Some(Zweck::Verstehen)).unwrap_err();
    assert!(e.to_string().contains("kein lesbares `fach`"), "{e}");
    assert_eq!(std::fs::read_to_string(&p).unwrap(), text);
}
