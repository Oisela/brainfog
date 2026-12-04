use lern_core::{
    objekte::{self, Typ},
    Id, Vault,
};
use std::fs;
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
fn umzug_cli_dry_run_and_real_run_and_idempotency() {
    let dir = tempfile::tempdir().unwrap();
    let vault_dir = dir.path().join("vault");
    let target_dir = dir.path().join("datei-vault");
    fs::create_dir_all(&target_dir).unwrap();

    let v = vault_dir.to_str().unwrap();
    let d = target_dir.to_str().unwrap();

    // 1. Init source vault
    assert!(lern(&["init", v, "--geraet", "pc-1"]).0);
    let vault = Vault::open(&vault_dir).unwrap();

    // Setup contents in source vault
    let f1 = objekte::create(&vault, Typ::Fach, "Mechanik", None).unwrap();
    let f1_id = f1.id().unwrap();

    let f2 = objekte::create(&vault, Typ::Fach, "Elektrodynamik", None).unwrap();
    let f2_id = f2.id().unwrap();

    let _f3 = objekte::create(&vault, Typ::Fach, "Quantenmechanik", None).unwrap();

    // Thema in Mechanik referencing Applet "pendel" and Tafel
    let thema = objekte::create(&vault, Typ::Thema, "Schwingungen", Some(f1_id)).unwrap();
    let thema_id = thema.id().unwrap();
    let thema_text = fs::read_to_string(&thema.path).unwrap();
    fs::write(
        &thema.path,
        thema_text.replace(
            &format!("fach: {f1_id}\n"),
            &format!("fach: {f1_id}\napplet: pendel\n"),
        ),
    )
    .unwrap();

    // Lesson in Mechanik (with :::bild) and Lesson in Elektrodynamik (--zuordnung)
    objekte::create(&vault, Typ::Lektion, "Federpendel", Some(f1_id)).unwrap();
    objekte::create(&vault, Typ::Lektion, "Maxwell", Some(f2_id)).unwrap();

    // Applet "pendel" (no invented `fach` in meta.json)
    let applet_dir = vault_dir.join("applets/pendel");
    fs::create_dir_all(&applet_dir).unwrap();
    fs::write(
        applet_dir.join("meta.json"),
        serde_json::json!({
            "key": "pendel",
            "titel": "Pendel",
            "version": 1,
        })
        .to_string(),
    )
    .unwrap();
    fs::write(applet_dir.join("applet.js"), "Kit.start({});").unwrap();

    // Tafel with thema in Mechanik (no invented `fach` in tafel.md)
    let tafel_id = Id::new();
    let tafel_folder = format!("{tafel_id}-wellen-tafel");
    let tafel_dir = vault_dir.join("tafeln").join(&tafel_folder);
    fs::create_dir_all(&tafel_dir).unwrap();
    fs::write(
        tafel_dir.join("tafel.md"),
        format!(
            "---\nid: {tafel_id}\ntyp: tafel\nschema: 1\ntitel: Wellen\nthema: {thema_id}\nerstellt: '2026-11-14T10:00:00Z'\n---\n<h1>Wellen</h1>\n"
        ),
    )
    .unwrap();
    fs::write(tafel_dir.join("tafel.js"), "console.log('wellen');").unwrap();

    // Note 1 (with Fach)
    let n1 = objekte::create(&vault, Typ::Notiz, "Notiz 1", Some(f1_id)).unwrap();

    // Note 2 (without Fach)
    objekte::create(&vault, Typ::Notiz, "Notiz 2", None).unwrap();

    // Image in anhang/
    let img_dir = vault_dir.join("anhang/mechanik");
    fs::create_dir_all(&img_dir).unwrap();
    fs::write(img_dir.join("pendel.svg"), "<svg>pendel</svg>").unwrap();

    // Note 3 (with link & image)
    let n3 = objekte::create(&vault, Typ::Notiz, "Notiz 3", Some(f1_id)).unwrap();
    fs::write(
        &n3.path,
        format!(
            "---\nid: {}\ntyp: notiz\nschema: 1\ntitel: Notiz 3\nfach: {f1_id}\n---\n# Notiz 3\n\nSiehe [[{}|Notiz 1]].\n\n![Skizze](anhang/mechanik/pendel.svg)\n",
            n3.id().unwrap(),
            n1.id().unwrap(),
        ),
    )
    .unwrap();

    // Prepare target Datei-Vault Cortexe on disk
    for cortex in &["Mechanik", "Theo-2"] {
        for sub in lern_core::dateien::CORTEX_ORDNER {
            fs::create_dir_all(target_dir.join(cortex).join(sub)).unwrap();
        }
    }

    let zuordnung_arg = format!("{f2_id}=Theo-2");

    // 2. Probelauf (Dry Run)
    let (ok, out) = lern(&[
        "umzug",
        "--vault",
        v,
        "--nach",
        d,
        "--zuordnung",
        &zuordnung_arg,
    ]);
    assert!(ok, "dry-run must succeed, output: {out}");
    assert!(
        out.contains("Umzug (Probelauf, nichts geschrieben)"),
        "{out}"
    );
    assert!(out.contains("Mechanik/Lektionen/"), "{out}");
    assert!(out.contains("übersprungen: Fach Quantenmechanik"), "{out}");

    // Target directory must NOT have any new files written
    assert!(!target_dir
        .join("Mechanik/Lektionen/Federpendel.md")
        .exists());
    assert!(!target_dir.join("anhang/mechanik/pendel.svg").exists());

    // 3. Reallauf (--wirklich)
    let (ok, out) = lern(&[
        "umzug",
        "--vault",
        v,
        "--nach",
        d,
        "--zuordnung",
        &zuordnung_arg,
        "--wirklich",
    ]);
    assert!(ok, "real run must succeed, output: {out}");
    assert!(out.contains("Umzug:"), "{out}");
    assert!(out.contains("kopiert"), "{out}");

    // Target files exist under title-based names
    assert!(target_dir
        .join("Mechanik/Lektionen/Federpendel.md")
        .is_file());
    assert!(target_dir.join("Theo-2/Lektionen/Maxwell.md").is_file());
    assert!(target_dir
        .join("Mechanik/Applets/pendel/meta.json")
        .is_file());
    assert!(target_dir
        .join("Mechanik/Applets/Wellen/tafel.md")
        .is_file());
    assert!(target_dir.join("Mechanik/Notiz 1.md").is_file());
    assert!(target_dir.join("Notizen/Notiz 2.md").is_file());
    let n3_text = fs::read_to_string(target_dir.join("Mechanik/Notiz 3.md")).unwrap();
    assert!(!n3_text.starts_with("---\n"), "{n3_text}");
    assert!(n3_text.contains("[[Notiz 1|Notiz 1]]"), "{n3_text}");
    assert!(target_dir.join("anhang/mechanik/pendel.svg").is_file());

    // 4. Zweiter Lauf (Idempotenz)
    let (ok, out) = lern(&[
        "umzug",
        "--vault",
        v,
        "--nach",
        d,
        "--zuordnung",
        &zuordnung_arg,
        "--wirklich",
    ]);
    assert!(ok, "second run must succeed, output: {out}");
    assert!(out.contains("0 kopiert"), "{out}");
    assert!(out.contains("unverändert"), "{out}");

    // 5. Kollisionstest
    let note_1_target = target_dir.join("Mechanik/Notiz 1.md");
    fs::write(&note_1_target, b"MODIFIED CONTENT").unwrap();

    let (ok, out) = lern(&[
        "umzug",
        "--vault",
        v,
        "--nach",
        d,
        "--zuordnung",
        &zuordnung_arg,
        "--wirklich",
    ]);
    assert!(ok, "collision run must succeed, output: {out}");
    assert!(out.contains("Kollision am Ziel"), "{out}");
    assert_eq!(fs::read(&note_1_target).unwrap(), b"MODIFIED CONTENT");
}

#[test]
fn umzug_cli_invalid_zuordnung_syntax() {
    let dir = tempfile::tempdir().unwrap();
    let vault_dir = dir.path().join("vault");
    let target_dir = dir.path().join("datei-vault");
    fs::create_dir_all(&target_dir).unwrap();

    let v = vault_dir.to_str().unwrap();
    let d = target_dir.to_str().unwrap();

    assert!(lern(&["init", v, "--geraet", "pc-1"]).0);

    let (ok, out) = lern(&[
        "umzug",
        "--vault",
        v,
        "--nach",
        d,
        "--zuordnung",
        "INVALID_SYNTAX_NO_EQUALS",
    ]);
    assert!(!ok, "invalid syntax must fail");
    assert!(out.contains("Ungültige Zuordnung"), "{out}");
}
