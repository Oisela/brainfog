//! Backups must work where git only opens bare repos given explicitly
//! (`safe.bareRepository=explicit`, set by some setups and the Git 3 default).
//! Own test binary, because the setting goes into the process environment.

use std::fs;
use std::path::Path;

use lern_core::backup::{backup, wiederherstellen::wiederherstellbare_fuer};
use lern_core::sync::git_command;

fn git(dir: &Path, args: &[&str]) {
    let out = git_command()
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=test", "-c", "user.email=t@example.invalid"])
        .args(["-c", "commit.gpgsign=false"])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn backup_and_its_vault_id_work_with_explicit_bare_repositories() {
    std::env::set_var("GIT_CONFIG_COUNT", "1");
    std::env::set_var("GIT_CONFIG_KEY_0", "safe.bareRepository");
    std::env::set_var("GIT_CONFIG_VALUE_0", "explicit");
    let tmp = tempfile::tempdir().unwrap();
    let vault = tmp.path().join("vault");
    fs::create_dir(&vault).unwrap();
    git(&vault, &["init", "-q"]);
    fs::write(vault.join("vault.json"), r#"{"id":"v1"}"#).unwrap();
    git(&vault, &["add", "-A"]);
    git(&vault, &["commit", "-q", "-m", "start"]);

    let gemeinsam = tmp.path().join("gemeinsam");
    let report = backup(&vault, &gemeinsam).expect("bundle verification runs");
    let eigener = tmp.path().join("eigener");
    // Only offered from the shared folder if the vault ID is read out of the bundle.
    let liste = wiederherstellbare_fuer(&eigener, &gemeinsam, Some("v1")).unwrap();
    assert_eq!(liste.len(), 1);
    assert_eq!(Path::new(&liste[0].pfad), report.pfad);
}
