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
fn set_up_scan_switch_and_show_a_folder() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let drive = dir.path().join("drive");
    std::fs::create_dir_all(drive.join("T3")).unwrap();
    std::fs::write(drive.join("T3/Blatt 5.pdf"), "pdf").unwrap();
    let (v, d) = (vault.to_str().unwrap(), drive.to_str().unwrap());
    assert!(lern(&["init", v, "--geraet", "pc"]).0);

    let (ok, out) = lern(&["dateien", "--vault", v, "einrichten", d]);
    assert!(ok && out.contains("neu eingerichtet"), "{out}");
    let id = out.split_whitespace().nth(1).unwrap().to_string();
    let (ok, out) = lern(&["dateien", "--vault", v, "einlesen", &id]);
    assert!(ok && out.contains("1 Dateien, 1 neu"), "{out}");
    let (ok, out) = lern(&[
        "dateien", "--vault", v, "schalter", &id, "T3", "cortex", "an",
    ]);
    assert!(ok && out.contains("\"cortex\": true"), "{out}");
    assert!(drive.join("T3/Lektionen").is_dir());
    let (ok, out) = lern(&["dateien", "--vault", v, "zeige", &id]);
    assert!(
        ok && out.contains("\"pfad\": \"T3/Blatt 5.pdf\"") && out.contains("\"da\": true"),
        "{out}"
    );
    let (ok, out) = lern(&["dateien", "--vault", v, "einrichten", d]);
    assert!(ok && out.contains("wiedererkannt"), "{out}");
}

#[test]
fn sync_proposes_and_agreeing_files_the_new_file() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let drive = dir.path().join("drive");
    std::fs::create_dir_all(drive.join("00_Inbox")).unwrap();
    let quelle = dir.path().join("Blatt 5.pdf");
    std::fs::write(&quelle, "pdf").unwrap();
    let (v, d) = (vault.to_str().unwrap(), drive.to_str().unwrap());
    assert!(lern(&["init", v, "--geraet", "pc"]).0);
    let (_, out) = lern(&["dateien", "--vault", v, "einrichten", d]);
    let id = out.split_whitespace().nth(1).unwrap().to_string();

    let ziel = drive.join("00_Inbox");
    let (ok, out) = lern(&[
        "dateien",
        "--vault",
        v,
        "drive-befehl",
        "cp",
        quelle.to_str().unwrap(),
        ziel.to_str().unwrap(),
    ]);
    assert!(ok && out.contains("\"cp\""), "{out}");
    // The temp vault has no git, so the memory step fails: the JSON still comes, the exit code says so.
    let (ok, out) = lern(&["dateien", "--vault", v, "abgleich"]);
    assert!(
        !ok && out.contains("\"pfad\": \"00_Inbox/Blatt 5.pdf\"")
            && out.contains("\"art\": \"uebungsblatt\"")
            && out.contains("\"schritt\": \"gedaechtnis\""),
        "{out}"
    );
    let datei = out
        .split("\"kennung\": \"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap()
        .to_string();
    let (ok, out) = lern(&["dateien", "--vault", v, "vorschlaege", &id]);
    assert!(ok && out.contains(&datei), "{out}");
    let (ok, out) = lern(&[
        "dateien",
        "--vault",
        v,
        "uebernehmen",
        &id,
        &datei,
        "uebungsblatt",
    ]);
    assert!(ok, "{out}");
    let (_, out) = lern(&["dateien", "--vault", v, "vorschlaege", &id]);
    assert_eq!(out.trim(), "[]");
    assert!(ziel.join("Blatt 5.pdf").is_file());

    let (ok, out) = lern(&["dateien", "--vault", v, "drive-befehl", "--aus"]);
    assert!(ok && out.trim() == "[]", "{out}");
}
