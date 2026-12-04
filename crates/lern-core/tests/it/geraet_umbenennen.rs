use chrono::{DateTime, FixedOffset};
use lern_core::fortschritt::{self, Stufe};
use lern_core::karten;
use lern_core::log;
use lern_core::Vault;

fn zeit(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

#[test]
fn log_unter_altem_namen_umbenennen_fortschritt_und_fsrs_unveraendert() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();

    // 1. Device name set to "geraet-alt"
    v.set_device("geraet-alt").unwrap();
    assert_eq!(v.device().unwrap().as_deref(), Some("geraet-alt"));

    // 2. Log progress and card review under "geraet-alt"
    let t1 = zeit("2026-11-01T10:00:00+01:00");
    fortschritt::melde_stufe(&v, "lektion-1", Stufe::C, "test").unwrap();
    karten::bewerten(&v, "sitzung-1", "karte-1", 3, t1).unwrap();

    // Calculate states before renaming
    let fortschritt_events_vorher = log::read_all(&v.path("fortschritt")).unwrap().events;
    let fortschritt_vorher =
        fortschritt::stand(&fortschritt_events_vorher, fortschritt::standard_abstand);
    let fsrs_vorher = karten::stand(&v).unwrap();
    assert_eq!(fsrs_vorher.len(), 1);
    assert!(fsrs_vorher.contains_key("karte-1"));

    // Verify file name has old device name
    let log_files_alt: Vec<_> = std::fs::read_dir(v.path("reviews"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert!(
        log_files_alt.iter().any(|f| f.starts_with("geraet-alt-")),
        "reviews log should start with geraet-alt-: {log_files_alt:?}"
    );

    // 3. Rename device to "geraet-neu"
    v.set_device("geraet-neu").unwrap();
    assert_eq!(v.device().unwrap().as_deref(), Some("geraet-neu"));

    // 4. Progress and FSRS states must remain unchanged after renaming
    let fortschritt_events_nach_rename = log::read_all(&v.path("fortschritt")).unwrap().events;
    let fortschritt_nachher = fortschritt::stand(
        &fortschritt_events_nach_rename,
        fortschritt::standard_abstand,
    );
    let fsrs_nachher = karten::stand(&v).unwrap();

    assert_eq!(fortschritt_vorher, fortschritt_nachher);
    assert_eq!(fsrs_vorher, fsrs_nachher);

    // 5. Append new events under "geraet-neu"
    let t2 = zeit("2026-11-02T10:00:00+01:00");
    fortschritt::melde_stufe(&v, "lektion-1", Stufe::H, "test").unwrap();
    karten::bewerten(&v, "sitzung-2", "karte-1", 4, t2).unwrap();

    // Verify both log files exist on disk
    let log_files_neu: Vec<_> = std::fs::read_dir(v.path("reviews"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert!(
        log_files_neu.iter().any(|f| f.starts_with("geraet-alt-")),
        "old log file still exists"
    );
    assert!(
        log_files_neu.iter().any(|f| f.starts_with("geraet-neu-")),
        "new log file created under new device name"
    );

    // 6. Devices lists both devices
    let bekannte = v.devices().unwrap();
    assert!(bekannte.contains("geraet-alt"));
    assert!(bekannte.contains("geraet-neu"));

    // 7. Combined replay reflects both events
    let fsrs_final = karten::stand(&v).unwrap();
    assert_eq!(fsrs_final["karte-1"].wiederholungen, 2);

    // 8. Renaming back to an earlier name succeeds (own previous name)
    v.set_device("geraet-alt").unwrap();
    assert_eq!(v.device().unwrap().as_deref(), Some("geraet-alt"));
}
