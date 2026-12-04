use std::process::Command;

fn lern(args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_lern"))
        .args(args)
        .output()
        .unwrap();
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    (out.status.success(), text)
}

#[test]
fn read_dashboard_ideas_twice() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let sicherung = dir.path().join("sicherung");
    std::fs::create_dir_all(sicherung.join("ideen")).unwrap();
    std::fs::write(
        sicherung.join("ideen/neu.json"),
        r#"{"titel":"Neue Idee","status":"geplant","quelle":"leitung","meine_prio":2}"#,
    )
    .unwrap();
    let (v, s) = (vault.to_str().unwrap(), sicherung.to_str().unwrap());
    assert!(lern(&["init", v]).0);

    let (ok, out) = lern(&["ideen", "einlesen", s, "--trocken", "--vault", v]);
    assert!(
        ok && out.contains("trocken") && out.contains("1 neu"),
        "{out}"
    );
    assert!(!vault.join("ideen.md").exists());

    let (ok, out) = lern(&["ideen", "einlesen", s, "--vault", v]);
    assert!(ok && out.contains("neu: neu"), "{out}");
    let text = std::fs::read_to_string(vault.join("ideen.md")).unwrap();
    assert!(
        text.contains("## Neue Idee {#neu}\nstatus: geplant\nprio: mittel\nquelle: leitung"),
        "{text}"
    );

    let (ok, out) = lern(&["ideen", "einlesen", s, "--vault", v]);
    assert!(ok && out.contains("0 neu, 1 schon da"), "{out}");
    assert_eq!(
        std::fs::read_to_string(vault.join("ideen.md")).unwrap(),
        text
    );

    let (ok, out) = lern(&["pruefe", v]);
    assert!(ok, "{out}");
}

#[test]
fn a_broken_file_fails_the_run_but_reads_the_rest() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let sicherung = dir.path().join("sicherung");
    std::fs::create_dir_all(sicherung.join("ideen")).unwrap();
    std::fs::write(sicherung.join("ideen/kaputt.json"), "{").unwrap();
    std::fs::write(
        sicherung.join("ideen/neu.json"),
        r#"{"titel":"Neue Idee","status":"geplant","quelle":"leitung","meine_prio":2}"#,
    )
    .unwrap();
    let (v, s) = (vault.to_str().unwrap(), sicherung.to_str().unwrap());
    assert!(lern(&["init", v]).0);

    let (ok, out) = lern(&["ideen", "einlesen", s, "--trocken", "--vault", v]);
    assert!(
        !ok && out.contains("1 neu") && out.contains("1 Fehler"),
        "{out}"
    );
    let (ok, out) = lern(&["ideen", "einlesen", s, "--vault", v]);
    assert!(
        !ok && out.contains("neu: neu") && out.contains("Fehler: kaputt.json"),
        "{out}"
    );
}
