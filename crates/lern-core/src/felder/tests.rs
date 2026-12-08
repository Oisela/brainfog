use super::*;
use crate::frontmatter;

struct F {
    _dir: tempfile::TempDir,
    vault: Vault,
    fach: Id,
    thema: Id,
}

fn neu() -> F {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::init(dir.path()).unwrap();
    let mut fach = objekte::create(&vault, Typ::Fach, "E4", None).unwrap();
    fach.doc.set("kurz", "E4");
    frontmatter::write(&fach.path, &fach.doc).unwrap();
    let fach = fach.id().unwrap();
    let thema = objekte::create(&vault, Typ::Thema, "Wellen", Some(fach))
        .unwrap()
        .id()
        .unwrap();
    F {
        _dir: dir,
        vault,
        fach,
        thema,
    }
}

/// The fields that break a rule, in order.
fn felder(
    pruefe: fn(&Vault, &Document, &str) -> Vec<Feldfehler>,
    f: &F,
    typ: &str,
    rest: &str,
) -> Vec<&'static str> {
    let text = format!("---\ntyp: {typ}\nschema: 1\ntitel: X\n{rest}---\n");
    let doc = frontmatter::parse(&text).unwrap();
    pruefe(&f.vault, &doc, &text)
        .into_iter()
        .map(|e| e.feld)
        .collect()
}

#[test]
fn what_the_app_reads_is_valid_for_a_subject() {
    // The three examples the MCP refused before: plain text aids, a zero at the end of the key,
    // a date with a time (the overview takes the day).
    let f = neu();
    let fach = |rest: &str| felder(fach_pruefen, &f, "fach", rest);
    assert!(fach("formelsammlung: A4-Zettel, Taschenrechner\n").is_empty());
    assert!(fach("notenschluessel: [87, 75, 63, 0]\n").is_empty());
    assert!(fach("datum: 2027-01-20T10:00\nstart: 2026-10-01 08:00\n").is_empty());
    assert!(fach("kurz: PI 3\nects: 7.5\nformelsammlung: {modus: eigene, text: A4}\n").is_empty());
    assert!(fach("hauptskriptum: Optik/Kurs.pdf\n").is_empty());
    assert!(fach("hauptskriptum: Kurs.pdf\n").is_empty());
}

#[test]
fn subject_rules_name_their_field_and_line() {
    let f = neu();
    let fach = |rest: &str| felder(fach_pruefen, &f, "fach", rest);
    assert_eq!(fach("kurz: e4\n"), ["kurz"], "case does not matter");
    assert_eq!(fach("kurz: siebzehn-zeichen-x\n"), ["kurz"]);
    assert_eq!(fach("hauptskriptum: ../x.pdf\n"), ["hauptskriptum"]);
    assert_eq!(fach("hauptskriptum: Optik/notiz.md\n"), ["hauptskriptum"]);
    assert_eq!(
        fach("hauptskriptum: Optik/Alt.original.pdf\n"),
        ["hauptskriptum"]
    );
    assert_eq!(fach("hauptskriptum: /abs/Kurs.pdf\n"), ["hauptskriptum"]);
    assert_eq!(fach("hauptskriptum: 123\n"), ["hauptskriptum"]);
    assert_eq!(fach("datum: morgen\n"), ["datum"]);
    assert_eq!(fach("start: 2026-13-01\n"), ["start"]);
    // `angaben::tag` would join a list, but the overview shows it as no date at all.
    assert_eq!(fach("datum: [2027-01-20]\n"), ["datum"]);
    assert_eq!(fach("start: 20261001\n"), ["start"]);
    assert_eq!(fach("ects: -1\n"), ["ects"]);
    assert_eq!(fach("ects: viele\n"), ["ects"]);
    assert_eq!(fach("formelsammlung: {modus: alles}\n"), ["formelsammlung"]);
    assert_eq!(fach("formelsammlung: [a, b]\n"), ["formelsammlung"]);
    assert_eq!(
        fach("notenschluessel: [50, 63, 75, 87]\n"),
        ["notenschluessel"]
    );
    assert_eq!(
        fach("notenschluessel: [120, 75, 63, 50]\n"),
        ["notenschluessel"]
    );
    assert_eq!(fach("notenschluessel: [87, 75]\n"), ["notenschluessel"]);
    assert!(
        fach("datum:\nkurz:\n").is_empty(),
        "empty counts as missing"
    );

    let text = "---\ntyp: fach\nschema: 1\ntitel: X\nects: -1\n---\n";
    let doc = frontmatter::parse(text).unwrap();
    let e = &fach_pruefen(&f.vault, &doc, text)[0];
    assert_eq!(e.zeile, Some(5));
    assert!(e.satz.contains("`ects`"));
}

#[test]
fn short_names_differ_beyond_ascii_case() {
    let f = neu();
    let mut o = objekte::find(&f.vault, f.fach).unwrap().unwrap();
    o.doc.set("kurz", "Ö1");
    frontmatter::write(&o.path, &o.doc).unwrap();
    // `abfragen::fach` in the MCP finds a subject with `to_lowercase`, so the rule must too.
    assert_eq!(felder(fach_pruefen, &f, "fach", "kurz: ö1\n"), ["kurz"]);
}

#[test]
fn a_subject_keeps_its_own_short_name() {
    let f = neu();
    let o = objekte::find(&f.vault, f.fach).unwrap().unwrap();
    let text = std::fs::read_to_string(&o.path).unwrap();
    assert!(fach_pruefen(&f.vault, &o.doc, &text).is_empty());
}

#[test]
fn topic_rules() {
    let f = neu();
    let thema = |rest: &str| felder(thema_pruefen, &f, "thema", rest);
    let fach = format!("fach: {}\n", f.fach);
    assert!(thema(&format!("{fach}kapitel: 2\nknr: '2.1'\nquellen: [a]\n")).is_empty());
    assert_eq!(thema(""), ["fach"]);
    assert_eq!(thema(&format!("fach: {}\n", f.thema)), ["fach"]);
    assert_eq!(thema("fach: kein-fach\n"), ["fach"]);
    assert_eq!(thema(&format!("{fach}kapitel: zwei\n")), ["kapitel"]);
    assert_eq!(thema(&format!("{fach}knr: [1]\n")), ["knr"]);
    assert_eq!(thema(&format!("{fach}applet: ../fach\n")), ["applet"]);
    assert_eq!(thema(&format!("{fach}applet: welle\n")), ["applet"]);
    assert_eq!(thema(&format!("{fach}quellen: skript\n")), ["quellen"]);

    let ordner = f.vault.path("applets").join("welle");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(ordner.join("meta.json"), "{}").unwrap();
    assert!(thema(&format!("{fach}applet: welle\n")).is_empty());
    // Names Windows cannot keep, as the bridge refuses them.
    for key in ["C:x", "con", "nul.txt"] {
        if !key.contains(':') {
            let o = f.vault.path("applets").join(key);
            if std::fs::create_dir_all(&o).is_ok() {
                std::fs::write(o.join("meta.json"), "{}").unwrap();
            }
        }
        assert_eq!(
            thema(&format!("{fach}applet: '{key}'\n")),
            ["applet"],
            "{key}"
        );
    }
}

#[cfg(unix)]
#[test]
fn a_linked_applet_folder_does_not_count() {
    let f = neu();
    let fach = format!("fach: {}\n", f.fach);
    let draussen = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(draussen.path().join("welle")).unwrap();
    std::fs::write(draussen.path().join("welle/meta.json"), "{}").unwrap();
    std::fs::remove_dir_all(f.vault.path("applets")).unwrap();
    std::os::unix::fs::symlink(draussen.path(), f.vault.path("applets")).unwrap();
    let thema = felder(
        thema_pruefen,
        &f,
        "thema",
        &format!("{fach}applet: welle\n"),
    );
    assert_eq!(thema, ["applet"]);
}

#[test]
fn note_rules() {
    let f = neu();
    let notiz = |rest: &str| felder(notiz_pruefen, &f, "notiz", rest);
    assert!(notiz("").is_empty());
    assert!(notiz(&format!(
        "fach: {}\nthemen: [{}]\nseite: true\n",
        f.fach, f.thema
    ))
    .is_empty());
    assert_eq!(notiz(&format!("fach: {}\n", f.thema)), ["fach"]);
    assert_eq!(notiz("themen: x\n"), ["themen"]);
    assert_eq!(notiz("themen: [x]\n"), ["themen"]);
    assert_eq!(notiz(&format!("knoten: [{}]\n", f.thema)), ["knoten"]);
    assert_eq!(notiz("seite: ja\n"), ["seite"]);

    let mut erste = objekte::create(&f.vault, Typ::Notiz, "Wellen", None).unwrap();
    erste.doc.set("themen", vec![f.thema.to_string()]);
    frontmatter::write(&erste.path, &erste.doc).unwrap();
    assert_eq!(notiz(&format!("themen: [{}]\n", f.thema)), ["themen"]);
    assert!(notiz(&format!("themen: [{}]\nseite: true\n", f.thema)).is_empty());
    let text = std::fs::read_to_string(&erste.path).unwrap();
    assert!(
        notiz_pruefen(&f.vault, &erste.doc, &text).is_empty(),
        "the note itself"
    );
}

#[test]
fn exam_head_rules_follow_the_reader() {
    let f = neu();
    let kopf = |rest: &str| {
        felder(
            pruefungskopf_pruefen,
            &f,
            "pruefung",
            &format!("id: {}\n{rest}", Id::new()),
        )
    };
    let fach = format!("fach: {}\nart: pruefung\n", f.fach);
    assert!(kopf(&format!(
        "{fach}datum: 2025-01-27\ndauer: 90\nmax: 40\nunberuehrt: true\n"
    ))
    .is_empty());
    assert_eq!(kopf("art: pruefung\n"), ["fach"]);
    assert_eq!(kopf("fach: F1\nart: pruefung\n"), ["fach"]);
    assert_eq!(
        kopf(&format!("fach: {}\nart: pruefung\n", f.thema)),
        ["fach"]
    );
    assert_eq!(kopf(&format!("fach: {}\n", f.fach)), ["art"]);
    assert_eq!(kopf(&format!("fach: {}\nart: klausur\n", f.fach)), ["art"]);
    // The reader of exams is strict about the date, so the head is too.
    assert_eq!(kopf(&format!("{fach}datum: 2025-01-27T10:00\n")), ["datum"]);
    assert_eq!(kopf(&format!("{fach}dauer: 1.5\n")), ["dauer"]);
    assert_eq!(kopf(&format!("{fach}max: -3\n")), ["max"]);
    assert_eq!(kopf(&format!("{fach}unberuehrt: ja\n")), ["unberuehrt"]);
    let ohne = felder(pruefungskopf_pruefen, &f, "fach", "");
    assert_eq!(ohne, ["typ", "id", "fach", "art"]);
}

#[test]
fn the_app_is_refused_only_for_what_it_changes() {
    let fehler = vec![Feldfehler {
        feld: "kurz",
        zeile: Some(5),
        satz: "kaputt".into(),
    }];
    let datum: &[Aenderung] = &[("datum", None)];
    assert!(aenderung_pruefen(fehler.clone(), datum).is_ok());
    let kurz: &[Aenderung] = &[("kurz", None)];
    assert!(matches!(aenderung_pruefen(fehler, kurz), Err(Error::Rejected(s)) if s == "kaputt"));
}
