//! `log::leere_puffer()` clears process-wide file and folder caches.
//! Own test binary so clearing global caches never races with unit tests in other modules.

use std::sync::Arc;

use lern_core::log::{append, leere_puffer, puffer_stand, read_shared, Event};
use serde_json::json;

fn event(v: serde_json::Value) -> Event {
    v.as_object().unwrap().clone()
}

#[test]
fn leere_puffer_resets_file_folder_and_raw_byte_caches_to_zero() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    append(
        d,
        "pc",
        event(json!({"art": "review", "t": "2026-11-14T10:00:00+01:00"})),
    )
    .unwrap();

    let r1 = read_shared(d).unwrap();
    let r2 = read_shared(d).unwrap();
    assert!(Arc::ptr_eq(&r1, &r2));

    let (dateien, ordner, roh_bytes) = puffer_stand();
    assert_eq!(dateien, 1);
    assert_eq!(ordner, 1);
    assert!(roh_bytes > 0);

    leere_puffer();

    assert_eq!(puffer_stand(), (0, 0, 0));
    let r3 = read_shared(d).unwrap();
    assert!(!Arc::ptr_eq(&r1, &r3));
    assert_eq!(r3.events.len(), 1);
}
