use super::*;
use crate::bretter;
use chrono::DateTime;

fn ts(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn vault_mit_brett() -> (tempfile::TempDir, Vault, String) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    v.set_device("pc").unwrap();
    let t = ts("2026-12-20T18:00:00+01:00");
    let brett = bretter::whiteboards::anlegen_frei(&v, "Optik", None, t).unwrap();
    bretter::protokoll::schreibe(
        &v,
        serde_json::json!({
            "art": "wb_abschluss",
            "brett": brett.id,
            "allein": ["Snellius angewendet", "Grenzwinkel hergeleitet"],
            "mit_hilfe": ["Brewster-Winkel"],
            "offen": ["Fresnel-Gleichungen"],
        })
        .as_object()
        .unwrap()
        .clone(),
        t,
    )
    .unwrap();
    for i in 0..6 {
        let fid = crate::Id::new().to_string();
        bretter::protokoll::schreibe(
            &v,
            serde_json::json!({
                "art": "wb_frage",
                "brett": brett.id,
                "frage": fid,
                "text": format!("Fehler-Frage {i} mit Vorzeichen"),
                "optionen": [{"text": "falsch"}, {"text": "richtig"}],
                "richtig": [1],
            })
            .as_object()
            .unwrap()
            .clone(),
            t,
        )
        .unwrap();
        bretter::protokoll::schreibe(
            &v,
            serde_json::json!({
                "art": "wb_frage_beantwortet",
                "brett": brett.id,
                "frage": fid,
                "gewaehlt": 0,
            })
            .as_object()
            .unwrap()
            .clone(),
            t,
        )
        .unwrap();
    }
    (dir, v, brett.id)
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
fn creates_reads_plain_text_without_json_and_enforces_single_writer_order() {
    let (_d, v, brett_id) = vault_mit_brett();

    // Missing brief before any session summary exists.
    assert_eq!(status(&v, Some("Optik"), None).status, CacheStatus::Fehlt);
    assert!(lesen(&v, Some("Optik")).is_none());
    assert!(klartext_fuer_tutor(&v, Some("Optik")).is_none());

    // Deterministic creation caps typical errors at 5 and emits plain text with zero JSON braces.
    let t1 = ts("2026-12-20T18:00:00+01:00");
    let s1 = erstelle_lokal(&v, Some("Optik"), &brett_id, t1)
        .unwrap()
        .unwrap();
    assert_eq!(s1.staerken.len(), 2);
    assert_eq!(s1.fehler.len(), MAX_TYPISCHE_FEHLER);
    assert!(s1.klartext.lines().count() <= MAX_ZEILEN);
    assert!(!s1.klartext.contains('{'));
    assert!(!s1.klartext.contains('}'));
    assert!(!s1.klartext.contains('"'));
    assert_eq!(
        status(&v, Some("Optik"), Some(&s1.stempel)).status,
        CacheStatus::Aktuell
    );
    assert_eq!(
        status(&v, Some("Optik"), Some("anderer-stempel")).status,
        CacheStatus::Veraltet
    );

    // Reading for the next tutor start returns the exact cached plain text.
    assert_eq!(klartext_fuer_tutor(&v, Some("Optik")), Some(s1.klartext));

    // Model-generated summary sanitizes raw JSON characters and enforces caps.
    let t2 = ts("2026-12-21T09:00:00+01:00");
    let auf2 = auftrag(&v, Some("Optik"), &brett_id, t2).unwrap();
    let s2 = annehmen(
        &v,
        &auf2,
        &serde_json::json!({
            "staerken": ["Kausales Bild sitzt", "Einheiten sauber"],
            "luecken": ["Fresnel-Koeffizienten {\"raw\":1}"],
            "fehler": [
                "Vorzeichen bei Reflexion",
                "Winkel in Grad statt Rad",
                "Brechungsindex vertauscht",
                "Faktor 2 vergessen",
                "Grenzfall n1=n2 nicht geprueft",
                "Sechster Fehler wird abgeschnitten",
            ],
        }),
    )
    .unwrap();
    assert_eq!(s2.fehler.len(), MAX_TYPISCHE_FEHLER);
    assert!(!s2.klartext.contains('{'));
    assert!(!s2.klartext.contains('}'));
    assert!(!s2.klartext.contains('"'));
    assert!(!s2.klartext.contains("Sechster Fehler"));
    assert!(s2.klartext.contains("Vorzeichen bei Reflexion"));
    assert!(s2.klartext.lines().count() <= MAX_ZEILEN);
    assert!(s2.folge > s1.folge);

    // Single-writer monotonicity: an older session timestamp cannot overwrite a newer brief.
    let t_alt = ts("2026-12-19T10:00:00+01:00");
    assert!(erstelle_lokal(&v, Some("Optik"), &brett_id, t_alt).is_err());
    assert_eq!(
        lesen(&v, Some("Optik")).unwrap().aktualisiert,
        s2.aktualisiert
    );

    // Without a Cortex, nothing is written or read so briefs never leak between subjects.
    assert!(erstelle_lokal(&v, None, &brett_id, t2).unwrap().is_none());
    assert!(erstelle_lokal(&v, Some("  "), &brett_id, t2)
        .unwrap()
        .is_none());
    assert!(lesen(&v, None).is_none());
    assert!(klartext_fuer_tutor(&v, None).is_none());
    assert!(auftrag(&v, None, &brett_id, t2).is_err());
    assert_eq!(status(&v, None, None).status, CacheStatus::Fehlt);
}

#[test]
fn corrupt_brief_returns_none_cleanly() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    let p = cache_datei(&v, "Optik");
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(&p, b"kaputt").unwrap();
    assert!(lesen(&v, Some("Optik")).is_none());
    assert_eq!(status(&v, Some("Optik"), None).status, CacheStatus::Fehlt);
}
