//! Timing of the log-heavy paths on a year of generated logs (PERF-LOGPUFFER). Ignored by default,
//! it only prints: `cargo test --release -p lern-core --test it -- --ignored --nocapture messung`.

use std::fmt::Write as _;
use std::time::Instant;

use chrono::{DateTime, Duration, FixedOffset};
use lern_core::{karten, log, steuerung, Vault};
use serde_json::json;

/// About the 11.7 MB of the finding: 200 reviews and a few sessions a day for a year.
fn jahr(v: &Vault, ende: DateTime<FixedOffset>) {
    let mut dateien: std::collections::BTreeMap<(String, String), String> = Default::default();
    let mut zeile = |ordner: &str, t: DateTime<FixedOffset>, mut e: serde_json::Value| {
        e["t"] = t.to_rfc3339().into();
        e["geraet"] = "pc".into();
        let monat = t.format("%Y-%m").to_string();
        let text = dateien.entry((ordner.into(), monat)).or_default();
        writeln!(text, "{e}").unwrap();
    };
    for tag in 0..365 {
        let start = ende - Duration::days(365 - tag);
        let s = format!("s{tag}");
        zeile(
            "sitzungen",
            start,
            json!({"art": "start", "modus": "lern", "sitzung": s}),
        );
        for i in 0..20 {
            let t = start + Duration::minutes(i);
            zeile(
                "sitzungen",
                t,
                json!({"art": "versuch", "sitzung": s, "objekt": format!("a{}", i % 50), "richtig": i % 3 != 0}),
            );
            zeile(
                "fortschritt",
                t,
                json!({"art": "stufe", "objekt": format!("k{}", i % 300), "stufe": "A", "grund": "messung"}),
            );
        }
        zeile(
            "sitzungen",
            start + Duration::minutes(25),
            json!({"art": "ende", "sitzung": s}),
        );
        for i in 0..200 {
            let t = start + Duration::minutes(30) + Duration::seconds(i * 10);
            let karte = format!("01KARTE{:019}", (tag * 37 + i) % 3000);
            zeile(
                "reviews",
                t,
                json!({"art": "review", "karte": karte, "note": 1 + (i % 4), "sitzung": s, "sekunden": 8}),
            );
        }
    }
    for ((ordner, monat), text) in dateien {
        let dir = v.path(&ordner);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("pc-{monat}.jsonl")), text).unwrap();
    }
}

#[test]
#[ignore = "timing only, run by hand"]
fn messung_wiederholen_und_steuerung() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let jetzt = DateTime::parse_from_rfc3339("2026-11-12T10:00:00+01:00").unwrap();
    jahr(&v, jetzt);
    let groesse: u64 = walk(dir.path());
    eprintln!("logs: {:.1} MB", groesse as f64 / 1e6);
    // Real old months are old; the log buffer does not trust files changed in the last 3 s.
    std::thread::sleep(std::time::Duration::from_secs(4));
    for runde in 0..5 {
        if runde == 3 {
            // Right after rating a card: the current month is read again, the old ones are not.
            let ev = json!({"art": "review", "karte": "01KARTE0000000000000000001", "note": 3});
            log::append(&v.path("reviews"), "pc", ev.as_object().unwrap().clone()).unwrap();
            eprintln!("nach einer Bewertung:");
        }
        let t = Instant::now();
        karten::wiederholen_heute(&v, jetzt).unwrap();
        let w = t.elapsed();
        let t = Instant::now();
        steuerung::lage(&v, jetzt, None).unwrap();
        eprintln!(
            "runde {runde}: wiederholen_heute {w:?}, steuerung::lage {:?}",
            t.elapsed()
        );
    }
}

fn walk(p: &std::path::Path) -> u64 {
    std::fs::read_dir(p)
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| {
            let m = e.metadata().unwrap();
            if m.is_dir() {
                walk(&e.path())
            } else {
                m.len()
            }
        })
        .sum()
}
