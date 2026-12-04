//! The brain on real files: the example vault and a temporary vault with logs.

use std::path::PathBuf;

use lern_core::gehirn::{Beherrschung, Gehirn};
use lern_core::log;
use lern_core::objekte::{self, Typ};
use lern_core::{Id, Vault};
use serde_json::json;

fn id(s: &str) -> Id {
    s.parse().expect("valid id")
}

const BEWEGUNG: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";
const KREIS: &str = "01M61H2D2M8Z9H78PY1GW8TQPM";
const PERIODE: &str = "01M61H2D6QG3Q2ZTRYJQDJR2K0";
const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

#[test]
fn example_vault_builds_a_clean_brain() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    let g = Gehirn::laden(&Vault::open(&root).unwrap()).unwrap();
    assert!(g.warnungen.is_empty(), "{:?}", g.warnungen);
    assert!(g.zyklen.is_empty());
    assert_eq!(g.tiefe[&id(BEWEGUNG)], 0);
    assert_eq!(g.tiefe[&id(KREIS)], 1);
    assert_eq!(g.tiefe[&id(PERIODE)], 2);
    assert_eq!(g.haengt_an(id(BEWEGUNG)), vec![id(KREIS), id(PERIODE)]);
    assert_eq!(
        g.gelehrt_in(id(PERIODE)),
        vec![(id(LEKTION), "s-periode".to_string())]
    );
}

#[test]
fn mastery_is_read_from_the_vault_logs() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let a = objekte::create(&v, Typ::Knoten, "Grundlage", None).unwrap();
    let mut b = objekte::create(&v, Typ::Knoten, "Schluss", None).unwrap();
    let (aid, bid) = (a.id().unwrap(), b.id().unwrap());
    b.doc.set(
        "folgt_aus",
        serde_yaml::Value::Sequence(vec![serde_yaml::Value::Sequence(vec![aid
            .to_string()
            .into()])]),
    );
    lern_core::frontmatter::write(&b.path, &b.doc).unwrap();

    let g = Gehirn::laden(&v).unwrap();
    assert_eq!(g.tiefe[&bid], 1);
    assert_eq!(g.beherrschung_laden(&v).unwrap()[&aid], Beherrschung::Neu);

    let event = json!({"t": "2026-11-02T18:00:00+01:00", "art": "stufe",
        "objekt": aid.to_string(), "stufe": "H", "grund": "test"});
    let serde_json::Value::Object(event) = event else {
        unreachable!()
    };
    log::append(&v.path("fortschritt"), "pc", event).unwrap();
    let m = g.beherrschung_laden(&v).unwrap();
    assert_eq!(m[&aid], Beherrschung::MitHilfe);
    assert_eq!(m[&bid], Beherrschung::Neu);
}
