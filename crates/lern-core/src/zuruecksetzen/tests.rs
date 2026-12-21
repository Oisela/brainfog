use std::fs;

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde_json::{json, Value};
use tempfile::TempDir;

use super::*;
use crate::{karten, lernzeit, startpruefung, uebersicht};

// Two subjects; card IDs carry their creation time (ULID): 1. 11. and 2. 12. 2026.
const OPTIK: &str = "01M61H2D000000000000000F01";
const T4: &str = "01M61H2D000000000000000F02";
const THEMA_O: &str = "01M61H2D000000000000000T01";
const THEMA_T: &str = "01M61H2D000000000000000T02";
const LEKTION_O: &str = "01M61H2D000000000000000A01";
const KNOTEN_O: &str = "01M61H2D000000000000000K01";

fn ulid_am(tag: &str, n: u128) -> String {
    let ms = DateTime::parse_from_rfc3339(&format!("{tag}T10:00:00+01:00"))
        .unwrap()
        .timestamp_millis() as u64;
    Id::from_parts(ms, n).to_string()
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-12-05T12:00:00+01:00").unwrap()
}

struct Testvault {
    _dir: TempDir,
    v: Vault,
    alt_o: String,
    neu_o: String,
    alt_t: String,
}

fn schreibe(v: &Vault, pfad: &str, text: &str) {
    let p = v.path(pfad);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}

fn logge(v: &Vault, ordner: &str, wert: Value) {
    log::append(&v.path(ordner), "test", wert.as_object().unwrap().clone()).unwrap();
}

fn karte(v: &Vault, fach: &str, id: &str, thema: &str) -> String {
    let pfad = format!("faecher/{fach}-f/karten/{id}-k.md");
    schreibe(
        v,
        &pfad,
        &format!(
            "---\nid: {id}\ntyp: karte\nschema: 1\ntitel: Karte\nart: mc\nfach: {fach}\nthema: {thema}\n---\n:::frage\nWas?\n- [x] a\n- [ ] b\n:::\n"
        ),
    );
    pfad
}

fn review(v: &Vault, karte: &str, t: &str) {
    logge(
        v,
        "reviews",
        json!({"art": "review", "karte": karte, "note": 3, "quelle": "karte", "hinweise": 0, "t": t, "sitzung": format!("r-{t}")}),
    );
}

/// Optik with a card from 1. 11. and one from 2. 12., T4 with one from 1. 11.; reviews, stages,
/// a lesson session and whiteboard evidence on both sides of 1. 12.
fn testvault() -> Testvault {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test").unwrap();
    for (f, titel, thema) in [(OPTIK, "Optik", THEMA_O), (T4, "T4", THEMA_T)] {
        schreibe(
            &v,
            &format!("faecher/{f}-f/fach.md"),
            &format!("---\nid: {f}\ntyp: fach\nschema: 1\ntitel: {titel}\n---\n"),
        );
        schreibe(
            &v,
            &format!("faecher/{f}-f/themen/{thema}-t.md"),
            &format!("---\nid: {thema}\ntyp: thema\nschema: 1\ntitel: Thema\nfach: {f}\n---\n"),
        );
    }
    schreibe(
        &v,
        &format!("faecher/{OPTIK}-f/lektionen/{LEKTION_O}-l.md"),
        &format!("---\nid: {LEKTION_O}\ntyp: lektion\nschema: 1\ntitel: Linsen\nfach: {OPTIK}\nthema: {THEMA_O}\n---\n## Eins {{#s-eins}}\nText\n"),
    );
    // A node without subject belongs to the subject of its topic.
    schreibe(
        &v,
        &format!("knoten/{KNOTEN_O}-k.md"),
        &format!("---\nid: {KNOTEN_O}\ntyp: knoten\nschema: 1\ntitel: Linse\nart: formel\nthemen: [{THEMA_O}]\n---\n"),
    );
    schreibe(&v, "plaene/p.md", "Plan bleibt\n");
    let alt_o = ulid_am("2026-11-01", 1);
    let neu_o = ulid_am("2026-12-02", 2);
    let alt_t = ulid_am("2026-11-01", 3);
    karte(&v, OPTIK, &alt_o, THEMA_O);
    karte(&v, OPTIK, &neu_o, THEMA_O);
    karte(&v, T4, &alt_t, THEMA_T);
    review(&v, &alt_o, "2026-11-20T10:00:00+01:00");
    review(&v, &neu_o, "2026-12-03T10:00:00+01:00");
    review(&v, &alt_t, "2026-11-20T10:00:00+01:00");
    review(&v, KNOTEN_O, "2026-11-21T10:00:00+01:00");
    for (objekt, t) in [
        (LEKTION_O, "2026-11-20T11:00:00+01:00"),
        (THEMA_T, "2026-11-20T11:00:00+01:00"),
    ] {
        logge(
            &v,
            "fortschritt",
            json!({"art": "stufe", "objekt": objekt, "stufe": "H", "grund": "x", "t": t}),
        );
    }
    // A lesson session: only `start` names the lesson.
    logge(
        &v,
        "sitzungen",
        json!({"art": "start", "sitzung": "s1", "lektion": LEKTION_O, "t": "2026-11-20T09:00:00+01:00"}),
    );
    logge(
        &v,
        "sitzungen",
        json!({"art": "schritt", "sitzung": "s1", "schritt": "s-eins", "t": "2026-11-20T09:05:00+01:00"}),
    );
    logge(
        &v,
        "sitzungen",
        json!({"art": "wb_ansatz", "thema": THEMA_O, "urteil": "allein", "hilfe": 0, "t": "2026-11-22T09:00:00+01:00"}),
    );
    Testvault {
        _dir: dir,
        v,
        alt_o,
        neu_o,
        alt_t,
    }
}

fn da(v: &Vault, pfad: &str) -> bool {
    v.root().join(pfad).is_file()
}

fn alle_bis_heute() -> Auswahl {
    Auswahl::default()
}

fn optik_vor_1_12(verlauf: bool) -> Auswahl {
    Auswahl {
        fach: Some(OPTIK.parse().unwrap()),
        vor: NaiveDate::from_ymd_opt(2026, 12, 1),
        verlauf,
    }
}

fn arten(v: &Vault, ordner: &str, sicht: Sicht) -> usize {
    lesen(v, ordner, sicht).unwrap().events.len()
}

// Test list 2: the numbers come before anything happens, and nothing changes.
#[test]
fn preview_counts_and_changes_nothing() {
    let t = testvault();
    let p = vorschau(&t.v, &alle_bis_heute(), jetzt()).unwrap();
    assert_eq!(
        p,
        Vorschau {
            karten: 3,
            wiederholungen: 4,
            belege: 5,
        }
    );
    assert!(liste(&t.v).unwrap().is_empty());
    assert_eq!(arten(&t.v, "reviews", Sicht::Lernstand), 4);
    assert!(da(
        &t.v,
        &format!("faecher/{OPTIK}-f/karten/{}-k.md", t.alt_o)
    ));
}

// Test list 3 and 4: everything goes, material stays, undo brings it all back.
#[test]
fn reset_all_and_undo() {
    let t = testvault();
    let vorher_stufen = uebersicht::stand(&t.v).unwrap();
    assert!(!vorher_stufen.is_empty());
    let id = zuruecksetzen(&t.v, &alle_bis_heute(), jetzt()).unwrap();

    assert!(karten::stand(&t.v).unwrap().is_empty());
    assert!(uebersicht::stand(&t.v).unwrap().is_empty());
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Lernstand), 0);
    let alt = format!("faecher/{OPTIK}-f/karten/{}-k.md", t.alt_o);
    assert!(!da(&t.v, &alt));
    assert!(da(&t.v, &format!("papierkorb/karten/{alt}")));
    assert!(objekte::list(&t.v, objekte::Typ::Karte)
        .unwrap()
        .0
        .is_empty());
    // Material stays.
    assert!(da(
        &t.v,
        &format!("faecher/{OPTIK}-f/lektionen/{LEKTION_O}-l.md")
    ));
    assert!(da(&t.v, &format!("knoten/{KNOTEN_O}-k.md")));
    assert!(da(&t.v, "plaene/p.md"));
    // Without the tick the history still sees everything.
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Verlauf), 3);

    let l = liste(&t.v).unwrap();
    assert_eq!(l.len(), 1);
    assert_eq!((l[0].id, l[0].karten, l[0].aufgehoben), (id, 3, false));

    aufheben(&t.v, id, jetzt()).unwrap();
    assert!(da(&t.v, &alt));
    assert!(!da(&t.v, &format!("papierkorb/karten/{alt}")));
    assert_eq!(karten::stand(&t.v).unwrap().len(), 4);
    assert_eq!(uebersicht::stand(&t.v).unwrap(), vorher_stufen);
    assert!(liste(&t.v).unwrap()[0].aufgehoben);
    assert!(aufheben(&t.v, id, jetzt()).is_err());
}

// Test list 5: one subject before a day; the newer card and the other subject stay.
#[test]
fn reset_one_subject_before_a_day() {
    let t = testvault();
    zuruecksetzen(&t.v, &optik_vor_1_12(false), jetzt()).unwrap();
    assert!(!da(
        &t.v,
        &format!("faecher/{OPTIK}-f/karten/{}-k.md", t.alt_o)
    ));
    assert!(da(
        &t.v,
        &format!("faecher/{OPTIK}-f/karten/{}-k.md", t.neu_o)
    ));
    assert!(da(&t.v, &format!("faecher/{T4}-f/karten/{}-k.md", t.alt_t)));
    let stand = karten::stand(&t.v).unwrap();
    let mut keys: Vec<&String> = stand.keys().collect();
    keys.sort();
    let mut erwartet = vec![&t.neu_o, &t.alt_t];
    erwartet.sort();
    // The node card of Optik lost its review too; T4 and the newer card keep theirs.
    assert_eq!(keys, erwartet);
    let stufen = uebersicht::stand(&t.v).unwrap();
    assert!(stufen.contains_key(THEMA_T));
    assert!(!stufen.contains_key(LEKTION_O));
    // The lesson step names only its session and goes with its `start`.
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Lernstand), 0);
}

// Test list 6: with the tick, history and learning time before the day are gone, undo brings
// them back.
#[test]
fn history_only_with_the_tick() {
    let t = testvault();
    // A session today, so there is learning time.
    for (art, t_) in [
        ("start", "2026-12-05T10:00:00+01:00"),
        ("ende", "2026-12-05T10:08:00+01:00"),
    ] {
        logge(
            &t.v,
            "sitzungen",
            json!({"art": art, "sitzung": "s2", "lektion": LEKTION_O, "t": t_}),
        );
    }
    let minuten = |v: &Vault| lernzeit::lernzeit_heute(v, jetzt()).unwrap().minuten;
    assert_eq!(minuten(&t.v), 8);

    let ohne = zuruecksetzen(&t.v, &alle_bis_heute(), jetzt()).unwrap();
    assert_eq!(minuten(&t.v), 8);
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Verlauf), 5);
    aufheben(&t.v, ohne, jetzt()).unwrap();

    let mit = zuruecksetzen(
        &t.v,
        &Auswahl {
            verlauf: true,
            ..Auswahl::default()
        },
        jetzt(),
    )
    .unwrap();
    assert_eq!(minuten(&t.v), 0);
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Verlauf), 0);
    aufheben(&t.v, mit, jetzt()).unwrap();
    assert_eq!(minuten(&t.v), 8);
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Verlauf), 5);
}

// Test list 7: a card learnt after the reset starts anew in FSRS.
#[test]
fn a_review_after_the_reset_starts_fresh() {
    let t = testvault();
    zuruecksetzen(&t.v, &optik_vor_1_12(false), jetzt()).unwrap();
    review(&t.v, KNOTEN_O, "2026-12-05T13:00:00+01:00");
    let s = karten::stand(&t.v).unwrap();
    assert_eq!(s[KNOTEN_O].wiederholungen, 1);
}

// Test list 10: another device's undo counts, in whatever order the lines come.
#[test]
fn an_undo_from_another_device_counts() {
    let t = testvault();
    let id = zuruecksetzen(&t.v, &alle_bis_heute(), jetzt()).unwrap();
    // The other device writes its undo with an earlier clock.
    log::append(
        &t.v.path("journal"),
        "andere",
        json!({"art": ART_AUFGEHOBEN, "id": id.to_string(), "t": "2026-12-01T00:00:00+01:00"})
            .as_object()
            .unwrap()
            .clone(),
    )
    .unwrap();
    assert_eq!(karten::stand(&t.v).unwrap().len(), 4);
    assert!(liste(&t.v).unwrap()[0].aufgehoben);
}

// Several resets: per subject the latest `bis` wins, and an all-subjects reset covers events
// without a subject.
#[test]
fn latest_bis_wins_and_events_without_subject_only_count_for_all() {
    let t = testvault();
    logge(
        &t.v,
        "sitzungen",
        json!({"art": "tutor_start", "sitzung": "frei", "t": "2026-11-25T09:00:00+01:00"}),
    );
    zuruecksetzen(&t.v, &optik_vor_1_12(false), jetzt()).unwrap();
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Lernstand), 1);
    zuruecksetzen(
        &t.v,
        &Auswahl {
            vor: NaiveDate::from_ymd_opt(2026, 11, 1),
            ..Auswahl::default()
        },
        jetzt(),
    )
    .unwrap();
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Lernstand), 1);
    zuruecksetzen(&t.v, &alle_bis_heute(), jetzt()).unwrap();
    assert_eq!(arten(&t.v, "sitzungen", Sicht::Lernstand), 0);
}

#[test]
fn an_unknown_subject_is_refused() {
    let t = testvault();
    let a = Auswahl {
        fach: Some(THEMA_O.parse().unwrap()),
        ..Auswahl::default()
    };
    assert!(vorschau(&t.v, &a, jetzt()).is_err());
    assert!(zuruecksetzen(&t.v, &a, jetzt()).is_err());
    assert!(log::read_all(&t.v.path("journal"))
        .unwrap()
        .events
        .is_empty());
}

// Test list 11: the vault check finds nothing after the reset and after the undo.
#[test]
fn the_vault_check_stays_clean() {
    let t = testvault();
    let vorher = startpruefung::fehler_im_vault(&t.v).unwrap();
    let id = zuruecksetzen(&t.v, &alle_bis_heute(), jetzt()).unwrap();
    assert_eq!(startpruefung::fehler_im_vault(&t.v).unwrap(), vorher);
    aufheben(&t.v, id, jetzt()).unwrap();
    assert_eq!(startpruefung::fehler_im_vault(&t.v).unwrap(), vorher);
}

// A day in the future forgets only up to now: learning after the reset counts (test list 7).
#[test]
fn a_day_in_the_future_forgets_only_up_to_now() {
    let t = testvault();
    let a = Auswahl {
        vor: NaiveDate::from_ymd_opt(2026, 12, 8),
        ..Auswahl::default()
    };
    zuruecksetzen(&t.v, &a, jetzt()).unwrap();
    assert_eq!(liste(&t.v).unwrap()[0].bis, "2026-12-05T12:00:00+01:00");
    review(&t.v, KNOTEN_O, "2026-12-06T10:00:00+01:00");
    assert_eq!(karten::stand(&t.v).unwrap()[KNOTEN_O].wiederholungen, 1);
}

// Test list 8 and 9 in the core: a proposal forgets nothing; „Lassen“ removes it, taking it
// over resets and closes it.
#[test]
fn a_proposal_changes_nothing_until_taken_over() {
    let t = testvault();
    let a = optik_vor_1_12(false);
    assert!(vorschlagen(&t.v, &a, "  ", Some("tutor"), jetzt()).is_err());
    assert!(vorschlagen(&t.v, &a, &"x".repeat(MAX_GRUND + 1), None, jetzt()).is_err());
    let v = vorschlagen(
        &t.v,
        &a,
        "Alte Karten passen nicht mehr.",
        Some("tutor"),
        jetzt(),
    )
    .unwrap();
    assert_eq!(karten::stand(&t.v).unwrap().len(), 4);
    assert!(liste(&t.v).unwrap().is_empty());
    let offen = vorschlaege(&t.v).unwrap();
    assert_eq!(offen.len(), 1);
    assert_eq!(offen[0].vorschlag, v);
    assert_eq!(offen[0].fach_titel.as_deref(), Some("Optik"));
    assert_eq!(offen[0].vor.as_deref(), Some("2026-12-01"));
    assert_eq!(offen[0].quelle.as_deref(), Some("tutor"));

    vorschlag_lassen(&t.v, v).unwrap();
    assert!(vorschlaege(&t.v).unwrap().is_empty());
    assert!(liste(&t.v).unwrap().is_empty());
    assert!(vorschlag_lassen(&t.v, v).is_err());

    let w = vorschlagen(&t.v, &a, "Neues Skript.", None, jetzt()).unwrap();
    let r = vorschlag_uebernehmen(&t.v, w, &a, jetzt()).unwrap();
    assert!(vorschlaege(&t.v).unwrap().is_empty());
    assert_eq!(liste(&t.v).unwrap()[0].id, r);
    assert!(vorschlag_uebernehmen(&t.v, w, &a, jetzt()).is_err());
}

#[test]
fn single_subject_reset_forgets_blatt_and_vorlesung_events_of_that_subject_only() {
    let t = testvault();
    let blatt_o = "01M61H2D000000000000000B01";
    let blatt_t = "01M61H2D000000000000000B02";
    let vo_o = "01M61H2D000000000000000V01";
    let vo_t = "01M61H2D000000000000000V02";

    for (fach, blatt, vo) in [(OPTIK, blatt_o, vo_o), (T4, blatt_t, vo_t)] {
        schreibe(
            &t.v,
            &format!("faecher/{fach}-f/pruefungen/{blatt}-b.md"),
            &format!("---\nid: {blatt}\ntyp: pruefung\nschema: 1\ntitel: Blatt 1\nart: uebung\nfach: {fach}\n---\n"),
        );
        schreibe(
            &t.v,
            &format!("faecher/{fach}-f/vorlesungen/{vo}.md"),
            &format!("---\nid: {vo}\ntyp: vorlesung\nschema: 1\ntitel: VO 1\nfach: {fach}\n---\n"),
        );
        logge(
            &t.v,
            "sitzungen",
            json!({"art": "blatt_stand", "blatt": blatt, "nr": "1", "stand": "allein", "t": "2026-12-01T10:00:00+01:00"}),
        );
        logge(
            &t.v,
            "sitzungen",
            json!({"art": "blatt_ansatz", "blatt": blatt, "nr": "1", "text": "Ansatz", "t": "2026-12-01T10:05:00+01:00"}),
        );
        logge(
            &t.v,
            "sitzungen",
            json!({"art": "vo_marker", "vorlesung": vo, "marker": "M1", "was": "unklar", "sekunde": 12, "text": "", "erledigt": false, "t": "2026-12-01T10:10:00+01:00"}),
        );
        logge(
            &t.v,
            "sitzungen",
            json!({"art": "vo_karte", "vorlesung": vo, "marker": "M1", "tag": "2026-12-01", "t": "2026-12-01T10:15:00+01:00"}),
        );
    }

    let a = Auswahl {
        fach: Some(OPTIK.parse().unwrap()),
        vor: None,
        verlauf: false,
    };
    let reset_id = zuruecksetzen(&t.v, &a, jetzt()).unwrap();

    let nach_reset = lesen(&t.v, "sitzungen", Sicht::Lernstand).unwrap();
    let hat = |events: &[Event], art: &str, key: &str, val: &str| {
        events
            .iter()
            .any(|e| text(e, "art") == Some(art) && text(e, key) == Some(val))
    };
    assert!(!hat(&nach_reset.events, "blatt_stand", "blatt", blatt_o));
    assert!(!hat(&nach_reset.events, "blatt_ansatz", "blatt", blatt_o));
    assert!(!hat(&nach_reset.events, "vo_marker", "vorlesung", vo_o));
    assert!(!hat(&nach_reset.events, "vo_karte", "vorlesung", vo_o));
    assert!(hat(&nach_reset.events, "blatt_stand", "blatt", blatt_t));
    assert!(hat(&nach_reset.events, "blatt_ansatz", "blatt", blatt_t));
    assert!(hat(&nach_reset.events, "vo_marker", "vorlesung", vo_t));
    assert!(hat(&nach_reset.events, "vo_karte", "vorlesung", vo_t));

    aufheben(&t.v, reset_id, jetzt()).unwrap();
    let wieder = lesen(&t.v, "sitzungen", Sicht::Lernstand).unwrap();
    assert!(hat(&wieder.events, "blatt_stand", "blatt", blatt_o));
    assert!(hat(&wieder.events, "blatt_ansatz", "blatt", blatt_o));
    assert!(hat(&wieder.events, "vo_marker", "vorlesung", vo_o));
    assert!(hat(&wieder.events, "vo_karte", "vorlesung", vo_o));
}

#[test]
fn aufheben_rejects_path_traversal_in_journal_without_writing_undo() {
    let t = testvault();
    let fake_id = Id::new();
    for boese in ["../ausbruch.md", "/etc/passwd", "faecher/../../aussen.md"] {
        let id = if boese == "../ausbruch.md" {
            fake_id
        } else {
            Id::new()
        };
        logge(
            &t.v,
            "journal",
            json!({
                "art": ART,
                "id": id.to_string(),
                "t": "2026-12-05T10:00:00+01:00",
                "bis": "2026-12-05T10:00:00+01:00",
                "verlauf": false,
                "karten": [boese],
            }),
        );
        assert!(aufheben(&t.v, id, jetzt()).is_err(), "{boese}");
    }
    // No undo event was appended for the rejected traversal entries.
    let journal = log::read_all(&t.v.path("journal")).unwrap();
    assert!(!journal
        .events
        .iter()
        .any(|e| text(e, "art") == Some(ART_AUFGEHOBEN)));
}

#[cfg(unix)]
#[test]
fn symlink_in_trash_path_is_rejected_by_zuruecksetzen() {
    let t = testvault();
    let aussen = tempfile::tempdir().unwrap();
    let korb_eltern = t.v.root().join("papierkorb");
    fs::create_dir_all(&korb_eltern).unwrap();
    std::os::unix::fs::symlink(aussen.path(), korb_eltern.join("karten")).unwrap();

    let err = zuruecksetzen(&t.v, &alle_bis_heute(), jetzt()).unwrap_err();
    assert!(err.to_string().contains("Symlink"), "{err}");
    // Nothing was moved outside the vault.
    assert_eq!(fs::read_dir(aussen.path()).unwrap().count(), 0);
}
