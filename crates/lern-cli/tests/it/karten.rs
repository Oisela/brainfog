//! `lern import-lernzentrale` with cards, `lern pruefe` and `lern karten` end to end.

use std::path::Path;
use std::process::{Command, Output};

use lern_core::objekte::{self, Typ};
use lern_core::{frontmatter, Vault};

fn lern(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_lern"))
        .args(args)
        .output()
        .expect("lern runs")
}

fn stdout(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned()
}

/// A small export with one topic (synthetic content).
fn export(dir: &Path, thema: &str) {
    let themen = dir.join("exams").join("e4").join("themen");
    std::fs::create_dir_all(&themen).unwrap();
    std::fs::write(
        dir.join("themen-map.json"),
        format!(r#"[{{"lz": "drude", "ausgabe": "{thema} C:\\x.md"}}]"#),
    )
    .unwrap();
    std::fs::write(dir.join("exams").join("e4.json"), r#"{"kurz": "E4"}"#).unwrap();
    std::fs::write(
        themen.join("drude.json"),
        r#"{
          "titel": "Drude",
          "mc": [{"q": "Was gilt für $n$?", "opts": ["$a$", "$b$"], "richtig": [1],
                  "erkl": "Weil.", "quelle": "Beispiel"}],
          "formeln": [{"f": "\\sigma=ne^2\\tau/m", "k": "Leitfähigkeit"}],
          "fallen": ["Nicht $m^*$ nehmen."]
        }"#,
    )
    .unwrap();
}

#[test]
fn import_of_cards_is_repeatable_and_passes_the_check() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("vault");
    let v = Vault::init(&root).unwrap();
    let mut fach = objekte::create(&v, Typ::Fach, "E4 (Beispiel)", None).unwrap();
    fach.doc.set("kurz", "E4");
    frontmatter::write(&fach.path, &fach.doc).unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Drude", fach.id()).unwrap();
    export(tmp.path(), &thema.id().unwrap().to_string());

    let vault = root.to_str().unwrap();
    let ordner = tmp.path().join("exams");
    let ordner = ordner.to_str().unwrap();
    let import = [
        "import-lernzentrale",
        ordner,
        "--fach",
        "e4",
        "--vault",
        vault,
    ];
    let erster = stdout(&lern(&import));
    assert!(
        erster.contains("Lernzentrale: 3 neu, 0 geändert, 0 gleich"),
        "{erster}"
    );
    assert!(
        erster.contains("Karten im Export: 1 MC, 1 Formeln, 1 Fallen."),
        "{erster}"
    );
    assert!(!erster.contains("mc,"), "{erster}");

    let zweiter = stdout(&lern(&import));
    assert!(
        zweiter.contains("Lernzentrale: 0 neu, 0 geändert, 3 gleich"),
        "{zweiter}"
    );

    let pruefung = lern(&["pruefe", vault]);
    let text = stdout(&pruefung);
    assert!(pruefung.status.success(), "{text}");
    assert!(text.contains("3 Kartendatei(en) geprüft."), "{text}");
    assert!(text.contains(": 0 Fehler,"), "{text}");

    // The topic has no stage A, and the question and the formula come all the same.
    let karten = stdout(&lern(&["karten", "--vault", vault]));
    assert!(karten.contains("gesperrt         0"), "{karten}");
    assert!(karten.contains("neu              2"), "{karten}");
}
