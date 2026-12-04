//! `lern backup` and `lern backup wiederherstellen` end to end.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

use lern_core::Vault;

fn lern(args: &[&str], stdin: &str) -> Output {
    let mut kind = Command::new(env!("CARGO_BIN_EXE_lern"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("lern runs");
    kind.stdin
        .take()
        .unwrap()
        .write_all(stdin.as_bytes())
        .unwrap();
    kind.wait_with_output().unwrap()
}

fn git(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"])
        .args(["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
        .args(args)
        .status()
        .unwrap()
        .success();
    assert!(ok, "git {args:?}");
}

fn text(o: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&o.stdout),
        String::from_utf8_lossy(&o.stderr)
    )
}

#[test]
fn backup_then_restore_with_and_without_confirmation() {
    let tmp = tempfile::tempdir().unwrap();
    let vault = tmp.path().join("vault");
    Vault::init(&vault).unwrap();
    git(&vault, &["init", "-q", "-b", "main"]);
    std::fs::write(vault.join("notiz.md"), "eins\n").unwrap();
    git(&vault, &["add", "-A"]);
    git(&vault, &["commit", "-q", "-m", "eins"]);

    let ziel = tmp.path().join("backups");
    let v = vault.to_str().unwrap();
    let z = ziel.to_str().unwrap();
    let o = lern(&["backup", z, "--vault", v], "");
    assert!(o.status.success(), "{}", text(&o));
    let datei = std::fs::read_dir(&ziel)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let d = datei.to_str().unwrap();

    std::fs::write(vault.join("notiz.md"), "zwei\n").unwrap();

    // "no" changes nothing
    let o = lern(&["backup", "wiederherstellen", d, "--vault", v], "n\n");
    assert!(o.status.success(), "{}", text(&o));
    assert!(text(&o).contains("Abgebrochen"), "{}", text(&o));
    assert_eq!(
        std::fs::read_to_string(vault.join("notiz.md")).unwrap(),
        "zwei\n"
    );

    // "j" restores and saves the state before next to the backup
    let o = lern(&["backup", "wiederherstellen", d, "--vault", v], "j\n");
    assert!(o.status.success(), "{}", text(&o));
    assert_eq!(
        std::fs::read_to_string(vault.join("notiz.md")).unwrap(),
        "eins\n"
    );
    let namen: Vec<String> = std::fs::read_dir(&ziel)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(
        namen.iter().any(|n| n.starts_with("vor-wiederherstellen-")),
        "{namen:?}"
    );

    // --ja skips the question; a missing file is an error
    let o = lern(&["backup", "wiederherstellen", d, "--ja", "--vault", v], "");
    assert!(o.status.success(), "{}", text(&o));
    let o = lern(
        &[
            "backup",
            "wiederherstellen",
            "fehlt.bundle",
            "--ja",
            "--vault",
            v,
        ],
        "",
    );
    assert!(!o.status.success());

    // plain `lern backup` still needs its target
    let o = lern(&["backup", "--vault", v], "");
    assert!(!o.status.success());
    assert!(text(&o).contains("Zielordner fehlt"), "{}", text(&o));
}
