use serde_json::{json, Value};

use super::{verlauf, UebungStand};
use crate::ablauf::Note;
use crate::altpruefung::Pruefung;
use crate::log::Event;
use crate::{frontmatter, Id};

fn blatt(id: Id, link: &str, nrs: &[&str]) -> Pruefung {
    let mut y = format!(
        "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: Blatt 8\nart: uebung\nlink: {link}\nteilaufgaben:\n"
    );
    for nr in nrs {
        y.push_str(&format!("- nr: '{nr}'\n  punkte: 1\n"));
    }
    y.push_str("---\n");
    Pruefung::from_document(&frontmatter::parse(&y).unwrap()).unwrap()
}

fn ev(v: Value) -> Event {
    v.as_object().unwrap().clone()
}

const PLAN: &str = "01M7D4K2Q0V6C1W9T3H5N8R2XA";

fn plan(datei: &str) -> Event {
    ev(
        json!({"art": "wb_plan", "brett": "b", "plan": PLAN, "ablauf": "uebung", "blatt": datei,
        "selbst": true, "t": "2026-12-04T09:00:00+01:00",
        "schritte": [
            {"titel": "Aufgabe 1: Linse", "teile": ["a) Bildweite", "b) Vergrößerung", "c) Bild"]},
            {"titel": "Aufgabe 2: Prisma", "teile": ["a) Winkel"]},
            {"titel": "Aufgabe 3: Spiegel"}
        ]}),
    )
}

fn teil(schritt: u64, teil: u64, hilfe: u64) -> Event {
    ev(
        json!({"art": "wb_teilaufgabe", "brett": "b", "plan": PLAN, "schritt": schritt,
        "teil": teil, "hilfe": hilfe, "t": "2026-12-04T10:00:00+01:00"}),
    )
}

/// Test points 14, 15, 16: explained, explaining skipped, shown ("Zeitdruck") and worked out,
/// each part of the whiteboard mapped to the `nr` of its sheet through the sheet's file.
#[test]
fn parts_of_the_whiteboard_get_their_state_on_the_sheet() {
    let id = Id::new();
    let b = blatt(id, "Blatt8.pdf#page=1", &["1a", "1b", "1c", "2a", "3", "4"]);
    let sitzungen = vec![
        plan("blatt8.pdf"),
        teil(0, 0, 0),
        ev(
            json!({"art": "wb_erklaeren", "brett": "b", "plan": PLAN, "schritt": 0, "teil": 0, "urteil": "mit_korrektur"}),
        ),
        teil(0, 1, 1),
        ev(
            json!({"art": "wb_erklaeren", "brett": "b", "plan": PLAN, "schritt": 0, "teil": 1, "urteil": "uebersprungen"}),
        ),
        teil(0, 2, 0),
        ev(
            json!({"art": "wb_ansatz", "brett": "b", "plan": PLAN, "schritt": 1, "teil": 0, "urteil": "gezeigt", "hilfe": 0, "grund": "zeitdruck"}),
        ),
        teil(1, 0, 0),
        // The first step shown at the top of the ladder is help, not a shown solution.
        ev(
            json!({"art": "wb_ansatz", "brett": "b", "plan": PLAN, "schritt": 2, "urteil": "gezeigt", "hilfe": 4}),
        ),
    ];
    let v = verlauf(&sitzungen, &[&b]);
    let stand = |nr: &str| v.get(&(id, nr.to_string())).map(|t| t.stand);
    assert_eq!(stand("1a"), Some(UebungStand::Erklaert));
    assert_eq!(stand("1b"), Some(UebungStand::Uebersprungen));
    assert_eq!(stand("1c"), Some(UebungStand::Gerechnet));
    assert_eq!(stand("2a"), Some(UebungStand::Gezeigt));
    assert_eq!(stand("3"), Some(UebungStand::Offen));
    assert_eq!(stand("4"), None);

    let note = |nr: &str| v[&(id, nr.to_string())].versuche[0].note;
    assert_eq!(note("1a"), Note::Gut);
    assert_eq!(note("1b"), Note::Schwer);
    assert_eq!(note("2a"), Note::Nochmal);
}

/// Another sheet file, or an answer of `blatt_stand`: only what belongs to the sheet counts.
#[test]
fn other_files_stay_out_and_answers_count_as_worked_out() {
    let id = Id::new();
    let b = blatt(id, "blatt9.pdf", &["1a"]);
    let sitzungen = vec![
        plan("blatt8.pdf"),
        teil(0, 0, 0),
        ev(
            json!({"art": "blatt_stand", "blatt": id.to_string(), "nr": "1a", "stand": "hilfe", "t": "2026-12-04T10:00:00+01:00"}),
        ),
    ];
    let v = verlauf(&sitzungen, &[&b]);
    assert_eq!(v.len(), 1);
    let t = &v[&(id, "1a".to_string())];
    assert_eq!(t.stand, UebungStand::Gerechnet);
    assert!(t.versuche.is_empty());
}

/// The sheet's ID in the plan wins over the file name (0.8.21, K3).
#[test]
fn the_sheet_id_in_the_plan_wins_over_the_file_name() {
    let id = Id::new();
    let b = blatt(id, "anders.pdf", &["1a"]);
    let mut p = plan("blatt8.pdf");
    p.insert("pruefung".into(), json!(id.to_string()));
    let v = verlauf(&[p, teil(0, 0, 0)], &[&b]);
    assert_eq!(v[&(id, "1a".to_string())].stand, UebungStand::Gerechnet);
}

/// A shown solution only downgrades attempts in the same plan-part; a later independent attempt
/// keeps `Note::Gut` and updates `stand` to `Gerechnet`, while a later `gezeigt` sets `Gezeigt`
/// again.
#[test]
fn gezeigt_applies_only_to_its_own_plan_part_and_latest_event_sets_stand() {
    let id = Id::new();
    let b = blatt(id, "blatt8.pdf", &["1a"]);
    let plan_mit = |pid: &str, t: &str| {
        ev(json!({
            "art": "wb_plan", "brett": "b", "plan": pid, "ablauf": "uebung",
            "pruefung": id.to_string(), "selbst": true, "t": t,
            "schritte": [{"titel": "Aufgabe 1: Linse", "teile": ["a) Bildweite"]}]
        }))
    };
    let teil_mit = |pid: &str, t: &str| {
        ev(json!({
            "art": "wb_teilaufgabe", "brett": "b", "plan": pid,
            "schritt": 0, "teil": 0, "hilfe": 0, "t": t
        }))
    };
    let gezeigt_mit = |pid: &str, t: &str| {
        ev(json!({
            "art": "wb_ansatz", "brett": "b", "plan": pid,
            "schritt": 0, "teil": 0, "urteil": "gezeigt", "hilfe": 0,
            "grund": "zeitdruck", "t": t
        }))
    };

    // Day 1: shown solution + completion in the same plan -> Nochmal, stand Gezeigt.
    let mut sitzungen = vec![
        plan_mit("P1", "2026-12-01T09:00:00+01:00"),
        gezeigt_mit("P1", "2026-12-01T09:50:00+01:00"),
        teil_mit("P1", "2026-12-01T10:00:00+01:00"),
    ];
    let v1 = verlauf(&sitzungen, &[&b]);
    let t1 = &v1[&(id, "1a".to_string())];
    assert_eq!(t1.stand, UebungStand::Gezeigt);
    assert_eq!(t1.versuche.len(), 1);
    assert_eq!(t1.versuche[0].note, Note::Nochmal);

    // Day 5: independent solve in a new plan -> Day 1 stays Nochmal, Day 5 is Gut, stand Gerechnet.
    sitzungen.extend([
        plan_mit("P2", "2026-12-05T09:00:00+01:00"),
        teil_mit("P2", "2026-12-05T10:00:00+01:00"),
    ]);
    let v2 = verlauf(&sitzungen, &[&b]);
    let t2 = &v2[&(id, "1a".to_string())];
    assert_eq!(t2.stand, UebungStand::Gerechnet);
    assert_eq!(t2.versuche.len(), 2);
    assert_eq!(t2.versuche[0].note, Note::Nochmal);
    assert_eq!(t2.versuche[1].note, Note::Gut);

    // Day 10: shown again in a third plan -> Day 5 stays Gut, Day 10 is Nochmal, stand Gezeigt.
    sitzungen.extend([
        plan_mit("P3", "2026-12-10T09:00:00+01:00"),
        gezeigt_mit("P3", "2026-12-10T09:50:00+01:00"),
        teil_mit("P3", "2026-12-10T10:00:00+01:00"),
    ]);
    let v3 = verlauf(&sitzungen, &[&b]);
    let t3 = &v3[&(id, "1a".to_string())];
    assert_eq!(t3.stand, UebungStand::Gezeigt);
    assert_eq!(t3.versuche.len(), 3);
    assert_eq!(t3.versuche[0].note, Note::Nochmal);
    assert_eq!(t3.versuche[1].note, Note::Gut);
    assert_eq!(t3.versuche[2].note, Note::Nochmal);
}
