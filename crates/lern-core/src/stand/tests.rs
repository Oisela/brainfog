use std::cell::Cell;
use std::sync::atomic::{AtomicUsize, Ordering};

use chrono::{DateTime, FixedOffset, NaiveDate};

use super::*;
use crate::bearbeiten::{thema_anlegen, KapitelZiel};
use crate::karten::{self, NeueKarte};

thread_local! {
    pub(super) static UHR: Cell<Option<SystemTime>> = const { Cell::new(None) };
}

/// From here on every file written so far counts as old enough to trust.
fn vertrauen() {
    UHR.with(|u| u.set(Some(SystemTime::now() + Duration::from_secs(3600))));
}

fn zeit(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn vault_mit_karten(n: usize) -> (tempfile::TempDir, Vault, Vec<String>) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = crate::anlegen::fach_anlegen(&v, "Optik", true).unwrap();
    let thema = thema_anlegen(&v, &fach, "Linsen", KapitelZiel::Ohne)
        .unwrap()
        .id;
    let ids = (0..n)
        .map(|k| {
            let neu = NeueKarte {
                art: "formel".into(),
                thema: thema.to_string(),
                frage: format!("Frage {k}?"),
                loesung: Some("$E = m c^2$".into()),
                ansatz: None,
                bezug: None,
                aenderung: None,
                niveau: None,
            };
            karten::anlegen(&v, &neu, None).unwrap().to_string()
        })
        .collect();
    (dir, v, ids)
}

fn rechnen(zaehler: &AtomicUsize) -> Result<u32> {
    Ok(u32::try_from(zaehler.fetch_add(1, Ordering::SeqCst)).unwrap())
}

/// The ids of the round, in order, and its flags: everything a caller can see.
fn runde(v: &Vault, jetzt: DateTime<FixedOffset>) -> (Vec<String>, bool, bool, bool) {
    let r = karten::wiederholen_heute(v, jetzt).unwrap();
    (
        r.karten.into_iter().map(|k| k.id).collect(),
        r.neue_pausiert,
        r.rueckstand,
        r.wartet_auf_stufe,
    )
}

/// The round with nothing kept: files that are too young are never trusted.
fn frisch(v: &Vault, jetzt: DateTime<FixedOffset>) -> (Vec<String>, bool, bool, bool) {
    UHR.with(|u| u.set(None));
    let r = runde(v, jetzt);
    vertrauen();
    r
}

#[test]
fn a_result_is_kept_until_a_file_changes() {
    let (_d, v, _) = vault_mit_karten(1);
    let jetzt = SystemTime::now() + Duration::from_secs(3600);
    let n = AtomicUsize::new(0);
    let tag1 = tag("2026-12-01");
    let a = gemerkt_um(&v, "t", tag1, jetzt, || rechnen(&n)).unwrap();
    let b = gemerkt_um(&v, "t", tag1, jetzt, || rechnen(&n)).unwrap();
    assert_eq!((*a, *b, n.load(Ordering::SeqCst)), (0, 0, 1));

    // Another name or another day is another result.
    gemerkt_um(&v, "u", tag1, jetzt, || rechnen(&n)).unwrap();
    gemerkt_um(&v, "t", tag("2026-12-02"), jetzt, || rechnen(&n)).unwrap();
    assert_eq!(n.load(Ordering::SeqCst), 3);

    // A file of the vault grows: computed again, then kept again.
    std::fs::write(v.path("notizen").join("neu.md"), "x").unwrap();
    let c = gemerkt_um(&v, "t", tag1, jetzt, || rechnen(&n)).unwrap();
    gemerkt_um(&v, "t", tag1, jetzt, || rechnen(&n)).unwrap();
    assert_eq!((*c, n.load(Ordering::SeqCst)), (3, 4));
}

#[test]
fn a_young_file_is_never_trusted() {
    let (_d, v, _) = vault_mit_karten(1);
    let n = AtomicUsize::new(0);
    for _ in 0..3 {
        gemerkt_um(&v, "t", tag("2026-12-01"), SystemTime::now(), || {
            rechnen(&n)
        })
        .unwrap();
    }
    assert_eq!(n.load(Ordering::SeqCst), 3);
}

#[test]
fn the_kept_round_equals_the_computed_one() {
    let (_d, v, ids) = vault_mit_karten(5);
    let jetzt = zeit("2026-12-01T10:00:00+01:00");
    vertrauen();
    let erst = runde(&v, jetzt);
    assert_eq!(erst.0.len(), ids.len().min(erst.0.len()));
    assert!(!erst.0.is_empty());
    assert!(speicher().lock().unwrap().keys().any(|k| k.1 == "faellig"));
    // The second call comes from memory; it must equal one that is computed from scratch.
    assert_eq!(runde(&v, jetzt), erst);
    assert_eq!(frisch(&v, jetzt), erst);
}

#[test]
fn a_new_review_changes_the_kept_round() {
    let (_d, v, _) = vault_mit_karten(5);
    let jetzt = zeit("2026-12-01T10:00:00+01:00");
    vertrauen();
    let vorher = runde(&v, jetzt);
    let erste = vorher.0[0].clone();
    // The same round of the same minute, answered once: the card must leave it at once.
    karten::bewerten(&v, "S", &erste, 3, jetzt).unwrap();
    let nachher = runde(&v, jetzt);
    assert!(!nachher.0.contains(&erste));
    assert_eq!(nachher, frisch(&v, jetzt));
}

#[test]
fn the_next_day_is_computed_anew() {
    let (_d, v, _) = vault_mit_karten(5);
    let heute = zeit("2026-12-01T10:00:00+01:00");
    vertrauen();
    let erste = runde(&v, heute).0[0].clone();
    karten::bewerten(&v, "S", &erste, 3, heute).unwrap();
    // A card answered well is due again later, not on the next day's list as if it were new.
    for jetzt in [
        zeit("2026-12-02T10:00:00+01:00"),
        zeit("2026-12-20T10:00:00+01:00"),
    ] {
        assert_eq!(runde(&v, jetzt), frisch(&v, jetzt));
    }
    // And back: the day before had its own result, which is still the right one.
    assert_eq!(runde(&v, heute), frisch(&v, heute));
}

#[cfg(unix)]
#[test]
fn stempel_skips_symlink_cycles() {
    let dir = tempfile::tempdir().unwrap();
    let sub = dir.path().join("a");
    std::fs::create_dir(&sub).unwrap();
    std::os::unix::fs::symlink(dir.path(), sub.join("loop")).unwrap();
    let jetzt = SystemTime::now() + std::time::Duration::from_secs(60);
    assert!(stempel(dir.path(), jetzt).is_some());
}
