use super::*;
use crate::quelltext::SeitenText;
use crate::{pdf, steuerung, Id};
use lopdf::{dictionary, Document, Object, Stream};

const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";

fn vault_mit_skript(pdf_bytes: &[u8]) -> (tempfile::TempDir, Vault, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    let pfad = uni.join("Optik/Skript.pdf");
    std::fs::write(&pfad, pdf_bytes).unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    (dir, v, pfad)
}

fn pdf_mit_lesezeichen(seiten: usize, marken: &[(&str, u32)]) -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let mut page_ids = Vec::new();
    for nr in 1..=seiten {
        let content = format!("BT /F1 12 Tf 72 720 Td (Seite {nr}) Tj ET");
        let cid = doc.add_object(Stream::new(dictionary! {}, content.into_bytes()));
        let pid = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
            "Contents" => cid,
        });
        page_ids.push(pid);
    }
    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => page_ids.iter().map(|id| Object::Reference(*id)).collect::<Vec<_>>(),
            "Count" => page_ids.len() as i64,
        }),
    );
    let outline_id = doc.new_object_id();
    let mut item_ids = Vec::new();
    for _ in marken {
        item_ids.push(doc.new_object_id());
    }
    for (i, (titel, seite)) in marken.iter().enumerate() {
        let mut dict = dictionary! {
            "Title" => Object::string_literal(*titel),
            "Parent" => outline_id,
            "Dest" => vec![
                Object::Reference(page_ids[*seite as usize - 1]),
                "Fit".into(),
            ],
        };
        if i > 0 {
            dict.set("Prev", item_ids[i - 1]);
        }
        if i + 1 < item_ids.len() {
            dict.set("Next", item_ids[i + 1]);
        }
        doc.objects.insert(item_ids[i], Object::Dictionary(dict));
    }
    doc.objects.insert(
        outline_id,
        Object::Dictionary(dictionary! {
            "Type" => "Outlines",
            "First" => *item_ids.first().unwrap(),
            "Last" => *item_ids.last().unwrap(),
            "Count" => item_ids.len() as i64,
        }),
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
        "Outlines" => outline_id,
    });
    doc.trailer.set("Root", catalog_id);
    let mut buf = Vec::new();
    doc.save_to(&mut buf).unwrap();
    buf
}

fn zurueckhalten(v: &Vault, link: &str) {
    let fach = v.path("faecher").join(format!("{FACH}-optik"));
    let ordner = fach.join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
    )
    .unwrap();
    std::fs::write(
        ordner.join("p.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: {link}\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();
}

#[test]
fn prompt_is_valid_and_loadable() {
    let p = ki::lade_prompt_mit(
        &Vault::init(tempfile::tempdir().unwrap().path()).unwrap(),
        PROMPT_NAME,
        STANDARD_PROMPT,
    )
    .unwrap();
    assert_eq!(p.version, 1);
    assert!(p.text.contains(WERKZEUG));
}

#[test]
fn status_distinguishes_fehlt_aktuell_veraltet_by_size_and_mtime() {
    let (_d, v, pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 8));
    let quelle = "Optik/Skript.pdf";

    let s0 = status(&v, quelle).unwrap();
    assert_eq!(s0.status, CacheStatus::Fehlt);
    assert!(!s0.hat_notations_delta);
    assert!(!s0.hat_toc);
    assert_eq!(s0.formeln_anzahl, 0);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());

    let a = auftrag(&v, quelle).unwrap();
    let eingabe = serde_json::json!({
        "notations_delta": ["Gauß-Einheiten statt SI", "Metrik (+,-,-,-)"],
        "toc": [
            {"titel": "1 Einführung", "ebene": 1, "seite": 1},
            {"titel": "2 Felder", "ebene": 1, "seite": 4},
        ],
        "formeln": [
            {"art": "satz", "nummer": "2.1", "titel": "Gaußsches Gesetz", "seite": 4, "kurz": "div E = 4 pi rho"},
        ],
    });
    let cache = annehmen(&v, &a, &eingabe).unwrap();
    assert_eq!(cache.notations_delta.len(), 2);
    assert_eq!(cache.toc.len(), 2);
    assert_eq!(cache.formeln.len(), 1);

    let s1 = status(&v, quelle).unwrap();
    assert_eq!(s1.status, CacheStatus::Aktuell);
    assert!(s1.hat_notations_delta);
    assert!(s1.hat_toc);
    assert_eq!(s1.toc_eintraege, 2);
    assert_eq!(s1.formeln_anzahl, 1);
    assert_eq!(s1.stempel_aktuell, s1.stempel_cache);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_some());

    // Size change invalidates.
    let mut groesser = std::fs::read(&pfad).unwrap();
    let original = groesser.clone();
    groesser.extend_from_slice(b"\n% geaendert\n");
    std::fs::write(&pfad, &groesser).unwrap();
    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Veraltet);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());

    // Same size with different mtime invalidates too.
    std::fs::write(&pfad, &original).unwrap();
    let file = std::fs::OpenOptions::new().write(true).open(&pfad).unwrap();
    file.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(60))
        .unwrap();
    drop(file);
    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Veraltet);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());

    // Invalid traversal path and held-back exam are refused.
    assert!(status(&v, "../evil.pdf").is_err());
    zurueckhalten(&v, "skript.pdf");
    assert!(steuerung::pdf_verdeckt(
        &steuerung::zurueckgehaltene_pdfs(&v).unwrap(),
        quelle
    ));
    assert!(status(&v, quelle).is_err());
    assert!(auftrag(&v, quelle).is_err());
    assert!(annehmen(&v, &a, &eingabe).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(notations_delta_setzen(&v, quelle, &["U statt V".into()]).is_err());
}

#[test]
fn notations_delta_enforces_line_and_token_limits() {
    assert!(bereinige_notations_delta(&[]).unwrap().is_empty());
    let ok = vec!["  Gauß-Einheiten  ".into(), "".into(), "U statt V".into()];
    assert_eq!(
        bereinige_notations_delta(&ok).unwrap(),
        vec!["Gauß-Einheiten", "U statt V"]
    );

    let zu_viele: Vec<String> = (1..=MAX_DELTA_ZEILEN + 1)
        .map(|i| format!("Abweichung {i}"))
        .collect();
    assert!(bereinige_notations_delta(&zu_viele).is_err());

    let zu_lang = vec!["x".repeat(MAX_DELTA_ZEICHEN)];
    assert!(bereinige_notations_delta(&zu_lang).is_err());

    let zeilenumbruch = vec!["erste\nzweite".into()];
    assert!(bereinige_notations_delta(&zeilenumbruch).is_err());

    // AI output is filtered & truncated strictly under the cap without losing the whole call.
    let (_d, v, _pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 4));
    let a = auftrag(&v, "Optik/Skript.pdf").unwrap();
    let mut delta: Vec<serde_json::Value> = (1..=16)
        .map(|i| {
            serde_json::json!(format!(
                "Punkt {i}: Abweichung mit Symbol {}",
                "a".repeat(60)
            ))
        })
        .collect();
    delta.insert(0, serde_json::json!("mit\nSteuerzeichen"));
    let cache = annehmen(&v, &a, &serde_json::json!({ "notations_delta": delta })).unwrap();
    assert!(cache.notations_delta.len() <= MAX_DELTA_ZEILEN);
    let gesamt: usize = cache
        .notations_delta
        .iter()
        .map(|z| z.chars().count() + 3)
        .sum();
    assert!(gesamt <= MAX_DELTA_ZEICHEN, "gesamt={gesamt}");
    assert!(gesamt / 4 < 200);
    assert!(cache.notations_delta.iter().all(|z| !z.contains('\n')));
}

#[test]
fn toc_prefers_bookmarks_then_contents_then_model_fallback_and_caps_size() {
    // 1. Bookmarks win over model fallback.
    let pdf_bm = pdf_mit_lesezeichen(10, &[("1 Grundlagen", 1), ("2 Maxwell", 5)]);
    let (_d, v, _pfad) = vault_mit_skript(&pdf_bm);
    let a = auftrag(&v, "Optik/Skript.pdf").unwrap();
    assert!(a.toc_vorhanden);
    let c = annehmen(
        &v,
        &a,
        &serde_json::json!({
            "toc": [
                {"titel": "Falsch 1", "ebene": 1, "seite": 2},
                {"titel": "Falsch 2", "ebene": 1, "seite": 7},
            ]
        }),
    )
    .unwrap();
    assert_eq!(c.toc_herkunft, GliederungHerkunft::Lesezeichen);
    assert_eq!(c.toc[0].titel, "1 Grundlagen");
    assert_eq!(c.toc[1].von, 5);

    // 2. Readable contents win over model fallback when no bookmarks exist.
    let (_d2, v2, _p2) = vault_mit_skript(&crate::testvault::pdf("Skript", 10));
    let seiten = vec![
        SeitenText {
            seite: 1,
            text: "Inhaltsverzeichnis\n1 Coulomb ...... 1\n1.1 Ladung ...... 2\n2 Feld ...... 4"
                .into(),
        },
        SeitenText {
            seite: 2,
            text: "1 Coulomb\nText\n1".into(),
        },
        SeitenText {
            seite: 5,
            text: "2 Feld\nText\n4".into(),
        },
    ];
    pdftext::ablegen(&v2, "Optik/Skript.pdf", &seiten).unwrap();
    let a2 = auftrag(&v2, "Optik/Skript.pdf").unwrap();
    assert!(a2.toc_vorhanden);
    let c2 = annehmen(
        &v2,
        &a2,
        &serde_json::json!({
            "toc": [{"titel": "Modell-TOC", "ebene": 1, "seite": 3}]
        }),
    )
    .unwrap();
    assert_eq!(c2.toc_herkunft, GliederungHerkunft::Inhaltsverzeichnis);
    assert_eq!(c2.toc[0].titel, "1 Coulomb");
    assert_eq!(c2.toc[0].von, 2);

    // 3. Model fallback is used only when neither bookmarks nor contents exist.
    let (_d3, v3, _p3) = vault_mit_skript(&crate::testvault::pdf("Skript", 10));
    let a3 = auftrag(&v3, "Optik/Skript.pdf").unwrap();
    assert!(!a3.toc_vorhanden);
    let c3 = annehmen(
        &v3,
        &a3,
        &serde_json::json!({
            "toc": [
                {"titel": "1 Start", "ebene": 1, "seite": 1},
                {"titel": "Kaputt\nZeile", "ebene": 1, "seite": 2},
                {"titel": "Zu weit", "ebene": 1, "seite": 99},
                {"titel": "Zurueck", "ebene": 1, "seite": 1},
                {"titel": "2 Hauptteil", "ebene": 1, "seite": 4},
                {"titel": "2.1 Detail", "ebene": 9, "seite": 6},
            ]
        }),
    )
    .unwrap();
    assert_eq!(c3.toc_herkunft, GliederungHerkunft::Modell);
    let summary: Vec<_> = c3
        .toc
        .iter()
        .map(|k| (k.titel.as_str(), k.ebene, k.von, k.bis))
        .collect();
    assert_eq!(
        summary,
        [
            ("1 Start", 1, 1, 1),
            ("Zurueck", 1, 1, 3),
            ("2 Hauptteil", 1, 4, 10),
            ("2.1 Detail", 4, 6, 10),
        ]
    );

    // 4. Compact TOC output stays strictly <= TOC_MAX_BYTES on valid UTF-8 boundaries.
    let lang: Vec<LektionKapitel> = (1..=80)
        .map(|i| LektionKapitel {
            titel: format!("{i} Übergänge und Wellenoptik im Medium Nr. {i}"),
            ebene: (i % 3) + 1,
            von: i,
            bis: i + 1,
        })
        .collect();
    let kompakt = toc_kompakt(&lang);
    assert!(kompakt.len() <= TOC_MAX_BYTES, "len={}", kompakt.len());
    assert!(kompakt.contains("gekürzt"), "{kompakt}");
}

#[test]
fn formel_register_extracts_validates_and_looks_up_without_full_scan() {
    let (_d, v, pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 20));
    let seiten = vec![
        SeitenText {
            seite: 2,
            text: "Definition 1.2: Elektrisches Feld\nVorlesung Wintersemester (2026)\nE = F / q (1.3)"
                .into(),
        },
        SeitenText {
            seite: 5,
            text: "Satz 2.1: Gaußsches Gesetz\ndiv E = rho / eps_0 (2.4)".into(),
        },
        SeitenText {
            seite: 18,
            text: "Satz 7.3: Huygens-Prinzip".into(),
        },
    ];
    pdftext::ablegen(&v, "Optik/Skript.pdf", &seiten).unwrap();

    let gefunden = formeln_aus_text(&seiten);
    assert_eq!(gefunden.len(), 5, "{gefunden:?}");
    assert_eq!(gefunden[0].art, FormelArt::Definition);
    assert_eq!(gefunden[0].nummer.as_deref(), Some("1.2"));
    assert_eq!(gefunden[1].art, FormelArt::Formel);
    assert_eq!(gefunden[1].nummer.as_deref(), Some("1.3"));
    assert_eq!(gefunden[2].art, FormelArt::Satz);
    assert_eq!(gefunden[3].nummer.as_deref(), Some("2.4"));
    assert_eq!(gefunden[4].seite, 18);

    // Non-empty model response keeps code candidates (including page > 15), adds only new valid entries.
    let a = auftrag(&v, "Optik/Skript.pdf").unwrap();
    let c = annehmen(
        &v,
        &a,
        &serde_json::json!({
            "formeln": [
                {"art": "formel", "nummer": "2.4", "titel": "Gauß differentiell", "seite": 5, "kurz": "div E = rho/eps_0"},
                {"art": "satz", "nummer": "3.1", "titel": "Faradaysches Gesetz", "seite": 8},
                {"art": "satz", "nummer": "9.9", "titel": "Hinter Ende", "seite": 99},
                {"art": "definition", "titel": "", "seite": 2},
                {"art": "satz", "titel": "Nullseite", "seite": 0},
            ]
        }),
    )
    .unwrap();
    assert_eq!(c.formeln.len(), 6);
    assert_eq!(
        formel_nachschlagen(&v, "Optik/Skript.pdf", "7.3")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        formel_nachschlagen(&v, "Optik/Skript.pdf", "Faraday")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        formel_nachschlagen(&v, "Optik/Skript.pdf", "2.4")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        formel_nachschlagen(&v, "Optik/Skript.pdf", "gauß")
            .unwrap()
            .len(),
        1
    );
    assert!(formel_nachschlagen(&v, "Optik/Skript.pdf", "Lorentz")
        .unwrap()
        .is_empty());
    assert!(formel_nachschlagen(&v, "Optik/Skript.pdf", "Hinter Ende")
        .unwrap()
        .is_empty());
    assert!(formel_nachschlagen(&v, "Optik/Skript.pdf", "Nullseite")
        .unwrap()
        .is_empty());

    // Empty model formeln keeps deterministic extraction from cached text.
    let c_fallback = annehmen(&v, &a, &serde_json::json!({ "formeln": [] })).unwrap();
    assert_eq!(c_fallback.formeln.len(), 5);

    // Manual delta update keeps TOC and formulas intact.
    let gesetzt = notations_delta_setzen(&v, "Optik/Skript.pdf", &["U statt V".into()]).unwrap();
    assert_eq!(gesetzt, vec!["U statt V"]);
    let nach = lesen_aktuell(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(nach.notations_delta, vec!["U statt V"]);
    assert_eq!(nach.formeln.len(), 5);

    // Stale cache returns no formula hits.
    let mut b = std::fs::read(&pfad).unwrap();
    b.extend_from_slice(b"% stale");
    std::fs::write(&pfad, b).unwrap();
    assert!(formel_nachschlagen(&v, "Optik/Skript.pdf", "2.4")
        .unwrap()
        .is_empty());
}

#[test]
fn unnumbered_entries_on_same_page_are_kept_when_titles_differ() {
    let (_d, v, _pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 10));
    let seiten = vec![SeitenText {
        seite: 5,
        text: "Definition (Stetigkeit)\nDefinition (Grenzwert)\nDefinition (Stetigkeit)".into(),
    }];
    pdftext::ablegen(&v, "Optik/Skript.pdf", &seiten).unwrap();

    let gefunden = formeln_aus_text(&seiten);
    assert_eq!(gefunden.len(), 2, "{gefunden:?}");
    assert_eq!(gefunden[0].titel, "(Stetigkeit)");
    assert_eq!(gefunden[1].titel, "(Grenzwert)");

    let a = auftrag(&v, "Optik/Skript.pdf").unwrap();
    let c = annehmen(
        &v,
        &a,
        &serde_json::json!({
            "formeln": [
                {"art": "definition", "titel": "(stetigkeit)", "seite": 5},
                {"art": "definition", "titel": "(Differenzierbarkeit)", "seite": 5},
                {"art": "definition", "titel": "(Integrierbarkeit)", "seite": 5},
                {"art": "definition", "titel": "(integrierbarkeit)", "seite": 5},
            ]
        }),
    )
    .unwrap();
    let titel: Vec<&str> = c.formeln.iter().map(|f| f.titel.as_str()).collect();
    assert_eq!(
        titel,
        [
            "(Stetigkeit)",
            "(Grenzwert)",
            "(Differenzierbarkeit)",
            "(Integrierbarkeit)",
        ]
    );
}

#[test]
fn corrupt_empty_missing_fields_and_invalid_stamps_miss_and_rebuild_atomically() {
    let quelle = "Optik/Skript.pdf";
    let (_d, v, _pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 4));
    let ziel = cache_datei(&v, quelle);
    std::fs::create_dir_all(ziel.parent().unwrap()).unwrap();

    let defekte: &[(&str, &[u8])] = &[
        ("0-byte", b""),
        ("abgeschnitten", br#"{"schema":1,"quelle":"Optik/Skript.pdf","stempel":"#),
        ("kein-utf8", &[0xff, 0xfe, 0x00, 0x7b]),
        (
            "fehlende-felder",
            br#"{"schema":1,"quelle":"Optik/Skript.pdf"}"#,
        ),
        (
            "falsches-schema",
            br#"{"schema":99,"quelle":"Optik/Skript.pdf","stempel":"10-20","seiten":4,"toc_herkunft":"keine"}"#,
        ),
        (
            "leerer-stempel",
            br#"{"schema":1,"quelle":"Optik/Skript.pdf","stempel":"","seiten":4,"toc_herkunft":"keine"}"#,
        ),
        (
            "ungueltiger-stempel",
            br#"{"schema":1,"quelle":"Optik/Skript.pdf","stempel":"123-abc","seiten":4,"toc_herkunft":"keine"}"#,
        ),
        (
            "negativer-stempel",
            br#"{"schema":1,"quelle":"Optik/Skript.pdf","stempel":"-1-20","seiten":4,"toc_herkunft":"keine"}"#,
        ),
    ];

    for (fall, inhalt) in defekte {
        std::fs::write(&ziel, inhalt).unwrap();
        let s = status(&v, quelle).unwrap();
        assert_eq!(s.status, CacheStatus::Fehlt, "fall={fall}");
        assert!(s.stempel_cache.is_none(), "fall={fall}");
        assert!(lesen_aktuell(&v, quelle).unwrap().is_none(), "fall={fall}");
        assert!(formel_nachschlagen(&v, quelle, "Feld").unwrap().is_empty());

        // Rebuild cleanly via notations_delta_setzen as well as annehmen.
        let delta = notations_delta_setzen(&v, quelle, &["U statt V".into()]).unwrap();
        assert_eq!(delta, vec!["U statt V"], "fall={fall}");
        assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Aktuell);
        assert!(lesen_aktuell(&v, quelle).unwrap().is_some());
    }

    // Atomic write leaves only the final cache file, no leftover temp files.
    let eintraege: Vec<_> = std::fs::read_dir(ziel.parent().unwrap())
        .unwrap()
        .collect::<std::io::Result<Vec<_>>>()
        .unwrap();
    assert_eq!(eintraege.len(), 1);
}

#[test]
fn missing_source_and_traversal_paths_are_handled_safely() {
    let quelle = "Optik/Skript.pdf";
    let (_d, v, pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 4));
    let mut auf = auftrag(&v, quelle).unwrap();
    annehmen(&v, &auf, &serde_json::json!({ "notations_delta": ["SI"] })).unwrap();

    // Remove source PDF: existing cache becomes stale, reads return None, writes reject.
    std::fs::remove_file(&pfad).unwrap();
    let st = status(&v, quelle).unwrap();
    assert_eq!(st.status, CacheStatus::Veraltet);
    assert!(st.stempel_aktuell.is_none());
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());
    assert!(formel_nachschlagen(&v, quelle, "SI").unwrap().is_empty());
    assert!(auftrag(&v, quelle).is_err());
    assert!(notations_delta_setzen(&v, quelle, &["SI".into()]).is_err());

    // Traversal and absolute paths are rejected everywhere, including manipulated Auftrag structs.
    for boese in [
        "../evil.pdf",
        "Optik/../evil.pdf",
        "/etc/passwd.pdf",
        "/abs/Skript.pdf",
        "C:\\evil.pdf",
        ".versteckt.pdf",
    ] {
        assert!(status(&v, boese).is_err(), "status: {boese}");
        assert!(lesen_aktuell(&v, boese).is_err(), "lesen: {boese}");
        assert!(auftrag(&v, boese).is_err(), "auftrag: {boese}");
        assert!(
            notations_delta_setzen(&v, boese, &["SI".into()]).is_err(),
            "delta: {boese}"
        );
        auf.quelle = boese.to_string();
        assert!(
            annehmen(&v, &auf, &serde_json::json!({ "notations_delta": [] })).is_err(),
            "annehmen: {boese}"
        );
    }

    // Invalid timestamp in Auftrag is rejected on write.
    auf.quelle = quelle.to_string();
    auf.stempel = "kaputt".to_string();
    assert!(annehmen(&v, &auf, &serde_json::json!({ "notations_delta": [] })).is_err());
}

#[cfg(unix)]
#[test]
fn symlinks_in_cache_path_are_rejected_on_read_and_write() {
    use std::os::unix::fs::symlink;

    let quelle = "Optik/Skript.pdf";
    let (dir, v, _pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 4));
    let auf = auftrag(&v, quelle).unwrap();
    let ziel = cache_datei(&v, quelle);
    std::fs::create_dir_all(ziel.parent().unwrap()).unwrap();

    // 1. Symlink at the cache file itself must neither be read nor overwritten.
    let aussen_datei = dir.path().join("geheim.json");
    std::fs::write(&aussen_datei, b"unveraendert").unwrap();
    symlink(&aussen_datei, &ziel).unwrap();
    assert!(status(&v, quelle).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(notations_delta_setzen(&v, quelle, &["SI".into()]).is_err());
    assert!(annehmen(&v, &auf, &serde_json::json!({ "notations_delta": [] })).is_err());
    assert_eq!(std::fs::read(&aussen_datei).unwrap(), b"unveraendert");
    std::fs::remove_file(&ziel).unwrap();

    // 2. Symlink at `.lern/skript-cache` must be rejected and outside dir left untouched.
    let aussen_ordner = dir.path().join("aussen-cache");
    std::fs::create_dir_all(&aussen_ordner).unwrap();
    std::fs::remove_dir(ziel.parent().unwrap()).unwrap();
    symlink(&aussen_ordner, ziel.parent().unwrap()).unwrap();
    assert!(status(&v, quelle).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(notations_delta_setzen(&v, quelle, &["SI".into()]).is_err());
    assert!(annehmen(&v, &auf, &serde_json::json!({ "notations_delta": [] })).is_err());
    assert_eq!(std::fs::read_dir(&aussen_ordner).unwrap().count(), 0);
}

#[test]
fn short_name_and_subfolder_path_share_canonical_cache() {
    // 1. Stored via full subfolder path, queried and updated via short name.
    let (_d, v, _pfad) = vault_mit_skript(&crate::testvault::pdf("Skript", 8));
    let auf = auftrag(&v, "Optik/Skript.pdf").unwrap();
    let eingabe = serde_json::json!({
        "notations_delta": ["Gauß-Einheiten statt SI"],
        "toc": [
            {"titel": "1 Grundlagen", "ebene": 1, "seite": 1},
            {"titel": "2 Wellen", "ebene": 1, "seite": 4},
        ],
        "formeln": [
            {"art": "satz", "nummer": "2.1", "titel": "Gaußsches Gesetz", "seite": 4},
        ],
    });
    let gespeichert = annehmen(&v, &auf, &eingabe).unwrap();
    assert_eq!(gespeichert.quelle, "Optik/Skript.pdf");

    let st_kurz = status(&v, "Skript.pdf").unwrap();
    assert_eq!(st_kurz.status, CacheStatus::Aktuell);
    assert_eq!(st_kurz.quelle, "Optik/Skript.pdf");
    assert!(st_kurz.hat_notations_delta);
    assert!(st_kurz.hat_toc);
    assert_eq!(st_kurz.toc_eintraege, 2);
    assert_eq!(st_kurz.formeln_anzahl, 1);

    let gelesen = lesen_aktuell(&v, "Skript.pdf").unwrap().unwrap();
    assert_eq!(gelesen.quelle, "Optik/Skript.pdf");
    assert_eq!(gelesen.notations_delta, vec!["Gauß-Einheiten statt SI"]);
    assert_eq!(gelesen.toc.len(), 2);
    assert_eq!(gelesen.formeln.len(), 1);
    assert_eq!(
        formel_nachschlagen(&v, "Skript.pdf", "Gauß").unwrap().len(),
        1
    );

    // Updating notations_delta via short name preserves existing TOC and formula register.
    let neu = notations_delta_setzen(&v, "Skript.pdf", &["U statt V".into()]).unwrap();
    assert_eq!(neu, vec!["U statt V"]);
    let nach_voll = lesen_aktuell(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(nach_voll.notations_delta, vec!["U statt V"]);
    assert_eq!(nach_voll.toc.len(), 2);
    assert_eq!(nach_voll.formeln.len(), 1);

    // 2. Reverse: stored via short name, queried via full subfolder path.
    let (_d2, v2, _pfad2) = vault_mit_skript(&crate::testvault::pdf("Skript", 8));
    let auf_kurz = auftrag(&v2, "Skript.pdf").unwrap();
    assert_eq!(auf_kurz.quelle, "Optik/Skript.pdf");
    let gespeichert2 = annehmen(&v2, &auf_kurz, &eingabe).unwrap();
    assert_eq!(gespeichert2.quelle, "Optik/Skript.pdf");

    let st_voll = status(&v2, "Optik/Skript.pdf").unwrap();
    assert_eq!(st_voll.status, CacheStatus::Aktuell);
    assert_eq!(st_voll.quelle, "Optik/Skript.pdf");
    let gelesen2 = lesen_aktuell(&v2, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(gelesen2.notations_delta, vec!["Gauß-Einheiten statt SI"]);
    assert_eq!(gelesen2.toc.len(), 2);
    assert_eq!(gelesen2.formeln.len(), 1);
}
