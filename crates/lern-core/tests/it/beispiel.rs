//! The example vault in `docs/beispiel/vault` is the reference for `docs/FORMAT.md`.
//! These tests keep it loadable and its cross references intact. The full rule set
//! of the spec is checked by `lern pruefe` (task L1).

use std::path::PathBuf;

use lern_core::objekte::{self, Typ};
use lern_core::slug::file_name;
use lern_core::{Id, Vault};

fn beispiel() -> Vault {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    Vault::open(&root).expect("example vault opens")
}

fn id(s: &str) -> Id {
    s.parse().expect("valid id")
}

#[test]
fn example_objects_load_without_warnings() {
    let v = beispiel();
    for (typ, count) in [
        (Typ::Fach, 1),
        (Typ::Thema, 1),
        (Typ::Lektion, 1),
        (Typ::Knoten, 3),
    ] {
        let (found, warnings) = objekte::list(&v, typ).unwrap();
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(found.len(), count, "{typ}");
        for o in &found {
            // A fach lives in `<id>-<slug>/fach.md`, everything else in `<id>-<slug>.md`.
            let expected = file_name(&o.id().unwrap(), o.titel());
            let actual = match typ {
                Typ::Fach => {
                    let dir = o.path.parent().unwrap().file_name().unwrap();
                    format!("{}.md", dir.to_string_lossy())
                }
                _ => o.path.file_name().unwrap().to_string_lossy().into_owned(),
            };
            assert_eq!(actual, expected);
        }
    }
}

#[test]
fn example_lesson_lives_in_its_fach_folder() {
    let v = beispiel();
    let lektion = objekte::find(&v, id("01M61H2CRWABBTQCJQ6750P1X2"))
        .unwrap()
        .expect("lesson found");
    let fach = objekte::find(&v, id("01M61H2CE45YKR6N0PCTWSMM3C"))
        .unwrap()
        .expect("fach found");
    assert_eq!(
        lektion.path.parent().unwrap(),
        fach.path.parent().unwrap().join("lektionen")
    );
    assert_eq!(
        lektion.doc.get_str("fach"),
        Some("01M61H2CE45YKR6N0PCTWSMM3C")
    );
}

fn ids(value: Option<&serde_yaml::Value>) -> Vec<Id> {
    let Some(serde_yaml::Value::Sequence(items)) = value else {
        return Vec::new();
    };
    items
        .iter()
        .flat_map(|item| match item {
            // folgt_aus is a list of reasons, each a list of IDs.
            serde_yaml::Value::Sequence(inner) => inner.clone(),
            other => vec![other.clone()],
        })
        .map(|v| id(v.as_str().expect("id is a string")))
        .collect()
}

fn assert_knoten(v: &Vault, target: Id) {
    let found = objekte::find(v, target).unwrap().expect("target exists");
    assert_eq!(found.doc.get_str("typ"), Some("knoten"), "{target}");
}

#[test]
fn example_knoten_edges_point_to_existing_knoten_and_steps() {
    let v = beispiel();
    let (knoten, _) = objekte::list(&v, Typ::Knoten).unwrap();
    let (lektionen, _) = objekte::list(&v, Typ::Lektion).unwrap();
    for k in &knoten {
        assert!(k.doc.get_str("aussage").is_some(), "{}", k.path.display());
        let Some(serde_yaml::Value::Sequence(reasons)) = k.doc.meta.get("folgt_aus") else {
            panic!("{} has no folgt_aus list", k.path.display());
        };
        assert!(reasons.iter().all(serde_yaml::Value::is_sequence));
        for target in ids(k.doc.meta.get("folgt_aus")) {
            assert_knoten(&v, target);
        }
        let Some(serde_yaml::Value::Sequence(quellen)) = k.doc.meta.get("quellen") else {
            panic!("{} has no quellen", k.path.display());
        };
        for q in quellen {
            let (lektion, schritt) = q
                .as_str()
                .and_then(|q| q.strip_prefix("lektion:"))
                .and_then(|q| q.split_once('#'))
                .expect("source is lektion:<id>#<schritt>");
            let l = lektionen
                .iter()
                .find(|l| l.id() == Some(id(lektion)))
                .expect("source lesson exists");
            assert!(l.doc.body.contains(&format!("{{#{schritt}")), "{q:?}");
        }
    }
}

#[test]
fn example_lesson_references_resolve() {
    let v = beispiel();
    let (lektionen, _) = objekte::list(&v, Typ::Lektion).unwrap();
    let lektion = &lektionen[0];
    let knoten = ids(lektion.doc.meta.get("knoten"));
    for k in &knoten {
        assert_knoten(&v, *k);
    }
    let thema = id(lektion.doc.get_str("thema").unwrap());
    assert!(objekte::find(&v, thema).unwrap().is_some());
    // Every `lehrt` ID is also listed in the frontmatter `knoten`.
    for line in lektion.doc.body.lines().filter(|l| l.starts_with("## ")) {
        if let Some(rest) = line.split(" lehrt=").nth(1) {
            let list = rest
                .trim_end_matches('}')
                .split_whitespace()
                .next()
                .unwrap();
            for target in list.split(',') {
                assert!(knoten.contains(&id(target)), "{target}");
            }
        }
    }
    // Presets and quantities used by the lesson exist in the applet's meta.json.
    let key = lektion.doc.get_str("applet").unwrap();
    let meta_path = v.path("applets").join(key).join("meta.json");
    let meta: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(meta_path).unwrap()).unwrap();
    for line in lektion.doc.body.lines() {
        if let Some(name) = line.strip_prefix("preset: ") {
            assert!(meta["presets"].get(name).is_some(), "preset {name}");
        }
        if let Some(name) = line.strip_prefix("messgroesse: ") {
            assert!(
                meta["messgroessen"].get(name).is_some(),
                "messgroesse {name}"
            );
        }
    }
}

#[test]
fn example_applet_meta_is_pretty_json_with_sorted_keys() {
    let v = beispiel();
    let path = v.path("applets").join("test-feder").join("meta.json");
    let text = std::fs::read_to_string(path).unwrap();
    // serde_json::Value keeps keys sorted (BTreeMap), so re-rendering is the canonical form.
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    let canonical = serde_json::to_string_pretty(&value).unwrap() + "\n";
    assert_eq!(text, canonical);
    assert_eq!(value["key"], "test-feder");
    assert_eq!(value["protokoll"], 1);
}
