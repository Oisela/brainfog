use super::*;
use crate::objekte::{self, Typ};
use crate::quelltext::SeitenText;
use crate::{pdf, testvault, Id};

const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";

fn vault_mit_pdf(rel: &str, bytes: &[u8]) -> (tempfile::TempDir, Vault, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    let pfad = uni.join(rel);
    std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    std::fs::write(&pfad, bytes).unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    (dir, v, pfad)
}

fn zurueckhalten(v: &Vault, link: &str) {
    let fach = v.path("faecher").join(format!("{FACH}-mechanik"));
    let ordner = fach.join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Mechanik\n---\n"),
    )
    .unwrap();
    std::fs::write(
        ordner.join("p.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: {link}\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();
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
fn creates_reads_updates_on_stamp_change_and_rejects_held_back_or_invalid() {
    let quelle = "Mechanik/Blatt1.pdf";
    let (_d, v, pfad) = vault_mit_pdf(quelle, &testvault::pdf("Blatt 1", 4));

    // Missing cache before first run.
    let s0 = status(&v, quelle).unwrap();
    assert_eq!(s0.status, CacheStatus::Fehlt);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());

    // Deterministic extraction from stored page text.
    pdftext::ablegen(
        &v,
        quelle,
        &[
            SeitenText {
                seite: 1,
                text: "Aufgabe 1: Federpendel (10 P.)\nLösen Sie die DGL mit Taylor-Reihe.\n"
                    .into(),
            },
            SeitenText {
                seite: 3,
                text: "Aufgabe 2b: Gekoppelte Schwingung [12 Punkte]\nBestimmen Sie die Eigenwerte der Matrix."
                    .into(),
            },
        ],
    )
    .unwrap();

    let lokal = erstelle_lokal(&v, quelle, QuellenArt::Uebungsblatt)
        .unwrap()
        .unwrap();
    assert_eq!(lokal.aufgaben.len(), 2);
    assert_eq!(lokal.aufgaben[0].nr, "1");
    assert_eq!(lokal.aufgaben[0].seite, 1);
    assert_eq!(lokal.aufgaben[0].seite_bis, Some(2));
    assert_eq!(lokal.aufgaben[0].punkte, Some(10.0));
    assert!(lokal.aufgaben[0]
        .mathe_werkzeuge
        .iter()
        .any(|w| w.contains("Differentialgleichung")));
    assert!(lokal.aufgaben[0]
        .mathe_werkzeuge
        .iter()
        .any(|w| w.contains("Taylor")));
    assert_eq!(lokal.aufgaben[1].nr, "2b");
    assert_eq!(lokal.aufgaben[1].seite, 3);
    assert_eq!(lokal.aufgaben[1].seite_bis, Some(4));
    assert_eq!(lokal.aufgaben[1].punkte, Some(12.0));
    assert!(lokal.aufgaben[1]
        .mathe_werkzeuge
        .iter()
        .any(|w| w.contains("Eigenwerte")));

    let s1 = status(&v, quelle).unwrap();
    assert_eq!(s1.status, CacheStatus::Aktuell);
    assert_eq!(s1.aufgaben_anzahl, 2);

    // Model enrichment merges metadata onto code-extracted tasks and drops invalid entries.
    let auf = auftrag(
        &v,
        quelle,
        QuellenArt::Uebungsblatt,
        &["Schwingungen".into()],
    )
    .unwrap();
    let cache = annehmen(
        &v,
        &auf,
        &serde_json::json!({
            "aufgaben": [
                {
                    "nr": "1",
                    "seite": 1,
                    "seite_bis": 2,
                    "titel": "Harmonischer Oszillator",
                    "punkte": 10.0,
                    "themen": ["Schwingungen"],
                    "mentale_modelle": ["Energieerhaltung"],
                    "mathe_werkzeuge": ["Ansatz e^(i omega t)"],
                },
                {
                    "nr": "99",
                    "seite": 999,
                    "titel": "Ungueltige Seite",
                },
                {
                    "nr": "3",
                    "seite": 4,
                    "titel": "Impulserhaltung",
                    "themen": ["Stöße"],
                    "mentale_modelle": ["Impulserhaltung"],
                    "mathe_werkzeuge": ["Vektorzerlegung"],
                }
            ]
        }),
    )
    .unwrap();
    assert_eq!(cache.aufgaben.len(), 3);
    assert_eq!(cache.aufgaben[0].themen, vec!["Schwingungen"]);
    assert_eq!(cache.aufgaben[0].mentale_modelle, vec!["Energieerhaltung"]);
    assert!(cache.aufgaben.iter().any(|a| a.nr == "2b"));
    assert!(cache.aufgaben.iter().any(|a| a.nr == "3"));
    assert!(!cache.aufgaben.iter().any(|a| a.nr == "99"));

    // Query works purely from cache even without touching any PDF bytes.
    let treffer = finde_passende(&v, &[quelle.to_string()], "energieerhaltung", None).unwrap();
    assert_eq!(treffer.len(), 1);
    assert_eq!(treffer[0].aufgabe.nr, "1");
    assert!(finde_passende(
        &v,
        &[quelle.to_string()],
        "energieerhaltung",
        Some(QuellenArt::Altpruefung)
    )
    .unwrap()
    .is_empty());

    // Changing the PDF invalidates the stamp and hides stale results.
    let mut b = std::fs::read(&pfad).unwrap();
    b.extend_from_slice(b"% updated");
    std::fs::write(&pfad, b).unwrap();
    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Veraltet);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());
    assert!(finde_passende(&v, &[quelle.to_string()], "", None)
        .unwrap()
        .is_empty());

    // Invalid paths and non-object tool output are rejected.
    assert!(status(&v, "../evil.pdf").is_err());
    assert!(annehmen(&v, &auf, &serde_json::json!("kaputt")).is_err());

    // Held-back exam PDFs are refused everywhere.
    zurueckhalten(&v, "Blatt1.pdf");
    assert!(status(&v, quelle).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(erstelle_lokal(&v, quelle, QuellenArt::Altpruefung).is_err());
    assert!(auftrag(&v, quelle, QuellenArt::Altpruefung, &[]).is_err());
}

#[test]
fn finde_fuer_fach_reads_cache_without_pdf_scan_and_skips_held_back_exams() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    std::fs::write(
        uni.join("Optik/Altklausur2025.pdf"),
        testvault::pdf("Klausur 2025", 4),
    )
    .unwrap();
    std::fs::write(
        uni.join("Optik/Geheim2026.pdf"),
        testvault::pdf("Klausur 2026", 4),
    )
    .unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();

    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fach_id = fach.id().unwrap().to_string();
    let pruef = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&pruef).unwrap();
    std::fs::write(
        pruef.join("alt.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {fach_id}\nart: pruefung\nunberuehrt: false\nlink: Optik/Altklausur2025.pdf\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();
    std::fs::write(
        pruef.join("geheim.md"),
        format!(
            "---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2026\nfach: {fach_id}\nart: pruefung\nunberuehrt: true\nlink: Geheim2026.pdf\nteilaufgaben: []\n---\n",
            Id::new()
        ),
    )
    .unwrap();

    pdftext::ablegen(
        &v,
        "Optik/Altklausur2025.pdf",
        &[SeitenText {
            seite: 2,
            text: "Aufgabe 1: Fourier-Optik (15 P.)\nBerechnen Sie das Beugungsmuster.".into(),
        }],
    )
    .unwrap();
    erstelle_lokal(&v, "Optik/Altklausur2025.pdf", QuellenArt::Altpruefung)
        .unwrap()
        .unwrap();

    let hits = finde_fuer_fach(&v, &fach_id, "fourier", Some(QuellenArt::Altpruefung)).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].quelle, "Optik/Altklausur2025.pdf");
    assert_eq!(hits[0].aufgabe.seite, 2);
}

#[test]
fn corrupt_cache_file_reads_as_missing_instead_of_panicking() {
    let quelle = "Optik/Defekt.pdf";
    let (_d, v, _pfad) = vault_mit_pdf(quelle, &testvault::pdf("Defekt", 2));
    let ziel = cache_datei(&v, quelle);
    std::fs::create_dir_all(ziel.parent().unwrap()).unwrap();
    std::fs::write(&ziel, b"{kein gueltiges json").unwrap();
    assert_eq!(status(&v, quelle).unwrap().status, CacheStatus::Fehlt);
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());
}

#[test]
fn numbered_substeps_do_not_become_tasks_when_aufgabe_headers_exist() {
    let seiten = [
        SeitenText {
            seite: 1,
            text: "Aufgabe 3: Linse (8 P.)\n1. Berechnen Sie die Brennweite.\nAufgabe 1: Hinweis auf früheres Blatt".into(),
        },
        SeitenText {
            seite: 2,
            text: "2. Skizzieren Sie den Strahlengang.\nAufgabe 3: Linse".into(),
        },
        SeitenText {
            seite: 3,
            text: "Aufgabe 4: Beugung (12 P.)\nBestimmen Sie das Minimum.".into(),
        },
    ];
    let aufgaben = aufgaben_aus_text(&seiten, 3);
    let nummern: Vec<&str> = aufgaben.iter().map(|a| a.nr.as_str()).collect();
    assert_eq!(nummern, vec!["3", "4"]);
    assert_eq!((aufgaben[0].seite, aufgaben[0].seite_bis), (1, Some(2)));
    assert_eq!((aufgaben[1].seite, aufgaben[1].seite_bis), (3, Some(3)));

    // Fallback to numbered lines works only without word headers and with >= 2 sequential items.
    let liste = aufgaben_aus_text(
        &[SeitenText {
            seite: 1,
            text: "1. Brechung\n2. Totalreflexion".into(),
        }],
        1,
    );
    assert_eq!(
        liste.iter().map(|a| a.nr.as_str()).collect::<Vec<_>>(),
        vec!["1", "2"]
    );
    let einzeln = aufgaben_aus_text(
        &[SeitenText {
            seite: 1,
            text: "1. Einzige Zeile".into(),
        }],
        1,
    );
    assert!(einzeln.is_empty());

    // Distinct parts under the same task number (2a, 2b) remain separate entries.
    let teile = aufgaben_aus_text(
        &[SeitenText {
            seite: 1,
            text: "Aufgabe 2a: Teil A\nAufgabe 2b: Teil B\nAufgabe 3: Weiter".into(),
        }],
        1,
    );
    assert_eq!(
        teile.iter().map(|a| a.nr.as_str()).collect::<Vec<_>>(),
        vec!["2a", "2b", "3"]
    );
}

#[test]
fn corrupt_empty_missing_fields_and_invalid_stamps_miss_and_rebuild_atomically() {
    let quelle = "Optik/Haertung.pdf";
    let (_d, v, _pfad) = vault_mit_pdf(quelle, &testvault::pdf("Haertung", 2));
    pdftext::ablegen(
        &v,
        quelle,
        &[SeitenText {
            seite: 1,
            text: "Aufgabe 1: Beugung (8 P.)\nBerechnen Sie das Integral.".into(),
        }],
    )
    .unwrap();
    let ziel = cache_datei(&v, quelle);
    std::fs::create_dir_all(ziel.parent().unwrap()).unwrap();

    let defekte: &[(&str, &[u8])] = &[
        ("0-byte", b""),
        ("abgeschnitten", br#"{"schema":1,"quelle":"Optik/Haertung.pdf","art":"uebungsblatt""#),
        ("kein-utf8", &[0xff, 0xfe, 0x00, 0x7b]),
        (
            "fehlende-felder",
            br#"{"schema":1,"quelle":"Optik/Haertung.pdf"}"#,
        ),
        (
            "falsches-schema",
            br#"{"schema":99,"quelle":"Optik/Haertung.pdf","art":"uebungsblatt","stempel":"10-20","seiten":2}"#,
        ),
        (
            "leerer-stempel",
            br#"{"schema":1,"quelle":"Optik/Haertung.pdf","art":"uebungsblatt","stempel":"","seiten":2}"#,
        ),
        (
            "ungueltiger-stempel",
            br#"{"schema":1,"quelle":"Optik/Haertung.pdf","art":"uebungsblatt","stempel":"123-abc","seiten":2}"#,
        ),
        (
            "negativer-stempel",
            br#"{"schema":1,"quelle":"Optik/Haertung.pdf","art":"uebungsblatt","stempel":"-1-20","seiten":2}"#,
        ),
    ];

    for (fall, inhalt) in defekte {
        std::fs::write(&ziel, inhalt).unwrap();
        let s = status(&v, quelle).unwrap();
        assert_eq!(s.status, CacheStatus::Fehlt, "fall={fall}");
        assert!(s.stempel_cache.is_none(), "fall={fall}");
        assert!(lesen_aktuell(&v, quelle).unwrap().is_none(), "fall={fall}");
        assert!(finde_passende(&v, &[quelle.to_string()], "", None)
            .unwrap()
            .is_empty());

        let neu = erstelle_lokal(&v, quelle, QuellenArt::Uebungsblatt)
            .unwrap()
            .unwrap();
        assert_eq!(neu.aufgaben.len(), 1, "fall={fall}");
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
    let quelle = "Optik/Fehlt.pdf";
    let (_d, v, pfad) = vault_mit_pdf(quelle, &testvault::pdf("Fehlt", 2));
    pdftext::ablegen(
        &v,
        quelle,
        &[SeitenText {
            seite: 1,
            text: "Aufgabe 1: Linse (5 P.)".into(),
        }],
    )
    .unwrap();
    erstelle_lokal(&v, quelle, QuellenArt::Uebungsblatt)
        .unwrap()
        .unwrap();
    let mut auf = auftrag(&v, quelle, QuellenArt::Uebungsblatt, &[]).unwrap();

    // Remove source PDF: existing cache becomes stale, reads return None, rebuilds return None/Err.
    std::fs::remove_file(&pfad).unwrap();
    let st = status(&v, quelle).unwrap();
    assert_eq!(st.status, CacheStatus::Veraltet);
    assert!(st.stempel_aktuell.is_none());
    assert!(lesen_aktuell(&v, quelle).unwrap().is_none());
    assert!(erstelle_lokal(&v, quelle, QuellenArt::Uebungsblatt)
        .unwrap()
        .is_none());
    assert!(auftrag(&v, quelle, QuellenArt::Uebungsblatt, &[]).is_err());
    assert!(finde_passende(&v, &[quelle.to_string()], "", None)
        .unwrap()
        .is_empty());

    // Traversal and absolute paths are rejected everywhere, including manipulated Auftrag structs.
    for boese in [
        "../evil.pdf",
        "Optik/../evil.pdf",
        "/etc/passwd.pdf",
        "/abs/Blatt.pdf",
        "C:\\evil.pdf",
        ".versteckt.pdf",
    ] {
        assert!(status(&v, boese).is_err(), "status: {boese}");
        assert!(lesen_aktuell(&v, boese).is_err(), "lesen: {boese}");
        assert!(
            erstelle_lokal(&v, boese, QuellenArt::Uebungsblatt).is_err(),
            "erstelle: {boese}"
        );
        assert!(
            auftrag(&v, boese, QuellenArt::Uebungsblatt, &[]).is_err(),
            "auftrag: {boese}"
        );
        auf.quelle = boese.to_string();
        assert!(
            annehmen(&v, &auf, &serde_json::json!({"aufgaben": []})).is_err(),
            "annehmen: {boese}"
        );
    }

    // Invalid timestamp in Auftrag is also rejected on write.
    auf.quelle = quelle.to_string();
    auf.stempel = "kaputt".to_string();
    assert!(annehmen(&v, &auf, &serde_json::json!({"aufgaben": []})).is_err());
}

#[cfg(unix)]
#[test]
fn symlinks_in_cache_path_are_rejected_on_read_and_write() {
    use std::os::unix::fs::symlink;

    let quelle = "Optik/LinkTest.pdf";
    let (dir, v, _pfad) = vault_mit_pdf(quelle, &testvault::pdf("Link", 2));
    pdftext::ablegen(
        &v,
        quelle,
        &[SeitenText {
            seite: 1,
            text: "Aufgabe 1: Spiegel (6 P.)".into(),
        }],
    )
    .unwrap();
    let ziel = cache_datei(&v, quelle);
    std::fs::create_dir_all(ziel.parent().unwrap()).unwrap();

    // 1. Symlink at the cache file itself must neither be read nor overwritten.
    let aussen_datei = dir.path().join("geheim.json");
    std::fs::write(&aussen_datei, b"unveraendert").unwrap();
    symlink(&aussen_datei, &ziel).unwrap();
    assert!(status(&v, quelle).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(erstelle_lokal(&v, quelle, QuellenArt::Uebungsblatt).is_err());
    assert_eq!(std::fs::read(&aussen_datei).unwrap(), b"unveraendert");
    std::fs::remove_file(&ziel).unwrap();

    // 2. Symlink at `.lern/aufgaben-cache` must be rejected and outside dir left untouched.
    let aussen_ordner = dir.path().join("aussen-cache");
    std::fs::create_dir_all(&aussen_ordner).unwrap();
    std::fs::remove_dir(ziel.parent().unwrap()).unwrap();
    symlink(&aussen_ordner, ziel.parent().unwrap()).unwrap();
    assert!(status(&v, quelle).is_err());
    assert!(lesen_aktuell(&v, quelle).is_err());
    assert!(erstelle_lokal(&v, quelle, QuellenArt::Uebungsblatt).is_err());
    assert_eq!(std::fs::read_dir(&aussen_ordner).unwrap().count(), 0);
}
