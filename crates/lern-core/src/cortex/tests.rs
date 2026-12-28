use super::*;
use crate::objekte::{self, Typ};

fn geraet() -> (tempfile::TempDir, tempfile::TempDir, Vault, Id) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    for rel in [
        "T3/Skriptum Optik.pdf",
        "T3/Folien 1.pdf",
        "T3/Blatt 1.pdf",
        "T3/Klausur WS23 Prof Huber.pdf",
        "T3/Klausur 2019.pdf",
        "T3/sub/x.md",
        "Andere/y.pdf",
    ] {
        let p = drive.path().join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, "x").unwrap();
    }
    let id = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::einlesen(&v, id).unwrap();
    (dir, drive, v, id)
}

fn kennung(v: &Vault, vault: Id, pfad: &str) -> Id {
    dateien::dateien(v, vault)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad == pfad)
        .unwrap()
        .kennung
}

#[test]
fn year_and_examiner_come_from_the_file_name() {
    assert_eq!(erkenne_altpruefung("Klausur 2019.pdf"), (Some(2019), None));
    assert_eq!(
        erkenne_altpruefung("Klausur WS23 Prof Huber.pdf"),
        (Some(2023), Some("Huber".into()))
    );
    assert_eq!(
        erkenne_altpruefung("Pruefung SS 2022.pdf"),
        (Some(2022), None)
    );
    assert_eq!(
        erkenne_altpruefung("SoSe22_Prof._Weber.pdf"),
        (Some(2022), Some("Weber".into()))
    );
    assert_eq!(erkenne_altpruefung("WiSe 2021-22.pdf").0, Some(2021));
    assert_eq!(erkenne_altpruefung("Blatt 12.pdf"), (None, None));
    // A page count or a sheet number is no year.
    assert_eq!(erkenne_altpruefung("Klausur 1234.pdf").0, None);
}

#[test]
fn same_examiner_comes_before_another_and_new_before_old() {
    let p = |von: &str, jahr: Option<i32>| Altpruefung {
        datei: Id::new(),
        jahr,
        von: von.into(),
        pruefer: None,
        aufgaben: vec![],
        anmerkung: None,
    };
    let gleich_alt = p("gleich", Some(2018));
    let gleich_neu = p("gleich", Some(2025));
    let anders_neu = p("anders", Some(2025));
    assert!(gewicht(&gleich_neu, 2026) > gewicht(&gleich_alt, 2026));
    assert!(gewicht(&gleich_neu, 2026) > gewicht(&anders_neu, 2026));
    assert!(gewicht(&p("unbekannt", Some(2025)), 2026) > gewicht(&anders_neu, 2026));
    let order = nach_gewicht(
        &[anders_neu.clone(), gleich_alt.clone(), gleich_neu.clone()],
        2026,
    );
    assert_eq!(order[0], gleich_neu);
}

#[test]
fn the_look_through_proposes_kinds_main_script_relevant_files_and_past_exams() {
    let (_d, _dr, v, vault) = geraet();
    dateien::schalter_setzen(&v, vault, "T3", Schalter::Cortex, true).unwrap();
    let d = durchsehen(&v, vault, "T3").unwrap();
    assert!(!d.gespeichert);
    assert!(d.dateien.iter().all(|x| x.pfad.starts_with("T3/")));
    let art = |p: &str| d.dateien.iter().find(|x| x.pfad == p).unwrap().art.clone();
    assert_eq!(art("T3/Blatt 1.pdf"), "uebungsblatt");
    assert_eq!(art("T3/Klausur 2019.pdf"), "altpruefung");
    assert_eq!(
        d.angaben.hauptskriptum,
        Some(kennung(&v, vault, "T3/Skriptum Optik.pdf"))
    );
    assert!(d
        .angaben
        .relevant
        .contains(&kennung(&v, vault, "T3/Blatt 1.pdf")));
    assert_eq!(d.angaben.altpruefungen.len(), 2);
    let huber = d
        .angaben
        .altpruefungen
        .iter()
        .find(|a| a.jahr == Some(2023))
        .unwrap();
    assert_eq!(huber.pruefer.as_deref(), Some("Huber"));
    assert_eq!(
        huber.von, "unbekannt",
        "no examiner known yet to compare with"
    );
}

#[test]
fn an_old_subject_fills_the_proposal_without_writing_anything() {
    let (_d, _dr, v, vault) = geraet();
    let mut fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap();
    fach.doc.set("prof", "Huber");
    fach.doc.set("taschenrechner", true);
    let mut form = serde_yaml::Mapping::new();
    form.insert("art".into(), "muendlich".into());
    fach.doc.set("form", Value::Mapping(form));
    fach.doc.set("hauptskriptum", "Optik/Skriptum Optik.pdf");
    frontmatter::write(&fach.path, &fach.doc).unwrap();

    let d = durchsehen(&v, vault, "T3").unwrap();
    assert_eq!(d.angaben.pruefer.as_deref(), Some("Huber"));
    assert_eq!(d.angaben.form.as_deref(), Some("muendlich"));
    assert_eq!(d.angaben.hilfsmittel, vec!["taschenrechner".to_string()]);
    assert_eq!(
        d.angaben.hauptskriptum,
        Some(kennung(&v, vault, "T3/Skriptum Optik.pdf"))
    );
    let huber = d
        .angaben
        .altpruefungen
        .iter()
        .find(|a| a.jahr == Some(2023))
        .unwrap();
    assert_eq!(huber.von, "gleich");
    assert!(lesen(&v, vault, "T3").unwrap().is_none());
    assert!(!v.path(ORDNER).exists());
}

#[test]
fn setting_up_stores_the_answers_and_keeps_id_and_unknown_fields() {
    let (_d, _dr, v, vault) = geraet();
    let skript = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    let mut a = durchsehen(&v, vault, "T3").unwrap().angaben;
    a.pruefer = Some("Huber".into());
    a.hilfsmittel = vec!["formelsammlung".into(), "taschenrechner".into()];
    a.tiefe = Some("herleiten".into());
    a.altpruefungen[0].anmerkung = Some("anderer Stil".into());
    let c = einrichten(&v, vault, "T3", a.clone()).unwrap();
    assert!(dateien::schalter(&v, vault, "T3").unwrap().cortex);
    assert_eq!(lesen(&v, vault, "T3").unwrap().unwrap(), c);

    let pfad = dateien_im_ordner(&v).unwrap().remove(0);
    let mut doc = frontmatter::read(&pfad).unwrap();
    assert_eq!(doc.get_str("typ"), Some("cortex"));
    assert!(doc.meta.contains_key("schema"));
    doc.set("eigenes", "bleibt");
    frontmatter::write(&pfad, &doc).unwrap();

    a.hauptskriptum = Some(skript);
    a.form = Some("schriftlich".into());
    let neu = einrichten(&v, vault, "T3", a).unwrap();
    assert_eq!(neu.id, c.id, "same file, same ID");
    assert_eq!(dateien_im_ordner(&v).unwrap().len(), 1);
    assert_eq!(
        frontmatter::read(&pfad).unwrap().get_str("eigenes"),
        Some("bleibt")
    );
    assert_eq!(durchsehen(&v, vault, "T3").unwrap().angaben, neu.angaben);
    assert!(durchsehen(&v, vault, "T3").unwrap().gespeichert);
}

#[test]
fn unknown_values_are_refused_and_a_project_has_no_exam_fields() {
    let (_d, _dr, v, vault) = geraet();
    let falsch = Angaben {
        form: Some("online".into()),
        ..Angaben::default()
    };
    assert!(einrichten(&v, vault, "T3", falsch).is_err());
    let projekt = Angaben {
        art: "projekt".into(),
        pruefer: Some("Huber".into()),
        hilfsmittel: vec!["taschenrechner".into()],
        tiefe: Some("nachschauen".into()),
        ..Angaben::default()
    };
    let c = einrichten(&v, vault, "T3", projekt).unwrap();
    assert_eq!(c.angaben.pruefer, None);
    assert!(c.angaben.hilfsmittel.is_empty());
    assert_eq!(c.angaben.tiefe.as_deref(), Some("nachschauen"));
    assert!(
        einrichten(&v, vault, "T3/sub", Angaben::default()).is_err(),
        "top level only"
    );
}

#[test]
fn removing_only_turns_the_switch_off() {
    let (_d, drive, v, vault) = geraet();
    einrichten(&v, vault, "T3", Angaben::default()).unwrap();
    entfernen(&v, vault, "T3").unwrap();
    assert!(!dateien::schalter(&v, vault, "T3").unwrap().cortex);
    assert!(drive.path().join("T3/Skriptum Optik.pdf").is_file());
    assert!(
        lesen(&v, vault, "T3").unwrap().is_some(),
        "the answers stay for next time"
    );
}

#[test]
fn the_position_of_a_folder_says_whether_it_is_or_can_become_a_cortex() {
    let (_d, _dr, v, vault) = geraet();
    let frei = lage(&v, vault, "T3").unwrap();
    assert!(frei.kann_cortex && !frei.ist_cortex && frei.in_cortex.is_none());
    dateien::schalter_setzen(&v, vault, "T3", Schalter::Cortex, true).unwrap();
    let ist = lage(&v, vault, "T3").unwrap();
    assert!(ist.ist_cortex && !ist.kann_cortex);
    let darin = lage(&v, vault, "T3/sub").unwrap();
    assert_eq!(darin.in_cortex.as_deref(), Some("T3"));
    assert!(!darin.kann_cortex);
}

#[test]
fn the_tutor_gets_the_answers_as_rules() {
    let (_d, _dr, v, vault) = geraet();
    let mut a = durchsehen(&v, vault, "T3").unwrap().angaben;
    a.pruefer = Some("Huber".into());
    a.hilfsmittel = vec!["taschenrechner".into(), "formelsammlung".into()];
    a.altpruefungen[1].aufgaben = vec!["2".into(), "3".into()];
    einrichten(&v, vault, "T3", a).unwrap();
    let t = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(t.contains("kein Kopfrechnen"), "{t}");
    assert!(t.contains("keine Formeln"), "{t}");
    assert!(t.contains("Hauptskriptum: Skriptum Optik.pdf"), "{t}");
    assert!(t.contains("nur Aufgaben 2, 3"), "{t}");
    assert!(fuer_tutor_nach_name(&v, "Andere").unwrap().is_none());
}

#[test]
fn a_held_back_exam_is_neither_proposed_nor_named_to_the_tutor() {
    let (_d, _dr, v, vault) = geraet();
    let fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap();
    let dir = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("geheim.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: Geheim\nart: pruefung\nunberuehrt: true\nlink: Klausur 2019.pdf\n---\n",
            Id::new()
        ),
    )
    .unwrap();
    let geheim = kennung(&v, vault, "T3/Klausur 2019.pdf");
    let d = durchsehen(&v, vault, "T3").unwrap();
    assert!(d.dateien.iter().all(|x| x.kennung != geheim));
    assert!(d.angaben.altpruefungen.iter().all(|a| a.datei != geheim));
    assert!(!d.angaben.relevant.contains(&geheim));

    // Stored before it was held back: still never named, and the stored file stays as it is.
    let mut a = d.angaben;
    a.altpruefungen.push(Altpruefung {
        datei: geheim,
        jahr: Some(2019),
        von: "gleich".into(),
        pruefer: None,
        aufgaben: vec![],
        anmerkung: None,
    });
    einrichten(&v, vault, "T3", a).unwrap();
    let t = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(!t.contains("Klausur 2019"), "{t}");
    assert!(t.contains("Klausur WS23"), "{t}");
    assert!(durchsehen(&v, vault, "T3")
        .unwrap()
        .angaben
        .altpruefungen
        .iter()
        .all(|a| a.datei != geheim));
}

#[test]
fn held_back_task_pdf_stays_hidden_and_short_names_do_not_false_match() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let drive = tempfile::tempdir().unwrap();
    for rel in [
        "Optik/geheim_teil.pdf",
        "Optik/1.pdf",
        "Optik/kapitel_1.pdf",
        "Optik/11.pdf",
        "Optik/a.pdf",
        "Optik/klausur_a.pdf",
    ] {
        let p = drive.path().join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b"%PDF").unwrap();
    }
    let dv = dateien::einrichten(&v, drive.path()).unwrap().id;
    dateien::schalter_setzen(&v, dv, "Optik", Schalter::Cortex, true).unwrap();
    dateien::einlesen(&v, dv).unwrap();

    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let pr_dir = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&pr_dir).unwrap();
    let pid = Id::new();
    std::fs::write(
        pr_dir.join(format!("{pid}-p.md")),
        format!(
            "---\nid: {pid}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2026\nart: pruefung\nunberuehrt: true\nlink: 1.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  link: geheim_teil.pdf#page=2\n- nr: '2'\n  punkte: 10\n  link: klausur_a.pdf\n---\n"
        ),
    )
    .unwrap();

    let d = durchsehen(&v, dv, "Optik").unwrap();
    let namen: Vec<&str> = d.dateien.iter().map(|f| f.pfad.as_str()).collect();
    assert!(!namen.contains(&"Optik/geheim_teil.pdf"), "{namen:?}");
    assert!(!namen.contains(&"Optik/1.pdf"), "{namen:?}");
    assert!(!namen.contains(&"Optik/klausur_a.pdf"), "{namen:?}");
    assert!(namen.contains(&"Optik/kapitel_1.pdf"), "{namen:?}");
    assert!(namen.contains(&"Optik/11.pdf"), "{namen:?}");
    assert!(namen.contains(&"Optik/a.pdf"), "{namen:?}");

    // Even if stored before the exam was held back, the tutor never sees the task PDF.
    let geheim_teil = kennung(&v, dv, "Optik/geheim_teil.pdf");
    let kapitel_1 = kennung(&v, dv, "Optik/kapitel_1.pdf");
    let mut a = d.angaben;
    a.altpruefungen.push(Altpruefung {
        datei: geheim_teil,
        jahr: Some(2026),
        von: "gleich".into(),
        pruefer: None,
        aufgaben: vec![],
        anmerkung: None,
    });
    a.altpruefungen.push(Altpruefung {
        datei: kapitel_1,
        jahr: Some(2025),
        von: "gleich".into(),
        pruefer: None,
        aufgaben: vec![],
        anmerkung: None,
    });
    einrichten(&v, dv, "Optik", a).unwrap();
    let t = fuer_tutor_nach_name(&v, "Optik").unwrap().unwrap();
    assert!(!t.contains("geheim_teil.pdf"), "{t}");
    assert!(t.contains("kapitel_1.pdf"), "{t}");
}

#[test]
fn a_removed_cortex_no_longer_feeds_the_tutor() {
    let (_d, _dr, v, vault) = geraet();
    einrichten(&v, vault, "T3", Angaben::default()).unwrap();
    assert!(fuer_tutor_nach_name(&v, "T3").unwrap().is_some());
    entfernen(&v, vault, "T3").unwrap();
    assert!(fuer_tutor_nach_name(&v, "T3").unwrap().is_none());
}

#[test]
fn a_broken_exam_file_is_skipped_and_named_not_fatal() {
    let (_d, _dr, v, vault) = geraet();
    let fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap();
    let dir = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("kaputt.md"), "---\nid: nope\ntyp: pruefung\n---\n").unwrap();
    let d = durchsehen(&v, vault, "T3").unwrap();
    assert_eq!(d.dateien.len(), 6);
    assert_eq!(d.hinweise.len(), 1);
    assert!(d.hinweise[0].contains("kaputt.md"), "{:?}", d.hinweise);

    // The broken file might be a held-back exam: the tutor hears of no past exam until it is fixed.
    einrichten(&v, vault, "T3", d.angaben).unwrap();
    let t = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(!t.contains("Klausur WS23"), "{t}");
    std::fs::remove_file(dir.join("kaputt.md")).unwrap();
    let t = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(t.contains("Klausur WS23"), "{t}");
}

#[test]
fn an_unreadable_exam_folder_is_named_inside_the_vault_only() {
    let (_d, _dr, v, vault) = geraet();
    let fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap();
    // A file where the folder belongs makes the whole folder unreadable.
    std::fs::write(fach.path.parent().unwrap().join("pruefungen"), "x").unwrap();
    let d = durchsehen(&v, vault, "T3").unwrap();
    let root = v.root().display().to_string();
    assert!(
        d.hinweise.iter().all(|h| !h.contains(&root)),
        "{:?}",
        d.hinweise
    );
}

#[test]
fn the_vault_root_is_cut_from_error_texts_with_either_separator() {
    let win = std::path::Path::new(r"C:\Users\x\vault");
    let t = super::ohne_wurzel(r"C:\Users\x\vault\T3\pruefungen: Zugriff verweigert", win);
    assert_eq!(t, r"T3\pruefungen: Zugriff verweigert");
    let unix = std::path::Path::new("/home/x/vault");
    let t = super::ohne_wurzel("/home/x/vault/T3/pruefungen: denied", unix);
    assert_eq!(t, "T3/pruefungen: denied");
}

/// CX1: onboarding stores exam style, prior knowledge, and linked Cortices, drops exam style on
/// projects, strips self-links, and forwards everything plus persistent learning rules to the tutor.
#[test]
fn onboarding_fields_linked_cortices_and_learning_rules_flow_to_tutor() {
    let (_d, _dr, v, vault) = geraet();
    dateien::schalter_setzen(&v, vault, "Andere", Schalter::Cortex, true).unwrap();

    let stand = onboarding_stand(&v, vault, "T3").unwrap();
    assert!(!stand.eingerichtet);
    assert_eq!(stand.andere_cortexe, vec!["Andere".to_string()]);
    assert!(stand.offen.contains(&"pruefungsstil"));
    assert!(stand.offen.contains(&"vorwissen"));
    assert!(stand.offen.contains(&"verknuepft"));

    let mut a = durchsehen(&v, vault, "T3").unwrap().angaben;
    a.pruefungsstil = Some("Rechnungen + kurze Verständnisfragen".into());
    a.vorwissen = Some("Mathe 1-2 sicher, Tensorrechnung unsicher".into());
    a.verknuepft = vec!["Andere".into(), "T3".into(), "Andere".into()];
    let c = einrichten(&v, vault, "T3", a).unwrap();
    assert_eq!(
        c.angaben.pruefungsstil.as_deref(),
        Some("Rechnungen + kurze Verständnisfragen")
    );
    assert_eq!(
        c.angaben.vorwissen.as_deref(),
        Some("Mathe 1-2 sicher, Tensorrechnung unsicher")
    );
    assert_eq!(c.angaben.verknuepft, vec!["Andere".to_string()]);

    let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();
    crate::lehrhinweise::regel_speichern(
        &v,
        "T3",
        "Erklär mir erst die Symbole.",
        Some("chat"),
        jetzt,
    )
    .unwrap();

    let stand_nachher = onboarding_stand(&v, vault, "T3").unwrap();
    assert!(stand_nachher.eingerichtet);
    assert!(stand_nachher.offen.is_empty(), "{:?}", stand_nachher.offen);
    assert_eq!(stand_nachher.lernregeln_anzahl, 1);

    let t = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(
        t.contains("Prüfungsstil: Rechnungen + kurze Verständnisfragen."),
        "{t}"
    );
    assert!(
        t.contains("Vorwissen: Mathe 1-2 sicher, Tensorrechnung unsicher."),
        "{t}"
    );
    assert!(t.contains("Verknüpfte Cortices: Andere."), "{t}");
    assert!(t.contains("Erklär mir erst die Symbole."), "{t}");

    // Persistent learning rules also work for a Cortex name that has not run `einrichten` yet.
    crate::lehrhinweise::regel_speichern(&v, "OhneDatei", "Immer Vergleich zeigen.", None, jetzt)
        .unwrap();
    let nur_regeln = fuer_tutor_nach_name(&v, "OhneDatei").unwrap().unwrap();
    assert!(
        nur_regeln.contains("Immer Vergleich zeigen."),
        "{nur_regeln}"
    );

    // A linked Cortex with a slash is refused; a project drops exam style but keeps prior knowledge.
    let kaputt = Angaben {
        verknuepft: vec!["A/B".into()],
        ..Angaben::default()
    };
    assert!(einrichten(&v, vault, "T3", kaputt).is_err());
    let projekt = einrichten(
        &v,
        vault,
        "T3",
        Angaben {
            art: "projekt".into(),
            pruefungsstil: Some("muss weg".into()),
            vorwissen: Some("Rust Grundlagen".into()),
            ..Angaben::default()
        },
    )
    .unwrap();
    assert_eq!(projekt.angaben.pruefungsstil, None);
    assert_eq!(
        projekt.angaben.vorwissen.as_deref(),
        Some("Rust Grundlagen")
    );
}

/// CX2: End-to-end test for `cortex::frage(thema)` and real log feedback: Messen/Vorwissen-Check,
/// solved/stuck tasks, follow-up questions, side-tile questions, and explanation kinds ("was wirkt")
/// flow back through append-only logs so the next `cortex::frage` builds on them and marks known
/// points to shorten/skip.
#[test]
fn cortex_frage_combines_long_term_short_term_hangs_and_what_works() {
    use crate::bretter::protokoll;
    use crate::frontmatter::{self, Document};
    use serde_json::{json, Value};

    let (_d, _dr, v, _vault) = geraet();
    let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();

    let fach_id = Id::new();
    let thema_id = Id::new();
    let k_sitzt = Id::new();
    let k_check_ok = Id::new();
    let k_check_fehlt = Id::new();

    let mut fach_doc = Document::new(fach_id, "fach", "Theoretische Physik 3");
    fach_doc.set("kuerzel", "T3");
    frontmatter::write(&v.path("faecher/t3/fach.md"), &fach_doc).unwrap();

    let mut thema_doc = Document::new(thema_id, "thema", "Elektrostatik");
    thema_doc.set("fach", fach_id.to_string());
    frontmatter::write(&v.path("faecher/t3/themen/elektrostatik.md"), &thema_doc).unwrap();

    let schreibe_knoten = |id: Id, datei: &str, titel: &str| {
        let mut d = Document::new(id, "knoten", titel);
        d.set("fach", fach_id.to_string());
        d.set("art", "aussage");
        d.set("aussage", titel);
        d.set(
            "themen",
            serde_yaml::Value::Sequence(vec![serde_yaml::Value::String(thema_id.to_string())]),
        );
        frontmatter::write(&v.path(datei), &d).unwrap();
    };
    schreibe_knoten(k_sitzt, "knoten/coulomb.md", "Coulomb-Gesetz");
    schreibe_knoten(k_check_ok, "knoten/gauss.md", "Gaußsches Gesetz");
    schreibe_knoten(k_check_fehlt, "knoten/potential.md", "Skalarpotential");

    let log_event = |e: Value| {
        let Value::Object(m) = e else { panic!() };
        crate::log::append(&v.path(protokoll::ORDNER), "pc", m).unwrap();
    };

    // Long-term evidence on multiple earlier days so `k_sitzt` is `KannEr` (long-term solid).
    for (idx, tag) in [
        "2026-11-10T10:00:00+01:00",
        "2026-11-18T10:00:00+01:00",
        "2026-11-26T10:00:00+01:00",
    ]
    .iter()
    .enumerate()
    {
        log_event(json!({
            "art": "tutor_beleg",
            "id": format!("b-{idx}"),
            "sitzung": format!("s-{idx}"),
            "knoten": [k_sitzt.to_string()],
            "ergebnis": "richtig",
            "hilfe": 0,
            "form": "frage",
            "t": tag,
        }));
    }
    let Value::Object(probe) = json!({
        "art": "belastungsprobe",
        "objekt": k_sitzt.to_string(),
        "bestanden": true,
        "t": "2026-12-01T10:00:00+01:00",
    }) else {
        panic!()
    };
    crate::log::append(&v.path("fortschritt"), "pc", probe).unwrap();

    // Before the recent lesson/exercise: `Coulomb-Gesetz` sits long-term, the other two are missing.
    let vorher = frage(&v, "Elektrostatik", None, jetzt).unwrap();
    assert_eq!(vorher.thema, thema_id);
    assert!(vorher
        .langzeit
        .sitzt
        .iter()
        .any(|k| k.titel == "Coulomb-Gesetz"));
    assert!(vorher
        .langzeit
        .fehlt
        .iter()
        .any(|k| k.titel == "Gaußsches Gesetz"));
    assert!(vorher.kurzzeit.gerade_geuebt.is_empty());
    assert!(vorher.haenger.is_empty());
    assert!(vorher
        .kuerzen_streichen
        .iter()
        .any(|s| s == "Coulomb-Gesetz"));

    // Simulate real session feedback into append-only logs:
    // 1. Messen / Vorwissen-Check (`vb_messung`): `Gaußsches Gesetz` known, `Skalarpotential` missing.
    let vorb_id = Id::new().to_string();
    log_event(json!({
        "art": "vb_messung",
        "vorbereitung": vorb_id,
        "thema": thema_id.to_string(),
        "frage": "f-gauss",
        "text": "Fluss durch geschlossene Fläche?",
        "antwort": "Q/eps0",
        "richtig": true,
        "ergebnis": "gekonnt",
        "knoten": [k_check_ok.to_string()],
        "t": "2026-12-08T10:00:00+01:00",
    }));
    log_event(json!({
        "art": "vb_messung",
        "vorbereitung": vorb_id,
        "thema": thema_id.to_string(),
        "frage": "f-pot",
        "text": "Zusammenhang E und Phi?",
        "antwort": "plus grad",
        "richtig": false,
        "ergebnis": "fehlt",
        "knoten": [k_check_fehlt.to_string()],
        "t": "2026-12-08T10:01:00+01:00",
    }));

    // 2. Lesson/exercise on a board: plan, explanation block (`erklaerart: rechnen`), follow-up
    //    questions (right + wrong), side-tile question, task ansatz, close (`wb_abschluss`), thumbs up.
    let brett = Id::new().to_string();
    let plan = Id::new().to_string();
    let block = Id::new().to_string();
    log_event(json!({
        "art": "wb_plan",
        "brett": brett,
        "plan": plan,
        "ablauf": "lektion",
        "titel": "Gauß und Potential",
        "thema": thema_id.to_string(),
        "t": "2026-12-08T11:00:00+01:00",
    }));
    log_event(json!({
        "art": "wb_block",
        "brett": brett,
        "block": block,
        "erklaerart": "rechnen",
        "thema": thema_id.to_string(),
        "t": "2026-12-08T11:05:00+01:00",
    }));
    log_event(json!({
        "art": "wb_frage",
        "brett": brett,
        "plan": plan,
        "frage": "fq-1",
        "text": "Wie groß ist der Fluss bei symmetrischer Kugel?",
        "t": "2026-12-08T11:06:00+01:00",
    }));
    log_event(json!({
        "art": "wb_frage_beantwortet",
        "brett": brett,
        "frage": "fq-1",
        "richtig": true,
        "t": "2026-12-08T11:07:00+01:00",
    }));
    log_event(json!({
        "art": "wb_frage",
        "brett": brett,
        "plan": plan,
        "frage": "fq-2",
        "text": "Welches Vorzeichen hat E = -grad Phi?",
        "t": "2026-12-08T11:08:00+01:00",
    }));
    log_event(json!({
        "art": "wb_frage_beantwortet",
        "brett": brett,
        "frage": "fq-2",
        "richtig": false,
        "t": "2026-12-08T11:09:00+01:00",
    }));
    log_event(json!({
        "art": "wb_feedback",
        "brett": brett,
        "block": block,
        "gut": true,
        "t": "2026-12-08T11:10:00+01:00",
    }));
    log_event(json!({
        "art": "wb_nebenkachel",
        "brett": brett,
        "sorte": "frage",
        "nummer": "1a",
        "text": "Warum verschwindet das Feld im Hohlraum?",
        "t": "2026-12-08T11:12:00+01:00",
    }));
    log_event(json!({
        "art": "wb_ansatz",
        "brett": brett,
        "plan": plan,
        "schritt": 0,
        "urteil": "allein",
        "hilfe": 0,
        "thema": thema_id.to_string(),
        "t": "2026-12-08T11:15:00+01:00",
    }));
    log_event(json!({
        "art": "wb_abschluss",
        "brett": brett,
        "plan": plan,
        "allein": ["Kugelsymmetrie anwenden"],
        "mit_hilfe": ["Vorzeichen beim Gradienten"],
        "offen": ["Randbedingungen an Metallflächen"],
        "t": "2026-12-08T11:20:00+01:00",
    }));

    // Next `cortex::frage` builds on all of it (and does not store anything new).
    let start = std::time::Instant::now();
    let nachher = frage(&v, "Elektrostatik", None, jetzt).unwrap();
    let dauer = start.elapsed();
    assert!(dauer < std::time::Duration::from_secs(2), "{dauer:?}");

    // `vb_messung` updated `lernstand`: `Gaußsches Gesetz` is no longer `fehlt`.
    assert!(
        !nachher
            .langzeit
            .fehlt
            .iter()
            .any(|k| k.titel == "Gaußsches Gesetz"),
        "expected Gaußsches Gesetz to leave fehlt after vb_messung: {:?}",
        nachher.langzeit
    );
    assert!(nachher
        .kurzzeit
        .nachgeprueft_sitzt
        .iter()
        .any(|s| s == "Gaußsches Gesetz"));
    assert!(nachher
        .kurzzeit
        .nachgeprueft_fehlt
        .iter()
        .any(|s| s == "Skalarpotential"));

    // Short-term state reflects recent lesson and solved items.
    assert!(nachher
        .kurzzeit
        .letzte_einheit
        .as_deref()
        .is_some_and(|e| e.contains("Gauß und Potential")));
    assert!(nachher
        .kurzzeit
        .gerade_geuebt
        .iter()
        .any(|g| g.contains("Kugelsymmetrie anwenden")));
    assert!(nachher
        .kurzzeit
        .sitzt_gerade
        .iter()
        .any(|s| s == "Kugelsymmetrie anwenden"));

    // Hangs include side-tile question, wrong follow-up question, open/mit_hilfe items, and failed check.
    let haenger_text = nachher.haenger.join(" | ");
    assert!(
        haenger_text.contains("Hohlraum"),
        "expected side-tile question in haenger: {haenger_text}"
    );
    assert!(
        haenger_text.contains("Skalarpotential") || haenger_text.contains("Randbedingungen"),
        "expected failed check or open item in haenger: {haenger_text}"
    );

    // "Was wirkt" picks up `Rechnen` from `wb_block` + follow-up + feedback.
    assert!(
        nachher
            .langzeit
            .was_wirkt
            .as_deref()
            .is_some_and(|w| w.contains("Rechnen")),
        "expected Rechnen in was_wirkt: {:?}",
        nachher.langzeit.was_wirkt
    );

    // `kuerzen_streichen` contains solid + freshly confirmed items, never freshly failed ones.
    assert!(nachher
        .kuerzen_streichen
        .iter()
        .any(|s| s == "Coulomb-Gesetz"));
    assert!(nachher
        .kuerzen_streichen
        .iter()
        .any(|s| s == "Gaußsches Gesetz"));
    assert!(nachher
        .kuerzen_streichen
        .iter()
        .any(|s| s == "Kugelsymmetrie anwenden"));
    assert!(!nachher
        .kuerzen_streichen
        .iter()
        .any(|s| s == "Skalarpotential"));

    // Summary text carries all key sections.
    assert!(nachher.text.contains("Langzeit:"), "{}", nachher.text);
    assert!(nachher.text.contains("Kurzzeit"), "{}", nachher.text);
    assert!(nachher.text.contains("Hänger:"), "{}", nachher.text);
    assert!(nachher.text.contains("Was wirkt:"), "{}", nachher.text);
    assert!(
        nachher.text.contains("Kürzen/Streichen:"),
        "{}",
        nachher.text
    );
}

#[test]
fn mathe_kontext_roundtrips_through_cortex_file() {
    let (_d, _dr, v, vault) = geraet();
    let ctx = MatheKontext::natuerlich_hbar_c();
    let angaben = Angaben {
        mathe_kontext: Some(ctx.clone()),
        ..Angaben::default()
    };
    einrichten(&v, vault, "T3", angaben).unwrap();
    let geladen = lesen(&v, vault, "T3").unwrap().unwrap();
    assert_eq!(geladen.angaben.mathe_kontext.as_ref(), Some(&ctx));
}

#[test]
fn notations_delta_in_mathe_kontext_and_script_cache_reach_tutor_prompt() {
    let (_d, drive, v, vault) = geraet();
    let haupt = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    let pdf_pfad = drive.path().join("T3/Skriptum Optik.pdf");
    std::fs::write(&pdf_pfad, crate::testvault::pdf("Optik", 8)).unwrap();
    crate::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();

    // Validation rejects oversized or multi-line deltas via `bereinigt`.
    let zu_viele: Vec<String> = (1..=crate::skript_cache::MAX_DELTA_ZEILEN + 1)
        .map(|i| format!("Delta {i}"))
        .collect();
    let mut bad = MatheKontext::standard_si();
    bad.notations_delta = zu_viele;
    assert!(bereinigt(Angaben {
        mathe_kontext: Some(bad),
        ..Angaben::default()
    })
    .is_err());

    // Populate script cache with delta, TOC, and formula register.
    let seiten = vec![crate::quelltext::SeitenText {
        seite: 2,
        text: "Satz 1.1: Fermat-Prinzip\nL = int n ds (1.1)".into(),
    }];
    crate::pdftext::ablegen(&v, "T3/Skriptum Optik.pdf", &seiten).unwrap();
    let auftrag = crate::skript_cache::auftrag(&v, "T3/Skriptum Optik.pdf").unwrap();
    crate::skript_cache::annehmen(
        &v,
        &auftrag,
        &serde_json::json!({
            "notations_delta": ["Gauß-Einheiten", "U statt V für Potential"],
            "toc": [
                {"titel": "1 Strahlenoptik", "ebene": 1, "seite": 1},
                {"titel": "2 Wellenoptik", "ebene": 1, "seite": 5},
            ],
        }),
    )
    .unwrap();

    // Cortex without explicit delta falls back to the fresh cache for `hauptskriptum`.
    einrichten(
        &v,
        vault,
        "T3",
        Angaben {
            hauptskriptum: Some(haupt),
            mathe_kontext: Some(MatheKontext::standard_si()),
            ..Angaben::default()
        },
    )
    .unwrap();
    let text = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(text.contains("Notations-Delta"), "{text}");
    assert!(text.contains("U statt V für Potential"), "{text}");
    assert!(text.contains("Inhaltsverzeichnis"), "{text}");
    assert!(text.contains("1 Strahlenoptik"), "{text}");
    assert!(text.contains("Fermat-Prinzip"), "{text}");

    // Saving a corrected delta into `mathe_kontext` preserves existing fields and wins over cache.
    notations_delta_setzen(&v, vault, "T3", &["Phi statt V".into()]).unwrap();
    let neu = lesen(&v, vault, "T3").unwrap().unwrap();
    let mk = neu.angaben.mathe_kontext.unwrap();
    assert_eq!(mk.einheitensystem, Einheitensystem::Si);
    assert!(mk.symbole.contains_key("m"));
    assert_eq!(mk.notations_delta, vec!["Phi statt V"]);
    let text_neu = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(text_neu.contains("Phi statt V"), "{text_neu}");
    assert!(!text_neu.contains("U statt V für Potential"), "{text_neu}");

    // Stale PDF cache disappears from the tutor text (while explicit `mathe_kontext` stays).
    let mut b = std::fs::read(&pdf_pfad).unwrap();
    b.extend_from_slice(b"% geaendert");
    std::fs::write(&pdf_pfad, b).unwrap();
    let text_stale = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(text_stale.contains("Phi statt V"), "{text_stale}");
    assert!(!text_stale.contains("1 Strahlenoptik"), "{text_stale}");

    // Refuses to create or silently re-enable a missing or removed Cortex.
    assert!(notations_delta_setzen(&v, vault, "T4", &["U statt V".into()]).is_err());
    assert!(!dateien::schalter(&v, vault, "T4").unwrap().cortex);
    assert!(lesen(&v, vault, "T4").unwrap().is_none());
    entfernen(&v, vault, "T3").unwrap();
    assert!(notations_delta_setzen(&v, vault, "T3", &["V statt Phi".into()]).is_err());
    assert!(!dateien::schalter(&v, vault, "T3").unwrap().cortex);
}

#[test]
fn fuer_tutor_nach_name_uses_fach_md_hauptskriptum_when_cortex_has_none() {
    let (_d, drive, v, vault) = geraet();
    let pdf_pfad = drive.path().join("T3/Skriptum Optik.pdf");
    std::fs::write(&pdf_pfad, crate::testvault::pdf("Optik", 6)).unwrap();
    crate::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();

    // `fach.md` names the Prio-1 script; the Cortex setup leaves `hauptskriptum` unset.
    let fach = objekte::create(&v, Typ::Fach, "T3", None).unwrap();
    let fach_text = std::fs::read_to_string(&fach.path).unwrap();
    std::fs::write(
        &fach.path,
        fach_text.replacen(
            "\n---\n",
            "\nhauptskriptum: T3/Skriptum Optik.pdf\n---\n",
            1,
        ),
    )
    .unwrap();
    einrichten(&v, vault, "T3", Angaben::default()).unwrap();

    crate::pdftext::ablegen(
        &v,
        "T3/Skriptum Optik.pdf",
        &[crate::quelltext::SeitenText {
            seite: 4,
            text: "Satz 2.1: Snellius".into(),
        }],
    )
    .unwrap();
    let auftrag = crate::skript_cache::auftrag(&v, "T3/Skriptum Optik.pdf").unwrap();
    crate::skript_cache::annehmen(
        &v,
        &auftrag,
        &serde_json::json!({
            "notations_delta": ["U statt V"],
            "toc": [{"titel": "2 Brechung", "ebene": 1, "seite": 4}],
        }),
    )
    .unwrap();

    let text = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(text.contains("U statt V"), "{text}");
    assert!(text.contains("2 Brechung"), "{text}");
    assert!(text.contains("Snellius"), "{text}");

    let skript = skript_hinweis_fuer_tutor(&v, "T3").unwrap().unwrap();
    assert!(skript.contains("Notations-Delta"), "{skript}");
    assert!(skript.contains("U statt V"), "{skript}");
    assert!(skript.contains("pdf_seiten"), "{skript}");
    assert!(skript.contains("2 Brechung"), "{skript}");
    assert!(skript.contains("Snellius"), "{skript}");

    // Disabled Cortex hides cached script hints as well.
    entfernen(&v, vault, "T3").unwrap();
    assert!(skript_hinweis_fuer_tutor(&v, "T3").unwrap().is_none());
}

#[test]
fn subject_correction_syncs_over_existing_cortex_delta_and_brief_reaches_tutor() {
    let (_d, drive, v, vault) = geraet();
    let haupt = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    std::fs::write(
        drive.path().join("T3/Skriptum Optik.pdf"),
        crate::testvault::pdf("Optik", 4),
    )
    .unwrap();
    crate::pdf::ordner_hinzufuegen(&v, drive.path()).unwrap();

    let mut mk = MatheKontext::standard_si();
    mk.notations_delta = vec!["Altes Cortex-Delta".into()];
    einrichten(
        &v,
        vault,
        "T3",
        Angaben {
            hauptskriptum: Some(haupt),
            mathe_kontext: Some(mk),
            ..Angaben::default()
        },
    )
    .unwrap();

    // Subject-view correction replaces the previously set Cortex delta immediately.
    let updated = sync_notations_delta_fuer_hauptskriptum(
        &v,
        "T3/Skriptum Optik.pdf",
        &["Neu statt Alt".into()],
    )
    .unwrap();
    assert_eq!(updated, 1);
    let text = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(text.contains("Neu statt Alt"), "{text}");
    assert!(!text.contains("Altes Cortex-Delta"), "{text}");

    // Post-session plain-text brief appears in the tutor prompt with zero log scans.
    let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-21T10:00:00+01:00").unwrap();
    let auf = crate::sitzung_steckbrief::auftrag(&v, Some("T3"), "b1", jetzt).unwrap();
    crate::sitzung_steckbrief::annehmen(
        &v,
        &auf,
        &serde_json::json!({
            "staerken": ["Herleitung sitzt"],
            "luecken": ["Grenzfall offen"],
            "fehler": ["Faktor 2 vergessen"],
        }),
    )
    .unwrap();
    let text_mit_brief = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(
        text_mit_brief.contains("Faktor 2 vergessen"),
        "{text_mit_brief}"
    );
    assert!(
        text_mit_brief.contains("Herleitung sitzt"),
        "{text_mit_brief}"
    );
}

#[test]
fn wf6_roundtrip_and_backward_compatibility_for_old_cortex_files() {
    let (_d, _dr, v, vault) = geraet();
    let haupt = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    let zweit = kennung(&v, vault, "T3/Folien 1.pdf");
    let blatt = kennung(&v, vault, "T3/Blatt 1.pdf");
    let klausur_alt = kennung(&v, vault, "T3/Klausur 2019.pdf");
    let klausur_neu = kennung(&v, vault, "T3/Klausur WS23 Prof Huber.pdf");

    // 1. Full WF6 roundtrip including notation, source roles, hilfsmittel (skript), dauer_min,
    //    termin, notenschluessel, aufgespart, and entwurf autosave.
    let mut loesung_zu = std::collections::BTreeMap::new();
    loesung_zu.insert(zweit, blatt);
    let angaben = Angaben {
        art: "fach".into(),
        hauptskriptum: Some(haupt),
        zweitskript: vec![zweit],
        loesung_zu,
        ignorieren: vec![klausur_alt],
        pruefer: Some("Prof. Huber".into()),
        form: Some("schriftlich".into()),
        dauer_min: Some(90),
        termin: Some("2027-01-25".into()),
        notenschluessel: Some(vec![87.5, 75.0, 62.5, 50.0]),
        hilfsmittel: vec!["skript".into(), "taschenrechner".into()],
        altpruefungen: vec![Altpruefung {
            datei: klausur_neu,
            jahr: Some(2023),
            von: "gleich".into(),
            pruefer: Some("Huber".into()),
            aufgaben: vec![],
            anmerkung: None,
        }],
        aufgespart: vec![klausur_neu],
        notation: vec![NotationsEintrag {
            symbol: "\\varphi".into(),
            bedeutung: "elektrisches Potential".into(),
            einheit: Some("V".into()),
            standard_abweichung: Some("statt V im Zweitskript".into()),
            quelle: Some("Skriptum Optik.pdf".into()),
        }],
        ..Angaben::default()
    };

    let entwurf = entwurf_speichern(&v, vault, "T3", angaben.clone()).unwrap();
    assert!(entwurf.angaben.entwurf);
    let gelesen = lesen(&v, vault, "T3").unwrap().unwrap();
    assert!(gelesen.angaben.entwurf);
    assert_eq!(gelesen.angaben.dauer_min, Some(90));
    assert_eq!(gelesen.angaben.termin.as_deref(), Some("2027-01-25"));
    assert_eq!(
        gelesen.angaben.notenschluessel,
        Some(vec![87.5, 75.0, 62.5, 50.0])
    );
    assert_eq!(
        gelesen.angaben.hilfsmittel,
        vec!["skript", "taschenrechner"]
    );
    assert_eq!(gelesen.angaben.zweitskript, vec![zweit]);
    assert_eq!(gelesen.angaben.ignorieren, vec![klausur_alt]);
    assert_eq!(gelesen.angaben.loesung_zu.get(&zweit), Some(&blatt));
    assert!(gelesen.angaben.ist_aufgespart(klausur_neu));
    assert_eq!(gelesen.angaben.notation.len(), 1);
    assert_eq!(gelesen.angaben.notation[0].symbol, "\\varphi");

    // Validation rejects contradictory `nichts` + another aid, invalid termin, invalid grade key.
    assert!(bereinigt(Angaben {
        hilfsmittel: vec!["nichts".into(), "taschenrechner".into()],
        ..Angaben::default()
    })
    .is_err());
    assert!(bereinigt(Angaben {
        hilfsmittel: vec!["nichts".into()],
        ..Angaben::default()
    })
    .is_ok());
    assert!(bereinigt(Angaben {
        termin: Some("25.01.2027".into()),
        ..Angaben::default()
    })
    .is_err());
    assert!(bereinigt(Angaben {
        notenschluessel: Some(vec![50.0, 62.5, 75.0, 87.5]),
        ..Angaben::default()
    })
    .is_err());

    // 2. Legacy `cortexe/*.md` without any new fields loads cleanly with defaults, and inline
    //    `aufgespart: true` inside `altpruefungen` is honored.
    let legacy_id = Id::new();
    std::fs::write(
        v.path(ORDNER).join(format!("{legacy_id}-legacy.md")),
        format!(
            "---\nid: {legacy_id}\ntyp: cortex\nschema: 1\ntitel: Legacy\ndatei_vault: {vault}\nordner: Legacy\nart: fach\nhilfsmittel:\n  - taschenrechner\naltpruefungen:\n  - datei: {klausur_neu}\n    jahr: 2023\n    von: gleich\n    aufgespart: true\n---\n"
        ),
    )
    .unwrap();
    let legacy = lesen(&v, vault, "Legacy").unwrap().unwrap();
    assert_eq!(legacy.angaben.art, "fach");
    assert_eq!(legacy.angaben.hilfsmittel, vec!["taschenrechner"]);
    assert!(legacy.angaben.notation.is_empty());
    assert!(legacy.angaben.zweitskript.is_empty());
    assert!(legacy.angaben.loesung_zu.is_empty());
    assert!(legacy.angaben.ignorieren.is_empty());
    assert_eq!(legacy.angaben.dauer_min, None);
    assert_eq!(legacy.angaben.termin, None);
    assert_eq!(legacy.angaben.notenschluessel, None);
    assert!(!legacy.angaben.entwurf);
    assert!(legacy.angaben.ist_aufgespart(klausur_neu));
}

#[test]
fn cortex_auffrischen_adds_new_files_without_overwriting_manual_roles_or_settings() {
    let (_d, drive, v, vault) = geraet();
    let haupt = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    let folien = kennung(&v, vault, "T3/Folien 1.pdf");
    let klausur = kennung(&v, vault, "T3/Klausur WS23 Prof Huber.pdf");

    // Set up manual roles and settings: Folien manually marked as ignorieren, Klausur aufgespart.
    let mut initial = durchsehen(&v, vault, "T3").unwrap().angaben;
    initial.hauptskriptum = Some(haupt);
    initial.ignorieren = vec![folien];
    initial.aufgespart = vec![klausur];
    initial.pruefer = Some("Prof. Huber".into());
    initial.dauer_min = Some(120);
    initial.hilfsmittel = vec!["nichts".into()];
    initial.notation = vec![NotationsEintrag {
        symbol: "E".into(),
        bedeutung: "elektrisches Feld".into(),
        einheit: Some("V/m".into()),
        standard_abweichung: None,
        quelle: Some("Skriptum Optik.pdf".into()),
    }];
    einrichten(&v, vault, "T3", initial).unwrap();

    // Drop three new files into the folder on disk.
    for rel in [
        "T3/Übungsblatt 9.pdf",
        "T3/Skriptum Zusatz.pdf",
        "T3/Klausur WS25 Prof Huber.pdf",
    ] {
        std::fs::write(drive.path().join(rel), b"%PDF-1.4").unwrap();
    }

    let ergebnis = cortex_auffrischen(&v, vault, "T3").unwrap();
    assert_eq!(ergebnis.neue_dateien.len(), 3);

    let a = &ergebnis.cortex.angaben;
    // Manual settings & roles preserved untouched.
    assert_eq!(a.hauptskriptum, Some(haupt));
    assert_eq!(a.ignorieren, vec![folien]);
    assert_eq!(a.aufgespart, vec![klausur]);
    assert_eq!(a.dauer_min, Some(120));
    assert_eq!(a.hilfsmittel, vec!["nichts"]);
    assert_eq!(a.notation.len(), 1);
    assert_eq!(a.notation[0].symbol, "E");

    // New files added with proposed roles: second script goes to zweitskript (not hauptskriptum),
    // new exercise sheet to relevant, new exam to altpruefungen with examiner match.
    let zusatz = kennung(&v, vault, "T3/Skriptum Zusatz.pdf");
    let blatt9 = kennung(&v, vault, "T3/Übungsblatt 9.pdf");
    let ws25 = kennung(&v, vault, "T3/Klausur WS25 Prof Huber.pdf");
    assert!(a.zweitskript.contains(&zusatz));
    assert!(a.relevant.contains(&blatt9));
    let neu_alt = a.altpruefungen.iter().find(|p| p.datei == ws25).unwrap();
    assert_eq!(neu_alt.jahr, Some(2025));
    assert_eq!(neu_alt.von, "gleich");

    // Second refresh with no new files is a clean no-op.
    let nochmal = cortex_auffrischen(&v, vault, "T3").unwrap();
    assert!(nochmal.neue_dateien.is_empty());
}

#[test]
fn fuer_tutor_renders_notation_table_and_strict_aufgespart_lock_list() {
    let (_d, _dr, v, vault) = geraet();
    let haupt = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    let zweit = kennung(&v, vault, "T3/Folien 1.pdf");
    let offen = kennung(&v, vault, "T3/Klausur 2019.pdf");
    let gesperrt = kennung(&v, vault, "T3/Klausur WS23 Prof Huber.pdf");

    einrichten(
        &v,
        vault,
        "T3",
        Angaben {
            art: "fach".into(),
            hauptskriptum: Some(haupt),
            zweitskript: vec![zweit],
            dauer_min: Some(90),
            termin: Some("2027-02-10".into()),
            notenschluessel: Some(vec![87.5, 75.0, 62.5, 50.0]),
            hilfsmittel: vec!["skript".into()],
            altpruefungen: vec![
                Altpruefung {
                    datei: offen,
                    jahr: Some(2019),
                    von: "anders".into(),
                    pruefer: None,
                    aufgaben: vec![],
                    anmerkung: Some("Rechenlastig".into()),
                },
                Altpruefung {
                    datei: gesperrt,
                    jahr: Some(2023),
                    von: "gleich".into(),
                    pruefer: Some("Huber".into()),
                    aufgaben: vec!["1".into()],
                    anmerkung: Some("Geheime Musteraufgabe".into()),
                },
            ],
            aufgespart: vec![gesperrt],
            notation: vec![NotationsEintrag {
                symbol: "\\varphi".into(),
                bedeutung: "elektrisches Potential".into(),
                einheit: Some("V".into()),
                standard_abweichung: Some("statt V im Zweitskript".into()),
                quelle: Some("Skriptum Optik.pdf".into()),
            }],
            ..Angaben::default()
        },
    )
    .unwrap();

    let text = fuer_tutor_nach_name(&v, "T3").unwrap().unwrap();
    assert!(text.contains("Prüfungsdauer: 90 Minuten."), "{text}");
    assert!(text.contains("Prüfungstermin: 2027-02-10."), "{text}");
    assert!(text.contains("87.5% / 75% / 62.5% / 50%"), "{text}");
    assert!(text.contains("Skript / Open-Book erlaubt"), "{text}");
    assert!(
        text.contains("Zweitskripte (ergänzend): Folien 1.pdf."),
        "{text}"
    );
    assert!(text.contains("Notationstabelle"), "{text}");
    assert!(text.contains("\\varphi: elektrisches Potential [Einheit: V] (Abweichung: statt V im Zweitskript) — Quelle: Skriptum Optik.pdf"), "{text}");
    assert!(text.contains("Klausur 2019.pdf"), "{text}");
    // Strictly locked: neither filename nor annotation of the saved exam leaks, and the strict
    // lock list explicitly warns the tutor.
    assert!(text.contains("STRIKT GESPERRT"), "{text}");
    assert!(!text.contains("Klausur WS23"), "{text}");
    assert!(!text.contains("Geheime Musteraufgabe"), "{text}");
}

#[test]
fn datei_prioritaet_setzen_und_lesen_erhaelt_andere_felder_und_prueft_grenzen() {
    let (_d, drive, v, vault) = geraet();
    let skript = kennung(&v, vault, "T3/Skriptum Optik.pdf");
    let klausur = kennung(&v, vault, "T3/Klausur 2019.pdf");
    let fremd = kennung(&v, vault, "Andere/y.pdf");

    einrichten(
        &v,
        vault,
        "T3",
        Angaben {
            art: "fach".into(),
            hauptskriptum: Some(skript),
            dauer_min: Some(90),
            ..Angaben::default()
        },
    )
    .unwrap();
    let vor_id = lesen(&v, vault, "T3").unwrap().unwrap().id;

    // Set priorities for script and past exam.
    assert_eq!(
        datei_prioritaet_setzen(&v, vault, "T3", skript, Some(crate::uebersicht::Prio::Hoch))
            .unwrap(),
        Some(crate::uebersicht::Prio::Hoch)
    );
    assert_eq!(
        datei_prioritaet_setzen(
            &v,
            vault,
            "T3",
            klausur,
            Some(crate::uebersicht::Prio::Mittel)
        )
        .unwrap(),
        Some(crate::uebersicht::Prio::Mittel)
    );
    let map = datei_prioritaeten(&v, vault).unwrap();
    assert_eq!(map.get(&skript), Some(&crate::uebersicht::Prio::Hoch));
    assert_eq!(map.get(&klausur), Some(&crate::uebersicht::Prio::Mittel));

    // Existing Cortex ID and other fields remain untouched.
    let nach = lesen(&v, vault, "T3").unwrap().unwrap();
    assert_eq!(nach.id, vor_id);
    assert_eq!(nach.angaben.hauptskriptum, Some(skript));
    assert_eq!(nach.angaben.dauer_min, Some(90));

    // Change and clear priority.
    assert_eq!(
        datei_prioritaet_setzen(
            &v,
            vault,
            "T3",
            klausur,
            Some(crate::uebersicht::Prio::Niedrig)
        )
        .unwrap(),
        Some(crate::uebersicht::Prio::Niedrig)
    );
    assert_eq!(
        datei_prioritaeten(&v, vault).unwrap().get(&klausur),
        Some(&crate::uebersicht::Prio::Niedrig)
    );
    assert_eq!(
        datei_prioritaet_setzen(&v, vault, "T3", klausur, None).unwrap(),
        None
    );
    assert!(!datei_prioritaeten(&v, vault)
        .unwrap()
        .contains_key(&klausur));

    // File outside T3 folder without Cortex assignment is rejected; once assigned it works.
    assert!(
        datei_prioritaet_setzen(&v, vault, "T3", fremd, Some(crate::uebersicht::Prio::Hoch))
            .is_err()
    );
    dateien::einordnen(&v, vault, fremd, "uebungsblatt", Some("T3")).unwrap();
    assert_eq!(
        datei_prioritaet_setzen(
            &v,
            vault,
            "T3",
            fremd,
            Some(crate::uebersicht::Prio::Mittel)
        )
        .unwrap(),
        Some(crate::uebersicht::Prio::Mittel)
    );

    // Non-Cortex folder and unknown file ID are rejected.
    assert!(datei_prioritaet_setzen(
        &v,
        vault,
        "Andere",
        fremd,
        Some(crate::uebersicht::Prio::Hoch)
    )
    .is_err());
    assert!(datei_prioritaet_setzen(
        &v,
        vault,
        "T3",
        Id::new(),
        Some(crate::uebersicht::Prio::Hoch)
    )
    .is_err());

    // Different Datei-Vault does not see T3's priorities.
    assert!(datei_prioritaeten(&v, Id::new()).unwrap().is_empty());

    // Disabling the Cortex hides its priorities without deleting them from the file.
    entfernen(&v, vault, "T3").unwrap();
    assert!(datei_prioritaeten(&v, vault).unwrap().is_empty());
    assert!(datei_prioritaet_setzen(
        &v,
        vault,
        "T3",
        skript,
        Some(crate::uebersicht::Prio::Niedrig)
    )
    .is_err());
    assert_eq!(
        lesen(&v, vault, "T3")
            .unwrap()
            .unwrap()
            .angaben
            .prioritaeten
            .get(&skript),
        Some(&crate::uebersicht::Prio::Hoch)
    );

    // Setting priority works on an active Cortex that has no cortexe/*.md file yet.
    std::fs::create_dir_all(drive.path().join("E4")).unwrap();
    std::fs::write(drive.path().join("E4/Folien.pdf"), b"%PDF-1.4").unwrap();
    dateien::einlesen(&v, vault).unwrap();
    dateien::schalter_setzen(&v, vault, "E4", Schalter::Cortex, true).unwrap();
    let folien = kennung(&v, vault, "E4/Folien.pdf");
    assert_eq!(
        datei_prioritaet_setzen(&v, vault, "E4", folien, Some(crate::uebersicht::Prio::Hoch))
            .unwrap(),
        Some(crate::uebersicht::Prio::Hoch)
    );
    assert_eq!(
        datei_prioritaeten(&v, vault).unwrap().get(&folien),
        Some(&crate::uebersicht::Prio::Hoch)
    );
}

#[test]
fn datei_prioritaet_erhaelt_vorschlaege_und_ueberlebt_einrichten() {
    let (_d, drive, v, vault) = geraet();
    dateien::schalter_setzen(&v, vault, "T3", Schalter::Cortex, true).unwrap();
    let blatt = kennung(&v, vault, "T3/Blatt 1.pdf");
    let fremd = kennung(&v, vault, "Andere/y.pdf");
    dateien::einordnen(&v, vault, fremd, "uebungsblatt", Some("T3")).unwrap();

    // 1. Before setup exists, setting a priority keeps all proposals from `durchsehen`.
    let vorher = durchsehen(&v, vault, "T3").unwrap();
    assert!(!vorher.gespeichert);
    assert!(vorher.angaben.hauptskriptum.is_some());
    assert!(!vorher.angaben.relevant.is_empty());
    assert!(!vorher.angaben.altpruefungen.is_empty());

    datei_prioritaet_setzen(&v, vault, "T3", blatt, Some(crate::uebersicht::Prio::Hoch)).unwrap();
    let nachher = durchsehen(&v, vault, "T3").unwrap();
    assert_eq!(nachher.angaben.hauptskriptum, vorher.angaben.hauptskriptum);
    assert_eq!(nachher.angaben.relevant, vorher.angaben.relevant);
    assert_eq!(nachher.angaben.altpruefungen, vorher.angaben.altpruefungen);
    assert_eq!(nachher.angaben.pruefer, vorher.angaben.pruefer);
    assert_eq!(nachher.angaben.form, vorher.angaben.form);
    assert_eq!(nachher.angaben.hilfsmittel, vorher.angaben.hilfsmittel);
    assert!(nachher.angaben.entwurf);
    assert_eq!(
        nachher.angaben.prioritaeten.get(&blatt),
        Some(&crate::uebersicht::Prio::Hoch)
    );

    // 2. Saving `durchsehen` output via `einrichten` keeps priorities hidden from `durchsehen`
    //    (assigned file outside the folder and a locally missing file).
    datei_prioritaet_setzen(&v, vault, "T3", fremd, Some(crate::uebersicht::Prio::Hoch)).unwrap();
    let blatt_pfad = drive.path().join("T3/Blatt 1.pdf");
    let blatt_inhalt = std::fs::read(&blatt_pfad).unwrap();
    std::fs::remove_file(&blatt_pfad).unwrap();
    dateien::einlesen(&v, vault).unwrap();

    let gefiltert = durchsehen(&v, vault, "T3").unwrap();
    assert!(!gefiltert.angaben.prioritaeten.contains_key(&fremd));
    assert!(!gefiltert.angaben.prioritaeten.contains_key(&blatt));
    einrichten(&v, vault, "T3", gefiltert.angaben).unwrap();

    let gespeichert = lesen(&v, vault, "T3").unwrap().unwrap();
    assert_eq!(
        gespeichert.angaben.prioritaeten.get(&fremd),
        Some(&crate::uebersicht::Prio::Hoch)
    );
    assert_eq!(
        gespeichert.angaben.prioritaeten.get(&blatt),
        Some(&crate::uebersicht::Prio::Hoch)
    );
    std::fs::write(&blatt_pfad, blatt_inhalt).unwrap();
}
