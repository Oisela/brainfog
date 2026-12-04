use std::process::Command;

fn lern(args: &[&str]) -> (bool, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_lern"))
        .args(args)
        .output()
        .unwrap();
    (
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

const ID: &str = "01JD0000000000000000000001";

#[test]
fn list_and_answer_feedback() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_str().unwrap();
    assert!(lern(&["init", root]).0);
    let (ok, out, _) = lern(&["feedback", "liste", "--vault", root]);
    assert!(ok && out.contains("Kein Feedback"), "{out}");

    let ordner = dir.path().join("eingang/feedback");
    std::fs::create_dir_all(&ordner).unwrap();
    let roh = format!("---\nid: {ID}\ntyp: feedback\nschema: 1\ntitel: Knopf zu hoch\nerstellt: 2026-10-30T09:00:00+01:00\nart: aussehen\n---\nKnopf zu hoch\n");
    let datei = ordner.join(format!("{ID}-knopf.md"));
    std::fs::write(&datei, &roh).unwrap();

    let (ok, out, _) = lern(&["feedback", "liste", "--offen", "--vault", root]);
    assert!(ok, "{out}");
    assert!(out.lines().next().unwrap().starts_with("id"), "{out}");
    assert!(out.contains(ID) && out.contains("aussehen") && out.contains("neu"));
    assert!(out.contains("Knopf zu hoch"), "{out}");

    let (ok, _, err) = lern(&[
        "feedback",
        "antworten",
        ID,
        "--status",
        "fertig",
        "--vault",
        root,
    ]);
    assert!(!ok && err.contains("unbekannter Status"), "{err}");
    assert_eq!(std::fs::read_to_string(&datei).unwrap(), roh);

    let (ok, out, err) = lern(&[
        "feedback",
        "antworten",
        ID,
        "--status",
        "erledigt",
        "--text",
        "Ist in 0.4.2 behoben.",
        "--vault",
        root,
    ]);
    assert!(ok, "{err}");
    assert!(
        out.contains("erledigt") && out.contains("antwort_am"),
        "{out}"
    );
    let neu = std::fs::read_to_string(&datei).unwrap();
    assert!(
        neu.starts_with(&roh[..roh.find("---\nKnopf").unwrap()]),
        "{neu}"
    );
    assert!(neu.contains("status: erledigt\nantwort: Ist in 0.4.2 behoben.\nantwort_am: "));
    assert!(neu.ends_with("---\nKnopf zu hoch\n"));

    // Done feedback leaves the open list.
    let (_, out, _) = lern(&["feedback", "liste", "--offen", "--vault", root]);
    assert!(out.contains("Kein Feedback"), "{out}");
    let (_, out, _) = lern(&["feedback", "liste", "--vault", root]);
    assert!(out.contains("erledigt"), "{out}");
}
