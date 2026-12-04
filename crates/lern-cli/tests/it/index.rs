use std::process::Command;

fn lern(args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_lern"))
        .args(args)
        .output()
        .unwrap();
    (
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
    )
}

#[test]
fn index_and_search_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_str().unwrap();
    assert!(lern(&["init", root]).0);
    std::fs::write(
        dir.path().join("notizen/s.md"),
        "# Schrödinger-Gleichung\n\nZeitabhängige Form.\n",
    )
    .unwrap();

    let (ok, out) = lern(&["index", "neu", "--vault", root]);
    assert!(ok);
    assert!(out.contains("1 Datei"), "{out}");

    // A file added after the rebuild is found because `suche` refreshes first.
    std::fs::write(dir.path().join("notizen/h.md"), "# Hamilton\n").unwrap();
    let (ok, out) = lern(&["suche", "schrodinger", "--vault", root]);
    assert!(ok);
    assert!(out.contains("Schrödinger-Gleichung"), "{out}");
    assert!(out.contains("notizen/s.md"), "{out}");
    let (_, out) = lern(&["suche", "Hamilton", "--vault", root, "--anzahl", "1"]);
    assert!(out.contains("notizen/h.md"), "{out}");
    let (ok, out) = lern(&["suche", "Quark", "--vault", root]);
    assert!(ok && out.contains("Keine Treffer"), "{out}");
}
