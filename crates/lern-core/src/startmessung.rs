//! Measures what the start of the app costs with large review logs (PA8, Build-Anything #1500):
//! the calls the Home screen makes, on a vault of 6 subjects with 1 800 cards and 100 000
//! reviews. Run with
//! `cargo test -p lern-core --release --lib startmessung -- --ignored --nocapture`.

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};
use std::time::Instant;

use crate::bearbeiten::{thema_anlegen, KapitelZiel};
use crate::karten::{self, NeueKarte};
use crate::log;
use crate::vault::Vault;
use crate::{anlegen, eingang, heute, stufen, uebersicht};

fn zeit(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn messe<T>(name: &str, f: impl Fn() -> T) {
    let t = Instant::now();
    drop(f());
    let erst = t.elapsed();
    let t = Instant::now();
    for _ in 0..3 {
        drop(f());
    }
    println!(
        "{name:<28} first {erst:>10.2?}   again {:>10.2?}",
        t.elapsed() / 3
    );
}

#[test]
#[ignore = "measures time"]
fn start_costs_with_large_review_logs() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let mut karten_ids = Vec::new();
    let mut fach_ids = Vec::new();
    for f in 0..6 {
        let fach = anlegen::fach_anlegen(&v, &format!("Fach {f}"), true).unwrap();
        fach_ids.push(fach.clone());
        // An exam date: only such subjects have a ring "bereit".
        let datei = uebersicht::fach_verzeichnis(&v, &fach)
            .unwrap()
            .unwrap()
            .join("fach.md");
        let mut doc = crate::frontmatter::read(&datei).unwrap();
        doc.set("datum", "2027-02-01");
        crate::frontmatter::write(&datei, &doc).unwrap();
        for t in 0..15 {
            let thema = thema_anlegen(&v, &fach, &format!("Thema {f}-{t}"), KapitelZiel::Ohne)
                .unwrap()
                .id;
            for k in 0..20 {
                let neu = NeueKarte {
                    art: "formel".into(),
                    thema: thema.to_string(),
                    frage: format!("Frage {f}-{t}-{k}: Wie lautet Formel {k}?"),
                    loesung: Some("$E = m c^2$".into()),
                    ansatz: None,
                    bezug: None,
                    aenderung: None,
                    niveau: None,
                };
                karten_ids.push(karten::anlegen(&v, &neu, None).unwrap());
            }
        }
    }
    let n = 100_000_usize;
    let evs: Vec<log::Event> = (0..n)
        .map(|i| {
            let Value::Object(m) = json!({
                "art": "review", "karte": karten_ids[i * 7 % karten_ids.len()].to_string(),
                "note": 2 + (i % 3), "quelle": "karte", "hinweise": 0,
                "sitzung": "S", "t": format!("2026-{:02}-{:02}T{:02}:{:02}:{:02}+01:00",
                    1 + i / 9000 % 11, 1 + i / 320 % 28, i / 14 % 24, i / 2 % 60, i % 60)})
            else {
                panic!()
            };
            m
        })
        .collect();
    log::append_many(&v.path("reviews"), "pc", evs).unwrap();
    let jetzt = zeit("2026-12-06T10:00:00+01:00");
    println!("{} cards, {n} reviews", karten_ids.len());
    messe("faecher_mit_tafel", || {
        uebersicht::faecher_mit_tafel(&v, jetzt).unwrap()
    });
    messe("uebersicht::faecher", || {
        uebersicht::faecher(&v, jetzt.date_naive()).unwrap()
    });
    messe("stufen::themen (1 Fach)", || {
        stufen::themen(&v, jetzt.date_naive(), &fach_ids[0]).unwrap()
    });
    messe("ausblick::lage (1 Fach)", || {
        crate::ausblick::lage(&v, &fach_ids[0], jetzt.date_naive(), None).unwrap()
    });
    messe("lernen::lektionen", || {
        crate::lernen::lektionen(&v).unwrap()
    });
    messe("stufen::laden", || {
        stufen::laden(&v, jetzt.date_naive()).unwrap()
    });
    messe("steuerung::schwache_themen", || {
        crate::steuerung::schwache_themen(&v, jetzt.date_naive()).unwrap()
    });
    messe("stufen::bereit (6 Fächer)", || {
        for f in &fach_ids {
            stufen::bereit(&v, jetzt, f).unwrap();
        }
    });
    messe("stufen::bereit_alle", || {
        stufen::bereit_alle(&v, jetzt).unwrap()
    });
    messe("karten::wiederholen_heute", || {
        karten::wiederholen_heute(&v, jetzt).unwrap()
    });
    // PA12: the second call finds the shared state (the files are old enough by now). The
    // target of the card is under 50 ms; the bound is loose against a busy machine.
    if !cfg!(debug_assertions) {
        karten::wiederholen_heute(&v, jetzt).unwrap();
        let t = Instant::now();
        for _ in 0..5 {
            karten::wiederholen_heute(&v, jetzt).unwrap();
        }
        let je = t.elapsed() / 5;
        println!("wiederholen_heute with shared state: {je:.2?}");
        assert!(je.as_millis() < 50, "wiederholen_heute took {je:?}");
        // The calls that share their inputs with it, now that the state is there.
        messe("laden (shared)", || {
            stufen::laden(&v, jetzt.date_naive()).unwrap()
        });
        messe("schwache_themen (shared)", || {
            crate::steuerung::schwache_themen(&v, jetzt.date_naive()).unwrap()
        });
        messe("faecher_mit_tafel (shared)", || {
            uebersicht::faecher_mit_tafel(&v, jetzt).unwrap()
        });
        messe("bereit_alle (shared)", || {
            stufen::bereit_alle(&v, jetzt).unwrap()
        });
    }
    messe("eingang::knoten::liste", || {
        eingang::knoten::liste(&v).unwrap()
    });
    messe("heute::heute", || heute::heute(&v, jetzt).unwrap());
    messe("gehirn::lernstand", || {
        crate::gehirn::lernstand::lernstand(&v, jetzt).unwrap()
    });
}
