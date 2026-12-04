//! `lern testvault` end to end: the generated vault passes `lern pruefe`.

use std::path::PathBuf;
use std::process::Command;

#[test]
fn test_vault_passes_pruefe() {
    let tmp = tempfile::tempdir().unwrap();
    let ziel = tmp.path().join("testvault");
    let vorlage = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    let lern = |args: &[&std::ffi::OsStr]| {
        Command::new(env!("CARGO_BIN_EXE_lern"))
            .args(args)
            .output()
            .expect("lern runs")
    };
    let out = lern(&[
        "testvault".as_ref(),
        ziel.as_os_str(),
        "--vorlage".as_ref(),
        vorlage.as_os_str(),
    ]);
    assert!(out.status.success(), "{out:?}");
    let out = lern(&["pruefe".as_ref(), ziel.as_os_str()]);
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "{text}");
    assert!(text.contains(": 0 Fehler"), "{text}");
    assert!(lern_core::Vault::open(&ziel).unwrap().info().test);

    let out = lern(&[
        "testvault-dateien".as_ref(),
        tmp.path().as_os_str(),
        "--vault".as_ref(),
        ziel.as_os_str(),
    ]);
    assert!(out.status.success(), "{out:?}");
    let out = lern(&["pruefe".as_ref(), ziel.as_os_str()]);
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "{text}");
    assert!(text.contains(": 0 Fehler"), "{text}");
}
