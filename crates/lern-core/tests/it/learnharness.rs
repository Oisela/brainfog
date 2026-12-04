//! Import from a synthetic LearnHarness data folder into a temporary vault.

use std::path::Path;

use lern_core::gehirn::Gehirn;
use lern_core::learnharness::{self, ZIEL};
use lern_core::{Id, Vault};
use serde_json::{json, Value};

const T0: u64 = 1_700_000_000_000;

fn schreibe(pfad: &Path, text: &str) {
    std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    std::fs::write(pfad, text).unwrap();
}

fn jsonl(werte: &[Value]) -> String {
    werte.iter().map(|v| format!("{v}\n")).collect()
}

/// `a` is the foundation, `b` follows from `a`, `c` from `a` and `b` together. The file lists
/// them the other way round, so the order of the proposals must come from the depth.
fn learnharness(data: &Path) {
    let herkunft = json!([{"chatId": "chat_1", "messageId": "m1"}]);
    schreibe(&data.join("graph/format.json"), "{\"version\":1}");
    schreibe(
        &data.join("graph/nodes.jsonl"),
        &jsonl(&[
            json!({"id": "n_c", "name": "Schluss", "statement": "C gilt.", "createdAt": T0 + 2,
                   "provenance": herkunft}),
            json!({"id": "n_b", "name": "Zwischen", "statement": "B gilt.", "createdAt": T0 + 1,
                   "provenance": herkunft}),
            json!({"id": "n_a", "name": "Grundlage", "statement": "A gilt.", "createdAt": T0,
                   "aliases": ["A ist wahr."], "provenance": herkunft}),
        ]),
    );
    schreibe(
        &data.join("graph/chains.jsonl"),
        &jsonl(&[
            json!({"id": "arg_1", "premises": ["n_a"], "conclusion": "n_b", "provenance": []}),
            json!({"id": "arg_2", "premises": ["n_b", "n_a"], "conclusion": "n_c",
                   "provenance": []}),
        ]),
    );
    schreibe(
        &data.join("chats/chat_1.json"),
        &json!({"id": "chat_1", "title": "Festkörper", "kind": "teach", "createdAt": T0,
                "messages": []})
        .to_string(),
    );
    // Never to be opened.
    schreibe(
        &data.parent().unwrap().join("auth.json"),
        "{\"key\":\"geheim\"}",
    );
}

fn titel(v: &Vault, geschrieben: &[(Id, String)]) -> Vec<String> {
    geschrieben
        .iter()
        .map(|(_, pfad)| {
            let doc = lern_core::frontmatter::read(&v.root().join(pfad)).unwrap();
            doc.get_str("titel").unwrap().to_string()
        })
        .collect()
}

fn verschiebe(v: &Vault, pfad: &str) {
    let ziel = v.path("knoten").join(Path::new(pfad).file_name().unwrap());
    std::fs::rename(v.root().join(pfad), ziel).unwrap();
}

#[test]
fn import_proposes_each_statement_once_foundations_first() {
    let lh = tempfile::tempdir().unwrap();
    let data = lh.path().join("data");
    learnharness(&data);
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();

    let b1 = learnharness::importieren(&v, &data, Some(2)).unwrap();
    assert!(b1.warnungen.is_empty(), "{:?}", b1.warnungen);
    assert_eq!((b1.aussagen, b1.ketten, b1.sitzungen), (3, 2, 1));
    assert_eq!(titel(&v, &b1.geschrieben), ["Grundlage", "Zwischen"]);
    assert_eq!((b1.vorhanden, b1.zurueckgestellt), (0, 1));
    for (id, pfad) in &b1.geschrieben {
        assert!(pfad.starts_with(&format!("{ZIEL}/{id}-")), "{pfad}");
    }
    // Proposals are not part of the brain until confirmed.
    assert!(Gehirn::laden(&v).unwrap().knoten.is_empty());

    let b2 = learnharness::importieren(&v, &data, None).unwrap();
    assert_eq!(titel(&v, &b2.geschrieben), ["Schluss"]);
    assert_eq!((b2.vorhanden, b2.zurueckgestellt), (2, 0));

    // Confirm the foundation, discard the middle one: only the discarded one comes back.
    let (a, b, c) = (&b1.geschrieben[0], &b1.geschrieben[1], &b2.geschrieben[0]);
    verschiebe(&v, &a.1);
    std::fs::remove_file(v.root().join(&b.1)).unwrap();
    let b3 = learnharness::importieren(&v, &data, None).unwrap();
    assert_eq!(b3.geschrieben, std::slice::from_ref(b));
    assert_eq!(b3.vorhanden, 2);

    // Confirmed, the proposals form the same brain as in LearnHarness.
    verschiebe(&v, &b.1);
    verschiebe(&v, &c.1);
    let g = Gehirn::laden(&v).unwrap();
    assert!(g.warnungen.is_empty(), "{:?}", g.warnungen);
    let mut beide = vec![a.0, b.0];
    beide.sort();
    assert_eq!(g.knoten[&c.0].folgt_aus, vec![beide]);
    assert_eq!(g.knoten[&b.0].folgt_aus, vec![vec![a.0]]);
    assert_eq!((g.tiefe[&a.0], g.tiefe[&b.0], g.tiefe[&c.0]), (0, 1, 2));
    let text = std::fs::read_to_string(v.path("knoten").join(Path::new(&a.1).file_name().unwrap()))
        .unwrap();
    assert!(text.contains("aussage: A gilt.\n"), "{text}");
    assert!(text.contains("- learnharness:chat_1#m1\n"), "{text}");
    assert!(
        text.contains("Sitzung „Festkörper“ (Lehren, 14. 11. 2023)"),
        "{text}"
    );

    let b4 = learnharness::importieren(&v, &data, None).unwrap();
    assert!(b4.geschrieben.is_empty());
    assert_eq!(b4.vorhanden, 3);
}

fn haenge_an(pfad: &Path, zeile: Value) {
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().append(true).open(pfad).unwrap();
    writeln!(f, "{zeile}").unwrap();
}

#[test]
fn existing_nodes_get_new_chains_reported_and_archived_ones_count() {
    let lh = tempfile::tempdir().unwrap();
    let data = lh.path().join("data");
    learnharness(&data);
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let b1 = learnharness::importieren(&v, &data, None).unwrap();
    let pfad = |titel: &str| {
        let i = titel_von(&v, &b1.geschrieben, titel);
        b1.geschrieben[i].clone()
    };
    let (b, c) = (pfad("Zwischen"), pfad("Schluss"));

    // LearnHarness learns a second, independent justification of `b`.
    haenge_an(
        &data.join("graph/nodes.jsonl"),
        json!({"id": "n_d", "name": "Neu", "statement": "D gilt.", "createdAt": T0 + 3}),
    );
    haenge_an(
        &data.join("graph/chains.jsonl"),
        json!({"id": "arg_3", "premises": ["n_d"], "conclusion": "n_b"}),
    );
    let b2 = learnharness::importieren(&v, &data, None).unwrap();
    assert_eq!(titel(&v, &b2.geschrieben), ["Neu"]);
    assert_eq!(b2.vorhanden, 3);
    let d = b2.geschrieben[0].0;
    assert_eq!(
        b2.neue_ketten,
        [learnharness::NeueKette {
            knoten: (b.0, "Zwischen".into()),
            praemissen: vec![(d, "Neu".into())],
        }]
    );
    // The waiting proposal itself stays as it was.
    let alt = std::fs::read_to_string(v.root().join(&b.1)).unwrap();
    assert!(!alt.contains(&d.to_string()), "{alt}");

    // Archived and broken files still count as there; a broken one reports nothing.
    let archiv = v.path("eingang/archiv");
    std::fs::create_dir_all(&archiv).unwrap();
    let name = Path::new(&c.1).file_name().unwrap();
    std::fs::rename(v.root().join(&c.1), archiv.join(name)).unwrap();
    std::fs::write(v.root().join(&b.1), "---\nid: [kaputt\n---\n").unwrap();
    let b3 = learnharness::importieren(&v, &data, None).unwrap();
    assert!(b3.geschrieben.is_empty(), "{:?}", b3.geschrieben);
    assert_eq!(b3.vorhanden, 4);
    assert!(b3.neue_ketten.is_empty(), "{:?}", b3.neue_ketten);
}

#[test]
fn a_confirmed_node_keeps_its_id_when_learnharness_adds_a_time() {
    let lh = tempfile::tempdir().unwrap();
    let data = lh.path().join("data");
    learnharness(&data);
    // `n_e` first appears without a readable time.
    haenge_an(
        &data.join("graph/nodes.jsonl"),
        json!({"id": "n_e", "name": "Ohne Zeit", "statement": "E gilt."}),
    );
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let b1 = learnharness::importieren(&v, &data, None).unwrap();
    let e = b1.geschrieben[titel_von(&v, &b1.geschrieben, "Ohne Zeit")].clone();
    verschiebe(&v, &e.1);

    // LearnHarness rewrites the file: `n_e` now comes first and has an earlier time, and a new
    // statement justifies it.
    let mut zeilen = vec![
        json!({"id": "n_e", "name": "Ohne Zeit", "statement": "E gilt.", "createdAt": T0 - 1}),
        json!({"id": "n_f", "name": "Neu", "statement": "F gilt.", "createdAt": T0 + 4}),
    ];
    let alt = std::fs::read_to_string(data.join("graph/nodes.jsonl")).unwrap();
    zeilen.extend(
        alt.lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap()),
    );
    schreibe(&data.join("graph/nodes.jsonl"), &jsonl(&zeilen));
    haenge_an(
        &data.join("graph/chains.jsonl"),
        json!({"id": "arg_4", "premises": ["n_e"], "conclusion": "n_f"}),
    );

    let b2 = learnharness::importieren(&v, &data, None).unwrap();
    assert_eq!(titel(&v, &b2.geschrieben), ["Neu"]);
    assert_eq!(b2.vorhanden, 4);
    let f = &b2.geschrieben[0];
    let doc = lern_core::frontmatter::read(&v.root().join(&f.1)).unwrap();
    let render = doc.render();
    assert!(
        render.contains(&format!(
            "folgt_aus:
- - {}
",
            e.0
        )),
        "{render}"
    );
}

fn titel_von(v: &Vault, geschrieben: &[(Id, String)], gesucht: &str) -> usize {
    titel(v, geschrieben)
        .iter()
        .position(|t| t == gesucht)
        .unwrap()
}

#[test]
fn a_newer_format_writes_nothing() {
    let lh = tempfile::tempdir().unwrap();
    let data = lh.path().join("data");
    learnharness(&data);
    schreibe(&data.join("graph/format.json"), "{\"version\":2}");
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let e = learnharness::importieren(&v, &data, None).unwrap_err();
    assert!(e.to_string().contains("format version 2 is newer"), "{e}");
    assert!(!v.root().join(ZIEL).exists());
}
