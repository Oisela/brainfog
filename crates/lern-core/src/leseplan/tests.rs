use std::fs;

use chrono::{DateTime, FixedOffset, NaiveDate};

use super::*;
use crate::objekte::{self, Typ};

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn um(t: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&format!("{t}+01:00")).unwrap()
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: String,
    thema: Id,
    ordner: PathBuf,
}

/// A subject without any date: a plan needs none.
fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let id = f.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(id)).unwrap();
    Fix {
        fach: id.to_string(),
        thema: thema.id().unwrap(),
        ordner: f.path.parent().unwrap().to_path_buf(),
        _dir: dir,
        v,
    }
}

fn kopf(fach: &str, abschnitte: &str) -> String {
    format!(
        "---\nid: 01M61H2CE45YKR6N0PCTWSMM3D\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {fach}\nabschnitte:\n{abschnitte}---\n"
    )
}

impl Fix {
    fn plan(&self, abschnitte: &str) {
        fs::write(self.ordner.join(DATEI), kopf(&self.fach, abschnitte)).unwrap();
    }

    fn plan_von(&self, fach: &str) -> Leseplan {
        lies(&self.v, fach).unwrap().unwrap()
    }

    fn lesen(&self) -> Leseplan {
        self.plan_von(&self.fach)
    }

    fn haken(&self, nr: &str, gelesen: bool) {
        abhaken(&self.v, &self.fach, nr, gelesen, um("2026-11-02T10:00:00")).unwrap();
    }
}

const DREI: &str = "- nr: '1'\n  titel: Eins\n- nr: '2'\n  titel: Zwei\n  optional: true\n- nr: '3'\n  titel: Drei\n";

#[test]
fn a_subject_without_a_plan_has_none() {
    let f = fix();
    assert_eq!(lies(&f.v, &f.fach).unwrap(), None);
    assert_eq!(weiterlesen(&f.v, tag("2026-11-02")).unwrap(), None);
    assert!(lies(&f.v, "01M61H2CE45YKR6N0PCTWSMM3Z").is_err());
}

#[test]
fn the_file_is_read_tolerantly() {
    let f = fix();
    f.plan(&format!(
        "- nr: 4\n  titel: Linsen\n  art: video\n  quelle: Skript\n  seiten: 81\n  link: skript.pdf#page=81\n  minuten: '25'\n  themen: {}\n\
         - nr: 4.2\n  titel: Unbekannte Art\n  art: podcast\n  minuten: viel\n  optional: ja\n\
         - titel: Ohne Nummer\n- nr: '5'\n- nur ein Text\n- nr: 4\n  titel: Doppelt\n",
        f.thema
    ));
    let p = f.lesen();
    assert_eq!(p.titel, "Skript");
    assert_eq!(p.abschnitte.len(), 2);
    let a = &p.abschnitte[0];
    assert_eq!((a.nr.as_str(), a.art), ("4", LeseArt::Video));
    assert_eq!(a.quelle.as_deref(), Some("Skript"));
    assert_eq!(a.seiten.as_deref(), Some("81"));
    assert_eq!(a.minuten, Some(25));
    assert_eq!(a.themen[0].titel, "Linsen");
    let b = &p.abschnitte[1];
    assert_eq!((b.nr.as_str(), b.art), ("4.2", LeseArt::Lesen));
    assert_eq!((b.minuten, b.optional), (None, false));
    assert_eq!(p.kaputt.len(), 4, "{:?}", p.kaputt);
    assert!(p.kaputt[3].contains("zweimal"), "{:?}", p.kaputt);
}

#[test]
fn a_plan_without_a_title_or_sections_still_reads() {
    let f = fix();
    fs::write(
        f.ordner.join(DATEI),
        "---\ntyp: leseplan\nschema: 1\nabschnitte: nichts\n---\n",
    )
    .unwrap();
    let p = f.lesen();
    assert_eq!(p.titel, "Leseplan");
    assert!(p.abschnitte.is_empty());
    assert_eq!(p.naechster, None);
    assert_eq!(weiterlesen(&f.v, tag("2026-11-02")).unwrap(), None);
}

#[test]
fn a_broken_file_is_an_error_here_and_passed_over_on_heute() {
    let f = fix();
    fs::write(f.ordner.join(DATEI), "---\ntyp: [\n---\n").unwrap();
    assert!(lies(&f.v, &f.fach).is_err());
    assert_eq!(weiterlesen(&f.v, tag("2026-11-02")).unwrap(), None);

    fs::write(f.ordner.join(DATEI), "---\ntyp: notiz\n---\n").unwrap();
    assert!(lies(&f.v, &f.fach).is_err());
}

#[test]
fn next_is_the_first_unread_and_passes_optional_ones() {
    let f = fix();
    f.plan(DREI);
    let p = f.lesen();
    assert_eq!(p.naechster.as_deref(), Some("1"));
    assert_eq!((p.offen, p.offen_optional, p.gelesen), (2, 1, 0));

    f.haken("1", true);
    let p = f.lesen();
    assert_eq!(
        p.naechster.as_deref(),
        Some("3"),
        "the optional one is passed"
    );
    assert_eq!((p.offen, p.offen_optional, p.gelesen), (1, 1, 1));
    assert!(
        p.abschnitte.iter().any(|a| a.nr == "2" && !a.gelesen),
        "and still shown"
    );

    f.haken("3", true);
    let p = f.lesen();
    assert_eq!(p.naechster.as_deref(), Some("2"), "nothing else is left");
    assert_eq!(p.offen, 0);

    f.haken("2", true);
    assert_eq!(f.lesen().naechster, None);
}

#[test]
fn a_tick_can_be_taken_back() {
    let f = fix();
    f.plan(DREI);
    f.haken("1", true);
    let p = f.lesen();
    assert_eq!(p.abschnitte[0].am.as_deref(), Some("2026-11-02"));
    f.haken("1", false);
    let p = f.lesen();
    assert!(!p.abschnitte[0].gelesen);
    assert_eq!(p.abschnitte[0].am, None);
    assert_eq!(p.naechster.as_deref(), Some("1"));
    // Logs are append-only: both lines stay.
    let zeilen = log::read_all(&f.v.path(LOG_DIR)).unwrap().events;
    assert_eq!(zeilen.len(), 2);
    assert_eq!(zeilen[0]["art"], "gelesen");
    assert_eq!(zeilen[0]["nr"], "1");
    assert_eq!(zeilen[0]["fach"], f.fach.as_str());
    assert_eq!(zeilen[0].get("zurueck"), None);
    assert_eq!(zeilen[1]["zurueck"], true);
}

#[test]
fn the_youngest_line_counts_across_devices() {
    let f = fix();
    f.plan(DREI);
    f.haken("1", true);
    f.v.set_device("laptop").unwrap();
    abhaken(&f.v, &f.fach, "1", false, um("2026-11-03T09:00:00")).unwrap();
    assert!(!f.lesen().abschnitte[0].gelesen);
    f.v.set_device("pc").unwrap();
    abhaken(&f.v, &f.fach, "1", true, um("2026-11-04T09:00:00")).unwrap();
    assert_eq!(f.lesen().abschnitte[0].am.as_deref(), Some("2026-11-04"));
}

#[test]
fn only_what_the_plan_names_can_be_ticked() {
    let f = fix();
    let jetzt = um("2026-11-02T10:00:00");
    assert!(matches!(
        abhaken(&f.v, &f.fach, "1", true, jetzt),
        Err(Error::Rejected(_))
    ));
    f.plan(DREI);
    assert!(matches!(
        abhaken(&f.v, &f.fach, "9", true, jetzt),
        Err(Error::Rejected(_))
    ));
    assert!(log::read_all(&f.v.path(LOG_DIR)).unwrap().events.is_empty());
}

#[test]
fn topics_stay_within_the_subject() {
    let f = fix();
    let anderes = objekte::create(&f.v, Typ::Fach, "Analysis", None).unwrap();
    let fremd = objekte::create(&f.v, Typ::Thema, "Reihen", anderes.id()).unwrap();
    f.plan(&format!(
        "- nr: '1'\n  titel: A\n  themen: [{}, {}, gibtsnicht]\n",
        f.thema,
        fremd.id().unwrap()
    ));
    let t = &f.lesen().abschnitte[0].themen;
    assert_eq!(t.len(), 1);
    assert_eq!(t[0].id, f.thema.to_string());
}

#[test]
fn reading_moves_no_stage_and_no_card() {
    let f = fix();
    f.plan(&format!("- nr: '1'\n  titel: A\n  themen: [{}]\n", f.thema));
    let heute = tag("2026-11-02");
    let vorher = uebersicht::faecher(&f.v, heute).unwrap().faecher;
    f.haken("1", true);
    assert_eq!(uebersicht::faecher(&f.v, heute).unwrap().faecher, vorher);
    for ordner in ["fortschritt", "reviews"] {
        let leer = log::read_all(&f.v.path(ordner)).unwrap().events.is_empty();
        assert!(leer, "{ordner}");
    }
}

#[test]
fn the_order_of_the_subjects_decides() {
    let f = fix();
    f.plan(DREI);
    let heute = tag("2026-11-02");
    assert_eq!(weiterlesen(&f.v, heute).unwrap().unwrap().fach, f.fach);

    // An exam ahead goes first, as everywhere else.
    let neu = objekte::create(&f.v, Typ::Fach, "Quanten", None).unwrap();
    let ordner = neu.path.parent().unwrap();
    let mut doc = neu.doc.clone();
    doc.set("datum", "2026-12-01");
    frontmatter::write(&neu.path, &doc).unwrap();
    let id = neu.id().unwrap().to_string();
    fs::write(
        ordner.join(DATEI),
        kopf(&id, "- nr: a\n  titel: Bra und Ket\n  optional: true\n"),
    )
    .unwrap();
    // Only an optional section left there: the required ones of the other subject go first.
    let w = weiterlesen(&f.v, heute).unwrap().unwrap();
    assert_eq!(
        (w.fach.as_str(), w.abschnitt.nr.as_str()),
        (f.fach.as_str(), "1")
    );
    assert_eq!(w.fach_titel, "Optik");
    assert_eq!(w.offen, 2);

    fs::write(
        ordner.join(DATEI),
        kopf(&id, "- nr: a\n  titel: Bra und Ket\n"),
    )
    .unwrap();
    let w = weiterlesen(&f.v, heute).unwrap().unwrap();
    assert_eq!(w.fach, id);

    abhaken(&f.v, &id, "a", true, um("2026-11-02T10:00:00")).unwrap();
    assert_eq!(weiterlesen(&f.v, heute).unwrap().unwrap().fach, f.fach);
}

#[test]
fn a_finished_plan_shows_nothing_on_heute() {
    let f = fix();
    f.plan("- nr: '1'\n  titel: A\n");
    f.haken("1", true);
    assert_eq!(weiterlesen(&f.v, tag("2026-11-02")).unwrap(), None);
}

#[test]
fn links_are_https_or_a_file_of_a_known_kind() {
    let web = "https://example.org/a?b=1#c";
    assert_eq!(link_lesen(web), Some(Link::Web(web.into())));
    assert_eq!(
        link_lesen("HTTPS://example.org"),
        Some(Link::Web("HTTPS://example.org".into()))
    );
    for (link, rel) in [
        ("skript.pdf#page=81", "skript.pdf"),
        (" Skript.PDF ", "Skript.PDF"),
        ("optik/vorlesung 3.mp4", "optik/vorlesung 3.mp4"),
        ("optik\\kapitel.epub", "optik/kapitel.epub"),
    ] {
        assert_eq!(link_lesen(link), Some(Link::Datei(rel.into())), "{link}");
    }
    for boese in [
        "",
        "http://example.org/a.pdf",
        "javascript:alert(1)",
        "file:///C:/a.pdf",
        "ms-msdt:/id",
        "https://",
        "https://bank@evil.example/",
        "https://a b.example/",
        "https://a.example/\u{7}",
        "C:\\a.pdf",
        "C:a.pdf",
        "\\\\server\\a.pdf",
        "/etc/a.pdf",
        "../a.pdf",
        "a/../../b.pdf",
        ".versteckt/a.pdf",
        "a//b.pdf",
        "a.pdf:strom",
        "con.pdf",
        "programm.exe",
        "a.pdf.exe",
        "start.bat",
        "seite.html",
        "verknuepfung.lnk",
        "ohne-endung",
    ] {
        assert_eq!(link_lesen(boese), None, "{boese}");
    }
}

#[test]
fn opening_finds_the_file_or_says_why_not() {
    let f = fix();
    f.plan("- nr: '1'\n  titel: A\n  link: sub/skript.pdf#page=81\n- nr: '2'\n  titel: B\n  link: https://example.org/v\n- nr: '3'\n  titel: C\n- nr: '4'\n  titel: D\n  link: tool.exe\n");
    let grund = |nr: &str| match ziel(&f.v, &f.fach, nr) {
        Err(Error::Rejected(g)) => g,
        anders => panic!("{anders:?}"),
    };
    assert_eq!(grund("1"), "sub/skript.pdf liegt nicht auf diesem Gerät.");
    assert_eq!(
        ziel(&f.v, &f.fach, "2").unwrap(),
        Ziel::Web("https://example.org/v".into())
    );
    assert_eq!(grund("3"), "Dieser Abschnitt hat keinen Link.");
    assert_eq!(grund("4"), "Dieser Link lässt sich nicht öffnen.");
    assert_eq!(grund("9"), "Diesen Abschnitt gibt es nicht.");

    // The chosen folder of this device, then the folder of the vault, as for the PDF of an exam.
    let drive = tempfile::tempdir().unwrap();
    fs::create_dir_all(drive.path().join("sub")).unwrap();
    let datei = drive.path().join("sub").join("skript.pdf");
    fs::write(&datei, "pdf").unwrap();
    pdf::ordner_hinzufuegen(&f.v, drive.path()).unwrap();
    assert_eq!(ziel(&f.v, &f.fach, "1").unwrap(), Ziel::Datei(datei));

    let dateien = f.v.path("quellen/dateien/sub");
    fs::create_dir_all(&dateien).unwrap();
    fs::write(dateien.join("skript.pdf"), "im vault").unwrap();
    let Ziel::Datei(pfad) = ziel(&f.v, &f.fach, "1").unwrap() else {
        panic!("a file");
    };
    assert!(pfad.starts_with(f.v.path("quellen/dateien")), "{pfad:?}");
}

#[cfg(unix)]
#[test]
fn a_link_in_the_folder_cannot_lead_out_of_it() {
    use std::os::unix::fs::symlink;
    let f = fix();
    f.plan("- nr: '1'\n  titel: A\n  link: raus.pdf\n");
    let draussen = tempfile::tempdir().unwrap();
    fs::write(draussen.path().join("geheim.pdf"), "x").unwrap();
    let dateien = f.v.path("quellen/dateien");
    fs::create_dir_all(&dateien).unwrap();
    symlink(draussen.path().join("geheim.pdf"), dateien.join("raus.pdf")).unwrap();
    assert!(ziel(&f.v, &f.fach, "1").is_err());
    fs::remove_file(dateien.join("raus.pdf")).unwrap();
    symlink(dateien.join("drin.exe"), dateien.join("raus.pdf")).unwrap();
    fs::write(dateien.join("drin.exe"), "x").unwrap();
    assert!(ziel(&f.v, &f.fach, "1").is_err());
}

#[test]
fn what_comes_in_is_checked_strictly() {
    let f = fix();
    let doc = |abschnitte: &str| frontmatter::parse(&kopf(&f.fach, abschnitte)).unwrap();
    let gut = format!(
        "- nr: '4.2'\n  titel: Linsen\n  art: video\n  quelle: Skript\n  seiten: 81-94\n  link: https://example.org/v\n  minuten: 25\n  themen: [{}]\n  knoten: [{}]\n  optional: true\n",
        f.thema, f.thema
    );
    assert_eq!(pruefe(&doc(&gut)), Vec::<String>::new());
    assert_eq!(nummern(&doc(&gut)), ["4.2"]);
    assert_eq!(themen(&doc(&gut)), [f.thema.to_string()]);

    for (abschnitte, teil) in [
        ("- titel: A\n", "`nr` fehlt"),
        ("- nr: '1'\n", "`titel` fehlt"),
        ("- nr: '1'\n  titel: A\n- nr: '1'\n  titel: B\n", "zweimal"),
        ("- nr: 1.10\n  titel: A\n", "Anführungszeichen"),
        ("- nr: '1'\n  titel: A\n  art: podcast\n", "`art`"),
        ("- nr: '1'\n  titel: A\n  minuten: 0\n", "`minuten`"),
        ("- nr: '1'\n  titel: A\n  optional: ja\n", "`optional`"),
        ("- nr: '1'\n  titel: A\n  link: tool.exe\n", "`link`"),
        ("- nr: '1'\n  titel: A\n  themen: [abc]\n", "`themen`"),
        ("- nr: '1'\n  titel: A\n  themen: abc\n", "`themen`"),
        ("- nr: '1'\n  titel: A\n  knoten: [abc]\n", "`knoten`"),
    ] {
        let f = pruefe(&doc(abschnitte));
        assert!(f.iter().any(|x| x.contains(teil)), "{abschnitte}: {f:?}");
    }
    let leer = frontmatter::parse("---\ntyp: leseplan\n---\n").unwrap();
    assert!(pruefe(&leer)[0].contains("fehlt"));
    let leer = frontmatter::parse("---\ntyp: leseplan\nabschnitte: []\n---\n").unwrap();
    assert!(pruefe(&leer)[0].contains("leer"));
    let leer = frontmatter::parse("---\ntyp: leseplan\nabschnitte: x\n---\n").unwrap();
    assert!(pruefe(&leer)[0].contains("Liste"));
}

#[test]
fn notation_is_read_tolerantly_and_checked_strictly() {
    let f = fix();
    assert!(notation(&f.v, &f.fach).is_empty());
    let yaml = "- nr: '1'\n  titel: Eins\nnotation:\n- symbol: '\\vec F'\n  nicht: '\\mathbf F'\n\
                - bedeutung: ohne Symbol\n- symbol: x\n  nicht: [1]\n";
    f.plan(yaml);
    let n = notation(&f.v, &f.fach);
    assert_eq!(n.len(), 2, "{n:?}");
    assert_eq!(n[0].symbol, "\\vec F");
    assert_eq!(n[0].nicht, ["\\mathbf F"]);
    let fehler = pruefe(&frontmatter::parse(&kopf(&f.fach, yaml)).unwrap());
    assert_eq!(fehler.len(), 2, "{fehler:?}");
    assert!(fehler[0].contains("Notation 2: `symbol` fehlt"));
    assert!(fehler[1].contains("Notation 3: `nicht`"));
}

/// QP1: where two sources write a symbol differently, the best-ranked source's entry stays.
#[test]
fn notation_of_the_best_ranked_source_wins() {
    let f = fix();
    let yaml = "- nr: '1'\n  titel: Eins\n  link: haupt.pdf#page=1\n\
                notation:\n- symbol: B\n  nicht: b\n  quelle: Folien 2\n\
                - symbol: B\n  nicht: H\n  quelle: Haupt Kapitel 3\n- symbol: E\n  quelle: Folien 2\n";
    f.plan(yaml);
    let n = notation(&f.v, &f.fach);
    assert_eq!(n.len(), 2, "{n:?}");
    let b = n.iter().find(|x| x.symbol == "B").unwrap();
    assert_eq!(b.nicht, ["H"]);
    assert!(n.iter().any(|x| x.symbol == "E"));
}

#[test]
fn ziel_blocks_withheld_exam_pdf() {
    let f = fix();
    let pdf_dir = f.v.path("quellen").join("dateien");
    std::fs::create_dir_all(&pdf_dir).unwrap();
    std::fs::write(pdf_dir.join("Klausur_2025.pdf"), b"%PDF-1.4").unwrap();
    f.plan("- nr: '1'\n  titel: Klausur\n  link: Klausur_2025.pdf\n");

    let pruefung = Id::new();
    let p_dir = f.v.path("faecher/test/pruefungen");
    std::fs::create_dir_all(&p_dir).unwrap();
    std::fs::write(
        f.v.path("faecher/test/fach.md"),
        format!(
            "---\nid: {}\ntyp: fach\nschema: 1\ntitel: Test\n---\n",
            f.fach
        ),
    )
    .unwrap();
    std::fs::write(
        p_dir.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {}\nart: pruefung\nunberuehrt: true\nlink: Klausur_2025.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\n",
            f.fach
        ),
    )
    .unwrap();

    let err = ziel(&f.v, &f.fach, "1").unwrap_err().to_string();
    assert!(err.contains("zurückgehaltenen Prüfung"), "{err}");
}

#[cfg(unix)]
#[test]
fn ziel_blocks_symlink_to_withheld_exam_pdf() {
    let f = fix();
    let pdf_dir = f.v.path("quellen").join("dateien");
    std::fs::create_dir_all(&pdf_dir).unwrap();
    let geheim = pdf_dir.join("Klausur_2025.pdf");
    std::fs::write(&geheim, b"%PDF-1.4").unwrap();
    std::os::unix::fs::symlink(&geheim, pdf_dir.join("harmlos.pdf")).unwrap();
    f.plan("- nr: '1'\n  titel: Skript\n  link: harmlos.pdf\n");

    let pruefung = Id::new();
    let p_dir = f.v.path("faecher/test/pruefungen");
    std::fs::create_dir_all(&p_dir).unwrap();
    std::fs::write(
        f.v.path("faecher/test/fach.md"),
        format!(
            "---\nid: {}\ntyp: fach\nschema: 1\ntitel: Test\n---\n",
            f.fach
        ),
    )
    .unwrap();
    std::fs::write(
        p_dir.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {}\nart: pruefung\nunberuehrt: true\nlink: Klausur_2025.pdf\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\n",
            f.fach
        ),
    )
    .unwrap();

    let err = ziel(&f.v, &f.fach, "1").unwrap_err().to_string();
    assert!(err.contains("zurückgehaltenen Prüfung"), "{err}");
}
