use super::*;
use serde_json::json;
use std::fs;

fn jetzt(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn logge(v: &Vault, ordner: &str, e: Value) {
    let Value::Object(m) = e else { panic!() };
    log::append(&v.path(ordner), "pc", m).unwrap();
}

const FACH: &str = "01M61H2D000000000000000F01";
const THEMA_A: &str = "01M61H2D000000000000000T01";
const THEMA_B: &str = "01M61H2D000000000000000T02";
const LEKTION: &str = "01M61H2D000000000000000A01";
const LEKTION_ZU: &str = "01M61H2D000000000000000A02";

fn schreibe(v: &Vault, pfad: &str, text: &str) {
    let p = v.path(pfad);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}

fn fach_mit_pruefung(v: &Vault, datum: &str) {
    schreibe(
        v,
        &format!("faecher/{FACH}-optik/fach.md"),
        &format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Optik\ndatum: {datum}\n---\n"),
    );
    for (id, titel) in [(THEMA_A, "Brechung"), (THEMA_B, "Beugung")] {
        schreibe(
            v,
            &format!("faecher/{FACH}-optik/themen/{id}-t.md"),
            &format!("---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {titel}\nfach: {FACH}\n---\n"),
        );
    }
    schreibe(
        v,
        &format!("faecher/{FACH}-optik/lektionen/{LEKTION}-l.md"),
        &format!(
            "---\nid: {LEKTION}\ntyp: lektion\nschema: 1\ntitel: Snellius\nfach: {FACH}\nthema: {THEMA_A}\n---\n## Eins {{#s-eins verdeckt_ab=A}}\nText\n"
        ),
    );
    schreibe(
        v,
        &format!("faecher/{FACH}-optik/lektionen/{LEKTION_ZU}-l.md"),
        &format!(
            "---\nid: {LEKTION_ZU}\ntyp: lektion\nschema: 1\ntitel: Geheim\nfach: {FACH}\nthema: {THEMA_B}\n---\n## Eins {{#s-eins verdeckt_ab=A}}\nText\n"
        ),
    );
    schreibe(
        v,
        &format!("faecher/{FACH}-optik/pruefungen/01M61H2D000000000000000P01-p.md"),
        &format!(
            "---\nid: 01M61H2D000000000000000P01\ntyp: pruefung\nschema: 1\ntitel: WiSe\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: [{LEKTION_ZU}]\n---\n"
        ),
    );
}

/// Testpunkt 6: Evening check-out shows only what was added today, stores the confusion sentence,
/// and replans from tomorrow on.
#[test]
fn evening_checkout_counts_accomplishments_stores_sentence_and_plans_tomorrow() {
    let (_d, v) = vault();
    fach_mit_pruefung(&v, "2026-12-10");
    let abend = jetzt("2026-11-26T21:40:00+01:00");

    // Yesterday: THEMA_A was already seen on the whiteboard, so it is not "new" today.
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_ansatz","thema":THEMA_A,"urteil":"nach_hilfe","hilfe":1,"t":"2026-11-25T16:00:00+01:00"}),
    );

    // Today: 2 approaches alone (one on THEMA_A, one on THEMA_B -> THEMA_B is new),
    // 1 approach with help (must not count as alone), 1 part worked through alone,
    // 1 part with help (must not count as alone), 2 card reviews, 1 rated task (not a card),
    // 1 finished lesson, 1 finished kept-back lesson (must not count).
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_ansatz","thema":THEMA_A,"urteil":"allein","hilfe":0,"t":"2026-11-26T10:00:00+01:00"}),
    );
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_ansatz","thema":THEMA_B,"urteil":"allein","hilfe":0,"t":"2026-11-26T11:00:00+01:00"}),
    );
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_ansatz","thema":THEMA_B,"urteil":"allein","hilfe":1,"t":"2026-11-26T11:30:00+01:00"}),
    );
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_teilaufgabe","thema":THEMA_A,"hilfe":0,"t":"2026-11-26T12:00:00+01:00"}),
    );
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_teilaufgabe","thema":THEMA_B,"hilfe":1,"t":"2026-11-26T12:30:00+01:00"}),
    );
    for t in ["2026-11-26T14:00:00+01:00", "2026-11-26T14:05:00+01:00"] {
        logge(
            &v,
            "reviews",
            json!({"art":"review","karte":"K1","note":3,"quelle":"karte","t":t}),
        );
    }
    logge(
        &v,
        "reviews",
        json!({"art":"review","karte":"K2","note":3,"quelle":"aufgabe","t":"2026-11-26T14:10:00+01:00"}),
    );
    for (sitz, lek) in [("S1", LEKTION), ("S2", LEKTION_ZU)] {
        logge(
            &v,
            "sitzungen",
            json!({"art":"start","modus":"lern","sitzung":sitz,"lektion":lek,"t":"2026-11-26T15:00:00+01:00"}),
        );
        logge(
            &v,
            "sitzungen",
            json!({"art":"ende","grund":"fertig","sitzung":sitz,"t":"2026-11-26T15:20:00+01:00"}),
        );
    }

    // Preview does not write anything.
    let vorschau = abend_vorschau(&v, abend).unwrap();
    assert_eq!(vorschau.lerntag.to_string(), "2026-11-26");
    assert_eq!(
        vorschau.dazugekommen,
        Dazugekommen {
            anfaenge_allein: 2,
            durchgerechnet_allein: 1,
            karten: 2,
            themen_neu: 1,
            lektionen_fertig: 1,
        }
    );
    assert!(log::read_all(&v.path("journal")).unwrap().events.is_empty());

    // Closing the evening writes the check-out line.
    let ergebnis = abend_abschliessen(
        &v,
        abend,
        Some("  Warum die Phase bei der Reflexion springt.  "),
    )
    .unwrap();
    assert_eq!(ergebnis.dazugekommen, vorschau.dazugekommen);

    let events = log::read_all(&v.path("journal")).unwrap().events;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["art"], json!(ART_CHECKOUT));
    assert_eq!(
        events[0]["satz"],
        json!("Warum die Phase bei der Reflexion springt.")
    );
    assert_eq!(events[0]["t"], json!("2026-11-26T21:40:00+01:00"));
}

/// Testpunkte 7 & 8: After the evening check-out, calm lasts until 4 am the next morning;
/// then calm ends and the sentence becomes the tutor's opening question.
#[test]
fn calm_until_four_am_then_sentence_becomes_startfrage() {
    let (_d, v) = vault();
    let abend = jetzt("2026-11-26T21:40:00+01:00");

    let vorher = heute(&v, abend).unwrap();
    assert!(!vorher.ruhe);
    assert_eq!(vorher.startfrage, None);

    abend_abschliessen(&v, abend, Some("Warum die Phase springt.")).unwrap();

    // Still the same evening and past midnight before 4 am: calm, no startfrage yet.
    for ts in [
        "2026-11-26T22:00:00+01:00",
        "2026-11-27T01:30:00+01:00",
        "2026-11-27T03:59:59+01:00",
    ] {
        let h = heute(&v, jetzt(ts)).unwrap();
        assert!(h.ruhe, "expected calm at {ts}");
        assert_eq!(h.startfrage, None, "no startfrage yet at {ts}");
    }

    // At 4 am the new learning day starts: calm ends and the sentence appears as startfrage.
    let morgens = heute(&v, jetzt("2026-11-27T04:00:00+01:00")).unwrap();
    assert!(!morgens.ruhe);
    assert_eq!(
        morgens.startfrage.as_deref(),
        Some("Warum die Phase springt.")
    );

    // Skipping a day does not drop the startfrage.
    let spaeter = heute(&v, jetzt("2026-11-29T09:00:00+01:00")).unwrap();
    assert!(!spaeter.ruhe);
    assert_eq!(
        spaeter.startfrage.as_deref(),
        Some("Warum die Phase springt.")
    );
}

#[test]
fn empty_sentence_omits_field_and_clears_startfrage_without_falling_back() {
    let (_d, v) = vault();
    abend_abschliessen(&v, jetzt("2026-11-25T21:00:00+01:00"), Some("Alt")).unwrap();
    // Next evening: "Nichts" (whitespace-only) omits `satz`.
    abend_abschliessen(&v, jetzt("2026-11-26T21:00:00+01:00"), Some("  \n\t ")).unwrap();

    let events = log::read_all(&v.path("journal")).unwrap().events;
    assert_eq!(events.len(), 2);
    assert_eq!(events[1].get("satz"), None);

    // Next morning: the older sentence does NOT fill in.
    let h = heute(&v, jetzt("2026-11-27T08:00:00+01:00")).unwrap();
    assert!(!h.ruhe);
    assert_eq!(h.startfrage, None);
}

#[test]
fn multiple_checkouts_same_day_latest_wins_for_startfrage() {
    let (_d, v) = vault();
    abend_abschliessen(&v, jetzt("2026-11-26T20:00:00+01:00"), Some("Erst")).unwrap();
    abend_abschliessen(&v, jetzt("2026-11-26T22:00:00+01:00"), Some("Zweit")).unwrap();

    assert!(heute(&v, jetzt("2026-11-26T23:00:00+01:00")).unwrap().ruhe);
    assert_eq!(
        heute(&v, jetzt("2026-11-27T08:00:00+01:00"))
            .unwrap()
            .startfrage
            .as_deref(),
        Some("Zweit")
    );

    // A third check-out without sentence on the same day clears it again, while keeping calm.
    abend_abschliessen(&v, jetzt("2026-11-26T22:30:00+01:00"), None).unwrap();
    assert!(heute(&v, jetzt("2026-11-26T23:00:00+01:00")).unwrap().ruhe);
    assert_eq!(
        heute(&v, jetzt("2026-11-27T08:00:00+01:00"))
            .unwrap()
            .startfrage,
        None
    );
}

#[test]
fn sentence_over_limit_is_rejected_and_writes_nothing() {
    let (_d, v) = vault();
    let abend = jetzt("2026-11-26T21:40:00+01:00");
    let zu_lang = "ä".repeat(MAX_SATZ_ZEICHEN + 1);
    assert!(matches!(
        abend_abschliessen(&v, abend, Some(&zu_lang)),
        Err(Error::Rejected(_))
    ));
    assert!(log::read_all(&v.path("journal")).unwrap().events.is_empty());

    let genau = "ä".repeat(MAX_SATZ_ZEICHEN);
    abend_abschliessen(&v, abend, Some(&genau)).unwrap();
    assert_eq!(log::read_all(&v.path("journal")).unwrap().events.len(), 1);
}

#[test]
fn checkout_stays_separate_from_fortsetzung_and_works_without_exams() {
    let (_d, v) = vault();
    checkout(&v, "Weiter bei Energie", Some("L1"), None).unwrap();
    abend_abschliessen(&v, jetzt("2026-11-26T21:00:00+01:00"), Some("Frage")).unwrap();

    let h = heute(&v, jetzt("2026-11-26T22:00:00+01:00")).unwrap();
    assert!(h.ruhe);
    assert_eq!(h.fortsetzung.unwrap().text, "Weiter bei Energie");
}

#[test]
fn accomplishments_follow_the_four_am_learning_day() {
    let (_d, v) = vault();
    // Learning at 01:30 on Nov 27 still belongs to learning day Nov 26.
    logge(
        &v,
        "sitzungen",
        json!({"art":"wb_ansatz","thema":THEMA_A,"urteil":"allein","hilfe":0,"t":"2026-11-27T01:30:00+01:00"}),
    );
    logge(
        &v,
        "reviews",
        json!({"art":"review","karte":"K1","note":3,"quelle":"karte","t":"2026-11-27T01:45:00+01:00"}),
    );

    let spaet = abend_vorschau(&v, jetzt("2026-11-27T02:00:00+01:00")).unwrap();
    assert_eq!(spaet.lerntag.to_string(), "2026-11-26");
    assert_eq!(spaet.dazugekommen.anfaenge_allein, 1);
    assert_eq!(spaet.dazugekommen.karten, 1);
    assert_eq!(spaet.dazugekommen.themen_neu, 1);

    // At 04:00 the new learning day starts empty.
    let morgens = abend_vorschau(&v, jetzt("2026-11-27T04:00:00+01:00")).unwrap();
    assert_eq!(morgens.lerntag.to_string(), "2026-11-27");
    assert_eq!(morgens.dazugekommen, Dazugekommen::default());
}
