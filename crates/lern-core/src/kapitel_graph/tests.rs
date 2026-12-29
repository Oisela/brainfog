use super::*;
use crate::quelltext::SeitenText;
use crate::{pdf, skript_cache, testvault, Id};

const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";

fn vault_mit_skript(quelle: &str) -> (tempfile::TempDir, Vault, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    let pfad = uni.join(quelle);
    std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    std::fs::write(&pfad, testvault::pdf("Skript", 12)).unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    pdftext::ablegen(
        &v,
        quelle,
        &[SeitenText {
            seite: 1,
            text: "Skript Mechanik".into(),
        }],
    )
    .unwrap();
    let auf = skript_cache::auftrag(&v, quelle).unwrap();
    skript_cache::annehmen(
        &v,
        &auf,
        &serde_json::json!({
            "notations_delta": [],
            "toc": [
                {"titel": "Vorwort", "ebene": 1, "seite": 1},
                {"titel": "1 Vektoranalysis", "ebene": 1, "seite": 2},
                {"titel": "1.1 Gradient und Divergenz", "ebene": 2, "seite": 2},
                {"titel": "1.2 Satz von Stokes", "ebene": 2, "seite": 4},
                {"titel": "2 Elektrostatik", "ebene": 1, "seite": 6},
                {"titel": "3 Magnetostatik", "ebene": 1, "seite": 9},
            ],
        }),
    )
    .unwrap();
    (dir, v, pfad)
}

#[test]
fn prompt_is_valid_and_loadable() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let p = ki::lade_prompt_mit(&v, PROMPT_NAME, STANDARD_PROMPT).unwrap();
    assert_eq!(p.version, 1);
    assert!(p.text.contains(WERKZEUG));
}

#[test]
fn derives_dag_from_pc1_toc_queries_prerequisites_and_invalidates_on_changes() {
    let quelle = "EDyn/Skript.pdf";
    let (_d, v, pfad) = vault_mit_skript(quelle);

    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Fehlt);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());

    let graph = aus_skript_cache(&v, quelle).unwrap().unwrap();
    assert_eq!(graph.herkunft, GraphHerkunft::TocRegel);
    // Frame heading "Vorwort" is excluded from prerequisite chains.
    assert!(!graph.knoten.iter().any(|k| k.titel == "Vorwort"));
    assert_eq!(graph.knoten.len(), 5);
    assert!(pruefe_dag(&graph.knoten, &graph.kanten).is_ok());

    let st = status(&v, quelle).unwrap();
    assert_eq!(st.status, CacheStatus::Aktuell);
    assert_eq!(st.knoten_anzahl, 5);
    assert!(st.kanten_anzahl >= 4);

    // Direct and transitive prerequisite lookup for Phase 0 / Landkarte.
    let pre = vorbedingungen_fuer(&graph, "Magnetostatik");
    let titel: Vec<&str> = pre.iter().map(|k| k.titel.as_str()).collect();
    assert!(titel.contains(&"1 Vektoranalysis"), "{titel:?}");
    assert!(titel.contains(&"2 Elektrostatik"), "{titel:?}");
    let pre_sub = vorbedingungen_fuer(&graph, "Stokes");
    let sub_titel: Vec<&str> = pre_sub.iter().map(|k| k.titel.as_str()).collect();
    assert!(
        sub_titel.contains(&"1.1 Gradient und Divergenz"),
        "{sub_titel:?}"
    );
    assert!(vorbedingungen_fuer(&graph, "Unbekanntes Kapitel").is_empty());

    // Model refinement rejects cycles, self-edges and unknown node IDs cleanly.
    let id_vec = graph
        .knoten
        .iter()
        .find(|k| k.titel.contains("Vektoranalysis"))
        .unwrap()
        .id
        .clone();
    let id_el = graph
        .knoten
        .iter()
        .find(|k| k.titel.contains("Elektrostatik"))
        .unwrap()
        .id
        .clone();
    let id_mag = graph
        .knoten
        .iter()
        .find(|k| k.titel.contains("Magnetostatik"))
        .unwrap()
        .id
        .clone();
    let auf = auftrag(&v, quelle).unwrap();
    let verfeinert = annehmen(
        &v,
        &auf,
        &serde_json::json!({
            "kanten": [
                {"von": id_vec, "nach": id_el, "grund": "nutzt nabla-Operator"},
                {"von": id_el, "nach": id_mag, "grund": "erweitert auf Stroeme"},
                {"von": id_mag, "nach": id_vec, "grund": "Zyklus muss raus"},
                {"von": id_vec, "nach": id_vec, "grund": "Selbstkante muss raus"},
                {"von": "k999", "nach": id_el, "grund": "unbekannt muss raus"},
            ]
        }),
    )
    .unwrap();
    assert_eq!(verfeinert.herkunft, GraphHerkunft::Modell);
    assert_eq!(verfeinert.kanten.len(), 2);
    assert!(pruefe_dag(&verfeinert.knoten, &verfeinert.kanten).is_ok());

    // Changing the TOC in PC1 invalidates the graph even when the PDF file itself is untouched.
    let auf2 = skript_cache::auftrag(&v, quelle).unwrap();
    skript_cache::annehmen(
        &v,
        &auf2,
        &serde_json::json!({
            "notations_delta": [],
            "toc": [
                {"titel": "1 Neu", "ebene": 1, "seite": 1},
                {"titel": "2 Danach", "ebene": 1, "seite": 6},
            ],
        }),
    )
    .unwrap();
    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Veraltet);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());

    // Modifying the PDF file also invalidates the cache.
    let mut b = std::fs::read(&pfad).unwrap();
    b.extend_from_slice(b"% geaendert");
    std::fs::write(&pfad, b).unwrap();
    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Veraltet);
    assert!(aus_skript_cache(&v, quelle).unwrap().is_none());

    // Held-back PDFs are always refused.
    let fach = v.path("faecher").join(format!("{FACH}-edyn"));
    std::fs::create_dir_all(fach.join("pruefungen")).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: EDyn\n---\n"),
    )
    .unwrap();
    std::fs::write(
        fach.join("pruefungen/p.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: Skript.pdf\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();
    assert!(status(&v, quelle).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(aus_skript_cache(&v, quelle).is_err());
}

#[test]
fn pruefe_dag_detects_cycles() {
    let knoten = vec![
        KapitelKnoten {
            id: "k1".into(),
            titel: "A".into(),
            ebene: 1,
            von: 1,
            bis: 2,
        },
        KapitelKnoten {
            id: "k2".into(),
            titel: "B".into(),
            ebene: 1,
            von: 3,
            bis: 4,
        },
    ];
    let kanten = vec![
        KapitelKante {
            von: "k1".into(),
            nach: "k2".into(),
            grund: "A vor B".into(),
        },
        KapitelKante {
            von: "k2".into(),
            nach: "k1".into(),
            grund: "Zyklus".into(),
        },
    ];
    assert!(pruefe_dag(&knoten, &kanten).is_err());
}

#[test]
fn vorbedingungen_fuer_returns_nearest_predecessors_first() {
    let toc: Vec<LektionKapitel> = (1..=8)
        .map(|i| LektionKapitel {
            titel: format!("{i} Kapitel {i}"),
            ebene: 1,
            von: i,
            bis: i,
        })
        .collect();
    let graph = ableiten("Skript.pdf", "1-1", &toc);
    let pre = vorbedingungen_fuer(&graph, "Kapitel 8");
    let titel: Vec<&str> = pre.iter().map(|k| k.titel.as_str()).collect();
    assert_eq!(
        titel,
        vec![
            "7 Kapitel 7",
            "6 Kapitel 6",
            "5 Kapitel 5",
            "4 Kapitel 4",
            "3 Kapitel 3",
            "2 Kapitel 2",
            "1 Kapitel 1",
        ]
    );
}

#[test]
fn short_name_and_subfolder_path_share_canonical_graph() {
    // 1. Stored via full subfolder path, queried via short name.
    let (_d, v, _pfad) = vault_mit_skript("Optik/Skript.pdf");
    let graph = aus_skript_cache(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(graph.quelle, "Optik/Skript.pdf");
    assert_eq!(graph.knoten.len(), 5);

    let st_kurz = status(&v, "Skript.pdf").unwrap();
    assert_eq!(st_kurz.status, CacheStatus::Aktuell);
    assert_eq!(st_kurz.quelle, "Optik/Skript.pdf");
    assert_eq!(st_kurz.knoten_anzahl, 5);

    let gelesen_kurz = lesen_aktuell(&v, "Skript.pdf").unwrap().unwrap();
    assert_eq!(gelesen_kurz.quelle, "Optik/Skript.pdf");
    assert_eq!(gelesen_kurz.knoten, graph.knoten);

    // 2. Reverse: derived and refined via short name, queried via full subfolder path.
    let (_d2, v2, _pfad2) = vault_mit_skript("Optik/Skript.pdf");
    let graph_kurz = aus_skript_cache(&v2, "Skript.pdf").unwrap().unwrap();
    assert_eq!(graph_kurz.quelle, "Optik/Skript.pdf");
    assert_eq!(graph_kurz.knoten.len(), 5);

    let st_voll = status(&v2, "Optik/Skript.pdf").unwrap();
    assert_eq!(st_voll.status, CacheStatus::Aktuell);
    assert_eq!(st_voll.quelle, "Optik/Skript.pdf");
    let gelesen_voll = lesen_aktuell(&v2, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(gelesen_voll.knoten, graph_kurz.knoten);

    let auf = auftrag(&v2, "Skript.pdf").unwrap();
    assert_eq!(auf.quelle, "Optik/Skript.pdf");
    let verfeinert = annehmen(
        &v2,
        &auf,
        &serde_json::json!({
            "kanten": [
                {"von": "k1", "nach": "k4", "grund": "Grundlage"},
            ]
        }),
    )
    .unwrap();
    assert_eq!(verfeinert.quelle, "Optik/Skript.pdf");
    let nach = lesen_aktuell(&v2, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(nach.herkunft, GraphHerkunft::Modell);
    assert_eq!(nach.kanten.len(), 1);
}
