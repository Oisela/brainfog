use std::process::Command;

fn lern(args: &[&str], liste: Option<&std::path::Path>) -> (bool, String) {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_lern"));
    cmd.args(args)
        // Never the list of the machine this runs on.
        .env_remove("XDG_CACHE_HOME")
        .env_remove("LOCALAPPDATA")
        .env("HOME", "/nonexistent")
        .env_remove("USERPROFILE")
        .env_remove("WORTLISTE_ORDNER");
    if let Some(l) = liste {
        cmd.env("WORTLISTE_ORDNER", l);
    }
    let out = cmd.output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    (
        out.status.success(),
        text + &String::from_utf8_lossy(&out.stderr),
    )
}

#[test]
fn marks_and_assignment_of_a_text() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let v = vault.to_str().unwrap();
    assert!(lern(&["init", v, "--geraet", "pc"], None).0);
    let (ok, out) = lern(&["neu", "notiz", "Protokoll", "--vault", v], None);
    assert!(ok, "{out}");
    let id = out
        .split_whitespace()
        .find(|w| w.len() == 26 && w.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| panic!("{out}"))
        .to_string();
    // The text of the note: after its frontmatter.
    let datei = std::fs::read_dir(vault.join("notizen"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| std::fs::read_to_string(p).is_ok_and(|t| t.contains(&id)))
        .unwrap();
    let mut roh = std::fs::read_to_string(&datei).unwrap();
    roh.push_str("\nDie Zeit haben wir dan gemessen.\n");
    std::fs::write(&datei, roh).unwrap();

    // Without a list: the fixed rules only, and it says so.
    let (ok, out) = lern(&["schreiben", "marken", &id, "--vault", v], None);
    assert!(ok, "{out}");
    let a: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(a["wortliste"], false);
    assert!(a["hinweis"].as_str().unwrap().contains("Wortliste"));

    // With a list: the slip is marked with its solution.
    let ordner = dir.path().join("liste");
    std::fs::create_dir_all(&ordner).unwrap();
    let woerter = ["die", "zeit", "haben", "wir", "dann", "gemessen"].map(String::from);
    std::fs::write(
        ordner.join("wortliste.fst"),
        lern_core::schreiben::Wortliste::bauen(woerter).unwrap(),
    )
    .unwrap();
    let (ok, out) = lern(&["schreiben", "marken", &id, "--vault", v], Some(&ordner));
    assert!(ok, "{out}");
    let a: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(a["wortliste"], true);
    let marke = &a["marken"][0];
    assert_eq!(
        (marke["word"].as_str(), marke["right"].as_str()),
        (Some("dan"), Some("dann"))
    );

    // No assignment yet; an unknown text is an error with a message.
    let (ok, out) = lern(&["schreiben", "auftrag", &id, "--vault", v], None);
    assert!(ok && out.contains("keinen Auftrag"), "{out}");
    let (ok, out) = lern(&["schreiben", "auftrag", "kaputt", "--vault", v], None);
    assert!(!ok && out.contains("keine Text-ID"), "{out}");
}
